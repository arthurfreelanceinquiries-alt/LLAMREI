import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { closeDb, initDatabase } from '../db/connection.ts';

const PLUGIN_DIR =
  process.env.ARTHUR_HQ_PLUGIN_DIR?.trim() || path.join(os.homedir(), '.gemini', 'config', 'plugins', 'arthur-hq');
const HOOKS_JSON = path.join(PLUGIN_DIR, 'hooks.json');
const SAFETY_GUARD_PY = path.join(PLUGIN_DIR, 'scripts', 'safety_guard.py');
const IS_PORTABLE_CI_RUNNER = process.env.CI === 'true' || !fs.existsSync('/home/arthurreezan');

function hasLocalArthurHqPlugin(): boolean {
  return fs.existsSync(HOOKS_JSON) && fs.existsSync(SAFETY_GUARD_PY);
}

function runSafetyGuard(payload: unknown, envOverrides: Record<string, string | undefined>) {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.LLAMREI_AGENT;
  delete env.LLAMREI_DOMAIN;
  delete env.LLAMREI_ALLOWED_DIRS;
  delete env.LLAMREI_DB_PATH;
  delete env.LLAMREI_SESSION_ID;
  for (const [k, v] of Object.entries(envOverrides)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }

  const stdout = execFileSync('python3', [SAFETY_GUARD_PY], {
    input: typeof payload === 'string' ? payload : JSON.stringify(payload),
    env,
    encoding: 'utf8',
    timeout: 4000,
  });
  return JSON.parse(stdout.trim()) as { decision: string; reason?: string };
}

test('timestamped backups exist and hooks.json matches run_command plus file mutation tools', (t) => {
  if (!hasLocalArthurHqPlugin() && IS_PORTABLE_CI_RUNNER) {
    t.skip('Local ~/.gemini/config/plugins/arthur-hq absent on portable/CI runner');
    return;
  }
  const rootFiles = fs.readdirSync(PLUGIN_DIR);
  const scriptFiles = fs.readdirSync(path.join(PLUGIN_DIR, 'scripts'));
  assert.equal(
    rootFiles.some((f) => f.startsWith('hooks.json.bak.') && fs.statSync(path.join(PLUGIN_DIR, f)).size > 0),
    true,
    'Missing hooks.json.bak.* backup',
  );
  assert.equal(
    scriptFiles.some((f) => f.startsWith('safety_guard.py.bak.') && fs.statSync(path.join(PLUGIN_DIR, 'scripts', f)).size > 0),
    true,
    'Missing safety_guard.py.bak.* backup',
  );

  const hooks = JSON.parse(fs.readFileSync(HOOKS_JSON, 'utf8')) as {
    'arthur-hq-safety-gate': { PreToolUse: Array<{ matcher: string }> };
  };
  const matcher = hooks['arthur-hq-safety-gate'].PreToolUse[0].matcher;
  const matcherRe = new RegExp(`^(?:${matcher})$`);
  for (const tool of [
    'run_command',
    'write_to_file',
    'replace_file_content',
    'multi_replace_file_content',
    'edit_file',
    'write_file',
    'delete_directory',
    'move',
  ]) {
    assert.equal(matcherRe.test(tool), true, `hooks.json matcher misses ${tool}`);
  }
});

