import type { EquityPoint, SessionPerformance, TradingProStats } from '../../shared/trading-calc.ts';
import { getDb, todayWibIsoDate } from '../db/connection.ts';
import { sseBus } from '../lib/sse.ts';

export type TradeDirection = 'buy' | 'sell';
export type TradeSession = 'sydney' | 'tokyo' | 'london' | 'new_york';
export type TradeOutcome = 'win' | 'loss' | 'breakeven' | 'open';
export type TradeEmotion = 'calm' | 'focused' | 'fomo' | 'revenge' | 'hesitant' | 'tilted';

export const VALID_TRADE_DIRECTIONS = new Set<TradeDirection>(['buy', 'sell']);
export const VALID_TRADE_SESSIONS = new Set<TradeSession>(['sydney', 'tokyo', 'london', 'new_york']);
export const VALID_TRADE_OUTCOMES = new Set<TradeOutcome>(['win', 'loss', 'breakeven', 'open']);
export const VALID_TRADE_EMOTIONS = new Set<TradeEmotion>(['calm', 'focused', 'fomo', 'revenge', 'hesitant', 'tilted']);

export interface TradingJournalEntry {
  id: string;
  symbol: string;
  direction: TradeDirection;
  session: TradeSession;
  entry_price: number;
  exit_price: number | null;
  stop_loss: number | null;
  take_profit: number | null;
  r_multiple: number;
  pnl_usd: number;
  outcome: TradeOutcome;
  emotion: TradeEmotion;
  setup_reason: string;
  evaluation_note: string;
  risk_usd: number | null;
  setup_name: string;
  screenshot_note: string;
  checklist_passed: number;
  checkin_date_wib: string | null;
  created_at: string;
}

