import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import test from 'node:test';
import { closeDb, initDatabase } from '../db/connection.ts';
import { sseBus } from '../lib/sse.ts';
import { approveAuditAction, handleLlamreiPrompt } from '../services/llamrei-agent.service.ts';
import {
  checkOfficeCodeHealth,
  configureOfficeCodeBridgeForTests,
  enqueueMirrorEvent,
  finishMirrorSession,
  flushMirrorQueue,
  getBridgeStatus,
  mapAuditToMirrorEvent,
  mapToolEventToMirrorEvent,
  mapToolNameToActivity,
  postMirrorEvent,
  rewriteOfficeCodeHtml,
  rewriteOfficeCodeJs,
  startMirrorSession,
  startOfficeCodeProcess,
} from '../services/officecode-bridge.service.ts';

const previousDbPath = process.env.LLAMREI_DB_PATH;
process.env.LLAMREI_DB_PATH = ':memory:';
const { createLlamreiServer } = await import('../index.ts');
closeDb();
if (previousDbPath === undefined) delete process.env.LLAMREI_DB_PATH;
else process.env.LLAMREI_DB_PATH = previousDbPath;

test('officecode-bridge executes 3-step mirror lifecycle without runtime=agy and re-registers on 404', async () => {
  configureOfficeCodeBridgeForTests({ reset: true });
  try {
    const calls: Array<{ path: string; body: Record<string, unknown> }> = [];
    let simulateNotFoundOnce = false;

    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      calls.push({ path: url.pathname, body });

      if (url.pathname === '/api/mirror/session') {
        return new Response(JSON.stringify({ run: { id: 'mirror-1', state: 'walking' } }), { status: 201 });
      }
      if (url.pathname === '/api/mirror/event') {
        if (simulateNotFoundOnce) {
          simulateNotFoundOnce = false;
          return new Response(JSON.stringify({ error: 'unknown mirrored session' }), { status: 404 });
        }
        return new Response(JSON.stringify({ run: { id: 'mirror-1', state: body.state } }), { status: 200 });
      }
      if (url.pathname === '/api/mirror/finish') {
        return new Response(JSON.stringify({ run: { id: 'mirror-1', state: 'done' } }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    configureOfficeCodeBridgeForTests({
      baseUrl: 'http://127.0.0.1:8787',
      fetchImpl: mockFetch,
    });

    // Step 1 + 2: mapToolEventToMirrorEvent auto-registers session (without runtime: "agy") then sends event
    const readEv = mapToolEventToMirrorEvent({
      sessionId: 'sess_m2_1',
      agent: 'researcher',
      toolName: 'read_file',
      args: { Path: '/tmp/foo.ts' },
      status: 'running',
    });
    assert.equal(readEv.activity, 'reading');
    assert.equal(await postMirrorEvent(readEv), true);

    assert.equal(calls[0].path, '/api/mirror/session');
    assert.equal(calls[0].body.sessionId, 'sess_m2_1');
    assert.equal(calls[0].body.agent, 'researcher');
    assert.equal('runtime' in calls[0].body, false);
    assert.equal(calls[1].path, '/api/mirror/event');
    assert.equal(calls[1].body.activity, 'reading');

    // Simulate OfficeCode restart -> 404 on /api/mirror/event triggers session re-registration + retry
    simulateNotFoundOnce = true;
    const editEv = mapToolEventToMirrorEvent({
      sessionId: 'sess_m2_1',
      agent: 'researcher',
      toolName: 'write_to_file',
      args: { TargetFile: '/tmp/bar.ts' },
      status: 'ok',
      durationMs: 42,
    });
    assert.equal(editEv.activity, 'editing');
    assert.equal(await postMirrorEvent(editEv), true);
    assert.deepEqual(
      calls.slice(2).map((c) => c.path),
      ['/api/mirror/event', '/api/mirror/session', '/api/mirror/event'],
    );
    assert.equal('runtime' in calls[3].body, false);

    // Step 3: finish
    assert.equal(
      await postMirrorEvent({
        kind: 'finish',
        sessionId: 'sess_m2_1',
        agent: 'researcher',
        state: 'done',
        outcome: 'done',
        timestamp: new Date().toISOString(),
      }),
      true,
    );
    assert.equal(calls.at(-1)?.path, '/api/mirror/finish');
    assert.equal(calls.at(-1)?.body.outcome, 'done');

    // Audit mapping check
    const pendingAuditEv = mapAuditToMirrorEvent({
      id: 'aud_1',
      session_id: 'sess_main',
      user_command: 'Buat tugas baru',
      tool_name: 'create_clickup_task',
      tool_args_json: JSON.stringify({ title: 'Uji' }),
      status: 'pending_approval',
      executed_at: null,
      created_at: new Date().toISOString(),
    });
    assert.equal(pendingAuditEv.state, 'waiting-approval');
    assert.equal(pendingAuditEv.activity, 'approval');
  } finally {
    configureOfficeCodeBridgeForTests({ reset: true });
  }
});

test('officecode-bridge is strictly fail-open on timeout, HTTP 5xx, and ECONNREFUSED, without blocking agent turns', async () => {
  initDatabase(':memory:');
  configureOfficeCodeBridgeForTests({ reset: true });
  try {
    // 1. Timeout > timeoutMs
    const slowFetch = ((_input: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        const timer = setTimeout(() => resolve(new Response('{}', { status: 200 })), 500);
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new DOMException('Aborted', 'AbortError'));
        });
      })) as typeof fetch;

    configureOfficeCodeBridgeForTests({ timeoutMs: 35, fetchImpl: slowFetch });
    const ev = mapToolEventToMirrorEvent({
      sessionId: 'sess_timeout',
      agent: 'llamrei',
      toolName: 'run_command',
      status: 'running',
    });
    assert.equal(await postMirrorEvent(ev), false);
    assert.equal((await checkOfficeCodeHealth()).online, false);

    // 2. HTTP 503
    configureOfficeCodeBridgeForTests({
      fetchImpl: (async () => new Response('unavailable', { status: 503 })) as typeof fetch,
    });
    assert.equal(await postMirrorEvent(ev), false);
    assert.match(getBridgeStatus().lastError ?? '', /503/);

    // 3. Real ECONNREFUSED against closed port
    const closedServer = http.createServer();
    closedServer.listen(0, '127.0.0.1');
    await once(closedServer, 'listening');
    const addr = closedServer.address();
    assert.ok(addr && typeof addr !== 'string');
    const closedPort = addr.port;
    await new Promise<void>((resolve) => closedServer.close(() => resolve()));

    configureOfficeCodeBridgeForTests({
      baseUrl: `http://127.0.0.1:${closedPort}`,
      timeoutMs: 250,
      fetchImpl: globalThis.fetch,
    });
    assert.equal(await postMirrorEvent(ev), false);
    assert.equal((await checkOfficeCodeHealth()).online, false);

    // 4. Caller agent turn succeeds seamlessly while OfficeCode is unreachable
    const sseEvents: string[] = [];
    const fakeRes = {
      writableEnded: false,
      write(chunk: string) {
        sseEvents.push(chunk);
        return true;
      },
    } as unknown as http.ServerResponse;
    const unsub = sseBus.subscribe(fakeRes);
    try {
      const turn = await handleLlamreiPrompt({
        prompt: 'Buat tugas uji bridge fail-open',
        aiOptions: { providerOverride: 'local' },
      });
      assert.ok(turn.assistantMessage.content.length > 0);
      assert.ok(sseEvents.some((line) => line.includes('event: office:event')));
      assert.ok(sseEvents.some((line) => line.includes('event: agent:status')));
    } finally {
      unsub();
    }
  } finally {
    configureOfficeCodeBridgeForTests({ reset: true });
    closeDb();
  }
});

