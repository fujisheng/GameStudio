import { describe, expect, it } from "vitest";
import {
  ArchiveBoardItemSchema,
  BatchCleanupBoardItemsSchema,
  RestoreBoardItemsSchema,
  STALE_BLOCKED_THRESHOLD_MS,
  STALE_QUEUED_THRESHOLD_MS,
  computeBatchCleanupCandidates,
  evaluateDagTaskStaleness,
  evaluateWorkerJobStaleness,
  groupCompletedByTimeBucket,
} from "../src/index.js";

const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;

describe("task-board protocol schemas & domain rules", () => {
  describe("Zod schemas", () => {
    it("parses ArchiveBoardItemSchema with archive default and rejects unknown mode", () => {
      expect(ArchiveBoardItemSchema.parse({})).toEqual({ mode: "archive" });
      expect(
        ArchiveBoardItemSchema.parse({
          mode: "permanent",
          reason: "  不再需要  ",
        }),
      ).toEqual({
        mode: "permanent",
        reason: "不再需要",
      });
      expect(
        ArchiveBoardItemSchema.safeParse({ mode: "hard_nuke" }).success,
      ).toBe(false);
      expect(
        ArchiveBoardItemSchema.safeParse({
          mode: "archive",
          reason: "x".repeat(301),
        }).success,
      ).toBe(false);
    });

    it("requires at least one jobId or dagTaskId in BatchCleanupBoardItemsSchema", () => {
      expect(BatchCleanupBoardItemsSchema.safeParse({}).success).toBe(false);
      expect(
        BatchCleanupBoardItemsSchema.safeParse({ jobIds: [], dagTaskIds: [] })
          .success,
      ).toBe(false);
      expect(
        BatchCleanupBoardItemsSchema.parse({ jobIds: ["job-1"] }),
      ).toEqual({
        jobIds: ["job-1"],
        dagTaskIds: [],
        mode: "archive",
      });
      expect(
        BatchCleanupBoardItemsSchema.parse({
          dagTaskIds: ["task-1"],
          mode: "permanent",
          reason: "过期清理",
        }),
      ).toEqual({
        jobIds: [],
        dagTaskIds: ["task-1"],
        mode: "permanent",
        reason: "过期清理",
      });
    });

    it("requires at least one id in RestoreBoardItemsSchema", () => {
      expect(RestoreBoardItemsSchema.safeParse({}).success).toBe(false);
      expect(
        RestoreBoardItemsSchema.parse({
          jobIds: ["job-1"],
          dagTaskIds: ["task-2"],
        }),
      ).toEqual({
        jobIds: ["job-1"],
        dagTaskIds: ["task-2"],
      });
    });
  });

  describe("evaluateWorkerJobStaleness", () => {
    const now = Date.UTC(2026, 11, 10, 12, 0, 0);

    it("never marks running, starting, or done jobs as stale", () => {
      const veryOld = now - 10 * DAY_MS;
      for (const status of ["starting", "running", "done"] as const) {
        const res = evaluateWorkerJobStaleness(
          {
            id: `j-${status}`,
            status,
            createdAt: veryOld,
            updatedAt: veryOld,
          },
          { nowMs: now },
        );
        expect(res.isStale).toBe(false);
        expect(res.reason).toBeNull();
      }
    });

    it("marks blocked/failed/stopped/needs_input jobs older than STALE_BLOCKED_THRESHOLD_MS as stale", () => {
      const oldTs = now - STALE_BLOCKED_THRESHOLD_MS - 2 * HOUR_MS;
      const freshTs = now - 2 * HOUR_MS;

      const staleBlocked = evaluateWorkerJobStaleness(
        {
          id: "j-blocked",
          status: "queued",
          blockedReason: "等待前置审批",
          createdAt: oldTs,
          updatedAt: oldTs,
        },
        { nowMs: now },
      );
      expect(staleBlocked.isStale).toBe(true);
      expect(staleBlocked.reason).toMatch(/受阻/);

      const freshBlocked = evaluateWorkerJobStaleness(
        {
          id: "j-blocked-fresh",
          status: "queued",
          blockedReason: "等待前置审批",
          createdAt: freshTs,
          updatedAt: freshTs,
        },
        { nowMs: now },
      );
      expect(freshBlocked.isStale).toBe(false);

      const staleFailed = evaluateWorkerJobStaleness(
        {
          id: "j-fail",
          status: "failed",
          createdAt: oldTs,
          updatedAt: oldTs,
        },
        { nowMs: now },
      );
      expect(staleFailed.isStale).toBe(true);
      expect(staleFailed.reason).toMatch(/失败/);

      const staleStopped = evaluateWorkerJobStaleness(
        {
          id: "j-stop",
          status: "stopped",
          createdAt: oldTs,
          updatedAt: oldTs,
        },
        { nowMs: now },
      );
      expect(staleStopped.isStale).toBe(true);
      expect(staleStopped.reason).toMatch(/停止/);
    });

    it("marks queued jobs with broken/failed/stopped dependencies as stale immediately", () => {
      const freshTs = now - 10 * 60 * 1000;
      const res = evaluateWorkerJobStaleness(
        {
          id: "j-dep-child",
          status: "queued",
          dependsOnJobIds: ["j-upstream-failed"],
          createdAt: freshTs,
          updatedAt: freshTs,
        },
        {
          nowMs: now,
          jobStatusById: new Map([["j-upstream-failed", "failed"]]),
        },
      );
      expect(res.isStale).toBe(true);
      expect(res.reason).toMatch(/前置/);
    });

    it("marks untouched queued jobs older than STALE_QUEUED_THRESHOLD_MS as stale", () => {
      const oldTs = now - STALE_QUEUED_THRESHOLD_MS - HOUR_MS;
      const res = evaluateWorkerJobStaleness(
        {
          id: "j-old-q",
          status: "queued",
          createdAt: oldTs,
          updatedAt: oldTs,
        },
        { nowMs: now },
      );
      expect(res.isStale).toBe(true);
      expect(res.reason).toMatch(/排队/);
    });
  });

  describe("evaluateDagTaskStaleness", () => {
    const now = Date.UTC(2026, 11, 10, 12, 0, 0);

    it("marks old blocked DAG tasks as stale while keeping in_progress and done non-stale", () => {
      const oldTs = now - 3 * DAY_MS;
      expect(
        evaluateDagTaskStaleness(
          { id: "t-b", status: "blocked", createdAt: oldTs, updatedAt: oldTs },
          { nowMs: now },
        ).isStale,
      ).toBe(true);
      expect(
        evaluateDagTaskStaleness(
          { id: "t-p", status: "in_progress", createdAt: oldTs, updatedAt: oldTs },
          { nowMs: now },
        ).isStale,
      ).toBe(false);
      expect(
        evaluateDagTaskStaleness(
          { id: "t-d", status: "done", createdAt: oldTs, updatedAt: oldTs },
          { nowMs: now },
        ).isStale,
      ).toBe(false);
    });
  });

  describe("computeBatchCleanupCandidates", () => {
    const now = Date.UTC(2026, 11, 10, 12, 0, 0);
    const oldTs = now - 4 * DAY_MS;
    const freshTs = now - 1 * HOUR_MS;

    const jobs = [
      { id: "j-run", status: "running" as const, createdAt: oldTs, updatedAt: oldTs },
      { id: "j-start", status: "starting" as const, createdAt: oldTs, updatedAt: oldTs },
      {
        id: "j-stale-blocked",
        status: "queued" as const,
        blockedReason: "旧依赖阻塞",
        createdAt: oldTs,
        updatedAt: oldTs,
      },
      {
        id: "j-fresh-failed",
        status: "failed" as const,
        createdAt: freshTs,
        updatedAt: freshTs,
      },
      {
        id: "j-fresh-stopped",
        status: "stopped" as const,
        createdAt: freshTs,
        updatedAt: freshTs,
      },
      {
        id: "j-fresh-queued",
        status: "queued" as const,
        createdAt: freshTs,
        updatedAt: freshTs,
      },
      {
        id: "j-done",
        status: "done" as const,
        createdAt: oldTs,
        updatedAt: oldTs,
      },
    ];

    const dagTasks = [
      { id: "t-blocked-old", status: "blocked" as const, createdAt: oldTs, updatedAt: oldTs },
      { id: "t-in-progress", status: "in_progress" as const, createdAt: oldTs, updatedAt: oldTs },
      { id: "t-cancelled", status: "cancelled" as const, createdAt: freshTs, updatedAt: freshTs },
    ];

    it("never includes running, starting, in_progress, or done tasks in batch cleanup candidates", () => {
      const candidates = computeBatchCleanupCandidates(jobs, dagTasks, {
        nowMs: now,
        preset: "stale_and_blocked",
      });
      const allIds = [...candidates.jobIds, ...candidates.dagTaskIds];
      expect(allIds).not.toContain("j-run");
      expect(allIds).not.toContain("j-start");
      expect(allIds).not.toContain("j-done");
      expect(allIds).not.toContain("j-fresh-queued");
      expect(allIds).not.toContain("t-in-progress");
      expect(candidates.jobIds).toEqual(
        expect.arrayContaining(["j-stale-blocked", "j-fresh-failed", "j-fresh-stopped"]),
      );
      expect(candidates.dagTaskIds).toEqual(
        expect.arrayContaining(["t-blocked-old", "t-cancelled"]),
      );
    });

    it("supports stale_only preset excluding fresh failed/stopped items", () => {
      const candidates = computeBatchCleanupCandidates(jobs, dagTasks, {
        nowMs: now,
        preset: "stale_only",
      });
      expect(candidates.jobIds).toEqual(["j-stale-blocked"]);
      expect(candidates.dagTaskIds).toEqual(["t-blocked-old"]);
    });

    it("supports failed_and_stopped preset", () => {
      const candidates = computeBatchCleanupCandidates(jobs, dagTasks, {
        nowMs: now,
        preset: "failed_and_stopped",
      });
      expect(candidates.jobIds).toEqual(["j-fresh-failed", "j-fresh-stopped"]);
      expect(candidates.dagTaskIds).toEqual(["t-cancelled"]);
    });
  });

  describe("groupCompletedByTimeBucket", () => {
    it("groups items into today, yesterday, this_week, this_month, older in reverse chronological order", () => {
      // Local time anchor: 2026-12-10 15:00 local
      const anchor = new Date(2026, 11, 10, 15, 0, 0).getTime();
      const todayItem = { id: "1", timestamp: new Date(2026, 11, 10, 11, 0, 0).getTime() };
      const yesterdayItem = { id: "2", timestamp: new Date(2026, 11, 9, 18, 0, 0).getTime() };
      const weekItem = { id: "3", timestamp: new Date(2026, 11, 6, 12, 0, 0).getTime() };
      const monthItem = { id: "4", timestamp: new Date(2026, 11, 1, 10, 0, 0).getTime() };
      const olderItem = { id: "5", timestamp: new Date(2026, 9, 15, 10, 0, 0).getTime() };

      const groups = groupCompletedByTimeBucket(
        [olderItem, weekItem, todayItem, monthItem, yesterdayItem],
        (item) => item.timestamp,
        anchor,
      );

      expect(groups.map((g) => g.key)).toEqual([
        "today",
        "yesterday",
        "this_week",
        "this_month",
        "older",
      ]);
      expect(groups[0]!.items.map((i) => i.id)).toEqual(["1"]);
      expect(groups[1]!.items.map((i) => i.id)).toEqual(["2"]);
      expect(groups[2]!.items.map((i) => i.id)).toEqual(["3"]);
      expect(groups[3]!.items.map((i) => i.id)).toEqual(["4"]);
      expect(groups[4]!.items.map((i) => i.id)).toEqual(["5"]);
    });
  });
});
