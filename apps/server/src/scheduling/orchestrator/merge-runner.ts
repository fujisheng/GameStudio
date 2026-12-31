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
import { logRuntimeEvent } from "../../lib/runtime-log.js";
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
import { markProviderAuthDirty } from "../preflight-checker.js";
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
import { releaseReviewGraceSession } from "./worker-runner.js";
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


export async function approveTicketMerge(
  host: OrchestratorHost,
  
  projectId: string,
  ticketId: string,
  options?: { producerGuidance?: string | null; forceEscalated?: boolean; resolvingDecisionMessageId?: string },
): Promise<MergeQueueItem> {
  const ticket = host.engine.getTicket(ticketId);
  if (!ticket || ticket.projectId !== projectId) {
    throw new Error(`Ticket '${ticketId}' not found in project '${projectId}'`);
  }
  const project = host.deps.projectService.requireProjectById(projectId);
  const projectRoot = host.resolveProjectRoot(projectId);
  if (!projectRoot) {
    throw new Error(`Project '${projectId}' has no local workspace path`);
  }
  if (
    ticket.workspaceMode === "serial_shared" &&
    !ticket.branchName
  ) {
    host.deps.db
      .prepare("DELETE FROM scheduling_merge_queue WHERE ticket_id = ?")
      .run(ticketId);
    await host.completeSerialSharedMerge(projectId, ticket);
    const settings = host.readSettingsSnapshot();
    const now = Date.now();
    return {
      id: `mq-serial-${ticketId}`,
      projectId,
      ticketId,
      status: "merged",
      tier: "L0",
      mergeStrategy: settings.mergeStrategy,
      requireApproval: false,
      conflictingFiles: [],
      gateReport: null,
      integratorAttempts: 0,
      mergedCommitSha: null,
      lastError: null,
      createdAt: ticket.createdAt,
      updatedAt: now,
      mergedAt: now,
    };
  }
  host.state.lastIntegratorTargetByTicket.delete(ticketId);
  let item: MergeQueueItem;
  try {
    item = await host.mergeQueue.approveMerge(ticketId, {
      projectRoot,
      engineType: project.engineType,
      runIntegrator: (ctx) => host.runIntegratorSession(projectId, ctx),
      isMainWorkspaceBusy: () => host.state.serialSharedLeases.has(projectId),
      producerGuidance: options?.producerGuidance ?? null,
      forceEscalated: options?.forceEscalated ?? false,
      onMergeStageChange: host.createMergeStageObserver(projectId, ticketId),
    });
  } catch (err) {
    if (err instanceof EffectLaterError) {
      host.engine.markTicketReadyToMerge(ticketId);
      host.effects.enqueue(
        "merge_ticket",
        ticketId,
        { projectId, ticketId },
        { delayMs: err.delayMs },
      );
      host.projectTicketState(ticketId);
      const queuedItem = host.mergeQueue.getItem(ticketId);
      if (queuedItem) {
        return queuedItem;
      }
      throw err;
    }
    throw err;
  }
  await host.finalizeMergeOutcome(projectId, ticketId, item, { excludeDecisionMessageId: options?.resolvingDecisionMessageId });
  if (item.status === "merged") {
    supersedePendingDecisionCards(host.deps.db, projectId, {
      ticketId,
      reason: "工单已合入主干",
    });
    reconcileGlobalDecisionCards(host.deps.db);
    host.syncProjectThreadState(projectId);
    host.deps.onBroadcastDispatchUpdated?.(projectId);
    host.syncGlobalThreadState();
    host.deps.onBroadcastStudioDispatchUpdated?.([projectId]);
  }
  host.effects.kick();
  return item;
}


/** 核销单条已在外部合入主干的工单，自动作废拍板卡并唤醒下游依赖 */
export async function reconcileExternalMergedTicket(
  host: OrchestratorHost,
  
  projectId: string,
  ticketId: string,
  options?: { forceManualConfirm?: boolean },
): Promise<{
  reconciled: boolean;
  method: "ancestor" | "patch_equivalent" | "commit_log_match" | "manual_confirm" | null;
  commitSha: string | null;
  mergeItem: MergeQueueItem | null;
}> {
  const ticket = host.engine.getTicket(ticketId);
  if (!ticket || ticket.projectId !== projectId) {
    throw new Error(`Ticket '${ticketId}' not found in project '${projectId}'`);
  }
  const projectRoot = host.resolveProjectRoot(projectId);
  if (!projectRoot) {
    throw new Error(`Project '${projectId}' has no bound workspace root`);
  }
  const res = await host.mergeQueue.reconcileExternalMerge(ticketId, {
    projectRoot,
    forceManualConfirm: options?.forceManualConfirm ?? false,
  });
  if (res.reconciled) {
    await releaseReviewGraceSession(host, ticketId);
    cleanupTicketRuntimeState(host, ticketId, { reason: "complete", projectId });
    supersedePendingDecisionCards(host.deps.db, projectId, {
      ticketId,
      reason:
        res.method === "manual_confirm"
          ? "制作人已确认该分支在外部合入主干"
          : "已自动检测到该分支在外部合入主干",
    });
    reconcileGlobalDecisionCards(host.deps.db);
    host.projectTicketState(ticketId);
    host.wakeDependentTickets(ticketId, projectId);
    host.syncProjectThreadState(projectId);
    host.deps.onBroadcastDispatchUpdated?.(projectId);
    host.syncGlobalThreadState();
    host.deps.onBroadcastStudioDispatchUpdated?.([projectId]);
    host.effects.kick();
  }
  return {
    reconciled: res.reconciled,
    method: res.method,
    commitSha: res.commitSha,
    mergeItem: res.item,
  };
}

/** 扫描项目下处于 merge_blocked / ready_to_merge 的工单，自动收敛已在外部合入主干的分支与决策卡 */
export async function reconcileProjectExternalMerges(
  host: OrchestratorHost,
  projectId: string): Promise<string[]> {
  const projectRoot = host.resolveProjectRoot(projectId);
  if (!projectRoot || !fs.existsSync(projectRoot)) {
    return [];
  }
  const candidates = host.engine
    .listTickets(projectId)
    .filter(
      (t) =>
        t.archivedAt === null &&
        t.workspaceMode === "isolated_worktree" &&
        (t.status === "merge_blocked" || t.status === "ready_to_merge"),
    );
  if (candidates.length === 0) {
    return [];
  }
  const reconciledIds: string[] = [];
  for (const ticket of candidates) {
    try {
      const res = await host.reconcileExternalMergedTicket(projectId, ticket.id, {
        forceManualConfirm: false,
      });
      if (res.reconciled) {
        reconciledIds.push(ticket.id);
      }
    } catch {
      // Non-fatal individual git inspection error
    }
  }
  return reconciledIds;
}

