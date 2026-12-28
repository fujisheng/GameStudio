#!/usr/bin/env node
/**
 * GameStudio UI v8.0 (7 域 `3+1` 空间架构 · Multica OKLCH 令牌) · 视觉对照 QA 薄门面入口
 *
 * 完整实现已拆分至 `scripts/visual-qa/**` 与共享脚手架 `scripts/lib/qa-cdp-and-server.mjs`。
 * 本文件 100% 透传全部既有 named export 与 CLI 参数（--static-gates、--self-test、--port 等）。
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TITLE_ROW_SELECTOR } from "./visual-qa/constants.mjs";
import { runCli } from "./visual-qa/runner.mjs";

export {
  ALLOWED_HEADER_BUTTON_HEIGHTS,
  BANNED_COPY,
  BANNED_HEXES,
  CHAT_COMPOSER_SCENES,
  COUNT_CHIP_PATTERN,
  GEOMETRY_SPEC,
  HEADER_CENTER_Y_MAX_SPREAD,
  HEADER_CONTAINER_SELECTOR,
  MULTICA_COLOR_TOKENS,
  R1_POLISH_DOM_GATE_IDS,
  R2_POLISH_DOM_GATE_IDS,
  R3_POLISH_DOM_GATE_IDS,
  R5_POLISH_DOM_GATE_IDS,
  R6_POLISH_DOM_GATE_IDS,
  R7_POLISH_DOM_GATE_IDS,
  STATIC_GATE_PATTERNS,
  THREE_PLUS_ONE_GATE_IDS,
  TITLE_ROW_BANNED_CHIPS,
  TITLE_ROW_SELECTOR,
  V8_DOM_GATE_IDS,
  VIEWPORTS,
} from "./visual-qa/constants.mjs";

export {
  hexToRgb,
  isBannedColor,
  matchesTokenSet,
  parseCssColor,
} from "./visual-qa/color-math.mjs";

export {
  auditStaticSourceText,
  runStaticSourceGates,
} from "./visual-qa/static-gates.mjs";

export { buildAuditConfig } from "./visual-qa/dom-collectors/index.mjs";

export {
  evaluateAudit,
  evaluateChatComposerParity,
  summarizeChecks,
} from "./visual-qa/evaluators/index.mjs";

export {
  SCREEN_RECIPES,
  resolveRecipe,
  themeStorage,
} from "./visual-qa/recipes/index.mjs";

export { buildSelfTestPage } from "./visual-qa/selftest-fixtures/index.mjs";

export {
  capturePage,
  discoverBrowserExecutable,
  launchBrowser,
  measureChatComposerGeometry,
  verifyProjectSwitcherHitTest,
} from "./visual-qa/browser.mjs";

export {
  resolveDesignDir,
  resolveOutDir,
  writeCompareHtml,
} from "./visual-qa/report-html.mjs";

export { loadCoverage, selectScreens } from "./visual-qa/runner.mjs";

// Guard required title-row selectors (keeps legacy source check multica-v2-inbox-supervisor.test.tsx green).
if (!TITLE_ROW_SELECTOR.includes("main h3, .gs-badge")) {
  throw new Error('TITLE_ROW_SELECTOR must include "main h3, .gs-badge"');
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  runCli(process.argv.slice(2)).then(
    (ok) => process.exit(ok ? 0 : 1),
    (err) => {
      console.error("verify-ui-v3-visual FAILED:", err?.stack ?? err);
      process.exit(1);
    },
  );
}
