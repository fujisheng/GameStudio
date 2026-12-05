-- GameStudio Phase 1 初始数据库结构（严格对齐设计文档 §5.1–§5.10）

-- 5.1 鉴权与用户
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'producer', 'member')),
  password_hash TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  user_agent TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE runner_tokens (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  runner_id TEXT,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
);

-- 5.2 & 5.3 多项目、Runner 节点与节点映射
CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  engine_type TEXT NOT NULL CHECK (engine_type IN ('unity', 'unreal', 'godot', 'web', 'custom')),
  priority INTEGER NOT NULL DEFAULT 50 CHECK (priority >= 1 AND priority <= 100),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'archived')),
  default_workspace_mode TEXT NOT NULL DEFAULT 'shared_locked' CHECK (default_workspace_mode IN ('shared_locked', 'git_worktree')),
  base_branch TEXT NOT NULL DEFAULT 'main',
  git_remote TEXT NOT NULL DEFAULT 'origin',
  artifact_retention_days INTEGER NOT NULL DEFAULT 30,
  settings_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE runners (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  os TEXT NOT NULL CHECK (os IN ('darwin', 'win32', 'linux')),
  arch TEXT NOT NULL CHECK (arch IN ('arm64', 'x64')),
  adapter_type TEXT NOT NULL DEFAULT 'native-cli',
  status TEXT NOT NULL DEFAULT 'offline' CHECK (status IN ('online', 'degraded', 'offline')),
  installed_agents_json TEXT NOT NULL DEFAULT '[]',
  capabilities_json TEXT NOT NULL DEFAULT '[]',
  max_concurrent_runs INTEGER NOT NULL DEFAULT 4,
  resource_pools_json TEXT NOT NULL DEFAULT '{}',
  artifacts_root TEXT,
  cache_root TEXT,
  last_heartbeat_at INTEGER
);

CREATE TABLE runner_project_bindings (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  runner_id TEXT NOT NULL REFERENCES runners(id) ON DELETE CASCADE,
  local_path TEXT NOT NULL,
  repo_kind TEXT NOT NULL DEFAULT 'git' CHECK (repo_kind IN ('git', 'folder')),
  adapter_metadata_json TEXT NOT NULL DEFAULT '{}',
  project_locks_json TEXT NOT NULL DEFAULT '[]',
  is_primary INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  UNIQUE (project_id, runner_id)
);

-- 5.4 Skill 仓库与可组合角色模板
CREATE TABLE skills (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('studio', 'project')),
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  content_md TEXT NOT NULL,
  bundle_path TEXT,
  content_hash TEXT NOT NULL,
  required_tools_json TEXT NOT NULL DEFAULT '[]',
  required_locks_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX idx_skills_studio_slug ON skills(slug) WHERE scope = 'studio';
CREATE UNIQUE INDEX idx_skills_project_slug ON skills(project_id, slug) WHERE scope = 'project';

CREATE TABLE role_profiles (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  department TEXT NOT NULL CHECK (department IN ('production', 'design', 'art', 'engineering', 'qa', 'liveops')),
  tier TEXT NOT NULL CHECK (tier IN ('lead', 'specialist')),
  system_prompt TEXT NOT NULL DEFAULT '',
  skill_ids_json TEXT NOT NULL DEFAULT '[]',
  default_agent_id TEXT NOT NULL,
  default_model TEXT,
  default_effort TEXT,
  required_capabilities_json TEXT NOT NULL DEFAULT '[]',
  default_workspace_mode TEXT NOT NULL DEFAULT 'inherit' CHECK (default_workspace_mode IN ('inherit', 'shared_locked', 'git_worktree')),
  permissions_json TEXT NOT NULL DEFAULT '{}'
);

