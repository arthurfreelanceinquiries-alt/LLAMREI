export interface TradingPositionRiskInput {
  accountBalance: number;
  riskPercent: number;
  entryPrice: number;
  stopLossPrice: number;
  contractSize?: number;
}

export interface TradingPositionRiskResult {
  riskAmount: number;
  stopDistance: number;
  suggestedUnits: number;
  suggestedLots: number;
}

export function calculatePositionRisk(input: TradingPositionRiskInput): TradingPositionRiskResult | null {
  const { accountBalance, riskPercent, entryPrice, stopLossPrice } = input;
  const contractSize = input.contractSize && input.contractSize > 0 ? input.contractSize : 100;
  if (
    !Number.isFinite(accountBalance) || accountBalance <= 0 ||
    !Number.isFinite(riskPercent) || riskPercent <= 0 || riskPercent > 100 ||
    !Number.isFinite(entryPrice) || entryPrice <= 0 ||
    !Number.isFinite(stopLossPrice) || stopLossPrice <= 0 ||
    entryPrice === stopLossPrice
  ) {
    return null;
  }
  const riskAmount = Math.round(accountBalance * (riskPercent / 100) * 100) / 100;
  const stopDistance = Math.round(Math.abs(entryPrice - stopLossPrice) * 100000) / 100000;
  const suggestedUnits = Math.round((riskAmount / stopDistance) * 100) / 100;
  const suggestedLots = Math.round((suggestedUnits / contractSize) * 100) / 100;
  return { riskAmount, stopDistance, suggestedUnits, suggestedLots };
}

export interface EquityPoint {
  index: number;
  id: string;
  symbol: string;
  createdAt: string;
  cumulativePnlUsd: number;
  cumulativeR: number;
  drawdownUsd: number;
  drawdownPercent: number | null;
}

export interface SessionPerformance {
  session: 'sydney' | 'tokyo' | 'london' | 'new_york';
  trades: number;
  wins: number;
  winRatePercent: number;
  totalR: number;
  netPnlUsd: number;
}

export interface TradingProStats {
  totalTrades: number;
  closedTrades: number;
  winRatePercent: number;
  totalR: number;
  netPnlUsd: number;
  calmWinRatePercent: number;
  tiltLossCount: number;
  expectancyR: number | null;
  expectancyUsd: number | null;
  profitFactor: number | null;
  maxDrawdownUsd: number;
  grossProfitUsd: number;
  grossLossUsd: number;
  equityCurve: EquityPoint[];
  sessionBreakdown: SessionPerformance[];
  patternSummary: string;
}
