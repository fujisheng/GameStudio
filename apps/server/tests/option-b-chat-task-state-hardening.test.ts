import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ExecutionTelemetry } from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import type {
  BotDriver,
  BotDriverTurnRequest,
  BotDriverTurnResult,
} from "../src/org/bot-turn-runner.js";
import { upsertStructuredCardMessageInDb } from "../src/org/org-message-bus.js";
import { ExecutionTelemetryTracker } from "../src/scheduling/execution-telemetry-tracker.js";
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
  readonly driverName = "fake-bot-optb";
  handler?: (req: BotDriverTurnRequest) => Promise<BotDriverTurnResult>;
  calls: BotDriverTurnRequest[] = [];

  async executeTurn(req: BotDriverTurnRequest): Promise<BotDriverTurnResult> {
    this.calls.push(req);
    if (this.handler) return this.handler(req);
    return {
      outputText: "已为你安排任务并开始处理。",
      driverName: this.driverName,
      providerId: "fake",
      modelId: "fake-standard",
      inputTokens: 40,
      cachedInputTokens: 0,
      outputTokens: 20,
      totalTokens: 60,
      estimatedCostUsd: 0.002,
      usageSource: "provider_actual",
      warmSessionReused: false,
    };
  }
}

describe("Option B: Chat & Task Canonical State Hardening (TDD)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootServer(fakeBot = new ScriptableBotDriver()) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-optb-"));
    const ws = path.join(tmp, "ws");
    fs.mkdirSync(ws, { recursive: true });
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));

    const fakeAcp = new FakeAcpDriver();
    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: tmp,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "option-b-hardening-secret-0123456789abcd",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      {
        runtimeDriver: fakeAcp,
        botDriver: fakeBot,
        deferBackgroundStart: true,
      },
    );
    cleanups.push(() => server.close());

    const loginAdmin = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "admin", password: "admin-password-123" },
    });
    expect(loginAdmin.statusCode).toBe(200);
    const adminCookie = String(loginAdmin.headers["set-cookie"] ?? "").split(";")[0]!;
    const adminMemberId = (loginAdmin.json().memberId as string | undefined) ??
      (server.db.prepare("SELECT id FROM members WHERE kind = 'human' LIMIT 1").get() as { id: string }).id;

    const pRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie: adminCookie },
      payload: { slug: "optb-proj", name: "Option B 项目", engineType: "web", orgTemplateSlug: "starter-solo" },
    });
    expect(pRes.statusCode).toBe(201);
    const projectId = pRes.json().project.id as string;
    const now = Date.now();
    server.db
      .prepare(
        "INSERT OR IGNORE INTO project_dispatch_threads (project_id, orca_repo_path, status, created_at, updated_at) VALUES (?, ?, 'idle', ?, ?)",
      )
      .run(projectId, ws, now, now);
    server.db
      .prepare("UPDATE project_dispatch_threads SET orca_repo_path = ? WHERE project_id = ?")
      .run(ws, projectId);

    const director = server.ctx.memberTemplateService
      .listProjectOrgMembers(projectId)
      .find((m) => m.orgRole === "director" && m.kind === "bot")!;
    expect(director).toBeTruthy();

    const homeThread = server.ctx.orgMessageBus.ensureHomeThread(
      projectId,
      director.memberId,
      "项目总管会话",
    );

    const insertTicket = (params: {
      id: string;
      status: string;
      itemId?: string | null;
      executionPhase?: string | null;
      telemetry?: Partial<ExecutionTelemetry> | null;
      endedAt?: number | null;
      createdAt?: number;
      updatedAt?: number;
    }) => {
      const ts = params.updatedAt ?? Date.now();
      const createdAt = params.createdAt ?? ts - 20_000;
      const telemetryJson = params.telemetry
        ? JSON.stringify({
            phase: params.telemetry.phase ?? "waiting_model",
            phaseStartedAt: createdAt,
            startedAt: createdAt,
            elapsedMs: 10_000,
            workerId: params.id,
            workerName: null,
            assigneeDisplay: null,
            executorId: "codex",
            modelId: "gpt-5.3-codex",
            modelEffort: null,
            effectiveModelLabel: "gpt-5.3-codex",
            degradedFrom: null,
            workspaceMode: "sparse_worktree",
            workspacePath: null,
            branchName: null,
            checkoutProgress: null,
            lastActivityAt: ts,
            lastActivitySummary: "正在等待模型响应",
            waitingReason: null,
            errorCategory: null,
            errorSummary: null,
            recoveryActions: [],
            nextRetryAt: null,
            attemptNo: 1,
            maxAttempts: 3,
            updatedAt: ts,
            ...params.telemetry,
          })
        : null;
      server.db
        .prepare(
          `INSERT INTO scheduling_tickets (
             id, project_id, title, mandate, status, role_label, provider_id, model_id,
             workspace_mode, owner_member_id, item_id, execution_phase, execution_telemetry_json,
             ended_at, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, '前端', 'codex', 'gpt-5.3-codex', 'serial_shared', ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          params.id,
          projectId,
          `工单 ${params.id}`,
          "执行测试任务",
          params.status,
          director.memberId,
          params.itemId ?? null,
          params.executionPhase ?? null,
          telemetryJson,
          params.endedAt ?? null,
          createdAt,
          ts,
        );
    };

    return {
      server,
      fakeBot,
      fakeAcp,
      adminCookie,
      adminMemberId,
      projectId,
      director,
      homeThread,
      insertTicket,
    };
  }

  it("M1: stamps systemMirrored=true on structured cards and never swallows Bot outputText on insert/update/closure turns", async () => {
    const fakeBot = new ScriptableBotDriver();
    const { server, projectId, director, homeThread, adminCookie } = await bootServer(fakeBot);

    // 1. Both INSERT and UPDATE set payload.systemMirrored === true
    const insertedCard = upsertStructuredCardMessageInDb(server.db, {
      projectId,
      threadId: homeThread.id,
      ownerMemberId: director.memberId,
      cardKind: "progress_capsule",
      subject: "执行进度：0/1 已完成",
      bodyMd: "执行进度：0/1 已完成",
      payload: { doneCount: 0, totalCount: 1, jobs: [] },
      idempotencyKey: "card:progress_capsule:test-m1",
      onDuplicate: "update",
    });
    expect(insertedCard.created).toBe(true);
    expect((insertedCard.message?.payload as Record<string, unknown>)?.systemMirrored).toBe(true);

    const updatedCard = upsertStructuredCardMessageInDb(server.db, {
      projectId,
      threadId: homeThread.id,
      ownerMemberId: director.memberId,
      cardKind: "progress_capsule",
      subject: "执行进度：1/1 已完成",
      bodyMd: "执行进度：1/1 已完成",
      payload: { doneCount: 1, totalCount: 1, jobs: [] },
      idempotencyKey: "card:progress_capsule:test-m1",
      onDuplicate: "update",
    });
    expect(updatedCard.updated).toBe(true);
    expect((updatedCard.message?.payload as Record<string, unknown>)?.systemMirrored).toBe(true);

    // 2. Normal turn that writes a mirrored card authored by director MUST still auto-post outputText
    fakeBot.handler = async () => {
      upsertStructuredCardMessageInDb(server.db, {
        projectId,
        threadId: homeThread.id,
        ownerMemberId: director.memberId,
        cardKind: "progress_capsule",
        subject: "执行进度：0/1 已完成",
        bodyMd: "执行进度：0/1 已完成",
        payload: { doneCount: 0, totalCount: 1, jobs: [] },
        idempotencyKey: "card:progress_capsule:turn-swallow-probe",
        onDuplicate: "update",
      });
      upsertStructuredCardMessageInDb(server.db, {
        projectId,
        threadId: homeThread.id,
        ownerMemberId: director.memberId,
        cardKind: "explore_plan_card",
        subject: "探索方案",
        bodyMd: "方案内容",
        payload: { explorePlanId: "ep-1" },
        idempotencyKey: "card:explore_plan_card:turn-swallow-probe",
        onDuplicate: "update",
      });
      return {
        outputText: "已为你拆解并开始执行，完成后我会第一时间汇报。",
        driverName: fakeBot.driverName,
        providerId: "fake",
        modelId: "fake-standard",
        inputTokens: 50,
        outputTokens: 30,
        totalTokens: 80,
        estimatedCostUsd: 0.003,
      };
    };

    const msgRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${homeThread.id}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "chat", bodyMd: "请帮我评估并推进聊天界面优化" },
    });
    expect(msgRes.statusCode).toBe(201);
    const triggerMsgId = msgRes.json().message.id as string;

    await waitUntil(() => {
      const turns = server.ctx.botTurnRunner.listMemberTurns(projectId, director.memberId);
      return turns.length >= 1 && turns[0]!.status === "completed";
    }, 5000, "mirrored card turn");

    const turn1 = server.ctx.botTurnRunner.listMemberTurns(projectId, director.memberId)[0]!;
    const autoPosted1 = server.db
      .prepare(
        "SELECT id, body_md, reply_to_message_id, payload_json FROM org_messages WHERE project_id = ? AND idempotency_key = ?",
      )
      .get(projectId, `bot-turn-reply:${turn1.id}`) as
      | { id: string; body_md: string; reply_to_message_id: string | null; payload_json: string }
      | undefined;
    expect(autoPosted1).toBeTruthy();
    expect(autoPosted1?.body_md).toBe("已为你拆解并开始执行，完成后我会第一时间汇报。");
    expect(autoPosted1?.reply_to_message_id).toBe(triggerMsgId);
    expect(JSON.parse(autoPosted1!.payload_json).botTurnId).toBe(turn1.id);

    // 3. Explicit org_send with matching botTurnId skips auto-post (no duplicate)
    fakeBot.handler = async (req) => {
      await req.callTool?.("org_send", {
        threadId: homeThread.id,
        msgType: "answer",
        bodyMd: "这是显式工具发送的回复。",
      });
      return {
        outputText: "这是显式工具发送的回复。",
        driverName: fakeBot.driverName,
        providerId: "fake",
        modelId: "fake-standard",
        inputTokens: 40,
        outputTokens: 20,
        totalTokens: 60,
        estimatedCostUsd: 0.002,
      };
    };

    const msgRes2 = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${homeThread.id}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "chat", bodyMd: "显式回复去重检查" },
    });
    expect(msgRes2.statusCode).toBe(201);
    const triggerMsgId2 = msgRes2.json().message.id as string;

    await waitUntil(() => {
      const turns = server.ctx.botTurnRunner.listMemberTurns(projectId, director.memberId);
      return turns.length >= 2 && turns[0]!.status === "completed";
    }, 5000, "explicit org_send turn");

    const turn2 = server.ctx.botTurnRunner.listMemberTurns(projectId, director.memberId)[0]!;
    const dupAuto = server.db
      .prepare("SELECT id FROM org_messages WHERE project_id = ? AND idempotency_key = ?")
      .get(projectId, `bot-turn-reply:${turn2.id}`);
    expect(dupAuto).toBeUndefined();
    const explicitMsgRow = server.db
      .prepare("SELECT reply_to_message_id, payload_json FROM org_messages WHERE project_id = ? AND idempotency_key = ?")
      .get(projectId, `${turn2.id}:0:org_send`) as
      | { reply_to_message_id: string | null; payload_json: string }
      | undefined;
    expect(explicitMsgRow).toBeTruthy();
    expect(explicitMsgRow?.reply_to_message_id).toBeNull();
    expect(JSON.parse(explicitMsgRow!.payload_json).triggerMessageId).toBe(triggerMsgId2);

    // 4. Closure turn: mirrored card authored by director MUST NOT be treated as summaryMessageId
    const missionSvc = server.ctx.botTurnRunner.getMissionService();
    const mission = missionSvc.createMission({
      projectId,
      ownerMemberId: director.memberId,
      originThreadId: homeThread.id,
      originMessageId: triggerMsgId,
      title: "收口隔离测试任务",
    });
    fakeBot.handler = async () => {
      upsertStructuredCardMessageInDb(server.db, {
        projectId,
        threadId: homeThread.id,
        ownerMemberId: director.memberId,
        missionId: mission.id,
        cardKind: "outcome_card",
        subject: "产物卡片",
        bodyMd: "产物摘要",
        payload: { missionId: mission.id },
        idempotencyKey: `card:outcome_card:${mission.id}`,
        onDuplicate: "update",
      });
      return {
        outputText: "根任务已全部完成并合入，请查收验收。",
        driverName: fakeBot.driverName,
        providerId: "fake",
        modelId: "fake-standard",
        inputTokens: 60,
        outputTokens: 25,
        totalTokens: 85,
        estimatedCostUsd: 0.003,
      };
    };

    const closureTurn = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: director.memberId,
      triggerKind: "digest",
      threadId: homeThread.id,
      missionId: mission.id,
      idempotencyKey: `mission-summary:${mission.id}`,
      hopCount: 0,
      extraSnapshot: {
        missionSummaryClosure: {
          missionId: mission.id,
          finalStatus: "completed",
          targetThreadId: homeThread.id,
        },
      },
    }).turn;
    expect(closureTurn).toBeTruthy();

    await waitUntil(() => {
      const turns = server.ctx.botTurnRunner.listMemberTurns(projectId, director.memberId);
      const found = turns.find((x) => x.id === closureTurn.id);
      return found?.status === "completed";
    }, 5000, "closure turn");

    const summaryMsg = server.db
      .prepare("SELECT id, body_md FROM org_messages WHERE project_id = ? AND idempotency_key = ?")
      .get(projectId, `mission-summary-msg:${mission.id}`) as
      | { id: string; body_md: string }
      | undefined;
    expect(summaryMsg).toBeTruthy();
    expect(summaryMsg?.body_md).toBe("根任务已全部完成并合入，请查收验收。");
  });

  it("M2: enforces terminal telemetry monotonicity, normalizes hydrateFromDb, and guards worker-runner streaming phase mapping", async () => {
    const { server, fakeAcp, projectId, insertTicket } = await bootServer();
    const now = Date.now();
    const broadcasts: Array<{ ticketId: string; phase: string }> = [];
    const tracker = new ExecutionTelemetryTracker({
      db: server.db,
      progressThrottleMs: 0,
      onBroadcast: (ev) => {
        broadcasts.push({ ticketId: ev.ticketId, phase: ev.telemetry.phase });
      },
    });

    // 1. Terminal phase in memory/DB blocks backward transition unless allowReopen: true
    insertTicket({ id: "tkt-mono-1", status: "running", executionPhase: "executing" });
    tracker.transitionPhase("tkt-mono-1", "executing", { projectId });
    tracker.transitionPhase("tkt-mono-1", "completed", { projectId });
    const countAfterCompleted = broadcasts.length;

    const afterBackTransition = tracker.transitionPhase("tkt-mono-1", "waiting_model", { projectId });
    expect(afterBackTransition.phase).toBe("completed");
    const afterBackProgress = tracker.updateProgress("tkt-mono-1", {
      projectId,
      phase: "waiting_model",
      lastActivitySummary: "late chunk",
    });
    expect(afterBackProgress.phase).toBe("completed");
    expect(broadcasts.length).toBe(countAfterCompleted);

    // DB terminal status blocks non-terminal write even from a fresh tracker instance
    insertTicket({
      id: "tkt-mono-db",
      status: "merged",
      executionPhase: "waiting_model",
      telemetry: { phase: "waiting_model" },
      endedAt: now,
    });
    const hydrated = tracker.hydrateFromDb("tkt-mono-db");
    expect(hydrated?.phase).toBe("completed");
    const blockedByDb = tracker.transitionPhase("tkt-mono-db", "executing", { projectId });
    expect(blockedByDb.phase).toBe("completed");

    // Explicit allowReopen: true permits reopen transition
    server.db
      .prepare("UPDATE scheduling_tickets SET status = 'queued', ended_at = NULL WHERE id = 'tkt-mono-db'")
      .run();
    const reopened = tracker.transitionPhase("tkt-mono-db", "waiting_schedule", {
      projectId,
      allowReopen: true,
    });
    expect(reopened.phase).toBe("waiting_schedule");

    // 2. Worker runner maps streaming thinking/responding -> executing with Chinese summaries & skips terminal ticket
    server.db
      .prepare("UPDATE scheduling_tickets SET status = 'merged', ended_at = ? WHERE id = 'tkt-mono-1'")
      .run(now);
    insertTicket({ id: "tkt-stream-1", status: "queued", executionPhase: "waiting_schedule" });
    server.db
      .prepare(
        `INSERT INTO scheduling_assignments (
           id, ticket_id, attempt_no, role, provider_id, model_id, status, created_at
         ) VALUES ('asg-stream-1', 'tkt-stream-1', 1, 'worker', 'codex', 'gpt-5.3-codex', 'pending', ?)`,
      )
      .run(now);
    server.db
      .prepare("UPDATE scheduling_tickets SET active_assignment_id = 'asg-stream-1' WHERE id = 'tkt-stream-1'")
      .run();

    const phaseLog: Array<{ phase: string; summary: string | null }> = [];
    const origUpdate = server.schedulingOrchestrator.telemetryTracker.updateProgress.bind(
      server.schedulingOrchestrator.telemetryTracker,
    );
    const origTransition = server.schedulingOrchestrator.telemetryTracker.transitionPhase.bind(
      server.schedulingOrchestrator.telemetryTracker,
    );
    const observedTransitions: string[] = [];
    server.schedulingOrchestrator.telemetryTracker.transitionPhase = (tid, phase, patch) => {
      if (tid === "tkt-stream-1") observedTransitions.push(phase);
      return origTransition(tid, phase, patch);
    };
    server.schedulingOrchestrator.telemetryTracker.updateProgress = (tid, patch) => {
      const res = origUpdate(tid, patch);
      if (tid === "tkt-stream-1") {
        phaseLog.push({ phase: res.phase, summary: res.lastActivitySummary });
      }
      return res;
    };

    fakeAcp.onWorkerSession = async ({ onUpdate }) => {
      // Streaming thinking and responding map to executing with Chinese summaries
      onUpdate?.({ type: "agent_thought_chunk", text: "分析状态机边界" });
      onUpdate?.({ type: "agent_message_chunk", text: "正在修改代码" });
      // Mark ticket terminal mid-stream and send another late update
      server.db
        .prepare("UPDATE scheduling_tickets SET status = 'merged', ended_at = ? WHERE id = 'tkt-stream-1'")
        .run(Date.now());
      server.schedulingOrchestrator.telemetryTracker.transitionPhase("tkt-stream-1", "completed", {
        projectId,
      });
      onUpdate?.({ type: "agent_thought_chunk", text: "延迟到达的旧分片" });
    };

    const { handleLaunchAssignmentEffect } = await import("../src/scheduling/orchestrator/worker-runner.js");
    await handleLaunchAssignmentEffect(server.schedulingOrchestrator, {
      ticketId: "tkt-stream-1",
      assignmentId: "asg-stream-1",
    });

    expect(observedTransitions).toContain("waiting_model");
    expect(phaseLog.some((e) => e.phase === "executing" && e.summary === "正在思考分析")).toBe(true);
    expect(phaseLog.some((e) => e.phase === "executing" && e.summary === "正在生成回复")).toBe(true);
    const finalRow = server.db
      .prepare("SELECT execution_phase FROM scheduling_tickets WHERE id = 'tkt-stream-1'")
      .get() as { execution_phase: string };
    expect(finalRow.execution_phase).toBe("completed");

    // 3. projections: syncProjectThreadState never leaves project_dispatch_threads stuck in working
    server.db
      .prepare("UPDATE scheduling_tickets SET status = 'merged', ended_at = ? WHERE id = 'tkt-mono-db'")
      .run(Date.now());
    insertTicket({
      id: "tkt-proj-stale",
      status: "merged",
      executionPhase: "waiting_model",
      telemetry: { phase: "waiting_model" },
      endedAt: Date.now(),
    });
    server.db
      .prepare("UPDATE project_dispatch_threads SET status = 'working' WHERE project_id = ?")
      .run(projectId);
    server.schedulingOrchestrator.syncProjectThreadState(projectId);
    const threadAfterSync = server.db
      .prepare("SELECT status FROM project_dispatch_threads WHERE project_id = ?")
      .get(projectId) as { status: string };
    expect(threadAfterSync.status).toBe("new_outcome");
    tracker.close();
  });

  it("M3: propagates human requesterMemberId via org_item_add, createWorkItem, and ensureWorkItemForBotDispatch while aligning auto_tickets progress", async () => {
    const fakeBot = new ScriptableBotDriver();
    const { server, projectId, director, homeThread, adminMemberId, adminCookie, insertTicket } =
      await bootServer(fakeBot);

    let toolCreatedItemId = "";
    fakeBot.handler = async (req) => {
      const created = (await req.callTool?.("org_item_add", {
        title: "工具创建任务",
        descriptionMd: "测试 requester",
      })) as { item?: { id: string; requesterMemberId: string | null } } | undefined;
      toolCreatedItemId = created?.item?.id ?? "";
      return {
        outputText: "已通过工具创建任务。",
        driverName: fakeBot.driverName,
        providerId: "fake",
        modelId: "fake-standard",
        inputTokens: 40,
        outputTokens: 20,
        totalTokens: 60,
        estimatedCostUsd: 0.002,
      };
    };

    const msgRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/threads/${homeThread.id}/messages`,
      headers: { cookie: adminCookie },
      payload: { msgType: "chat", bodyMd: "请新建任务并派发优化" },
    });
    expect(msgRes.statusCode).toBe(201);
    const humanMsgId = msgRes.json().message.id as string;

    await waitUntil(() => {
      const turns = server.ctx.botTurnRunner.listMemberTurns(projectId, director.memberId);
      return turns.length >= 1 && turns[0]!.status === "completed";
    }, 5000, "M3 org_item_add turn");

    expect(toolCreatedItemId).toBeTruthy();
    const toolItemRow = server.db
      .prepare("SELECT requester_member_id FROM work_items WHERE id = ?")
      .get(toolCreatedItemId) as { requester_member_id: string | null };
    expect(toolItemRow.requester_member_id).toBe(adminMemberId);

    // 2. createWorkItem by bot actor without explicit requesterMemberId resolves human requester
    const createdByBot = server.ctx.workItemService.createWorkItem(
      projectId,
      {
        title: "无显式requester的Bot建单",
        originThreadId: homeThread.id,
        originMessageId: humanMsgId,
      },
      { memberId: director.memberId, actorKind: "bot" },
    );
    expect(createdByBot.requesterMemberId).toBe(adminMemberId);

    // 3. ensureWorkItemForBotDispatch upgrades bot requester -> human requester & sets progress_pct=10 / auto_tickets
    const legacyBotReqItem = server.ctx.workItemService.createWorkItem(
      projectId,
      {
        title: "旧任务误标bot为requester",
        requesterMemberId: director.memberId,
        originThreadId: homeThread.id,
        originMessageId: humanMsgId,
        progressPct: 0,
        progressMode: "manual",
      },
      { memberId: director.memberId, actorKind: "bot" },
    );
    insertTicket({ id: "tkt-m3-dispatch", status: "queued", itemId: legacyBotReqItem.id });

    const dispatched = server.ctx.workItemService.ensureWorkItemForBotDispatch({
      projectId,
      ticketId: "tkt-m3-dispatch",
      title: legacyBotReqItem.title,
      mandate: "推进任务",
      ownerMemberId: director.memberId,
      initiatorMemberId: director.memberId,
      originThreadId: homeThread.id,
      originMessageId: humanMsgId,
      itemId: legacyBotReqItem.id,
    });
    expect(dispatched.requesterMemberId).toBe(adminMemberId);
    expect(dispatched.progressPct).toBe(10);
    expect(dispatched.progressMode).toBe("auto_tickets");

    // Existing higher progress (>10) MUST NOT be downgraded
    const higherItem = server.ctx.workItemService.createWorkItem(
      projectId,
      {
        title: "已有更高进度任务",
        requesterMemberId: director.memberId,
        originThreadId: homeThread.id,
        originMessageId: humanMsgId,
        progressPct: 65,
        progressMode: "manual",
      },
      { memberId: director.memberId, actorKind: "bot" },
    );
    insertTicket({ id: "tkt-m3-higher", status: "queued", itemId: higherItem.id });
    const dispatchedHigher = server.ctx.workItemService.ensureWorkItemForBotDispatch({
      projectId,
      ticketId: "tkt-m3-higher",
      title: higherItem.title,
      mandate: "继续推进",
      ownerMemberId: director.memberId,
      initiatorMemberId: director.memberId,
      originThreadId: homeThread.id,
      originMessageId: humanMsgId,
      itemId: higherItem.id,
    });
    expect(dispatchedHigher.requesterMemberId).toBe(adminMemberId);
    expect(dispatchedHigher.progressPct).toBe(65);
  });

  it("M4: zero-migration reconciler idempotently repairs stale terminal telemetry, stuck working dispatch thread, bot requester, and 0% manual active work item", async () => {
    const { server, projectId, director, homeThread, adminMemberId, insertTicket } = await bootServer();
    const now = Date.now();

    const humanMsg = server.ctx.orgMessageBus.postMessage(
      projectId,
      homeThread.id,
      { msgType: "chat", bodyMd: "请帮我修复状态机" },
      { memberId: adminMemberId },
    );

    // (a) 2 merged tickets with stale waiting_model telemetry
    insertTicket({
      id: "tkt-heal-1",
      status: "merged",
      executionPhase: "waiting_model",
      telemetry: { phase: "waiting_model" },
      endedAt: now - 5_000,
    });
    insertTicket({
      id: "tkt-heal-2",
      status: "merged",
      executionPhase: "waiting_model",
      telemetry: { phase: "waiting_model" },
      endedAt: now - 4_000,
    });

    // (b) project_dispatch_threads stuck in working with 0 active tickets
    server.db
      .prepare("UPDATE project_dispatch_threads SET status = 'working' WHERE project_id = ?")
      .run(projectId);

    // (c) active work item with bot requester whose origin message is human
    const botReqWi = server.ctx.workItemService.createWorkItem(
      projectId,
      {
        title: "误标 requester 任务",
        requesterMemberId: director.memberId,
        originThreadId: homeThread.id,
        originMessageId: humanMsg.message.id,
        status: "in_progress",
        progressPct: 0,
        progressMode: "manual",
      },
      { memberId: director.memberId, actorKind: "bot" },
    );

    // Create another project with an active ticket so (b) above stays 0 active tickets
    const p2Res = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie: (await server.app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username: "admin", password: "admin-password-123" },
      })).headers["set-cookie"]!.toString().split(";")[0]! },
      payload: { slug: "optb-active", name: "Active Proj", engineType: "web", orgTemplateSlug: "starter-solo" },
    });
    const p2Id = p2Res.json().project.id as string;
    const p2Dir = server.ctx.memberTemplateService
      .listProjectOrgMembers(p2Id)
      .find((m) => m.orgRole === "director" && m.kind === "bot")!;
    const p2Wi = server.ctx.workItemService.createWorkItem(
      p2Id,
      {
        title: "活跃但卡在0%手动",
        progressPct: 0,
        progressMode: "manual",
      },
      { memberId: adminMemberId, actorKind: "human" },
      { initialStatus: "in_progress" },
    );
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, status, role_label, provider_id, model_id,
           workspace_mode, owner_member_id, item_id, execution_phase, created_at, updated_at
         ) VALUES ('tkt-heal-active', ?, '活跃工单', '执行', 'running', '前端', 'codex', 'gpt-5.3-codex', 'serial_shared', ?, ?, 'executing', ?, ?)`,
      )
      .run(p2Id, p2Dir.memberId, p2Wi.id, now - 10_000, now);

    // Run 1 via runPeriodicMaintenanceSweep (proves wiring in app.ts!)
    const { reconcileChatAndTaskRuntimeState } = await import("../src/scheduling/state-reconciler.js");
    expect(typeof reconcileChatAndTaskRuntimeState).toBe("function");

    const sweep1 = await server.runPeriodicMaintenanceSweep({ now });
    expect(sweep1.stateReconciliation).toBeDefined();
    expect(sweep1.stateReconciliation!.repairedTicketIds.sort()).toEqual(["tkt-heal-1", "tkt-heal-2"]);
    expect(sweep1.stateReconciliation!.repairedDispatchProjectIds).toContain(projectId);
    expect(sweep1.stateReconciliation!.repairedRequesterItemIds).toContain(botReqWi.id);
    expect(sweep1.stateReconciliation!.repairedProgressItemIds).toContain(p2Wi.id);
    expect(sweep1.stateReconciliation!.totalRepairedCount).toBeGreaterThanOrEqual(5);

    const t1 = server.db
      .prepare("SELECT execution_phase, execution_telemetry_json FROM scheduling_tickets WHERE id = 'tkt-heal-1'")
      .get() as { execution_phase: string; execution_telemetry_json: string };
    expect(t1.execution_phase).toBe("completed");
    expect(JSON.parse(t1.execution_telemetry_json).phase).toBe("completed");

    const thread1 = server.db
      .prepare("SELECT status FROM project_dispatch_threads WHERE project_id = ?")
      .get(projectId) as { status: string };
    expect(thread1.status).toBe("new_outcome");

    const wi1 = server.db
      .prepare("SELECT requester_member_id FROM work_items WHERE id = ?")
      .get(botReqWi.id) as { requester_member_id: string };
    expect(wi1.requester_member_id).toBe(adminMemberId);

    const wi2 = server.db
      .prepare("SELECT progress_pct, progress_mode FROM work_items WHERE id = ?")
      .get(p2Wi.id) as { progress_pct: number; progress_mode: string };
    expect(wi2).toEqual({ progress_pct: 10, progress_mode: "auto_tickets" });

    // Run 2 MUST be 100% idempotent (0 changes)
    const sweep2 = await server.runPeriodicMaintenanceSweep({ now: now + 1000 });
    expect(sweep2.stateReconciliation?.totalRepairedCount).toBe(0);
    expect(sweep2.stateReconciliation?.repairedTicketIds).toEqual([]);
    expect(sweep2.stateReconciliation?.repairedDispatchProjectIds).toEqual([]);
    expect(sweep2.stateReconciliation?.repairedRequesterItemIds).toEqual([]);
    expect(sweep2.stateReconciliation?.repairedProgressItemIds).toEqual([]);
  });

  it("Seam: mirrorProgressCapsuleToOrgThread reports logical attemptNo for hot-resumed restart assignments", async () => {
    const { server, projectId, director, insertTicket } = await bootServer();
    const now = Date.now();
    insertTicket({
      id: "tkt-capsule-resume-1",
      status: "running",
      executionPhase: "executing",
    });
    server.db
      .prepare("UPDATE scheduling_tickets SET owner_member_id = ? WHERE id = 'tkt-capsule-resume-1'")
      .run(director.memberId);
    server.db
      .prepare(
        `INSERT INTO scheduling_assignments (
           id, ticket_id, attempt_no, role, provider_id, model_id, driver_session_id,
           status, last_error, created_at, started_at, ended_at
         ) VALUES
         ('asg-cap-r1', 'tkt-capsule-resume-1', 1, 'worker', 'codex', 'gpt-5.3-codex', 'sess-shared-1', 'interrupted', 'Host restarted while running', ?, ?, ?),
         ('asg-cap-r2', 'tkt-capsule-resume-1', 2, 'worker', 'codex', 'gpt-5.3-codex', 'sess-shared-1', 'running', NULL, ?, ?, NULL)`,
      )
      .run(now - 10_000, now - 9_000, now - 5_000, now - 4_000, now - 3_000);

    server.schedulingOrchestrator.syncTicketProjection("tkt-capsule-resume-1");

    const capsuleRow = server.db
      .prepare(
        "SELECT payload_json FROM org_messages WHERE project_id = ? AND idempotency_key = ?",
      )
      .get(projectId, "card:progress_capsule:ticket:tkt-capsule-resume-1") as
      | { payload_json: string }
      | undefined;
    expect(capsuleRow).toBeTruthy();
    const payload = JSON.parse(capsuleRow!.payload_json) as {
      jobs?: Array<{ id: string; attemptNo: number }>;
    };
    const job = payload.jobs?.find((j) => j.id === "tkt-capsule-resume-1");
    expect(job?.attemptNo).toBe(1);
  });
});
