import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { closeDb, initDatabase } from '../db/connection.ts';
import { createLlamreiServer } from '../index.ts';
import {
  configureAntigravityIdeWatcherForTests,
  extractSanitizedIdePrompt,
  getAntigravityIdeWatcherStatus,
  IDE_WATCHER_SETTING_KEY,
  isAntigravityIdeWatcherEnabled,
  isAntigravityIdeWatcherRunning,
  pollAntigravityIdeOnce,
  setAntigravityIdeWatcherEnabled,
  startAntigravityIdeWatcher,
} from '../services/antigravity-ide-watcher.service.ts';
import { configureOfficeCodeBridgeForTests, flushMirrorQueue } from '../services/officecode-bridge.service.ts';

function createTempSummaryDb(dbPath: string): DatabaseSync {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE conversation_summaries (
      conversation_id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT "",
      last_modified_time TEXT NOT NULL DEFAULT "",
      workspace_uris TEXT NOT NULL DEFAULT "[]",
      status TEXT NOT NULL DEFAULT "",
      source TEXT NOT NULL DEFAULT "",
      agent_name TEXT NOT NULL DEFAULT "",
      parent_conversation_id TEXT NOT NULL DEFAULT "",
      not_fully_idle INTEGER NOT NULL DEFAULT 0,
      killed INTEGER NOT NULL DEFAULT 0
    );
  `);
  return db;
}

function writeTranscriptLines(brainDir: string, convId: string, lines: Array<Record<string, unknown>>): string {
  const logsDir = path.join(brainDir, convId, '.system_generated', 'logs');
  fs.mkdirSync(logsDir, { recursive: true });
  const tPath = path.join(logsDir, 'transcript.jsonl');
  fs.appendFileSync(tPath, `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`, 'utf8');
  return tPath;
}

test('extractSanitizedIdePrompt extracts USER_REQUEST tag and redacts secrets', () => {
  const prompt = extractSanitizedIdePrompt(
    '<USER_REQUEST>\nfix officecode dengan token sk-ant-secret1234567890\n</USER_REQUEST>\n<ADDITIONAL_METADATA>',
  );
  assert.doesNotMatch(prompt, /sk-ant-secret1234567890/);
  assert.match(prompt, /fix officecode/);
});

test('antigravity-ide-watcher mirrors desktop IDE turns + subagents and finishes immediately on final response despite stale DB status', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'llamrei-ide-watch-'));
  const dbPath = path.join(tmpDir, 'conversation_summaries.db');
  const brainDir = path.join(tmpDir, 'brain');
  fs.mkdirSync(brainDir, { recursive: true });

  const db = initDatabase(':memory:');
  db.prepare(
    `INSERT INTO app_settings (key, value_json) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
  ).run(IDE_WATCHER_SETTING_KEY, JSON.stringify(true));
  const summaryDb = createTempSummaryDb(dbPath);
  const mirrorCalls: Array<{ path: string; body: Record<string, unknown> }> = [];
  let fakeNowMs = Date.now();

  configureOfficeCodeBridgeForTests({
    baseUrl: 'http://127.0.0.1:8787',
    fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      mirrorCalls.push({ path: url.pathname, body });
      return new Response(JSON.stringify({ ok: true }), { status: url.pathname === '/api/mirror/session' ? 201 : 200 });
    }) as typeof fetch,
  });

  configureAntigravityIdeWatcherForTests({
    dbPath,
    brainDir,
    nowMs: () => fakeNowMs,
  });

  t.after(() => {
    configureAntigravityIdeWatcherForTests({ reset: true });
    configureOfficeCodeBridgeForTests({ reset: true });
    try {
      summaryDb.close();
    } catch {
      // ignore
    }
    closeDb();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const mainId = '07e90496-81f5-4b18-bc7a-89aa4358f14e';
  const childId = '8e9534a2-07e4-474a-aa5d-164aae311f5d';
  const cliId = 'a8b8a64b-6fbb-4a27-86bc-15f0f4328593';
  const expectedMainSid = `agy_ide_${mainId.slice(0, 16)}`;
  const expectedChildSid = `agy_ide_${childId.slice(0, 16)}`;

  // Insert CLI run (must be ignored), active desktop IDE main session, and active subagent
  summaryDb.prepare(
    `INSERT INTO conversation_summaries
      (conversation_id, title, last_modified_time, workspace_uris, status, source, agent_name, parent_conversation_id, not_fully_idle, killed)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(cliId, 'CLI Run', new Date(fakeNowMs).toISOString(), '["file:///tmp"]', 'CASCADE_RUN_STATUS_RUNNING', 'CORTEX_TRAJECTORY_SOURCE_CLI', 'llamrei', '', 1, 0);

  summaryDb.prepare(
    `INSERT INTO conversation_summaries
      (conversation_id, title, last_modified_time, workspace_uris, status, source, agent_name, parent_conversation_id, not_fully_idle, killed)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(mainId, 'Fix OfficeCode', new Date(fakeNowMs).toISOString(), '["file:///home/arthur/LLAMREI"]', 'CASCADE_RUN_STATUS_RUNNING', '', '', '', 1, 0);

  writeTranscriptLines(brainDir, mainId, [
    {
      step_index: 1,
      source: 'USER_EXPLICIT',
      type: 'USER_INPUT',
      status: 'DONE',
      created_at: new Date(fakeNowMs).toISOString(),
      content: '<USER_REQUEST>\nbaca workspace dengan Bearer secret-token-999\n</USER_REQUEST>',
    },
    {
      step_index: 2,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      created_at: new Date(fakeNowMs).toISOString(),
      tool_calls: [{ name: 'edit_file', args: { TargetFile: '/home/arthur/LLAMREI/src/App.tsx' } }],
    },
  ]);

  let status = pollAntigravityIdeOnce();
  await flushMirrorQueue();
  assert.equal(status.enabled, true);
  assert.equal(status.dbFound, true);
  assert.equal(status.activeSessions, 1);

  assert.equal(
    mirrorCalls.some((c) => c.path === '/api/mirror/session' && c.body.sessionId === expectedMainSid && c.body.role === 'antigravity'),
    true,
  );
  const editEvent = mirrorCalls.find((c) => c.path === '/api/mirror/event' && c.body.activity === 'editing');
  assert.ok(editEvent);
  assert.doesNotMatch(String(editEvent.body.prompt), /secret-token-999/);
  assert.equal(
    mirrorCalls.some((c) => String(c.body.sessionId).includes(cliId.slice(0, 8))),
    false,
    'Headless CLI sessions must be excluded to prevent duplicate sprites',
  );

  // Spawn child DeepCoder subagent + complete previous tool + finish main turn even though DB remains RUNNING
  summaryDb.prepare(
    `INSERT INTO conversation_summaries
      (conversation_id, title, last_modified_time, workspace_uris, status, source, agent_name, parent_conversation_id, not_fully_idle, killed)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(childId, 'Worker task', new Date(fakeNowMs).toISOString(), '["file:///home/arthur/LLAMREI"]', 'CASCADE_RUN_STATUS_RUNNING', '', 'DeepCoder', mainId, 1, 0);

  writeTranscriptLines(brainDir, childId, [
    {
      step_index: 1,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      created_at: new Date(fakeNowMs).toISOString(),
      tool_calls: [{ name: 'run_command', args: { CommandLine: 'npm test' } }],
    },
  ]);

  fakeNowMs += 500;
  status = pollAntigravityIdeOnce();
  await flushMirrorQueue();
  assert.equal(status.activeSessions, 2);
  assert.equal(
    mirrorCalls.some(
      (c) =>
        c.path === '/api/mirror/session' &&
        c.body.sessionId === expectedChildSid &&
        c.body.parentSessionId === expectedMainSid &&
        c.body.role === 'DeepCoder',
    ),
    true,
  );

  // Now Antigravity writes final empty-tools DONE response to transcript while stale DB STILL says RUNNING!
  writeTranscriptLines(brainDir, mainId, [
    { step_index: 3, source: 'MODEL', type: 'GENERIC', status: 'DONE', created_at: new Date(fakeNowMs).toISOString() },
    {
      step_index: 4,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      created_at: new Date(fakeNowMs).toISOString(),
      content: 'Selesai memperbarui App.tsx.',
      tool_calls: [],
    },
  ]);

  fakeNowMs += 500;
  status = pollAntigravityIdeOnce();
  await flushMirrorQueue();
  assert.equal(
    mirrorCalls.some((c) => c.path === '/api/mirror/finish' && c.body.sessionId === expectedMainSid && c.body.outcome === 'done'),
    true,
    'Must finish immediately on final PLANNER_RESPONSE even when conversation_summaries DB lags',
  );
  assert.equal(status.activeSessions, 1);

  // Polling again with stale RUNNING DB must NOT reopen the already finished turn
  fakeNowMs += 500;
  const sessionCountBefore = mirrorCalls.filter((c) => c.path === '/api/mirror/session' && c.body.sessionId === expectedMainSid).length;
  pollAntigravityIdeOnce();
  await flushMirrorQueue();
  const sessionCountAfter = mirrorCalls.filter((c) => c.path === '/api/mirror/session' && c.body.sessionId === expectedMainSid).length;
  assert.equal(sessionCountAfter, sessionCountBefore);

  // Child DB flips to killed=1 -> blocked finish
  summaryDb.prepare('UPDATE conversation_summaries SET killed = 1 WHERE conversation_id = ?').run(childId);
  fakeNowMs += 500;
  status = pollAntigravityIdeOnce();
  await flushMirrorQueue();
  assert.equal(
    mirrorCalls.some((c) => c.path === '/api/mirror/finish' && c.body.sessionId === expectedChildSid && c.body.outcome === 'blocked'),
    true,
  );
  assert.equal(status.activeSessions, 0);
});

test('A5 privacy-aware observability: watcher defaults off, starts on explicit opt-in, and stops immediately when revoked', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'llamrei-ide-optin-'));
  const dbPath = path.join(tmpDir, 'conversation_summaries.db');
  const brainDir = path.join(tmpDir, 'brain');
  fs.mkdirSync(brainDir, { recursive: true });

  initDatabase(':memory:');
  const summaryDb = createTempSummaryDb(dbPath);
  const mirrorCalls: Array<{ path: string; body: Record<string, unknown> }> = [];
  const fakeNowMs = Date.now();

  configureOfficeCodeBridgeForTests({
    baseUrl: 'http://127.0.0.1:8787',
    fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      mirrorCalls.push({ path: url.pathname, body });
      return new Response(JSON.stringify({ ok: true }), { status: url.pathname === '/api/mirror/session' ? 201 : 200 });
    }) as typeof fetch,
  });

  configureAntigravityIdeWatcherForTests({
    dbPath,
    brainDir,
    pollIntervalMs: 500,
    nowMs: () => fakeNowMs,
  });

  const server = createLlamreiServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  t.after(() => {
    configureAntigravityIdeWatcherForTests({ reset: true });
    configureOfficeCodeBridgeForTests({ reset: true });
    server.close();
    try {
      summaryDb.close();
    } catch {
      // ignore
    }
    closeDb();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const mainId = '11111111-2222-3333-4444-555555555555';
  summaryDb.prepare(
    `INSERT INTO conversation_summaries
      (conversation_id, title, last_modified_time, workspace_uris, status, source, agent_name, parent_conversation_id, not_fully_idle, killed)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(mainId, 'Sensitive Session', new Date(fakeNowMs).toISOString(), '["file:///tmp/secret"]', 'CASCADE_RUN_STATUS_RUNNING', '', '', '', 1, 0);

  // 1. Default off: startAntigravityIdeWatcher() and pollAntigravityIdeOnce() must NOT watch or read DB
  assert.equal(isAntigravityIdeWatcherEnabled(), false);
  startAntigravityIdeWatcher();
  assert.equal(isAntigravityIdeWatcherRunning(), false);
  const initialPoll = pollAntigravityIdeOnce();
  await flushMirrorQueue();
  assert.equal(initialPoll.enabled, false);
  assert.equal(initialPoll.dbFound, false);
  assert.equal(initialPoll.activeSessions, 0);
  assert.equal(mirrorCalls.length, 0);

  // 2. GET /api/officecode/ide-watcher reports disabled
  const getRes = await fetch(`${baseUrl}/api/officecode/ide-watcher`);
  assert.equal(getRes.status, 200);
  const getBody = (await getRes.json()) as { enabled: boolean; activeSessions: number };
  assert.equal(getBody.enabled, false);
  assert.equal(getBody.activeSessions, 0);

  // 3. Reject non-boolean toggle
  const badRes = await fetch(`${baseUrl}/api/officecode/ide-watcher`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: 'yes' }),
  });
  assert.equal(badRes.status, 400);

  // 4. Explicit opt-in via POST /api/officecode/ide-watcher starts watcher immediately
  const enableRes = await fetch(`${baseUrl}/api/officecode/ide-watcher`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: true }),
  });
  assert.equal(enableRes.status, 200);
  const enableBody = (await enableRes.json()) as { enabled: boolean; dbFound: boolean; activeSessions: number };
  await flushMirrorQueue();
  assert.equal(enableBody.enabled, true);
  assert.equal(enableBody.dbFound, true);
  assert.equal(enableBody.activeSessions, 1);
  assert.equal(isAntigravityIdeWatcherRunning(), true);
  assert.equal(mirrorCalls.some((c) => c.path === '/api/mirror/session'), true);

  // 5. Revoking via POST /api/officecode/ide-watcher stops watcher immediately & closes active sessions
  const disableRes = await fetch(`${baseUrl}/api/officecode/ide-watcher`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: false }),
  });
  assert.equal(disableRes.status, 200);
  const disableBody = (await disableRes.json()) as { enabled: boolean; activeSessions: number };
  await flushMirrorQueue();
  assert.equal(disableBody.enabled, false);
  assert.equal(disableBody.activeSessions, 0);
  assert.equal(isAntigravityIdeWatcherRunning(), false);
  assert.equal(mirrorCalls.some((c) => c.path === '/api/mirror/finish'), true);

  // 6. Toggling via PATCH /api/settings also starts & stops immediately
  const patchOn = await fetch(`${baseUrl}/api/settings`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ [IDE_WATCHER_SETTING_KEY]: true }),
  });
  assert.equal(patchOn.status, 200);
  assert.equal(isAntigravityIdeWatcherEnabled(), true);
  assert.equal(isAntigravityIdeWatcherRunning(), true);

  const patchOff = await fetch(`${baseUrl}/api/settings`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ [IDE_WATCHER_SETTING_KEY]: false }),
  });
  assert.equal(patchOff.status, 200);
  assert.equal(isAntigravityIdeWatcherEnabled(), false);
  assert.equal(isAntigravityIdeWatcherRunning(), false);

  // Ensure helper works directly too
  const directStatus = setAntigravityIdeWatcherEnabled(false);
  assert.equal(directStatus.enabled, false);
  assert.equal(getAntigravityIdeWatcherStatus().enabled, false);
});
