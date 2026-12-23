-- Migration 041: Phase 1B — Bot profiles & charter revisions, 4-layer member memory with freshness metadata,
-- compaction proposals (OD-7), org message bus (threads/messages/deliveries/mentions),
-- and idempotent explicit director backfill for existing non-blank projects.
-- Purely additive; on a fresh DB with 0 projects, project_members remains 0.

-- 1. Bot long-term profiles (L1 Charter / SOUL + scheduling prefs + memory policy)
CREATE TABLE IF NOT EXISTS bot_profiles (
  member_id TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  behavior_profile TEXT NOT NULL DEFAULT 'specialist'
    CHECK (behavior_profile IN ('coordinator', 'specialist', 'reviewer', 'contributor', 'observer')),
  charter_md TEXT NOT NULL DEFAULT '',
  never_rules_json TEXT NOT NULL DEFAULT '[]',
  read_scope_json TEXT NOT NULL DEFAULT '{}',
  memory_policy_json TEXT NOT NULL DEFAULT '{}',
  turn_model_prefs_json TEXT NOT NULL DEFAULT '{}',
  dispatch_prefs_json TEXT NOT NULL DEFAULT '{}',
  recommended_skill_ids_json TEXT NOT NULL DEFAULT '[]',
  sandbox_policy_json TEXT NOT NULL DEFAULT '{"allowWriteFiles":false,"allowShell":false,"allowDirectAssetGen":false}',
  autonomy TEXT NOT NULL DEFAULT 'key_decisions'
    CHECK (autonomy IN ('read_only', 'confirm_every_step', 'key_decisions', 'full_auto')),
  budget_json TEXT NOT NULL DEFAULT '{}',
  profile_version INTEGER NOT NULL DEFAULT 1,
  is_paused INTEGER NOT NULL DEFAULT 0,
  paused_reason TEXT,
  created_by_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS bot_profile_revisions (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  charter_md TEXT NOT NULL,
  never_rules_json TEXT NOT NULL,
  policy_snapshot_json TEXT NOT NULL,
  changed_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  change_reason TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE (member_id, version)
);

-- 2. Active atomic memory facts (L2 project & studio_shared MEMORY layer)
CREATE TABLE IF NOT EXISTS member_memory_facts (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  scope TEXT NOT NULL DEFAULT 'project' CHECK (scope IN ('project', 'studio_shared')),
  kind TEXT NOT NULL CHECK (kind IN ('fact', 'preference', 'decision', 'convention', 'entity_ref')),
  topic_key TEXT,
  text TEXT NOT NULL,
  normalized_hash TEXT NOT NULL,
  source_kind TEXT NOT NULL
    CHECK (source_kind IN ('owner_direct', 'human_member', 'decision_card', 'item_outcome', 'bot_observation', 'manual_ui', 'import', 'template')),
  source_ref TEXT,
  author_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  confidence REAL NOT NULL DEFAULT 0.8 CHECK (confidence >= 0.0 AND confidence <= 1.0),
  authority_weight REAL NOT NULL DEFAULT 0.7,
  pinned INTEGER NOT NULL DEFAULT 0,
  ttl_days INTEGER NOT NULL DEFAULT 30,
  freshness_state TEXT NOT NULL DEFAULT 'fresh'
    CHECK (freshness_state IN ('fresh', 'aging', 'stale', 'needs_review', 'superseded', 'forgotten')),
  observed_at INTEGER NOT NULL,
  last_verified_at INTEGER NOT NULL,
  expires_at INTEGER,
  superseded_by_fact_id TEXT REFERENCES member_memory_facts(id) ON DELETE SET NULL,
  forgotten_at INTEGER,
  forgotten_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  forget_reason TEXT,
  last_used_at INTEGER,
  use_count INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mem_facts_active
  ON member_memory_facts(member_id, project_id, freshness_state, last_verified_at DESC)
  WHERE freshness_state IN ('fresh', 'aging', 'stale', 'needs_review');

CREATE INDEX IF NOT EXISTS idx_mem_facts_topic
  ON member_memory_facts(member_id, project_id, topic_key)
  WHERE topic_key IS NOT NULL AND freshness_state <> 'forgotten';

CREATE INDEX IF NOT EXISTS idx_mem_facts_hash
  ON member_memory_facts(member_id, project_id, normalized_hash);

CREATE INDEX IF NOT EXISTS idx_mem_facts_expires
  ON member_memory_facts(expires_at)
  WHERE expires_at IS NOT NULL AND freshness_state IN ('fresh', 'aging');

-- 3. Topic long-form notes (L3 memory/<topic>.md layer)
CREATE TABLE IF NOT EXISTS member_memory_topics (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  body_md TEXT NOT NULL DEFAULT '',
  source_refs_json TEXT NOT NULL DEFAULT '[]',
  ttl_days INTEGER NOT NULL DEFAULT 60,
  freshness_state TEXT NOT NULL DEFAULT 'fresh'
    CHECK (freshness_state IN ('fresh', 'aging', 'stale', 'needs_review', 'archived')),
  last_verified_at INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (member_id, project_id, slug)
);

-- 4. Append-only monthly journal (L4 memory/journal/YYYY-MM.md)
CREATE TABLE IF NOT EXISTS member_memory_journal (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  month_key TEXT NOT NULL,
  entry_kind TEXT NOT NULL CHECK (entry_kind IN ('item_done', 'item_canceled', 'decision', 'handoff', 'compaction')),
  source_ref TEXT,
  line_text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mem_journal_lookup
  ON member_memory_journal(member_id, project_id, month_key DESC, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_mem_journal_source
  ON member_memory_journal(member_id, project_id, entry_kind, source_ref)
  WHERE source_ref IS NOT NULL;

-- 5. Immutable memory audit log
CREATE TABLE IF NOT EXISTS member_memory_audit (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL,
  project_id TEXT,
  action TEXT NOT NULL
    CHECK (action IN ('add', 'refresh', 'supersede', 'verify', 'pin', 'unpin', 'edit', 'forget', 'restore', 'reject_guard', 'compact', 'import', 'export', 'flag_review', 'compaction_proposal_approved', 'compaction_proposal_rejected')),
  fact_id TEXT,
  actor_kind TEXT NOT NULL CHECK (actor_kind IN ('human', 'bot', 'system')),
  actor_id TEXT,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mem_audit_member
  ON member_memory_audit(member_id, project_id, created_at DESC);

-- 6. Compaction Stage-2 proposals (OD-7: human confirm default)
CREATE TABLE IF NOT EXISTS memory_compaction_proposals (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  proposal_kind TEXT NOT NULL CHECK (proposal_kind IN ('merge_similar', 'distill_topic', 'forget_stale')),
  title TEXT NOT NULL,
  rationale TEXT NOT NULL DEFAULT '',
  source_fact_ids_json TEXT NOT NULL DEFAULT '[]',
  proposed_payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  resolved_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  resolved_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mem_compaction_pending
  ON memory_compaction_proposals(member_id, project_id, status, created_at DESC);

-- 7. Org message bus tables (threads / messages / deliveries / mentions)
CREATE TABLE IF NOT EXISTS org_threads (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('home', 'channel', 'dm', 'item')),
  title TEXT NOT NULL DEFAULT '',
  owner_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  work_item_id TEXT REFERENCES work_items(id) ON DELETE SET NULL,
  is_private INTEGER NOT NULL DEFAULT 0,
  participants_json TEXT NOT NULL DEFAULT '[]',
  version INTEGER NOT NULL DEFAULT 1,
  created_by_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_org_threads_home
  ON org_threads(project_id, owner_member_id)
  WHERE kind = 'home' AND owner_member_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_org_threads_item
  ON org_threads(project_id, work_item_id)
  WHERE kind = 'item' AND work_item_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_org_threads_project
  ON org_threads(project_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS org_messages (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  thread_id TEXT NOT NULL REFERENCES org_threads(id) ON DELETE CASCADE,
  msg_type TEXT NOT NULL
    CHECK (msg_type IN ('chat', 'question', 'answer', 'assign', 'handoff', 'status', 'report', 'escalation', 'decision', 'system')),
  author_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  author_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  reply_to_message_id TEXT REFERENCES org_messages(id) ON DELETE SET NULL,
  work_item_id TEXT REFERENCES work_items(id) ON DELETE SET NULL,
  subject TEXT NOT NULL DEFAULT '',
  body_md TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL DEFAULT '{}',
  hop_count INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_org_messages_idempotency
  ON org_messages(project_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_org_messages_thread
  ON org_messages(thread_id, created_at ASC);

CREATE TABLE IF NOT EXISTS org_deliveries (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  thread_id TEXT NOT NULL REFERENCES org_threads(id) ON DELETE CASCADE,
  message_id TEXT NOT NULL REFERENCES org_messages(id) ON DELETE CASCADE,
  recipient_member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  recipient_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT NOT NULL
    CHECK (reason IN ('direct', 'mention', 'role_mention', 'all_mention', 'thread_participant', 'reply', 'escalation', 'digest')),
  wake_requested INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'unread'
    CHECK (status IN ('unread', 'read', 'acted', 'dismissed', 'held')),
  held_reason TEXT,
  read_at INTEGER,
  acted_at INTEGER,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (message_id, recipient_member_id)
);

CREATE INDEX IF NOT EXISTS idx_org_deliveries_user
  ON org_deliveries(recipient_user_id, status, updated_at DESC)
  WHERE recipient_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_org_deliveries_member
  ON org_deliveries(recipient_member_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS org_mentions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  message_id TEXT NOT NULL REFERENCES org_messages(id) ON DELETE CASCADE,
  mention_kind TEXT NOT NULL CHECK (mention_kind IN ('member', 'role', 'template', 'all')),
  mention_key TEXT NOT NULL,
  resolved_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_org_mentions_message
  ON org_mentions(message_id);

-- 8. Idempotent backfill: ensure every existing bot member has a bot_profiles row & v1 revision
INSERT OR IGNORE INTO bot_profiles (
  member_id, behavior_profile, charter_md, never_rules_json,
  read_scope_json, memory_policy_json, turn_model_prefs_json, dispatch_prefs_json,
  recommended_skill_ids_json, sandbox_policy_json, autonomy, budget_json,
  profile_version, is_paused, created_at, updated_at
)
SELECT
  m.id,
  COALESCE(tpl.behavior_profile, 'specialist'),
  COALESCE(tpl.charter_md, ''),
  COALESCE(tpl.never_rules_json, '[]'),
  COALESCE(tpl.read_scope_json, '{"tier":"R0","allowedDocGlobs":[]}'),
  COALESCE(tpl.memory_policy_json, '{}'),
  COALESCE(tpl.turn_model_prefs_json, '{}'),
  COALESCE(tpl.dispatch_prefs_json, '{}'),
  COALESCE(tpl.recommended_skill_ids_json, '[]'),
  '{"allowWriteFiles":false,"allowShell":false,"allowDirectAssetGen":false}',
  COALESCE(tpl.autonomy, 'key_decisions'),
  COALESCE(tpl.budget_json, '{}'),
  1,
  0,
  m.created_at,
  m.updated_at
FROM members m
LEFT JOIN member_templates tpl ON tpl.id = m.source_template_id
WHERE m.kind = 'bot'
  AND NOT EXISTS (SELECT 1 FROM bot_profiles bp WHERE bp.member_id = m.id);

INSERT OR IGNORE INTO bot_profile_revisions (
  id, member_id, version, charter_md, never_rules_json,
  policy_snapshot_json, changed_by_user_id, change_reason, created_at
)
SELECT
  'brev-init-' || bp.member_id,
  bp.member_id,
  1,
  bp.charter_md,
  bp.never_rules_json,
  json_object(
    'behaviorProfile', bp.behavior_profile,
    'readScope', json(bp.read_scope_json),
    'memoryPolicy', json(bp.memory_policy_json),
    'autonomy', bp.autonomy,
    'budget', json(bp.budget_json)
  ),
  NULL,
  'Initial profile snapshot',
  bp.created_at
FROM bot_profiles bp
WHERE NOT EXISTS (
  SELECT 1 FROM bot_profile_revisions r WHERE r.member_id = bp.member_id AND r.version = 1
);

-- 9. Idempotent backfill: explicit director bot for existing non-blank projects lacking one.
-- Keeps solo projects in solo mode (never flips orgMode to team).
-- On a fresh DB with 0 projects, this inserts 0 rows.
INSERT OR IGNORE INTO members (
  id, kind, slug, display_name, role_profile_id, user_id,
  preferred_runner_id, agent_override_json, avatar_json,
  source_template_id, source_template_version, is_active, created_at, updated_at
)
SELECT
  'bot-director-' || p.id,
  'bot',
  'director-' || lower(substr(replace(p.id, '-', ''), 1, 16)),
  '项目总管',
  (SELECT id FROM role_profiles WHERE slug = 'producer-orchestrator' LIMIT 1),
  NULL,
  NULL,
  '{}',
  COALESCE((SELECT avatar_json FROM member_templates WHERE id = 'tpl-starter-director' LIMIT 1), '{"icon":"bot","tone":"accent"}'),
  'tpl-starter-director',
  1,
  1,
  p.created_at,
  p.updated_at
FROM projects p
WHERE COALESCE(json_extract(CASE WHEN json_valid(p.settings_json) THEN p.settings_json ELSE '{}' END, '$.org.appliedOrgTemplateSlug'), '') <> 'starter-blank'
  AND NOT EXISTS (
    SELECT 1 FROM project_members pm
    WHERE pm.project_id = p.id AND pm.org_role = 'director'
  );

INSERT OR IGNORE INTO project_members (
  id, project_id, member_id, org_role, title, reports_to_member_id,
  permissions_json, notify_prefs_json, source_template_id, source_template_version,
  template_snapshot_json, overrides_json, enabled, joined_at
)
SELECT
  'pm-director-' || p.id,
  p.id,
  'bot-director-' || p.id,
  'director',
  '项目总管',
  (
    SELECT pm2.member_id FROM project_members pm2
    WHERE pm2.project_id = p.id AND pm2.org_role = 'owner'
    LIMIT 1
  ),
  COALESCE(
    (SELECT default_permissions_json FROM member_templates WHERE id = 'tpl-starter-director' LIMIT 1),
    '{"message":true,"edit_items":true,"claim":true,"plan_schedule":true,"manage_timeline":true,"assign":true,"dispatch":true,"approve_merge":false,"approve_gate":false,"manage_org":false,"edit_charter":false,"memory_review":false,"memory_admin":false,"budget":false,"template_manage":false,"template_use":true}'
  ),
  '{}',
  'tpl-starter-director',
  1,
  COALESCE(
    (SELECT json_object(
       'slug', slug,
       'name', name,
       'behaviorProfile', behavior_profile,
       'charterMd', charter_md,
       'neverRules', json(never_rules_json),
       'readScope', json(read_scope_json),
       'memoryPolicy', json(memory_policy_json),
       'autonomy', autonomy,
       'budget', json(budget_json)
     ) FROM member_templates WHERE id = 'tpl-starter-director' LIMIT 1),
    '{}'
  ),
  '{}',
  1,
  p.created_at
FROM projects p
WHERE COALESCE(json_extract(CASE WHEN json_valid(p.settings_json) THEN p.settings_json ELSE '{}' END, '$.org.appliedOrgTemplateSlug'), '') <> 'starter-blank'
  AND NOT EXISTS (
    SELECT 1 FROM project_members pm
    WHERE pm.project_id = p.id AND pm.org_role = 'director'
  )
  AND EXISTS (SELECT 1 FROM members m WHERE m.id = 'bot-director-' || p.id);

INSERT OR IGNORE INTO bot_profiles (
  member_id, behavior_profile, charter_md, never_rules_json,
  read_scope_json, memory_policy_json, turn_model_prefs_json, dispatch_prefs_json,
  recommended_skill_ids_json, sandbox_policy_json, autonomy, budget_json,
  profile_version, is_paused, created_at, updated_at
)
SELECT
  'bot-director-' || p.id,
  COALESCE(tpl.behavior_profile, 'coordinator'),
  COALESCE(tpl.charter_md, ''),
  COALESCE(tpl.never_rules_json, '[]'),
  COALESCE(tpl.read_scope_json, '{"tier":"R0","allowedDocGlobs":[]}'),
  COALESCE(tpl.memory_policy_json, '{}'),
  COALESCE(tpl.turn_model_prefs_json, '{}'),
  COALESCE(tpl.dispatch_prefs_json, '{}'),
  COALESCE(tpl.recommended_skill_ids_json, '[]'),
  '{"allowWriteFiles":false,"allowShell":false,"allowDirectAssetGen":false}',
  COALESCE(tpl.autonomy, 'key_decisions'),
  COALESCE(tpl.budget_json, '{"dailyTurns":300,"maxConcurrentTickets":6,"maxFanout":4}'),
  1,
  0,
  p.created_at,
  p.updated_at
FROM projects p
LEFT JOIN member_templates tpl ON tpl.id = 'tpl-starter-director'
WHERE EXISTS (SELECT 1 FROM members m WHERE m.id = 'bot-director-' || p.id)
  AND NOT EXISTS (SELECT 1 FROM bot_profiles bp WHERE bp.member_id = 'bot-director-' || p.id);

INSERT OR IGNORE INTO bot_profile_revisions (
  id, member_id, version, charter_md, never_rules_json,
  policy_snapshot_json, changed_by_user_id, change_reason, created_at
)
SELECT
  'brev-init-' || bp.member_id,
  bp.member_id,
  1,
  bp.charter_md,
  bp.never_rules_json,
  json_object(
    'behaviorProfile', bp.behavior_profile,
    'readScope', json(bp.read_scope_json),
    'memoryPolicy', json(bp.memory_policy_json),
    'autonomy', bp.autonomy,
    'budget', json(bp.budget_json)
  ),
  NULL,
  'Initial director profile from starter-director',
  bp.created_at
FROM bot_profiles bp
WHERE bp.member_id LIKE 'bot-director-%'
  AND NOT EXISTS (
    SELECT 1 FROM bot_profile_revisions r WHERE r.member_id = bp.member_id AND r.version = 1
  );

INSERT OR IGNORE INTO org_threads (
  id, project_id, kind, title, owner_member_id, work_item_id,
  is_private, participants_json, version, created_by_member_id, created_at, updated_at
)
SELECT
  'thread-home-director-' || p.id,
  p.id,
  'home',
  '项目总管对话',
  'bot-director-' || p.id,
  NULL,
  0,
  json_array('bot-director-' || p.id),
  1,
  'bot-director-' || p.id,
  p.created_at,
  p.updated_at
FROM projects p
WHERE EXISTS (SELECT 1 FROM members m WHERE m.id = 'bot-director-' || p.id)
  AND NOT EXISTS (
    SELECT 1 FROM org_threads t
    WHERE t.project_id = p.id AND t.kind = 'home' AND t.owner_member_id = 'bot-director-' || p.id
  );

UPDATE scheduling_tickets
SET owner_member_id = 'bot-director-' || project_id
WHERE owner_member_id IS NULL
  AND EXISTS (SELECT 1 FROM members m WHERE m.id = 'bot-director-' || scheduling_tickets.project_id);

UPDATE orca_worker_jobs
SET owner_member_id = 'bot-director-' || project_id
WHERE owner_member_id IS NULL
  AND EXISTS (SELECT 1 FROM members m WHERE m.id = 'bot-director-' || orca_worker_jobs.project_id);
