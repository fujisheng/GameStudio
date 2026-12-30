import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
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
  mapLegacyWorkspaceMode,
  mapWorkspaceModeV2ToLegacy,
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
  redactSensitiveText,
  resolveLaneExecutionPolicy,
  resolveModelPoolDispatch,
  type ExecutionPhase,
  type ExecutionTelemetry,
  type FileAccessMode,
  type SchedulingErrorCategory,
  type WorkspaceModeV2,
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
  listTicketInteractions,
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
import { invalidatePreflightCache } from "../preflight-checker.js";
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


export function listProjectTicketsAndMerges(
  host: OrchestratorHost,
  projectId: string): {
  tickets: SchedulingTicket[];
  mergeQueue: MergeQueueItem[];
} {
  host.deps.projectService.requireProjectById(projectId);
  return {
    tickets: host.engine.listTickets(projectId).map((t) => {
      const telemetry = host.telemetryTracker.getTelemetry(t.id) ?? t.telemetry ?? null;
      const safeRetained = t.retainedReason ? redactSensitiveText(t.retainedReason) : null;
      const safeErrSummary = telemetry?.errorSummary
        ? redactSensitiveText(telemetry.errorSummary).slice(0, 500)
        : safeRetained
          ? safeRetained.slice(0, 500)
          : null;
      return {
        ...t,
        retainedReason: safeRetained,
        errorCategory: t.errorCategory ?? telemetry?.errorCategory ?? null,
        errorSummary: safeErrSummary,
        requestedWorkspaceMode:
          t.requestedWorkspaceMode ??
          telemetry?.workspaceMode ??
          mapLegacyWorkspaceMode(t.workspaceMode),
        telemetry,
        dependencyProgress: host.engine.getTicketDependencyProgress(t.id),
        liveActivity: host.state.activityTracker.get(t.id),
        recovery: host.state.recoveryTracker.get(t.id),
      };
    }),
    mergeQueue: host.mergeQueue.listProjectQueue(projectId),
  };
}

export function updateTicketDependencies(
  host: OrchestratorHost,
  
  projectId: string,
  ticketId: string,
  patch: UpdateTicketDependenciesRequest,
): SchedulingTicket {
  const existing = host.engine.getTicket(ticketId);
  if (!existing || existing.projectId !== projectId) {
    throw new ServiceError(
      `Ticket '${ticketId}' not found in project '${projectId}'`,
      404,
      "TICKET_NOT_FOUND",
    );
  }
  try {
    const { ticket } = host.engine.updateTicketDependencies(ticketId, patch);
    host.projectTicketState(ticketId);
    host.effects.kick();
    return ticket;
  } catch (err) {
    throw new ServiceError(
      err instanceof Error ? err.message : String(err),
      400,
      "INVALID_DEPENDENCY_UPDATE",
    );
  }
}

export function forceReleaseTicketDependencies(
  host: OrchestratorHost,
  
  projectId: string,
  ticketId: string,
  opts?: ForceReleaseDependenciesRequest,
): SchedulingTicket {
  const existing = host.engine.getTicket(ticketId);
  if (!existing || existing.projectId !== projectId) {
    throw new ServiceError(
      `Ticket '${ticketId}' not found in project '${projectId}'`,
      404,
      "TICKET_NOT_FOUND",
    );
  }
  const { ticket } = host.engine.forceReleaseDependencies(ticketId, {
    skipTicketIds: opts?.skipTicketIds,
    detachBarrier: opts?.detachBarrier ?? true,
  });
  supersedePendingDecisionCards(host.deps.db, projectId, {
    ticketId,
    reason: opts?.reason?.trim() || "制作人已强制放行前置依赖",
  });
  recordExecutionEvent(host.deps.db, {
    projectId,
    capsuleMessageId: host.getTicketCapsuleId(ticketId),
    jobId: ticketId,
    kind: "decision_resolved",
    fromNodeId: "user",
    toNodeId: `worker:${ticketId}`,
    actorRole: "创作者",
    agentId: "human",
    effectiveModelLabel: "强制放行",
    title: `强制放行前置依赖：${ticket.title}`,
    detailMd: opts?.reason?.trim() || "已跳过剩余阻塞前置并释放进入排队",
    status: "done",
  });
  host.projectTicketState(ticketId);
  host.effects.kick();
  return ticket;
}

