import type { ResearchPreview, ResearchWork, SavedResearchWork } from '../../shared/research.ts';
import { getDb } from '../db/connection.ts';
import { HttpBadRequestError } from '../lib/http.ts';
import { lookupCrossref, normalizeResearchDoi } from './crossref.ts';

const previews = new Map<string, { work: ResearchWork; expiresAt: number }>();
const previewLifetime = 10 * 60_000;
const maxPreviews = 80;

export async function previewResearch(raw: unknown, options?: Parameters<typeof lookupCrossref>[1]): Promise<ResearchPreview> {
  const work = await lookupCrossref(raw, options);
  const now = (options?.now ?? new Date()).getTime();
  for (const [key, preview] of previews) if (preview.expiresAt <= now) previews.delete(key);
  if (previews.size >= maxPreviews) {
    const oldest = previews.keys().next().value;
    if (oldest) previews.delete(oldest);
  }
  const id = crypto.randomUUID();
  const expiresAt = now + previewLifetime;
  previews.set(id, { work, expiresAt });
  return { id, work, expiresAt: new Date(expiresAt).toISOString() };
}

interface WorkRow {
  metadata_json: string;
  saved_at: string;
  documents_json: string;
}

const withDocuments = `SELECT i.metadata_json, i.saved_at,
  (SELECT json_group_array(json_object('id', d.id, 'title', d.title))
    FROM research_links l JOIN workspace_docs d ON d.id = l.document_id WHERE l.doi = i.doi) AS documents_json
  FROM research_items i`;

function toSaved(row: WorkRow): SavedResearchWork {
  return { ...JSON.parse(row.metadata_json) as ResearchWork, savedAt: row.saved_at, documents: JSON.parse(row.documents_json) };
}

export function listResearch(query: string): SavedResearchWork[] {
  if (query.length > 240) throw new HttpBadRequestError(400, 'Pencarian referensi terlalu panjang.');
  const term = query.trim();
  const rows = getDb().prepare(`${withDocuments}
    WHERE instr(lower(i.title), lower(?)) > 0 OR instr(i.doi, lower(?)) > 0 OR EXISTS (
      SELECT 1 FROM json_each(i.metadata_json, '$.authors') WHERE instr(lower(value), lower(?)) > 0
    ) ORDER BY i.saved_at DESC, i.doi LIMIT 100`).all(term, term, term) as unknown as WorkRow[];
  return rows.map(toSaved);
}

export function saveResearch(raw: unknown, now = new Date()): SavedResearchWork {
  if (!raw || typeof raw !== 'object') throw new HttpBadRequestError(400, 'Data referensi tidak valid.');
  const { previewId, documentId } = raw as Record<string, unknown>;
  const verified = typeof previewId === 'string' ? previews.get(previewId) : null;
  if (!verified || verified.expiresAt <= now.getTime()) throw new HttpBadRequestError(409, 'Pratinjau kedaluwarsa. Periksa DOI kembali.');
  const db = getDb();
  if (documentId != null && (typeof documentId !== 'string' || !db.prepare('SELECT 1 FROM workspace_docs WHERE id = ?').get(documentId))) {
    throw new HttpBadRequestError(404, 'Dokumen tujuan tidak tersedia.');
  }
  const { work } = verified;
  db.exec('SAVEPOINT save_research');
  try {
    db.prepare(`INSERT INTO research_items (doi, title, metadata_json, saved_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (doi) DO UPDATE SET title = excluded.title, metadata_json = excluded.metadata_json, saved_at = excluded.saved_at
      WHERE json_extract(excluded.metadata_json, '$.verifiedAt') >= json_extract(research_items.metadata_json, '$.verifiedAt')`)
      .run(work.doi, work.title, JSON.stringify(work), now.toISOString());
    if (typeof documentId === 'string') {
      db.prepare('INSERT INTO research_links (doi, document_id) VALUES (?, ?) ON CONFLICT (doi, document_id) DO NOTHING').run(work.doi, documentId);
    }
    db.exec('RELEASE save_research');
  } catch (error) {
    db.exec('ROLLBACK TO save_research; RELEASE save_research');
    throw error;
  }
  const row = db.prepare(`${withDocuments} WHERE i.doi = ?`).get(work.doi) as unknown as WorkRow;
  return toSaved(row);
}

export function removeResearch(raw: unknown): boolean {
  const doi = normalizeResearchDoi(raw);
  return Boolean(getDb().prepare('DELETE FROM research_items WHERE doi = ?').run(doi).changes);
}
