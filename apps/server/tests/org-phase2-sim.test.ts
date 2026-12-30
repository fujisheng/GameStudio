import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assertBotToolSurfaceReadOnlyAndCoordination } from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import type { BotDriver, BotDriverTurnRequest, BotDriverTurnResult } from "../src/org/bot-turn-runner.js";
import { BOT_TOOL_NAMES } from "../src/scheduling/scheduling-mcp-gateway.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 4000,
  label = "condition",
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

class FakeBotDriver implements BotDriver {
  readonly driverName = "fake-bot";
  turns: Array<{ memberId: string; turnId: string; prompt: string }> = [];
  handler?: (req: BotDriverTurnRequest) => Promise<BotDriverTurnResult>;

  async executeTurn(req: BotDriverTurnRequest): Promise<BotDriverTurnResult> {
    this.turns.push({ memberId: req.memberId, turnId: req.turnId, prompt: req.prompt });
    if (this.handler) {
      return this.handler(req);
    }
    return {
      outputText: "NO_REPLY",
      driverName: this.driverName,
      providerId: "fake",
      modelId: "fake-light",
      inputTokens: 100,
      outputTokens: 20,
      totalTokens: 120,
      estimatedCostUsd: 0.01,
    };
  }
}

describe("Phase 2: OrgGraphService, BotTurnPool, 9 guardrails, read scopes, confused-deputy & proposals", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootServer(botDriver?: FakeBotDriver) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-org-p2-"));
    const workspaceDir = path.join(tmp, "ws");
    fs.mkdirSync(path.join(workspaceDir, "docs"), { recursive: true });
    fs.writeFileSync(path.join(workspaceDir, "docs", "design.md"), "# Design Doc\nsecret=super_secret_123456\n");
    fs.writeFileSync(path.join(workspaceDir, ".env"), "API_KEY=should_never_leak\n");
    const outsideFile = path.join(tmp, "outside.txt");
    fs.writeFileSync(outsideFile, "ESCAPED");
    try {
      fs.symlinkSync(outsideFile, path.join(workspaceDir, "docs", "escape.md"));
    } catch {
      // ignore if symlink unsupported
    }
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));

    const fakeBot = botDriver ?? new FakeBotDriver();
    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: tmp,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "org-p2-secret-0123456789abcdef0123",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      {
        runtimeDriver: new FakeAcpDriver(),
        botDriver: fakeBot,
        deferBackgroundStart: false,
      },
    );
    cleanups.push(() => server.close());

    const loginAdmin = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "admin", password: "admin-password-123" },
    });
    const adminCookie = String(loginAdmin.headers["set-cookie"] ?? "").split(";")[0]!;
    const adminMemberId = loginAdmin.json().memberId as string;

    const createUser = async (
      username: string,
      displayName: string,
      permissions: string[],
    ) => {
      await server.app.inject({
        method: "POST",
        url: "/api/users",
        headers: { cookie: adminCookie },
        payload: {
          username,
          displayName,
          password: "user-password-123",
          role: "member",
          allProjects: true,
          permissions,
          mustChangePassword: false,
        },
      });
      const login = await server.app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username, password: "user-password-123" },
      });
      return {
        userId: login.json().user.id as string,
        memberId: login.json().memberId as string,
        cookie: String(login.headers["set-cookie"] ?? "").split(";")[0]!,
      };
    };

    const lowUser = await createUser("low_collab", "小王", ["view", "discuss"]);

    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie: adminCookie },
      payload: {
        slug: "p2-org-proj",
        name: "Phase2 测试项目",
        engineType: "web",
        orgTemplateSlug: "starter-solo",
      },
    });
    const projectId = projRes.json().project.id as string;
    const nowTs = Date.now();
    server.db
      .prepare(
        "UPDATE project_dispatch_threads SET orca_repo_path = ? WHERE project_id = ?",
      )
      .run(workspaceDir, projectId);
    server.db
      .prepare(
        "INSERT OR IGNORE INTO project_dispatch_threads (project_id, orca_repo_path, status, created_at, updated_at) VALUES (?, ?, 'idle', ?, ?)",
      )
      .run(projectId, workspaceDir, nowTs, nowTs);

    // Add low-privilege collaborator to project
    server.ctx.memberTemplateService.ensureUserAsProjectMember(projectId, lowUser.userId, {
      orgRole: "member",
      title: "协作者",
      permissions: { message: true, edit_items: true, claim: true, dispatch: false, manage_org: false },
    });

    const members = server.ctx.memberTemplateService.listProjectOrgMembers(projectId);
    const director = members.find((m) => m.orgRole === "director")!;

    return {
      server,
      fakeBot,
      adminCookie,
      adminMemberId,
      lowUser,
      projectId,
      workspaceDir,
      director,
    };
  }

  it("ensures BOT_TOOL_NAMES strictly satisfy read-only + coordination boundary", () => {
    expect(assertBotToolSurfaceReadOnlyAndCoordination(BOT_TOOL_NAMES)).toEqual({
      valid: true,
      forbiddenTools: [],
    });
  });

  it("validates org graph cycles, depth limits, cross-project isolation, bot limit, and escalation chain", async () => {
    const { server, adminCookie, adminMemberId, projectId, director } = await bootServer();

    // Create a second project to test cross-project isolation
    const p2Res = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie: adminCookie },
      payload: { slug: "other-proj", name: "另一项目", engineType: "web", orgTemplateSlug: "starter-solo" },
    });
    const otherProjId = p2Res.json().project.id as string;
    const otherDir = server.ctx.memberTemplateService
      .listProjectOrgMembers(otherProjId)
      .find((m) => m.orgRole === "director")!;

    // Add specialist bot reporting to director (depth = 2, valid at default maxOrgDepth = 2)
    const specRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/members/instantiate-from-template`,
      headers: { cookie: adminCookie },
      payload: {
        templateIdOrSlug: "starter-specialist-bot",
        displayName: "美术机器人",
        reportsToMemberId: director.memberId,
      },
    });
    expect(specRes.statusCode).toBe(201);
    const artBotId = specRes.json().member.memberId as string;

    // Cross-project parent rejected
    const crossRes = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/org/members/${artBotId}/reporting`,
      headers: { cookie: adminCookie },
      payload: { reportsToMemberId: otherDir.memberId },
    });
    expect(crossRes.statusCode).toBe(400);
    expect(crossRes.json().error).toBe("ORG_CROSS_PROJECT_PARENT");

    // Cycle rejected (director -> artBot -> director)
    const cycleRes = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/org/members/${director.memberId}/reporting`,
      headers: { cookie: adminCookie },
      payload: { reportsToMemberId: artBotId },
    });
    expect(cycleRes.statusCode).toBe(409);
    expect(cycleRes.json().error).toBe("ORG_CYCLE");

    // Depth 3 rejected when maxOrgDepth = 2
    const deepRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/members/instantiate-from-template`,
      headers: { cookie: adminCookie },
      payload: {
        templateIdOrSlug: "starter-specialist-bot",
        displayName: "UI 机器人",
        reportsToMemberId: artBotId,
      },
    });
    expect(deepRes.statusCode).toBe(409);
    expect(deepRes.json().error).toBe("ORG_DEPTH_EXCEEDED");

    // Raise project maxOrgDepth to 3 and maxBots to 2 -> UI bot now allowed, 4th bot blocked
    await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/org/settings`,
      headers: { cookie: adminCookie },
      payload: { maxOrgDepth: 3, maxBots: 2 },
    });
    const botLimitRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/members/instantiate-from-template`,
      headers: { cookie: adminCookie },
      payload: {
        templateIdOrSlug: "starter-specialist-bot",
        displayName: "UI 机器人",
        reportsToMemberId: artBotId,
      },
    });
    expect(botLimitRes.statusCode).toBe(409);
    expect(botLimitRes.json().error).toBe("ORG_BOT_LIMIT");

    await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/org/settings`,
      headers: { cookie: adminCookie },
      payload: { maxOrgDepth: 3, maxBots: 6 },
    });
    const uiRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/members/instantiate-from-template`,
      headers: { cookie: adminCookie },
      payload: {
        templateIdOrSlug: "starter-specialist-bot",
        displayName: "UI 机器人",
        reportsToMemberId: artBotId,
      },
    });
    expect(uiRes.statusCode).toBe(201);
    const uiBotId = uiRes.json().member.memberId as string;

    // Org graph includes nodes, edges, depth=3, and escalation path ending at owner human
    const graphRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/graph`,
      headers: { cookie: adminCookie },
    });
    expect(graphRes.statusCode).toBe(200);
    const graph = graphRes.json();
    expect(graph.limits.currentDepth).toBe(3);
    expect(graph.limits.currentBots).toBe(3);
    expect(graph.escalationPaths[uiBotId]).toEqual([artBotId, director.memberId, adminMemberId]);

    // Rollback flag org_multi_bot_v1 = false blocks adding another bot and holds specialist turns
    server.ctx.dispatcherService.updateSettings({
      orgSettings: { featureFlags: { org_multi_bot_v1: false } },
    });
    const flagBlocked = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/members/instantiate-from-template`,
      headers: { cookie: adminCookie },
      payload: { templateIdOrSlug: "starter-specialist-bot", displayName: "被拦截Bot" },
    });
    expect(flagBlocked.statusCode).toBe(403);
    expect(flagBlocked.json().error).toBe("MULTI_BOT_DISABLED");

    const heldTurn = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: artBotId,
      triggerKind: "manual",
      idempotencyKey: "flag-off-check",
    });
    expect(heldTurn.held).toBe(true);
    expect(heldTurn.turn.heldReason).toBe("multi_bot_disabled");
  });

  it("holds the 5th bot-to-bot hop with held(hop_limit) and escalates to human Owner", async () => {
    const fakeBot = new FakeBotDriver();
    const { server, adminCookie, projectId, director } = await bootServer(fakeBot);

    const artRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/members/instantiate-from-template`,
      headers: { cookie: adminCookie },
      payload: { templateIdOrSlug: "starter-specialist-bot", displayName: "美术 Bot", reportsToMemberId: director.memberId },
    });
    const artBotId = artRes.json().member.memberId as string;

    const chanRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads`,
      headers: { cookie: adminCookie },
      payload: { kind: "channel", title: "双Botping-pong", participants: [director.memberId, artBotId] },
    });
    const threadId = chanRes.json().thread.id as string;

    // Raise roundtrip limit so hop_limit (default 4) fires first
    server.ctx.dispatcherService.updateSettings({
      orgSettings: { guardrails: { maxHopCount: 4, maxConsecutiveBotMessagesInThread: 20 } },
    });

    let lastMsgId: string | undefined;
    fakeBot.handler = async (req) => {
      const target = req.memberId === director.memberId ? artBotId : director.memberId;
      await req.callTool("org_send", {
        msgType: "question",
        threadId,
        recipientMemberIds: [target],
        bodyMd: `请进一步核对图标规范详情 (turn=${req.turnId})`,
        ...(lastMsgId ? { replyToMessageId: lastMsgId } : {}),
      });
      return {
        outputText: "已转发给对方确认",
        driverName: fakeBot.driverName,
        providerId: "fake",
        modelId: "fake-light",
        inputTokens: 100,
        outputTokens: 50,
        totalTokens: 150,
        estimatedCostUsd: 0.02,
      };
    };

    // Human starts the chain (hop 0) -> director hop 1 -> art hop 2 -> director hop 3 -> art hop 4 -> director hop 5 HELD
    await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${threadId}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "question", bodyMd: "启动任务核对", recipientMemberIds: [director.memberId] },
    });

    await waitUntil(
      () =>
        server.ctx.botTurnRunner
          .listProjectTurns(projectId, 50)
          .some((t) => t.status === "held" && t.heldReason === "hop_limit"),
      5000,
      "held(hop_limit) turn",
    );

    const turns = server.ctx.botTurnRunner.listProjectTurns(projectId, 50);
    const held = turns.find((t) => t.heldReason === "hop_limit")!;
    expect(held.status).toBe("held");
    expect(held.hopCount).toBe(5);

    const events = server.ctx.orgGuardrailService.listEvents(projectId, 20);
    expect(events.some((e) => e.guardrailCode === "hop_limit")).toBe(true);

    // Ensure escalation message reached thread
    const msgs = server.ctx.orgMessageBus.listThreadMessages(projectId, threadId, { isSystem: true });
    expect(msgs.messages.some((m) => m.msgType === "escalation")).toBe(true);
  });

  it("enforces rate limit, budget exhausted, ack suppression, empty-turn auto-pause, @all/status & idempotency", async () => {
    const fakeBot = new FakeBotDriver();
    const { server, adminCookie, projectId, director } = await bootServer(fakeBot);

    const chanRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads`,
      headers: { cookie: adminCookie },
      payload: { kind: "channel", title: "护栏测试频道", participants: [director.memberId] },
    });
    const threadId = chanRes.json().thread.id as string;

    // @all and status NEVER wake bot
    await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${threadId}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "chat", bodyMd: "@all 大家看下进度" },
    });
    await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${threadId}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "status", bodyMd: "构建中", recipientMemberIds: [director.memberId] },
    });
    await new Promise((r) => setTimeout(r, 120));
    expect(server.ctx.botTurnRunner.listProjectTurns(projectId)).toHaveLength(0);

    // Ack-only courtesy suppression
    const ackRes = server.ctx.orgMessageBus.postMessage(
      projectId,
      threadId,
      { msgType: "chat", bodyMd: "收到！谢谢", recipientMemberIds: [director.memberId] },
      { memberId: director.memberId, isBot: true },
    );
    expect(ackRes.deliveries).toHaveLength(0);
    expect(
      server.ctx.orgGuardrailService.listEvents(projectId).some((e) => e.guardrailCode === "ack_suppressed"),
    ).toBe(true);

    // Idempotency prevents double turn
    const t1 = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: director.memberId,
      triggerKind: "manual",
      idempotencyKey: "same-key-1",
    });
    const t2 = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: director.memberId,
      triggerKind: "manual",
      idempotencyKey: "same-key-1",
    });
    expect(t2.deduplicated).toBe(true);
    expect(t2.turn.id).toBe(t1.turn.id);
    await waitUntil(() => server.ctx.botTurnRunner.getTurnDetail(projectId, t1.turn.id)?.status === "noop");

    // Rate limit (hourly = 1) — enforced on autonomous turns (never blocks human conversation)
    server.ctx.dispatcherService.updateSettings({
      orgSettings: { guardrails: { maxTurnsPerBotPerHour: 1 } },
    });
    const rateHeld = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: director.memberId,
      triggerKind: "system",
      idempotencyKey: "rate-check",
    });
    expect(rateHeld.held).toBe(true);
    expect(rateHeld.turn.heldReason).toBe("rate_limit_hour");

    // Budget exhausted — enforced on autonomous turns (human manual trigger stays unblocked)
    server.ctx.dispatcherService.updateSettings({
      orgSettings: { guardrails: { maxTurnsPerBotPerHour: 30, defaultBotDailyUsd: 0.005 } },
    });
    const budgetHeld = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: director.memberId,
      triggerKind: "system",
      idempotencyKey: "budget-check",
    });
    expect(budgetHeld.held).toBe(true);
    expect(budgetHeld.turn.heldReason).toBe("budget_exceeded");

    // Consecutive empty turns auto-pause bot
    server.ctx.dispatcherService.updateSettings({
      orgSettings: {
        guardrails: { maxTurnsPerBotPerHour: 30, defaultBotDailyUsd: 100, maxConsecutiveEmptyTurns: 2 },
      },
    });
    fakeBot.handler = async () => ({
      outputText: "",
      driverName: fakeBot.driverName,
      totalTokens: 10,
      estimatedCostUsd: 0.001,
    });
    // Wait: empty string is treated as NO_REPLY by isNoReplyResponse, test explicit empty_turn via guardrail service
    const streak1 = server.ctx.orgGuardrailService.recordTurnCompletionAndCheckEmptyStreak(
      projectId,
      director.memberId,
      "empty_turn",
    );
    expect(streak1.autoPaused).toBe(false);
    const streak2 = server.ctx.orgGuardrailService.recordTurnCompletionAndCheckEmptyStreak(
      projectId,
      director.memberId,
      "empty_turn",
    );
    expect(streak2.autoPaused).toBe(true);

    const pausedHeld = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: director.memberId,
      triggerKind: "manual",
      idempotencyKey: "paused-check",
    });
    expect(pausedHeld.held).toBe(true);
    expect(pausedHeld.turn.heldReason).toBe("bot_paused");
  });

  it("prevents confused-deputy privilege escalation and never occupies WorkerSlots", async () => {
    const fakeBot = new FakeBotDriver();
    const { server, adminCookie, adminMemberId, lowUser, projectId, director } = await bootServer(fakeBot);

    const wiRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items`,
      headers: { cookie: adminCookie },
      payload: { title: "测试工单权限", doneMeans: "完成验收" },
    });
    const itemId = wiRes.json().item.id as string;

    let observedSlots = -1;
    let routeError: string | null = null;
    fakeBot.handler = async (req) => {
      observedSlots = server.schedulingOrchestrator.slots.activeCount();
      try {
        await req.callTool("org_route_ticket", {
          itemId,
          title: "越权工单",
          mandate: "请完成需求调研，具体方案由 Worker 自主设计。",
        });
        routeError = null;
      } catch (err) {
        routeError = err instanceof Error ? err.message : String(err);
      }
      return {
        outputText: routeError ? `DENIED: ${routeError}` : "DISPATCHED",
        driverName: fakeBot.driverName,
        totalTokens: 200,
        estimatedCostUsd: 0.05,
      };
    };

    // Low-privilege user invokes high-privilege director -> CONFUSED_DEPUTY_DENIED
    const deniedTurn = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: director.memberId,
      triggerKind: "manual",
      onBehalfOfMemberId: lowUser.memberId,
      onBehalfOfUserId: lowUser.userId,
      idempotencyKey: "cd-deny",
    });
    await waitUntil(() =>
      ["completed", "noop", "failed"].includes(
        server.ctx.botTurnRunner.getTurnDetail(projectId, deniedTurn.turn.id)?.status ?? "",
      ),
    );
    expect(observedSlots).toBe(0);
    expect(routeError).toContain("混淆代理防护");
    expect(
      server.ctx.orgGuardrailService.listEvents(projectId).some((e) => e.guardrailCode === "confused_deputy_denied"),
    ).toBe(true);

    // Owner invokes same director -> allowed and persists action + cost attribution
    const allowedTurn = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: director.memberId,
      triggerKind: "manual",
      triggerItemId: itemId,
      onBehalfOfMemberId: adminMemberId,
      idempotencyKey: "cd-allow",
    });
    await waitUntil(() =>
      ["completed", "noop", "failed"].includes(
        server.ctx.botTurnRunner.getTurnDetail(projectId, allowedTurn.turn.id)?.status ?? "",
      ),
    );
    expect(routeError).toBeNull();

    const replayRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/turns/${allowedTurn.turn.id}`,
      headers: { cookie: adminCookie },
    });
    expect(replayRes.statusCode).toBe(200);
    expect(replayRes.json().turn.toolCallCount).toBe(1);
    expect(replayRes.json().turn.actions[0].toolName).toBe("org_route_ticket");

    const costsRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/costs`,
      headers: { cookie: adminCookie },
    });
    expect(costsRes.statusCode).toBe(200);
    // Allowed turn dispatches a ticket whose terminal transition may schedule a pass-through turn
    expect(costsRes.json().coordinationTurns).toBeGreaterThanOrEqual(2);
    expect(costsRes.json().coordinationTokens).toBeGreaterThanOrEqual(400);
    expect(costsRes.json().byItem.some((i: { itemId: string }) => i.itemId === itemId)).toBe(true);
    const projectTurns = server.ctx.botTurnRunner.listProjectTurns(projectId);
    expect(projectTurns.some((t) => t.id === deniedTurn.turn.id)).toBe(true);
    expect(projectTurns.some((t) => t.id === allowedTurn.turn.id)).toBe(true);
  });

  it("enforces R0/R1/R2 read scopes, symlink/secret protection, private DM isolation, and member proposal approval", async () => {
    const fakeBot = new FakeBotDriver();
    const { server, adminCookie, lowUser, projectId, director } = await bootServer(fakeBot);

    // Director defaults to R0 -> R1 readProjectDoc denied
    expect(() =>
      server.ctx.memberReadContextGateway.readProjectDoc(projectId, director.memberId, "docs/design.md"),
    ).toThrow(/R1/);

    // Specialist template defaults to R1 -> can read docs/design.md (redacted), blocked on .env, .., symlink escape, R2
    const specRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/members/instantiate-from-template`,
      headers: { cookie: adminCookie },
      payload: { templateIdOrSlug: "starter-specialist-bot", displayName: "文档 Bot", reportsToMemberId: director.memberId },
    });
    const specId = specRes.json().member.memberId as string;

    const doc = server.ctx.memberReadContextGateway.readProjectDoc(projectId, specId, "docs/design.md");
    expect(doc.content).toContain("# Design Doc");
    expect(doc.content).not.toContain("super_secret_123456");
    expect(doc.content).toContain("[REDACTED]");

    expect(() =>
      server.ctx.memberReadContextGateway.readProjectDoc(projectId, specId, ".env"),
    ).toThrow();
    expect(() =>
      server.ctx.memberReadContextGateway.readProjectDoc(projectId, specId, "../outside.txt"),
    ).toThrow();
    expect(() =>
      server.ctx.memberReadContextGateway.readProjectDoc(projectId, specId, "docs/escape.md"),
    ).toThrow();
    expect(() =>
      server.ctx.memberReadContextGateway.readDiffSummary(projectId, specId, {}),
    ).toThrow(/R2/);

    // Private DM: org_memory_* tools are completely removed from gsorg (persona-only memory maintained by humans)
    const dmRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads`,
      headers: { cookie: adminCookie },
      payload: { kind: "dm", title: "私聊", isPrivate: true, participants: [specId] },
    });
    const dmThreadId = dmRes.json().thread.id as string;
    let memError: string | null = null;
    fakeBot.handler = async (req) => {
      try {
        await req.callTool("org_memory_note", { text: "私聊里提到的保密偏好" });
      } catch (err) {
        memError = err instanceof Error ? err.message : String(err);
      }
      return { outputText: "NO_REPLY", driverName: fakeBot.driverName, totalTokens: 50, estimatedCostUsd: 0.001 };
    };
    await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${dmThreadId}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "question", bodyMd: "这是私聊内容", recipientMemberIds: [specId] },
    });
    await waitUntil(() => memError !== null);
    expect(memError).toMatch(/not allowed|TOOL_NOT_FOUND|Unknown|forbidden|不允许/i);
    const dmTurns = server.ctx.botTurnRunner.listMemberTurns(projectId, specId);
    expect(dmTurns.length).toBeGreaterThanOrEqual(1);
    const dmSnap = dmTurns[0]!.inputSnapshot as Record<string, unknown>;
    expect(dmSnap.personaPreferenceCount).toBe(0);
    expect(Array.isArray(dmSnap.liveContextSources)).toBe(true);
    expect(dmSnap.liveContextSources).toContain("org_message");

    // Pass-through: direct @spec skips director
    const directorTurnsBefore = server.ctx.botTurnRunner.listMemberTurns(projectId, director.memberId).length;
    const chanRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads`,
      headers: { cookie: adminCookie },
      payload: { kind: "channel", title: "直达测试", participants: [director.memberId, specId] },
    });
    const specSlug = specRes.json().member.slug as string;
    await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${chanRes.json().thread.id}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "question", bodyMd: `@${specSlug} 请检查文档完整性` },
    });
    await waitUntil(() => server.ctx.botTurnRunner.listMemberTurns(projectId, specId).length >= 2);
    expect(server.ctx.botTurnRunner.listMemberTurns(projectId, director.memberId).length).toBe(directorTurnsBefore);

    // Bot proposes new member (never created directly); low user gets 403; Owner approves -> member created
    const propRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/proposals`,
      headers: { cookie: adminCookie },
      payload: {
        kind: "bot",
        templateIdOrSlug: "starter-qa-reviewer-bot",
        displayName: "提议的QA机器人",
        purposeMd: "负责独立盲审验收",
        reportsToMemberId: director.memberId,
      },
    });
    expect(propRes.statusCode).toBe(201);
    const proposalId = propRes.json().proposal.id as string;

    const deniedDecide = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/proposals/${proposalId}/decide`,
      headers: { cookie: lowUser.cookie },
      payload: { decision: "approved" },
    });
    expect(deniedDecide.statusCode).toBe(403);

    const okDecide = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/proposals/${proposalId}/decide`,
      headers: { cookie: adminCookie },
      payload: { decision: "approved", note: "准许组建 QA" },
    });
    expect(okDecide.statusCode).toBe(200);
    expect(okDecide.json().proposal.status).toBe("approved");
    expect(okDecide.json().createdMember.displayName).toBe("提议的QA机器人");
  });

  it("enforces thread roundtrip limit, R2 slice scope, concurrent BotTurnPool isolation, and ticket circuit breaker", async () => {
    const fakeBot = new FakeBotDriver();
    const { server, adminCookie, projectId, director } = await bootServer(fakeBot);

    const artRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/members/instantiate-from-template`,
      headers: { cookie: adminCookie },
      payload: {
        templateIdOrSlug: "starter-specialist-bot",
        displayName: "R2专员Bot",
        reportsToMemberId: director.memberId,
      },
    });
    const artBotId = artRes.json().member.memberId as string;

    // 1. Thread consecutive bot message roundtrip limit
    server.ctx.dispatcherService.updateSettings({
      orgSettings: { guardrails: { maxHopCount: 10, maxConsecutiveBotMessagesInThread: 2 } },
    });
    const chRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads`,
      headers: { cookie: adminCookie },
      payload: { kind: "channel", title: "往返限制测试", participants: [director.memberId, artBotId] },
    });
    const chId = chRes.json().thread.id as string;
    server.ctx.orgMessageBus.postMessage(
      projectId,
      chId,
      { msgType: "chat", bodyMd: "第一条详细说明消息内容", recipientMemberIds: [artBotId] },
      { memberId: director.memberId, isBot: true },
    );
    server.ctx.orgMessageBus.postMessage(
      projectId,
      chId,
      { msgType: "chat", bodyMd: "第二条详细说明消息内容", recipientMemberIds: [director.memberId] },
      { memberId: artBotId, isBot: true },
    );
    const heldRoundtrip = server.ctx.orgMessageBus.postMessage(
      projectId,
      chId,
      { msgType: "question", bodyMd: "第三条应该触发往返上限", recipientMemberIds: [artBotId] },
      { memberId: director.memberId, isBot: true },
    );
    expect(heldRoundtrip.deliveries.some((d) => d.status === "held" && d.heldReason === "thread_bot_roundtrip_limit")).toBe(true);

    // 2. R2 read scope clamps specialist archetype to R1, and allows bounded file slice on manager archetype when explicitly enabled
    await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/org/settings`,
      headers: { cookie: adminCookie },
      payload: { allowR2CodeSummary: true },
    });
    const artProfile = server.ctx.memberProfileService.ensureBotProfileForMember(artBotId);
    server.ctx.memberProfileService.updateProfile(
      projectId,
      artBotId,
      { expectedVersion: artProfile.profileVersion, readScope: { tier: "R2", allowedDocGlobs: ["docs/**"] } },
      {},
    );
    expect(server.ctx.memberReadContextGateway.getEffectiveReadScope(projectId, artBotId).tier).toBe("R1");
    expect(() =>
      server.ctx.memberReadContextGateway.readDiffSummary(projectId, artBotId, {
        relPath: "docs/design.md",
        startLine: 1,
        endLine: 1,
      }),
    ).toThrow(/R2/);

    const mgrTplRes = await server.app.inject({
      method: "POST",
      url: "/api/member-templates",
      headers: { cookie: adminCookie },
      payload: {
        slug: "r2-manager-lead-bot",
        name: "R2主管Bot",
        category: "engineering",
        kind: "bot",
        archetypeId: "manager",
        defaultTitle: "研发主管",
        charterMd: "主管级只读协调者，可按需读取 R2 代码摘要。",
        readScope: { tier: "R2", allowedDocGlobs: ["docs/**"] },
      },
    });
    expect(mgrTplRes.statusCode).toBe(201);
    const mgrRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/members/instantiate-from-template`,
      headers: { cookie: adminCookie },
      payload: {
        templateIdOrSlug: mgrTplRes.json().template.id,
        displayName: "R2研发主管Bot",
        reportsToMemberId: director.memberId,
      },
    });
    expect(mgrRes.statusCode).toBe(201);
    const mgrBotId = mgrRes.json().member.memberId as string;
    const mgrProfile = server.ctx.memberProfileService.ensureBotProfileForMember(mgrBotId);
    server.ctx.memberProfileService.updateProfile(
      projectId,
      mgrBotId,
      { expectedVersion: mgrProfile.profileVersion, readScope: { tier: "R2", allowedDocGlobs: ["docs/**"] } },
      {},
    );
    const slice = server.ctx.memberReadContextGateway.readDiffSummary(projectId, mgrBotId, {
      relPath: "docs/design.md",
      startLine: 1,
      endLine: 1,
    });
    expect(slice.mode).toBe("file_slice");
    expect(slice.content).toContain("# Design Doc");
    expect(() =>
      server.ctx.memberReadContextGateway.readDiffSummary(projectId, mgrBotId, { relPath: ".env" }),
    ).toThrow();

    // 3. Concurrent BotTurnPool execution never occupies WorkerSlots
    let peakActiveBots = 0;
    let currentActiveBots = 0;
    let slotsDuringBots = -1;
    let releaseBoth!: () => void;
    const gate = new Promise<void>((r) => {
      releaseBoth = r;
    });
    fakeBot.handler = async () => {
      currentActiveBots += 1;
      if (currentActiveBots > peakActiveBots) peakActiveBots = currentActiveBots;
      slotsDuringBots = server.schedulingOrchestrator.slots.activeCount();
      if (currentActiveBots >= 2) releaseBoth();
      await Promise.race([gate, new Promise((r) => setTimeout(r, 1500))]);
      currentActiveBots -= 1;
      return { outputText: "NO_REPLY", driverName: fakeBot.driverName, totalTokens: 10, estimatedCostUsd: 0.001 };
    };
    server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: director.memberId,
      triggerKind: "manual",
      idempotencyKey: "conc-dir",
    });
    server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: artBotId,
      triggerKind: "manual",
      idempotencyKey: "conc-art",
    });
    await waitUntil(() => peakActiveBots >= 2, 3000, "2 concurrent bot turns");
    expect(slotsDuringBots).toBe(0);

    // 4. Ticket failure circuit breaker (3 same-fingerprint failures -> item transitions to needs_you)
    const wiRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items`,
      headers: { cookie: adminCookie },
      payload: { title: "熔断测试任务", doneMeans: "完成修复" },
    });
    const itemId = wiRes.json().item.id as string;
    const insertFailTicket = (idx: number) => {
      const tid = `tkt-cb-${idx}`;
      const now = Date.now();
      server.db
        .prepare(
          `INSERT INTO scheduling_tickets (
             id, project_id, title, mandate, role_label, status, workspace_mode,
             depends_on_json, provider_id, owner_member_id, item_id,
             latest_report_json, retained_reason, created_at, updated_at
           ) VALUES (?, ?, ?, 'mandate', 'worker', 'failed', 'isolated_worktree', '[]', 'fake', ?, ?, ?, 'boom', ?, ?)`,
        )
        .run(
          tid,
          projectId,
          `失败工单 ${idx}`,
          artBotId,
          itemId,
          JSON.stringify({ state: "failed", summary: "TypeError line 42 build failed" }),
          now,
          now,
        );
      return tid;
    };
    insertFailTicket(1);
    insertFailTicket(2);
    const lastTid = insertFailTicket(3);
    server.ctx.botTurnRunner.onTicketResultForBot(lastTid);
    const updatedItem = server.ctx.workItemService.getWorkItem(projectId, itemId);
    // Separation-of-duties (Wave B-2, C9): active owning bot is awakened with circuitBreakerTripped instead of mutating WorkItem status
    expect(updatedItem?.status).toBe("planned");
    expect(
      server.ctx.orgGuardrailService.listEvents(projectId).some((e) => e.guardrailCode === "ticket_circuit_breaker"),
    ).toBe(true);
    const cbTurn = server.ctx.botTurnRunner
      .listProjectTurns(projectId, 20)
      .find((t) => t.memberId === artBotId && t.triggerKind === "ticket_result");
    expect(cbTurn).toBeTruthy();
    expect(cbTurn?.inputSnapshot.closureMode).toBe("immediate_attention");
    expect(cbTurn?.inputSnapshot.circuitBreakerTripped).toBe(true);
  });
});
