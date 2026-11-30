import { BookOpen, ClipboardCopy, ExternalLink, FileText, Search, Trash2 } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { ResearchPreview, ResearchWork, SavedResearchWork } from '../../../shared/research';
import { apiErrorMessage, apiRequest } from '../../lib/api-client';
import { formatWibStamp } from '../../lib/calendar-time';
import type { WorkspaceDocItem } from '../../types/llamrei';
import { Control } from '../ui/Control';
import { DialogPanel } from '../ui/DialogPanel';

const DocumentCapture = lazy(() => import('./DocumentCapture').then(({ DocumentCapture }) => ({ default: DocumentCapture })));

function ReferenceDetails({ work }: { work: ResearchWork }) {
  const authorNames = work.authors.slice(0, 4).join(', ');
  const rest = Math.max(0, work.authorCount - 4);
  const publisher = [authorNames + (rest > 0 ? ` +${rest}` : ''), work.year, work.journal].filter(Boolean).join(' · ');
  return <>
    <h2 className="font-semibold [overflow-wrap:anywhere]">{work.title}</h2>
    {publisher && <p className="text-sm text-[var(--text-secondary)] [overflow-wrap:anywhere]">{publisher}</p>}
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <a href={work.doiUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-9 max-w-full items-center gap-1 text-[var(--accent)] underline underline-offset-2">
        <span className="[overflow-wrap:anywhere]">{work.doi}</span><ExternalLink size={13} aria-hidden="true" className="shrink-0" />
      </a>
      <a href={work.sourceUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-9 items-center gap-1 text-[var(--accent)] underline underline-offset-2">Rekaman Crossref <ExternalLink size={13} aria-hidden="true" /></a>
    </div>
    <p className="text-xs text-[var(--text-secondary)]">Diperiksa {formatWibStamp(work.verifiedAt)}</p>
  </>;
}

export function ResearchView({ documents, onOpenDocument, onDocumentSaved }: {
  documents: WorkspaceDocItem[]; onOpenDocument: (id: string) => void; onDocumentSaved: (id: string) => void;
}) {
  const [doi, setDoi] = useState('');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<SavedResearchWork[]>();
  const [generation, setGeneration] = useState(0);
  const [preview, setPreview] = useState<ResearchPreview>();
  const [documentId, setDocumentId] = useState('');
  const [pending, setPending] = useState<'lookup' | 'save' | 'remove'>();
  const [error, setError] = useState('');
  const [listError, setListError] = useState('');
  const [notice, setNotice] = useState('');
  const [removal, setRemoval] = useState<SavedResearchWork>();
  const [removeError, setRemoveError] = useState('');
  const [captureOpen, setCaptureOpen] = useState(false);
  const lookup = useRef<AbortController | null>(null);
  const refresh = () => setGeneration((current) => current + 1);

  useEffect(() => {
    const request = new AbortController();
    const timer = window.setTimeout(() => {
      void apiRequest<SavedResearchWork[]>(`/api/research/references?q=${encodeURIComponent(query)}`, { signal: request.signal })
        .then((items) => { if (!request.signal.aborted) { setItems(items); setListError(''); } })
        .catch((error) => { if (!request.signal.aborted) setListError(apiErrorMessage(error, 'Referensi tersimpan belum dapat dibuka.')); });
    }, query ? 120 : 0);
    return () => { window.clearTimeout(timer); request.abort(); };
  }, [query, generation]);
  useEffect(() => () => lookup.current?.abort(), []);

  async function verify() {
    if (pending || !doi.trim()) return;
    const controller = new AbortController();
    lookup.current = controller;
    setPending('lookup');
    setPreview(undefined);
    setError('');
    setNotice('');
    try {
      const next = await apiRequest<ResearchPreview>('/api/research/lookup', { method: 'POST', body: { doi }, signal: controller.signal });
      if (!controller.signal.aborted) setPreview(next);
    } catch (error) {
      if (!controller.signal.aborted) setError(apiErrorMessage(error, 'Crossref belum dapat dihubungi.'));
    } finally { setPending(undefined); lookup.current = null; }
  }

  async function save() {
    if (pending || !preview) return;
    setPending('save');
    setError('');
    try {
      await apiRequest('/api/research/references', { method: 'POST', body: { previewId: preview.id, documentId: documentId || null } });
      setPreview(undefined);
      setDoi('');
      setDocumentId('');
      setQuery('');
      setNotice('Referensi disimpan.');
      refresh();
    } catch (error) { setError(apiErrorMessage(error, 'Referensi belum dapat disimpan.')); }
    finally { setPending(undefined); }
  }

  async function remove() {
    if (!removal || pending) return;
    setPending('remove');
    setRemoveError('');
    try {
      await apiRequest(`/api/research/references?doi=${encodeURIComponent(removal.doi)}`, { method: 'DELETE' });
      setRemoval(undefined);
      setNotice('Referensi dihapus.');
      refresh();
    } catch (error) { setRemoveError(apiErrorMessage(error, 'Referensi belum dapat dihapus.')); }
    finally { setPending(undefined); }
  }

  async function copy(citation: string) {
    setNotice('');
    setError('');
    try { await navigator.clipboard.writeText(citation); setNotice('Sitasi disalin.'); }
    catch { setError('Papan klip belum dapat diakses.'); }
  }

  return <div className="mx-auto min-w-0 max-w-[90rem] space-y-4">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Riset &amp; Sitasi</h1>
      <Control className="ds-control--outline" onClick={() => setCaptureOpen(true)}><FileText aria-hidden="true" /> Ekstrak dokumen</Control>
    </header>
    <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <section aria-label="Periksa DOI" className="themed-card min-w-0 space-y-3 p-3 sm:p-4">
        <h2 className="font-semibold">Periksa DOI</h2>
        <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void verify(); }}>
          <label className="ds-label">DOI atau tautan doi.org<input className="ds-field" value={doi} maxLength={290} disabled={Boolean(pending)} required
            placeholder="10.1234/artikel" onChange={(event) => { setDoi(event.target.value); setPreview(undefined); }} /></label>
          <Control type="submit" className="ds-control--primary" disabled={Boolean(pending) || !doi.trim()}>
            <Search aria-hidden="true" /> {pending === 'lookup' ? 'Memeriksa…' : 'Periksa Crossref'}
          </Control>
          {pending === 'lookup' && <Control onClick={() => lookup.current?.abort()}>Batalkan pemeriksaan</Control>}
        </form>
        {preview && <div className="space-y-2 rounded-lg bg-[var(--bg-elevated)] p-3">
          <ReferenceDetails work={preview.work} />
          <label className="ds-label">Dokumen terkait<select className="ds-field" value={documentId} disabled={pending === 'save'} onChange={(event) => setDocumentId(event.target.value)}>
            <option value="">Tanpa tautan dokumen</option>
            {documents.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
          </select></label>
          <Control className="ds-control--primary" disabled={Boolean(pending)} onClick={() => void save()}>{pending === 'save' ? 'Menyimpan…' : 'Simpan referensi'}</Control>
        </div>}
        {error && <p role="alert" className="ds-note">{error}</p>}
        {notice && <p role="status" className="ds-note">{notice}</p>}
      </section>
      <section aria-label="Referensi tersimpan" className="min-w-0 space-y-2">
        <div className="themed-card flex flex-wrap items-center justify-between gap-2 p-3">
          <h2 className="font-semibold">Referensi tersimpan</h2>
          <input className="ds-field w-full sm:w-64" type="search" aria-label="Cari referensi" placeholder="Cari judul, penulis, atau DOI" value={query}
            maxLength={240} onChange={(event) => setQuery(event.target.value)} />
        </div>
        {listError && <p className="ds-note" role="alert">{listError}</p>}
        {!items && !listError && <p role="status" className="p-3 text-sm text-[var(--text-secondary)]">Memuat referensi…</p>}
        {items?.length === 0 && <p className="themed-card p-3 text-sm text-[var(--text-secondary)]">{query ? 'Referensi tidak ditemukan.' : 'Belum ada referensi tersimpan.'}</p>}
        {items?.map((work) => <article key={work.doi} aria-label={work.title} className="themed-card min-w-0 space-y-2 p-3 sm:p-4">
          <ReferenceDetails work={work} />
          {work.citation && <p className="rounded-lg bg-[var(--bg-elevated)] p-2 text-sm [overflow-wrap:anywhere]">{work.citation}</p>}
          {!!work.documents.length && <ul aria-label="Dokumen terkait" className="flex flex-wrap gap-1">
            {work.documents.map(({ id, title }) => <li className="min-w-0 max-w-full" key={id}>
              <Control className="ds-control--outline max-w-full text-left" onClick={() => onOpenDocument(id)}><BookOpen aria-hidden="true" /><span className="[overflow-wrap:anywhere]">{title}</span></Control>
            </li>)}
          </ul>}
          <div className="flex flex-wrap gap-1">
            {work.citation && <Control onClick={() => void copy(work.citation!)}><ClipboardCopy aria-hidden="true" /> Salin sitasi</Control>}
            <Control onClick={() => { setRemoveError(''); setRemoval(work); }}><Trash2 aria-hidden="true" /> Hapus referensi</Control>
          </div>
        </article>)}
      </section>
    </div>
    {removal && <DialogPanel label="Hapus referensi" role="alertdialog" className="workspace-form-dialog" onClose={() => { if (pending !== 'remove') setRemoval(undefined); }}>
      <div className="space-y-3 p-4">
        <h2 className="text-lg font-semibold">Hapus referensi</h2>
        <p className="text-sm text-[var(--text-secondary)] [overflow-wrap:anywhere]">{removal.title}</p>
        {removeError && <p className="ds-note" role="alert">{removeError}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Control disabled={pending === 'remove'} onClick={() => setRemoval(undefined)}>Batal</Control>
          <Control className="ds-control--primary" disabled={pending === 'remove'} onClick={() => void remove()}>Hapus referensi</Control>
        </div>
      </div>
    </DialogPanel>}
    {captureOpen && <Suspense fallback={<p role="status" className="text-sm text-[var(--text-secondary)]">Memuat ekstraksi dokumen…</p>}>
      <DocumentCapture onClose={() => setCaptureOpen(false)} onSaved={(doc) => {
        setCaptureOpen(false);
        setError('');
        setNotice('Teks dokumen disimpan.');
        onDocumentSaved(doc.id);
      }} />
    </Suspense>}
  </div>;
}
