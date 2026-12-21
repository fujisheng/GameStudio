#!/usr/bin/env node
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(APP_DIR, "../..");
const ARTIFACTS_DIR = path.join(REPO_ROOT, "artifacts", "electron-phase2-verify");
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
  const fixtureHtml = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Phase 2 Fixture Page</title>
  <style>
    body { margin: 0; padding: 20px; font-family: -apple-system, BlinkMacSystemFont, sans-serif; background: #141821; color: #f1f5f9; }
    .card { border: 1px solid #334155; border-radius: 12px; padding: 16px; background: #1e293b; max-width: 480px; }
    h1 { margin: 0 0 8px; font-size: 20px; }
    button { background: #38bdf8; color: #0f172a; border: 0; border-radius: 8px; padding: 8px 14px; font-weight: 600; cursor: pointer; margin-right: 8px; margin-top: 8px; }
    input { padding: 8px 10px; border-radius: 8px; border: 1px solid #475569; background: #0f172a; color: #f8fafc; width: 220px; }
    .meta { margin-top: 12px; font-family: ui-monospace, monospace; font-size: 12px; color: #94a3b8; }
  </style>
</head>
<body>
  <div class="card">
    <h1>GameStudio Electron Direct Browser</h1>
    <p>Retina 2x direct WebContentsView verification page.</p>
    <div>
      <input id="note-input" placeholder="Type here..." />
      <button id="action-btn">Action Button</button>
      <button id="set-cookie-btn">Set Session Cookie</button>
      <button id="oauth-btn">Open OAuth Popup</button>
    </div>
    <div class="meta" id="status-text">clicks=0</div>
  </div>
  <script>
    window.__clicks = 0;
    window.__oauthMessages = [];
    document.getElementById("action-btn").addEventListener("click", () => {
      window.__clicks += 1;
      document.getElementById("status-text").textContent = "clicks=" + window.__clicks;
      console.info("fixture_click_" + window.__clicks);
    });
    document.getElementById("set-cookie-btn").addEventListener("click", () => {
      document.cookie = "gs_p2_auth=ok_token_v2; path=/";
      localStorage.setItem("gs_p2_user", "electron_tester");
      document.getElementById("status-text").textContent = "cookie_set";
    });
    window.addEventListener("message", (ev) => {
      window.__oauthMessages.push(ev.data);
    });
    document.getElementById("oauth-btn").addEventListener("click", () => {
      window.open("/oauth-popup", "gs_oauth", "width=480,height=520");
    });
  </script>
</body>
</html>`;

  const oauthHtml = `<!doctype html>
<html>
<head><meta charset="utf-8" /><title>OAuth Popup</title></head>
<body>
  <h2>OAuth Grant</h2>
  <script>
    const beforeCookies = document.cookie;
    document.cookie = "gs_p2_oauth=granted; path=/";
    let posted = false;
    if (window.opener) {
      window.opener.postMessage({ type: "oauth_done", beforeCookies }, "*");
      posted = true;
    }
    window.__oauthState = { beforeCookies, afterCookies: document.cookie, posted };
  </script>
</body>
</html>`;

  const server = http.createServer((req, res) => {
    const urlPath = (req.url || "/").split("?")[0];
    if (urlPath === "/oauth-popup") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(oauthHtml);
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(fixtureHtml);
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

async function waitForTarget(cdpPort, predicate, timeoutMs = 15000) {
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
  throw new Error(`Timed out waiting for condition (${expr}), last=${JSON.stringify(lastVal)}`);
}

async function main() {
  fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
  const live3900PidBefore = findListeningPid(3900);
  const scratchRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-p2-real-"));
  const dataDir = path.join(scratchRoot, "data");
  const userDataDir = path.join(scratchRoot, "userData");
  const bridgeInfoFile = path.join(scratchRoot, "bridge-info.json");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(userDataDir, { recursive: true });

  const serverPort = await getFreePort();
  const cdpPort = await getFreePort();
  const fixturePort = await getFreePort();
  const fixture = await startFixtureServer(fixturePort);
  const serverBase = `http://127.0.0.1:${serverPort}`;
  const adminPassword = "Phase2VerifyPassword!1";
  const newPassword = "Phase2VerifyPassword!2";

  let serverProc = null;
  let electronProc = null;
  let uiConn = null;
  let fixtureConn = null;
  let popupConn = null;

  const summary = {
    recordedAt: new Date().toISOString(),
    live3900PidBefore,
    live3900PidAfter: null,
    live3900Untouched: false,
    serverPort,
    cdpPort,
    fixtureUrl: fixture.baseUrl,
    checks: {},
    screenshots: {},
    overallPass: false,
  };

  try {
    // 1. Start isolated apps/server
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

    // Login & change initial admin password so Web UI mounts cleanly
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
      try {
        json = text ? JSON.parse(text) : null;
      } catch {}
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

    // 2. Launch real Electron 45.8.2 shell pointed at isolated test server
    const electronBin = resolveElectronBinary();
    electronProc = spawn(
      electronBin,
      [
        `--remote-debugging-port=${cdpPort}`,
        path.join(APP_DIR, "dist", "main.js"),
      ],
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
          GAMESTUDIO_WEB_DIST_DIR: path.join(REPO_ROOT, "apps", "web", "dist"),
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const electronStderr = [];
    electronProc.stderr.on("data", (d) => electronStderr.push(d.toString()));

    const uiTarget = await waitForTarget(
      cdpPort,
      (t) => t.type === "page" && String(t.url).startsWith("gamestudio://"),
      20000,
    );
    uiConn = await connectTarget(uiTarget.webSocketDebuggerUrl);

    // Seed localStorage with isolated server URL + sessionToken, then reload UI
    await uiConn.evalJson(
      `(() => {
        localStorage.setItem("gamestudio_server_url", ${JSON.stringify(serverBase)});
        localStorage.setItem("gamestudio_app_token", ${JSON.stringify(sessionToken)});
        return true;
      })()`,
    );
    await uiConn.send("Page.reload");
    await waitForEval(
      uiConn,
      `Boolean(document.querySelector('[data-testid="right-dock-rail-browser"]'))`,
      20000,
    );
    await sleep(800);

    // Check Electron bridge auto-registered with isolated server
    const statusAfterBoot = await apiJson("/api/plugins/gs.browser/status");
    const bridgeInfo = JSON.parse(fs.readFileSync(bridgeInfoFile, "utf8"));
    const expectedProfileDir = path.join(
      userDataDir,
      "plugins",
      "gs.browser",
      "profiles",
      "default",
    );
    const unauthBridgeRes = await fetch(`${bridgeInfo.url}/bridge/health`);
    summary.checks.bridgeRegistration = {
      ok:
        statusAfterBoot.json?.engineMode === "electron-native" &&
        statusAfterBoot.json?.renderMode === "direct" &&
        statusAfterBoot.json?.bridgeConnected === true &&
        bridgeInfo.profileDir === expectedProfileDir &&
        unauthBridgeRes.status === 401,
      engineMode: statusAfterBoot.json?.engineMode,
      renderMode: statusAfterBoot.json?.renderMode,
      bridgeConnected: statusAfterBoot.json?.bridgeConnected,
      profileInsideUserData: bridgeInfo.profileDir === expectedProfileDir,
      unauthBridgeStatus: unauthBridgeRes.status,
    };

    // 3. Open right-dock browser pane, navigate to local fixture, verify direct Retina 2x render
    await uiConn.evalJson(`document.querySelector('[data-testid="right-dock-rail-browser"]').click()`);
    await waitForEval(
      uiConn,
      `Boolean(document.querySelector('[data-testid="browser-direct-slot"]'))`,
      15000,
    );
    await apiJson("/api/plugins/gs.browser/navigate", "POST", {
      url: fixture.baseUrl,
      spaceId: "space-user",
    });

    const fixtureTarget = await waitForTarget(
      cdpPort,
      (t) => t.type === "page" && String(t.url).startsWith(fixture.baseUrl),
      15000,
    );
    fixtureConn = await connectTarget(fixtureTarget.webSocketDebuggerUrl);
    await waitForEval(fixtureConn, `document.readyState === 'complete' && Boolean(document.getElementById('action-btn'))`, 10000);
    await sleep(450);

    const statusDirect = await apiJson("/api/plugins/gs.browser/status");
    const uiRenderCheck = await uiConn.evalJson(`({
      hasDirectSlot: Boolean(document.querySelector('[data-testid="browser-direct-slot"]')),
      hasCanvas: Boolean(document.querySelector('[data-testid="browser-canvas"]')),
      slotRect: document.querySelector('[data-testid="browser-direct-slot"]')?.getBoundingClientRect().toJSON(),
    })`);
    const fixtureDpr = await fixtureConn.evalJson(`({ dpr: window.devicePixelRatio, w: window.innerWidth, h: window.innerHeight, title: document.title })`);
    summary.screenshots.step1 = captureWindowShot(
      electronProc.pid,
      path.join(ARTIFACTS_DIR, "01-direct-right-dock-retina2x.png"),
    );
    summary.checks.directRetinaRender = {
      ok:
        uiRenderCheck.hasDirectSlot &&
        !uiRenderCheck.hasCanvas &&
        statusDirect.json?.screencastActive === false &&
        fixtureDpr.dpr === 2 &&
        fixtureDpr.w > 200,
      uiRenderCheck,
      fixtureDpr,
      screencastActive: statusDirect.json?.screencastActive,
    };

    // 4. Right-dock resize + embedded native DevTools
    await uiConn.evalJson(`(() => {
      const toggle = document.querySelector('[data-testid="right-dock-wide-toggle"]');
      if (toggle) toggle.click();
      return true;
    })()`);
    await sleep(250);
    await uiConn.evalJson(`document.querySelector('[data-testid="browser-more-menu-btn"]').click()`);
    await waitFor(async () => Boolean(await uiConn.evalJson(`Boolean(document.querySelector('[data-testid="browser-menu-devtools"]'))`)), 2000);
    await uiConn.evalJson(`document.querySelector('[data-testid="browser-menu-devtools"]').click()`);
    const dtTarget = await waitForTarget(
      cdpPort,
      (t) => String(t.url).startsWith("devtools://"),
      12000,
    );
    await sleep(700);
    const statusDt = await apiJson("/api/plugins/gs.browser/status");
    summary.screenshots.step2 = captureWindowShot(
      electronProc.pid,
      path.join(ARTIFACTS_DIR, "02-resize-and-native-devtools.png"),
    );
    summary.checks.nativeDevTools = {
      ok: Boolean(dtTarget?.url?.startsWith("devtools://")) && statusDt.json?.devToolsOpen === true,
      devToolsUrl: dtTarget?.url,
      statusDevToolsOpen: statusDt.json?.devToolsOpen,
    };
    await uiConn.evalJson(`document.querySelector('[data-testid="browser-more-menu-btn"]').click()`);
    await waitFor(async () => Boolean(await uiConn.evalJson(`Boolean(document.querySelector('[data-testid="browser-menu-devtools"]'))`)), 2000);
    await uiConn.evalJson(`document.querySelector('[data-testid="browser-menu-devtools"]').click()`);
    await sleep(200);

    // 5. Session cookie + OAuth popup sharing session + postMessage
    await fixtureConn.evalJson(`document.getElementById('set-cookie-btn').click()`);
    await sleep(150);
    await fixtureConn.evalJson(`document.getElementById('oauth-btn').click()`);
    const popupTarget = await waitForTarget(
      cdpPort,
      (t) => String(t.url).includes("/oauth-popup"),
      10000,
    );
    popupConn = await connectTarget(popupTarget.webSocketDebuggerUrl);
    await waitForEval(popupConn, `Boolean(window.__oauthState?.posted)`, 8000);
    const popupState = await popupConn.evalJson(`window.__oauthState`);
    const openerMsgs = await fixtureConn.evalJson(`window.__oauthMessages`);
    await popupConn.send("Page.close").catch(() => undefined);
    popupConn.ws.close();
    popupConn = null;
    summary.checks.oauthPopupAndSession = {
      ok:
        Boolean(popupState?.posted) &&
        String(popupState?.beforeCookies || "").includes("gs_p2_auth=ok_token_v2") &&
        String(popupState?.afterCookies || "").includes("gs_p2_oauth=granted") &&
        Array.isArray(openerMsgs) &&
        openerMsgs.length > 0,
      popupState,
      openerMessagesCount: openerMsgs?.length ?? 0,
    };

    // 6. Modal overlay freeze-placeholder & post-restore live click
    await uiConn.evalJson(`(() => {
      const m = document.createElement("div");
      m.id = "p2-test-modal";
      m.setAttribute("role", "dialog");
      m.style.cssText = "position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.45);z-index:9999;";
      m.innerHTML = '<div style="background:#1e293b;color:#f8fafc;padding:20px 28px;border-radius:12px;border:1px solid #475569;">Modal Freeze Check</div>';
      document.body.appendChild(m);
      return true;
    })()`);
    await waitForEval(
      uiConn,
      `Boolean(document.querySelector('[data-testid="browser-freeze-placeholder"]'))`,
      8000,
    );
    await sleep(250);
    const modalState = await uiConn.evalJson(`({
      blocked: document.querySelector('[data-testid="browser-direct-slot"]')?.getAttribute('data-overlay-blocked'),
      imgSrcPrefix: (document.querySelector('[data-testid="browser-freeze-placeholder"]')?.getAttribute('src') || "").slice(0, 22),
      imgLen: (document.querySelector('[data-testid="browser-freeze-placeholder"]')?.getAttribute('src') || "").length,
    })`);
    summary.screenshots.step3 = captureWindowShot(
      electronProc.pid,
      path.join(ARTIFACTS_DIR, "03-modal-freeze-placeholder.png"),
    );
    await uiConn.evalJson(`document.getElementById("p2-test-modal")?.remove()`);
    await waitForEval(
      uiConn,
      `document.querySelector('[data-testid="browser-direct-slot"]')?.getAttribute('data-overlay-blocked') === 'false'`,
      8000,
    );
    await sleep(200);
    const btnPos = await fixtureConn.evalJson(`(() => { const r = document.getElementById('action-btn').getBoundingClientRect(); return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2) }; })()`);
    await fixtureConn.send("Input.dispatchMouseEvent", { type: "mousePressed", x: btnPos.x, y: btnPos.y, button: "left", clickCount: 1 });
    await fixtureConn.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: btnPos.x, y: btnPos.y, button: "left", clickCount: 1 });
    await sleep(150);
    const clicksAfterRestore = await fixtureConn.evalJson(`window.__clicks`);
    summary.checks.modalFreezePlaceholder = {
      ok:
        modalState.blocked === "true" &&
        modalState.imgSrcPrefix === "data:image/png;base64," &&
        modalState.imgLen > 1000 &&
        clicksAfterRestore === 1,
      modalState,
      clicksAfterRestore,
    };

    // 7. Background AI Space via Agent Browser RPC + zero focus steal + CDP deny-list + User Space protection
    const frontBeforeAi = getFrontmostApp();
    const openedAi = await callAgentRpc("spaces.open", {
      name: "P2 AI Verify",
      url: fixture.baseUrl,
    });
    const aiSpaceId = openedAi.parsed?.spaceId;
    const waitRes = await callAgentRpc("page.waitForSelector", { spaceId: aiSpaceId, target: "#action-btn", timeoutMs: 5000 });
    const fillRes = await callAgentRpc("page.fill", { spaceId: aiSpaceId, target: "#note-input", value: "AI_OK" });
    const clickRes = await callAgentRpc("page.click", { spaceId: aiSpaceId, target: "#action-btn" });
    const evalRes = await callAgentRpc("page.evaluate", { spaceId: aiSpaceId, expression: "({ cookie: document.cookie, ls: localStorage.getItem('gs_p2_user'), input: document.getElementById('note-input').value, clicks: window.__clicks })" });
    const snapRes = await callAgentRpc("page.snapshot", { spaceId: aiSpaceId });
    const shotRes = await callAgentRpc("page.screenshot", { spaceId: aiSpaceId });
    const frontAfterAi = getFrontmostApp();
    const aiBatchOk = !waitRes.isError && !fillRes.isError && !clickRes.isError && !evalRes.isError && !snapRes.isError && !shotRes.isError;
    const aiEval = evalRes.parsed?.value ?? {};
    const aiConsole = await callAgentRpc("page.console", { spaceId: aiSpaceId });
    const blockedCdp = await callAgentRpc("page.cdp", {
      spaceId: aiSpaceId,
      method: "Network.getAllCookies",
    });
    const blockedUser = await callAgentRpc("page.goto", {
      spaceId: "space-user",
      url: "https://example.com",
    });
    summary.checks.aiSpaceCli = {
      ok:
        !openedAi.isError &&
        Boolean(aiSpaceId) &&
        aiBatchOk &&
        String(aiEval.cookie || "").includes("gs_p2_auth=ok_token_v2") &&
        aiEval.ls === "electron_tester" &&
        aiEval.input === "AI_OK" &&
        aiEval.clicks === 1 &&
        frontAfterAi === frontBeforeAi &&
        blockedCdp.isError &&
        blockedUser.isError &&
        (aiConsole.parsed?.entries?.length ?? 0) >= 1,
      aiSpaceId,
      aiBatchOk,
      aiEval,
      consoleEntriesCount: aiConsole.parsed?.entries?.length ?? 0,
      frontBeforeAi,
      frontAfterAi,
      focusStolen: frontAfterAi !== frontBeforeAi,
      blockedCdpError: blockedCdp.isError,
      blockedUserSpaceError: blockedUser.isError,
    };

    // 8. Live watch reparent + read-only input lock -> takeover -> handback
    const tWatch0 = performance.now();
    await uiConn.evalJson(`document.querySelector('[data-testid="browser-space-pill-${aiSpaceId}"]').click()`);
    await waitForEval(
      uiConn,
      `document.querySelector('[data-testid="browser-direct-slot"]')?.getAttribute('data-readonly') === 'true'`,
      8000,
    );
    const watchReparentMs = Math.round((performance.now() - tWatch0) * 100) / 100;
    await sleep(300);
    summary.screenshots.step4 = captureWindowShot(
      electronProc.pid,
      path.join(ARTIFACTS_DIR, "04-ai-space-live-watch.png"),
    );

    const statusWatch = await apiJson("/api/plugins/gs.browser/status");
    const aiTargets = await listCdpTargets(cdpPort);
    const aiTabInfo = statusWatch.json?.tabs?.[0];
    // Find AI tab target (different from User Space fixtureConn target)
    const userTabUrl = fixture.baseUrl;
    const aiCandidate = aiTargets.find(
      (t) => t.type === "page" && t.id !== fixtureTarget.id && String(t.url).startsWith(userTabUrl),
    );
    let readOnlyClicks = -1;
    let takeoverClicks = -1;
    let handbackClicks = -1;
    if (aiCandidate) {
      const aiConn = await connectTarget(aiCandidate.webSocketDebuggerUrl);
      try {
        const p = await aiConn.evalJson(`(() => { const r = document.getElementById('action-btn').getBoundingClientRect(); return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2) }; })()`);
        const clickAndCount = async () => {
          await aiConn.send("Input.dispatchMouseEvent", { type: "mousePressed", x: p.x, y: p.y, button: "left", clickCount: 1 });
          await aiConn.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: p.x, y: p.y, button: "left", clickCount: 1 });
          await sleep(160);
          return aiConn.evalJson(`window.__clicks`);
        };
        readOnlyClicks = await clickAndCount(); // should stay 1 (read-only)
        await uiConn.evalJson(`document.querySelector('[data-testid="browser-space-takeover-btn"]').click()`);
        await waitForEval(
          uiConn,
          `document.querySelector('[data-testid="browser-direct-slot"]')?.getAttribute('data-readonly') === 'false'`,
          8000,
        );
        takeoverClicks = await clickAndCount(); // should become 2
        await uiConn.evalJson(`document.querySelector('[data-testid="browser-space-handback-btn"]').click()`);
        await waitForEval(
          uiConn,
          `document.querySelector('[data-testid="browser-direct-slot"]')?.getAttribute('data-readonly') === 'true'`,
          8000,
        );
        handbackClicks = await clickAndCount(); // should stay 2
      } finally {
        aiConn.ws.close();
      }
    }
    summary.checks.liveWatchAndTakeover = {
      ok:
        Boolean(aiTabInfo) &&
        readOnlyClicks === 1 &&
        takeoverClicks === 2 &&
        handbackClicks === 2,
      watchReparentMs,
      readOnlyClicks,
      takeoverClicks,
      handbackClicks,
    };

    // 9. storageState export / import round-trip
    const exp = await apiJson("/api/plugins/gs.browser/storage/export", "POST", {});
    const imp = await apiJson("/api/plugins/gs.browser/storage/import", "POST", {
      storageState: {
        cookies: [
          {
            name: "gs_p2_imported",
            value: "imported_ok",
            url: fixture.baseUrl,
            path: "/",
          },
        ],
        origins: [],
      },
    });
    const expAfter = await apiJson("/api/plugins/gs.browser/storage/export", "POST", {});
    const cookieNamesAfter = (expAfter.json?.storageState?.cookies || []).map((c) => c.name);
    summary.checks.storageState = {
      ok:
        exp.status === 200 &&
        imp.status === 200 &&
        imp.json?.importedCookies === 1 &&
        cookieNamesAfter.includes("gs_p2_auth") &&
        cookieNamesAfter.includes("gs_p2_imported"),
      exportedBeforeCount: exp.json?.cookieCount ?? 0,
      importedCookies: imp.json?.importedCookies ?? 0,
      cookieNamesAfter,
    };

    // 10. Plugin disable destroys all plugin views, re-enable recovers cleanly
    const disableRes = await apiJson("/api/plugins/gs.browser", "PATCH", { enabled: false });
    await sleep(350);
    const statusDisabled = await apiJson("/api/plugins/gs.browser/status");
    const targetsWhileDisabled = await listCdpTargets(cdpPort);
    const pluginTargetsWhileDisabled = targetsWhileDisabled.filter(
      (t) => t.type === "page" && String(t.url).startsWith(fixture.baseUrl),
    );

    const enableRes = await apiJson("/api/plugins/gs.browser", "PATCH", { enabled: true });
    await sleep(250);
    const relaunchRes = await apiJson("/api/plugins/gs.browser/launch", "POST", {
      url: fixture.baseUrl,
    });
    summary.checks.pluginToggleCleanup = {
      ok:
        disableRes.status === 200 &&
        statusDisabled.json?.running === false &&
        pluginTargetsWhileDisabled.length === 0 &&
        enableRes.status === 200 &&
        relaunchRes.status === 200 &&
        relaunchRes.json?.running === true &&
        relaunchRes.json?.engineMode === "electron-native",
      runningWhileDisabled: statusDisabled.json?.running,
      pluginTargetsWhileDisabled: pluginTargetsWhileDisabled.length,
      relaunchRunning: relaunchRes.json?.running,
      relaunchEngineMode: relaunchRes.json?.engineMode,
    };

    summary.uiConsoleErrors = uiConn.consoleErrors;
    summary.electronStderrTail = electronStderr.join("").slice(-1500);
    summary.overallPass = Boolean(
      summary.checks.bridgeRegistration?.ok &&
        summary.checks.directRetinaRender?.ok &&
        summary.checks.nativeDevTools?.ok &&
        summary.checks.oauthPopupAndSession?.ok &&
        summary.checks.modalFreezePlaceholder?.ok &&
        summary.checks.aiSpaceMcp?.ok &&
        summary.checks.liveWatchAndTakeover?.ok &&
        summary.checks.storageState?.ok &&
        summary.checks.pluginToggleCleanup?.ok,
    );
  } finally {
    try { popupConn?.ws.close(); } catch {}
    try { fixtureConn?.ws.close(); } catch {}
    try { uiConn?.ws.close(); } catch {}
    if (electronProc?.pid) {
      killPidSafe(electronProc.pid);
      await waitPidExit(electronProc.pid, 4000);
    }
    const testServerPid = findListeningPid(serverPort);
    if (testServerPid && testServerPid !== live3900PidBefore) {
      killPidSafe(testServerPid);
      await waitPidExit(testServerPid, 3000);
    }
    if (serverProc?.pid) {
      killPidSafe(serverProc.pid);
      await waitPidExit(serverProc.pid, 2000);
    }
    await fixture.close().catch(() => undefined);
    fs.rmSync(scratchRoot, { recursive: true, force: true });
    const live3900PidAfter = findListeningPid(3900);
    summary.live3900PidAfter = live3900PidAfter;
    summary.live3900Untouched = live3900PidBefore === live3900PidAfter;
    fs.writeFileSync(
      path.join(ARTIFACTS_DIR, "phase2-verify-summary.json"),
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
  console.error("[verify-phase2-browser-real] fatal:", err);
  process.exit(1);
});
