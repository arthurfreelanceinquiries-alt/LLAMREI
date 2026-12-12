import {
  MEDIA_CAPABILITIES,
  type MediaCapability,
  type MediaPermissionRecord,
} from '../../shared/media.ts';
import { getDb } from '../db/connection.ts';
import { HttpBadRequestError } from '../lib/http.ts';
import { sseBus } from '../lib/sse.ts';

interface PermissionRow {
  capability: MediaCapability;
  opted_in: number;
  updated_at: string;
  revoked_at: string | null;
}

const CAPABILITY_LABELS: Record<MediaCapability, string> = {
  microphone: 'Mikrofon',
  screen: 'Berbagi layar',
  camera: 'Kamera',
  computer_use: 'Aksi browser terisolasi',
};

export function isMediaCapability(value: unknown): value is MediaCapability {
  return typeof value === 'string' && (MEDIA_CAPABILITIES as readonly string[]).includes(value);
}

export function listMediaPermissions(): Record<MediaCapability, MediaPermissionRecord> {
  const db = getDb();
  const rows = db.prepare('SELECT capability, opted_in, updated_at, revoked_at FROM media_permissions').all() as unknown as PermissionRow[];
  const byCap = new Map(rows.map((row) => [row.capability, row]));
  const result = {} as Record<MediaCapability, MediaPermissionRecord>;
  for (const cap of MEDIA_CAPABILITIES) {
    const row = byCap.get(cap);
    result[cap] = {
      capability: cap,
      optedIn: row?.opted_in === 1,
      updatedAt: row?.updated_at ?? null,
      revokedAt: row?.revoked_at ?? null,
    };
  }
  return result;
}

export function isMediaOptedIn(capability: MediaCapability): boolean {
  const row = getDb()
    .prepare('SELECT opted_in FROM media_permissions WHERE capability = ?')
    .get(capability) as { opted_in: number } | undefined;
  return row?.opted_in === 1;
}

export function assertMediaOptedIn(capability: MediaCapability): void {
  if (!isMediaOptedIn(capability)) {
    throw new HttpBadRequestError(
      403,
      `Izin ${CAPABILITY_LABELS[capability]} belum diaktifkan oleh pengguna (default nonaktif).`,
    );
  }
}

export function setMediaPermission(capability: MediaCapability, optedIn: boolean): Record<MediaCapability, MediaPermissionRecord> {
  if (!isMediaCapability(capability)) {
    throw new HttpBadRequestError(400, 'Kapabilitas media tidak valid.');
  }
  if (typeof optedIn !== 'boolean') {
    throw new HttpBadRequestError(400, 'Status opt-in harus berupa boolean.');
  }
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO media_permissions (capability, opted_in, updated_at, revoked_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(capability) DO UPDATE SET
         opted_in = excluded.opted_in,
         updated_at = excluded.updated_at,
         revoked_at = CASE WHEN excluded.opted_in = 0 THEN excluded.updated_at ELSE NULL END`,
    )
    .run(capability, optedIn ? 1 : 0, now, optedIn ? null : now);

  const state = listMediaPermissions();
  sseBus.emit('media:update', { permissions: state, capability, optedIn });
  return state;
}