-- 5.5 统一成员与项目成员
CREATE TABLE members (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('human', 'agent', 'pipeline')),
  display_name TEXT NOT NULL,
  role_profile_id TEXT NOT NULL REFERENCES role_profiles(id),
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  preferred_runner_id TEXT REFERENCES runners(id) ON DELETE SET NULL,
  agent_override_json TEXT NOT NULL DEFAULT '{}',
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE project_members (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  role_override_id TEXT REFERENCES role_profiles(id) ON DELETE SET NULL,
  runner_override_id TEXT REFERENCES runners(id) ON DELETE SET NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  UNIQUE (project_id, member_id)
);

-- 5.6 任务、DAG 依赖与执行记录
CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  parent_task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  acceptance_criteria TEXT NOT NULL DEFAULT '',
  task_type TEXT NOT NULL CHECK (task_type IN ('epic', 'design', 'art', 'code', 'config', 'qa', 'ops')),
  priority TEXT NOT NULL DEFAULT 'p2' CHECK (priority IN ('p0', 'p1', 'p2', 'p3')),
  assignee_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  creator_member_id TEXT NOT NULL REFERENCES members(id),
  reviewer_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('backlog', 'ready', 'queued', 'in_progress', 'blocked', 'in_review', 'changes_requested', 'done', 'cancelled')),
  workspace_mode TEXT NOT NULL DEFAULT 'inherit' CHECK (workspace_mode IN ('inherit', 'shared_locked', 'git_worktree')),
  epic_branch TEXT,
  required_locks_json TEXT NOT NULL DEFAULT '[]',
  require_final_gate INTEGER NOT NULL DEFAULT 0,
  progress_pct INTEGER NOT NULL DEFAULT 0 CHECK (progress_pct >= 0 AND progress_pct <= 100),
  status_summary TEXT NOT NULL DEFAULT '',
  active_run_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE task_dependencies (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  depends_on_task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  condition TEXT NOT NULL DEFAULT 'done' CHECK (condition IN ('done', 'artifact_ready')),
  UNIQUE (task_id, depends_on_task_id)
);

CREATE TABLE task_runs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id),
  attempt_no INTEGER NOT NULL,
  run_kind TEXT NOT NULL DEFAULT 'execution' CHECK (run_kind IN ('execution', 'consultation')),
  runner_id TEXT NOT NULL REFERENCES runners(id),
  adapter_type TEXT NOT NULL DEFAULT 'native-cli',
  agent_id TEXT NOT NULL,
  external_session_id TEXT,
  pid INTEGER,
  branch_name TEXT,
  base_commit_sha TEXT,
  head_commit_sha TEXT,
  worktree_path TEXT,
  adapter_state_json TEXT NOT NULL DEFAULT '{}',
  synced_skill_hashes_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL CHECK (status IN ('starting', 'running', 'waiting_lock', 'waiting_reply', 'waiting_input', 'paused_gate', 'succeeded', 'failed', 'cancelled', 'lost')),
  started_at INTEGER NOT NULL,
  last_activity_at INTEGER NOT NULL,
  ended_at INTEGER,
  outcome_summary TEXT
);

-- 5.7 类型化卡点
CREATE TABLE blockers (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  run_id TEXT REFERENCES task_runs(id) ON DELETE SET NULL,
  reported_by_member_id TEXT NOT NULL REFERENCES members(id),
  owner_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  category TEXT NOT NULL CHECK (category IN ('human_decision', 'missing_asset', 'dependency_blocked', 'tool_or_env_error', 'lock_timeout', 'spec_conflict')),
  title TEXT NOT NULL,
  detail_md TEXT NOT NULL DEFAULT '',
  suggested_options_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  resolution_note TEXT,
  resolved_by_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  resolved_at INTEGER,
  created_at INTEGER NOT NULL
);

