import assert from 'node:assert/strict';
import test from 'node:test';
import { closeDb, initDatabase } from '../db/connection.ts';
import { createFinanceEntry, financeReport, recordFinanceBill, removeFinanceEntry, writeFinanceBudget } from '../finance/ledger.ts';
import { createOrUpdateWorkspaceDoc, deleteWorkspaceDoc } from '../services/phase3-docs-io.service.ts';

const personal = { book: 'personal', currency: 'USD', month: '2031-01' };
const example = { ...personal, category: 'Kebutuhan', date: '2031-01-14', note: 'Catatan fixture' };

test('local finance keeps separate currency and capital books and calculates in exact minor units', (t) => {
  initDatabase(':memory:');
  t.after(closeDb);
  const add = (fields: Record<string, unknown>) => createFinanceEntry({ ...example, requestId: crypto.randomUUID(), ...fields });
  add({ kind: 'income', amount: '0.1' });
  add({ kind: 'income', amount: '0,20' });
  add({ kind: 'expense', amount: '0.29', category: 'kebutuhan' });
  add({ kind: 'income', amount: '100', book: 'trading' });
  add({ kind: 'income', amount: '125000', currency: 'IDR' });
  add({ kind: 'income', amount: '500', date: '2031-02-01' });
  writeFinanceBudget({ ...personal, amount: '0.40', category: 'Kebutuhan' });
  const result = financeReport(personal);
  assert.equal(result.incomeMinor, '30');
  assert.equal(result.expenseMinor, '29');
  assert.equal(result.netMinor, '1');
  assert.deepEqual(result.budgets, [{ category: 'Kebutuhan', amountMinor: '40', spentMinor: '29' }]);
  assert.equal(financeReport({ ...personal, book: 'trading' }).incomeMinor, '10000');
  assert.equal(financeReport({ ...personal, currency: 'IDR' }).incomeMinor, '125000');
  assert.equal(financeReport({ ...personal, month: '2031-02' }).incomeMinor, '50000');
});

test('planned bills are separate from cash flow until recorded, with stable replay and receipt links', (t) => {
  initDatabase(':memory:');
  t.after(closeDb);
  const doc = createOrUpdateWorkspaceDoc({ title: 'Bukti fixture', contentMd: 'Lampiran sintetis' });
  const fields = { ...example, kind: 'bill', amount: '20.45', documentId: doc.id, requestId: crypto.randomUUID() };
  const bill = createFinanceEntry(fields);
  assert.equal(createFinanceEntry(fields).id, bill.id);
  assert.equal(financeReport(personal).plannedMinor, '2045');
  assert.equal(financeReport(personal).expenseMinor, '0');
  assert.deepEqual(bill.document, { id: doc.id, title: doc.title });
  assert.throws(() => createFinanceEntry({ ...fields, amount: '21' }), { status: 409 });
  const posted = recordFinanceBill(bill.id, { date: '2031-02-01' });
  assert.equal(posted.dueOn, '2031-01-14');
  assert.deepEqual(recordFinanceBill(bill.id, { date: '2031-02-01' }), posted);
  assert.deepEqual(createFinanceEntry(fields), posted);
  assert.throws(() => recordFinanceBill(bill.id, { date: '2031-02-02' }), { status: 409 });
  assert.equal(financeReport(personal).plannedMinor, '0');
  assert.equal(financeReport({ ...personal, month: '2031-02' }).netMinor, '-2045');
  deleteWorkspaceDoc(doc.id);
  assert.equal(financeReport({ ...personal, month: '2031-02' }).entries[0].document, null);
  assert.equal(removeFinanceEntry(bill.id), true);
});

test('finance rejects malformed dates, numeric precision and unsaved document references', (t) => {
  initDatabase(':memory:');
  t.after(closeDb);
  const request = { ...example, requestId: crypto.randomUUID(), kind: 'expense', amount: '100' };
  assert.throws(() => createFinanceEntry({ ...request, date: '2031-02-29' }), { status: 400 });
  assert.throws(() => createFinanceEntry({ ...request, amount: '1.001' }), { status: 400 });
  assert.throws(() => createFinanceEntry({ ...request, currency: 'IDR', amount: '0.01' }), { status: 400 });
  assert.throws(() => createFinanceEntry({ ...request, documentId: 'missing_doc' }), { status: 404 });
  assert.throws(() => createFinanceEntry({ ...request, documentId: '' }), { status: 400 });
  assert.equal(financeReport(personal).entries.length, 0);
});
