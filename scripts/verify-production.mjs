import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const files = await readdir(new URL('../dist/assets/', import.meta.url));
const temp = await mkdtemp(join(tmpdir(), 'llamrei-production-'));
const actualFetch = globalThis.fetch;
Object.assign(process.env, {
  LLAMREI_DB_PATH: join(temp, 'test.sqlite'),
  LLAMREI_VAULT_DIR: join(temp, 'vault'),
  LLAMREI_API_TOKEN: randomUUID(),
  LLAMREI_DISABLE_LIBSECRET: '1',
  LLAMREI_DISABLE_CLI_AI: '1',
});
let origin;
globalThis.fetch = (input, options) => {
  const url = new URL(typeof input === 'string' ? input : input.url ?? input.href);
  if (url.origin !== origin) throw new Error('Production verification permits only the fixture server.');
  return actualFetch(input, { ...options, redirect: 'error' });
};

let app;
let closeDatabase;
try {
  const database = await import('../server/db/connection.ts');
  closeDatabase = database.closeDb;
  const { createLlamreiServer } = await import('../server/index.ts');
  app = createLlamreiServer().listen(0, '127.0.0.1');
  await once(app, 'listening');
  origin = `http://127.0.0.1:${app.address().port}`;
  const request = (path, options) => fetch(origin + path, options);
  const html = await request('/');
  assert.equal(html.status, 200);
  assert.match(html.headers.get('content-type') ?? '', /^text\/html/);
  const page = await html.text();
  const main = page.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  assert.ok(main, 'Missing production entry script');
  assert.ok(files.some((file) => /^pdf\.worker.+\.mjs$/.test(file)), 'Missing PDF worker');
  assert.ok(files.some((file) => /^office-archive\.worker.+\.js$/.test(file)), 'Missing Office worker');

  const javascript = /\.(?:mjs|js)$/;
  for (const name of files.filter((name) => javascript.test(name) || name.endsWith('.css'))) {
    const asset = await request(`/assets/${name}`);
    assert.equal(asset.status, 200, name);
    const type = javascript.test(name) ? 'application/javascript' : 'text/css';
    assert.equal(asset.headers.get('content-type')?.split(';')[0], type, name);
    await asset.body?.cancel();
  }
  const entry = await request(main);
  const entrySize = gzipSync(new Uint8Array(await entry.arrayBuffer())).length;
  const forwarded = { 'X-Forwarded-For': '198.51.100.10', 'X-Forwarded-Proto': 'https' };
  assert.equal((await request('/api/health', { headers: forwarded })).status, 401);
  const authenticated = await request('/api/health', {
    headers: { ...forwarded, Authorization: `Bearer ${process.env.LLAMREI_API_TOKEN}` },
  });
  assert.equal(authenticated.status, 200);
  assert.equal((await authenticated.json()).ok, true);
  assert.equal((await request('/api/bootstrap', { headers: { Origin: 'https://example.invalid' } })).status, 403);
  const bootstrap = await request('/api/bootstrap');
  assert.equal(bootstrap.status, 200);
  const state = await bootstrap.json();
  assert.ok(Array.isArray(state.workspace?.tasks));
  assert.ok(Array.isArray(state.scheduledMessages));
  assert.ok(Array.isArray(state.tradingJournal?.entries));
  const db = database.getDb();
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
  console.log(`Production checks passed. Main JavaScript ${(entrySize / 1000).toFixed(2)} kB gzip.`);
} finally {
  if (app?.listening) await new Promise((resolve) => app.close(resolve));
  closeDatabase?.();
  await rm(temp, { recursive: true, force: true });
}
