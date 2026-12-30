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


export function sendUserMessage(
  host: OrchestratorHost,
  
  projectId: string,
  text: string,
  attachmentIds: string[] = [],
  options?: {
    mode?: ChatInteractionMode;
    forceCoordinator?: boolean;
    extraPayload?: Record<string, unknown>;
    quotes?: ChatQuote[];
    author?: OrgMessageAuthor;
  },
): {
  userMessage: {
    id: string;
    projectId: string;
    role: "user";
    kind: "text";
    contentMd: string;
    payload: Record<string, unknown>;
    status: "sent";
    decisionChoice: null;
    createdAt: number;
    resolvedAt: null;
  };
  thread: Record<string, unknown>;
  receipt: DispatchMessageReceipt;
} {
  const cleanText = text.trim();
  const quotes = extractChatQuotesFromPayload({ quotes: options?.quotes });
  const project = host.deps.projectService.requireProjectById(projectId);
  const resolvedAttachments = host.attachments.resolveAttachmentsForSend(
    projectId,
    attachmentIds,
  );
  if (
    !hasSendableChatQuoteContent(cleanText, quotes) &&
    resolvedAttachments.length === 0
  ) {
    throw new ServiceError(
      "请输入消息内容或至少附带一张图片",
      400,
      "VALIDATION_ERROR",
    );
  }
  host.ensureThreadRow(projectId);
  const settings = host.readSettingsSnapshot();
  const activeExplorePlan = host.harness.getActivePlanForProject(projectId);
  const laneText = deriveEffectiveTextWithQuotes(cleanText, quotes);
  const rawClassification = classifyIntentLane({
    text: laneText,
    mode: options?.mode,
    trustLevel: settings.trustLevel,
    hasImages: resolvedAttachments.length > 0,
    engineType: project.engineType,
    hasActiveExplorePlan: Boolean(activeExplorePlan),
  });
  const classification = options?.forceCoordinator
    ? {
        ...rawClassification,
        shouldEnterExplore: false,
        requiresVisualAnchorFirst: false,
        lane: rawClassification.shouldEnterExplore
          ? ("L2_optimistic" as IntentLane)
          : rawClassification.lane,
        reason: "由报告批注一键转任务直达项目总控",
      }
    : rawClassification;
  const standingRuleProposal = laneText
    ? detectStandingWorkflowRuleIntent(laneText)
    : null;

  const now = Date.now();
  const userMsgId = newId("msg");
  host.state.triggerIntentCache.set(userMsgId, {
    lane: classification.lane,
    classification,
    text: laneText,
    standingRuleProposal,
  });
  if (host.state.triggerIntentCache.size > 500) {
    const oldestKey = host.state.triggerIntentCache.keys().next().value;
    if (oldestKey) host.state.triggerIntentCache.delete(oldestKey);
  }

  const boundAttachments = resolvedAttachments.map((att) => ({
    ...att,
    messageId: userMsgId,
  }));
  const payloadObj: Record<string, unknown> = {
    ...(boundAttachments.length > 0 ? { attachments: boundAttachments } : {}),
    ...(quotes.length > 0 ? { quotes } : {}),
    intentLane: classification.lane,
    ...(options?.mode ? { interactionMode: options.mode } : {}),
    ...(standingRuleProposal ? { standingRuleProposal } : {}),
    ...(options?.extraPayload ?? {}),
  };
  const payloadJson = JSON.stringify(payloadObj);

  const authorUserId = options?.author?.userId ?? null;
  const authorMemberId = options?.author?.memberId ?? null;
  host.deps.db.transaction(() => {
    host.deps.db
      .prepare(
        `INSERT INTO dispatch_messages (
           id, project_id, role, kind, content_md, payload_json, status,
           author_user_id, author_member_id, created_at
         )
         VALUES (?, ?, 'user', 'text', ?, ?, 'sent', ?, ?, ?)`,
      )
      .run(
        userMsgId,
        projectId,
        cleanText,
        payloadJson,
        authorUserId,
        authorMemberId,
        now,
      );
    if (boundAttachments.length > 0) {
      host.attachments.bindAttachmentsToMessage(
        projectId,
        userMsgId,
        boundAttachments.map((a) => a.id),
      );
    }
  })();

  const attachmentSummary = formatDispatchAttachmentSummary(boundAttachments);
  const effectiveSummaryText =
    laneText || attachmentSummary || "发送了图片附件";

  const isReportReviewConversion = Boolean(
    options?.extraPayload &&
      "reportReviewConversion" in options.extraPayload &&
      options.extraPayload.reportReviewConversion,
  );
  recordExecutionEvent(host.deps.db, {
    projectId,
    kind: "user_request",
    fromNodeId: "user",
    toNodeId: "coordinator",
    actorRole: "创作者",
    agentId: "human",
    effectiveModelLabel: "人类指令",
    title: isReportReviewConversion ? "报告批注转任务" : "发起研发目标",
    detailMd: effectiveSummaryText.slice(0, 400),
    status: "done",
    createdAt: now,
  });

  const fast =
    options?.forceCoordinator || quotes.length > 0
      ? ({ handled: false } as const)
      : host.engine.tryDeterministicFastRoute(
          projectId,
          cleanText || attachmentSummary,
          userMsgId,
        );

  const routeTarget: DispatchMessageReceipt["routeTarget"] = fast.handled
    ? "fast_command"
    : classification.shouldEnterExplore
      ? "explore"
      : "coordinator";

  if (fast.handled) {
    if (fast.ticketIds) {
      for (const tid of fast.ticketIds) {
        host.syncTicketProjection(tid);
      }
    }
    if (fast.summary) {
      host.insertDispatchMessage(projectId, {
        role: "dispatcher",
        kind: "text",
        contentMd: fast.summary,
        status: "sent",
        payload: { fastPath: true, action: fast.action },
      });
    }
    host.syncProjectThreadState(projectId);
    host.deps.onBroadcastDispatchUpdated?.(projectId);
  } else if (classification.shouldEnterExplore) {
    const nextGoal = effectiveSummaryText.replace(/\s+/g, " ").trim().slice(0, 180);
    const editableActivePlan =
      activeExplorePlan && !isExplorePlanConverted(activeExplorePlan)
        ? activeExplorePlan
        : null;
    const draftPlan = editableActivePlan
      ? host.harness.createOrUpdatePlan({
          id: editableActivePlan.id,
          projectId,
          lane: classification.lane,
          title: editableActivePlan.title,
          revising: true,
        })
      : host.harness.createOrUpdatePlan({
          projectId,
          lane: classification.lane,
          status: "exploring",
          title: nextGoal.slice(0, 60) || "创意报告草案",
          summary: nextGoal,
          proposalMd: "",
          revising: true,
        });
    host.state.activeExplorePlanIdsByProject.set(projectId, draftPlan.id);
    host.upsertCreativeReportAnchorMessage(projectId, draftPlan, { revising: true });

    host.deps.db.transaction(() => {
      host.deps.db
        .prepare(
          `UPDATE project_dispatch_threads
           SET status = 'planning',
               active_goal = CASE WHEN ? <> '' THEN ? ELSE active_goal END,
               latest_digest = ?,
               last_error = NULL,
               updated_at = ?
           WHERE project_id = ?`,
        )
        .run(nextGoal, nextGoal, "正在创意报告中梳理构想…", now, projectId);

      host.effects.enqueue("explore_turn", `${projectId}:explore:${userMsgId}`, {
        projectId,
        triggerId: userMsgId,
        text: cleanText,
        lane: classification.lane,
        planId: draftPlan.id,
        ...(quotes.length > 0 ? { quotes } : {}),
        ...(boundAttachments.length > 0
          ? { attachmentIds: boundAttachments.map((a) => a.id) }
          : {}),
      });
    })();

    host.deps.onBroadcastDispatchUpdated?.(projectId);
  } else {
    const nextGoal = effectiveSummaryText.replace(/\s+/g, " ").trim().slice(0, 180);
    host.deps.db.transaction(() => {
      host.deps.db
        .prepare(
          `UPDATE project_dispatch_threads
           SET status = 'planning',
               active_goal = CASE WHEN ? <> '' THEN ? ELSE active_goal END,
               latest_digest = ?,
               last_error = NULL,
               updated_at = ?
           WHERE project_id = ?`,
        )
        .run(nextGoal, nextGoal, "已接收需求，正在进入总控调度", now, projectId);

      host.effects.enqueue("route_turn", `${projectId}:turn:${userMsgId}`, {
        projectId,
        triggerId: userMsgId,
        text: cleanText,
        ...(authorUserId ? { authorUserId } : {}),
        ...(authorMemberId ? { onBehalfOfMemberId: authorMemberId } : {}),
        ...(quotes.length > 0 ? { quotes } : {}),
        ...(boundAttachments.length > 0
          ? { attachmentIds: boundAttachments.map((a) => a.id) }
          : {}),
        isHandback: false,
      });
    })();

    host.deps.onBroadcastDispatchUpdated?.(projectId);
  }

  const thread = host.deps.db
    .prepare("SELECT * FROM project_dispatch_threads WHERE project_id = ?")
    .get(projectId) as Record<string, unknown>;

  return {
    userMessage: {
      id: userMsgId,
      projectId,
      role: "user",
      kind: "text",
      contentMd: cleanText,
      payload: payloadObj,
      status: "sent",
      decisionChoice: null,
      createdAt: now,
      resolvedAt: null,
    },
    thread,
    receipt: {
      messageId: userMsgId,
      routeTarget,
      lane: classification.lane,
      reason: classification.reason,
    },
  };
}

