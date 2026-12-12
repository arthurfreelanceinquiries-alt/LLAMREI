import type {
  AcademicAssignment,
  AcademicChapter,
  AcademicCourseSummary,
  AcademicSnapshot,
  AcademicSource,
  AssignmentStatus,
  ChapterStatus,
  SourceVerificationStatus,
} from '../../shared/domains.ts';
import { getDb } from '../db/connection.ts';
import { HttpBadRequestError } from '../lib/http.ts';

const CHAPTER_STATUSES = new Set<ChapterStatus>(['outline', 'drafting', 'revision', 'advisor_review', 'approved']);
const ASSIGNMENT_STATUSES = new Set<AssignmentStatus>(['pending', 'submitted', 'graded']);
const DOI_REGEX = /^10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+$/;

interface ChapterRow {
  id: string;
  chapter_number: number;
  title: string;
  status: ChapterStatus;
  word_count: number;
  target_words: number;
  revision_note: string;
  linked_doc_id: string | null;
  linked_task_id: string | null;
  updated_at: string;
}

interface SourceRow {
  id: string;
  citation_key: string;
  authors: string;
  year: number | null;
  title: string;
  journal: string;
  volume: string;
  issue: string;
  pages: string;
  doi: string;
  url: string;
  verification_status: SourceVerificationStatus;
  abstract_note: string;
  created_at: string;
}

interface CourseRow {
  id: string;
  code: string;
  name: string;
  credits: number;
  semester: string;
  target_grade: string;
}

interface AssignmentRow {
  id: string;
  course_id: string;
  title: string;
  weight_percent: number;
  score: number | null;
  max_score: number;
  due_at: string | null;
  status: AssignmentStatus;
  linked_task_id: string | null;
  created_at: string;
}

