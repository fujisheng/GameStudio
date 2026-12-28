/**
 * Visual QA CLI runner: coverage selection, self-test orchestration, QA server lifecycle, and screen captures.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { sleep, waitHttpOk } from "../lib/qa-cdp-and-server.mjs";
import {
  DEMO_PROJECTS,
  QA_DEFAULT_PASSWORD,
  QA_DEFAULT_PORT,
  QA_DEFAULT_USERNAME,
  assertSafeQaTarget,
  countDemoData,
  isServerUp,
  loginQa,
  seedUiV3Demo,
  startIsolatedQaServer,
} from "../seed-ui-v3-demo.mjs";
import { capturePage, launchBrowser } from "./browser.mjs";
import {
  CHAT_COMPOSER_SCENES,
  GEOMETRY_SPEC,
  REPO_ROOT,
  TEMP_BASE,
  THREE_PLUS_ONE_GATE_IDS,
  VIEWPORTS,
} from "./constants.mjs";
import { evaluateAudit, evaluateChatComposerParity, summarizeChecks } from "./evaluators/index.mjs";
import { SCREEN_RECIPES, resolveRecipe, themeStorage } from "./recipes/index.mjs";
import { printChecks, resolveDesignDir, resolveOutDir, writeCompareHtml } from "./report-html.mjs";
import {
  EXPECTED_BAD_FAILURES,
  buildSelfTestCases,
  startSelfTestServer,
} from "./selftest-fixtures/index.mjs";
import { auditStaticSourceText, runStaticSourceGates } from "./static-gates.mjs";

export async function runSelfTest({ outDir, skipSeed, port, dataDir, username, password }) {
  const phaseDir = path.join(outDir, "P0", "selftest");
  fs.mkdirSync(phaseDir, { recursive: true });
  const failures = [];
  const entries = [];
  const local = await startSelfTestServer();
  const browser = await launchBrowser();
  console.log(`verify-ui-v3-visual --self-test · browser=${path.basename(browser.executable)} · out=${phaseDir}`);
  try {
    const cases = buildSelfTestCases();
    for (const c of cases) {
      const platform = c.platform ?? c.viewport;
      const shot = path.join(phaseDir, `${c.id}.png`);
      const r = await capturePage(browser, {
        url: `${local.base}/selftest/${c.variant}?theme=${c.theme}`,
        viewport: c.viewport,
        platform,
        screenshotPath: shot,
        settleMs: 150,
      });
      const checks = evaluateAudit(r.audit, {
        platform,
        consoleErrors: r.consoleErrors,
        exceptions: r.exceptions,
        expectColdStartDockClosed: Boolean(c.expectColdStartDockClosed),
      });
      printChecks(c.id, checks);
      entries.push({ id: c.id, title: `${c.variant} · ${c.theme} · ${c.viewport}`, checks, screenshotPath: shot, svgPath: null, width: VIEWPORTS[c.viewport].width });
      const s = summarizeChecks(checks);
      const byId = new Map(checks.map((x) => [x.id, x]));
      if (c.expect === "pass") {
        if (s.FAIL > 0) failures.push(`${c.id}: expected all PASS, got ${s.FAIL} FAIL`);
        if (c.noSkip && s.SKIP > 0) failures.push(`${c.id}: expected 0 SKIP, got ${s.SKIP}`);
        if (c.skipIds) {
          const unexpectedSkips = checks.filter((x) => x.status === "SKIP" && !c.skipIds.includes(x.id));
          if (unexpectedSkips.length) failures.push(`${c.id}: unexpected SKIP: ${unexpectedSkips.map((x) => x.id).join(", ")}`);
          const missingSkips = c.skipIds.filter((id) => byId.get(id)?.status !== "SKIP");
          if (missingSkips.length) failures.push(`${c.id}: expected 3+1 SKIP: ${missingSkips.join(", ")}`);
        }
      } else if (c.expect === "3plus1-pass") {
        if (s.FAIL > 0) failures.push(`${c.id}: expected 0 FAIL, got ${s.FAIL} FAIL`);
        for (const id of c.mustPass ?? []) {
          if (byId.get(id)?.status !== "PASS") failures.push(`${c.id}: expected ${id} PASS, got ${byId.get(id)?.status ?? "MISSING"}`);
        }
        for (const id of c.mustSkip ?? []) {
          if (byId.get(id)?.status !== "SKIP") failures.push(`${c.id}: expected ${id} SKIP, got ${byId.get(id)?.status ?? "MISSING"}`);
        }
      } else if (c.expect === "skip-geometry") {
        const geo = checks.filter((x) => x.id.startsWith("geometry:"));
        const tpo = checks.filter((x) => THREE_PLUS_ONE_GATE_IDS.includes(x.id));
        if (s.FAIL > 0) failures.push(`${c.id}: missing elements must not FAIL (${s.FAIL} FAIL)`);
        if (geo.length !== GEOMETRY_SPEC.desktop.length || geo.some((x) => x.status !== "SKIP")) {
          failures.push(`${c.id}: all ${GEOMETRY_SPEC.desktop.length} geometry checks should SKIP`);
        }
        if (tpo.length !== THREE_PLUS_ONE_GATE_IDS.length || tpo.some((x) => x.status !== "SKIP")) {
          failures.push(`${c.id}: all ${THREE_PLUS_ONE_GATE_IDS.length} 3+1 checks should SKIP`);
        }
      } else if (c.expect === "detect") {
        const failed = new Set(checks.filter((x) => x.status === "FAIL").map((x) => x.id));
        const missed = (c.expectedFailures ?? EXPECTED_BAD_FAILURES).filter((id) => !failed.has(id));
        if (missed.length) failures.push(`${c.id}: assertions failed to detect: ${missed.join(", ")}`);
      }
    }

    // Pure-logic verification for cold-start right-dock closed, 4-scene composer parity, and static source gates
    const closedCheck = evaluateAudit(
      { scrollWidth: 1440, docScrollWidth: 1440, innerWidth: 1440, innerHeight: 900, rightDockVisible: false, colors: [], tokens: {}, bannedCopyHits: [], countChips: [], titleRowChips: [] },
      { platform: "desktop", geometry: false, expectColdStartDockClosed: true },
    ).find((x) => x.id === "dock:cold-start-closed");
    const openCheck = evaluateAudit(
      { scrollWidth: 1440, docScrollWidth: 1440, innerWidth: 1440, innerHeight: 900, rightDockVisible: true, colors: [], tokens: {}, bannedCopyHits: [], countChips: [], titleRowChips: [] },
      { platform: "desktop", geometry: false, expectColdStartDockClosed: true },
    ).find((x) => x.id === "dock:cold-start-closed");
    if (closedCheck?.status !== "PASS" || openCheck?.status !== "FAIL") {
      failures.push("dock:cold-start-closed pure self-check failed");
    }

    const parityOk = evaluateChatComposerParity(
      CHAT_COMPOSER_SCENES.map((scene) => ({
        scene,
        metrics: { shellWidth: 760, shellRadius: 12, actionBarHeight: 32, sendButtonSize: 28, textareaFontSize: 14 },
      })),
    );
    const parityBad = evaluateChatComposerParity([
      { scene: "supervisor", metrics: { shellWidth: 760, shellRadius: 12, actionBarHeight: 32, sendButtonSize: 28, textareaFontSize: 14 } },
      { scene: "member", metrics: { shellWidth: 820, shellRadius: 12, actionBarHeight: 32, sendButtonSize: 28, textareaFontSize: 14 } },
    ]);
    if (parityOk.status !== "PASS" || parityBad.status !== "FAIL") {
      failures.push("composer parity pure self-check failed");
    }

    const staticOk = auditStaticSourceText(".x{font-size:12px;color:var(--foreground);}");
    const staticCheckboxOk = auditStaticSourceText(".gs-checkbox:checked::after { border-left: 1.75px solid var(--gs-accent-fg); }");
    const staticBad = auditStaticSourceText(".x{font-size:11.5px;font-size:10px;backdrop-filter:blur(4px);color:#38bdf8;}");
    const staticLeftBarBad = auditStaticSourceText('className="border-l-2" border-left: 2px solid red; box-shadow: inset 2px 0 0 var(--brand);');
    const staticDirectionalBad = auditStaticSourceText('aria-label="展开右侧栏" title="收起右侧栏" text="右侧查看器"');
    const leftBarRules = new Set(staticLeftBarBad.hits.map((h) => h.rule));
    if (
      !staticOk.ok ||
      !staticCheckboxOk.ok ||
      staticBad.ok ||
      staticBad.hits.length < 4 ||
      staticLeftBarBad.ok ||
      staticDirectionalBad.ok ||
      !staticDirectionalBad.hits.some((h) => h.rule === "copy:no-directional-dock-label") ||
      !leftBarRules.has("style:no-left-accent-border-tw") ||
      !leftBarRules.has("style:no-left-accent-border-css") ||
      !leftBarRules.has("style:no-left-inset-bar")
    ) {
      failures.push(`static gate pure self-check failed (hits=${staticBad.hits.length}, leftBarRules=${Array.from(leftBarRules).join(",")})`);
    }
    console.log(`\n▸ extra gate hooks  (dock-closed=${closedCheck?.status}/${openCheck?.status} · composer-parity=${parityOk.status}/${parityBad.status} · static-scan=${staticOk.ok}/${!staticBad.ok})`);

    if (!skipSeed) {
      const seedFailures = await runSeedSmoke({ browser, outDir, port, dataDir, username, password, entries });
      failures.push(...seedFailures);
    } else {
      console.log("\n▸ seed smoke skipped (--skip-seed)");
    }
  } finally {
    await browser.close();
    await local.close();
  }
  const compare = writeCompareHtml(phaseDir, "Multica UI v2 visual QA · self-test", entries);
  fs.writeFileSync(path.join(phaseDir, "report.json"), JSON.stringify({ failures, entries }, null, 2));
  console.log(`\ncompare: ${compare}`);
  if (failures.length) {
    console.log("\nverify-ui-v3-visual --self-test FAIL");
    for (const f of failures) console.log(`  ✗ ${f}`);
    return false;
  }
  console.log("\nverify-ui-v3-visual --self-test PASS");
  return true;
}

export async function ensureQaServer({ baseUrl, port, dataDir, username, password, startServer }) {
  assertSafeQaTarget({ baseUrl, port, dataDir });
  if (await isServerUp(baseUrl)) return { baseUrl, close: async () => {}, started: false };
  if (!startServer) throw new Error(`No QA server at ${baseUrl} (pass --start-server or run scripts/seed-ui-v3-demo.mjs --start-server --serve).`);
  const handle = await startIsolatedQaServer({ port, dataDir, username, password });
  return { ...handle, started: true };
}

export async function runSeedSmoke({ browser, outDir, port, dataDir, username, password, entries }) {
  const failures = [];
  const baseUrl = `http://127.0.0.1:${port}`;
  console.log(`\n▸ seed smoke · isolated QA server ${baseUrl}`);
  let qa;
  try {
    qa = await ensureQaServer({ baseUrl, port, dataDir, username, password, startServer: true });
    console.log(`   ${qa.started ? "started in-process QA server" : "reusing running QA server"} at ${qa.baseUrl}`);
    const first = await seedUiV3Demo({ baseUrl: qa.baseUrl, username, password });
    const countsA = await countDemoData({ baseUrl: qa.baseUrl, username, password });
    await seedUiV3Demo({ baseUrl: qa.baseUrl, username, password });
    const countsB = await countDemoData({ baseUrl: qa.baseUrl, username, password });
    const idempotent = JSON.stringify(countsA) === JSON.stringify(countsB);
    console.log(`   ${idempotent ? "PASS" : "FAIL"} seed idempotent ${JSON.stringify(countsB)}`);
    if (!idempotent) failures.push(`seed not idempotent: ${JSON.stringify(countsA)} vs ${JSON.stringify(countsB)}`);
    for (const spec of DEMO_PROJECTS) {
      const c = countsB[spec.slug];
      const hasDirector = Boolean(first.projects[spec.slug]?.members?.director);
      const ok =
        c &&
        hasDirector &&
        c.projects === 1 &&
        c.items >= spec.items.length &&
        c.members >= spec.cast.filter((r) => r !== "human_lin").length + 1 &&
        c.channelThreads >= spec.threads.filter((t) => t.kind === "channel").length;
      console.log(`   ${ok ? "PASS" : "FAIL"} ${spec.name}: ${JSON.stringify(c)} director=${hasDirector}`);
      if (!ok) failures.push(`seed data incomplete for ${spec.slug}: ${JSON.stringify(c)}`);
    }
    for (const w of first.warnings) console.log(`   WARN ${w}`);

    // 真实应用基线截图（P0 非门禁：外壳在 P1 才落地，记录当前偏差供后续阶段对照）
    const shotsDir = path.join(outDir, "P0");
    for (const viewport of ["desktop", "mobile"]) {
      const shot = path.join(shotsDir, `app-baseline-${viewport}.png`);
      try {
        const r = await capturePage(browser, {
          url: `${qa.baseUrl}/`,
          viewport,
          platform: viewport,
          localStorage: themeStorage("dark"),
          cookies: [{ name: "studio_session", value: first.sessionValue, url: qa.baseUrl, httpOnly: true, path: "/" }],
          ready: '[data-testid="app-shell-root"], [data-testid="account-menu-trigger"]',
          settleMs: 800,
          screenshotPath: shot,
        });
        const checks = evaluateAudit(r.audit, { platform: viewport, consoleErrors: r.consoleErrors, exceptions: r.exceptions });
        printChecks(`app-baseline-${viewport} (informational at P0, theme=${r.audit.studioTheme ?? r.audit.theme})`, checks);
        entries.push({ id: `app-baseline-${viewport}`, title: "真实应用基线（P0 非门禁）", checks, screenshotPath: shot, svgPath: null, width: VIEWPORTS[viewport].width });
      } catch (err) {
        console.log(`   WARN app baseline ${viewport} capture failed: ${err.message}`);
      }
    }
  } catch (err) {
    failures.push(`seed smoke failed: ${err.message}`);
  } finally {
    if (qa) await qa.close();
  }
  return failures;
}

export function loadCoverage() {
  const file = path.join(REPO_ROOT, "docs", "qa", "ui-v3", "screen-coverage.json");
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

export function selectScreens(coverage, { phase, screens, all }) {
  if (all) return coverage.screens;
  if (screens?.length) {
    const byId = new Map(coverage.screens.map((s) => [s.id, s]));
    const picked = [];
    const unknown = [];
    for (const id of screens) {
      if (byId.has(id)) {
        picked.push(byId.get(id));
      } else if (Object.prototype.hasOwnProperty.call(SCREEN_RECIPES, id)) {
        picked.push({
          id,
          title: id,
          phase: "custom",
          platform: id.includes("mobile") || id.startsWith("ext-m-") ? "mobile" : "desktop",
          theme: id.endsWith("-light") ? "light" : "dark",
          file: null,
        });
      } else {
        unknown.push(id);
      }
    }
    if (unknown.length) throw new Error(`Unknown screen ids: ${unknown.join(", ")}`);
    return picked;
  }
  if (phase) return coverage.screens.filter((s) => s.phase === phase);
  throw new Error("Specify --self-test, --phase P<N>, --screens <ids> or --all");
}

export async function startDevGalleryServer({ apiBaseUrl, devPort }) {
  const devUrl = `http://127.0.0.1:${devPort}`;
  if (await waitHttpOk(devUrl, 800)) {
    return { devUrl, close: async () => {} };
  }
  const viteBin = path.join(REPO_ROOT, "node_modules", ".bin", "vite");
  const child = spawn(
    viteBin,
    ["--host", "127.0.0.1", "--port", String(devPort), "--strictPort"],
    {
      cwd: path.join(REPO_ROOT, "apps/web"),
      env: {
        ...process.env,
        STUDIO_API_TARGET: apiBaseUrl,
        TMPDIR: TEMP_BASE,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let logs = "";
  child.stdout.on("data", (d) => {
    logs += d.toString();
  });
  child.stderr.on("data", (d) => {
    logs += d.toString();
  });
  const ok = await waitHttpOk(devUrl, 25_000);
  if (!ok) {
    if (child.exitCode === null && !child.killed) child.kill("SIGKILL");
    throw new Error(`Vite dev gallery server failed to start at ${devUrl}:\n${logs}`);
  }
  return {
    devUrl,
    close: async () => {
      if (child.exitCode === null && !child.killed) {
        const exited = new Promise((r) => child.once("exit", r));
        child.kill("SIGTERM");
        await Promise.race([exited, sleep(3000)]);
        if (child.exitCode === null) child.kill("SIGKILL");
      }
    },
  };
}

export async function runScreens(opts) {
  const coverage = loadCoverage();
  const selected = selectScreens(coverage, opts);
  const label = opts.outSubdir ?? (opts.all ? "all" : opts.phase ?? "screens");
  if (opts.list) {
    for (const s of selected) console.log(`${s.id}\t${s.phase}\t${s.platform}\t${s.theme}\t${SCREEN_RECIPES[s.id] ? "recipe" : "default"}`);
    return true;
  }
  const outDir = path.join(opts.outDir, label);
  const designDir = resolveDesignDir(opts.designDir);
  const qa = await ensureQaServer(opts);
  const browser = await launchBrowser();
  const reportFile = path.join(outDir, "report.json");
  let entries = [];
  if (opts.merge && fs.existsSync(reportFile)) {
    try {
      const prev = JSON.parse(fs.readFileSync(reportFile, "utf8"));
      if (Array.isArray(prev.entries)) {
        const incoming = new Set(selected.map((s) => s.id));
        entries = prev.entries.filter((e) => !incoming.has(e.id));
      }
    } catch {
      entries = [];
    }
  }
  let anyFail = false;
  let devGallery = null;
  try {
    let seed = null;
    const preCapturedEntries = new Map();
    const emptyOverviewScreen = opts.seed
      ? selected.find((s) => s.id === "core-global-overview-empty")
      : null;
    if (emptyOverviewScreen) {
      try {
        const preAuth = await loginQa(qa.baseUrl, opts.username, opts.password);
        const projRes = await fetch(new URL("/api/projects", qa.baseUrl).href, {
          headers: { Cookie: `studio_session=${preAuth.sessionValue}` },
        });
        const projJson = projRes.ok ? await projRes.json() : null;
        if (Array.isArray(projJson?.projects) && projJson.projects.length === 0) {
          const recipe = resolveRecipe(emptyOverviewScreen, {
            screen: emptyOverviewScreen,
            seed: null,
            projectIdBySlug: {},
            baseUrl: qa.baseUrl,
          });
          const theme = emptyOverviewScreen.theme === "light" ? "light" : "dark";
          const shot = path.join(outDir, `${emptyOverviewScreen.id}.png`);
          const qaLocalStorage = { gamestudio_qa_suppress_lan_pairing: "1", gamestudio_qa_suppress_update_toast: "1" };
          const cookie = { name: "studio_session", value: preAuth.sessionValue, url: qa.baseUrl, httpOnly: true, path: "/" };
          const r = await capturePage(browser, {
            url: new URL(recipe.path, qa.baseUrl).href,
            viewport: recipe.viewport,
            platform: recipe.viewport,
            cookies: [cookie],
            ready: recipe.ready,
            steps: recipe.steps,
            settleMs: recipe.settleMs,
            screenshotPath: shot,
            localStorage: { ...qaLocalStorage, ...themeStorage(theme), ...(recipe.localStorage ?? {}) },
          });
          const checks = evaluateAudit(r.audit, {
            platform: recipe.viewport,
            consoleErrors: r.consoleErrors,
            exceptions: r.exceptions,
            geometry: recipe.geometry !== false,
          });
          if (r.audit.theme !== theme) checks.push({ id: "theme", status: "FAIL", detail: `expected ${theme}, page is ${r.audit.theme}` });
          printChecks(`${emptyOverviewScreen.id} (pre-seed empty workspace)`, checks);
          if (checks.some((c) => c.status === "FAIL")) anyFail = true;
          preCapturedEntries.set(emptyOverviewScreen.id, {
            id: emptyOverviewScreen.id,
            title: emptyOverviewScreen.title,
            checks,
            screenshotPath: fs.existsSync(shot) ? shot : null,
            svgPath: designDir ? path.join(designDir, emptyOverviewScreen.file) : null,
            width: VIEWPORTS[recipe.viewport].width,
          });
        }
      } catch (err) {
        console.log(`   WARN pre-seed capture for core-global-overview-empty skipped: ${err.message}`);
      }
    }
    if (opts.seed) seed = await seedUiV3Demo({ baseUrl: qa.baseUrl, dataDir: opts.dataDir, username: opts.username, password: opts.password });
    const { sessionValue } = seed ?? (await loginQa(qa.baseUrl, opts.username, opts.password));
    const projectIdBySlug = seed ? Object.fromEntries(Object.entries(seed.projects).map(([k, v]) => [k, v.id])) : {};
    const needsDevGallery = selected.some((s) => {
      if (s.platform === "flow") return false;
      const r = resolveRecipe(s, { screen: s, seed, projectIdBySlug, baseUrl: qa.baseUrl });
      return /uiv3_p6[ab]_gallery=/.test(r.path ?? "");
    });
    if (needsDevGallery) {
      if (opts.devUrl) {
        devGallery = { devUrl: opts.devUrl, close: async () => {} };
      } else {
        devGallery = await startDevGalleryServer({ apiBaseUrl: qa.baseUrl, devPort: opts.port + 100 });
      }
      console.log(`verify-ui-v3-visual · dev gallery server at ${devGallery.devUrl} (HF-01: prod dist excludes galleries)`);
    }
    console.log(`verify-ui-v3-visual · ${selected.length} screens · ${qa.baseUrl} · out=${outDir}`);
    for (const screen of selected) {
      if (preCapturedEntries.has(screen.id)) {
        entries.push(preCapturedEntries.get(screen.id));
        continue;
      }
      if (screen.platform === "flow") {
        const checks = [{ id: "flow", status: "SKIP", detail: "IA flow diagram (covered by unit tests)" }];
        printChecks(screen.id, checks);
        entries.push({
          id: screen.id,
          title: screen.title,
          checks,
          screenshotPath: null,
          svgPath: designDir ? path.join(designDir, screen.file) : null,
          width: VIEWPORTS.desktop.width,
        });
        continue;
      }
      const recipe = resolveRecipe(screen, { screen, seed, projectIdBySlug, baseUrl: qa.baseUrl });
      const isGalleryScreen = /uiv3_p6[ab]_gallery=/.test(recipe.path ?? "");
      const targetOrigin = isGalleryScreen && devGallery ? devGallery.devUrl : qa.baseUrl;
      const theme = screen.theme === "light" ? "light" : "dark";
      const shot = path.join(outDir, `${screen.id}.png`);
      const cookie = { name: "studio_session", value: sessionValue, url: targetOrigin, httpOnly: true, path: "/" };
      const hookCtx = { baseUrl: qa.baseUrl, sessionValue, screen, seed, projectIdBySlug };
      const baseCapture = {
        url: new URL(recipe.path, targetOrigin).href,
        viewport: recipe.viewport,
        platform: recipe.viewport,
        cookies: recipe.authenticated === false ? [] : [cookie],
        clearCookies: recipe.authenticated === false,
        ignoreExpectedAuth401: recipe.authenticated === false,
        ready: recipe.ready,
        steps: recipe.steps,
        settleMs: recipe.settleMs,
        screenshotPath: shot,
      };
      let checks;
      try {
        if (recipe.beforeCapture) await recipe.beforeCapture(hookCtx);
        const qaLocalStorage = { gamestudio_qa_suppress_lan_pairing: "1", gamestudio_qa_suppress_update_toast: "1" };
        let r = await capturePage(browser, { ...baseCapture, localStorage: { ...qaLocalStorage, ...themeStorage(theme), ...(recipe.localStorage ?? {}) } });
        let themeNote = null;
        if (r.audit.theme && r.audit.theme !== theme) {
          r = await capturePage(browser, { ...baseCapture, localStorage: { ...qaLocalStorage, ...themeStorage(theme, true), ...(recipe.localStorage ?? {}) } });
          themeNote = `Quiet theme unavailable; fell back to legacy ${theme} theme`;
        }
        checks = evaluateAudit(r.audit, {
          platform: recipe.viewport,
          consoleErrors: r.consoleErrors,
          exceptions: r.exceptions,
          geometry: recipe.geometry !== false,
        });
        if (themeNote) checks.push({ id: "theme", status: "WARN", detail: themeNote });
        if (r.audit.theme !== theme) checks.push({ id: "theme", status: "FAIL", detail: `expected ${theme}, page is ${r.audit.theme}` });
        if (!recipe.hasRecipe) checks.push({ id: "recipe", status: "WARN", detail: "no SCREEN_RECIPES entry; captured default landing state" });
      } catch (err) {
        checks = [{ id: "capture", status: "FAIL", detail: err.message }];
      } finally {
        if (recipe.afterCapture) await recipe.afterCapture(hookCtx).catch(() => {});
      }
      printChecks(screen.id, checks);
      if (checks.some((c) => c.status === "FAIL")) anyFail = true;
      entries.push({
        id: screen.id,
        title: screen.title,
        checks,
        screenshotPath: fs.existsSync(shot) ? shot : null,
        svgPath: designDir ? path.join(designDir, screen.file) : null,
        width: VIEWPORTS[recipe.viewport].width,
      });
    }
  } finally {
    if (devGallery) await devGallery.close().catch(() => {});
    await browser.close();
    await qa.close();
  }
  const compare = writeCompareHtml(outDir, `Multica UI v2 visual QA · ${label}`, entries);
  const totals = summarizeChecks(entries.flatMap((e) => e.checks));
  fs.writeFileSync(path.join(outDir, "report.json"), JSON.stringify({ label, totals, entries }, null, 2));
  console.log(`\ncompare: ${compare}`);
  console.log(`totals: PASS ${totals.PASS} · FAIL ${totals.FAIL} · SKIP ${totals.SKIP} · WARN ${totals.WARN}`);
  console.log(anyFail ? `verify-ui-v3-visual ${label} FAIL` : `verify-ui-v3-visual ${label} PASS`);
  return !anyFail || opts.reportOnly;
}

export function parseArgs(argv) {
  const flags = new Set();
  const values = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const [k, inline] = a.slice(2).split("=", 2);
    if (inline !== undefined) values[k] = inline;
    else if (argv[i + 1] && !argv[i + 1].startsWith("--")) {
      values[k] = argv[i + 1];
      i += 1;
    } else flags.add(k);
  }
  return { flags, values };
}

export async function runCli(argv = process.argv.slice(2)) {
  const { flags, values } = parseArgs(argv);
  const port = Number(values.port ?? process.env.UIV3_QA_PORT ?? QA_DEFAULT_PORT);
  const username = values.username ?? process.env.UIV3_QA_USERNAME ?? QA_DEFAULT_USERNAME;
  const password = values.password ?? process.env.UIV3_QA_PASSWORD ?? QA_DEFAULT_PASSWORD;
  const outDir = resolveOutDir(values.out);
  const dataDir = values["data-dir"] ?? process.env.UIV3_QA_DATA_DIR;
  if (flags.has("static-gates")) {
    const res = runStaticSourceGates();
    console.log(`static-gates: ${res.ok ? "PASS" : "FAIL"} (${res.filesScanned} files, ${res.hits.length} hits)`);
    for (const h of res.hits.slice(0, 30)) console.log(`  ✗ ${h.rule}: ${h.match} @ ${h.filePath}`);
    return res.ok;
  }
  if (flags.has("self-test")) {
    return runSelfTest({ outDir, skipSeed: flags.has("skip-seed"), port, dataDir, username, password });
  }
  const phase = values.phase ? String(values.phase).toUpperCase() : undefined;
  if (phase && !/^P[0-7]$/.test(phase)) throw new Error(`Invalid --phase ${values.phase}`);
  return runScreens({
    phase,
    screens: values.screens ? String(values.screens).split(",").map((s) => s.trim()).filter(Boolean) : undefined,
    all: flags.has("all"),
    list: flags.has("list"),
    seed: flags.has("seed"),
    startServer: flags.has("start-server"),
    reportOnly: flags.has("report-only"),
    merge: flags.has("merge"),
    outSubdir: values["out-subdir"],
    baseUrl: values["base-url"] ?? `http://127.0.0.1:${port}`,
    devUrl: values["dev-url"],
    port,
    dataDir: values["data-dir"] ?? process.env.UIV3_QA_DATA_DIR,
    username,
    password,
    outDir,
    designDir: values["design-dir"],
  });
}
