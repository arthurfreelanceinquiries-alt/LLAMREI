import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { closeDb, initDatabase } from '../db/connection.ts';
import { createLlamreiServer } from '../index.ts';
import {
  commitGitChanges,
  getGitDiff,
  getGitStatus,
  stageGitFiles,
  unstageGitFiles,
} from '../services/ide-git.service.ts';
import { runWorkspaceCommand } from '../services/ide-terminal.service.ts';
import {
  configureIdeAiEditForTests,
} from '../services/ide-ai-edit.service.ts';
import {
  configureIdeWorkspaceForTests,
  createWorkspaceDirectory,
  deleteWorkspaceFile,
  listWorkspaceTree,
  readWorkspaceFile,
  searchWorkspaceFiles,
  writeWorkspaceFile,
} from '../services/ide-workspace.service.ts';
import { listAuditLogs } from '../services/llamrei-agent.service.ts';

function setupTempIdeEnv(t: test.TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'llamrei-ide-test-'));
  const wsDir = path.join(root, 'workspace');
  const outsideDir = path.join(root, 'outside');
  fs.mkdirSync(path.join(wsDir, 'src'), { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  fs.writeFileSync(path.join(wsDir, 'src', 'hello.ts'), 'export const greeting = "hello llamrei";\n', 'utf8');
  fs.writeFileSync(path.join(wsDir, '.env'), 'SECRET_KEY=super-secret-value\n', 'utf8');
  fs.writeFileSync(path.join(wsDir, 'private.key'), '-----BEGIN PRIVATE KEY-----\n', 'utf8');
  fs.writeFileSync(path.join(outsideDir, 'leak.txt'), 'outside secret\n', 'utf8');
  fs.symlinkSync(outsideDir, path.join(wsDir, 'escape-link'));

  initDatabase(':memory:');
  configureIdeWorkspaceForTests([
    { id: 'test-ws', name: 'Test Workspace', domain: 'platform', path: wsDir, exists: true },
  ]);

  t.after(() => {
    configureIdeWorkspaceForTests(null);
    closeDb();
    fs.rmSync(root, { recursive: true, force: true });
  });

  return { root, wsDir, outsideDir };
}

test('ide-workspace enforces path jail, symlink escape, secret-file deny, and optimistic conflict check', (t) => {
  setupTempIdeEnv(t);

  // Tree hides .env, private.key, and symlink outside workspace
  const tree = listWorkspaceTree({ workspace: 'test-ws', depth: 3 });
  const names = tree.entries.map((e) => e.name);
  assert.equal(names.includes('src'), true);
  assert.equal(names.includes('.env'), false);
  assert.equal(names.includes('private.key'), false);
  assert.equal(names.includes('escape-link'), false);

  // Traversal & symlink escape & secret deny -> 403
  assert.throws(
    () => readWorkspaceFile({ workspace: 'test-ws', relPath: '../outside/leak.txt' }),
    (err: unknown) => (err as { status?: number }).status === 403,
  );
  assert.throws(
    () => readWorkspaceFile({ workspace: 'test-ws', relPath: 'escape-link/leak.txt' }),
    (err: unknown) => (err as { status?: number }).status === 403,
  );
  assert.throws(
    () => readWorkspaceFile({ workspace: 'test-ws', relPath: '.env' }),
    (err: unknown) => (err as { status?: number }).status === 403,
  );
  assert.throws(
    () => readWorkspaceFile({ workspace: 'test-ws', relPath: 'private.key' }),
    (err: unknown) => (err as { status?: number }).status === 403,
  );

  // Read + optimistic write + conflict 409
  const file = readWorkspaceFile({ workspace: 'test-ws', relPath: 'src/hello.ts' });
  assert.equal(file.language, 'typescript');
  assert.match(file.content, /hello llamrei/);

  const saved = writeWorkspaceFile({
    workspace: 'test-ws',
    relPath: 'src/hello.ts',
    content: 'export const greeting = "updated";\n',
    expectedSha256: file.sha256,
  });
  assert.equal(saved.ok, true);
  assert.notEqual(saved.sha256, file.sha256);

  assert.throws(
    () =>
      writeWorkspaceFile({
        workspace: 'test-ws',
        relPath: 'src/hello.ts',
        content: 'stale overwrite',
        expectedSha256: file.sha256,
      }),
    (err: unknown) => (err as { status?: number }).status === 409,
  );

  // Search excludes secret files
  const searchSecret = searchWorkspaceFiles({ workspace: 'test-ws', query: 'super-secret-value' });
  assert.equal(searchSecret.matches.length, 0);

  const searchCode = searchWorkspaceFiles({ workspace: 'test-ws', query: 'updated' });
  assert.equal(searchCode.matches.length, 1);
  assert.equal(searchCode.matches[0].path, 'src/hello.ts');
});

test('ide-git and ide-terminal operate inside jailed workspace with allowlist & HTTP /api/ide/* routes', async (t) => {
  const { wsDir } = setupTempIdeEnv(t);

  execFileSync('git', ['init'], { cwd: wsDir });
  execFileSync('git', ['config', 'user.email', 'test@llamrei.local'], { cwd: wsDir });
  execFileSync('git', ['config', 'user.name', 'Llamrei Test'], { cwd: wsDir });
  execFileSync('git', ['add', 'src/hello.ts'], { cwd: wsDir });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: wsDir });

  fs.writeFileSync(path.join(wsDir, 'src', 'hello.ts'), 'export const greeting = "git diff check";\n', 'utf8');

  const st1 = await getGitStatus('test-ws');
  assert.equal(st1.isRepo, true);
  assert.equal(st1.files.some((f) => f.path === 'src/hello.ts'), true);

  const diff1 = await getGitDiff({ workspace: 'test-ws', relPath: 'src/hello.ts' });
  assert.match(diff1.diff, /git diff check/);

  await stageGitFiles({ workspace: 'test-ws', paths: ['src/hello.ts'] });
  const stagedDiff = await getGitDiff({ workspace: 'test-ws', relPath: 'src/hello.ts', staged: true });
  assert.match(stagedDiff.diff, /git diff check/);

  await unstageGitFiles({ workspace: 'test-ws', paths: ['src/hello.ts'] });
  await stageGitFiles({ workspace: 'test-ws', paths: ['src/hello.ts'] });
  const committed = await commitGitChanges({ workspace: 'test-ws', message: 'update hello.ts' });
  assert.equal(committed.ok, true);
  assert.ok(committed.commitHash.length >= 4);

  // Flag injection rejected
  await assert.rejects(
    () => stageGitFiles({ workspace: 'test-ws', paths: ['--force'] }),
    (err: unknown) => (err as { status?: number }).status === 400,
  );

  // Terminal allowlist
  const runOk = await runWorkspaceCommand({
    workspace: 'test-ws',
    command: 'node',
    args: ['-e', 'console.log(process.cwd())'],
  });
  assert.equal(runOk.ok, true);
  assert.equal(runOk.exitCode, 0);
  assert.match(runOk.stdout.trim(), /workspace$/);

  await assert.rejects(
    () => runWorkspaceCommand({ workspace: 'test-ws', command: 'bash', args: ['-c', 'echo nope'] }),
    (err: unknown) => (err as { status?: number }).status === 403,
  );

  // HTTP /api/ide/* smoke test
  const server = createLlamreiServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  t.after(() => server.close());
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const wsRes = await fetch(`${baseUrl}/api/ide/workspaces`);
  assert.equal(wsRes.status, 200);
  const wsBody = (await wsRes.json()) as { workspaces: Array<{ id: string }> };
  assert.equal(wsBody.workspaces[0].id, 'test-ws');

  const fileRes = await fetch(`${baseUrl}/api/ide/file?workspace=test-ws&path=src/hello.ts`);
  assert.equal(fileRes.status, 200);
  const fileBody = (await fileRes.json()) as { content: string };
  assert.match(fileBody.content, /git diff check/);

  const secretHttp = await fetch(`${baseUrl}/api/ide/file?workspace=test-ws&path=.env`);
  assert.equal(secretHttp.status, 403);
});

