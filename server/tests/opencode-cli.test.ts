import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ModelTransportError } from '../ai/openai-compatible.ts';
import {
  buildOpenCodeCliArgs,
  normalizeOpenCodeModelId,
  parseOpenCodeStreamJsonLines,
  resolveOpenCodeAgentMode,
  runOpenCodeCli,
} from '../ai/opencode-cli.ts';
import type { AgyToolEvent } from '../ai/provider-types.ts';
import { closeDb, getDb, initDatabase } from '../db/connection.ts';
import {
  getAiBudgetSummary,
  invokeAiWithFallback,
  type ProviderAttempt,
} from '../services/ai-provider.service.ts';
import { configureOfficeCodeBridgeForTests } from '../services/officecode-bridge.service.ts';

function setAppSetting(key: string, value: unknown): void {
  getDb()
    .prepare(
      `INSERT INTO app_settings (key, value_json) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
    )
    .run(key, JSON.stringify(value));
}

function verifiedCatalogFetch(freeModelIds: string[]): typeof fetch {
  return (async (input: string | URL | Request) => {
    if (String(input) === 'https://opencode.ai/zen/v1/models') {
      return Response.json({
        data: freeModelIds.map((id) => ({
          id,
          name: id,
          type: 'chat',
          capabilities: { tools: { supported: true } },
          limit: { context: 200000 },
          cost: { text: { input: { price: 0 }, output: { price: 0 } } },
        })),
      });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
}

test('normalizeOpenCodeModelId accepts opencode/* free IDs and blocks non-opencode routers', () => {
  assert.deepEqual(normalizeOpenCodeModelId('big-pickle'), {
    bareId: 'big-pickle',
    cliModel: 'opencode/big-pickle',
  });
  assert.deepEqual(normalizeOpenCodeModelId('opencode/deepseek-v4.1-flash-free'), {
    bareId: 'deepseek-v4.1-flash-free',
    cliModel: 'opencode/deepseek-v4.1-flash-free',
  });

  // Never allow unverified custom routers or paid external providers
  assert.equal(normalizeOpenCodeModelId('9router/Arthur-OpenCode'), null);
  assert.equal(normalizeOpenCodeModelId('openai/gpt-5'), null);
  assert.equal(normalizeOpenCodeModelId('opencode/'), null);
  assert.equal(normalizeOpenCodeModelId('bad model with spaces'), null);

  assert.equal(resolveOpenCodeAgentMode('researcher', true), 'plan');
  assert.equal(resolveOpenCodeAgentMode('independent-auditor', false), 'plan');
  assert.equal(resolveOpenCodeAgentMode('researcher', false), 'build');

  const args = buildOpenCodeCliArgs({
    promptText: 'Halo',
    cliModel: 'opencode/big-pickle',
    agentMode: 'plan',
  });
  assert.deepEqual(args, [
    'run',
    '--format',
    'json',
    '--model',
    'opencode/big-pickle',
    '--agent',
    'plan',
    '--archived',
    'Halo',
  ]);
  assert.equal(args.includes('--auto'), false);
});

test('parseOpenCodeStreamJsonLines extracts text, tool_use, tokens, costUsd, and errors', () => {
  const stdout = [
    JSON.stringify({ type: 'step_start', sessionID: 'ses_1', part: { type: 'step-start' } }),
    JSON.stringify({
      type: 'tool_use',
      sessionID: 'ses_1',
      part: {
        id: 'call_1',
        tool: 'read',
        state: {
          status: 'completed',
          input: { path: '/tmp/foo.ts' },
          time: { start: 1000, end: 1120 },
        },
      },
    }),
    JSON.stringify({
      type: 'step_finish',
      sessionID: 'ses_1',
      part: { reason: 'tool-calls', cost: 0, tokens: { input: 100, output: 15, reasoning: 5 } },
    }),
    JSON.stringify({
      type: 'text',
      sessionID: 'ses_1',
      part: { text: 'Selesai membaca file.' },
    }),
    JSON.stringify({
      type: 'step_finish',
      sessionID: 'ses_1',
      part: { reason: 'stop', cost: 0, tokens: { input: 50, output: 20, reasoning: 0 } },
    }),
  ].join('\n');

  const parsed = parseOpenCodeStreamJsonLines(stdout, { sessionId: 'ses_test', agent: 'researcher' });
  assert.equal(parsed.text, 'Selesai membaca file.');
  assert.equal(parsed.promptTokens, 150);
  assert.equal(parsed.completionTokens, 40);
  assert.equal(parsed.costUsd, 0);
  assert.equal(parsed.status, 'COMPLETED');
  assert.equal(parsed.toolEvents.length, 1);
  assert.equal(parsed.toolEvents[0].toolName, 'read');
  assert.equal(parsed.toolEvents[0].status, 'ok');
  assert.equal(parsed.toolEvents[0].durationMs, 120);
  assert.equal(parsed.toolEvents[0].detail, '/tmp/foo.ts');
});

test('runOpenCodeCli streams deltas/tools at $0 and rejects non-zero cost runs', async (t) => {
  configureOfficeCodeBridgeForTests({ reset: true, baseUrl: 'http://127.0.0.1:1', timeoutMs: 80 });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'llamrei-oc-mock-'));
  const fakeOc = path.join(tmpDir, 'fake-opencode');
  fs.writeFileSync(
    fakeOc,
    `#!/usr/bin/env node
const reportedCost = Number(process.env.FAKE_OC_COST || '0');
console.log(JSON.stringify({ type: 'step_start', sessionID: 'ses_mock', part: { type: 'step-start' } }));
console.log(JSON.stringify({
  type: 'tool_use',
  sessionID: 'ses_mock',
  part: { id: 'tc_1', tool: 'glob', state: { status: 'completed', input: { pattern: '*.ts' }, time: { start: 10, end: 35 } } }
}));
console.log(JSON.stringify({
  type: 'text',
  sessionID: 'ses_mock',
  part: { text: 'Analisa selesai.<llamrei_tool_call>{"name":"get_briefing","args":{}}</llamrei_tool_call>' }
}));
console.log(JSON.stringify({
  type: 'step_finish',
  sessionID: 'ses_mock',
  part: { reason: 'stop', cost: reportedCost, tokens: { input: 20, output: 10, reasoning: 0 } }
}));
`,
    { mode: 0o755 },
  );

  t.after(() => {
    configureOfficeCodeBridgeForTests({ reset: true });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const deltas: string[] = [];
  const toolEvents: AgyToolEvent[] = [];
  const res = await runOpenCodeCli({
    opencodeBin: fakeOc,
    agent: 'researcher',
    model: 'opencode/deepseek-v4.1-flash-free',
    messages: [{ role: 'user', content: 'Cek berkas' }],
    tools: [],
    signal: new AbortController().signal,
    disableInternalCliTools: false,
    cwd: tmpDir,
    onDelta: (d) => deltas.push(d),
    onToolEvent: (ev) => toolEvents.push(ev),
  });

  assert.equal(res.text, 'Analisa selesai.');
  assert.equal(res.toolCalls.length, 1);
  assert.equal(res.toolCalls[0].name, 'get_briefing');
  assert.equal(res.costUsd, 0);
  assert.equal(deltas.join(''), 'Analisa selesai.');
  assert.equal(toolEvents.length, 1);
  assert.equal(toolEvents[0].toolName, 'glob');

  await assert.rejects(
    runOpenCodeCli({
      opencodeBin: fakeOc,
      agent: 'researcher',
      model: 'opencode/deepseek-v4.1-flash-free',
      messages: [{ role: 'user', content: 'Tes charge' }],
      tools: [],
      signal: new AbortController().signal,
      envOverrides: { FAKE_OC_COST: '0.02' },
    }),
    (err: unknown) => err instanceof ModelTransportError && err.outcome === 'unexpected_cost',
  );
});

test('invokeAiWithFallback routes auto failover antigravity_cli -> verified-free opencode_cli and enforces $0 cost', async () => {
  initDatabase(':memory:');
  try {
    setAppSetting('ai_provider', 'auto');
    setAppSetting('allow_antigravity_cli_fallback', true);
    setAppSetting('allow_opencode_cli_fallback', true);
    setAppSetting('ai_allow_cloud_chat_context', true);
    setAppSetting('opencode_model', 'deepseek-v4.1-flash-free');

    // 1. Fails closed when catalog refuses free status
    const unverifiedAttempts: ProviderAttempt[] = [];
    const blockedRes = await invokeAiWithFallback(
      [{ role: 'user', content: 'Halo' }],
      [],
      {
        providerOverride: 'opencode_cli',
        fetchImpl: (async () => new Response('{}', { status: 503 })) as typeof fetch,
        onAttempt: (a) => unverifiedAttempts.push(a),
        opencodeCliRunner: async () => ({
          text: 'should not run',
          toolCalls: [],
          promptTokens: 1,
          completionTokens: 1,
          costUsd: 0,
        }),
      },
    );
    assert.equal(blockedRes, null);
    assert.equal(unverifiedAttempts[0]?.code, 'unverified_price');

    // 2. Auto failover from failing antigravity_cli to verified-free opencode_cli
    const autoAttempts: ProviderAttempt[] = [];
    const autoRes = await invokeAiWithFallback(
      [{ role: 'user', content: 'Fallback check' }],
      [],
      {
        fetchImpl: verifiedCatalogFetch(['deepseek-v4.1-flash-free', 'big-pickle']),
        onAttempt: (a) => autoAttempts.push(a),
        cliRunner: async () => {
          throw new ModelTransportError('rate_limited');
        },
        opencodeCliRunner: async ({ model }) => ({
          text: `Dari OpenCode (${model})`,
          toolCalls: [],
          promptTokens: 12,
          completionTokens: 8,
          costUsd: 0,
        }),
      },
    );
    assert.ok(autoRes);
    assert.equal(autoRes.providerUsed, 'opencode_cli');
    assert.equal(autoRes.modelUsed, 'opencode/deepseek-v4.1-flash-free');
    assert.equal(autoRes.isFreeTier, true);
    assert.equal(autoAttempts.some((a) => a.provider === 'antigravity_cli' && a.code === 'rate_limited'), true);
    assert.equal(autoAttempts.some((a) => a.provider === 'opencode_cli' && a.code === 'success'), true);

    // 3. Reported cost > 0 trips unexpected_cost and blocks subsequent calls for that model
    setAppSetting('opencode_model', 'big-pickle');
    const chargeRes = await invokeAiWithFallback(
      [{ role: 'user', content: 'Charge check' }],
      [],
      {
        providerOverride: 'opencode_cli',
        fetchImpl: verifiedCatalogFetch(['big-pickle']),
        opencodeCliRunner: async () => ({
          text: 'paid!',
          toolCalls: [],
          promptTokens: 5,
          completionTokens: 5,
          costUsd: 0.03,
        }),
      },
    );
    assert.equal(chargeRes, null);
    assert.ok(getAiBudgetSummary().actualSpentUsd >= 0.03);

    const repeatAttempts: ProviderAttempt[] = [];
    const secondTry = await invokeAiWithFallback(
      [{ role: 'user', content: 'Repeat after charge' }],
      [],
      {
        providerOverride: 'opencode_cli',
        fetchImpl: verifiedCatalogFetch(['big-pickle']),
        onAttempt: (a) => repeatAttempts.push(a),
        opencodeCliRunner: async () => ({
          text: 'must not execute',
          toolCalls: [],
          promptTokens: 1,
          completionTokens: 1,
          costUsd: 0,
        }),
      },
    );
    assert.equal(secondTry, null);
    assert.equal(repeatAttempts[0]?.code, 'unexpected_cost');
  } finally {
    closeDb();
  }
});
