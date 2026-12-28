/**
 * Visual QA browser layer built on top of shared raw CDP scaffold.
 */
import {
  cdpEvaluate,
  cdpWaitFor,
  createCdpEventCollector,
  discoverBrowserExecutable,
  launchCdpBrowser,
  sleep,
} from "../lib/qa-cdp-and-server.mjs";
import { VIEWPORTS } from "./constants.mjs";
import { buildAuditConfig, buildPageAuditExpression } from "./dom-collectors/index.mjs";
import { evaluateChatComposerParity } from "./evaluators/index.mjs";
import { themeStorage } from "./recipes/index.mjs";

export { discoverBrowserExecutable };

export async function launchBrowser() {
  return launchCdpBrowser({
    profilePrefix: "gs-uiv3-visual-",
    extraArgs: ["--hide-scrollbars", "--font-render-hinting=none"],
  });
}

export async function runStep(browser, step) {
  if (step.sleep) return sleep(step.sleep);
  if (step.waitFor) {
    return cdpWaitFor(
      browser,
      `document.querySelector(${JSON.stringify(step.waitFor)})`,
      step.timeoutMs ?? 10_000,
      step.waitFor,
    );
  }
  if (step.click) {
    await cdpWaitFor(
      browser,
      `document.querySelector(${JSON.stringify(step.click)})`,
      step.timeoutMs ?? 10_000,
      step.click,
    );
    return cdpEvaluate(
      browser,
      `document.querySelector(${JSON.stringify(step.click)}).click()`,
    );
  }
  if (step.clickText) {
    const sel = JSON.stringify(step.selector ?? "button, a, [role=tab], [role=menuitem]");
    const txt = JSON.stringify(step.clickText);
    await cdpWaitFor(
      browser,
      `Array.from(document.querySelectorAll(${sel})).some(e => (e.textContent||"").trim().includes(${txt}))`,
      step.timeoutMs ?? 10_000,
      step.clickText,
    );
    return cdpEvaluate(
      browser,
      `Array.from(document.querySelectorAll(${sel})).find(e => (e.textContent||"").trim().includes(${txt})).click()`,
    );
  }
  if (step.key) {
    await browser.send("Input.dispatchKeyEvent", { type: "keyDown", key: step.key });
    return browser.send("Input.dispatchKeyEvent", { type: "keyUp", key: step.key });
  }
  if (step.eval) return cdpEvaluate(browser, step.eval, { awaitPromise: true });
  throw new Error(`Unknown recipe step ${JSON.stringify(step)}`);
}

/**
 * 打开页面 → 执行 steps → 截图 → 审计。返回 { audit, consoleErrors, exceptions, screenshotPath }。
 */
