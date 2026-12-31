import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  bootstrapProjectWorkspace,
  detectWebPreviewDir,
  generateSafeProjectSlug,
  isEmptyOrNewDirectory,
} from "../../services/project-bootstrap-service.js";
import type Database from "better-sqlite3";
import {
  COORDINATOR_ROLE_BOUNDARY_RULES,
  DEPENDENCY_SCHEDULING_PROMPT_RULES,
  DEFAULT_MODEL_POOL_CONFIG,
  MANDATE_FIDELITY_PROMPT_RULES,
  MATRIX_CORE_CAPABILITIES,
  MAX_HOOK_CHAIN_DEPTH,
  ManualHandoffRequestSchema,
  SchedulingInteractionKindSchema,
  TrustLevelSchema,
  auditCoordinatorBoundary,
  buildDefaultSprintContract,
  buildOutputLanguageDirective,
  buildOutputLanguageReminder,
  buildWorkerTaskReportPromptSection,
  classifyIntentLane,
  compileExplorePlanRevisionPrompt,
  composeWorkerDirectMessageWithQuotes,
  deriveEffectiveTextWithQuotes,
  detectStandingWorkflowRuleIntent,
  extractChatQuotesFromPayload,
  formatChatQuotesForPrompt,
  formatCoordinatorBoundaryRejection,
  formatSprintContractPromptSection,
  groupTasksForExpansion,
  hasSendableChatQuoteContent,
  inferBuiltinModelProfile,
  isExplorePlanConverted,
  isModelSelectedInPool,
  isTargetAllowedByPool,
  modelTierToLegacyTier,
  normalizeActivityRoutingConfig,
  normalizeCapabilityPoolsConfig,
  normalizeDispatchDecisionReply,
  normalizeModelCatalogOverrides,
  normalizeModelFallbackPolicy,
  normalizeModelPoolConfig,
  normalizeOutputLanguage,
  normalizeProductDecisionCard,
  normalizeTaskTypeRoutingConfig,
  resolveEntryRoleTier,
  resolveEntrySupportedCapabilities,
  resolveLaneExecutionPolicy,
  resolveModelPoolDispatch,
  type BlindReviewResult,
  type ChatInteractionMode,
  type ChatQuote,
  type CreativeReportCardPayload,
  type DependencyBlockedUpstream,
  type DispatchActivityId,
  type DispatchDecisionRecord,
  type DispatchPreset,
  type DispatchRequest,
  type ExploreOpenQuestion,
  type ExplorePlan,
  type ForceReleaseDependenciesRequest,
  type GlobalCoordCreateProjectArgs,
  type GlobalCoordReadHistoryArgs,
  type GlobalCoordStarterGenre,
  type GlobalRouteDecisionItem,
  type IntentClassificationResult,
  type IntentLane,
  type ManualHandoffRequest,
  type ModelCapabilityId,
  type ModelCatalogOverrides,
  type ModelFallbackPolicy,
  type ModelPoolConfig,
  type ModelSwitchMode,
  type NormalizedActivityRoutingConfig,
  type NormalizedCapabilityPoolsConfig,
  type OutputLanguage,
  type PendingCoordinatorSwitch,
  type ProducerUtterance,
  type ProjectEngineType,
  type QuotaPoolCooldown,
  type ResolveDispatchDecisionInput,
  type SchedulingInteraction,
  type SchedulingTaskType,
  SchedulingTaskTypeSchema,
  type SprintContract,
  type StandingRuleProposal,
  type SubscriptionUsageSummary,
  type TaskDifficulty,
  type TaskTypeRoutingRule,
  type TrustLevel,
  type UpdateTicketDependenciesRequest,
  type WorkerSessionSummary,
  type WorkerStreamEntry,
} from "@gamestudio/protocol";
import type { ServerConfig } from "../../config.js";
import {
  DispatchAttachmentService,
  formatDispatchAttachmentSummary,
} from "../../services/dispatch-attachment-service.js";
import { recordExecutionEvent } from "../../services/execution-trace-service.js";
import { ServiceError } from "../../services/json-helpers.js";
import { resolveProjectWorkspaceRoot } from "../../services/project-knowledge-service.js";
import {
  resolveLedgerFileCandidates,
  resolveUnboundProjectScratchDir,
} from "../../services/gamestudio-paths.js";
import type { ProjectService } from "../../services/project-service.js";
import { ReportAnnotationService } from "../../services/report-annotation-service.js";
import { TaskReportService } from "../../services/task-report-service.js";
import {
  materializeAndCompileProgressiveSkills,
  resolveWorkerRouting,
  selectSkillsForWorker,
} from "../../services/routing-and-skills-service.js";
import type { EvolutionService } from "../../services/evolution-service.js";
import { runDeterministicPostGateAsync } from "../../services/durable-execution-service.js";
import type { SkillService } from "../../services/skill-service.js";
import { SuperAgentHarnessService } from "../../services/super-agent-harness-service.js";
import { resolveProviderFailoverProfile } from "../acp-provider-registry.js";
import { AcpProviderStreamError } from "../acp-client.js";
import { AcpRuntimeDriver } from "../acp-runtime-driver.js";
import {
  isParallelResearchTicket,
  isUnitySafeParallelTicket,
  requiresUnityEditorExclusiveSerial,
} from "../concurrency-policy.js";
import {
  buildBlindReviewPrompt,
  buildConsultPrompt,
  parseBlindReviewResponse,
  selectConsultPeer,
  selectDelegateTarget,
  selectHeterogeneousReviewer,
} from "../cross-cli-collaboration.js";
import {
  extractDecisionTicketId,
  isDependencyDecisionPayload,
  isMergeQueueDecisionPayload,
  reconcileStaleDecisionCards,
  supersedePendingDecisionCards,
} from "../decision-card-lifecycle.js";
import type { DependencyEvalAction } from "../dependency-manager.js";
import { EffectLaterError, EffectShutdownAbortError, EffectsQueue } from "../effects-queue.js";
import {
  RecoveryTracker,
  classifyFailure,
  createDefaultConnectivityProbe,
  evaluateRecoveryDecision,
  formatActionableProviderError,
  isFreeModelQuotaError,
  parseQuotaResetHint,
  type ConnectivityProbe,
} from "../failure-recovery.js";
import {
  COORDINATOR_INTERACTION_TICKET_ID,
  buildCoordinatorHandoffContext,
  buildCoordinatorHistoryContext,
  collectWorktreeGitSnapshot,
  attachTargetAssignmentToInteraction,
  buildHighFidelityHandoffContext,
  listTicketInteractions as listTicketInteractionsFromDb,
  recordSchedulingInteraction,
  type CoordinatorHandoffMessage,
} from "../handoff-context.js";
import {
  CapabilityDispatchResolver,
  buildEffectiveModelCatalog,
  resolveEffectiveDispatchSettings,
  type EffectiveModelCatalogResult,
} from "../capability-dispatch.js";
import {
  ImageGenCapabilityRegistry,
  buildImageGenExecutionContractPrompt,
  buildVideoGenExecutionContractPrompt,
  type ImageGenCapabilityProvider,
} from "../image-gen-providers.js";
import {
  collectConsultVisualAttachments,
  collectReviewVisualAttachments,
} from "../visual-review-attachments.js";
import {
  DEFAULT_MAX_HANDOFF_HOPS,
  ModelFailoverResolver,
  QuotaCooldownRegistry,
  resolveModelSwitchMode,
  type FailoverResolutionResult,
} from "../model-failover.js";
import {
  MergeQueueService,
  type IntegratorContext,
  type IntegratorModelInfo,
  type IntegratorResult,
  type MergeStageProgressEvent,
} from "../merge-queue-service.js";
import { resolveIntegratorTarget } from "../merge-escalation-router.js";
import { buildMergeConflictBrief } from "../merge-conflict-brief.js";
import {
  EXPLORER_SANDBOX_POLICY,
  INTEGRATOR_SANDBOX_POLICY,
  PEER_READONLY_SANDBOX_POLICY,
  STUDIO_GLOBAL_COORD_KEY,
  WORKER_SANDBOX_POLICY,
  resolveMcpServerName,
  type AgentRuntimeDriver,
  type DiscoveredProviderInfo,
  type DriverUpdateEvent,
  type PromptImageInput,
  type RuntimeStatus,
} from "../runtime-driver.js";
import {
  ensureGlobalThreadRow,
  insertGlobalDispatchMessage,
  matchMentionedProjectsInText,
  maybeSynthesizeGlobalOutcomeCard,
  mirrorProjectDecisionCardToGlobal,
  readLedgerExcerptReadOnly,
  reconcileGlobalDecisionCards,
  refreshGlobalCapsuleMessage,
  supersedePendingGlobalDecisionCards,
  syncGlobalThreadState,
} from "../global-dispatch-helpers.js";
import { SchedulingEngine } from "../scheduling-engine.js";
import {
  SchedulingMcpGateway,
  appendPluginMcpPromptHints,
  type SchedulingMcpCallbacks,
} from "../scheduling-mcp-gateway.js";
import type {
  MergeQueueItem,
  SchedulingInput,
  SchedulingTicket,
  TicketStatus,
  WorkerLiveActivity,
  WorkspaceMode,
} from "../types.js";
import type {
  OrgDecisionActor,
  OrgLifecycleHooks,
  OrgMessageAuthor,
} from "../../org/org-hooks.js";
import { WorkerActivityTracker } from "../worker-activity-tracker.js";
import { WorkerSlots } from "../worker-slots.js";
import { WorkerStreamStore } from "../worker-stream-store.js";
import { WorktreeManager } from "../worktree-manager.js";
import {
  cleanupTicketRuntimeState,
  type OrchestratorHost,
} from "./state.js";
import {
  countChangedFilesForTicketMergeAsync,
  describeCoordinatorLiveUpdate,
  extractGlobalDecisionReplyFromRow,
  formatActionableCoordinatorStartupError,
  isCoordinatorStartupFailure,
  isCoordinatorToolErrorUpdate,
  mapTicketStatusToJobStatus,
  newId,
  parseJsonObjectSafe,
  parseJsonStringArraySafe,
  pickFallbackCoordinatorProvider,
  readConstraintsReadOnly,
  shouldEnableStartupWarmup,
} from "./git-helpers.js";
import type {
  ActiveCoordinatorRunState,
  CoordinatorHandoffBriefRecord,
  DispatchMessageReceipt,
  SettingsUpdateSummary,
  StudioSettingsSnapshot,
  WorkerLiveLogEntry,
} from "./types.js";


