import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildAntigravityCliArgs,
  formatLlamreiPromptForAgy,
  parseAgyStreamJsonLines,
  parseAgyToolCall,
  resolveAgyAgentName,
  runAntigravityCli,
} from '../ai/antigravity-cli.ts';
import { ModelTransportError } from '../ai/openai-compatible.ts';
import type { AgyToolEvent } from '../ai/provider-types.ts';
import { closeDb, getDb, initDatabase } from '../db/connection.ts';
import {
  getAiBudgetSummary,
  getAiProvidersCatalog,
  invokeAiWithFallback,
  type ProviderAttempt,
} from '../services/ai-provider.service.ts';
import { configureOfficeCodeBridgeForTests } from '../services/officecode-bridge.service.ts';

function setAppSetting(key: string, value: unknown): void {
  getDb()
    .prepare(
      `INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`,
    )
    .run(key, JSON.stringify(value));
}

test('resolveAgyAgentName maps valid agents and falls back to llamrei', () => {
  assert.equal(resolveAgyAgentName('researcher'), 'researcher');
  assert.equal(resolveAgyAgentName(' SKRIPSI-SPECIALIST '), 'skripsi-specialist');
  assert.equal(resolveAgyAgentName('arbitrary;rm -rf'), 'llamrei');
  assert.equal(resolveAgyAgentName(undefined), 'llamrei');
});

test('parseAgyStreamJsonLines parses final response, delta fallback, usage, and errors', () => {
  const withFinal = [
    JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'Halo ' } }),
    JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'Arthur' } }),
    JSON.stringify({
      event: 'result',
      result: { status: 'COMPLETED', response: 'Halo Arthur', usage: { input_tokens: 120, output_tokens: 15 } },
    }),
  ].join('\n');

  const parsed = parseAgyStreamJsonLines(withFinal);
  assert.equal(parsed.text, 'Halo Arthur');
  assert.equal(parsed.promptTokens, 120);
  assert.equal(parsed.completionTokens, 15);
  assert.equal(parsed.status, 'COMPLETED');
  assert.equal(parsed.error, undefined);

  const deltaOnly = [
    JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'Bagian 1 ' } }),
    JSON.stringify({ event: 'step_update', step_update: { step_type: 'agent_response', text_delta: 'Bagian 2' } }),
    JSON.stringify({ event: 'result', result: { status: 'FAILED', error: 'quota hit' } }),
  ].join('\n');
  const parsedDelta = parseAgyStreamJsonLines(deltaOnly);
  assert.equal(parsedDelta.text, 'Bagian 1 Bagian 2');
  assert.equal(parsedDelta.status, 'FAILED');
  assert.equal(parsedDelta.error, 'quota hit');
});

test('parseAgyToolCall extracts valid llamrei_tool_call tags and preserves malformed text', () => {
  const raw = 'Baik, saya buatkan tugasnya.\n<llamrei_tool_call>{"name":"create_task","args":{"title":"Revisi Bab 4","priority":"high"}}</llamrei_tool_call>';
  const parsed = parseAgyToolCall(raw);
  assert.equal(parsed.text, 'Baik, saya buatkan tugasnya.');
  assert.equal(parsed.toolCalls.length, 1);
  assert.equal(parsed.toolCalls[0].name, 'create_task');
  assert.deepEqual(parsed.toolCalls[0].args, { title: 'Revisi Bab 4', priority: 'high' });

  const malformed = 'Hasil mentah <llamrei_tool_call>{not-json</llamrei_tool_call>';
  const fallback = parseAgyToolCall(malformed);
  assert.equal(fallback.toolCalls.length, 0);
  assert.equal(fallback.text, malformed);
});

test('formatLlamreiPromptForAgy includes conversation turns and tool contract', () => {
  const prompt = formatLlamreiPromptForAgy(
    [
      { role: 'system', content: 'Sistem LLAMREI' },
      { role: 'user', content: 'Cek jadwal hari ini' },
    ],
    [{ name: 'get_schedule', description: 'Ambil jadwal', parameters: { type: 'object', properties: {} } }],
  );
  assert.match(prompt, /\[SYSTEM INSTRUCTIONS\]/);
  assert.match(prompt, /\[HEADLESS BRIDGE RULES\]/);
  assert.match(prompt, /\[USER\]\nCek jadwal hari ini/);
  assert.match(prompt, /\[LLAMREI DASHBOARD TOOLS CONTRACT\]/);
  assert.match(prompt, /get_schedule/);
});