/** 节流触发后台外部合入扫描（仅当项目存在 merge_blocked / ready_to_merge 工单时异步执行） */
export function scheduleProjectExternalMergeReconcile(
  host: OrchestratorHost,
  projectId: string, minIntervalMs = 10_000): void {
  if (host.state.closed || host.state.externalMergeCheckInFlight.has(projectId)) {
    return;
  }
  const now = Date.now();
  const last = host.state.lastExternalMergeCheckAt.get(projectId) ?? 0;
  if (now - last < minIntervalMs) {
    return;
  }
  const hasCandidate = host.engine
    .listTickets(projectId)
    .some(
      (t) =>
        t.archivedAt === null &&
        t.workspaceMode === "isolated_worktree" &&
        (t.status === "merge_blocked" || t.status === "ready_to_merge"),
    );
  if (!hasCandidate) {
    return;
  }
  host.state.lastExternalMergeCheckAt.set(projectId, now);
  host.state.externalMergeCheckInFlight.add(projectId);
  void host.reconcileProjectExternalMerges(projectId)
    .catch(() => undefined)
    .finally(() => {
      host.state.externalMergeCheckInFlight.delete(projectId);
    });
}

export async function discardTicketMerge(
  host: OrchestratorHost,
  
  projectId: string,
  ticketId: string,
): Promise<MergeQueueItem | null> {
  const ticket = host.engine.getTicket(ticketId);
  if (!ticket || ticket.projectId !== projectId) {
    throw new Error(`Ticket '${ticketId}' not found in project '${projectId}'`);
  }
  const projectRoot = host.resolveProjectRoot(projectId);
  if (
    !projectRoot ||
    (ticket.workspaceMode === "serial_shared" &&
      !ticket.branchName)
  ) {
    host.deps.db
      .prepare("DELETE FROM scheduling_merge_queue WHERE ticket_id = ?")
      .run(ticketId);
    await releaseReviewGraceSession(host, ticketId);
    host.engine.stopTicket(ticketId, "discarded_by_user");
    cleanupTicketRuntimeState(host, ticketId, { reason: "stop", projectId });
    supersedePendingDecisionCards(host.deps.db, projectId, {
      ticketId,
      reason: "制作人已废弃该待合入变更",
    });
    host.projectTicketState(ticketId);
    return host.mergeQueue.getItem(ticketId);
  }
  const item = await host.mergeQueue.discardMerge(ticketId, { projectRoot });
  await releaseReviewGraceSession(host, ticketId);
  cleanupTicketRuntimeState(host, ticketId, { reason: "stop", projectId });
  host.projectTicketState(ticketId);
  host.effects.kick();
  return item;
}

