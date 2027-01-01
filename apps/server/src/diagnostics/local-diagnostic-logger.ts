import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** 本地诊断日志分级（仅本地落盘，绝无网络外传） */
export type DiagLogLevel = "off" | "error" | "warn" | "info" | "debug" | "trace";
export type WritableDiagLogLevel = Exclude<DiagLogLevel, "off">;

export const DIAG_LOG_LEVEL_WEIGHT: Readonly<Record<DiagLogLevel, number>> = {
  off: 0,
  error: 1,
  warn: 2,
  info: 3,
  debug: 4,
  trace: 5,
};

/** 构建/运行日志模式：正式发布版硬锁为仅写 error，本地开发调试版默认 trace 全开 */
export type BuildLogMode = "dev" | "release";

export type DiagDomain =
  | "orchestrator"
  | "work_item"
  | "worker"
  | "routing"
  | "tokens"
  | "system";

export type KnownDiagEvent =
  | "turn.start"
  | "turn.tool_call"
  | "turn.debrief_delivery"
  | "turn.debrief_dropped"
  | "turn.warn"
  | "work_item.created"
  | "work_item.status_changed"
  | "work_item.stage_changed"
  | "work_item.progress_updated"
  | "worker.tools_injected"
  | "worker.tool_call"
  | "worker.workspace_setup"
  | "worker.merged"
  | "routing.selected"
  | "tokens.usage"
  | "auth.rejected"
  | "system.error"
  | "system.warn"
  | "system.info"
  | "system.debug"
  | "system.trace"
  | "system.muted"
  | (string & {});

export interface DiagTokenMetrics {
  input?: number;
  output?: number;
  cached?: number;
  total?: number;
  costUsd?: number;
}

export interface DiagErrorRecord {
  name: string;
  message: string;
  stack?: string;
  code?: string;
}

export interface LocalDiagEntry {
  ts: string;
  level: WritableDiagLogLevel;
  domain: DiagDomain;
  event: KnownDiagEvent;
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  spanPhase?: "start" | "end" | "error";
  durationMs?: number;
  projectId?: string;
  workItemId?: string;
  ticketId?: string;
  turnId?: string;
  memberId?: string;
  tokens?: DiagTokenMetrics;
  message?: string;
  error?: DiagErrorRecord;
  payload?: Record<string, unknown>;
}

export interface LocalDiagInput {
  domain: DiagDomain;
  event: KnownDiagEvent;
  traceId?: string;
  spanId?: string;
  parentSpanId?: string;
  spanPhase?: "start" | "end" | "error";
  durationMs?: number;
  projectId?: string;
  workItemId?: string;
  ticketId?: string;
  turnId?: string;
  memberId?: string;
  tokens?: DiagTokenMetrics;
  message?: string;
  error?: unknown;
  payload?: Record<string, unknown>;
}

export interface LocalDiagSpanStartInput extends LocalDiagInput {
  level?: WritableDiagLogLevel;
  emitStart?: boolean;
}

export interface LocalDiagSpanEndExtra {
  level?: WritableDiagLogLevel;
  event?: KnownDiagEvent;
  message?: string;
  tokens?: DiagTokenMetrics;
  payload?: Record<string, unknown>;
  projectId?: string;
  workItemId?: string;
  ticketId?: string;
  turnId?: string;
  memberId?: string;
}

export interface LocalDiagSpanHandle {
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId?: string;
  child(meta: Omit<LocalDiagSpanStartInput, "traceId" | "parentSpanId">): LocalDiagSpanHandle;
  end(extra?: LocalDiagSpanEndExtra): LocalDiagEntry | null;
  fail(err: unknown, extra?: LocalDiagSpanEndExtra): LocalDiagEntry | null;
}

export interface ResolveBuildLogModeOptions {
  env?: NodeJS.ProcessEnv;
  serverRuntimeMode?: string;
  moduleFilePath?: string;
  existsSync?: (candidatePath: string) => boolean;
  readFileSync?: (candidatePath: string, encoding: BufferEncoding) => string;
}

