import {
  SESSION_PURPOSE_LABELS_ZH,
  inferSessionPurposeFromDispatch,
  type SessionPurpose,
  type TaskLifecycleStage,
  type WorkItem,
  type WorkItemReviewPolicy,
} from "@gamestudio/protocol";
import type { StatusDotTone } from "../components/ui/StatusDot";
import type { WorkerJob } from "./api";

export const WORK_ITEM_REVIEW_POLICY_LABELS: Readonly<
  Record<WorkItemReviewPolicy, string>
> = {
  require_review: "待审阅确认",
  auto_complete: "免审自动完成",
};

export interface SessionPurposeFallbackInput {
  taskType?: string | null;
  roleLabel?: string | null;
  isHumanAdHoc?: boolean;
}

/**
 * Returns the concise Chinese label for an AgentSession purpose.
 * Uses "个人会话" for ad-hoc human sessions to keep labels compact across UI surfaces.
 */
export function getSessionPurposeLabel(
  purpose?: SessionPurpose | null,
  fallback?: SessionPurposeFallbackInput,
): string {
  const resolved =
    purpose ?? (fallback ? inferSessionPurposeFromDispatch(fallback) : null);
  if (!resolved) return "";
  if (resolved === "ad_hoc") return "个人会话";
  return SESSION_PURPOSE_LABELS_ZH[resolved] ?? "";
}

export interface PureExecutionStatePresentation {
  label: string;
  tone: StatusDotTone;
  pulse: boolean;
}

/**
 * Maps pure AgentSession execution status to neutral, non-WorkItem status presentation.
 */
export function getPureExecutionStateLabel(
  status?: string | null,
  ticketStatus?: string | null,
): PureExecutionStatePresentation {
  const norm = (ticketStatus || status || "").trim().toLowerCase();
  if (norm === "running" || norm === "starting") {
    return { label: "运行中", tone: "accent", pulse: true };
  }
  if (norm === "done" || norm === "merged") {
    return { label: "已完成", tone: "success", pulse: false };
  }
  if (norm === "failed") {
    return { label: "失败", tone: "danger", pulse: false };
  }
  if (
    norm === "waiting_human" ||
    norm === "needs_input" ||
    norm === "merge_blocked"
  ) {
    return { label: "等待人工", tone: "warning", pulse: false };
  }
  if (norm === "ready_to_merge" || norm === "merging") {
    return { label: "待合入", tone: "info", pulse: true };
  }
  if (norm === "stopped" || norm === "canceled" || norm === "cancelled") {
    return { label: "已停止", tone: "neutral", pulse: false };
  }
  if (norm === "blocked") {
    return { label: "受阻", tone: "danger", pulse: false };
  }
  return { label: "排队中", tone: "neutral", pulse: false };
}

export interface WorkItemSessionProgressSummary {
  total: number;
  running: number;
  completed: number;
  failed: number;
  waitingHuman: number;
}

/**
 * Computes read-only sub-session execution statistics for a WorkItem.
 * Prefers server-hydrated `item.sessionStats` when present and non-empty.
 */
export function getWorkItemSessionProgressSummary(
  item: Pick<WorkItem, "sessionStats" | "linkedTickets">,
  linkedJobs?: ReadonlyArray<Pick<WorkerJob, "id" | "status" | "ticketStatus">>,
): WorkItemSessionProgressSummary {
  if (item.sessionStats && item.sessionStats.totalSessions > 0) {
    return {
      total: item.sessionStats.totalSessions,
      running: item.sessionStats.runningSessions,
      completed: item.sessionStats.completedSessions,
      failed: item.sessionStats.failedSessions,
      waitingHuman: item.sessionStats.waitingHumanSessions,
    };
  }
  const byId = new Map<string, string>();
  for (const t of item.linkedTickets ?? []) {
    byId.set(t.id, (t.ticketStatus || t.status || "").trim().toLowerCase());
  }
  for (const j of linkedJobs ?? []) {
    if (!byId.has(j.id)) {
      byId.set(j.id, (j.ticketStatus || j.status || "").trim().toLowerCase());
    }
  }
  let running = 0;
  let completed = 0;
  let failed = 0;
  let waitingHuman = 0;
  for (const st of byId.values()) {
    if (st === "running" || st === "starting" || st === "merging" || st === "ready_to_merge") {
      running += 1;
    } else if (st === "done" || st === "merged") {
      completed += 1;
    } else if (st === "failed" || st === "blocked") {
      failed += 1;
    } else if (st === "waiting_human" || st === "needs_input" || st === "merge_blocked") {
      waitingHuman += 1;
    }
  }
  return {
    total: byId.size,
    running,
    completed,
    failed,
    waitingHuman,
  };
}

/**
 * True when all child AgentSessions have completed while the WorkItem itself
 * intentionally remains in `in_progress + executing` awaiting owner-bot review.
 */
export function isSessionsDoneAwaitingBotReview(
  item: Pick<WorkItem, "status" | "sessionStats" | "linkedTickets">,
  derivedStage: TaskLifecycleStage,
  linkedJobs?: ReadonlyArray<Pick<WorkerJob, "id" | "status" | "ticketStatus">>,
): boolean {
  if (item.status !== "in_progress" || derivedStage !== "executing") {
    return false;
  }
  const stats = getWorkItemSessionProgressSummary(item, linkedJobs);
  return (
    stats.total > 0 &&
    stats.running === 0 &&
    stats.completed === stats.total &&
    stats.failed === 0 &&
    stats.waitingHuman === 0
  );
}