export async function handleMergeTicketEffect(
  host: OrchestratorHost,
  
  projectId: string,
  ticketId: string,
): Promise<void> {
  if (host.state.closed) {
    throw new EffectShutdownAbortError("Server shutting down");
  }
  const existingTicket = host.engine.getTicket(ticketId);
  if (
    !existingTicket ||
    existingTicket.status === "merged" ||
    existingTicket.status === "stopped" ||
    existingTicket.status === "merge_blocked"
  ) {
    return;
  }
  const project = host.deps.projectService.requireProjectById(projectId);
  const projectRoot = host.resolveProjectRoot(projectId);
  const settings = host.readSettingsSnapshot();

  if (!projectRoot) {
    await releaseReviewGraceSession(host, ticketId);
    host.engine.markTicketMergeBlocked(ticketId, "未绑定本地 Git 工作目录");
    host.projectTicketState(ticketId);
    return;
  }

  const lanePolicy = resolveLaneExecutionPolicy({
    lane: existingTicket.intentLane ?? "L1_fast",
    trustLevel: settings.trustLevel,
    taskType: existingTicket.taskType ?? "coding",
    modelFallbackPolicy: settings.modelFallbackPolicy,
    mergeAutoL0: settings.mergeAutoL0,
  });
  const isWorktreeTicket =
    existingTicket.workspaceMode === "isolated_worktree" ||
    Boolean(existingTicket.branchName);
  const reviewCwd = isWorktreeTicket ? existingTicket.worktreePath : projectRoot;

  // Graded intent-anchored pre-merge blind review (runs for both isolated_worktree and serial_shared when enabled)
  if (
    lanePolicy.shouldRunBlindReview &&
    reviewCwd &&
    fs.existsSync(reviewCwd)
  ) {
    const snap = collectWorktreeGitSnapshot(
      reviewCwd,
      existingTicket.baseGitRef,
    );
    const reviewInteractions = listTicketInteractions(host.deps.db, ticketId).filter(
      (i) => i.kind === "review",
    );
    const alreadyReviewedCurrentSha =
      isWorktreeTicket &&
      Boolean(snap.headSha) &&
      reviewInteractions.some((r) => {
        if (r.gitSha !== snap.headSha) return false;
        try {
          const p = JSON.parse(r.summaryJson || "{}") as Record<string, unknown>;
          return p.verdict === "approve" || r.reason === "auto_pre_merge_review_passed";
        } catch {
          return false;
        }
      });
    if (!alreadyReviewedCurrentSha && (snap.commitLog.length > 0 || snap.statusShort.length > 0)) {
      try {
        const reviewRes = await host.handleWorkerRequestReview({
          projectId,
          ticketId,
          automaticPreMerge: true,
        });
        const rejected =
          reviewRes.verdict === "block" ||
          (reviewRes.verdict === "request_changes" &&
            (reviewRes.severity === "p1" || reviewRes.severity === "hard_fail"));
        if (rejected) {
          const findingLines = reviewRes.findings
            .map(
              (f) =>
                `- [${f.severity}]${f.file ? ` (${f.file})` : ""} ${f.issue}${f.suggestion ? ` — 建议：${f.suggestion}` : ""}`,
            )
            .join("\n");
          const feedbackMd = [
            `[合入前异构盲审拦截 | 审查者：${reviewRes.reviewerProviderId}${reviewRes.reviewerModelId ? ` / ${reviewRes.reviewerModelId}` : ""} | verdict=${reviewRes.verdict} (${reviewRes.severity})]`,
            reviewRes.summary,
            ...(findingLines ? ["", "缺陷明细：", findingLines] : []),
          ].join("\n");

          const priorRejections = reviewInteractions.filter(
            (r) => r.reason === "auto_pre_merge_review_rejected",
          ).length;
          if (priorRejections > 0) {
            try {
              host.harness.analyzeTicketReworkAndPropose(projectId, {
                ticketId,
                title: existingTicket.title,
                kind: "taste_profile",
                rule: `交付前需先满足：${reviewRes.findings[0]?.issue ?? reviewRes.summary}`,
                rationale: `工单 [${ticketId}] 连续被异构盲审退回，建议将此约束沉淀入项目品味档案。`,
              });
            } catch {}
          }
          if (priorRejections === 0) {
            host.engine.requeueTicketForReviewFix(ticketId, feedbackMd);
            host.projectTicketState(ticketId);
            return;
          }

          const nowBlocked = Date.now();
          const findingFiles = Array.from(
            new Set(
              reviewRes.findings
                .map((f) => f.file?.trim())
                .filter((f): f is string => Boolean(f)),
            ),
          );
          const mqId = `mq-${crypto.randomUUID().slice(0, 8)}`;
          host.deps.db.transaction(() => {
            host.deps.db
              .prepare(
                `INSERT INTO scheduling_merge_queue (
                   id, project_id, ticket_id, status, tier, merge_strategy, require_approval,
                   conflicting_files_json, last_error, conflict_classification, escalation_reason,
                   created_at, updated_at
                 ) VALUES (?, ?, ?, 'needs_human', 'L2', ?, 0, ?, ?, 'gate_failure', 'unresolved_after_escalation', ?, ?)
                 ON CONFLICT(ticket_id) DO UPDATE SET
                   status = 'needs_human',
                   tier = 'L2',
                   conflicting_files_json = excluded.conflicting_files_json,
                   last_error = excluded.last_error,
                   conflict_classification = 'gate_failure',
                   escalation_reason = 'unresolved_after_escalation',
                   updated_at = excluded.updated_at`,
              )
              .run(
                mqId,
                projectId,
                ticketId,
                settings.mergeStrategy,
                JSON.stringify(findingFiles),
                feedbackMd.slice(0, 2000),
                nowBlocked,
                nowBlocked,
              );
            host.engine.markTicketMergeBlocked(ticketId, feedbackMd);
          })();

          const decisionTitle = `盲审二次退回待拍板：${existingTicket.title}`;
          const question = `工单「${existingTicket.title}」连续 ${priorRejections + 1} 次未通过合入前异构盲审，已升档至 L2 等待你拍板：\n${reviewRes.summary}`;
          const options = isWorktreeTicket
            ? [
                { id: "resolve_with_guidance", label: "按补充指引唤醒继续修复并重新盲审" },
                { id: "approve_merge", label: "忽略盲审拦截并尝试合入主干" },
                { id: "reconcile_external_merge", label: "我已在外部合入主干（核销卡片并清理）" },
                { id: "discard_merge", label: "废弃该工单分支并删除 Worktree" },
              ]
            : [
                { id: "resolve_with_guidance", label: "按补充指引唤醒继续修复并重新盲审" },
                { id: "approve_merge", label: "忽略盲审拦截并确认生效" },
                { id: "discard_merge", label: "废弃该工单变更并停止" },
              ];
          if (!host.hasIdenticalPendingMergeCard(projectId, ticketId, question)) {
            supersedePendingDecisionCards(host.deps.db, projectId, {
              ticketId,
              reason: "异构盲审二次退回，已升档至 L2 待拍板",
            });
            const mergeDecisionMsgId = host.insertDispatchMessage(projectId, {
              role: "dispatcher",
              kind: "decision_card",
              contentMd: question,
              status: "pending_decision",
              payload: {
                ticketId,
                workerJobId: ticketId,
                mergeQueueDecision: true,
                blindReviewBlocked: true,
                priorRejections: priorRejections + 1,
                reviewerProviderId: reviewRes.reviewerProviderId,
                reviewerModelId: reviewRes.reviewerModelId ?? null,
                reviewVerdict: reviewRes.verdict,
                reviewSeverity: reviewRes.severity,
                reviewSummary: reviewRes.summary,
                reviewFindings: reviewRes.findings,
                rejectionReason: feedbackMd,
                conflictingFiles: findingFiles,
                worktreePath: existingTicket.worktreePath,
                title: decisionTitle,
                question,
                options,
              },
            });
            if (existingTicket.originScope === "studio_global") {
              const projName =
                host.deps.projectService.getProjectById(projectId)?.name ?? projectId;
              mirrorProjectDecisionCardToGlobal(host.deps.db, {
                projectId,
                projectName: projName,
                projectMessageId: mergeDecisionMsgId,
                ticketId,
                title: decisionTitle,
                question,
                options,
                isMergeDecision: true,
                conflictingFiles: findingFiles,
                worktreePath: existingTicket.worktreePath,
              });
            }
          }
          await releaseReviewGraceSession(host, ticketId);
          cleanupTicketRuntimeState(host, ticketId, { reason: "fail", projectId });
          host.projectTicketState(ticketId);
          return;
        }
      } catch (reviewErr) {
        const skipReason =
          reviewErr instanceof Error ? reviewErr.message : String(reviewErr);
        host.workerStreams.recordSystemEvent({
          projectId,
          ticketId,
          assignmentId: existingTicket.activeAssignmentId,
          subject: "review_skipped",
          body: `合入前异构盲审已跳过（未静默降级）：${skipReason}`,
        });
        // Non-fatal if no heterogeneous reviewer is available online; proceed to deterministic gate
      }
    }
  }

  if (!isWorktreeTicket) {
    // Drop any phantom queued row created by worker_request_merge on serial_shared tickets.
    host.deps.db
      .prepare("DELETE FROM scheduling_merge_queue WHERE ticket_id = ? AND status = 'queued'")
      .run(ticketId);
    const gateReport = await runDeterministicPostGateAsync({
      workspaceRoot: projectRoot,
      gateConfigRoot: projectRoot,
      engineType: project.engineType,
      protectedPaths: existingTicket.sprintContract?.protectedPaths,
      baseGitRef: existingTicket.baseGitRef,
      jobStartedAt: existingTicket.createdAt,
      jobCreatedAt: existingTicket.createdAt,
      roleLabel: "code",
      deliverablesCount: 1,
    });
    if (gateReport.status === "failed") {
      const failedDetail = gateReport.checks
        .filter((c) => !c.ok)
        .map((c) => `- ${c.name}: ${c.detail}`)
        .join("\n");
      const reason = `确定性门禁拦截（串行共享区）：\n${failedDetail || "检查未通过"}`;
      await releaseReviewGraceSession(host, ticketId);
      host.engine.markTicketMergeBlocked(ticketId, reason);
      host.emitSerialMergeDecisionCard(
        projectId,
        existingTicket,
        reason,
      );
      host.projectTicketState(ticketId);
      return;
    }
    if (lanePolicy.requireMergeApproval) {
      const question = `串行工单「${existingTicket.title}」已通过自动检查，当前信任级别要求你拍板确认合入生效。`;
      await releaseReviewGraceSession(host, ticketId);
      host.engine.markTicketMergeBlocked(ticketId, question);
      host.emitSerialMergeDecisionCard(
        projectId,
        existingTicket,
        question,
      );
      host.projectTicketState(ticketId);
      return;
    }
    await host.completeSerialSharedMerge(projectId, existingTicket);
    return;
  }

  host.mergeQueue.enqueueMerge(ticketId, {
    requireApproval: lanePolicy.requireMergeApproval,
    strategy: settings.mergeStrategy,
  });

  if (host.state.closed) {
    throw new EffectShutdownAbortError("Server shutting down");
  }
  let result: MergeQueueItem;
  try {
    result = await host.mergeQueue.processTicketMerge(ticketId, {
      projectRoot,
      engineType: project.engineType,
      runIntegrator: (ctx) => host.runIntegratorSession(projectId, ctx),
      isMainWorkspaceBusy: () => host.state.serialSharedLeases.has(projectId),
      onMergeStageChange: host.createMergeStageObserver(projectId, ticketId),
    });
  } catch (err) {
    if (err instanceof EffectShutdownAbortError || host.state.closed) {
      throw err instanceof EffectShutdownAbortError
        ? err
        : new EffectShutdownAbortError("Server shutting down");
    }
    throw err;
  }
  if (host.state.closed) {
    throw new EffectShutdownAbortError("Server shutting down");
  }

  await host.finalizeMergeOutcome(projectId, ticketId, result);
}

