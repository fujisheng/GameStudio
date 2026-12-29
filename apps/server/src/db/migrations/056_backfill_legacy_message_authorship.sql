-- Migration 056: Idempotently backfill missing authorship on legacy user dispatch_messages,
-- backfilled org_messages, and director-emitted structured card org_messages.
-- Note: Migration prefixes 054 (Item 100) and 055 (Item 101) are reserved by parallel branches.
-- 100% additive/idempotent UPDATEs; zero DROP TABLE/COLUMN; no timestamp rewrites.

-- 1. Backfill dispatch_messages (role='user') missing author_member_id / author_user_id.
--    Prefer project's enabled active human owner; fallback to earliest enabled active human
--    member in project; finally fallback to earliest active human member studio-wide.
UPDATE dispatch_messages
SET
  author_member_id = COALESCE(
    author_member_id,
    (
      SELECT pm.member_id
      FROM project_members pm
      INNER JOIN members m ON m.id = pm.member_id
      WHERE pm.project_id = dispatch_messages.project_id
        AND pm.enabled = 1
        AND m.kind = 'human'
        AND m.is_active = 1
      ORDER BY CASE pm.org_role WHEN 'owner' THEN 0 ELSE 1 END, pm.joined_at ASC
      LIMIT 1
    ),
    (
      SELECT m.id
      FROM members m
      WHERE m.kind = 'human'
        AND m.is_active = 1
      ORDER BY m.created_at ASC, m.rowid ASC
      LIMIT 1
    )
  ),
  author_user_id = COALESCE(
    author_user_id,
    (
      SELECT m.user_id
      FROM members m
      WHERE m.id = dispatch_messages.author_member_id
        AND m.user_id IS NOT NULL
      LIMIT 1
    ),
    (
      SELECT m.user_id
      FROM project_members pm
      INNER JOIN members m ON m.id = pm.member_id
      WHERE pm.project_id = dispatch_messages.project_id
        AND pm.enabled = 1
        AND m.kind = 'human'
        AND m.is_active = 1
        AND m.user_id IS NOT NULL
      ORDER BY CASE pm.org_role WHEN 'owner' THEN 0 ELSE 1 END, pm.joined_at ASC
      LIMIT 1
    ),
    (
      SELECT m.user_id
      FROM members m
      WHERE m.kind = 'human'
        AND m.is_active = 1
        AND m.user_id IS NOT NULL
      ORDER BY m.created_at ASC, m.rowid ASC
      LIMIT 1
    )
  )
WHERE role = 'user'
  AND (author_member_id IS NULL OR author_user_id IS NULL);

-- 2. Backfill org_messages whose source dispatch_message (or payload.legacyRole) is 'user'.
UPDATE org_messages
SET
  author_member_id = COALESCE(
    author_member_id,
    (
      SELECT dm.author_member_id
      FROM dispatch_messages dm
      WHERE dm.id = org_messages.source_dispatch_message_id
        AND dm.author_member_id IS NOT NULL
      LIMIT 1
    ),
    (
      SELECT pm.member_id
      FROM project_members pm
      INNER JOIN members m ON m.id = pm.member_id
      WHERE pm.project_id = org_messages.project_id
        AND pm.enabled = 1
        AND m.kind = 'human'
        AND m.is_active = 1
      ORDER BY CASE pm.org_role WHEN 'owner' THEN 0 ELSE 1 END, pm.joined_at ASC
      LIMIT 1
    ),
    (
      SELECT m.id
      FROM members m
      WHERE m.kind = 'human'
        AND m.is_active = 1
      ORDER BY m.created_at ASC, m.rowid ASC
      LIMIT 1
    )
  ),
  author_user_id = COALESCE(
    author_user_id,
    (
      SELECT dm.author_user_id
      FROM dispatch_messages dm
      WHERE dm.id = org_messages.source_dispatch_message_id
        AND dm.author_user_id IS NOT NULL
      LIMIT 1
    ),
    (
      SELECT m.user_id
      FROM members m
      WHERE m.id = org_messages.author_member_id
        AND m.user_id IS NOT NULL
      LIMIT 1
    ),
    (
      SELECT m.user_id
      FROM project_members pm
      INNER JOIN members m ON m.id = pm.member_id
      WHERE pm.project_id = org_messages.project_id
        AND pm.enabled = 1
        AND m.kind = 'human'
        AND m.is_active = 1
        AND m.user_id IS NOT NULL
      ORDER BY CASE pm.org_role WHEN 'owner' THEN 0 ELSE 1 END, pm.joined_at ASC
      LIMIT 1
    ),
    (
      SELECT m.user_id
      FROM members m
      WHERE m.kind = 'human'
        AND m.is_active = 1
        AND m.user_id IS NOT NULL
      ORDER BY m.created_at ASC, m.rowid ASC
      LIMIT 1
    )
  )
WHERE (author_member_id IS NULL OR author_user_id IS NULL)
  AND (
    json_extract(payload_json, '$.legacyRole') = 'user'
    OR EXISTS (
      SELECT 1
      FROM dispatch_messages dm
      WHERE dm.id = org_messages.source_dispatch_message_id
        AND dm.role = 'user'
    )
  );

-- 3. Backfill org_messages for dispatcher-emitted structured cards missing author_member_id.
--    Leave system messages (msg_type='system' / legacyRole='system') untouched (NULL).
UPDATE org_messages
SET author_member_id = COALESCE(
  (
    SELECT ot.owner_member_id
    FROM org_threads ot
    INNER JOIN members m ON m.id = ot.owner_member_id
    WHERE ot.id = org_messages.thread_id
      AND ot.owner_member_id IS NOT NULL
      AND m.kind IN ('bot', 'agent')
    LIMIT 1
  ),
  (
    SELECT pm.member_id
    FROM project_members pm
    INNER JOIN members m ON m.id = pm.member_id
    WHERE pm.project_id = org_messages.project_id
      AND pm.enabled = 1
      AND pm.org_role = 'director'
      AND m.kind IN ('bot', 'agent')
      AND m.is_active = 1
    LIMIT 1
  )
)
WHERE author_member_id IS NULL
  AND (
    json_extract(payload_json, '$.legacyRole') = 'dispatcher'
    OR json_extract(payload_json, '$.cardKind') IN (
      'progress_capsule', 'outcome_card', 'decision_card', 'explore_plan_card', 'mission_summary'
    )
    OR EXISTS (
      SELECT 1
      FROM dispatch_messages dm
      WHERE dm.id = org_messages.source_dispatch_message_id
        AND dm.role = 'dispatcher'
    )
  );
