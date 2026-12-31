import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  COORDINATOR_ROLE_BOUNDARY_RULES,
  DEPENDENCY_SCHEDULING_PROMPT_RULES,
  DEFAULT_MODEL_POOL_CONFIG,
  EXECUTION_PHASE_META,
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
  countExecutionBuckets,
  deriveExecutionPhaseFromLegacy,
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
  projectProgressCapsuleSummary,
  isModelSelectedInPool,
  isTargetAllowedByPool,
  isTerminalExecutionPhase,
  mapLegacyWorkspaceMode,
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
  syncGlobalThreadState as syncGlobalThreadStateHelper,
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
import { upsertStructuredCardMessageInDb } from "../../org/org-message-bus.js";
import { countLogicalAssignmentAttempts } from "../worker-session-consolidation.js";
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


function mirrorProgressCapsuleToOrgThread(
  host: OrchestratorHost,
  projectId: string,
  tickets: SchedulingTicket[],
  opts?: {
    capsuleId?: string | null;
    sourceDispatchMessageId?: string | null;
    botTurnId?: string | null;
    triggerMessageId?: string | null;
  },
): void {
  if (tickets.length === 0) return;
  const primaryMissionId = tickets.find((t) => t.missionId)?.missionId ?? null;
  const primaryOwnerMemberId = tickets.find((t) => t.ownerMemberId)?.ownerMemberId ?? null;
  if (!primaryMissionId && !primaryOwnerMemberId) return;
  try {
    const jobs = tickets.map((t) => {
      const asgs = host.engine.listAssignments(t.id);
      const latestAsg = asgs[asgs.length - 1];
      const recovery = host.state.recoveryTracker.get(t.id);
      const rawTelemetry = host.telemetryTracker.getTelemetry(t.id) ?? t.telemetry ?? null;
      const derivedPhase = deriveExecutionPhaseFromLegacy({
        telemetry: rawTelemetry,
        ticketStatus: t.status,
        recoveryState: recovery?.state ?? null,
        retainedReason: t.retainedReason,
        errorCategory: t.errorCategory ?? null,
      });
      const telemetry =
        rawTelemetry && isTerminalExecutionPhase(derivedPhase) && rawTelemetry.phase !== derivedPhase
          ? {
              ...rawTelemetry,
              phase: derivedPhase,
              lastActivitySummary: EXECUTION_PHASE_META[derivedPhase].labelZh,
              waitingReason: null,
              nextRetryAt: null,
              ...(derivedPhase !== "failed"
                ? { errorCategory: null, errorSummary: null, recoveryActions: [] }
                : {}),
            }
          : rawTelemetry;
      const rawErr = t.retainedReason ?? latestAsg?.lastError ?? null;
      const safeErr = rawErr ? redactSensitiveText(rawErr).slice(0, 500) : null;
      return {
        id: t.id,
        taskTitle: t.title,
        roleLabel: t.roleLabel,
        status: mapTicketStatusToJobStatus(t.status),
        ticketStatus: t.status,
        attemptNo: countLogicalAssignmentAttempts(asgs),
        agentId: t.providerId,
        modelId: t.modelId,
        effectiveModelLabel: t.modelId || "默认模型",
        worktreeMode: t.worktreePath ? `path:${t.worktreePath}` : t.workspaceMode,
        workspaceMode: mapLegacyWorkspaceMode(t.requestedWorkspaceMode ?? t.workspaceMode),
        dependsOnJobIds: t.dependsOn,
        dependencySpec: t.dependencySpec ?? null,
        dependencyBlocked: t.dependencyBlocked ?? null,
        dependencyProgress: host.engine.getTicketDependencyProgress(t.id),
        intentLane: t.intentLane ?? null,
        sprintContract: t.sprintContract ?? null,
        lastError: safeErr,
        errorCategory: t.errorCategory ?? telemetry?.errorCategory ?? null,
        errorSummary: safeErr ?? telemetry?.errorSummary ?? null,
        telemetry,
        degradedFrom: telemetry?.degradedFrom ?? t.dispatchDecision?.degradedFrom ?? null,
        checkoutProgress: telemetry?.checkoutProgress ?? null,
        recoveryState:
          telemetry?.phase === "waiting_auth_recovery"
            ? "waiting_auth_recovery"
            : recovery?.state ?? null,
        nextRetryAt: telemetry?.nextRetryAt ?? recovery?.nextRetryAt ?? null,
      };
    });
    const capsuleSummary = projectProgressCapsuleSummary(tickets);
    const { cardStatus, doneCount, totalCount, failedCount, blockedCount, statusLabelZh } =
      capsuleSummary;
    const batchId = tickets.find((t) => t.batchId)?.batchId ?? null;
    const capsuleId = opts?.capsuleId ?? null;
    const idempotencyKey = capsuleId
      ? `card:progress_capsule:${capsuleId}`
      : primaryMissionId
        ? `card:progress_capsule:mission:${primaryMissionId}`
        : batchId
          ? `card:progress_capsule:batch:${batchId}`
          : `card:progress_capsule:ticket:${tickets[0]!.id}`;
    const summaryText = `执行进度：${doneCount}/${totalCount} 已完成`;
    upsertStructuredCardMessageInDb(
      host.deps.db,
      {
        projectId,
        missionId: primaryMissionId,
        ownerMemberId: primaryOwnerMemberId,
        workItemId: tickets.find((t) => t.itemId)?.itemId ?? null,
        replyToMessageId: opts?.triggerMessageId ?? null,
        cardKind: "progress_capsule",
        subject: summaryText,
        bodyMd: summaryText,
        payload: {
          cardStatus,
          doneCount,
          totalCount,
          failedCount,
          blockedCount,
          ...(statusLabelZh ? { statusLabelZh } : {}),
          ...(opts?.botTurnId ? { botTurnId: opts.botTurnId } : {}),
          ...(opts?.triggerMessageId ? { triggerMessageId: opts.triggerMessageId } : {}),
          ...(batchId ? { batchId } : {}),
          ...(capsuleId ? { capsuleMessageId: capsuleId } : {}),
          jobs,
        },
        idempotencyKey,
        sourceDispatchMessageId: opts?.sourceDispatchMessageId ?? capsuleId ?? null,
        onDuplicate: "update",
      },
      {
        onCardPersisted: (ev) => {
          const payload = {
            threadId: ev.threadId,
            messageId: ev.messageId,
            msgType: ev.msgType,
            ts: ev.ts,
          };
          if (ev.updated && !ev.created) {
            host.deps.onBroadcastOrgMessageUpdated?.(ev.projectId, payload);
          } else {
            host.deps.onBroadcastOrgMessageCreated?.(ev.projectId, payload);
          }
        },
      },
    );
  } catch {
    // Non-fatal: never block scheduling projections
  }
}