export function hasIdenticalPendingMergeCard(
  host: OrchestratorHost,
  
  projectId: string,
  ticketId: string,
  question: string,
  excludeMessageId?: string,
): boolean {
  const rows = host.deps.db
    .prepare(
      `SELECT id, payload_json
       FROM dispatch_messages
       WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision'`,
    )
    .all(projectId) as Array<{ id: string; payload_json: string }>;
  for (const row of rows) {
    if (excludeMessageId && row.id === excludeMessageId) continue;
    try {
      const p = JSON.parse(row.payload_json) as Record<string, unknown>;
      if (
        p.ticketId === ticketId &&
        p.mergeQueueDecision === true &&
        p.question === question
      ) {
        return true;
      }
    } catch {}
  }
  return false;
}

export function createMergeStageObserver(
  host: OrchestratorHost,
  
  projectId: string,
  ticketId: string,
): (ev: MergeStageProgressEvent) => void {
  return (ev) => {
    const attempt = ev.attempt ?? 1;
    const stageHeadline =
      ev.stage === "rebasing"
        ? "合并队列: 正在同步主干并自动合入"
        : ev.stage === "gate_checking"
          ? "合并门禁: 正在校验构建与类型检查"
          : ev.escalated
            ? ev.conflictingFiles.length > 0
              ? `L1 升档整合: 正在消解 ${ev.conflictingFiles.length} 个冲突文件（第 ${attempt} 轮）`
              : `L1 升档整合: 正在修复门禁问题（第 ${attempt} 轮）`
            : ev.conflictingFiles.length > 0
              ? `L1 合并整合: 正在自动消解 ${ev.conflictingFiles.length} 个冲突文件（第 ${attempt} 轮）`
              : `L1 合并整合: 正在自动修复门禁问题（第 ${attempt} 轮）`;

    const activity = host.state.activityTracker.setStageActivity(
      ticketId,
      "tool_running",
      stageHeadline,
    );
    const conflictSuffix =
      ev.conflictingFiles.length > 0
        ? `\n冲突文件：${ev.conflictingFiles.slice(0, 6).join("、")}${ev.conflictingFiles.length > 6 ? ` 等 ${ev.conflictingFiles.length} 个` : ""}`
        : "";
    const activeAsgId = host.engine.getTicket(ticketId)?.activeAssignmentId ?? null;
    host.workerStreams.recordSystemEvent({
      projectId,
      ticketId,
      assignmentId: activeAsgId,
      subject: "merge_progress",
      body: `${ev.detail}${conflictSuffix}`,
      liveActivity: activity,
    });
    host.projectTicketState(ticketId);
  };
}

