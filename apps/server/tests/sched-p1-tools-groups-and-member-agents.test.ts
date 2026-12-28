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
import { BOT_TOOL_NAMES } from "../src/scheduling/scheduling-mcp-gateway.js";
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
      inputTokens: 80,
      outputTokens: 20,
      totalTokens: 100,
      estimatedCostUsd: 0.005,
    };
  }
}

describe("Unified Scheduling P1-3: tool parity, dynamic groups, atomic assignee wake & member agents API", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootServer(opts?: { botDriver?: FakeBotDriver; acpDriver?: FakeAcpDriver }) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-sched-p1-3-"));
    const ws1 = path.join(tmp, "ws-p1");
    const ws2 = path.join(tmp, "ws-p2");
    fs.mkdirSync(ws1, { recursive: true });
    fs.mkdirSync(ws2, { recursive: true });
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));

    const fakeBot = opts?.botDriver ?? new FakeBotDriver();
    const fakeAcp = opts?.acpDriver ?? new FakeAcpDriver();
    fakeAcp.onWorkerSession = async () => "worker acknowledged";

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: tmp,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "sched-p1-3-secret-0123456789abcdef",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      {
        runtimeDriver: fakeAcp,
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
      role: "member" | "producer",
      permissions: string[],
      allProjects = true,
      preset?: "viewer",
    ) => {
      const cu = await server.app.inject({
        method: "POST",
        url: "/api/users",
        headers: { cookie: adminCookie },
        payload: {
          username,
          displayName,
          password: "user-password-123",
          role,
          ...(preset ? { preset } : {}),
          allProjects,
          permissions,
          mustChangePassword: false,
        },
      });
      expect(cu.statusCode).toBe(201);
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

    const p1Res = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie: adminCookie },
      payload: {
        slug: "p1-sched",
        name: "项目一",
        engineType: "web",
        orgTemplateSlug: "starter-solo",
      },
    });
    const projectId = p1Res.json().project.id as string;

    const p2Res = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie: adminCookie },
      payload: {
        slug: "p2-sched",
        name: "项目二",
        engineType: "web",
        orgTemplateSlug: "starter-solo",
      },
    });
    const otherProjectId = p2Res.json().project.id as string;

    const now = Date.now();
    for (const [pid, ws] of [
      [projectId, ws1],
      [otherProjectId, ws2],
    ] as const) {
      server.db
        .prepare("UPDATE project_dispatch_threads SET orca_repo_path = ? WHERE project_id = ?")
        .run(ws, pid);
      server.db
        .prepare(
          "INSERT OR IGNORE INTO project_dispatch_threads (project_id, orca_repo_path, status, created_at, updated_at) VALUES (?, ?, 'idle', ?, ?)",
        )
        .run(pid, ws, now, now);
    }

    const members = server.ctx.memberTemplateService.listProjectOrgMembers(projectId);
    const director = members.find((m) => m.orgRole === "director")!;
    const otherDirector = server.ctx.memberTemplateService
      .listProjectOrgMembers(otherProjectId)
      .find((m) => m.orgRole === "director")!;

    const seedMission = (id: string, pid: string, originThreadId: string | null = null) => {
      const ts = Date.now();
      server.db
        .prepare(
          `INSERT INTO supervisor_missions (
             id, project_id, scope_kind, origin_thread_id, owner_member_id, title, status, created_at, updated_at
           ) VALUES (?, ?, 'project', ?, ?, '测试根任务', 'in_progress', ?, ?)`,
        )
        .run(id, pid, originThreadId, director.memberId, ts, ts);
      return id;
    };

    const addBot = async (
      displayName: string,
      opts2?: {
        templateSlug?: string;
        autonomy?: string;
        permissions?: Record<string, boolean>;
        reportsToMemberId?: string;
      },
    ) => {
      const res = await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/org/members/instantiate-from-template`,
        headers: { cookie: adminCookie },
        payload: {
          templateIdOrSlug: opts2?.templateSlug ?? "starter-specialist-bot",
          displayName,
          reportsToMemberId: opts2?.reportsToMemberId ?? director.memberId,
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
      extra?: { triggerThreadId?: string | null; onBehalfOfMemberId?: string | null },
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
        onBehalfOfMemberId: extra?.onBehalfOfMemberId ?? adminMemberId,
        idempotencyKey: `test:${memberId}:${toolName}:${Math.random()}`,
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
      fakeAcp,
      adminCookie,
      adminMemberId,
      projectId,
      otherProjectId,
      director,
      otherDirector,
      createUser,
      seedMission,
      addBot,
      runBotTool,
    };
  }

  it("exposes all unified multi-agent & dynamic group tools on MCP tools/list and stays read-only/coord safe", async () => {
    const { server, projectId, director } = await bootServer();
    expect(assertBotToolSurfaceReadOnlyAndCoordination(BOT_TOOL_NAMES)).toEqual({
      valid: true,
      forbiddenTools: [],
    });

    await server.schedulingOrchestrator.mcpGateway.start();
    for (const tier of ["R0", "R2"] as const) {
      const token = server.schedulingOrchestrator.mcpGateway.issueToken({
        role: "bot",
        projectId,
        memberId: director.memberId,
        botTurnId: `bturn-list-${tier}`,
        readScopeTier: tier,
      });
      const url = server.schedulingOrchestrator.mcpGateway.getHttpMcpUrl(token);
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      });
      const json = (await res.json()) as {
        result: {
          tools: Array<{ name: string; inputSchema: { properties?: Record<string, unknown>; required?: string[] } }>;
        };
      };
      const names = new Set(json.result.tools.map((t) => t.name));
      for (const expected of [
        "org_route_ticket",
        "org_explore",
        "org_retry_ticket",
        "org_stop_ticket",
        "org_message_ticket",
        "org_create_group",
        "org_conclude_group",
      ]) {
        expect(names.has(expected), `${tier} tools/list should include ${expected}`).toBe(true);
      }
      const routeTool = json.result.tools.find((t) => t.name === "org_route_ticket")!;
      expect(routeTool.inputSchema.properties).toHaveProperty("items");
      expect(routeTool.inputSchema.properties).toHaveProperty("missionId");
      expect(routeTool.inputSchema.properties).toHaveProperty("batchId");
      expect(routeTool.inputSchema.properties).toHaveProperty("dependsOnTicketIds");
      server.schedulingOrchestrator.mcpGateway.revokeToken(token);
    }
  });

  it("supports org_route_ticket single & batch DAG with missionId/batchId, read_only check, circuit breaker, and boundary audit", async () => {
    const { server, adminCookie, projectId, director, seedMission, addBot, runBotTool } =
      await bootServer();
    const missionId = seedMission("mis-route-1", projectId);

    const wiRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items`,
      headers: { cookie: adminCookie },
      payload: { title: "战斗手势调研", doneMeans: "完成调研", missionId },
    });
    expect(wiRes.statusCode).toBe(201);
    const itemId = wiRes.json().item.id as string;
    expect(wiRes.json().item.missionId).toBe(missionId);

    // Single-ticket backward compatible call
    const single = await runBotTool<{
      ticketId: string;
      batchId: string | null;
      missionId: string | null;
      status: string;
      title: string;
    }>(director.memberId, "org_route_ticket", {
      itemId,
      title: "单工单派发",
      mandate: "请完成需求调研，具体方案由 Worker 自主设计。",
      missionId,
      batchId: "batch-single-1",
    });
    expect(single.ok).toBe(true);
    if (!single.ok) return;
    expect(single.result.ticketId).toBeTruthy();
    expect(single.result.missionId).toBe(missionId);
    expect(single.result.batchId).toBe("batch-single-1");
    const singleRow = server.db
      .prepare("SELECT mission_id, batch_id FROM scheduling_tickets WHERE id = ?")
      .get(single.result.ticketId) as { mission_id: string | null; batch_id: string | null };
    expect(singleRow.mission_id).toBe(missionId);
    expect(singleRow.batch_id).toBe("batch-single-1");

    // Batch DAG call
    const batch = await runBotTool<{
      batchId: string;
      missionId: string | null;
      tickets: Array<{ ticketId: string; title: string; status: string; dependsOnTicketIds: string[] }>;
    }>(director.memberId, "org_route_ticket", {
      missionId,
      batchId: "batch-dag-1",
      items: [
        {
          localKey: "a",
          itemId,
          title: "前置调研工单",
          mandate: "请完成前置需求调研，方案由 Worker 自主设计。",
        },
        {
          title: "后置执行工单",
          mandate: "请基于前置结论继续推进，方案由 Worker 自主设计。",
          dependsOnKeys: ["a"],
        },
      ],
    });
    expect(batch.ok).toBe(true);
    if (!batch.ok) return;
    expect(batch.result.batchId).toBe("batch-dag-1");
    expect(batch.result.missionId).toBe(missionId);
    expect(batch.result.tickets).toHaveLength(2);
    const [t1, t2] = batch.result.tickets;
    expect(t2!.status).toBe("waiting_deps");
    expect(t2!.dependsOnTicketIds).toContain(t1!.ticketId);

    // Coordinator boundary violation rejected
    const badBoundary = await runBotTool(director.memberId, "org_route_ticket", {
      itemId,
      title: "越界派单",
      mandate: "```ts\nexport function hack() { return 1; }\n```",
    });
    expect(badBoundary.ok).toBe(false);
    if (!badBoundary.ok) {
      expect(badBoundary.error.message).toMatch(/边界|COORDINATOR_BOUNDARY|禁止/);
    }

    // read_only autonomy bot denied on coding, allowed on qa_verify
    const roBotId = await addBot("只读审校Bot", {
      autonomy: "read_only",
      permissions: { dispatch: true, message: true, create_group: true },
    });
    const deniedCoding = await runBotTool(roBotId, "org_route_ticket", {
      itemId,
      title: "编码派单",
      mandate: "请处理开发任务，方案由 Worker 自主设计。",
      taskType: "coding",
    });
    expect(deniedCoding.ok).toBe(false);

    const qaWiRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items`,
      headers: { cookie: adminCookie },
      payload: { title: "只读 Bot QA 项", doneMeans: "完成测试" },
    });
    const qaItemId = qaWiRes.json().item.id as string;
    const allowedQa = await runBotTool<{ ticketId: string }>(roBotId, "org_route_ticket", {
      itemId: qaItemId,
      title: "QA 验证单",
      mandate: "请执行验收测试，方案由 Worker 自主设计。",
      taskType: "qa_verify",
    });
    expect(allowedQa.ok, allowedQa.ok ? "" : allowedQa.error.message).toBe(true);

    // 3x same-fingerprint failure circuit breaker trips auto-dispatch
    const cbWiRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items`,
      headers: { cookie: adminCookie },
      payload: { title: "熔断测试项", doneMeans: "验证熔断" },
    });
    const cbItemId = cbWiRes.json().item.id as string;
    const now = Date.now();
    for (let i = 0; i < 3; i++) {
      server.db
        .prepare(
          `INSERT INTO scheduling_tickets (
             id, project_id, title, mandate, role_label, status, workspace_mode,
             depends_on_json, provider_id, item_id, latest_report_json, created_at, updated_at
           ) VALUES (?, ?, ?, ?, '开发', 'failed', 'isolated_worktree', '[]', 'fake', ?, ?, ?, ?)`,
        )
        .run(
          `tkt-cb-${i}`,
          projectId,
          `失败单 ${i}`,
          "test",
          cbItemId,
          JSON.stringify({ state: "failed", summary: "Compilation error on line 42" }),
          now,
          now,
        );
    }
    const tripped = await runBotTool(director.memberId, "org_route_ticket", {
      itemId: cbItemId,
      title: "应被熔断",
      mandate: "请排查问题，方案由 Worker 自主设计。",
    });
    expect(tripped.ok).toBe(false);
    if (!tripped.ok) {
      expect(tripped.error.message).toContain("熔断");
    }
  });

  it("executes org_explore, org_stop_ticket, org_retry_ticket, and org_message_ticket for real with zero supported:false stubs", async () => {
    const { server, adminCookie, projectId, otherProjectId, director, otherDirector, seedMission, runBotTool } =
      await bootServer();
    const missionId = seedMission("mis-ops-1", projectId);

    const wiRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items`,
      headers: { cookie: adminCookie },
      payload: { title: "探索与控制目标", doneMeans: "完成", missionId },
    });
    const itemId = wiRes.json().item.id as string;

    // org_explore creates a real explore_plans row
    const exploreRes = await runBotTool<{ planId: string; status: string; summary: string; supported?: boolean }>(
      director.memberId,
      "org_explore",
      { goal: "探索多人联机房间同步需求边界", itemId, missionId },
    );
    expect(exploreRes.ok).toBe(true);
    if (!exploreRes.ok) return;
    expect(exploreRes.result.supported).toBeUndefined();
    expect(exploreRes.result.planId).toBeTruthy();
    const planRow = server.db
      .prepare("SELECT id, project_id FROM explore_plans WHERE id = ?")
      .get(exploreRes.result.planId) as { id: string; project_id: string } | undefined;
    expect(planRow?.project_id).toBe(projectId);

    // Create ticket in project 1 and ticket in project 2
    const t1 = server.schedulingOrchestrator.engine.createDirectTicketForItem({
      projectId,
      itemId,
      title: "可控制工单",
      mandate: "请执行需求调研，方案由 Worker 自主设计。",
      ownerMemberId: director.memberId,
    });
    const otherWiRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${otherProjectId}/work-items`,
      headers: { cookie: adminCookie },
      payload: { title: "跨项目工作项", doneMeans: "完成" },
    });
    const otherItemId = otherWiRes.json().item.id as string;
    const tOther = server.schedulingOrchestrator.engine.createDirectTicketForItem({
      projectId: otherProjectId,
      itemId: otherItemId,
      title: "跨项目工单",
      mandate: "other",
      ownerMemberId: otherDirector.memberId,
    });

    // Cross-project stop/retry/message must fail
    const crossStop = await runBotTool(director.memberId, "org_stop_ticket", { ticketId: tOther.ticketId });
    expect(crossStop.ok).toBe(false);
    const crossRetry = await runBotTool(director.memberId, "org_retry_ticket", { ticketId: tOther.ticketId });
    expect(crossRetry.ok).toBe(false);
    const crossMsg = await runBotTool(director.memberId, "org_message_ticket", {
      ticketId: tOther.ticketId,
      message: "越界插话",
    });
    expect(crossMsg.ok).toBe(false);

    // Real stop
    const stopRes = await runBotTool<{ ok: boolean; ticketId: string; status: string; supported?: boolean }>(
      director.memberId,
      "org_stop_ticket",
      { ticketId: t1.ticketId, reason: "暂停调整范围" },
    );
    expect(stopRes.ok).toBe(true);
    if (!stopRes.ok) return;
    expect(stopRes.result.supported).toBeUndefined();
    expect(stopRes.result.status).toBe("stopped");

    // Real retry
    const retryRes = await runBotTool<{ ok: boolean; ticketId: string; status: string; supported?: boolean }>(
      director.memberId,
      "org_retry_ticket",
      { ticketId: t1.ticketId, reason: "恢复执行" },
    );
    expect(retryRes.ok).toBe(true);
    if (!retryRes.ok) return;
    expect(retryRes.result.supported).toBeUndefined();
    expect(retryRes.result.status).toBe("queued");

    // Real message ticket (steer/reopen)
    const msgRes = await runBotTool<{
      ok: boolean;
      ticketId: string;
      entryId: string;
      deliveryStatus: string;
      sendMode: string;
      supported?: boolean;
    }>(director.memberId, "org_message_ticket", {
      ticketId: t1.ticketId,
      message: "请补充记录性能指标",
      interrupt: false,
    });
    expect(msgRes.ok).toBe(true);
    if (!msgRes.ok) return;
    expect(msgRes.result.supported).toBeUndefined();
    expect(msgRes.result.entryId).toBeTruthy();
  });

  it("enforces create_group permission, auto_group_mode, same-project isolation, targeted kickoff wakes, and <=300 char idempotent conclude", async () => {
    const {
      server,
      adminCookie,
      projectId,
      director,
      otherDirector,
      seedMission,
      addBot,
      runBotTool,
      createUser,
    } = await bootServer();

    const parentThread = server.ctx.orgMessageBus.createThread(
      projectId,
      { kind: "channel", title: "父讨论线程", participants: [director.memberId] },
      { memberId: director.memberId, isSystem: true },
    );
    const missionId = seedMission("mis-grp-1", projectId, parentThread.id);
    const botInvited = await addBot("受邀数值Bot");
    const botUninvited = await addBot("未受邀美术Bot");
    const botNoPerm = await addBot("无建群权Bot", {
      permissions: { create_group: false, message: true },
    });
    const botReadOnly = await addBot("只读Bot", {
      autonomy: "read_only",
      permissions: { create_group: true, message: true },
    });

    // No create_group permission & read_only rejected
    const noPermRes = await runBotTool(botNoPerm, "org_create_group", {
      title: "非法群",
      participantMemberIds: [botInvited],
    });
    expect(noPermRes.ok).toBe(false);
    const roRes = await runBotTool(botReadOnly, "org_create_group", {
      title: "只读建群",
      participantMemberIds: [botInvited],
    });
    expect(roRes.ok).toBe(false);

    // Cross-project member injection rejected
    const crossRes = await runBotTool(director.memberId, "org_create_group", {
      title: "跨项目注入群",
      participantMemberIds: [botInvited, otherDirector.memberId],
    });
    expect(crossRes.ok).toBe(false);

    // manual_only blocks auto group creation
    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO project_org_configs (project_id, auto_group_mode, updated_at)
         VALUES (?, 'manual_only', ?)
         ON CONFLICT(project_id) DO UPDATE SET auto_group_mode = 'manual_only', updated_at = excluded.updated_at`,
      )
      .run(projectId, now);
    const manualRes = await runBotTool(director.memberId, "org_create_group", {
      title: "手动模式群",
      participantMemberIds: [botInvited],
    });
    expect(manualRes.ok).toBe(false);

    // propose_first returns proposal without inserting thread
    server.db
      .prepare("UPDATE project_org_configs SET auto_group_mode = 'propose_first', updated_at = ? WHERE project_id = ?")
      .run(now, projectId);
    const proposeRes = await runBotTool<{ created: boolean; requiresApproval: boolean; mode: string }>(
      director.memberId,
      "org_create_group",
      { title: "待确认群", participantMemberIds: [botInvited], missionId },
    );
    expect(proposeRes.ok).toBe(true);
    if (!proposeRes.ok) return;
    expect(proposeRes.result.created).toBe(false);
    expect(proposeRes.result.requiresApproval).toBe(true);
    expect(proposeRes.result.mode).toBe("propose_first");

    // allow_project_auto creates dynamic group with balanced defaults (8 / 2) and wakes ONLY invited non-self participants
    server.db
      .prepare("UPDATE project_org_configs SET auto_group_mode = 'allow_project_auto', updated_at = ? WHERE project_id = ?")
      .run(now, projectId);
    const createRes = await runBotTool<{
      created: boolean;
      threadId: string;
      groupStatus: string;
      maxMessages: number;
      maxTurnsPerMember: number;
      initialMessageId?: string;
    }>(director.memberId, "org_create_group", {
      title: "数值对齐临时群",
      participantMemberIds: [botInvited],
      missionId,
      initialPromptMd: `@all @未受邀美术Bot 请受邀成员对齐初始掉率方案。`,
    });
    expect(createRes.ok, createRes.ok ? "" : createRes.error.message).toBe(true);
    if (!createRes.ok) return;
    expect(createRes.result.created).toBe(true);
    expect(createRes.result.maxMessages).toBe(8);
    expect(createRes.result.maxTurnsPerMember).toBe(2);
    expect(createRes.result.groupStatus).toBe("active");

    const threadRow = server.db
      .prepare(
        `SELECT kind, is_dynamic_group, group_max_messages, group_max_turns_per_member,
                group_status, mission_id, concluded_at
         FROM org_threads WHERE id = ?`,
      )
      .get(createRes.result.threadId) as {
      kind: string;
      is_dynamic_group: number;
      group_max_messages: number;
      group_max_turns_per_member: number;
      group_status: string;
      mission_id: string | null;
      concluded_at: number | null;
    };
    expect(threadRow).toMatchObject({
      kind: "channel",
      is_dynamic_group: 1,
      group_max_messages: 8,
      group_max_turns_per_member: 2,
      group_status: "active",
      mission_id: missionId,
      concluded_at: null,
    });

    const deliveries = server.db
      .prepare(
        "SELECT recipient_member_id, wake_requested FROM org_deliveries WHERE message_id = ?",
      )
      .all(createRes.result.initialMessageId!) as Array<{
      recipient_member_id: string;
      wake_requested: number;
    }>;
    // Creator is NOT self-woken; uninvited bot is NOT woken even with @all/@name; invited bot IS woken
    expect(deliveries.some((d) => d.recipient_member_id === director.memberId && d.wake_requested === 1)).toBe(false);
    expect(deliveries.some((d) => d.recipient_member_id === botUninvited)).toBe(false);
    expect(deliveries.some((d) => d.recipient_member_id === botInvited && d.wake_requested === 1)).toBe(true);

    // Conclude with 600-char summary -> truncated to <= 300 chars and posted to mission parent thread; idempotent
    const longSummary = "结论".repeat(300);
    const conclude1 = await runBotTool<{
      threadId: string;
      groupStatus: string;
      concludedAt: number;
      summaryMd: string;
      parentMessageId: string | null;
      alreadyConcluded: boolean;
    }>(director.memberId, "org_conclude_group", {
      threadId: createRes.result.threadId,
      summaryMd: longSummary,
      archive: true,
      missionId,
    });
    expect(conclude1.ok).toBe(true);
    if (!conclude1.ok) return;
    expect(conclude1.result.groupStatus).toBe("archived");
    expect(typeof conclude1.result.concludedAt).toBe("number");
    expect(conclude1.result.concludedAt).toBeGreaterThan(0);
    expect(conclude1.result.summaryMd.length).toBeLessThanOrEqual(300);
    expect(conclude1.result.parentMessageId).toBeTruthy();
    expect(conclude1.result.alreadyConcluded).toBe(false);

    const parentMsgs = server.db
      .prepare("SELECT body_md FROM org_messages WHERE thread_id = ?")
      .all(parentThread.id) as Array<{ body_md: string }>;
    expect(parentMsgs).toHaveLength(1);
    expect(parentMsgs[0]!.body_md.length).toBeLessThanOrEqual(300);

    const conclude2 = await runBotTool<{ alreadyConcluded: boolean; parentMessageId: string | null }>(
      director.memberId,
      "org_conclude_group",
      { threadId: createRes.result.threadId, summaryMd: "重复收口", archive: true, missionId },
    );
    expect(conclude2.ok).toBe(true);
    if (!conclude2.ok) return;
    expect(conclude2.result.alreadyConcluded).toBe(true);
    expect(
      (server.db.prepare("SELECT COUNT(*) AS c FROM org_messages WHERE thread_id = ?").get(parentThread.id) as { c: number }).c,
    ).toBe(1);

    // HTTP dynamic group create/conclude routes + viewer 403
    const viewer = await createUser("grp_viewer", "只读观众", "member", ["view"], true, "viewer");
    const viewerCreate = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/groups/dynamic`,
      headers: { cookie: viewer.cookie },
      payload: { title: "观众建群", participantMemberIds: [botInvited] },
    });
    expect(viewerCreate.statusCode).toBe(403);

    const httpCreate = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/groups/dynamic`,
      headers: { cookie: adminCookie },
      payload: { title: "HTTP 动态群", participantMemberIds: [botInvited], missionId },
    });
    expect(httpCreate.statusCode).toBe(201);
    const httpThreadId = httpCreate.json().thread.id as string;

    const httpConclude = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${httpThreadId}/conclude`,
      headers: { cookie: adminCookie },
      payload: { summaryMd: "HTTP 收口摘要", archive: false, missionId },
    });
    expect(httpConclude.statusCode).toBe(200);
    expect(httpConclude.json().thread.groupStatus).toBe("concluded");
  });

  it("persists work_item missionId, wakes assigned Bot atomically, respects notifyAssignee:false, and prevents self-wake", async () => {
    const { server, adminCookie, projectId, seedMission, addBot } = await bootServer();
    const missionId = seedMission("mis-wi-1", projectId);
    const botB = await addBot("执行担当Bot");

    // Create assigned to botB -> atomic assign message <= 300 chars containing workItemId
    const createRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items`,
      headers: { cookie: adminCookie },
      payload: {
        title: "重构背包排序",
        descriptionMd: "长文本".repeat(200),
        doneMeans: "通过测试",
        missionId,
        assigneeMemberId: botB,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const item1 = createRes.json().item;
    expect(item1.missionId).toBe(missionId);

    const assignMsgs1 = server.db
      .prepare(
        "SELECT msg_type, body_md, work_item_id FROM org_messages WHERE work_item_id = ? AND msg_type = 'assign'",
      )
      .all(item1.id) as Array<{ msg_type: string; body_md: string; work_item_id: string }>;
    expect(assignMsgs1).toHaveLength(1);
    expect(assignMsgs1[0]!.body_md).toContain(item1.id);
    expect(assignMsgs1[0]!.body_md.length).toBeLessThanOrEqual(300);

    // notifyAssignee: false suppresses wake
    const silentRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items`,
      headers: { cookie: adminCookie },
      payload: {
        title: "静默指派项",
        doneMeans: "完成",
        assigneeMemberId: botB,
        notifyAssignee: false,
      },
    });
    expect(silentRes.statusCode).toBe(201);
    const item2 = silentRes.json().item;
    const assignMsgs2 = server.db
      .prepare("SELECT id FROM org_messages WHERE work_item_id = ? AND msg_type = 'assign'")
      .all(item2.id);
    expect(assignMsgs2).toHaveLength(0);

    // POST /assign wakes botB
    const assignRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items/${item2.id}/assign`,
      headers: { cookie: adminCookie },
      payload: { expectedVersion: item2.version, assigneeMemberId: botB, notifyAssignee: true },
    });
    expect(assignRes.statusCode).toBe(200);
    const assignMsgs2After = server.db
      .prepare("SELECT id FROM org_messages WHERE work_item_id = ? AND msg_type = 'assign'")
      .all(item2.id);
    expect(assignMsgs2After).toHaveLength(1);

    // Self-assign by botB must NOT self-wake
    const item3 = server.ctx.workItemService.createWorkItem(
      projectId,
      { title: "自指派测试", doneMeans: "不自唤醒" },
      { memberId: botB },
    );
    server.ctx.workItemService.assignWorkItem(
      projectId,
      item3.id,
      { expectedVersion: item3.version, assigneeMemberId: botB },
      { memberId: botB },
    );
    const selfMsgs = server.db
      .prepare("SELECT id FROM org_messages WHERE work_item_id = ? AND msg_type = 'assign'")
      .all(item3.id);
    expect(selfMsgs).toHaveLength(0);
  });

  it("propagates work_item_dependencies into scheduling ticket DAG for both existing and same-batch dispatches", async () => {
    const { server, adminCookie, adminMemberId, projectId } = await bootServer();
    const createWi = async (title: string) => {
      const res = await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/work-items`,
        headers: { cookie: adminCookie },
        payload: { title, doneMeans: "done" },
      });
      return res.json().item.id as string;
    };

    const wiA = await createWi("上游项 A");
    const wiB = await createWi("下游项 B");
    const depRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items/${wiB}/dependencies`,
      headers: { cookie: adminCookie },
      payload: { dependsOnItemId: wiA },
    });
    expect(depRes.statusCode).toBe(201);

    // 1. Pre-existing unmerged ticket on wiA propagates to wiB dispatch
    const tktA = server.schedulingOrchestrator.engine.createDirectTicketForItem({
      projectId,
      itemId: wiA,
      title: "上游工单 A",
      mandate: "完成上游",
      ownerMemberId: adminMemberId,
    });
    const batchB = server.schedulingOrchestrator.engine.createBatchTicketsForMember({
      projectId,
      ownerMemberId: adminMemberId,
      isHumanActor: true,
      items: [{ itemId: wiB, title: "下游工单 B", mandate: "完成下游" }],
    });
    expect(batchB.tickets[0]!.status).toBe("waiting_deps");
    expect(batchB.tickets[0]!.dependsOnTicketIds).toContain(tktA.ticketId);

    // 2. Same-batch propagation across wiC -> wiD
    const wiC = await createWi("同批上游 C");
    const wiD = await createWi("同批下游 D");
    await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items/${wiD}/dependencies`,
      headers: { cookie: adminCookie },
      payload: { dependsOnItemId: wiC },
    });
    const sameBatch = server.schedulingOrchestrator.engine.createBatchTicketsForMember({
      projectId,
      ownerMemberId: adminMemberId,
      isHumanActor: true,
      items: [
        { itemId: wiC, title: "同批工单 C", mandate: "上游 C" },
        { itemId: wiD, title: "同批工单 D", mandate: "下游 D" },
      ],
    });
    expect(sameBatch.tickets).toHaveLength(2);
    expect(sameBatch.tickets[1]!.status).toBe("waiting_deps");
    expect(sameBatch.tickets[1]!.dependsOnTicketIds).toContain(sameBatch.tickets[0]!.ticketId);
  });

  it("enforces auth/IDOR guards and supports human/manager multi-agent GET/POST /api/projects/:projectId/members/:memberId/agents", async () => {
    const {
      server,
      adminCookie,
      adminMemberId,
      projectId,
      otherProjectId,
      director,
      otherDirector,
      seedMission,
      createUser,
    } = await bootServer();
    const missionId = seedMission("mis-ma-1", projectId);

    // Unauthenticated -> 401
    expect(
      (await server.app.inject({ method: "GET", url: `/api/projects/${projectId}/members/${adminMemberId}/agents` }))
        .statusCode,
    ).toBe(401);
    expect(
      (
        await server.app.inject({
          method: "POST",
          url: `/api/projects/${projectId}/members/${adminMemberId}/agents`,
          payload: { title: "未登录", mandate: "blocked" },
        })
      ).statusCode,
    ).toBe(401);

    // Viewer: GET 200, POST 403
    const viewer = await createUser("ma_viewer", "观众", "member", ["view"], true, "viewer");
    expect(
      (
        await server.app.inject({
          method: "GET",
          url: `/api/projects/${projectId}/members/${adminMemberId}/agents`,
          headers: { cookie: viewer.cookie },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await server.app.inject({
          method: "POST",
          url: `/api/projects/${projectId}/members/${viewer.memberId}/agents`,
          headers: { cookie: viewer.cookie },
          payload: { title: "只读派单", mandate: "blocked" },
        })
      ).statusCode,
    ).toBe(403);

    // No project access -> 403
    const outsider = await createUser("ma_outsider", "外人", "member", ["view", "discuss", "task_manage"], false);
    expect(
      (
        await server.app.inject({
          method: "GET",
          url: `/api/projects/${projectId}/members/${adminMemberId}/agents`,
          headers: { cookie: outsider.cookie },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await server.app.inject({
          method: "POST",
          url: `/api/projects/${projectId}/members/${outsider.memberId}/agents`,
          headers: { cookie: outsider.cookie },
          payload: { title: "无项目权限", mandate: "blocked" },
        })
      ).statusCode,
    ).toBe(403);

    // Cross-project memberId -> 403
    expect(
      (
        await server.app.inject({
          method: "GET",
          url: `/api/projects/${projectId}/members/${otherDirector.memberId}/agents`,
          headers: { cookie: adminCookie },
        })
      ).statusCode,
    ).toBe(403);

    // Human producer with task_manage (dispatch=true, manage_org=false) can spawn for SELF (even with technical mandate)
    const devUser = await createUser("ma_dev", "开发小李", "producer", ["view", "discuss", "task_manage"]);
    server.ctx.memberTemplateService.ensureUserAsProjectMember(projectId, devUser.userId, {
      orgRole: "member",
      title: "主程",
      permissions: { dispatch: true, message: true, edit_items: true, manage_org: false },
    });

    // Cannot spawn for ANOTHER non-subordinate member
    expect(
      (
        await server.app.inject({
          method: "POST",
          url: `/api/projects/${projectId}/members/${adminMemberId}/agents`,
          headers: { cookie: devUser.cookie },
          payload: { title: "代他人派单", mandate: "should fail" },
        })
      ).statusCode,
    ).toBe(403);

    // Self single spawn with technical mandate (no false coordinator boundary rejection)
    const singleSpawn = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/members/${devUser.memberId}/agents`,
      headers: { cookie: devUser.cookie },
      payload: {
        title: "修复状态机竞态",
        mandate: "```ts\nif (state === 'idle') start();\n```\n请定位并修复竞态。",
        missionId,
        batchId: "human-b1",
      },
    });
    expect(singleSpawn.statusCode).toBe(201);
    const singleTicketId = singleSpawn.json().ticketId as string;
    expect(singleTicketId).toBeTruthy();

    // Self batch DAG spawn
    const batchSpawn = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/members/${devUser.memberId}/agents`,
      headers: { cookie: devUser.cookie },
      payload: {
        missionId,
        batchId: "human-b2",
        items: [
          { localKey: "s1", title: "步骤1", mandate: "完成步骤1" },
          { title: "步骤2", mandate: "完成步骤2", dependsOnKeys: ["s1"] },
        ],
      },
    });
    expect(batchSpawn.statusCode).toBe(201);
    expect(batchSpawn.json().tickets).toHaveLength(2);
    expect(batchSpawn.json().tickets[1].status).toBe("waiting_deps");

    // Owner/manager spawning on project bot succeeds
    const ownerSpawnBot = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/members/${director.memberId}/agents`,
      headers: { cookie: adminCookie },
      payload: { title: "主管子工单", mandate: "执行任务", missionId },
    });
    expect(ownerSpawnBot.statusCode).toBe(201);

    // GET filtering by missionId / status / includeArchived
    const listAll = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/members/${devUser.memberId}/agents?missionId=${missionId}`,
      headers: { cookie: devUser.cookie },
    });
    expect(listAll.statusCode).toBe(200);
    expect(listAll.json().agents).toHaveLength(3);

    const listWaiting = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/members/${devUser.memberId}/agents?status=waiting_deps`,
      headers: { cookie: devUser.cookie },
    });
    expect(listWaiting.statusCode).toBe(200);
    expect(listWaiting.json().agents).toHaveLength(1);
    expect(otherProjectId).toBeTruthy();
  });
});
