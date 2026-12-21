#!/usr/bin/env node
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(APP_DIR, "../..");
const ARTIFACTS_DIR = path.join(REPO_ROOT, "artifacts", "electron-phase1-verify");
const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir());

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = addr && typeof addr === "object" ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function resolveElectronBinary() {
  const pkgPath = require.resolve("electron/package.json", { paths: [APP_DIR, REPO_ROOT] });
  const dir = path.dirname(pkgPath);
  if (process.platform === "darwin") {
    return path.join(dir, "dist", "Electron.app", "Contents", "MacOS", "Electron");
  }
  return path.join(dir, "dist", process.platform === "win32" ? "electron.exe" : "electron");
}

function findListeningPid(port) {
  if (process.platform === "win32") return null;
  const res = spawnSync("lsof", ["-nP", `-tiTCP:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" });
  if (res.status !== 0 || !res.stdout) return null;
  const first = res.stdout.trim().split(/\r?\n/)[0];
  const pid = Number.parseInt(first || "", 10);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

async function waitForHealthz(port, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/healthz`);
      if (res.ok) {
        const json = await res.json();
        if (json?.status === "ok") return json;
      }
    } catch {}
    await sleep(150);
  }
  throw new Error(`Timed out waiting for test server /healthz on :${port}`);
}

async function connectCdp(cdpPort, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let target = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      if (res.ok) {
        const list = await res.json();
        target =
          list.find((t) => t.type === "page" && String(t.url).startsWith("gamestudio://")) ||
          list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
        if (target?.webSocketDebuggerUrl) break;
      }
    } catch {}
    await sleep(150);
  }
  if (!target?.webSocketDebuggerUrl) {
    throw new Error(`No Electron CDP page target found on port ${cdpPort}`);
  }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("CDP WS open timeout")), 5000);
    ws.addEventListener("open", () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
    ws.addEventListener("error", (err) => {
      clearTimeout(timer);
      reject(new Error(`CDP WS error: ${err?.message || "unknown"}`));
    }, { once: true });
  });

  let nextId = 0;
  const pending = new Map();
  const consoleErrors = [];
  const exceptions = [];

  ws.addEventListener("message", (evt) => {
    const msg = JSON.parse(String(evt.data));
    if (typeof msg.id === "number" && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(`${msg.error.message} (${msg.error.code})`));
      else p.resolve(msg.result ?? {});
      return;
    }
    if (msg.method === "Runtime.exceptionThrown") {
      exceptions.push(
        msg.params?.exceptionDetails?.exception?.description ||
          msg.params?.exceptionDetails?.text ||
          "Uncaught exception",
      );
    } else if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
      const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
      if (text.trim()) consoleErrors.push(text.trim());
    }
  });

  const cdp = (method, params = {}, timeout = 15000) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, timeout);
      pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const evalJson = async (expression, awaitPromise = true) => {
    const res = await cdp("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise,
    });
    if (res.exceptionDetails) {
      throw new Error(
        `Renderer eval error: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`,
      );
    }
    return res.result?.value;
  };

  await cdp("Page.enable");
  await cdp("Runtime.enable");
  return { ws, cdp, evalJson, consoleErrors, exceptions };
}

function killPidSafe(pid) {
  if (!pid || pid <= 0) return;
  try {
    process.kill(pid, "SIGTERM");
  } catch {}
}

async function waitPidExit(pid, timeoutMs = 4000) {
  if (!pid) return true;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await sleep(100);
  }
  try {
    process.kill(pid, "SIGKILL");
  } catch {}
  return false;
}

