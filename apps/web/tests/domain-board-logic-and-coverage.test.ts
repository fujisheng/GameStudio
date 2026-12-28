import { describe, expect, it, vi } from "vitest";
import type { WorkItem, WorkItemDependency } from "@gamestudio/protocol";
import { computeCriticalPath, DependencyCycleError, resolveWorkItemDurationHours } from "../src/lib/v3/critical-path";
import { formatWorkItemKey, isFocusWorkItem, selectKeyTasks } from "../src/lib/v3/key-tasks";
import { buildNeedsYouQueue, buildProjectAttentionMap, dedupeNeedsYouItems, filterProjectNeedsYouItems, filterVisibleNeedsYouItems } from "../src/lib/v3/needs-you";
import fs from "node:fs";
import path from "node:path";

describe("[ui-v3-critical-path]", () => {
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
});

describe("[ui-v3-key-tasks]", () => {
  const NOW = 1_766_500_000_000;

  const DAY = 86_400_000;

  function makeItem(overrides: Partial<WorkItem> & { id: string; number: number }): WorkItem {
    return {
      projectId: "p-1",
      parentItemId: null,
      milestoneId: null,
      originMessageId: null,
      legacyTaskId: null,
      title: `任务 ${overrides.number}`,
      descriptionMd: "",
      doneMeans: "",
      itemType: "task",
      status: "planned",
      priority: "p2",
      labels: [],
      phaseName: "M1",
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
      estimateHours: 8,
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
      createdAt: NOW - 10 * DAY,
      updatedAt: NOW - DAY,
      ...overrides,
    };
  }

  describe("ui-v3 key-tasks", () => {
    it("formats work item key as WI-<number>", () => {
      expect(formatWorkItemKey({ number: 12 })).toBe("WI-12");
    });

    it("detects focus label in Chinese and English", () => {
      expect(isFocusWorkItem(makeItem({ id: "a", number: 1, labels: ["重点"] }))).toBe(true);
      expect(isFocusWorkItem(makeItem({ id: "b", number: 2, labels: [" Focus "] }))).toBe(true);
      expect(isFocusWorkItem(makeItem({ id: "c", number: 3, labels: ["ui-v3-demo"] }))).toBe(false);
    });

    it("excludes done, canceled, and archived items", () => {
      const items = [
        makeItem({ id: "done", number: 1, status: "done", labels: ["重点"] }),
        makeItem({ id: "canceled", number: 2, status: "canceled", priority: "p0" }),
        makeItem({ id: "archived", number: 3, status: "in_progress", archivedAt: NOW }),
        makeItem({ id: "active", number: 4, status: "planned" }),
      ];
      const selected = selectKeyTasks(items, NOW);
      expect(selected.map((it) => it.id)).toEqual(["active"]);
    });

    it("force-includes focus-labeled items ahead of normal p0 items and ranks by needs_you, priority, status, dueAt, updatedAt", () => {
      const items = [
        makeItem({ id: "p3-focus", number: 1, priority: "p3", status: "planned", labels: ["重点"] }),
        makeItem({ id: "p0-needs", number: 2, priority: "p0", status: "needs_you" }),
        makeItem({ id: "p0-prog-late", number: 3, priority: "p0", status: "in_progress", dueAt: NOW + 5 * DAY }),
        makeItem({ id: "p0-prog-soon", number: 4, priority: "p0", status: "in_progress", dueAt: NOW + 1 * DAY }),
        makeItem({ id: "p1-blocked", number: 5, priority: "p1", status: "blocked" }),
        makeItem({ id: "p2-planned", number: 6, priority: "p2", status: "planned", updatedAt: NOW }),
        makeItem({ id: "p2-older", number: 7, priority: "p2", status: "planned", updatedAt: NOW - 3 * DAY }),
      ];
      const selected = selectKeyTasks(items, NOW, 5);
      expect(selected.map((it) => it.id)).toEqual([
        "p3-focus",
        "p0-needs",
        "p0-prog-soon",
        "p0-prog-late",
        "p1-blocked",
      ]);
    });

    it("supports custom limit and returns empty array for limit <= 0", () => {
      const items = [
        makeItem({ id: "a", number: 1, priority: "p1", dueAt: NOW + DAY }),
        makeItem({ id: "b", number: 2, priority: "p1", dueAt: NOW + 2 * DAY }),
        makeItem({ id: "c", number: 3, priority: "p2" }),
      ];
      expect(selectKeyTasks(items, NOW, 2).map((it) => it.id)).toEqual(["a", "b"]);
      expect(selectKeyTasks(items, NOW, 0)).toEqual([]);
    });

    it("breaks ties by updatedAt descending when dueAt matches or is null", () => {
      const items = [
        makeItem({ id: "old", number: 1, priority: "p1", status: "in_progress", updatedAt: NOW - 2 * DAY }),
        makeItem({ id: "new", number: 2, priority: "p1", status: "in_progress", updatedAt: NOW }),
      ];
      expect(selectKeyTasks(items, NOW, 5).map((it) => it.id)).toEqual(["new", "old"]);
    });
  });
});