export function resolveProjectRoot(
  host: OrchestratorHost,
  projectId: string): string | null {
  const project = host.deps.projectService.getProjectById(projectId);
  const thread = host.deps.db
    .prepare("SELECT orca_repo_path FROM project_dispatch_threads WHERE project_id = ?")
    .get(projectId) as { orca_repo_path: string | null } | undefined;
  return resolveProjectWorkspaceRoot(
    project,
    thread ? { orcaRepoPath: thread.orca_repo_path } : null,
  );
}

export function ensureThreadRow(
  host: OrchestratorHost,
  projectId: string): void {
  const existing = host.deps.db
    .prepare("SELECT project_id FROM project_dispatch_threads WHERE project_id = ?")
    .get(projectId);
  if (!existing) {
    const now = Date.now();
    host.deps.db
      .prepare(
        `INSERT INTO project_dispatch_threads (
           project_id, orca_environment, status, active_goal, latest_digest, created_at, updated_at
         ) VALUES (?, 'local', 'idle', '', '', ?, ?)`,
      )
      .run(projectId, now, now);
  }
}

export function ensureProgressCapsule(
  host: OrchestratorHost,
  
  projectId: string,
  tickets: SchedulingTicket[],
  options?: {
    originScope?: "project" | "studio_global";
    globalCapsuleMessageId?: string;
  },
): string {
  const settings = host.readSettingsSnapshot();
  const isGlobal = options?.originScope === "studio_global";
  const msgId = host.insertDispatchMessage(projectId, {
    role: "dispatcher",
    kind: "progress_capsule",
    contentMd: isGlobal
      ? `来自工作室通用调度：已派发 ${tickets.length} 项任务`
      : `已派发 ${tickets.length} 项任务`,
    status: "sent",
    payload: {
      ...(isGlobal ? { originScope: "studio_global" } : {}),
      ...(options?.globalCapsuleMessageId
        ? { globalCapsuleMessageId: options.globalCapsuleMessageId }
        : {}),
      dispatcherAgent: settings.dispatcherAgent,
      dispatcherModel: settings.dispatcherModel || null,
      jobs: tickets.map((t) => {
        const telemetry = host.telemetryTracker.getTelemetry(t.id) ?? t.telemetry ?? null;
        return {
          id: t.id,
          taskTitle: t.title,
          roleLabel: t.roleLabel,
          status: mapTicketStatusToJobStatus(t.status),
          ticketStatus: t.status,
          attemptNo: 1,
          agentId: t.providerId,
          modelId: t.modelId,
          worktreeMode: t.workspaceMode,
          workspaceMode: mapLegacyWorkspaceMode(t.requestedWorkspaceMode ?? t.workspaceMode),
          dependsOnJobIds: t.dependsOn,
          dependencySpec: t.dependencySpec ?? null,
          dependencyBlocked: t.dependencyBlocked ?? null,
          dependencyProgress: host.engine.getTicketDependencyProgress(t.id),
          intentLane: t.intentLane ?? null,
          sprintContract: t.sprintContract ?? null,
          errorCategory: t.errorCategory ?? telemetry?.errorCategory ?? null,
          errorSummary: t.errorSummary ?? telemetry?.errorSummary ?? null,
          telemetry,
          degradedFrom: telemetry?.degradedFrom ?? t.dispatchDecision?.degradedFrom ?? null,
          checkoutProgress: telemetry?.checkoutProgress ?? null,
        };
      }),
    },
  });
  if (host.state.activeCoordTurns.has(projectId)) {
    host.state.activeCapsuleByProject.set(projectId, msgId);
  }
  host.deps.db
    .prepare(
      `UPDATE dispatch_execution_events
       SET capsule_message_id = ?
       WHERE project_id = ? AND capsule_message_id IS NULL
         AND kind IN ('user_request', 'coordinator_plan_start')`,
    )
    .run(msgId, projectId);
  return msgId;
}

