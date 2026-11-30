import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { closeDb, initDatabase } from '../db/connection.ts';
import { createFinanceEntry, financeReport } from '../finance/ledger.ts';
import { createMemory, getMemory } from '../memory/store.ts';

const migrationsDir = new URL('../db/migrations/', import.meta.url);
const lastLegacyMigration = '009_agent_source_references.sql';
const fixtureDate = '2031-01-14T10:00:00Z';
const financeScope = { book: 'personal', currency: 'USD', month: '2031-01' };

function migrationLedger(db: DatabaseSync) {
  return db.prepare('SELECT filename, applied_at FROM schema_migrations ORDER BY filename').all();
}

function assertHealthy(db: DatabaseSync) {
  assert.deepEqual(db.prepare('PRAGMA integrity_check').all().map(row => row.integrity_check), ['ok']);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
}

function assertLegacyRecords(db: DatabaseSync) {
  const doc = db.prepare(`SELECT d.content_md, t.title AS task_title, s.name AS space_name
    FROM workspace_docs d JOIN tasks t ON d.linked_task_id = t.id
    JOIN lists l ON t.list_id = l.id JOIN spaces s ON l.space_id = s.id WHERE d.id = 'fixture_doc'`).get();
  assert.deepEqual({ ...doc }, {
    content_md: 'Recovery fixture with walmarker.', task_title: 'Fixture task', space_name: 'Fixture workspace',
  });
  assert.equal(db.prepare("SELECT source_refs_json FROM chat_messages WHERE id = 'fixture_chat'").get()?.source_refs_json,
    '[{"id":"S1","label":"Fixture document"}]');
  assert.equal(db.prepare("SELECT status FROM scheduled_messages WHERE id = 'fixture_draft'").get()?.status, 'pending_approval');
  assert.equal(db.prepare("SELECT pnl_usd FROM trading_journal_entries WHERE id = 'fixture_trade'").get()?.pnl_usd, 12.5);
}

async function snapshot(source: string, destination: string) {
  const reader = new DatabaseSync(source, { readOnly: true });
  try {
    assert.ok(await backup(reader, destination) > 0);
  } finally {
    reader.close();
  }
}

test('a WAL backup survives upgrade, reopen and restore with linked records intact', async (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'llamrei-release-recovery-'));
  t.after(() => {
    closeDb();
    rmSync(scratch, { recursive: true, force: true });
  });
  const original = join(scratch, 'legacy.sqlite');
  const preUpgrade = join(scratch, 'pre-upgrade.sqlite');
  const upgraded = join(scratch, 'upgraded.sqlite');
  const restored = join(scratch, 'restored.sqlite');
  const migrations = readdirSync(migrationsDir).filter(name => name.endsWith('.sql')).sort();
  const legacyMigrations = migrations.filter(name => name <= lastLegacyMigration);
  assert.equal(legacyMigrations.at(-1), lastLegacyMigration);

  const legacy = new DatabaseSync(original);
  try {
    legacy.exec(`PRAGMA journal_mode = WAL;
      PRAGMA wal_autocheckpoint = 0;
      PRAGMA foreign_keys = ON;
      CREATE TABLE schema_migrations (
        filename TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      );`);
    const record = legacy.prepare('INSERT INTO schema_migrations (filename, applied_at) VALUES (?, ?)');
    for (const name of legacyMigrations) {
      legacy.exec(readFileSync(new URL(name, migrationsDir), 'utf8'));
      record.run(name, fixtureDate);
    }
    legacy.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const checkpointed = readFileSync(original);
    legacy.exec(`BEGIN;
      INSERT INTO spaces (id, name) VALUES ('fixture_space', 'Fixture workspace');
      INSERT INTO lists (id, space_id, name) VALUES ('fixture_list', 'fixture_space', 'Fixture list');
      INSERT INTO tasks (id, list_id, title) VALUES ('fixture_task', 'fixture_list', 'Fixture task');
      INSERT INTO workspace_docs (id, space_id, linked_task_id, title, content_md)
        VALUES ('fixture_doc', 'fixture_space', 'fixture_task', 'Fixture document', 'Recovery fixture with walmarker.');
      INSERT INTO chat_sessions (id, title) VALUES ('fixture_session', 'Fixture session');
      INSERT INTO chat_messages (id, session_id, role, content, source_refs_json)
        VALUES ('fixture_chat', 'fixture_session', 'assistant', 'Synthetic response [S1]', '[{"id":"S1","label":"Fixture document"}]');
      INSERT INTO scheduled_messages (id, recipient_name, recipient_address, purpose, message_body, scheduled_at)
        VALUES ('fixture_draft', 'Fixture recipient', 'recipient@example.invalid', 'Fixture draft', 'Synthetic message', '2031-01-14T10:00:00Z');
      INSERT INTO trading_journal_entries (id, symbol, direction, session, entry_price, pnl_usd)
        VALUES ('fixture_trade', 'FIXTURE', 'buy', 'london', 100, 12.5);
      COMMIT;`);
    assert.ok(statSync(`${original}-wal`).size > 0);
    assert.deepEqual(readFileSync(original), checkpointed);
    await snapshot(original, preUpgrade);
    assert.deepEqual(readFileSync(original), checkpointed);
  } finally {
    legacy.close();
  }

  const preUpgradeBytes = readFileSync(preUpgrade);
  await snapshot(preUpgrade, upgraded);
  let db = initDatabase(upgraded);
  const upgradedLedger = migrationLedger(db);
  assert.deepEqual(upgradedLedger.map(row => row.filename), migrations);
  assert.ok(upgradedLedger.slice(0, legacyMigrations.length).every(row => row.applied_at === fixtureDate));
  assertLegacyRecords(db);
  assertHealthy(db);
  assert.equal(db.prepare("SELECT pnl_recorded FROM trading_journal_entries WHERE id = 'fixture_trade'").get()?.pnl_recorded, null);

  const note = createMemory({ kind: 'semantic', sourceDocumentId: 'fixture_doc', usableByAssistant: true });
  const expense = createFinanceEntry({
    ...financeScope, requestId: crypto.randomUUID(), kind: 'expense', amount: '12.34',
    category: 'Fixture expense', date: fixtureDate.slice(0, 10), documentId: 'fixture_doc',
  });
  closeDb();

  db = initDatabase(upgraded);
  assert.deepEqual(migrationLedger(db), upgradedLedger);
  await snapshot(upgraded, restored);
  closeDb();

  db = initDatabase(restored);
  assert.deepEqual(migrationLedger(db), upgradedLedger);
  assertLegacyRecords(db);
  assertHealthy(db);
  assert.deepEqual(getMemory(note.id), note);
  assert.equal(db.prepare(`SELECT m.id FROM memory_search f JOIN memory_entries m ON m.rowid = f.rowid
    WHERE memory_search MATCH 'walmarker'`).get()?.id, note.id);
  const finances = financeReport(financeScope);
  assert.equal(finances.expenseMinor, '1234');
  assert.deepEqual(finances.entries, [expense]);
  assert.deepEqual(readFileSync(preUpgrade), preUpgradeBytes);
});
