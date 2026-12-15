-- GameStudio 升级迁移 003：零门槛游戏创作蓝图（总方案 -> 技术/美术/玩法/QA 专项方案 -> 任务表 -> 中途变更闭环）

CREATE TABLE IF NOT EXISTS project_blueprints (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  stage TEXT NOT NULL DEFAULT 'ideation'
    CHECK (stage IN ('ideation', 'concept_review', 'blueprints', 'task_plan', 'executing', 'review_done')),
  idea_md TEXT NOT NULL DEFAULT '',
  concept_doc_md TEXT NOT NULL DEFAULT '',
  tech_doc_md TEXT NOT NULL DEFAULT '',
  art_doc_md TEXT NOT NULL DEFAULT '',
  gameplay_doc_md TEXT NOT NULL DEFAULT '',
  qa_doc_md TEXT NOT NULL DEFAULT '',
  planned_tasks_json TEXT NOT NULL DEFAULT '[]',
  revision_history_json TEXT NOT NULL DEFAULT '[]',
  discussion_id TEXT REFERENCES discussions(id) ON DELETE SET NULL,
  active_workflow_run_id TEXT REFERENCES workflow_runs(id) ON DELETE SET NULL,
  pending_ai_action TEXT,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_project_blueprints_discussion
  ON project_blueprints(discussion_id);
CREATE INDEX IF NOT EXISTS idx_project_blueprints_workflow_run
  ON project_blueprints(active_workflow_run_id);