test('invokeAiWithFallback routes antigravity_cli with privacy gate, streaming, tool call, and $0 ledger', async () => {
  initDatabase(':memory:');
  try {
    const isolatedFetch = (async () => new Response('{}', { status: 404 })) as typeof fetch;
    const blockedAttempts: ProviderAttempt[] = [];
    const blocked = await invokeAiWithFallback(
      [{ role: 'user', content: 'Data privat' }],
      [],
      {
        providerOverride: 'antigravity_cli',
        containsPrivateContext: true,
        fetchImpl: isolatedFetch,
        onAttempt: (a) => blockedAttempts.push(a),
        cliRunner: async () => {
          throw new Error('must not invoke cliRunner when privacy blocked');
        },
      },
    );
    assert.equal(blocked, null);
    assert.equal(blockedAttempts[0]?.code, 'privacy');

    setAppSetting('ai_allow_cloud_chat_context', true);
    setAppSetting('antigravity_agent', 'llamrei');

    const deltas: string[] = [];
    const res = await invokeAiWithFallback(
      [{ role: 'user', content: 'Buat tugas belajar' }],
      [{ name: 'create_task', description: 'Buat tugas', parameters: { type: 'object', properties: {} } }],
      {
        providerOverride: 'antigravity_cli',
        containsPrivateContext: true,
        fetchImpl: isolatedFetch,
        onDelta: (d) => deltas.push(d),
        cliRunner: async ({ agent, onDelta }) => {
          assert.equal(agent, 'llamrei');
          onDelta?.('Siap, ');
          onDelta?.('diproses.');
          return {
            text: 'Siap, diproses.',
            toolCalls: [{ id: 'agy_1', name: 'create_task', args: { title: 'Belajar' } }],
            promptTokens: 50,
            completionTokens: 20,
          };
        },
      },
    );

    assert.ok(res);
    assert.equal(res.providerUsed, 'antigravity_cli');
    assert.equal(res.modelUsed, 'llamrei');
    assert.equal(res.isFreeTier, true);
    assert.equal(res.text, 'Siap, diproses.');
    assert.equal(res.toolCalls.length, 1);
    assert.deepEqual(deltas, ['Siap, ', 'diproses.']);

    const budget = getAiBudgetSummary();
    assert.equal(budget.callsCount, 1);
    assert.equal(budget.actualSpentUsd, 0);
  } finally {
    closeDb();
  }
});

test('invokeAiWithFallback auto mode tries antigravity_cli when fallback toggle enabled and handles abort/circuit breaker', async () => {
  initDatabase(':memory:');
  try {
    setAppSetting('ai_provider', 'auto');
    setAppSetting('allow_antigravity_cli_fallback', true);
    setAppSetting('ai_allow_cloud_chat_context', false);

    const isolatedFetch = (async () => new Response('{}', { status: 404 })) as typeof fetch;
    const autoRes = await invokeAiWithFallback(
      [{ role: 'user', content: 'Ringkas agenda publik' }],
      [],
      {
        fetchImpl: isolatedFetch,
        cliRunner: async () => ({
          text: 'Agenda aman dari agy.',
          toolCalls: [],
          promptTokens: 10,
          completionTokens: 5,
        }),
      },
    );
    assert.ok(autoRes);
    assert.equal(autoRes.providerUsed, 'antigravity_cli');

    // Abort handling
    const controller = new AbortController();
    const aborted = invokeAiWithFallback(
      [{ role: 'user', content: 'Batalkan' }],
      [],
      {
        providerOverride: 'antigravity_cli',
        signal: controller.signal,
        fetchImpl: isolatedFetch,
        cliRunner: async ({ signal }) => {
          controller.abort();
          signal.throwIfAborted();
          return { text: 'unreachable', toolCalls: [], promptTokens: 0, completionTokens: 0 };
        },
      },
    );
    await assert.rejects(aborted, (err: Error) => err.name === 'AbortError');

    // Circuit breaker opens after repeated transport errors
    const breakerFetch = (async () => new Response('{}', { status: 404 })) as typeof fetch;
    const codes: string[] = [];
    for (let i = 0; i < 6; i++) {
      const attemptLog: ProviderAttempt[] = [];
      await invokeAiWithFallback(
        [{ role: 'user', content: 'Uji circuit' }],
        [],
        {
          providerOverride: 'antigravity_cli',
          fetchImpl: breakerFetch,
          onAttempt: (a) => attemptLog.push(a),
          cliRunner: async () => {
            throw new ModelTransportError('transport_error');
          },
        },
      );
      if (attemptLog[0]) codes.push(attemptLog[0].code);
    }
    assert.ok(codes.includes('transport_error'));
    assert.ok(codes.includes('circuit_open'));
  } finally {
    closeDb();
  }
});

