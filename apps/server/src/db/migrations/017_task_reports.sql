-- GameStudio 升级迁移 017：结构化任务报告体系（独立于核心 Wiki 知识资产）

CREATE TABLE IF NOT EXISTS task_reports (
  task_id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  role_label TEXT NOT NULL DEFAULT '开发',
  source TEXT NOT NULL DEFAULT 'structured'
    CHECK (source IN ('structured', 'manual', 'synthesized')),
  executive_summary TEXT NOT NULL DEFAULT '',
  decisions_json TEXT NOT NULL DEFAULT '[]',
  technical_choices_json TEXT NOT NULL DEFAULT '[]',
  architecture_json TEXT NOT NULL DEFAULT '{}',
  implementation_json TEXT NOT NULL DEFAULT '{}',
  outcome_json TEXT NOT NULL DEFAULT '{}',
  process_artifacts_json TEXT NOT NULL DEFAULT '[]',
  wiki_docs_updated_json TEXT NOT NULL DEFAULT '[]',
  report_md_path TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_task_reports_project_updated
  ON task_reports(project_id, updated_at DESC);
