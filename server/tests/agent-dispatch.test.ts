import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { MAX_AGENT_PROMPT_CHARS } from '../../shared/ai-protocol.ts';
import { isPathWithinDir, resolveDomainWorkspace } from '../ai/domain-registry.ts';
import { closeDb, initDatabase } from '../db/connection.ts';
import { createLlamreiServer } from '../index.ts';
import { sseBus } from '../lib/sse.ts';
import {
  computeMemoryConcurrency,
  configureAgentDispatchForTests,
  dispatchAgents,
  parseAuditVerdict,
} from '../services/agent-dispatch.service.ts';
import { resetAgentRosterForTests } from '../services/agent-roster.service.ts';
import { handleLlamreiPrompt, listAuditLogs } from '../services/llamrei-agent.service.ts';
import { configureOfficeCodeBridgeForTests, flushMirrorQueue } from '../services/officecode-bridge.service.ts';

function setupTempEnv(t: test.TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llamrei-dispatch-test-'));
  const dbPath = path.join(dir, 'llamrei.db');
  const wsPlatform = path.join(dir, 'ws-platform');
  const wsOutside = path.join(dir, 'ws-outside');
  fs.mkdirSync(wsPlatform, { recursive: true });
  fs.mkdirSync(wsOutside, { recursive: true });
  process.env.LLAMREI_DB_PATH = dbPath;
  process.env.LLAMREI_VAULT_DIR = dir;
  process.env.LLAMREI_API_TOKEN = 'test-dispatch-token-0123456789abcdef0123456789abcdef';
  const db = initDatabase(dbPath);
  resetAgentRosterForTests();
  configureOfficeCodeBridgeForTests({ reset: true, baseUrl: 'http://127.0.0.1:1', timeoutMs: 80 });
  configureAgentDispatchForTests({ reset: true });

  t.after(() => {
    configureAgentDispatchForTests({ reset: true });
    configureOfficeCodeBridgeForTests({ reset: true });
    resetAgentRosterForTests();
    closeDb();
    delete process.env.LLAMREI_DB_PATH;
    delete process.env.LLAMREI_VAULT_DIR;
    delete process.env.LLAMREI_API_TOKEN;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  return { dir, dbPath, db, wsPlatform, wsOutside };
}

test('computeMemoryConcurrency enforces 400 MB halt, 600 MB parallel gate, and max 2 cap', () => {
  const halted = computeMemoryConcurrency({ availableMb: 399, parallelRequested: true, agentCount: 3 });
  assert.equal(halted.haltedForMemory, true);
  assert.equal(halted.concurrencyUsed, 0);
  assert.match(halted.memoryWarning ?? '', /399 MB/);

  const floorSeq = computeMemoryConcurrency({ availableMb: 400, parallelRequested: true, agentCount: 3 });
  assert.equal(floorSeq.haltedForMemory, false);
  assert.equal(floorSeq.concurrencyUsed, 1);

  const belowParallel = computeMemoryConcurrency({ availableMb: 599, parallelRequested: true, agentCount: 3 });
  assert.equal(belowParallel.haltedForMemory, false);
  assert.equal(belowParallel.concurrencyUsed, 1);

  const parallelAllowed = computeMemoryConcurrency({ availableMb: 600, parallelRequested: true, agentCount: 4 });
  assert.equal(parallelAllowed.haltedForMemory, false);
  assert.equal(parallelAllowed.concurrencyUsed, 2);

  const defaultSeq = computeMemoryConcurrency({ availableMb: 1200, parallelRequested: false, agentCount: 4 });
  assert.equal(defaultSeq.haltedForMemory, false);
  assert.equal(defaultSeq.concurrencyUsed, 1);
});

test('dispatchAgents halts safely below 400 MB without spawning CLI and allows parallel max 2 at >= 600 MB', async (t) => {
  const { wsPlatform } = setupTempEnv(t);
  let calls = 0;

  const halted = await dispatchAgents(
    {
      goal: 'Analisa struktur server',
      agents: ['researcher', 'independent-auditor', 'llamrei'],
      domain: 'platform',
      parallel: true,
    },
    {
      domainDirOverrides: { platform: [wsPlatform] },
      getMemoryStats: () => ({ availableMb: 399 }),
      cliRunner: async () => {
        calls += 1;
        return { text: 'unexpected', toolCalls: [], promptTokens: 1, completionTokens: 1 };
      },
    },
  );
  assert.equal(calls, 0);
  assert.equal(halted.concurrencyUsed, 0);
  assert.equal(halted.iterations, 0);
  assert.equal(halted.memoryAvailableMb, 399);
  assert.equal(halted.assistantMessage.model_used, 'local/ram-gate');
  assert.equal(halted.runs.every((r) => r.status === 'blocked'), true);
  assert.match(halted.assistantMessage.content, /399 MB/);

  // 599 MB downgrades parallel=true to sequential concurrency=1
  let active = 0;
  let maxActiveAt599 = 0;
  const seq599 = await dispatchAgents(
    {
      goal: 'Sequential check at 599 MB',
      agents: ['researcher', 'llamrei'],
      domain: 'platform',
      parallel: true,
    },
    {
      domainDirOverrides: { platform: [wsPlatform] },
      getMemoryStats: () => ({ availableMb: 599 }),
      cliRunner: async (params) => {
        active += 1;
        maxActiveAt599 = Math.max(maxActiveAt599, active);
        await new Promise((r) => setTimeout(r, 25));
        active -= 1;
        return { text: `done:${params.agent}`, toolCalls: [], promptTokens: 5, completionTokens: 5 };
      },
    },
  );
  assert.equal(seq599.concurrencyUsed, 1);
  assert.equal(maxActiveAt599, 1);

  // 600 MB with 3 agents caps concurrent execution at 2
  let active600 = 0;
  let maxActiveAt600 = 0;
  const seenStatusEvents: Array<{ agent: string; status: string }> = [];
  const origEmit = sseBus.emit.bind(sseBus);
  sseBus.emit = (evName, payload) => {
    if (evName === 'agent:status') {
      seenStatusEvents.push(payload as { agent: string; status: string });
    }
    return origEmit(evName, payload);
  };
  t.after(() => {
    sseBus.emit = origEmit;
  });

  const par600 = await dispatchAgents(
    {
      goal: 'Parallel check at 600 MB',
      agents: ['researcher', 'independent-auditor', 'llamrei'],
      domain: 'platform',
      parallel: true,
    },
    {
      domainDirOverrides: { platform: [wsPlatform] },
      getMemoryStats: () => ({ availableMb: 600 }),
      cliRunner: async (params) => {
        active600 += 1;
        maxActiveAt600 = Math.max(maxActiveAt600, active600);
        params.onToolEvent?.({
          id: `t_${params.agent}`,
          sessionId: params.sessionId ?? 's',
          agent: params.agent,
          toolName: 'read_file',
          args: {},
          status: 'running',
          timestamp: new Date().toISOString(),
        });
        await new Promise((r) => setTimeout(r, 35));
        active600 -= 1;
        return { text: `ok:${params.agent}`, toolCalls: [], promptTokens: 5, completionTokens: 5 };
      },
    },
  );
  assert.equal(par600.concurrencyUsed, 2);
  assert.equal(maxActiveAt600, 2);
  assert.equal(par600.runs.length, 3);
  assert.equal(par600.runs.every((r) => r.toolCount === 1), true);
  assert.equal(seenStatusEvents.some((e) => e.agent === 'researcher' && e.status === 'working'), true);
  assert.equal(seenStatusEvents.some((e) => e.agent === 'researcher' && e.status === 'idle'), true);
});

test('3-iteration circuit breaker handles PASS on iteration 2, trips at 3 BLOCKs, and fails closed on malformed verdicts', async (t) => {
  const { wsPlatform } = setupTempEnv(t);

  assert.equal(parseAuditVerdict('Review notes\n[AUDIT_VERDICT] PASS'), 'PASS');
  assert.equal(parseAuditVerdict('[AUDIT_VERDICT]: BLOCK'), 'BLOCK');
  assert.equal(parseAuditVerdict('Looks fine without verdict tag'), null);

  // Iteration 1 REVISE -> Iteration 2 PASS
  let auditorRound = 0;
  const passOn2 = await dispatchAgents(
    {
      goal: 'Audit pass iter 2',
      agents: ['researcher'],
      domain: 'platform',
      requireAudit: true,
    },
    {
      domainDirOverrides: { platform: [wsPlatform] },
      getMemoryStats: () => ({ availableMb: 900 }),
      cliRunner: async (params) => {
        if (params.agent === 'independent-auditor') {
          auditorRound += 1;
          return {
            text: auditorRound === 1 ? 'Fix edge case\n[AUDIT_VERDICT] REVISE' : 'All verified\n[AUDIT_VERDICT] PASS',
            toolCalls: [],
            promptTokens: 5,
            completionTokens: 5,
          };
        }
        return { text: `worker attempt ${auditorRound + 1}`, toolCalls: [], promptTokens: 5, completionTokens: 5 };
      },
    },
  );
  assert.equal(passOn2.iterations, 2);
  assert.equal(passOn2.circuitBreakerTripped, false);
  assert.equal(passOn2.runs.filter((r) => r.agent === 'independent-auditor').length, 2);

  // 3 failures -> trips circuit breaker at 3 (never executes iteration 4), including missing verdict fail-closed
  let calls = 0;
  const tripped = await dispatchAgents(
    {
      goal: 'Audit trip on 3',
      agents: ['researcher'],
      domain: 'platform',
      requireAudit: true,
    },
    {
      domainDirOverrides: { platform: [wsPlatform] },
      getMemoryStats: () => ({ availableMb: 900 }),
      cliRunner: async (params) => {
        calls += 1;
        if (params.agent === 'independent-auditor') {
          if (calls <= 2) {
            return { text: 'Missing verdict tag should fail closed', toolCalls: [], promptTokens: 1, completionTokens: 1 };
          }
          if (calls <= 4) {
            return { text: '[AUDIT_VERDICT] REVISE', toolCalls: [], promptTokens: 1, completionTokens: 1 };
          }
          return { text: '[AUDIT_VERDICT] BLOCK critical gap', toolCalls: [], promptTokens: 1, completionTokens: 1 };
        }
        return { text: 'worker draft', toolCalls: [], promptTokens: 1, completionTokens: 1 };
      },
    },
  );
  assert.equal(tripped.iterations, 3);
  assert.equal(tripped.circuitBreakerTripped, true);
  assert.equal(calls, 6); // 3 worker + 3 auditor, never iteration 4
  assert.deepEqual(
    tripped.runs.filter((r) => r.agent === 'independent-auditor').map((r) => r.auditVerdict),
    ['REVISE', 'REVISE', 'BLOCK'],
  );
  assert.match(tripped.assistantMessage.content, /CIRCUIT BREAKER 3 ITERASI AKTIF/);
});

test('domain-registry rejects workspace outside domain and prevents prefix collisions, and requestId is idempotent', async (t) => {
  const { wsPlatform, wsOutside, dir } = setupTempEnv(t);
  const evilSibling = path.join(dir, 'ws-platform-evil');
  fs.mkdirSync(evilSibling, { recursive: true });
  assert.equal(isPathWithinDir(path.join(evilSibling, 'a.txt'), wsPlatform), false);

  assert.throws(
    () => resolveDomainWorkspace('platform', wsOutside, { platform: [wsPlatform] }),
    /luar batas domain/i,
  );

  let runCount = 0;
  let capturedEnv: Record<string, string> | undefined;
  let capturedAddDirs: string[] | undefined;
  let capturedDisableTools: boolean | undefined;

  const reqId = '11111111-2222-4333-8444-555555555555';
  const deps: NonNullable<Parameters<typeof dispatchAgents>[1]> = {
    domainDirOverrides: { platform: [wsPlatform] },
    getMemoryStats: () => ({ availableMb: 850 }),
    cliRunner: async (params) => {
      runCount += 1;
      capturedEnv = params.envOverrides;
      capturedAddDirs = params.addDirs;
      capturedDisableTools = params.disableInternalCliTools;
      return { text: 'scoped result', toolCalls: [], promptTokens: 2, completionTokens: 2 };
    },
  };

  const first = await dispatchAgents({ goal: 'Cek idempotency', domain: 'platform', requestId: reqId }, deps);
  const second = await dispatchAgents({ goal: 'Cek idempotency', domain: 'platform', requestId: reqId }, deps);
  assert.equal(runCount, 1);
  assert.equal(second.assistantMessage.id, first.assistantMessage.id);
  assert.equal(capturedDisableTools, false);
  assert.deepEqual(capturedAddDirs, [fs.realpathSync(wsPlatform)]);
  assert.equal(capturedEnv?.LLAMREI_AGENT, 'researcher');
  assert.equal(capturedEnv?.LLAMREI_DOMAIN, 'platform');
  assert.equal(capturedEnv?.LLAMREI_ALLOWED_DIRS, fs.realpathSync(wsPlatform));
  assert.ok(capturedEnv?.LLAMREI_DB_PATH);
});

test('POST /api/agent/dispatch enforces auth, CSRF, input validation, and persists consolidated response', async (t) => {
  const { wsPlatform } = setupTempEnv(t);
  configureAgentDispatchForTests({
    domainDirOverrides: { platform: [wsPlatform] },
    getMemoryStats: () => ({ availableMb: 900 }),
    cliRunner: async (params) => ({
      text: `hasil ${params.agent}`,
      toolCalls: [],
      promptTokens: 3,
      completionTokens: 4,
    }),
  });

  const server = createLlamreiServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  // 1. Proxied unauthenticated request -> 401
  const unauthRes = await fetch(`${baseUrl}/api/agent/dispatch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.5' },
    body: JSON.stringify({ goal: 'test' }),
  });
  assert.equal(unauthRes.status, 401);

  // 2. Cross-origin CSRF -> 403
  const csrfRes = await fetch(`${baseUrl}/api/agent/dispatch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example' },
    body: JSON.stringify({ goal: 'test' }),
  });
  assert.equal(csrfRes.status, 403);

  // 3. Invalid inputs -> 400
  for (const badBody of [
    { goal: '   ' },
    { goal: 'x'.repeat(MAX_AGENT_PROMPT_CHARS + 1) },
    { goal: 'ok', agents: ['arbitrary;rm -rf'] },
    { goal: 'ok', domain: 'unknown-domain' },
  ]) {
    const badRes = await fetch(`${baseUrl}/api/agent/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(badBody),
    });
    assert.equal(badRes.status, 400);
  }

  // 4. Valid authenticated request -> 200
  const okRes = await fetch(`${baseUrl}/api/agent/dispatch`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.LLAMREI_API_TOKEN}`,
    },
    body: JSON.stringify({
      goal: 'Ringkas status studio',
      agents: ['researcher'],
      domain: 'platform',
      requestId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    }),
  });
  assert.equal(okRes.status, 200);
  const data = (await okRes.json()) as {
    assistantMessage: { content: string; model_used: string };
    runs: Array<{ agent: string; status: string }>;
    memoryAvailableMb: number;
  };
  assert.equal(data.assistantMessage.model_used, 'antigravity_cli/llamrei');
  assert.match(data.assistantMessage.content, /hasil researcher/);
  assert.equal(data.runs[0].agent, 'researcher');
  assert.equal(data.memoryAvailableMb, 900);
});

