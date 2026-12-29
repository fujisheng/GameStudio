import { describe, expect, it } from "vitest";
import {
  deriveTaskLifecycleStage,
  detectWorkItemDependencyCycle,
  evaluateWorkItemHealth,
  mapWorkItemToKanbanColumn,
  projectBoardWorkEntries,
  rollupWorkItemProgress,
  TransitionWorkItemInputSchema,
  validateWorkItemTransition,
  type WorkItem,
} from "../src/work-items.js";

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
    doneMeans: "完成验收",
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

describe("work-items protocol pure helpers", () => {
  it("enforces state transition guards for waiting, blocked, done with active tickets, and canceled", () => {
    expect(validateWorkItemTransition({ from: "planned", to: "in_progress" }).allowed).toBe(true);
    expect(validateWorkItemTransition({ from: "done", to: "canceled" }).allowed).toBe(false);
    expect(validateWorkItemTransition({ from: "in_progress", to: "waiting" }).code).toBe(
      "ITEM_WAITING_REQUIRES_NOTE",
    );
    expect(
      validateWorkItemTransition({
        from: "in_progress",
        to: "waiting",
        waitingNote: "等美术确认",
        hasActiveTickets: true,
      }).code,
    ).toBe("ITEM_ACTIVE_TICKETS_BLOCK_WAITING");
    expect(
      validateWorkItemTransition({
        from: "in_progress",
        to: "waiting",
        waitingNote: "等外部接口",
      }).allowed,
    ).toBe(true);
    expect(
      validateWorkItemTransition({
        from: "in_progress",
        to: "done",
        hasActiveTickets: true,
      }).code,
    ).toBe("ITEM_ACTIVE_TICKETS_BLOCK_CLOSE");
    expect(
      validateWorkItemTransition({
        from: "in_progress",
        to: "done",
        hasActiveTickets: true,
        force: true,
        reason: "已在外部合入",
      }).allowed,
    ).toBe(true);
    expect(validateWorkItemTransition({ from: "planned", to: "canceled" }).code).toBe(
      "ITEM_CANCEL_REQUIRES_REASON",
    );
  });

  it("detects dependency cycles via DFS", () => {
    const edges = [
      { itemId: "b", dependsOnItemId: "a" },
      { itemId: "c", dependsOnItemId: "b" },
    ];
    expect(detectWorkItemDependencyCycle(edges, "a", "a")).toBe(true);
    expect(detectWorkItemDependencyCycle(edges, "a", "c")).toBe(true);
    expect(detectWorkItemDependencyCycle(edges, "d", "c")).toBe(false);
  });

  it("rolls up progress across manual, auto_subtasks, and auto_tickets modes", () => {
    expect(
      rollupWorkItemProgress({ status: "done", progressMode: "manual", progressPct: 10 }),
    ).toBe(100);
    expect(
      rollupWorkItemProgress({
        status: "in_progress",
        progressMode: "auto_subtasks",
        progressPct: 0,
        checklists: [{ isDone: true }, { isDone: false }, { isDone: true }, { isDone: false }],
      }),
    ).toBe(50);
    expect(
      rollupWorkItemProgress({
        status: "in_progress",
        progressMode: "auto_tickets",
        progressPct: 0,
        linkedTickets: [{ status: "done" }, { status: "running" }],
      }),
    ).toBe(75);
  });

  it("projects mutually exclusive BoardWorkEntry cards with zero duplicates (OD-3)", () => {
    const items = [
      makeItem({ id: "wi-1", number: 1, legacyTaskId: "dag-1" }),
      makeItem({ id: "wi-2", number: 2 }),
    ];
    const jobs = [
      { id: "job-linked", itemId: "wi-1" },
      { id: "job-linked-via-table", itemId: null },
      { id: "job-standalone", itemId: null },
    ];
    const dagTasks = [
      { id: "dag-1" },
      { id: "dag-legacy" },
    ];
    const links = new Map([["wi-2", ["job-linked-via-table"]]]);

    const collapsed = projectBoardWorkEntries({
      workItems: items,
      jobs,
      dagTasks,
      linkedTicketIdsByItemId: links,
      expandLinkedTickets: false,
    });
    expect(collapsed.map((e) => `${e.kind}:${e.id}`)).toEqual([
      "work_item:wi-1",
      "work_item:wi-2",
      "standalone_ticket:job-standalone",
      "legacy_dag_task:dag-legacy",
    ]);
    const wi1 = collapsed[0]!;
    expect(wi1.kind === "work_item" && wi1.linkedTickets.map((j) => j.id)).toEqual(["job-linked"]);
    const wi2 = collapsed[1]!;
    expect(wi2.kind === "work_item" && wi2.linkedTickets.map((j) => j.id)).toEqual([
      "job-linked-via-table",
    ]);

    // Troubleshooting toggle expands linked tickets alongside item cards
    const expanded = projectBoardWorkEntries({
      workItems: items,
      jobs,
      dagTasks,
      linkedTicketIdsByItemId: links,
      expandLinkedTickets: true,
    });
    expect(expanded.filter((e) => e.kind === "standalone_ticket")).toHaveLength(3);
  });

  it("maps statuses to kanban columns and computes health flags", () => {
    const now = 1_700_000_000_000;
    expect(mapWorkItemToKanbanColumn({ status: "planned" })).toBe("queued");
    expect(mapWorkItemToKanbanColumn({ status: "in_progress" })).toBe("running");
    expect(mapWorkItemToKanbanColumn({ status: "needs_you" })).toBe("attention");
    expect(mapWorkItemToKanbanColumn({ status: "waiting" })).toBe("attention");
    expect(mapWorkItemToKanbanColumn({ status: "canceled" })).toBe("done");

    expect(
      evaluateWorkItemHealth(
        { status: "in_progress", startAt: now - 10_000, dueAt: now - 1000, progressPct: 20, isMilestone: false },
        now,
      ),
    ).toContain("overdue");
    expect(
      evaluateWorkItemHealth(
        { status: "planned", startAt: null, dueAt: null, progressPct: 0, isMilestone: false },
        now,
      ),
    ).toContain("unscheduled");
  });

  it("derives 5-stage lifecycle, exception states, canceled/cancelled spelling, and orthogonal needsYou", () => {
    expect(deriveTaskLifecycleStage({ status: "planned" })).toEqual({
      stage: "backlog",
      exception: "none",
      needsYou: false,
      needsYouReason: null,
      completedStepIndex: 0,
    });
    expect(
      deriveTaskLifecycleStage({
        status: "planned",
        explorePlans: [{ status: "ready" }],
      }),
    ).toMatchObject({ stage: "planning", completedStepIndex: 1 });
    expect(
      deriveTaskLifecycleStage({
        status: "in_progress",
        linkedTickets: [{ status: "running", ticketStatus: "running" }],
      }),
    ).toMatchObject({ stage: "executing", exception: "none", completedStepIndex: 2 });
    expect(
      deriveTaskLifecycleStage({
        status: "in_progress",
        linkedTickets: [{ status: "running", ticketStatus: "merge_blocked" }],
      }),
    ).toMatchObject({
      stage: "reviewing",
      needsYou: true,
      needsYouReason: "合并待人工审批",
      completedStepIndex: 3,
    });
    expect(
      deriveTaskLifecycleStage({
        status: "in_progress",
        linkedTickets: [{ status: "running", ticketStatus: "waiting_human" }],
      }),
    ).toMatchObject({
      stage: "executing",
      needsYou: true,
      needsYouReason: "Worker 请求人工确认",
    });
    expect(
      deriveTaskLifecycleStage({
        status: "in_progress",
        linkedTickets: [{ status: "done", ticketStatus: "merged", hasReport: true }],
      }),
    ).toMatchObject({ stage: "reviewing", completedStepIndex: 3 });
    expect(
      deriveTaskLifecycleStage({
        status: "in_progress",
        lifecycleStage: "reviewing",
        linkedTickets: [{ status: "running", ticketStatus: "running" }],
      }),
    ).toMatchObject({ stage: "reviewing" });
    expect(
      deriveTaskLifecycleStage({
        status: "in_progress",
        linkedTickets: [{ status: "failed", ticketStatus: "failed" }],
      }),
    ).toMatchObject({ stage: "executing", exception: "failed" });
    expect(
      deriveTaskLifecycleStage({
        status: "blocked",
        actualStartAt: 123,
      }),
    ).toMatchObject({ stage: "executing", exception: "blocked" });
    expect(
      deriveTaskLifecycleStage({
        status: "needs_you",
        needsYouPayload: { question: "选方案 A 还是 B？" },
      }),
    ).toMatchObject({
      stage: "backlog",
      needsYou: true,
      needsYouReason: "选方案 A 还是 B？",
    });
    expect(deriveTaskLifecycleStage({ legacyTaskStatus: "cancelled" })).toMatchObject({
      stage: "completed",
      exception: "canceled",
      needsYou: false,
      completedStepIndex: 4,
    });
    expect(deriveTaskLifecycleStage({ status: "canceled" })).toMatchObject({
      stage: "completed",
      exception: "canceled",
      needsYou: false,
    });
    expect(deriveTaskLifecycleStage({ status: "done" })).toMatchObject({
      stage: "completed",
      exception: "none",
      needsYou: false,
      completedStepIndex: 4,
    });
    expect(
      rollupWorkItemProgress({
        status: "in_progress",
        progressMode: "auto_tickets",
        progressPct: 0,
        lifecycleStage: "reviewing",
        linkedTickets: [{ status: "merged" }],
      }),
    ).toBe(95);
    expect(
      rollupWorkItemProgress({
        status: "in_progress",
        progressMode: "auto_tickets",
        progressPct: 0,
        lifecycleStage: "executing",
        linkedTickets: [{ status: "merged" }],
      }),
    ).toBe(90);
    expect(
      deriveTaskLifecycleStage({
        status: "in_progress",
        lifecycleStage: "executing",
        linkedTickets: [{ status: "done", ticketStatus: "merged", hasReport: true }],
      }),
    ).toMatchObject({ stage: "executing", completedStepIndex: 2 });
    expect(
      TransitionWorkItemInputSchema.parse({
        expectedVersion: 1,
        toStatus: "in_review",
      }),
    ).toEqual({
      expectedVersion: 1,
      toStatus: "in_progress",
      lifecycleStage: "reviewing",
    });
  });
});
