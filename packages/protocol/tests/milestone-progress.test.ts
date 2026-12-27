import { describe, expect, it } from "vitest";
import {
  StudioOverviewNeedsYouWorkItemSchema,
  clampProgressPct,
  computePhaseSummaries,
  computeProjectProgressSummary,
  resolveMilestoneProgress,
  resolveProjectMilestoneSummary,
  type MilestoneProgressWorkItemLike,
} from "../src/index.js";

function makeItem(
  overrides: Partial<MilestoneProgressWorkItemLike> & { id: string; number: number },
): MilestoneProgressWorkItemLike {
  return {
    title: `WI-${overrides.number}`,
    status: "planned",
    itemType: "task",
    isMilestone: false,
    phaseName: "M2 核心战斗闭环",
    progressPct: 0,
    progressMode: "auto_subtasks",
    ...overrides,
  };
}

describe("milestone-progress shared helper", () => {
  it("clamps invalid and out-of-range progress percentages", () => {
    expect(clampProgressPct(undefined)).toBe(0);
    expect(clampProgressPct(null)).toBe(0);
    expect(clampProgressPct(Number.NaN)).toBe(0);
    expect(clampProgressPct(-12)).toBe(0);
    expect(clampProgressPct(134)).toBe(100);
    expect(clampProgressPct(63.6)).toBe(64);
  });

  it("uses authoritative milestone progressPct over done/total when > 0", () => {
    const m2 = makeItem({
      id: "m2",
      number: 1,
      title: "M2 核心战斗闭环",
      itemType: "milestone",
      isMilestone: true,
      status: "in_progress",
      progressPct: 64,
    });
    const tasks = Array.from({ length: 8 }, (_, idx) =>
      makeItem({
        id: `t-${idx}`,
        number: idx + 2,
        status: idx === 0 ? "done" : "in_progress",
        progressPct: idx === 0 ? 100 : 20,
      }),
    );

    const resolved = resolveMilestoneProgress(m2, [m2, ...tasks]);
    expect(resolved).toEqual({ progressPct: 64, doneCount: 1, totalCount: 8 });

    const summary = resolveProjectMilestoneSummary([m2, ...tasks]);
    expect(summary?.item.id).toBe("m2");
    expect(summary?.progressPct).toBe(64);
  });

  it("falls back to done/total when milestone progressPct is 0 or absent", () => {
    const m2 = makeItem({
      id: "m2",
      number: 1,
      title: "M2 核心战斗闭环",
      itemType: "milestone",
      isMilestone: true,
      status: "in_progress",
      progressPct: 0,
    });
    const tasks8 = Array.from({ length: 8 }, (_, idx) =>
      makeItem({
        id: `t8-${idx}`,
        number: idx + 2,
        status: idx === 0 ? "done" : "planned",
      }),
    );
    expect(resolveMilestoneProgress(m2, [m2, ...tasks8])).toEqual({
      progressPct: 13,
      doneCount: 1,
      totalCount: 8,
    });

    const m1 = makeItem({
      id: "m1",
      number: 1,
      title: "M1 序章",
      itemType: "milestone",
      isMilestone: true,
      status: "in_progress",
      progressPct: null,
    });
    const tasks2 = [
      makeItem({ id: "a", number: 2, milestoneId: "m1", status: "done", phaseName: "M1" }),
      makeItem({ id: "b", number: 3, milestoneId: "m1", status: "planned", phaseName: "M1" }),
    ];
    expect(resolveMilestoneProgress(m1, [m1, ...tasks2])).toEqual({
      progressPct: 50,
      doneCount: 1,
      totalCount: 2,
    });
  });

  it("returns 100% when milestone status is done and null when no milestone exists", () => {
    const doneMs = makeItem({
      id: "m-done",
      number: 1,
      itemType: "milestone",
      isMilestone: true,
      status: "done",
      progressPct: 40,
    });
    expect(resolveMilestoneProgress(doneMs, [doneMs])).toEqual({
      progressPct: 100,
      doneCount: 1,
      totalCount: 1,
    });

    expect(
      resolveProjectMilestoneSummary([
        makeItem({ id: "only-task", number: 1, status: "in_progress" }),
      ]),
    ).toBeNull();
  });

  it("computes phase summaries aligned with milestone progress and falls back when phase has no milestone", () => {
    const m2 = makeItem({
      id: "m2",
      number: 1,
      title: "M2 核心战斗闭环",
      itemType: "milestone",
      isMilestone: true,
      phaseName: "M2 核心战斗闭环",
      status: "in_progress",
      progressPct: 64,
    });
    const m2Tasks = Array.from({ length: 8 }, (_, idx) =>
      makeItem({
        id: `t-${idx}`,
        number: idx + 2,
        phaseName: "M2 核心战斗闭环",
        status: idx === 0 ? "done" : "in_progress",
      }),
    );
    const otherTasks = [
      makeItem({ id: "o-1", number: 20, phaseName: "优化池", status: "done" }),
      makeItem({ id: "o-2", number: 21, phaseName: "优化池", status: "planned" }),
    ];

    const withMs = computePhaseSummaries([m2, ...m2Tasks, ...otherTasks]);
    expect(withMs.find((p) => p.name === "M2 核心战斗闭环")).toEqual({
      name: "M2 核心战斗闭环",
      total: 8,
      done: 1,
      progressPct: 64,
      milestoneId: "m2",
    });
    expect(withMs.find((p) => p.name === "优化池")).toEqual({
      name: "优化池",
      total: 2,
      done: 1,
      progressPct: 50,
      milestoneId: null,
    });
    expect(withMs).toHaveLength(2);

    const zeroMs = { ...m2, progressPct: 0 };
    const withZeroMs = computePhaseSummaries([zeroMs, ...m2Tasks]);
    expect(withZeroMs[0]?.progressPct).toBe(13);
  });

  it("accepts optional dispatchMessageId on StudioOverviewNeedsYouWorkItemSchema", () => {
    const base = {
      id: "wi-1",
      projectId: "p-1",
      projectName: "星际幸存者",
      projectSlug: "star",
      number: 1,
      key: "WI-1",
      title: "二选一",
      priority: "p0" as const,
      status: "needs_you" as const,
      source: "work_item" as const,
      question: "选哪个？",
      summary: "",
      options: [],
      needsYouMemberId: null,
      assignee: null,
      dueAt: null,
      createdAt: 1,
      updatedAt: 2,
    };
    expect(
      StudioOverviewNeedsYouWorkItemSchema.parse({ ...base, dispatchMessageId: "dm-1" })
        .dispatchMessageId,
    ).toBe("dm-1");
    expect(StudioOverviewNeedsYouWorkItemSchema.parse(base).dispatchMessageId).toBeUndefined();
  });

  it("computes unified active-only project progress summary separating done/total from weightedProgressPct", () => {
    const summary = computeProjectProgressSummary([
      makeItem({ id: "i1", number: 1, status: "done", progressPct: 100 }),
      makeItem({ id: "i2", number: 2, status: "in_progress", progressPct: 80 }),
      makeItem({ id: "i3", number: 3, status: "in_progress", progressPct: 95, lifecycleStage: "reviewing" }),
      makeItem({ id: "i4", number: 4, status: "planned", progressPct: 0 }),
      makeItem({ id: "i5", number: 5, status: "blocked", progressPct: 25, actualStartAt: 100 }),
      makeItem({ id: "i-arch", number: 6, status: "done", archivedAt: 123 }),
      makeItem({ id: "i-cancel", number: 7, status: "canceled", progressPct: 0 }),
    ]);
    expect(summary).toEqual({
      totalCount: 5,
      doneCount: 1,
      reviewingCount: 1,
      inProgressCount: 2,
      backlogCount: 1,
      exceptionCount: 1,
      needsYouCount: 0,
      completionPct: 20,
      weightedProgressPct: 60,
    });
  });
});
