import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BotTurnSchema,
  DEFAULT_RUNTIME_POLICY_MODES,
  type BotTurn,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import type {
  BotDriver,
  BotDriverTurnRequest,
  BotDriverTurnResult,
} from "../src/org/bot-turn-runner.js";
import { SupervisorMissionService } from "../src/org/supervisor-mission-service.js";
import { WorkItemService } from "../src/org/work-item-service.js";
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
      outputText: "已完成阶段汇总汇报。",
      driverName: this.driverName,
      providerId: "fake",
      modelId: "fake-standard",
      inputTokens: 80,
      cachedInputTokens: 20,
      outputTokens: 30,
      totalTokens: 110,
      estimatedCostUsd: 0.004,
      usageSource: "provider_actual",
      warmSessionReused: false,
    };
  }
}

describe("Unified Scheduling Phase 2 (1/3): Two-Level Closure Bus, Missions, Cost Rollup & Group Closure (TDD)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootServer(opts?: { deferBackgroundStart?: boolean }) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-sched-p2-1-"));
    const ws = path.join(tmp, "ws-p2");
    fs.mkdirSync(ws, { recursive: true });
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));

    const fakeBot = new FakeBotDriver();
    const fakeAcp = new FakeAcpDriver();

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: tmp,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "sched-p2-mission-secret-0123456789abcdef",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      {
        runtimeDriver: fakeAcp,
        botDriver: fakeBot,
        deferBackgroundStart: opts?.deferBackgroundStart ?? true,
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
    const adminMemberId = loginAdmin.json().memberId as string;

    const createProject = async (slug: string, name: string) => {
      const pRes = await server.app.inject({
        method: "POST",
        url: "/api/projects",
        headers: { cookie: adminCookie },
        payload: { slug, name, engineType: "web", orgTemplateSlug: "starter-solo" },
      });
      expect(pRes.statusCode).toBe(201);
      const pid = pRes.json().project.id as string;
      const now = Date.now();
      server.db
        .prepare("UPDATE project_dispatch_threads SET orca_repo_path = ? WHERE project_id = ?")
        .run(ws, pid);
      server.db
        .prepare(
          "INSERT OR IGNORE INTO project_dispatch_threads (project_id, orca_repo_path, status, created_at, updated_at) VALUES (?, ?, 'idle', ?, ?)",
        )
        .run(pid, ws, now, now);
      return pid;
    };

    const projectId = await createProject("p2-closure", "Phase 2 收口测试项目");
    const director = server.ctx.memberTemplateService
      .listProjectOrgMembers(projectId)
      .find((m) => m.orgRole === "director" && m.kind === "bot")!;
    expect(director).toBeTruthy();

    const addBot = async (
      displayName: string,
      opts2?: { permissions?: Record<string, boolean> },
    ) => {
      const res = await server.app.inject({
        method: "POST",
        url: `/api/projects/${projectId}/org/members/instantiate-from-template`,
        headers: { cookie: adminCookie },
        payload: {
          templateIdOrSlug: "starter-specialist-bot",
          displayName,
          reportsToMemberId: director.memberId,
          ...(opts2?.permissions ? { permissionsOverride: opts2.permissions } : {}),
        },
      });
      expect(res.statusCode).toBe(201);
      return res.json().member.memberId as string;
    };

    const insertTicket = (params: {
      id: string;
      projectId?: string;
      title?: string;
      status: string;
      ownerMemberId: string;
      itemId?: string | null;
      missionId?: string | null;
      batchId?: string | null;
      reportJson?: Record<string, unknown>;
      retainedReason?: string | null;
      updatedAt?: number;
    }) => {
      const now = params.updatedAt ?? Date.now();
      server.db
        .prepare(
          `INSERT INTO scheduling_tickets (
             id, project_id, title, mandate, role_label, status, workspace_mode,
             depends_on_json, provider_id, owner_member_id, item_id, mission_id, batch_id,
             latest_report_json, retained_reason, created_at, updated_at
           ) VALUES (?, ?, ?, '执行任务', 'worker', ?, 'isolated_worktree', '[]', 'fake', ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          params.id,
          params.projectId ?? projectId,
          params.title ?? `工单 ${params.id}`,
          params.status,
          params.ownerMemberId,
          params.itemId ?? null,
          params.missionId ?? null,
          params.batchId ?? null,
          JSON.stringify(params.reportJson ?? { summary: `完成 ${params.id}` }),
          params.retainedReason ?? null,
          now,
          now,
        );
      return params.id;
    };

    const createUserAndLogin = async (opts2: {
      username: string;
      displayName: string;
      preset: "viewer" | "collaborator";
      projectIds: string[];
    }) => {
      const uRes = await server.app.inject({
        method: "POST",
        url: "/api/users",
        headers: { cookie: adminCookie },
        payload: {
          username: opts2.username,
          displayName: opts2.displayName,
          password: "user-password-123",
          preset: opts2.preset,
          projectAccess: opts2.projectIds.map((projectId) => ({ projectId })),
          mustChangePassword: false,
        },
      });
      expect(uRes.statusCode).toBe(201);
      const login = await server.app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username: opts2.username, password: "user-password-123" },
      });
      expect(login.statusCode).toBe(200);
      return String(login.headers["set-cookie"] ?? "").split(";")[0]!;
    };

    return {
      server,
      fakeBot,
      adminCookie,
      adminMemberId,
      projectId,
      director,
      createProject,
      addBot,
      insertTicket,
      createUserAndLogin,
    };
  }

  it("1. removes director skip so onTicketResultForBot wakes owning director as well as specialist", async () => {
    const { server, projectId, director, addBot, insertTicket } = await bootServer();
    const specId = await addBot("专员Bot");

    insertTicket({ id: "tkt-p2-dir", status: "merged", ownerMemberId: director.memberId });
    insertTicket({ id: "tkt-p2-spec", status: "merged", ownerMemberId: specId });

    server.ctx.botTurnRunner.onTicketResultForBot("tkt-p2-dir");
    server.ctx.botTurnRunner.onTicketResultForBot("tkt-p2-spec");

    const turns = server.ctx.botTurnRunner.listProjectTurns(projectId, 20);
    expect(turns.some((t) => t.memberId === director.memberId && t.triggerKind === "ticket_result")).toBe(true);
    expect(turns.some((t) => t.memberId === specId && t.triggerKind === "ticket_result")).toBe(true);
  });

  it("2. enforces batch_closure quorum (3 tickets wake once with <=300 char refs), per_ticket, and on_demand cadences", async () => {
    const { server, projectId, director, insertTicket } = await bootServer();
    const missionSvc = new SupervisorMissionService(server.db);
    const hugeReport = "超长报告内容".repeat(400);

    // Default cadence is batch_closure
    expect(missionSvc.getProjectRuntimeConfig(projectId).summaryCadence).toBe("batch_closure");

    insertTicket({
      id: "tkt-batch-1",
      status: "running",
      ownerMemberId: director.memberId,
      batchId: "batch-q3",
      reportJson: { summary: hugeReport },
    });
    insertTicket({
      id: "tkt-batch-2",
      status: "running",
      ownerMemberId: director.memberId,
      batchId: "batch-q3",
      reportJson: { summary: hugeReport },
    });
    insertTicket({
      id: "tkt-batch-3",
      status: "running",
      ownerMemberId: director.memberId,
      batchId: "batch-q3",
      reportJson: { summary: hugeReport },
    });

    server.db.prepare("UPDATE scheduling_tickets SET status = 'merged' WHERE id = 'tkt-batch-1'").run();
    const e1 = missionSvc.evaluateTicketSettledForOwner("tkt-batch-1");
    expect(e1.shouldWake).toBe(false);
    expect(e1.reason).toBe("awaiting_batch_quorum");
    server.ctx.botTurnRunner.onTicketResultForBot("tkt-batch-1");

    server.db.prepare("UPDATE scheduling_tickets SET status = 'merged' WHERE id = 'tkt-batch-2'").run();
    const e2 = missionSvc.evaluateTicketSettledForOwner("tkt-batch-2");
    expect(e2.shouldWake).toBe(false);
    server.ctx.botTurnRunner.onTicketResultForBot("tkt-batch-2");
    expect(server.ctx.botTurnRunner.listProjectTurns(projectId, 20)).toHaveLength(0);

    server.db.prepare("UPDATE scheduling_tickets SET status = 'merged' WHERE id = 'tkt-batch-3'").run();
    const e3 = missionSvc.evaluateTicketSettledForOwner("tkt-batch-3");
    expect(e3.shouldWake).toBe(true);
    expect(e3.mode).toBe("batch_settled");
    expect(e3.ticketIds).toEqual(["tkt-batch-1", "tkt-batch-2", "tkt-batch-3"]);
    for (const line of (e3.summaryMd ?? "").split("\n").filter((l) => l.startsWith("- "))) {
      expect(line.length).toBeLessThanOrEqual(300);
    }
    expect(e3.summaryMd).not.toContain(hugeReport.slice(0, 400));
    expect(e3.summaryMd).toContain("tkt-batch-1");
    expect(e3.summaryMd).toContain("tkt-batch-2");
    expect(e3.summaryMd).toContain("tkt-batch-3");

    server.ctx.botTurnRunner.onTicketResultForBot("tkt-batch-3");
    // Duplicate trigger is idempotent
    server.ctx.botTurnRunner.onTicketResultForBot("tkt-batch-3");

    const batchTurns = server.ctx.botTurnRunner
      .listProjectTurns(projectId, 20)
      .filter((t) => t.triggerKind === "ticket_result");
    expect(batchTurns).toHaveLength(1);
    expect(batchTurns[0]!.triggerTicketId).toBeNull();
    expect(String(batchTurns[0]!.inputSnapshot.manualPrompt ?? "")).toContain("tkt-batch-1");
    expect(String(batchTurns[0]!.inputSnapshot.manualPrompt ?? "")).toContain("tkt-batch-3");

    // per_ticket wakes individually
    missionSvc.upsertProjectRuntimeConfig(projectId, { summaryCadence: "per_ticket" });
    insertTicket({
      id: "tkt-per-1",
      status: "merged",
      ownerMemberId: director.memberId,
      batchId: "batch-per",
    });
    insertTicket({
      id: "tkt-per-2",
      status: "running",
      ownerMemberId: director.memberId,
      batchId: "batch-per",
    });
    const perEval = missionSvc.evaluateTicketSettledForOwner("tkt-per-1");
    expect(perEval.shouldWake).toBe(true);
    expect(perEval.mode).toBe("per_ticket");
    expect(perEval.ticketIds).toEqual(["tkt-per-1"]);

    // on_demand skips normal merged, wakes on failed
    missionSvc.upsertProjectRuntimeConfig(projectId, { summaryCadence: "on_demand" });
    insertTicket({ id: "tkt-od-ok", status: "merged", ownerMemberId: director.memberId });
    insertTicket({ id: "tkt-od-fail", status: "failed", ownerMemberId: director.memberId, retainedReason: "lint failed" });
    expect(missionSvc.evaluateTicketSettledForOwner("tkt-od-ok").shouldWake).toBe(false);
    const odFail = missionSvc.evaluateTicketSettledForOwner("tkt-od-fail");
    expect(odFail.shouldWake).toBe(true);
    expect(odFail.mode).toBe("immediate_attention");
  });

  it("3. immediately wakes owner for failed/blocked/merge_blocked/waiting_human even inside an unsettled batch", async () => {
    const { server, projectId, director, insertTicket } = await bootServer();
    const missionSvc = new SupervisorMissionService(server.db);
    const longReason = "异常堆栈".repeat(150);

    insertTicket({
      id: "tkt-imm-sibling",
      status: "running",
      ownerMemberId: director.memberId,
      batchId: "batch-imm",
    });

    for (const status of ["failed", "blocked", "merge_blocked", "waiting_human"] as const) {
      const tid = `tkt-imm-${status}`;
      insertTicket({
        id: tid,
        status,
        ownerMemberId: director.memberId,
        batchId: "batch-imm",
        retainedReason: longReason,
        reportJson: { summary: longReason },
      });
      const evalRes = missionSvc.evaluateTicketSettledForOwner(tid);
      expect(evalRes.shouldWake).toBe(true);
      expect(evalRes.mode).toBe("immediate_attention");
      expect(evalRes.ticketIds).toEqual([tid]);
      expect(evalRes.summaryMd).toContain(tid);
      expect((evalRes.summaryMd ?? "").length).toBeLessThanOrEqual(300);

      server.ctx.botTurnRunner.onTicketResultForBot(tid);
    }

    const immTurns = server.ctx.botTurnRunner
      .listProjectTurns(projectId, 20)
      .filter((t) => t.triggerKind === "ticket_result");
    expect(immTurns).toHaveLength(4);
  });

  it("4. skips LLM summary on single clean merged ticket in balanced mode, but triggers strong-tier summary for quality_first, multi-ticket, and anomalies", async () => {
    const { server, fakeBot, projectId, director, addBot, insertTicket } = await bootServer();
    const missionSvc = server.ctx.botTurnRunner.getMissionService();
    const otherBot = await addBot("协作Bot");
    const originThread = server.ctx.orgMessageBus.createThread(
      projectId,
      { kind: "channel", title: "主管汇报线程", participants: [director.memberId] },
      { memberId: director.memberId, isSystem: true },
    );

    // Case A: balanced single merged ticket -> zero LLM summary
    const mSimple = missionSvc.createMission({
      projectId,
      originThreadId: originThread.id,
      ownerMemberId: director.memberId,
      title: "单工单零LLM收口",
      tokenEconomyMode: "balanced",
    });
    insertTicket({
      id: "tkt-m-simple",
      status: "merged",
      ownerMemberId: director.memberId,
      missionId: mSimple.id,
      reportJson: { summary: "修复登录校验并单测全绿。" },
    });
    server.ctx.botTurnRunner.onTicketResultForBot("tkt-m-simple");

    const simpleAfter = missionSvc.getMission(projectId, mSimple.id)!;
    expect(simpleAfter.status).toBe("completed");
    expect(simpleAfter.summaryEmittedAt).toBeGreaterThan(0);
    expect(simpleAfter.summaryMessageId).toBeTruthy();
    expect(fakeBot.turns).toHaveLength(0);
    expect(server.ctx.botTurnRunner.listProjectTurns(projectId, 20)).toHaveLength(0);
    const simpleMsg = server.db
      .prepare("SELECT msg_type, body_md FROM org_messages WHERE id = ?")
      .get(simpleAfter.summaryMessageId!) as { msg_type: string; body_md: string } | undefined;
    expect(simpleMsg?.msg_type).toBe("report");
    expect(simpleMsg?.body_md).toContain("tkt-m-simple");

    // Case B: quality_first single merged ticket -> needs LLM summary with flagship tier
    const mQuality = missionSvc.createMission({
      projectId,
      originThreadId: originThread.id,
      ownerMemberId: director.memberId,
      title: "高质量单工单收口",
      tokenEconomyMode: "quality_first",
    });
    insertTicket({
      id: "tkt-m-quality",
      status: "merged",
      ownerMemberId: director.memberId,
      missionId: mQuality.id,
    });
    server.ctx.botTurnRunner.onTicketResultForBot("tkt-m-quality");

    const qTurn = server.ctx.botTurnRunner
      .listProjectTurns(projectId, 20)
      .find((t) => t.idempotencyKey === `mission-summary:${mQuality.id}`);
    expect(qTurn).toBeTruthy();
    expect(qTurn!.modelTier).toBe("flagship");
    expect(missionSvc.getMission(projectId, mQuality.id)!.status).toBe("awaiting_summary");

    await server.ctx.botTurnRunner.executeQueuedTurn(qTurn!.id);
    const qAfter = missionSvc.getMission(projectId, mQuality.id)!;
    expect(qAfter.status).toBe("completed");
    expect(qAfter.summaryEmittedAt).toBeGreaterThan(0);
    expect(qAfter.summaryMessageId).toBeTruthy();

    // Case C: balanced multi-ticket with huge report -> needs LLM summary (standard tier), refs <= 300 chars
    const huge = "详细调试输出".repeat(400);
    const mMulti = missionSvc.createMission({
      projectId,
      originThreadId: originThread.id,
      ownerMemberId: director.memberId,
      title: "多工单风险收口",
      tokenEconomyMode: "balanced",
    });
    insertTicket({
      id: "tkt-m-multi-1",
      status: "merged",
      ownerMemberId: otherBot,
      missionId: mMulti.id,
      reportJson: { summary: huge },
    });
    insertTicket({
      id: "tkt-m-multi-2",
      status: "failed",
      ownerMemberId: otherBot,
      missionId: mMulti.id,
      retainedReason: huge,
      reportJson: { summary: huge },
    });
    const evalMulti = missionSvc.evaluateMissionClosure(mMulti.id);
    expect(evalMulti.ready).toBe(true);
    if (evalMulti.ready) {
      expect(evalMulti.needsLlmSummary).toBe(true);
      expect(evalMulti.desiredTier).toBe("standard");
      expect(evalMulti.digestMd).toContain("tkt-m-multi-1");
      expect(evalMulti.digestMd).toContain("tkt-m-multi-2");
      expect(evalMulti.digestMd).not.toContain(huge.slice(0, 400));
      for (const line of evalMulti.digestMd.split("\n").filter((l) => l.startsWith("- "))) {
        expect(line.length).toBeLessThanOrEqual(300);
      }
    }

    // Case D: cross-member work_item prevents zero-LLM fast path
    const mCross = missionSvc.createMission({
      projectId,
      originThreadId: originThread.id,
      ownerMemberId: director.memberId,
      title: "跨成员协同收口",
      tokenEconomyMode: "balanced",
    });
    insertTicket({
      id: "tkt-m-cross",
      status: "merged",
      ownerMemberId: director.memberId,
      missionId: mCross.id,
    });
    server.ctx.workItemService.createWorkItem(
      projectId,
      {
        title: "跨成员验收项",
        missionId: mCross.id,
        ownerMemberId: director.memberId,
        assigneeMemberId: otherBot,
      },
      { memberId: director.memberId },
    );
    const crossWi = server.ctx.workItemService.listWorkItems(projectId, { missionId: mCross.id })[0]!;
    server.ctx.workItemService.transitionWorkItem(
      projectId,
      crossWi.id,
      { expectedVersion: crossWi.version, toStatus: "done", force: true },
      { memberId: otherBot },
    );
    // app.ts wires WorkItemService.onWorkItemSettled -> onWorkItemSettledForMission automatically,
    // so cross-member closure atomically claims awaiting_summary and schedules a standard-tier LLM summary turn.
    expect(missionSvc.getMission(projectId, mCross.id)!.status).toBe("awaiting_summary");
    const crossTurn = server.ctx.botTurnRunner
      .listProjectTurns(projectId, 20)
      .find((t) => t.idempotencyKey === `mission-summary:${mCross.id}`);
    expect(crossTurn).toBeTruthy();
    expect(crossTurn!.modelTier).toBe("standard");
    const crossEval = missionSvc.evaluateMissionClosure(mCross.id);
    expect(crossEval.ready).toBe(false);
  });

  it("5. enforces atomic idempotency on evaluateMissionClosure via summary_emitted_at and awaiting_summary", async () => {
    const { server, projectId, director, insertTicket } = await bootServer();
    const missionSvc = server.ctx.botTurnRunner.getMissionService();
    const m = missionSvc.createMission({
      projectId,
      ownerMemberId: director.memberId,
      title: "幂等收口测试",
      tokenEconomyMode: "quality_first",
    });
    insertTicket({ id: "tkt-idem-1", status: "merged", ownerMemberId: director.memberId, missionId: m.id });

    const first = missionSvc.evaluateMissionClosure(m.id);
    const second = missionSvc.evaluateMissionClosure(m.id);
    expect(first.ready).toBe(true);
    expect(second.ready).toBe(false);

    missionSvc.markMissionSummaryEmitted(m.id, { summaryMessageId: "omsg-idem-1", finalStatus: "completed" });
    const third = missionSvc.evaluateMissionClosure(m.id);
    expect(third.ready).toBe(false);
    if (!third.ready) {
      expect(third.alreadyEmitted).toBe(true);
    }
  });

  it("6. aggregates mission coord tokens, worker tokens, cached tokens, and total cost while excluding held/canceled turns", async () => {
    const { server, projectId, director, insertTicket } = await bootServer();
    const missionSvc = server.ctx.botTurnRunner.getMissionService();
    const m = missionSvc.createMission({
      projectId,
      ownerMemberId: director.memberId,
      title: "成本归集根任务",
    });

    const now = Date.now();
    const insertTurn = (id: string, status: string, tot: number, cached: number, cost: number) => {
      server.db
        .prepare(
          `INSERT INTO bot_turns (
             id, project_id, member_id, trigger_kind, status, outcome,
             input_tokens, cached_input_tokens, output_tokens, total_tokens,
             estimated_cost_usd, usage_source, model_tier, mission_id, warm_session_reused,
             created_at, updated_at
           ) VALUES (?, ?, ?, 'manual', ?, 'acted', ?, ?, 20, ?, ?, 'provider_actual', 'standard', ?, 1, ?, ?)`,
        )
        .run(id, projectId, director.memberId, status, tot - 20, cached, tot, cost, m.id, now, now);
    };
    insertTurn("bt-ok-1", "completed", 1000, 300, 0.015);
    insertTurn("bt-ok-2", "noop", 200, 50, 0.005);
    insertTurn("bt-held", "held", 9999, 999, 9.99);
    insertTurn("bt-canceled", "canceled", 8888, 888, 8.88);

    // Ticket with orca_worker_jobs row
    insertTicket({ id: "tkt-cost-job", status: "merged", ownerMemberId: director.memberId, missionId: m.id });
    server.db
      .prepare(
        `INSERT INTO orca_worker_jobs (
           id, project_id, task_title, status, input_tokens, cached_tokens, output_tokens, cost_usd,
           owner_member_id, created_at, updated_at
         ) VALUES ('tkt-cost-job', ?, 'Job Usage', 'done', 500, 100, 200, 0.04, ?, ?, ?)`,
      )
      .run(projectId, director.memberId, now, now);

    // Ticket with fallback usage in latest_report_json (no orca_worker_jobs row)
    insertTicket({
      id: "tkt-cost-rep",
      status: "merged",
      ownerMemberId: director.memberId,
      missionId: m.id,
      reportJson: {
        summary: "report usage fallback",
        usage: { inputTokens: 100, cachedInputTokens: 40, outputTokens: 60, totalTokens: 200, costUsd: 0.01 },
      },
    });

    const refreshed = missionSvc.refreshMissionUsageTotals(m.id)!;
    expect(refreshed.totalCoordTokens).toBe(1200);
    expect(refreshed.totalWorkerTokens).toBe(1000); // (500+100+200) + 200
    expect(refreshed.totalCachedTokens).toBe(490); // 300 + 50 + 100 + 40
    expect(refreshed.totalCostUsd).toBeCloseTo(0.07, 6); // 0.015 + 0.005 + 0.04 + 0.01
  });

  it("7. consumes requiresDirectorClosure signal to schedule one close-group director turn and archive the group", async () => {
    const { server, fakeBot, adminMemberId, projectId, director, addBot } = await bootServer({
      deferBackgroundStart: true,
    });
    const botA = await addBot("群成员A");
    const parentThread = server.ctx.orgMessageBus.createThread(
      projectId,
      { kind: "channel", title: "父讨论线程", participants: [director.memberId] },
      { memberId: director.memberId, isSystem: true },
    );

    const created = server.ctx.orgMessageBus.createDynamicGroupThread(
      projectId,
      {
        title: "封顶自动收口群",
        participantMemberIds: [director.memberId, botA],
        maxMessages: 2,
        maxTurnsPerMember: 5,
      },
      { memberId: director.memberId, isBot: true },
    );
    const groupId = created.thread.id;
    for (let i = 1; i <= 2; i++) {
      server.ctx.orgMessageBus.postMessage(
        projectId,
        groupId,
        { msgType: "status", bodyMd: `对齐信息 #${i}` },
        { memberId: adminMemberId, isBot: false },
      );
    }

    // Attempt autonomous specialist turn -> held by dynamic_group_message_cap -> spawns ONE director close-group turn
    const held1 = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: botA,
      triggerKind: "message",
      triggerSenderKind: "bot",
      threadId: groupId,
      idempotencyKey: "cap-trigger-1",
    });
    expect(held1.held).toBe(true);
    expect(held1.turn.heldReason).toBe("dynamic_group_message_cap");

    const held2 = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: botA,
      triggerKind: "message",
      triggerSenderKind: "bot",
      threadId: groupId,
      idempotencyKey: "cap-trigger-2",
    });
    expect(held2.held).toBe(true);

    const closeTurns = server.ctx.botTurnRunner
      .listProjectTurns(projectId, 20)
      .filter((t) => t.idempotencyKey === `close-group:${groupId}`);
    expect(closeTurns).toHaveLength(1);
    const closeTurn = closeTurns[0]!;
    expect(closeTurn.memberId).toBe(director.memberId);
    expect(closeTurn.status).toBe("queued");
    expect(closeTurn.threadId).toBe(groupId);
    expect(closeTurn.modelTier).toBe("standard");
    expect(String(closeTurn.inputSnapshot.manualPrompt ?? "")).toContain("org_conclude_group");

    // Executing director turn with org_conclude_group archives the group
    fakeBot.handler = async (req) => {
      await req.callTool("org_conclude_group", {
        threadId: groupId,
        summaryMd: "已完成动态群拍板并归档。",
        archive: true,
      });
      return {
        outputText: "已收口归档。",
        driverName: fakeBot.driverName,
        totalTokens: 50,
        estimatedCostUsd: 0.002,
      };
    };
    const doneClose = await server.ctx.botTurnRunner.executeQueuedTurn(closeTurn.id);
    expect(doneClose?.status).toBe("completed");
    const groupRow = server.db
      .prepare("SELECT group_status, concluded_at FROM org_threads WHERE id = ?")
      .get(groupId) as { group_status: string; concluded_at: number | null };
    expect(groupRow.group_status).toBe("archived");
    expect(groupRow.concluded_at).toBeGreaterThan(0);
    expect(parentThread.id).toBeTruthy();
  });

  it("8. fires WorkItemService.onWorkItemSettled on done/canceled/blocked without breaking tx on error, and triggers mission closure", async () => {
    const { server, projectId, director, insertTicket } = await bootServer();
    const missionSvc = server.ctx.botTurnRunner.getMissionService();
    const settledEvents: Array<{ workItemId: string; status: string; missionId: string | null }> = [];

    const wiredWiSvc = new WorkItemService(
      server.db,
      server.ctx.memberIdentityService,
      server.ctx.memberTemplateService,
      {
        onWorkItemSettled: (ev) => {
          settledEvents.push({ workItemId: ev.workItemId, status: ev.status, missionId: ev.missionId });
          server.ctx.botTurnRunner.onWorkItemSettledForMission(ev.workItemId);
        },
      },
    );

    const m = missionSvc.createMission({
      projectId,
      ownerMemberId: director.memberId,
      title: "工作项驱动收口",
      tokenEconomyMode: "balanced",
    });
    insertTicket({
      id: "tkt-wi-close",
      status: "merged",
      ownerMemberId: director.memberId,
      missionId: m.id,
    });
    const wi = wiredWiSvc.createWorkItem(
      projectId,
      { title: "收尾工作项", missionId: m.id, ownerMemberId: director.memberId },
      { memberId: director.memberId },
    );

    // Still active -> mission not closed
    expect(missionSvc.evaluateMissionClosure(m.id).ready).toBe(false);

    // Transition to done -> fires callback -> closes mission (zero-LLM single clean ticket + same-owner work item)
    wiredWiSvc.transitionWorkItem(
      projectId,
      wi.id,
      { expectedVersion: wi.version, toStatus: "done", force: true },
      { memberId: director.memberId },
    );
    expect(settledEvents).toHaveLength(1);
    expect(settledEvents[0]).toEqual({ workItemId: wi.id, status: "done", missionId: m.id });
    expect(missionSvc.getMission(projectId, m.id)!.status).toBe("completed");

    // Blocked and canceled also fire, and throwing callback must not fail transition
    const throwingWiSvc = new WorkItemService(
      server.db,
      server.ctx.memberIdentityService,
      server.ctx.memberTemplateService,
      {
        onWorkItemSettled: () => {
          throw new Error("simulated callback failure");
        },
      },
    );
    const wi2 = throwingWiSvc.createWorkItem(
      projectId,
      { title: "阻塞工作项", missionId: m.id, ownerMemberId: director.memberId },
      { memberId: director.memberId },
    );
    const blocked = throwingWiSvc.transitionWorkItem(
      projectId,
      wi2.id,
      { expectedVersion: wi2.version, toStatus: "blocked", blockedReason: "等待依赖" },
      { memberId: director.memberId },
    );
    expect(blocked.status).toBe("blocked");
  });

  it("9. exposes cachedInputTokens, usageSource, modelTier, missionId, warmSessionReused on BotTurn API and keeps schema backward-compatible", async () => {
    const { server, adminCookie, projectId, director, fakeBot } = await bootServer({
      deferBackgroundStart: true,
    });
    const missionSvc = server.ctx.botTurnRunner.getMissionService();
    const m = missionSvc.createMission({
      projectId,
      ownerMemberId: director.memberId,
      title: "遥测字段暴露测试",
    });
    fakeBot.handler = async () => ({
      outputText: "遥测回合完成",
      driverName: fakeBot.driverName,
      providerId: "fake",
      modelId: "fake-eco",
      inputTokens: 120,
      cachedInputTokens: 45,
      outputTokens: 30,
      totalTokens: 150,
      estimatedCostUsd: 0.003,
      usageSource: "provider_actual",
      modelTier: "economy",
      warmSessionReused: true,
    });

    const sched = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: director.memberId,
      triggerKind: "manual",
      missionId: m.id,
      idempotencyKey: "telemetry-expose-1",
    });
    const done = (await server.ctx.botTurnRunner.executeQueuedTurn(sched.turn.id))!;
    expect(done.cachedInputTokens).toBe(45);
    expect(done.usageSource).toBe("provider_actual");
    expect(done.modelTier).toBe("economy");
    expect(done.missionId).toBe(m.id);
    expect(done.warmSessionReused).toBe(true);

    const turnsRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/turns?limit=10`,
      headers: { cookie: adminCookie },
    });
    expect(turnsRes.statusCode).toBe(200);
    const apiTurn = (turnsRes.json().turns as BotTurn[]).find((t) => t.id === done.id)!;
    expect(apiTurn).toMatchObject({
      cachedInputTokens: 45,
      usageSource: "provider_actual",
      modelTier: "economy",
      missionId: m.id,
      warmSessionReused: true,
    });

    // Backward-compatible parse omitting new fields
    const legacy = { ...apiTurn } as Record<string, unknown>;
    delete legacy.cachedInputTokens;
    delete legacy.usageSource;
    delete legacy.modelTier;
    delete legacy.missionId;
    delete legacy.warmSessionReused;
    const parsed = BotTurnSchema.parse(legacy);
    expect(parsed.cachedInputTokens).toBe(0);
    expect(parsed.usageSource).toBe("estimated");
    expect(parsed.modelTier).toBeNull();
    expect(parsed.missionId).toBeNull();
    expect(parsed.warmSessionReused).toBe(false);
  });

  it("10. serves all 5 missions & runtime-config HTTP routes with strict 401/403/404 guards and real cost rollup", async () => {
    const { server, adminCookie, projectId, director, createProject, createUserAndLogin, insertTicket } =
      await bootServer();
    const otherProjectId = await createProject("p2-other", "隔离项目");
    const viewerCookie = await createUserAndLogin({
      username: "p2-viewer",
      displayName: "只读访客",
      preset: "viewer",
      projectIds: [projectId],
    });
    const outsiderCookie = await createUserAndLogin({
      username: "p2-outsider",
      displayName: "外部用户",
      preset: "collaborator",
      projectIds: [otherProjectId],
    });

    // 401 unauthenticated on all 5 routes
    for (const req of [
      { method: "GET" as const, url: `/api/projects/${projectId}/org/missions` },
      { method: "POST" as const, url: `/api/projects/${projectId}/org/missions`, payload: { title: "x" } },
      { method: "GET" as const, url: `/api/projects/${projectId}/org/missions/mis-none` },
      { method: "GET" as const, url: `/api/projects/${projectId}/org/runtime-config` },
      { method: "PATCH" as const, url: `/api/projects/${projectId}/org/runtime-config`, payload: { tokenEconomyMode: "ultra_lean" } },
    ]) {
      const res = await server.app.inject(req);
      expect(res.statusCode, `${req.method} ${req.url}`).toBe(401);
    }

    // 403 invisible project outsider on all 5 routes
    for (const req of [
      { method: "GET" as const, url: `/api/projects/${projectId}/org/missions` },
      { method: "POST" as const, url: `/api/projects/${projectId}/org/missions`, payload: { title: "x" } },
      { method: "GET" as const, url: `/api/projects/${projectId}/org/missions/mis-none` },
      { method: "GET" as const, url: `/api/projects/${projectId}/org/runtime-config` },
      { method: "PATCH" as const, url: `/api/projects/${projectId}/org/runtime-config`, payload: { tokenEconomyMode: "ultra_lean" } },
    ]) {
      const res = await server.app.inject({ ...req, headers: { cookie: outsiderCookie } });
      expect(res.statusCode, `outsider ${req.method} ${req.url}`).toBe(403);
    }

    // Defaults on GET runtime-config
    const defCfg = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/runtime-config`,
      headers: { cookie: adminCookie },
    });
    expect(defCfg.statusCode).toBe(200);
    expect(defCfg.json().runtimeConfig).toMatchObject({
      projectId,
      ...DEFAULT_RUNTIME_POLICY_MODES,
    });

    // PATCH runtime-config persists; viewer gets 403
    const viewerPatch = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/org/runtime-config`,
      headers: { cookie: viewerCookie },
      payload: { tokenEconomyMode: "ultra_lean" },
    });
    expect(viewerPatch.statusCode).toBe(403);

    const adminPatch = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/org/runtime-config`,
      headers: { cookie: adminCookie },
      payload: { tokenEconomyMode: "ultra_lean", summaryCadence: "per_ticket" },
    });
    expect(adminPatch.statusCode).toBe(200);
    expect(adminPatch.json().runtimeConfig).toMatchObject({
      tokenEconomyMode: "ultra_lean",
      summaryCadence: "per_ticket",
      delegationMode: "smart",
      autoGroupMode: "allow_project_auto",
    });

    // Viewer gets 403 on POST mission
    const viewerPost = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/missions`,
      headers: { cookie: viewerCookie },
      payload: { title: "访客越权创建" },
    });
    expect(viewerPost.statusCode).toBe(403);

    // Admin creates mission & retrieves list + detail with live cost rollup
    const createdRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/org/missions`,
      headers: { cookie: adminCookie },
      payload: { title: "API 根任务", originalRequestText: "完成阶段收口验证" },
    });
    expect(createdRes.statusCode).toBe(201);
    const missionId = createdRes.json().mission.id as string;
    expect(createdRes.json().mission.tokenEconomyMode).toBe("ultra_lean");

    insertTicket({
      id: "tkt-api-m",
      status: "merged",
      ownerMemberId: director.memberId,
      missionId,
      reportJson: {
        summary: "API 成本回传测试",
        usage: { totalTokens: 320, cachedInputTokens: 80, costUsd: 0.02 },
      },
    });

    // Viewer CAN read missions, detail, and runtime-config
    const viewerList = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/missions`,
      headers: { cookie: viewerCookie },
    });
    expect(viewerList.statusCode).toBe(200);
    expect((viewerList.json().missions as Array<{ id: string }>).some((m) => m.id === missionId)).toBe(true);

    const detailRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/missions/${missionId}`,
      headers: { cookie: viewerCookie },
    });
    expect(detailRes.statusCode).toBe(200);
    expect(detailRes.json().mission.totalWorkerTokens).toBe(320);
    expect(detailRes.json().mission.totalCachedTokens).toBe(80);
    expect(detailRes.json().mission.totalCostUsd).toBeCloseTo(0.02, 6);
    expect(detailRes.json().tickets).toHaveLength(1);
    expect(detailRes.json().workItems).toEqual([]);
    expect(detailRes.json().dynamicGroups).toEqual([]);

    const viewerCfg = await server.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/org/runtime-config`,
      headers: { cookie: viewerCookie },
    });
    expect(viewerCfg.statusCode).toBe(200);

    // Cross-project mission lookup returns 404
    const crossRes = await server.app.inject({
      method: "GET",
      url: `/api/projects/${otherProjectId}/org/missions/${missionId}`,
      headers: { cookie: adminCookie },
    });
    expect(crossRes.statusCode).toBe(404);
    await waitUntil(() => true);
  });
});
