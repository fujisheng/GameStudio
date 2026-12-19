import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openDatabase, runMigrations } from "../src/db/database.js";
import { EffectsQueue } from "../src/scheduling/effects-queue.js";

describe("SQLite PRAGMAs and EffectsQueue due_at index", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });

  it("configures WAL, synchronous=NORMAL, and temp_store=MEMORY on openDatabase", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gs-perf-db-"));
    dirs.push(dir);
    const db = openDatabase(dir);
    try {
      expect(String(db.pragma("journal_mode", { simple: true })).toLowerCase()).toBe("wal");
      expect(Number(db.pragma("synchronous", { simple: true }))).toBe(1);
      expect(Number(db.pragma("temp_store", { simple: true }))).toBe(2);
    } finally {
      db.close();
    }
  });

  it("uses idx_scheduling_effects_due_at for due_at range queries without kind filter", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gs-perf-idx-"));
    dirs.push(dir);
    const db = openDatabase(dir);
    try {
      runMigrations(db);
      const planDue = db
        .prepare(
          "EXPLAIN QUERY PLAN SELECT kind, effect_key FROM scheduling_effects WHERE due_at <= ? ORDER BY seq ASC LIMIT 64",
        )
        .all(Date.now()) as Array<{ detail: string }>;
      const planNext = db
        .prepare(
          "EXPLAIN QUERY PLAN SELECT MIN(due_at) AS next_due FROM scheduling_effects WHERE due_at > ?",
        )
        .all(Date.now()) as Array<{ detail: string }>;
      expect(planDue.map((r) => r.detail).join(" ")).toContain("idx_scheduling_effects_due_at");
      expect(planNext.map((r) => r.detail).join(" ")).toContain("idx_scheduling_effects_due_at");
    } finally {
      db.close();
    }
  });

  it("drains immediate and deferred effects accurately while reusing cached prepared statements", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gs-perf-eq-"));
    dirs.push(dir);
    const db = openDatabase(dir);
    runMigrations(db);
    const queue = new EffectsQueue(db, { sweepIntervalMs: 5000 });
    const seen: string[] = [];
    queue.registerHandler("launch_assignment", async (rec) => {
      seen.push(rec.effectKey);
    });
    const prepareSpy = vi.spyOn(db, "prepare");
    await queue.start();
    try {
      for (let i = 1; i <= 5; i += 1) {
        queue.enqueue("launch_assignment", `k${i}`, { n: i });
      }
      queue.enqueue("launch_assignment", "deferred-1", { n: 6 }, { delayMs: 40 });
      const deadline = Date.now() + 2000;
      while (seen.length < 6 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 10));
      }
      expect(seen).toEqual(["k1", "k2", "k3", "k4", "k5", "deferred-1"]);
      expect(queue.pendingCount("launch_assignment")).toBe(0);

      // Re-kicking an idle queue 5 times should not re-prepare the due/ready/next_due SQL statements
      const preparesBeforeIdleKicks = prepareSpy.mock.calls.length;
      for (let i = 0; i < 5; i += 1) {
        queue.kick();
        await new Promise((r) => setTimeout(r, 15));
      }
      expect(prepareSpy.mock.calls.length).toBe(preparesBeforeIdleKicks);
    } finally {
      prepareSpy.mockRestore();
      await queue.stop();
      db.close();
    }
  });
});
