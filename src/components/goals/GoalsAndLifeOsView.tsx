import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { LifeOsExtrasSnapshot } from '../../../shared/domains';
import { apiRequest } from '../../lib/api-client';
import { usePendingAction } from '../../lib/use-pending-action';
import { Control } from '../ui/Control';
import type { MacroGoal } from '../../types/llamrei';

interface AutoProposal {
  taskId: string;
  title: string;
  priority: string;
  blockStart: string;
  blockEnd: string;
  reason: string;
}

interface Props {
  goals: MacroGoal[];
  bottlenecks: {
    postponedTasks: Array<{ id: string; title: string; postponed_count: number; status: string; priority: string }>;
    spaceTimeBreakdown: Array<{ space_name: string; color: string; total_minutes: number; task_count: number; done_count: number }>;
    summaryAdvice: string;
  };
  onCreateGoal: (input: { title: string; category: MacroGoal['category']; targetMetricLabel?: string }) => Promise<void>;
  onComputeAutoSchedule: (apply: boolean, expected?: AutoProposal[]) => Promise<{
    proposals: AutoProposal[];
    blockedWindows: Array<{ label: string }>;
  }>;
}

export function GoalsAndLifeOsView({ goals, bottlenecks, onCreateGoal, onComputeAutoSchedule }: Props) {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<MacroGoal['category']>('academic');
  const [metric, setMetric] = useState('');
  const [proposals, setProposals] = useState<AutoProposal[] | null>(null);
  const [blockedNotes, setBlockedNotes] = useState<string[]>([]);
  const [appliedNote, setAppliedNote] = useState<string | null>(null);

  const [extras, setExtras] = useState<LifeOsExtrasSnapshot | null>(null);
  const [reviewPeriod, setReviewPeriod] = useState<'daily' | 'weekly' | 'quarterly'>('weekly');
  const [highlights, setHighlights] = useState('');
  const [blockers, setBlockers] = useState('');
  const [nextFocus, setNextFocus] = useState('');

  const [metricName, setMetricName] = useState('');
  const [metricUnit, setMetricUnit] = useState('');
  const [metricTarget, setMetricTarget] = useState('');
  const [logValues, setLogValues] = useState<Record<string, string>>({});
  const [extrasError, setExtrasError] = useState<string | null>(null);

  const schedule = usePendingAction();

  const loadExtras = useCallback(async () => {
    try {
      const next = await apiRequest<LifeOsExtrasSnapshot>('/api/lifeos/extras');
      setExtras(next);
    } catch (err) {
      setExtrasError(err instanceof Error ? err.message : 'Gagal memuat refleksi & metrik kustom.');
    }
  }, []);

  useEffect(() => {
    void loadExtras();
  }, [loadExtras]);

  const previewAutoSchedule = () => schedule.run('preview', async () => {
    const res = await onComputeAutoSchedule(false);
    setProposals(res.proposals);
    setBlockedNotes(res.blockedWindows.map((window) => window.label));
    setAppliedNote(null);
  }, 'Pratinjau jadwal belum tersedia. Coba lagi.');

  const applyAutoSchedule = () => schedule.run('apply', async () => {
    if (!proposals?.length) return;
    const res = await onComputeAutoSchedule(true, proposals);
    setProposals(res.proposals);
    setAppliedNote(`${res.proposals.length} blok tugas diterapkan ke kalender.`);
  }, 'Jadwal belum diterapkan. Periksa koneksi dan buat pratinjau baru.');

  async function submitReview(e: FormEvent) {
    e.preventDefault();
    if (!highlights.trim()) return;
    setExtrasError(null);
    try {
      await apiRequest('/api/lifeos/reviews', {
        method: 'POST',
        body: { period: reviewPeriod, highlights: highlights.trim(), blockers: blockers.trim(), nextFocus: nextFocus.trim() },
      });
      setHighlights('');
      setBlockers('');
      setNextFocus('');
      await loadExtras();
    } catch (err) {
      setExtrasError((err as Error).message);
    }
  }

  async function submitCustomMetric(e: FormEvent) {
    e.preventDefault();
    if (!metricName.trim()) return;
    setExtrasError(null);
    try {
      await apiRequest('/api/lifeos/metrics', {
        method: 'POST',
        body: { name: metricName.trim(), unit: metricUnit.trim(), targetValue: metricTarget ? Number(metricTarget) : null },
      });
      setMetricName('');
      setMetricUnit('');
      setMetricTarget('');
      await loadExtras();
    } catch (err) {
      setExtrasError((err as Error).message);
    }
  }

  return (
    <div className="mx-auto max-w-[92rem] space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
        <div>
          <p className="text-xs font-mono-num font-semibold text-[var(--accent)]">LIFE OS PRIME · TARGET & REFLEKSI NYATA</p>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Arsitektur Tujuan & Evaluasi Performa</h1>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Berdasarkan data check-in, kebiasaan, tugas, dan metrik pilihan Anda sendiri — tanpa skor penilaian diri sintetis.
          </p>
        </div>
        <Control className="ds-control--primary" disabled={!!schedule.pending} onClick={() => void previewAutoSchedule()}>
          {schedule.pending === 'preview' ? 'Memuat…' : 'Pratinjau jadwal hari ini'}
        </Control>
      </header>

      {schedule.error && <p role="alert" className="ds-note">{schedule.error}</p>}
      {extrasError && <p role="alert" className="ds-note">{extrasError}</p>}
      {proposals && (
        <div className="themed-card space-y-2 border-[var(--border-accent)] p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono-num text-xs font-bold text-[var(--accent)]">
              USULAN BLOK DEEP WORK HARI INI ({proposals.length} TUGAS)
            </span>
            <Control className="ds-control--outline" disabled={!!schedule.pending || !proposals.length || !!appliedNote} onClick={() => void applyAutoSchedule()}>
              {schedule.pending === 'apply' ? 'Menyimpan…' : 'Terapkan ke kalender'}
            </Control>
          </div>
          {!proposals.length && <p className="text-sm text-[var(--text-secondary)]">Belum ada blok yang tersedia hari ini.</p>}
          {blockedNotes.length > 0 && (
            <p className="text-xs text-[var(--text-secondary)]">Otomatis menghindari: {blockedNotes.join(' · ')}</p>
          )}
          <div className="space-y-1.5">
            {proposals.map((p) => (
              <div key={p.taskId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--bg-elevated)] px-3 py-2 text-xs">
                <div>
                  <span className="font-semibold text-[var(--text-primary)]">{p.title}</span>{' '}
                  <span className="text-[var(--text-secondary)]">({p.reason})</span>
                </div>
                <span className="font-mono-num font-semibold text-[var(--accent)]">
                  {new Date(p.blockStart).toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' })}–
                  {new Date(p.blockEnd).toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' })} WIB
                </span>
              </div>
            ))}
          </div>
          {appliedNote && <p className="font-mono-num text-xs font-semibold text-[var(--success)]">{appliedNote}</p>}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {/* Macro Goals */}
        <section className="themed-card space-y-3 p-4">
          <h2 className="text-base font-semibold">Macro Goals ({goals.length})</h2>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!title.trim()) return;
              setExtrasError(null);
              try {
                await onCreateGoal({ title: title.trim(), category, targetMetricLabel: metric.trim() || undefined });
                setTitle('');
                setMetric('');
              } catch (err) {
                setExtrasError((err as Error).message);
              }
            }}
            className="grid grid-cols-2 gap-2 rounded-lg bg-[var(--bg-elevated)] p-3"
          >
            <label className="ds-label col-span-2">Judul Goal
              <input className="ds-field" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Judul Macro Goal..." />
            </label>
            <label className="ds-label">Kategori
              <select className="ds-field" value={category} onChange={(e) => setCategory(e.target.value as MacroGoal['category'])}>
                <option value="academic">Academic / Skripsi</option>
                <option value="trading">Trading</option>
                <option value="organization">Organization</option>
                <option value="financial">Financial</option>
                <option value="personal">Personal</option>
              </select>
            </label>
            <label className="ds-label">Target Metrik
              <input className="ds-field" value={metric} onChange={(e) => setMetric(e.target.value)} placeholder="Target metrik..." />
            </label>
            <Control type="submit" className="ds-control--primary col-span-2">Tambah Macro Goal</Control>
          </form>

          <div className="space-y-2">
            {goals.map((g) => (
              <div key={g.id} className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--text-primary)]">{g.title}</span>
                  <span className="font-mono-num font-semibold text-[var(--accent)]">{g.progress_percent}%</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-[var(--bg-void)]">
                  <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${g.progress_percent}%` }} />
                </div>
                <div className="flex justify-between font-mono-num text-xs text-[var(--text-secondary)]">
                  <span>{g.category.toUpperCase()}</span>
                  <span>{g.target_metric_label ?? ''}</span>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Weekly Bottleneck */}
        <section className="themed-card space-y-3 p-4">
          <h2 className="text-base font-semibold">Detektor Bottleneck & Waktu Mingguan</h2>
          <div className="ds-note border-[var(--border-accent)] text-sm text-[var(--text-primary)]">{bottlenecks.summaryAdvice}</div>

          <div className="space-y-1.5">
            <h3 className="text-xs font-mono-num font-semibold text-[var(--text-secondary)]">DISTRIBUSI WAKTU PER SPACE</h3>
            {bottlenecks.spaceTimeBreakdown.map((s) => (
              <div key={s.space_name} className="flex items-center justify-between rounded-lg bg-[var(--bg-elevated)] px-3 py-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className="size-2.5 rounded-sm" style={{ background: s.color }} aria-hidden="true" />
                  <span className="font-medium">{s.space_name}</span>
                </div>
                <span className="font-mono-num text-[var(--text-secondary)]">
                  {Math.round(s.total_minutes)}m · {s.done_count}/{s.task_count} selesai
                </span>
              </div>
            ))}
          </div>

          <div className="space-y-1.5">
            <h3 className="text-xs font-mono-num font-semibold text-[var(--text-secondary)]">TUGAS SERING TERTUNDA</h3>
            {bottlenecks.postponedTasks.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)]">Belum ada tugas yang digeser tenggatnya.</p>
            ) : (
              bottlenecks.postponedTasks.map((t) => (
                <div key={t.id} className="flex items-center justify-between rounded-lg bg-[var(--bg-elevated)] px-3 py-2 text-xs">
                  <span className="truncate">{t.title}</span>
                  <span className="ml-2 shrink-0 font-mono-num font-semibold text-[var(--danger)]">Ditunda {t.postponed_count}×</span>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Phase 09: Periodic Reviews & User-Defined Custom Metrics */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <section className="themed-card space-y-3 p-4">
          <h2 className="text-base font-semibold">Refleksi Harian / Mingguan / Kuartalan</h2>
          <form onSubmit={(e) => void submitReview(e)} className="space-y-2 rounded-lg bg-[var(--bg-elevated)] p-3">
            <label className="ds-label">Periode
              <select className="ds-field" value={reviewPeriod} onChange={(e) => setReviewPeriod(e.target.value as 'daily' | 'weekly' | 'quarterly')}>
                <option value="daily">Harian (Daily)</option>
                <option value="weekly">Mingguan (Weekly)</option>
                <option value="quarterly">Kuartalan (Quarterly)</option>
              </select>
            </label>
            <label className="ds-label">Capaian Utama<input className="ds-field" value={highlights} onChange={(e) => setHighlights(e.target.value)} placeholder="Apa yang selesai dengan baik?" /></label>
            <label className="ds-label">Hambatan<input className="ds-field" value={blockers} onChange={(e) => setBlockers(e.target.value)} placeholder="Kendala utama..." /></label>
            <label className="ds-label">Fokus Berikutnya<input className="ds-field" value={nextFocus} onChange={(e) => setNextFocus(e.target.value)} placeholder="Langkah prioritas selanjutnya..." /></label>
            <Control type="submit" className="ds-control--primary" disabled={!highlights.trim()}>Simpan Review</Control>
          </form>

          <div className="space-y-2">
            {(extras?.reviews ?? []).map((rev) => (
              <article key={rev.id} className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-xs space-y-1">
                <div className="flex justify-between font-mono-num text-[var(--text-secondary)]">
                  <span className="font-semibold uppercase text-[var(--accent)]">{rev.period}</span>
                  <span>{rev.dateWib}</span>
                </div>
                <p className="font-medium text-[var(--text-primary)]">{rev.highlights}</p>
                {rev.blockers && <p className="text-[var(--text-secondary)]">Hambatan: {rev.blockers}</p>}
                {rev.nextFocus && <p className="text-[var(--text-secondary)]">Fokus: {rev.nextFocus}</p>}
              </article>
            ))}
          </div>
        </section>

        <section className="themed-card space-y-3 p-4">
          <h2 className="text-base font-semibold">Metrik Pribadi Kustom & Riwayat Tidur/Energi</h2>
          <form onSubmit={(e) => void submitCustomMetric(e)} className="grid grid-cols-3 gap-2 rounded-lg bg-[var(--bg-elevated)] p-3">
            <label className="ds-label col-span-2">Nama Metrik<input className="ds-field" value={metricName} onChange={(e) => setMetricName(e.target.value)} placeholder="Halaman skripsi / Olahraga" /></label>
            <label className="ds-label">Satuan<input className="ds-field" value={metricUnit} onChange={(e) => setMetricUnit(e.target.value)} placeholder="hlm / menit" /></label>
            <label className="ds-label col-span-2">Target (Opsional)<input className="ds-field font-mono-num" type="number" step="any" value={metricTarget} onChange={(e) => setMetricTarget(e.target.value)} /></label>
            <Control type="submit" className="ds-control--primary self-end" disabled={!metricName.trim()}>Buat Metrik</Control>
          </form>

          <div className="space-y-2">
            {(extras?.customMetrics ?? []).map((m) => (
              <div key={m.id} className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--text-primary)]">{m.name} {m.unit ? `(${m.unit})` : ''}</span>
                  {m.targetValue != null && <span className="font-mono-num text-[var(--text-secondary)]">Target: {m.targetValue}</span>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    aria-label={`Catat nilai ${m.name}`}
                    type="number"
                    step="any"
                    className="ds-field flex-1 font-mono-num"
                    placeholder="Nilai hari ini"
                    value={logValues[m.id] ?? ''}
                    onChange={(e) => setLogValues((cur) => ({ ...cur, [m.id]: e.target.value }))}
                  />
                  <Control
                    className="ds-control--outline"
                    disabled={!logValues[m.id]?.trim()}
                    onClick={async () => {
                      setExtrasError(null);
                      try {
                        await apiRequest(`/api/lifeos/metrics/${m.id}/logs`, { method: 'POST', body: { value: Number(logValues[m.id]) } });
                        setLogValues((cur) => ({ ...cur, [m.id]: '' }));
                        await loadExtras();
                      } catch (err) {
                        setExtrasError((err as Error).message);
                      }
                    }}
                  >
                    Catat
                  </Control>
                </div>
                {m.logs.length > 0 && (
                  <p className="font-mono-num text-[var(--text-secondary)]">
                    Terbaru: {m.logs.slice(0, 4).map((l) => `${l.dateWib}: ${l.value}`).join(' · ')}
                  </p>
                )}
              </div>
            ))}
          </div>

          {extras && extras.recentCheckIns.length > 0 && (
            <div className="overflow-x-auto pt-2">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                    <th className="py-1.5 pr-3">Tanggal WIB</th>
                    <th className="py-1.5 pr-3">Tidur</th>
                    <th className="py-1.5 pr-3">Energi</th>
                    <th className="py-1.5">Risiko Tilt</th>
                  </tr>
                </thead>
                <tbody>
                  {extras.recentCheckIns.slice(0, 7).map((c) => (
                    <tr key={c.dateWib} className="border-b border-[var(--border-subtle)] font-mono-num">
                      <td className="py-1.5 pr-3">{c.dateWib}</td>
                      <td className="py-1.5 pr-3">{c.sleepHours}j</td>
                      <td className="py-1.5 pr-3">{c.energyLevel}/5</td>
                      <td className="py-1.5 uppercase">{c.tiltRiskLevel}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
