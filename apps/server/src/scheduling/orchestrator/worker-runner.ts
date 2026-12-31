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
  deriveExecutionPhaseFromLegacy,
  isActivelyExecutingPhase,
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
  type FileAccessMode,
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
import {
  createTraceId,
  getCurrentDiagContext,
  getDefaultLocalDiagnosticLogger,
  runWithDiagContext,
} from "../../diagnostics/index.js";
import { buildWorkerToolsForSession } from "../mcp-gateway/tool-schemas.js";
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
  WORKER_READONLY_SANDBOX_POLICY,
  WORKER_SANDBOX_POLICY,
  resolveMcpServerName,
  type AgentRuntimeDriver,
  type DiscoveredProviderInfo,
  type DriverSessionHandle,
  type DriverUpdateEvent,
  type DriverUsageMetrics,
  type PromptImageInput,
  type RuntimeStatus,
  type WorkerRuntimeEnvSpec,
} from "../runtime-driver.js";
import { markProviderAuthDirty } from "../preflight-checker.js";
import type {
  WorkspaceLeaseRecord,
  WorkspaceProgressEvent,
} from "../workspace/index.js";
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
import { SchedulingEngine, isReadOnlyNonCodingTicket } from "../scheduling-engine.js";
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


const DEFAULT_STOP_SESSION_TIMEOUT_MS = 5_000;
const MAX_REVIEW_GRACE_SESSIONS = 16;

function readNonNegativeInt(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num);
}

function readNonNegativeNum(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return num;
}

