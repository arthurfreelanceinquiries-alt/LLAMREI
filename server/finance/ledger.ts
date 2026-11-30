import { createHash } from 'node:crypto';
import { financeBooks, financeCurrencies, type FinanceBook, type FinanceCurrency, type FinanceEntry, type FinanceReport, type FinanceScope } from '../../shared/finance.ts';
import { getDb, todayWibIsoDate } from '../db/connection.ts';
import { HttpBadRequestError } from '../lib/http.ts';

interface FinanceEntryRow {
  id: string;
  kind: FinanceEntry['kind'];
  state: FinanceEntry['state'];
  recorded_on: string;
  due_on: string | null;
  category: string;
  amount_minor: bigint;
  note: string;
  document_id: string | null;
  document_title: string | null;
}

const entryWithDocument = `SELECT e.id, e.kind, e.state, e.recorded_on, e.due_on, e.category,
  e.amount_minor, e.note, d.id AS document_id, d.title AS document_title
  FROM finance_entries e LEFT JOIN workspace_docs d ON e.document_id = d.id`;

function asObject(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new HttpBadRequestError(400, 'Data pencatatan tidak valid.');
  return raw as Record<string, unknown>;
}

function scopeFor(input: Record<string, unknown>): FinanceScope {
  const book = input.book as FinanceBook;
  const currency = input.currency as FinanceCurrency;
  const month = input.month ?? todayWibIsoDate().slice(0, 7);
  if (!financeBooks.includes(book) || !financeCurrencies.includes(currency) ||
      typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new HttpBadRequestError(400, 'Pilih buku, mata uang dan bulan yang valid.');
  }
  return { book, currency, month };
}

function entryDate(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new HttpBadRequestError(400, 'Pilih tanggal pencatatan yang valid.');
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new HttpBadRequestError(400, 'Pilih tanggal pencatatan yang valid.');
  return value;
}

function categoryFor(value: unknown): { name: string; key: string } {
  if (typeof value !== 'string' || !value.trim() || value.length > 100) throw new HttpBadRequestError(400, 'Isi kategori hingga 100 karakter.');
  const name = value.normalize('NFKC').trim().replace(/\s+/g, ' ');
  return { name, key: name.toLocaleLowerCase('id-ID') };
}

function minorUnits(value: unknown, currency: FinanceCurrency): bigint {
  const shape = currency === 'IDR' ? /^\d{1,12}$/ : /^\d{1,12}(?:[.,]\d{1,2})?$/;
  if (typeof value !== 'string' || !shape.test(value.trim())) throw new HttpBadRequestError(400, 'Masukkan nominal yang valid tanpa pemisah ribuan.');
  const [units, fraction = ''] = value.trim().split(/[.,]/);
  return currency === 'IDR' ? BigInt(units) : (BigInt(units) * 100n) + BigInt(fraction.padEnd(2, '0'));
}

function toEntry(row: FinanceEntryRow): FinanceEntry {
  return {
    id: row.id, kind: row.kind, state: row.state, recordedOn: row.recorded_on, dueOn: row.due_on,
    category: row.category, amountMinor: row.amount_minor.toString(), note: row.note,
    document: row.document_id && row.document_title ? { id: row.document_id, title: row.document_title } : null,
  };
}

function getEntry(id: string): FinanceEntry {
  const statement = getDb().prepare(`${entryWithDocument} WHERE e.id = ?`);
  statement.setReadBigInts(true);
  const row = statement.get(id) as unknown as FinanceEntryRow | undefined;
  if (!row) throw new HttpBadRequestError(404, 'Catatan keuangan tidak ditemukan.');
  return toEntry(row);
}

export function financeReport(raw: unknown): FinanceReport {
  const scope = scopeFor(asObject(raw));
  const { book, currency, month } = scope;
  const from = `${month}-01`;
  const to = `${month}-31`;
  const db = getDb();
  const amounts = db.prepare(`SELECT
      COALESCE(SUM(amount_minor) FILTER (WHERE state = 'recorded' AND kind = 'income'), 0) AS income,
      COALESCE(SUM(amount_minor) FILTER (WHERE state = 'recorded' AND kind IN ('expense', 'bill')), 0) AS expense,
      COALESCE(SUM(amount_minor) FILTER (WHERE state = 'planned'), 0) AS planned
    FROM finance_entries WHERE book = ? AND currency = ? AND recorded_on BETWEEN ? AND ?`);
  amounts.setReadBigInts(true);
  const totals = amounts.get(book, currency, from, to) as { income: bigint; expense: bigint; planned: bigint };
  const entries = db.prepare(`${entryWithDocument}
    WHERE e.book = ? AND e.currency = ? AND e.recorded_on BETWEEN ? AND ?
    ORDER BY e.recorded_on DESC, e.rowid DESC LIMIT 200`);
  entries.setReadBigInts(true);
  const budgets = db.prepare(`SELECT b.category, b.amount_minor,
      COALESCE(SUM(e.amount_minor), 0) AS spent_minor
    FROM finance_budgets b LEFT JOIN finance_entries e
      ON e.book = b.book AND e.currency = b.currency AND e.category_key = b.category_key
      AND e.state = 'recorded' AND e.kind IN ('expense', 'bill') AND e.recorded_on BETWEEN ? AND ?
    WHERE b.book = ? AND b.currency = ? AND b.month = ? GROUP BY b.category_key ORDER BY b.category_key`);
  budgets.setReadBigInts(true);
  return {
    ...scope, incomeMinor: totals.income.toString(), expenseMinor: totals.expense.toString(),
    netMinor: (totals.income - totals.expense).toString(), plannedMinor: totals.planned.toString(),
    entries: (entries.all(book, currency, from, to) as unknown as FinanceEntryRow[]).map(toEntry),
    budgets: (budgets.all(from, to, book, currency, month) as Array<{ category: string; amount_minor: bigint; spent_minor: bigint }>)
      .map(({ category, amount_minor, spent_minor }) => ({ category, amountMinor: amount_minor.toString(), spentMinor: spent_minor.toString() })),
  };
}

