-- Migration 045: UI v3 group thread settings, description, archival, and lookup indexes.
-- Purely additive; existing org_threads rows default to empty description, '{}' settings
-- (mentionOnly=false for backward compatibility), and active (archived_at IS NULL).
-- activeTurnStatus is derived at read time from bot_turns rather than duplicated as a column.

ALTER TABLE org_threads ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE org_threads ADD COLUMN settings_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE org_threads ADD COLUMN archived_at INTEGER;

CREATE INDEX IF NOT EXISTS idx_org_threads_project_active
  ON org_threads(project_id, archived_at, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_bot_turns_project_thread
  ON bot_turns(project_id, thread_id, created_at DESC)
  WHERE thread_id IS NOT NULL;
