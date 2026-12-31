import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, runMigrations } from "../src/db/database.js";

const MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src/db/migrations",
);

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

const BACKFILL_MARKER =
  "-- ==================== 2. Idempotent Historical Backfill ====================";

describe("Migration 056: unified session x work_item x task_report lineage & historical backfill", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
  });

  function makeTmp(prefix: string): string {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const dir = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
  }

  function tableCols(db: ReturnType<typeof openDatabase>, table: string): string[] {
    return (db.pragma(`table_info(${table})`) as Array<{ name: string }>).map(
      (c) => c.name,
    );
  }

  it("applies 001..056 cleanly and idempotently on a fresh DB with expected columns, indexes, and CHECK constraints", () => {
    const dataDir = makeTmp("gs-mig-056-fresh-");
    const db = openDatabase(dataDir);
    cleanups.push(() => db.close());

    runMigrations(db);
    runMigrations(db);

    expect(db.pragma("foreign_key_check")).toEqual([]);
    const migCount = (
      db.prepare("SELECT COUNT(*) AS cnt FROM schema_migrations").get() as {
        cnt: number;
      }
    ).cnt;
    expect(migCount).toBeGreaterThanOrEqual(56);

    expect(tableCols(db, "scheduling_tickets")).toEqual(
      expect.arrayContaining(["initiator_member_id", "session_purpose"]),
    );
    expect(tableCols(db, "orca_worker_jobs")).toEqual(
      expect.arrayContaining(["initiator_member_id", "session_purpose"]),
    );
    expect(tableCols(db, "task_reports")).toEqual(
      expect.arrayContaining(["source_session_id", "initiator_member_id", "work_item_id"]),
    );
    expect(tableCols(db, "work_items")).toEqual(
      expect.arrayContaining([
        "origin_thread_id",
        "review_policy",
        "review_submitted_at",
        "review_submitted_by_member_id",
        "requester_member_id",
        "lifecycle_stage",
      ]),
    );

    const indexes = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
        .all() as Array<{ name: string }>
    ).map((r) => r.name);
    for (const idx of [
      "idx_scheduling_tickets_initiator",
      "idx_scheduling_tickets_purpose",
      "idx_orca_worker_jobs_initiator",
      "idx_task_reports_work_item",
      "idx_task_reports_source_session",
      "idx_task_reports_initiator",
      "idx_work_items_origin_thread",
      "idx_work_items_requester",
      "idx_work_items_lifecycle_stage",
    ]) {
      expect(indexes, idx).toContain(idx);
    }

    const now = Date.now();
    db.prepare(
      `INSERT INTO projects (id, slug, name, engine_type, created_at, updated_at)
       VALUES ('p-chk', 'p-chk', 'Check', 'web', ?, ?)`,
    ).run(now, now);
    db.prepare(
      `INSERT INTO members (id, kind, slug, display_name, is_active, created_at, updated_at)
       VALUES ('m-chk', 'bot', 'bot-chk', 'Bot', 1, ?, ?)`,
    ).run(now, now);

    // Invalid session_purpose rejected on scheduling_tickets & orca_worker_jobs
    expect(() =>
      db
        .prepare(
          `INSERT INTO scheduling_tickets (
             id, project_id, title, mandate, status, workspace_mode, session_purpose, created_at, updated_at
           ) VALUES ('tkt-bad', 'p-chk', 'Bad', 'Mandate', 'queued', 'isolated_worktree', 'bogus', ?, ?)`,
        )
        .run(now, now),
    ).toThrow(/CHECK/i);

    expect(() =>
      db
        .prepare(
          `INSERT INTO orca_worker_jobs (
             id, project_id, task_title, status, session_purpose, created_at, updated_at
           ) VALUES ('oj-bad', 'p-chk', 'Bad', 'queued', 'bogus', ?, ?)`,
        )
        .run(now, now),
    ).toThrow(/CHECK/i);

    // Invalid review_policy rejected on work_items
    expect(() =>
      db
        .prepare(
          `INSERT INTO work_items (
             id, project_id, number, title, owner_member_id, review_policy, created_at, updated_at
           ) VALUES ('wi-bad', 'p-chk', 1, 'Bad', 'm-chk', 'skip_everything', ?, ?)`,
        )
        .run(now, now),
    ).toThrow(/CHECK/i);
  });

  it("upgrades 001..055 DB with full historical backfill across tickets, orphan jobs, and task reports idempotently", () => {
    const preDir = makeTmp("gs-mig-055-only-");
    const allSqlFiles = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    const preFiles = allSqlFiles.filter((f) => Number(f.slice(0, 3)) <= 55);
    expect(preFiles).toHaveLength(55);
    for (const file of preFiles) {
      fs.copyFileSync(path.join(MIGRATIONS_DIR, file), path.join(preDir, file));
    }

    const dataDir = makeTmp("gs-mig-056-upgrade-");
    const db = openDatabase(dataDir);
    cleanups.push(() => db.close());

    runMigrations(db, { migrationDirs: [preDir] });

    const now = 1_765_000_000_000;
    db.prepare(
      `INSERT INTO projects (id, slug, name, engine_type, created_at, updated_at)
       VALUES ('p-a', 'proj-a', 'Project A', 'web', ?, ?),
              ('p-b', 'proj-b', 'Project B', 'unity', ?, ?)`,
    ).run(now, now, now, now);

    db.prepare(
      `INSERT INTO users (id, username, display_name, role, password_hash, is_active, created_at)
       VALUES ('u-owner', 'owner', 'Owner', 'admin', 'hash', 1, ?)`,
    ).run(now);

    db.prepare(
      `INSERT INTO members (id, kind, slug, display_name, user_id, is_active, created_at, updated_at)
       VALUES ('m-human', 'human', 'u-owner', '制作人', 'u-owner', 1, ?, ?),
              ('m-dir-a', 'bot', 'dir-a', 'A 总管', NULL, 1, ?, ?),
              ('m-spec-a', 'bot', 'spec-a', 'A 专员', NULL, 1, ?, ?),
              ('m-dir-b', 'bot', 'dir-b', 'B 总管', NULL, 1, ?, ?)`,
    ).run(now, now, now, now, now, now, now, now);

    db.prepare(
      `INSERT INTO project_members (id, project_id, member_id, enabled, org_role, joined_at)
       VALUES ('pm-a-h', 'p-a', 'm-human', 1, 'owner', ?),
              ('pm-a-d', 'p-a', 'm-dir-a', 1, 'director', ?),
              ('pm-a-s', 'p-a', 'm-spec-a', 1, 'member', ?),
              ('pm-b-h', 'p-b', 'm-human', 1, 'owner', ?),
              ('pm-b-d', 'p-b', 'm-dir-b', 1, 'director', ?)`,
    ).run(now, now, now, now, now);

    db.prepare(
      `INSERT INTO org_threads (id, project_id, kind, title, owner_member_id, participants_json, created_at, updated_at)
       VALUES ('th-home-a', 'p-a', 'home', 'A 主管线程', 'm-dir-a', '["m-dir-a"]', ?, ?),
              ('th-home-b', 'p-b', 'home', 'B 主管线程', 'm-dir-b', '["m-dir-b"]', ?, ?)`,
    ).run(now, now, now, now);

    db.prepare(
      `INSERT INTO org_messages (id, project_id, thread_id, msg_type, author_member_id, author_user_id, body_md, payload_json, source_dispatch_message_id, created_at)
       VALUES ('om-1', 'p-a', 'th-home-a', 'chat', 'm-human', 'u-owner', '需求原话', '{}', 'dm-orig-1', ?)`,
    ).run(now + 1);

    db.prepare(
      `INSERT INTO explore_plans (id, project_id, status, lane, title, summary, plan_json, expanded_ticket_ids_json, created_at, updated_at)
       VALUES ('ep-a-1', 'p-a', 'expanded', 'L3_tech_explore', '探索方案', '摘要', '{}', '["tkt-review"]', ?, ?)`,
    ).run(now + 2, now + 2);

    // Pre-existing WorkItem with NULL lifecycle_stage & NULL requester_member_id
    db.prepare(
      `INSERT INTO work_items (id, project_id, number, title, status, lifecycle_stage, owner_member_id, requester_member_id, created_at, updated_at)
       VALUES ('wi-existing', 'p-a', 1, '已有任务', 'in_progress', NULL, 'm-dir-a', NULL, ?, ?)`,
    ).run(now, now);

    // Seed unlinked scheduling_tickets covering merged / stopped / failed / running / ready_to_merge + already-linked ticket
    const insertTicket = db.prepare(
      `INSERT INTO scheduling_tickets (
         id, project_id, title, mandate, role_label, task_type, status, workspace_mode,
         owner_member_id, item_id, explore_plan_id, origin_message_id, retained_reason,
         archived_at, archived_reason, created_at, updated_at, ended_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'isolated_worktree', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    insertTicket.run("tkt-linked", "p-a", "已关联工单", "m", "开发", "coding", "running", "m-dir-a", "wi-existing", null, null, null, null, null, now + 5, now + 5, null);
    insertTicket.run("tkt-merged", "p-a", "已合入 QA 工单", "m", "QA", "qa_verify", "merged", "m-dir-a", null, null, "dm-orig-1", null, null, null, now + 10, now + 20, now + 20);
    insertTicket.run("tkt-stopped", "p-a", "已停止盲审", "m", "独立盲审", "coding", "stopped", "m-spec-a", null, null, null, null, now + 30, "manual stop", now + 15, now + 30, now + 30);
    insertTicket.run("tkt-failed", "p-a", "失败调研", "m", "架构调研", "coding", "failed", "m-dir-a", null, null, null, "build error", null, null, now + 16, now + 25, now + 25);
    insertTicket.run("tkt-running", "p-a", "运行中开发", "m", "开发", "coding", "running", "m-dir-a", null, null, null, null, null, null, now + 17, now + 26, null);
    insertTicket.run("tkt-review", "p-a", "待合入工单", "m", "开发", "coding", "ready_to_merge", "m-dir-a", null, "ep-a-1", null, null, null, null, now + 18, now + 27, null);

    // Matching jobs + 2 orphan legacy jobs (project B)
    const insertJob = db.prepare(
      `INSERT INTO orca_worker_jobs (
         id, project_id, task_title, role_label, task_type, status, owner_member_id, item_id,
         spec_md, archived_at, archived_reason, created_at, updated_at, started_at, finished_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    insertJob.run("tkt-merged", "p-a", "已合入 QA 工单", "QA", "qa_verify", "done", "m-dir-a", null, "spec", null, null, now + 10, now + 20, now + 11, now + 20);
    insertJob.run("tkt-stopped", "p-a", "已停止盲审", "独立盲审", "coding", "stopped", "m-spec-a", null, "spec", now + 30, "manual stop", now + 15, now + 30, now + 15, now + 30);
    insertJob.run("oj-orphan-done", "p-b", "遗留完成任务", "开发", "coding", "done", "m-dir-b", null, "legacy spec", null, null, now + 40, now + 50, now + 41, now + 50);
    insertJob.run("oj-orphan-stopped", "p-b", "遗留归档停止", "开发", "coding", "stopped", null, null, "legacy archived", now + 60, "archived legacy", now + 42, now + 60, now + 42, now + 60);

    // Reports for ticket-backed and orphan-job-backed tasks
    const insertReport = db.prepare(
      `INSERT INTO task_reports (task_id, project_id, title, role_label, source, executive_summary, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'structured', 'summary', ?, ?)`,
    );
    insertReport.run("tkt-merged", "p-a", "QA 报告", "QA", now + 20, now + 20);
    insertReport.run("oj-orphan-done", "p-b", "遗留完成报告", "开发", now + 50, now + 50);

    // Apply migration 056
    runMigrations(db, { migrationDirs: [MIGRATIONS_DIR] });
    expect(db.pragma("foreign_key_check")).toEqual([]);

    // Pre-existing work item backfilled
    const existingWi = db
      .prepare("SELECT lifecycle_stage, requester_member_id FROM work_items WHERE id = 'wi-existing'")
      .get() as { lifecycle_stage: string | null; requester_member_id: string | null };
    expect(existingWi).toEqual({
      lifecycle_stage: "executing",
      requester_member_id: "m-human",
    });

    // Sequential per-project numbers & exact status/stage mapping
    const projAWi = db
      .prepare(
        `SELECT id, number, status, lifecycle_stage, progress_pct, requester_member_id,
                origin_thread_id, origin_message_id, archived_at, archived_reason,
                review_submitted_at, review_submitted_by_member_id, blocked_reason
         FROM work_items WHERE project_id = 'p-a' ORDER BY number ASC`,
      )
      .all() as Array<Record<string, unknown>>;
    expect(projAWi.map((w) => w.number)).toEqual([1, 2, 3, 4, 5, 6]);

    const byId = new Map(projAWi.map((w) => [String(w.id), w]));
    expect(byId.get("wi-bf-tkt-merged")).toMatchObject({
      status: "done",
      lifecycle_stage: "completed",
      progress_pct: 100,
      requester_member_id: "m-human",
      origin_thread_id: "th-home-a",
      origin_message_id: "om-1",
    });
    expect(byId.get("wi-bf-tkt-stopped")).toMatchObject({
      status: "canceled",
      lifecycle_stage: "completed",
      archived_at: now + 30,
      archived_reason: "manual stop",
      origin_thread_id: "th-home-a",
    });
    expect(byId.get("wi-bf-tkt-failed")).toMatchObject({
      status: "blocked",
      lifecycle_stage: "executing",
      blocked_reason: "build error",
    });
    expect(byId.get("wi-bf-tkt-running")).toMatchObject({
      status: "in_progress",
      lifecycle_stage: "executing",
      progress_pct: 50,
    });
    expect(byId.get("wi-bf-tkt-review")).toMatchObject({
      status: "in_progress",
      lifecycle_stage: "reviewing",
      progress_pct: 90,
      review_submitted_at: now + 27,
      review_submitted_by_member_id: "m-dir-a",
    });

    // Orphan legacy jobs in project B
    const projBWi = db
      .prepare(
        `SELECT id, number, status, lifecycle_stage, progress_pct, owner_member_id,
                requester_member_id, origin_thread_id, archived_at, archived_reason
         FROM work_items WHERE project_id = 'p-b' ORDER BY number ASC`,
      )
      .all() as Array<Record<string, unknown>>;
    expect(projBWi.map((w) => w.number)).toEqual([1, 2]);
    expect(projBWi[0]).toMatchObject({
      id: "wi-bf-oj-orphan-done",
      status: "done",
      lifecycle_stage: "completed",
      progress_pct: 100,
      owner_member_id: "m-dir-b",
      requester_member_id: "m-human",
      origin_thread_id: "th-home-b",
    });
    expect(projBWi[1]).toMatchObject({
      id: "wi-bf-oj-orphan-stopped",
      status: "canceled",
      lifecycle_stage: "completed",
      owner_member_id: "m-dir-b",
      archived_at: now + 60,
      archived_reason: "archived legacy",
    });

    // 100% coverage on scheduling_tickets, orca_worker_jobs, and task_reports
    const ticketNulls = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM scheduling_tickets
         WHERE item_id IS NULL OR initiator_member_id IS NULL`,
      )
      .get() as { cnt: number };
    expect(ticketNulls.cnt).toBe(0);

    const jobNulls = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM orca_worker_jobs
         WHERE item_id IS NULL OR initiator_member_id IS NULL`,
      )
      .get() as { cnt: number };
    expect(jobNulls.cnt).toBe(0);

    const reportNulls = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM task_reports
         WHERE source_session_id IS NULL OR initiator_member_id IS NULL OR work_item_id IS NULL`,
      )
      .get() as { cnt: number };
    expect(reportNulls.cnt).toBe(0);

    const purposes = Object.fromEntries(
      (
        db
          .prepare("SELECT id, session_purpose FROM scheduling_tickets")
          .all() as Array<{ id: string; session_purpose: string }>
      ).map((r) => [r.id, r.session_purpose]),
    );
    expect(purposes).toMatchObject({
      "tkt-merged": "verify_qa",
      "tkt-stopped": "review",
      "tkt-failed": "explore",
      "tkt-running": "implement",
      "tkt-review": "implement",
    });

    // Links & created events
    const linksCount = (
      db.prepare("SELECT COUNT(*) AS cnt FROM work_item_links").get() as { cnt: number }
    ).cnt;
    const eventsCount = (
      db.prepare("SELECT COUNT(*) AS cnt FROM work_item_events").get() as { cnt: number }
    ).cnt;
    const wiCount = (
      db.prepare("SELECT COUNT(*) AS cnt FROM work_items").get() as { cnt: number }
    ).cnt;
    expect(
      db
        .prepare("SELECT 1 FROM work_item_links WHERE kind = 'explore_plan' AND ref = 'ep-a-1'")
        .get(),
    ).toBeTruthy();
    expect(
      db
        .prepare("SELECT 1 FROM work_item_links WHERE kind = 'task_report' AND ref = 'oj-orphan-done'")
        .get(),
    ).toBeTruthy();
    expect(eventsCount).toBe(7);

    // Re-run section 2 (backfill SQL) directly and verify strict idempotency
    const fullSql = fs.readFileSync(
      path.join(MIGRATIONS_DIR, "056_unified_session_work_item_lineage.sql"),
      "utf8",
    );
    const markerIdx = fullSql.indexOf(BACKFILL_MARKER);
    expect(markerIdx).toBeGreaterThan(0);
    const backfillSql = fullSql.slice(markerIdx);
    db.exec(backfillSql);

    expect(db.pragma("foreign_key_check")).toEqual([]);
    expect(
      (db.prepare("SELECT COUNT(*) AS cnt FROM work_items").get() as { cnt: number }).cnt,
    ).toBe(wiCount);
    expect(
      (db.prepare("SELECT COUNT(*) AS cnt FROM work_item_links").get() as { cnt: number }).cnt,
    ).toBe(linksCount);
    expect(
      (db.prepare("SELECT COUNT(*) AS cnt FROM work_item_events").get() as { cnt: number }).cnt,
    ).toBe(eventsCount);
  });
});
