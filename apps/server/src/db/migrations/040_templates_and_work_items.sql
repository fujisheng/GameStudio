-- Migration 040: Phase 1A — Extensible archetypes registry, versioned member & org templates,
-- expanded project_members org columns, work_items PM schema + supporting tables,
-- and studio_settings.org_settings_json feature flags.
-- Purely additive; NEVER inserts rows into members or project_members.

-- 1. Extensible Archetypes registry (capability tiers; derived archetypes can only tighten ceilings)
CREATE TABLE IF NOT EXISTS archetypes (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  base_archetype_id TEXT REFERENCES archetypes(id) ON DELETE SET NULL,
  is_system INTEGER NOT NULL DEFAULT 0,
  sandbox_profile TEXT NOT NULL DEFAULT 'coordinator',
  allowed_tool_groups_json TEXT NOT NULL DEFAULT '[]',
  max_read_scope TEXT NOT NULL DEFAULT 'R1' CHECK (max_read_scope IN ('R0', 'R1', 'R2')),
  default_permissions_json TEXT NOT NULL DEFAULT '{}',
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  archived_at INTEGER
);

-- 2. Member templates (open category/tags, versioned, system/studio/project scoped)
CREATE TABLE IF NOT EXISTS member_templates (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'studio' CHECK (scope IN ('system', 'studio', 'project')),
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'general',
  tags_json TEXT NOT NULL DEFAULT '[]',
  kind TEXT NOT NULL CHECK (kind IN ('human', 'bot', 'any')),
  archetype_id TEXT NOT NULL REFERENCES archetypes(id),
  default_title TEXT NOT NULL DEFAULT '',
  avatar_json TEXT NOT NULL DEFAULT '{}',
  behavior_profile TEXT NOT NULL DEFAULT 'contributor'
    CHECK (behavior_profile IN ('coordinator', 'specialist', 'reviewer', 'contributor', 'observer')),
  charter_md TEXT NOT NULL DEFAULT '',
  never_rules_json TEXT NOT NULL DEFAULT '[]',
  read_scope_json TEXT NOT NULL DEFAULT '{}',
  memory_policy_json TEXT NOT NULL DEFAULT '{}',
  turn_model_prefs_json TEXT NOT NULL DEFAULT '{}',
  dispatch_prefs_json TEXT NOT NULL DEFAULT '{}',
  recommended_skill_ids_json TEXT NOT NULL DEFAULT '[]',
  sandbox_policy_json TEXT NOT NULL DEFAULT '{}',
  default_permissions_json TEXT NOT NULL DEFAULT '{}',
  autonomy TEXT NOT NULL DEFAULT 'key_decisions'
    CHECK (autonomy IN ('read_only', 'confirm_every_step', 'key_decisions', 'full_auto')),
  budget_json TEXT NOT NULL DEFAULT '{}',
  default_reporting_hint TEXT NOT NULL DEFAULT 'owner',
  acceptance_checklist_json TEXT NOT NULL DEFAULT '[]',
  notify_prefs_json TEXT NOT NULL DEFAULT '{}',
  schema_version INTEGER NOT NULL DEFAULT 1,
  template_version INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL DEFAULT 'user' CHECK (source IN ('system', 'user', 'plugin', 'imported')),
  trust TEXT NOT NULL DEFAULT 'trusted' CHECK (trust IN ('trusted', 'untrusted')),
  cloned_from_template_id TEXT,
  cloned_from_version INTEGER,
  plugin_id TEXT,
  extensions_json TEXT NOT NULL DEFAULT '{}',
  is_archived INTEGER NOT NULL DEFAULT 0,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_member_templates_studio_slug
  ON member_templates(slug)
  WHERE project_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_member_templates_project_slug
  ON member_templates(project_id, slug)
  WHERE project_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS member_template_versions (
  template_id TEXT NOT NULL REFERENCES member_templates(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  spec_json TEXT NOT NULL,
  changelog TEXT NOT NULL DEFAULT '',
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (template_id, version)
);

-- 3. Org templates (bundles of member templates + reporting lines)
CREATE TABLE IF NOT EXISTS org_templates (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'studio' CHECK (scope IN ('system', 'studio', 'project')),
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  max_org_depth INTEGER NOT NULL DEFAULT 2,
  max_bots INTEGER NOT NULL DEFAULT 6,
  slots_json TEXT NOT NULL DEFAULT '[]',
  schema_version INTEGER NOT NULL DEFAULT 1,
  template_version INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL DEFAULT 'user' CHECK (source IN ('system', 'user', 'plugin', 'imported')),
  trust TEXT NOT NULL DEFAULT 'trusted' CHECK (trust IN ('trusted', 'untrusted')),
  plugin_id TEXT,
  extensions_json TEXT NOT NULL DEFAULT '{}',
  is_archived INTEGER NOT NULL DEFAULT 0,
  created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_org_templates_studio_slug
  ON org_templates(slug)
  WHERE project_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_org_templates_project_slug
  ON org_templates(project_id, slug)
  WHERE project_id IS NOT NULL;

-- 4. Expand project_members with org metadata, reporting line, ACL, and template snapshot
ALTER TABLE project_members ADD COLUMN org_role TEXT NOT NULL DEFAULT 'member';
ALTER TABLE project_members ADD COLUMN title TEXT NOT NULL DEFAULT '';
ALTER TABLE project_members ADD COLUMN reports_to_member_id TEXT REFERENCES members(id) ON DELETE SET NULL;
ALTER TABLE project_members ADD COLUMN permissions_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE project_members ADD COLUMN notify_prefs_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE project_members ADD COLUMN source_template_id TEXT;
ALTER TABLE project_members ADD COLUMN source_template_version INTEGER;
ALTER TABLE project_members ADD COLUMN template_snapshot_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE project_members ADD COLUMN overrides_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE project_members ADD COLUMN joined_at INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_project_members_reports_to
  ON project_members(project_id, reports_to_member_id)
  WHERE reports_to_member_id IS NOT NULL;

-- 5. Work Items (unified PM commitment ledger for human and bot tasks)
CREATE TABLE IF NOT EXISTS work_items (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  parent_item_id TEXT REFERENCES work_items(id) ON DELETE SET NULL,
  milestone_id TEXT REFERENCES work_items(id) ON DELETE SET NULL,
  origin_message_id TEXT,
  legacy_task_id TEXT,
  title TEXT NOT NULL,
  description_md TEXT NOT NULL DEFAULT '',
  done_means TEXT NOT NULL DEFAULT '',
  item_type TEXT NOT NULL DEFAULT 'task'
    CHECK (item_type IN ('epic', 'feature', 'task', 'subtask', 'bug', 'design', 'art', 'qa', 'milestone', 'decision', 'ops', 'auto')),
  status TEXT NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned', 'in_progress', 'waiting', 'needs_you', 'blocked', 'done', 'canceled')),
  priority TEXT NOT NULL DEFAULT 'p2'
    CHECK (priority IN ('p0', 'p1', 'p2', 'p3')),
  labels_json TEXT NOT NULL DEFAULT '[]',
  phase_name TEXT NOT NULL DEFAULT '',
  owner_member_id TEXT NOT NULL REFERENCES members(id),
  assignee_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  claimed_at INTEGER,
  requester_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  reviewer_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  needs_you_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  needs_you_payload_json TEXT,
  start_at INTEGER,
  due_at INTEGER,
  actual_start_at INTEGER,
  completed_at INTEGER,
  estimate_hours REAL,
  actual_hours REAL,
  is_milestone INTEGER NOT NULL DEFAULT 0,
  progress_pct INTEGER NOT NULL DEFAULT 0 CHECK (progress_pct >= 0 AND progress_pct <= 100),
  progress_mode TEXT NOT NULL DEFAULT 'manual'
    CHECK (progress_mode IN ('manual', 'auto_subtasks', 'auto_tickets')),
  waiting_note TEXT,
  waiting_wake_ref TEXT,
  checkback_at INTEGER,
  blocked_reason TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  archived_at INTEGER,
  archived_reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (project_id, number)
);

CREATE INDEX IF NOT EXISTS idx_work_items_project_status
  ON work_items(project_id, status, archived_at);
CREATE INDEX IF NOT EXISTS idx_work_items_assignee
  ON work_items(project_id, assignee_member_id)
  WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_work_items_needs_you
  ON work_items(needs_you_member_id, status)
  WHERE status = 'needs_you' AND archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_work_items_due
  ON work_items(project_id, due_at)
  WHERE due_at IS NOT NULL AND archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_work_items_legacy_task
  ON work_items(project_id, legacy_task_id)
  WHERE legacy_task_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS work_item_dependencies (
  item_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  depends_on_item_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  dep_type TEXT NOT NULL DEFAULT 'finish_to_start'
    CHECK (dep_type IN ('blocks', 'finish_to_start', 'start_to_start', 'finish_to_finish', 'start_to_finish', 'relates_to')),
  lag_hours REAL NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (item_id, depends_on_item_id)
);

CREATE TABLE IF NOT EXISTS work_item_checklists (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  is_done INTEGER NOT NULL DEFAULT 0,
  assignee_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  done_at INTEGER,
  done_by_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS work_item_watchers (
  item_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (item_id, member_id)
);

CREATE TABLE IF NOT EXISTS work_item_events (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  actor_member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL
    CHECK (kind IN ('created', 'comment', 'status', 'claim', 'unclaim', 'assign', 'reassign', 'schedule', 'progress', 'ask', 'answer', 'link', 'checklist', 'dependency', 'archive', 'restore')),
  body_md TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_work_item_events_item
  ON work_item_events(item_id, created_at ASC);

CREATE TABLE IF NOT EXISTS work_item_links (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL
    CHECK (kind IN ('ticket', 'explore_plan', 'message', 'artifact', 'task_report', 'url', 'effect', 'thread')),
  ref TEXT NOT NULL,
  meta_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  UNIQUE (item_id, kind, ref)
);

CREATE INDEX IF NOT EXISTS idx_work_item_links_ref
  ON work_item_links(kind, ref);

-- 6. Org feature flags & settings column on studio_settings
ALTER TABLE studio_settings ADD COLUMN org_settings_json TEXT NOT NULL DEFAULT '{}';

-- 7. Seed 4 system archetypes (immutable base capability tiers; zero execution tools)
INSERT OR IGNORE INTO archetypes (
  id, slug, name, description, base_archetype_id, is_system,
  sandbox_profile, allowed_tool_groups_json, max_read_scope, default_permissions_json, created_at
) VALUES
  (
    'director', 'director', '项目总管', '负责需求拆解、任务分派、进度汇总与向 Owner 升级汇报（只读+协调）。',
    NULL, 1, 'coordinator',
    '["read.R0","read.R1","coord.item","coord.dispatch","coord.message","coord.ask","coord.propose","memory.rw"]',
    'R1',
    '{"message":true,"edit_items":true,"claim":true,"plan_schedule":true,"manage_timeline":true,"assign":true,"dispatch":true,"approve_merge":false,"approve_gate":false,"manage_org":false,"edit_charter":false,"budget":false,"template_manage":false,"template_use":true}',
    0
  ),
  (
    'manager', 'manager', '领域主管', '管理细分领域任务与子成员，协调跨工单依赖与验收（只读+协调）。',
    NULL, 1, 'coordinator',
    '["read.R0","read.R1","read.R2","coord.item","coord.dispatch","coord.message","coord.ask","memory.rw"]',
    'R2',
    '{"message":true,"edit_items":true,"claim":true,"plan_schedule":true,"manage_timeline":true,"assign":true,"dispatch":true,"approve_merge":false,"approve_gate":false,"manage_org":false,"edit_charter":false,"budget":false,"template_manage":false,"template_use":true}',
    0
  ),
  (
    'specialist', 'specialist', '专业协作者', '聚焦单一专业领域，负责承接 Work Item 并派发下游 CLI Worker 执行与复核。',
    NULL, 1, 'coordinator',
    '["read.R0","read.R1","coord.item","coord.dispatch","coord.message","coord.ask","memory.rw"]',
    'R1',
    '{"message":true,"edit_items":true,"claim":true,"plan_schedule":false,"manage_timeline":false,"assign":false,"dispatch":true,"approve_merge":false,"approve_gate":false,"manage_org":false,"edit_charter":false,"budget":false,"template_manage":false,"template_use":true}',
    0
  ),
  (
    'observer', 'observer', '观察者', '只读查阅与评论讨论，不派发工单也不修改组织结构。',
    NULL, 1, 'coordinator',
    '["read.R0","coord.message"]',
    'R0',
    '{"message":true,"edit_items":false,"claim":false,"plan_schedule":false,"manage_timeline":false,"assign":false,"dispatch":false,"approve_merge":false,"approve_gate":false,"manage_org":false,"edit_charter":false,"budget":false,"template_manage":false,"template_use":false}',
    0
  );

-- 8. Seed 4 system starter member templates (read-only seeds, clonable & customizable)
INSERT OR IGNORE INTO member_templates (
  id, slug, scope, project_id, name, description, category, tags_json,
  kind, archetype_id, default_title, avatar_json, behavior_profile,
  charter_md, never_rules_json, read_scope_json, memory_policy_json,
  turn_model_prefs_json, dispatch_prefs_json, recommended_skill_ids_json,
  sandbox_policy_json, default_permissions_json, autonomy, budget_json,
  default_reporting_hint, acceptance_checklist_json, notify_prefs_json,
  schema_version, template_version, source, trust, is_archived, created_at, updated_at
) VALUES
  (
    'tpl-starter-director', 'starter-director', 'system', NULL,
    '项目总管机器人', '默认单人项目的核心协调者：受理诉求、拆分任务、派发 CLI 工单并向制作人汇报。',
    'coordination', '["starter","director"]',
    'bot', 'director', '项目总管', '{"icon":"bot","tone":"accent"}', 'coordinator',
    '你是 {{project_name}} 的项目总管（{{member_name}}）。仅负责受理需求、维护 Work Items 承诺、派发 CLI 工单与向 {{owner_name}} 汇总关键决策，严禁亲自写代码或越界给出技术方案。',
    '["不直接修改代码或运行 Shell","不在 mandate 中夹带技术方案预览","不静默创建额外成员"]',
    '{"tier":"R0","allowedDocGlobs":[]}',
    '{"maxActiveFacts":50,"ttlDaysByKind":{"preference":180,"decision":90,"convention":90,"fact":30,"entity_ref":21}}',
    '{}', '{"taskType":"coding","preMergeReview":false}', '[]',
    '{"allowWriteFiles":false,"allowShell":false,"allowDirectAssetGen":false}',
    '{"message":true,"edit_items":true,"claim":true,"plan_schedule":true,"manage_timeline":true,"assign":true,"dispatch":true,"approve_merge":false,"approve_gate":false,"manage_org":false,"edit_charter":false,"budget":false,"template_manage":false,"template_use":true}',
    'key_decisions', '{"dailyTurns":300,"maxConcurrentTickets":6,"maxFanout":4}',
    'owner', '["完成判据已明确","无未解决的 needs_you 决策"]', '{}',
    1, 1, 'system', 'trusted', 0, 0, 0
  ),
  (
    'tpl-starter-specialist-bot', 'starter-specialist-bot', 'system', NULL,
    '专业调度机器人', '面向特定领域（策划/美术/玩法/工程等）的可克隆专业调度模板，只调度下游 CLI Worker。',
    'specialist', '["starter","specialist"]',
    'bot', 'specialist', '专业协作者', '{"icon":"cpu","tone":"neutral"}', 'specialist',
    '你是 {{project_name}} 的专业调度成员（{{member_name}}）。围绕指派给你的 Work Items 查阅相关文档并派发隔离 CLI 工单，完成后复核产物并汇报。',
    '["不直接修改文件或执行命令","不越权修改其他成员负责的 Item"]',
    '{"tier":"R1","allowedDocGlobs":["docs/**","README.md","AGENTS.md"]}',
    '{"maxActiveFacts":40,"ttlDaysByKind":{"preference":180,"decision":90,"convention":90,"fact":30,"entity_ref":21}}',
    '{}', '{"preMergeReview":false}', '[]',
    '{"allowWriteFiles":false,"allowShell":false,"allowDirectAssetGen":false}',
    '{"message":true,"edit_items":true,"claim":true,"plan_schedule":false,"manage_timeline":false,"assign":false,"dispatch":true,"approve_merge":false,"approve_gate":false,"manage_org":false,"edit_charter":false,"budget":false,"template_manage":false,"template_use":true}',
    'key_decisions', '{"dailyTurns":120,"maxConcurrentTickets":3,"maxFanout":3}',
    'director', '["产出与任务要求一致","附带验证证据"]', '{}',
    1, 1, 'system', 'trusted', 0, 0, 0
  ),
  (
    'tpl-starter-qa-reviewer-bot', 'starter-qa-reviewer-bot', 'system', NULL,
    '盲审验收机器人', '只读独立验收模板，偏好异构模型派发盲审与实机回归验证工单，遵循作者不自评。',
    'quality', '["starter","qa","reviewer"]',
    'bot', 'specialist', '盲审验收', '{"icon":"shield-check","tone":"success"}', 'reviewer',
    '你是 {{project_name}} 的盲审验收成员（{{member_name}}）。只读查阅交付产物并派发独立盲审/测试工单，将发现的问题结构化反馈给负责成员或升级为 needs_you。',
    '["不直接修改实现代码","不对自己派出的实现进行自评通过"]',
    '{"tier":"R1","allowedDocGlobs":["docs/**","README.md","AGENTS.md"]}',
    '{"maxActiveFacts":40,"ttlDaysByKind":{"preference":180,"decision":90,"convention":90,"fact":30,"entity_ref":21}}',
    '{}', '{"taskType":"qa_verify","heterogeneousReview":true}', '[]',
    '{"allowWriteFiles":false,"allowShell":false,"allowDirectAssetGen":false}',
    '{"message":true,"edit_items":true,"claim":true,"plan_schedule":false,"manage_timeline":false,"assign":false,"dispatch":true,"approve_merge":false,"approve_gate":false,"manage_org":false,"edit_charter":false,"budget":false,"template_manage":false,"template_use":true}',
    'read_only', '{"dailyTurns":120,"maxConcurrentTickets":3,"maxFanout":2}',
    'director', '["关键路径实测通过","无控制台错误或回归"]', '{}',
    1, 1, 'system', 'trusted', 0, 0, 0
  ),
  (
    'tpl-starter-human-collaborator', 'starter-human-collaborator', 'system', NULL,
    '人类协作者', '默认真人成员模板：可认领/编辑任务与评论，派发 CLI 工单权限（dispatch）默认关闭，由 Owner 按需授权。',
    'human', '["starter","human"]',
    'human', 'specialist', '协作者', '{"icon":"user","tone":"neutral"}', 'contributor',
    '', '[]',
    '{"tier":"R0","allowedDocGlobs":[]}', '{}',
    '{}', '{}', '[]',
    '{"allowWriteFiles":false,"allowShell":false,"allowDirectAssetGen":false}',
    '{"message":true,"edit_items":true,"claim":true,"plan_schedule":false,"manage_timeline":false,"assign":false,"dispatch":false,"approve_merge":false,"approve_gate":false,"manage_org":false,"edit_charter":false,"budget":false,"template_manage":false,"template_use":true}',
    'key_decisions', '{}',
    'owner', '[]', '{}',
    1, 1, 'system', 'trusted', 0, 0, 0
  );

INSERT OR IGNORE INTO member_template_versions (template_id, version, spec_json, changelog, created_at)
SELECT
  id,
  1,
  json_object(
    'slug', slug,
    'name', name,
    'description', description,
    'category', category,
    'tags', json(tags_json),
    'kind', kind,
    'archetypeId', archetype_id,
    'defaultTitle', default_title,
    'avatar', json(avatar_json),
    'behaviorProfile', behavior_profile,
    'charterMd', charter_md,
    'neverRules', json(never_rules_json),
    'readScope', json(read_scope_json),
    'memoryPolicy', json(memory_policy_json),
    'turnModelPrefs', json(turn_model_prefs_json),
    'dispatchPrefs', json(dispatch_prefs_json),
    'recommendedSkillIds', json(recommended_skill_ids_json),
    'sandboxPolicy', json(sandbox_policy_json),
    'defaultPermissions', json(default_permissions_json),
    'autonomy', autonomy,
    'budget', json(budget_json),
    'defaultReportingHint', default_reporting_hint,
    'acceptanceChecklist', json(acceptance_checklist_json),
    'notifyPrefs', json(notify_prefs_json)
  ),
  'Initial system starter template',
  0
FROM member_templates
WHERE id IN (
  'tpl-starter-director',
  'tpl-starter-specialist-bot',
  'tpl-starter-qa-reviewer-bot',
  'tpl-starter-human-collaborator'
);

-- 9. Seed 2 system starter org templates (starter-solo default; starter-blank owner-only)
INSERT OR IGNORE INTO org_templates (
  id, slug, scope, project_id, name, description,
  max_org_depth, max_bots, slots_json, schema_version, template_version,
  source, trust, is_archived, created_at, updated_at
) VALUES
  (
    'otpl-starter-solo', 'starter-solo', 'system', NULL,
    '单人 + 默认总管', '默认体验：Owner + 1 个项目总管机器人，不自动添加其他岗位角色。',
    2, 6,
    '[{"slotKey":"director","memberTemplateSlug":"starter-director","displayNameOverride":"项目总管","reportsToSlotKey":"owner"}]',
    1, 1, 'system', 'trusted', 0, 0, 0
  ),
  (
    'otpl-starter-blank', 'starter-blank', 'system', NULL,
    '空白（仅人类创建者）', '只添加当前创建者为 Owner，不预置任何机器人成员，后续可按需从模板添加。',
    2, 6,
    '[]',
    1, 1, 'system', 'trusted', 0, 0, 0
  );
