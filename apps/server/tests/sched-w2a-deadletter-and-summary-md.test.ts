import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { openDatabase, runMigrations } from "../src/db/database.js";
import {
  EFFECT_DEAD_LETTER_DUE_AT,
  EffectPermanentFailureError,
  EffectsQueue,
} from "../src/scheduling/effects-queue.js";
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

describe("Wave 2A: Dead-letter fast-fail, explore downgrade, summary_md SQL fix, WorkItem hydration & workspacePolicy API", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootServer(opts?: { deferBackgroundStart?: boolean }) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-w2a-dl-"));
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
        STUDIO_TOKEN_SECRET: "w2a-deadletter-secret-0123456789abcdef",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      {
        runtimeDriver: fakeAcp,
        deferBackgroundStart: opts?.deferBackgroundStart ?? true,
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
        slug: `w2a-d-${Math.random().toString(36).slice(2, 7)}`,
        name: "Wave2A DeadLetter Test",
        engineType: "unity",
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
    server.ctx.orgMessageBus.ensureHomeThread(
      projectId,
      director.memberId,
      director.displayName || "项目主管",
    );

    return { server, fakeAcp, adminCookie, adminMemberId, projectId, director };
  }

  it("H1a: EffectPermanentFailureError dead-letters in 1 attempt with 0 retries, invokes onDeadLetter, and redacts secrets in last_error", async () => {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-w2a-eq-"));
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const db = openDatabase(path.join(tmp, "test.db"));
    runMigrations(db);
    cleanups.push(() => db.close());

    const deadLetters: Array<{ effectKey: string; lastError: string | null; attempts: number }> = [];
    const queue = new EffectsQueue(db, {
      sweepIntervalMs: 5000,
      baseBackoffMs: 50,
      maxBackoffMs: 200,
      maxUncaughtRetries: 10,
      onDeadLetter: (item) => {
        deadLetters.push({
          effectKey: item.effectKey,
          lastError: item.lastError,
          attempts: item.attempts,
        });
      },
    });
    cleanups.push(() => queue.stop());

    let permCalls = 0;
    queue.registerHandler("explore_turn", async () => {
      permCalls += 1;
      throw new EffectPermanentFailureError(
        "model_capability_mismatch",
        "failed with key sk-test-secret1234567890",
      );
    });
    let transientCalls = 0;
    queue.registerHandler("route_turn", async () => {
      transientCalls += 1;
      throw new Error("transient failure Bearer mysecrettoken123456");
    });

    queue.enqueue("explore_turn", "perm-1", { test: true });
    queue.enqueue("route_turn", "trans-1", { test: true });
    await queue.drain();

    expect(permCalls).toBe(1);
    expect(transientCalls).toBe(1);
    expect(deadLetters).toHaveLength(1);
    expect(deadLetters[0]!.effectKey).toBe("perm-1");
    expect(deadLetters[0]!.attempts).toBe(1);
    expect(deadLetters[0]!.lastError).toContain("[REDACTED_API_KEY]");
    expect(deadLetters[0]!.lastError).not.toContain("sk-test-secret1234567890");

    const permRow = db
      .prepare("SELECT attempts, due_at, last_error FROM scheduling_effects WHERE effect_key = 'perm-1'")
      .get() as { attempts: number; due_at: number; last_error: string };
    expect(permRow.attempts).toBe(1);
    expect(permRow.due_at).toBe(EFFECT_DEAD_LETTER_DUE_AT);
    expect(permRow.last_error).toContain("[dead_letter:model_capability_mismatch]");
    expect(permRow.last_error).toContain("[REDACTED_API_KEY]");

    const transRow = db
      .prepare("SELECT attempts, due_at, last_error FROM scheduling_effects WHERE effect_key = 'trans-1'")
      .get() as { attempts: number; due_at: number; last_error: string };
    expect(transRow.attempts).toBe(1);
    expect(transRow.due_at).toBeLessThan(EFFECT_DEAD_LETTER_DUE_AT);
    expect(transRow.last_error).toContain("Bearer [REDACTED_TOKEN]");
    expect(transRow.last_error).not.toContain("mysecrettoken123456");
  });

  it("H1b: explore_turn fast-fails empty pool to status='failed' in 1 attempt, and downgrades reasoning/high to reasoning/medium with matrix_downgrade_fallback notice", async () => {
    const { server, fakeAcp, projectId, director } = await bootServer({
      deferBackgroundStart: false,
    });
    const now = Date.now();

    // Case 1: v3 with empty model pool -> 1-attempt permanent failure -> explore_plans.status='failed' + error card
    server.db
      .prepare(
        `INSERT INTO studio_settings (id, dispatch_schema_version, model_pool_json, dispatcher_agent, updated_at)
         VALUES ('default', 3, ?, 'opencode2', ?)
         ON CONFLICT(id) DO UPDATE SET
           dispatch_schema_version = 3,
           model_pool_json = excluded.model_pool_json,
           updated_at = excluded.updated_at`,
      )
      .run(JSON.stringify({ entries: [] }), now);

    const planFail = server.schedulingOrchestrator.harness.createOrUpdatePlan({
      projectId,
      lane: "L3_tech_explore",
      status: "exploring",
      title: "空池探索测试",
      summary: "测试快速失败",
      proposalMd: "",
      revising: true,
    });

    server.schedulingOrchestrator.effects.enqueue("explore_turn", `exp-fail:${planFail.id}`, {
      projectId,
      triggerId: `trg-fail-${planFail.id}`,
      text: "帮我设计整套系统方案",
      planId: planFail.id,
      lane: "L3_tech_explore",
    });
    server.schedulingOrchestrator.effects.kick();

    await waitUntil(() => {
      const row = server.db
        .prepare("SELECT status, failure_reason, failed_at FROM explore_plans WHERE id = ?")
        .get(planFail.id) as { status: string; failure_reason: string | null; failed_at: number | null };
      return row.status === "failed";
    }, 5000, "explore plan failed");

    const failedPlanRow = server.db
      .prepare("SELECT status, failure_reason, failed_at FROM explore_plans WHERE id = ?")
      .get(planFail.id) as { status: string; failure_reason: string | null; failed_at: number | null };
    expect(failedPlanRow.status).toBe("failed");
    expect(failedPlanRow.failure_reason).toBeTruthy();
    expect(failedPlanRow.failed_at).toBeGreaterThan(0);

    const effRow = server.db
      .prepare("SELECT attempts, due_at FROM scheduling_effects WHERE effect_key = ?")
      .get(`exp-fail:${planFail.id}`) as { attempts: number; due_at: number };
    expect(effRow.attempts).toBe(1);
    expect(effRow.due_at).toBe(EFFECT_DEAD_LETTER_DUE_AT);

    const errorCard = server.db
      .prepare(
        "SELECT subject, body_md FROM org_messages WHERE project_id = ? AND idempotency_key = ?",
      )
      .get(projectId, `card:explore_plan_card:${planFail.id}`) as
      | { subject: string; body_md: string }
      | undefined;
    expect(errorCard).toBeTruthy();
    expect(errorCard!.body_md).toContain("方案探索");

    // Case 2: Controlled downgrade when ONLY reasoning/medium model exists in pool
    fakeAcp.providersOverride = [
      {
        id: "opencode2",
        displayName: "OpenCode ACP",
        available: true,
        resolvedPath: "/usr/local/bin/opencode",
        version: "2.1.0",
        supportsHttpMcp: true,
        supportsStdioMcp: true,
        models: [
          {
            id: "reasoning-med-only",
            label: "Reasoning Medium",
            authStatus: "authenticated",
          },
        ],
      },
    ];
    server.db
      .prepare("UPDATE studio_settings SET model_pool_json = ?, updated_at = ? WHERE id = 'default'")
      .run(
        JSON.stringify({
          entries: [
            {
              providerId: "opencode2",
              modelId: "reasoning-med-only",
              cells: { text: "medium", reasoning: "medium", tool_calling: "medium" },
            },
          ],
        }),
        Date.now(),
      );
    fakeAcp.onWorkerSession = async () => ({
      text: "已完成可控降级探索草案。",
    });

    const planDown = server.schedulingOrchestrator.harness.createOrUpdatePlan({
      projectId,
      lane: "L3_tech_explore",
      status: "exploring",
      title: "降级探索测试",
      summary: "测试池内可控降级",
      proposalMd: "",
      revising: true,
    });
    await server.schedulingOrchestrator.handleExploreTurnEffect({
      projectId,
      triggerId: `trg-down-${planDown.id}`,
      text: "梳理背包模块",
      planId: planDown.id,
      lane: "L3_tech_explore",
    });

    const evRow = server.db
      .prepare(
        `SELECT payload_json FROM dispatch_execution_events
         WHERE project_id = ? AND kind = 'coordinator_plan_start'
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(projectId) as { payload_json: string } | undefined;
    expect(evRow).toBeTruthy();
    const payload = JSON.parse(evRow!.payload_json) as {
      dispatchDecision?: { selectionSource?: string; degradedFrom?: { reasonCode?: string } };
    };
    expect(payload.dispatchDecision?.selectionSource).toBe("matrix_downgrade_fallback");
    expect(payload.dispatchDecision?.degradedFrom?.reasonCode).toBe("matrix_downgrade_fallback");

    // Case 3: launch_assignment & bot_turn dead-letter handlers
    const createdTicket = server.schedulingOrchestrator.engine.createDirectTicketForItem({
      projectId,
      itemId: null,
      title: "死信工单",
      mandate: "测试死信收口",
      ownerMemberId: director.memberId,
    });
    server.schedulingOrchestrator.effects.enqueue(
      "launch_assignment",
      createdTicket.ticketId,
      { ticketId: createdTicket.ticketId, projectId },
    );
    const origLaunch = server.schedulingOrchestrator.handleLaunchAssignmentEffect.bind(
      server.schedulingOrchestrator,
    );
    vi.spyOn(server.schedulingOrchestrator, "handleLaunchAssignmentEffect").mockImplementationOnce(
      async () => {
        throw new EffectPermanentFailureError(
          "cli_not_installed",
          "CLI missing token=secret_xyz_123456",
        );
      },
    );
    await server.schedulingOrchestrator.effects.drain();
    const tktRow = server.db
      .prepare(
        "SELECT status, requires_user_action, execution_phase, retained_reason FROM scheduling_tickets WHERE id = ?",
      )
      .get(createdTicket.ticketId) as {
      status: string;
      requires_user_action: number;
      execution_phase: string | null;
      retained_reason: string | null;
    };
    expect(tktRow.status).toBe("failed");
    expect(tktRow.requires_user_action).toBe(1);
    expect(tktRow.execution_phase).toBe("failed");
    expect(tktRow.retained_reason).toContain("[REDACTED]");
    expect(tktRow.retained_reason).not.toContain("secret_xyz_123456");
    void origLaunch;

    // bot_turn dead letter
    const turnRowId = "bturn-dl-test-1";
    server.db
      .prepare(
        `INSERT INTO bot_turns (id, project_id, member_id, trigger_kind, status, outcome, created_at, updated_at)
         VALUES (?, ?, ?, 'manual', 'queued', 'pending', ?, ?)`,
      )
      .run(turnRowId, projectId, director.memberId, Date.now(), Date.now());
    const botTurnUpdatedEvs: Array<Record<string, unknown>> = [];
    const origBc = server.wsHub.broadcastToWeb.bind(server.wsHub);
    vi.spyOn(server.wsHub, "broadcastToWeb").mockImplementation((pid, ev) => {
      if (ev.type === "bot_turn.updated" && ev.turnId === turnRowId) {
        botTurnUpdatedEvs.push(ev as unknown as Record<string, unknown>);
      }
      return origBc(pid, ev);
    });
    const origHandleOrg = server.schedulingOrchestrator.state.orgHooks?.handleOrgEffect;
    server.schedulingOrchestrator.state.orgHooks!.handleOrgEffect = async (eff) => {
      if (eff.kind === "bot_turn" && eff.payload.turnId === turnRowId) {
        throw new EffectPermanentFailureError(
          "model_capability_mismatch",
          "no model sk-dl-secret9876543210",
        );
      }
      return origHandleOrg?.(eff);
    };
    server.schedulingOrchestrator.enqueueOrgEffect("bot_turn", `bot_turn:${turnRowId}`, {
      turnId: turnRowId,
      projectId,
      memberId: director.memberId,
    });
    await server.schedulingOrchestrator.effects.drain();
    const failedBotTurn = server.db
      .prepare("SELECT status, outcome, error_message FROM bot_turns WHERE id = ?")
      .get(turnRowId) as { status: string; outcome: string; error_message: string | null };
    expect(failedBotTurn.status).toBe("failed");
    expect(failedBotTurn.outcome).toBe("failed");
    expect(failedBotTurn.error_message).toContain("[REDACTED_API_KEY]");
    expect(botTurnUpdatedEvs.some((e) => e.outcome === "failed")).toBe(true);
  });

  it("H2: readExplorePlans & readTicketStatus work on real 001..053 DB, alias summary_md, redact secrets, and guard __global__", async () => {
    const { server, projectId, director } = await bootServer();
    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO explore_plans (
           id, project_id, status, lane, title, summary, plan_json,
           expanded_ticket_ids_json, created_at, updated_at
         ) VALUES (?, ?, 'ready', 'L3_tech_explore', '秘密摘要测试', ?, '{}', '[]', ?, ?)`,
      )
      .run(
        "plan-h2-1",
        projectId,
        "Auth header Bearer supersecrettoken12345 leaked",
        now,
        now,
      );

    const plans = server.ctx.memberReadContextGateway.readExplorePlans(projectId) as Array<{
      id: string;
      summary: string;
      summary_md: string;
    }>;
    expect(plans).toHaveLength(1);
    expect(plans[0]!.summary).toBe(plans[0]!.summary_md);
    expect(plans[0]!.summary).toContain("Bearer [REDACTED_TOKEN]");
    expect(plans[0]!.summary).not.toContain("supersecrettoken12345");

    expect(server.ctx.memberReadContextGateway.readExplorePlans("__global__")).toEqual([]);
    expect(server.ctx.memberReadContextGateway.readTicketStatus("__global__")).toEqual([]);
    expect(server.ctx.memberReadContextGateway.readWorkItems("__global__")).toEqual([]);
    expect(() => server.ctx.memberReadContextGateway.readMembers(projectId)).not.toThrow();
    expect(() =>
      server.ctx.memberReadContextGateway.readInbox(projectId, director.memberId),
    ).not.toThrow();
  });

  it("H3: WorkItem effectiveAssignee + telemetry hydration + onTicketChanged sync + gsorg readonly default + workspacePolicy runtime-config API", async () => {
    const { server, adminCookie, projectId, director } = await bootServer();

    // 1. Unassigned WorkItem with no linked tickets
    const wiEmpty = server.ctx.workItemService.createWorkItem(
      projectId,
      { title: "无关联任务", doneMeans: "完成" },
      { memberId: director.memberId },
    );
    expect(wiEmpty.effectiveAssignee?.kind).toBe("unassigned");

    // 2. Explicit assignee WorkItem
    const wiMember = server.ctx.workItemService.createWorkItem(
      projectId,
      { title: "显式指派任务", doneMeans: "完成", assigneeMemberId: director.memberId },
      { memberId: director.memberId },
    );
    expect(wiMember.effectiveAssignee?.kind).toBe("member");
    expect(wiMember.effectiveAssignee?.memberId).toBe(director.memberId);

    // 3. Delegated worker WorkItem with telemetry, errorCategory, redacted errorSummary, workspaceMode
    const wiDelegated = server.ctx.workItemService.createWorkItem(
      projectId,
      { title: "委派分析任务", doneMeans: "完成分析" },
      { memberId: director.memberId },
    );
    const createdTicket = server.schedulingOrchestrator.engine.createDirectTicketForItem({
      projectId,
      itemId: wiDelegated.id,
      title: "只读分析工单",
      mandate: "分析目录结构",
      roleLabel: "架构分析",
      ownerMemberId: director.memberId,
    });
    server.schedulingOrchestrator.syncTicketProjection(createdTicket.ticketId);
    const now = Date.now();
    server.db
      .prepare(
        `UPDATE scheduling_tickets
         SET status = 'blocked',
             execution_phase = 'waiting_auth_recovery',
             error_category = 'auth_failed',
             retained_reason = 'ACP -32000 key=sk-secret-auth-1234567890',
             requested_workspace_mode = 'shared_readonly',
             execution_telemetry_json = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        JSON.stringify({
          phase: "waiting_auth_recovery",
          phaseStartedAt: now,
          workspaceMode: "shared_readonly",
          errorCategory: "auth_failed",
          updatedAt: now,
        }),
        now,
        createdTicket.ticketId,
      );
    server.ctx.workItemService.transitionWorkItem(
      projectId,
      wiDelegated.id,
      { expectedVersion: wiDelegated.version, toStatus: "in_progress" },
      { memberId: director.memberId },
    );
    server.ctx.workItemService.onTicketChanged(createdTicket.ticketId);

    const hydrated = server.ctx.workItemService.getWorkItem(projectId, wiDelegated.id)!;
    expect(hydrated.effectiveAssignee?.kind).toBe("delegated_worker");
    // Separation-of-duties (Wave B-2): child ticket blocked/auth recovery MUST NOT mutate WorkItem status
    expect(hydrated.status).toBe("in_progress");
    expect(hydrated.lifecycleStage).toBe("executing");
    expect(hydrated.linkedTickets).toHaveLength(1);
    expect(hydrated.linkedTickets![0]!.telemetry?.phase).toBe("waiting_auth_recovery");
    expect(hydrated.linkedTickets![0]!.errorCategory).toBe("auth_failed");
    expect(hydrated.linkedTickets![0]!.errorSummary).toContain("[REDACTED_API_KEY]");
    expect(hydrated.linkedTickets![0]!.errorSummary).not.toContain("sk-secret-auth-1234567890");
    expect(hydrated.linkedTickets![0]!.workspaceMode).toBe("shared_readonly");

    // Ticket resumes running -> WorkItem remains in_progress and sessionStats updates
    const resumedAt = Date.now();
    server.db
      .prepare(
        `UPDATE scheduling_tickets
         SET status = 'running', execution_phase = 'executing', error_category = NULL,
             execution_telemetry_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        JSON.stringify({
          phase: "executing",
          phaseStartedAt: resumedAt,
          workspaceMode: "shared_readonly",
          updatedAt: resumedAt,
        }),
        resumedAt,
        createdTicket.ticketId,
      );
    server.ctx.workItemService.onTicketChanged(createdTicket.ticketId);
    const recovered = server.ctx.workItemService.getWorkItem(projectId, wiDelegated.id)!;
    expect(recovered.status).toBe("in_progress");
    expect(recovered.sessionStats?.runningSessions).toBe(1);

    // 4. gsorg org_route_ticket read-only analysis defaults to shared_readonly + readonly
    const roRes = (await server.ctx.botTurnRunner.handleMcpToolCall(
      {
        projectId,
        memberId: director.memberId,
        botTurnId: "turn-ro-test",
        readScopeTier: "R1",
        hopCount: 0,
      },
      "org_route_ticket",
      {
        title: "架构梳理",
        mandate: "分析当前项目目录结构并总结架构，不要修改代码",
      },
    )) as { ticketId: string };
    const roRow = server.db
      .prepare(
        "SELECT requested_workspace_mode, access_mode FROM scheduling_tickets WHERE id = ?",
      )
      .get(roRes.ticketId) as { requested_workspace_mode: string | null; access_mode: string | null };
    expect(roRow.requested_workspace_mode).toBe("shared_readonly");
    expect(roRow.access_mode).toBe("readonly");

    const wrRes = (await server.ctx.botTurnRunner.handleMcpToolCall(
      {
        projectId,
        memberId: director.memberId,
        botTurnId: "turn-wr-test",
        readScopeTier: "R1",
        hopCount: 0,
      },
      "org_route_ticket",
      {
        title: "修复登录接口",
        mandate: "修复登录接口报错",
      },
    )) as { ticketId: string };
    const wrRow = server.db
      .prepare(
        "SELECT requested_workspace_mode, access_mode FROM scheduling_tickets WHERE id = ?",
      )
      .get(wrRes.ticketId) as { requested_workspace_mode: string | null; access_mode: string | null };
    expect(wrRow.requested_workspace_mode).not.toBe("shared_readonly");

    // 5. GET/PATCH /api/projects/:projectId/org/runtime-config workspacePolicy round-trip
    const getDef = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/runtime-config`,
      headers: { cookie: adminCookie },
    });
    expect(getDef.statusCode).toBe(200);
    expect(getDef.json().runtimeConfig.workspacePolicy.defaultMode).toBe("adaptive_worktree");
    expect(getDef.json().runtimeConfig.workspacePolicy.readonlyMode).toBe("shared_readonly");

    const patchBad = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/org/runtime-config`,
      headers: { cookie: adminCookie },
      payload: { workspacePolicy: { defaultMode: "invalid_mode" } },
    });
    expect(patchBad.statusCode).toBe(400);

    const patchOk = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/org/runtime-config`,
      headers: { cookie: adminCookie },
      payload: {
        workspacePolicy: {
          defaultMode: "sparse_worktree",
          readonlyMode: "shared_readonly",
          alwaysIncludePreset: "unity",
          gitLfs: { mode: "on_demand" },
        },
      },
    });
    expect(patchOk.statusCode).toBe(200);
    expect(patchOk.json().runtimeConfig.workspacePolicy.defaultMode).toBe("sparse_worktree");
    expect(patchOk.json().runtimeConfig.workspacePolicy.gitLfs.mode).toBe("on_demand");

    const getPersisted = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/runtime-config`,
      headers: { cookie: adminCookie },
    });
    expect(getPersisted.statusCode).toBe(200);
    expect(getPersisted.json().runtimeConfig.workspacePolicy.defaultMode).toBe("sparse_worktree");
    expect(getPersisted.json().runtimeConfig.workspacePolicy.alwaysIncludePreset).toBe("unity");
    expect(getPersisted.json().runtimeConfig.workspacePolicy.gitLfs.mode).toBe("on_demand");
  });
});
