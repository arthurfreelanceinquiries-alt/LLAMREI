import { CheckCircle2, Receipt, ShieldCheck, Wallet } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { FinanceAccountKind, FinanceSnapshot, FinanceTransactionKind } from '../../../shared/domains';
import { apiRequest } from '../../lib/api-client';
import { formatWibStamp } from '../../lib/calendar-time';
import { Control } from '../ui/Control';

const idr = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });

export function FinanceView() {
  const [snap, setSnap] = useState<FinanceSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Account form
  const [accName, setAccName] = useState('');
  const [accKind, setAccKind] = useState<FinanceAccountKind>('bank');
  const [accBalance, setAccBalance] = useState('0');

  // Tx form
  const [txAccountId, setTxAccountId] = useState('');
  const [txKind, setTxKind] = useState<FinanceTransactionKind>('expense');
  const [txCategory, setTxCategory] = useState('Konsumsi');
  const [txAmount, setTxAmount] = useState('');
  const [txDesc, setTxDesc] = useState('');

  // Budget & Bill
  const [budCat, setBudCat] = useState('Konsumsi');
  const [budLimit, setBudLimit] = useState('');
  const [billTitle, setBillTitle] = useState('');
  const [billAmount, setBillAmount] = useState('');
  const [billDue, setBillDue] = useState('');

  const load = useCallback(async () => {
    try {
      const next = await apiRequest<FinanceSnapshot>('/api/finance');
      setSnap(next);
      if (!txAccountId && next.accounts[0]) setTxAccountId(next.accounts[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data keuangan.');
    }
  }, [txAccountId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function addAccount(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest('/api/finance/accounts', {
        method: 'POST',
        body: { name: accName.trim(), kind: accKind, balance: Number(accBalance) || 0 },
      });
      setAccName('');
      setAccBalance('0');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambah akun.');
    }
  }

  async function addTransaction(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest('/api/finance/transactions', {
        method: 'POST',
        body: {
          accountId: txAccountId || snap?.accounts[0]?.id,
          kind: txKind,
          category: txCategory.trim(),
          amount: Number(txAmount),
          description: txDesc.trim(),
        },
      });
      setTxAmount('');
      setTxDesc('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan transaksi.');
    }
  }

  return (
    <div className="mx-auto max-w-[92rem] space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
        <div>
          <p className="text-xs font-mono-num font-semibold text-[var(--accent)]">PERSONAL FINANCE · BUKU BESAR READ-ONLY & ISOLASI MODAL TRADING</p>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Keuangan Pribadi & Anggaran</h1>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
            <ShieldCheck aria-hidden="true" className="size-4 text-[var(--success)]" />
            Pencatatan lokal saja (tanpa koneksi transfer bank otomatis). Saldo hidup harian dipisahkan dari modal trading.
          </p>
        </div>
      </header>

      {error && <p role="alert" className="ds-note">{error}</p>}

      {snap && (
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <div className="themed-card p-3">
            <p className="text-xs text-[var(--text-secondary)]">Saldo Hidup (Non-Trading)</p>
            <p className="font-mono-num text-lg font-bold text-[var(--accent)]">{idr.format(snap.livingLiquidBalance)}</p>
          </div>
          <div className="themed-card p-3">
            <p className="text-xs text-[var(--text-secondary)]">Modal Trading Terpisah</p>
            <p className="font-mono-num text-lg font-bold text-[var(--warning)]">{snap.tradingCapitalBalance.toLocaleString('en-US')}</p>
          </div>
          <div className="themed-card p-3">
            <p className="text-xs text-[var(--text-secondary)]">Pemasukan ({snap.monthWib})</p>
            <p className="font-mono-num text-lg font-bold text-[var(--success)]">{idr.format(snap.monthlyIncome)}</p>
          </div>
          <div className="themed-card p-3">
            <p className="text-xs text-[var(--text-secondary)]">Pengeluaran ({snap.monthWib})</p>
            <p className="font-mono-num text-lg font-bold text-[var(--danger)]">{idr.format(snap.monthlyExpense)}</p>
          </div>
          <div className="themed-card p-3">
            <p className="text-xs text-[var(--text-secondary)]">Arus Kas Bersih</p>
            <p className="font-mono-num text-lg font-bold">{idr.format(snap.monthlyNetCashFlow)}</p>
          </div>
        </section>
      )}

      <div className="grid gap-4 lg:grid-cols-12">
        {/* Accounts + Budgets */}
        <section className="space-y-4 lg:col-span-5">
          <form onSubmit={(e) => void addAccount(e)} className="themed-card space-y-2 p-4">
            <h2 className="flex items-center gap-2 text-base font-semibold"><Wallet aria-hidden="true" className="size-4 text-[var(--accent)]" /> Akun Keuangan</h2>
            <div className="grid grid-cols-2 gap-2">
              <label className="ds-label col-span-2">Nama Akun<input className="ds-field" value={accName} onChange={(e) => setAccName(e.target.value)} placeholder="BCA / Tunai / Broker" /></label>
              <label className="ds-label">Jenis
                <select className="ds-field" value={accKind} onChange={(e) => setAccKind(e.target.value as FinanceAccountKind)}>
                  <option value="bank">Bank Harian</option>
                  <option value="cash">Tunai</option>
                  <option value="ewallet">E-Wallet</option>
                  <option value="savings">Tabungan</option>
                  <option value="trading_capital">Modal Trading (Terisolasi)</option>
                </select>
              </label>
              <label className="ds-label">Saldo Awal<input className="ds-field font-mono-num" type="number" step="any" value={accBalance} onChange={(e) => setAccBalance(e.target.value)} /></label>
            </div>
            <Control type="submit" className="ds-control--primary" disabled={!accName.trim()}>Tambah Akun</Control>
            <ul className="space-y-1.5 pt-2 text-xs">
              {(snap?.accounts ?? []).map((a) => (
                <li key={a.id} className="flex items-center justify-between rounded-lg bg-[var(--bg-elevated)] px-3 py-2">
                  <span>{a.name} {a.isTradingCapital ? '· [MODAL TRADING]' : ''}</span>
                  <span className="font-mono-num font-semibold">{a.currency} {a.balance.toLocaleString('id-ID')}</span>
                </li>
              ))}
            </ul>
          </form>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setError(null);
              try {
                await apiRequest('/api/finance/budgets', { method: 'POST', body: { category: budCat.trim(), limitAmount: Number(budLimit) || 0 } });
                setBudLimit('');
                await load();
              } catch (err) {
                setError((err as Error).message);
              }
            }}
            className="themed-card space-y-2 p-4"
          >
            <h2 className="text-base font-semibold">Anggaran Bulanan</h2>
            <div className="grid grid-cols-2 gap-2">
              <label className="ds-label">Kategori<input className="ds-field" value={budCat} onChange={(e) => setBudCat(e.target.value)} /></label>
              <label className="ds-label">Batas (IDR)<input className="ds-field font-mono-num" type="number" min="0" value={budLimit} onChange={(e) => setBudLimit(e.target.value)} /></label>
            </div>
            <Control type="submit" className="ds-control--outline" disabled={!budCat.trim() || !budLimit.trim()}>Simpan Batas Anggaran</Control>
            <div className="space-y-2 pt-2">
              {(snap?.budgets ?? []).map((b) => (
                <div key={b.id} className="space-y-1 rounded-lg bg-[var(--bg-elevated)] p-2.5 text-xs">
                  <div className="flex justify-between font-mono-num">
                    <span className="font-semibold">{b.category}</span>
                    <span>{idr.format(b.spentAmount)} / {idr.format(b.limitAmount)} ({b.utilizationPercent ?? 0}%)</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-void)]">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.min(100, b.utilizationPercent ?? 0)}%`,
                        background: (b.utilizationPercent ?? 0) > 100 ? 'var(--danger)' : 'var(--accent)',
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </form>
        </section>

        {/* Transactions + Bills */}
        <section className="space-y-4 lg:col-span-7">
          <form onSubmit={(e) => void addTransaction(e)} className="themed-card space-y-2 p-4">
            <h2 className="flex items-center gap-2 text-base font-semibold"><Receipt aria-hidden="true" className="size-4 text-[var(--accent)]" /> Catat Arus Kas</h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <label className="ds-label col-span-2">Akun
                <select className="ds-field" value={txAccountId} onChange={(e) => setTxAccountId(e.target.value)}>
                  {(snap?.accounts ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </label>
              <label className="ds-label">Jenis
                <select className="ds-field" value={txKind} onChange={(e) => setTxKind(e.target.value as FinanceTransactionKind)}>
                  <option value="expense">Pengeluaran</option>
                  <option value="income">Pemasukan</option>
                  <option value="transfer">Transfer</option>
                </select>
              </label>
              <label className="ds-label">Nominal<input className="ds-field font-mono-num" type="number" min="0" step="any" value={txAmount} onChange={(e) => setTxAmount(e.target.value)} /></label>
              <label className="ds-label">Kategori<input className="ds-field" value={txCategory} onChange={(e) => setTxCategory(e.target.value)} /></label>
              <label className="ds-label col-span-3">Keterangan / Ref Struk<input className="ds-field" value={txDesc} onChange={(e) => setTxDesc(e.target.value)} /></label>
            </div>
            <Control type="submit" className="ds-control--primary" disabled={!snap?.accounts.length || !txAmount.trim()}>Simpan Transaksi</Control>
          </form>

          <section className="themed-card space-y-2 p-4">
            <h2 className="text-base font-semibold">Tagihan Mendatang</h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!billTitle.trim() || !billDue) return;
                setError(null);
                try {
                  await apiRequest('/api/finance/bills', {
                    method: 'POST',
                    body: { title: billTitle.trim(), amount: Number(billAmount) || 0, dueAt: new Date(billDue).toISOString() },
                  });
                  setBillTitle('');
                  setBillAmount('');
                  setBillDue('');
                  await load();
                } catch (err) {
                  setError((err as Error).message);
                }
              }}
              className="grid grid-cols-1 gap-2 sm:grid-cols-4"
            >
              <input aria-label="Judul tagihan" className="ds-field sm:col-span-2" placeholder="Internet / Kos / Listrik" value={billTitle} onChange={(e) => setBillTitle(e.target.value)} />
              <input aria-label="Nominal tagihan" className="ds-field font-mono-num" type="number" min="0" placeholder="Nominal" value={billAmount} onChange={(e) => setBillAmount(e.target.value)} />
              <input aria-label="Jatuh tempo tagihan" className="ds-field" type="date" value={billDue} onChange={(e) => setBillDue(e.target.value)} />
              <Control type="submit" className="ds-control--outline sm:col-span-4" disabled={!billTitle.trim() || !billDue}>Tambah Tagihan</Control>
            </form>
            <div className="space-y-1.5 text-xs">
              {(snap?.bills ?? []).map((bill) => (
                <div key={bill.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--bg-elevated)] px-3 py-2">
                  <div>
                    <p className="font-semibold">{bill.title} · {idr.format(bill.amount)}</p>
                    <p className="text-[var(--text-secondary)]">Jatuh tempo {formatWibStamp(bill.dueAt)}</p>
                  </div>
                  <Control
                    className="ds-control--outline"
                    disabled={bill.status === 'paid'}
                    onClick={async () => {
                      setError(null);
                      try {
                        await apiRequest(`/api/finance/bills/${bill.id}/status`, { method: 'PATCH', body: { status: 'paid' } });
                        await load();
                      } catch (err) {
                        setError((err as Error).message);
                      }
                    }}
                  >
                    <CheckCircle2 aria-hidden="true" /> {bill.status === 'paid' ? 'Lunas' : 'Tandai Lunas'}
                  </Control>
                </div>
              ))}
            </div>
          </section>

          <section className="themed-card space-y-2 p-4">
            <h2 className="text-base font-semibold">Riwayat Transaksi ({snap?.transactions.length ?? 0})</h2>
            <div className="space-y-1.5 text-xs">
              {(snap?.transactions ?? []).slice(0, 15).map((tx) => (
                <div key={tx.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--bg-elevated)] px-3 py-2">
                  <div>
                    <p className="font-semibold">{tx.category} · {tx.accountName}</p>
                    {tx.description && <p className="text-[var(--text-secondary)]">{tx.description}</p>}
                  </div>
                  <span className={`font-mono-num font-bold ${tx.kind === 'income' ? 'text-[var(--success)]' : 'text-[var(--danger)]'}`}>
                    {tx.kind === 'income' ? '+' : '-'}{tx.amount.toLocaleString('id-ID')}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </section>
      </div>
    </div>
  );
}
