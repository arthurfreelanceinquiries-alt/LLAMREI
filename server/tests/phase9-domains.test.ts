import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import { calculatePositionRisk } from '../../shared/trading-calc.ts';
import { closeDb, getDb, initDatabase } from '../db/connection.ts';
import {
  createAcademicAssignment,
  createAcademicCourse,
  createAcademicSource,
  formatApa7Citation,
  formatApa7InText,
  getAcademicSnapshot,
  lookupAndSaveDoiFromCrossref,
  saveAcademicChapter,
} from '../domains/academic.ts';
import { createCrmInteraction, getCrmSnapshot, updateCrmInteractionStatus } from '../domains/crm.ts';
import {
  createFinanceAccount,
  createFinanceBill,
  createFinanceTransaction,
  getFinanceSnapshot,
  updateFinanceBillStatus,
  upsertFinanceBudget,
} from '../domains/finance.ts';
import { analyzeLocalDocument, listSavedResearchFindings, runVerifiableResearchQuery } from '../domains/research.ts';
import {
  createLifeOsCustomMetric,
  createLifeOsReview,
  getLifeOsExtrasSnapshot,
  logLifeOsCustomMetric,
} from '../services/lifeos.service.ts';
import {
  createTradingJournalEntry,
  exportTradingJournalCsv,
  getTradingJournalState,
  importTradingJournalCsv,
} from '../services/trading-journal.service.ts';

