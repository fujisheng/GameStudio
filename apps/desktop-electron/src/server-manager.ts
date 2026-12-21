import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {
  DEFAULT_PORT,
  LAUNCH_AGENT_LABEL,
  LEGACY_LOCAL_DATA_DIR,
  type DesktopRuntimeInfo,
} from "./contracts.js";
import {
  buildEnrichedPathWith,
  compareSemverTuples,
  daemonLogPath,
  desktopLaunchLogPath,
  findNodeBinaryForRoot,
  isInstallDirWritable,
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
  type ResolvedServerRoot,
} from "./paths.js";
import { isPidAlive } from "./single-instance.js";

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
          Connection: "close",
          Accept: "application/json",
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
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
            finish(emptyProbe("port_occupied_by_other"));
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
              });
              return;
            }
          } catch {
            // check literal fallback below
          }
          if (body.includes('"status":"ok"') || body.includes('"status": "ok"')) {
            finish(emptyProbe("healthy"));
            return;
          }
          finish(emptyProbe("port_occupied_by_other"));
        });
        res.on("error", () => finish(emptyProbe("port_occupied_by_other")));
      },
    );

    const connectTimer = setTimeout(() => {
      req.destroy();
      finish(emptyProbe(connected ? "port_occupied_by_other" : "down"));
    }, connectMs + readMs);

    const readTimer = setTimeout(() => {
      if (connected) {
        req.destroy();
        finish(emptyProbe("port_occupied_by_other"));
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
        finish(emptyProbe("down"));
      } else {
        finish(emptyProbe(connected ? "port_occupied_by_other" : "down"));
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
    if (cols[3]!.toUpperCase() !== "LISTENING") continue;
    const pid = Number.parseInt(cols[4]!, 10);
    if (Number.isInteger(pid) && pid > 0 && !pids.includes(pid)) {
      pids.push(pid);
    }
  }
  return pids;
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

function isGameStudioPid(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (process.platform === "win32") {
    const res = spawnSync(
      "powershell",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
      ],
      { encoding: "utf8", windowsHide: true },
    );
    if (res.status !== 0) return false;
    const cmd = (res.stdout || "").toLowerCase();
    return (
      cmd.includes("apps\\server\\dist\\index.js") ||
      cmd.includes("apps/server/dist/index.js") ||
      cmd.includes("gamestudio")
    );
  }
  const res = spawnSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" });
  if (res.status !== 0) return false;
  const cmd = (res.stdout || "").toLowerCase();
  return cmd.includes("apps/server/dist/index.js") || cmd.includes("gamestudio");
}

export function findListeningGameStudioPid(port: number, dataDir: string): number | null {
  if (process.platform === "win32") {
    const res = spawnSync("netstat", ["-ano", "-p", "TCP"], {
      encoding: "utf8",
      windowsHide: true,
    });
    if (res.status === 0) {
      const pids = parseWindowsNetstatListeningPids(res.stdout || "", port);
      const recorded = readDaemonPidForPort(dataDir, port);
      for (const pid of pids) {
        if (recorded === pid || isGameStudioPid(pid)) return pid;
      }
    }
    return readDaemonPidForPort(dataDir, port);
  }

  const res = spawnSync("lsof", ["-nP", `-tiTCP:${port}`, "-sTCP:LISTEN"], {
    encoding: "utf8",
  });
  if (res.status !== 0 || !res.stdout) return null;
  for (const line of res.stdout.split(/\r?\n/)) {
    const pid = Number.parseInt(line.trim(), 10);
    if (Number.isInteger(pid) && pid > 0 && isGameStudioPid(pid)) {
      return pid;
    }
  }
  return null;
}

export interface ServerManagerOptions {
  appVersion: string;
  resourceDir?: string | null;
  env?: NodeJS.ProcessEnv;
  execPath?: string;
  cwd?: string;
  startupTimeoutMs?: number;
  probeFn?: (port: number) => Promise<LocalServerProbeInfo>;
}

export class ServerManager {
  private readonly appVersion: string;
  private readonly resourceDir: string | null;
  private readonly env: NodeJS.ProcessEnv;
  private readonly execPath: string;
  private readonly cwd: string;
  private readonly startupTimeoutMs: number;
  private readonly probeFn: (port: number) => Promise<LocalServerProbeInfo>;

  private daemonPid: number | null = null;
  private managedServer = false;
  private userStoppedServer = false;
  private updating = false;
  private lastServerError: string | null = null;
  private serverSource: string | null = null;
  private spawnLock: Promise<unknown> = Promise.resolve();
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private consecutiveDown = 0;
  private lastReviveAttemptMs: number | null = null;
  private watchdogRunning = false;

  constructor(opts: ServerManagerOptions) {
    this.appVersion = opts.appVersion;
    this.resourceDir = opts.resourceDir ?? null;
    this.env = opts.env ?? process.env;
    this.execPath = opts.execPath ?? process.execPath;
    this.cwd = opts.cwd ?? process.cwd();
    this.startupTimeoutMs = opts.startupTimeoutMs ?? 15_000;
    this.probeFn = opts.probeFn ?? probeLocalServerInfo;
  }

  getPort(): number {
    return resolveServerPort(this.env);
  }

  getDataDir(): string {
    return resolveDataDir(this.env);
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

  async spawnLocalServerOnPort(port: number, startupTimeoutMs = this.startupTimeoutMs): Promise<boolean> {
    const initial = await this.probeFn(port);
    if (initial.probe === "healthy") {
      this.daemonPid = findListeningGameStudioPid(port, this.getDataDir());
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
    let logStartOffset = 0;
    try {
      logStartOffset = fs.statSync(logPath).size;
    } catch {
      logStartOffset = 0;
    }

    let logFd: number | "ignore" = "ignore";
    try {
      logFd = fs.openSync(logPath, "a");
    } catch {
      logFd = "ignore";
    }

    const enrichedPath = buildEnrichedPathWith({
      nodeBin: launch.nodeBin,
      isWindows: process.platform === "win32",
      homeDir: resolveHomeDir(this.env),
      appData: this.env.APPDATA ?? null,
      localAppData: this.env.LOCALAPPDATA ?? null,
      existingPath: this.env.PATH ?? null,
    });

    const childEnv: NodeJS.ProcessEnv = {
      ...this.env,
      STUDIO_DATA_DIR: launch.dataDir,
      STUDIO_HOST: "0.0.0.0",
      STUDIO_PORT: String(port),
      PATH: enrichedPath,
    };
    if (fs.existsSync(path.join(launch.webDist, "index.html"))) {
      childEnv.STUDIO_WEB_DIST_DIR = launch.webDist;
    }
    const tmpDir = resolveTmpDirWith({
      explicitEnv: this.env.TMPDIR ?? null,
      dataDir: launch.dataDir,
      legacyDataDirExists: fs.existsSync(LEGACY_LOCAL_DATA_DIR),
    });
    if (tmpDir) {
      const cleanTmp = normalizeWindowsVerbatimPath(tmpDir);
      try {
        fs.mkdirSync(cleanTmp, { recursive: true });
      } catch {}
      childEnv.TMPDIR = cleanTmp;
    }

    appendDesktopLaunchLog(
      launch.dataDir,
      `spawning local server on :${port} (source=${resolved.source}, node=${launch.nodeBin}, entry=${launch.entryJs}, cwd=${launch.root})`,
    );

    let exitInfo: { code: number | null; signal: string | null } | null = null;
    let spawnError: Error | null = null;

    const child = spawn(launch.nodeBin, [launch.entryJs], {
      cwd: launch.root,
      env: childEnv,
      detached: true,
      windowsHide: true,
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

    this.daemonPid = child.pid ?? null;
    this.managedServer = true;
    this.serverSource = resolved.source;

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
        if (child.pid) {
          try {
            process.kill(child.pid, "SIGTERM");
          } catch {}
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
            ? `本机服务端启动后立即退出（${statusDesc}）：${tail}`
            : `本机服务端启动后立即退出（${statusDesc}），请查看日志: ${logPath}`,
        );
      }
      await sleep(120);
    }

    if ((await this.probeFn(port)).probe === "healthy") {
      this.lastServerError = null;
      return true;
    }

    const tail = readLaunchFailureExcerpt(logPath, logStartOffset, 10);
    throw new Error(
      tail
        ? `等待本机服务端 (:${port}) 就绪超时：${tail}`
        : `等待本机服务端 (:${port}) 就绪超时，请查看日志: ${logPath}`,
    );
  }

  async stopDaemonServerGracefully(): Promise<void> {
    const port = this.getPort();
    const dataDir = this.getDataDir();
    const targetPid =
      findListeningGameStudioPid(port, dataDir) ??
      this.daemonPid ??
      readDaemonPidForPort(dataDir, port);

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
          const killDeadline = Date.now() + 1200;
          while (Date.now() < killDeadline) {
            if (!isPidAlive(targetPid) && (await this.probeFn(port)).probe !== "healthy") break;
            await sleep(60);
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
      if (!needsRestart) {
        if (this.daemonPid === null) {
          this.daemonPid = findListeningGameStudioPid(port, dataDir);
        }
        if (this.serverSource === null) {
          this.serverSource = "already_running";
        }
        this.lastServerError = null;
        return { started: false, runtimeInfo: await this.buildRuntimeInfo() };
      }
    }

    let started = false;
    await this.withSpawnLock(async () => {
      let skipLaunchAgent = false;
      const recheck = await this.probeFn(port);
      if (recheck.probe === "healthy") {
        const pendingRecheck = hasPendingServerUpgradeMarker(dataDir, this.appVersion);
        const needsRestart =
          resolvedRoot !== null &&
          shouldRestartLocalServerForUpdate(recheck, this.appVersion, bundledFp, pendingRecheck);
        if (!needsRestart) {
          this.lastServerError = null;
          started = false;
          return;
        }
        appendDesktopLaunchLog(
          dataDir,
          `stopping stale local server v${recheck.serverVersion ?? "unknown"} (webBuildId=${recheck.webBuildId}, stale=${recheck.serverCodeStale}, migrations=${recheck.pendingMigrationsCount}, pendingUpgrade=${pendingRecheck}) on :${port} before launching v${this.appVersion}`,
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
            this.daemonPid = findListeningGameStudioPid(port, dataDir);
            this.managedServer = false;
            this.serverSource = "launch_agent";
            this.lastServerError = null;
            started = true;
            return;
          }
          await this.tryBootoutLaunchAgent();
          skipLaunchAgent = true;
        }
        await this.stopDaemonServerGracefully();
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
          this.daemonPid = findListeningGameStudioPid(port, dataDir);
          this.managedServer = false;
          this.serverSource = "launch_agent";
          this.lastServerError = null;
          appendDesktopLaunchLog(dataDir, `started local server via LaunchAgent on :${port}`);
          started = true;
          return;
        }
        await this.tryBootoutLaunchAgent();
        await this.stopDaemonServerGracefully();
      }

      try {
        started = await this.spawnLocalServerOnPort(port);
        clearPendingServerUpgradeMarker(dataDir);
        this.lastServerError = null;
        appendDesktopLaunchLog(dataDir, `local server ready on :${port} (started=${started})`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.lastServerError = msg;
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
            this.daemonPid = findListeningGameStudioPid(port, dataDir);
            this.managedServer = false;
            this.serverSource = "launch_agent";
            this.lastServerError = null;
            return await this.buildRuntimeInfo();
          }
          await this.tryBootoutLaunchAgent();
        }

        await this.stopDaemonServerGracefully();
        await this.spawnLocalServerOnPort(port);
        clearPendingServerUpgradeMarker(dataDir);
        this.lastServerError = null;
        return await this.buildRuntimeInfo();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.lastServerError = msg;
        throw new Error(msg);
      }
    });
  }

  async buildRuntimeInfo(): Promise<DesktopRuntimeInfo> {
    const port = this.getPort();
    const probe = await this.probeFn(port);
    const running = probe.probe === "healthy";
    const canLaunch = this.resolveRoot() !== null || this.launchAgentHasValidPlist();
    const bundlePath = resolveCurrentAppBundlePath(this.execPath);
    return {
      serverUrl: `http://127.0.0.1:${port}`,
      managedServer: this.managedServer,
      appVersion: this.appVersion,
      localServerAvailable: running,
      localServerRunning: running,
      canLaunchLocalServer: canLaunch,
      serverSource: this.serverSource,
      lastServerError: this.lastServerError,
      installDirWritable: isInstallDirWritable(bundlePath),
      installBundlePath: bundlePath,
    };
  }

  startWatchdog(onRecovered: (port: number) => void, intervalMs = 5000): void {
    this.stopWatchdog();
    this.consecutiveDown = 0;
    this.watchdogTimer = setInterval(() => {
      if (this.watchdogRunning) return;
      this.watchdogRunning = true;
      void (async () => {
        try {
          const port = this.getPort();
          const listening = (await this.probeFn(port)).probe === "healthy";
          if (listening) {
            this.consecutiveDown = 0;
            return;
          }
          this.consecutiveDown += 1;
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
              secsSinceLastAttempt: secsSinceLast,
            })
          ) {
            this.lastReviveAttemptMs = Date.now();
            const res = await this.ensureLocalServer();
            if (res.started) {
              this.consecutiveDown = 0;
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
