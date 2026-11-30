import type { ResearchWork } from '../../shared/research.ts';
import { HttpBadRequestError, readBoundedResponseObject } from '../lib/http.ts';

export function normalizeResearchDoi(raw: unknown): string {
  const doi = typeof raw === 'string' ? raw.trim().replace(/^https:\/\/doi\.org\//i, '').toLowerCase() : '';
  if (doi.length > 256 || !/^10\.\d{4,9}\/[!#$%&'()*+,./:;=?@\[\]_~0-9a-z-]+$/.test(doi)) {
    throw new HttpBadRequestError(400, 'Masukkan DOI yang valid.');
  }
  return doi;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown, maximum = 300): string {
  return typeof value === 'string'
    ? value.replace(/<\/?[a-zA-Z][\w:-]*(?: [^>]+)?>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim().slice(0, maximum)
    : '';
}

function firstText(value: unknown, maximum: number): string {
  return Array.isArray(value) ? text(value[0], maximum) : '';
}

function registeredYear(work: Record<string, unknown>): number | null {
  for (const key of ['published', 'published-print', 'published-online', 'issued']) {
    const parts = record(work[key])['date-parts'];
    const year = Array.isArray(parts) && Array.isArray(parts[0]) ? parts[0][0] : null;
    if (typeof year === 'number' && Number.isInteger(year) && year >= 1000 && year <= 9999) return year;
  }
  return null;
}

function authorFields(raw: unknown): { name: string; citation: string }[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((value: unknown) => {
    const author = record(value);
    const family = text(author.family, 120);
    const given = text(author.given, 120);
    const name = text(author.name, 240) || [given, family].filter(Boolean).join(' ');
    if (!name) return [];
    const initials = given.split(/\s+/).filter(Boolean).map((part) => part.split('-').filter(Boolean)
      .map((piece) => `${Array.from(piece)[0]}.`).join('-')).join(' ');
    const citation = family && initials ? `${family}, ${initials}` : name;
    return [{ name, citation }];
  });
}

function journalCitation(authors: string[], year: number | null, title: string, journal: string, work: Record<string, unknown>, link: string) {
  let authorBlock = '';
  if (authors.length > 20) authorBlock = `${authors.slice(0, 19).join(', ')}, … ${authors.at(-1)}`;
  else if (authors.length > 1) authorBlock = `${authors.slice(0, -1).join(', ')}, & ${authors.at(-1)}`;
  else authorBlock = authors[0] ?? '';
  const date = `(${year ?? 'n.d.'}).`;
  const sentence = /[.?!]$/.test(title) ? title : `${title}.`;
  const volume = text(work.volume, 40);
  const issue = text(work.issue, 40);
  const page = text(work.page, 80);
  const article = text(work['article-number'], 80);
  const issueLabel = volume ? `${volume}${issue ? `(${issue})` : ''}` : '';
  const parts = [journal, issueLabel, page || (article ? `Article ${article}` : '')].filter(Boolean).join(', ');
  return `${authorBlock ? `${authorBlock} ${date} ${sentence}` : `${sentence} ${date}`} ${parts}. ${link}`;
}

export async function lookupCrossref(raw: unknown, { signal, fetchImpl = globalThis.fetch, now = new Date() }: {
  signal?: AbortSignal; fetchImpl?: typeof fetch; now?: Date;
} = {}): Promise<ResearchWork> {
  const doi = normalizeResearchDoi(raw);
  const sourceUrl = `https://api.crossref.org/works/${encodeURIComponent(doi)}`;
  const doiUrl = `https://doi.org/${doi.split('/').map(encodeURIComponent).join('/')}`;
  const timeout = AbortSignal.timeout(7000);
  try {
    const response = await fetchImpl(sourceUrl, {
      method: 'GET', redirect: 'error', headers: { Accept: 'application/json', 'User-Agent': 'LLAMREI-Citations/1.0' },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      if (response.status === 404) throw new HttpBadRequestError(404, 'Crossref belum memiliki rekaman untuk DOI ini.');
      if (response.status === 429) throw new HttpBadRequestError(503, 'Crossref membatasi permintaan. Coba lagi nanti.');
      throw new HttpBadRequestError(502, 'Crossref belum dapat dihubungi.');
    }
    const result = await readBoundedResponseObject(response, 1_000_000);
    signal?.throwIfAborted();
    const work = record(result.message);
    const title = firstText(work.title, 600);
    if (typeof work.DOI !== 'string' || work.DOI.toLowerCase() !== doi || !title) throw new Error('Mismatched Crossref record');
    const authors = authorFields(work.author);
    const year = registeredYear(work);
    const journal = firstText(work['container-title'], 400) || null;
    const kind = text(work.type, 80) || null;
    return {
      doi, title, authors: authors.slice(0, 20).map(({ name }) => name), authorCount: authors.length,
      year, journal, kind, citation: kind === 'journal-article' && journal ? journalCitation(authors.map(({ citation }) => citation), year, title, journal, work, doiUrl) : null,
      doiUrl, sourceUrl, verifiedAt: now.toISOString(),
    };
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof HttpBadRequestError) throw error;
    if (timeout.aborted) throw new HttpBadRequestError(504, 'Verifikasi Crossref melewati batas waktu.');
    throw new HttpBadRequestError(502, 'Crossref belum mengembalikan metadata DOI yang cocok.');
  }
}