export async function resolveDecision(
  host: OrchestratorHost,
  
  projectId: string,
  messageId: string,
  choiceOrInput: string | ResolveDispatchDecisionInput,
  customNote?: string,
  actor?: OrgDecisionActor,
): Promise<void> {
  const row = host.deps.db
    .prepare(
      "SELECT id, kind, status, payload_json FROM dispatch_messages WHERE id = ? AND project_id = ?",
    )
    .get(messageId, projectId) as
    | { id: string; kind: string; status: string; payload_json: string }
    | undefined;
  if (!row) {
    throw new Error(`Decision message '${messageId}' not found`);
  }
  if (row.kind !== "decision_card") {
    throw new ServiceError(
      `Message '${messageId}' is not a decision card`,
      400,
      "INVALID_DECISION_CARD",
    );
  }

  const normalized = normalizeDispatchDecisionReply(
    choiceOrInput,
    customNote,
  );
  if (!normalized.summary) {
    throw new Error("Decision reply must contain choice or freeText");
  }

  // Idempotent guard: already-resolved or superseded cards return cleanly without re-triggering side effects
  if (row.status === "resolved" || row.status === "superseded") {
    host.syncProjectThreadState(projectId);
    host.deps.onBroadcastDispatchUpdated?.(projectId);
    return;
  }

  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(row.payload_json) as Record<string, unknown>;
  } catch {}

  const ticketId = extractDecisionTicketId(payload);
  const isMergeDecision = isMergeQueueDecisionPayload(payload);
  const isDependencyDecision = isDependencyDecisionPayload(payload);

  if (ticketId) {
    const ticket = host.engine.getTicket(ticketId);
    const isTicketStillWaiting =
      ticket &&
      ticket.archivedAt === null &&
      (isMergeDecision
        ? ticket.status === "merge_blocked"
        : isDependencyDecision
          ? ticket.status === "waiting_deps" && Boolean(ticket.dependencyBlocked)
          : ticket.status === "waiting_human");
    if (!isTicketStillWaiting) {
      supersedePendingDecisionCards(host.deps.db, projectId, {
        ticketId,
        reason: "关联工单已结束，无需重复处理",
      });
      host.syncProjectThreadState(projectId);
      host.deps.onBroadcastDispatchUpdated?.(projectId);
      return;
    }
  }

  const now = Date.now();
  const chosenLabel = normalized.summary;
  const nextPayload: Record<string, unknown> = {
    ...payload,
    resolution: {
      choice: normalized.choice ?? null,
      freeText: normalized.freeText ?? null,
    },
  };

  // Snapshot pre-existing duplicate pending cards BEFORE running downstream ops,
  // so a brand-new follow-up card emitted by a still-conflicted merge is never superseded.
  const priorPendingCardIds = ticketId
    ? (
        host.deps.db
          .prepare(
            `SELECT id, payload_json FROM dispatch_messages
             WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision' AND id != ?`,
          )
          .all(projectId, messageId) as Array<{ id: string; payload_json: string }>
      )
        .filter((r) => extractDecisionTicketId(parseJsonObjectSafe(r.payload_json)) === ticketId)
        .map((r) => r.id)
    : [];

  const markDecisionCardResolved = () => {
    host.deps.db
      .prepare(
        `UPDATE dispatch_messages
         SET status = 'resolved', decision_choice = ?, payload_json = ?,
             resolved_by_user_id = ?, resolved_by_member_id = ?, resolved_at = ?
         WHERE id = ?`,
      )
      .run(
        chosenLabel,
        JSON.stringify(nextPayload),
        actor?.userId ?? null,
        actor?.memberId ?? null,
        now,
        messageId,
      );
    if (priorPendingCardIds.length > 0) {
      const supersedeStmt = host.deps.db.prepare(
        `UPDATE dispatch_messages
         SET status = 'superseded', resolved_at = COALESCE(resolved_at, ?)
         WHERE id = ? AND status = 'pending_decision'`,
      );
      for (const dupId of priorPendingCardIds) {
        supersedeStmt.run(now, dupId);
      }
    }
  };

  const emitDecisionResolvedHook = () => {
    host.state.orgHooks?.onDecisionResolved?.({
      projectId,
      messageId,
      choice: normalized.choice ?? null,
      freeText: normalized.freeText ?? null,
      summary: chosenLabel,
      actorUserId: actor?.userId ?? null,
      actorMemberId: actor?.memberId ?? null,
    });
  };

  if (ticketId && isMergeDecision) {
    const rawChoice = (normalized.choice ?? "").trim();
    const rawOptions = Array.isArray(payload.options)
      ? (payload.options as Array<{ id?: unknown; label?: unknown }>)
      : [];
    const matchedOpt = rawChoice
      ? rawOptions.find(
          (o) =>
            (typeof o?.id === "string" && o.id.trim() === rawChoice) ||
            (typeof o?.label === "string" && o.label.trim() === rawChoice),
        )
      : undefined;
    const resolvedActionId =
      typeof matchedOpt?.id === "string" && matchedOpt.id.trim()
        ? matchedOpt.id.trim()
        : rawChoice;

    // Explicit Discard button ALWAYS discards even if the user also typed an explanatory note.
    const isExternalMerged =
      resolvedActionId === "reconcile_external_merge" ||
      (rawChoice.length > 0 && /已在外部合入|外部合入主干|标记为已.*合入/i.test(rawChoice));
    const isDiscard =
      !isExternalMerged &&
      (resolvedActionId === "discard_merge" ||
        (rawChoice.length > 0 && /discard|废弃|取消/i.test(rawChoice)));
    const isGuidanceResume =
      !isDiscard &&
      !isExternalMerged &&
      (resolvedActionId === "resolve_with_guidance" ||
        resolvedActionId === "escalate_retry_merge" ||
        (rawChoice.length > 0 && /指引|唤醒|继续解决/i.test(rawChoice)) ||
        Boolean(normalized.freeText));

    if (isExternalMerged) {
      await host.reconcileExternalMergedTicket(projectId, ticketId, {
        forceManualConfirm: true,
      });
      host.deps.db.transaction(() => {
        markDecisionCardResolved();
        reconcileGlobalDecisionCards(host.deps.db);
      })();
    } else if (isDiscard) {
      await host.discardTicketMerge(projectId, ticketId);
      host.deps.db.transaction(() => {
        markDecisionCardResolved();
        reconcileGlobalDecisionCards(host.deps.db);
      })();
    } else if (isGuidanceResume) {
      const guidanceText =
        normalized.freeText ||
        "请按保留双方功能的原则自动解决当前合并冲突，校验通过后提交并重新申请合入主干。";
      const triggerId = `steer-${crypto.randomUUID().slice(0, 8)}`;
      host.deps.db.transaction(() => {
        host.engine.reopenTicketWithHumanInput(ticketId, triggerId, guidanceText, {
          forceEscalateModel: true,
          priorityHuman: true,
        });
        markDecisionCardResolved();
        reconcileGlobalDecisionCards(host.deps.db);
      })();
      host.workerStreams.recordUserMessage({
        projectId,
        ticketId,
        assignmentId: host.engine.getTicket(ticketId)?.activeAssignmentId ?? null,
        subject: "human_reply",
        body: guidanceText,
        triggerId,
        deliveryStatus: "queued",
      });
      cleanupTicketRuntimeState(host, ticketId, {
        reason: "reopen",
        projectId,
        clearStreamSeqCounter: false,
      });
      const reopenedTicket = host.engine.getTicket(ticketId);
      host.telemetryTracker.transitionPhase(ticketId, "waiting_schedule", {
        projectId,
        workItemId: reopenedTicket?.itemId ?? null,
        missionId: reopenedTicket?.missionId ?? null,
        allowReopen: true,
        errorCategory: null,
        errorSummary: null,
        waitingReason: null,
        nextRetryAt: null,
      });
      host.effects.kick();
      host.projectTicketState(ticketId);
    } else {
      await host.approveTicketMerge(projectId, ticketId, {
        forceEscalated: true,
        resolvingDecisionMessageId: messageId,
      });
      host.deps.db.transaction(() => {
        markDecisionCardResolved();
        reconcileGlobalDecisionCards(host.deps.db);
      })();
    }
    emitDecisionResolvedHook();
    host.syncProjectThreadState(projectId);
    host.deps.onBroadcastDispatchUpdated?.(projectId);
    host.syncGlobalThreadState();
    host.deps.onBroadcastStudioDispatchUpdated?.([projectId]);
    return;
  }

  if (ticketId && isDependencyDecision) {
    const rawChoice = (normalized.choice ?? "").trim();
    const rawAbnormal = Array.isArray(payload.abnormalUpstreams)
      ? (payload.abnormalUpstreams as Array<{ ticketId?: string }>)
          .map((u) => (typeof u?.ticketId === "string" ? u.ticketId : ""))
          .filter(Boolean)
      : [];
    const isSkip =
      rawChoice === "skip_and_proceed" || /skip|跳过|放行|立即/i.test(chosenLabel);
    const isCancel =
      rawChoice === "cancel_ticket" || /cancel|取消|终止/i.test(chosenLabel);

    if (isCancel) {
      await host.stopTicket(projectId, ticketId);
      host.deps.db.transaction(() => {
        recordExecutionEvent(host.deps.db, {
          projectId,
          capsuleMessageId: host.getTicketCapsuleId(ticketId),
          jobId: ticketId,
          kind: "decision_resolved",
          fromNodeId: "user",
          toNodeId: `worker:${ticketId}`,
          actorRole: "创作者",
          agentId: "human",
          effectiveModelLabel: "依赖决策",
          title: "一并取消下游工单",
          detailMd: chosenLabel,
          status: "done",
          createdAt: now,
        });
        markDecisionCardResolved();
        reconcileGlobalDecisionCards(host.deps.db);
      })();
    } else {
      host.deps.db.transaction(() => {
        recordExecutionEvent(host.deps.db, {
          projectId,
          capsuleMessageId: host.getTicketCapsuleId(ticketId),
          jobId: ticketId,
          kind: "decision_resolved",
          fromNodeId: "user",
          toNodeId: `worker:${ticketId}`,
          actorRole: "创作者",
          agentId: "human",
          effectiveModelLabel: "依赖决策",
          title: isSkip ? "跳过异常前置并放行" : "继续等待前置修复",
          detailMd: chosenLabel,
          status: "done",
          createdAt: now,
        });
        if (isSkip) {
          host.engine.skipBlockedDependencies(ticketId, rawAbnormal);
        } else {
          host.engine.markDependencyWaitingForFix(ticketId);
        }
        markDecisionCardResolved();
        reconcileGlobalDecisionCards(host.deps.db);
      })();
      if (isSkip) {
        host.effects.kick();
      }
    }

    emitDecisionResolvedHook();
    host.projectTicketState(ticketId);
    host.syncGlobalThreadState();
    host.deps.onBroadcastStudioDispatchUpdated?.([projectId]);
    return;
  }

  if (ticketId) {
    host.clearWaitingHumanTimer(ticketId);
    host.deps.db.transaction(() => {
      recordExecutionEvent(host.deps.db, {
        projectId,
        capsuleMessageId: host.getTicketCapsuleId(ticketId),
        jobId: ticketId,
        kind: "decision_resolved",
        fromNodeId: "user",
        toNodeId: `worker:${ticketId}`,
        actorRole: "创作者",
        agentId: "human",
        effectiveModelLabel: "人类决策",
        title: "创作者拍板确认",
        detailMd: chosenLabel,
        status: "done",
        createdAt: now,
      });
      host.engine.deliverHumanReply(ticketId, messageId, chosenLabel);
      markDecisionCardResolved();
      reconcileGlobalDecisionCards(host.deps.db);
    })();
    emitDecisionResolvedHook();
    host.syncTicketProjection(ticketId);
    host.syncProjectThreadState(projectId);
    host.deps.onBroadcastDispatchUpdated?.(projectId);
    const t = host.engine.getTicket(ticketId);
    if (t?.originScope === "studio_global") {
      host.syncGlobalThreadState();
      host.deps.onBroadcastStudioDispatchUpdated?.([projectId]);
    }
    return;
  }

  host.deps.db.transaction(() => {
    if (payload.exploreTurn === true) {
      const rawPlanId =
        typeof payload.explorePlanId === "string" && payload.explorePlanId.trim()
          ? payload.explorePlanId.trim()
          : null;
      const editablePlanId = host.resolveEditableExplorePlanId(projectId, rawPlanId);
      host.effects.enqueue("explore_turn", `${projectId}:explore_decision:${messageId}`, {
        projectId,
        triggerId: messageId,
        text: `【制作人针对探索澄清卡的答复】：${chosenLabel}`,
        lane: "L3_tech_explore",
        ...(editablePlanId ? { planId: editablePlanId } : {}),
      });
    } else {
      host.effects.enqueue("route_turn", `${projectId}:decision:${messageId}`, {
        projectId,
        triggerId: messageId,
        text: `【制作人针对决策确认的回复】：${chosenLabel}`,
        isHandback: false,
      });
    }
    markDecisionCardResolved();
  })();
  emitDecisionResolvedHook();
  host.syncProjectThreadState(projectId);
  host.deps.onBroadcastDispatchUpdated?.(projectId);
}