function refreshMissionUsageTotalsBestEffort(
  db: Database.Database,
  missionId: string,
): void {
  try {
    const coordRow = db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN total_tokens > 0 THEN total_tokens ELSE input_tokens + output_tokens END), 0) AS coord_tokens,
           COALESCE(SUM(cached_input_tokens), 0) AS coord_cached_tokens,
           COALESCE(SUM(estimated_cost_usd), 0) AS coord_cost_usd
         FROM bot_turns
         WHERE mission_id = ?
           AND status NOT IN ('held', 'canceled')`,
      )
      .get(missionId) as {
      coord_tokens: number;
      coord_cached_tokens: number;
      coord_cost_usd: number;
    } | undefined;
    if (!coordRow) return;

    const ticketUsageRows = db
      .prepare(
        `SELECT owj.input_tokens AS job_input_tokens,
                owj.cached_tokens AS job_cached_tokens,
                owj.output_tokens AS job_output_tokens,
                owj.cost_usd AS job_cost_usd
         FROM scheduling_tickets st
         LEFT JOIN orca_worker_jobs owj ON owj.id = st.id
         WHERE st.mission_id = ?`,
      )
      .all(missionId) as Array<{
      job_input_tokens: number | null;
      job_cached_tokens: number | null;
      job_output_tokens: number | null;
      job_cost_usd: number | null;
    }>;

    let workerTokens = 0;
    let workerCachedTokens = 0;
    let workerCostUsd = 0;
    for (const row of ticketUsageRows) {
      workerTokens +=
        readNonNegativeInt(row.job_input_tokens) +
        readNonNegativeInt(row.job_cached_tokens) +
        readNonNegativeInt(row.job_output_tokens);
      workerCachedTokens += readNonNegativeInt(row.job_cached_tokens);
      workerCostUsd += readNonNegativeNum(row.job_cost_usd);
    }

    const totalCoordTokens = readNonNegativeInt(coordRow.coord_tokens);
    const totalCachedTokens = readNonNegativeInt(coordRow.coord_cached_tokens) + workerCachedTokens;
    const totalCostUsd = Number(
      (readNonNegativeNum(coordRow.coord_cost_usd) + workerCostUsd).toFixed(6),
    );
    db.prepare(
      `UPDATE supervisor_missions
       SET total_coord_tokens = ?,
           total_worker_tokens = ?,
           total_cached_tokens = ?,
           total_cost_usd = ?,
           updated_at = ?
       WHERE id = ?`,
    ).run(totalCoordTokens, workerTokens, totalCachedTokens, totalCostUsd, Date.now(), missionId);
  } catch {
    // 兼容精简测试 schema 或未创建 supervisor_missions 的情况
  }
}

export function recordWorkerTurnUsage(
  host: Pick<OrchestratorHost, "deps">,
  ticket: Pick<SchedulingTicket, "id" | "projectId" | "missionId"> & {
    itemId?: string | null;
  },
  usage: DriverUsageMetrics | null,
  source: string,
): void {
  const inputTokens = readNonNegativeInt(usage?.inputTokens);
  const cachedInputTokens = readNonNegativeInt(usage?.cachedInputTokens);
  const outputTokens = readNonNegativeInt(usage?.outputTokens);
  const totalTokens =
    readNonNegativeInt(usage?.totalTokens) ||
    inputTokens + cachedInputTokens + outputTokens;
  const costUsd = readNonNegativeNum(usage?.costUsd);
  const hasRealUsage =
    Boolean(usage) && (inputTokens + cachedInputTokens + outputTokens > 0 || costUsd > 0);
  const now = Date.now();

  if (hasRealUsage && usage) {
    try {
      host.deps.db
        .prepare(
          `UPDATE orca_worker_jobs
           SET input_tokens = COALESCE(input_tokens, 0) + ?,
               cached_tokens = COALESCE(cached_tokens, 0) + ?,
               output_tokens = COALESCE(output_tokens, 0) + ?,
               cost_usd = COALESCE(cost_usd, 0) + ?,
               updated_at = ?
           WHERE id = ? AND project_id = ?`,
        )
        .run(
          inputTokens,
          cachedInputTokens,
          outputTokens,
          costUsd,
          now,
          ticket.id,
          ticket.projectId,
        );
    } catch {
      // 忽略精简 schema 缺列情况
    }
    if (ticket.missionId) {
      refreshMissionUsageTotalsBestEffort(host.deps.db, ticket.missionId);
    }
    logRuntimeEvent("info", "worker.usage", "usage_recorded", {
      projectId: ticket.projectId,
      workItemId: ticket.itemId ?? null,
      ticketId: ticket.id,
      missionId: ticket.missionId ?? null,
      source,
      inputTokens,
      cachedInputTokens,
      outputTokens,
      totalTokens,
      costUsd,
      usageSource: usage.usageSource,
      usageReported: true,
      layer: "worker",
    });
    return;
  }

  try {
    const row = host.deps.db
      .prepare(
        "SELECT latest_report_json FROM scheduling_tickets WHERE id = ? AND project_id = ? LIMIT 1",
      )
      .get(ticket.id, ticket.projectId) as { latest_report_json?: string | null } | undefined;
    if (row) {
      const existing = parseJsonObjectSafe(row.latest_report_json ?? null);
      // 仅在尚未记录过真实用量时标注 acp_unreported，避免覆盖先前回合的真实上报
      if (existing.usageReported !== true) {
        const nextReport = {
          ...existing,
          usageReported: false,
          usageSource: "acp_unreported",
        };
        host.deps.db
          .prepare(
            "UPDATE scheduling_tickets SET latest_report_json = ?, updated_at = ? WHERE id = ? AND project_id = ?",
          )
          .run(JSON.stringify(nextReport), now, ticket.id, ticket.projectId);
      }
    }
  } catch {
    // 忽略精简 schema 异常
  }
  logRuntimeEvent("info", "worker.usage", "usage_unreported", {
    projectId: ticket.projectId,
    workItemId: ticket.itemId ?? null,
    ticketId: ticket.id,
    missionId: ticket.missionId ?? null,
    source,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    costUsd: 0,
    usageReported: false,
    usageSource: "acp_unreported",
    layer: "worker",
  });
}

export interface ReviewGraceSessionEntry {
  ticketId: string;
  projectId: string;
  sessionId: string;
  workerToken: string;
  providerId: string;
  modelId: string | null;
  modelEffort: string | null;
  cwd: string;
  parkedAt: number;
  expiresAt: number;
}

const reviewGraceSessionPools = new WeakMap<
  OrchestratorHost,
  Map<string, ReviewGraceSessionEntry>
>();
const reviewGraceCloseHookedHosts = new WeakSet<OrchestratorHost>();

function reviewGraceTimerKey(ticketId: string): string {
  return `review_grace:${ticketId}`;
}

function getOrCreateReviewGracePool(
  host: OrchestratorHost,
): Map<string, ReviewGraceSessionEntry> {
  let pool = reviewGraceSessionPools.get(host);
  if (!pool) {
    pool = new Map();
    reviewGraceSessionPools.set(host, pool);
  }
  if (!reviewGraceCloseHookedHosts.has(host)) {
    reviewGraceCloseHookedHosts.add(host);
    const origClose = host.close.bind(host);
    host.close = async () => {
      await clearAllReviewGraceSessions(host);
      await origClose();
    };
  }
  return pool;
}

function clearReviewGraceTimer(host: OrchestratorHost, ticketId: string): void {
  const key = reviewGraceTimerKey(ticketId);
  const timer = host.state.waitingHumanTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    host.state.waitingHumanTimers.delete(key);
  }
}

export async function stopSessionWithTimeout(
  driver: Pick<AgentRuntimeDriver, "stopSession">,
  sessionId: string,
  timeoutMs = DEFAULT_STOP_SESSION_TIMEOUT_MS,
): Promise<{ timedOut: boolean }> {
  const clampedMs = Math.max(50, Math.round(timeoutMs));
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const stopPromise = Promise.resolve()
      .then(() => driver.stopSession(sessionId))
      .catch(() => undefined)
      .then(() => ({ timedOut: false }));
    const timeoutPromise = new Promise<{ timedOut: boolean }>((resolve) => {
      timer = setTimeout(() => resolve({ timedOut: true }), clampedMs);
      timer.unref?.();
    });
    return await Promise.race([stopPromise, timeoutPromise]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

function disposeReviewGraceEntry(
  host: OrchestratorHost,
  entry: ReviewGraceSessionEntry,
  opts: { clearQueuedStopEffect?: boolean } = {},
): Promise<{ timedOut: boolean }> {
  clearReviewGraceTimer(host, entry.ticketId);
  if (host.state.activeSessionTokens.get(entry.sessionId) === entry.workerToken) {
    host.state.activeSessionTokens.delete(entry.sessionId);
  }
  if (host.state.ticketActiveSessionId.get(entry.ticketId) === entry.sessionId) {
    host.state.ticketActiveSessionId.delete(entry.ticketId);
  }
  if (entry.workerToken) {
    host.mcpGateway.revokeToken(entry.workerToken);
  }
  if (opts.clearQueuedStopEffect !== false && host.deps.db.open) {
    try {
      host.deps.db
        .prepare(
          "DELETE FROM scheduling_effects WHERE kind = 'stop_session' AND effect_key = ?",
        )
        .run(entry.ticketId);
    } catch {
      // Non-fatal if database is closing
    }
  }
  return stopSessionWithTimeout(host.driver, entry.sessionId);
}

export function getReviewGraceSession(
  host: OrchestratorHost,
  ticketId: string,
): ReviewGraceSessionEntry | undefined {
  return reviewGraceSessionPools.get(host)?.get(ticketId);
}

export function listReviewGraceSessions(
  host: OrchestratorHost,
): ReviewGraceSessionEntry[] {
  const pool = reviewGraceSessionPools.get(host);
  return pool ? Array.from(pool.values()) : [];
}

export function parkReviewGraceSession(
  host: OrchestratorHost,
  entry: ReviewGraceSessionEntry,
  graceMs: number,
): void {
  const pool = getOrCreateReviewGracePool(host);
  const existing = pool.get(entry.ticketId);
  if (existing) {
    pool.delete(entry.ticketId);
    if (existing.sessionId !== entry.sessionId) {
      void disposeReviewGraceEntry(host, existing, { clearQueuedStopEffect: false });
    } else {
      clearReviewGraceTimer(host, entry.ticketId);
    }
  }

  while (pool.size >= MAX_REVIEW_GRACE_SESSIONS) {
    const oldestKey = pool.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = pool.get(oldestKey);
    pool.delete(oldestKey);
    if (oldest) {
      void disposeReviewGraceEntry(host, oldest);
    }
  }

  pool.set(entry.ticketId, entry);
  const waitMs = Math.max(1, Math.round(graceMs));
  const timer = setTimeout(() => {
    const curPool = reviewGraceSessionPools.get(host);
    const current = curPool?.get(entry.ticketId);
    if (!current || current !== entry) {
      return;
    }
    curPool!.delete(entry.ticketId);
    void disposeReviewGraceEntry(host, current);
  }, waitMs);
  timer.unref?.();
  host.state.waitingHumanTimers.set(reviewGraceTimerKey(entry.ticketId), timer);
}

export function claimReviewGraceSession(
  host: OrchestratorHost,
  ticketId: string,
): ReviewGraceSessionEntry | undefined {
  const pool = reviewGraceSessionPools.get(host);
  const entry = pool?.get(ticketId);
  if (!entry) return undefined;
  pool!.delete(ticketId);
  clearReviewGraceTimer(host, ticketId);
  return entry;
}

export async function releaseReviewGraceSession(
  host: OrchestratorHost,
  ticketId: string,
): Promise<boolean> {
  const entry = claimReviewGraceSession(host, ticketId);
  if (!entry) return false;
  await disposeReviewGraceEntry(host, entry);
  return true;
}

export async function clearAllReviewGraceSessions(
  host: OrchestratorHost,
): Promise<void> {
  const pool = reviewGraceSessionPools.get(host);
  if (!pool || pool.size === 0) return;
  const entries = Array.from(pool.values());
  pool.clear();
  await Promise.allSettled(
    entries.map((entry) => disposeReviewGraceEntry(host, entry)),
  );
}

const SERIAL_LEASE_BACKOFF_BASE_MS = 15_000;
const SERIAL_LEASE_BACKOFF_MAX_MS = 30_000;
const TERMINAL_STATUSES_FOR_PROBE = new Set([
  "merged",
  "stopped",
  "failed",
  "blocked",
  "merge_blocked",
  "canceled",
  "cancelled",
  "ready_to_merge",
  "merging",
]);

function removeSerialLeaseWaiter(
  host: OrchestratorHost,
  projectId: string,
  ticketId: string,
): void {
  const waiters = host.state.serialLeaseWaiters.get(projectId);
  if (!waiters) return;
  waiters.delete(ticketId);
  if (waiters.size === 0) {
    host.state.serialLeaseWaiters.delete(projectId);
  }
}

function deferForSerialSharedLease(
  host: OrchestratorHost,
  ticket: SchedulingTicket,
  assignmentId: string,
  waitingReason: string,
): never {
  let waiters = host.state.serialLeaseWaiters.get(ticket.projectId);
  if (!waiters) {
    waiters = new Map();
    host.state.serialLeaseWaiters.set(ticket.projectId, waiters);
  }
  const existing = waiters.get(ticket.id);
  const retries = (existing?.retries ?? 0) + 1;
  if (existing) {
    existing.retries = retries;
  } else {
    waiters.set(ticket.id, {
      effectKey: ticket.id,
      retries,
      enqueuedAt: Date.now(),
    });
  }
  const delayMs = Math.min(
    SERIAL_LEASE_BACKOFF_MAX_MS,
    SERIAL_LEASE_BACKOFF_BASE_MS * Math.pow(2, Math.min(retries - 1, 1)),
  );
  host.telemetryTracker.transitionPhase(ticket.id, "waiting_executor", {
    projectId: ticket.projectId,
    assignmentId,
    workItemId: ticket.itemId ?? null,
    missionId: ticket.missionId ?? null,
    waitingReason,
  });
  throw new EffectLaterError(delayMs, waitingReason);
}

export function onSerialLeaseReleased(
  host: OrchestratorHost,
  projectId: string,
): void {
  const waiters = host.state.serialLeaseWaiters.get(projectId);
  let wokeHead = false;
  if (waiters && waiters.size > 0) {
    for (const [waiterTicketId, entry] of Array.from(waiters.entries())) {
      waiters.delete(waiterTicketId);
      const t = host.engine.getTicket(waiterTicketId);
      if (
        !t ||
        t.archivedAt !== null ||
        t.endedAt != null ||
        t.status !== "queued"
      ) {
        continue;
      }
      if (host.effects.rescheduleDueNow("launch_assignment", entry.effectKey)) {
        wokeHead = true;
        break;
      }
    }
    if (waiters.size === 0) {
      host.state.serialLeaseWaiters.delete(projectId);
    }
  }
  if (!wokeHead) {
    host.effects.rescheduleMatchingDueNow(
      "launch_assignment",
      (p, meta) =>
        p.projectId === projectId &&
        Boolean(meta.lastError?.startsWith("serial_shared")),
      { limit: 1 },
    );
  }
  host.effects.rescheduleMatchingDueNow(
    "merge_ticket",
    (p, meta) =>
      p.projectId === projectId &&
      Boolean(meta.lastError?.startsWith("Waiting for active serial_shared")),
    { limit: 1 },
  );
  host.effects.kick();
}

export async function requestWorkerStatus(
  host: OrchestratorHost,
  ticketId: string,
): Promise<{
  asked: boolean;
  detail: string;
  reason?: string;
  latestReportAvailable?: boolean;
}> {
  const ticket = host.engine.getTicket(ticketId);
  if (!ticket) {
    return {
      asked: false,
      reason: "session_already_ended",
      detail: "Ticket not found",
      latestReportAvailable: false,
    };
  }
  const hasLatestReport = Boolean(ticket.latestReport);
  if (TERMINAL_STATUSES_FOR_PROBE.has(ticket.status) || ticket.endedAt != null) {
    return {
      asked: false,
      reason: "session_already_ended",
      detail: `Ticket status is ${ticket.status}`,
      latestReportAvailable: hasLatestReport,
    };
  }
  if (!ticket.activeAssignmentId) {
    return {
      asked: false,
      reason: "session_already_ended",
      detail: "No active assignment",
      latestReportAvailable: hasLatestReport,
    };
  }
  const asg = host.engine.getAssignment(ticket.activeAssignmentId);
  if (!asg?.driverSessionId || asg.status !== "running") {
    return {
      asked: false,
      reason: "session_already_ended",
      detail: `Assignment status is ${asg?.status ?? "none"}`,
      latestReportAvailable: hasLatestReport,
    };
  }
  if (host.driver.isSessionAlive && !host.driver.isSessionAlive(asg.driverSessionId)) {
    return {
      asked: false,
      reason: "session_already_ended",
      detail: "Driver session is no longer active",
      latestReportAvailable: hasLatestReport,
    };
  }
  const outputLanguage = host.readSettingsSnapshot().outputLanguage;
  let probeTimer: ReturnType<typeof setTimeout> | null = null;
  try {
    const promptPromise = host.driver.sendPrompt(
      asg.driverSessionId,
      [
        "请简短调用 `worker_report(state='progress', summary=...)` 汇报你当前的进度与下一步。",
        buildOutputLanguageReminder(outputLanguage),
      ].join("\n"),
    );
    const timeoutPromise = new Promise<"__probe_timeout__">((resolve) => {
      probeTimer = setTimeout(() => resolve("__probe_timeout__"), 5_000);
      probeTimer.unref?.();
    });
    const outcome = await Promise.race([promptPromise, timeoutPromise]);
    if (outcome === "__probe_timeout__") {
      // Suppress unhandled rejection from late-settling promptPromise
      void promptPromise.catch(() => undefined);
      const latest = host.engine.getTicket(ticketId);
      const ended = !latest || TERMINAL_STATUSES_FOR_PROBE.has(latest.status) || latest.endedAt != null;
      return {
        asked: false,
        reason: ended ? "session_already_ended" : "worker_turn_busy",
        detail: ended
          ? "Worker session ended during status check"
          : "Worker is actively executing; skipped blocking status probe",
        latestReportAvailable: Boolean(latest?.latestReport),
      };
    }
    return {
      asked: true,
      detail: "Status request sent to worker",
      latestReportAvailable: hasLatestReport,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const errCode = (err as { code?: unknown } | null)?.code;
    const isEndedStream =
      errCode === "ERR_STREAM_WRITE_AFTER_END" ||
      errCode === "ACP_SESSION_ENDED" ||
      /write after end|ERR_STREAM_WRITE_AFTER_END|ACP_SESSION_ENDED|not active|stdin unavailable|destroyed/i.test(
        errMsg,
      );
    const latest = host.engine.getTicket(ticketId);
    if (isEndedStream || !latest || TERMINAL_STATUSES_FOR_PROBE.has(latest.status) || latest.endedAt != null) {
      return {
        asked: false,
        reason: "session_already_ended",
        detail: "Worker session already ended",
        latestReportAvailable: Boolean(latest?.latestReport ?? ticket.latestReport),
      };
    }
    return {
      asked: false,
      reason: "probe_failed",
      detail: redactSensitiveText(errMsg).slice(0, 200),
      latestReportAvailable: Boolean(latest.latestReport),
    };
  } finally {
    if (probeTimer) clearTimeout(probeTimer);
  }
}

export function getWorkerLiveActivity(
  host: OrchestratorHost,
  ticketId: string): WorkerLiveActivity | null {
  return host.state.activityTracker.get(ticketId);
}

export type WorkerSendMode = "live" | "reopen_session" | "readonly";

export interface WorkerSendCapability {
  canSendMessage: boolean;
  cannotSendReason: string | null;
  sendMode: WorkerSendMode;
}

export function getWorkerSendCapability(
  host: OrchestratorHost,
  ticket: SchedulingTicket | null,
): WorkerSendCapability {
  if (!ticket) {
    return {
      canSendMessage: false,
      cannotSendReason: "未找到对应的 Worker 工单",
      sendMode: "readonly",
    };
  }
  if (ticket.archivedAt != null) {
    return {
      canSendMessage: false,
      cannotSendReason: "该任务已归档，恢复后可重新启动会话",
      sendMode: "readonly",
    };
  }
  if (ticket.status === "merging" || ticket.status === "ready_to_merge") {
    return {
      canSendMessage: false,
      cannotSendReason: "该 Worker 正在合入主干，合并完成后可继续发送消息迭代",
      sendMode: "readonly",
    };
  }
  if (
    ticket.status === "merged" ||
    ticket.status === "stopped" ||
    ticket.status === "failed" ||
    ticket.status === "blocked" ||
    ticket.status === "merge_blocked" ||
    ticket.endedAt != null
  ) {
    return {
      canSendMessage: true,
      cannotSendReason: null,
      sendMode: "reopen_session",
    };
  }
  return {
    canSendMessage: true,
    cannotSendReason: null,
    sendMode: "live",
  };
}

export function getWorkerSessionSummaries(
  host: OrchestratorHost,
  ticketId: string): WorkerSessionSummary[] {
  const ticket = host.engine.getTicket(ticketId);
  if (!ticket) return [];
  const assignments = host.engine.listAssignments(ticketId);
  const liveActivity = host.state.activityTracker.get(ticketId);
  const telemetry = host.telemetryTracker.getTelemetry(ticketId) ?? ticket.telemetry ?? null;
  const recovery = host.state.recoveryTracker.get(ticketId);
  const sendCap = host.getWorkerSendCapability(ticket);
  const latestAttemptNo = assignments.reduce((m, a) => Math.max(m, a.attemptNo), 0);
  const workspaceMode = mapLegacyWorkspaceMode(
    ticket.requestedWorkspaceMode ?? ticket.workspaceMode,
  );

  return assignments
    .map((asg): WorkerSessionSummary => {
      const derivedPhase = deriveExecutionPhaseFromLegacy({
        telemetry,
        ticketStatus: ticket.status,
        recoveryState: recovery?.state ?? null,
        retainedReason: ticket.retainedReason,
        lastError: asg.lastError,
        liveActivity,
        errorCategory: ticket.errorCategory ?? asg.errorCategory ?? null,
      });
      const isCurrentActive =
        ticket.archivedAt == null &&
        ticket.endedAt == null &&
        isActivelyExecutingPhase(derivedPhase) &&
        (ticket.activeAssignmentId === asg.id || asg.status === "running");
      const canSendForAssignment =
        sendCap.canSendMessage &&
        (isCurrentActive ||
          (sendCap.sendMode === "reopen_session" &&
            (ticket.activeAssignmentId === asg.id ||
              asg.attemptNo === latestAttemptNo)));
      const safeLastError = asg.lastError ?? ticket.retainedReason ?? null;
      return {
        assignmentId: asg.id,
        ticketId: ticket.id,
        attemptNo: asg.attemptNo,
        role: asg.role,
        roleLabel: asg.role === "integrator" ? "合并集成" : ticket.roleLabel,
        taskTitle: ticket.title,
        providerId: asg.providerId,
        modelId: asg.modelId,
        modelEffort: asg.modelEffort ?? ticket.modelEffort ?? null,
        effectiveModelLabel: asg.modelId?.trim() || "默认模型",
        driverSessionId: asg.driverSessionId,
        status: asg.status,
        ticketStatus: ticket.status,
        isActive: isCurrentActive,
        canSendMessage: canSendForAssignment,
        sendMode: canSendForAssignment ? sendCap.sendMode : "readonly",
        liveActivity: isCurrentActive ? liveActivity : null,
        worktreeMode: ticket.worktreePath
          ? `path:${ticket.worktreePath}`
          : ticket.workspaceMode,
        workspaceMode,
        branchName: ticket.branchName,
        lastError: safeLastError ? redactSensitiveText(safeLastError).slice(0, 500) : null,
        errorCategory: asg.errorCategory ?? ticket.errorCategory ?? null,
        errorSummary: safeLastError ? redactSensitiveText(safeLastError).slice(0, 500) : null,
        telemetry: ticket.activeAssignmentId === asg.id ? telemetry : null,
        startedAt: asg.startedAt,
        endedAt: asg.endedAt,
        createdAt: asg.createdAt,
      };
    })
    .sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      return b.attemptNo - a.attemptNo;
    });
}

export function ensureInputsRecordedInStream(
  host: OrchestratorHost,
  
  projectId: string,
  ticketId: string,
  assignmentId: string | null,
  inputs: readonly SchedulingInput[],
): void {
  if (inputs.length === 0) return;
  const existsStmt = host.deps.db.prepare(
    `SELECT 1 FROM worker_stream_entries
     WHERE ticket_id = ? AND trigger_id = ? LIMIT 1`,
  );
  for (const inp of inputs) {
    const found = existsStmt.get(ticketId, inp.triggerId);
    if (found) continue;
    if (inp.fromHuman) {
      host.workerStreams.recordUserMessage({
        projectId,
        ticketId,
        assignmentId,
        subject: inp.kind,
        body: inp.text,
        triggerId: inp.triggerId,
        deliveryStatus: inp.deliveredAt ? "delivered" : "queued",
        createdAt: inp.createdAt,
      });
    } else {
      host.workerStreams.recordSystemEvent({
        projectId,
        ticketId,
        assignmentId,
        subject: inp.kind,
        body: inp.text,
        createdAt: inp.createdAt,
      });
    }
  }
}

export function resolveQuotesFromTrigger(
  host: OrchestratorHost,
  
  scope: "project" | "global",
  triggerId: string,
  payloadQuotes?: ChatQuote[],
): ChatQuote[] {
  if (Array.isArray(payloadQuotes) && payloadQuotes.length > 0) {
    const normalized = extractChatQuotesFromPayload({ quotes: payloadQuotes });
    if (normalized.length > 0) {
      return normalized;
    }
  }
  const table =
    scope === "global" ? "studio_dispatch_messages" : "dispatch_messages";
  const row = host.deps.db
    .prepare(`SELECT payload_json FROM ${table} WHERE id = ?`)
    .get(triggerId) as { payload_json?: string } | undefined;
  if (!row?.payload_json) {
    return [];
  }
  return extractChatQuotesFromPayload(parseJsonObjectSafe(row.payload_json));
}

export async function sendWorkerDirectMessage(
  host: OrchestratorHost,
  
  projectId: string,
  ticketId: string,
  message: string,
  interrupt = false,
  quotes: ChatQuote[] = [],
  attachmentIds: string[] = [],
): Promise<{ ticket: SchedulingTicket; entry: WorkerStreamEntry }> {
  const existing = host.engine.getTicket(ticketId);
  if (!existing || existing.projectId !== projectId) {
    throw new ServiceError(
      `Ticket '${ticketId}' not found in project '${projectId}'`,
      404,
      "JOB_NOT_FOUND",
    );
  }
  const sendCap = host.getWorkerSendCapability(existing);
  if (!sendCap.canSendMessage) {
    throw new ServiceError(
      sendCap.cannotSendReason || "该 Worker 会话已结束，无法继续发送消息",
      409,
      "WORKER_SESSION_ENDED",
    );
  }
  const cleanMessage = message.trim();
  const validQuotes = extractChatQuotesFromPayload({ quotes });
  const resolvedAttachments = host.attachments.resolveAttachmentsForSend(
    projectId,
    attachmentIds,
  );
  if (
    !hasSendableChatQuoteContent(cleanMessage, validQuotes) &&
    resolvedAttachments.length === 0
  ) {
    throw new ServiceError(
      "请输入消息内容、附带图片或至少保留一条带批注的引用",
      400,
      "VALIDATION_ERROR",
    );
  }
  const triggerId = `steer-${crypto.randomUUID().slice(0, 8)}`;
  if (resolvedAttachments.length > 0) {
    host.attachments.bindAttachmentsToWorkerTrigger(
      projectId,
      triggerId,
      resolvedAttachments.map((a) => a.id),
    );
  }
  const attachmentSummary = formatDispatchAttachmentSummary(resolvedAttachments);
  const composedText = composeWorkerDirectMessageWithQuotes(
    cleanMessage,
    validQuotes,
  );
  const deliveredText = composedText || attachmentSummary;
  const priorActiveAssignmentId = existing.activeAssignmentId;
  const priorSessionId = priorActiveAssignmentId
    ? host.engine.getAssignment(priorActiveAssignmentId)?.driverSessionId ?? null
    : null;
  const updated = host.engine.deliverHumanReply(
    ticketId,
    triggerId,
    deliveredText,
  );
  const didReopen =
    sendCap.sendMode === "reopen_session" ||
    existing.status === "merge_blocked" ||
    existing.endedAt != null ||
    (updated.activeAssignmentId !== null &&
      updated.activeAssignmentId !== priorActiveAssignmentId);

  const entry = host.workerStreams.recordUserMessage({
    projectId,
    ticketId,
    assignmentId: updated.activeAssignmentId,
    subject: "human_reply",
    body: cleanMessage,
    triggerId,
    deliveryStatus: "queued",
    ...(validQuotes.length > 0 ? { quotes: validQuotes } : {}),
    ...(resolvedAttachments.length > 0
      ? { attachments: resolvedAttachments }
      : {}),
  });

  if (didReopen) {
    cleanupTicketRuntimeState(host, ticketId, {
      reason: "reopen",
      projectId,
      sessionId: priorSessionId,
      clearStreamSeqCounter: false,
    });
    supersedePendingDecisionCards(host.deps.db, projectId, {
      ticketId,
      reason:
        existing.status === "merge_blocked"
          ? "制作人已在子会话发送冲突解决指令，工单已重新唤醒"
          : "制作人已在子会话发送续聊指令，工单已重新唤醒",
    });
    reconcileGlobalDecisionCards(host.deps.db);
    host.syncProjectThreadState(projectId);
    host.syncGlobalThreadState();
    host.deps.onBroadcastStudioDispatchUpdated?.([projectId]);
  }

  if (!didReopen && interrupt && existing.activeAssignmentId) {
    const asg = host.engine.getAssignment(existing.activeAssignmentId);
    if (asg?.driverSessionId) {
      host.state.interruptedForSteerTickets.add(ticketId);
      await host.driver.cancelTurn(asg.driverSessionId).catch(() => undefined);
    }
  }
  host.effects.kick();
  const detailPreview =
    deriveEffectiveTextWithQuotes(cleanMessage, validQuotes) ||
    attachmentSummary;
  recordExecutionEvent(host.deps.db, {
    projectId,
    capsuleMessageId: host.getTicketCapsuleId(ticketId),
    jobId: ticketId,
    kind: "worker_steer",
    fromNodeId: "user",
    toNodeId: `worker:${ticketId}`,
    actorRole: "创作者",
    agentId: "human",
    effectiveModelLabel: "人工纠偏",
    title: "直接会话微调",
    detailMd: detailPreview.slice(0, 320),
    status: "done",
  });
  host.projectTicketState(ticketId);
  return { ticket: updated, entry };
}

export async function steerTicket(
  host: OrchestratorHost,
  
  projectId: string,
  ticketId: string,
  message: string,
  interrupt = false,
): Promise<SchedulingTicket> {
  const res = await host.sendWorkerDirectMessage(
    projectId,
    ticketId,
    message,
    interrupt,
  );
  return res.ticket;
}

export async function handleLaunchAssignmentEffect(
  host: OrchestratorHost,
  payload: {
  projectId: string;
  ticketId: string;
  assignmentId: string;
  priorityHuman?: boolean;
  isCrossCliHandoff?: boolean;
  handoffInteractionId?: string | null;
  recovery?: boolean;
  reopenFromStatus?: TicketStatus | null;
  skipDriverSessionResume?: boolean;
}): Promise<void> {
  if (host.state.closed) {
    throw new EffectShutdownAbortError("Server shutting down");
  }
  if (host.state.drainingForRestart) {
    throw new EffectLaterError(
      1_000,
      "Server is draining for graceful restart; deferring new assignment launch",
    );
  }
  if (!host.state.started) {
    await host.mcpGateway.start();
  }
  const ticket = host.engine.getTicket(payload.ticketId);
  const assignment = host.engine.getAssignment(payload.assignmentId);
  if (
    !ticket ||
    !assignment ||
    ticket.archivedAt !== null ||
    ticket.status !== "queued" ||
    ticket.endedAt != null ||
    ticket.activeAssignmentId !== assignment.id
  ) {
    return;
  }

  // 发射前纯事件驱动依赖守卫：绝不再用 3s/30s EffectLaterError 伪轮询空转
  const depCheck = host.engine.recheckDependenciesBeforeLaunch(ticket.id);
  if (depCheck.blocked) {
    return;
  }

  const existingTrace = host.state.ticketTraceContext.get(ticket.id);
  const ambientTrace = getCurrentDiagContext();
  const workerTraceId =
    existingTrace?.traceId ?? ambientTrace?.traceId ?? createTraceId();
  const workerRootSpanId = existingTrace?.rootSpanId ?? ambientTrace?.spanId;
  const workerWorkItemId =
    existingTrace?.workItemId ?? ticket.itemId ?? undefined;
  host.state.ticketTraceContext.set(ticket.id, {
    traceId: workerTraceId,
    ...(workerRootSpanId ? { rootSpanId: workerRootSpanId } : {}),
    ...(workerWorkItemId ? { workItemId: workerWorkItemId } : {}),
  });

  return await runWithDiagContext(
    {
      traceId: workerTraceId,
      ...(workerRootSpanId ? { spanId: workerRootSpanId } : {}),
      projectId: ticket.projectId,
      ticketId: ticket.id,
      ...(workerWorkItemId ? { workItemId: workerWorkItemId } : {}),
    },
    async () => {
  // Event-driven fast-path serial lease gate BEFORE checking_environment / preflight / planWorkspaceMode
  // Prevents phase ping-pong and redundant WS broadcasts while waiting for a project's serial_shared holder.
  const fastProject = host.deps.projectService.requireProjectById(ticket.projectId);
  const fastLeaseHolder = host.state.serialSharedLeases.get(ticket.projectId);
  if (fastLeaseHolder && fastLeaseHolder !== ticket.id) {
    const holderTicket = host.engine.getTicket(fastLeaseHolder);
    const holderIsStale =
      !holderTicket ||
      holderTicket.archivedAt !== null ||
      holderTicket.endedAt != null ||
      TERMINAL_STATUSES_FOR_PROBE.has(holderTicket.status);
    if (holderIsStale) {
      host.releaseSerialSharedLease(ticket.projectId, fastLeaseHolder);
    } else {
      const fastUnityExclusive =
        fastProject.engineType === "unity" && requiresUnityEditorExclusiveSerial(ticket);
      const fastReadOnlyCandidate =
        !fastUnityExclusive &&
        (ticket.accessMode === "readonly" ||
          ticket.requestedWorkspaceMode === "shared_readonly" ||
          isParallelResearchTicket(ticket));
      if (!fastReadOnlyCandidate) {
        deferForSerialSharedLease(
          host,
          ticket,
          assignment.id,
          `serial_shared lease held by ${fastLeaseHolder}`,
        );
      }
    }
  }

  // 1. Emit checking_environment immediately (before any worktree or snapshot!)
  host.telemetryTracker.transitionPhase(ticket.id, "checking_environment", {
    projectId: ticket.projectId,
    assignmentId: assignment.id,
    workItemId: ticket.itemId ?? null,
    missionId: ticket.missionId ?? null,
    executorId: ticket.providerId,
    modelId: ticket.modelId,
    modelEffort: ticket.modelEffort ?? null,
    attemptNo: assignment.attemptNo,
    workspaceMode: mapLegacyWorkspaceMode(
      ticket.requestedWorkspaceMode ?? ticket.workspaceMode,
    ),
    allowReopen: true,
  });

  // Proactive quota & capability avoidance: skip cooled/below-buffer/incapable pools before spawning a doomed CLI process
  const preLaunchSettings = host.readSettingsSnapshot();
  const prePendingInputs = host.engine.listPendingInputs(ticket.id);
  const preLaunchTriggerIds = host.collectTicketTriggerIds(
    ticket,
    prePendingInputs.map((inp) => inp.triggerId),
  );
  const preLaunchImages = host.attachments.listPromptImagesForTriggers(
    ticket.projectId,
    preLaunchTriggerIds,
  );
  const hasPreLaunchImages = preLaunchImages.length > 0;
  const effectiveTicketModel = await host.resolveEffectiveModelId(
    ticket.providerId,
    ticket.modelId,
  );
  const proactiveCooldown = await host.getPoolCooldownForTarget(
    ticket.providerId,
    effectiveTicketModel,
    preLaunchSettings,
  );
  const rawPreLaunchProviders =
    host.driver.getCachedProviders?.() ??
    host.state.lastKnownProviders ??
    (await host.driver.listProviders(false).catch(() => []));
  if (rawPreLaunchProviders.length > 0) {
    host.state.lastKnownProviders = rawPreLaunchProviders;
  }
  const hasProbedModels = rawPreLaunchProviders.some(
    (p) => Array.isArray(p.models) && p.models.length > 0,
  );
  const needsPreLaunchCapCheck =
    hasProbedModels &&
    (hasPreLaunchImages ||
      Boolean(ticket.requiredCapabilities?.includes("vision")) ||
      Boolean(ticket.requiredCapabilities?.includes("image_generation")) ||
      Boolean(ticket.requiredCapabilities?.includes("video_generation"))) ||
    (rawPreLaunchProviders.length > 0 && ticket.activityId === "image_create");
  const preLaunchCapCheck = needsPreLaunchCapCheck
    ? await host.resolveCapabilityDispatch({
        settings: preLaunchSettings,
        request: {
          activity: ticket.activityId ?? "code_build",
          difficulty: ticket.taskDifficulty ?? "medium",
          requiredCapabilities: ticket.requiredCapabilities ?? [],
          phase: "initial",
          contextHints: {
            ...(hasPreLaunchImages ? { hasImages: true } : {}),
            explicitOverride: {
              providerId: ticket.providerId,
              modelId: effectiveTicketModel ?? "",
            },
          },
          strictExplicitOverride: true,
        },
      })
    : null;
  if (preLaunchCapCheck?.resolved && !ticket.dispatchDecision) {
    host.engine.updateTicketDispatchDecision(ticket.id, preLaunchCapCheck);
  }
  if (proactiveCooldown || (preLaunchCapCheck && !preLaunchCapCheck.resolved)) {
    const { visitedPools, handoffCount } = host.collectTicketVisitedPools(ticket.id);
    if (proactiveCooldown) {
      visitedPools.add(proactiveCooldown.quotaPoolKey);
    }
    const fo = await host.resolveFailoverForTarget({
      currentProviderId: ticket.providerId,
      currentModelId: effectiveTicketModel,
      currentEffort: ticket.modelEffort ?? null,
      activity: ticket.activityId,
      difficulty: ticket.taskDifficulty,
      requiredCapabilities: ticket.requiredCapabilities,
      hasImages: hasPreLaunchImages,
      taskType: ticket.taskType ?? "coding",
      ticketModelTier: ticket.modelTier,
      settings: preLaunchSettings,
      visitedPools,
      handoffCount,
    });
    if (fo.switched) {
      const reasonTag = proactiveCooldown
        ? `proactive_cooldown:${proactiveCooldown.quotaPoolKey}`
        : "capability_reroute";
      const inter = host.recordAndAnnounceWorkerHandoff({
        ticket,
        fromAssignmentId: assignment.id,
        fromProviderId: ticket.providerId,
        fromModelId: effectiveTicketModel,
        toProviderId: fo.providerId,
        toModelId: fo.modelId,
        toTier: fo.modelTier,
        reason: reasonTag,
        detailText: proactiveCooldown
          ? `订阅池 ${proactiveCooldown.quotaPoolKey} 处于冷却/余量预警，启动前自动交接：${ticket.providerId}${effectiveTicketModel ? ` / ${effectiveTicketModel}` : ""} → ${fo.providerId} / ${fo.modelId}`
          : `启动前能力校验自动路由：${ticket.providerId}${effectiveTicketModel ? ` / ${effectiveTicketModel}` : ""} → ${fo.providerId} / ${fo.modelId}`,
        dispatchDecision: fo.dispatchDecision ?? null,
      });
      host.engine.failoverTicket(ticket.id, {
        providerId: fo.providerId,
        modelId: fo.modelId,
        modelEffort: fo.modelEffort ?? null,
        modelTier: fo.modelTier,
        dispatchDecision: fo.dispatchDecision ?? null,
        reason: proactiveCooldown
          ? proactiveCooldown.lastError || proactiveCooldown.quotaPoolKey
          : fo.dispatchDecision?.reasonSummary || "capability_reroute",
        isCrossCliHandoff: fo.providerId !== ticket.providerId,
        handoffInteractionId: inter.id,
      });
      host.effects.kick();
      host.projectTicketState(ticket.id);
      return;
    }

    if (fo.dispatchDecision) {
      host.engine.updateTicketDispatchDecision(ticket.id, fo.dispatchDecision);
    }
    const safeUserMsg = redactSensitiveText(fo.userMessage);
    const terminalTicket = host.engine.workerReport(ticket.id, {
      state: "failed",
      summary: safeUserMsg,
    });
    host.telemetryTracker.transitionPhase(ticket.id, "failed", {
      projectId: ticket.projectId,
      assignmentId: assignment.id,
      workItemId: ticket.itemId ?? null,
      missionId: ticket.missionId ?? null,
      errorCategory: proactiveCooldown ? "quota_exhausted" : "model_capability_mismatch",
      errorSummary: safeUserMsg,
    });
    host.recordTerminalFailureArtifacts(
      ticket.projectId,
      ticket.id,
      terminalTicket,
      "failed",
      safeUserMsg,
      proactiveCooldown ? "quota_exhausted" : "terminal_failure",
    );
    host.projectTicketState(ticket.id);
    return;
  }

  const project = host.deps.projectService.requireProjectById(ticket.projectId);
  const projectRoot = host.resolveProjectRoot(ticket.projectId);
  const augmentedPreLaunchProviders = host.augmentProvidersWithCapabilities(
    rawPreLaunchProviders,
  );

  // 2. Cached 0-LLM-token Pre-Flight check BEFORE planWorkspaceMode, WorkerSlots, createWorktree, or dirty snapshots!
  host.telemetryTracker.transitionPhase(ticket.id, "verifying_auth", {
    projectId: ticket.projectId,
    assignmentId: assignment.id,
    workItemId: ticket.itemId ?? null,
    missionId: ticket.missionId ?? null,
    executorId: ticket.providerId,
    modelId: effectiveTicketModel ?? ticket.modelId,
  });
  const preflight = await host.preflightChecker.run({
    ticket,
    projectRoot,
    dataDir: host.deps.config.dataDir,
    settings: preLaunchSettings,
    providers: augmentedPreLaunchProviders,
    cooldowns: host.quotaCooldowns,
    hasImages: hasPreLaunchImages,
    effectiveModelId: effectiveTicketModel,
    attemptNo: assignment.attemptNo,
  });
  if (!preflight.ok) {
    if (
      preflight.category === "auth_failed" ||
      preflight.category === "credential_expired"
    ) {
      const updated = host.engine.markTicketWaitingAuthRecovery(ticket.id, {
        category: preflight.category,
        summary: preflight.summary,
        recoveryHint: preflight.recoveryHint,
        detail: {
          failedStep: preflight.failedStep,
          providerId: ticket.providerId,
          modelId: effectiveTicketModel ?? ticket.modelId,
        },
      });
      host.telemetryTracker.transitionPhase(ticket.id, "waiting_auth_recovery", {
        projectId: ticket.projectId,
        assignmentId: assignment.id,
        workItemId: ticket.itemId ?? null,
        missionId: ticket.missionId ?? null,
        executorId: ticket.providerId,
        modelId: effectiveTicketModel ?? ticket.modelId,
        errorCategory: preflight.category,
        errorSummary: preflight.summary,
        waitingReason: preflight.recoveryHint,
        workspaceMode: preflight.estimatedWorkspaceMode ?? null,
      });
      host.recordTerminalFailureArtifacts(
        ticket.projectId,
        ticket.id,
        updated,
        "blocked",
        preflight.summary,
        preflight.category,
      );
      host.projectTicketState(ticket.id);
      return;
    }
    const updated = host.engine.markTicketFastFailed(ticket.id, {
      category: preflight.category,
      summary: preflight.summary,
      recoveryHint: preflight.recoveryHint,
      detail: {
        failedStep: preflight.failedStep,
        providerId: ticket.providerId,
        modelId: effectiveTicketModel ?? ticket.modelId,
      },
      requiresUserAction: true,
    });
    host.telemetryTracker.transitionPhase(ticket.id, "failed", {
      projectId: ticket.projectId,
      assignmentId: assignment.id,
      workItemId: ticket.itemId ?? null,
      missionId: ticket.missionId ?? null,
      executorId: ticket.providerId,
      modelId: effectiveTicketModel ?? ticket.modelId,
      errorCategory: preflight.category,
      errorSummary: preflight.summary,
      waitingReason: preflight.recoveryHint,
      workspaceMode: preflight.estimatedWorkspaceMode ?? null,
    });
    host.recordTerminalFailureArtifacts(
      ticket.projectId,
      ticket.id,
      updated,
      "failed",
      preflight.summary,
      preflight.category,
    );
    cleanupTicketRuntimeState(host, ticket.id, {
      reason: "fail",
      projectId: ticket.projectId,
    });
    host.projectTicketState(ticket.id);
    return;
  }

  // 3. Emit analyzing_scope with estimated workspace mode & optional degradedFrom notice
  host.telemetryTracker.transitionPhase(ticket.id, "analyzing_scope", {
    projectId: ticket.projectId,
    assignmentId: assignment.id,
    workItemId: ticket.itemId ?? null,
    missionId: ticket.missionId ?? null,
    executorId: preflight.providerId,
    modelId: preflight.modelId,
    modelEffort: preflight.modelEffort,
    workspaceMode: preflight.estimatedWorkspaceMode,
    degradedFrom: preflight.degradedFrom,
  });

  const unityExclusiveSerial =
    project.engineType === "unity" && requiresUnityEditorExclusiveSerial(ticket);
  const explicitSerial =
    (ticket.workspaceMode === "serial_shared" && !preflight.isReadOnlyIntent) ||
    unityExclusiveSerial;
  const wantSharedReadOnly =
    preflight.estimatedWorkspaceMode === "shared_readonly" &&
    preflight.estimatedAccessMode === "readonly" &&
    !unityExclusiveSerial;
  const unitySafeParallel =
    project.engineType === "unity" ? isUnitySafeParallelTicket(ticket) : true;
  const allowConcurrentReadOnly =
    !explicitSerial && (wantSharedReadOnly || isParallelResearchTicket(ticket));
  let acquiredSerialLease = false;
  let enteredConcurrentReadOnly = false;
  let activeLease: WorkspaceLeaseRecord | null = null;
  if (explicitSerial) {
    const leaseHolder = host.state.serialSharedLeases.get(ticket.projectId);
    if (leaseHolder && leaseHolder !== ticket.id) {
      deferForSerialSharedLease(
        host,
        ticket,
        assignment.id,
        `serial_shared lease held by ${leaseHolder}`,
      );
    }
    removeSerialLeaseWaiter(host, ticket.projectId, ticket.id);
    host.state.serialSharedLeases.set(ticket.projectId, ticket.id);
    acquiredSerialLease = true;
  }

  try {
    let effectiveMode: WorkspaceMode = explicitSerial
      ? "serial_shared"
      : wantSharedReadOnly
        ? "serial_shared"
        : ticket.workspaceMode;
    let plan: Awaited<ReturnType<typeof host.worktrees.planWorkspaceMode>> | null = null;
    if (!wantSharedReadOnly) {
      plan = await host.worktrees.planWorkspaceMode(projectRoot, {
        engineType: project.engineType,
        forceSerial: explicitSerial,
        hasExclusiveLock: unityExclusiveSerial && !unitySafeParallel,
        allowDirtySnapshot: !explicitSerial,
      });
      effectiveMode =
        plan.mode === "serial_shared" ? "serial_shared" : ticket.workspaceMode;
    }
    const runAsConcurrentReadOnly =
      effectiveMode === "serial_shared" && allowConcurrentReadOnly;

    if (effectiveMode === "serial_shared" && !runAsConcurrentReadOnly) {
      const leaseHolder = host.state.serialSharedLeases.get(ticket.projectId);
      if (leaseHolder && leaseHolder !== ticket.id) {
        deferForSerialSharedLease(
          host,
          ticket,
          assignment.id,
          `serial_shared lease held by ${leaseHolder}`,
        );
      }
      const otherRunning = host.engine
        .listTickets(ticket.projectId)
        .find(
          (other) =>
            other.id !== ticket.id &&
            other.workspaceMode === "serial_shared" &&
            other.status === "running" &&
            !host.state.concurrentReadOnlyTickets.has(other.id),
        );
      if (otherRunning) {
        deferForSerialSharedLease(
          host,
          ticket,
          assignment.id,
          `serial_shared busy (${otherRunning.id})`,
        );
      }
      removeSerialLeaseWaiter(host, ticket.projectId, ticket.id);
      host.state.serialSharedLeases.set(ticket.projectId, ticket.id);
      acquiredSerialLease = true;
    } else if (acquiredSerialLease) {
      host.releaseSerialSharedLease(ticket.projectId, ticket.id);
      acquiredSerialLease = false;
    } else {
      removeSerialLeaseWaiter(host, ticket.projectId, ticket.id);
    }

    if (
      !host.slots.tryAcquire(ticket.id, {
        priorityHuman: payload.priorityHuman === true,
      })
    ) {
      host.telemetryTracker.transitionPhase(ticket.id, "waiting_executor", {
        projectId: ticket.projectId,
        waitingReason: "WorkerSlots capacity reached",
      });
      throw new EffectLaterError(400, "WorkerSlots capacity reached");
    }

    if (runAsConcurrentReadOnly) {
      host.state.concurrentReadOnlyTickets.add(ticket.id);
      enteredConcurrentReadOnly = true;
    }

    let workerCwd =
      projectRoot ??
      resolveUnboundProjectScratchDir(host.deps.config.dataDir, ticket.projectId);
    let runtimeEnv: WorkerRuntimeEnvSpec = host.workspaceManager.resolveWorkerRuntimeEnv(
      ticket.projectId,
      ticket.id,
      assignment.attemptNo,
    );
    let effectiveAccessMode: FileAccessMode = preflight.estimatedAccessMode;
    let workerToken = "";
    let sessionId: string | null = null;
    let staleLaunchAborted = false;
    let createdFreshWorktree = false;
    let lastReportedProgressPhase: string | null = null;
    const onWorkspaceProgress = (ev: WorkspaceProgressEvent) => {
      try {
        if (ev.phase !== lastReportedProgressPhase) {
          lastReportedProgressPhase = ev.phase;
          host.telemetryTracker.transitionPhase(ticket.id, ev.phase, {
            projectId: ticket.projectId,
            assignmentId: assignment.id,
            workItemId: ticket.itemId ?? null,
            missionId: ticket.missionId ?? null,
            workspaceMode: ev.mode,
            checkoutProgress: ev.progress ?? null,
            lastActivitySummary: ev.detail ?? undefined,
          });
        } else if (ev.progress || ev.detail) {
          host.telemetryTracker.updateProgress(ticket.id, {
            projectId: ticket.projectId,
            assignmentId: assignment.id,
            workItemId: ticket.itemId ?? null,
            missionId: ticket.missionId ?? null,
            checkoutProgress: ev.progress,
            lastActivitySummary: ev.detail ?? undefined,
          });
        }
      } catch (err) {
        console.warn(
          "[worker-runner] workspace telemetry update failed:",
          redactSensitiveText(err instanceof Error ? err.message : String(err)),
        );
      }
    };

    try {
      if (wantSharedReadOnly && projectRoot && fs.existsSync(projectRoot)) {
        const lease = await host.workspaceManager.prepareWorkspace({
          projectId: ticket.projectId,
          projectRoot,
          ticketId: ticket.id,
          attemptNo: assignment.attemptNo,
          requestedMode: "shared_readonly",
          accessMode: "readonly",
          slug: ticket.title,
          readOnlySandboxLevel: preflight.readOnlySandboxLevel,
          onProgress: onWorkspaceProgress,
        });
        activeLease = lease;
        runtimeEnv = lease.runtimeEnv;
        workerCwd = lease.rootPath;
        effectiveAccessMode = lease.accessMode;
        if (lease.mode === "shared_readonly") {
          enteredConcurrentReadOnly = true;
          host.state.concurrentReadOnlyTickets.add(ticket.id);
        }
        host.engine.assignWorkspace(ticket.id, {
          workspaceMode: mapWorkspaceModeV2ToLegacy(lease.mode),
          worktreePath: lease.mode === "shared_readonly" ? null : lease.rootPath,
          branchName: lease.branchName,
          baseGitRef: lease.baseCommitSha,
          targetBranch: lease.targetBranch,
          workspaceId: lease.workspaceId,
          accessMode: lease.accessMode,
          requestedWorkspaceMode: lease.mode,
          fullCheckoutReason: lease.fullCheckoutReason,
        });
      } else if (effectiveMode === "isolated_worktree" && projectRoot && plan) {
        if (ticket.worktreePath && fs.existsSync(ticket.worktreePath)) {
          workerCwd = ticket.worktreePath;
          const existingLease = ticket.workspaceId
            ? host.workspaceManager.getLease(ticket.workspaceId)
            : host.workspaceManager.getActiveLeaseForTicket(ticket.id);
          if (existingLease) {
            activeLease = existingLease;
            runtimeEnv = existingLease.runtimeEnv;
            effectiveAccessMode = existingLease.accessMode;
          }
        } else {
          const requestedWsMode =
            preflight.estimatedWorkspaceMode === "shared_readonly"
              ? "full_worktree"
              : preflight.estimatedWorkspaceMode;
          host.telemetryTracker.transitionPhase(ticket.id, "preparing_workspace", {
            projectId: ticket.projectId,
            assignmentId: assignment.id,
            workspaceMode: requestedWsMode,
          });
          const candidateTargetPaths = extractCandidateTargetPathsFromTicket(ticket);
          const lease = await host.workspaceManager.prepareWorkspace({
            projectId: ticket.projectId,
            projectRoot,
            ticketId: ticket.id,
            attemptNo: assignment.attemptNo,
            requestedMode: requestedWsMode,
            accessMode:
              requestedWsMode === "full_worktree"
                ? "full_write"
                : preflight.estimatedAccessMode === "readonly"
                  ? "readonly"
                  : "scoped_write",
            ...(candidateTargetPaths.length > 0
              ? { targetPaths: candidateTargetPaths }
              : {}),
            targetBranch: plan.targetBranch,
            baseCommitSha: plan.baseCommitSha,
            slug: ticket.title,
            fullCheckoutReason:
              requestedWsMode === "full_worktree"
                ? ticket.fullCheckoutReason || "default_full_worktree"
                : null,
            userAuthorizedWrite: preflight.estimatedAccessMode !== "readonly",
            readOnlySandboxLevel: preflight.readOnlySandboxLevel,
            onProgress: onWorkspaceProgress,
          });
          activeLease = lease;
          runtimeEnv = lease.runtimeEnv;
          effectiveAccessMode = lease.accessMode;
          createdFreshWorktree = true;
          workerCwd = lease.rootPath;
          host.engine.assignWorkspace(ticket.id, {
            workspaceMode: "isolated_worktree",
            worktreePath: lease.rootPath,
            branchName: lease.branchName,
            baseGitRef: lease.baseCommitSha,
            targetBranch: lease.targetBranch,
            workspaceId: lease.workspaceId,
            accessMode: lease.accessMode,
            requestedWorkspaceMode: lease.mode,
            fullCheckoutReason: lease.fullCheckoutReason,
          });
        }
      } else {
        host.engine.assignWorkspace(ticket.id, {
          workspaceMode: "serial_shared",
          worktreePath: null,
          branchName: null,
          baseGitRef: plan?.baseCommitSha ?? null,
          targetBranch: plan?.targetBranch ?? null,
          accessMode: effectiveAccessMode,
          requestedWorkspaceMode: preflight.estimatedWorkspaceMode,
        });
      }

      const pendingInputs = host.engine.listPendingInputs(ticket.id);
      const pendingIds = pendingInputs.map((i) => i.id);
      const constraintsExcerpt = readConstraintsReadOnly(workerCwd);
      const refreshedTicket = host.engine.getTicket(ticket.id)!;
      const workerTriggerIds = host.collectTicketTriggerIds(
        refreshedTicket,
        pendingInputs.map((inp) => inp.triggerId),
      );
      const workerImages = host.attachments.listPromptImagesForTriggers(
        refreshedTicket.projectId,
        workerTriggerIds,
      );
      const workerAttachmentLines =
        workerImages.length > 0
          ? [
              "",
              "## 附带图片（只读路径，可直接查看或结合上下文处理）",
              ...workerImages.map(
                (img) =>
                  `- ${img.name} (${img.mimeType}, ${Math.max(1, Math.round(img.sizeBytes / 1024))} KB): ${img.absPath}`,
              ),
            ]
          : [];
      const rawWorkerProvList =
        host.driver.getCachedProviders?.() ?? host.state.lastKnownProviders ?? [];
      const workerProvInfo = host.augmentProvidersWithCapabilities(rawWorkerProvList).find(
        (p) => p.id === refreshedTicket.providerId,
      );
      const activeImageGenSources =
        refreshedTicket.activityId === "image_create" ||
        refreshedTicket.requiredCapabilities?.includes("image_generation")
          ? host.imageGenRegistry.listActiveSourcesForProvider(
              refreshedTicket.providerId,
              workerProvInfo,
            )
          : [];
      const imageGenHints =
        activeImageGenSources.length > 0
          ? host.imageGenRegistry.getExecutionHintsForProvider(
              refreshedTicket.providerId,
              effectiveTicketModel ?? refreshedTicket.modelId,
              workerProvInfo,
            )
          : [];
      const imageGenContractSection = buildImageGenExecutionContractPrompt({
        activityId: refreshedTicket.activityId,
        requiredCapabilities: refreshedTicket.requiredCapabilities,
        providerId: refreshedTicket.providerId,
        providerDisplayName: workerProvInfo?.displayName,
        modelId: effectiveTicketModel ?? refreshedTicket.modelId,
        decision: preLaunchCapCheck?.resolved
          ? preLaunchCapCheck
          : refreshedTicket.dispatchDecision ?? null,
        activeSources: activeImageGenSources,
        executionHints: imageGenHints,
      });
      const videoGenContractSection = buildVideoGenExecutionContractPrompt({
        requiredCapabilities: refreshedTicket.requiredCapabilities,
        providerId: refreshedTicket.providerId,
        providerDisplayName: workerProvInfo?.displayName,
        modelId: effectiveTicketModel ?? refreshedTicket.modelId,
        decision: preLaunchCapCheck?.resolved
          ? preLaunchCapCheck
          : refreshedTicket.dispatchDecision ?? null,
      });

      let progressiveSkillsSection = "";
      if (host.deps.skillService) {
        try {
          const availableSkills = host.deps.skillService.listSkillsForProject(
            refreshedTicket.projectId,
          );
          const skillPick = selectSkillsForWorker({
            skills: availableSkills,
            engineType: project.engineType,
            taskType: refreshedTicket.taskType ?? null,
            roleLabel: refreshedTicket.roleLabel,
            taskTitle: refreshedTicket.title,
            query: refreshedTicket.mandate,
            limit: 4,
          });
          if (skillPick.selected.length > 0) {
            progressiveSkillsSection = materializeAndCompileProgressiveSkills(
              skillPick.selected,
              workerCwd,
              {
                skillsDirOverride:
                  effectiveAccessMode === "readonly" ? runtimeEnv.skillsDir : null,
              },
            );
          }
        } catch {
          progressiveSkillsSection = "";
        }
      }

      const priorAssignments = host.engine.listAssignments(refreshedTicket.id);
      const previousAttempt = priorAssignments.find(
        (a) => a.id !== assignment.id && a.attemptNo < assignment.attemptNo,
      );
      const effectiveCrossCliHandoff = Boolean(
        payload.isCrossCliHandoff ||
          (previousAttempt && previousAttempt.providerId !== refreshedTicket.providerId),
      );
      const skipStaleCwdResume = Boolean(
        payload.skipDriverSessionResume ||
          payload.reopenFromStatus === "merged" ||
          refreshedTicket.retainedReason === "reopened_from_merged" ||
          (effectiveMode === "isolated_worktree" && createdFreshWorktree),
      );
      const priorSessionId =
        effectiveCrossCliHandoff || skipStaleCwdResume
          ? null
          : assignment.attemptNo > 1 ||
              refreshedTicket.retainedReason?.startsWith("waiting_network:")
            ? host.engine.getLastDriverSessionId(
                refreshedTicket.id,
                refreshedTicket.providerId,
              )
            : null;

      const settings = host.readSettingsSnapshot();
      const sprintContractSection = refreshedTicket.sprintContract
        ? formatSprintContractPromptSection(refreshedTicket.sprintContract)
        : "";
      const tastePromptBlock = host.harness.buildTastePromptBlock(projectRoot);
      const isPostCompletionFollowUp = payload.reopenFromStatus === "merged";
      const postCompletionFollowUpSection = isPostCompletionFollowUp
        ? [
            "",
            "## 合入后续聊迭代上下文（基于最新主干增量开发）",
            `- 前置改动**已合入**目标主干分支 \`${refreshedTicket.targetBranch || "main"}\`（当前工作区已基于最新 HEAD${refreshedTicket.baseGitRef ? ` \`${refreshedTicket.baseGitRef.slice(0, 10)}\`` : ""} 检出）。`,
            "- 执行要求：请不要回滚或推翻此前已合入的改动；先核对当前最新代码状态，严格围绕下方制作人最新追问做增量迭代并完成自测与 `git commit`，完成后重新调用 `worker_request_merge`（隔离分支）或 `worker_report(state='ready', ...)` 提交合入。",
          ].join("\n")
        : "";
      const mergeResumeSection =
        refreshedTicket.retainedReason === "merge_conflict_user_resume"
          ? (() => {
              const mq = host.mergeQueue.getItem(refreshedTicket.id);
              const prevFiles = mq?.conflictingFiles ?? [];
              const lastAudit = mq?.resolutionAudit?.slice(-2) ?? [];
              const lines = [
                "",
                "## 合并冲突续解上下文（来自制作人实时指令）",
                `- 目标主干分支：${refreshedTicket.targetBranch || "main"}`,
                ...(prevFiles.length > 0
                  ? [`- 此前冲突文件：${prevFiles.join("、")}`]
                  : []),
                ...(mq?.escalationReason
                  ? [`- 上次阻断原因：${mq.escalationReason}`]
                  : []),
                ...(lastAudit.length > 0
                  ? [
                      "- 最近自动整合记录：",
                      ...lastAudit.map(
                        (rec) =>
                          `  - [${rec.stage}${rec.escalated ? "·升档" : ""}] ${rec.outcome}: ${rec.summary}`,
                      ),
                    ]
                  : []),
                "- 执行要求：请先检查当前分支与工作区状态，拉入/合并最新目标主干，严格按下方制作人最新消息解决冲突（非功能冲突保留双方功能）、清理全部冲突标记、跑通测试与 `git commit`，然后重新调用 `worker_request_merge` 提交合入！",
              ];
              return lines.join("\n");
            })()
          : "";
      let handoffSection = "";
      if (payload.handoffInteractionId || assignment.attemptNo > 1) {
        const handoffCtx = buildHighFidelityHandoffContext({
          db: host.deps.db,
          streamStore: host.workerStreams,
          ticket: {
            id: refreshedTicket.id,
            projectId: refreshedTicket.projectId,
            title: refreshedTicket.title,
            mandate: refreshedTicket.mandate,
            roleLabel: refreshedTicket.roleLabel,
            baseGitRef: refreshedTicket.baseGitRef,
            worktreePath: refreshedTicket.worktreePath,
            branchName: refreshedTicket.branchName,
          },
          pendingInputs,
          fromProviderId: previousAttempt?.providerId ?? refreshedTicket.providerId,
          fromModelId: previousAttempt?.modelId ?? refreshedTicket.modelId,
          toProviderId: refreshedTicket.providerId,
          toModelId: refreshedTicket.modelId,
          reason:
            isPostCompletionFollowUp
              ? "前置改动已合入主干，制作人在会话中发起增量续聊迭代"
              : refreshedTicket.retainedReason === "quota_failover"
                ? "前任模型达到订阅上限，由同款/达标备选模型无损接力"
                : refreshedTicket.retainedReason === "stage_delegate"
                  ? "前一阶段专家完成并主动交棒给当前执行器"
                  : refreshedTicket.retainedReason === "manual_handoff"
                    ? "制作人手动指定当前执行器接棒"
                    : "工单重排恢复执行",
          worktreeCwd: workerCwd,
          outputLanguage: settings.outputLanguage,
        });
        let interPrefix = "";
        if (payload.handoffInteractionId) {
          const interRow = listTicketInteractions(host.deps.db, refreshedTicket.id).find(
            (x) => x.id === payload.handoffInteractionId,
          );
          if (interRow) {
            try {
              const parsedSummary = JSON.parse(interRow.summaryJson || "{}") as Record<string, unknown>;
              const extraLines: string[] = [];
              if (typeof parsedSummary.handoffSummary === "string" && parsedSummary.handoffSummary.trim()) {
                extraLines.push(`### 上一阶段自述交接清单\n${parsedSummary.handoffSummary.trim()}`);
              }
              if (typeof parsedSummary.nextStageMandate === "string" && parsedSummary.nextStageMandate.trim()) {
                extraLines.push(`### 本阶段专属接棒要求（请务必落实后提交合入）\n${parsedSummary.nextStageMandate.trim()}`);
              }
              if (typeof parsedSummary.note === "string" && parsedSummary.note.trim()) {
                extraLines.push(`### 制作人人工交接补充说明\n${parsedSummary.note.trim()}`);
              }
              if (extraLines.length > 0) {
                interPrefix = `\n\n${extraLines.join("\n\n")}`;
              }
            } catch {}
          }
          attachTargetAssignmentToInteraction(
            host.deps.db,
            payload.handoffInteractionId,
            {
              toAssignmentId: assignment.id,
              toSeq: handoffCtx.toSeq,
              gitSha: handoffCtx.gitSha,
            },
          );
        }
        handoffSection = `${interPrefix}\n\n${handoffCtx.markdown}`;
      }

      const workerPrompt = [
        `你正在执行 GameStudio 工单 [${refreshedTicket.id}]：${refreshedTicket.title}`,
        `- 任务活动 / 聚焦方向：${refreshedTicket.roleLabel}`,
        `- 工作目录：${workerCwd}`,
        refreshedTicket.branchName
          ? `- 隔离分支：${refreshedTicket.branchName}（请完成改动与自测并 git commit 在当前分支，**禁止**直接修改主干分支）`
          : runAsConcurrentReadOnly
            ? `- 工作模式：并行只读调研工作区（仅读取仓库与输出调研结论/新建独立调研文档，严禁修改任何业务代码或已有文件）`
            : `- 工作模式：串行共享工作区`,
        ...(assignment.attemptNo > 1
          ? [
              `- 重试续做提示：当前为第 ${assignment.attemptNo} 次尝试，请先检查当前工作区已有文件与进度并在此基础上继续完成，避免重复重写。`,
            ]
          : []),
        "",
        "## 授权范围（Mandate）",
        refreshedTicket.mandate,
        ...(sprintContractSection ? ["", sprintContractSection] : []),
        ...(imageGenContractSection ? ["", imageGenContractSection] : []),
        ...(videoGenContractSection ? ["", videoGenContractSection] : []),
        ...(tastePromptBlock ? ["", tastePromptBlock] : []),
        ...(postCompletionFollowUpSection ? [postCompletionFollowUpSection] : []),
        ...(mergeResumeSection ? [mergeResumeSection] : []),
        "",
        buildOutputLanguageDirective(settings.outputLanguage, "worker"),
        ...(constraintsExcerpt ? ["", "## 硬约束（不可违背）", constraintsExcerpt] : []),
        ...(progressiveSkillsSection
          ? ["", "## 推荐能力包（按引擎与任务类型精准匹配）", progressiveSkillsSection]
          : []),
        "",
        "## 待处理输入",
        ...pendingInputs.map((inp) =>
          inp.kind === "origin" &&
          inp.text.trim() === refreshedTicket.mandate.trim()
            ? `- [triggerId=${inp.triggerId}] (origin) 见上方「授权范围（Mandate）」中的制作人原话与总控调度理解`
            : `- [triggerId=${inp.triggerId}] (${inp.kind}) ${inp.text}`,
        ),
        ...workerAttachmentLines,
        "",
        buildWorkerTaskReportPromptSection({
          taskType: refreshedTicket.taskType,
          roleLabel: refreshedTicket.roleLabel,
          title: refreshedTicket.title,
          mandate: refreshedTicket.mandate,
        }),
        "",
        "## 必须使用的协作 MCP 工具",
        "- 进度汇报 / 阻塞提问：`worker_report(state, summary, humanAction?, taskReport?)`",
        "- 阶段性检查新追加指令：`worker_check_inputs()`（提交结单时系统也会自动校验未读追单）",
        "- 按需分页/搜索回看历史会话：`worker_read_session(afterSeq?, limit?, scope?)` / `worker_search_session(query, scope?)`",
        "- 按需跨 CLI 协同（仅遇到瓶颈或需多阶段接力时使用）：`worker_consult_peer(question, ...)`（只读专家会诊）、`worker_request_review(focusAreas?, ...)`（异构模型盲审）、`worker_delegate_stage(handoffSummary, nextStageMandate, ...)`（阶段提交后安全交棒下一专业 CLI）",
        "- 若后续追加消息超出本工单授权范围：调用 `worker_handback(triggerId, reason)` 原样退回总控",
        refreshedTicket.branchName
          ? "- 在当前隔离分支 commit 且通过验证后：调用 `worker_request_merge(summary, verificationEvidence, taskReport?)` 提交本地合入队列"
          : "- 完成后调用 `worker_report(state='ready', summary=..., taskReport?)`",
        ...(handoffSection ? [handoffSection] : []),
        "",
        buildOutputLanguageReminder(settings.outputLanguage),
      ].join("\n");

    const existingGrace = getReviewGraceSession(host, ticket.id);
    const canReuseGraceSession = Boolean(
      existingGrace &&
        !effectiveCrossCliHandoff &&
        !skipStaleCwdResume &&
        existingGrace.expiresAt > Date.now() &&
        existingGrace.providerId === refreshedTicket.providerId &&
        (existingGrace.modelId ?? null) === (refreshedTicket.modelId ?? null) &&
        (existingGrace.modelEffort ?? null) === (refreshedTicket.modelEffort ?? null) &&
        existingGrace.cwd === workerCwd,
    );
    if (existingGrace && !canReuseGraceSession) {
      await releaseReviewGraceSession(host, ticket.id);
    }

    let claimedGrace: ReviewGraceSessionEntry | null = null;
    if (canReuseGraceSession) {
      claimedGrace = claimReviewGraceSession(host, ticket.id) ?? null;
      if (claimedGrace) {
        try {
          host.deps.db
            .prepare(
              "DELETE FROM scheduling_effects WHERE kind = 'stop_session' AND effect_key = ?",
            )
            .run(ticket.id);
        } catch {}
        workerToken = claimedGrace.workerToken;
      }
    }
    if (!workerToken) {
      workerToken = host.mcpGateway.issueToken({
        role: "worker",
        projectId: refreshedTicket.projectId,
        ticketId: refreshedTicket.id,
        assignmentId: assignment.id,
        allowedWorkspaceRoot: workerCwd,
        workItemId: refreshedTicket.itemId ?? workerWorkItemId ?? null,
        traceId: workerTraceId,
        ...(workerRootSpanId ? { rootSpanId: workerRootSpanId } : {}),
      });
    }
    const mcpHttpUrl = host.mcpGateway.getHttpMcpUrl(workerToken);

    // Fast pre-launch connectivity gate when waking from waiting_network
    if (refreshedTicket.retainedReason?.startsWith("waiting_network:")) {
      const probeRes = await host.connectivityProbe.check();
      if (!probeRes.reachable) {
        await host.handleWorkerFailure(
          refreshedTicket.id,
          null,
          workerToken,
          new Error(`network error: ${probeRes.detail ?? "no such host"}`),
          settings,
          assignment.id,
        );
        workerToken = "";
        return;
      }
    }

    const preStart = host.engine.getTicket(ticket.id);
    if (
      !preStart ||
      preStart.archivedAt !== null ||
      preStart.endedAt != null ||
      preStart.status !== "queued" ||
      preStart.activeAssignmentId !== assignment.id
    ) {
      host.slots.release(ticket.id);
      host.mcpGateway.revokeToken(workerToken);
      workerToken = "";
      return;
    }

    const isNetworkResume = Boolean(
      refreshedTicket.retainedReason?.startsWith("waiting_network:"),
    );
    const isHostRestartResume = Boolean(payload.recovery && !isNetworkResume);
    const resumeLines = [
      isPostCompletionFollowUp
        ? `工单 [${refreshedTicket.id}]（「${refreshedTicket.title}」）此前已合入主干 \`${refreshedTicket.targetBranch || "main"}\`，现由制作人唤醒继续增量迭代（第 ${assignment.attemptNo} 次尝试）。当前工作区已基于最新 HEAD 检出，请先核对已有合并结果，结合下方最新指令完成增量修改。`
        : isNetworkResume
          ? "此前运行因网络或进程中断暂停，现已恢复。请接着之前的进度继续完成本工单，完成后请调用收尾 MCP 工具汇报。"
          : isHostRestartResume
            ? `服务因升级或重启短暂中断，现已恢复执行（工单 [${refreshedTicket.id}]「${refreshedTicket.title}」第 ${assignment.attemptNo} 次尝试）。请先核对当前工作区已有进度，接着中断前的工作继续完成本工单，切勿重头重做；全部完成后请调用收尾 MCP 工具汇报。`
            : `工单 [${refreshedTicket.id}]（「${refreshedTicket.title}」）已恢复执行（第 ${assignment.attemptNo} 次尝试）。请先检查当前工作区已有变更，结合以下最新输入继续完成本工单。`,
    ];
    if (postCompletionFollowUpSection) {
      resumeLines.push(postCompletionFollowUpSection);
    }
    if (mergeResumeSection) {
      resumeLines.push(mergeResumeSection);
    }
    if (imageGenContractSection) {
      resumeLines.push("", imageGenContractSection);
    }
    if (videoGenContractSection) {
      resumeLines.push("", videoGenContractSection);
    }
    if (pendingInputs.length > 0) {
      resumeLines.push(
        "",
        "## 待处理输入",
        ...pendingInputs.map(
          (inp) => `- [triggerId=${inp.triggerId}] (${inp.kind}) ${inp.text}`,
        ),
      );
    }
    if (workerAttachmentLines.length > 0) {
      resumeLines.push(...workerAttachmentLines);
    }
    resumeLines.push("", buildOutputLanguageReminder(settings.outputLanguage));
    const resumePrompt = resumeLines.join("\n");

    host.ensureInputsRecordedInStream(
      refreshedTicket.projectId,
      refreshedTicket.id,
      assignment.id,
      pendingInputs,
    );
    host.workerStreams.beginTurn(ticket.id);

    let lastLiveBroadcastAt = 0;
    const notifyLiveLogUpdate = () => {
      const now = Date.now();
      if (now - lastLiveBroadcastAt >= 400) {
        lastLiveBroadcastAt = now;
        host.deps.onBroadcastDispatchUpdated?.(ticket.projectId);
      }
    };

    const workerPluginServers =
      host.mcpGateway.listAvailablePluginMcpServersForRole("worker", {
        projectId: refreshedTicket.projectId,
        engineType: project.engineType,
      });
    const injectedWorkerToolNames = buildWorkerToolsForSession(host.engine, {
      token: workerToken,
      role: "worker",
      projectId: refreshedTicket.projectId,
      ticketId: refreshedTicket.id,
      assignmentId: assignment.id,
      allowedWorkspaceRoot: workerCwd,
      createdAt: Date.now(),
    }).map((t) => t.name);
    getDefaultLocalDiagnosticLogger().logInfo({
      domain: "worker",
      event: "worker.dispatched",
      projectId: refreshedTicket.projectId,
      workItemId: refreshedTicket.itemId ?? undefined,
      ticketId: refreshedTicket.id,
      payload: {
        assignmentId: assignment.id,
        attemptNo: assignment.attemptNo,
        providerId: refreshedTicket.providerId,
        modelId: refreshedTicket.modelId ?? null,
        workspaceMode: activeLease?.mode ?? preflight.estimatedWorkspaceMode,
        accessMode: effectiveAccessMode,
      },
    });
    getDefaultLocalDiagnosticLogger().logDebug({
      domain: "worker",
      event: "worker.tools_injected",
      projectId: refreshedTicket.projectId,
      workItemId: refreshedTicket.itemId ?? undefined,
      ticketId: refreshedTicket.id,
      payload: {
        tools: injectedWorkerToolNames,
        pluginMcpServers: workerPluginServers.map(
          (s) => `${s.pluginId}/${s.serverName}`,
        ),
      },
    });
    const finalWorkerPrompt = appendPluginMcpPromptHints(
      workerPrompt,
      "worker",
      workerPluginServers,
    );
    const finalResumePrompt = appendPluginMcpPromptHints(
      resumePrompt,
      "worker",
      workerPluginServers,
    );
    let handle: DriverSessionHandle | null = null;
    if (claimedGrace) {
      const markedGrace = host.engine.markAssignmentRunning(
        ticket.id,
        assignment.id,
        claimedGrace.sessionId,
      );
      if (!markedGrace) {
        staleLaunchAborted = true;
        host.slots.release(ticket.id);
        if (workerToken) {
          host.mcpGateway.revokeToken(workerToken);
          workerToken = "";
        }
        await stopSessionWithTimeout(host.driver, claimedGrace.sessionId);
        return;
      }
      sessionId = claimedGrace.sessionId;
      host.state.activeSessionTokens.set(sessionId, workerToken);
      host.state.ticketActiveSessionId.set(ticket.id, sessionId);
      host.state.activityTracker.start(ticket.id);
      host.engine.markInputsDelivered(ticket.id, pendingIds);
      host.workerStreams.updateDeliveryStatusByTriggers(
        refreshedTicket.projectId,
        ticket.id,
        pendingInputs.map((i) => i.triggerId),
        "delivered",
      );
      host.workerStreams.recordSystemEvent({
        projectId: refreshedTicket.projectId,
        ticketId: ticket.id,
        assignmentId: assignment.id,
        subject: "session_started",
        body: `Worker #${assignment.attemptNo} (${refreshedTicket.providerId}${refreshedTicket.modelId ? ` · ${refreshedTicket.modelId}` : ""}) 已热复用宽限会话 (reviewGraceHit: ${claimedGrace.sessionId})`,
      });
      recordExecutionEvent(host.deps.db, {
        projectId: refreshedTicket.projectId,
        capsuleMessageId: host.getTicketCapsuleId(ticket.id),
        jobId: ticket.id,
        kind: "worker_started",
        fromNodeId: "coordinator",
        toNodeId: `worker:${ticket.id}`,
        actorRole: refreshedTicket.roleLabel,
        agentId: refreshedTicket.providerId,
        modelId: refreshedTicket.modelId,
        effectiveModelLabel: refreshedTicket.modelId || "默认模型",
        modelTier: refreshedTicket.modelTier ?? "t2",
        title: `热复用 ${refreshedTicket.roleLabel}：${refreshedTicket.title}`,
        detailMd: `会话 ${claimedGrace.sessionId} @ ${workerCwd} (reviewGrace=hit)`,
        status: "running",
      });
      host.projectTicketState(ticket.id);
      try {
        const graceRes = await host.driver.sendPrompt(
          claimedGrace.sessionId,
          finalResumePrompt,
          {
            ...(workerImages.length > 0 ? { images: workerImages } : {}),
          },
        );
        handle = {
          sessionId: claimedGrace.sessionId,
          providerId: refreshedTicket.providerId,
          modelId: refreshedTicket.modelId ?? null,
          text: graceRes.text,
          stopReason: graceRes.stopReason,
          usage: graceRes.usage ?? null,
        };
      } catch {
        if (host.state.closed || staleLaunchAborted) {
          throw new EffectShutdownAbortError("Server shutting down");
        }
        host.state.activeSessionTokens.delete(claimedGrace.sessionId);
        if (host.state.ticketActiveSessionId.get(ticket.id) === claimedGrace.sessionId) {
          host.state.ticketActiveSessionId.delete(ticket.id);
        }
        host.mcpGateway.revokeToken(workerToken);
        await stopSessionWithTimeout(host.driver, claimedGrace.sessionId);
        host.engine.markInputsUndelivered(ticket.id, pendingIds);
        sessionId = null;
        claimedGrace = null;
        workerToken = host.mcpGateway.issueToken({
          role: "worker",
          projectId: refreshedTicket.projectId,
          ticketId: refreshedTicket.id,
          assignmentId: assignment.id,
          allowedWorkspaceRoot: workerCwd,
          workItemId: refreshedTicket.itemId ?? workerWorkItemId ?? null,
          traceId: workerTraceId,
          ...(workerRootSpanId ? { rootSpanId: workerRootSpanId } : {}),
        });
      }
    }

    if (!handle) {
      const freshMcpHttpUrl = host.mcpGateway.getHttpMcpUrl(workerToken);
      const isReadOnlySandbox = effectiveAccessMode === "readonly";
      const readOnlyPaths = [
        ...workerImages.map((img) => img.absPath),
        ...(isReadOnlySandbox ? [runtimeEnv.skillsDir] : []),
      ];
      host.telemetryTracker.transitionPhase(ticket.id, "starting_cli", {
        projectId: refreshedTicket.projectId,
        assignmentId: assignment.id,
        workItemId: refreshedTicket.itemId ?? null,
        missionId: refreshedTicket.missionId ?? null,
        executorId: refreshedTicket.providerId,
        modelId: refreshedTicket.modelId,
        workspaceMode: activeLease?.mode ?? preflight.estimatedWorkspaceMode,
        workspacePath: workerCwd,
        branchName: refreshedTicket.branchName,
      });
      host.telemetryTracker.transitionPhase(ticket.id, "creating_session", {
        projectId: refreshedTicket.projectId,
        assignmentId: assignment.id,
      });
      handle = await host.driver.startSession({
        projectId: refreshedTicket.projectId,
        engineType: project.engineType,
        role: "worker",
        providerId: refreshedTicket.providerId,
        modelId: refreshedTicket.modelId,
        modelEffort: refreshedTicket.modelEffort ?? null,
        cwd: workerCwd,
        ticketId: refreshedTicket.id,
        assignmentId: assignment.id,
        initialPrompt: finalWorkerPrompt,
        ...(workerImages.length > 0 ? { images: workerImages } : {}),
        resumeSessionId: priorSessionId,
        resumePrompt: finalResumePrompt,
        accessMode: effectiveAccessMode,
        runtimeEnv,
        mcpToken: workerToken,
        mcpHttpUrl: freshMcpHttpUrl,
        sandboxPolicy: isReadOnlySandbox
          ? {
              ...WORKER_READONLY_SANDBOX_POLICY,
              allowedWorkspaceRoot: workerCwd,
              ...(readOnlyPaths.length > 0
                ? { allowedReadOnlyPaths: readOnlyPaths }
                : {}),
            }
          : {
              ...WORKER_SANDBOX_POLICY,
              allowedWorkspaceRoot: workerCwd,
              ...(readOnlyPaths.length > 0
                ? { allowedReadOnlyPaths: readOnlyPaths }
                : {}),
            },
      onModelResolved: (resolvedModel) => {
        if (!refreshedTicket.modelId && resolvedModel) {
          host.engine.updateAssignmentModel(
            ticket.id,
            assignment.id,
            resolvedModel,
            refreshedTicket.modelTier,
          );
        }
      },
      onSessionCreated: (sid, meta) => {
        const marked = host.engine.markAssignmentRunning(ticket.id, assignment.id, sid);
        if (!marked) {
          staleLaunchAborted = true;
          host.slots.release(ticket.id);
          if (workerToken) {
            host.mcpGateway.revokeToken(workerToken);
            workerToken = "";
          }
          void host.driver.stopSession(sid).catch(() => undefined);
          return;
        }
        sessionId = sid;
        host.state.activeSessionTokens.set(sid, workerToken);
        host.state.ticketActiveSessionId.set(ticket.id, sid);
        host.state.activityTracker.start(ticket.id);
        host.telemetryTracker.transitionPhase(ticket.id, "waiting_model", {
          projectId: refreshedTicket.projectId,
          assignmentId: assignment.id,
          workItemId: refreshedTicket.itemId ?? null,
          missionId: refreshedTicket.missionId ?? null,
          executorId: refreshedTicket.providerId,
          modelId: refreshedTicket.modelId,
          workspaceMode: activeLease?.mode ?? preflight.estimatedWorkspaceMode,
          workspacePath: workerCwd,
          branchName: refreshedTicket.branchName,
          lastActivitySummary: "会话已就绪，正在等待模型响应",
        });
        host.engine.markInputsDelivered(ticket.id, pendingIds);
        host.workerStreams.updateDeliveryStatusByTriggers(
          refreshedTicket.projectId,
          ticket.id,
          pendingInputs.map((i) => i.triggerId),
          "delivered",
        );
        const resumeAttempted = Boolean(priorSessionId);
        const sessionModeLabel = resumeAttempted
          ? meta?.resumed
            ? `已热恢复原会话（loadSession 命中: ${priorSessionId}）`
            : `loadSession 回退新建会话（原会话 ${priorSessionId} 不可恢复，已注入高保真交接上下文）`
          : meta?.resumed
            ? "已热恢复原会话"
            : "已启动会话";
        const loadSessionTag = resumeAttempted
          ? meta?.resumed
            ? "hit"
            : "fallback"
          : "fresh";
        host.workerStreams.recordSystemEvent({
          projectId: refreshedTicket.projectId,
          ticketId: ticket.id,
          assignmentId: assignment.id,
          subject: "session_started",
          body: `Worker #${assignment.attemptNo} (${refreshedTicket.providerId}${refreshedTicket.modelId ? ` · ${refreshedTicket.modelId}` : ""}) ${sessionModeLabel}`,
        });
        recordExecutionEvent(host.deps.db, {
          projectId: refreshedTicket.projectId,
          capsuleMessageId: host.getTicketCapsuleId(ticket.id),
          jobId: ticket.id,
          kind: "worker_started",
          fromNodeId: "coordinator",
          toNodeId: `worker:${ticket.id}`,
          actorRole: refreshedTicket.roleLabel,
          agentId: refreshedTicket.providerId,
          modelId: refreshedTicket.modelId,
          effectiveModelLabel: refreshedTicket.modelId || "默认模型",
          modelTier: refreshedTicket.modelTier ?? "t2",
          title: `启动 ${refreshedTicket.roleLabel}：${refreshedTicket.title}`,
          detailMd: `会话 ${sid} @ ${workerCwd} (loadSession=${loadSessionTag})`,
          status: "running",
        });
        host.projectTicketState(ticket.id);
      },
      onUpdate: (ev) => {
        const tracked = host.state.activityTracker.onEvent(ticket.id, ev);
        const rawRec =
          ev.raw && typeof ev.raw === "object" && !Array.isArray(ev.raw)
            ? (ev.raw as Record<string, unknown>)
            : null;
        const rawStatus =
          typeof rawRec?.status === "string" ? rawRec.status.toLowerCase() : "";
        if (
          ev.type === "tool_call_update" &&
          (rawStatus === "completed" || rawStatus === "failed")
        ) {
          const toolTitle =
            typeof rawRec?.title === "string" && rawRec.title.trim()
              ? rawRec.title.trim()
              : typeof ev.text === "string" && ev.text.trim()
                ? ev.text.trim().slice(0, 120)
                : "acp_tool";
          const toolKind =
            typeof rawRec?.kind === "string" && rawRec.kind.trim()
              ? rawRec.kind.trim()
              : null;
          getDefaultLocalDiagnosticLogger().log(
            rawStatus === "failed" ? "warn" : "debug",
            {
              domain: "worker",
              event: "worker.tool_call",
              projectId: ticket.projectId,
              workItemId: refreshedTicket.itemId ?? undefined,
              ticketId: ticket.id,
              payload: {
                toolName: toolTitle,
                toolKind,
                status: rawStatus === "failed" ? "error" : "ok",
              },
            },
          );
        }
        host.workerStreams.onAcpEvent(
          ticket.projectId,
          ticket.id,
          assignment.id,
          ev,
          tracked.activity,
        );
        if (tracked.loopDetected) {
          const loopTitle =
            tracked.loopDetected.kind === "file_edit_thrash"
              ? `单文件反复改写震荡预警 (${tracked.loopDetected.streak}x)`
              : tracked.loopDetected.kind === "prolonged_no_progress"
                ? `长时间无工具推进预警 (${tracked.loopDetected.streak}x)`
                : `工具连续失败预警 (${tracked.loopDetected.streak}x)`;
          recordExecutionEvent(host.deps.db, {
            projectId: ticket.projectId,
            capsuleMessageId: host.getTicketCapsuleId(ticket.id),
            jobId: ticket.id,
            kind: "watchdog_probe",
            fromNodeId: "coordinator",
            toNodeId: `worker:${ticket.id}`,
            actorRole: "监督",
            agentId: refreshedTicket.providerId,
            modelId: refreshedTicket.modelId,
            effectiveModelLabel: refreshedTicket.modelId || "默认模型",
            title: loopTitle,
            detailMd: tracked.loopDetected.toolTitle,
            status: "warning",
          });
          if (
            tracked.loopDetected.kind === "file_edit_thrash" &&
            tracked.loopDetected.targetFile
          ) {
            try {
              host.harness.analyzeTicketReworkAndPropose(ticket.projectId, {
                ticketId: ticket.id,
                title: ticket.title,
                kind: "protected_path",
                protectedPath: tracked.loopDetected.targetFile,
                rationale: `工单 [${ticket.id}] 连续 ${tracked.loopDetected.streak} 次修改 \`${tracked.loopDetected.targetFile}\` 引发震荡，建议审核是否将其加入 protected_paths。`,
              });
            } catch {}
          }
          const loopActionText =
            tracked.loopDetected.kind === "file_edit_thrash"
              ? `连续修改震荡 ${tracked.loopDetected.streak} 次`
              : tracked.loopDetected.kind === "prolonged_no_progress"
                ? `长时间无推进 (${tracked.loopDetected.streak} 次)`
                : `已连续失败 ${tracked.loopDetected.streak} 次`;
          host.insertDispatchMessage(ticket.projectId, {
            role: "dispatcher",
            kind: "text",
            contentMd: `注意：工单 [${ticket.id}]（「${ticket.title}」）的工具 \`${tracked.loopDetected.toolTitle}\` ${loopActionText}。系统未自动终止该 Worker，如需干预可在右侧抽屉发送插话指令或手动停止。`,
            status: "sent",
            payload: {
              ticketId: ticket.id,
              loopWarning: true,
              loopKind: tracked.loopDetected.kind,
              toolTitle: tracked.loopDetected.toolTitle,
              streak: tracked.loopDetected.streak,
            },
          });
          lastLiveBroadcastAt = Date.now();
          host.deps.onBroadcastDispatchUpdated?.(ticket.projectId);
        }

        if (tracked.changed) {
          const liveTicket = host.engine.getTicket(ticket.id);
          const liveStatus = (liveTicket?.status ?? "").trim().toLowerCase();
          const isTerminalOrSuperseded =
            !liveTicket ||
            liveTicket.activeAssignmentId !== assignment.id ||
            liveStatus === "merged" ||
            liveStatus === "stopped" ||
            liveStatus === "canceled" ||
            liveStatus === "cancelled" ||
            liveStatus === "failed";
          if (!isTerminalOrSuperseded) {
            let nextPhase: "waiting_model" | "waiting_user_approval" | "executing" = "executing";
            let activitySummary: string | undefined = tracked.activity.currentToolTitle ?? undefined;
            if (tracked.activity.phase === "initializing") {
              nextPhase = "waiting_model";
              activitySummary = "正在等待模型响应";
            } else if (tracked.activity.phase === "thinking") {
              nextPhase = "executing";
              activitySummary = tracked.activity.currentToolTitle || "正在思考分析";
            } else if (tracked.activity.phase === "responding") {
              nextPhase = "executing";
              activitySummary = tracked.activity.currentToolTitle || "正在生成回复";
            } else if (tracked.activity.phase === "waiting_human") {
              nextPhase = "waiting_user_approval";
              activitySummary = tracked.activity.currentToolTitle || "等待人工确认";
            } else {
              nextPhase = "executing";
              activitySummary = tracked.activity.currentToolTitle || "正在执行任务";
            }
            try {
              host.telemetryTracker.updateProgress(ticket.id, {
                projectId: ticket.projectId,
                assignmentId: assignment.id,
                phase: nextPhase,
                lastActivityAt: tracked.activity.lastEventAt,
                lastActivitySummary: activitySummary,
              });
            } catch (err) {
              console.warn(
                "[worker-runner] telemetry updateProgress failed:",
                redactSensitiveText(err instanceof Error ? err.message : String(err)),
              );
            }
          }
          notifyLiveLogUpdate();
        }
      },
    });
    }
    const postTurnTicket = host.engine.getTicket(ticket.id);
    host.workerStreams.flushActiveTurn(
      refreshedTicket.projectId,
      ticket.id,
      assignment.id,
      handle.text,
      host.state.activityTracker.get(ticket.id),
      {
        settleRunningToolsAs:
          postTurnTicket?.status === "failed" ||
          postTurnTicket?.status === "stopped" ||
          postTurnTicket?.status === "blocked"
            ? "failed"
            : "completed",
      },
    );

    const effectiveSessionId = sessionId ?? handle.sessionId;
    if (host.state.closed) {
      host.state.activityTracker.clear(ticket.id);
      host.slots.release(ticket.id);
      if (effectiveSessionId) {
        host.state.activeSessionTokens.delete(effectiveSessionId);
        await host.driver.stopSession(effectiveSessionId).catch(() => undefined);
      }
      if (workerToken) {
        host.mcpGateway.revokeToken(workerToken);
        workerToken = "";
      }
      throw new EffectShutdownAbortError("Server shutting down");
    }
    if (staleLaunchAborted) {
      host.state.activityTracker.clear(ticket.id);
      host.slots.release(ticket.id);
      if (effectiveSessionId) {
        host.state.activeSessionTokens.delete(effectiveSessionId);
        await host.driver.stopSession(effectiveSessionId).catch(() => undefined);
      }
      if (workerToken) {
        host.mcpGateway.revokeToken(workerToken);
        workerToken = "";
      }
      return;
    }
    if (!sessionId && effectiveSessionId) {
      const markedFallback = host.engine.markAssignmentRunning(
        ticket.id,
        assignment.id,
        effectiveSessionId,
      );
      if (!markedFallback) {
        host.state.activityTracker.clear(ticket.id);
        host.slots.release(ticket.id);
        await host.driver.stopSession(effectiveSessionId).catch(() => undefined);
        if (workerToken) {
          host.mcpGateway.revokeToken(workerToken);
          workerToken = "";
        }
        return;
      }
      sessionId = effectiveSessionId;
      host.state.activeSessionTokens.set(sessionId, workerToken);
      host.state.ticketActiveSessionId.set(ticket.id, sessionId);
      host.state.activityTracker.start(ticket.id);
      host.engine.markInputsDelivered(ticket.id, pendingIds);
      host.workerStreams.updateDeliveryStatusByTriggers(
        refreshedTicket.projectId,
        ticket.id,
        pendingInputs.map((i) => i.triggerId),
        "delivered",
      );
    }
    if (handle.modelId?.trim()) {
      host.deps.db
        .prepare(
          "UPDATE orca_worker_jobs SET runtime_detected_model = ?, updated_at = ? WHERE id = ?",
        )
        .run(handle.modelId.trim(), Date.now(), ticket.id);
    }
    logRuntimeEvent("info", "worker.runner", "ticket_dispatched", {
      projectId: refreshedTicket.projectId,
      ticketId: ticket.id,
      sessionId: effectiveSessionId || null,
      providerId: handle.providerId ?? null,
      modelId: handle.modelId ?? null,
    });
    recordWorkerTurnUsage(host, refreshedTicket, handle.usage ?? null, "start_or_grace");

    const currentAfterTurn = host.engine.getTicket(ticket.id);
    if (
      currentAfterTurn &&
      currentAfterTurn.activeAssignmentId !== assignment.id
    ) {
      if (effectiveSessionId) {
        host.state.activeSessionTokens.delete(effectiveSessionId);
        await host.driver
          .stopSession(effectiveSessionId)
          .catch(() => undefined);
      }
      if (workerToken) {
        host.mcpGateway.revokeToken(workerToken);
        workerToken = "";
      }
      return;
    }

    let after = host.engine.getTicket(ticket.id);
    const hasPendingHumanFollowUp =
      host.state.interruptedForSteerTickets.has(ticket.id) ||
      host.state.activeDeliverInputTickets.has(ticket.id) ||
      host.engine.listPendingInputs(ticket.id).length > 0;
    if (after && after.status === "running" && hasPendingHumanFollowUp) {
      host.state.interruptedForSteerTickets.delete(ticket.id);
      host.effects.rescheduleDueNow("deliver_input", ticket.id);
      host.effects.kick();
      host.projectTicketState(ticket.id);
      return;
    }

    if (after && after.status === "running") {
      // Silent-exit guard: preserve underlying follow-up error instead of swallowing it
      let followUpErr: unknown = null;
      try {
        const liveOutputLanguage = host.readSettingsSnapshot().outputLanguage;
        const reminderRes = await host.driver.sendPrompt(
          effectiveSessionId,
          [
            "注意：你已结束本轮输出但未调用收尾 MCP 工具。请立即提交更改并调用 `worker_request_merge`（隔离分支）或 `worker_report(state='ready'|'failed', summary=...)`。",
            buildOutputLanguageReminder(liveOutputLanguage),
          ].join("\n"),
        );
        recordWorkerTurnUsage(host, refreshedTicket, reminderRes?.usage ?? null, "silent_exit_reminder");
      } catch (err) {
        followUpErr = err;
      }
      after = host.engine.getTicket(ticket.id);
      if (after && after.status === "running") {
        const failureErr =
          followUpErr ??
          new Error(
            "Silent exit after reminder: Worker exited silently without reporting completion via MCP",
          );
        await host.handleWorkerFailure(
          ticket.id,
          effectiveSessionId,
          workerToken,
          failureErr,
          settings,
          assignment.id,
        );
        workerToken = "";
        return;
      }
    }

    if (after && (after.status === "ready_to_merge" || after.status === "merging")) {
      // Elastic 5-state lifecycle: always free concurrency slot immediately upon entering merge/review gate.
      host.slots.release(ticket.id);
      host.state.activityTracker.clear(ticket.id);
      const isReadOnlyTask =
        enteredConcurrentReadOnly || isReadOnlyNonCodingTicket(after);
      const runtimePolicy = host.engine.resolveProjectRuntimePolicy(after.projectId);
      const graceMs = runtimePolicy.workerReviewGraceMs;
      if (!isReadOnlyTask && graceMs > 0 && effectiveSessionId && !host.state.closed) {
        if (host.state.ticketActiveSessionId.get(ticket.id) === effectiveSessionId) {
          host.state.ticketActiveSessionId.delete(ticket.id);
        }
        const nowPark = Date.now();
        parkReviewGraceSession(
          host,
          {
            ticketId: ticket.id,
            projectId: ticket.projectId,
            sessionId: effectiveSessionId,
            workerToken,
            providerId: refreshedTicket.providerId,
            modelId: refreshedTicket.modelId,
            modelEffort: refreshedTicket.modelEffort ?? null,
            cwd: workerCwd,
            parkedAt: nowPark,
            expiresAt: nowPark + graceMs,
          },
          graceMs,
        );
      } else {
        await releaseReviewGraceSession(host, ticket.id);
        if (effectiveSessionId) {
          host.state.activeSessionTokens.delete(effectiveSessionId);
          if (host.state.ticketActiveSessionId.get(ticket.id) === effectiveSessionId) {
            host.state.ticketActiveSessionId.delete(ticket.id);
          }
          await stopSessionWithTimeout(host.driver, effectiveSessionId);
        }
        if (workerToken) {
          host.mcpGateway.revokeToken(workerToken);
          workerToken = "";
        }
      }
    } else if (
      after &&
      after.status !== "running" &&
      after.status !== "waiting_human"
    ) {
      host.state.activityTracker.clear(ticket.id);
      await releaseReviewGraceSession(host, ticket.id);
      if (effectiveSessionId) {
        host.state.activeSessionTokens.delete(effectiveSessionId);
        if (host.state.ticketActiveSessionId.get(ticket.id) === effectiveSessionId) {
          host.state.ticketActiveSessionId.delete(ticket.id);
        }
        await stopSessionWithTimeout(host.driver, effectiveSessionId);
      }
      if (workerToken) {
        host.mcpGateway.revokeToken(workerToken);
        workerToken = "";
      }
    } else if (after && after.status === "running") {
      host.projectTicketState(ticket.id);
    }
  } catch (err) {
    if (err instanceof EffectShutdownAbortError || host.state.closed) {
      host.workerStreams.flushActiveTurn(
        ticket.projectId,
        ticket.id,
        assignment.id,
        null,
        host.state.activityTracker.get(ticket.id),
        { settleRunningToolsAs: "failed" },
      );
      host.state.activityTracker.clear(ticket.id);
      host.slots.release(ticket.id);
      if (sessionId) {
        host.state.activeSessionTokens.delete(sessionId);
        await host.driver.stopSession(sessionId).catch(() => undefined);
      }
      if (workerToken) {
        host.mcpGateway.revokeToken(workerToken);
        workerToken = "";
      }
      throw err instanceof EffectShutdownAbortError
        ? err
        : new EffectShutdownAbortError("Server shutting down");
    }
    if (err instanceof EffectLaterError) {
      host.state.activityTracker.clear(ticket.id);
      host.slots.release(ticket.id);
      if (workerToken) {
        host.mcpGateway.revokeToken(workerToken);
      }
      throw err;
    }
    if (staleLaunchAborted) {
      host.state.activityTracker.clear(ticket.id);
      host.slots.release(ticket.id);
      if (sessionId) {
        host.state.activeSessionTokens.delete(sessionId);
        await host.driver.stopSession(sessionId).catch(() => undefined);
      }
      if (workerToken) {
        host.mcpGateway.revokeToken(workerToken);
      }
      return;
    }
    const afterErr = host.engine.getTicket(ticket.id);
    if (afterErr && afterErr.activeAssignmentId !== assignment.id) {
      if (sessionId) {
        host.state.activeSessionTokens.delete(sessionId);
        await host.driver.stopSession(sessionId).catch(() => undefined);
      }
      if (workerToken) {
        host.mcpGateway.revokeToken(workerToken);
        workerToken = "";
      }
      return;
    }
    const interruptedForSteer =
      sessionId &&
      afterErr &&
      afterErr.status === "running" &&
      (host.state.interruptedForSteerTickets.has(ticket.id) ||
        host.state.activeDeliverInputTickets.has(ticket.id) ||
        host.engine.listPendingInputs(ticket.id).length > 0);
    if (interruptedForSteer) {
      host.state.interruptedForSteerTickets.delete(ticket.id);
      host.effects.rescheduleDueNow("deliver_input", ticket.id);
      host.effects.kick();
      host.projectTicketState(ticket.id);
      return;
    }
    await host.handleWorkerFailure(
      ticket.id,
      sessionId,
      workerToken,
      err,
      host.readSettingsSnapshot(),
      assignment.id,
    );
    }
  } finally {
    if (activeLease?.lockMode === "shared_read") {
      host.workspaceManager.releaseLeaseLock(activeLease.workspaceId);
    }
    if (enteredConcurrentReadOnly) {
      host.state.concurrentReadOnlyTickets.delete(ticket.id);
    }
    if (acquiredSerialLease) {
      host.releaseSerialSharedLease(ticket.projectId, ticket.id);
    }
  }
    },
  );
}

