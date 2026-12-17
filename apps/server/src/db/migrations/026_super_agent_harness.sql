-- GameStudio 升级迁移 026：Super Agent 四维 Harness（分轨、Sprint Contract、只读探索方案与 Hook 防递归层级）

ALTER TABLE scheduling_tickets ADD COLUMN intent_lane TEXT;
ALTER TABLE scheduling_tickets ADD COLUMN sprint_contract_json TEXT;
ALTER TABLE scheduling_tickets ADD COLUMN explore_plan_id TEXT;
ALTER TABLE scheduling_tickets ADD COLUMN hook_depth INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS explore_plans (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'exploring'
    CHECK (status IN ('exploring', 'ready', 'saved', 'expanded', 'archived')),
  lane TEXT NOT NULL DEFAULT 'L3_tech_explore',
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  plan_json TEXT NOT NULL,
  expanded_ticket_ids_json TEXT NOT NULL DEFAULT '[]',
  preview_html_path TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_explore_plans_project_updated
  ON explore_plans(project_id, updated_at DESC);
