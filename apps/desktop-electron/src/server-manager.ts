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
  findNodeBinaryForRoot,
  getEnvCaseInsensitive,
  isInstallDirWritable,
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
  type BundledRuntimeFingerprint,
  type PreparedServerLaunchPaths,
  type ResolvedServerRoot,
} from "./paths.js";
import { isPidAlive } from "./single-instance.js";
import {
  tryLoadWindowsProcessSpawner,
  type WindowsHiddenProcessSpawner,
} from "./unity-surface.js";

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
  error?: string | null;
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
          legacyDataDirExists: fs.existsSync(LEGACY_LOCAL_DATA_DIR),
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
              });
              return;
            }
          } catch {
            // check literal fallback below
          }
          if (body.includes('"status":"ok"') || body.includes('"status": "ok"')) {
            finish({
              ...emptyProbe("healthy"),
              corsAllowsElectron,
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
      foreignAddr === "0.0.0.0:0" ||
      foreignAddr === "[::]:0";
    if (!isListening) continue;
    const pid = Number.parseInt(cols[4]!, 10);
    if (Number.isInteger(pid) && pid > 0 && !pids.includes(pid)) {
      pids.push(pid);
    }
  }
  return pids;
}

function readServerLockPidForPort(dataDir: string, expectedPort: number): number | null {
  let raw: string;
  try {
    raw = fs.readFileSync(path.join(dataDir, "server.lock"), "utf8").trim();
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const val = JSON.parse(raw) as { pid?: unknown; port?: unknown };
    if (typeof val.port === "number" && val.port !== expectedPort) return null;
    if (typeof val.pid === "number" && Number.isInteger(val.pid) && isPidAlive(val.pid)) {
      return val.pid;
    }
  } catch {
    return null;
  }
  return null;
}

function readDaemonPidForPort(dataDir: string, expectedPort: number): number | null {
  let raw: string;
  try {
    raw = fs.readFileSync(pidFilePath(dataDir), "utf8").trim();
  } catch {
    return null;
  }
  if (!raw) return null;
  let pid: number | null = null;
  if (raw.startsWith("{")) {
    try {
      const val = JSON.parse(raw) as { pid?: unknown; port?: unknown };
      if (typeof val.port === "number" && val.port !== expectedPort) return null;
      if (typeof val.pid === "number" && Number.isInteger(val.pid)) pid = val.pid;
    } catch {
      return null;
    }
  } else if (expectedPort === DEFAULT_PORT && /^\d+$/.test(raw)) {
    pid = Number.parseInt(raw, 10);
  }
  if (pid && isPidAlive(pid)) return pid;
  return null;
}

function getWindowsProcessImageName(pid: number): string | null {
  if (process.platform !== "win32" || !Number.isInteger(pid) || pid <= 0) {
    return null;
  }
  const res = spawnSync(
    "tasklist",
    ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"],
    { encoding: "utf8", windowsHide: true, timeout: 5000 },
  );
  if (res.status !== 0 || !res.stdout) return null;
  const line = res.stdout.trim().split(/\r?\n/)[0] ?? "";
  const match = /^"([^"]+)"/.exec(line);
  return match?.[1]?.trim() || null;
}

export function describeListeningPid(pid: number | null | undefined): string {
  if (!pid || !Number.isInteger(pid) || pid <= 0) {
    return "未知 PID";
  }
  if (process.platform === "win32") {
    const image = getWindowsProcessImageName(pid);
    const res = spawnSync(
      "powershell",
      [
        "-NoProfile",
        "-NonInteractive",
        "-WindowStyle",
        "Hidden",
        "-Command",
        `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -ErrorAction SilentlyContinue).CommandLine`,
      ],
      { encoding: "utf8", windowsHide: true, timeout: 5000 },
    );
    const cmd = res.status === 0 ? (res.stdout || "").trim().slice(0, 180) : "";
    return [`PID=${pid}`, image || null, cmd || null].filter(Boolean).join(", ");
  }
  const res = spawnSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" });
  const cmd = res.status === 0 ? (res.stdout || "").trim().slice(0, 180) : "";
  return cmd ? `PID=${pid}, ${cmd}` : `PID=${pid}`;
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

function isGameStudioPid(pid: number, trustHealthyNode = false): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (process.platform === "win32") {
    const res = spawnSync(
      "powershell",
      [
        "-NoProfile",
        "-NonInteractive",
        "-WindowStyle",
        "Hidden",
        "-Command",
        `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -ErrorAction SilentlyContinue).CommandLine`,
      ],
      { encoding: "utf8", windowsHide: true, timeout: 8000 },
    );
    const cmd = res.status === 0 ? (res.stdout || "").trim() : "";
    if (cmd && matchesGameStudioCommand(cmd, trustHealthyNode)) {
      return true;
    }
    if (trustHealthyNode) {
      const image = getWindowsProcessImageName(pid)?.toLowerCase() ?? "";
      return image === "node.exe" || image === "node";
    }
    return false;
  }
  const res = spawnSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" });
  if (res.status !== 0) return false;
  return matchesGameStudioCommand(res.stdout || "", trustHealthyNode);
}