export async function retryTicket(
  host: OrchestratorHost,
  projectId: string, ticketId: string): Promise<SchedulingTicket> {
  const existing = host.engine.getTicket(ticketId);
  if (!existing || existing.projectId !== projectId) {
    throw new Error(`Ticket '${ticketId}' not found in project '${projectId}'`);
  }
  cleanupTicketRuntimeState(host, ticketId, { reason: "reopen", projectId });
  const updated = host.engine.retryTicket(ticketId);
  host.telemetryTracker.transitionPhase(ticketId, "waiting_schedule", {
    projectId,
    workItemId: updated.itemId ?? null,
    missionId: updated.missionId ?? null,
    allowReopen: true,
    errorCategory: null,
    errorSummary: null,
    waitingReason: null,
    nextRetryAt: null,
  });
  recordExecutionEvent(host.deps.db, {
    projectId,
    capsuleMessageId: host.getTicketCapsuleId(ticketId),
    jobId: ticketId,
    kind: "worker_retry",
    fromNodeId: "user",
    toNodeId: `worker:${ticketId}`,
    actorRole: "创作者",
    agentId: updated.providerId,
    modelId: updated.modelId,
    effectiveModelLabel: updated.modelId || "默认模型",
    title: `重排工单：${updated.title}`,
    detailMd: "手动或命令触发重试",
    status: "queued",
  });
  host.projectTicketState(ticketId);
  host.wakeDependentTickets(ticketId, projectId);
  return updated;
}

export async function resumeTicketRecovery(
  host: OrchestratorHost,
  projectId: string,
  ticketId: string,
  input: {
    mode: "auth_recovered" | "retry_now" | "upgrade_workspace";
    targetWorkspaceMode?: WorkspaceModeV2;
    actorUserId?: string | null;
  },
): Promise<
  | {
      ok: true;
      ticketId: string;
      phase: ExecutionPhase;
      telemetry: ExecutionTelemetry;
      ticket: SchedulingTicket;
    }
  | {
      ok: false;
      statusCode: 409;
      ticketId: string;
      errorCategory: SchedulingErrorCategory;
      recoveryHint: string;
      summary: string;
    }
