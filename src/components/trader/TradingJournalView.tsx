import { Calculator, Download, FileSpreadsheet, ShieldAlert, Table2, Trash2, TrendingUp } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { calculatePositionRisk } from '../../../shared/trading-calc';
import { apiRequest } from '../../lib/api-client';
import { Control } from '../ui/Control';
import type { DailyCheckInItem, TradingJournalEntryItem, TradingJournalState } from '../../types/llamrei';

interface Props {
  journal: TradingJournalState;
  todayCheckIn?: DailyCheckInItem | null;
  onCreateEntry: (input: {
    symbol: string;
    direction: TradingJournalEntryItem['direction'];
    session: TradingJournalEntryItem['session'];
    entryPrice: number;
    exitPrice?: number | null;
    stopLoss?: number | null;
    takeProfit?: number | null;
    rMultiple: number;
    pnlUsd: number;
    outcome: TradingJournalEntryItem['outcome'];
    emotion: TradingJournalEntryItem['emotion'];
    setupReason: string;
    evaluationNote: string;
    riskUsd?: number | null;
    setupName?: string;
    screenshotNote?: string;
    checklistPassed?: boolean;
  }) => Promise<void>;
  onDeleteEntry: (id: string) => Promise<void>;
  onRefreshJournal?: () => Promise<void>;
  onAskLlamreiPattern: (summary: string) => void;
}