test('14-step working editor backend: mkdir, create hello.ts, node hello.ts, AI propose-edit -> apply-edit, and deleteWorkspaceFile', async (t) => {
  const { wsDir } = setupTempIdeEnv(t);
  configureIdeAiEditForTests(async ({ beforeContent }) => ({
    afterContent: `${beforeContent}console.log("ai-edited");\n`,
    providerUsed: 'mock-ai',
  }));
  t.after(() => configureIdeAiEditForTests(null));

  const server = createLlamreiServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  t.after(() => server.close());
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  // 1. Create folder via POST /api/ide/mkdir
  const mkdirRes = await fetch(`${baseUrl}/api/ide/mkdir`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workspace: 'test-ws', path: 'sandbox' }),
  });
  assert.equal(mkdirRes.status, 200);
  assert.equal(fs.existsSync(path.join(wsDir, 'sandbox')), true);

  // 2. Create sandbox/hello.ts via PUT /api/ide/file
  const createRes = await fetch(`${baseUrl}/api/ide/file`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      workspace: 'test-ws',
      path: 'sandbox/hello.ts',
      content: 'console.log("hello-from-ide");\n',
    }),
  });
  assert.equal(createRes.status, 200);

  // 3. Run node sandbox/hello.ts via POST /api/ide/run
  const runRes = await fetch(`${baseUrl}/api/ide/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workspace: 'test-ws', command: 'node', args: ['sandbox/hello.ts'] }),
  });
  assert.equal(runRes.status, 200);
  const runBody = (await runRes.json()) as { ok: boolean; stdout: string };
  assert.equal(runBody.ok, true);
  assert.equal(runBody.stdout.trim(), 'hello-from-ide');

  // 4. Propose AI edit WITHOUT writing to disk
  const proposeRes = await fetch(`${baseUrl}/api/ide/ai/propose-edit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      workspace: 'test-ws',
      path: 'sandbox/hello.ts',
      instruction: 'Add ai-edited log line',
    }),
  });
  assert.equal(proposeRes.status, 200);
  const proposal = (await proposeRes.json()) as {
    proposalId: string;
    beforeContent: string;
    afterContent: string;
    diff: string;
    expectedSha256: string;
  };
  assert.match(proposal.diff, /\+console\.log\("ai-edited"\);/);
  assert.equal(fs.readFileSync(path.join(wsDir, 'sandbox', 'hello.ts'), 'utf8'), 'console.log("hello-from-ide");\n');

  // 5. Apply AI edit with expectedSha256 -> writes to disk & records audit log
  const applyRes = await fetch(`${baseUrl}/api/ide/ai/apply-edit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      workspace: 'test-ws',
      path: 'sandbox/hello.ts',
      proposalId: proposal.proposalId,
      expectedSha256: proposal.expectedSha256,
    }),
  });
  assert.equal(applyRes.status, 200);
  const applyBody = (await applyRes.json()) as { ok: boolean; auditId: string };
  assert.equal(applyBody.ok, true);
  assert.match(fs.readFileSync(path.join(wsDir, 'sandbox', 'hello.ts'), 'utf8'), /ai-edited/);
  assert.equal(listAuditLogs().some((a) => a.id === applyBody.auditId && a.tool_name === 'ide_apply_edit'), true);

  // 6. Stale expectedSha256 is rejected with 409 Conflict
  const staleRes = await fetch(`${baseUrl}/api/ide/ai/apply-edit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      workspace: 'test-ws',
      path: 'sandbox/hello.ts',
      afterContent: 'overwrite',
      expectedSha256: proposal.expectedSha256,
    }),
  });
  assert.equal(staleRes.status, 409);

  // 7. Delete file via DELETE /api/ide/file and refuse .git / root deletion
  const delRes = await fetch(`${baseUrl}/api/ide/file?workspace=test-ws&path=sandbox/hello.ts`, {
    method: 'DELETE',
  });
  assert.equal(delRes.status, 200);
  assert.equal(fs.existsSync(path.join(wsDir, 'sandbox', 'hello.ts')), false);

  assert.throws(
    () => deleteWorkspaceFile({ workspace: 'test-ws', relPath: '.git/config' }),
    (err: unknown) => (err as { status?: number }).status === 403,
  );
  assert.throws(
    () => createWorkspaceDirectory({ workspace: 'test-ws', relPath: '.git/hooks' }),
    (err: unknown) => (err as { status?: number }).status === 403,
  );
});