export function getTradingJournalState(startingCapitalUsd?: number): {
  entries: TradingJournalEntry[];
  stats: TradingProStats;
} {
  const db = getDb();
  const entries = db
    .prepare('SELECT * FROM trading_journal_entries ORDER BY created_at DESC, rowid DESC')
    .all() as unknown as TradingJournalEntry[];

  const closed = entries.filter((e) => e.outcome !== 'open');
  const wins = closed.filter((e) => e.outcome === 'win');
  const losses = closed.filter((e) => e.outcome === 'loss');
  const winRatePercent = closed.length > 0 ? Math.round((wins.length / closed.length) * 100) : 0;
  const totalR = Math.round(entries.reduce((acc, e) => acc + e.r_multiple, 0) * 100) / 100;
  const netPnlUsd = Math.round(entries.reduce((acc, e) => acc + e.pnl_usd, 0) * 100) / 100;

  const grossProfitUsd = Math.round(closed.filter((e) => e.pnl_usd > 0).reduce((s, e) => s + e.pnl_usd, 0) * 100) / 100;
  const grossLossUsd = Math.round(closed.filter((e) => e.pnl_usd < 0).reduce((s, e) => s + Math.abs(e.pnl_usd), 0) * 100) / 100;
  const profitFactor = grossLossUsd > 0 ? Math.round((grossProfitUsd / grossLossUsd) * 100) / 100 : null;

  const expectancyR = closed.length > 0
    ? Math.round((closed.reduce((sum, e) => sum + e.r_multiple, 0) / closed.length) * 100) / 100
    : null;
  const expectancyUsd = closed.length > 0
    ? Math.round((closed.reduce((sum, e) => sum + e.pnl_usd, 0) / closed.length) * 100) / 100
    : null;

  const chronologicalClosed = [...closed].reverse();
  let cumPnl = 0;
  let cumR = 0;
  let peakPnl = 0;
  let maxDrawdownUsd = 0;
  const baseCap = typeof startingCapitalUsd === 'number' && Number.isFinite(startingCapitalUsd) && startingCapitalUsd > 0
    ? startingCapitalUsd
    : null;

  const equityCurve: EquityPoint[] = chronologicalClosed.map((entry, idx) => {
    cumPnl = Math.round((cumPnl + entry.pnl_usd) * 100) / 100;
    cumR = Math.round((cumR + entry.r_multiple) * 100) / 100;
    if (cumPnl > peakPnl) peakPnl = cumPnl;
    const drawdownUsd = Math.round(Math.max(0, peakPnl - cumPnl) * 100) / 100;
    if (drawdownUsd > maxDrawdownUsd) maxDrawdownUsd = drawdownUsd;
    const peakEquity = baseCap !== null ? baseCap + peakPnl : null;
    const drawdownPercent = peakEquity && peakEquity > 0 ? Math.round((drawdownUsd / peakEquity) * 10000) / 100 : null;
    return {
      index: idx + 1,
      id: entry.id,
      symbol: entry.symbol,
      createdAt: entry.created_at,
      cumulativePnlUsd: cumPnl,
      cumulativeR: cumR,
      drawdownUsd,
      drawdownPercent,
    };
  });

  const sessionBreakdown: SessionPerformance[] = (['sydney', 'tokyo', 'london', 'new_york'] as const).map((sess) => {
    const sessClosed = closed.filter((e) => e.session === sess);
    const sessWins = sessClosed.filter((e) => e.outcome === 'win').length;
    return {
      session: sess,
      trades: sessClosed.length,
      wins: sessWins,
      winRatePercent: sessClosed.length > 0 ? Math.round((sessWins / sessClosed.length) * 100) : 0,
      totalR: Math.round(sessClosed.reduce((s, e) => s + e.r_multiple, 0) * 100) / 100,
      netPnlUsd: Math.round(sessClosed.reduce((s, e) => s + e.pnl_usd, 0) * 100) / 100,
    };
  });

  const calmClosed = closed.filter((e) => e.emotion === 'calm' || e.emotion === 'focused');
  const calmWins = calmClosed.filter((e) => e.outcome === 'win');
  const calmWinRatePercent = calmClosed.length > 0 ? Math.round((calmWins.length / calmClosed.length) * 100) : 0;

  const tiltLosses = losses.filter(
    (e) => e.emotion === 'fomo' || e.emotion === 'revenge' || e.emotion === 'tilted',
  );

  const highTiltCheckins = new Set(
    (
      db.prepare("SELECT date_wib FROM daily_checkins WHERE tilt_risk_level = 'high'").all() as Array<{ date_wib: string }>
    ).map((r) => r.date_wib),
  );
  const tradesOnHighTiltDays = closed.filter((e) => e.checkin_date_wib && highTiltCheckins.has(e.checkin_date_wib));

  const patternLines: string[] = [];
  if (closed.length === 0) {
    patternLines.push('Belum ada trade tertutup untuk dianalisis.');
  } else {
    patternLines.push(
      `Win rate saat kondisi Calm/Focused: ${calmWinRatePercent}% (${calmWins.length}/${calmClosed.length} trade).`,
    );
    if (tiltLosses.length > 0) {
      patternLines.push(
        `Terdeteksi ${tiltLosses.length} kekalahan akibat emosi FOMO/Revenge/Tilted — disiplin berhenti 15 menit setelah loss.`,
      );
    }
    if (tradesOnHighTiltDays.length > 0) {
      patternLines.push(
        `Peringatan korelasi: ${tradesOnHighTiltDays.length} trade diambil pada hari berstatus Tilt Guard HIGH.`,
      );
    }
  }
  patternLines.push('Catatan: Ringkasan evaluasi pola historis pribadi, bukan saran investasi.');

  return {
    entries,
    stats: {
      totalTrades: entries.length,
      closedTrades: closed.length,
      winRatePercent,
      totalR,
      netPnlUsd,
      calmWinRatePercent,
      tiltLossCount: tiltLosses.length,
      expectancyR,
      expectancyUsd,
      profitFactor,
      maxDrawdownUsd,
      grossProfitUsd,
      grossLossUsd,
      equityCurve,
      sessionBreakdown,
      patternSummary: patternLines.join(' '),
    },
  };
}

