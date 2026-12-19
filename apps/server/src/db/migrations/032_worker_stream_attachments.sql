-- GameStudio 升级迁移 032：Worker 实时会话消息图片附件持久化与独立触发器绑定（规避 dispatch_messages 外键冲突）

ALTER TABLE dispatch_attachments ADD COLUMN worker_trigger_id TEXT;

CREATE INDEX IF NOT EXISTS idx_dispatch_attachments_worker_trigger
  ON dispatch_attachments(worker_trigger_id)
  WHERE worker_trigger_id IS NOT NULL;

ALTER TABLE worker_stream_entries ADD COLUMN attachments_json TEXT;