export async function finalizeMergeOutcome(
  host: OrchestratorHost,
  
  projectId: string,
  ticketId: string,
  result: MergeQueueItem,
  outcomeOpts?: { excludeDecisionMessageId?: string },
): Promise<void> {
  const t = host.engine.getTicket(ticketId);
  const capId = host.getTicketCapsuleId(ticketId);

  if (
    result.status === "merged" ||
    result.status === "needs_human" ||
    result.status === "discarded"
  ) {
    await releaseReviewGraceSession(host, ticketId);
    cleanupTicketRuntimeState(host, ticketId, {
      reason: result.status === "discarded" ? "stop" : result.status === "merged" ? "complete" : "fail",
      projectId,
    });
  }

  if (result.status === "merged" && t) {
    host.state.recoveryTracker.clear(ticketId);
    supersedePendingDecisionCards(host.deps.db, projectId, {
      ticketId,
      reason: "工单已成功合入主干",
    });
    recordExecutionEvent(host.deps.db, {
      projectId,
      capsuleMessageId: capId,
      jobId: ticketId,
      kind: "gate_checked",
      fromNodeId: `worker:${ticketId}`,
      toNodeId: "coordinator",
      actorRole: t.roleLabel,
      agentId: t.providerId,
      modelId: t.modelId,
      effectiveModelLabel: t.modelId || "默认模型",
      title: `门禁通过 (${result.tier})`,
      detailMd: `Commit ${(result.mergedCommitSha ?? "").slice(0, 8)}`,
      status: "passed",
    });
    const didEscalate = Boolean(
      result.resolutionAudit?.some((rec) => rec.escalated && rec.outcome === "resolved"),
    );
    const didDeterministic = Boolean(
      result.resolutionAudit?.some(
        (rec) => rec.stage === "l0_deterministic" && rec.outcome === "resolved",
      ),
    );
    const mergeShort = (result.mergedCommitSha ?? "").slice(0, 8);
    const branchSha = result.branchCommitSha ?? null;
    const branchShort =
      branchSha && branchSha !== result.mergedCommitSha ? branchSha.slice(0, 8) : null;
    const commitDesc = branchShort
      ? `主干合入提交 \`${mergeShort}\`（来源分支提交 \`${branchShort}\`）`
      : `主干合入提交 \`${mergeShort}\``;
    const mergeOutcomeSummary = didEscalate
      ? `工单「${t.title}」已自动解决非功能冲突（L1 升档）并通过门禁验证合入主干（${commitDesc}），临时 Worktree 已清理。`
      : didDeterministic
        ? `工单「${t.title}」已通过 L0 确定性自动消解非功能冲突并经门禁合入主干（${commitDesc}），临时 Worktree 已清理。`
        : `工单「${t.title}」已通过 ${result.tier} 门禁验证并自动合入主干（${commitDesc}），临时 Worktree 已清理。`;
    logRuntimeEvent("info", "merge.queue", "merged", {
      projectId,
      workItemId: t.itemId ?? null,
      ticketId,
      tier: result.tier,
      mergeCommitSha: result.mergedCommitSha,
      branchCommitSha: branchSha,
      message: `Ticket merged (${result.tier})`,
    });
    host.recordTicketCompletionAndMaybeSynthesizeOutcome(projectId, t, {
      title: `已合入主干：${t.title}`,
      detailMd: t.latestReport?.summary ?? "已完成并清理临时 Worktree",
      outcomeCardMd: mergeOutcomeSummary,
      payloadExtra: {
        mergeCommitSha: result.mergedCommitSha,
        ...(branchSha ? { branchCommitSha: branchSha } : {}),
        tier: result.tier,
      },
    });
    host.telemetryTracker.transitionPhase(ticketId, "completed", {
      projectId,
      workItemId: t.itemId,
      missionId: t.missionId,
    });
    await host.evaluateAndEnqueueMergedHooks(projectId, t, result.mergedCommitSha);
  } else if (result.status === "needs_human" && t) {
    logRuntimeEvent("warn", "merge.queue", "blocked_needs_human", {
      projectId,
      workItemId: t.itemId ?? null,
      ticketId,
      reason: result.lastError ?? "合并审批或冲突裁决",
    });
    host.telemetryTracker.transitionPhase(ticketId, "waiting_user_approval", {
      projectId,
      workItemId: t.itemId,
      missionId: t.missionId,
      waitingReason: result.lastError ?? "合并审批或冲突裁决",
    });
    const conflictBrief = buildMergeConflictBrief({
      db: host.deps.db,
      projectId,
      ticket: t,
      mergeItem: result,
      projectRoot: host.resolveProjectRoot(projectId),
    });
    const question = conflictBrief.headline;
    const decisionTitle =
      conflictBrief.escalationReason === "functional_conflict"
        ? `功能冲突裁决：${t.title}`
        : conflictBrief.escalationReason === "unresolved_after_escalation"
          ? `升档后仍需协助：${t.title}`
          : conflictBrief.escalationReason === "locked_constraint_conflict"
            ? `锁定约束冲突：${t.title}`
            : `合并审批 / 冲突裁决：${t.title}`;
    const options =
      conflictBrief.escalationReason === "producer_approval_required"
        ? [
            { id: "approve_merge", label: "确认合入主干并清理 Worktree" },
            { id: "reconcile_external_merge", label: "我已在外部合入主干（核销卡片并清理）" },
            { id: "discard_merge", label: "废弃该工单分支并删除 Worktree" },
          ]
        : [
            { id: "resolve_with_guidance", label: "按补充指引唤醒继续解决并自动合入" },
            { id: "approve_merge", label: "升档重试自动合入主干并清理 Worktree" },
            { id: "reconcile_external_merge", label: "我已在外部合入主干（核销卡片并清理）" },
            { id: "discard_merge", label: "废弃该工单分支并删除 Worktree" },
          ];
    if (!host.hasIdenticalPendingMergeCard(projectId, ticketId, question, outcomeOpts?.excludeDecisionMessageId)) {
      supersedePendingDecisionCards(host.deps.db, projectId, {
        ticketId,
        reason: "合并状态已更新",
      });
      const mergeDecisionMsgId = host.insertDispatchMessage(projectId, {
        role: "dispatcher",
        kind: "decision_card",
        contentMd: question,
        status: "pending_decision",
        payload: {
          ticketId,
          workerJobId: ticketId,
          mergeQueueDecision: true,
          conflictingFiles: result.conflictingFiles,
          worktreePath: t.worktreePath,
          mergeConflictBrief: conflictBrief,
          title: decisionTitle,
          question,
          options,
        },
      });
      if (t.originScope === "studio_global") {
        const projName =
          host.deps.projectService.getProjectById(projectId)?.name ?? projectId;
        mirrorProjectDecisionCardToGlobal(host.deps.db, {
          projectId,
          projectName: projName,
          projectMessageId: mergeDecisionMsgId,
          ticketId,
          title: decisionTitle,
          question,
          options,
          isMergeDecision: true,
          conflictingFiles: result.conflictingFiles,
          worktreePath: t.worktreePath,
          mergeConflictBrief: conflictBrief,
        });
      }
    }
  }

  host.projectTicketState(ticketId);
}

