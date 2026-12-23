#!/usr/bin/env node
import { execFileSync, spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(APP_DIR, "../..");
const ARTIFACTS_DIR = path.join(REPO_ROOT, "artifacts", "browser-import-login-qa");
const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir());

const WEBKIT_EPOCH_OFFSET_US = 11_644_473_600_000_000n;
const PBKDF2_SALT = "saltysalt";
const PBKDF2_ITERATIONS_MAC = 1003;
const MAC_IV = Buffer.alloc(16, 0x20);
const QA_PASSWORD_PLAINTEXT = "ImportedQaSecret!99";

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

function deriveMacKey(secret) {
  return crypto.pbkdf2Sync(secret, PBKDF2_SALT, PBKDF2_ITERATIONS_MAC, 16, "sha1");
}

function encryptMacCookieValue(key, hostKey, plainValue) {
  const hostHash = crypto.createHash("sha256").update(hostKey, "utf8").digest();
  const payload = Buffer.concat([hostHash, Buffer.from(plainValue, "utf8")]);
  const cipher = crypto.createCipheriv("aes-128-cbc", key, MAC_IV);
  return Buffer.concat([Buffer.from("v10", "ascii"), cipher.update(payload), cipher.final()]);
}

function encryptMacPassword(key, plainPassword) {
  const cipher = crypto.createCipheriv("aes-128-cbc", key, MAC_IV);
  return Buffer.concat([
    Buffer.from("v10", "ascii"),
    cipher.update(Buffer.from(plainPassword, "utf8")),
    cipher.final(),
  ]);
}

