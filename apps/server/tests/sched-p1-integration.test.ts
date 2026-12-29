import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assertBotToolSurfaceReadOnlyAndCoordination } from "@gamestudio/protocol";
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
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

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
      inputTokens: 60,
      outputTokens: 20,
      totalTokens: 80,
      estimatedCostUsd: 0.002,
    };
  }
}

describe("Unified Scheduling Phase 1 Integration: P1-2 runtime x P1-3 tools & dynamic groups", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootServer(opts?: { deferBackgroundStart?: boolean }) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-sched-p1-int-"));
    const ws = path.join(tmp, "ws-p1");
    fs.mkdirSync(ws, { recursive: true });
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));

    const fakeBot = new FakeBotDriver();
    const fakeAcp = new FakeAcpDriver();
    fakeAcp.onWorkerSession = async () => "worker acknowledged";

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: tmp,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "sched-p1-int-secret-0123456789abcdef",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      {
        runtimeDriver: fakeAcp,
        botDriver: fakeBot,
        deferBackgroundStart: opts?.deferBackgroundStart ?? false,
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

    const pRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie: adminCookie },
      payload: {
        slug: "p1-integration",
        name: "Phase 1 联调项目",
        engineType: "web",
        orgTemplateSlug: "starter-solo",
      },
    });
    expect(pRes.statusCode).toBe(201);
    const projectId = pRes.json().project.id as string;

    const now = Date.now();
    server.db
      .prepare("UPDATE project_dispatch_threads SET orca_repo_path = ? WHERE project_id = ?")
      .run(ws, projectId);
    server.db
      .prepare(
        "INSERT OR IGNORE INTO project_dispatch_threads (project_id, orca_repo_path, status, created_at, updated_at) VALUES (?, ?, 'idle', ?, ?)",
      )
      .run(projectId, ws, now, now);

    const members = server.ctx.memberTemplateService.listProjectOrgMembers(projectId);
    const director = members.find((m) => m.orgRole === "director")!;

    const seedMission = (id: string, originThreadId: string | null = null) => {
      const ts = Date.now();
      server.db
        .prepare(
          `INSERT INTO supervisor_missions (
             id, project_id, scope_kind, origin_thread_id, owner_member_id, title, status, created_at, updated_at
           ) VALUES (?, ?, 'project', ?, ?, '联调根任务', 'in_progress', ?, ?)`,
        )
        .run(id, projectId, originThreadId, director.memberId, ts, ts);
      return id;
    };

    const addBot = async (
      displayName: string,
      opts2?: {
        templateSlug?: string;
        autonomy?: string;
        permissions?: Record<string, boolean>;
      },
    ) => {
      const res = await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/org/members/instantiate-from-template`,
        headers: { cookie: adminCookie },
        payload: {
          templateIdOrSlug: opts2?.templateSlug ?? "starter-specialist-bot",
          displayName,
          reportsToMemberId: director.memberId,
          ...(opts2?.autonomy ? { botProfileOverrides: { autonomy: opts2.autonomy } } : {}),
          ...(opts2?.permissions ? { permissionsOverride: opts2.permissions } : {}),
        },
      });
      expect(res.statusCode).toBe(201);
      return res.json().member.memberId as string;
    };

    const runBotTool = async <T = unknown>(
      memberId: string,
      toolName: string,
      args: Record<string, unknown>,
      extra?: { triggerThreadId?: string | null },
    ): Promise<{ ok: true; result: T } | { ok: false; error: Error }> => {
      let targetTurnId: string | null = null;
      let outcome: { ok: true; result: T } | { ok: false; error: Error } = {
        ok: false,
        error: new Error("Bot handler did not execute"),
      };
      fakeBot.handler = async (req) => {
        if (req.memberId !== memberId || (targetTurnId && req.turnId !== targetTurnId)) {
          return {
            outputText: "NO_REPLY",
            driverName: fakeBot.driverName,
            totalTokens: 0,
            estimatedCostUsd: 0,
          };
        }
        try {
          const result = (await req.callTool(toolName, args)) as T;
          outcome = { ok: true, result };
          return {
            outputText: "DONE",
            driverName: fakeBot.driverName,
            totalTokens: 50,
            estimatedCostUsd: 0.001,
          };
        } catch (err) {
          outcome = {
            ok: false,
            error: err instanceof Error ? err : new Error(String(err)),
          };
          return {
            outputText: "NO_REPLY",
            driverName: fakeBot.driverName,
            totalTokens: 10,
            estimatedCostUsd: 0,
          };
        }
      };
      const turn = server.ctx.botTurnRunner.scheduleBotTurn({
        projectId,
        memberId,
        triggerKind: "manual",
        threadId: extra?.triggerThreadId ?? null,
        onBehalfOfMemberId: adminMemberId,
        idempotencyKey: `int:${memberId}:${toolName}:${Math.random()}`,
      });
      targetTurnId = turn.turn.id;
      expect(turn.held).toBe(false);
      await waitUntil(() =>
        ["completed", "noop", "failed"].includes(
          server.ctx.botTurnRunner.getTurnDetail(projectId, turn.turn.id)?.status ?? "",
        ),
      );
      fakeBot.handler = undefined;
      return outcome;
    };

    return {
      server,
      fakeBot,
      adminMemberId,
      projectId,
      director,
      seedMission,
      addBot,
      runBotTool,
    };
  }

  it("aligns MemberReadContextGateway prompt tool list 100% with MCP tools/list across director, specialist, and read_only bots", async () => {
    const { server, projectId, director, addBot } = await bootServer();
    const specialistId = await addBot("专员Bot", {
      permissions: { create_group: false, message: true, dispatch: true },
    });
    const readOnlyId = await addBot("只读审校Bot", {
      autonomy: "read_only",
      permissions: { create_group: true, message: true },
    });

    await server.schedulingOrchestrator.mcpGateway.start();

    const listMcpTools = async (
      memberId: string,
      assembled: ReturnType<typeof server.ctx.memberReadContextGateway.assembleBotTurnContext>,
    ) => {
      const token = server.schedulingOrchestrator.mcpGateway.issueToken({
        role: "bot",
        projectId,
        memberId,
        botTurnId: `bturn-int-${memberId}`,
        readScopeTier: assembled.readScopeTier,
        botAutonomy: assembled.botAutonomy,
        canCreateGroup: assembled.canCreateGroup,
      });
      try {
        const url = server.schedulingOrchestrator.mcpGateway.getHttpMcpUrl(token);
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
        });
        const json = (await res.json()) as {
          result: { tools: Array<{ name: string }> };
        };
        return json.result.tools.map((t) => t.name);
      } finally {
        server.schedulingOrchestrator.mcpGateway.revokeToken(token);
      }
    };

    // Director: includes all multi-agent & dynamic group tools
    const dirCtx = server.ctx.memberReadContextGateway.assembleBotTurnContext({
      projectId,
      memberId: director.memberId,
      triggerKind: "manual",
      manualPrompt: "检查工具清单",
    });
    const dirMcpTools = await listMcpTools(director.memberId, dirCtx);
    expect([...dirMcpTools].sort()).toEqual([...dirCtx.allowedTools].sort());
    expect(assertBotToolSurfaceReadOnlyAndCoordination(dirMcpTools)).toEqual({
      valid: true,
      forbiddenTools: [],
    });
    for (const expected of [
      "org_route_ticket",
      "org_explore",
      "org_retry_ticket",
      "org_stop_ticket",
      "org_message_ticket",
      "org_create_group",
      "org_conclude_group",
      "org_update_work_item",
      "org_submit_work_item_for_review",
      "org_complete_work_item",
    ]) {
      expect(dirCtx.allowedTools).toContain(expected);
      expect(dirCtx.prompt).toContain(expected);
    }

    // Specialist (create_group: false): excludes group lifecycle tools, retains org_message_ticket
    const specCtx = server.ctx.memberReadContextGateway.assembleBotTurnContext({
      projectId,
      memberId: specialistId,
      triggerKind: "manual",
      manualPrompt: "检查工具清单",
    });
    const specMcpTools = await listMcpTools(specialistId, specCtx);
    expect([...specMcpTools].sort()).toEqual([...specCtx.allowedTools].sort());
    expect(specCtx.canCreateGroup).toBe(false);
    expect(specCtx.allowedTools).toContain("org_message_ticket");
    expect(specCtx.allowedTools).not.toContain("org_create_group");
    expect(specCtx.allowedTools).not.toContain("org_conclude_group");
    expect(specCtx.prompt).not.toContain("org_create_group");
    expect(specCtx.prompt).not.toContain("org_conclude_group");

    // read_only autonomy (even with create_group: true): excludes group lifecycle tools, retains org_message_ticket
    const roCtx = server.ctx.memberReadContextGateway.assembleBotTurnContext({
      projectId,
      memberId: readOnlyId,
      triggerKind: "manual",
      manualPrompt: "检查工具清单",
    });
    const roMcpTools = await listMcpTools(readOnlyId, roCtx);
    expect([...roMcpTools].sort()).toEqual([...roCtx.allowedTools].sort());
    expect(roCtx.botAutonomy).toBe("read_only");
    expect(roCtx.canCreateGroup).toBe(false);
    expect(roCtx.allowedTools).toContain("org_message_ticket");
    expect(roCtx.allowedTools).not.toContain("org_create_group");
    expect(roCtx.allowedTools).not.toContain("org_conclude_group");
    expect(roCtx.prompt).not.toContain("org_create_group");
    expect(roCtx.prompt).not.toContain("org_conclude_group");
  });

  it("enforces dynamic_group_turn_cap and dynamic_group_message_cap after org_create_group and blocks wakes with 0 tokens after org_conclude_group", async () => {
    const { server, fakeBot, adminMemberId, projectId, director, seedMission, addBot, runBotTool } =
      await bootServer();

    const parentThread = server.ctx.orgMessageBus.createThread(
      projectId,
      { kind: "channel", title: "联调父线程", participants: [director.memberId] },
      { memberId: director.memberId, isSystem: true },
    );
    const missionId = seedMission("mis-int-1", parentThread.id);
    const botA = await addBot("数值BotA");
    const botB = await addBot("关卡BotB");

    // Create dynamic group via org_create_group (balanced defaults: 8 messages, 2 turns/member)
    const createRes = await runBotTool<{
      created: boolean;
      threadId: string;
      maxMessages: number;
      maxTurnsPerMember: number;
      groupStatus: string;
    }>(director.memberId, "org_create_group", {
      title: "P1 跨轨动态群",
      participantMemberIds: [botA, botB],
      missionId,
      initialPromptMd: "请对齐本轮关卡掉落阈值。",
    });
    expect(createRes.ok, createRes.ok ? "" : createRes.error.message).toBe(true);
    if (!createRes.ok) return;
    const threadId = createRes.result.threadId;
    expect(createRes.result.created).toBe(true);
    expect(createRes.result.maxMessages).toBe(8);
    expect(createRes.result.maxTurnsPerMember).toBe(2);

    const threadRow = server.db
      .prepare(
        `SELECT is_dynamic_group, group_max_messages, group_max_turns_per_member, group_status, mission_id
         FROM org_threads WHERE id = ?`,
      )
      .get(threadId) as {
      is_dynamic_group: number;
      group_max_messages: number;
      group_max_turns_per_member: number;
      group_status: string;
      mission_id: string | null;
    };
    expect(threadRow).toEqual({
      is_dynamic_group: 1,
      group_max_messages: 8,
      group_max_turns_per_member: 2,
      group_status: "active",
      mission_id: missionId,
    });

    // Post 2 non-system messages authored by botA (total non-system msgs = 3 < 8; botA turns = 2)
    for (let i = 1; i <= 2; i++) {
      server.ctx.orgMessageBus.postMessage(
        projectId,
        threadId,
        {
          msgType: "chat",
          bodyMd: `botA 第 ${i} 条实质性对齐意见：建议第一层掉落维持基准权重。`,
        },
        { memberId: botA, isBot: true },
      );
    }

    const turnCapA = server.ctx.orgGuardrailService.checkPreTurnGuardrails({
      projectId,
      memberId: botA,
      hopCount: 0,
      threadId,
      isDirector: false,
    });
    expect(turnCapA.allowed).toBe(false);
    expect(turnCapA.heldReason).toBe("dynamic_group_turn_cap");
    expect(turnCapA.shouldEscalate).toBe(false);
    expect(turnCapA.detail?.maxTurnsPerMember).toBe(2);

    const allowB = server.ctx.orgGuardrailService.checkPreTurnGuardrails({
      projectId,
      memberId: botB,
      hopCount: 0,
      threadId,
      isDirector: false,
    });
    expect(allowB.allowed).toBe(true);

    // Post 5 more non-system human messages -> total non-system msgs = 8 (message cap)
    for (let i = 1; i <= 5; i++) {
      server.ctx.orgMessageBus.postMessage(
        projectId,
        threadId,
        {
          msgType: "status",
          bodyMd: `制作人补充约束 #${i}：记录当前对齐进度。`,
        },
        { memberId: adminMemberId, isBot: false },
      );
    }

    const msgCapB = server.ctx.orgGuardrailService.checkPreTurnGuardrails({
      projectId,
      memberId: botB,
      hopCount: 0,
      threadId,
      isDirector: false,
    });
    expect(msgCapB.allowed).toBe(false);
    expect(msgCapB.heldReason).toBe("dynamic_group_message_cap");
    expect(msgCapB.shouldEscalate).toBe(true);
    expect(msgCapB.detail?.requiresDirectorClosure).toBe(true);
    expect(msgCapB.detail?.maxMessages).toBe(8);

    const msgGuard = server.ctx.orgGuardrailService.checkMessageGuardrails({
      projectId,
      threadId,
      senderKind: "bot",
      msgType: "chat",
      bodyMd: "尝试继续发言补充更多细节。",
      hopCount: 0,
    });
    expect(msgGuard.action).toBe("hold_and_escalate");
    expect(msgGuard.heldReason).toBe("dynamic_group_message_cap");
    expect(msgGuard.detail?.requiresDirectorClosure).toBe(true);

    // Conclude and archive with >300-char summary -> clamped <= 300 chars and posted to parent thread
    const concludeRes = await runBotTool<{
      threadId: string;
      groupStatus: string;
      concludedAt: number;
      summaryMd: string;
      parentMessageId: string | null;
    }>(director.memberId, "org_conclude_group", {
      threadId,
      summaryMd: "结项摘要".repeat(120),
      archive: true,
      missionId,
    });
    expect(concludeRes.ok, concludeRes.ok ? "" : concludeRes.error.message).toBe(true);
    if (!concludeRes.ok) return;
    expect(concludeRes.result.groupStatus).toBe("archived");
    expect(typeof concludeRes.result.concludedAt).toBe("number");
    expect(concludeRes.result.concludedAt).toBeGreaterThan(0);
    expect(concludeRes.result.summaryMd.length).toBeLessThanOrEqual(300);
    expect(concludeRes.result.parentMessageId).toBeTruthy();

    const parentMsgs = server.db
      .prepare("SELECT body_md FROM org_messages WHERE thread_id = ?")
      .all(parentThread.id) as Array<{ body_md: string }>;
    expect(parentMsgs).toHaveLength(1);
    expect(parentMsgs[0]!.body_md.length).toBeLessThanOrEqual(300);

    // Path A: scheduleBotTurn intercepts concluded dynamic group before driver (0 tokens)
    fakeBot.turns.length = 0;
    const heldSched = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: botA,
      triggerKind: "manual",
      threadId,
      onBehalfOfMemberId: adminMemberId,
      idempotencyKey: `int:after-conclude:${Date.now()}`,
    });
    expect(heldSched.held).toBe(true);
    expect(heldSched.turn.status).toBe("held");
    expect(heldSched.turn.outcome).toBe("held");
    expect(heldSched.turn.heldReason).toBe("dynamic_group_concluded");
    expect(heldSched.turn.totalTokens).toBe(0);
    expect(fakeBot.turns).toHaveLength(0);
  });

  it("intercepts already-queued bot turns in executeQueuedTurn before calling driver when group is concluded", async () => {
    const { server, fakeBot, adminMemberId, projectId, director, seedMission, addBot } =
      await bootServer({ deferBackgroundStart: true });

    const parentThread = server.ctx.orgMessageBus.createThread(
      projectId,
      { kind: "channel", title: "竞态联调父线程", participants: [director.memberId] },
      { memberId: director.memberId, isSystem: true },
    );
    const missionId = seedMission("mis-int-race", parentThread.id);
    const botA = await addBot("竞态BotA");

    const runDirectorToolManually = async <T = unknown>(
      toolName: string,
      args: Record<string, unknown>,
    ): Promise<T> => {
      let captured: T | undefined;
      fakeBot.handler = async (req) => {
        captured = (await req.callTool(toolName, args)) as T;
        return {
          outputText: "DONE",
          driverName: fakeBot.driverName,
          totalTokens: 20,
          estimatedCostUsd: 0.0005,
        };
      };
      const setupTurn = server.ctx.botTurnRunner.scheduleBotTurn({
        projectId,
        memberId: director.memberId,
        triggerKind: "manual",
        threadId: parentThread.id,
        onBehalfOfMemberId: adminMemberId,
        idempotencyKey: `int:race-setup:${toolName}:${Date.now()}`,
      });
      await server.ctx.botTurnRunner.executeQueuedTurn(setupTurn.turn.id);
      fakeBot.handler = undefined;
      return captured as T;
    };

    // Create dynamic group via org_create_group while background drain is paused
    const created = await runDirectorToolManually<{ threadId: string }>("org_create_group", {
      title: "竞态收口群",
      participantMemberIds: [botA],
      missionId,
    });
    expect(created.threadId).toBeTruthy();

    // Schedule while active -> stays queued (deferBackgroundStart: true)
    const queued = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: botA,
      triggerKind: "manual",
      threadId: created.threadId,
      onBehalfOfMemberId: adminMemberId,
      idempotencyKey: `int:race-queued:${Date.now()}`,
    });
    expect(queued.held).toBe(false);
    expect(queued.turn.status).toBe("queued");

    // Conclude dynamic group via org_conclude_group before executeQueuedTurn fires
    await runDirectorToolManually("org_conclude_group", {
      threadId: created.threadId,
      summaryMd: "已完成结论并归档。",
      archive: true,
      missionId,
    });

    fakeBot.turns.length = 0;
    const executed = await server.ctx.botTurnRunner.executeQueuedTurn(queued.turn.id);
    expect(executed).not.toBeNull();
    expect(executed!.status).toBe("held");
    expect(executed!.outcome).toBe("held");
    expect(executed!.heldReason).toBe("dynamic_group_concluded");
    expect(executed!.totalTokens).toBe(0);
    expect(fakeBot.turns).toHaveLength(0);

    const guardrailRow = server.db
      .prepare(
        `SELECT guardrail_code FROM org_guardrail_events
         WHERE project_id = ? AND turn_id = ?
         LIMIT 1`,
      )
      .get(projectId, queued.turn.id) as { guardrail_code: string } | undefined;
    expect(guardrailRow?.guardrail_code).toBe("dynamic_group_concluded");
  });
});
