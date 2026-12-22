import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import {
  classifyUsageRange,
  type ProviderQuotaSnapshotEntry,
  type QuotaResetCycle,
  type SubscriptionQuotaWindow,
} from "@gamestudio/protocol";
import {
  getBuiltinProviderCandidatePaths,
  resolveExecutablePath,
  shouldDeferLiveAcpProbeOnPassiveDiscovery,
} from "../scheduling/acp-provider-registry.js";
import { resolvePlatformSpawnSpec } from "../scheduling/process-spawn.js";
import type { SubscriptionQuotaProbe } from "./subscription-usage-service.js";

const DEFAULT_CACHE_TTL_MS = 60_000;
const DEFAULT_ERROR_CACHE_TTL_MS = 15_000;
const MAX_RESPONSE_BYTES = 1_000_000;
const MAX_ERROR_LEN = 160;

const EMAIL_RE = /(^|[\s@<("'`])[^\s@<>"'`]+@[^\s@<>"'`]+\.[^\s@<>"'`]+/g;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const SK_TOKEN_RE = /\bsk-[A-Za-z0-9._-]{8,}/g;
const LONG_SECRET_RE = /[A-Za-z0-9._-]{32,}/g;

const OPENCODE_GO_USAGE_URL = "https://opencode.ai/zen/go/v1/usage";
const CODEX_WHAM_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";
const CLAUDE_OAUTH_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";

export interface CliExecResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
}

export type CliExecFn = (
  binaryPath: string,
  args: string[],
  options: { timeoutMs: number; env: NodeJS.ProcessEnv },
) => Promise<CliExecResult>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

function parseTimestampMs(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    // Distinguish unix seconds vs milliseconds
    return raw < 10_000_000_000 ? Math.trunc(raw * 1000) : Math.trunc(raw);
  }
  if (typeof raw === "string" && raw.trim().length > 0) {
    const parsed = Date.parse(raw.trim());
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.trunc(parsed);
    }
  }
  return null;
}

function clampPercent(raw: number): number {
  if (!Number.isFinite(raw)) return 0;
  return Math.min(100, Math.max(0, Math.round(raw)));
}

function makeQuotaWindow(input: {
  id: string;
  label: string;
  group?: string | null;
  resetCycle: QuotaResetCycle;
  usedPercent: number;
  resetAt: number | null;
}): SubscriptionQuotaWindow {
  const usedPercent = clampPercent(input.usedPercent);
  const remainingPercent = Math.max(0, 100 - usedPercent);
  const classified = classifyUsageRange(usedPercent, 100);
  return {
    id: input.id,
    label: input.label,
    group: input.group ?? null,
    resetCycle: input.resetCycle,
    usedPercent,
    remainingPercent,
    level: classified.level,
    levelLabel: classified.levelLabel,
    resetAt: input.resetAt,
  };
}

function pickBottleneckWindow(
  windows: ReadonlyArray<SubscriptionQuotaWindow>,
): SubscriptionQuotaWindow {
  let best = windows[0]!;
  for (let i = 1; i < windows.length; i += 1) {
    const candidate = windows[i]!;
    if (candidate.usedPercent > best.usedPercent) {
      best = candidate;
      continue;
    }
    if (candidate.usedPercent === best.usedPercent) {
      const bestHasReset = best.resetAt !== null ? 1 : 0;
      const candHasReset = candidate.resetAt !== null ? 1 : 0;
      if (candHasReset > bestHasReset) {
        best = candidate;
      }
    }
  }
  return best;
}

/**
 * Strips emails, Bearer tokens, API keys, and long opaque strings from probe error text
 * so credentials or account PII can never leak to logs, HTTP responses, or UI.
 */
export function sanitizeQuotaErrorMessage(
  raw: string,
  secretsToStrip: ReadonlyArray<string | null | undefined> = [],
): string {
  let text = raw;
  for (const secret of secretsToStrip) {
    if (secret && secret.trim().length > 0) {
      text = text.replaceAll(secret, "[redacted]");
    }
  }
  text = text
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(EMAIL_RE, "$1[email]")
    .replace(BEARER_RE, "Bearer [redacted]")
    .replace(SK_TOKEN_RE, "[redacted]")
    .replace(LONG_SECRET_RE, "[redacted]");

  if (!text) return "远端额度采集失败";
  if (text.length <= MAX_ERROR_LEN) return text;
  return `${text.slice(0, MAX_ERROR_LEN - 1).trimEnd()}…`;
}

