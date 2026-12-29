import dns from "node:dns";
import {
  SCHEDULING_ERROR_META,
  classifySchedulingError,
  isModelFreeTier,
  redactSensitiveText,
  type SchedulingErrorCategory,
} from "@gamestudio/protocol";
import { AcpRpcError } from "./acp-client.js";
import type { TicketRecoveryInfo } from "./types.js";

export type { TicketRecoveryInfo } from "./types.js";

export type FailureKind =
  | "quota_exhausted"
  | "fatal_auth"
  | "transient_network"
  | "auth_or_network_ambiguous"
  | "terminal_failure"
  | "retryable_execution";

export type RecoveryTerminalCategory =
  | "quota_exhausted"
  | "terminal_failure"
  | "fatal_auth"
  | "network_timeout"
  | "execution_failed";

export interface ConnectivityProbeResult {
  reachable: boolean;
  detail?: string;
}

export interface ConnectivityProbe {
  check(): Promise<ConnectivityProbeResult>;
}

export type RecoveryDecision =
  | {
      action: "failover_quota";
      category?: SchedulingErrorCategory;
      reason: string;
      resetHint: string | null;
      suggestedCooldownMs: number;
      userMessage: string;
    }
  | {
      action: "waiting_auth_recovery";
      category: "auth_failed" | "credential_expired";
      retryable: false;
      requiresUserAction: true;
      summary: string;
      recoveryHint: string;
      reason: string;
      userMessage: string;
      rpcCode?: number | string;
    }
  | {
      action: "fail_fast";
      category: SchedulingErrorCategory;
      retryable: false;
      requiresUserAction: true;
      summary: string;
      recoveryHint: string;
      reason: string;
      userMessage: string;
      rpcCode?: number | string;
    }
  | {
      action: "wait_network";
      category?: SchedulingErrorCategory;
      delayMs: number;
      reason: string;
      userMessage: string;
    }
  | {
      action: "retry_auto_heal";
      category?: SchedulingErrorCategory;
      delayMs: number;
      reason: string;
      userMessage: string;
    }
  | {
      action: "fail_terminal";
      category: RecoveryTerminalCategory;
      errorCategory?: SchedulingErrorCategory;
      reason: string;
      userMessage: string;
    };

export interface EvaluateRecoveryParams {
  key: string;
  rateLimitKey?: string;
  errorMessage: string;
  rawError?: unknown;
  providerId?: string | null;
  modelId?: string | null;
  rpcCode?: number | string | null;
  rpcData?: unknown;
  tracker: RecoveryTracker;
  connectivityProbe: ConnectivityProbe;
  maxAutoHealRounds: number;
  treatRepeatedRateLimitAsCooldown?: boolean;
  rateLimitWindowMs?: number;
  rateLimitFailoverThreshold?: number;
  rateLimitCooldownMs?: number;
  networkBackoffBaseMs?: number;
  networkBackoffMaxMs?: number;
  maxNetworkWaitMs?: number;
  authReprobeDelaysMs?: readonly number[];
  autoHealBackoffBaseMs?: number;
  now?: number;
}

interface InternalRecoveryState {
  startedAt: number;
  networkAttempts: number;
  authReprobeAttempts: number;
  autoHealAttempts: number;
  info: TicketRecoveryInfo;
}

const DEFAULT_NETWORK_BASE_MS = 5_000;
const DEFAULT_NETWORK_MAX_MS = 60_000;
const DEFAULT_MAX_NETWORK_WAIT_MS = 2 * 60 * 60 * 1_000;
const DEFAULT_AUTH_REPROBE_DELAYS_MS = [5_000, 15_000] as const;
const DEFAULT_AUTO_HEAL_BASE_MS = 10_000;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 2 * 60_000;
const DEFAULT_RATE_LIMIT_FAILOVER_THRESHOLD = 2;
const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 5 * 60_000;

const RATE_LIMIT_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(?:http\s*)?429\b/i,
  /too\s+many\s+requests/i,
  /rate\s*limit(?:ed|\s+exceeded|\s+reached)?/i,
];