export function findListeningGameStudioPid(
  port: number,
  dataDir: string,
  trustHealthyListener = false,
): number | null {
  if (process.platform === "win32") {
    const recorded = readDaemonPidForPort(dataDir, port);
    const locked = readServerLockPidForPort(dataDir, port);
    const res = spawnSync("netstat", ["-ano"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 8000,
    });
    if (res.status === 0) {
      const pids = parseWindowsNetstatListeningPids(res.stdout || "", port);
      for (const pid of pids) {
        if (recorded === pid || locked === pid || isGameStudioPid(pid, trustHealthyListener)) {
          return pid;
        }
      }
    }
    const psRes = spawnSync(
      "powershell",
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
        const pid = Number.parseInt(line.trim(), 10);
        if (
          Number.isInteger(pid) &&
          pid > 0 &&
          (recorded === pid || locked === pid || isGameStudioPid(pid, trustHealthyListener))
        ) {
          return pid;
        }
      }
    }
    return recorded ?? locked;
  }

  const res = spawnSync("lsof", ["-nP", `-tiTCP:${port}`, "-sTCP:LISTEN"], {
    encoding: "utf8",
  });
  if (res.status !== 0 || !res.stdout) return null;
  for (const line of res.stdout.split(/\r?\n/)) {
    const pid = Number.parseInt(line.trim(), 10);
    if (Number.isInteger(pid) && pid > 0 && isGameStudioPid(pid, trustHealthyListener)) {
      return pid;
    }
  }
  return null;
}

export interface ServerManagerOptions {
  appVersion: string;
  resourceDir?: string | null;
  dataDir?: string | null;
  webDistDir?: string | null;
  env?: NodeJS.ProcessEnv;
  execPath?: string;
  cwd?: string;
  startupTimeoutMs?: number;
  probeFn?: (port: number) => Promise<LocalServerProbeInfo>;
  nativeProcessSpawner?: WindowsHiddenProcessSpawner | null;
}

export class ServerManager {
  private readonly appVersion: string;
  private readonly resourceDir: string | null;
  private readonly explicitDataDir: string | null;
  private readonly webDistDir: string | null;
  private readonly env: NodeJS.ProcessEnv;
  private readonly execPath: string;
  private readonly cwd: string;
  private readonly startupTimeoutMs: number;
  private readonly probeFn: (port: number) => Promise<LocalServerProbeInfo>;
  private readonly nativeProcessSpawner: WindowsHiddenProcessSpawner | null | undefined;

  private activePort: number | null = null;
  private daemonPid: number | null = null;
  private managedServer = false;
  private userStoppedServer = false;
  private updating = false;
  private lastServerError: string | null = null;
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
    this.startupTimeoutMs =
      opts.startupTimeoutMs ?? (process.platform === "win32" ? 30_000 : 15_000);
    this.probeFn = opts.probeFn ?? probeLocalServerInfo;
    this.nativeProcessSpawner = opts.nativeProcessSpawner;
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