export async function runIntegratorSession(
  host: OrchestratorHost,
  
  projectId: string,
  ctx: IntegratorContext,
  quotaRetryUsed = false,
): Promise<IntegratorResult> {
  const settings = host.readSettingsSnapshot();
  const providers = await host.driver.listProviders(false).catch(() => []);
  const usageSummary = host.state.usageSummaryProvider
    ? await host.state.usageSummaryProvider().catch(() => null)
    : null;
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
  const previousTarget = host.state.lastIntegratorTargetByTicket.get(ctx.ticket.id) ?? null;
  const isEscalated = Boolean(ctx.escalated);
  const resolvedTarget = resolveIntegratorTarget({
    escalated: isEscalated,
    previousTarget,
    ticket: ctx.ticket,
    settings,
    providers,
    cooldowns: host.quotaCooldowns,
    usageSummary,
    profilesByProvider,
  });
  if (resolvedTarget.dispatchDecision) {
    host.engine.updateTicketDispatchDecision(
      ctx.ticket.id,
      resolvedTarget.dispatchDecision,
    );
  }
  const modelInfo: IntegratorModelInfo = {
    providerId: resolvedTarget.providerId,
    modelId: resolvedTarget.modelId,
    modelEffort: resolvedTarget.modelEffort,
    modelTier: resolvedTarget.modelTier,
    escalationBasis: resolvedTarget.escalationBasis,
  };
  host.state.lastIntegratorTargetByTicket.set(ctx.ticket.id, modelInfo);

  const integratorToken = host.mcpGateway.issueToken({
    role: "integrator",
    projectId,
    ticketId: ctx.ticket.id,
    allowedWorkspaceRoot: ctx.worktreePath,
  });
  const mcpHttpUrl = host.mcpGateway.getHttpMcpUrl(integratorToken);

  const relatedSummary = (() => {
    try {
      const mq = host.mergeQueue.getItem(ctx.ticket.id);
      if (!mq || ctx.conflictingFiles.length === 0) return "";
      const brief = buildMergeConflictBrief({
        db: host.deps.db,
        projectId,
        ticket: ctx.ticket,
        mergeItem: { ...mq, conflictingFiles: ctx.conflictingFiles },
        projectRoot: host.resolveProjectRoot(projectId),
      });
      if (brief.overlappingMergedTickets.length === 0) return "";
      return [
        "### 主干近期关联已合入工单（用于判断是否功能冲突或重复）",
        ...brief.overlappingMergedTickets
          .slice(0, 5)
          .map(
            (rel) =>
              `- ${rel.ticketId}（${rel.title}${rel.isLikelyDuplicate ? " · 疑似同主题重复" : ""}）：${rel.summary}`,
          ),
      ].join("\n");
    } catch {
      return "";
    }
  })();

  const roleHeading = isEscalated
    ? `你是专职合并整合者（L1 能力升档 Integrator Worker），第 ${ctx.attempt} 次尝试。`
    : `你是专职合并整合者（L1 Integrator Worker），第 ${ctx.attempt} 次尝试。`;

  const prompt = [
    roleHeading,
    ...(isEscalated && resolvedTarget.escalationBasis
      ? [`- 升档依据：${resolvedTarget.escalationBasis}`]
      : []),
    `- 执行阶段：${ctx.stage === "gate_fix" ? "合入门禁修复" : "Git 冲突消解"}`,
    `- 工单 [${ctx.ticket.id}]：${ctx.ticket.title}`,
    `- 授权范围（Mandate）：${ctx.ticket.mandate}`,
    `- 工作区（已隔离）：${ctx.worktreePath}`,
    `- 目标主干：${ctx.targetBranch}`,
    `- 冲突文件：${ctx.conflictingFiles.join(", ") || "（无，门禁未通过）"}`,
    `- 错误摘要：${ctx.conflictError}`,
    ...(ctx.producerGuidance
      ? ["", "## 制作人拍板指引（最高优先级，必须严格落实）", ctx.producerGuidance]
      : []),
    ...(ctx.previousAttemptSummary
      ? [
          "",
          "## 上一轮自动整合记录（请直接从卡点突破，勿重复无效操作）",
          `- 上一轮模型：${ctx.previousAttemptModel || "默认"}`,
          `- 上一轮结论/卡点：${ctx.previousAttemptSummary}`,
        ]
      : []),
    ...(ctx.migrationRenameHints && ctx.migrationRenameHints.length > 0
      ? [
          "",
          "## 检测到数据库迁移号撞车（含硬编码引用，请同步重命名并更新引用）",
          ...ctx.migrationRenameHints.map(
            (h) =>
              `- ${h.file} → ${h.suggestedName}（引用位置：${h.referencedIn.join("、")}）`,
          ),
        ]
      : []),
    ...(relatedSummary ? ["", relatedSummary] : []),
    "",
    "## 分类判定与解决铁律",
    "1. **非功能性冲突（默认必须自动解决保留双方功能）**：import 并集、路由/注册表/store/exports 双向追加、文档/日志并集、数据库迁移号顺延、简单类型/签名适配——请直接修复、清理全部冲突标记、跑通测试并 `git add` + `git commit`，随后调用 `integrator_report_resolved(summary, conflictCategory)`。",
    "2. **功能冲突（禁止盲目覆写，跳过升档直报制作人）**：仅当两侧修改在业务规则/交互行为/架构约束上确有互斥或二选一取舍（或同主题重复工单无法确定保留哪一版）时，调用 `integrator_escalate(reason, conflictType='functional_conflict', functionalConflictPoints=[...], recommendedAction=...)`。",
    "3. **非功能冲突但当前档位解决不了**：请传 `conflictType='needs_escalation'`（若已处于升档轮则传 `'technical_unresolved'`），并在 `attemptedSteps` 中如实写明已排查步骤与卡点。",
    "",
    buildOutputLanguageDirective(settings.outputLanguage, "integrator"),
    "",
    "请直接在该工作区内完成解决并确保无冲突标记。",
  ].join("\n");

  const completion = new Promise<IntegratorResult>((resolve) => {
    host.state.pendingIntegrators.set(ctx.ticket.id, resolve);
  });
  const integRecoveryKey = `integ:${ctx.ticket.id}`;
  let integratorSessionId: string | null = null;
  const modelTag = resolvedTarget.modelId
    ? `${resolvedTarget.providerId}/${resolvedTarget.modelId}${resolvedTarget.modelEffort ? ` · ${resolvedTarget.modelEffort}` : ""}`
    : resolvedTarget.providerId;

  try {
    if (host.state.recoveryTracker.get(integRecoveryKey)?.state === "waiting_network") {
      const preProbe = await host.connectivityProbe.check();
      if (!preProbe.reachable) {
        throw new Error(
          `network error: ${preProbe.detail ?? "connectivity probe unreachable"}`,
        );
      }
    }
    let lastIntegBroadcastAt = 0;
    const integratorEngineType =
      host.deps.projectService.getProjectById(projectId)?.engineType ?? null;
    const integratorPrompt = appendPluginMcpPromptHints(
      prompt,
      "integrator",
      host.mcpGateway.listAvailablePluginMcpServersForRole("integrator", {
        projectId,
        engineType: integratorEngineType,
      }),
    );
    const handle = await host.driver.startSession({
      projectId,
      ...(integratorEngineType ? { engineType: integratorEngineType } : {}),
      role: "integrator",
      providerId: resolvedTarget.providerId,
      modelId: resolvedTarget.modelId,
      modelEffort: resolvedTarget.modelEffort ?? null,
      cwd: ctx.worktreePath,
      ticketId: ctx.ticket.id,
      initialPrompt: integratorPrompt,
      mcpToken: integratorToken,
      mcpHttpUrl,
      sandboxPolicy: {
        ...INTEGRATOR_SANDBOX_POLICY,
        allowedWorkspaceRoot: ctx.worktreePath,
      },
      onSessionCreated: (sid) => {
        integratorSessionId = sid;
      },
      onUpdate: (ev) => {
        const tracked = host.state.activityTracker.onEvent(ctx.ticket.id, ev);
        const stagePrefix = isEscalated ? "L1 升档消解" : "L1 冲突消解";
        if (
          tracked.activity.phase === "tool_running" &&
          tracked.activity.currentToolTitle
        ) {
          host.state.activityTracker.setStageActivity(
            ctx.ticket.id,
            "tool_running",
            `${stagePrefix} (${modelTag}): ${tracked.activity.currentToolTitle}`,
          );
        } else if (
          tracked.activity.phase === "thinking" ||
          tracked.activity.phase === "responding"
        ) {
          host.state.activityTracker.setStageActivity(
            ctx.ticket.id,
            "tool_running",
            `${stagePrefix} (${modelTag}): 正在分析冲突并验证修复（第 ${ctx.attempt} 轮）`,
          );
        }
        const now = Date.now();
        if (tracked.changed || now - lastIntegBroadcastAt >= 400) {
          lastIntegBroadcastAt = now;
          host.deps.onBroadcastDispatchUpdated?.(projectId);
        }
      },
    });
    if (host.state.closed) {
      throw new EffectShutdownAbortError("Server shutting down");
    }
    if (!integratorSessionId) {
      integratorSessionId = handle.sessionId;
    }
    host.state.recoveryTracker.clear(integRecoveryKey);

    const resolvedBeforeEnd = host.state.pendingIntegrators.has(ctx.ticket.id);
    if (resolvedBeforeEnd) {
      host.state.pendingIntegrators.delete(ctx.ticket.id);
      return {
        resolved: false,
        exitedWithoutToolCall: true,
        summary: "Integrator exited without calling resolution tool",
        modelInfo,
      };
    }
    const res = await completion;
    return { ...res, modelInfo: res.modelInfo ?? modelInfo };
  } catch (err) {
    host.state.pendingIntegrators.delete(ctx.ticket.id);
    if (err instanceof EffectShutdownAbortError || host.state.closed) {
      throw err instanceof EffectShutdownAbortError
        ? err
        : new EffectShutdownAbortError("Server shutting down");
    }
    const msg = err instanceof Error ? err.message : String(err);
    const integPoolId = host.extractPoolIdForTarget(
      resolvedTarget.providerId,
      resolvedTarget.modelId,
      msg,
    );
    const decision = await evaluateRecoveryDecision({
      key: integRecoveryKey,
      rateLimitKey: host.quotaCooldowns.buildPoolKey(
        resolvedTarget.providerId,
        integPoolId,
      ),
      errorMessage: msg,
      rawError: err,
      providerId: resolvedTarget.providerId,
      modelId: resolvedTarget.modelId,
      tracker: host.state.recoveryTracker,
      connectivityProbe: host.connectivityProbe,
      maxAutoHealRounds: 0,
      treatRepeatedRateLimitAsCooldown:
        settings.modelFallbackPolicy.treatRepeatedRateLimitAsCooldown,
      networkBackoffBaseMs: host.deps.networkBackoffBaseMs,
      networkBackoffMaxMs: host.deps.networkBackoffMaxMs,
      maxNetworkWaitMs: host.deps.maxNetworkWaitMs,
      authReprobeDelaysMs: host.deps.authReprobeDelaysMs,
    });
    if (decision.action === "waiting_auth_recovery" || decision.action === "fail_fast") {
      if (decision.action === "waiting_auth_recovery") {
        markProviderAuthDirty(resolvedTarget.providerId, decision.summary, decision.category);
      }
      return {
        resolved: false,
        conflictType: "technical_unresolved",
        summary: decision.userMessage,
        modelInfo,
      };
    }
    if (decision.action === "wait_network") {
      throw new EffectLaterError(decision.delayMs, decision.reason);
    }
    if (decision.action === "failover_quota") {
      host.quotaCooldowns.markPoolExhausted({
        providerId: resolvedTarget.providerId,
        poolId: integPoolId,
        lastError: msg,
        resetHint: decision.resetHint,
        cooldownMs: decision.suggestedCooldownMs,
        source: "runtime_error",
      });
      if (!quotaRetryUsed && settings.modelFallbackPolicy.enabled) {
        if (integratorSessionId) {
          await host.driver.stopSession(integratorSessionId).catch(() => undefined);
          integratorSessionId = null;
        }
        host.mcpGateway.revokeToken(integratorToken);
        return host.runIntegratorSession(projectId, ctx, true);
      }
    }
    return {
      resolved: false,
      conflictType: "technical_unresolved",
      summary: decision.userMessage,
      modelInfo,
    };
  } finally {
    if (integratorSessionId) {
      await host.driver.stopSession(integratorSessionId).catch(() => undefined);
    }
    host.mcpGateway.revokeToken(integratorToken);
  }
}

