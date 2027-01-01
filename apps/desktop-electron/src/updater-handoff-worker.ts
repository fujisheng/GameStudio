import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Self-contained standalone handoff worker:
// MUST import ONLY Node built-in modules (zero relative imports) so dist/updater-handoff-worker.js
// can be copied verbatim to ${STAGING_DIR}/gs-updater-handoff-${handoffId}.mjs and executed by the
// staged official Node binary without touching $INSTDIR.

export type WorkerHandoffPhase =
  | "spawning_helper"
  | "helper_ready"
  | "waiting_parent"
  | "applying"
  | "verifying_version"
  | "relaunching"
  | "succeeded"
  | "failed";

export interface WorkerHandoffState {
  handoffId: string;
  platform: string;
  fromVersion: string;
  targetVersion: string;
  phase: WorkerHandoffPhase;
  phaseHistory?: WorkerHandoffPhase[];
  helperPid: number | null;
  stagedArtifactPath: string | null;
  stagedSignature?: string | null;
  stagedEndpoint?: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  errorLogPath: string | null;
  updatedAt: string;
  acknowledged: boolean;
}

export interface HandoffWorkerConfig {
  mode: "windows_nsis_upgrade" | "macos_relaunch" | "relaunch_only";
  handoffId: string;
  platform: string;
  statePath: string;
  dataDir: string;
  stagingDir: string;
  parentPid: number;
  fromVersion?: string;
  targetVersion?: string;
  installDir?: string;
  installerPath?: string;
  appExecutablePath?: string;
  fallbackExecutablePath?: string;
  versionVerifyFile?: string;
  targetAppPath?: string;
  openBinary?: string;
  instanceLockPath?: string;
  configPath?: string;
  workerScriptPath?: string;
  waitParentTimeoutMs?: number;
  installerTimeoutMs?: number;
  settleDelayMs?: number;
  retryDelayMs?: number;
  useDirectWin32NsisArgs?: boolean;
  disableFallbackRelaunch?: boolean;
}

export interface WindowsNsisSilentSpawnSpec {
  executable: string;
  argv0: string;
  args: string[];
  cwd: string;
  windowsVerbatimArguments: true;
  windowsHide: true;
}

class CodedHandoffError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "CodedHandoffError";
    this.code = code;
  }
}

const SENSITIVE_KEY_RE =
  /(?:secret|token|cookie|password|passwd|authorization|api[_-]?key|credential|private[_-]?key)/i;