export interface CachedQuotaProbeOptions {
  id: string;
  providerId: string;
  onlyWhenEnabled?: boolean;
  cacheTtlMs?: number;
  errorCacheTtlMs?: number;
  maxErrorBackoffMs?: number;
  now?: () => number;
  fetcher: () => Promise<ProviderQuotaSnapshotEntry | null>;
}

/**
 * Wraps a provider quota fetcher with TTL caching, exponential error backoff, and single-flight
 * deduplication so frequent UI polling never spams CLI subprocesses or remote quota endpoints.
 */
export function createCachedQuotaProbe(
  options: CachedQuotaProbeOptions,
): SubscriptionQuotaProbe {
  const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  const errorCacheTtlMs = options.errorCacheTtlMs ?? DEFAULT_ERROR_CACHE_TTL_MS;
  const maxErrorBackoffMs = options.maxErrorBackoffMs ?? 15 * 60_000;
  const nowFn = options.now ?? (() => Date.now());

  let hasCache = false;
  let cachedAt = 0;
  let cachedValue: ProviderQuotaSnapshotEntry | null = null;
  let cachedError: Error | null = null;
  let consecutiveErrors = 0;
  let inFlight: Promise<ProviderQuotaSnapshotEntry | null> | null = null;

  return {
    id: options.id,
    providerId: options.providerId,
    onlyWhenEnabled: options.onlyWhenEnabled,
    async probe({ forceRefresh } = {}) {
      const now = nowFn();
      if (forceRefresh) {
        consecutiveErrors = 0;
      }
      if (!forceRefresh && hasCache && cacheTtlMs > 0) {
        const errorBackoffTtl = Math.min(
          maxErrorBackoffMs,
          Math.round(errorCacheTtlMs * Math.pow(4, Math.max(0, consecutiveErrors - 1))),
        );
        const ttl = cachedError ? errorBackoffTtl : cacheTtlMs;
        if (now - cachedAt < ttl) {
          if (cachedError) {
            throw cachedError;
          }
          return cachedValue;
        }
      }

      if (!forceRefresh && inFlight) {
        return inFlight;
      }

      let run: Promise<ProviderQuotaSnapshotEntry | null> | null = null;
      run = (async () => {
        try {
          const result = await options.fetcher();
          consecutiveErrors = 0;
          if (cacheTtlMs > 0) {
            hasCache = true;
            cachedAt = nowFn();
            cachedValue = result;
            cachedError = null;
          }
          return result;
        } catch (err) {
          const normalized =
            err instanceof Error ? err : new Error(String(err));
          consecutiveErrors += 1;
          if (cacheTtlMs > 0 && errorCacheTtlMs > 0) {
            hasCache = true;
            cachedAt = nowFn();
            cachedValue = null;
            cachedError = normalized;
          }
          throw normalized;
        } finally {
          if (inFlight === run) {
            inFlight = null;
          }
        }
      })();

      inFlight = run;
      return run;
    },
  };
}

function defaultExecCli(
  binaryPath: string,
  args: string[],
  options: { timeoutMs: number; env: NodeJS.ProcessEnv },
): Promise<CliExecResult> {
  return new Promise((resolve) => {
    const spawnSpec = resolvePlatformSpawnSpec(binaryPath, args, {
      env: options.env,
    });
    execFile(
      spawnSpec.command,
      spawnSpec.args,
      {
        timeout: options.timeoutMs,
        maxBuffer: 512 * 1024,
        env: options.env,
        windowsHide: spawnSpec.windowsHide,
        windowsVerbatimArguments: spawnSpec.windowsVerbatimArguments,
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({
            code: 0,
            stdout: String(stdout ?? ""),
            stderr: String(stderr ?? ""),
            timedOut: false,
          });
          return;
        }
        const errObj = error as NodeJS.ErrnoException & {
          code?: number | string;
          killed?: boolean;
          signal?: string | null;
        };
        const timedOut = Boolean(errObj.killed && errObj.signal);
        const exitCode = typeof errObj.code === "number" ? errObj.code : 1;
        resolve({
          code: exitCode,
          stdout: String(stdout ?? ""),
          stderr: String(stderr ?? errObj.message ?? ""),
          timedOut,
        });
      },
    );
  });
}

// ============================================================================
// 1. Antigravity (agy CLI) Probe — aligned with Orca's agy usage integration
// ============================================================================

function mapAgyWindowCycle(raw: string | null): QuotaResetCycle {
  if (raw === "weekly") return "weekly";
  if (raw === "5h") return "rolling_5h";
  if (raw === "daily") return "daily";
  if (raw === "monthly") return "monthly";
  return "unknown";
}

