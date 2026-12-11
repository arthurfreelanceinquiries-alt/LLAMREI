import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { closeDb, initDatabase } from '../db/connection.ts';
import {
  approveAuditAction,
  handleLlamreiPrompt,
  resolveSafeWebLaunchUrl,
} from '../services/llamrei-agent.service.ts';
import { configureOfficeCodeBridgeForTests, flushMirrorQueue } from '../services/officecode-bridge.service.ts';

test('resolveSafeWebLaunchUrl accepts strict HTTPS/YouTube/Google queries and rejects unsafe schemes', () => {
  assert.deepEqual(resolveSafeWebLaunchUrl({ site: 'youtube', query: 'omarchy linux' }), {
    url: 'https://www.youtube.com/results?search_query=omarchy%20linux',
    title: 'Cari di YouTube: omarchy linux',
  });
  assert.deepEqual(resolveSafeWebLaunchUrl({ site: 'google', query: 'node 24' }), {
    url: 'https://www.google.com/search?q=node%2024',
    title: 'Cari di Google: node 24',
  });
  assert.deepEqual(resolveSafeWebLaunchUrl({ site: 'url', url: 'https://antigravity.google/docs' }), {
    url: 'https://antigravity.google/docs',
    title: 'Buka antigravity.google',
  });

  // Fail closed on http, file, javascript, empty
  assert.equal(resolveSafeWebLaunchUrl({ url: 'http://example.com' }), null);
  assert.equal(resolveSafeWebLaunchUrl({ url: 'file:///etc/passwd' }), null);
  assert.equal(resolveSafeWebLaunchUrl({ url: 'javascript:alert(1)' }), null);
  assert.equal(resolveSafeWebLaunchUrl({ site: 'url' }), null);
});

test('open_web_url creates Approval Card, opens cleanly on approval, and closes handleLlamreiPrompt mirror session without leaks', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'llamrei-weblaunch-'));
  const prevDisableBrowser = process.env.LLAMREI_DISABLE_BROWSER_OPEN;
  process.env.LLAMREI_DISABLE_BROWSER_OPEN = '1';
  initDatabase(path.join(tmpDir, 'db.sqlite'));

  const mirrorCalls: Array<{ path: string; body: Record<string, unknown> }> = [];
  configureOfficeCodeBridgeForTests({
    baseUrl: 'http://127.0.0.1:8787',
    fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      mirrorCalls.push({ path: url.pathname, body });
      return new Response(JSON.stringify({ ok: true }), { status: url.pathname === '/api/mirror/session' ? 201 : 200 });
    }) as typeof fetch,
  });

  t.after(() => {
    configureOfficeCodeBridgeForTests({ reset: true });
    closeDb();
    if (prevDisableBrowser === undefined) delete process.env.LLAMREI_DISABLE_BROWSER_OPEN;
    else process.env.LLAMREI_DISABLE_BROWSER_OPEN = prevDisableBrowser;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const turn = await handleLlamreiPrompt({
    prompt: 'coba buka youtube lalu cari omarchy',
    aiOptions: { providerOverride: 'local' },
  });
  await flushMirrorQueue();
  await flushMirrorQueue();

  assert.ok(turn.assistantMessage.approval_card_json);
  const card = JSON.parse(turn.assistantMessage.approval_card_json) as {
    auditId: string;
    toolName: string;
    status: string;
    args: { url?: string };
  };
  assert.equal(card.toolName, 'open_web_url');
  assert.equal(card.status, 'pending_approval');
  assert.equal(card.args.url, 'https://www.youtube.com/results?search_query=omarchy');

  // Verify mirror lifecycle emitted thinking AND closed cleanly (no dangling Setting up workspace)
  assert.equal(mirrorCalls.some((c) => c.path === '/api/mirror/event' && c.body.activity === 'thinking'), true);
  assert.equal(mirrorCalls.some((c) => c.path === '/api/mirror/finish' && c.body.outcome === 'done'), true);

  const approved = await approveAuditAction(card.auditId);
  assert.ok(approved);
  assert.equal(approved.status, 'approved_executed');
});
