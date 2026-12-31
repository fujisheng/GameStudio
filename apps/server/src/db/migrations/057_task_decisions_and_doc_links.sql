-- Migration 057: Task archetypes, task-local key decisions, and bidirectional task <-> formal doc links.
-- 100% additive; ZERO DROP TABLE / DROP COLUMN; all timestamps are INTEGER Unix epoch ms.

-- ==================== 1. Additive Schema Extensions ====================

ALTER TABLE work_items
  ADD COLUMN task_archetype TEXT
  CHECK (task_archetype IS NULL OR task_archetype IN ('discovery', 'epic', 'implementation', 'lightweight'));

CREATE TABLE IF NOT EXISTS work_item_decisions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  work_item_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'decided'
    CHECK (status IN ('open', 'decided', 'superseded')),
  rationale TEXT NOT NULL DEFAULT '',
  options_json TEXT,
  decided_by TEXT REFERENCES members(id) ON DELETE SET NULL,
  decided_by_name TEXT,
  decided_at INTEGER,
  trace_ref TEXT,
  promoted_doc_path TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_work_item_decisions_work_item
  ON work_item_decisions(project_id, work_item_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_work_item_decisions_status
  ON work_item_decisions(project_id, status);

CREATE TABLE IF NOT EXISTS work_item_doc_links (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  work_item_id TEXT NOT NULL REFERENCES work_items(id) ON DELETE CASCADE,
  doc_path TEXT NOT NULL,
  doc_path_norm TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'general'
    CHECK (category IN ('design', 'tech', 'art', 'qa', 'general')),
  role TEXT NOT NULL DEFAULT 'reference'
    CHECK (role IN ('gdd', 'tech_spec', 'art_spec', 'qa_report', 'conclusion', 'reference')),
  source TEXT NOT NULL DEFAULT 'explicit'
    CHECK (source IN ('explicit', 'report', 'artifact_link', 'promoted_decision')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (project_id, work_item_id, doc_path_norm)
);

CREATE INDEX IF NOT EXISTS idx_work_item_doc_links_work_item
  ON work_item_doc_links(project_id, work_item_id);

CREATE INDEX IF NOT EXISTS idx_work_item_doc_links_doc_path
  ON work_item_doc_links(project_id, doc_path_norm);

-- ==================== 2. Idempotent Historical Backfill ====================

-- 2a. Backfill formal docs from task_reports.wiki_docs_updated_json (direct work_item_id)
WITH raw_report_docs AS (
  SELECT
    tr.project_id AS project_id,
    tr.work_item_id AS work_item_id,
    tr.task_id AS task_id,
    CASE
      WHEN je.type = 'text' THEN TRIM(je.value)
      WHEN je.type = 'object' THEN TRIM(COALESCE(json_extract(je.value, '$.path'), ''))
      ELSE ''
    END AS raw_path,
    CASE
      WHEN je.type = 'object' THEN TRIM(COALESCE(json_extract(je.value, '$.title'), ''))
      ELSE ''
    END AS raw_title,
    tr.updated_at AS ts
  FROM task_reports tr
  JOIN work_items wi ON wi.id = tr.work_item_id AND wi.project_id = tr.project_id,
       json_each(tr.wiki_docs_updated_json) je
  WHERE tr.work_item_id IS NOT NULL
    AND tr.wiki_docs_updated_json IS NOT NULL
    AND json_valid(tr.wiki_docs_updated_json) = 1
    AND json_type(tr.wiki_docs_updated_json) = 'array'
),
cleaned_report_docs AS (
  SELECT
    project_id,
    work_item_id,
    CASE
      WHEN REPLACE(raw_path, '\', '/') LIKE './%'
      THEN SUBSTR(REPLACE(raw_path, '\', '/'), 3)
      ELSE REPLACE(raw_path, '\', '/')
    END AS doc_path,
    raw_title,
    ts
  FROM raw_report_docs
  WHERE raw_path <> ''
)
INSERT OR IGNORE INTO work_item_doc_links (
  id, project_id, work_item_id, doc_path, doc_path_norm,
  title, category, role, source, created_at, updated_at
)
SELECT
  'widl-bf-r-' || substr(hex(randomblob(6)), 1, 12),
  project_id,
  work_item_id,
  doc_path,
  LOWER(doc_path),
  raw_title,
  CASE
    WHEN LOWER(doc_path) LIKE 'docs/design/%' OR LOWER(doc_path) LIKE '%/design/%' THEN 'design'
    WHEN LOWER(doc_path) LIKE 'docs/art/%' OR LOWER(doc_path) LIKE '%/art/%' THEN 'art'
    WHEN LOWER(doc_path) LIKE 'docs/qa/%' OR LOWER(doc_path) LIKE '%/qa/%' THEN 'qa'
    WHEN LOWER(doc_path) LIKE 'docs/tech/%' OR LOWER(doc_path) LIKE '%/tech/%' THEN 'tech'
    ELSE 'general'
  END,
  CASE
    WHEN LOWER(doc_path) LIKE '%decision-%' OR LOWER(doc_path) LIKE '%conclusion%' OR LOWER(doc_path) LIKE '%direction%' THEN 'conclusion'
    WHEN LOWER(doc_path) LIKE 'docs/design/%' OR LOWER(doc_path) LIKE '%/design/%' THEN 'gdd'
    WHEN LOWER(doc_path) LIKE 'docs/art/%' OR LOWER(doc_path) LIKE '%/art/%' THEN 'art_spec'
    WHEN LOWER(doc_path) LIKE 'docs/qa/%' OR LOWER(doc_path) LIKE '%/qa/%' THEN 'qa_report'
    WHEN LOWER(doc_path) LIKE 'docs/tech/%' OR LOWER(doc_path) LIKE '%/tech/%' THEN 'tech_spec'
    ELSE 'reference'
  END,
  'report',
  ts,
  ts
FROM cleaned_report_docs
WHERE doc_path NOT LIKE '%..%'
  AND LOWER(doc_path) NOT LIKE 'http://%'
  AND LOWER(doc_path) NOT LIKE 'https://%'
  AND (
    (
      LOWER(doc_path) LIKE 'docs/%'
      AND LOWER(doc_path) NOT LIKE 'docs/reports/%'
      AND LOWER(doc_path) NOT LIKE 'docs/task-reports/%'
      AND LOWER(doc_path) NOT LIKE 'docs/process/%'
    )
    OR LOWER(doc_path) IN ('readme.md', 'agents.md', 'design.md', 'project_overview.md')
  );

-- 2b. Backfill formal docs from task_reports linked via work_item_links (kind IN ('task_report', 'ticket'))
WITH raw_linked_report_docs AS (
  SELECT
    wi.project_id AS project_id,
    wi.id AS work_item_id,
    CASE
      WHEN je.type = 'text' THEN TRIM(je.value)
      WHEN je.type = 'object' THEN TRIM(COALESCE(json_extract(je.value, '$.path'), ''))
      ELSE ''
    END AS raw_path,
    CASE
      WHEN je.type = 'object' THEN TRIM(COALESCE(json_extract(je.value, '$.title'), ''))
      ELSE ''
    END AS raw_title,
    tr.updated_at AS ts
  FROM work_item_links wil
  JOIN work_items wi ON wi.id = wil.item_id
  JOIN task_reports tr ON tr.task_id = wil.ref AND tr.project_id = wi.project_id,
       json_each(tr.wiki_docs_updated_json) je
  WHERE wil.kind IN ('task_report', 'ticket')
    AND tr.work_item_id IS NULL
    AND tr.wiki_docs_updated_json IS NOT NULL
    AND json_valid(tr.wiki_docs_updated_json) = 1
    AND json_type(tr.wiki_docs_updated_json) = 'array'
),
cleaned_linked_report_docs AS (
  SELECT
    project_id,
    work_item_id,
    CASE
      WHEN REPLACE(raw_path, '\', '/') LIKE './%'
      THEN SUBSTR(REPLACE(raw_path, '\', '/'), 3)
      ELSE REPLACE(raw_path, '\', '/')
    END AS doc_path,
    raw_title,
    ts
  FROM raw_linked_report_docs
  WHERE raw_path <> ''
)
INSERT OR IGNORE INTO work_item_doc_links (
  id, project_id, work_item_id, doc_path, doc_path_norm,
  title, category, role, source, created_at, updated_at
)
SELECT
  'widl-bf-lr-' || substr(hex(randomblob(6)), 1, 12),
  project_id,
  work_item_id,
  doc_path,
  LOWER(doc_path),
  raw_title,
  CASE
    WHEN LOWER(doc_path) LIKE 'docs/design/%' OR LOWER(doc_path) LIKE '%/design/%' THEN 'design'
    WHEN LOWER(doc_path) LIKE 'docs/art/%' OR LOWER(doc_path) LIKE '%/art/%' THEN 'art'
    WHEN LOWER(doc_path) LIKE 'docs/qa/%' OR LOWER(doc_path) LIKE '%/qa/%' THEN 'qa'
    WHEN LOWER(doc_path) LIKE 'docs/tech/%' OR LOWER(doc_path) LIKE '%/tech/%' THEN 'tech'
    ELSE 'general'
  END,
  CASE
    WHEN LOWER(doc_path) LIKE '%decision-%' OR LOWER(doc_path) LIKE '%conclusion%' OR LOWER(doc_path) LIKE '%direction%' THEN 'conclusion'
    WHEN LOWER(doc_path) LIKE 'docs/design/%' OR LOWER(doc_path) LIKE '%/design/%' THEN 'gdd'
    WHEN LOWER(doc_path) LIKE 'docs/art/%' OR LOWER(doc_path) LIKE '%/art/%' THEN 'art_spec'
    WHEN LOWER(doc_path) LIKE 'docs/qa/%' OR LOWER(doc_path) LIKE '%/qa/%' THEN 'qa_report'
    WHEN LOWER(doc_path) LIKE 'docs/tech/%' OR LOWER(doc_path) LIKE '%/tech/%' THEN 'tech_spec'
    ELSE 'reference'
  END,
  'report',
  ts,
  ts
FROM cleaned_linked_report_docs
WHERE doc_path NOT LIKE '%..%'
  AND LOWER(doc_path) NOT LIKE 'http://%'
  AND LOWER(doc_path) NOT LIKE 'https://%'
  AND (
    (
      LOWER(doc_path) LIKE 'docs/%'
      AND LOWER(doc_path) NOT LIKE 'docs/reports/%'
      AND LOWER(doc_path) NOT LIKE 'docs/task-reports/%'
      AND LOWER(doc_path) NOT LIKE 'docs/process/%'
    )
    OR LOWER(doc_path) IN ('readme.md', 'agents.md', 'design.md', 'project_overview.md')
  );

-- 2c. Backfill formal docs from work_item_links (kind = 'artifact')
WITH cleaned_artifact_links AS (
  SELECT
    wi.project_id AS project_id,
    wi.id AS work_item_id,
    CASE
      WHEN REPLACE(TRIM(wil.ref), '\', '/') LIKE './%'
      THEN SUBSTR(REPLACE(TRIM(wil.ref), '\', '/'), 3)
      ELSE REPLACE(TRIM(wil.ref), '\', '/')
    END AS doc_path,
    CASE
      WHEN wil.meta_json IS NOT NULL AND json_valid(wil.meta_json) = 1
      THEN TRIM(COALESCE(json_extract(wil.meta_json, '$.title'), ''))
      ELSE ''
    END AS raw_title,
    CASE
      WHEN wil.meta_json IS NOT NULL AND json_valid(wil.meta_json) = 1
      THEN LOWER(TRIM(COALESCE(json_extract(wil.meta_json, '$.category'), '')))
      ELSE ''
    END AS raw_cat,
    wil.created_at AS ts
  FROM work_item_links wil
  JOIN work_items wi ON wi.id = wil.item_id
  WHERE wil.kind = 'artifact'
    AND TRIM(wil.ref) <> ''
)
INSERT OR IGNORE INTO work_item_doc_links (
  id, project_id, work_item_id, doc_path, doc_path_norm,
  title, category, role, source, created_at, updated_at
)
SELECT
  'widl-bf-a-' || substr(hex(randomblob(6)), 1, 12),
  project_id,
  work_item_id,
  doc_path,
  LOWER(doc_path),
  raw_title,
  CASE
    WHEN raw_cat IN ('design', 'tech', 'art', 'qa', 'general') THEN raw_cat
    WHEN raw_cat IN ('architecture', 'standards') THEN 'tech'
    WHEN LOWER(doc_path) LIKE 'docs/design/%' OR LOWER(doc_path) LIKE '%/design/%' THEN 'design'
    WHEN LOWER(doc_path) LIKE 'docs/art/%' OR LOWER(doc_path) LIKE '%/art/%' THEN 'art'
    WHEN LOWER(doc_path) LIKE 'docs/qa/%' OR LOWER(doc_path) LIKE '%/qa/%' THEN 'qa'
    WHEN LOWER(doc_path) LIKE 'docs/tech/%' OR LOWER(doc_path) LIKE '%/tech/%' THEN 'tech'
    ELSE 'general'
  END,
  CASE
    WHEN LOWER(doc_path) LIKE '%decision-%' OR LOWER(doc_path) LIKE '%conclusion%' OR LOWER(doc_path) LIKE '%direction%' THEN 'conclusion'
    WHEN raw_cat = 'design' OR LOWER(doc_path) LIKE 'docs/design/%' OR LOWER(doc_path) LIKE '%/design/%' THEN 'gdd'
    WHEN raw_cat = 'art' OR LOWER(doc_path) LIKE 'docs/art/%' OR LOWER(doc_path) LIKE '%/art/%' THEN 'art_spec'
    WHEN raw_cat = 'qa' OR LOWER(doc_path) LIKE 'docs/qa/%' OR LOWER(doc_path) LIKE '%/qa/%' THEN 'qa_report'
    WHEN raw_cat IN ('tech', 'architecture', 'standards') OR LOWER(doc_path) LIKE 'docs/tech/%' OR LOWER(doc_path) LIKE '%/tech/%' THEN 'tech_spec'
    ELSE 'reference'
  END,
  'artifact_link',
  ts,
  ts
FROM cleaned_artifact_links
WHERE doc_path NOT LIKE '%..%'
  AND LOWER(doc_path) NOT LIKE 'http://%'
  AND LOWER(doc_path) NOT LIKE 'https://%'
  AND (
    (
      LOWER(doc_path) LIKE 'docs/%'
      AND LOWER(doc_path) NOT LIKE 'docs/reports/%'
      AND LOWER(doc_path) NOT LIKE 'docs/task-reports/%'
      AND LOWER(doc_path) NOT LIKE 'docs/process/%'
    )
    OR LOWER(doc_path) IN ('readme.md', 'agents.md', 'design.md', 'project_overview.md')
  );