function formatAgyWindowLabel(
  groupName: string,
  bucketName: string | null,
  cycle: QuotaResetCycle,
  totalBucketsInGroup: number,
): string {
  if (totalBucketsInGroup <= 1 && !bucketName) {
    return groupName;
  }
  if (cycle === "weekly") return `${groupName} · 每周`;
  if (cycle === "rolling_5h") return `${groupName} · 5小时`;
  if (cycle === "daily") return `${groupName} · 每日`;
  if (cycle === "monthly") return `${groupName} · 每月`;
  const cleaned = (bucketName ?? "")
    .replace(/\s*limit remaining$/i, "")
    .trim();
  return cleaned ? `${groupName} · ${cleaned}` : groupName;
}

function parseAntigravityUsageObject(
  parsed: unknown,
): ProviderQuotaSnapshotEntry | null {
  if (!isRecord(parsed) || asNonEmptyString(parsed.status) !== "SUCCESS") {
    return null;
  }
  const cmd = parsed.command;
  if (!isRecord(cmd) || asNonEmptyString(cmd.name) !== "usage") {
    return null;
  }
  const data = cmd.data;
  if (!isRecord(data) || !Array.isArray(data.groups)) {
    return null;
  }

  const windows: SubscriptionQuotaWindow[] = [];
  for (const group of data.groups) {
    if (!isRecord(group)) continue;
    const groupName = asNonEmptyString(group.name);
    if (!groupName) continue;
    const rawBuckets = Array.isArray(group.buckets) ? group.buckets : [];
    const activeBuckets = rawBuckets.filter(
      (b) => isRecord(b) && b.disabled !== true,
    );
    for (const bucket of activeBuckets) {
      if (!isRecord(bucket)) continue;
      const id = asNonEmptyString(bucket.id);
      const remainingFraction = bucket.remaining_fraction;
      if (
        !id ||
        typeof remainingFraction !== "number" ||
        !Number.isFinite(remainingFraction)
      ) {
        continue;
      }
      const clampedRem = Math.min(1, Math.max(0, remainingFraction));
      const usedPercent = clampPercent((1 - clampedRem) * 100);
      const cycle = mapAgyWindowCycle(asNonEmptyString(bucket.window));
      const resetAt = parseTimestampMs(bucket.reset_time);
      const label = formatAgyWindowLabel(
        groupName,
        asNonEmptyString(bucket.name),
        cycle,
        activeBuckets.length,
      );
      windows.push(
        makeQuotaWindow({
          id,
          label,
          group: groupName,
          resetCycle: cycle,
          usedPercent,
          resetAt,
        }),
      );
    }
  }

  if (windows.length === 0) {
    return null;
  }

  const bottleneck = pickBottleneckWindow(windows);
  return {
    planLabel: "Antigravity 订阅",
    unit: "percent",
    used: bottleneck.usedPercent,
    limit: 100,
    resetCycle: bottleneck.resetCycle,
    resetAt: bottleneck.resetAt,
    source: "cli_probe",
    note: "实时采集自 agy usage（按最紧窗口计算）",
    windows,
  };
}

/**
 * Parses `agy usage --json` or `agy -p /usage --output-format json` stdout into
 * a normalized multi-window `ProviderQuotaSnapshotEntry`.
 */
export function parseAntigravityUsageJson(
  stdout: string,
): ProviderQuotaSnapshotEntry | null {
  if (!stdout || stdout.length > MAX_RESPONSE_BYTES) {
    return null;
  }
  const trimmed = stdout.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const entry = parseAntigravityUsageObject(parsed);
      if (entry) return entry;
    } catch {
      // Fall through to NDJSON line scan
    }
  }
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("{")) continue;
    try {
      const parsed = JSON.parse(line) as unknown;
      const entry = parseAntigravityUsageObject(parsed);
      if (entry) return entry;
    } catch {
      continue;
    }
  }
  return null;
}

const AGY_AUTH_ERROR_HINTS = [
  "not logged in",
  "not signed in",
  "not authenticated",
  "unauthenticated",
  "authentication required",
  "run agy login",
  "please sign in",
  "no credentials",
];

function classifyAgyCliFailure(result: CliExecResult): string {
  if (result.timedOut) {
    return "Antigravity CLI 额度查询超时";
  }
  const combined = `${result.stdout}\n${result.stderr}`.toLowerCase();
  if (AGY_AUTH_ERROR_HINTS.some((hint) => combined.includes(hint))) {
    return "Antigravity 尚未登录，请先运行 agy 完成登录";
  }
  if (combined.includes("permission_denied") || combined.includes("403")) {
    return "当前 Antigravity 账号暂无可用订阅额度权限";
  }
  const errSnippet = sanitizeQuotaErrorMessage(result.stderr || result.stdout);
  return `Antigravity 额度探测失败：${errSnippet}`;
}

