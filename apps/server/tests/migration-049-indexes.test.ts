import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src/db/migrations",
);

async function replayAllMigrationsInMemory() {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
    const disableFk = /^--\s*gamestudio:foreign_keys=off\b/im.test(sql);
    if (disableFk) db.exec("PRAGMA foreign_keys = OFF;");
    db.exec(sql);
    if (disableFk) db.exec("PRAGMA foreign_keys = ON;");
  }
  return { db, files };
}

describe("Migration 049: 15 perf indexes, member_project_runtime_state & studio topic uniqueness", () => {
  it("replays 001..049 cleanly in node:sqlite with zero FK violations and idempotent 049 re-run", async () => {
    const { db, files } = await replayAllMigrationsInMemory();
    try {
      expect(files.length).toBeGreaterThanOrEqual(56);
      expect(files[0]).toBe("001_initial.sql");
      expect(files).toContain("049_perf_indexes_and_scope_prep.sql");
      expect(files).toContain("053_scheduling_workspace_telemetry_v2.sql");
      expect(files).toContain("054_inbox_read_state.sql");
      expect(files).toContain("055_backfill_legacy_message_authorship.sql");
      expect(files).toContain("056_unified_session_work_item_lineage.sql");

      const mig049Sql = fs.readFileSync(
        path.join(MIGRATIONS_DIR, "049_perf_indexes_and_scope_prep.sql"),
        "utf8",
      );
      db.exec(mig049Sql);

      const fkCheck = db.prepare("PRAGMA foreign_key_check").all();
      expect(fkCheck).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("eliminates all 15 full-table SCAN queries via EXPLAIN QUERY PLAN", async () => {
    const { db } = await replayAllMigrationsInMemory();
    try {
      const cases: Array<{ label: string; sql: string; indexName: string }> = [
        {
          label: "1. scheduling_effects(effect_key)",
          sql: "SELECT * FROM scheduling_effects WHERE effect_key = ?",
          indexName: "idx_scheduling_effects_effect_key",
        },
        {
          label: "2. work_item_checklists(item_id, sort_order)",
          sql: "SELECT * FROM work_item_checklists WHERE item_id = ? ORDER BY sort_order ASC",
          indexName: "idx_work_item_checklists_item_sort",
        },
        {
          label: "3. work_items(parent_item_id, archived_at)",
          sql: "SELECT * FROM work_items WHERE parent_item_id = ? AND archived_at IS NULL",
          indexName: "idx_work_items_parent_archived",
        },
        {
          label: "4. project_members(member_id)",
          sql: "SELECT * FROM project_members WHERE member_id = ?",
          indexName: "idx_project_members_member_id",
        },
        {
          label: "5. scheduling_tickets(status, archived_at)",
          sql: "SELECT * FROM scheduling_tickets WHERE status = ? AND archived_at IS NULL",
          indexName: "idx_scheduling_tickets_status_archived",
        },
        {
          label: "6. scheduling_tickets(explore_plan_id) partial",
          sql: "SELECT * FROM scheduling_tickets WHERE explore_plan_id = ?",
          indexName: "idx_scheduling_tickets_explore_plan",
        },
        {
          label: "7. gates(task_id, status)",
          sql: "SELECT * FROM gates WHERE task_id = ? AND status = ?",
          indexName: "idx_gates_task_status",
        },
        {
          label: "8. blockers(task_id, status)",
          sql: "SELECT * FROM blockers WHERE task_id = ? AND status = ?",
          indexName: "idx_blockers_task_status",
        },
        {
          label: "9. worker_stream_entries(project_id, created_at)",
          sql: "SELECT * FROM worker_stream_entries WHERE project_id = ?",
          indexName: "idx_worker_stream_project_created",
        },
        {
          label: "10. task_runs(project_id, run_kind, status)",
          sql: "SELECT * FROM task_runs WHERE project_id = ? AND run_kind = ? AND status = ?",
          indexName: "idx_task_runs_project_kind_status",
        },
        {
          label: "11. dispatch_messages(kind, status)",
          sql: "SELECT * FROM dispatch_messages WHERE kind = ? AND status = ?",
          indexName: "idx_dispatch_messages_kind_status",
        },
        {
          label: "12. org_external_channel_bindings(enabled, direction)",
          sql: "SELECT * FROM org_external_channel_bindings WHERE enabled = 1 AND direction = ?",
          indexName: "idx_org_ext_channels_enabled_direction",
        },
        {
          label: "13. project_dispatch_threads(orca_repo_path)",
          sql: "SELECT * FROM project_dispatch_threads WHERE orca_repo_path = ?",
          indexName: "idx_project_dispatch_threads_orca_path",
        },
        {
          label: "14. task_dependencies(project_id)",
          sql: "SELECT * FROM task_dependencies WHERE project_id = ?",
          indexName: "idx_task_dependencies_project_id",
        },
        {
          label: "15. artifacts(project_id, created_at)",
          sql: "SELECT * FROM artifacts WHERE project_id = ?",
          indexName: "idx_artifacts_project_created",
        },
      ];

      for (const item of cases) {
        const planRows = db
          .prepare(`EXPLAIN QUERY PLAN ${item.sql}`)
          .all() as Array<{ detail: string }>;
        const detail = planRows.map((r) => r.detail).join(" | ");
        expect(detail, `${item.label} should use SEARCH`).toContain("SEARCH");
        expect(detail, `${item.label} should use ${item.indexName}`).toContain(
          `USING INDEX ${item.indexName}`,
        );
        expect(detail, `${item.label} must not SCAN`).not.toContain("SCAN ");
      }
    } finally {
      db.close();
    }
  });

  it("creates member_project_runtime_state with per-project isolation and enforces studio-level topic uniqueness", async () => {
    const { db } = await replayAllMigrationsInMemory();
    try {
      const cols = (
        db.prepare("PRAGMA table_info(member_project_runtime_state)").all() as Array<{
          name: string;
        }>
      ).map((c) => c.name);
      expect(cols).toEqual([
        "project_id",
        "member_id",
        "is_paused",
        "paused_reason",
        "consecutive_empty_turns",
        "last_turn_at",
        "updated_at",
      ]);

      const now = Date.now();
      db.prepare(
        `INSERT INTO projects (id, slug, name, engine_type, created_at, updated_at)
         VALUES ('p1', 'proj-1', 'Project 1', 'web', ?, ?),
                ('p2', 'proj-2', 'Project 2', 'web', ?, ?)`,
      ).run(now, now, now, now);
      db.prepare(
        `INSERT INTO members (id, kind, slug, display_name, is_active, created_at, updated_at)
         VALUES ('m1', 'bot', 'bot-1', 'Bot 1', 1, ?, ?)`,
      ).run(now, now);

      // Same member can have independent runtime pause states per project
      db.prepare(
        `INSERT INTO member_project_runtime_state (project_id, member_id, is_paused, paused_reason, consecutive_empty_turns, last_turn_at, updated_at)
         VALUES ('p1', 'm1', 1, 'paused in p1', 2, ?, ?),
                ('p2', 'm1', 0, NULL, 0, NULL, ?)`,
      ).run(now, now, now);

      // Duplicate (project_id, member_id) must fail composite PK
      expect(() =>
        db
          .prepare(
            `INSERT INTO member_project_runtime_state (project_id, member_id, is_paused, updated_at)
             VALUES ('p1', 'm1', 0, ?)`,
          )
          .run(now),
      ).toThrow(/UNIQUE|PRIMARY KEY/i);

      // Studio-scoped topic (project_id IS NULL) must be unique per (member_id, slug)
      db.prepare(
        `INSERT INTO member_memory_topics (id, member_id, project_id, slug, title, last_verified_at, created_at, updated_at)
         VALUES ('t-studio-1', 'm1', NULL, 'style', 'Style', ?, ?, ?)`,
      ).run(now, now, now);

      expect(() =>
        db
          .prepare(
            `INSERT INTO member_memory_topics (id, member_id, project_id, slug, title, last_verified_at, created_at, updated_at)
             VALUES ('t-studio-2', 'm1', NULL, 'style', 'Style Dup', ?, ?, ?)`,
          )
          .run(now, now, now),
      ).toThrow(/UNIQUE/i);

      // Same slug in distinct projects remains allowed alongside studio-level topic
      db.prepare(
        `INSERT INTO member_memory_topics (id, member_id, project_id, slug, title, last_verified_at, created_at, updated_at)
         VALUES ('t-p1', 'm1', 'p1', 'style', 'P1 Style', ?, ?, ?),
                ('t-p2', 'm1', 'p2', 'style', 'P2 Style', ?, ?, ?)`,
      ).run(now, now, now, now, now, now);

      // ON DELETE CASCADE clears member_project_runtime_state row when project p1 is deleted
      db.prepare("DELETE FROM projects WHERE id = 'p1'").run();
      const remaining = db
        .prepare("SELECT project_id FROM member_project_runtime_state WHERE member_id = 'm1'")
        .all() as Array<{ project_id: string }>;
      expect(remaining).toEqual([{ project_id: "p2" }]);
    } finally {
      db.close();
    }
  });
});
