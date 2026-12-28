-- Migration 052: Studio-global multi-bot & cross-project group chat scope tables.
-- Rationale:
--   SQLite runs with PRAGMA foreign_keys = ON, and STUDIO_GLOBAL_SCOPE_ID ('__studio_global__')
--   must never be inserted into the `projects` table (would pollute project listings, overview,
--   and migrations). All 10 org-bus/runtime tables enforce `project_id REFERENCES projects(id)`.
--   Following the additive precedent of 022_studio_global_dispatch.sql, this migration adds
--   mirror tables strictly constrained to `project_id = '__studio_global__'` with identical
--   column definitions, real FKs to `members`/`users`/`role_profiles`/`runners`/`supervisor_missions`,
--   zero DROP TABLE/DROP COLUMN, and INTEGER Unix epoch ms timestamps.

-- 1. Global member bindings (mirrors project_members: 001 + 040 + 043)
CREATE TABLE IF NOT EXISTS studio_global_members (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT '__studio_global__' CHECK (project_id = '__studio_global__'),
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  role_override_id TEXT REFERENCES role_profiles(id) ON DELETE SET NULL,
  runner_override_id TEXT REFERENCES runners(id) ON DELETE SET NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  org_role TEXT NOT NULL DEFAULT 'member',
  title TEXT NOT NULL DEFAULT '',
  reports_to_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  permissions_json TEXT NOT NULL DEFAULT '{}',
  notify_prefs_json TEXT NOT NULL DEFAULT '{}',
  source_template_id TEXT,
  source_template_version INTEGER,
  template_snapshot_json TEXT NOT NULL DEFAULT '{}',
  overrides_json TEXT NOT NULL DEFAULT '{}',
  budget_override_json TEXT NOT NULL DEFAULT '{}',
  read_scope_override_json TEXT NOT NULL DEFAULT '{}',
  joined_at INTEGER NOT NULL DEFAULT 0,
  UNIQUE (project_id, member_id)
);

CREATE INDEX IF NOT EXISTS idx_sg_members_member_id
  ON studio_global_members(member_id);

CREATE INDEX IF NOT EXISTS idx_sg_members_reports_to
  ON studio_global_members(project_id, reports_to_member_id)
  WHERE reports_to_member_id IS NOT NULL;