test('officecode-bridge bounded queue drops oldest events when full and flushes remaining in order', async () => {
  configureOfficeCodeBridgeForTests({ reset: true });
  try {
    let serverOnline = false;
    const deliveredDetails: string[] = [];

    const toggleFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      if (!serverOnline) {
        throw new Error('ECONNREFUSED');
      }
      const url = new URL(String(input));
      if (url.pathname === '/api/mirror/session') {
        return new Response(JSON.stringify({ run: { id: 'm1' } }), { status: 201 });
      }
      if (url.pathname === '/api/mirror/event') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { detail?: string };
        if (body.detail) deliveredDetails.push(body.detail);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    configureOfficeCodeBridgeForTests({
      maxQueue: 3,
      fetchImpl: toggleFetch,
    });

    for (let i = 1; i <= 5; i++) {
      enqueueMirrorEvent(
        mapToolEventToMirrorEvent({
          sessionId: 'sess_q',
          agent: 'researcher',
          toolName: 'grep_search',
          status: 'running',
          detail: `ev_${i}`,
        }),
      );
    }

    await new Promise((r) => setTimeout(r, 30));
    const statusBeforeFlush = getBridgeStatus();
    assert.equal(statusBeforeFlush.queuedCount, 3);
    assert.equal(statusBeforeFlush.droppedCount, 2);

    serverOnline = true;
    const flushed = await flushMirrorQueue();
    assert.equal(flushed, 3);
    assert.equal(getBridgeStatus().queuedCount, 0);
    assert.deepEqual(deliveredDetails, ['ev_3', 'ev_4', 'ev_5']);
  } finally {
    configureOfficeCodeBridgeForTests({ reset: true });
  }
});

