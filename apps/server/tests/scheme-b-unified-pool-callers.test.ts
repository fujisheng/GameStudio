import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MODEL_FALLBACK_POLICY,
  normalizeActivityRoutingConfig,
  normalizeCapabilityPoolsConfig,
  type ModelPoolConfig,
  type ModelPoolDispatchProvider,
} from "@gamestudio/protocol";
import * as botTurnRunnerMod from "../src/org/bot-turn-runner.js";
import { resolveBotTurnModelTarget, resolveFailoverForTarget } from "../src/scheduling/orchestrator/routing-and-collab.js";
import {
  selectConsultPeer,
  selectDelegateTarget,
  selectHeterogeneousReviewer,
} from "../src/scheduling/cross-cli-collaboration.js";
import { resolveIntegratorTarget } from "../src/scheduling/merge-escalation-router.js";
import { QuotaCooldownRegistry } from "../src/scheduling/model-failover.js";
import { resolveWorkerRouting } from "../src/services/routing-and-skills-service.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";
import {
  createCleanupStack,
  setupOrchestratorProjectServer,
} from "./helpers/server-fixture.js";

function makeProviders(): ModelPoolDispatchProvider[] {
  return [
    {
      id: "antigravity",
      displayName: "Antigravity ACP",
      available: true,
      capabilities: ["workspace_edit", "mcp_tools", "acp_image_input"],
      defaultModelId: "z-top-priority",
      models: [
        { id: "a-second-priority", name: "A Second Priority" },
        { id: "z-top-priority", name: "Z Top Priority" },
      ],
    },
    {
      id: "opencode2",
      displayName: "OpenCode ACP",
      available: true,
      capabilities: ["workspace_edit", "mcp_tools"],
      defaultModelId: "deepseek-coder",
      models: [
        { id: "deepseek-coder", name: "DeepSeek Coder" },
        { id: "unselected-secret", name: "Unselected Secret" },
      ],
    },
  ];
}