const TEXT_REDACTION_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    "[REDACTED]",
  ],
  [/([a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:)([^/\s@]+)(@)/gi, "$1[REDACTED]$3"],
  [/\bsk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_\-]{12,}\b/g, "[REDACTED]"],
  [/\bAIza[0-9A-Za-z\-_]{20,}\b/g, "[REDACTED]"],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, "[REDACTED]"],
  [/\bxox[baprs]-[A-Za-z0-9\-]{10,}\b/g, "[REDACTED]"],
  [/\bBearer\s+(?!\[REDACTED\])[^\s"',;}\r\n]+/gi, "Bearer [REDACTED]"],
  [/\b(studio_session\s*=\s*)(?!\[REDACTED\])([^\s"',;}\r\n]+)/gi, "$1[REDACTED]"],
  [/\b(sessionToken\s*[:=]\s*["']?)(?!\[REDACTED\])([^\s"',;}\r\n]+)/gi, "$1[REDACTED]"],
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

export function redactHandoffSensitiveString(input: string): string {
  let out = String(input);
  for (const [pattern, replacement] of TEXT_REDACTION_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function redactHandoffSensitiveValue(
  value: unknown,
  depth = 0,
  seen = new WeakSet<object>(),
): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactHandoffSensitiveString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value !== "object") return redactHandoffSensitiveString(String(value));
  if (depth >= 8) return "[TRUNCATED]";
  if (seen.has(value as object)) return "[CIRCULAR]";
  seen.add(value as object);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => redactHandoffSensitiveValue(item, depth + 1, seen));
    }
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_KEY_RE.test(key)
        ? "[REDACTED]"
        : redactHandoffSensitiveValue(val, depth + 1, seen);
    }
    return out;
  } finally {
    seen.delete(value as object);
  }
}

export function formatUtcDateKey(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function appendWorkerErrorLog(params: {
  dataDir: string;
  handoffId: string;
  platform: string;
  phase: string;
  fromVersion: string;
  targetVersion: string;
  errorCode: string;
  errorMessage: string;
  payload?: Record<string, unknown>;
  now?: Date;
}): { errorLogPath: string } {
  const now = params.now ?? new Date();
  const logsDir = path.join(params.dataDir, "logs");
  const errorLogPath = path.join(logsDir, `error-${formatUtcDateKey(now)}.ndjson`);
  const safeMessage = redactHandoffSensitiveString(params.errorMessage);
  const safePayload = redactHandoffSensitiveValue({
    handoffId: params.handoffId,
    platform: params.platform,
    phase: params.phase,
    fromVersion: params.fromVersion,
    targetVersion: params.targetVersion,
    errorCode: params.errorCode,
    ...(params.payload ?? {}),
  }) as Record<string, unknown>;

  const entry = {
    ts: now.toISOString(),
    level: "error" as const,
    domain: "system" as const,
    event: "desktop.updater.handoff_failed",
    traceId: crypto.randomBytes(8).toString("hex"),
    spanId: crypto.randomBytes(4).toString("hex"),
    message: safeMessage,
    error: {
      name: "UpdaterHandoffError",
      code: params.errorCode,
      message: safeMessage,
    },
    payload: safePayload,
  };

  try {
    fs.mkdirSync(logsDir, { recursive: true });
    fs.appendFileSync(errorLogPath, `${JSON.stringify(entry)}\n`, "utf8");
  } catch {
    // Best-effort local error persistence; never crash handoff fallback relaunch
  }
  return { errorLogPath };
}

function stripExtendedPrefix(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed.startsWith("\\\\?\\UNC\\")) {
    return `\\\\${trimmed.slice(8)}`;
  }
  if (trimmed.startsWith("\\\\?\\")) {
    return trimmed.slice(4);
  }
  return trimmed;
}

/**
 * Builds direct CreateProcessW arguments for NSIS silent upgrade:
 * - `/D=<installDir>` MUST be the final argument and MUST NOT be wrapped in double quotes,
 *   even when `<installDir>` contains spaces or Unicode characters.
 */
export function buildWindowsNsisSilentSpawnSpec(params: {
  installerPath: string;
  installDir: string;
  cwd: string;
}): WindowsNsisSilentSpawnSpec {
  const cleanInstaller = stripExtendedPrefix(params.installerPath);
  if (!cleanInstaller || /["\r\n]/.test(cleanInstaller)) {
    throw new CodedHandoffError(
      "INVALID_INSTALLER_PATH",
      "installerPath is empty or contains forbidden quote/newline characters",
    );
  }

  let cleanInstallDir = stripExtendedPrefix(params.installDir);
  if (!cleanInstallDir || /["\r\n]/.test(cleanInstallDir)) {
    throw new CodedHandoffError(
      "INVALID_INSTALL_DIR",
      "installDir is empty or contains forbidden quote/newline characters",
    );
  }
  while (
    cleanInstallDir.length > 0 &&
    (cleanInstallDir.endsWith("\\") || cleanInstallDir.endsWith("/")) &&
    !/^[A-Za-z]:[\\/]$/.test(cleanInstallDir)
  ) {
    cleanInstallDir = cleanInstallDir.slice(0, -1);
  }

  const argv0 = /\s/.test(cleanInstaller) ? `"${cleanInstaller}"` : cleanInstaller;
  return {
    executable: cleanInstaller,
    argv0,
    args: ["/S", "/NORUN", `/D=${cleanInstallDir}`],
    cwd: stripExtendedPrefix(params.cwd),
    windowsVerbatimArguments: true,
    windowsHide: true,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    return code === "EPERM";
  }
}

function buildCleanGuiEnv(sourceEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = { ...sourceEnv };
  delete clean.ELECTRON_RUN_AS_NODE;
  delete clean.NODE_OPTIONS;
  delete clean.GAMESTUDIO_WEB_DEV_URL;
  delete clean.ELECTRON_ENABLE_LOGGING;
  delete clean.NODE_INSPECT_RESUME_ON_START;
  return clean;
}

function readStateSafe(statePath: string): WorkerHandoffState | null {
  try {
    if (!fs.existsSync(statePath)) return null;
    const parsed = JSON.parse(fs.readFileSync(statePath, "utf8")) as WorkerHandoffState;
    if (parsed && typeof parsed === "object" && typeof parsed.handoffId === "string") {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function writeHandoffStateAtomic(statePath: string, state: WorkerHandoffState): void {
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const tmpPath = `${statePath}.${process.pid}.${Date.now()}.tmp`;
  const payload = `${JSON.stringify(state, null, 2)}\n`;
  fs.writeFileSync(tmpPath, payload, "utf8");
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      fs.renameSync(tmpPath, statePath);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (attempt < 4 && (code === "EPERM" || code === "EBUSY" || code === "EACCES")) {
        const until = Date.now() + 30 * (attempt + 1);
        while (Date.now() < until) {
          // short sync backoff for Windows AV/handle release
        }
        continue;
      }
      try {
        fs.copyFileSync(tmpPath, statePath);
        fs.rmSync(tmpPath, { force: true });
        return;
      } catch {
        fs.rmSync(tmpPath, { force: true });
        throw err;
      }
    }
  }
}

function transitionState(
  config: HandoffWorkerConfig,
  phase: WorkerHandoffPhase,
  patch?: Partial<WorkerHandoffState>,
): WorkerHandoffState {
  const prev = readStateSafe(config.statePath);
  const baseHistory =
    prev && prev.handoffId === config.handoffId && Array.isArray(prev.phaseHistory)
      ? [...prev.phaseHistory]
      : [];
  if (baseHistory[baseHistory.length - 1] !== phase) {
    baseHistory.push(phase);
  }
  const next: WorkerHandoffState = {
    handoffId: config.handoffId,
    platform: config.platform,
    fromVersion: prev?.fromVersion ?? config.fromVersion ?? "",
    targetVersion: prev?.targetVersion ?? config.targetVersion ?? "",
    phase,
    phaseHistory: baseHistory,
    helperPid: process.pid,
    stagedArtifactPath:
      patch && "stagedArtifactPath" in patch
        ? (patch.stagedArtifactPath ?? null)
        : (prev?.stagedArtifactPath ?? config.installerPath ?? null),
    stagedSignature:
      patch && "stagedSignature" in patch
        ? patch.stagedSignature
        : prev?.stagedSignature,
    stagedEndpoint:
      patch && "stagedEndpoint" in patch
        ? patch.stagedEndpoint
        : prev?.stagedEndpoint,
    errorCode: patch && "errorCode" in patch ? (patch.errorCode ?? null) : (prev?.errorCode ?? null),
    errorMessage:
      patch && "errorMessage" in patch ? (patch.errorMessage ?? null) : (prev?.errorMessage ?? null),
    errorLogPath:
      patch && "errorLogPath" in patch ? (patch.errorLogPath ?? null) : (prev?.errorLogPath ?? null),
    updatedAt: new Date().toISOString(),
    acknowledged: patch?.acknowledged ?? false,
  };
  writeHandoffStateAtomic(config.statePath, next);
  return next;
}

function isFileUnlockedBestEffort(filePath: string | undefined): boolean {
  if (!filePath || !fs.existsSync(filePath)) return true;
  try {
    const fd = fs.openSync(filePath, "r+");
    fs.closeSync(fd);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "EBUSY" || code === "EPERM" || code === "EACCES") {
      return false;
    }
    return true;
  }
}

async function waitForParentAndInstallDirUnlock(config: HandoffWorkerConfig): Promise<void> {
  const timeoutMs = config.waitParentTimeoutMs ?? 30_000;
  const deadline = Date.now() + timeoutMs;

  if (config.parentPid > 0) {
    while (isPidAlive(config.parentPid)) {
      if (Date.now() >= deadline) {
        throw new CodedHandoffError(
          "PARENT_EXIT_TIMEOUT",
          `Timed out waiting for parent process PID ${config.parentPid} to exit after ${timeoutMs}ms`,
        );
      }
      await sleep(100);
    }
  }

  if (config.platform === "win32" && process.platform === "win32" && config.appExecutablePath) {
    while (!isFileUnlockedBestEffort(config.appExecutablePath)) {
      if (Date.now() >= deadline) {
        break;
      }
      await sleep(150);
    }
  }

  const settleMs = config.settleDelayMs ?? (config.platform === "win32" ? 250 : 150);
  if (settleMs > 0) {
    await sleep(settleMs);
  }
}

function runProcessOnce(params: {
  executable: string;
  argv0?: string;
  args: string[];
  cwd: string;
  windowsVerbatimArguments?: boolean;
  windowsHide: boolean;
  env?: NodeJS.ProcessEnv;
  timeoutMs: number;
}): Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finishResolve = (res: { exitCode: number | null; signal: NodeJS.Signals | null }) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(res);
    };
    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      reject(err);
    };

    const child = spawn(params.executable, params.args, {
      ...(params.argv0 ? { argv0: params.argv0 } : {}),
      cwd: params.cwd,
      env: params.env,
      windowsHide: params.windowsHide,
      ...(params.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
      stdio: "ignore",
    });

    timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
      finishReject(
        new CodedHandoffError(
          "INSTALLER_TIMEOUT",
          `Process ${path.basename(params.executable)} timed out after ${params.timeoutMs}ms`,
        ),
      );
    }, params.timeoutMs);

    child.once("error", (err) => finishReject(err));
    child.once("close", (code, signal) => finishResolve({ exitCode: code, signal }));
  });
}