export function readSettingsSnapshot(host: OrchestratorHost): StudioSettingsSnapshot {
  const row = host.deps.db
    .prepare("SELECT * FROM studio_settings WHERE id = 'default'")
    .get() as Record<string, unknown> | undefined;
  let parsedTaskRouting: unknown = {};
  if (typeof row?.task_routing_json === "string" && row.task_routing_json.trim()) {
    try {
      parsedTaskRouting = JSON.parse(row.task_routing_json);
    } catch {
      parsedTaskRouting = {};
    }
  }
  let parsedFallbackPolicy: unknown = {};
  if (
    typeof row?.model_fallback_policy_json === "string" &&
    row.model_fallback_policy_json.trim()
  ) {
    try {
      parsedFallbackPolicy = JSON.parse(row.model_fallback_policy_json);
    } catch {
      parsedFallbackPolicy = {};
    }
  }
  const parseJsonCol = (col: unknown): Record<string, unknown> => {
    if (typeof col === "string" && col.trim()) {
      try {
        const parsed = JSON.parse(col) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        return {};
      }
    }
    return {};
  };
  const dispatcherAgent =
    typeof row?.dispatcher_agent === "string" && row.dispatcher_agent.trim()
      ? row.dispatcher_agent.trim()
      : "opencode2";
  const dispatcherModel =
    typeof row?.dispatcher_model === "string" ? row.dispatcher_model.trim() : "";
  const dispatcherEffort =
    typeof row?.dispatcher_effort === "string" ? row.dispatcher_effort.trim() : "";
  const workerAgent =
    typeof row?.worker_agent === "string" && row.worker_agent.trim()
      ? row.worker_agent.trim()
      : "antigravity";
  const workerModel =
    typeof row?.worker_model === "string" ? row.worker_model.trim() : "";
  const workerEffort =
    typeof row?.worker_effort === "string" ? row.worker_effort.trim() : "";
  const tierT1Model =
    typeof row?.tier_t1_model === "string" ? row.tier_t1_model.trim() : "";
  const tierT2Model =
    typeof row?.tier_t2_model === "string" ? row.tier_t2_model.trim() : "";
  const tierT3Model =
    typeof row?.tier_t3_model === "string" ? row.tier_t3_model.trim() : "";
  const taskRouting = normalizeTaskTypeRoutingConfig(parsedTaskRouting);
  const modelFallbackPolicy = normalizeModelFallbackPolicy(parsedFallbackPolicy);
  const dispatchPreset: DispatchPreset =
    row?.dispatch_preset === "quality" ||
    row?.dispatch_preset === "economy" ||
    row?.dispatch_preset === "custom"
      ? row.dispatch_preset
      : "balanced";
  const schemaVersion: 1 | 2 | 3 =
    row?.dispatch_schema_version === 3
      ? 3
      : row?.dispatch_schema_version === 2
        ? 2
        : 1;
  const effectiveV2 = resolveEffectiveDispatchSettings({
    dispatchSchemaVersion: schemaVersion,
    dispatchPreset,
    modelCatalogOverrides: normalizeModelCatalogOverrides(
      parseJsonCol(row?.model_catalog_overrides_json),
    ),
    capabilityPools: normalizeCapabilityPoolsConfig(
      parseJsonCol(row?.capability_pools_json),
    ),
    activityRouting: normalizeActivityRoutingConfig(
      parseJsonCol(row?.activity_routing_json),
      dispatchPreset,
    ),
    modelPool:
      schemaVersion === 3
        ? normalizeModelPoolConfig(parseJsonCol(row?.model_pool_json))
        : undefined,
    dispatcherAgent,
    dispatcherModel,
    dispatcherEffort,
    workerAgent,
    workerModel,
    workerEffort,
    tierT1Model,
    tierT2Model,
    tierT3Model,
    taskRouting,
    modelFallbackPolicy,
  });
  return {
    dispatcherAgent,
    dispatcherModel,
    dispatcherEffort,
    workerAgent,
    workerModel,
    workerEffort,
    outputLanguage: normalizeOutputLanguage(row?.output_language),
    trustLevel: (() => {
      const parsed = TrustLevelSchema.safeParse(row?.trust_level);
      return parsed.success ? parsed.data : "key_decisions";
    })(),
    tierT1Model,
    tierT2Model,
    tierT3Model,
    taskRouting,
    modelFallbackPolicy,
    dispatchSchemaVersion: effectiveV2.dispatchSchemaVersion,
    dispatchPreset: effectiveV2.dispatchPreset,
    modelCatalogOverrides: effectiveV2.modelCatalogOverrides,
    capabilityPools: effectiveV2.capabilityPools,
    activityRouting: effectiveV2.activityRouting,
    modelPool: effectiveV2.modelPool ?? DEFAULT_MODEL_POOL_CONFIG,
    maxConcurrentWorkers: Math.max(
      1,
      Number(row?.max_concurrent_workers ?? 3) || 3,
    ),
    maxAutoHealRounds:
      row?.max_auto_heal_rounds === undefined ||
      row?.max_auto_heal_rounds === null
        ? 2
        : Math.max(0, Math.min(10, Number(row.max_auto_heal_rounds))),
    mergeAutoL0: row?.merge_auto_l0 !== 0,
    mergeStrategy: row?.merge_strategy === "squash" ? "squash" : "no_ff",
  };
}

export async function createProjectForGlobalCoordinator(
  host: OrchestratorHost,
  
  input: Pick<
    GlobalCoordCreateProjectArgs,
    "name" | "idea" | "engineType" | "genre" | "artStyle" | "localPath" | "autoStart"
  >,
  authorUserId: string | null,
): Promise<{
  projectId: string;
  name: string;
  slug: string;
  engineType: ProjectEngineType;
  workspacePath: string | null;
  autoStarted: boolean;
}> {
  const resolvedUserId = authorUserId?.trim() || "admin";
  if (host.state.projectCreator) {
    const res = await host.state.projectCreator(
      {
        name: input.name,
        idea: input.idea,
        engineType: input.engineType ?? "web",
        genre: input.genre,
        artStyle: input.artStyle,
        localPath: input.localPath,
        autoStart: input.autoStart === true,
      },
      resolvedUserId,
    );
    const project = host.deps.projectService.requireProjectById(res.projectId);
    return {
      projectId: project.id,
      name: project.name,
      slug: project.slug,
      engineType: project.engineType,
      workspacePath: host.resolveProjectRoot(project.id),
      autoStarted: Boolean(res.userMessage),
    };
  }

  const slug = generateSafeProjectSlug(input.name, (candidate) =>
    Boolean(host.deps.projectService.getProjectBySlug(candidate)),
  );
  const workspacePath = input.localPath?.trim()
    ? path.resolve(input.localPath.trim())
    : path.join(host.deps.config.dataDir, "games", slug);
  const engineType = input.engineType ?? "web";
  const isEmptyOrNewDir = isEmptyOrNewDirectory(workspacePath);
  let resolvedWorkspacePath = workspacePath;
  let starterWebDir: string | undefined;
  if (!input.localPath?.trim() || isEmptyOrNewDir) {
    const boot = bootstrapProjectWorkspace({
      workspacePath,
      projectName: input.name.trim(),
      idea: input.idea.trim(),
      engineType,
      ensureGit: true,
    });
    resolvedWorkspacePath = boot.workspacePath;
    starterWebDir = boot.starterWebDir;
  } else {
    fs.mkdirSync(workspacePath, { recursive: true });
    const isExistingGitRepo = fs.existsSync(path.join(workspacePath, ".git"));
    if (
      !isExistingGitRepo &&
      !fs.existsSync(path.join(workspacePath, "README.md"))
    ) {
      fs.writeFileSync(
        path.join(workspacePath, "README.md"),
        `# ${input.name.trim()}\n\n${input.idea.trim()}\n`,
        "utf8",
      );
    }
    starterWebDir =
      engineType === "web"
        ? (detectWebPreviewDir(workspacePath) ?? undefined)
        : undefined;
  }
  const project = host.deps.projectService.createProject({
    slug,
    name: input.name.trim(),
    description: input.idea.trim().slice(0, 240),
    engineType,
    ...(starterWebDir ? { settings: { starterWebDir } } : {}),
  });
  host.ensureThreadRow(project.id);
  host.deps.db
    .prepare(
      `UPDATE project_dispatch_threads
       SET orca_repo_path = ?, active_goal = ?, updated_at = ?
       WHERE project_id = ?`,
    )
    .run(resolvedWorkspacePath, input.idea.trim(), Date.now(), project.id);
  return {
    projectId: project.id,
    name: project.name,
    slug: project.slug,
    engineType: project.engineType,
    workspacePath: resolvedWorkspacePath,
    autoStarted: false,
  };
}

export function listQuotaCooldowns(host: OrchestratorHost): QuotaPoolCooldown[] {
  return host.quotaCooldowns.listActiveCooldowns();
}

export function clearQuotaCooldown(
  host: OrchestratorHost,
  poolKey: string): boolean {
  return host.quotaCooldowns.clearCooldown(poolKey);
}

export function listTicketInteractions(
  host: OrchestratorHost,
  ticketId: string): SchedulingInteraction[] {
  return listTicketInteractionsFromDb(host.deps.db, ticketId);
}

export async function resolveEffectiveModelId(
  host: OrchestratorHost,
  
  providerId: string,
  explicitModelId: string | null | undefined,
): Promise<string | null> {
  const trimmed = (explicitModelId ?? "").trim();
  if (trimmed) return trimmed;
  if (host.driver.getCachedProviders) {
    const cached = host.driver.getCachedProviders();
    const found = cached?.find((p) => p.id === providerId);
    return found?.defaultModelId?.trim() || null;
  }
  const providers = await host.driver.listProviders(false).catch(() => []);
  const found = providers.find((p) => p.id === providerId);
  return found?.defaultModelId?.trim() || null;
}

export function extractPoolIdForTarget(
  host: OrchestratorHost,
  
  providerId: string,
  modelId: string | null | undefined,
  errorText?: string | null,
): string {
  const desc = host.driver.getProviderDescriptor?.(providerId) ?? null;
  return resolveProviderFailoverProfile(desc, providerId).extractPoolId(
    modelId,
    errorText,
  );
}

export async function getPoolCooldownForTarget(
  host: OrchestratorHost,
  
  providerId: string,
  modelId: string | null | undefined,
  settings: StudioSettingsSnapshot,
): Promise<QuotaPoolCooldown | null> {
  if (!settings.modelFallbackPolicy.enabled) return null;
  const effectiveModel = await host.resolveEffectiveModelId(providerId, modelId);
  const profile = resolveProviderFailoverProfile(
    host.driver.getProviderDescriptor?.(providerId) ?? null,
    providerId,
  );
  const poolId = profile.extractPoolId(effectiveModel);
  const persisted = host.quotaCooldowns.isPoolCooled(providerId, poolId);
  if (persisted) return persisted;
  if (!host.state.usageSummaryProvider) return null;
  const summary = await host.state.usageSummaryProvider().catch(() => null);
  return host.quotaCooldowns.checkLiveUsageBuffer(
    providerId,
    poolId,
    summary,
    settings.modelFallbackPolicy.safetyBufferPercent,
    profile,
    effectiveModel,
  );
}

export function collectTicketVisitedPools(
  host: OrchestratorHost,
  ticketId: string): {
  visitedPools: Set<string>;
  handoffCount: number;
} {
  const interactions = listTicketInteractionsFromDb(host.deps.db, ticketId).filter(
    (x) => x.kind === "handoff",
  );
  const visitedPools = new Set<string>();
  for (const inter of interactions) {
    const fromPool = host.extractPoolIdForTarget(
      inter.fromProviderId,
      inter.fromModelId,
    );
    visitedPools.add(
      host.quotaCooldowns.buildPoolKey(inter.fromProviderId, fromPool),
    );
    const toPool = host.extractPoolIdForTarget(
      inter.toProviderId,
      inter.toModelId,
    );
    visitedPools.add(
      host.quotaCooldowns.buildPoolKey(inter.toProviderId, toPool),
    );
  }
  return { visitedPools, handoffCount: interactions.length };
}

export function registerImageGenProvider(
  host: OrchestratorHost,
  provider: ImageGenCapabilityProvider): () => void {
  return host.imageGenRegistry.register(provider);
}

export function augmentProvidersWithCapabilities(
  host: OrchestratorHost,
  
  providers: ReadonlyArray<DiscoveredProviderInfo>,
): DiscoveredProviderInfo[] {
  return host.imageGenRegistry.augmentProviders(providers);
}

export function collectTicketTriggerIds(
  host: OrchestratorHost,
  
  ticket: Pick<SchedulingTicket, "id" | "originMessageId">,
  extraTriggerIds?: ReadonlyArray<string | null | undefined>,
): string[] {
  const ids = new Set<string>();
  if (ticket.originMessageId?.trim()) {
    ids.add(ticket.originMessageId.trim());
  }
  for (const extra of extraTriggerIds ?? []) {
    if (extra?.trim()) ids.add(extra.trim());
  }
  try {
    const rows = host.deps.db
      .prepare("SELECT trigger_id FROM scheduling_inputs WHERE ticket_id = ?")
      .all(ticket.id) as Array<{ trigger_id: string }>;
    for (const row of rows) {
      if (row.trigger_id?.trim()) ids.add(row.trigger_id.trim());
    }
  } catch {
    // ignore if table unavailable in minimal test fixtures
  }
  return Array.from(ids);
}

