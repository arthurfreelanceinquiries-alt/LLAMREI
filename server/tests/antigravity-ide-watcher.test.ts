import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { closeDb, initDatabase } from '../db/connection.ts';
import {
  configureAntigravityIdeWatcherForTests,
  extractSanitizedIdePrompt,
  pollAntigravityIdeOnce,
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

  initDatabase(':memory:');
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
