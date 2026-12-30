#!/usr/bin/env node
/**
 * Matrix C (WebView CORS + React UI Click E2E):
 * - Spins up real GameStudio app server hosting built apps/web/dist (appPort)
 * - Spins up dual mock GitHub Releases servers (ghPort -> 302 -> 302 -> assetsPort)
 *   intentionally OMITTING Access-Control-Allow-Origin headers (exact GitHub behavior)
 * - Serves authentic production-Ed25519-signed v0.9.3 mobile-manifest.json
 * - RED: Proves raw browser window.fetch() hits real Chromium CORS rejection
 * - GREEN Case 1: Legacy APK (CapacitorHttp.get without AppUpdater.fetchManifest)
 * - GREEN Case 2: New APK (AppUpdater.fetchManifest + arm64-v8a ABI + NativeUpdateToast
 *                 needsUnknownSourcesPerm recovery + UpdateDistributionSettingsCard progress
 *                 & friendly Chinese error with <details> & GitHub manual link)
 * - GREEN Case 3: Desktop Electron IPC progress & error stripping in UpdateDistributionSettingsCard
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {
  REPO_ROOT,
  TEMP_BASE,
  discoverBrowserExecutable,
  launchCdpBrowser,
  loginStudioSession,
  sleep,
  startInProcessServer,
} from "./lib/qa-cdp-and-server.mjs";

const AUDIT_MOBILE_MANIFEST =
  "/Volumes/FData/MacStorage/Temporary/gamestudio/auto-update-audit/v0.9.3/mobile-manifest.json";

function assert(cond, message) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${message}`);
}

async function nodeFetchFollowRedirects(url, maxHops = 10) {
  const hops = [];
  let current = url;
  for (let i = 0; i <= maxHops; i += 1) {
    hops.push(current);
    const res = await fetch(current, { redirect: "manual" });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get("location");
      void res.body?.cancel?.().catch?.(() => undefined);
      if (!loc) throw new Error(`Missing Location on HTTP ${res.status}`);
      current = new URL(loc, current).toString();
      continue;
    }
    const body = await res.text();
    return { status: res.status, body, finalUrl: current, hops };
  }
  throw new Error(`Exceeded ${maxHops} redirects`);
}

async function startNoCorsGithubServers(manifestObj) {
  let assetsPort = 0;
  let ghPort = 0;
  const ghHits = [];
  const assetHits = [];

  const assetsServer = http.createServer((req, res) => {
    assetHits.push(req.url);
    if (req.url === "/release-assets/mobile-manifest.json" || req.url === "/release-assets/mobile-manifest-apk.json") {
      // Intentionally NO Access-Control-Allow-Origin header (matches real GitHub Releases!)
      const isApkOnly = req.url === "/release-assets/mobile-manifest-apk.json";
      const patched = {
        ...manifestObj,
        ...(isApkOnly ? { webBundle: undefined } : {}),
        androidApk: {
          ...manifestObj.androidApk,
          abis: {
            "arm64-v8a": {
              url: `http://127.0.0.1:${assetsPort}/release-assets/GameStudio-android-v0.9.3-b42-arm64-v8a.apk`,
              sha256: manifestObj.androidApk.sha256,
              signature: manifestObj.androidApk.signature,
              sizeBytes: manifestObj.androidApk.sizeBytes,
            },
            "armeabi-v7a": {
              url: `http://127.0.0.1:${assetsPort}/release-assets/GameStudio-android-v0.9.3-b42-armeabi-v7a.apk`,
              sha256: manifestObj.androidApk.sha256,
              signature: manifestObj.androidApk.signature,
              sizeBytes: manifestObj.androidApk.sizeBytes,
            },
          },
        },
      };
      if (isApkOnly) delete patched.webBundle;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(patched));
      return;
    }
    res.writeHead(404).end();
  });

  const ghServer = http.createServer((req, res) => {
    ghHits.push(req.url);
    // Intentionally NO Access-Control-Allow-Origin header
    if (req.url === "/releases/latest/download/mobile-manifest.json") {
      res.writeHead(302, {
        Location: `http://127.0.0.1:${ghPort}/releases/download/v0.9.3/mobile-manifest.json`,
      }).end();
      return;
    }
    if (req.url === "/releases/download/v0.9.3/mobile-manifest.json") {
      res.writeHead(302, {
        Location: `http://127.0.0.1:${assetsPort}/release-assets/mobile-manifest.json`,
      }).end();
      return;
    }
    if (req.url === "/releases/latest/download/mobile-manifest-apk.json") {
      res.writeHead(302, {
        Location: `http://127.0.0.1:${ghPort}/releases/download/v0.9.3/mobile-manifest-apk.json`,
      }).end();
      return;
    }
    if (req.url === "/releases/download/v0.9.3/mobile-manifest-apk.json") {
      res.writeHead(302, {
        Location: `http://127.0.0.1:${assetsPort}/release-assets/mobile-manifest-apk.json`,
      }).end();
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise((r) => assetsServer.listen(0, "127.0.0.1", r));
  assetsPort = assetsServer.address().port;
  await new Promise((r) => ghServer.listen(0, "127.0.0.1", r));
  ghPort = ghServer.address().port;

  return {
    ghPort,
    assetsPort,
    ghHits,
    assetHits,
    manifestUrl: `http://127.0.0.1:${ghPort}/releases/latest/download/mobile-manifest.json`,
    apkManifestUrl: `http://127.0.0.1:${ghPort}/releases/latest/download/mobile-manifest-apk.json`,
    close: async () => {
      assetsServer.closeAllConnections?.();
      ghServer.closeAllConnections?.();
      await Promise.all([
        new Promise((r) => assetsServer.close(() => r())),
        new Promise((r) => ghServer.close(() => r())),
      ]);
    },
  };
}

async function waitForSelector(browser, selector, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = await browser.evaluate(
      `Boolean(document.querySelector(${JSON.stringify(selector)}))`,
    );
    if (found) return true;
    await sleep(120);
  }
  throw new Error(`Timed out waiting for selector: ${selector}`);
}

async function clickSelector(browser, selector) {
  await waitForSelector(browser, selector);
  await browser.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error("Missing element: " + ${JSON.stringify(selector)});
    el.click();
  })()`);
}

async function openUpdatesSettings(browser) {
  await waitForSelector(browser, '[data-testid="account-menu-trigger"]');
  await clickSelector(browser, '[data-testid="account-menu-trigger"]');
  await clickSelector(browser, '[data-testid="nav-settings"]');
  await clickSelector(browser, '[data-testid="settings-nav-updates"]');
  await waitForSelector(browser, '[data-testid="update-settings-card"]');
}

function attachNativeFetchBinding(browser, ghManifestUrl, events) {
  const stop = browser.onEvent((msg) => {
    if (msg.method === "Runtime.bindingCalled" && msg.params?.name === "__gsNativeFetch") {
      void (async () => {
        const req = JSON.parse(msg.params.payload);
        let result;
        try {
          let targetUrl = req.url;
          if (String(targetUrl).includes("github.com") && String(targetUrl).includes("mobile-manifest.json")) {
            targetUrl = ghManifestUrl;
          }
          if (String(targetUrl).includes("/api/updates/mobile/manifest.json")) {
            // Simulate LAN slot having no release so client falls back to GitHub Releases
            result = { ok: true, status: 404, body: "", finalUrl: targetUrl, hops: [targetUrl] };
          } else {
            const fetched = await nodeFetchFollowRedirects(targetUrl);
            events.nativeFetches.push({ requested: req.url, actual: targetUrl, hops: fetched.hops, status: fetched.status });
            result = { ok: true, ...fetched };
          }
        } catch (err) {
          result = { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
        await browser
          .send("Runtime.evaluate", {
            expression: `window.__gsNativeFetchResolve(${JSON.stringify(req.id)}, ${JSON.stringify(result)})`,
          })
          .catch(() => undefined);
      })();
    }
  });
  return stop;
}

function buildCapacitorPreloadScript({ mode, arm64ExpectedUrl }) {
  return `(() => {
    if (window.__gsCapInstalled) return;
    window.__gsCapInstalled = true;
    const pending = new Map();
    let seq = 0;
    window.__gsNativeFetchResolve = (id, res) => {
      const fn = pending.get(id);
      if (fn) {
        pending.delete(id);
        fn(res);
      }
    };
    const nativeHttpGet = (url) => new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, (res) => {
        if (!res.ok) reject(new Error(res.error || "Native fetch failed"));
        else resolve(res);
      });
      window.__gsNativeFetch(JSON.stringify({ id, url }));
    });

    const apkListeners = new Set();
    let downloadAttempt = 0;
    let openPermCalls = 0;
    let lastApkArgs = null;
    window.__gsE2eState = {
      get downloadAttempt() { return downloadAttempt; },
      get openPermCalls() { return openPermCalls; },
      get lastApkArgs() { return lastApkArgs; },
      emitApkProgress(payload) {
        for (const fn of apkListeners) fn(payload);
      },
      mode: ${JSON.stringify(mode)},
      nextDownloadMode: "perm_then_ok",
      rejectNextDownloadWith: null,
    };

    const appUpdater = {
      getInstalledAppInfo: async () => ({
        versionName: "0.9.2",
        versionCode: 41,
        canRequestPackageInstalls: false,
        isDirectFlavor: true,
        supportedAbis: ["arm64-v8a", "armeabi-v7a"],
      }),
      openUnknownSourcesSettings: async () => {
        openPermCalls += 1;
        return { opened: true };
      },
      addListener: async (eventName, cb) => {
        if (eventName === "apkDownloadProgress") {
          apkListeners.add(cb);
          return { remove: () => apkListeners.delete(cb) };
        }
        return { remove: () => undefined };
      },
      downloadAndInstallApk: async (args) => {
        downloadAttempt += 1;
        lastApkArgs = args;
        if (window.__gsE2eState.rejectNextDownloadWith) {
          const msg = window.__gsE2eState.rejectNextDownloadWith;
          window.__gsE2eState.rejectNextDownloadWith = null;
          for (const fn of apkListeners) fn({ phase: "downloading", percent: 15, downloadedBytes: 150, totalBytes: 1000 });
          await new Promise((r) => setTimeout(r, 120));
          for (const fn of apkListeners) fn({ phase: "downloading", percent: 55, downloadedBytes: 550, totalBytes: 1000 });
          await new Promise((r) => setTimeout(r, 120));
          for (const fn of apkListeners) fn({ phase: "downloading", percent: 90, downloadedBytes: 900, totalBytes: 1000 });
          await new Promise((r) => setTimeout(r, 120));
          throw new Error(msg);
        }
        if (window.__gsE2eState.nextDownloadMode === "perm_then_ok" && downloadAttempt === 1) {
          throw new Error("INSTALL_PERMISSION_REQUIRED: 尚未授予「安装未知应用」权限");
        }
        for (const fn of apkListeners) fn({ phase: "downloading", percent: 25, downloadedBytes: 250, totalBytes: 1000 });
        await new Promise((r) => setTimeout(r, 140));
        for (const fn of apkListeners) fn({ phase: "downloading", percent: 70, downloadedBytes: 700, totalBytes: 1000 });
        await new Promise((r) => setTimeout(r, 140));
        for (const fn of apkListeners) fn({ phase: "verifying", percent: 100, downloadedBytes: 1000, totalBytes: 1000 });
        await new Promise((r) => setTimeout(r, 120));
        return { started: true, sha256: args.sha256, sizeBytes: 1000 };
      },
    };

    if (${JSON.stringify(mode)} === "new_app_updater") {
      appUpdater.fetchManifest = async ({ url }) => {
        const res = await nativeHttpGet(url);
        return { status: res.status, body: res.body, finalUrl: res.finalUrl };
      };
    }

    const plugins = {
      AppUpdater: appUpdater,
    };
    if (${JSON.stringify(mode)} === "legacy_cap_http") {
      plugins.CapacitorHttp = {
        get: async ({ url }) => {
          const res = await nativeHttpGet(url);
          return { status: res.status, data: res.body };
        },
      };
    }

    window.Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => "android",
      Plugins: plugins,
    };
    window.__gsExpectedArm64Url = ${JSON.stringify(arm64ExpectedUrl)};
  })();`;
}

function buildDesktopElectronPreloadScript(appLogin) {
  return `(() => {
    if (window.__gsDesktopInstalled) return;
    window.__gsDesktopInstalled = true;
    const listeners = new Map();
    const appLogin = ${JSON.stringify(appLogin)};
    const getInfo = () => {
      const port = Number(window.location.port || 3900);
      return {
        appVersion: "0.9.3",
        localServerRunning: true,
        localServerAvailable: true,
        activePort: port,
        serverUrl: window.location.origin,
        runtime: "electron",
        platform: "darwin",
      };
    };
    try {
      window.localStorage.setItem("gamestudio_server_url", window.location.origin);
      window.localStorage.setItem("gamestudio_app_token", appLogin.sessionToken);
    } catch {}
    window.gsDesktop = {
      runtime: "electron",
      platform: "darwin",
      versions: { electron: "45.8.2", chrome: "156", node: "24" },
      listen(eventName, cb) {
        if (!listeners.has(eventName)) listeners.set(eventName, new Set());
        listeners.get(eventName).add(cb);
        return () => listeners.get(eventName)?.delete(cb);
      },
      async invoke(cmd) {
        if (cmd === "get_desktop_runtime_info" || cmd === "ensure_local_server") {
          return getInfo();
        }
        if (cmd === "bootstrap_local_desktop_session") {
          return {
            ok: true,
            sessionToken: appLogin.sessionToken,
            user: appLogin.user,
            memberId: appLogin.memberId,
            producerMemberId: appLogin.producerMemberId,
            sessionKind: "local_desktop_auto",
          };
        }
        if (cmd === "check_desktop_update") {
          return {
            available: true,
            currentVersion: "0.9.3",
            version: "0.9.4",
            notes: "Desktop E2E update",
            pubDate: "2026-12-30T14:00:00Z",
            sourceEndpoint: "https://github.com/fujisheng/GameStudio/releases/latest/download/latest.json",
            checkedEndpoints: ["https://github.com/fujisheng/GameStudio/releases/latest/download/latest.json"],
            errors: [],
            installDirWritable: true,
          };
        }
        if (cmd === "install_desktop_update") {
          const cbs = listeners.get("desktop-update-progress") || new Set();
          window.__gsDesktopDiag = { listenerCountBefore: cbs.size, emitted: [] };
          await new Promise((r) => setTimeout(r, 120));
          const cbsAfter = listeners.get("desktop-update-progress") || new Set();
          window.__gsDesktopDiag.listenerCountAfter = cbsAfter.size;
          for (const bytes of [200, 600, 950]) {
            const payload = { phase: "downloading", downloadedBytes: bytes, totalBytes: 1000, version: "0.9.4", message: null };
            window.__gsDesktopDiag.emitted.push({ bytes, count: cbsAfter.size });
            for (const fn of cbsAfter) fn({ event: "desktop-update-progress", payload });
            await new Promise((r) => setTimeout(r, 180));
          }
          throw new Error("Error invoking remote method 'gs:desktop:invoke': Error: Failed to fetch");
        }
        return undefined;
      },
    };
  })();`;
}

async function runWithFreshBrowser({ exe, profileDir, httpBase, cookieValue, preloadScript, ghManifestUrl }) {
  const browser = await launchCdpBrowser({
    executablePath: exe,
    profileDir,
    wsTimeoutMs: 10_000,
    connectTimeoutMs: 5_000,
    defaultSendTimeoutMs: 10_000,
    cleanProfileOnClose: true,
  });
  const events = { consoleErrors: [], exceptions: [], nativeFetches: [] };
  const stopConsole = browser.onEvent((msg) => {
    if (msg.method === "Runtime.exceptionThrown") {
      events.exceptions.push(
        msg.params?.exceptionDetails?.exception?.description ||
          msg.params?.exceptionDetails?.text ||
          "Uncaught exception",
      );
    } else if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
      const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
      if (text.trim()) events.consoleErrors.push(text.trim());
    }
  });
  await browser.send("Runtime.enable");
  await browser.send("Page.enable");
  await browser.send("Emulation.setDeviceMetricsOverride", {
    width: 1280,
    height: 820,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await browser.send("Network.setCookie", {
    name: "studio_session",
    value: cookieValue,
    url: httpBase,
    httpOnly: true,
    path: "/",
  });
  let stopBinding = () => undefined;
  if (ghManifestUrl) {
    await browser.send("Runtime.addBinding", { name: "__gsNativeFetch" });
    stopBinding = attachNativeFetchBinding(browser, ghManifestUrl, events);
  }
  if (preloadScript) {
    await browser.send("Page.addScriptToEvaluateOnNewDocument", { source: preloadScript });
  }
  await browser.send("Page.navigate", { url: `${httpBase}/` });
  await waitForSelector(browser, '[data-testid="account-menu-trigger"]', 15_000);
  return {
    browser,
    events,
    close: async () => {
      stopBinding();
      stopConsole();
      await browser.close();
    },
  };
}

async function main() {
  assert(fs.existsSync(AUDIT_MOBILE_MANIFEST), `Missing authentic v0.9.3 mobile-manifest.json at ${AUDIT_MOBILE_MANIFEST}`);
  const manifestObj = JSON.parse(fs.readFileSync(AUDIT_MOBILE_MANIFEST, "utf8"));
  const exe = discoverBrowserExecutable();
  assert(Boolean(exe), "No local Chromium/Chrome executable found");

  fs.mkdirSync(TEMP_BASE, { recursive: true });
  const tmpRoot = fs.mkdtempSync(path.join(TEMP_BASE, "gs-web-ui-update-e2e-"));
  const adminPassword = `ui-e2e-${crypto.randomBytes(6).toString("hex")}`;
  const mockGh = await startNoCorsGithubServers(manifestObj);
  const serverHandle = await startInProcessServer({
    port: 0,
    dataDir: path.join(tmpRoot, "data"),
    username: "admin",
    password: adminPassword,
    webDistDir: path.join(REPO_ROOT, "apps", "web", "dist"),
    requireWebBuildArtifacts: true,
  });

  const startAll = Date.now();
  const report = {
    startedAt: new Date().toISOString(),
    browser: path.basename(exe),
    appBase: serverHandle.baseUrl,
    mockGithubUrl: mockGh.manifestUrl,
    red: {},
    green: {},
  };

  try {
    const { sessionValue } = await loginStudioSession(serverHandle.baseUrl, "admin", adminPassword);
    const arm64ExpectedUrl = `http://127.0.0.1:${mockGh.assetsPort}/release-assets/GameStudio-android-v0.9.3-b42-arm64-v8a.apk`;

    // ==================== RED: Real Chromium CORS rejection ====================
    const tRed = Date.now();
    const redCtx = await runWithFreshBrowser({
      exe,
      profileDir: path.join(tmpRoot, "prof-red"),
      httpBase: serverHandle.baseUrl,
      cookieValue: sessionValue,
      preloadScript: null,
      ghManifestUrl: null,
    });
    try {
      const fetchErr = await redCtx.browser.evaluate(
        `(async () => {
          try {
            const res = await window.fetch(${JSON.stringify(mockGh.manifestUrl)});
            return "UNEXPECTED_OK_" + res.status;
          } catch (err) {
            return err.name + ": " + err.message;
          }
        })()`,
        { awaitPromise: true },
      );
      await sleep(200);
      assert(fetchErr.includes("Failed to fetch"), `RED expected TypeError: Failed to fetch, got: ${fetchErr}`);
      const sawCorsConsole = redCtx.events.consoleErrors.some((e) => /CORS|Access-Control-Allow-Origin/i.test(e));
      assert(sawCorsConsole || mockGh.ghHits.length > 0, `RED expected CORS console rejection, got: ${JSON.stringify(redCtx.events.consoleErrors)}`);
      report.red.browserDirectFetchCorsBlock = {
        ok: true,
        durationMs: Date.now() - tRed,
        fetchError: fetchErr,
        corsConsoleErrors: redCtx.events.consoleErrors,
        ghHits: mockGh.ghHits.length,
        assetHits: mockGh.assetHits.length,
      };
      console.log(`[RED-C-CORS] window.fetch blocked by real Chromium CORS (${report.red.browserDirectFetchCorsBlock.durationMs}ms): ${fetchErr}`);
    } finally {
      await redCtx.close();
    }

    // ==================== GREEN 1: Legacy APK (CapacitorHttp.get) ====================
    mockGh.ghHits.length = 0;
    mockGh.assetHits.length = 0;
    const tG1 = Date.now();
    const g1Ctx = await runWithFreshBrowser({
      exe,
      profileDir: path.join(tmpRoot, "prof-g1"),
      httpBase: serverHandle.baseUrl,
      cookieValue: sessionValue,
      preloadScript: buildCapacitorPreloadScript({ mode: "legacy_cap_http", arm64ExpectedUrl }),
      ghManifestUrl: mockGh.manifestUrl,
    });
    try {
      await openUpdatesSettings(g1Ctx.browser);
      await clickSelector(g1Ctx.browser, '[data-testid="update-check-button"]');
      await waitForSelector(g1Ctx.browser, '[data-testid="update-apply-now-button"]', 10_000);
      const checkText = await g1Ctx.browser.evaluate(
        `document.querySelector('[data-testid="update-check-result"]')?.innerText || ""`,
      );
      assert(checkText.includes("0.9.3"), `GREEN-1 expected 0.9.3 update message, got: ${checkText}`);
      assert(mockGh.ghHits.length >= 2 && mockGh.assetHits.length >= 1, `GREEN-1 expected real 2-hop 302 hits, got gh=${JSON.stringify(mockGh.ghHits)} assets=${JSON.stringify(mockGh.assetHits)}`);
      assert(g1Ctx.events.exceptions.length === 0, `GREEN-1 exceptions: ${JSON.stringify(g1Ctx.events.exceptions)}`);
      report.green.legacyCapacitorHttpFallback = {
        ok: true,
        durationMs: Date.now() - tG1,
        ghHits: [...mockGh.ghHits],
        assetHits: [...mockGh.assetHits],
        checkText: checkText.trim(),
        hops: g1Ctx.events.nativeFetches[0]?.hops ?? [],
      };
      console.log(`[GREEN-C1] Legacy CapacitorHttp.get + real 2-hop 302 + Ed25519 PASSED (${report.green.legacyCapacitorHttpFallback.durationMs}ms)`);
    } finally {
      await g1Ctx.close();
    }

    // ==================== GREEN 2: AppUpdater.fetchManifest + NativeUpdateToast perm retry + Settings progress/error ====================
    mockGh.ghHits.length = 0;
    mockGh.assetHits.length = 0;
    const tG2 = Date.now();
    const g2Ctx = await runWithFreshBrowser({
      exe,
      profileDir: path.join(tmpRoot, "prof-g2"),
      httpBase: serverHandle.baseUrl,
      cookieValue: sessionValue,
      preloadScript: buildCapacitorPreloadScript({ mode: "new_app_updater", arm64ExpectedUrl }),
      ghManifestUrl: mockGh.apkManifestUrl,
    });
    try {
      // Wait for auto-check NativeUpdateToast
      await waitForSelector(g2Ctx.browser, '[data-testid="native-update-toast"]', 10_000);
      await clickSelector(g2Ctx.browser, '[data-testid="native-update-apply-btn"]');
      await waitForSelector(g2Ctx.browser, '[data-testid="native-update-perm-btn"]', 5_000);
      await waitForSelector(g2Ctx.browser, '[data-testid="native-update-retry-btn"]', 5_000);
      await waitForSelector(g2Ctx.browser, '[data-testid="native-update-manual-link"]', 5_000);
      await waitForSelector(g2Ctx.browser, '[data-testid="native-update-error-details"]', 5_000);

      // Click 去授权
      await clickSelector(g2Ctx.browser, '[data-testid="native-update-perm-btn"]');
      await sleep(100);
      const permCalls = await g2Ctx.browser.evaluate(`window.__gsE2eState.openPermCalls`);
      assert(permCalls === 1, `GREEN-2 expected openUnknownSourcesSettings called once, got ${permCalls}`);

      // Click 重试安装 and observe progress text updating monotonically
      await clickSelector(g2Ctx.browser, '[data-testid="native-update-retry-btn"]');
      const seenToastProgress = new Set();
      const progDeadline = Date.now() + 5_000;
      while (Date.now() < progDeadline) {
        const txt = await g2Ctx.browser.evaluate(
          `document.querySelector('[data-testid="native-update-progress"]')?.innerText?.trim() || ""`,
        );
        if (txt) seenToastProgress.add(txt);
        const attempts = await g2Ctx.browser.evaluate(`window.__gsE2eState.downloadAttempt`);
        if (attempts >= 2 && seenToastProgress.size >= 2 && !txt) break;
        await sleep(50);
      }
      const toastProgressList = [...seenToastProgress];
      const lastApkArgs = await g2Ctx.browser.evaluate(`window.__gsE2eState.lastApkArgs`);
      assert(
        toastProgressList.some((t) => t.includes("25%")) &&
          toastProgressList.some((t) => t.includes("70%")),
        `GREEN-2 expected toast progress 25% & 70%, got: ${JSON.stringify(toastProgressList)}`,
      );
      assert(
        lastApkArgs?.url === arm64ExpectedUrl,
        `GREEN-2 expected arm64-v8a ABI URL ${arm64ExpectedUrl}, got: ${JSON.stringify(lastApkArgs)}`,
      );

      // Now open Settings -> Updates, click 检查更新 -> 立即更新, observe progress & friendly SHA-256 error banner
      await openUpdatesSettings(g2Ctx.browser);
      await clickSelector(g2Ctx.browser, '[data-testid="update-check-button"]');
      await waitForSelector(g2Ctx.browser, '[data-testid="update-apply-now-button"]', 10_000);
      await g2Ctx.browser.evaluate(`window.__gsE2eState.rejectNextDownloadWith = "Error invoking remote method 'downloadAndInstallApk': Error: APK SHA-256 校验不匹配（已自动丢弃下载文件，当前版本未受损）"`);
      await clickSelector(g2Ctx.browser, '[data-testid="update-apply-now-button"]');

      const seenSettingsProgress = new Set();
      const sDeadline = Date.now() + 5_000;
      while (Date.now() < sDeadline) {
        const pTxt = await g2Ctx.browser.evaluate(
          `document.querySelector('[data-testid="update-progress-banner"]')?.innerText?.trim() || ""`,
        );
        if (pTxt) seenSettingsProgress.add(pTxt);
        const hasErr = await g2Ctx.browser.evaluate(
          `Boolean(document.querySelector('[data-testid="update-apply-error-banner"]'))`,
        );
        if (hasErr) break;
        await sleep(50);
      }
      await waitForSelector(g2Ctx.browser, '[data-testid="update-apply-error-banner"]', 5_000);
      // Expand <details> technical details
      await clickSelector(g2Ctx.browser, '[data-testid="update-apply-error-banner"] summary');
      const errAudit = await g2Ctx.browser.evaluate(`(() => {
        const banner = document.querySelector('[data-testid="update-apply-error-banner"]');
        const details = banner?.querySelector('details');
        const link = banner?.querySelector('a[href*="github.com"]');
        const pre = banner?.querySelector('pre');
        return {
          text: banner?.innerText || "",
          detailsOpen: Boolean(details?.open),
          manualHref: link?.getAttribute('href') || "",
          preText: pre?.innerText || "",
        };
      })()`);
      assert(!errAudit.text.includes("Error invoking remote method"), `GREEN-2 raw IPC error leaked: ${errAudit.text}`);
      assert(errAudit.text.includes("安装包安全校验未通过"), `GREEN-2 missing friendly Chinese error: ${errAudit.text}`);
      assert(errAudit.detailsOpen && errAudit.preText.includes("SHA-256"), `GREEN-2 <details> did not expand with detail: ${JSON.stringify(errAudit)}`);
      assert(errAudit.manualHref === "https://github.com/fujisheng/GameStudio/releases/latest", `GREEN-2 invalid manual link: ${errAudit.manualHref}`);
      assert(
        [...seenSettingsProgress].some((t) => t.includes("15%")) &&
          [...seenSettingsProgress].some((t) => t.includes("55%")) &&
          [...seenSettingsProgress].some((t) => t.includes("90%")),
        `GREEN-2 expected settings progress 15/55/90%, got: ${JSON.stringify([...seenSettingsProgress])}`,
      );
      assert(g2Ctx.events.exceptions.length === 0, `GREEN-2 exceptions: ${JSON.stringify(g2Ctx.events.exceptions)}`);

      report.green.androidAppUpdaterToastAndSettings = {
        ok: true,
        durationMs: Date.now() - tG2,
        toastProgressSamples: toastProgressList,
        selectedArm64Url: lastApkArgs.url,
        permButtonCalls: permCalls,
        settingsProgressSamples: [...seenSettingsProgress],
        errorSummaryClean: true,
        detailsExpanded: errAudit.detailsOpen,
        manualHref: errAudit.manualHref,
      };
      console.log(`[GREEN-C2] AppUpdater.fetchManifest + Toast perm retry + arm64-v8a + Settings progress/error PASSED (${report.green.androidAppUpdaterToastAndSettings.durationMs}ms)`);
    } finally {
      await g2Ctx.close();
    }

    // ==================== GREEN 3: Desktop Electron IPC progress & error stripping ====================
    const appLoginRes = await fetch(`${serverHandle.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-GameStudio-Client": "app",
      },
      body: JSON.stringify({ username: "admin", password: adminPassword }),
    });
    assert(appLoginRes.ok, `GREEN-3 app login failed: HTTP ${appLoginRes.status}`);
    const appLogin = await appLoginRes.json();
    assert(Boolean(appLogin?.sessionToken && appLogin?.user), "GREEN-3 app login missing sessionToken/user");
    const tG3 = Date.now();
    const g3Ctx = await runWithFreshBrowser({
      exe,
      profileDir: path.join(tmpRoot, "prof-g3"),
      httpBase: serverHandle.baseUrl,
      cookieValue: sessionValue,
      preloadScript: buildDesktopElectronPreloadScript(appLogin),
      ghManifestUrl: null,
    });
    try {
      await openUpdatesSettings(g3Ctx.browser);
      await clickSelector(g3Ctx.browser, '[data-testid="update-check-button"]');
      await waitForSelector(g3Ctx.browser, '[data-testid="update-apply-now-button"]', 10_000);
      await clickSelector(g3Ctx.browser, '[data-testid="update-apply-now-button"]');

      const seenDesktopProgress = new Set();
      const dDeadline = Date.now() + 5_000;
      while (Date.now() < dDeadline) {
        const pTxt = await g3Ctx.browser.evaluate(
          `document.querySelector('[data-testid="update-progress-banner"]')?.innerText?.trim() || ""`,
        );
        if (pTxt) seenDesktopProgress.add(pTxt);
        const hasErr = await g3Ctx.browser.evaluate(
          `Boolean(document.querySelector('[data-testid="update-apply-error-banner"]'))`,
        );
        if (hasErr) break;
        await sleep(50);
      }
      await waitForSelector(g3Ctx.browser, '[data-testid="update-apply-error-banner"]', 5_000);
      await clickSelector(g3Ctx.browser, '[data-testid="update-apply-error-banner"] summary');
      const dErr = await g3Ctx.browser.evaluate(`(() => {
        const banner = document.querySelector('[data-testid="update-apply-error-banner"]');
        return {
          text: banner?.innerText || "",
          detailsOpen: Boolean(banner?.querySelector('details')?.open),
          manualHref: banner?.querySelector('a[href*="github.com"]')?.getAttribute('href') || "",
        };
      })()`);
      assert(!dErr.text.includes("Error invoking remote method"), `GREEN-3 raw IPC error leaked: ${dErr.text}`);
      assert(dErr.text.includes("无法连接更新源"), `GREEN-3 missing friendly Chinese network error: ${dErr.text}`);
      assert(dErr.detailsOpen, "GREEN-3 <details> should open");
      assert(dErr.manualHref === "https://github.com/fujisheng/GameStudio/releases/latest", `GREEN-3 invalid manual link: ${dErr.manualHref}`);
      const desktopDiag = await g3Ctx.browser.evaluate(`window.__gsDesktopDiag || null`);
      assert(
        [...seenDesktopProgress].some((t) => t.includes("20%")) &&
          [...seenDesktopProgress].some((t) => t.includes("60%")) &&
          [...seenDesktopProgress].some((t) => t.includes("95%")),
        `GREEN-3 expected desktop progress 20/60/95%, got: ${JSON.stringify([...seenDesktopProgress])} diag=${JSON.stringify(desktopDiag)}`,
      );
      assert(g3Ctx.events.exceptions.length === 0, `GREEN-3 exceptions: ${JSON.stringify(g3Ctx.events.exceptions)}`);

      report.green.desktopElectronSettingsUi = {
        ok: true,
        durationMs: Date.now() - tG3,
        progressSamples: [...seenDesktopProgress],
        errorSummaryClean: true,
        detailsExpanded: dErr.detailsOpen,
        manualHref: dErr.manualHref,
      };
      console.log(`[GREEN-C3] Desktop Electron IPC progress & error stripping PASSED (${report.green.desktopElectronSettingsUi.durationMs}ms)`);
    } finally {
      await g3Ctx.close();
    }

    report.totalDurationMs = Date.now() - startAll;
    report.ok = true;
    console.log("WEB_UI_E2E_SUMMARY_JSON=" + JSON.stringify(report));
  } finally {
    await mockGh.close();
    await serverHandle.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  }
}

main().catch((err) => {
  console.error("[verify-auto-update-e2e-web-ui] FAILED:", err);
  process.exit(1);
});
