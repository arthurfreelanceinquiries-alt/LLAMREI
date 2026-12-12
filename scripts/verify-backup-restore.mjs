import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { closeDb, getDb, initDatabase } from '../server/db/connection.ts';
import { createVerifiedDatabaseBackup } from '../server/system/health.ts';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'llamrei-backup-verify-'));
process.env.LLAMREI_DISABLE_LIBSECRET = '1';
process.env.LLAMREI_VAULT_DIR = path.join(tempRoot, 'vault');

try {
  const liveDbPath = path.join(tempRoot, 'live.sqlite');
  initDatabase(liveDbPath);
  const db = getDb();

  // Verify all 15 migrations ran cleanly
  const migCount = db.prepare('SELECT COUNT(*) AS cnt FROM schema_migrations').get().cnt;
  assert.ok(migCount >= 15, `Expected >= 15 migrations, got ${migCount}`);

  // Seed representative records across Phase 08-10 tables
  db.prepare(`
    INSERT INTO academic_chapters (id, chapter_number, title, status, word_count, target_words, updated_at)
    VALUES ('chap_verify_1', 4, 'Analisis & Pembahasan Verify', 'drafting', 1420, 3000, datetime('now'))
  `).run();

  db.prepare(`
    INSERT INTO finance_accounts (id, name, kind, balance, is_trading_capital, updated_at)
    VALUES ('fin_verify_living', 'Kas Harian Verify', 'cash', 1250000, 0, datetime('now')),
           ('fin_verify_trading', 'Broker Margin Verify', 'trading_capital', 5000000, 1, datetime('now'))
  `).run();

  db.prepare(`
    INSERT INTO trusted_devices (id, device_name, platform, token_hash, capabilities_json, status, created_at)
    VALUES ('dev_verify_1', 'Verify Pixel', 'android', 'abc123verifyhash', '["widget_sync"]', 'active', datetime('now'))
  `).run();

  // Execute verified online backup (VACUUM INTO + read-only integrity + FK checks)
  const backupDir = path.join(tempRoot, 'backups');
  const backup = createVerifiedDatabaseBackup(backupDir);
  assert.equal(backup.ok, true, 'Backup integrity verification failed');
  assert.equal(backup.integrityCheck, 'ok');
  assert.equal(backup.foreignKeyViolations, 0);
  assert.ok(backup.bytes > 0);
  closeDb();

  // Restore backup to a fresh disposable file and re-run initDatabase idempotently
  const restoredPath = path.join(tempRoot, 'restored.sqlite');
  fs.copyFileSync(backup.backupPath, restoredPath);
  initDatabase(restoredPath);

  const restoredDb = getDb();
  const integrity = restoredDb.prepare('PRAGMA integrity_check').get();
  const fkViolations = restoredDb.prepare('PRAGMA foreign_key_check').all();
  assert.equal(integrity.integrity_check, 'ok');
  assert.equal(fkViolations.length, 0);

  const chap = restoredDb
    .prepare('SELECT title, word_count, target_words FROM academic_chapters WHERE id = ?')
    .get('chap_verify_1');
  assert.equal(chap?.title, 'Analisis & Pembahasan Verify');
  assert.equal(chap?.word_count, 1420);
  assert.equal(chap?.target_words, 3000);

  const fin = restoredDb
    .prepare('SELECT is_trading_capital, balance FROM finance_accounts WHERE id = ?')
    .get('fin_verify_trading');
  assert.equal(fin?.is_trading_capital, 1);
  assert.equal(fin?.balance, 5000000);

  const mediaDefaults = restoredDb
    .prepare('SELECT COUNT(*) AS cnt FROM media_permissions WHERE opted_in = 1')
    .get();
  assert.equal(mediaDefaults.cnt, 0, 'Media permissions must remain default-deny');

  // Verify no personal LAN IP or Tailscale IP leaks exist in Android Kotlin sources
  const androidJavaDir = path.resolve(process.cwd(), 'android-widgets/app/src/main/java');
  if (fs.existsSync(androidJavaDir)) {
    const walk = (dir) =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        return entry.isDirectory() ? walk(full) : [full];
      });
    for (const file of walk(androidJavaDir)) {
      const content = fs.readFileSync(file, 'utf8');
      assert.ok(!content.includes('192.168.100.151'), `Found hardcoded LAN IP in ${file}`);
      assert.ok(!content.includes('100.114.87.2'), `Found hardcoded Tailscale IP in ${file}`);
    }
  }

  closeDb();

  // Direct read-only check on backup artifact itself
  const readonly = new DatabaseSync(backup.backupPath, { readOnly: true });
  try {
    assert.equal(
      readonly.prepare('SELECT COUNT(*) AS cnt FROM trusted_devices WHERE id = ?').get('dev_verify_1').cnt,
      1,
    );
  } finally {
    readonly.close();
  }

  console.log(
    JSON.stringify({
      ok: true,
      migrationsCount: migCount,
      backupFileName: backup.backupFileName,
      backupBytes: backup.bytes,
      restoredIntegrity: integrity.integrity_check,
      restoredForeignKeyViolations: fkViolations.length,
    }),
  );
} finally {
  try {
    closeDb();
  } catch {
    // ignore cleanup close error
  }
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
