-- Migration 050: Unified member runtime, supervisor missions, dynamic groups,
-- resident brain sessions, mind checkpoints, per-project runtime policy configs,
-- worktree GC scheduling, and create_group permission backfill.
-- 100% additive; zero table/column drops; all timestamps are INTEGER Unix epoch ms.
-- Note: work_items.parent_item_id already exists from migration 040 and is NOT re-added.

-- 1. Root supervisor missions (project or studio-global scope)
CREATE TABLE IF NOT EXISTS supervisor_missions (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  scope_kind TEXT NOT NULL DEFAULT 'project'
    CHECK (scope_kind IN ('project', 'global')),
  origin_thread_id TEXT,
  origin_message_id TEXT,
  owner_member_id TEXT NOT NULL,
  requested_by_user_id TEXT,
  title TEXT NOT NULL,
  original_request_text TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'in_progress', 'awaiting_summary', 'completed', 'blocked', 'canceled')),
  delegation_mode TEXT NOT NULL DEFAULT 'smart'
    CHECK (delegation_mode IN ('smart', 'team_first', 'direct_agents')),
  summary_cadence TEXT NOT NULL DEFAULT 'batch_closure'
    CHECK (summary_cadence IN ('batch_closure', 'per_ticket', 'on_demand')),
  token_economy_mode TEXT NOT NULL DEFAULT 'balanced'
    CHECK (token_economy_mode IN ('balanced', 'ultra_lean', 'quality_first')),
  summary_emitted_at INTEGER,
  summary_message_id TEXT,
  total_coord_tokens INTEGER NOT NULL DEFAULT 0,
  total_worker_tokens INTEGER NOT NULL DEFAULT 0,
  total_cached_tokens INTEGER NOT NULL DEFAULT 0,
  total_cost_usd REAL NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_supervisor_missions_project_status
  ON supervisor_missions(project_id, status);

CREATE INDEX IF NOT EXISTS idx_supervisor_missions_owner_status
  ON supervisor_missions(owner_member_id, status);

-- 2. scheduling_tickets: mission link, batch grouping & worktree GC deadline
ALTER TABLE scheduling_tickets
  ADD COLUMN mission_id TEXT REFERENCES supervisor_missions(id) ON DELETE SET NULL;
ALTER TABLE scheduling_tickets ADD COLUMN batch_id TEXT;
ALTER TABLE scheduling_tickets ADD COLUMN worktree_gc_after INTEGER;

CREATE INDEX IF NOT EXISTS idx_scheduling_tickets_mission
  ON scheduling_tickets(mission_id)
  WHERE mission_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_scheduling_tickets_batch
  ON scheduling_tickets(batch_id)
  WHERE batch_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_scheduling_tickets_worktree_gc_after
  ON scheduling_tickets(worktree_gc_after)
  WHERE worktree_gc_after IS NOT NULL;

