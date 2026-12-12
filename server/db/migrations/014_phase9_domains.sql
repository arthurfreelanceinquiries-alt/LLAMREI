ALTER TABLE trading_journal_entries ADD COLUMN risk_usd REAL;
ALTER TABLE trading_journal_entries ADD COLUMN setup_name TEXT NOT NULL DEFAULT '';
ALTER TABLE trading_journal_entries ADD COLUMN screenshot_note TEXT NOT NULL DEFAULT '';
ALTER TABLE trading_journal_entries ADD COLUMN checklist_passed INTEGER NOT NULL DEFAULT 0 CHECK (checklist_passed IN (0, 1));

-- Academic OS
CREATE TABLE academic_chapters (
  id TEXT PRIMARY KEY,
  chapter_number INTEGER NOT NULL CHECK (chapter_number > 0),
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'outline' CHECK (status IN ('outline', 'drafting', 'revision', 'advisor_review', 'approved')),
  word_count INTEGER NOT NULL DEFAULT 0 CHECK (word_count >= 0),
  target_words INTEGER NOT NULL DEFAULT 0 CHECK (target_words >= 0),
  revision_note TEXT NOT NULL DEFAULT '',
  linked_doc_id TEXT REFERENCES workspace_docs(id) ON DELETE SET NULL,
  linked_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE academic_sources (
  id TEXT PRIMARY KEY,
  citation_key TEXT NOT NULL UNIQUE,
  authors TEXT NOT NULL,
  year INTEGER,
  title TEXT NOT NULL,
  journal TEXT NOT NULL DEFAULT '',
  volume TEXT NOT NULL DEFAULT '',
  issue TEXT NOT NULL DEFAULT '',
  pages TEXT NOT NULL DEFAULT '',
  doi TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  verification_status TEXT NOT NULL DEFAULT 'manual' CHECK (verification_status IN ('manual', 'crossref_verified', 'unverified')),
  abstract_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE academic_courses (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  credits INTEGER NOT NULL DEFAULT 3 CHECK (credits >= 0 AND credits <= 12),
  semester TEXT NOT NULL DEFAULT '',
  target_grade TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE academic_assignments (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES academic_courses(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  weight_percent REAL NOT NULL DEFAULT 0 CHECK (weight_percent >= 0 AND weight_percent <= 100),
  score REAL CHECK (score >= 0),
  max_score REAL NOT NULL DEFAULT 100 CHECK (max_score > 0),
  due_at TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'submitted', 'graded')),
  linked_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

-- Personal Finance (read-only/recorded ledger; trading capital strictly isolated)
CREATE TABLE finance_accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('cash', 'bank', 'ewallet', 'savings', 'trading_capital')),
  currency TEXT NOT NULL DEFAULT 'IDR',
  balance REAL NOT NULL DEFAULT 0,
  is_trading_capital INTEGER NOT NULL DEFAULT 0 CHECK (is_trading_capital IN (0, 1)),
  updated_at TEXT NOT NULL
);

CREATE TABLE finance_transactions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES finance_accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('income', 'expense', 'transfer')),
  category TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount >= 0),
  description TEXT NOT NULL DEFAULT '',
  occurred_at TEXT NOT NULL,
  month_wib TEXT NOT NULL,
  receipt_ref TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX finance_tx_month ON finance_transactions(month_wib, occurred_at DESC);

CREATE TABLE finance_budgets (
  id TEXT PRIMARY KEY,
  month_wib TEXT NOT NULL,
  category TEXT NOT NULL,
  limit_amount REAL NOT NULL CHECK (limit_amount >= 0),
  UNIQUE(month_wib, category)
);

CREATE TABLE finance_bills (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount >= 0),
  due_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'upcoming' CHECK (status IN ('upcoming', 'paid', 'overdue')),
  account_id TEXT REFERENCES finance_accounts(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

-- Life OS reviews & custom user-defined metrics
CREATE TABLE lifeos_reviews (
  id TEXT PRIMARY KEY,
  period TEXT NOT NULL CHECK (period IN ('daily', 'weekly', 'quarterly')),
  date_wib TEXT NOT NULL,
  highlights TEXT NOT NULL DEFAULT '',
  blockers TEXT NOT NULL DEFAULT '',
  next_focus TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE lifeos_custom_metrics (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT '',
  target_value REAL,
  created_at TEXT NOT NULL
);

CREATE TABLE lifeos_metric_logs (
  id TEXT PRIMARY KEY,
  metric_id TEXT NOT NULL REFERENCES lifeos_custom_metrics(id) ON DELETE CASCADE,
  date_wib TEXT NOT NULL,
  value REAL NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

-- Personal CRM interactions & commitments
CREATE TABLE crm_interactions (
  id TEXT PRIMARY KEY,
  contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound', 'meeting', 'note')),
  summary TEXT NOT NULL,
  commitment TEXT NOT NULL DEFAULT '',
  follow_up_at TEXT,
  status TEXT NOT NULL DEFAULT 'logged' CHECK (status IN ('logged', 'follow_up_open', 'done')),
  created_at TEXT NOT NULL
);
CREATE INDEX crm_contact_created ON crm_interactions(contact_id, created_at DESC);

-- Research & Document Intelligence notes
CREATE TABLE research_notes (
  id TEXT PRIMARY KEY,
  query TEXT NOT NULL,
  source_title TEXT NOT NULL,
  source_url TEXT NOT NULL DEFAULT '',
  source_kind TEXT NOT NULL CHECK (source_kind IN ('crossref', 'arxiv', 'local_doc', 'manual')),
  excerpt TEXT NOT NULL,
  retrieved_at TEXT NOT NULL,
  saved_memory_id TEXT REFERENCES memory_entries(id) ON DELETE SET NULL
);
CREATE INDEX research_retrieved ON research_notes(retrieved_at DESC);
