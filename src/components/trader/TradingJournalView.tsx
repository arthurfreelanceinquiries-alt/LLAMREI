import { BarChart3, Plus, Trash2 } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import type { TradingBreakdown } from '../../../shared/trading-performance';
import { apiErrorMessage } from '../../lib/api-client';
import { formatWibStamp } from '../../lib/calendar-time';
import type { TradingJournalEntryItem, TradingJournalState } from '../../types/llamrei';
import { Control } from '../ui/Control';
import { DialogPanel } from '../ui/DialogPanel';

interface NewJournalEntry {
  requestId: string;
  symbol: string;
  direction: TradingJournalEntryItem['direction'];
  session: TradingJournalEntryItem['session'];
  outcome: TradingJournalEntryItem['outcome'];
  emotion: TradingJournalEntryItem['emotion'];
  entryPrice: number;
  exitPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  rMultiple?: number;
  pnlUsd?: number;
  setupReason: string;
  evaluationNote: string;
}

interface Props {
  journal: TradingJournalState;
  onCreateEntry: (entry: NewJournalEntry) => Promise<void>;
  onDeleteEntry: (id: string) => Promise<void>;
  onAskLlamreiPattern: (summary: string) => void;
}

const sessions = { sydney: 'Sydney', tokyo: 'Tokyo', london: 'London', new_york: 'New York' };
const outcomes = { open: 'Terbuka', win: 'Menang', loss: 'Rugi', breakeven: 'Impas' };
const emotions = { calm: 'Calm', focused: 'Focused', fomo: 'FOMO', revenge: 'Revenge', hesitant: 'Hesitant', tilted: 'Tilted' };
const dollars = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'USD', currencyDisplay: 'code' });
const ratio = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const cash = (value: number | null) => value == null ? '—' : dollars.format(value);