test('officecode-bridge rewrites HTML/JS paths, proxies SSE events, and serves /api/officecode/* routes', async (t) => {
  initDatabase(':memory:');
  configureOfficeCodeBridgeForTests({ reset: true });

  // Verify pure rewriters cover quotes, template literals, and clean embed injection
  assert.equal(rewriteOfficeCodeHtml('<script src="/app.js" defer></script>'), '<script src="/api/officecode/ui/app.js" defer></script>');
  const embedHtml = rewriteOfficeCodeHtml(
    '<html><head><title>OfficeCode</title></head><body><script src="/app.js" defer></script></body></html>',
    { embed: true, theme: 'tactical' },
  );
  assert.match(embedHtml, /id="llamrei-officecode-embed"/);
  assert.match(embedHtml, /\.room-controls[\s\S]*flex-wrap:\s*wrap/);
  assert.match(embedHtml, /\.activity-divider\s*\{\s*display:\s*none/);
  assert.match(embedHtml, /@media \(max-width: 760px\)/);
  assert.match(embedHtml, /data-llamrei-theme.*tactical/);
  assert.match(embedHtml, /\/api\/officecode\/ui\/app\.js/);
  assert.equal(
    rewriteOfficeCodeJs('fetch("/api/office"); fetch(\'/api/runs\'); const x = `/api/projects?verify=${u}`;'),
    'fetch("/api/officecode/ui/api/office"); fetch(\'/api/officecode/ui/api/runs\'); const x = `/api/officecode/ui/api/projects?verify=${u}`;',
  );

  // Spin up mock OfficeCode HTTP server
  const mockOffice = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/api/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, service: 'officecode' }));
      return;
    }
    if (url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<html><body><script src="/app.js" defer></script></body></html>');
      return;
    }
    if (url.pathname === '/app.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
      res.end('fetch("/api/office"); new EventSource("/api/events");');
      return;
    }
    if (url.pathname === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.write('event: snapshot\ndata: {"events":[]}\n\n');
      res.end();
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });
  mockOffice.listen(0, '127.0.0.1');
  await once(mockOffice, 'listening');
  t.after(() => {
    mockOffice.closeAllConnections();
    mockOffice.close();
  });
  const mockAddr = mockOffice.address();
  assert.ok(mockAddr && typeof mockAddr !== 'string');

  configureOfficeCodeBridgeForTests({
    baseUrl: `http://127.0.0.1:${mockAddr.port}`,
    fetchImpl: globalThis.fetch,
  });

  const server = createLlamreiServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
    configureOfficeCodeBridgeForTests({ reset: true });
    closeDb();
  });
  const srvAddr = server.address();
  assert.ok(srvAddr && typeof srvAddr !== 'string');
  const base = `http://127.0.0.1:${srvAddr.port}`;

  const healthRes = await fetch(`${base}/api/officecode/health`);
  assert.equal(healthRes.status, 200);
  const healthJson = (await healthRes.json()) as { ok: boolean; online: boolean; port: number };
  assert.equal(healthJson.ok, true);
  assert.equal(healthJson.online, true);
  assert.equal(healthJson.port, mockAddr.port);

  const redirectRes = await fetch(`${base}/api/officecode/ui`, { redirect: 'manual' });
  assert.equal(redirectRes.status, 302);
  assert.equal(redirectRes.headers.get('location'), '/api/officecode/ui/');

  const htmlRes = await fetch(`${base}/api/officecode/ui/`);
  assert.equal(htmlRes.status, 200);
  const htmlText = await htmlRes.text();
  assert.match(htmlText, /\/api\/officecode\/ui\/app\.js/);

  const jsRes = await fetch(`${base}/api/officecode/ui/app.js`);
  assert.equal(jsRes.status, 200);
  const jsText = await jsRes.text();
  assert.match(jsText, /\/api\/officecode\/ui\/api\/office/);
  assert.match(jsText, /\/api\/officecode\/ui\/api\/events/);

  const sseRes = await fetch(`${base}/api/officecode/ui/api/events`);
  assert.equal(sseRes.status, 200);
  const sseText = await sseRes.text();
  assert.match(sseText, /event: snapshot/);
});

