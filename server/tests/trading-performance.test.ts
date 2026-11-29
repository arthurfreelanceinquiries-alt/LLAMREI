import assert from 'node:assert/strict';
import test from 'node:test';
import { closeDb, getDb, initDatabase } from '../db/connection.ts';
import { createTradingJournalEntry, getTradingJournalState } from '../services/trading-journal.service.ts';

const entry = { symbol: 'FIXTURE', direction: 'buy', session: 'london', entryPrice: 100 } as const;

test('journal examples stay visible and never populate realized performance', (t) => {
  initDatabase(':memory:');
  t.after(closeDb);
  const { entries, performance, stats } = getTradingJournalState();
  assert.equal(entries.length, 2);
  assert.ok(entries.every(({ source }) => source === 'example'));
  assert.equal(stats.totalTrades, 0);
  assert.equal(performance.examples, 2);
  assert.equal(performance.realizedPnlUsd, null);
  assert.equal(performance.expectancyUsd, null);
  assert.equal(performance.maxDrawdownUsd, null);
  assert.equal(performance.profitFactor, null);
});

test('closed PnL drives expectancy, profit factor, drawdown and breakdowns in journal order', (t) => {
  const db = initDatabase(':memory:');
  t.after(closeDb);
  for (const pnlUsd of [150, -50, -40, 60]) {
    const saved = createTradingJournalEntry({
      ...entry, pnlUsd, outcome: pnlUsd < 0 ? 'loss' : 'win',
      session: pnlUsd === 60 ? 'tokyo' : 'london', setupReason: 'Uji Koral',
    });
    assert.ok(saved.entry);
  }
  createTradingJournalEntry({ ...entry, outcome: 'open', pnlUsd: 990 });
  createTradingJournalEntry({ ...entry, outcome: 'loss' });
  db.prepare(`INSERT INTO trading_journal_entries (id, symbol, direction, session, entry_price, outcome)
    VALUES ('journal_fixture_old_zero', 'FIXTURE', 'buy', 'london', 110, 'win')`).run();
  const { stats, performance } = getTradingJournalState();
  assert.equal(stats.totalTrades, 7);
  assert.equal(stats.closedTrades, 6);
  assert.deepEqual(performance, {
    examples: 2, realizedTrades: 4, incompleteTrades: 2, realizedPnlUsd: 120,
    expectancyUsd: 30, profitFactor: 2.33, maxDrawdownUsd: 90,
    bySession: [{ label: 'london', trades: 3, pnlUsd: 60 }, { label: 'tokyo', trades: 1, pnlUsd: 60 }],
    bySetup: [{ label: 'Uji Koral', trades: 4, pnlUsd: 120 }],
  });
});

test('explicit zero, single-sided ratios and retry identities remain distinct', (t) => {
  initDatabase(':memory:');
  t.after(closeDb);
  const request = { ...entry, outcome: 'breakeven' as const, pnlUsd: 0, requestId: crypto.randomUUID() };
  const saved = createTradingJournalEntry(request);
  assert.equal(saved.entry?.pnl_recorded, 1);
  assert.equal(createTradingJournalEntry(request).entry?.id, saved.entry?.id);
  assert.equal(createTradingJournalEntry({ ...request, pnlUsd: 2 }).status, 409);
  assert.equal(createTradingJournalEntry({ ...entry, entryPrice: Number.POSITIVE_INFINITY }).ok, false);
  const report = getTradingJournalState().performance;
  assert.equal(report.realizedTrades, 1);
  assert.equal(report.realizedPnlUsd, 0);
  assert.equal(report.profitFactor, null);
  assert.equal(report.maxDrawdownUsd, 0);
  assert.equal(getDb().prepare("SELECT COUNT(*) AS count FROM trading_journal_entries WHERE symbol = 'FIXTURE'").get()?.count, 1);
});