export async function checkpointDirtyWorkspace(
  host: OrchestratorHost,
  projectId: string, message?: string) {
  if (host.state.serialSharedLeases.has(projectId)) {
    throw new ServiceError(
      "当前项目存在运行中的 serial_shared 工单，禁止在执行期间创建主工作区 Checkpoint 提交",
      409,
      "SERIAL_SHARED_ACTIVE",
    );
  }
  const projectRoot = host.resolveProjectRoot(projectId);
  if (!projectRoot) {
    throw new ServiceError(
      "项目尚未绑定本地仓库路径，无法创建 Checkpoint 提交",
      400,
      "PROJECT_ROOT_MISSING",
    );
  }
  const checkpoint = await host.worktrees.createCheckpointCommit(
    projectRoot,
    message,
  );
  host.deps.onBroadcastDispatchUpdated?.(projectId);
  return checkpoint;
}

export function emitSerialMergeDecisionCard(
  host: OrchestratorHost,
  
  projectId: string,
  ticket: SchedulingTicket,
  question: string,
): void {
  supersedePendingDecisionCards(host.deps.db, projectId, {
    ticketId: ticket.id,
    reason: "串行工单合入状态已更新",
  });
  const mergeDecisionMsgId = host.insertDispatchMessage(projectId, {
    role: "dispatcher",
    kind: "decision_card",
    contentMd: question,
    status: "pending_decision",
    payload: {
      ticketId: ticket.id,
      workerJobId: ticket.id,
      mergeQueueDecision: true,
      conflictingFiles: [],
      worktreePath: null,
      title: `合并审批：${ticket.title}`,
      question,
      options: [
        { id: "approve_merge", label: "★ 推荐默认：确认合入主干并生效" },
        { id: "discard_merge", label: "废弃该工单变更并停止" },
      ],
    },
  });
  if (ticket.originScope === "studio_global") {
    const projName =
      host.deps.projectService.getProjectById(projectId)?.name ?? projectId;
    mirrorProjectDecisionCardToGlobal(host.deps.db, {
      projectId,
      projectName: projName,
      projectMessageId: mergeDecisionMsgId,
      ticketId: ticket.id,
      title: `合并审批：${ticket.title}`,
      question,
      options: [
        { id: "approve_merge", label: "★ 推荐默认：确认合入主干并生效" },
        { id: "discard_merge", label: "废弃该工单变更并停止" },
      ],
      isMergeDecision: true,
      conflictingFiles: [],
      worktreePath: null,
    });
  }
}

export async function completeSerialSharedMerge(
  host: OrchestratorHost,
  
  projectId: string,
  ticket: SchedulingTicket,
): Promise<void> {
  const merged = host.engine.markSerialTicketMerged(ticket.id);
  host.clearWaitingHumanTimer(ticket.id);
  host.state.activityTracker.clear(ticket.id);
  host.state.recoveryTracker.clear(ticket.id);
  supersedePendingDecisionCards(host.deps.db, projectId, {
    ticketId: ticket.id,
    reason: "工单已确认合入完成",
  });
  await host.finalizeSerialMergedTicket(
    projectId,
    merged,
    merged.latestReport?.summary ?? "已完成串行合入确认",
  );
  await releaseReviewGraceSession(host, ticket.id);
  cleanupTicketRuntimeState(host, ticket.id, { reason: "complete", projectId });
  host.projectTicketState(ticket.id);
  host.effects.kick();
}

