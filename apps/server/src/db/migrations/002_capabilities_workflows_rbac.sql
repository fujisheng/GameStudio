-- GameStudio 升级迁移 002：多账号细粒度 RBAC、能力包工坊、工作流编排与方案讨论室

-- 1. 扩展 users 与项目访问权限表
ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN all_projects INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN permissions_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE users ADD COLUMN updated_at INTEGER;

UPDATE users
SET
  all_projects = CASE WHEN role IN ('admin', 'producer') THEN 1 ELSE 0 END,
  permissions_json = CASE
    WHEN role = 'admin' THEN '["view","discuss","task_manage","review_approve","capability_manage","project_manage","governance_manage","user_manage"]'
    WHEN role = 'producer' THEN '["view","discuss","task_manage","review_approve","capability_manage","project_manage","governance_manage"]'
    ELSE '["view","discuss","task_manage","capability_manage"]'
  END,
  updated_at = COALESCE(updated_at, created_at);

CREATE TABLE IF NOT EXISTS user_project_access (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  permissions_override_json TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, project_id)
);

CREATE INDEX IF NOT EXISTS idx_user_project_access_user ON user_project_access(user_id);
CREATE INDEX IF NOT EXISTS idx_user_project_access_project ON user_project_access(project_id);

-- 2. 扩展 skills 为结构化能力包
ALTER TABLE skills ADD COLUMN category TEXT NOT NULL DEFAULT 'general'
  CHECK (category IN ('design', 'art', 'engineering', 'qa', 'config', 'workflow', 'general'));
ALTER TABLE skills ADD COLUMN preferred_agent_id TEXT;
ALTER TABLE skills ADD COLUMN checklist_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE skills ADD COLUMN expected_outputs_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE skills ADD COLUMN source_kind TEXT NOT NULL DEFAULT 'manual'
  CHECK (source_kind IN ('manual', 'builtin', 'local_sync'));
ALTER TABLE skills ADD COLUMN source_path TEXT;
ALTER TABLE skills ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]';

-- 3. 扩展 tasks 支持能力包组合、指定 CLI 与工作流关联
ALTER TABLE tasks ADD COLUMN capability_ids_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE tasks ADD COLUMN preferred_agent_id TEXT;
ALTER TABLE tasks ADD COLUMN workflow_run_id TEXT;
ALTER TABLE tasks ADD COLUMN workflow_stage_key TEXT;

CREATE INDEX IF NOT EXISTS idx_tasks_workflow_run ON tasks(workflow_run_id);

-- 4. 工作流模板与流水线实例
CREATE TABLE IF NOT EXISTS workflow_templates (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'workflow'
    CHECK (category IN ('design', 'art', 'engineering', 'qa', 'config', 'workflow', 'general')),
  scope TEXT NOT NULL DEFAULT 'studio' CHECK (scope IN ('studio', 'project')),
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  is_builtin INTEGER NOT NULL DEFAULT 0,
  stages_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_workflow_templates_studio_slug
  ON workflow_templates(slug) WHERE scope = 'studio';
CREATE UNIQUE INDEX IF NOT EXISTS idx_workflow_templates_project_slug
  ON workflow_templates(project_id, slug) WHERE scope = 'project';

CREATE TABLE IF NOT EXISTS workflow_runs (
  id TEXT PRIMARY KEY,
  template_id TEXT REFERENCES workflow_templates(id) ON DELETE SET NULL,
  template_name TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  epic_task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  source_discussion_id TEXT,
  title TEXT NOT NULL,
  goal_md TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'completed', 'cancelled', 'failed')),
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_workflow_runs_project ON workflow_runs(project_id, status);
CREATE INDEX IF NOT EXISTS idx_workflow_runs_epic ON workflow_runs(epic_task_id);

-- 5. 独立方案讨论室（脱离看板任务表单，直接挂能力包讨论并可一键转化落地）
CREATE TABLE IF NOT EXISTS discussions (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  topic_md TEXT NOT NULL DEFAULT '',
  summary_md TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT 'readonly_plan' CHECK (mode IN ('readonly_plan', 'editable')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'decided', 'archived')),
  capability_ids_json TEXT NOT NULL DEFAULT '[]',
  preferred_agent_id TEXT,
  runner_id TEXT REFERENCES runners(id) ON DELETE SET NULL,
  external_session_id TEXT,
  active_run_id TEXT,
  attachment_ids_json TEXT NOT NULL DEFAULT '[]',
  promoted_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  promoted_workflow_run_id TEXT REFERENCES workflow_runs(id) ON DELETE SET NULL,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_discussions_project ON discussions(project_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_discussions_active_run ON discussions(active_run_id);

CREATE TABLE IF NOT EXISTS discussion_messages (
  id TEXT PRIMARY KEY,
  discussion_id TEXT NOT NULL REFERENCES discussions(id) ON DELETE CASCADE,
  sender_kind TEXT NOT NULL CHECK (sender_kind IN ('human', 'agent', 'system')),
  sender_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  sender_label TEXT NOT NULL,
  agent_id TEXT,
  capability_ids_json TEXT NOT NULL DEFAULT '[]',
  body_md TEXT NOT NULL,
  attachment_ids_json TEXT NOT NULL DEFAULT '[]',
  tool_events_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_discussion_messages_discussion
  ON discussion_messages(discussion_id, created_at);

CREATE TABLE IF NOT EXISTS discussion_attachments (
  id TEXT PRIMARY KEY,
  discussion_id TEXT NOT NULL REFERENCES discussions(id) ON DELETE CASCADE,
  uploaded_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  storage_rel_path TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  is_image INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_discussion_attachments_discussion
  ON discussion_attachments(discussion_id);
