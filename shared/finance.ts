export const financeCurrencies = ['IDR', 'USD'] as const;
export const financeBooks = ['personal', 'trading'] as const;
export type FinanceCurrency = typeof financeCurrencies[number];
export type FinanceBook = typeof financeBooks[number];

export interface FinanceScope {
  currency: FinanceCurrency;
  book: FinanceBook;
  month: string;
}

export interface FinanceEntry {
  id: string;
  kind: 'income' | 'expense' | 'bill';
  state: 'recorded' | 'planned';
  recordedOn: string;
  dueOn: string | null;
  category: string;
  amountMinor: string;
  note: string;
  document: { id: string; title: string } | null;
}

export interface FinanceBudget {
  category: string;
  amountMinor: string;
  spentMinor: string;
}

export interface FinanceReport extends FinanceScope {
  incomeMinor: string;
  expenseMinor: string;
  netMinor: string;
  plannedMinor: string;
  entries: FinanceEntry[];
  budgets: FinanceBudget[];
}