/** 判断错误消息是否属于 HTTP 429 / Rate Limit 限流 */
export function isRateLimitError(errorMessage: string): boolean {
  const msg = errorMessage.trim();
  return RATE_LIMIT_PATTERNS.some((re) => re.test(msg));
}

const TERMINAL_PATTERNS: ReadonlyArray<RegExp> = [
  /is not registered/i,
  /executable\b.*not found/i,
  /\bENOENT\b/,
  /escapes\s+(?:project root|\.gamestudio\/worktrees)/i,
  /missing\s+worktree/i,
  /invalid_grant/i,
  /silent\s+exit\s+after\s+reminder/i,
];

const AMBIGUOUS_AUTH_PATTERNS: ReadonlyArray<RegExp> = [];

const FATAL_AUTH_PATTERNS: ReadonlyArray<RegExp> = [
  /ACP\s+error\s*\(\s*-32000\s*\)/i,
  /provider\s+authentication\s+required/i,
  /authentication\s+required/i,
  /\bauth_required\b|\bauth_failed\b|\bcredential_expired\b|\bno_authenticated_model\b/i,
  /silent\s+sign-?in\s+failed/i,
  /token\s+refresh\s+failed/i,
  /error\s+getting\s+token\s+source/i,
  /not\s+logged\s+into\s+antigravity/i,
  /\b(?:invalid_api_key|authentication_error|invalid_grant)\b/i,
  /invalid\s+(?:x-)?api[- ]?key|incorrect\s+api[- ]?key|api\s+key\s+not\s+valid|expired\s+(?:api[- ]?key|token)/i,
  /(?:AI_APICallError|APICallError|ACP provider error)[\s\S]*(?:\b401\b|\bunauthorized\b)/i,
  /\bunauthenticated\b|\bunauthorized\b/i,
];

const QUOTA_EXHAUSTED_PATTERNS: ReadonlyArray<RegExp> = [
  /free\s+(?:usage\s+)?limit\s+(?:reached|exceeded)|utm_campaign=free-limit|subscribe\s+to\s+opencode\s+go/i,
  /\b(?:http\s*)?402\b|status(?:code)?\s*[:=]\s*402|payment\s+required/i,
  /insufficient\s+(?:balance|credits?|funds)/i,
  /reached\s+your\s+(?:monthly|weekly|daily|hourly)?\s*[\w\s-]*allowance/i,
  /\b(?:quota|usage\s+limit|monthly\s+limit|weekly\s+limit|daily\s+limit|spending\s+limit|billing\s+hard\s+limit|credit\s+balance)\b.*(?:exceeded|reached|exhausted|depleted|too\s+low|limit)/i,
  /\b(?:insufficient_quota|quota_exceeded|resource_exhausted)\b/i,
  /switch\s+to\s+a\s+gemini\s+api\s+key|wait\s+for\s+it\s+to\s+reset/i,
  /plan\s+limit\s+reached|subscription\s+(?:quota|limit)\s+(?:reached|exceeded)/i,
  /out\s+of\s+(?:credits|quota|usage)/i,
];

const FREE_QUOTA_ERROR_PATTERNS: ReadonlyArray<RegExp> = [
  /free\s+(?:usage\s+)?limit|free-limit|free\s+models?\s+work\s+in\s+opencode|subscribe\s+to\s+opencode\s+go/i,
];

const TRANSIENT_NETWORK_PATTERNS: ReadonlyArray<RegExp> = [
  /no such host/i,
  /\b(?:ENOTFOUND|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPIPE|EAI_AGAIN)\b/i,
  /context\s+deadline\s+exceeded/i,
  /network\s+error|fetch\s+failed|socket\s+hang\s+up|tls\s+handshake\s+timeout|i\/o\s+timeout/i,
  /\b(?:http\s*)?(?:429|502|503|504)\b|rate\s*limit|temporarily\s+unavailable/i,
];

/**
 * Extracts best-effort quota reset hints and deterministic cooldown duration (ms)
 * from provider error messages without over-locking manual upgrades.
 */
