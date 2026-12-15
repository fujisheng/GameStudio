#!/usr/bin/env node
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import module from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (typeof module.registerHooks === "function") {
  const localProtocolDist = path.join(REPO_ROOT, "packages", "protocol", "dist", "index.js");
  if (fs.existsSync(localProtocolDist)) {
    const protocolUrl = pathToFileURL(localProtocolDist).href;
    module.registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier === "@gamestudio/protocol") {
          return { url: protocolUrl, shortCircuit: true };
        }
        return nextResolve(specifier, context);
      },
    });
  }
}
const TEMP_BASE =
  process.env.TMPDIR?.trim() || "/Volumes/FData/MacStorage/Temporary/gamestudio";
const HTTP_ONLY = process.argv.includes("--http-only");

function findFileRecursively(dir, targetNames, maxDepth = 4, depth = 0) {
  if (depth > maxDepth || !fs.existsSync(dir)) return null;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isFile() && targetNames.includes(entry.name)) {
      return fullPath;
    }
    if (entry.isDirectory()) {
      const nested = findFileRecursively(fullPath, targetNames, maxDepth, depth + 1);
      if (nested) return nested;
    }
  }
  return null;
}

function discoverHeadlessBrowserExecutable() {
  const envExe = process.env.CHROME_EXECUTABLE?.trim();
  if (envExe && fs.existsSync(envExe)) return envExe;

  const pwCache = path.join(os.homedir(), "Library", "Caches", "ms-playwright");
  if (fs.existsSync(pwCache)) {
    const dirs = fs
      .readdirSync(pwCache)
      .filter((d) => d.startsWith("chromium_headless_shell-") || d.startsWith("chromium-"))
      .sort()
      .reverse();
    for (const dir of dirs) {
      const found = findFileRecursively(path.join(pwCache, dir), [
        "chrome-headless-shell",
        "Google Chrome for Testing",
        "Chromium",
        "chrome",
      ]);
      if (found) return found;
    }
  }

  const macApps = [
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ];
  for (const appPath of macApps) {
    if (fs.existsSync(appPath)) return appPath;
  }

  return null;
}