test('startOfficeCodeProcess enforces >= 400 MB MemAvailable safety check', async () => {
  configureOfficeCodeBridgeForTests({ reset: true });
  try {
    configureOfficeCodeBridgeForTests({
      memAvailableMb: 250,
      fetchImpl: (async () => {
        throw new Error('ECONNREFUSED');
      }) as typeof fetch,
    });
    const res = await startOfficeCodeProcess();
    assert.equal(res.online, false);
    assert.match(res.lastError ?? '', /250 MB.*400 MB/);
  } finally {
    configureOfficeCodeBridgeForTests({ reset: true });
  }
});

test('officecode-bridge forwards distinct parentSessionId and omits self-parent on /api/mirror/session', async () => {
  configureOfficeCodeBridgeForTests({ reset: true });
  try {
    const sessionBodies: Array<Record<string, unknown>> = [];
    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      if (url.pathname === '/api/mirror/session') {
        sessionBodies.push(body);
        return new Response(JSON.stringify({ run: { id: String(body.sessionId), state: 'walking' } }), { status: 201 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    configureOfficeCodeBridgeForTests({
      baseUrl: 'http://127.0.0.1:8787',
      fetchImpl: mockFetch,
    });

    assert.equal(
      await postMirrorEvent({
        kind: 'session',
        sessionId: 'child_worker_1',
        parentSessionId: 'coord_planner_1',
        agent: 'researcher',
        role: 'researcher',
        state: 'walking',
        timestamp: new Date().toISOString(),
      }),
      true,
    );

    assert.equal(
      await postMirrorEvent({
        kind: 'session',
        sessionId: 'self_parent_1',
        parentSessionId: 'self_parent_1',
        agent: 'llamrei',
        role: 'planner',
        state: 'walking',
        timestamp: new Date().toISOString(),
      }),
      true,
    );

    assert.equal(sessionBodies.length, 2);
    assert.equal(sessionBodies[0].sessionId, 'child_worker_1');
    assert.equal(sessionBodies[0].parentSessionId, 'coord_planner_1');
    assert.equal('runtime' in sessionBodies[0], false);

    assert.equal(sessionBodies[1].sessionId, 'self_parent_1');
    assert.equal('parentSessionId' in sessionBodies[1], false);
  } finally {
    configureOfficeCodeBridgeForTests({ reset: true });
  }
});

test('officecode-bridge accelerates OfficeCode route motion, coalesces transient lag, and prevents sess_main ghosts', async () => {
  initDatabase(':memory:');
  configureOfficeCodeBridgeForTests({ reset: true });
  try {
    // 1. JS motion patch accelerates bundled app.js without altering generic snippets
    const patched = rewriteOfficeCodeJs(
      'function advanceTimedRoute(point, route, elapsedMs) {\n  return advanceRoute(point, route, Math.max(0, Math.min(80, elapsedMs)) * 0.12);\n}\nconst entrance = prior?.point ?? arrivalPoint(feet);\nfetch("/api/runs");',
    );
    assert.match(patched, /Math\.min\(500, elapsedMs\)\) \* 0\.85/);
    assert.match(patched, /station !== "arrival" && station !== "approval" \? feet : arrivalPoint\(feet\)/);
    assert.match(patched, /\/api\/officecode\/ui\/api\/runs/);
    assert.equal(mapToolNameToActivity('ask_question'), 'approval');

    // 2. Transient running updates coalesce and purge when finish is queued while preserving toolResult history
    const calls: Array<{ path: string; body: Record<string, unknown> }> = [];
    configureOfficeCodeBridgeForTests({
      baseUrl: 'http://127.0.0.1:8787',
      fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input));
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        calls.push({ path: url.pathname, body });
        return new Response(JSON.stringify({ ok: true }), { status: url.pathname === '/api/mirror/session' ? 201 : 200 });
      }) as typeof fetch,
    });

    // Offline while queueing rapid transient hops + toolResult + finish
    configureOfficeCodeBridgeForTests({ baseUrl: 'http://127.0.0.1:1', timeoutMs: 25 });
    startMirrorSession({ sessionId: 'fast_sess', agent: 'researcher', prompt: 'Cek motion' });
    enqueueMirrorEvent(mapToolEventToMirrorEvent({ sessionId: 'fast_sess', agent: 'researcher', toolName: 'read_file', status: 'running', detail: 'a.ts' }));
    enqueueMirrorEvent(mapToolEventToMirrorEvent({ sessionId: 'fast_sess', agent: 'researcher', toolName: 'edit_file', status: 'running', detail: 'b.ts' }));
    enqueueMirrorEvent(mapToolEventToMirrorEvent({ sessionId: 'fast_sess', agent: 'researcher', toolName: 'edit_file', status: 'ok', detail: 'b.ts' }));
    enqueueMirrorEvent(mapToolEventToMirrorEvent({ sessionId: 'fast_sess', agent: 'researcher', toolName: 'run_command', status: 'running', detail: 'npm test' }));
    finishMirrorSession({ sessionId: 'fast_sess', agent: 'researcher', outcome: 'done' });

    // Stale running updates were purged on finish, keeping only session + toolResult(ok) + finish
    assert.equal(getBridgeStatus().queuedCount, 3);

    configureOfficeCodeBridgeForTests({
      baseUrl: 'http://127.0.0.1:8787',
      fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input));
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        calls.push({ path: url.pathname, body });
        return new Response(JSON.stringify({ ok: true }), { status: url.pathname === '/api/mirror/session' ? 201 : 200 });
      }) as typeof fetch,
    });
    await flushMirrorQueue();
    assert.deepEqual(
      calls.map((c) => c.path),
      ['/api/mirror/session', '/api/mirror/event', '/api/mirror/finish'],
    );

    // 3. Approval card inside handleLlamreiPrompt stays on turn mirrorSessionId and never spawns ghost sess_main
    calls.length = 0;
    const prevDisableBrowser = process.env.LLAMREI_DISABLE_BROWSER_OPEN;
    process.env.LLAMREI_DISABLE_BROWSER_OPEN = '1';
    try {
      const turn = await handleLlamreiPrompt({
        prompt: 'buka youtube',
        aiOptions: { providerOverride: 'local' },
      });
      await flushMirrorQueue();
      await flushMirrorQueue();
      const card = JSON.parse(turn.assistantMessage.approval_card_json ?? '{}') as { auditId: string };
      assert.ok(card.auditId);
      assert.equal(
        calls.some((c) => c.body.sessionId === 'sess_main'),
        false,
        'Should never spawn phantom sess_main ghost session for prompt approval cards',
      );
      const turnSessionIds = new Set(calls.map((c) => String(c.body.sessionId)));
      assert.equal(turnSessionIds.size, 1);
      await approveAuditAction(card.auditId);
      await flushMirrorQueue();
      assert.equal(
        calls.some((c) => c.body.sessionId === 'sess_main'),
        false,
      );
    } finally {
      if (prevDisableBrowser === undefined) delete process.env.LLAMREI_DISABLE_BROWSER_OPEN;
      else process.env.LLAMREI_DISABLE_BROWSER_OPEN = prevDisableBrowser;
    }
  } finally {
    configureOfficeCodeBridgeForTests({ reset: true });
    closeDb();
  }
});
