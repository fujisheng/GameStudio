import type {
  GlobalCoordStarterGenre,
  IntentClassificationResult,
  IntentLane,
  PendingCoordinatorSwitch,
  ProjectEngineType,
  StandingRuleProposal,
  SubscriptionUsageSummary,
} from "@gamestudio/protocol";
import type { OrgLifecycleHooks } from "../../org/org-hooks.js";
import type { RecoveryTracker } from "../failure-recovery.js";
import type { IntegratorModelInfo, IntegratorResult } from "../merge-queue-service.js";
import type { DiscoveredProviderInfo } from "../runtime-driver.js";
import type { WorkerActivityTracker } from "../worker-activity-tracker.js";
import type {
  ActiveCoordinatorRunState,
  CoordinatorHandoffBriefRecord,
  OrchestratorRuntimeStateCounts,
  WorkerLiveLogEntry,
} from "./types.js";
import type { SchedulingOrchestrator } from "../scheduling-orchestrator.js";

export type OrchestratorHost = SchedulingOrchestrator;

const MAX_HOOKS_EVALUATED_IDS = 1_000;

export class OrchestratorRuntimeState {
  readonly activeCoordTurns = new Set<string>();
  readonly activeExploreTurns = new Set<string>();
  readonly exploreTurnActedProjects = new Set<string>();
  readonly activeExplorePlanIdsByProject = new Map<string, string>();
  readonly expandingPlanIds = new Set<string>();
  readonly activeExploreRevisionContext = new Map<
    string,
    {
      planId: string;
      submittedAnnotationIds: string[];
      producerNote: string;
      updatedPlanId?: string;
      touchedPlan: boolean;
    }
  >();
  readonly hooksEvaluatedTicketIds = new Set<string>();
  readonly triggerIntentCache = new Map<
    string,
    {
      lane: IntentLane;
      classification: IntentClassificationResult;
      text: string;
      standingRuleProposal: StandingRuleProposal | null;
    }
  >();
  readonly coordTurnActedProjects = new Set<string>();
  readonly activeCoordinatorRuns = new Map<string, ActiveCoordinatorRunState>();
  readonly pendingCoordinatorSwitches = new Map<string, PendingCoordinatorSwitch>();
  readonly pendingCoordinatorHandoffContext = new Map<string, CoordinatorHandoffBriefRecord>();
  readonly lastCoordinatorRuntime = new Map<
    string,
    { providerId: string; modelId: string | null }
  >();
  readonly turnCreatedDecisionIds = new Map<string, Set<string>>();
  isGlobalCoordTurnRunning = false;
  globalCoordTurnActed = false;
  globalCoordLiveDigest: string | null = null;
  globalWarmInjectedProjectIds = new Set<string>();
  globalTurnCreatedDecisionIds = new Set<string>();
  activeGlobalCapsuleId: string | null = null;
  readonly projectCoordLiveDigest = new Map<string, string>();
  readonly serialSharedLeases = new Map<string, string>();
  readonly serialLeaseWaiters = new Map<
    string,
    Map<string, { effectKey: string; retries: number; enqueuedAt: number }>
  >();
  readonly ticketTraceContext = new Map<
    string,
    { traceId: string; rootSpanId?: string; workItemId?: string }
  >();
  readonly concurrentReadOnlyTickets = new Set<string>();
  readonly activeDeliverInputTickets = new Set<string>();
  readonly interruptedForSteerTickets = new Set<string>();
  readonly waitingHumanTimers = new Map<string, ReturnType<typeof setTimeout>>();
  readonly waitingHumanHibernateMs = 180_000;
  readonly activeSessionTokens = new Map<string, string>();
  readonly ticketActiveSessionId = new Map<string, string>();
  readonly ticketCapsuleMap = new Map<string, string>();
  readonly activeCapsuleByProject = new Map<string, string>();
  readonly workerLiveLogs = new Map<string, WorkerLiveLogEntry[]>();
  readonly activityTracker: WorkerActivityTracker;
  readonly recoveryTracker: RecoveryTracker;
  lastKnownProviders: DiscoveredProviderInfo[] | null = null;
  usageSummaryProvider: (() => Promise<SubscriptionUsageSummary | null>) | null = null;
  projectCreator:
    | ((
        input: {
          name?: string;
          idea: string;
          engineType?: ProjectEngineType;
          genre?: GlobalCoordStarterGenre;
          artStyle?: string;
          localPath?: string;
          autoStart?: boolean;
        },
        userId: string,
      ) => Promise<{
        projectId: string;
        userMessage: unknown | null;
      }>)
    | null = null;
  projectTeamOrchestrator: {
    listTemplates: (input: {
      projectId?: string;
      kind?: "bot" | "human" | "all";
      category?: string;
    }) => Record<string, unknown>;
    addProjectMember: (input: {
      projectId: string;
      templateIdOrSlug: string;
      displayName?: string;
      title?: string;
      orgRole?: "director" | "lead" | "member";
      reportsToMemberId?: string;
      avatar?: { presetId?: string; emoji?: string; color?: string };
      authorUserId?: string | null;
    }) => Record<string, unknown>;
    bootstrapTeam: (input: {
      projectId: string;
      orgTemplateSlug?: string;
      members?: Array<{
        templateIdOrSlug: string;
        displayName?: string;
        title?: string;
        orgRole?: "director" | "lead" | "member";
        reportsToMemberId?: string;
        avatar?: { presetId?: string; emoji?: string; color?: string };
      }>;
      authorUserId?: string | null;
    }) => Record<string, unknown>;
  } | null = null;
  readonly pendingIntegrators = new Map<string, (res: IntegratorResult) => void>();
  orgHooks: OrgLifecycleHooks | null = null;
  started = false;
  closed = false;
  drainingForRestart = false;
  readonly lastExternalMergeCheckAt = new Map<string, number>();
  readonly externalMergeCheckInFlight = new Set<string>();
  readonly lastIntegratorTargetByTicket = new Map<string, IntegratorModelInfo>();
  stallWatchdogTimer: ReturnType<typeof setInterval> | null = null;
  workspaceGcTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    activityTracker: WorkerActivityTracker,
    recoveryTracker: RecoveryTracker,
  ) {
    this.activityTracker = activityTracker;
    this.recoveryTracker = recoveryTracker;
  }

  markHooksEvaluated(ticketId: string): void {
    this.hooksEvaluatedTicketIds.add(ticketId);
    while (this.hooksEvaluatedTicketIds.size > MAX_HOOKS_EVALUATED_IDS) {
      const oldest = this.hooksEvaluatedTicketIds.values().next().value;
      if (oldest === undefined) break;
      this.hooksEvaluatedTicketIds.delete(oldest);
    }
  }
}

