import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {
  DEFAULT_PORT,
  LAUNCH_AGENT_LABEL,
  LEGACY_LOCAL_DATA_DIR,
  type DesktopDiagnosticsInfo,
  type DesktopRuntimeInfo,
} from "./contracts.js";
import {
  buildEnrichedPathWith,
  compareSemverTuples,
  daemonLogPath,
  desktopLaunchLogPath,
  detectIgnoredPackagedEnvOverrides,
  findNodeBinaryForRoot,
  getEnvCaseInsensitive,
  isInstallDirWritable,
  isLegacyExternalDataOptIn,
  isMacOsRemovableVolumePath,
  isPathInsideDir,
  mergeEnvCaseInsensitive,
  normalizeWindowsVerbatimPath,
  parseIso8601UtcMs,
  parseNodeSemver,
  pendingServerUpgradeMarkerPath,
  pidFilePath,
  prepareServerLaunchPaths,
  readBundledRuntimeFingerprint,
  resolveCurrentAppBundlePath,
  resolveDataDir,
  resolveHomeDir,
  resolveServerPort,
  resolveStudioRoot,
  resolveTmpDirWith,
  serverLockFilePath,
  type BundledRuntimeFingerprint,
  type PreparedServerLaunchPaths,
  type ResolvedServerRoot,
} from "./paths.js";
import { isPidAlive } from "./single-instance.js";
import {
  tryLoadWindowsProcessInspector,
  tryLoadWindowsProcessSpawner,
  type WindowsHiddenProcessSpawner,
  type WindowsProcessInspector,
} from "./unity-surface.js";
import type { DesktopStaleServerInfo } from "./contracts.js";

export type LocalServerProbe = "down" | "healthy" | "port_occupied_by_other";

export interface LocalServerProbeInfo {
  probe: LocalServerProbe;
  serverVersion: string | null;
  webBuildId: string | null;
  webBuiltAtMs: number | null;
  serverCodeStale: boolean;
  serverDistStale: boolean | null;
  serverSourceAhead: boolean;
  pendingMigrationsCount: number;
  buildMismatch: boolean;
  corsAllowsElectron?: boolean | null;
  serverPid?: number | null;
  isGameStudioHealthz?: boolean;
  error?: string | null;
}

export interface ProcessInspectionInfo {
  pid: number;
  imageName: string | null;
  executablePath: string | null;
  commandLine: string | null;
  accessDenied?: boolean;
}

export interface GameStudioProcessMatchResult {
  matched: boolean;
  reason: string | null;
  isNodeProcess: boolean;
}

export interface StopProcessOutcome {
  ok: boolean;
  exited: boolean;
  accessDenied: boolean;
  usedElevation?: boolean;
  error: string | null;
}

export interface ServerProcessOps {
  platform?: NodeJS.Platform;
  findListeningPids?: (port: number) => number[];
  inspectProcess?: (pid: number) => ProcessInspectionInfo;
  killProcess?: (
    pid: number,
    opts: { force?: boolean; allowElevationPrompt?: boolean },
  ) => Promise<StopProcessOutcome> | StopProcessOutcome;
  isPidAlive?: (pid: number) => boolean;
  requestShutdown?: (port: number) => Promise<boolean>;
}

export interface LocalServerSpawnOptions {
  detached: boolean;
  windowsHide: boolean;
  preferNativeHiddenSpawn: boolean;
  env: NodeJS.ProcessEnv;
}

export function resolveLocalServerSpawnOptions(opts: {
  env: NodeJS.ProcessEnv;
  launch: PreparedServerLaunchPaths;
  port: number;
  isWindows?: boolean;
  tmpDir?: string | null;
  stripBundledEnvOverrides?: boolean;
}): LocalServerSpawnOptions {
  const isWindows = opts.isWindows ?? process.platform === "win32";
  const enrichedPath = buildEnrichedPathWith({
    nodeBin: opts.launch.nodeBin,
    isWindows,
    homeDir: resolveHomeDir(opts.env, isWindows),
    appData: getEnvCaseInsensitive(opts.env, "APPDATA") ?? null,
    localAppData: getEnvCaseInsensitive(opts.env, "LOCALAPPDATA") ?? null,
    existingPath: getEnvCaseInsensitive(opts.env, "PATH") ?? null,
  });

  const overrides: Record<string, string | undefined> = {
    STUDIO_DATA_DIR: opts.launch.dataDir,
    STUDIO_HOST: "0.0.0.0",
    STUDIO_PORT: String(opts.port),
    PATH: enrichedPath,
    ELECTRON_RUN_AS_NODE: undefined,
    NODE_OPTIONS: undefined,
    ...(opts.stripBundledEnvOverrides
      ? {
          GAMESTUDIO_ROOT: undefined,
          GAMESTUDIO_NODE_BIN: undefined,
          GAMESTUDIO_RELEASE_BUILD: "1",
          GAMESTUDIO_BUILD_MODE: "release",
          GAMESTUDIO_PACKAGED: "1",
          GAMESTUDIO_SERVER_RUNTIME_MODE: "bundled_desktop",
          GAMESTUDIO_LOG_LEVEL: undefined,
          GAMESTUDIO_LOCAL_DEBUG_LOG: undefined,
        }
      : {}),
  };
  if (fs.existsSync(path.join(opts.launch.webDist, "index.html"))) {
    overrides.STUDIO_WEB_DIST_DIR = opts.launch.webDist;
  }
  const tmpDir =
    opts.tmpDir !== undefined
      ? opts.tmpDir
      : resolveTmpDirWith({
          explicitEnv: getEnvCaseInsensitive(opts.env, "TMPDIR") ?? null,
          dataDir: opts.launch.dataDir,
          legacyDataDirExists:
            opts.launch.dataDir === LEGACY_LOCAL_DATA_DIR ||
            isLegacyExternalDataOptIn(opts.env),
        });
  if (tmpDir) {
    const cleanTmp = normalizeWindowsVerbatimPath(tmpDir);
    if (process.platform === "win32" || !/^[A-Za-z]:[\\/]/.test(cleanTmp)) {
      try {
        fs.mkdirSync(cleanTmp, { recursive: true });
      } catch {}
    }
    overrides.TMPDIR = cleanTmp;
    if (isWindows) {
      overrides.TEMP = cleanTmp;
      overrides.TMP = cleanTmp;
    }
  }

  return {
    // Prefer the native Win32 CreateProcessW(CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP)
    // spawner on Windows (gs_unity_surface.node) so the server both survives Electron exit
    // (outside libuv's kill-on-job-close job object) and keeps a hidden console inherited by
    // descendants (opencode/git/node). Keep detached: true for the Node spawn fallback so the
    // server always survives parent exit even if the native addon is unavailable.
    detached: true,
    windowsHide: true,
    preferNativeHiddenSpawn: isWindows,
    env: mergeEnvCaseInsensitive(opts.env, overrides, isWindows),
  };
}

const PENDING_SERVER_UPGRADE_TTL_SECS = 600;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export function isServerVersionOlderThanApp(
  serverVersion: string | null | undefined,
  appVersion: string,
): boolean {
  const srv = parseNodeSemver(serverVersion);
  const app = parseNodeSemver(appVersion);
  if (!srv || !app) return false;
  return compareSemverTuples(srv, app) < 0;
}

export function isServerVersionNewerThanApp(
  serverVersion: string | null | undefined,
  appVersion: string,
): boolean {
  const srv = parseNodeSemver(serverVersion);
  const app = parseNodeSemver(appVersion);
  if (!srv || !app) return false;
  return compareSemverTuples(srv, app) > 0;
}

export function shouldRestartLocalServerForUpdate(
  probe: LocalServerProbeInfo,
  appVersion: string,
  bundled: BundledRuntimeFingerprint | null | undefined,
  hasPendingUpgradeMarker: boolean,
): boolean {
  if (probe.probe !== "healthy") return false;
  // Strict downgrade guard: never restart/overwrite a newer running server
  if (isServerVersionNewerThanApp(probe.serverVersion, appVersion)) {
    return false;
  }
  if (bundled?.serverVersion && isServerVersionNewerThanApp(probe.serverVersion, bundled.serverVersion)) {
    return false;
  }
  if (probe.corsAllowsElectron === false) return true;
  if (hasPendingUpgradeMarker) return true;

  const effectiveDistStale =
    probe.serverDistStale !== null
      ? probe.serverDistStale
      : probe.serverCodeStale && !probe.serverSourceAhead;
  if (effectiveDistStale || probe.pendingMigrationsCount > 0) {
    return true;
  }
  if (isServerVersionOlderThanApp(probe.serverVersion, appVersion)) {
    return true;
  }
  if (bundled) {
    if (bundled.serverVersion && isServerVersionOlderThanApp(probe.serverVersion, bundled.serverVersion)) {
      return true;
    }
    if (
      probe.webBuildId &&
      bundled.webBuildId &&
      probe.webBuildId !== bundled.webBuildId
    ) {
      if (probe.webBuiltAtMs !== null && bundled.webBuiltAtMs !== null) {
        if (bundled.webBuiltAtMs > probe.webBuiltAtMs) {
          return true;
        }
      } else {
        return true;
      }
    }
  }
  return false;
}

export function shouldPreserveLaunchAgentOnMacUpdate(opts: {
  platform: NodeJS.Platform;
  launchAgentLoaded: boolean;
  distinctDataDir: string | null;
  devKeepLaunchAgent: boolean;
}): boolean {
  return (
    opts.platform === "darwin" &&
    (opts.launchAgentLoaded || Boolean(opts.distinctDataDir) || opts.devKeepLaunchAgent)
  );
}

export function shouldAttemptServerReviveWithUpdate(opts: {
  isListening: boolean;
  consecutiveDown: number;
  userStopped: boolean;
  isUpdating: boolean;
  secsSinceLastAttempt: number | null;
}): boolean {
  if (opts.isListening || opts.userStopped || opts.isUpdating || opts.consecutiveDown < 2) {
    return false;
  }
  if (opts.secsSinceLastAttempt === null) return true;
  return opts.secsSinceLastAttempt >= 15;
}

function unescapePlistXml(raw: string): string {
  return raw
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

export function plistProgramArgumentsExist(
  plistContent: string,
  existsFn: (p: string) => boolean = (p) => {
    try {
      return fs.statSync(p).isFile();
    } catch {
      return false;
    }
  },
): boolean {
  const keyIdx = plistContent.indexOf("<key>ProgramArguments</key>");
  if (keyIdx < 0) return false;
  const afterKey = plistContent.slice(keyIdx);
  const arrStart = afterKey.indexOf("<array>");
  if (arrStart < 0) return false;
  const afterArr = afterKey.slice(arrStart + "<array>".length);
  const arrEnd = afterArr.indexOf("</array>");
  if (arrEnd < 0) return false;
  const body = afterArr.slice(0, arrEnd);

  const args: string[] = [];
  let rest = body;
  while (true) {
    const openIdx = rest.indexOf("<string>");
    if (openIdx < 0) break;
    const afterOpen = rest.slice(openIdx + "<string>".length);
    const closeIdx = afterOpen.indexOf("</string>");
    if (closeIdx < 0) break;
    args.push(unescapePlistXml(afterOpen.slice(0, closeIdx).trim()));
    rest = afterOpen.slice(closeIdx + "</string>".length);
  }
  if (args.length < 2) return false;
  return existsFn(args[0]!) && existsFn(args[1]!);
}

/**
 * Extracts a string environment variable from a macOS LaunchAgent plist's
 * `<key>EnvironmentVariables</key><dict>...</dict>` section.
 */
export function extractPlistEnvVar(plistContent: string, key: string): string | null {
  const envKeyIdx = plistContent.indexOf("<key>EnvironmentVariables</key>");
  if (envKeyIdx < 0) return null;
  const afterEnvKey = plistContent.slice(envKeyIdx + "<key>EnvironmentVariables</key>".length);
  const dictStart = afterEnvKey.indexOf("<dict>");
  if (dictStart < 0) return null;
  const afterDictStart = afterEnvKey.slice(dictStart + "<dict>".length);
  const dictEnd = afterDictStart.indexOf("</dict>");
  if (dictEnd < 0) return null;
  const dictBody = afterDictStart.slice(0, dictEnd);
  const targetKeyTag = `<key>${key}</key>`;
  const keyIdx = dictBody.indexOf(targetKeyTag);
  if (keyIdx < 0) return null;
  const afterKey = dictBody.slice(keyIdx + targetKeyTag.length);
  const strStart = afterKey.indexOf("<string>");
  if (strStart < 0) return null;
  const afterStrStart = afterKey.slice(strStart + "<string>".length);
  const strEnd = afterStrStart.indexOf("</string>");
  if (strEnd < 0) return null;
  const val = unescapePlistXml(afterStrStart.slice(0, strEnd).trim());
  return val || null;
}

export function launchAgentHasDistinctDataDir(
  plistContent: string,
  localDataDir: string,
): { distinct: boolean; plistDataDir: string | null } {
  const plistDataDir = extractPlistEnvVar(plistContent, "STUDIO_DATA_DIR");
  if (!plistDataDir) {
    return { distinct: false, plistDataDir: null };
  }
  const normalizedPlist = path.resolve(plistDataDir);
  const normalizedLocal = path.resolve(localDataDir);
  return {
    distinct: normalizedPlist !== normalizedLocal,
    plistDataDir,
  };
}

export function isProbeUsableForDesktop(probe: LocalServerProbeInfo): boolean {
  return probe.probe === "healthy" && probe.corsAllowsElectron !== false;
}

export function isPortBindFailureMessage(message: string): boolean {
  if (/数据目录|server\.lock/i.test(message)) {
    return false;
  }
  return /\bEACCES\b|\bEADDRINUSE\b|端口\s*\d+\s*已被其他|不可用/i.test(message);
}

function readLogLinesTail(logPath: string, maxLines: number): string {
  try {
    const raw = fs.readFileSync(logPath, "utf8");
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
    return lines.slice(Math.max(0, lines.length - maxLines)).join("\n");
  } catch {
    return "";
  }
}

export function readLogTail(logPath: string, maxLines: number): string {
  let raw: string;
  try {
    raw = fs.readFileSync(logPath, "utf8");
  } catch {
    return "";
  }
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return "";
  return lines.slice(Math.max(0, lines.length - maxLines)).join(" | ");
}

export function readLaunchFailureExcerpt(
  logPath: string,
  startOffset: number,
  maxLines = 10,
): string {
  const capped = Math.max(2, maxLines);
  let slice = "";
  try {
    const buf = fs.readFileSync(logPath);
    const safeStart = Math.max(0, Math.min(startOffset, buf.length));
    slice = buf.subarray(safeStart).toString("utf8");
  } catch {
    return "";
  }
  const lines = slice
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return readLogTail(logPath, capped);
  if (lines.length <= capped) return lines.join(" | ");
  const headCount = Math.min(3, capped - 1);
  const tailCount = capped - headCount;
  return [
    ...lines.slice(0, headCount),
    "...",
    ...lines.slice(lines.length - tailCount),
  ].join(" | ");
}

export function appendDesktopLaunchLog(dataDir: string, message: string): void {
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    const ts = Math.floor(Date.now() / 1000);
    fs.appendFileSync(desktopLaunchLogPath(dataDir), `[${ts}] ${message}\n`, "utf8");
  } catch {
    // ignore log failures
  }
}