function splitAuthors(raw: string): string[] {
  return raw
    .split(/\s*;\s*|\s+&\s+|\s+and\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function formatApa7InText(authors: string, year: number | null): string {
  const list = splitAuthors(authors);
  const yearLabel = year ? String(year) : 'n.d.';
  if (!list.length) return `[Penulis belum diisi], ${yearLabel}`;
  const surname = (full: string) => {
    if (full.includes(',')) return full.split(',')[0].trim();
    const parts = full.split(/\s+/);
    return parts[parts.length - 1] ?? full;
  };
  if (list.length === 1) return `(${surname(list[0])}, ${yearLabel})`;
  if (list.length === 2) return `(${surname(list[0])} & ${surname(list[1])}, ${yearLabel})`;
  return `(${surname(list[0])} et al., ${yearLabel})`;
}

export function formatApa7Citation(source: {
  authors: string;
  year: number | null;
  title: string;
  journal?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  doi?: string;
  url?: string;
}): string {
  const authorText = source.authors.trim() || '[Penulis belum lengkap]';
  const yearText = source.year ? `(${source.year})` : '(n.d.)';
  const titleText = source.title.trim().replace(/\.$/, '');
  const parts = [`${authorText} ${yearText}. ${titleText}.`];
  if (source.journal?.trim()) {
    let venue = source.journal.trim();
    if (source.volume?.trim()) {
      venue += `, ${source.volume.trim()}`;
      if (source.issue?.trim()) venue += `(${source.issue.trim()})`;
    }
    if (source.pages?.trim()) venue += `, ${source.pages.trim()}`;
    parts.push(`${venue}.`);
  }
  const doi = source.doi?.trim();
  if (doi) {
    parts.push(doi.startsWith('http') ? doi : `https://doi.org/${doi}`);
  } else if (source.url?.trim()) {
    parts.push(source.url.trim());
  }
  return parts.join(' ');
}

function toSourceItem(row: SourceRow): AcademicSource {
  return {
    id: row.id,
    citationKey: row.citation_key,
    authors: row.authors,
    year: row.year,
    title: row.title,
    journal: row.journal,
    volume: row.volume,
    issue: row.issue,
    pages: row.pages,
    doi: row.doi,
    url: row.url,
    verificationStatus: row.verification_status,
    abstractNote: row.abstract_note,
    apa7Citation: formatApa7Citation(row),
    apa7InText: formatApa7InText(row.authors, row.year),
    createdAt: row.created_at,
  };
}

export function getAcademicSnapshot(): AcademicSnapshot {
  const db = getDb();
  const chaptersRaw = db
    .prepare('SELECT * FROM academic_chapters ORDER BY chapter_number ASC, updated_at DESC')
    .all() as unknown as ChapterRow[];
  const chapters: AcademicChapter[] = chaptersRaw.map((c) => ({
    id: c.id,
    chapterNumber: c.chapter_number,
    title: c.title,
    status: c.status,
    wordCount: c.word_count,
    targetWords: c.target_words,
    revisionNote: c.revision_note,
    linkedDocId: c.linked_doc_id,
    linkedTaskId: c.linked_task_id,
    updatedAt: c.updated_at,
  }));
  const totalWords = chapters.reduce((s, c) => s + c.wordCount, 0);
  const totalTargetWords = chapters.reduce((s, c) => s + c.targetWords, 0);
  const chapterProgressPercent = totalTargetWords > 0
    ? Math.min(100, Math.round((totalWords / totalTargetWords) * 100))
    : null;

  const sourcesRaw = db
    .prepare('SELECT * FROM academic_sources ORDER BY created_at DESC, rowid DESC')
    .all() as unknown as SourceRow[];
  const sources = sourcesRaw.map(toSourceItem);

  const coursesRaw = db
    .prepare('SELECT * FROM academic_courses ORDER BY semester DESC, code ASC')
    .all() as unknown as CourseRow[];
  const assignmentsRaw = db
    .prepare('SELECT * FROM academic_assignments ORDER BY created_at ASC')
    .all() as unknown as AssignmentRow[];

  const courses: AcademicCourseSummary[] = coursesRaw.map((course) => {
    const items: AcademicAssignment[] = assignmentsRaw
      .filter((a) => a.course_id === course.id)
      .map((a) => ({
        id: a.id,
        courseId: a.course_id,
        title: a.title,
        weightPercent: a.weight_percent,
        score: a.score,
        maxScore: a.max_score,
        dueAt: a.due_at,
        status: a.status,
        linkedTaskId: a.linked_task_id,
        createdAt: a.created_at,
      }));
    const graded = items.filter((a) => a.status === 'graded' && a.score !== null && a.weightPercent > 0);
    const gradedWeightPercent = graded.reduce((s, a) => s + a.weightPercent, 0);
    const weightedScorePercent = gradedWeightPercent > 0
      ? Math.round(
          (graded.reduce((s, a) => s + (((a.score ?? 0) / a.maxScore) * 100 * a.weightPercent), 0) / gradedWeightPercent) * 100,
        ) / 100
      : null;

    return {
      id: course.id,
      code: course.code,
      name: course.name,
      credits: course.credits,
      semester: course.semester,
      targetGrade: course.target_grade,
      weightedScorePercent,
      gradedWeightPercent,
      assignments: items,
    };
  });

  return {
    chapters,
    totalWords,
    totalTargetWords,
    chapterProgressPercent,
    sources,
    courses,
  };
}

export function saveAcademicChapter(input: {
  id?: string;
  chapterNumber: number;
  title: string;
  status?: ChapterStatus;
  wordCount?: number;
  targetWords?: number;
  revisionNote?: string;
}): AcademicChapter {
  const num = Number(input.chapterNumber);
  if (!Number.isInteger(num) || num < 1 || num > 30) {
    throw new HttpBadRequestError(400, 'Nomor bab harus bilangan bulat 1–30.');
  }
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title || title.length > 200) throw new HttpBadRequestError(400, 'Judul bab wajib diisi (maks 200 karakter).');
  const status = input.status ?? 'outline';
  if (!CHAPTER_STATUSES.has(status)) throw new HttpBadRequestError(400, 'Status bab tidak valid.');
  const wordCount = Math.max(0, Math.round(Number(input.wordCount ?? 0)));
  const targetWords = Math.max(0, Math.round(Number(input.targetWords ?? 0)));
  if (!Number.isFinite(wordCount) || !Number.isFinite(targetWords)) {
    throw new HttpBadRequestError(400, 'Jumlah kata tidak valid.');
  }

  const id = input.id?.trim() || `chap_${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO academic_chapters (id, chapter_number, title, status, word_count, target_words, revision_note, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         chapter_number = excluded.chapter_number,
         title = excluded.title,
         status = excluded.status,
         word_count = excluded.word_count,
         target_words = excluded.target_words,
         revision_note = excluded.revision_note,
         updated_at = excluded.updated_at`,
    )
    .run(id, num, title, status, wordCount, targetWords, (input.revisionNote ?? '').trim().slice(0, 2000), now);

  const row = getDb().prepare('SELECT * FROM academic_chapters WHERE id = ?').get(id) as unknown as ChapterRow;
  return {
    id: row.id,
    chapterNumber: row.chapter_number,
    title: row.title,
    status: row.status,
    wordCount: row.word_count,
    targetWords: row.target_words,
    revisionNote: row.revision_note,
    linkedDocId: row.linked_doc_id,
    linkedTaskId: row.linked_task_id,
    updatedAt: row.updated_at,
  };
}