> {
  const existing = host.engine.getTicket(ticketId);
  if (!existing || existing.projectId !== projectId) {
    throw new ServiceError(
      `Ticket '${ticketId}' not found in project '${projectId}'`,
      404,
      "TICKET_NOT_FOUND",
    );
  }
  if (
    existing.status === "merged" ||
    existing.status === "merging" ||
    existing.status === "ready_to_merge"
  ) {
    throw new ServiceError(
      `Ticket '${ticketId}' is in status '${existing.status}' and cannot resume`,
      409,
      "TICKET_NOT_RESUMABLE",
    );
  }

  invalidatePreflightCache(existing.providerId);

  const settings = host.readSettingsSnapshot();
  const projectRoot = host.resolveProjectRoot(projectId);
  const rawProviders =
    host.driver.getCachedProviders?.() ??
    host.state.lastKnownProviders ??
    (await host.driver.listProviders(false).catch(() => []));
  const augmentedProviders = host.augmentProvidersWithCapabilities(rawProviders);
  const targetWsMode =
    input.mode === "upgrade_workspace"
      ? input.targetWorkspaceMode ?? "sparse_worktree"
      : null;

  const preflight = await host.preflightChecker.run({
    ticket: existing,
    projectRoot,
    dataDir: host.deps.config.dataDir,
    settings,
    providers: augmentedProviders,
    cooldowns: host.quotaCooldowns,
    targetWorkspaceMode: targetWsMode,
  });

  if (!preflight.ok) {
    return {
      ok: false,
      statusCode: 409,
      ticketId,
      errorCategory: preflight.category,
      recoveryHint: preflight.recoveryHint,
      summary: preflight.summary,
    };
  }

  let workspacePatch:
    | {
        workspaceId?: string;
        workspaceMode?: "isolated_worktree" | "serial_shared";
        worktreePath?: string | null;
        branchName?: string | null;
        baseGitRef?: string | null;
        targetBranch?: string | null;
        accessMode?: FileAccessMode;
        requestedWorkspaceMode?: WorkspaceModeV2;
        fullCheckoutReason?: string | null;
      }
    | undefined;

  if (input.mode === "upgrade_workspace") {
    const requestedTarget = input.targetWorkspaceMode ?? "sparse_worktree";
    const existingLease = existing.workspaceId
      ? host.workspaceManager.getLease(existing.workspaceId)
      : host.workspaceManager.getActiveLeaseForTicket(ticketId);
    if (existingLease && existingLease.mode !== requestedTarget) {
      const upgraded = await host.workspaceManager.upgradeWorkspace({
        workspaceId: existingLease.workspaceId,
        targetMode: requestedTarget,
        reason: "user_resume_recovery_upgrade",
        userAuthorizedWrite: true,
        approvedByUserId: input.actorUserId ?? null,
        userExplicitFullCheckout: requestedTarget === "full_worktree",
        fullCheckoutReason:
          requestedTarget === "full_worktree" ? "user_explicit" : null,
      });
      if (upgraded.status === "completed") {
        const lease = upgraded.lease;
        workspacePatch = {
          workspaceId: lease.workspaceId,
          workspaceMode: mapWorkspaceModeV2ToLegacy(lease.mode),
          worktreePath: lease.mode === "shared_readonly" ? null : lease.rootPath,
          branchName: lease.branchName,
          baseGitRef: lease.baseCommitSha,
          targetBranch: lease.targetBranch,
          accessMode: lease.accessMode,
          requestedWorkspaceMode: lease.mode,
          fullCheckoutReason: lease.fullCheckoutReason,
        };
      }
    } else {
      workspacePatch = {
        workspaceMode: mapWorkspaceModeV2ToLegacy(requestedTarget),
        requestedWorkspaceMode: requestedTarget,
        accessMode:
          requestedTarget === "shared_readonly"
            ? "readonly"
            : requestedTarget === "full_worktree"
              ? "full_write"
              : "scoped_write",
        ...(requestedTarget === "full_worktree"
          ? { fullCheckoutReason: "user_explicit" }
          : {}),
      };
    }
  }

  host.state.recoveryTracker.clearTicket(ticketId);
  const nextPhase: ExecutionPhase =
    input.mode === "auth_recovered" ? "verifying_auth" : "checking_environment";
  const updated = host.engine.resumeTicketFromRecovery(ticketId, {
    mode: input.mode,
    nextExecutionPhase: nextPhase,
    workspacePatch,
  });
  const telemetry = host.telemetryTracker.transitionPhase(ticketId, nextPhase, {
    projectId,
    assignmentId: updated.activeAssignmentId,
    workItemId: updated.itemId ?? null,
    missionId: updated.missionId ?? null,
    executorId: updated.providerId,
    modelId: updated.modelId,
    modelEffort: updated.modelEffort ?? null,
    workspaceMode: mapLegacyWorkspaceMode(
      updated.requestedWorkspaceMode ?? updated.workspaceMode,
    ),
    workspacePath: updated.worktreePath,
    branchName: updated.branchName,
    errorCategory: null,
    errorSummary: null,
    waitingReason: null,
    nextRetryAt: null,
    allowReopen: true,
  });
  host.projectTicketState(ticketId);
  host.effects.kick();

  return {
    ok: true,
    ticketId,
    phase: nextPhase,
    telemetry,
    ticket: {
      ...updated,
      telemetry,
      errorCategory: null,
      errorSummary: null,
      requestedWorkspaceMode:
        updated.requestedWorkspaceMode ??
        mapLegacyWorkspaceMode(updated.workspaceMode),
    },
  };
}

