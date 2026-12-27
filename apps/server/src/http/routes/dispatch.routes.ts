import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { sendRangeAwareFile } from "../range-stream.js";
import { z } from "zod";
import {
  ActivityRoutingConfigSchema,
  ArchiveBoardItemSchema,
  BatchCleanupBoardItemsSchema,
  CapabilityPoolsConfigSchema,
  CapabilityTagIdSchema,
  ConvertReportAnnotationsInputSchema,
  CreateReportAnnotationInputSchema,
  DISPATCH_IMAGE_MAX_BYTES,
  DispatchActivityIdSchema,
  DispatchPresetSchema,
  DispatchRequestPhaseSchema,
  ExploreOpenQuestionSchema,
  ExplorePlanStatusSchema,
  ExploreTodoTaskSchema,
  ForceReleaseDependenciesRequestSchema,
  GetGlobalDispatchStateQuerySchema,
  GetKnowledgeRawQuerySchema,
  GetProjectKnowledgeQuerySchema,
  GetSubscriptionUsageQuerySchema,
  GetTaskReportDiffRawQuerySchema,
  GetTaskReportFileDiffQuerySchema,
  GetWorkerLogsQuerySchema,
  ListGlobalDispatchMessagesQuerySchema,
  ListReportAnnotationsQuerySchema,
  ListTaskReportsQuerySchema,
  ManualHandoffRequestSchema,
  ModelCapabilityIdSchema,
  ModelCatalogOverrideSchema,
  ModelFallbackPolicySchema,
  ModelPoolConfigSchema,
  OutputLanguageSchema,
  ProjectDecisionsResponseSchema,
  ProjectEngineTypeSchema,
  ProjectHookRuleSchema,
  ProjectHooksConfigSchema,
  ProviderCapabilityIdSchema,
  ResolveDispatchDecisionSchema,
  RestoreBoardItemsSchema,
  SaveKnowledgeFileSchema,
  SendDispatchMessageSchema,
  SendGlobalDispatchMessageSchema,
  SendWorkerMessageSchema,
  StudioGlobalBoardQuerySchema,
  TaskDifficultySchema,
  TaskTypeRoutingConfigSchema,
  TasteProfileCategorySchema,
  UpdateKnowledgeAdmissionSchema,
  UpdateKnowledgeStatusSchema,
  UpdateReportAnnotationInputSchema,
  UpdateSubscriptionQuotaConfigSchema,
  UpdateTicketDependenciesRequestSchema,
  UpsertTaskReportSchema,
  WorkItemNeedsYouOptionSchema,
  WorkItemPrioritySchema,
  type WorkItemNeedsYouOption,
} from "@gamestudio/protocol";
import { parseJson, ServiceError } from "../../services/json-helpers.js";
import { buildProjectExecutionTrace } from "../../services/execution-trace-service.js";
import { reconcileStaleDecisionCards } from "../../scheduling/decision-card-lifecycle.js";
import {
  isGamestudioRuntimeRelPath,
  isLedgerRelPath,
} from "../../services/gamestudio-paths.js";
import {
  invalidateKnowledgeFileCache,
  readKnowledgeTextFile,
  resolveProjectWorkspaceRoot,
} from "../../services/project-knowledge-service.js";
import {
  assertProjectVisible,
  assertUserPermission,
  filterVisibleByProject,
  requirePermission,
  requireUserSession,
  validateInput,
  type AppContext,
} from "../middleware.js";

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
});

const ReflectEvolutionSchema = z
  .object({
    triggerKind: z
      .enum(["auto_heal_success", "qa_fix_cycle", "human_steer", "milestone", "manual"])
      .optional(),
    sourceJobId: z.string().trim().min(1).optional(),
    note: z.string().max(2000).optional(),
  })
  .optional();

const RejectEvolutionSchema = z
  .object({
    reason: z.string().max(1000).optional(),
  })
  .optional();

const UpdateExplorePlanBodySchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  summary: z.string().trim().max(4000).optional(),
  proposalMd: z.string().max(40_000).optional(),
  openQuestions: z.array(ExploreOpenQuestionSchema).max(6).optional(),
  goals: z.array(z.string().trim().min(1).max(400)).max(20).optional(),
  nonGoals: z.array(z.string().trim().min(1).max(400)).max(20).optional(),
  lockedDecisions: z.array(z.string().trim().min(1).max(400)).max(30).optional(),
  defaultAssumptions: z.array(z.string().trim().min(1).max(400)).max(20).optional(),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(400)).max(20).optional(),
  tasks: z.array(ExploreTodoTaskSchema).max(30).optional(),
  status: ExplorePlanStatusSchema.optional(),
});

const ReviseExplorePlanBodySchema = z.object({
  annotationIds: z.array(z.string().trim().min(1)).max(100).optional(),
  questionAnswers: z
    .array(
      z.object({
        questionId: z.string().trim().min(1).max(80),
        answer: z.string().trim().min(1).max(400),
      }),
    )
    .max(6)
    .optional(),
  producerNote: z.string().trim().max(2000).optional(),
});

const SaveExplorePlanBodySchema = z
  .object({
    promoteToWiki: z.boolean().optional(),
  })
  .optional();

const ExpandExplorePlanBodySchema = z
  .object({
    selectedTaskKeys: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
  })
  .optional();

const AddTasteItemBodySchema = z.object({
  category: TasteProfileCategorySchema.optional(),
  rule: z.string().trim().min(1).max(300),
  rationale: z.string().trim().max(300).optional(),
  sourceTicketId: z.string().trim().max(80).optional(),
});

const UpdateTasteItemBodySchema = z.object({
  category: TasteProfileCategorySchema.optional(),
  rule: z.string().trim().min(1).max(300).optional(),
  rationale: z.string().trim().max(300).optional(),
  enabled: z.boolean().optional(),
});

const UpdateSkillStatusSchema = z.object({
  status: z.enum(["active", "deprecated", "archived"]),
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

const UpdateThreadSettingsSchema = z.object({
  dispatcherAgent: z.string().trim().min(1).nullable().optional(),
  dispatcherModel: z.string().nullable().optional(),
  status: z
    .enum([
      "idle",
      "planning",
      "working",
      "needs_you",
      "new_outcome",
      "error",
      "paused",
    ])
    .optional(),
});

const GetExecutionTraceQuerySchema = z.object({
  capsuleMessageId: z.string().trim().min(1).optional(),
  scope: z.enum(["latest", "all"]).optional(),
  ticketId: z.string().trim().min(1).optional(),
  workItemId: z.string().trim().min(1).optional(),
});

const GetDispatchStateQuerySchema = z.object({
  messageLimit: z.coerce.number().int().min(1).max(200).optional(),
});

const ListDispatchMessagesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  beforeCursor: z.string().trim().min(1).max(200).optional(),
  afterCursor: z.string().trim().min(1).max(200).optional(),
  aroundMessageId: z.string().trim().min(1).max(200).optional(),
});

const PutKnowledgeFileSchema = z.object({
  path: z.string().trim().min(1).max(400),
  content: z.string(),
});