describe("Scheme B Server: unified model pool callers with zero soft-quality hard stops", () => {
  const { cleanups, runAll } = createCleanupStack();

  afterEach(async () => {
    vi.restoreAllMocks();
    await runAll();
  });

  it("removes legacy alphabetical BotTurnRunner selector bypass", () => {
    expect(
      (botTurnRunnerMod as Record<string, unknown>).selectTieredModelFromStudioSettings,
    ).toBeUndefined();
  });

  it("routes resolveBotTurnModelTarget strictly by pool rowIndex regardless of alphabetical modelId", async () => {
    const driver = new FakeAcpDriver();
    const fx = await setupOrchestratorProjectServer({ driver, cleanups });
    const db = fx.server.db;

    const pool = {
      dispatchStrategy: "priority_order",
      entries: [
        {
          providerId: "antigravity",
          modelId: "z-top-priority",
          roleTier: "primary",
          cells: { text: "medium", coding: "medium" },
        },
        {
          providerId: "antigravity",
          modelId: "a-second-priority",
          roleTier: "primary",
          cells: { text: "medium", coding: "medium" },
        },
      ],
    };
    db.prepare(
      `INSERT INTO studio_settings (id, dispatch_schema_version, model_pool_json, updated_at)
       VALUES ('default', 3, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         dispatch_schema_version = 3,
         model_pool_json = excluded.model_pool_json,
         updated_at = excluded.updated_at`,
    ).run(JSON.stringify(pool), Date.now());

    vi.spyOn(fx.server.schedulingOrchestrator, "resolveCapabilityDispatch").mockImplementation(
      async ({ request }) => {
        const res = resolveWorkerRouting({
          explicitActivity: request.activity ?? "dispatch_coordinate",
          explicitDifficulty: request.difficulty ?? "medium",
          taskTitle: "主管回复",
          settings: fx.server.schedulingOrchestrator.readSettingsSnapshot(),
          providers: makeProviders(),
        });
        return res.dispatchDecision!;
      },
    );

    const target = await resolveBotTurnModelTarget(fx.server.schedulingOrchestrator as never, {
      preferredProviderId: null,
      preferredModelId: null,
      preferredEffort: null,
    });
    expect(target.ok).toBe(true);
    if (target.ok) {
      expect(target.modelId).toBe("z-top-priority");
    }
  });

  it("never hard-blocks failover, consult, blind review, ui_visual delegate without images, or integrator merge_resolve when reasoning cell is absent", async () => {
    const providers = makeProviders();
    const pool = {
      dispatchStrategy: "smart_tier",
      entries: [
        {
          providerId: "antigravity",
          modelId: "z-top-priority",
          roleTier: "primary",
          cells: { text: "medium", coding: "medium" },
        },
        {
          providerId: "opencode2",
          modelId: "deepseek-coder",
          roleTier: "primary",
          capabilities: { vision: false },
          cells: { text: "medium", coding: "medium" },
        },
      ],
    } as unknown as ModelPoolConfig;

    const driver = new FakeAcpDriver();
    const fx = await setupOrchestratorProjectServer({ driver, cleanups });
    const cooldowns = new QuotaCooldownRegistry(fx.server.db);
    const common = {
      dispatchSchemaVersion: 3 as const,
      modelPool: pool,
      policy: DEFAULT_MODEL_FALLBACK_POLICY,
      taskRouting: {} as never,
      providers,
      cooldowns,
      capabilityPools: normalizeCapabilityPoolsConfig({}),
      activityRouting: normalizeActivityRoutingConfig({}, "balanced"),
      catalogOverrides: {},
    };

    const consult = selectConsultPeer({
      ...common,
      authorProviderId: "antigravity",
      authorModelId: "z-top-priority",
      question: "架构权衡",
      targetActivity: "explore_decide",
    });
    expect(consult?.modelId).toBe("deepseek-coder");
    expect(consult?.decision?.degradedFrom).toBeFalsy();

    const reviewer = selectHeterogeneousReviewer({
      ...common,
      authorProviderId: "antigravity",
      authorModelId: "z-top-priority",
      difficulty: "high",
      visualReview: false,
    });
    expect(reviewer?.modelId).toBe("deepseek-coder");
    expect(reviewer?.decision?.degradedFrom).toBeFalsy();

    const uiDelegateNoImages = selectDelegateTarget({
      ...common,
      modelPool: {
        dispatchStrategy: "smart_tier",
        entries: [
          {
            providerId: "opencode2",
            modelId: "deepseek-coder",
            roleTier: "primary",
            capabilities: { vision: false },
            cells: { text: "medium", coding: "medium" },
          },
          {
            providerId: "antigravity",
            modelId: "z-top-priority",
            roleTier: "primary",
            capabilities: { vision: true },
            cells: { text: "medium", coding: "medium", vision: "medium" },
          },
        ],
      } as unknown as ModelPoolConfig,
      currentProviderId: "antigravity",
      currentModelId: "z-top-priority",
      targetActivity: "ui_visual",
      hasImages: false,
    });
    expect(uiDelegateNoImages?.modelId).toBe("deepseek-coder");
    expect(uiDelegateNoImages?.decision?.degradedFrom).toBeFalsy();

    const settings = {
      dispatcherAgent: "antigravity",
      dispatcherModel: "z-top-priority",
      workerAgent: "antigravity",
      workerModel: "z-top-priority",
      outputLanguage: "zh-CN" as const,
      trustLevel: "key_decisions" as const,
      tierT1Model: "",
      tierT2Model: "",
      tierT3Model: "",
      taskRouting: {} as never,
      modelFallbackPolicy: DEFAULT_MODEL_FALLBACK_POLICY,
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

    const integrator = resolveIntegratorTarget({
      ticket: { title: "合并冲突", mandate: "解决冲突" } as never,
      settings: settings as never,
      providers,
      cooldowns,
      escalated: false,
    });
    expect(integrator.modelId).toBe("z-top-priority");
    expect(integrator.dispatchDecision?.degradedFrom).toBeFalsy();

    vi.spyOn(fx.server.schedulingOrchestrator, "resolveCapabilityDispatch").mockImplementation(
      async ({ request }) => {
        const res = resolveWorkerRouting({
          explicitActivity: request.activity ?? "explore_decide",
          explicitDifficulty: request.difficulty ?? "high",
          taskTitle: "failover",
          settings: settings as never,
          providers,
          cooldowns,
        });
        return res.dispatchDecision!;
      },
    );
    const fo = await resolveFailoverForTarget(fx.server.schedulingOrchestrator as never, {
      currentProviderId: "antigravity",
      currentModelId: "z-top-priority",
      taskType: "design",
      ticketModelTier: "t3",
      settings: settings as never,
      visitedPools: new Set(["antigravity::default"]),
    });
    expect(fo.switched).toBe(true);
    expect(fo.dispatchDecision?.degradedFrom).toBeFalsy();
  });

  it("matches POST /api/studio/dispatch/simulate with live resolveWorkerRouting and exposes roleTier/supportedCapabilities in org_model_pool", async () => {
    const driver = new FakeAcpDriver();
    const fx = await setupOrchestratorProjectServer({ driver, cleanups });
    const db = fx.server.db;

    const pool = {
      dispatchStrategy: "smart_tier",
      entries: [
        {
          providerId: "antigravity",
          modelId: "z-top-priority",
          roleTier: "primary",
          capabilities: { vision: true },
          cells: { text: "medium", coding: "medium", vision: "medium" },
        },
        {
          providerId: "opencode2",
          modelId: "deepseek-coder",
          roleTier: "light",
          capabilities: { vision: false },
          cells: { text: "low", coding: "low" },
        },
      ],
    };
    db.prepare(
      `INSERT INTO studio_settings (id, dispatch_schema_version, model_pool_json, updated_at)
       VALUES ('default', 3, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         dispatch_schema_version = 3,
         model_pool_json = excluded.model_pool_json,
         updated_at = excluded.updated_at`,
    ).run(JSON.stringify(pool), Date.now());

    const director = fx.server.ctx.memberProfileService.getProjectDirectorMember(fx.projectId)!;
    const toolOut = (await fx.server.ctx.botTurnRunner.getGsorgToolExecutor().execute(
      {
        projectId: fx.projectId,
        memberId: director.memberId,
        botTurnId: "bturn-scheme-b-pool",
        readScopeTier: "R0",
        callIndex: 1,
        triggerThreadId: "t-scheme-b",
        hopCount: 0,
      },
      "org_model_pool",
      {},
    )) as {
      dispatchStrategy?: string;
      entries: Array<{
        priority?: number;
        modelId: string;
        roleTier?: string;
        supportedCapabilities?: {
          vision: string;
          imageGeneration: string;
          videoGeneration: string;
          generalAgent: boolean;
        };
      }>;
    };

    expect(toolOut.dispatchStrategy).toBe("smart_tier");
    expect(toolOut.entries[0]?.priority).toBe(1);
    expect(toolOut.entries[0]?.roleTier).toBe("primary");
    expect(toolOut.entries[0]?.supportedCapabilities?.vision).toBeTruthy();
    expect(toolOut.entries[1]?.priority).toBe(2);
    expect(toolOut.entries[1]?.roleTier).toBe("light");
    expect(toolOut.entries.some((e) => e.modelId === "unselected-secret")).toBe(false);

    // Confirm simulateDispatch and live resolveWorkerRouting pick the exact same model
    const mockProviders = makeProviders();
    (fx.server.schedulingOrchestrator.driver as unknown as {
      listProviders: (force?: boolean) => Promise<ModelPoolDispatchProvider[]>;
      getCachedProviders: () => ModelPoolDispatchProvider[];
    }).listProviders = async () => mockProviders;
    (fx.server.schedulingOrchestrator.driver as unknown as {
      getCachedProviders: () => ModelPoolDispatchProvider[];
    }).getCachedProviders = () => mockProviders;
    const simDecision = await fx.server.ctx.dispatcherService.simulateDispatch(
      {
        activity: "explore_decide",
        difficulty: "high",
        phase: "initial",
      },
      {
        modelPoolOverride: pool as unknown as ModelPoolConfig,
      },
    );
    const liveSnap = fx.server.schedulingOrchestrator.readSettingsSnapshot();
    const liveRouting = resolveWorkerRouting({
      explicitActivity: "explore_decide",
      explicitDifficulty: "high",
      taskTitle: "一致性验证",
      settings: liveSnap,
      providers: mockProviders,
    });
    expect(simDecision.resolved).toBe(true);
    expect(simDecision.selected?.providerId).toBe(
      liveRouting.dispatchDecision?.selected?.providerId,
    );
    expect(simDecision.selected?.modelId).toBe(
      liveRouting.dispatchDecision?.selected?.modelId,
    );
  });
});
