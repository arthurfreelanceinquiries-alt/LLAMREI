ALTER TABLE trading_journal_entries ADD COLUMN pnl_recorded INTEGER CHECK (pnl_recorded IN (0, 1));
