import assert from 'node:assert/strict';
import { once } from 'node:events';
import type http from 'node:http';
import test from 'node:test';
import { AGY_AGENT_IDS, type AgentRosterEntry, type OfficeCodeHealth } from '../../shared/ai-protocol.ts';
import { closeDb, getDb, initDatabase } from '../db/connection.ts';
import { sseBus } from '../lib/sse.ts';
import {
  AGENCY_SKILLS_ALL,
  getAgentRoster,
  resetAgentRosterForTests,
  updateAgentRuntimeStatus,
} from '../services/agent-roster.service.ts';
import {
  configureOfficeCodeBridgeForTests,
  finishMirrorSession,
  mapToolEventToMirrorEvent,
  enqueueMirrorEvent,
  startMirrorSession,
} from '../services/officecode-bridge.service.ts';

const previousDbPath = process.env.LLAMREI_DB_PATH;
process.env.LLAMREI_DB_PATH = ':memory:';
const { createLlamreiServer } = await import('../index.ts');
closeDb();
if (previousDbPath === undefined) delete process.env.LLAMREI_DB_PATH;
else process.env.LLAMREI_DB_PATH = previousDbPath;

test('getAgentRoster returns exact 4 real agents and covers all 20 agency-* skills', () => {
  initDatabase(':memory:');
  resetAgentRosterForTests();
  try {
    const roster = getAgentRoster();
    assert.equal(roster.length, 4);
    assert.deepEqual(
      roster.map((a) => a.id),
      [...AGY_AGENT_IDS],
    );

    const llamrei = roster.find((a) => a.id === 'llamrei');
    assert.ok(llamrei);
    assert.deepEqual(llamrei.skills, []);

    const mappedSkills = new Set(roster.flatMap((a) => a.skills));
    assert.equal(AGENCY_SKILLS_ALL.length, 20);
    for (const skill of AGENCY_SKILLS_ALL) {
      assert.equal(mappedSkills.has(skill), true, `Missing agency skill in roster: ${skill}`);
    }
    assert.equal(mappedSkills.size, 20);
  } finally {
    resetAgentRosterForTests();
    closeDb();
  }
});

test('agent-roster tracks real-time runtime transitions from bridge events and direct updates', async () => {
  initDatabase(':memory:');
  resetAgentRosterForTests();
  configureOfficeCodeBridgeForTests({
    reset: true,
    fetchImpl: (async () => new Response('offline', { status: 503 })) as typeof fetch,
  });

  const sseChunks: string[] = [];
  const fakeRes = {
    writableEnded: false,
    write(chunk: string) {
      sseChunks.push(chunk);
      return true;
    },
  } as unknown as http.ServerResponse;
  const unsub = sseBus.subscribe(fakeRes);

  try {
    // 1. Start session -> working
    startMirrorSession({
      sessionId: 'sess_roster_1',
      agent: 'researcher',
      prompt: 'Audit architecture layout',
    });
    let researcher = getAgentRoster().find((a) => a.id === 'researcher');
    assert.equal(researcher?.status, 'working');
    assert.equal(researcher?.activeTask, 'Audit architecture layout');
    assert.equal(researcher?.currentTool, 'session_start');

    // 2. Tool event -> still working with currentTool updated
    enqueueMirrorEvent(
      mapToolEventToMirrorEvent({
        sessionId: 'sess_roster_1',
        agent: 'researcher',
        toolName: 'read_file',
        status: 'running',
        detail: 'package.json',
      }),
    );
    researcher = getAgentRoster().find((a) => a.id === 'researcher');
    assert.equal(researcher?.status, 'working');
    assert.equal(researcher?.currentTool, 'read_file');

    // 3. Finish session -> idle
    finishMirrorSession({
      sessionId: 'sess_roster_1',
      agent: 'researcher',
      outcome: 'done',
    });
    researcher = getAgentRoster().find((a) => a.id === 'researcher');
    assert.equal(researcher?.status, 'idle');
    assert.equal(researcher?.activeTask, null);
    assert.equal(researcher?.currentTool, null);

    // 4. Direct waiting-approval transition with SSE emission
    updateAgentRuntimeStatus(
      {
        agent: 'skripsi-specialist',
        status: 'waiting-approval',
        activeTask: 'Review BAB IV',
        currentTool: 'write_to_file',
      },
      { emitSse: true },
    );
    const skripsi = getAgentRoster().find((a) => a.id === 'skripsi-specialist');
    assert.equal(skripsi?.status, 'waiting-approval');
    assert.equal(skripsi?.currentTool, 'write_to_file');

    assert.ok(sseChunks.some((c) => c.includes('event: agent:status') && c.includes('"researcher"')));
    assert.ok(sseChunks.some((c) => c.includes('event: agent:status') && c.includes('"skripsi-specialist"')));
  } finally {
    unsub();
    configureOfficeCodeBridgeForTests({ reset: true });
    resetAgentRosterForTests();
    closeDb();
  }
});

test('agent-roster reflects agent_audit_logs pending approvals and serves /api/agent/roster & /api/bootstrap', async (t) => {
  initDatabase(':memory:');
  resetAgentRosterForTests();
  configureOfficeCodeBridgeForTests({
    reset: true,
    fetchImpl: (async () => new Response('offline', { status: 503 })) as typeof fetch,
  });

  const db = getDb();
  db.prepare(
    `INSERT INTO agent_audit_logs (id, session_id, user_command, tool_name, tool_args_json, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    'aud_roster_pending',
    'sess_main',
    'Jadwalkan pengingat bimbingan',
    'set_task_alarm_and_calendar',
    JSON.stringify({ agent: 'llamrei', title: 'Bimbingan' }),
    'pending_approval',
    '2026-12-11T06:00:00Z',
  );

  const server = createLlamreiServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
    configureOfficeCodeBridgeForTests({ reset: true });
    resetAgentRosterForTests();
    closeDb();
  });

  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const base = `http://127.0.0.1:${addr.port}`;

  const rosterRes = await fetch(`${base}/api/agent/roster`);
  assert.equal(rosterRes.status, 200);
  const rosterJson = (await rosterRes.json()) as { agents: AgentRosterEntry[] };
  assert.equal(rosterJson.agents.length, 4);
  const llamrei = rosterJson.agents.find((a) => a.id === 'llamrei');
  assert.equal(llamrei?.status, 'waiting-approval');
  assert.equal(llamrei?.lastAuditAt, '2026-12-11T06:00:00Z');
  assert.equal(llamrei?.currentTool, 'set_task_alarm_and_calendar');

  const bootstrapRes = await fetch(`${base}/api/bootstrap`);
  assert.equal(bootstrapRes.status, 200);
  const bootstrapJson = (await bootstrapRes.json()) as {
    agentRoster?: AgentRosterEntry[];
    officeCodeHealth?: OfficeCodeHealth;
  };
  assert.equal(bootstrapJson.agentRoster?.length, 4);
  assert.equal(bootstrapJson.officeCodeHealth?.ok, true);
  assert.equal(bootstrapJson.officeCodeHealth?.online, false);
});