export interface LocalDiagnosticLoggerOptions {
  mode?: BuildLogMode;
  logsDir?: string;
  dataDir?: string;
  level?: DiagLogLevel;
  maxFileBytes?: number;
  retentionDays?: number;
  env?: NodeJS.ProcessEnv;
  serverRuntimeMode?: string;
  moduleFilePath?: string;
  existsSync?: (candidatePath: string) => boolean;
  readFileSync?: (candidatePath: string, encoding: BufferEncoding) => string;
  now?: () => Date;
}

export interface LocalDiagnosticLoggerStats {
  writtenCount: number;
  droppedByLevelCount: number;
  writeErrorCount: number;
  rotatedCount: number;
  cleanedFileCount: number;
}

export const DEFAULT_MAX_FILE_BYTES = 50 * 1024 * 1024;
export const DEFAULT_RETENTION_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;
const LOG_FILE_NAME_RE = /^(?:diag|error)-(\d{4}-\d{2}-\d{2})(?:\.\d+)?\.ndjson$/;
const PACKAGED_PATH_RE = /(?:\/server-runtime(?:\/|$)|\.app\/Contents\/Resources|\/app\.asar(?:\/|$))/i;

const PRESERVED_TOKEN_METRIC_KEY_RE =
  /^(?:tokens|(?:input|output|cached|cached[_-]?input|cache[_-]?read|cache[_-]?read[_-]?input|cache[_-]?write|cache[_-]?creation|cached[_-]?content|total|prompt|completion|reasoning|thought|max)[_-]?tokens?|token[_-]?(?:count|usage))$/i;

export interface DiagTraceContext {
  traceId?: string;
  spanId?: string;
  projectId?: string;
  workItemId?: string;
  ticketId?: string;
  turnId?: string;
  memberId?: string;
}

const diagTraceStorage = new AsyncLocalStorage<DiagTraceContext>();

/** Returns the active ambient local diagnostic trace context, if any. */
export function getCurrentDiagContext(): DiagTraceContext | undefined {
  return diagTraceStorage.getStore();
}

/** Runs `fn` with a merged ambient local diagnostic trace context (zero external propagation). */
export function runWithDiagContext<T>(ctx: DiagTraceContext, fn: () => T): T {
  const parent = diagTraceStorage.getStore();
  const merged: DiagTraceContext = {
    ...(parent ?? {}),
    ...Object.fromEntries(
      Object.entries(ctx).filter(([, v]) => v !== undefined && v !== null && v !== ""),
    ),
  };
  return diagTraceStorage.run(merged, fn);
}

const SENSITIVE_KEY_RE =
  /(?:secret|token|cookie|password|passwd|authorization|api[_-]?key|credential|private[_-]?key)/i;

