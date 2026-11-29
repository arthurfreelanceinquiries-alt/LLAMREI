import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import type { MobileSyncReceipt, OfflineMutation } from '../../shared/mobile-sync.ts';
import { closeDb, getDb, initDatabase } from '../db/connection.ts';
import { createLlamreiServer } from '../index.ts';
import { reconcileMobileMutations } from '../services/mobile-widget.service.ts';
import { createList, createSpace, createTask } from '../services/workspace.service.ts';

function task() {
  const space = createSpace('Fixture', '#818cf8');
  const list = createList(space.id, 'Fixture');
  return createTask({ listId: list.id, title: 'Tugas widget fixture' });
}

function toggle(id: string, targetId: string, done = true): OfflineMutation {
  return { mutationId: id, deviceId: 'fixture-widget', actionType: 'task_toggle_done', targetId, clientTimestamp: '2031-01-10T00:00:00.000Z', payload: { done } };
}
const statusOf = (id: string) => getDb().prepare('SELECT status FROM tasks WHERE id = ?').get(id)?.status;
const statuses = (result: MobileSyncReceipt) => result.acknowledgements.map(({ status }) => status);

test('offline changes acknowledge only committed actions and bind replays to the exact request across restart', (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'llamrei-widget-'));
  const path = join(temp, 'fixture.sqlite');
  initDatabase(path);
  t.after(() => { closeDb(); rmSync(temp, { force: true, recursive: true }); });
  const target = task();
  const good = toggle('and_fixture_a', target.id);
  const missing = toggle('and_fixture_b', 'synthetic_missing');
  const invalid = { ...toggle('and_fixture_c', 'synthetic_missing_alarm'), actionType: 'alarm_snooze', payload: { minutes: -5 } };
  const receipt = reconcileMobileMutations([good, missing, invalid]);
  assert.deepEqual(statuses(receipt), ['applied', 'rejected', 'rejected']);
  assert.equal(receipt.applied, 1);
  assert.equal(statusOf(target.id), 'Done');
  assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM mobile_sync_mutations').get()?.n, 1);
  closeDb();
  initDatabase(path);
  assert.deepEqual(statuses(reconcileMobileMutations([good])), ['duplicate']);
  assert.deepEqual(statuses(reconcileMobileMutations([{ ...good, deviceId: 'fixture-other-device' }])), ['rejected']);
  assert.deepEqual(statuses(reconcileMobileMutations([{ ...good, payload: { done: false } }])), ['rejected']);
  assert.equal(statusOf(target.id), 'Done');
});

test('failed ledger writes roll back effects and later actions for the same target wait', (t) => {
  const db = initDatabase(':memory:');
  t.after(closeDb);
  const target = task();
  const other = task();
  const first = toggle('and_retry_first', target.id);
  const later = toggle('and_retry_later', target.id, false);
  const independent = toggle('and_retry_other', other.id);
  db.exec(`CREATE TRIGGER fixture_mobile_failure BEFORE INSERT ON mobile_sync_mutations
    WHEN NEW.mutation_id = 'and_retry_first' BEGIN SELECT RAISE(ABORT, 'fixture failure'); END;`);
  assert.deepEqual(statuses(reconcileMobileMutations([first, later, independent])), ['retry', 'retry', 'applied']);
  assert.equal(statusOf(target.id), 'To Do');
  assert.equal(statusOf(other.id), 'Done');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mobile_sync_mutations').get()?.n, 1);
  db.exec('DROP TRIGGER fixture_mobile_failure');
  assert.deepEqual(statuses(reconcileMobileMutations([first, later, independent])), ['applied', 'applied', 'duplicate']);
  assert.equal(statusOf(target.id), 'To Do');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mobile_sync_mutations').get()?.n, 3);
});

test('HTTP compatibility keeps mixed legacy batches atomic and exposes per-item outcomes only after authentication', async (t) => {
  initDatabase(':memory:');
  const savedToken = process.env.LLAMREI_API_TOKEN;
  process.env.LLAMREI_API_TOKEN = 'widget-fixture';
  const server = createLlamreiServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeDb();
    if (savedToken === undefined) delete process.env.LLAMREI_API_TOKEN;
    else process.env.LLAMREI_API_TOKEN = savedToken;
  });
  const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/mobile-widget/reconcile`;
  const target = task();
  const mutations = [toggle('and_http_first', target.id), toggle('and_http_missing', 'missing')];
  const post = (body: unknown, headers: Record<string, string> = {}) => fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  assert.equal((await post({ mutations }, { 'x-forwarded-for': '198.51.100.10' })).status, 401);
  assert.equal((await post({ mutations })).status, 409);
  assert.equal(statusOf(target.id), 'To Do');
  const response = await post({ mutations, acknowledgementMode: 'per_item' });
  assert.equal(response.status, 200);
  assert.deepEqual(statuses(await response.json() as MobileSyncReceipt), ['applied', 'rejected']);
  assert.equal(statusOf(target.id), 'Done');
});
