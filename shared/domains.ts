export type ChapterStatus = 'outline' | 'drafting' | 'revision' | 'advisor_review' | 'approved';
export type SourceVerificationStatus = 'manual' | 'crossref_verified' | 'unverified';
export type AssignmentStatus = 'pending' | 'submitted' | 'graded';

export interface AcademicChapter {
  id: string;
  chapterNumber: number;
  title: string;
  status: ChapterStatus;
  wordCount: number;
  targetWords: number;
  revisionNote: string;
  linkedDocId: string | null;
  linkedTaskId: string | null;
  updatedAt: string;
}

export interface AcademicSource {
  id: string;
  citationKey: string;
  authors: string;
  year: number | null;
  title: string;
  journal: string;
  volume: string;
  issue: string;
  pages: string;
  doi: string;
  url: string;
  verificationStatus: SourceVerificationStatus;
  abstractNote: string;
  apa7Citation: string;
  apa7InText: string;
  createdAt: string;
}

export interface AcademicAssignment {
  id: string;
  courseId: string;
  title: string;
  weightPercent: number;
  score: number | null;
  maxScore: number;
  dueAt: string | null;
  status: AssignmentStatus;
  linkedTaskId: string | null;
  createdAt: string;
}

export interface AcademicCourseSummary {
  id: string;
  code: string;
  name: string;
  credits: number;
  semester: string;
  targetGrade: string;
  weightedScorePercent: number | null;
  gradedWeightPercent: number;
  assignments: AcademicAssignment[];
}

export interface AcademicSnapshot {
  chapters: AcademicChapter[];
  totalWords: number;
  totalTargetWords: number;
  chapterProgressPercent: number | null;
  sources: AcademicSource[];
  courses: AcademicCourseSummary[];
}

export type FinanceAccountKind = 'cash' | 'bank' | 'ewallet' | 'savings' | 'trading_capital';
export type FinanceTransactionKind = 'income' | 'expense' | 'transfer';
export type FinanceBillStatus = 'upcoming' | 'paid' | 'overdue';

export interface FinanceAccount {
  id: string;
  name: string;
  kind: FinanceAccountKind;
  currency: string;
  balance: number;
  isTradingCapital: boolean;
  readOnly: true;
  updatedAt: string;
}

export interface FinanceTransaction {
  id: string;
  accountId: string;
  accountName: string;
  isTradingCapital: boolean;
  kind: FinanceTransactionKind;
  category: string;
  amount: number;
  description: string;
  occurredAt: string;
  monthWib: string;
  receiptRef: string;
  createdAt: string;
}

export interface FinanceBudgetStatus {
  id: string;
  monthWib: string;
  category: string;
  limitAmount: number;
  spentAmount: number;
  utilizationPercent: number | null;
}

export interface FinanceBill {
  id: string;
  title: string;
  amount: number;
  dueAt: string;
  status: FinanceBillStatus;
  accountId: string | null;
  createdAt: string;
}

export interface FinanceSnapshot {
  monthWib: string;
  livingLiquidBalance: number;
  tradingCapitalBalance: number;
  monthlyIncome: number;
  monthlyExpense: number;
  monthlyNetCashFlow: number;
  accounts: FinanceAccount[];
  transactions: FinanceTransaction[];
  budgets: FinanceBudgetStatus[];
  bills: FinanceBill[];
}

export type CrmDirection = 'inbound' | 'outbound' | 'meeting' | 'note';
export type CrmInteractionStatus = 'logged' | 'follow_up_open' | 'done';

export interface CrmInteraction {
  id: string;
  contactId: string;
  channel: string;
  direction: CrmDirection;
  summary: string;
  commitment: string;
  followUpAt: string | null;
  status: CrmInteractionStatus;
  createdAt: string;
}

export interface CrmContactProfile {
  id: string;
  name: string;
  phoneE164: string;
  preferredChannel: string;
  activeHoursNote: string | null;
  lastInteractionAt: string | null;
  openCommitmentsCount: number;
  scheduledCount: number;
  recentInteractions: CrmInteraction[];
}

export interface CrmSnapshot {
  contacts: CrmContactProfile[];
  openFollowUps: CrmInteraction[];
}

export interface LifeOsReview {
  id: string;
  period: 'daily' | 'weekly' | 'quarterly';
  dateWib: string;
  highlights: string;
  blockers: string;
  nextFocus: string;
  createdAt: string;
}

export interface LifeOsMetricLog {
  id: string;
  metricId: string;
  dateWib: string;
  value: number;
  note: string;
  createdAt: string;
}

export interface LifeOsCustomMetric {
  id: string;
  name: string;
  unit: string;
  targetValue: number | null;
  logs: LifeOsMetricLog[];
}

export interface LifeOsExtrasSnapshot {
  reviews: LifeOsReview[];
  customMetrics: LifeOsCustomMetric[];
  recentCheckIns: Array<{
    dateWib: string;
    sleepHours: number;
    energyLevel: number;
    mentalState: string;
    tiltRiskLevel: string;
  }>;
}

export interface DocumentIntelAnalysis {
  fileName: string;
  format: 'txt' | 'md' | 'csv' | 'json' | 'docx' | 'pdf';
  wordCount: number;
  charCount: number;
  headings: string[];
  topKeywords: Array<{ term: string; count: number }>;
  excerpt: string;
  warning?: string;
  savedDocId?: string;
  savedMemoryId?: string;
}

export interface ResearchFinding {
  id: string;
  query: string;
  sourceTitle: string;
  sourceUrl: string;
  sourceKind: 'crossref' | 'arxiv' | 'local_doc' | 'manual';
  excerpt: string;
  retrievedAt: string;
  savedMemoryId: string | null;
  untrustedExternalContent: boolean;
}
