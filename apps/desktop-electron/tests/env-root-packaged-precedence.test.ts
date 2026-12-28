import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  detectIgnoredPackagedEnvOverrides,
  findNodeBinaryForRootWith,
  isPathInsideDir,
  resolveStudioRoot,
  resolveStudioRootWith,
  resolveWebDistDir,
} from "../src/paths.js";
import {
  ServerManager,
  probeLocalServerInfo,
  resolveWindowsSystemBinary,
} from "../src/server-manager.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir());

const tempDirs: string[] = [];

function mkTempDir(prefix: string): string {
  fs.mkdirSync(TEMP_BASE, { recursive: true });
  const d = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
  tempDirs.push(d);
  return d;
}

async function getFreePort(): Promise<number> {
  const srv = http.createServer();
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const port = (srv.address() as { port: number }).port;
  await new Promise<void>((r) => srv.close(() => r()));
  return port;
}

function createNodeShim(destPath: string): void {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  if (process.platform === "win32") {
    fs.copyFileSync(process.execPath, destPath);
  } else {
    fs.symlinkSync(process.execPath, destPath);
  }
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
    } catch {
      // ignore
    }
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

function writeFakeOldServer(entryDir: string): string {
  fs.mkdirSync(entryDir, { recursive: true });
  const scriptPath = path.join(entryDir, "index.js");
  fs.writeFileSync(
    scriptPath,
    `import http from "node:http";
const port = Number(process.env.STUDIO_PORT || process.argv[2]);
const srv = http.createServer((req, res) => {
  if (req.url === "/healthz") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok", serverVersion: "0.4.12", runnersOnline: 0 }));
    return;
  }
  res.writeHead(404).end();
});
srv.listen(port, "127.0.0.1");
process.on("SIGTERM", () => srv.close(() => process.exit(0)));
`,
    "utf8",
  );
  return scriptPath;
}

function writeFakeBundledServer(entryDir: string): string {
  fs.mkdirSync(entryDir, { recursive: true });
  const scriptPath = path.join(entryDir, "index.js");
  fs.writeFileSync(
    scriptPath,
    `import http from "node:http";
const port = Number(process.env.STUDIO_PORT);
const srv = http.createServer((req, res) => {
  if (req.url === "/healthz") {
    res.writeHead(200, {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "gamestudio://localhost",
    });
    res.end(JSON.stringify({
      status: "ok",
      serverVersion: "0.6.4",
      pid: process.pid,
      runnersOnline: 0,
      execPath: process.execPath,
      envRoot: process.env.GAMESTUDIO_ROOT ?? null,
      envNodeBin: process.env.GAMESTUDIO_NODE_BIN ?? null,
    }));
    return;
  }
  res.writeHead(404).end();
});
srv.listen(port, "127.0.0.1");
process.on("SIGTERM", () => srv.close(() => process.exit(0)));
`,
    "utf8",
  );
  return scriptPath;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fs.promises.rm(tempDirs.pop()!, {
      recursive: true,
      force: true,
      maxRetries: 15,
      retryDelay: 150,
    });
  }
});