describe("[ui-v3-needs-you]", () => {
  describe("UI v3 buildNeedsYouQueue", () => {
    it("merges all sources, deduplicates linked items, sorts by createdAt desc, and wires respond()", async () => {
      const onResolveDispatch = vi.fn().mockResolvedValue(undefined);
      const onAnswerWorkItem = vi.fn().mockResolvedValue(undefined);
      const onDecideEvolution = vi.fn().mockResolvedValue(undefined);
      const onActDelivery = vi.fn().mockResolvedValue(undefined);
      const onDecideProposal = vi.fn().mockResolvedValue(undefined);
      const onDecideGate = vi.fn().mockResolvedValue(undefined);
      const onOpenBlocker = vi.fn();

      const sharedWorkItem = {
        id: "wi-204",
        projectId: "p-star",
        projectName: "星际幸存者",
        number: 204,
        key: "WI-204",
        title: "武器合成公式二选一",
        summary: "影响 M2 数值基线",
        question: "采用哪套公式？",
        options: [
          { id: "opt-a", label: "采用方案 A", description: "高爆发" },
          { id: "opt-b", label: "采用方案 B", description: "续航" },
        ],
        needsYouPayload: {
          question: "采用哪套公式？",
          comment: "影响 M2 数值基线",
          dispatchMessageId: "dm-linked",
          options: [
            { id: "opt-a", label: "采用方案 A" },
            { id: "opt-b", label: "采用方案 B" },
          ],
        },
        status: "needs_you" as const,
        createdAt: 4000,
        updatedAt: 4000,
      };

      const queue = buildNeedsYouQueue({
        dispatchInbox: [
          {
            messageId: "dm-linked",
            projectId: "p-star",
            projectName: "星际幸存者",
            title: "已被工作项关联的决策卡",
            prompt: "应当去重",
            options: [{ id: "x", label: "忽略" }],
            createdAt: 4000,
          },
          {
            messageId: "dm-standalone",
            projectId: "p-mist",
            projectName: "雾岛侦探社",
            title: "码头分支死路处理",
            prompt: "是否补接钥匙条件？",
            options: [
              { id: "y", label: "自动补接" },
              { id: "n", label: "暂缓处理" },
            ],
            createdAt: 5000,
          },
        ],
        workItems: [sharedWorkItem],
        orgInbox: {
          needsYouItems: [sharedWorkItem],
          deliveries: [
            {
              delivery: {
                id: "del-1",
                messageId: "msg-1",
                projectId: "p-mist",
                version: 2,
              },
              projectName: "雾岛侦探社",
              threadTitle: "主线程",
              message: {
                id: "msg-1",
                subject: "提醒",
                bodyMd: "请确认序章光影基线",
                createdAt: 2000,
              },
            },
          ],
          pendingMemberProposals: [
            {
              id: "prop-1",
              projectId: "p-star",
              projectName: "星际幸存者",
              displayName: "音效师谐波",
              purposeMd: "补充战斗打击音效",
              createdAt: 3000,
            },
          ],
        },
        evolution: [
          {
            id: "evo-1",
            projectId: "p-star",
            projectName: "星际幸存者",
            title: "沉淀压测脚本规范",
            summary: "新增自动回归脚本",
            createdAt: 6000,
          },
        ],
        gates: [
          {
            id: "gate-1",
            projectId: "p-ember",
            projectName: "余烬纪元",
            taskTitle: "M3 联机门禁",
            summary: "等待人工审批",
            createdAt: 7000,
          },
        ],
        blockers: [
          {
            id: "blk-1",
            projectId: "p-star",
            projectName: "星际幸存者",
            taskTitle: "Android 签名证书缺失",
            reason: "等待发行方提供证书",
            createdAt: 1000,
          },
        ],
        handlers: {
          resolveDispatch: onResolveDispatch,
          answerWorkItem: onAnswerWorkItem,
          decideEvolution: onDecideEvolution,
          actOrgDelivery: onActDelivery,
          decideMemberProposal: onDecideProposal,
          decideGate: onDecideGate,
          openBlocker: onOpenBlocker,
        },
      });

      // Deduplicated: dm-linked removed, sharedWorkItem kept once -> 6 items total
      expect(queue.map((i) => i.id)).toEqual([
        "gate:gate-1",
        "evolution:evo-1",
        "dispatch:dm-standalone",
        "work_item:wi-204",
        "org_proposal:prop-1",
        "org_message:msg-1",
        "blocker:blk-1",
      ]);

      const wi = queue.find((i) => i.id === "work_item:wi-204")!;
      expect(wi.options.map((o) => o.label)).toEqual(["采用方案 A", "采用方案 B"]);
      expect(wi.options[0]?.tone).toBe("primary");
      await wi.respond("采用方案 A");
      expect(onAnswerWorkItem).toHaveBeenCalledWith("p-star", "wi-204", {
        choice: "采用方案 A",
        freeText: undefined,
      });

      await queue.find((i) => i.id === "dispatch:dm-standalone")!.respond("自动补接", "马上执行");
      expect(onResolveDispatch).toHaveBeenCalledWith("p-mist", "dm-standalone", {
        choice: "自动补接",
        freeText: "马上执行",
      });

      await queue.find((i) => i.id === "evolution:evo-1")!.respond("approve");
      expect(onDecideEvolution).toHaveBeenCalledWith("evo-1", "approve");

      await queue.find((i) => i.id === "org_proposal:prop-1")!.respond("approved");
      expect(onDecideProposal).toHaveBeenCalledWith("p-star", "prop-1", "approved");

      await queue.find((i) => i.id === "org_message:msg-1")!.respond("read");
      expect(onActDelivery).toHaveBeenCalledWith("msg-1", "read", 2);

      await queue.find((i) => i.id === "gate:gate-1")!.respond("approved");
      expect(onDecideGate).toHaveBeenCalledWith("gate-1", "approved");

      await queue.find((i) => i.id === "blocker:blk-1")!.respond("open");
      expect(onOpenBlocker).toHaveBeenCalledWith("p-star", "blk-1");
    });

    it("uses deterministic id tie-break when createdAt timestamps are equal", () => {
      const queue = buildNeedsYouQueue({
        workItems: [
          { id: "wi-a", projectId: "p1", projectName: "A", number: 1, title: "A", createdAt: 5000 },
          { id: "wi-b", projectId: "p1", projectName: "A", number: 2, title: "B", createdAt: 5000 },
        ],
      });
      expect(queue.map((i) => i.id)).toEqual(["work_item:wi-a", "work_item:wi-b"]);
    });

    it("buildProjectAttentionMap unifies work-item needs_you, running, and idle across filtered overview responses", () => {
      const map = buildProjectAttentionMap({
        projects: [{ id: "p-star" }, { id: "p-run" }, { id: "p-tide" }],
        needsYouItems: [
          { projectId: "p-star", source: "work_item" },
          { projectId: "p-star", source: "work_item" },
        ],
        // Suppose globalFilter=running omitted p-star from overviewProjects
        overviewProjects: [
          {
            pulse: { id: "p-run", projectId: "p-run", runningCount: 2, status: "working" },
            runningMembers: [{ memberId: "b1" }],
            needsYouCount: 0,
          },
        ],
        dispatchProjects: [
          { projectId: "p-star", pendingDecisionCount: 0, runningCount: 0, status: "idle" },
          { projectId: "p-tide", pendingDecisionCount: 0, runningCount: 0, status: "idle" },
        ],
      });

      expect(map["p-star"]).toEqual({
        projectId: "p-star",
        needsYouCount: 2,
        hasNeedsYou: true,
        isRunning: false,
        runningCount: 0,
        signal: "waiting_for_user",
      });
      expect(map["p-run"]).toEqual({
        projectId: "p-run",
        needsYouCount: 0,
        hasNeedsYou: false,
        isRunning: true,
        runningCount: 2,
        signal: "running",
      });
      expect(map["p-tide"]).toEqual({
        projectId: "p-tide",
        needsYouCount: 0,
        hasNeedsYou: false,
        isRunning: false,
        runningCount: 0,
        signal: "idle",
      });
    });

    it("deduplicates dispatch decision when work item carries dispatchMessageId", () => {
      const queue = buildNeedsYouQueue({
        workItems: [
          {
            id: "wi-linked",
            projectId: "p-star",
            projectName: "星际幸存者",
            number: 204,
            title: "武器公式",
            needsYouPayload: { dispatchMessageId: "dm-linked" },
            createdAt: 2000,
          },
        ],
        dispatchInbox: [
          {
            messageId: "dm-linked",
            projectId: "p-star",
            projectName: "星际幸存者",
            title: "武器公式卡片",
            createdAt: 2000,
          },
        ],
      });
      expect(queue).toHaveLength(1);
      expect(queue[0]?.id).toBe("work_item:wi-linked");
    });

    it("prefers live dispatchProjects running state over stale overview fallback pulse while preserving active runningMembers", () => {
      const settled = buildProjectAttentionMap({
        projects: [{ id: "p-bg" }],
        overviewProjects: [
          {
            pulse: { id: "p-bg", projectId: "p-bg", runningCount: 1, status: "working" },
            runningMembers: [],
            needsYouCount: 0,
          },
        ],
        dispatchProjects: [
          { projectId: "p-bg", status: "new_outcome", activeWorkersCount: 0, pendingDecisionCount: 0 },
        ],
      });
      expect(settled["p-bg"]).toMatchObject({
        runningCount: 0,
        isRunning: false,
        signal: "idle",
      });

      const withActiveBotTurn = buildProjectAttentionMap({
        projects: [{ id: "p-bg" }],
        overviewProjects: [
          {
            pulse: { id: "p-bg", projectId: "p-bg", runningCount: 1, status: "working" },
            runningMembers: [{ memberId: "bot-1" }],
            needsYouCount: 0,
          },
        ],
        dispatchProjects: [
          { projectId: "p-bg", status: "new_outcome", activeWorkersCount: 0, pendingDecisionCount: 0 },
        ],
      });
      expect(withActiveBotTurn["p-bg"]).toMatchObject({
        runningCount: 1,
        isRunning: true,
        signal: "running",
      });
    });

    it("exports shared dedupe, snooze/pending-hidden filtering, project scoping, and passes taskId to openBlocker", () => {
      const onOpenBlocker = vi.fn();
      const items = buildNeedsYouQueue({
        workItems: [
          {
            id: "wi-1",
            projectId: "p1",
            projectName: "P1",
            number: 1,
            title: "WI1",
            needsYouPayload: { dispatchMessageId: "dm-1" },
            createdAt: 100,
          },
        ],
        dispatchInbox: [
          { messageId: "dm-2", projectId: "p2", projectName: "P2", title: "P2 Dec", createdAt: 200 },
        ],
        evolution: [
          { id: "evo-1", projectId: "p1", title: "Evo", createdAt: 300 },
        ],
        blockers: [
          {
            id: "blk-99",
            taskId: "dag-task-99",
            projectId: "p1",
            projectName: "P1",
            taskTitle: "DAG 阻塞",
            reason: "等待资源",
            createdAt: 50,
          },
        ],
        handlers: { openBlocker: onOpenBlocker },
      });

      items.find((i) => i.id === "blocker:blk-99")!.respond("open");
      expect(onOpenBlocker).toHaveBeenCalledWith("p1", "blk-99", "dag-task-99");

      // Manual duplicate dispatch card removed by dedupeNeedsYouItems
      const withDup = [
        ...items,
        {
          id: "dispatch:dm-1",
          source: "dispatch_decision" as const,
          rawEntityId: "dm-1",
          dispatchMessageId: "dm-1",
          projectId: "p1",
          projectName: "P1",
          title: "Dup",
          summary: "",
          options: [],
          createdAt: 100,
          respond: () => undefined,
        },
      ];
      expect(dedupeNeedsYouItems(withDup).some((i) => i.id === "dispatch:dm-1")).toBe(false);

      // Snoozed and pendingHidden excluded
      expect(
        filterVisibleNeedsYouItems(items, {
          snoozedIds: ["work_item:wi-1"],
          pendingHiddenIds: ["evolution:evo-1"],
        }).map((i) => i.id),
      ).toEqual(["dispatch:dm-2", "blocker:blk-99"]);

      // Project scoping excludes other projects & evolution
      expect(
        filterProjectNeedsYouItems(items, "p1", {
          snoozedIds: ["blocker:blk-99"],
        }).map((i) => i.id),
      ).toEqual(["work_item:wi-1"]);
    });
  });
});

