import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  ActivityRoutingConfigSchema,
  CapabilityPoolsConfigSchema,
  CapabilityTagIdSchema,
  DispatchActivityIdSchema,
  DispatchPresetSchema,
  DispatchRequestPhaseSchema,
  DispatchStrategySchema,
  GetSubscriptionUsageQuerySchema,
  ModelCapabilityIdSchema,
  ModelCatalogOverrideSchema,
  ModelFallbackPolicySchema,
  ModelPoolConfigSchema,
  OutputLanguageSchema,
  ProjectEngineTypeSchema,
  ProviderCapabilityIdSchema,
  TaskDifficultySchema,
  TaskTypeRoutingConfigSchema,
  UpdateSubscriptionQuotaConfigSchema,
} from "@gamestudio/protocol";
import { invalidatePreflightCache } from "../../../scheduling/preflight-checker.js";
import {
  assertUserPermission,
  requirePermission,
  requireUserSession,
  validateInput,
  type AppContext,
} from "../../middleware.js";

const UpdateStudioSettingsSchema = z.object({
  dispatcherAgent: z.string().trim().min(1).optional(),
  dispatcherModel: z.string().optional(),
  dispatcherEffort: z.string().trim().max(40).optional(),
  workerAgent: z.string().trim().min(1).optional(),
  workerModel: z.string().optional(),
  workerEffort: z.string().trim().max(40).optional(),
  outputLanguage: OutputLanguageSchema.optional(),
  trustLevel: z
    .enum(["confirm_every_step", "key_decisions", "full_auto"])
    .optional(),
  maxAutoHealRounds: z.number().int().min(0).max(10).optional(),
  fastPathEnabled: z.boolean().optional(),
  tierT1Model: z.string().max(200).optional(),
  tierT2Model: z.string().max(200).optional(),
  tierT3Model: z.string().max(200).optional(),
  dailyBudgetUsd: z.number().min(0).max(10_000).optional(),
  workerStallTimeoutSec: z.number().int().min(60).max(86_400).optional(),
  evolutionMode: z.enum(["off", "approval_required", "auto_project"]).optional(),
  maxConcurrentWorkers: z.number().int().min(1).max(16).optional(),
  mergeAutoL0: z.boolean().optional(),
  mergeStrategy: z.enum(["no_ff", "squash"]).optional(),
  taskRouting: TaskTypeRoutingConfigSchema.optional(),
  modelFallbackPolicy: ModelFallbackPolicySchema.partial().optional(),
  dispatchSchemaVersion: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  dispatchPreset: DispatchPresetSchema.optional(),
  modelCatalogOverrides: z.record(z.string(), ModelCatalogOverrideSchema).optional(),
  capabilityPools: CapabilityPoolsConfigSchema.optional(),
  activityRouting: ActivityRoutingConfigSchema.optional(),
  modelPool: ModelPoolConfigSchema.optional(),
  orgSettings: z
    .object({
      featureFlags: z
        .object({
          org_member_templates_v1: z.boolean().optional(),
          org_work_items_board_v1: z.boolean().optional(),
          org_gantt_view_v1: z.boolean().optional(),
          org_memory_freshness_v1: z.boolean().optional(),
          org_multi_bot_v1: z.boolean().optional(),
          org_cross_project_v1: z.boolean().optional(),
        })
        .optional(),
      defaultNewProjectOrgTemplateSlug: z.string().trim().min(1).max(80).optional(),
      autoCreateItemForL1Tickets: z.boolean().optional(),
      maxOrgDepth: z.number().int().min(1).max(4).optional(),
      maxBots: z.number().int().min(1).max(32).optional(),
      directorDailyDigestEnabled: z.boolean().optional(),
      directorDailyDigestHour: z.number().int().min(0).max(23).optional(),
      memorySweepIntervalHours: z.number().int().min(1).max(168).optional(),
      memoryCompactionIntervalDays: z.number().int().min(1).max(90).optional(),
      exportMemoryMirrorToWorkspace: z.boolean().optional(),
      guardrails: z
        .object({
          maxHopCount: z.number().int().min(1).max(20).optional(),
          maxConsecutiveBotMessagesInThread: z.number().int().min(1).max(50).optional(),
          maxTurnsPerBotPerHour: z.number().int().min(1).max(500).optional(),
          maxTurnsPerBotPerDay: z.number().int().min(1).max(5000).optional(),
          defaultBotDailyTokens: z.number().int().min(0).max(50_000_000).optional(),
          defaultBotDailyUsd: z.number().min(0).max(10_000).optional(),
          projectDailyBudgetUsd: z.number().min(0).max(100_000).optional(),
          maxConsecutiveEmptyTurns: z.number().int().min(1).max(10).optional(),
          ticketFailureCircuitBreakerThreshold: z.number().int().min(1).max(10).optional(),
          suppressBotAckOnlyMessages: z.boolean().optional(),
          botPoolProjectConcurrency: z.number().int().min(1).max(8).optional(),
          botPoolStudioConcurrency: z.number().int().min(1).max(16).optional(),
          defaultAllowR2CodeSummary: z.boolean().optional(),
        })
        .optional(),
    })
    .optional(),
});