export function writePendingServerUpgradeMarker(dataDir: string, targetVersion: string): void {
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    const payload = {
      targetVersion,
      requestedAt: Math.floor(Date.now() / 1000),
    };
    fs.writeFileSync(pendingServerUpgradeMarkerPath(dataDir), JSON.stringify(payload), "utf8");
  } catch {
    // ignore
  }
}

export function hasPendingServerUpgradeMarker(dataDir: string, appVersion: string): boolean {
  const markerPath = pendingServerUpgradeMarkerPath(dataDir);
  if (!fs.existsSync(markerPath)) return false;
  let parsed: { targetVersion?: unknown; requestedAt?: unknown };
  try {
    parsed = JSON.parse(fs.readFileSync(markerPath, "utf8")) as {
      targetVersion?: unknown;
      requestedAt?: unknown;
    };
  } catch {
    try {
      fs.unlinkSync(markerPath);
    } catch {}
    return false;
  }

  const nowSecs = Math.floor(Date.now() / 1000);
  if (
    typeof parsed.requestedAt === "number" &&
    nowSecs > parsed.requestedAt &&
    nowSecs - parsed.requestedAt > PENDING_SERVER_UPGRADE_TTL_SECS
  ) {
    try {
      fs.unlinkSync(markerPath);
    } catch {}
    return false;
  }

  if (typeof parsed.targetVersion === "string" && parsed.targetVersion.trim()) {
    const t = parseNodeSemver(parsed.targetVersion);
    const a = parseNodeSemver(appVersion);
    const matches =
      t && a ? compareSemverTuples(t, a) === 0 : parsed.targetVersion.trim() === appVersion.trim();
    if (!matches) {
      try {
        fs.unlinkSync(markerPath);
      } catch {}
      return false;
    }
  }
  return true;
}

export function clearPendingServerUpgradeMarker(dataDir: string): void {
  try {
    fs.unlinkSync(pendingServerUpgradeMarkerPath(dataDir));
  } catch {
    // ignore
  }
}

function emptyProbe(probe: LocalServerProbe): LocalServerProbeInfo {
  return {
    probe,
    serverVersion: null,
    webBuildId: null,
    webBuiltAtMs: null,
    serverCodeStale: false,
    serverDistStale: null,
    serverSourceAhead: false,
    pendingMigrationsCount: 0,
    buildMismatch: false,
    corsAllowsElectron: null,
    serverPid: null,
    error: null,
  };
}

export function probeLocalServerInfo(
  port: number,
  timeouts: { connectMs?: number; readMs?: number } = {},
): Promise<LocalServerProbeInfo> {
  const connectMs = timeouts.connectMs ?? 300;
  const readMs = timeouts.readMs ?? 800;
  return new Promise((resolve) => {
    let settled = false;
    let connected = false;
    const finish = (info: LocalServerProbeInfo) => {
      if (settled) return;
      settled = true;
      clearTimeout(connectTimer);
      clearTimeout(readTimer);
      resolve(info);
    };

    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        path: "/healthz",
        method: "GET",
        headers: {
          Host: `127.0.0.1:${port}`,
          Origin: "gamestudio://localhost",
          Connection: "close",
          Accept: "application/json",
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const allowOriginRaw = res.headers["access-control-allow-origin"];
        const allowOrigin = String(
          Array.isArray(allowOriginRaw) ? allowOriginRaw[0] ?? "" : allowOriginRaw ?? "",
        ).trim();
        const corsAllowsElectron =
          allowOrigin === "gamestudio://localhost" || allowOrigin === "*";
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          if (total < 16_384) {
            chunks.push(chunk);
            total += chunk.length;
          }
        });
        res.on("end", () => {
          if (status !== 200) {
            finish({ ...emptyProbe("port_occupied_by_other"), error: `HTTP ${status}` });
            return;
          }
          const body = Buffer.concat(chunks).toString("utf8").trim();
          try {
            const json = JSON.parse(body) as Record<string, unknown>;
            if (json.status === "ok") {
              const hasGameStudioFingerprint =
                typeof json.serverVersion === "string" ||
                typeof json.webBuildId === "string" ||
                typeof json.loadedWebBuildId === "string" ||
                typeof json.runnersOnline === "number" ||
                typeof json.serverStartedAt === "number" ||
                typeof json.serverRuntimeMode === "string" ||
                typeof json.pendingMigrationsCount === "number" ||
                typeof json.serverCodeStale === "boolean" ||
                allowOrigin === "gamestudio://localhost";
              if (!hasGameStudioFingerprint) {
                finish({
                  ...emptyProbe("port_occupied_by_other"),
                  error: "Generic /healthz missing GameStudio signature",
                });
                return;
              }
              const serverVersion =
                typeof json.serverVersion === "string" && json.serverVersion.trim()
                  ? json.serverVersion.trim()
                  : null;
              const webBuildId =
                typeof json.webBuildId === "string" && json.webBuildId.trim()
                  ? json.webBuildId.trim()
                  : null;
              const webBuiltAtMs =
                typeof json.webBuiltAtMs === "number" && Number.isFinite(json.webBuiltAtMs)
                  ? json.webBuiltAtMs
                  : typeof json.webBuiltAt === "string"
                    ? parseIso8601UtcMs(json.webBuiltAt)
                    : null;
              const serverPid =
                typeof json.pid === "number" && Number.isInteger(json.pid) && json.pid > 0
                  ? json.pid
                  : null;
              finish({
                probe: "healthy",
                serverVersion,
                webBuildId,
                webBuiltAtMs,
                serverCodeStale: Boolean(json.serverCodeStale),
                serverDistStale:
                  typeof json.serverDistStale === "boolean" ? json.serverDistStale : null,
                serverSourceAhead: Boolean(json.serverSourceAhead),
                pendingMigrationsCount:
                  typeof json.pendingMigrationsCount === "number"
                    ? json.pendingMigrationsCount
                    : 0,
                buildMismatch: Boolean(json.buildMismatch),
                corsAllowsElectron,
                serverPid,
                isGameStudioHealthz: true,
              });
              return;
            }
          } catch {
            // check literal fallback below
          }
          if (
            (body.includes('"status":"ok"') || body.includes('"status": "ok"')) &&
            (body.includes('"serverVersion"') || allowOrigin === "gamestudio://localhost")
          ) {
            finish({
              ...emptyProbe("healthy"),
              corsAllowsElectron,
              isGameStudioHealthz: true,
            });
            return;
          }
          finish({
            ...emptyProbe("port_occupied_by_other"),
            error: "Unexpected /healthz response body",
          });
        });
        res.on("error", (err) =>
          finish({ ...emptyProbe("port_occupied_by_other"), error: err.message }),
        );
      },
    );

    const connectTimer = setTimeout(() => {
      req.destroy();
      finish({
        ...emptyProbe(connected ? "port_occupied_by_other" : "down"),
        error: connected ? "Timed out reading /healthz" : "Connection timeout",
      });
    }, connectMs + readMs);

    const readTimer = setTimeout(() => {
      if (connected) {
        req.destroy();
        finish({
          ...emptyProbe("port_occupied_by_other"),
          error: "Timed out reading /healthz",
        });
      }
    }, connectMs + readMs);

    req.on("socket", (socket) => {
      socket.on("connect", () => {
        connected = true;
      });
    });

    req.on("error", (err: NodeJS.ErrnoException) => {
      if (
        err.code === "ECONNREFUSED" ||
        err.code === "ENOTFOUND" ||
        err.code === "EHOSTUNREACH"
      ) {
        finish({ ...emptyProbe("down"), error: err.code ?? err.message });
      } else {
        finish({
          ...emptyProbe(connected ? "port_occupied_by_other" : "down"),
          error: err.code ?? err.message,
        });
      }
    });

    req.end();
  });
}

export async function probeLocalServerHealth(port: number): Promise<LocalServerProbe> {
  return (await probeLocalServerInfo(port)).probe;
}

export function resolveWindowsSystemBinary(
  relPath: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const sysRoot = (
    getEnvCaseInsensitive(env, "SystemRoot") ??
    getEnvCaseInsensitive(env, "WINDIR") ??
    ""
  ).trim();
  if (sysRoot) {
    const candidate = path.win32.join(sysRoot, "System32", relPath);
    try {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // fall back to basename
    }
  }
  return path.win32.basename(relPath);
}

export function isAccessDeniedOutput(text: string): boolean {
  if (!text) return false;
  return /access\s+is\s+denied|拒绝访问|access\s+denied|unauthorizedaccess|operation\s+not\s+permitted|\bEPERM\b/i.test(
    text,
  );
}

export function parseWindowsNetstatListeningPids(output: string, port: number): number[] {
  const portSuffix = `:${port}`;
  const pids: number[] = [];
  for (const line of output.split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 5) continue;
    if (cols[0]!.toUpperCase() !== "TCP") continue;
    if (!cols[1]!.endsWith(portSuffix)) continue;
    const foreignAddr = cols[2]!;
    const state = cols[3]!.toUpperCase();
    const isListening =
      state === "LISTENING" ||
      state === "LISTEN" ||
      foreignAddr === "0.0.0.0:0" ||
      foreignAddr === "[::]:0" ||
      foreignAddr === "*:*";
    if (!isListening) continue;
    const pid = Number.parseInt(cols[4]!, 10);
    if (Number.isInteger(pid) && pid > 0 && !pids.includes(pid)) {
      pids.push(pid);
    }
  }
  return pids;
}

function parsePidFromFileContent(
  raw: string,
  expectedPort: number,
  allowPlainInt: boolean,
): { parsed: boolean; pid: number | null; portMatches: boolean } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { parsed: false, pid: null, portMatches: true };
  }
  if (trimmed.startsWith("{")) {
    try {
      const val = JSON.parse(trimmed) as { pid?: unknown; port?: unknown };
      const portMatches = typeof val.port !== "number" || val.port === expectedPort;
      if (typeof val.pid === "number" && Number.isInteger(val.pid) && val.pid > 0) {
        return { parsed: true, pid: val.pid, portMatches };
      }
      return { parsed: false, pid: null, portMatches };
    } catch {
      return { parsed: false, pid: null, portMatches: true };
    }
  }
  if (/^\d+$/.test(trimmed)) {
    const pid = Number.parseInt(trimmed, 10);
    if (Number.isInteger(pid) && pid > 0) {
      return {
        parsed: true,
        pid,
        portMatches: allowPlainInt ? expectedPort === DEFAULT_PORT : true,
      };
    }
  }
  return { parsed: false, pid: null, portMatches: true };
}

function readServerLockPidForPort(
  dataDir: string,
  expectedPort: number,
  isPidAliveFn: (pid: number) => boolean = isPidAlive,
): number | null {
  let raw: string;
  try {
    raw = fs.readFileSync(serverLockFilePath(dataDir), "utf8");
  } catch {
    return null;
  }
  const info = parsePidFromFileContent(raw, expectedPort, false);
  if (info.parsed && info.pid && info.portMatches && isPidAliveFn(info.pid)) {
    return info.pid;
  }
  return null;
}

function readDaemonPidForPort(
  dataDir: string,
  expectedPort: number,
  isPidAliveFn: (pid: number) => boolean = isPidAlive,
): number | null {
  let raw: string;
  try {
    raw = fs.readFileSync(pidFilePath(dataDir), "utf8");
  } catch {
    return null;
  }
  const info = parsePidFromFileContent(raw, expectedPort, true);
  if (info.parsed && info.pid && info.portMatches && isPidAliveFn(info.pid)) {
    return info.pid;
  }
  return null;
}