export function createAcademicSource(input: {
  citationKey?: string;
  authors: string;
  year?: number | null;
  title: string;
  journal?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  doi?: string;
  url?: string;
  verificationStatus?: SourceVerificationStatus;
  abstractNote?: string;
}): AcademicSource {
  const authors = typeof input.authors === 'string' ? input.authors.trim() : '';
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!authors || !title) throw new HttpBadRequestError(400, 'Penulis dan judul referensi wajib diisi.');

  let year: number | null = null;
  if (input.year !== undefined && input.year !== null && String(input.year).trim() !== '') {
    const parsedYear = Number(input.year);
    if (!Number.isInteger(parsedYear) || parsedYear < 1000 || parsedYear > 2100) {
      throw new HttpBadRequestError(400, 'Tahun publikasi harus bilangan bulat antara 1000–2100.');
    }
    year = parsedYear;
  }
  const doi = (input.doi ?? '').trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '');
  if (doi && !DOI_REGEX.test(doi)) {
    throw new HttpBadRequestError(400, 'Format DOI tidak valid (contoh: 10.1000/xyz123).');
  }
  const url = (input.url ?? '').trim();
  if (url && !/^https:\/\//i.test(url)) {
    throw new HttpBadRequestError(400, 'URL referensi harus menggunakan HTTPS.');
  }

  const keyBase = (input.citationKey?.trim() || `${authors.split(/[,\s]/)[0] || 'Ref'}${year ?? ''}`).replace(/[^A-Za-z0-9_-]/g, '');
  const citationKey = `${keyBase || 'Ref'}_${crypto.randomUUID().slice(0, 4)}`;
  const id = `src_${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const verificationStatus: SourceVerificationStatus =
    input.verificationStatus === 'crossref_verified' ? 'crossref_verified' : 'manual';

  getDb()
    .prepare(
      `INSERT INTO academic_sources (id, citation_key, authors, year, title, journal, volume, issue, pages, doi, url, verification_status, abstract_note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      citationKey,
      authors.slice(0, 400),
      year,
      title.slice(0, 400),
      (input.journal ?? '').trim().slice(0, 200),
      (input.volume ?? '').trim().slice(0, 40),
      (input.issue ?? '').trim().slice(0, 40),
      (input.pages ?? '').trim().slice(0, 60),
      doi,
      url,
      verificationStatus,
      (input.abstractNote ?? '').trim().slice(0, 2000),
      now,
    );

  const row = getDb().prepare('SELECT * FROM academic_sources WHERE id = ?').get(id) as unknown as SourceRow;
  return toSourceItem(row);
}

export async function lookupAndSaveDoiFromCrossref(
  rawDoi: string,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<AcademicSource> {
  const doi = rawDoi.trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '');
  if (!DOI_REGEX.test(doi)) {
    throw new HttpBadRequestError(400, 'Format DOI tidak valid.');
  }
  const fetchFn = options.fetchImpl ?? fetch;
  const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(6000)]) : AbortSignal.timeout(6000);
  let res: Response;
  try {
    res = await fetchFn(`https://api.crossref.org/works/${encodeURIComponent(doi)}`, {
      headers: { Accept: 'application/json' },
      signal,
    });
  } catch {
    throw new HttpBadRequestError(502, 'Gagal menghubungi Crossref. Periksa koneksi atau masukkan metadata secara manual.');
  }
  if (!res.ok) {
    throw new HttpBadRequestError(res.status === 404 ? 404 : 502, `Crossref mengembalikan HTTP ${res.status} untuk DOI tersebut.`);
  }
  const payload = (await res.json()) as {
    message?: {
      title?: string[];
      author?: Array<{ given?: string; family?: string }>;
      'container-title'?: string[];
      volume?: string;
      issue?: string;
      page?: string;
      published?: { 'date-parts'?: number[][] };
      issued?: { 'date-parts'?: number[][] };
      URL?: string;
    };
  };
  const msg = payload.message;
  const title = msg?.title?.[0]?.trim();
  if (!msg || !title) {
    throw new HttpBadRequestError(502, 'Respons Crossref tidak memuat judul karya.');
  }
  const authors = (msg.author ?? [])
    .map((a) => `${a.family ?? ''}${a.given ? `, ${a.given.split(/\s+/).map((p) => `${p[0]}.`).join(' ')}` : ''}`.trim())
    .filter(Boolean)
    .join('; ') || 'Anonim';
  const year = msg.published?.['date-parts']?.[0]?.[0] ?? msg.issued?.['date-parts']?.[0]?.[0] ?? null;
  const url = msg.URL && /^https:\/\//i.test(msg.URL) ? msg.URL : `https://doi.org/${doi}`;
  return createAcademicSource({
    authors,
    year,
    title,
    journal: msg['container-title']?.[0] ?? '',
    volume: msg.volume ?? '',
    issue: msg.issue ?? '',
    pages: msg.page ?? '',
    doi,
    url,
    verificationStatus: 'crossref_verified',
  });
}

