import type { TradingBreakdown, TradingPerformance } from '../../shared/trading-performance.ts';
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
const exampleIds = new Set(['jrn_1', 'jrn_2']);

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
  pnl_recorded: number | null;
  outcome: TradeOutcome;
  emotion: TradeEmotion;
  setup_reason: string;
  evaluation_note: string;
  checkin_date_wib: string | null;
  created_at: string;
  source: 'record' | 'example';
  pnlAvailable: boolean;
}

type JournalRow = Omit<TradingJournalEntry, 'source' | 'pnlAvailable'>;

function journalEntry(row: JournalRow): TradingJournalEntry {
  const pnlAvailable = Number.isFinite(row.pnl_usd) &&
    (row.pnl_recorded === 1 || (row.pnl_recorded === null && (row.pnl_usd !== 0 || row.outcome === 'breakeven')));
  return { ...row, source: exampleIds.has(row.id) ? 'example' : 'record', pnlAvailable };
}

function roundTwo(value: number): number {
  const rounded = Number(value.toFixed(2));
  return rounded === 0 ? 0 : rounded;
}

function addResult(groups: Map<string, TradingBreakdown>, label: string, pnl: number) {
  const group = groups.get(label) ?? { label, trades: 0, pnlUsd: 0 };
  group.trades++;
  group.pnlUsd += pnl;
  groups.set(label, group);
}

function reportGroups(groups: Map<string, TradingBreakdown>): TradingBreakdown[] {
  return [...groups.values()]
    .sort((a, b) => b.trades - a.trades || a.label.localeCompare(b.label))
    .map((entry) => ({ ...entry, pnlUsd: roundTwo(entry.pnlUsd) }));
}

function tradingPerformance(closed: TradingJournalEntry[], examples: number): TradingPerformance {
  const realized = closed.filter(({ pnlAvailable }) => pnlAvailable);
  const sessions = new Map<string, TradingBreakdown>();
  const setups = new Map<string, TradingBreakdown>();
  let total = 0;
  let peak = 0;
  let drawdown = 0;
  let grossGain = 0;
  let grossLoss = 0;
  for (const entry of [...realized].reverse()) {
    const pnl = entry.pnl_usd;
    total += pnl;
    peak = Math.max(peak, total);
    drawdown = Math.max(drawdown, peak - total);
    grossGain += Math.max(0, pnl);
    grossLoss += Math.max(0, -pnl);
    addResult(sessions, entry.session, pnl);
    const setup = entry.setup_reason.trim();
    if (setup) addResult(setups, setup, pnl);
  }
  return {
    examples, realizedTrades: realized.length, incompleteTrades: closed.length - realized.length,
    realizedPnlUsd: realized.length ? roundTwo(total) : null,
    expectancyUsd: realized.length ? roundTwo(total / realized.length) : null,
    profitFactor: grossLoss > 0 ? roundTwo(grossGain / grossLoss) : null,
    maxDrawdownUsd: realized.length ? roundTwo(drawdown) : null,
    bySession: reportGroups(sessions), bySetup: reportGroups(setups).slice(0, 8),
  };
}