test('dispatchAgents injects redacted [RECENT STUDIO CONTEXT], starts @llamrei planner coordinator, and links child parentSessionId', async (t) => {
  const { db, wsPlatform } = setupTempEnv(t);
  const mirrorCalls: Array<{ path: string; body: Record<string, unknown> }> = [];
  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    mirrorCalls.push({ path: url.pathname, body });
    if (url.pathname === '/api/mirror/session') {
      return new Response(JSON.stringify({ run: { id: String(body.sessionId), state: 'walking' } }), { status: 201 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch;

  configureOfficeCodeBridgeForTests({
    baseUrl: 'http://127.0.0.1:8787',
    fetchImpl: mockFetch,
  });

  db.prepare(
    `INSERT INTO chat_messages (id, session_id, role, content, model_used, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    'cmsg_prev_user',
    'sess_main',
    'user',
    'Cek OfficeCode yang error token sk-ant-api03-secretvalue1234567890abcd',
    null,
    '2026-12-11T10:00:00Z',
  );
  db.prepare(
    `INSERT INTO chat_messages (id, session_id, role, content, model_used, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    'cmsg_prev_asst',
    'sess_main',
    'assistant',
    'Butuh detail log error OfficeCode untuk pemeriksaan lanjutan.',
    'antigravity_cli/llamrei',
    '2026-12-11T10:00:05Z',
  );

  const capturedWorkers: Array<{ agent: string; prompt: string; parentSessionId?: string }> = [];
  const deps: NonNullable<Parameters<typeof dispatchAgents>[1]> = {
    domainDirOverrides: { platform: [wsPlatform] },
    getMemoryStats: () => ({ availableMb: 900 }),
    cliRunner: async (params) => {
      capturedWorkers.push({
        agent: params.agent,
        prompt: params.messages[0]?.content ?? '',
        parentSessionId: params.parentSessionId,
      });
      return { text: `ok ${params.agent}`, toolCalls: [], promptTokens: 2, completionTokens: 2 };
    },
  };

  await dispatchAgents(
    {
      goal: 'kenapa eror',
      agents: ['researcher'],
      domain: 'platform',
      sessionId: 'sess_main',
    },
    deps,
  );
  await flushMirrorQueue();
  await flushMirrorQueue();

  assert.equal(capturedWorkers.length, 1);
  assert.equal(capturedWorkers[0].agent, 'researcher');
  assert.match(capturedWorkers[0].prompt, /\[RECENT STUDIO CONTEXT\]/);
  assert.match(capturedWorkers[0].prompt, /Butuh detail log error OfficeCode/);
  assert.doesNotMatch(capturedWorkers[0].prompt, /sk-ant-api03-secretvalue1234567890abcd/);

  const coordId = capturedWorkers[0].parentSessionId;
  assert.ok(coordId && coordId.endsWith('_coordinator'));

  const coordSessionCall = mirrorCalls.find(
    (c) => c.path === '/api/mirror/session' && c.body.sessionId === coordId,
  );
  assert.ok(coordSessionCall);
  assert.equal(coordSessionCall.body.agent, 'llamrei');
  assert.equal(coordSessionCall.body.role, 'planner');

  const coordDelegateEvent = mirrorCalls.find(
    (c) =>
      c.path === '/api/mirror/event' &&
      c.body.sessionId === coordId &&
      c.body.activity === 'delegating' &&
      c.body.state === 'acting',
  );
  assert.ok(coordDelegateEvent);

  const coordFinishCall = mirrorCalls.find(
    (c) => c.path === '/api/mirror/finish' && c.body.sessionId === coordId,
  );
  assert.ok(coordFinishCall);
  assert.equal(coordFinishCall.body.outcome, 'done');

  // Solo @llamrei dispatch without audit loop does not create a self-coordinator
  mirrorCalls.length = 0;
  capturedWorkers.length = 0;
  await dispatchAgents(
    {
      goal: 'status singkat',
      agents: ['llamrei'],
      domain: 'platform',
      sessionId: 'sess_main',
    },
    deps,
  );
  await flushMirrorQueue();
  assert.equal(capturedWorkers[0].parentSessionId, undefined);
  assert.equal(mirrorCalls.length, 0);
});

test('dispatchAgents supports opencode_cli engine and automatic AGY -> OpenCode failover', async (t) => {
  const { db, wsPlatform } = setupTempEnv(t);
  db.prepare(
    `INSERT INTO app_settings (key, value_json) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
  ).run('opencode_model', JSON.stringify('deepseek-v4.1-flash-free'));

  const mockCatalogFetch = (async (input: string | URL | Request) => {
    if (String(input) === 'https://opencode.ai/zen/v1/models') {
      return Response.json({
        data: [
          {
            id: 'deepseek-v4.1-flash-free',
            name: 'DeepSeek V4.1 Flash Free',
            type: 'chat',
            capabilities: { tools: { supported: true } },
            limit: { context: 200000 },
            cost: { text: { input: { price: 0 }, output: { price: 0 } } },
          },
        ],
      });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  // 1. engine: 'auto' fails over from failing AGY to verified-$0 OpenCode
  let agyTried = 0;
  let ocModelSeen = '';
  const failoverRes = await dispatchAgents(
    {
      goal: 'Cek fallback engine',
      agents: ['researcher'],
      domain: 'platform',
      engine: 'auto',
    },
    {
      domainDirOverrides: { platform: [wsPlatform] },
      getMemoryStats: () => ({ availableMb: 900 }),
      fetchImpl: mockCatalogFetch,
      cliRunner: async () => {
        agyTried += 1;
        throw new Error('agy rate limit');
      },
      opencodeCliRunner: async (params) => {
        ocModelSeen = params.model ?? '';
        return {
          text: 'Sukses dari OpenCode fallback',
          toolCalls: [],
          promptTokens: 8,
          completionTokens: 4,
          costUsd: 0,
        };
      },
    },
  );
  assert.equal(agyTried, 1);
  assert.equal(ocModelSeen, 'opencode/deepseek-v4.1-flash-free');
  assert.equal(failoverRes.runs[0].status, 'ok');
  assert.equal(failoverRes.runs[0].engine, 'opencode_cli');
  assert.equal(failoverRes.assistantMessage.model_used, 'opencode_cli/llamrei');
  assert.match(failoverRes.assistantMessage.content, /Sukses dari OpenCode fallback/);

  // 2. Explicit engine: 'opencode_cli' rejects non-opencode routers like 9router/*
  db.prepare(
    `INSERT INTO app_settings (key, value_json) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
  ).run('opencode_model', JSON.stringify('9router/Arthur-OpenCode'));

  const blockedRouterRes = await dispatchAgents(
    {
      goal: 'Harus ditolak',
      agents: ['researcher'],
      domain: 'platform',
      engine: 'opencode_cli',
    },
    {
      domainDirOverrides: { platform: [wsPlatform] },
      getMemoryStats: () => ({ availableMb: 900 }),
      fetchImpl: mockCatalogFetch,
      opencodeCliRunner: async () => ({
        text: 'should never run',
        toolCalls: [],
        promptTokens: 1,
        completionTokens: 1,
        costUsd: 0,
      }),
    },
  );
  assert.equal(blockedRouterRes.runs[0].status, 'error');
  assert.match(blockedRouterRes.runs[0].text, /tidak valid/);
});

test('trading domain fails closed by default (HOLD) and executes only with explicit confirmTradingHold', async (t) => {
  const { wsPlatform } = setupTempEnv(t);
  let cliCalls = 0;

  await assert.rejects(
    () =>
      dispatchAgents(
        { goal: 'Cek trading', agents: ['researcher'], domain: 'trading' },
        {
          domainDirOverrides: { trading: [wsPlatform] },
          getMemoryStats: () => ({ availableMb: 900 }),
          cliRunner: async () => {
            cliCalls += 1;
            return { text: 'blocked', toolCalls: [], promptTokens: 1, completionTokens: 1 };
          },
        },
      ),
    /HOLD/i,
  );
  assert.equal(cliCalls, 0);

  const allowed = await dispatchAgents(
    { goal: 'Review log trading eksplisit', agents: ['researcher'], domain: 'trading', confirmTradingHold: true },
    {
      domainDirOverrides: { trading: [wsPlatform] },
      getMemoryStats: () => ({ availableMb: 900 }),
      cliRunner: async (params) => {
        cliCalls += 1;
        assert.match(params.messages[0]?.content ?? '', /HOLD/);
        return { text: 'Analisa read-only selesai', toolCalls: [], promptTokens: 2, completionTokens: 2 };
      },
    },
  );
  assert.equal(cliCalls, 1);
  assert.equal(allowed.runs[0].status, 'ok');
});

test('A1 authority: enforces DOMAIN_REGISTRY[domain].allowedAgents on dispatch and HTTP /api/agent/dispatch', async (t) => {
  const { wsPlatform } = setupTempEnv(t);
  let cliCalls = 0;

  // Deny: skripsi-specialist is not allowed in platform, personal, lk-feb, kuliah, or trading
  for (const domain of ['platform', 'personal', 'lk-feb', 'kuliah', 'trading'] as const) {
    await assert.rejects(
      () =>
        dispatchAgents(
          {
            goal: 'Disallowed agent check',
            agents: ['researcher', 'skripsi-specialist'],
            domain,
            ...(domain === 'trading' ? { confirmTradingHold: true } : {}),
          },
          {
            domainDirOverrides: { [domain]: [wsPlatform] },
            getMemoryStats: () => ({ availableMb: 900 }),
            cliRunner: async () => {
              cliCalls += 1;
              return { text: 'should not run', toolCalls: [], promptTokens: 1, completionTokens: 1 };
            },
          },
        ),
      (err: unknown) =>
        err instanceof Error &&
        'status' in err &&
        (err as { status: number }).status === 403 &&
        /tidak diizinkan untuk domain/i.test(err.message),
    );
  }
  assert.equal(cliCalls, 0);

  // Allow: skripsi-specialist IS allowed in skripsi domain
  const allowedRes = await dispatchAgents(
    {
      goal: 'Bab 3 skripsi methodology check',
      agents: ['skripsi-specialist'],
      domain: 'skripsi',
    },
    {
      domainDirOverrides: { skripsi: [wsPlatform] },
      getMemoryStats: () => ({ availableMb: 900 }),
      cliRunner: async (params) => {
        cliCalls += 1;
        return { text: `ok:${params.agent}`, toolCalls: [], promptTokens: 2, completionTokens: 2 };
      },
    },
  );
  assert.equal(cliCalls, 1);
  assert.equal(allowedRes.runs[0].status, 'ok');
  assert.equal(allowedRes.runs[0].agent, 'skripsi-specialist');

  // HTTP endpoint /api/agent/dispatch returns 403 for disallowed agent in domain
  const server = createLlamreiServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  t.after(() => {
    server.close();
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const deniedHttp = await fetch(`${baseUrl}/api/agent/dispatch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      goal: 'HTTP disallow test',
      agents: ['skripsi-specialist'],
      domain: 'platform',
    }),
  });
  assert.equal(deniedHttp.status, 403);
  const deniedBody = (await deniedHttp.json()) as { error?: string };
  assert.match(deniedBody.error ?? '', /tidak diizinkan untuk domain/i);
});

test('A4: unifies missionId across agent dispatch runs and agent_audit_logs', async (t) => {
  const { wsPlatform } = setupTempEnv(t);
  const explicitMissionId = 'mis_unified_a4_001';

  const dispatchRes = await dispatchAgents(
    {
      goal: 'Analisa dan catat korelasi misi',
      agents: ['researcher', 'llamrei'],
      domain: 'platform',
      missionId: explicitMissionId,
    },
    {
      domainDirOverrides: { platform: [wsPlatform] },
      getMemoryStats: () => ({ availableMb: 900 }),
      cliRunner: async (params) => ({
        text: `ok:${params.agent}`,
        toolCalls: [],
        promptTokens: 2,
        completionTokens: 2,
      }),
    },
  );
  assert.equal(dispatchRes.missionId, explicitMissionId);
  assert.equal(dispatchRes.runs.length, 2);
  assert.equal(dispatchRes.runs.every((r) => r.missionId === explicitMissionId), true);
  assert.match(dispatchRes.assistantMessage.content, new RegExp(`mission=${explicitMissionId}`));

  // Deterministic missionId is also generated when omitted
  const autoMissionRes = await dispatchAgents(
    {
      goal: 'Auto mission id check',
      agents: ['researcher'],
      domain: 'platform',
    },
    {
      domainDirOverrides: { platform: [wsPlatform] },
      getMemoryStats: () => ({ availableMb: 900 }),
      cliRunner: async () => ({ text: 'ok', toolCalls: [], promptTokens: 1, completionTokens: 1 }),
    },
  );
  assert.match(autoMissionRes.missionId ?? '', /^mis_/);
  assert.equal(autoMissionRes.runs[0].missionId, autoMissionRes.missionId);

  // handleLlamreiPrompt propagates missionId to ApprovalCardData and agent_audit_logs.mission_id
  const promptRes = await handleLlamreiPrompt({
    prompt: 'buka youtube',
    sessionId: 'sess_main',
    missionId: explicitMissionId,
    aiOptions: { providerOverride: 'local' },
  });
  assert.equal(promptRes.missionId, explicitMissionId);
  const card = JSON.parse(promptRes.assistantMessage.approval_card_json ?? '{}') as { missionId?: string; auditId?: string };
  assert.equal(card.missionId, explicitMissionId);

  const missionAudits = listAuditLogs(explicitMissionId);
  assert.equal(missionAudits.length >= 1, true);
  assert.equal(missionAudits[0].id, card.auditId);
  assert.equal(missionAudits[0].mission_id, explicitMissionId);
});