export function refreshCapsuleMessage(
  host: OrchestratorHost,
  capsuleId: string, projectId: string): void {
  const row = host.deps.db
    .prepare("SELECT payload_json FROM dispatch_messages WHERE id = ? AND project_id = ?")
    .get(capsuleId, projectId) as { payload_json: string } | undefined;
  if (!row) return;
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(row.payload_json) as Record<string, unknown>;
  } catch {}
  const tickets = host.engine
    .listTickets(projectId)
    .filter((t) => host.getTicketCapsuleId(t.id) === capsuleId);
  if (tickets.length === 0) return;
  payload.jobs = tickets.map((t) => {
    const asgs = host.engine.listAssignments(t.id);
    const latestAsg = asgs[asgs.length - 1];
    const recovery = host.state.recoveryTracker.get(t.id);
    const telemetry = host.telemetryTracker.getTelemetry(t.id) ?? t.telemetry ?? null;
    const rawErr = t.retainedReason ?? latestAsg?.lastError ?? null;
    const safeErr = rawErr ? redactSensitiveText(rawErr).slice(0, 500) : null;
    return {
      id: t.id,
      taskTitle: t.title,
      roleLabel: t.roleLabel,
      status: mapTicketStatusToJobStatus(t.status),
      ticketStatus: t.status,
      attemptNo: asgs.length || 1,
      agentId: t.providerId,
      modelId: t.modelId,
      effectiveModelLabel: t.modelId || "默认模型",
      worktreeMode: t.worktreePath ? `path:${t.worktreePath}` : t.workspaceMode,
      workspaceMode: mapLegacyWorkspaceMode(t.requestedWorkspaceMode ?? t.workspaceMode),
      dependsOnJobIds: t.dependsOn,
      dependencySpec: t.dependencySpec ?? null,
      dependencyBlocked: t.dependencyBlocked ?? null,
      dependencyProgress: host.engine.getTicketDependencyProgress(t.id),
      intentLane: t.intentLane ?? null,
      sprintContract: t.sprintContract ?? null,
      lastError: safeErr,
      errorCategory: t.errorCategory ?? telemetry?.errorCategory ?? null,
      errorSummary: safeErr ?? telemetry?.errorSummary ?? null,
      telemetry,
      degradedFrom: telemetry?.degradedFrom ?? t.dispatchDecision?.degradedFrom ?? null,
      checkoutProgress: telemetry?.checkoutProgress ?? null,
      recoveryState:
        telemetry?.phase === "waiting_auth_recovery"
          ? "waiting_auth_recovery"
          : recovery?.state ?? null,
      nextRetryAt: telemetry?.nextRetryAt ?? recovery?.nextRetryAt ?? null,
    };
  });
  const done = tickets.filter((t) => t.status === "merged").length;
  host.deps.db
    .prepare(
      "UPDATE dispatch_messages SET content_md = ?, payload_json = ? WHERE id = ?",
    )
    .run(`执行进度：${done}/${tickets.length} 已完成`, JSON.stringify(payload), capsuleId);
  mirrorProgressCapsuleToOrgThread(host, projectId, tickets, {
    capsuleId,
    sourceDispatchMessageId: capsuleId,
  });
}