const PatchModelCatalogBodySchema = z.object({
  overrides: z
    .record(z.string().trim().min(1).max(320), ModelCatalogOverrideSchema.nullable())
    .optional(),
  replaceAll: z.boolean().optional(),
});

const SimulateDispatchBodySchema = z.object({
  activity: DispatchActivityIdSchema.optional(),
  difficulty: TaskDifficultySchema.optional(),
  requiredCapabilities: z.array(ModelCapabilityIdSchema).max(16).optional(),
  requiredTags: z.array(CapabilityTagIdSchema).max(16).optional(),
  preferredCapabilities: z.array(ModelCapabilityIdSchema).max(16).optional(),
  preferredTags: z.array(CapabilityTagIdSchema).max(16).optional(),
  requiredCliCapabilities: z.array(ProviderCapabilityIdSchema).max(8).optional(),
  needsWorkspaceEdit: z.boolean().optional(),
  hasImages: z.boolean().optional(),
  estimatedContextTokens: z.number().int().nonnegative().optional(),
  phase: DispatchRequestPhaseSchema.optional().default("initial"),
  currentTarget: z
    .object({
      providerId: z.string().trim().min(1).max(120),
      modelId: z.string().nullable(),
      effort: z.string().nullable().optional(),
    })
    .optional(),
  explicitOverride: z
    .object({
      providerId: z.string().trim().min(1).max(120),
      modelId: z.string().trim().max(200).optional(),
      effort: z.string().trim().max(40).optional(),
    })
    .nullable()
    .optional(),
  modelPoolOverride: ModelPoolConfigSchema.optional(),
  heterogeneousFrom: z
    .object({
      providerId: z.string().trim().min(1).max(120),
      modelId: z.string().nullable(),
    })
    .optional(),
  simulateCooledPools: z.array(z.string().trim().min(1).max(200)).max(32).optional(),
  visitedPools: z.array(z.string().trim().min(1).max(200)).max(32).optional(),
  dailyBudgetExceeded: z.boolean().optional(),
  allowTextFallbackForImages: z.boolean().optional(),
  allowUpwardTierBorrow: z.boolean().optional(),
  allowFreeTier: z.boolean().optional(),
  strategyOverride: DispatchStrategySchema.optional(),
});

const CreateCraftProjectSchema = z.object({
  name: z.string().trim().max(80).optional(),
  idea: z.string().trim().min(1).max(4000),
  engineType: ProjectEngineTypeSchema.optional(),
  genre: z
    .enum(["tower_defense", "roguelike", "card", "puzzle", "adventure", "custom"])
    .optional(),
  artStyle: z.string().trim().max(60).optional(),
  localPath: z.string().trim().optional(),
  parentDir: z.string().trim().min(1).optional(),
  orgTemplateSlug: z.string().trim().min(1).max(80).nullable().optional(),
  autoStart: z.boolean().optional(),
});

