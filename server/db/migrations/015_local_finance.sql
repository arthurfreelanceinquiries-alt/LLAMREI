CREATE TABLE finance_entries (
  id TEXT PRIMARY KEY,
  book TEXT NOT NULL CHECK (book IN ('personal', 'trading')),
  currency TEXT NOT NULL CHECK (currency IN ('IDR', 'USD')),
  kind TEXT NOT NULL CHECK (kind IN ('income', 'expense', 'bill')),
  state TEXT NOT NULL CHECK (state IN ('recorded', 'planned')),
  recorded_on TEXT NOT NULL,
  due_on TEXT,
  category TEXT NOT NULL,
  category_key TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  note TEXT NOT NULL DEFAULT '',
  document_id TEXT REFERENCES workspace_docs(id) ON DELETE SET NULL,
  request_hash TEXT NOT NULL,
  CHECK (state = 'recorded' OR kind = 'bill'),
  CHECK ((kind = 'bill') = (due_on IS NOT NULL))
);
CREATE INDEX finance_entry_scope ON finance_entries(book, currency, recorded_on DESC);

CREATE TABLE finance_budgets (
  book TEXT NOT NULL CHECK (book IN ('personal', 'trading')),
  currency TEXT NOT NULL CHECK (currency IN ('IDR', 'USD')),
  month TEXT NOT NULL,
  category_key TEXT NOT NULL,
  category TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
  PRIMARY KEY (book, currency, month, category_key)
);
