import zlib from 'node:zlib';
import type { DocumentIntelAnalysis, ResearchFinding } from '../../shared/domains.ts';
import { getDb } from '../db/connection.ts';
import { HttpBadRequestError } from '../lib/http.ts';
import { createMemory } from '../memory/store.ts';
import { createOrUpdateWorkspaceDoc } from '../services/phase3-docs-io.service.ts';

const MAX_DOC_BYTES = 5 * 1024 * 1024;
const MAX_XML_UNCOMPRESSED_BYTES = 10 * 1024 * 1024;

const STOP_WORDS = new Set([
  'yang', 'dan', 'di', 'ke', 'dari', 'untuk', 'pada', 'dengan', 'atau', 'ini', 'itu', 'adalah', 'dalam',
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'are', 'was', 'were', 'have', 'has', 'not',
]);

function extractDocxXmlFromZip(zipBuf: Buffer): string {
  if (zipBuf.length < 22) throw new HttpBadRequestError(400, 'Berkas DOCX terlalu kecil atau rusak.');
  let eocdOffset = -1;
  for (let i = zipBuf.length - 22; i >= Math.max(0, zipBuf.length - 65558); i -= 1) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      const commentLen = zipBuf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === zipBuf.length) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset === -1) throw new HttpBadRequestError(400, 'Berkas DOCX tidak valid (EOCD tidak ditemukan).');
  const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
  const cdSize = zipBuf.readUInt32LE(eocdOffset + 12);
  const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  if (cdOffset === 0xffffffff || cdSize === 0xffffffff || totalEntries === 0xffff) {
    throw new HttpBadRequestError(400, 'Format Zip64 tidak didukung.');
  }
  if (cdOffset + cdSize > zipBuf.length || cdOffset > eocdOffset) {
    throw new HttpBadRequestError(400, 'Header ZIP DOCX di luar batas berkas.');
  }

  let cursor = cdOffset;
  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (cursor + 46 > zipBuf.length || zipBuf.readUInt32LE(cursor) !== 0x02014b50) break;
    const compressionMethod = zipBuf.readUInt16LE(cursor + 10);
    const compressedSize = zipBuf.readUInt32LE(cursor + 20);
    const uncompressedSize = zipBuf.readUInt32LE(cursor + 24);
    const fileNameLen = zipBuf.readUInt16LE(cursor + 28);
    const extraLen = zipBuf.readUInt16LE(cursor + 30);
    const commentLen = zipBuf.readUInt16LE(cursor + 32);
    const localHeaderOffset = zipBuf.readUInt32LE(cursor + 42);
    if (cursor + 46 + fileNameLen + extraLen + commentLen > zipBuf.length) {
      throw new HttpBadRequestError(400, 'Entri ZIP DOCX korup.');
    }
    const fileName = zipBuf.subarray(cursor + 46, cursor + 46 + fileNameLen).toString('utf8');
    cursor += 46 + fileNameLen + extraLen + commentLen;
    if (fileName !== 'word/document.xml') continue;
    if (uncompressedSize > MAX_XML_UNCOMPRESSED_BYTES) {
      throw new HttpBadRequestError(400, 'Ukuran word/document.xml melebihi batas aman 10 MB.');
    }
    if (localHeaderOffset + 30 > zipBuf.length || zipBuf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new HttpBadRequestError(400, 'Local header DOCX tidak valid.');
    }
    const lhNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
    const lhExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    if (dataStart + compressedSize > zipBuf.length) {
      throw new HttpBadRequestError(400, 'Payload DOCX terpotong.');
    }
    const payload = zipBuf.subarray(dataStart, dataStart + compressedSize);
    let xmlBuf: Buffer;
    if (compressionMethod === 0) {
      if (payload.byteLength > MAX_XML_UNCOMPRESSED_BYTES) {
        throw new HttpBadRequestError(400, 'Ukuran word/document.xml melebihi batas aman 10 MB.');
      }
      xmlBuf = payload;
    } else if (compressionMethod === 8) {
      try {
        xmlBuf = zlib.inflateRawSync(payload, { maxOutputLength: MAX_XML_UNCOMPRESSED_BYTES });
      } catch {
        throw new HttpBadRequestError(400, 'Stream DEFLATE DOCX rusak atau melebihi batas dekompresi aman 10 MB.');
      }
    } else {
      throw new HttpBadRequestError(400, 'Metode kompresi DOCX tidak didukung.');
    }
    return xmlBuf.toString('utf8');
  }
  throw new HttpBadRequestError(400, 'DOCX tidak memiliki word/document.xml.');
}