export function parseQuotaResetHint(errorMessage: string): {
  resetHint: string | null;
  suggestedCooldownMs: number;
} {
  const msg = errorMessage.trim();
  const relMatch =
    /(?:reset(?:s|ting)?\s+in|try\s+again\s+in)\s+(\d+)\s*(h(?:ours?)?|m(?:in(?:utes?)?)?|d(?:ays?)?)/i.exec(
      msg,
    );
  if (relMatch) {
    const qty = Math.max(1, Number(relMatch[1]));
    const unit = relMatch[2]!.toLowerCase();
    const mult = unit.startsWith("d")
      ? 24 * 3600_000
      : unit.startsWith("h")
        ? 3600_000
        : 60_000;
    const bounded = Math.min(6 * 3600_000, Math.max(5 * 60_000, qty * mult));
    return { resetHint: `${qty}${unit[0]}`, suggestedCooldownMs: bounded };
  }
  const isoMatch = /\b(\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?Z?)?)\b/.exec(
    msg,
  );
  if (isoMatch) {
    const ts = Date.parse(isoMatch[1]!);
    if (Number.isFinite(ts) && ts > Date.now()) {
      return {
        resetHint: isoMatch[1]!,
        suggestedCooldownMs: Math.min(6 * 3600_000, Math.max(5 * 60_000, ts - Date.now())),
      };
    }
    return { resetHint: isoMatch[1]!, suggestedCooldownMs: 30 * 60_000 };
  }
  if (/monthly/i.test(msg)) {
    return { resetHint: "monthly", suggestedCooldownMs: 2 * 3600_000 };
  }
  if (/weekly/i.test(msg)) {
    return { resetHint: "weekly", suggestedCooldownMs: 2 * 3600_000 };
  }
  if (/daily/i.test(msg)) {
    return { resetHint: "daily", suggestedCooldownMs: 60 * 60_000 };
  }
  return { resetHint: null, suggestedCooldownMs: 30 * 60_000 };
}

/**
 * Classifies an ACP / runtime error message into deterministic recovery buckets
 * shared across Worker, Coordinator, and Integrator lifecycles.
 */
export function isFreeModelQuotaError(
  errorMessage: string,
  modelId?: string | null,
): boolean {
  const msg = String(errorMessage ?? "").trim();
  if (FREE_QUOTA_ERROR_PATTERNS.some((re) => re.test(msg))) {
    return true;
  }
  return Boolean(modelId && isModelFreeTier(modelId) && classifyFailure(msg) === "quota_exhausted");
}

export function formatActionableProviderError(input: {
  kind: "free_quota_exhausted" | "quota_exhausted" | "fatal_auth" | "rate_limited";
  errorMessage: string;
  providerId?: string | null;
  modelId?: string | null;
  failoverDetail?: string | null;
}): string {
  const targetName =
    input.modelId?.trim() || input.providerId?.trim() || "";
  const modelLabel = targetName ? `（${targetName}）` : "";
  const compactRaw = redactSensitiveText(String(input.errorMessage ?? ""))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
  const compactDetail = compactRaw ? `\n原始信息：${compactRaw}` : "";
  const failoverDetail = input.failoverDetail?.trim();

  if (input.kind === "free_quota_exhausted") {
    return `当前免费模型${modelLabel}额度已用完，无法继续调度。请在「设置 → CLI 与模型」或输入框左下角模型选择器中切换至已认证模型/订阅（如 opencode-go 等）后重试。${compactDetail}`;
  }
  if (input.kind === "quota_exhausted") {
    const tail = failoverDetail ? `\n${failoverDetail}` : compactDetail;
    return `当前模型${modelLabel}订阅额度已达到上限。请检查对应 CLI 订阅余量，或在「设置 → CLI 与模型」/ 模型选择器中切换其他已认证模型后重试。${tail}`;
  }
  if (input.kind === "fatal_auth") {
    return `当前模型${modelLabel}认证失败（API Key 无效或登录已过期）。请在终端重新登录对应 CLI（如 \`opencode auth\`）或在「设置 → CLI 与模型」中切换已认证模型后重试。${compactDetail}`;
  }
  return `当前模型${modelLabel}触发服务端限流（429），请求未获得响应。请稍后重试，或在「设置 → CLI 与模型」中切换其他已认证模型。${compactDetail}`;
}