export function cleanupStaleServerPidAndLockFiles(
  dataDir: string,
  opts: {
    expectedPort?: number;
    stoppedPids?: ReadonlySet<number>;
    isPidAliveFn?: (pid: number) => boolean;
  } = {},
): { removedPidFile: boolean; removedLockFile: boolean } {
  const expectedPort = opts.expectedPort ?? DEFAULT_PORT;
  const isPidAliveFn = opts.isPidAliveFn ?? isPidAlive;
  const stoppedPids = opts.stoppedPids;

  const maybeClean = (filePath: string, allowPlainInt: boolean): boolean => {
    let raw: string;
    try {
      raw = fs.readFileSync(filePath, "utf8");
    } catch {
      return false;
    }
    const parsed = parsePidFromFileContent(raw, expectedPort, allowPlainInt);
    const shouldRemove =
      !parsed.parsed ||
      !parsed.pid ||
      !isPidAliveFn(parsed.pid) ||
      Boolean(stoppedPids?.has(parsed.pid));
    if (!shouldRemove) {
      return false;
    }
    try {
      fs.rmSync(filePath, { force: true });
      return true;
    } catch {
      return false;
    }
  };

  return {
    removedPidFile: maybeClean(pidFilePath(dataDir), true),
    removedLockFile: maybeClean(serverLockFilePath(dataDir), false),
  };
}

function getWindowsProcessImageName(
  pid: number,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  if (process.platform !== "win32" || !Number.isInteger(pid) || pid <= 0) {
    return null;
  }
  const res = spawnSync(
    resolveWindowsSystemBinary("tasklist.exe", env),
    ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"],
    { encoding: "utf8", windowsHide: true, timeout: 5000 },
  );
  if (res.status !== 0 || !res.stdout) return null;
  const line = res.stdout.trim().split(/\r?\n/)[0] ?? "";
  const match = /^"([^"]+)"/.exec(line);
  return match?.[1]?.trim() || null;
}

export function inspectProcessByPid(
  pid: number,
  opts: {
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
    nativeInspector?: WindowsProcessInspector | null;
  } = {},
): ProcessInspectionInfo {
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  if (!Number.isInteger(pid) || pid <= 0) {
    return { pid, imageName: null, executablePath: null, commandLine: null };
  }

  if (platform === "win32") {
    let imageName: string | null = null;
    let executablePath: string | null = null;
    let commandLine: string | null = null;
    let accessDenied = false;

    if (opts.nativeInspector) {
      try {
        const nativeRes = opts.nativeInspector(pid);
        if (nativeRes.ok && nativeRes.executablePath?.trim()) {
          executablePath = nativeRes.executablePath.trim();
          imageName = path.win32.basename(executablePath);
        } else if (nativeRes.accessDenied) {
          accessDenied = true;
        }
      } catch {
        // ignore native inspector error and fall back to PowerShell
      }
    }

    const psBin = resolveWindowsSystemBinary("WindowsPowerShell\\v1.0\\powershell.exe", env);
    const psScript = [
      `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -ErrorAction SilentlyContinue;`,
      `if (-not $p) { $p = Get-WmiObject Win32_Process -Filter "ProcessId=${pid}" -ErrorAction SilentlyContinue };`,
      `if ($p) { @{ Name = [string]$p.Name; ExecutablePath = [string]$p.ExecutablePath; CommandLine = [string]$p.CommandLine } | ConvertTo-Json -Compress }`,
    ].join(" ");
    const res = spawnSync(
      psBin,
      ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", psScript],
      { encoding: "utf8", windowsHide: true, timeout: 6000 },
    );
    const combinedErr = `${res.stderr || ""}\n${res.stdout || ""}`;
    if (res.status === 0 && res.stdout?.trim()) {
      try {
        const parsed = JSON.parse(res.stdout.trim()) as {
          Name?: unknown;
          ExecutablePath?: unknown;
          CommandLine?: unknown;
        };
        if (typeof parsed.Name === "string" && parsed.Name.trim() && !imageName) {
          imageName = parsed.Name.trim();
        }
        if (
          typeof parsed.ExecutablePath === "string" &&
          parsed.ExecutablePath.trim() &&
          !executablePath
        ) {
          executablePath = parsed.ExecutablePath.trim();
        }
        if (typeof parsed.CommandLine === "string" && parsed.CommandLine.trim()) {
          commandLine = parsed.CommandLine.trim();
        }
      } catch {
        // fallback to raw line if JSON parse fails
      }
    } else if (isAccessDeniedOutput(combinedErr)) {
      accessDenied = true;
    }

    if (!imageName) {
      imageName = getWindowsProcessImageName(pid, env);
    }
    return { pid, imageName, executablePath, commandLine, accessDenied };
  }

  const commRes = spawnSync("ps", ["-p", String(pid), "-o", "comm="], {
    encoding: "utf8",
    timeout: 4000,
  });
  const cmdRes = spawnSync("ps", ["-p", String(pid), "-o", "command="], {
    encoding: "utf8",
    timeout: 4000,
  });
  const commRaw = commRes.status === 0 ? (commRes.stdout || "").trim() : "";
  const cmdRaw = cmdRes.status === 0 ? (cmdRes.stdout || "").trim() : "";
  const executablePath = commRaw && commRaw.startsWith("/") ? commRaw : null;
  const imageName = commRaw
    ? path.posix.basename(commRaw)
    : cmdRaw
      ? path.posix.basename(cmdRaw.split(/\s+/)[0] || "")
      : null;
  return {
    pid,
    imageName: imageName || null,
    executablePath,
    commandLine: cmdRaw || null,
  };
}

