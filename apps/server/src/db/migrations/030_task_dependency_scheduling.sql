-- gamestudio:foreign_keys=off
-- GameStudio 升级迁移 030：任务前置依赖调度 v2（扩展 waiting_deps 一等状态、依赖元数据列与专用依赖边表）

CREATE TABLE scheduling_tickets_new (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  mandate TEXT NOT NULL,
  role_label TEXT NOT NULL DEFAULT '开发',
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN (
      'waiting_deps',
      'queued',
      'running',
      'waiting_human',
      'ready_to_merge',
      'merging',
      'merge_blocked',
      'merged',
      'blocked',
      'failed',
      'stopped'
    )),
  workspace_mode TEXT NOT NULL DEFAULT 'isolated_worktree'
    CHECK (workspace_mode IN ('isolated_worktree', 'serial_shared')),
  worktree_path TEXT,
  branch_name TEXT,
  base_git_ref TEXT,
  target_branch TEXT,
  merge_commit_sha TEXT,
  retained_reason TEXT,
  depends_on_json TEXT NOT NULL DEFAULT '[]',
  origin_message_id TEXT,
  active_assignment_id TEXT,
  provider_id TEXT NOT NULL DEFAULT 'antigravity',
  model_id TEXT,
  latest_report_json TEXT,
  human_action TEXT,
  handed_back_triggers_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  ended_at INTEGER,
  archived_at INTEGER,
  archived_reason TEXT,
  capsule_message_id TEXT,
  task_type TEXT NOT NULL DEFAULT 'coding',
  model_tier TEXT NOT NULL DEFAULT 't2',
  model_source TEXT NOT NULL DEFAULT 'executor_default',
  origin_scope TEXT NOT NULL DEFAULT 'project'
    CHECK (origin_scope IN ('project', 'studio_global')),
  origin_global_message_id TEXT,
  global_capsule_message_id TEXT,
  producer_verbatim TEXT,
  coordinator_summary TEXT,
  mandate_fidelity_json TEXT,
  intent_lane TEXT,
  sprint_contract_json TEXT,
  explore_plan_id TEXT,
  hook_depth INTEGER NOT NULL DEFAULT 0,
  dependency_spec_json TEXT,
  dependency_blocked_json TEXT,
  drain_defer_count INTEGER NOT NULL DEFAULT 0
);

INSERT INTO scheduling_tickets_new (
  id, project_id, title, mandate, role_label, status, workspace_mode,
  worktree_path, branch_name, base_git_ref, target_branch, merge_commit_sha,
  retained_reason, depends_on_json, origin_message_id, active_assignment_id,
  provider_id, model_id, latest_report_json, human_action, handed_back_triggers_json,
  created_at, updated_at, ended_at, archived_at, archived_reason, capsule_message_id,
  task_type, model_tier, model_source, origin_scope, origin_global_message_id,
  global_capsule_message_id, producer_verbatim, coordinator_summary,
  mandate_fidelity_json, intent_lane, sprint_contract_json, explore_plan_id, hook_depth,
  dependency_spec_json, dependency_blocked_json, drain_defer_count
)
SELECT
  id, project_id, title, mandate, role_label, status, workspace_mode,
  worktree_path, branch_name, base_git_ref, target_branch, merge_commit_sha,
  retained_reason, depends_on_json, origin_message_id, active_assignment_id,
  provider_id, model_id, latest_report_json, human_action, handed_back_triggers_json,
  created_at, updated_at, ended_at, archived_at, archived_reason, capsule_message_id,
  task_type, model_tier, model_source, origin_scope, origin_global_message_id,
  global_capsule_message_id, producer_verbatim, coordinator_summary,
  mandate_fidelity_json, intent_lane, sprint_contract_json, explore_plan_id, hook_depth,
  NULL, NULL, 0
FROM scheduling_tickets;

DROP TABLE scheduling_tickets;

ALTER TABLE scheduling_tickets_new RENAME TO scheduling_tickets;

CREATE INDEX IF NOT EXISTS idx_scheduling_tickets_project_status
  ON scheduling_tickets(project_id, status, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_scheduling_tickets_branch
  ON scheduling_tickets(branch_name)
  WHERE branch_name IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_scheduling_tickets_project_archived
  ON scheduling_tickets(project_id, archived_at, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_scheduling_tickets_global_origin
  ON scheduling_tickets(origin_scope, origin_global_message_id)
  WHERE origin_scope = 'studio_global';

CREATE INDEX IF NOT EXISTS idx_scheduling_tickets_global_capsule
  ON scheduling_tickets(global_capsule_message_id)
  WHERE global_capsule_message_id IS NOT NULL;

-- 专用依赖边索引表：ticket_id 随下游工单级联清理；depends_on_ticket_id 刻意不设 FK ON DELETE CASCADE，避免上游硬删除静默抹掉依赖边引发幽灵放行
CREATE TABLE IF NOT EXISTS scheduling_ticket_dependencies (
  ticket_id TEXT NOT NULL REFERENCES scheduling_tickets(id) ON DELETE CASCADE,
  depends_on_ticket_id TEXT NOT NULL,
  condition TEXT NOT NULL DEFAULT 'merged'
    CHECK (condition IN ('merged', 'settled', 'artifact_ready')),
  on_failure TEXT NOT NULL DEFAULT 'hold_and_ask'
    CHECK (on_failure IN ('hold_and_ask', 'fail_fast', 'proceed_on_settled')),
  resolution TEXT NOT NULL DEFAULT 'pending'
    CHECK (resolution IN ('pending', 'satisfied', 'skipped', 'failed')),
  satisfied_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (ticket_id, depends_on_ticket_id)
);

CREATE INDEX IF NOT EXISTS idx_ticket_deps_upstream
  ON scheduling_ticket_dependencies(depends_on_ticket_id, resolution);

CREATE INDEX IF NOT EXISTS idx_ticket_deps_ticket
  ON scheduling_ticket_dependencies(ticket_id, resolution);

-- 幂等回填历史 depends_on_json 依赖边
INSERT OR IGNORE INTO scheduling_ticket_dependencies (
  ticket_id, depends_on_ticket_id, condition, on_failure, resolution, satisfied_at, created_at, updated_at
)
SELECT
  t.id,
  TRIM(CAST(je.value AS TEXT)),
  'merged',
  'hold_and_ask',
  CASE
    WHEN u.status = 'merged' THEN 'satisfied'
    WHEN u.id IS NULL OR u.archived_at IS NOT NULL OR u.status IN ('failed', 'stopped', 'merge_blocked', 'blocked') THEN 'failed'
    ELSE 'pending'
  END,
  CASE WHEN u.status = 'merged' THEN COALESCE(u.ended_at, t.updated_at) ELSE NULL END,
  t.created_at,
  t.updated_at
FROM scheduling_tickets t, json_each(t.depends_on_json) je
LEFT JOIN scheduling_tickets u ON u.id = TRIM(CAST(je.value AS TEXT))
WHERE json_valid(t.depends_on_json)
  AND TRIM(CAST(je.value AS TEXT)) <> ''
  AND TRIM(CAST(je.value AS TEXT)) <> t.id;