/** 注册运行时探测、模型目录、配额、全局设置与一句创意建项目路由 */
export function registerRuntimeSettingsRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): void {
  const userGuard = requireUserSession(ctx);

  app.get("/api/runtime/status", { preHandler: userGuard }, async (req) => {
    const query = (req.query ?? {}) as {
      refresh?: string;
      includeUnselected?: string;
      scope?: string;
    };
    const forceRefresh = query.refresh === "1" || query.refresh === "true";
    if (forceRefresh) invalidatePreflightCache();
    const includeUnselected =
      query.includeUnselected === "1" || query.includeUnselected === "true";
    if (includeUnselected) {
      assertUserPermission(ctx, req.authUser!, "governance_manage");
    }
    const scope = query.scope === "selected" ? "selected" : undefined;
    const status = await ctx.dispatcherService.getRuntimeStatus(forceRefresh, {
      includeUnselected,
      scope,
    });
    return { status };
  });

  app.get("/api/runtime/providers", { preHandler: userGuard }, async (req) => {
    const query = (req.query ?? {}) as {
      refresh?: string;
      includeUnselected?: string;
      scope?: string;
    };
    const forceRefresh = query.refresh === "1" || query.refresh === "true";
    if (forceRefresh) invalidatePreflightCache();
    const includeUnselected =
      query.includeUnselected === "1" || query.includeUnselected === "true";
    if (includeUnselected) {
      assertUserPermission(ctx, req.authUser!, "governance_manage");
    }
    const scope = query.scope === "selected" ? "selected" : undefined;
    return ctx.dispatcherService.listRuntimeProviders(forceRefresh, {
      includeUnselected,
      scope,
    });
  });

  app.get("/api/system/fonts", { preHandler: userGuard }, async (req) => {
    const query = (req.query ?? {}) as { refresh?: string };
    const forceRefresh = query.refresh === "1" || query.refresh === "true";
    return ctx.systemFontsService.listSystemFonts(forceRefresh);
  });

  app.get("/api/runtime/model-catalog", { preHandler: userGuard }, async (req) => {
    const query = (req.query ?? {}) as {
      refresh?: string;
      includeUnselected?: string;
      scope?: string;
    };
    const forceRefresh = query.refresh === "1" || query.refresh === "true";
    if (forceRefresh) invalidatePreflightCache();
    const includeUnselected =
      query.includeUnselected === "1" || query.includeUnselected === "true";
    if (includeUnselected) {
      assertUserPermission(ctx, req.authUser!, "governance_manage");
    }
    const scope = query.scope === "selected" ? "selected" : undefined;
    return ctx.dispatcherService.getModelCatalog(forceRefresh, {
      includeUnselected,
      scope,
    });
  });

  app.patch(
    "/api/runtime/model-catalog",
    { preHandler: requirePermission(ctx, "governance_manage") },
    async (req) => {
      const body = validateInput(PatchModelCatalogBodySchema, req.body ?? {});
      return ctx.dispatcherService.updateModelCatalogOverrides(body);
    },
  );

  app.post(
    "/api/studio/dispatch/simulate",
    { preHandler: userGuard },
    async (req) => {
      const body = validateInput(SimulateDispatchBodySchema, req.body ?? {});
      const reqCliCaps = [
        ...(body.requiredCliCapabilities ?? []),
        ...(body.needsWorkspaceEdit ? (["workspace_edit"] as const) : []),
      ];
      const decision = await ctx.dispatcherService.simulateDispatch(
        {
          ...(body.activity ? { activity: body.activity } : {}),
          ...(body.difficulty ? { difficulty: body.difficulty } : {}),
          ...(body.requiredCapabilities
            ? { requiredCapabilities: body.requiredCapabilities }
            : {}),
          ...(body.requiredTags ? { requiredTags: body.requiredTags } : {}),
          ...(body.preferredCapabilities
            ? { preferredCapabilities: body.preferredCapabilities }
            : {}),
          ...(body.preferredTags ? { preferredTags: body.preferredTags } : {}),
          ...(reqCliCaps.length > 0
            ? { requiredCliCapabilities: Array.from(new Set(reqCliCaps)) }
            : {}),
          phase: body.phase,
          ...(body.currentTarget ? { currentTarget: body.currentTarget } : {}),
          ...(body.visitedPools ? { visitedPools: body.visitedPools } : {}),
          ...(body.allowTextFallbackForImages !== undefined
            ? { allowTextFallbackForImages: body.allowTextFallbackForImages }
            : {}),
          ...(body.allowUpwardTierBorrow !== undefined
            ? { allowUpwardTierBorrow: body.allowUpwardTierBorrow }
            : {}),
          ...(body.allowFreeTier !== undefined
            ? { allowFreeTier: body.allowFreeTier }
            : {}),
          ...(body.strategyOverride !== undefined
            ? { strategyOverride: body.strategyOverride }
            : {}),
          contextHints: {
            ...(body.hasImages !== undefined ? { hasImages: body.hasImages } : {}),
            ...(body.estimatedContextTokens !== undefined
              ? { estimatedContextTokens: body.estimatedContextTokens }
              : {}),
            ...(body.heterogeneousFrom
              ? { heterogeneousFrom: body.heterogeneousFrom }
              : {}),
            ...(body.explicitOverride !== undefined
              ? { explicitOverride: body.explicitOverride }
              : {}),
          },
        },
        {
          simulateCooledPools: body.simulateCooledPools,
          dailyBudgetExceeded: body.dailyBudgetExceeded,
          modelPoolOverride: body.modelPoolOverride,
        },
      );
      return { decision };
    },
  );

  app.get("/api/runtime/usage", { preHandler: userGuard }, async (req) => {
    const query = validateInput(GetSubscriptionUsageQuerySchema, req.query ?? {});
    const forceRefresh = query.refresh === "1" || query.refresh === "true";
    const usage = await ctx.subscriptionUsageService.getSummary({ forceRefresh });
    return { usage };
  });

  app.get("/api/runtime/quota-cooldowns", { preHandler: userGuard }, async () => {
    return { cooldowns: ctx.dispatcherService.listQuotaCooldowns() };
  });

  app.delete(
    "/api/runtime/quota-cooldowns/:poolKey",
    { preHandler: requirePermission(ctx, "governance_manage") },
    async (req) => {
      const { poolKey } = req.params as { poolKey: string };
      const cleared = ctx.dispatcherService.clearQuotaCooldown(
        decodeURIComponent(poolKey),
      );
      return { cleared, cooldowns: ctx.dispatcherService.listQuotaCooldowns() };
    },
  );

  app.put(
    "/api/runtime/usage/providers/:providerId",
    { preHandler: requirePermission(ctx, "governance_manage") },
    async (req) => {
      const { providerId } = req.params as { providerId: string };
      const body = validateInput(UpdateSubscriptionQuotaConfigSchema, req.body);
      ctx.subscriptionUsageService.upsertProviderQuotaConfig(providerId, body);
      const usage = await ctx.subscriptionUsageService.getSummary();
      return { usage };
    },
  );

  app.get("/api/studio/settings", { preHandler: userGuard }, async (req) => {
    const query = (req.query ?? {}) as { includeLegacy?: string };
    const includeLegacy =
      query.includeLegacy === "1" || query.includeLegacy === "true";
    if (includeLegacy) {
      assertUserPermission(ctx, req.authUser!, "governance_manage");
    }
    return { settings: ctx.dispatcherService.getPublicSettings({ includeLegacy }) };
  });

  app.patch(
    "/api/studio/settings",
    { preHandler: requirePermission(ctx, "governance_manage") },
    async (req) => {
      const body = validateInput(UpdateStudioSettingsSchema, req.body);
      ctx.dispatcherService.updateSettings(body);
      return {
        settings: ctx.dispatcherService.getPublicSettings(),
        pendingCoordinatorSwitches:
          ctx.dispatcherService.getPendingCoordinatorSwitches(),
      };
    },
  );

  app.post(
    "/api/dispatch/projects",
    { preHandler: requirePermission(ctx, "project_manage") },
    async (req, reply) => {
      const body = validateInput(CreateCraftProjectSchema, req.body);
      const result = await ctx.dispatcherService.createCraftProject(
        body,
        req.authUser!.id,
      );
      const project = ctx.projectService.requireProjectById(result.projectId);
      return reply.status(201).send({
        project,
        thread: result.thread,
        userMessage: result.userMessage,
      });
    },
  );
}
