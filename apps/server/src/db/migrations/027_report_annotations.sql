-- GameStudio 升级迁移 027：任务报告与文档评论批注及总控转任务溯源

CREATE TABLE IF NOT EXISTS report_annotations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('task_report', 'document')),
  target_key TEXT NOT NULL,
  target_title TEXT NOT NULL DEFAULT '',
  source_task_id TEXT,
  kind TEXT NOT NULL DEFAULT 'issue'
    CHECK (kind IN ('issue', 'suggestion', 'question', 'followup')),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'converted', 'resolved')),
  section_key TEXT,
  section_label TEXT,
  quote_text TEXT,
  prefix_text TEXT,
  suffix_text TEXT,
  comment_md TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT '制作人',
  conversion_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  resolved_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_report_annotations_project_target
  ON report_annotations(project_id, target_kind, target_key, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_report_annotations_project_status
  ON report_annotations(project_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS report_annotation_conversions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('task_report', 'document')),
  target_key TEXT NOT NULL,
  target_title TEXT NOT NULL DEFAULT '',
  dispatch_message_id TEXT NOT NULL REFERENCES dispatch_messages(id) ON DELETE CASCADE,
  annotation_ids_json TEXT NOT NULL DEFAULT '[]',
  split_strategy TEXT NOT NULL DEFAULT 'auto'
    CHECK (split_strategy IN ('auto', 'single', 'multiple')),
  producer_note TEXT NOT NULL DEFAULT '',
  compiled_prompt_md TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_report_annotation_conversions_project_target
  ON report_annotation_conversions(project_id, target_kind, target_key, created_at DESC);
