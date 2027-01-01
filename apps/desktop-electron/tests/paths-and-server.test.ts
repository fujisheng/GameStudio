import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  isInstallDirWritable,
  isMacAppTranslocated,
} from "../src/paths.js";
import {
  shouldPreserveLaunchAgentOnMacUpdate,
} from "../src/server-manager.js";
import {
  buildCleanRelaunchEnv,
} from "../src/window-controller.js";
import { createGracefulQuitCoordinator } from "../src/lifecycle.js";
import {
  buildEnrichedPathWith,
  compareSemverStrings,
  findNodeBinaryForRootWith,
  formatFatalBootstrapErrorMessage,
  getEnvCaseInsensitive,
  mergeEnvCaseInsensitive,
  parseIso8601UtcMs,
  parseNodeSemver,
  resolveAccessibleStoragePaths,
  resolveAccessibleStoragePathsAsync,
  resolveBootstrapStoragePaths,
  resolveDataDirWith,
  resolveHomeDir,
  resolveServerPort,
  resolveStudioRootWith,
  resolveUserDataDir,
  resolveWebDistDir,
  serverLockFilePath,
  stripWindowsVerbatimPrefix,
} from "../src/paths.js";
import {
  ServerManager,
  classifyGameStudioServerProcess,
  cleanupStaleServerPidAndLockFiles,
  clearPendingServerUpgradeMarker,
  hasPendingServerUpgradeMarker,
  isAccessDeniedOutput,
  matchesGameStudioCommand,
  parseWindowsNetstatListeningPids,
  plistProgramArgumentsExist,
  probeLocalServerInfo,
  readLaunchFailureExcerpt,
  resolveLocalServerSpawnOptions,
  resolveWindowsSystemBinary,
  shouldAttemptServerReviveWithUpdate,
  shouldRestartLocalServerForUpdate,
  writePendingServerUpgradeMarker,
  type LocalServerProbeInfo,
} from "../src/server-manager.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir());

const tempDirs: string[] = [];
const servers: http.Server[] = [];

function mkTempDir(prefix: string): string {
  fs.mkdirSync(TEMP_BASE, { recursive: true });
  const d = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
  tempDirs.push(d);
  return d;
}

function makeHealthyProbe(overrides: Partial<LocalServerProbeInfo> = {}): LocalServerProbeInfo {
  return {
    probe: "healthy",
    serverVersion: "0.4.20",
    webBuildId: "b1",
    webBuiltAtMs: 1_000_000,
    serverCodeStale: false,
    serverDistStale: false,
    serverSourceAhead: false,
    pendingMigrationsCount: 0,
    buildMismatch: false,
    ...overrides,
  };
}