-- 3. work_items: mission link (parent_item_id already exists from migration 040)
ALTER TABLE work_items
  ADD COLUMN mission_id TEXT REFERENCES supervisor_missions(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_work_items_mission
  ON work_items(mission_id)
  WHERE mission_id IS NOT NULL;

-- 4. bot_turns: cached tokens, usage telemetry source, tier, mission link & warm-session reuse flag
ALTER TABLE bot_turns ADD COLUMN cached_input_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bot_turns
  ADD COLUMN usage_source TEXT NOT NULL DEFAULT 'estimated'
  CHECK (usage_source IN ('provider_actual', 'estimated'));
ALTER TABLE bot_turns ADD COLUMN model_tier TEXT;
ALTER TABLE bot_turns
  ADD COLUMN mission_id TEXT REFERENCES supervisor_missions(id) ON DELETE SET NULL;
ALTER TABLE bot_turns ADD COLUMN warm_session_reused INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_bot_turns_mission
  ON bot_turns(mission_id)
  WHERE mission_id IS NOT NULL;

-- 5. org_threads: dynamic alignment group lifecycle & guardrails
ALTER TABLE org_threads ADD COLUMN is_dynamic_group INTEGER NOT NULL DEFAULT 0;
ALTER TABLE org_threads ADD COLUMN group_max_messages INTEGER;
ALTER TABLE org_threads ADD COLUMN group_max_turns_per_member INTEGER;
ALTER TABLE org_threads
  ADD COLUMN group_status TEXT NOT NULL DEFAULT 'active'
  CHECK (group_status IN ('active', 'concluded', 'archived'));
ALTER TABLE org_threads
  ADD COLUMN mission_id TEXT REFERENCES supervisor_missions(id) ON DELETE SET NULL;
ALTER TABLE org_threads ADD COLUMN concluded_at INTEGER;

CREATE INDEX IF NOT EXISTS idx_org_threads_dynamic_group
  ON org_threads(project_id, is_dynamic_group, group_status);

-- 6. Dedicated additive per-project runtime policy overrides table
CREATE TABLE IF NOT EXISTS project_org_configs (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  token_economy_mode TEXT
    CHECK (token_economy_mode IS NULL OR token_economy_mode IN ('balanced', 'ultra_lean', 'quality_first')),
  delegation_mode TEXT
    CHECK (delegation_mode IS NULL OR delegation_mode IN ('smart', 'team_first', 'direct_agents')),
  auto_group_mode TEXT
    CHECK (auto_group_mode IS NULL OR auto_group_mode IN ('allow_project_auto', 'propose_first', 'manual_only')),
  summary_cadence TEXT
    CHECK (summary_cadence IS NULL OR summary_cadence IN ('batch_closure', 'per_ticket', 'on_demand')),
  updated_at INTEGER NOT NULL
);

-- 7. Member resident brain sessions (single logical session per project+member)
CREATE TABLE IF NOT EXISTS member_resident_sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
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

CREATE INDEX IF NOT EXISTS idx_member_resident_sessions_status_active
  ON member_resident_sessions(status, last_active_at);

-- 8. Member mind checkpoints (compacted snapshots of resident brain sessions)
CREATE TABLE IF NOT EXISTS member_mind_checkpoints (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  resident_session_id TEXT NOT NULL REFERENCES member_resident_sessions(id) ON DELETE CASCADE,
  checkpoint_seq INTEGER NOT NULL,
  summary_md TEXT NOT NULL,
  covered_until_cursor TEXT,
  ledger_hash TEXT,
  approx_tokens INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_member_mind_checkpoints_member_seq
  ON member_mind_checkpoints(project_id, member_id, checkpoint_seq DESC);

-- 9. Idempotent JSON boolean backfill for create_group permission on director/manager archetypes,
--    starter director template (+ v1 snapshot), and existing director/manager project_members rows.
UPDATE archetypes
SET default_permissions_json = json_set(default_permissions_json, '$.create_group', json('true'))
WHERE id IN ('director', 'manager')
  AND json_valid(default_permissions_json)
  AND json_extract(default_permissions_json, '$.create_group') IS NULL;

UPDATE member_templates
SET default_permissions_json = json_set(default_permissions_json, '$.create_group', json('true'))
WHERE id = 'tpl-starter-director'
  AND json_valid(default_permissions_json)
  AND json_extract(default_permissions_json, '$.create_group') IS NULL;

UPDATE member_template_versions
SET spec_json = json_set(spec_json, '$.defaultPermissions.create_group', json('true'))
WHERE template_id = 'tpl-starter-director'
  AND version = 1
  AND json_valid(spec_json)
  AND json_type(spec_json, '$.defaultPermissions') = 'object'
  AND json_extract(spec_json, '$.defaultPermissions.create_group') IS NULL;

UPDATE project_members
SET permissions_json = json_set(permissions_json, '$.create_group', json('true'))
WHERE org_role IN ('director', 'manager')
  AND json_valid(permissions_json)
  AND json_extract(permissions_json, '$.create_group') IS NULL;
