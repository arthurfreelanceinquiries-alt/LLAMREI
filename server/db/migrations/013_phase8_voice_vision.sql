CREATE TABLE media_permissions (
  capability TEXT PRIMARY KEY CHECK (capability IN ('microphone', 'screen', 'camera', 'computer_use')),
  opted_in INTEGER NOT NULL DEFAULT 0 CHECK (opted_in IN (0, 1)),
  updated_at TEXT NOT NULL,
  revoked_at TEXT
);

INSERT INTO media_permissions (capability, opted_in, updated_at, revoked_at) VALUES
  ('microphone', 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), NULL),
  ('screen', 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), NULL),
  ('camera', 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), NULL),
  ('computer_use', 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), NULL);

CREATE TABLE voice_metrics (
  id TEXT PRIMARY KEY,
  direction TEXT NOT NULL CHECK (direction IN ('stt', 'tts')),
  provider TEXT NOT NULL,
  duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0 AND duration_ms <= 600000),
  interrupted INTEGER NOT NULL DEFAULT 0 CHECK (interrupted IN (0, 1)),
  created_at TEXT NOT NULL
);
CREATE INDEX voice_metrics_dir_created ON voice_metrics(direction, created_at DESC);

CREATE TABLE vision_snapshots (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL CHECK (source IN ('screen', 'camera')),
  title TEXT NOT NULL,
  width INTEGER NOT NULL CHECK (width > 0 AND width <= 4096),
  height INTEGER NOT NULL CHECK (height > 0 AND height <= 4096),
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg', 'image/webp')),
  summary_text TEXT NOT NULL DEFAULT '',
  data_url TEXT NOT NULL,
  saved_to_vault_id TEXT REFERENCES memory_entries(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX vision_snapshots_created ON vision_snapshots(created_at DESC);

CREATE TABLE computer_use_logs (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  url TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('ok', 'denied', 'failed')),
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX computer_use_logs_created ON computer_use_logs(created_at DESC);