function buildSyntheticProfiles(rootBase, authPort) {
  const chromeRoot = path.join(rootBase, "chrome");
  const edgeRoot = path.join(rootBase, "edge");
  const arcRoot = path.join(rootBase, "arc");

  const chromeKc = "qa-chrome-kc-password";
  const edgeKc = "qa-edge-kc-password";
  const chromeKey = deriveMacKey(chromeKc);
  const edgeKey = deriveMacKey(edgeKc);
  const nowUs = BigInt(Date.now()) * 1000n + WEBKIT_EPOCH_OFFSET_US;
  const futureUs = Number(nowUs + 7n * 86_400_000_000n);
  const pastUs = Number(nowUs - 86_400_000_000n);

  // Chrome Default (large realistic profile + QA auth cookies + Google __Host-/__Secure- + expired + CHIPS + v20)
  const cDef = path.join(chromeRoot, "Default");
  fs.mkdirSync(path.join(cDef, "Network"), { recursive: true });
  fs.writeFileSync(
    path.join(chromeRoot, "Local State"),
    JSON.stringify({
      profile: {
        info_cache: {
          Default: { name: "QA Work Chrome" },
        },
      },
    }),
  );

  // 500 Bookmarks
  const bmChildren = Array.from({ length: 500 }, (_, i) => ({
    type: "url",
    name: `QA Bookmark ${i}`,
    url: `https://bm-${i}.example.test/page`,
  }));
  fs.writeFileSync(
    path.join(cDef, "Bookmarks"),
    JSON.stringify({
      roots: {
        bookmark_bar: { type: "folder", name: "Bookmarks Bar", children: bmChildren },
      },
    }),
  );

  // 5,000 History rows
  const hisDb = new DatabaseSync(path.join(cDef, "History"));
  hisDb.exec("CREATE TABLE urls (url TEXT, title TEXT, visit_count INTEGER, last_visit_time INTEGER)");
  hisDb.exec("BEGIN");
  const hisIns = hisDb.prepare("INSERT INTO urls VALUES (?, ?, ?, ?)");
  for (let i = 0; i < 5000; i += 1) {
    hisIns.run(
      `https://his-${i}.example.test/doc`,
      `QA History Item ${i}`,
      (i % 12) + 1,
      Number(nowUs - BigInt(i) * 1000n),
    );
  }
  hisDb.exec("COMMIT");
  hisDb.close();

  // 3,000 encrypted cookies + auth cookies + Google __Host-/__Secure- + expired + CHIPS + v20
  const ckDb = new DatabaseSync(path.join(cDef, "Network", "Cookies"));
  ckDb.exec(
    "CREATE TABLE cookies (host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, samesite INTEGER, top_frame_site_key TEXT, creation_utc INTEGER, last_update_utc INTEGER, has_expires INTEGER)",
  );
  ckDb.exec("BEGIN");
  const ckIns = ckDb.prepare("INSERT INTO cookies VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");

  // Exact auth cookies for local auth server (/account on 127.0.0.1:<authPort>)
  ckIns.run(
    "127.0.0.1",
    "gs_sid",
    "",
    encryptMacCookieValue(chromeKey, "127.0.0.1", "sess-live-value"),
    "/",
    0,
    0,
    1,
    1,
    "",
    100,
    200,
    0,
  );
  ckIns.run(
    "127.0.0.1",
    "gs_remember",
    "",
    encryptMacCookieValue(chromeKey, "127.0.0.1", "rem-live-token"),
    "/",
    futureUs,
    0,
    1,
    1,
    "",
    100,
    200,
    1,
  );
  // Expired cookie (MUST be skipped)
  ckIns.run(
    "127.0.0.1",
    "gs_expired",
    "",
    encryptMacCookieValue(chromeKey, "127.0.0.1", "should-skip"),
    "/",
    pastUs,
    0,
    1,
    1,
    "",
    100,
    200,
    1,
  );
  // CHIPS partitioned cookie (MUST be skipped so it never overwrites gs_sid)
  ckIns.run(
    "127.0.0.1",
    "gs_sid",
    "",
    encryptMacCookieValue(chromeKey, "127.0.0.1", "chips-shadow-wrong"),
    "/",
    futureUs,
    1,
    1,
    0,
    "https://third.party",
    500,
    600,
    1,
  );
  // Google __Host-GAPS (host-only, secure, path /) & __Secure-1PSID (.google.com)
  ckIns.run(
    "accounts.google.com",
    "__Host-GAPS",
    "",
    encryptMacCookieValue(chromeKey, "accounts.google.com", "qa-host-gaps-val"),
    "/",
    futureUs,
    1,
    1,
    1,
    "",
    100,
    200,
    1,
  );
  ckIns.run(
    ".google.com",
    "__Secure-1PSID",
    "",
    encryptMacCookieValue(chromeKey, ".google.com", "qa-sec-1psid-val"),
    "/",
    futureUs,
    1,
    1,
    0,
    "",
    100,
    200,
    1,
  );
  // 2 v20 cookies
  ckIns.run(".v20.test", "v20_c1", "", Buffer.from("v20-appbound-1"), "/", futureUs, 1, 1, 1, "", 1, 1, 1);
  ckIns.run(".v20.test", "v20_c2", "", Buffer.from("v20-appbound-2"), "/", futureUs, 1, 1, 1, "", 1, 1, 1);
  // Bulk 3,000 encrypted cookies
  for (let i = 0; i < 3000; i += 1) {
    const host = `.bulk-${i % 100}.example.test`;
    ckIns.run(
      host,
      `bk_${i}`,
      "",
      encryptMacCookieValue(chromeKey, host, `val_${i}`),
      "/",
      futureUs,
      1,
      1,
      1,
      "",
      100 + i,
      100 + i,
      1,
    );
  }
  ckDb.exec("COMMIT");
  ckDb.close();

  // 200 encrypted logins + 1 v20 login
  const lgDb = new DatabaseSync(path.join(cDef, "Login Data"));
  lgDb.exec("CREATE TABLE logins (origin_url TEXT, action_url TEXT, username_value TEXT, password_value BLOB)");
  lgDb.exec("BEGIN");
  const lgIns = lgDb.prepare("INSERT INTO logins VALUES (?, ?, ?, ?)");
  lgIns.run(
    `http://127.0.0.1:${authPort}/login`,
    `http://127.0.0.1:${authPort}/login`,
    "owner@gamestudio.local",
    encryptMacPassword(chromeKey, QA_PASSWORD_PLAINTEXT),
  );
  lgIns.run("https://v20.test/login", "", "v20user", Buffer.from("v20-appbound-pw"));
  for (let i = 0; i < 199; i += 1) {
    lgIns.run(
      `https://app-${i}.example.test/login`,
      "",
      `user${i}@example.test`,
      encryptMacPassword(chromeKey, `Pwd_${i}_Secret!`),
    );
  }
  lgDb.exec("COMMIT");
  lgDb.close();

  // Edge Default (small valid profile)
  const eDef = path.join(edgeRoot, "Default");
  fs.mkdirSync(path.join(eDef, "Network"), { recursive: true });
  fs.writeFileSync(
    path.join(edgeRoot, "Local State"),
    JSON.stringify({ profile: { info_cache: { Default: { name: "QA Edge" } } } }),
  );
  fs.writeFileSync(
    path.join(eDef, "Bookmarks"),
    JSON.stringify({
      roots: {
        bookmark_bar: {
          type: "folder",
          name: "Bar",
          children: Array.from({ length: 100 }, (_, i) => ({
            type: "url",
            name: `Edge BM ${i}`,
            url: `https://edge-${i}.example.test/`,
          })),
        },
      },
    }),
  );
  const eCk = new DatabaseSync(path.join(eDef, "Network", "Cookies"));
  eCk.exec(
    "CREATE TABLE cookies (host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, samesite INTEGER, top_frame_site_key TEXT, creation_utc INTEGER, last_update_utc INTEGER, has_expires INTEGER)",
  );
  const eIns = eCk.prepare("INSERT INTO cookies VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  for (let i = 0; i < 50; i += 1) {
    eIns.run(
      ".edge.example.test",
      `ed_${i}`,
      "",
      encryptMacCookieValue(edgeKey, ".edge.example.test", `edge_val_${i}`),
      "/",
      futureUs,
      1,
      1,
      1,
      "",
      10,
      10,
      1,
    );
  }
  eCk.close();

  // Arc Default (corrupt Cookies SQLite to verify per-browser error isolation)
  const aDef = path.join(arcRoot, "Default");
  fs.mkdirSync(path.join(aDef, "Network"), { recursive: true });
  fs.writeFileSync(
    path.join(arcRoot, "Local State"),
    JSON.stringify({ profile: { info_cache: { Default: { name: "Corrupt Arc" } } } }),
  );
  fs.writeFileSync(path.join(aDef, "Network", "Cookies"), "corrupt-sqlite-data", "utf8");

  return {
    roots: { chrome: chromeRoot, edge: edgeRoot, arc: arcRoot },
    keychain: { chrome: chromeKc, edge: edgeKc, arc: "qa-arc-kc" },
  };
}

