-- GameStudio 升级迁移 004：基于 Orca 基座的「一项目一纯净调度会话」与后台 Worker 监工表

CREATE TABLE IF NOT EXISTS studio_settings (
  id TEXT PRIMARY KEY DEFAULT 'default' CHECK (id = 'default'),
  orca_environment TEXT NOT NULL DEFAULT 'local',
  dispatcher_agent TEXT NOT NULL DEFAULT 'opencode2',
  dispatcher_model TEXT NOT NULL DEFAULT '',
  worker_agent TEXT NOT NULL DEFAULT 'antigravity',
  worker_model TEXT NOT NULL DEFAULT '',
  trust_level TEXT NOT NULL DEFAULT 'key_decisions'
    CHECK (trust_level IN ('confirm_every_step', 'key_decisions', 'full_auto')),
  max_auto_heal_rounds INTEGER NOT NULL DEFAULT 2 CHECK (max_auto_heal_rounds >= 0 AND max_auto_heal_rounds <= 10),
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS project_dispatch_threads (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  orca_environment TEXT NOT NULL DEFAULT 'local',
  orca_repo_id TEXT,
  orca_repo_path TEXT,
  orca_run_id TEXT,
  dispatcher_agent TEXT,
  dispatcher_model TEXT,
  status TEXT NOT NULL DEFAULT 'idle'
    CHECK (status IN ('idle', 'planning', 'working', 'needs_you', 'new_outcome', 'error', 'paused')),
  active_goal TEXT NOT NULL DEFAULT '',
  latest_digest TEXT NOT NULL DEFAULT '',
  last_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS dispatch_messages (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'dispatcher', 'system')),
  kind TEXT NOT NULL DEFAULT 'text'
    CHECK (kind IN ('text', 'progress_capsule', 'decision_card', 'outcome_card', 'error')),
  content_md TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'sent'
    CHECK (status IN ('sent', 'pending_decision', 'resolved', 'superseded')),
  decision_choice TEXT,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_dispatch_messages_project_created
  ON dispatch_messages(project_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_dispatch_messages_pending
  ON dispatch_messages(project_id, kind, status)
  WHERE status = 'pending_decision';

CREATE TABLE IF NOT EXISTS orca_worker_jobs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  dispatch_message_id TEXT REFERENCES dispatch_messages(id) ON DELETE SET NULL,
  orca_environment TEXT NOT NULL DEFAULT 'local',
  orca_run_id TEXT,
  orca_dispatch_id TEXT,
  task_title TEXT NOT NULL,
  role_label TEXT NOT NULL DEFAULT '开发',
  agent_id TEXT NOT NULL DEFAULT 'antigravity',
  model_id TEXT,
  worktree_mode TEXT NOT NULL DEFAULT 'current',
  skill_ids_json TEXT NOT NULL DEFAULT '[]',
  spec_md TEXT NOT NULL DEFAULT '',
  depends_on_job_ids_json TEXT NOT NULL DEFAULT '[]',
  attempt_no INTEGER NOT NULL DEFAULT 1,
  max_auto_heal_rounds INTEGER NOT NULL DEFAULT 2,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'starting', 'running', 'needs_input', 'done', 'failed', 'stopped')),
  last_error TEXT,
  result_summary TEXT,
  preview_url TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  finished_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_orca_worker_jobs_project_created
  ON orca_worker_jobs(project_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_orca_worker_jobs_active
  ON orca_worker_jobs(status, project_id)
  WHERE status IN ('queued', 'starting', 'running', 'needs_input');
