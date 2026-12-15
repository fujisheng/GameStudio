-- GameStudio 升级迁移 022：工作室通用区跨项目总控调度会话与工单溯源扩展

CREATE TABLE IF NOT EXISTS studio_dispatch_threads (
  id TEXT PRIMARY KEY DEFAULT 'global' CHECK (id = 'global'),
  dispatcher_agent TEXT,
  dispatcher_model TEXT,
  status TEXT NOT NULL DEFAULT 'idle'
    CHECK (status IN ('idle', 'planning', 'working', 'needs_you', 'new_outcome', 'error')),
  active_goal TEXT NOT NULL DEFAULT '',
  latest_digest TEXT NOT NULL DEFAULT '',
  last_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS studio_dispatch_messages (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('user', 'dispatcher', 'system')),
  kind TEXT NOT NULL DEFAULT 'text'
    CHECK (kind IN ('text', 'progress_capsule', 'decision_card', 'outcome_card', 'error')),
  content_md TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL DEFAULT '{}',
  target_project_ids_json TEXT NOT NULL DEFAULT '[]',
  linked_project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  linked_project_message_id TEXT,
  author_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'sent'
    CHECK (status IN ('sent', 'pending_decision', 'resolved', 'superseded')),
  decision_choice TEXT,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_studio_dispatch_messages_created
  ON studio_dispatch_messages(created_at ASC);

CREATE INDEX IF NOT EXISTS idx_studio_dispatch_messages_pending
  ON studio_dispatch_messages(kind, status)
  WHERE status = 'pending_decision';

CREATE INDEX IF NOT EXISTS idx_studio_dispatch_messages_linked_proj_msg
  ON studio_dispatch_messages(linked_project_message_id)
  WHERE linked_project_message_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS studio_dispatch_attachments (
  id TEXT PRIMARY KEY,
  message_id TEXT REFERENCES studio_dispatch_messages(id) ON DELETE SET NULL,
  uploaded_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  storage_rel_path TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  is_image INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_studio_dispatch_attachments_created
  ON studio_dispatch_attachments(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_studio_dispatch_attachments_message
  ON studio_dispatch_attachments(message_id)
  WHERE message_id IS NOT NULL;

ALTER TABLE scheduling_tickets
  ADD COLUMN origin_scope TEXT NOT NULL DEFAULT 'project'
  CHECK (origin_scope IN ('project', 'studio_global'));

ALTER TABLE scheduling_tickets
  ADD COLUMN origin_global_message_id TEXT;

ALTER TABLE scheduling_tickets
  ADD COLUMN global_capsule_message_id TEXT;

CREATE INDEX IF NOT EXISTS idx_scheduling_tickets_global_origin
  ON scheduling_tickets(origin_scope, origin_global_message_id)
  WHERE origin_scope = 'studio_global';

CREATE INDEX IF NOT EXISTS idx_scheduling_tickets_global_capsule
  ON scheduling_tickets(global_capsule_message_id)
  WHERE global_capsule_message_id IS NOT NULL;