export function createFinanceEntry(raw: unknown): FinanceEntry {
  const input = asObject(raw);
  const { book, currency } = scopeFor(input);
  const id = input.requestId;
  const kind = input.kind;
  if (typeof id !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id) ||
      (kind !== 'income' && kind !== 'expense' && kind !== 'bill')) throw new HttpBadRequestError(400, 'Jenis catatan keuangan tidak valid.');
  const recordedOn = entryDate(input.date);
  const category = categoryFor(input.category);
  const amount = minorUnits(input.amount, currency);
  if (amount <= 0n) throw new HttpBadRequestError(400, 'Nominal catatan harus lebih besar dari nol.');
  const note = input.note ?? '';
  if (typeof note !== 'string' || note.length > 2_000) throw new HttpBadRequestError(400, 'Catatan maksimum 2.000 karakter.');
  const documentId = input.documentId ?? null;
  if (documentId !== null && (typeof documentId !== 'string' || !documentId)) throw new HttpBadRequestError(400, 'Identitas dokumen tidak valid.');
  const db = getDb();
  const hash = createHash('sha256').update(JSON.stringify([book, currency, kind, recordedOn, category, amount.toString(), note, documentId])).digest('hex');
  const replay = db.prepare('SELECT request_hash FROM finance_entries WHERE id = ?').get(id);
  if (replay) {
    if (replay.request_hash !== hash) throw new HttpBadRequestError(409, 'Permintaan catatan sudah dipakai untuk rincian berbeda.');
    return getEntry(id);
  }
  if (documentId && !db.prepare('SELECT id FROM workspace_docs WHERE id = ?').get(documentId)) {
    throw new HttpBadRequestError(404, 'Dokumen bukti tidak tersedia.');
  }
  db.prepare(`INSERT INTO finance_entries
    (id, book, currency, kind, state, recorded_on, due_on, category, category_key, amount_minor, note, document_id, request_hash)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`)
    .run(id, book, currency, kind, kind === 'bill' ? 'planned' : 'recorded', recordedOn, kind === 'bill' ? recordedOn : null,
      category.name, category.key, amount, note, documentId, hash);
  const written = db.prepare('SELECT request_hash FROM finance_entries WHERE id = ?').get(id);
  if (written?.request_hash !== hash) throw new HttpBadRequestError(409, 'Permintaan catatan sudah dipakai untuk rincian berbeda.');
  return getEntry(id);
}

export function recordFinanceBill(id: string, raw: unknown): FinanceEntry {
  const { date } = asObject(raw);
  const on = entryDate(date);
  const update = getDb().prepare("UPDATE finance_entries SET state = 'recorded', recorded_on = ? WHERE id = ? AND kind = 'bill' AND state = 'planned'").run(on, id);
  const entry = getEntry(id);
  if (!update.changes && (entry.kind !== 'bill' || entry.recordedOn !== on)) throw new HttpBadRequestError(409, 'Tagihan sudah berubah. Muat ulang catatan.');
  return entry;
}

export function writeFinanceBudget(raw: unknown): void {
  const input = asObject(raw);
  const { book, currency, month } = scopeFor(input);
  const category = categoryFor(input.category);
  const amount = minorUnits(input.amount, currency);
  getDb().prepare(`INSERT INTO finance_budgets (book, currency, month, category_key, category, amount_minor)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(book, currency, month, category_key)
    DO UPDATE SET category = excluded.category, amount_minor = excluded.amount_minor`).run(book, currency, month, category.key, category.name, amount);
}

export function removeFinanceEntry(id: string): boolean {
  return Boolean(getDb().prepare('DELETE FROM finance_entries WHERE id = ?').run(id).changes);
}
