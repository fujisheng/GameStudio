import type { WorkerSessionSummary } from "@gamestudio/protocol";
import type { SchedulingAssignment } from "./types.js";

const SEAMLESS_RESTART_ERROR_RE =
  /(?:host restarted while running|detached after host restart|hibernated while waiting for human|服务端重启|服务重启|主机重启)/i;

/** Checks whether an assignment interruption error represents a seamless host restart or hibernation pause. */
export function isSeamlessRestartInterruptionError(
  lastError?: string | null,
): boolean {
  if (!lastError) return false;
  return SEAMLESS_RESTART_ERROR_RE.test(lastError);
}

interface ConsolidatableAssignmentLike {
  role: "worker" | "integrator";
  providerId: string;
  driverSessionId?: string | null;
  status: string;
  lastError?: string | null;
}

/**
 * Determines whether `next` is a seamless host-restart hot-resume continuation of `prev`.
 * Real independent retries (failed/completed/stopped, cross-CLI switches, quota failovers to a
 * different session ID, or worker/integrator role changes) return false.
 */
export function isSeamlessResumeContinuation(
  prev: ConsolidatableAssignmentLike,
  next: ConsolidatableAssignmentLike,
): boolean {
  if (prev.status !== "interrupted") return false;
  if (prev.role !== next.role) return false;
  if (prev.providerId !== next.providerId) return false;

  const prevSid = prev.driverSessionId?.trim() || "";
  const nextSid = next.driverSessionId?.trim() || "";
  if (prevSid && nextSid) {
    return prevSid === nextSid;
  }
  return isSeamlessRestartInterruptionError(prev.lastError);
}

function pickEarliestPositiveTs(
  values: ReadonlyArray<number | null | undefined>,
): number | null {
  let min: number | null = null;
  for (const val of values) {
    if (typeof val === "number" && Number.isFinite(val) && val > 0) {
      min = min === null ? val : Math.min(min, val);
    }
  }
  return min;
}

/**
 * Collapses consecutive host-restart hot-resume assignment records into single continuous logical
 * sessions while preserving distinct independent retries. Idempotent across repeated calls.
 */
export function consolidateWorkerSessionSummaries(
  sessions: readonly WorkerSessionSummary[],
): WorkerSessionSummary[] {
  if (sessions.length <= 1) {
    return sessions.map((s) => ({ ...s }));
  }

  const chronological = [...sessions].sort((a, b) => {
    if (a.attemptNo !== b.attemptNo) return a.attemptNo - b.attemptNo;
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return a.assignmentId.localeCompare(b.assignmentId);
  });

  const groups: WorkerSessionSummary[][] = [];
  for (const item of chronological) {
    const currentGroup = groups[groups.length - 1];
    const prev = currentGroup?.[currentGroup.length - 1];
    if (prev && isSeamlessResumeContinuation(prev, item)) {
      currentGroup.push(item);
    } else {
      groups.push([item]);
    }
  }

  const merged = groups.map((group, idx): WorkerSessionSummary => {
    const latest = group[group.length - 1]!;
    const earliestCreatedAt =
      pickEarliestPositiveTs(group.map((s) => s.createdAt)) ?? latest.createdAt;
    const earliestStartedAt = pickEarliestPositiveTs(
      group.map((s) => s.startedAt),
    );
    let lastNonEmptySessionId: string | null = null;
    for (const s of group) {
      const sid = s.driverSessionId?.trim();
      if (sid) lastNonEmptySessionId = sid;
    }

    const mergedIds: string[] = [];
    const seenIds = new Set<string>();
    for (const s of group) {
      const sourceIds =
        s.mergedAssignmentIds && s.mergedAssignmentIds.length > 0
          ? s.mergedAssignmentIds
          : [s.assignmentId];
      for (const id of sourceIds) {
        if (!seenIds.has(id)) {
          seenIds.add(id);
          mergedIds.push(id);
        }
      }
    }

    const isSingleUnmerged = mergedIds.length <= 1 && !latest.resumedCount;
    const resumedCount = isSingleUnmerged ? 0 : Math.max(0, mergedIds.length - 1);
    return {
      ...latest,
      attemptNo: idx + 1,
      driverSessionId: lastNonEmptySessionId ?? latest.driverSessionId ?? null,
      startedAt: earliestStartedAt,
      createdAt: earliestCreatedAt,
      ...(isSingleUnmerged
        ? {}
        : {
            mergedAssignmentIds: mergedIds,
            resumedCount,
          }),
    };
  });

  return merged.sort((a, b) => {
    if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
    return b.attemptNo - a.attemptNo;
  });
}

/** Computes logical `attemptNo` and earliest cumulative `startedAt` from consolidated sessions. */
export function deriveLogicalJobMetrics(
  job: { attemptNo: number; startedAt: number | null },
  consolidatedSessions: readonly WorkerSessionSummary[],
): { attemptNo: number; startedAt: number | null } {
  if (consolidatedSessions.length === 0) {
    return {
      attemptNo: job.attemptNo,
      startedAt: job.startedAt,
    };
  }
  const logicalAttemptNo = consolidatedSessions.reduce(
    (max, s) => Math.max(max, s.attemptNo),
    1,
  );
  const earliestStartedAt = pickEarliestPositiveTs([
    job.startedAt,
    ...consolidatedSessions.map((s) => s.startedAt),
  ]);
  return {
    attemptNo: logicalAttemptNo,
    startedAt: earliestStartedAt,
  };
}

/** Resolves a requested assignment ID to all raw assignment IDs belonging to its logical session. */
export function resolveLogicalSessionAssignmentIds(
  consolidatedSessions: readonly WorkerSessionSummary[],
  requestedAssignmentId?: string,
): string[] | undefined {
  const clean = requestedAssignmentId?.trim();
  if (!clean) return undefined;
  const matched = consolidatedSessions.find(
    (s) =>
      s.assignmentId === clean ||
      Boolean(s.mergedAssignmentIds?.includes(clean)),
  );
  if (!matched) return [clean];
  return matched.mergedAssignmentIds && matched.mergedAssignmentIds.length > 0
    ? [...matched.mergedAssignmentIds]
    : [matched.assignmentId];
}

/** Counts logical worker attempt groups after collapsing seamless restart continuations. */
export function countLogicalAssignmentAttempts(
  assignments: readonly Pick<
    SchedulingAssignment,
    "id" | "attemptNo" | "role" | "providerId" | "driverSessionId" | "status" | "lastError" | "createdAt"
  >[],
): number {
  if (assignments.length === 0) return 1;
  const chronological = [...assignments].sort((a, b) => {
    if (a.attemptNo !== b.attemptNo) return a.attemptNo - b.attemptNo;
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return a.id.localeCompare(b.id);
  });
  let count = 0;
  let prev: ConsolidatableAssignmentLike | null = null;
  for (const asg of chronological) {
    if (!prev || !isSeamlessResumeContinuation(prev, asg)) {
      count += 1;
    }
    prev = asg;
  }
  return Math.max(1, count);
}
