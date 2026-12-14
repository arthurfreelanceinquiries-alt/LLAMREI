-- Blueprint v3 A4: Unify mission/correlation IDs across agent dispatch and audit logs
ALTER TABLE agent_audit_logs ADD COLUMN mission_id TEXT;
CREATE INDEX IF NOT EXISTS idx_agent_audit_logs_mission ON agent_audit_logs(mission_id);