  private resolveRoot(): ResolvedServerRoot | null {
    return resolveStudioRoot({
      resourceDir: this.resourceDir,
      cwd: this.cwd,
      exePath: this.execPath,
      env: this.env,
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
      if ((await this.probeFn(port)).probe === "healthy") return true;
      await sleep(120);
    }
    return (await this.probeFn(port)).probe === "healthy";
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

  async tryBootoutLaunchAgent(): Promise<void> {
    if (
      process.platform !== "darwin" ||
      this.getPort() !== DEFAULT_PORT ||
      this.launchAgentDisabled() ||
      this.devKeepLaunchAgentEnabled()
    ) {
      return;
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
      if (opts?.requireFreshSpawn) {
        const logPath = daemonLogPath(this.getDataDir());
        const holderPid =
          initial.serverPid ?? findListeningGameStudioPid(port, this.getDataDir(), true);
        const holderDesc = holderPid ? `（${describeListeningPid(holderPid)}）` : "";
        throw new Error(
          `旧版服务端 (v${initial.serverVersion ?? "unknown"}) 未能停止并仍占用端口 ${port}${holderDesc}，请检查并结束残留 node 进程（必要时以管理员权限）后重试（日志: ${logPath}）`,
        );
      }
      this.daemonPid = initial.serverPid ?? findListeningGameStudioPid(port, this.getDataDir(), true);
      this.managedServer = false;
      this.serverSource = "already_running";
      this.lastServerError = null;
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
    const nodeBinRaw = findNodeBinaryForRoot(resolved.root, this.env);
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

    const deadline = Date.now() + startupTimeoutMs;
    while (Date.now() < deadline) {
      if (spawnError) {
        this.daemonPid = null;
        this.managedServer = false;
        throw new Error(`启动本机 GameStudio Server 失败: ${(spawnError as Error).message}`);
      }
      const probe = await this.probeFn(port);
      if (probe.probe === "healthy") {
        this.lastServerError = null;
        return true;
      }
      if (probe.probe === "port_occupied_by_other") {
        if (spawnedPid) {
          if (process.platform === "win32") {
            spawnSync("taskkill", ["/PID", String(spawnedPid), "/T", "/F"], {
              stdio: "ignore",
              windowsHide: true,
            });
          } else {
            try {
              process.kill(spawnedPid, "SIGTERM");
            } catch {}
          }
        }
        this.daemonPid = null;
        this.managedServer = false;
        throw new Error(`本地端口 ${port} 已被其他进程占用`);
      }
      if (exitInfo) {
        const tail = readLaunchFailureExcerpt(logPath, logStartOffset, 10);
        this.daemonPid = null;
        this.managedServer = false;
        const statusDesc = `code=${(exitInfo as { code: number | null }).code}, signal=${(exitInfo as { signal: string | null }).signal}`;
        throw new Error(
          tail
            ? `本机服务端启动后立即退出（${statusDesc}）：${tail}（日志: ${logPath}）`
            : `本机服务端启动后立即退出（${statusDesc}），请查看日志: ${logPath} / ${launchLog}`,
        );
      }
      if (!child && spawnedPid && !isPidAlive(spawnedPid)) {
        if ((await this.probeFn(port)).probe === "healthy") {
          this.lastServerError = null;
          return true;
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

    if ((await this.probeFn(port)).probe === "healthy") {
      this.lastServerError = null;
      return true;
    }

    if (spawnedPid && !exitInfo) {
      if (process.platform === "win32") {
        spawnSync("taskkill", ["/PID", String(spawnedPid), "/T", "/F"], {
          stdio: "ignore",
          windowsHide: true,
        });
      } else {
        try {
          process.kill(spawnedPid, "SIGTERM");
        } catch {}
      }
      this.daemonPid = null;
      this.managedServer = false;
    }

    const tail = readLaunchFailureExcerpt(logPath, logStartOffset, 10);
    throw new Error(
      tail
        ? `等待本机服务端 (:${port}) 就绪超时：${tail}（日志: ${logPath}）`
        : `等待本机服务端 (:${port}) 就绪超时，请查看日志: ${logPath} / ${launchLog}`,
    );
  }

  async stopDaemonServerGracefully(knownPid?: number | null): Promise<void> {
    const port = this.getPort();
    const dataDir = this.getDataDir();
    const validKnownPid =
      typeof knownPid === "number" &&
      Number.isInteger(knownPid) &&
      knownPid > 0 &&
      knownPid !== process.pid &&
      isPidAlive(knownPid)
        ? knownPid
        : null;
    const targetPid =
      validKnownPid ??
      findListeningGameStudioPid(port, dataDir, true) ??
      this.daemonPid ??
      readDaemonPidForPort(dataDir, port) ??
      readServerLockPidForPort(dataDir, port);

    if (targetPid && targetPid > 0 && targetPid !== process.pid) {
      if (process.platform === "win32") {
        const softKill = spawnSync("taskkill", ["/PID", String(targetPid), "/T"], {
          stdio: "ignore",
          windowsHide: true,
        });
        if (softKill.status === 0) {
          const deadline = Date.now() + 4000;
          while (Date.now() < deadline) {
            if (!isPidAlive(targetPid) && (await this.probeFn(port)).probe !== "healthy") break;
            await sleep(120);
          }
        }
        if (isPidAlive(targetPid) || (await this.probeFn(port)).probe === "healthy") {
          spawnSync("taskkill", ["/PID", String(targetPid), "/T", "/F"], {
            stdio: "ignore",
            windowsHide: true,
          });
          const killDeadline = Date.now() + 3000;
          while (Date.now() < killDeadline) {
            if (!isPidAlive(targetPid) && (await this.probeFn(port)).probe !== "healthy") break;
            await sleep(80);
          }
        }
        if (isPidAlive(targetPid) || (await this.probeFn(port)).probe === "healthy") {
          try {
            process.kill(targetPid, "SIGKILL");
          } catch {}
          spawnSync(
            "powershell",
            [
              "-NoProfile",
              "-NonInteractive",
              "-WindowStyle",
              "Hidden",
              "-Command",
              `Stop-Process -Id ${targetPid} -Force -ErrorAction SilentlyContinue`,
            ],
            { stdio: "ignore", windowsHide: true, timeout: 5000 },
          );
          const fallbackDeadline = Date.now() + 1500;
          while (Date.now() < fallbackDeadline) {
            if (!isPidAlive(targetPid) && (await this.probeFn(port)).probe !== "healthy") break;
            await sleep(80);
          }
        }
      } else {
        try {
          process.kill(targetPid, "SIGTERM");
        } catch {}
        const deadline = Date.now() + 8000;
        while (Date.now() < deadline) {
          if (!isPidAlive(targetPid) && (await this.probeFn(port)).probe !== "healthy") break;
          await sleep(120);
        }
        if (isPidAlive(targetPid)) {
          try {
            process.kill(targetPid, "SIGKILL");
          } catch {}
          const killDeadline = Date.now() + 600;
          while (Date.now() < killDeadline && isPidAlive(targetPid)) {
            await sleep(60);
          }
        }
      }
    }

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
          this.consecutiveReviveFailures = 0;
          started = false;
          return;
        }
        requireFreshSpawn = true;
        appendDesktopLaunchLog(
          dataDir,
          `stopping stale local server v${recheck.serverVersion ?? "unknown"} (webBuildId=${recheck.webBuildId}, stale=${recheck.serverCodeStale}, corsOk=${String(recheck.corsAllowsElectron)}, migrations=${recheck.pendingMigrationsCount}, pendingUpgrade=${pendingRecheck}) on :${port} before launching v${this.appVersion}`,
        );
        if (await this.tryRestartViaLaunchAgent(port)) {
          const after = await this.probeFn(port);
          const stillStale = shouldRestartLocalServerForUpdate(after, this.appVersion, bundledFp, false);
          const shouldBootout =
            stillStale &&
            !this.devKeepLaunchAgentEnabled() &&
            isServerVersionOlderThanApp(after.serverVersion, this.appVersion);
          if (!shouldBootout) {
            clearPendingServerUpgradeMarker(dataDir);
            this.daemonPid = after.serverPid ?? findListeningGameStudioPid(port, dataDir, true);
            this.managedServer = false;
            this.serverSource = "launch_agent";
            this.lastServerError = null;
            this.consecutiveReviveFailures = 0;
            started = true;
            return;
          }
          await this.tryBootoutLaunchAgent();
          skipLaunchAgent = true;
        }
        await this.stopDaemonServerGracefully(recheck.serverPid);
      }

      this.userStoppedServer = false;

      if (!skipLaunchAgent && (await this.tryStartViaLaunchAgent(port))) {
        const launched = await this.probeFn(port);
        const launchedStale =
          resolvedRoot !== null &&
          shouldRestartLocalServerForUpdate(launched, this.appVersion, bundledFp, false);
        const shouldBootout =
          launchedStale &&
          !this.devKeepLaunchAgentEnabled() &&
          isServerVersionOlderThanApp(launched.serverVersion, this.appVersion);
        if (!shouldBootout) {
          clearPendingServerUpgradeMarker(dataDir);
          this.daemonPid = launched.serverPid ?? findListeningGameStudioPid(port, dataDir, true);
          this.managedServer = false;
          this.serverSource = "launch_agent";
          this.lastServerError = null;
          this.consecutiveReviveFailures = 0;
          appendDesktopLaunchLog(dataDir, `started local server via LaunchAgent on :${port}`);
          started = true;
          return;
        }
        await this.tryBootoutLaunchAgent();
        await this.stopDaemonServerGracefully(launched.serverPid);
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
        started = await this.spawnLocalServerOnPort(port, this.startupTimeoutMs, {
          requireFreshSpawn,
        });
        clearPendingServerUpgradeMarker(dataDir);
        this.lastServerError = null;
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
        if (await this.tryRestartViaLaunchAgent(port)) {
          const recheck = await this.probeFn(port);
          const stillStale =
            resolvedRoot !== null &&
            shouldRestartLocalServerForUpdate(recheck, this.appVersion, bundledFp, false);
          const shouldBootout =
            stillStale &&
            !this.devKeepLaunchAgentEnabled() &&
            isServerVersionOlderThanApp(recheck.serverVersion, this.appVersion);
          if (!shouldBootout) {
            clearPendingServerUpgradeMarker(dataDir);
            this.daemonPid = recheck.serverPid ?? findListeningGameStudioPid(port, dataDir);
            this.managedServer = false;
            this.serverSource = "launch_agent";
            this.lastServerError = null;
            this.consecutiveReviveFailures = 0;
            return await this.buildRuntimeInfo();
          }
          await this.tryBootoutLaunchAgent();
        }

        await this.stopDaemonServerGracefully();
        await this.spawnLocalServerOnPort(port, this.startupTimeoutMs, {
          requireFreshSpawn: true,
        });
        clearPendingServerUpgradeMarker(dataDir);
        this.lastServerError = null;
        this.consecutiveReviveFailures = 0;
        return await this.buildRuntimeInfo();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.lastServerError = msg;
        throw new Error(msg);
      }
    });
  }

  logStartupEnvironment(extra: {
    isPackaged: boolean;
    proxyForLocalServer?: string | null;
  }): void {
    const dataDir = this.getDataDir();
    const resolved = this.resolveRoot();
    const nodeBin = resolved ? findNodeBinaryForRoot(resolved.root, this.env) : null;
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
  }

  async collectDiagnostics(extra: {
    isPackaged: boolean;
    electronVersion?: string;
    chromeVersion?: string;
    proxyForLocalServer?: string | null;
  }): Promise<DesktopDiagnosticsInfo> {
    const port = this.getPort();
    const dataDir = this.getDataDir();
    const resolved = this.resolveRoot();
    const nodeBin = resolved ? findNodeBinaryForRoot(resolved.root, this.env) : null;
    const probe = await this.probeFn(port);
    if (this.lastNativeSpawnerAvailable === null && process.platform === "win32" && this.nativeProcessSpawner !== null) {
      const loaded = tryLoadWindowsProcessSpawner({
        resourceDir: this.resourceDir,
        exePath: this.execPath,
      });
      this.lastNativeSpawnerAvailable = Boolean(loaded.spawner);
      this.lastNativeSpawnerError = loaded.error ?? null;
    }
    const usable = isProbeUsableForDesktop(probe) && !this.lastServerError;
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
      probe.probe === "healthy" && probe.corsAllowsElectron === false && !this.lastServerError
        ? `端口 ${port} 上运行着旧版不兼容服务端（v${probe.serverVersion ?? "unknown"}${probe.serverPid ? `, PID=${probe.serverPid}` : ""}），未允许桌面端跨域访问，请点击重试或结束旧 node.exe 进程后重试（日志: ${daemonLogPath(dataDir)}）`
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
          const listening = (await this.probeFn(port)).probe === "healthy";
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
