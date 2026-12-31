import type { StatusDotTone } from "../../components/ui/StatusDot";

export interface DependencyProgressLike {
  satisfied?: number;
  completed?: number;
  done?: number;
  total?: number;
}

export interface NormalizedActiveTaskStatus {
  label: string;
  tone: StatusDotTone;
  pulse: boolean;
  isWaiting: boolean;
  isExecuting: boolean;
}

/**
 * Statuses that represent finished or converged work and must not stay
 * inside the live "当前执行任务" card.
 */
export const TERMINAL_ACTIVE_TASK_STATUSES: ReadonlySet<string> = new Set([
  "completed",
  "done",
  "merged",
  "failed",
  "error",
  "canceled",
  "cancelled",
  "stopped",
  "resolved",
  "archived",
  "expanded",
  "plan_ready",
  "ready",
  "converted",
  "superseded",
]);

function readFiniteNonNeg(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val) && val >= 0) {
    return Math.floor(val);
  }
  return null;
}

export function extractDependencyProgress(
  rec: Record<string, unknown> | null | undefined,
): DependencyProgressLike | null {
  if (!rec || typeof rec !== "object") return null;
  const nested = rec.dependencyProgress;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    const dep = nested as Record<string, unknown>;
    const total = readFiniteNonNeg(dep.total);
    const satisfied =
      readFiniteNonNeg(dep.satisfied) ??
      readFiniteNonNeg(dep.completed) ??
      readFiniteNonNeg(dep.done) ??
      0;
    if (total !== null && total > 0) {
      return { satisfied, total };
    }
  }
  const directTotal =
    readFiniteNonNeg(rec.depsTotal) ?? readFiniteNonNeg(rec.dependencyTotal);
  const directDone =
    readFiniteNonNeg(rec.depsCompleted) ??
    readFiniteNonNeg(rec.depsSatisfied) ??
    readFiniteNonNeg(rec.dependencyCompleted) ??
    0;
  if (directTotal !== null && directTotal > 0) {
    return { satisfied: directDone, total: directTotal };
  }
  return null;
}

export function isTerminalActiveTaskStatus(rawStatus: string | null | undefined): boolean {
  const s = (rawStatus ?? "").trim().toLowerCase();
  return Boolean(s) && TERMINAL_ACTIVE_TASK_STATUSES.has(s);
}

/**
 * Single source of truth mapping raw ticket/capsule/mission status strings
 * to calm Chinese UI labels, dot tones, and pulse flags.
 * Waiting and unknown states never fall through to green pulsing "执行中".
 */
export function normalizeActiveTaskStatus(
  rawStatus: string,
  depProgress?: DependencyProgressLike | null,
): NormalizedActiveTaskStatus {
  const s = rawStatus.trim().toLowerCase();
  if (s === "waiting_deps" || s === "waiting_dependencies") {
    const total =
      typeof depProgress?.total === "number" && depProgress.total > 0
        ? Math.floor(depProgress.total)
        : 0;
    const satisfied = Math.max(
      0,
      Math.floor(
        depProgress?.satisfied ?? depProgress?.completed ?? depProgress?.done ?? 0,
      ),
    );
    return {
      label: total > 0 ? `等待前置 (${satisfied}/${total})` : "等待前置",
      tone: "neutral",
      pulse: false,
      isWaiting: true,
      isExecuting: false,
    };
  }
  if (
    s === "waiting_schedule" ||
    s === "queued" ||
    s === "pending" ||
    s === "planned"
  ) {
    return {
      label: "排队中",
      tone: "neutral",
      pulse: false,
      isWaiting: true,
      isExecuting: false,
    };
  }
  if (s === "waiting_executor") {
    return {
      label: "等待执行",
      tone: "neutral",
      pulse: false,
      isWaiting: true,
      isExecuting: false,
    };
  }
  if (
    s === "waiting_user_approval" ||
    s === "needs_you" ||
    s === "needs_input" ||
    s === "awaiting_confirmation"
  ) {
    return {
      label: "待确认",
      tone: "warning",
      pulse: false,
      isWaiting: true,
      isExecuting: false,
    };
  }
  if (
    s === "waiting_auth_recovery" ||
    s === "blocked" ||
    s === "needs_attention" ||
    s === "merge_blocked"
  ) {
    return {
      label: "需恢复",
      tone: "warning",
      pulse: false,
      isWaiting: true,
      isExecuting: false,
    };
  }
  if (
    s === "waiting_auto_retry" ||
    s === "retrying" ||
    s === "waiting_network"
  ) {
    return {
      label: "重试中",
      tone: "warning",
      pulse: false,
      isWaiting: true,
      isExecuting: false,
    };
  }
  if (
    s === "preparing" ||
    s === "starting" ||
    s === "allocating_workspace" ||
    s === "checking_out_files" ||
    s === "downloading_lfs" ||
    s === "initializing"
  ) {
    return {
      label: "准备中",
      tone: "info",
      pulse: false,
      isWaiting: false,
      isExecuting: true,
    };
  }
  if (
    s === "reviewing" ||
    s === "awaiting_summary" ||
    s === "ready_to_merge" ||
    s === "merging"
  ) {
    return {
      label: "复核中",
      tone: "info",
      pulse: false,
      isWaiting: false,
      isExecuting: true,
    };
  }
  if (
    s === "running" ||
    s === "in_progress" ||
    s === "executing" ||
    s === "working" ||
    s === "active"
  ) {
    return {
      label: "执行中",
      tone: "success",
      pulse: true,
      isWaiting: false,
      isExecuting: true,
    };
  }
  return {
    label: "推进中",
    tone: "neutral",
    pulse: false,
    isWaiting: true,
    isExecuting: false,
  };
}
