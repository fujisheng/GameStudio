/**
 * Structural filter for execution status frames delivered over WebSocket.
 * Prevents redundant cache invalidations when non-terminal status fields are unchanged.
 */

export interface ExecutionStatusFrameSummary {
  phase: string;
  waitingReason: string | null;
  errorCategory: string | null;
  workspaceMode: string | null;
}

const TERMINAL_EXECUTION_PHASES: ReadonlySet<string> = new Set([
  "completed",
  "done",
  "merged",
  "failed",
  "canceled",
  "cancelled",
  "stopped",
]);

function readOptionalStr(
  rec: Record<string, unknown>,
  key: string,
): string | null {
  const val = rec[key];
  return typeof val === "string" && val.trim() ? val.trim() : null;
}

function asStatusSummary(
  candidate: Record<string, unknown>,
): ExecutionStatusFrameSummary | null {
  const phase = readOptionalStr(candidate, "phase");
  if (!phase) return null;
  return {
    phase: phase.toLowerCase(),
    waitingReason: readOptionalStr(candidate, "waitingReason"),
    errorCategory: readOptionalStr(candidate, "errorCategory"),
    workspaceMode: readOptionalStr(candidate, "workspaceMode"),
  };
}

/**
 * Extracts normalized phase/waiting/error/workspace fields from an event payload
 * without coupling callers to nested field naming.
 */
export function extractExecutionStatusFrame(
  eventPayload: unknown,
): ExecutionStatusFrameSummary | null {
  if (!eventPayload || typeof eventPayload !== "object") return null;
  const rec = eventPayload as Record<string, unknown>;
  const direct = asStatusSummary(rec);
  if (direct) return direct;
  for (const val of Object.values(rec)) {
    if (!val || typeof val !== "object" || Array.isArray(val)) continue;
    const nested = asStatusSummary(val as Record<string, unknown>);
    if (nested) return nested;
  }
  return null;
}

export function isTerminalExecutionStatusFrame(
  frame: ExecutionStatusFrameSummary | null | undefined,
): boolean {
  if (!frame) return false;
  return TERMINAL_EXECUTION_PHASES.has(frame.phase);
}

export function computeExecutionStatusFingerprint(
  frame: ExecutionStatusFrameSummary | null | undefined,
): string | null {
  if (!frame) return null;
  return [
    frame.phase,
    frame.waitingReason ?? "",
    frame.errorCategory ?? "",
    frame.workspaceMode ?? "",
  ].join("|");
}

export interface ExecutionStatusFilterDecision {
  shouldInvalidate: boolean;
  nextFingerprint: string | null;
}

export function shouldInvalidateForExecutionStatusFrame(input: {
  isProgressTick?: boolean;
  prevFingerprint: string | null | undefined;
  frame: ExecutionStatusFrameSummary | null;
}): ExecutionStatusFilterDecision {
  const nextFingerprint = computeExecutionStatusFingerprint(input.frame);
  if (input.isProgressTick === true) {
    return {
      shouldInvalidate: false,
      nextFingerprint: nextFingerprint ?? input.prevFingerprint ?? null,
    };
  }
  if (isTerminalExecutionStatusFrame(input.frame)) {
    return { shouldInvalidate: true, nextFingerprint };
  }
  if (!input.frame) {
    return {
      shouldInvalidate: false,
      nextFingerprint: input.prevFingerprint ?? null,
    };
  }
  if (
    input.prevFingerprint &&
    nextFingerprint &&
    input.prevFingerprint === nextFingerprint
  ) {
    return { shouldInvalidate: false, nextFingerprint };
  }
  return { shouldInvalidate: true, nextFingerprint };
}
