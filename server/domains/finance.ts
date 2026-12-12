import type {
  FinanceAccount,
  FinanceAccountKind,
  FinanceBill,
  FinanceBillStatus,
  FinanceBudgetStatus,
  FinanceSnapshot,
  FinanceTransaction,
  FinanceTransactionKind,
} from '../../shared/domains.ts';
import { getDb, todayWibIsoDate } from '../db/connection.ts';
import { HttpBadRequestError } from '../lib/http.ts';

const ACCOUNT_KINDS = new Set<FinanceAccountKind>(['cash', 'bank', 'ewallet', 'savings', 'trading_capital']);
const TX_KINDS = new Set<FinanceTransactionKind>(['income', 'expense', 'transfer']);
const BILL_STATUSES = new Set<FinanceBillStatus>(['upcoming', 'paid', 'overdue']);

interface AccountRow {
  id: string;
  name: string;
  kind: FinanceAccountKind;
  currency: string;
  balance: number;
  is_trading_capital: number;
  updated_at: string;
}

interface TransactionRow {
  id: string;
  account_id: string;
  account_name: string;
  is_trading_capital: number;
  kind: FinanceTransactionKind;
  category: string;
  amount: number;
  description: string;
  occurred_at: string;
  month_wib: string;
  receipt_ref: string;
  created_at: string;
}

function currentMonthWib(): string {
  return todayWibIsoDate().slice(0, 7);
}

export function getFinanceSnapshot(monthWib = currentMonthWib()): FinanceSnapshot {
  if (!/^\d{4}-\d{2}$/.test(monthWib)) {
    throw new HttpBadRequestError(400, 'Format bulan harus YYYY-MM.');
  }
  const db = getDb();
  const accountsRaw = db
    .prepare('SELECT * FROM finance_accounts ORDER BY is_trading_capital ASC, name ASC')
    .all() as unknown as AccountRow[];

  const accounts: FinanceAccount[] = accountsRaw.map((a) => ({
    id: a.id,
    name: a.name,
    kind: a.kind,
    currency: a.currency,
    balance: Math.round(a.balance * 100) / 100,
    isTradingCapital: a.is_trading_capital === 1 || a.kind === 'trading_capital',
    readOnly: true,
    updatedAt: a.updated_at,
  }));

  // Strict separation between living cash accounts and trading capital
  const livingLiquidBalance = Math.round(
    accounts.filter((a) => !a.isTradingCapital).reduce((sum, a) => sum + a.balance, 0) * 100,
  ) / 100;
  const tradingCapitalBalance = Math.round(
    accounts.filter((a) => a.isTradingCapital).reduce((sum, a) => sum + a.balance, 0) * 100,
  ) / 100;

  const txRows = db
    .prepare(
      `SELECT t.*, a.name AS account_name, a.is_trading_capital AS is_trading_capital
       FROM finance_transactions t
       JOIN finance_accounts a ON a.id = t.account_id
       WHERE t.month_wib = ?
       ORDER BY t.occurred_at DESC, t.rowid DESC
       LIMIT 120`,
    )
    .all(monthWib) as unknown as TransactionRow[];

  const transactions: FinanceTransaction[] = txRows.map((t) => ({
    id: t.id,
    accountId: t.account_id,
    accountName: t.account_name,
    isTradingCapital: t.is_trading_capital === 1,
    kind: t.kind,
    category: t.category,
    amount: t.amount,
    description: t.description,
    occurredAt: t.occurred_at,
    monthWib: t.month_wib,
    receiptRef: t.receipt_ref,
    createdAt: t.created_at,
  }));

  const livingTx = transactions.filter((t) => !t.isTradingCapital);
  const monthlyIncome = Math.round(livingTx.filter((t) => t.kind === 'income').reduce((s, t) => s + t.amount, 0) * 100) / 100;
  const monthlyExpense = Math.round(livingTx.filter((t) => t.kind === 'expense').reduce((s, t) => s + t.amount, 0) * 100) / 100;
  const monthlyNetCashFlow = Math.round((monthlyIncome - monthlyExpense) * 100) / 100;

  const budgetRows = db
    .prepare('SELECT id, month_wib, category, limit_amount FROM finance_budgets WHERE month_wib = ? ORDER BY category ASC')
    .all(monthWib) as Array<{ id: string; month_wib: string; category: string; limit_amount: number }>;

  const budgets: FinanceBudgetStatus[] = budgetRows.map((b) => {
    const spentAmount = Math.round(
      livingTx
        .filter((t) => t.kind === 'expense' && t.category.toLowerCase() === b.category.toLowerCase())
        .reduce((s, t) => s + t.amount, 0) * 100,
    ) / 100;
    const utilizationPercent = b.limit_amount > 0 ? Math.round((spentAmount / b.limit_amount) * 100) : null;
    return {
      id: b.id,
      monthWib: b.month_wib,
      category: b.category,
      limitAmount: b.limit_amount,
      spentAmount,
      utilizationPercent,
    };
  });

  const billRows = db
    .prepare('SELECT * FROM finance_bills ORDER BY CASE status WHEN \'overdue\' THEN 0 WHEN \'upcoming\' THEN 1 ELSE 2 END, due_at ASC')
    .all() as Array<{
    id: string;
    title: string;
    amount: number;
    due_at: string;
    status: FinanceBillStatus;
    account_id: string | null;
    created_at: string;
  }>;

  const bills: FinanceBill[] = billRows.map((b) => ({
    id: b.id,
    title: b.title,
    amount: b.amount,
    dueAt: b.due_at,
    status: b.status,
    accountId: b.account_id,
    createdAt: b.created_at,
  }));

  return {
    monthWib,
    livingLiquidBalance,
    tradingCapitalBalance,
    monthlyIncome,
    monthlyExpense,
    monthlyNetCashFlow,
    accounts,
    transactions,
    budgets,
    bills,
  };
}