export async function handleDeliverInputEffect(
  host: OrchestratorHost,
  ticketId: string): Promise<void> {
  const ticket = host.engine.getTicket(ticketId);
  if (!ticket || !ticket.activeAssignmentId) return;
  if (
    ticket.endedAt != null ||
    ticket.status === "stopped" ||
    ticket.status === "merged" ||
    ticket.status === "ready_to_merge" ||
    ticket.status === "merging" ||
    ticket.status === "merge_blocked"
  ) {
    return;
  }

  const pending = host.engine.listPendingInputs(ticketId);
  if (pending.length === 0) return;

  const asg = host.engine.getAssignment(ticket.activeAssignmentId);
  if (
    !asg ||
    asg.status === "completed" ||
    asg.status === "stopped" ||
    asg.status === "failed"
  ) {
    return;
  }
  if (!asg.driverSessionId) {
    throw new EffectLaterError(50, "Worker session still initializing");
  }

  const inputIds = pending.map((i) => i.id);
  const triggerIds = pending.map((i) => i.triggerId);
  host.ensureInputsRecordedInStream(ticket.projectId, ticketId, asg.id, pending);
  const followUpImages = host.attachments.listPromptImagesForTriggers(
    ticket.projectId,
    triggerIds,
  );
  if (followUpImages.length > 0) {
    const deliverSettings = host.readSettingsSnapshot();
    const rawProvList =
      host.driver.getCachedProviders?.() ??
      host.state.lastKnownProviders ??
      (await host.driver.listProviders(false).catch(() => []));
    const anyHasModels = rawProvList.some(
      (p) => Array.isArray(p.models) && p.models.length > 0,
    );
    if (anyHasModels) {
      const effModelForVision = await host.resolveEffectiveModelId(
        ticket.providerId,
        ticket.modelId,
      );
      const visionCheck = await host.resolveCapabilityDispatch({
        settings: deliverSettings,
        request: {
          activity: ticket.activityId ?? "code_build",
          difficulty: ticket.taskDifficulty ?? "medium",
          requiredCapabilities: ticket.requiredCapabilities ?? [],
          phase: "initial",
          contextHints: {
            hasImages: true,
            explicitOverride: {
              providerId: ticket.providerId,
              modelId: effModelForVision ?? "",
            },
          },
          strictExplicitOverride: true,
        },
      });
      if (!visionCheck.resolved) {
        const { visitedPools, handoffCount } = host.collectTicketVisitedPools(ticketId);
        const fo = await host.resolveFailoverForTarget({
          currentProviderId: ticket.providerId,
          currentModelId: effModelForVision,
          currentEffort: ticket.modelEffort ?? null,
          activity: ticket.activityId,
          difficulty: ticket.taskDifficulty,
          requiredCapabilities: ticket.requiredCapabilities,
          hasImages: true,
          taskType: ticket.taskType ?? "coding",
          ticketModelTier: ticket.modelTier,
          settings: deliverSettings,
          visitedPools,
          handoffCount,
        });
        host.clearWaitingHumanTimer(ticketId);
        host.state.activityTracker.clear(ticketId);
        if (asg.driverSessionId) {
          host.state.activeSessionTokens.delete(asg.driverSessionId);
          await host.driver.stopSession(asg.driverSessionId).catch(() => undefined);
        }
        if (fo.switched) {
          const inter = host.recordAndAnnounceWorkerHandoff({
            ticket,
            fromAssignmentId: asg.id,
            fromProviderId: ticket.providerId,
            fromModelId: effModelForVision,
            toProviderId: fo.providerId,
            toModelId: fo.modelId,
            toTier: fo.modelTier,
            reason: "capability_reroute:vision",
            detailText: `追单附带图片，当前模型不支持视觉能力，自动交接至视觉模型：${ticket.providerId}${effModelForVision ? ` / ${effModelForVision}` : ""} → ${fo.providerId} / ${fo.modelId}`,
            dispatchDecision: fo.dispatchDecision ?? null,
          });
          const nextReqCaps = Array.from(
            new Set<ModelCapabilityId>([
              ...(ticket.requiredCapabilities ?? []),
              "vision",
            ]),
          );
          host.engine.failoverTicket(ticketId, {
            providerId: fo.providerId,
            modelId: fo.modelId,
            modelEffort: fo.modelEffort ?? null,
            modelTier: fo.modelTier,
            requiredCapabilities: nextReqCaps,
            dispatchDecision: fo.dispatchDecision ?? null,
            reason: "追单附带图片需要 vision 视觉能力，已切换至视觉模型继续处理",
            isCrossCliHandoff: fo.providerId !== ticket.providerId,
            handoffInteractionId: inter.id,
          });
          host.effects.kick();
          host.projectTicketState(ticketId);
          return;
        }
        if (fo.dispatchDecision) {
          host.engine.updateTicketDispatchDecision(ticketId, fo.dispatchDecision);
        }
        host.slots.release(ticketId);
        host.engine.workerReport(ticketId, {
          state: "failed",
          summary: fo.userMessage,
        });
        host.recordTerminalFailureArtifacts(
          ticket.projectId,
          ticketId,
          ticket,
          "failed",
          fo.userMessage,
          "terminal_failure",
        );
        cleanupTicketRuntimeState(host, ticketId, { reason: "fail", projectId: ticket.projectId, sessionId: asg.driverSessionId });
        host.projectTicketState(ticketId);
        return;
      }
    }
  }
  const formattedLines = pending.map(
    (inp) => `[triggerId=${inp.triggerId}] (${inp.kind}): ${inp.text}`,
  );
  if (pending.some((inp) => inp.fromHuman)) {
    formattedLines.push(
      "（制作人在实时会话中发来直接消息，请先在对话中清晰回应制作人的提问/要求，然后继续推进并完成本工单；若需要制作人进一步拍板请调用 worker_report(state='blocked', humanAction=...)；全部完成后调用收尾 MCP 工具。）",
    );
  }
  if (followUpImages.length > 0) {
    formattedLines.push(
      "附带图片（只读路径）：",
      ...followUpImages.map(
        (img) =>
          `- ${img.name} (${img.mimeType}, ${Math.max(1, Math.round(img.sizeBytes / 1024))} KB): ${img.absPath}`,
      ),
    );
  }
  formattedLines.push(
    buildOutputLanguageReminder(host.readSettingsSnapshot().outputLanguage),
  );
  const formatted = formattedLines.join("\n\n");
  const inputIdSet = new Set(inputIds);
  let dispatched = false;
  host.state.activeDeliverInputTickets.add(ticketId);
  host.workerStreams.beginTurn(ticketId);
  try {
    const promptRes = await host.driver.sendPrompt(asg.driverSessionId, formatted, {
      ...(followUpImages.length > 0 ? { images: followUpImages } : {}),
      shouldSkip: () => {
        const curTicket = host.engine.getTicket(ticketId);
        if (
          !curTicket ||
          curTicket.endedAt != null ||
          curTicket.activeAssignmentId !== asg.id ||
          (curTicket.status !== "running" && curTicket.status !== "waiting_human")
        ) {
          return true;
        }
        const stillPending = host.engine.listPendingInputs(ticketId);
        return !stillPending.some((inp) => inputIdSet.has(inp.id));
      },
      onDispatched: () => {
        dispatched = true;
        host.engine.markInputsDelivered(ticketId, inputIds);
        host.workerStreams.updateDeliveryStatusByTriggers(
          ticket.projectId,
          ticketId,
          triggerIds,
          "delivered",
        );
      },
    });
    if (promptRes?.stopReason === "skipped") {
      return;
    }
    recordWorkerTurnUsage(host, ticket, promptRes?.usage ?? null, "deliver_input");
    if (host.state.closed) {
      if (dispatched) {
        host.engine.markInputsUndelivered(ticketId, inputIds);
      }
      host.workerStreams.flushActiveTurn(
        ticket.projectId,
        ticketId,
        asg.id,
        promptRes?.text ?? null,
        host.state.activityTracker.get(ticketId),
        { settleRunningToolsAs: "failed" },
      );
      throw new EffectShutdownAbortError("Server shutting down");
    }
    if (!dispatched) {
      host.engine.markInputsDelivered(ticketId, inputIds);
      host.workerStreams.updateDeliveryStatusByTriggers(
        ticket.projectId,
        ticketId,
        triggerIds,
        "delivered",
      );
    }
    host.workerStreams.flushActiveTurn(
      ticket.projectId,
      ticketId,
      asg.id,
      promptRes?.text ?? null,
      host.state.activityTracker.get(ticketId),
      { settleRunningToolsAs: "completed" },
    );
    const afterSend = host.engine.getTicket(ticketId);
    if (!afterSend || afterSend.status === "stopped" || afterSend.status === "merged") {
      return;
    }
    host.projectTicketState(ticketId);
  } catch (err) {
    if (err instanceof EffectShutdownAbortError || host.state.closed) {
      if (dispatched) {
        host.engine.markInputsUndelivered(ticketId, inputIds);
      }
      host.workerStreams.flushActiveTurn(
        ticket.projectId,
        ticketId,
        asg.id,
        null,
        host.state.activityTracker.get(ticketId),
        { settleRunningToolsAs: "failed" },
      );
      throw err instanceof EffectShutdownAbortError
        ? err
        : new EffectShutdownAbortError("Server shutting down");
    }
    const latest = host.engine.getTicket(ticketId);
    const latestAsg = host.engine.getAssignment(asg.id);
    if (
      !latest ||
      latest.endedAt != null ||
      latest.status === "stopped" ||
      latest.status === "merged" ||
      latest.status === "ready_to_merge" ||
      latest.status === "merging" ||
      latest.status === "merge_blocked" ||
      (latest.activeAssignmentId && latest.activeAssignmentId !== asg.id) ||
      latestAsg?.status === "completed"
    ) {
      return;
    }

    const errMsg = err instanceof Error ? err.message : String(err);
    host.workerStreams.flushActiveTurn(
      latest.projectId,
      ticketId,
      asg.id,
      null,
      host.state.activityTracker.get(ticketId),
      { settleRunningToolsAs: "failed" },
    );

    const deliverSettings = host.readSettingsSnapshot();
    const effectiveWorkerModelForCheck = await host.resolveEffectiveModelId(
      latest.providerId,
      latest.modelId,
    );
    const deliverPoolId = host.extractPoolIdForTarget(
      latest.providerId,
      effectiveWorkerModelForCheck,
      errMsg,
    );
    const deliverRecovery =
      classifyFailure(errMsg) === "quota_exhausted"
        ? {
            action: "failover_quota" as const,
            resetHint: parseQuotaResetHint(errMsg).resetHint,
            suggestedCooldownMs: parseQuotaResetHint(errMsg).suggestedCooldownMs,
          }
        : await evaluateRecoveryDecision({
            key: `deliver:${ticketId}`,
            rateLimitKey: host.quotaCooldowns.buildPoolKey(latest.providerId, deliverPoolId),
            errorMessage: errMsg,
            rawError: err,
            providerId: latest.providerId,
            modelId: latest.modelId,
            tracker: host.state.recoveryTracker,
            connectivityProbe: host.connectivityProbe,
            maxAutoHealRounds: 0,
            treatRepeatedRateLimitAsCooldown:
              deliverSettings.modelFallbackPolicy.treatRepeatedRateLimitAsCooldown,
          });
    if (deliverRecovery.action === "waiting_auth_recovery") {
      if (dispatched) {
        host.engine.markInputsUndelivered(ticketId, inputIds);
      }
      host.clearWaitingHumanTimer(ticketId);
      host.state.activityTracker.clear(ticketId);
      markProviderAuthDirty(
        latest.providerId,
        deliverRecovery.summary,
        deliverRecovery.category,
      );
      const updated = host.engine.markTicketWaitingAuthRecovery(ticketId, {
        category: deliverRecovery.category,
        summary: deliverRecovery.summary,
        recoveryHint: deliverRecovery.recoveryHint,
        detail: {
          providerId: latest.providerId,
          modelId: latest.modelId,
          ...(deliverRecovery.rpcCode !== undefined
            ? { rpcCode: deliverRecovery.rpcCode }
            : {}),
        },
      });
      host.telemetryTracker.transitionPhase(ticketId, "waiting_auth_recovery", {
        projectId: latest.projectId,
        assignmentId: asg.id,
        workItemId: latest.itemId ?? null,
        missionId: latest.missionId ?? null,
        executorId: latest.providerId,
        modelId: latest.modelId,
        errorCategory: deliverRecovery.category,
        errorSummary: deliverRecovery.summary,
        waitingReason: deliverRecovery.recoveryHint,
        workspaceMode: mapLegacyWorkspaceMode(
          latest.requestedWorkspaceMode ?? latest.workspaceMode,
        ),
        workspacePath: latest.worktreePath,
        branchName: latest.branchName,
      });
      host.recordTerminalFailureArtifacts(
        latest.projectId,
        ticketId,
        updated,
        "blocked",
        deliverRecovery.userMessage || deliverRecovery.summary,
        deliverRecovery.category,
      );
      host.projectTicketState(ticketId);
      return;
    }
    if (deliverRecovery.action === "fail_fast") {
      if (dispatched) {
        host.engine.markInputsUndelivered(ticketId, inputIds);
      }
      host.clearWaitingHumanTimer(ticketId);
      host.state.activityTracker.clear(ticketId);
      if (asg.driverSessionId) {
        host.state.activeSessionTokens.delete(asg.driverSessionId);
        await host.driver.stopSession(asg.driverSessionId).catch(() => undefined);
      }
      host.slots.release(ticketId);
      const updated = host.engine.markTicketFastFailed(ticketId, {
        category: deliverRecovery.category,
        summary: deliverRecovery.summary,
        recoveryHint: deliverRecovery.recoveryHint,
        detail: {
          providerId: latest.providerId,
          modelId: latest.modelId,
          ...(deliverRecovery.rpcCode !== undefined
            ? { rpcCode: deliverRecovery.rpcCode }
            : {}),
        },
        requiresUserAction: true,
      });
      host.telemetryTracker.transitionPhase(ticketId, "failed", {
        projectId: latest.projectId,
        assignmentId: asg.id,
        workItemId: latest.itemId ?? null,
        missionId: latest.missionId ?? null,
        executorId: latest.providerId,
        modelId: latest.modelId,
        errorCategory: deliverRecovery.category,
        errorSummary: deliverRecovery.summary,
        waitingReason: deliverRecovery.recoveryHint,
        workspaceMode: mapLegacyWorkspaceMode(
          latest.requestedWorkspaceMode ?? latest.workspaceMode,
        ),
        workspacePath: latest.worktreePath,
        branchName: latest.branchName,
      });
      host.recordTerminalFailureArtifacts(
        latest.projectId,
        ticketId,
        updated,
        "failed",
        deliverRecovery.userMessage || deliverRecovery.summary,
        deliverRecovery.category,
      );
      cleanupTicketRuntimeState(host, ticketId, {
        reason: "fail",
        projectId: latest.projectId,
        sessionId: asg.driverSessionId,
      });
      host.projectTicketState(ticketId);
      return;
    }
    if (deliverRecovery.action === "failover_quota") {
      const effectiveWorkerModel = effectiveWorkerModelForCheck;
      const poolId = deliverPoolId;
      host.quotaCooldowns.markPoolExhausted({
        providerId: latest.providerId,
        poolId,
        lastError: errMsg,
        resetHint: deliverRecovery.resetHint,
        cooldownMs: deliverRecovery.suggestedCooldownMs,
        source: "runtime_error",
      });
      const { visitedPools, handoffCount } = host.collectTicketVisitedPools(ticketId);
      visitedPools.add(host.quotaCooldowns.buildPoolKey(latest.providerId, poolId));
      const fo = await host.resolveFailoverForTarget({
        currentProviderId: latest.providerId,
        currentModelId: effectiveWorkerModel,
        currentEffort: latest.modelEffort ?? null,
        activity: latest.activityId,
        difficulty: latest.taskDifficulty,
        requiredCapabilities: latest.requiredCapabilities,
        hasImages: followUpImages.length > 0,
        taskType: latest.taskType ?? "coding",
        ticketModelTier: latest.modelTier,
        settings: deliverSettings,
        visitedPools,
        handoffCount,
      });

      if (fo.switched && fo.mode === "same_cli_hot_switch" && host.driver.switchSessionModel) {
        const hotSwitched = await host.driver
          .switchSessionModel(asg.driverSessionId, fo.modelId, fo.modelEffort ?? null)
          .catch(() => false);
        if (hotSwitched) {
          host.engine.updateAssignmentModel(
            ticketId,
            asg.id,
            fo.modelId,
            fo.modelTier,
            fo.modelEffort,
          );
          if (fo.dispatchDecision) {
            host.engine.updateTicketDispatchDecision(ticketId, fo.dispatchDecision);
          }
          const inter = host.recordAndAnnounceWorkerHandoff({
            ticket: latest,
            fromAssignmentId: asg.id,
            fromProviderId: latest.providerId,
            fromModelId: latest.modelId,
            toProviderId: fo.providerId,
            toModelId: fo.modelId,
            toTier: fo.modelTier,
            reason: `quota_exhausted:${deliverRecovery.resetHint ?? "limit"}`,
            detailText: `同 CLI 会话内无损热切换模型：${latest.providerId}${latest.modelId ? ` / ${latest.modelId}` : ""} → ${fo.providerId} / ${fo.modelId}`,
            dispatchDecision: fo.dispatchDecision ?? null,
          });
          attachTargetAssignmentToInteraction(host.deps.db, inter.id, {
            toAssignmentId: asg.id,
          });
          try {
            const retryPromptRes = await host.driver.sendPrompt(
              asg.driverSessionId,
              formatted,
              {
                ...(followUpImages.length > 0 ? { images: followUpImages } : {}),
                onDispatched: () => {
                  dispatched = true;
                  host.engine.markInputsDelivered(ticketId, inputIds);
                  host.workerStreams.updateDeliveryStatusByTriggers(
                    latest.projectId,
                    ticketId,
                    triggerIds,
                    "delivered",
                  );
                },
              },
            );
            host.workerStreams.flushActiveTurn(
              latest.projectId,
              ticketId,
              asg.id,
              retryPromptRes?.text ?? null,
              host.state.activityTracker.get(ticketId),
              { settleRunningToolsAs: "completed" },
            );
            recordWorkerTurnUsage(host, latest, retryPromptRes?.usage ?? null, "deliver_input_retry");
            host.projectTicketState(ticketId);
            return;
          } catch {
            // Fall through to full failover / termination below if secondary model also fails
          }
        }
      }

      if (dispatched) {
        host.engine.markInputsUndelivered(ticketId, inputIds);
      }
      host.clearWaitingHumanTimer(ticketId);
      host.state.activityTracker.clear(ticketId);
      if (asg.driverSessionId) {
        host.state.activeSessionTokens.delete(asg.driverSessionId);
        await host.driver.stopSession(asg.driverSessionId).catch(() => undefined);
      }

      if (fo.switched) {
        const inter = host.recordAndAnnounceWorkerHandoff({
          ticket: latest,
          fromAssignmentId: asg.id,
          fromProviderId: latest.providerId,
          fromModelId: latest.modelId,
          toProviderId: fo.providerId,
          toModelId: fo.modelId,
          toTier: fo.modelTier,
          reason: `quota_exhausted:${deliverRecovery.resetHint ?? "limit"}`,
          detailText: `订阅额度达上限，追单自动交接：${latest.providerId}${latest.modelId ? ` / ${latest.modelId}` : ""} → ${fo.providerId} / ${fo.modelId}`,
          dispatchDecision: fo.dispatchDecision ?? null,
        });
        host.engine.failoverTicket(ticketId, {
          providerId: fo.providerId,
          modelId: fo.modelId,
          modelEffort: fo.modelEffort ?? null,
          modelTier: fo.modelTier,
          dispatchDecision: fo.dispatchDecision ?? null,
          reason: errMsg,
          isCrossCliHandoff: fo.providerId !== latest.providerId,
          handoffInteractionId: inter.id,
        });
        host.projectTicketState(ticketId);
        return;
      }

      host.slots.release(ticketId);
      host.engine.workerReport(ticketId, {
        state: "failed",
        summary: fo.userMessage,
      });
      host.recordTerminalFailureArtifacts(
        latest.projectId,
        ticketId,
        latest,
        "failed",
        fo.userMessage,
        "quota_exhausted",
      );
      cleanupTicketRuntimeState(host, ticketId, { reason: "fail", projectId: latest.projectId, sessionId: asg.driverSessionId });
      host.projectTicketState(ticketId);
      return;
    }

    if (dispatched) {
      host.engine.markInputsUndelivered(ticketId, inputIds);
    }
    host.clearWaitingHumanTimer(ticketId);
    host.engine.retryTicket(ticketId, { priorityHuman: true });
    host.projectTicketState(ticketId);
  } finally {
    host.state.activeDeliverInputTickets.delete(ticketId);
  }
}

