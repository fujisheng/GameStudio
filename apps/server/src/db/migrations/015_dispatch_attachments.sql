-- GameStudio 迁移 015：项目调度会话（Dispatch）图片附件持久化表

CREATE TABLE IF NOT EXISTS dispatch_attachments (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  message_id TEXT REFERENCES dispatch_messages(id) ON DELETE SET NULL,
  uploaded_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  storage_rel_path TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  is_image INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dispatch_attachments_project_created
  ON dispatch_attachments(project_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_dispatch_attachments_message
  ON dispatch_attachments(message_id)
  WHERE message_id IS NOT NULL;
