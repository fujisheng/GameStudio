/**
 * Shared QA scaffold for Chromium discovery, raw CDP sessions,
 * in-process server lifecycle, health checks, and session login.
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import module from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const TEMP_BASE = process.env.TMPDIR?.trim() || os.tmpdir();

const DEFAULT_MAC_APPS = Object.freeze([
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
]);

const BROWSER_BINARY_NAMES = Object.freeze([
  "chrome-headless-shell",
  "Google Chrome for Testing",
  "Chromium",
  "chrome",
]);

let protocolHookRegistered = false;

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function findFileRecursively(dir, targetNames, maxDepth = 4, depth = 0) {
  if (depth > maxDepth || !fs.existsSync(dir)) return null;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && targetNames.includes(entry.name)) return full;
    if (entry.isDirectory()) {
      const nested = findFileRecursively(full, targetNames, maxDepth, depth + 1);
      if (nested) return nested;
    }
  }
  return null;
}

export function discoverBrowserExecutable({ macApps = DEFAULT_MAC_APPS } = {}) {
  const envExe = process.env.CHROME_EXECUTABLE?.trim();
  if (envExe && fs.existsSync(envExe)) return envExe;

  const caches = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    path.join(os.homedir(), "Library", "Caches", "ms-playwright"),
    path.join(os.homedir(), ".cache", "ms-playwright"),
  ].filter(Boolean);

  for (const pwCache of caches) {
    if (!fs.existsSync(pwCache)) continue;
    const dirs = fs
      .readdirSync(pwCache)
      .filter((d) => d.startsWith("chromium_headless_shell-") || d.startsWith("chromium-"))
      .sort()
      .reverse();
    for (const dir of dirs) {
      const found = findFileRecursively(path.join(pwCache, dir), BROWSER_BINARY_NAMES);
      if (found) return found;
    }
  }

  for (const appPath of macApps) {
    if (fs.existsSync(appPath)) return appPath;
  }

  return null;
}

export async function cdpEvaluate(browser, expression, { awaitPromise = false } = {}) {
  const res = await browser.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise,
  });
  if (res.exceptionDetails) {
    throw new Error(
      res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? "evaluate failed",
    );
  }
  return res.result?.value;
}

export async function cdpWaitFor(browser, expression, timeoutMs = 15_000, label = expression) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await cdpEvaluate(browser, `Boolean(${expression})`)) return true;
    } catch {
      /* navigation in progress */
    }
    await sleep(120);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

export function createCdpEventCollector(
  browser,
  { ignoreExpectedAuth401 = false, trackHttpErrors = false } = {},
) {
  const consoleErrors = [];
  const exceptions = [];
  const httpErrors = [];

  const stop = browser.onEvent((msg) => {
    if (msg.method === "Runtime.exceptionThrown") {
      const d = msg.params?.exceptionDetails;
      exceptions.push(d?.exception?.description ?? d?.text ?? "Uncaught JS exception");
    } else if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
      const text = (msg.params.args ?? [])
        .map((a) => a.value ?? a.description ?? "")
        .join(" ")
        .trim();
      if (text) consoleErrors.push(text);
    } else if (msg.method === "Log.entryAdded" && msg.params?.entry?.level === "error") {
      const u = msg.params.entry.url ?? "";
      const txt = msg.params.entry.text ?? "";
      const isExpectedUnauthProbe =
        ignoreExpectedAuth401 && /\/api\/auth\/me(?:\?|$)/.test(u) && /\b401\b/.test(txt);
      if (!u.endsWith("/favicon.ico") && !isExpectedUnauthProbe) {
        consoleErrors.push(`${txt}${u ? ` (${u})` : ""}`);
      }
    } else if (trackHttpErrors && msg.method === "Network.responseReceived") {
      const status = msg.params?.response?.status ?? 0;
      const url = msg.params?.response?.url ?? "";
      if (status >= 400 && !url.endsWith("/favicon.ico")) {
        httpErrors.push(`${status} ${url}`);
      }
    }
  });

  return { consoleErrors, exceptions, httpErrors, stop };
}

