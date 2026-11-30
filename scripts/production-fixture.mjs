import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function startProductionFixture() {
  const directory = await mkdtemp(join(tmpdir(), 'llamrei-production-'));
  const token = randomUUID();
  const settings = {
    LLAMREI_DB_PATH: join(directory, 'test.sqlite'),
    LLAMREI_VAULT_DIR: join(directory, 'vault'),
    LLAMREI_API_TOKEN: token,
    LLAMREI_DISABLE_LIBSECRET: '1',
    LLAMREI_DISABLE_CLI_AI: '1',
  };
  const previousSettings = Object.entries(settings).map(([key]) => [key, process.env[key]]);
  Object.assign(process.env, settings);
  const originalFetch = globalThis.fetch;
  let origin;
  globalThis.fetch = (input, options) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? input.href);
    if (url.origin !== origin) throw new Error('Production verification permits only the fixture server.');
    return originalFetch(input, { ...options, redirect: 'error' });
  };

  let app;
  let database;
  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    try {
      if (app?.listening) {
        await new Promise((resolve, reject) => {
          app.close((error) => error ? reject(error) : resolve());
          app.closeAllConnections();
        });
      }
    } finally {
      try {
        database?.closeDb();
      } finally {
        globalThis.fetch = originalFetch;
        for (const [key, value] of previousSettings) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
        await rm(directory, { recursive: true, force: true });
      }
    }
  }

  try {
    database = await import('../server/db/connection.ts');
    database.initDatabase(settings.LLAMREI_DB_PATH);
    const { createLlamreiServer } = await import('../server/index.ts');
    app = createLlamreiServer().listen(0, '127.0.0.1');
    await once(app, 'listening');
    origin = `http://127.0.0.1:${app.address().port}`;
    return { origin, token, database, close };
  } catch (error) {
    await close();
    throw error;
  }
}
