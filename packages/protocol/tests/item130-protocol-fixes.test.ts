import { describe, expect, it } from "vitest";
import * as protocol from "../src/index.js";

describe("@gamestudio/protocol Item 130 generic fixes", () => {
  it("P1-5: projects honest initial WorkItem state strictly from ticket status", () => {
    const projectFn = (
      protocol as unknown as {
        projectWorkItemInitialStateFromTicketStatus?: (status: string | null | undefined) => {
          status: string;
          lifecycleStage: string;
          progressPct: number;
          isActivelyRunning: boolean;
        };
      }
    ).projectWorkItemInitialStateFromTicketStatus;

    expect(typeof projectFn).toBe("function");
    for (const waitingStatus of [
      "waiting_deps",
      "waiting_dependencies",
      "queued",
      "waiting_schedule",
      "waiting_executor",
    ]) {
      expect(projectFn!(waitingStatus)).toEqual({
        status: "planned",
        lifecycleStage: "planning",
        progressPct: 0,
        isActivelyRunning: false,
      });
    }
    for (const activeStatus of ["running", "starting", "preparing", "verifying"]) {
      expect(projectFn!(activeStatus)).toEqual({
        status: "in_progress",
        lifecycleStage: "executing",
        progressPct: 10,
        isActivelyRunning: true,
      });
    }
  });

  it("P2-5: maps waiting/expanded statuses to Chinese and deduplicates role labels in summary reference cards", () => {
    const formatFn = (
      protocol as unknown as {
        formatStatusLabelShort?: (status: string) => string;
      }
    ).formatStatusLabelShort;
    expect(typeof formatFn).toBe("function");
    expect(formatFn!("waiting_deps")).toBe("等待前置");
    expect(formatFn!("waiting_dependencies")).toBe("等待前置");
    expect(formatFn!("waiting_schedule")).toBe("排队中");
    expect(formatFn!("waiting_executor")).toBe("等待执行");
    expect(formatFn!("expanded")).toBe("已展开");
    expect(formatFn!("planned")).toBe("计划中");
    expect(formatFn!("in_review")).toBe("待审阅");

    const cleaned = protocol.sanitizeTaskArtifactSummary(
      "[探索方案 plan-c1e03f95 展开工单 | 目标: 实现核心引擎] 完成无 DOM 纯逻辑引擎",
    );
    expect(cleaned).not.toContain("探索方案 plan-c1e03f95");
    expect(cleaned).toContain("完成无 DOM 纯逻辑引擎");

    const vm = protocol.buildTaskArtifactViewModel({
      projectId: "p1",
      detail: {
        item: {
          id: "wi-1",
          projectId: "p1",
          number: 11,
          parentItemId: null,
          milestoneId: null,
          originMessageId: null,
          legacyTaskId: null,
          title: "质量验收",
          descriptionMd: "",
          doneMeans: "",
          itemType: "qa",
          status: "in_progress",
          lifecycleStage: "executing",
          priority: "p2",
          labels: [],
          phaseName: "",
          ownerMemberId: "mem-1",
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
          progressPct: 20,
          progressMode: "auto_tickets",
          waitingNote: null,
          waitingWakeRef: null,
          checkbackAt: null,
          blockedReason: null,
          reviewPolicy: "require_review",
          version: 1,
          createdAt: 1,
          updatedAt: 1,
          archivedAt: null,
        },
        checklists: [],
        dependencies: [],
        dependents: [],
        watcherIds: [],
        events: [],
        links: [],
        linkedTickets: [
          {
            id: "tkt-qa-1",
            title: "独立 QA 回归",
            status: "waiting_deps",
            ticketStatus: "waiting_deps",
            roleLabel: "质量验收工程师",
            updatedAt: 1,
          },
          {
            id: "tkt-dev-2",
            title: "实现核心逻辑",
            status: "queued",
            ticketStatus: "queued",
            roleLabel: "前端工程师",
            updatedAt: 1,
          },
        ],
        linkedReports: [],
        linkedExplorePlans: [
          {
            id: "plan-1",
            title: "设计方案",
            summary: "[探索方案 plan-1 展开工单 | 目标: 验证] 方案摘要",
            status: "expanded",
            updatedAt: 1,
          },
        ],
      },
    } as never);

    expect(vm.consolidatedSummary).not.toBeNull();
    const qaCard = vm.consolidatedSummary!.referenceCards.find((c) =>
      c.title.includes("独立 QA 回归"),
    );
    expect(qaCard).toBeDefined();
    expect(qaCard!.statusLabel).toBe("等待前置");
    expect(qaCard!.oneLineMetrics).not.toContain("质量验收工程师 · 质量验收工程师");
    const planCard = vm.consolidatedSummary!.referenceCards.find((c) =>
      c.title.includes("设计方案"),
    );
    expect(planCard).toBeDefined();
    expect(planCard!.statusLabel).toBe("已展开");
  });

  it("P1-2: validates new global coordinator team tool schemas", () => {
    const mod = protocol as unknown as {
      GlobalCoordListMemberTemplatesArgsSchema?: { parse: (v: unknown) => unknown };
      GlobalCoordAddProjectMemberArgsSchema?: { parse: (v: unknown) => unknown };
      GlobalCoordBootstrapTeamArgsSchema?: { safeParse: (v: unknown) => { success: boolean } };
    };
    expect(mod.GlobalCoordListMemberTemplatesArgsSchema).toBeDefined();
    expect(mod.GlobalCoordAddProjectMemberArgsSchema).toBeDefined();
    expect(mod.GlobalCoordBootstrapTeamArgsSchema).toBeDefined();

    expect(
      mod.GlobalCoordListMemberTemplatesArgsSchema!.parse({
        projectId: "p1",
        kind: "bot",
      }),
    ).toEqual({ projectId: "p1", kind: "bot" });

    expect(
      mod.GlobalCoordAddProjectMemberArgsSchema!.parse({
        projectId: "p1",
        templateIdOrSlug: "tpl-designer",
        displayName: "策划助手",
        orgRole: "member",
      }),
    ).toMatchObject({
      projectId: "p1",
      templateIdOrSlug: "tpl-designer",
    });

    expect(
      mod.GlobalCoordBootstrapTeamArgsSchema!.safeParse({ projectId: "p1" }).success,
    ).toBe(false);
    expect(
      mod.GlobalCoordBootstrapTeamArgsSchema!.safeParse({
        projectId: "p1",
        orgTemplateSlug: "starter-solo",
      }).success,
    ).toBe(true);
  });

  it("P2-7: normalizes work item priorities across case and semantic aliases", () => {
    const normalizeFn = (
      protocol as unknown as {
        normalizeWorkItemPriority?: (raw: unknown) => string | undefined;
      }
    ).normalizeWorkItemPriority;
    expect(typeof normalizeFn).toBe("function");
    expect(normalizeFn!("urgent")).toBe("p0");
    expect(normalizeFn!("CRITICAL")).toBe("p0");
    expect(normalizeFn!("P0")).toBe("p0");
    expect(normalizeFn!("high")).toBe("p1");
    expect(normalizeFn!("P1")).toBe("p1");
    expect(normalizeFn!("medium")).toBe("p2");
    expect(normalizeFn!("NORMAL")).toBe("p2");
    expect(normalizeFn!("low")).toBe("p3");
    expect(normalizeFn!("P3")).toBe("p3");

    expect(
      protocol.CreateWorkItemInputSchema.parse({ title: "T", priority: "high" }).priority,
    ).toBe("p1");
    expect(
      protocol.OrgUpdateWorkItemInputSchema.parse({
        itemId: "wi-1",
        expectedVersion: 1,
        priority: "urgent",
      }).priority,
    ).toBe("p0");
    expect(
      protocol.CreateWorkItemInputSchema.safeParse({ title: "T", priority: "bogus" }).success,
    ).toBe(false);
  });
});
