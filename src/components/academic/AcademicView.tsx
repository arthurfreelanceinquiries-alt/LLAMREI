import { BookOpen, CheckCircle2, Copy, GraduationCap, Link2, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { AcademicSnapshot, ChapterStatus } from '../../../shared/domains';
import { apiRequest } from '../../lib/api-client';
import { Control } from '../ui/Control';

export function AcademicView({ onAskJarvis }: { onAskJarvis?: (prompt: string) => void }) {
  const [snap, setSnap] = useState<AcademicSnapshot | null>(null);
  const [section, setSection] = useState<'chapters' | 'sources' | 'courses'>('chapters');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Chapter form
  const [chapNum, setChapNum] = useState('4');
  const [chapTitle, setChapTitle] = useState('');
  const [chapStatus, setChapStatus] = useState<ChapterStatus>('drafting');
  const [chapWords, setChapWords] = useState('0');
  const [chapTarget, setChapTarget] = useState('3000');
  const [chapNote, setChapNote] = useState('');

  // Source / DOI form
  const [doiLookup, setDoiLookup] = useState('');
  const [authors, setAuthors] = useState('');
  const [year, setYear] = useState('');
  const [srcTitle, setSrcTitle] = useState('');
  const [journal, setJournal] = useState('');
  const [srcDoi, setSrcDoi] = useState('');

  // Course & Assignment forms
  const [crsCode, setCrsCode] = useState('');
  const [crsName, setCrsName] = useState('');
  const [crsCredits, setCrsCredits] = useState('3');
  const [asgCourseId, setAsgCourseId] = useState('');
  const [asgTitle, setAsgTitle] = useState('');
  const [asgWeight, setAsgWeight] = useState('30');
  const [asgScore, setAsgScore] = useState('');

  const load = useCallback(async () => {
    try {
      const next = await apiRequest<AcademicSnapshot>('/api/academic');
      setSnap(next);
      if (!asgCourseId && next.courses[0]) setAsgCourseId(next.courses[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data Academic OS.');
    }
  }, [asgCourseId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveChapter(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest('/api/academic/chapters', {
        method: 'POST',
        body: {
          chapterNumber: Number(chapNum),
          title: chapTitle.trim(),
          status: chapStatus,
          wordCount: Number(chapWords) || 0,
          targetWords: Number(chapTarget) || 0,
          revisionNote: chapNote.trim(),
        },
      });
      setChapTitle('');
      setChapNote('');
      setNotice('Bab skripsi tersimpan.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan bab.');
    }
  }

  async function lookupDoi() {
    if (!doiLookup.trim()) return;
    setError(null);
    setNotice(null);
    try {
      const src = await apiRequest<{ title: string }>('/api/academic/sources/lookup-doi', {
        method: 'POST',
        body: { doi: doiLookup.trim() },
      });
      setDoiLookup('');
      setNotice(`Referensi terverifikasi via Crossref: ${src.title}`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memverifikasi DOI.');
    }
  }

  async function saveManualSource(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest('/api/academic/sources', {
        method: 'POST',
        body: {
          authors: authors.trim(),
          year: year.trim() ? Number(year) : null,
          title: srcTitle.trim(),
          journal: journal.trim(),
          doi: srcDoi.trim(),
        },
      });
      setAuthors('');
      setYear('');
      setSrcTitle('');
      setJournal('');
      setSrcDoi('');
      setNotice('Referensi manual disimpan.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan referensi.');
    }
  }

  return (
    <div className="mx-auto max-w-[92rem] space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
        <div>
          <p className="text-xs font-mono-num font-semibold text-[var(--accent)]">ACADEMIC OS · SKRIPSI, SITASI APA 7TH & MATA KULIAH</p>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Workspace Akademik & Riset</h1>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Progres kata, sitasi APA 7th, dan IP/nilai dihitung hanya dari entri nyata atau metadata DOI Crossref terverifikasi.
          </p>
        </div>
        {onAskJarvis && snap && (
          <Control
            className="ds-control--outline"
            onClick={() => onAskJarvis(`Tinjau progres bab skripsi saya saat ini (${snap.totalWords}/${snap.totalTargetWords} kata, ${snap.sources.length} sumber referensi tersimpan).`)}
          >
            <GraduationCap aria-hidden="true" /> Diskusi di JARVIS
          </Control>
        )}
      </header>

      {error && <p role="alert" className="ds-note">{error}</p>}
      {notice && <p role="status" className="ds-note text-[var(--success)]">{notice}</p>}

      {snap && (
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="themed-card p-3">
            <p className="text-xs text-[var(--text-secondary)]">Total Kata Bab</p>
            <p className="font-mono-num text-lg font-bold text-[var(--accent)]">{snap.totalWords.toLocaleString('id-ID')}</p>
          </div>
          <div className="themed-card p-3">
            <p className="text-xs text-[var(--text-secondary)]">Progres Target</p>
            <p className="font-mono-num text-lg font-bold">{snap.chapterProgressPercent !== null ? `${snap.chapterProgressPercent}%` : 'Belum ada target'}</p>
          </div>
          <div className="themed-card p-3">
            <p className="text-xs text-[var(--text-secondary)]">Referensi Tersimpan</p>
            <p className="font-mono-num text-lg font-bold">{snap.sources.length}</p>
          </div>
          <div className="themed-card p-3">
            <p className="text-xs text-[var(--text-secondary)]">Mata Kuliah</p>
            <p className="font-mono-num text-lg font-bold">{snap.courses.length}</p>
          </div>
        </section>
      )}

      <div role="group" aria-label="Bagian Academic OS" className="inline-flex flex-wrap gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-1">
        <Control className="ds-segment" aria-pressed={section === 'chapters'} onClick={() => setSection('chapters')}>Bab & Revisi</Control>
        <Control className="ds-segment" aria-pressed={section === 'sources'} onClick={() => setSection('sources')}>Literatur & APA 7th</Control>
        <Control className="ds-segment" aria-pressed={section === 'courses'} onClick={() => setSection('courses')}>Mata Kuliah & Nilai</Control>
      </div>

      {section === 'chapters' && (
        <div className="grid gap-4 lg:grid-cols-12">
          <form onSubmit={(e) => void saveChapter(e)} className="themed-card space-y-3 p-4 lg:col-span-5">
            <h2 className="text-base font-semibold">Tambah / Perbarui Bab</h2>
            <div className="grid grid-cols-2 gap-2">
              <label className="ds-label">Bab ke-<input className="ds-field font-mono-num" type="number" min="1" max="30" value={chapNum} onChange={(e) => setChapNum(e.target.value)} /></label>
              <label className="ds-label">Status
                <select className="ds-field" value={chapStatus} onChange={(e) => setChapStatus(e.target.value as ChapterStatus)}>
                  <option value="outline">Outline</option>
                  <option value="drafting">Drafting</option>
                  <option value="revision">Revisi</option>
                  <option value="advisor_review">Review Pembimbing</option>
                  <option value="approved">Disetujui</option>
                </select>
              </label>
              <label className="ds-label col-span-2">Judul Bab<input className="ds-field" value={chapTitle} onChange={(e) => setChapTitle(e.target.value)} placeholder="Contoh: Hasil & Pembahasan" /></label>
              <label className="ds-label">Jumlah Kata<input className="ds-field font-mono-num" type="number" min="0" value={chapWords} onChange={(e) => setChapWords(e.target.value)} /></label>
              <label className="ds-label">Target Kata<input className="ds-field font-mono-num" type="number" min="0" value={chapTarget} onChange={(e) => setChapTarget(e.target.value)} /></label>
              <label className="ds-label col-span-2">Catatan Revisi<textarea rows={2} className="ds-field" value={chapNote} onChange={(e) => setChapNote(e.target.value)} placeholder="Catatan bimbingan..." /></label>
            </div>
            <Control type="submit" className="ds-control--primary" disabled={!chapTitle.trim()}>Simpan Bab</Control>
          </form>

          <section className="space-y-2 lg:col-span-7">
            {(snap?.chapters ?? []).length === 0 ? (
              <div className="themed-card p-4 text-sm text-[var(--text-secondary)]">Belum ada bab tercatat.</div>
            ) : (snap?.chapters ?? []).map((ch) => {
              const pct = ch.targetWords > 0 ? Math.min(100, Math.round((ch.wordCount / ch.targetWords) * 100)) : null;
              return (
                <article key={ch.id} className="themed-card space-y-2 p-4 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-semibold">Bab {ch.chapterNumber}: {ch.title}</h3>
                    <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--accent)]">{ch.status.toUpperCase()}</span>
                  </div>
                  <p className="font-mono-num text-xs text-[var(--text-secondary)]">
                    {ch.wordCount.toLocaleString('id-ID')} / {ch.targetWords.toLocaleString('id-ID')} kata {pct !== null ? `(${pct}%)` : ''}
                  </p>
                  {pct !== null && (
                    <div className="h-2 overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                      <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${pct}%` }} />
                    </div>
                  )}
                  {ch.revisionNote && <p className="text-xs text-[var(--text-secondary)]">{ch.revisionNote}</p>}
                </article>
              );
            })}
          </section>
        </div>
      )}

      {section === 'sources' && (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="themed-card space-y-3 p-4">
              <h2 className="text-base font-semibold">Verifikasi DOI via Crossref (Opt-in)</h2>
              <p className="text-xs text-[var(--text-secondary)]">Mengambil metadata asli dari Crossref API. Tidak mengarang sitasi saat offline.</p>
              <div className="flex flex-wrap gap-2">
                <input
                  aria-label="DOI artikel ilmiah"
                  className="ds-field flex-1 font-mono-num"
                  placeholder="10.1037/apl0000456"
                  value={doiLookup}
                  onChange={(e) => setDoiLookup(e.target.value)}
                />
                <Control className="ds-control--primary" disabled={!doiLookup.trim()} onClick={() => void lookupDoi()}>
                  <Link2 aria-hidden="true" /> Verifikasi DOI
                </Control>
              </div>
            </section>

            <form onSubmit={(e) => void saveManualSource(e)} className="themed-card space-y-2 p-4">
              <h2 className="text-base font-semibold">Tambah Referensi Manual (APA 7th)</h2>
              <div className="grid grid-cols-2 gap-2">
                <label className="ds-label col-span-2">Penulis (pisahkan `;`)<input className="ds-field" value={authors} onChange={(e) => setAuthors(e.target.value)} placeholder="Hayes, A. F." /></label>
                <label className="ds-label">Tahun<input className="ds-field font-mono-num" type="number" value={year} onChange={(e) => setYear(e.target.value)} placeholder="2022" /></label>
                <label className="ds-label">DOI (opsional)<input className="ds-field font-mono-num" value={srcDoi} onChange={(e) => setSrcDoi(e.target.value)} placeholder="10.1000/xyz" /></label>
                <label className="ds-label col-span-2">Judul Karya<input className="ds-field" value={srcTitle} onChange={(e) => setSrcTitle(e.target.value)} /></label>
                <label className="ds-label col-span-2">Jurnal / Penerbit<input className="ds-field" value={journal} onChange={(e) => setJournal(e.target.value)} /></label>
              </div>
              <Control type="submit" className="ds-control--outline" disabled={!authors.trim() || !srcTitle.trim()}>Simpan Referensi</Control>
            </form>
          </div>

          <section className="space-y-2">
            {(snap?.sources ?? []).map((src) => (
              <article key={src.id} className="themed-card space-y-1.5 p-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <BookOpen aria-hidden="true" className="size-4 text-[var(--accent)]" />
                    <span className="font-mono-num text-xs font-semibold">{src.apa7InText}</span>
                    {src.verificationStatus === 'crossref_verified' && (
                      <span className="inline-flex items-center gap-1 rounded bg-[var(--accent-soft)] px-2 py-0.5 text-xs text-[var(--success)]">
                        <CheckCircle2 aria-hidden="true" className="size-3" /> Crossref Terverifikasi
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <Control
                      aria-label={`Salin sitasi ${src.title}`}
                      onClick={() => {
                        void navigator.clipboard?.writeText(src.apa7Citation);
                        setNotice('Sitasi APA 7th disalin ke clipboard.');
                      }}
                    >
                      <Copy aria-hidden="true" />
                    </Control>
                    <Control
                      aria-label={`Hapus referensi ${src.title}`}
                      onClick={async () => {
                        setError(null);
                        try {
                          await apiRequest(`/api/academic/sources/${src.id}`, { method: 'DELETE' });
                          await load();
                        } catch (err) {
                          setError((err as Error).message);
                        }
                      }}
                    >
                      <Trash2 aria-hidden="true" />
                    </Control>
                  </div>
                </div>
                <p className="text-xs leading-relaxed text-[var(--text-primary)]">{src.apa7Citation}</p>
              </article>
            ))}
          </section>
        </div>
      )}

      {section === 'courses' && (
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-5">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setError(null);
                try {
                  await apiRequest('/api/academic/courses', {
                    method: 'POST',
                    body: {
                      code: crsCode.trim(),
                      name: crsName.trim(),
                      credits: String(crsCredits).trim() === '' ? 3 : Number(crsCredits),
                    },
                  });
                  setCrsCode('');
                  setCrsName('');
                  await load();
                } catch (err) {
                  setError((err as Error).message);
                }
              }}
              className="themed-card space-y-2 p-4"
            >
              <h2 className="text-base font-semibold">Tambah Mata Kuliah</h2>
              <div className="grid grid-cols-3 gap-2">
                <label className="ds-label">Kode<input className="ds-field font-mono-num" value={crsCode} onChange={(e) => setCrsCode(e.target.value)} placeholder="MGT401" /></label>
                <label className="ds-label col-span-2">Nama Mata Kuliah<input className="ds-field" value={crsName} onChange={(e) => setCrsName(e.target.value)} /></label>
                <label className="ds-label">SKS<input className="ds-field font-mono-num" type="number" min="0" max="12" value={crsCredits} onChange={(e) => setCrsCredits(e.target.value)} /></label>
              </div>
              <Control type="submit" className="ds-control--primary" disabled={!crsCode.trim() || !crsName.trim()}>Tambah Kuliah</Control>
            </form>

            {(snap?.courses.length ?? 0) > 0 && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setError(null);
                  try {
                    await apiRequest('/api/academic/assignments', {
                      method: 'POST',
                      body: {
                        courseId: asgCourseId || snap?.courses[0]?.id,
                        title: asgTitle.trim(),
                        weightPercent: Number(asgWeight) || 0,
                        score: asgScore.trim() ? Number(asgScore) : null,
                      },
                    });
                    setAsgTitle('');
                    setAsgScore('');
                    await load();
                  } catch (err) {
                    setError((err as Error).message);
                  }
                }}
                className="themed-card space-y-2 p-4"
              >
                <h2 className="text-base font-semibold">Tambah Tugas / Komponen Nilai</h2>
                <label className="ds-label">Mata Kuliah
                  <select className="ds-field" value={asgCourseId} onChange={(e) => setAsgCourseId(e.target.value)}>
                    {(snap?.courses ?? []).map((c) => <option key={c.id} value={c.id}>{c.code} — {c.name}</option>)}
                  </select>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="ds-label col-span-2">Judul Tugas/Ujian<input className="ds-field" value={asgTitle} onChange={(e) => setAsgTitle(e.target.value)} /></label>
                  <label className="ds-label">Bobot (%)<input className="ds-field font-mono-num" type="number" min="0" max="100" value={asgWeight} onChange={(e) => setAsgWeight(e.target.value)} /></label>
                  <label className="ds-label">Nilai (0–100, kosong jika belum)<input className="ds-field font-mono-num" type="number" min="0" max="100" step="0.1" value={asgScore} onChange={(e) => setAsgScore(e.target.value)} /></label>
                </div>
                <Control type="submit" className="ds-control--outline" disabled={!asgTitle.trim()}>Simpan Komponen</Control>
              </form>
            )}
          </div>

          <section className="space-y-3 lg:col-span-7">
            {(snap?.courses ?? []).map((c) => (
              <article key={c.id} className="themed-card space-y-2 p-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold">{c.code} · {c.name} ({c.credits} SKS)</h3>
                  <span className="font-mono-num text-xs font-semibold text-[var(--accent)]">
                    {c.weightedScorePercent !== null ? `Rata-rata berbobot: ${c.weightedScorePercent}% (${c.gradedWeightPercent}% bobot dinilai)` : 'Belum ada nilai'}
                  </span>
                </div>
                {c.assignments.length > 0 && (
                  <ul className="space-y-1 text-xs">
                    {c.assignments.map((a) => (
                      <li key={a.id} className="flex justify-between rounded bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono-num">
                        <span>{a.title} ({a.weightPercent}%)</span>
                        <span>{a.score !== null ? `${a.score}/${a.maxScore}` : a.status.toUpperCase()}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            ))}
          </section>
        </div>
      )}
    </div>
  );
}