describe("packaged desktop env override precedence (Owner v0.6.2 reproduction)", () => {
  it("prefers bundled Windows resources/server-runtime and bundled node.exe over GAMESTUDIO_ROOT, cwd, and GAMESTUDIO_NODE_BIN", () => {
    const winResourceDir = "C:\\Users\\jishengfu\\AppData\\Local\\Programs\\GameStudio\\resources";
    const winExePath = "C:\\Users\\jishengfu\\AppData\\Local\\Programs\\GameStudio\\GameStudio.exe";
    const winBundledRoot = `${winResourceDir}\\server-runtime`;
    const winBundledNode = `${winBundledRoot}\\bin\\node.exe`;
    const winEnvRoot = "D:\\workspace\\GameStudio";
    const winEnvNode = "D:\\workspace\\tools\\node-v22.24.0-win-x64\\node.exe";

    const fakeFiles = new Set([
      "C:/Users/jishengfu/AppData/Local/Programs/GameStudio/resources/server-runtime/apps/server/dist/index.js",
      "C:/Users/jishengfu/AppData/Local/Programs/GameStudio/resources/server-runtime/bin/node.exe",
      "C:/Users/jishengfu/AppData/Local/Programs/GameStudio/resources/web-dist/index.html",
      "D:/workspace/GameStudio/apps/server/dist/index.js",
      "D:/workspace/tools/node-v22.24.0-win-x64/node.exe",
    ]);
    const isFile = (p: string) => fakeFiles.has(p.replace(/\\/g, "/"));

    expect(
      resolveStudioRootWith({
        explicitEnv: winEnvRoot,
        cwd: winEnvRoot,
        exePath: winExePath,
        resourceDir: winResourceDir,
        isFile,
      }),
    ).toEqual({ root: winBundledRoot, source: "bundled" });

    expect(
      resolveStudioRootWith({
        explicitEnv: null,
        cwd: winEnvRoot,
        exePath: winExePath,
        resourceDir: winResourceDir,
        isFile,
      }),
    ).toEqual({ root: winBundledRoot, source: "bundled" });

    expect(
      findNodeBinaryForRootWith({
        studioRoot: winBundledRoot,
        explicitNodeEnv: winEnvNode,
        rootSource: "bundled",
        isPackaged: true,
        isWindows: true,
        isFile,
      }),
    ).toBe(winBundledNode);
  });

  it("enforces packaged guards for allowEnvOverride, shell-only builds, dev mode, node pairing, and webDistDir", () => {
    const winResourceDir = "C:\\Users\\jishengfu\\AppData\\Local\\Programs\\GameStudio\\resources";
    const winExePath = "C:\\Users\\jishengfu\\AppData\\Local\\Programs\\GameStudio\\GameStudio.exe";
    const winBundledRoot = `${winResourceDir}\\server-runtime`;
    const winBundledNode = `${winBundledRoot}\\bin\\node.exe`;
    const winBundledCustomNode = `${winBundledRoot}\\bin\\custom\\node.exe`;
    const winEnvRoot = "D:\\workspace\\GameStudio";
    const winSiblingRoot = `${winBundledRoot}-other\\node.exe`;
    const winTraversalNode = `${winBundledRoot}\\..\\..\\evil\\node.exe`;
    const winEnvNode = "D:\\workspace\\tools\\node-v22.24.0-win-x64\\node.exe";
    const winEnvWebDist = "D:\\workspace\\GameStudio\\apps\\web\\dist";
    const winBundledWebDist = `${winResourceDir}\\web-dist`;

    const fakeFiles = new Set([
      "C:/Users/jishengfu/AppData/Local/Programs/GameStudio/resources/server-runtime/apps/server/dist/index.js",
      "C:/Users/jishengfu/AppData/Local/Programs/GameStudio/resources/server-runtime/bin/node.exe",
      "C:/Users/jishengfu/AppData/Local/Programs/GameStudio/resources/server-runtime/bin/custom/node.exe",
      "C:/Users/jishengfu/AppData/Local/Programs/GameStudio/resources/server-runtime-other/node.exe",
      "C:/Users/jishengfu/AppData/Local/Programs/GameStudio/resources/web-dist/index.html",
      "D:/workspace/GameStudio/apps/server/dist/index.js",
      "D:/workspace/GameStudio/apps/web/dist/index.html",
      "D:/workspace/tools/node-v22.24.0-win-x64/node.exe",
    ]);
    const isFile = (p: string) => fakeFiles.has(p.replace(/\\/g, "/"));

    // Even GAMESTUDIO_ALLOW_ENV_SERVER=1 cannot override a packaged app with bundled runtime
    expect(
      resolveStudioRootWith({
        explicitEnv: winEnvRoot,
        cwd: winEnvRoot,
        exePath: winExePath,
        resourceDir: winResourceDir,
        isPackaged: true,
        allowEnvOverride: true,
        isFile,
      }),
    ).toEqual({ root: winBundledRoot, source: "bundled" });

    // Shell-only packaged build (no bundled runtime) rejects env/cwd/legacy unless allowEnvOverride=true
    const shellOnlyIsFile = (p: string) =>
      p.replace(/\\/g, "/") === "D:/workspace/GameStudio/apps/server/dist/index.js";
    expect(
      resolveStudioRootWith({
        explicitEnv: winEnvRoot,
        cwd: winEnvRoot,
        exePath: winExePath,
        resourceDir: winResourceDir,
        legacyRoot: winEnvRoot,
        isPackaged: true,
        allowEnvOverride: false,
        isFile: shellOnlyIsFile,
      }),
    ).toBeNull();
    expect(
      resolveStudioRootWith({
        explicitEnv: winEnvRoot,
        cwd: winEnvRoot,
        exePath: winExePath,
        resourceDir: winResourceDir,
        legacyRoot: winEnvRoot,
        isPackaged: true,
        allowEnvOverride: true,
        isFile: shellOnlyIsFile,
      }),
    ).toEqual({ root: winEnvRoot, source: "env" });

    // Unpackaged dev mode honors GAMESTUDIO_ROOT, cwd, and GAMESTUDIO_NODE_BIN
    expect(
      resolveStudioRootWith({
        explicitEnv: winEnvRoot,
        cwd: "D:\\other",
        exePath: winExePath,
        resourceDir: winResourceDir,
        isPackaged: false,
        isFile,
      }),
    ).toEqual({ root: winEnvRoot, source: "env" });
    expect(
      resolveStudioRootWith({
        explicitEnv: null,
        cwd: winEnvRoot,
        exePath: winExePath,
        resourceDir: winResourceDir,
        isPackaged: false,
        isFile,
      }),
    ).toEqual({ root: winEnvRoot, source: "cwd" });
    expect(
      findNodeBinaryForRootWith({
        studioRoot: winBundledRoot,
        explicitNodeEnv: winEnvNode,
        isPackaged: false,
        isWindows: true,
        isFile,
      }),
    ).toBe(winEnvNode);

    // GAMESTUDIO_NODE_BIN inside bundled runtime is accepted; sibling prefix / .. traversal / outside drive rejected
    expect(isPathInsideDir(winBundledCustomNode, winBundledRoot, true)).toBe(true);
    expect(isPathInsideDir(winSiblingRoot, winBundledRoot, true)).toBe(false);
    expect(isPathInsideDir(winTraversalNode, winBundledRoot, true)).toBe(false);
    expect(isPathInsideDir(winEnvNode, winBundledRoot, true)).toBe(false);
    expect(
      findNodeBinaryForRootWith({
        studioRoot: winBundledRoot,
        explicitNodeEnv: winBundledCustomNode,
        rootSource: "bundled",
        isPackaged: true,
        isWindows: true,
        isFile,
      }),
    ).toBe(winBundledCustomNode);
    for (const badNode of [winSiblingRoot, winTraversalNode, winEnvNode]) {
      expect(
        findNodeBinaryForRootWith({
          studioRoot: winBundledRoot,
          explicitNodeEnv: badNode,
          rootSource: "bundled",
          isPackaged: true,
          isWindows: true,
          isFile,
        }),
      ).toBe(winBundledNode);
    }

    // resolveWebDistDir prefers bundled web-dist over GAMESTUDIO_WEB_DIST_DIR in packaged mode
    expect(
      resolveWebDistDir({
        explicitEnv: winEnvWebDist,
        resourceDir: winResourceDir,
        exePath: winExePath,
        isPackaged: true,
        isFile,
      }),
    ).toBe(winBundledWebDist);
    expect(
      resolveWebDistDir({
        explicitEnv: winEnvWebDist,
        resourceDir: winResourceDir,
        exePath: winExePath,
        isPackaged: false,
        isFile,
      }),
    ).toBe(winEnvWebDist);

    // Case-insensitive env keys in resolveStudioRoot & secret-free warning detection
    const rootDir = mkTempDir("gs-env-ci-case-");
    const pkgRes = path.join(rootDir, "resources");
    const pkgEntry = path.join(pkgRes, "server-runtime", "apps", "server", "dist");
    const oldEntry = path.join(rootDir, "old", "apps", "server", "dist");
    fs.mkdirSync(pkgEntry, { recursive: true });
    fs.mkdirSync(oldEntry, { recursive: true });
    fs.writeFileSync(path.join(pkgEntry, "index.js"), "", "utf8");
    fs.writeFileSync(path.join(oldEntry, "index.js"), "", "utf8");
    const resolvedCi = resolveStudioRoot({
      resourceDir: pkgRes,
      cwd: path.join(rootDir, "old"),
      exePath: path.join(rootDir, "GameStudio"),
      isPackaged: true,
      env: {
        gamestudio_root: path.join(rootDir, "old"),
        GAMESTUDIO_ALLOW_ENV_SERVER: "1",
        STUDIO_SECRET_TOKEN: "super-secret-value-999",
      },
    });
    expect(resolvedCi).toEqual({ root: path.join(pkgRes, "server-runtime"), source: "bundled" });
    const ignored = detectIgnoredPackagedEnvOverrides({
      env: {
        gamestudio_root: path.join(rootDir, "old"),
        gamestudio_node_bin: "/opt/evil/node",
        STUDIO_SECRET_TOKEN: "super-secret-value-999",
      },
      resolvedRoot: resolvedCi,
      isPackaged: true,
      isWindows: false,
    });
    expect(ignored.ignoredRootEnv).toBe(true);
    expect(ignored.ignoredNodeBinEnv).toBe(true);
    expect(ignored.warnings.join("\n")).toContain("GAMESTUDIO_ROOT");
    expect(ignored.warnings.join("\n")).toContain("GAMESTUDIO_NODE_BIN");
    expect(ignored.warnings.join("\n")).not.toContain("super-secret-value-999");
    expect(ignored.warnings.join("\n")).not.toContain("/opt/evil/node");
  });

  it("cold-start packaged ServerManager launches bundled 0.6.4 runtime instead of GAMESTUDIO_ROOT old v0.4.12 dist", async () => {
    const rootDir = mkTempDir("gs-env-override-cold-");
    const dataDir = path.join(rootDir, "data");
    const oldCheckoutDir = path.join(rootDir, "fake-old-checkout");
    const externalNodeDir = path.join(rootDir, "tools", "node-v22.24.0");
    const packagedAppDir = path.join(rootDir, "GameStudio");
    const resourcesDir = path.join(packagedAppDir, "resources");
    const bundledRuntimeDir = path.join(resourcesDir, "server-runtime");
    const exeName = process.platform === "win32" ? "GameStudio.exe" : "GameStudio";
    const nodeName = process.platform === "win32" ? "node.exe" : "node";
    const execPath = path.join(packagedAppDir, exeName);
    const externalNodeBin = path.join(externalNodeDir, nodeName);
    const bundledNodeBin = path.join(bundledRuntimeDir, "bin", nodeName);

    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(packagedAppDir, { recursive: true });
    fs.writeFileSync(execPath, "mock-exe", "utf8");
    writeFakeOldServer(path.join(oldCheckoutDir, "apps", "server", "dist"));
    writeFakeBundledServer(path.join(bundledRuntimeDir, "apps", "server", "dist"));
    createNodeShim(externalNodeBin);
    createNodeShim(bundledNodeBin);

    const port = await getFreePort();
    const mgr = new ServerManager({
      appVersion: "0.6.4",
      resourceDir: resourcesDir,
      execPath,
      cwd: oldCheckoutDir,
      isPackaged: true,
      startupTimeoutMs: 4000,
      env: {
        ...process.env,
        GAMESTUDIO_PORT: String(port),
        STUDIO_DATA_DIR: dataDir,
        GAMESTUDIO_ROOT: oldCheckoutDir,
        GAMESTUDIO_NODE_BIN: externalNodeBin,
        STUDIO_SECRET_TOKEN: "super-secret-value-abc",
        GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
        GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
      },
    });

    try {
      mgr.logStartupEnvironment({ isPackaged: true });
      const res = await mgr.ensureLocalServer();
      const diag = await mgr.collectDiagnostics({ isPackaged: true });

      expect(res.runtimeInfo.lastServerError).toBeNull();
      expect(diag.resolvedStudioSource).toBe("bundled");
      expect(diag.resolvedStudioRoot).toBe(bundledRuntimeDir);
      expect(diag.nodeBin).toBe(bundledNodeBin);
      expect(diag.envOverrideWarnings?.join("\n")).toContain("GAMESTUDIO_ROOT");
      expect(diag.envOverrideWarnings?.join("\n")).toContain("GAMESTUDIO_NODE_BIN");
      expect(diag.envOverrideWarnings?.join("\n")).not.toContain("super-secret-value-abc");
      expect(diag.launchLogTail).toContain("GAMESTUDIO_ROOT");
      expect(diag.launchLogTail).toContain("GAMESTUDIO_NODE_BIN");
      expect(diag.launchLogTail).not.toContain("super-secret-value-abc");
      expect(diag.lastServerError).toBeNull();
      expect(res.runtimeInfo.staleServer ?? null).toBeNull();
      expect(res.started).toBe(true);
      expect(res.runtimeInfo.localServerRunning).toBe(true);
      expect(res.runtimeInfo.corsAllowsElectron).toBe(true);
      expect(res.runtimeInfo.serverVersion).toBe("0.6.4");
      expect(res.runtimeInfo.serverSource).toBe("bundled");

      // Spawned bundled server must NOT inherit ignored GAMESTUDIO_ROOT / GAMESTUDIO_NODE_BIN
      const healthBody = (await fetch(`http://127.0.0.1:${port}/healthz`).then((r) =>
        r.json(),
      )) as { envRoot: string | null; envNodeBin: string | null };
      expect(healthBody.envRoot).toBeNull();
      expect(healthBody.envNodeBin).toBeNull();
    } finally {
      const spawnedPid = mgr.getDaemonPid();
      await mgr.stopDaemonServerGracefully();
      if (spawnedPid) await forceKillTestPid(spawnedPid);
    }
  }, 20_000);

  it("auto-stops an old v0.4.12 server already occupying the port and recovers with bundled runtime despite poisoned env overrides", async () => {
    const rootDir = mkTempDir("gs-env-override-occupied-");
    const dataDir = path.join(rootDir, "data");
    const oldCheckoutDir = path.join(rootDir, "fake-old-checkout");
    const externalNodeDir = path.join(rootDir, "tools", "node-v22.24.0");
    const packagedAppDir = path.join(rootDir, "GameStudio");
    const resourcesDir = path.join(packagedAppDir, "resources");
    const bundledRuntimeDir = path.join(resourcesDir, "server-runtime");
    const exeName = process.platform === "win32" ? "GameStudio.exe" : "GameStudio";
    const nodeName = process.platform === "win32" ? "node.exe" : "node";
    const execPath = path.join(packagedAppDir, exeName);
    const externalNodeBin = path.join(externalNodeDir, nodeName);
    const bundledNodeBin = path.join(bundledRuntimeDir, "bin", nodeName);

    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(packagedAppDir, { recursive: true });
    fs.writeFileSync(execPath, "mock-exe", "utf8");
    const oldScript = writeFakeOldServer(path.join(oldCheckoutDir, "apps", "server", "dist"));
    writeFakeBundledServer(path.join(bundledRuntimeDir, "apps", "server", "dist"));
    createNodeShim(externalNodeBin);
    createNodeShim(bundledNodeBin);

    const port = await getFreePort();
    const legacyChild = spawn(externalNodeBin, [oldScript, String(port)], {
      cwd: oldCheckoutDir,
      windowsHide: true,
      stdio: "ignore",
    });
    const oldPid = legacyChild.pid!;
    expect(oldPid).toBeGreaterThan(0);

    const waitDeadline = Date.now() + 5000;
    while (Date.now() < waitDeadline) {
      const p = await probeLocalServerInfo(port);
      if (p.probe === "healthy" && p.serverVersion === "0.4.12") break;
      await new Promise((r) => setTimeout(r, 80));
    }

    const pidFile = path.join(dataDir, "gamestudio-server.pid");
    const lockFile = path.join(dataDir, "server.lock");
    fs.writeFileSync(pidFile, JSON.stringify({ pid: oldPid, port }), "utf8");
    fs.writeFileSync(lockFile, JSON.stringify({ pid: oldPid, port }), "utf8");

    const mgr = new ServerManager({
      appVersion: "0.6.4",
      resourceDir: resourcesDir,
      execPath,
      cwd: oldCheckoutDir,
      isPackaged: true,
      startupTimeoutMs: 4000,
      env: {
        ...process.env,
        GAMESTUDIO_PORT: String(port),
        STUDIO_DATA_DIR: dataDir,
        GAMESTUDIO_ROOT: oldCheckoutDir,
        GAMESTUDIO_NODE_BIN: externalNodeBin,
        GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
        GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
      },
    });

    try {
      const res = await mgr.ensureLocalServer();

      expect(res.runtimeInfo.lastServerError).toBeNull();
      expect(res.runtimeInfo.staleServer ?? null).toBeNull();
      expect(res.started).toBe(true);
      expect(res.runtimeInfo.localServerRunning).toBe(true);
      expect(res.runtimeInfo.corsAllowsElectron).toBe(true);
      expect(res.runtimeInfo.serverVersion).toBe("0.6.4");
      expect(res.runtimeInfo.serverSource).toBe("bundled");
      expect(mgr.getDaemonPid()).not.toBe(oldPid);

      let oldAlive = true;
      try {
        process.kill(oldPid, 0);
      } catch {
        oldAlive = false;
      }
      expect(oldAlive).toBe(false);
      expect(fs.existsSync(pidFile)).toBe(false);
      expect(fs.existsSync(lockFile)).toBe(false);
    } finally {
      const spawnedPid = mgr.getDaemonPid();
      await mgr.stopDaemonServerGracefully();
      if (spawnedPid && spawnedPid !== oldPid) await forceKillTestPid(spawnedPid);
      await forceKillTestPid(oldPid, legacyChild);
    }
  }, 20_000);

  it("does not implicitly fall back to LEGACY_LOCAL_STUDIO_ROOT unless GAMESTUDIO_USE_LEGACY_EXTERNAL_ROOT=1 is set", () => {
    const emptyDir = mkTempDir("gs-no-legacy-root-");
    const fakeExe = path.join(emptyDir, "bin", "electron");
    const defaultRoot = resolveStudioRoot({
      cwd: emptyDir,
      exePath: fakeExe,
      isPackaged: false,
      env: { HOME: emptyDir },
    });
    expect(defaultRoot).toBeNull();

    const optInRoot = resolveStudioRoot({
      cwd: emptyDir,
      exePath: fakeExe,
      isPackaged: false,
      env: {
        HOME: emptyDir,
        GAMESTUDIO_USE_LEGACY_EXTERNAL_ROOT: "1",
      },
    });
    if (fs.existsSync("/Volumes/FData/GameStudio/apps/server/dist/index.js")) {
      expect(optInRoot).toEqual({ root: "/Volumes/FData/GameStudio", source: "legacy" });
    } else {
      expect(optInRoot).toBeNull();
    }
  });
});
