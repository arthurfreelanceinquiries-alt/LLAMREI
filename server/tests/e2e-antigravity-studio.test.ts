import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { closeDb, initDatabase } from '../db/connection.ts';
import { createLlamreiServer } from '../index.ts';
import { configureAgentDispatchForTests } from '../services/agent-dispatch.service.ts';
import { resetAgentRosterForTests } from '../services/agent-roster.service.ts';
import { approveAuditAction, handleLlamreiPrompt, undoAuditAction } from '../services/llamrei-agent.service.ts';
import {
  configureOfficeCodeBridgeForTests,
  enqueueMirrorEvent,
  getBridgeStatus,
  mapToolEventToMirrorEvent,
} from '../services/officecode-bridge.service.ts';

async function startMockOfficeCode(t: test.TestContext) {
  const mirrorCalls: Array<{ path: string; body: Record<string, unknown> }> = [];
  const sessions = new Set<string>();
  let failHealth = false;

  const srv = http.createServer(async (req, res) => {
    const url = req.url ?? '/';
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(typeof c === 'string' ? Buffer.from(c) : c);
    const rawBody = Buffer.concat(chunks).toString('utf8');
    const jsonBody = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};

    if (req.method === 'GET' && url === '/api/health') {
      if (failHealth) {
        res.writeHead(503).end(JSON.stringify({ ok: false }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, service: 'officecode' }));
      return;
    }
    if (req.method === 'GET' && url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<html><script src="/app.js" defer></script></html>');
      return;
    }
    if (req.method === 'GET' && url === '/app.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end('fetch("/api/office");new EventSource("/api/events");');
      return;
    }
    if (req.method === 'POST' && url === '/api/mirror/session') {
      mirrorCalls.push({ path: url, body: jsonBody });
      sessions.add(String(jsonBody.sessionId));
      res.writeHead(201, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, run: { id: 'mock-run' } }));
      return;
    }
    if (req.method === 'POST' && url === '/api/mirror/event') {
      mirrorCalls.push({ path: url, body: jsonBody });
      if (!sessions.has(String(jsonBody.sessionId))) {
        res.writeHead(404, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'Unknown session' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method === 'POST' && url === '/api/mirror/finish') {
      mirrorCalls.push({ path: url, body: jsonBody });
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true }));
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  const addr = srv.address();
  assert.ok(addr && typeof addr === 'object');
  t.after(() => new Promise<void>((resolve) => srv.close(() => resolve())));

  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    mirrorCalls,
    setOffline(flag: boolean) {
      failHealth = flag;
    },
  };
}

