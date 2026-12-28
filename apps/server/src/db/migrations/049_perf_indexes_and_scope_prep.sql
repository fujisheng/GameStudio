-- Migration 049: Eliminate 15 empirically verified full-table SCAN queries,
-- add per-project member runtime state table for Wave 3 pause-isolation,
-- and add studio-scoped partial unique index on member_memory_topics.
-- Strictly additive & backward compatible for zero-downtime upgrade/rollback.

-- 1. 15 performance indexes eliminating full-table SCANs (audit track-b §2.4)
CREATE INDEX IF NOT EXISTS idx_scheduling_effects_effect_key
  ON scheduling_effects(effect_key);

CREATE INDEX IF NOT EXISTS idx_work_item_checklists_item_sort
  ON work_item_checklists(item_id, sort_order);

CREATE INDEX IF NOT EXISTS idx_work_items_parent_archived
  ON work_items(parent_item_id, archived_at);

CREATE INDEX IF NOT EXISTS idx_project_members_member_id
  ON project_members(member_id);

CREATE INDEX IF NOT EXISTS idx_scheduling_tickets_status_archived
  ON scheduling_tickets(status, archived_at);

CREATE INDEX IF NOT EXISTS idx_scheduling_tickets_explore_plan
  ON scheduling_tickets(explore_plan_id)
  WHERE explore_plan_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_gates_task_status
  ON gates(task_id, status);

CREATE INDEX IF NOT EXISTS idx_blockers_task_status
  ON blockers(task_id, status);

CREATE INDEX IF NOT EXISTS idx_worker_stream_project_created
  ON worker_stream_entries(project_id, created_at);

CREATE INDEX IF NOT EXISTS idx_task_runs_project_kind_status
  ON task_runs(project_id, run_kind, status);

CREATE INDEX IF NOT EXISTS idx_dispatch_messages_kind_status
  ON dispatch_messages(kind, status);

CREATE INDEX IF NOT EXISTS idx_org_ext_channels_enabled_direction
  ON org_external_channel_bindings(enabled, direction);

CREATE INDEX IF NOT EXISTS idx_project_dispatch_threads_orca_path
  ON project_dispatch_threads(orca_repo_path);

CREATE INDEX IF NOT EXISTS idx_task_dependencies_project_id
  ON task_dependencies(project_id);

CREATE INDEX IF NOT EXISTS idx_artifacts_project_created
  ON artifacts(project_id, created_at);

-- 2. Per-project bot runtime state (additive empty table for Wave 3 pause isolation)
CREATE TABLE IF NOT EXISTS member_project_runtime_state (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  is_paused INTEGER NOT NULL DEFAULT 0,
  paused_reason TEXT,
  consecutive_empty_turns INTEGER NOT NULL DEFAULT 0,
  last_turn_at INTEGER,
  updated_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, member_id)
);

CREATE INDEX IF NOT EXISTS idx_member_project_runtime_state_member
  ON member_project_runtime_state(member_id);

-- 3. Studio-scoped partial unique index on member_memory_topics (project_id IS NULL).
-- SQLite treats NULL != NULL in UNIQUE(member_id, project_id, slug); this migration
-- intentionally does NOT delete any existing business rows.
CREATE UNIQUE INDEX IF NOT EXISTS idx_member_memory_topics_studio_unique
  ON member_memory_topics(member_id, slug)
  WHERE project_id IS NULL;
