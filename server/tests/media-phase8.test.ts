import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { redactAiText } from '../ai/agent-context.ts';
import { closeDb, getDb, initDatabase } from '../db/connection.ts';
import { isPrivateOrReservedIp, listComputerUseLogs, previewSandboxedWebpage } from '../media/computer-use.ts';
import { listMediaPermissions, setMediaPermission } from '../media/permissions.ts';
import { deleteVisionSnapshot, listVisionSnapshots, saveVisionSnapshot } from '../media/vision.ts';
import { getVoiceTelemetry, probeLocalVoiceEngines, recordVoiceMetric } from '../media/voice.ts';
import { handleLlamreiPrompt, resolveSafeWebLaunchUrl } from '../services/llamrei-agent.service.ts';
import { previewPiiScrubbing } from '../system/health.ts';

function setupEnv(t: test.TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llamrei-media-'));
  const dbPath = path.join(dir, 'db.sqlite');
  process.env.LLAMREI_DISABLE_LIBSECRET = '1';
  process.env.LLAMREI_VAULT_DIR = dir;
  initDatabase(dbPath);
  t.after(() => {
    closeDb();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, dbPath };
}

test('media permissions default to deny and enforce explicit opt-in and revocation', (t) => {
  setupEnv(t);
  const initial = listMediaPermissions();
  assert.equal(initial.microphone.optedIn, false);
  assert.equal(initial.screen.optedIn, false);
  assert.equal(initial.camera.optedIn, false);
  assert.equal(initial.computer_use.optedIn, false);

  const afterEnable = setMediaPermission('microphone', true);
  assert.equal(afterEnable.microphone.optedIn, true);
  assert.equal(afterEnable.microphone.revokedAt, null);

  const afterRevoke = setMediaPermission('microphone', false);
  assert.equal(afterRevoke.microphone.optedIn, false);
  assert.ok(afterRevoke.microphone.revokedAt);
});

test('vision snapshots fail closed without opt-in, validate payload bounds, and save optional vault note', (t) => {
  setupEnv(t);
  const tinyPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const validDataUrl = `data:image/png;base64,${tinyPngBase64}`;

  assert.throws(
    () =>
      saveVisionSnapshot({
        source: 'screen',
        title: 'Tab kerja',
        width: 1280,
        height: 720,
        mimeType: 'image/png',
        dataUrl: validDataUrl,
      }),
    (err: unknown) => err instanceof Error && /belum diaktifkan/i.test(err.message),
  );

  setMediaPermission('screen', true);
  assert.throws(
    () =>
      saveVisionSnapshot({
        source: 'screen',
        title: 'Bad mime',
        width: 100,
        height: 100,
        mimeType: 'image/svg+xml',
        dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      }),
    (err: unknown) => err instanceof Error && /PNG, JPEG, atau WebP/i.test(err.message),
  );

  const oversized = `data:image/png;base64,${Buffer.alloc(520 * 1024, 1).toString('base64')}`;
  assert.throws(
    () =>
      saveVisionSnapshot({
        source: 'screen',
        title: 'Too large',
        width: 100,
        height: 100,
        mimeType: 'image/png',
        dataUrl: oversized,
      }),
    (err: unknown) => err instanceof Error && /batas aman/i.test(err.message),
  );

  const saved = saveVisionSnapshot({
    source: 'screen',
    title: 'Ringkasan dashboard',
    width: 1280,
    height: 720,
    mimeType: 'image/png',
    dataUrl: validDataUrl,
    summaryText: 'Catatan tangkapan layar kerja.',
    saveToVault: true,
  });
  assert.equal(saved.source, 'screen');
  assert.ok(saved.savedToVaultId);
  assert.equal(listVisionSnapshots().length, 1);

  assert.equal(deleteVisionSnapshot(saved.id), true);
  assert.equal(listVisionSnapshots().length, 0);
});

test('sandboxed webpage preview and resolveSafeWebLaunchUrl enforce opt-in and block SSRF targets', async (t) => {
  setupEnv(t);

  assert.equal(resolveSafeWebLaunchUrl({ url: 'https://127.0.0.1/admin' }), null);
  assert.equal(resolveSafeWebLaunchUrl({ url: 'https://169.254.169.254/latest/meta-data' }), null);
  assert.equal(resolveSafeWebLaunchUrl({ url: 'https://user:pass@example.com' }), null);
  assert.equal(resolveSafeWebLaunchUrl({ url: 'https://printer.local/status' }), null);

  await assert.rejects(
    () => previewSandboxedWebpage('https://example.com'),
    (err: unknown) => err instanceof Error && /belum diaktifkan/i.test(err.message),
  );

  setMediaPermission('computer_use', true);

  for (const blocked of [
    'http://example.com',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'https://localhost/secret',
    'https://127.0.0.1:4321/api/health',
    'https://10.0.0.5/internal',
    'https://192.168.1.1/',
    'https://169.254.169.254/latest',
    'https://[::1]/',
  ]) {
    await assert.rejects(
      () => previewSandboxedWebpage(blocked),
      (err: unknown) => err instanceof Error,
      `Expected ${blocked} to be rejected`,
    );
  }

  // DNS rebinding to loopback must also be rejected
  await assert.rejects(
    () =>
      previewSandboxedWebpage('https://rebind.example.test', {
        lookupImpl: async () => [{ address: '127.0.0.1', family: 4 }],
      }),
    (err: unknown) => err instanceof Error && /privat atau loopback/i.test(err.message),
  );

  const preview = await previewSandboxedWebpage('https://example.org/docs', {
    lookupImpl: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchImpl: (async () =>
      new Response(
        '<html><head><title>Dokumentasi Uji</title><script>alert(1)</script></head><body><p>Kontak +6281234567890 untuk info.</p></body></html>',
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
      )) as typeof fetch,
  });
  assert.equal(preview.title, 'Dokumentasi Uji');
  assert.equal(preview.untrustedExternalContent, true);
  assert.ok(!preview.excerpt.includes('alert(1)'));
  assert.ok(!preview.excerpt.includes('6281234567890'));
  assert.ok(listComputerUseLogs().some((entry) => entry.outcome === 'ok' && entry.url === 'https://example.org/docs'));
});

test('agent exposes inspect_sandboxed_webpage schema only when computer_use is opted in', async (t) => {
  setupEnv(t);
  getDb().prepare(`INSERT INTO app_settings (key, value_json) VALUES ('ai_provider', '"ollama"') ON CONFLICT(key) DO UPDATE SET value_json = '"ollama"'`).run();
  getDb().prepare(`INSERT INTO app_settings (key, value_json) VALUES ('ollama_model', '"qwen2.5:7b"') ON CONFLICT(key) DO UPDATE SET value_json = '"qwen2.5:7b"'`).run();

  const seenTools: string[][] = [];
  const fakeFetch: typeof fetch = (async (input, init) => {
    const url = String(input);
    if (url.endsWith('/api/tags')) {
      return new Response(JSON.stringify({ models: [{ name: 'qwen2.5:7b' }] }), { status: 200 });
    }
    const body = JSON.parse(String(init?.body ?? '{}')) as { tools?: Array<{ function?: { name?: string } }> };
    seenTools.push((body.tools ?? []).map((item) => item.function?.name ?? ''));
    return new Response(
      JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Selesai.' } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  await handleLlamreiPrompt({
    prompt: 'Halo',
    aiOptions: { providerOverride: 'ollama', fetchImpl: fakeFetch },
  });
  assert.equal(seenTools[0].includes('inspect_sandboxed_webpage'), false);

  setMediaPermission('computer_use', true);
  await handleLlamreiPrompt({
    prompt: 'Halo lagi',
    aiOptions: { providerOverride: 'ollama', fetchImpl: fakeFetch },
  });
  assert.equal(seenTools[1].includes('inspect_sandboxed_webpage'), true);
});

test('voice telemetry computes real p50/p95 latencies, interruption counts, and passes DB integrity after backup/restore', async (t) => {
  const { dir, dbPath } = setupEnv(t);
  for (const ms of [120, 180, 240, 300, 950]) {
    recordVoiceMetric({ direction: 'tts', provider: 'web_speech', durationMs: ms, interrupted: ms === 950 });
  }
  recordVoiceMetric({ direction: 'stt', provider: 'web_speech', durationMs: 410, interrupted: false });

  const telemetry = getVoiceTelemetry();
  assert.equal(telemetry.tts.samples, 5);
  assert.equal(telemetry.tts.interruptedCount, 1);
  assert.equal(telemetry.tts.p50Ms, 240);
  assert.equal(telemetry.tts.p95Ms, 950);
  assert.equal(telemetry.stt.samples, 1);
  assert.equal(telemetry.stt.p50Ms, 410);

  const engines = probeLocalVoiceEngines();
  assert.equal(engines.browserSpeechRecognition, 'client_dependent');
  assert.equal(typeof engines.localWhisperAvailable, 'boolean');

  const backupPath = path.join(dir, 'backup.sqlite');
  getDb().exec(`VACUUM INTO '${backupPath.replace(/'/g, "''")}'`);
  closeDb();
  const restored = initDatabase(backupPath);
  const integrity = restored.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
  const fk = restored.prepare('PRAGMA foreign_key_check').all();
  assert.equal(integrity.integrity_check, 'ok');
  assert.equal(fk.length, 0);
  assert.equal(getVoiceTelemetry().tts.samples, 5);
  assert.ok(fs.existsSync(dbPath));
});

test('computer-use sandbox blocks IPv6 NAT64/Teredo/6to4/CGNAT, redirects, non-text MIME, and caps streaming >256 KB', async (t) => {
  setupEnv(t);
  setMediaPermission('computer_use', true);

  for (const blockedIp of [
    '64:ff9b::127.0.0.1',
    '::ffff:127.0.0.1',
    '::ffff:0:192.168.1.1',
    'fd00::1',
    'fe80::1',
    'fe80::1%eth0',
    '2001::1',
    '2002:7f00:1::1',
    '100.64.0.1',
  ]) {
    assert.equal(isPrivateOrReservedIp(blockedIp), true, `Expected ${blockedIp} to be treated as private/reserved`);
  }
  assert.equal(isPrivateOrReservedIp('1.1.1.1'), false);
  assert.equal(isPrivateOrReservedIp('2606:4700:4700::1111'), false);

  const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];

  await assert.rejects(
    () =>
      previewSandboxedWebpage('https://example.com/redirect', {
        lookupImpl: publicLookup,
        fetchImpl: (async () => new Response('', { status: 302, headers: { Location: 'https://127.0.0.1/' } })) as typeof fetch,
      }),
    (err: unknown) => err instanceof Error && /redirect|pengalihan/i.test(err.message),
  );

  await assert.rejects(
    () =>
      previewSandboxedWebpage('https://example.com/binary.pdf', {
        lookupImpl: publicLookup,
        fetchImpl: (async () =>
          new Response('%PDF-1.4 binary', {
            status: 200,
            headers: { 'Content-Type': 'application/pdf' },
          })) as typeof fetch,
      }),
    (err: unknown) => err instanceof Error && /teks, html, atau json/i.test(err.message),
  );

  let chunksDelivered = 0;
  let canceledByReader = false;
  const largeStream = new ReadableStream<Uint8Array>({
    pull(controller) {
      chunksDelivered += 1;
      controller.enqueue(Buffer.from('A'.repeat(64 * 1024), 'utf8'));
      if (chunksDelivered >= 10) controller.close();
    },
    cancel() {
      canceledByReader = true;
    },
  });

  const truncated = await previewSandboxedWebpage('https://example.com/large-stream', {
    lookupImpl: publicLookup,
    fetchImpl: (async () =>
      new Response(largeStream, {
        status: 200,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      })) as typeof fetch,
  });
  assert.equal(canceledByReader, true);
  assert.ok(chunksDelivered <= 5);
  assert.ok(truncated.excerpt.length <= 2400);
});

test('redactAiText and HTML extraction avoid ReDoS on 256 KB pathological strings and redact-preview bounds payload size', async (t) => {
  setupEnv(t);
  setMediaPermission('computer_use', true);

  const startedAt = performance.now();
  const out1 = redactAiText('A'.repeat(262_144));
  const out2 = redactAiText(`a@${'a'.repeat(262_144)}`);
  const out3 = redactAiText(`-----BEGIN ${'A '.repeat(60_000)}`);
  const elapsedRedaction = performance.now() - startedAt;
  assert.ok(elapsedRedaction < 500, `redactAiText too slow: ${elapsedRedaction}ms`);
  assert.equal(out1.length, 262_144);
  assert.ok(out2.startsWith('a@'));
  assert.ok(out3.startsWith('-----BEGIN '));

  const realRedacted = redactAiText('Kontak user.name+tag@example.co.id & sk-proj-secret1234567890');
  assert.ok(!realRedacted.includes('user.name+tag@example.co.id'));
  assert.ok(realRedacted.includes('[EMAIL_REDACTED]'));
  assert.ok(realRedacted.includes('[KEY_REDACTED]'));

  assert.throws(
    () => previewPiiScrubbing('X'.repeat(100_001)),
    (err: unknown) => (err as { status?: number }).status === 400,
  );

  const maliciousHtml = `<html><head><title>Judul Aman</title></head><body>${'<script '.repeat(30_000)}${'<'.repeat(120_000)}<p>Konten utama terbaca.</p></body></html>`;
  const htmlStart = performance.now();
  const preview = await previewSandboxedWebpage('https://example.com/malformed-html', {
    lookupImpl: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchImpl: (async () =>
      new Response(maliciousHtml, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      })) as typeof fetch,
  });
  const htmlElapsed = performance.now() - htmlStart;
  assert.ok(htmlElapsed < 500, `HTML preview too slow: ${htmlElapsed}ms`);
  assert.equal(preview.title, 'Judul Aman');
});


