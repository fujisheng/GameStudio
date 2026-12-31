import type { SupervisorMissionStatus } from "./member-runtime-policy.js";

/**
 * Pure single-source-of-truth state projector shared by server services,
 * state reconciler, and web UI cards. Zero Node/React/DB dependencies.
 */

export const TICKET_DONE_STATUSES: ReadonlySet<string> = new Set(["merged"]);
export const TICKET_FAILED_STATUSES: ReadonlySet<string> = new Set(["failed"]);
export const TICKET_BLOCKED_STATUSES: ReadonlySet<string> = new Set([
  "blocked",
  "merge_blocked",
  "waiting_human",
]);
export const TICKET_CANCELED_STATUSES: ReadonlySet<string> = new Set([
  "canceled",
  "stopped",
]);
export const TICKET_QUEUED_STATUSES: ReadonlySet<string> = new Set([
  "queued",
  "waiting_deps",
  "waiting_dependencies",
  "waiting_schedule",
  "waiting_executor",
  "waiting_merge",
  "retrying",
]);
export const TICKET_ACTIVE_STATUSES: ReadonlySet<string> = new Set([
  "starting",
  "running",
  "preparing",
  "verifying",
  "ready_to_merge",
  "merging",
  "in_progress",
]);

export type ProgressCapsuleCardStatus =
  | "active"
  | "completed"
  | "blocked"
  | "failed";

export interface ProgressCapsuleTicketLike {
  status: string;
}

export interface ProgressCapsuleSummary {
  cardStatus: ProgressCapsuleCardStatus;
  doneCount: number;
  totalCount: number;
  failedCount: number;
  blockedCount: number;
  activeCount: number;
  queuedCount: number;
  canceledCount: number;
  statusLabelZh: string;
}

export function projectProgressCapsuleSummary(
  tickets: ReadonlyArray<ProgressCapsuleTicketLike>,
): ProgressCapsuleSummary {
  const totalCount = tickets.length;
  let doneCount = 0;
  let failedCount = 0;
  let blockedCount = 0;
  let activeCount = 0;
  let queuedCount = 0;
  let canceledCount = 0;

  for (const t of tickets) {
    const s = String(t.status ?? "").trim().toLowerCase();
    if (TICKET_DONE_STATUSES.has(s)) {
      doneCount += 1;
    } else if (TICKET_FAILED_STATUSES.has(s)) {
      failedCount += 1;
    } else if (TICKET_BLOCKED_STATUSES.has(s)) {
      blockedCount += 1;
    } else if (TICKET_CANCELED_STATUSES.has(s)) {
      canceledCount += 1;
    } else if (TICKET_QUEUED_STATUSES.has(s)) {
      queuedCount += 1;
    } else if (TICKET_ACTIVE_STATUSES.has(s)) {
      activeCount += 1;
    }
  }

  let cardStatus: ProgressCapsuleCardStatus = "active";
  let statusLabelZh = "";

  if (totalCount > 0 && doneCount + canceledCount === totalCount && doneCount > 0) {
    cardStatus = "completed";
    statusLabelZh = "已完成";
  } else if (doneCount === totalCount && totalCount > 0) {
    cardStatus = "completed";
    statusLabelZh = "已完成";
  } else if (blockedCount > 0) {
    cardStatus = "blocked";
    statusLabelZh = "阻塞中";
  } else if (failedCount > 0 && activeCount === 0 && queuedCount === 0) {
    cardStatus = "failed";
    statusLabelZh = `${failedCount} 项失败`;
  } else if (failedCount > 0) {
    cardStatus = "blocked";
    statusLabelZh = `${failedCount} 项失败`;
  }

  return {
    cardStatus,
    doneCount,
    totalCount,
    failedCount,
    blockedCount,
    activeCount,
    queuedCount,
    canceledCount,
    statusLabelZh,
  };
}

export interface ProjectedWorkItemInitialState {
  status: "planned" | "in_progress";
  lifecycleStage: "planning" | "executing";
  progressPct: number;
  isActivelyRunning: boolean;
}

/**
 * Maps a ticket's real execution status to an honest initial WorkItem state.
 * Dependency-waiting and queued tickets start as `planned` / `planning` / 0%
 * and only advance to `in_progress` once execution genuinely starts.
 */