-- 2. Global org threads (mirrors org_threads: 041 + 045 + 050)
CREATE TABLE IF NOT EXISTS studio_global_org_threads (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT '__studio_global__' CHECK (project_id = '__studio_global__'),
  kind TEXT NOT NULL CHECK (kind IN ('home', 'channel', 'dm', 'item')),
  title TEXT NOT NULL DEFAULT '',
  owner_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  work_item_id TEXT,
  is_private INTEGER NOT NULL DEFAULT 0,
  participants_json TEXT NOT NULL DEFAULT '[]',
  version INTEGER NOT NULL DEFAULT 1,
  created_by_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  description TEXT NOT NULL DEFAULT '',
  settings_json TEXT NOT NULL DEFAULT '{}',
  archived_at INTEGER,
  is_dynamic_group INTEGER NOT NULL DEFAULT 0,
  group_max_messages INTEGER,
  group_max_turns_per_member INTEGER,
  group_status TEXT NOT NULL DEFAULT 'active'
    CHECK (group_status IN ('active', 'concluded', 'archived')),
  mission_id TEXT REFERENCES supervisor_missions(id) ON DELETE SET NULL,
  concluded_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sg_org_threads_home
  ON studio_global_org_threads(project_id, owner_member_id)
  WHERE kind = 'home' AND owner_member_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sg_org_threads_project
  ON studio_global_org_threads(project_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_sg_org_threads_project_active
  ON studio_global_org_threads(project_id, archived_at, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_sg_org_threads_dynamic_group
  ON studio_global_org_threads(project_id, is_dynamic_group, group_status);

-- 3. Global org messages (mirrors org_messages: 041 + 051)
CREATE TABLE IF NOT EXISTS studio_global_org_messages (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT '__studio_global__' CHECK (project_id = '__studio_global__'),
  thread_id TEXT NOT NULL REFERENCES studio_global_org_threads(id) ON DELETE CASCADE,
  msg_type TEXT NOT NULL
    CHECK (msg_type IN ('chat', 'question', 'answer', 'assign', 'handoff', 'status', 'report', 'escalation', 'decision', 'system')),
  author_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  author_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  reply_to_message_id TEXT REFERENCES studio_global_org_messages(id) ON DELETE SET NULL,
  work_item_id TEXT,
  subject TEXT NOT NULL DEFAULT '',
  body_md TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL DEFAULT '{}',
  hop_count INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT,
  source_dispatch_message_id TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sg_org_messages_idempotency
  ON studio_global_org_messages(project_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_sg_org_messages_source_dispatch_msg
  ON studio_global_org_messages(source_dispatch_message_id)
  WHERE source_dispatch_message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sg_org_messages_thread
  ON studio_global_org_messages(thread_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_sg_org_messages_project_thread_created
  ON studio_global_org_messages(project_id, thread_id, created_at ASC);

-- 4. Global org deliveries (mirrors org_deliveries: 041)
CREATE TABLE IF NOT EXISTS studio_global_org_deliveries (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT '__studio_global__' CHECK (project_id = '__studio_global__'),
  thread_id TEXT NOT NULL REFERENCES studio_global_org_threads(id) ON DELETE CASCADE,
  message_id TEXT NOT NULL REFERENCES studio_global_org_messages(id) ON DELETE CASCADE,
  recipient_member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  recipient_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT NOT NULL
    CHECK (reason IN ('direct', 'mention', 'role_mention', 'all_mention', 'thread_participant', 'reply', 'escalation', 'digest')),
  wake_requested INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'unread'
    CHECK (status IN ('unread', 'read', 'acted', 'dismissed', 'held')),
  held_reason TEXT,
  read_at INTEGER,
  acted_at INTEGER,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (message_id, recipient_member_id)
);

CREATE INDEX IF NOT EXISTS idx_sg_org_deliveries_user
  ON studio_global_org_deliveries(recipient_user_id, status, updated_at DESC)
  WHERE recipient_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sg_org_deliveries_member
  ON studio_global_org_deliveries(recipient_member_id, status, updated_at DESC);

-- 5. Global org mentions (mirrors org_mentions: 041)
CREATE TABLE IF NOT EXISTS studio_global_org_mentions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT '__studio_global__' CHECK (project_id = '__studio_global__'),
  message_id TEXT NOT NULL REFERENCES studio_global_org_messages(id) ON DELETE CASCADE,
  mention_kind TEXT NOT NULL CHECK (mention_kind IN ('member', 'role', 'template', 'all')),
  mention_key TEXT NOT NULL,
  resolved_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sg_org_mentions_message
  ON studio_global_org_mentions(message_id);

-- 6. Global bot turns (mirrors bot_turns: 042 + 050)
CREATE TABLE IF NOT EXISTS studio_global_bot_turns (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT '__studio_global__' CHECK (project_id = '__studio_global__'),
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  trigger_kind TEXT NOT NULL
    CHECK (trigger_kind IN ('message', 'work_item', 'ticket_result', 'checkback', 'digest', 'manual', 'system')),
  trigger_message_id TEXT REFERENCES studio_global_org_messages(id) ON DELETE SET NULL,
  trigger_delivery_id TEXT REFERENCES studio_global_org_deliveries(id) ON DELETE SET NULL,
  trigger_item_id TEXT,
  trigger_ticket_id TEXT,
  thread_id TEXT REFERENCES studio_global_org_threads(id) ON DELETE SET NULL,
  on_behalf_of_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  on_behalf_of_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  idempotency_key TEXT,
  hop_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'completed', 'held', 'failed', 'canceled', 'noop')),
  outcome TEXT NOT NULL DEFAULT 'pending'
    CHECK (outcome IN ('pending', 'acted', 'no_reply', 'held', 'failed', 'canceled', 'empty_turn')),
  held_reason TEXT,
  provider_id TEXT,
  model_id TEXT,
  model_effort TEXT,
  driver_name TEXT,
  read_scope_tier TEXT NOT NULL DEFAULT 'R0'
    CHECK (read_scope_tier IN ('R0', 'R1', 'R2')),
  input_snapshot_json TEXT NOT NULL DEFAULT '{}',
  context_refs_json TEXT NOT NULL DEFAULT '[]',
  actions_json TEXT NOT NULL DEFAULT '[]',
  output_text TEXT NOT NULL DEFAULT '',
  error_message TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  cached_input_tokens INTEGER NOT NULL DEFAULT 0,
  usage_source TEXT NOT NULL DEFAULT 'estimated'
    CHECK (usage_source IN ('provider_actual', 'estimated')),
  model_tier TEXT,
  mission_id TEXT REFERENCES supervisor_missions(id) ON DELETE SET NULL,
  warm_session_reused INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd REAL NOT NULL DEFAULT 0,
  tool_call_count INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER,
  ended_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sg_bot_turns_idempotency
  ON studio_global_bot_turns(project_id, member_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sg_bot_turns_project_member
  ON studio_global_bot_turns(project_id, member_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sg_bot_turns_project_created
  ON studio_global_bot_turns(project_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sg_bot_turns_project_thread
  ON studio_global_bot_turns(project_id, thread_id, created_at DESC)
  WHERE thread_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sg_bot_turns_mission
  ON studio_global_bot_turns(mission_id)
  WHERE mission_id IS NOT NULL;

-- 7. Global guardrail events (mirrors org_guardrail_events: 042)
CREATE TABLE IF NOT EXISTS studio_global_guardrail_events (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT '__studio_global__' CHECK (project_id = '__studio_global__'),
  member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  turn_id TEXT REFERENCES studio_global_bot_turns(id) ON DELETE SET NULL,
  thread_id TEXT REFERENCES studio_global_org_threads(id) ON DELETE SET NULL,
  message_id TEXT REFERENCES studio_global_org_messages(id) ON DELETE SET NULL,
  work_item_id TEXT,
  guardrail_code TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'warning' CHECK (severity IN ('info', 'warning', 'critical')),
  summary TEXT NOT NULL DEFAULT '',
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sg_guardrail_events_project
  ON studio_global_guardrail_events(project_id, created_at DESC);

-- 8. Global member runtime state (mirrors member_project_runtime_state: 049)
CREATE TABLE IF NOT EXISTS studio_global_member_runtime_state (
  project_id TEXT NOT NULL DEFAULT '__studio_global__' CHECK (project_id = '__studio_global__'),
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  is_paused INTEGER NOT NULL DEFAULT 0,
  paused_reason TEXT,
  consecutive_empty_turns INTEGER NOT NULL DEFAULT 0,
  last_turn_at INTEGER,
  updated_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, member_id)
);

CREATE INDEX IF NOT EXISTS idx_sg_member_runtime_state_member
  ON studio_global_member_runtime_state(member_id);

-- 9. Global resident brain sessions (mirrors member_resident_sessions: 050)
CREATE TABLE IF NOT EXISTS studio_global_resident_sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT '__studio_global__' CHECK (project_id = '__studio_global__'),
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  provider_id TEXT,
  model_id TEXT,
  driver_session_id TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'hibernated', 'rotating')),
  last_event_cursor TEXT,
  last_ledger_hash TEXT,
  turn_count INTEGER NOT NULL DEFAULT 0,
  approx_context_tokens INTEGER NOT NULL DEFAULT 0,
  latest_checkpoint_id TEXT,
  last_active_at INTEGER NOT NULL,
  hibernated_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (project_id, member_id)
);

CREATE INDEX IF NOT EXISTS idx_sg_resident_sessions_status_active
  ON studio_global_resident_sessions(status, last_active_at);

-- 10. Global mind checkpoints (mirrors member_mind_checkpoints: 050)
CREATE TABLE IF NOT EXISTS studio_global_mind_checkpoints (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT '__studio_global__' CHECK (project_id = '__studio_global__'),
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  resident_session_id TEXT NOT NULL REFERENCES studio_global_resident_sessions(id) ON DELETE CASCADE,
  checkpoint_seq INTEGER NOT NULL,
  summary_md TEXT NOT NULL,
  covered_until_cursor TEXT,
  ledger_hash TEXT,
  approx_tokens INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sg_mind_checkpoints_member_seq
  ON studio_global_mind_checkpoints(project_id, member_id, checkpoint_seq DESC);
