import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  COORDINATOR_ROLE_BOUNDARY_RULES,
  type SessionPurpose,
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


export function queryExpandedTicketsForPlans(
  host: OrchestratorHost,
  
  planIds: ReadonlyArray<string>,
): Record<
  string,
  Array<{
    id: string;
    title: string;
    roleLabel: string;
    status: string;
    updatedAt: number;
  }>
> {
  const out: Record<
    string,
    Array<{
      id: string;
      title: string;
      roleLabel: string;
      status: string;
      updatedAt: number;
    }>
  > = {};
  const unique = Array.from(new Set(planIds.filter(Boolean)));
  if (unique.length === 0) return out;
  const placeholders = unique.map(() => "?").join(", ");
  const rows = host.deps.db
    .prepare(
      `SELECT id, explore_plan_id, title, role_label, status, updated_at
       FROM scheduling_tickets
       WHERE explore_plan_id IN (${placeholders})
       ORDER BY created_at ASC`,
    )
    .all(...unique) as Array<{
    id: string;
    explore_plan_id: string;
    title: string;
    role_label: string;
    status: string;
    updated_at: number;
  }>;
  for (const r of rows) {
    const list = out[r.explore_plan_id] ?? [];
    list.push({
      id: r.id,
      title: r.title,
      roleLabel: r.role_label,
      status: r.status,
      updatedAt: r.updated_at,
    });
    out[r.explore_plan_id] = list;
  }
  return out;
}

export function hydrateLiveRevising(
  host: OrchestratorHost,
  projectId: string, plan: ExplorePlan): ExplorePlan {
  const liveRevising =
    !isExplorePlanConverted(plan) &&
    (host.state.activeExplorePlanIdsByProject.get(projectId) === plan.id ||
      (host.state.activeExploreTurns.has(projectId) &&
        host.harness.getActivePlanForProject(projectId)?.id === plan.id));
  if (liveRevising === plan.revising) return plan;
  return { ...plan, revising: liveRevising };
}

export function getHarnessState(
  host: OrchestratorHost,
  projectId: string) {
  host.deps.projectService.requireProjectById(projectId);
  const projectRoot = host.resolveProjectRoot(projectId);
  const rawActive = host.harness.getActivePlanForProject(projectId);
  const rawPlans = host.harness.listPlansForProject(projectId);
  const plans = rawPlans.map((p) => host.hydrateLiveRevising(projectId, p));
  const activePlan = rawActive
    ? host.hydrateLiveRevising(projectId, rawActive)
    : null;
  const expandedTicketsByPlanId = host.queryExpandedTicketsForPlans(
    plans.map((p) => p.id),
  );
  return {
    activePlan,
    plans,
    expandedTicketsByPlanId,
    hooks: host.harness.readProjectHooks(projectRoot),
    projectTasteProfile: host.harness.getTasteProfile("project", projectRoot),
    studioTasteProfile: host.harness.getTasteProfile("studio", null),
  };
}

export function getExplorePlanDetail(
  host: OrchestratorHost,
  projectId: string, planId: string) {
  host.deps.projectService.requireProjectById(projectId);
  const existing = host.harness.getPlan(planId);
  if (!existing || existing.projectId !== projectId) {
    throw new ServiceError(`Explore plan '${planId}' not found`, 404, "PLAN_NOT_FOUND");
  }
  const plan = host.hydrateLiveRevising(projectId, existing);
  const ticketMap = host.queryExpandedTicketsForPlans([plan.id]);
  return {
    plan,
    expandedTickets: ticketMap[plan.id] ?? [],
  };
}

