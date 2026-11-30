import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { closeDb, initDatabase } from '../db/connection.ts';
import { getBaileysStatus, listBaileysThreads } from '../services/whatsapp-baileys.service.ts';

test('importing the server leaves its configured database unopened', (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'llamrei-import-test-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const databasePath = join(scratch, 'not-opened.sqlite');
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', 'await import("./server/index.ts")'], {
    env: { LLAMREI_DB_PATH: databasePath, LLAMREI_DISABLE_LIBSECRET: '1', LLAMREI_DISABLE_CLI_AI: '1' },
    encoding: 'utf8',
    timeout: 10_000,
  });
  assert.equal(result.status, 0, result.stderr || String(result.error ?? ''));
  assert.equal(existsSync(databasePath), false);
});

test('the chat archive loads lazily and follows the active SQLite connection', (t) => {
  const db = initDatabase(':memory:');
  t.after(closeDb);
  db.prepare('INSERT INTO wa_chat_threads (chat_jid, name) VALUES (?, ?)').run('synthetic@conference', 'Archive fixture');
  assert.deepEqual(listBaileysThreads().map(({ name }) => name), ['Archive fixture']);
  assert.equal(getBaileysStatus().activeChatsCount, 1);
  closeDb();
  initDatabase(':memory:');
  assert.deepEqual(listBaileysThreads(), []);
  assert.equal(getBaileysStatus().activeChatsCount, 0);
});