function decodeDocxXmlText(xml: string): string {
  return xml
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<w:tab[^>]*\/>/g, '\t')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<\/w:tr>/g, '\n')
    .replace(/<\/w:tc>/g, ' | ')
    .replace(/<[^>]+>/g, '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#([0-9]+);/g, (_m, dec) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractPlainPdfText(pdfBuf: Buffer): { text: string; warning?: string } {
  const raw = pdfBuf.toString('latin1');
  if (!raw.startsWith('%PDF')) {
    throw new HttpBadRequestError(400, 'Berkas PDF tidak memiliki header %PDF yang valid.');
  }
  const segments: string[] = [];
  for (const match of raw.matchAll(/\(([^()\\]{2,300})\)\s*Tj/g)) {
    const cleaned = match[1].replace(/[^\x20-\x7E\u00A0-\u024F]/g, ' ').trim();
    if (cleaned) segments.push(cleaned);
  }
  const text = segments.join(' ').replace(/\s+/g, ' ').trim();
  if (!text) {
    return {
      text: '',
      warning: 'PDF terkompresi/gambar biner tidak memiliki stream teks polos terbaca secara lokal. Tempel teks atau ekspor ke DOCX/Markdown.',
    };
  }
  return {
    text,
    warning: 'Ekstraksi PDF lokal hanya membaca operator teks polos (stream terkompresi/OCR tidak dijalankan).',
  };
}