export function sendGlobalUserMessage(
  host: OrchestratorHost,
  params: {
  text: string;
  targetProjectIds?: string[];
  attachmentIds?: string[];
  quotes?: ChatQuote[];
  authorUserId?: string | null;
  canManageProjects?: boolean;
  allowedProjectIds: Set<string> | null;
}): {
  userMessage: {
    id: string;
    role: "user";
    kind: "text";
    contentMd: string;
    payload: Record<string, unknown>;
    targetProjectIds: string[];
    linkedProjectId: string | null;
    linkedProjectMessageId: string | null;
    status: "sent";
    decisionChoice: null;
    createdAt: number;
    resolvedAt: null;
  };
  thread: Record<string, unknown>;
} {
  const cleanText = params.text.trim();
  const quotes = extractChatQuotesFromPayload({ quotes: params.quotes });
  const targetProjectIds = Array.from(
    new Set((params.targetProjectIds ?? []).map((id) => id.trim()).filter(Boolean)),
  );
  const resolvedAttachments = host.attachments.resolveGlobalAttachmentsForSend(
    params.attachmentIds ?? [],
  );
  if (
    !hasSendableChatQuoteContent(cleanText, quotes) &&
    resolvedAttachments.length === 0
  ) {
    throw new ServiceError(
      "请输入消息内容或至少附带一张图片",
      400,
      "VALIDATION_ERROR",
    );
  }

  ensureGlobalThreadRow(host.deps.db);
  const now = Date.now();
  const userMsgId = newId("gmsg");
  const boundAttachments = resolvedAttachments.map((att) => ({
    ...att,
    messageId: userMsgId,
  }));
  const payloadObj: Record<string, unknown> = {
    ...(boundAttachments.length > 0 ? { attachments: boundAttachments } : {}),
    ...(quotes.length > 0 ? { quotes } : {}),
  };

  host.deps.db.transaction(() => {
    host.deps.db
      .prepare(
        `INSERT INTO studio_dispatch_messages (
           id, role, kind, content_md, payload_json, target_project_ids_json,
           author_user_id, status, created_at
         ) VALUES (?, 'user', 'text', ?, ?, ?, ?, 'sent', ?)`,
      )
      .run(
        userMsgId,
        cleanText,
        JSON.stringify(payloadObj),
        JSON.stringify(targetProjectIds),
        params.authorUserId ?? null,
        now,
      );
    if (boundAttachments.length > 0) {
      host.attachments.bindGlobalAttachmentsToMessage(
        userMsgId,
        boundAttachments.map((a) => a.id),
      );
    }
  })();

  const attachmentSummary = formatDispatchAttachmentSummary(boundAttachments);
  const effectiveSummaryText =
    deriveEffectiveTextWithQuotes(cleanText, quotes) ||
    attachmentSummary ||
    "发送了图片附件";
  const projectNameById = host.buildProjectNameMap();

  const fast =
    quotes.length > 0
      ? ({ handled: false } as const)
      : host.engine.tryDeterministicGlobalFastRoute(
          cleanText || attachmentSummary,
          userMsgId,
          params.allowedProjectIds,
          projectNameById,
        );

  if (fast.handled) {
    const affected = new Set<string>();
    if (fast.ticketIds) {
      for (const tid of fast.ticketIds) {
        const t = host.engine.getTicket(tid);
        if (t) affected.add(t.projectId);
        host.syncTicketProjection(tid);
      }
    }
    if (fast.summary) {
      insertGlobalDispatchMessage(host.deps.db, {
        role: "dispatcher",
        kind: "text",
        contentMd: fast.summary,
        status: "sent",
        targetProjectIds: Array.from(affected),
        payload: { fastPath: true, action: fast.action },
      });
    }
    host.syncGlobalThreadState();
    host.deps.onBroadcastStudioDispatchUpdated?.(Array.from(affected));
  } else {
    const nextGoal = effectiveSummaryText
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 180);
    host.deps.db.transaction(() => {
      host.deps.db
        .prepare(
          `UPDATE studio_dispatch_threads
           SET status = 'planning',
               active_goal = CASE WHEN ? <> '' THEN ? ELSE active_goal END,
               latest_digest = ?,
               last_error = NULL,
               updated_at = ?
           WHERE id = 'global'`,
        )
        .run(nextGoal, nextGoal, "已接收跨项目调度指令，正在分配处理", now);

      host.effects.enqueue("route_global_turn", `global:turn:${userMsgId}`, {
        triggerId: userMsgId,
        text: cleanText,
        targetProjectIds,
        ...(quotes.length > 0 ? { quotes } : {}),
        ...(boundAttachments.length > 0
          ? { attachmentIds: boundAttachments.map((a) => a.id) }
          : {}),
        allowedProjectIds: params.allowedProjectIds
          ? Array.from(params.allowedProjectIds)
          : null,
        authorUserId: params.authorUserId ?? null,
        ...(params.canManageProjects !== undefined
          ? { canManageProjects: params.canManageProjects }
          : {}),
      });
    })();

    host.effects.kick();
    host.deps.onBroadcastStudioDispatchUpdated?.(targetProjectIds);
  }

  const thread = host.deps.db
    .prepare("SELECT * FROM studio_dispatch_threads WHERE id = 'global'")
    .get() as Record<string, unknown>;

  return {
    userMessage: {
      id: userMsgId,
      role: "user",
      kind: "text",
      contentMd: cleanText,
      payload: payloadObj,
      targetProjectIds,
      linkedProjectId: null,
      linkedProjectMessageId: null,
      status: "sent",
      decisionChoice: null,
      createdAt: now,
      resolvedAt: null,
    },
    thread,
  };
}

