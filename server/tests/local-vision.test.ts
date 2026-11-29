import assert from 'node:assert/strict';
import test from 'node:test';
import { closeDb, getDb, initDatabase } from '../db/connection.ts';
import { askLocalVision, localVisionStatus } from '../vision/service.ts';

const image = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 2, 0xff, 0xd9]).toString('base64');
const input = { image, model: 'fixture-vision:latest', question: 'Ada apa pada gambar fixture?' };

function setting(key: string, value: unknown) {
  getDb().prepare('INSERT INTO app_settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json')
    .run(key, JSON.stringify(value));
}

const getTags = () => Response.json({ models: [
  { name: input.model }, { model: 'relay-image:latest', remote_host: 'https://example.invalid' }, { model: 'model-cloud' },
] });

test('vision uses only an installed reviewed loopback model even with cloud chat allowed', async (t) => {
  const db = initDatabase(':memory:');
  t.after(closeDb);
  setting('ollama_model', 'fixture-vision');
  setting('ai_provider', 'gemini');
  setting('ai_allow_cloud_chat_context', true);
  const before = db.prepare('SELECT COUNT(*) AS count FROM chat_messages').get();
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (url, config) => {
    const target = new URL(String(url));
    assert.equal(target.origin, 'http://127.0.0.1:11434');
    assert.equal(config?.redirect, 'error');
    calls.push(target.pathname);
    if (target.pathname === '/api/tags') return getTags();
    const body = JSON.parse(String(config?.body));
    if (target.pathname === '/api/show') {
      assert.deepEqual(body, { model: input.model });
      return Response.json({ capabilities: ['completion', 'vision'] });
    }
    assert.equal(target.pathname, '/api/chat');
    assert.equal(body.stream, false);
    assert.equal(body.tools, undefined);
    assert.equal(body.model, input.model);
    assert.deepEqual(body.messages[1], { role: 'user', content: input.question, images: [image] });
    return Response.json({ done: true, message: { content: 'Objek fixture terlihat.' } });
  };
  assert.deepEqual(await localVisionStatus({ fetchImpl }), { state: 'online', selectedModel: input.model, models: [input.model] });
  assert.deepEqual(await askLocalVision(input, { fetchImpl }), { model: input.model, text: 'Objek fixture terlihat.' });
  assert.deepEqual(calls, ['/api/tags', '/api/tags', '/api/show', '/api/chat']);
  assert.deepEqual(db.prepare('SELECT COUNT(*) AS count FROM chat_messages').get(), before);
});

test('invalid frames, hosted endpoints, remote aliases and text-only models cannot receive images', async (t) => {
  initDatabase(':memory:');
  t.after(closeDb);
  const unexpected: typeof fetch = async () => assert.fail('Expected no local or remote request');
  await assert.rejects(() => askLocalVision({ ...input, image: 'bm90LWFuLWltYWdl' }, { fetchImpl: unexpected }), { status: 400 });
  setting('ollama_base_url', 'https://example.invalid/v1');
  await assert.rejects(() => askLocalVision(input, { fetchImpl: unexpected }), { status: 409 });
  assert.equal((await localVisionStatus({ fetchImpl: unexpected })).state, 'local_endpoint_required');
  setting('ollama_base_url', 'http://127.0.0.1:11434/v1');
  const calls: string[] = [];
  let details: object = { capabilities: ['completion'] };
  const fetchImpl: typeof fetch = async (url) => {
    calls.push(new URL(String(url)).pathname);
    return String(url).endsWith('/api/tags') ? getTags() : Response.json(details);
  };
  await assert.rejects(() => askLocalVision({ ...input, model: 'relay-image:latest' }, { fetchImpl }), { status: 409 });
  await assert.rejects(() => askLocalVision(input, { fetchImpl }), { status: 422 });
  details = { capabilities: ['vision'], remote_model: 'relay' };
  await assert.rejects(() => askLocalVision(input, { fetchImpl }), { status: 422 });
  assert.deepEqual(calls, ['/api/tags', '/api/tags', '/api/show', '/api/tags', '/api/show']);
});

test('cancellation and incomplete answers release the analysis slot', async (t) => {
  initDatabase(':memory:');
  t.after(closeDb);
  const controller = new AbortController();
  let waitForChat: () => void = () => undefined;
  const reachedChat = new Promise<void>((resolve) => { waitForChat = resolve; });
  let stalled = true;
  const fetchImpl: typeof fetch = async (url, options) => {
    if (String(url).endsWith('/api/tags')) return getTags();
    if (String(url).endsWith('/api/show')) return Response.json({ capabilities: ['vision'] });
    if (!stalled) return Response.json({ done: false, message: { content: 'Partial fixture fragment' } });
    return new Promise((_resolve, reject) => {
      options?.signal?.addEventListener('abort', () => reject(options.signal?.reason), { once: true });
      waitForChat();
    });
  };
  const pending = askLocalVision(input, { fetchImpl, signal: controller.signal });
  await reachedChat;
  await assert.rejects(() => askLocalVision(input, { fetchImpl }), { status: 409 });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  stalled = false;
  await assert.rejects(() => askLocalVision(input, { fetchImpl }), { status: 502 });
});
