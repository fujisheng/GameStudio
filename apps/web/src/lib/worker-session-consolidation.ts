import type { WorkerSessionSummary } from "./api";

const SEAMLESS_RESTART_ERROR_RE =
  /(?:host restarted while running|detached after host restart|hibernated while waiting for human|服务端重启|服务重启|主机重启)/i;

/** Checks whether an assignment interruption error represents a seamless host restart or hibernation pause. */
export function isSeamlessRestartInterruptionError(
  lastError?: string | null,
): boolean {
  if (!lastError) return false;
  return SEAMLESS_RESTART_ERROR_RE.test(lastError);
}

/**
 * Determines whether `next` is a seamless host-restart hot-resume continuation of `prev`.
 * Real independent retries (failed/completed/stopped, cross-CLI switches, quota failovers to a
 * different session ID, or worker/integrator role changes) return false.
 */
export function isSeamlessResumeContinuation(
  prev: WorkerSessionSummary,
  next: WorkerSessionSummary,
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
 * Client-side idempotent consolidation matching server `consolidateWorkerSessionSummaries`,
 * ensuring stale snapshots or direct mocks never split a hot-resumed session into multiple cards.
 */
export function consolidateWorkerSessions(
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

/** Checks whether a stream entry's `assignmentId` belongs to the given consolidated logical session. */
export function matchesConsolidatedSessionAssignment(
  session: Pick<WorkerSessionSummary, "assignmentId" | "mergedAssignmentIds">,
  assignmentId?: string | null,
): boolean {
  if (!assignmentId) return true;
  if (session.assignmentId === assignmentId) return true;
  return Boolean(session.mergedAssignmentIds?.includes(assignmentId));
}

/** Resolves the logical attempt number (1 for a single hot-resumed continuous session). */
export function resolveLogicalAttemptNo(
  job?: { attemptNo?: number | null } | null,
  sessions?: ReadonlyArray<WorkerSessionSummary> | null,
  report?: { attemptNo?: number | null } | null,
): number {
  if (sessions && sessions.length > 0) {
    const consolidated = consolidateWorkerSessions(sessions);
    return consolidated.reduce((max, s) => Math.max(max, s.attemptNo), 1);
  }
  return job?.attemptNo ?? report?.attemptNo ?? 1;
}

/** Computes the earliest positive start timestamp across a job and its consolidated sessions. */
export function resolveEffectiveSessionStartMs(
  job?: { startedAt?: number | null; createdAt?: number | null } | null,
  sessions?: ReadonlyArray<WorkerSessionSummary> | null,
): number | null {
  const sessionStarts = sessions ? sessions.map((s) => s.startedAt) : [];
  const earliestStarted = pickEarliestPositiveTs([
    job?.startedAt ?? null,
    ...sessionStarts,
  ]);
  if (earliestStarted !== null) {
    return earliestStarted;
  }
  return pickEarliestPositiveTs([
    job?.createdAt ?? null,
    ...(sessions ? sessions.map((s) => s.createdAt) : []),
  ]);
}
