import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ServerToWebEventSchema, type ServerToWebEvent } from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import {
  AcpBotDriver,
  type BotDriver,
  type BotDriverTurnRequest,
  type BotDriverTurnResult,
} from "../src/org/bot-turn-runner.js";
import { isDroppableEvent } from "../src/realtime/ws-hub.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  "/Volumes/FData/MacStorage/Temporary/gamestudio";

async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 5000,
  label = "condition",
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

class ScriptableBotDriver implements BotDriver {
  readonly driverName = "scriptable-bot-item107";
  calls: BotDriverTurnRequest[] = [];
  handler?: (req: BotDriverTurnRequest, callIndex: number) => Promise<BotDriverTurnResult>;

  async executeTurn(req: BotDriverTurnRequest): Promise<BotDriverTurnResult> {
    const idx = this.calls.length;
    this.calls.push(req);
    if (this.handler) {
      return this.handler(req, idx);
    }
    return {
      outputText: "NO_REPLY",
      driverName: this.driverName,
      providerId: "fake",
      modelId: "fake-light",
      inputTokens: 40,
      outputTokens: 10,
      totalTokens: 50,
      estimatedCostUsd: 0.001,
    };
  }
}

describe("Item 107: bot streaming deltas, DM isolation, lazy missions, local dateKey & thread mark-read", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootServer(botDriver?: ScriptableBotDriver) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-item107-"));
    const ws = path.join(tmp, "ws");
    fs.mkdirSync(ws, { recursive: true });
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));

    const fakeBot = botDriver ?? new ScriptableBotDriver();
    const fakeAcp = new FakeAcpDriver();

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: tmp,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "item107-secret-0123456789abcdef012345",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      {
        runtimeDriver: fakeAcp,
        botDriver: fakeBot,
        deferBackgroundStart: false,
      },
    );
    cleanups.push(() => server.close());

    const login = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "admin", password: "admin-password-123" },
    });
    expect(login.statusCode).toBe(200);
    const adminCookie = String(login.headers["set-cookie"] ?? "").split(";")[0]!;
    const adminMemberId = login.json().memberId as string;
    const adminUserId = login.json().user.id as string;

    const pRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie: adminCookie },
      payload: {
        slug: `i107-${Math.random().toString(36).slice(2, 7)}`,
        name: "Item107 Test",
        engineType: "web",
        orgTemplateSlug: "starter-solo",
      },
    });
    expect(pRes.statusCode).toBe(201);
    const projectId = pRes.json().project.id as string;
    server.db
      .prepare(
        "INSERT OR IGNORE INTO project_dispatch_threads (project_id, orca_repo_path, status, created_at, updated_at) VALUES (?, ?, 'idle', ?, ?)",
      )
      .run(projectId, ws, Date.now(), Date.now());
    server.db
      .prepare("UPDATE project_dispatch_threads SET orca_repo_path = ? WHERE project_id = ?")
      .run(ws, projectId);

    const director = server.ctx.memberProfileService.getProjectDirectorMember(projectId)!;
    const homeThread = server.ctx.orgMessageBus.ensureHomeThread(
      projectId,
      director.memberId,
      director.displayName || "项目主管",
    );

    const webEvents: Array<{ projectId: string | null; ev: ServerToWebEvent }> = [];
    const userEvents: Array<{ userId: string; ev: ServerToWebEvent }> = [];
    const origWeb = server.wsHub.broadcastToWeb.bind(server.wsHub);
    const origUser = server.wsHub.broadcastToUser.bind(server.wsHub);
    vi.spyOn(server.wsHub, "broadcastToWeb").mockImplementation((pid, ev) => {
      if (ev.type === "bot_turn.updated" || (ev as { type: string }).type === "bot_turn.delta") {
        expect(ServerToWebEventSchema.safeParse(ev).success).toBe(true);
      }
      webEvents.push({ projectId: pid, ev });
      return origWeb(pid, ev);
    });
    vi.spyOn(server.wsHub, "broadcastToUser").mockImplementation((uid, ev) => {
      if (ev.type === "bot_turn.updated" || (ev as { type: string }).type === "bot_turn.delta") {
        expect(ServerToWebEventSchema.safeParse(ev).success).toBe(true);
      }
      userEvents.push({ userId: uid, ev });
      return origUser(uid, ev);
    });

    return {
      server,
      fakeBot,
      adminCookie,
      adminMemberId,
      adminUserId,
      projectId,
      director,
      homeThread,
      webEvents,
      userEvents,
    };
  }

  it("A1: throttles & redacts bot_turn.delta text chunks, suppresses NO_REPLY prefix flicker via reset, and emits anonymous tool status", async () => {
    const fakeBot = new ScriptableBotDriver();
    const { server, adminCookie, projectId, director, homeThread, webEvents } = await bootServer(fakeBot);

    fakeBot.handler = async (req) => {
      expect(typeof req.onUpdate).toBe("function");
      req.onUpdate?.({
        sessionId: "sess-1",
        type: "agent_message_chunk",
        text: "前导说明内容足够长以越过十二字符缓冲 ",
      });
      req.onUpdate?.({
        sessionId: "sess-1",
        type: "agent_message_chunk",
        text: "api_key=sk-live-secret1234567890abcd",
      });
      await new Promise((r) => setTimeout(r, 90));
      return {
        outputText: "前导说明内容足够长以越过十二字符缓冲 api_key=[REDACTED_API_KEY]",
        driverName: fakeBot.driverName,
        providerId: "fake",
        modelId: "fake-light",
        totalTokens: 80,
        estimatedCostUsd: 0.001,
      };
    };

    const post1 = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${homeThread.id}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "chat", bodyMd: "你现在能做什么事？可以调用的工具有哪些？" },
    });
    expect(post1.statusCode).toBe(201);
    const msgId1 = post1.json().message.id as string;

    await waitUntil(() => {
      const turn = server.ctx.botTurnRunner
        .listMemberTurns(projectId, director.memberId)
        .find((t) => t.triggerMessageId === msgId1);
      return turn?.status === "completed";
    }, 5000, "streaming turn completion");

    const deltas1 = webEvents
      .map((e) => e.ev)
      .filter(
        (ev): ev is Extract<ServerToWebEvent, { type: "bot_turn.delta" }> =>
          ev.type === "bot_turn.delta" && ev.threadId === homeThread.id,
      );
    const textDeltas = deltas1.filter((d) => d.kind === "text");
    expect(textDeltas.length).toBeGreaterThanOrEqual(1);
    const joined = textDeltas.map((d) => d.textDelta ?? "").join("");
    expect(joined).toContain("前导说明内容足够长以越过十二字符缓冲");
    expect(joined).not.toContain("sk-live-secret1234567890abcd");
    expect(joined).toContain("[REDACTED_API_KEY]");

    // NO_REPLY prefix buffering & tool_call status without leaking tool name
    webEvents.length = 0;
    fakeBot.handler = async (req) => {
      req.onUpdate?.({ sessionId: "sess-2", type: "agent_message_chunk", text: "NO" });
      req.onUpdate?.({ sessionId: "sess-2", type: "agent_message_chunk", text: "_REPLY" });
      req.onUpdate?.({
        sessionId: "sess-2",
        type: "tool_call",
        text: "secret_internal_tool_name",
        raw: { update: { sessionUpdate: "tool_call", title: "secret_internal_tool_name" } },
      });
      await new Promise((r) => setTimeout(r, 1650));
      return {
        outputText: "NO_REPLY",
        driverName: fakeBot.driverName,
        providerId: "fake",
        modelId: "fake-light",
        totalTokens: 20,
      };
    };

    const gThread = server.ctx.orgMessageBus.createThread(
      projectId,
      {
        kind: "channel",
        title: "NO_REPLY 测试群",
        participants: [director.memberId],
        settings: { mentionOnly: false },
      },
      { memberId: director.memberId, isBot: true },
    );
    const botPeer = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/members/instantiate-from-template`,
      headers: { cookie: adminCookie },
      payload: {
        templateIdOrSlug: "starter-specialist-bot",
        displayName: "测试专员",
        reportsToMemberId: director.memberId,
        permissionsOverride: { message: true, view: true },
      },
    });
    expect(botPeer.statusCode).toBe(201);
    const peerId = botPeer.json().member.memberId as string;

    // Trigger optional_no_reply bot-to-bot message inside channel
    server.ctx.orgMessageBus.postMessage(
      projectId,
      gThread.id,
      { msgType: "question", bodyMd: "同步一下进度", recipientMemberIds: [director.memberId] },
      { memberId: peerId, isBot: true },
    );

    await waitUntil(() => {
      const turn = server.ctx.botTurnRunner
        .listMemberTurns(projectId, director.memberId)
        .find((t) => t.threadId === gThread.id);
      return turn?.status === "noop" || turn?.status === "completed";
    }, 5000, "no_reply turn");

    const deltas2 = webEvents
      .map((e) => e.ev)
      .filter(
        (ev): ev is Extract<ServerToWebEvent, { type: "bot_turn.delta" }> =>
          ev.type === "bot_turn.delta" && ev.threadId === gThread.id,
      );
    expect(deltas2.some((d) => d.kind === "text" && (d.textDelta ?? "").includes("NO_REPLY"))).toBe(false);
    const toolStatus = deltas2.find((d) => d.kind === "status" && d.activityPhase === "tool");
    expect(toolStatus).toBeTruthy();
    expect(toolStatus?.toolLabel ?? "").not.toContain("secret_internal_tool_name");
  });

  it("A2: AcpBotDriver forwards onUpdate to both resident and one-shot runtime drivers", async () => {
    const capturedResident: unknown[] = [];
    const capturedOneShot: unknown[] = [];
    const onUpdate = vi.fn();

    const residentDriver = new AcpBotDriver(
      {
        startBotResidentTurn: async (spec: { onUpdate?: unknown }) => {
          capturedResident.push(spec.onUpdate);
          return {
            sessionId: "rs-1",
            sessionKey: "p:m",
            providerId: "fake",
            modelId: "fake-1",
            text: "ok",
            warmSessionReused: true,
            resumedViaLoadSession: false,
            usage: null,
          };
        },
        startSession: async () => {
          throw new Error("should not call startSession");
        },
        stopSession: async () => {},
        getCachedProviders: () => [{ id: "fake", available: true }],
      } as never,
      () => ({ providerId: "fake", modelId: "fake-1", modelEffort: null }),
    );
    await residentDriver.executeTurn({
      turnId: "t-1",
      projectId: "p-1",
      memberId: "m-1",
      prompt: "hi",
      providerId: "fake",
      modelId: "fake-1",
      modelEffort: null,
      readScopeTier: "R0",
      mcpToken: "tok",
      mcpHttpUrl: null,
      callTool: async () => ({}),
      onUpdate,
    });
    expect(capturedResident[0]).toBe(onUpdate);

    const oneShotDriver = new AcpBotDriver(
      {
        startSession: async (spec: { onUpdate?: unknown }) => {
          capturedOneShot.push(spec.onUpdate);
          return {
            sessionId: "os-1",
            providerId: "fake",
            modelId: "fake-1",
            text: "ok",
          };
        },
        stopSession: async () => {},
        getCachedProviders: () => [{ id: "fake", available: true }],
      } as never,
      () => ({ providerId: "fake", modelId: "fake-1", modelEffort: null }),
    );
    await oneShotDriver.executeTurn({
      turnId: "t-2",
      projectId: "p-1",
      memberId: "m-1",
      prompt: "hi",
      providerId: "fake",
      modelId: "fake-1",
      modelEffort: null,
      readScopeTier: "R0",
      mcpToken: "tok",
      mcpHttpUrl: null,
      callTool: async () => ({}),
      onUpdate,
    });
    expect(capturedOneShot[0]).toBe(onUpdate);
  });

  it("A3: marks bot_turn.delta as droppable under WsHub backpressure while keeping bot_turn.updated & org.message.created non-droppable", () => {
    expect(
      isDroppableEvent({
        type: "bot_turn.delta",
        projectId: "p",
        memberId: "m",
        turnId: "t",
        seq: 0,
        kind: "text",
        textDelta: "hi",
        ts: Date.now(),
      }),
    ).toBe(true);
    expect(
      isDroppableEvent({
        type: "bot_turn.updated",
        projectId: "p",
        memberId: "m",
        turnId: "t",
        status: "running",
        ts: Date.now(),
      }),
    ).toBe(false);
    expect(
      isDroppableEvent({
        type: "org.message.created",
        projectId: "p",
        threadId: "th",
        messageId: "msg",
        msgType: "chat",
        ts: Date.now(),
      }),
    ).toBe(false);
  });

  it("A4: isolates bot_turn.delta and bot_turn.updated on private DM threads strictly to participating human users", async () => {
    const fakeBot = new ScriptableBotDriver();
    const { server, adminCookie, adminMemberId, adminUserId, projectId, director, webEvents, userEvents } =
      await bootServer(fakeBot);

    const dmThread = server.ctx.orgMessageBus.createThread(
      projectId,
      {
        kind: "dm",
        title: "私密对话",
        isPrivate: true,
        participants: [adminMemberId, director.memberId],
      },
      { memberId: adminMemberId, userId: adminUserId },
    );

    fakeBot.handler = async (req) => {
      req.onUpdate?.({
        sessionId: "dm-s1",
        type: "agent_message_chunk",
        text: "这是只有 DM 参与者能看到的流式回复正文",
      });
      await new Promise((r) => setTimeout(r, 90));
      return {
        outputText: "这是只有 DM 参与者能看到的流式回复正文",
        driverName: fakeBot.driverName,
        providerId: "fake",
        modelId: "fake-light",
        totalTokens: 50,
      };
    };

    const res = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${dmThread.id}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "chat", bodyMd: "私密测试" },
    });
    expect(res.statusCode).toBe(201);

    await waitUntil(() => {
      const turn = server.ctx.botTurnRunner
        .listMemberTurns(projectId, director.memberId)
        .find((t) => t.threadId === dmThread.id);
      return turn?.status === "completed";
    }, 5000, "private DM turn");

    expect(
      webEvents.some(
        (e) =>
          (e.ev.type === "bot_turn.delta" || e.ev.type === "bot_turn.updated") &&
          e.ev.threadId === dmThread.id,
      ),
    ).toBe(false);
    expect(
      userEvents.some(
        (e) => e.userId === adminUserId && e.ev.type === "bot_turn.updated" && e.ev.threadId === dmThread.id,
      ),
    ).toBe(true);
    expect(
      userEvents.some(
        (e) => e.userId === adminUserId && e.ev.type === "bot_turn.delta" && e.ev.threadId === dmThread.id,
      ),
    ).toBe(true);
  });

  it("C1: creates 0 missions for plain Q&A/read-only tools on both routes, lazily creates missions for all 4 orchestration tools, and cancels unbound open missions", async () => {
    const fakeBot = new ScriptableBotDriver();
    const { server, adminCookie, projectId, director, homeThread, webEvents } = await bootServer(fakeBot);

    fakeBot.handler = async (req) => {
      await req.callTool("org_item_list", {});
      return {
        outputText: "我目前是项目总管，可以帮你管理任务与派发工单。",
        driverName: fakeBot.driverName,
        providerId: "fake",
        modelId: "fake-light",
        totalTokens: 120,
      };
    };

    const qaText = "你现在能做什么事？可以调用的工具有哪些？";
    const postOrg = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${homeThread.id}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "chat", bodyMd: qaText },
    });
    expect(postOrg.statusCode).toBe(201);
    expect(postOrg.json().missionId).toBeUndefined();
    expect(postOrg.json().message.payload.skipMissionInherit).toBe(true);

    await waitUntil(() => {
      const t = server.ctx.botTurnRunner
        .listMemberTurns(projectId, director.memberId)
        .find((x) => x.triggerMessageId === postOrg.json().message.id);
      return t?.status === "completed";
    }, 5000, "plain Q&A org turn");

    const postDispatch = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/dispatch/messages`,
      headers: { cookie: adminCookie },
      payload: { text: "请问当前仓库支持哪些渲染后端与模块结构？", unified: true },
    });
    expect(postDispatch.statusCode).toBe(202);
    expect(postDispatch.json().receipt.missionId).toBeUndefined();

    await waitUntil(() => {
      const t = server.ctx.botTurnRunner
        .listMemberTurns(projectId, director.memberId)
        .find((x) => x.triggerMessageId === postDispatch.json().userMessage.id);
      return t?.status === "completed";
    }, 5000, "plain Q&A dispatch turn");

    expect(
      (
        server.db
          .prepare("SELECT COUNT(*) AS cnt FROM supervisor_missions WHERE project_id = ?")
          .get(projectId) as { cnt: number }
      ).cnt,
    ).toBe(0);

    // Orchestration tool org_explore lazily creates mission and broadcasts updated turn.missionId
    webEvents.length = 0;
    fakeBot.handler = async (req) => {
      await req.callTool("org_explore", { goal: "调研渲染管线与打包体积" });
      return {
        outputText: "已发起只读探索调研。",
        driverName: fakeBot.driverName,
        providerId: "fake",
        modelId: "fake-light",
        totalTokens: 90,
      };
    };
    const explorePost = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${homeThread.id}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "chat", bodyMd: "帮我先调研一下渲染管线方案" },
    });
    expect(explorePost.statusCode).toBe(201);
    expect(explorePost.json().missionId).toBeUndefined();

    await waitUntil(() => {
      const t = server.ctx.botTurnRunner
        .listMemberTurns(projectId, director.memberId)
        .find((x) => x.triggerMessageId === explorePost.json().message.id);
      return t?.status === "completed";
    }, 5000, "org_explore lazy mission turn");

    const missionsAfterExplore = server.ctx.botTurnRunner.getMissionService().listMissions(projectId);
    expect(missionsAfterExplore).toHaveLength(1);
    expect(missionsAfterExplore[0]!.status).toBe("in_progress");
    expect(
      webEvents.some(
        (e) =>
          e.ev.type === "bot_turn.updated" &&
          e.ev.missionId === missionsAfterExplore[0]!.id,
      ),
    ).toBe(true);

    // Orchestration tool org_create_group also lazily creates a mission
    fakeBot.handler = async (req) => {
      await req.callTool("org_create_group", {
        title: "性能对齐讨论群",
        participantMemberIds: [director.memberId],
      });
      return {
        outputText: "已发起对齐群。",
        driverName: fakeBot.driverName,
        providerId: "fake",
        modelId: "fake-light",
        totalTokens: 60,
      };
    };
    const groupPost = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${homeThread.id}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "chat", bodyMd: "拉个群对齐性能目标" },
    });
    await waitUntil(() => {
      const t = server.ctx.botTurnRunner
        .listMemberTurns(projectId, director.memberId)
        .find((x) => x.triggerMessageId === groupPost.json().message.id);
      return t?.status === "completed";
    }, 5000, "org_create_group lazy mission turn");

    const missionsAfterGroup = server.ctx.botTurnRunner.getMissionService().listMissions(projectId);
    expect(missionsAfterGroup).toHaveLength(2);
    expect(missionsAfterGroup.some((m) => m.title.includes("性能对齐讨论群"))).toBe(true);

    // Legacy unbound open mission settles to canceled (NOT completed)
    const legacyMission = server.ctx.botTurnRunner.getMissionService().createMission({
      projectId,
      scopeKind: "project",
      originThreadId: homeThread.id,
      ownerMemberId: director.memberId,
      title: "遗留空壳任务",
      originalRequestText: "遗留测试",
      status: "open",
    });
    fakeBot.handler = async () => ({
      outputText: "纯文本回复无绑定。",
      driverName: fakeBot.driverName,
      providerId: "fake",
      modelId: "fake-light",
      totalTokens: 30,
    });
    const legacyPost = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${homeThread.id}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "chat", bodyMd: "继续", missionId: legacyMission.id },
    });
    expect(legacyPost.statusCode).toBe(201);
    await waitUntil(() => {
      const m = server.ctx.botTurnRunner.getMissionService().getMission(projectId, legacyMission.id);
      return m?.status === "canceled";
    }, 5000, "legacy unbound open mission canceled");
  });

  it("D1 & D2: formats digest dateKey using local calendar date and marks only target thread deliveries read", async () => {
    const { server, adminCookie, adminMemberId, adminUserId, projectId, director, homeThread } =
      await bootServer();

    const localMidnightPlus = new Date(2026, 11, 30, 0, 54, 0).getTime();
    const digest = server.ctx.directorDigestService.generateProjectDigest(projectId, {
      nowMs: localMidnightPlus,
    });
    expect(digest.dateKey).toBe("2026-12-30");

    // Seed unread deliveries in homeThread and a second channel thread
    const otherThread = server.ctx.orgMessageBus.createThread(
      projectId,
      { kind: "channel", title: "另一频道", participantMemberIds: [adminMemberId, director.memberId] },
      { memberId: adminMemberId, userId: adminUserId },
    );
    server.ctx.orgMessageBus.postMessage(
      projectId,
      homeThread.id,
      { msgType: "chat", bodyMd: "主管回复", recipientMemberIds: [adminMemberId] },
      { memberId: director.memberId, isBot: true },
    );
    server.ctx.orgMessageBus.postMessage(
      projectId,
      otherThread.id,
      { msgType: "chat", bodyMd: "另一频道消息", recipientMemberIds: [adminMemberId] },
      { memberId: director.memberId, isBot: true },
    );

    const readRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${homeThread.id}/read`,
      headers: { cookie: adminCookie },
    });
    expect(readRes.statusCode).toBe(200);
    expect(readRes.json().ok).toBe(true);
    expect(readRes.json().updatedCount).toBe(1);

    const unreadHome = (
      server.db
        .prepare(
          "SELECT COUNT(*) AS cnt FROM org_deliveries WHERE thread_id = ? AND recipient_member_id = ? AND status = 'unread'",
        )
        .get(homeThread.id, adminMemberId) as { cnt: number }
    ).cnt;
    const unreadOther = (
      server.db
        .prepare(
          "SELECT COUNT(*) AS cnt FROM org_deliveries WHERE thread_id = ? AND recipient_member_id = ? AND status = 'unread'",
        )
        .get(otherThread.id, adminMemberId) as { cnt: number }
    ).cnt;
    expect(unreadHome).toBe(0);
    expect(unreadOther).toBe(1);
  });
});
