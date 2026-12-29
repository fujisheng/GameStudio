-- Migration 055: Persistent per-user inbox read watermarks and per-item read/unread overrides
-- Prefix 054 is intentionally reserved for parallel Item 100.

CREATE TABLE IF NOT EXISTS user_inbox_watermarks (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope_key TEXT NOT NULL,
  read_all_before_ts INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, scope_key)
);

CREATE INDEX IF NOT EXISTS idx_user_inbox_watermarks_user
  ON user_inbox_watermarks(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS user_inbox_item_reads (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_key TEXT NOT NULL,
  project_id TEXT,
  state TEXT NOT NULL CHECK (state IN ('read', 'unread')),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, item_key)
);

CREATE INDEX IF NOT EXISTS idx_user_inbox_item_reads_user_state
  ON user_inbox_item_reads(user_id, state, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_user_inbox_item_reads_user_project
  ON user_inbox_item_reads(user_id, project_id);
