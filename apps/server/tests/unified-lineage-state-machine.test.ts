import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildServer,
} from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { ServiceError } from "../src/services/json-helpers.js";
import { AUTO_WORKER_MEMBER_ID } from "../src/services/seed-presets.js";
import type {
  BotDriver,
  BotDriverTurnRequest,
  BotDriverTurnResult,
} from "../src/org/bot-turn-runner.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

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

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

describe("Wave B-2: Unified lineage, separation-of-duties state machine & atomic convert/link APIs", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootServer() {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-lineage-b2-"));
    const ws = path.join(tmp, "ws");
    fs.mkdirSync(ws, { recursive: true });
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));

    const fakeBot = new FakeBotDriver();
    const fakeAcp = new FakeAcpDriver();
    fakeAcp.onWorkerSession = async () => "worker ok";

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: tmp,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "wave-b2-lineage-secret-0123456789ab",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      {
        runtimeDriver: fakeAcp,
        botDriver: fakeBot,
        deferBackgroundStart: true,
      },
    );
    cleanups.push(() => server.close());

    const login = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "admin", password: "admin-password-123" },
    });
    expect(login.statusCode).toBe(200);
    const cookie = String(login.headers["set-cookie"] ?? "").split(";")[0]!;
    const adminMemberId = login.json().memberId as string;

    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie },
      payload: {
        slug: "lineage-b2",
        name: "血缘状态机项目",
        engineType: "web",
        orgTemplateSlug: "starter-solo",
      },
    });
    expect(projRes.statusCode).toBe(201);
    const projectId = projRes.json().project.id as string;
    server.db
      .prepare("UPDATE project_dispatch_threads SET orca_repo_path = ? WHERE project_id = ?")
      .run(ws, projectId);

    const director = server.ctx.memberProfileService.getProjectDirectorMember(projectId)!;
    expect(director).toBeTruthy();

    const addBot = async (
      displayName: string,
      opts?: {
        orgRole?: "director" | "lead" | "member";
        permissions?: Record<string, boolean>;
        autonomy?: "read_only" | "key_decisions" | "high_autonomy";
      },
    ) => {
      const res = await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/org/members/instantiate-from-template`,
        headers: { cookie },
        payload: {
          templateIdOrSlug: "starter-specialist-bot",
          displayName,
          orgRole: opts?.orgRole ?? "member",
          reportsToMemberId: director.memberId,
          ...(opts?.autonomy ? { botProfileOverrides: { autonomy: opts.autonomy } } : {}),
          ...(opts?.permissions ? { permissionsOverride: opts.permissions } : {}),
        },
      });
      expect(res.statusCode).toBe(201);
      return res.json().member.memberId as string;
    };

    const seedTicket = (input: {
      id: string;
      title?: string;
      status?: string;
      itemId?: string | null;
      ownerMemberId?: string | null;
      initiatorMemberId?: string | null;
      sessionPurpose?: string;
      missionId?: string | null;
      batchId?: string | null;
      retainedReason?: string | null;
      reportJson?: Record<string, unknown> | null;
      jobStatus?: string;
    }) => {
      const now = Date.now();
      const status = input.status ?? "queued";
      const jobStatus =
        input.jobStatus ??
        (status === "merged"
          ? "done"
          : status === "running"
            ? "running"
            : status === "failed"
              ? "failed"
              : status === "waiting_human"
                ? "needs_input"
                : status === "stopped"
                  ? "stopped"
                  : "queued");
      server.db
        .prepare(
          `INSERT INTO scheduling_tickets (
             id, project_id, title, mandate, role_label, status, workspace_mode,
             depends_on_json, provider_id, owner_member_id, initiator_member_id, session_purpose,
             item_id, mission_id, batch_id, latest_report_json, retained_reason, created_at, updated_at
           ) VALUES (?, ?, ?, '执行任务', '开发', ?, 'isolated_worktree', '[]', 'fake', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.id,
          projectId,
          input.title ?? `工单 ${input.id}`,
          status,
          input.ownerMemberId ?? director.memberId,
          input.initiatorMemberId ?? input.ownerMemberId ?? director.memberId,
          input.sessionPurpose ?? "implement",
          input.itemId ?? null,
          input.missionId ?? null,
          input.batchId ?? null,
          input.reportJson ? JSON.stringify(input.reportJson) : null,
          input.retainedReason ?? null,
          now,
          now,
        );
      server.db
        .prepare(
          `INSERT INTO orca_worker_jobs (
             id, project_id, orca_environment, task_title, role_label, agent_id,
             worktree_mode, spec_md, depends_on_job_ids_json, attempt_no, status,
             owner_member_id, initiator_member_id, session_purpose, item_id, created_at, updated_at
           ) VALUES (?, ?, 'local', ?, '开发', 'fake', 'isolated_worktree', '执行任务', '[]', 1, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.id,
          projectId,
          input.title ?? `工单 ${input.id}`,
          jobStatus,
          input.ownerMemberId ?? director.memberId,
          input.initiatorMemberId ?? input.ownerMemberId ?? director.memberId,
          input.sessionPurpose ?? "implement",
          input.itemId ?? null,
          now,
          now,
        );
    };

    const runBotTool = async (
      memberId: string,
      toolName: string,
      args: Record<string, unknown>,
      opts?: {
        readScopeTier?: "R0" | "R1" | "R2";
        botTurnId?: string;
        triggerThreadId?: string | null;
        triggerMessageId?: string | null;
        onBehalfOfMemberId?: string | null;
      },
    ) => {
      return server.ctx.botTurnRunner.handleMcpToolCall(
        {
          projectId,
          memberId,
          botTurnId: opts?.botTurnId ?? `bturn-${toolName}-${Date.now()}`,
          readScopeTier: opts?.readScopeTier ?? "R1",
          triggerThreadId: opts?.triggerThreadId ?? null,
          triggerMessageId: opts?.triggerMessageId ?? null,
          onBehalfOfMemberId: opts?.onBehalfOfMemberId ?? adminMemberId,
          hopCount: 0,
        },
        toolName,
        args,
      );
    };

    return {
      server,
      cookie,
      ws,
      projectId,
      adminMemberId,
      director,
      fakeBot,
      addBot,
      seedTicket,
      runBotTool,
    };
  }

  it("Iron Rule 1: child worker lifecycle and task_report NEVER mutate WorkItem status/lifecycleStage/version", async () => {
    const { server, ws, projectId, adminMemberId, director, seedTicket } = await bootServer();
    const svc = server.ctx.workItemService;

    const created = svc.createWorkItem(
      projectId,
      {
        title: "分离职责核心任务",
        doneMeans: "开发并经 QA 验收",
        ownerMemberId: director.memberId,
        progressMode: "auto_tickets",
        reviewPolicy: "require_review",
      },
      { memberId: adminMemberId },
    );
    expect(created.lifecycleStage).toBe("backlog");
    expect(created.reviewPolicy).toBe("require_review");

    const started = svc.transitionWorkItem(
      projectId,
      created.id,
      { expectedVersion: created.version, toStatus: "in_progress" },
      { memberId: director.memberId },
    );
    expect(started.status).toBe("in_progress");
    expect(started.lifecycleStage).toBe("executing");
    const lockedVersion = started.version;

    seedTicket({
      id: "tkt-ir1",
      status: "queued",
      itemId: created.id,
      ownerMemberId: director.memberId,
    });
    const eventsBefore = server.db
      .prepare("SELECT COUNT(*) AS cnt FROM work_item_events WHERE item_id = ? AND kind = 'status'")
      .get(created.id) as { cnt: number };

    for (const [ticketStatus, jobStatus] of [
      ["running", "running"],
      ["ready_to_merge", "running"],
      ["merged", "done"],
    ] as const) {
      server.db
        .prepare("UPDATE scheduling_tickets SET status = ?, updated_at = ? WHERE id = 'tkt-ir1'")
        .run(ticketStatus, Date.now());
      server.db
        .prepare("UPDATE orca_worker_jobs SET status = ?, updated_at = ? WHERE id = 'tkt-ir1'")
        .run(jobStatus, Date.now());
      if (ticketStatus === "merged") {
        server.schedulingOrchestrator.taskReports.upsertTaskReport({
          projectId,
          taskId: "tkt-ir1",
          source: "structured",
          payload: {
            executiveSummary: "子工单开发完成，等待负责机器人复核",
            decisions: [],
            technicalChoices: [],
            architecture: { overview: "", modules: [], dataFlow: "", boundaries: [] },
            implementation: { approach: "", steps: [], changedFiles: [] },
            outcome: { achieved: "单测全绿", metrics: [], verification: "", risksOrFollowups: [] },
            typedData: {},
            processArtifactPaths: [],
            wikiDocsUpdated: [],
          },
          workspaceRoot: ws,
        });
      }
      svc.onTicketChanged("tkt-ir1");
    }

    const after = svc.getWorkItem(projectId, created.id)!;
    expect(after.status).toBe("in_progress");
    expect(after.lifecycleStage).toBe("executing");
    expect(after.isPendingReview).toBe(false);
    expect(after.version).toBe(lockedVersion);
    expect(after.progressPct).toBeLessThanOrEqual(90);
    expect(after.actualStartAt).toBeTruthy();
    expect(after.sessionStats).toEqual({
      totalSessions: 1,
      runningSessions: 0,
      completedSessions: 1,
      failedSessions: 0,
      waitingHumanSessions: 0,
    });

    const eventsAfter = server.db
      .prepare("SELECT COUNT(*) AS cnt FROM work_item_events WHERE item_id = ? AND kind = 'status'")
      .get(created.id) as { cnt: number };
    expect(eventsAfter.cnt).toBe(eventsBefore.cnt);
  });

  it("Iron Rule 2: failed child ticket & circuit breaker keep WorkItem in executing and wake owning Bot (paused bot falls back)", async () => {
    const { server, projectId, adminMemberId, director, addBot, seedTicket } = await bootServer();
    const svc = server.ctx.workItemService;
    const ownerBot = await addBot("负责机器人");

    const wi = svc.createWorkItem(
      projectId,
      {
        title: "失败不越权任务",
        ownerMemberId: ownerBot,
        progressMode: "auto_tickets",
      },
      { memberId: adminMemberId },
    );
    const inProg = svc.transitionWorkItem(
      projectId,
      wi.id,
      { expectedVersion: wi.version, toStatus: "in_progress" },
      { memberId: ownerBot },
    );

    for (let i = 1; i <= 3; i += 1) {
      seedTicket({
        id: `tkt-ir2-${i}`,
        status: "failed",
        itemId: wi.id,
        ownerMemberId: ownerBot,
        retainedReason: "TypeError build exploded",
        reportJson: { state: "failed", summary: "TypeError line 42 build failed" },
      });
      svc.onTicketChanged(`tkt-ir2-${i}`);
    }

    server.ctx.botTurnRunner.onTicketResultForBot("tkt-ir2-3");

    const afterActiveCb = svc.getWorkItem(projectId, wi.id)!;
    expect(afterActiveCb.status).toBe("in_progress");
    expect(afterActiveCb.lifecycleStage).toBe("executing");
    expect(
      server.ctx.orgGuardrailService
        .listEvents(projectId)
        .some((e) => e.guardrailCode === "ticket_circuit_breaker"),
    ).toBe(true);
    const turns = server.ctx.botTurnRunner.listProjectTurns(projectId, 20);
    const wakeTurn = turns.find((t) => t.memberId === ownerBot && t.triggerKind === "ticket_result");
    expect(wakeTurn).toBeTruthy();
    expect(wakeTurn?.inputSnapshot.closureMode).toBe("immediate_attention");
    expect(wakeTurn?.inputSnapshot.circuitBreakerTripped).toBe(true);

    // Paused owner bot fallback -> escalates to needs_you with guardrailFallback: true
    const wiPaused = svc.createWorkItem(
      projectId,
      { title: "暂停机器人熔断兜底", ownerMemberId: director.memberId },
      { memberId: adminMemberId },
    );
    svc.transitionWorkItem(
      projectId,
      wiPaused.id,
      { expectedVersion: wiPaused.version, toStatus: "in_progress" },
      { memberId: director.memberId },
    );
    server.ctx.botTurnRunner.setBotPaused(projectId, director.memberId, true, "manual pause");
    for (let i = 1; i <= 3; i += 1) {
      seedTicket({
        id: `tkt-ir2-paused-${i}`,
        status: "failed",
        itemId: wiPaused.id,
        ownerMemberId: director.memberId,
        retainedReason: "Same fatal error",
        reportJson: { state: "failed", summary: "Fatal panic line 99" },
      });
    }
    server.ctx.botTurnRunner.onTicketResultForBot("tkt-ir2-paused-3");

    const afterPausedCb = svc.getWorkItem(projectId, wiPaused.id)!;
    expect(afterPausedCb.status).toBe("needs_you");
    const askEv = server.db
      .prepare(
        "SELECT payload_json FROM work_item_events WHERE item_id = ? AND kind = 'ask' ORDER BY created_at DESC LIMIT 1",
      )
      .get(wiPaused.id) as { payload_json: string } | undefined;
    expect(askEv).toBeTruthy();
    expect(JSON.parse(askEv!.payload_json).guardrailFallback).toBe(true);
  });

  it("Iron Rule 3: hard-isolates workers at both MCP gateway and WorkItemService domain layers", async () => {
    const { server, projectId, adminMemberId, director, seedTicket } = await bootServer();
    const svc = server.ctx.workItemService;
    const wi = svc.createWorkItem(
      projectId,
      { title: "权限隔离测试任务", ownerMemberId: director.memberId },
      { memberId: adminMemberId },
    );
    seedTicket({ id: "tkt-iso-1", status: "running", itemId: wi.id });

    await server.schedulingOrchestrator.mcpGateway.start();
    const workerToken = server.schedulingOrchestrator.mcpGateway.issueToken({
      role: "worker",
      projectId,
      ticketId: "tkt-iso-1",
    });
    try {
      const url = server.schedulingOrchestrator.mcpGateway.getHttpMcpUrl(workerToken);
      for (const forbiddenTool of ["org_submit_work_item_for_review", "org_item_done"]) {
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: {
              name: forbiddenTool,
              arguments: { itemId: wi.id, expectedVersion: wi.version, summary: "illegal" },
            },
          }),
        });
        const json = (await res.json()) as {
          error?: { code: number; message: string; data?: { code?: string } };
        };
        expect(json.error).toBeTruthy();
        expect(
          json.error?.message.includes("WORKER_FORBIDDEN_WORK_ITEM_MUTATION") ||
            json.error?.data?.code === "WORKER_FORBIDDEN_WORK_ITEM_MUTATION",
        ).toBe(true);
      }
    } finally {
      server.schedulingOrchestrator.mcpGateway.revokeToken(workerToken);
    }

    // Domain layer rejects auto-worker, actorKind=worker, and pipeline members
    const pipelineMemberId = "member-pipeline-test";
    server.db
      .prepare(
        "INSERT OR IGNORE INTO members (id, kind, display_name, created_at, updated_at) VALUES (?, 'pipeline', 'CI流水线', ?, ?)",
      )
      .run(pipelineMemberId, Date.now(), Date.now());

    for (const badActor of [
      { memberId: AUTO_WORKER_MEMBER_ID },
      { memberId: director.memberId, actorKind: "worker" as const },
      { memberId: pipelineMemberId },
    ]) {
      for (const fn of [
        () =>
          svc.transitionWorkItem(
            projectId,
            wi.id,
            { expectedVersion: wi.version, toStatus: "in_progress" },
            badActor,
          ),
        () =>
          svc.submitWorkItemForReview(
            projectId,
            wi.id,
            { expectedVersion: wi.version, summary: "越权提审" },
            badActor,
          ),
        () =>
          svc.completeWorkItem(
            projectId,
            wi.id,
            { expectedVersion: wi.version, summary: "越权完成" },
            badActor,
          ),
      ]) {
        try {
          fn();
          expect.unreachable("Expected WORKER_CANNOT_MUTATE_WORK_ITEM_STATUS");
        } catch (err) {
          expect(err).toBeInstanceOf(ServiceError);
          expect((err as ServiceError).statusCode).toBe(403);
          expect((err as ServiceError).code).toBe("WORKER_CANNOT_MUTATE_WORK_ITEM_STATUS");
        }
      }
    }
  });

  it("Iron Rule 4: owner bot wake (even on_demand), context injection, QA dispatch, review policy & human approval", async () => {
    const { server, cookie, ws, projectId, adminMemberId, director, addBot, seedTicket, runBotTool } =
      await bootServer();
    const svc = server.ctx.workItemService;
    const specialistId = await addBot("研发专员Bot", {
      permissions: { edit_items: true, dispatch: true, message: true },
    });
    const bystanderBot = await addBot("无关旁观Bot", {
      permissions: { edit_items: true, dispatch: true, message: true },
    });

    // Enable on_demand cadence: active Bot-owned WorkItem MUST still wake owner Bot; human ad_hoc MUST NOT
    const missionSvc = server.ctx.botTurnRunner.getMissionService();
    missionSvc.upsertProjectRuntimeConfig(projectId, { summaryCadence: "on_demand" });

    const wi = svc.createWorkItem(
      projectId,
      {
        title: "战斗连击判定系统",
        doneMeans: "实现并经 QA 验证",
        ownerMemberId: specialistId,
        reviewPolicy: "require_review",
      },
      { memberId: adminMemberId },
    );
    const wiExec = svc.transitionWorkItem(
      projectId,
      wi.id,
      { expectedVersion: wi.version, toStatus: "in_progress" },
      { memberId: specialistId },
    );

    seedTicket({
      id: "tkt-ir4-dev",
      title: "实现连击判定",
      status: "merged",
      itemId: wi.id,
      ownerMemberId: specialistId,
      initiatorMemberId: specialistId,
      sessionPurpose: "implement",
    });
    server.schedulingOrchestrator.taskReports.upsertTaskReport({
      projectId,
      taskId: "tkt-ir4-dev",
      source: "structured",
      payload: {
        executiveSummary: "连击判定核心逻辑已合入，建议补充 QA 验收",
        decisions: [],
        technicalChoices: [],
        architecture: { overview: "", modules: [], dataFlow: "", boundaries: [] },
        implementation: { approach: "", steps: [], changedFiles: [] },
        outcome: { achieved: "", metrics: [], verification: "", risksOrFollowups: [] },
        typedData: {},
        processArtifactPaths: [],
        wikiDocsUpdated: [],
      },
      workspaceRoot: ws,
    });

    const evalBound = missionSvc.evaluateTicketSettledForOwner("tkt-ir4-dev");
    expect(evalBound.shouldWake).toBe(true);
    expect(evalBound.ownerMemberId).toBe(specialistId);

    // Human ad_hoc session does NOT wake any Bot
    seedTicket({
      id: "tkt-ir4-adhoc",
      title: "人类自由探查",
      status: "merged",
      itemId: null,
      ownerMemberId: adminMemberId,
      initiatorMemberId: adminMemberId,
      sessionPurpose: "ad_hoc",
    });
    expect(missionSvc.evaluateTicketSettledForOwner("tkt-ir4-adhoc").shouldWake).toBe(false);

    // Context assembly injects WorkItem meta, child sessions, report summary & instructions
    const ctx = server.ctx.memberReadContextGateway.assembleBotTurnContext({
      projectId,
      memberId: specialistId,
      triggerKind: "ticket_result",
      triggerItemId: wi.id,
      triggerTicketId: "tkt-ir4-dev",
    });
    expect(ctx.prompt).toContain(`WI-${wi.number}`);
    expect(ctx.prompt).toContain(wi.id);
    expect(ctx.prompt).toContain("require_review");
    expect(ctx.prompt).toContain("tkt-ir4-dev");
    expect(ctx.prompt).toContain("连击判定核心逻辑已合入");
    expect(ctx.prompt).toContain("org_submit_work_item_for_review");
    expect(ctx.prompt).toContain("org_complete_work_item");

    // Owning bot dispatches verify_qa child session onto same WorkItem
    const qaDispatch = (await runBotTool(specialistId, "org_route_ticket", {
      itemId: wi.id,
      title: "连击判定 QA 验收",
      mandate: "请执行连击判定边界测试用例验收",
      taskType: "qa_verify",
      sessionPurpose: "verify_qa",
    })) as { ticketId: string; itemId?: string };
    expect(qaDispatch.itemId).toBe(wi.id);

    const withTwoSessions = svc.getWorkItem(projectId, wi.id)!;
    expect(withTwoSessions.linkedTickets).toHaveLength(2);
    const qaLinked = withTwoSessions.linkedTickets!.find((t) => t.id === qaDispatch.ticketId)!;
    expect(qaLinked.sessionPurpose).toBe("verify_qa");
    expect(qaLinked.initiatorMemberId).toBe(specialistId);

    // Settle QA ticket
    server.db
      .prepare("UPDATE scheduling_tickets SET status = 'merged' WHERE id = ?")
      .run(qaDispatch.ticketId);
    server.db
      .prepare("UPDATE orca_worker_jobs SET status = 'done' WHERE id = ?")
      .run(qaDispatch.ticketId);

    // Non-owner bystander bot rejected
    await expect(
      runBotTool(bystanderBot, "org_submit_work_item_for_review", {
        itemId: wi.id,
        expectedVersion: wiExec.version,
        summary: "越权提审",
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "WORK_ITEM_OWNER_REQUIRED" });

    // Non-director specialist cannot switch reviewPolicy -> auto_complete
    await expect(
      runBotTool(specialistId, "org_update_work_item", {
        itemId: wi.id,
        expectedVersion: wiExec.version,
        reviewPolicy: "auto_complete",
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "REVIEW_POLICY_DIRECTOR_ONLY" });

    // Under require_review, Bot cannot directly complete via any tool
    for (const [tool, args] of [
      ["org_complete_work_item", { itemId: wi.id, expectedVersion: wiExec.version, summary: "skip" }],
      ["org_item_done", { itemId: wi.id, expectedVersion: wiExec.version, reason: "skip" }],
      [
        "org_update_work_item",
        { itemId: wi.id, expectedVersion: wiExec.version, status: "done", reason: "skip" },
      ],
    ] as const) {
      await expect(runBotTool(specialistId, tool, { ...args })).rejects.toMatchObject({
        statusCode: 403,
        code: "REVIEW_REQUIRED_USE_SUBMIT_FOR_REVIEW",
      });
    }

    // Owning bot submits for review
    const submitted = (await runBotTool(specialistId, "org_submit_work_item_for_review", {
      itemId: wi.id,
      expectedVersion: wiExec.version,
      summary: "开发与 QA 验收均通过，提请 Owner 审阅",
      reportTaskId: "tkt-ir4-dev",
    })) as { item: { status: string; lifecycleStage: string; isPendingReview: boolean; reviewSubmittedByMemberId: string; reviewSubmittedAt: number; version: number } };
    expect(submitted.item.status).toBe("in_progress");
    expect(submitted.item.lifecycleStage).toBe("reviewing");
    expect(submitted.item.isPendingReview).toBe(true);
    expect(submitted.item.reviewSubmittedByMemberId).toBe(specialistId);
    expect(submitted.item.reviewSubmittedAt).toBeGreaterThan(0);

    // Human Owner approves done via HTTP
    const approveRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items/${wi.id}/transition`,
      headers: { cookie },
      payload: {
        expectedVersion: submitted.item.version,
        toStatus: "done",
        reason: "验收通过",
      },
    });
    expect(approveRes.statusCode).toBe(200);
    expect(approveRes.json().item.status).toBe("done");
    expect(approveRes.json().item.lifecycleStage).toBe("completed");
    expect(approveRes.json().item.progressPct).toBe(100);

    // Verify in_review alias via HTTP transition
    const wiAlias = svc.createWorkItem(
      projectId,
      { title: "in_review 别名任务", ownerMemberId: director.memberId },
      { memberId: adminMemberId },
    );
    const aliasRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items/${wiAlias.id}/transition`,
      headers: { cookie },
      payload: {
        expectedVersion: wiAlias.version,
        toStatus: "in_review",
      },
    });
    expect(aliasRes.statusCode).toBe(200);
    expect(aliasRes.json().item.status).toBe("in_progress");
    expect(aliasRes.json().item.lifecycleStage).toBe("reviewing");
    expect(aliasRes.json().item.isPendingReview).toBe(true);

    // auto_complete policy allows owning Bot to complete directly
    const wiAuto = svc.createWorkItem(
      projectId,
      {
        title: "免审自动结项任务",
        ownerMemberId: director.memberId,
        reviewPolicy: "auto_complete",
      },
      { memberId: adminMemberId },
    );
    const autoDone = (await runBotTool(director.memberId, "org_complete_work_item", {
      itemId: wiAuto.id,
      expectedVersion: wiAuto.version,
      summary: "免审策略自动结项完成",
    })) as { item: { status: string; lifecycleStage: string; progressPct: number } };
    expect(autoDone.item.status).toBe("done");
    expect(autoDone.item.lifecycleStage).toBe("completed");
    expect(autoDone.item.progressPct).toBe(100);
  });

  it("Iron Rule 5: wires all 6 dispatch entrypoints, human ad_hoc non-creation, report lineage, and atomic link/convert APIs", async () => {
    const { server, cookie, ws, projectId, adminMemberId, director, runBotTool } = await bootServer();
    const svc = server.ctx.workItemService;
    const now = Date.now();

    // Entry 1: Single-project coordinator route auto-creates WorkItem (L1 included by default)
    const coordRouteRes = server.schedulingOrchestrator.engine.routeBatch(projectId, [
      {
        kind: "accept",
        triggerId: "trig-coord-1",
        title: "单项目总控派单",
        mandate: "修复小问题",
        intentLane: "L1_fast",
      },
    ]);
    expect(coordRouteRes[0]?.accepted).toBe(true);
    const coordCallbacks = (
      server.schedulingOrchestrator as unknown as {
        mcpGateway: { callbacks: { onCoordRoute?: (input: unknown) => void } };
      }
    ).mcpGateway.callbacks;
    coordCallbacks.onCoordRoute?.({
      projectId,
      decisions: [
        {
          kind: "accept",
          triggerId: "trig-coord-1",
          title: "单项目总控派单",
          mandate: "修复小问题",
          intentLane: "L1_fast",
        },
      ],
    });
    const coordTicket = server.schedulingOrchestrator.engine.getTicket(coordRouteRes[0]!.ticketId!)!;
    expect(coordTicket.itemId).toBeTruthy();
    expect(coordTicket.initiatorMemberId).toBe(director.memberId);
    const coordWi = svc.getWorkItem(projectId, coordTicket.itemId!)!;
    expect(coordWi.status).toBe("planned");
    expect(coordWi.lifecycleStage).toBe("planning");
    expect(coordWi.requesterMemberId).toBeTruthy();

    // Entry 2: Global coordinator route auto-creates WorkItem with global origin thread/message
    server.db
      .prepare(
        "INSERT OR IGNORE INTO studio_global_org_threads (id, project_id, kind, title, created_at, updated_at) VALUES ('gthr-1', '__studio_global__', 'home', '全局主管', ?, ?)",
      )
      .run(now, now);
    server.db
      .prepare(
        "INSERT OR IGNORE INTO studio_global_org_messages (id, project_id, thread_id, msg_type, author_member_id, body_md, created_at) VALUES ('gmsg-1', '__studio_global__', 'gthr-1', 'message', ?, '跨项目需求', ?)",
      )
      .run(adminMemberId, now);
    const globalRes = server.schedulingOrchestrator.engine.routeBatch(
      projectId,
      [
        {
          kind: "accept",
          triggerId: "gmsg-1",
          title: "全局总控派单",
          mandate: "完成跨项目子任务",
        },
      ],
      { originScope: "studio_global", originGlobalMessageId: "gmsg-1" },
    );
    const globalCallbacks = (
      server.schedulingOrchestrator as unknown as {
        mcpGateway: { callbacks: { onGlobalCoordRoute?: (input: unknown) => void } };
      }
    ).mcpGateway.callbacks;
    globalCallbacks.onGlobalCoordRoute?.({
      decisions: [
        {
          kind: "accept",
          projectId,
          triggerId: "gmsg-1",
          title: "全局总控派单",
          mandate: "完成跨项目子任务",
        },
      ],
      results: [{ ...globalRes[0]!, projectId }],
    });
    const globalTicket = server.schedulingOrchestrator.engine.getTicket(globalRes[0]!.ticketId!)!;
    expect(globalTicket.itemId).toBeTruthy();
    expect(globalTicket.initiatorMemberId).toBe(director.memberId);
    const globalWi = svc.getWorkItem(projectId, globalTicket.itemId!)!;
    expect(globalWi.originThreadId).toBe("gthr-1");
    expect(globalWi.originMessageId).toBe("gmsg-1");

    // Entry 3: Bot org_route_ticket without itemId auto-creates WorkItem
    const botAuto = (await runBotTool(director.memberId, "org_route_ticket", {
      title: "机器人无任务直派",
      mandate: "请完成功能研发，具体方案由 Worker 自主设计。",
      taskType: "coding",
    })) as { ticketId: string; itemId?: string };
    expect(botAuto.itemId).toBeTruthy();
    const botAutoTicket = server.schedulingOrchestrator.engine.getTicket(botAuto.ticketId)!;
    expect(botAutoTicket.itemId).toBe(botAuto.itemId);
    expect(botAutoTicket.initiatorMemberId).toBe(director.memberId);

    // Entry 4: Explore plan expansion auto-creates WorkItem & links explore_plan + ticket
    const plan = {
      id: "plan-ir5-auto",
      projectId,
      status: "ready" as const,
      lane: "L3_tech_explore" as const,
      title: "自动建项方案",
      summary: "方案摘要",
      proposalMd: "",
      goals: [],
      nonGoals: [],
      lockedDecisions: [],
      defaultAssumptions: [],
      openQuestions: [],
      acceptanceCriteria: [],
      visualAnchorRefs: [],
      tasks: [],
      revisions: [],
      expandedTicketIds: [],
      createdAt: now,
      updatedAt: now,
    };
    const expanded = server.schedulingOrchestrator.engine.createExpandedPlanTickets(
      projectId,
      plan,
      [
        {
          primary: {
            key: "qa-step",
            title: "方案 QA 验收",
            goal: "验证方案落地效果",
            taskType: "qa_verify",
            roleLabel: "QA",
            executionGranularity: "standard",
            selected: true,
            targetFiles: [],
            acceptanceCriteria: [],
            dependsOnKeys: [],
          },
          substeps: [],
          dependsOnKeys: [],
        },
      ],
      () => ({
        contractId: "sc-ir5",
        lane: "L3_tech_explore",
        verificationDomain: "objective",
        title: "方案 QA 验收",
        text: "验证",
        goals: ["验证"],
        nonGoals: [],
        defaultAssumptions: [],
        targetFiles: [],
        visualAnchorRefs: [],
        acceptanceCriteria: [],
        sourcePlanId: plan.id,
      }),
      undefined,
      { ownerMemberId: director.memberId, initiatorMemberId: director.memberId },
    );
    expect(expanded[0]?.sessionPurpose).toBe("verify_qa");
    expect(expanded[0]?.initiatorMemberId).toBe(director.memberId);

    // Entry 5: Hook follow-up ticket inherits item_id, owner_member_id, mission_id & sets verify_qa
    const hookTicket = server.schedulingOrchestrator.engine.createHookFollowupTicket(
      projectId,
      botAutoTicket,
      {
        id: "hook-qa-1",
        name: "自动 QA 钩子",
        enabled: true,
        trigger: "on_ticket_merged",
        conditions: {},
        action: {
          type: "enqueue_ticket",
          title: "自动验收",
          mandate: "跑回归验收",
          roleLabel: "QA",
          taskType: "qa_verify",
          dependsOnTriggerTicket: true,
        },
      },
    );
    expect(hookTicket.itemId).toBe(botAuto.itemId);
    expect(hookTicket.ownerMemberId).toBe(director.memberId);
    expect(hookTicket.initiatorMemberId).toBe(director.memberId);
    expect(hookTicket.sessionPurpose).toBe("verify_qa");

    // Entry 6: Human free session via POST /members/:me/agents without itemId MUST NOT create WorkItem
    const wiCountBeforeAdHoc = svc.listWorkItems(projectId, { includeArchived: true }).length;
    const adHocRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/members/${adminMemberId}/agents`,
      headers: { cookie },
      payload: {
        title: "我的个人探索会话",
        mandate: "帮我查一下性能热点",
      },
    });
    expect(adHocRes.statusCode).toBe(201);
    const adHocTicketId = adHocRes.json().ticketId as string;
    const wiCountAfterAdHoc = svc.listWorkItems(projectId, { includeArchived: true }).length;
    expect(wiCountAfterAdHoc).toBe(wiCountBeforeAdHoc);

    const adHocTicket = server.schedulingOrchestrator.engine.getTicket(adHocTicketId)!;
    expect(adHocTicket.itemId).toBeNull();
    expect(adHocTicket.sessionPurpose).toBe("ad_hoc");
    expect(adHocTicket.initiatorMemberId).toBe(adminMemberId);

    // Report for ad_hoc session is marked isPersonalSessionReport = true and filterable by personalOnly
    const repPut = await server.app.inject({
      method: "PUT",
      url: `/api/projects/${projectId}/task-reports/${adHocTicketId}`,
      headers: { cookie },
      payload: { executiveSummary: "发现渲染循环热点" },
    });
    expect(repPut.statusCode).toBe(200);
    const adHocReport = repPut.json().report;
    expect(adHocReport.sourceSessionId).toBe(adHocTicketId);
    expect(adHocReport.initiatorMemberId).toBe(adminMemberId);
    expect(adHocReport.workItemId).toBeNull();
    expect(adHocReport.isPersonalSessionReport).toBe(true);

    const personalList = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/task-reports?personalOnly=true`,
      headers: { cookie },
    });
    expect(personalList.statusCode).toBe(200);
    expect(personalList.json().reports.map((r: { taskId: string }) => r.taskId)).toContain(
      adHocTicketId,
    );

    // Atomic link-session API binds ticket + job + report + work_item_links
    const targetWi = svc.createWorkItem(
      projectId,
      { title: "性能优化承载任务", ownerMemberId: director.memberId },
      { memberId: adminMemberId },
    );
    const linkRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items/${targetWi.id}/link-session`,
      headers: { cookie },
      payload: { sessionId: adHocTicketId },
    });
    expect(linkRes.statusCode).toBe(200);
    expect(
      (
        server.db
          .prepare("SELECT item_id FROM scheduling_tickets WHERE id = ?")
          .get(adHocTicketId) as { item_id: string | null }
      ).item_id,
    ).toBe(targetWi.id);
    expect(
      (
        server.db
          .prepare("SELECT item_id FROM orca_worker_jobs WHERE id = ?")
          .get(adHocTicketId) as { item_id: string | null }
      ).item_id,
    ).toBe(targetWi.id);
    expect(
      (
        server.db
          .prepare("SELECT work_item_id FROM task_reports WHERE task_id = ?")
          .get(adHocTicketId) as { work_item_id: string | null }
      ).work_item_id,
    ).toBe(targetWi.id);
    const afterLinkRep = server.schedulingOrchestrator.taskReports.getTaskReport(
      projectId,
      adHocTicketId,
      ws,
    );
    expect(afterLinkRep.workItemId).toBe(targetWi.id);
    expect(afterLinkRep.isPersonalSessionReport).toBe(false);

    // Atomic from-ticket convert API creates reviewing WorkItem for finished ad_hoc session + report
    const adHocRes2 = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/members/${adminMemberId}/agents`,
      headers: { cookie },
      payload: {
        title: "待转任务的已完结个人会话",
        mandate: "整理重构结论",
      },
    });
    const adHocId2 = adHocRes2.json().ticketId as string;
    server.db
      .prepare("UPDATE scheduling_tickets SET status = 'merged' WHERE id = ?")
      .run(adHocId2);
    server.db
      .prepare("UPDATE orca_worker_jobs SET status = 'done' WHERE id = ?")
      .run(adHocId2);
    await server.app.inject({
      method: "PUT",
      url: `/api/projects/${projectId}/task-reports/${adHocId2}`,
      headers: { cookie },
      payload: { executiveSummary: "已整理完毕待审阅" },
    });

    const convRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/work-items/from-ticket/${adHocId2}`,
      headers: { cookie },
      payload: { title: "转正后的审阅任务" },
    });
    expect(convRes.statusCode).toBe(201);
    const convItem = convRes.json().item;
    expect(convItem.title).toBe("转正后的审阅任务");
    expect(convItem.status).toBe("in_progress");
    expect(convItem.lifecycleStage).toBe("reviewing");
    expect(convItem.isPendingReview).toBe(true);
    expect(
      (
        server.db
          .prepare("SELECT work_item_id FROM task_reports WHERE task_id = ?")
          .get(adHocId2) as { work_item_id: string | null }
      ).work_item_id,
    ).toBe(convItem.id);
    const convLinks = server.db
      .prepare("SELECT kind, ref FROM work_item_links WHERE item_id = ?")
      .all(convItem.id) as Array<{ kind: string; ref: string }>;
    expect(convLinks).toEqual(
      expect.arrayContaining([
        { kind: "ticket", ref: adHocId2 },
        { kind: "task_report", ref: adHocId2 },
      ]),
    );
  });
});