function computeKeywordsAndHeadings(text: string): {
  wordCount: number;
  headings: string[];
  topKeywords: Array<{ term: string; count: number }>;
} {
  const lines = text.split(/\r?\n/);
  const headings = lines
    .map((l) => l.trim())
    .filter((l) => /^#{1,4}\s+/.test(l))
    .map((l) => l.replace(/^#+\s+/, ''))
    .slice(0, 12);

  const tokens = text.toLowerCase().match(/[a-z0-9\u00C0-\u024F]{3,}/g) ?? [];
  const counts = new Map<string, number>();
  for (const token of tokens) {
    if (STOP_WORDS.has(token)) continue;
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  const topKeywords = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([term, count]) => ({ term, count }));

  return {
    wordCount: tokens.length,
    headings,
    topKeywords,
  };
}

function decodeBoundedBase64(rawBase64: string): Buffer {
  const cleaned = rawBase64.replace(/\s+/g, '');
  if (!cleaned || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
    throw new HttpBadRequestError(400, 'Payload base64 dokumen tidak valid.');
  }
  const approxBytes = Math.floor((cleaned.length * 3) / 4);
  if (approxBytes > MAX_DOC_BYTES + 16) {
    throw new HttpBadRequestError(400, 'Ukuran dokumen melebihi batas 5 MB.');
  }
  const buf = Buffer.from(cleaned, 'base64');
  if (buf.byteLength > MAX_DOC_BYTES) {
    throw new HttpBadRequestError(400, 'Ukuran dokumen melebihi batas 5 MB.');
  }
  return buf;
}

export function analyzeLocalDocument(input: {
  fileName: string;
  contentText?: string;
  contentBase64?: string;
  saveAsDoc?: boolean;
  saveToVault?: boolean;
}): DocumentIntelAnalysis {
  const fileName = typeof input.fileName === 'string' && input.fileName.trim()
    ? input.fileName.trim().slice(0, 180)
    : 'dokumen.txt';
  const ext = (fileName.split('.').pop() ?? 'txt').toLowerCase();
  const format = (['txt', 'md', 'csv', 'json', 'docx', 'pdf'].includes(ext) ? ext : 'txt') as DocumentIntelAnalysis['format'];

  let text = '';
  let warning: string | undefined;

  if (format === 'docx') {
    if (!input.contentBase64) throw new HttpBadRequestError(400, 'Berkas DOCX memerlukan payload contentBase64.');
    const buf = decodeBoundedBase64(input.contentBase64);
    text = decodeDocxXmlText(extractDocxXmlFromZip(buf));
  } else if (format === 'pdf') {
    if (input.contentBase64) {
      const buf = decodeBoundedBase64(input.contentBase64);
      const res = extractPlainPdfText(buf);
      text = res.text;
      warning = res.warning;
    } else {
      if (typeof input.contentText === 'string' && Buffer.byteLength(input.contentText, 'utf8') > MAX_DOC_BYTES) {
        throw new HttpBadRequestError(400, 'Ukuran teks melebihi batas 5 MB.');
      }
      text = (input.contentText ?? '').trim();
    }
  } else {
    if (input.contentText !== undefined) {
      if (typeof input.contentText !== 'string' || Buffer.byteLength(input.contentText, 'utf8') > MAX_DOC_BYTES) {
        throw new HttpBadRequestError(400, 'Ukuran teks melebihi batas 5 MB.');
      }
      text = input.contentText;
    } else if (input.contentBase64) {
      const buf = decodeBoundedBase64(input.contentBase64);
      text = buf.toString('utf8');
    }
  }

  const trimmed = text.trim();
  const { wordCount, headings, topKeywords } = computeKeywordsAndHeadings(trimmed);
  const excerpt = trimmed.slice(0, 2000);

  let savedDocId: string | undefined;
  let savedMemoryId: string | undefined;
  if (input.saveAsDoc && trimmed) {
    const doc = createOrUpdateWorkspaceDoc({ title: fileName, contentMd: trimmed.slice(0, 50_000) });
    savedDocId = doc.id;
  }
  if (input.saveToVault && trimmed) {
    const mem = createMemory({
      kind: 'semantic',
      title: `Dokumen: ${fileName}`.slice(0, 120),
      body: excerpt,
      tags: ['document', format],
      usableByAssistant: false,
      sourceDocumentId: savedDocId ?? null,
    });
    savedMemoryId = mem.id;
  }

  return {
    fileName,
    format,
    wordCount,
    charCount: trimmed.length,
    headings,
    topKeywords,
    excerpt,
    ...(warning ? { warning } : {}),
    ...(savedDocId ? { savedDocId } : {}),
    ...(savedMemoryId ? { savedMemoryId } : {}),
  };
}

export function listSavedResearchFindings(): ResearchFinding[] {
  const rows = getDb()
    .prepare('SELECT * FROM research_notes ORDER BY retrieved_at DESC, rowid DESC LIMIT 50')
    .all() as Array<{
    id: string;
    query: string;
    source_title: string;
    source_url: string;
    source_kind: ResearchFinding['sourceKind'];
    excerpt: string;
    retrieved_at: string;
    saved_memory_id: string | null;
  }>;
  return rows.map((r) => ({
    id: r.id,
    query: r.query,
    sourceTitle: r.source_title,
    sourceUrl: r.source_url,
    sourceKind: r.source_kind,
    excerpt: r.excerpt,
    retrievedAt: r.retrieved_at,
    savedMemoryId: r.saved_memory_id,
    untrustedExternalContent: r.source_kind === 'crossref' || r.source_kind === 'arxiv',
  }));
}

export async function runVerifiableResearchQuery(input: {
  query: string;
  mode: 'local' | 'crossref' | 'arxiv';
  saveResults?: boolean;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<{ findings: ResearchFinding[]; note?: string }> {
  const query = typeof input.query === 'string' ? input.query.trim() : '';
  if (!query || query.length > 240) throw new HttpBadRequestError(400, 'Kata kunci riset harus berisi 1–240 karakter.');
  const now = new Date().toISOString();
  const findings: ResearchFinding[] = [];

  if (input.mode === 'local') {
    const pattern = `%${query.toLowerCase()}%`;
    const docs = getDb()
      .prepare('SELECT id, title, content_md, updated_at FROM workspace_docs WHERE lower(title) LIKE ? OR lower(content_md) LIKE ? LIMIT 8')
      .all(pattern, pattern) as Array<{ id: string; title: string; content_md: string; updated_at: string }>;
    for (const d of docs) {
      findings.push({
        id: `res_${d.id}`,
        query,
        sourceTitle: `Workspace Doc: ${d.title}`,
        sourceUrl: '',
        sourceKind: 'local_doc',
        excerpt: d.content_md.slice(0, 400),
        retrievedAt: d.updated_at || now,
        savedMemoryId: null,
        untrustedExternalContent: false,
      });
    }
    const sources = getDb()
      .prepare('SELECT id, title, authors, year, doi, url, abstract_note FROM academic_sources WHERE lower(title) LIKE ? OR lower(authors) LIKE ? LIMIT 8')
      .all(pattern, pattern) as Array<{ id: string; title: string; authors: string; year: number | null; doi: string; url: string; abstract_note: string }>;
    for (const s of sources) {
      findings.push({
        id: `res_${s.id}`,
        query,
        sourceTitle: `${s.authors} (${s.year ?? 'n.d.'}) — ${s.title}`,
        sourceUrl: s.doi ? `https://doi.org/${s.doi}` : s.url,
        sourceKind: 'local_doc',
        excerpt: s.abstract_note || 'Referensi tersimpan di Academic OS.',
        retrievedAt: now,
        savedMemoryId: null,
        untrustedExternalContent: false,
      });
    }
    return { findings };
  }

  const fetchFn = input.fetchImpl ?? fetch;
  const signal = input.signal ? AbortSignal.any([input.signal, AbortSignal.timeout(6500)]) : AbortSignal.timeout(6500);

  if (input.mode === 'crossref') {
    let res: Response;
    try {
      res = await fetchFn(`https://api.crossref.org/works?query=${encodeURIComponent(query)}&rows=5`, {
        headers: { Accept: 'application/json' },
        signal,
      });
    } catch {
      throw new HttpBadRequestError(502, 'Gagal terhubung ke Crossref API. Tidak ada hasil eksternal yang dikarang.');
    }
    if (!res.ok) throw new HttpBadRequestError(502, `Crossref mengembalikan HTTP ${res.status}.`);
    const payload = (await res.json()) as {
      message?: {
        items?: Array<{
          DOI?: string;
          title?: string[];
          URL?: string;
          'container-title'?: string[];
          published?: { 'date-parts'?: number[][] };
          author?: Array<{ family?: string }>;
        }>;
      };
    };
    for (const item of payload.message?.items ?? []) {
      const title = item.title?.[0]?.trim();
      const sourceUrl = item.DOI ? `https://doi.org/${item.DOI}` : (item.URL ?? '');
      if (!title || !/^https:\/\//i.test(sourceUrl)) continue;
      const year = item.published?.['date-parts']?.[0]?.[0];
      const author = item.author?.[0]?.family ?? 'Unknown';
      const venue = item['container-title']?.[0] ?? '';
      findings.push({
        id: `res_${crypto.randomUUID().slice(0, 8)}`,
        query,
        sourceTitle: title.slice(0, 220),
        sourceUrl,
        sourceKind: 'crossref',
        excerpt: `${author}${year ? ` (${year})` : ''}${venue ? ` · ${venue}` : ''}${item.DOI ? ` · DOI: ${item.DOI}` : ''}`,
        retrievedAt: now,
        savedMemoryId: null,
        untrustedExternalContent: true,
      });
    }
  } else if (input.mode === 'arxiv') {
    let res: Response;
    try {
      res = await fetchFn(
        `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&start=0&max_results=5`,
        { signal },
      );
    } catch {
      throw new HttpBadRequestError(502, 'Gagal terhubung ke arXiv API. Tidak ada hasil eksternal yang dikarang.');
    }
    if (!res.ok) throw new HttpBadRequestError(502, `arXiv mengembalikan HTTP ${res.status}.`);
    const xml = await res.text();
    for (const entry of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
      const block = entry[1];
      const title = (block.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? '').replace(/\s+/g, ' ').trim();
      const rawId = (block.match(/<id>([\s\S]*?)<\/id>/)?.[1] ?? '').trim().replace(/^http:\/\//i, 'https://');
      const summary = (block.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] ?? '').replace(/\s+/g, ' ').trim();
      if (!title || !/^https:\/\//i.test(rawId)) continue;
      findings.push({
        id: `res_${crypto.randomUUID().slice(0, 8)}`,
        query,
        sourceTitle: title.slice(0, 220),
        sourceUrl: rawId,
        sourceKind: 'arxiv',
        excerpt: summary.slice(0, 400),
        retrievedAt: now,
        savedMemoryId: null,
        untrustedExternalContent: true,
      });
    }
  }

  if (input.saveResults && findings.length) {
    const ins = getDb().prepare(
      `INSERT INTO research_notes (id, query, source_title, source_url, source_kind, excerpt, retrieved_at, saved_memory_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
    );
    for (const f of findings) {
      ins.run(f.id, f.query, f.sourceTitle, f.sourceUrl, f.sourceKind, f.excerpt, f.retrievedAt);
    }
  }
  return { findings };
}
