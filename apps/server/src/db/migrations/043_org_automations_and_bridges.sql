-- Migration 043: Phase 3 — Studio-level cross-project members, per-project budget/readScope overrides,
-- org member automations & event waits, external channel bindings & redacted delivery logs,
-- and scoped org bridge tokens for CLI / Orca bidirectional integration.
-- Purely additive; zero foreign key violations; empty new tables on startup.

-- 1. Studio-level cross-project member flags & per-project isolation overrides
ALTER TABLE members ADD COLUMN studio_shared INTEGER NOT NULL DEFAULT 0;
ALTER TABLE members ADD COLUMN studio_member_note TEXT NOT NULL DEFAULT '';

ALTER TABLE project_members ADD COLUMN budget_override_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE project_members ADD COLUMN read_scope_override_json TEXT NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS idx_members_studio_shared
  ON members(studio_shared, is_active, kind);

-- 2. Member automations & event waits (scheduled / event / once / watch_merge)
CREATE TABLE IF NOT EXISTS org_member_automations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  trigger_kind TEXT NOT NULL CHECK (trigger_kind IN ('scheduled', 'event', 'once', 'watch_merge')),
  trigger_config_json TEXT NOT NULL DEFAULT '{}',
  precheck_json TEXT NOT NULL DEFAULT '{}',
  action_kind TEXT NOT NULL CHECK (action_kind IN ('wake_member', 'post_message', 'checkback_item', 'escalate_owner')),
  action_config_json TEXT NOT NULL DEFAULT '{}',
  enabled INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed', 'escalated', 'failed')),
  due_at INTEGER,
  next_run_at INTEGER,
  last_run_at INTEGER,
  last_status TEXT,
  last_error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 100,
  cooldown_seconds INTEGER NOT NULL DEFAULT 60,
  max_runs_per_hour INTEGER NOT NULL DEFAULT 12,
  max_runs_per_day INTEGER NOT NULL DEFAULT 48,
  created_by_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_org_automations_due
  ON org_member_automations(enabled, status, next_run_at)
  WHERE enabled = 1 AND status = 'active' AND next_run_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_org_automations_project_event
  ON org_member_automations(project_id, enabled, status, trigger_kind);

CREATE INDEX IF NOT EXISTS idx_org_automations_member
  ON org_member_automations(project_id, member_id, created_at DESC);

-- 3. Automation run audit & idempotency ledger
CREATE TABLE IF NOT EXISTS org_automation_runs (
  id TEXT PRIMARY KEY,
  automation_id TEXT NOT NULL REFERENCES org_member_automations(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  trigger_event TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('executed', 'skipped_precheck', 'skipped_rate_limit', 'skipped_dedupe', 'escalated', 'failed')),
  summary TEXT NOT NULL DEFAULT '',
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  UNIQUE (automation_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_org_automation_runs_lookup
  ON org_automation_runs(automation_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_org_automation_runs_project_ts
  ON org_automation_runs(project_id, created_at DESC);

-- 4. External channel bindings (secrets encrypted at rest; NO plaintext column)
CREATE TABLE IF NOT EXISTS org_external_channel_bindings (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  channel_kind TEXT NOT NULL CHECK (channel_kind IN ('generic_webhook', 'slack', 'feishu', 'telegram', 'orca_bridge', 'custom')),
  direction TEXT NOT NULL DEFAULT 'both' CHECK (direction IN ('inbound', 'outbound', 'both')),
  endpoint_url TEXT,
  secret_encrypted TEXT,
  secret_hash TEXT,
  secret_hint TEXT,
  routing_config_json TEXT NOT NULL DEFAULT '{}',
  enabled INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'unconfigured' CHECK (status IN ('unconfigured', 'ready', 'error', 'disabled')),
  last_error TEXT,
  last_delivery_at INTEGER,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_org_ext_channels_project
  ON org_external_channel_bindings(project_id, enabled, channel_kind);

-- 5. External channel delivery & inbound replay-protection ledger
CREATE TABLE IF NOT EXISTS org_external_channel_deliveries (
  id TEXT PRIMARY KEY,
  binding_id TEXT NOT NULL REFERENCES org_external_channel_bindings(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  event_type TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'delivered', 'rejected', 'failed', 'duplicate')),
  http_status INTEGER,
  error_message TEXT,
  payload_summary_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  UNIQUE (binding_id, direction, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_org_ext_deliveries_binding
  ON org_external_channel_deliveries(binding_id, created_at DESC);

-- 6. Scoped org bridge tokens (SHA-256 hash stored; plaintext returned once on create)
CREATE TABLE IF NOT EXISTS org_bridge_tokens (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  actor_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  scopes_json TEXT NOT NULL DEFAULT '["org:read","org:bridge"]',
  external_peer_id TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  expires_at INTEGER,
  last_used_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_org_bridge_tokens_project
  ON org_bridge_tokens(project_id, enabled);