function parseCookieHeader(header) {
  const map = new Map();
  for (const part of String(header || "").split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    map.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
  }
  return map;
}

function startAuthAndRedirectServer(port) {
  const server = http.createServer((req, res) => {
    const urlPath = (req.url || "/").split("?")[0];
    const cookies = parseCookieHeader(req.headers.cookie);

    if (urlPath === "/redirect-chain") {
      res.writeHead(302, { Location: "/signin-hop" });
      res.end();
      return;
    }
    if (urlPath === "/signin-hop") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><head><meta charset="utf-8"><title>Redirecting</title></head><body>
        <p>Redirecting…</p>
        <script>setTimeout(() => { window.location.replace('/signin-final'); }, 15);</script>
      </body></html>`);
      return;
    }
    if (urlPath === "/signin-final") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><head><meta charset="utf-8"><title>Sign In Final</title></head>
        <body style="font-family:-apple-system,sans-serif;padding:24px;background:#0f172a;color:#f8fafc;">
          <h1>SIGNIN_FINAL_OK</h1>
          <form method="POST" action="/login">
            <input name="email" type="email" value="owner@gamestudio.local" />
            <input name="password" type="password" value="" />
            <button type="submit">Sign In</button>
          </form>
        </body></html>`);
      return;
    }
    if (urlPath === "/login" && req.method === "POST") {
      res.writeHead(302, {
        Location: "/account",
        "Set-Cookie": [
          "gs_sid=sess-live-value; Path=/; HttpOnly",
          "gs_remember=rem-live-token; Path=/; HttpOnly; Max-Age=86400",
        ],
      });
      res.end();
      return;
    }
    if (urlPath === "/account") {
      const sid = cookies.get("gs_sid");
      const rem = cookies.get("gs_remember");
      const authed = sid === "sess-live-value" && rem === "rem-live-token";
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><head><meta charset="utf-8"><title>${authed ? "Account Logged In" : "Login Required"}</title></head>
        <body style="font-family:-apple-system,sans-serif;padding:28px;background:${authed ? "#064e3b" : "#1e293b"};color:#f8fafc;">
          <h1 id="auth-state">${authed ? "LOGGED_IN: owner@gamestudio.local" : "LOGIN_REQUIRED"}</h1>
          <p id="cookie-debug">sid=${sid ?? "none"} remember=${rem ?? "none"}</p>
        </body></html>`);
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<!doctype html><html><body>OK</body></html>");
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
  throw new Error(`Timed out waiting for /healthz on :${port}`);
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
    await sleep(150);
  }
  throw new Error(`Timed out waiting for (${expr}), last=${JSON.stringify(lastVal)}`);
}

async function saveShot(conn, fileName) {
  const dest = path.join(ARTIFACTS_DIR, fileName);
  const res = await conn.send("Page.captureScreenshot", { format: "png" }, 15000);
  fs.writeFileSync(dest, Buffer.from(res.data, "base64"));
  return { path: dest, bytes: fs.statSync(dest).size };
}

async function main() {
  fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
  const live3900Before = findListeningPid(3900);
  const scratchRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-qa-imp-"));
  const dataDir = path.join(scratchRoot, "data");
  const userDataDir = path.join(scratchRoot, "userData");
  const browsersDir = path.join(scratchRoot, "browsers");
  const bridgeInfoFile = path.join(scratchRoot, "bridge-info.json");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.mkdirSync(browsersDir, { recursive: true });

  const serverPort = await getFreePort();
  const cdpPort = await getFreePort();
  const authPort = await getFreePort();
  const authServer = await startAuthAndRedirectServer(authPort);
  const synthetic = buildSyntheticProfiles(browsersDir, authPort);
  const serverBase = `http://127.0.0.1:${serverPort}`;
  const adminPassword = "QaVerifyPassword!1";
  const newPassword = "QaVerifyPassword!2";

  let serverProc = null;
  let electronProc = null;
  let uiConn = null;
  let pageConn = null;

  const report = {
    recordedAt: new Date().toISOString(),
    live3900Before,
    live3900After: null,
    live3900Untouched: false,
    checks: {},
    perf: {},
    screenshots: {},
    overallPass: false,
  };

  try {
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
      return { status: r.status, json: await r.json().catch(() => null) };
    };

    const electronBin = resolveElectronBinary();
    electronProc = spawn(
      electronBin,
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
          GAMESTUDIO_WEB_DIST_DIR: path.join(REPO_ROOT, "apps", "web", "dist"),
          GS_BROWSER_IMPORT_TEST_ROOTS: JSON.stringify(synthetic.roots),
          GS_BROWSER_IMPORT_TEST_KEYCHAIN_JSON: JSON.stringify(synthetic.keychain),
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    const uiTarget = await waitForTarget(
      cdpPort,
      (t) => t.type === "page" && String(t.url).startsWith("gamestudio://"),
      25000,
    );
    uiConn = await connectTarget(uiTarget.webSocketDebuggerUrl);
    await uiConn.evalJson(`(() => {
      localStorage.setItem("gamestudio_server_url", ${JSON.stringify(serverBase)});
      localStorage.setItem("gamestudio_app_token", ${JSON.stringify(sessionToken)});
      return true;
    })()`);
    await uiConn.send("Page.reload");
    await waitForEval(uiConn, `Boolean(document.querySelector('[data-testid="right-dock-rail-browser"]'))`, 25000);
    await sleep(700);

    const bridgeInfo = JSON.parse(fs.readFileSync(bridgeInfoFile, "utf8"));
    const bridgeRpc = async (action, payload = {}) => {
      const r = await fetch(`${bridgeInfo.url}/bridge/rpc`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${bridgeInfo.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ action, payload }),
      });
      return r.json();
    };

    // Open built-in browser pane
    await uiConn.evalJson(`document.querySelector('[data-testid="right-dock-rail-browser"]').click()`);
    await waitForEval(uiConn, `Boolean(document.querySelector('[data-testid="browser-direct-slot"]'))`, 15000);

    // ===== QA 1: Multi-hop redirect + ERR_ABORTED + Google sign-in + stale error clearing =====
    await apiJson("/api/plugins/gs.browser/navigate", "POST", {
      url: `${authServer.baseUrl}/redirect-chain`,
      spaceId: "space-user",
    });
    const redirectTarget = await waitForTarget(
      cdpPort,
      (t) => t.type === "page" && String(t.url).includes("/signin-final"),
      12000,
    );
    const redirConn = await connectTarget(redirectTarget.webSocketDebuggerUrl);
    const finalHeading = await waitForEval(redirConn, `document.body?.innerText?.includes("SIGNIN_FINAL_OK")`, 8000);
    redirConn.ws.close();
    await sleep(300);
    const redirectUiErr = await uiConn.evalJson(
      `document.querySelector('[data-testid="browser-workspace"] .gs-callout-danger')?.textContent || ""`,
    );
    const redirectUrlVal = await uiConn.evalJson(
      `document.querySelector('[data-testid="browser-url-input"]')?.value || ""`,
    );

    // Real Google ServiceLogin check (gracefully record network failure if blocked)
    let googleCheck = { reachable: false, url: "", errorBanner: "", note: "" };
    try {
      const gNav = await apiJson("/api/plugins/gs.browser/navigate", "POST", {
        url: "https://accounts.google.com/ServiceLogin",
        spaceId: "space-user",
      });
      await sleep(2500);
      const gList = await listCdpTargets(cdpPort);
      const gTarget = gList.find((t) => t.type === "page" && String(t.url).includes("google.com"));
      const gBanner = await uiConn.evalJson(
        `document.querySelector('[data-testid="browser-workspace"] .gs-callout-danger')?.textContent || ""`,
      );
      if (gTarget?.webSocketDebuggerUrl) {
        const gConn = await connectTarget(gTarget.webSocketDebuggerUrl);
        await sleep(500);
        report.screenshots.googlePage = await saveShot(gConn, "01-google-signin-page.png");
        gConn.ws.close();
      }
      report.screenshots.googleUi = await saveShot(uiConn, "01-google-signin-no-err-aborted.png");
      googleCheck = {
        reachable: Boolean(gTarget),
        status: gNav.status,
        url: gTarget?.url ?? "",
        errorBanner: gBanner,
        hasErrAborted: /ERR_ABORTED|\(-3\)/i.test(gBanner),
      };
    } catch (err) {
      googleCheck = {
        reachable: false,
        url: "",
        errorBanner: "",
        hasErrAborted: false,
        note: err instanceof Error ? err.message : String(err),
      };
    }

    // Genuine failure shows banner, then navigating to /account clears it automatically
    const badNav = await apiJson("/api/plugins/gs.browser/navigate", "POST", {
      url: "https://this-host-does-not-exist-gs-qa.invalid/",
      spaceId: "space-user",
    }).catch(() => ({ status: 500, json: null }));
    let badBanner = "";
    const badDeadline = Date.now() + 4000;
    while (Date.now() < badDeadline) {
      badBanner = await uiConn.evalJson(
        `document.querySelector('[data-testid="browser-workspace"] .gs-callout-danger')?.textContent || ""`,
      );
      if (badBanner) break;
      await sleep(150);
    }
    report.checks.genuineFailureCheck = { status: badNav.status, badBanner };

    // ===== QA 3 (Before Import): Open /account and confirm LOGIN_REQUIRED =====
    await apiJson("/api/plugins/gs.browser/navigate", "POST", {
      url: `${authServer.baseUrl}/account`,
      spaceId: "space-user",
    });
    const acctTarget = await waitForTarget(
      cdpPort,
      (t) => t.type === "page" && String(t.url).startsWith(`${authServer.baseUrl}/account`),
      12000,
    );
    pageConn = await connectTarget(acctTarget.webSocketDebuggerUrl);
    await waitForEval(pageConn, `document.getElementById("auth-state")?.textContent?.includes("LOGIN_REQUIRED")`, 8000);
    await sleep(300);
    const clearedBannerAfterNav = await uiConn.evalJson(
      `document.querySelector('[data-testid="browser-workspace"] .gs-callout-danger')?.textContent || ""`,
    );
    report.screenshots.beforeCookieImport = await saveShot(
      pageConn,
      "05-before-cookie-import-login-required.png",
    );

    report.checks.errAbortedAndRedirects = {
      ok:
        Boolean(finalHeading) &&
        !redirectUiErr &&
        String(redirectUrlVal).includes("signin-final") &&
        !googleCheck.hasErrAborted &&
        Boolean(badBanner) &&
        /ERR_NAME_NOT_RESOLVED|ERR_|-105/i.test(badBanner) &&
        !clearedBannerAfterNav,
      redirectUiErr,
      redirectUrlVal,
      badBanner,
      clearedBannerAfterNav,
      googleCheck,
    };

    // ===== QA 2: Non-blocking multi-browser detection, progress, cancel & event-loop lag =====
    // Start renderer event-loop gap monitor
    await uiConn.evalJson(`(() => {
      window.__qaLag = { maxGapMs: 0, last: performance.now(), running: true, ticks: 0 };
      const tick = () => {
        if (!window.__qaLag.running) return;
        const now = performance.now();
        const gap = now - window.__qaLag.last;
        if (window.__qaLag.ticks > 0 && gap > window.__qaLag.maxGapMs) {
          window.__qaLag.maxGapMs = gap;
        }
        window.__qaLag.last = now;
        window.__qaLag.ticks += 1;
        setTimeout(tick, 16);
      };
      setTimeout(tick, 16);
      return true;
    })()`);

    const openT0 = Date.now();
    await uiConn.evalJson(`document.querySelector('[data-testid="browser-more-menu-btn"]').click()`);
    await waitForEval(uiConn, `Boolean(document.querySelector('[data-testid="browser-menu-import"]'))`, 3000);
    await uiConn.evalJson(`document.querySelector('[data-testid="browser-menu-import"]').click()`);
    await waitForEval(uiConn, `Boolean(document.querySelector('[data-testid="browser-import-dialog"]'))`, 3000);
    const dialogOpenMs = Date.now() - openT0;

    // Wait for non-blocking detection to complete and display Chrome, Edge, Arc
    await waitForEval(
      uiConn,
      `Boolean(document.querySelector('[data-testid="browser-import-profile-chrome-Default"]'))`,
      15000,
    );
    await sleep(200);
    // Select Edge + Arc + enable Passwords checkbox
    await uiConn.evalJson(`(() => {
      const edge = document.querySelector('[data-testid="browser-import-profile-edge-Default"]');
      const arc = document.querySelector('[data-testid="browser-import-profile-arc-Default"]');
      const pw = document.querySelector('[data-testid="browser-import-opt-passwords"]');
      if (edge && !edge.checked) edge.click();
      if (arc && !arc.checked) arc.click();
      if (pw && !pw.checked) pw.click();
      return true;
    })()`);
    await sleep(150);
    await waitForEval(
      uiConn,
      `(() => {
        const d = document.querySelector('[data-testid="browser-import-dialog"]');
        return d && d.getAttribute('data-motion-state') === 'entered' && getComputedStyle(d).opacity === '1';
      })()`,
      3000,
    );
    report.screenshots.importSelect = await saveShot(uiConn, "02-import-dialog-select.png");

    // First run: start and cancel mid-flight
    await uiConn.evalJson(`document.querySelector('[data-testid="browser-import-submit"]').click()`);
    let sawProgress = false;
    try {
      await waitForEval(uiConn, `Boolean(document.querySelector('[data-testid="browser-import-progress"]'))`, 5000);
      sawProgress = true;
      await uiConn.evalJson(`document.querySelector('[data-testid="browser-import-cancel"]')?.click()`);
      report.screenshots.importProgress = await saveShot(uiConn, "03-import-dialog-progress.png");
      await waitForEval(uiConn, `Boolean(document.querySelector('[data-testid="browser-import-result"]'))`, 15000);
    } catch {}
    const cancelResultText = await uiConn.evalJson(
      `document.querySelector('[data-testid="browser-import-result"]')?.textContent || ""`,
    );

    // Second run: full multi-browser import (Chrome + Edge + corrupt Arc); capture live progress bar before completion
    const impStart = Date.now();
    await uiConn.evalJson(`document.querySelector('[data-testid="browser-import-submit"]').click()`);
    try {
      await waitForEval(uiConn, `Boolean(document.querySelector('[data-testid="browser-import-progress"]'))`, 2500);
      report.screenshots.importProgress = await saveShot(uiConn, "03-import-dialog-progress.png");
    } catch {}
    await waitForEval(
      uiConn,
      `(() => {
        const el = document.querySelector('[data-testid="browser-import-result"]');
        return Boolean(el && !el.textContent.includes('已取消导入'));
      })()`,
      30000,
    );
    const importDurationMs = Date.now() - impStart;
    await sleep(250);
    const summaryText = await uiConn.evalJson(
      `document.querySelector('[data-testid="browser-import-result"]')?.textContent || ""`,
    );
    report.screenshots.importSummary = await saveShot(uiConn, "04-import-dialog-summary.png");

    const lagStats = await uiConn.evalJson(`(() => {
      window.__qaLag.running = false;
      return { maxGapMs: Math.round(window.__qaLag.maxGapMs * 10) / 10, ticks: window.__qaLag.ticks };
    })()`);
    report.perf = { dialogOpenMs, importDurationMs, ...lagStats };

    // Close import dialog so the native WebContentsView unfreezes (setVisible(true)) before capturing its screenshot
    await uiConn.evalJson(`document.querySelector('[data-testid="browser-import-close"]')?.click()`);
    await waitForEval(
      uiConn,
      `document.querySelector('[data-testid="browser-direct-slot"]')?.getAttribute('data-overlay-blocked') === 'false'`,
      8000,
    );
    await sleep(300);

    // Wait for auto-reload of /account tab to finish & check LOGGED_IN
    const autoReloadedText = await waitForEval(
      pageConn,
      `(() => {
        const t = document.getElementById("auth-state")?.textContent || "";
        return t.includes("LOGGED_IN:") ? t : null;
      })()`,
      10000,
    );
    report.screenshots.afterCookieImport = await saveShot(
      pageConn,
      "06-after-cookie-import-logged-in.png",
    );

    // Fresh navigation to /account confirms cookies persisted & flushed
    await apiJson("/api/plugins/gs.browser/navigate", "POST", {
      url: `${authServer.baseUrl}/account`,
      spaceId: "space-user",
    });
    const freshText = await waitForEval(
      pageConn,
      `(() => {
        const t = document.getElementById("auth-state")?.textContent || "";
        return t.includes("LOGGED_IN:") ? t : null;
      })()`,
      10000,
    );

    // Inspect real Electron session cookies via bridge
    const cookieResp = await bridgeRpc("getAllCookies", {});
    const allCookies = cookieResp?.data?.cookies ?? [];
    const findCookie = (name, domainSub) =>
      allCookies.find((c) => c.name === name && String(c.domain ?? "").includes(domainSub));
    const cSid = findCookie("gs_sid", "127.0.0.1");
    const cRem = findCookie("gs_remember", "127.0.0.1");
    const cExp = findCookie("gs_expired", "127.0.0.1");
    const cHostGaps = findCookie("__Host-GAPS", "accounts.google.com");
    const cSecPsid = findCookie("__Secure-1PSID", "google.com");

    // Verify encrypted vault has zero plaintext password bytes
    const vaultDbPath = path.join(userDataDir, "plugins", "gs.browser", "vault", "vault.db");
    const vaultRaw = fs.existsSync(vaultDbPath) ? fs.readFileSync(vaultDbPath) : Buffer.alloc(0);
    const hasPlaintextLeak = vaultRaw.includes(Buffer.from(QA_PASSWORD_PLAINTEXT, "utf8"));

    report.checks.nonBlockingImportAndCancel = {
      ok:
        dialogOpenMs < 1000 &&
        sawProgress &&
        lagStats.maxGapMs < 1500 &&
        String(summaryText).includes("导入完成") &&
        String(summaryText).includes("Arc"),
      dialogOpenMs,
      importDurationMs,
      sawProgress,
      cancelResultText: String(cancelResultText).slice(0, 160),
      summaryText: String(summaryText).slice(0, 400),
      lagStats,
    };

    report.checks.cookieSessionRestore = {
      ok:
        Boolean(autoReloadedText) &&
        Boolean(freshText) &&
        cSid?.value === "sess-live-value" &&
        cRem?.value === "rem-live-token" &&
        !cExp &&
        cHostGaps?.value === "qa-host-gaps-val" &&
        cHostGaps?.secure === true &&
        cSecPsid?.value === "qa-sec-1psid-val" &&
        cSecPsid?.secure === true &&
        !hasPlaintextLeak,
      autoReloadedText,
      freshText,
      cookieCount: allCookies.length,
      cSid: cSid ? { value: cSid.value, httpOnly: cSid.httpOnly, domain: cSid.domain } : null,
      cRem: cRem ? { value: cRem.value, httpOnly: cRem.httpOnly, domain: cRem.domain } : null,
      expiredSkipped: !cExp,
      cHostGaps: cHostGaps ? { domain: cHostGaps.domain, path: cHostGaps.path, secure: cHostGaps.secure } : null,
      cSecPsid: cSecPsid ? { domain: cSecPsid.domain, secure: cSecPsid.secure } : null,
      hasPlaintextLeak,
      consoleErrors: uiConn.consoleErrors,
    };

    report.live3900After = findListeningPid(3900);
    report.live3900Untouched = report.live3900Before === report.live3900After;
    report.overallPass =
      report.checks.errAbortedAndRedirects.ok &&
      report.checks.nonBlockingImportAndCancel.ok &&
      report.checks.cookieSessionRestore.ok &&
      report.live3900Untouched;
  } finally {
    report.live3900After = findListeningPid(3900);
    report.live3900Untouched = report.live3900Before === report.live3900After;
    try { pageConn?.ws.close(); } catch {}
    try { uiConn?.ws.close(); } catch {}
    killPidSafe(electronProc?.pid);
    killPidSafe(serverProc?.pid);
    await authServer.close().catch(() => undefined);
    await sleep(400);
    fs.rmSync(scratchRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
    fs.writeFileSync(
      path.join(ARTIFACTS_DIR, "qa-report.json"),
      JSON.stringify(report, null, 2),
      "utf8",
    );
    console.log(JSON.stringify(report, null, 2));
  }

  if (!report.overallPass) {
    process.exitCode = 1;
  }
}

void main().catch((err) => {
  console.error("[verify-browser-import-login-qa] fatal:", err);
  process.exit(1);
});
