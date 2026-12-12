import { FileText, Search } from 'lucide-react';
import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import type { DocumentIntelAnalysis, ResearchFinding } from '../../../shared/domains';
import { apiRequest } from '../../lib/api-client';
import { formatWibStamp } from '../../lib/calendar-time';
import { Control } from '../ui/Control';

export function ResearchDocsView({ onAskJarvis }: { onAskJarvis?: (prompt: string, context?: Record<string, unknown>) => void }) {
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<'local' | 'crossref' | 'arxiv'>('local');
  const [saveResults, setSaveResults] = useState(false);
  const [findings, setFindings] = useState<ResearchFinding[]>([]);
  const [savedFindings, setSavedFindings] = useState<ResearchFinding[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Document Intelligence state
  const [docName, setDocName] = useState('catatan.md');
  const [docText, setDocText] = useState('');
  const [docBase64, setDocBase64] = useState<string | undefined>();
  const [saveAsDoc, setSaveAsDoc] = useState(false);
  const [saveToVault, setSaveToVault] = useState(false);
  const [docAnalysis, setDocAnalysis] = useState<DocumentIntelAnalysis | null>(null);

  const loadSaved = useCallback(async () => {
    try {
      const res = await apiRequest<{ savedFindings: ResearchFinding[] }>('/api/research');
      setSavedFindings(res.savedFindings);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat arsip riset tersimpan.');
    }
  }, []);

  useEffect(() => {
    void loadSaved();
  }, [loadSaved]);

  async function runResearch(e: FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    setError(null);
    try {
      const res = await apiRequest<{ findings: ResearchFinding[] }>('/api/research/query', {
        method: 'POST',
        body: { query: query.trim(), mode, saveResults },
      });
      setFindings(res.findings);
      if (saveResults) await loadSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menjalankan pencarian riset.');
    } finally {
      setSearching(false);
    }
  }

  function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setDocName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result ?? '');
      const base64 = res.includes(',') ? res.split(',')[1] : res;
      setDocBase64(base64);
      setDocText('');
    };
    reader.readAsDataURL(file);
  }

  async function analyzeDocument() {
    setError(null);
    try {
      const res = await apiRequest<DocumentIntelAnalysis>('/api/research/documents/analyze', {
        method: 'POST',
        body: {
          fileName: docName.trim() || 'dokumen.txt',
          contentText: docBase64 ? undefined : docText,
          contentBase64: docBase64,
          saveAsDoc,
          saveToVault,
        },
      });
      setDocAnalysis(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menganalisis dokumen.');
    }
  }

  return (
    <div className="mx-auto max-w-[92rem] space-y-4">
      <header className="border-b border-[var(--border-subtle)] pb-3">
        <p className="text-xs font-mono-num font-semibold text-[var(--accent)]">RISET TERVERIFIKASI & INTELIJEN DOKUMEN</p>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Riset Sumber & Analisis Dokumen Lokal</h1>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          Ekstraksi lokal TXT/MD/CSV/JSON/DOCX (ZIP XML) dan pencarian sumber nyata (Workspace, Crossref, arXiv) dengan provenance URL lengkap.
        </p>
      </header>

      {error && <p role="alert" className="ds-note">{error}</p>}

      <div className="grid gap-4 lg:grid-cols-12">
        {/* Verifiable Research */}
        <section className="themed-card space-y-3 p-4 lg:col-span-6">
          <h2 className="flex items-center gap-2 text-base font-semibold"><Search aria-hidden="true" className="size-4 text-[var(--accent)]" /> Agen Riset Sumber Nyata</h2>
          <form onSubmit={(e) => void runResearch(e)} className="space-y-2">
            <div className="grid grid-cols-3 gap-2">
              <label className="ds-label col-span-2">Kata Kunci Riset
                <input className="ds-field" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Contoh: moderated regression impulsive buying" />
              </label>
              <label className="ds-label">Sumber
                <select className="ds-field" value={mode} onChange={(e) => setMode(e.target.value as 'local' | 'crossref' | 'arxiv')}>
                  <option value="local">Arsip Lokal</option>
                  <option value="crossref">Crossref (DOI)</option>
                  <option value="arxiv">arXiv Preprints</option>
                </select>
              </label>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex min-h-11 items-center gap-2 text-xs text-[var(--text-secondary)]">
                <input type="checkbox" checked={saveResults} onChange={(e) => setSaveResults(e.target.checked)} />
                Simpan hasil ke catatan riset
              </label>
              <Control type="submit" className="ds-control--primary" disabled={searching || !query.trim()}>
                {searching ? 'Mencari…' : 'Cari Sumber'}
              </Control>
            </div>
          </form>

          <div className="space-y-2">
            {findings.map((f) => (
              <article key={f.id} className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-xs space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--text-primary)]">{f.sourceTitle}</span>
                  <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono-num text-[var(--accent)]">
                    {f.sourceKind.toUpperCase()}
                  </span>
                </div>
                <p className="text-[var(--text-secondary)]">{f.excerpt}</p>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {f.sourceUrl ? (
                    <a href={f.sourceUrl} target="_blank" rel="noreferrer" className="truncate font-mono-num text-[var(--accent)] underline">
                      {f.sourceUrl}
                    </a>
                  ) : <span className="text-[var(--text-muted)]">Sumber lokal</span>}
                  {onAskJarvis && (
                    <Control
                      className="ds-control--outline"
                      onClick={() => onAskJarvis(`Evaluasi relevansi sumber ini: ${f.sourceTitle}`, { title: f.sourceTitle, url: f.sourceUrl, summary_raw: f.excerpt })}
                    >
                      Bahas di JARVIS
                    </Control>
                  )}
                </div>
              </article>
            ))}
          </div>

          {savedFindings.length > 0 && (
            <div className="border-t border-[var(--border-subtle)] pt-3 space-y-1.5">
              <h3 className="text-xs font-mono-num font-semibold text-[var(--text-secondary)]">CATATAN RISET TERSIMPAN ({savedFindings.length})</h3>
              {savedFindings.slice(0, 5).map((f) => (
                <div key={f.id} className="rounded bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs">
                  <p className="font-medium truncate">{f.sourceTitle}</p>
                  <p className="text-[var(--text-muted)]">{f.query} · {formatWibStamp(f.retrievedAt)}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Document Intelligence */}
        <section className="themed-card space-y-3 p-4 lg:col-span-6">
          <h2 className="flex items-center gap-2 text-base font-semibold"><FileText aria-hidden="true" className="size-4 text-[var(--accent)]" /> Analisis Dokumen (DOCX / MD / CSV / PDF Polos)</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="ds-label">Nama Berkas<input className="ds-field" value={docName} onChange={(e) => setDocName(e.target.value)} /></label>
            <label className="ds-label">Unggah Berkas Lokal<input type="file" accept=".txt,.md,.csv,.json,.docx,.pdf" className="ds-field" onChange={handleFileUpload} /></label>
          </div>
          <label className="ds-label">Atau Tempel Teks / Markdown / CSV
            <textarea
              rows={4}
              className="ds-field font-mono-num text-xs"
              value={docText}
              onChange={(e) => { setDocText(e.target.value); setDocBase64(undefined); }}
              placeholder="# Bab 4&#10;Tempel teks atau pilih berkas .docx / .md di atas..."
            />
          </label>
          <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--text-secondary)]">
            <label className="flex min-h-10 items-center gap-1.5"><input type="checkbox" checked={saveAsDoc} onChange={(e) => setSaveAsDoc(e.target.checked)} /> Simpan ke Workspace Docs</label>
            <label className="flex min-h-10 items-center gap-1.5"><input type="checkbox" checked={saveToVault} onChange={(e) => setSaveToVault(e.target.checked)} /> Simpan ke Knowledge Vault</label>
          </div>
          <Control className="ds-control--primary" disabled={!docText.trim() && !docBase64} onClick={() => void analyzeDocument()}>
            Ekstrak & Analisis Lokal
          </Control>

          {docAnalysis && (
            <div className="space-y-2 rounded-lg border border-[var(--border-accent)] bg-[var(--bg-elevated)] p-3 text-xs">
              <div className="flex flex-wrap justify-between gap-2 font-mono-num">
                <span className="font-semibold text-[var(--accent)]">{docAnalysis.fileName} ({docAnalysis.format.toUpperCase()})</span>
                <span>{docAnalysis.wordCount} kata · {docAnalysis.charCount} karakter</span>
              </div>
              {docAnalysis.warning && <p className="ds-note text-[var(--warning)]">{docAnalysis.warning}</p>}
              {docAnalysis.topKeywords.length > 0 && (
                <p className="text-[var(--text-secondary)]">
                  Kata kunci: {docAnalysis.topKeywords.map((k) => `${k.term} (${k.count})`).join(', ')}
                </p>
              )}
              <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded bg-[var(--bg-void)] p-2 font-mono-num text-[var(--text-primary)]">
                {docAnalysis.excerpt || '(Tidak ada teks terbaca)'}
              </pre>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