export async function resolveGlobalDecision(
  host: OrchestratorHost,
  
  messageId: string,
  choiceOrInput: string | ResolveDispatchDecisionInput,
  customNote?: string,
  allowedProjectIds: Set<string> | null = null,
  context?: {
    authorUserId?: string | null;
    canManageProjects?: boolean;
  },
): Promise<void> {
  const row = host.deps.db
    .prepare(
      `SELECT id, kind, status, payload_json, linked_project_id, linked_project_message_id
       FROM studio_dispatch_messages WHERE id = ?`,
    )
    .get(messageId) as
    | {
        id: string;
        kind: string;
        status: string;
        payload_json: string;
        linked_project_id: string | null;
        linked_project_message_id: string | null;
      }
    | undefined;
  if (!row) {
    throw new ServiceError(
      `Global decision message '${messageId}' not found`,
      404,
      "DECISION_NOT_FOUND",
    );
  }
  if (row.kind !== "decision_card") {
    throw new ServiceError(
      `Message '${messageId}' is not a decision card`,
      400,
      "INVALID_DECISION_CARD",
    );
  }

  if (
    row.linked_project_id &&
    allowedProjectIds !== null &&
    !allowedProjectIds.has(row.linked_project_id)
  ) {
    throw new ServiceError(
      `Access denied for project '${row.linked_project_id}'`,
      403,
      "FORBIDDEN",
    );
  }

  const normalized = normalizeDispatchDecisionReply(choiceOrInput, customNote);
  if (!normalized.summary) {
    throw new Error("Decision reply must contain choice or freeText");
  }

  if (row.status === "resolved" || row.status === "superseded") {
    host.syncGlobalThreadState();
    host.deps.onBroadcastStudioDispatchUpdated?.([]);
    return;
  }

  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(row.payload_json) as Record<string, unknown>;
  } catch {}

  const chosenLabel = normalized.summary;
  const isCreateProjectConfirm =
    payload.decisionKind === "create_project_confirm" &&
    Boolean(payload.projectDraft && typeof payload.projectDraft === "object");
  const confirmsCreation =
    isCreateProjectConfirm &&
    (normalized.choice === "confirm_create" ||
      /确认创建/.test(chosenLabel) ||
      (/(?:确认|同意|好的|可以|行|开始创建|立即创建|创建吧|建吧)/.test(chosenLabel) &&
        !/(?:取消|不要|暂不|先不|修改|调整)/.test(chosenLabel))) &&
    !/取消/.test(chosenLabel);

  if (confirmsCreation && context?.canManageProjects === false) {
    throw new ServiceError(
      "缺少项目创建权限（project_manage）",
      403,
      "FORBIDDEN",
    );
  }

  const now = Date.now();
  const nextPayload: Record<string, unknown> = {
    ...payload,
    resolution: {
      choice: normalized.choice ?? null,
      freeText: normalized.freeText ?? null,
    },
  };
  const markGlobalResolved = () => {
    host.deps.db
      .prepare(
        `UPDATE studio_dispatch_messages
         SET status = 'resolved', decision_choice = ?, payload_json = ?, resolved_at = ?
         WHERE id = ?`,
      )
      .run(chosenLabel, JSON.stringify(nextPayload), now, messageId);
  };

  if (row.linked_project_id && row.linked_project_message_id) {
    await host.resolveDecision(
      row.linked_project_id,
      row.linked_project_message_id,
      choiceOrInput,
      customNote,
    );
    markGlobalResolved();
    host.syncGlobalThreadState();
    host.deps.onBroadcastStudioDispatchUpdated?.([row.linked_project_id]);
    return;
  }

  if (isCreateProjectConfirm) {
    if (confirmsCreation) {
      const draft = payload.projectDraft as GlobalCoordCreateProjectArgs;
      const created = await host.createProjectForGlobalCoordinator(
        {
          name: String(draft.name ?? "新游戏"),
          idea: String(draft.idea ?? "新游戏项目"),
          engineType: draft.engineType ?? "web",
          genre: draft.genre,
          artStyle: draft.artStyle,
          localPath: draft.localPath,
          autoStart: draft.autoStart === true,
        },
        context?.authorUserId ?? null,
      );
      markGlobalResolved();
      insertGlobalDispatchMessage(host.deps.db, {
        role: "dispatcher",
        kind: "text",
        contentMd: `已创建游戏项目「${created.name}」（引擎：${created.engineType}，slug：${created.slug}）。`,
        status: "sent",
        targetProjectIds: [created.projectId],
        payload: {
          createdProject: {
            id: created.projectId,
            name: created.name,
            slug: created.slug,
            engineType: created.engineType,
            workspacePath: created.workspacePath,
          },
        },
      });
      host.syncProjectThreadState(created.projectId);
      host.deps.onBroadcastDispatchUpdated?.(created.projectId);
      if (normalized.freeText?.trim()) {
        host.effects.enqueue("route_global_turn", `global:decision:${messageId}`, {
          triggerId: messageId,
          text: `【制作人确认创建项目「${created.name}」并补充要求】：${normalized.freeText.trim()}`,
          targetProjectIds: [created.projectId],
          allowedProjectIds: allowedProjectIds
            ? Array.from(new Set([...allowedProjectIds, created.projectId]))
            : null,
          authorUserId: context?.authorUserId ?? null,
          ...(context?.canManageProjects !== undefined
            ? { canManageProjects: context.canManageProjects }
            : {}),
        });
        host.effects.kick();
      }
      host.syncGlobalThreadState();
      host.deps.onBroadcastStudioDispatchUpdated?.([created.projectId]);
      return;
    }

    if (!normalized.freeText?.trim()) {
      markGlobalResolved();
      insertGlobalDispatchMessage(host.deps.db, {
        role: "dispatcher",
        kind: "text",
        contentMd: "已取消本次项目创建。",
        status: "sent",
        payload: {},
      });
      host.syncGlobalThreadState();
      host.deps.onBroadcastStudioDispatchUpdated?.([]);
      return;
    }
  }

  host.deps.db.transaction(() => {
    markGlobalResolved();
    host.effects.enqueue("route_global_turn", `global:decision:${messageId}`, {
      triggerId: messageId,
      text: `【制作人针对确认卡的回复】：${chosenLabel}`,
      targetProjectIds: [],
      allowedProjectIds: allowedProjectIds
        ? Array.from(allowedProjectIds)
        : null,
      authorUserId: context?.authorUserId ?? null,
      ...(context?.canManageProjects !== undefined
        ? { canManageProjects: context.canManageProjects }
        : {}),
    });
  })();
  host.effects.kick();
  host.syncGlobalThreadState();
  host.deps.onBroadcastStudioDispatchUpdated?.([]);
}

