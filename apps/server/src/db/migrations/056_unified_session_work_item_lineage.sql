-- Migration 056: Unified core domain lineage (Member x Thread x WorkItem x AgentSession x TaskReport),
-- separation-of-duties review policy metadata, and idempotent historical backfill
-- (241 scheduling_tickets + 16 legacy orca_worker_jobs + 202 task_reports).
-- 100% additive; ZERO DROP TABLE / DROP COLUMN; all timestamps are INTEGER Unix epoch ms.
-- Note: work_items.requester_member_id (040), origin_message_id (040), lifecycle_stage (047),
--       and mission_id (050) already exist and are NOT re-added.

-- ==================== 1. Additive Schema Extensions ====================

-- 1a. AgentSession lineage columns on scheduling_tickets
ALTER TABLE scheduling_tickets
  ADD COLUMN initiator_member_id TEXT REFERENCES members(id) ON DELETE SET NULL;
ALTER TABLE scheduling_tickets
  ADD COLUMN session_purpose TEXT NOT NULL DEFAULT 'implement'
  CHECK (session_purpose IN ('implement', 'explore', 'verify_qa', 'review', 'ad_hoc'));

CREATE INDEX IF NOT EXISTS idx_scheduling_tickets_initiator
  ON scheduling_tickets(project_id, initiator_member_id)
  WHERE initiator_member_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_scheduling_tickets_purpose
  ON scheduling_tickets(project_id, session_purpose, status);

-- 1b. Mirror AgentSession lineage columns on projection/legacy table orca_worker_jobs
ALTER TABLE orca_worker_jobs
  ADD COLUMN initiator_member_id TEXT REFERENCES members(id) ON DELETE SET NULL;
ALTER TABLE orca_worker_jobs
  ADD COLUMN session_purpose TEXT NOT NULL DEFAULT 'implement'
  CHECK (session_purpose IN ('implement', 'explore', 'verify_qa', 'review', 'ad_hoc'));

CREATE INDEX IF NOT EXISTS idx_orca_worker_jobs_initiator
  ON orca_worker_jobs(project_id, initiator_member_id)
  WHERE initiator_member_id IS NOT NULL;

-- 1c. Artifact / TaskReport strong lineage columns on task_reports
--     (source_session_id intentionally omits hard FK to scheduling_tickets to stay compatible
--      with legacy orca_worker_jobs-only rows and manual/synthesized reports.)
ALTER TABLE task_reports ADD COLUMN source_session_id TEXT;
ALTER TABLE task_reports
  ADD COLUMN initiator_member_id TEXT REFERENCES members(id) ON DELETE SET NULL;