export function recordTerminalFailureArtifacts(
  host: OrchestratorHost,
  
  projectId: string,
  ticketId: string,
  ticket: SchedulingTicket | null,
  statusLabel: string,
  summary: string,
  category?: string,
): void {
  const hasWorktree = Boolean(ticket?.worktreePath?.trim());
  const rawSafeSummary = redactSensitiveText(summary);
  const safeSummary = hasWorktree
    ? rawSafeSummary
    : rawSafeSummary
        .replace(/，?已停止并保留现场[。.]?/g, "，已停止调度。")
        .replace(/，?已保留现场工作区[。.]?/g, "")
        .trim();
  const normalizedFingerprintSource = `${ticketId}::${category ?? "unknown"}::${safeSummary
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200)}`;
  const errorFingerprint = crypto
    .createHash("sha256")
    .update(normalizedFingerprintSource)
    .digest("hex")
    .slice(0, 16);
  const latestAsgs = host.engine.listAssignments(ticketId);
  const attemptNo = latestAsgs.length > 0 ? latestAsgs[latestAsgs.length - 1]!.attemptNo : 1;
  const coveredByProgressCapsule = Boolean(ticket?.missionId || ticket?.ownerMemberId);

  recordExecutionEvent(host.deps.db, {
    projectId,
    capsuleMessageId: host.getTicketCapsuleId(ticketId),
    jobId: ticketId,
    kind: "worker_failed",
    fromNodeId: `worker:${ticketId}`,
    toNodeId: "coordinator",
    actorRole: ticket?.roleLabel ?? "开发",
    agentId: ticket?.providerId ?? "antigravity",
    modelId: ticket?.modelId ?? null,
    effectiveModelLabel: ticket?.modelId || "默认模型",
    title: `工单受阻：${ticket?.title ?? ticketId}`,
    detailMd: safeSummary.slice(0, 320),
    status: statusLabel,
  });

  const existingErrRows = host.deps.db
    .prepare(
      `SELECT payload_json FROM dispatch_messages
       WHERE project_id = ? AND kind = 'error'
       ORDER BY created_at DESC, rowid DESC
       LIMIT 20`,
    )
    .all(projectId) as Array<{ payload_json: string }>;
  const isDuplicateError = existingErrRows.some((row) => {
    try {
      const p = JSON.parse(row.payload_json) as {
        ticketId?: string;
        errorFingerprint?: string;
      };
      return p.ticketId === ticketId && p.errorFingerprint === errorFingerprint;
    } catch {
      return false;
    }
  });
  if (isDuplicateError) {
    return;
  }

  host.insertDispatchMessage(projectId, {
    role: "system",
    kind: "error",
    contentMd: `工单 ${ticketId}（${ticket?.title ?? ticketId}）失败：${safeSummary}`,
    status: "sent",
    payload: {
      ticketId,
      errorFingerprint,
      attemptNo,
      coveredByProgressCapsule,
      ...(category ? { category } : {}),
    },
  });
}