async function forceKillTestPid(pid: number, child?: ChildProcess | null): Promise<void> {
  if (!Number.isInteger(pid) || pid <= 0) return;
  let closePromise: Promise<void> | null = null;
  if (child && child.exitCode === null && child.signalCode === null) {
    closePromise = new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 3000);
      timer.unref?.();
      child.once("close", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
  if (process.platform === "win32") {
    spawnSync(resolveWindowsSystemBinary("taskkill.exe"), ["/PID", String(pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
      timeout: 5000,
    });
  } else {
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
  if (closePromise) {
    await closePromise;
  }
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
      await new Promise((r) => setTimeout(r, 50));
    } catch {
      break;
    }
  }
}

afterEach(async () => {
  while (servers.length > 0) {
    const srv = servers.pop()!;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
  while (tempDirs.length > 0) {
    await fs.promises.rm(tempDirs.pop()!, {
      recursive: true,
      force: true,
      maxRetries: 15,
      retryDelay: 150,
    });
  }
});

describe("paths & environment helpers", () => {
  it("strips Windows verbatim prefixes safely and preserves unsafe paths", () => {
    expect(stripWindowsVerbatimPrefix(String.raw`\\?\C:\GameStudio\server-runtime`)).toBe(
      String.raw`C:\GameStudio\server-runtime`,
    );
    expect(stripWindowsVerbatimPrefix(String.raw`\\?\UNC\server\share\app`)).toBe(
      String.raw`\\server\share\app`,
    );
    expect(stripWindowsVerbatimPrefix(String.raw`\\?\C:\bad\CON\file`)).toBe(
      String.raw`\\?\C:\bad\CON\file`,
    );
    expect(stripWindowsVerbatimPrefix("/Volumes/FData/GameStudio")).toBe(
      "/Volumes/FData/GameStudio",
    );
  });

  it("parses semver and ISO8601 UTC timestamps", () => {
    expect(parseNodeSemver("v0.4.20-beta.1")).toEqual([0, 4, 20]);
    expect(compareSemverStrings("0.4.21", "0.4.20")).toBe(1);
    expect(compareSemverStrings("0.4.20", "0.4.20")).toBe(0);
    expect(compareSemverStrings("0.4.19", "0.4.20")).toBe(-1);
    expect(parseIso8601UtcMs("2026-12-21T00:00:00.250Z")).toBe(
      Date.UTC(2026, 11, 21, 0, 0, 0, 250),
    );
    expect(parseIso8601UtcMs("invalid")).toBeNull();
  });

  it("resolves port, dataDir, userDataDir, and enriched PATH", () => {
    expect(resolveServerPort({ GAMESTUDIO_PORT: "4123", STUDIO_PORT: "3999" })).toBe(4123);
    expect(resolveServerPort({ STUDIO_PORT: "3999" })).toBe(3999);
    expect(resolveServerPort({ GAMESTUDIO_PORT: "bad" })).toBe(3900);

    expect(
      resolveDataDirWith({
        explicitEnv: "/tmp/custom",
        homeDir: "/home/u",
        legacyDirExists: true,
        platform: "linux",
      }),
    ).toBe("/tmp/custom");
    expect(
      resolveDataDirWith({
        explicitEnv: null,
        homeDir: "/home/u",
        legacyDirExists: false,
        platform: "linux",
      }),
    ).toBe(path.join("/home/u", ".gamestudio"));
    expect(
      resolveDataDirWith({
        explicitEnv: null,
        homeDir: "/Users/alice",
        legacyDirExists: true,
        platform: "darwin",
      }),
    ).toBe("/Users/alice/Library/Application Support/GameStudio");
    expect(
      resolveDataDirWith({
        explicitEnv: null,
        homeDir: "/Users/alice",
        legacyDirExists: true,
        allowLegacyExternal: true,
        platform: "darwin",
      }),
    ).toBe("/Volumes/FData/MacStorage/GameStudioData");

    expect(resolveUserDataDir({}, "/data/gs")).toBe(path.join("/data/gs", "desktop-electron"));
    expect(
      resolveUserDataDir({ GAMESTUDIO_ELECTRON_USER_DATA_DIR: "/data/custom-ud" }, "/data/gs"),
    ).toBe(path.resolve("/data/custom-ud"));

    const macPath = buildEnrichedPathWith({
      nodeBin: "/opt/node/bin/node",
      isWindows: false,
      homeDir: "/Users/dev",
      existingPath:
        "/custom/bin:opt/homebrew/bin:/Users/dev/Library/Application Support/orca/agy-sessions/abc123/bin:/Volumes/FData/GameStudio/node_modules/.bin:/opt/homebrew/bin",
    });
    expect(macPath.startsWith("/opt/node/bin:/Users/dev/.local/bin:/opt/homebrew/bin")).toBe(true);
    expect(macPath.split(":").filter((x) => x === "/opt/homebrew/bin")).toHaveLength(1);
    expect(macPath).not.toContain("orca/agy-sessions");
    expect(macPath).not.toContain("/Volumes/FData/GameStudio/node_modules/.bin");
    expect(macPath.split(":").every((entry) => entry.startsWith("/"))).toBe(true);
  });

  it("resolves studio root, node binary, and web dist dir with precedence", () => {
    const fakeFiles = new Set([
      "/repo/apps/server/dist/index.js",
      "/repo/bin/node",
      "/repo/apps/web/dist/index.html",
      "/app/Resources/server-runtime/apps/server/dist/index.js",
    ]);
    const isFile = (p: string) => fakeFiles.has(p.replace(/\\/g, "/"));

    expect(
      resolveStudioRootWith({
        explicitEnv: "/repo",
        cwd: "/other",
        resourceDir: "/app/Resources",
        isPackaged: false,
        isFile,
      }),
    ).toEqual({ root: "/repo", source: "env" });

    expect(
      resolveStudioRootWith({
        explicitEnv: "/repo",
        cwd: "/other",
        resourceDir: "/app/Resources",
        isPackaged: true,
        isFile,
      }),
    ).toEqual({ root: path.join("/app/Resources", "server-runtime"), source: "bundled" });

    expect(
      resolveStudioRootWith({
        explicitEnv: "/repo",
        cwd: "/repo",
        resourceDir: "/app/Resources",
        isFile,
      }),
    ).toEqual({ root: path.join("/app/Resources", "server-runtime"), source: "bundled" });

    expect(
      resolveStudioRootWith({
        cwd: "/other",
        resourceDir: "/app/Resources",
        isFile,
      }),
    ).toEqual({ root: path.join("/app/Resources", "server-runtime"), source: "bundled" });

    expect(
      findNodeBinaryForRootWith({
        studioRoot: "/repo",
        isWindows: false,
        isFile,
      }),
    ).toBe(path.join("/repo", "bin", "node"));

    expect(
      resolveWebDistDir({
        studioRoot: "/repo",
        isFile,
      }),
    ).toBe(path.join("/repo", "apps", "web", "dist"));
  });
});

describe("server lifecycle logic & live ServerManager", () => {
  it("enforces downgrade guards, stale rules, and watchdog cooldown", () => {
    expect(
      shouldRestartLocalServerForUpdate(
        makeHealthyProbe({ serverVersion: "0.4.25" }),
        "0.4.20",
        { serverVersion: "0.4.20", webBuildId: "b2", webBuiltAtMs: 9_999_999 },
        true,
      ),
    ).toBe(false);

    expect(
      shouldRestartLocalServerForUpdate(
        makeHealthyProbe({ serverCodeStale: true, serverDistStale: null, serverSourceAhead: true }),
        "0.4.20",
        null,
        false,
      ),
    ).toBe(false);

    expect(
      shouldRestartLocalServerForUpdate(
        makeHealthyProbe({ pendingMigrationsCount: 1 }),
        "0.4.20",
        null,
        false,
      ),
    ).toBe(true);

    expect(
      shouldRestartLocalServerForUpdate(
        makeHealthyProbe({ webBuildId: "b1", webBuiltAtMs: 2_000 }),
        "0.4.20",
        { serverVersion: "0.4.20", webBuildId: "b2", webBuiltAtMs: 3_000 },
        false,
      ),
    ).toBe(true);

    expect(
      shouldAttemptServerReviveWithUpdate({
        isListening: false,
        consecutiveDown: 2,
        userStopped: false,
        isUpdating: false,
        secsSinceLastAttempt: null,
      }),
    ).toBe(true);
    expect(
      shouldAttemptServerReviveWithUpdate({
        isListening: false,
        consecutiveDown: 3,
        userStopped: false,
        isUpdating: true,
        secsSinceLastAttempt: 30,
      }),
    ).toBe(false);
    expect(
      shouldAttemptServerReviveWithUpdate({
        isListening: false,
        consecutiveDown: 3,
        userStopped: false,
        isUpdating: false,
        secsSinceLastAttempt: 10,
      }),
    ).toBe(false);
  });

  it("parses LaunchAgent plist, Windows netstat, failure excerpts, and upgrade markers", () => {
    const plist = `
      <dict>
        <key>ProgramArguments</key>
        <array>
          <string>/usr/bin/node</string>
          <string>/srv/index.js</string>
        </array>
      </dict>
    `;
    expect(plistProgramArgumentsExist(plist, () => true)).toBe(true);
    expect(plistProgramArgumentsExist(plist, () => false)).toBe(false);

    const netstat = [
      "  TCP    0.0.0.0:3900   0.0.0.0:0   LISTENING   4242",
      "  TCP    [::]:3900      [::]:0      LISTENING   4242",
      "  TCP    0.0.0.0:5173   0.0.0.0:0   LISTENING   9000",
    ].join("\n");
    expect(parseWindowsNetstatListeningPids(netstat, 3900)).toEqual([4242]);

    const dir = mkTempDir("gs-server-util-");
    const logPath = path.join(dir, "server-daemon.log");
    const lines = Array.from({ length: 12 }, (_, i) => `line-${i + 1}`);
    fs.writeFileSync(logPath, `${lines.join("\n")}\n`, "utf8");
    const excerpt = readLaunchFailureExcerpt(logPath, 0, 6);
    expect(excerpt).toContain("line-1 | line-2 | line-3 | ...");
    expect(excerpt).toContain("line-12");

    writePendingServerUpgradeMarker(dir, "0.4.20");
    expect(hasPendingServerUpgradeMarker(dir, "0.4.20")).toBe(true);
    expect(hasPendingServerUpgradeMarker(dir, "0.4.21")).toBe(false);
    writePendingServerUpgradeMarker(dir, "0.4.20");
    clearPendingServerUpgradeMarker(dir);
    expect(hasPendingServerUpgradeMarker(dir, "0.4.20")).toBe(false);
  });

  it("probes healthy vs occupied servers and avoids spawning duplicates", async () => {
    const healthySrv = http.createServer((req, res) => {
      if (req.url === "/healthz") {
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "gamestudio://localhost",
        });
        res.end(
          JSON.stringify({
            status: "ok",
            serverVersion: "0.4.20",
            webBuildId: "b1",
            pendingMigrationsCount: 0,
          }),
        );
        return;
      }
      res.writeHead(404).end();
    });
    servers.push(healthySrv);
    await new Promise<void>((r) => healthySrv.listen(0, "127.0.0.1", r));
    const healthyPort = (healthySrv.address() as { port: number }).port;

    const info = await probeLocalServerInfo(healthyPort);
    expect(info.probe).toBe("healthy");
    expect(info.serverVersion).toBe("0.4.20");

    const dataDir = mkTempDir("gs-mgr-healthy-");
    const mgr = new ServerManager({
      appVersion: "0.4.20",
      cwd: dataDir,
      env: {
        GAMESTUDIO_PORT: String(healthyPort),
        STUDIO_DATA_DIR: dataDir,
        GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
        GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
      },
    });
    const ensured = await mgr.ensureLocalServer();
    expect(ensured.started).toBe(false);
    expect(ensured.runtimeInfo.localServerRunning).toBe(true);
    expect(ensured.runtimeInfo.serverSource).toBe("already_running");

    const foreignSrv = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/plain" }).end("not gamestudio");
    });
    servers.push(foreignSrv);
    await new Promise<void>((r) => foreignSrv.listen(0, "127.0.0.1", r));
    const foreignPort = (foreignSrv.address() as { port: number }).port;
    expect((await probeLocalServerInfo(foreignPort)).probe).toBe("port_occupied_by_other");
  });

  it("spawns and cleanly restarts a mock local server and catches early crash", async () => {
    const dir = mkTempDir("gs-mgr-spawn-");
    const dataDir = path.join(dir, "data");
    const entryDir = path.join(dir, "apps", "server", "dist");
    fs.mkdirSync(entryDir, { recursive: true });
    fs.writeFileSync(
      path.join(entryDir, "index.js"),
      `import http from "node:http";
const port = Number(process.env.STUDIO_PORT);
const srv = http.createServer((req, res) => {
  if (req.url === "/healthz") {
    res.writeHead(200, {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "gamestudio://localhost",
    });
    res.end(JSON.stringify({ status: "ok", serverVersion: "0.4.20", pid: process.pid }));
    return;
  }
  res.writeHead(404).end();
});
srv.listen(port, "127.0.0.1");
process.on("SIGTERM", () => srv.close(() => process.exit(0)));
`,
      "utf8",
    );

    const probeSrv = http.createServer();
    await new Promise<void>((r) => probeSrv.listen(0, "127.0.0.1", r));
    const port = (probeSrv.address() as { port: number }).port;
    await new Promise<void>((r) => probeSrv.close(() => r()));

    const winSysEnv: NodeJS.ProcessEnv = {};
    for (const key of ["SystemRoot", "SYSTEMROOT", "WINDIR", "ComSpec", "TEMP", "TMP"]) {
      if (process.env[key]) winSysEnv[key] = process.env[key];
    }

    const mgr = new ServerManager({
      appVersion: "0.4.20",
      cwd: dir,
      env: {
        ...winSysEnv,
        GAMESTUDIO_PORT: String(port),
        STUDIO_DATA_DIR: dataDir,
        GAMESTUDIO_ROOT: dir,
        GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
        GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
        GAMESTUDIO_NODE_BIN: process.execPath,
      },
      startupTimeoutMs: 5000,
    });

    try {
      const res = await mgr.ensureLocalServer();
      expect(res.started).toBe(true);
      expect(res.runtimeInfo.localServerRunning).toBe(true);
      expect(res.runtimeInfo.managedServer).toBe(true);
      const pid1 = mgr.getDaemonPid();
      expect(pid1).toBeGreaterThan(0);

      await mgr.restartLocalServer();
      const pid2 = mgr.getDaemonPid();
      expect(pid2).toBeGreaterThan(0);
      expect(pid2).not.toBe(pid1);
    } finally {
      await mgr.stopDaemonServerGracefully();
    }

    // Early crash case
    const crashDir = mkTempDir("gs-mgr-crash-");
    const crashEntry = path.join(crashDir, "apps", "server", "dist");
    fs.mkdirSync(crashEntry, { recursive: true });
    fs.writeFileSync(
      path.join(crashEntry, "index.js"),
      `console.error("BOOM_EARLY_CRASH"); process.exit(42);`,
      "utf8",
    );
    const crashMgr = new ServerManager({
      appVersion: "0.4.20",
      cwd: crashDir,
      env: {
        ...winSysEnv,
        GAMESTUDIO_PORT: String(port),
        STUDIO_DATA_DIR: path.join(crashDir, "data"),
        GAMESTUDIO_ROOT: crashDir,
        GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
        GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
        GAMESTUDIO_NODE_BIN: process.execPath,
      },
      startupTimeoutMs: 3000,
    });
    const crashRes = await crashMgr.ensureLocalServer();
    expect(crashRes.started).toBe(false);
    expect(crashRes.runtimeInfo.lastServerError).toContain("BOOM_EARLY_CRASH");
  }, 20_000);

  it("handles Windows home resolution, case-insensitive env merge, resources fallback, and spawn options", () => {
    expect(
      getEnvCaseInsensitive({ Path: "C:\\Windows\\System32" }, "PATH"),
    ).toBe("C:\\Windows\\System32");

    // On Windows, prefer USERPROFILE over POSIX MSYS HOME
    expect(
      resolveHomeDir(
        {
          HOME: "/c/Users/msys-user",
          UserProfile: "C:\\Users\\Alice",
        },
        true,
      ),
    ).toBe("C:\\Users\\Alice");
    expect(
      resolveHomeDir(
        {
          HOME: "/c/Users/msys-user",
          HOMEDRIVE: "C:",
          HOMEPATH: "\\Users\\Bob",
        },
        true,
      ),
    ).toBe("C:\\Users\\Bob");
    expect(
      resolveHomeDir(
        {
          HOME: "/Users/alice",
          USERPROFILE: "C:\\Users\\Alice",
        },
        false,
      ),
    ).toBe("/Users/alice");

    // Case-insensitive env merge replaces mixed-case Path with single PATH
    const mergedWin = mergeEnvCaseInsensitive(
      { Path: "C:\\Old", SystemRoot: "C:\\Windows", AppData: "C:\\Roaming" },
      { PATH: "C:\\New;C:\\Old", STUDIO_PORT: "3900" },
      true,
    );
    expect(mergedWin.Path).toBeUndefined();
    expect(mergedWin.PATH).toBe("C:\\New;C:\\Old");
    expect(mergedWin.SystemRoot).toBe("C:\\Windows");
    expect(mergedWin.STUDIO_PORT).toBe("3900");

    // resolveStudioRootWith & resolveWebDistDir find <exeDir>/resources/* when resourceDir is null
    const winFiles = new Set([
      "C:/Users/Alice/AppData/Local/Programs/GameStudio/resources/server-runtime/apps/server/dist/index.js",
      "C:/Users/Alice/AppData/Local/Programs/GameStudio/resources/web-dist/index.html",
    ]);
    const isWinFile = (p: string) => winFiles.has(p.replace(/\\/g, "/"));
    expect(
      resolveStudioRootWith({
        exePath: "C:\\Users\\Alice\\AppData\\Local\\Programs\\GameStudio\\GameStudio.exe",
        resourceDir: null,
        isFile: isWinFile,
      }),
    ).toEqual({
      root: path.win32.join(
        "C:\\Users\\Alice\\AppData\\Local\\Programs\\GameStudio",
        "resources",
        "server-runtime",
      ),
      source: "bundled",
    });
    expect(
      resolveWebDistDir({
        exePath: "C:\\Users\\Alice\\AppData\\Local\\Programs\\GameStudio\\GameStudio.exe",
        resourceDir: null,
        isFile: isWinFile,
      }),
    ).toBe(
      path.win32.join(
        "C:\\Users\\Alice\\AppData\\Local\\Programs\\GameStudio",
        "resources",
        "web-dist",
      ),
    );

    // resolveLocalServerSpawnOptions prefers native Win32 hidden spawn and keeps detached fallback true
    const winSpawn = resolveLocalServerSpawnOptions({
      env: {
        Path: "C:\\Windows\\System32",
        AppData: "C:\\Users\\Alice\\AppData\\Roaming",
        LocalAppData: "C:\\Users\\Alice\\AppData\\Local",
      },
      launch: {
        root: "C:\\GS\\resources\\server-runtime",
        nodeBin: "C:\\GS\\resources\\server-runtime\\bin\\node.exe",
        entryJs: "C:\\GS\\resources\\server-runtime\\apps\\server\\dist\\index.js",
        webDist: "C:\\GS\\resources\\server-runtime\\apps\\web\\dist",
        dataDir: "C:\\Users\\Alice\\.gamestudio",
      },
      port: 3900,
      isWindows: true,
    });
    expect(winSpawn.detached).toBe(true);
    expect(winSpawn.preferNativeHiddenSpawn).toBe(true);
    expect(winSpawn.windowsHide).toBe(true);
    expect(winSpawn.env.Path).toBeUndefined();
    expect(winSpawn.env.PATH).toContain("C:\\GS\\resources\\server-runtime\\bin");
    expect(winSpawn.env.PATH).toContain("C:\\Users\\Alice\\AppData\\Roaming\\npm");

    const macSpawn = resolveLocalServerSpawnOptions({
      env: { PATH: "/usr/bin" },
      launch: {
        root: "/app/Resources/server-runtime",
        nodeBin: "/app/Resources/server-runtime/bin/node",
        entryJs: "/app/Resources/server-runtime/apps/server/dist/index.js",
        webDist: "/app/Resources/server-runtime/apps/web/dist",
        dataDir: "/Users/alice/.gamestudio",
      },
      port: 3900,
      isWindows: false,
    });
    expect(macSpawn.detached).toBe(true);
    expect(macSpawn.preferNativeHiddenSpawn).toBe(false);
    expect(macSpawn.windowsHide).toBe(true);
  });

  it("checks Electron CORS header in /healthz probe, triggers upgrade restart on missing CORS, and parses localized netstat", async () => {
    let seenOrigin = "";
    const corsOkSrv = http.createServer((req, res) => {
      seenOrigin = String(req.headers.origin ?? "");
      if (req.url === "/healthz") {
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "gamestudio://localhost",
        });
        res.end(JSON.stringify({ status: "ok", serverVersion: "0.5.0", pid: 12345 }));
        return;
      }
      res.writeHead(404).end();
    });
    servers.push(corsOkSrv);
    await new Promise<void>((r) => corsOkSrv.listen(0, "127.0.0.1", r));
    const corsOkPort = (corsOkSrv.address() as { port: number }).port;

    const okInfo = await probeLocalServerInfo(corsOkPort);
    expect(seenOrigin).toBe("gamestudio://localhost");
    expect(okInfo.corsAllowsElectron).toBe(true);
    expect(okInfo.serverPid).toBe(12345);

    const legacySrv = http.createServer((req, res) => {
      if (req.url === "/healthz") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "ok", serverVersion: "0.4.20" }));
        return;
      }
      res.writeHead(404).end();
    });
    servers.push(legacySrv);
    await new Promise<void>((r) => legacySrv.listen(0, "127.0.0.1", r));
    const legacyPort = (legacySrv.address() as { port: number }).port;

    const legacyInfo = await probeLocalServerInfo(legacyPort);
    expect(legacyInfo.corsAllowsElectron).toBe(false);
    expect(
      shouldRestartLocalServerForUpdate(legacyInfo, "0.5.0", null, false),
    ).toBe(true);
    // Strict downgrade guard still wins even if corsAllowsElectron is false
    expect(
      shouldRestartLocalServerForUpdate(
        makeHealthyProbe({ serverVersion: "0.6.0", corsAllowsElectron: false }),
        "0.5.0",
        null,
        false,
      ),
    ).toBe(false);

    // Localized Windows netstat state column (e.g. non-English LISTENING) with 0.0.0.0:0 / [::]:0
    const localizedNetstat = [
      "  TCP    0.0.0.0:3900   0.0.0.0:0   监听中   7777",
      "  TCP    [::]:3900      [::]:0      监听中   7777",
      "  TCP    127.0.0.1:3900 127.0.0.1:50123 ESTABLISHED 8888",
    ].join("\n");
    expect(parseWindowsNetstatListeningPids(localizedNetstat, 3900)).toEqual([7777]);
  });

  it("coalesces concurrent ensureLocalServer calls, exposes log paths, and reports unkillable stale server error", async () => {
    const dir = mkTempDir("gs-mgr-coalesce-");
    const dataDir = path.join(dir, "data");
    const entryDir = path.join(dir, "apps", "server", "dist");
    const countFile = path.join(dir, "spawn-count.txt");
    fs.mkdirSync(entryDir, { recursive: true });
    fs.writeFileSync(
      path.join(entryDir, "index.js"),
      `import fs from "node:fs";
import http from "node:http";
fs.appendFileSync(${JSON.stringify(countFile)}, "1\\n");
const port = Number(process.env.STUDIO_PORT);
setTimeout(() => {
  const srv = http.createServer((req, res) => {
    if (req.url === "/healthz") {
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "gamestudio://localhost",
      });
      res.end(JSON.stringify({ status: "ok", serverVersion: "0.5.0", pid: process.pid }));
      return;
    }
    res.writeHead(404).end();
  });
  srv.listen(port, "127.0.0.1");
  process.on("SIGTERM", () => srv.close(() => process.exit(0)));
}, 350);
`,
      "utf8",
    );

    const probeSrv = http.createServer();
    await new Promise<void>((r) => probeSrv.listen(0, "127.0.0.1", r));
    const port = (probeSrv.address() as { port: number }).port;
    await new Promise<void>((r) => probeSrv.close(() => r()));

    const winSysEnv: NodeJS.ProcessEnv = {};
    for (const key of [
      "SystemRoot",
      "SYSTEMROOT",
      "WINDIR",
      "ComSpec",
      "TEMP",
      "TMP",
      "PATHEXT",
    ]) {
      if (process.env[key]) winSysEnv[key] = process.env[key];
    }

    const mgr = new ServerManager({
      appVersion: "0.5.0",
      cwd: dir,
      env: {
        ...winSysEnv,
        GAMESTUDIO_PORT: String(port),
        STUDIO_DATA_DIR: dataDir,
        GAMESTUDIO_ROOT: dir,
        GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
        GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
        GAMESTUDIO_NODE_BIN: process.execPath,
      },
      startupTimeoutMs: 5000,
    });

    try {
      const [r1, r2] = await Promise.all([mgr.ensureLocalServer(), mgr.ensureLocalServer()]);
      expect(r1.runtimeInfo.localServerRunning).toBe(true);
      expect(r2.runtimeInfo.localServerRunning).toBe(true);
      expect(r1.runtimeInfo.serverLogPath).toBe(path.join(dataDir, "server-daemon.log"));
      expect(r1.runtimeInfo.launchLogPath).toBe(path.join(dataDir, "desktop-launch.log"));
      const spawnCount = fs
        .readFileSync(countFile, "utf8")
        .trim()
        .split(/\r?\n/)
        .filter(Boolean).length;
      expect(spawnCount).toBe(1);
    } finally {
      await mgr.stopDaemonServerGracefully();
    }

    // Unkillable stale server needing upgrade must surface explicit lastServerError instead of silently returning null
    const staleDir = mkTempDir("gs-mgr-stale-");
    fs.mkdirSync(path.join(staleDir, "apps", "server", "dist"), { recursive: true });
    fs.writeFileSync(path.join(staleDir, "apps", "server", "dist", "index.js"), "", "utf8");
    const staleMgr = new ServerManager({
      appVersion: "0.5.0",
      cwd: staleDir,
      env: {
        GAMESTUDIO_PORT: "3998",
        STUDIO_DATA_DIR: path.join(staleDir, "data"),
        GAMESTUDIO_ROOT: staleDir,
        GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
        GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
      },
      probeFn: async () =>
        makeHealthyProbe({
          serverVersion: "0.4.20",
          corsAllowsElectron: false,
          serverPid: null,
        }),
    });
    const staleRes = await staleMgr.ensureLocalServer();
    expect(staleRes.started).toBe(false);
    expect(staleRes.runtimeInfo.localServerRunning).toBe(false);
    expect(staleRes.runtimeInfo.localServerAvailable).toBe(false);
    expect(staleRes.runtimeInfo.corsAllowsElectron).toBe(false);
    expect(staleRes.runtimeInfo.lastServerError).toContain("0.4.20");
    expect(staleRes.runtimeInfo.lastServerError).toContain("server-daemon.log");
  }, 20_000);

  it("strips ELECTRON_RUN_AS_NODE and NODE_OPTIONS and aligns Windows TEMP/TMP in resolveLocalServerSpawnOptions", () => {
    const winOpts = resolveLocalServerSpawnOptions({
      env: {
        ELECTRON_RUN_AS_NODE: "1",
        electron_run_as_node: "1",
        NODE_OPTIONS: "--max-old-space-size=4096",
        node_options: "--inspect",
        Path: "C:\\Windows\\System32",
      },
      launch: {
        root: "C:\\Program Files\\GameStudio\\resources\\server-runtime",
        nodeBin: "C:\\Program Files\\GameStudio\\resources\\server-runtime\\bin\\node.exe",
        entryJs: "C:\\Program Files\\GameStudio\\resources\\server-runtime\\apps\\server\\dist\\index.js",
        webDist: "C:\\Program Files\\GameStudio\\resources\\server-runtime\\apps\\web\\dist",
        dataDir: "C:\\Users\\Alice\\.gamestudio",
      },
      port: 3900,
      isWindows: true,
      tmpDir: "C:\\Users\\Alice\\.gamestudio\\tmp",
    });

    const keysLower = Object.keys(winOpts.env).map((k) => k.toLowerCase());
    expect(keysLower).not.toContain("electron_run_as_node");
    expect(keysLower).not.toContain("node_options");
    expect(winOpts.env.TMPDIR).toBe("C:\\Users\\Alice\\.gamestudio\\tmp");
    expect(winOpts.env.TEMP).toBe("C:\\Users\\Alice\\.gamestudio\\tmp");
    expect(winOpts.env.TMP).toBe("C:\\Users\\Alice\\.gamestudio\\tmp");
  });

  it("enforces release error-only log lock env and strips debug overrides when stripBundledEnvOverrides is true", () => {
    const bundledOpts = resolveLocalServerSpawnOptions({
      env: {
        PATH: "/usr/bin",
        GAMESTUDIO_BUILD_MODE: "dev",
        GAMESTUDIO_SERVER_RUNTIME_MODE: "repo_dev",
        GAMESTUDIO_LOG_LEVEL: "trace",
        GAMESTUDIO_LOCAL_DEBUG_LOG: "1",
      },
      launch: {
        root: "/Applications/GameStudio.app/Contents/Resources/server-runtime",
        nodeBin: "/Applications/GameStudio.app/Contents/Resources/server-runtime/bin/node",
        entryJs: "/Applications/GameStudio.app/Contents/Resources/server-runtime/apps/server/dist/index.js",
        webDist: "/Applications/GameStudio.app/Contents/Resources/web-dist",
        dataDir: "/Users/alice/Library/Application Support/GameStudio",
      },
      port: 3900,
      isWindows: false,
      stripBundledEnvOverrides: true,
    });

    expect(bundledOpts.env.GAMESTUDIO_RELEASE_BUILD).toBe("1");
    expect(bundledOpts.env.GAMESTUDIO_BUILD_MODE).toBe("release");
    expect(bundledOpts.env.GAMESTUDIO_PACKAGED).toBe("1");
    expect(bundledOpts.env.GAMESTUDIO_SERVER_RUNTIME_MODE).toBe("bundled_desktop");
    expect(bundledOpts.env.GAMESTUDIO_LOG_LEVEL).toBeUndefined();
    expect(bundledOpts.env.GAMESTUDIO_LOCAL_DEBUG_LOG).toBeUndefined();
  });

  it("falls back to next free port when default port is occupied by another service and collects rich diagnostics", async () => {
    const dir = mkTempDir("gs-mgr-fallback-");
    const dataDir = path.join(dir, "data");
    const entryDir = path.join(dir, "apps", "server", "dist");
    fs.mkdirSync(entryDir, { recursive: true });
    fs.writeFileSync(
      path.join(entryDir, "index.js"),
      `import http from "node:http";
const port = Number(process.env.STUDIO_PORT);
console.log("fallback server booting on " + port);
const srv = http.createServer((req, res) => {
  if (req.url === "/healthz") {
    res.writeHead(200, {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "gamestudio://localhost",
    });
    res.end(JSON.stringify({ status: "ok", serverVersion: "0.5.1", pid: process.pid }));
    return;
  }
  res.writeHead(404).end();
});
srv.listen(port, "127.0.0.1");
process.on("SIGTERM", () => srv.close(() => process.exit(0)));
`,
      "utf8",
    );

    // Occupy port P with a non-GameStudio HTTP server (returns 404), picking a P whose P+1 is free
    let blocker: http.Server | null = null;
    let blockedPort = 0;
    for (let attempt = 0; attempt < 25; attempt += 1) {
      const candidate = http.createServer((_req, res) => {
        res.writeHead(404).end("other app");
      });
      await new Promise<void>((r) => candidate.listen(0, "127.0.0.1", r));
      const candidatePort = (candidate.address() as { port: number }).port;
      const probeSrv = http.createServer();
      const nextFree = await new Promise<boolean>((resolve) => {
        probeSrv.once("error", () => resolve(false));
        probeSrv.listen(candidatePort + 1, "127.0.0.1", () => {
          probeSrv.close(() => resolve(true));
        });
      });
      if (nextFree) {
        blocker = candidate;
        blockedPort = candidatePort;
        break;
      }
      await new Promise<void>((r) => candidate.close(() => r()));
    }
    if (!blocker || blockedPort <= 0) {
      throw new Error("Could not allocate blocker port with free adjacent fallback port");
    }
    servers.push(blocker);

    const winSysEnv: NodeJS.ProcessEnv = {};
    for (const key of [
      "SystemRoot",
      "SYSTEMROOT",
      "WINDIR",
      "ComSpec",
      "TEMP",
      "TMP",
      "PATHEXT",
    ]) {
      if (process.env[key]) winSysEnv[key] = process.env[key];
    }

    // Force resolveServerPort fallback by probing occupied default vs non-explicit env
    const mgr = new ServerManager({
      appVersion: "0.5.1",
      cwd: dir,
      webDistDir: path.join(dir, "web-dist"),
      env: {
        ...winSysEnv,
        STUDIO_DATA_DIR: dataDir,
        GAMESTUDIO_ROOT: dir,
        GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
        GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
        GAMESTUDIO_NODE_BIN: process.execPath,
      },
      startupTimeoutMs: 10_000,
      probeFn: async (p) => {
        if (p === blockedPort) {
          return {
            probe: "port_occupied_by_other",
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
          };
        }
        return probeLocalServerInfo(p);
      },
    });
    // Temporarily align initial port to blockedPort via private field for deterministic CI without touching real 3900
    (mgr as unknown as { activePort: number }).activePort = blockedPort;

    try {
      const res = await mgr.ensureLocalServer();
      const resolvedPort = mgr.getPort();
      expect(res.started).toBe(true);
      expect(resolvedPort).toBeGreaterThan(blockedPort);
      expect(resolvedPort).toBeLessThanOrEqual(blockedPort + 20);
      expect(res.runtimeInfo.serverUrl).toBe(`http://127.0.0.1:${resolvedPort}`);
      expect(res.runtimeInfo.activePort).toBe(resolvedPort);
      expect(res.runtimeInfo.localServerRunning).toBe(true);

      const diag = await mgr.collectDiagnostics({
        isPackaged: true,
        electronVersion: "45.8.2",
        chromeVersion: "156.0.0.0",
        proxyForLocalServer: "DIRECT",
      });
      expect(diag.appVersion).toBe("0.5.1");
      expect(diag.isPackaged).toBe(true);
      expect(diag.activePort).toBe(resolvedPort);
      expect(["node_spawn_detached", "win32_native_create_no_window"]).toContain(
        diag.spawnMode,
      );
      expect(diag.proxyForLocalServer).toBe("DIRECT");
      expect(diag.launchLogTail).toContain("fell back");
      expect(diag.serverLogTail).toContain("fallback server booting");
      expect(diag.probe.corsAllowsElectron).toBe(true);
    } finally {
      await mgr.stopDaemonServerGracefully();
    }
  }, 20_000);

  it("uses native hidden process spawner when available, catches early exit, and falls back cleanly on error", async () => {
    const winSysEnv: NodeJS.ProcessEnv = {};
    for (const key of [
      "SystemRoot",
      "SYSTEMROOT",
      "WINDIR",
      "ComSpec",
      "TEMP",
      "TMP",
      "PATHEXT",
    ]) {
      if (process.env[key]) winSysEnv[key] = process.env[key];
    }

    const allocatePort = async () => {
      const probeSrv = http.createServer();
      await new Promise<void>((r) => probeSrv.listen(0, "127.0.0.1", r));
      const port = (probeSrv.address() as { port: number }).port;
      await new Promise<void>((r) => probeSrv.close(() => r()));
      return port;
    };

    const spawnViaNativeMock = (opts: {
      exePath: string;
      args?: string[];
      cwd?: string;
      env?: NodeJS.ProcessEnv;
      logPath?: string;
    }) => {
      const fd = opts.logPath ? fs.openSync(opts.logPath, "a") : "ignore";
      const child = spawn(opts.exePath, opts.args ?? [], {
        cwd: opts.cwd,
        env: opts.env,
        detached: true,
        windowsHide: true,
        stdio: ["ignore", fd, fd],
      });
      child.unref();
      if (typeof fd === "number") fs.closeSync(fd);
      return child.pid ? { ok: true, pid: child.pid } : { ok: false, err: "no pid" };
    };

    // 1. Success path via injected native spawner
    const dir = mkTempDir("gs-mgr-native-ok-");
    const dataDir = path.join(dir, "data");
    const entryDir = path.join(dir, "apps", "server", "dist");
    fs.mkdirSync(entryDir, { recursive: true });
    fs.writeFileSync(
      path.join(entryDir, "index.js"),
      `import http from "node:http";
const port = Number(process.env.STUDIO_PORT);
const srv = http.createServer((req, res) => {
  if (req.url === "/healthz") {
    res.writeHead(200, {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "gamestudio://localhost",
    });
    res.end(JSON.stringify({ status: "ok", serverVersion: "0.5.0", pid: process.pid }));
    return;
  }
  res.writeHead(404).end();
});
srv.listen(port, "127.0.0.1");
process.on("SIGTERM", () => srv.close(() => process.exit(0)));
`,
      "utf8",
    );
    const port1 = await allocatePort();
    let seenOpts: {
      exePath: string;
      args?: string[];
      cwd?: string;
      logPath?: string;
    } | null = null;

    const okMgr = new ServerManager({
      appVersion: "0.5.0",
      cwd: dir,
      env: {
        ...winSysEnv,
        GAMESTUDIO_PORT: String(port1),
        STUDIO_DATA_DIR: dataDir,
        GAMESTUDIO_ROOT: dir,
        GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
        GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
        GAMESTUDIO_NODE_BIN: process.execPath,
      },
      startupTimeoutMs: 5000,
      nativeProcessSpawner: (opts) => {
        seenOpts = opts;
        return spawnViaNativeMock(opts);
      },
    });
    try {
      const res = await okMgr.ensureLocalServer();
      expect(res.started).toBe(true);
      expect(res.runtimeInfo.localServerRunning).toBe(true);
      expect(seenOpts).not.toBeNull();
      expect(seenOpts!.exePath).toBe(process.execPath);
      expect(seenOpts!.args).toEqual([path.join(entryDir, "index.js")]);
      expect(seenOpts!.cwd).toBe(dir);
      expect(seenOpts!.logPath).toBe(path.join(dataDir, "server-daemon.log"));
      const launchLog = fs.readFileSync(path.join(dataDir, "desktop-launch.log"), "utf8");
      expect(launchLog).toContain("spawnMode=win32_native_create_no_window");
    } finally {
      await okMgr.stopDaemonServerGracefully();
    }

    // 2. Early exit detection when native spawner returns a PID that dies before /healthz
    const crashDir = mkTempDir("gs-mgr-native-crash-");
    const crashData = path.join(crashDir, "data");
    const crashEntry = path.join(crashDir, "apps", "server", "dist");
    fs.mkdirSync(crashEntry, { recursive: true });
    fs.writeFileSync(
      path.join(crashEntry, "index.js"),
      `console.error("NATIVE_BOOM_EARLY_EXIT"); process.exit(42);`,
      "utf8",
    );
    const port2 = await allocatePort();
    const crashMgr = new ServerManager({
      appVersion: "0.5.0",
      cwd: crashDir,
      env: {
        ...winSysEnv,
        GAMESTUDIO_PORT: String(port2),
        STUDIO_DATA_DIR: crashData,
        GAMESTUDIO_ROOT: crashDir,
        GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
        GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
        GAMESTUDIO_NODE_BIN: process.execPath,
      },
      startupTimeoutMs: 4000,
      nativeProcessSpawner: spawnViaNativeMock,
    });
    const crashRes = await crashMgr.ensureLocalServer();
    expect(crashRes.started).toBe(false);
    expect(crashRes.runtimeInfo.lastServerError).toContain("NATIVE_BOOM_EARLY_EXIT");

    // 3. Fallback to node_spawn_detached when native spawner reports an error
    const fbDir = mkTempDir("gs-mgr-native-fb-");
    const fbData = path.join(fbDir, "data");
    const fbEntry = path.join(fbDir, "apps", "server", "dist");
    fs.mkdirSync(fbEntry, { recursive: true });
    fs.writeFileSync(
      path.join(fbEntry, "index.js"),
      `import http from "node:http";
const port = Number(process.env.STUDIO_PORT);
const srv = http.createServer((req, res) => {
  if (req.url === "/healthz") {
    res.writeHead(200, {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "gamestudio://localhost",
    });
    res.end(JSON.stringify({ status: "ok", serverVersion: "0.5.0", pid: process.pid }));
    return;
  }
  res.writeHead(404).end();
});
srv.listen(port, "127.0.0.1");
process.on("SIGTERM", () => srv.close(() => process.exit(0)));
`,
      "utf8",
    );
    const port3 = await allocatePort();
    const fbMgr = new ServerManager({
      appVersion: "0.5.0",
      cwd: fbDir,
      env: {
        ...winSysEnv,
        GAMESTUDIO_PORT: String(port3),
        STUDIO_DATA_DIR: fbData,
        GAMESTUDIO_ROOT: fbDir,
        GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
        GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
        GAMESTUDIO_NODE_BIN: process.execPath,
      },
      startupTimeoutMs: 5000,
      nativeProcessSpawner: () => ({ ok: false, err: "simulated native failure" }),
    });
    try {
      const fbRes = await fbMgr.ensureLocalServer();
      expect(fbRes.started).toBe(true);
      expect(fbRes.runtimeInfo.localServerRunning).toBe(true);
      const fbLog = fs.readFileSync(path.join(fbData, "desktop-launch.log"), "utf8");
      expect(fbLog).toContain("simulated native failure");
      expect(fbLog).toContain("spawnMode=node_spawn_detached");
    } finally {
      await fbMgr.stopDaemonServerGracefully();
    }
  }, 20_000);

  it("matches legacy node.exe command lines when trustHealthyNode is true without matching non-node system services", () => {
    expect(
      matchesGameStudioCommand(
        '"D:\\legacy-tauri\\node.exe" "D:\\legacy-tauri\\legacy-server.js"',
        false,
      ),
    ).toBe(false);
    expect(
      matchesGameStudioCommand(
        '"D:\\legacy-tauri\\node.exe" "D:\\legacy-tauri\\legacy-server.js"',
        true,
      ),
    ).toBe(true);
    expect(
      matchesGameStudioCommand(
        '"C:\\Windows\\System32\\svchost.exe" -k netsvcs',
        true,
      ),
    ).toBe(false);
    expect(
      matchesGameStudioCommand("/usr/local/bin/node /custom/dir/index.js", true),
    ).toBe(true);
    expect(
      matchesGameStudioCommand(
        "C:\\Users\\Alice\\AppData\\Local\\Programs\\GameStudio\\resources\\server-runtime\\bin\\node.exe",
        false,
      ),
    ).toBe(true);
  });

  it("defaults macOS GUI storage to internal disk, keeps external opt-in async, and falls back with TCC guidance on EPERM", async () => {
    const defaultProbed: string[] = [];
    const defaultRes = resolveAccessibleStoragePaths({
      env: { HOME: "/Users/alice" },
      platform: "darwin",
      legacyDirExists: true,
      probeDir: (dirPath) => {
        defaultProbed.push(dirPath);
        return { ok: true };
      },
    });
    expect(defaultRes.fallbackUsed).toBe(false);
    expect(defaultRes.dataDir).toBe("/Users/alice/Library/Application Support/GameStudio");
    expect(defaultRes.userDataDir).toBe(
      "/Users/alice/Library/Application Support/GameStudio/desktop-electron",
    );
    expect(defaultRes.fallbackNotice).toBeNull();
    expect(defaultProbed.some((p) => p.startsWith("/Volumes/"))).toBe(false);

    // Explicit STUDIO_DATA_DIR on /Volumes uses it for server dataDir while decoupling GUI userDataDir to internal disk
    const explicitDataRes = resolveAccessibleStoragePaths({
      env: {
        HOME: "/Users/alice",
        STUDIO_DATA_DIR: "/Volumes/FData/MacStorage/GameStudioData",
      },
      platform: "darwin",
      probeDir: () => ({ ok: true }),
    });
    expect(explicitDataRes.fallbackUsed).toBe(false);
    expect(explicitDataRes.dataDir).toBe("/Volumes/FData/MacStorage/GameStudioData");
    expect(explicitDataRes.userDataDir).toBe(
      "/Users/alice/Library/Application Support/GameStudio/desktop-electron",
    );

    // Explicit GAMESTUDIO_ELECTRON_USER_DATA_DIR on /Volumes is honored when writable
    const explicitUdRes = resolveAccessibleStoragePaths({
      env: {
        HOME: "/Users/alice",
        STUDIO_DATA_DIR: "/Volumes/FData/MacStorage/GameStudioData",
        GAMESTUDIO_ELECTRON_USER_DATA_DIR: "/Volumes/FData/MacStorage/GameStudioData/desktop-electron",
      },
      platform: "darwin",
      probeDir: () => ({ ok: true }),
    });
    expect(explicitUdRes.fallbackUsed).toBe(false);
    expect(explicitUdRes.userDataDir).toBe(
      "/Volumes/FData/MacStorage/GameStudioData/desktop-electron",
    );

    // Legacy opt-in / explicit external env falls back cleanly with TCC guidance when EPERM
    const tccRes = resolveAccessibleStoragePaths({
      env: {
        HOME: "/Users/alice",
        GAMESTUDIO_USE_LEGACY_EXTERNAL_DATA_DIR: "1",
      },
      platform: "darwin",
      probeDir: (dirPath) =>
        dirPath.startsWith("/Volumes/")
          ? { ok: false, code: "EPERM", message: "Operation not permitted" }
          : { ok: true },
    });
    expect(tccRes.fallbackUsed).toBe(true);
    expect(tccRes.isRemovableVolumeTcc).toBe(true);
    expect(tccRes.dataDir).toBe("/Users/alice/Library/Application Support/GameStudio");
    expect(tccRes.userDataDir).toBe(
      "/Users/alice/Library/Application Support/GameStudio/desktop-electron",
    );
    expect(tccRes.fallbackNotice).toContain("可移除宗卷");

    // Bootstrap storage resolution performs zero /Volumes probes and emits migration hint
    const bootDefault = resolveBootstrapStoragePaths({
      env: { HOME: "/Users/alice" },
      platform: "darwin",
    });
    expect(bootDefault.guiDataDir).toBe("/Users/alice/Library/Application Support/GameStudio");
    expect(bootDefault.userDataDir).toBe(
      "/Users/alice/Library/Application Support/GameStudio/desktop-electron",
    );
    expect(bootDefault.pendingExternalDataDir).toBeNull();
    expect(bootDefault.pendingExternalUserDataDir).toBeNull();
    expect(bootDefault.migrationHint).toContain("desktop-electron");

    const bootExternal = resolveBootstrapStoragePaths({
      env: {
        HOME: "/Users/alice",
        STUDIO_DATA_DIR: "/Volumes/FData/MacStorage/GameStudioData",
      },
      platform: "darwin",
    });
    expect(bootExternal.guiDataDir).toBe("/Users/alice/Library/Application Support/GameStudio");
    expect(bootExternal.userDataDir).toBe(
      "/Users/alice/Library/Application Support/GameStudio/desktop-electron",
    );
    expect(bootExternal.pendingExternalDataDir).toBe("/Volumes/FData/MacStorage/GameStudioData");
    expect(bootExternal.pendingExternalUserDataDir).toBeNull();

    // Async probe after app.whenReady() handles writable explicit external dir and EPERM fallback
    const asyncOk = await resolveAccessibleStoragePathsAsync({
      env: {
        HOME: "/Users/alice",
        STUDIO_DATA_DIR: "/Volumes/FData/MacStorage/GameStudioData",
      },
      platform: "darwin",
      probeDirAsync: async () => ({ ok: true }),
    });
    expect(asyncOk.fallbackUsed).toBe(false);
    expect(asyncOk.dataDir).toBe("/Volumes/FData/MacStorage/GameStudioData");
    expect(asyncOk.userDataDir).toBe(
      "/Users/alice/Library/Application Support/GameStudio/desktop-electron",
    );

    const asyncTcc = await resolveAccessibleStoragePathsAsync({
      env: {
        HOME: "/Users/alice",
        STUDIO_DATA_DIR: "/Volumes/FData/MacStorage/GameStudioData",
      },
      platform: "darwin",
      probeDirAsync: async (dirPath) =>
        dirPath.startsWith("/Volumes/")
          ? { ok: false, code: "EPERM", message: "Operation not permitted" }
          : { ok: true },
    });
    expect(asyncTcc.fallbackUsed).toBe(true);
    expect(asyncTcc.isRemovableVolumeTcc).toBe(true);
    expect(asyncTcc.dataDir).toBe("/Users/alice/Library/Application Support/GameStudio");
    expect(asyncTcc.fallbackNotice).toContain("可移除宗卷");

    const fatalMsg = formatFatalBootstrapErrorMessage(
      Object.assign(new Error("unable to open database file (/Volumes/FData/MacStorage/GameStudioData/vault.db)"), {
        code: "ERR_SQLITE_ERROR",
        errcode: 14,
      }),
      "/Users/alice/Library/Application Support/GameStudio/desktop-launch.log",
      "darwin",
    );
    expect(fatalMsg.title).toBeTruthy();
    expect(fatalMsg.detail).toContain("可移除宗卷");
    expect(fatalMsg.detail).toContain("desktop-launch.log");
  });

  it("guards main.ts against trayController TDZ and sync top-level /Volumes probing before app.whenReady()", async () => {
    let trayController: { destroy: () => void } | null = null;
    let exitedCode: number | null = null;
    const quitCoordinator = createGracefulQuitCoordinator({
      timeoutMs: 1000,
      onBeforeCleanup: () => {
        trayController?.destroy();
      },
      stopBrowserManager: async () => undefined,
      flushMainCookies: async () => undefined,
      stopBrowserBridge: async () => undefined,
      releaseInstanceLock: async () => undefined,
      exitApp: (code) => {
        exitedCode = code;
      },
    });
    await expect(quitCoordinator.shutdownAndExit(0)).resolves.toBeUndefined();
    expect(exitedCode).toBe(0);

    const mainSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, "../src/main.ts"),
      "utf8",
    );
    const whenReadyIdx = mainSrc.indexOf("await app.whenReady()");
    expect(whenReadyIdx).toBeGreaterThan(0);
    const beforeReady = mainSrc.slice(0, whenReadyIdx);
    const afterReady = mainSrc.slice(whenReadyIdx);

    expect(beforeReady).toContain("resolveBootstrapStoragePaths(");
    expect(beforeReady).not.toContain("resolveAccessibleStoragePaths(");
    expect(beforeReady).not.toContain("LEGACY_LOCAL_DATA_DIR");
    expect(afterReady).toContain("resolveAccessibleStoragePathsAsync(");

    const trayDeclIdx = mainSrc.indexOf("let trayController");
    const quitCoordIdx = mainSrc.indexOf("createGracefulQuitCoordinator(");
    expect(trayDeclIdx).toBeGreaterThan(-1);
    expect(quitCoordIdx).toBeGreaterThan(-1);
    expect(trayDeclIdx).toBeLessThan(quitCoordIdx);
  });

  it("classifies GameStudio server processes strictly and refuses unrelated node or non-node services", () => {
    expect(isAccessDeniedOutput("ERROR: The process with PID 1234 could not be terminated. Reason: Access is denied.")).toBe(true);
    expect(isAccessDeniedOutput("错误: 无法终止 PID 为 1234 的进程。原因: 拒绝访问。")).toBe(true);
    expect(isAccessDeniedOutput("kill EPERM")).toBe(true);
    expect(isAccessDeniedOutput("SUCCESS: The process has been terminated.")).toBe(false);

    expect(
      resolveWindowsSystemBinary("taskkill.exe", {
        SystemRoot: "Z:\\__gamestudio_nonexistent_windows_root__",
      }),
    ).toBe("taskkill.exe");
    const resolvedWinTaskkill = resolveWindowsSystemBinary("taskkill.exe", {
      SystemRoot: "C:\\Windows",
    });
    if (process.platform === "win32") {
      expect(resolvedWinTaskkill).toBe("C:\\Windows\\System32\\taskkill.exe");
    } else {
      expect(resolvedWinTaskkill).toBe("taskkill.exe");
    }

    // Strong GameStudio Windows & cross-platform signatures
    expect(
      classifyGameStudioServerProcess({
        pid: 4001,
        imageName: "node.exe",
        executablePath: "C:\\Users\\Alice\\AppData\\Local\\GameStudio\\server-runtime\\bin\\node.exe",
        commandLine: "node.exe index.js",
      }).matched,
    ).toBe(true);
    expect(
      classifyGameStudioServerProcess({
        pid: 4002,
        imageName: "node.exe",
        executablePath: "C:\\Program Files\\nodejs\\node.exe",
        commandLine: '"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\Alice\\AppData\\Local\\Programs\\GameStudio\\resources\\server-runtime\\apps\\server\\dist\\index.js"',
      }).matched,
    ).toBe(true);
    expect(
      classifyGameStudioServerProcess(
        {
          pid: 4003,
          imageName: "node.exe",
          executablePath: "C:\\Program Files\\nodejs\\node.exe",
          commandLine: '"node.exe" "D:\\custom\\apps\\server\\dist\\index.js"',
        },
        { dataDir: "C:\\Users\\Alice\\.gamestudio" },
      ).matched,
    ).toBe(true);
    expect(
      classifyGameStudioServerProcess(
        {
          pid: 4004,
          imageName: "node.exe",
          executablePath: "C:\\Users\\Alice\\.gamestudio\\runtime\\node.exe",
          commandLine: "node.exe server.js",
        },
        { dataDir: "C:\\Users\\Alice\\.gamestudio" },
      ).matched,
    ).toBe(true);

    // Unrelated node process MUST NOT match even when path mentions gamestudio loosely or probeConfirmedGameStudio is true
    expect(
      classifyGameStudioServerProcess(
        {
          pid: 4010,
          imageName: "node.exe",
          executablePath: "C:\\Program Files\\nodejs\\node.exe",
          commandLine: '"C:\\Program Files\\nodejs\\node.exe" "C:\\dev\\gamestudio-blog\\server.js"',
        },
        { probeConfirmedGameStudio: true },
      ).matched,
    ).toBe(false);

    // PID reuse guard: recorded pid pointing to an unrelated node script MUST NOT match
    expect(
      classifyGameStudioServerProcess(
        {
          pid: 4011,
          imageName: "node.exe",
          executablePath: "C:\\Program Files\\nodejs\\node.exe",
          commandLine: '"node.exe" "C:\\other-project\\dev-server.js"',
        },
        { recordedPids: new Set([4011]), probeConfirmedGameStudio: true },
      ).matched,
    ).toBe(false);

    // Non-node process MUST NOT match even if path/cmd happens to mention gamestudio
    expect(
      classifyGameStudioServerProcess(
        {
          pid: 4012,
          imageName: "svchost.exe",
          executablePath: "C:\\Windows\\System32\\svchost.exe",
          commandLine: "svchost.exe -k gamestudio",
        },
        { probeConfirmedGameStudio: true },
      ).matched,
    ).toBe(false);

    // Elevated / inaccessible node process when /healthz confirmed GameStudio signature
    expect(
      classifyGameStudioServerProcess(
        {
          pid: 4013,
          imageName: "node.exe",
          executablePath: null,
          commandLine: null,
          accessDenied: true,
        },
        { probeConfirmedGameStudio: true },
      ).matched,
    ).toBe(true);

    // Self & parent PID are always rejected
    expect(
      classifyGameStudioServerProcess(
        {
          pid: process.pid,
          imageName: "node",
          executablePath: "/opt/gamestudio/server-runtime/bin/node",
          commandLine: "node /opt/gamestudio/server-runtime/apps/server/dist/index.js",
        },
        { selfPid: process.pid },
      ).matched,
    ).toBe(false);
  });

  it("cleans dead/corrupt pid and lock files without removing a lock owned by a live process", () => {
    const dir = mkTempDir("gs-lock-clean-");
    const pidFile = path.join(dir, "gamestudio-server.pid");
    const lockFile = serverLockFilePath(dir);
    expect(lockFile).toBe(path.join(dir, "server.lock"));

    // Dead PID + corrupt JSON -> both cleaned
    fs.writeFileSync(pidFile, JSON.stringify({ pid: 999991, port: 3900 }), "utf8");
    fs.writeFileSync(lockFile, "{corrupt-json", "utf8");
    const res1 = cleanupStaleServerPidAndLockFiles(dir, {
      expectedPort: 3900,
      isPidAliveFn: () => false,
    });
    expect(res1).toEqual({ removedPidFile: true, removedLockFile: true });
    expect(fs.existsSync(pidFile)).toBe(false);
    expect(fs.existsSync(lockFile)).toBe(false);

    // Live unrelated PID -> preserved
    fs.writeFileSync(pidFile, JSON.stringify({ pid: 55555, port: 3900 }), "utf8");
    fs.writeFileSync(lockFile, JSON.stringify({ pid: 55555, port: 3900 }), "utf8");
    const res2 = cleanupStaleServerPidAndLockFiles(dir, {
      expectedPort: 3900,
      isPidAliveFn: (pid) => pid === 55555,
    });
    expect(res2).toEqual({ removedPidFile: false, removedLockFile: false });
    expect(fs.existsSync(pidFile)).toBe(true);
    expect(fs.existsSync(lockFile)).toBe(true);

    // Confirmed stopped PID -> cleaned even if OS transiently reports PID alive (Windows PID reuse)
    const res3 = cleanupStaleServerPidAndLockFiles(dir, {
      expectedPort: 3900,
      stoppedPids: new Set([55555]),
      isPidAliveFn: (pid) => pid === 55555,
    });
    expect(res3).toEqual({ removedPidFile: true, removedLockFile: true });
    expect(fs.existsSync(pidFile)).toBe(false);
    expect(fs.existsSync(lockFile)).toBe(false);
  });

  it("rejects generic /healthz without GameStudio fields as port_occupied_by_other", async () => {
    const genericSrv = http.createServer((req, res) => {
      if (req.url === "/healthz") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "ok" }));
        return;
      }
      res.writeHead(404).end();
    });
    servers.push(genericSrv);
    await new Promise<void>((r) => genericSrv.listen(0, "127.0.0.1", r));
    const genericPort = (genericSrv.address() as { port: number }).port;

    const probe = await probeLocalServerInfo(genericPort);
    expect(probe.probe).toBe("port_occupied_by_other");
  });

  it("auto-stops legacy v0.4.12 GameStudio server, cleans stale pid/lock files, and starts healthy new server on the same port", async () => {
    const rootDir = mkTempDir("gs-mgr-v0412-upgrade-");
    const dataDir = path.join(rootDir, "data");
    fs.mkdirSync(dataDir, { recursive: true });
    const legacyDir = path.join(rootDir, "legacy-gamestudio-0412", "server-runtime", "apps", "server", "dist");
    const newDir = path.join(rootDir, "new-app");
    const newEntryDir = path.join(newDir, "apps", "server", "dist");
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.mkdirSync(newEntryDir, { recursive: true });

    const probeSrv = http.createServer();
    await new Promise<void>((r) => probeSrv.listen(0, "127.0.0.1", r));
    const port = (probeSrv.address() as { port: number }).port;
    await new Promise<void>((r) => probeSrv.close(() => r()));

    const legacyScript = path.join(legacyDir, "index.js");
    fs.writeFileSync(
      legacyScript,
      `import http from "node:http";
const srv = http.createServer((req, res) => {
  if (req.url === "/healthz") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok", serverVersion: "0.4.12", runnersOnline: 0 }));
    return;
  }
  res.writeHead(404).end();
});
srv.listen(${port}, "127.0.0.1");
process.on("SIGTERM", () => srv.close(() => process.exit(0)));
`,
      "utf8",
    );
    fs.writeFileSync(
      path.join(newEntryDir, "index.js"),
      `import http from "node:http";
const port = Number(process.env.STUDIO_PORT);
const srv = http.createServer((req, res) => {
  if (req.url === "/healthz") {
    res.writeHead(200, {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "gamestudio://localhost",
    });
    res.end(JSON.stringify({ status: "ok", serverVersion: "0.6.1", pid: process.pid, runnersOnline: 0 }));
    return;
  }
  res.writeHead(404).end();
});
srv.listen(port, "127.0.0.1");
process.on("SIGTERM", () => srv.close(() => process.exit(0)));
`,
      "utf8",
    );

    const legacyChild = spawn(process.execPath, [legacyScript], {
      cwd: path.dirname(legacyScript),
      windowsHide: true,
      stdio: "ignore",
    });
    const oldPid = legacyChild.pid!;
    expect(oldPid).toBeGreaterThan(0);

    // Wait until legacy v0.4.12 server is listening
    const waitDeadline = Date.now() + 5000;
    while (Date.now() < waitDeadline) {
      const p = await probeLocalServerInfo(port);
      if (p.probe === "healthy" && p.serverVersion === "0.4.12") break;
      await new Promise((r) => setTimeout(r, 80));
    }
    fs.writeFileSync(path.join(dataDir, "gamestudio-server.pid"), JSON.stringify({ pid: oldPid, port }), "utf8");
    fs.writeFileSync(path.join(dataDir, "server.lock"), JSON.stringify({ pid: oldPid, port }), "utf8");

    const mgr = new ServerManager({
      appVersion: "0.6.1",
      cwd: newDir,
      env: {
        ...process.env,
        GAMESTUDIO_PORT: String(port),
        STUDIO_DATA_DIR: dataDir,
        GAMESTUDIO_ROOT: newDir,
        GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
        GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
        GAMESTUDIO_NODE_BIN: process.execPath,
      },
      startupTimeoutMs: 8000,
    });

    try {
      const res = await mgr.ensureLocalServer();
      expect(res.started).toBe(true);
      expect(res.runtimeInfo.localServerRunning).toBe(true);
      expect(res.runtimeInfo.lastServerError).toBeNull();
      expect(res.runtimeInfo.staleServer ?? null).toBeNull();
      expect(res.runtimeInfo.corsAllowsElectron).toBe(true);
      expect(res.runtimeInfo.serverVersion).toBe("0.6.1");
      expect(res.runtimeInfo.activePort).toBe(port);
      expect(mgr.getDaemonPid()).not.toBe(oldPid);
      // Old PID must be gone and stale pid/lock files must have been removed
      let oldAlive = true;
      try {
        process.kill(oldPid, 0);
      } catch {
        oldAlive = false;
      }
      expect(oldAlive).toBe(false);
      expect(fs.existsSync(path.join(dataDir, "gamestudio-server.pid"))).toBe(false);
      expect(fs.existsSync(path.join(dataDir, "server.lock"))).toBe(false);
    } finally {
      await mgr.stopDaemonServerGracefully();
      await forceKillTestPid(oldPid, legacyChild);
    }
  }, 20_000);

  it("refuses to kill an unrelated node listener on the configured port even if /healthz looks legacy", async () => {
    const dir = mkTempDir("gs-mgr-unrelated-");
    const unrelatedDir = path.join(dir, "totally-other-service");
    fs.mkdirSync(unrelatedDir, { recursive: true });
    const unrelatedScript = path.join(unrelatedDir, "worker.js");
    const probeSrv = http.createServer();
    await new Promise<void>((r) => probeSrv.listen(0, "127.0.0.1", r));
    const port = (probeSrv.address() as { port: number }).port;
    await new Promise<void>((r) => probeSrv.close(() => r()));

    fs.writeFileSync(
      unrelatedScript,
      `import http from "node:http";
const srv = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ status: "ok", serverVersion: "0.4.12" }));
});
srv.listen(${port}, "127.0.0.1");
process.on("SIGTERM", () => srv.close(() => process.exit(0)));
`,
      "utf8",
    );
    const otherProc = spawn(process.execPath, [unrelatedScript], {
      cwd: TEMP_BASE,
      windowsHide: true,
      stdio: "ignore",
    });
    const otherPid = otherProc.pid!;
    try {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const p = await probeLocalServerInfo(port);
        if (p.probe === "healthy") break;
        await new Promise((r) => setTimeout(r, 80));
      }

      const appDir = path.join(dir, "new-app");
      fs.mkdirSync(path.join(appDir, "apps", "server", "dist"), { recursive: true });
      fs.writeFileSync(path.join(appDir, "apps", "server", "dist", "index.js"), "", "utf8");

      const mgr = new ServerManager({
        appVersion: "0.6.1",
        cwd: appDir,
        env: {
          ...process.env,
          GAMESTUDIO_PORT: String(port),
          STUDIO_DATA_DIR: path.join(dir, "data"),
          GAMESTUDIO_ROOT: appDir,
          GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
          GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
        },
      });
      const res = await mgr.ensureLocalServer();
      expect(res.started).toBe(false);
      expect(res.runtimeInfo.localServerRunning).toBe(false);
      expect(res.runtimeInfo.staleServer?.matchedSignature).toBe(false);
      expect(res.runtimeInfo.staleServer?.pid).toBe(otherPid);
      expect(res.runtimeInfo.lastServerError).toContain("未匹配 GameStudio");
      // Unrelated process MUST still be alive!
      expect(() => process.kill(otherPid, 0)).not.toThrow();
    } finally {
      await forceKillTestPid(otherPid, otherProc);
    }
  }, 15_000);

  it("surfaces accessDenied metadata on startup failure and recovers via stopStaleServerAndRetry with elevation", async () => {
    const dir = mkTempDir("gs-mgr-eacces-");
    const dataDir = path.join(dir, "data");
    const entryDir = path.join(dir, "apps", "server", "dist");
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(entryDir, { recursive: true });
    fs.writeFileSync(
      path.join(entryDir, "index.js"),
      `import http from "node:http";
const port = Number(process.env.STUDIO_PORT);
const srv = http.createServer((req, res) => {
  if (req.url === "/healthz") {
    res.writeHead(200, {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "gamestudio://localhost",
    });
    res.end(JSON.stringify({ status: "ok", serverVersion: "0.6.1", pid: process.pid }));
    return;
  }
  res.writeHead(404).end();
});
srv.listen(port, "127.0.0.1");
process.on("SIGTERM", () => srv.close(() => process.exit(0)));
`,
      "utf8",
    );

    const probeSrv = http.createServer();
    await new Promise<void>((r) => probeSrv.listen(0, "127.0.0.1", r));
    const port = (probeSrv.address() as { port: number }).port;
    await new Promise<void>((r) => probeSrv.close(() => r()));

    fs.writeFileSync(path.join(dataDir, "gamestudio-server.pid"), JSON.stringify({ pid: 42424, port }), "utf8");
    fs.writeFileSync(path.join(dataDir, "server.lock"), JSON.stringify({ pid: 42424, port }), "utf8");

    let oldAlive = true;
    const killPrompts: boolean[] = [];
    const mgr = new ServerManager({
      appVersion: "0.6.1",
      cwd: dir,
      env: {
        ...process.env,
        GAMESTUDIO_PORT: String(port),
        STUDIO_DATA_DIR: dataDir,
        GAMESTUDIO_ROOT: dir,
        GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
        GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
        GAMESTUDIO_NODE_BIN: process.execPath,
      },
      probeFn: async (p) => {
        if (oldAlive) {
          return makeHealthyProbe({
            serverVersion: "0.4.12",
            corsAllowsElectron: false,
            serverPid: 42424,
          });
        }
        return probeLocalServerInfo(p);
      },
      processOps: {
        platform: "win32",
        findListeningPids: () => (oldAlive ? [42424] : []),
        inspectProcess: (pid) => ({
          pid,
          imageName: "node.exe",
          executablePath: "C:\\Users\\Alice\\AppData\\Local\\GameStudio\\server-runtime\\bin\\node.exe",
          commandLine: '"node.exe" "C:\\Users\\Alice\\AppData\\Local\\GameStudio\\server-runtime\\apps\\server\\dist\\index.js"',
        }),
        isPidAlive: (pid) => {
          if (pid === 42424) return oldAlive;
          try {
            process.kill(pid, 0);
            return true;
          } catch {
            return false;
          }
        },
        killProcess: async (pid, opts) => {
          if (pid !== 42424) {
            await forceKillTestPid(pid);
            return { ok: true, exited: true, accessDenied: false, error: null };
          }
          killPrompts.push(Boolean(opts.allowElevationPrompt));
          if (!opts.allowElevationPrompt) {
            return {
              ok: false,
              exited: false,
              accessDenied: true,
              error: "Access is denied",
            };
          }
          oldAlive = false;
          return {
            ok: true,
            exited: true,
            accessDenied: false,
            usedElevation: true,
            error: null,
          };
        },
      },
      startupTimeoutMs: 6000,
    });

    try {
      const first = await mgr.ensureLocalServer();
      expect(first.started).toBe(false);
      expect(first.runtimeInfo.localServerRunning).toBe(false);
      expect(first.runtimeInfo.corsAllowsElectron).toBe(false);
      expect(first.runtimeInfo.staleServer).toMatchObject({
        port,
        serverVersion: "0.4.12",
        pid: 42424,
        matchedSignature: true,
        accessDenied: true,
        requiresElevation: true,
        stopAttempted: true,
      });
      expect(first.runtimeInfo.lastServerError).toContain("42424");
      expect(first.runtimeInfo.lastServerError).toContain("结束旧服务并重试");
      expect(killPrompts).toEqual([false]);

      // One-click recovery passes allowElevationPrompt: true, cleans stale locks, starts healthy server
      const second = await mgr.stopStaleServerAndRetry({ pid: 42424 });
      expect(second.started).toBe(true);
      expect(second.runtimeInfo.localServerRunning).toBe(true);
      expect(second.runtimeInfo.lastServerError).toBeNull();
      expect(second.runtimeInfo.staleServer).toBeNull();
      expect(second.runtimeInfo.corsAllowsElectron).toBe(true);
      expect(killPrompts).toEqual([false, true]);
      expect(fs.existsSync(path.join(dataDir, "gamestudio-server.pid"))).toBe(false);
      expect(fs.existsSync(path.join(dataDir, "server.lock"))).toBe(false);
    } finally {
      const spawnedPid = mgr.getDaemonPid();
      await mgr.stopDaemonServerGracefully();
      if (spawnedPid && spawnedPid !== 42424) {
        await forceKillTestPid(spawnedPid);
      }
    }
  }, 15_000);

  it("spawnLocalServerOnPort never reports success when an incompatible corsAllowsElectron=false server answers", async () => {
    const dir = mkTempDir("gs-mgr-nocors-spawn-");
    const entryDir = path.join(dir, "apps", "server", "dist");
    fs.mkdirSync(entryDir, { recursive: true });
    fs.writeFileSync(path.join(entryDir, "index.js"), "setTimeout(() => {}, 5000);\n", "utf8");

    let callCount = 0;
    const mgr = new ServerManager({
      appVersion: "0.6.1",
      cwd: dir,
      env: {
        ...process.env,
        GAMESTUDIO_PORT: "49999",
        STUDIO_DATA_DIR: path.join(dir, "data"),
        GAMESTUDIO_ROOT: dir,
        GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
        GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
        GAMESTUDIO_NODE_BIN: process.execPath,
      },
      probeFn: async () => {
        callCount += 1;
        if (callCount === 1) {
          return {
            probe: "down",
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
          };
        }
        return makeHealthyProbe({
          serverVersion: "0.4.12",
          corsAllowsElectron: false,
          serverPid: 8888,
        });
      },
    });

    try {
      await expect(mgr.spawnLocalServerOnPort(49999, 600)).rejects.toThrow(/0\.4\.12|不兼容|跨域/);
    } finally {
      const spawnedPid = mgr.getDaemonPid();
      await mgr.stopDaemonServerGracefully();
      if (spawnedPid) {
        await forceKillTestPid(spawnedPid);
      }
    }
  });

  it("checks install dir writability accurately for non-.app dirs and rejects macOS AppTranslocation", () => {
    const dir = mkTempDir("gs-writable-check-");
    expect(isInstallDirWritable(dir)).toBe(true);
    expect(
      isMacAppTranslocated(
        "/private/var/folders/xx/T/AppTranslocation/ABC/d/GameStudio.app",
      ),
    ).toBe(true);
    expect(
      isInstallDirWritable(
        "/private/var/folders/xx/T/AppTranslocation/ABC/d/GameStudio.app",
      ),
    ).toBe(false);
    expect(
      shouldPreserveLaunchAgentOnMacUpdate({
        platform: "darwin",
        launchAgentLoaded: true,
        distinctDataDir: null,
        devKeepLaunchAgent: false,
      }),
    ).toBe(true);
    expect(
      shouldPreserveLaunchAgentOnMacUpdate({
        platform: "win32",
        launchAgentLoaded: true,
        distinctDataDir: "/other",
        devKeepLaunchAgent: true,
      }),
    ).toBe(false);
    const cleanEnv = buildCleanRelaunchEnv({
      PATH: "/usr/bin",
      ELECTRON_RUN_AS_NODE: "1",
      NODE_OPTIONS: "--inspect",
      GAMESTUDIO_WEB_DEV_URL: "http://localhost:5173",
      HOME: "/Users/test",
    });
    expect(cleanEnv.PATH).toBe("/usr/bin");
    expect(cleanEnv.HOME).toBe("/Users/test");
    expect(cleanEnv.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(cleanEnv.NODE_OPTIONS).toBeUndefined();
    expect(cleanEnv.GAMESTUDIO_WEB_DEV_URL).toBeUndefined();
  });

  it("retries collectDiagnostics /healthz probe once when first read times out", async () => {
    const dir = mkTempDir("gs-diag-retry-");
    const calls: Array<{ port: number; timeouts?: { connectMs?: number; readMs?: number } }> = [];
    const mgr = new ServerManager({
      appVersion: "0.9.6",
      cwd: dir,
      dataDir: path.join(dir, "data"),
      env: { ...process.env, STUDIO_DATA_DIR: path.join(dir, "data") },
      probeFn: async (port, timeouts) => {
        calls.push({ port, timeouts });
        if (calls.length === 1) {
          return {
            probe: "port_occupied_by_other",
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
            error: "Timed out reading /healthz",
          };
        }
        return {
          probe: "healthy",
          serverVersion: "0.9.6",
          webBuildId: "test-build",
          webBuiltAtMs: Date.now(),
          serverCodeStale: false,
          serverDistStale: false,
          serverSourceAhead: false,
          pendingMigrationsCount: 0,
          buildMismatch: false,
          corsAllowsElectron: true,
          serverPid: 12345,
          isGameStudioHealthz: true,
        };
      },
    });
    const diag = await mgr.collectDiagnostics({ isPackaged: true });
    expect(calls).toHaveLength(2);
    expect(diag.localServerRunning).toBe(true);
    expect(diag.probe.probe).toBe("healthy");
    expect(diag.probe.corsAllowsElectron).toBe(true);
    expect(calls[0]?.timeouts).toEqual({ connectMs: 1000, readMs: 2500 });
    expect(calls[1]?.timeouts).toEqual({ connectMs: 1000, readMs: 3000 });
  });
});