export interface AntigravityQuotaProbeOptions {
  resolveBinary?: () => string | null;
  execCli?: CliExecFn;
  timeoutMs?: number;
  cacheTtlMs?: number;
  now?: () => number;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  deferOnPassive?: boolean;
}

export function createAntigravityQuotaProbe(
  options: AntigravityQuotaProbeOptions = {},
): SubscriptionQuotaProbe {
  const resolveBinary =
    options.resolveBinary ??
    (() =>
      resolveExecutablePath("agy", getBuiltinProviderCandidatePaths("agy")));
  const execCli = options.execCli ?? defaultExecCli;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const deferOnPassive =
    options.deferOnPassive !== undefined
      ? options.deferOnPassive
      : options.execCli && options.platform === undefined
        ? false
        : shouldDeferLiveAcpProbeOnPassiveDiscovery({
            platform: options.platform,
            env: options.env,
          });
  let lastCachedValue: ProviderQuotaSnapshotEntry | null = null;

  const inner = createCachedQuotaProbe({
    id: "builtin-antigravity-cli",
    providerId: "antigravity",
    cacheTtlMs: options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS,
    now: options.now,
    fetcher: async () => {
      const bin = resolveBinary();
      if (!bin) {
        return null;
      }

      const env: NodeJS.ProcessEnv = {
        ...(options.env ?? process.env),
        AGY_CLI_DISABLE_AUTO_UPDATE: "true",
      };

      const primary = await execCli(bin, ["usage", "--json"], {
        timeoutMs,
        env,
      });
      const parsedPrimary = parseAntigravityUsageJson(primary.stdout);
      if (parsedPrimary) {
        return parsedPrimary;
      }

      // Fallback for older agy versions that expose `/usage` via print mode
      const primaryErr = `${primary.stdout}\n${primary.stderr}`.toLowerCase();
      const shouldTryLegacyPrint =
        primary.code !== 0 &&
        (primaryErr.includes("unknown command") ||
          primaryErr.includes("flag provided") ||
          primaryErr.includes("usage of agy"));

      if (shouldTryLegacyPrint) {
        const legacy = await execCli(
          bin,
          ["-p", "/usage", "--output-format", "json", "--print-timeout", "15s"],
          { timeoutMs, env },
        );
        const parsedLegacy = parseAntigravityUsageJson(legacy.stdout);
        if (parsedLegacy) {
          return parsedLegacy;
        }
        throw new Error(classifyAgyCliFailure(legacy));
      }

      throw new Error(classifyAgyCliFailure(primary));
    },
  });

  return {
    id: inner.id,
    providerId: inner.providerId,
    onlyWhenEnabled: inner.onlyWhenEnabled,
    async probe(probeOpts = {}) {
      if (deferOnPassive && !probeOpts.forceRefresh) {
        return lastCachedValue;
      }
      const res = await inner.probe(probeOpts);
      lastCachedValue = res;
      return res;
    },
  };
}

// ============================================================================
// 2. OpenCode Go Probe — aligned with Orca's opencode-go usage fetcher
// ============================================================================

interface OpenCodeResolvedCredential {
  key: string;
  orgId?: string;
}

function extractOpenCodeKeyFromObject(
  value: unknown,
): { key: string; orgId?: string } | null {
  if (!isRecord(value)) return null;
  const type = asNonEmptyString(value.type);
  if (type === "key" || type === "api") {
    const key = asNonEmptyString(value.key);
    return key ? { key } : null;
  }
  if (type === "oauth") {
    const access = asNonEmptyString(value.access);
    if (!access) return null;
    const meta = isRecord(value.metadata) ? value.metadata : null;
    const orgId =
      asNonEmptyString(value.orgId) ??
      asNonEmptyString(value.org_id) ??
      asNonEmptyString(value.accountId) ??
      (meta ? asNonEmptyString(meta.orgId) ?? asNonEmptyString(meta.org_id) : null) ??
      undefined;
    return { key: access, orgId };
  }
  return null;
}