function launchGuiDetached(params: {
  executable: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
}): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(params.executable, params.args, {
      cwd: params.cwd,
      env: params.env,
      detached: true,
      // Explicitly keep visible normal window state so GUI GameStudio.exe is never hidden
      windowsHide: false,
      stdio: "ignore",
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

function removeFileSafe(filePath: string | undefined | null): void {
  if (!filePath) return;
  try {
    fs.rmSync(filePath, { force: true });
  } catch {
    // ignore cleanup failures
  }
}

async function runWindowsNsisUpgrade(config: HandoffWorkerConfig): Promise<void> {
  const fromVersion = config.fromVersion ?? "";
  const targetVersion = config.targetVersion ?? "";
  const installDir = config.installDir ?? "";
  const installerPath = config.installerPath ?? "";
  const appExecutablePath = config.appExecutablePath ?? path.join(installDir, "GameStudio.exe");
  const fallbackExecutablePath = config.fallbackExecutablePath ?? appExecutablePath;
  const retryDelayMs = config.retryDelayMs ?? 300;
  const installerTimeoutMs = config.installerTimeoutMs ?? 180_000;

  let currentPhase: WorkerHandoffPhase = "helper_ready";
  try {
    transitionState(config, "helper_ready");

    currentPhase = "waiting_parent";
    transitionState(config, "waiting_parent");
    await waitForParentAndInstallDirUnlock(config);

    currentPhase = "applying";
    transitionState(config, "applying");
    if (!installerPath || !fs.existsSync(installerPath)) {
      throw new CodedHandoffError(
        "INSTALLER_MISSING",
        `Staged installer file not found: ${installerPath}`,
      );
    }

    const useWin32Verbatim =
      config.useDirectWin32NsisArgs !== false && process.platform === "win32";
    const spawnSpec = useWin32Verbatim
      ? buildWindowsNsisSilentSpawnSpec({
          installerPath,
          installDir,
          cwd: config.stagingDir,
        })
      : {
          executable: installerPath,
          argv0: undefined,
          args: ["/S", "/NORUN", `/D=${installDir}`],
          cwd: config.stagingDir,
          windowsVerbatimArguments: false,
          windowsHide: true as const,
        };

    let runResult: { exitCode: number | null; signal: NodeJS.Signals | null } | null = null;
    let lastSpawnErr: unknown = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        runResult = await runProcessOnce({
          executable: spawnSpec.executable,
          argv0: spawnSpec.argv0,
          args: spawnSpec.args,
          cwd: spawnSpec.cwd,
          windowsVerbatimArguments: spawnSpec.windowsVerbatimArguments,
          windowsHide: spawnSpec.windowsHide,
          timeoutMs: installerTimeoutMs,
        });
        lastSpawnErr = null;
        break;
      } catch (err) {
        lastSpawnErr = err;
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code !== "EBUSY" && code !== "EACCES") {
          break;
        }
        await sleep(retryDelayMs * (attempt + 1));
      }
    }
    if (lastSpawnErr) {
      const code =
        lastSpawnErr instanceof CodedHandoffError
          ? lastSpawnErr.code
          : ((lastSpawnErr as NodeJS.ErrnoException)?.code || "INSTALLER_SPAWN_FAILED");
      throw new CodedHandoffError(
        code,
        lastSpawnErr instanceof Error ? lastSpawnErr.message : String(lastSpawnErr),
      );
    }
    if (!runResult || runResult.exitCode !== 0) {
      throw new CodedHandoffError(
        "INSTALLER_EXIT_NONZERO",
        `安装器退出码非零 (${String(runResult?.exitCode ?? runResult?.signal ?? "unknown")})`,
      );
    }

    currentPhase = "verifying_version";
    transitionState(config, "verifying_version");
    const verifyFile =
      config.versionVerifyFile ?? path.join(installDir, "resources", "app", "package.json");
    let installedVersion = "";
    try {
      const pkg = JSON.parse(fs.readFileSync(verifyFile, "utf8")) as { version?: unknown };
      installedVersion = typeof pkg.version === "string" ? pkg.version.trim() : "";
    } catch (err) {
      throw new CodedHandoffError(
        "VERSION_VERIFY_READ_FAILED",
        `安装完成但无法读取版本文件 (${verifyFile}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (installedVersion !== targetVersion) {
      throw new CodedHandoffError(
        "VERSION_VERIFY_MISMATCH",
        `安装完成但版本不匹配: 预期 v${targetVersion}，实际 v${installedVersion || "unknown"}`,
      );
    }

    currentPhase = "relaunching";
    transitionState(config, "relaunching");
    await launchGuiDetached({
      executable: appExecutablePath,
      args: ["--replace-existing"],
      cwd: installDir,
      env: buildCleanGuiEnv(process.env),
    });

    transitionState(config, "succeeded", {
      errorCode: null,
      errorMessage: null,
      acknowledged: false,
    });
    removeFileSafe(installerPath);
    removeFileSafe(config.configPath);
    removeFileSafe(config.workerScriptPath);
  } catch (err) {
    const errorCode =
      err instanceof CodedHandoffError ? err.code : "HANDOFF_FAILED";
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = redactHandoffSensitiveString(rawMsg);
    const { errorLogPath } = appendWorkerErrorLog({
      dataDir: config.dataDir,
      handoffId: config.handoffId,
      platform: config.platform,
      phase: currentPhase,
      fromVersion,
      targetVersion,
      errorCode,
      errorMessage: safeMsg,
    });
    transitionState(config, "failed", {
      errorCode,
      errorMessage: safeMsg,
      errorLogPath,
      acknowledged: false,
    });

    if (!config.disableFallbackRelaunch && fallbackExecutablePath && fs.existsSync(fallbackExecutablePath)) {
      try {
        await launchGuiDetached({
          executable: fallbackExecutablePath,
          args: ["--replace-existing"],
          cwd: installDir || path.dirname(fallbackExecutablePath),
          env: buildCleanGuiEnv(process.env),
        });
      } catch {
        // Already logged primary handoff failure
      }
    }
  }
}

async function runMacosOpenWithRetry(params: {
  openBinary: string;
  targetAppPath: string;
  cwd: string;
  retryDelayMs: number;
  maxAttempts?: number;
}): Promise<void> {
  const maxAttempts = params.maxAttempts ?? 3;
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const res = await runProcessOnce({
        executable: params.openBinary,
        args: ["-n", params.targetAppPath, "--args", "--replace-existing"],
        cwd: params.cwd,
        env: buildCleanGuiEnv(process.env),
        windowsHide: true,
        timeoutMs: 15_000,
      });
      if (res.exitCode === 0) return;
      lastErr = new CodedHandoffError(
        "MACOS_OPEN_FAILED",
        `open -n exited with code ${String(res.exitCode ?? res.signal ?? "unknown")}`,
      );
    } catch (err) {
      lastErr = err;
    }
    if (attempt < maxAttempts - 1) {
      await sleep(params.retryDelayMs * (attempt + 1));
    }
  }
  throw lastErr instanceof Error ? lastErr : new CodedHandoffError("MACOS_OPEN_FAILED", String(lastErr));
}

async function runMacosRelaunch(config: HandoffWorkerConfig): Promise<void> {
  const fromVersion = config.fromVersion ?? "";
  const targetVersion = config.targetVersion ?? "";
  const openBinary = config.openBinary ?? "/usr/bin/open";
  const targetAppPath = config.targetAppPath ?? "";
  const retryDelayMs = config.retryDelayMs ?? 500;

  let currentPhase: WorkerHandoffPhase = "helper_ready";
  try {
    transitionState(config, "helper_ready");

    currentPhase = "waiting_parent";
    transitionState(config, "waiting_parent");
    await waitForParentAndInstallDirUnlock(config);

    currentPhase = "relaunching";
    transitionState(config, "relaunching");
    await runMacosOpenWithRetry({
      openBinary,
      targetAppPath,
      cwd: config.stagingDir,
      retryDelayMs,
      maxAttempts: 3,
    });

    transitionState(config, "succeeded", {
      errorCode: null,
      errorMessage: null,
      acknowledged: false,
    });
    removeFileSafe(config.configPath);
    removeFileSafe(config.workerScriptPath);
  } catch (err) {
    const errorCode =
      err instanceof CodedHandoffError ? err.code : "MACOS_RELAUNCH_FAILED";
    const safeMsg = redactHandoffSensitiveString(
      err instanceof Error ? err.message : String(err),
    );
    const { errorLogPath } = appendWorkerErrorLog({
      dataDir: config.dataDir,
      handoffId: config.handoffId,
      platform: config.platform,
      phase: currentPhase,
      fromVersion,
      targetVersion,
      errorCode,
      errorMessage: safeMsg,
    });
    transitionState(config, "failed", {
      errorCode,
      errorMessage: safeMsg,
      errorLogPath,
      acknowledged: false,
    });
  }
}

function isAnotherInstanceAlive(lockPath: string | undefined, parentPid: number): boolean {
  if (!lockPath || !fs.existsSync(lockPath)) return false;
  try {
    const parsed = JSON.parse(fs.readFileSync(lockPath, "utf8")) as { pid?: unknown };
    const lockPid = Number(parsed?.pid ?? 0);
    if (Number.isInteger(lockPid) && lockPid > 0 && lockPid !== parentPid) {
      return isPidAlive(lockPid);
    }
  } catch {
    // ignore malformed lock file
  }
  return false;
}

async function runRelaunchOnly(config: HandoffWorkerConfig): Promise<void> {
  const retryDelayMs = config.retryDelayMs ?? 300;
  try {
    transitionState(config, "helper_ready");
    transitionState(config, "waiting_parent");
    await waitForParentAndInstallDirUnlock({
      ...config,
      waitParentTimeoutMs: config.waitParentTimeoutMs ?? 15_000,
      settleDelayMs: config.settleDelayMs ?? (config.platform === "win32" ? 600 : 250),
    });

    if (isAnotherInstanceAlive(config.instanceLockPath, config.parentPid)) {
      transitionState(config, "succeeded", { acknowledged: true });
      return;
    }

    transitionState(config, "relaunching");
    if (config.platform === "darwin" && config.targetAppPath) {
      await runMacosOpenWithRetry({
        openBinary: config.openBinary ?? "/usr/bin/open",
        targetAppPath: config.targetAppPath,
        cwd: config.stagingDir,
        retryDelayMs,
        maxAttempts: 3,
      });
    } else if (config.appExecutablePath) {
      await launchGuiDetached({
        executable: config.appExecutablePath,
        args: ["--replace-existing"],
        cwd: config.installDir || path.dirname(config.appExecutablePath),
        env: buildCleanGuiEnv(process.env),
      });
    }
    transitionState(config, "succeeded", { acknowledged: true });
  } catch (err) {
    const safeMsg = redactHandoffSensitiveString(
      err instanceof Error ? err.message : String(err),
    );
    appendWorkerErrorLog({
      dataDir: config.dataDir,
      handoffId: config.handoffId,
      platform: config.platform,
      phase: "relaunching",
      fromVersion: config.fromVersion ?? "",
      targetVersion: config.targetVersion ?? "",
      errorCode: "RELAUNCH_FAILED",
      errorMessage: safeMsg,
    });
    transitionState(config, "failed", {
      errorCode: "RELAUNCH_FAILED",
      errorMessage: safeMsg,
      acknowledged: false,
    });
  } finally {
    removeFileSafe(config.statePath);
    removeFileSafe(config.configPath);
    removeFileSafe(config.workerScriptPath);
  }
}

export async function runHandoffWorkerFromConfig(configPath: string): Promise<void> {
  const raw = fs.readFileSync(configPath, "utf8");
  const config = JSON.parse(raw) as HandoffWorkerConfig;
  if (config.mode === "windows_nsis_upgrade") {
    await runWindowsNsisUpgrade(config);
  } else if (config.mode === "macos_relaunch") {
    await runMacosRelaunch(config);
  } else if (config.mode === "relaunch_only") {
    await runRelaunchOnly(config);
  } else {
    throw new CodedHandoffError(
      "UNKNOWN_HANDOFF_MODE",
      `Unsupported handoff mode: ${String((config as { mode?: unknown }).mode)}`,
    );
  }
}

const isDirectMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]!) === fileURLToPath(import.meta.url);

if (isDirectMain) {
  const configArg = process.argv[2];
  if (!configArg) {
    process.exit(2);
  }
  runHandoffWorkerFromConfig(configArg).catch(() => {
    process.exit(1);
  });
}
