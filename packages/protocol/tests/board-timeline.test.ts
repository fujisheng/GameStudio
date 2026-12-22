import { describe, expect, it } from "vitest";
import {
  DAY_MS,
  HOUR_MS,
  computeCascadeScheduleUpdates,
  computeTimelineBars,
} from "../src/board-timeline.js";
import type { WorkItem } from "../src/work-items.js";

function makeItem(overrides: Partial<WorkItem> & { id: string; number: number }): WorkItem {
  const now = 1_700_000_000_000;
  return {
    projectId: "p1",
    parentItemId: null,
    milestoneId: null,
    originMessageId: null,
    legacyTaskId: null,
    title: `Item ${overrides.number}`,
    descriptionMd: "",
    doneMeans: "",
    itemType: "task",
    status: "planned",
    priority: "p2",
    labels: [],
    phaseName: "",
    ownerMemberId: "m-owner",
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
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("board-timeline Gantt pure calculations", () => {
  it("resolves explicit, estimated, dependency-inferred, standalone ticket, and unscheduled rows", () => {
    const now = 1_700_000_000_000;
    const items: WorkItem[] = [
      makeItem({ id: "i1", number: 1, startAt: now, dueAt: now + 2 * DAY_MS }),
      makeItem({ id: "i2", number: 2, startAt: now + DAY_MS, estimateHours: 16 }), // overlaps i1 -> violated FS
      makeItem({ id: "i3", number: 3 }), // inferred from i1 via FS
      makeItem({ id: "i4", number: 4 }), // completely unscheduled -> tray
      makeItem({ id: "m1", number: 5, isMilestone: true, dueAt: now + 4 * DAY_MS }),
    ];
    const dependencies = [
      { itemId: "i2", dependsOnItemId: "i1", depType: "finish_to_start" as const, lagHours: 0, createdAt: now },
      { itemId: "i3", dependsOnItemId: "i1", depType: "finish_to_start" as const, lagHours: 4, createdAt: now },
    ];
    const tickets = [
      { id: "t-linked", title: "Linked CLI", itemId: "i1", status: "running", providerId: "codex", createdAt: now },
      { id: "t-solo", title: "Solo L1 Ticket", itemId: null, status: "done", providerId: "codex", createdAt: now, endedAt: now + 2 * HOUR_MS },
    ];

    const res = computeTimelineBars({
      projectId: "p1",
      items,
      dependencies,
      tickets,
      nowMs: now,
    });

    const rowById = new Map(res.rows.map((r) => [r.id, r]));
    expect(rowById.get("i1")?.barSource).toBe("explicit");
    expect(rowById.get("i1")?.executions).toHaveLength(1);
    expect(rowById.get("i2")?.barSource).toBe("estimated");
    expect(rowById.get("i2")?.dueAt).toBe(now + 3 * DAY_MS);
    expect(rowById.get("i3")?.barSource).toBe("inferred_dependency");
    expect(rowById.get("i3")?.startAt).toBe(now + 2 * DAY_MS + 4 * HOUR_MS);
    expect(rowById.get("m1")?.isMilestone).toBe(true);
    expect(rowById.get("t-solo")?.kind).toBe("standalone_ticket");
    expect(rowById.get("t-solo")?.canEditSchedule).toBe(false);
    expect(res.unscheduledRows.map((r) => r.id)).toEqual(["i4"]);

    const viol = res.links.find((l) => l.fromItemId === "i1" && l.toItemId === "i2");
    expect(viol?.violated).toBe(true);
    expect(viol?.violationHours).toBeCloseTo(24, 0);
  });

  it("computes topological downstream cascade shifts for FS/blocks edges", () => {
    const now = 1_700_000_000_000;
    const items = [
      { id: "a", startAt: now, dueAt: now + DAY_MS, version: 1 },
      { id: "b", startAt: now + DAY_MS, dueAt: now + 2 * DAY_MS, version: 1 },
      { id: "c", startAt: now + 2 * DAY_MS, dueAt: now + 3 * DAY_MS, version: 1 },
      { id: "d", startAt: now + DAY_MS, dueAt: now + 2 * DAY_MS, version: 1 },
    ];
    const dependencies = [
      { itemId: "b", dependsOnItemId: "a", depType: "finish_to_start" as const },
      { itemId: "c", dependsOnItemId: "b", depType: "blocks" as const },
      { itemId: "d", dependsOnItemId: "a", depType: "relates_to" as const },
    ];

    const shifted = computeCascadeScheduleUpdates({
      items,
      dependencies,
      rootItemId: "a",
      deltaMs: 2 * DAY_MS,
    });
    expect(shifted).toEqual([
      { itemId: "b", startAt: now + 3 * DAY_MS, dueAt: now + 4 * DAY_MS },
      { itemId: "c", startAt: now + 4 * DAY_MS, dueAt: now + 5 * DAY_MS },
    ]);
  });
});
