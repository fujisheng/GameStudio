-- gamestudio:foreign_keys=off
-- Migration 053: Unified scheduling error taxonomy, 18-phase execution telemetry,
-- 4-mode workspace policy / leases / upgrade audit log, and explore_plans 'failed' status.
-- Strictly additive (except safe explore_plans CHECK rebuild preserving 100% of rows & index).
-- Does NOT drop or rebuild scheduling_tickets. All timestamps are INTEGER Unix epoch ms.

-- 1. Workspace leases (decoupled from ticket/session/runtime env)
CREATE TABLE IF NOT EXISTS workspace_leases (
  workspace_id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  ticket_id TEXT REFERENCES scheduling_tickets(id) ON DELETE SET NULL,
  parent_workspace_id TEXT REFERENCES workspace_leases(workspace_id) ON DELETE SET NULL,
  mode TEXT NOT NULL
    CHECK (mode IN ('shared_readonly', 'sparse_worktree', 'adaptive_worktree', 'full_worktree')),
  access_mode TEXT NOT NULL
    CHECK (access_mode IN ('readonly', 'scoped_write', 'full_write')),
  root_path TEXT NOT NULL,
  runtime_dir TEXT NOT NULL,
  branch_name TEXT,
  base_commit_sha TEXT,
  target_branch TEXT,
  analysis_target_mode TEXT
    CHECK (analysis_target_mode IS NULL OR analysis_target_mode IN ('working_tree', 'pinned_commit')),
  dirty_at_start INTEGER NOT NULL DEFAULT 0,
  sparse_paths_json TEXT NOT NULL DEFAULT '[]',
  expanded_paths_json TEXT NOT NULL DEFAULT '[]',
  lfs_mode TEXT NOT NULL DEFAULT 'skip'
    CHECK (lfs_mode IN ('skip', 'on_demand', 'full')),
  pulled_lfs_json TEXT NOT NULL DEFAULT '[]',
  full_checkout_reason TEXT,
  user_authorized_write INTEGER NOT NULL DEFAULT 0,
  fallback_reason TEXT,
  lock_mode TEXT NOT NULL DEFAULT 'shared_read'
    CHECK (lock_mode IN ('shared_read', 'exclusive_write')),
  lock_holder_id TEXT,
  estimated_bytes INTEGER NOT NULL DEFAULT 0,
  actual_disk_bytes INTEGER NOT NULL DEFAULT 0,
  checked_out_files INTEGER NOT NULL DEFAULT 0,
  prep_duration_ms INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'preparing'
    CHECK (status IN ('preparing', 'active', 'upgrading', 'preserved_dirty', 'cleaned', 'failed')),
  gc_after INTEGER,
  gc_blocked_reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  cleaned_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_workspace_leases_project_status
  ON workspace_leases(project_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_workspace_leases_ticket
  ON workspace_leases(ticket_id)
  WHERE ticket_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_workspace_leases_gc_after
  ON workspace_leases(gc_after)
  WHERE gc_after IS NOT NULL AND status IN ('active', 'preserved_dirty', 'failed');

-- 2. Immutable audit log for every dynamic mode promotion / attempt
CREATE TABLE IF NOT EXISTS workspace_upgrade_events (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  ticket_id TEXT REFERENCES scheduling_tickets(id) ON DELETE SET NULL,
  from_workspace_id TEXT REFERENCES workspace_leases(workspace_id) ON DELETE SET NULL,
  to_workspace_id TEXT REFERENCES workspace_leases(workspace_id) ON DELETE SET NULL,
  from_mode TEXT NOT NULL
    CHECK (from_mode IN ('shared_readonly', 'sparse_worktree', 'adaptive_worktree', 'full_worktree')),
  to_mode TEXT NOT NULL
    CHECK (to_mode IN ('shared_readonly', 'sparse_worktree', 'adaptive_worktree', 'full_worktree')),
  trigger_source TEXT NOT NULL
    CHECK (trigger_source IN ('auto_policy', 'user_approved', 'agent_within_auth', 'unity_guard', 'provider_fallback')),
  approved_by_user_id TEXT,
  reason TEXT NOT NULL,
  full_checkout_reason TEXT,
  diff_transfer_method TEXT
    CHECK (diff_transfer_method IS NULL OR diff_transfer_method IN ('none', 'in_place_expand', 'patch_transfer')),
  added_paths_json TEXT NOT NULL DEFAULT '[]',
  estimated_delta_bytes INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL
    CHECK (status IN ('pending_approval', 'approved', 'completed', 'denied', 'failed')),
  error_text TEXT,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_workspace_upgrade_events_ticket
  ON workspace_upgrade_events(ticket_id, created_at DESC)
  WHERE ticket_id IS NOT NULL;

-- 3. Additive error taxonomy, telemetry, and workspace pointers on scheduling_tickets
--    (existing status & workspace_mode CHECK constraints remain untouched!)
ALTER TABLE scheduling_tickets ADD COLUMN error_category TEXT;
ALTER TABLE scheduling_tickets ADD COLUMN error_detail_json TEXT;
ALTER TABLE scheduling_tickets ADD COLUMN requires_user_action INTEGER NOT NULL DEFAULT 0;
ALTER TABLE scheduling_tickets ADD COLUMN execution_phase TEXT;
ALTER TABLE scheduling_tickets ADD COLUMN execution_telemetry_json TEXT;
ALTER TABLE scheduling_tickets ADD COLUMN workspace_id TEXT;
ALTER TABLE scheduling_tickets ADD COLUMN access_mode TEXT DEFAULT 'scoped_write';
ALTER TABLE scheduling_tickets ADD COLUMN requested_workspace_mode TEXT;
ALTER TABLE scheduling_tickets ADD COLUMN full_checkout_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_scheduling_tickets_workspace_id
  ON scheduling_tickets(workspace_id)
  WHERE workspace_id IS NOT NULL;

-- 4. Additive error taxonomy columns on scheduling_assignments
ALTER TABLE scheduling_assignments ADD COLUMN error_category TEXT;
ALTER TABLE scheduling_assignments ADD COLUMN error_detail_json TEXT;

-- 5. Additive per-project workspace policy JSON on project_org_configs
ALTER TABLE project_org_configs ADD COLUMN workspace_policy_json TEXT;

-- 6. Safe rebuild of explore_plans to add 'failed' status plus failure_reason & failed_at
--    (verified zero external FK references across migrations 001..052).
CREATE TABLE explore_plans_new (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'exploring'
    CHECK (status IN ('exploring', 'ready', 'saved', 'expanded', 'archived', 'failed')),
  lane TEXT NOT NULL DEFAULT 'L3_tech_explore',
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  plan_json TEXT NOT NULL,
  expanded_ticket_ids_json TEXT NOT NULL DEFAULT '[]',
  preview_html_path TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  failure_reason TEXT,
  failed_at INTEGER
);

INSERT INTO explore_plans_new (
  id, project_id, status, lane, title, summary, plan_json,
  expanded_ticket_ids_json, preview_html_path, created_at, updated_at,
  failure_reason, failed_at
)
SELECT
  id, project_id, status, lane, title, summary, plan_json,
  expanded_ticket_ids_json, preview_html_path, created_at, updated_at,
  NULL, NULL
FROM explore_plans;

DROP TABLE explore_plans;
ALTER TABLE explore_plans_new RENAME TO explore_plans;

CREATE INDEX IF NOT EXISTS idx_explore_plans_project_updated
  ON explore_plans(project_id, updated_at DESC);