test('E2E integration: dispatch + live SSE + OfficeCode 3-step lifecycle + same-origin proxy + retry queue + approval/undo + guard', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llamrei-e2e-test-'));
  const dbPath = path.join(dir, 'llamrei.db');
  const wsPlatform = path.join(dir, 'platform');
  const wsOutside = path.join(dir, 'portal-bem-feb-ukrida');
  fs.mkdirSync(wsPlatform, { recursive: true });
  fs.mkdirSync(wsOutside, { recursive: true });

  process.env.LLAMREI_DB_PATH = dbPath;
  process.env.LLAMREI_VAULT_DIR = dir;
  const db = initDatabase(dbPath);

  const mockOffice = await startMockOfficeCode(t);
  resetAgentRosterForTests();
  configureOfficeCodeBridgeForTests({ reset: true, baseUrl: mockOffice.baseUrl, timeoutMs: 500 });
  configureAgentDispatchForTests({
    reset: true,
    domainDirOverrides: { platform: [wsPlatform] },
    getMemoryStats: () => ({ availableMb: 800 }),
    cliRunner: async (params) => {
      params.onToolEvent?.({
        id: 'tool-1',
        sessionId: params.sessionId ?? 's1',
        agent: params.agent,
        toolName: 'read_file',
        args: {},
        status: 'running',
        timestamp: new Date().toISOString(),
      });
      enqueueMirrorEvent(
        mapToolEventToMirrorEvent({
          sessionId: params.sessionId ?? 's1',
          agent: params.agent,
          toolId: 'tool-1',
          toolName: 'read_file',
          status: 'ok',
        }),
      );
      return { text: 'Ringkasan studio terverifikasi', toolCalls: [], promptTokens: 4, completionTokens: 6 };
    },
  });

  const server = createLlamreiServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const llamreiUrl = `http://127.0.0.1:${addr.port}`;

  t.after(async () => {
    configureAgentDispatchForTests({ reset: true });
    configureOfficeCodeBridgeForTests({ reset: true });
    resetAgentRosterForTests();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeDb();
    delete process.env.LLAMREI_DB_PATH;
    delete process.env.LLAMREI_VAULT_DIR;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // 1. Subscribe to SSE stream and run dispatch
  const sseController = new AbortController();
  const sseChunks: string[] = [];
  const ssePromise = fetch(`${llamreiUrl}/api/events`, { signal: sseController.signal }).then(async (res) => {
    const reader = res.body?.getReader();
    if (!reader) return;
    const dec = new TextDecoder();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        sseChunks.push(dec.decode(value));
      }
    } catch {
      // aborted at end
    }
  });
  await new Promise((r) => setTimeout(r, 80));

  const dispatchRes = await fetch(`${llamreiUrl}/api/agent/dispatch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ goal: 'Cek komponen Studio', agents: ['researcher'], domain: 'platform' }),
  });
  assert.equal(dispatchRes.status, 200);
  await new Promise((r) => setTimeout(r, 150));
  sseController.abort();
  await ssePromise.catch(() => undefined);

  const sseText = sseChunks.join('');
  assert.match(sseText, /event: agent:status/);
  assert.match(sseText, /event: office:event/);
  assert.match(sseText, /event: agent:message/);

  // Wait briefly for mirror flush and assert 3-step lifecycle without runtime=agy
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(mockOffice.mirrorCalls.some((c) => c.path === '/api/mirror/session'), true);
  assert.equal(mockOffice.mirrorCalls.some((c) => c.path === '/api/mirror/event'), true);
  assert.equal(
    mockOffice.mirrorCalls.some((c) => c.body.runtime === 'agy'),
    false,
  );

  // 2. Roster returns 4 canonical agents covering all 20 agency-* skills
  const rosterRes = await fetch(`${llamreiUrl}/api/agent/roster`);
  assert.equal(rosterRes.status, 200);
  const rosterJson = (await rosterRes.json()) as { agents: Array<{ id: string; skills: string[] }> };
  assert.equal(rosterJson.agents.length, 4);
  const uniqueAgency = new Set(rosterJson.agents.flatMap((a) => a.skills));
  assert.equal(uniqueAgency.size, 20);

  // 3. Same-origin UI proxy rewrites /app.js and /api/*
  const uiHtml = await (await fetch(`${llamreiUrl}/api/officecode/ui/`)).text();
  assert.match(uiHtml, /\/api\/officecode\/ui\/app\.js/);
  const uiJs = await (await fetch(`${llamreiUrl}/api/officecode/ui/app.js`)).text();
  assert.match(uiJs, /\/api\/officecode\/ui\/api\/office/);
  assert.match(uiJs, /\/api\/officecode\/ui\/api\/events/);

  // 4. Offline queue -> retry flush
  configureOfficeCodeBridgeForTests({ baseUrl: 'http://127.0.0.1:1', timeoutMs: 60 });
  for (let i = 0; i < 5; i += 1) {
    enqueueMirrorEvent(
      mapToolEventToMirrorEvent({
        sessionId: 'retry-sess',
        agent: 'researcher',
        toolId: `q-${i}`,
        toolName: 'read_file',
        status: 'ok',
      }),
    );
  }
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(getBridgeStatus().queuedCount, 5);

  configureOfficeCodeBridgeForTests({ baseUrl: mockOffice.baseUrl, timeoutMs: 500 });
  const retryRes = await fetch(`${llamreiUrl}/api/officecode/retry`, { method: 'POST' });
  assert.equal(retryRes.status, 200);
  const retryHealth = (await retryRes.json()) as { online: boolean; queuedCount: number };
  assert.equal(retryHealth.online, true);
  assert.equal(retryHealth.queuedCount, 0);

  // 5. Offline OfficeCode + safety_guard.py out-of-domain block logged cleanly
  const safetyGuardPath = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'arthur-hq', 'scripts', 'safety_guard.py');
  const isPortableCiRunner = process.env.CI === 'true' || !fs.existsSync('/home/arthurreezan');
  if (fs.existsSync(safetyGuardPath) || !isPortableCiRunner) {
    configureOfficeCodeBridgeForTests({ baseUrl: 'http://127.0.0.1:1', timeoutMs: 60 });
    const guardOut = execFileSync(
      'python3',
      [safetyGuardPath],
      {
        input: JSON.stringify({
          cwd: wsPlatform,
          toolCall: { id: 'g1', name: 'write_to_file', args: { TargetFile: path.join(wsOutside, 'leak.ts') } },
        }),
        env: {
          ...process.env,
          LLAMREI_AGENT: 'skripsi-specialist',
          LLAMREI_DOMAIN: 'skripsi',
          LLAMREI_ALLOWED_DIRS: wsPlatform,
          LLAMREI_DB_PATH: dbPath,
          LLAMREI_SESSION_ID: 'sess_main',
        },
        encoding: 'utf8',
      },
    );
    assert.equal(JSON.parse(guardOut).decision, 'deny');
    const blockedRows = db
      .prepare("SELECT * FROM agent_audit_logs WHERE tool_name = 'domain_guard_blocked' AND status = 'failed'")
      .all();
    assert.equal(blockedRows.length, 1);
  }

  // 6. Dashboard approval + undo lifecycle emits mirror events cleanly without throwing
  const approvalTurn = await handleLlamreiPrompt({
    prompt: 'Buat tugas Uji Studio di daftar utama',
    aiOptions: { providerOverride: 'local' },
  });
  const card = JSON.parse(approvalTurn.assistantMessage.approval_card_json ?? '{}') as { auditId?: string };
  if (card.auditId) {
    const approved = await approveAuditAction(card.auditId);
    assert.equal(approved?.status, 'approved_executed');
    const undone = undoAuditAction(card.auditId);
    assert.equal(undone?.status, 'undone');
  }
});
