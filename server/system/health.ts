import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { redactAiText } from '../ai/agent-context.ts';
import { getActiveDbPath, getDb } from '../db/connection.ts';
import { listMediaPermissions } from '../media/permissions.ts';
import { getNetworkMeshStatus } from '../services/network-tailscale.service.ts';
import { checkOfficeCodeHealth } from '../services/officecode-bridge.service.ts';
import { HttpBadRequestError } from '../lib/http.ts';
import { getSecretStatus } from '../services/secret.service.ts';

export interface SystemHealthSnapshot {
  checkedAt: string;
  host: {
    platform: string;
    arch: string;
    nodeVersion: string;
    uptimeSeconds: number;
    freeMemoryMb: number;
    totalMemoryMb: number;
    loadAvg1m: number;
  };
  database: {
    path: string;
    inMemory: boolean;
    dbBytes: number;
    walBytes: number;
    migrationsCount: number;
    integrityCheck: string;
    foreignKeyViolations: number;
  };
  privacy: {
    allowCloudChatContext: boolean;
    paidBillingVerified: boolean;
    configuredSecretsCount: number;
    mediaPermissions: ReturnType<typeof listMediaPermissions>;
  };
  services: {
    tailscaleRunning: boolean;
    tailscaleServeUrl: string | null;
    officeCodeOnline: boolean;
  };
}

export async function getSystemHealthSnapshot(): Promise<SystemHealthSnapshot> {
  const db = getDb();
  const dbPath = getActiveDbPath() ?? ':memory:';
  const inMemory = dbPath === ':memory:';
  const dbBytes = !inMemory && fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;
  const walPath = `${dbPath}-wal`;
  const walBytes = !inMemory && fs.existsSync(walPath) ? fs.statSync(walPath).size : 0;

  const migRow = db.prepare('SELECT COUNT(*) AS cnt FROM schema_migrations').get() as { cnt: number };
  const integrityRow = db.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
  const fkViolations = db.prepare('PRAGMA foreign_key_check').all();

  const readBoolSetting = (key: string): boolean => {
    const row = db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get(key) as { value_json: string } | undefined;
    if (!row) return false;
    try {
      return JSON.parse(row.value_json) === true;
    } catch {
      return false;
    }
  };

  const secretStatus = getSecretStatus();
  const configuredSecretsCount = Object.values(secretStatus).filter((item) => item.configured).length;

  const [network, officeHealth] = await Promise.all([
    getNetworkMeshStatus(),
    checkOfficeCodeHealth(),
  ]);

  return {
    checkedAt: new Date().toISOString(),
    host: {
      platform: os.platform(),
      arch: os.arch(),
      nodeVersion: process.version,
      uptimeSeconds: Math.round(process.uptime()),
      freeMemoryMb: Math.round(os.freemem() / (1024 * 1024)),
      totalMemoryMb: Math.round(os.totalmem() / (1024 * 1024)),
      loadAvg1m: Math.round(os.loadavg()[0] * 100) / 100,
    },
    database: {
      path: inMemory ? ':memory:' : path.basename(dbPath),
      inMemory,
      dbBytes,
      walBytes,
      migrationsCount: migRow.cnt,
      integrityCheck: integrityRow.integrity_check,
      foreignKeyViolations: fkViolations.length,
    },
    privacy: {
      allowCloudChatContext: readBoolSetting('ai_allow_cloud_chat_context'),
      paidBillingVerified: readBoolSetting('paid_billing_verified'),
      configuredSecretsCount,
      mediaPermissions: listMediaPermissions(),
    },
    services: {
      tailscaleRunning: network.tailscale.running,
      tailscaleServeUrl: network.tailscale.serveUrl,
      officeCodeOnline: officeHealth.online,
    },
  };
}

export function createVerifiedDatabaseBackup(targetDir?: string): {
  ok: boolean;
  backupFileName: string;
  backupPath: string;
  bytes: number;
  integrityCheck: string;
  foreignKeyViolations: number;
  migrationsCount: number;
  tasksCount: number;
  verifiedAt: string;
} {
  const db = getDb();
  const baseDir = targetDir ?? path.join(process.env.LLAMREI_VAULT_DIR ?? path.resolve(process.cwd(), 'data'), 'backups');
  fs.mkdirSync(baseDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const suffix = crypto.randomUUID().slice(0, 6);
  const backupFileName = `llamrei-backup-${stamp}-${suffix}.sqlite`;
  const backupPath = path.join(baseDir, backupFileName);

  db.exec(`VACUUM INTO '${backupPath.replace(/'/g, "''")}'`);
  const verifyDb = new DatabaseSync(backupPath, { readOnly: true });
  try {
    const integrity = verifyDb.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
    const fk = verifyDb.prepare('PRAGMA foreign_key_check').all();
    const mig = verifyDb.prepare('SELECT COUNT(*) AS cnt FROM schema_migrations').get() as { cnt: number };
    const tasks = verifyDb.prepare('SELECT COUNT(*) AS cnt FROM tasks').get() as { cnt: number };
    const bytes = fs.statSync(backupPath).size;
    return {
      ok: integrity.integrity_check === 'ok' && fk.length === 0,
      backupFileName,
      backupPath,
      bytes,
      integrityCheck: integrity.integrity_check,
      foreignKeyViolations: fk.length,
      migrationsCount: mig.cnt,
      tasksCount: tasks.cnt,
      verifiedAt: new Date().toISOString(),
    };
  } finally {
    verifyDb.close();
  }
}

export function previewPiiScrubbing(text: string): { redacted: string } {
  if (typeof text !== 'string') {
    throw new HttpBadRequestError(400, 'Teks redact preview wajib berupa string.');
  }
  if (text.length > 100_000) {
    throw new HttpBadRequestError(400, 'Teks redact preview melebihi batas maksimum 100.000 karakter.');
  }
  return { redacted: redactAiText(text) };
}
