-- Migration 051: Unified supervisor chat lossless backfill tracking & structured card lookup.
-- 100% additive; zero table/column drops; all timestamps remain INTEGER Unix epoch ms.

ALTER TABLE org_messages ADD COLUMN source_dispatch_message_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_org_messages_source_dispatch_msg
  ON org_messages(source_dispatch_message_id)
  WHERE source_dispatch_message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_org_messages_project_thread_created
  ON org_messages(project_id, thread_id, created_at ASC);