export function readGlobalProducerUtterancesForTrigger(
  host: OrchestratorHost,
  
  triggerId: string,
): ProducerUtterance[] {
  try {
    const row = host.deps.db
      .prepare(
        `SELECT id, role, kind, content_md, payload_json, decision_choice, created_at
         FROM studio_dispatch_messages
         WHERE id = ?
         LIMIT 1`,
      )
      .get(triggerId) as
      | {
          id: string;
          role: string;
          kind: string;
          content_md?: string;
          payload_json?: string;
          decision_choice?: string | null;
          created_at: number;
        }
      | undefined;
    if (!row) return [];

    if (row.role === "user") {
      const text = row.content_md?.trim() ?? "";
      return text
        ? [
            {
              triggerId: row.id,
              source: "user_message",
              text,
              createdAt: row.created_at,
            },
          ]
        : [];
    }

    if (row.kind === "decision_card") {
      const current = extractGlobalDecisionReplyFromRow(row);
      if (!current.replyText) return [];

      const utterances: ProducerUtterance[] = [];
      const latestUser = host.deps.db
        .prepare(
          `SELECT id, content_md, created_at FROM studio_dispatch_messages
           WHERE role = 'user' AND created_at <= ?
           ORDER BY created_at DESC LIMIT 1`,
        )
        .get(row.created_at) as
        | { id: string; content_md?: string; created_at: number }
        | undefined;
      if (latestUser?.content_md?.trim()) {
        utterances.push({
          triggerId: latestUser.id,
          source: "user_message",
          text: latestUser.content_md.trim(),
          createdAt: latestUser.created_at,
        });
      }

      const minCreatedAt = latestUser?.created_at ?? 0;
      const intermediateCards = host.deps.db
        .prepare(
          `SELECT id, content_md, payload_json, decision_choice, created_at
           FROM studio_dispatch_messages
           WHERE kind = 'decision_card' AND status = 'resolved'
             AND created_at > ? AND created_at < ?
           ORDER BY created_at ASC LIMIT 4`,
        )
        .all(minCreatedAt, row.created_at) as Array<{
        id: string;
        content_md?: string;
        payload_json?: string;
        decision_choice?: string | null;
        created_at: number;
      }>;
      for (const card of intermediateCards) {
        const parsed = extractGlobalDecisionReplyFromRow(card);
        if (parsed.ticketId || !parsed.replyText) continue;
        utterances.push({
          triggerId: card.id,
          source: "decision_reply",
          text: parsed.replyText,
          ...(parsed.questionContext
            ? { questionContext: parsed.questionContext }
            : {}),
          createdAt: card.created_at,
        });
      }

      utterances.push({
        triggerId: row.id,
        source: "decision_reply",
        text: current.replyText,
        ...(current.questionContext
          ? { questionContext: current.questionContext }
          : {}),
        createdAt: row.created_at,
      });
      return utterances;
    }

    return [];
  } catch {
    return [];
  }
}