function setupEnv(t: test.TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llamrei-phase9-'));
  const dbPath = path.join(dir, 'db.sqlite');
  process.env.LLAMREI_DISABLE_LIBSECRET = '1';
  process.env.LLAMREI_VAULT_DIR = dir;
  initDatabase(dbPath);
  t.after(() => {
    closeDb();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, dbPath };
}

function buildMinimalZipBuffer(entries: Array<{ name: string; content: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const compressed = zlib.deflateRawSync(entry.content);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(8, 8); // deflate
    lh.writeUInt32LE(compressed.length, 18);
    lh.writeUInt32LE(entry.content.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);

    localParts.push(lh, nameBuf, compressed);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(compressed.length, 20);
    cd.writeUInt32LE(entry.content.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    cdParts.push(cd, nameBuf);

    offset += lh.length + nameBuf.length + compressed.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

test('Trading Pro calculates position risk, equity curve, max drawdown, expectancy, profit factor, and imports CSV safely', (t) => {
  setupEnv(t);
  getDb().prepare('DELETE FROM trading_journal_entries').run();

  const risk = calculatePositionRisk({
    accountBalance: 2000,
    riskPercent: 1,
    entryPrice: 2650,
    stopLossPrice: 2645,
    contractSize: 100,
  });
  assert.deepEqual(risk, { riskAmount: 20, stopDistance: 5, suggestedUnits: 4, suggestedLots: 0.04 });
  assert.equal(calculatePositionRisk({ accountBalance: 2000, riskPercent: 1, entryPrice: 2650, stopLossPrice: 2650 }), null);

  createTradingJournalEntry({ symbol: 'XAUUSD', direction: 'buy', session: 'london', entryPrice: 2640, rMultiple: 2, pnlUsd: 200, outcome: 'win', emotion: 'calm' });
  const noLossStats = getTradingJournalState(1000).stats;
  assert.equal(noLossStats.profitFactor, null); // Never invent 999 or Infinity when grossLossUsd === 0

  createTradingJournalEntry({ symbol: 'XAUUSD', direction: 'sell', session: 'new_york', entryPrice: 2660, rMultiple: -1, pnlUsd: -100, outcome: 'loss', emotion: 'fomo' });
  createTradingJournalEntry({ symbol: 'EURUSD', direction: 'buy', session: 'london', entryPrice: 1.08, rMultiple: 1.5, pnlUsd: 150, outcome: 'win', emotion: 'focused' });

  const state = getTradingJournalState(1000);
  assert.equal(state.stats.closedTrades, 3);
  assert.equal(state.stats.grossProfitUsd, 350);
  assert.equal(state.stats.grossLossUsd, 100);
  assert.equal(state.stats.profitFactor, 3.5);
  assert.equal(state.stats.maxDrawdownUsd, 100);
  assert.equal(state.stats.expectancyR, 0.83);
  assert.equal(state.stats.equityCurve.length, 3);
  assert.equal(state.stats.equityCurve[2].cumulativePnlUsd, 250);
  assert.equal(state.stats.sessionBreakdown.find((s) => s.session === 'london')?.trades, 2);

  const csvRes = importTradingJournalCsv(
    'symbol,direction,session,entry_price,r_multiple,pnl_usd,outcome,emotion\nGBPUSD,buy,london,1.27,1.2,120,win,calm\n=BAD,buy,london,1.0,0,0,open,calm',
  );
  assert.equal(csvRes.ok, true);
  assert.equal(csvRes.importedCount, 2);
});

test('Academic OS manages chapters, deterministic APA 7th citations, DOI verification, and unfabricated course grades', async (t) => {
  setupEnv(t);

  saveAcademicChapter({ chapterNumber: 1, title: 'Pendahuluan', status: 'approved', wordCount: 2500, targetWords: 2500 });
  saveAcademicChapter({ chapterNumber: 4, title: 'Hasil & Pembahasan MRA', status: 'drafting', wordCount: 1500, targetWords: 5500 });
  const snap1 = getAcademicSnapshot();
  assert.equal(snap1.totalWords, 4000);
  assert.equal(snap1.totalTargetWords, 8000);
  assert.equal(snap1.chapterProgressPercent, 50);

  assert.equal(formatApa7InText('Colline, F.', 2024), '(Colline, 2024)');
  assert.equal(formatApa7InText('Colline, F. & Reezan, A.', 2025), '(Colline & Reezan, 2025)');
  assert.equal(formatApa7InText('A, B.; C, D.; E, F.', 2026), '(A et al., 2026)');
  assert.ok(formatApa7Citation({ authors: 'Hayes, A. F.', year: 2022, title: 'Introduction to Moderation Analysis', doi: '10.1000/hayes' }).includes('https://doi.org/10.1000/hayes'));

  await assert.rejects(() => lookupAndSaveDoiFromCrossref('not-a-doi'), /Format DOI tidak valid/);

  const verified = await lookupAndSaveDoiFromCrossref('10.1000/test-doi', {
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({
          message: {
            title: ['Hedonic Buying and Self-Control'],
            author: [{ given: 'Jane', family: 'Doe' }, { given: 'John', family: 'Smith' }],
            'container-title': ['Journal of Consumer Studies'],
            volume: '12',
            issue: '3',
            page: '44-61',
            published: { 'date-parts': [[2025]] },
          },
        }),
        { status: 200 },
      )) as typeof fetch,
  });
  assert.equal(verified.verificationStatus, 'crossref_verified');
  assert.equal(verified.year, 2025);
  assert.ok(verified.apa7Citation.includes('Journal of Consumer Studies'));

  const course = createAcademicCourse({ code: 'MGT401', name: 'Metodologi Riset', credits: 3, semester: '2026-1', targetGrade: 'A' });
  assert.equal(course.weightedScorePercent, null); // Ungraded -> null, never fabricated
  createAcademicAssignment({ courseId: course.id, title: 'UTS', weightPercent: 40, score: 85, maxScore: 100, status: 'graded' });
  createAcademicAssignment({ courseId: course.id, title: 'UAS', weightPercent: 60, score: null, status: 'pending' });
  const updatedCourse = getAcademicSnapshot().courses.find((c) => c.id === course.id)!;
  assert.equal(updatedCourse.weightedScorePercent, 85);
  assert.equal(updatedCourse.gradedWeightPercent, 40);

  const manualSrc = createAcademicSource({ authors: 'Baron, R. M. & Kenny, D. A.', year: 1986, title: 'Moderator-Mediator Variable Distinction' });
  assert.equal(manualSrc.verificationStatus, 'manual');
});

test('Personal Finance isolates living accounts from trading capital and computes budgets/cashflow accurately', (t) => {
  setupEnv(t);

  const living = createFinanceAccount({ name: 'Rekening Harian', kind: 'bank', currency: 'IDR', balance: 5_000_000 });
  const trading = createFinanceAccount({ name: 'Broker XAU', kind: 'trading_capital', currency: 'USD', balance: 1500 });

  createFinanceTransaction({ accountId: living.id, kind: 'income', category: 'Gaji/Freelance', amount: 2_000_000, occurredAt: new Date().toISOString() });
  createFinanceTransaction({ accountId: living.id, kind: 'expense', category: 'Konsumsi', amount: 750_000, occurredAt: new Date().toISOString() });
  createFinanceTransaction({ accountId: trading.id, kind: 'expense', category: 'Komisi', amount: 50, occurredAt: new Date().toISOString() });

  assert.throws(() => createFinanceTransaction({ accountId: living.id, kind: 'expense', category: 'Test', amount: -10 }), /tidak boleh negatif/);

  upsertFinanceBudget({ category: 'Konsumsi', limitAmount: 1_500_000 });
  const bill = createFinanceBill({ title: 'Internet Rumah', amount: 350_000, dueAt: new Date(Date.now() + 86_400_000).toISOString(), accountId: living.id });
  updateFinanceBillStatus(bill.id, 'paid');

  const snap = getFinanceSnapshot();
  assert.equal(snap.livingLiquidBalance, 6_250_000);
  assert.equal(snap.tradingCapitalBalance, 1450);
  assert.equal(snap.monthlyIncome, 2_000_000);
  assert.equal(snap.monthlyExpense, 750_000); // Trading capital expense strictly isolated
  assert.equal(snap.monthlyNetCashFlow, 1_250_000);
  assert.equal(snap.budgets[0].utilizationPercent, 50);
  assert.equal(snap.bills[0].status, 'paid');
});

test('Personal CRM, Life OS reviews & custom metrics, Research, Document Intelligence, and backup/restore work end-to-end', async (t) => {
  const { dir } = setupEnv(t);

  // CRM
  const interaction = createCrmInteraction({
    contactId: 'cnt_raka',
    direction: 'meeting',
    summary: 'Review desain portal BEM',
    commitment: 'Kirim deck revisi besok',
    followUpAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
  assert.equal(getCrmSnapshot().openFollowUps.length, 1);
  updateCrmInteractionStatus(interaction.id, 'done');
  assert.equal(getCrmSnapshot().openFollowUps.length, 0);

  // Life OS reviews & custom metrics
  createLifeOsReview({ period: 'weekly', highlights: 'Menyelesaikan analisis Bab 4', blockers: 'Kurang tidur', nextFocus: 'Finalisasi draft' });
  const metric = createLifeOsCustomMetric({ name: 'Halaman Dibaca', unit: 'halaman', targetValue: 20 });
  logLifeOsCustomMetric(metric.id, { value: 24, note: 'Jurnal metodologi' });
  const lifeExtras = getLifeOsExtrasSnapshot();
  assert.equal(lifeExtras.reviews.length, 1);
  assert.equal(lifeExtras.customMetrics[0].logs[0].value, 24);

  // Document Intelligence: DOCX extraction from real ZIP + Markdown + PDF honest warning
  const docxXml = '<w:document><w:body><w:p><w:r><w:t>Bab 4 Analisis Moderasi Pokemon TCG</w:t></w:r></w:p><w:p><w:r><w:t>Self-Control melemahkan impulsive buying.</w:t></w:r></w:p></w:body></w:document>';
  const docxBuf = buildMinimalZipBuffer([{ name: 'word/document.xml', content: Buffer.from(docxXml, 'utf8') }]);
  const docxRes = analyzeLocalDocument({
    fileName: 'bab4.docx',
    contentBase64: docxBuf.toString('base64'),
    saveAsDoc: true,
    saveToVault: true,
  });
  assert.ok(docxRes.excerpt.includes('Analisis Moderasi Pokemon TCG'));
  assert.ok(docxRes.savedDocId);
  assert.ok(docxRes.savedMemoryId);

  const mdRes = analyzeLocalDocument({
    fileName: 'catatan.md',
    contentText: '# Ringkasan\n## Metode\nModerated regression analysis regression analysis.',
  });
  assert.deepEqual(mdRes.headings, ['Ringkasan', 'Metode']);
  assert.equal(mdRes.topKeywords[0].term, 'regression');

  const pdfRes = analyzeLocalDocument({
    fileName: 'scan.pdf',
    contentBase64: Buffer.from('%PDF-1.4\n%%EOF', 'latin1').toString('base64'),
  });
  assert.ok(pdfRes.warning && /stream teks polos/i.test(pdfRes.warning));

  // Verifiable Research (arXiv mock + local)
  const arxivRes = await runVerifiableResearchQuery({
    query: 'moderated regression',
    mode: 'arxiv',
    saveResults: true,
    fetchImpl: (async () =>
      new Response(
        '<feed><entry><id>http://arxiv.org/abs/2501.00001</id><title>Interpretable Regression</title><summary>Empirical study.</summary></entry></feed>',
        { status: 200 },
      )) as typeof fetch,
  });
  assert.equal(arxivRes.findings.length, 1);
  assert.equal(arxivRes.findings[0].sourceUrl, 'https://arxiv.org/abs/2501.00001');
  assert.equal(arxivRes.findings[0].untrustedExternalContent, true);
  assert.equal(listSavedResearchFindings().length, 1);

  // Migration 014 backup/restore check
  const backupPath = path.join(dir, 'backup-014.sqlite');
  getDb().exec(`VACUUM INTO '${backupPath.replace(/'/g, "''")}'`);
  closeDb();
  const restored = initDatabase(backupPath);
  const integrity = restored.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
  const fk = restored.prepare('PRAGMA foreign_key_check').all();
  assert.equal(integrity.integrity_check, 'ok');
  assert.equal(fk.length, 0);
  assert.equal(getLifeOsExtrasSnapshot().reviews.length, 1);
  assert.equal(listSavedResearchFindings().length, 1);
});

test('Phase 9 domain validation boundaries, ZIP/DOCX bounds, CSV limits, and HTTP /api/journal/export/csv work strictly', async (t) => {
  const { dbPath } = setupEnv(t);
  const prevDbPath = process.env.LLAMREI_DB_PATH;
  process.env.LLAMREI_DB_PATH = dbPath;
  t.after(() => {
    if (prevDbPath === undefined) delete process.env.LLAMREI_DB_PATH;
    else process.env.LLAMREI_DB_PATH = prevDbPath;
  });

  // Trading Journal non-positive price rejection
  assert.equal(
    createTradingJournalEntry({ symbol: 'XAUUSD', direction: 'buy', session: 'london', entryPrice: 0 }).ok,
    false,
  );
  assert.equal(
    createTradingJournalEntry({ symbol: 'XAUUSD', direction: 'buy', session: 'london', entryPrice: 2650, exitPrice: 0 }).ok,
    false,
  );
  assert.equal(
    createTradingJournalEntry({ symbol: 'XAUUSD', direction: 'buy', session: 'london', entryPrice: 2650, stopLoss: -5 }).ok,
    false,
  );

  // CSV missing required columns
  const badHeaders = importTradingJournalCsv('symbol,direction\nXAUUSD,buy');
  assert.equal(badHeaders.ok, false);

  // CSV >200 overflow rows skipped cleanly
  const rows205 = ['symbol,direction,session,entry_price'];
  for (let i = 0; i < 205; i += 1) {
    rows205.push(`PAIR${i},buy,london,1.25`);
  }
  const bulkCsv = importTradingJournalCsv(rows205.join('\n'));
  assert.equal(bulkCsv.ok, true);
  assert.equal(bulkCsv.importedCount, 200);
  assert.equal(bulkCsv.skippedCount, 5);

  // CSV export HTTP route with formula neutralization
  const createdFormula = createTradingJournalEntry({
    symbol: 'EURUSD',
    direction: 'buy',
    session: 'london',
    entryPrice: 1.09,
    setupName: '=SUM(A1)',
  });
  assert.equal(createdFormula.ok, true);

  const { createLlamreiServer } = await import('../index.ts');
  const server = createLlamreiServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  );
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const exportRes = await fetch(`http://127.0.0.1:${addr.port}/api/journal/export/csv`);
  assert.equal(exportRes.status, 200);
  assert.match(exportRes.headers.get('content-type') ?? '', /text\/csv/i);
  assert.match(exportRes.headers.get('content-disposition') ?? '', /\.csv/i);
  const csvBody = await exportRes.text();
  assert.ok(csvBody.includes(`"'=SUM(A1)"`));

  // Finance account validation
  assert.throws(
    () => createFinanceTransaction({ accountId: '', kind: 'expense', category: 'Tes', amount: 100 }),
    (err: unknown) => (err as { status?: number }).status === 400,
  );
  assert.throws(
    () => createFinanceTransaction({ accountId: 'acc_nonexistent', kind: 'expense', category: 'Tes', amount: 100 }),
    (err: unknown) => (err as { status?: number }).status === 404,
  );

  // Academic bounds validation
  assert.throws(
    () => createAcademicSource({ authors: 'Doe, J.', year: 999, title: 'Out of Range' }),
    (err: unknown) => (err as { status?: number }).status === 400,
  );
  assert.throws(
    () => createAcademicSource({ authors: 'Doe, J.', year: 2024.5, title: 'Float Year' }),
    (err: unknown) => (err as { status?: number }).status === 400,
  );
  assert.throws(
    () => createAcademicCourse({ code: 'M99', name: 'Invalid Credits', credits: 99 }),
    (err: unknown) => (err as { status?: number }).status === 400,
  );
  const validCourse = createAcademicCourse({ code: 'MGT402', name: 'Ekonometrika', credits: 3 });
  assert.throws(
    () => createAcademicAssignment({ courseId: validCourse.id, title: 'Bad Score', weightPercent: 30, score: 150 }),
    (err: unknown) => (err as { status?: number }).status === 400,
  );
  assert.throws(
    () => createAcademicAssignment({ courseId: validCourse.id, title: 'Bad Date', weightPercent: 30, dueAt: 'not-a-date' }),
    (err: unknown) => (err as { status?: number }).status === 400,
  );

  // Life OS validation (HttpBadRequestError 400 & 404)
  assert.throws(
    () => createLifeOsReview({ period: 'weekly', highlights: 'Focus', dateWib: '2026/12/12' }),
    (err: unknown) => (err as { status?: number }).status === 400,
  );
  assert.throws(
    () => logLifeOsCustomMetric('met_nonexistent', { value: 12 }),
    (err: unknown) => (err as { status?: number }).status === 404,
  );

  // Research DOCX corrupt / Zip64 / >5 MB bounds
  assert.throws(
    () => analyzeLocalDocument({ fileName: 'corrupt.docx', contentBase64: Buffer.from('not-a-zip', 'utf8').toString('base64') }),
    (err: unknown) => (err as { status?: number }).status === 400,
  );
  const zip64Buf = Buffer.alloc(22);
  zip64Buf.writeUInt32LE(0x06054b50, 0);
  zip64Buf.writeUInt16LE(0xffff, 10);
  zip64Buf.writeUInt32LE(0xffffffff, 12);
  zip64Buf.writeUInt32LE(0xffffffff, 16);
  assert.throws(
    () => analyzeLocalDocument({ fileName: 'zip64.docx', contentBase64: zip64Buf.toString('base64') }),
    (err: unknown) => (err as { status?: number }).status === 400 && /zip64/i.test((err as Error).message),
  );
  const oversizedBase64 = 'A'.repeat(7_200_000); // > 5 MB decoded
  assert.throws(
    () => analyzeLocalDocument({ fileName: 'huge.docx', contentBase64: oversizedBase64 }),
    (err: unknown) => (err as { status?: number }).status === 400 && /5 MB/i.test((err as Error).message),
  );
});

test('Phase 09 strict validation rejects non-integer credits, impossible calendar dates, and whitespace-prefixed CSV formulas', (t) => {
  setupEnv(t);

  // Academic credits strict integer checks (no silent coercion to 3)
  for (const badCredits of [2.5, 'abc', '', null, true] as unknown[]) {
    assert.throws(
      () => createAcademicCourse({ code: 'BAD1', name: 'Bad Credits', credits: badCredits as number }),
      (err: unknown) => (err as { status?: number }).status === 400,
    );
  }
  const zeroCreditCourse = createAcademicCourse({ code: 'MGT000', name: 'Praktikum 0 SKS', credits: 0 });
  assert.equal(zeroCreditCourse.credits, 0);

  // Life OS calendar date validation (Feb 31 rejected on both review & metric log)
  assert.throws(
    () => createLifeOsReview({ period: 'weekly', highlights: 'Target', dateWib: '2026-02-31' }),
    (err: unknown) => (err as { status?: number }).status === 400,
  );
  const metric = createLifeOsCustomMetric({ name: 'Halaman', unit: 'hlm' });
  assert.throws(
    () => logLifeOsCustomMetric(metric.id, { value: 5, dateWib: '2026-02-31' }),
    (err: unknown) => (err as { status?: number }).status === 400,
  );
  assert.throws(
    () => logLifeOsCustomMetric(metric.id, { value: 5, dateWib: 'bad-date' }),
    (err: unknown) => (err as { status?: number }).status === 400,
  );
  assert.throws(
    () => logLifeOsCustomMetric(metric.id, { value: 'not-a-num' as unknown as number }),
    (err: unknown) => (err as { status?: number }).status === 400,
  );
  assert.throws(
    () => logLifeOsCustomMetric(metric.id, { value: null as unknown as number }),
    (err: unknown) => (err as { status?: number }).status === 400,
  );

  // Finance & CRM date validation (reject malformed/rollover dates instead of silent defaults)
  const acc = createFinanceAccount({ name: 'BCA Uji', kind: 'bank', balance: 1_000_000 });
  assert.throws(
    () => createFinanceTransaction({ accountId: acc.id, kind: 'expense', category: 'Makan', amount: 25_000, occurredAt: 'not-a-date' }),
    (err: unknown) => (err as { status?: number }).status === 400,
  );
  assert.throws(
    () => createFinanceTransaction({ accountId: acc.id, kind: 'expense', category: 'Makan', amount: 25_000, occurredAt: '2026-02-31' }),
    (err: unknown) => (err as { status?: number }).status === 400,
  );
  assert.throws(
    () => createCrmInteraction({ contactId: 'cnt_raka', summary: 'Follow up', followUpAt: '2026-02-31' }),
    (err: unknown) => (err as { status?: number }).status === 400,
  );
  assert.throws(
    () => createCrmInteraction({ contactId: 'cnt_raka', summary: 'Follow up', followUpAt: 'besok' }),
    (err: unknown) => (err as { status?: number }).status === 400,
  );

  // CSV formula neutralization with leading whitespace on import & export
  const imported = importTradingJournalCsv(
    'symbol,direction,entry_price,session,r_multiple,pnl_usd,outcome,setup_name\n"XAUUSD","buy",2650,"london",1.5,120,"win","  =HYPERLINK(""http://evil.local"")"\n"EURUSD","sell",1.08,"newyork",1.0,50,"win"," \t+SUM(1,2)"',
  );
  assert.equal(imported.importedCount, 2);
  createTradingJournalEntry({
    symbol: 'BTCUSD',
    direction: 'buy',
    session: 'london',
    entryPrice: 95_000,
    rMultiple: 1,
    pnlUsd: 80,
    outcome: 'win',
    emotion: 'calm',
    setupReason: '  =CMD|calc',
  });
  const state = getTradingJournalState();
  const xau = state.entries.find((e) => e.symbol === 'XAUUSD');
  assert.ok(xau?.setup_name?.startsWith("'=HYPERLINK"));
  const csvOut = exportTradingJournalCsv();
  assert.ok(csvOut.includes('"\'  =CMD|calc"'));
});