export async function capturePage(browser, {
  url,
  viewport,
  localStorage,
  cookies = [],
  clearCookies = false,
  ignoreExpectedAuth401 = false,
  ready,
  steps = [],
  settleMs = 400,
  screenshotPath,
  platform,
}) {
  const events = createCdpEventCollector(browser, { ignoreExpectedAuth401 });
  let scriptId = null;
  try {
    const vp = VIEWPORTS[viewport] ?? VIEWPORTS.desktop;
    await browser.send("Emulation.setDeviceMetricsOverride", {
      width: vp.width,
      height: vp.height,
      deviceScaleFactor: 1,
      mobile: vp.mobile,
    });
    await browser.send(
      "Emulation.setTouchEmulationEnabled",
      vp.mobile ? { enabled: true, maxTouchPoints: 5 } : { enabled: false },
    );
    if (clearCookies) await browser.send("Network.clearBrowserCookies");
    for (const c of cookies) await browser.send("Network.setCookie", c);
    if (localStorage && Object.keys(localStorage).length > 0) {
      const source = `try{const kv=${JSON.stringify(localStorage)};for(const k of Object.keys(kv)){window.localStorage.setItem(k,kv[k]);}}catch(e){}`;
      scriptId = (await browser.send("Page.addScriptToEvaluateOnNewDocument", { source })).identifier;
    }
    await browser.send("Page.navigate", { url });
    await cdpWaitFor(browser, `document.readyState === "complete"`, 20_000, "document load");
    if (scriptId) {
      await browser.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: scriptId });
      scriptId = null;
    }
    if (ready) {
      await cdpWaitFor(browser, `document.querySelector(${JSON.stringify(ready)})`, 20_000, ready);
    }
    for (const step of steps) await runStep(browser, step);
    await cdpEvaluate(
      browser,
      "document.fonts ? document.fonts.ready.then(() => true) : true",
      { awaitPromise: true },
    ).catch(() => true);
    await sleep(settleMs);
    if (screenshotPath) {
      await browser.captureScreenshot(screenshotPath, { format: "png", captureBeyondViewport: false });
    }
    const cfg = buildAuditConfig(platform);
    const audit = await cdpEvaluate(browser, buildPageAuditExpression(cfg), { awaitPromise: true });
    if (audit.v8?.outline?.present && audit.v8.outline.railCenter) {
      const { x, y } = audit.v8.outline.railCenter;
      const beforeW = audit.v8.outline.containerWidthBefore ?? 0;
      await browser.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }).catch(() => {});
      await sleep(160);
      const hoverProbe = await cdpEvaluate(
        browser,
        `(() => {
          const rail = document.querySelector('.gs-chat-minimap-rail, .gs-task-doc-minimap-rail, [data-testid="chat-minimap-outline"], [data-testid="chat-outline-rail"], [data-testid="task-doc-minimap-outline"], [data-gs-minimap-outline="true"]');
          const afterW = rail && rail.parentElement ? rail.parentElement.getBoundingClientRect().width : ${beforeW};
          const pop = document.querySelector('.gs-chat-minimap-popover, .gs-task-doc-minimap-popover, [data-testid="chat-outline-panel"], [data-testid="task-doc-minimap-panel"], [data-gs-minimap-popover="true"]');
          if (!pop) return { afterW, pop: null };
          const cs = getComputedStyle(pop);
          const visible = cs.display !== "none" && cs.visibility !== "hidden" && pop.getBoundingClientRect().width > 0;
          const bf = (cs.backdropFilter || "none").trim().toLowerCase();
          const wbf = (cs.webkitBackdropFilter || "none").trim().toLowerCase();
          return { afterW, pop: visible ? { visible: true, position: cs.position, backdropFilter: bf !== "none" ? bf : wbf } : null };
        })()`,
      ).catch(() => null);
      if (hoverProbe) {
        audit.v8.outline.layoutShiftPx =
          Math.round(Math.abs((hoverProbe.afterW ?? beforeW) - beforeW) * 10) / 10;
        if (hoverProbe.pop) audit.v8.outline.popover = hoverProbe.pop;
      }
      await browser.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 }).catch(() => {});
    }
    return {
      audit,
      consoleErrors: [...events.consoleErrors],
      exceptions: [...events.exceptions],
      screenshotPath,
    };
  } finally {
    events.stop();
    if (scriptId) {
      await browser
        .send("Page.removeScriptToEvaluateOnNewDocument", { identifier: scriptId })
        .catch(() => {});
    }
  }
}

export async function measureChatComposerGeometry(browser, { baseUrl, projectId, threadId, memberId, jobId, cookies = [], viewport = "desktop" } = {}) {
  const scenes = [
    { scene: "supervisor", sel: { kind: "supervisor" } },
    { scene: "group", sel: threadId ? { kind: "group", threadId } : null },
    { scene: "member", sel: memberId ? { kind: "member", memberId } : null },
  ].filter((s) => s.sel);
  const samples = [];
  for (const s of scenes) {
    const r = await capturePage(browser, {
      url: `${baseUrl}/`,
      viewport,
      platform: viewport,
      cookies,
      localStorage: {
        ...themeStorage("dark"),
        gamestudio_v3_startup: "last_location",
        gamestudio_active_tab: "chat",
        gamestudio_project_view: "comm",
        ...(projectId
          ? {
              gamestudio_selected_project_id: projectId,
              [`gamestudio_v3_comm_sel:${projectId}`]: JSON.stringify(s.sel),
            }
          : {}),
      },
      ready: '[data-testid="rail-nav-comm"], .gs-unified-composer, [data-chat-composer-shell="true"], [data-testid$="-composer-shell"], [data-testid="unified-chat-composer"], [data-testid="chat-composer-shell"]',
      steps: [
        { waitFor: '[data-testid="rail-nav-comm"]', timeoutMs: 8000 },
        { click: '[data-testid="rail-nav-comm"]' },
        { waitFor: '.gs-unified-composer, [data-chat-composer-shell="true"], [data-testid$="-composer-shell"], [data-testid="unified-chat-composer"], [data-testid="chat-composer-shell"]', timeoutMs: 8000 },
      ],
      settleMs: 350,
    });
    if (r.audit.composerMetrics) {
      samples.push({ scene: s.scene, metrics: r.audit.composerMetrics });
    }
  }
  if (jobId && projectId) {
    const r = await capturePage(browser, {
      url: `${baseUrl}/`,
      viewport,
      platform: viewport,
      cookies,
      localStorage: {
        ...themeStorage("dark"),
        gamestudio_v3_startup: "last_location",
        gamestudio_active_tab: "chat",
        gamestudio_project_view: "comm",
        gamestudio_selected_project_id: projectId,
      },
      ready: '[data-testid="rail-nav-comm"]',
      steps: [
        { click: '[data-testid="rail-nav-comm"]' },
        { waitFor: `[data-testid="col2-chat-worker-${jobId}"]`, timeoutMs: 8000 },
        { click: `[data-testid="col2-chat-worker-${jobId}"]` },
        { waitFor: '.gs-unified-composer, [data-chat-composer-shell="true"], [data-testid$="-composer-shell"], [data-testid="unified-chat-composer"], [data-testid="chat-composer-shell"]', timeoutMs: 8000 },
      ],
      settleMs: 350,
    });
    if (r.audit.composerMetrics) {
      samples.push({ scene: "worker", metrics: r.audit.composerMetrics });
    }
  }
  return { samples, parity: evaluateChatComposerParity(samples) };
}