export function isGlobalRowVisible(
  host: OrchestratorHost,
  
  row: {
    linked_project_id: string | null;
    target_project_ids_json: string;
  },
  payload: Record<string, unknown>,
  allowedProjectIds: Set<string> | null,
): boolean {
  if (allowedProjectIds === null) return true;
  if (row.linked_project_id && !allowedProjectIds.has(row.linked_project_id)) {
    return false;
  }
  const targetIds = parseJsonStringArraySafe(row.target_project_ids_json);
  if (
    targetIds.length > 0 &&
    !targetIds.some((pid) => allowedProjectIds.has(pid))
  ) {
    return false;
  }
  const createdProj =
    payload.createdProject && typeof payload.createdProject === "object"
      ? (payload.createdProject as Record<string, unknown>)
      : null;
  if (
    createdProj &&
    typeof createdProj.id === "string" &&
    createdProj.id.trim() &&
    !allowedProjectIds.has(createdProj.id.trim())
  ) {
    return false;
  }
  return true;
}

export function readGlobalRecentProducerContext(
  host: OrchestratorHost,
  
  _triggerId?: string,
  allowedProjectIds: Set<string> | null = null,
): string[] {
  try {
    const rows = host.deps.db
      .prepare(
        `SELECT id, role, kind, content_md, payload_json, decision_choice,
                linked_project_id, target_project_ids_json
         FROM studio_dispatch_messages
         WHERE role = 'user' OR (kind = 'decision_card' AND status = 'resolved')
         ORDER BY created_at DESC, rowid DESC
         LIMIT 30`,
      )
      .all() as Array<{
      id: string;
      role: string;
      kind: string;
      content_md: string;
      payload_json: string;
      decision_choice: string | null;
      linked_project_id: string | null;
      target_project_ids_json: string;
    }>;
    const seen = new Set<string>();
    const out: string[] = [];
    for (const r of rows) {
      const parsed = extractGlobalDecisionReplyFromRow(r);
      if (parsed.payload.boundaryBlocked) continue;
      if (!host.isGlobalRowVisible(r, parsed.payload, allowedProjectIds)) {
        continue;
      }
      const text =
        r.role === "user"
          ? r.content_md.trim()
          : r.kind === "decision_card"
            ? parsed.replyText
            : "";
      if (!text || seen.has(text)) continue;
      seen.add(text);
      out.push(text);
      if (out.length >= 15) break;
    }
    return out;
  } catch {
    return [];
  }
}