export function classifyFailure(errorMessage: string): FailureKind {
  const msg = errorMessage.trim();
  if (QUOTA_EXHAUSTED_PATTERNS.some((re) => re.test(msg))) {
    return "quota_exhausted";
  }
  if (FATAL_AUTH_PATTERNS.some((re) => re.test(msg))) {
    return "fatal_auth";
  }
  if (TERMINAL_PATTERNS.some((re) => re.test(msg))) {
    return "terminal_failure";
  }
  if (TRANSIENT_NETWORK_PATTERNS.some((re) => re.test(msg))) {
    return "transient_network";
  }
  if (AMBIGUOUS_AUTH_PATTERNS.some((re) => re.test(msg))) {
    return "auth_or_network_ambiguous";
  }
  return "retryable_execution";
}

const DEFAULT_NEUTRAL_CONNECTIVITY_PROBE_HOSTS = [
  "dns.alidns.com",
  "1.1.1.1",
  "cloudflare-dns.com",
] as const;

export function resolveConnectivityProbeHosts(
  hostsOrHost?: string | readonly string[],
): string[] {
  if (typeof hostsOrHost === "string" && hostsOrHost.trim().length > 0) {
    return [hostsOrHost.trim()];
  }
  if (Array.isArray(hostsOrHost) && hostsOrHost.length > 0) {
    const cleaned = hostsOrHost
      .map((h) => (typeof h === "string" ? h.trim() : ""))
      .filter(Boolean);
    if (cleaned.length > 0) return cleaned;
  }
  const envHosts = (process.env.STUDIO_CONNECTIVITY_PROBE_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);
  if (envHosts.length > 0) {
    return envHosts;
  }
  return [...DEFAULT_NEUTRAL_CONNECTIVITY_PROBE_HOSTS];
}

/**
 * Default lightweight connectivity probe checking DNS resolution against configurable
 * neutral hosts (never hardcoded to a single vendor OAuth endpoint).
 */
export function createDefaultConnectivityProbe(
  hostsOrHost?: string | readonly string[],
  timeoutMs = 2_500,
): ConnectivityProbe {
  const hosts = resolveConnectivityProbeHosts(hostsOrHost);
  return {
    async check(): Promise<ConnectivityProbeResult> {
      let lastDetail = "no probe hosts configured";
      for (const host of hosts) {
        let timer: ReturnType<typeof setTimeout> | null = null;
        try {
          await Promise.race([
            dns.promises.lookup(host),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => {
                reject(new Error(`DNS probe timeout (${timeoutMs}ms) for ${host}`));
              }, timeoutMs);
              timer.unref?.();
            }),
          ]);
          return { reachable: true, detail: `ok:${host}` };
        } catch (err) {
          lastDetail = redactSensitiveText(
            err instanceof Error ? err.message : String(err),
          );
        } finally {
          if (timer) clearTimeout(timer);
        }
      }
      return {
        reachable: false,
        detail: lastDetail,
      };
    },
  };
}

interface RateLimitBucket {
  timestamps: number[];
  windowMs: number;
  updatedAt: number;
}

/** Tracks transient network wait & auto-heal counters in memory without mutating SQLite enums. */
export class RecoveryTracker {
  private readonly entries = new Map<string, InternalRecoveryState>();
  private readonly rateLimitHits = new Map<string, RateLimitBucket>();

  get(key: string): TicketRecoveryInfo | null {
    return this.entries.get(key)?.info ?? null;
  }

  getInternal(key: string): InternalRecoveryState | undefined {
    return this.entries.get(key);
  }

  setInternal(key: string, state: InternalRecoveryState): void {
    this.entries.set(key, state);
  }

  clear(key: string): void {
    this.entries.delete(key);
  }

  /** Clears ticket recovery state plus deliver:/integ: scoped entries and rate-limit buckets. */
  clearTicket(ticketId: string): void {
    const keys = [ticketId, `deliver:${ticketId}`, `integ:${ticketId}`];
    for (const k of keys) {
      this.entries.delete(k);
      this.rateLimitHits.delete(k);
    }
  }