export async function resolveCapabilityDispatch(
  host: OrchestratorHost,
  input: {
  request: DispatchRequest;
  settings?: StudioSettingsSnapshot;
  extraCooledPools?: ReadonlySet<string>;
  dailyBudgetExceeded?: boolean;
  forceRefreshProviders?: boolean;
  modelPoolOverride?: ModelPoolConfig;
}): Promise<DispatchDecisionRecord> {
  const settings = input.settings ?? host.readSettingsSnapshot();
  const rawProviders =
    !input.forceRefreshProviders && host.driver.getCachedProviders
      ? host.driver.getCachedProviders() ??
        (await host.driver.listProviders(false).catch(() => []))
      : await host.driver.listProviders(Boolean(input.forceRefreshProviders)).catch(() => []);
  host.state.lastKnownProviders = rawProviders;
  const providers = host.augmentProvidersWithCapabilities(rawProviders);
  const profilesByProvider = new Map<
    string,
    ReturnType<typeof resolveProviderFailoverProfile>
  >();
  if (input.request.currentTarget?.providerId) {
    const pid = input.request.currentTarget.providerId;
    profilesByProvider.set(
      pid,
      resolveProviderFailoverProfile(
        host.driver.getProviderDescriptor?.(pid) ?? null,
        pid,
      ),
    );
  }
  for (const prov of providers) {
    profilesByProvider.set(
      prov.id,
      resolveProviderFailoverProfile(
        host.driver.getProviderDescriptor?.(prov.id) ?? null,
        prov.id,
      ),
    );
  }
  const usageSummary = host.state.usageSummaryProvider
    ? await host.state.usageSummaryProvider().catch(() => null)
    : null;
  const effectiveV2 = resolveEffectiveDispatchSettings(settings, providers);
  const useModelPool =
    input.modelPoolOverride !== undefined ||
    settings.dispatchSchemaVersion === 3 ||
    (input.request.activity === undefined &&
      Array.isArray(input.request.requiredTags) &&
      input.request.requiredTags.length > 0);
  return host.capabilityDispatchResolver.resolve(input.request, {
    providers,
    profilesByProvider,
    cooldowns: host.quotaCooldowns,
    extraCooledPools: input.extraCooledPools,
    usageSummary,
    dailyBudgetExceeded: input.dailyBudgetExceeded,
    policy: settings.modelFallbackPolicy,
    capabilityPools: effectiveV2.capabilityPools,
    activityRouting: effectiveV2.activityRouting,
    catalogOverrides: effectiveV2.modelCatalogOverrides,
    ...(useModelPool
      ? {
          modelPool:
            input.modelPoolOverride ??
            (settings.dispatchSchemaVersion === 3
              ? settings.modelPool
              : effectiveV2.modelPool ?? DEFAULT_MODEL_POOL_CONFIG),
        }
      : {}),
    imageGenRegistry: host.imageGenRegistry,
    maxHandoffHops: DEFAULT_MAX_HANDOFF_HOPS,
  });
}

export async function resolveFailoverForTarget(
  host: OrchestratorHost,
  input: {
  currentProviderId: string;
  currentModelId: string | null;
  currentEffort?: string | null;
  activity?: DispatchActivityId;
  difficulty?: TaskDifficulty;
  requiredCapabilities?: ModelCapabilityId[];
  hasImages?: boolean;
  taskType: SchedulingTaskType;
  ticketModelTier?: "t1" | "t2" | "t3" | null;
  settings: StudioSettingsSnapshot;
  visitedPools?: ReadonlySet<string>;
  handoffCount?: number;
}): Promise<FailoverResolutionResult & { dispatchDecision?: DispatchDecisionRecord }> {
  const activity: DispatchActivityId =
    input.activity ??
    (input.taskType === "design"
      ? "explore_decide"
      : input.taskType === "frontend_ui"
        ? "ui_visual"
        : input.taskType === "qa_verify"
          ? "verify_review"
          : input.taskType === "docs_ops"
            ? "quick_assist"
            : input.taskType === "integration"
              ? "merge_resolve"
              : input.taskType === "art_audio"
                ? "image_create"
                : "code_build");
  const currentIsFreeTier = Boolean(
    input.currentModelId?.trim() &&
      inferBuiltinModelProfile(input.currentModelId.trim()).defaultTier === "free",
  );
  const difficulty: TaskDifficulty =
    input.difficulty ??
    (input.ticketModelTier === "t3"
      ? "high"
      : input.ticketModelTier === "t1"
        ? "low"
        : input.activity === "dispatch_coordinate" && currentIsFreeTier
          ? "low"
          : "medium");
  const decision = await host.resolveCapabilityDispatch({
    settings: input.settings,
    request: {
      activity,
      difficulty,
      ...(input.requiredCapabilities && input.requiredCapabilities.length > 0
        ? { requiredCapabilities: input.requiredCapabilities }
        : {}),
      phase: "quota_failover",
      currentTarget: {
        providerId: input.currentProviderId,
        modelId: input.currentModelId,
        effort: input.currentEffort ?? null,
      },
      visitedPools: input.visitedPools,
      handoffCount: input.handoffCount,
      contextHints: {
        ...(input.hasImages ? { hasImages: true } : {}),
      },
    },
  });
  if (decision.resolved && decision.selected) {
    return {
      switched: true,
      mode: decision.selected.switchMode ?? "cross_cli_handoff",
      source:
        decision.selectionSource === "same_cli_same_model_pool"
          ? "same_cli_same_model"
          : decision.selectionSource === "cross_cli_same_model"
            ? "cross_cli_same_model"
            : "global_fallback",
      providerId: decision.selected.providerId,
      modelId: decision.selected.modelId,
      modelEffort: decision.selected.effort,
      modelTier: modelTierToLegacyTier(decision.selected.effectiveTier),
      poolKey: decision.selected.poolKey,
      requiredTier: modelTierToLegacyTier(decision.effectiveRequirement.minTier),
      skippedCandidates: [],
      dispatchDecision: decision,
    };
  }
  return {
    switched: false,
    stopReason: !input.settings.modelFallbackPolicy.enabled
      ? "disabled"
      : (input.handoffCount ?? 0) >= DEFAULT_MAX_HANDOFF_HOPS
        ? "max_hops_reached"
        : "no_qualified_candidate",
    requiredTier: modelTierToLegacyTier(decision.effectiveRequirement.minTier),
    skippedCandidates: [],
    userMessage: decision.reasonSummary,
    dispatchDecision: decision,
  };
}

export function getQuotaCooldownRegistry(host: OrchestratorHost): QuotaCooldownRegistry {
  return host.quotaCooldowns;
}

export function assertSelectedModelOrThrow(
  host: OrchestratorHost,
  
  providerId: string | null | undefined,
  modelId?: string | null,
): void {
  const settings = host.readSettingsSnapshot();
  if (settings.dispatchSchemaVersion !== 3) return;
  let resolvedProvider = (providerId ?? "").trim();
  const cleanModel = (modelId ?? "").trim();
  if (!resolvedProvider && cleanModel) {
    const matched = new Set(
      settings.modelPool.entries
        .filter((e) => e.modelId.trim().toLowerCase() === cleanModel.toLowerCase())
        .map((e) => e.providerId.trim()),
    );
    if (matched.size === 1) {
      resolvedProvider = Array.from(matched)[0]!;
    }
  }
  if (!isTargetAllowedByPool(settings.modelPool, resolvedProvider, modelId)) {
    const selected = settings.modelPool.entries.map(
      (e) => `${e.providerId}/${e.modelId}`,
    );
    const targetLabel = cleanModel
      ? `${resolvedProvider || providerId || ""}/${cleanModel}`
      : resolvedProvider || providerId || "";
    throw new ServiceError(
      `模型 '${targetLabel}' 不在已选「我的模型」矩阵中。当前已选模型：${selected.join(", ") || "(空)"}`,
      400,
      "MODEL_NOT_SELECTED",
    );
  }
}

export function validateDispatchTargetAndTags(
  host: OrchestratorHost,
  input: {
  providerId?: string | null;
  modelId?: string | null;
  requiredTags?: ReadonlyArray<ModelCapabilityId>;
  requiredCapabilities?: ReadonlyArray<ModelCapabilityId>;
}): { ok: true } | { ok: false; code: string; message: string } {
  const settings = host.readSettingsSnapshot();
  const activeCustom = settings.modelPool.customTags.map((t) => t.id);
  const activeCustomSet = new Set(activeCustom);
  const allTags = [...(input.requiredTags ?? []), ...(input.requiredCapabilities ?? [])];
  for (const tag of allTags) {
    if (tag.startsWith("custom:") && !activeCustomSet.has(tag)) {
      return {
        ok: false,
        code: "UNKNOWN_CUSTOM_TAG",
        message: `未知自定义标签 '${tag}'。当前已定义自定义标签：${activeCustom.join(", ") || "(无)"}；核心能力列：${MATRIX_CORE_CAPABILITIES.join(", ")}`,
      };
    }
  }
  const prov = input.providerId?.trim() || "";
  const model = input.modelId?.trim() || "";
  if (settings.dispatchSchemaVersion === 3 && (prov || model)) {
    const allowed = prov
      ? isTargetAllowedByPool(settings.modelPool, prov, model)
      : settings.modelPool.entries.some(
          (e) => e.modelId.toLowerCase() === model.toLowerCase(),
        );
    if (!allowed) {
      const selected = settings.modelPool.entries.map(
        (e) => `${e.providerId}/${e.modelId}`,
      );
      const targetLabel = prov ? `${prov}${model ? `/${model}` : ""}` : model;
      return {
        ok: false,
        code: "MODEL_NOT_SELECTED",
        message: `模型 '${targetLabel}' 不在模型池中。当前已加入模型：${selected.join(", ") || "(空)"}`,
      };
    }
  }
  return { ok: true };
}

export async function getModelCatalogWithContext(
  host: OrchestratorHost,
  forceRefresh = false): Promise<{
  catalog: EffectiveModelCatalogResult;
  augmentedProviders: DiscoveredProviderInfo[];
  profilesByProvider: Map<string, ReturnType<typeof resolveProviderFailoverProfile>>;
  usageSummary: SubscriptionUsageSummary | null;
}> {
  const settings = host.readSettingsSnapshot();
  const rawProviders = await host.driver.listProviders(forceRefresh).catch(() => []);
  host.state.lastKnownProviders = rawProviders;
  const providers = host.augmentProvidersWithCapabilities(rawProviders);
  const profilesByProvider = new Map<
    string,
    ReturnType<typeof resolveProviderFailoverProfile>
  >();
  for (const p of providers) {
    profilesByProvider.set(
      p.id,
      resolveProviderFailoverProfile(
        host.driver.getProviderDescriptor?.(p.id) ?? null,
        p.id,
      ),
    );
  }
  const usageSummary = host.state.usageSummaryProvider
    ? await host.state.usageSummaryProvider().catch(() => null)
    : null;
  // Fix v2 bug: pass augmented providers (with native_image_gen from ImageGenCapabilityRegistry)
  const catalog = buildEffectiveModelCatalog({
    providers,
    profilesByProvider,
    catalogOverrides: settings.modelCatalogOverrides,
    imageGenRegistry: host.imageGenRegistry,
  });
  return { catalog, augmentedProviders: providers, profilesByProvider, usageSummary };
}

export async function getModelCatalog(
  host: OrchestratorHost,
  forceRefresh = false): Promise<EffectiveModelCatalogResult> {
  const { catalog } = await host.getModelCatalogWithContext(forceRefresh);
  return catalog;
}