export function createFinanceAccount(input: {
  name: string;
  kind: FinanceAccountKind;
  currency?: string;
  balance?: number;
  isTradingCapital?: boolean;
}): FinanceAccount {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 100) throw new HttpBadRequestError(400, 'Nama akun keuangan wajib diisi.');
  if (!ACCOUNT_KINDS.has(input.kind)) throw new HttpBadRequestError(400, 'Jenis akun keuangan tidak valid.');
  const balance = Number(input.balance ?? 0);
  if (!Number.isFinite(balance)) throw new HttpBadRequestError(400, 'Saldo awal harus berupa angka.');
  const isTradingCapital = input.kind === 'trading_capital' || input.isTradingCapital === true ? 1 : 0;
  const currency = (input.currency ?? (isTradingCapital ? 'USD' : 'IDR')).trim().toUpperCase().slice(0, 8) || 'IDR';
  const id = `facc_${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();

  getDb()
    .prepare(
      `INSERT INTO finance_accounts (id, name, kind, currency, balance, is_trading_capital, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, name, input.kind, currency, balance, isTradingCapital, now);

  return getFinanceSnapshot().accounts.find((a) => a.id === id)!;
}

export function createFinanceTransaction(input: {
  accountId: string;
  kind: FinanceTransactionKind;
  category: string;
  amount: number;
  description?: string;
  occurredAt?: string;
  receiptRef?: string;
}): FinanceTransaction {
  if (typeof input.accountId !== 'string' || !input.accountId.trim()) {
    throw new HttpBadRequestError(400, 'Akun keuangan wajib dipilih.');
  }
  if (!TX_KINDS.has(input.kind)) throw new HttpBadRequestError(400, 'Jenis transaksi harus income, expense, atau transfer.');
  const category = typeof input.category === 'string' ? input.category.trim() : '';
  if (!category || category.length > 64) throw new HttpBadRequestError(400, 'Kategori transaksi wajib diisi.');
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount < 0) throw new HttpBadRequestError(400, 'Nominal transaksi tidak boleh negatif.');

  const db = getDb();
  const account = db.prepare('SELECT id, balance FROM finance_accounts WHERE id = ?').get(input.accountId.trim()) as
    | { id: string; balance: number }
    | undefined;
  if (!account) throw new HttpBadRequestError(404, 'Akun keuangan tidak ditemukan.');

  let occurredAt = new Date().toISOString();
  if (input.occurredAt !== undefined && input.occurredAt !== '') {
    if (typeof input.occurredAt !== 'string') {
      throw new HttpBadRequestError(400, 'Format tanggal transaksi tidak valid.');
    }
    const raw = input.occurredAt.trim();
    const ymd = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (ymd) {
      const [y, m, d] = [Number(ymd[1]), Number(ymd[2]), Number(ymd[3])];
      const cal = new Date(Date.UTC(y, m - 1, d));
      if (cal.getUTCFullYear() !== y || cal.getUTCMonth() + 1 !== m || cal.getUTCDate() !== d) {
        throw new HttpBadRequestError(400, 'Tanggal transaksi tidak valid secara kalender.');
      }
    }
    const parsedMs = Date.parse(raw);
    if (!Number.isFinite(parsedMs)) {
      throw new HttpBadRequestError(400, 'Format tanggal transaksi tidak valid.');
    }
    occurredAt = new Date(parsedMs).toISOString();
  }
  const monthWib = todayWibIsoDate(new Date(occurredAt)).slice(0, 7);
  const id = `ftx_${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const delta = input.kind === 'income' ? amount : input.kind === 'expense' ? -amount : 0;

  db.exec('SAVEPOINT finance_tx');
  try {
    db.prepare(
      `INSERT INTO finance_transactions (id, account_id, kind, category, amount, description, occurred_at, month_wib, receipt_ref, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      account.id,
      input.kind,
      category,
      amount,
      (input.description ?? '').trim().slice(0, 300),
      occurredAt,
      monthWib,
      (input.receiptRef ?? '').trim().slice(0, 120),
      now,
    );
    if (delta !== 0) {
      db.prepare('UPDATE finance_accounts SET balance = balance + ?, updated_at = ? WHERE id = ?').run(delta, now, account.id);
    }
    db.exec('RELEASE finance_tx');
  } catch (err) {
    db.exec('ROLLBACK TO finance_tx; RELEASE finance_tx');
    throw err;
  }

  return getFinanceSnapshot(monthWib).transactions.find((t) => t.id === id)!;
}

