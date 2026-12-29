import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, runMigrations } from "../src/db/database.js";

const MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src/db/migrations",
);

describe("Migration 053: scheduling error taxonomy, telemetry, workspace leases, and explore_plans failed status", () => {
  const tempDirs: string[] = [];
  const cleanups: Array<() => void> = [];

  function makeTmp(prefix: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("applies cleanly and idempotently on a fresh database with all new tables, columns, indexes, and CHECK constraints", () => {
    const dataDir = makeTmp("gs-mig-053-fresh-");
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
    expect(migCount).toBeGreaterThanOrEqual(55);

    // Tables exist
    for (const tbl of ["workspace_leases", "workspace_upgrade_events"]) {
      const exists = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(tbl);
      expect(exists, tbl).toBeTruthy();
    }

    // Indexes exist
    const indexes = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
        .all() as Array<{ name: string }>
    ).map((r) => r.name);
    for (const idx of [
      "idx_workspace_leases_project_status",
      "idx_workspace_leases_ticket",
      "idx_workspace_leases_gc_after",
      "idx_workspace_upgrade_events_ticket",
      "idx_scheduling_tickets_workspace_id",
      "idx_explore_plans_project_updated",
    ]) {
      expect(indexes, idx).toContain(idx);
    }

    // Additive columns exist
    const ticketCols = (
      db.pragma("table_info(scheduling_tickets)") as Array<{ name: string }>
    ).map((c) => c.name);
    for (const col of [
      "error_category",
      "error_detail_json",
      "requires_user_action",
      "execution_phase",
      "execution_telemetry_json",
      "workspace_id",
      "access_mode",
      "requested_workspace_mode",
      "full_checkout_reason",
    ]) {
      expect(ticketCols, col).toContain(col);
    }

    const asgCols = (
      db.pragma("table_info(scheduling_assignments)") as Array<{ name: string }>
    ).map((c) => c.name);
    expect(asgCols).toContain("error_category");
    expect(asgCols).toContain("error_detail_json");

    const cfgCols = (
      db.pragma("table_info(project_org_configs)") as Array<{ name: string }>
    ).map((c) => c.name);
    expect(cfgCols).toContain("workspace_policy_json");

    const planCols = (
      db.pragma("table_info(explore_plans)") as Array<{ name: string }>
    ).map((c) => c.name);
    expect(planCols).toContain("failure_reason");
    expect(planCols).toContain("failed_at");

    // Seed project & verify CHECK constraints
    const now = Date.now();
    db.prepare(
      `INSERT INTO projects (id, slug, name, engine_type, created_at, updated_at)
       VALUES ('p-053', 'p-053', 'Mig 053', 'unity', ?, ?)`,
    ).run(now, now);

    db.prepare(
      `INSERT INTO workspace_leases (
         workspace_id, project_id, mode, access_mode, root_path, runtime_dir, created_at, updated_at
       ) VALUES ('ws-1', 'p-053', 'shared_readonly', 'readonly', '/repo', '/runtime', ?, ?)`,
    ).run(now, now);
    expect(() =>
      db
        .prepare(
          `INSERT INTO workspace_leases (
             workspace_id, project_id, mode, access_mode, root_path, runtime_dir, created_at, updated_at
           ) VALUES ('ws-bad', 'p-053', 'invalid_mode', 'readonly', '/repo', '/runtime', ?, ?)`,
        )
        .run(now, now),
    ).toThrow();

    db.prepare(
      `INSERT INTO workspace_upgrade_events (
         id, project_id, from_workspace_id, from_mode, to_mode, trigger_source, reason, status, created_at
       ) VALUES ('wue-1', 'p-053', 'ws-1', 'shared_readonly', 'sparse_worktree', 'user_approved', 'approved edit', 'completed', ?)`,
    ).run(now);
    expect(() =>
      db
        .prepare(
          `INSERT INTO workspace_upgrade_events (
             id, project_id, from_mode, to_mode, trigger_source, reason, status, created_at
           ) VALUES ('wue-bad', 'p-053', 'shared_readonly', 'sparse_worktree', 'bad_trigger', 'nope', 'completed', ?)`,
        )
        .run(now),
    ).toThrow();

    db.prepare(
      `INSERT INTO explore_plans (
         id, project_id, status, title, summary, plan_json, failure_reason, failed_at, created_at, updated_at
       ) VALUES ('plan-fail', 'p-053', 'failed', 'Failed Plan', 'summary text', '{}', 'model_capability_mismatch', ?, ?, ?)`,
    ).run(now, now, now);
    expect(() =>
      db
        .prepare(
          `INSERT INTO explore_plans (
             id, project_id, status, title, summary, plan_json, created_at, updated_at
           ) VALUES ('plan-bad', 'p-053', 'invalid_status', 'Bad', '', '{}', ?, ?)`,
        )
        .run(now, now),
    ).toThrow();
  });

  it("upgrades a 001..052 database while preserving 100% of existing explore_plans rows and defaults", () => {
    const preDir = makeTmp("gs-mig-052-dir-");
    const allSqlFiles = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    const preFiles = allSqlFiles.filter((f) => Number(f.slice(0, 3)) < 53);
    expect(preFiles).toHaveLength(52);
    for (const file of preFiles) {
      fs.copyFileSync(
        path.join(MIGRATIONS_DIR, file),
        path.join(preDir, file),
      );
    }

    const dataDir = makeTmp("gs-mig-053-upgrade-");
    const db = openDatabase(dataDir);
    cleanups.push(() => db.close());

    runMigrations(db, { migrationDirs: [preDir] });

    const now = 1_760_000_000_000;
    db.prepare(
      `INSERT INTO projects (id, slug, name, engine_type, created_at, updated_at)
       VALUES ('p-up', 'p-up', 'Upgrade Test', 'unity', ?, ?)`,
    ).run(now, now);

    db.prepare(
      `INSERT INTO explore_plans (
         id, project_id, status, lane, title, summary, plan_json, expanded_ticket_ids_json, created_at, updated_at
       ) VALUES
         ('ep-1', 'p-up', 'exploring', 'L3_tech_explore', 'Plan One', 'Existing summary 1', '{"tasks":[]}', '[]', ?, ?),
         ('ep-2', 'p-up', 'ready', 'L3_visual_anchor', 'Plan Two', 'Existing summary 2', '{"tasks":[{"key":"a"}]}', '[]', ?, ?)`,
    ).run(now, now + 1, now + 2, now + 3);

    db.prepare(
      `INSERT INTO scheduling_tickets (
         id, project_id, title, mandate, status, workspace_mode, created_at, updated_at
       ) VALUES ('tkt-pre', 'p-up', 'Pre Ticket', 'Keep me intact', 'queued', 'isolated_worktree', ?, ?)`,
    ).run(now, now);

    db.prepare(
      `INSERT INTO project_org_configs (project_id, token_economy_mode, updated_at)
       VALUES ('p-up', 'balanced', ?)`,
    ).run(now);

    // Upgrade through 053 using canonical migrations dir
    runMigrations(db, { migrationDirs: [MIGRATIONS_DIR] });
    expect(db.pragma("foreign_key_check")).toEqual([]);

    const plans = db
      .prepare("SELECT * FROM explore_plans ORDER BY id ASC")
      .all() as Array<Record<string, unknown>>;
    expect(plans).toHaveLength(2);
    expect(plans[0]).toMatchObject({
      id: "ep-1",
      status: "exploring",
      title: "Plan One",
      summary: "Existing summary 1",
      plan_json: '{"tasks":[]}',
      created_at: now,
      updated_at: now + 1,
      failure_reason: null,
      failed_at: null,
    });
    expect(plans[1]).toMatchObject({
      id: "ep-2",
      status: "ready",
      title: "Plan Two",
      summary: "Existing summary 2",
      plan_json: '{"tasks":[{"key":"a"}]}',
      created_at: now + 2,
      updated_at: now + 3,
      failure_reason: null,
      failed_at: null,
    });

    // Updating an existing explore_plans row to 'failed' works
    db.prepare(
      `UPDATE explore_plans
       SET status = 'failed', failure_reason = 'model_capability_mismatch', failed_at = ?
       WHERE id = 'ep-1'`,
    ).run(now + 10);
    const updated = db
      .prepare("SELECT status, failure_reason, failed_at FROM explore_plans WHERE id = 'ep-1'")
      .get() as { status: string; failure_reason: string; failed_at: number };
    expect(updated).toEqual({
      status: "failed",
      failure_reason: "model_capability_mismatch",
      failed_at: now + 10,
    });

    // Pre-existing ticket preserves row and gets default additive values
    const ticket = db
      .prepare(
        "SELECT id, status, workspace_mode, requires_user_action, access_mode FROM scheduling_tickets WHERE id = 'tkt-pre'",
      )
      .get() as {
      id: string;
      status: string;
      workspace_mode: string;
      requires_user_action: number;
      access_mode: string;
    };
    expect(ticket).toEqual({
      id: "tkt-pre",
      status: "queued",
      workspace_mode: "isolated_worktree",
      requires_user_action: 0,
      access_mode: "scoped_write",
    });

    // Index exists after explore_plans rebuild
    const idx = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_explore_plans_project_updated'",
      )
      .get();
    expect(idx).toBeTruthy();
  });
});