export async function verifyProjectSwitcherHitTest(
  browser,
  { baseUrl, projectId, cookies = [], theme = "dark" } = {},
) {
  const results = [];
  for (const mode of ["rail", "expanded"]) {
    let scriptId = null;
    try {
      await browser.send("Emulation.setDeviceMetricsOverride", {
        width: 1440,
        height: 900,
        deviceScaleFactor: 2,
        mobile: false,
      });
      await browser.send("Emulation.setTouchEmulationEnabled", { enabled: false });
      for (const c of cookies) await browser.send("Network.setCookie", c);
      const ls = {
        ...themeStorage(theme),
        gamestudio_v3_startup: "last_location",
        gamestudio_active_tab: "chat",
        gamestudio_project_view: "board",
        ...(projectId ? { gamestudio_selected_project_id: projectId } : {}),
        gamestudio_spatial_layout_v5: JSON.stringify({
          col1UserPrefExpanded: mode === "expanded",
          col2UserPrefOpen: true,
          col2DesiredWidth: 260,
          col4DesiredWidth: 400,
        }),
      };
      const source = `try{const kv=${JSON.stringify(ls)};for(const k of Object.keys(kv)){window.localStorage.setItem(k,kv[k]);}}catch(e){}`;
      scriptId = (await browser.send("Page.addScriptToEvaluateOnNewDocument", { source })).identifier;
      await browser.send("Page.navigate", { url: `${baseUrl}/` });
      await cdpWaitFor(browser, `document.readyState === "complete"`, 20_000, "document load");
      if (scriptId) {
        await browser.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: scriptId });
        scriptId = null;
      }
      await cdpWaitFor(browser, `document.querySelector('[data-testid="project-switcher-trigger"]')`, 10_000, "switcher trigger");
      await runStep(browser, { click: '[data-testid="project-switcher-trigger"]' });
      await cdpWaitFor(browser, `document.querySelector('[data-testid="project-switcher-popover"]')`, 5_000, "switcher popover");
      await sleep(200);
      const info = await cdpEvaluate(browser, `(() => {
        const pop = document.querySelector('[data-testid="project-switcher-popover"]');
        const btn = document.querySelector('[data-testid="project-switcher-project-settings"]');
        if (!pop || !btn) return null;
        const pr = pop.getBoundingClientRect();
        const br = btn.getBoundingClientRect();
        const cx = br.x + br.width / 2;
        const cy = br.y + br.height / 2;
        const el = document.elementFromPoint(cx, cy);
        return {
          inBody: pop.parentElement === document.body,
          popBox: { x: Math.round(pr.x), y: Math.round(pr.y), width: Math.round(pr.width), height: Math.round(pr.height) },
          cx,
          cy,
          hitCheck: {
            inPopover: Boolean(el?.closest('[data-testid="project-switcher-popover"]')),
            hitTag: el?.tagName ?? null,
            hitTestId: el?.closest("[data-testid]")?.getAttribute("data-testid") ?? null,
          },
        };
      })()`);
      if (!info) {
        results.push({ mode, ok: false, reason: "missing popover or settings button" });
        continue;
      }
      await browser.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: info.cx, y: info.cy });
      await browser.send("Input.dispatchMouseEvent", { type: "mousePressed", x: info.cx, y: info.cy, button: "left", clickCount: 1 });
      await browser.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: info.cx, y: info.cy, button: "left", clickCount: 1 });
      const routed = await cdpWaitFor(
        browser,
        `document.querySelector('[data-testid="team-project-settings-view"]')`,
        6_000,
        "team project settings view",
      )
        .then(() => true)
        .catch(() => false);
      const unclipped =
        info.popBox.width >= 260 &&
        info.popBox.x >= 0 &&
        info.popBox.x + info.popBox.width <= 1440 &&
        info.popBox.y >= 0;
      results.push({
        mode,
        ok: unclipped && info.inBody && info.hitCheck.inPopover && routed,
        inBody: info.inBody,
        unclipped,
        popBox: info.popBox,
        hitCheck: info.hitCheck,
        routed,
      });
    } finally {
      if (scriptId) {
        await browser.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: scriptId }).catch(() => {});
      }
    }
  }
  return results;
}
