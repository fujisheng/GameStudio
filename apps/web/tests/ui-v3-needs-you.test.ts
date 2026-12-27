import { describe, expect, it, vi } from "vitest";
import {
  buildNeedsYouQueue,
  buildProjectAttentionMap,
  dedupeNeedsYouItems,
  filterProjectNeedsYouItems,
  filterVisibleNeedsYouItems,
} from "../src/lib/v3/needs-you";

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