export function TradingJournalView({
  journal,
  todayCheckIn,
  onCreateEntry,
  onDeleteEntry,
  onRefreshJournal,
  onAskLlamreiPattern,
}: Props) {
  const [symbol, setSymbol] = useState('XAUUSD');
  const [direction, setDirection] = useState<TradingJournalEntryItem['direction']>('buy');
  const [session, setSession] = useState<TradingJournalEntryItem['session']>('london');
  const [entryPrice, setEntryPrice] = useState('2640');
  const [exitPrice, setExitPrice] = useState('2652');
  const [rMultiple, setRMultiple] = useState('1.5');
  const [pnlUsd, setPnlUsd] = useState('150');
  const [outcome, setOutcome] = useState<TradingJournalEntryItem['outcome']>('win');
  const [emotion, setEmotion] = useState<TradingJournalEntryItem['emotion']>('focused');
  const [setupName, setSetupName] = useState('');
  const [setupReason, setSetupReason] = useState('');
  const [evaluationNote, setEvaluationNote] = useState('');
  const [screenshotNote, setScreenshotNote] = useState('');
  const [checklistPassed, setChecklistPassed] = useState(false);

  // Position risk calculator state
  const [calcBalance, setCalcBalance] = useState('1000');
  const [calcRiskPct, setCalcRiskPct] = useState('1');
  const [calcEntry, setCalcEntry] = useState('2640');
  const [calcStop, setCalcStop] = useState('2635');
  const [calcContract, setCalcContract] = useState('100');

  // Equity chart table view toggle & CSV import
  const [showEquityTable, setShowEquityTable] = useState(false);
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [csvNotice, setCsvNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const riskResult = calculatePositionRisk({
    accountBalance: Number(calcBalance),
    riskPercent: Number(calcRiskPct),
    entryPrice: Number(calcEntry),
    stopLossPrice: Number(calcStop),
    contractSize: Number(calcContract),
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      await onCreateEntry({
        symbol,
        direction,
        session,
        entryPrice: Number(entryPrice) || 0,
        exitPrice: exitPrice ? Number(exitPrice) : null,
        rMultiple: Number(rMultiple) || 0,
        pnlUsd: Number(pnlUsd) || 0,
        outcome,
        emotion,
        setupName,
        setupReason,
        evaluationNote,
        screenshotNote,
        checklistPassed,
        riskUsd: riskResult?.riskAmount ?? null,
      });
      setSetupName('');
      setSetupReason('');
      setEvaluationNote('');
      setScreenshotNote('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan entri jurnal');
    }
  };

  const importCsv = async () => {
    setErrorMsg(null);
    setCsvNotice(null);
    try {
      const res = await apiRequest<{ importedCount: number; skippedCount: number }>('/api/journal/import-csv', {
        method: 'POST',
        body: { csvText },
      });
      setCsvNotice(`${res.importedCount} baris trade diimpor (${res.skippedCount} dilewati).`);
      setCsvText('');
      await onRefreshJournal?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengimpor CSV trading.');
    }
  };

  const { stats, entries } = journal;
  const equityCurve = stats.equityCurve ?? [];
  const lastClosed = entries.find((e) => e.outcome !== 'open');
  const cooldownRecommended =
    todayCheckIn?.tilt_risk_level === 'high' ||
    (lastClosed?.outcome === 'loss' && (lastClosed.emotion === 'fomo' || lastClosed.emotion === 'revenge' || lastClosed.emotion === 'tilted'));

  // Build SVG polyline points for Equity Curve
  const svgPoints = (() => {
    if (equityCurve.length === 0) return '';
    const values = [0, ...equityCurve.map((p) => p.cumulativePnlUsd)];
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;
    return values
      .map((val, idx) => {
        const x = Math.round((idx / Math.max(1, values.length - 1)) * 580 + 10);
        const y = Math.round(130 - ((val - min) / span) * 110);
        return `${x},${y}`;
      })
      .join(' ');
  })();

  return (
    <div className="mx-auto max-w-[92rem] space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
        <div>
          <p className="text-xs font-mono-num font-semibold text-[var(--accent)]">TRADING PRO · ANALITIK & DISIPLIN MANUAL</p>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Jurnal Trading Pro & Evaluasi Emosi</h1>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Hanya pencatatan manual & perhitungan matematis historis. Tidak ada eksekusi order otomatis.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/api/journal/export/csv"
            download="llamrei-trading-journal.csv"
            className="ds-control ds-control--outline"
          >
            <Download aria-hidden="true" /> Ekspor CSV
          </a>
          <Control className="ds-control--outline" onClick={() => setCsvOpen((v) => !v)}>
            <FileSpreadsheet aria-hidden="true" /> Impor CSV
          </Control>
          <Control
            className="ds-control--primary"
            onClick={() =>
              onAskLlamreiPattern(
                `Evaluasi pola jurnal trading saya (${stats.closedTrades} trade tertutup, Win Rate ${stats.winRatePercent}%, Expectancy ${stats.expectancyR ?? '-'}R, Total R ${stats.totalR}, Tilt Loss ${stats.tiltLossCount}). Beri aturan perbaikan disiplin spesifik.`,
              )
            }
          >
            <TrendingUp aria-hidden="true" /> Analisis Pola oleh JARVIS
          </Control>
        </div>
      </header>

      {cooldownRecommended && (
        <div role="status" className="ds-note flex items-start gap-2 border-[var(--border-accent)]">
          <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[var(--warning)]" />
          <div>
            <p className="font-semibold text-[var(--warning)]">Peringatan Cooldown & Tilt Guard</p>
            <p className="text-xs text-[var(--text-secondary)]">
              Check-in hari ini berisiko tinggi atau trade terakhir rugi dalam kondisi emosional. Ambil jeda minimal 15 menit sebelum evaluasi setup berikutnya.
            </p>
          </div>
        </div>
      )}

      {errorMsg && <p role="alert" className="ds-note">{errorMsg}</p>}
      {csvNotice && <p role="status" className="ds-note text-[var(--success)]">{csvNotice}</p>}

      {csvOpen && (
        <section className="themed-card space-y-2 p-4 text-sm">
          <h2 className="text-sm font-semibold">Impor Pernyataan Trade (CSV)</h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Format header: <code className="font-mono-num">symbol,direction,session,entry_price,r_multiple,pnl_usd,outcome,emotion</code>
          </p>
          <textarea
            aria-label="Konten CSV trade"
            rows={4}
            className="ds-field font-mono-num text-xs"
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder={'symbol,direction,session,entry_price,r_multiple,pnl_usd,outcome,emotion\nXAUUSD,buy,london,2640,1.5,150,win,calm'}
          />
          <div className="flex flex-wrap gap-2">
            <Control className="ds-control--primary" disabled={!csvText.trim()} onClick={() => void importCsv()}>
              Impor CSV Sekarang
            </Control>
            <Control className="ds-control--outline" onClick={() => setCsvOpen(false)}>Tutup</Control>
          </div>
        </section>
      )}

      {/* KPI Strip */}
      <section aria-label="Metrik performa trading" className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <div className="themed-card p-3">
          <p className="text-xs text-[var(--text-secondary)]">Win Rate</p>
          <p className="font-mono-num text-lg font-bold text-[var(--accent)]">{stats.winRatePercent}% ({stats.closedTrades})</p>
        </div>
        <div className="themed-card p-3">
          <p className="text-xs text-[var(--text-secondary)]">Total R-Multiple</p>
          <p className={`font-mono-num text-lg font-bold ${stats.totalR >= 0 ? 'text-[var(--success)]' : 'text-[var(--danger)]'}`}>
            {stats.totalR >= 0 ? `+${stats.totalR}R` : `${stats.totalR}R`}
          </p>
        </div>
        <div className="themed-card p-3">
          <p className="text-xs text-[var(--text-secondary)]">Net PnL (USD)</p>
          <p className={`font-mono-num text-lg font-bold ${stats.netPnlUsd >= 0 ? 'text-[var(--success)]' : 'text-[var(--danger)]'}`}>
            ${stats.netPnlUsd}
          </p>
        </div>
        <div className="themed-card p-3">
          <p className="text-xs text-[var(--text-secondary)]">Expectancy</p>
          <p className="font-mono-num text-lg font-bold text-[var(--text-primary)]">
            {stats.expectancyR !== null ? `${stats.expectancyR}R` : 'Belum ada data'}
          </p>
        </div>
        <div className="themed-card p-3">
          <p className="text-xs text-[var(--text-secondary)]">Profit Factor</p>
          <p className="font-mono-num text-lg font-bold text-[var(--text-primary)]">
            {stats.profitFactor !== null ? stats.profitFactor : '—'}
          </p>
        </div>
        <div className="themed-card p-3">
          <p className="text-xs text-[var(--text-secondary)]">Max Drawdown</p>
          <p className="font-mono-num text-lg font-bold text-[var(--danger)]">-${stats.maxDrawdownUsd}</p>
        </div>
      </section>

      <div className="themed-card border-[var(--border-accent)] p-3 text-sm text-[var(--text-primary)]">
        {stats.patternSummary}
      </div>

      {/* Equity Curve + Session Breakdown + Position Risk Calculator */}
      <div className="grid gap-4 xl:grid-cols-12">
        <section className="themed-card space-y-3 p-4 xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold">Kurva Ekuitas Kumulatif (USD)</h2>
              <p className="text-xs text-[var(--text-secondary)]">Dihitung dari {equityCurve.length} trade tertutup</p>
            </div>
            <Control className="ds-control--outline" aria-pressed={showEquityTable} onClick={() => setShowEquityTable((v) => !v)}>
              <Table2 aria-hidden="true" /> {showEquityTable ? 'Lihat grafik' : 'Lihat tabel data'}
            </Control>
          </div>
          {equityCurve.length === 0 ? (
            <p className="py-6 text-sm text-[var(--text-secondary)]">Belum ada trade tertutup untuk kurva ekuitas.</p>
          ) : showEquityTable ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                    <th className="py-2 pr-3">#</th>
                    <th className="py-2 pr-3">Pair</th>
                    <th className="py-2 pr-3">Kumulatif PnL</th>
                    <th className="py-2 pr-3">Kumulatif R</th>
                    <th className="py-2">Drawdown</th>
                  </tr>
                </thead>
                <tbody>
                  {equityCurve.map((pt) => (
                    <tr key={pt.id} className="border-b border-[var(--border-subtle)] font-mono-num">
                      <td className="py-1.5 pr-3">{pt.index}</td>
                      <td className="py-1.5 pr-3">{pt.symbol}</td>
                      <td className="py-1.5 pr-3">${pt.cumulativePnlUsd}</td>
                      <td className="py-1.5 pr-3">{pt.cumulativeR}R</td>
                      <td className="py-1.5 text-[var(--danger)]">-${pt.drawdownUsd}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <figure>
              <svg viewBox="0 0 600 150" role="img" aria-label={`Grafik kurva ekuitas dari ${equityCurve.length} trade tertutup`} className="h-36 w-full rounded-lg bg-[var(--bg-elevated)]">
                <polyline fill="none" stroke="var(--accent)" strokeWidth="2.5" points={svgPoints} />
              </svg>
              <figcaption className="mt-1 text-xs text-[var(--text-secondary)]">
                Gross Profit: ${stats.grossProfitUsd} · Gross Loss: ${stats.grossLossUsd} · Calm Win Rate: {stats.calmWinRatePercent}% · Tilt Loss: {stats.tiltLossCount}×
              </figcaption>
            </figure>
          )}

          <div className="grid grid-cols-2 gap-2 pt-2 sm:grid-cols-4">
            {(stats.sessionBreakdown ?? []).map((sess) => (
              <div key={sess.session} className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 text-xs">
                <p className="font-semibold uppercase text-[var(--text-secondary)]">{sess.session.replace('_', ' ')}</p>
                <p className="font-mono-num font-bold text-[var(--text-primary)]">{sess.trades} trade · {sess.winRatePercent}%</p>
                <p className={`font-mono-num ${sess.netPnlUsd >= 0 ? 'text-[var(--success)]' : 'text-[var(--danger)]'}`}>
                  {sess.totalR}R (${sess.netPnlUsd})
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Risk Calculator */}
        <section className="themed-card space-y-3 p-4 xl:col-span-5">
          <div className="flex items-center gap-2">
            <Calculator aria-hidden="true" className="size-4 text-[var(--accent)]" />
            <h2 className="text-base font-semibold">Kalkulator Ukuran Posisi & Risiko</h2>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="ds-label">Modal (USD)<input className="ds-field font-mono-num" type="number" step="any" value={calcBalance} onChange={(e) => setCalcBalance(e.target.value)} /></label>
            <label className="ds-label">Risiko (%)<input className="ds-field font-mono-num" type="number" step="0.1" value={calcRiskPct} onChange={(e) => setCalcRiskPct(e.target.value)} /></label>
            <label className="ds-label">Harga Entry<input className="ds-field font-mono-num" type="number" step="any" value={calcEntry} onChange={(e) => setCalcEntry(e.target.value)} /></label>
            <label className="ds-label">Stop Loss<input className="ds-field font-mono-num" type="number" step="any" value={calcStop} onChange={(e) => setCalcStop(e.target.value)} /></label>
            <label className="ds-label col-span-2">Ukuran Kontrak / Lot<input className="ds-field font-mono-num" type="number" step="1" value={calcContract} onChange={(e) => setCalcContract(e.target.value)} /></label>
          </div>
          {riskResult ? (
            <div className="grid grid-cols-2 gap-2 rounded-lg border border-[var(--border-accent)] bg-[var(--accent-soft)] p-3 text-xs">
              <div><p className="text-[var(--text-secondary)]">Risiko Maksimal</p><p className="font-mono-num text-sm font-bold">${riskResult.riskAmount}</p></div>
              <div><p className="text-[var(--text-secondary)]">Jarak Stop</p><p className="font-mono-num text-sm font-bold">{riskResult.stopDistance}</p></div>
              <div><p className="text-[var(--text-secondary)]">Unit</p><p className="font-mono-num text-sm font-bold">{riskResult.suggestedUnits}</p></div>
              <div><p className="text-[var(--text-secondary)]">Estimasi Lot</p><p className="font-mono-num text-sm font-bold">{riskResult.suggestedLots} lot</p></div>
            </div>
          ) : (
            <p className="text-xs text-[var(--danger)]">Masukkan angka positif dengan Entry berbeda dari Stop Loss.</p>
          )}
        </section>
      </div>

      {/* Add Entry Form */}
      <form onSubmit={(e) => void submit(e)} className="themed-card space-y-3 p-4">
        <h2 className="text-base font-semibold">Catat Trade Manual (Tanpa Eksekusi Order)</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <label className="ds-label">Pair / Simbol<input className="ds-field font-mono-num" value={symbol} onChange={(e) => setSymbol(e.target.value)} placeholder="XAUUSD" /></label>
          <label className="ds-label">Arah
            <select className="ds-field" value={direction} onChange={(e) => setDirection(e.target.value as TradingJournalEntryItem['direction'])}>
              <option value="buy">BUY / LONG</option>
              <option value="sell">SELL / SHORT</option>
            </select>
          </label>
          <label className="ds-label">Sesi Pasar
            <select className="ds-field" value={session} onChange={(e) => setSession(e.target.value as TradingJournalEntryItem['session'])}>
              <option value="sydney">Sydney</option>
              <option value="tokyo">Tokyo</option>
              <option value="london">London</option>
              <option value="new_york">New York</option>
            </select>
          </label>
          <label className="ds-label">Hasil
            <select className="ds-field" value={outcome} onChange={(e) => setOutcome(e.target.value as TradingJournalEntryItem['outcome'])}>
              <option value="win">WIN</option>
              <option value="loss">LOSS</option>
              <option value="breakeven">BREAKEVEN</option>
              <option value="open">OPEN</option>
            </select>
          </label>
          <label className="ds-label">Entry<input className="ds-field font-mono-num" type="number" step="any" value={entryPrice} onChange={(e) => setEntryPrice(e.target.value)} /></label>
          <label className="ds-label">Exit<input className="ds-field font-mono-num" type="number" step="any" value={exitPrice} onChange={(e) => setExitPrice(e.target.value)} /></label>
          <label className="ds-label">R-Multiple<input className="ds-field font-mono-num" type="number" step="0.1" value={rMultiple} onChange={(e) => setRMultiple(e.target.value)} /></label>
          <label className="ds-label">Kondisi Emosi
            <select className="ds-field" value={emotion} onChange={(e) => setEmotion(e.target.value as TradingJournalEntryItem['emotion'])}>
              <option value="focused">Focused</option>
              <option value="calm">Calm</option>
              <option value="hesitant">Hesitant</option>
              <option value="fomo">FOMO</option>
              <option value="revenge">Revenge</option>
              <option value="tilted">Tilted</option>
            </select>
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-4">
          <label className="ds-label">PnL (USD)<input className="ds-field font-mono-num" type="number" step="any" value={pnlUsd} onChange={(e) => setPnlUsd(e.target.value)} /></label>
          <label className="ds-label">Nama Setup<input className="ds-field" value={setupName} onChange={(e) => setSetupName(e.target.value)} placeholder="Sweep + FVG" /></label>
          <label className="ds-label">Alasan Setup<input className="ds-field" value={setupReason} onChange={(e) => setSetupReason(e.target.value)} placeholder="Struktur & konfluensi..." /></label>
          <label className="ds-label">Catatan / Ref Screenshot<input className="ds-field" value={evaluationNote} onChange={(e) => setEvaluationNote(e.target.value)} placeholder="Evaluasi disiplin..." /></label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex min-h-11 items-center gap-2 text-xs text-[var(--text-primary)]">
            <input type="checkbox" checked={checklistPassed} onChange={(e) => setChecklistPassed(e.target.checked)} />
            Pre-trade checklist & batas risiko harian telah dipatuhi
          </label>
          <Control type="submit" className="ds-control--primary">Simpan Entri Jurnal</Control>
        </div>
      </form>

      {/* Entries List */}
      <section aria-label="Daftar entri jurnal" className="space-y-2">
        {entries.map((e) => (
          <article key={e.id} className="themed-card space-y-1 p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 font-mono-num">
                <span className="font-bold">{e.symbol}</span>
                <span className={e.direction === 'buy' ? 'text-[var(--success)] font-semibold' : 'text-[var(--danger)] font-semibold'}>
                  {e.direction.toUpperCase()}
                </span>
                <span className="text-xs text-[var(--text-secondary)]">· {e.session.toUpperCase()}</span>
                <span className="rounded bg-[var(--bg-elevated)] px-2 py-0.5 text-xs text-[var(--text-primary)]">{e.emotion.toUpperCase()}</span>
                {e.setup_name && <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 text-xs text-[var(--accent)]">{e.setup_name}</span>}
              </div>
              <div className="flex items-center gap-2 font-mono-num">
                <span className={`font-bold ${e.r_multiple >= 0 ? 'text-[var(--success)]' : 'text-[var(--danger)]'}`}>
                  {e.r_multiple >= 0 ? `+${e.r_multiple}R` : `${e.r_multiple}R`} (${e.pnl_usd})
                </span>
                <span className="rounded bg-[var(--bg-elevated)] px-2 py-0.5 text-xs">{e.outcome.toUpperCase()}</span>
                <Control
                  aria-label={`Hapus trade ${e.symbol}`}
                  onClick={async () => {
                    setErrorMsg(null);
                    try {
                      await onDeleteEntry(e.id);
                    } catch (err) {
                      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus entri jurnal');
                    }
                  }}
                >
                  <Trash2 aria-hidden="true" />
                </Control>
              </div>
            </div>
            {e.setup_reason && <p className="text-xs text-[var(--text-secondary)]">Setup: {e.setup_reason}</p>}
            {e.evaluation_note && <p className="text-xs text-[var(--text-muted)]">Evaluasi: {e.evaluation_note}</p>}
          </article>
        ))}
      </section>
    </div>
  );
}
