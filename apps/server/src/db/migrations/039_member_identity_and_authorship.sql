-- gamestudio:foreign_keys=off
-- Migration 039: Phase 0 — Multi-member identity (human/bot), dispatch message authorship,
-- decision resolver attribution, and ticket/job ownership + work item link columns.

CREATE TABLE members_new (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('human', 'bot', 'agent', 'pipeline')),
  slug TEXT,
  display_name TEXT NOT NULL,
  role_profile_id TEXT REFERENCES role_profiles(id) ON DELETE SET NULL,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  preferred_runner_id TEXT REFERENCES runners(id) ON DELETE SET NULL,
  agent_override_json TEXT NOT NULL DEFAULT '{}',
  avatar_json TEXT NOT NULL DEFAULT '{}',
  source_template_id TEXT,
  source_template_version INTEGER,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);

INSERT INTO members_new (
  id, kind, slug, display_name, role_profile_id, user_id,
  preferred_runner_id, agent_override_json, avatar_json,
  source_template_id, source_template_version, is_active, created_at, updated_at
)
SELECT
  id, kind, NULL, display_name, role_profile_id, user_id,
  preferred_runner_id, agent_override_json, '{}',
  NULL, NULL, is_active, 0, 0
FROM members;

DROP TABLE members;
ALTER TABLE members_new RENAME TO members;

CREATE UNIQUE INDEX IF NOT EXISTS idx_members_slug
  ON members(slug)
  WHERE slug IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_members_user_kind
  ON members(user_id, kind)
  WHERE user_id IS NOT NULL;

-- Idempotently backfill a human member row for any existing users row without one.
-- Uses id prefix slice for guaranteed slug uniqueness even when usernames contain punctuation/spaces.
INSERT INTO members (
  id, kind, slug, display_name, role_profile_id, user_id,
  preferred_runner_id, agent_override_json, avatar_json, is_active, created_at, updated_at
)
SELECT
  'member-user-' || u.id,
  'human',
  'u-' || lower(substr(replace(u.id, '-', ''), 1, 16)),
  u.display_name,
  (SELECT id FROM role_profiles WHERE slug = 'producer-orchestrator' LIMIT 1),
  u.id,
  NULL,
  '{}',
  '{}',
  u.is_active,
  u.created_at,
  u.created_at
FROM users u
WHERE NOT EXISTS (
  SELECT 1 FROM members m WHERE m.user_id = u.id AND m.kind = 'human'
);

-- Author & decision resolver attribution on project dispatch messages
ALTER TABLE dispatch_messages ADD COLUMN author_user_id TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE dispatch_messages ADD COLUMN author_member_id TEXT REFERENCES members(id) ON DELETE SET NULL;
ALTER TABLE dispatch_messages ADD COLUMN resolved_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE dispatch_messages ADD COLUMN resolved_by_member_id TEXT REFERENCES members(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_dispatch_messages_author_user
  ON dispatch_messages(project_id, author_user_id)
  WHERE author_user_id IS NOT NULL;

-- Optional ownership & parent work item link on execution tickets and worker job projections
ALTER TABLE scheduling_tickets ADD COLUMN owner_member_id TEXT REFERENCES members(id) ON DELETE SET NULL;
ALTER TABLE scheduling_tickets ADD COLUMN item_id TEXT;

CREATE INDEX IF NOT EXISTS idx_scheduling_tickets_item
  ON scheduling_tickets(project_id, item_id)
  WHERE item_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_scheduling_tickets_owner_member
  ON scheduling_tickets(project_id, owner_member_id)
  WHERE owner_member_id IS NOT NULL;

ALTER TABLE orca_worker_jobs ADD COLUMN owner_member_id TEXT REFERENCES members(id) ON DELETE SET NULL;
ALTER TABLE orca_worker_jobs ADD COLUMN item_id TEXT;

CREATE INDEX IF NOT EXISTS idx_orca_worker_jobs_item
  ON orca_worker_jobs(project_id, item_id)
  WHERE item_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_orca_worker_jobs_owner_member
  ON orca_worker_jobs(project_id, owner_member_id)
  WHERE owner_member_id IS NOT NULL;
