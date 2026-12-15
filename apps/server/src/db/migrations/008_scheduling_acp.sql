-- GameStudio 升级迁移 008：自研 ACP 任务调度引擎、持久 Effects Outbox、项目内 Worktree 与串行合入队列

CREATE TABLE IF NOT EXISTS scheduling_tickets (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  mandate TEXT NOT NULL,
  role_label TEXT NOT NULL DEFAULT '开发',
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN (
      'queued',
      'running',
      'waiting_human',
      'ready_to_merge',
      'merging',
      'merge_blocked',
      'merged',
      'blocked',
      'failed',
      'stopped'
    )),
  workspace_mode TEXT NOT NULL DEFAULT 'isolated_worktree'
    CHECK (workspace_mode IN ('isolated_worktree', 'serial_shared')),
  worktree_path TEXT,
  branch_name TEXT,
  base_git_ref TEXT,
  target_branch TEXT,
  merge_commit_sha TEXT,
  retained_reason TEXT,
  depends_on_json TEXT NOT NULL DEFAULT '[]',
  origin_message_id TEXT,
  active_assignment_id TEXT,
  provider_id TEXT NOT NULL DEFAULT 'antigravity',
  model_id TEXT,
  latest_report_json TEXT,
  human_action TEXT,
  handed_back_triggers_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  ended_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_scheduling_tickets_project_status
  ON scheduling_tickets(project_id, status, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_scheduling_tickets_branch
  ON scheduling_tickets(branch_name)
  WHERE branch_name IS NOT NULL;

CREATE TABLE IF NOT EXISTS scheduling_assignments (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES scheduling_tickets(id) ON DELETE CASCADE,
  attempt_no INTEGER NOT NULL DEFAULT 1,
  role TEXT NOT NULL DEFAULT 'worker'
    CHECK (role IN ('worker', 'integrator')),
  provider_id TEXT NOT NULL,
  model_id TEXT,
  driver_session_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'running', 'completed', 'failed', 'interrupted', 'stopped')),
  last_error TEXT,
  started_at INTEGER,
  ended_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scheduling_assignments_ticket
  ON scheduling_assignments(ticket_id, attempt_no DESC);

CREATE TABLE IF NOT EXISTS scheduling_inputs (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES scheduling_tickets(id) ON DELETE CASCADE,
  trigger_id TEXT NOT NULL,
  kind TEXT NOT NULL
    CHECK (kind IN ('origin', 'attach', 'note', 'human_reply', 'recovery', 'merge_conflict')),
  from_human INTEGER NOT NULL DEFAULT 0,
  text TEXT NOT NULL,
  delivered_at INTEGER,
  read_at INTEGER,
  handed_back_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scheduling_inputs_ticket_pending
  ON scheduling_inputs(ticket_id, delivered_at, created_at ASC);

CREATE TABLE IF NOT EXISTS scheduling_effects (
  kind TEXT NOT NULL,
  effect_key TEXT NOT NULL,
  seq INTEGER NOT NULL,
  generation INTEGER NOT NULL DEFAULT 1,
  payload_json TEXT NOT NULL DEFAULT '{}',
  due_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (kind, effect_key)
);

CREATE INDEX IF NOT EXISTS idx_scheduling_effects_due
  ON scheduling_effects(kind, due_at ASC, seq ASC);

CREATE TABLE IF NOT EXISTS scheduling_merge_queue (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  ticket_id TEXT NOT NULL UNIQUE REFERENCES scheduling_tickets(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN (
      'queued',
      'rebasing',
      'gate_checking',
      'integrating',
      'needs_human',
      'merged',
      'discarded'
    )),
  tier TEXT NOT NULL DEFAULT 'L0'
    CHECK (tier IN ('L0', 'L1', 'L2')),
  merge_strategy TEXT NOT NULL DEFAULT 'no_ff'
    CHECK (merge_strategy IN ('no_ff', 'squash')),
  require_approval INTEGER NOT NULL DEFAULT 0,
  conflicting_files_json TEXT NOT NULL DEFAULT '[]',
  gate_report_json TEXT,
  integrator_attempts INTEGER NOT NULL DEFAULT 0,
  merged_commit_sha TEXT,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  merged_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_scheduling_merge_queue_project
  ON scheduling_merge_queue(project_id, status, created_at ASC);

ALTER TABLE studio_settings ADD COLUMN max_concurrent_workers INTEGER NOT NULL DEFAULT 3;
ALTER TABLE studio_settings ADD COLUMN merge_auto_l0 INTEGER NOT NULL DEFAULT 1;
ALTER TABLE studio_settings ADD COLUMN merge_strategy TEXT NOT NULL DEFAULT 'no_ff';