export async function simulateDispatch(
  host: OrchestratorHost,
  
  request: DispatchRequest,
  options?: {
    simulateCooledPools?: string[];
    dailyBudgetExceeded?: boolean;
    modelPoolOverride?: ModelPoolConfig;
  },
): Promise<DispatchDecisionRecord> {
  return host.resolveCapabilityDispatch({
    request,
    extraCooledPools: options?.simulateCooledPools
      ? new Set(options.simulateCooledPools)
      : undefined,
    dailyBudgetExceeded: options?.dailyBudgetExceeded,
    modelPoolOverride: options?.modelPoolOverride,
  });
}

export function recordAndAnnounceWorkerHandoff(
  host: OrchestratorHost,
  input: {
  ticket: SchedulingTicket;
  fromAssignmentId: string | null;
  fromProviderId: string;
  fromModelId: string | null;
  toProviderId: string;
  toModelId: string;
  toTier: "t1" | "t2" | "t3";
  reason: string;
  detailText: string;
  dispatchDecision?: DispatchDecisionRecord | null;
}): SchedulingInteraction {
  const entries = host.workerStreams.listEntries(input.ticket.id, { limit: 1 });
  const latestEntry = host.deps.db
    .prepare(
      "SELECT COALESCE(MAX(seq), 0) AS max_seq FROM worker_stream_entries WHERE ticket_id = ?",
    )
    .get(input.ticket.id) as { max_seq: number } | undefined;
  const fromSeq = latestEntry?.max_seq ?? (entries.length > 0 ? entries[entries.length - 1]!.seq : 0);
  const inter = recordSchedulingInteraction(host.deps.db, {
    projectId: input.ticket.projectId,
    ticketId: input.ticket.id,
    kind: "handoff",
    fromAssignmentId: input.fromAssignmentId,
    fromProviderId: input.fromProviderId,
    fromModelId: input.fromModelId,
    toProviderId: input.toProviderId,
    toModelId: input.toModelId,
    fromSeq,
    toSeq: fromSeq,
    reason: input.reason,
    summary: { detailText: input.detailText },
  });
  host.workerStreams.recordSystemEvent({
    projectId: input.ticket.projectId,
    ticketId: input.ticket.id,
    assignmentId: input.fromAssignmentId,
    subject: "handoff",
    body: input.detailText,
  });
  recordExecutionEvent(host.deps.db, {
    projectId: input.ticket.projectId,
    capsuleMessageId: host.getTicketCapsuleId(input.ticket.id),
    jobId: input.ticket.id,
    kind: "worker_handoff",
    fromNodeId: `worker:${input.ticket.id}`,
    toNodeId: `peer:${input.ticket.id}:${input.toProviderId}`,
    actorRole: input.ticket.roleLabel,
    agentId: input.toProviderId,
    modelId: input.toModelId,
    effectiveModelLabel: input.toModelId,
    modelTier: input.toTier,
    title: `额度上限自动交接：${input.ticket.title}`,
    detailMd: input.detailText.slice(0, 320),
    status: "queued",
    ...(input.dispatchDecision
      ? { payload: { dispatchDecision: input.dispatchDecision } }
      : {}),
  });
  return inter;
}

