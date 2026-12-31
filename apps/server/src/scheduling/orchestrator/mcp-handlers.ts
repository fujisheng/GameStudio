import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getCurrentDiagContext } from "../../diagnostics/index.js";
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
  inferSessionPurposeFromDispatch,
  isExplorePlanConverted,
  isModelSelectedInPool,
  isTargetAllowedByPool,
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


function resolveLatestActiveMissionId(
  db: Database.Database,
  projectId: string,
): string | null {
  try {
    const row = db
      .prepare(
        `SELECT id FROM supervisor_missions
         WHERE project_id = ? AND status IN ('open', 'in_progress', 'awaiting_summary')
         ORDER BY updated_at DESC, created_at DESC
         LIMIT 1`,
      )
      .get(projectId) as { id: string } | undefined;
    return row?.id ?? null;
  } catch {
    return null;
  }
}

function notifyStructuredCardPersisted(
  host: OrchestratorHost,
  event: {
    projectId: string;
    threadId: string;
    messageId: string;
    msgType: string;
    ts: number;
    created: boolean;
    updated: boolean;
  },
): void {
  const payload = {
    threadId: event.threadId,
    messageId: event.messageId,
    msgType: event.msgType,
    ts: event.ts,
  };
  if (event.updated && !event.created) {
    host.deps.onBroadcastOrgMessageUpdated?.(event.projectId, payload);
  } else {
    host.deps.onBroadcastOrgMessageCreated?.(event.projectId, payload);
  }
}

function mirrorExplorePlanCardToOrg(
  host: OrchestratorHost,
  projectId: string,
  plan: ExplorePlan,
  anchorMessageId?: string | null,
): void {
  try {
    const card = host.buildCreativeReportCardPayload(projectId, plan, true);
    const bodyMd = isExplorePlanConverted(plan)
      ? `创意报告已定稿并转为 ${plan.expandedTicketIds.length} 个执行工单：《${plan.title}》`
      : card.revising
        ? `正在整理创意报告 v${plan.revision}：《${plan.title}》`
        : `创意报告 v${plan.revision} 已就绪：《${plan.title}》`;
    upsertStructuredCardMessageInDb(
      host.deps.db,
      {
        projectId,
        missionId: resolveLatestActiveMissionId(host.deps.db, projectId),
        cardKind: "explore_plan_card",
        subject: plan.title,
        bodyMd,
        payload: {
          planId: plan.id,
          cardStatus: card.status,
          exploreTurn: true,
          creativeReportCard: card,
        },
        idempotencyKey: `card:explore_plan_card:${plan.id}`,
        sourceDispatchMessageId: anchorMessageId ?? null,
        onDuplicate: "update",
      },
      { onCardPersisted: (ev) => notifyStructuredCardPersisted(host, ev) },
    );
  } catch {
    // Non-fatal: never block scheduling/explorer flow
  }
}

export async function handleWorkspaceUpgradeApprovalRequired(
  host: OrchestratorHost,
  req: {
    projectId: string;
    ticketId: string | null;
    upgradeEventId: string;
    fromWorkspaceId: string;
    fromMode: string;
    toMode: string;
    estimatedDeltaBytes: number;
    estimatedDeltaFiles: number;
    reason: string;
    fullCheckoutReason: string | null;
  },
): Promise<void> {
  const { projectId, ticketId } = req;
  if (!ticketId) return;
  const t = host.engine.getTicket(ticketId);
  if (!t || t.projectId !== projectId) return;

  const safeReason = redactSensitiveText(req.reason).slice(0, 300);
  const question = `工单「${t.title}」请求将工作区从 ${req.fromMode} 升级为 ${req.toMode}：${safeReason}`;
  const targetMode = (
    req.toMode === "shared_readonly" ||
    req.toMode === "sparse_worktree" ||
    req.toMode === "adaptive_worktree" ||
    req.toMode === "full_worktree"
      ? req.toMode
      : "adaptive_worktree"
  ) as WorkspaceModeV2;

  host.engine.workerReport(ticketId, {
    state: "blocked",
    summary: question,
    humanAction: question,
  });
  host.telemetryTracker.transitionPhase(ticketId, "waiting_user_approval", {
    projectId,
    workItemId: t.itemId ?? null,
    missionId: t.missionId ?? null,
    waitingReason: question.slice(0, 300),
    recoveryActions: [
      {
        kind: "upgrade_workspace",
        label: "批准升级工作区",
        primary: true,
        targetWorkspaceMode: targetMode,
      },
    ],
  });

  supersedePendingDecisionCards(host.deps.db, projectId, {
    ticketId,
    reason: "已被新的工作区升级审批请求替代",
  });
  const options = ["批准升级并继续", "保持只读模式"];
  const decisionOptions = options.map((label, idx) => ({
    id: `opt_${idx + 1}`,
    label,
  }));
  const payload = {
    ticketId,
    workerJobId: ticketId,
    workspaceUpgradeApproval: true,
    upgradeEventId: req.upgradeEventId,
    fromWorkspaceId: req.fromWorkspaceId,
    fromMode: req.fromMode,
    toMode: req.toMode,
    reason: safeReason,
    fullCheckoutReason: req.fullCheckoutReason,
    estimatedDeltaBytes: req.estimatedDeltaBytes,
    estimatedDeltaFiles: req.estimatedDeltaFiles,
    title: `工作区升级审批：${t.title}`,
    question,
    cardStatus: "pending_decision",
    options: decisionOptions,
  };
  const projectDecisionMsgId = host.insertDispatchMessage(projectId, {
    role: "dispatcher",
    kind: "decision_card",
    contentMd: question,
    status: "pending_decision",
    payload,
  });
  if (t.missionId || t.ownerMemberId) {
    try {
      upsertStructuredCardMessageInDb(
        host.deps.db,
        {
          projectId,
          missionId: t.missionId ?? null,
          ownerMemberId: t.ownerMemberId ?? null,
          workItemId: t.itemId ?? null,
          cardKind: "decision_card",
          subject: `工作区升级审批：${t.title}`,
          bodyMd: question,
          payload,
          idempotencyKey: `card:workspace_upgrade:${req.upgradeEventId}`,
          sourceDispatchMessageId: projectDecisionMsgId,
          onDuplicate: "update",
        },
        { onCardPersisted: (ev) => notifyStructuredCardPersisted(host, ev) },
      );
    } catch {
      // Non-fatal: never block MCP handler response
    }
  }
  host.projectTicketState(ticketId);
}