ALTER TABLE task_reports
  ADD COLUMN work_item_id TEXT REFERENCES work_items(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_task_reports_work_item
  ON task_reports(project_id, work_item_id)
  WHERE work_item_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_task_reports_source_session
  ON task_reports(source_session_id)
  WHERE source_session_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_task_reports_initiator
  ON task_reports(project_id, initiator_member_id)
  WHERE initiator_member_id IS NOT NULL;

-- 1d. WorkItem origin thread & explicit review policy / audit columns
--     (origin_thread_id intentionally omits hard FK to org_threads to support both
--      project org_threads and studio_global_org_threads.)
ALTER TABLE work_items ADD COLUMN origin_thread_id TEXT;
ALTER TABLE work_items
  ADD COLUMN review_policy TEXT NOT NULL DEFAULT 'require_review'
  CHECK (review_policy IN ('require_review', 'auto_complete'));
ALTER TABLE work_items ADD COLUMN review_submitted_at INTEGER;
ALTER TABLE work_items
  ADD COLUMN review_submitted_by_member_id TEXT REFERENCES members(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_work_items_origin_thread
  ON work_items(project_id, origin_thread_id)
  WHERE origin_thread_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_work_items_requester
  ON work_items(project_id, requester_member_id)
  WHERE requester_member_id IS NOT NULL AND archived_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_work_items_lifecycle_stage
  ON work_items(project_id, lifecycle_stage, archived_at)
  WHERE archived_at IS NULL;

-- ==================== 2. Idempotent Historical Backfill ====================

-- 2a. Backfill authoritative lifecycle_stage & requester_member_id on any pre-existing work_items
UPDATE work_items
SET lifecycle_stage = CASE
      WHEN status IN ('done', 'canceled') THEN 'completed'
      WHEN status IN ('in_progress', 'waiting', 'blocked') THEN 'executing'
      ELSE 'backlog'
    END
WHERE lifecycle_stage IS NULL;

UPDATE work_items
SET requester_member_id = COALESCE(
      (SELECT pm.member_id
       FROM project_members pm
       JOIN members m ON m.id = pm.member_id
       WHERE pm.project_id = work_items.project_id
         AND m.kind = 'human'
       ORDER BY CASE WHEN pm.org_role = 'owner' THEN 0 ELSE 1 END, pm.joined_at ASC, pm.id ASC
       LIMIT 1),
      (SELECT m.id FROM members m WHERE m.kind = 'human' ORDER BY m.created_at ASC, m.id ASC LIMIT 1)
    )
WHERE requester_member_id IS NULL;

-- 2b. Backfill historical unlinked scheduling_tickets + orphan orca_worker_jobs into work_items
WITH raw_sources AS (
  -- Primary source: all historical scheduling_tickets lacking a WorkItem link
  SELECT
    st.id AS ticket_id,
    st.project_id,
    COALESCE(NULLIF(TRIM(st.title), ''), st.id) AS title,
    COALESCE(st.mandate, '') AS description_md,
    st.task_type,
    st.role_label,
    st.status AS raw_status,
    st.owner_member_id AS raw_owner_member_id,
    st.item_id,
    st.mission_id,
    st.origin_message_id AS raw_origin_message_id,
    st.retained_reason AS raw_blocked_reason,
    oj.started_at AS started_at,
    COALESCE(st.ended_at, oj.finished_at, st.updated_at) AS settled_at,
    st.archived_at,
    st.archived_reason,
    st.created_at,
    st.updated_at
  FROM scheduling_tickets st
  LEFT JOIN orca_worker_jobs oj ON oj.id = st.id
  WHERE st.item_id IS NULL
    AND EXISTS (SELECT 1 FROM projects p WHERE p.id = st.project_id)
    AND NOT EXISTS (
      SELECT 1 FROM work_item_links l WHERE l.kind = 'ticket' AND l.ref = st.id
    )
    AND NOT EXISTS (
      SELECT 1 FROM work_items w_ex WHERE w_ex.id = 'wi-bf-' || st.id
    )

  UNION ALL

  -- Legacy source: orphan orca_worker_jobs created prior to scheduling_tickets
  SELECT
    oj.id AS ticket_id,
    oj.project_id,
    COALESCE(NULLIF(TRIM(oj.task_title), ''), oj.id) AS title,
    COALESCE(oj.spec_md, '') AS description_md,
    oj.task_type,
    oj.role_label,
    oj.status AS raw_status,
    oj.owner_member_id AS raw_owner_member_id,
    oj.item_id,
    NULL AS mission_id,
    oj.dispatch_message_id AS raw_origin_message_id,
    oj.blocked_reason AS raw_blocked_reason,
    oj.started_at AS started_at,
    COALESCE(oj.finished_at, oj.updated_at) AS settled_at,
    oj.archived_at,
    oj.archived_reason,
    oj.created_at,
    oj.updated_at
  FROM orca_worker_jobs oj
  WHERE oj.item_id IS NULL
    AND EXISTS (SELECT 1 FROM projects p WHERE p.id = oj.project_id)
    AND NOT EXISTS (SELECT 1 FROM scheduling_tickets st WHERE st.id = oj.id)
    AND NOT EXISTS (
      SELECT 1 FROM work_item_links l WHERE l.kind = 'ticket' AND l.ref = oj.id
    )
    AND NOT EXISTS (
      SELECT 1 FROM work_items w_ex WHERE w_ex.id = 'wi-bf-' || oj.id
    )
),
resolved AS (
  SELECT
    rs.*,
    COALESCE(
      CASE
        WHEN rs.raw_owner_member_id IS NOT NULL
         AND EXISTS (SELECT 1 FROM members m WHERE m.id = rs.raw_owner_member_id)
        THEN rs.raw_owner_member_id
      END,
      (SELECT pm.member_id
       FROM project_members pm
       JOIN members m ON m.id = pm.member_id
       WHERE pm.project_id = rs.project_id AND pm.org_role = 'director' AND pm.enabled = 1
       ORDER BY pm.joined_at ASC, pm.id ASC
       LIMIT 1),
      (SELECT pm.member_id
       FROM project_members pm
       WHERE pm.project_id = rs.project_id
       ORDER BY pm.joined_at ASC, pm.id ASC
       LIMIT 1),
      (SELECT m.id FROM members m ORDER BY m.created_at ASC, m.id ASC LIMIT 1)
    ) AS resolved_owner_id,
    COALESCE(
      (SELECT om.author_member_id
       FROM org_messages om
       JOIN members m ON m.id = om.author_member_id
       WHERE om.project_id = rs.project_id
         AND m.kind = 'human'
         AND (om.id = rs.raw_origin_message_id OR om.source_dispatch_message_id = rs.raw_origin_message_id)
       LIMIT 1),
      (SELECT pm.member_id
       FROM project_members pm
       JOIN members m ON m.id = pm.member_id
       WHERE pm.project_id = rs.project_id AND m.kind = 'human'
       ORDER BY CASE WHEN pm.org_role = 'owner' THEN 0 ELSE 1 END, pm.joined_at ASC, pm.id ASC
       LIMIT 1),
      (SELECT m.id FROM members m WHERE m.kind = 'human' ORDER BY m.created_at ASC, m.id ASC LIMIT 1)
    ) AS resolved_requester_id,
    COALESCE(
      (SELECT om.id
       FROM org_messages om
       WHERE om.project_id = rs.project_id
         AND (om.id = rs.raw_origin_message_id OR om.source_dispatch_message_id = rs.raw_origin_message_id)
       LIMIT 1),
      rs.raw_origin_message_id
    ) AS resolved_origin_message_id,
    COALESCE(
      (SELECT om.thread_id
       FROM org_messages om
       WHERE om.project_id = rs.project_id
         AND (om.id = rs.raw_origin_message_id OR om.source_dispatch_message_id = rs.raw_origin_message_id)
       LIMIT 1),
      (SELECT sm.origin_thread_id
       FROM supervisor_missions sm
       WHERE sm.id = rs.mission_id AND sm.origin_thread_id IS NOT NULL
       LIMIT 1),
      (SELECT ot.id
       FROM org_threads ot
       WHERE ot.project_id = rs.project_id AND ot.kind = 'home'
       ORDER BY ot.created_at ASC, ot.id ASC
       LIMIT 1)
    ) AS resolved_origin_thread_id,
    CASE
      WHEN rs.mission_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM supervisor_missions sm WHERE sm.id = rs.mission_id)
      THEN rs.mission_id
      ELSE NULL
    END AS resolved_mission_id,
    COALESCE(
      (SELECT MAX(w0.number) FROM work_items w0 WHERE w0.project_id = rs.project_id),
      0
    ) + ROW_NUMBER() OVER (
      PARTITION BY rs.project_id
      ORDER BY rs.created_at ASC, rs.ticket_id ASC
    ) AS assigned_number
  FROM raw_sources rs
)
INSERT OR IGNORE INTO work_items (
  id, project_id, number, parent_item_id, mission_id, milestone_id,
  origin_thread_id, origin_message_id, legacy_task_id,
  title, description_md, done_means, item_type,
  status, lifecycle_stage, review_policy,
  review_submitted_at, review_submitted_by_member_id,
  priority, labels_json, phase_name,
  owner_member_id, assignee_member_id, claimed_at,
  requester_member_id, reviewer_member_id,
  actual_start_at, completed_at, is_milestone,
  progress_pct, progress_mode, blocked_reason,
  version, archived_at, archived_reason, created_at, updated_at
)
SELECT
  'wi-bf-' || r.ticket_id,
  r.project_id,
  r.assigned_number,
  NULL,
  r.resolved_mission_id,
  NULL,
  r.resolved_origin_thread_id,
  r.resolved_origin_message_id,
  NULL,
  r.title,
  r.description_md,
  '',
  CASE r.task_type
    WHEN 'qa_verify' THEN 'qa'
    WHEN 'design' THEN 'design'
    WHEN 'art_audio' THEN 'art'
    WHEN 'docs_ops' THEN 'ops'
    ELSE 'task'
  END,
  CASE
    WHEN r.raw_status IN ('merged', 'done') THEN 'done'
    WHEN r.raw_status = 'stopped' THEN 'canceled'
    WHEN r.raw_status IN ('failed', 'blocked') THEN 'blocked'
    WHEN r.raw_status IN ('waiting_human', 'needs_input') THEN 'needs_you'
    WHEN r.raw_status IN ('ready_to_merge', 'merging', 'merge_blocked', 'running', 'starting') THEN 'in_progress'
    ELSE 'planned'
  END,
  CASE
    WHEN r.raw_status IN ('merged', 'done', 'stopped') THEN 'completed'
    WHEN r.raw_status IN ('ready_to_merge', 'merging', 'merge_blocked') THEN 'reviewing'
    WHEN r.raw_status IN ('running', 'starting', 'failed', 'blocked', 'waiting_human', 'needs_input') THEN 'executing'
    ELSE 'backlog'
  END,
  'require_review',
  CASE
    WHEN r.raw_status IN ('ready_to_merge', 'merging', 'merge_blocked') THEN r.updated_at
    ELSE NULL
  END,
  CASE
    WHEN r.raw_status IN ('ready_to_merge', 'merging', 'merge_blocked') THEN r.resolved_owner_id
    ELSE NULL
  END,
  'p2',
  '[]',
  '',
  r.resolved_owner_id,
  NULL,
  NULL,
  r.resolved_requester_id,
  NULL,
  CASE
    WHEN r.raw_status IN ('merged', 'done', 'running', 'starting', 'ready_to_merge', 'merging', 'merge_blocked', 'failed', 'blocked', 'waiting_human', 'needs_input')
    THEN COALESCE(r.started_at, r.created_at)
    ELSE NULL
  END,
  CASE
    WHEN r.raw_status IN ('merged', 'done') THEN r.settled_at
    ELSE NULL
  END,
  0,
  CASE
    WHEN r.raw_status IN ('merged', 'done') THEN 100
    WHEN r.raw_status IN ('ready_to_merge', 'merging', 'merge_blocked') THEN 90
    WHEN r.raw_status IN ('waiting_human', 'needs_input') THEN 60
    WHEN r.raw_status IN ('running', 'starting') THEN 50
    ELSE 0
  END,
  'auto_tickets',
  CASE
    WHEN r.raw_status IN ('failed', 'blocked')
    THEN COALESCE(NULLIF(TRIM(r.raw_blocked_reason), ''), '历史工单执行失败或受阻')
    ELSE NULL
  END,
  1,
  r.archived_at,
  r.archived_reason,
  r.created_at,
  r.updated_at
FROM resolved r
WHERE r.resolved_owner_id IS NOT NULL;

-- 2c. Backfill scheduling_tickets.(item_id, initiator_member_id, session_purpose)
UPDATE scheduling_tickets
SET item_id = COALESCE(
      item_id,
      (SELECT l.item_id
       FROM work_item_links l
       JOIN work_items w ON w.id = l.item_id
       WHERE l.kind = 'ticket' AND l.ref = scheduling_tickets.id
       LIMIT 1),
      (SELECT w.id FROM work_items w WHERE w.id = 'wi-bf-' || scheduling_tickets.id LIMIT 1)
    )
WHERE item_id IS NULL;

UPDATE scheduling_tickets
SET initiator_member_id = COALESCE(
      initiator_member_id,
      CASE
        WHEN owner_member_id IS NOT NULL
         AND EXISTS (SELECT 1 FROM members m WHERE m.id = scheduling_tickets.owner_member_id)
        THEN owner_member_id
      END,
      (SELECT w.owner_member_id
       FROM work_items w
       WHERE w.id = scheduling_tickets.item_id
         AND EXISTS (SELECT 1 FROM members m WHERE m.id = w.owner_member_id)
       LIMIT 1)
    )
WHERE initiator_member_id IS NULL;

UPDATE scheduling_tickets
SET session_purpose = CASE
      WHEN task_type = 'qa_verify' THEN 'verify_qa'
      WHEN role_label LIKE '%盲审%' OR role_label LIKE '%审阅%' OR LOWER(role_label) LIKE '%review%' THEN 'review'
      WHEN role_label LIKE '%探索%' OR role_label LIKE '%调研%' THEN 'explore'
      ELSE 'implement'
    END
WHERE session_purpose = 'implement'
  AND (
    task_type = 'qa_verify'
    OR role_label LIKE '%盲审%'
    OR role_label LIKE '%审阅%'
    OR LOWER(role_label) LIKE '%review%'
    OR role_label LIKE '%探索%'
    OR role_label LIKE '%调研%'
  );

-- 2d. Backfill orca_worker_jobs.(item_id, initiator_member_id, session_purpose)
UPDATE orca_worker_jobs
SET item_id = COALESCE(
      item_id,
      (SELECT st.item_id FROM scheduling_tickets st WHERE st.id = orca_worker_jobs.id LIMIT 1),
      (SELECT l.item_id
       FROM work_item_links l
       JOIN work_items w ON w.id = l.item_id
       WHERE l.kind = 'ticket' AND l.ref = orca_worker_jobs.id
       LIMIT 1),
      (SELECT w.id FROM work_items w WHERE w.id = 'wi-bf-' || orca_worker_jobs.id LIMIT 1)
    )
WHERE item_id IS NULL;

UPDATE orca_worker_jobs
SET initiator_member_id = COALESCE(
      initiator_member_id,
      (SELECT st.initiator_member_id FROM scheduling_tickets st WHERE st.id = orca_worker_jobs.id LIMIT 1),
      CASE
        WHEN owner_member_id IS NOT NULL
         AND EXISTS (SELECT 1 FROM members m WHERE m.id = orca_worker_jobs.owner_member_id)
        THEN owner_member_id
      END,
      (SELECT w.owner_member_id
       FROM work_items w
       WHERE w.id = orca_worker_jobs.item_id
         AND EXISTS (SELECT 1 FROM members m WHERE m.id = w.owner_member_id)
       LIMIT 1)
    )
WHERE initiator_member_id IS NULL;

UPDATE orca_worker_jobs
SET session_purpose = COALESCE(
      (SELECT st.session_purpose FROM scheduling_tickets st WHERE st.id = orca_worker_jobs.id LIMIT 1),
      CASE
        WHEN task_type = 'qa_verify' THEN 'verify_qa'
        WHEN role_label LIKE '%盲审%' OR role_label LIKE '%审阅%' OR LOWER(role_label) LIKE '%review%' THEN 'review'
        WHEN role_label LIKE '%探索%' OR role_label LIKE '%调研%' THEN 'explore'
        ELSE 'implement'
      END
    )
WHERE session_purpose = 'implement';

-- 2e. Backfill work_item_links (ticket / explore_plan / thread)
INSERT OR IGNORE INTO work_item_links (id, item_id, kind, ref, meta_json, created_at)
SELECT
  'wil-tkt-' || st.id,
  st.item_id,
  'ticket',
  st.id,
  '{"source":"migration_056_backfill"}',
  st.created_at
FROM scheduling_tickets st
WHERE st.item_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM work_items w WHERE w.id = st.item_id);

