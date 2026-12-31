import { afterEach, describe, expect, it, vi } from "vitest";
import {
  normalizeActivityRoutingConfig,
  normalizeCapabilityPoolsConfig,
  type ModelPoolConfig,
  type ModelPoolDispatchProvider,
} from "@gamestudio/protocol";
import { resolveWorkerRouting } from "../src/services/routing-and-skills-service.js";
import { recordTerminalFailureArtifacts } from "../src/scheduling/orchestrator/worker-runner.js";
import { reconcileChatAndTaskRuntimeState } from "../src/scheduling/state-reconciler.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";
import {
  createCleanupStack,
  setupOrchestratorProjectServer,
} from "./helpers/server-fixture.js";

function makeTestProviders(): ModelPoolDispatchProvider[] {
  return [
    {
      id: "antigravity",
      displayName: "Antigravity ACP",
      available: true,
      capabilities: ["workspace_edit", "mcp_tools", "effort_control"],
      defaultModelId: "custom-fast",
      models: [
        {
          id: "custom-fast",
          name: "Custom Fast",
          defaultEffort: "medium",
          supportedEfforts: [{ value: "medium", name: "Medium" }],
        },
        {
          id: "alt-coder",
          name: "Alt Coder",
          defaultEffort: "medium",
          supportedEfforts: [{ value: "medium", name: "Medium" }],
        },
        {
          id: "unselected-pro",
          name: "Unselected Pro",
          defaultEffort: "high",
          supportedEfforts: [{ value: "high", name: "High" }],
        },
      ],
    },
  ];
}

function makeMatrixPool(entries: ModelPoolConfig["entries"]): ModelPoolConfig {
  return {
    version: 3,
    mode: "matrix",
    entries,
  };
}

