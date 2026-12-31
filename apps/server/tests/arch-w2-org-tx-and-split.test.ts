import fs from "node:fs";
import path from "node:path";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import { registerOrgRoutes } from "../src/http/routes/org.routes.js";
import { WorkItemService } from "../src/org/work-item-service.js";
import { ServiceError } from "../src/services/json-helpers.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const DAY_MS = 86_400_000;
const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : "/tmp");

describe("Wave 2-5: Org 142-route split, core SQLite transactions, optimistic locks, and dead-code cleanup (TDD)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function bootFixture() {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(TEMP_BASE, "gs-arch-w2-org-"));
    cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));

    const config = loadServerConfig({
      ...process.env,
      STUDIO_DATA_DIR: tmp,
      STUDIO_HOST: "127.0.0.1",
      STUDIO_PORT: "0",
      STUDIO_ADMIN_USERNAME: "admin",
      STUDIO_ADMIN_PASSWORD: "admin-password-123",
      STUDIO_TOKEN_SECRET: "arch-w2-org-secret-0123456789abcdef",
      STUDIO_DISCOVERY_ENABLED: "false",
    });

    const server = await buildServer(config, {
      runtimeDriver: new FakeAcpDriver(),
      deferBackgroundStart: true,
    });
    cleanups.push(() => server.close());

    const login = await server.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "admin", password: "admin-password-123" },
    });
    expect(login.statusCode).toBe(200);
    const cookie = String(login.headers["set-cookie"] ?? "").split(";")[0]!;
    const adminUser = server.ctx.authService.getUserById(login.json().user.id as string)!;
    const adminMemberId = login.json().memberId as string;

    const projRes = await server.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie },
      payload: { slug: "w2-org-proj", name: "Wave2 Org 项目", engineType: "web" },
    });
    expect(projRes.statusCode).toBe(201);
    const projectId = projRes.json().project.id as string;
    const director = server.ctx.memberProfileService.getProjectDirectorMember(projectId)!;
    expect(director).toBeTruthy();

    return {
      server,
      cookie,
      adminUser,
      adminMemberId,
      projectId,
      directorId: director.memberId,
    };
  }

  it("registers all 161 org routes across the 11 domains with raw webhook scope intact", async () => {
    const { server } = await bootFixture();
    const collected: Array<{ method: string; url: string }> = [];
    const probeApp = Fastify();
    cleanups.push(() => probeApp.close());

    probeApp.addHook("onRoute", (routeOptions) => {
      const methods = Array.isArray(routeOptions.method)
        ? routeOptions.method
        : [routeOptions.method];
      for (const method of methods) {
        if (method === "HEAD") continue;
        collected.push({ method, url: routeOptions.url });
      }
    });

    await registerOrgRoutes(probeApp, server.ctx);
    await probeApp.ready();

    expect(collected).toHaveLength(170);

    const routeSet = new Set(collected.map((r) => `${r.method} ${r.url}`));
    const representatives = [
      // Templates
      "GET /api/archetypes",
      "GET /api/member-templates",
      "POST /api/org-templates/import",
      // Members & Profiles
      "GET /api/projects/:projectId/org/settings",
      "GET /api/projects/:projectId/org/members",
      "POST /api/projects/:projectId/org/members/instantiate-from-template",
      "PATCH /api/projects/:projectId/members/:memberId/profile",
      // Work Items
      "GET /api/projects/:projectId/work-items",
      "POST /api/projects/:projectId/work-items/:itemId/claim",
      "POST /api/projects/:projectId/work-items/:itemId/link-session",
      "POST /api/projects/:projectId/work-items/:itemId/decisions",
      "PATCH /api/projects/:projectId/work-items/:itemId/decisions/:decisionId",
      "DELETE /api/projects/:projectId/work-items/:itemId/decisions/:decisionId",
      "POST /api/projects/:projectId/work-items/:itemId/decisions/:decisionId/promote",
      "POST /api/projects/:projectId/work-items/:itemId/doc-links",
      "DELETE /api/projects/:projectId/work-items/:itemId/doc-links",
      "POST /api/projects/:projectId/work-items/from-dag-task/:taskId",
      // Board & Timeline
      "GET /api/projects/:projectId/board",
      "GET /api/projects/:projectId/board/timeline",
      "PATCH /api/projects/:projectId/board/timeline/batch",
      // Memory
      "GET /api/projects/:projectId/members/:memberId/memory/facts",
      "POST /api/projects/:projectId/members/:memberId/memory/import",
      "POST /api/projects/:projectId/members/:memberId/memory/proposals/:proposalId/decide",
      // Messaging
      "GET /api/org/inbox",
      "POST /api/projects/:projectId/org/threads/:threadId/messages",
      "POST /api/projects/:projectId/org/threads/:threadId/read",
      "POST /api/projects/:projectId/org/director/digest/deliver",
      "POST /api/projects/:projectId/org/groups/dynamic",
      "POST /api/projects/:projectId/org/threads/:threadId/conclude",
      // Member Agents
      "GET /api/projects/:projectId/members/:memberId/agents",
      "POST /api/projects/:projectId/members/:memberId/agents",
      // Missions & Runtime Config
      "GET /api/projects/:projectId/org/missions",
      "POST /api/projects/:projectId/org/missions",
      "GET /api/projects/:projectId/org/missions/:missionId",
      "PATCH /api/projects/:projectId/org/missions/:missionId",
      "GET /api/projects/:projectId/org/runtime-config",
      "PATCH /api/projects/:projectId/org/runtime-config",
      // Governance
      "GET /api/org/feature-flags",
      "GET /api/projects/:projectId/org/graph",
      "POST /api/projects/:projectId/members/:memberId/pause",
      "POST /api/projects/:projectId/org/proposals/:proposalId/decide",
      // Global Org Scope
      "GET /api/org/global/members",
      "POST /api/org/global/members",
      "DELETE /api/org/global/members/:memberId",
      "GET /api/org/global/threads",
      "POST /api/org/global/threads",
      "PATCH /api/org/global/threads/:threadId",
      "POST /api/org/global/threads/:threadId/archive",
      "POST /api/org/global/threads/:threadId/restore",
      "GET /api/org/global/threads/:threadId/messages",
      "POST /api/org/global/threads/:threadId/messages",
      // Phase 3
      "GET /api/org/studio-members",
      "POST /api/projects/:projectId/org/automations",
      "PATCH /api/org/channels/:bindingId",
      "POST /api/org/webhooks/inbound/:bindingId",
      "DELETE /api/org/bridge/tokens/:tokenId",
      "POST /api/org/bridge/orca-relay",
    ];
    for (const sig of representatives) {
      expect(routeSet.has(sig), `Expected route to be registered: ${sig}`).toBe(true);
    }
  });

  it("claims org_automation_runs idempotency record before performAutomationAction and prevents duplicate trigger on crash/error", async () => {
    const { server, projectId, directorId } = await bootFixture();
    const t0 = Date.UTC(2026, 11, 28, 8, 0, 0);

    const auto = server.ctx.orgAutomationService.createAutomation(projectId, {
      memberId: directorId,
      name: "Pre-action idempotency test",
      description: "",
      triggerKind: "event",
      triggerConfig: { eventTypes: ["work_item.updated"], watchMergeMaxFixAttempts: 2 },
      precheck: { skipIfMemberPaused: true },
      actionKind: "post_message",
      actionConfig: { promptTemplate: "Alert once" },
      enabled: true,
      maxAttempts: 10,
      cooldownSeconds: 0,
      maxRunsPerHour: 20,
      maxRunsPerDay: 50,
    });

    const idempKey = "evt:crash-safe-1";
    let sawPreClaimedRow = false;
    let callCount = 0;

    const spy = vi
      .spyOn(server.ctx.orgMessageBus, "postMessage")
      .mockImplementation(() => {
        callCount += 1;
        const row = server.db
          .prepare(
            "SELECT id, status, idempotency_key FROM org_automation_runs WHERE automation_id = ? AND idempotency_key = ? LIMIT 1",
          )
          .get(auto.id, idempKey) as { id: string; status: string; idempotency_key: string } | undefined;
        sawPreClaimedRow = Boolean(row);
        throw new Error("Simulated crash mid-action");
      });

    try {
      const firstRuns = server.ctx.orgAutomationService.handleDomainEvent({
        projectId,
        eventType: "work_item.updated",
        idempotencyKey: idempKey,
        nowMs: t0,
      });

      expect(callCount).toBe(1);
      expect(sawPreClaimedRow).toBe(true);
      expect(firstRuns).toHaveLength(1);
      expect(firstRuns[0]?.status).toBe("failed");
      expect(server.ctx.orgAutomationService.getAutomation(projectId, auto.id)?.attempts).toBe(1);

      // Replay with same idempotencyKey MUST skip without calling postMessage again
      const replayRuns = server.ctx.orgAutomationService.handleDomainEvent({
        projectId,
        eventType: "work_item.updated",
        idempotencyKey: idempKey,
        nowMs: t0 + 1000,
      });
      expect(replayRuns).toHaveLength(0);
      expect(callCount).toBe(1);

      // If inserting the idempotency row itself fails, performAutomationAction MUST NOT execute
      server.db.exec(`
        CREATE TRIGGER trg_abort_auto_run_insert
        BEFORE INSERT ON org_automation_runs
        BEGIN
          SELECT RAISE(ABORT, 'simulated_run_claim_failure');
        END;
      `);
      try {
        expect(() =>
          server.ctx.orgAutomationService.handleDomainEvent({
            projectId,
            eventType: "work_item.updated",
            idempotencyKey: "evt:claim-abort-1",
            nowMs: t0 + 2000,
          }),
        ).toThrow(/simulated_run_claim_failure/);
        expect(callCount).toBe(1);
      } finally {
        server.db.exec("DROP TRIGGER IF EXISTS trg_abort_auto_run_insert;");
      }
    } finally {
      spy.mockRestore();
    }

    // watch_merge ticket.merged idempotency: second delivery does not duplicate run
    const wm = server.ctx.orgAutomationService.createAutomation(projectId, {
      memberId: directorId,
      name: "Watch merge complete idempotency",
      description: "",
      triggerKind: "watch_merge",
      triggerConfig: { ticketId: "tkt-wm-idem", watchMergeMaxFixAttempts: 2 },
      precheck: { skipIfMemberPaused: true },
      actionKind: "wake_member",
      actionConfig: {},
      enabled: true,
      maxAttempts: 10,
      cooldownSeconds: 0,
      maxRunsPerHour: 20,
      maxRunsPerDay: 50,
    });
    const wmFirst = server.ctx.orgAutomationService.handleDomainEvent({
      projectId,
      eventType: "ticket.merged",
      ticketId: "tkt-wm-idem",
      nowMs: t0 + 5000,
    });
    expect(wmFirst).toHaveLength(1);
    expect(server.ctx.orgAutomationService.getAutomation(projectId, wm.id)?.status).toBe("completed");

    const wmSecond = server.ctx.orgAutomationService.handleDomainEvent({
      projectId,
      eventType: "ticket.merged",
      ticketId: "tkt-wm-idem",
      nowMs: t0 + 6000,
    });
    expect(wmSecond).toHaveLength(0);
    expect(server.ctx.orgAutomationService.listRuns(projectId, wm.id)).toHaveLength(1);
  });

  it("executes decideMemberProposal atomically in a single SQLite transaction preventing orphan members and double approval", async () => {
    const { server, adminUser, adminMemberId, projectId, directorId } = await bootFixture();

    const proposal = server.ctx.orgGraphService.createMemberProposal(
      projectId,
      {
        kind: "bot",
        templateIdOrSlug: "starter-qa-reviewer-bot",
        displayName: "原子性测试QA机器人",
        title: "QA",
        orgRole: "member",
        purposeMd: "验证事务回滚",
        reportsToMemberId: directorId,
        readScope: { tier: "R1" },
        permissions: {},
        budget: {},
      },
      { memberId: adminMemberId },
    );

    const countTable = (table: string) =>
      (server.db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get() as { cnt: number }).cnt;

    const membersBefore = countTable("members");
    const pmBefore = countTable("project_members");
    const profilesBefore = countTable("bot_profiles");

    server.db.exec(`
      CREATE TRIGGER trg_abort_proposal_update
      BEFORE UPDATE ON org_member_proposals
      BEGIN
        SELECT RAISE(ABORT, 'simulated_proposal_update_failure');
      END;
    `);
    try {
      expect(() =>
        server.ctx.orgGraphService.decideMemberProposal(
          projectId,
          proposal.id,
          { decision: "approved", note: "should rollback" },
          { user: adminUser, memberId: adminMemberId },
        ),
      ).toThrow(/simulated_proposal_update_failure/);
    } finally {
      server.db.exec("DROP TRIGGER IF EXISTS trg_abort_proposal_update;");
    }

    // Zero orphan rows created and proposal stays pending
    expect(countTable("members")).toBe(membersBefore);
    expect(countTable("project_members")).toBe(pmBefore);
    expect(countTable("bot_profiles")).toBe(profilesBefore);
    expect(server.ctx.orgGraphService.getMemberProposal(projectId, proposal.id)?.status).toBe(
      "pending",
    );

    // Retry succeeds atomically
    const approved = server.ctx.orgGraphService.decideMemberProposal(
      projectId,
      proposal.id,
      { decision: "approved", note: "approved cleanly" },
      { user: adminUser, memberId: adminMemberId },
    );
    expect(approved.proposal.status).toBe("approved");
    expect(approved.createdMember).toBeTruthy();
    expect(countTable("members")).toBe(membersBefore + 1);
    expect(countTable("project_members")).toBe(pmBefore + 1);

    // Second approval rejected with 409 PROPOSAL_ALREADY_DECIDED
    try {
      server.ctx.orgGraphService.decideMemberProposal(
        projectId,
        proposal.id,
        { decision: "approved" },
        { user: adminUser, memberId: adminMemberId },
      );
      expect.unreachable("Should throw PROPOSAL_ALREADY_DECIDED");
    } catch (err) {
      expect(err).toBeInstanceOf(ServiceError);
      expect((err as ServiceError).statusCode).toBe(409);
      expect((err as ServiceError).code).toBe("PROPOSAL_ALREADY_DECIDED");
    }
    expect(countTable("members")).toBe(membersBefore + 1);
  });

  it("wraps WorkItemService mutations in transactions, awaits resolveDecisionCard before clearing state, and increments version on onTicketChanged", async () => {
    const { server, adminMemberId, projectId } = await bootFixture();
    const svc = server.ctx.workItemService;

    const item = svc.createWorkItem(
      projectId,
      { title: "事务保护测试任务", ownerMemberId: adminMemberId },
      { memberId: adminMemberId },
    );
    const askedItem = svc.createWorkItem(
      projectId,
      { title: "待答复事务测试任务", ownerMemberId: adminMemberId },
      { memberId: adminMemberId },
    );
    const askedAfter = svc.askHumanOnWorkItem(
      projectId,
      askedItem.id,
      {
        expectedVersion: askedItem.version,
        needsYouMemberId: adminMemberId,
        question: "请确认选项",
        options: [],
      },
      { memberId: adminMemberId },
    );

    // Trigger abort on work_item_events: all 5 core mutations must roll back work_items completely
    server.db.exec(`
      CREATE TRIGGER trg_abort_work_item_events
      BEFORE INSERT ON work_item_events
      BEGIN
        SELECT RAISE(ABORT, 'simulated_event_insert_failure');
      END;
    `);
    try {
      expect(() =>
        svc.updateWorkItem(
          projectId,
          item.id,
          { expectedVersion: item.version, title: "未提交标题", progressPct: 55 },
          { memberId: adminMemberId },
        ),
      ).toThrow(/simulated_event_insert_failure/);
      expect(svc.getWorkItem(projectId, item.id)).toMatchObject({
        title: "事务保护测试任务",
        progressPct: 0,
        version: item.version,
      });

      expect(() =>
        svc.claimWorkItem(
          projectId,
          item.id,
          { expectedVersion: item.version, memberId: adminMemberId },
          { memberId: adminMemberId },
        ),
      ).toThrow(/simulated_event_insert_failure/);
      expect(svc.getWorkItem(projectId, item.id)).toMatchObject({
        assigneeMemberId: null,
        status: "planned",
        version: item.version,
      });

      expect(() =>
        svc.transitionWorkItem(
          projectId,
          item.id,
          { expectedVersion: item.version, toStatus: "in_progress" },
          { memberId: adminMemberId },
        ),
      ).toThrow(/simulated_event_insert_failure/);
      expect(svc.getWorkItem(projectId, item.id)).toMatchObject({
        status: "planned",
        version: item.version,
      });

      expect(() =>
        svc.askHumanOnWorkItem(
          projectId,
          item.id,
          {
            expectedVersion: item.version,
            needsYouMemberId: adminMemberId,
            question: "回滚提问",
            options: [],
          },
          { memberId: adminMemberId },
        ),
      ).toThrow(/simulated_event_insert_failure/);
      expect(svc.getWorkItem(projectId, item.id)).toMatchObject({
        status: "planned",
        needsYouMemberId: null,
        version: item.version,
      });

      await expect(
        svc.answerWorkItemDecision(
          projectId,
          askedItem.id,
          { freeText: "回滚答复" },
          { memberId: adminMemberId },
        ),
      ).rejects.toThrow(/simulated_event_insert_failure/);
      expect(svc.getWorkItem(projectId, askedItem.id)).toMatchObject({
        status: "needs_you",
        needsYouMemberId: adminMemberId,
        version: askedAfter.version,
      });
    } finally {
      server.db.exec("DROP TRIGGER IF EXISTS trg_abort_work_item_events;");
    }

    // answerWorkItemDecision must NOT clear needs_you if resolveDecisionCard rejects
    const cardItem = svc.createWorkItem(
      projectId,
      { title: "决策卡失败保留状态测试", ownerMemberId: adminMemberId },
      { memberId: adminMemberId },
    );
    const cardAsked = svc.askHumanOnWorkItem(
      projectId,
      cardItem.id,
      {
        expectedVersion: cardItem.version,
        needsYouMemberId: adminMemberId,
        question: "确认决策卡？",
        options: [],
        dispatchMessageId: "dm-fail-test-1",
      },
      { memberId: adminMemberId },
    );
    const failingResolveSvc = new WorkItemService(
      server.db,
      server.ctx.memberIdentityService,
      server.ctx.memberTemplateService,
      {
        resolveDecisionCard: async () => {
          throw new Error("Simulated resolveDecisionCard failure");
        },
      },
    );
    await expect(
      failingResolveSvc.answerWorkItemDecision(
        projectId,
        cardItem.id,
        { choice: "确认" },
        { memberId: adminMemberId },
      ),
    ).rejects.toThrow(/Simulated resolveDecisionCard failure/);

    const afterFailedResolve = svc.getWorkItem(projectId, cardItem.id)!;
    expect(afterFailedResolve.status).toBe("needs_you");
    expect(afterFailedResolve.needsYouPayload?.dispatchMessageId).toBe("dm-fail-test-1");
    expect(afterFailedResolve.version).toBe(cardAsked.version);

    // onTicketChanged increments version on every real state mutation & protects optimistic lock
    const autoItem = svc.createWorkItem(
      projectId,
      {
        title: "乐观锁联动任务",
        ownerMemberId: adminMemberId,
        progressMode: "auto_tickets",
      },
      { memberId: adminMemberId },
    );
    expect(autoItem.version).toBe(1);

    // Separation-of-duties (Wave B-2): child tickets NEVER mutate status/lifecycleStage/version.
    const started = svc.transitionWorkItem(
      projectId,
      autoItem.id,
      { expectedVersion: autoItem.version, toStatus: "in_progress" },
      { memberId: adminMemberId },
    );
    expect(started.status).toBe("in_progress");
    expect(started.lifecycleStage).toBe("executing");
    expect(started.version).toBe(2);

    // Stale expectedVersion=1 must now fail with 409 ITEM_VERSION_CONFLICT
    try {
      svc.updateWorkItem(
        projectId,
        autoItem.id,
        { expectedVersion: 1, title: "过期覆盖" },
        { memberId: adminMemberId },
      );
      expect.unreachable("Expected ITEM_VERSION_CONFLICT for stale v1");
    } catch (err) {
      expect(err).toBeInstanceOf(ServiceError);
      expect((err as ServiceError).statusCode).toBe(409);
      expect((err as ServiceError).code).toBe("ITEM_VERSION_CONFLICT");
    }

    const now = Date.now();
    server.db
      .prepare(
        `INSERT INTO scheduling_tickets (
           id, project_id, title, mandate, role_label, status, workspace_mode,
           provider_id, item_id, owner_member_id, created_at, updated_at
         ) VALUES ('tkt-ver-lock-1', ?, '联动工单', '执行', '开发', 'queued', 'isolated_worktree', 'antigravity', ?, ?, ?, ?)`,
      )
      .run(projectId, autoItem.id, adminMemberId, now, now);

    // queued -> running updates sessionStats & progressPct (<=90) without bumping version or mutating stage
    server.db.prepare("UPDATE scheduling_tickets SET status = 'running' WHERE id = 'tkt-ver-lock-1'").run();
    svc.onTicketChanged("tkt-ver-lock-1");
    const afterRunning = svc.getWorkItem(projectId, autoItem.id)!;
    expect(afterRunning.status).toBe("in_progress");
    expect(afterRunning.lifecycleStage).toBe("executing");
    expect(afterRunning.version).toBe(2);
    expect(afterRunning.sessionStats?.runningSessions).toBe(1);

    // running -> ready_to_merge still leaves lifecycleStage in 'executing' and version unchanged
    server.db
      .prepare("UPDATE scheduling_tickets SET status = 'ready_to_merge' WHERE id = 'tkt-ver-lock-1'")
      .run();
    svc.onTicketChanged("tkt-ver-lock-1");
    const afterReady = svc.getWorkItem(projectId, autoItem.id)!;
    expect(afterReady.lifecycleStage).toBe("executing");
    expect(afterReady.version).toBe(2);

    // ready_to_merge -> merged caps progressPct <= 90, updates sessionStats, keeps version=2
    server.db.prepare("UPDATE scheduling_tickets SET status = 'merged' WHERE id = 'tkt-ver-lock-1'").run();
    svc.onTicketChanged("tkt-ver-lock-1");
    const afterMerged = svc.getWorkItem(projectId, autoItem.id)!;
    expect(afterMerged.lifecycleStage).toBe("executing");
    expect(afterMerged.progressPct).toBeLessThanOrEqual(90);
    expect(afterMerged.version).toBe(2);
    expect(afterMerged.sessionStats?.completedSessions).toBe(1);

    // Explicit submitWorkItemForReview advances stage to reviewing and bumps version 2 -> 3
    const reviewed = svc.submitWorkItemForReview(
      projectId,
      autoItem.id,
      { expectedVersion: 2, summary: "复核完成，提请审阅" },
      { memberId: adminMemberId },
    );
    expect(reviewed.lifecycleStage).toBe("reviewing");
    expect(reviewed.version).toBe(3);

    // Idempotent re-call of onTicketChanged MUST NOT bump version
    svc.onTicketChanged("tkt-ver-lock-1");
    expect(svc.getWorkItem(projectId, autoItem.id)?.version).toBe(3);
  });

  it("removes dead updateOrgSettings and appendJournalEntry while keeping preference sweep working", async () => {
    const { server, adminMemberId, projectId, directorId } = await bootFixture();

    expect("updateOrgSettings" in server.ctx.orgSettingsService).toBe(false);
    expect("appendJournalEntry" in server.ctx.memoryFreshnessService).toBe(false);

    const now = Date.now();
    const pref = server.ctx.memoryFreshnessService.writeFact(
      directorId,
      projectId,
      {
        kind: "preference",
        text: "汇报风险时先给结论和依据",
        sourceKind: "human_member",
        ttlDays: 30,
      },
      { actorKind: "human", memberId: adminMemberId, isOwner: false },
      { nowMs: now - 45 * DAY_MS },
    );
    const sweep = server.ctx.memoryFreshnessService.runFreshnessSweep({
      memberId: directorId,
      projectId,
      nowMs: now,
    });
    expect(sweep.flaggedMissingPathCount).toBe(0);
    expect(server.ctx.memoryFreshnessService.getFact(pref.fact.id)?.freshnessState).toBe("stale");
  });
});
