-- GameStudio 升级迁移 020：多 CLI 模型额度冷却、自动切换策略与跨 CLI 交互/交接账本

ALTER TABLE studio_settings
  ADD COLUMN model_fallback_policy_json TEXT NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS scheduling_quota_cooldowns (
  quota_pool_key TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL,
  pool_id TEXT NOT NULL,
  exhausted_at INTEGER NOT NULL,
  cooldown_until INTEGER NOT NULL,
  reset_hint TEXT,
  last_error TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'runtime_error',
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_quota_cooldowns_provider_until
  ON scheduling_quota_cooldowns(provider_id, cooldown_until);

CREATE TABLE IF NOT EXISTS scheduling_interactions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  ticket_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('handoff', 'consult', 'review', 'delegate')),
  from_assignment_id TEXT,
  to_assignment_id TEXT,
  from_provider_id TEXT NOT NULL,
  from_model_id TEXT,
  to_provider_id TEXT NOT NULL,
  to_model_id TEXT,
  from_seq INTEGER NOT NULL DEFAULT 0,
  to_seq INTEGER NOT NULL DEFAULT 0,
  git_sha TEXT,
  reason TEXT NOT NULL DEFAULT '',
  summary_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scheduling_interactions_ticket_created
  ON scheduling_interactions(ticket_id, created_at ASC);