async function runCdpCheck({ executablePath, httpBase, cookieValue, profileDir, expectedBuildId }) {
  const child = spawn(
    executablePath,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--remote-debugging-port=0",
      `--user-data-dir=${profileDir}`,
      "about:blank",
    ],
    {
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  let ws = null;
  try {
    const browserWsUrl = await new Promise((resolve, reject) => {
      let stderrBuf = "";
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for Chrome DevTools WS. stderr:\n${stderrBuf}`));
      }, 10_000);

      const onData = (chunk) => {
        stderrBuf += chunk.toString();
        const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderrBuf);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      };
      child.stderr.on("data", onData);
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`Browser exited early (code=${code}). stderr:\n${stderrBuf}`));
      });
    });

    const parsedWs = new URL(browserWsUrl);
    const targetsRes = await fetch(`http://127.0.0.1:${parsedWs.port}/json/list`);
    const targets = await targetsRes.json();
    const pageTarget = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl) ?? targets[0];
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error("No page DevTools WebSocket target found");
    }

    ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("CDP WebSocket connect timeout")), 5_000);
      ws.addEventListener("open", () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
      ws.addEventListener("error", (err) => {
        clearTimeout(timer);
        reject(new Error(`CDP WebSocket error: ${err?.message ?? "unknown"}`));
      }, { once: true });
    });

    let nextId = 0;
    const pending = new Map();
    const exceptions = [];
    const consoleErrors = [];
    const httpErrors = [];

    ws.addEventListener("message", (evt) => {
      const msg = JSON.parse(String(evt.data));
      if (typeof msg.id === "number" && pending.has(msg.id)) {
        const entry = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) {
          entry.reject(new Error(`${msg.error.message} (${msg.error.code})`));
        } else {
          entry.resolve(msg.result ?? {});
        }
        return;
      }
      if (msg.method === "Runtime.exceptionThrown") {
        const desc =
          msg.params?.exceptionDetails?.exception?.description ??
          msg.params?.exceptionDetails?.text ??
          "Uncaught JS exception";
        exceptions.push(desc);
      } else if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
        const text = (msg.params.args ?? [])
          .map((a) => a.value ?? a.description ?? "")
          .join(" ")
          .trim();
        if (text) consoleErrors.push(text);
      } else if (msg.method === "Log.entryAdded" && msg.params?.entry?.level === "error") {
        const u = msg.params.entry.url ?? "";
        if (!u.endsWith("/favicon.ico")) {
          consoleErrors.push(`${msg.params.entry.text} (${u})`);
        }
      } else if (msg.method === "Network.responseReceived") {
        const status = msg.params?.response?.status ?? 0;
        const url = msg.params?.response?.url ?? "";
        if (status >= 400 && !url.endsWith("/favicon.ico")) {
          httpErrors.push(`${status} ${url}`);
        }
      }
    });

    const cdp = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++nextId;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`CDP timeout on ${method}`));
        }, 8_000);
        pending.set(id, {
          resolve: (val) => {
            clearTimeout(timer);
            resolve(val);
          },
          reject: (err) => {
            clearTimeout(timer);
            reject(err);
          },
        });
        ws.send(JSON.stringify({ id, method, params }));
      });

    await cdp("Page.enable");
    await cdp("Runtime.enable");
    await cdp("Log.enable");
    await cdp("Network.enable");
    await cdp("Emulation.setDeviceMetricsOverride", {
      width: 1360,
      height: 860,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp("Network.setCookie", {
      name: "studio_session",
      value: cookieValue,
      url: httpBase,
      httpOnly: true,
      path: "/",
    });

    await cdp("Page.navigate", { url: `${httpBase}/` });

    const deadline = Date.now() + 12_000;
    let domCheck = null;
    while (Date.now() < deadline) {
      const evalRes = await cdp("Runtime.evaluate", {
        expression: `(() => {
          const trigger = document.querySelector('[data-testid="account-menu-trigger"]');
          const root = document.getElementById("root");
          return {
            ready: Boolean(trigger && root && root.innerText.trim().length > 10),
            nodeCount: document.querySelectorAll("*").length,
            hasTopDriftBanner: Boolean(document.querySelector('[data-testid="server-stale-warning"]'))
          };
        })()`,
        returnByValue: true,
      });
      const val = evalRes.result?.value;
      if (val?.ready) {
        domCheck = val;
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }

    if (!domCheck?.ready) {
      throw new Error("Real Chromium page failed to mount AppShell ([data-testid='account-menu-trigger']) within 12s");
    }

    const domAuditRes = await cdp("Runtime.evaluate", {
      expression: `(() => {
        const studioIcons = Array.from(document.querySelectorAll('svg[data-studio-icon]'));
        const invalidStudioViewBox = studioIcons.filter((svg) => svg.getAttribute('viewBox') !== '0 0 256 256').length;
        const legacyLucide = document.querySelectorAll('svg.lucide, svg[viewBox="0 0 24 24"]').length;
        const aside = document.querySelector('aside');
        const main = document.querySelector('main');
        const asideRect = aside ? aside.getBoundingClientRect() : null;
        const mainRect = main ? main.getBoundingClientRect() : null;
        const horizontalOverflow = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
        return {
          clientBuildId: document.documentElement.dataset.webBuildId ?? null,
          studioIconCount: studioIcons.length,
          invalidStudioViewBox,
          legacyLucide,
          horizontalOverflow,
          hasUpdateToast: Boolean(document.querySelector('[data-testid="frontend-update-toast"]')),
          asideWidth: asideRect ? Math.round(asideRect.width) : null,
          asideRight: asideRect ? Math.round(asideRect.right) : null,
          mainLeft: mainRect ? Math.round(mainRect.left) : null,
        };
      })()`,
      returnByValue: true,
    });
    const audit = domAuditRes.result?.value;
    if (expectedBuildId && audit?.clientBuildId !== expectedBuildId) {
      throw new Error(`Client DOM webBuildId mismatch: expected=${expectedBuildId}, actual=${audit?.clientBuildId}`);
    }
    if (!audit || audit.studioIconCount < 5 || audit.invalidStudioViewBox > 0 || audit.legacyLucide > 0) {
      throw new Error(`Upgraded StudioIcon DOM audit failed: ${JSON.stringify(audit)}`);
    }
    if (audit.horizontalOverflow > 0) {
      throw new Error(`Desktop 1360x860 horizontal overflow detected: ${audit.horizontalOverflow}px`);
    }
    if (audit.hasUpdateToast) {
      throw new Error("Unexpected frontend-update-toast appeared on fresh build");
    }
    if (audit.asideRight !== null && audit.mainLeft !== null && audit.asideRight > audit.mainLeft + 1) {
      throw new Error(`Sidebar overlaps main canvas: asideRight=${audit.asideRight}, mainLeft=${audit.mainLeft}`);
    }

    const popoverRes = await cdp("Runtime.evaluate", {
      expression: `(() => {
        const trigger = document.querySelector('[data-testid="account-menu-trigger"]');
        trigger.click();
        return new Promise((res) => {
          setTimeout(() => {
            res({
              popoverOpen: Boolean(document.querySelector('[data-testid="account-menu-popover"]')),
              hasStaleWarning: Boolean(document.querySelector('[data-testid="server-stale-warning"]'))
            });
          }, 120);
        });
      })()`,
      awaitPromise: true,
      returnByValue: true,
    });

    const popVal = popoverRes.result?.value;
    if (!popVal?.popoverOpen) {
      throw new Error("Clicking account-menu-trigger did not open account-menu-popover");
    }
    if (popVal?.hasStaleWarning) {
      throw new Error("Unexpected server-stale-warning appeared against fresh server build");
    }
    if (exceptions.length > 0) {
      throw new Error(`Uncaught browser exceptions:\n${exceptions.join("\n")}`);
    }
    if (consoleErrors.length > 0) {
      throw new Error(`Browser console errors:\n${consoleErrors.join("\n")}`);
    }
    if (httpErrors.length > 0) {
      throw new Error(`Unexpected browser HTTP >= 400 responses:\n${httpErrors.join("\n")}`);
    }

    return {
      nodeCount: domCheck.nodeCount,
      studioIconCount: audit.studioIconCount,
      exceptions: 0,
      consoleErrors: 0,
      httpErrors: 0,
    };
  } finally {
    try {
      ws?.close();
    } catch {}
    if (!child.killed) {
      child.kill("SIGKILL");
    }
  }
}

async function main() {
  const serverAppJs = path.join(REPO_ROOT, "apps/server/dist/app.js");
  const serverConfigJs = path.join(REPO_ROOT, "apps/server/dist/config.js");
  const webDistDir = path.join(REPO_ROOT, "apps/web/dist");
  const webIndexHtml = path.join(webDistDir, "index.html");
  const webBuildMeta = path.join(webDistDir, "build-meta.json");

  for (const requiredFile of [serverAppJs, serverConfigJs, webIndexHtml, webBuildMeta]) {
    if (!fs.existsSync(requiredFile)) {
      throw new Error(`Missing build artifact: ${requiredFile}. Run npm run build first.`);
    }
  }

  fs.mkdirSync(TEMP_BASE, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(TEMP_BASE, "gs-verify-ui-real-"));
  const dataDir = path.join(tmpDir, "data");
  const profileDir = path.join(tmpDir, "chrome-profile");
  const adminPassword = `verify-ui-${crypto.randomBytes(6).toString("hex")}`;

  const [{ buildServer }, { loadServerConfig }] = await Promise.all([
    import(pathToFileURL(serverAppJs).href),
    import(pathToFileURL(serverConfigJs).href),
  ]);

  const config = loadServerConfig({
    ...process.env,
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0",
    STUDIO_ADMIN_USERNAME: "admin",
    STUDIO_ADMIN_PASSWORD: adminPassword,
    STUDIO_TOKEN_SECRET: crypto.randomBytes(24).toString("hex"),
    STUDIO_WEB_DIST_DIR: webDistDir,
    STUDIO_DISCOVERY_ENABLED: "false",
  });

  const server = await buildServer(config);
  try {
    const httpBase = await server.app.listen({ port: 0, host: "127.0.0.1" });

    // 1. Real static + /build-meta.json + /healthz checks
    const indexRes = await fetch(`${httpBase}/`);
    if (indexRes.status !== 200) throw new Error(`GET / returned ${indexRes.status}`);
    const indexHtml = await indexRes.text();
    if (!indexHtml.includes('id="root"')) throw new Error("GET / missing #root container");

    const metaRes = await fetch(`${httpBase}/build-meta.json`);
    if (metaRes.status !== 200) throw new Error(`GET /build-meta.json returned ${metaRes.status}`);
    const metaJson = await metaRes.json();
    if (!metaJson?.buildId) throw new Error("/build-meta.json missing buildId");

    const swRes = await fetch(`${httpBase}/sw.js`);
    if (swRes.status !== 200) throw new Error(`GET /sw.js returned ${swRes.status}`);
    const swText = await swRes.text();
    if (
      !swText.includes(metaJson.buildId) ||
      swText.includes("__GS_SW_CACHE_VERSION__") ||
      swText.includes("gamestudio-shell-v2")
    ) {
      throw new Error(`/sw.js was not stamped with current buildId=${metaJson.buildId}`);
    }

    const iconRes = await fetch(`${httpBase}/icon.svg`);
    if (iconRes.status !== 200) throw new Error(`GET /icon.svg returned ${iconRes.status}`);
    if (iconRes.headers.get("cache-control") !== "no-cache") {
      throw new Error(`GET /icon.svg expected Cache-Control: no-cache, got ${iconRes.headers.get("cache-control")}`);
    }

    const healthRes = await fetch(`${httpBase}/healthz`);
    if (healthRes.status !== 200) throw new Error(`GET /healthz returned ${healthRes.status}`);
    const healthJson = await healthRes.json();
    if (
      healthJson.status !== "ok" ||
      healthJson.buildMismatch !== false ||
      healthJson.serverCodeStale !== false ||
      healthJson.pendingMigrationsCount !== 0 ||
      healthJson.webBuildId !== metaJson.buildId
    ) {
      throw new Error(`Unexpected /healthz payload: ${JSON.stringify(healthJson)}`);
    }

    // 2. Real auth login + core endpoints
    const loginRes = await fetch(`${httpBase}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: adminPassword }),
    });
    if (loginRes.status !== 200) throw new Error(`POST /api/auth/login returned ${loginRes.status}`);
    const setCookie = loginRes.headers.get("set-cookie") ?? "";
    const cookiePair = setCookie.split(";")[0]?.trim() ?? "";
    const cookieMatch = /^studio_session=(.+)$/.exec(cookiePair);
    if (!cookieMatch?.[1]) throw new Error(`Missing studio_session Set-Cookie: ${setCookie}`);

    for (const apiPath of ["/api/projects", "/api/runtime/status", "/api/dispatch/overview"]) {
      const apiRes = await fetch(`${httpBase}${apiPath}`, {
        headers: { Cookie: cookiePair },
      });
      if (apiRes.status !== 200) {
        throw new Error(`GET ${apiPath} returned ${apiRes.status}`);
      }
    }

    if (HTTP_ONLY) {
      console.log(`verify:ui-real HTTP-only checks PASSED (${httpBase}, webBuildId=${metaJson.buildId})`);
      return;
    }

    // 3. Real headless Chromium CDP smoke check
    const exe = discoverHeadlessBrowserExecutable();
    if (!exe) {
      throw new Error("No local Chromium/Edge binary found for real CDP verification");
    }
    const cdpSummary = await runCdpCheck({
      executablePath: exe,
      httpBase,
      cookieValue: cookieMatch[1],
      profileDir,
      expectedBuildId: metaJson.buildId,
    });

    console.log(
      `verify:ui-real PASSED (http=${httpBase}, webBuildId=${metaJson.buildId}, browser=${path.basename(exe)}, domNodes=${cdpSummary.nodeCount}, studioIcons=${cdpSummary.studioIconCount}, consoleErrors=0, exceptions=0)`,
    );
  } finally {
    await server.close().catch(() => undefined);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("verify:ui-real FAILED:", err);
  process.exit(1);
});