export function getTradingJournalState(): {
  entries: TradingJournalEntry[];
  performance: TradingPerformance;
  stats: {
    totalTrades: number;
    closedTrades: number;
    winRatePercent: number;
    totalR: number;
    netPnlUsd: number;
    calmWinRatePercent: number;
    tiltLossCount: number;
    patternSummary: string;
  };
} {
  const db = getDb();
  const entries = db
    .prepare('SELECT * FROM trading_journal_entries ORDER BY created_at DESC, rowid DESC')
    .all().map((row) => journalEntry(row as unknown as JournalRow));

  const recorded = entries.filter(({ source }) => source === 'record');
  const closed = recorded.filter((e) => e.outcome !== 'open');
  const wins = closed.filter((e) => e.outcome === 'win');
  const winRatePercent = closed.length > 0 ? Math.round((wins.length / closed.length) * 100) : 0;
  const totalR = roundTwo(recorded.reduce((acc, e) => acc + e.r_multiple, 0));
  const netPnlUsd = roundTwo(recorded.reduce((acc, e) => acc + e.pnl_usd, 0));

  const calmClosed = closed.filter((e) => e.emotion === 'calm' || e.emotion === 'focused');
  const calmWins = calmClosed.filter((e) => e.outcome === 'win');
  const calmWinRatePercent = calmClosed.length > 0 ? Math.round((calmWins.length / calmClosed.length) * 100) : 0;

  const tiltLosses = closed.filter(
    (e) => e.outcome === 'loss' && (e.emotion === 'fomo' || e.emotion === 'revenge' || e.emotion === 'tilted'),
  );

  // Check correlation with high-risk Tilt Guard check-in days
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
    if (calmClosed.length) {
      patternLines.push(`Win rate saat kondisi Calm/Focused: ${calmWinRatePercent}% (${calmWins.length}/${calmClosed.length} trade).`);
    }
    if (tiltLosses.length > 0) {
      patternLines.push(
        `${tiltLosses.length} trade rugi tercatat bersama catatan emosi FOMO, Revenge, atau Tilted.`,
      );
    }
    if (tradesOnHighTiltDays.length > 0) {
      patternLines.push(
        `${tradesOnHighTiltDays.length} trade tertutup tercatat pada hari berstatus Tilt Guard HIGH.`,
      );
    }
  }
  return {
    entries,
    performance: tradingPerformance(closed, entries.length - recorded.length),
    stats: {
      totalTrades: recorded.length,
      closedTrades: closed.length,
      winRatePercent,
      totalR,
      netPnlUsd,
      calmWinRatePercent,
      tiltLossCount: tiltLosses.length,
      patternSummary: patternLines.join(' ') || 'Jurnal belum memiliki catatan check-in atau emosi untuk pola ini.',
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
  requestId?: string;
}): { ok: boolean; entry?: TradingJournalEntry; error?: string; status?: number } {
  if (typeof input?.symbol !== 'string' || !input.symbol.trim() || input.symbol.length > 80) return { ok: false, error: 'Isi simbol dengan maksimum 80 karakter.' };
  if (!VALID_TRADE_DIRECTIONS.has(input.direction)) return { ok: false, error: 'Direction harus buy atau sell' };
  if (!VALID_TRADE_SESSIONS.has(input.session)) return { ok: false, error: 'Session tidak valid' };
  const outcome = input.outcome ?? 'open';
  const emotion = input.emotion ?? 'calm';
  if (!VALID_TRADE_OUTCOMES.has(outcome)) return { ok: false, error: 'Outcome tidak valid' };
  if (!VALID_TRADE_EMOTIONS.has(emotion)) return { ok: false, error: 'Emotion tidak valid' };
  const optionalNumbers = [input.exitPrice, input.stopLoss, input.takeProfit, input.rMultiple, input.pnlUsd];
  const validNumber = (value: unknown) => (typeof value === 'number' || (typeof value === 'string' && !!value.trim())) &&
    Number.isFinite(Number(value)) && Math.abs(Number(value)) <= 1_000_000_000_000;
  if (!validNumber(input.entryPrice) || optionalNumbers.some((value) => value != null && !validNumber(value))) {
    return { ok: false, error: 'Gunakan angka yang valid untuk harga, R dan PnL.' };
  }
  const notes = [input.setupReason ?? '', input.evaluationNote ?? ''];
  if (notes.some((value) => typeof value !== 'string' || value.length > 4000)) return { ok: false, error: 'Catatan maksimum 4.000 karakter.' };
  if (input.requestId !== undefined && (typeof input.requestId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(input.requestId))) {
    return { ok: false, error: 'Identitas permintaan jurnal tidak valid.' };
  }

  const db = getDb();
  const id = `jrn_${input.requestId ?? crypto.randomUUID()}`;
  const today = todayWibIsoDate();
  const price = (value: number | null | undefined) => value == null ? null : Number(value);
  const fields = {
    symbol: input.symbol.trim().toUpperCase(), direction: input.direction, session: input.session,
    entry_price: Number(input.entryPrice), exit_price: price(input.exitPrice), stop_loss: price(input.stopLoss),
    take_profit: price(input.takeProfit), r_multiple: Number(input.rMultiple ?? 0), pnl_usd: Number(input.pnlUsd ?? 0),
    pnl_recorded: Number(input.pnlUsd != null), outcome, emotion, setup_reason: notes[0], evaluation_note: notes[1],
  };

  const result = db.prepare(
    `INSERT INTO trading_journal_entries
     (id, symbol, direction, session, entry_price, exit_price, stop_loss, take_profit, r_multiple, pnl_usd, pnl_recorded, outcome, emotion, setup_reason, evaluation_note, checkin_date_wib)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
  ).run(id, ...Object.values(fields), today);

  const row = db.prepare('SELECT * FROM trading_journal_entries WHERE id = ?').get(id) as unknown as JournalRow;
  if (!result.changes && Object.entries(fields).some(([key, value]) => row[key as keyof typeof fields] !== value)) {
    return { ok: false, status: 409, error: 'Permintaan jurnal sudah digunakan dengan nilai berbeda.' };
  }
  const entry = journalEntry(row);
  if (result.changes) sseBus.emit('journal:update', entry);
  return { ok: true, entry };
}

export function deleteTradingJournalEntry(id: string): boolean {
  const db = getDb();
  const info = db.prepare('DELETE FROM trading_journal_entries WHERE id = ?').run(id);
  sseBus.emit('journal:update', { deletedId: id });
  return Number(info.changes) > 0;
}
