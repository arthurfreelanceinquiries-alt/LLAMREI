import { BookOpen, Plus, ReceiptText } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { financeBooks, financeCurrencies, type FinanceBudget, type FinanceCurrency, type FinanceEntry, type FinanceReport, type FinanceScope } from '../../../shared/finance';
import { apiErrorMessage, apiRequest } from '../../lib/api-client';
import { formatDay, wibDateKey } from '../../lib/calendar-time';
import type { WorkspaceDocItem } from '../../types/llamrei';
import { Control } from '../ui/Control';
import { DialogPanel } from '../ui/DialogPanel';

const books = { personal: 'Pribadi', trading: 'Modal trading' };
const entryLabels = { income: 'Pemasukan', expense: 'Pengeluaran', bill: 'Tagihan' };
const integer = new Intl.NumberFormat('id-ID');
type OpenForm = { type: 'entry' } | { type: 'budget'; budget?: FinanceBudget } | { type: 'record' | 'remove'; entry: FinanceEntry };

function displayAmount(value: string | bigint, currency: FinanceCurrency): string {
  const minor = BigInt(value);
  const absolute = minor < 0n ? -minor : minor;
  const major = currency === 'USD' ? absolute / 100n : absolute;
  const cents = currency === 'USD' ? `,${(absolute % 100n).toString().padStart(2, '0')}` : '';
  return `${minor < 0n ? '−' : ''}${currency} ${integer.format(major)}${cents}`;
}

function editableAmount(value: string, currency: FinanceCurrency): string {
  if (currency !== 'USD') return value;
  const minor = BigInt(value);
  return `${minor / 100n}.${(minor % 100n).toString().padStart(2, '0')}`;
}