export function cleanupTicketRuntimeState(
  host: OrchestratorHost,
  ticketId: string,
  opts: {
    reason: "stop" | "archive" | "delete" | "complete" | "fail" | "reopen";
    projectId?: string;
    sessionId?: string | null;
    resetHooksDedup?: boolean;
    clearStreamSeqCounter?: boolean;
  },
): void {
  const timer = host.state.waitingHumanTimers.get(ticketId);
  if (timer) {
    clearTimeout(timer);
    host.state.waitingHumanTimers.delete(ticketId);
  }
  host.state.activityTracker.clear(ticketId);
  host.state.recoveryTracker.clearTicket(ticketId);
  host.state.interruptedForSteerTickets.delete(ticketId);
  host.state.lastIntegratorTargetByTicket.delete(ticketId);
  host.state.concurrentReadOnlyTickets.delete(ticketId);
  if (opts.projectId) {
    const waiters = host.state.serialLeaseWaiters.get(opts.projectId);
    if (waiters) {
      waiters.delete(ticketId);
      if (waiters.size === 0) host.state.serialLeaseWaiters.delete(opts.projectId);
    }
  } else {
    for (const [pid, waiters] of host.state.serialLeaseWaiters.entries()) {
      waiters.delete(ticketId);
      if (waiters.size === 0) host.state.serialLeaseWaiters.delete(pid);
    }
  }

  const cachedCapsuleId = host.state.ticketCapsuleMap.get(ticketId) ?? null;

  // Revoke any lingering session token bound to this ticket (even after early exit/crash)
  const ticket = host.engine.getTicket(ticketId);
  const asgSessionId = ticket?.activeAssignmentId
    ? host.engine.getAssignment(ticket.activeAssignmentId)?.driverSessionId ?? null
    : null;
  const candidateSessionIds = new Set<string>();
  if (opts.sessionId) candidateSessionIds.add(opts.sessionId);
  const mappedSid = host.state.ticketActiveSessionId.get(ticketId);
  if (mappedSid) candidateSessionIds.add(mappedSid);
  if (asgSessionId) candidateSessionIds.add(asgSessionId);
  host.state.ticketActiveSessionId.delete(ticketId);
  for (const sid of candidateSessionIds) {
    const tok = host.state.activeSessionTokens.get(sid);
    if (tok) {
      host.state.activeSessionTokens.delete(sid);
      host.mcpGateway.revokeToken(tok);
    }
  }

  if (
    opts.reason === "stop" ||
    opts.reason === "archive" ||
    opts.reason === "delete" ||
    opts.reason === "complete" ||
    opts.reason === "fail"
  ) {
    host.state.workerLiveLogs.delete(ticketId);
    host.state.ticketCapsuleMap.delete(ticketId);
    host.state.ticketTraceContext.delete(ticketId);
    if (opts.clearStreamSeqCounter !== false) {
      host.workerStreams.releaseTicketSeqCounter(ticketId);
    }
    const projectId = opts.projectId ?? ticket?.projectId;
    if (
      projectId &&
      !host.state.activeCoordTurns.has(projectId) &&
      cachedCapsuleId &&
      host.state.activeCapsuleByProject.get(projectId) === cachedCapsuleId
    ) {
      host.state.activeCapsuleByProject.delete(projectId);
    }
  }

  if (
    opts.resetHooksDedup === true ||
    opts.reason === "stop" ||
    opts.reason === "archive" ||
    opts.reason === "delete" ||
    opts.reason === "reopen"
  ) {
    host.state.hooksEvaluatedTicketIds.delete(ticketId);
  }
}

export function getRuntimeStateCounts(
  host: OrchestratorHost,
): OrchestratorRuntimeStateCounts {
  const rec = host.state.recoveryTracker.getTrackedCounts();
  return {
    workerLiveLogs: host.state.workerLiveLogs.size,
    ticketCapsuleMap: host.state.ticketCapsuleMap.size,
    hooksEvaluatedTicketIds: host.state.hooksEvaluatedTicketIds.size,
    interruptedForSteerTickets: host.state.interruptedForSteerTickets.size,
    activeSessionTokens: host.state.activeSessionTokens.size,
    lastIntegratorTargetByTicket: host.state.lastIntegratorTargetByTicket.size,
    activeCapsuleByProject: host.state.activeCapsuleByProject.size,
    streamSeqCounters: host.workerStreams.getSeqCounterSize(),
    recoveryEntries: rec.entries,
    recoveryRateLimitBuckets: rec.rateLimitBuckets,
  };
}
