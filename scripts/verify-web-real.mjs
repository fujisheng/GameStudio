#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  REPO_ROOT,
  TEMP_BASE,
  createCdpEventCollector,
  discoverBrowserExecutable,
  launchCdpBrowser,
  loginStudioSession,
  sleep,
  startInProcessServer,
} from "./lib/qa-cdp-and-server.mjs";

const HTTP_ONLY = process.argv.includes("--http-only");

async function runCdpCheck({ executablePath, httpBase, cookieValue, profileDir, expectedBuildId }) {
  const browser = await launchCdpBrowser({
    executablePath,
    profileDir,
    wsTimeoutMs: 10_000,
    connectTimeoutMs: 5_000,
    defaultSendTimeoutMs: 8_000,
    cleanProfileOnClose: false,
  });
  const events = createCdpEventCollector(browser, { trackHttpErrors: true });

  try {
    await browser.send("Emulation.setDeviceMetricsOverride", {
      width: 1360,
      height: 860,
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

    await browser.send("Page.navigate", { url: `${httpBase}/` });

    const deadline = Date.now() + 12_000;
    let domCheck = null;
    while (Date.now() < deadline) {
      const val = await browser.evaluate(`(() => {
        const trigger = document.querySelector('[data-testid="account-menu-trigger"]');
        const root = document.getElementById("root");
        return {
          ready: Boolean(trigger && root && root.innerText.trim().length > 10),
          nodeCount: document.querySelectorAll("*").length,
          hasTopDriftBanner: Boolean(document.querySelector('[data-testid="server-stale-warning"]'))
        };
      })()`);
      if (val?.ready) {
        domCheck = val;
        break;
      }
      await sleep(150);
    }

    if (!domCheck?.ready) {
      throw new Error(
        "Real Chromium page failed to mount AppShell ([data-testid='account-menu-trigger']) within 12s",
      );
    }

    const audit = await browser.evaluate(`(() => {
      const studioIcons = Array.from(document.querySelectorAll('svg[data-studio-icon]'));
      const invalidStudioViewBox = studioIcons.filter((svg) => svg.getAttribute('viewBox') !== '0 0 24 24').length;
      const legacy256Icons = document.querySelectorAll('svg[viewBox="0 0 256 256"]').length;
      const aside = document.querySelector('aside');
      const main = document.querySelector('main');
      const asideRect = aside ? aside.getBoundingClientRect() : null;
      const mainRect = main ? main.getBoundingClientRect() : null;
      const horizontalOverflow = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
      return {
        clientBuildId: document.documentElement.dataset.webBuildId ?? null,
        studioIconCount: studioIcons.length,
        invalidStudioViewBox,
        legacy256Icons,
        horizontalOverflow,
        hasUpdateToast: Boolean(document.querySelector('[data-testid="frontend-update-toast"]')),
        asideWidth: asideRect ? Math.round(asideRect.width) : null,
        asideRight: asideRect ? Math.round(asideRect.right) : null,
        mainLeft: mainRect ? Math.round(mainRect.left) : null,
      };
    })()`);
    if (expectedBuildId && audit?.clientBuildId !== expectedBuildId) {
      throw new Error(
        `Client DOM webBuildId mismatch: expected=${expectedBuildId}, actual=${audit?.clientBuildId}`,
      );
    }
    if (
      !audit ||
      audit.studioIconCount < 5 ||
      audit.invalidStudioViewBox > 0 ||
      audit.legacy256Icons > 0
    ) {
      throw new Error(`Upgraded StudioIcon DOM audit failed: ${JSON.stringify(audit)}`);
    }
    if (audit.horizontalOverflow > 0) {
      throw new Error(`Desktop 1360x860 horizontal overflow detected: ${audit.horizontalOverflow}px`);
    }
    if (audit.hasUpdateToast) {
      throw new Error("Unexpected frontend-update-toast appeared on fresh build");
    }
    if (audit.asideRight !== null && audit.mainLeft !== null && audit.asideRight > audit.mainLeft + 1) {
      throw new Error(
        `Sidebar overlaps main canvas: asideRight=${audit.asideRight}, mainLeft=${audit.mainLeft}`,
      );
    }

    const popVal = await browser.evaluate(
      `(() => {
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
      { awaitPromise: true },
    );

    if (!popVal?.popoverOpen) {
      throw new Error("Clicking account-menu-trigger did not open account-menu-popover");
    }
    if (popVal?.hasStaleWarning) {
      throw new Error("Unexpected server-stale-warning appeared against fresh server build");
    }
    if (events.exceptions.length > 0) {
      throw new Error(`Uncaught browser exceptions:\n${events.exceptions.join("\n")}`);
    }
    if (events.consoleErrors.length > 0) {
      throw new Error(`Browser console errors:\n${events.consoleErrors.join("\n")}`);
    }
    if (events.httpErrors.length > 0) {
      throw new Error(`Unexpected browser HTTP >= 400 responses:\n${events.httpErrors.join("\n")}`);
    }

    return {
      nodeCount: domCheck.nodeCount,
      studioIconCount: audit.studioIconCount,
      exceptions: 0,
      consoleErrors: 0,
      httpErrors: 0,
    };
  } finally {
    events.stop();
    await browser.close();
  }
}

async function main() {
  const webDistDir = path.join(REPO_ROOT, "apps/web/dist");

  fs.mkdirSync(TEMP_BASE, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(TEMP_BASE, "gs-verify-ui-real-"));
  const dataDir = path.join(tmpDir, "data");
  const profileDir = path.join(tmpDir, "chrome-profile");
  const adminPassword = `verify-ui-${crypto.randomBytes(6).toString("hex")}`;

  const serverHandle = await startInProcessServer({
    port: 0,
    dataDir,
    username: "admin",
    password: adminPassword,
    webDistDir,
    requireWebBuildArtifacts: true,
  });
  try {
    const httpBase = serverHandle.baseUrl;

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
      throw new Error(
        `GET /icon.svg expected Cache-Control: no-cache, got ${iconRes.headers.get("cache-control")}`,
      );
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
    const { cookiePair, sessionValue } = await loginStudioSession(httpBase, "admin", adminPassword);

    for (const apiPath of ["/api/projects", "/api/runtime/status", "/api/dispatch/overview"]) {
      const apiRes = await fetch(`${httpBase}${apiPath}`, {
        headers: { Cookie: cookiePair },
      });
      if (apiRes.status !== 200) {
        throw new Error(`GET ${apiPath} returned ${apiRes.status}`);
      }
    }

    if (HTTP_ONLY) {
      console.log(
        `verify:ui-real HTTP-only checks PASSED (${httpBase}, webBuildId=${metaJson.buildId})`,
      );
      return;
    }

    // 3. Real headless Chromium CDP smoke check
    const exe = discoverBrowserExecutable();
    if (!exe) {
      throw new Error("No local Chromium/Edge binary found for real CDP verification");
    }
    const cdpSummary = await runCdpCheck({
      executablePath: exe,
      httpBase,
      cookieValue: sessionValue,
      profileDir,
      expectedBuildId: metaJson.buildId,
    });

    console.log(
      `verify:ui-real PASSED (http=${httpBase}, webBuildId=${metaJson.buildId}, browser=${path.basename(exe)}, domNodes=${cdpSummary.nodeCount}, studioIcons=${cdpSummary.studioIconCount}, consoleErrors=0, exceptions=0)`,
    );
  } finally {
    await serverHandle.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("verify:ui-real FAILED:", err);
  process.exit(1);
});