export async function evaluateAndEnqueueMergedHooks(
  host: OrchestratorHost,
  
  projectId: string,
  ticket: SchedulingTicket,
  mergedCommitSha: string | null,
): Promise<void> {
  if (host.state.hooksEvaluatedTicketIds.has(ticket.id)) {
    return;
  }
  if ((ticket.hookDepth ?? 0) >= MAX_HOOK_CHAIN_DEPTH) {
    return;
  }
  const projectRoot = host.resolveProjectRoot(projectId);
  if (!projectRoot) return;
  const changedCount = await countChangedFilesForTicketMergeAsync(
    projectRoot,
    ticket.baseGitRef,
    mergedCommitSha,
  );
  const matchedRules = host.harness.evaluateTicketMergedHooks(
    projectRoot,
    ticket,
    changedCount,
  );
  host.state.markHooksEvaluated(ticket.id);
  if (matchedRules.length === 0) return;

  const existingTickets = host.engine.listTickets(projectId);
  for (const rule of matchedRules) {
    if (rule.action.type !== "enqueue_ticket") continue;
    const alreadyCreated = existingTickets.some(
      (t) =>
        t.originMessageId === `hook:${rule.id}:${ticket.id}` ||
        (t.title === rule.action.title && t.dependsOn.includes(ticket.id)),
    );
    if (alreadyCreated) continue;

    const hookTicket = host.engine.createHookFollowupTicket(projectId, ticket, rule);
    const capId =
      host.getTicketCapsuleId(ticket.id) ??
      host.state.activeCapsuleByProject.get(projectId) ??
      host.ensureProgressCapsule(projectId, [hookTicket]);
    host.state.ticketCapsuleMap.set(hookTicket.id, capId);
    host.engine.setTicketCapsuleId(hookTicket.id, capId);
    recordExecutionEvent(host.deps.db, {
      projectId,
      capsuleMessageId: capId,
      jobId: hookTicket.id,
      kind: "worker_queued",
      fromNodeId: `worker:${ticket.id}`,
      toNodeId: `worker:${hookTicket.id}`,
      actorRole: hookTicket.roleLabel,
      agentId: hookTicket.providerId,
      modelId: hookTicket.modelId,
      effectiveModelLabel: hookTicket.modelId || "默认模型",
      modelTier: hookTicket.modelTier ?? "t2",
      title: `钩子自动派单：${hookTicket.title}`,
      detailMd: `由项目钩子 ${rule.name}（hookDepth=${hookTicket.hookDepth ?? 1}）确定性触发`,
      status: "queued",
    });
    host.projectTicketState(hookTicket.id);
  }
  host.effects.kick();
}

/**
 * Truncates Markdown text to at most `maxChars` without slicing through inline backtick spans,
 * fenced code blocks, or Markdown `[label](url)` links.
 */
export function truncateMarkdownSafe(text: string, maxChars: number): string {
  const safeMax = Math.max(0, Math.floor(maxChars));
  if (safeMax === 0) return "";
  if (text.length <= safeMax) return text;
  if (safeMax === 1) return "…";

  const cutoff = safeMax - 1;
  let i = 0;
  let lineStart = true;
  let openFence: { start: number; fenceLen: number; contentStart: number } | null = null;
  let openInline: { start: number; tickLen: number } | null = null;

  while (i < cutoff) {
    if (!openInline && lineStart) {
      let j = i;
      while (j < cutoff && (text[j] === " " || text[j] === "\t")) j += 1;
      if (text[j] === "`") {
        let k = j;
        while (k < text.length && text[k] === "`") k += 1;
        const runLen = k - j;
        if (runLen >= 3) {
          if (!openFence) {
            const nl = text.indexOf("\n", k);
            const contentStart = nl === -1 ? text.length : nl + 1;
            openFence = { start: i, fenceLen: runLen, contentStart };
            i = nl === -1 ? text.length : nl + 1;
            lineStart = true;
            continue;
          }
          if (runLen >= openFence.fenceLen) {
            openFence = null;
            const nl = text.indexOf("\n", k);
            i = nl === -1 ? text.length : nl + 1;
            lineStart = true;
            continue;
          }
        }
      }
    }

    const ch = text[i]!;
    if (!openFence && ch === "`") {
      let k = i;
      while (k < text.length && text[k] === "`") k += 1;
      const runLen = k - i;
      if (!openInline) {
        openInline = { start: i, tickLen: runLen };
      } else if (runLen === openInline.tickLen) {
        openInline = null;
      }
      i = k;
      lineStart = false;
      continue;
    }

    lineStart = ch === "\n";
    i += 1;
  }

  if (openFence) {
    const closeSuffix = `\n${"`".repeat(openFence.fenceLen)}`;
    const maxBody = safeMax - closeSuffix.length;
    if (maxBody <= openFence.contentStart + 2) {
      const before = text.slice(0, openFence.start).trimEnd();
      return before ? `${before.slice(0, safeMax - 1)}…` : "…";
    }
    const body = text.slice(0, maxBody).replace(/[`\s]+$/, "");
    if (body.length <= openFence.contentStart) {
      const before = text.slice(0, openFence.start).trimEnd();
      return before ? `${before.slice(0, safeMax - 1)}…` : "…";
    }
    return `${body}${closeSuffix}`;
  }

  if (openInline) {
    const insideLen = Math.max(0, cutoff - (openInline.start + openInline.tickLen));
    const closeTicks = "`".repeat(openInline.tickLen);
    if (insideLen <= 8) {
      const before = text.slice(0, openInline.start).trimEnd();
      return before ? `${before.slice(0, safeMax - 1)}…` : "…";
    }
    const keepEnd = safeMax - openInline.tickLen - 1;
    if (keepEnd <= openInline.start + openInline.tickLen) {
      const before = text.slice(0, openInline.start).trimEnd();
      return before ? `${before.slice(0, safeMax - 1)}…` : "…";
    }
    const trimmed = text.slice(0, keepEnd).replace(/`+$/, "");
    return `${trimmed}${closeTicks}…`;
  }

  // Avoid cutting inside an incomplete Markdown link `[label](url...)`
  let cutEnd = cutoff;
  const linkRe = /\[[^\]\n]*\]\([^)\n]*\)/g;
  let match: RegExpExecArray | null;
  while ((match = linkRe.exec(text)) !== null) {
    if (match.index < cutEnd && match.index + match[0].length > cutEnd) {
      cutEnd = match.index;
      break;
    }
    if (match.index >= cutEnd) break;
  }

  return `${text.slice(0, cutEnd).trimEnd()}…`;
}

export async function finalizeSerialMergedTicket(
  host: OrchestratorHost,
  
  projectId: string,
  ticket: SchedulingTicket,
  summary: string,
): Promise<void> {
  const safeSummary = truncateMarkdownSafe(summary, 500);
  host.recordTicketCompletionAndMaybeSynthesizeOutcome(projectId, ticket, {
    title: `串行工单完成：${ticket.title}`,
    detailMd: safeSummary || "已完成串行直出变更",
    outcomeCardMd: `串行工单「${ticket.title}」已执行完成：${safeSummary}`,
    payloadExtra: { workspaceMode: ticket.workspaceMode },
  });
  host.telemetryTracker.transitionPhase(ticket.id, "completed", {
    projectId,
    workItemId: ticket.itemId,
    missionId: ticket.missionId,
  });
  await host.evaluateAndEnqueueMergedHooks(projectId, ticket, null);
}