test('getAiProvidersCatalog reflects LLAMREI_DISABLE_CLI_AI for antigravity_cli', async () => {
  initDatabase(':memory:');
  const prev = process.env.LLAMREI_DISABLE_CLI_AI;
  process.env.LLAMREI_DISABLE_CLI_AI = '1';
  try {
    const offlineFetch = (async () => new Response('{}', { status: 503 })) as typeof fetch;
    const catalog = await getAiProvidersCatalog(false, offlineFetch);
    assert.equal(catalog.antigravityCliAvailable, false);
    const agyEntry = catalog.providers.find((p) => p.id === 'antigravity_cli');
    assert.ok(agyEntry);
    assert.equal(agyEntry.configured, false);
    assert.equal(agyEntry.selectedModel, 'llamrei');
  } finally {
    if (prev === undefined) delete process.env.LLAMREI_DISABLE_CLI_AI;
    else process.env.LLAMREI_DISABLE_CLI_AI = prev;
    closeDb();
  }
});

test('parseAgyStreamJsonLines extracts native agy tool-call start/done/error events', () => {
  const stdout = [
    JSON.stringify({ event: 'init', conversation_id: 'conv-1', init: { agent: 'researcher' } }),
    JSON.stringify({
      event: 'step_update',
      step_update: {
        conversation_id: 'conv-1',
        step_index: 2,
        state: 'ACTIVE',
        step_type: 'tool',
        tool_name: 'read_file',
        tool_info: { name: 'read_file', parameters: { Path: '/tmp/package.json' } },
      },
    }),
    JSON.stringify({
      event: 'step_update',
      step_update: {
        conversation_id: 'conv-1',
        step_index: 2,
        state: 'DONE',
        step_type: 'tool',
        tool_name: 'read_file',
        duration_seconds: 0.696,
        tool_info: {
          name: 'read_file',
          parameters: { Path: '/tmp/package.json' },
          output: '40 lines, 1167 bytes',
        },
      },
    }),
    JSON.stringify({
      event: 'step_update',
      step_update: {
        conversation_id: 'conv-1',
        step_index: 3,
        state: 'BLOCKED',
        step_type: 'tool',
        tool_name: 'write_to_file',
        tool_info: { name: 'write_to_file', parameters: { TargetFile: '/outside/file.ts' }, error: 'Denied by hook' },
      },
    }),
    JSON.stringify({
      event: 'result',
      result: { status: 'SUCCESS', response: 'Selesai membaca package.json.' },
    }),
  ].join('\n');

  const parsed = parseAgyStreamJsonLines(stdout, { sessionId: 'sess_stream_1', agent: 'researcher' });
  assert.equal(parsed.toolEvents.length, 3);
  assert.equal(parsed.toolEvents[0].toolName, 'read_file');
  assert.equal(parsed.toolEvents[0].status, 'running');
  assert.equal(parsed.toolEvents[0].detail, '/tmp/package.json');
  assert.equal(parsed.toolEvents[1].status, 'ok');
  assert.equal(parsed.toolEvents[1].durationMs, 696);
  assert.equal(parsed.toolEvents[2].toolName, 'write_to_file');
  assert.equal(parsed.toolEvents[2].status, 'error');
});

test('parseAgyToolCall extracts multiple llamrei_tool_call blocks and preserves malformed blocks', () => {
  const raw = [
    'Langkah 1',
    '<llamrei_tool_call>{"name":"list_clickup_tasks","args":{"status":"In Progress"}}</llamrei_tool_call>',
    'dan',
    '<llamrei_tool_call>{"name":"list_calendar_and_alarms","args":{}}</llamrei_tool_call>',
    '<llamrei_tool_call>{bad-json}</llamrei_tool_call>',
  ].join(' ');

  const parsed = parseAgyToolCall(raw);
  assert.equal(parsed.toolCalls.length, 2);
  assert.equal(parsed.toolCalls[0].name, 'list_clickup_tasks');
  assert.equal(parsed.toolCalls[1].name, 'list_calendar_and_alarms');
  assert.match(parsed.text, /Langkah 1/);
  assert.match(parsed.text, /\{bad-json\}/);
});

test('buildAntigravityCliArgs includes --add-dir entries and never passes --dangerously-skip-permissions', () => {
  const scopedPrompt = formatLlamreiPromptForAgy(
    [{ role: 'user', content: 'Baca skripsi' }],
    [],
    { disableInternalCliTools: false },
  );
  assert.doesNotMatch(scopedPrompt, /DILARANG memanggil tool CLI internal/);
  assert.match(scopedPrompt, /--add-dir/);

  const args = buildAntigravityCliArgs({
    promptText: scopedPrompt,
    agentName: 'skripsi-specialist',
    addDirs: ['/home/arthurreezan/Documents/Kuliah/Skripsi/SKRIPSI-arthur', '/tmp/extra'],
  });

  assert.equal(args.includes('--dangerously-skip-permissions'), false);
  const addDirIndices = args
    .map((v, idx) => (v === '--add-dir' ? idx : -1))
    .filter((idx) => idx !== -1);
  assert.equal(addDirIndices.length, 2);
  assert.equal(args[addDirIndices[0] + 1], '/home/arthurreezan/Documents/Kuliah/Skripsi/SKRIPSI-arthur');
  assert.equal(args[addDirIndices[1] + 1], '/tmp/extra');
});