const DeleteKnowledgeFileQuerySchema = z.object({
  path: z.string().trim().min(1).max(400).optional(),
});

const DeleteKnowledgeFileBodySchema = z
  .object({
    path: z.string().trim().min(1).max(400).optional(),
  })
  .optional();

const KNOWLEDGE_EDITABLE_EXTS = new Set([
  ".md",
  ".json",
  ".txt",
  ".yaml",
  ".yml",
  ".csv",
]);

const KNOWLEDGE_DELETABLE_EXTS = new Set([
  ...KNOWLEDGE_EDITABLE_EXTS,
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".svg",
  ".avif",
  ".bmp",
  ".mp4",
  ".webm",
  ".mov",
  ".m4v",
  ".ogv",
  ".mp3",
  ".wav",
  ".ogg",
  ".m4a",
  ".aac",
  ".flac",
  ".opus",
]);

const MAX_KNOWLEDGE_PUT_BYTES = 512 * 1024;

function isPathContainedInRoot(rootReal: string, targetAbs: string): boolean {
  const rel = path.relative(rootReal, targetAbs);
  return (
    rel.length > 0 &&
    rel !== ".." &&
    !rel.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(rel)
  );
}

function resolveExistingKnowledgeTarget(
  ctx: AppContext,
  projectId: string,
  rawRelPath: string,
): {
  workspaceRoot: string;
  rootReal: string;
  fileReal: string;
  canonicalRel: string;
} {
  const project = ctx.projectService.requireProjectById(projectId);
  const thread = ctx.dispatcherService.getThreadState(projectId, {
    messageLimit: 1,
  }).thread;
  const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
  if (!workspaceRoot || !fs.existsSync(workspaceRoot) || !fs.statSync(workspaceRoot).isDirectory()) {
    throw new ServiceError("当前项目未配置有效的本地 Wiki 目录", 400, "WORKSPACE_NOT_FOUND");
  }

  const normalized = rawRelPath.replace(/\\/g, "/").trim();
  if (
    !normalized ||
    normalized.includes("\0") ||
    normalized.startsWith("/") ||
    /^[a-zA-Z]:/.test(normalized)
  ) {
    throw new ServiceError("非法的文档相对路径", 400, "INVALID_KNOWLEDGE_PATH");
  }
  const segments = normalized.split("/");
  if (segments.some((seg) => seg === "" || seg === "." || seg === "..")) {
    throw new ServiceError("非法的文档相对路径", 400, "INVALID_KNOWLEDGE_PATH");
  }

  const rootReal = fs.realpathSync(workspaceRoot);
  const candidateAbs = path.resolve(rootReal, normalized);
  if (!isPathContainedInRoot(rootReal, candidateAbs)) {
    throw new ServiceError("目标文档路径越界", 403, "FORBIDDEN_KNOWLEDGE_PATH");
  }
  if (!fs.existsSync(candidateAbs)) {
    throw new ServiceError("目标 Wiki 文档不存在", 404, "KNOWLEDGE_FILE_NOT_FOUND");
  }

  const lstat = fs.lstatSync(candidateAbs);
  if (lstat.isSymbolicLink()) {
    throw new ServiceError("禁止修改或删除符号链接文件", 403, "FORBIDDEN_KNOWLEDGE_PATH");
  }
  if (!lstat.isFile()) {
    throw new ServiceError("目标路径不是普通文件", 400, "INVALID_KNOWLEDGE_PATH");
  }

  const fileReal = fs.realpathSync(candidateAbs);
  if (!isPathContainedInRoot(rootReal, fileReal)) {
    throw new ServiceError("目标文档路径越界", 403, "FORBIDDEN_KNOWLEDGE_PATH");
  }

  const canonicalRel = path.relative(rootReal, fileReal).replace(/\\/g, "/");
  const lower = canonicalRel.toLowerCase();
  if (
    lower === ".git" ||
    lower.startsWith(".git/") ||
    lower === "node_modules" ||
    lower.startsWith("node_modules/") ||
    isGamestudioRuntimeRelPath(canonicalRel)
  ) {
    throw new ServiceError("禁止修改或删除系统/运行态目录文件", 403, "FORBIDDEN_KNOWLEDGE_PATH");
  }

  return { workspaceRoot, rootReal, fileReal, canonicalRel };
}