describe("Scheme B Server: matrix soft fallback, explicit override preservation, retry guard, dedup, causal metadata & single-source state", () => {
  const { cleanups, runAll } = createCleanupStack();

  afterEach(async () => {
    vi.restoreAllMocks();
    await runAll();
  });

  it("2.1 resolveWorkerRouting performs soft fallback in pool and preserves explicit modelId/modelSource on hard failure", () => {
    const providers = makeTestProviders();
    const pool = makeMatrixPool([
      {
        providerId: "antigravity",
        modelId: "custom-fast",
        cells: { text: "medium", coding: "medium" },
      },
    ]);

    const settings = {
      dispatcherAgent: "antigravity",
      dispatcherModel: "custom-fast",
      dispatcherEffort: "medium",
      workerAgent: "antigravity",
      workerModel: "custom-fast",
      workerEffort: "medium",
      outputLanguage: "zh-CN" as const,
      trustLevel: "auto_commit" as const,
      tierT1Model: "",
      tierT2Model: "",
      tierT3Model: "",
      taskRouting: {} as never,
      modelFallbackPolicy: {
        enabled: true,
        maxHandoffHops: 2,
        strictCapabilityFloor: true,
        allowUpwardTierBorrow: true,
        preferSameModelCrossCli: true,
        dispatchBias: "balanced" as const,
      },
      dispatchSchemaVersion: 3 as const,
      dispatchPreset: "balanced" as const,
      modelCatalogOverrides: {},
      capabilityPools: normalizeCapabilityPoolsConfig({}),
      activityRouting: normalizeActivityRoutingConfig({}, "balanced"),
      modelPool: pool,
      maxConcurrentWorkers: 2,
      maxAutoHealRounds: 1,
      mergeAutoL0: true,
      mergeStrategy: "no_ff" as const,
    };

    const soft = resolveWorkerRouting({
      explicitActivity: "explore_decide",
      explicitDifficulty: "medium",
      taskTitle: "调研分析方案",
      settings,
      providers,
    });
    expect(soft.resolved).toBe(true);
    expect(soft.modelId).toBe("custom-fast");
    expect(soft.degradedFrom?.reasonCode).toBe("matrix_soft_capability_fallback");

    const explicitHardFail = resolveWorkerRouting({
      explicitActivity: "art_gen",
      explicitDifficulty: "medium",
      requiredCapabilities: ["image_generation"],
      explicitProviderId: "antigravity",
      explicitModelId: "custom-fast",
      taskTitle: "生成角色立绘",
      settings,
      providers,
    });
    expect(explicitHardFail.resolved).toBe(false);
    expect(explicitHardFail.modelId).toBe("custom-fast");
    expect(explicitHardFail.modelSource).toBe("explicit");
  });

  it("2.2 manualHandoffTicket sets model_source='explicit' and clears stale dispatch_decision_json", async () => {
    const driver = new FakeAcpDriver();
    const fx = await setupOrchestratorProjectServer({ driver, cleanups });
    const db = fx.server.db;

    const pool = makeMatrixPool([
      {
        providerId: "antigravity",
        modelId: "custom-fast",
        cells: { text: "medium", coding: "medium" },
      },
      {
        providerId: "antigravity",
        modelId: "alt-coder",
        cells: { text: "medium", coding: "medium", reasoning: "medium" },
      },
    ]);
    db.prepare(
      `INSERT INTO studio_settings (id, dispatch_schema_version, model_pool_json, updated_at)
       VALUES ('default', 3, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         dispatch_schema_version = 3,
         model_pool_json = excluded.model_pool_json,
         updated_at = excluded.updated_at`,
    ).run(JSON.stringify(pool), Date.now());

    const ticket = fx.server.schedulingOrchestrator.engine.createDirectTicketForItem({
      projectId: fx.projectId,
      title: "调研 Codex 接入",
      mandate: "分析可行性",
      roleLabel: "调研",
      providerId: "antigravity",
      modelId: "custom-fast",
      activityId: "explore_decide",
      taskDifficulty: "medium",
      modelSource: "model_pool_dispatch",
      dispatchDecision: {
        resolved: false,
        selectionSource: "stopped_no_qualified",
        reasonSummary: "旧的失败决策",
        effectiveRequirement: {
          difficulty: "medium",
          minTier: "medium",
          requiredCapabilities: ["reasoning"],
          requiredCliCapabilities: [],
        },
        fallbackPreview: [],
        skippedCandidates: [],
      },
    });
    const ticketId = ticket.ticketId;
    db.prepare(
      "UPDATE scheduling_tickets SET status = 'failed', error_category = 'model_capability_mismatch', requires_user_action = 1 WHERE id = ?",
    ).run(ticketId);

    vi.spyOn(fx.server.schedulingOrchestrator, "assertSelectedModelOrThrow").mockImplementation(() => {});

    const handoffRes = await fx.server.schedulingOrchestrator.manualHandoffTicket(fx.projectId, ticketId, {
      mode: "manual",
      providerId: "antigravity",
      modelId: "alt-coder",
      note: "手动切换到可用模型",
    });

    expect(handoffRes.ticket.modelId).toBe("alt-coder");
    expect(handoffRes.ticket.modelSource).toBe("explicit");
    const row = db
      .prepare(
        "SELECT model_source, dispatch_decision_json, error_category, requires_user_action FROM scheduling_tickets WHERE id = ?",
      )
      .get(ticketId) as {
      model_source: string;
      dispatch_decision_json: string | null;
      error_category: string | null;
      requires_user_action: number;
    };
    expect(row.model_source).toBe("explicit");
    expect(row.dispatch_decision_json).toBeNull();
    expect(row.error_category).toBeNull();
    expect(row.requires_user_action).toBe(0);
  });

  it("2.3 org_model_pool returns only selected pool entries and never leaks unselected catalog models", async () => {
    const driver = new FakeAcpDriver();
    const fx = await setupOrchestratorProjectServer({ driver, cleanups });
    const db = fx.server.db;

    const pool = makeMatrixPool([
      {
        providerId: "antigravity",
        modelId: "custom-fast",
        cells: { text: "medium", coding: "medium" },
      },
    ]);
    db.prepare(
      `INSERT INTO studio_settings (id, dispatch_schema_version, model_pool_json, updated_at)
       VALUES ('default', 3, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         dispatch_schema_version = 3,
         model_pool_json = excluded.model_pool_json,
         updated_at = excluded.updated_at`,
    ).run(JSON.stringify(pool), Date.now());

    const director = fx.server.ctx.memberProfileService.getProjectDirectorMember(fx.projectId)!;
    const out = (await fx.server.ctx.botTurnRunner.getGsorgToolExecutor().execute(
      {
        projectId: fx.projectId,
        memberId: director.memberId,
        botTurnId: "bturn-test-pool",
        readScopeTier: "R0",
        callIndex: 1,
        triggerThreadId: "t-test",
        hopCount: 0,
      },
      "org_model_pool",
      {},
    )) as { entries: Array<{ providerId: string; modelId: string }> };

    expect(out.entries.length).toBe(1);
    expect(out.entries[0]?.modelId).toBe("custom-fast");
    expect(out.entries.some((e) => e.modelId === "unselected-pro")).toBe(false);
  });

  it("2.4 org_retry_ticket blocks blind retry of deterministic model_capability_mismatch when settings are unchanged", async () => {
    const driver = new FakeAcpDriver();
    const fx = await setupOrchestratorProjectServer({ driver, cleanups });
    const db = fx.server.db;

    const now = Date.now();
    db.prepare("UPDATE studio_settings SET updated_at = ? WHERE id = 'default'").run(now - 10_000);

    const ticket = fx.server.schedulingOrchestrator.engine.createDirectTicketForItem({
      projectId: fx.projectId,
      title: "调研失败工单",
      mandate: "测试确定性失败拦截",
      roleLabel: "调研",
      providerId: "antigravity",
      modelId: "custom-fast",
    });
    db.prepare(
      "UPDATE scheduling_tickets SET status = 'failed', error_category = 'model_capability_mismatch', updated_at = ? WHERE id = ?",
    ).run(now, ticket.ticketId);

    const director = fx.server.ctx.memberProfileService.getProjectDirectorMember(fx.projectId)!;
    await expect(
      fx.server.ctx.botTurnRunner.getGsorgToolExecutor().execute(
        {
          projectId: fx.projectId,
          memberId: director.memberId,
          botTurnId: "bturn-test-retry",
          readScopeTier: "R0",
          callIndex: 1,
          triggerThreadId: "t-test",
          hopCount: 0,
        },
        "org_retry_ticket",
        { ticketId: ticket.ticketId, reason: "blind retry" },
      ),
    ).rejects.toThrow(/org_model_pool|模型|配置未变更/);
  });

  it("2.5 deduplicates terminal failure dispatch_messages, drops fake retain copy without worktree, and suppresses error backfill covered by progress_capsule", async () => {
    const driver = new FakeAcpDriver();
    const fx = await setupOrchestratorProjectServer({ driver, cleanups });
    const db = fx.server.db;

    const director = fx.server.ctx.memberProfileService.getProjectDirectorMember(fx.projectId)!;
    const homeThread = fx.server.ctx.orgMessageBus.ensureHomeThread(
      fx.projectId,
      director.memberId,
      "项目总管对话",
    );

    const mission = fx.server.ctx.botTurnRunner.getMissionService().createMission({
      projectId: fx.projectId,
      originThreadId: homeThread.id,
      originMessageId: "omsg-origin-1",
      ownerMemberId: director.memberId,
      title: "测试重复失败抑制",
      originalRequestText: "测试",
    });

    const ticket = fx.server.schedulingOrchestrator.engine.createDirectTicketForItem({
      projectId: fx.projectId,
      title: "调研 Codex 接入",
      mandate: "测试",
      roleLabel: "调研",
      providerId: "antigravity",
      modelId: "custom-fast",
      missionId: mission.id,
      ownerMemberId: director.memberId,
    });
    db.prepare("UPDATE scheduling_tickets SET status = 'failed', worktree_path = NULL WHERE id = ?").run(
      ticket.ticketId,
    );

    const loaded = fx.server.schedulingOrchestrator.engine.getTicket(ticket.ticketId)!;
    const host = fx.server.schedulingOrchestrator as unknown as Parameters<typeof recordTerminalFailureArtifacts>[0];
    recordTerminalFailureArtifacts(
      host,
      fx.projectId,
      ticket.ticketId,
      loaded,
      "failed",
      "当前矩阵未找到满足 [image_generation] · medium 的可用模型，已停止调度。",
      "model_capability_mismatch",
    );
    recordTerminalFailureArtifacts(
      host,
      fx.projectId,
      ticket.ticketId,
      loaded,
      "failed",
      "当前矩阵未找到满足 [image_generation] · medium 的可用模型，已停止调度。",
      "model_capability_mismatch",
    );

    const errRows = db
      .prepare(
        "SELECT id, content_md FROM dispatch_messages WHERE project_id = ? AND kind = 'error'",
      )
      .all(fx.projectId) as Array<{ id: string; content_md: string }>;
    expect(errRows.length).toBe(1);
    expect(errRows[0]?.content_md).not.toContain("保留现场");

    fx.server.schedulingOrchestrator.syncProjectThreadState(fx.projectId);
    fx.server.ctx.orgMessageBus.backfillLegacyDispatchMessagesToHomeThread(fx.projectId);
    const homeErrMsgs = db
      .prepare(
        "SELECT body_md FROM org_messages WHERE thread_id = ? AND body_md LIKE '%失败：%'",
      )
      .all(homeThread.id) as Array<{ body_md: string }>;
    expect(homeErrMsgs.length).toBe(0);
  });

  it("2.6 syncs mission to blocked when all tickets fail (keeping WorkItem in_progress per Wave B), reconciles stale missions, and DirectorDigest counts honestly", async () => {
    const driver = new FakeAcpDriver();
    const fx = await setupOrchestratorProjectServer({ driver, cleanups });
    const db = fx.server.db;

    const director = fx.server.ctx.memberProfileService.getProjectDirectorMember(fx.projectId)!;
    const homeThread = fx.server.ctx.orgMessageBus.ensureHomeThread(
      fx.projectId,
      director.memberId,
      "项目总管对话",
    );

    const wi = fx.server.ctx.workItemService.createWorkItem(
      fx.projectId,
      {
        title: "调研 Codex 接入",
        descriptionMd: "",
        itemType: "task",
        ownerMemberId: director.memberId,
      },
      { memberId: director.memberId },
      { initialStatus: "in_progress" },
    );

    const mission = fx.server.ctx.botTurnRunner.getMissionService().createMission({
      projectId: fx.projectId,
      originThreadId: homeThread.id,
      originMessageId: "omsg-origin-2",
      ownerMemberId: director.memberId,
      title: "调研本地 Codex",
      originalRequestText: "调研",
    });
    db.prepare("UPDATE supervisor_missions SET status = 'in_progress' WHERE id = ?").run(
      mission.id,
    );

    const t1 = fx.server.schedulingOrchestrator.engine.createDirectTicketForItem({
      projectId: fx.projectId,
      title: "调研工单 1",
      mandate: "分析",
      roleLabel: "调研",
      itemId: wi.id,
      missionId: mission.id,
      ownerMemberId: director.memberId,
    });
    const t2 = fx.server.schedulingOrchestrator.engine.createDirectTicketForItem({
      projectId: fx.projectId,
      title: "调研工单 2",
      mandate: "复核",
      roleLabel: "调研",
      itemId: wi.id,
      missionId: mission.id,
      ownerMemberId: director.memberId,
    });
    db.prepare(
      "UPDATE scheduling_tickets SET status = 'failed', worktree_path = NULL WHERE id IN (?, ?)",
    ).run(t1.ticketId, t2.ticketId);

    const report = reconcileChatAndTaskRuntimeState({ db });
    expect(report.repairedMissionIds).toContain(mission.id);

    const mRow = db
      .prepare("SELECT status FROM supervisor_missions WHERE id = ?")
      .get(mission.id) as { status: string };
    expect(mRow.status).toBe("blocked");

    // Wave B preserved: WorkItem stays in_progress
    const wiRow = db
      .prepare("SELECT status FROM work_items WHERE id = ?")
      .get(wi.id) as { status: string };
    expect(wiRow.status).toBe("in_progress");

    // Digest joins scheduling_tickets and refuses to fake inProgressCount = 1
    const digest = fx.server.ctx.directorDigestService.generateProjectDigest(fx.projectId);
    expect(digest.inProgressCount).toBe(0);
    expect(digest.risksAndBlocked.some((r) => r.itemId === wi.id)).toBe(true);

    // Thread digest avoids fake "保留现场工作区" when worktree_path is null
    const threadRow = db
      .prepare("SELECT latest_digest FROM project_dispatch_threads WHERE project_id = ?")
      .get(fx.projectId) as { latest_digest: string } | undefined;
    if (threadRow?.latest_digest) {
      expect(threadRow.latest_digest).not.toContain("已保留现场工作区");
    }
  });
});