export function createTradingJournalEntry(input: {
  symbol: string;
  direction: TradeDirection;
  session: TradeSession;
  entryPrice: number;
  exitPrice?: number | null;
  stopLoss?: number | null;
  takeProfit?: number | null;
  rMultiple?: number;
  pnlUsd?: number;
  outcome?: TradeOutcome;
  emotion?: TradeEmotion;
  setupReason?: string;
  evaluationNote?: string;
  riskUsd?: number | null;
  setupName?: string;
  screenshotNote?: string;
  checklistPassed?: boolean;
}): { ok: boolean; entry?: TradingJournalEntry; error?: string } {
  if (!input.symbol?.trim()) return { ok: false, error: 'Symbol wajib diisi' };
  if (!VALID_TRADE_DIRECTIONS.has(input.direction)) return { ok: false, error: 'Direction harus buy atau sell' };
  if (!VALID_TRADE_SESSIONS.has(input.session)) return { ok: false, error: 'Session tidak valid' };
  const outcome = input.outcome ?? 'open';
  const emotion = input.emotion ?? 'calm';
  if (!VALID_TRADE_OUTCOMES.has(outcome)) return { ok: false, error: 'Outcome tidak valid' };
  if (!VALID_TRADE_EMOTIONS.has(emotion)) return { ok: false, error: 'Emotion tidak valid' };

  const entryPrice = Number(input.entryPrice);
  const rMultiple = Number(input.rMultiple ?? 0);
  const pnlUsd = Number(input.pnlUsd ?? 0);
  if (!Number.isFinite(entryPrice) || entryPrice <= 0 || !Number.isFinite(rMultiple) || !Number.isFinite(pnlUsd)) {
    return { ok: false, error: 'Harga entry (> 0), R-multiple, dan PnL harus valid' };
  }

  const parseOptionalPrice = (val: number | null | undefined, label: string): { ok: true; value: number | null } | { ok: false; error: string } => {
    if (val === undefined || val === null) return { ok: true, value: null };
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return { ok: false, error: `${label} harus lebih besar dari 0` };
    return { ok: true, value: n };
  };
  const exitParsed = parseOptionalPrice(input.exitPrice, 'Exit price');
  if (!exitParsed.ok) return exitParsed;
  const slParsed = parseOptionalPrice(input.stopLoss, 'Stop loss');
  if (!slParsed.ok) return slParsed;
  const tpParsed = parseOptionalPrice(input.takeProfit, 'Take profit');
  if (!tpParsed.ok) return tpParsed;

  const db = getDb();
  const id = `jrn_${crypto.randomUUID().slice(0, 8)}`;
  const today = todayWibIsoDate();

  db.prepare(
    `INSERT INTO trading_journal_entries
     (id, symbol, direction, session, entry_price, exit_price, stop_loss, take_profit, r_multiple, pnl_usd, outcome, emotion, setup_reason, evaluation_note, risk_usd, setup_name, screenshot_note, checklist_passed, checkin_date_wib)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.symbol.trim().toUpperCase(),
    input.direction,
    input.session,
    entryPrice,
    exitParsed.value,
    slParsed.value,
    tpParsed.value,
    rMultiple,
    pnlUsd,
    outcome,
    emotion,
    input.setupReason ?? '',
    input.evaluationNote ?? '',
    input.riskUsd !== undefined && input.riskUsd !== null && Number.isFinite(Number(input.riskUsd)) ? Number(input.riskUsd) : null,
    (input.setupName ?? '').trim().slice(0, 100),
    (input.screenshotNote ?? '').trim().slice(0, 300),
    input.checklistPassed ? 1 : 0,
    today,
  );

  const entry = db.prepare('SELECT * FROM trading_journal_entries WHERE id = ?').get(id) as unknown as TradingJournalEntry;
  sseBus.emit('journal:update', entry);
  return { ok: true, entry };
}

function neutralizeImportedCsvText(raw: string): string {
  const unprefixed = raw.trim().replace(/^'+/, '').trim();
  if (!unprefixed) return '';
  return /^[=+\-@\t\r]/.test(unprefixed) ? `'${unprefixed}` : unprefixed;
}

function journalCsvCell(val: unknown): string {
  let str = String(val ?? '');
  if (/^(?:\s*[=+\-@]|[\t\r])/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

export function exportTradingJournalCsv(): string {
  const entries = getDb()
    .prepare('SELECT * FROM trading_journal_entries ORDER BY created_at DESC, rowid DESC')
    .all() as unknown as TradingJournalEntry[];
  const header = [
    'id', 'symbol', 'direction', 'session', 'entry_price', 'exit_price',
    'r_multiple', 'pnl_usd', 'outcome', 'emotion', 'setup_name', 'setup_reason', 'created_at',
  ];
  const lines = [header.join(',')];
  for (const e of entries) {
    lines.push(
      [
        journalCsvCell(e.id),
        journalCsvCell(e.symbol),
        journalCsvCell(e.direction),
        journalCsvCell(e.session),
        journalCsvCell(e.entry_price),
        journalCsvCell(e.exit_price ?? ''),
        journalCsvCell(e.r_multiple),
        journalCsvCell(e.pnl_usd),
        journalCsvCell(e.outcome),
        journalCsvCell(e.emotion),
        journalCsvCell(e.setup_name),
        journalCsvCell(e.setup_reason),
        journalCsvCell(e.created_at),
      ].join(','),
    );
  }
  return lines.join('\n');
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells;
}

export function importTradingJournalCsv(csvText: string): { ok: boolean; importedCount: number; skippedCount: number; error?: string } {
  if (typeof csvText !== 'string' || !csvText.trim()) {
    return { ok: false, importedCount: 0, skippedCount: 0, error: 'Konten CSV kosong' };
  }
  const lines = csvText.replace(/\r\n/g, '\n').split('\n').filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return { ok: false, importedCount: 0, skippedCount: 0, error: 'CSV memerlukan header dan minimal 1 baris trade' };
  }
  const headers = parseCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const col = (name: string) => headers.indexOf(name);
  const symbolIdx = col('symbol');
  const dirIdx = col('direction');
  const entryIdx = col('entry_price');
  if (symbolIdx < 0 || dirIdx < 0 || entryIdx < 0) {
    return { ok: false, importedCount: 0, skippedCount: 0, error: 'Header CSV wajib memiliki kolom symbol, direction, entry_price' };
  }

  let importedCount = 0;
  let skippedCount = Math.max(0, lines.length - 201);
  const db = getDb();
  db.exec('SAVEPOINT import_journal_csv');
  try {
    for (let i = 1; i < Math.min(lines.length, 201); i += 1) {
      const cells = parseCsvLine(lines[i]);
      const symbol = neutralizeImportedCsvText(cells[symbolIdx] ?? '');
      const direction = (cells[dirIdx] ?? '').trim().toLowerCase() as TradeDirection;
      const sessionRaw = (col('session') >= 0 ? cells[col('session')] : 'london')?.trim().toLowerCase() as TradeSession;
      const session = VALID_TRADE_SESSIONS.has(sessionRaw) ? sessionRaw : 'london';
      const outcomeRaw = (col('outcome') >= 0 ? cells[col('outcome')] : 'open')?.trim().toLowerCase() as TradeOutcome;
      const outcome = VALID_TRADE_OUTCOMES.has(outcomeRaw) ? outcomeRaw : 'open';
      const emotionRaw = (col('emotion') >= 0 ? cells[col('emotion')] : 'calm')?.trim().toLowerCase() as TradeEmotion;
      const emotion = VALID_TRADE_EMOTIONS.has(emotionRaw) ? emotionRaw : 'calm';
      const entryPrice = Number(cells[entryIdx]);
      const rMultiple = col('r_multiple') >= 0 ? Number(cells[col('r_multiple')] ?? 0) : 0;
      const pnlUsd = col('pnl_usd') >= 0 ? Number(cells[col('pnl_usd')] ?? 0) : 0;
      const setupName = col('setup_name') >= 0 ? neutralizeImportedCsvText(cells[col('setup_name')] ?? '') : '';

      if (!symbol || !VALID_TRADE_DIRECTIONS.has(direction) || !Number.isFinite(entryPrice) || entryPrice <= 0) {
        skippedCount += 1;
        continue;
      }
      const created = createTradingJournalEntry({
        symbol,
        direction,
        session,
        entryPrice,
        rMultiple: Number.isFinite(rMultiple) ? rMultiple : 0,
        pnlUsd: Number.isFinite(pnlUsd) ? pnlUsd : 0,
        outcome,
        emotion,
        setupName,
        setupReason: 'Imported CSV',
      });
      if (created.ok) importedCount += 1;
      else skippedCount += 1;
    }
    db.exec('RELEASE import_journal_csv');
  } catch (err) {
    db.exec('ROLLBACK TO import_journal_csv; RELEASE import_journal_csv');
    return { ok: false, importedCount: 0, skippedCount, error: err instanceof Error ? err.message : 'Gagal mengimpor CSV' };
  }
  return { ok: true, importedCount, skippedCount };
}

export function deleteTradingJournalEntry(id: string): boolean {
  const db = getDb();
  const info = db.prepare('DELETE FROM trading_journal_entries WHERE id = ?').run(id);
  sseBus.emit('journal:update', { deletedId: id });
  return Number(info.changes) > 0;
}