INSERT OR IGNORE INTO work_item_links (id, item_id, kind, ref, meta_json, created_at)
SELECT
  'wil-tkt-' || oj.id,
  oj.item_id,
  'ticket',
  oj.id,
  '{"source":"migration_056_legacy_job_backfill"}',
  oj.created_at
FROM orca_worker_jobs oj
WHERE oj.item_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM scheduling_tickets st WHERE st.id = oj.id)
  AND EXISTS (SELECT 1 FROM work_items w WHERE w.id = oj.item_id);

INSERT OR IGNORE INTO work_item_links (id, item_id, kind, ref, meta_json, created_at)
SELECT
  'wil-plan-' || st.id,
  st.item_id,
  'explore_plan',
  st.explore_plan_id,
  '{"source":"migration_056_backfill"}',
  st.created_at
FROM scheduling_tickets st
WHERE st.item_id IS NOT NULL
  AND st.explore_plan_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM work_items w WHERE w.id = st.item_id);

INSERT OR IGNORE INTO work_item_links (id, item_id, kind, ref, meta_json, created_at)
SELECT
  'wil-thr-' || w.id,
  w.id,
  'thread',
  w.origin_thread_id,
  '{"source":"migration_056_backfill"}',
  w.created_at
FROM work_items w
WHERE w.origin_thread_id IS NOT NULL;