export function reviseExplorePlan(
  host: OrchestratorHost,
  
  projectId: string,
  planId: string,
  input: {
    annotationIds?: string[];
    questionAnswers?: Array<{ questionId: string; answer: string }>;
    producerNote?: string;
  },
): { plan: ExplorePlan; submittedAnnotationCount: number; queued: true } {
  host.deps.projectService.requireProjectById(projectId);
  let plan = host.harness.assertPlanNotExpanded(planId);
  if (plan.projectId !== projectId) {
    throw new ServiceError(`Explore plan '${planId}' not found`, 404, "PLAN_NOT_FOUND");
  }
  if (host.state.activeExploreTurns.has(projectId)) {
    throw new ServiceError(
      "当前创意报告正在修订中，请等待本轮完成后再提交新批注",
      409,
      "PLAN_REVISION_IN_PROGRESS",
    );
  }

  const answerList = (input.questionAnswers ?? []).filter(
    (qa) => qa.questionId.trim() && qa.answer.trim(),
  );
  const resolvedAnswers: Array<{
    questionId: string;
    question: string;
    answer: string;
  }> = [];
  if (answerList.length > 0) {
    const answerMap = new Map(answerList.map((a) => [a.questionId, a.answer.trim()]));
    const nextQuestions = plan.openQuestions.map((q) => {
      const picked = answerMap.get(q.id);
      if (!picked) return q;
      resolvedAnswers.push({ questionId: q.id, question: q.question, answer: picked });
      return { ...q, selectedOption: picked, resolved: true };
    });
    plan = host.harness.updatePlanByUser(planId, {
      openQuestions: nextQuestions,
    });
  }

  const listed = host.reportAnnotations.listAnnotations(projectId, {
    targetKind: "explore_plan",
    targetKey: planId,
    status: "open",
  });
  const wantedIds =
    input.annotationIds && input.annotationIds.length > 0
      ? new Set(input.annotationIds)
      : null;
  const selectedAnnotations = wantedIds
    ? listed.annotations.filter((a) => wantedIds.has(a.id))
    : listed.annotations;

  const cleanNote = (input.producerNote ?? "").trim();
  if (
    selectedAnnotations.length === 0 &&
    resolvedAnswers.length === 0 &&
    !cleanNote
  ) {
    throw new ServiceError(
      "请至少添加一条划词批注、选择待确认问题或填写补充说明后再提交修订",
      400,
      "VALIDATION_ERROR",
    );
  }

  const compiledPrompt = compileExplorePlanRevisionPrompt({
    planTitle: plan.title,
    currentRevision: plan.revision,
    annotations: selectedAnnotations.map((a) => ({
      id: a.id,
      kind: a.kind,
      commentMd: a.commentMd,
      anchor: a.anchor,
    })),
    questionAnswers: resolvedAnswers,
    producerNote: cleanNote || undefined,
  });

  const revisingPlan = host.harness.createOrUpdatePlan({
    id: plan.id,
    projectId,
    title: plan.title,
    revising: true,
  });
  host.state.activeExplorePlanIdsByProject.set(projectId, revisingPlan.id);
  host.upsertCreativeReportAnchorMessage(projectId, revisingPlan, {
    revising: true,
  });

  const revTriggerId = `rev-${crypto.randomUUID().slice(0, 8)}`;
  host.effects.enqueue("explore_turn", `${projectId}:explore_rev:${revTriggerId}`, {
    projectId,
    triggerId: revTriggerId,
    text: compiledPrompt,
    lane: revisingPlan.lane,
    planId: revisingPlan.id,
    isRevision: true,
    submittedAnnotationIds: selectedAnnotations.map((a) => a.id),
    producerNote: cleanNote,
    questionAnswers: resolvedAnswers,
  });
  host.syncProjectThreadState(projectId);
  host.deps.onBroadcastDispatchUpdated?.(projectId);
  host.effects.kick();

  return {
    plan: revisingPlan,
    submittedAnnotationCount: selectedAnnotations.length,
    queued: true,
  };
}