export async function stopTicket(
  host: OrchestratorHost,
  projectId: string, ticketId: string): Promise<SchedulingTicket> {
  const existing = host.engine.getTicket(ticketId);
  if (!existing || existing.projectId !== projectId) {
    throw new Error(`Ticket '${ticketId}' not found in project '${projectId}'`);
  }
  host.releaseSerialSharedLease(projectId, ticketId);
  const capsuleId = host.getTicketCapsuleId(ticketId);
  const updated = host.deps.db.transaction(() => {
    const next = host.engine.stopTicket(ticketId, "stopped_by_user");
    host.mergeQueue.discardPendingForStoppedTicket(ticketId);
    supersedePendingDecisionCards(host.deps.db, projectId, {
      ticketId,
      reason: "工单已被制作人终止",
    });
    reconcileGlobalDecisionCards(host.deps.db);
    recordExecutionEvent(host.deps.db, {
      projectId,
      capsuleMessageId: capsuleId,
      jobId: ticketId,
      kind: "worker_stopped",
      fromNodeId: "user",
      toNodeId: `worker:${ticketId}`,
      actorRole: existing.roleLabel,
      agentId: existing.providerId,
      modelId: existing.modelId,
      effectiveModelLabel: existing.modelId || "默认模型",
      title: `终止工单：${existing.title}`,
      detailMd: "由制作人终止（保留 Worktree）",
      status: "stopped",
    });
    host.syncTicketProjection(ticketId);
    host.syncProjectThreadState(projectId);
    return next;
  })();
  host.workerStreams.flushActiveTurn(
    projectId,
    ticketId,
    existing.activeAssignmentId,
    null,
    null,
    { settleRunningToolsAs: "failed" },
  );
  cleanupTicketRuntimeState(host, ticketId, { reason: "stop", projectId });
  const activeLease = existing.workspaceId
    ? host.workspaceManager.getLease(existing.workspaceId)
    : host.workspaceManager.getActiveLeaseForTicket(ticketId);
  if (activeLease?.lockMode === "shared_read") {
    host.workspaceManager.releaseLeaseLock(activeLease.workspaceId);
  }
  host.telemetryTracker.transitionPhase(ticketId, "canceled", {
    projectId,
    workItemId: existing.itemId ?? null,
    missionId: existing.missionId ?? null,
  });
  host.projectTicketState(ticketId);
  return updated;
}

