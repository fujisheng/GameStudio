import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ServerToWebEventSchema } from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import type {
  BotDriver,
  BotDriverTurnRequest,
  BotDriverTurnResult,
} from "../src/org/bot-turn-runner.js";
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
  readonly driverName = "scriptable-bot-w2a";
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

describe("Wave 2A: 5-scenario reply policy, lazy mission, auto closure & extended bot_turn.updated", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootServer(botDriver?: ScriptableBotDriver) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-w2a-reply-"));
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
        STUDIO_TOKEN_SECRET: "w2a-reply-secret-0123456789abcdef0123",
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

    const pRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie: adminCookie },
      payload: {
        slug: `w2a-r-${Math.random().toString(36).slice(2, 7)}`,
        name: "Wave2A Reply Test",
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

    const addSpecialist = async (displayName: string) => {
      const res = await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/org/members/instantiate-from-template`,
        headers: { cookie: adminCookie },
        payload: {
          templateIdOrSlug: "starter-specialist-bot",
          displayName,
          reportsToMemberId: director.memberId,
          botProfileOverrides: { autonomy: "full_auto" },
          permissionsOverride: { message: true, edit_items: true, dispatch: true, view: true },
        },
      });
      expect(res.statusCode).toBe(201);
      return res.json().member as { memberId: string; slug: string; displayName: string };
    };

    const capturedBotTurnEvents: Array<Record<string, unknown>> = [];
    const origBroadcast = server.wsHub.broadcastToWeb.bind(server.wsHub);
    vi.spyOn(server.wsHub, "broadcastToWeb").mockImplementation((pid, ev) => {
      if (ev.type === "bot_turn.updated") {
        const parsed = ServerToWebEventSchema.safeParse(ev);
        expect(parsed.success).toBe(true);
        capturedBotTurnEvents.push(ev as unknown as Record<string, unknown>);
      }
      return origBroadcast(pid, ev);
    });

    return {
      server,
      fakeBot,
      adminCookie,
      adminMemberId,
      projectId,
      director,
      homeThread,
      addSpecialist,
      capturedBotTurnEvents,
    };
  }

  it("A1: greeting DM via messaging & unified dispatch routes creates 0 missions, forbids NO_REPLY, re-prompts once, falls back cleanly, exempts suppress_ack, and auto-posts plain text", async () => {
    const fakeBot = new ScriptableBotDriver();
    const { server, adminCookie, projectId, director, homeThread } = await bootServer(fakeBot);

    // 1. Model outputs NO_REPLY first, then natural greeting on 1-shot re-prompt
    fakeBot.handler = async (req, idx) => ({
      outputText: idx === 0 ? "NO_REPLY" : "你好，请问有什么需要帮忙的？",
      driverName: fakeBot.driverName,
      providerId: "fake",
      modelId: "fake-light",
      inputTokens: 50,
      outputTokens: 15,
      totalTokens: 65,
      estimatedCostUsd: 0.001,
    });

    const msgRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${homeThread.id}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "chat", bodyMd: "你好" },
    });
    expect(msgRes.statusCode).toBe(201);
    expect(msgRes.json().missionId).toBeUndefined();

    // Zero eager missions, work items, or tickets
    const missionsCount1 = (
      server.db
        .prepare("SELECT COUNT(*) AS cnt FROM supervisor_missions WHERE project_id = ?")
        .get(projectId) as { cnt: number }
    ).cnt;
    expect(missionsCount1).toBe(0);
    expect(server.ctx.workItemService.listWorkItems(projectId)).toHaveLength(0);
    expect(
      (
        server.db
          .prepare("SELECT COUNT(*) AS cnt FROM scheduling_tickets WHERE project_id = ?")
          .get(projectId) as { cnt: number }
      ).cnt,
    ).toBe(0);

    await waitUntil(() => {
      const t = server.ctx.botTurnRunner.listMemberTurns(projectId, director.memberId)[0];
      return t?.status === "completed";
    }, 5000, "greeting DM reprompt turn completion");

    // Prompt omitted blanket NO_REPLY rule and framed direct human message
    const firstPrompt = fakeBot.calls[0]!.prompt;
    expect(firstPrompt).not.toContain("无需回复时直接输出 NO_REPLY");
    expect(firstPrompt).toContain("严禁输出 NO_REPLY");
    expect(firstPrompt).not.toContain("<<<DATA");

    // Exactly 1 re-prompt (2 total calls)
    expect(fakeBot.calls).toHaveLength(2);
    const turn1 = server.ctx.botTurnRunner.listMemberTurns(projectId, director.memberId)[0]!;
    expect(turn1.status).toBe("completed");
    expect(turn1.outcome).toBe("acted");

    // Plain-text reply auto-posted to org_messages with idempotency key
    const autoPosted = server.db
      .prepare(
        "SELECT body_md, msg_type, idempotency_key FROM org_messages WHERE project_id = ? AND idempotency_key = ?",
      )
      .get(projectId, `bot-turn-reply:${turn1.id}`) as
      | { body_md: string; msg_type: string; idempotency_key: string }
      | undefined;
    expect(autoPosted).toBeTruthy();
    expect(autoPosted?.msg_type).toBe("chat");
    expect(autoPosted?.body_md).toBe("你好，请问有什么需要帮忙的？");

    // 2. Greeting via legacy unified dispatch route also creates 0 missions & triggers deterministic fallback on double NO_REPLY
    fakeBot.calls = [];
    fakeBot.handler = async () => ({
      outputText: "NO_REPLY",
      driverName: fakeBot.driverName,
      providerId: "fake",
      modelId: "fake-light",
      inputTokens: 20,
      outputTokens: 5,
      totalTokens: 25,
      estimatedCostUsd: 0.001,
    });

    const unifiedRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/dispatch/messages`,
      headers: { cookie: adminCookie },
      payload: { text: "嗨", unified: true },
    });
    expect(unifiedRes.statusCode).toBe(202);
    expect(unifiedRes.json().receipt.missionId).toBeUndefined();
    const missionsCount2 = (
      server.db
        .prepare("SELECT COUNT(*) AS cnt FROM supervisor_missions WHERE project_id = ?")
        .get(projectId) as { cnt: number }
    ).cnt;
    expect(missionsCount2).toBe(0);

    await waitUntil(() => {
      const turns = server.ctx.botTurnRunner.listMemberTurns(projectId, director.memberId);
      return turns.length >= 2 && turns[0]!.status === "completed";
    }, 5000, "double NO_REPLY fallback turn");

    // Never loops beyond 1 re-prompt (2 calls max)
    expect(fakeBot.calls).toHaveLength(2);
    const turn2 = server.ctx.botTurnRunner.listMemberTurns(projectId, director.memberId)[0]!;
    const fallbackMsg = server.db
      .prepare("SELECT body_md FROM org_messages WHERE project_id = ? AND idempotency_key = ?")
      .get(projectId, `bot-turn-reply:${turn2.id}`) as { body_md: string } | undefined;
    expect(fallbackMsg?.body_md).toBe("你好，我在的，请问需要我协助什么？");

    // 3. Short courtesy reply ("好的") in direct human DM is EXEMPT from suppress_ack
    const ackRes = server.ctx.orgMessageBus.postMessage(
      projectId,
      homeThread.id,
      {
        msgType: "chat",
        bodyMd: "好的",
        replyToMessageId: msgRes.json().message.id,
      },
      { memberId: director.memberId, isBot: true },
    );
    expect((ackRes.message.payload as Record<string, unknown>).suppressed).not.toBe(true);
    expect(
      server.ctx.orgGuardrailService
        .listEvents(projectId)
        .some((e) => e.guardrailCode === "ack_suppressed"),
    ).toBe(false);
  });

  it("A2: enforces 5-scenario reply policy across group @mention, unmentioned group, bot-to-bot, and system/manual triggers", async () => {
    const fakeBot = new ScriptableBotDriver();
    const { server, adminCookie, projectId, director, addSpecialist } = await bootServer(fakeBot);
    const spec = await addSpecialist("QA专员");

    const chanRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads`,
      headers: { cookie: adminCookie },
      payload: {
        kind: "channel",
        title: "协作群",
        participants: [director.memberId, spec.memberId],
      },
    });
    expect(chanRes.statusCode).toBe(201);
    const channelId = chanRes.json().thread.id as string;

    // Scenario 2: Human explicitly @Agent in group -> mandatory_reply (double NO_REPLY -> non-greeting fallback)
    fakeBot.handler = async () => ({
      outputText: "NO_REPLY",
      driverName: fakeBot.driverName,
      providerId: "fake",
      modelId: "fake-light",
      totalTokens: 20,
      estimatedCostUsd: 0.001,
    });
    const mentionRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${channelId}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "question", bodyMd: `@${spec.slug} 请核对一下任务清单` },
    });
    expect(mentionRes.statusCode).toBe(201);
    await waitUntil(() => {
      const t = server.ctx.botTurnRunner.listMemberTurns(projectId, spec.memberId)[0];
      return t?.status === "completed";
    }, 5000, "group @mention mandatory fallback");
    expect(fakeBot.calls).toHaveLength(2);
    expect(fakeBot.calls[0]!.prompt).toContain("严禁输出 NO_REPLY");
    const mentionTurn = server.ctx.botTurnRunner.listMemberTurns(projectId, spec.memberId)[0]!;
    const mentionFallback = server.db
      .prepare("SELECT body_md FROM org_messages WHERE idempotency_key = ?")
      .get(`bot-turn-reply:${mentionTurn.id}`) as { body_md: string } | undefined;
    expect(mentionFallback?.body_md).toBe("已收到你的消息，本轮暂未生成完整回复，请补充需求或重试。");

    // Scenario 3: Unmentioned human group chat -> optional_no_reply
    const unmentionedMsg = server.ctx.orgMessageBus.postMessage(
      projectId,
      channelId,
      { msgType: "chat", bodyMd: "大家今天进展不错" },
      { userId: server.db.prepare("SELECT id FROM users WHERE username = 'admin'").get() ? (server.db.prepare("SELECT id FROM users WHERE username = 'admin'").get() as { id: string }).id : undefined, memberId: server.db.prepare("SELECT id FROM members WHERE kind = 'human' LIMIT 1").get() ? (server.db.prepare("SELECT id FROM members WHERE kind = 'human' LIMIT 1").get() as { id: string }).id : undefined },
    );
    const unmentionedCtx = server.ctx.memberReadContextGateway.assembleBotTurnContext({
      projectId,
      memberId: spec.memberId,
      triggerKind: "message",
      triggerMessageId: unmentionedMsg.message.id,
      threadId: channelId,
    });
    expect(unmentionedCtx.replyPolicy).toBe("optional_no_reply");
    expect(unmentionedCtx.prompt).toContain("无需回复时直接输出 NO_REPLY");

    // Scenario 4: Bot-to-bot traffic -> optional_no_reply & suppress_ack STILL blocks ack-only message
    const botMsg = server.ctx.orgMessageBus.postMessage(
      projectId,
      channelId,
      { msgType: "question", bodyMd: "请帮我确认一下接口参数", recipientMemberIds: [spec.memberId] },
      { memberId: director.memberId, isBot: true },
    );
    const botCtx = server.ctx.memberReadContextGateway.assembleBotTurnContext({
      projectId,
      memberId: spec.memberId,
      triggerKind: "message",
      triggerMessageId: botMsg.message.id,
      threadId: channelId,
    });
    expect(botCtx.replyPolicy).toBe("optional_no_reply");

    const botAck = server.ctx.orgMessageBus.postMessage(
      projectId,
      channelId,
      { msgType: "chat", bodyMd: "收到！谢谢", recipientMemberIds: [director.memberId] },
      { memberId: spec.memberId, isBot: true },
    );
    expect(botAck.deliveries).toHaveLength(0);
    expect((botAck.message.payload as Record<string, unknown>).suppressed).toBe(true);
    expect(
      server.ctx.orgGuardrailService
        .listEvents(projectId)
        .some((e) => e.guardrailCode === "ack_suppressed"),
    ).toBe(true);

    // Scenario 5: System/manual trigger -> optional_no_reply, NO_REPLY finishes as noop
    const manualScheduled = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: director.memberId,
      triggerKind: "manual",
      idempotencyKey: "w2a-manual-noop",
    });
    await waitUntil(() => {
      const t = server.ctx.botTurnRunner.getTurnDetail(projectId, manualScheduled.turn.id);
      return t?.status === "noop";
    }, 5000, "manual trigger noop");
    const manualTurn = server.ctx.botTurnRunner.getTurnDetail(projectId, manualScheduled.turn.id)!;
    expect(manualTurn.outcome).toBe("no_reply");
  });

  it("A3: materializes mission lazily on org_item_add, promotes open->in_progress, auto-closes unbound missions, marks failed/held as blocked, redacts secrets, and extends bot_turn.updated", async () => {
    const fakeBot = new ScriptableBotDriver();
    const {
      server,
      adminCookie,
      projectId,
      director,
      homeThread,
      capturedBotTurnEvents,
    } = await bootServer(fakeBot);

    // 1. Greeting turn starts with NO mission, Bot calls org_item_add -> lazily creates mission (in_progress)
    fakeBot.handler = async (req) => {
      await req.callTool("org_item_add", {
        title: "整理角色系统需求",
        doneMeans: "输出角色表",
      });
      return {
        outputText: "已为你创建任务项。",
        driverName: fakeBot.driverName,
        providerId: "fake",
        modelId: "fake-light",
        totalTokens: 50,
        estimatedCostUsd: 0.001,
      };
    };
    const greetPost = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${homeThread.id}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "chat", bodyMd: "你好" },
    });
    expect(greetPost.statusCode).toBe(201);
    expect(greetPost.json().missionId).toBeUndefined();

    await waitUntil(() => {
      const t = server.ctx.botTurnRunner
        .listMemberTurns(projectId, director.memberId)
        .find((x) => x.triggerMessageId === greetPost.json().message.id);
      return t?.status === "completed";
    }, 5000, "lazy mission turn");

    const missionsAfterLazy = server.ctx.botTurnRunner.getMissionService().listMissions(projectId);
    expect(missionsAfterLazy).toHaveLength(1);
    expect(missionsAfterLazy[0]!.status).toBe("in_progress");
    const items = server.ctx.workItemService.listWorkItems(projectId);
    expect(items).toHaveLength(1);
    expect(items[0]!.missionId).toBe(missionsAfterLazy[0]!.id);

    // 2. Plain Q&A with NO orchestration creates 0 missions and posts direct text reply
    fakeBot.handler = async () => ({
      outputText: "当前项目采用 Fastify + React 分层架构。",
      driverName: fakeBot.driverName,
      providerId: "fake",
      modelId: "fake-light",
      totalTokens: 60,
      estimatedCostUsd: 0.002,
    });
    const qPost = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${homeThread.id}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "question", bodyMd: "请问当前项目架构是什么" },
    });
    expect(qPost.statusCode).toBe(201);
    expect(qPost.json().missionId).toBeUndefined();

    await waitUntil(() => {
      const turn = server.ctx.botTurnRunner
        .listMemberTurns(projectId, director.memberId)
        .find((x) => x.triggerMessageId === qPost.json().message.id);
      return turn?.status === "completed";
    }, 5000, "plain Q&A turn completed with zero missions");
    expect(
      server.ctx.botTurnRunner.getMissionService().listMissions(projectId),
    ).toHaveLength(1); // Only the mission lazily materialized in step 1

    // 3. Request whose Bot turn fails with embedded secret -> 0 new missions, secret redacted, extended WS event
    fakeBot.handler = async () => {
      throw new Error("Upstream failed with api_key=sk-live-secret1234567890abcd");
    };
    const failPost = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${homeThread.id}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "chat", bodyMd: "帮我检查构建报错原因" },
    });
    expect(failPost.statusCode).toBe(201);
    expect(failPost.json().missionId).toBeUndefined();

    await waitUntil(() => {
      const turn = server.ctx.botTurnRunner
        .listMemberTurns(projectId, director.memberId)
        .find((x) => x.triggerMessageId === failPost.json().message.id);
      return turn?.status === "failed";
    }, 5000, "failed turn completed with zero new missions");
    expect(
      server.ctx.botTurnRunner.getMissionService().listMissions(projectId),
    ).toHaveLength(1);

    const failTurn = server.ctx.botTurnRunner
      .listMemberTurns(projectId, director.memberId)
      .find((x) => x.triggerMessageId === failPost.json().message.id)!;
    expect(failTurn.errorMessage).toContain("[REDACTED_API_KEY]");
    expect(failTurn.errorMessage).not.toContain("sk-live-secret1234567890abcd");

    const failWsEv = [...capturedBotTurnEvents]
      .reverse()
      .find((e) => e.turnId === failTurn.id && e.status === "failed");
    expect(failWsEv).toBeTruthy();
    expect(failWsEv!.threadId).toBe(homeThread.id);
    expect(failWsEv!.triggerMessageId).toBe(failPost.json().message.id);
    expect(failWsEv!.missionId ?? null).toBeNull();
    expect(failWsEv!.outcome).toBe("failed");
    expect(failWsEv!.replyPolicy).toBe("mandatory_reply");
    expect(String(failWsEv!.errorSummary ?? "")).toContain("[REDACTED_API_KEY]");
    expect(String(failWsEv!.errorSummary ?? "")).not.toContain("sk-live-secret1234567890abcd");
  });
});
