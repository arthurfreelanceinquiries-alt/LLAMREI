import type { VisionSnapshotItem } from '../../shared/media.ts';
import { getDb } from '../db/connection.ts';
import { HttpBadRequestError } from '../lib/http.ts';
import { sseBus } from '../lib/sse.ts';
import { createMemory } from '../memory/store.ts';
import { assertMediaOptedIn } from './permissions.ts';

const MAX_SNAPSHOT_BYTES = 512 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_RETAINED_SNAPSHOTS = 24;

interface SnapshotRow {
  id: string;
  source: 'screen' | 'camera';
  title: string;
  width: number;
  height: number;
  mime_type: string;
  summary_text: string;
  data_url: string;
  saved_to_vault_id: string | null;
  created_at: string;
}

function toSnapshotItem(row: SnapshotRow): VisionSnapshotItem {
  return {
    id: row.id,
    source: row.source,
    title: row.title,
    width: row.width,
    height: row.height,
    mimeType: row.mime_type,
    summaryText: row.summary_text,
    dataUrl: row.data_url,
    savedToVaultId: row.saved_to_vault_id,
    createdAt: row.created_at,
  };
}

export function listVisionSnapshots(): VisionSnapshotItem[] {
  const rows = getDb()
    .prepare('SELECT * FROM vision_snapshots ORDER BY created_at DESC, rowid DESC LIMIT 24')
    .all() as unknown as SnapshotRow[];
  return rows.map(toSnapshotItem);
}

export function saveVisionSnapshot(input: {
  source: unknown;
  title: unknown;
  width: unknown;
  height: unknown;
  mimeType: unknown;
  dataUrl: unknown;
  summaryText?: unknown;
  saveToVault?: unknown;
}): VisionSnapshotItem {
  if (input.source !== 'screen' && input.source !== 'camera') {
    throw new HttpBadRequestError(400, 'Sumber snapshot harus screen atau camera.');
  }
  assertMediaOptedIn(input.source);

  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title || title.length > 160) {
    throw new HttpBadRequestError(400, 'Judul snapshot harus berisi 1–160 karakter.');
  }

  const width = Number(input.width);
  const height = Number(input.height);
  if (!Number.isInteger(width) || width < 1 || width > 4096 || !Number.isInteger(height) || height < 1 || height > 4096) {
    throw new HttpBadRequestError(400, 'Dimensi snapshot tidak valid.');
  }

  if (typeof input.mimeType !== 'string' || !ALLOWED_MIME_TYPES.has(input.mimeType)) {
    throw new HttpBadRequestError(400, 'Format gambar snapshot harus PNG, JPEG, atau WebP.');
  }

  if (typeof input.dataUrl !== 'string') {
    throw new HttpBadRequestError(400, 'Data gambar snapshot wajib diisi.');
  }
  const prefix = `data:${input.mimeType};base64,`;
  if (!input.dataUrl.startsWith(prefix)) {
    throw new HttpBadRequestError(400, 'Format data URL snapshot tidak cocok dengan tipe MIME.');
  }
  const base64Body = input.dataUrl.slice(prefix.length);
  if (!base64Body || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64Body)) {
    throw new HttpBadRequestError(400, 'Payload base64 snapshot tidak valid.');
  }
  const decodedBytes = Buffer.from(base64Body, 'base64').byteLength;
  if (decodedBytes <= 0 || decodedBytes > MAX_SNAPSHOT_BYTES) {
    throw new HttpBadRequestError(400, `Ukuran snapshot melebihi batas aman ${MAX_SNAPSHOT_BYTES / 1024} KB.`);
  }

  const summaryText = typeof input.summaryText === 'string' ? input.summaryText.trim().slice(0, 2000) : '';
  const now = new Date().toISOString();
  const id = `vis_${crypto.randomUUID()}`;
  let savedToVaultId: string | null = null;

  if (input.saveToVault === true) {
    const noteBody = summaryText || `Snapshot ${input.source} (${width}x${height} px) diambil pada ${now}.`;
    const created = createMemory({
      kind: 'working',
      title: `Vision (${input.source}): ${title}`.slice(0, 120),
      body: noteBody,
      tags: ['vision', input.source],
      usableByAssistant: false,
    });
    savedToVaultId = created.id;
  }

  const db = getDb();
  db.prepare(
    `INSERT INTO vision_snapshots (id, source, title, width, height, mime_type, summary_text, data_url, saved_to_vault_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, input.source, title, width, height, input.mimeType, summaryText, input.dataUrl, savedToVaultId, now);

  // Retain bounded snapshot history
  db.prepare(
    `DELETE FROM vision_snapshots
     WHERE id NOT IN (SELECT id FROM vision_snapshots ORDER BY created_at DESC, rowid DESC LIMIT ?)`,
  ).run(MAX_RETAINED_SNAPSHOTS);

  const row = db.prepare('SELECT * FROM vision_snapshots WHERE id = ?').get(id) as unknown as SnapshotRow;
  const item = toSnapshotItem(row);
  sseBus.emit('media:update', { snapshotAdded: item.id });
  return item;
}

export function deleteVisionSnapshot(id: string): boolean {
  const info = getDb().prepare('DELETE FROM vision_snapshots WHERE id = ?').run(id);
  const removed = Number(info.changes) > 0;
  if (removed) sseBus.emit('media:update', { snapshotDeleted: id });
  return removed;
}