export function classifyGameStudioServerProcess(
  info: ProcessInspectionInfo,
  opts: {
    dataDir?: string | null;
    recordedPids?: ReadonlySet<number>;
    probeConfirmedGameStudio?: boolean;
    selfPid?: number;
    parentPid?: number;
  } = {},
): GameStudioProcessMatchResult {
  const selfPid = opts.selfPid ?? process.pid;
  const parentPid = opts.parentPid ?? process.ppid;
  if (
    !Number.isInteger(info.pid) ||
    info.pid <= 0 ||
    info.pid === selfPid ||
    info.pid === parentPid
  ) {
    return { matched: false, reason: "self_or_parent_pid", isNodeProcess: false };
  }

  const img = (info.imageName ?? "").trim().toLowerCase();
  const exeNorm = (info.executablePath ?? "").trim().replace(/\\/g, "/").toLowerCase();
  const cmdNorm = (info.commandLine ?? "").trim().replace(/\\/g, "/").toLowerCase();

  const isNodeProcess =
    img === "node" ||
    img === "node.exe" ||
    exeNorm.endsWith("/node") ||
    exeNorm.endsWith("/node.exe") ||
    /(^|[\s/"'])node(\.exe)?(["'\s]|$)/i.test(cmdNorm);

  if (img && !isNodeProcess) {
    return { matched: false, reason: "non_node_process", isNodeProcess: false };
  }

  const dataDirNorm = (opts.dataDir ?? "").trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const combined = `${exeNorm} ${cmdNorm}`.trim();

  if (isNodeProcess || !img) {
    if (exeNorm.includes("server-runtime") || cmdNorm.includes("server-runtime")) {
      return { matched: true, reason: "server_runtime", isNodeProcess };
    }
    if (cmdNorm.includes("apps/server/dist/index.js")) {
      return { matched: true, reason: "server_entry_js", isNodeProcess };
    }
    if (
      exeNorm.includes("appdata/local/gamestudio/") ||
      cmdNorm.includes("appdata/local/gamestudio/") ||
      exeNorm.includes("programs/gamestudio/") ||
      cmdNorm.includes("programs/gamestudio/")
    ) {
      return { matched: true, reason: "gamestudio_install_dir", isNodeProcess };
    }
    if (
      combined.includes("/.gamestudio/") ||
      combined.endsWith("/.gamestudio") ||
      (dataDirNorm.length >= 6 &&
        (combined.includes(`${dataDirNorm}/`) || exeNorm === dataDirNorm))
    ) {
      return { matched: true, reason: "gamestudio_data_dir", isNodeProcess };
    }
    if (
      combined.includes("gamestudio-server") ||
      combined.includes("gamestudio-desktop") ||
      combined.includes("server-daemon")
    ) {
      return { matched: true, reason: "gamestudio_server_token", isNodeProcess };
    }
  }

  if (opts.recordedPids?.has(info.pid) && isNodeProcess) {
    if (!exeNorm && !cmdNorm) {
      return { matched: true, reason: "recorded_pid_file", isNodeProcess: true };
    }
    return { matched: false, reason: "recorded_pid_reused_unrelated", isNodeProcess: true };
  }

  if (
    opts.probeConfirmedGameStudio === true &&
    (info.accessDenied === true || (!exeNorm && !cmdNorm && isNodeProcess))
  ) {
    return {
      matched: true,
      reason: "healthz_verified_inaccessible_node",
      isNodeProcess,
    };
  }

  return { matched: false, reason: "signature_mismatch", isNodeProcess };
}

export function findListeningPidsOnPort(
  port: number,
  env: NodeJS.ProcessEnv = process.env,
): number[] {
  const pids: number[] = [];
  const pushUnique = (pid: number) => {
    if (Number.isInteger(pid) && pid > 0 && !pids.includes(pid)) {
      pids.push(pid);
    }
  };
  if (process.platform === "win32") {
    const netstatBin = resolveWindowsSystemBinary("netstat.exe", env);
    const res = spawnSync(netstatBin, ["-ano"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 8000,
    });
    if (res.status === 0 && res.stdout) {
      for (const pid of parseWindowsNetstatListeningPids(res.stdout, port)) {
        pushUnique(pid);
      }
    }
    if (pids.length === 0) {
      const psBin = resolveWindowsSystemBinary("WindowsPowerShell\\v1.0\\powershell.exe", env);
      const psRes = spawnSync(
        psBin,
        [
          "-NoProfile",
          "-NonInteractive",
          "-WindowStyle",
          "Hidden",
          "-Command",
          `Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique`,
        ],
        { encoding: "utf8", windowsHide: true, timeout: 8000 },
      );
      if (psRes.status === 0 && psRes.stdout) {
        for (const line of psRes.stdout.split(/\r?\n/)) {
          pushUnique(Number.parseInt(line.trim(), 10));
        }
      }
    }
    return pids;
  }

  const res = spawnSync("lsof", ["-nP", `-tiTCP:${port}`, "-sTCP:LISTEN"], {
    encoding: "utf8",
    timeout: 5000,
  });
  if (res.status === 0 && res.stdout) {
    for (const line of res.stdout.split(/\r?\n/)) {
      pushUnique(Number.parseInt(line.trim(), 10));
    }
  }
  return pids;
}

export function describeListeningPid(
  pid: number | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (!pid || !Number.isInteger(pid) || pid <= 0) {
    return "未知 PID";
  }
  const info = inspectProcessByPid(pid, { env });
  const cmdShort = info.commandLine ? info.commandLine.slice(0, 180) : null;
  const exeShort = !cmdShort && info.executablePath ? info.executablePath.slice(0, 180) : null;
  return [`PID=${pid}`, info.imageName || null, cmdShort || exeShort || null]
    .filter(Boolean)
    .join(", ");
}

export function matchesGameStudioCommand(cmd: string, trustHealthyNode = false): boolean {
  const lower = cmd.trim().toLowerCase();
  if (!lower) return false;
  if (
    lower.includes("apps\\server\\dist\\index.js") ||
    lower.includes("apps/server/dist/index.js") ||
    lower.includes("server-runtime") ||
    lower.includes("gamestudio")
  ) {
    return true;
  }
  if (trustHealthyNode && /(^|[\\/"'\s])node(\.exe)?(["'\s]|$)/i.test(lower)) {
    return true;
  }
  return false;
}

export function findListeningGameStudioPid(
  port: number,
  dataDir: string,
  trustHealthyListener = false,
): number | null {
  const recorded = readDaemonPidForPort(dataDir, port);
  const locked = readServerLockPidForPort(dataDir, port);
  const recordedSet = new Set<number>();
  if (recorded) recordedSet.add(recorded);
  if (locked) recordedSet.add(locked);
  const listening = findListeningPidsOnPort(port);
  for (const pid of listening) {
    const info = inspectProcessByPid(pid);
    const match = classifyGameStudioServerProcess(info, {
      dataDir,
      recordedPids: recordedSet,
      probeConfirmedGameStudio: trustHealthyListener,
    });
    if (match.matched) {
      return pid;
    }
  }
  return process.platform === "win32" ? (recorded ?? locked) : null;
}

export interface ServerManagerOptions {
  appVersion: string;
  resourceDir?: string | null;
  dataDir?: string | null;
  webDistDir?: string | null;
  env?: NodeJS.ProcessEnv;
  execPath?: string;
  cwd?: string;
  isPackaged?: boolean;
  startupTimeoutMs?: number;
  probeFn?: (
    port: number,
    timeouts?: { connectMs?: number; readMs?: number },
  ) => Promise<LocalServerProbeInfo>;
  nativeProcessSpawner?: WindowsHiddenProcessSpawner | null;
  nativeProcessInspector?: WindowsProcessInspector | null;
  processOps?: Partial<ServerProcessOps>;
}

export class ServerManager {
  private readonly appVersion: string;
  private readonly resourceDir: string | null;
  private readonly explicitDataDir: string | null;
  private readonly webDistDir: string | null;
  private readonly env: NodeJS.ProcessEnv;
  private readonly execPath: string;
  private readonly cwd: string;
  private readonly isPackaged: boolean | undefined;
  private readonly startupTimeoutMs: number;
  private readonly probeFn: (
    port: number,
    timeouts?: { connectMs?: number; readMs?: number },
  ) => Promise<LocalServerProbeInfo>;
  private readonly nativeProcessSpawner: WindowsHiddenProcessSpawner | null | undefined;
  private readonly nativeProcessInspector: WindowsProcessInspector | null | undefined;
  private readonly processOps: Partial<ServerProcessOps> | undefined;

  private activePort: number | null = null;
  private daemonPid: number | null = null;
  private managedServer = false;
  private userStoppedServer = false;
  private updating = false;
  private lastServerError: string | null = null;
  private lastStaleServer: DesktopStaleServerInfo | null = null;
  private serverSource: string | null = null;
  private lastSpawnMode: string | null = null;
  private lastNativeSpawnerAvailable: boolean | null = null;
  private lastNativeSpawnerError: string | null = null;
  private spawnLock: Promise<unknown> = Promise.resolve();
  private inFlightEnsure: Promise<{ started: boolean; runtimeInfo: DesktopRuntimeInfo }> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private consecutiveDown = 0;
  private consecutiveReviveFailures = 0;
  private lastReviveAttemptMs: number | null = null;
  private watchdogRunning = false;

  constructor(opts: ServerManagerOptions) {
    this.appVersion = opts.appVersion;
    this.resourceDir = opts.resourceDir ?? null;
    this.explicitDataDir = opts.dataDir ?? null;
    this.webDistDir = opts.webDistDir ?? null;
    this.env = opts.env ?? process.env;
    this.execPath = opts.execPath ?? process.execPath;
    this.cwd = opts.cwd ?? process.cwd();
    this.isPackaged = opts.isPackaged;
    this.startupTimeoutMs =
      opts.startupTimeoutMs ?? (process.platform === "win32" ? 30_000 : 15_000);
    this.probeFn = opts.probeFn ?? probeLocalServerInfo;
    this.nativeProcessSpawner = opts.nativeProcessSpawner;
    this.nativeProcessInspector = opts.nativeProcessInspector;
    this.processOps = opts.processOps;
  }

  private getNativeProcessInspector(): WindowsProcessInspector | null {
    if (typeof this.nativeProcessInspector === "function") {
      return this.nativeProcessInspector;
    }
    if (this.nativeProcessInspector === null || process.platform !== "win32") {
      return null;
    }
    const loaded = tryLoadWindowsProcessInspector({
      resourceDir: this.resourceDir,
      exePath: this.execPath,
    });
    return loaded.inspector;
  }

  private resolveProcessOps(): {
    platform: NodeJS.Platform;
    findListeningPids: (port: number) => number[];
    inspectProcess: (pid: number) => ProcessInspectionInfo;
    killProcess: (
      pid: number,
      opts: { force?: boolean; allowElevationPrompt?: boolean },
    ) => Promise<StopProcessOutcome>;
    isPidAlive: (pid: number) => boolean;
    requestShutdown?: (port: number) => Promise<boolean>;
  } {
    const platform = this.processOps?.platform ?? process.platform;
    const isAliveFn = this.processOps?.isPidAlive ?? isPidAlive;
    const findListeningPids =
      this.processOps?.findListeningPids ??
      ((port: number) => findListeningPidsOnPort(port, this.env));
    const inspectProcess =
      this.processOps?.inspectProcess ??
      ((pid: number) =>
        inspectProcessByPid(pid, {
          platform,
          env: this.env,
          nativeInspector: this.getNativeProcessInspector(),
        }));
    const defaultKillProcess = async (
      pid: number,
      opts: { force?: boolean; allowElevationPrompt?: boolean },
    ): Promise<StopProcessOutcome> => {
      if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid || pid === process.ppid) {
        return {
          ok: false,
          exited: false,
          accessDenied: false,
          error: "Refusing to stop self or parent process",
        };
      }
      if (!isAliveFn(pid)) {
        return { ok: true, exited: true, accessDenied: false, error: null };
      }

      const waitExit = async (ms: number): Promise<boolean> => {
        const deadline = Date.now() + ms;
        while (Date.now() < deadline) {
          if (!isAliveFn(pid)) return true;
          await sleep(80);
        }
        return !isAliveFn(pid);
      };

      if (platform === "win32") {
        const taskkillBin = resolveWindowsSystemBinary("taskkill.exe", this.env);
        const psBin = resolveWindowsSystemBinary("WindowsPowerShell\\v1.0\\powershell.exe", this.env);
        let accessDenied = false;
        let lastError: string | null = null;

        if (!opts.force) {
          const softKill = spawnSync(taskkillBin, ["/PID", String(pid), "/T"], {
            encoding: "utf8",
            windowsHide: true,
            timeout: 5000,
          });
          if (softKill.status === 0 && (await waitExit(2500))) {
            return { ok: true, exited: true, accessDenied: false, error: null };
          }
          const softOut = `${softKill.stdout || ""}\n${softKill.stderr || ""}`.trim();
          if (isAccessDeniedOutput(softOut)) {
            accessDenied = true;
            lastError = softOut || "Access is denied";
          }
        }

        if (isAliveFn(pid) && !accessDenied) {
          const hardKill = spawnSync(taskkillBin, ["/PID", String(pid), "/T", "/F"], {
            encoding: "utf8",
            windowsHide: true,
            timeout: 8000,
          });
          const hardOut = `${hardKill.stdout || ""}\n${hardKill.stderr || ""}`.trim();
          if (isAccessDeniedOutput(hardOut)) {
            accessDenied = true;
            lastError = hardOut || "Access is denied";
          } else if (hardKill.status !== 0 && hardOut) {
            lastError = hardOut;
          }
          if (await waitExit(3500)) {
            return { ok: true, exited: true, accessDenied: false, error: null };
          }
        }

        if (isAliveFn(pid) && !accessDenied) {
          try {
            process.kill(pid, "SIGKILL");
          } catch (err) {
            const code = (err as NodeJS.ErrnoException)?.code;
            if (code === "EPERM") {
              accessDenied = true;
              lastError = err instanceof Error ? err.message : String(err);
            }
          }
          if (!accessDenied && isAliveFn(pid)) {
            const psKill = spawnSync(
              psBin,
              [
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-Command",
                `Stop-Process -Id ${pid} -Force -ErrorAction Stop`,
              ],
              { encoding: "utf8", windowsHide: true, timeout: 6000 },
            );
            const psOut = `${psKill.stdout || ""}\n${psKill.stderr || ""}`.trim();
            if (isAccessDeniedOutput(psOut)) {
              accessDenied = true;
              lastError = psOut || "Access is denied";
            } else if (psKill.status !== 0 && psOut) {
              lastError = psOut;
            }
          }
          if (await waitExit(1500)) {
            return { ok: true, exited: true, accessDenied: false, error: null };
          }
        }

        if (isAliveFn(pid) && accessDenied && opts.allowElevationPrompt === true) {
          const safeTaskkill = taskkillBin.replace(/'/g, "''");
          const elevated = spawnSync(
            psBin,
            [
              "-NoProfile",
              "-NonInteractive",
              "-WindowStyle",
              "Hidden",
              "-Command",
              `$p = Start-Process -FilePath '${safeTaskkill}' -ArgumentList '/PID ${pid} /T /F' -Verb RunAs -WindowStyle Hidden -PassThru -Wait; exit $p.ExitCode`,
            ],
            { encoding: "utf8", windowsHide: true, timeout: 25_000 },
          );
          const elevOut = `${elevated.stdout || ""}\n${elevated.stderr || ""}`.trim();
          const exited = await waitExit(3000);
          return {
            ok: exited,
            exited,
            accessDenied: !exited && (isAccessDeniedOutput(elevOut) || accessDenied),
            usedElevation: true,
            error: exited ? null : elevOut || lastError || `Elevated taskkill exited with ${elevated.status}`,
          };
        }

        return {
          ok: !isAliveFn(pid),
          exited: !isAliveFn(pid),
          accessDenied,
          error: isAliveFn(pid) ? lastError || "Process did not exit" : null,
        };
      }

      let accessDenied = false;
      let lastError: string | null = null;
      try {
        process.kill(pid, "SIGTERM");
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === "ESRCH") {
          return { ok: true, exited: true, accessDenied: false, error: null };
        }
        if (code === "EPERM") {
          accessDenied = true;
          lastError = err instanceof Error ? err.message : String(err);
        } else {
          lastError = err instanceof Error ? err.message : String(err);
        }
      }
      if (!accessDenied && (await waitExit(4000))) {
        return { ok: true, exited: true, accessDenied: false, error: null };
      }
      if (isAliveFn(pid) && !accessDenied) {
        try {
          process.kill(pid, "SIGKILL");
        } catch (err) {
          const code = (err as NodeJS.ErrnoException)?.code;
          if (code === "ESRCH") {
            return { ok: true, exited: true, accessDenied: false, error: null };
          }
          if (code === "EPERM") {
            accessDenied = true;
          }
          lastError = err instanceof Error ? err.message : String(err);
        }
        if (await waitExit(1500)) {
          return { ok: true, exited: true, accessDenied: false, error: null };
        }
      }
      return {
        ok: !isAliveFn(pid),
        exited: !isAliveFn(pid),
        accessDenied,
        error: isAliveFn(pid) ? lastError || "Process did not exit" : null,
      };
    };

    const killProcess = this.processOps?.killProcess
      ? async (pid: number, opts: { force?: boolean; allowElevationPrompt?: boolean }) =>
          this.processOps!.killProcess!(pid, opts)
      : defaultKillProcess;

    return {
      platform,
      findListeningPids,
      inspectProcess,
      killProcess,
      isPidAlive: isAliveFn,
      requestShutdown: this.processOps?.requestShutdown,
    };
  }

  getPort(): number {
    return this.activePort ?? resolveServerPort(this.env);
  }

  isPortExplicitlyConfigured(): boolean {
    return Boolean(this.env.GAMESTUDIO_PORT?.trim() || this.env.STUDIO_PORT?.trim());
  }

  getDataDir(): string {
    return this.explicitDataDir || resolveDataDir(this.env);
  }

  isUpdating(): boolean {
    return this.updating;
  }

  setUpdating(val: boolean): void {
    this.updating = val;
  }

  markUserStopped(val: boolean): void {
    this.userStoppedServer = val;
  }

  getLastServerError(): string | null {
    return this.lastServerError;
  }

  getDaemonPid(): number | null {
    return this.daemonPid;
  }

  private resolveRoot(isPackagedOverride?: boolean): ResolvedServerRoot | null {
    return resolveStudioRoot({
      resourceDir: this.resourceDir,
      cwd: this.cwd,
      exePath: this.execPath,
      isPackaged: isPackagedOverride ?? this.isPackaged,
      env: this.env,
    });
  }

  private resolveNodeBin(
    resolved: ResolvedServerRoot,
    isPackagedOverride?: boolean,
  ): string | null {
    return findNodeBinaryForRoot(resolved.root, this.env, {
      rootSource: resolved.source,
      isPackaged: isPackagedOverride ?? this.isPackaged,
    });
  }

  private getIgnoredEnvOverrides(
    resolved: ResolvedServerRoot | null,
    isPackagedOverride?: boolean,
  ) {
    return detectIgnoredPackagedEnvOverrides({
      env: this.env,
      resolvedRoot: resolved,
      isPackaged: isPackagedOverride ?? this.isPackaged,
      isWindows: process.platform === "win32",
    });
  }

  private withSpawnLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.spawnLock.then(fn, fn);
    this.spawnLock = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private launchAgentDisabled(): boolean {
    return this.env.GAMESTUDIO_DISABLE_LAUNCH_AGENT === "1";
  }

  private devKeepLaunchAgentEnabled(): boolean {
    const v = (this.env.GAMESTUDIO_DEV_KEEP_LAUNCHD ?? "").trim().toLowerCase();
    return v === "1" || v === "true" || v === "yes";
  }

  private launchAgentPlistPath(): string | null {
    if (process.platform !== "darwin") return null;
    const home = resolveHomeDir(this.env);
    if (!home) return null;
    return path.join(home, "Library", "LaunchAgents", `${LAUNCH_AGENT_LABEL}.plist`);
  }

  private launchAgentHasValidPlist(): boolean {
    if (process.platform !== "darwin" || this.launchAgentDisabled()) return false;
    const plistPath = this.launchAgentPlistPath();
    if (!plistPath || !fs.existsSync(plistPath)) return false;
    try {
      return plistProgramArgumentsExist(fs.readFileSync(plistPath, "utf8"));
    } catch {
      return false;
    }
  }

  getLaunchAgentDistinctDataDir(): string | null {
    if (process.platform !== "darwin" || this.launchAgentDisabled()) return null;
    const plistPath = this.launchAgentPlistPath();
    if (!plistPath || !fs.existsSync(plistPath)) return null;
    try {
      const xml = fs.readFileSync(plistPath, "utf8");
      const check = launchAgentHasDistinctDataDir(xml, this.getDataDir());
      return check.distinct ? check.plistDataDir : null;
    } catch {
      return null;
    }
  }

  private currentUidString(): string | null {
    if (typeof process.getuid === "function") return String(process.getuid());
    const res = spawnSync("id", ["-u"], { encoding: "utf8" });
    if (res.status !== 0) return null;
    const uid = (res.stdout || "").trim();
    return uid || null;
  }

  private isLaunchAgentLoaded(uid: string): boolean {
    const res = spawnSync("launchctl", ["print", `gui/${uid}/${LAUNCH_AGENT_LABEL}`], {
      stdio: "ignore",
    });
    return res.status === 0;
  }

  private async waitForHealthy(port: number, timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (isProbeUsableForDesktop(await this.probeFn(port))) return true;
      await sleep(120);
    }
    return isProbeUsableForDesktop(await this.probeFn(port));
  }

  private async waitForPortDown(port: number, timeoutMs = 4000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if ((await this.probeFn(port)).probe === "down") return true;
      await sleep(100);
    }
    return (await this.probeFn(port)).probe === "down";
  }

  private collectRecordedPidsForPort(dataDir: string, port: number): Set<number> {
    const ops = this.resolveProcessOps();
    const out = new Set<number>();
    const d = readDaemonPidForPort(dataDir, port, ops.isPidAlive);
    const l = readServerLockPidForPort(dataDir, port, ops.isPidAlive);
    if (d) out.add(d);
    if (l) out.add(l);
    return out;
  }

  private async recoverFromStaleServer(
    port: number,
    probe: LocalServerProbeInfo,
    opts: { allowElevationPrompt: boolean; hintPid?: number | null },
  ): Promise<{ ok: boolean; staleServer: DesktopStaleServerInfo | null; error: string | null }> {
    const dataDir = this.getDataDir();
    const logPath = daemonLogPath(dataDir);
    const ops = this.resolveProcessOps();
    const versionLabel = probe.serverVersion ?? "unknown";

    if (ops.requestShutdown) {
      try {
        const sent = await ops.requestShutdown(port);
        if (sent && (await this.waitForPortDown(port, 2500))) {
          cleanupStaleServerPidAndLockFiles(dataDir, {
            expectedPort: port,
            isPidAliveFn: ops.isPidAlive,
          });
          this.daemonPid = null;
          this.managedServer = false;
          this.lastStaleServer = null;
          appendDesktopLaunchLog(
            dataDir,
            `stale server v${versionLabel} on :${port} stopped gracefully via shutdown hook`,
          );
          return { ok: true, staleServer: null, error: null };
        }
      } catch {
        // fall through to OS process stop
      }
    }

    const recordedPids = this.collectRecordedPidsForPort(dataDir, port);
    const candidatePids: number[] = [];
    const pushCandidate = (pid: number | null | undefined) => {
      if (
        typeof pid === "number" &&
        Number.isInteger(pid) &&
        pid > 0 &&
        pid !== process.pid &&
        pid !== process.ppid &&
        !candidatePids.includes(pid)
      ) {
        candidatePids.push(pid);
      }
    };
    for (const lp of ops.findListeningPids(port)) pushCandidate(lp);
    pushCandidate(opts.hintPid);
    if (probe.probe === "healthy" && probe.isGameStudioHealthz !== false) {
      pushCandidate(probe.serverPid);
    }
    pushCandidate(this.daemonPid);
    for (const rp of recordedPids) pushCandidate(rp);

    const probeConfirmedGameStudio =
      probe.probe === "healthy" && probe.isGameStudioHealthz !== false;
    const matchedEntries: Array<{ info: ProcessInspectionInfo; reason: string | null }> = [];
    const rejectedEntries: Array<{ info: ProcessInspectionInfo; reason: string | null }> = [];

    for (const pid of candidatePids) {
      const info = ops.inspectProcess(pid);
      const match = classifyGameStudioServerProcess(info, {
        dataDir,
        recordedPids,
        probeConfirmedGameStudio,
      });
      appendDesktopLaunchLog(
        dataDir,
        `stale server candidate on :${port}: pid=${pid}, image=${info.imageName ?? "null"}, exe=${info.executablePath ?? "null"}, cmd=${(info.commandLine ?? "null").slice(0, 200)}, accessDenied=${Boolean(info.accessDenied)}, matched=${match.matched} (${match.reason ?? "none"})`,
      );
      if (match.matched) {
        matchedEntries.push({ info, reason: match.reason });
      } else {
        rejectedEntries.push({ info, reason: match.reason });
      }
    }

    if (matchedEntries.length === 0) {
      const rejected = rejectedEntries[0];
      if (rejected) {
        const desc = [
          `PID=${rejected.info.pid}`,
          rejected.info.imageName || null,
          (rejected.info.commandLine || rejected.info.executablePath || "").slice(0, 180) || null,
        ]
          .filter(Boolean)
          .join(", ");
        const staleServer: DesktopStaleServerInfo = {
          port,
          serverVersion: probe.serverVersion,
          pid: rejected.info.pid,
          imageName: rejected.info.imageName,
          executablePath: rejected.info.executablePath,
          commandLine: rejected.info.commandLine,
          matchedSignature: false,
          matchReason: rejected.reason,
          accessDenied: Boolean(rejected.info.accessDenied),
          requiresElevation: false,
          stopAttempted: false,
          stopError: "未匹配 GameStudio 服务端特征，已跳过自动结束",
        };
        return {
          ok: false,
          staleServer,
          error: `端口 ${port} 上的进程（${desc}）未匹配 GameStudio 服务端特征，为避免误杀其他应用已中止自动结束，请检查并手动处理该进程（日志: ${logPath}）`,
        };
      }

      const staleServer: DesktopStaleServerInfo = {
        port,
        serverVersion: probe.serverVersion,
        pid: null,
        imageName: null,
        executablePath: null,
        commandLine: null,
        matchedSignature: false,
        matchReason: null,
        accessDenied: false,
        requiresElevation: false,
        stopAttempted: false,
        stopError: "未定位到占用端口的进程 PID",
      };
      return {
        ok: false,
        staleServer,
        error: `端口 ${port} 上运行着旧版不兼容服务端 (v${versionLabel})，但未能定位其进程 PID，请结束旧 node.exe 进程后点击「重试拉起本地服务」（日志: ${logPath}）`,
      };
    }

    const stoppedPids = new Set<number>();
    let anyAccessDenied = false;
    let firstStopError: string | null = null;
    for (const entry of matchedEntries) {
      const outcome = await ops.killProcess(entry.info.pid, {
        force: true,
        allowElevationPrompt: opts.allowElevationPrompt,
      });
      appendDesktopLaunchLog(
        dataDir,
        `stale server stop attempt: pid=${entry.info.pid}, allowElevation=${opts.allowElevationPrompt}, ok=${outcome.ok}, exited=${outcome.exited}, accessDenied=${outcome.accessDenied}, usedElevation=${Boolean(outcome.usedElevation)}, error=${outcome.error ?? "none"}`,
      );
      if (outcome.exited || !ops.isPidAlive(entry.info.pid)) {
        stoppedPids.add(entry.info.pid);
      }
      if (outcome.accessDenied) {
        anyAccessDenied = true;
      }
      if (!outcome.ok && !firstStopError) {
        firstStopError = outcome.error ?? (outcome.accessDenied ? "Access is denied" : "Process did not exit");
      }
    }

    const portDown = await this.waitForPortDown(port, 4000);
    cleanupStaleServerPidAndLockFiles(dataDir, {
      expectedPort: port,
      stoppedPids,
      isPidAliveFn: ops.isPidAlive,
    });

    const recheck = await this.probeFn(port);
    if (portDown || recheck.probe === "down") {
      this.daemonPid = null;
      this.managedServer = false;
      this.lastStaleServer = null;
      appendDesktopLaunchLog(
        dataDir,
        `stale server v${versionLabel} on :${port} stopped cleanly (pids=${Array.from(stoppedPids).join(",")})`,
      );
      return { ok: true, staleServer: null, error: null };
    }

    const primary = matchedEntries[0]!;
    const staleServer: DesktopStaleServerInfo = {
      port,
      serverVersion: recheck.serverVersion ?? probe.serverVersion,
      pid: primary.info.pid,
      imageName: primary.info.imageName,
      executablePath: primary.info.executablePath,
      commandLine: primary.info.commandLine,
      matchedSignature: true,
      matchReason: primary.reason,
      accessDenied: anyAccessDenied,
      requiresElevation: anyAccessDenied,
      stopAttempted: true,
      stopError: firstStopError ?? "端口仍被占用",
    };
    const pathHint = primary.info.executablePath || primary.info.commandLine;
    const holderDesc = [
      `PID=${primary.info.pid}`,
      primary.info.imageName || null,
      pathHint ? pathHint.slice(0, 140) : null,
    ]
      .filter(Boolean)
      .join(", ");
    const error = anyAccessDenied
      ? `端口 ${port} 上运行着旧版不兼容服务端 (v${versionLabel}, ${holderDesc})，当前权限不足未能自动结束，请点击「结束旧服务并重试」（将请求管理员授权）或手动结束该进程后重试（日志: ${logPath}）`
      : `端口 ${port} 上运行着旧版不兼容服务端 (v${versionLabel}, ${holderDesc})，未能自动停止（${staleServer.stopError}），请点击「结束旧服务并重试」或手动结束该进程后重试（日志: ${logPath}）`;
    return { ok: false, staleServer, error };
  }

  private async tryStartViaLaunchAgent(port: number): Promise<boolean> {
    if (process.platform !== "darwin" || port !== DEFAULT_PORT || this.launchAgentDisabled()) {
      return false;
    }
    const plistPath = this.launchAgentPlistPath();
    if (!plistPath || !this.launchAgentHasValidPlist()) return false;
    const uid = this.currentUidString();
    if (!uid) return false;
    const domain = `gui/${uid}`;
    const service = `${domain}/${LAUNCH_AGENT_LABEL}`;
    if (!this.isLaunchAgentLoaded(uid)) {
      const boot = spawnSync("launchctl", ["bootstrap", domain, plistPath], { stdio: "ignore" });
      if (boot.status !== 0 && !this.isLaunchAgentLoaded(uid)) return false;
    }
    const kick = spawnSync("launchctl", ["kickstart", service], { stdio: "ignore" });
    if (kick.status !== 0 && !this.isLaunchAgentLoaded(uid)) return false;
    return this.waitForHealthy(port, 10_000);
  }

  private async tryRestartViaLaunchAgent(port: number): Promise<boolean> {
    if (process.platform !== "darwin" || port !== DEFAULT_PORT || this.launchAgentDisabled()) {
      return false;
    }
    const plistPath = this.launchAgentPlistPath();
    if (!plistPath || !this.launchAgentHasValidPlist()) return false;
    const uid = this.currentUidString();
    if (!uid) return false;
    const domain = `gui/${uid}`;
    const service = `${domain}/${LAUNCH_AGENT_LABEL}`;
    if (this.isLaunchAgentLoaded(uid)) {
      const kick = spawnSync("launchctl", ["kickstart", "-k", service], { stdio: "ignore" });
      if (kick.status === 0 && (await this.waitForHealthy(port, 10_000))) return true;
    }
    spawnSync("launchctl", ["bootstrap", domain, plistPath], { stdio: "ignore" });
    const kick = spawnSync("launchctl", ["kickstart", "-k", service], { stdio: "ignore" });
    if (kick.status !== 0 && !this.isLaunchAgentLoaded(uid)) return false;
    return this.waitForHealthy(port, 10_000);
  }

  async tryBootoutLaunchAgent(opts?: { explicit?: boolean }): Promise<void> {
    if (
      process.platform !== "darwin" ||
      this.getPort() !== DEFAULT_PORT ||
      this.launchAgentDisabled() ||
      this.devKeepLaunchAgentEnabled()
    ) {
      return;
    }
    if (!opts?.explicit) {
      const distinctDataDir = this.getLaunchAgentDistinctDataDir();
      if (distinctDataDir) {
        appendDesktopLaunchLog(
          this.getDataDir(),
          `LaunchAgent uses distinct STUDIO_DATA_DIR (${distinctDataDir} != ${this.getDataDir()}); refusing automatic bootout to avoid splitting SQLite databases`,
        );
        return;
      }
    }
    const uid = this.currentUidString();
    if (!uid) return;
    spawnSync("launchctl", ["bootout", `gui/${uid}/${LAUNCH_AGENT_LABEL}`], {
      stdio: "ignore",
    });
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline && this.isLaunchAgentLoaded(uid)) {
      await sleep(100);
    }
  }

  async spawnLocalServerOnPort(
    port: number,
    startupTimeoutMs = this.startupTimeoutMs,
    opts?: { requireFreshSpawn?: boolean },
  ): Promise<boolean> {
    const initial = await this.probeFn(port);
    if (initial.probe === "healthy") {
      if (opts?.requireFreshSpawn || initial.corsAllowsElectron === false) {
        const logPath = daemonLogPath(this.getDataDir());
        const holderPid =
          initial.serverPid ?? findListeningGameStudioPid(port, this.getDataDir(), true);
        const holderDesc = holderPid ? `（${describeListeningPid(holderPid, this.env)}）` : "";
        throw new Error(
          `旧版服务端 (v${initial.serverVersion ?? "unknown"}) 未能停止并仍占用端口 ${port}${holderDesc}，请检查并结束残留 node 进程（必要时以管理员权限）后重试（日志: ${logPath}）`,
        );
      }
      this.daemonPid = initial.serverPid ?? findListeningGameStudioPid(port, this.getDataDir(), true);
      this.managedServer = false;
      this.serverSource = "already_running";
      this.lastServerError = null;
      this.lastStaleServer = null;
      return false;
    }
    if (initial.probe === "port_occupied_by_other") {
      throw new Error(
        `本地端口 ${port} 已被其他非 GameStudio 服务占用，请释放该端口或配置远程服务端`,
      );
    }

    const resolved = this.resolveRoot();
    if (!resolved) {
      throw new Error(
        "未找到内置或本地 GameStudio 服务端运行目录（server-runtime / GAMESTUDIO_ROOT）",
      );
    }
    const dataDirRaw = this.getDataDir();
    const nodeBinRaw = this.resolveNodeBin(resolved);
    if (!nodeBinRaw) {
      throw new Error("未找到本机或内置 Node.js 运行环境");
    }
    const launch = prepareServerLaunchPaths({
      resolvedRoot: resolved.root,
      nodeBin: nodeBinRaw,
      dataDir: dataDirRaw,
      isWindows: process.platform === "win32",
    });
    if (!fs.existsSync(launch.entryJs)) {
      throw new Error(`服务端入口不存在: ${launch.entryJs}`);
    }

    fs.mkdirSync(launch.dataDir, { recursive: true });
    const ignoredEnv = this.getIgnoredEnvOverrides(resolved);
    for (const warning of ignoredEnv.warnings) {
      appendDesktopLaunchLog(launch.dataDir, `startup warning: ${warning}`);
    }
    if (
      resolved.source === "bundled" &&
      !isPathInsideDir(nodeBinRaw, resolved.root, process.platform === "win32")
    ) {
      appendDesktopLaunchLog(
        launch.dataDir,
        `startup warning: bundled bin/node missing inside ${resolved.root}; falling back to system node ${nodeBinRaw}`,
      );
    }
    const logPath = daemonLogPath(launch.dataDir);
    const launchLog = desktopLaunchLogPath(launch.dataDir);
    let logStartOffset = 0;
    try {
      logStartOffset = fs.statSync(logPath).size;
    } catch {
      logStartOffset = 0;
    }

    const spawnOpts = resolveLocalServerSpawnOptions({
      env: this.env,
      launch,
      port,
      isWindows: process.platform === "win32",
      stripBundledEnvOverrides: resolved.source === "bundled" || this.isPackaged === true,
    });

    let nativeSpawner: WindowsHiddenProcessSpawner | null = null;
    if (typeof this.nativeProcessSpawner === "function") {
      nativeSpawner = this.nativeProcessSpawner;
      this.lastNativeSpawnerAvailable = true;
      this.lastNativeSpawnerError = null;
    } else if (this.nativeProcessSpawner !== null && process.platform === "win32") {
      const loaded = tryLoadWindowsProcessSpawner({
        resourceDir: this.resourceDir,
        exePath: this.execPath,
      });
      nativeSpawner = loaded.spawner;
      this.lastNativeSpawnerAvailable = Boolean(loaded.spawner);
      this.lastNativeSpawnerError = loaded.error ?? null;
      if (!nativeSpawner && loaded.error) {
        appendDesktopLaunchLog(
          launch.dataDir,
          `native hidden process spawner unavailable: ${loaded.error}`,
        );
      }
    }

    let child: ReturnType<typeof spawn> | null = null;
    let spawnedPid: number | null = null;
    let spawnMode = "node_spawn_detached";
    let exitInfo: { code: number | null; signal: string | null } | null = null;
    let spawnError: Error | null = null;

    if (nativeSpawner) {
      let nativeRes: { ok: boolean; pid?: number; err?: string };
      try {
        nativeRes = nativeSpawner({
          exePath: launch.nodeBin,
          args: [launch.entryJs],
          cwd: launch.root,
          env: spawnOpts.env,
          logPath,
        });
      } catch (err) {
        nativeRes = { ok: false, err: err instanceof Error ? err.message : String(err) };
      }
      if (
        nativeRes.ok &&
        typeof nativeRes.pid === "number" &&
        Number.isInteger(nativeRes.pid) &&
        nativeRes.pid > 0
      ) {
        spawnedPid = nativeRes.pid;
        spawnMode = "win32_native_create_no_window";
        appendDesktopLaunchLog(
          launch.dataDir,
          `spawning local server on :${port} (source=${resolved.source}, spawnMode=${spawnMode}, pid=${spawnedPid}, node=${launch.nodeBin}, entry=${launch.entryJs}, cwd=${launch.root})`,
        );
      } else {
        appendDesktopLaunchLog(
          launch.dataDir,
          `native hidden spawn failed (${nativeRes.err ?? "unknown"}), falling back to node_spawn_detached`,
        );
      }
    }

    if (spawnedPid === null) {
      let logFd: number | "ignore" = "ignore";
      try {
        logFd = fs.openSync(logPath, "a");
      } catch {
        logFd = "ignore";
      }

      appendDesktopLaunchLog(
        launch.dataDir,
        `spawning local server on :${port} (source=${resolved.source}, spawnMode=${spawnMode}, node=${launch.nodeBin}, entry=${launch.entryJs}, cwd=${launch.root}, detached=${spawnOpts.detached})`,
      );

      child = spawn(launch.nodeBin, [launch.entryJs], {
        cwd: launch.root,
        env: spawnOpts.env,
        detached: spawnOpts.detached,
        windowsHide: spawnOpts.windowsHide,
        stdio: ["ignore", logFd, logFd],
      });
      child.on("error", (err) => {
        spawnError = err;
      });
      child.on("exit", (code, signal) => {
        exitInfo = { code, signal };
      });
      child.unref();

      if (typeof logFd === "number") {
        try {
          fs.closeSync(logFd);
        } catch {}
      }
      spawnedPid = child.pid ?? null;
    }

    this.daemonPid = spawnedPid;
    this.managedServer = true;
    this.serverSource = resolved.source;
    this.lastSpawnMode = spawnMode;

    const killSpawnedChild = () => {
      if (!spawnedPid || exitInfo) return;
      if (process.platform === "win32") {
        spawnSync(
          resolveWindowsSystemBinary("taskkill.exe", this.env),
          ["/PID", String(spawnedPid), "/T", "/F"],
          { stdio: "ignore", windowsHide: true },
        );
      } else {
        try {
          process.kill(spawnedPid, "SIGTERM");
        } catch {}
      }
      this.daemonPid = null;
      this.managedServer = false;
    };

    let sawIncompatibleProbe: LocalServerProbeInfo | null = null;
    const deadline = Date.now() + startupTimeoutMs;
    while (Date.now() < deadline) {
      if (spawnError) {
        this.daemonPid = null;
        this.managedServer = false;
        throw new Error(`启动本机 GameStudio Server 失败: ${(spawnError as Error).message}`);
      }
      const probe = await this.probeFn(port);
      if (isProbeUsableForDesktop(probe)) {
        this.lastServerError = null;
        this.lastStaleServer = null;
        return true;
      }
      if (probe.probe === "healthy" && probe.corsAllowsElectron === false) {
        sawIncompatibleProbe = probe;
      }
      if (probe.probe === "port_occupied_by_other") {
        killSpawnedChild();
        throw new Error(`本地端口 ${port} 已被其他进程占用`);
      }
      if (exitInfo) {
        const tail = readLaunchFailureExcerpt(logPath, logStartOffset, 10);
        this.daemonPid = null;
        this.managedServer = false;
        if (sawIncompatibleProbe) {
          throw new Error(
            `旧版不兼容服务端 (v${sawIncompatibleProbe.serverVersion ?? "unknown"}) 仍占用端口 ${port}，未允许桌面端跨域访问（日志: ${logPath}）`,
          );
        }
        const statusDesc = `code=${(exitInfo as { code: number | null }).code}, signal=${(exitInfo as { signal: string | null }).signal}`;
        throw new Error(
          tail
            ? `本机服务端启动后立即退出（${statusDesc}）：${tail}（日志: ${logPath}）`
            : `本机服务端启动后立即退出（${statusDesc}），请查看日志: ${logPath} / ${launchLog}`,
        );
      }
      if (!child && spawnedPid && !isPidAlive(spawnedPid)) {
        const postExitProbe = await this.probeFn(port);
        if (isProbeUsableForDesktop(postExitProbe)) {
          this.lastServerError = null;
          this.lastStaleServer = null;
          return true;
        }
        if (postExitProbe.probe === "healthy" && postExitProbe.corsAllowsElectron === false) {
          this.daemonPid = null;
          this.managedServer = false;
          throw new Error(
            `旧版不兼容服务端 (v${postExitProbe.serverVersion ?? "unknown"}) 仍占用端口 ${port}，未允许桌面端跨域访问（日志: ${logPath}）`,
          );
        }
        let tail = readLaunchFailureExcerpt(logPath, logStartOffset, 10);
        if (!tail) {
          await sleep(50);
          tail = readLaunchFailureExcerpt(logPath, logStartOffset, 10);
        }
        this.daemonPid = null;
        this.managedServer = false;
        throw new Error(
          tail
            ? `本机服务端启动后立即退出（pid=${spawnedPid}）：${tail}（日志: ${logPath}）`
            : `本机服务端启动后立即退出（pid=${spawnedPid}），请查看日志: ${logPath} / ${launchLog}`,
        );
      }
      await sleep(120);
    }

    const finalProbe = await this.probeFn(port);
    if (isProbeUsableForDesktop(finalProbe)) {
      this.lastServerError = null;
      this.lastStaleServer = null;
      return true;
    }

    killSpawnedChild();

    if (finalProbe.probe === "healthy" && finalProbe.corsAllowsElectron === false) {
      throw new Error(
        `端口 ${port} 上运行着旧版不兼容服务端 (v${finalProbe.serverVersion ?? "unknown"})，未允许桌面端跨域访问（日志: ${logPath}）`,
      );
    }

    const tail = readLaunchFailureExcerpt(logPath, logStartOffset, 10);
    const tccHint =
      process.platform === "darwin" &&
      (isMacOsRemovableVolumePath(launch.dataDir) || isMacOsRemovableVolumePath(launch.root))
        ? "；若目录位于外置磁盘，请检查「系统设置 → 隐私与安全性 → 文件与文件夹 / 可移除宗卷」授权状态"
        : "";
    throw new Error(
      tail
        ? `等待本机服务端 (:${port}) 就绪超时：${tail}${tccHint}（日志: ${logPath}）`
        : `等待本机服务端 (:${port}) 就绪超时${tccHint}，请查看日志: ${logPath} / ${launchLog}`,
    );
  }

  async stopLocalServerBeforeDesktopUpdate(): Promise<{
    stopped: boolean;
    preservedLaunchAgent: boolean;
  }> {
    if (process.platform === "darwin" && !this.launchAgentDisabled()) {
      const uid = this.currentUidString();
      const launchAgentLoaded = uid ? this.isLaunchAgentLoaded(uid) : false;
      const distinctDataDir = this.getLaunchAgentDistinctDataDir();
      const devKeepLaunchAgent = this.devKeepLaunchAgentEnabled();
      if (
        shouldPreserveLaunchAgentOnMacUpdate({
          platform: process.platform,
          launchAgentLoaded,
          distinctDataDir,
          devKeepLaunchAgent,
        })
      ) {
        appendDesktopLaunchLog(
          this.getDataDir(),
          `preserving macOS LaunchAgent during desktop update (loaded=${launchAgentLoaded}, distinctDataDir=${distinctDataDir ?? "none"}, devKeep=${devKeepLaunchAgent})`,
        );
        return { stopped: false, preservedLaunchAgent: true };
      }
    }
    await this.stopDaemonServerGracefully();
    return { stopped: true, preservedLaunchAgent: false };
  }

  async stopDaemonServerGracefully(knownPid?: number | null): Promise<void> {
    const port = this.getPort();
    const dataDir = this.getDataDir();
    const ops = this.resolveProcessOps();
    const validKnownPid =
      typeof knownPid === "number" &&
      Number.isInteger(knownPid) &&
      knownPid > 0 &&
      knownPid !== process.pid &&
      knownPid !== process.ppid &&
      ops.isPidAlive(knownPid)
        ? knownPid
        : null;

    let targetPid: number | null = validKnownPid;
    if (!targetPid) {
      const recordedPids = this.collectRecordedPidsForPort(dataDir, port);
      const listening = ops.findListeningPids(port);
      for (const pid of listening) {
        const info = ops.inspectProcess(pid);
        if (
          classifyGameStudioServerProcess(info, {
            dataDir,
            recordedPids,
            probeConfirmedGameStudio: true,
          }).matched
        ) {
          targetPid = pid;
          break;
        }
      }
    }
    if (!targetPid) {
      targetPid =
        this.daemonPid ??
        readDaemonPidForPort(dataDir, port, ops.isPidAlive) ??
        readServerLockPidForPort(dataDir, port, ops.isPidAlive);
    }

    const stoppedPids = new Set<number>();
    if (targetPid && targetPid > 0 && targetPid !== process.pid && targetPid !== process.ppid) {
      const outcome = await ops.killProcess(targetPid, {
        force: false,
        allowElevationPrompt: false,
      });
      if (outcome.exited || !ops.isPidAlive(targetPid)) {
        stoppedPids.add(targetPid);
      }
      await this.waitForPortDown(port, 2500);
    }

    cleanupStaleServerPidAndLockFiles(dataDir, {
      expectedPort: port,
      stoppedPids,
      isPidAliveFn: ops.isPidAlive,
    });
    this.daemonPid = null;
    this.managedServer = false;
  }

  async ensureLocalServer(): Promise<{ started: boolean; runtimeInfo: DesktopRuntimeInfo }> {
    if (this.inFlightEnsure) {
      return this.inFlightEnsure;
    }
    const run = this.ensureLocalServerOnce().finally(() => {
      if (this.inFlightEnsure === run) {
        this.inFlightEnsure = null;
      }
    });
    this.inFlightEnsure = run;
    return run;
  }

  private async ensureLocalServerOnce(): Promise<{ started: boolean; runtimeInfo: DesktopRuntimeInfo }> {
    const port = this.getPort();
    const dataDir = this.getDataDir();
    const resolvedRoot = this.resolveRoot();
    const bundledFp = resolvedRoot ? readBundledRuntimeFingerprint(resolvedRoot.root) : null;
    const pendingUpgrade = hasPendingServerUpgradeMarker(dataDir, this.appVersion);
    const probeInfo = await this.probeFn(port);

    if (probeInfo.probe === "healthy") {
      const needsRestart =
        resolvedRoot !== null &&
        shouldRestartLocalServerForUpdate(probeInfo, this.appVersion, bundledFp, pendingUpgrade);
      if (!needsRestart && isProbeUsableForDesktop(probeInfo)) {
        if (this.daemonPid === null) {
          this.daemonPid = probeInfo.serverPid ?? findListeningGameStudioPid(port, dataDir, true);
        }
        if (this.serverSource === null) {
          this.serverSource = "already_running";
        }
        this.lastServerError = null;
        this.lastStaleServer = null;
        this.consecutiveReviveFailures = 0;
        return { started: false, runtimeInfo: await this.buildRuntimeInfo() };
      }
    }

    let started = false;
    await this.withSpawnLock(async () => {
      let skipLaunchAgent = false;
      let requireFreshSpawn = false;
      const recheck = await this.probeFn(port);
      if (recheck.probe === "healthy") {
        const pendingRecheck = hasPendingServerUpgradeMarker(dataDir, this.appVersion);
        const needsRestart =
          resolvedRoot !== null &&
          shouldRestartLocalServerForUpdate(recheck, this.appVersion, bundledFp, pendingRecheck);
        if (!needsRestart && isProbeUsableForDesktop(recheck)) {
          this.lastServerError = null;
          this.lastStaleServer = null;
          this.consecutiveReviveFailures = 0;
          started = false;
          return;
        }
        if (isServerVersionNewerThanApp(recheck.serverVersion, this.appVersion)) {
          if (recheck.corsAllowsElectron === false) {
            this.lastServerError = `端口 ${port} 上运行着更新版本服务端 (v${recheck.serverVersion}) 但未允许桌面端跨域访问，已拒绝自动降级替换，请升级桌面端或检查服务端 CORS 配置（日志: ${daemonLogPath(dataDir)}）`;
          }
          started = false;
          return;
        }
        requireFreshSpawn = true;
        appendDesktopLaunchLog(
          dataDir,
          `stopping stale local server v${recheck.serverVersion ?? "unknown"} (webBuildId=${recheck.webBuildId}, stale=${recheck.serverCodeStale}, corsOk=${String(recheck.corsAllowsElectron)}, migrations=${recheck.pendingMigrationsCount}, pendingUpgrade=${pendingRecheck}) on :${port} before launching v${this.appVersion}`,
        );
        const distinctLaunchAgentDataDir = this.getLaunchAgentDistinctDataDir();
        if (await this.tryRestartViaLaunchAgent(port)) {
          const after = await this.probeFn(port);
          const stillStale = shouldRestartLocalServerForUpdate(after, this.appVersion, bundledFp, false);
          const shouldBootout =
            !distinctLaunchAgentDataDir &&
            (!isProbeUsableForDesktop(after) || stillStale) &&
            !this.devKeepLaunchAgentEnabled() &&
            isServerVersionOlderThanApp(after.serverVersion, this.appVersion);
          if (!shouldBootout && isProbeUsableForDesktop(after)) {
            if (distinctLaunchAgentDataDir) {
              appendDesktopLaunchLog(
                dataDir,
                `keeping LaunchAgent server using distinct STUDIO_DATA_DIR (${distinctLaunchAgentDataDir}) on :${port}`,
              );
            }
            clearPendingServerUpgradeMarker(dataDir);
            this.daemonPid = after.serverPid ?? findListeningGameStudioPid(port, dataDir, true);
            this.managedServer = false;
            this.serverSource = "launch_agent";
            this.lastServerError = null;
            this.lastStaleServer = null;
            this.consecutiveReviveFailures = 0;
            started = true;
            return;
          }
          if (distinctLaunchAgentDataDir) {
            this.lastServerError = `LaunchAgent 指向独立数据目录 (${distinctLaunchAgentDataDir})，已拒绝自动 bootout 并回落到空内盘数据库 (${dataDir})`;
            appendDesktopLaunchLog(dataDir, this.lastServerError);
            started = false;
            return;
          }
          await this.tryBootoutLaunchAgent();
          skipLaunchAgent = true;
        } else if (distinctLaunchAgentDataDir) {
          if (isProbeUsableForDesktop(recheck)) {
            appendDesktopLaunchLog(
              dataDir,
              `keeping running LaunchAgent server using distinct STUDIO_DATA_DIR (${distinctLaunchAgentDataDir}) on :${port}`,
            );
            this.daemonPid = recheck.serverPid ?? findListeningGameStudioPid(port, dataDir, true);
            this.managedServer = false;
            this.serverSource = "launch_agent";
            this.lastServerError = null;
            this.lastStaleServer = null;
            this.consecutiveReviveFailures = 0;
            started = false;
            return;
          }
          this.lastServerError = `LaunchAgent 指向独立数据目录 (${distinctLaunchAgentDataDir}) 且当前不可用，已拒绝拉起空内盘数据库 (${dataDir})`;
          appendDesktopLaunchLog(dataDir, this.lastServerError);
          started = false;
          return;
        }
        const recovery = await this.recoverFromStaleServer(port, recheck, {
          allowElevationPrompt: false,
        });
        if (!recovery.ok) {
          this.lastStaleServer = recovery.staleServer;
          this.lastServerError = recovery.error;
          this.consecutiveReviveFailures += 1;
          appendDesktopLaunchLog(
            dataDir,
            `failed to stop stale server on :${port}: ${recovery.error ?? "unknown"}`,
          );
          started = false;
          return;
        }
      }

      this.userStoppedServer = false;

      if (!skipLaunchAgent && (await this.tryStartViaLaunchAgent(port))) {
        const distinctLaunchAgentDataDir = this.getLaunchAgentDistinctDataDir();
        const launched = await this.probeFn(port);
        const launchedStale =
          resolvedRoot !== null &&
          shouldRestartLocalServerForUpdate(launched, this.appVersion, bundledFp, false);
        const shouldBootout =
          !distinctLaunchAgentDataDir &&
          (!isProbeUsableForDesktop(launched) || launchedStale) &&
          !this.devKeepLaunchAgentEnabled() &&
          isServerVersionOlderThanApp(launched.serverVersion, this.appVersion);
        if (!shouldBootout && isProbeUsableForDesktop(launched)) {
          if (distinctLaunchAgentDataDir) {
            appendDesktopLaunchLog(
              dataDir,
              `keeping started LaunchAgent server using distinct STUDIO_DATA_DIR (${distinctLaunchAgentDataDir}) on :${port}`,
            );
          }
          clearPendingServerUpgradeMarker(dataDir);
          this.daemonPid = launched.serverPid ?? findListeningGameStudioPid(port, dataDir, true);
          this.managedServer = false;
          this.serverSource = "launch_agent";
          this.lastServerError = null;
          this.lastStaleServer = null;
          this.consecutiveReviveFailures = 0;
          appendDesktopLaunchLog(dataDir, `started local server via LaunchAgent on :${port}`);
          started = true;
          return;
        }
        if (distinctLaunchAgentDataDir) {
          this.lastServerError = `LaunchAgent 指向独立数据目录 (${distinctLaunchAgentDataDir})，已拒绝自动 bootout 并回落到空内盘数据库 (${dataDir})`;
          appendDesktopLaunchLog(dataDir, this.lastServerError);
          started = false;
          return;
        }
        await this.tryBootoutLaunchAgent();
        await this.recoverFromStaleServer(port, launched, { allowElevationPrompt: false });
      }

      const tryFallbackPorts = async (reason: string): Promise<boolean> => {
        if (this.isPortExplicitlyConfigured()) {
          return false;
        }
        appendDesktopLaunchLog(
          dataDir,
          `port :${port} unavailable (${reason}); scanning fallback ports ${port + 1}..${port + 20}`,
        );
        for (let offset = 1; offset <= 20; offset += 1) {
          const candidate = port + offset;
          if (candidate > 65535) break;
          const candProbe = await this.probeFn(candidate);
          if (isProbeUsableForDesktop(candProbe)) {
            this.activePort = candidate;
            this.daemonPid = candProbe.serverPid ?? findListeningGameStudioPid(candidate, dataDir, true);
            this.managedServer = false;
            this.serverSource = "already_running";
            this.lastServerError = null;
            this.lastStaleServer = null;
            this.consecutiveReviveFailures = 0;
            appendDesktopLaunchLog(
              dataDir,
              `fell back from :${port} to existing healthy server on :${candidate}`,
            );
            return true;
          }
          if (candProbe.probe !== "down") {
            continue;
          }
          try {
            const spawned = await this.spawnLocalServerOnPort(candidate, this.startupTimeoutMs, {
              requireFreshSpawn: false,
            });
            this.activePort = candidate;
            clearPendingServerUpgradeMarker(dataDir);
            this.lastServerError = null;
            this.lastStaleServer = null;
            this.consecutiveReviveFailures = 0;
            appendDesktopLaunchLog(
              dataDir,
              `fell back from :${port} to :${candidate} (started=${spawned})`,
            );
            return true;
          } catch (candErr) {
            const candMsg = candErr instanceof Error ? candErr.message : String(candErr);
            if (isPortBindFailureMessage(candMsg)) {
              continue;
            }
            throw candErr;
          }
        }
        return false;
      };

      try {
        if (recheck.probe === "port_occupied_by_other" && !this.isPortExplicitlyConfigured()) {
          const fellBack = await tryFallbackPorts(recheck.error ?? "port_occupied_by_other");
          if (fellBack) {
            started = true;
            return;
          }
        }
        cleanupStaleServerPidAndLockFiles(dataDir, {
          expectedPort: port,
          isPidAliveFn: this.resolveProcessOps().isPidAlive,
        });
        started = await this.spawnLocalServerOnPort(port, this.startupTimeoutMs, {
          requireFreshSpawn,
        });
        clearPendingServerUpgradeMarker(dataDir);
        this.lastServerError = null;
        this.lastStaleServer = null;
        this.consecutiveReviveFailures = 0;
        appendDesktopLaunchLog(dataDir, `local server ready on :${port} (started=${started})`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!requireFreshSpawn && !this.isPortExplicitlyConfigured() && isPortBindFailureMessage(msg)) {
          try {
            const fellBack = await tryFallbackPorts(msg);
            if (fellBack) {
              started = true;
              return;
            }
          } catch (fbErr) {
            const fbMsg = fbErr instanceof Error ? fbErr.message : String(fbErr);
            this.lastServerError = fbMsg;
            this.consecutiveReviveFailures += 1;
            appendDesktopLaunchLog(dataDir, `fallback port launch failed: ${fbMsg}`);
            started = false;
            return;
          }
        }
        this.lastServerError = msg;
        this.consecutiveReviveFailures += 1;
        appendDesktopLaunchLog(dataDir, `failed to start local server on :${port}: ${msg}`);
        started = false;
      }
    });

    return { started, runtimeInfo: await this.buildRuntimeInfo() };
  }

  async restartLocalServer(): Promise<DesktopRuntimeInfo> {
    return this.withSpawnLock(async () => {
      const port = this.getPort();
      const dataDir = this.getDataDir();
      const resolvedRoot = this.resolveRoot();
      const bundledFp = resolvedRoot ? readBundledRuntimeFingerprint(resolvedRoot.root) : null;
      this.userStoppedServer = false;

      try {
        const distinctLaunchAgentDataDir = this.getLaunchAgentDistinctDataDir();
        if (await this.tryRestartViaLaunchAgent(port)) {
          const recheck = await this.probeFn(port);
          const stillStale =
            resolvedRoot !== null &&
            shouldRestartLocalServerForUpdate(recheck, this.appVersion, bundledFp, false);
          const shouldBootout =
            !distinctLaunchAgentDataDir &&
            stillStale &&
            !this.devKeepLaunchAgentEnabled() &&
            isServerVersionOlderThanApp(recheck.serverVersion, this.appVersion);
          if (!shouldBootout) {
            if (distinctLaunchAgentDataDir) {
              appendDesktopLaunchLog(
                dataDir,
                `restarted LaunchAgent using distinct STUDIO_DATA_DIR (${distinctLaunchAgentDataDir}) without bootout`,
              );
            }
            clearPendingServerUpgradeMarker(dataDir);
            this.daemonPid = recheck.serverPid ?? findListeningGameStudioPid(port, dataDir);
            this.managedServer = false;
            this.serverSource = "launch_agent";
            this.lastServerError = null;
            this.lastStaleServer = null;
            this.consecutiveReviveFailures = 0;
            return await this.buildRuntimeInfo();
          }
          await this.tryBootoutLaunchAgent();
        } else if (distinctLaunchAgentDataDir) {
          throw new Error(
            `LaunchAgent 指向独立数据目录 (${distinctLaunchAgentDataDir})，已拒绝 bootout 并拉起第二个空数据库 (${dataDir})`,
          );
        }

        await this.stopDaemonServerGracefully();
        await this.spawnLocalServerOnPort(port, this.startupTimeoutMs, {
          requireFreshSpawn: true,
        });
        clearPendingServerUpgradeMarker(dataDir);
        this.lastServerError = null;
        this.lastStaleServer = null;
        this.consecutiveReviveFailures = 0;
        return await this.buildRuntimeInfo();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.lastServerError = msg;
        throw new Error(msg);
      }
    });
  }

  async stopStaleServerAndRetry(opts?: {
    pid?: number | null;
  }): Promise<{ started: boolean; runtimeInfo: DesktopRuntimeInfo }> {
    let started = false;
    await this.withSpawnLock(async () => {
      const port = this.getPort();
      const dataDir = this.getDataDir();
      const resolvedRoot = this.resolveRoot();
      const bundledFp = resolvedRoot ? readBundledRuntimeFingerprint(resolvedRoot.root) : null;
      const pendingUpgrade = hasPendingServerUpgradeMarker(dataDir, this.appVersion);
      this.userStoppedServer = false;

      const probe = await this.probeFn(port);
      if (probe.probe === "healthy") {
        const needsRestart =
          resolvedRoot !== null &&
          shouldRestartLocalServerForUpdate(probe, this.appVersion, bundledFp, pendingUpgrade);
        if (!needsRestart && isProbeUsableForDesktop(probe)) {
          this.lastServerError = null;
          this.lastStaleServer = null;
          this.consecutiveReviveFailures = 0;
          started = false;
          return;
        }
        const recovery = await this.recoverFromStaleServer(port, probe, {
          allowElevationPrompt: true,
          hintPid: opts?.pid ?? this.lastStaleServer?.pid ?? probe.serverPid ?? null,
        });
        if (!recovery.ok) {
          this.lastStaleServer = recovery.staleServer;
          this.lastServerError = recovery.error;
          this.consecutiveReviveFailures += 1;
          started = false;
          return;
        }
      }

      try {
        cleanupStaleServerPidAndLockFiles(dataDir, {
          expectedPort: port,
          isPidAliveFn: this.resolveProcessOps().isPidAlive,
        });
        started = await this.spawnLocalServerOnPort(port, this.startupTimeoutMs, {
          requireFreshSpawn: true,
        });
        clearPendingServerUpgradeMarker(dataDir);
        this.lastServerError = null;
        this.lastStaleServer = null;
        this.consecutiveReviveFailures = 0;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.lastServerError = msg;
        this.consecutiveReviveFailures += 1;
        appendDesktopLaunchLog(
          dataDir,
          `stopStaleServerAndRetry failed to launch server on :${port}: ${msg}`,
        );
        started = false;
      }
    });
    return { started, runtimeInfo: await this.buildRuntimeInfo() };
  }

  logStartupEnvironment(extra: {
    isPackaged: boolean;
    proxyForLocalServer?: string | null;
  }): void {
    const dataDir = this.getDataDir();
    const resolved = this.resolveRoot(extra.isPackaged);
    const nodeBin = resolved ? this.resolveNodeBin(resolved, extra.isPackaged) : null;
    const ignoredEnv = this.getIgnoredEnvOverrides(resolved, extra.isPackaged);
    let nativeStatus = "not_applicable";
    if (typeof this.nativeProcessSpawner === "function") {
      nativeStatus = "injected";
      this.lastNativeSpawnerAvailable = true;
      this.lastNativeSpawnerError = null;
    } else if (process.platform === "win32" && this.nativeProcessSpawner !== null) {
      const loaded = tryLoadWindowsProcessSpawner({
        resourceDir: this.resourceDir,
        exePath: this.execPath,
      });
      this.lastNativeSpawnerAvailable = Boolean(loaded.spawner);
      this.lastNativeSpawnerError = loaded.error ?? null;
      nativeStatus = loaded.spawner
        ? `ok(${loaded.addonPath})`
        : `unavailable(${loaded.error ?? "unknown"})`;
    }
    appendDesktopLaunchLog(
      dataDir,
      `startup env: version=${this.appVersion}, platform=${process.platform}/${process.arch}, packaged=${extra.isPackaged}, port=${this.getPort()}, exe=${this.execPath}, resourceDir=${this.resourceDir ?? "null"}, resolvedRoot=${resolved?.root ?? "null"} (${resolved?.source ?? "none"}), nodeBin=${nodeBin ?? "null"}, webDistDir=${this.webDistDir ?? "null"}, dataDir=${dataDir}, nativeSpawner=${nativeStatus}, proxy=${extra.proxyForLocalServer ?? "unknown"}`,
    );
    for (const warning of ignoredEnv.warnings) {
      appendDesktopLaunchLog(dataDir, `startup warning: ${warning}`);
    }
  }

  async collectDiagnostics(extra: {
    isPackaged: boolean;
    electronVersion?: string;
    chromeVersion?: string;
    proxyForLocalServer?: string | null;
  }): Promise<DesktopDiagnosticsInfo> {
    const port = this.getPort();
    const dataDir = this.getDataDir();
    const resolved = this.resolveRoot(extra.isPackaged);
    const nodeBin = resolved ? this.resolveNodeBin(resolved, extra.isPackaged) : null;
    const ignoredEnv = this.getIgnoredEnvOverrides(resolved, extra.isPackaged);
    let probe = await this.probeFn(port, { connectMs: 1000, readMs: 2500 });
    if (
      probe.probe === "port_occupied_by_other" &&
      probe.error === "Timed out reading /healthz"
    ) {
      probe = await this.probeFn(port, { connectMs: 1000, readMs: 3000 });
    }
    if (this.lastNativeSpawnerAvailable === null && process.platform === "win32" && this.nativeProcessSpawner !== null) {
      const loaded = tryLoadWindowsProcessSpawner({
        resourceDir: this.resourceDir,
        exePath: this.execPath,
      });
      this.lastNativeSpawnerAvailable = Boolean(loaded.spawner);
      this.lastNativeSpawnerError = loaded.error ?? null;
    }
    const usable = isProbeUsableForDesktop(probe) && !this.lastServerError;
    let staleServer = this.lastStaleServer;
    if (!staleServer && probe.probe === "healthy" && probe.corsAllowsElectron === false) {
      const ops = this.resolveProcessOps();
      const recordedPids = this.collectRecordedPidsForPort(dataDir, port);
      const listening = ops.findListeningPids(port);
      const pid = listening[0] ?? probe.serverPid ?? null;
      if (pid) {
        const info = ops.inspectProcess(pid);
        const match = classifyGameStudioServerProcess(info, {
          dataDir,
          recordedPids,
          probeConfirmedGameStudio: probe.isGameStudioHealthz !== false,
        });
        staleServer = {
          port,
          serverVersion: probe.serverVersion,
          pid,
          imageName: info.imageName,
          executablePath: info.executablePath,
          commandLine: info.commandLine,
          matchedSignature: match.matched,
          matchReason: match.reason,
          accessDenied: Boolean(info.accessDenied),
          requiresElevation: Boolean(info.accessDenied),
          stopAttempted: false,
          stopError: null,
        };
      }
    }
    const logPath = daemonLogPath(dataDir);
    const launchPath = desktopLaunchLogPath(dataDir);
    return {
      appVersion: this.appVersion,
      platform: process.platform,
      arch: process.arch,
      electronVersion: extra.electronVersion ?? (process.versions.electron || ""),
      chromeVersion: extra.chromeVersion ?? (process.versions.chrome || ""),
      nodeVersion: process.versions.node || "",
      isPackaged: extra.isPackaged,
      execPath: this.execPath,
      resourceDir: this.resourceDir,
      resolvedStudioRoot: resolved?.root ?? null,
      resolvedStudioSource: resolved?.source ?? null,
      nodeBin,
      ...(ignoredEnv.warnings.length > 0 ? { envOverrideWarnings: ignoredEnv.warnings } : {}),
      webDistDir: this.webDistDir,
      dataDir,
      serverUrl: `http://127.0.0.1:${port}`,
      activePort: port,
      managedServer: this.managedServer,
      localServerRunning: usable,
      canLaunchLocalServer: resolved !== null || this.launchAgentHasValidPlist(),
      serverSource: this.serverSource,
      spawnMode: this.lastSpawnMode,
      nativeSpawnerAvailable: this.lastNativeSpawnerAvailable,
      nativeSpawnerError: this.lastNativeSpawnerError,
      proxyForLocalServer: extra.proxyForLocalServer ?? null,
      probe: {
        probe: probe.probe,
        serverVersion: probe.serverVersion,
        serverPid: probe.serverPid ?? null,
        corsAllowsElectron: probe.corsAllowsElectron ?? null,
        error: probe.error ?? null,
      },
      staleServer,
      lastServerError: this.lastServerError,
      serverLogPath: logPath,
      launchLogPath: launchPath,
      launchLogTail: readLogLinesTail(launchPath, 30),
      serverLogTail: readLogLinesTail(logPath, 40),
    };
  }

  async buildRuntimeInfo(): Promise<DesktopRuntimeInfo> {
    const port = this.getPort();
    const dataDir = this.getDataDir();
    const probe = await this.probeFn(port);
    const usable = isProbeUsableForDesktop(probe) && !this.lastServerError;
    const canLaunch = this.resolveRoot() !== null || this.launchAgentHasValidPlist();
    const bundlePath = resolveCurrentAppBundlePath(this.execPath);
    const incompatibleError =
      probe.probe === "healthy" &&
      probe.corsAllowsElectron === false &&
      !this.lastServerError &&
      this.inFlightEnsure === null
        ? `端口 ${port} 上运行着旧版不兼容服务端（v${probe.serverVersion ?? "unknown"}${probe.serverPid ? `, PID=${probe.serverPid}` : ""}），未允许桌面端跨域访问，请点击「结束旧服务并重试」或结束旧 node.exe 进程后重试（日志: ${daemonLogPath(dataDir)}）`
        : null;
    return {
      serverUrl: `http://127.0.0.1:${port}`,
      managedServer: this.managedServer,
      appVersion: this.appVersion,
      localServerAvailable: usable,
      localServerRunning: usable,
      canLaunchLocalServer: canLaunch,
      serverSource: this.serverSource,
      lastServerError: this.lastServerError ?? incompatibleError,
      serverLogPath: daemonLogPath(dataDir),
      launchLogPath: desktopLaunchLogPath(dataDir),
      corsAllowsElectron: probe.corsAllowsElectron ?? null,
      serverVersion: probe.serverVersion,
      serverPid: probe.serverPid ?? this.daemonPid,
      spawnMode: this.lastSpawnMode,
      activePort: port,
      staleServer: this.lastStaleServer,
      installDirWritable: isInstallDirWritable(bundlePath),
      installBundlePath: bundlePath,
    };
  }

  startWatchdog(onRecovered: (port: number) => void, intervalMs = 5000): void {
    this.stopWatchdog();
    this.consecutiveDown = 0;
    this.consecutiveReviveFailures = 0;
    this.watchdogTimer = setInterval(() => {
      if (this.watchdogRunning) return;
      this.watchdogRunning = true;
      void (async () => {
        try {
          const port = this.getPort();
          const probe = await this.probeFn(port);
          const listening =
            isProbeUsableForDesktop(probe) ||
            (probe.probe === "healthy" &&
              isServerVersionNewerThanApp(probe.serverVersion, this.appVersion));
          if (listening) {
            this.consecutiveDown = 0;
            this.consecutiveReviveFailures = 0;
            return;
          }
          this.consecutiveDown += 1;
          const backoffSecs = Math.min(
            120,
            15 * Math.pow(2, Math.max(0, this.consecutiveReviveFailures)),
          );
          const secsSinceLast =
            this.lastReviveAttemptMs === null
              ? null
              : Math.floor((Date.now() - this.lastReviveAttemptMs) / 1000);
          if (
            shouldAttemptServerReviveWithUpdate({
              isListening: listening,
              consecutiveDown: this.consecutiveDown,
              userStopped: this.userStoppedServer,
              isUpdating: this.updating,
              secsSinceLastAttempt:
                secsSinceLast === null
                  ? null
                  : secsSinceLast >= backoffSecs
                    ? secsSinceLast
                    : 0,
            })
          ) {
            this.lastReviveAttemptMs = Date.now();
            const res = await this.ensureLocalServer();
            if (res.started) {
              this.consecutiveDown = 0;
              this.consecutiveReviveFailures = 0;
              onRecovered(port);
            }
          }
        } catch {
          // ignore watchdog tick errors
        } finally {
          this.watchdogRunning = false;
        }
      })();
    }, intervalMs);
    this.watchdogTimer.unref?.();
  }

  stopWatchdog(): void {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }
}
