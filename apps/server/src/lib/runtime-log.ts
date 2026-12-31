import {
  getDefaultLocalDiagnosticLogger,
  redactSensitiveString,
  redactSensitiveValue,
  type DiagDomain,
  type DiagTokenMetrics,
} from "../diagnostics/index.js";

export type RuntimeLogLevel = "info" | "warn" | "error";

function mapScopeToDiagDomain(scope: string): DiagDomain {
  const normalized = scope.trim().toLowerCase();
  if (
    normalized.startsWith("bot.") ||
    normalized.startsWith("orchestrator") ||
    normalized.startsWith("coord.")
  ) {
    return "orchestrator";
  }
  if (normalized.startsWith("work_item") || normalized.startsWith("work-item")) {
    return "work_item";
  }
  if (normalized.includes("usage") || normalized.startsWith("tokens")) {
    return "tokens";
  }
  if (
    normalized.startsWith("worker.") ||
    normalized.startsWith("workspace.") ||
    normalized.startsWith("merge.")
  ) {
    return "worker";
  }
  if (normalized.startsWith("routing")) {
    return "routing";
  }
  return "system";
}

function readOptionalString(
  obj: Record<string, unknown>,
  key: string,
): string | undefined {
  const raw = obj[key];
  return typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
}

function readOptionalNumber(
  obj: Record<string, unknown>,
  key: string,
): number | undefined {
  const raw = obj[key];
  return typeof raw === "number" && Number.isFinite(raw) ? raw : undefined;
}

function extractTokenMetrics(fields: Record<string, unknown>): DiagTokenMetrics | undefined {
  const input = readOptionalNumber(fields, "inputTokens") ?? readOptionalNumber(fields, "input");
  const output = readOptionalNumber(fields, "outputTokens") ?? readOptionalNumber(fields, "output");
  const cached =
    readOptionalNumber(fields, "cachedInputTokens") ??
    readOptionalNumber(fields, "cacheReadTokens") ??
    readOptionalNumber(fields, "cacheReadInputTokens") ??
    readOptionalNumber(fields, "cached");
  const explicitTotal = readOptionalNumber(fields, "totalTokens") ?? readOptionalNumber(fields, "total");
  const costUsd = readOptionalNumber(fields, "costUsd");
  if (
    input === undefined &&
    output === undefined &&
    cached === undefined &&
    explicitTotal === undefined &&
    costUsd === undefined
  ) {
    return undefined;
  }
  const total = explicitTotal ?? (input ?? 0) + (output ?? 0) + (cached ?? 0);
  return {
    ...(input !== undefined ? { input } : {}),
    ...(output !== undefined ? { output } : {}),
    ...(cached !== undefined ? { cached } : {}),
    total,
    ...(costUsd !== undefined ? { costUsd } : {}),
  };
}

/**
 * Strips query string and fragments from a request URL before logging so
 * query tokens such as `?sessionToken=` never hit stdout/stderr or local logs.
 */
export function sanitizeLogPath(rawUrl: string | undefined | null): string {
  if (!rawUrl) return "/";
  const idxQ = rawUrl.indexOf("?");
  const idxH = rawUrl.indexOf("#");
  let end = rawUrl.length;
  if (idxQ >= 0 && idxQ < end) end = idxQ;
  if (idxH >= 0 && idxH < end) end = idxH;
  return redactSensitiveString(rawUrl.slice(0, end) || "/");
}

function mapScopeAndEventToDiag(
  scope: string,
  event: string,
): { domain: DiagDomain; diagEvent: string; defaultLayer?: "worker" | "orchestrator" } {
  const normalizedScope = scope.trim().toLowerCase();
  const normalizedEvent = event.trim().toLowerCase();
  if (normalizedScope === "worker.usage") {
    return { domain: "tokens", diagEvent: "tokens.usage", defaultLayer: "worker" };
  }
  if (
    normalizedScope === "workspace.manager" &&
    normalizedEvent === "worktree_prepared"
  ) {
    return { domain: "worker", diagEvent: "worker.workspace_setup" };
  }
  if (normalizedScope === "merge.queue" && normalizedEvent === "merged") {
    return { domain: "worker", diagEvent: "worker.merged" };
  }
  if (
    normalizedScope === "merge.queue" &&
    normalizedEvent === "blocked_needs_human"
  ) {
    return { domain: "worker", diagEvent: "worker.merge_blocked" };
  }
  return {
    domain: mapScopeToDiagDomain(scope),
    diagEvent: event.includes(".") || !scope ? event : `${scope}.${event}`,
  };
}

/**
 * Unified local structured log emitter: delegates persistence and level clamping
 * to `LocalDiagnosticLogger` (100% local, zero network egress, release locked to error).
 */
export function logRuntimeEvent(
  level: RuntimeLogLevel,
  scope: string,
  event: string,
  fields?: Record<string, unknown>,
): void {
  const logger = getDefaultLocalDiagnosticLogger();
  if (!logger.shouldLog(level)) {
    return;
  }

  const safeFields = fields
    ? (redactSensitiveValue(fields) as Record<string, unknown>)
    : undefined;
  const { domain, diagEvent: fullEvent, defaultLayer } = mapScopeAndEventToDiag(
    scope,
    event,
  );

  const projectId = safeFields ? readOptionalString(safeFields, "projectId") : undefined;
  const workItemId = safeFields
    ? (readOptionalString(safeFields, "workItemId") ??
      readOptionalString(safeFields, "itemId"))
    : undefined;
  const ticketId = safeFields ? readOptionalString(safeFields, "ticketId") : undefined;
  const turnId = safeFields ? readOptionalString(safeFields, "turnId") : undefined;
  const memberId = safeFields ? readOptionalString(safeFields, "memberId") : undefined;
  const traceId = safeFields ? readOptionalString(safeFields, "traceId") : undefined;
  const spanId = safeFields ? readOptionalString(safeFields, "spanId") : undefined;
  const parentSpanId = safeFields
    ? readOptionalString(safeFields, "parentSpanId")
    : undefined;
  const durationMs = safeFields ? readOptionalNumber(safeFields, "durationMs") : undefined;
  const message = safeFields
    ? (readOptionalString(safeFields, "message") ??
      readOptionalString(safeFields, "reason"))
    : undefined;
  const tokens = fields
    ? (extractTokenMetrics(fields) ??
      (domain === "tokens"
        ? { input: 0, output: 0, cached: 0, total: 0, costUsd: 0 }
        : undefined))
    : undefined;
  const errorValue = fields && "error" in fields ? fields.error : undefined;

  logger.log(level, {
    domain,
    event: fullEvent,
    ...(traceId ? { traceId } : {}),
    ...(spanId ? { spanId } : {}),
    ...(parentSpanId ? { parentSpanId } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
    ...(projectId ? { projectId } : {}),
    ...(workItemId ? { workItemId } : {}),
    ...(ticketId ? { ticketId } : {}),
    ...(turnId ? { turnId } : {}),
    ...(memberId ? { memberId } : {}),
    ...(tokens ? { tokens } : {}),
    ...(message ? { message } : {}),
    ...(errorValue !== undefined ? { error: errorValue } : {}),
    payload: {
      scope,
      ...(defaultLayer ? { layer: defaultLayer } : {}),
      ...(safeFields ?? {}),
    },
  });

  if (logger.getMode() === "release" && level !== "error") {
    return;
  }

  const payload = {
    ts: new Date().toISOString(),
    level,
    scope,
    event,
    ...(safeFields ?? {}),
  };
  const line = `[gamestudio][${level.toUpperCase()}][${scope}] ${event} ${JSON.stringify(payload)}`;
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.info(line);
  }
}