  pruneExpiredRateLimitHits(
    now: number = Date.now(),
    fallbackWindowMs: number = DEFAULT_RATE_LIMIT_WINDOW_MS,
  ): number {
    let removed = 0;
    for (const [key, bucket] of this.rateLimitHits.entries()) {
      const effectiveWindow = Math.max(1_000, bucket.windowMs || fallbackWindowMs);
      const cutoff = now - effectiveWindow;
      const fresh = bucket.timestamps.filter((ts) => ts >= cutoff);
      if (fresh.length === 0) {
        this.rateLimitHits.delete(key);
        removed += 1;
      } else if (fresh.length !== bucket.timestamps.length) {
        bucket.timestamps = fresh;
      }
    }
    return removed;
  }

  recordRateLimitHit(
    bucketKey: string,
    now: number = Date.now(),
    windowMs: number = DEFAULT_RATE_LIMIT_WINDOW_MS,
  ): number {
    this.pruneExpiredRateLimitHits(now, windowMs);
    const effectiveWindow = Math.max(1_000, windowMs);
    const cutoff = now - effectiveWindow;
    const prev = this.rateLimitHits.get(bucketKey)?.timestamps ?? [];
    const fresh = prev.filter((ts) => ts >= cutoff);
    fresh.push(now);
    this.rateLimitHits.set(bucketKey, {
      timestamps: fresh,
      windowMs: effectiveWindow,
      updatedAt: now,
    });
    return fresh.length;
  }

  clearRateLimitHits(bucketKey: string): void {
    this.rateLimitHits.delete(bucketKey);
  }

  hasRateLimitHits(bucketKey: string): boolean {
    return this.rateLimitHits.has(bucketKey);
  }

  getTrackedCounts(): { entries: number; rateLimitBuckets: number } {
    return {
      entries: this.entries.size,
      rateLimitBuckets: this.rateLimitHits.size,
    };
  }
}

function deferForNetwork(
  params: EvaluateRecoveryParams,
  now: number,
  userMessage: string,
  category: SchedulingErrorCategory = "network_error",
): RecoveryDecision {
  const safeErr = redactSensitiveText(params.errorMessage);
  const safeUserMessage = redactSensitiveText(userMessage);
  const baseMs = Math.max(10, params.networkBackoffBaseMs ?? DEFAULT_NETWORK_BASE_MS);
  const maxMs = Math.max(baseMs, params.networkBackoffMaxMs ?? DEFAULT_NETWORK_MAX_MS);
  const maxWaitMs = Math.max(maxMs, params.maxNetworkWaitMs ?? DEFAULT_MAX_NETWORK_WAIT_MS);
  const existing = params.tracker.getInternal(params.key);
  const startedAt = existing?.startedAt ?? now;

  if (now - startedAt > maxWaitMs) {
    params.tracker.clear(params.key);
    return {
      action: "fail_terminal",
      category: "network_timeout",
      errorCategory: category,
      reason: safeErr,
      userMessage: `网络持续中断超过等待上限，任务已暂停保留现场（最后错误：${safeErr.slice(0, 180)}）`,
    };
  }

  const priorAttempts = existing?.networkAttempts ?? 0;
  const delayMs = Math.min(maxMs, baseMs * Math.pow(2, Math.min(priorAttempts, 8)));
  const nextAttempt = priorAttempts + 1;
  params.tracker.setInternal(params.key, {
    startedAt,
    networkAttempts: nextAttempt,
    authReprobeAttempts: existing?.authReprobeAttempts ?? 0,
    autoHealAttempts: existing?.autoHealAttempts ?? 0,
    info: {
      state: "waiting_network",
      reason: safeUserMessage,
      attempt: nextAttempt,
      nextRetryAt: now + delayMs,
    },
  });

  return {
    action: "wait_network",
    category,
    delayMs,
    reason: safeErr,
    userMessage: safeUserMessage,
  };
}

function extractRpcCodeAndData(params: EvaluateRecoveryParams): {
  code?: number | string;
  data?: unknown;
} {
  let code: number | string | undefined =
    params.rpcCode !== null && params.rpcCode !== undefined ? params.rpcCode : undefined;
  let data: unknown = params.rpcData;

  if (params.rawError instanceof AcpRpcError) {
    if (code === undefined) code = params.rawError.code;
    if (data === undefined) data = params.rawError.data;
  } else if (params.rawError && typeof params.rawError === "object") {
    const rec = params.rawError as Record<string, unknown>;
    if (
      code === undefined &&
      (typeof rec.code === "number" || typeof rec.code === "string")
    ) {
      code = rec.code;
    }
    if (data === undefined && "data" in rec) {
      data = rec.data;
    }
  }
  return { code, data };
}