export function saveExplorePlan(
  host: OrchestratorHost,
  
  projectId: string,
  planId: string,
  options?: { promoteToWiki?: boolean },
): { plan: ExplorePlan; artifactPath: string | null } {
  host.deps.projectService.requireProjectById(projectId);
  const existing = host.harness.getPlan(planId);
  if (!existing || existing.projectId !== projectId) {
    throw new ServiceError(`Explore plan '${planId}' not found`, 404, "PLAN_NOT_FOUND");
  }
  const projectRoot = host.resolveProjectRoot(projectId);
  const artifactPath = host.harness.savePlanArtifactToWorkspace(
    projectRoot,
    planId,
    options,
  );
  const nextPlan =
    !isExplorePlanConverted(existing) &&
    (existing.status === "exploring" || existing.status === "ready")
      ? host.harness.markPlanStatus(planId, "saved")
      : existing;
  host.upsertCreativeReportAnchorMessage(projectId, nextPlan);
  host.deps.onBroadcastDispatchUpdated?.(projectId);
  return { plan: nextPlan, artifactPath };
}

export function expandExplorePlan(
  host: OrchestratorHost,
  
  projectId: string,
  planId: string,
  options?: { selectedTaskKeys?: string[] },
): { plan: ExplorePlan; tickets: SchedulingTicket[] } {
  host.deps.projectService.requireProjectById(projectId);
  if (host.state.expandingPlanIds.has(planId)) {
    throw new ServiceError(
      "该创意报告正在转换为执行工单，请勿重复点击",
      409,
      "PLAN_EXPAND_IN_PROGRESS",
    );
  }
  if (host.state.activeExplorePlanIdsByProject.get(projectId) === planId) {
    throw new ServiceError(
      "当前创意报告仍在修订中，请等待本轮更新完成后再定稿转工单",
      409,
      "PLAN_REVISION_IN_PROGRESS",
    );
  }
  host.state.expandingPlanIds.add(planId);
  try {
    let plan = host.harness.assertPlanNotExpanded(planId);
    if (plan.projectId !== projectId) {
      throw new ServiceError(`Explore plan '${planId}' not found`, 404, "PLAN_NOT_FOUND");
    }
    if (options?.selectedTaskKeys) {
      const selectedSet = new Set(options.selectedTaskKeys);
      plan = host.harness.updatePlanByUser(planId, {
        tasks: plan.tasks.map((t) => ({ ...t, selected: selectedSet.has(t.key) })),
      });
    }
    const groups = groupTasksForExpansion(plan.tasks);
    if (groups.length === 0) {
      throw new ServiceError("当前方案中没有可展开的已选任务", 400, "NO_SELECTED_TASKS");
    }
    const projectRoot = host.resolveProjectRoot(projectId);
    host.harness.savePlanArtifactToWorkspace(projectRoot, planId);

    const defaultOwner =
      host.state.orgHooks?.resolveDefaultOwnerMemberId?.(projectId) ?? null;
    const tickets = host.engine.createExpandedPlanTickets(
      projectId,
      plan,
      groups,
      (group) =>
        buildDefaultSprintContract({
          contractId: `sc-${plan!.id}-${group.primary.key}`,
          lane: plan!.lane,
          verificationDomain:
            plan!.lane === "L3_visual_anchor" ? "subjective_visual" : "objective",
          title: group.primary.title,
          text: group.primary.goal,
          goals: [group.primary.goal, ...group.substeps.map((s) => s.goal)],
          nonGoals: plan!.nonGoals,
          defaultAssumptions: plan!.defaultAssumptions,
          targetFiles: Array.from(
            new Set([
              ...group.primary.targetFiles,
              ...group.substeps.flatMap((s) => s.targetFiles),
            ]),
          ),
          visualAnchorRefs: plan!.visualAnchorRefs,
          acceptanceCriteria:
            group.primary.acceptanceCriteria.length > 0
              ? group.primary.acceptanceCriteria
              : plan!.acceptanceCriteria,
          sourcePlanId: plan!.id,
        }),
      undefined,
      {
        ownerMemberId: defaultOwner,
        initiatorMemberId: defaultOwner,
      },
    );

    const expandedPlan = host.harness.markPlanExpanded(
      planId,
      tickets.map((t) => t.id),
    );
    host.upsertCreativeReportAnchorMessage(projectId, expandedPlan, {
      revising: false,
    });
    const capsuleId = host.ensureProgressCapsule(projectId, tickets);
    for (const t of tickets) {
      if (!t.itemId) {
        host.state.orgHooks?.onTicketAccepted?.(t, {
          onBehalfOfMemberId: defaultOwner,
          source: "expand_explore_plan",
        });
      }
      host.state.ticketCapsuleMap.set(t.id, capsuleId);
      host.engine.setTicketCapsuleId(t.id, capsuleId);
      recordExecutionEvent(host.deps.db, {
        projectId,
        capsuleMessageId: capsuleId,
        jobId: t.id,
        kind: "worker_queued",
        fromNodeId: "coordinator",
        toNodeId: `worker:${t.id}`,
        actorRole: t.roleLabel,
        agentId: t.providerId,
        modelId: t.modelId,
        effectiveModelLabel: t.modelId || "默认模型",
        modelTier: t.modelTier ?? "t2",
        title: `展开方案工单：${t.title}`,
        detailMd: t.mandate.slice(0, 320),
        status: "queued",
      });
      host.syncTicketProjection(t.id);
    }
    host.refreshCapsuleMessage(capsuleId, projectId);
    host.syncProjectThreadState(projectId);
    host.deps.onBroadcastDispatchUpdated?.(projectId);
    host.effects.kick();
    return { plan: expandedPlan, tickets };
  } finally {
    host.state.expandingPlanIds.delete(planId);
  }
}

