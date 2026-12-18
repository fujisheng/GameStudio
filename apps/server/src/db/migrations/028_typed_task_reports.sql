-- GameStudio 升级迁移 028：任务报告类型化结构（report_type 与 typed_data_json）

ALTER TABLE task_reports ADD COLUMN report_type TEXT NOT NULL DEFAULT '';
ALTER TABLE task_reports ADD COLUMN typed_data_json TEXT NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS idx_task_reports_project_type
  ON task_reports(project_id, report_type, updated_at DESC);
