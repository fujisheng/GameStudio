import { describe, expect, it } from "vitest";
import type { WorkItem, WorkItemDependency } from "@gamestudio/protocol";
import {
  DependencyCycleError,
  computeCriticalPath,
  resolveWorkItemDurationHours,
} from "../src/lib/v3/critical-path";

const NOW = 1_766_500_000_000;
const HOUR = 3_600_000;

function makeItem(overrides: Partial<WorkItem> & { id: string; number: number }): WorkItem {
  return {
    projectId: "p-1",
    parentItemId: null,
    milestoneId: null,
    originMessageId: null,
    legacyTaskId: null,
    title: `节点 ${overrides.number}`,
    descriptionMd: "",
    doneMeans: "",
    itemType: "task",
    status: "planned",
    priority: "p2",
    labels: [],
    phaseName: "M1",
    ownerMemberId: "m-1",
    assigneeMemberId: null,
    claimedAt: null,
    requesterMemberId: null,
    reviewerMemberId: null,
    needsYouMemberId: null,
    needsYouPayload: null,
    startAt: null,
    dueAt: null,
    actualStartAt: null,
    completedAt: null,
    estimateHours: null,
    actualHours: null,
    isMilestone: false,
    progressPct: 0,
    progressMode: "manual",
    waitingNote: null,
    waitingWakeRef: null,
    checkbackAt: null,
    blockedReason: null,
    version: 1,
    archivedAt: null,
    archivedReason: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeDep(
  dependsOnItemId: string,
  itemId: string,
  overrides: Partial<WorkItemDependency> = {},
): WorkItemDependency {
  return {
    dependsOnItemId,
    itemId,
    depType: "finish_to_start",
    lagHours: 0,
    createdAt: NOW,
    ...overrides,
  };
}

describe("ui-v3 critical-path", () => {
  it("resolves duration from estimateHours, start/due range, milestone, and fallback 8h", () => {
    expect(resolveWorkItemDurationHours(makeItem({ id: "a", number: 1, estimateHours: 12 }))).toBe(12);
    expect(
      resolveWorkItemDurationHours(
        makeItem({ id: "b", number: 2, startAt: NOW, dueAt: NOW + 6 * HOUR }),
      ),
    ).toBe(6);
    expect(resolveWorkItemDurationHours(makeItem({ id: "c", number: 3, isMilestone: true }))).toBe(0);
    expect(resolveWorkItemDurationHours(makeItem({ id: "d", number: 4 }))).toBe(8);
  });

  it("handles empty items", () => {
    expect(computeCriticalPath([], [])).toEqual({
      criticalItemIds: [],
      criticalEdgeKeys: [],
      totalHours: 0,
      earliestStart: {},
      earliestFinish: {},
      topoOrder: [],
    });
  });

  it("computes critical path for linear chain with lagHours", () => {
    const items = [
      makeItem({ id: "a", number: 1, estimateHours: 4 }),
      makeItem({ id: "b", number: 2, estimateHours: 6 }),
      makeItem({ id: "c", number: 3, estimateHours: 2 }),
    ];
    const deps = [makeDep("a", "b", { lagHours: 2 }), makeDep("b", "c")];
    const result = computeCriticalPath(items, deps);
    expect(result.totalHours).toBe(14);
    expect(result.criticalItemIds).toEqual(["a", "b", "c"]);
    expect(result.criticalEdgeKeys).toEqual(["a->b", "b->c"]);
    expect(result.earliestStart).toEqual({ a: 0, b: 6, c: 12 });
    expect(result.earliestFinish).toEqual({ a: 4, b: 12, c: 14 });
  });

  it("picks longest branch in diamond dependency and ignores relates_to / unknown IDs", () => {
    const items = [
      makeItem({ id: "a", number: 1, estimateHours: 2 }),
      makeItem({ id: "b", number: 2, estimateHours: 10 }),
      makeItem({ id: "c", number: 3, estimateHours: 3 }),
      makeItem({ id: "d", number: 4, estimateHours: 4 }),
    ];
    const deps = [
      makeDep("a", "b"),
      makeDep("a", "c"),
      makeDep("b", "d"),
      makeDep("c", "d"),
      makeDep("c", "b", { depType: "relates_to" }),
      makeDep("missing", "d"),
      makeDep("a", "ghost"),
    ];
    const result = computeCriticalPath(items, deps);
    expect(result.totalHours).toBe(16);
    expect(result.criticalItemIds).toEqual(["a", "b", "d"]);
    expect(result.criticalEdgeKeys).toEqual(["a->b", "b->d"]);
  });

  it("throws readable DependencyCycleError on cycle and self-loop", () => {
    const items = [
      makeItem({ id: "a", number: 1, title: "原型" }),
      makeItem({ id: "b", number: 2, title: "美术" }),
      makeItem({ id: "c", number: 3, title: "联调" }),
    ];
    expect(() =>
      computeCriticalPath(items, [makeDep("a", "b"), makeDep("b", "c"), makeDep("c", "a")]),
    ).toThrow(DependencyCycleError);
    try {
      computeCriticalPath(items, [makeDep("a", "b"), makeDep("b", "a")]);
      expect.unreachable("should throw cycle error");
    } catch (err) {
      expect(err).toBeInstanceOf(DependencyCycleError);
      expect((err as Error).message).toContain("检测到循环依赖");
      expect((err as DependencyCycleError).cycleIds.length).toBeGreaterThanOrEqual(2);
    }
    expect(() => computeCriticalPath([items[0]], [makeDep("a", "a")])).toThrow(/检测到循环依赖/);
  });
});