export function skipExplorePlanToDispatch(
  host: OrchestratorHost,
  
  projectId: string,
  planId: string,
): { plan: ExplorePlan; queued: true } {
  host.deps.projectService.requireProjectById(projectId);
  const plan = host.harness.assertPlanNotExpanded(planId);
  if (plan.projectId !== projectId) {
    throw new ServiceError(`Explore plan '${planId}' not found`, 404, "PLAN_NOT_FOUND");
  }
  const updated = host.harness.markPlanStatus(planId, "saved");
  host.upsertCreativeReportAnchorMessage(projectId, updated, { revising: false });
  const triggerText = [
    `直接按方案诉求派单执行：${plan.title}`,
    plan.summary ? `背景摘要：${plan.summary}` : "",
    plan.nonGoals.length > 0 ? `保护边界：${plan.nonGoals.join("；")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  host.effects.enqueue("route_turn", `${projectId}:skip_explore:${planId}`, {
    projectId,
    triggerId: `skip-${planId}`,
    text: triggerText,
    isHandback: false,
  });
  host.syncProjectThreadState(projectId);
  host.deps.onBroadcastDispatchUpdated?.(projectId);
  host.effects.kick();
  return { plan: updated, queued: true };
}

/** Dispatches a direct CLI ticket linked to a Work Item (Phase 1A human/API delegation). */
export function createDirectTicketForWorkItem(
  host: OrchestratorHost,
  input: {
  projectId: string;
  itemId: string;
  title: string;
  mandate: string;
  roleLabel?: string;
  taskType?: string;
  providerId?: string;
  modelId?: string | null;
  ownerMemberId: string;
  initiatorMemberId?: string | null;
  sessionPurpose?: SessionPurpose;
}): { ticketId: string } {
  if (input.providerId?.trim() || input.modelId?.trim()) {
    host.assertSelectedModelOrThrow(input.providerId, input.modelId);
  }
  const validTaskType = SchedulingTaskTypeSchema.safeParse(input.taskType);
  const created = host.engine.createDirectTicketForItem({
    projectId: input.projectId,
    itemId: input.itemId,
    title: input.title,
    mandate: input.mandate,
    roleLabel: input.roleLabel,
    taskType: validTaskType.success ? validTaskType.data : undefined,
    sessionPurpose: input.sessionPurpose,
    providerId: input.providerId,
    modelId: input.modelId,
    ownerMemberId: input.ownerMemberId,
    initiatorMemberId: input.initiatorMemberId ?? input.ownerMemberId,
  });
  host.syncTicketProjection(created.ticketId);
  host.syncProjectThreadState(input.projectId);
  host.deps.onBroadcastDispatchUpdated?.(input.projectId);
  host.effects.kick();
  return created;
}