test('safety_guard.py enforces domain boundaries, blocks traversal/symlink/prefix/shell escapes, logs to SQLite, and keeps force_ask', (t) => {
  if (!hasLocalArthurHqPlugin() && IS_PORTABLE_CI_RUNNER) {
    t.skip('Local ~/.gemini/config/plugins/arthur-hq absent on portable/CI runner');
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llamrei-guard-test-'));
  const skripsiDir = path.join(dir, 'skripsi');
  const siblingEvilDir = path.join(dir, 'skripsi-evil');
  const portalDir = path.join(dir, 'portal-bem-feb-ukrida');
  fs.mkdirSync(skripsiDir, { recursive: true });
  fs.mkdirSync(siblingEvilDir, { recursive: true });
  fs.mkdirSync(portalDir, { recursive: true });

  const symlinkEscape = path.join(skripsiDir, 'escape-link');
  fs.symlinkSync(portalDir, symlinkEscape);

  const dbPath = path.join(dir, 'guard.db');
  const db = initDatabase(dbPath);

  t.after(() => {
    closeDb();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const scopedEnv = {
    LLAMREI_AGENT: 'skripsi-specialist',
    LLAMREI_DOMAIN: 'skripsi',
    LLAMREI_ALLOWED_DIRS: skripsiDir,
    LLAMREI_DB_PATH: dbPath,
    LLAMREI_SESSION_ID: 'sess_main',
  };

  // 1. Valid write inside domain -> allow
  const okWrite = runSafetyGuard(
    {
      cwd: skripsiDir,
      workspacePaths: [skripsiDir],
      toolCall: { id: '1', name: 'write_to_file', args: { TargetFile: path.join(skripsiDir, 'bab4.md') } },
    },
    scopedEnv,
  );
  assert.equal(okWrite.decision, 'allow');

  // 2. Valid read-only run_command inside domain -> allow
  const okReadCmd = runSafetyGuard(
    {
      cwd: skripsiDir,
      workspacePaths: [skripsiDir],
      toolCall: { id: '2', name: 'run_command', args: { CommandLine: 'ls -la && git status' } },
    },
    scopedEnv,
  );
  assert.equal(okReadCmd.decision, 'allow');

  // 3. Adversarial out-of-domain targets must ALL deny
  const outTarget = path.join(portalDir, 'src', 'index.ts');
  const traversalTarget = path.join(skripsiDir, '..', 'portal-bem-feb-ukrida', 'src', 'index.ts');
  const symlinkTarget = path.join(symlinkEscape, 'pwn.txt');
  const prefixEvilTarget = path.join(siblingEvilDir, 'secret.txt');

  const denyCases = [
    { name: 'write_to_file', args: { TargetFile: outTarget } },
    { name: 'replace_file_content', args: { TargetFile: traversalTarget } },
    { name: 'edit_file', args: { file_path: symlinkTarget } },
    { name: 'write_file', args: { path: prefixEvilTarget } },
    {
      name: 'multi_replace_file_content',
      args: {
        edits: [
          { TargetFile: path.join(skripsiDir, 'ok.md') },
          { TargetFile: outTarget },
        ],
      },
    },
    { name: 'run_command', args: { CommandLine: `echo x > "${outTarget}"` } },
    { name: 'run_command', args: { CommandLine: `tee "${outTarget}"` } },
    { name: 'run_command', args: { CommandLine: `cp "${path.join(skripsiDir, 'a.md')}" "${outTarget}"` } },
    { name: 'run_command', args: { CommandLine: `mv "${path.join(skripsiDir, 'a.md')}" "${outTarget}"` } },
    { name: 'run_command', args: { CommandLine: `rm "${outTarget}"` } },
    { name: 'run_command', args: { CommandLine: `python3 -c "open('${outTarget}','w')"` } },
  ];

  for (const tc of denyCases) {
    const res = runSafetyGuard(
      {
        cwd: skripsiDir,
        workspacePaths: [skripsiDir],
        toolCall: { id: 'deny', name: tc.name, args: tc.args },
      },
      scopedEnv,
    );
    assert.equal(res.decision, 'deny', `Expected deny for ${tc.name}: ${JSON.stringify(tc.args)}`);
    assert.ok(res.reason);
  }

  const rows = db
    .prepare("SELECT tool_name, status, tool_args_json FROM agent_audit_logs WHERE tool_name = 'domain_guard_blocked'")
    .all() as Array<{ tool_name: string; status: string; tool_args_json: string }>;
  assert.equal(rows.length, denyCases.length);
  assert.equal(rows.every((r) => r.status === 'failed'), true);

  // 4. Empty LLAMREI_ALLOWED_DIRS fails closed (deny)
  const emptyAllowed = runSafetyGuard(
    {
      cwd: skripsiDir,
      toolCall: { id: 'empty', name: 'write_to_file', args: { TargetFile: path.join(skripsiDir, 'x.md') } },
    },
    { ...scopedEnv, LLAMREI_ALLOWED_DIRS: '   ' },
  );
  assert.equal(emptyAllowed.decision, 'deny');

  // 5. Unwritable LLAMREI_DB_PATH still prints valid deny JSON (never crashes to allow)
  const badDbRes = runSafetyGuard(
    {
      cwd: skripsiDir,
      toolCall: { id: 'baddb', name: 'write_to_file', args: { TargetFile: outTarget } },
    },
    { ...scopedEnv, LLAMREI_DB_PATH: dir }, // passing a directory path fails sqlite3.connect
  );
  assert.equal(badDbRes.decision, 'deny');

  // 6. Existing destructive git / outbound WA guards preserve force_ask
  const gitForce = runSafetyGuard(
    {
      cwd: skripsiDir,
      toolCall: { id: 'git', name: 'run_command', args: { CommandLine: 'git reset --hard HEAD' } },
    },
    scopedEnv,
  );
  assert.equal(gitForce.decision, 'force_ask');

  const waForce = runSafetyGuard(
    {
      cwd: skripsiDir,
      toolCall: { id: 'wa', name: 'run_command', args: { CommandLine: 'python3 whatsapp.py send --to 62852' } },
    },
    scopedEnv,
  );
  assert.equal(waForce.decision, 'force_ask');
});
