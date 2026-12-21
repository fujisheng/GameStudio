import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildEnrichedPathWith,
  compareSemverStrings,
  findNodeBinaryForRootWith,
  parseIso8601UtcMs,
  parseNodeSemver,
  resolveDataDirWith,
  resolveServerPort,
  resolveStudioRootWith,
  resolveUserDataDir,
  resolveWebDistDir,
  stripWindowsVerbatimPrefix,
} from "../src/paths.js";
import {
  ServerManager,
  clearPendingServerUpgradeMarker,
  hasPendingServerUpgradeMarker,
  parseWindowsNetstatListeningPids,
  plistProgramArgumentsExist,
  probeLocalServerInfo,
  readLaunchFailureExcerpt,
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

afterEach(async () => {
  while (servers.length > 0) {
    const srv = servers.pop()!;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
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
      resolveDataDirWith({ explicitEnv: "/tmp/custom", homeDir: "/home/u", legacyDirExists: true }),
    ).toBe("/tmp/custom");
    expect(
      resolveDataDirWith({ explicitEnv: null, homeDir: "/home/u", legacyDirExists: false }),
    ).toBe(path.join("/home/u", ".gamestudio"));

    expect(resolveUserDataDir({}, "/data/gs")).toBe(path.join("/data/gs", "desktop-electron"));
    expect(
      resolveUserDataDir({ GAMESTUDIO_ELECTRON_USER_DATA_DIR: "/data/custom-ud" }, "/data/gs"),
    ).toBe(path.resolve("/data/custom-ud"));

    const macPath = buildEnrichedPathWith({
      nodeBin: "/opt/node/bin/node",
      isWindows: false,
      homeDir: "/Users/dev",
      existingPath: "/custom/bin:/opt/homebrew/bin",
    });
    expect(macPath.startsWith("/opt/node/bin:/Users/dev/.local/bin:/opt/homebrew/bin")).toBe(true);
    expect(macPath.split(":").filter((x) => x === "/opt/homebrew/bin")).toHaveLength(1);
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
        isFile,
      }),
    ).toEqual({ root: "/repo", source: "env" });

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
        res.writeHead(200, { "Content-Type": "application/json" });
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
    res.writeHead(200, { "Content-Type": "application/json" });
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
});