export function insertDispatchMessage(
  host: OrchestratorHost,
  
  projectId: string,
  msg: {
    role: "user" | "dispatcher" | "system";
    kind: "text" | "progress_capsule" | "decision_card" | "outcome_card" | "error";
    contentMd: string;
    status: "sent" | "pending_decision" | "resolved" | "superseded";
    payload: Record<string, unknown>;
  },
): string {
  const id = newId("msg");
  host.deps.db
    .prepare(
      `INSERT INTO dispatch_messages (id, project_id, role, kind, content_md, payload_json, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      projectId,
      msg.role,
      msg.kind,
      msg.contentMd,
      JSON.stringify(msg.payload),
      msg.status,
      Date.now(),
    );
  return id;
}

export function syncTicketProjection(
  host: OrchestratorHost,
  ticketId: string,
  opts?: { botTurnId?: string | null; triggerMessageId?: string | null },
): void {
  const t = host.engine.getTicket(ticketId);
  if (!t) return;
  const asgs = host.engine.listAssignments(ticketId);
  const latestAsg = asgs[asgs.length - 1];
  const jobStatus = mapTicketStatusToJobStatus(t.status);
  const wtModeLabel = t.worktreePath
    ? `path:${t.worktreePath}`
    : t.workspaceMode;
  const capsuleId = host.getTicketCapsuleId(ticketId);

  host.deps.db
    .prepare(
      `INSERT INTO orca_worker_jobs (
         id, project_id, dispatch_message_id, orca_environment, orca_run_id, orca_dispatch_id,
         task_title, role_label, task_type, agent_id, model_id, model_tier, model_source,
         worktree_mode, spec_md, depends_on_job_ids_json, attempt_no, status, last_error,
         result_summary, blocked_reason, base_git_ref, started_at, archived_at, archived_reason,
         owner_member_id, initiator_member_id, session_purpose, item_id,
         created_at, updated_at, finished_at
       ) VALUES (?, ?, ?, 'local', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         dispatch_message_id = COALESCE(orca_worker_jobs.dispatch_message_id, excluded.dispatch_message_id),
         orca_dispatch_id = excluded.orca_dispatch_id,
         task_type = excluded.task_type,
         agent_id = excluded.agent_id,
         model_id = excluded.model_id,
         model_tier = excluded.model_tier,
         model_source = excluded.model_source,
         worktree_mode = excluded.worktree_mode,
         attempt_no = excluded.attempt_no,
         status = excluded.status,
         last_error = excluded.last_error,
         result_summary = excluded.result_summary,
         blocked_reason = excluded.blocked_reason,
         started_at = COALESCE(orca_worker_jobs.started_at, excluded.started_at),
         archived_at = excluded.archived_at,
         archived_reason = excluded.archived_reason,
         owner_member_id = COALESCE(excluded.owner_member_id, orca_worker_jobs.owner_member_id),
         initiator_member_id = COALESCE(excluded.initiator_member_id, orca_worker_jobs.initiator_member_id),
         session_purpose = COALESCE(excluded.session_purpose, orca_worker_jobs.session_purpose),
         item_id = COALESCE(excluded.item_id, orca_worker_jobs.item_id),
         updated_at = excluded.updated_at,
         finished_at = excluded.finished_at`,
    )
    .run(
      t.id,
      t.projectId,
      capsuleId,
      latestAsg?.driverSessionId ?? null,
      t.title,
      t.roleLabel,
      t.taskType ?? "coding",
      t.providerId,
      t.modelId,
      t.modelTier ?? "t2",
      t.modelSource ?? "executor_default",
      wtModeLabel,
      t.mandate,
      JSON.stringify(t.dependsOn),
      latestAsg?.attemptNo ?? 1,
      jobStatus,
      latestAsg?.lastError
        ? redactSensitiveText(latestAsg.lastError).slice(0, 500)
        : t.retainedReason
          ? redactSensitiveText(t.retainedReason).slice(0, 500)
          : null,
      t.latestReport?.summary ?? null,
      t.humanAction
        ? redactSensitiveText(t.humanAction).slice(0, 500)
        : t.retainedReason
          ? redactSensitiveText(t.retainedReason).slice(0, 500)
          : null,
      t.baseGitRef,
      latestAsg?.startedAt ?? null,
      t.archivedAt,
      t.archivedReason,
      t.ownerMemberId ?? null,
      t.initiatorMemberId ?? t.ownerMemberId ?? null,
      t.sessionPurpose ?? "implement",
      t.itemId ?? null,
      t.createdAt,
      t.updatedAt,
      t.endedAt,
    );

  if (!capsuleId && (t.missionId || t.ownerMemberId)) {
    const groupTickets = t.missionId
      ? host.engine.listTickets(t.projectId).filter((item) => item.missionId === t.missionId)
      : [t];
    mirrorProgressCapsuleToOrgThread(
      host,
      t.projectId,
      groupTickets.length > 0 ? groupTickets : [t],
      {
        capsuleId: null,
        botTurnId: opts?.botTurnId ?? null,
        triggerMessageId: opts?.triggerMessageId ?? null,
      },
    );
  }
}

export function syncProjectThreadState(
  host: OrchestratorHost,
  projectId: string): void {
  host.ensureThreadRow(projectId);
  const tickets = host.engine.listTickets(projectId);
  const activeInFlightPlanning =
    (host.state.activeCoordTurns.has(projectId) &&
      !host.state.coordTurnActedProjects.has(projectId)) ||
    host.state.activeExploreTurns.has(projectId);
  const hasPendingTurn = host.effects.hasReadyQueuedMatching(
    "route_turn",
    `${projectId}:`,
  );
  const hasPendingExploreTurn = host.effects.hasReadyQueuedMatching(
    "explore_turn",
    `${projectId}:`,
  );
  const isCoordRunning = activeInFlightPlanning || hasPendingTurn || hasPendingExploreTurn;

  let status: string = "idle";
  let digest = "";

  const hasPendingDecision = Boolean(
    host.deps.db
      .prepare(
        `SELECT 1 FROM dispatch_messages
         WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision'
         LIMIT 1`,
      )
      .get(projectId),
  );

  const nonArchivedTickets = tickets.filter((t) => t.archivedAt == null);
  const ticketPhases = nonArchivedTickets.map((t) => {
    const recovery = host.state.recoveryTracker.get(t.id);
    const telemetry = host.telemetryTracker.getTelemetry(t.id) ?? t.telemetry ?? null;
    const liveActivity = host.state.activityTracker.get(t.id);
    return deriveExecutionPhaseFromLegacy({
      telemetry,
      ticketStatus: t.status,
      recoveryState: recovery?.state ?? null,
      retainedReason: t.retainedReason,
      liveActivity,
      errorCategory: t.errorCategory ?? null,
    });
  });
  const buckets = countExecutionBuckets(ticketPhases);

  if (isCoordRunning) {
    status = "planning";
    digest =
      host.state.activeExploreTurns.has(projectId) || hasPendingExploreTurn
        ? "已接收消息，正在只读探索源码与共创方案…"
        : activeInFlightPlanning
          ? host.state.projectCoordLiveDigest.get(projectId) || "总控正在评估并调度工单"
          : "已接收新指令，正在排队接管处理…";
  } else if (
    hasPendingDecision ||
    buckets.waitingApproval > 0 ||
    buckets.waitingAuth > 0
  ) {
    status = "needs_you";
    digest =
      buckets.waitingAuth > 0
        ? `${buckets.waitingAuth} 个工单等待认证恢复`
        : "有工单或合入需要你的确认";
  } else if (buckets.running > 0) {
    status = "working";
    const waitingDepsCount = nonArchivedTickets.filter(
      (t) => t.status === "waiting_deps",
    ).length;
    digest = `${buckets.running} 个工单正在后台推进${waitingDepsCount > 0 ? `（${waitingDepsCount} 个等待前置）` : ""}`;
  } else if (buckets.failed > 0) {
    status = "error";
    const hasRetainedWorktree = nonArchivedTickets.some(
      (t) =>
        Boolean(t.worktreePath?.trim()) &&
        ["failed", "blocked", "merge_blocked"].includes(t.status),
    );
    digest = hasRetainedWorktree
      ? "部分工单受阻，已保留现场工作区"
      : "工单执行失败，等待调整模型或重试";
  } else if (buckets.queued > 0 || buckets.retrying > 0) {
    status = "idle";
    digest = `${buckets.queued + buckets.retrying} 个工单等待调度/重试`;
  } else if (buckets.completed > 0) {
    status = "new_outcome";
    digest = "工单已完成并合入主干";
  }

  host.deps.db
    .prepare(
      `UPDATE project_dispatch_threads
       SET status = ?, latest_digest = CASE WHEN ? <> '' THEN ? ELSE latest_digest END, updated_at = ?
       WHERE project_id = ?`,
    )
    .run(status, digest, digest, Date.now(), projectId);
}

function resolveProjectGamePreviewCapability(
  project: { engineType?: string; settings?: Record<string, unknown> } | null | undefined,
  projectRoot: string | null,
  payloadExtra?: Record<string, unknown>,
): { isGamePreviewProject: boolean; canPreview: boolean } {
  const settings = project?.settings ?? {};
  let isGamePreviewProject: boolean;
  if (settings.gamePreviewEnabled === true) {
    isGamePreviewProject = true;
  } else if (settings.gamePreviewEnabled === false) {
    isGamePreviewProject = false;
  } else {
    const engine = String(project?.engineType ?? "").trim().toLowerCase();
    if (engine === "unity" || engine === "godot" || engine === "unreal") {
      isGamePreviewProject = true;
    } else if (engine === "web") {
      const hasPreviewEntry =
        typeof settings.previewEntry === "string" && settings.previewEntry.trim().length > 0;
      const hasGenre = typeof settings.genre === "string" && settings.genre.trim().length > 0;
      if (hasPreviewEntry || hasGenre) {
        isGamePreviewProject = true;
      } else if (projectRoot && fs.existsSync(projectRoot)) {
        const hasRootIndex =
          fs.existsSync(path.join(projectRoot, "index.html")) ||
          fs.existsSync(path.join(projectRoot, "game.html")) ||
          fs.existsSync(path.join(projectRoot, "dist", "index.html"));
        const isMonorepoWithoutRootIndex =
          !hasRootIndex &&
          fs.existsSync(path.join(projectRoot, "apps", "server")) &&
          fs.existsSync(path.join(projectRoot, "apps", "web"));
        isGamePreviewProject = isMonorepoWithoutRootIndex ? false : hasRootIndex;
      } else {
        isGamePreviewProject = false;
      }
    } else {
      isGamePreviewProject =
        typeof settings.previewEntry === "string" && settings.previewEntry.trim().length > 0;
    }
  }
  const hasExplicitPreviewUrl =
    typeof payloadExtra?.previewUrl === "string" && payloadExtra.previewUrl.trim().length > 0;
  const canPreview = Boolean(isGamePreviewProject || hasExplicitPreviewUrl);
  return { isGamePreviewProject, canPreview };
}

export function recordTicketCompletionAndMaybeSynthesizeOutcome(
  host: OrchestratorHost,
  projectId: string,
  ticket: SchedulingTicket,
  opts: {
    title: string;
    detailMd: string;
    outcomeCardMd: string;
    payloadExtra?: Record<string, unknown>;
  },
): void {
  const capId = host.getTicketCapsuleId(ticket.id);
  const project = host.deps.projectService.getProjectById(projectId);
  const projectRoot = resolveProjectRoot(host, projectId);
  const previewCap = resolveProjectGamePreviewCapability(
    project,
    projectRoot,
    opts.payloadExtra,
  );
  const outcomePayloadExtra: Record<string, unknown> = {
    ...(opts.payloadExtra ?? {}),
    isGamePreviewProject: previewCap.isGamePreviewProject,
    canPreview: previewCap.canPreview,
    hasPreview: previewCap.canPreview,
  };
  recordExecutionEvent(host.deps.db, {
    projectId,
    capsuleMessageId: capId,
    jobId: ticket.id,
    kind: "worker_completed",
    fromNodeId: `worker:${ticket.id}`,
    toNodeId: "coordinator",
    actorRole: ticket.roleLabel,
    agentId: ticket.providerId,
    modelId: ticket.modelId,
    effectiveModelLabel: ticket.modelId || "默认模型",
    title: opts.title,
    detailMd: opts.detailMd,
    status: "done",
  });
  const outcomeMsgId = host.insertDispatchMessage(projectId, {
    role: "dispatcher",
    kind: "outcome_card",
    contentMd: opts.outcomeCardMd,
    status: "sent",
    payload: {
      ticketId: ticket.id,
      ...(capId ? { capsuleMessageId: capId } : {}),
      ...outcomePayloadExtra,
    },
  });
  if (ticket.missionId || ticket.ownerMemberId) {
    try {
      upsertStructuredCardMessageInDb(
        host.deps.db,
        {
          projectId,
          missionId: ticket.missionId ?? null,
          ownerMemberId: ticket.ownerMemberId ?? null,
          workItemId: ticket.itemId ?? null,
          cardKind: "outcome_card",
          subject: opts.title,
          bodyMd: opts.outcomeCardMd,
          payload: {
            ticketId: ticket.id,
            title: opts.title,
            detailMd: opts.detailMd,
            cardStatus: ticket.status,
            ...(capId ? { capsuleMessageId: capId } : {}),
            ...outcomePayloadExtra,
          },
          idempotencyKey: `card:outcome_card:${ticket.id}`,
          sourceDispatchMessageId: outcomeMsgId,
          onDuplicate: "update",
        },
        {
          onCardPersisted: (ev) => {
            const payload = {
              threadId: ev.threadId,
              messageId: ev.messageId,
              msgType: ev.msgType,
              ts: ev.ts,
            };
            if (ev.updated && !ev.created) {
              host.deps.onBroadcastOrgMessageUpdated?.(ev.projectId, payload);
            } else {
              host.deps.onBroadcastOrgMessageCreated?.(ev.projectId, payload);
            }
          },
        },
      );
    } catch {
      // Non-fatal: never block ticket completion
    }
  }
  const capsuleTickets = capId
    ? host.engine
        .listTickets(projectId)
        .filter((item) => host.getTicketCapsuleId(item.id) === capId)
    : [ticket];
  const allFinished = capsuleTickets.every(
    (item) =>
      item.status === "merged" ||
      item.status === "failed" ||
      item.status === "stopped",
  );
  if (allFinished) {
    const settings = host.readSettingsSnapshot();
    recordExecutionEvent(host.deps.db, {
      projectId,
      capsuleMessageId: capId,
      jobId: null,
      kind: "outcome_synthesized",
      fromNodeId: "coordinator",
      toNodeId: "user",
      actorRole: "总控",
      agentId: settings.dispatcherAgent,
      modelId: settings.dispatcherModel || null,
      effectiveModelLabel: settings.dispatcherModel || "默认模型",
      title: "汇总本轮全部执行成果",
      detailMd: opts.detailMd,
      status: "done",
    });
  }
  host.wakeDependentTickets(ticket.id, projectId);
  host.effects.kick();
}

/** Single projection pipeline synchronizing DB job row, chat progress capsule, thread state, and WS push. */
export function projectTicketState(
  host: OrchestratorHost,
  ticketId: string): void {
  const ticket = host.engine.getTicket(ticketId);
  if (!ticket) return;
  host.syncTicketProjection(ticketId);
  reconcileStaleDecisionCards(host.deps.db, ticket.projectId);
  const capId = host.getTicketCapsuleId(ticketId);
  if (capId) {
    host.refreshCapsuleMessage(capId, ticket.projectId);
  }
  host.syncProjectThreadState(ticket.projectId);
  host.deps.onBroadcastDispatchUpdated?.(ticket.projectId);

  if (ticket.originScope === "studio_global" || ticket.globalCapsuleMessageId) {
    const projectNameById = host.buildProjectNameMap();
    if (ticket.globalCapsuleMessageId) {
      refreshGlobalCapsuleMessage(
        host.deps.db,
        host.engine,
        host.state.activityTracker,
        host.state.recoveryTracker,
        projectNameById,
        ticket.globalCapsuleMessageId,
      );
      maybeSynthesizeGlobalOutcomeCard(
        host.deps.db,
        host.engine,
        projectNameById,
        ticket.globalCapsuleMessageId,
      );
    }
    host.syncGlobalThreadState();
    host.deps.onBroadcastStudioDispatchUpdated?.([ticket.projectId]);
  }
}

export function buildProjectNameMap(host: OrchestratorHost): Map<string, string> {
  return new Map(
    host.deps.projectService.listProjects().map((p) => [p.id, p.name]),
  );
}

export function syncGlobalThreadState(host: OrchestratorHost): void {
  const activeInFlightPlanning =
    host.state.isGlobalCoordTurnRunning && !host.state.globalCoordTurnActed;
  const hasPendingGlobalTurn =
    host.effects.hasReadyQueuedMatching("route_global_turn");
  const isGlobalCoordRunning =
    activeInFlightPlanning || hasPendingGlobalTurn;
  syncGlobalThreadStateHelper(host.deps.db, {
    isGlobalCoordRunning,
    liveDigest: activeInFlightPlanning
      ? host.state.globalCoordLiveDigest
      : hasPendingGlobalTurn
        ? "已接收跨项目调度指令，正在排队接管处理…"
        : null,
    waitingNetworkReason:
      host.state.recoveryTracker.get(`coord:${STUDIO_GLOBAL_COORD_KEY}`)?.state ===
      "waiting_network"
        ? "network"
        : null,
  });
}

export function wakeDependentTickets(
  host: OrchestratorHost,
  upstreamTicketId: string, projectId: string): void {
  host.engine.evaluateDependentsOfUpstream(upstreamTicketId, projectId);
}

export function handleDependencyEvaluationActions(
  host: OrchestratorHost,
  
  actions: DependencyEvalAction[],
): void {
  const affectedProjects = new Set<string>();
  const hasRelease = actions.some((a) => a.kind === "released_to_queued");

  for (const action of actions) {
    affectedProjects.add(action.projectId);
    const ticket = host.engine.getTicket(action.ticketId);
    const capId = host.getTicketCapsuleId(action.ticketId);

    if (action.kind === "released_to_queued") {
      supersedePendingDecisionCards(host.deps.db, action.projectId, {
        ticketId: action.ticketId,
        reason: "前置依赖已全部满足，工单已自动放行",
      });
      if (ticket) {
        recordExecutionEvent(host.deps.db, {
          projectId: action.projectId,
          capsuleMessageId: capId,
          jobId: action.ticketId,
          kind: "worker_queued",
          fromNodeId: "coordinator",
          toNodeId: `worker:${action.ticketId}`,
          actorRole: ticket.roleLabel,
          agentId: ticket.providerId,
          modelId: ticket.modelId,
          effectiveModelLabel: ticket.modelId || "默认模型",
          title: `前置已满足，释放启动：${ticket.title}`,
          detailMd: "全部前置依赖已就绪，已原子切换至 queued 并准备基于最新主干启动",
          status: "queued",
        });
      }
      host.projectTicketState(action.ticketId);
      continue;
    }

    if (action.kind === "cleared_block" || action.kind === "demoted_to_waiting_deps") {
      if (action.kind === "cleared_block") {
        supersedePendingDecisionCards(host.deps.db, action.projectId, {
          ticketId: action.ticketId,
          reason: "前置异常已恢复",
        });
      }
      host.projectTicketState(action.ticketId);
      continue;
    }

    if (action.kind === "drain_deferred") {
      if (ticket) {
        recordExecutionEvent(host.deps.db, {
          projectId: action.projectId,
          capsuleMessageId: capId,
          jobId: action.ticketId,
          kind: "worker_queued",
          fromNodeId: "coordinator",
          toNodeId: `worker:${action.ticketId}`,
          actorRole: ticket.roleLabel,
          agentId: ticket.providerId,
          modelId: ticket.modelId,
          effectiveModelLabel: ticket.modelId || "默认模型",
          title: `动态排空顺延（第 ${action.drainDeferCount} 次）：${ticket.title}`,
          detailMd: `检测到新增活跃写工单 ${action.addedUpstreamIds.join("、")}，已自动追加等待`,
          status: "waiting_deps",
        });
      }
      host.projectTicketState(action.ticketId);
      continue;
    }

    if (action.kind === "failed_fast") {
      supersedePendingDecisionCards(host.deps.db, action.projectId, {
        ticketId: action.ticketId,
        reason: "上游异常触发级联终止（fail_fast）",
      });
      host.recordTerminalFailureArtifacts(
        action.projectId,
        action.ticketId,
        ticket,
        "stopped",
        action.reason,
        "dependency_failed_fast",
      );
      host.projectTicketState(action.ticketId);
      continue;
    }

    if (action.kind === "needs_decision" && ticket) {
      host.ensureDependencyBlockedDecisionCard(
        action.projectId,
        ticket,
        action.abnormalUpstreams,
      );
      host.projectTicketState(action.ticketId);
    }
  }

  for (const pid of affectedProjects) {
    host.syncProjectThreadState(pid);
    host.deps.onBroadcastDispatchUpdated?.(pid);
  }
  if (hasRelease) {
    host.effects.kick();
  }
}

export function ensureDependencyBlockedDecisionCard(
  host: OrchestratorHost,
  
  projectId: string,
  ticket: SchedulingTicket,
  abnormalUpstreams: DependencyBlockedUpstream[],
): void {
  const signature = abnormalUpstreams
    .map((u) => `${u.ticketId}:${u.status}`)
    .sort()
    .join("|");
  const existingRows = host.deps.db
    .prepare(
      `SELECT id, payload_json FROM dispatch_messages
       WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision'`,
    )
    .all(projectId) as Array<{ id: string; payload_json: string }>;
  for (const r of existingRows) {
    const p = parseJsonObjectSafe(r.payload_json);
    if (
      p.dependencyDecision === true &&
      p.ticketId === ticket.id &&
      p.abnormalSignature === signature
    ) {
      return;
    }
  }

  supersedePendingDecisionCards(host.deps.db, projectId, {
    ticketId: ticket.id,
    reason: "前置异常状态已更新",
  });

  const summaryLines = abnormalUpstreams.map((u) => {
    const st =
      u.status === "deleted"
        ? "已删除"
        : u.status === "archived"
          ? "已归档"
          : u.status === "merge_blocked"
            ? "合入受阻"
            : u.status === "failed"
              ? "执行失败"
              : u.status === "stopped"
                ? "已停止"
                : u.status;
    return `- **${u.title}**（\`${u.ticketId}\`，状态：${st}${u.reason ? `，原因：${u.reason}` : ""}）`;
  });
  const question = [
    `工单「${ticket.title}」（\`${ticket.id}\`）正在等待的前置任务出现异常，请选择后续处理方式：`,
    "",
    ...summaryLines,
  ].join("\n");

  const options = [
    { id: "wait_fix", label: "等待该前置任务修复后再继续" },
    { id: "skip_and_proceed", label: "跳过该前置，立即放行当前任务" },
    { id: "cancel_ticket", label: "一并取消当前下游任务" },
  ];

  const msgId = host.insertDispatchMessage(projectId, {
    role: "dispatcher",
    kind: "decision_card",
    contentMd: question,
    status: "pending_decision",
    payload: {
      ticketId: ticket.id,
      workerJobId: ticket.id,
      dependencyDecision: true,
      abnormalSignature: signature,
      abnormalUpstreams,
      title: `前置依赖异常决策：${ticket.title}`,
      question,
      options,
    },
  });
  if (ticket.missionId || ticket.ownerMemberId) {
    try {
      upsertStructuredCardMessageInDb(
        host.deps.db,
        {
          projectId,
          missionId: ticket.missionId ?? null,
          ownerMemberId: ticket.ownerMemberId ?? null,
          workItemId: ticket.itemId ?? null,
          cardKind: "decision_card",
          subject: `前置依赖异常决策：${ticket.title}`,
          bodyMd: question,
          payload: {
            ticketId: ticket.id,
            workerJobId: ticket.id,
            dependencyDecision: true,
            abnormalSignature: signature,
            abnormalUpstreams,
            title: `前置依赖异常决策：${ticket.title}`,
            question,
            options,
            cardStatus: "pending_decision",
          },
          idempotencyKey: `card:decision_card:${msgId}`,
          sourceDispatchMessageId: msgId,
          onDuplicate: "update",
        },
        {
          onCardPersisted: (ev) =>
            host.deps.onBroadcastOrgMessageCreated?.(ev.projectId, {
              threadId: ev.threadId,
              messageId: ev.messageId,
              msgType: ev.msgType,
              ts: ev.ts,
            }),
        },
      );
    } catch {
      // Non-fatal: never block dependency decision card emission
    }
  }

  if (ticket.originScope === "studio_global") {
    const projName =
      host.deps.projectService.getProjectById(projectId)?.name ?? projectId;
    mirrorProjectDecisionCardToGlobal(host.deps.db, {
      projectId,
      projectName: projName,
      projectMessageId: msgId,
      ticketId: ticket.id,
      title: `前置依赖异常决策：${ticket.title}`,
      question,
      options,
      isDependencyDecision: true,
      abnormalUpstreams,
    });
  }
}


export function getTicketCapsuleId(
  host: OrchestratorHost,
  ticketId: string): string | null {
  const cached = host.state.ticketCapsuleMap.get(ticketId);
  if (cached) return cached;
  const ticket = host.engine.getTicket(ticketId);
  const persisted = ticket?.capsuleMessageId ?? null;
  if (
    persisted &&
    ticket &&
    ticket.archivedAt === null &&
    ticket.status !== "merged" &&
    ticket.status !== "stopped" &&
    ticket.status !== "failed"
  ) {
    host.state.ticketCapsuleMap.set(ticketId, persisted);
  }
  return persisted;
}

export function getWorkerLiveLogs(
  host: OrchestratorHost,
  ticketId: string): WorkerLiveLogEntry[] {
  return [...(host.state.workerLiveLogs.get(ticketId) ?? [])];
}

export function appendWorkerLiveLog(
  host: OrchestratorHost,
  ticketId: string, entry: WorkerLiveLogEntry): void {
  const existing = host.state.workerLiveLogs.get(ticketId) ?? [];
  existing.push(entry);
  if (existing.length > 120) {
    existing.splice(0, existing.length - 120);
  }
  host.state.workerLiveLogs.set(ticketId, existing);
}