describe("[ui-v3-screen-coverage]", () => {
  const REPO_ROOT = path.resolve(__dirname, "../../..");

  const COVERAGE_PATH = path.join(REPO_ROOT, "docs/qa/ui-v3/screen-coverage.json");

  const PHASES = ["P0", "P1", "P2", "P3", "P4", "P5", "P6", "P7"] as const;

  type Phase = (typeof PHASES)[number];

  const SCREEN_PHASES: ReadonlyArray<Phase> = ["P0", "P1", "P2", "P3", "P4", "P5", "P6"];

  const STATUSES = ["planned", "in_progress", "implemented", "degraded", "merged"] as const;

  type ScreenStatus = (typeof STATUSES)[number];

  const DONE_STATUSES: ReadonlySet<ScreenStatus> = new Set(["implemented", "degraded", "merged"]);

  const EXPECTED_PHASE_COUNTS: Record<string, number> = {
    P0: 1,
    P1: 7,
    P2: 11,
    P3: 12,
    P4: 35,
    P5: 61,
    P6: 97,
  };

  const REQUIRED_FIELDS = [
    "id",
    "title",
    "source",
    "category",
    "platform",
    "theme",
    "file",
    "phase",
    "type",
    "target",
    "gaps",
    "notes",
    "status",
    "evidence",
  ] as const;

  interface CoverageScreen {
    id: string;
    title: string;
    source: "core" | "extended";
    category: string;
    platform: "desktop" | "mobile" | "flow" | string;
    theme: "dark" | "light" | string;
    file: string;
    phase: Phase;
    type: string;
    baseType?: string;
    target: string;
    gaps: string;
    notes: string;
    status: ScreenStatus;
    evidence: string | null;
  }

  interface CoverageDoc {
    schemaVersion: number;
    currentPhase: Phase;
    phaseStatus: "in_progress" | "closed";
    screens: CoverageScreen[];
  }

  function phaseIndex(phase: string): number {
    return PHASES.indexOf(phase as Phase);
  }

  function enforcedPhases(currentPhase: Phase, phaseStatus: CoverageDoc["phaseStatus"]): Phase[] {
    const cur = phaseIndex(currentPhase);
    return SCREEN_PHASES.filter((p) => {
      const idx = phaseIndex(p);
      return idx < cur || (idx === cur && phaseStatus === "closed");
    });
  }

  function collectCoverageViolations(doc: CoverageDoc): string[] {
    const violations: string[] = [];
    const enforced = new Set(enforcedPhases(doc.currentPhase, doc.phaseStatus));
    for (const s of doc.screens) {
      if ((s.status === "degraded" || s.status === "merged") && (!s.gaps?.trim() || !s.notes?.trim())) {
        violations.push(`${s.id}: ${s.status} requires non-empty gaps and notes`);
      }
      if (s.status === "implemented" && !(typeof s.evidence === "string" && s.evidence.trim())) {
        violations.push(`${s.id}: implemented requires evidence`);
      }
      if (enforced.has(s.phase) && !DONE_STATUSES.has(s.status)) {
        violations.push(`${s.id}: phase ${s.phase} <= gate ${doc.currentPhase} but status=${s.status}`);
      }
    }
    return violations;
  }

  function loadCoverage(): CoverageDoc {
    return JSON.parse(fs.readFileSync(COVERAGE_PATH, "utf8")) as CoverageDoc;
  }

  function findDesignDir(): string | null {
    const candidates = [
      process.env.GS_UI_V3_DESIGN_DIR,
      path.join(REPO_ROOT, "artifacts/ui-full-review-v3"),
      "/Volumes/FData/GameStudio/artifacts/ui-full-review-v3",
    ].filter((v): v is string => Boolean(v));
    return candidates.find((dir) => fs.existsSync(path.join(dir, "core"))) ?? null;
  }

  describe("UI v3 screen coverage manifest", () => {
    const doc = loadCoverage();

    it("declares schemaVersion, a valid currentPhase and phaseStatus", () => {
      expect(doc.schemaVersion).toBe(1);
      expect(PHASES).toContain(doc.currentPhase);
      expect(["in_progress", "closed"]).toContain(doc.phaseStatus);
      expect(doc.currentPhase).toBe("P7");
      expect(doc.phaseStatus).toBe("closed");
    });

    it("contains all 224 unique screen ids (core 62 + extended 162)", () => {
      expect(doc.screens).toHaveLength(224);
      const ids = doc.screens.map((s) => s.id);
      expect(new Set(ids).size).toBe(224);
      expect(doc.screens.filter((s) => s.source === "core")).toHaveLength(62);
      expect(doc.screens.filter((s) => s.source === "extended")).toHaveLength(162);
    });

    it("gives every screen the full field set, a consistent SVG path and valid enums", () => {
      for (const s of doc.screens) {
        for (const field of REQUIRED_FIELDS) {
          expect(s, `${s.id} missing ${field}`).toHaveProperty(field);
        }
        expect(s.id).toMatch(/^(core|ext)-[a-z0-9-]+$/);
        expect(s.file).toBe(`${s.source}/${s.id}.svg`);
        expect(SCREEN_PHASES, `${s.id} phase`).toContain(s.phase);
        expect(STATUSES, `${s.id} status`).toContain(s.status);
        // flow = IA 导航流图（参考屏，type D）
        expect(["desktop", "mobile", "flow"], `${s.id} platform`).toContain(s.platform);
        expect(["N", "S", "T", "R", "E", "D"], `${s.id} type`).toContain(s.type);
        expect(["dark", "light"], `${s.id} theme`).toContain(s.theme);
        expect(s.title.trim().length, `${s.id} title`).toBeGreaterThan(0);
      }
    });

    it("keeps the per-phase screen allocation from the implementation plan", () => {
      const counts: Record<string, number> = {};
      for (const s of doc.screens) counts[s.phase] = (counts[s.phase] ?? 0) + 1;
      expect(counts).toEqual(EXPECTED_PHASE_COUNTS);
    });

    it("passes the phase gate: screens at or below the gate are implemented / degraded / merged", () => {
      expect(collectCoverageViolations(doc)).toEqual([]);
    });

    it("matches the source screen-map.json id list when the design artifacts are available", () => {
      const designDir = findDesignDir();
      const screenMapPath = designDir
        ? path.join(path.dirname(designDir), "ui-v3-implementation/screen-map.json")
        : null;
      if (!screenMapPath || !fs.existsSync(screenMapPath)) {
        return; // 设计包不入库：CI/其他机器上跳过对照，仅做结构校验
      }
      const source = JSON.parse(fs.readFileSync(screenMapPath, "utf8")) as Array<{ id: string }>;
      expect(doc.screens.map((s) => s.id).sort()).toEqual(source.map((s) => s.id).sort());
      for (const s of doc.screens) {
        expect(fs.existsSync(path.join(designDir!, s.file)), `${s.file} exists`).toBe(true);
      }
    });
  });

  describe("coverage gate rules (pure function)", () => {
    const base: CoverageScreen = {
      id: "core-x",
      title: "x",
      source: "core",
      category: "c",
      platform: "desktop",
      theme: "dark",
      file: "core/core-x.svg",
      phase: "P1",
      type: "N",
      target: "t",
      gaps: "",
      notes: "",
      status: "planned",
      evidence: null,
    };

    it("does not enforce the current phase while it is in progress", () => {
      expect(enforcedPhases("P0", "in_progress")).toEqual([]);
      expect(enforcedPhases("P0", "closed")).toEqual(["P0"]);
      expect(enforcedPhases("P2", "in_progress")).toEqual(["P0", "P1"]);
      expect(enforcedPhases("P7", "in_progress")).toEqual(SCREEN_PHASES);
    });

    it("flags planned screens in an enforced phase", () => {
      const v = collectCoverageViolations({
        schemaVersion: 1,
        currentPhase: "P2",
        phaseStatus: "in_progress",
        screens: [base],
      });
      expect(v).toEqual(["core-x: phase P1 <= gate P2 but status=planned"]);
    });

    it("requires gaps + notes for degraded/merged and evidence for implemented", () => {
      const v = collectCoverageViolations({
        schemaVersion: 1,
        currentPhase: "P0",
        phaseStatus: "in_progress",
        screens: [
          { ...base, id: "a", status: "degraded", gaps: "G-15", notes: "" },
          { ...base, id: "b", status: "merged", gaps: "", notes: "并入待我拍板" },
          { ...base, id: "c", status: "implemented", evidence: null },
          { ...base, id: "d", status: "implemented", evidence: "artifacts/ui-v3-qa/P1/d.png" },
          { ...base, id: "e", status: "degraded", gaps: "G-15", notes: "扫码后置" },
        ],
      });
      expect(v).toEqual([
        "a: degraded requires non-empty gaps and notes",
        "b: merged requires non-empty gaps and notes",
        "c: implemented requires evidence",
      ]);
    });
  });
});