export async function runPeerReadOnlyTurn(
  host: OrchestratorHost,
  input: {
  projectId: string;
  ticket: SchedulingTicket;
  providerId: string;
  modelId: string | null;
  modelEffort?: string | null;
  prompt: string;
  images?: PromptImageInput[];
  cwd: string;
}): Promise<string> {
  const peerToken = host.mcpGateway.issueToken({
    role: "peer",
    projectId: input.projectId,
    ticketId: input.ticket.id,
    assignmentId: input.ticket.activeAssignmentId ?? undefined,
  });
  const mcpHttpUrl = host.mcpGateway.getHttpMcpUrl(peerToken);
  const timeoutMs = host.deps.consultTimeoutMs ?? 120_000;
  let peerSessionId: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  try {
    const turnPromise = host.driver.startSession({
      projectId: input.projectId,
      role: "peer",
      providerId: input.providerId,
      modelId: input.modelId,
      ...(input.modelEffort ? { modelEffort: input.modelEffort } : {}),
      cwd: input.cwd,
      ticketId: input.ticket.id,
      assignmentId: input.ticket.activeAssignmentId ?? undefined,
      initialPrompt: input.prompt,
      ...(input.images && input.images.length > 0 ? { images: input.images } : {}),
      mcpToken: peerToken,
      mcpHttpUrl,
      sandboxPolicy: {
        ...PEER_READONLY_SANDBOX_POLICY,
        allowedWorkspaceRoot: input.cwd,
        ...(input.images && input.images.length > 0
          ? { allowedReadOnlyPaths: input.images.map((img) => img.absPath) }
          : {}),
      },
      onSessionCreated: (sid) => {
        peerSessionId = sid;
      },
    });
    const handle = await Promise.race([
      turnPromise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Peer session timed out after ${timeoutMs}ms`));
        }, timeoutMs);
        timer.unref?.();
      }),
    ]);
    peerSessionId = peerSessionId ?? handle.sessionId;
    return handle.text;
  } finally {
    if (timer) clearTimeout(timer);
    if (peerSessionId) {
      await host.driver.stopSession(peerSessionId).catch(() => undefined);
    }
    host.mcpGateway.revokeToken(peerToken);
  }
}

export async function buildCollaborationContext(
  host: OrchestratorHost,
  ticket: SchedulingTicket) {
  const settings = host.readSettingsSnapshot();
  const rawProviders = await host.driver.listProviders(false).catch(() => []);
  host.state.lastKnownProviders = rawProviders;
  const providers = host.augmentProvidersWithCapabilities(rawProviders);
  const profilesByProvider = new Map<
    string,
    ReturnType<typeof resolveProviderFailoverProfile>
  >();
  for (const p of providers) {
    profilesByProvider.set(
      p.id,
      resolveProviderFailoverProfile(
        host.driver.getProviderDescriptor?.(p.id) ?? null,
        p.id,
      ),
    );
  }
  const usageSummary = host.state.usageSummaryProvider
    ? await host.state.usageSummaryProvider().catch(() => null)
    : null;
  const cwd =
    (ticket.worktreePath && fs.existsSync(ticket.worktreePath)
      ? ticket.worktreePath
      : host.resolveProjectRoot(ticket.projectId)) ??
    resolveUnboundProjectScratchDir(host.deps.config.dataDir, ticket.projectId);
  return { settings, providers, profilesByProvider, usageSummary, cwd };
}

export async function handleWorkerConsultPeer(
  host: OrchestratorHost,
  input: {
  projectId: string;
  ticketId: string;
  assignmentId?: string;
  question: string;
  targetProviderId?: string;
  targetModelId?: string;
  targetTaskType?: SchedulingTaskType;
  targetActivity?: DispatchActivityId;
  requiredCapabilities?: ModelCapabilityId[];
  focusFiles?: string[];
  screenshotPaths?: string[];
  includeTicketImages?: boolean;
}): Promise<{
  interactionId: string;
  providerId: string;
  modelId: string | null;
  advice: string;
}> {
  const ticket = host.engine.getTicket(input.ticketId);
  if (!ticket) throw new Error(`Ticket '${input.ticketId}' not found`);
  const ctx = await host.buildCollaborationContext(ticket);
  if (!ctx.settings.modelFallbackPolicy.crossCliConsultEnabled) {
    throw new Error("跨 CLI 专家会诊功能当前已在设置中关闭");
  }
  const priorConsults = listTicketInteractionsFromDb(host.deps.db, ticket.id).filter(
    (i) => i.kind === "consult",
  );
  const maxConsults = ctx.settings.modelFallbackPolicy.maxConsultsPerTicket;
  if (priorConsults.length >= maxConsults) {
    throw new Error(`工单专家会诊次数已达上限（${maxConsults} 次）`);
  }

  const consultVisual = collectConsultVisualAttachments({
    db: host.deps.db,
    attachments: host.attachments,
    ticket,
    ticketTriggerIds: host.collectTicketTriggerIds(ticket),
    worktreeCwd: ctx.cwd,
    projectRoot: host.resolveProjectRoot(ticket.projectId),
    artifactsDir: path.resolve(host.deps.config.dataDir, "artifacts"),
    explicitScreenshotPaths: input.screenshotPaths,
    focusFiles: input.focusFiles,
    includeTicketImages: input.includeTicketImages,
    targetActivity: input.targetActivity,
    requiredCapabilities: input.requiredCapabilities,
  });

  const picked = selectConsultPeer({
    authorProviderId: ticket.providerId,
    authorModelId: ticket.modelId,
    ticketTaskType: ticket.taskType,
    ticketModelTier: ticket.modelTier,
    targetTaskType: input.targetTaskType,
    targetActivity: input.targetActivity,
    requiredCapabilities: input.requiredCapabilities,
    hasImages: consultVisual.hasImages,
    catalogOverrides: ctx.settings.modelCatalogOverrides,
    capabilityPools: ctx.settings.capabilityPools,
    activityRouting: ctx.settings.activityRouting,
    dispatchSchemaVersion: ctx.settings.dispatchSchemaVersion,
    modelPool: ctx.settings.modelPool,
    explicitTargetProviderId: input.targetProviderId,
    explicitTargetModelId: input.targetModelId,
    policy: ctx.settings.modelFallbackPolicy,
    taskRouting: ctx.settings.taskRouting,
    providers: ctx.providers,
    profilesByProvider: ctx.profilesByProvider,
    cooldowns: host.quotaCooldowns,
    usageSummary: ctx.usageSummary,
  });
  if (!picked) {
    throw new Error(
      consultVisual.hasImages || input.requiredCapabilities?.includes("vision")
        ? "当前没有具备视觉能力（vision）的可用跨 CLI 专家节点可用于会诊，未静默降级为纯文本模型"
        : "当前没有可用的健康跨 CLI 专家节点可用于会诊",
    );
  }

  const prompt = buildConsultPrompt({
    ticketId: ticket.id,
    title: ticket.title,
    mandate: ticket.mandate,
    question: input.question,
    focusFiles: input.focusFiles,
    attachedImages: consultVisual.images,
    outputLanguage: ctx.settings.outputLanguage,
  });
  const advice = await host.runPeerReadOnlyTurn({
    projectId: input.projectId,
    ticket,
    providerId: picked.providerId,
    modelId: picked.modelId || null,
    modelEffort: picked.modelEffort ?? null,
    prompt,
    images: consultVisual.images,
    cwd: ctx.cwd,
  });

  const latestSeqRow = host.deps.db
    .prepare(
      "SELECT COALESCE(MAX(seq), 0) AS max_seq FROM worker_stream_entries WHERE ticket_id = ?",
    )
    .get(ticket.id) as { max_seq: number } | undefined;
  const seq = latestSeqRow?.max_seq ?? 0;

  const inter = recordSchedulingInteraction(host.deps.db, {
    projectId: input.projectId,
    ticketId: ticket.id,
    kind: "consult",
    fromAssignmentId: input.assignmentId ?? ticket.activeAssignmentId,
    fromProviderId: ticket.providerId,
    fromModelId: ticket.modelId,
    toProviderId: picked.providerId,
    toModelId: picked.modelId || null,
    fromSeq: seq,
    toSeq: seq,
    reason: "worker_consult_peer",
    summary: {
      question: input.question.slice(0, 400),
      advicePreview: advice.slice(0, 500),
    },
  });
  host.workerStreams.recordSystemEvent({
    projectId: input.projectId,
    ticketId: ticket.id,
    assignmentId: input.assignmentId ?? ticket.activeAssignmentId,
    subject: "consult",
    body: `跨 CLI 专家会诊 [${picked.providerId}${picked.modelId ? ` / ${picked.modelId}` : ""}]：${advice.slice(0, 180)}`,
  });
  recordExecutionEvent(host.deps.db, {
    projectId: input.projectId,
    capsuleMessageId: host.getTicketCapsuleId(ticket.id),
    jobId: ticket.id,
    kind: "worker_consult",
    fromNodeId: `worker:${ticket.id}`,
    toNodeId: `peer:${ticket.id}:${picked.providerId}`,
    actorRole: "专家会诊",
    agentId: picked.providerId,
    modelId: picked.modelId || null,
    effectiveModelLabel: picked.modelId || "默认模型",
    modelTier: picked.modelTier,
    title: `跨 CLI 只读会诊 (${picked.providerId})`,
    detailMd: `${input.question.slice(0, 160)} -> ${advice.slice(0, 140)}`,
    status: "done",
  });
  host.deps.onBroadcastDispatchUpdated?.(input.projectId);

  return {
    interactionId: inter.id,
    providerId: picked.providerId,
    modelId: picked.modelId || null,
    advice,
  };
}

export async function handleWorkerRequestReview(
  host: OrchestratorHost,
  input: {
  projectId: string;
  ticketId: string;
  assignmentId?: string;
  summary?: string;
  focusAreas?: string[];
  targetProviderId?: string;
  targetModelId?: string;
  requiredCapabilities?: ModelCapabilityId[];
  visualReview?: boolean;
  screenshotPaths?: string[];
  automaticPreMerge?: boolean;
}): Promise<BlindReviewResult> {
  const ticket = host.engine.getTicket(input.ticketId);
  if (!ticket) throw new Error(`Ticket '${input.ticketId}' not found`);
  const ctx = await host.buildCollaborationContext(ticket);
  const visualCtx = collectReviewVisualAttachments({
    db: host.deps.db,
    attachments: host.attachments,
    ticket,
    ticketTriggerIds: host.collectTicketTriggerIds(ticket),
    worktreeCwd: ctx.cwd,
    projectRoot: host.resolveProjectRoot(ticket.projectId),
    artifactsDir: path.resolve(host.deps.config.dataDir, "artifacts"),
    explicitScreenshotPaths: input.screenshotPaths,
    explicitVisualReview: input.visualReview,
    explicitRequiredCapabilities: input.requiredCapabilities,
  });
  const isVisualReview = visualCtx.isVisualReview;

  const reviewer = selectHeterogeneousReviewer({
    authorProviderId: ticket.providerId,
    authorModelId: ticket.modelId,
    ticketTaskType: ticket.taskType,
    ticketModelTier: ticket.modelTier,
    requiredCapabilities: input.requiredCapabilities,
    visualReview: isVisualReview,
    hasImages: visualCtx.hasImages,
    catalogOverrides: ctx.settings.modelCatalogOverrides,
    capabilityPools: ctx.settings.capabilityPools,
    activityRouting: ctx.settings.activityRouting,
    dispatchSchemaVersion: ctx.settings.dispatchSchemaVersion,
    modelPool: ctx.settings.modelPool,
    explicitTargetProviderId: input.targetProviderId,
    explicitTargetModelId: input.targetModelId,
    policy: ctx.settings.modelFallbackPolicy,
    taskRouting: ctx.settings.taskRouting,
    providers: ctx.providers,
    profilesByProvider: ctx.profilesByProvider,
    cooldowns: host.quotaCooldowns,
    usageSummary: ctx.usageSummary,
  });
  if (!reviewer) {
    throw new Error(
      isVisualReview
        ? "当前没有具备视觉能力（vision）的可用异构 CLI / 模型可用于视觉盲审，未静默降级为纯文本评审"
        : "当前没有可用的异构 CLI / 模型可用于独立盲审",
    );
  }

  const prompt = buildBlindReviewPrompt({
    ticketId: ticket.id,
    title: ticket.title,
    mandate: ticket.mandate,
    worktreeCwd: ctx.cwd,
    baseGitRef: ticket.baseGitRef,
    focusAreas: input.focusAreas,
    sprintContract: ticket.sprintContract,
    tasteProfileMd: host.harness.buildTastePromptBlock(
      host.resolveProjectRoot(ticket.projectId),
    ),
    workspaceMode: ticket.workspaceMode,
    attachedImages: visualCtx.images,
    isVisualReview,
    outputLanguage: ctx.settings.outputLanguage,
  });
  const rawReviewText = await host.runPeerReadOnlyTurn({
    projectId: input.projectId,
    ticket,
    providerId: reviewer.providerId,
    modelId: reviewer.modelId || null,
    modelEffort: reviewer.modelEffort ?? null,
    prompt,
    images: visualCtx.images,
    cwd: ctx.cwd,
  });

  const gitSnap = collectWorktreeGitSnapshot(ctx.cwd, ticket.baseGitRef);
  const provisional = parseBlindReviewResponse(rawReviewText, {
    interactionId: "pending",
    reviewerProviderId: reviewer.providerId,
    reviewerModelId: reviewer.modelId || null,
  });
  const isRejected =
    provisional.verdict === "block" ||
    (provisional.verdict === "request_changes" &&
      (provisional.severity === "p1" || provisional.severity === "hard_fail"));
  const reason = input.automaticPreMerge
    ? isRejected
      ? "auto_pre_merge_review_rejected"
      : "auto_pre_merge_review_passed"
    : "worker_request_review";

  const inter = recordSchedulingInteraction(host.deps.db, {
    projectId: input.projectId,
    ticketId: ticket.id,
    kind: "review",
    fromAssignmentId: input.assignmentId ?? ticket.activeAssignmentId,
    fromProviderId: ticket.providerId,
    fromModelId: ticket.modelId,
    toProviderId: reviewer.providerId,
    toModelId: reviewer.modelId || null,
    gitSha: gitSnap.headSha,
    reason,
    summary: {
      verdict: provisional.verdict,
      severity: provisional.severity,
      summary: provisional.summary,
      findings: provisional.findings,
      automaticPreMerge: Boolean(input.automaticPreMerge),
      visualReview: isVisualReview,
      attachedImageCount: visualCtx.images.length,
      ...(reviewer.decision ? { dispatchDecision: reviewer.decision } : {}),
    },
  });
  const result: BlindReviewResult = {
    ...provisional,
    interactionId: inter.id,
  };

  host.workerStreams.recordSystemEvent({
    projectId: input.projectId,
    ticketId: ticket.id,
    assignmentId: input.assignmentId ?? ticket.activeAssignmentId,
    subject: "review",
    body: `异构盲审 [${reviewer.providerId}${reviewer.modelId ? ` / ${reviewer.modelId}` : ""}] verdict=${result.verdict} (${result.severity})：${result.summary}`,
  });
  recordExecutionEvent(host.deps.db, {
    projectId: input.projectId,
    capsuleMessageId: host.getTicketCapsuleId(ticket.id),
    jobId: ticket.id,
    kind: "worker_review",
    fromNodeId: `worker:${ticket.id}`,
    toNodeId: `peer:${ticket.id}:${reviewer.providerId}`,
    actorRole: "异构盲审",
    agentId: reviewer.providerId,
    modelId: reviewer.modelId || null,
    effectiveModelLabel: reviewer.modelId || "默认模型",
    modelTier: reviewer.modelTier,
    title: `异构独立盲审 (${result.verdict})`,
    detailMd: result.summary.slice(0, 320),
    status: result.verdict === "approve" ? "passed" : "warning",
    ...(reviewer.decision || isVisualReview || visualCtx.images.length > 0
      ? {
          payload: {
            ...(reviewer.decision ? { dispatchDecision: reviewer.decision } : {}),
            visualReview: isVisualReview,
            attachedImageCount: visualCtx.images.length,
          },
        }
      : {}),
  });
  host.deps.onBroadcastDispatchUpdated?.(input.projectId);
  return result;
}

export async function handleWorkerDelegateStage(
  host: OrchestratorHost,
  input: {
  projectId: string;
  ticketId: string;
  assignmentId?: string;
  handoffSummary: string;
  nextStageMandate: string;
  targetTaskType?: SchedulingTaskType;
  targetActivity?: DispatchActivityId;
  difficulty?: TaskDifficulty;
  requiredCapabilities?: ModelCapabilityId[];
  targetProviderId?: string;
  targetModelId?: string;
}): Promise<{
  interactionId: string;
  targetProviderId: string;
  targetModelId: string;
}> {
  const ticket = host.engine.getTicket(input.ticketId);
  if (!ticket) throw new Error(`Ticket '${input.ticketId}' not found`);
  const ctx = await host.buildCollaborationContext(ticket);
  if (!ctx.settings.modelFallbackPolicy.crossCliDelegateEnabled) {
    throw new Error("跨 CLI 专业阶段接棒功能当前已在设置中关闭");
  }
  const priorDelegates = listTicketInteractionsFromDb(host.deps.db, ticket.id).filter(
    (i) => i.kind === "delegate",
  );
  const maxDelegates = ctx.settings.modelFallbackPolicy.maxDelegatesPerTicket;
  if (priorDelegates.length >= maxDelegates) {
    throw new Error(`工单跨 CLI 阶段交棒次数已达上限（${maxDelegates} 次）`);
  }

  const hasTicketImages =
    host.attachments.listPromptImagesForTriggers(
      ticket.projectId,
      host.collectTicketTriggerIds(ticket),
    ).length > 0;
  const picked = selectDelegateTarget({
    currentProviderId: ticket.providerId,
    currentModelId: ticket.modelId,
    targetTaskType: input.targetTaskType,
    targetActivity: input.targetActivity,
    difficulty: input.difficulty,
    requiredCapabilities: input.requiredCapabilities,
    hasImages: hasTicketImages,
    catalogOverrides: ctx.settings.modelCatalogOverrides,
    capabilityPools: ctx.settings.capabilityPools,
    activityRouting: ctx.settings.activityRouting,
    dispatchSchemaVersion: ctx.settings.dispatchSchemaVersion,
    modelPool: ctx.settings.modelPool,
    ticketModelTier: ticket.modelTier,
    explicitTargetProviderId: input.targetProviderId,
    explicitTargetModelId: input.targetModelId,
    policy: ctx.settings.modelFallbackPolicy,
    taskRouting: ctx.settings.taskRouting,
    providers: ctx.providers,
    profilesByProvider: ctx.profilesByProvider,
    cooldowns: host.quotaCooldowns,
    usageSummary: ctx.usageSummary,
  });
  if (!picked) {
    throw new Error("未找到符合能力底线且可用的目标 CLI/模型执行下一阶段");
  }

  host.workerStreams.flushActiveTurn(
    ticket.projectId,
    ticket.id,
    input.assignmentId ?? ticket.activeAssignmentId,
    null,
    null,
  );
  const latestSeqRow = host.deps.db
    .prepare(
      "SELECT COALESCE(MAX(seq), 0) AS max_seq FROM worker_stream_entries WHERE ticket_id = ?",
    )
    .get(ticket.id) as { max_seq: number } | undefined;
  const fromSeq = latestSeqRow?.max_seq ?? 0;

  const inter = recordSchedulingInteraction(host.deps.db, {
    projectId: ticket.projectId,
    ticketId: ticket.id,
    kind: "delegate",
    fromAssignmentId: input.assignmentId ?? ticket.activeAssignmentId,
    fromProviderId: ticket.providerId,
    fromModelId: ticket.modelId,
    toProviderId: picked.providerId,
    toModelId: picked.modelId || null,
    fromSeq,
    toSeq: fromSeq,
    reason: "worker_delegate_stage",
    summary: {
      handoffSummary: input.handoffSummary,
      nextStageMandate: input.nextStageMandate,
      targetTaskType: input.targetTaskType ?? null,
    },
  });
  const detailText = `专业分段接棒：${ticket.providerId}${ticket.modelId ? ` / ${ticket.modelId}` : ""} → ${picked.providerId} / ${picked.modelId}（${input.handoffSummary.slice(0, 120)}）`;
  host.workerStreams.recordSystemEvent({
    projectId: ticket.projectId,
    ticketId: ticket.id,
    assignmentId: input.assignmentId ?? ticket.activeAssignmentId,
    subject: "delegate",
    body: detailText,
  });
  recordExecutionEvent(host.deps.db, {
    projectId: ticket.projectId,
    capsuleMessageId: host.getTicketCapsuleId(ticket.id),
    jobId: ticket.id,
    kind: "worker_delegate",
    fromNodeId: `worker:${ticket.id}`,
    toNodeId: `peer:${ticket.id}:${picked.providerId}`,
    actorRole: ticket.roleLabel,
    agentId: picked.providerId,
    modelId: picked.modelId || null,
    effectiveModelLabel: picked.modelId || "默认模型",
    modelTier: picked.modelTier,
    title: `跨 CLI 专业接棒 (${input.targetTaskType ?? "next_stage"})`,
    detailMd: detailText.slice(0, 320),
    status: "queued",
  });

  host.clearWaitingHumanTimer(ticket.id);
  host.state.activityTracker.clear(ticket.id);
  host.state.recoveryTracker.clear(ticket.id);
  host.engine.failoverTicket(ticket.id, {
    providerId: picked.providerId,
    modelId: picked.modelId,
    modelEffort: picked.modelEffort ?? null,
    modelTier: picked.modelTier,
    taskType: input.targetTaskType,
    activityId: input.targetActivity,
    taskDifficulty: input.difficulty,
    requiredCapabilities: input.requiredCapabilities,
    dispatchDecision: picked.decision ?? null,
    reason: `stage_delegate:${input.handoffSummary.slice(0, 120)}`,
    isCrossCliHandoff: picked.providerId !== ticket.providerId,
    handoffInteractionId: inter.id,
    retainedReason: "stage_delegate",
    delayMs: 50,
  });
  host.projectTicketState(ticket.id);
  return {
    interactionId: inter.id,
    targetProviderId: picked.providerId,
    targetModelId: picked.modelId,
  };
}

/** 制作人手动切换模型/推理档位或 CLI：同 CLI 活跃会话优先无损热切换，其余走工作区交接 */
export async function manualHandoffTicket(
  host: OrchestratorHost,
  
  projectId: string,
  ticketId: string,
  rawRequest: ManualHandoffRequest,
): Promise<{
  ticket: SchedulingTicket;
  switchMode: ModelSwitchMode | null;
  sessionPreserved: boolean;
}> {
  const parsed = ManualHandoffRequestSchema.parse(rawRequest);
  const ticket = host.engine.getTicket(ticketId);
  if (!ticket || ticket.projectId !== projectId) {
    throw new ServiceError(
      `Ticket '${ticketId}' not found in project '${projectId}'`,
      404,
      "JOB_NOT_FOUND",
    );
  }
  if (
    ticket.status === "merged" ||
    ticket.status === "ready_to_merge" ||
    ticket.status === "merging"
  ) {
    throw new ServiceError(
      "当前工单处于合入中或已合入阶段，暂不支持切换模型或 CLI",
      409,
      "WORKER_SWITCH_UNAVAILABLE",
    );
  }

  let targetProviderId = parsed.providerId.trim();
  let targetModelId = (parsed.modelId ?? "").trim();
  let targetEffort = (parsed.modelEffort ?? "").trim();
  const noteText = (parsed.note ?? "").trim();
  const currentModelId = (ticket.modelId ?? "").trim();
  const currentEffort = (ticket.modelEffort ?? "").trim();

  if (parsed.mode === "auto") {
    const settings = host.readSettingsSnapshot();
    const hasTicketImages =
      host.attachments.listPromptImagesForTriggers(
        ticket.projectId,
        host.collectTicketTriggerIds(ticket),
      ).length > 0;
    const decision = await host.resolveCapabilityDispatch({
      settings,
      request: {
        activity: ticket.activityId ?? "code_build",
        difficulty: ticket.taskDifficulty ?? "medium",
        ...(ticket.requiredCapabilities && ticket.requiredCapabilities.length > 0
          ? { requiredCapabilities: ticket.requiredCapabilities }
          : {}),
        phase: "initial",
        contextHints: {
          ...(hasTicketImages ? { hasImages: true } : {}),
        },
      },
    });
    if (!decision.resolved || !decision.selected) {
      throw new ServiceError(
        decision.reasonSummary || "当前模型池无可用模型可执行自动交接",
        409,
        "NO_QUALIFIED_MODEL",
      );
    }
    targetProviderId = decision.selected.providerId;
    targetModelId = decision.selected.modelId;
    targetEffort = decision.selected.effort ?? "";
  } else {
    host.assertSelectedModelOrThrow(targetProviderId, targetModelId);
  }

  if (
    targetProviderId === ticket.providerId &&
    targetModelId === currentModelId &&
    targetEffort === currentEffort &&
    !noteText &&
    ticket.endedAt == null &&
    ticket.status !== "stopped" &&
    ticket.status !== "failed"
  ) {
    return {
      ticket,
      switchMode: null,
      sessionPreserved: true,
    };
  }

  const modelChanged = targetModelId !== currentModelId;
  const effortChanged = targetEffort !== currentEffort;
  const canTryHotSwitch =
    targetProviderId === ticket.providerId &&
    !noteText &&
    (ticket.status === "running" || ticket.status === "waiting_human") &&
    Boolean(ticket.activeAssignmentId) &&
    Boolean(host.driver.switchSessionModel);

  if (canTryHotSwitch && ticket.activeAssignmentId) {
    const asg = host.engine.getAssignment(ticket.activeAssignmentId);
    if (asg?.driverSessionId && host.driver.switchSessionModel) {
      const desc = host.driver.getProviderDescriptor?.(targetProviderId) ?? null;
      const profile = resolveProviderFailoverProfile(desc, targetProviderId);
      const allowHotAttempt = modelChanged
        ? resolveModelSwitchMode({
            fromProviderId: ticket.providerId,
            toProviderId: targetProviderId,
            toModelId: targetModelId,
            profile,
          }) === "same_cli_hot_switch"
        : effortChanged;

      if (allowHotAttempt) {
        const hotSwitched = await host.driver
          .switchSessionModel(
            asg.driverSessionId,
            modelChanged ? targetModelId : "",
            targetEffort,
          )
          .catch(() => false);
        if (hotSwitched) {
          host.engine.updateAssignmentModel(
            ticketId,
            asg.id,
            targetModelId,
            ticket.modelTier,
            targetEffort,
          );
          const fromLabel = `${ticket.providerId}${currentModelId ? ` / ${currentModelId}` : ""}${currentEffort ? ` (${currentEffort})` : ""}`;
          const toLabel = `${targetProviderId}${targetModelId ? ` / ${targetModelId}` : ""}${targetEffort ? ` (${targetEffort})` : ""}`;
          const inter = host.recordAndAnnounceWorkerHandoff({
            ticket,
            fromAssignmentId: asg.id,
            fromProviderId: ticket.providerId,
            fromModelId: ticket.modelId,
            toProviderId: targetProviderId,
            toModelId: targetModelId || "default",
            toTier: ticket.modelTier ?? "t2",
            reason: "manual_producer_hot_switch",
            detailText: `同 CLI 会话内无损热切换：${fromLabel} → ${toLabel}`,
          });
          attachTargetAssignmentToInteraction(host.deps.db, inter.id, {
            toAssignmentId: asg.id,
          });
          host.projectTicketState(ticketId);
          return {
            ticket: host.engine.getTicket(ticketId)!,
            switchMode: "same_cli_hot_switch",
            sessionPreserved: true,
          };
        }
      }
    }
  }

  host.workerStreams.flushActiveTurn(
    ticket.projectId,
    ticket.id,
    ticket.activeAssignmentId,
    null,
    null,
  );
  const latestSeqRow = host.deps.db
    .prepare(
      "SELECT COALESCE(MAX(seq), 0) AS max_seq FROM worker_stream_entries WHERE ticket_id = ?",
    )
    .get(ticket.id) as { max_seq: number } | undefined;
  const fromSeq = latestSeqRow?.max_seq ?? 0;

  const inter = recordSchedulingInteraction(host.deps.db, {
    projectId,
    ticketId,
    kind: "handoff",
    fromAssignmentId: ticket.activeAssignmentId,
    fromProviderId: ticket.providerId,
    fromModelId: ticket.modelId,
    toProviderId: targetProviderId,
    toModelId: targetModelId || null,
    fromSeq,
    toSeq: fromSeq,
    reason: "manual_producer_handoff",
    summary: {
      note: noteText,
      ...(targetEffort ? { modelEffort: targetEffort } : {}),
    },
  });
  const detailText = `制作人手动交接：${ticket.providerId}${currentModelId ? ` / ${currentModelId}` : ""} → ${targetProviderId}${targetModelId ? ` / ${targetModelId}` : ""}${targetEffort ? ` (${targetEffort})` : ""}${noteText ? `（${noteText.slice(0, 120)}）` : ""}`;
  host.workerStreams.recordSystemEvent({
    projectId,
    ticketId,
    assignmentId: ticket.activeAssignmentId,
    subject: "handoff",
    body: detailText,
  });
  recordExecutionEvent(host.deps.db, {
    projectId,
    capsuleMessageId: host.getTicketCapsuleId(ticketId),
    jobId: ticketId,
    kind: "worker_handoff",
    fromNodeId: `worker:${ticketId}`,
    toNodeId: `peer:${ticketId}:${targetProviderId}`,
    actorRole: "制作人",
    agentId: targetProviderId,
    modelId: targetModelId || null,
    effectiveModelLabel: targetModelId || "默认模型",
    modelTier: ticket.modelTier ?? "t2",
    title: `手动切换模型 / CLI：${ticket.title}`,
    detailMd: detailText.slice(0, 320),
    status: "queued",
  });

  host.clearWaitingHumanTimer(ticketId);
  host.state.activityTracker.clear(ticketId);
  host.state.recoveryTracker.clear(ticketId);
  const out = host.engine.failoverTicket(ticketId, {
    providerId: targetProviderId,
    modelId: targetModelId,
    modelEffort: targetEffort,
    ...(parsed.mode === "manual"
      ? { modelSource: "explicit" as const, clearDispatchDecision: true }
      : {}),
    reason: noteText || "manual_producer_handoff",
    isCrossCliHandoff: targetProviderId !== ticket.providerId,
    handoffInteractionId: inter.id,
    retainedReason: "manual_handoff",
    allowFromTerminal: true,
  });
  host.telemetryTracker.transitionPhase(ticketId, "waiting_schedule", {
    projectId: ticket.projectId,
    assignmentId: out.assignmentId,
    workItemId: ticket.itemId ?? null,
    missionId: ticket.missionId ?? null,
    executorId: targetProviderId,
    modelId: targetModelId || null,
    errorCategory: null,
    errorSummary: null,
    recoveryActions: [],
    allowReopen: true,
  });
  host.projectTicketState(ticketId);
  host.effects.kick();
  return {
    ticket: out.ticket,
    switchMode:
      targetProviderId !== ticket.providerId
        ? "cross_cli_handoff"
        : "same_cli_restart",
    sessionPreserved: false,
  };
}

export function getCoordinatorRuntimeStatus(
  host: OrchestratorHost,
  coordKey: string): {
  activeRun: ActiveCoordinatorRunState | null;
  pendingSwitch: PendingCoordinatorSwitch | null;
} {
  return {
    activeRun: host.state.activeCoordinatorRuns.get(coordKey) ?? null,
    pendingSwitch: host.state.pendingCoordinatorSwitches.get(coordKey) ?? null,
  };
}

export function listPendingCoordinatorSwitches(host: OrchestratorHost): PendingCoordinatorSwitch[] {
  return Array.from(host.state.pendingCoordinatorSwitches.values());
}

export function resolveModeForCoordinator(
  host: OrchestratorHost,
  
  fromProviderId: string,
  toProviderId: string,
  toModelId: string | null,
): ModelSwitchMode {
  const desc = host.driver.getProviderDescriptor?.(toProviderId) ?? null;
  const profile = resolveProviderFailoverProfile(desc, toProviderId);
  return resolveModelSwitchMode({
    fromProviderId,
    toProviderId,
    toModelId,
    profile,
  });
}

export function resolveDynamicCoordinatorTarget(
  host: OrchestratorHost,
  coordKey: string = STUDIO_GLOBAL_COORD_KEY): {
  providerId: string;
  modelId: string | null;
  modelEffort: string | null;
} {
  return host.resolveEffectiveCoordinatorTarget(coordKey);
}

export async function resolveBotTurnModelTarget(
  host: OrchestratorHost,
  input: {
  preferredProviderId: string | null;
  preferredModelId: string | null;
  preferredEffort: string | null;
  modelTier?: "economy" | "standard" | "flagship";
}): Promise<
  | {
      ok: true;
      providerId: string;
      modelId: string | null;
      modelEffort: string | null;
      fallbackUsed?: boolean;
      reason?: string;
    }
  | { ok: false; heldReason: string; detail: string }
> {
  const settings = host.readSettingsSnapshot();
  const prefProv = input.preferredProviderId?.trim() || "";
  const prefModel = input.preferredModelId?.trim() || "";
  const prefEffort = input.preferredEffort?.trim() || "";
  if (settings.dispatchSchemaVersion !== 3) {
    return {
      ok: true,
      providerId: prefProv || settings.dispatcherAgent || "opencode2",
      modelId: prefModel || settings.dispatcherModel || null,
      modelEffort: prefEffort || null,
    };
  }
  const hasMemberOrProjectPin = Boolean(prefProv && prefModel);
  const pinnedCoord = !hasMemberOrProjectPin ? settings.modelPool.pinnedCoordinator ?? null : null;
  const effProv = hasMemberOrProjectPin ? prefProv : pinnedCoord?.providerId?.trim() || prefProv;
  const effModel = hasMemberOrProjectPin ? prefModel : pinnedCoord?.modelId?.trim() || "";
  const effEffort = hasMemberOrProjectPin ? prefEffort : pinnedCoord?.effort?.trim() || prefEffort;
  const prefInPool =
    Boolean(effProv) &&
    (effModel
      ? isModelSelectedInPool(settings.modelPool, effProv, effModel)
      : isTargetAllowedByPool(settings.modelPool, effProv, ""));
  const difficulty: TaskDifficulty =
    input.modelTier === "flagship"
      ? "high"
      : input.modelTier === "economy"
        ? "low"
        : "medium";
  const decision = await host.resolveCapabilityDispatch({
    settings,
    request: {
      activity: "dispatch_coordinate",
      difficulty,
      phase: "initial",
      contextHints: prefInPool
        ? {
            explicitOverride: {
              providerId: effProv,
              ...(effModel ? { modelId: effModel } : {}),
              ...(effEffort ? { effort: effEffort } : {}),
            },
          }
        : undefined,
      strictExplicitOverride: false,
    },
  });
  if (!decision.resolved || !decision.selected) {
    return {
      ok: false,
      heldReason: "no_selected_model_available",
      detail: decision.reasonSummary,
    };
  }
  const fallbackUsed =
    (Boolean(effProv) || Boolean(effModel)) &&
    (decision.selected.providerId !== effProv ||
      (effModel && decision.selected.modelId.toLowerCase() !== effModel.toLowerCase()));
  return {
    ok: true,
    providerId: decision.selected.providerId,
    modelId: decision.selected.modelId || null,
    modelEffort: decision.selected.effort,
    ...(fallbackUsed
      ? {
          fallbackUsed: true,
          reason: decision.reasonSummary,
        }
      : {}),
  };
}

export function resolveEffectiveCoordinatorTarget(
  host: OrchestratorHost,
  coordKey: string): {
  providerId: string;
  modelId: string | null;
  modelEffort: string | null;
} {
  const settings = host.readSettingsSnapshot();
  const row =
    coordKey === STUDIO_GLOBAL_COORD_KEY
      ? (host.deps.db
          .prepare(
            "SELECT dispatcher_agent, dispatcher_model FROM studio_dispatch_threads WHERE id = 'global'",
          )
          .get() as
          | { dispatcher_agent: string | null; dispatcher_model: string | null }
          | undefined)
      : (host.deps.db
          .prepare(
            "SELECT dispatcher_agent, dispatcher_model FROM project_dispatch_threads WHERE project_id = ?",
          )
          .get(coordKey) as
          | { dispatcher_agent: string | null; dispatcher_model: string | null }
          | undefined);

  if (settings.dispatchSchemaVersion === 3) {
    const pool = settings.modelPool;
    const ovProv = row?.dispatcher_agent?.trim() || "";
    const ovModel = row?.dispatcher_model?.trim() || "";
    if (ovProv && ovModel && isModelSelectedInPool(pool, ovProv, ovModel)) {
      return { providerId: ovProv, modelId: ovModel, modelEffort: null };
    }
    const pinned = pool.pinnedCoordinator;
    if (
      pinned?.providerId?.trim() &&
      pinned.modelId?.trim() &&
      isModelSelectedInPool(pool, pinned.providerId, pinned.modelId)
    ) {
      return {
        providerId: pinned.providerId.trim(),
        modelId: pinned.modelId.trim(),
        modelEffort: pinned.effort?.trim() || null,
      };
    }
    // Dynamic mode / stale binding: keep healthy warm coordinator session untouched!
    const warm = host.driver.getWarmCoordinatorInfo?.(coordKey);
    if (
      warm &&
      warm.providerId &&
      warm.modelId &&
      isModelSelectedInPool(pool, warm.providerId, warm.modelId)
    ) {
      const prof = resolveProviderFailoverProfile(
        host.driver.getProviderDescriptor?.(warm.providerId) ?? null,
        warm.providerId,
      );
      const warmPoolId = prof.extractPoolId(warm.modelId);
      if (!host.quotaCooldowns.isPoolCooled(warm.providerId, warmPoolId)) {
        return {
          providerId: warm.providerId,
          modelId: warm.modelId,
          modelEffort: warm.modelEffort ?? null,
        };
      }
    }
    const cachedProviders = host.augmentProvidersWithCapabilities(
      host.driver.getCachedProviders?.() ?? host.state.lastKnownProviders ?? [],
    );
    if (cachedProviders.length > 0 && pool.entries.length > 0) {
      const cooledPoolKeys = new Set<string>();
      for (const p of cachedProviders) {
        const prof = resolveProviderFailoverProfile(
          host.driver.getProviderDescriptor?.(p.id) ?? null,
          p.id,
        );
        for (const m of p.models ?? []) {
          const pid = prof.extractPoolId(m.id);
          if (host.quotaCooldowns.isPoolCooled(p.id, pid)) {
            cooledPoolKeys.add(`${p.id}:${pid}`);
          }
        }
      }
      const dec = resolveModelPoolDispatch(
        {
          activity: "dispatch_coordinate",
          difficulty: "medium",
          phase: "initial",
        },
        {
          providers: cachedProviders,
          modelPool: pool,
          policy: settings.modelFallbackPolicy,
          cooledPoolKeys,
        },
      );
      if (dec.resolved && dec.selected) {
        return {
          providerId: dec.selected.providerId,
          modelId: dec.selected.modelId || null,
          modelEffort: dec.selected.effort,
        };
      }
    }
    const firstGeneralEntry = pool.entries.find(
      (e) =>
        resolveEntryRoleTier(e) !== "media_only" &&
        resolveEntrySupportedCapabilities(e).generalAgent,
    );
    if (firstGeneralEntry) {
      return {
        providerId: firstGeneralEntry.providerId,
        modelId: firstGeneralEntry.modelId,
        modelEffort: firstGeneralEntry.defaultEffort ?? null,
      };
    }
    return {
      providerId: settings.dispatcherAgent,
      modelId: null,
      modelEffort: null,
    };
  }

  const hasOverride = Boolean(
    row?.dispatcher_agent?.trim() || row?.dispatcher_model?.trim(),
  );
  return {
    providerId: row?.dispatcher_agent?.trim() || settings.dispatcherAgent,
    modelId: row?.dispatcher_model?.trim() || settings.dispatcherModel || null,
    modelEffort: hasOverride ? null : settings.dispatcherEffort || null,
  };
}

export function loadRecentCoordinatorMessages(
  host: OrchestratorHost,
  
  scope: "project" | "global",
  projectId: string | null,
  limit = 30,
): CoordinatorHandoffMessage[] {
  if (scope === "global") {
    const rows = host.deps.db
      .prepare(
        `SELECT id, role, kind, content_md, payload_json, decision_choice, created_at
         FROM studio_dispatch_messages
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?`,
      )
      .all(limit) as Array<{
      id: string;
      role: string;
      kind: string;
      content_md: string;
      payload_json: string;
      decision_choice: string | null;
      created_at: number;
    }>;
    return rows.reverse().map((r) => {
      let payload: Record<string, unknown> = {};
      try {
        payload = JSON.parse(r.payload_json || "{}") as Record<
          string,
          unknown
        >;
      } catch {}
      return {
        id: r.id,
        role: r.role,
        kind: r.kind,
        contentMd: r.content_md,
        payload,
        decisionChoice: r.decision_choice,
        createdAt: r.created_at,
      };
    });
  }
  if (!projectId) return [];
  const rows = host.deps.db
    .prepare(
      `SELECT id, role, kind, content_md, payload_json, decision_choice, created_at
       FROM dispatch_messages
       WHERE project_id = ?
       ORDER BY created_at DESC, rowid DESC
       LIMIT ?`,
    )
    .all(projectId, limit) as Array<{
    id: string;
    role: string;
    kind: string;
    content_md: string;
    payload_json: string;
    decision_choice: string | null;
    created_at: number;
  }>;
  return rows.reverse().map((r) => {
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(r.payload_json || "{}") as Record<
        string,
        unknown
      >;
    } catch {}
    return {
      id: r.id,
      role: r.role,
      kind: r.kind,
      contentMd: r.content_md,
      payload,
      decisionChoice: r.decision_choice,
      createdAt: r.created_at,
    };
  });
}

export function recordCoordinatorHandoffAudit(
  host: OrchestratorHost,
  input: {
  coordKey: string;
  fromProviderId: string;
  fromModelId: string | null;
  toProviderId: string;
  toModelId: string | null;
  mode: ModelSwitchMode;
  reason: string;
  capsuleMessageId?: string | null;
}): void {
  if (input.coordKey === STUDIO_GLOBAL_COORD_KEY) {
    return;
  }
  const projectId = input.coordKey;
  const fromLabel = `${input.fromProviderId}${input.fromModelId ? ` / ${input.fromModelId}` : ""}`;
  const toLabel = `${input.toProviderId}${input.toModelId ? ` / ${input.toModelId}` : " / 默认模型"}`;
  const modeLabel =
    input.mode === "same_cli_hot_switch"
      ? "同会话热切换"
      : input.mode === "cross_cli_handoff"
        ? "跨 CLI 高保真交接"
        : "会话重建交接";
  try {
    recordSchedulingInteraction(host.deps.db, {
      projectId,
      ticketId: COORDINATOR_INTERACTION_TICKET_ID,
      kind: "handoff",
      fromProviderId: input.fromProviderId,
      fromModelId: input.fromModelId,
      toProviderId: input.toProviderId,
      toModelId: input.toModelId,
      reason: input.reason,
      summary: {
        scope: "coordinator",
        mode: input.mode,
      },
    });
    recordExecutionEvent(host.deps.db, {
      projectId,
      capsuleMessageId: input.capsuleMessageId ?? null,
      jobId: null,
      kind: "coordinator_handoff",
      fromNodeId: "coordinator",
      toNodeId: "coordinator",
      actorRole: "总控",
      agentId: input.toProviderId,
      modelId: input.toModelId,
      effectiveModelLabel: input.toModelId || "默认模型",
      title: `总控${modeLabel}`,
      detailMd: `${fromLabel} -> ${toLabel}（${input.reason}）`,
      status: "done",
    });
  } catch {
    // 审计写入失败不得中断总控主链路
  }
}

export function broadcastCoordinatorKeyUpdate(
  host: OrchestratorHost,
  coordKey: string): void {
  if (host.state.closed) return;
  if (coordKey === STUDIO_GLOBAL_COORD_KEY) {
    host.syncGlobalThreadState();
    host.deps.onBroadcastStudioDispatchUpdated?.([]);
    return;
  }
  host.syncProjectThreadState(coordKey);
  host.deps.onBroadcastDispatchUpdated?.(coordKey);
}

export function requestCoordinatorModelSwitch(
  host: OrchestratorHost,
  
  coordKey: string,
  input: {
    toProviderId: string;
    toModelId: string | null;
    toModelEffort?: string | null;
    reason: string;
    fallbackFrom?: { providerId: string; modelId: string | null };
  },
): PendingCoordinatorSwitch | null {
  const toProviderId = input.toProviderId.trim();
  const toModelId = input.toModelId?.trim() || null;
  const toModelEffort = input.toModelEffort?.trim() || null;
  const activeRun = host.state.activeCoordinatorRuns.get(coordKey);

  if (activeRun) {
    const activeModelNorm = activeRun.modelId?.trim() || null;
    if (
      activeRun.providerId === toProviderId &&
      activeModelNorm === toModelId &&
      !toModelEffort
    ) {
      host.state.pendingCoordinatorSwitches.delete(coordKey);
      host.driver.cancelPendingCoordinatorSwitch?.(coordKey);
      host.broadcastCoordinatorKeyUpdate(coordKey);
      return null;
    }
    const fromProviderId = activeRun.providerId;
    const fromModelId = activeModelNorm ?? activeRun.resolvedModelId;
    const mode = host.resolveModeForCoordinator(
      fromProviderId,
      toProviderId,
      toModelId,
    );
    const pending: PendingCoordinatorSwitch = {
      scope: coordKey === STUDIO_GLOBAL_COORD_KEY ? "global" : "project",
      projectId: coordKey === STUDIO_GLOBAL_COORD_KEY ? null : coordKey,
      fromProviderId,
      fromModelId,
      toProviderId,
      toModelId,
      mode,
      reason: input.reason,
      requestedAt: Date.now(),
    };
    host.state.pendingCoordinatorSwitches.set(coordKey, pending);
    void host.driver
      .requestCoordinatorSwitch?.(coordKey, {
        providerId: toProviderId,
        modelId: toModelId,
        modelEffort: toModelEffort,
        mode,
        reason: input.reason,
      })
      ?.catch(() => undefined);
    host.broadcastCoordinatorKeyUpdate(coordKey);
    return pending;
  }

  const warmInfo = host.driver.getWarmCoordinatorInfo?.(coordKey) ?? null;
  const prev =
    warmInfo ?? host.state.lastCoordinatorRuntime.get(coordKey) ?? input.fallbackFrom ?? null;
  if (!prev) {
    host.state.pendingCoordinatorSwitches.delete(coordKey);
    host.driver.cancelPendingCoordinatorSwitch?.(coordKey);
    return null;
  }
  const prevModelNorm = prev.modelId?.trim() || null;
  const prevEffortNorm = warmInfo?.modelEffort?.trim() || null;
  if (
    prev.providerId === toProviderId &&
    prevModelNorm === toModelId &&
    prevEffortNorm === toModelEffort
  ) {
    return null;
  }

  const mode = host.resolveModeForCoordinator(
    prev.providerId,
    toProviderId,
    toModelId,
  );

  if (warmInfo && host.driver.requestCoordinatorSwitch) {
    void host.driver
      .requestCoordinatorSwitch(coordKey, {
        providerId: toProviderId,
        modelId: toModelId,
        modelEffort: toModelEffort,
        mode,
        reason: input.reason,
      })
      .then((res) => {
        if (!res.sessionPreserved && res.mode !== "same_cli_hot_switch") {
          host.state.pendingCoordinatorHandoffContext.set(coordKey, {
            fromProviderId: prev.providerId,
            fromModelId: prevModelNorm,
            toProviderId,
            toModelId,
            mode: res.mode ?? mode,
            reason: input.reason,
          });
          if (coordKey === STUDIO_GLOBAL_COORD_KEY) {
            host.state.globalWarmInjectedProjectIds.clear();
          }
        }
      })
      .catch(() => undefined);
  } else if (mode !== "same_cli_hot_switch") {
    if (coordKey === STUDIO_GLOBAL_COORD_KEY) {
      host.state.globalWarmInjectedProjectIds.clear();
    }
    void host.driver.invalidateCoordinator?.(coordKey).catch(() => undefined);
  }

  if (mode !== "same_cli_hot_switch") {
    host.state.pendingCoordinatorHandoffContext.set(coordKey, {
      fromProviderId: prev.providerId,
      fromModelId: prevModelNorm,
      toProviderId,
      toModelId,
      mode,
      reason: input.reason,
    });
    if (coordKey === STUDIO_GLOBAL_COORD_KEY) {
      host.state.globalWarmInjectedProjectIds.clear();
    }
  }

  host.state.lastCoordinatorRuntime.set(coordKey, {
    providerId: toProviderId,
    modelId: toModelId,
  });
  host.recordCoordinatorHandoffAudit({
    coordKey,
    fromProviderId: prev.providerId,
    fromModelId: prevModelNorm,
    toProviderId,
    toModelId,
    mode,
    reason: input.reason,
  });
  return null;
}

export async function finalizePendingCoordinatorSwitch(
  host: OrchestratorHost,
  
  coordKey: string,
  pending: PendingCoordinatorSwitch,
  capsuleMessageId?: string | null,
): Promise<void> {
  let effectiveMode = pending.mode;
  let sessionPreserved =
    effectiveMode === "same_cli_hot_switch" &&
    (host.driver.hasWarmCoordinator?.(
      coordKey,
      pending.toProviderId,
      pending.toModelId,
    ) ??
      false);

  if (effectiveMode === "same_cli_hot_switch" && !sessionPreserved) {
    if (host.driver.requestCoordinatorSwitch) {
      const res = await host.driver
        .requestCoordinatorSwitch(coordKey, {
          providerId: pending.toProviderId,
          modelId: pending.toModelId,
          mode: pending.mode,
          reason: pending.reason,
        })
        .catch(() => ({
          status: "applied" as const,
          mode: "same_cli_restart" as const,
          sessionPreserved: false,
        }));
      effectiveMode = res.mode ?? effectiveMode;
      sessionPreserved = Boolean(
        res.sessionPreserved &&
          (host.driver.hasWarmCoordinator?.(
            coordKey,
            pending.toProviderId,
            pending.toModelId,
          ) ??
            true),
      );
    } else {
      await host.driver.invalidateCoordinator?.(coordKey).catch(() => undefined);
      effectiveMode = "same_cli_restart";
      sessionPreserved = false;
    }
  } else if (effectiveMode !== "same_cli_hot_switch") {
    const stillWarmOld =
      host.driver.hasWarmCoordinator?.(
        coordKey,
        pending.fromProviderId,
        pending.fromModelId,
      ) ?? false;
    if (stillWarmOld) {
      await host.driver.invalidateCoordinator?.(coordKey).catch(() => undefined);
    }
  }

  if (!sessionPreserved) {
    host.state.pendingCoordinatorHandoffContext.set(coordKey, {
      fromProviderId: pending.fromProviderId,
      fromModelId: pending.fromModelId,
      toProviderId: pending.toProviderId,
      toModelId: pending.toModelId,
      mode: effectiveMode,
      reason: pending.reason,
    });
    if (coordKey === STUDIO_GLOBAL_COORD_KEY) {
      host.state.globalWarmInjectedProjectIds.clear();
    }
  }

  host.state.lastCoordinatorRuntime.set(coordKey, {
    providerId: pending.toProviderId,
    modelId: pending.toModelId,
  });
  host.recordCoordinatorHandoffAudit({
    coordKey,
    fromProviderId: pending.fromProviderId,
    fromModelId: pending.fromModelId,
    toProviderId: pending.toProviderId,
    toModelId: pending.toModelId,
    mode: effectiveMode,
    reason: pending.reason,
    capsuleMessageId,
  });
}

export function onSettingsUpdated(
  host: OrchestratorHost,
  change?: SettingsUpdateSummary): PendingCoordinatorSwitch[] {
  host.refreshSlotLimit();
  if (!change) {
    host.state.globalWarmInjectedProjectIds.clear();
    void host.driver.invalidateAllCoordinators?.().catch(() => undefined);
    return host.listPendingCoordinatorSwitches();
  }

  const candidateKeys = new Set<string>([
    STUDIO_GLOBAL_COORD_KEY,
    ...host.state.activeCoordinatorRuns.keys(),
    ...host.state.lastCoordinatorRuntime.keys(),
    ...(host.driver.listWarmCoordinatorKeys?.() ?? []),
  ]);

  if (change.coordinatorTargetChanged) {
    for (const key of candidateKeys) {
      const target = host.resolveEffectiveCoordinatorTarget(key);
      host.requestCoordinatorModelSwitch(key, {
        toProviderId: target.providerId,
        toModelId: target.modelId,
        toModelEffort: target.modelEffort,
        reason: "studio_settings_updated",
      });
    }
  } else if (change.outputLanguageChanged) {
    host.state.globalWarmInjectedProjectIds.clear();
    void host.driver.invalidateAllCoordinators?.().catch(() => undefined);
  }
  return host.listPendingCoordinatorSwitches();
}

export function onProjectThreadSettingsUpdated(
  host: OrchestratorHost,
  
  projectId: string,
  change: {
    previousCoordinator: { providerId: string; modelId: string | null };
    nextCoordinator: { providerId: string; modelId: string | null };
  },
): PendingCoordinatorSwitch | null {
  const prevModel = change.previousCoordinator.modelId?.trim() || null;
  const nextModel = change.nextCoordinator.modelId?.trim() || null;
  if (
    change.previousCoordinator.providerId.trim() ===
      change.nextCoordinator.providerId.trim() &&
    prevModel === nextModel &&
    !host.state.pendingCoordinatorSwitches.has(projectId)
  ) {
    return null;
  }
  return host.requestCoordinatorModelSwitch(projectId, {
    toProviderId: change.nextCoordinator.providerId,
    toModelId: nextModel,
    reason: "thread_settings_updated",
    fallbackFrom: {
      providerId: change.previousCoordinator.providerId,
      modelId: prevModel,
    },
  });
}

export async function listProviders(
  host: OrchestratorHost,
  forceRefresh = false): Promise<{
  driverName: string;
  providers: DiscoveredProviderInfo[];
}> {
  const providers = await host.driver.listProviders(forceRefresh);
  host.state.lastKnownProviders = providers;
  return { driverName: host.driver.driverName, providers };
}

export async function getRuntimeStatus(
  host: OrchestratorHost,
  forceRefresh = false): Promise<RuntimeStatus> {
  const health = await host.driver.checkHealth(forceRefresh);
  return {
    available: true,
    appRunning: true,
    reachable: health.reachable,
    driverName: health.driverName,
    runtimeId: `self-hosted-${health.driverName}`,
    appVersion:
      health.providers.find((p) => p.available && p.version)?.version ??
      "1.0.0",
    hosts: [
      {
        id: "local",
        name: "本机自研 ACP",
        kind: "local",
        platform: process.platform,
      },
    ],
    agents: health.providers.map((p, idx) => ({
      id: p.id,
      name: p.displayName,
      default: idx === 0,
    })),
    providers: health.providers,
    error: health.error ?? null,
  };
}