const CANDIDATE_PATH_ROOT_PREFIXES = new Set([
  "src",
  "apps",
  "packages",
  "docs",
  "scripts",
  "assets",
  "Assets",
  "Packages",
  "ProjectSettings",
  "tests",
  "plugins",
  "config",
]);

function extractCandidateTargetPathsFromTicket(
  ticket: Pick<SchedulingTicket, "title" | "mandate" | "sprintContract">,
): string[] {
  const seen = new Set<string>();
  const addNormalized = (raw: string) => {
    const trimmed = raw
      .trim()
      .replace(/\\/g, "/")
      .replace(/^\.\//, "")
      .replace(/[.,;:!?)'"`]+$/, "")
      .replace(/\/+$/, "");
    if (
      !trimmed ||
      trimmed.startsWith("/") ||
      trimmed.includes("://") ||
      trimmed.split("/").some((seg) => !seg || seg === ".." || seg === ".") ||
      trimmed.startsWith("gs/ticket/")
    ) {
      return;
    }
    const base = trimmed.slice(trimmed.lastIndexOf("/") + 1);
    const root = trimmed.split("/")[0] ?? "";
    const hasExt = /\.[A-Za-z0-9]{1,8}$/.test(base);
    if (!hasExt && !CANDIDATE_PATH_ROOT_PREFIXES.has(root)) {
      return;
    }
    seen.add(trimmed);
  };

  for (const tf of ticket.sprintContract?.targetFiles ?? []) {
    if (typeof tf === "string") addNormalized(tf);
  }
  const combined = `${ticket.title ?? ""}\n${ticket.mandate ?? ""}`;
  const pathRe = /(?<![:/\w.-])([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+\/?)/g;
  for (const match of combined.matchAll(pathRe)) {
    if (seen.size >= 16) break;
    if (match[1]) addNormalized(match[1]);
  }
  return Array.from(seen).slice(0, 16);
}

export function isTicketImmuneToFailure(
  host: OrchestratorHost,
  
  ticket: SchedulingTicket | null,
  assignmentId?: string | null,
): boolean {
  if (!ticket || ticket.endedAt != null) {
    return true;
  }
  if (
    ticket.status === "stopped" ||
    ticket.status === "failed" ||
    ticket.status === "blocked" ||
    ticket.status === "merged" ||
    ticket.status === "ready_to_merge" ||
    ticket.status === "merging" ||
    ticket.status === "merge_blocked" ||
    ticket.status === "waiting_human"
  ) {
    return true;
  }
  if (assignmentId) {
    if (
      ticket.activeAssignmentId &&
      ticket.activeAssignmentId !== assignmentId
    ) {
      return true;
    }
    const asg = host.engine.getAssignment(assignmentId);
    if (
      asg &&
      (asg.status === "completed" ||
        asg.status === "failed" ||
        asg.status === "stopped")
    ) {
      return true;
    }
    // Fix 5-step retry deadlock: an 'interrupted' assignment is ONLY immune when the ticket
    // is no longer queued on that active assignment (e.g. watchdog-aborted or superseded).
    if (
      asg &&
      asg.status === "interrupted" &&
      (ticket.status !== "queued" || ticket.activeAssignmentId !== assignmentId)
    ) {
      return true;
    }
  }
  return false;
}

export async function handleWorkerFailure(
  host: OrchestratorHost,
  
  ticketId: string,
  sessionId: string | null,
  workerToken: string,
  rawErr: unknown,
  settings: StudioSettingsSnapshot,
  assignmentId?: string | null,
): Promise<void> {
  host.state.activityTracker.clear(ticketId);
  host.clearWaitingHumanTimer(ticketId);
  if (sessionId) {
    host.state.activeSessionTokens.delete(sessionId);
    await stopSessionWithTimeout(host.driver, sessionId);
  }
  if (workerToken) {
    host.mcpGateway.revokeToken(workerToken);
  }
  host.slots.release(ticketId);

  const ticket = host.engine.getTicket(ticketId);
  getDefaultLocalDiagnosticLogger().logError({
    domain: "worker",
    event: "worker.failed",
    projectId: ticket?.projectId,
    workItemId: ticket?.itemId ?? undefined,
    ticketId,
    error: rawErr,
    message: rawErr instanceof Error ? rawErr.message : String(rawErr),
    payload: { assignmentId: assignmentId ?? null },
  });
  if (!ticket || host.isTicketImmuneToFailure(ticket, assignmentId)) {
    if (ticket) {
      const settleAs =
        ticket.status === "merged" ||
        ticket.status === "ready_to_merge" ||
        ticket.status === "merging"
          ? "completed"
          : "failed";
      host.workerStreams.flushActiveTurn(
        ticket.projectId,
        ticketId,
        assignmentId ?? ticket.activeAssignmentId ?? null,
        null,
        null,
        { settleRunningToolsAs: settleAs },
      );
    }
    cleanupTicketRuntimeState(host, ticketId, { reason: "complete", projectId: ticket?.projectId });
    return;
  }

  host.workerStreams.flushActiveTurn(
    ticket.projectId,
    ticketId,
    assignmentId ?? ticket.activeAssignmentId ?? null,
    null,
    null,
    { settleRunningToolsAs: "failed" },
  );

  const errorMessage =
    rawErr instanceof Error ? rawErr.message : String(rawErr);
  const workerPoolId = host.extractPoolIdForTarget(
    ticket.providerId,
    ticket.modelId,
    errorMessage,
  );
  const decision = await evaluateRecoveryDecision({
    key: ticketId,
    rateLimitKey: host.quotaCooldowns.buildPoolKey(ticket.providerId, workerPoolId),
    errorMessage,
    rawError: rawErr,
    providerId: ticket.providerId,
    modelId: ticket.modelId,
    tracker: host.state.recoveryTracker,
    connectivityProbe: host.connectivityProbe,
    maxAutoHealRounds: settings.maxAutoHealRounds,
    treatRepeatedRateLimitAsCooldown:
      settings.modelFallbackPolicy.treatRepeatedRateLimitAsCooldown,
    networkBackoffBaseMs: host.deps.networkBackoffBaseMs,
    networkBackoffMaxMs: host.deps.networkBackoffMaxMs,
    maxNetworkWaitMs: host.deps.maxNetworkWaitMs,
    authReprobeDelaysMs: host.deps.authReprobeDelaysMs,
    autoHealBackoffBaseMs: host.deps.autoHealBackoffBaseMs,
  });

  if (decision.action === "waiting_auth_recovery") {
    markProviderAuthDirty(ticket.providerId, decision.summary, decision.category);
    const updated = host.engine.markTicketWaitingAuthRecovery(ticketId, {
      category: decision.category,
      summary: decision.summary,
      recoveryHint: decision.recoveryHint,
      detail: {
        providerId: ticket.providerId,
        modelId: ticket.modelId,
        ...(decision.rpcCode !== undefined ? { rpcCode: decision.rpcCode } : {}),
      },
    });
    host.telemetryTracker.transitionPhase(ticketId, "waiting_auth_recovery", {
      projectId: ticket.projectId,
      assignmentId: assignmentId ?? ticket.activeAssignmentId ?? null,
      workItemId: ticket.itemId ?? null,
      missionId: ticket.missionId ?? null,
      executorId: ticket.providerId,
      modelId: ticket.modelId,
      errorCategory: decision.category,
      errorSummary: decision.summary,
      waitingReason: decision.recoveryHint,
      workspaceMode: mapLegacyWorkspaceMode(
        ticket.requestedWorkspaceMode ?? ticket.workspaceMode,
      ),
      workspacePath: ticket.worktreePath,
      branchName: ticket.branchName,
    });
    host.recordTerminalFailureArtifacts(
      ticket.projectId,
      ticketId,
      updated,
      "blocked",
      decision.userMessage || decision.summary,
      decision.category,
    );
    host.projectTicketState(ticketId);
    return;
  }

  if (decision.action === "fail_fast") {
    const updated = host.engine.markTicketFastFailed(ticketId, {
      category: decision.category,
      summary: decision.summary,
      recoveryHint: decision.recoveryHint,
      detail: {
        providerId: ticket.providerId,
        modelId: ticket.modelId,
        ...(decision.rpcCode !== undefined ? { rpcCode: decision.rpcCode } : {}),
      },
      requiresUserAction: true,
    });
    host.telemetryTracker.transitionPhase(ticketId, "failed", {
      projectId: ticket.projectId,
      assignmentId: assignmentId ?? ticket.activeAssignmentId ?? null,
      workItemId: ticket.itemId ?? null,
      missionId: ticket.missionId ?? null,
      executorId: ticket.providerId,
      modelId: ticket.modelId,
      errorCategory: decision.category,
      errorSummary: decision.summary,
      waitingReason: decision.recoveryHint,
      workspaceMode: mapLegacyWorkspaceMode(
        ticket.requestedWorkspaceMode ?? ticket.workspaceMode,
      ),
      workspacePath: ticket.worktreePath,
      branchName: ticket.branchName,
    });
    host.recordTerminalFailureArtifacts(
      ticket.projectId,
      ticketId,
      updated,
      "failed",
      decision.userMessage || decision.summary,
      decision.category,
    );
    cleanupTicketRuntimeState(host, ticketId, {
      reason: "fail",
      projectId: ticket.projectId,
      sessionId,
    });
    host.projectTicketState(ticketId);
    return;
  }

  if (decision.action === "failover_quota") {
    host.state.recoveryTracker.clear(ticketId);
    const effectiveWorkerModel = await host.resolveEffectiveModelId(
      ticket.providerId,
      ticket.modelId,
    );
    const poolId = host.extractPoolIdForTarget(
      ticket.providerId,
      effectiveWorkerModel,
      errorMessage,
    );
    host.quotaCooldowns.markPoolExhausted({
      providerId: ticket.providerId,
      poolId,
      lastError: errorMessage,
      resetHint: decision.resetHint,
      cooldownMs: decision.suggestedCooldownMs,
      source: "runtime_error",
    });

    const { visitedPools, handoffCount } = host.collectTicketVisitedPools(ticketId);
    visitedPools.add(host.quotaCooldowns.buildPoolKey(ticket.providerId, poolId));
    const hasTicketImages =
      host.attachments.listPromptImagesForTriggers(
        ticket.projectId,
        host.collectTicketTriggerIds(ticket),
      ).length > 0;
    const fo = await host.resolveFailoverForTarget({
      currentProviderId: ticket.providerId,
      currentModelId: effectiveWorkerModel,
      currentEffort: ticket.modelEffort ?? null,
      activity: ticket.activityId,
      difficulty: ticket.taskDifficulty,
      requiredCapabilities: ticket.requiredCapabilities,
      hasImages: hasTicketImages,
      taskType: ticket.taskType ?? "coding",
      ticketModelTier: ticket.modelTier,
      settings,
      visitedPools,
      handoffCount,
    });

    if (fo.switched) {
      const isCrossCli = fo.providerId !== ticket.providerId;
      const inter = host.recordAndAnnounceWorkerHandoff({
        ticket,
        fromAssignmentId: assignmentId ?? ticket.activeAssignmentId ?? null,
        fromProviderId: ticket.providerId,
        fromModelId: ticket.modelId,
        toProviderId: fo.providerId,
        toModelId: fo.modelId,
        toTier: fo.modelTier,
        reason: `quota_exhausted:${decision.resetHint ?? "limit"}`,
        detailText: `${isCrossCli ? "跨 CLI 同源上下文接力" : "同 CLI 备选池切换"}：${ticket.providerId}${ticket.modelId ? ` / ${ticket.modelId}` : ""} → ${fo.providerId} / ${fo.modelId}`,
        dispatchDecision: fo.dispatchDecision ?? null,
      });
      host.engine.failoverTicket(ticketId, {
        providerId: fo.providerId,
        modelId: fo.modelId,
        modelEffort: fo.modelEffort ?? null,
        modelTier: fo.modelTier,
        dispatchDecision: fo.dispatchDecision ?? null,
        reason: decision.userMessage,
        isCrossCliHandoff: isCrossCli,
        handoffInteractionId: inter.id,
      });
      host.projectTicketState(ticketId);
      return;
    }

    if (fo.dispatchDecision) {
      host.engine.updateTicketDispatchDecision(ticketId, fo.dispatchDecision);
    }

    const latestAfter = host.engine.getTicket(ticketId);
    if (host.isTicketImmuneToFailure(latestAfter, assignmentId) || !latestAfter) {
      return;
    }
    host.engine.workerReport(ticketId, {
      state: "failed",
      summary: fo.userMessage,
    });
    host.recordTerminalFailureArtifacts(
      latestAfter.projectId,
      ticketId,
      latestAfter,
      "failed",
      fo.userMessage,
      "quota_exhausted",
    );
    cleanupTicketRuntimeState(host, ticketId, { reason: "fail", projectId: latestAfter.projectId, sessionId });
    host.projectTicketState(ticketId);
    return;
  }

  if (decision.action === "wait_network") {
    const safeUserMsg = redactSensitiveText(decision.userMessage);
    const safeReason = redactSensitiveText(decision.reason);
    host.engine.markTicketWaitingRecovery(
      ticketId,
      `waiting_network:${safeUserMsg}`,
      { category: decision.category ?? "network_error", detail: { reason: safeReason } },
    );
    host.telemetryTracker.transitionPhase(ticketId, "waiting_auto_retry", {
      projectId: ticket.projectId,
      assignmentId: assignmentId ?? ticket.activeAssignmentId ?? null,
      workItemId: ticket.itemId ?? null,
      missionId: ticket.missionId ?? null,
      errorCategory: decision.category ?? "network_error",
      errorSummary: safeUserMsg,
      waitingReason: safeUserMsg,
      nextRetryAt: Date.now() + decision.delayMs,
    });
    host.projectTicketState(ticketId);
    throw new EffectLaterError(decision.delayMs, safeReason);
  }

  if (decision.action === "retry_auto_heal") {
    const safeUserMsg = redactSensitiveText(decision.userMessage);
    const updated = host.engine.retryTicket(ticketId, {
      delayMs: decision.delayMs,
    });
    host.telemetryTracker.transitionPhase(ticketId, "waiting_auto_retry", {
      projectId: updated.projectId,
      assignmentId: updated.activeAssignmentId,
      workItemId: updated.itemId ?? null,
      missionId: updated.missionId ?? null,
      errorCategory: decision.category ?? null,
      errorSummary: safeUserMsg,
      waitingReason: safeUserMsg,
      nextRetryAt: Date.now() + decision.delayMs,
    });
    recordExecutionEvent(host.deps.db, {
      projectId: updated.projectId,
      capsuleMessageId: host.getTicketCapsuleId(ticketId),
      jobId: ticketId,
      kind: "worker_retry",
      fromNodeId: "coordinator",
      toNodeId: `worker:${ticketId}`,
      actorRole: updated.roleLabel,
      agentId: updated.providerId,
      modelId: updated.modelId,
      effectiveModelLabel: updated.modelId || "默认模型",
      title: `自动自愈重排：${updated.title}`,
      detailMd: safeUserMsg.slice(0, 320),
      status: "queued",
    });
    host.projectTicketState(ticketId);
    return;
  }

  host.state.recoveryTracker.clear(ticketId);
  const latest = host.engine.getTicket(ticketId);
  if (host.isTicketImmuneToFailure(latest, assignmentId) || !latest) {
    return;
  }
  host.engine.workerReport(ticketId, {
    state: "failed",
    summary: decision.userMessage,
  });
  host.recordTerminalFailureArtifacts(
    latest.projectId,
    ticketId,
    latest,
    "failed",
    decision.userMessage,
    decision.category,
  );
  cleanupTicketRuntimeState(host, ticketId, { reason: "fail", projectId: latest.projectId, sessionId });
  host.projectTicketState(ticketId);
}

export function clearWaitingHumanTimer(
  host: OrchestratorHost,
  ticketId: string): void {
  const timer = host.state.waitingHumanTimers.get(ticketId);
  if (timer) {
    clearTimeout(timer);
    host.state.waitingHumanTimers.delete(ticketId);
  }
}

export function scheduleWaitingHumanHibernation(
  host: OrchestratorHost,
  ticketId: string): void {
  host.clearWaitingHumanTimer(ticketId);
  const timer = setTimeout(() => {
    host.state.waitingHumanTimers.delete(ticketId);
    void host.hibernateWaitingWorker(ticketId);
  }, host.state.waitingHumanHibernateMs);
  timer.unref?.();
  host.state.waitingHumanTimers.set(ticketId, timer);
}

export async function hibernateWaitingWorker(
  host: OrchestratorHost,
  ticketId: string): Promise<boolean> {
  host.clearWaitingHumanTimer(ticketId);
  const ticket = host.engine.getTicket(ticketId);
  if (!ticket || ticket.status !== "waiting_human") {
    return false;
  }
  const { sessionId } = host.engine.hibernateWaitingTicket(ticketId);
  if (sessionId) {
    host.state.activeSessionTokens.delete(sessionId);
    await stopSessionWithTimeout(host.driver, sessionId);
  }
  host.slots.release(ticketId);
  host.state.concurrentReadOnlyTickets.delete(ticketId);
  host.releaseSerialSharedLease(ticket.projectId, ticketId);
  host.projectTicketState(ticketId);
  return true;
}

export function releaseSerialSharedLease(
  host: OrchestratorHost,
  projectId: string,
  ticketId: string,
): void {
  if (host.state.serialSharedLeases.get(projectId) !== ticketId) {
    return;
  }
  host.state.serialSharedLeases.delete(projectId);
  onSerialLeaseReleased(host, projectId);
}

function parseWatchdogEnvMs(raw: string | undefined): number | null {
  if (!raw?.trim()) return null;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.round(parsed);
}

export function resolveWorkerStallThresholds(host: OrchestratorHost): {
  warnMs: number;
  abortMs: number;
  checkIntervalMs: number;
} {
  const warnMs =
    host.deps.workerStallWarnMs ??
    parseWatchdogEnvMs(process.env.STUDIO_WORKER_STALL_WARN_MS) ??
    30 * 60_000;
  const abortMs =
    host.deps.workerStallAbortMs ??
    parseWatchdogEnvMs(process.env.STUDIO_WORKER_STALL_ABORT_MS) ??
    60 * 60_000;
  const checkIntervalMs =
    host.deps.workerStallCheckIntervalMs ??
    parseWatchdogEnvMs(process.env.STUDIO_WORKER_STALL_CHECK_INTERVAL_MS) ??
    60_000;
  return { warnMs, abortMs, checkIntervalMs };
}

/**
 * Periodic stall watchdog wired to WorkerActivityTracker.checkStallProgress():
 * - Soft warn at warnMs (default 30 min): records warning event + dispatch notice without killing.
 * - Hard silent abort at abortMs (default 60 min): stops completely silent hung sessions so slots/tokens release.
 */
export function runWorkerStallWatchdogPass(
  host: OrchestratorHost,
  now: number = Date.now(),
): { warnedTicketIds: string[]; abortedTicketIds: string[] } {
  const { warnMs, abortMs } = resolveWorkerStallThresholds(host);
  const warnedTicketIds: string[] = [];
  const abortedTicketIds: string[] = [];

  for (const ticketId of host.state.activityTracker.listTrackedTicketIds()) {
    const ticket = host.engine.getTicket(ticketId);
    if (!ticket || ticket.archivedAt !== null || ticket.status !== "running") {
      host.state.activityTracker.clear(ticketId);
      continue;
    }

    if (warnMs > 0) {
      const warn = host.state.activityTracker.checkStallProgress(ticketId, now, warnMs);
      if (warn) {
        warnedTicketIds.push(ticketId);
        recordExecutionEvent(host.deps.db, {
          projectId: ticket.projectId,
          capsuleMessageId: host.getTicketCapsuleId(ticketId),
          jobId: ticketId,
          kind: "watchdog_probe",
          fromNodeId: "coordinator",
          toNodeId: `worker:${ticketId}`,
          actorRole: "监督",
          agentId: ticket.providerId,
          modelId: ticket.modelId,
          effectiveModelLabel: ticket.modelId || "默认模型",
          title: "长时间无工具推进预警",
          detailMd: `${warn.toolTitle} (阈值 ${Math.round(warnMs / 60_000)}m)`,
          status: "warning",
        });
        host.insertDispatchMessage(ticket.projectId, {
          role: "dispatcher",
          kind: "text",
          contentMd: `看门狗提示：工单 [${ticketId}]（「${ticket.title}」）已长时间无工具推进（当前阶段：${warn.toolTitle}）。系统暂未终止该 Worker，如需干预可发送插话或手动停止。`,
          status: "sent",
          payload: {
            ticketId,
            loopWarning: true,
            loopKind: warn.kind,
            toolTitle: warn.toolTitle,
          },
        });
        host.deps.onBroadcastDispatchUpdated?.(ticket.projectId);
      }
    }

    if (abortMs > 0) {
      const hard = host.state.activityTracker.checkHardStall(ticketId, now, abortMs);
      if (hard) {
        abortedTicketIds.push(ticketId);
        const abortReason = `静默挂死超时（静默 ${hard.silentMs}ms，阈值 ${abortMs}ms，阶段 ${hard.phase}），看门狗已强制中止会话`;
        recordExecutionEvent(host.deps.db, {
          projectId: ticket.projectId,
          capsuleMessageId: host.getTicketCapsuleId(ticketId),
          jobId: ticketId,
          kind: "watchdog_probe",
          fromNodeId: "coordinator",
          toNodeId: `worker:${ticketId}`,
          actorRole: "监督",
          agentId: ticket.providerId,
          modelId: ticket.modelId,
          effectiveModelLabel: ticket.modelId || "默认模型",
          title: "静默挂死超时，触发会话中止",
          detailMd: abortReason,
          status: "failed",
        });
        const sid =
          host.state.ticketActiveSessionId.get(ticketId) ??
          (ticket.activeAssignmentId
            ? host.engine.getAssignment(ticket.activeAssignmentId)?.driverSessionId ?? null
            : null);
        if (sid) {
          const tok = host.state.activeSessionTokens.get(sid);
          if (tok) {
            host.state.activeSessionTokens.delete(sid);
            host.mcpGateway.revokeToken(tok);
          }
          host.state.ticketActiveSessionId.delete(ticketId);
        }
        host.clearWaitingHumanTimer(ticketId);
        host.state.activityTracker.clear(ticketId);
        host.state.recoveryTracker.clear(ticketId);
        host.state.concurrentReadOnlyTickets.delete(ticketId);

        const abortedTicket = host.engine.abortStalledTicket(
          ticketId,
          abortReason,
          now,
        );
        host.slots.release(ticketId);
        host.releaseSerialSharedLease(ticket.projectId, ticketId);

        if (abortedTicket) {
          host.recordTerminalFailureArtifacts(
            ticket.projectId,
            ticketId,
            abortedTicket,
            "failed",
            abortReason,
            "watchdog_stall_abort",
          );
        }
        cleanupTicketRuntimeState(host, ticketId, {
          reason: "fail",
          projectId: ticket.projectId,
          sessionId: sid,
        });
        host.projectTicketState(ticketId);

        void releaseReviewGraceSession(host, ticketId);
        if (sid) {
          void stopSessionWithTimeout(host.driver, sid);
        }
      }
    }
  }

  return { warnedTicketIds, abortedTicketIds };
}
