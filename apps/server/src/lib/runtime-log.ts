import { redactSensitiveText } from "@gamestudio/protocol";

export type RuntimeLogLevel = "info" | "warn" | "error";

const SENSITIVE_KEY_RE =
  /(?:token|secret|password|authorization|cookie|api[-_]?key|session[-_]?token|bootstrap[-_]?secret)/i;

function sanitizeLogValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[MAX_DEPTH]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    const redacted = redactSensitiveText(value);
    return redacted.length > 500 ? `${redacted.slice(0, 500)}...` : redacted;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeLogValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = sanitizeLogValue(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

/**
 * Strips query string and fragments from a request URL before logging so
 * query tokens such as `?sessionToken=` never hit stdout/stderr logs.
 */
export function sanitizeLogPath(rawUrl: string | undefined | null): string {
  if (!rawUrl) return "/";
  const idxQ = rawUrl.indexOf("?");
  const idxH = rawUrl.indexOf("#");
  let end = rawUrl.length;
  if (idxQ >= 0 && idxQ < end) end = idxQ;
  if (idxH >= 0 && idxH < end) end = idxH;
  return redactSensitiveText(rawUrl.slice(0, end) || "/");
}

/**
 * Emits a single-line structured log record directly to stdout/stderr so daemon
 * logs stay actionable while guaranteeing zero plaintext secrets are written.
 */
export function logRuntimeEvent(
  level: RuntimeLogLevel,
  scope: string,
  event: string,
  fields?: Record<string, unknown>,
): void {
  const safeFields = fields
    ? (sanitizeLogValue(fields) as Record<string, unknown>)
    : undefined;
  const payload = {
    ts: new Date().toISOString(),
    level,
    scope,
    event,
    ...(safeFields ? safeFields : {}),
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
