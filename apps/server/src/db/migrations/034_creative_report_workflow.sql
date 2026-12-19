-- gamestudio:foreign_keys=off
-- GameStudio 升级迁移 034：创意报告批注迭代闭环（扩展批注目标类型至 explore_plan + 自愈已展开历史探索方案）

CREATE TABLE report_annotations_new (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('task_report', 'document', 'explore_plan')),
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

INSERT INTO report_annotations_new (
  id, project_id, target_kind, target_key, target_title, source_task_id,
  kind, status, section_key, section_label, quote_text, prefix_text, suffix_text,
  comment_md, author_name, conversion_id, created_at, updated_at, resolved_at
)
SELECT
  id, project_id, target_kind, target_key, target_title, source_task_id,
  kind, status, section_key, section_label, quote_text, prefix_text, suffix_text,
  comment_md, author_name, conversion_id, created_at, updated_at, resolved_at
FROM report_annotations;

DROP TABLE report_annotations;
ALTER TABLE report_annotations_new RENAME TO report_annotations;

CREATE INDEX IF NOT EXISTS idx_report_annotations_project_target
  ON report_annotations(project_id, target_kind, target_key, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_report_annotations_project_status
  ON report_annotations(project_id, status, updated_at DESC);

CREATE TABLE report_annotation_conversions_new (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('task_report', 'document', 'explore_plan')),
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

INSERT INTO report_annotation_conversions_new (
  id, project_id, target_kind, target_key, target_title,
  dispatch_message_id, annotation_ids_json, split_strategy,
  producer_note, compiled_prompt_md, created_at
)
SELECT
  id, project_id, target_kind, target_key, target_title,
  dispatch_message_id, annotation_ids_json, split_strategy,
  producer_note, compiled_prompt_md, created_at
FROM report_annotation_conversions;

DROP TABLE report_annotation_conversions;
ALTER TABLE report_annotation_conversions_new RENAME TO report_annotation_conversions;

CREATE INDEX IF NOT EXISTS idx_report_annotation_conversions_project_target
  ON report_annotation_conversions(project_id, target_kind, target_key, created_at DESC);

-- 幂等归正存量不一致的已展开探索方案（如 3DBubbleShoter 中状态误留为 ready 的 plan-8b5c379a）
UPDATE explore_plans
SET status = 'expanded',
    expanded_ticket_ids_json = CASE
      WHEN EXISTS (
        SELECT 1 FROM scheduling_tickets st WHERE st.explore_plan_id = explore_plans.id
      )
      THEN (
        SELECT json_group_array(id)
        FROM (
          SELECT id FROM scheduling_tickets
          WHERE scheduling_tickets.explore_plan_id = explore_plans.id
          ORDER BY created_at ASC
        )
      )
      ELSE expanded_ticket_ids_json
    END
WHERE status != 'expanded'
  AND (
    (expanded_ticket_ids_json IS NOT NULL AND expanded_ticket_ids_json != '' AND expanded_ticket_ids_json != '[]')
    OR EXISTS (
      SELECT 1 FROM scheduling_tickets st WHERE st.explore_plan_id = explore_plans.id
    )
  );