function Breakdown({ title, rows, session }: { title: string; rows: TradingBreakdown[]; session?: boolean }) {
  if (!rows.length) return null;
  return <section className="themed-card min-w-0 p-3 sm:p-4">
    <h2 className="font-semibold">{title}</h2>
    <table aria-label={title} className="mt-2 w-full table-fixed text-sm">
      <thead className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
        <tr><th className="text-left">{session ? 'Sesi' : 'Setup'}</th><th className="w-12 py-2 text-right">Trade</th><th className="w-[36%] text-right">PnL</th></tr>
      </thead>
      <tbody className="divide-y divide-[var(--border-subtle)]">
        {rows.map((row) => (
          <tr key={row.label}>
            <th scope="row" className="py-2 pr-2 text-left font-medium [overflow-wrap:anywhere]">{session ? sessions[row.label as keyof typeof sessions] : row.label}</th>
            <td className="text-right tabular-nums">{row.trades}</td>
            <td className="pl-1 text-right tabular-nums [overflow-wrap:anywhere]">{cash(row.pnlUsd)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </section>;
}

function EntryCard({ entry, onDelete }: { entry: TradingJournalEntryItem; onDelete: () => void }) {
  const stamp = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(entry.created_at) ? entry.created_at.replace(' ', 'T') + 'Z' : entry.created_at;
  return <article aria-label={entry.symbol + ' · ' + outcomes[entry.outcome]} className="themed-card flex flex-col gap-2 p-3 [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <h3 className="font-semibold">{entry.symbol}</h3>
        <p className="text-xs text-[var(--text-secondary)]">{entry.direction === 'buy' ? 'Buy' : 'Sell'} · {sessions[entry.session]} · {outcomes[entry.outcome]}</p>
      </div>
      <div className="flex items-center gap-2">
        <div className="text-right">
          <p className="text-sm font-medium tabular-nums">{entry.pnlAvailable ? cash(entry.pnl_usd) : 'PnL belum dicatat'}</p>
          <p className="text-xs text-[var(--text-secondary)]">{ratio.format(entry.r_multiple)} R · {emotions[entry.emotion]}</p>
        </div>
        <Control aria-label={`Hapus entri ${entry.symbol}`} onClick={onDelete}><Trash2 aria-hidden="true" /></Control>
      </div>
    </div>
    <time dateTime={stamp} className="text-xs text-[var(--text-secondary)]">{formatWibStamp(stamp)}</time>
    {entry.setup_reason && <p className="text-sm">{entry.setup_reason}</p>}
    {entry.evaluation_note && <p className="whitespace-pre-wrap text-sm text-[var(--text-secondary)]">{entry.evaluation_note}</p>}
  </article>;
}

export function TradingJournalView({ journal, onCreateEntry, onDeleteEntry, onAskLlamreiPattern }: Props) {
  const [adding, setAdding] = useState(false);
  const [removal, setRemoval] = useState<TradingJournalEntryItem>();
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const { stats, entries, performance } = journal;
  const records = entries.filter(({ source }) => source === 'record');
  const examples = entries.filter(({ source }) => source === 'example');
  const chooseRemoval = (entry: TradingJournalEntryItem) => { setDeleteError(''); setRemoval(entry); };
  const metrics = [
    { label: 'PnL terealisasi', value: cash(performance.realizedPnlUsd) },
    { label: 'Expectancy per trade', value: cash(performance.expectancyUsd) },
    { label: 'Profit factor', value: performance.profitFactor == null ? '—' : ratio.format(performance.profitFactor) },
    { label: 'Drawdown maksimum', value: cash(performance.maxDrawdownUsd) },
  ];

  async function deleteSelected() {
    if (!removal || deleting) return;
    setDeleting(true);
    setDeleteError('');
    try { await onDeleteEntry(removal.id); setRemoval(undefined); }
    catch (error) { setDeleteError(apiErrorMessage(error, 'Entri belum dapat dihapus.')); }
    finally { setDeleting(false); }
  }

  return <div className="mx-auto min-w-0 max-w-[90rem] space-y-4">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Jurnal Trading</h1>
      <Control className="ds-control--primary" onClick={() => setAdding(true)}><Plus aria-hidden="true" /> Tambah entri</Control>
    </header>
    <section aria-label="Performa terealisasi" className="themed-card space-y-3 p-3 sm:p-4">
      <div>
        <h2 className="font-semibold">Performa terealisasi</h2>
        <p className="text-sm text-[var(--text-secondary)]">{performance.realizedTrades} trade tertutup dengan PnL · Drawdown dihitung menurut urutan pencatatan.</p>
        {!!performance.incompleteTrades && <p className="mt-1 text-sm text-[var(--warning)]">{performance.incompleteTrades} trade tertutup perlu dilengkapi nilai PnL.</p>}
      </div>
      <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">{metrics.map(({ label, value }) => <div key={label} className="min-w-0 rounded-lg bg-[var(--bg-elevated)] p-2.5">
        <dt className="text-xs leading-snug text-[var(--text-secondary)]">{label}</dt>
        <dd className="mt-1 text-base font-semibold tabular-nums [overflow-wrap:anywhere] sm:text-lg">{value}</dd>
      </div>)}</dl>
      {performance.realizedTrades > 0 && performance.profitFactor == null && <p className="text-xs text-[var(--text-secondary)]">Profit factor membutuhkan setidaknya satu PnL negatif.</p>}
      {stats.closedTrades > 0 && <p className="text-sm text-[var(--text-secondary)]">Win rate {stats.winRatePercent}% dari {stats.closedTrades} trade tertutup · Total R tercatat {ratio.format(stats.totalR)} R</p>}
    </section>
    <div className="grid items-start gap-3 lg:grid-cols-2">
      <Breakdown title="Performa per sesi" rows={performance.bySession} session />
      <Breakdown title="Performa per setup" rows={performance.bySetup} />
    </div>
    <section className="themed-card flex flex-wrap items-center justify-between gap-2 p-3 sm:p-4" aria-label="Pola jurnal">
      <div className="min-w-0 grow basis-60">
        <h2 className="font-semibold">Pola jurnal</h2>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">{stats.patternSummary}</p>
      </div>
      <Control className="ds-control--outline" disabled={!stats.closedTrades} onClick={() => onAskLlamreiPattern(
        `Tinjau ${stats.closedTrades} trade tertutup di jurnal saya. PnL terealisasi ${cash(performance.realizedPnlUsd)} dari ${performance.realizedTrades} trade dengan PnL tercatat. Jelaskan pola dari data tersebut dan sebutkan jumlah sampelnya.`,
      )}><BarChart3 aria-hidden="true" /> Tinjau dengan JARVIS</Control>
    </section>
    <section aria-label="Entri jurnal" className="space-y-2">
      <h2 className="font-semibold">Entri jurnal</h2>
      {records.length ? records.map((entry) => <EntryCard key={entry.id} entry={entry} onDelete={() => chooseRemoval(entry)} />)
        : <p className="themed-card p-3 text-sm text-[var(--text-secondary)]">Belum ada entri pribadi.</p>}
      {!!examples.length && <details className="space-y-2 rounded-lg border border-[var(--border-subtle)] p-3">
        <summary className="cursor-pointer text-sm font-medium">Contoh bawaan ({examples.length})</summary>
        {examples.map((entry) => <EntryCard key={entry.id} entry={entry} onDelete={() => chooseRemoval(entry)} />)}
      </details>}
    </section>
    {adding && <EntryEditor onSave={onCreateEntry} onClose={() => setAdding(false)} />}
    {removal && <DialogPanel label="Hapus entri jurnal" role="alertdialog" className="workspace-form-dialog" onClose={() => { if (!deleting) setRemoval(undefined); }}>
      <div className="space-y-3 p-4">
        <h2 className="text-lg font-semibold">Hapus entri jurnal</h2>
        <p className="text-sm text-[var(--text-secondary)]">Hapus catatan {removal.symbol} dari jurnal?</p>
        {deleteError && <p role="alert" className="ds-note">{deleteError}</p>}
        <div className="flex justify-end gap-2">
          <Control disabled={deleting} onClick={() => setRemoval(undefined)}>Batal</Control>
          <Control disabled={deleting} className="ds-control--primary" onClick={() => void deleteSelected()}>Hapus entri</Control>
        </div>
      </div>
    </DialogPanel>}
  </div>;
}

function EntryEditor({ onSave, onClose }: { onSave: Props['onCreateEntry']; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef<string | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const text = (name: string) => String(fields.get(name) ?? '');
    const number = (name: string) => text(name) === '' ? undefined : Number(text(name));
    requestId.current ??= crypto.randomUUID();
    setBusy(true);
    setError('');
    try {
      await onSave({
        requestId: requestId.current, symbol: text('symbol'), entryPrice: Number(text('entry')), exitPrice: number('exit'),
        stopLoss: number('stop'), takeProfit: number('target'), rMultiple: number('r'), pnlUsd: number('pnl'),
        direction: text('direction') as NewJournalEntry['direction'], session: text('session') as NewJournalEntry['session'],
        outcome: text('outcome') as NewJournalEntry['outcome'], emotion: text('emotion') as NewJournalEntry['emotion'],
        setupReason: text('setup'), evaluationNote: text('review'),
      });
      onClose();
    } catch (error) { setError(apiErrorMessage(error, 'Entri belum dapat disimpan.')); }
    finally { setBusy(false); }
  }
  return <DialogPanel label="Entri trading baru" className="workspace-form-dialog" onClose={() => { if (!busy) onClose(); }}>
    <form className="space-y-3 p-4 sm:p-5" onSubmit={(event) => void submit(event)} onChange={() => { requestId.current = null; }}>
      <h2 className="text-lg font-semibold">Entri trading baru</h2>
      <fieldset disabled={busy} className="grid min-w-0 gap-2 sm:grid-cols-2">
        <label className="ds-label">Simbol<input className="ds-field" name="symbol" required maxLength={80} placeholder="XAUUSD" /></label>
        <label className="ds-label">Arah<select className="ds-field" name="direction"><option value="buy">Buy</option><option value="sell">Sell</option></select></label>
        <label className="ds-label">Sesi<select className="ds-field" name="session" defaultValue="london">{Object.entries(sessions).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        <label className="ds-label">Hasil<select className="ds-field" name="outcome">{Object.entries(outcomes).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        <label className="ds-label">Harga masuk<input className="ds-field" name="entry" type="number" step="any" required /></label>
        <label className="ds-label">Harga keluar<input className="ds-field" name="exit" type="number" step="any" /></label>
        <label className="ds-label">Stop loss<input className="ds-field" name="stop" type="number" step="any" /></label>
        <label className="ds-label">Take profit<input className="ds-field" name="target" type="number" step="any" /></label>
        <label className="ds-label">PnL (USD)<input className="ds-field" name="pnl" type="number" step="any" /></label>
        <label className="ds-label">R-multiple<input className="ds-field" name="r" type="number" step="any" /></label>
        <label className="ds-label">Emosi<select className="ds-field" name="emotion">{Object.entries(emotions).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        <label className="ds-label">Setup<input className="ds-field" name="setup" maxLength={4000} /></label>
        <label className="ds-label sm:col-span-2">Catatan evaluasi<textarea className="ds-field resize-y" name="review" rows={2} maxLength={4000} /></label>
      </fieldset>
      {error && <p className="ds-note" role="alert">{error}</p>}
      <div className="flex justify-end gap-2">
        <Control disabled={busy} onClick={onClose}>Tutup</Control>
        <Control disabled={busy} className="ds-control--primary" type="submit">{busy ? 'Menyimpan…' : 'Simpan entri'}</Control>
      </div>
    </form>
  </DialogPanel>;
}