export function upsertFinanceBudget(input: { monthWib?: string; category: string; limitAmount: number }): FinanceBudgetStatus {
  const monthWib = input.monthWib?.trim() || currentMonthWib();
  if (!/^\d{4}-\d{2}$/.test(monthWib)) throw new HttpBadRequestError(400, 'Format bulan anggaran harus YYYY-MM.');
  const category = typeof input.category === 'string' ? input.category.trim() : '';
  if (!category || category.length > 64) throw new HttpBadRequestError(400, 'Kategori anggaran wajib diisi.');
  const limitAmount = Number(input.limitAmount);
  if (!Number.isFinite(limitAmount) || limitAmount < 0) throw new HttpBadRequestError(400, 'Batas anggaran harus >= 0.');

  const id = `fbud_${crypto.randomUUID().slice(0, 8)}`;
  getDb()
    .prepare(
      `INSERT INTO finance_budgets (id, month_wib, category, limit_amount)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(month_wib, category) DO UPDATE SET limit_amount = excluded.limit_amount`,
    )
    .run(id, monthWib, category, limitAmount);

  return getFinanceSnapshot(monthWib).budgets.find((b) => b.category.toLowerCase() === category.toLowerCase())!;
}

export function createFinanceBill(input: {
  title: string;
  amount: number;
  dueAt: string;
  accountId?: string | null;
}): FinanceBill {
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title) throw new HttpBadRequestError(400, 'Judul tagihan wajib diisi.');
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount < 0) throw new HttpBadRequestError(400, 'Nominal tagihan harus >= 0.');
  if (!input.dueAt || !Number.isFinite(Date.parse(input.dueAt))) {
    throw new HttpBadRequestError(400, 'Tanggal jatuh tempo tagihan tidak valid.');
  }
  const accountId = typeof input.accountId === 'string' && input.accountId.trim() ? input.accountId.trim() : null;
  if (accountId) {
    const accExists = getDb().prepare('SELECT 1 FROM finance_accounts WHERE id = ?').get(accountId);
    if (!accExists) throw new HttpBadRequestError(404, 'Akun keuangan untuk tagihan tidak ditemukan.');
  }
  const id = `fbill_${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO finance_bills (id, title, amount, due_at, status, account_id, created_at)
       VALUES (?, ?, ?, ?, 'upcoming', ?, ?)`,
    )
    .run(id, title.slice(0, 160), amount, new Date(input.dueAt).toISOString(), accountId, now);

  return getFinanceSnapshot().bills.find((b) => b.id === id)!;
}

export function updateFinanceBillStatus(id: string, status: FinanceBillStatus): FinanceBill {
  if (!BILL_STATUSES.has(status)) throw new HttpBadRequestError(400, 'Status tagihan tidak valid.');
  const info = getDb().prepare('UPDATE finance_bills SET status = ? WHERE id = ?').run(status, id);
  if (!info.changes) throw new HttpBadRequestError(404, 'Tagihan tidak ditemukan.');
  return getFinanceSnapshot().bills.find((b) => b.id === id)!;
}