-- 2f. Backfill task_reports.(source_session_id, initiator_member_id, work_item_id) + task_report links
UPDATE task_reports
SET source_session_id = COALESCE(source_session_id, task_id),
    initiator_member_id = COALESCE(
      initiator_member_id,
      (SELECT st.initiator_member_id
       FROM scheduling_tickets st
       WHERE st.id = task_reports.task_id
         AND st.initiator_member_id IS NOT NULL
         AND EXISTS (SELECT 1 FROM members m WHERE m.id = st.initiator_member_id)
       LIMIT 1),
      (SELECT oj.initiator_member_id
       FROM orca_worker_jobs oj
       WHERE oj.id = task_reports.task_id
         AND oj.initiator_member_id IS NOT NULL
         AND EXISTS (SELECT 1 FROM members m WHERE m.id = oj.initiator_member_id)
       LIMIT 1)
    ),
    work_item_id = COALESCE(
      work_item_id,
      (SELECT st.item_id
       FROM scheduling_tickets st
       WHERE st.id = task_reports.task_id
         AND st.item_id IS NOT NULL
         AND EXISTS (SELECT 1 FROM work_items w WHERE w.id = st.item_id)
       LIMIT 1),
      (SELECT oj.item_id
       FROM orca_worker_jobs oj
       WHERE oj.id = task_reports.task_id
         AND oj.item_id IS NOT NULL
         AND EXISTS (SELECT 1 FROM work_items w WHERE w.id = oj.item_id)
       LIMIT 1),
      (SELECT l.item_id
       FROM work_item_links l
       JOIN work_items w ON w.id = l.item_id
       WHERE l.kind IN ('task_report', 'ticket') AND l.ref = task_reports.task_id
       LIMIT 1)
    )
WHERE source_session_id IS NULL
   OR initiator_member_id IS NULL
   OR work_item_id IS NULL;

INSERT OR IGNORE INTO work_item_links (id, item_id, kind, ref, meta_json, created_at)
SELECT
  'wil-rep-' || tr.task_id,
  tr.work_item_id,
  'task_report',
  tr.task_id,
  '{"source":"migration_056_backfill"}',
  tr.created_at
FROM task_reports tr
WHERE tr.work_item_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM work_items w WHERE w.id = tr.work_item_id);

-- 2g. Backfill initial 'created' audit events for migration-backfilled WorkItems
INSERT OR IGNORE INTO work_item_events (
  id, item_id, actor_member_id, actor_user_id, kind, body_md, payload_json, created_at
)
SELECT
  'wie-bf-' || w.id,
  w.id,
  w.owner_member_id,
  NULL,
  'created',
  w.title,
  '{"source":"migration_056_backfill"}',
  w.created_at
FROM work_items w
WHERE w.id LIKE 'wi-bf-%';