export async function launchCdpBrowser({
  executablePath,
  profileDir,
  profilePrefix = "gs-qa-cdp-",
  extraArgs = [],
  wsTimeoutMs = 15_000,
  connectTimeoutMs = 8_000,
  defaultSendTimeoutMs = 20_000,
  cleanProfileOnClose,
} = {}) {
  const exe = executablePath ?? discoverBrowserExecutable();
  if (!exe) {
    throw new Error(
      "No local Chromium found (install via `npx playwright install chromium` or set CHROME_EXECUTABLE).",
    );
  }

  let resolvedProfileDir = profileDir;
  let shouldCleanProfile = cleanProfileOnClose;
  if (!resolvedProfileDir) {
    fs.mkdirSync(TEMP_BASE, { recursive: true });
    resolvedProfileDir = fs.mkdtempSync(path.join(TEMP_BASE, profilePrefix));
    if (shouldCleanProfile === undefined) shouldCleanProfile = true;
  } else if (shouldCleanProfile === undefined) {
    shouldCleanProfile = false;
  }

  const child = spawn(
    exe,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--remote-debugging-port=0",
      `--user-data-dir=${resolvedProfileDir}`,
      ...extraArgs,
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );

  let ws = null;
  const cleanupProcess = async () => {
    try {
      ws?.close();
    } catch {
      /* ignore */
    }
    if (child.exitCode === null && !child.killed) {
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.kill("SIGKILL");
      await Promise.race([exited, sleep(3000)]);
    }
    if (shouldCleanProfile) {
      try {
        fs.rmSync(resolvedProfileDir, {
          recursive: true,
          force: true,
          maxRetries: 5,
          retryDelay: 200,
        });
      } catch {
        /* Chromium may still flush its profile; leftover temp dir is harmless */
      }
    }
  };

  try {
    const wsUrl = await new Promise((resolve, reject) => {
      let buf = "";
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for DevTools WS:\n${buf}`));
      }, wsTimeoutMs);
      child.stderr.on("data", (chunk) => {
        buf += chunk.toString();
        const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(buf);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`Browser exited early (code=${code}):\n${buf}`));
      });
    });

    const port = new URL(wsUrl).port;
    const targetsRes = await fetch(`http://127.0.0.1:${port}/json/list`);
    const targets = await targetsRes.json();
    const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl) ?? targets[0];
    if (!page?.webSocketDebuggerUrl) {
      throw new Error("No page DevTools WebSocket target found");
    }

    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("CDP connect timeout")), connectTimeoutMs);
      ws.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      ws.addEventListener(
        "error",
        (e) => {
          clearTimeout(timer);
          reject(new Error(`CDP ws error ${e?.message ?? ""}`));
        },
        { once: true },
      );
    });

    let nextId = 0;
    const pending = new Map();
    const listeners = new Set();

    ws.addEventListener("message", (evt) => {
      const msg = JSON.parse(String(evt.data));
      if (typeof msg.id === "number" && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else p.resolve(msg.result ?? {});
        return;
      }
      for (const l of listeners) l(msg);
    });

    const send = (method, params = {}, timeoutMs = defaultSendTimeoutMs) =>
      new Promise((resolve, reject) => {
        const id = ++nextId;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`CDP timeout on ${method}`));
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

    await send("Page.enable");
    await send("Runtime.enable");
    await send("Log.enable");
    await send("Network.enable");

    const browser = {
      executable: exe,
      profileDir: resolvedProfileDir,
      send,
      onEvent: (fn) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
      evaluate: (expression, opts) => cdpEvaluate(browser, expression, opts),
      waitFor: (expression, timeoutMs, label) => cdpWaitFor(browser, expression, timeoutMs, label),
      captureScreenshot: async (
        screenshotPath,
        { format = "png", captureBeyondViewport = false } = {},
      ) => {
        const shot = await send("Page.captureScreenshot", { format, captureBeyondViewport });
        if (screenshotPath) {
          fs.mkdirSync(path.dirname(screenshotPath), { recursive: true });
          fs.writeFileSync(screenshotPath, Buffer.from(shot.data, "base64"));
        }
        return shot;
      },
      close: cleanupProcess,
    };

    return browser;
  } catch (err) {
    await cleanupProcess();
    throw err;
  }
}