export async function archiveOrDeleteWorkerJob(
  host: OrchestratorHost,
  
  projectId: string,
  jobId: string,
  options?: { mode?: "archive" | "permanent"; reason?: string },
): Promise<{
  mode: "archive" | "permanent";
  archivedAt: number | null;
  alreadyArchived: boolean;
}> {
  const mode = options?.mode ?? "archive";
  const reason = options?.reason?.trim() || null;
  const ticket = host.engine.getTicket(jobId);
  const ticketMatches = ticket && ticket.projectId === projectId;
  const jobRow = host.deps.db
    .prepare(
      "SELECT id, status, archived_at FROM orca_worker_jobs WHERE id = ? AND project_id = ?",
    )
    .get(jobId, projectId) as
    | { id: string; status: string; archived_at: number | null }
    | undefined;

  if (!ticketMatches && !jobRow) {
    throw new Error(`Worker job '${jobId}' not found in project '${projectId}'`);
  }

  const existingArchivedAt =
    (ticketMatches ? ticket.archivedAt : null) ?? jobRow?.archived_at ?? null;
  const now = Date.now();
  if (mode === "permanent") {
    const deletedGlobalCapsuleId = ticketMatches
      ? ticket?.globalCapsuleMessageId ?? null
      : null;
    host.deps.db.transaction(() => {
      if (ticketMatches) {
        host.engine.deleteTicketPermanently(jobId);
      }
      host.deps.db
        .prepare(
          `DELETE FROM scheduling_effects
           WHERE effect_key = ? AND kind IN ('launch_assignment', 'deliver_input', 'merge_ticket')`,
        )
        .run(jobId);
      host.deps.db
        .prepare("DELETE FROM orca_worker_jobs WHERE id = ? AND project_id = ?")
        .run(jobId, projectId);
      supersedePendingDecisionCards(host.deps.db, projectId, {
        ticketId: jobId,
        reason: "关联工单已删除",
      });
      host.syncProjectThreadState(projectId);
      if (deletedGlobalCapsuleId) {
        refreshGlobalCapsuleMessage(
          host.deps.db,
          host.engine,
          host.state.activityTracker,
          host.state.recoveryTracker,
          host.buildProjectNameMap(),
          deletedGlobalCapsuleId,
        );
        host.syncGlobalThreadState();
      }
    })();
    cleanupTicketRuntimeState(host, jobId, { reason: "delete", projectId });
    host.deps.onBroadcastDispatchUpdated?.(projectId);
    if (deletedGlobalCapsuleId) {
      host.deps.onBroadcastStudioDispatchUpdated?.([projectId]);
    }
    return { mode: "permanent", archivedAt: null, alreadyArchived: false };
  }

  let persistedArchivedAt = existingArchivedAt ?? now;
  host.deps.db.transaction(() => {
    if (ticketMatches) {
      const archivedTicket = host.engine.archiveTicket(jobId, reason ?? undefined);
      persistedArchivedAt = archivedTicket.archivedAt ?? persistedArchivedAt;
      host.deps.db
        .prepare(
          `DELETE FROM scheduling_effects
           WHERE effect_key = ? AND kind IN ('launch_assignment', 'deliver_input', 'merge_ticket')`,
        )
        .run(jobId);
      host.syncTicketProjection(jobId);
    }

    host.deps.db
      .prepare(
        `UPDATE orca_worker_jobs
         SET status = CASE WHEN status IN ('starting', 'running') THEN 'stopped' ELSE status END,
             archived_at = COALESCE(archived_at, ?),
             archived_reason = COALESCE(?, archived_reason),
             updated_at = ?
         WHERE id = ? AND project_id = ?`,
      )
      .run(persistedArchivedAt, reason, now, jobId, projectId);

    supersedePendingDecisionCards(host.deps.db, projectId, {
      ticketId: jobId,
      reason: "关联工单已归档",
    });
    host.syncProjectThreadState(projectId);
  })();
  cleanupTicketRuntimeState(host, jobId, { reason: "archive", projectId });
  host.deps.onBroadcastDispatchUpdated?.(projectId);
  if (ticketMatches && (ticket?.originScope === "studio_global" || ticket?.globalCapsuleMessageId)) {
    if (ticket.globalCapsuleMessageId) {
      refreshGlobalCapsuleMessage(
        host.deps.db,
        host.engine,
        host.state.activityTracker,
        host.state.recoveryTracker,
        host.buildProjectNameMap(),
        ticket.globalCapsuleMessageId,
      );
    }
    host.syncGlobalThreadState();
    host.deps.onBroadcastStudioDispatchUpdated?.([projectId]);
  }
  return {
    mode: "archive",
    archivedAt: persistedArchivedAt,
    alreadyArchived: existingArchivedAt !== null,
  };
}

export async function restoreWorkerJob(
  host: OrchestratorHost,
  projectId: string, jobId: string): Promise<boolean> {
  const ticket = host.engine.getTicket(jobId);
  const ticketMatches = ticket && ticket.projectId === projectId;
  const jobRow = host.deps.db
    .prepare(
      "SELECT id FROM orca_worker_jobs WHERE id = ? AND project_id = ?",
    )
    .get(jobId, projectId) as { id: string } | undefined;

  if (!ticketMatches && !jobRow) {
    throw new Error(`Worker job '${jobId}' not found in project '${projectId}'`);
  }

  const now = Date.now();
  host.deps.db.transaction(() => {
    if (ticketMatches) {
      host.engine.restoreTicket(jobId);
      host.syncTicketProjection(jobId);
    }

    host.deps.db
      .prepare(
        `UPDATE orca_worker_jobs
         SET archived_at = NULL, archived_reason = NULL, updated_at = ?
         WHERE id = ? AND project_id = ?`,
      )
      .run(now, jobId, projectId);

    host.syncProjectThreadState(projectId);
  })();
  host.deps.onBroadcastDispatchUpdated?.(projectId);
  if (ticketMatches && (ticket?.originScope === "studio_global" || ticket?.globalCapsuleMessageId)) {
    if (ticket.globalCapsuleMessageId) {
      refreshGlobalCapsuleMessage(
        host.deps.db,
        host.engine,
        host.state.activityTracker,
        host.state.recoveryTracker,
        host.buildProjectNameMap(),
        ticket.globalCapsuleMessageId,
      );
    }
    host.syncGlobalThreadState();
    host.deps.onBroadcastStudioDispatchUpdated?.([projectId]);
  }
  return true;
}