test('runAntigravityCli streams tool events via onToolEvent, passes --add-dir, and forwards to OfficeCode bridge fail-open', async (t) => {
  configureOfficeCodeBridgeForTests({ reset: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'llamrei-agy-mock-'));
  const fakeAgy = path.join(tmpDir, 'fake-agy');
  const capturedArgsFile = path.join(tmpDir, 'args.json');

  const script = `#!/usr/bin/env node
const fs = require('node:fs');
fs.writeFileSync(${JSON.stringify(capturedArgsFile)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), domain: process.env.LLAMREI_DOMAIN }));
console.log(JSON.stringify({ event: 'step_update', step_update: { step_index: 1, state: 'ACTIVE', step_type: 'tool', tool_name: 'read_file', tool_info: { name: 'read_file', parameters: { Path: 'package.json' } } } }));
console.log(JSON.stringify({ event: 'step_update', step_update: { step_index: 1, state: 'DONE', step_type: 'tool', tool_name: 'read_file', duration_seconds: 0.12, tool_info: { name: 'read_file', parameters: { Path: 'package.json' }, output: 'ok' } } }));
console.log(JSON.stringify({ event: 'step_update', step_update: { step_index: 2, state: 'ACTIVE', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { CommandLine: 'npm test' } } } }));
console.log(JSON.stringify({ event: 'step_update', step_update: { step_index: 3, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'Hasil selesai.' } }));
console.log(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'Hasil selesai.', usage: { input_tokens: 10, output_tokens: 4 } } }));
`;
  fs.writeFileSync(fakeAgy, script, { mode: 0o755 });
  t.after(() => {
    configureOfficeCodeBridgeForTests({ reset: true });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const bridgeCalls: Array<{ path: string; body: Record<string, unknown> }> = [];
  configureOfficeCodeBridgeForTests({
    fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      bridgeCalls.push({ path: url.pathname, body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {} });
      return new Response(JSON.stringify({ ok: true }), { status: url.pathname === '/api/mirror/session' ? 201 : 200 });
    }) as typeof fetch,
  });

  const toolEvents: AgyToolEvent[] = [];
  const deltas: string[] = [];
  const result = await runAntigravityCli({
    agyBin: fakeAgy,
    agent: 'researcher',
    cwd: tmpDir,
    addDirs: [tmpDir],
    disableInternalCliTools: false,
    envOverrides: { LLAMREI_DOMAIN: 'platform' },
    sessionId: 'sess_cli_tool_1',
    printTimeout: '150s',
    messages: [{ role: 'user', content: 'Inspect package.json' }],
    tools: [],
    signal: AbortSignal.timeout(5000),
    onDelta: (d) => deltas.push(d),
    onToolEvent: (ev) => toolEvents.push(ev),
  });

  assert.equal(result.text, 'Hasil selesai.');
  assert.deepEqual(deltas, ['Hasil selesai.']);
  assert.equal(toolEvents.length, 3);
  assert.equal(toolEvents[0].toolName, 'read_file');
  assert.equal(toolEvents[1].status, 'ok');
  assert.equal(toolEvents[2].toolName, 'run_command');

  const captured = JSON.parse(fs.readFileSync(capturedArgsFile, 'utf8')) as { argv: string[]; cwd: string; domain: string };
  assert.equal(captured.cwd, tmpDir);
  assert.equal(captured.domain, 'platform');
  assert.equal(captured.argv.includes('--dangerously-skip-permissions'), false);
  assert.ok(captured.argv.includes('--print-timeout'));
  assert.equal(captured.argv[captured.argv.indexOf('--print-timeout') + 1], '150s');
  assert.ok(captured.argv.includes('--add-dir'));
  assert.ok(captured.argv.includes(tmpDir));

  await new Promise((r) => setTimeout(r, 40));
  assert.ok(bridgeCalls.some((c) => c.path === '/api/mirror/session'));
  assert.ok(bridgeCalls.some((c) => c.path === '/api/mirror/event' && c.body.activity === 'reading'));
  assert.ok(bridgeCalls.some((c) => c.path === '/api/mirror/event' && c.body.activity === 'terminal'));
  assert.ok(bridgeCalls.some((c) => c.path === '/api/mirror/finish' && c.body.outcome === 'done'));
});

