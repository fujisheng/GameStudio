/**
 * Pure zero-dependency credential redaction utilities shared across
 * `@gamestudio/protocol`, `apps/server`, and `apps/web`.
 */

const TEXT_REDACTION_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  // 1. PEM private key blocks
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    "[REDACTED_PRIVATE_KEY]",
  ],
  // 2. URL basic auth credentials (scheme://user:pass@host)
  [
    /((?:https?|wss?|ftp|git|ssh):\/\/[^/\s:@]+:)([^/\s@]+)(@)/gi,
    "$1[REDACTED]$3",
  ],
  // 3. Well-known prefixed API/provider tokens
  [/\bsk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_\-]{12,}\b/g, "[REDACTED_API_KEY]"],
  [/\bAIza[0-9A-Za-z\-_]{20,}\b/g, "[REDACTED_API_KEY]"],
  [
    /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
    "[REDACTED_GH_TOKEN]",
  ],
  [/\bxox[baprs]-[A-Za-z0-9\-]{10,}\b/g, "[REDACTED_TOKEN]"],
  // 4. Bearer authorization tokens
  [
    /\bBearer\s+(?!\[REDACTED)[A-Za-z0-9._\-+/=]{8,}/gi,
    "Bearer [REDACTED_TOKEN]",
  ],
  // 5. JSON-quoted authentication fields
  [
    /("(?:api[_-]?key|apiKey|authorization|access[_-]?token|accessToken|refresh[_-]?token|refreshToken|client[_-]?secret|clientSecret|secret|password|passwd|cookie|set-cookie|x[-_]api[-_]key|token)"\s*:\s*")((?!\[REDACTED)(?:\\.|[^"\\])+)(")/gi,
    "$1[REDACTED]$3",
  ],
  // 6a. Authorization / x-api-key headers & key-value pairs
  [
    /\b((?:authorization|x[-_]api[-_]key)\s*[:=]\s*["']?)(?!\[REDACTED)((?:Basic|Bearer)\s+[^\s"',;}\r\n]+|[^\s"',;}\r\n]+)/gi,
    "$1[REDACTED]",
  ],
  // 6b. Cookie / Set-Cookie headers
  [
    /\b((?:set-)?cookie\s*[:=]\s*["']?)(?!\[REDACTED)([^\r\n"'}]+)/gi,
    "$1[REDACTED]",
  ],
  // 6c. General credential key-value pairs
  [
    /\b((?:api[_-]?key|apiKey|access[_-]?token|accessToken|refresh[_-]?token|refreshToken|client[_-]?secret|clientSecret|secret|password|passwd|token)\s*[:=]\s*["']?)(?!\[REDACTED)([^\s"',;}\r\n]+)/gi,
    "$1[REDACTED]",
  ],
];

const SENSITIVE_OBJECT_KEY_RE =
  /^(?:api[_-]?key|authorization|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret|password|passwd|cookie|set[-_]?cookie|x[-_]?api[-_]?key|token)$/i;

/**
 * Redacts credentials, tokens, private keys, URL passwords, headers, and
 * JSON auth fields from arbitrary text. Idempotent and safe on nullish input.
 */
export function redactSensitiveText(input: string | null | undefined): string {
  if (typeof input !== "string" || input.length === 0) {
    return "";
  }
  let out = input;
  for (const [pattern, replacement] of TEXT_REDACTION_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function redactRecursive(
  value: unknown,
  depth: number,
  maxDepth: number,
  seen: WeakSet<object>,
): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactSensitiveText(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "symbol" || typeof value === "function") return String(value);

  if (typeof value !== "object") return value;
  if (seen.has(value)) return "[CIRCULAR]";
  if (depth >= maxDepth) return "[TRUNCATED]";

  seen.add(value);
  try {
    if (value instanceof Date) {
      return value.toISOString();
    }
    if (value instanceof Error) {
      const out: Record<string, unknown> = {
        name: value.name,
        message: redactSensitiveText(value.message),
      };
      if (typeof value.stack === "string") {
        out.stack = redactSensitiveText(value.stack);
      }
      for (const key of Object.keys(value)) {
        const rawVal = (value as unknown as Record<string, unknown>)[key];
        out[key] = SENSITIVE_OBJECT_KEY_RE.test(key)
          ? "[REDACTED]"
          : redactRecursive(rawVal, depth + 1, maxDepth, seen);
      }
      return out;
    }
    if (Array.isArray(value)) {
      return value.map((item) => redactRecursive(item, depth + 1, maxDepth, seen));
    }
    const out: Record<string, unknown> = {};
    for (const [key, entryVal] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_OBJECT_KEY_RE.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = redactRecursive(entryVal, depth + 1, maxDepth, seen);
      }
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

/**
 * Recursively redacts sensitive keys and string values across nested objects,
 * arrays, and `Error` instances while safely guarding cycles and depth.
 */
export function redactSensitiveUnknown(value: unknown, maxDepth = 8): unknown {
  const safeMaxDepth =
    typeof maxDepth === "number" && Number.isFinite(maxDepth) && maxDepth >= 0
      ? Math.floor(maxDepth)
      : 8;
  return redactRecursive(value, 0, safeMaxDepth, new WeakSet<object>());
}