export function FinanceView({ documents, onOpenDocument }: { documents: WorkspaceDocItem[]; onOpenDocument: (id: string) => void }) {
  const [scope, setScope] = useState<FinanceScope>(() => ({ book: 'personal', currency: 'IDR', month: wibDateKey().slice(0, 7) }));
  const [report, setReport] = useState<FinanceReport>();
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [form, setForm] = useState<OpenForm>();
  const current = report?.book === scope.book && report.currency === scope.currency && report.month === scope.month ? report : undefined;
  const currency = scope.currency;

  useEffect(() => {
    const request = new AbortController();
    const query = new URLSearchParams({ ...scope });
    setError('');
    void apiRequest<FinanceReport>(`/api/finance?${query}`, { signal: request.signal })
      .then((result) => { if (!request.signal.aborted) setReport(result); })
      .catch((error) => { if (!request.signal.aborted) setError(apiErrorMessage(error, 'Ringkasan keuangan belum dapat dimuat.')); });
    return () => request.abort();
  }, [scope, revision]);

  const amounts = current ? [
    ['Pemasukan tercatat', current.incomeMinor], ['Pengeluaran tercatat', current.expenseMinor],
    ['Arus kas bersih', current.netMinor], ['Tagihan belum tercatat', current.plannedMinor],
  ] : [];
  return <div className="mx-auto min-w-0 max-w-[90rem] space-y-4">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Keuangan</h1>
      <Control className="ds-control--primary" onClick={() => setForm({ type: 'entry' })}><Plus aria-hidden="true" /> Catatan baru</Control>
    </header>
    <div className="themed-card grid gap-2 p-3 sm:grid-cols-3">
      <label className="ds-label">Buku<select className="ds-field" value={scope.book} onChange={(event) => setScope({ ...scope, book: event.target.value as FinanceScope['book'] })}>
        {financeBooks.map((key) => <option key={key} value={key}>{books[key]}</option>)}
      </select></label>
      <label className="ds-label">Mata uang<select className="ds-field" value={currency} onChange={(event) => setScope({ ...scope, currency: event.target.value as FinanceCurrency })}>
        {financeCurrencies.map((key) => <option key={key} value={key}>{key}</option>)}
      </select></label>
      <label className="ds-label">Bulan (WIB)<input className="ds-field" type="month" value={scope.month} onChange={(event) => {
        if (event.target.value) setScope({ ...scope, month: event.target.value });
      }} /></label>
    </div>
    {error && <p className="ds-note" role="alert">{error} <Control onClick={() => setRevision((value) => value + 1)}>Muat ulang</Control></p>}
    {!current && !error && <p role="status" className="text-sm text-[var(--text-secondary)]">Memuat buku keuangan…</p>}
    {current && <>
      <section aria-label="Arus kas" className="themed-card space-y-2 p-3 sm:p-4">
        <h2 className="font-semibold">Arus kas</h2>
        <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {amounts.map(([label, value]) => <div key={label} className="min-w-0 rounded-lg bg-[var(--bg-elevated)] p-2.5">
            <dt className="text-xs text-[var(--text-secondary)]">{label}</dt>
            <dd className="text-base font-semibold tabular-nums [overflow-wrap:anywhere]">{displayAmount(value, currency)}</dd>
          </div>)}
        </dl>
      </section>
      <section aria-label="Anggaran kategori" className="themed-card space-y-2 p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Anggaran kategori</h2>
          <Control className="ds-control--outline" onClick={() => setForm({ type: 'budget' })}>Atur anggaran</Control>
        </div>
        {!current.budgets.length && <p className="text-sm text-[var(--text-secondary)]">Belum ada anggaran untuk bulan dan buku ini.</p>}
        <ul className="grid gap-2 md:grid-cols-2">{current.budgets.map((budget) => {
          const limit = BigInt(budget.amountMinor);
          const spent = BigInt(budget.spentMinor);
          const over = spent > limit;
          const percent = over ? 100 : limit > 0n ? Number(spent * 100n / limit) : 0;
          return <li key={budget.category} className="min-w-0 rounded-lg bg-[var(--bg-elevated)] p-2.5 [overflow-wrap:anywhere]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium">{budget.category}</p>
              <Control onClick={() => setForm({ type: 'budget', budget })}>Edit <span className="sr-only">anggaran {budget.category}</span></Control>
            </div>
            <p className="text-sm text-[var(--text-secondary)]">{displayAmount(spent, currency)} dari {displayAmount(limit, currency)}</p>
            <progress aria-label={`Pemakaian anggaran ${budget.category}`} value={percent} max={100} className="h-2 w-full"
              style={{ accentColor: over ? 'var(--danger)' : 'var(--accent)' }} />
            <p className={`text-sm ${over ? 'text-[var(--danger)]' : 'text-[var(--text-secondary)]'}`}>{over ? 'Melebihi' : 'Sisa'} {displayAmount(over ? spent - limit : limit - spent, currency)}</p>
          </li>;
        })}</ul>
      </section>
      <section aria-label="Catatan buku" className="space-y-2">
        <h2 className="font-semibold">Catatan bulan ini</h2>
        {!current.entries.length && <p className="themed-card p-3 text-sm text-[var(--text-secondary)]">Belum ada catatan untuk buku dan mata uang ini.</p>}
        {current.entries.map((entry) => <article key={entry.id} aria-label={entry.category} className="themed-card space-y-2 p-3 [overflow-wrap:anywhere]">
          <div className="flex flex-wrap justify-between gap-2">
            <div><h3 className="font-semibold">{entry.category}</h3>
              <p className="text-sm text-[var(--text-secondary)]">{entryLabels[entry.kind]} · {entry.state === 'planned' ? 'Jatuh tempo' : 'Tercatat'} {formatDay(entry.recordedOn)}</p>
            </div>
            <p className="font-semibold tabular-nums">{displayAmount(entry.amountMinor, currency)}</p>
          </div>
          {entry.note && <p className="whitespace-pre-wrap text-sm text-[var(--text-secondary)]">{entry.note}</p>}
          <div className="flex flex-wrap gap-1">
            {entry.document && <Control onClick={() => onOpenDocument(entry.document!.id)}><BookOpen aria-hidden="true" /> {entry.document.title}</Control>}
            {entry.state === 'planned' && <Control className="ds-control--outline" onClick={() => setForm({ type: 'record', entry })}>Catat sebagai pengeluaran</Control>}
            <Control onClick={() => setForm({ type: 'remove', entry })}>Hapus catatan</Control>
          </div>
        </article>)}
      </section>
    </>}
    {form && <FinanceForm form={form} scope={scope} documents={documents} onClose={() => setForm(undefined)} onSaved={() => { setForm(undefined); setRevision((value) => value + 1); }} />}
  </div>;
}