export function deleteAcademicSource(id: string): boolean {
  return Number(getDb().prepare('DELETE FROM academic_sources WHERE id = ?').run(id).changes) > 0;
}

export function createAcademicCourse(input: {
  code: string;
  name: string;
  credits?: number;
  semester?: string;
  targetGrade?: string;
}): AcademicCourseSummary {
  const code = typeof input.code === 'string' ? input.code.trim().toUpperCase() : '';
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!code || !name) throw new HttpBadRequestError(400, 'Kode dan nama mata kuliah wajib diisi.');
  let credits = 3;
  const rawCredits: unknown = input.credits;
  if (rawCredits !== undefined) {
    if (
      rawCredits === null ||
      typeof rawCredits === 'boolean' ||
      (typeof rawCredits === 'string' && !rawCredits.trim())
    ) {
      throw new HttpBadRequestError(400, 'SKS harus bilangan bulat antara 0–12.');
    }
    const parsedCredits = Number(rawCredits);
    if (!Number.isInteger(parsedCredits) || parsedCredits < 0 || parsedCredits > 12) {
      throw new HttpBadRequestError(400, 'SKS harus bilangan bulat antara 0–12.');
    }
    credits = parsedCredits;
  }

  const id = `crs_${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO academic_courses (id, code, name, credits, semester, target_grade, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, code.slice(0, 24), name.slice(0, 160), credits, (input.semester ?? '').trim().slice(0, 40), (input.targetGrade ?? '').trim().slice(0, 10), now);

  return getAcademicSnapshot().courses.find((c) => c.id === id)!;
}

export function createAcademicAssignment(input: {
  courseId: string;
  title: string;
  weightPercent?: number;
  score?: number | null;
  maxScore?: number;
  dueAt?: string | null;
  status?: AssignmentStatus;
}): AcademicAssignment {
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title) throw new HttpBadRequestError(400, 'Judul tugas kuliah wajib diisi.');
  const course = getDb().prepare('SELECT 1 FROM academic_courses WHERE id = ?').get(input.courseId);
  if (!course) throw new HttpBadRequestError(404, 'Mata kuliah tidak ditemukan.');

  const status = input.status ?? (input.score != null ? 'graded' : 'pending');
  if (!ASSIGNMENT_STATUSES.has(status)) throw new HttpBadRequestError(400, 'Status tugas tidak valid.');
  const weightPercent = Number(input.weightPercent ?? 0);
  if (!Number.isFinite(weightPercent) || weightPercent < 0 || weightPercent > 100) {
    throw new HttpBadRequestError(400, 'Bobot tugas harus di antara 0–100%.');
  }
  const maxScore = Number(input.maxScore ?? 100);
  if (!Number.isFinite(maxScore) || maxScore <= 0) {
    throw new HttpBadRequestError(400, 'Skor maksimal harus lebih besar dari 0.');
  }
  let score: number | null = null;
  if (input.score !== undefined && input.score !== null) {
    const parsedScore = Number(input.score);
    if (!Number.isFinite(parsedScore) || parsedScore < 0 || parsedScore > maxScore) {
      throw new HttpBadRequestError(400, `Nilai tugas harus di antara 0 dan ${maxScore}.`);
    }
    score = parsedScore;
  }
  let dueAt: string | null = null;
  if (input.dueAt) {
    if (typeof input.dueAt !== 'string' || !Number.isFinite(Date.parse(input.dueAt))) {
      throw new HttpBadRequestError(400, 'Tanggal tenggat tugas tidak valid.');
    }
    dueAt = new Date(input.dueAt).toISOString();
  }

  const id = `asg_${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO academic_assignments (id, course_id, title, weight_percent, score, max_score, due_at, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, input.courseId, title.slice(0, 180), weightPercent, score, maxScore, dueAt, status, now);

  const row = getDb().prepare('SELECT * FROM academic_assignments WHERE id = ?').get(id) as unknown as AssignmentRow;
  return {
    id: row.id,
    courseId: row.course_id,
    title: row.title,
    weightPercent: row.weight_percent,
    score: row.score,
    maxScore: row.max_score,
    dueAt: row.due_at,
    status: row.status,
    linkedTaskId: row.linked_task_id,
    createdAt: row.created_at,
  };
}