-- 5.8 富媒体审批闸门与产物
CREATE TABLE gates (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  run_id TEXT REFERENCES task_runs(id) ON DELETE SET NULL,
  gate_type TEXT NOT NULL CHECK (gate_type IN ('design_approval', 'art_style_review', 'interactive_review', 'playable_qa_review', 'release_approval', 'custom')),
  on_approve TEXT NOT NULL CHECK (on_approve IN ('complete_task', 'resume_task')),
  title TEXT NOT NULL,
  summary_md TEXT NOT NULL DEFAULT '',
  reviewer_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  artifact_ids_json TEXT NOT NULL DEFAULT '[]',
  interactive_schema_json TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'changes_requested', 'rejected')),
  response_comment TEXT,
  response_payload_json TEXT,
  decided_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE artifacts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  run_id TEXT REFERENCES task_runs(id) ON DELETE SET NULL,
  uploaded_by_member_id TEXT NOT NULL REFERENCES members(id),
  kind TEXT NOT NULL CHECK (kind IN ('image', 'markdown', 'html_bundle', 'video', 'json', 'file', 'build_link')),
  name TEXT NOT NULL,
  storage_rel_path TEXT NOT NULL,
  entry_file TEXT,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

-- 5.9 统一会话与结构化消息
CREATE TABLE conversations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('task_session', 'structured_thread')),
  created_at INTEGER NOT NULL,
  UNIQUE (task_id, kind)
);

CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  sender_kind TEXT NOT NULL CHECK (sender_kind IN ('human', 'agent', 'system')),
  msg_type TEXT NOT NULL CHECK (msg_type IN ('chat', 'question', 'reply', 'handoff', 'spec_change', 'escalation', 'tool_event', 'artifact_card', 'blocker_card')),
  body_md TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  source_external_id TEXT,
  turn_pair_id TEXT,
  reply_to_message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);

-- 5.10 两级资源锁与等待队列
CREATE TABLE resource_locks (
  id TEXT PRIMARY KEY,
  lock_key TEXT NOT NULL,
  runner_id TEXT NOT NULL REFERENCES runners(id) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK (scope IN ('project', 'host')),
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  resource_name TEXT NOT NULL,
  holder_run_id TEXT NOT NULL REFERENCES task_runs(id) ON DELETE CASCADE,
  holder_task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  lease_token TEXT NOT NULL,
  lease_expires_at INTEGER NOT NULL,
  acquired_at INTEGER NOT NULL,
  UNIQUE (lock_key, holder_run_id)
);

CREATE TABLE lock_wait_queue (
  id TEXT PRIMARY KEY,
  lock_key TEXT NOT NULL,
  runner_id TEXT NOT NULL REFERENCES runners(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL REFERENCES task_runs(id) ON DELETE CASCADE,
  project_priority INTEGER NOT NULL,
  task_priority_rank INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'granted', 'cancelled', 'timed_out')),
  requested_at INTEGER NOT NULL
);

-- 高频查询索引
CREATE INDEX idx_sessions_user_id ON sessions(user_id);
CREATE INDEX idx_sessions_expires_at ON sessions(expires_at);
CREATE INDEX idx_tasks_project_status ON tasks(project_id, status);
CREATE INDEX idx_tasks_parent_task_id ON tasks(parent_task_id);
CREATE INDEX idx_task_dependencies_task_id ON task_dependencies(task_id);
CREATE INDEX idx_task_dependencies_depends_on ON task_dependencies(depends_on_task_id);
CREATE INDEX idx_task_runs_task_id ON task_runs(task_id, attempt_no);
CREATE INDEX idx_task_runs_runner_status ON task_runs(runner_id, status);
CREATE INDEX idx_blockers_project_status ON blockers(project_id, status);
CREATE INDEX idx_gates_project_status ON gates(project_id, status);
CREATE INDEX idx_artifacts_task_id ON artifacts(task_id);
CREATE INDEX idx_artifacts_pinned_created ON artifacts(pinned, created_at);
CREATE INDEX idx_messages_conversation_created ON messages(conversation_id, created_at);
CREATE INDEX idx_messages_turn_pair ON messages(turn_pair_id);
CREATE INDEX idx_messages_source_external ON messages(conversation_id, source_external_id);
CREATE INDEX idx_resource_locks_lock_key ON resource_locks(lock_key);
CREATE INDEX idx_resource_locks_runner_expires ON resource_locks(runner_id, lease_expires_at);
CREATE INDEX idx_lock_wait_queue_key_status ON lock_wait_queue(lock_key, status);