export function readGlobalDispatchHistory(
  host: OrchestratorHost,
  
  input: GlobalCoordReadHistoryArgs & {
    allowedProjectIds: Set<string> | null;
  },
): {
  messages: Array<{
    id: string;
    role: string;
    kind: string;
    status: string;
    contentMd: string;
    decisionChoice: string | null;
    createdProject?: {
      id: string;
      name: string;
      slug?: string;
      engineType?: string;
    } | null;
    createdAt: number;
  }>;
  hasMore: boolean;
  totalMatched: number;
} {
  let beforeRowId: number | null = null;
  if (input.beforeMessageId) {
    const anchor = host.deps.db
      .prepare(
        "SELECT rowid AS rid FROM studio_dispatch_messages WHERE id = ? LIMIT 1",
      )
      .get(input.beforeMessageId) as { rid: number } | undefined;
    if (!anchor) {
      return { messages: [], hasMore: false, totalMatched: 0 };
    }
    beforeRowId = anchor.rid;
  }

  const rows = (
    beforeRowId !== null
      ? host.deps.db
          .prepare(
            `SELECT rowid AS rid, id, role, kind, status, content_md, payload_json,
                    decision_choice, linked_project_id, target_project_ids_json, created_at
             FROM studio_dispatch_messages
             WHERE rowid < ?
             ORDER BY rowid ASC`,
          )
          .all(beforeRowId)
      : host.deps.db
          .prepare(
            `SELECT rowid AS rid, id, role, kind, status, content_md, payload_json,
                    decision_choice, linked_project_id, target_project_ids_json, created_at
             FROM studio_dispatch_messages
             ORDER BY rowid ASC`,
          )
          .all()
  ) as Array<{
    rid: number;
    id: string;
    role: string;
    kind: string;
    status: string;
    content_md: string;
    payload_json: string;
    decision_choice: string | null;
    linked_project_id: string | null;
    target_project_ids_json: string;
    created_at: number;
  }>;

  const queryLower = input.query?.trim().toLowerCase() || "";
  const roleFilter = input.role ?? "all";

  const matched: Array<{
    id: string;
    role: string;
    kind: string;
    status: string;
    contentMd: string;
    decisionChoice: string | null;
    createdProject?: {
      id: string;
      name: string;
      slug?: string;
      engineType?: string;
    } | null;
    createdAt: number;
  }> = [];

  for (const r of rows) {
    if (r.kind === "error") continue;
    const extracted = extractGlobalDecisionReplyFromRow(r);
    const payload = extracted.payload;
    if (payload.boundaryBlocked) continue;
    if (!host.isGlobalRowVisible(r, payload, input.allowedProjectIds)) {
      continue;
    }

    const isProducerTurn =
      r.role === "user" ||
      (r.kind === "decision_card" && Boolean(extracted.replyText));
    if (roleFilter === "user" && !isProducerTurn) continue;
    if (roleFilter === "dispatcher" && isProducerTurn) continue;

    const rawCreated =
      payload.createdProject && typeof payload.createdProject === "object"
        ? (payload.createdProject as Record<string, unknown>)
        : null;
    const createdProject =
      rawCreated &&
      typeof rawCreated.id === "string" &&
      rawCreated.id.trim() &&
      typeof rawCreated.name === "string" &&
      rawCreated.name.trim()
        ? {
            id: rawCreated.id.trim(),
            name: rawCreated.name.trim(),
            ...(typeof rawCreated.slug === "string" && rawCreated.slug.trim()
              ? { slug: rawCreated.slug.trim() }
              : {}),
            ...(typeof rawCreated.engineType === "string" &&
            rawCreated.engineType.trim()
              ? { engineType: rawCreated.engineType.trim() }
              : {}),
          }
        : null;

    const effectiveDecisionChoice =
      extracted.replyText || r.decision_choice?.trim() || null;

    if (queryLower) {
      const haystack = [
        r.content_md,
        effectiveDecisionChoice ?? "",
        createdProject?.name ?? "",
        createdProject?.slug ?? "",
      ]
        .join("\n")
        .toLowerCase();
      if (!haystack.includes(queryLower)) continue;
    }

    matched.push({
      id: r.id,
      role: r.role,
      kind: r.kind,
      status: r.status,
      contentMd: r.content_md,
      decisionChoice: effectiveDecisionChoice,
      ...(createdProject ? { createdProject } : {}),
      createdAt: r.created_at,
    });
  }

  const limit = Math.min(60, Math.max(1, input.limit ?? 20));
  const slice = matched.slice(-limit);
  return {
    messages: slice,
    hasMore: matched.length > slice.length,
    totalMatched: matched.length,
  };
}