export function registerProtocolDistHook(repoRoot = REPO_ROOT) {
  if (protocolHookRegistered || typeof module.registerHooks !== "function") return;
  const localProtocolDist = path.join(repoRoot, "packages", "protocol", "dist", "index.js");
  if (!fs.existsSync(localProtocolDist)) return;
  const protocolUrl = pathToFileURL(localProtocolDist).href;
  module.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "@gamestudio/protocol") {
        return { url: protocolUrl, shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
  });
  protocolHookRegistered = true;
}

export async function isHealthzOk(baseUrl, timeoutMs = 1500) {
  try {
    const res = await fetch(`${baseUrl}/healthz`, { signal: AbortSignal.timeout(timeoutMs) });
    return res.status === 200;
  } catch {
    return false;
  }
}

export async function waitForHealthz(baseUrl, { timeoutMs = 15_000, intervalMs = 200 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isHealthzOk(baseUrl)) return true;
    await sleep(intervalMs);
  }
  return false;
}

export async function waitHttpOk(url, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (res.status >= 200 && res.status < 500) return true;
    } catch {
      /* retry */
    }
    await sleep(250);
  }
  return false;
}

export async function startInProcessServer({
  repoRoot = REPO_ROOT,
  host = "127.0.0.1",
  port = 0,
  dataDir,
  username = "admin",
  password,
  tokenSecret,
  tokenSecretFile,
  webDistDir = path.join(repoRoot, "apps/web/dist"),
  discoveryEnabled = false,
  requireWebBuildArtifacts = false,
  extraEnv = {},
} = {}) {
  const serverAppJs = path.join(repoRoot, "apps/server/dist/app.js");
  const serverConfigJs = path.join(repoRoot, "apps/server/dist/config.js");
  const required = [serverAppJs, serverConfigJs];
  if (requireWebBuildArtifacts) {
    required.push(path.join(webDistDir, "index.html"), path.join(webDistDir, "build-meta.json"));
  }
  for (const requiredFile of required) {
    if (!fs.existsSync(requiredFile)) {
      throw new Error(`Missing build artifact: ${requiredFile}. Run npm run build first.`);
    }
  }

  fs.mkdirSync(dataDir, { recursive: true });
  let resolvedSecret = tokenSecret;
  if (!resolvedSecret && tokenSecretFile) {
    if (!fs.existsSync(tokenSecretFile)) {
      fs.writeFileSync(tokenSecretFile, crypto.randomBytes(24).toString("hex"));
    }
    resolvedSecret = fs.readFileSync(tokenSecretFile, "utf8").trim();
  }
  if (!resolvedSecret) {
    resolvedSecret = crypto.randomBytes(24).toString("hex");
  }

  registerProtocolDistHook(repoRoot);
  const [{ buildServer }, { loadServerConfig }] = await Promise.all([
    import(pathToFileURL(serverAppJs).href),
    import(pathToFileURL(serverConfigJs).href),
  ]);

  const config = loadServerConfig({
    ...process.env,
    ...extraEnv,
    STUDIO_DATA_DIR: dataDir,
    STUDIO_HOST: host,
    STUDIO_PORT: String(port),
    STUDIO_ADMIN_USERNAME: username,
    STUDIO_ADMIN_PASSWORD: password,
    STUDIO_TOKEN_SECRET: resolvedSecret,
    STUDIO_WEB_DIST_DIR: webDistDir,
    STUDIO_DISCOVERY_ENABLED: discoveryEnabled ? "true" : "false",
  });

  const server = await buildServer(config);
  const baseUrl = await server.app.listen({ port, host });
  return {
    baseUrl: baseUrl.replace("localhost", "127.0.0.1"),
    server,
    close: async () => {
      await server.close().catch(() => undefined);
    },
  };
}

export async function loginStudioSession(baseUrl, username, password) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  if (res.status !== 200) {
    const text = await res.text().catch(() => "");
    throw new Error(`POST /api/auth/login → ${res.status} ${text.slice(0, 200)}`);
  }
  const setCookie = res.headers.get("set-cookie") ?? "";
  const cookiePair = setCookie.split(";")[0]?.trim() ?? "";
  const m = /^studio_session=(.+)$/.exec(cookiePair);
  if (!m?.[1]) throw new Error(`Missing studio_session cookie: ${setCookie}`);
  return { cookiePair, sessionValue: m[1] };
}