function readOpenCodeCredentialFromDb(
  dbPath: string,
): OpenCodeResolvedCredential | null {
  if (!fs.existsSync(dbPath)) {
    return null;
  }
  let db: Database.Database | null = null;
  try {
    db = new Database(dbPath, {
      readonly: true,
      fileMustExist: true,
      timeout: 1500,
    });
    const tableExists = db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'credential' LIMIT 1",
      )
      .get();
    if (!tableExists) {
      return null;
    }

    let rows: Array<{ integration_id?: unknown; value?: unknown }> = [];
    try {
      rows = db
        .prepare(
          "SELECT integration_id, value FROM credential ORDER BY active DESC, time_updated DESC LIMIT 64",
        )
        .all() as Array<{ integration_id?: unknown; value?: unknown }>;
    } catch {
      rows = db
        .prepare("SELECT integration_id, value FROM credential LIMIT 64")
        .all() as Array<{ integration_id?: unknown; value?: unknown }>;
    }

    let consoleFallback: OpenCodeResolvedCredential | null = null;
    for (const row of rows) {
      const integrationId = asNonEmptyString(row.integration_id);
      const rawValue = typeof row.value === "string" ? row.value : null;
      if (!integrationId || !rawValue) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawValue);
      } catch {
        continue;
      }
      const extracted = extractOpenCodeKeyFromObject(parsed);
      if (!extracted) continue;
      if (integrationId === "opencode-go") {
        return extracted;
      }
      if (
        !consoleFallback &&
        (integrationId === "opencode" || integrationId === "opencode-console")
      ) {
        consoleFallback = extracted;
      }
    }
    return consoleFallback;
  } catch {
    return null;
  } finally {
    try {
      if (db?.open) db.close();
    } catch {
      // ignore close errors
    }
  }
}

function readOpenCodeCredentialFromAuthJson(
  authPath: string,
): OpenCodeResolvedCredential | null {
  if (!fs.existsSync(authPath)) {
    return null;
  }
  try {
    const raw = fs.readFileSync(authPath, "utf8");
    if (raw.length > MAX_RESPONSE_BYTES) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) return null;
    const direct = extractOpenCodeKeyFromObject(parsed["opencode-go"]);
    if (direct) return direct;
    return extractOpenCodeKeyFromObject(parsed.opencode);
  } catch {
    return null;
  }
}

function resolveOpenCodeGoCredential(options: {
  dbPaths: string[];
  authJsonPaths: string[];
  env: NodeJS.ProcessEnv;
}): OpenCodeResolvedCredential | null {
  for (const dbPath of options.dbPaths) {
    const found = readOpenCodeCredentialFromDb(dbPath);
    if (found) return found;
  }
  for (const authPath of options.authJsonPaths) {
    const found = readOpenCodeCredentialFromAuthJson(authPath);
    if (found) return found;
  }
  const envKey = asNonEmptyString(options.env.OPENCODE_API_KEY);
  if (envKey) {
    return { key: envKey };
  }
  return null;
}

function parseMicroCentWindow(
  entry: unknown,
  id: string,
  label: string,
  resetCycle: QuotaResetCycle,
): SubscriptionQuotaWindow | null {
  if (!isRecord(entry)) return null;
  const used = Number(entry.usedMicroCents);
  const limit = Number(entry.limitMicroCents);
  if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) {
    return null;
  }
  return makeQuotaWindow({
    id,
    label,
    resetCycle,
    usedPercent: (used / limit) * 100,
    resetAt: parseTimestampMs(entry.resetsAt),
  });
}

function parsePercentWindow(
  entry: unknown,
  id: string,
  label: string,
  resetCycle: QuotaResetCycle,
): SubscriptionQuotaWindow | null {
  if (!isRecord(entry)) return null;
  const percent = entry.percent;
  if (typeof percent !== "number" || !Number.isFinite(percent)) {
    return null;
  }
  return makeQuotaWindow({
    id,
    label,
    resetCycle,
    usedPercent: percent,
    resetAt: parseTimestampMs(entry.resetsAt),
  });
}

/**
 * Parses OpenCode Go usage responses (both `/zen/go/v1/usage` direct format and
 * console `access.meters` format) into a multi-window `ProviderQuotaSnapshotEntry`.
 */
export function parseOpenCodeGoUsageResponse(
  bodyText: string,
): ProviderQuotaSnapshotEntry | null {
  if (!bodyText || bodyText.length > MAX_RESPONSE_BYTES) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) {
    return null;
  }

  const windows: SubscriptionQuotaWindow[] = [];

  if (isRecord(parsed.usage)) {
    const rolling = parsePercentWindow(
      parsed.usage.rolling,
      "rolling",
      "5 小时滚动",
      "rolling_5h",
    );
    const weekly = parsePercentWindow(
      parsed.usage.weekly,
      "weekly",
      "每周限额",
      "weekly",
    );
    const monthly = parsePercentWindow(
      parsed.usage.monthly,
      "monthly",
      "每月限额",
      "monthly",
    );
    if (rolling) windows.push(rolling);
    if (weekly) windows.push(weekly);
    if (monthly) windows.push(monthly);
  } else if (isRecord(parsed.access) && isRecord(parsed.access.meters)) {
    const meters = parsed.access.meters;
    const fiveHour = parseMicroCentWindow(
      meters.fiveHour,
      "fiveHour",
      "5 小时滚动",
      "rolling_5h",
    );
    const week = parseMicroCentWindow(meters.week, "week", "每周限额", "weekly");
    const month = parseMicroCentWindow(
      meters.month,
      "month",
      "每月限额",
      "monthly",
    );
    if (fiveHour) windows.push(fiveHour);
    if (week) windows.push(week);
    if (month) windows.push(month);
  }

  if (windows.length === 0) {
    return null;
  }

  const bottleneck = pickBottleneckWindow(windows);
  return {
    planLabel: "OpenCode Go",
    unit: "percent",
    used: bottleneck.usedPercent,
    limit: 100,
    resetCycle: bottleneck.resetCycle,
    resetAt: bottleneck.resetAt,
    source: "provider_api",
    note: "实时采集自 OpenCode Go 额度接口",
    windows,
  };
}

