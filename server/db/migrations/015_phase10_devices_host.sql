CREATE TABLE trusted_devices (
  id TEXT PRIMARY KEY,
  device_name TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'android',
  token_hash TEXT NOT NULL,
  capabilities_json TEXT NOT NULL DEFAULT '["widget_sync","alarm_ack"]',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  last_seen_at TEXT,
  last_ack_at TEXT,
  last_ack_status TEXT CHECK (last_ack_status IN ('verified', 'pending', 'offline', 'rejected', 'unknown')),
  created_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE TABLE device_acknowledgements (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  event_kind TEXT NOT NULL CHECK (event_kind IN ('alarm_ring', 'alarm_dismiss', 'alarm_snooze', 'notification_reply', 'widget_sync', 'boot_rearm', 'permission_check')),
  target_id TEXT NOT NULL DEFAULT '',
  outcome TEXT NOT NULL CHECK (outcome IN ('verified', 'pending', 'offline', 'rejected', 'unknown')),
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX device_ack_created ON device_acknowledgements(created_at DESC);
CREATE INDEX device_ack_device ON device_acknowledgements(device_id, created_at DESC);