function FinanceForm({ form, scope, documents, onClose, onSaved }: {
  form: OpenForm; scope: FinanceScope; documents: WorkspaceDocItem[]; onClose: () => void; onSaved: () => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<FinanceEntry['kind']>('expense');
  const requestId = useRef<string | null>(null);
  const label = form.type === 'entry' ? 'Catatan keuangan baru' : form.type === 'budget' ? 'Anggaran kategori'
    : form.type === 'record' ? 'Catat pengeluaran tagihan' : 'Hapus catatan keuangan';
  const today = wibDateKey();
  const defaultDate = today.startsWith(scope.month) ? today : `${scope.month}-01`;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const inputs = new FormData(event.currentTarget);
    const fields = (name: string) => String(inputs.get(name) ?? '');
    setBusy(true);
    setError('');
    try {
      if (form.type === 'entry') {
        requestId.current ??= crypto.randomUUID();
        await apiRequest('/api/finance/entries', { method: 'POST', body: {
          ...scope, requestId: requestId.current, kind, category: fields('category'), amount: fields('amount'),
          date: fields('date'), note: fields('note'), documentId: fields('document') || null,
        } });
      } else if (form.type === 'budget') {
        await apiRequest('/api/finance/budgets', { method: 'POST', body: { ...scope, category: fields('category'), amount: fields('amount') } });
      } else {
        const url = `/api/finance/entries/${form.entry.id}`;
        if (form.type === 'record') await apiRequest(url + '/record', { method: 'POST', body: { date: fields('date') } });
        else await apiRequest(url, { method: 'DELETE' });
      }
      onSaved();
    } catch (error) { setError(apiErrorMessage(error, 'Perubahan belum dapat disimpan.')); }
    finally { setBusy(false); }
  }
  return <DialogPanel label={label} role={form.type === 'remove' ? 'alertdialog' : undefined} className="workspace-form-dialog" onClose={() => { if (!busy) onClose(); }}>
    <form className="space-y-3 p-4 sm:p-5" onSubmit={(event) => void save(event)} onChange={() => { requestId.current = null; }}>
      <h2 className="text-lg font-semibold">{label}</h2>
      <p className="text-sm text-[var(--text-secondary)]">{books[scope.book]} · {scope.currency} · {scope.month}</p>
      <fieldset disabled={busy} className="min-w-0 space-y-2">
        {form.type === 'entry' && <label className="ds-label">Jenis catatan<select className="ds-field" value={kind} onChange={(event) => setKind(event.target.value as FinanceEntry['kind'])}>
          {Object.entries(entryLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>}
        {(form.type === 'entry' || form.type === 'budget') && <>
          <label className="ds-label">Kategori<input className="ds-field" name="category" required maxLength={100} defaultValue={form.type === 'budget' ? form.budget?.category : undefined} readOnly={form.type === 'budget' && Boolean(form.budget)} /></label>
          <label className="ds-label">Nominal ({scope.currency})<input className="ds-field" name="amount" inputMode={scope.currency === 'USD' ? 'decimal' : 'numeric'} required maxLength={15}
            defaultValue={form.type === 'budget' && form.budget ? editableAmount(form.budget.amountMinor, scope.currency) : undefined} /></label>
        </>}
        {form.type === 'entry' && <>
          <label className="ds-label">{kind === 'bill' ? 'Jatuh tempo (WIB)' : 'Tanggal catatan (WIB)'}<input type="date" className="ds-field" name="date" defaultValue={defaultDate} required /></label>
          <label className="ds-label">Dokumen bukti<select className="ds-field" name="document">
            <option value="">Tanpa dokumen</option>{documents.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
          </select></label>
          <label className="ds-label">Catatan<textarea className="ds-field resize-y" rows={2} name="note" maxLength={2000} /></label>
        </>}
        {(form.type === 'record' || form.type === 'remove') && <p className="flex items-center gap-2 text-sm [overflow-wrap:anywhere]">
          <ReceiptText size={18} className="shrink-0" aria-hidden="true" /> {form.entry.category} · {displayAmount(form.entry.amountMinor, scope.currency)}
        </p>}
        {form.type === 'record' && <label className="ds-label">Tanggal pengeluaran (WIB)<input type="date" className="ds-field" name="date" defaultValue={today} required /></label>}
      </fieldset>
      {error && <p className="ds-note" role="alert">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Control onClick={onClose} disabled={busy}>Batal</Control>
        <Control type="submit" className="ds-control--primary" disabled={busy}>{busy ? 'Memproses…' : form.type === 'remove' ? 'Hapus catatan' : 'Simpan catatan'}</Control>
      </div>
    </form>
  </DialogPanel>;
}
