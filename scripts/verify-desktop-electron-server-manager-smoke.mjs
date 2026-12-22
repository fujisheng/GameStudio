#!/usr/bin/env node
/**
 * Cross-platform Electron ServerManager detached-launch smoke test.
 *
 * Verifies the real packaged-layout startup path on macOS, Linux, and Windows:
 * 1. Stages a mock Electron layout `<workDir>/MockApp/GameStudio(.exe)` +
 *    `<workDir>/MockApp/resources/server-runtime` and a Unicode/space data dir
 *    `<workDir>/测试 用户 Data`;
 * 2. Spawns a short-lived launcher Node process that imports compiled
 *    `apps/desktop-electron/dist/server-manager.js`, calls `ensureLocalServer()`
 *    with `resourceDir: null` (exercising `<exeDir>/resources/server-runtime`
 *    resolution and mixed-case Windows `Path` handling), prints metadata, and exits 0;
 * 3. After the launcher exits, asserts the server is STILL alive and responds to
 *    `GET /healthz` with `Origin: gamestudio://localhost` and matching
 *    `Access-Control-Allow-Origin: gamestudio://localhost` (on Windows, exercising
 *    native Win32 `CreateProcessW(CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP)`
 *    via `gs_unity_surface.node` so the server survives parent exit without a
 *    visible console);
 * 4. Asserts `desktop-launch.log` and `server-daemon.log` exist and are non-empty,
 *    and `POST /api/auth/login` succeeds with `Origin: gamestudio://localhost`;
 * 5. Calls `ServerManager.stopDaemonServerGracefully()` and asserts `/healthz` stops.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { stageDesktopServerRuntime } from "./stage-desktop-server.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = path.resolve(SCRIPT_DIR, "..");

function getTempBase() {
  return process.env.TMPDIR?.trim() || process.env.RUNNER_TEMP?.trim() || os.tmpdir();
}

async function getFreePort() {
  return await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close(() => reject(new Error("Failed to allocate free TCP port")));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function readFileTail(filePath, maxLines = 40) {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const lines = raw.split(/\r?\n/);
    return lines.slice(Math.max(0, lines.length - maxLines)).join("\n");
  } catch {
    return "(missing or unreadable)";
  }
}

function normalizeEntryComparePath(rawPath) {
  const trimmed = String(rawPath || "").trim();
  const stripped = /^\\\\\?\\[A-Za-z]:[\\/]/.test(trimmed)
    ? trimmed.slice(4)
    : trimmed;
  const resolved = path.resolve(stripped);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

export async function runServerManagerSmoke(options = {}) {
  const repoRoot = path.resolve(options.repoRoot || DEFAULT_REPO_ROOT);
  const timeoutMs = Number(options.timeoutMs || 30_000);
  const serverManagerDistPath = path.join(
    repoRoot,
    "apps/desktop-electron/dist/server-manager.js",
  );
  if (!fs.existsSync(serverManagerDistPath)) {
    throw new Error(
      `Missing compiled ServerManager at ${serverManagerDistPath}. Run 'npm run desktop:electron:build' first.`,
    );
  }

  const baseTmp = getTempBase();
  fs.mkdirSync(baseTmp, { recursive: true });
  const workDir = options.workDir
    ? path.resolve(options.workDir)
    : fs.mkdtempSync(path.join(baseTmp, "gs-sm-smoke-"));
  const ownedWorkDir = !options.workDir;

  const mockAppDir = path.join(workDir, "MockApp");
  const mockExePath = path.join(
    mockAppDir,
    process.platform === "win32" ? "GameStudio.exe" : "GameStudio",
  );
  const mockResourcesDir = path.join(mockAppDir, "resources");
  const mockRuntimeDir = path.join(mockResourcesDir, "server-runtime");
  const isolatedCwd = path.join(workDir, "isolated cwd");
  const unicodeDataDir = path.join(workDir, "测试 用户 Data");
  const runtimeTmpDir = path.join(workDir, "runtime tmp");
  fs.mkdirSync(mockResourcesDir, { recursive: true });
  fs.mkdirSync(isolatedCwd, { recursive: true });
  fs.mkdirSync(unicodeDataDir, { recursive: true });
  fs.mkdirSync(runtimeTmpDir, { recursive: true });
  fs.writeFileSync(mockExePath, "mock-exe", "utf8");

  const addonSrc = path.join(
    repoRoot,
    "apps/desktop-electron/native/gs_unity_surface.node",
  );
  if (fs.existsSync(addonSrc)) {
    const mockAddonDir = path.join(mockResourcesDir, "app", "native");
    fs.mkdirSync(mockAddonDir, { recursive: true });
    fs.copyFileSync(addonSrc, path.join(mockAddonDir, "gs_unity_surface.node"));
  } else if (process.platform === "win32") {
    throw new Error(
      `Missing compiled Windows native addon at ${addonSrc}. Run 'npm run desktop:electron:build' first.`,
    );
  }

  if (options.runtimeDir) {
    fs.cpSync(path.resolve(options.runtimeDir), mockRuntimeDir, {
      recursive: true,
      dereference: true,
    });
  } else {
    stageDesktopServerRuntime({
      repoRoot,
      outputDir: mockRuntimeDir,
    });
  }

  const port = await getFreePort();
  const adminPassword = "smoke-manager-password";
  const serverManagerUrl = pathToFileURL(serverManagerDistPath).href;

  const launcherCode = `
import { ServerManager } from ${JSON.stringify(serverManagerUrl)};
const pkgVersion = "0.5.0";
const mgr = new ServerManager({
  appVersion: pkgVersion,
  resourceDir: null,
  execPath: process.env.GS_MOCK_EXE,
  cwd: process.env.GS_ISOLATED_CWD,
  startupTimeoutMs: ${JSON.stringify(timeoutMs)},
  env: {
    ...process.env,
    GAMESTUDIO_PORT: process.env.GS_TEST_PORT,
    STUDIO_DATA_DIR: process.env.GS_DATA_DIR,
    STUDIO_DISCOVERY_ENABLED: "false",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: process.env.GS_ADMIN_PASSWORD,
    GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
    GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
    TMPDIR: process.env.GS_RUNTIME_TMP,
    TEMP: process.env.GS_RUNTIME_TMP,
    TMP: process.env.GS_RUNTIME_TMP,
  },
});
const res = await mgr.ensureLocalServer();
console.log(JSON.stringify({
  started: res.started,
  pid: mgr.getDaemonPid(),
  runtimeInfo: res.runtimeInfo,
}));
if (!res.runtimeInfo.localServerRunning) {
  process.exit(2);
}
process.exit(0);
`;

  const { ServerManager } = await import(serverManagerUrl);
  const cleanupMgr = new ServerManager({
    appVersion: "0.5.0",
    resourceDir: null,
    execPath: mockExePath,
    cwd: isolatedCwd,
    env: {
      ...process.env,
      GAMESTUDIO_PORT: String(port),
      STUDIO_DATA_DIR: unicodeDataDir,
      GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
      GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
    },
  });

  try {
    const launcherRes = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", launcherCode],
      {
        cwd: isolatedCwd,
        encoding: "utf8",
        windowsHide: true,
        timeout: timeoutMs + 15_000,
        env: {
          ...process.env,
          GS_MOCK_EXE: mockExePath,
          GS_ISOLATED_CWD: isolatedCwd,
          GS_TEST_PORT: String(port),
          GS_DATA_DIR: unicodeDataDir,
          GS_ADMIN_PASSWORD: adminPassword,
          GS_RUNTIME_TMP: runtimeTmpDir,
        },
      },
    );

    if (launcherRes.status !== 0) {
      throw new Error(
        `Launcher exited with status=${launcherRes.status}:\nstdout=${launcherRes.stdout}\nstderr=${launcherRes.stderr}`,
      );
    }

    const lines = (launcherRes.stdout || "")
      .trim()
      .split(/\r?\n/)
      .filter(Boolean);
    const launchMeta = JSON.parse(lines[lines.length - 1] || "{}");
    if (!launchMeta.started || !launchMeta.runtimeInfo?.localServerRunning) {
      throw new Error(`Unexpected launch result: ${JSON.stringify(launchMeta)}`);
    }

    // Confirm server survives after short-lived launcher exits and sends Electron CORS header
    await new Promise((r) => setTimeout(r, 800));
    const healthRes = await fetch(`http://127.0.0.1:${port}/healthz`, {
      cache: "no-store",
      headers: { Origin: "gamestudio://localhost" },
    });
    if (healthRes.status !== 200) {
      throw new Error(`Expected /healthz 200 after launcher exit, got ${healthRes.status}`);
    }
    const allowOrigin = healthRes.headers.get("access-control-allow-origin");
    if (allowOrigin !== "gamestudio://localhost") {
      throw new Error(
        `Expected Access-Control-Allow-Origin: gamestudio://localhost, got ${String(allowOrigin)}`,
      );
    }
    const healthBody = await healthRes.json();
    if (healthBody?.status !== "ok") {
      throw new Error(`Unexpected /healthz body: ${JSON.stringify(healthBody)}`);
    }

    const serverLogPath = path.join(unicodeDataDir, "server-daemon.log");
    const launchLogPath = path.join(unicodeDataDir, "desktop-launch.log");
    if (!fs.existsSync(launchLogPath) || fs.statSync(launchLogPath).size === 0) {
      throw new Error(`Missing or empty desktop-launch.log at ${launchLogPath}`);
    }
    if (!fs.existsSync(serverLogPath) || fs.statSync(serverLogPath).size === 0) {
      throw new Error(`Missing or empty server-daemon.log at ${serverLogPath}`);
    }
    const launchLogText = fs.readFileSync(launchLogPath, "utf8");
    const spawnModeMatch = launchLogText.match(/spawnMode=([A-Za-z0-9_]+)/);
    const spawnMode = spawnModeMatch ? spawnModeMatch[1] : null;
    if (
      process.platform === "win32" &&
      !launchLogText.includes("spawnMode=win32_native_create_no_window")
    ) {
      throw new Error(
        `Expected Windows smoke test to use native CREATE_NO_WINDOW spawner (spawnMode=win32_native_create_no_window), got spawnMode=${String(spawnMode)}`,
      );
    }

    const loginRes = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "gamestudio://localhost",
        "X-GameStudio-Client": "app",
      },
      body: JSON.stringify({
        username: "admin",
        password: adminPassword,
        clientMode: "app",
      }),
    });
    if (loginRes.status !== 200) {
      throw new Error(`Expected login 200 with Electron Origin, got ${loginRes.status}`);
    }
    const loginBody = await loginRes.json();
    if (typeof loginBody?.sessionToken !== "string" || loginBody.sessionToken.length <= 10) {
      throw new Error("Login did not return valid sessionToken");
    }

    // Verify graceful stop tears down the server completely
    await cleanupMgr.stopDaemonServerGracefully(
      typeof healthBody.pid === "number" ? healthBody.pid : launchMeta.pid,
    );

    let stopped = false;
    for (let i = 0; i < 20; i += 1) {
      try {
        await fetch(`http://127.0.0.1:${port}/healthz`, { cache: "no-store" });
      } catch {
        stopped = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!stopped) {
      throw new Error(`Server on port ${port} was still reachable after stopDaemonServerGracefully`);
    }

    return {
      ok: true,
      platform: process.platform,
      arch: process.arch,
      port,
      spawnMode,
      survivedParentExit: true,
      corsAllowOrigin: allowOrigin,
      serverPid: healthBody.pid ?? launchMeta.pid ?? null,
      stoppedCleanly: stopped,
      logsNonEmpty: true,
    };
  } catch (err) {
    const serverLogPath = path.join(unicodeDataDir, "server-daemon.log");
    const launchLogPath = path.join(unicodeDataDir, "desktop-launch.log");
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `${msg}\n--- desktop-launch.log tail ---\n${readFileTail(launchLogPath, 40)}\n--- server-daemon.log tail ---\n${readFileTail(serverLogPath, 40)}`,
    );
  } finally {
    await cleanupMgr.stopDaemonServerGracefully().catch(() => undefined);
    if (ownedWorkDir) {
      try {
        fs.rmSync(workDir, {
          recursive: true,
          force: true,
          maxRetries: 8,
          retryDelay: 150,
        });
      } catch {
        // ignore temp cleanup errors
      }
    }
  }
}

function parseCliArgs(argv) {
  const opts = {
    runtimeDir: null,
    workDir: null,
    timeoutMs: 30_000,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--runtime-dir" && argv[i + 1]) {
      opts.runtimeDir = argv[++i];
    } else if (arg === "--work-dir" && argv[i + 1]) {
      opts.workDir = argv[++i];
    } else if (arg === "--timeout-ms" && argv[i + 1]) {
      opts.timeoutMs = Number(argv[++i]) || 30_000;
    }
  }
  return opts;
}

const isDirectEntry =
  typeof process.argv[1] === "string" &&
  normalizeEntryComparePath(process.argv[1]) ===
    normalizeEntryComparePath(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  runServerManagerSmoke(parseCliArgs(process.argv.slice(2)))
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
    })
    .catch((err) => {
      console.error(
        "[verify-desktop-electron-server-manager-smoke] failed:",
        err instanceof Error ? err.message : err,
      );
      process.exit(1);
    });
}