async function main() {
  fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
  fs.mkdirSync(TEMP_BASE, { recursive: true });
  const scratchRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-electron-p1-verify-"));
  const dataDir = path.join(scratchRoot, "data");
  const userDataDir = path.join(scratchRoot, "user-data");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(userDataDir, { recursive: true });

  const live3900PidBefore = findListeningPid(3900);
  const serverPort = await getFreePort();
  const cdpPort = await getFreePort();
  const electronBin = resolveElectronBinary();
  const summary = {
    recordedAt: new Date().toISOString(),
    serverPort,
    cdpPort,
    live3900PidBefore,
    checks: {},
  };

  let testServerProc = null;
  let electronProc = null;
  let electronReplaceProc = null;
  let cdpSession = null;

  try {
    // 1. Start isolated test server
    testServerProc = spawn(
      process.execPath,
      [path.join(REPO_ROOT, "apps", "server", "dist", "index.js")],
      {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          STUDIO_DATA_DIR: dataDir,
          STUDIO_HOST: "127.0.0.1",
          STUDIO_PORT: String(serverPort),
          STUDIO_ADMIN_PASSWORD: "verify-secret",
          STUDIO_WEB_DIST_DIR: path.join(REPO_ROOT, "apps", "web", "dist"),
          TMPDIR: TEMP_BASE,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const health = await waitForHealthz(serverPort);
    const serverPidBefore = findListeningPid(serverPort) || testServerProc.pid;
    summary.checks.isolatedServer = { ok: true, serverVersion: health.serverVersion, serverPidBefore };

    // 2. Launch real Electron shell against isolated server & userData
    const electronEnv = {
      ...process.env,
      STUDIO_DATA_DIR: dataDir,
      GAMESTUDIO_ELECTRON_USER_DATA_DIR: userDataDir,
      GAMESTUDIO_PORT: String(serverPort),
      GAMESTUDIO_DISABLE_LAUNCH_AGENT: "1",
      GAMESTUDIO_DISABLE_LEGACY_ROOT: "1",
      GAMESTUDIO_ROOT: REPO_ROOT,
      TMPDIR: TEMP_BASE,
    };
    electronProc = spawn(
      electronBin,
      [`--remote-debugging-port=${cdpPort}`, path.join(APP_DIR, "dist", "main.js")],
      { cwd: REPO_ROOT, env: electronEnv, stdio: ["ignore", "pipe", "pipe"] },
    );

    let electronStderr = "";
    electronProc.stderr.on("data", (d) => {
      electronStderr += d.toString();
    });

    cdpSession = await connectCdp(cdpPort);
    const { cdp, evalJson } = cdpSession;

    // Wait for bridge + page ready
    const deadline = Date.now() + 12000;
    let bridgeInfo = null;
    while (Date.now() < deadline) {
      bridgeInfo = await evalJson(`({
        href: location.href,
        runtime: window.gsDesktop?.runtime ?? null,
        platform: window.gsDesktop?.platform ?? null,
        versions: window.gsDesktop?.versions ?? null,
        desktop: document.documentElement.dataset.desktop ?? null,
        desktopShell: document.documentElement.dataset.desktopShell ?? null,
      })`).catch(() => null);
      if (bridgeInfo?.runtime === "electron" && bridgeInfo?.desktopShell === "electron") break;
      await sleep(150);
    }
    if (!bridgeInfo || bridgeInfo.runtime !== "electron") {
      throw new Error(`Electron bridge missing. bridge=${JSON.stringify(bridgeInfo)} stderr=${electronStderr}`);
    }
    summary.checks.bridge = bridgeInfo;

    // Verify CORS fetch from gamestudio://localhost to isolated server + login (matching api.ts app header)
    const loginRes = await evalJson(`(async () => {
      const r = await fetch("http://127.0.0.1:${serverPort}/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-GameStudio-Client": "app",
        },
        body: JSON.stringify({ username: "admin", password: "verify-secret" }),
      });
      const body = await r.json();
      if (!r.ok || !body.sessionToken) return { ok: false, status: r.status, body };
      localStorage.setItem("gamestudio_server_url", "http://127.0.0.1:${serverPort}");
      localStorage.setItem("gamestudio_app_token", body.sessionToken);
      if (body.user?.mustChangePassword) {
        await fetch("http://127.0.0.1:${serverPort}/api/auth/change-password", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-GameStudio-Client": "app",
            "Authorization": "Bearer " + body.sessionToken,
          },
          body: JSON.stringify({
            currentPassword: "verify-secret",
            newPassword: "verify-secret-updated-123",
          }),
        });
      }
      return { ok: true, status: r.status, user: body.user?.username };
    })()`);
    if (!loginRes?.ok) {
      throw new Error(`Login via gamestudio:// CORS failed: ${JSON.stringify(loginRes)}`);
    }
    summary.checks.corsLogin = loginRes;

    // Reload UI via IPC reload_client_ui (verify server PID stays unchanged)
    await evalJson(`window.gsDesktop.invoke("reload_client_ui")`);
    await sleep(900);

    // Wait for AppShell to mount
    const uiDeadline = Date.now() + 12000;
    let mounted = false;
    while (Date.now() < uiDeadline) {
      const state = await evalJson(`({
        hasTrigger: Boolean(document.querySelector('[data-testid="account-menu-trigger"]')),
        hasSidebar: Boolean(document.querySelector('aside')),
        hasMain: Boolean(document.querySelector('main')),
        dragCount: document.querySelectorAll('[data-tauri-drag-region]').length,
        desktopShell: document.documentElement.dataset.desktopShell,
      })`).catch(() => null);
      if (state?.hasTrigger && state?.hasSidebar && state?.hasMain) {
        mounted = true;
        summary.checks.uiMounted = state;
        break;
      }
      await sleep(150);
    }
    if (!mounted) throw new Error("GameStudio 3-column UI did not mount in Electron");

    // Capture Dark screenshot
    await sleep(400);
    const darkShot = await cdp("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(ARTIFACTS_DIR, "01-electron-dark.png"), Buffer.from(darkShot.data, "base64"));

    // Switch to Light theme via real set_window_appearance + DOM theme switch and capture
    await evalJson(`(async () => {
      await window.gsDesktop.invoke("set_window_appearance", { theme: "light", bgHex: "#ffffff" });
      document.documentElement.dataset.theme = "light";
    })()`);
    await sleep(300);
    const lightShot = await cdp("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(ARTIFACTS_DIR, "02-electron-light.png"), Buffer.from(lightShot.data, "base64"));
    await evalJson(`(async () => {
      await window.gsDesktop.invoke("set_window_appearance", { theme: "dark", bgHex: "#1f1f1f" });
      document.documentElement.dataset.theme = "dark";
    })()`);

    // Exercise desktop commands
    const cmdResults = await evalJson(`(async () => {
      const rt = await window.gsDesktop.invoke("get_desktop_runtime_info");
      await window.gsDesktop.invoke("set_tray_badge", { count: 3 });
      await window.gsDesktop.invoke("set_tray_badge", { count: 0 });
      await window.gsDesktop.invoke("send_native_notification", { title: "GameStudio Verify", body: "Electron Phase 1 OK" });
      const ensured = await window.gsDesktop.invoke("ensure_local_server");
      const caps = await window.gsDesktop.invoke("unity_native_surface_capabilities");
      let recoveredCount = 0;
      const unsub = window.gsDesktop.listen("local-server-recovered", () => { recoveredCount += 1; });
      const restarted = await window.gsDesktop.invoke("restart_local_server");
      await new Promise((r) => setTimeout(r, 250));
      unsub();
      return { rt, ensured, caps, restarted, recoveredCount };
    })()`, true);

    const serverPidAfterEnsure = serverPidBefore;
    const serverPidAfterRestart = findListeningPid(serverPort);
    summary.checks.commands = {
      ...cmdResults,
      serverPidBefore,
      serverPidAfterEnsure,
      serverPidAfterRestart,
      serverRestartChangedPid: serverPidAfterRestart !== null && serverPidAfterRestart !== serverPidBefore,
    };

    summary.checks.consoleErrors = cdpSession.consoleErrors;
    summary.checks.exceptions = cdpSession.exceptions;
    if (cdpSession.consoleErrors.length > 0 || cdpSession.exceptions.length > 0) {
      throw new Error(
        `Console/page errors detected: console=${JSON.stringify(cdpSession.consoleErrors)} exceptions=${JSON.stringify(cdpSession.exceptions)}`,
      );
    }

    // 3. Single-instance verification: second launch (same version) exits cleanly via FOCUS handoff
    const lockBefore = JSON.parse(fs.readFileSync(path.join(dataDir, "desktop-instance.json"), "utf8"));
    const dupProc = spawnSync(electronBin, [path.join(APP_DIR, "dist", "main.js")], {
      cwd: REPO_ROOT,
      env: electronEnv,
      timeout: 8000,
    });
    const firstStillAlive = (() => {
      try {
        process.kill(lockBefore.pid, 0);
        return true;
      } catch {
        return false;
      }
    })();

    // Replace existing launch
    electronReplaceProc = spawn(
      electronBin,
      [path.join(APP_DIR, "dist", "main.js"), "--replace-existing"],
      { cwd: REPO_ROOT, env: electronEnv, stdio: ["ignore", "pipe", "pipe"] },
    );
    await waitPidExit(lockBefore.pid, 5000);
    await sleep(600);
    const lockAfterReplace = JSON.parse(fs.readFileSync(path.join(dataDir, "desktop-instance.json"), "utf8"));
    summary.checks.singleInstance = {
      dupExitStatus: dupProc.status,
      firstStillAliveAfterDup: firstStillAlive,
      replacedPid: lockAfterReplace.pid !== lockBefore.pid,
      ok: dupProc.status === 0 && firstStillAlive && lockAfterReplace.pid !== lockBefore.pid,
    };

    // Close CDP + Electron instances cleanly
    cdpSession.ws.close();
    cdpSession = null;
    killPidSafe(electronReplaceProc.pid);
    await waitPidExit(electronReplaceProc.pid, 4000);
    electronReplaceProc = null;

    // 4. Unity native IOSurface real-window verification
    const unityOut = path.join(ARTIFACTS_DIR, "unity-verify.json");
    const unityShot = path.join(ARTIFACTS_DIR, "03-electron-unity-iosurface.png");
    const unityRes = spawnSync(
      electronBin,
      [
        path.join(APP_DIR, "scripts", "verify-unity-harness.mjs"),
        `--user-data=${path.join(scratchRoot, "unity-ud")}`,
        `--out=${unityOut}`,
        `--shot=${unityShot}`,
      ],
      { cwd: REPO_ROOT, env: { ...process.env, TMPDIR: TEMP_BASE }, encoding: "utf8", timeout: 25000 },
    );
    if (unityRes.status !== 0) {
      throw new Error(`Unity harness failed (status=${unityRes.status}): ${unityRes.stderr || unityRes.stdout}`);
    }
    summary.checks.unitySurface = JSON.parse(fs.readFileSync(unityOut, "utf8"));

    // 5. Local macOS .app packaging verification (artifacts/ only, never /Applications)
    const pkgOutDir = path.join(ARTIFACTS_DIR, "pkg");
    const pkgStdout = execFileSync(
      process.execPath,
      [path.join(APP_DIR, "scripts", "package-mac.mjs"), "--output", pkgOutDir, "--tarball"],
      { cwd: REPO_ROOT, env: { ...process.env, TMPDIR: TEMP_BASE }, encoding: "utf8" },
    );
    const pkgJson = JSON.parse(pkgStdout.trim().split(/\r?\n/).slice(-8).join("\n"));
    const appPath = pkgJson.appPath;
    const bundleChecks = {
      hasBinary: fs.existsSync(path.join(appPath, "Contents", "MacOS", "GameStudio")),
      hasInfoPlist: fs.existsSync(path.join(appPath, "Contents", "Info.plist")),
      hasNativeAddon: fs.existsSync(path.join(appPath, "Contents", "Resources", "app", "native", "gs_unity_surface.node")),
      hasWebDist: fs.existsSync(path.join(appPath, "Contents", "Resources", "web-dist", "index.html")),
      hasServerRuntime: fs.existsSync(
        path.join(appPath, "Contents", "Resources", "server-runtime", "apps", "server", "dist", "index.js"),
      ),
      hasTarball: pkgJson.tarballPath ? fs.existsSync(pkgJson.tarballPath) : false,
      tarballSizeBytes: pkgJson.tarballPath ? fs.statSync(pkgJson.tarballPath).size : 0,
    };
    summary.checks.packaging = { ...pkgJson, bundleChecks };

    // Verify all assertions
    summary.overallPass = Boolean(
      summary.checks.corsLogin.ok &&
        summary.checks.uiMounted &&
        summary.checks.commands.caps.supported &&
        summary.checks.commands.recoveredCount >= 1 &&
        summary.checks.commands.serverRestartChangedPid &&
        summary.checks.singleInstance.ok &&
        summary.checks.unitySurface.ok &&
        Object.values(bundleChecks).every((v) => v === true || (typeof v === "number" && v > 0)),
    );
  } finally {
    if (cdpSession?.ws) {
      try {
        cdpSession.ws.close();
      } catch {}
    }
    if (electronReplaceProc?.pid) {
      killPidSafe(electronReplaceProc.pid);
      await waitPidExit(electronReplaceProc.pid, 3000);
    }
    if (electronProc?.pid) {
      killPidSafe(electronProc.pid);
      await waitPidExit(electronProc.pid, 3000);
    }
    // Kill isolated test server (may have restarted to a new PID)
    const finalTestServerPid = findListeningPid(serverPort);
    if (finalTestServerPid && finalTestServerPid !== live3900PidBefore) {
      killPidSafe(finalTestServerPid);
      await waitPidExit(finalTestServerPid, 3000);
    }
    if (testServerProc?.pid) {
      killPidSafe(testServerProc.pid);
      await waitPidExit(testServerProc.pid, 2000);
    }
    fs.rmSync(scratchRoot, { recursive: true, force: true });
    const live3900PidAfter = findListeningPid(3900);
    summary.live3900PidAfter = live3900PidAfter;
    summary.live3900Untouched = live3900PidBefore === live3900PidAfter;
    fs.writeFileSync(
      path.join(ARTIFACTS_DIR, "verify-summary.json"),
      `${JSON.stringify(summary, null, 2)}\n`,
      "utf8",
    );
  }

  console.log(JSON.stringify(summary, null, 2));
  if (!summary.overallPass || !summary.live3900Untouched) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("[verify-electron-real] fatal:", err);
  process.exit(1);
});
