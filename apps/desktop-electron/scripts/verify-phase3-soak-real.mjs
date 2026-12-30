#!/usr/bin/env node
/**
 * Phase 3 real-machine macOS Electron soak verification (isolated temp dirs & ports).
 * Never touches /Applications/GameStudio.app, live :3900 server, or live STUDIO_DATA_DIR.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { signFileWithMinisign } from "./sign-minisign.mjs";

const require = createRequire(import.meta.url);
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(APP_DIR, "../..");
const ARTIFACTS_DIR = path.join(REPO_ROOT, "artifacts", "electron-phase3-verify");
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
  return path.join(dir, "dist", "Electron.app", "Contents", "MacOS", "Electron");
}

function findListeningPid(port) {
  if (process.platform === "win32") return null;
  const res = spawnSync("lsof", ["-nP", `-tiTCP:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" });
  if (res.status !== 0 || !res.stdout) return null;
  const first = res.stdout.trim().split(/\r?\n/)[0];
  const pid = Number.parseInt(first || "", 10);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

function killPidSafe(pid, sig = "SIGTERM") {
  if (!pid || pid <= 0) return;
  try {
    process.kill(pid, sig);
  } catch {}
}

async function waitPidExit(pid, timeoutMs = 6000) {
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
  killPidSafe(pid, "SIGKILL");
  return false;
}

function getFrontmostApp() {
  try {
    return execFileSync(
      "osascript",
      ["-e", 'tell application "System Events" to get name of first application process whose frontmost is true'],
      { encoding: "utf8", timeout: 4000 },
    ).trim();
  } catch {
    return "unknown";
  }
}

function findMacWindowIdForPid(pid) {
  try {
    const swift = `
import CoreGraphics
let targetPid = ${Number(pid)}
let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
if let list = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] {
  var bestId = 0
  var bestArea = 0.0
  for w in list {
    let ownerPid = w[kCGWindowOwnerPID as String] as? Int ?? -1
    let layer = w[kCGWindowLayer as String] as? Int ?? -1
    if ownerPid == targetPid && layer == 0 {
      if let b = w[kCGWindowBounds as String] as? [String: Any] {
        let width = b["Width"] as? Double ?? 0
        let height = b["Height"] as? Double ?? 0
        let area = width * height
        if area > bestArea {
          bestArea = area
          bestId = w[kCGWindowNumber as String] as? Int ?? 0
        }
      }
    }
  }
  if bestId > 0 { print(bestId) }
}`;
    const out = execFileSync("swift", ["-e", swift], { encoding: "utf8", timeout: 15000 }).trim();
    const id = Number.parseInt(out, 10);
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

function captureWindowShot(pid, destPath) {
  const winId = findMacWindowIdForPid(pid);
  if (!winId) {
    return { captured: false, winId: null, bytes: 0, error: "window id not found" };
  }
  try {
    execFileSync("screencapture", ["-x", "-o", "-l", String(winId), destPath], { timeout: 10000 });
    return { captured: true, winId, bytes: fs.statSync(destPath).size, path: destPath };
  } catch (err) {
    return { captured: false, winId, bytes: 0, error: err instanceof Error ? err.message : String(err) };
  }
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

function startFixtureServer(port) {
  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Phase 3 Soak Fixture</title>
  <style>
    body { margin: 0; padding: 18px; font-family: -apple-system, BlinkMacSystemFont, sans-serif; background: #141821; color: #f1f5f9; }
    .card { border: 1px solid #334155; border-radius: 10px; padding: 14px; background: #1e293b; }
    button { background: #38bdf8; color: #0f172a; border: 0; border-radius: 6px; padding: 6px 12px; font-weight: 600; cursor: pointer; margin-right: 6px; }
    input { padding: 6px 8px; border-radius: 6px; border: 1px solid #475569; background: #0f172a; color: #f8fafc; width: 180px; }
    #status { margin-top: 10px; font-family: ui-monospace, monospace; font-size: 12px; color: #94a3b8; }
  </style>
</head>
<body>
  <div class="card">
    <h2>Phase 3 Soak Fixture</h2>
    <input id="note-input" placeholder="Soak note..." />
    <button id="action-btn">Click</button>
    <div id="status">clicks=0</div>
  </div>
  <script>
    window.__clicks = 0;
    document.getElementById("action-btn").addEventListener("click", () => {
      window.__clicks += 1;
      document.getElementById("status").textContent = "clicks=" + window.__clicks + " cookie=" + document.cookie;
    });
  </script>
</body>
</html>`;
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(html);
  });
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

async function listCdpTargets(cdpPort) {
  const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
  if (!res.ok) return [];
  return res.json();
}

async function connectTarget(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("CDP open timeout")), 6000);
    ws.addEventListener("open", () => {
      clearTimeout(t);
      resolve();
    }, { once: true });
    ws.addEventListener("error", (e) => {
      clearTimeout(t);
      reject(new Error(`CDP error: ${e?.message || "unknown"}`));
    }, { once: true });
  });
  let nextId = 0;
  const pending = new Map();
  const consoleErrors = [];
  ws.addEventListener("message", (evt) => {
    const msg = JSON.parse(String(evt.data));
    if (typeof msg.id === "number" && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(`${msg.error.message} (${msg.error.code})`));
      else p.resolve(msg.result ?? {});
      return;
    }
    if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
      const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
      if (text.trim()) consoleErrors.push(text.trim());
    }
  });
  const send = (method, params = {}, timeoutMs = 15000) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, timeoutMs);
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
    const res = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    }
    return res.result?.value;
  };
  await send("Runtime.enable");
  await send("Page.enable");
  return { ws, send, evalJson, consoleErrors };
}

async function waitForTarget(cdpPort, predicate, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const list = await listCdpTargets(cdpPort);
      const hit = list.find(predicate);
      if (hit?.webSocketDebuggerUrl) return hit;
    } catch {}
    await sleep(150);
  }
  throw new Error("Timed out waiting for CDP target");
}

async function waitForEval(conn, expr, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let lastVal;
  while (Date.now() < deadline) {
    try {
      lastVal = await conn.evalJson(expr);
      if (lastVal) return lastVal;
    } catch {}
    await sleep(200);
  }
  throw new Error(`Timed out waiting for (${expr}), last=${JSON.stringify(lastVal)}`);
}

async function verifyWsConnects(serverPort, token) {
  const wsUrl = `ws://127.0.0.1:${serverPort}/ws/client?token=${encodeURIComponent(token)}`;
  return await new Promise((resolve) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      try { ws.close(); } catch {}
      resolve({ ok: false, reason: "timeout" });
    }, 5000);
    ws.addEventListener("open", () => {
      clearTimeout(timer);
      ws.close();
      resolve({ ok: true });
    }, { once: true });
    ws.addEventListener("error", (err) => {
      clearTimeout(timer);
      resolve({ ok: false, reason: String(err?.message || "ws error") });
    }, { once: true });
  });
}

function createDummyAppBundle(appPath, version) {
  fs.mkdirSync(path.join(appPath, "Contents", "MacOS"), { recursive: true });
  fs.writeFileSync(
    path.join(appPath, "Contents", "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleShortVersionString</key><string>${version}</string>
</dict></plist>\n`,
    "utf8",
  );
  fs.writeFileSync(path.join(appPath, "Contents", "MacOS", "GameStudio"), `bin-${version}\n`, "utf8");
}

async function main() {
  fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
  const live3900PidBefore = findListeningPid(3900);
  const scratchRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-p3-soak-"));
  const dataDir = path.join(scratchRoot, "data");
  const userDataDir = path.join(scratchRoot, "userData");
  const bridgeInfoFile1 = path.join(scratchRoot, "bridge-info-1.json");
  const bridgeInfoFile2 = path.join(scratchRoot, "bridge-info-2.json");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(userDataDir, { recursive: true });

  const serverPort = await getFreePort();
  const cdpPort1 = await getFreePort();
  const cdpPort2 = await getFreePort();
  const fixturePort = await getFreePort();
  const fixture = await startFixtureServer(fixturePort);
  const serverBase = `http://127.0.0.1:${serverPort}`;
  const adminPassword = "Phase3SoakPassword!1";
  const newPassword = "Phase3SoakPassword!2";

  const { applyMacosAppSwap, verifyMinisignSignature } = await import(
    pathToFileURL(path.join(APP_DIR, "dist", "updater.js")).href
  );
  const unityAddon = require(path.join(APP_DIR, "native", "gs_unity_surface.node"));

  let serverProc = null;
  let electronProc1 = null;
  let electronProc2 = null;
  let uiConn1 = null;
  let fixtureConn1 = null;
  let uiConn2 = null;
  let fixtureConn2 = null;
  let producer = null;

  const summary = {
    recordedAt: new Date().toISOString(),
    live3900PidBefore,
    live3900PidAfter: null,
    live3900Untouched: false,
    serverPort,
    fixtureUrl: fixture.baseUrl,
    checks: {},
    screenshots: {},
    uiConsoleErrors: [],
    orphanPortsClean: false,
    overallPass: false,
  };

  const spawnElectron = (cdpPort, bridgeInfoFile) => {
    const proc = spawn(
      resolveElectronBinary(),
      [`--remote-debugging-port=${cdpPort}`, path.join(APP_DIR, "dist", "main.js")],
      {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          TMPDIR: TEMP_BASE,
          STUDIO_DATA_DIR: dataDir,
          GAMESTUDIO_ELECTRON_USER_DATA_DIR: userDataDir,
          GAMESTUDIO_ELECTRON_BRIDGE_INFO_FILE: bridgeInfoFile,
          GAMESTUDIO_ELECTRON_SUPPRESS_POPUPS: "1",
          GAMESTUDIO_PORT: String(serverPort),
          STUDIO_PORT: String(serverPort),
          GAMESTUDIO_STUDIO_ROOT: REPO_ROOT,
          GAMESTUDIO_WEB_DIST_DIR: path.join(REPO_ROOT, "apps", "web", "dist"),
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const stderr = [];
    proc.stderr.on("data", (d) => stderr.push(d.toString()));
    return { proc, stderr };
  };

  try {
    // 1. Start isolated test server
    serverProc = spawn(
      process.execPath,
      [path.join(REPO_ROOT, "apps", "server", "dist", "index.js")],
      {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          TMPDIR: TEMP_BASE,
          STUDIO_DATA_DIR: dataDir,
          STUDIO_HOST: "127.0.0.1",
          STUDIO_PORT: String(serverPort),
          STUDIO_WEB_DIST_DIR: path.join(REPO_ROOT, "apps", "web", "dist"),
          STUDIO_ADMIN_PASSWORD: adminPassword,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    await waitForHealthz(serverPort);

    const login1 = await fetch(`${serverBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-GameStudio-Client": "app" },
      body: JSON.stringify({ username: "admin", password: adminPassword }),
    }).then((r) => r.json());
    let sessionToken = login1.sessionToken;
    if (login1.user?.mustChangePassword) {
      await fetch(`${serverBase}/api/auth/change-password`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionToken}`,
          "X-GameStudio-Client": "app",
        },
        body: JSON.stringify({ currentPassword: adminPassword, newPassword }),
      });
      const login2 = await fetch(`${serverBase}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-GameStudio-Client": "app" },
        body: JSON.stringify({ username: "admin", password: newPassword }),
      }).then((r) => r.json());
      sessionToken = login2.sessionToken;
    }

    const apiJson = async (apiPath, method = "GET", body) => {
      const r = await fetch(`${serverBase}${apiPath}`, {
        method,
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const text = await r.text();
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch {}
      return { status: r.status, json, text };
    };

    const callAgentRpc = async (op, params = {}) => {
      const cfgPath = path.join(dataDir, "run", "browser-cli.json");
      const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
      const r = await fetch(cfg.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.token}`,
        },
        body: JSON.stringify({ op, params }),
      });
      const json = await r.json().catch(() => null);
      return {
        status: r.status,
        isError: !json?.ok || r.status >= 400,
        text: json?.error?.message ?? "",
        parsed: json?.data ?? null,
      };
    };

    // 2. Launch Electron #1
    const e1 = spawnElectron(cdpPort1, bridgeInfoFile1);
    electronProc1 = e1.proc;
    const uiTarget1 = await waitForTarget(
      cdpPort1,
      (t) => t.type === "page" && String(t.url).startsWith("gamestudio://"),
      20000,
    );
    uiConn1 = await connectTarget(uiTarget1.webSocketDebuggerUrl);
    await uiConn1.evalJson(
      `(() => {
        localStorage.setItem("gamestudio_server_url", ${JSON.stringify(serverBase)});
        localStorage.setItem("gamestudio_app_token", ${JSON.stringify(sessionToken)});
        return true;
      })()`,
    );
    await uiConn1.send("Page.reload");
    await waitForEval(
      uiConn1,
      `Boolean(document.querySelector('[data-testid="right-dock-rail-browser"]'))`,
      20000,
    );
    await sleep(900);

    // Check 1: Settings overhaul (system fonts, font pickers, auto-save, no Save button)
    const fontsRes = await apiJson("/api/system/fonts");
    await uiConn1.evalJson(`(() => {
      const btn = document.querySelector('[data-testid="account-menu-trigger"]');
      if (btn) btn.click();
      return Boolean(btn);
    })()`);
    await waitForEval(uiConn1, `Boolean(document.querySelector('[data-testid="nav-settings"]'))`, 8000);
    await uiConn1.evalJson(`document.querySelector('[data-testid="nav-settings"]').click()`);
    await waitForEval(uiConn1, `Boolean(document.querySelector('[data-testid="studio-settings-view"]'))`, 10000);
    // Check Updates section has no legacy manual Save button
    await uiConn1.evalJson(`(() => {
      const navUpdates = document.querySelector('[data-testid="settings-nav-updates"]');
      if (navUpdates) navUpdates.click();
      return Boolean(navUpdates);
    })()`);
    await sleep(250);
    const updatesNoSave = await uiConn1.evalJson(`({
      hasLegacyUpdateSaveBtn: Boolean(document.querySelector('[data-testid="update-save-prefs-button"]')),
      hasUpdateAutosaveStatus: Boolean(document.querySelector('[data-testid="update-prefs-autosave-status"]')),
    })`);
    // Switch to Appearance section for font pickers & typography preview
    await uiConn1.evalJson(`document.querySelector('[data-testid="settings-nav-appearance"]').click()`);
    await waitForEval(
      uiConn1,
      `Boolean(document.querySelector('[data-testid="settings-row-ui-font"]'))`,
      10000,
    );
    await sleep(350);
    const settingsDom = await uiConn1.evalJson(`({
      hasUiFontRow: Boolean(document.querySelector('[data-testid="settings-row-ui-font"]')),
      hasChatFontRow: Boolean(document.querySelector('[data-testid="settings-row-chat-font"]')),
      hasCodeFontRow: Boolean(document.querySelector('[data-testid="settings-row-code-font"]')),
      hasAutoSaveStatus: Boolean(document.querySelector('[data-testid="settings-autosave-status"]')),
      hasLegacyUpdateSaveBtn: Boolean(document.querySelector('[data-testid="update-save-prefs-button"]')),
      manualSaveButtons: Array.from(document.querySelectorAll("button"))
        .map((b) => (b.textContent || "").trim())
        .filter((t) => /^(保存设置|保存更新源)$/.test(t)),
    })`);
    summary.screenshots.settings = captureWindowShot(
      electronProc1.pid,
      path.join(ARTIFACTS_DIR, "01-settings-overhaul.png"),
    );
    summary.checks.settingsOverhaul = {
      ok:
        fontsRes.status === 200 &&
        Array.isArray(fontsRes.json?.families ?? fontsRes.json?.fonts) &&
        (fontsRes.json?.families ?? fontsRes.json?.fonts).length > 0 &&
        settingsDom.hasUiFontRow &&
        settingsDom.hasChatFontRow &&
        settingsDom.hasCodeFontRow &&
        updatesNoSave.hasUpdateAutosaveStatus &&
        !updatesNoSave.hasLegacyUpdateSaveBtn &&
        settingsDom.manualSaveButtons.length === 0,
      systemFontsCount: (fontsRes.json?.families ?? fontsRes.json?.fonts)?.length ?? 0,
      updatesNoSave,
      settingsDom,
    };

    // Close settings back to main workspace
    await uiConn1.evalJson(`(() => {
      const wsBtn = document.querySelector('[data-testid="nav-global-chat"]');
      if (wsBtn) wsBtn.click();
      return Boolean(wsBtn);
    })()`);
    await waitForEval(
      uiConn1,
      `Boolean(document.querySelector('[data-testid="right-dock-rail-browser"]'))`,
      10000,
    );
    await sleep(300);

    // Check 2: Coexistence — direct-render right-dock browser + Unity IOSurface overlay + 4 concurrent AI Spaces
    await uiConn1.evalJson(`document.querySelector('[data-testid="right-dock-rail-browser"]').click()`);
    await waitForEval(
      uiConn1,
      `Boolean(document.querySelector('[data-testid="browser-direct-slot"]'))`,
      15000,
    );
    await apiJson("/api/plugins/gs.browser/navigate", "POST", {
      url: fixture.baseUrl,
      spaceId: "space-user",
    });
    const fixtureTarget1 = await waitForTarget(
      cdpPort1,
      (t) => t.type === "page" && String(t.url).startsWith(fixture.baseUrl),
      15000,
    );
    fixtureConn1 = await connectTarget(fixtureTarget1.webSocketDebuggerUrl);
    await waitForEval(fixtureConn1, `document.readyState === 'complete' && Boolean(document.getElementById('action-btn'))`, 10000);
    await fixtureConn1.evalJson(`document.cookie = "gs_phase3_persist=soak_ok; path=/; max-age=3600"; document.cookie`);
    await sleep(350);

    // Attach real macOS IOSurface overlay in the same Electron main window
    producer = unityAddon.createTestProducer(320, 200);
    const unityCaps = await uiConn1.evalJson(`window.gsDesktop.invoke("unity_native_surface_capabilities")`);
    const unityAttach = await uiConn1.evalJson(
      `window.gsDesktop.invoke("unity_native_surface_attach", ${JSON.stringify({
        surface: {
          kind: "macos_iosurface",
          surfaceId: producer.primarySurfaceId,
          secondarySurfaceId: producer.secondarySurfaceId,
          activeSlot: 0,
          width: 320,
          height: 200,
          pixelFormat: "bgra8",
          flippedY: true,
          generation: 1,
          pid: process.pid,
        },
        rect: { x: 280, y: 120, width: 320, height: 200, dpr: 2, visible: true },
      })})`,
    );
    const unityMoved = await uiConn1.evalJson(
      `window.gsDesktop.invoke("unity_native_surface_update_rect", ${JSON.stringify({
        x: 300,
        y: 130,
        width: 320,
        height: 200,
        dpr: 2,
        visible: true,
      })})`,
    );
    await sleep(350);
    summary.screenshots.coexistence = captureWindowShot(
      electronProc1.pid,
      path.join(ARTIFACTS_DIR, "02-coexistence-unity-browser.png"),
    );

    // 4 concurrent background AI Spaces with zero focus steal
    const frontBeforeAi = getFrontmostApp();
    const spaceResults = await Promise.all(
      [1, 2, 3, 4].map(async (idx) => {
        const opened = await callAgentRpc("spaces.open", {
          name: `Soak AI ${idx}`,
          url: fixture.baseUrl,
        });
        const spaceId = opened.parsed?.spaceId;
        if (opened.isError || !spaceId) {
          return { idx, ok: false, error: opened.text || "open failed" };
        }
        const waitRes = await callAgentRpc("page.waitForSelector", { spaceId, target: "#action-btn", timeoutMs: 6000 });
        const fillRes = await callAgentRpc("page.fill", { spaceId, target: "#note-input", value: `SOAK_${idx}` });
        const clickRes = await callAgentRpc("page.click", { spaceId, target: "#action-btn" });
        const evalRes = await callAgentRpc("page.evaluate", { spaceId, expression: "({ cookie: document.cookie, input: document.getElementById('note-input').value, clicks: window.__clicks })" });
        const evalVal = evalRes.parsed?.value ?? {};
        const ok =
          !waitRes.isError &&
          !fillRes.isError &&
          !clickRes.isError &&
          !evalRes.isError &&
          String(evalVal.cookie || "").includes("gs_phase3_persist=soak_ok") &&
          evalVal.input === `SOAK_${idx}` &&
          evalVal.clicks === 1;
        return { idx, spaceId, ok, evalVal };
      }),
    );
    const frontAfterAi = getFrontmostApp();
    const unityDetached = await uiConn1.evalJson(`window.gsDesktop.invoke("unity_native_surface_detach")`);
    unityAddon.destroyTestProducer(producer.handle);
    producer = null;

    summary.checks.coexistenceAndConcurrentSpaces = {
      ok:
        unityCaps?.supported === true &&
        unityAttach?.ok === true &&
        unityMoved === true &&
        unityDetached === true &&
        spaceResults.every((r) => r.ok) &&
        frontAfterAi === frontBeforeAi,
      unityCaps,
      unityAttach,
      unityMoved,
      unityDetached,
      concurrentSpacesCount: spaceResults.length,
      concurrentSpacesPassed: spaceResults.filter((r) => r.ok).length,
      spaceResults,
      frontBeforeAi,
      frontAfterAi,
      focusStolen: frontAfterAi !== frontBeforeAi,
    };

    // Check 3: Server restart + local-server-recovered + WS reconnect + bridge re-registration
    const wsBefore = await verifyWsConnects(serverPort, sessionToken);
    await uiConn1.evalJson(`(() => {
      window.__p3Recovered = [];
      if (window.gsDesktop && window.gsDesktop.listen) {
        window.gsDesktop.listen("local-server-recovered", (payload) => {
          window.__p3Recovered.push({ at: Date.now(), payload });
        });
      }
      return true;
    })()`);
    const restarted = await uiConn1.evalJson(`window.gsDesktop.invoke("restart_local_server")`);
    await waitForHealthz(serverPort, 20000);
    await waitForEval(uiConn1, `Array.isArray(window.__p3Recovered) && window.__p3Recovered.length >= 1`, 10000);
    // Allow AppShell's local-server-recovered listener to invoke syncElectronBrowserBridge()
    await sleep(1000);
    const wsAfter = await verifyWsConnects(serverPort, sessionToken);
    const statusAfterRestart = await apiJson("/api/plugins/gs.browser/status");
    summary.checks.serverRestartAndReconnect = {
      ok:
        wsBefore.ok &&
        wsAfter.ok &&
        Boolean(restarted?.serverUrl) &&
        statusAfterRestart.status === 200 &&
        statusAfterRestart.json?.engineMode === "electron-native" &&
        statusAfterRestart.json?.bridgeConnected === true,
      wsBefore,
      wsAfter,
      recoveredEvents: await uiConn1.evalJson(`window.__p3Recovered`),
      statusAfterRestart: {
        engineMode: statusAfterRestart.json?.engineMode,
        bridgeConnected: statusAfterRestart.json?.bridgeConnected,
      },
    };

    // Check 4: Plugin disable destroys all views/spaces; re-enable restores cleanly
    const disableRes = await apiJson("/api/plugins/gs.browser", "PATCH", { enabled: false });
    await sleep(400);
    const statusDisabled = await apiJson("/api/plugins/gs.browser/status");
    const targetsWhileDisabled = (await listCdpTargets(cdpPort1)).filter(
      (t) => t.type === "page" && String(t.url).startsWith(fixture.baseUrl),
    );
    const enableRes = await apiJson("/api/plugins/gs.browser", "PATCH", { enabled: true });
    await sleep(250);
    const relaunchRes = await apiJson("/api/plugins/gs.browser/launch", "POST", {
      url: fixture.baseUrl,
    });
    summary.checks.pluginDisableReenable = {
      ok:
        disableRes.status === 200 &&
        statusDisabled.json?.running === false &&
        targetsWhileDisabled.length === 0 &&
        enableRes.status === 200 &&
        relaunchRes.status === 200 &&
        relaunchRes.json?.running === true &&
        relaunchRes.json?.engineMode === "electron-native",
      runningWhileDisabled: statusDisabled.json?.running,
      targetsWhileDisabled: targetsWhileDisabled.length,
      relaunchEngineMode: relaunchRes.json?.engineMode,
    };

    // Check 5: Graceful before-quit/SIGTERM cookie flush persists across quit & relaunch
    const fixtureTargetBeforeQuit = await waitForTarget(
      cdpPort1,
      (t) => t.type === "page" && String(t.url).startsWith(fixture.baseUrl),
      12000,
    );
    try { fixtureConn1.ws.close(); } catch {}
    fixtureConn1 = await connectTarget(fixtureTargetBeforeQuit.webSocketDebuggerUrl);
    await waitForEval(fixtureConn1, `document.readyState === 'complete'`, 8000);
    const cookieBeforeQuit = await fixtureConn1.evalJson(
      `(() => { document.cookie = "gs_phase3_quit_flush=flushed_ok; path=/; max-age=3600"; return document.cookie; })()`,
    );

    summary.uiConsoleErrors.push(...uiConn1.consoleErrors);
    try { fixtureConn1.ws.close(); } catch {}
    fixtureConn1 = null;
    try { uiConn1.ws.close(); } catch {}
    uiConn1 = null;

    const exitPromise1 = new Promise((resolve) => {
      electronProc1.once("exit", (code, signal) => resolve({ code, signal }));
    });
    killPidSafe(electronProc1.pid, "SIGTERM");
    const exitInfo1 = await Promise.race([
      exitPromise1,
      sleep(8000).then(() => ({ code: -1, signal: "timeout" })),
    ]);
    if (exitInfo1.code === -1) {
      killPidSafe(electronProc1.pid, "SIGKILL");
      await waitPidExit(electronProc1.pid, 2000);
    }
    electronProc1 = null;

    // Relaunch Electron #2 with exact same userDataDir
    const e2 = spawnElectron(cdpPort2, bridgeInfoFile2);
    electronProc2 = e2.proc;
    const uiTarget2 = await waitForTarget(
      cdpPort2,
      (t) => t.type === "page" && String(t.url).startsWith("gamestudio://"),
      20000,
    );
    uiConn2 = await connectTarget(uiTarget2.webSocketDebuggerUrl);
    await uiConn2.evalJson(
      `(() => {
        localStorage.setItem("gamestudio_server_url", ${JSON.stringify(serverBase)});
        localStorage.setItem("gamestudio_app_token", ${JSON.stringify(sessionToken)});
        return true;
      })()`,
    );
    await uiConn2.send("Page.reload");
    await waitForEval(
      uiConn2,
      `Boolean(document.querySelector('[data-testid="right-dock-rail-browser"]'))`,
      20000,
    );
    await sleep(600);
    await uiConn2.evalJson(`document.querySelector('[data-testid="right-dock-rail-browser"]').click()`);
    await waitForEval(
      uiConn2,
      `Boolean(document.querySelector('[data-testid="browser-direct-slot"]'))`,
      15000,
    );
    await apiJson("/api/plugins/gs.browser/navigate", "POST", {
      url: fixture.baseUrl,
      spaceId: "space-user",
    });
    const fixtureTarget2 = await waitForTarget(
      cdpPort2,
      (t) => t.type === "page" && String(t.url).startsWith(fixture.baseUrl),
      15000,
    );
    fixtureConn2 = await connectTarget(fixtureTarget2.webSocketDebuggerUrl);
    await waitForEval(fixtureConn2, `document.readyState === 'complete'`, 10000);
    await sleep(300);
    const cookieAfterRelaunch = await fixtureConn2.evalJson(`document.cookie`);
    summary.screenshots.relaunchCookie = captureWindowShot(
      electronProc2.pid,
      path.join(ARTIFACTS_DIR, "03-relaunch-cookie-persisted.png"),
    );
    summary.uiConsoleErrors.push(...uiConn2.consoleErrors);

    summary.checks.cookiePersistenceAcrossQuitRelaunch = {
      ok:
        exitInfo1.code === 0 &&
        String(cookieBeforeQuit).includes("gs_phase3_quit_flush=flushed_ok") &&
        String(cookieAfterRelaunch).includes("gs_phase3_persist=soak_ok") &&
        String(cookieAfterRelaunch).includes("gs_phase3_quit_flush=flushed_ok"),
      exitInfo1,
      cookieBeforeQuit,
      cookieAfterRelaunch,
    };

    // Check 6: Minisign update end-to-end on scratch dummy .app (sign, verify, swap, tamper reject)
    const updDir = path.join(scratchRoot, "upd-e2e");
    const updKey = path.join(updDir, "k.key");
    const oldApp = path.join(updDir, "GameStudio.app");
    const newStage = path.join(updDir, "new-stage");
    const newApp = path.join(newStage, "GameStudio.app");
    const archive = path.join(updDir, "GameStudio_9.9.9_aarch64.app.tar.gz");
    fs.mkdirSync(newStage, { recursive: true });
    createDummyAppBundle(oldApp, "0.4.20");
    createDummyAppBundle(newApp, "9.9.9");
    execFileSync("tar", ["-czf", archive, "-C", newStage, "GameStudio.app"]);
    execFileSync("npx", ["tauri", "signer", "generate", "-w", updKey, "--ci", "--force"], {
      cwd: path.join(REPO_ROOT, "apps", "desktop"),
      env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "" },
      stdio: "pipe",
    });
    const pubB64 = fs.readFileSync(`${updKey}.pub`, "utf8").trim();
    const sigRes = await signFileWithMinisign(archive, { keyFile: updKey, password: "", verifyPubkey: pubB64 });
    const sigOk = await verifyMinisignSignature(archive, sigRes.signature, pubB64);
    const sigBad = await verifyMinisignSignature(Buffer.concat([fs.readFileSync(archive), Buffer.from("X")]), sigRes.signature, pubB64);
    await applyMacosAppSwap({ archivePath: archive, targetAppPath: oldApp, stagingDir: path.join(updDir, "stage") });
    const swappedPlist = fs.readFileSync(path.join(oldApp, "Contents", "Info.plist"), "utf8");
    summary.checks.minisignUpdateE2e = {
      ok: sigOk.valid && !sigBad.valid && swappedPlist.includes("<string>9.9.9</string>"),
      sigValid: sigOk.valid,
      tamperRejected: !sigBad.valid,
      swappedTo999: swappedPlist.includes("<string>9.9.9</string>"),
    };

    summary.overallPass = Object.values(summary.checks).every((c) => c?.ok === true) && summary.uiConsoleErrors.length === 0;
  } finally {
    try { fixtureConn2?.ws.close(); } catch {}
    try { uiConn2?.ws.close(); } catch {}
    try { fixtureConn1?.ws.close(); } catch {}
    try { uiConn1?.ws.close(); } catch {}
    if (producer) {
      try { unityAddon.destroyTestProducer(producer.handle); } catch {}
    }
    for (const proc of [electronProc2, electronProc1]) {
      if (proc?.pid) {
        killPidSafe(proc.pid, "SIGTERM");
        await waitPidExit(proc.pid, 4000);
      }
    }
    const testServerPid = findListeningPid(serverPort);
    if (testServerPid && testServerPid !== live3900PidBefore) {
      killPidSafe(testServerPid, "SIGTERM");
      await waitPidExit(testServerPid, 3000);
    }
    if (serverProc?.pid) {
      killPidSafe(serverProc.pid, "SIGTERM");
      await waitPidExit(serverProc.pid, 2000);
    }
    await fixture.close().catch(() => undefined);
    fs.rmSync(scratchRoot, { recursive: true, force: true });

    const remainingPorts = [serverPort, cdpPort1, cdpPort2, fixturePort].filter(
      (p) => findListeningPid(p) !== null,
    );
    summary.orphanPortsClean = remainingPorts.length === 0;
    const live3900PidAfter = findListeningPid(3900);
    summary.live3900PidAfter = live3900PidAfter;
    summary.live3900Untouched = live3900PidBefore === live3900PidAfter;
    summary.overallPass = summary.overallPass && summary.orphanPortsClean && summary.live3900Untouched;
    fs.writeFileSync(
      path.join(ARTIFACTS_DIR, "soak-result.json"),
      `${JSON.stringify(summary, null, 2)}\n`,
      "utf8",
    );
  }

  console.log(JSON.stringify(summary, null, 2));
  if (!summary.overallPass) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("[verify-phase3-soak-real] fatal:", err);
  process.exit(1);
});
