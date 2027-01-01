import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  DesktopUpdateHandoffPhase,
  DesktopUpdateHandoffState,
} from "./contracts.js";
import {
  compareSemverStrings,
  findNodeBinaryForRoot,
  normalizeWindowsVerbatimPath,
} from "./paths.js";
import type { WindowsHiddenProcessSpawner } from "./unity-surface.js";
import {
  appendWorkerErrorLog,
  buildWindowsNsisSilentSpawnSpec,
  redactHandoffSensitiveString,
  writeHandoffStateAtomic,
  type HandoffWorkerConfig,
} from "./updater-handoff-worker.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_HANDOFF_HANDSHAKE_TIMEOUT_MS = 5_000;
const HANDOFF_STATE_FILENAME = "updater-handoff-state.json";

const READY_OR_LATER_PHASES: ReadonlySet<DesktopUpdateHandoffPhase> = new Set([
  "helper_ready",
  "waiting_parent",
  "applying",
  "verifying_version",
  "relaunching",
  "succeeded",
]);

export { buildWindowsNsisSilentSpawnSpec, redactHandoffSensitiveString };

export function handoffStateFilePath(userDataDir: string): string {
  return path.join(userDataDir, HANDOFF_STATE_FILENAME);
}

export function readUpdateHandoffState(userDataDir: string): DesktopUpdateHandoffState | null {
  try {
    const filePath = handoffStateFilePath(userDataDir);
    if (!fs.existsSync(filePath)) return null;
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as DesktopUpdateHandoffState;
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.handoffId === "string" &&
      typeof parsed.phase === "string"
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function writeUpdateHandoffState(
  userDataDir: string,
  state: DesktopUpdateHandoffState,
): void {
  writeHandoffStateAtomic(handoffStateFilePath(userDataDir), state);
}

export function dismissUpdateHandoffState(userDataDir: string): { ok: boolean } {
  const existing = readUpdateHandoffState(userDataDir);
  if (!existing) {
    return { ok: true };
  }
  writeUpdateHandoffState(userDataDir, {
    ...existing,
    acknowledged: true,
    updatedAt: new Date().toISOString(),
  });
  return { ok: true };
}

export function appendHandoffErrorLog(params: {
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
  return appendWorkerErrorLog(params);
}

function isPidAliveDefault(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    return code === "EPERM";
  }
}

function createHandoffId(): string {
  return `${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
}

function removeMatchingFilesSafe(dir: string, predicate: (name: string) => boolean): void {
  if (!dir || !fs.existsSync(dir)) return;
  try {
    for (const name of fs.readdirSync(dir)) {
      if (!predicate(name)) continue;
      try {
        fs.rmSync(path.join(dir, name), { recursive: true, force: true });
      } catch {
        // ignore locked files
      }
    }
  } catch {
    // ignore unreadable directory
  }
}

export function reconcileUpdateHandoffStateOnStartup(params: {
  userDataDir: string;
  dataDir: string;
  stagingDir: string;
  currentVersion: string;
  isPidAliveFn?: (pid: number) => boolean;
}): {
  state: DesktopUpdateHandoffState | null;
  preservePaths: string[];
} {
  const existing = readUpdateHandoffState(params.userDataDir);
  if (!existing) {
    return { state: null, preservePaths: [] };
  }

  const isAlive = params.isPidAliveFn ?? isPidAliveDefault;

  // Upgraded successfully: mark acknowledged and clean remaining staged packages & helper copies.
  if (
    existing.targetVersion &&
    compareSemverStrings(params.currentVersion, existing.targetVersion) >= 0
  ) {
    const nextHistory = Array.isArray(existing.phaseHistory) ? [...existing.phaseHistory] : [];
    if (nextHistory[nextHistory.length - 1] !== "succeeded") {
      nextHistory.push("succeeded");
    }
    const updated: DesktopUpdateHandoffState = {
      ...existing,
      phase: "succeeded",
      phaseHistory: nextHistory,
      errorCode: null,
      errorMessage: null,
      updatedAt: new Date().toISOString(),
      acknowledged: true,
    };
    writeUpdateHandoffState(params.userDataDir, updated);
    if (existing.stagedArtifactPath) {
      try {
        fs.rmSync(existing.stagedArtifactPath, { force: true });
      } catch {
        // ignore
      }
    }
    removeMatchingFilesSafe(
      params.stagingDir,
      (name) =>
        name.startsWith("gs-handoff-node-") ||
        name.startsWith("gs-updater-handoff-") ||
        name.startsWith("gs-handoff-config-") ||
        name.startsWith("gs-relaunch-state-"),
    );
    return { state: updated, preservePaths: [] };
  }

  // Already failed: preserve staged artifact while unacknowledged so user can retry after re-verification.
  if (existing.phase === "failed") {
    const preservePaths =
      !existing.acknowledged && existing.stagedArtifactPath
        ? [path.resolve(existing.stagedArtifactPath)]
        : [];
    return { state: existing, preservePaths };
  }

  // Non-terminal phase with a dead helper PID means handoff was interrupted before completing.
  const nonTerminal = existing.phase !== "succeeded";
  const helperAlive =
    typeof existing.helperPid === "number" && existing.helperPid > 0
      ? isAlive(existing.helperPid)
      : false;

  if (nonTerminal && !helperAlive) {
    const errorCode = "HANDOFF_INTERRUPTED";
    const errorMessage = `上次升级至 v${existing.targetVersion} 的交接进程在 ${existing.phase} 阶段中断`;
    const { errorLogPath } = appendHandoffErrorLog({
      dataDir: params.dataDir,
      handoffId: existing.handoffId,
      platform: existing.platform,
      phase: existing.phase,
      fromVersion: existing.fromVersion,
      targetVersion: existing.targetVersion,
      errorCode,
      errorMessage,
    });
    const nextHistory = Array.isArray(existing.phaseHistory) ? [...existing.phaseHistory] : [];
    if (nextHistory[nextHistory.length - 1] !== "failed") {
      nextHistory.push("failed");
    }
    const updated: DesktopUpdateHandoffState = {
      ...existing,
      phase: "failed",
      phaseHistory: nextHistory,
      errorCode,
      errorMessage,
      errorLogPath,
      updatedAt: new Date().toISOString(),
      acknowledged: false,
    };
    writeUpdateHandoffState(params.userDataDir, updated);
    const preservePaths = existing.stagedArtifactPath
      ? [path.resolve(existing.stagedArtifactPath)]
      : [];
    return { state: updated, preservePaths };
  }

  // Active helper still alive or succeeded pending version check: protect its staged artifact.
  const preservePaths = existing.stagedArtifactPath
    ? [path.resolve(existing.stagedArtifactPath)]
    : [];
  return { state: existing, preservePaths };
}

export function resolveBundledHandoffNodeBinary(params: {
  platform?: NodeJS.Platform;
  resourceDir?: string | null;
  targetAppPath?: string | null;
  studioRoot?: string | null;
  env?: NodeJS.ProcessEnv;
}): string {
  const platform = params.platform ?? process.platform;
  const binName = platform === "win32" ? "node.exe" : "node";
  const env = params.env ?? process.env;
  const candidates: string[] = [];

  if (params.resourceDir) {
    candidates.push(path.join(params.resourceDir, "server-runtime", "bin", binName));
  }
  if (params.targetAppPath) {
    if (platform === "darwin" && params.targetAppPath.endsWith(".app")) {
      candidates.push(
        path.join(params.targetAppPath, "Contents", "Resources", "server-runtime", "bin", binName),
      );
    } else {
      candidates.push(
        path.join(params.targetAppPath, "resources", "server-runtime", "bin", binName),
      );
    }
  }
  if (params.studioRoot) {
    candidates.push(path.join(params.studioRoot, "bin", binName));
    try {
      const found = findNodeBinaryForRoot(params.studioRoot, env);
      if (found) candidates.push(found);
    } catch {
      // ignore
    }
  }
  if (env.GAMESTUDIO_NODE_BIN?.trim()) {
    candidates.push(env.GAMESTUDIO_NODE_BIN.trim());
  }

  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // continue
    }
  }
  return process.execPath;
}

export function resolveHandoffWorkerSourcePath(): string {
  const candidates = [
    path.join(__dirname, "updater-handoff-worker.mjs"),
    path.join(__dirname, "updater-handoff-worker.js"),
    path.resolve(__dirname, "..", "dist", "updater-handoff-worker.mjs"),
    path.resolve(__dirname, "..", "dist", "updater-handoff-worker.js"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(
    `未找到交接工作脚本 (updater-handoff-worker.js)，已查找: ${candidates.join(", ")}`,
  );
}

export async function waitForHandoffHelperReady(params: {
  statePath: string;
  handoffId: string;
  expectedPid?: number | null;
  timeoutMs?: number;
  pollIntervalMs?: number;
  earlyExitGraceMs?: number;
  isPidAliveFn?: (pid: number) => boolean;
}): Promise<DesktopUpdateHandoffState> {
  const timeoutMs = params.timeoutMs ?? DEFAULT_HANDOFF_HANDSHAKE_TIMEOUT_MS;
  const pollIntervalMs = params.pollIntervalMs ?? 50;
  const earlyExitGraceMs = params.earlyExitGraceMs ?? 150;
  const isAlive = params.isPidAliveFn ?? isPidAliveDefault;
  const startedAt = Date.now();
  const deadline = startedAt + timeoutMs;

  while (Date.now() < deadline) {
    try {
      if (fs.existsSync(params.statePath)) {
        const parsed = JSON.parse(
          fs.readFileSync(params.statePath, "utf8"),
        ) as DesktopUpdateHandoffState;
        if (parsed && parsed.handoffId === params.handoffId) {
          if (parsed.phase === "failed") {
            throw new Error(
              `${parsed.errorCode ?? "HANDOFF_HELPER_FAILED"}: ${parsed.errorMessage ?? "交接助手报告失败"}`,
            );
          }
          if (
            READY_OR_LATER_PHASES.has(parsed.phase) &&
            typeof parsed.helperPid === "number" &&
            parsed.helperPid > 0
          ) {
            return parsed;
          }
        }
      }
    } catch (err) {
      if (err instanceof Error && /HANDOFF_HELPER_FAILED|^[A-Z0-9_]+:/.test(err.message)) {
        throw err;
      }
      // ignore transient JSON partial read during atomic rename
    }

    if (
      typeof params.expectedPid === "number" &&
      params.expectedPid > 0 &&
      Date.now() - startedAt >= earlyExitGraceMs &&
      !isAlive(params.expectedPid)
    ) {
      throw new Error(
        `HANDOFF_HELPER_EXITED_EARLY: 交接助手进程 PID ${params.expectedPid} 在就绪握手前提前退出`,
      );
    }

    await new Promise((r) => setTimeout(r, pollIntervalMs));
  }

  throw new Error(
    `HANDOFF_HANDSHAKE_TIMEOUT: 等待交接助手就绪握手超时 (${timeoutMs}ms)`,
  );
}

function buildWorkerLaunchEnv(
  sourceEnv: NodeJS.ProcessEnv,
  nodeExecutablePath: string,
): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = { ...sourceEnv };
  delete clean.NODE_OPTIONS;
  delete clean.GAMESTUDIO_WEB_DEV_URL;
  delete clean.ELECTRON_ENABLE_LOGGING;
  delete clean.NODE_INSPECT_RESUME_ON_START;
  // When running under dev/unit-test fallback where nodeExecutablePath is Electron itself,
  // set ELECTRON_RUN_AS_NODE=1 so it executes the .mjs worker instead of booting a GUI window.
  const base = path.basename(nodeExecutablePath).toLowerCase();
  if (base.includes("electron") || base.includes("gamestudio")) {
    clean.ELECTRON_RUN_AS_NODE = "1";
  } else {
    delete clean.ELECTRON_RUN_AS_NODE;
  }
  return clean;
}

function copyFileWithRetry(src: string, dest: string): void {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      fs.copyFileSync(src, dest);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (attempt < 4 && (code === "EBUSY" || code === "EACCES" || code === "EPERM")) {
        const until = Date.now() + 80 * (attempt + 1);
        while (Date.now() < until) {
          // sync short retry
        }
        continue;
      }
      throw err;
    }
  }
}

function spawnHiddenWorkerNode(params: {
  nodePath: string;
  workerPath: string;
  configPath: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  nativeSpawner?: WindowsHiddenProcessSpawner | null;
  preferNativeSpawner: boolean;
}): Promise<{ pid: number | null }> {
  if (params.preferNativeSpawner && params.nativeSpawner) {
    const res = params.nativeSpawner({
      exePath: params.nodePath,
      args: [params.workerPath, params.configPath],
      cwd: params.cwd,
      env: params.env,
    });
    if (!res.ok) {
      throw new Error(`HANDOFF_SPAWN_FAILED: ${res.err || "native spawnHiddenDetachedProcess failed"}`);
    }
    return Promise.resolve({ pid: res.pid ?? null });
  }

  return new Promise((resolve, reject) => {
    const child = spawn(params.nodePath, [params.workerPath, params.configPath], {
      cwd: params.cwd,
      env: params.env,
      detached: true,
      windowsHide: true,
      stdio: "ignore",
    });
    child.once("error", (err) => {
      reject(new Error(`HANDOFF_SPAWN_FAILED: ${err.message}`));
    });
    child.once("spawn", () => {
      const pid = child.pid ?? null;
      child.unref();
      resolve({ pid });
    });
  });
}

function failParentBeforeQuit(params: {
  userDataDir: string;
  dataDir: string;
  handoffId: string;
  platform: string;
  fromVersion: string;
  targetVersion: string;
  stagedArtifactPath: string | null;
  stagedSignature?: string | null;
  stagedEndpoint?: string | null;
  err: unknown;
  cleanupPaths: string[];
}): Error {
  const rawMsg = params.err instanceof Error ? params.err.message : String(params.err);
  const codeMatch = /^([A-Z0-9_]+):\s*(.*)$/s.exec(rawMsg);
  const errorCode = codeMatch ? codeMatch[1]! : "HANDOFF_SPAWN_FAILED";
  const errorMessage = redactHandoffSensitiveString(codeMatch ? codeMatch[2]! : rawMsg);
  const { errorLogPath } = appendHandoffErrorLog({
    dataDir: params.dataDir,
    handoffId: params.handoffId,
    platform: params.platform,
    phase: "spawning_helper",
    fromVersion: params.fromVersion,
    targetVersion: params.targetVersion,
    errorCode,
    errorMessage,
  });
  const prev = readUpdateHandoffState(params.userDataDir);
  const history =
    prev && prev.handoffId === params.handoffId && Array.isArray(prev.phaseHistory)
      ? [...prev.phaseHistory]
      : ["spawning_helper" as DesktopUpdateHandoffPhase];
  if (history[history.length - 1] !== "failed") {
    history.push("failed");
  }
  writeUpdateHandoffState(params.userDataDir, {
    handoffId: params.handoffId,
    platform: params.platform,
    fromVersion: params.fromVersion,
    targetVersion: params.targetVersion,
    phase: "failed",
    phaseHistory: history,
    helperPid: prev?.helperPid ?? null,
    stagedArtifactPath: params.stagedArtifactPath,
    stagedSignature: params.stagedSignature,
    stagedEndpoint: params.stagedEndpoint,
    errorCode,
    errorMessage,
    errorLogPath,
    updatedAt: new Date().toISOString(),
    acknowledged: false,
  });
  for (const p of params.cleanupPaths) {
    try {
      fs.rmSync(p, { force: true });
    } catch {
      // ignore
    }
  }
  return new Error(`${errorCode}: ${errorMessage}`);
}

export async function stageAndLaunchWindowsUpdateHandoff(params: {
  userDataDir: string;
  dataDir: string;
  stagingDir: string;
  installDir: string;
  appExecutablePath: string;
  installerPath: string;
  fromVersion: string;
  targetVersion: string;
  parentPid: number;
  resourceDir?: string | null;
  studioRoot?: string | null;
  stagedSignature?: string | null;
  stagedEndpoint?: string | null;
  nativeSpawner?: WindowsHiddenProcessSpawner | null;
  handshakeTimeoutMs?: number;
  forceSpawnFail?: boolean;
  env?: NodeJS.ProcessEnv;
}): Promise<DesktopUpdateHandoffState> {
  const handoffId = createHandoffId();
  const statePath = handoffStateFilePath(params.userDataDir);
  const cleanInstallDir = normalizeWindowsVerbatimPath(params.installDir);
  const cleanInstallerPath = normalizeWindowsVerbatimPath(params.installerPath);
  const cleanExePath = normalizeWindowsVerbatimPath(params.appExecutablePath);
  const cleanupPaths: string[] = [];

  fs.mkdirSync(params.stagingDir, { recursive: true });
  writeUpdateHandoffState(params.userDataDir, {
    handoffId,
    platform: "win32",
    fromVersion: params.fromVersion,
    targetVersion: params.targetVersion,
    phase: "spawning_helper",
    phaseHistory: ["spawning_helper"],
    helperPid: null,
    stagedArtifactPath: cleanInstallerPath,
    stagedSignature: params.stagedSignature ?? null,
    stagedEndpoint: params.stagedEndpoint ?? null,
    errorCode: null,
    errorMessage: null,
    errorLogPath: null,
    updatedAt: new Date().toISOString(),
    acknowledged: false,
  });

  try {
    if (params.forceSpawnFail) {
      throw new Error("HANDOFF_SPAWN_FAILED: 注入测试故障，交接助手未启动");
    }
    const sourceNode = resolveBundledHandoffNodeBinary({
      platform: "win32",
      resourceDir: params.resourceDir ?? null,
      targetAppPath: cleanInstallDir,
      studioRoot: params.studioRoot ?? null,
      env: params.env ?? process.env,
    });
    const stagedNode = path.join(params.stagingDir, `gs-handoff-node-${handoffId}.exe`);
    const workerSrc = resolveHandoffWorkerSourcePath();
    const stagedWorker = path.join(params.stagingDir, `gs-updater-handoff-${handoffId}.mjs`);
    const configPath = path.join(params.stagingDir, `gs-handoff-config-${handoffId}.json`);
    cleanupPaths.push(configPath, stagedWorker);

    copyFileWithRetry(sourceNode, stagedNode);
    cleanupPaths.push(stagedNode);
    copyFileWithRetry(workerSrc, stagedWorker);

    const workerConfig: HandoffWorkerConfig = {
      mode: "windows_nsis_upgrade",
      handoffId,
      platform: "win32",
      statePath,
      dataDir: params.dataDir,
      stagingDir: params.stagingDir,
      parentPid: params.parentPid,
      fromVersion: params.fromVersion,
      targetVersion: params.targetVersion,
      installDir: cleanInstallDir,
      installerPath: cleanInstallerPath,
      appExecutablePath: cleanExePath,
      fallbackExecutablePath: cleanExePath,
      configPath,
      workerScriptPath: stagedWorker,
      useDirectWin32NsisArgs: true,
    };
    fs.writeFileSync(configPath, JSON.stringify(workerConfig, null, 2), "utf8");

    const { pid } = await spawnHiddenWorkerNode({
      nodePath: stagedNode,
      workerPath: stagedWorker,
      configPath,
      cwd: params.stagingDir,
      env: buildWorkerLaunchEnv(params.env ?? process.env, sourceNode),
      nativeSpawner: params.nativeSpawner ?? null,
      preferNativeSpawner: true,
    });

    const ready = await waitForHandoffHelperReady({
      statePath,
      handoffId,
      expectedPid: pid,
      timeoutMs: params.handshakeTimeoutMs ?? DEFAULT_HANDOFF_HANDSHAKE_TIMEOUT_MS,
    });
    return ready;
  } catch (err) {
    throw failParentBeforeQuit({
      userDataDir: params.userDataDir,
      dataDir: params.dataDir,
      handoffId,
      platform: "win32",
      fromVersion: params.fromVersion,
      targetVersion: params.targetVersion,
      stagedArtifactPath: cleanInstallerPath,
      stagedSignature: params.stagedSignature ?? null,
      stagedEndpoint: params.stagedEndpoint ?? null,
      err,
      cleanupPaths,
    });
  }
}

export async function stageAndLaunchMacosUpdateHandoff(params: {
  userDataDir: string;
  dataDir: string;
  stagingDir: string;
  targetAppPath: string;
  fromVersion: string;
  targetVersion: string;
  parentPid: number;
  resourceDir?: string | null;
  studioRoot?: string | null;
  handshakeTimeoutMs?: number;
  forceSpawnFail?: boolean;
  env?: NodeJS.ProcessEnv;
}): Promise<DesktopUpdateHandoffState> {
  const handoffId = createHandoffId();
  const statePath = handoffStateFilePath(params.userDataDir);
  const cleanupPaths: string[] = [];

  fs.mkdirSync(params.stagingDir, { recursive: true });
  writeUpdateHandoffState(params.userDataDir, {
    handoffId,
    platform: "darwin",
    fromVersion: params.fromVersion,
    targetVersion: params.targetVersion,
    phase: "spawning_helper",
    phaseHistory: ["spawning_helper"],
    helperPid: null,
    stagedArtifactPath: null,
    errorCode: null,
    errorMessage: null,
    errorLogPath: null,
    updatedAt: new Date().toISOString(),
    acknowledged: false,
  });

  try {
    if (params.forceSpawnFail) {
      throw new Error("HANDOFF_SPAWN_FAILED: 注入测试故障，macOS 交接助手未启动");
    }
    const sourceNode = resolveBundledHandoffNodeBinary({
      platform: "darwin",
      resourceDir: params.resourceDir ?? null,
      targetAppPath: params.targetAppPath,
      studioRoot: params.studioRoot ?? null,
      env: params.env ?? process.env,
    });
    const workerSrc = resolveHandoffWorkerSourcePath();
    const stagedWorker = path.join(params.stagingDir, `gs-updater-handoff-${handoffId}.mjs`);
    const configPath = path.join(params.stagingDir, `gs-handoff-config-${handoffId}.json`);
    cleanupPaths.push(configPath, stagedWorker);

    copyFileWithRetry(workerSrc, stagedWorker);
    const workerConfig: HandoffWorkerConfig = {
      mode: "macos_relaunch",
      handoffId,
      platform: "darwin",
      statePath,
      dataDir: params.dataDir,
      stagingDir: params.stagingDir,
      parentPid: params.parentPid,
      fromVersion: params.fromVersion,
      targetVersion: params.targetVersion,
      targetAppPath: params.targetAppPath,
      configPath,
      workerScriptPath: stagedWorker,
    };
    fs.writeFileSync(configPath, JSON.stringify(workerConfig, null, 2), "utf8");

    const { pid } = await spawnHiddenWorkerNode({
      nodePath: sourceNode,
      workerPath: stagedWorker,
      configPath,
      cwd: params.stagingDir,
      env: buildWorkerLaunchEnv(params.env ?? process.env, sourceNode),
      preferNativeSpawner: false,
    });

    const ready = await waitForHandoffHelperReady({
      statePath,
      handoffId,
      expectedPid: pid,
      timeoutMs: params.handshakeTimeoutMs ?? DEFAULT_HANDOFF_HANDSHAKE_TIMEOUT_MS,
    });
    return ready;
  } catch (err) {
    throw failParentBeforeQuit({
      userDataDir: params.userDataDir,
      dataDir: params.dataDir,
      handoffId,
      platform: "darwin",
      fromVersion: params.fromVersion,
      targetVersion: params.targetVersion,
      stagedArtifactPath: null,
      err,
      cleanupPaths,
    });
  }
}

export async function stageAndLaunchDetachedRelaunchHandoff(params: {
  platform: NodeJS.Platform;
  dataDir: string;
  stagingDir: string;
  parentPid: number;
  targetAppPath?: string | null;
  appExecutablePath?: string | null;
  instanceLockPath?: string | null;
  resourceDir?: string | null;
  studioRoot?: string | null;
  nativeSpawner?: WindowsHiddenProcessSpawner | null;
  handshakeTimeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}): Promise<void> {
  const handoffId = createHandoffId();
  fs.mkdirSync(params.stagingDir, { recursive: true });
  const statePath = path.join(params.stagingDir, `gs-relaunch-state-${handoffId}.json`);
  const workerSrc = resolveHandoffWorkerSourcePath();
  const stagedWorker = path.join(params.stagingDir, `gs-updater-handoff-${handoffId}.mjs`);
  const configPath = path.join(params.stagingDir, `gs-handoff-config-${handoffId}.json`);
  const cleanupPaths = [statePath, configPath, stagedWorker];

  try {
    const sourceNode = resolveBundledHandoffNodeBinary({
      platform: params.platform,
      resourceDir: params.resourceDir ?? null,
      targetAppPath: params.targetAppPath ?? null,
      studioRoot: params.studioRoot ?? null,
      env: params.env ?? process.env,
    });
    let nodeToRun = sourceNode;
    if (params.platform === "win32") {
      const stagedNode = path.join(params.stagingDir, `gs-handoff-node-${handoffId}.exe`);
      copyFileWithRetry(sourceNode, stagedNode);
      nodeToRun = stagedNode;
    }
    copyFileWithRetry(workerSrc, stagedWorker);

    const workerConfig: HandoffWorkerConfig = {
      mode: "relaunch_only",
      handoffId,
      platform: params.platform,
      statePath,
      dataDir: params.dataDir,
      stagingDir: params.stagingDir,
      parentPid: params.parentPid,
      targetAppPath: params.targetAppPath ?? undefined,
      appExecutablePath: params.appExecutablePath ?? undefined,
      installDir: params.appExecutablePath ? path.dirname(params.appExecutablePath) : undefined,
      instanceLockPath: params.instanceLockPath ?? undefined,
      configPath,
      workerScriptPath: stagedWorker,
    };
    fs.writeFileSync(configPath, JSON.stringify(workerConfig, null, 2), "utf8");

    const { pid } = await spawnHiddenWorkerNode({
      nodePath: nodeToRun,
      workerPath: stagedWorker,
      configPath,
      cwd: params.stagingDir,
      env: buildWorkerLaunchEnv(params.env ?? process.env, sourceNode),
      nativeSpawner: params.nativeSpawner ?? null,
      preferNativeSpawner: params.platform === "win32",
    });

    await waitForHandoffHelperReady({
      statePath,
      handoffId,
      expectedPid: pid,
      timeoutMs: params.handshakeTimeoutMs ?? DEFAULT_HANDOFF_HANDSHAKE_TIMEOUT_MS,
    });
  } catch (err) {
    for (const p of cleanupPaths) {
      try {
        fs.rmSync(p, { force: true });
      } catch {
        // ignore
      }
    }
    const safeMsg = redactHandoffSensitiveString(
      err instanceof Error ? err.message : String(err),
    );
    appendHandoffErrorLog({
      dataDir: params.dataDir,
      handoffId,
      platform: params.platform,
      phase: "spawning_helper",
      fromVersion: "",
      targetVersion: "",
      errorCode: "RELAUNCH_HANDSHAKE_FAILED",
      errorMessage: safeMsg,
    });
    throw new Error(`RELAUNCH_HANDSHAKE_FAILED: ${safeMsg}`);
  }
}
