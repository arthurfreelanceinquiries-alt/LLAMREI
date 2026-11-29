export interface TradingBreakdown {
  label: string;
  trades: number;
  pnlUsd: number;
}

export interface TradingPerformance {
  examples: number;
  realizedTrades: number;
  incompleteTrades: number;
  realizedPnlUsd: number | null;
  expectancyUsd: number | null;
  profitFactor: number | null;
  maxDrawdownUsd: number | null;
  bySession: TradingBreakdown[];
  bySetup: TradingBreakdown[];
}