export function projectWorkItemInitialStateFromTicketStatus(
  ticketStatus: string | null | undefined,
): ProjectedWorkItemInitialState {
  const normalized = String(ticketStatus ?? "").trim().toLowerCase();
  if (TICKET_ACTIVE_STATUSES.has(normalized)) {
    return {
      status: "in_progress",
      lifecycleStage: "executing",
      progressPct: 10,
      isActivelyRunning: true,
    };
  }
  return {
    status: "planned",
    lifecycleStage: "planning",
    progressPct: 0,
    isActivelyRunning: false,
  };
}

export interface ProjectMissionWorkItemLike {
  status: string;
  lifecycleStage?: string | null;
}

export interface ProjectMissionStatusInput {
  currentStatus: SupervisorMissionStatus | string;
  tickets: ReadonlyArray<ProgressCapsuleTicketLike>;
  workItems?: ReadonlyArray<ProjectMissionWorkItemLike>;
  hasRunningBotTurn?: boolean;
}

/**
 * Computes the honest operational status of a supervisor mission strictly
 * from its linked tickets, work items, and live Bot turn state. Preserves Wave B separation
 * of duties (never mutates WorkItem kanban columns).
 */
export function projectMissionOperationalStatus(
  input: ProjectMissionStatusInput,
): SupervisorMissionStatus {
  const cur = String(input.currentStatus ?? "open").trim() as SupervisorMissionStatus;
  if (cur === "completed" || cur === "canceled" || cur === "awaiting_summary") {
    return cur;
  }
  const workItems = input.workItems ?? [];
  if (input.tickets.length === 0 && workItems.length === 0) {
    return cur;
  }
  const summary = projectProgressCapsuleSummary(input.tickets);
  const hasLiveWork =
    summary.activeCount > 0 || summary.queuedCount > 0 || Boolean(input.hasRunningBotTurn);
  const hasBlockedWorkItem = workItems.some(
    (w) => String(w.status ?? "").trim().toLowerCase() === "blocked",
  );
  const hasFailureOrBlock =
    summary.failedCount > 0 || summary.blockedCount > 0 || hasBlockedWorkItem;

  if (!hasLiveWork && hasFailureOrBlock) {
    return "blocked";
  }
  if (!hasLiveWork && workItems.length > 0) {
    const allSettledOrReviewing = workItems.every((w) => {
      const st = String(w.status ?? "").trim().toLowerCase();
      const stage = String(w.lifecycleStage ?? "").trim().toLowerCase();
      return st === "done" || st === "canceled" || st === "in_review" || stage === "reviewing";
    });
    if (allSettledOrReviewing) {
      const allCanceled = workItems.every(
        (w) => String(w.status ?? "").trim().toLowerCase() === "canceled",
      );
      if (allCanceled && summary.doneCount === 0) {
        return "canceled";
      }
      return "completed";
    }
  }
  if (hasLiveWork && cur === "blocked") {
    return "in_progress";
  }
  if (hasLiveWork && cur === "open") {
    return "in_progress";
  }
  return cur;
}

export type WorkItemOperationalState =
  | "needs_you"
  | "done"
  | "canceled"
  | "risk_blocked"
  | "in_progress"
  | "other";

export interface ClassifyWorkItemInput {
  workItemStatus: string;
  linkedTickets: ReadonlyArray<ProgressCapsuleTicketLike>;
}

/**
 * Classifies a WorkItem's real operational state for Director digests by joining
 * linked scheduling tickets so stalled `in_progress` items whose tickets all
 * failed/blocked are surfaced under `risksAndBlocked` rather than faking `inProgressCount`.
 */
export function classifyWorkItemOperationalState(
  input: ClassifyWorkItemInput,
): WorkItemOperationalState {
  const wi = String(input.workItemStatus ?? "").trim().toLowerCase();
  if (wi === "needs_you") return "needs_you";
  if (wi === "done") return "done";
  if (wi === "canceled" || wi === "cancelled") return "canceled";
  if (wi === "blocked") return "risk_blocked";
  if (wi === "in_progress") {
    if (input.linkedTickets.length > 0) {
      const summary = projectProgressCapsuleSummary(input.linkedTickets);
      const hasLiveWork = summary.activeCount > 0 || summary.queuedCount > 0;
      const hasFailureOrBlock = summary.failedCount > 0 || summary.blockedCount > 0;
      if (!hasLiveWork && hasFailureOrBlock) {
        return "risk_blocked";
      }
    }
    return "in_progress";
  }
  return "other";
}