/** 注册自研 ACP 运行时、工作台设置与「一项目一纯净调度会话」路由 */
export async function registerDispatchRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): Promise<void> {
  const userGuard = requireUserSession(ctx);

  app.get("/api/runtime/status", { preHandler: userGuard }, async (req) => {
    const query = (req.query ?? {}) as {
      refresh?: string;
      includeUnselected?: string;
      scope?: string;
    };
    const forceRefresh = query.refresh === "1" || query.refresh === "true";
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

  app.get("/api/dispatch/overview", { preHandler: userGuard }, async (req) => {
    const allowed = ctx.authService.getAccessibleProjectIds(req.authUser!);
    return ctx.dispatcherService.getOverview(allowed);
  });

  app.get(
    "/api/dispatch/global/board",
    { preHandler: userGuard },
    async (req) => {
      const allowed = ctx.authService.getAccessibleProjectIds(req.authUser!);
      const query = validateInput(StudioGlobalBoardQuerySchema, req.query ?? {});
      if (query.projectId) {
        assertProjectVisible(ctx, req.authUser!, query.projectId);
        assertUserPermission(ctx, req.authUser!, "view", query.projectId);
      }
      const actorMemberId = ctx.memberIdentityService.resolveMemberIdForUser(
        req.authUser!,
        ctx.producerMemberId,
      );
      return ctx.dispatcherService.getGlobalBoard(allowed, query, actorMemberId);
    },
  );

  app.get("/api/dispatch/global", { preHandler: userGuard }, async (req) => {
    const allowed = ctx.authService.getAccessibleProjectIds(req.authUser!);
    const query = validateInput(
      GetGlobalDispatchStateQuerySchema,
      req.query ?? {},
    );
    return ctx.dispatcherService.getGlobalThreadState(allowed, {
      messageLimit: query.messageLimit,
    });
  });

  app.get(
    "/api/dispatch/global/messages",
    { preHandler: userGuard },
    async (req) => {
      const allowed = ctx.authService.getAccessibleProjectIds(req.authUser!);
      const query = validateInput(
        ListGlobalDispatchMessagesQuerySchema,
        req.query ?? {},
      );
      return ctx.dispatcherService.listGlobalDispatchMessages(allowed, query);
    },
  );

  app.post(
    "/api/dispatch/global/attachments",
    { preHandler: userGuard },
    async (req, reply) => {
      let filePart;
      try {
        filePart = await req.file({
          limits: {
            fileSize: DISPATCH_IMAGE_MAX_BYTES,
            files: 1,
          },
        });
      } catch (err) {
        if (
          err &&
          typeof err === "object" &&
          "code" in err &&
          (err as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE"
        ) {
          throw new ServiceError(
            `单张图片不能超过 ${Math.round(DISPATCH_IMAGE_MAX_BYTES / (1024 * 1024))}MB`,
            413,
            "IMAGE_TOO_LARGE",
          );
        }
        throw err;
      }
      if (!filePart) {
        throw new ServiceError(
          "请先选择要上传的图片文件",
          400,
          "MISSING_UPLOAD_FILE",
        );
      }
      const attachment =
        await ctx.dispatcherService.saveGlobalDispatchImageAttachment({
          uploadedByUserId: req.authUser!.id,
          fileName: filePart.filename || "image.png",
          mimeType: filePart.mimetype || "application/octet-stream",
          fileStream: filePart.file,
        });
      return reply.status(201).send({ attachment });
    },
  );

  app.get(
    "/api/dispatch/global/attachments/:attachmentId",
    { preHandler: userGuard },
    async (req, reply) => {
      const { attachmentId } = req.params as { attachmentId: string };
      const resolved =
        ctx.dispatcherService.getGlobalDispatchAttachmentFile(attachmentId);
      const safeAsciiName = resolved.attachment.name.replace(
        /[^\x20-\x7e]|["\\]/g,
        "_",
      );
      const encodedName = encodeURIComponent(resolved.attachment.name);
      reply.header("Content-Type", resolved.attachment.mimeType);
      reply.header("X-Content-Type-Options", "nosniff");
      reply.header("Content-Security-Policy", "sandbox; default-src 'none'");
      reply.header("Cache-Control", "private, max-age=300");
      reply.header(
        "Content-Disposition",
        `inline; filename="${safeAsciiName}"; filename*=UTF-8''${encodedName}`,
      );
      return reply.send(fs.createReadStream(resolved.absPath));
    },
  );

  app.post(
    "/api/dispatch/global/messages",
    { preHandler: userGuard },
    async (req, reply) => {
      const allowed = ctx.authService.getAccessibleProjectIds(req.authUser!);
      const body = validateInput(SendGlobalDispatchMessageSchema, req.body);
      for (const pid of body.targetProjectIds) {
        assertProjectVisible(ctx, req.authUser!, pid);
        assertUserPermission(ctx, req.authUser!, "discuss", pid);
      }
      if (body.targetProjectIds.length === 0) {
        assertUserPermission(ctx, req.authUser!, "discuss");
      }
      const result = ctx.dispatcherService.sendGlobalUserMessage({
        text: body.text,
        targetProjectIds: body.targetProjectIds,
        attachmentIds: body.attachmentIds,
        ...(body.quotes?.length ? { quotes: body.quotes } : {}),
        authorUserId: req.authUser!.id,
        canManageProjects: ctx.authService.hasPermission(
          req.authUser!,
          "project_manage",
        ),
        allowedProjectIds: allowed,
      });
      return reply.status(202).send(result);
    },
  );

  app.post(
    "/api/dispatch/global/decisions/:messageId/resolve",
    { preHandler: userGuard },
    async (req) => {
      const { messageId } = req.params as { messageId: string };
      const allowed = ctx.authService.getAccessibleProjectIds(req.authUser!);
      const body = validateInput(ResolveDispatchDecisionSchema, req.body);
      return ctx.dispatcherService.resolveGlobalDecision(
        messageId,
        body,
        undefined,
        allowed,
        {
          authorUserId: req.authUser!.id,
          canManageProjects: ctx.authService.hasPermission(
            req.authUser!,
            "project_manage",
          ),
        },
      );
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

  app.get(
    "/api/projects/:projectId/dispatch",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = validateInput(GetDispatchStateQuerySchema, req.query ?? {});
      return ctx.dispatcherService.getThreadState(projectId, {
        messageLimit: query.messageLimit,
      });
    },
  );

  app.get(
    "/api/projects/:projectId/dispatch/messages",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = validateInput(
        ListDispatchMessagesQuerySchema,
        req.query ?? {},
      );
      return ctx.dispatcherService.listDispatchMessages(projectId, query);
    },
  );

  app.get(
    "/api/projects/:projectId/dispatch/trace",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = validateInput(
        GetExecutionTraceQuerySchema,
        req.query ?? {},
      );
      if (query.ticketId || query.workItemId) {
        const state = ctx.dispatcherService.getThreadState(projectId);
        const settings = ctx.dispatcherService.getSettings();
        return buildProjectExecutionTrace({
          db: ctx.db,
          projectId,
          thread: state.thread,
          settings,
          messages: state.messages,
          jobs: state.jobs,
          inboxMessages: [],
          capsuleMessageId: query.capsuleMessageId,
          scope: query.scope,
          ticketId: query.ticketId,
          workItemId: query.workItemId,
        });
      }
      return ctx.dispatcherService.getProjectExecutionTrace(projectId, {
        capsuleMessageId: query.capsuleMessageId,
        scope: query.scope,
      });
    },
  );

  app.get(
    "/api/projects/:projectId/decisions",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const q = (req.query ?? {}) as { includeLegacyInbox?: string };
      const includeLegacyInbox = q.includeLegacyInbox !== "false" && q.includeLegacyInbox !== "0";

      reconcileStaleDecisionCards(ctx.db, projectId);
      const project = ctx.projectService.requireProjectById(projectId);
      const nowMs = Date.now();

      // 1. Work item needs_you decisions
      const wiItems = ctx.workItemService.listWorkItems(projectId, {
        status: "needs_you",
        includeArchived: false,
      });
      const linkedDispatchIds = new Set<string>();
      const needsYouItemIds = new Set<string>();
      const workItemDecisions = wiItems.map((wi) => {
        needsYouItemIds.add(wi.id);
        const dmId = wi.needsYouPayload?.dispatchMessageId?.trim();
        if (dmId) linkedDispatchIds.add(dmId);
        return {
          id: wi.id,
          projectId: project.id,
          projectName: project.name,
          projectSlug: project.slug,
          number: wi.number,
          key: `WI-${wi.number}`,
          title: wi.title,
          priority: wi.priority,
          status: "needs_you" as const,
          source: "work_item" as const,
          question: wi.needsYouPayload?.question?.trim() || wi.title,
          summary:
            wi.needsYouPayload?.comment?.trim() ||
            wi.descriptionMd.trim().slice(0, 200) ||
            "",
          options: wi.needsYouPayload?.options ?? [],
          ...(wi.needsYouPayload?.multiSelect !== undefined
            ? { multiSelect: wi.needsYouPayload.multiSelect }
            : {}),
          needsYouMemberId: wi.needsYouMemberId ?? null,
          dispatchMessageId: wi.needsYouPayload?.dispatchMessageId ?? null,
          assignee: wi.assignee
            ? {
                memberId: wi.assignee.id,
                displayName: wi.assignee.displayName,
                kind: wi.assignee.kind,
                avatar: wi.assignee.avatar ?? {},
              }
            : null,
          dueAt: wi.dueAt,
          createdAt: wi.createdAt,
          updatedAt: wi.updatedAt,
        };
      });

      // 2. Dispatch decision cards (deduped by dispatchMessageId AND fallback ticket.item_id)
      const pendingRows = ctx.db
        .prepare(
          `SELECT id, content_md, payload_json, created_at
           FROM dispatch_messages
           WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision'
           ORDER BY created_at DESC`,
        )
        .all(projectId) as Array<{
        id: string;
        content_md: string;
        payload_json: string;
        created_at: number;
      }>;

      const parsedRows = pendingRows.map((row) => {
        const payload = parseJson<Record<string, unknown>>(row.payload_json, {});
        const workerJobId =
          typeof payload.workerJobId === "string" && payload.workerJobId.trim()
            ? payload.workerJobId.trim()
            : typeof payload.ticketId === "string" && payload.ticketId.trim()
              ? payload.ticketId.trim()
              : null;
        return { row, payload, workerJobId };
      });

      const itemIdByTicket = new Map<string, string>();
      const ticketIds = parsedRows
        .map((r) => r.workerJobId)
        .filter((id): id is string => Boolean(id));
      if (ticketIds.length > 0) {
        const tPh = ticketIds.map(() => "?").join(", ");
        const tRows = ctx.db
          .prepare(
            `SELECT id, item_id FROM scheduling_tickets
             WHERE project_id = ? AND id IN (${tPh}) AND item_id IS NOT NULL`,
          )
          .all(projectId, ...ticketIds) as Array<{ id: string; item_id: string }>;
        for (const tr of tRows) itemIdByTicket.set(tr.id, tr.item_id);
        const lRows = ctx.db
          .prepare(
            `SELECT l.item_id, l.ref FROM work_item_links l
             JOIN work_items w ON w.id = l.item_id
             WHERE w.project_id = ? AND l.kind = 'ticket' AND l.ref IN (${tPh})`,
          )
          .all(projectId, ...ticketIds) as Array<{ item_id: string; ref: string }>;
        for (const lr of lRows) {
          if (!itemIdByTicket.has(lr.ref)) itemIdByTicket.set(lr.ref, lr.item_id);
        }
      }

      const dispatchDecisions = parsedRows
        .filter(({ row, workerJobId }) => {
          if (linkedDispatchIds.has(row.id)) return false;
          const resolvedItemId = workerJobId ? itemIdByTicket.get(workerJobId) ?? null : null;
          if (resolvedItemId && needsYouItemIds.has(resolvedItemId)) return false;
          return true;
        })
        .map(({ row, payload, workerJobId }) => {
          const options: WorkItemNeedsYouOption[] = [];
          if (Array.isArray(payload.options)) {
            for (const cand of payload.options) {
              const parsed = WorkItemNeedsYouOptionSchema.safeParse(cand);
              if (parsed.success) options.push(parsed.data);
            }
          }
          const title =
            typeof payload.title === "string" && payload.title.trim()
              ? payload.title.trim()
              : "待拍板决策";
          const question =
            typeof payload.question === "string" && payload.question.trim()
              ? payload.question.trim()
              : row.content_md?.trim() || "";
          return {
            messageId: row.id,
            projectId: project.id,
            projectName: project.name,
            projectSlug: project.slug,
            title,
            question,
            options,
            workerJobId,
            workItemId: workerJobId ? itemIdByTicket.get(workerJobId) ?? null : null,
            ...(payload.mergeQueueDecision === true ? { mergeQueueDecision: true } : {}),
            ...(payload.dependencyDecision === true ? { dependencyDecision: true } : {}),
            createdAt: row.created_at,
          };
        });

      // 3. Pending org member proposals (scoped by manage_org)
      const memberProposals = ctx.memberOrgAclService.hasOrgPermission(
        req.authUser!,
        "manage_org",
        projectId,
      )
        ? ctx.orgGraphService
            .listPendingProposalsForProjects([projectId])
            .map((p) => ({
              id: p.id,
              projectId: p.projectId,
              displayName: p.displayName,
              purposeMd: p.purposeMd ?? "",
              createdAt: p.createdAt,
            }))
        : [];

      // 4. Optional legacy inbox gates & blockers
      const legacyGates = includeLegacyInbox
        ? ctx.gateService.listGlobalPendingGates(projectId).map((g) => ({
            id: g.id,
            projectId: g.projectId,
            taskId: g.taskId,
            taskTitle: g.taskTitle ?? null,
            title: g.title,
            summaryMd: g.summaryMd ?? "",
            createdAt: g.createdAt,
          }))
        : [];
      const legacyBlockers = includeLegacyInbox
        ? ctx.blockerService.listGlobalOpenBlockers(projectId).map((b) => ({
            id: b.id,
            projectId: b.projectId,
            taskId: b.taskId,
            taskTitle: b.taskTitle ?? null,
            title: b.title,
            detailMd: b.detailMd ?? "",
            createdAt: b.createdAt,
          }))
        : [];

      const counts = {
        workItems: workItemDecisions.length,
        dispatchDecisions: dispatchDecisions.length,
        memberProposals: memberProposals.length,
        legacyGates: legacyGates.length,
        legacyBlockers: legacyBlockers.length,
        total:
          workItemDecisions.length +
          dispatchDecisions.length +
          memberProposals.length +
          legacyGates.length +
          legacyBlockers.length,
      };

      return ProjectDecisionsResponseSchema.parse({
        projectId,
        generatedAt: nowMs,
        workItemDecisions,
        dispatchDecisions,
        memberProposals,
        ...(includeLegacyInbox
          ? { legacyInbox: { gates: legacyGates, blockers: legacyBlockers } }
          : {}),
        counts,
      });
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/attachments",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);

      let filePart;
      try {
        filePart = await req.file({
          limits: {
            fileSize: DISPATCH_IMAGE_MAX_BYTES,
            files: 1,
          },
        });
      } catch (err) {
        if (
          err &&
          typeof err === "object" &&
          "code" in err &&
          (err as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE"
        ) {
          throw new ServiceError(
            `单张图片不能超过 ${Math.round(DISPATCH_IMAGE_MAX_BYTES / (1024 * 1024))}MB`,
            413,
            "IMAGE_TOO_LARGE",
          );
        }
        throw err;
      }

      if (!filePart) {
        throw new ServiceError(
          "请先选择要上传的图片文件",
          400,
          "MISSING_UPLOAD_FILE",
        );
      }

      const attachment = await ctx.dispatcherService.saveDispatchImageAttachment({
        projectId,
        uploadedByUserId: req.authUser!.id,
        fileName: filePart.filename || "image.png",
        mimeType: filePart.mimetype || "application/octet-stream",
        fileStream: filePart.file,
      });
      return reply.status(201).send({ attachment });
    },
  );

  app.get(
    "/api/projects/:projectId/dispatch/attachments/:attachmentId",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, attachmentId } = req.params as {
        projectId: string;
        attachmentId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);

      const resolved = ctx.dispatcherService.getDispatchAttachmentFile(
        projectId,
        attachmentId,
      );
      const safeAsciiName = resolved.attachment.name.replace(
        /[^\x20-\x7e]|["\\]/g,
        "_",
      );
      const encodedName = encodeURIComponent(resolved.attachment.name);
      reply.header("Content-Type", resolved.attachment.mimeType);
      reply.header("X-Content-Type-Options", "nosniff");
      reply.header("Content-Security-Policy", "sandbox; default-src 'none'");
      reply.header("Cache-Control", "private, max-age=300");
      reply.header(
        "Content-Disposition",
        `inline; filename="${safeAsciiName}"; filename*=UTF-8''${encodedName}`,
      );
      return reply.send(fs.createReadStream(resolved.absPath));
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/messages",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(SendDispatchMessageSchema, req.body);
      const authorMemberId = ctx.memberIdentityService.resolveMemberIdForUser(
        req.authUser,
        ctx.producerMemberId,
      );
      const sendOpts = {
        ...(body.mode !== undefined ? { mode: body.mode } : {}),
        ...(body.quotes?.length ? { quotes: body.quotes } : {}),
        author: { userId: req.authUser!.id, memberId: authorMemberId },
      };
      const result = ctx.dispatcherService.sendUserMessage(
        projectId,
        body.text,
        body.attachmentIds,
        sendOpts,
      );
      try {
        ctx.orgMessageBus.mirrorDispatchMentions(
          projectId,
          body.text,
          { userId: req.authUser!.id, memberId: authorMemberId },
          result.receipt.messageId,
        );
      } catch {
        // Non-fatal: classic dispatch send already succeeded
      }
      return reply.status(202).send(result);
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/decisions/:messageId/resolve",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, messageId } = req.params as {
        projectId: string;
        messageId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(ResolveDispatchDecisionSchema, req.body);
      const actorMemberId = ctx.memberIdentityService.resolveMemberIdForUser(
        req.authUser,
        ctx.producerMemberId,
      );
      return ctx.dispatcherService.resolveDecision(
        projectId,
        messageId,
        body,
        undefined,
        { userId: req.authUser!.id, memberId: actorMemberId },
      );
    },
  );

  app.patch(
    "/api/projects/:projectId/dispatch/settings",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "project_manage", projectId);
      const body = validateInput(UpdateThreadSettingsSchema, req.body);
      const thread = ctx.dispatcherService.updateProjectThreadSettings(
        projectId,
        body,
      );
      return {
        thread,
        pendingCoordinatorSwitch:
          ctx.dispatcherService.getPendingCoordinatorSwitch(projectId),
      };
    },
  );

  app.get(
    "/api/projects/:projectId/scheduling/tickets",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return ctx.schedulingOrchestrator.listProjectTicketsAndMerges(projectId);
    },
  );

  app.post(
    "/api/projects/:projectId/scheduling/tickets/:ticketId/merge/approve",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, ticketId } = req.params as {
        projectId: string;
        ticketId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const mergeItem = await ctx.schedulingOrchestrator.approveTicketMerge(
        projectId,
        ticketId,
      );
      return { mergeItem };
    },
  );

  app.post(
    "/api/projects/:projectId/scheduling/tickets/:ticketId/merge/discard",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, ticketId } = req.params as {
        projectId: string;
        ticketId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const mergeItem = await ctx.schedulingOrchestrator.discardTicketMerge(
        projectId,
        ticketId,
      );
      return { mergeItem };
    },
  );

  app.post(
    "/api/projects/:projectId/scheduling/tickets/:ticketId/merge/reconcile-external",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, ticketId } = req.params as {
        projectId: string;
        ticketId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(
        z.object({ forceManualConfirm: z.boolean().optional() }).default({}),
        req.body ?? {},
      );
      const result = await ctx.schedulingOrchestrator.reconcileExternalMergedTicket(
        projectId,
        ticketId,
        { forceManualConfirm: body.forceManualConfirm ?? true },
      );
      return result;
    },
  );

  app.post(
    "/api/projects/:projectId/scheduling/workspace/checkpoint",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(
        z.object({ message: z.string().trim().max(240).optional() }).default({}),
        req.body ?? {},
      );
      const checkpoint = await ctx.schedulingOrchestrator.checkpointDirtyWorkspace(
        projectId,
        body.message,
      );
      return { checkpoint };
    },
  );

  app.post(
    "/api/projects/:projectId/scheduling/tickets/:ticketId/retry",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, ticketId } = req.params as {
        projectId: string;
        ticketId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const ticket = await ctx.schedulingOrchestrator.retryTicket(
        projectId,
        ticketId,
      );
      return { ticket };
    },
  );

  app.get(
    "/api/projects/:projectId/scheduling/tickets/:ticketId/interactions",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, ticketId } = req.params as {
        projectId: string;
        ticketId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const t = ctx.schedulingOrchestrator
        .listProjectTicketsAndMerges(projectId)
        .tickets.find((x) => x.id === ticketId);
      if (!t) {
        throw new ServiceError(`Ticket '${ticketId}' not found`, 404, "TICKET_NOT_FOUND");
      }
      return {
        interactions: ctx.schedulingOrchestrator.listTicketInteractions(ticketId),
      };
    },
  );

  app.patch(
    "/api/projects/:projectId/scheduling/tickets/:ticketId/dependencies",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, ticketId } = req.params as {
        projectId: string;
        ticketId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(
        UpdateTicketDependenciesRequestSchema,
        req.body ?? {},
      );
      const ticket = ctx.schedulingOrchestrator.updateTicketDependencies(
        projectId,
        ticketId,
        body,
      );
      return { ticket };
    },
  );

  app.post(
    "/api/projects/:projectId/scheduling/tickets/:ticketId/dependencies/force-release",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, ticketId } = req.params as {
        projectId: string;
        ticketId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(
        ForceReleaseDependenciesRequestSchema,
        req.body ?? {},
      );
      const ticket = ctx.schedulingOrchestrator.forceReleaseTicketDependencies(
        projectId,
        ticketId,
        body,
      );
      return { ticket };
    },
  );

  app.post(
    "/api/projects/:projectId/scheduling/tickets/:ticketId/handoff",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, ticketId } = req.params as {
        projectId: string;
        ticketId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(ManualHandoffRequestSchema, req.body);
      const res = await ctx.schedulingOrchestrator.manualHandoffTicket(
        projectId,
        ticketId,
        body,
      );
      return {
        ticket: res.ticket,
        switchMode: res.switchMode,
        sessionPreserved: res.sessionPreserved,
      };
    },
  );

  app.get(
    "/api/projects/:projectId/dispatch/workers/:jobId/logs",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, jobId } = req.params as {
        projectId: string;
        jobId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = validateInput(GetWorkerLogsQuerySchema, req.query ?? {});
      return ctx.dispatcherService.getWorkerLogs(
        projectId,
        jobId,
        query.limit,
        query.assignmentId,
      );
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/workers/:jobId/steer",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, jobId } = req.params as {
        projectId: string;
        jobId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(SendWorkerMessageSchema, req.body);
      return ctx.dispatcherService.sendWorkerMessage(
        projectId,
        jobId,
        body.message,
        body.interrupt ?? false,
        body.quotes ?? [],
        body.attachmentIds ?? [],
      );
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/workers/:jobId/messages",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, jobId } = req.params as {
        projectId: string;
        jobId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(SendWorkerMessageSchema, req.body);
      return ctx.dispatcherService.sendWorkerMessage(
        projectId,
        jobId,
        body.message,
        body.interrupt ?? false,
        body.quotes ?? [],
        body.attachmentIds ?? [],
      );
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/workers/:jobId/stop",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, jobId } = req.params as {
        projectId: string;
        jobId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const job = await ctx.dispatcherService.stopWorker(projectId, jobId);
      return { job };
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/workers/:jobId/retry",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, jobId } = req.params as {
        projectId: string;
        jobId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const job = await ctx.dispatcherService.retryWorkerJob(projectId, jobId);
      return { job };
    },
  );

  app.delete(
    "/api/projects/:projectId/dispatch/workers/:jobId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, jobId } = req.params as {
        projectId: string;
        jobId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const rawQuery = (req.query ?? {}) as Record<string, unknown>;
      const rawBody =
        req.body && typeof req.body === "object"
          ? (req.body as Record<string, unknown>)
          : {};
      const pickNonEmpty = (val: unknown): unknown =>
        typeof val === "string" && val.trim() === "" ? undefined : val;
      const parsed = validateInput(ArchiveBoardItemSchema, {
        mode: pickNonEmpty(rawBody.mode) ?? pickNonEmpty(rawQuery.mode),
        reason: pickNonEmpty(rawBody.reason) ?? pickNonEmpty(rawQuery.reason),
      });
      return ctx.dispatcherService.archiveOrDeleteWorkerJob(
        projectId,
        jobId,
        parsed,
      );
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/workers/:jobId/restore",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, jobId } = req.params as {
        projectId: string;
        jobId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      return ctx.dispatcherService.restoreWorkerJob(projectId, jobId);
    },
  );

  app.get(
    "/api/projects/:projectId/dispatch/board/archived",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return ctx.dispatcherService.listArchivedBoardItems(
        projectId,
        ctx.taskService,
        ctx.workItemService,
      );
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/board/cleanup",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(BatchCleanupBoardItemsSchema, req.body);
      return ctx.dispatcherService.batchCleanupBoardItems(
        projectId,
        body,
        ctx.taskService,
        ctx.workItemService,
      );
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/board/restore",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(RestoreBoardItemsSchema, req.body);
      return ctx.dispatcherService.batchRestoreBoardItems(
        projectId,
        body,
        ctx.taskService,
        ctx.workItemService,
      );
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/recover",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      return ctx.dispatcherService.recoverInterruptedThread(projectId);
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/compact",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      return ctx.dispatcherService.compactProjectHistory(projectId);
    },
  );

  app.get(
    "/api/projects/:projectId/dispatch/metrics",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return ctx.dispatcherService.getProjectMetrics(projectId);
    },
  );

  app.get(
    "/api/projects/:projectId/knowledge",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const rawQuery = (req.query ?? {}) as Record<string, unknown>;
      const hasQuery = Object.keys(rawQuery).length > 0;
      if (!hasQuery) {
        return ctx.dispatcherService.getProjectKnowledge(projectId);
      }
      const query = validateInput(GetProjectKnowledgeQuerySchema, rawQuery);
      const includeArchived =
        query.includeArchived === undefined
          ? undefined
          : query.includeArchived === true ||
            query.includeArchived === "true" ||
            query.includeArchived === "1";
      return ctx.dispatcherService.getProjectKnowledge(projectId, {
        category: query.category,
        status: query.status,
        kind: query.kind,
        source: query.source,
        admission: query.admission,
        docType: query.docType,
        sort: query.sort,
        q: query.q,
        includeArchived,
      });
    },
  );

  app.get(
    "/api/projects/:projectId/knowledge/file",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = (req.query ?? {}) as { path?: string };
      return ctx.dispatcherService.getProjectKnowledgeFile(
        projectId,
        typeof query.path === "string" ? query.path : "",
      );
    },
  );

  app.get(
    "/api/projects/:projectId/knowledge/raw",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = validateInput(
        GetKnowledgeRawQuerySchema,
        req.query ?? {},
      );
      const resolved = ctx.dispatcherService.getProjectKnowledgeRawFile(
        projectId,
        query.path ?? "",
      );
      const forceDownload =
        resolved.isDownloadAttachment ||
        query.download === "1" ||
        query.download === "true";
      let contentDisposition: string | undefined;
      if (forceDownload) {
        const safeAsciiName = resolved.fileName.replace(/[^\x20-\x7e]|["\\]/g, "_");
        const encodedName = encodeURIComponent(resolved.fileName);
        contentDisposition = `attachment; filename="${safeAsciiName}"; filename*=UTF-8''${encodedName}`;
      }
      return sendRangeAwareFile(req, reply, {
        absPath: resolved.absPath,
        mimeType: resolved.mimeType,
        sizeBytes: resolved.sizeBytes,
        cacheControl: "private, max-age=300",
        contentDisposition,
      });
    },
  );

  app.post(
    "/api/projects/:projectId/knowledge/file",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(SaveKnowledgeFileSchema, req.body);
      const saved = ctx.dispatcherService.saveProjectKnowledgeFile(
        projectId,
        body,
      );
      return reply.status(201).send(saved);
    },
  );

  app.put(
    "/api/projects/:projectId/knowledge/file",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(PutKnowledgeFileSchema, req.body);
      const target = resolveExistingKnowledgeTarget(ctx, projectId, body.path);
      const ext = path.extname(target.canonicalRel).toLowerCase();
      if (!KNOWLEDGE_EDITABLE_EXTS.has(ext)) {
        throw new ServiceError(
          "仅支持就地编辑 Markdown、JSON、TXT、YAML 或 CSV 文本类文档",
          400,
          "UNSUPPORTED_KNOWLEDGE_FILE",
        );
      }
      if (Buffer.byteLength(body.content, "utf8") > MAX_KNOWLEDGE_PUT_BYTES) {
        throw new ServiceError("文档内容超过 512KB 上限", 413, "KNOWLEDGE_FILE_TOO_LARGE");
      }
      fs.writeFileSync(target.fileReal, body.content, "utf8");
      invalidateKnowledgeFileCache(target.fileReal);
      return readKnowledgeTextFile(projectId, target.workspaceRoot, target.canonicalRel);
    },
  );

  app.delete(
    "/api/projects/:projectId/knowledge/file",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const query = validateInput(DeleteKnowledgeFileQuerySchema, req.query ?? {});
      const body = validateInput(DeleteKnowledgeFileBodySchema, req.body);
      const rawPath = query.path ?? body?.path ?? "";
      if (!rawPath) {
        throw new ServiceError("请提供要删除的文档路径", 400, "INVALID_KNOWLEDGE_PATH");
      }
      const target = resolveExistingKnowledgeTarget(ctx, projectId, rawPath);
      if (
        isLedgerRelPath(target.canonicalRel) ||
        /^(?:docs\/_ledger|\.gamestudio\/_?ledger)\/(?:CONSTRAINTS|REPO_MAP|STATE_DIGEST)\.md$/i.test(
          target.canonicalRel,
        )
      ) {
        throw new ServiceError(
          "核心三账本（硬约束 / 活地图 / 状态摘要）受系统保护，禁止删除",
          403,
          "PROTECTED_LEDGER_FILE",
        );
      }
      const ext = path.extname(target.canonicalRel).toLowerCase();
      if (!KNOWLEDGE_DELETABLE_EXTS.has(ext)) {
        throw new ServiceError(
          "仅允许通过 Wiki 接口删除受支持的文档或媒体资产文件",
          400,
          "UNSUPPORTED_KNOWLEDGE_FILE",
        );
      }
      fs.unlinkSync(target.fileReal);
      invalidateKnowledgeFileCache(target.fileReal);
      return { ok: true, deletedPath: target.canonicalRel };
    },
  );

  app.get(
    "/api/projects/:projectId/knowledge/ledgers",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return ctx.dispatcherService.getProjectLedgers(projectId);
    },
  );

  app.post(
    "/api/projects/:projectId/knowledge/ledgers/refresh",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      return ctx.dispatcherService.refreshProjectLedgers(projectId);
    },
  );

  app.patch(
    "/api/projects/:projectId/knowledge/status",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(UpdateKnowledgeStatusSchema, req.body);
      return ctx.dispatcherService.updateKnowledgeDocStatus(
        projectId,
        body.path,
        body.status,
        body.supersededBy,
      );
    },
  );

  app.patch(
    "/api/projects/:projectId/knowledge/admission",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(UpdateKnowledgeAdmissionSchema, req.body);
      return ctx.dispatcherService.updateKnowledgeDocAdmission(
        projectId,
        body.path,
        body.admitted,
        body.docType,
      );
    },
  );

  app.get(
    "/api/projects/:projectId/task-reports",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = validateInput(ListTaskReportsQuerySchema, req.query ?? {});
      return ctx.dispatcherService.listProjectTaskReports(projectId, query);
    },
  );

  app.get(
    "/api/projects/:projectId/task-reports/:taskId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, taskId } = req.params as {
        projectId: string;
        taskId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return ctx.dispatcherService.getProjectTaskReport(projectId, taskId);
    },
  );

  app.put(
    "/api/projects/:projectId/task-reports/:taskId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, taskId } = req.params as {
        projectId: string;
        taskId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(UpsertTaskReportSchema, req.body);
      return ctx.dispatcherService.upsertProjectTaskReport(
        projectId,
        taskId,
        body,
      );
    },
  );

  app.get(
    "/api/projects/:projectId/task-reports/:taskId/diff-files",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, taskId } = req.params as {
        projectId: string;
        taskId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return ctx.dispatcherService.getProjectTaskReportDiffFiles(
        projectId,
        taskId,
      );
    },
  );

  app.get(
    "/api/projects/:projectId/task-reports/:taskId/diff",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, taskId } = req.params as {
        projectId: string;
        taskId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = validateInput(GetTaskReportFileDiffQuerySchema, req.query ?? {});
      return ctx.dispatcherService.getProjectTaskReportFileDiff(
        projectId,
        taskId,
        query,
      );
    },
  );

  app.get(
    "/api/projects/:projectId/task-reports/:taskId/diff-raw",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, taskId } = req.params as {
        projectId: string;
        taskId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = validateInput(GetTaskReportDiffRawQuerySchema, req.query ?? {});
      const blob = ctx.dispatcherService.getProjectTaskReportDiffRaw(
        projectId,
        taskId,
        query,
      );
      reply.header("Content-Type", blob.mimeType);
      reply.header("Content-Length", String(blob.sizeBytes));
      reply.header("X-Content-Type-Options", "nosniff");
      reply.header("Content-Security-Policy", "sandbox; default-src 'none'");
      reply.header("Cache-Control", "private, max-age=300");
      return reply.send(blob.buffer);
    },
  );

  app.get(
    "/api/projects/:projectId/report-annotations/counts",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return ctx.dispatcherService.getProjectReportAnnotationCounts(projectId);
    },
  );

  app.get(
    "/api/projects/:projectId/report-annotations",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = validateInput(ListReportAnnotationsQuerySchema, req.query ?? {});
      return ctx.dispatcherService.listReportAnnotations(projectId, query);
    },
  );

  app.post(
    "/api/projects/:projectId/report-annotations",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(CreateReportAnnotationInputSchema, req.body);
      const res = ctx.dispatcherService.createReportAnnotation(
        projectId,
        body,
        req.authUser?.username,
      );
      return reply.status(201).send(res);
    },
  );

  app.post(
    "/api/projects/:projectId/report-annotations/convert",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(ConvertReportAnnotationsInputSchema, req.body);
      const res = ctx.dispatcherService.convertReportAnnotationsToTasks(
        projectId,
        body,
      );
      return reply.status(202).send(res);
    },
  );

  app.patch(
    "/api/projects/:projectId/report-annotations/:annotationId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, annotationId } = req.params as {
        projectId: string;
        annotationId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(UpdateReportAnnotationInputSchema, req.body);
      return ctx.dispatcherService.updateReportAnnotation(
        projectId,
        annotationId,
        body,
      );
    },
  );

  app.delete(
    "/api/projects/:projectId/report-annotations/:annotationId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, annotationId } = req.params as {
        projectId: string;
        annotationId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      return ctx.dispatcherService.deleteReportAnnotation(
        projectId,
        annotationId,
      );
    },
  );

  app.get(
    "/api/evolution/proposals",
    { preHandler: userGuard },
    async (req) => {
      const query = (req.query ?? {}) as { projectId?: string; status?: string };
      const allowed = ctx.authService.getAccessibleProjectIds(req.authUser!);
      if (query.projectId) {
        assertProjectVisible(ctx, req.authUser!, query.projectId);
      }
      const status =
        query.status === "draft" ||
        query.status === "approved" ||
        query.status === "rejected" ||
        query.status === "all"
          ? query.status
          : "all";
      const proposals = ctx.evolutionService
        .listProposals({ projectId: query.projectId, status })
        .filter((p) => !allowed || !p.projectId || allowed.has(p.projectId));
      return { proposals };
    },
  );

  app.post(
    "/api/projects/:projectId/evolution/reflect",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(ReflectEvolutionSchema, req.body);
      const proposals = ctx.evolutionService.reflectOnTrigger({
        projectId,
        triggerKind: body?.triggerKind ?? "manual",
        sourceJobId: body?.sourceJobId,
        note: body?.note,
      });
      return { proposals };
    },
  );

  app.post(
    "/api/evolution/proposals/:proposalId/approve",
    { preHandler: userGuard },
    async (req) => {
      const { proposalId } = req.params as { proposalId: string };
      const existing = ctx.evolutionService.getProposalById(proposalId);
      if (existing?.projectId) {
        assertProjectVisible(ctx, req.authUser!, existing.projectId);
        assertUserPermission(ctx, req.authUser!, "review_approve", existing.projectId);
      } else {
        assertUserPermission(ctx, req.authUser!, "capability_manage");
      }
      const proposal = ctx.evolutionService.approveProposal(proposalId);
      return { proposal };
    },
  );

  app.post(
    "/api/evolution/proposals/:proposalId/reject",
    { preHandler: userGuard },
    async (req) => {
      const { proposalId } = req.params as { proposalId: string };
      const existing = ctx.evolutionService.getProposalById(proposalId);
      if (existing?.projectId) {
        assertProjectVisible(ctx, req.authUser!, existing.projectId);
        assertUserPermission(ctx, req.authUser!, "review_approve", existing.projectId);
      } else {
        assertUserPermission(ctx, req.authUser!, "capability_manage");
      }
      const body = validateInput(RejectEvolutionSchema, req.body);
      const proposal = ctx.evolutionService.rejectProposal(
        proposalId,
        body?.reason,
      );
      return { proposal };
    },
  );

  app.get(
    "/api/skills/health",
    { preHandler: userGuard },
    async (req) => {
      const query = (req.query ?? {}) as { projectId?: string };
      if (query.projectId) {
        assertProjectVisible(ctx, req.authUser!, query.projectId);
      }
      return { items: ctx.skillService.listSkillHealth(query.projectId) };
    },
  );

  app.get(
    "/api/skills/readiness",
    { preHandler: userGuard },
    async (req) => {
      const query = (req.query ?? {}) as { projectId?: string };
      if (query.projectId) {
        assertProjectVisible(ctx, req.authUser!, query.projectId);
        return { items: ctx.skillService.listSkillsReadiness(query.projectId) };
      }
      const visibleSkills = filterVisibleByProject(
        ctx,
        req.authUser!,
        ctx.skillService.listAllSkills(),
        (s) => s.projectId,
      );
      const visibleIds = new Set(visibleSkills.map((s) => s.id));
      return {
        items: ctx.skillService
          .listSkillsReadiness()
          .filter((item) => visibleIds.has(item.skillId)),
      };
    },
  );

  app.patch(
    "/api/skills/:skillId/status",
    { preHandler: requirePermission(ctx, "capability_manage") },
    async (req) => {
      const { skillId } = req.params as { skillId: string };
      const body = validateInput(UpdateSkillStatusSchema, req.body);
      const skill = ctx.skillService.setSkillStatus(skillId, body.status);
      return { skill };
    },
  );

  // Super Agent Harness v2 APIs
  app.get(
    "/api/projects/:projectId/harness/state",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return ctx.dispatcherService.getProjectHarnessState(projectId);
    },
  );

  app.get(
    "/api/projects/:projectId/explore/plans/:planId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, planId } = req.params as {
        projectId: string;
        planId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return ctx.dispatcherService.getExplorePlanDetail(projectId, planId);
    },
  );

  app.post(
    "/api/projects/:projectId/explore/plans/:planId/revise",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, planId } = req.params as {
        projectId: string;
        planId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(ReviseExplorePlanBodySchema, req.body);
      const result = ctx.dispatcherService.reviseExplorePlan(projectId, planId, body);
      return reply.code(202).send(result);
    },
  );

  app.patch(
    "/api/projects/:projectId/explore/plans/:planId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, planId } = req.params as {
        projectId: string;
        planId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(UpdateExplorePlanBodySchema, req.body);
      const plan = ctx.dispatcherService.updateExplorePlan(projectId, planId, body);
      return { plan };
    },
  );

  app.post(
    "/api/projects/:projectId/explore/plans/:planId/save",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, planId } = req.params as {
        projectId: string;
        planId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(SaveExplorePlanBodySchema, req.body);
      return ctx.dispatcherService.saveExplorePlan(projectId, planId, body);
    },
  );

  app.post(
    "/api/projects/:projectId/explore/plans/:planId/expand",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, planId } = req.params as {
        projectId: string;
        planId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(ExpandExplorePlanBodySchema, req.body);
      return ctx.dispatcherService.expandExplorePlan(projectId, planId, body);
    },
  );

  app.post(
    "/api/projects/:projectId/explore/plans/:planId/skip-to-dispatch",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, planId } = req.params as {
        projectId: string;
        planId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      return ctx.dispatcherService.skipExplorePlanToDispatch(projectId, planId);
    },
  );

  app.get(
    "/api/projects/:projectId/harness/hooks",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return { hooks: ctx.dispatcherService.getProjectHooks(projectId) };
    },
  );

  app.put(
    "/api/projects/:projectId/harness/hooks",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(ProjectHooksConfigSchema, req.body);
      return { hooks: ctx.dispatcherService.saveProjectHooks(projectId, body) };
    },
  );

  app.post(
    "/api/projects/:projectId/harness/hooks/rules",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(ProjectHookRuleSchema, req.body);
      return { hooks: ctx.dispatcherService.upsertProjectHookRule(projectId, body) };
    },
  );

  app.delete(
    "/api/projects/:projectId/harness/hooks/rules/:ruleId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, ruleId } = req.params as {
        projectId: string;
        ruleId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      return { hooks: ctx.dispatcherService.deleteProjectHookRule(projectId, ruleId) };
    },
  );

  app.get("/api/harness/taste-profile", { preHandler: userGuard }, async () => {
    return { profile: ctx.dispatcherService.getTasteProfile("studio") };
  });

  app.post(
    "/api/harness/taste-profile",
    { preHandler: requirePermission(ctx, "governance_manage") },
    async (req) => {
      const body = validateInput(AddTasteItemBodySchema, req.body);
      return { profile: ctx.dispatcherService.addTasteItem("studio", undefined, body) };
    },
  );

  app.patch(
    "/api/harness/taste-profile/:itemId",
    { preHandler: requirePermission(ctx, "governance_manage") },
    async (req) => {
      const { itemId } = req.params as { itemId: string };
      const body = validateInput(UpdateTasteItemBodySchema, req.body);
      return {
        profile: ctx.dispatcherService.updateTasteItem("studio", undefined, itemId, body),
      };
    },
  );

  app.delete(
    "/api/harness/taste-profile/:itemId",
    { preHandler: requirePermission(ctx, "governance_manage") },
    async (req) => {
      const { itemId } = req.params as { itemId: string };
      return {
        profile: ctx.dispatcherService.deleteTasteItem("studio", undefined, itemId),
      };
    },
  );

  app.get(
    "/api/projects/:projectId/harness/taste-profile",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return { profile: ctx.dispatcherService.getTasteProfile("project", projectId) };
    },
  );

  app.post(
    "/api/projects/:projectId/harness/taste-profile",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(AddTasteItemBodySchema, req.body);
      return { profile: ctx.dispatcherService.addTasteItem("project", projectId, body) };
    },
  );

  app.patch(
    "/api/projects/:projectId/harness/taste-profile/:itemId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId } = req.params as {
        projectId: string;
        itemId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(UpdateTasteItemBodySchema, req.body);
      return {
        profile: ctx.dispatcherService.updateTasteItem("project", projectId, itemId, body),
      };
    },
  );

  app.delete(
    "/api/projects/:projectId/harness/taste-profile/:itemId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId } = req.params as {
        projectId: string;
        itemId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      return {
        profile: ctx.dispatcherService.deleteTasteItem("project", projectId, itemId),
      };
    },
  );
}