export interface OpenCodeGoQuotaProbeOptions {
  dbPaths?: string[];
  authJsonPaths?: string[];
  env?: NodeJS.ProcessEnv;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  cacheTtlMs?: number;
  now?: () => number;
}

export function createOpenCodeGoQuotaProbe(
  options: OpenCodeGoQuotaProbeOptions = {},
): SubscriptionQuotaProbe {
  const env = options.env ?? process.env;
  const home = os.homedir();
  const xdgDataHome = asNonEmptyString(env.XDG_DATA_HOME);

  const defaultDbPaths = Array.from(
    new Set(
      [
        asNonEmptyString(env.OPENCODE_DB),
        xdgDataHome ? path.join(xdgDataHome, "opencode", "opencode.db") : null,
        path.join(home, ".local", "share", "opencode", "opencode.db"),
      ].filter((p): p is string => Boolean(p)),
    ),
  );
  const defaultAuthJsonPaths = Array.from(
    new Set(
      [
        xdgDataHome ? path.join(xdgDataHome, "opencode", "auth.json") : null,
        path.join(home, ".local", "share", "opencode", "auth.json"),
      ].filter((p): p is string => Boolean(p)),
    ),
  );

  const dbPaths = options.dbPaths ?? defaultDbPaths;
  const authJsonPaths = options.authJsonPaths ?? defaultAuthJsonPaths;
  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;

  return createCachedQuotaProbe({
    id: "builtin-opencode-go-api",
    providerId: "opencode2",
    cacheTtlMs: options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS,
    now: options.now,
    fetcher: async () => {
      const cred = resolveOpenCodeGoCredential({ dbPaths, authJsonPaths, env });
      if (!cred) {
        return null;
      }

      const headers: Record<string, string> = {
        Authorization: `Bearer ${cred.key}`,
        Accept: "application/json",
      };
      if (cred.orgId) {
        headers["x-opencode-org-id"] = cred.orgId;
      }

      let response: Response;
      try {
        response = await fetchFn(OPENCODE_GO_USAGE_URL, {
          method: "GET",
          headers,
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        const msg = sanitizeQuotaErrorMessage(
          err instanceof Error ? err.message : "网络请求失败",
          [cred.key, cred.orgId],
        );
        throw new Error(`OpenCode Go 额度接口暂不可达：${msg}`);
      }

      const bodyText = await response.text().catch(() => "");
      if (!response.ok) {
        let errorType: string | null = null;
        try {
          const errJson = JSON.parse(bodyText) as unknown;
          if (isRecord(errJson) && isRecord(errJson.error)) {
            errorType = asNonEmptyString(errJson.error.type);
          }
        } catch {
          // ignore
        }
        if (errorType === "EntitlementError" || response.status === 403) {
          throw new Error("当前 OpenCode 账号未开通 OpenCode Go 订阅");
        }
        if (errorType === "AuthError" || response.status === 401) {
          throw new Error("OpenCode Go 凭据已失效，请在 OpenCode 中重新登录 /connect");
        }
        throw new Error(`OpenCode Go 额度接口返回异常 (${response.status})`);
      }

      const parsed = parseOpenCodeGoUsageResponse(bodyText);
      if (!parsed) {
        throw new Error("无法解析 OpenCode Go 额度响应");
      }
      return parsed;
    },
  });
}

// ============================================================================
// 3. Codex CLI Probe — aligned with Orca's ChatGPT WHAM usage fetcher
// ============================================================================

function formatPlanTitle(planType: string | null): string {
  if (!planType) return "Codex 订阅";
  const normalized = planType.trim().toLowerCase();
  if (normalized === "pro") return "Codex Pro";
  if (normalized === "plus") return "Codex Plus";
  if (normalized === "team") return "Codex Team";
  if (normalized === "enterprise") return "Codex Enterprise";
  return `Codex ${planType.trim()}`;
}

function classifyCodexWindowCycle(seconds: unknown): QuotaResetCycle {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) {
    return "unknown";
  }
  if (seconds <= 3600) return "hourly";
  if (seconds <= 6 * 3600) return "rolling_5h";
  if (seconds <= 36 * 3600) return "daily";
  if (seconds <= 10 * 86400) return "weekly";
  return "monthly";
}

export function parseCodexWhamUsageResponse(
  data: unknown,
): ProviderQuotaSnapshotEntry | null {
  if (!isRecord(data)) return null;
  const planType = asNonEmptyString(data.plan_type);
  const rateLimit = isRecord(data.rate_limit) ? data.rate_limit : null;
  const windows: SubscriptionQuotaWindow[] = [];

  const pushWindow = (
    raw: unknown,
    id: string,
    fallbackLabel: string,
    fallbackCycle: QuotaResetCycle,
  ) => {
    if (!isRecord(raw)) return;
    const used = raw.used_percent;
    if (typeof used !== "number" || !Number.isFinite(used)) return;
    const cycle =
      classifyCodexWindowCycle(raw.limit_window_seconds) === "unknown"
        ? fallbackCycle
        : classifyCodexWindowCycle(raw.limit_window_seconds);
    const label =
      cycle === "rolling_5h"
        ? "5 小时窗口"
        : cycle === "weekly"
          ? "每周限额"
          : cycle === "daily"
            ? "每日限额"
            : fallbackLabel;
    windows.push(
      makeQuotaWindow({
        id,
        label,
        resetCycle: cycle,
        usedPercent: used,
        resetAt: parseTimestampMs(raw.reset_at),
      }),
    );
  };

  if (rateLimit) {
    pushWindow(rateLimit.primary_window, "primary", "5 小时窗口", "rolling_5h");
    pushWindow(rateLimit.secondary_window, "secondary", "每周限额", "weekly");
  }

  if (windows.length === 0) {
    return null;
  }

  const bottleneck = pickBottleneckWindow(windows);
  return {
    planLabel: formatPlanTitle(planType),
    unit: "percent",
    used: bottleneck.usedPercent,
    limit: 100,
    resetCycle: bottleneck.resetCycle,
    resetAt: bottleneck.resetAt,
    source: "provider_api",
    note: "实时采集自 Codex 订阅额度接口",
    windows,
  };
}

export function createCodexQuotaProbe(
  options: {
    authJsonPath?: string;
    env?: NodeJS.ProcessEnv;
    fetchFn?: typeof fetch;
    timeoutMs?: number;
    cacheTtlMs?: number;
    now?: () => number;
    onlyWhenEnabled?: boolean;
  } = {},
): SubscriptionQuotaProbe {
  const env = options.env ?? process.env;
  const codexHome =
    asNonEmptyString(env.CODEX_HOME) ?? path.join(os.homedir(), ".codex");
  const authJsonPath = options.authJsonPath ?? path.join(codexHome, "auth.json");
  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;

  return createCachedQuotaProbe({
    id: "builtin-codex-wham-api",
    providerId: "codex",
    onlyWhenEnabled: options.onlyWhenEnabled ?? true,
    cacheTtlMs: options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS,
    now: options.now,
    fetcher: async () => {
      if (!fs.existsSync(authJsonPath)) {
        return null;
      }
      let token: string | null = null;
      let accountId: string | null = null;
      try {
        const parsed = JSON.parse(fs.readFileSync(authJsonPath, "utf8")) as unknown;
        if (isRecord(parsed) && isRecord(parsed.tokens)) {
          token = asNonEmptyString(parsed.tokens.access_token);
          accountId = asNonEmptyString(parsed.tokens.account_id);
        }
      } catch {
        return null;
      }
      if (!token) {
        return null;
      }

      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      };
      if (accountId) {
        headers["ChatGPT-Account-Id"] = accountId;
      }

      let response: Response;
      try {
        response = await fetchFn(CODEX_WHAM_USAGE_URL, {
          method: "GET",
          headers,
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        const msg = sanitizeQuotaErrorMessage(
          err instanceof Error ? err.message : "网络请求失败",
          [token, accountId],
        );
        throw new Error(`Codex 额度接口暂不可达：${msg}`);
      }

      if (response.status === 401) {
        throw new Error("Codex 登录凭据已过期，请重新登录 Codex CLI");
      }
      if (response.status === 429) {
        throw new Error("Codex 额度查询触发限流，请稍后刷新");
      }
      if (!response.ok) {
        throw new Error(`Codex 额度接口返回异常 (${response.status})`);
      }
      const data = (await response.json().catch(() => null)) as unknown;
      return parseCodexWhamUsageResponse(data);
    },
  });
}

// ============================================================================
// 4. Claude Code Probe — aligned with Orca's Anthropic OAuth usage fetcher
// ============================================================================

export function parseClaudeOAuthUsageResponse(
  data: unknown,
): ProviderQuotaSnapshotEntry | null {
  if (!isRecord(data)) return null;
  const windows: SubscriptionQuotaWindow[] = [];

  const pushClaudeWindow = (
    raw: unknown,
    id: string,
    label: string,
    resetCycle: QuotaResetCycle,
  ) => {
    if (!isRecord(raw)) return;
    const rawPct =
      typeof raw.utilization === "number"
        ? raw.utilization
        : typeof raw.used_percentage === "number"
          ? raw.used_percentage
          : null;
    if (rawPct === null || !Number.isFinite(rawPct)) return;
    windows.push(
      makeQuotaWindow({
        id,
        label,
        resetCycle,
        usedPercent: rawPct,
        resetAt: parseTimestampMs(raw.resets_at),
      }),
    );
  };

  pushClaudeWindow(data.five_hour, "five_hour", "5 小时窗口", "rolling_5h");
  pushClaudeWindow(data.seven_day, "seven_day", "每周限额", "weekly");

  if (windows.length === 0) {
    return null;
  }

  const bottleneck = pickBottleneckWindow(windows);
  return {
    planLabel: "Claude Code 订阅",
    unit: "percent",
    used: bottleneck.usedPercent,
    limit: 100,
    resetCycle: bottleneck.resetCycle,
    resetAt: bottleneck.resetAt,
    source: "provider_api",
    note: "实时采集自 Claude 订阅额度接口",
    windows,
  };
}

export function createClaudeQuotaProbe(
  options: {
    credentialsPath?: string;
    env?: NodeJS.ProcessEnv;
    fetchFn?: typeof fetch;
    timeoutMs?: number;
    cacheTtlMs?: number;
    now?: () => number;
    onlyWhenEnabled?: boolean;
  } = {},
): SubscriptionQuotaProbe {
  const env = options.env ?? process.env;
  const claudeDir =
    asNonEmptyString(env.CLAUDE_CONFIG_DIR) ?? path.join(os.homedir(), ".claude");
  const credentialsPath =
    options.credentialsPath ?? path.join(claudeDir, ".credentials.json");
  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;

  return createCachedQuotaProbe({
    id: "builtin-claude-oauth-api",
    providerId: "claude",
    onlyWhenEnabled: options.onlyWhenEnabled ?? true,
    cacheTtlMs: options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS,
    now: options.now,
    fetcher: async () => {
      if (!fs.existsSync(credentialsPath)) {
        return null;
      }
      let token: string | null = null;
      try {
        const parsed = JSON.parse(
          fs.readFileSync(credentialsPath, "utf8"),
        ) as unknown;
        if (isRecord(parsed) && isRecord(parsed.claudeAiOauth)) {
          token = asNonEmptyString(parsed.claudeAiOauth.accessToken);
        }
      } catch {
        return null;
      }
      if (!token) {
        return null;
      }

      let response: Response;
      try {
        response = await fetchFn(CLAUDE_OAUTH_USAGE_URL, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            "anthropic-beta": "oauth-2025-04-20",
            "User-Agent": "claude-code/2.1.0",
            Accept: "application/json",
          },
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        const msg = sanitizeQuotaErrorMessage(
          err instanceof Error ? err.message : "网络请求失败",
          [token],
        );
        throw new Error(`Claude 额度接口暂不可达：${msg}`);
      }

      if (response.status === 401) {
        throw new Error("Claude 登录凭据已过期，请重新登录 Claude Code");
      }
      if (!response.ok) {
        throw new Error(`Claude 额度接口返回异常 (${response.status})`);
      }
      const data = (await response.json().catch(() => null)) as unknown;
      return parseClaudeOAuthUsageResponse(data);
    },
  });
}

/**
 * Creates the default suite of built-in subscription quota probes wired into
 * GameStudio server (Antigravity CLI, OpenCode Go API, plus optional Codex/Claude).
 */
export function createBuiltinSubscriptionQuotaProbes(): SubscriptionQuotaProbe[] {
  return [
    createAntigravityQuotaProbe(),
    createOpenCodeGoQuotaProbe(),
    createCodexQuotaProbe({ onlyWhenEnabled: true }),
    createClaudeQuotaProbe({ onlyWhenEnabled: true }),
  ];
}
