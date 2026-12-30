import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import type { BotDriver, BotDriverTurnRequest, BotDriverTurnResult } from "../src/org/bot-turn-runner.js";
import { extractAcpUsageMetrics } from "../src/scheduling/acp-client.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  "/Volumes/FData/MacStorage/Temporary/gamestudio";

class QuietBotDriver implements BotDriver {
  readonly driverName = "quiet-bot-item109";

  async executeTurn(_req: BotDriverTurnRequest): Promise<BotDriverTurnResult> {
    return {
      outputText: "收到，已处理。",
      driverName: this.driverName,
      providerId: "fake",
      modelId: "fake-light",
      inputTokens: 10,
      outputTokens: 5,
      totalTokens: 15,
      estimatedCostUsd: 0.0001,
    };
  }
}

describe("Item 109: human-vs-autonomous guardrails, cache discounting, legacy budget keys & stale mission cleanup", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootFixture() {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-item109-"));
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));

    const server = await buildServer(
      loadServerConfig({
        ...process.env,
        STUDIO_DATA_DIR: tmp,
        STUDIO_HOST: "127.0.0.1",
        STUDIO_PORT: "0",
        STUDIO_ADMIN_USERNAME: "admin",
        STUDIO_ADMIN_PASSWORD: "admin-password-123",
        STUDIO_TOKEN_SECRET: "item109-secret-0123456789abcdef012345",
        STUDIO_DISCOVERY_ENABLED: "false",
      }),
      {
        runtimeDriver: new FakeAcpDriver(),
        botDriver: new QuietBotDriver(),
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
    const adminCookie = String(login.headers["set-cookie"] ?? "").split(";")[0]!;
    const adminMemberId = login.json().memberId as string;
    const adminUserId = login.json().user.id as string;

    const pRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie: adminCookie },
      payload: {
        slug: `i109-${Math.random().toString(36).slice(2, 7)}`,
        name: "Item109 Test",
        engineType: "web",
        orgTemplateSlug: "starter-solo",
      },
    });
    expect(pRes.statusCode).toBe(201);
    const projectId = pRes.json().project.id as string;
    const director = server.ctx.memberTemplateService
      .listProjectOrgMembers(projectId)
      .find((m) => m.orgRole === "director")!;
    const homeThread = server.ctx.orgMessageBus.ensureHomeThread(
      projectId,
      director.memberId,
      "项目总管对话",
    );

    return {
      server,
      adminCookie,
      adminMemberId,
      adminUserId,
      projectId,
      director,
      homeThread,
    };
  }

  function insertTurn(
    db: Awaited<ReturnType<typeof bootFixture>>["server"]["db"],
    opts: {
      id: string;
      projectId: string;
      memberId: string;
      status?: string;
      outcome?: string;
      inputTokens?: number;
      cachedInputTokens?: number;
      outputTokens?: number;
      totalTokens?: number;
      costUsd?: number;
      missionId?: string | null;
      threadId?: string | null;
      createdAt?: number;
    },
  ) {
    const ts = opts.createdAt ?? Date.now();
    db.prepare(
      `INSERT INTO bot_turns (
         id, project_id, member_id, trigger_kind, thread_id, mission_id, status, outcome,
         input_tokens, cached_input_tokens, output_tokens, total_tokens,
         estimated_cost_usd, usage_source, created_at, updated_at
       ) VALUES (?, ?, ?, 'message', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'provider_actual', ?, ?)`,
    ).run(
      opts.id,
      opts.projectId,
      opts.memberId,
      opts.threadId ?? null,
      opts.missionId ?? null,
      opts.status ?? "completed",
      opts.outcome ?? "acted",
      opts.inputTokens ?? 0,
      opts.cachedInputTokens ?? 0,
      opts.outputTokens ?? 0,
      opts.totalTokens ?? 0,
      opts.costUsd ?? 0,
      ts,
      ts,
    );
  }

  it("never blocks human-initiated turns on budget exhaustion, emits stepped 100/150/200% soft warnings, and hard-blocks autonomous turns without UUID/JSON leaks", async () => {
    const { server, adminCookie, adminMemberId, adminUserId, projectId, director, homeThread } =
      await bootFixture();

    const now = Date.now();
    server.ctx.dispatcherService.updateSettings({
      orgSettings: {
        guardrails: {
          defaultBotDailyTokens: 1000,
          defaultBotDailyUsd: 0.05,
        },
      },
    });

    // Seed usage at 110% of token limit & 120% of USD limit
    insertTurn(server.db, {
      id: "bt-seed-110",
      projectId,
      memberId: director.memberId,
      inputTokens: 1000,
      outputTokens: 100,
      totalTokens: 1100,
      costUsd: 0.06,
      createdAt: now,
    });

    // 1. Autonomous turn MUST be hard-blocked with friendly guardrail_alert card (zero UUID, zero raw JSON)
    const autoHeld = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: director.memberId,
      triggerKind: "system",
      threadId: homeThread.id,
      idempotencyKey: "auto-budget-1",
    });
    expect(autoHeld.held).toBe(true);
    expect(autoHeld.turn.heldReason).toBe("budget_exceeded");

    const escMessagesAfterAuto = server.db
      .prepare(
        `SELECT body_md, payload_json FROM org_messages
         WHERE project_id = ? AND thread_id = ? AND msg_type = 'escalation'
         ORDER BY created_at DESC`,
      )
      .all(projectId, homeThread.id) as Array<{ body_md: string; payload_json: string }>;
    expect(escMessagesAfterAuto.length).toBeGreaterThanOrEqual(1);
    const autoEsc = escMessagesAfterAuto[0]!;
    expect(autoEsc.body_md).toContain(director.displayName);
    expect(autoEsc.body_md).not.toContain(director.memberId);
    expect(autoEsc.body_md).not.toContain("bot-director-");
    expect(autoEsc.body_md).not.toContain('{"kind":');
    const autoPayload = JSON.parse(autoEsc.payload_json) as Record<string, unknown>;
    expect(autoPayload.cardKind).toBe("guardrail_alert");
    expect(autoPayload.botDisplayName).toBe(director.displayName);
    expect(autoPayload.mode).toBe("blocked");

    // Bot-to-bot message trigger must also be hard-blocked
    const botToBotHeld = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: director.memberId,
      triggerKind: "message",
      triggerSenderKind: "bot",
      threadId: homeThread.id,
      idempotencyKey: "bot-msg-budget-1",
    });
    expect(botToBotHeld.held).toBe(true);
    expect(botToBotHeld.turn.heldReason).toBe("budget_exceeded");

    // 2. Human-initiated message via OrgMessageBus MUST be allowed (NOT blocked!)
    const msgRes = server.ctx.orgMessageBus.postMessage(
      projectId,
      homeThread.id,
      { msgType: "chat", subject: "", bodyMd: "你现在可以使用哪些工具" },
      { userId: adminUserId, memberId: adminMemberId },
    );
    const humanTurn1 = server.db
      .prepare("SELECT status, held_reason FROM bot_turns WHERE trigger_message_id = ? LIMIT 1")
      .get(msgRes.message.id) as { status: string; held_reason: string | null } | undefined;
    expect(humanTurn1?.status).toBe("queued");
    expect(humanTurn1?.held_reason).toBeNull();

    const softEventsAt110 = server.db
      .prepare(
        `SELECT detail_json FROM org_guardrail_events
         WHERE project_id = ? AND guardrail_code = 'budget_exceeded_warning'`,
      )
      .all(projectId) as Array<{ detail_json: string }>;
    expect(softEventsAt110).toHaveLength(1);
    expect(JSON.parse(softEventsAt110[0]!.detail_json).tierPct).toBe(100);

    // 3. Second human turn at 120% (still in 100% tier) -> allowed, NO duplicate warning
    insertTurn(server.db, {
      id: "bt-seed-120",
      projectId,
      memberId: director.memberId,
      inputTokens: 100,
      totalTokens: 100,
      createdAt: now + 1000,
    });
    const humanTurn2 = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: director.memberId,
      triggerKind: "message",
      triggerSenderKind: "human",
      threadId: homeThread.id,
      idempotencyKey: "human-budget-2",
    });
    expect(humanTurn2.held).toBe(false);
    const softEventsAt120 = server.db
      .prepare(
        `SELECT id FROM org_guardrail_events
         WHERE project_id = ? AND guardrail_code = 'budget_exceeded_warning'`,
      )
      .all(projectId);
    expect(softEventsAt120).toHaveLength(1);

    // 4. Crossing 150% emits tier 150 warning
    insertTurn(server.db, {
      id: "bt-seed-160",
      projectId,
      memberId: director.memberId,
      inputTokens: 400,
      totalTokens: 400,
      createdAt: now + 2000,
    });
    const humanTurn3 = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: director.memberId,
      triggerKind: "manual",
      threadId: homeThread.id,
      idempotencyKey: "human-budget-3",
    });
    expect(humanTurn3.held).toBe(false);
    const softEventsAt160 = server.db
      .prepare(
        `SELECT detail_json FROM org_guardrail_events
         WHERE project_id = ? AND guardrail_code = 'budget_exceeded_warning'
         ORDER BY created_at ASC`,
      )
      .all(projectId) as Array<{ detail_json: string }>;
    expect(softEventsAt160).toHaveLength(2);
    expect(JSON.parse(softEventsAt160[1]!.detail_json).tierPct).toBe(150);

    // 5. Crossing 200% emits tier 200 warning
    insertTurn(server.db, {
      id: "bt-seed-210",
      projectId,
      memberId: director.memberId,
      inputTokens: 500,
      totalTokens: 500,
      createdAt: now + 3000,
    });
    const humanTurn4 = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: director.memberId,
      triggerKind: "manual",
      threadId: homeThread.id,
      idempotencyKey: "human-budget-4",
    });
    expect(humanTurn4.held).toBe(false);
    const softEventsAt210 = server.db
      .prepare(
        `SELECT detail_json FROM org_guardrail_events
         WHERE project_id = ? AND guardrail_code = 'budget_exceeded_warning'
         ORDER BY created_at ASC`,
      )
      .all(projectId) as Array<{ detail_json: string }>;
    expect(softEventsAt210).toHaveLength(3);
    expect(JSON.parse(softEventsAt210[2]!.detail_json).tierPct).toBe(200);

    // 6. Explicit bypassBudgetGuardrail via trigger API succeeds without warning
    const triggerRes = await server.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/members/${director.memberId}/turns/trigger`,
      headers: { cookie: adminCookie },
      payload: {
        prompt: "本次继续执行",
        threadId: homeThread.id,
        bypassBudgetGuardrail: true,
      },
    });
    expect(triggerRes.statusCode).toBe(202);
    expect(triggerRes.json().held).toBe(false);

    // 7. Dynamic group closure turn bypasses budget hard-block
    const closureBypass = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: director.memberId,
      triggerKind: "system",
      threadId: homeThread.id,
      bypassDynamicGroupMessageCap: true,
      idempotencyKey: "closure-bypass-1",
    });
    expect(closureBypass.held).toBe(false);

    // 8. Admin pause STILL hard-blocks human-initiated turns
    server.ctx.botTurnRunner.setBotPaused(
      projectId,
      director.memberId,
      true,
      "管理员手动暂停",
    );
    const pausedHuman = server.ctx.botTurnRunner.scheduleBotTurn({
      projectId,
      memberId: director.memberId,
      triggerKind: "message",
      triggerSenderKind: "human",
      threadId: homeThread.id,
      idempotencyKey: "human-paused-1",
    });
    expect(pausedHuman.held).toBe(true);
    expect(pausedHuman.turn.heldReason).toBe("bot_paused");
  });

  it("discounts cached_input_tokens at 0.1x, excludes failed turns, merges multi-event ACP usage, and honors legacy *Limit budget keys", async () => {
    const { server, projectId, director } = await bootFixture();
    const now = Date.now();

    insertTurn(server.db, {
      id: "bt-cache-1",
      projectId,
      memberId: director.memberId,
      status: "completed",
      inputTokens: 100_000,
      cachedInputTokens: 80_000,
      outputTokens: 5_000,
      totalTokens: 105_000,
      createdAt: now,
    });
    insertTurn(server.db, {
      id: "bt-failed-1",
      projectId,
      memberId: director.memberId,
      status: "failed",
      outcome: "failed",
      inputTokens: 500_000,
      outputTokens: 0,
      totalTokens: 500_000,
      createdAt: now,
    });

    const breakdown = server.ctx.orgGuardrailService.getDailyUsageBreakdown(
      projectId,
      director.memberId,
      now,
    ) as {
      tokens: number;
      rawTokens: number;
      effectiveTokens: number;
      cachedInputTokens: number;
    };
    expect(breakdown.rawTokens).toBe(105_000);
    expect(breakdown.cachedInputTokens).toBe(80_000);
    // nonCachedInput (20k) + output (5k) + round(80k * 0.1 = 8k) = 33k
    expect(breakdown.effectiveTokens).toBe(33_000);
    expect(breakdown.tokens).toBe(33_000);

    // Limit 50k allows autonomous turn because effectiveTokens (33k) < 50k
    server.ctx.dispatcherService.updateSettings({
      orgSettings: { guardrails: { defaultBotDailyTokens: 50_000 } },
    });
    const allowedByCacheDiscount = server.ctx.orgGuardrailService.checkPreTurnGuardrails({
      projectId,
      memberId: director.memberId,
      hopCount: 0,
      isDirector: true,
      triggerKind: "system",
      now,
    });
    expect(allowedByCacheDiscount.allowed).toBe(true);

    // ACP multi-event usage merge preserves cached_input_tokens across updates
    const merged = extractAcpUsageMetrics(
      { stopReason: "end_turn" },
      [
        {
          update: {
            sessionUpdate: "usage_update",
            usage: { input_tokens: 10_000, cached_input_tokens: 8_000 },
          },
        },
        {
          update: {
            sessionUpdate: "usage_update",
            usage: { output_tokens: 500, total_tokens: 10_500 },
          },
        },
      ],
    );
    expect(merged).not.toBeNull();
    expect(merged?.inputTokens).toBe(10_000);
    expect(merged?.cachedInputTokens).toBe(8_000);
    expect(merged?.outputTokens).toBe(500);
    expect(merged?.totalTokens).toBe(10_500);

    // Legacy dailyTokensLimit in bot_profiles.budget_json is honored by guardrail & graph
    server.db
      .prepare("UPDATE bot_profiles SET budget_json = ? WHERE member_id = ?")
      .run(JSON.stringify({ dailyTokensLimit: 5_000 }), director.memberId);

    const legacyBlocked = server.ctx.orgGuardrailService.checkPreTurnGuardrails({
      projectId,
      memberId: director.memberId,
      hopCount: 0,
      isDirector: true,
      triggerKind: "system",
      now,
    });
    expect(legacyBlocked.allowed).toBe(false);
    expect(legacyBlocked.heldReason).toBe("budget_exceeded");
    expect(legacyBlocked.detail?.limit).toBe(5_000);

    const graphWithLegacy = server.ctx.orgGraphService.getProjectOrgGraph(projectId);
    const dirNodeLegacy = graphWithLegacy.nodes.find((n) => n.memberId === director.memberId)!;
    expect(dirNodeLegacy.dailyTokensLimit).toBe(5_000);

    // project_members.budget_override_json { dailyTokens: 0 } overrides legacy limit to unlimited
    server.db
      .prepare(
        "UPDATE project_members SET budget_override_json = ? WHERE project_id = ? AND member_id = ?",
      )
      .run(JSON.stringify({ dailyTokens: 0 }), projectId, director.memberId);

    const overrideUnlimited = server.ctx.orgGuardrailService.checkPreTurnGuardrails({
      projectId,
      memberId: director.memberId,
      hopCount: 0,
      isDirector: true,
      triggerKind: "system",
      now,
    });
    expect(overrideUnlimited.allowed).toBe(true);

    const graphWithOverride = server.ctx.orgGraphService.getProjectOrgGraph(projectId);
    const dirNodeOverride = graphWithOverride.nodes.find((n) => n.memberId === director.memberId)!;
    expect(dirNodeOverride.dailyTokensLimit).toBeNull();
  });

  it("reconciles stale unbound open missions from v0.9.1 and supports PATCH /org/missions/:missionId cancel", async () => {
    const { server, adminCookie, projectId, director, homeThread } = await bootFixture();
    const missionService = server.ctx.botTurnRunner.getMissionService();
    const now = Date.now();

    // Stale hollow "你好" mission bound to homeThread
    const stale = missionService.createMission({
      id: "mis-stale-hello",
      projectId,
      ownerMemberId: director.memberId,
      originThreadId: homeThread.id,
      title: "你好",
      originalRequestText: "你好",
      status: "open",
      now: now - 300_000,
    });
    server.db
      .prepare("UPDATE org_threads SET mission_id = ? WHERE id = ?")
      .run(stale.id, homeThread.id);

    // Fresh open mission (within grace window) -> keep
    const fresh = missionService.createMission({
      id: "mis-fresh",
      projectId,
      ownerMemberId: director.memberId,
      title: "刚创建任务",
      status: "open",
      now: now - 5_000,
    });

    // Stale open mission WITH linked work_item -> keep
    const withWorkItem = missionService.createMission({
      id: "mis-with-wi",
      projectId,
      ownerMemberId: director.memberId,
      title: "有关联任务",
      status: "open",
      now: now - 300_000,
    });
    const wi = server.ctx.workItemService.createWorkItem(projectId, {
      title: "Real task",
      doneMeans: "done",
      ownerMemberId: director.memberId,
    });
    server.db
      .prepare("UPDATE work_items SET mission_id = ? WHERE id = ?")
      .run(withWorkItem.id, wi.id);

    // Stale open mission WITH running bot_turn -> keep
    const withRunningTurn = missionService.createMission({
      id: "mis-with-turn",
      projectId,
      ownerMemberId: director.memberId,
      title: "有运行中回合",
      status: "open",
      now: now - 300_000,
    });
    insertTurn(server.db, {
      id: "bt-running-mis",
      projectId,
      memberId: director.memberId,
      missionId: withRunningTurn.id,
      status: "running",
      outcome: "pending",
      createdAt: now - 10_000,
    });

    const reconciled = missionService.reconcileStaleUnboundOpenMissions({
      graceMs: 60_000,
      now,
    });
    expect(reconciled.canceledMissionIds).toEqual([stale.id]);

    expect(missionService.getMission(projectId, stale.id)?.status).toBe("canceled");
    expect(missionService.getMission(projectId, fresh.id)?.status).toBe("open");
    expect(missionService.getMission(projectId, withWorkItem.id)?.status).toBe("open");
    expect(missionService.getMission(projectId, withRunningTurn.id)?.status).toBe("open");

    const threadAfter = server.db
      .prepare("SELECT mission_id FROM org_threads WHERE id = ?")
      .get(homeThread.id) as { mission_id: string | null };
    expect(threadAfter.mission_id).toBeNull();

    // Manual cancel via PATCH /api/projects/:projectId/org/missions/:missionId
    server.db
      .prepare("UPDATE org_threads SET mission_id = ? WHERE id = ?")
      .run(fresh.id, homeThread.id);
    const patchRes = await server.app.inject({
      method: "PATCH",
      url: `/api/projects/${projectId}/org/missions/${fresh.id}`,
      headers: { cookie: adminCookie },
      payload: { status: "canceled" },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().mission.status).toBe("canceled");

    const threadAfterPatch = server.db
      .prepare("SELECT mission_id FROM org_threads WHERE id = ?")
      .get(homeThread.id) as { mission_id: string | null };
    expect(threadAfterPatch.mission_id).toBeNull();
  });
});
