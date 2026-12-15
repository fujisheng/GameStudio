import { describe, expect, it } from "vitest";
import {
  AnyCoordinatorMessageChannelSchema,
  CoordinatorBoundaryAuditResultSchema,
  CoordinatorMessageChannelSchema,
  GlobalCoordCreateProjectArgsSchema,
  GlobalCoordGetTicketReportArgsSchema,
  GlobalCoordListCapabilitiesArgsSchema,
  GlobalCoordRequestStatusArgsSchema,
  GlobalCoordRetryTicketArgsSchema,
  GlobalCoordUpdateProjectStatusArgsSchema,
  GlobalCoordinatorMessageChannelSchema,
  GlobalRouteDecisionItemSchema,
  STUDIO_GLOBAL_SCOPE_ID,
  SendGlobalDispatchMessageSchema,
  ServerToWebEventSchema,
  StudioGlobalBoardQuerySchema,
  StudioGlobalBoardResponseSchema,
  auditCoordinatorBoundary,
  formatCoordinatorBoundaryRejection,
} from "../src/index.js";

describe("@gamestudio/protocol studio global dispatch & board contracts (TDD)", () => {
  it("exports STUDIO_GLOBAL_SCOPE_ID and validates SendGlobalDispatchMessageSchema", () => {
    expect(STUDIO_GLOBAL_SCOPE_ID).toBe("__studio_global__");

    const parsed = SendGlobalDispatchMessageSchema.parse({
      text: "  为两个项目同时派发任务  ",
      targetProjectIds: ["proj-a", "proj-b", "proj-a"],
      attachmentIds: ["att-1", "att-1"],
    });
    expect(parsed.text).toBe("为两个项目同时派发任务");
    expect(parsed.targetProjectIds).toEqual(["proj-a", "proj-b"]);
    expect(parsed.attachmentIds).toEqual(["att-1"]);

    expect(() =>
      SendGlobalDispatchMessageSchema.parse({
        text: "   ",
        targetProjectIds: ["proj-a"],
        attachmentIds: [],
      }),
    ).toThrow();
  });

  it("validates StudioGlobalBoardQuerySchema and StudioGlobalBoardResponseSchema", () => {
    const query = StudioGlobalBoardQuerySchema.parse({
      status: "active",
      q: "战斗",
      includeRecentDone: "true",
      recentDoneLimit: "3",
      limit: "20",
    });
    expect(query.status).toBe("active");
    expect(query.includeRecentDone).toBe(true);
    expect(query.recentDoneLimit).toBe(3);
    expect(query.limit).toBe(20);

    const now = Date.now();
    const board = StudioGlobalBoardResponseSchema.parse({
      generatedAt: now,
      capacity: { used: 1, max: 3, queued: 1 },
      projects: [
        {
          projectId: "proj-a",
          projectName: "ProjectAlpha",
          slug: "project-alpha",
          engineType: "web",
          status: "working",
          activeGoal: "完成战斗打击感",
          latestDigest: "1 个工单正在推进",
          repoPath: "/tmp/alpha",
          runningCount: 1,
          queuedCount: 0,
          attentionCount: 0,
          doneTodayCount: 1,
          doneCount: 1,
          totalCount: 2,
          reportCount: 1,
          updatedAt: now,
        },
      ],
      tasks: [
        {
          id: "tkt-1",
          projectId: "proj-a",
          projectName: "ProjectAlpha",
          projectSlug: "project-alpha",
          title: "增加连击音效",
          roleLabel: "音频",
          taskType: "art_audio",
          status: "running",
          ticketStatus: "running",
          originScope: "studio_global",
          originGlobalMessageId: "gmsg-1",
          agentId: "opencode2",
          modelId: "glm-5",
          effectiveModelLabel: "glm-5",
          modelTier: "t2",
          livePhase: "tool_running",
          liveToolTitle: "npm test",
          blockedReason: null,
          lastError: null,
          resultSummary: null,
          hasReport: false,
          reportSummary: null,
          isStale: false,
          staleReason: null,
          createdAt: now - 10_000,
          updatedAt: now,
          finishedAt: null,
        },
      ],
      recentReports: [
        {
          taskId: "tkt-0",
          projectId: "proj-a",
          projectName: "ProjectAlpha",
          projectSlug: "project-alpha",
          title: "基建搭建",
          roleLabel: "开发",
          status: "done",
          source: "structured",
          executiveSummary: "已完成核心框架搭建并通过单测",
          decisionsCount: 2,
          technicalChoicesCount: 1,
          completenessScore: 5,
          completenessTotal: 5,
          updatedAt: now - 1000,
          finishedAt: now - 1000,
        },
      ],
      totals: {
        projectCount: 1,
        activeProjectCount: 1,
        runningCount: 1,
        queuedCount: 0,
        attentionCount: 0,
        doneTodayCount: 1,
        reportCount: 1,
      },
    });
    expect(board.tasks[0]?.originScope).toBe("studio_global");
    expect(board.recentReports[0]?.completenessScore).toBe(5);
  });

  it("validates GlobalRouteDecisionItemSchema with required projectId for accept/attach/stop", () => {
    const acceptItem = GlobalRouteDecisionItemSchema.parse({
      kind: "accept",
      triggerId: "gmsg-1",
      projectId: "proj-a",
      title: "修复音频加载",
      mandate: "具体技术方案由 Worker 自主设计。",
    });
    expect(acceptItem.kind).toBe("accept");

    expect(() =>
      GlobalRouteDecisionItemSchema.parse({
        kind: "accept",
        triggerId: "gmsg-1",
        title: "缺少项目ID",
        mandate: "测试",
      }),
    ).toThrow();
  });

  it("enforces Superintend role boundary across all 6 global coordinator channels without breaking legacy channel enum", () => {
    // Preserve exact legacy channel enum options
    expect(CoordinatorMessageChannelSchema.options).toEqual([
      "coord_reply",
      "coord_route_mandate",
      "coord_route_attach",
      "coord_ask_user",
      "coord_note",
      "coord_raw_fallback",
    ]);
    expect(GlobalCoordinatorMessageChannelSchema.options).toEqual([
      "global_coord_reply",
      "global_coord_route_mandate",
      "global_coord_route_attach",
      "global_coord_ask_user",
      "global_coord_note",
      "global_coord_raw_fallback",
    ]);
    expect(AnyCoordinatorMessageChannelSchema.parse("global_coord_reply")).toBe(
      "global_coord_reply",
    );

    const channels = GlobalCoordinatorMessageChannelSchema.options;
    for (const channel of channels) {
      const rejected = CoordinatorBoundaryAuditResultSchema.parse(
        auditCoordinatorBoundary({
          channel,
          text: "初步方案思路：通过 客户端 -> Relay 中转网关 -> 本地 Agent 的双工 WebSocket 拓扑，步骤1搭建网关，步骤2实现鉴权。",
        }),
      );
      expect(rejected.allowed, `channel ${channel} must block solutions`).toBe(false);
      expect(formatCoordinatorBoundaryRejection(rejected)).toContain(
        "COORDINATOR_BOUNDARY_VIOLATION",
      );
    }

    // Verbatim producer texts exemption works on global mandate/attach/note
    const producerText = "帮我梳理 客户端 -> Relay 网关 -> 本地服务 这段话并派单评估";
    const allowedMandate = auditCoordinatorBoundary({
      channel: "global_coord_route_mandate",
      text: `制作人诉求：${producerText}\n具体技术方案与实现路径由 Worker 自主设计。`,
      producerTexts: [producerText],
    });
    expect(allowedMandate.allowed).toBe(true);
  });

  it("parses studio_dispatch.updated WebSocket event in ServerToWebEventSchema", () => {
    const ev = ServerToWebEventSchema.parse({
      type: "studio_dispatch.updated",
      scope: "global",
      affectedProjectIds: ["proj-a", "proj-b"],
      ts: Date.now(),
    });
    expect(ev.type).toBe("studio_dispatch.updated");
    if (ev.type === "studio_dispatch.updated") {
      expect(ev.affectedProjectIds).toEqual(["proj-a", "proj-b"]);
    }
  });

  it("validates new global coordinator tool Zod schemas", () => {
    const createProj = GlobalCoordCreateProjectArgsSchema.parse({
      name: "星尘方块",
      idea: "极简森林主题休闲消除游戏",
    });
    expect(createProj.engineType).toBe("web");
    expect(createProj.autoStart).toBe(false);
    expect(() =>
      GlobalCoordCreateProjectArgsSchema.parse({ name: "  ", idea: "test" }),
    ).toThrow();

    const updateStatus = GlobalCoordUpdateProjectStatusArgsSchema.parse({
      projectId: "proj-a",
      status: "paused",
      reason: "制作人暂停",
    });
    expect(updateStatus.status).toBe("paused");
    expect(() =>
      GlobalCoordUpdateProjectStatusArgsSchema.parse({
        projectId: "proj-a",
        status: "deleted",
      }),
    ).toThrow();

    expect(
      GlobalCoordGetTicketReportArgsSchema.parse({
        projectId: "proj-a",
        ticketId: "tkt-1",
      }),
    ).toEqual({ projectId: "proj-a", ticketId: "tkt-1" });

    expect(
      GlobalCoordListCapabilitiesArgsSchema.parse({
        category: "design",
        limit: 20,
      }),
    ).toEqual({ category: "design", limit: 20 });

    expect(
      GlobalCoordRetryTicketArgsSchema.parse({
        projectId: "proj-a",
        ticketId: "tkt-1",
      }),
    ).toEqual({ projectId: "proj-a", ticketId: "tkt-1" });

    expect(
      GlobalCoordRequestStatusArgsSchema.parse({
        projectId: "proj-a",
        ticketId: "tkt-1",
      }),
    ).toEqual({ projectId: "proj-a", ticketId: "tkt-1" });
  });

  it("blocks unstructured fallback solution essays like screenshot pattern while allowing status relays", () => {
    const screenshotCases = [
      {
        channel: "global_coord_raw_fallback" as const,
        text: "协调器工具依然处于不可用状态，下面先给你竞争力分析和复刻方案。",
      },
      {
        channel: "global_coord_reply" as const,
        text: "复刻方案：先做核心消除玩法，再补 meta 与商业化。",
      },
      {
        channel: "global_coord_raw_fallback" as const,
        text: "下面先整理一份竞争力分析给你参考。",
      },
    ];
    for (const c of screenshotCases) {
      const res = auditCoordinatorBoundary(c);
      expect(res.allowed, `Expected blocked for: ${c.text}`).toBe(false);
    }

    const validRelay = auditCoordinatorBoundary({
      channel: "global_coord_reply",
      text: "已创建项目「星尘方块」并派发工单 [tkt-123]（策划），方案由目标项目 Worker 自主设计。",
    });
    expect(validRelay.allowed).toBe(true);
  });
});