/**
 * Evaluates an execution failure using the unified 12-category scheduling error
 * taxonomy. Auth/credential/capability/CLI/disk/permission errors with
 * `retryable === false && requiresUserAction === true` NEVER enter `waiting_network`
 * and NEVER trigger connectivity probes.
 */
export async function evaluateRecoveryDecision(
  params: EvaluateRecoveryParams,
): Promise<RecoveryDecision> {
  const now = params.now ?? Date.now();
  const safeErrorMessage = redactSensitiveText(params.errorMessage);
  const { code, data } = extractRpcCodeAndData(params);

  // Check quota exhaustion first (covers free-limit & provider billing wording)
  if (QUOTA_EXHAUSTED_PATTERNS.some((re) => re.test(params.errorMessage.trim()))) {
    const hint = parseQuotaResetHint(safeErrorMessage);
    params.tracker.clear(params.key);
    return {
      action: "failover_quota",
      category: "quota_exhausted",
      reason: safeErrorMessage,
      resetHint: hint.resetHint,
      suggestedCooldownMs: hint.suggestedCooldownMs,
      userMessage: `当前订阅/模型达到使用上限（${safeErrorMessage.slice(0, 180)}）`,
    };
  }

  const classified = classifySchedulingError({
    message: params.errorMessage,
    code,
    data,
    providerId: params.providerId,
    modelId: params.modelId,
  });

  // Hard rule: auth/credential failures NEVER enter waiting_network or probe connectivity
  if (
    classified.category === "auth_failed" ||
    classified.category === "credential_expired"
  ) {
    params.tracker.clear(params.key);
    const actionable = formatActionableProviderError({
      kind: "fatal_auth",
      errorMessage: classified.summary,
      providerId: params.providerId,
      modelId: params.modelId,
    });
    return {
      action: "waiting_auth_recovery",
      category: classified.category,
      retryable: false,
      requiresUserAction: true,
      summary: classified.summary,
      recoveryHint: classified.recoveryHint,
      reason: classified.summary,
      userMessage: actionable || classified.recoveryHint,
      ...(classified.rpcCode !== undefined ? { rpcCode: classified.rpcCode } : {}),
    };
  }

  // Legacy silent-exit sentinel remains fail_terminal
  if (/silent\s+exit\s+after\s+reminder/i.test(params.errorMessage)) {
    params.tracker.clear(params.key);
    return {
      action: "fail_terminal",
      category: "terminal_failure",
      errorCategory: "execution_timeout",
      reason: safeErrorMessage,
      userMessage: safeErrorMessage,
    };
  }

  // Hard rule: non-retryable user-action errors fail fast (NEVER waiting_network!)
  if (classified.retryable === false && classified.requiresUserAction === true) {
    params.tracker.clear(params.key);
    const meta = SCHEDULING_ERROR_META[classified.category];
    return {
      action: "fail_fast",
      category: classified.category,
      retryable: false,
      requiresUserAction: true,
      summary: classified.summary,
      recoveryHint: classified.recoveryHint,
      reason: classified.summary,
      userMessage: `${meta.labelZh}：${classified.summary}\n${classified.recoveryHint}`,
      ...(classified.rpcCode !== undefined ? { rpcCode: classified.rpcCode } : {}),
    };
  }

  if (classified.category === "quota_exhausted") {
    const hint = parseQuotaResetHint(safeErrorMessage);
    params.tracker.clear(params.key);
    return {
      action: "failover_quota",
      category: "quota_exhausted",
      reason: classified.summary,
      resetHint: hint.resetHint,
      suggestedCooldownMs: hint.suggestedCooldownMs,
      userMessage: `当前订阅/模型达到使用上限（${classified.summary.slice(0, 180)}）`,
    };
  }

  if (
    classified.category === "rate_limited" ||
    (params.treatRepeatedRateLimitAsCooldown !== false &&
      isRateLimitError(params.errorMessage))
  ) {
    if (params.treatRepeatedRateLimitAsCooldown !== false) {
      const bucketKey = params.rateLimitKey?.trim() || params.key;
      const windowMs = params.rateLimitWindowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS;
      const threshold = Math.max(
        1,
        params.rateLimitFailoverThreshold ?? DEFAULT_RATE_LIMIT_FAILOVER_THRESHOLD,
      );
      const cooldownMs = params.rateLimitCooldownMs ?? DEFAULT_RATE_LIMIT_COOLDOWN_MS;
      const hitCount = params.tracker.recordRateLimitHit(bucketKey, now, windowMs);
      if (hitCount >= threshold) {
        params.tracker.clear(params.key);
        params.tracker.clearRateLimitHits(bucketKey);
        return {
          action: "failover_quota",
          category: "rate_limited",
          reason: classified.summary,
          resetHint: "rate_limit_429",
          suggestedCooldownMs: cooldownMs,
          userMessage: `连续触发 429 限流（${hitCount} 次），已标记池短冷却 ${Math.round(cooldownMs / 60_000)} 分钟并触发自动切换`,
        };
      }
    }
    return deferForNetwork(
      params,
      now,
      `触发限流或暂时不可用（${classified.summary.slice(0, 140)}），等待恢复后自动续跑`,
      "rate_limited",
    );
  }

  const kind = classifyFailure(params.errorMessage);
  if (kind === "fatal_auth") {
    params.tracker.clear(params.key);
    return {
      action: "waiting_auth_recovery",
      category: "auth_failed",
      retryable: false,
      requiresUserAction: true,
      summary: safeErrorMessage.slice(0, 500),
      recoveryHint: SCHEDULING_ERROR_META.auth_failed.defaultRecoveryHintZh,
      reason: safeErrorMessage.slice(0, 500),
      userMessage: formatActionableProviderError({
        kind: "fatal_auth",
        errorMessage: safeErrorMessage,
        providerId: params.providerId,
        modelId: params.modelId,
      }),
    };
  }

  if (kind === "terminal_failure") {
    params.tracker.clear(params.key);
    return {
      action: "fail_terminal",
      category: "terminal_failure",
      errorCategory: classified.category,
      reason: safeErrorMessage,
      userMessage: safeErrorMessage,
    };
  }

  // Only explicit transient network errors enter waiting_network (never unmatched runtime errors)
  if (kind === "transient_network") {
    return deferForNetwork(
      params,
      now,
      `网络异常或连接中断（${safeErrorMessage.slice(0, 140)}），等待恢复后自动续跑`,
      "network_error",
    );
  }

  // retryable_execution / execution_timeout
  const existing = params.tracker.getInternal(params.key);
  const autoAttempts = existing?.autoHealAttempts ?? 0;
  if (autoAttempts < params.maxAutoHealRounds) {
    const baseMs = Math.max(10, params.autoHealBackoffBaseMs ?? DEFAULT_AUTO_HEAL_BASE_MS);
    const delayMs = Math.min(60_000, baseMs * Math.pow(2, Math.min(autoAttempts, 6)));
    const nextAttempt = autoAttempts + 1;
    params.tracker.setInternal(params.key, {
      startedAt: existing?.startedAt ?? now,
      networkAttempts: existing?.networkAttempts ?? 0,
      authReprobeAttempts: existing?.authReprobeAttempts ?? 0,
      autoHealAttempts: nextAttempt,
      info: {
        state: "auto_retrying",
        reason: safeErrorMessage.slice(0, 160),
        attempt: nextAttempt,
        nextRetryAt: now + delayMs,
      },
    });
    return {
      action: "retry_auto_heal",
      category: classified.category === "execution_timeout" ? "execution_timeout" : undefined,
      delayMs,
      reason: safeErrorMessage,
      userMessage: `执行异常（${safeErrorMessage.slice(0, 140)}），正在自动退避重跑`,
    };
  }

  params.tracker.clear(params.key);
  return {
    action: "fail_terminal",
    category: "execution_failed",
    errorCategory:
      classified.category === "execution_timeout" ? "execution_timeout" : undefined,
    reason: safeErrorMessage,
    userMessage: safeErrorMessage,
  };
}