export function buildSchedulingMcpCallbacks(host: OrchestratorHost): SchedulingMcpCallbacks {
return {
        onCoordRoute: ({ projectId, decisions }) => {
          host.state.coordTurnActedProjects.add(projectId);
          supersedePendingDecisionCards(host.deps.db, projectId, {
            onlyCoordinatorCards: true,
            excludeMessageIds: host.state.turnCreatedDecisionIds.get(projectId),
            reason: "已由后续对话处理",
          });
          const acceptedTickets: SchedulingTicket[] = [];
          const allTickets = host.engine.listTickets(projectId);
          for (const d of decisions) {
            if (d.kind === "accept") {
              const found = allTickets.find(
                (t) => t.originMessageId === d.triggerId && t.title === d.title,
              );
              if (found) {
                const cached = found.originMessageId
                  ? host.state.triggerIntentCache.get(found.originMessageId)
                  : undefined;
                const lane =
                  found.intentLane ??
                  cached?.lane ??
                  classifyIntentLane({
                    text: found.producerVerbatim || found.mandate,
                    trustLevel: host.readSettingsSnapshot().trustLevel,
                  }).lane;
                const contract =
                  found.sprintContract ??
                  buildDefaultSprintContract({
                    contractId: `sc-${found.id}`,
                    lane,
                    verificationDomain: cached?.classification.verificationDomain,
                    title: found.title,
                    text: found.producerVerbatim || found.mandate,
                    nonGoals: cached?.classification.suggestedNonGoals,
                    defaultAssumptions: cached?.classification.suggestedAssumptions,
                  });
                host.engine.attachTicketHarnessMetadata(found.id, {
                  intentLane: lane,
                  sprintContract: contract,
                });
                found.intentLane = lane;
                found.sprintContract = contract;
                const defaultOwner =
                  found.ownerMemberId ??
                  host.state.orgHooks?.resolveDefaultOwnerMemberId?.(projectId) ??
                  null;
                const resolvedPurpose = inferSessionPurposeFromDispatch({
                  explicitPurpose: found.sessionPurpose,
                  hasItemId: true,
                  taskType: found.taskType,
                  roleLabel: found.roleLabel,
                });
                host.engine.attachTicketOrgMetadata(found.id, {
                  ...(!found.ownerMemberId && defaultOwner ? { ownerMemberId: defaultOwner } : {}),
                  ...(!found.initiatorMemberId && defaultOwner ? { initiatorMemberId: defaultOwner } : {}),
                  sessionPurpose: resolvedPurpose,
                });
                if (!found.ownerMemberId && defaultOwner) {
                  found.ownerMemberId = defaultOwner;
                }
                if (!found.initiatorMemberId && defaultOwner) {
                  found.initiatorMemberId = defaultOwner;
                }
                found.sessionPurpose = resolvedPurpose;
                const ambientTrace = getCurrentDiagContext();
                if (ambientTrace?.traceId) {
                  host.state.ticketTraceContext.set(found.id, {
                    traceId: ambientTrace.traceId,
                    rootSpanId: ambientTrace.spanId,
                  });
                }
                host.state.orgHooks?.onTicketAccepted?.(found, {
                  onBehalfOfMemberId: defaultOwner,
                  originMessageId: found.originMessageId,
                  source: "coord_route",
                });
                acceptedTickets.push(found);
              }
            } else if (d.kind === "attach" || d.kind === "stop" || d.kind === "update_deps") {
              host.projectTicketState(d.ticketId);
            }
          }

          if (acceptedTickets.length > 0) {
            const capsuleId =
              host.state.activeCapsuleByProject.get(projectId) ??
              host.ensureProgressCapsule(projectId, acceptedTickets);
            for (const t of acceptedTickets) {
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
                title: `派发工单：${t.title}`,
                detailMd: (t.producerVerbatim || t.mandate).slice(0, 320),
                status: "queued",
              });
            }
            host.refreshCapsuleMessage(capsuleId, projectId);
          }

          for (const t of allTickets) {
            host.syncTicketProjection(t.id);
          }
          host.syncProjectThreadState(projectId);
          host.deps.onBroadcastDispatchUpdated?.(projectId);
        },
        onCoordAskUser: ({ projectId, question, options }) => {
          host.state.coordTurnActedProjects.add(projectId);
          supersedePendingDecisionCards(host.deps.db, projectId, {
            onlyCoordinatorCards: true,
            excludeMessageIds: host.state.turnCreatedDecisionIds.get(projectId),
            reason: "已被更新的总控确认替代",
          });
          const normalized = normalizeProductDecisionCard({ question, options });
          const optionsPayload = normalized.options.map((label, idx) => ({
            id: `opt_${idx + 1}`,
            label,
          }));
          const messageId = host.insertDispatchMessage(projectId, {
            role: "dispatcher",
            kind: "decision_card",
            contentMd: normalized.question,
            status: "pending_decision",
            payload: {
              title: "总控需要你的确认",
              question: normalized.question,
              ...(normalized.truncatedCount > 0
                ? { truncatedCount: normalized.truncatedCount }
                : {}),
              options: optionsPayload,
            },
          });
          try {
            upsertStructuredCardMessageInDb(
              host.deps.db,
              {
                projectId,
                missionId: resolveLatestActiveMissionId(host.deps.db, projectId),
                cardKind: "decision_card",
                subject: "总控需要你的确认",
                bodyMd: normalized.question,
                payload: {
                  title: "总控需要你的确认",
                  question: normalized.question,
                  cardStatus: "pending_decision",
                  ...(normalized.truncatedCount > 0
                    ? { truncatedCount: normalized.truncatedCount }
                    : {}),
                  options: optionsPayload,
                },
                idempotencyKey: `card:decision_card:${messageId}`,
                sourceDispatchMessageId: messageId,
                onDuplicate: "update",
              },
              { onCardPersisted: (ev) => notifyStructuredCardPersisted(host, ev) },
            );
          } catch {
            // Non-fatal: never block coordinator decision flow
          }
          host.state.turnCreatedDecisionIds.get(projectId)?.add(messageId);
          host.syncProjectThreadState(projectId);
          host.deps.onBroadcastDispatchUpdated?.(projectId);
          return { messageId };
        },
        onExplorerUpdatePlan: ({
          projectId,
          planId,
          changeSummary,
          resolvedAnnotationIds,
          ...rest
        }) => {
          const revCtx = host.state.activeExploreRevisionContext.get(projectId);
          const candidateId = host.resolveEditableExplorePlanId(
            projectId,
            revCtx?.planId ?? planId,
          );
          const existing = candidateId ? host.harness.getPlan(candidateId) : null;
          const isTargetRevision = Boolean(
            revCtx && candidateId && candidateId === revCtx.planId,
          );
          const isFillingInitialPlaceholder = Boolean(
            existing &&
              existing.status === "exploring" &&
              !existing.proposalMd.trim() &&
              existing.tasks.length === 0 &&
              existing.openQuestions.length === 0 &&
              existing.revision === 1 &&
              !isTargetRevision,
          );

          const explicitlyResolved = Array.from(
            new Set(resolvedAnnotationIds ?? []),
          );
          if (candidateId && explicitlyResolved.length > 0) {
            host.reportAnnotations.markAnnotationsResolvedByIds(
              projectId,
              "explore_plan",
              candidateId,
              explicitlyResolved,
            );
          }

          const plan = host.harness.createOrUpdatePlan({
            ...(candidateId ? { id: candidateId } : {}),
            projectId,
            ...rest,
            revising: true,
            ...(existing
              ? isFillingInitialPlaceholder
                ? {
                    bumpRevision: false,
                    changeSummary: undefined,
                  }
                : {
                    bumpRevision:
                      isTargetRevision ||
                      Boolean(changeSummary?.trim()) ||
                      Boolean(rest.proposalMd?.trim() && rest.proposalMd !== existing.proposalMd),
                    changeSummary:
                      changeSummary?.trim() ||
                      (isTargetRevision
                        ? `结合 ${revCtx!.submittedAnnotationIds.length} 条批注更新方案`
                        : undefined),
                    addressedAnnotationIds: explicitlyResolved,
                    ...(isTargetRevision && revCtx?.producerNote
                      ? { producerNote: revCtx.producerNote }
                      : {}),
                  }
              : {
                  changeSummary: changeSummary?.trim() || "生成首版创意报告",
                }),
          });
          host.state.activeExplorePlanIdsByProject.set(projectId, plan.id);
          if (revCtx) {
            revCtx.touchedPlan = true;
            revCtx.updatedPlanId = plan.id;
          }
          host.state.exploreTurnActedProjects.add(projectId);
          const anchorId = host.upsertCreativeReportAnchorMessage(projectId, plan, { revising: true });
          mirrorExplorePlanCardToOrg(host, projectId, plan, anchorId);
          host.deps.onBroadcastDispatchUpdated?.(projectId);
          return { plan };
        },
        onExplorerAskUser: ({ projectId, planId, question, options }) => {
          host.state.exploreTurnActedProjects.add(projectId);
          const normalized = normalizeProductDecisionCard({ question, options });
          const editableId = host.resolveEditableExplorePlanId(projectId, planId);
          let plan = editableId ? host.harness.getPlan(editableId) : null;
          if (!plan) {
            plan = host.harness.createOrUpdatePlan({
              projectId,
              status: "exploring",
              title: "创意方案报告",
              summary: normalized.question.slice(0, 180),
              revising: true,
            });
          }
          const recOption =
            normalized.options.find((o) => /推荐|★/.test(o)) ??
            normalized.options[0];
          const nextQuestion: ExploreOpenQuestion = {
            id: `q-${crypto.randomUUID().slice(0, 6)}`,
            question: normalized.question.slice(0, 1000),
            options: normalized.options.slice(0, 6),
            ...(recOption ? { recommendedOption: recOption.slice(0, 240) } : {}),
            selectedOption: null,
            resolved: false,
          };
          const normKey = (s: string) => s.replace(/\s+/g, "").toLowerCase();
          const existingIdx = plan.openQuestions.findIndex(
            (q) => normKey(q.question) === normKey(nextQuestion.question),
          );
          const mergedQuestions =
            existingIdx >= 0
              ? plan.openQuestions.map((q, idx) =>
                  idx === existingIdx
                    ? { ...q, options: nextQuestion.options, recommendedOption: nextQuestion.recommendedOption }
                    : q,
                )
              : [...plan.openQuestions, nextQuestion].slice(-6);
          const updatedPlan = host.harness.createOrUpdatePlan({
            id: plan.id,
            projectId,
            title: plan.title,
            openQuestions: mergedQuestions,
            revising: true,
          });
          host.state.activeExplorePlanIdsByProject.set(projectId, updatedPlan.id);
          const anchorId = host.upsertCreativeReportAnchorMessage(
            projectId,
            updatedPlan,
            { revising: true },
          );
          mirrorExplorePlanCardToOrg(host, projectId, updatedPlan, anchorId);
          host.syncProjectThreadState(projectId);
          host.deps.onBroadcastDispatchUpdated?.(projectId);
          return { messageId: anchorId, planId: updatedPlan.id };
        },
        onExplorerReply: ({ projectId, text }) => {
          host.state.exploreTurnActedProjects.add(projectId);
          const cleanNote = text.trim();
          if (!cleanNote) return;
          const editableId = host.resolveEditableExplorePlanId(projectId, null);
          let plan = editableId ? host.harness.getPlan(editableId) : null;
          if (!plan) {
            plan = host.harness.createOrUpdatePlan({
              projectId,
              status: "exploring",
              title: "创意方案报告",
              summary: cleanNote.slice(0, 200),
              proposalMd: cleanNote,
              latestExplorerNote: cleanNote.slice(0, 2000),
              revising: true,
            });
          } else {
            plan = host.harness.createOrUpdatePlan({
              id: plan.id,
              projectId,
              title: plan.title,
              latestExplorerNote: cleanNote.slice(0, 2000),
              ...(plan.proposalMd.trim().length === 0 ? { proposalMd: cleanNote } : {}),
              revising: true,
            });
          }
          host.state.activeExplorePlanIdsByProject.set(projectId, plan.id);
          const anchorId = host.upsertCreativeReportAnchorMessage(projectId, plan, { revising: true });
          mirrorExplorePlanCardToOrg(host, projectId, plan, anchorId);
          host.syncProjectThreadState(projectId);
          host.deps.onBroadcastDispatchUpdated?.(projectId);
        },
        onCoordReply: ({ projectId, text }) => {
          host.state.coordTurnActedProjects.add(projectId);
          supersedePendingDecisionCards(host.deps.db, projectId, {
            onlyCoordinatorCards: true,
            excludeMessageIds: host.state.turnCreatedDecisionIds.get(projectId),
            reason: "已由后续对话处理",
          });
          host.insertDispatchMessage(projectId, {
            role: "dispatcher",
            kind: "text",
            contentMd: text,
            status: "sent",
            payload: {},
          });
          host.syncProjectThreadState(projectId);
          host.deps.onBroadcastDispatchUpdated?.(projectId);
        },
        onGlobalCoordListProjects: ({ allowedProjectIds }) => {
          const allProjects = host.deps.projectService.listProjects().filter((p) =>
            !allowedProjectIds || allowedProjectIds.has(p.id),
          );
          return allProjects.map((p) => {
            host.ensureThreadRow(p.id);
            const thread = host.deps.db
              .prepare(
                "SELECT status, active_goal, latest_digest FROM project_dispatch_threads WHERE project_id = ?",
              )
              .get(p.id) as
              | { status: string; active_goal: string; latest_digest: string }
              | undefined;
            const counts = host.deps.db
              .prepare(
                `SELECT
                  (SELECT COUNT(*) FROM orca_worker_jobs WHERE project_id = ? AND archived_at IS NULL AND status IN ('queued','starting','running','needs_input')) AS active_workers,
                  (SELECT COUNT(*) FROM dispatch_messages WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision') AS pending_decisions`,
              )
              .get(p.id, p.id) as { active_workers: number; pending_decisions: number };
            return {
              projectId: p.id,
              name: p.name,
              slug: p.slug,
              engineType: p.engineType,
              status: thread?.status ?? "idle",
              activeWorkersCount: counts.active_workers,
              pendingDecisionCount: counts.pending_decisions,
              activeGoal: thread?.active_goal ?? "",
              latestDigest: thread?.latest_digest ?? "",
            };
          });
        },
        onGlobalCoordGetProjectDigest: ({ projectId }) => {
          const project = host.deps.projectService.requireProjectById(projectId);
          if (host.state.isGlobalCoordTurnRunning && !host.state.globalCoordTurnActed) {
            host.state.globalCoordLiveDigest = `通用总控正在查阅「${project.name}」账本…`;
            host.syncGlobalThreadState();
            host.deps.onBroadcastStudioDispatchUpdated?.([project.id]);
          }
          const root = host.resolveProjectRoot(projectId);
          return {
            projectId: project.id,
            name: project.name,
            engineType: project.engineType,
            constraintsExcerpt: readLedgerExcerptReadOnly(root, "CONSTRAINTS.md"),
            stateDigestExcerpt: readLedgerExcerptReadOnly(root, "STATE_DIGEST.md"),
          };
        },
        onGlobalCoordProjectExists: (projectId) => {
          return Boolean(host.deps.projectService.getProjectById(projectId));
        },
        onGlobalCoordReadProducerContext: (triggerId) => {
          return host.readGlobalProducerUtterancesForTrigger(triggerId).map(
            (u) => u.text,
          );
        },
        onGlobalCoordReadRecentProducerContext: (triggerId, allowedProjectIds) => {
          return host.readGlobalRecentProducerContext(
            triggerId,
            allowedProjectIds ?? null,
          );
        },
        onGlobalCoordReadProducerUtterances: (triggerId) => {
          return host.readGlobalProducerUtterancesForTrigger(triggerId);
        },
        onGlobalCoordReadHistory: (input) => {
          return host.readGlobalDispatchHistory(input);
        },
        onGlobalCoordRoute: ({ decisions, results, replyText }) => {
          host.state.globalCoordTurnActed = true;
          supersedePendingGlobalDecisionCards(host.deps.db, {
            onlyStandaloneCoordinatorCards: true,
            excludeMessageIds: host.state.globalTurnCreatedDecisionIds,
            reason: "已由后续通用调度处理",
          });

          const projectNameById = host.buildProjectNameMap();
          const acceptedByProject = new Map<string, SchedulingTicket[]>();
          const affectedProjectIds = new Set<string>();

          for (let idx = 0; idx < decisions.length; idx++) {
            const d = decisions[idx]!;
            const res = results[idx];
            if (!res?.accepted) continue;
            if (d.kind === "accept" && res.ticketId) {
              const t = host.engine.getTicket(res.ticketId);
              if (t) {
                const defaultOwner =
                  t.ownerMemberId ??
                  host.state.orgHooks?.resolveDefaultOwnerMemberId?.(t.projectId) ??
                  null;
                const resolvedPurpose = inferSessionPurposeFromDispatch({
                  explicitPurpose: t.sessionPurpose,
                  hasItemId: true,
                  taskType: t.taskType,
                  roleLabel: t.roleLabel,
                });
                host.engine.attachTicketOrgMetadata(t.id, {
                  ...(!t.ownerMemberId && defaultOwner ? { ownerMemberId: defaultOwner } : {}),
                  ...(!t.initiatorMemberId && defaultOwner ? { initiatorMemberId: defaultOwner } : {}),
                  sessionPurpose: resolvedPurpose,
                });
                if (!t.ownerMemberId && defaultOwner) t.ownerMemberId = defaultOwner;
                if (!t.initiatorMemberId && defaultOwner) t.initiatorMemberId = defaultOwner;
                t.sessionPurpose = resolvedPurpose;
                const ambientTrace = getCurrentDiagContext();
                if (ambientTrace?.traceId) {
                  host.state.ticketTraceContext.set(t.id, {
                    traceId: ambientTrace.traceId,
                    rootSpanId: ambientTrace.spanId,
                  });
                }
                let globalOriginThreadId: string | null = null;
                let globalRequesterMemberId: string | null = null;
                const globalMsgId = t.originGlobalMessageId ?? t.originMessageId ?? null;
                if (globalMsgId) {
                  try {
                    const gMsg = host.deps.db
                      .prepare(
                        "SELECT thread_id, author_member_id FROM studio_global_org_messages WHERE id = ? LIMIT 1",
                      )
                      .get(globalMsgId) as
                      | { thread_id?: string | null; author_member_id?: string | null }
                      | undefined;
                    globalOriginThreadId = gMsg?.thread_id ?? null;
                    globalRequesterMemberId = gMsg?.author_member_id ?? null;
                  } catch {
                    // ignore stripped schemas
                  }
                }
                if (!globalOriginThreadId) {
                  try {
                    const gThr = host.deps.db
                      .prepare(
                        "SELECT id FROM studio_global_org_threads WHERE kind = 'home' ORDER BY created_at ASC LIMIT 1",
                      )
                      .get() as { id?: string } | undefined;
                    globalOriginThreadId = gThr?.id ?? null;
                  } catch {
                    // ignore stripped schemas
                  }
                }
                host.state.orgHooks?.onTicketAccepted?.(t, {
                  onBehalfOfMemberId: defaultOwner,
                  originThreadId: globalOriginThreadId,
                  originMessageId: globalMsgId,
                  requesterMemberId: globalRequesterMemberId,
                  source: "global_coord_route",
                });
                const refreshedTicket = host.engine.getTicket(t.id) ?? t;
                affectedProjectIds.add(refreshedTicket.projectId);
                const list = acceptedByProject.get(refreshedTicket.projectId) ?? [];
                list.push(refreshedTicket);
                acceptedByProject.set(refreshedTicket.projectId, list);
              }
            } else if ((d.kind === "attach" || d.kind === "stop" || d.kind === "update_deps") && res.ticketId) {
              if (d.projectId) affectedProjectIds.add(d.projectId);
              host.projectTicketState(res.ticketId);
            }
          }

          const allAcceptedTickets = Array.from(acceptedByProject.values()).flat();
          if (allAcceptedTickets.length > 0) {
            const globalCapsuleId =
              host.state.activeGlobalCapsuleId ??
              insertGlobalDispatchMessage(host.deps.db, {
                role: "dispatcher",
                kind: "progress_capsule",
                contentMd: `跨项目已派发 ${allAcceptedTickets.length} 项工单`,
                status: "sent",
                targetProjectIds: Array.from(acceptedByProject.keys()),
                payload: {
                  originScope: "studio_global",
                  jobs: [],
                },
              });
            host.state.activeGlobalCapsuleId = globalCapsuleId;

            for (const [projId, projTickets] of acceptedByProject.entries()) {
              host.ensureThreadRow(projId);
              const projCapsuleId = host.ensureProgressCapsule(projId, projTickets, {
                originScope: "studio_global",
                globalCapsuleMessageId: globalCapsuleId,
              });
              for (const t of projTickets) {
                host.state.ticketCapsuleMap.set(t.id, projCapsuleId);
                host.engine.setTicketCapsuleId(t.id, projCapsuleId);
                host.engine.setTicketGlobalCapsuleId(t.id, globalCapsuleId);
                recordExecutionEvent(host.deps.db, {
                  projectId: projId,
                  capsuleMessageId: projCapsuleId,
                  jobId: t.id,
                  kind: "worker_queued",
                  fromNodeId: "coordinator",
                  toNodeId: `worker:${t.id}`,
                  actorRole: t.roleLabel,
                  agentId: t.providerId,
                  modelId: t.modelId,
                  effectiveModelLabel: t.modelId || "默认模型",
                  modelTier: t.modelTier ?? "t2",
                  title: `通用调度派单：${t.title}`,
                  detailMd: (t.producerVerbatim || t.mandate).slice(0, 320),
                  status: "queued",
                });
                host.syncTicketProjection(t.id);
              }
              host.refreshCapsuleMessage(projCapsuleId, projId);
            }

            refreshGlobalCapsuleMessage(
              host.deps.db,
              host.engine,
              host.state.activityTracker,
              host.state.recoveryTracker,
              projectNameById,
              globalCapsuleId,
            );
          }

          if (replyText?.trim()) {
            insertGlobalDispatchMessage(host.deps.db, {
              role: "dispatcher",
              kind: "text",
              contentMd: replyText.trim(),
              status: "sent",
              targetProjectIds: Array.from(affectedProjectIds),
              payload: {},
            });
          }

          for (const pid of affectedProjectIds) {
            host.syncProjectThreadState(pid);
            host.deps.onBroadcastDispatchUpdated?.(pid);
          }
          if (allAcceptedTickets.length > 0) {
            host.effects.kick();
          }
          host.syncGlobalThreadState();
          host.deps.onBroadcastStudioDispatchUpdated?.(Array.from(affectedProjectIds));
        },
        onGlobalCoordAskUser: ({ question, options, kind, allowedProjectIds }) => {
          host.state.globalCoordTurnActed = true;
          supersedePendingGlobalDecisionCards(host.deps.db, {
            onlyStandaloneCoordinatorCards: true,
            excludeMessageIds: host.state.globalTurnCreatedDecisionIds,
            reason: "已被更新的通用调度确认替代",
          });
          let resolvedOptions = options;
          if (kind === "project_disambiguation" && resolvedOptions.length === 0) {
            const accessible = host.deps.projectService
              .listProjects()
              .filter((p) => !allowedProjectIds || allowedProjectIds.has(p.id))
              .slice(0, 8)
              .map((p) => p.name);
            resolvedOptions = [...accessible, "新建一个独立项目来承接"];
          } else if (resolvedOptions.length === 0) {
            resolvedOptions = ["确认并派单执行", "我再补充具体要求"];
          }
          const messageId = insertGlobalDispatchMessage(host.deps.db, {
            role: "dispatcher",
            kind: "decision_card",
            contentMd: question,
            status: "pending_decision",
            payload: {
              decisionKind: kind ?? "clarification",
              title:
                kind === "project_disambiguation"
                  ? "请确认目标项目"
                  : "通用调度需要你的确认",
              question,
              options: resolvedOptions.map((label, idx) => ({
                id: `opt_${idx + 1}`,
                label,
              })),
            },
          });
          host.state.globalTurnCreatedDecisionIds.add(messageId);
          host.syncGlobalThreadState();
          host.deps.onBroadcastStudioDispatchUpdated?.([]);
          return { messageId };
        },
        onGlobalCoordReply: ({ text }) => {
          host.state.globalCoordTurnActed = true;
          supersedePendingGlobalDecisionCards(host.deps.db, {
            onlyStandaloneCoordinatorCards: true,
            excludeMessageIds: host.state.globalTurnCreatedDecisionIds,
            reason: "已由后续通用调度处理",
          });
          insertGlobalDispatchMessage(host.deps.db, {
            role: "dispatcher",
            kind: "text",
            contentMd: text,
            status: "sent",
            payload: {},
          });
          host.syncGlobalThreadState();
          host.deps.onBroadcastStudioDispatchUpdated?.([]);
        },
        onGlobalCoordCreateProject: async (input) => {
          const needsConfirm =
            Boolean(input.localPath?.trim()) || input.requireConfirmation === true;
          if (needsConfirm) {
            const summaryLines = [
              `拟创建项目「${input.name}」（引擎：${input.engineType ?? "web"}${input.genre ? `，品类：${input.genre}` : ""}）`,
              input.localPath?.trim()
                ? `绑定本地目录：${input.localPath.trim()}`
                : "创建位置：工作室受管游戏目录",
              `立项描述：${input.idea}`,
            ];
            const question = summaryLines.join("\n");
            const askAudit = auditCoordinatorBoundary({
              channel: "global_coord_ask_user",
              text: question,
              producerTexts: input.triggerId
                ? host.deps.db
                    .prepare(
                      "SELECT content_md FROM studio_dispatch_messages WHERE id = ? AND role = 'user' LIMIT 1",
                    )
                    .all(input.triggerId)
                    .map((r) => String((r as { content_md?: string }).content_md ?? ""))
                : undefined,
            });
            if (!askAudit.allowed) {
              throw new Error(formatCoordinatorBoundaryRejection(askAudit));
            }
            supersedePendingGlobalDecisionCards(host.deps.db, {
              onlyStandaloneCoordinatorCards: true,
              excludeMessageIds: host.state.globalTurnCreatedDecisionIds,
              reason: "已被更新的项目创建确认替代",
            });
            const messageId = insertGlobalDispatchMessage(host.deps.db, {
              role: "dispatcher",
              kind: "decision_card",
              contentMd: question,
              status: "pending_decision",
              payload: {
                decisionKind: "create_project_confirm",
                title: `确认创建项目：${input.name}`,
                question,
                projectDraft: {
                  name: input.name,
                  idea: input.idea,
                  engineType: input.engineType ?? "web",
                  ...(input.genre ? { genre: input.genre } : {}),
                  ...(input.artStyle ? { artStyle: input.artStyle } : {}),
                  ...(input.localPath?.trim()
                    ? { localPath: input.localPath.trim() }
                    : {}),
                  autoStart: input.autoStart === true,
                },
                options: [
                  { id: "confirm_create", label: "确认创建项目" },
                  { id: "cancel_create", label: "取消，我再调整参数" },
                ],
              },
            });
            host.state.globalTurnCreatedDecisionIds.add(messageId);
            host.state.globalCoordTurnActed = true;
            host.syncGlobalThreadState();
            host.deps.onBroadcastStudioDispatchUpdated?.([]);
            return {
              created: false,
              needsConfirmation: true,
              messageId,
              nextStep: "已向制作人发送项目创建确认卡，请立即结束本轮等待确认。",
            };
          }

          const created = await host.createProjectForGlobalCoordinator(
            input,
            input.authorUserId ?? null,
          );
          supersedePendingGlobalDecisionCards(host.deps.db, {
            onlyStandaloneCoordinatorCards: true,
            excludeMessageIds: host.state.globalTurnCreatedDecisionIds,
            reason: "已完成项目创建",
          });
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
          host.state.globalCoordTurnActed = true;
          host.syncProjectThreadState(created.projectId);
          host.syncGlobalThreadState();
          host.deps.onBroadcastDispatchUpdated?.(created.projectId);
          host.deps.onBroadcastStudioDispatchUpdated?.([created.projectId]);
          return {
            created: true,
            projectId: created.projectId,
            slug: created.slug,
            name: created.name,
            engineType: created.engineType,
            workspacePath: created.workspacePath,
            autoStarted: created.autoStarted,
            nextStep: `项目「${created.name}」（projectId=${created.projectId}）已就绪。如需立即在该项目下派发子 Worker，可直接调用 global_coord_route(accept, projectId="${created.projectId}")；否则可直接结束本轮。`,
          };
        },
        onGlobalCoordUpdateProjectStatus: ({ projectId, status }) => {
          host.state.globalCoordTurnActed = true;
          const existing = host.deps.projectService.requireProjectById(projectId);
          const updated = host.deps.projectService.setStatus(projectId, status);
          host.syncProjectThreadState(projectId);
          host.syncGlobalThreadState();
          host.deps.onBroadcastDispatchUpdated?.(projectId);
          host.deps.onBroadcastStudioDispatchUpdated?.([projectId]);
          return {
            ok: true,
            projectId: updated.id,
            name: updated.name,
            previousStatus: existing.status,
            status: updated.status,
          };
        },
        onGlobalCoordGetStudioHealth: async ({ allowedProjectIds }) => {
          const visibleProjects = host.deps.projectService
            .listProjects()
            .filter((p) => !allowedProjectIds || allowedProjectIds.has(p.id));
          const allTickets = host.engine.listAllTickets({ allowedProjectIds });
          const queuedTicketsCount = allTickets.filter(
            (t) => t.status === "queued",
          ).length;
          const runningTicketsCount = allTickets.filter(
            (t) =>
              t.status === "running" ||
              t.status === "ready_to_merge" ||
              t.status === "merging",
          ).length;
          const globalPendingCount = Number(
            (
              host.deps.db
                .prepare(
                  "SELECT COUNT(*) AS cnt FROM studio_dispatch_messages WHERE kind = 'decision_card' AND status = 'pending_decision'",
                )
                .get() as { cnt: number }
            ).cnt,
          );
          let projectPendingCount = 0;
          if (visibleProjects.length > 0) {
            const placeholders = visibleProjects.map(() => "?").join(", ");
            projectPendingCount = Number(
              (
                host.deps.db
                  .prepare(
                    `SELECT COUNT(*) AS cnt FROM dispatch_messages
                     WHERE project_id IN (${placeholders}) AND kind = 'decision_card' AND status = 'pending_decision'`,
                  )
                  .get(...visibleProjects.map((p) => p.id)) as { cnt: number }
              ).cnt,
            );
          }
          const providers =
            host.driver.getCachedProviders?.() ??
            (await host.driver.listProviders(false).catch(() => []));
          return {
            workerSlots: {
              used: host.slots.activeCount(),
              max: host.slots.getMaxSlots(),
              queued: queuedTicketsCount,
              runningTickets: runningTicketsCount,
            },
            providers: providers.map((p) => ({
              id: p.id,
              displayName: p.displayName,
              available: p.available,
              defaultModelId: p.defaultModelId ?? null,
              modelsCount: p.models?.length ?? 0,
            })),
            quotaCooldowns: host.quotaCooldowns.listActiveCooldowns(),
            pendingDecisionsCount: globalPendingCount + projectPendingCount,
            projectCount: visibleProjects.length,
            activeProjectCount: visibleProjects.filter((p) => p.status === "active")
              .length,
          };
        },
        onGlobalCoordListCapabilities: ({ projectId, category, limit }) => {
          const rawSkills = host.deps.skillService
            ? host.deps.skillService.listSkillsForProject(projectId)
            : [];
          const scoped = projectId
            ? rawSkills
            : rawSkills.filter((s) => s.scope === "studio");
          const filtered = scoped.filter(
            (s) =>
              s.status === "active" &&
              (!category || s.category === category),
          );
          const capLimit = limit ?? 40;
          return {
            capabilities: filtered.slice(0, capLimit).map((s) => ({
              id: s.id,
              slug: s.slug,
              name: s.name,
              scope: s.scope,
              category: s.category,
              description: s.description,
              engines: s.engines ?? [],
              taskTypes: s.taskTypes ?? [],
            })),
          };
        },
        onGlobalCoordGetTicketReport: ({ projectId, ticketId }) => {
          const ticket = host.engine.getTicket(ticketId);
          if (!ticket || ticket.projectId !== projectId) {
            throw new Error(
              `Ticket '${ticketId}' not found in project '${projectId}'`,
            );
          }
          try {
            const report = host.taskReports.getTaskReport(
              projectId,
              ticketId,
              host.resolveProjectRoot(projectId),
            );
            return {
              taskId: report.taskId,
              projectId: report.projectId,
              title: report.title,
              roleLabel: report.roleLabel,
              status: report.status,
              executiveSummary: report.executiveSummary,
              outcome: report.outcome,
              decisionsCount: report.decisions.length,
              technicalChoicesCount: report.technicalChoices.length,
              completenessScore: report.completeness.score,
              updatedAt: report.updatedAt,
            };
          } catch {
            return {
              taskId: ticket.id,
              projectId: ticket.projectId,
              title: ticket.title,
              roleLabel: ticket.roleLabel,
              status: ticket.status,
              executiveSummary:
                ticket.latestReport?.taskReport?.executiveSummary ??
                ticket.latestReport?.summary ??
                ticket.retainedReason ??
                "",
              outcome: ticket.latestReport?.taskReport?.outcome ?? null,
              decisionsCount:
                ticket.latestReport?.taskReport?.decisions?.length ?? 0,
              technicalChoicesCount:
                ticket.latestReport?.taskReport?.technicalChoices?.length ?? 0,
              completenessScore: 0,
              updatedAt: ticket.updatedAt,
            };
          }
        },
        onGlobalCoordRetryTicket: async ({ projectId, ticketId }) => {
          host.state.globalCoordTurnActed = true;
          await host.retryTicket(projectId, ticketId);
          host.syncGlobalThreadState();
          host.deps.onBroadcastStudioDispatchUpdated?.([projectId]);
          return {
            ok: true,
            ticketId,
            projectId,
            status: "queued",
          };
        },
        onGlobalCoordRequestStatus: async ({ ticketId }) => {
          return host.requestWorkerStatus(ticketId);
        },
        onGlobalCoordListMemberTemplates: ({ projectId, kind, category }) => {
          if (!host.state.projectTeamOrchestrator) {
            throw new Error("Project team orchestrator is not configured");
          }
          return host.state.projectTeamOrchestrator.listTemplates({
            projectId,
            kind,
            category,
          });
        },
        onGlobalCoordAddProjectMember: (input) => {
          if (!host.state.projectTeamOrchestrator) {
            throw new Error("Project team orchestrator is not configured");
          }
          const result = host.state.projectTeamOrchestrator.addProjectMember({
            projectId: input.projectId,
            templateIdOrSlug: input.templateIdOrSlug,
            displayName: input.displayName,
            title: input.title,
            orgRole: input.orgRole,
            reportsToMemberId: input.reportsToMemberId,
            avatar: input.avatar,
            authorUserId: input.authorUserId ?? null,
          });
          host.state.globalCoordTurnActed = true;
          host.deps.onBroadcastDispatchUpdated?.(input.projectId);
          return result;
        },
        onGlobalCoordBootstrapTeam: (input) => {
          if (!host.state.projectTeamOrchestrator) {
            throw new Error("Project team orchestrator is not configured");
          }
          const result = host.state.projectTeamOrchestrator.bootstrapTeam({
            projectId: input.projectId,
            orgTemplateSlug: input.orgTemplateSlug,
            members: input.members,
            authorUserId: input.authorUserId ?? null,
          });
          host.state.globalCoordTurnActed = true;
          host.deps.onBroadcastDispatchUpdated?.(input.projectId);
          return result;
        },
        onCoordRequestStatus: async ({ ticketId }) => {
          return host.requestWorkerStatus(ticketId);
        },
        onWorkerReport: async ({ projectId, ticketId, state, summary, humanAction, taskReport }) => {
          const t = host.engine.getTicket(ticketId);
          host.workerStreams.settleRunningToolCalls({
            projectId,
            ticketId,
            assignmentId: t?.activeAssignmentId ?? null,
            status: "completed",
            toolNameHint: "worker_report",
            onlyLatestMatching: true,
            liveActivity: host.state.activityTracker.get(ticketId),
          });
          if (state === "ready" || state === "failed" || state === "dropped") {
            host.workerStreams.flushActiveTurn(
              projectId,
              ticketId,
              t?.activeAssignmentId ?? null,
              null,
              null,
              { settleRunningToolsAs: state === "ready" ? "completed" : "failed" },
            );
          }
          if (taskReport) {
            try {
              const activeLease = t?.workspaceId
                ? host.workspaceManager.getLease(t.workspaceId)
                : host.workspaceManager.getActiveLeaseForTicket(ticketId);
              const isReadOnlyReport =
                t?.accessMode === "readonly" ||
                t?.requestedWorkspaceMode === "shared_readonly" ||
                activeLease?.accessMode === "readonly";
              const reportsDirOverride = isReadOnlyReport
                ? activeLease?.runtimeEnv.reportsDir ??
                  host.workspaceManager.resolveWorkerRuntimeEnv(projectId, ticketId).reportsDir
                : null;
              host.taskReports.upsertTaskReport({
                projectId,
                taskId: ticketId,
                payload: {
                  ...taskReport,
                  executiveSummary:
                    taskReport.executiveSummary?.trim() || summary.trim().slice(0, 1000),
                },
                source: "structured",
                title: t?.title,
                roleLabel: t?.roleLabel,
                taskType: t?.taskType,
                sourceSessionId: ticketId,
                initiatorMemberId: t?.initiatorMemberId ?? t?.ownerMemberId ?? null,
                workItemId: t?.itemId ?? null,
                workspaceRoot: host.resolveProjectRoot(projectId),
                worktreePath: t?.worktreePath ?? null,
                ...(reportsDirOverride ? { reportsDirOverride } : {}),
              });
            } catch {
              // 报告快照落盘异常不应阻塞主调度流程
            }
          }
          const capId = host.getTicketCapsuleId(ticketId);
          if (summary.trim()) {
            const reportSubject = humanAction?.trim()
              ? "question"
              : state === "progress"
                ? "progress"
                : state;
            host.workerStreams.recordProgressReport({
              projectId,
              ticketId,
              assignmentId: t?.activeAssignmentId ?? null,
              subject: reportSubject,
              body: humanAction?.trim()
                ? `${summary.trim()}\n\n> 需要确认：${humanAction.trim()}`
                : summary.trim(),
              liveActivity: host.state.activityTracker.get(ticketId),
            });
            if (state === "progress") {
              host.appendWorkerLiveLog(ticketId, {
                role: "assistant",
                subject: humanAction?.trim() ? "question" : "progress",
                body: summary.trim().slice(0, 600),
                createdAt: Date.now(),
              });
            }
          }

          if (humanAction?.trim()) {
            host.telemetryTracker.transitionPhase(ticketId, "waiting_user_approval", {
              projectId,
              workItemId: t?.itemId ?? null,
              missionId: t?.missionId ?? null,
              waitingReason: redactSensitiveText(humanAction.trim()).slice(0, 300),
            });
            supersedePendingDecisionCards(host.deps.db, projectId, {
              ticketId,
              reason: "已被更新的工单确认替代",
            });
            host.state.activityTracker.onWaitingHuman(ticketId);
            host.scheduleWaitingHumanHibernation(ticketId);
            recordExecutionEvent(host.deps.db, {
              projectId,
              capsuleMessageId: capId,
              jobId: ticketId,
              kind: "worker_question",
              fromNodeId: `worker:${ticketId}`,
              toNodeId: "coordinator",
              actorRole: t?.roleLabel ?? "开发",
              agentId: t?.providerId ?? "antigravity",
              modelId: t?.modelId ?? null,
              effectiveModelLabel: t?.modelId || "默认模型",
              title: "子代理发起确认",
              detailMd: humanAction.trim().slice(0, 320),
              status: "needs_input",
            });
            const normalizedCard = normalizeProductDecisionCard({
              question: humanAction.trim(),
              options: ["确认并继续执行", "我补充具体要求"],
            });
            const decisionOptions = normalizedCard.options.map((label, idx) => ({
              id: `opt_${idx + 1}`,
              label,
            }));
            const projectDecisionMsgId = host.insertDispatchMessage(projectId, {
              role: "dispatcher",
              kind: "decision_card",
              contentMd: normalizedCard.question,
              status: "pending_decision",
              payload: {
                ticketId,
                workerJobId: ticketId,
                title: `工单 ${ticketId} 需要你的决策`,
                question: normalizedCard.question,
                ...(normalizedCard.truncatedCount > 0
                  ? { truncatedCount: normalizedCard.truncatedCount }
                  : {}),
                options: decisionOptions,
              },
            });
            if (t && (t.missionId || t.ownerMemberId)) {
              try {
                upsertStructuredCardMessageInDb(
                  host.deps.db,
                  {
                    projectId,
                    missionId: t.missionId ?? null,
                    ownerMemberId: t.ownerMemberId ?? null,
                    workItemId: t.itemId ?? null,
                    cardKind: "decision_card",
                    subject: `工单 ${ticketId} 需要你的决策`,
                    bodyMd: normalizedCard.question,
                    payload: {
                      ticketId,
                      workerJobId: ticketId,
                      title: `工单 ${ticketId} 需要你的决策`,
                      question: normalizedCard.question,
                      cardStatus: "pending_decision",
                      ...(normalizedCard.truncatedCount > 0
                        ? { truncatedCount: normalizedCard.truncatedCount }
                        : {}),
                      options: decisionOptions,
                    },
                    idempotencyKey: `card:decision_card:${projectDecisionMsgId}`,
                    sourceDispatchMessageId: projectDecisionMsgId,
                    onDuplicate: "update",
                  },
                  { onCardPersisted: (ev) => notifyStructuredCardPersisted(host, ev) },
                );
              } catch {
                // Non-fatal: never block worker_report flow
              }
            }
            if (t?.originScope === "studio_global") {
              const projName =
                host.deps.projectService.getProjectById(projectId)?.name ??
                projectId;
              mirrorProjectDecisionCardToGlobal(host.deps.db, {
                projectId,
                projectName: projName,
                projectMessageId: projectDecisionMsgId,
                ticketId,
                title: `工单 ${ticketId} 需要你的决策`,
                question: normalizedCard.question,
                options: normalizedCard.options.map((label, idx) => ({
                  id: `opt_${idx + 1}`,
                  label,
                })),
              });
            }
          } else if (state === "failed" || state === "blocked") {
            const safeSummary = redactSensitiveText(summary);
            host.telemetryTracker.transitionPhase(
              ticketId,
              state === "failed" ? "failed" : "waiting_user_approval",
              {
                projectId,
                workItemId: t?.itemId ?? null,
                missionId: t?.missionId ?? null,
                errorSummary: state === "failed" ? safeSummary.slice(0, 500) : null,
                waitingReason: state === "blocked" ? safeSummary.slice(0, 300) : null,
              },
            );
            supersedePendingDecisionCards(host.deps.db, projectId, {
              ticketId,
              reason: "关联工单已受阻或失败",
            });
            host.clearWaitingHumanTimer(ticketId);
            host.state.activityTracker.clear(ticketId);
            host.state.recoveryTracker.clear(ticketId);
            host.recordTerminalFailureArtifacts(
              projectId,
              ticketId,
              t ?? null,
              state,
              safeSummary,
              state === "failed" ? "worker_report" : "blocked",
            );
            cleanupTicketRuntimeState(host, ticketId, { reason: "fail", projectId });
          } else if (state === "dropped") {
            host.telemetryTracker.transitionPhase(ticketId, "canceled", {
              projectId,
              workItemId: t?.itemId ?? null,
              missionId: t?.missionId ?? null,
            });
            supersedePendingDecisionCards(host.deps.db, projectId, {
              ticketId,
              reason: "关联工单已取消",
            });
            host.clearWaitingHumanTimer(ticketId);
            host.state.activityTracker.clear(ticketId);
            cleanupTicketRuntimeState(host, ticketId, { reason: "stop", projectId });
          } else if (state === "ready") {
            supersedePendingDecisionCards(host.deps.db, projectId, {
              ticketId,
              reason: "关联工单已完成",
            });
            host.clearWaitingHumanTimer(ticketId);
            host.state.activityTracker.clear(ticketId);
            host.state.recoveryTracker.clear(ticketId);
            if (t?.status === "merged") {
              const lease = t.workspaceId
                ? host.workspaceManager.getLease(t.workspaceId)
                : host.workspaceManager.getActiveLeaseForTicket(ticketId);
              if (lease?.mode === "shared_readonly") {
                try {
                  await host.workspaceManager.verifyReadOnlyLeaseIntegrity(lease.workspaceId);
                } catch {
                  // Integrity check violations are logged by WorkspaceManager
                }
                host.workspaceManager.releaseLeaseLock(lease.workspaceId);
              }
              host.telemetryTracker.transitionPhase(ticketId, "completed", {
                projectId,
                workItemId: t.itemId ?? null,
                missionId: t.missionId ?? null,
                workspaceMode: mapLegacyWorkspaceMode(
                  t.requestedWorkspaceMode ?? t.workspaceMode,
                ),
              });
              await host.finalizeSerialMergedTicket(projectId, t, summary);
              cleanupTicketRuntimeState(host, ticketId, { reason: "complete", projectId });
            }
          } else {
            supersedePendingDecisionCards(host.deps.db, projectId, {
              ticketId,
              reason: "关联工单已继续推进",
            });
          }
          host.projectTicketState(ticketId);
        },
        onWorkerInputsRead: ({ projectId, ticketId, triggerIds }) => {
          host.workerStreams.updateDeliveryStatusByTriggers(
            projectId,
            ticketId,
            triggerIds,
            "read",
          );
        },
        onWorkerHandback: ({ projectId, ticketId, triggerId, reason }) => {
          host.insertDispatchMessage(projectId, {
            role: "system",
            kind: "text",
            contentMd: `工单 ${ticketId} 已将消息 ${triggerId} 退回总控重派：${reason}`,
            status: "sent",
            payload: { ticketId, triggerId, handback: true },
          });
          host.projectTicketState(ticketId);
        },
        onWorkerRequestMerge: async ({ projectId, ticketId, summary, verificationEvidence, taskReport }) => {
          host.clearWaitingHumanTimer(ticketId);
          host.state.activityTracker.clear(ticketId);
          host.state.recoveryTracker.clear(ticketId);
          const t = host.engine.getTicket(ticketId);
          host.workerStreams.settleRunningToolCalls({
            projectId,
            ticketId,
            assignmentId: t?.activeAssignmentId ?? null,
            status: "completed",
            toolNameHint: "worker_request_merge",
            onlyLatestMatching: true,
          });
          host.workerStreams.flushActiveTurn(
            projectId,
            ticketId,
            t?.activeAssignmentId ?? null,
            null,
            null,
            { settleRunningToolsAs: "completed" },
          );
          if (taskReport) {
            try {
              const activeLease = t?.workspaceId
                ? host.workspaceManager.getLease(t.workspaceId)
                : host.workspaceManager.getActiveLeaseForTicket(ticketId);
              const isReadOnlyReport =
                t?.accessMode === "readonly" ||
                t?.requestedWorkspaceMode === "shared_readonly" ||
                activeLease?.accessMode === "readonly";
              const reportsDirOverride = isReadOnlyReport
                ? activeLease?.runtimeEnv.reportsDir ??
                  host.workspaceManager.resolveWorkerRuntimeEnv(projectId, ticketId).reportsDir
                : null;
              host.taskReports.upsertTaskReport({
                projectId,
                taskId: ticketId,
                payload: {
                  ...taskReport,
                  executiveSummary:
                    taskReport.executiveSummary?.trim() || summary.trim().slice(0, 1000),
                  outcome: {
                    ...taskReport.outcome,
                    verification:
                      taskReport.outcome?.verification?.trim() ||
                      verificationEvidence?.trim() ||
                      "",
                  },
                },
                source: "structured",
                title: t?.title,
                roleLabel: t?.roleLabel,
                taskType: t?.taskType,
                sourceSessionId: ticketId,
                initiatorMemberId: t?.initiatorMemberId ?? t?.ownerMemberId ?? null,
                workItemId: t?.itemId ?? null,
                workspaceRoot: host.resolveProjectRoot(projectId),
                worktreePath: t?.worktreePath ?? null,
                ...(reportsDirOverride ? { reportsDirOverride } : {}),
              });
            } catch {
              // 报告快照落盘异常不应阻塞合入队列
            }
          }
          if (t?.status === "merged") {
            await host.finalizeSerialMergedTicket(projectId, t, summary);
            cleanupTicketRuntimeState(host, ticketId, { reason: "complete", projectId });
          }
          host.projectTicketState(ticketId);
        },
        onWorkerConsultPeer: (input) => host.handleWorkerConsultPeer(input),
        onWorkerRequestReview: (input) =>
          host.handleWorkerRequestReview({ ...input, automaticPreMerge: false }),
        onWorkerDelegateStage: (input) => host.handleWorkerDelegateStage(input),
        onIntegratorResolved: ({ ticketId, summary, conflictCategory }) => {
          const resolve = host.state.pendingIntegrators.get(ticketId);
          if (resolve) {
            host.state.pendingIntegrators.delete(ticketId);
            resolve({
              resolved: true,
              summary,
              ...(conflictCategory === "non_functional"
                ? { conflictType: "non_functional" }
                : {}),
            });
          }
        },
        onIntegratorEscalate: ({
          ticketId,
          reason,
          conflictType,
          functionalConflictPoints,
          attemptedSteps,
          recommendedAction,
        }) => {
          const resolve = host.state.pendingIntegrators.get(ticketId);
          if (resolve) {
            host.state.pendingIntegrators.delete(ticketId);
            resolve({
              resolved: false,
              summary: reason,
              ...(conflictType ? { conflictType } : {}),
              ...(functionalConflictPoints ? { functionalConflictPoints } : {}),
              ...(attemptedSteps ? { attemptedSteps } : {}),
              ...(recommendedAction ? { recommendedAction } : {}),
            });
          }
        },
        onValidateDispatchTargetAndTags: (input) =>
          host.validateDispatchTargetAndTags(input),
  };
}