const TEXT_REDACTION_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    "[REDACTED]",
  ],
  [
    /([a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:)([^/\s@]+)(@)/gi,
    "$1[REDACTED]$3",
  ],
  [/\bsk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_\-]{12,}\b/g, "[REDACTED]"],
  [/\bAIza[0-9A-Za-z\-_]{20,}\b/g, "[REDACTED]"],
  [
    /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
    "[REDACTED]",
  ],
  [/\bxox[baprs]-[A-Za-z0-9\-]{10,}\b/g, "[REDACTED]"],
  [/\bBearer\s+(?!\[REDACTED\])[^\s"',;}\r\n]+/gi, "Bearer [REDACTED]"],
  [
    /\b(studio_session\s*=\s*)(?!\[REDACTED\])([^\s"',;}\r\n]+)/gi,
    "$1[REDACTED]",
  ],
  [
    /\b(sessionToken\s*[:=]\s*["']?)(?!\[REDACTED\])([^\s"',;}\r\n]+)/gi,
    "$1[REDACTED]",
  ],
  [
    /("(?:api[_-]?key|apiKey|authorization|access[_-]?token|accessToken|refresh[_-]?token|refreshToken|client[_-]?secret|clientSecret|secret|password|passwd|cookie|set[-_]?cookie|x[-_]api[-_]key|token[_-]?hash|tokenHash|credential|private[_-]?key|privateKey|token)"\s*:\s*")((?!\[REDACTED\])(?:\\.|[^"\\])+)(")/gi,
    "$1[REDACTED]$3",
  ],
  [
    /\b((?:authorization|x[-_]api[-_]key)\s*[:=]\s*["']?)(?!\[REDACTED\])((?:Basic|Bearer)\s+[^\s"',;}\r\n]+|[^\s"',;}\r\n]+)/gi,
    "$1[REDACTED]",
  ],
  [
    /\b((?:set[-_]?cookie|cookie)\s*[:=]\s*["']?)(?!\[REDACTED\])([^\r\n"'}]+)/gi,
    "$1[REDACTED]",
  ],
  [
    /\b((?:api[_-]?key|apiKey|access[_-]?token|accessToken|refresh[_-]?token|refreshToken|client[_-]?secret|clientSecret|secret|password|passwd|token[_-]?hash|tokenHash|credential|private[_-]?key|privateKey)\s*[:=]\s*["']?)(?!\[REDACTED\])([^\s"',;}\r\n]+)/gi,
    "$1[REDACTED]",
  ],
];

function isTruthyFlag(raw: string | undefined): boolean {
  if (!raw) return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes";
}

/** 解析环境变量或运行期传入的日志分级字符串 */
export function parseDiagLogLevel(raw?: string | null): DiagLogLevel | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase();
  if (
    normalized === "off" ||
    normalized === "error" ||
    normalized === "warn" ||
    normalized === "info" ||
    normalized === "debug" ||
    normalized === "trace"
  ) {
    return normalized;
  }
  return null;
}

function hasRepoCheckout(
  moduleFilePath: string,
  existsFn: (candidatePath: string) => boolean,
): boolean {
  let cursor = path.dirname(path.resolve(moduleFilePath));
  for (let depth = 0; depth < 6; depth += 1) {
    const serverSrc = path.join(cursor, "apps", "server", "src");
    const rootPkg = path.join(cursor, "package.json");
    if (existsFn(serverSrc) && existsFn(rootPkg)) {
      return true;
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  return false;
}

function hasReleaseRuntimeManifest(
  moduleFilePath: string,
  existsFn: (candidatePath: string) => boolean,
  readFileSyncFn: (candidatePath: string, encoding: BufferEncoding) => string,
): boolean {
  let cursor = path.dirname(path.resolve(moduleFilePath));
  for (let depth = 0; depth < 6; depth += 1) {
    const manifestPath = path.join(cursor, "runtime-manifest.json");
    try {
      if (existsFn(manifestPath)) {
        const parsed = JSON.parse(readFileSyncFn(manifestPath, "utf8")) as {
          releaseBuild?: unknown;
          buildLogMode?: unknown;
        };
        if (parsed?.releaseBuild === true || parsed?.buildLogMode === "release") {
          return true;
        }
      }
    } catch {
      // Ignore unreadable or mocked manifest checks so unit tests remain isolated
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  return false;
}

/**
 * 识别当前构建/运行模式：
 * - release：正式发布构建，硬锁仅允许输出本地 error 日志，禁止调试追踪
 * - dev：仓库源码本地开发/编译调试阶段，默认 trace 全等级开启
 */
export function resolveBuildLogMode(
  options: ResolveBuildLogModeOptions = {},
): BuildLogMode {
  const env = options.env ?? process.env;
  const buildModeEnv = env.GAMESTUDIO_BUILD_MODE?.trim().toLowerCase();
  const runtimeMode = (
    options.serverRuntimeMode ?? env.GAMESTUDIO_SERVER_RUNTIME_MODE
  )
    ?.trim()
    .toLowerCase();
  const moduleFilePath = options.moduleFilePath ?? fileURLToPath(import.meta.url);
  const normalizedModulePath = moduleFilePath.replace(/\\/g, "/");
  const existsFn = options.existsSync ?? fs.existsSync;
  const readFileSyncFn =
    options.readFileSync ??
    ((candidatePath: string, encoding: BufferEncoding) =>
      fs.readFileSync(candidatePath, encoding));

  // 1. 无条件发布与打包硬锁优先级最高，禁止任何环境变量绕过
  if (
    isTruthyFlag(env.GAMESTUDIO_RELEASE_BUILD) ||
    buildModeEnv === "release" ||
    isTruthyFlag(env.GAMESTUDIO_PACKAGED) ||
    runtimeMode === "bundled_desktop" ||
    runtimeMode === "packaged" ||
    PACKAGED_PATH_RE.test(normalizedModulePath) ||
    hasReleaseRuntimeManifest(moduleFilePath, existsFn, readFileSyncFn)
  ) {
    return "release";
  }

  // 2. 非发布/非打包态允许显式开发调试模式
  if (
    buildModeEnv === "dev" ||
    buildModeEnv === "debug" ||
    runtimeMode === "repo_dev"
  ) {
    return "dev";
  }

  // 3. 源码仓库检出态检测；无法确认处于源码调试态时按 release fail-closed
  if (hasRepoCheckout(moduleFilePath, existsFn)) {
    return "dev";
  }

  return "release";
}

/** 解析默认本机日志目录（发布态 logs/，开发调试态 logs/diagnostics/） */
export function resolveDefaultLogsDir(
  options: {
    mode?: BuildLogMode;
    dataDir?: string;
    env?: NodeJS.ProcessEnv;
  } = {},
): string {
  const env = options.env ?? process.env;
  const mode = options.mode ?? resolveBuildLogMode({ env });
  const baseDataDir =
    options.dataDir?.trim() ||
    env.STUDIO_DATA_DIR?.trim() ||
    (env.VITEST
      ? path.join(env.TMPDIR?.trim() || os.tmpdir(), "gamestudio-vitest-diag")
      : path.join(os.homedir(), ".gamestudio"));
  return mode === "release"
    ? path.join(baseDataDir, "logs")
    : path.join(baseDataDir, "logs", "diagnostics");
}

/** 生成因果链路 traceId */
export function createTraceId(): string {
  return `trc_${crypto.randomBytes(8).toString("hex")}`;
}

/** 生成因果节点 spanId */
export function createSpanId(): string {
  return `spn_${crypto.randomBytes(6).toString("hex")}`;
}

/** 判断字段名是否属于敏感凭据字段（仅放行数值型 LLM token 计数指标，字符串值一律脱敏） */
export function isSensitiveKey(key: string, value?: unknown): boolean {
  if (PRESERVED_TOKEN_METRIC_KEY_RE.test(key)) {
    if (value === undefined) {
      return false;
    }
    if (
      key.toLowerCase() === "tokens" &&
      typeof value === "object" &&
      value !== null
    ) {
      return false;
    }
    return typeof value !== "number";
  }
  return SENSITIVE_KEY_RE.test(key);
}

/** 脱敏字符串中的私钥、基础认证 URL、常见密钥、Bearer 与会话 Cookie（幂等） */
export function redactSensitiveString(input: string): string {
  if (!input) return input;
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
  if (typeof value === "string") return redactSensitiveString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "symbol" || typeof value === "function") {
    return String(value);
  }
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
        message: redactSensitiveString(value.message),
      };
      if (typeof value.stack === "string") {
        out.stack = redactSensitiveString(value.stack);
      }
      for (const key of Object.keys(value)) {
        const rawVal = (value as unknown as Record<string, unknown>)[key];
        out[key] = isSensitiveKey(key, rawVal)
          ? "[REDACTED]"
          : redactRecursive(rawVal, depth + 1, maxDepth, seen);
      }
      return out;
    }
    if (Array.isArray(value)) {
      return value.map((item) =>
        redactRecursive(item, depth + 1, maxDepth, seen),
      );
    }
    if (value instanceof Map) {
      const out: Record<string, unknown> = {};
      for (const [rawKey, entryVal] of value.entries()) {
        const key = String(rawKey);
        out[key] = isSensitiveKey(key, entryVal)
          ? "[REDACTED]"
          : redactRecursive(entryVal, depth + 1, maxDepth, seen);
      }
      return out;
    }
    if (value instanceof Set) {
      return Array.from(value, (item) =>
        redactRecursive(item, depth + 1, maxDepth, seen),
      );
    }

    const out: Record<string, unknown> = {};
    for (const [key, entryVal] of Object.entries(
      value as Record<string, unknown>,
    )) {
      if (isSensitiveKey(key, entryVal)) {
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

/** 深度递归脱敏任意对象、数组、Map、Set 与 Error，安全处理循环引用与最大深度 */
export function redactSensitiveValue<T = unknown>(
  value: T,
  maxDepth = 10,
): unknown {
  const safeMaxDepth =
    typeof maxDepth === "number" && Number.isFinite(maxDepth) && maxDepth >= 0
      ? Math.floor(maxDepth)
      : 10;
  return redactRecursive(value, 0, safeMaxDepth, new WeakSet<object>());
}

function normalizeErrorRecord(err: unknown): DiagErrorRecord | undefined {
  if (err === undefined || err === null) return undefined;
  if (err instanceof Error) {
    const rec: DiagErrorRecord = {
      name: err.name || "Error",
      message: redactSensitiveString(err.message || ""),
    };
    if (typeof err.stack === "string") {
      rec.stack = redactSensitiveString(err.stack);
    }
    const maybeCode = (err as { code?: unknown }).code;
    if (typeof maybeCode === "string" || typeof maybeCode === "number") {
      rec.code = String(maybeCode);
    }
    return rec;
  }
  if (typeof err === "object") {
    const raw = err as Record<string, unknown>;
    const rec: DiagErrorRecord = {
      name:
        typeof raw.name === "string" && raw.name.trim()
          ? redactSensitiveString(raw.name)
          : "Error",
      message:
        typeof raw.message === "string"
          ? redactSensitiveString(raw.message)
          : redactSensitiveString(String(err)),
    };
    if (typeof raw.stack === "string") {
      rec.stack = redactSensitiveString(raw.stack);
    }
    if (typeof raw.code === "string" || typeof raw.code === "number") {
      rec.code = String(raw.code);
    }
    return rec;
  }
  return {
    name: "Error",
    message: redactSensitiveString(String(err)),
  };
}

function normalizeTokenMetrics(
  raw: DiagTokenMetrics | undefined,
): DiagTokenMetrics | undefined {
  if (!raw) return undefined;
  const out: DiagTokenMetrics = {};
  if (typeof raw.input === "number" && Number.isFinite(raw.input)) {
    out.input = raw.input;
  }
  if (typeof raw.output === "number" && Number.isFinite(raw.output)) {
    out.output = raw.output;
  }
  if (typeof raw.cached === "number" && Number.isFinite(raw.cached)) {
    out.cached = raw.cached;
  }
  if (typeof raw.total === "number" && Number.isFinite(raw.total)) {
    out.total = raw.total;
  }
  if (typeof raw.costUsd === "number" && Number.isFinite(raw.costUsd)) {
    out.costUsd = raw.costUsd;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function formatUtcDateKey(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseUtcDateMidnightMs(dateKey: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  return Number.isFinite(ms) ? ms : null;
}

/** 本地分级结构化诊断日志记录器（100% 本机落盘、零外传、发布版硬锁纯 error） */
export class LocalDiagnosticLogger {
  private readonly mode: BuildLogMode;
  private readonly logsDir: string;
  private readonly maxFileBytes: number;
  private readonly retentionDays: number;
  private readonly now: () => Date;
  private level: DiagLogLevel;
  private lastCleanupDateKey: string | null = null;
  private stats: LocalDiagnosticLoggerStats = {
    writtenCount: 0,
    droppedByLevelCount: 0,
    writeErrorCount: 0,
    rotatedCount: 0,
    cleanedFileCount: 0,
  };

  constructor(options: LocalDiagnosticLoggerOptions = {}) {
    const env = options.env ?? process.env;
    this.mode =
      options.mode ??
      resolveBuildLogMode({
        env,
        serverRuntimeMode: options.serverRuntimeMode,
        moduleFilePath: options.moduleFilePath,
        existsSync: options.existsSync,
        readFileSync: options.readFileSync,
      });
    this.logsDir =
      options.logsDir?.trim() ||
      resolveDefaultLogsDir({ mode: this.mode, dataDir: options.dataDir, env });
    this.maxFileBytes =
      typeof options.maxFileBytes === "number" &&
      Number.isFinite(options.maxFileBytes) &&
      options.maxFileBytes > 0
        ? Math.floor(options.maxFileBytes)
        : DEFAULT_MAX_FILE_BYTES;
    this.retentionDays =
      typeof options.retentionDays === "number" &&
      Number.isFinite(options.retentionDays) &&
      options.retentionDays >= 0
        ? Math.floor(options.retentionDays)
        : DEFAULT_RETENTION_DAYS;
    this.now = options.now ?? (() => new Date());

    const requested =
      options.level ?? parseDiagLogLevel(env.GAMESTUDIO_LOG_LEVEL) ?? null;
    if (this.mode === "release") {
      // 发布版严禁高于 error：仅允许 off 或 error
      this.level = requested === "off" ? "off" : "error";
    } else {
      this.level = requested ?? "trace";
    }
  }

  getMode(): BuildLogMode {
    return this.mode;
  }

  getLevel(): DiagLogLevel {
    return this.level;
  }

  getLogsDir(): string {
    return this.logsDir;
  }

  getStats(): Readonly<LocalDiagnosticLoggerStats> {
    return { ...this.stats };
  }

  isDebugDiagnosticEnabled(): boolean {
    return this.mode === "dev" && DIAG_LOG_LEVEL_WEIGHT[this.level] > 1;
  }

  shouldLog(level: WritableDiagLogLevel): boolean {
    if (this.level === "off") return false;
    if (this.mode === "release" && level !== "error") {
      return false;
    }
    return DIAG_LOG_LEVEL_WEIGHT[level] <= DIAG_LOG_LEVEL_WEIGHT[this.level];
  }

  setRuntimeLogLevel(level: DiagLogLevel): DiagLogLevel {
    if (this.mode === "release") {
      // 发布版硬锁：只允许静默 off 或钳制为 error
      this.level = level === "off" ? "off" : "error";
      return this.level;
    }
    this.level = level;
    return this.level;
  }

  logError(input: LocalDiagInput): LocalDiagEntry | null {
    return this.log("error", input);
  }

  logWarn(input: LocalDiagInput): LocalDiagEntry | null {
    return this.log("warn", input);
  }

  logInfo(input: LocalDiagInput): LocalDiagEntry | null {
    return this.log("info", input);
  }

  logDebug(input: LocalDiagInput): LocalDiagEntry | null {
    return this.log("debug", input);
  }

  logTrace(input: LocalDiagInput): LocalDiagEntry | null {
    return this.log("trace", input);
  }

  log(level: WritableDiagLogLevel, input: LocalDiagInput): LocalDiagEntry | null {
    if (!this.shouldLog(level)) {
      this.stats.droppedByLevelCount += 1;
      return null;
    }

    const nowDate = this.now();
    const dateKey = formatUtcDateKey(nowDate);
    const ambient = diagTraceStorage.getStore();
    const resolvedSpanId = input.spanId ?? createSpanId();
    const resolvedParentSpanId =
      input.parentSpanId ??
      (ambient?.spanId && ambient.spanId !== resolvedSpanId ? ambient.spanId : undefined);
    const entry: LocalDiagEntry = {
      ts: nowDate.toISOString(),
      level,
      domain: input.domain,
      event: input.event,
      traceId: input.traceId ?? ambient?.traceId ?? createTraceId(),
      spanId: resolvedSpanId,
    };

    if (resolvedParentSpanId) entry.parentSpanId = resolvedParentSpanId;
    if (input.spanPhase) entry.spanPhase = input.spanPhase;
    if (typeof input.durationMs === "number" && Number.isFinite(input.durationMs)) {
      entry.durationMs = Math.max(0, Math.round(input.durationMs));
    }
    const projectId = input.projectId ?? ambient?.projectId;
    const workItemId = input.workItemId ?? ambient?.workItemId;
    const ticketId = input.ticketId ?? ambient?.ticketId;
    const turnId = input.turnId ?? ambient?.turnId;
    const memberId = input.memberId ?? ambient?.memberId;
    if (projectId) entry.projectId = projectId;
    if (workItemId) entry.workItemId = workItemId;
    if (ticketId) entry.ticketId = ticketId;
    if (turnId) entry.turnId = turnId;
    if (memberId) entry.memberId = memberId;

    const normalizedTokens = normalizeTokenMetrics(input.tokens);
    if (normalizedTokens) {
      entry.tokens = normalizedTokens;
    }
    if (typeof input.message === "string") {
      entry.message = redactSensitiveString(input.message);
    }
    const normalizedErr = normalizeErrorRecord(input.error);
    if (normalizedErr) {
      entry.error = normalizedErr;
    }
    if (input.payload !== undefined) {
      entry.payload = redactSensitiveValue(input.payload) as Record<string, unknown>;
    }

    const line = `${JSON.stringify(entry)}\n`;
    const written = this.appendLineSafely(dateKey, nowDate, line);
    if (!written) {
      return null;
    }
    this.stats.writtenCount += 1;
    return entry;
  }

  startSpan(meta: LocalDiagSpanStartInput): LocalDiagSpanHandle {
    const startedAtMs = this.now().getTime();
    const ambient = diagTraceStorage.getStore();
    const traceId = meta.traceId ?? ambient?.traceId ?? createTraceId();
    const spanId = meta.spanId ?? createSpanId();
    const parentSpanId =
      meta.parentSpanId ??
      (ambient?.spanId && ambient.spanId !== spanId ? ambient.spanId : undefined);
    const resolvedMeta: LocalDiagSpanStartInput = {
      ...meta,
      projectId: meta.projectId ?? ambient?.projectId,
      workItemId: meta.workItemId ?? ambient?.workItemId,
      ticketId: meta.ticketId ?? ambient?.ticketId,
      turnId: meta.turnId ?? ambient?.turnId,
      memberId: meta.memberId ?? ambient?.memberId,
    };
    const baseLevel: WritableDiagLogLevel = resolvedMeta.level ?? "info";
    let finished = false;

    if (resolvedMeta.emitStart) {
      this.log(baseLevel, {
        ...resolvedMeta,
        traceId,
        spanId,
        parentSpanId,
        spanPhase: "start",
      });
    }

    const mergePayload = (
      extraPayload: Record<string, unknown> | undefined,
    ): Record<string, unknown> | undefined => {
      if (!resolvedMeta.payload && !extraPayload) return undefined;
      return { ...(resolvedMeta.payload ?? {}), ...(extraPayload ?? {}) };
    };

    const handle: LocalDiagSpanHandle = {
      traceId,
      spanId,
      parentSpanId,
      child: (childMeta) =>
        this.startSpan({
          ...childMeta,
          traceId,
          parentSpanId: spanId,
        }),
      end: (extra) => {
        if (finished) return null;
        finished = true;
        const durationMs = Math.max(0, this.now().getTime() - startedAtMs);
        return this.log(extra?.level ?? baseLevel, {
          domain: meta.domain,
          event: extra?.event ?? meta.event,
          traceId,
          spanId,
          parentSpanId,
          spanPhase: "end",
          durationMs,
          projectId: extra?.projectId ?? meta.projectId,
          workItemId: extra?.workItemId ?? meta.workItemId,
          ticketId: extra?.ticketId ?? meta.ticketId,
          turnId: extra?.turnId ?? meta.turnId,
          memberId: extra?.memberId ?? meta.memberId,
          tokens: extra?.tokens ?? meta.tokens,
          message: extra?.message ?? meta.message,
          payload: mergePayload(extra?.payload),
        });
      },
      fail: (err, extra) => {
        if (finished) return null;
        finished = true;
        const durationMs = Math.max(0, this.now().getTime() - startedAtMs);
        return this.logError({
          domain: meta.domain,
          event: extra?.event ?? meta.event,
          traceId,
          spanId,
          parentSpanId,
          spanPhase: "error",
          durationMs,
          projectId: extra?.projectId ?? meta.projectId,
          workItemId: extra?.workItemId ?? meta.workItemId,
          ticketId: extra?.ticketId ?? meta.ticketId,
          turnId: extra?.turnId ?? meta.turnId,
          memberId: extra?.memberId ?? meta.memberId,
          tokens: extra?.tokens ?? meta.tokens,
          message: extra?.message ?? meta.message,
          error: err,
          payload: mergePayload(extra?.payload),
        });
      },
    };

    return handle;
  }

  /** 清理超过保留天数的本地诊断与错误 NDJSON 文件 */
  cleanupExpiredLogs(referenceDate: Date = this.now()): number {
    let deleted = 0;
    try {
      if (!fs.existsSync(this.logsDir)) return 0;
      const refMidnight = Date.UTC(
        referenceDate.getUTCFullYear(),
        referenceDate.getUTCMonth(),
        referenceDate.getUTCDate(),
      );
      for (const name of fs.readdirSync(this.logsDir)) {
        const match = LOG_FILE_NAME_RE.exec(name);
        if (!match) continue;
        const fileDateMs = parseUtcDateMidnightMs(match[1]);
        if (fileDateMs === null) continue;
        const ageDays = (refMidnight - fileDateMs) / DAY_MS;
        if (ageDays > this.retentionDays) {
          fs.rmSync(path.join(this.logsDir, name), { force: true });
          deleted += 1;
        }
      }
      this.stats.cleanedFileCount += deleted;
    } catch {
      // 清理失败静默兜底，不影响主进程运行
    }
    return deleted;
  }

  private getFilePrefix(): "error" | "diag" {
    return this.mode === "release" ? "error" : "diag";
  }

  private rotateIfNeeded(
    dateKey: string,
    activePath: string,
    incomingBytes: number,
  ): void {
    if (!fs.existsSync(activePath)) return;
    const stat = fs.statSync(activePath);
    if (stat.size <= 0 || stat.size + incomingBytes <= this.maxFileBytes) {
      return;
    }
    const prefix = this.getFilePrefix();
    const shardPattern = new RegExp(
      `^${prefix}-${dateKey}\\.(\\d+)\\.ndjson$`,
    );
    let maxShard = 0;
    for (const name of fs.readdirSync(this.logsDir)) {
      const m = shardPattern.exec(name);
      if (!m) continue;
      const shardNum = Number.parseInt(m[1], 10);
      if (Number.isInteger(shardNum) && shardNum > maxShard) {
        maxShard = shardNum;
      }
    }
    const nextPath = path.join(
      this.logsDir,
      `${prefix}-${dateKey}.${maxShard + 1}.ndjson`,
    );
    fs.renameSync(activePath, nextPath);
    this.stats.rotatedCount += 1;
  }

  private appendLineSafely(
    dateKey: string,
    nowDate: Date,
    line: string,
  ): boolean {
    try {
      fs.mkdirSync(this.logsDir, { recursive: true });
      if (this.lastCleanupDateKey !== dateKey) {
        this.lastCleanupDateKey = dateKey;
        this.cleanupExpiredLogs(nowDate);
      }
      const activePath = path.join(
        this.logsDir,
        `${this.getFilePrefix()}-${dateKey}.ndjson`,
      );
      const lineBytes = Buffer.byteLength(line, "utf8");
      this.rotateIfNeeded(dateKey, activePath, lineBytes);
      fs.appendFileSync(activePath, line, "utf8");
      return true;
    } catch {
      this.stats.writeErrorCount += 1;
      return false;
    }
  }
}

let defaultLoggerInstance: LocalDiagnosticLogger | null = null;

/** 创建独立的本地诊断日志实例 */
export function createLocalDiagnosticLogger(
  options: LocalDiagnosticLoggerOptions = {},
): LocalDiagnosticLogger {
  return new LocalDiagnosticLogger(options);
}

/** 获取进程级默认本地诊断日志单例（首次传入 options 生效） */
export function getDefaultLocalDiagnosticLogger(
  options?: LocalDiagnosticLoggerOptions,
): LocalDiagnosticLogger {
  if (!defaultLoggerInstance) {
    defaultLoggerInstance = new LocalDiagnosticLogger(options);
  }
  return defaultLoggerInstance;
}

/** 配置并替换进程级默认本地诊断日志单例 */
export function configureDefaultLocalDiagnosticLogger(
  options: LocalDiagnosticLoggerOptions = {},
): LocalDiagnosticLogger {
  defaultLoggerInstance = new LocalDiagnosticLogger(options);
  return defaultLoggerInstance;
}

/** 直接设置或清空进程级默认本地诊断日志单例 */
export function setDefaultLocalDiagnosticLogger(
  logger: LocalDiagnosticLogger | null,
): void {
  defaultLoggerInstance = logger;
}

/** 重置进程级默认单例（主要用于隔离测试） */
export function resetDefaultLocalDiagnosticLogger(): void {
  defaultLoggerInstance = null;
}
