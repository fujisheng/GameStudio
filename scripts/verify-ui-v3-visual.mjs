#!/usr/bin/env node
/**
 * GameStudio UI v8.0 (7 域 `3+1` 空间架构 · Multica OKLCH 令牌) · 视觉对照 QA 工具
 *
 * 真实 Chromium（复用 verify-web-real 的 CDP 直连模式与 ms-playwright 缓存中的 Chromium /
 * headless-shell，零新增依赖、零 CDN）按屏截图并执行自动断言：
 *   1. console：0 console.error / 0 未捕获异常；
 *   2. no-horizontal-scroll：document.scrollingElement.scrollWidth <= innerWidth；
 *   3. geometry（兼容 pre-3+1 Multica UI v2 与 v8.0 7 域 3+1 全出血壳层）：
 *      桌面：desktop-sidebar(V1Sidebar) 246 / 折叠 52 · app-shell-card ≥78%（1440 下 ≥1120）·
 *      legacy-chrome-absent（旧五件套 + v1-nav-all-projects + kanban-column-needs_you + project-needs-you-strip 缺席）·
 *      v1-sidebar-footer 44 · page-header 48 · 右栏 320..680（Win 无框下限 340）且不遮挡主区；
 *      3+1 扩展门禁（pre-3+1/bare 优雅 SKIP，3+1 壳层严格执行）：
 *        - col1:rail-width（52px 默认/自动折叠或 180px 展开；1280×800 7 项零垂直溢出）
 *        - col2:unified-no-nested-sidebar（Col 3 内零假嵌套内层侧栏；Col 2 可见时 220..320px）
 *        - col3:canvas-ratio（1440 默认 ≥78% / ≥1120px；Col 4 开启时 ≥520px）
 *        - dock:scheme-a-single-toggle-and-rail（收起态单 [◫] 无旧 3 按钮与方向文案；展开态隐藏 Col 3 切换钮 + 48px 顶栏下方最右 36px 纯 A 类独立工具轨）
 *        - win:dynamic-138px-inset（非 macOS Electron 138px 安全内收唯一路由至最右可见列）
 *      v8.0 新增 DOM 门禁：
 *        - composer:single-plus-trigger（统一输入框严格单 [+] 触发钮，零外露旧控件）
 *        - outline:overlay-zero-layout-shift（右缘 16px 绝对定位大纲，悬停 0px 位移且零 backdrop-filter）
 *        - mobile:no-desktop-dock-cluster（移动端零桌面 utility cluster 泄漏）
 *        - filters:no-exposed-chip-wall（零外露多芯片筛选墙，统一收敛下拉）
 *      移动：mobile-header 44 · mobile-legacy-mode-switcher-absent（旧分段条缺席）·
 *      mobile-tab-bar 贴底 · mobile-tab-bar-items（收件箱/会话/任务/预览 + 更多，5 等分 ≥44px 零溢出）。
 *      元素或作用域不存在 → SKIP（计数，不误报失败）；
 *   4. color：禁用色（core/_src/tokens.py BANNED_HEXES）为 FAIL；非透明背景色须属于当前主题
 *      Multica OKLCH/OKLab + `--gs-*` token 集合（允许 alpha / 两 token 线性混合误差 ≤3/255）；文字色非 token 仅 WARN；
 *   5. copy：禁用文案「团队与机器人」、`143/144` 式计数芯片、标题行「项目总管」/「添加」芯片。
 *
 * 用法：
 *   node scripts/verify-ui-v3-visual.mjs --self-test [--skip-seed]
 *   node scripts/verify-ui-v3-visual.mjs --phase P1 [--start-server] [--seed]
 *   node scripts/verify-ui-v3-visual.mjs --screens core-global-overview-all,core-board-kanban
 *   node scripts/verify-ui-v3-visual.mjs --all
 *   选项：--base-url http://127.0.0.1:3910  --out DIR  --design-dir DIR  --report-only  --list
 *        --username admin --password PW（默认取 seed 脚本的 QA 凭据）
 *
 * 输出：<out>/<phase>/<id>.png（桌面屏 1440×900，移动屏 390×844）、<out>/<phase>/compare.html
 *（左 SVG / 右截图 / 50% 叠加切换）、<out>/<phase>/report.json。
 * <out> 默认 = 主 worktree 的 artifacts/ui-v3-qa（不入库）。
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  QA_DEFAULT_PASSWORD,
  QA_DEFAULT_PORT,
  QA_DEFAULT_USERNAME,
  DEMO_PROJECTS,
  assertSafeQaTarget,
  countDemoData,
  isServerUp,
  loginQa,
  seedUiV3Demo,
  startIsolatedQaServer,
} from "./seed-ui-v3-demo.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TEMP_BASE = process.env.TMPDIR?.trim() || os.tmpdir();

export const VIEWPORTS = Object.freeze({
  desktop: { width: 1440, height: 900, mobile: false },
  desktopCompact: { width: 1280, height: 800, mobile: false },
  mobile: { width: 390, height: 844, mobile: true },
});

export const THREE_PLUS_ONE_GATE_IDS = Object.freeze([
  "col1:rail-width",
  "col2:unified-no-nested-sidebar",
  "col3:canvas-ratio",
  "dock:scheme-a-single-toggle-and-rail",
  "win:dynamic-138px-inset",
]);

export const V8_DOM_GATE_IDS = Object.freeze([
  "composer:single-plus-trigger",
  "outline:overlay-zero-layout-shift",
  "mobile:no-desktop-dock-cluster",
  "filters:no-exposed-chip-wall",
]);

const V8_CONDITIONAL_GATE_IDS = Object.freeze([
  "composer:single-plus-trigger",
  "outline:overlay-zero-layout-shift",
]);

export const R1_POLISH_DOM_GATE_IDS = Object.freeze([
  "rail:minimal-top-collapse-single-avatar",
  "board:done-no-fold-bar-and-hide-empty",
  "docs:single-filter-and-default-collapsed",
  "preview:col2-artifacts-only",
  "inbox:zero-working-and-empty-groups",
  "chat:40px-avatar-bot-badge-right-expand",
]);

export const R2_POLISH_DOM_GATE_IDS = Object.freeze([
  "avatar:all-circular-frame",
  "popover:account-menu-above-trigger",
  "scope:all-projects-inline-stay-global",
]);

export const R3_POLISH_DOM_GATE_IDS = Object.freeze([
  "r3:all-avatars-badges-circular",
  "r3:global-board-no-workflow-or-studio",
  "r3:global-team-sole-workflow-no-dup-collab",
  "r3:switcher-footer-creator-and-new-project",
]);

export const R5_POLISH_DOM_GATE_IDS = Object.freeze([
  "r5:col1-no-collapse-btn-has-resize-handle",
  "r5:col2-non-collapsible-resizable",
  "r5:comm-header-only-dock-toggle",
  "r5:global-comm-no-discussions",
]);

export const R6_POLISH_DOM_GATE_IDS = Object.freeze([
  "r6:topbar-drag-and-controls-nodrag",
  "r6:auto-hide-5px-scrollbar-mounted",
  "r6:fixed-height-modal-stable",
  "r6:unified-36-avatars-no-click-avatar",
  "r6:chat-36px-real-identity-and-inline-brief",
]);

export const R7_POLISH_DOM_GATE_IDS = Object.freeze([
  "r7:settings-3groups-12items",
  "r7:plugins-unified-9-no-legacy-section",
  "r7:settings-no-promode-or-dead-switches",
]);

/** core/_src/tokens.py BANNED_HEXES（霓虹 / 高饱和 / 系统红绿灯色）。 */
export const BANNED_HEXES = Object.freeze([
  "#ff5f57", "#febc2e", "#28c840", "#f472b6", "#c084fc", "#38bdf8",
  "#6ee7b7", "#67e8f9", "#fbbf24", "#fcd34d", "#d8b4fe", "#0078d4",
  "#3794ff", "#57e389", "#f2c94c", "#ff757a", "#ec4899", "#a855f7",
  "#06b6d4", "#fde047", "#fb7185", "#22d3ee", "#10b981", "#34d399",
  "#16a34a", "#d97706", "#2563eb",
]);

export const BANNED_COPY = Object.freeze(["团队与机器人"]);
export const COUNT_CHIP_PATTERN = "^\\d{2,3}\\/\\d{2,3}$";
export const TITLE_ROW_BANNED_CHIPS = Object.freeze(["项目总管", "添加", "+ 添加", "＋ 添加", "+添加"]);
export const TITLE_ROW_SELECTOR =
  '[data-testid="workspace-title-row"], [data-v3-title-row], main h1, main h2, main h3, .gs-badge';

export const ALLOWED_HEADER_BUTTON_HEIGHTS = Object.freeze([24, 28, 32, 48]);
export const HEADER_CENTER_Y_MAX_SPREAD = 4;
export const HEADER_CONTAINER_SELECTOR =
  '[data-testid="board-page-header"], [data-testid="right-dock-tab-bar"], [data-testid="settings-section-header"], [data-testid="team-page-header"], [data-testid="inbox-page-header"], [data-testid="global-page-header"], [data-testid="reports-page-header"], [data-testid="wiki-page-header"], [data-testid="worker-canvas-header"], [data-testid="col3-header"], [data-testid="col4-header"], .gs-col3-header, .gs-col4-header, .gs-v5-col3-header, .gs-v5-col4-header, [data-v2-page-header="true"], .gs-v2-page-header, [data-testid="mobile-project-header"], [data-testid="mobile-hyperlink-sheet-header"]';

export const STATIC_GATE_PATTERNS = Object.freeze({
  fractionalFontSize: /(?:text-\[|font-size\s*:\s*)\d+\.\d+px/g,
  subMinFontSize: /text-\[(?:[0-9]|10)px\]|font-size\s*:\s*(?:[0-9]|10)px\b/g,
  backdropFilter: /backdrop-filter/gi,
  leftAccentBorderTw: /\bborder-l-(?:[2-9]|\[[2-9](?:\.\d+)?px\]|\[1\.[5-9]\d*px\])\b/g,
  leftAccentBorderCss: /border-left\s*:\s*(?:1\.[5-9]\d*|[2-9](?:\.\d+)?|[1-9]\d+(?:\.\d+)?)px\b/g,
  leftInsetBarCss: /inset\s+(?:1\.[5-9]\d*|[2-9](?:\.\d+)?|[1-9]\d+(?:\.\d+)?)px\s+0(?:px)?\s+0(?:px)?\b/g,
  directionalDockCopy: /展开右侧(?:栏)?|收起右侧栏|右侧查看器/g,
});

export const CHAT_COMPOSER_SCENES = Object.freeze([
  "supervisor",
  "group",
  "member",
  "worker",
]);

const BANNED_HEX_RE = new RegExp(
  `(?:${BANNED_HEXES.map((h) => h.replace("#", "#")).join("|")})\\b`,
  "gi",
);

const COLOR_TOLERANCE = 3;

export const MULTICA_COLOR_TOKENS = Object.freeze([
  "--app-shell",
  "--sidebar",
  "--page-canvas",
  "--surface",
  "--surface-raised",
  "--surface-hover",
  "--surface-selected",
  "--sidebar-accent",
  "--sidebar-accent-foreground",
  "--muted-fill",
  "--board-column-bg",
  "--foreground",
  "--muted-foreground",
  "--faint-foreground",
  "--border",
  "--surface-border",
  "--sidebar-border",
  "--input-border",
  "--page-border",
  "--primary",
  "--primary-foreground",
  "--brand",
  "--success",
  "--warning",
  "--status-in-progress",
  "--info",
  "--destructive",
  "--category",
  "--priority-high",
  "--brand-soft",
  "--success-soft",
  "--warning-soft",
  "--info-soft",
  "--destructive-soft",
  "--category-soft",
  "--priority-high-soft",
]);

export const GEOMETRY_SPEC = Object.freeze({
  desktop: [
    {
      id: "geometry:desktop-sidebar",
      selector: '[data-testid="desktop-sidebar"]:not([data-3plus1-rail="true"]):not([data-v5-sidebar="true"])',
      kind: "sidebar-v2",
      expectExpanded: 246,
      expectCollapsed: 52,
      minExpanded: 200,
      maxExpanded: 320,
    },
    {
      id: "geometry:app-shell-card",
      selector: '[data-testid="app-shell-card"]:not([data-3plus1-card="true"])',
      kind: "shell-card",
      minRatio: 0.78,
      minWidthAt1440: 1120,
    },
    {
      id: "geometry:legacy-chrome-absent",
      scopeSelector: '[data-testid="desktop-sidebar"], [data-testid="app-shell-card"], [data-testid="col1-rail"], [data-testid="gs-shell"], [data-3plus1-shell="true"]',
      selector:
        '[data-testid="project-rail"], [data-testid="right-dock-utility-rail"], [data-testid="bottom-status-bar"], [data-testid="titlebar"], [data-testid="workspace-mode-switcher"], [data-testid="v1-nav-all-projects"], [data-testid="kanban-column-needs_you"], [data-testid="project-needs-you-strip"], [data-testid="rail-tool-browser"], [data-testid="rail-tool-trace"], [data-testid="v1-footer-notifications-btn"], [data-testid="v1-footer-settings-btn"], [data-testid="kanban-done-collapse-toggle"], [data-testid="kanban-done-folded-summary"], [data-testid="col2-inbox-group-working"], [data-testid="inbox-section-working"]',
      kind: "absent",
    },
    {
      id: "geometry:v1-sidebar-footer",
      selector: '[data-testid="desktop-sidebar"]:not([data-collapsed="true"]) [data-testid="v1-sidebar-footer"]',
      prop: "height",
      expect: 44,
    },
    {
      id: "geometry:page-header",
      selector: '[data-testid="board-page-header"], [data-testid="col3-header"], .gs-col3-header, .gs-v5-col3-header, [data-v2-page-header="true"], .gs-v2-page-header',
      prop: "height",
      expect: 48,
    },
    {
      id: "geometry:right-dock",
      selector: '[data-testid="col4-dock"], [data-testid="execution-inspector-drawer"][data-right-dock="true"], [data-testid="right-dock"], [data-right-dock="true"]',
      kind: "dock",
      mainSelector: '[data-testid="col3-canvas"], [data-testid="workspace-outlet"], main',
      min: 320,
      max: 680,
    },
  ],
  mobile: [
    {
      id: "geometry:mobile-header",
      selector: '[data-testid="mobile-project-header"], [data-testid="mobile-app-header"], [data-testid="mobile-top-bar"]',
      prop: "height",
      expect: 44,
      tol: 2,
    },
    {
      id: "geometry:mobile-legacy-mode-switcher-absent",
      scopeSelector: '[data-testid="mobile-project-header"], [data-testid="mobile-tab-bar"]',
      selector: '[data-testid="workspace-mode-switcher"]',
      kind: "absent",
    },
    {
      id: "geometry:mobile-tab-bar",
      selector: '[data-testid="mobile-tab-bar"]',
      kind: "bottom-anchored",
    },
    {
      id: "geometry:mobile-tab-bar-items",
      selector: '[data-testid="mobile-tab-bar"]',
      kind: "mobile-tabs-v2",
      expectCount: 5,
      minHeight: 44,
      maxWidthDiff: 4,
    },
  ],
});

// ---------------------------------------------------------------------------
// SCREEN_RECIPES —— 每屏到达目标状态的最短路径（后续阶段追加）
// ---------------------------------------------------------------------------
/**
 * Recipe 结构（对象或 `(ctx) => 对象`；ctx = { screen, seed, projectIdBySlug, baseUrl }）：
 * {
 *   path?: "/",                         // 相对 baseUrl
 *   localStorage?: Record<string,string>,  // 首次加载前写入（主题由 screen.theme 自动写入）
 *   ready?: "[data-testid=...]",        // 等待出现后再执行 steps
 *   steps?: Array<
 *     | { click: selector } | { clickText: string, selector?: string }
 *     | { waitFor: selector, timeoutMs?: number } | { eval: "js expression" }
 *     | { key: "Escape" } | { sleep: ms }
 *   >,
 *   viewport?: "desktop" | "mobile",    // 默认按 screen.platform
 *   settleMs?: number,
 *   geometry?: boolean,                 // false 时跳过几何断言（如纯弹层截图）
 * }
 */
function boardRecipe(ctx, view, extra = {}) {
  const pid = ctx?.projectIdBySlug?.["uiv3-star-survivor"] ?? "";
  return {
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_project_board",
      ...(pid ? { gamestudio_selected_project_id: pid, [`gamestudio_v3_board_view:${pid}`]: view } : {}),
      gamestudio_project_view: "overview",
      ...(extra.localStorage ?? {}),
    },
    settleMs: 600,
    ...extra,
    ...(extra.localStorage
      ? {
          localStorage: {
            gamestudio_v3_startup: "last_project_board",
            ...(pid ? { gamestudio_selected_project_id: pid, [`gamestudio_v3_board_view:${pid}`]: view } : {}),
            gamestudio_project_view: "overview",
            ...extra.localStorage,
          },
        }
      : {}),
  };
}

export const SCREEN_RECIPES = {
  // P0：头像选择器（P0-B）——真实打开沟通模式成员「更换头像」弹窗
  "core-comm-avatar-picker-modal": (ctx) => {
    const star = ctx.seed?.projects?.["uiv3-star-survivor"] ?? null;
    const pid = star?.id ?? "";
    const devId = star?.members?.dev ?? "";
    return {
      path: "/",
      localStorage: {
        gamestudio_v3_startup: "last_location",
        gamestudio_active_tab: "chat",
        gamestudio_project_view: "comm",
        ...(pid
          ? {
              gamestudio_selected_project_id: pid,
              [`gamestudio_v3_comm_sel:${pid}`]: JSON.stringify({ kind: "supervisor" }),
            }
          : {}),
      },
      ready: devId ? `[data-testid="comm-member-more-${devId}"]` : '[data-testid="comm-sidebar"]',
      steps: devId
        ? [
            { click: `[data-testid="comm-member-more-${devId}"]` },
            { waitFor: '[data-testid="member-menu-avatar"]' },
            { click: '[data-testid="member-menu-avatar"]' },
            { waitFor: '[data-testid="avatar-picker-modal"]' },
            { sleep: 350 },
          ]
        : [{ sleep: 300 }],
      geometry: false,
      settleMs: 500,
    };
  },
  // P1：全局总览 6 屏
  "core-global-overview-all": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview", gamestudio_v3_global_filter: "all" },
    ready: '[data-testid="global-overview-view"]',
    steps: [{ waitFor: '[data-testid="global-overview-kpis"]' }, { sleep: 300 }],
    settleMs: 600,
  },
  "core-global-overview-attention": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview", gamestudio_v3_global_filter: "attention" },
    ready: '[data-testid="global-overview-view"]',
    steps: [{ waitFor: '[data-testid="global-overview-kpis"]' }, { sleep: 300 }],
    settleMs: 600,
  },
  "core-global-overview-running": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview", gamestudio_v3_global_filter: "running" },
    ready: '[data-testid="global-overview-view"]',
    steps: [{ waitFor: '[data-testid="global-overview-kpis"]' }, { sleep: 300 }],
    settleMs: 600,
  },
  "core-global-overview-cross-needs-you": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview", gamestudio_v3_global_filter: "all" },
    ready: '[data-testid="v1-sidebar-search-trigger"]',
    steps: [
      { click: '[data-testid="v1-sidebar-search-trigger"]' },
      { waitFor: '[data-testid="palette-item-global-needs-you"]' },
      { click: '[data-testid="palette-item-global-needs-you"]' },
      { waitFor: '[data-testid="needs-you-queue-pane"]' },
      { sleep: 300 },
    ],
    settleMs: 600,
  },
  "core-global-overview-empty": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview", gamestudio_v3_global_filter: "all" },
    ready: '[data-testid="global-overview-empty"]',
    steps: [{ sleep: 300 }],
    settleMs: 500,
  },
  "core-global-overview-light": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview", gamestudio_v3_global_filter: "all" },
    ready: '[data-testid="global-overview-view"]',
    steps: [{ waitFor: '[data-testid="global-overview-kpis"]' }, { sleep: 300 }],
    settleMs: 600,
  },
  // P5-B：Extended 项目次级页 + 工作室级页面（27 屏）
  "ext-triage-needs-you": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview" },
    ready: '[data-testid="v1-nav-inbox"]',
    steps: [
      { click: '[data-testid="v1-nav-inbox"]' },
      { waitFor: '[data-testid="turn-based-inbox-view"], [data-testid="quick-triage-view"]' },
      { sleep: 400 },
    ],
    settleMs: 600,
  },
  "ext-triage-needs-you-light": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview" },
    ready: '[data-testid="v1-nav-inbox"]',
    steps: [
      { click: '[data-testid="v1-nav-inbox"]' },
      { waitFor: '[data-testid="turn-based-inbox-view"], [data-testid="quick-triage-view"]' },
      { sleep: 400 },
    ],
    settleMs: 600,
  },
  "ext-triage-empty": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview" },
    ready: '[data-testid="v1-nav-inbox"]',
    steps: [
      { click: '[data-testid="v1-nav-inbox"]' },
      { waitFor: '[data-testid="turn-based-inbox-view"], [data-testid="col2-inbox-panel"]' },
      { click: '[data-testid="project-switcher-trigger"]' },
      { waitFor: '[data-testid="project-switcher-popover"]' },
      { key: "Escape" },
      { sleep: 250 },
    ],
    settleMs: 500,
  },
  "ext-global-inbox": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview" },
    ready: '[data-testid="v1-nav-inbox"]',
    steps: [
      { click: '[data-testid="v1-nav-inbox"]' },
      { waitFor: '[data-testid="turn-based-inbox-view"], [data-testid="col2-inbox-panel"]' },
      { sleep: 350 },
    ],
    settleMs: 600,
  },
  "ext-wiki-list": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "knowledge",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="project-knowledge-base-view"]',
    steps: [{ sleep: 400 }],
    settleMs: 600,
  }),
  "ext-wiki-doc": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "knowledge",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="project-knowledge-base-view"]',
    steps: [
      {
        eval: `(() => {
          const item = document.querySelector('[data-testid="col2-docs-wiki-item"][data-path*="ecs-performance-budget"]');
          if (!item) {
            const toggle = document.querySelector('[data-testid="col2-docs-group-architecture-toggle"]');
            if (toggle && toggle.getAttribute("aria-expanded") !== "true") toggle.click();
          }
        })()`,
      },
      { waitFor: '[data-testid="col2-docs-wiki-item"][data-path*="ecs-performance-budget"], [data-testid="kb-doc-item"][data-path*="ecs-performance-budget"]', timeoutMs: 8000 },
      { click: '[data-testid="col2-docs-wiki-item"][data-path*="ecs-performance-budget"], [data-testid="kb-doc-item"][data-path*="ecs-performance-budget"]' },
      { sleep: 450 },
    ],
    settleMs: 600,
  }),
  "ext-wiki-doc-light": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "knowledge",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="project-knowledge-base-view"]',
    steps: [
      { waitFor: '[data-testid="col2-docs-wiki-item"], [data-testid="kb-doc-item"]', timeoutMs: 8000 },
      { click: '[data-testid="col2-docs-wiki-item"], [data-testid="kb-doc-item"]' },
      { sleep: 450 },
    ],
    settleMs: 600,
  }),
  "ext-wiki-empty": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "knowledge",
      ...(ctx.projectIdBySlug["uiv3-tide-workshop"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-tide-workshop"] }
        : {}),
    },
    ready: '[data-testid="project-knowledge-base-view"]',
    steps: [{ sleep: 400 }],
    settleMs: 600,
  }),
  "ext-wiki-structure-check": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "team",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="col2-team-project-settings"]',
    steps: [
      { click: '[data-testid="col2-team-project-settings"]' },
      { waitFor: '[data-testid="project-settings-structure-section"], [data-testid="wiki-structure-panel"]' },
      { sleep: 350 },
    ],
    settleMs: 600,
  }),
  "ext-reports-list": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "reports",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="project-task-reports-view"]',
    steps: [{ sleep: 400 }],
    settleMs: 600,
  }),
  "ext-report-detail": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "reports",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="project-task-reports-view"]',
    steps: [
      { waitFor: '[data-testid="col2-docs-report-item"][data-task-id="uiv3-rep-combat-m2"], [data-testid="task-report-item"][data-task-id="uiv3-rep-combat-m2"]', timeoutMs: 8000 },
      { click: '[data-testid="col2-docs-report-item"][data-task-id="uiv3-rep-combat-m2"], [data-testid="task-report-item"][data-task-id="uiv3-rep-combat-m2"]' },
      { waitFor: '[data-testid="task-report-detail-view"]', timeoutMs: 8000 },
      { sleep: 400 },
    ],
    settleMs: 600,
  }),
  "ext-report-detail-light": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "reports",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="project-task-reports-view"]',
    steps: [
      { waitFor: '[data-testid="col2-docs-report-item"][data-task-id="uiv3-rep-combat-m2"], [data-testid="task-report-item"][data-task-id="uiv3-rep-combat-m2"]', timeoutMs: 8000 },
      { click: '[data-testid="col2-docs-report-item"][data-task-id="uiv3-rep-combat-m2"], [data-testid="task-report-item"][data-task-id="uiv3-rep-combat-m2"]' },
      { waitFor: '[data-testid="task-report-detail-view"]', timeoutMs: 8000 },
      { sleep: 400 },
    ],
    settleMs: 600,
  }),
  "ext-report-annotations": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "reports",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="project-task-reports-view"]',
    steps: [
      { waitFor: '[data-testid="col2-docs-report-item"][data-task-id="uiv3-rep-combat-m2"], [data-testid="task-report-item"][data-task-id="uiv3-rep-combat-m2"]', timeoutMs: 8000 },
      { click: '[data-testid="col2-docs-report-item"][data-task-id="uiv3-rep-combat-m2"], [data-testid="task-report-item"][data-task-id="uiv3-rep-combat-m2"]' },
      { waitFor: '[data-testid="task-report-annotations-toggle"]', timeoutMs: 8000 },
      { click: '[data-testid="task-report-annotations-toggle"]' },
      { waitFor: '[data-testid="task-report-annotations-sidebar"]', timeoutMs: 8000 },
      { sleep: 400 },
    ],
    settleMs: 600,
  }),
  "ext-reports-empty-error": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "reports",
      ...(ctx.projectIdBySlug["uiv3-tide-workshop"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-tide-workshop"] }
        : {}),
    },
    ready: '[data-testid="project-task-reports-view"]',
    steps: [{ sleep: 400 }],
    settleMs: 600,
  }),
  "ext-project-capabilities": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "skills",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="project-capabilities-view"]',
    steps: [{ sleep: 400 }],
    settleMs: 600,
  }),
  "ext-project-team": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "team",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="project-team-panel"]',
    steps: [{ sleep: 450 }],
    settleMs: 600,
  }),
  "ext-project-org-graph": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "team",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="col2-team-view-org_graph"], [data-testid="team-tab-org-graph"]',
    steps: [
      { click: '[data-testid="col2-team-view-org_graph"], [data-testid="team-tab-org-graph"]' },
      { waitFor: '[data-testid="org-graph-panel"]' },
      { sleep: 400 },
    ],
    settleMs: 600,
  }),
  "ext-project-turns-cost": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "team",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="col2-team-view-costs"], [data-testid="team-tab-costs"]',
    steps: [
      { click: '[data-testid="col2-team-view-costs"], [data-testid="team-tab-costs"]' },
      { waitFor: '[data-testid="turns-cost-trend-panel"]' },
      { sleep: 450 },
    ],
    settleMs: 600,
  }),
  "ext-project-create-new": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview" },
    ready: '[data-testid="project-switcher-trigger"]',
    steps: [
      { click: '[data-testid="project-switcher-trigger"]' },
      { waitFor: '[data-testid="project-switcher-create-project"]' },
      { click: '[data-testid="project-switcher-create-project"]' },
      { waitFor: '[data-testid="create-project-tab-idea"]' },
      { sleep: 300 },
    ],
    settleMs: 500,
  },
  "ext-project-import-error": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview" },
    ready: '[data-testid="project-switcher-trigger"]',
    steps: [
      { click: '[data-testid="project-switcher-trigger"]' },
      { waitFor: '[data-testid="project-switcher-create-project"]' },
      { click: '[data-testid="project-switcher-create-project"]' },
      { waitFor: '[data-testid="create-project-tab-import"]' },
      { click: '[data-testid="create-project-tab-import"]' },
      {
        eval: `(() => {
          const inp = document.querySelector('input[placeholder*="MyUnityGame"]');
          if (inp) {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
            setter.call(inp, "/Volumes/FData/nonexistent-uiv3-qa-path");
            inp.dispatchEvent(new Event("input", { bubbles: true }));
            inp.dispatchEvent(new Event("change", { bubbles: true }));
          }
        })()`,
      },
      { sleep: 150 },
      { click: '[data-testid="import-preview-structure-btn"]' },
      { waitFor: '[data-testid="import-path-error-state"]' },
      { sleep: 250 },
    ],
    settleMs: 500,
  },
  "ext-global-dispatch": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "last_location", gamestudio_active_tab: "global_chat" },
    ready: '[data-testid="studio-global-dispatcher-chat"]',
    steps: [{ sleep: 400 }],
    settleMs: 600,
  },
  "ext-global-dispatch-light": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "last_location", gamestudio_active_tab: "global_chat" },
    ready: '[data-testid="studio-global-dispatcher-chat"]',
    steps: [{ sleep: 400 }],
    settleMs: 600,
  },
  "ext-global-workflows": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview" },
    ready: '[data-testid="col2-studio-tool-workflows"]',
    steps: [
      { click: '[data-testid="col2-studio-tool-workflows"]' },
      { waitFor: '[data-testid="workflows-view"]' },
      { sleep: 400 },
    ],
    settleMs: 600,
  },
  "ext-global-workflow-launch": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview" },
    ready: '[data-testid="col2-studio-tool-workflows"]',
    steps: [
      { click: '[data-testid="col2-studio-tool-workflows"]' },
      { waitFor: '[data-testid="workflows-view"]' },
      { click: '[data-testid^="workflow-template-"] button[aria-label="启动工作流"]' },
      { waitFor: '[data-testid="launch-workflow-modal"]' },
      { waitFor: '[data-testid="workflow-launch-submit-btn"]' },
      { click: '[data-testid="workflow-launch-submit-btn"]' },
      { waitFor: '[data-testid="workflow-launch-validation-error"]' },
      { sleep: 250 },
    ],
    settleMs: 500,
  },
  "ext-global-creator-studio": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview" },
    ready: '[data-testid="col2-studio-tool-studio"]',
    steps: [
      { click: '[data-testid="col2-studio-tool-studio"]' },
      { waitFor: '[data-testid="game-creator-studio"]' },
      { sleep: 450 },
    ],
    settleMs: 600,
  },
  "ext-global-nodes": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview" },
    ready: '[data-testid="col2-studio-tool-nodes"]',
    steps: [
      { click: '[data-testid="col2-studio-tool-nodes"]' },
      { waitFor: '[data-testid="nodes-governance-view"]' },
      { sleep: 400 },
    ],
    settleMs: 600,
  },
  // P3：沟通模式 12 屏
  ...(() => {
    const starInfo = (ctx) => ctx.seed?.projects?.["uiv3-star-survivor"] ?? null;
    const mistInfo = (ctx) => ctx.seed?.projects?.["uiv3-mist-detective"] ?? null;
    const commBaseStorage = (projectId, sel, prefs) => ({
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_selected_project_id: projectId,
      gamestudio_project_view: "comm",
      ...(sel ? { [`gamestudio_v3_comm_sel:${projectId}`]: JSON.stringify(sel) } : {}),
      ...(prefs ? { [`gamestudio_v3_comm_prefs:${projectId}`]: JSON.stringify(prefs) } : {}),
    });
    const findThreadId = (proj, kind, titlePart) => {
      const threads = proj?.threads ?? [];
      return (
        threads.find((t) => t.kind === kind && (!titlePart || (t.title ?? "").includes(titlePart)))?.id ??
        threads.find((t) => t.kind === kind)?.id ??
        null
      );
    };
    return {
      "core-comm-supervisor-report-dark": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        return {
          path: "/",
          localStorage: commBaseStorage(pid, { kind: "supervisor" }),
          ready: '[data-testid="supervisor-report-view"]',
          steps: [{ waitFor: '[data-testid="col2-chat-panel"], [data-testid="desktop-sidebar"][data-v2-sidebar="true"]' }, { sleep: 400 }],
          settleMs: 700,
        };
      },
      "core-comm-supervisor-report-light": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        return {
          path: "/",
          localStorage: commBaseStorage(pid, { kind: "supervisor" }),
          ready: '[data-testid="supervisor-report-view"]',
          steps: [{ waitFor: '[data-testid="col2-chat-panel"], [data-testid="desktop-sidebar"][data-v2-sidebar="true"]' }, { sleep: 400 }],
          settleMs: 700,
        };
      },
      "core-comm-groups-empty": (ctx) => {
        const mist = mistInfo(ctx);
        const pid = mist?.id ?? "";
        return {
          path: "/",
          localStorage: commBaseStorage(pid, { kind: "group", threadId: "__empty__" }),
          ready: '[data-testid="comm-group-empty-state"]',
          steps: [{ waitFor: '[data-testid="col2-chat-panel"], [data-testid="desktop-sidebar"][data-v2-sidebar="true"]' }, { sleep: 300 }],
          settleMs: 600,
        };
      },
      "core-comm-create-group-modal": (ctx) => {
        const mist = mistInfo(ctx);
        const pid = mist?.id ?? "";
        return {
          path: "/",
          localStorage: commBaseStorage(pid, { kind: "group", threadId: "__empty__" }),
          ready: '[data-testid="v1-sessions-create-group"]',
          steps: [
            { click: '[data-testid="v1-sessions-create-group"]' },
            { waitFor: '[data-testid="create-group-modal"]' },
            { sleep: 250 },
          ],
          settleMs: 500,
        };
      },
      "core-comm-group-chat-active": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        const grpId = findThreadId(star, "channel");
        return {
          path: "/",
          localStorage: commBaseStorage(pid, grpId ? { kind: "group", threadId: grpId } : { kind: "supervisor" }),
          ready: '[data-testid="group-chat-view"]',
          steps: [
            { waitFor: '[data-testid="group-open-thread-dock-btn"]' },
            { click: '[data-testid="group-open-thread-dock-btn"]' },
            { waitFor: '[data-testid="thread-replies-pane"]' },
            { sleep: 400 },
          ],
          settleMs: 700,
        };
      },
      "core-comm-dm-list-sessions": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        const devId = star?.members?.dev ?? "";
        const dmId = findThreadId(star, "dm", "压测");
        return {
          path: "/",
          localStorage: commBaseStorage(
            pid,
            devId ? { kind: "member", memberId: devId, ...(dmId ? { threadId: dmId } : {}) } : { kind: "supervisor" },
            devId ? { [devId]: { expanded: true } } : undefined,
          ),
          ready: '[data-testid="member-chat-view"]',
          steps: [{ waitFor: '[data-testid="col2-chat-panel"], [data-testid="desktop-sidebar"][data-v2-sidebar="true"]' }, { sleep: 350 }],
          settleMs: 700,
        };
      },
      "core-comm-dm-chat-light": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        const devId = star?.members?.dev ?? "";
        const dmId = findThreadId(star, "dm", "压测");
        return {
          path: "/",
          localStorage: commBaseStorage(
            pid,
            devId ? { kind: "member", memberId: devId, ...(dmId ? { threadId: dmId } : {}) } : { kind: "supervisor" },
            devId ? { [devId]: { expanded: true } } : undefined,
          ),
          ready: '[data-testid="member-chat-view"]',
          steps: [{ waitFor: '[data-testid="col2-chat-panel"], [data-testid="desktop-sidebar"][data-v2-sidebar="true"]' }, { sleep: 350 }],
          settleMs: 700,
        };
      },
      "core-comm-bot-context-menu": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        const devId = star?.members?.dev ?? "";
        return {
          path: "/",
          localStorage: commBaseStorage(
            pid,
            devId ? { kind: "member", memberId: devId } : { kind: "supervisor" },
          ),
          ready: '[data-testid="col2-chat-panel"], [data-testid="desktop-sidebar"][data-v2-sidebar="true"]',
          steps: [
            ...(devId ? [{ waitFor: `[data-testid="comm-member-more-${devId}"], [data-testid="v1-nav-bot-${devId}"]`, timeoutMs: 8000 }] : []),
            { sleep: 250 },
          ],
          settleMs: 500,
        };
      },
      "core-comm-bot-profile-persona": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        const devId = star?.members?.dev ?? "";
        return {
          path: "/",
          localStorage: {
            gamestudio_v3_startup: "last_location",
            gamestudio_active_tab: "chat",
            gamestudio_project_view: "team",
            ...(pid ? { gamestudio_selected_project_id: pid } : {}),
          },
          ready: '[data-testid="project-team-panel"]',
          steps: [
            { waitFor: `[data-testid="member-open-profile-${devId}"]` },
            { click: `[data-testid="member-open-profile-${devId}"]` },
            { waitFor: '[data-testid="member-profile-right-dock-pane"]' },
            { waitFor: '[data-testid="profile-tab-profile"]' },
            { sleep: 500 },
          ],
          settleMs: 700,
        };
      },
      "core-comm-bot-profile-memory": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        const devId = star?.members?.dev ?? "";
        return {
          path: "/",
          localStorage: {
            gamestudio_v3_startup: "last_location",
            gamestudio_active_tab: "chat",
            gamestudio_project_view: "team",
            ...(pid ? { gamestudio_selected_project_id: pid } : {}),
          },
          ready: '[data-testid="project-team-panel"]',
          steps: [
            { waitFor: `[data-testid="member-open-profile-${devId}"]` },
            { click: `[data-testid="member-open-profile-${devId}"]` },
            { waitFor: '[data-testid="member-profile-right-dock-pane"]' },
            { click: '[data-testid="profile-tab-memory"]' },
            { waitFor: '[data-testid="member-memory-panel"]' },
            { sleep: 500 },
          ],
          settleMs: 700,
        };
      },
      "core-comm-bot-profile-model-budget": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        const devId = star?.members?.dev ?? "";
        return {
          path: "/",
          localStorage: {
            gamestudio_v3_startup: "last_location",
            gamestudio_active_tab: "chat",
            gamestudio_project_view: "team",
            ...(pid ? { gamestudio_selected_project_id: pid } : {}),
          },
          ready: '[data-testid="project-team-panel"]',
          steps: [
            { waitFor: `[data-testid="member-open-profile-${devId}"]` },
            { click: `[data-testid="member-open-profile-${devId}"]` },
            { waitFor: '[data-testid="member-profile-right-dock-pane"]' },
            { click: '[data-testid="profile-tab-config"]' },
            { waitFor: '[data-testid="profile-config-save-btn"]' },
            { sleep: 500 },
          ],
          settleMs: 700,
        };
      },
      "core-comm-add-member-modal": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        return {
          path: "/",
          localStorage: {
            gamestudio_v3_startup: "last_location",
            gamestudio_active_tab: "chat",
            gamestudio_project_view: "team",
            ...(pid ? { gamestudio_selected_project_id: pid } : {}),
          },
          ready: '[data-testid="team-open-add-member-btn"]',
          steps: [
            { click: '[data-testid="team-open-add-member-btn"]' },
            { waitFor: '[data-testid="add-member-modal"]' },
            { sleep: 400 },
          ],
          settleMs: 600,
        };
      },
      // P6-A：Extended 桌面右侧查看器 + 弹层/通知/确认/恢复/灯箱（31 屏）
      "ext-dock-browser": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="v1-sidebar-search-trigger"]',
        steps: [
          { click: '[data-testid="v1-sidebar-search-trigger"]' },
          { waitFor: '[data-testid="palette-item-dock-browser"]' },
          { click: '[data-testid="palette-item-dock-browser"]' },
          { waitFor: '[data-testid="browser-toolbar"], [data-testid="browser-workspace"]', timeoutMs: 8000 },
          { sleep: 400 },
        ],
        settleMs: 500,
      },
      "ext-dock-browser-import": {
        path: "/?uiv3_p6a_gallery=ext-dock-browser-import",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-browser-error": {
        path: "/?uiv3_p6a_gallery=ext-dock-browser-error",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-preview-start": (ctx) => ({
        path: "/",
        localStorage: {
          gamestudio_v3_startup: "last_project_board",
          gamestudio_active_tab: "chat",
          gamestudio_project_view: "overview",
          ...(ctx.projectIdBySlug["uiv3-star-survivor"]
            ? {
                gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"],
                [`gamestudio_v3_board_view:${ctx.projectIdBySlug["uiv3-star-survivor"]}`]: "overview",
              }
            : {}),
        },
        ready: '[data-testid="header-tool-dock-toggle"], [data-testid="v1-nav-preview"]',
        steps: [
          { click: '[data-testid="header-tool-dock-toggle"]' },
          { waitFor: '[data-testid="right-dock-tool-rail-preview"]', timeoutMs: 8000 },
          { click: '[data-testid="right-dock-tool-rail-preview"]' },
          { waitFor: '[data-testid="right-dock-game-preview-pane"]', timeoutMs: 8000 },
          { waitFor: '[data-testid="preview-idle-start-screen"], [data-testid="project-preview-view"]', timeoutMs: 8000 },
          { sleep: 400 },
        ],
        settleMs: 500,
      }),
      "ext-dock-preview-live": {
        path: "/?uiv3_p6a_gallery=ext-dock-preview-live",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-preview-live-light": {
        path: "/?uiv3_p6a_gallery=ext-dock-preview-live-light",
        geometry: false,
        settleMs: 400,
      },
      "ext-preview-fullscreen-device": {
        path: "/?uiv3_p6a_gallery=ext-preview-fullscreen-device",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-preview-error": {
        path: "/?uiv3_p6a_gallery=ext-dock-preview-error",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-image-viewer": {
        path: "/?uiv3_p6a_gallery=ext-dock-image-viewer",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-file-diff": {
        path: "/?uiv3_p6a_gallery=ext-dock-file-diff",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-worker-session": {
        path: "/?uiv3_p6a_gallery=ext-dock-worker-session",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-trace": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "last_location", gamestudio_active_tab: "chat", gamestudio_project_view: "comm" },
        ready: '[data-testid="supervisor-open-overview-dock"]',
        steps: [
          { click: '[data-testid="supervisor-open-overview-dock"]' },
          { waitFor: '[data-testid="execution-inspector-drawer"]' },
          { click: '[data-testid="right-dock-more-menu-trigger"]' },
          { waitFor: '[role="menuitem"]' },
          { sleep: 350 },
        ],
        settleMs: 500,
      },
      "ext-dock-task-report": {
        path: "/?uiv3_p6a_gallery=ext-dock-task-report",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-dag-task": {
        path: "/?uiv3_p6a_gallery=ext-dock-dag-task",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-bot-turn-replay": {
        path: "/?uiv3_p6a_gallery=ext-dock-bot-turn-replay",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-capability-run": {
        path: "/?uiv3_p6a_gallery=ext-dock-capability-run",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-project-overview": (ctx) => ({
        path: "/",
        localStorage: {
          gamestudio_v3_startup: "last_location",
          gamestudio_active_tab: "chat",
          gamestudio_project_view: "comm",
          ...(ctx.projectIdBySlug["uiv3-star-survivor"]
            ? {
                gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"],
                [`gamestudio_v3_comm_sel:${ctx.projectIdBySlug["uiv3-star-survivor"]}`]: JSON.stringify({ kind: "supervisor" }),
              }
            : {}),
        },
        ready: '[data-testid="supervisor-open-overview-dock"]',
        steps: [
          { click: '[data-testid="supervisor-open-overview-dock"]' },
          { waitFor: '[data-testid="execution-inspector-drawer"]' },
          { sleep: 350 },
        ],
        settleMs: 500,
      }),
      "ext-dock-connectors": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="v1-sidebar-search-trigger"]',
        steps: [
          { click: '[data-testid="v1-sidebar-search-trigger"]' },
          { waitFor: '[data-testid="palette-item-dock-connectors"]' },
          { click: '[data-testid="palette-item-dock-connectors"]' },
          { waitFor: '[data-testid="right-dock-connectors-pane"]' },
          { sleep: 350 },
        ],
        settleMs: 500,
      },
      "ext-dock-creative-plan": {
        path: "/?uiv3_p6a_gallery=ext-dock-creative-plan",
        geometry: false,
        settleMs: 400,
      },
      "ext-dock-multitab-wide": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="v1-sidebar-search-trigger"]',
        steps: [
          { click: '[data-testid="v1-sidebar-search-trigger"]' },
          { waitFor: '[data-testid="palette-item-global-needs-you"]' },
          { click: '[data-testid="palette-item-global-needs-you"]' },
          { click: '[data-testid="v1-sidebar-search-trigger"]' },
          { waitFor: '[data-testid="palette-item-dock-connectors"]' },
          { click: '[data-testid="palette-item-dock-connectors"]' },
          { waitFor: '[data-testid="right-dock-tool-rail-preview"]' },
          { click: '[data-testid="right-dock-tool-rail-preview"]' },
          { waitFor: '[data-testid="right-dock-tool-rail-browser"]' },
          { click: '[data-testid="right-dock-tool-rail-browser"]' },
          { waitFor: '[data-testid="right-dock-tab-overflow-trigger"], [data-testid="right-dock-wide-toggle"]' },
          { sleep: 250 },
        ],
        settleMs: 500,
      },
      "ext-dock-empty": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="global-overview-kpis"]',
        steps: [
          { sleep: 250 },
          { eval: 'window.dispatchEvent(new CustomEvent("gs:v3-open-empty-dock"))' },
          { waitFor: '[data-testid="right-dock-empty"]' },
          { sleep: 250 },
        ],
        settleMs: 500,
      },
      "ext-popover-quota": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="subscription-quota-trigger"]',
        steps: [
          { click: '[data-testid="subscription-quota-trigger"]' },
          { sleep: 300 },
        ],
        settleMs: 500,
      },
      "ext-popover-model-selector": {
        path: "/?uiv3_p6a_gallery=ext-popover-model-selector",
        geometry: false,
        ready: '[data-testid="worker-model-switcher-trigger"]',
        steps: [
          { click: '[data-testid="worker-model-switcher-trigger"]' },
          { sleep: 250 },
        ],
        settleMs: 400,
      },
      "ext-command-palette": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="v1-sidebar-search-trigger"]',
        steps: [
          { click: '[data-testid="v1-sidebar-search-trigger"]' },
          { waitFor: '[data-testid="command-palette-dialog"]' },
          {
            eval: `(() => {
              const el = document.querySelector('[data-testid="command-palette-input"]');
              if (!el) return false;
              const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
              setter?.call(el, "M2");
              el.dispatchEvent(new Event("input", { bubbles: true }));
              return true;
            })()`,
          },
          { waitFor: '[data-testid^="palette-item-search-"]', timeoutMs: 8000 },
          { sleep: 250 },
        ],
        settleMs: 500,
      },
      "ext-toasts-notifications": {
        path: "/?uiv3_p6a_gallery=ext-toasts-notifications",
        geometry: false,
        settleMs: 450,
      },
      "ext-toasts-notifications-light": {
        path: "/?uiv3_p6a_gallery=ext-toasts-notifications-light",
        geometry: false,
        settleMs: 450,
      },
      "ext-confirm-delete": (ctx) => ({
        path: "/",
        localStorage: {
          gamestudio_v3_startup: "last_location",
          gamestudio_active_tab: "chat",
          gamestudio_project_view: "knowledge",
          ...(ctx.projectIdBySlug["uiv3-star-survivor"]
            ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
            : {}),
        },
        ready: '[data-testid="project-sidebar-menu-trigger"]',
        steps: [
          { click: '[data-testid="project-sidebar-menu-trigger"]' },
          { click: '[data-testid="project-sidebar-delete-action"]' },
          { waitFor: '[data-testid="delete-project-confirm-dialog"]' },
          { sleep: 250 },
        ],
        settleMs: 500,
      }),
      "ext-recovery-stale-server": {
        path: "/?uiv3_p6a_gallery=ext-recovery-stale-server",
        geometry: false,
        settleMs: 400,
      },
      "ext-media-lightbox": {
        path: "/?uiv3_p6a_gallery=ext-media-lightbox",
        geometry: false,
        settleMs: 400,
      },
      "ext-slash-capability-palette": {
        path: "/?uiv3_p6a_gallery=ext-slash-capability-palette",
        geometry: false,
        settleMs: 400,
      },
      "ext-quote-context-menu": {
        path: "/?uiv3_p6a_gallery=ext-quote-context-menu",
        geometry: false,
        settleMs: 400,
      },
    };
  })(),
  // P5-A：登录 / 首次引导 / 设置中心（补齐 ext-auth-server-error 与 ext-settings-error-loading dev-only gallery recipe）
  "ext-auth-server-error": {
    path: "/?uiv3_p6a_gallery=ext-auth-server-error",
    authenticated: false,
    ready: '[data-testid="login-server-error-diagnostics"]',
    geometry: false,
    settleMs: 450,
  },
  "ext-settings-error-loading": {
    path: "/?uiv3_p6a_gallery=ext-settings-error-loading",
    ready: '[data-testid="settings-loading-skeleton"]',
    geometry: false,
    settleMs: 450,
  },
  ...(() => {
    const patchOnboarding = async ({ baseUrl, sessionValue }, body) => {
      if (!sessionValue) return;
      await fetch(new URL("/api/onboarding", baseUrl).href, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `studio_session=${sessionValue}`,
        },
        body: JSON.stringify(body),
      }).catch(() => {});
    };
    const closeOnboarding = (ctx) =>
      patchOnboarding(ctx, { action: "complete", currentStep: "finish" });
    const reopenStep = (stepId) => (ctx) =>
      patchOnboarding(ctx, { action: "reopen", currentStep: stepId });
    const openSettingsSteps = (sectionId, extra = []) => [
      { waitFor: '[data-testid="account-menu-trigger"]' },
      { click: '[data-testid="account-menu-trigger"]' },
      { waitFor: '[data-testid="nav-settings"]' },
      { click: '[data-testid="nav-settings"]' },
      { waitFor: '[data-testid="studio-settings-view"]' },
      { click: `[data-testid="settings-nav-${sectionId}"]` },
      { sleep: 350 },
      ...extra,
    ];
    const authBase = {
      path: "/",
      authenticated: false,
      ready: '[data-testid="login-view"]',
      geometry: false,
      settleMs: 500,
    };
    const onboardingBase = (stepId, extra = []) => ({
      path: "/",
      beforeCapture: reopenStep(stepId),
      afterCapture: closeOnboarding,
      ready: '[data-testid="onboarding-wizard"]',
      steps: [{ waitFor: `[data-testid="onboarding-step-${stepId}"]` }, { sleep: 250 }, ...extra],
      geometry: false,
      settleMs: 500,
    });
    const settingsBase = (sectionId, extra = []) => ({
      path: "/",
      beforeCapture: closeOnboarding,
      ready: '[data-testid="account-menu-trigger"]',
      steps: openSettingsSteps(sectionId, extra),
      settleMs: 600,
    });
    return {
      // Auth (4)
      "ext-auth-login-dark": authBase,
      "ext-auth-login-light": authBase,
      "ext-auth-login-pairing": {
        ...authBase,
        steps: [
          { click: '[data-testid="login-mode-pairing"]' },
          { waitFor: '[data-testid="lan-auto-discovery-card"]' },
          { waitFor: '[data-testid="login-pairing-qr-section"]' },
          { sleep: 400 },
        ],
      },
      "ext-auth-login-relay": {
        ...authBase,
        steps: [
          { click: '[data-testid="login-mode-relay"]' },
          { waitFor: '[data-testid="login-relay-url-input"]' },
          { sleep: 300 },
        ],
      },
      // Onboarding (7)
      "ext-onboarding-1-welcome": onboardingBase("welcome"),
      "ext-onboarding-2-account": onboardingBase("account"),
      "ext-onboarding-3-runtime": onboardingBase("runtime", [{ sleep: 500 }]),
      "ext-onboarding-4-appearance": onboardingBase("appearance"),
      "ext-onboarding-5-project": onboardingBase("project"),
      "ext-onboarding-6-finish": onboardingBase("finish"),
      "ext-onboarding-skip-confirm": onboardingBase("runtime", [
        { click: '[data-testid="onboarding-skip-button"]' },
        { waitFor: '[data-testid="onboarding-skip-confirm"]' },
      ]),
      // Settings (21)
      "ext-settings-general": settingsBase("general"),
      "ext-settings-appearance-dark": settingsBase("appearance"),
      "ext-settings-appearance-light": settingsBase("appearance"),
      "ext-settings-fonts-picker": settingsBase("appearance", [
        { eval: 'document.getElementById("settings-typography-section")?.scrollIntoView({block:"center"})' },
        { waitFor: '[data-testid="settings-ui-font-select"]' },
        { click: '[data-testid="settings-ui-font-select"]' },
        { waitFor: '[data-testid="settings-ui-font-select-listbox"]' },
        { sleep: 250 },
      ]),
      "ext-settings-models": settingsBase("models"),
      "ext-settings-models-light": settingsBase("models"),
      "ext-settings-dispatch": settingsBase("dispatch"),
      "ext-settings-dispatch-advanced": settingsBase("dispatch", [
        { eval: 'document.getElementById("settings-merge-section")?.scrollIntoView({block:"start"})' },
        { sleep: 250 },
      ]),
      "ext-settings-dispatch-simulator": settingsBase("dispatch", [
        { waitFor: '[data-testid="dispatch-open-simulator-button"]' },
        { click: '[data-testid="dispatch-open-simulator-button"]' },
        { waitFor: '[role="dialog"]' },
        { sleep: 300 },
      ]),
      "ext-settings-automations": settingsBase("dispatch", [
        { eval: 'document.getElementById("settings-org-automations-section")?.scrollIntoView({block:"start"})' },
        { sleep: 400 },
      ]),
      "ext-settings-quotas": settingsBase("quotas"),
      "ext-settings-network": settingsBase("network"),
      "ext-settings-updates": settingsBase("updates"),
      "ext-settings-plugins": settingsBase("plugins"),
      "ext-settings-member-templates": settingsBase("templates", [
        { waitFor: '[data-testid="member-templates-view"]' },
        { sleep: 400 },
      ]),
      "ext-settings-template-editor": settingsBase("templates", [
        { waitFor: '[data-testid="create-member-template-btn"]' },
        { click: '[data-testid="create-member-template-btn"]' },
        { waitFor: '[data-testid="member-template-editor-modal"]' },
        { sleep: 300 },
      ]),
      "ext-settings-account": settingsBase("account"),
      "ext-settings-security-modal": settingsBase("account", [
        { waitFor: '[data-testid="settings-open-account-modal-button"]' },
        { click: '[data-testid="settings-open-account-modal-button"]' },
        { waitFor: '[data-testid="account-security-modal"]' },
        { sleep: 300 },
      ]),
      "ext-settings-studio-members": settingsBase("studio_members", [
        { waitFor: '[data-testid="studio-members-panel"]' },
        { sleep: 400 },
      ]),
      "ext-settings-external-channels": settingsBase("channels", [
        { waitFor: '[data-testid="org-external-channels-panel"]' },
        { sleep: 400 },
      ]),
      "ext-settings-search": settingsBase("general", [
        { waitFor: '[data-testid="settings-search-input"]' },
        {
          eval: `(() => {
            const el = document.querySelector('[data-testid="settings-search-input"]');
            if (!el) return;
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
            setter.call(el, '模型');
            el.dispatchEvent(new Event('input', { bubbles: true }));
          })()`,
        },
        { waitFor: '[data-testid="settings-search-results"]' },
        { sleep: 250 },
      ]),
    };
  })(),
  // P2：项目看板 11 屏
  "core-board-overview-default": (ctx) =>
    boardRecipe(ctx, "overview", {
      ready: '[data-testid="project-overview-home"]',
      steps: [
        { waitFor: '[data-testid="milestone-summary-card"]' },
        { waitFor: '[data-testid="key-tasks-list"]' },
        { sleep: 300 },
      ],
    }),
  "core-board-overview-light": (ctx) =>
    boardRecipe(ctx, "overview", {
      ready: '[data-testid="project-overview-home"]',
      steps: [
        { waitFor: '[data-testid="milestone-summary-card"]' },
        { waitFor: '[data-testid="key-tasks-list"]' },
        { sleep: 300 },
      ],
    }),
  "core-board-kanban": (ctx) =>
    boardRecipe(ctx, "kanban", {
      ready: '[data-testid="project-task-kanban-board"]',
      steps: [
        { waitFor: '[data-testid="kanban-column-planned"]' },
        { waitFor: '[data-testid="kanban-column-in_progress"]' },
        { sleep: 300 },
      ],
    }),
  "core-board-list": (ctx) =>
    boardRecipe(ctx, "list", {
      ready: '[data-testid="project-task-kanban-board"]',
      steps: [{ waitFor: '[data-testid="board-list-view"]' }, { sleep: 300 }],
    }),
  "core-board-gantt": (ctx) =>
    boardRecipe(ctx, "gantt", {
      ready: '[data-testid="project-task-kanban-board"]',
      steps: [{ waitFor: '[data-testid="board-gantt-view"]' }, { sleep: 400 }],
    }),
  "core-board-dependency": (ctx) =>
    boardRecipe(ctx, "dependency", {
      ready: '[data-testid="project-task-kanban-board"]',
      steps: [
        { waitFor: '[data-testid="board-dependency-view"]' },
        { waitFor: '[data-testid="board-header-filter-trigger"]' },
        { sleep: 300 },
      ],
    }),
  "core-board-filter-search": (ctx) =>
    boardRecipe(ctx, "list", {
      ready: '[data-testid="kanban-search-input"]',
      steps: [
        {
          eval: `(() => {
            const input = document.querySelector('[data-testid="kanban-search-input"]');
            if (!input) return false;
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
            setter?.call(input, "武器");
            input.dispatchEvent(new Event("input", { bubbles: true }));
            return true;
          })()`,
        },
        { waitFor: '[data-testid="search-highlight"]' },
        { waitFor: '[data-testid="board-active-filter-chips"]' },
        { sleep: 300 },
      ],
    }),
  "core-board-empty": (ctx) =>
    boardRecipe(ctx, "overview", {
      path: "/?qaBoardState=empty",
      ready: '[data-testid="project-overview-home"]',
      steps: [
        { waitFor: '[data-testid="board-empty-state"]' },
        { waitFor: '[data-testid="board-empty-ask-director-btn"]' },
        { sleep: 300 },
      ],
    }),
  "core-board-loading": (ctx) =>
    boardRecipe(ctx, "overview", {
      path: "/?qaBoardState=loading",
      ready: '[data-testid="project-overview-home"]',
      steps: [{ waitFor: '[data-testid="board-loading-skeleton"]' }, { sleep: 200 }],
      settleMs: 300,
    }),
  "core-board-create-work-item-modal": (ctx) =>
    boardRecipe(ctx, "overview", {
      ready: '[data-testid="board-header-create-btn"]',
      steps: [
        { waitFor: '[data-testid="milestone-summary-card"]' },
        { click: '[data-testid="board-header-create-btn"]' },
        { waitFor: '[data-testid="work-item-create-modal"]' },
        { sleep: 300 },
      ],
      geometry: false,
    }),
  "core-board-task-detail-dock": (ctx) =>
    boardRecipe(ctx, "overview", {
      ready: '[data-testid="key-tasks-list"]',
      steps: [
        { waitFor: '[data-testid^="key-task-row-"]' },
        { click: '[data-testid^="key-task-row-"]' },
        { waitFor: '[data-testid="work-item-right-dock-pane"]' },
        { waitFor: '[data-testid="work-item-needs-you-card"]' },
        { sleep: 300 },
      ],
    }),
  // P4：移动核心 35 屏（390×844）
  ...(() => {
    const starInfo = (ctx) => ctx.seed?.projects?.["uiv3-star-survivor"] ?? null;
    const mistInfo = (ctx) => ctx.seed?.projects?.["uiv3-mist-detective"] ?? null;
    const findThreadId = (proj, kind, titlePart) => {
      const threads = proj?.threads ?? [];
      return (
        threads.find((t) => t.kind === kind && (!titlePart || (t.title ?? "").includes(titlePart)))?.id ??
        threads.find((t) => t.kind === kind)?.id ??
        null
      );
    };
    const mGlobal = (filter, extra = {}) => ({
      path: "/",
      localStorage: {
        gamestudio_v3_startup: "global_overview",
        gamestudio_v3_global_filter: filter,
        ...(extra.localStorage ?? {}),
      },
      ready: '[data-testid="global-overview-view"]',
      steps: [{ waitFor: '[data-testid="mobile-tab-bar"]' }, { sleep: 350 }, ...(extra.steps ?? [])],
      settleMs: 600,
      ...(extra.geometry === false ? { geometry: false } : {}),
    });
    const mBoard = (ctx, view, extra = {}) => {
      const pid = starInfo(ctx)?.id ?? "";
      return {
        path: extra.path ?? "/",
        localStorage: {
          gamestudio_v3_startup: "last_project_board",
          gamestudio_active_tab: "chat",
          gamestudio_project_view: "overview",
          ...(pid ? { gamestudio_selected_project_id: pid, [`gamestudio_v3_board_view:${pid}`]: view } : {}),
          ...(extra.localStorage ?? {}),
        },
        ready: extra.ready ?? '[data-testid="mobile-project-header"]',
        steps: extra.steps ?? [{ sleep: 400 }],
        settleMs: extra.settleMs ?? 600,
        ...(extra.geometry === false ? { geometry: false } : {}),
      };
    };
    const mComm = (proj, tab, extra = {}) => {
      const pid = proj?.id ?? "";
      return {
        path: `/?qaMobileCommTab=${tab}`,
        localStorage: {
          gamestudio_v3_startup: "last_location",
          gamestudio_active_tab: "chat",
          gamestudio_project_view: "comm",
          ...(pid ? { gamestudio_selected_project_id: pid } : {}),
          ...(extra.localStorage ?? {}),
        },
        ready: extra.ready ?? '[data-testid="mobile-comm-page"]',
        steps: extra.steps ?? [{ sleep: 400 }],
        settleMs: extra.settleMs ?? 600,
        ...(extra.geometry === false ? { geometry: false } : {}),
      };
    };
    return {
      // 全局 (5)
      "core-mobile-global-all": mGlobal("all"),
      "core-mobile-global-attention": mGlobal("attention"),
      "core-mobile-global-running": mGlobal("running"),
      "core-mobile-global-needs-you": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-tab-inbox"]',
        steps: [
          { click: '[data-testid="mobile-tab-inbox"]' },
          { waitFor: '[data-testid="turn-based-inbox-view"]', timeoutMs: 8000 },
          { sleep: 350 },
        ],
        settleMs: 600,
      },
      "core-mobile-global-light": mGlobal("all"),
      // 看板 5 视图 (6)
      "core-mobile-board-overview": (ctx) =>
        mBoard(ctx, "overview", {
          steps: [
            { waitFor: '[data-testid="project-overview-home"]' },
            { waitFor: '[data-testid="milestone-summary-card"]' },
            { sleep: 300 },
          ],
        }),
      "core-mobile-board-overview-light": (ctx) =>
        mBoard(ctx, "overview", {
          steps: [
            { waitFor: '[data-testid="project-overview-home"]' },
            { waitFor: '[data-testid="milestone-summary-card"]' },
            { sleep: 300 },
          ],
        }),
      "core-mobile-board-kanban": (ctx) =>
        mBoard(ctx, "kanban", {
          steps: [
            { waitFor: '[data-testid="project-task-kanban-board"]' },
            { waitFor: '[data-testid="kanban-column-planned"]' },
            { sleep: 300 },
          ],
        }),
      "core-mobile-board-list": (ctx) =>
        mBoard(ctx, "list", {
          steps: [{ waitFor: '[data-testid="board-list-mobile-cards"]' }, { sleep: 300 }],
        }),
      "core-mobile-board-gantt": (ctx) =>
        mBoard(ctx, "gantt", {
          steps: [{ waitFor: '[data-testid="gantt-mobile-agenda"]' }, { sleep: 350 }],
        }),
      "core-mobile-board-dependency": (ctx) =>
        mBoard(ctx, "dependency", {
          steps: [{ waitFor: '[data-testid="board-dependency-mobile-list"]' }, { sleep: 350 }],
        }),
      // 详情 / 新建 / 抽屉 / 额度 (4)
      "core-mobile-task-detail": (ctx) =>
        mBoard(ctx, "overview", {
          steps: [
            { waitFor: '[data-testid^="key-task-row-"]' },
            { click: '[data-testid^="key-task-row-"]' },
            { waitFor: '[data-testid="mobile-hyperlink-sheet"], [data-testid="mobile-work-item-page"]' },
            { waitFor: '[data-testid="work-item-right-dock-pane"]' },
            { sleep: 350 },
          ],
          geometry: false,
        }),
      "core-mobile-more-popover": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-tab-more"]',
        steps: [
          { click: '[data-testid="mobile-tab-more"]' },
          { waitFor: '[data-testid="mobile-more-popover"]' },
          { sleep: 250 },
        ],
        geometry: false,
      },
      "core-mobile-settings-home": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-tab-more"]',
        steps: [
          { click: '[data-testid="mobile-tab-more"]' },
          { waitFor: '[data-testid="mobile-more-popover"]' },
          { click: '[data-testid="mobile-more-item-settings"]' },
          { waitFor: '[data-testid="mobile-settings-home"]' },
          { sleep: 300 },
        ],
        geometry: false,
      },
      "core-mobile-studio-pages": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-tab-more"]',
        steps: [
          { click: '[data-testid="mobile-tab-more"]' },
          { waitFor: '[data-testid="mobile-more-popover"]' },
          { click: '[data-testid="mobile-more-item-studio_pages"]' },
          { waitFor: '[data-testid="mobile-studio-pages-list"]' },
          { sleep: 300 },
        ],
        geometry: false,
      },
      "core-mobile-hyperlink-sheet-stack": (ctx) =>
        mBoard(ctx, "overview", {
          steps: [
            { waitFor: '[data-testid^="key-task-row-"]' },
            { click: '[data-testid^="key-task-row-"]' },
            { waitFor: '[data-testid="mobile-hyperlink-sheet"]' },
            { sleep: 350 },
          ],
          geometry: false,
        }),
      "core-mobile-create-work-item": (ctx) =>
        mBoard(ctx, "overview", {
          steps: [
            { click: '[data-testid="mobile-project-header"] [data-testid="mobile-header-create-work-item"]' },
            { waitFor: '[data-testid="work-item-create-modal"]' },
            { sleep: 300 },
          ],
          geometry: false,
        }),
      "core-mobile-project-switcher": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-project-pill"]',
        steps: [
          { click: '[data-testid="mobile-project-pill"]' },
          { waitFor: '[data-testid="mobile-project-sheet"]' },
          { sleep: 300 },
        ],
        geometry: false,
      },
      "core-mobile-quota-popover": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-tab-more"]',
        steps: [
          { click: '[data-testid="mobile-tab-more"]' },
          { waitFor: '[data-testid="mobile-more-popover"]' },
          { click: '[data-testid="mobile-more-item-settings"]' },
          { waitFor: '[data-testid="mobile-settings-home"]' },
          { click: '[data-testid="mobile-me-quota-card"]' },
          { waitFor: '[data-testid="subscription-quota-popover"]' },
          { sleep: 300 },
        ],
        geometry: false,
      },
      // 沟通 (9)
      "core-mobile-comm-supervisor": (ctx) =>
        mComm(starInfo(ctx), "supervisor", {
          steps: [{ waitFor: '[data-testid="supervisor-report-view"]' }, { sleep: 400 }],
        }),
      "core-mobile-comm-supervisor-light": (ctx) =>
        mComm(starInfo(ctx), "supervisor", {
          steps: [{ waitFor: '[data-testid="supervisor-report-view"]' }, { sleep: 400 }],
        }),
      "core-mobile-comm-groups-empty": (ctx) =>
        mComm(mistInfo(ctx), "groups", {
          steps: [{ waitFor: '[data-testid="comm-group-empty-state"]' }, { sleep: 300 }],
        }),
      "core-mobile-comm-create-group": (ctx) =>
        mComm(mistInfo(ctx), "groups", {
          steps: [
            { waitFor: '[data-testid="comm-empty-create-group-btn"]' },
            { click: '[data-testid="comm-empty-create-group-btn"]' },
            { waitFor: '[data-testid="create-group-modal"]' },
            { sleep: 300 },
          ],
          geometry: false,
        }),
      "core-mobile-comm-group-chat": (ctx) => {
        const star = starInfo(ctx);
        const grpId = findThreadId(star, "channel");
        return mComm(star, "groups", {
          steps: [
            { waitFor: `[data-testid="mobile-comm-page"] [data-testid="comm-group-row-${grpId}"]` },
            { click: `[data-testid="mobile-comm-page"] [data-testid="comm-group-row-${grpId}"]` },
            { waitFor: '[data-testid="group-chat-view"]' },
            { sleep: 400 },
          ],
        });
      },
      "core-mobile-comm-group-thread": (ctx) => {
        const star = starInfo(ctx);
        const grpId = findThreadId(star, "channel");
        return mComm(star, "groups", {
          steps: [
            { waitFor: `[data-testid="mobile-comm-page"] [data-testid="comm-group-row-${grpId}"]` },
            { click: `[data-testid="mobile-comm-page"] [data-testid="comm-group-row-${grpId}"]` },
            { waitFor: '[data-testid="group-open-thread-dock-btn"]' },
            { click: '[data-testid="group-open-thread-dock-btn"]' },
            { waitFor: '[data-testid="thread-replies-pane"]' },
            { sleep: 400 },
          ],
          geometry: false,
        });
      },
      "core-mobile-comm-dm-sessions": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        const devId = star?.members?.dev ?? "";
        return mComm(star, "members", {
          localStorage: devId
            ? { [`gamestudio_v3_comm_prefs:${pid}`]: JSON.stringify({ [devId]: { expanded: true } }) }
            : {},
          steps: [
            { waitFor: '[data-testid="mobile-comm-page"] [data-testid="comm-member-session-list"]' },
            { sleep: 350 },
          ],
        });
      },
      "core-mobile-comm-dm-dark": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        const devId = star?.members?.dev ?? "";
        const dmId = findThreadId(star, "dm", "压测");
        return mComm(star, "members", {
          localStorage: devId
            ? { [`gamestudio_v3_comm_prefs:${pid}`]: JSON.stringify({ [devId]: { expanded: true } }) }
            : {},
          steps: [
            { waitFor: `[data-testid="mobile-comm-page"] [data-testid="comm-session-row-${dmId}"]` },
            { click: `[data-testid="mobile-comm-page"] [data-testid="comm-session-row-${dmId}"]` },
            { waitFor: '[data-testid="member-chat-view"]' },
            { sleep: 400 },
          ],
        });
      },
      "core-mobile-comm-dm-light": (ctx) => {
        const star = starInfo(ctx);
        const pid = star?.id ?? "";
        const devId = star?.members?.dev ?? "";
        const dmId = findThreadId(star, "dm", "压测");
        return mComm(star, "members", {
          localStorage: devId
            ? { [`gamestudio_v3_comm_prefs:${pid}`]: JSON.stringify({ [devId]: { expanded: true } }) }
            : {},
          steps: [
            { waitFor: `[data-testid="mobile-comm-page"] [data-testid="comm-session-row-${dmId}"]` },
            { click: `[data-testid="mobile-comm-page"] [data-testid="comm-session-row-${dmId}"]` },
            { waitFor: '[data-testid="member-chat-view"]' },
            { sleep: 400 },
          ],
        });
      },
      // 成员弹层 (4)
      "core-mobile-bot-context-sheet": (ctx) => {
        const star = starInfo(ctx);
        const artId = star?.members?.art ?? star?.members?.dev ?? "";
        return mComm(star, "members", {
          steps: [
            { waitFor: `[data-testid="mobile-comm-page"] [data-testid="comm-member-more-${artId}"]` },
            { click: `[data-testid="mobile-comm-page"] [data-testid="comm-member-more-${artId}"]` },
            { waitFor: '[role="dialog"]' },
            { sleep: 300 },
          ],
          geometry: false,
        });
      },
      "core-mobile-bot-profile-sheet": (ctx) => {
        const star = starInfo(ctx);
        const devId = star?.members?.dev ?? "";
        return mComm(star, "members", {
          steps: [
            { waitFor: `[data-testid="mobile-comm-page"] [data-testid="comm-member-more-${devId}"]` },
            { click: `[data-testid="mobile-comm-page"] [data-testid="comm-member-more-${devId}"]` },
            { waitFor: '[data-testid="member-menu-profile"]' },
            { click: '[data-testid="member-menu-profile"]' },
            { waitFor: '[data-testid="member-profile-right-dock-pane"]' },
            { sleep: 450 },
          ],
          geometry: false,
        });
      },
      "core-mobile-avatar-picker": (ctx) => {
        const star = starInfo(ctx);
        const devId = star?.members?.dev ?? "";
        return mComm(star, "members", {
          steps: [
            { waitFor: `[data-testid="mobile-comm-page"] [data-testid="comm-member-more-${devId}"]` },
            { click: `[data-testid="mobile-comm-page"] [data-testid="comm-member-more-${devId}"]` },
            { waitFor: '[data-testid="member-menu-avatar"]' },
            { click: '[data-testid="member-menu-avatar"]' },
            { waitFor: '[data-testid="avatar-picker-modal"]' },
            { sleep: 350 },
          ],
          geometry: false,
        });
      },
      "core-mobile-add-member": (ctx) =>
        mComm(starInfo(ctx), "members", {
          steps: [
            { waitFor: '[data-testid="mobile-comm-add-member-btn"]' },
            { click: '[data-testid="mobile-comm-add-member-btn"]' },
            { waitFor: '[data-testid="add-member-modal"]' },
            { sleep: 350 },
          ],
          geometry: false,
        }),
      // 边界态 (3)
      "core-mobile-state-empty": (ctx) =>
        mBoard(ctx, "overview", {
          path: "/?qaBoardState=empty",
          steps: [
            { waitFor: '[data-testid="board-empty-state"]' },
            { sleep: 300 },
          ],
        }),
      "core-mobile-state-loading": (ctx) =>
        mBoard(ctx, "overview", {
          path: "/?qaBoardState=loading",
          steps: [
            { waitFor: '[data-testid="board-loading-skeleton"]' },
            { sleep: 250 },
          ],
          settleMs: 300,
        }),
      "core-mobile-state-error": (ctx) =>
        mBoard(ctx, "overview", {
          path: "/?qaBoardState=error",
          steps: [
            { waitFor: '[data-testid="board-error-state"]' },
            { sleep: 300 },
          ],
        }),
      // 扩展 (4)
      "ext-m-nav-drawer": (ctx) =>
        mBoard(ctx, "overview", {
          steps: [
            { click: '[data-testid="mobile-project-pill"]' },
            { waitFor: '[data-testid="mobile-project-sheet"]' },
            { sleep: 300 },
          ],
          geometry: false,
        }),
      "ext-m-nav-drawer-light": (ctx) =>
        mBoard(ctx, "overview", {
          steps: [
            { click: '[data-testid="mobile-project-pill"]' },
            { waitFor: '[data-testid="mobile-project-sheet"]' },
            { sleep: 300 },
          ],
          geometry: false,
        }),
      "ext-m-quota-sheet": {
        path: "/",
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-tab-more"]',
        steps: [
          { click: '[data-testid="mobile-tab-more"]' },
          { waitFor: '[data-testid="mobile-more-popover"]' },
          { click: '[data-testid="mobile-more-item-settings"]' },
          { waitFor: '[data-testid="studio-settings-view"]' },
          { sleep: 350 },
        ],
        geometry: false,
        settleMs: 500,
      },
      "ext-m-member-actions": (ctx) => {
        const star = starInfo(ctx);
        const devId = star?.members?.dev ?? star?.members?.art ?? "";
        return mComm(star, "members", {
          steps: [
            { waitFor: `[data-testid="mobile-comm-page"] [data-testid="comm-member-more-${devId}"]` },
            { click: `[data-testid="mobile-comm-page"] [data-testid="comm-member-more-${devId}"]` },
            { waitFor: '[role="dialog"]' },
            { sleep: 300 },
          ],
          geometry: false,
        });
      },
    };
  })(),
  // P6-B：Extended 移动端（66 屏，390×844）
  ...(() => {
    const patchOnboarding = async ({ baseUrl, sessionValue }, body) => {
      if (!sessionValue) return;
      await fetch(new URL("/api/onboarding", baseUrl).href, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `studio_session=${sessionValue}`,
        },
        body: JSON.stringify(body),
      }).catch(() => {});
    };
    const closeOnboarding = (ctx) =>
      patchOnboarding(ctx, { action: "complete", currentStep: "finish" });
    const reopenStep = (stepId) => (ctx) =>
      patchOnboarding(ctx, { action: "reopen", currentStep: stepId });
    const mAuth = (extra = []) => ({
      path: "/",
      authenticated: false,
      ready: '[data-testid="login-view"]',
      steps: extra,
      geometry: false,
      settleMs: 500,
    });
    const mOnboarding = (stepId, extra = []) => ({
      path: "/",
      beforeCapture: reopenStep(stepId),
      afterCapture: closeOnboarding,
      ready: '[data-testid="onboarding-wizard"]',
      steps: [{ waitFor: `[data-testid="onboarding-step-${stepId}"]` }, { sleep: 250 }, ...extra],
      geometry: false,
      settleMs: 500,
    });
    const mSettingsHome = {
      path: "/",
      beforeCapture: closeOnboarding,
      localStorage: { gamestudio_v3_startup: "global_overview" },
      ready: '[data-testid="mobile-tab-more"]',
      steps: [
        { click: '[data-testid="mobile-tab-more"]' },
        { waitFor: '[data-testid="mobile-more-popover"]' },
        { click: '[data-testid="mobile-more-item-settings"]' },
        { waitFor: '[data-testid="mobile-settings-home"]' },
        { sleep: 350 },
      ],
      geometry: true,
      settleMs: 500,
    };
    const mSettings = (sectionId, extra = []) => ({
      path: "/",
      beforeCapture: closeOnboarding,
      localStorage: { gamestudio_v3_startup: "global_overview", gamestudio_settings_section: sectionId },
      ready: '[data-testid="mobile-tab-more"]',
      steps: [
        { click: '[data-testid="mobile-tab-more"]' },
        { waitFor: '[data-testid="mobile-more-popover"]' },
        { click: '[data-testid="mobile-more-item-settings"]' },
        { waitFor: '[data-testid="mobile-settings-home"]' },
        { click: `[data-testid="mobile-me-settings-${sectionId}"]` },
        { waitFor: '[data-testid="studio-settings-view"]' },
        { sleep: 400 },
        ...extra,
      ],
      geometry: false,
      settleMs: 600,
    });
    const mProjectView = (ctx, view, ready, extra = []) => {
      const pid = ctx.projectIdBySlug?.["uiv3-star-survivor"];
      return {
        path: "/",
        beforeCapture: closeOnboarding,
        localStorage: {
          gamestudio_v3_startup: "last_location",
          gamestudio_active_tab: "chat",
          gamestudio_project_view: view,
          ...(pid ? { gamestudio_selected_project_id: pid } : {}),
        },
        ready,
        steps: [{ sleep: 400 }, ...extra],
        geometry: false,
        settleMs: 600,
      };
    };
    const mGallery = (id) => ({
      path: `/?uiv3_p6b_gallery=${id}`,
      authenticated: false,
      ready: "#root > *",
      steps: [{ sleep: 350 }],
      geometry: false,
      settleMs: 500,
    });
    return {
      // Login (4)
      "ext-m-login-dark": mAuth(),
      "ext-m-login-light": mAuth(),
      "ext-m-login-pairing": mAuth([
        { click: '[data-testid="login-mode-pairing"]' },
        { waitFor: '[data-testid="login-pairing-qr-section"]' },
        { sleep: 350 },
      ]),
      "ext-m-server-error": mGallery("ext-m-server-error"),
      // Onboarding (7)
      "ext-m-onboarding-welcome": mOnboarding("welcome"),
      "ext-m-onboarding-account": mOnboarding("account"),
      "ext-m-onboarding-runtime": mOnboarding("runtime", [{ sleep: 450 }]),
      "ext-m-onboarding-appearance": mOnboarding("appearance"),
      "ext-m-onboarding-project": mOnboarding("project"),
      "ext-m-onboarding-finish": mOnboarding("finish"),
      "ext-m-onboarding-skip": mOnboarding("runtime", [
        { click: '[data-testid="onboarding-skip-button"]' },
        { waitFor: '[data-testid="onboarding-skip-confirm"]' },
        { sleep: 250 },
      ]),
      // Settings Home (2)
      "ext-m-settings-home": mSettingsHome,
      "ext-m-settings-home-light": mSettingsHome,
      // Settings Categories & Pickers (15)
      "ext-m-settings-general": mSettings("general"),
      "ext-m-settings-appearance": mSettings("appearance"),
      "ext-m-settings-appearance-light": mSettings("appearance"),
      "ext-m-settings-fonts": mSettings("appearance", [
        { eval: 'document.getElementById("settings-typography-section")?.scrollIntoView({block:"center"})' },
        { waitFor: '[data-testid="settings-ui-font-select"]' },
        { click: '[data-testid="settings-ui-font-select"]' },
        { waitFor: '[data-testid="settings-ui-font-select-listbox"]' },
        { sleep: 250 },
      ]),
      "ext-m-settings-models": mSettings("models"),
      "ext-m-settings-dispatch": mSettings("dispatch"),
      "ext-m-settings-quotas": mSettings("quotas"),
      "ext-m-settings-network": mSettings("network"),
      "ext-m-settings-network-light": mSettings("network"),
      "ext-m-settings-updates": mSettings("updates"),
      "ext-m-settings-plugins": mSettings("plugins"),
      "ext-m-settings-account-avatar": {
        ...mSettingsHome,
        steps: [
          { click: '[data-testid="mobile-tab-more"]' },
          { waitFor: '[data-testid="mobile-more-popover"]' },
          { click: '[data-testid="mobile-more-item-settings"]' },
          { waitFor: '[data-testid="mobile-settings-home"]' },
          { click: '[data-testid="mobile-me-settings-account"]' },
          { waitFor: '[data-testid="studio-settings-view"]' },
          { sleep: 350 },
        ],
        geometry: false,
      },
      "ext-m-settings-studio-members": mSettings("studio_members", [
        { waitFor: '[data-testid="studio-members-panel"]' },
        { sleep: 400 },
      ]),
      "ext-m-settings-external-channels": mSettings("channels", [
        { waitFor: '[data-testid="org-external-channels-panel"]' },
        { sleep: 400 },
      ]),
      "ext-m-settings-templates": mSettings("templates", [
        { waitFor: '[data-testid="member-templates-view"]' },
        { sleep: 400 },
      ]),
      // Project Secondary & Studio (20)
      "ext-m-triage": {
        path: "/",
        beforeCapture: closeOnboarding,
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-tab-bar"]',
        steps: [
          { click: '[data-testid="mobile-tab-inbox"]' },
          { waitFor: '[data-testid="turn-based-inbox-view"]' },
          { waitFor: '[data-testid="mobile-needs-you-page"]' },
          { sleep: 400 },
        ],
        geometry: true,
        settleMs: 500,
      },
      "ext-m-triage-light": {
        path: "/",
        beforeCapture: closeOnboarding,
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-tab-bar"]',
        steps: [
          { click: '[data-testid="mobile-tab-inbox"]' },
          { waitFor: '[data-testid="turn-based-inbox-view"]' },
          { waitFor: '[data-testid="mobile-needs-you-page"]' },
          { sleep: 400 },
        ],
        geometry: true,
        settleMs: 500,
      },
      "ext-m-triage-empty": mGallery("ext-m-triage-empty"),
      "ext-m-wiki-list": (ctx) =>
        mProjectView(ctx, "knowledge", '[data-testid="project-knowledge-base-view"]'),
      "ext-m-wiki-doc": (ctx) =>
        mProjectView(ctx, "knowledge", '[data-testid="project-knowledge-base-view"]', [
          { waitFor: '[data-testid="kb-doc-item"]', timeoutMs: 8000 },
          { click: '[data-testid="kb-doc-item"]' },
          { sleep: 450 },
        ]),
      "ext-m-wiki-doc-light": (ctx) =>
        mProjectView(ctx, "knowledge", '[data-testid="project-knowledge-base-view"]', [
          { waitFor: '[data-testid="kb-doc-item"]', timeoutMs: 8000 },
          { click: '[data-testid="kb-doc-item"]' },
          { sleep: 450 },
        ]),
      "ext-m-reports-list": (ctx) =>
        mProjectView(ctx, "reports", '[data-testid="project-task-reports-view"]'),
      "ext-m-report-detail": (ctx) =>
        mProjectView(ctx, "reports", '[data-testid="project-task-reports-view"]', [
          { waitFor: '[data-testid="task-report-item"]', timeoutMs: 8000 },
          { click: '[data-testid="task-report-item"]' },
          { waitFor: '[data-testid="task-report-detail-view"]', timeoutMs: 8000 },
          { sleep: 450 },
        ]),
      "ext-m-report-detail-light": (ctx) =>
        mProjectView(ctx, "reports", '[data-testid="project-task-reports-view"]', [
          { waitFor: '[data-testid="task-report-item"]', timeoutMs: 8000 },
          { click: '[data-testid="task-report-item"]' },
          { waitFor: '[data-testid="task-report-detail-view"]', timeoutMs: 8000 },
          { sleep: 450 },
        ]),
      "ext-m-report-annotation": (ctx) =>
        mProjectView(ctx, "reports", '[data-testid="project-task-reports-view"]', [
          { waitFor: '[data-testid="task-report-item"][data-task-id="uiv3-rep-combat-m2"]', timeoutMs: 8000 },
          { click: '[data-testid="task-report-item"][data-task-id="uiv3-rep-combat-m2"]' },
          { waitFor: '[data-testid="reports-mobile-annotations-btn"]', timeoutMs: 8000 },
          { click: '[data-testid="reports-mobile-annotations-btn"]' },
          { waitFor: '[data-testid="report-annotations-panel"]', timeoutMs: 8000 },
          { sleep: 400 },
        ]),
      "ext-m-capabilities": (ctx) =>
        mProjectView(ctx, "skills", '[data-testid="project-capabilities-view"]'),
      "ext-m-team": (ctx) =>
        mProjectView(ctx, "team", '[data-testid="project-team-panel"]'),
      "ext-m-member-proposals": (ctx) =>
        mProjectView(ctx, "team", '[data-testid="team-tab-proposals"]', [
          { click: '[data-testid="team-tab-proposals"]' },
          { sleep: 400 },
        ]),
      "ext-m-org-graph": (ctx) =>
        mProjectView(ctx, "team", '[data-testid="team-tab-org-graph"]', [
          { click: '[data-testid="team-tab-org-graph"]' },
          { waitFor: '[data-testid="org-graph-panel"]' },
          { sleep: 400 },
        ]),
      "ext-m-turns-cost": (ctx) =>
        mProjectView(ctx, "team", '[data-testid="team-tab-costs"]', [
          { click: '[data-testid="team-tab-costs"]' },
          { waitFor: '[data-testid="turns-cost-trend-panel"]' },
          { sleep: 400 },
        ]),
      "ext-m-create-project": {
        path: "/",
        beforeCapture: closeOnboarding,
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-project-pill"]',
        steps: [
          { click: '[data-testid="mobile-project-pill"]' },
          { waitFor: '[data-testid="mobile-project-sheet-create-project"]' },
          { click: '[data-testid="mobile-project-sheet-create-project"]' },
          { waitFor: '[data-testid="create-project-modal"]' },
          { sleep: 350 },
        ],
        geometry: false,
        settleMs: 500,
      },
      "ext-m-import-project-error": {
        path: "/",
        beforeCapture: closeOnboarding,
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-project-pill"]',
        steps: [
          { click: '[data-testid="mobile-project-pill"]' },
          { waitFor: '[data-testid="mobile-project-sheet-create-project"]' },
          { click: '[data-testid="mobile-project-sheet-create-project"]' },
          { waitFor: '[data-testid="create-project-tab-import"]' },
          { click: '[data-testid="create-project-tab-import"]' },
          {
            eval: `(() => {
              const inp = document.querySelector('input[placeholder*="MyUnityGame"]');
              if (inp) {
                const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
                setter.call(inp, "/Volumes/FData/nonexistent-uiv3-qa-path");
                inp.dispatchEvent(new Event("input", { bubbles: true }));
                inp.dispatchEvent(new Event("change", { bubbles: true }));
              }
            })()`,
          },
          { sleep: 150 },
          { click: '[data-testid="import-preview-structure-btn"]' },
          { waitFor: '[data-testid="import-path-error-state"]' },
          { sleep: 250 },
        ],
        geometry: false,
        settleMs: 500,
      },
      "ext-m-global-dispatch": {
        path: "/",
        beforeCapture: closeOnboarding,
        localStorage: { gamestudio_v3_startup: "last_location", gamestudio_active_tab: "global_chat" },
        ready: '[data-testid="studio-global-dispatcher-chat"]',
        steps: [{ sleep: 400 }],
        geometry: false,
        settleMs: 600,
      },
      "ext-m-global-workspace": {
        path: "/",
        beforeCapture: closeOnboarding,
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-tab-more"]',
        steps: [
          { click: '[data-testid="mobile-tab-more"]' },
          { waitFor: '[data-testid="mobile-more-popover"]' },
          { sleep: 350 },
        ],
        geometry: true,
        settleMs: 500,
      },
      "ext-m-empty-error-states": mGallery("ext-m-empty-error-states"),
      // Viewers & Overlays (18)
      "ext-m-browser": mGallery("ext-m-browser"),
      "ext-m-preview-start": mGallery("ext-m-preview-start"),
      "ext-m-preview-live": mGallery("ext-m-preview-live"),
      "ext-m-preview-live-light": mGallery("ext-m-preview-live-light"),
      "ext-m-preview-error": mGallery("ext-m-preview-error"),
      "ext-m-image-viewer": mGallery("ext-m-image-viewer"),
      "ext-m-file-diff": mGallery("ext-m-file-diff"),
      "ext-m-worker-session": mGallery("ext-m-worker-session"),
      "ext-m-trace": mGallery("ext-m-trace"),
      "ext-m-model-selector": {
        ...mGallery("ext-m-model-selector"),
        ready: '[data-testid="worker-model-switcher-trigger"]',
        steps: [
          { click: '[data-testid="worker-model-switcher-trigger"]' },
          { sleep: 300 },
        ],
      },
      "ext-m-search": {
        path: "/",
        beforeCapture: closeOnboarding,
        localStorage: { gamestudio_v3_startup: "global_overview" },
        ready: '[data-testid="mobile-header-search-btn"]',
        steps: [
          { click: '[data-testid="mobile-header-search-btn"]' },
          { waitFor: '[data-testid="command-palette-dialog"]' },
          {
            eval: `(() => {
              const el = document.querySelector('[data-testid="command-palette-input"]');
              if (!el) return false;
              const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
              setter?.call(el, "M2");
              el.dispatchEvent(new Event("input", { bubbles: true }));
              return true;
            })()`,
          },
          { waitFor: '[data-testid^="palette-item-search-"]', timeoutMs: 8000 },
          { sleep: 250 },
        ],
        geometry: false,
        settleMs: 500,
      },
      "ext-m-update-toast": mGallery("ext-m-update-toast"),
      "ext-m-notifications": mGallery("ext-m-notifications"),
      "ext-m-confirm-delete": mGallery("ext-m-confirm-delete"),
      "ext-m-connection-lost": mGallery("ext-m-connection-lost"),
      "ext-m-slash-palette": mGallery("ext-m-slash-palette"),
      "ext-m-creative-plan": mGallery("ext-m-creative-plan"),
      "ext-m-connectors": mGallery("ext-m-connectors"),
    };
  })(),
  "popover-board-filter": (ctx) =>
    boardRecipe(ctx, "dependency", {
      ready: '[data-testid="board-header-filter-trigger"]',
      steps: [
        { waitFor: '[data-testid="board-dependency-view"]' },
        { click: '[data-testid="board-header-filter-trigger"]' },
        { waitFor: '[data-testid="board-filter-popover"]' },
        { waitFor: '[data-testid="dependency-critical-toggle"]' },
        { sleep: 250 },
      ],
      geometry: false,
    }),
  "popover-wiki-filter": (ctx) => ({
    path: "/",
    localStorage: {
      gamestudio_v3_startup: "last_location",
      gamestudio_active_tab: "chat",
      gamestudio_project_view: "knowledge",
      ...(ctx.projectIdBySlug["uiv3-star-survivor"]
        ? { gamestudio_selected_project_id: ctx.projectIdBySlug["uiv3-star-survivor"] }
        : {}),
    },
    ready: '[data-testid="wiki-filters-toggle"]',
    steps: [
      { click: '[data-testid="wiki-filters-toggle"]' },
      { waitFor: '[data-testid="wiki-filter-popover"]' },
      { sleep: 250 },
    ],
    geometry: false,
    settleMs: 500,
  }),
  "modal-launch-workflow": {
    path: "/",
    localStorage: { gamestudio_v3_startup: "global_overview" },
    ready: '[data-testid="global-studio-tools-trigger"]',
    steps: [
      { click: '[data-testid="global-studio-tools-trigger"]' },
      { waitFor: '[data-testid="global-tool-workflows"]' },
      { click: '[data-testid="global-tool-workflows"]' },
      { waitFor: '[data-testid="workflows-view"]' },
      { click: '[data-testid^="workflow-template-"] button[aria-label="启动工作流"]' },
      { waitFor: '[data-testid="launch-workflow-modal"]' },
      { sleep: 250 },
    ],
    geometry: false,
    settleMs: 500,
  },
};

export function resolveRecipe(screen, ctx) {
  const raw = SCREEN_RECIPES[screen.id];
  const recipe = typeof raw === "function" ? raw(ctx) : raw;
  return {
    path: "/",
    authenticated: true,
    beforeCapture: null,
    afterCapture: null,
    ready: '[data-testid="app-shell-root"], [data-testid="account-menu-trigger"], #root > *',
    steps: [],
    settleMs: 500,
    geometry: true,
    viewport: screen.platform === "mobile" ? "mobile" : "desktop",
    ...(recipe ?? {}),
    hasRecipe: Boolean(recipe),
  };
}

/** 主题预置：优先 Quiet（P0-A，版本 4）；页面未进入期望模式时回退旧默认主题（版本 3）。 */
export function themeStorage(theme, legacy = false) {
  const light = theme === "light";
  if (legacy) {
    return {
      gamestudio_theme_version: "3",
      gamestudio_studio_theme_id: light ? "vs-code-light-modern" : "vs-code-dark-modern",
    };
  }
  return {
    gamestudio_theme_version: "4",
    gamestudio_v3_theme_mode: light ? "light" : "dark",
    gamestudio_studio_theme_id: light ? "studio-quiet-light" : "studio-quiet-dark",
    gamestudio_last_dark_theme_id: "studio-quiet-dark",
    gamestudio_last_light_theme_id: "studio-quiet-light",
  };
}

// ---------------------------------------------------------------------------
// Color helpers
// ---------------------------------------------------------------------------

export function hexToRgb(hex) {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h.slice(0, 6);
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
}

function parseCssAlpha(raw) {
  if (raw === undefined || raw === null || raw === "") return 1;
  const s = String(raw).trim().toLowerCase();
  if (s === "none") return 0;
  return s.endsWith("%") ? parseFloat(s) / 100 : parseFloat(s);
}

function parseCssComponent(raw, ref = 1) {
  if (!raw) return 0;
  const s = String(raw).trim().toLowerCase();
  if (s === "none") return 0;
  return s.endsWith("%") ? (parseFloat(s) / 100) * ref : parseFloat(s);
}

function parseCssAngleRad(raw) {
  if (!raw) return 0;
  const s = String(raw).trim().toLowerCase();
  if (s === "none") return 0;
  if (s.endsWith("rad")) return parseFloat(s);
  if (s.endsWith("grad")) return (parseFloat(s) * Math.PI) / 200;
  if (s.endsWith("turn")) return parseFloat(s) * 2 * Math.PI;
  return (parseFloat(s) * Math.PI) / 180;
}

function linearToSrgb255(c) {
  const clamped = Math.max(0, Math.min(1, c));
  const gamma =
    clamped <= 0.0031308
      ? 12.92 * clamped
      : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return gamma * 255;
}

function oklabToRgba(L, a, b, alpha) {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  const r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bl = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
  return [linearToSrgb255(r), linearToSrgb255(g), linearToSrgb255(bl), alpha];
}

/** 解析 Chrome computed 颜色：rgb()/rgba()/空格语法/color(srgb …)/oklab()/oklch()。返回 [r,g,b,a] 或 null。 */
export function parseCssColor(value) {
  if (!value) return null;
  const v = String(value).trim().toLowerCase();
  if (v === "transparent") return [0, 0, 0, 0];
  let m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(v);
  if (m) {
    return [Number(m[1]), Number(m[2]), Number(m[3]), parseCssAlpha(m[4])];
  }
  m = /^color\(srgb\s+([\d.e-]+)\s+([\d.e-]+)\s+([\d.e-]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/.exec(v);
  if (m) {
    return [Number(m[1]) * 255, Number(m[2]) * 255, Number(m[3]) * 255, parseCssAlpha(m[4])];
  }
  m = /^oklab\(\s*([^\s/]+)\s+([^\s/]+)\s+([^\s/]+)(?:\s*\/\s*([^\s)]+))?\s*\)$/.exec(v);
  if (m) {
    const L = parseCssComponent(m[1], 1);
    const a = parseCssComponent(m[2], 0.4);
    const b = parseCssComponent(m[3], 0.4);
    return oklabToRgba(L, a, b, parseCssAlpha(m[4]));
  }
  m = /^oklch\(\s*([^\s/]+)\s+([^\s/]+)\s+([^\s/]+)(?:\s*\/\s*([^\s)]+))?\s*\)$/.exec(v);
  if (m) {
    const L = parseCssComponent(m[1], 1);
    const C = parseCssComponent(m[2], 0.4);
    const H = parseCssAngleRad(m[3]);
    return oklabToRgba(L, C * Math.cos(H), C * Math.sin(H), parseCssAlpha(m[4]));
  }
  return null;
}

function maxChannelDiff(a, b) {
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}

export function isBannedColor(rgba, tolerance = 1) {
  if (!rgba || rgba[3] <= 0) return null;
  for (const hex of BANNED_HEXES) {
    if (maxChannelDiff(rgba, hexToRgb(hex)) <= tolerance) return hex;
  }
  return null;
}

/** 颜色是否属于 token 集合：与某 token 同 RGB（忽略 alpha），或位于两 token 的线性混合线上。 */
export function matchesTokenSet(rgba, tokenRgbs, tolerance = COLOR_TOLERANCE) {
  if (!rgba) return true;
  for (const t of tokenRgbs) {
    if (maxChannelDiff(rgba, t) <= tolerance) return true;
  }
  for (let i = 0; i < tokenRgbs.length; i += 1) {
    const a = tokenRgbs[i];
    for (let j = i + 1; j < tokenRgbs.length; j += 1) {
      const b = tokenRgbs[j];
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const len2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
      if (len2 === 0) continue;
      let t = ((rgba[0] - a[0]) * d[0] + (rgba[1] - a[1]) * d[1] + (rgba[2] - a[2]) * d[2]) / len2;
      t = Math.max(0, Math.min(1, t));
      const p = [a[0] + t * d[0], a[1] + t * d[1], a[2] + t * d[2]];
      if (maxChannelDiff(rgba, p) <= tolerance) return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// In-page audit（序列化后在页面内执行）
// ---------------------------------------------------------------------------

async function pageAudit(cfg) {
  const visible = (el) => {
    if (!el || !(el instanceof Element)) return false;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const rectOf = (el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  };
  const firstVisible = (selector) => {
    const list = Array.from(document.querySelectorAll(selector));
    return { found: list.length > 0, el: list.find(visible) ?? null };
  };
  const describe = (el) => {
    const tid = el.getAttribute("data-testid");
    const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).slice(0, 2).join(".") : "";
    const text = (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 24);
    return `${el.tagName.toLowerCase()}${tid ? `[data-testid=${tid}]` : ""}${cls ? `.${cls}` : ""}${text ? ` "${text}"` : ""}`;
  };

  const se = document.scrollingElement || document.documentElement;
  const out = {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    scrollWidth: se.scrollWidth,
    docScrollWidth: document.documentElement.scrollWidth,
    theme: document.documentElement.dataset.theme || null,
    studioTheme: document.documentElement.dataset.studioTheme || null,
    geometry: {},
    tokens: {},
    colors: [],
    bannedCopyHits: [],
    countChips: [],
    titleRowChips: [],
    fractionalFontSizes: [],
    subMinFontSizes: [],
    backdropFilterHits: [],
    leftAccentBars: [],
    headerButtons: [],
    longBoxedButtons: [],
    strayBoxedButtons: [],
    unlabeledIconButtons: [],
    numericBadges: [],
    rightDockVisible: false,
    composerMetrics: null,
    threePlusOne: {
      col1: null,
      col2: null,
      col3: null,
      dockSchemeA: null,
      winInset: null,
    },
    v8: {
      composer: null,
      outline: null,
      mobileDesktopDockLeak: [],
      exposedChipWalls: [],
    },
    r1: {
      rail: null,
      board: null,
      docs: null,
      preview: null,
      inbox: null,
      chat: null,
    },
    r2: {
      avatars: null,
      accountPopover: null,
      allProjectsScope: null,
    },
    r3: {
      circularAvatarsBadges: null,
      globalBoardIa: null,
      globalTeamIa: null,
      switcherFooter: null,
    },
    r5: {
      col1Drag: null,
      col2NonCollapsible: null,
      commHeaderClean: null,
      globalCommNoDiscussions: null,
    },
    r6: {
      topbarDrag: null,
      autoHideScrollbar: null,
      fixedHeightModal: null,
      unifiedAvatars: null,
      chatIdentityAndBrief: null,
    },
    r7: {
      settingsNav: null,
      pluginsUnified: null,
      settingsClean: null,
    },
  };

  for (const spec of cfg.geometry) {
    if (spec.kind === "absent") {
      const scope = spec.scopeSelector ? firstVisible(spec.scopeSelector) : { found: true, el: document.body };
      if (!scope.el) {
        out.geometry[spec.id] = { found: false, visible: false, scopeVisible: false, matches: [] };
        continue;
      }
      const matches = Array.from(document.querySelectorAll(spec.selector)).filter(visible).map(describe);
      out.geometry[spec.id] = { found: matches.length > 0, visible: true, scopeVisible: true, matches };
      continue;
    }
    const { found, el } = firstVisible(spec.selector);
    const entry = { found, visible: Boolean(el) };
    if (el) {
      entry.rect = rectOf(el);
      if (spec.kind === "sidebar-v2") {
        entry.collapsed = el.getAttribute("data-collapsed") === "true";
        entry.isV2 = el.getAttribute("data-v2-sidebar") === "true";
      }
      if (spec.kind === "segments-equal") {
        entry.segments = Array.from(el.querySelectorAll('[role="tab"]')).map((t) => t.getBoundingClientRect().width);
      }
      if (spec.kind === "mobile-tabs-v2") {
        entry.items = Array.from(el.querySelectorAll('button[data-testid^="mobile-tab-"], a[data-testid^="mobile-tab-"], [role="tab"]'))
          .filter((item) => {
            const tid = item.getAttribute("data-testid") || "";
            if (tid === "mobile-tab-bar" || tid === "mobile-tab-bar-quota-strip" || tid.endsWith("-badge")) return false;
            return visible(item);
          })
          .map((item) => {
            const r = item.getBoundingClientRect();
            return { id: item.getAttribute("data-testid") || (item.textContent || "").trim(), width: r.width, height: r.height, left: r.left, right: r.right };
          });
      }
      if (spec.kind === "dock") {
        const main = firstVisible(spec.mainSelector).el;
        entry.main = main ? rectOf(main) : null;
      }
    }
    out.geometry[spec.id] = entry;
  }

  // ---- theme tokens ----
  const probe = document.createElement("span");
  probe.style.display = "none";
  document.body.appendChild(probe);
  const toColor = (v) => {
    probe.style.color = "";
    probe.style.color = v;
    if (!probe.style.color) return null;
    return getComputedStyle(probe).color;
  };
  const allowedMultica = new Set(cfg.multicaColorTokens || []);
  const isTrackedToken = (name) => name.startsWith("--gs-") || allowedMultica.has(name);
  const names = new Set(allowedMultica);
  const rootCs = getComputedStyle(document.documentElement);
  for (let i = 0; i < rootCs.length; i += 1) if (isTrackedToken(rootCs[i])) names.add(rootCs[i]);
  const inline = document.documentElement.style;
  for (let i = 0; i < inline.length; i += 1) if (isTrackedToken(inline[i])) names.add(inline[i]);
  const walk = (rules) => {
    for (const rule of Array.from(rules || [])) {
      if (rule.style) for (let i = 0; i < rule.style.length; i += 1) if (isTrackedToken(rule.style[i])) names.add(rule.style[i]);
      if (rule.cssRules) walk(rule.cssRules);
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      walk(sheet.cssRules);
    } catch {
      /* cross-origin */
    }
  }
  for (const n of names) {
    const raw = rootCs.getPropertyValue(n).trim();
    if (!raw) continue;
    const c = toColor(raw);
    if (c) out.tokens[n] = c;
  }

  // ---- colors ----
  const colorMap = new Map();
  const add = (prop, color, el) => {
    if (!color) return;
    const k = `${prop}|${color}`;
    const e = colorMap.get(k);
    if (e) e.count += 1;
    else colorMap.set(k, { prop, color, count: 1, sample: describe(el) });
  };
  const all = Array.from(document.body.querySelectorAll("*"));
  for (const el of all) {
    if (el === probe || !visible(el)) continue;
    const cs = getComputedStyle(el);
    if (parseFloat(cs.opacity) === 0) continue;
    const hasOwnText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim());
    if (hasOwnText) add("color", cs.color, el);
    add("background-color", cs.backgroundColor, el);
    for (const side of ["Top", "Right", "Bottom", "Left"]) {
      if (parseFloat(cs[`border${side}Width`]) > 0 && cs[`border${side}Style`] !== "none") {
        add("border-color", cs[`border${side}Color`], el);
      }
    }
  }
  add("background-color", getComputedStyle(document.body).backgroundColor, document.body);
  out.colors = Array.from(colorMap.values());

  // ---- copy ----
  const text = document.body.innerText || "";
  out.bannedCopyHits = cfg.bannedCopy.filter((s) => text.includes(s));
  const chipRe = new RegExp(cfg.countChipPattern);
  for (const el of all) {
    if (el.children.length > 0 || !visible(el)) continue;
    const t = (el.textContent || "").trim();
    if (chipRe.test(t)) out.countChips.push(describe(el));
  }
  const rows = new Set();
  for (const h of Array.from(document.querySelectorAll(cfg.titleRowSelector))) {
    const isSelfScoped = h.matches(
      '[data-testid="workspace-title-row"], [data-v3-title-row], .gs-badge',
    );
    const row = isSelfScoped ? h : h.parentElement;
    if (row) rows.add(row);
  }
  for (const row of rows) {
    const candidates =
      row.children.length === 0 ? [row] : [row, ...Array.from(row.querySelectorAll("*"))];
    for (const el of candidates) {
      if (el.children.length > 0 || !visible(el)) continue;
      const t = (el.textContent || "").trim();
      if (cfg.titleRowBannedChips.includes(t)) out.titleRowChips.push(describe(el));
    }
  }
  // ---- Gate 1..6 DOM checks ----
  const isTransparentColor = (v) => {
    if (!v) return true;
    const s = String(v).trim().toLowerCase();
    if (s === "transparent") return true;
    const m = /^rgba?\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\s*\)$/.exec(s);
    if (m) return parseFloat(m[1]) <= 0.02;
    const m2 = /\/\s*([\d.]+)(%?)\s*\)$/.exec(s);
    if (m2) return (m2[2] === "%" ? parseFloat(m2[1]) / 100 : parseFloat(m2[1])) <= 0.02;
    return false;
  };
  const parseColorChroma = (colorStr) => {
    if (!colorStr || colorStr === "transparent") return { alpha: 0, colorful: false };
    const ok = /oklch\(\s*([\d.]+)\s+([\d.]+)\s+[\d.]+(?:\s*\/\s*([\d.]+)(%?))?\s*\)/i.exec(colorStr);
    if (ok) {
      const alpha = ok[3] !== undefined ? (ok[4] === "%" ? Number(ok[3]) / 100 : Number(ok[3])) : 1;
      return { alpha, colorful: Number(ok[2]) > 0.04 && alpha > 0.2 };
    }
    const rgb = /rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)/i.exec(colorStr);
    if (rgb) {
      const [r, g, b] = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
      const alpha = rgb[4] !== undefined ? (rgb[5] === "%" ? Number(rgb[4]) / 100 : Number(rgb[4])) : 1;
      const spread = Math.max(r, g, b) - Math.min(r, g, b);
      return { alpha, colorful: spread > 28 && alpha > 0.2 };
    }
    return { alpha: 1, colorful: false };
  };
  const hasVisibleBorder = (cs) => {
    let sides = 0;
    for (const side of ["Top", "Right", "Bottom", "Left"]) {
      const w = parseFloat(cs[`border${side}Width`]) || 0;
      const st = cs[`border${side}Style`];
      if (w >= 0.5 && st !== "none" && !isTransparentColor(cs[`border${side}Color`])) {
        sides += 1;
      }
    }
    return sides >= 3;
  };
  const hasVisibleRingShadow = (cs) => {
    const sh = cs.boxShadow || "";
    if (!sh || sh === "none") return false;
    const ringRe = /(oklch\([^)]+\)|rgba?\([^)]+\))\s+0px\s+0px\s+0px\s+([\d.]+)px(?:\s+inset)?/gi;
    let m;
    while ((m = ringRe.exec(sh)) !== null) {
      const spread = parseFloat(m[2]) || 0;
      if (spread >= 0.5 && !isTransparentColor(m[1])) return true;
    }
    return false;
  };
  const isPrimarySolidCta = (el, cs) => {
    if (el.getAttribute("data-variant") === "primary" || el.getAttribute("data-danger-solid") === "true") return true;
    if (el.matches(".gs-btn-primary, .gs-v2-btn-pri, .gs-v2-ib-btn-pri, .gs-v2-rw-header-btn-primary, .btn")) return true;
    return false;
  };
  const isConfirmDialogFinal = (el) => {
    const dlg = el.closest('[role="alertdialog"], [role="dialog"]');
    if (!dlg) return false;
    const tid = el.getAttribute("data-testid") || "";
    return (
      tid.endsWith("-confirm") ||
      el.getAttribute("data-danger-solid") === "true" ||
      el.getAttribute("data-variant") === "primary" ||
      el.getAttribute("data-variant") === "danger"
    );
  };
  const strayBoxedExclude = [
    "input",
    "select",
    "textarea",
    '[role="switch"]',
    '[role="checkbox"]',
    '[role="radio"]',
    '[role="combobox"]',
    '[role="tab"]',
    '[role="menuitem"]',
    '[role="option"]',
    '[aria-haspopup="listbox"]',
    ".gs-select-trigger",
    ".gs-switch-control",
    ".gs-switch-track",
  ].join(", ");
  const countHan = (s) => (s.match(/[\u4e00-\u9fff]/g) || []).length;
  const hasReadableChar = (s) => /[A-Za-z0-9\u4e00-\u9fff]/.test(s);
  const longBtnExclude = [
    '[role="tab"]',
    '[role="menuitem"]',
    '[role="option"]',
    ".gs-select-trigger",
    ".gs-v5-master-row",
    '[data-testid^="settings-nav-"]',
    '[data-testid="mobile-project-pill"]',
    '[data-testid="project-switcher-trigger"]',
    '[data-testid^="comm-"]',
    '[data-testid^="kanban-card-"]',
    '[data-testid^="mobile-project-sheet-item-"]',
    '[data-testid^="key-task-row-"]',
    '[data-testid^="mobile-studio-page-"]',
    '[data-testid^="mobile-me-settings-"]',
    '[data-testid^="mobile-tab-"]',
    '[data-testid^="mobile-more-item-"]',
  ].join(", ");

  for (const el of all) {
    if (el === probe || !visible(el)) continue;
    const cs = getComputedStyle(el);
    if (parseFloat(cs.opacity) === 0) continue;
    const hasOwnText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim());
    if (hasOwnText) {
      const fsVal = parseFloat(cs.fontSize);
      if (Number.isFinite(fsVal)) {
        if (Math.abs(fsVal - Math.round(fsVal)) > 0.05) {
          out.fractionalFontSizes.push(`${fsVal}px @ ${describe(el)}`);
        }
        if (fsVal < 10.95) {
          out.subMinFontSizes.push(`${fsVal}px @ ${describe(el)}`);
        }
      }
    }
    const bf = (cs.backdropFilter || "none").trim().toLowerCase();
    const wbf = (cs.webkitBackdropFilter || "none").trim().toLowerCase();
    if (bf !== "none" || wbf !== "none") {
      out.backdropFilterHits.push(`${bf !== "none" ? bf : wbf} @ ${describe(el)}`);
    }

    const blw = parseFloat(cs.borderLeftWidth) || 0;
    const btw = parseFloat(cs.borderTopWidth) || 0;
    const brw = parseFloat(cs.borderRightWidth) || 0;
    const blColor = parseColorChroma(cs.borderLeftColor);
    const rad = parseFloat(cs.borderTopLeftRadius) || 0;
    if (
      blw >= 1.5 &&
      cs.borderLeftStyle !== "none" &&
      blw > btw + 0.4 &&
      blw > brw + 0.4 &&
      blColor.alpha > 0.15 &&
      !el.matches(".gs-checkbox")
    ) {
      out.leftAccentBars.push(`border-left ${blw}px r=${rad}px ${cs.borderLeftColor} @ ${describe(el)}`);
    }
    const shStr = cs.boxShadow || "";
    if (shStr && shStr !== "none") {
      const trailingInsetRe = /(oklch\([^)]+\)|rgba?\([^)]+\))\s+([\d.]+)px\s+0px\s+0px(?:\s+0px)?\s+inset/gi;
      let im;
      while ((im = trailingInsetRe.exec(shStr)) !== null) {
        const w = parseFloat(im[2]);
        const c = parseColorChroma(im[1]);
        if (w >= 1.5 && c.alpha > 0.15) {
          out.leftAccentBars.push(`inset-shadow ${w}px r=${rad}px ${im[1]} @ ${describe(el)}`);
        }
      }
      const leadingInsetRe = /inset\s+([\d.]+)px\s+0px\s+0px(?:\s+0px)?\s+(oklch\([^)]+\)|rgba?\([^)]+\))/gi;
      while ((im = leadingInsetRe.exec(shStr)) !== null) {
        const w = parseFloat(im[1]);
        const c = parseColorChroma(im[2]);
        if (w >= 1.5 && c.alpha > 0.15) {
          out.leftAccentBars.push(`inset-shadow ${w}px r=${rad}px ${im[2]} @ ${describe(el)}`);
        }
      }
    }

    if (el.matches('button, [role="button"]')) {
      const r = el.getBoundingClientRect();
      const rawText = (el.textContent || "").trim().replace(/\s+/g, " ");
      const isIconOnly = !hasReadableChar(rawText) && Boolean(el.querySelector("svg"));
      if (isIconOnly) {
        const ariaLabel = (el.getAttribute("aria-label") || "").trim();
        const labelledBy = (el.getAttribute("aria-labelledby") || "").trim();
        let hasLabel = Boolean(ariaLabel);
        if (!hasLabel && labelledBy) {
          hasLabel = labelledBy.split(/\s+/).some((id) => {
            const ref = document.getElementById(id);
            return Boolean(ref && (ref.textContent || "").trim());
          });
        }
        if (!hasLabel && !el.closest('[aria-hidden="true"]')) {
          out.unlabeledIconButtons.push(describe(el));
        }
      }
      if (
        rawText &&
        r.height <= 40 &&
        !el.matches(longBtnExclude) &&
        countHan(rawText) > 4 &&
        (hasVisibleBorder(cs) || !isTransparentColor(cs.backgroundColor))
      ) {
        out.longBoxedButtons.push(`${countHan(rawText)}字 @ ${describe(el)}`);
      }
      if (
        r.height >= 20 &&
        r.height <= 40 &&
        !el.matches(strayBoxedExclude) &&
        (hasVisibleBorder(cs) || hasVisibleRingShadow(cs)) &&
        !isPrimarySolidCta(el, cs) &&
        !isConfirmDialogFinal(el)
      ) {
        out.strayBoxedButtons.push(`${rawText.slice(0, 24) || "<icon>"} @ ${describe(el)}`);
      }
    }
  }

  // Gate 3: header button heights & center Y spread
  const headers = Array.from(document.querySelectorAll(cfg.headerContainerSelector)).filter(visible);
  for (const header of headers) {
    const btns = Array.from(header.querySelectorAll('button, [role="button"]')).filter((btn) => {
      if (!visible(btn)) return false;
      if (btn.closest('[role="menu"], [role="dialog"]')) return false;
      return true;
    });
    if (btns.length === 0) continue;
    out.headerButtons.push({
      header: describe(header),
      buttons: btns.map((btn) => {
        const r = btn.getBoundingClientRect();
        return {
          height: r.height,
          centerY: r.top + r.height / 2,
          sample: describe(btn),
        };
      }),
    });
  }

  // Gate 6a: unique numeric badge in navigation chrome
  const badgeScopes = Array.from(
    document.querySelectorAll(
      '[data-testid="desktop-sidebar"], [data-testid="col1-rail"], [data-testid="col3-header"], [data-v2-page-header="true"], [data-testid="board-page-header"], [data-testid="mobile-tab-bar"], [data-testid="mobile-more-popover"], [data-testid="mobile-project-header"]',
    ),
  ).filter(visible);
  const seenBadges = new Set();
  for (const scope of badgeScopes) {
    for (const el of Array.from(scope.querySelectorAll("*"))) {
      if (seenBadges.has(el) || !visible(el) || el.children.length > 0) continue;
      if (el.tagName === "BUTTON" || el.closest("button[data-testid='mobile-header-dock-stack-count']")) continue;
      const tid = el.getAttribute("data-testid") || "";
      if (tid === "mobile-header-dock-stack-count" || tid === "v1-sidebar-quota-summary") continue;
      const t = (el.textContent || "").trim();
      if (!/^(?:\d{1,3}|\d{2}\+)$/.test(t)) continue;
      if (el.tagName === "BUTTON") continue;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const looksLikeBadge =
        tid.endsWith("-badge") ||
        (!isTransparentColor(cs.backgroundColor) &&
          (parseFloat(cs.borderTopLeftRadius) || 0) >= 6 &&
          r.height <= 26 &&
          r.width <= 48);
      if (looksLikeBadge) {
        seenBadges.add(el);
        out.numericBadges.push({ testId: tid, text: t, sample: describe(el) });
      }
    }
  }

  // Gate 6b: cold-start right-dock open state
  const dockEl = firstVisible(
    '[data-testid="col4-dock"], [data-testid="execution-inspector-drawer"][data-right-dock="true"], [data-testid="mobile-hyperlink-sheet"][data-mobile-hyperlink-sheet="true"], [data-testid="right-dock"]',
  ).el;
  out.rightDockVisible = Boolean(dockEl);

  // Gate 6c: unified chat composer geometry hook
  const composerShell = firstVisible(
    '.gs-unified-composer, [data-testid="unified-chat-composer"], [data-testid$="-composer-shell"], .gs-unified-chat-composer',
  ).el;
  if (composerShell) {
    const sr = composerShell.getBoundingClientRect();
    const scs = getComputedStyle(composerShell);
    const bar = composerShell.querySelector('[data-testid="composer-action-bar"], [data-testid$="-composer-bar"], .gs-composer-action-bar');
    const sendBtn = composerShell.querySelector('button[data-testid$="-send"], button[data-testid$="-send-btn"], [data-testid="composer-send-btn"]');
    const ta = composerShell.querySelector("textarea");
    out.composerMetrics = {
      shellWidth: Math.round(sr.width),
      shellRadius: Math.round(parseFloat(scs.borderTopLeftRadius) || 0),
      actionBarHeight: bar ? Math.round(bar.getBoundingClientRect().height) : null,
      sendButtonSize: sendBtn ? Math.round(sendBtn.getBoundingClientRect().height) : null,
      textareaFontSize: ta ? Math.round(parseFloat(getComputedStyle(ta).fontSize) || 0) : null,
    };
  }

  // ---- v7.0 3+1 static DOM audits (before interactive [+] launcher probe) ----
  const shellEl = firstVisible('[data-testid="gs-shell"], [data-3plus1-shell="true"], [data-testid="spatial-shell-v5"]').el;
  const col1El = firstVisible(
    '[data-testid="col1-rail"], [data-3plus1-col="1"], [data-testid="primary-icon-rail"], [data-v5-col1="true"], [data-testid="desktop-sidebar"][data-3plus1-rail="true"]',
  ).el;
  const col2El = firstVisible('[data-testid="col2-list"], [data-3plus1-col="2"], [data-testid="col2-domain-host"], [data-v5-col2="true"]').el;
  const col3CanvasEl = firstVisible('[data-testid="col3-canvas"], [data-3plus1-col="3"]').el;
  const col3ScopeEl =
    col3CanvasEl ??
    firstVisible('[data-testid="gs-shell"] [data-testid="workspace-outlet"], [data-3plus1-shell="true"] [data-testid="workspace-outlet"]').el;
  const col4El = firstVisible(
    '[data-testid="col4-dock"], [data-testid="execution-inspector-drawer"][data-right-dock="true"], [data-testid="right-dock"], [data-right-dock="true"]',
  ).el;
  const col4OpenAttr = shellEl ? shellEl.getAttribute("data-col4-open") : null;
  const col4Open = col4OpenAttr === "true" || (col4OpenAttr === null && Boolean(col4El));
  const col1Expanded = Boolean(
    col1El &&
      (col1El.getAttribute("data-expanded") === "true" ||
        col1El.getAttribute("data-col1-mode") === "expanded"),
  );

  if (col1El) {
    const r = rectOf(col1El);
    const mode = col1El.getAttribute("data-col1-mode") || (col1Expanded ? "expanded" : "rail");
    const scrollHeight = col1El.scrollHeight;
    const clientHeight = col1El.clientHeight;
    out.threePlusOne.col1 = {
      present: true,
      rect: r,
      expanded: col1Expanded,
      mode,
      scrollHeight,
      clientHeight,
      overflowY: scrollHeight > clientHeight + 1,
      col4Open,
    };
  } else {
    out.threePlusOne.col1 = { present: false };
  }

  if (col3ScopeEl) {
    const col3Rect = rectOf(col3ScopeEl);
    const nestedEls = new Set();
    const explicitNestedSelector = [
      ".gs-wiki-sidebar",
      ".gs-v2-reports-aside",
      ".gs-v2-wiki-aside",
      ".gs-split-aside",
      ".gs-split-aside-wide",
      '[data-testid="v1-settings-sidebar"]',
      '[data-nested-sidebar="true"]',
      '[data-testid="nested-sidebar"]',
      '[data-testid="reports-inner-sidebar"]',
      '[data-testid="wiki-inner-sidebar"]',
      '[data-testid="capabilities-inner-sidebar"]',
      '[data-testid="discussions-inner-sidebar"]',
      ".gs-split-grid > aside",
      ".gs-discussions-grid > aside",
      ".gs-chats-grid > aside",
    ].join(", ");
    const allowedAsideSelector =
      '[data-testid="task-report-annotations-sidebar"], [data-testid="wiki-annotations-sidebar"], [data-col3-allowed-aside="true"]';
    for (const el of Array.from(col3ScopeEl.querySelectorAll(explicitNestedSelector))) {
      if (!visible(el)) continue;
      if (el.closest('[role="dialog"], [role="menu"]')) continue;
      if (el.closest('[data-testid="col4-dock"], [data-right-dock="true"]')) continue;
      nestedEls.add(el);
    }
    for (const el of Array.from(col3ScopeEl.querySelectorAll("aside, nav"))) {
      if (nestedEls.has(el) || !visible(el)) continue;
      if (el.closest('[role="dialog"], [role="menu"]')) continue;
      if (el.closest('[data-testid="col4-dock"], [data-right-dock="true"]')) continue;
      if (el.matches(allowedAsideSelector) || el.closest(allowedAsideSelector)) continue;
      const r = el.getBoundingClientRect();
      if (
        r.left <= col3Rect.left + 40 &&
        r.width >= 160 &&
        r.width <= 380 &&
        r.height >= 260 &&
        r.width < col3Rect.width * 0.55
      ) {
        nestedEls.add(el);
      }
    }
    const col2Rect = col2El ? rectOf(col2El) : null;
    out.threePlusOne.col2 = {
      shellPresent: true,
      col2Visible: Boolean(col2El),
      col2Width: col2Rect ? col2Rect.width : null,
      nestedSidebars: Array.from(nestedEls).map(describe),
    };
  } else {
    out.threePlusOne.col2 = { shellPresent: false, col2Visible: false, col2Width: null, nestedSidebars: [] };
  }

  if (col3CanvasEl) {
    out.threePlusOne.col3 = {
      present: true,
      rect: rectOf(col3CanvasEl),
      col4Open,
      col1Expanded,
    };
  } else {
    out.threePlusOne.col3 = { present: false };
  }

  const desktopShell = document.documentElement.getAttribute("data-desktop-shell") || "";
  const desktopPlatform = document.documentElement.getAttribute("data-desktop-platform") || "";
  const isNonMacElectron = desktopShell === "electron" && desktopPlatform !== "darwin";
  const col3HeaderEl = firstVisible(
    '[data-testid="col3-header"], .gs-col3-header, .gs-v5-col3-header, [data-testid="board-page-header"], [data-v2-page-header="true"], .gs-v2-page-header',
  ).el;
  const col4HeaderEl = firstVisible(
    '[data-testid="col4-header"], .gs-col4-header, .gs-v5-col4-header, [data-testid="right-dock-tab-bar"], .gs-v3-dock-header',
  ).el;
  if (isNonMacElectron && (col3HeaderEl || col4HeaderEl)) {
    const rawInset = rootCs.getPropertyValue("--gs-nonmac-electron-inset-r").trim();
    let insetVarPx = parseFloat(rawInset);
    if (!Number.isFinite(insetVarPx)) {
      probe.style.width = "";
      probe.style.width = rawInset;
      insetVarPx = parseFloat(getComputedStyle(probe).width) || 0;
    }
    const maxBtnRight = (hdr) => {
      if (!hdr) return null;
      const btns = Array.from(hdr.querySelectorAll('button, [role="button"]')).filter(
        (b) => visible(b) && !b.closest('[role="menu"], [role="dialog"]'),
      );
      if (btns.length === 0) return null;
      return Math.max(...btns.map((b) => b.getBoundingClientRect().right));
    };
    out.threePlusOne.winInset = {
      applicable: true,
      desktopShell,
      desktopPlatform,
      insetVarPx,
      col4Open,
      col3PaddingRight: col3HeaderEl ? parseFloat(getComputedStyle(col3HeaderEl).paddingRight) || 0 : null,
      col3MaxBtnRight: maxBtnRight(col3HeaderEl),
      col4PaddingRight: col4HeaderEl ? parseFloat(getComputedStyle(col4HeaderEl).paddingRight) || 0 : null,
      col4MaxBtnRight: maxBtnRight(col4HeaderEl),
      col4Width: col4El ? col4El.getBoundingClientRect().width : null,
    };
  } else {
    out.threePlusOne.winInset = { applicable: false };
  }

  // ---- v8.0 DOM audits (single [+] composer, overlay outline, mobile leak, exposed chip wall) ----
  const v8ComposerShell = firstVisible(
    '.gs-unified-composer, [data-testid="unified-chat-composer"], [data-testid$="-composer-shell"], .gs-unified-chat-composer',
  ).el;
  if (v8ComposerShell) {
    const bar =
      v8ComposerShell.querySelector(
        '[data-unified-composer-bar="true"], [data-testid="composer-action-bar"], [data-testid$="-composer-bar"], .gs-composer-action-bar',
      ) ?? v8ComposerShell;
    const isModelOrChipOrAction = (btn) => {
      const tid = btn.getAttribute("data-testid") || "";
      if (btn.getAttribute("data-unified-primary-action") === "true") return true;
      if (btn.getAttribute("data-unified-mode-chip") === "true") return true;
      if (btn.closest('[data-testid$="-model-selector"]')) return true;
      if (/model/i.test(tid) || /-send(-btn)?$|-stop(-btn)?$/.test(tid)) return true;
      return false;
    };
    const barButtons = Array.from(bar.querySelectorAll("button")).filter(visible);
    const plusTriggers = barButtons.filter((btn) => {
      if (isModelOrChipOrAction(btn)) return false;
      const tid = btn.getAttribute("data-testid") || "";
      return (
        /-attach-trigger-btn$|-plus-trigger$|^composer-plus-trigger$/.test(tid) ||
        btn.getAttribute("aria-haspopup") === "menu"
      );
    });
    const extraLeftButtons = barButtons.filter((btn) => {
      if (isModelOrChipOrAction(btn) || plusTriggers.includes(btn)) return false;
      return true;
    });
    const legacyControls = Array.from(
      v8ComposerShell.querySelectorAll(
        '[data-testid="composer-mode-switch"], [data-testid="composer-attach-menu"], [data-testid$="-mention-trigger"]:not([role="menuitem"]), [data-testid$="-commands-trigger"]:not([role="menuitem"])',
      ),
    ).filter(visible);
    out.v8.composer = {
      present: true,
      plusTriggerCount: plusTriggers.length,
      plusTriggers: plusTriggers.map(describe),
      extraLeftButtons: extraLeftButtons.map(describe),
      legacyControls: legacyControls.map(describe),
    };
  } else {
    out.v8.composer = { present: false };
  }

  const outlineRail = firstVisible(
    '.gs-chat-minimap-rail, .gs-task-doc-minimap-rail, [data-testid="chat-minimap-outline"], [data-testid="chat-outline-rail"], [data-testid="task-doc-minimap-outline"], [data-gs-minimap-outline="true"]',
  ).el;
  if (outlineRail) {
    const rcs = getComputedStyle(outlineRail);
    const rr = rectOf(outlineRail);
    const container = outlineRail.parentElement;
    const beforeW = container ? container.getBoundingClientRect().width : rr.width;
    const popSel =
      '.gs-chat-minimap-popover, .gs-task-doc-minimap-popover, [data-testid="chat-outline-panel"], [data-testid="task-doc-minimap-panel"], [data-gs-minimap-popover="true"]';
    const existingPop = firstVisible(popSel).el;
    const popCheck = existingPop
      ? (() => {
          const pcs = getComputedStyle(existingPop);
          const bf = (pcs.backdropFilter || "none").trim().toLowerCase();
          const wbf = (pcs.webkitBackdropFilter || "none").trim().toLowerCase();
          return {
            visible: true,
            position: pcs.position,
            backdropFilter: bf !== "none" ? bf : wbf,
          };
        })()
      : { visible: false, position: null, backdropFilter: "none" };
    out.v8.outline = {
      present: true,
      railPosition: rcs.position,
      railWidth: Math.round(rr.width * 10) / 10,
      railCenter: { x: Math.round(rr.left + rr.width / 2), y: Math.round(rr.top + rr.height / 2) },
      containerWidthBefore: beforeW,
      layoutShiftPx: 0,
      popover: popCheck,
    };
  } else {
    out.v8.outline = { present: false };
  }

  out.v8.mobileDesktopDockLeak = Array.from(
    document.querySelectorAll(
      '[data-testid="right-dock-utility-cluster"], [data-testid="right-dock-tool-rail"], [data-testid="header-tool-browser"], [data-testid="header-tool-preview"], [data-testid="header-tool-launcher"], [data-testid="header-tool-add-pane"], [data-testid="header-tool-dock-toggle"]',
    ),
  )
    .filter(visible)
    .map(describe);

  const chipWalls = [];
  for (const el of Array.from(
    document.querySelectorAll('[data-testid="board-filter-bar"], [data-testid="exposed-filter-chip-wall"]'),
  )) {
    if (visible(el)) chipWalls.push(describe(el));
  }
  for (const container of Array.from(
    document.querySelectorAll(
      '[data-testid*="filter-bar"], [data-testid*="filter-chips"], [data-filter-bar="true"], [data-filter-group="true"]',
    ),
  )) {
    if (!visible(container)) continue;
    if (container.closest('[role="menu"], [role="dialog"], [data-testid="col1-rail"], [data-testid="mobile-tab-bar"]')) continue;
    const chips = Array.from(container.querySelectorAll('button, [role="tab"], [role="radio"]')).filter((btn) => {
      if (!visible(btn)) return false;
      const r = btn.getBoundingClientRect();
      return r.height > 0 && r.height <= 34;
    });
    if (chips.length >= 5) {
      const desc = `${describe(container)} (${chips.length} chips)`;
      if (!chipWalls.includes(desc)) chipWalls.push(desc);
    }
  }
  out.v8.exposedChipWalls = chipWalls;

  // ---- Trial Polish R1 DOM audits (6 conditional gates) ----
  const r1ZoneA = col1El ? firstVisible('[data-testid="primary-rail-zone-a"]').el : null;
  const r1ZoneC = col1El ? firstVisible('[data-testid="primary-rail-zone-c"]').el : null;
  if (col1El && (r1ZoneA || r1ZoneC)) {
    const toggleInZoneA = Boolean(r1ZoneA && Array.from(r1ZoneA.querySelectorAll('[data-testid="rail-expand-toggle"]')).some(visible));
    const toggleInZoneC = Boolean(r1ZoneC && Array.from(r1ZoneC.querySelectorAll('[data-testid="rail-expand-toggle"]')).some(visible));
    const zoneCButtons = r1ZoneC
      ? Array.from(r1ZoneC.querySelectorAll("button")).filter(visible)
      : [];
    const zoneCButtonIds = zoneCButtons.map((b) => b.getAttribute("data-testid") || describe(b));
    const removedBottom = Array.from(
      col1El.querySelectorAll(
        '[data-testid="rail-tool-browser"], [data-testid="rail-tool-trace"], [data-testid="v1-footer-notifications-btn"], [data-testid="v1-footer-settings-btn"]',
      ),
    )
      .filter(visible)
      .map(describe);
    out.r1.rail = {
      present: true,
      toggleInZoneA,
      toggleInZoneC,
      zoneCButtonIds,
      removedBottom,
    };
  } else {
    out.r1.rail = { present: false };
  }

  const r1BoardEl = firstVisible('[data-testid="project-task-kanban-board"], [data-testid="board-kanban-view"]').el;
  if (r1BoardEl) {
    const foldBars = Array.from(
      r1BoardEl.querySelectorAll(
        '[data-testid="kanban-done-collapse-toggle"], [data-testid="kanban-done-folded-summary"], [data-done-folded="true"]',
      ),
    )
      .filter(visible)
      .map(describe);
    const completedCol = firstVisible('[data-testid="kanban-column-completed"]').el;
    const completedVisible = Boolean(completedCol && r1BoardEl.contains(completedCol));
    const completedCardCount = completedVisible
      ? Array.from(
          completedCol.querySelectorAll(
            '[data-testid^="kanban-card-"], [data-testid^="kanban-job-card-"], [data-testid^="kanban-dag-card-"]',
          ),
        ).filter(visible).length
      : 0;
    out.r1.board = {
      present: true,
      foldBars,
      completedVisible,
      completedCardCount,
    };
  } else {
    out.r1.board = { present: false };
  }

  const r1DocsEl = firstVisible('[data-testid="col2-docs-panel"]').el;
  if (r1DocsEl) {
    const legacyFilters = Array.from(
      r1DocsEl.querySelectorAll(
        '[data-testid="col2-docs-filter-toggle"], [data-testid="wiki-filters-toggle"], [data-testid="col2-docs-bucket-filter"]',
      ),
    )
      .filter(visible)
      .map(describe);
    const searchInput = Array.from(r1DocsEl.querySelectorAll("input")).find(visible) || null;
    const searchValue = searchInput ? String(searchInput.value || "").trim() : "";
    const toggles = Array.from(
      r1DocsEl.querySelectorAll(
        '[data-testid^="col2-docs-group-"][data-testid$="-toggle"], [data-testid="col2-docs-wiki-historical-toggle"]',
      ),
    ).filter(visible);
    const ledgersGroup = r1DocsEl.querySelector('[data-testid="col2-docs-group-ledgers"]');
    const ledgersVisible = Boolean(ledgersGroup && visible(ledgersGroup));
    const ledgersToggle = r1DocsEl.querySelector('[data-testid="col2-docs-group-ledgers-toggle"]');
    const missingAriaExpanded = toggles
      .filter((t) => {
        const ae = t.getAttribute("aria-expanded");
        return ae !== "true" && ae !== "false";
      })
      .map(describe);
    const expandedCount = toggles.filter((t) => t.getAttribute("aria-expanded") === "true").length;
    out.r1.docs = {
      present: true,
      legacyFilters,
      hasSearchInput: Boolean(searchInput),
      searchValue,
      toggleCount: toggles.length,
      ledgersVisible,
      hasLedgersToggle: !ledgersVisible || Boolean(ledgersToggle && visible(ledgersToggle)),
      missingAriaExpanded,
      expandedCount,
    };
  } else {
    out.r1.docs = { present: false };
  }

  const r1PreviewEl = firstVisible('[data-testid="col2-preview-panel"]').el;
  if (r1PreviewEl) {
    const legacyControls = Array.from(
      r1PreviewEl.querySelectorAll(
        '[data-testid^="col2-preview-source"], [data-testid^="col2-preview-viewport"], [data-testid^="col2-preview-preset"], [data-testid^="col2-preview-action"], [data-testid="col2-preview-filter-toggle"], [data-testid="col2-preview-sort-toggle"]',
      ),
    )
      .filter(visible)
      .map(describe);
    const allowedPreviewGroups = new Set([
      "col2-preview-group-screenshots",
      "col2-preview-group-reports",
    ]);
    const groups = Array.from(r1PreviewEl.querySelectorAll('[data-testid^="col2-preview-group-"]')).filter(visible);
    const invalidGroups = groups
      .map((g) => g.getAttribute("data-testid") || "")
      .filter((tid) => !allowedPreviewGroups.has(tid));
    const emptyVisible = Boolean(
      Array.from(r1PreviewEl.querySelectorAll('[data-testid="col2-preview-empty"]')).some(visible),
    );
    out.r1.preview = {
      present: true,
      legacyControls,
      groupCount: groups.length,
      invalidGroups,
      emptyVisible,
    };
  } else {
    out.r1.preview = { present: false };
  }

  const r1InboxCol2El = firstVisible('[data-testid="col2-inbox-panel"]').el;
  const r1InboxCol3El = firstVisible('[data-testid="turn-based-inbox-view"]').el;
  if (r1InboxCol2El || r1InboxCol3El) {
    const scopes = [r1InboxCol2El, r1InboxCol3El].filter(Boolean);
    const forbidden = [];
    const emptyGroups = [];
    for (const sc of scopes) {
      for (const el of Array.from(
        sc.querySelectorAll(
          '[data-testid="col2-inbox-group-working"], [data-testid="inbox-section-working"], [data-testid="col2-inbox-group-waiting"], [data-testid="inbox-section-waiting"]',
        ),
      )) {
        if (visible(el)) forbidden.push(describe(el));
      }
      for (const grp of Array.from(sc.querySelectorAll('[data-testid^="col2-inbox-group-"]'))) {
        if (!visible(grp)) continue;
        const count = Array.from(
          grp.querySelectorAll('[data-testid^="col2-inbox-row-"], [data-testid^="col2-inbox-item-"]'),
        ).filter(visible).length;
        if (count === 0) emptyGroups.push(describe(grp));
      }
      for (const sec of Array.from(sc.querySelectorAll('[data-testid^="inbox-section-"]'))) {
        if (!visible(sec)) continue;
        const count = Array.from(
          sec.querySelectorAll('[data-testid^="inbox-item-"], [data-testid^="inbox-read-item-"]'),
        ).filter(visible).length;
        if (count === 0) emptyGroups.push(describe(sec));
      }
    }
    out.r1.inbox = {
      present: true,
      forbidden,
      emptyGroups,
    };
  } else {
    out.r1.inbox = { present: false };
  }

  const r1ChatDesktopEl = firstVisible('[data-testid="col2-chat-panel"]').el;
  const r1ChatMobileEl = firstVisible('[data-testid="mobile-comm-page"]').el;
  const r1ChatScope = r1ChatDesktopEl || r1ChatMobileEl;
  const r1MemberRows = r1ChatScope
    ? Array.from(
        r1ChatScope.querySelectorAll(
          '[data-testid^="comm-member-row-"], [data-testid^="v1-nav-bot-"], [data-testid="v1-nav-supervisor"], [data-testid="mobile-comm-supervisor-row"]',
        ),
      ).filter(visible)
    : [];
  if (r1ChatScope && r1MemberRows.length > 0) {
    const memberHeadings = [];
    for (const sec of Array.from(
      r1ChatScope.querySelectorAll(
        '[data-testid="col2-chat-group-bots"], [data-testid="col2-chat-group-humans"], [data-testid="mobile-comm-group-bots"], [data-testid="mobile-comm-group-humans"]',
      ),
    )) {
      if (!visible(sec)) continue;
      for (const hd of Array.from(sec.querySelectorAll("h1, h2, h3, h4, h5, h6, .gs-v5-master-group-head"))) {
        if (!visible(hd)) continue;
        const txt = (hd.textContent || "").trim();
        if (/^(机器人|协作成员)(\s*\d+)?$/.test(txt)) memberHeadings.push(`${txt} @ ${describe(hd)}`);
      }
    }
    const badAvatarSizes = [];
    const badBotBadges = [];
    const badExpandPositions = [];
    const visibleRestingExpand = [];
    const isDesktopChat = Boolean(r1ChatDesktopEl);
    for (const row of r1MemberRows) {
      const av = Array.from(row.querySelectorAll("[data-avatar-kind]")).find(visible);
      if (av) {
        const ar = av.getBoundingClientRect();
        if (Math.abs(ar.width - 40) > 1.5 || Math.abs(ar.height - 40) > 1.5) {
          badAvatarSizes.push(`${ar.width.toFixed(1)}x${ar.height.toFixed(1)} @ ${describe(row)}`);
        }
        if (av.getAttribute("data-avatar-kind") === "bot") {
          const avWrap = av.parentElement || row;
          const badge = Array.from(avWrap.querySelectorAll('[data-avatar-identity-badge="bot"]')).find(visible);
          if (!badge) {
            badBotBadges.push(`missing @ ${describe(row)}`);
          } else {
            const br = badge.getBoundingClientRect();
            const cx = ar.left + ar.width / 2;
            const cy = ar.top + ar.height / 2;
            if (!(br.left < cx && br.bottom >= cy)) {
              badBotBadges.push(`misplaced(bl=${br.left.toFixed(1)},bb=${br.bottom.toFixed(1)},cx=${cx.toFixed(1)},cy=${cy.toFixed(1)}) @ ${describe(row)}`);
            }
          }
        }
        const expandBtns = Array.from(
          row.querySelectorAll('[data-testid^="comm-member-expand-"], [data-testid="col2-chat-supervisor-expand"]'),
        ).filter((b) => {
          const cs = getComputedStyle(b);
          return cs.display !== "none" && cs.visibility !== "hidden" && b.getBoundingClientRect().width > 0;
        });
        for (const eb of expandBtns) {
          const er = eb.getBoundingClientRect();
          if (er.left <= ar.right - 0.5) {
            badExpandPositions.push(`left(${er.left.toFixed(1)}<=${ar.right.toFixed(1)}) @ ${describe(eb)}`);
          }
          if (isDesktopChat && eb.classList.contains("gs-comm-row-expand") && !row.matches(":hover")) {
            const op = parseFloat(getComputedStyle(eb).opacity);
            if (Number.isFinite(op) && op > 0.05) {
              visibleRestingExpand.push(`opacity=${op.toFixed(2)} @ ${describe(eb)}`);
            }
          }
        }
      }
    }
    out.r1.chat = {
      present: true,
      memberRowCount: r1MemberRows.length,
      memberHeadings,
      badAvatarSizes,
      badBotBadges,
      badExpandPositions,
      visibleRestingExpand,
    };
  } else {
    out.r1.chat = { present: false };
  }

  // ---- Trial Polish R2 DOM audits (3 conditional gates) ----
  const r2AvatarEls = Array.from(document.querySelectorAll("[data-avatar-kind]")).filter(visible);
  if (r2AvatarEls.length > 0) {
    const badShapes = [];
    const badRadii = [];
    const badFrames = [];
    for (const av of r2AvatarEls) {
      const shape = av.getAttribute("data-avatar-shape") || "";
      if (shape !== "circle") {
        badShapes.push(`${shape || "missing"} @ ${describe(av)}`);
      }
      const ar = av.getBoundingClientRect();
      const minSide = Math.min(ar.width, ar.height);
      if (minSide > 0) {
        const rawRad = getComputedStyle(av).borderTopLeftRadius || "0";
        const radPx = rawRad.includes("%")
          ? (parseFloat(rawRad) / 100) * minSide
          : parseFloat(rawRad);
        if (!Number.isFinite(radPx) || radPx < minSide * 0.45) {
          badRadii.push(`${rawRad}(min=${minSide.toFixed(1)}) @ ${describe(av)}`);
        }
      }
      if (av.querySelectorAll("rect[data-avatar-frame]").length > 0) {
        badFrames.push(describe(av));
      }
    }
    out.r2.avatars = {
      present: true,
      count: r2AvatarEls.length,
      badShapes,
      badRadii,
      badFrames,
    };
  } else {
    out.r2.avatars = { present: false };
  }

  const r2TriggerEl = firstVisible('[data-testid="account-menu-trigger"]').el;
  const r2PopoverEl = firstVisible('[data-testid="account-menu-popover"]').el;
  if (r2TriggerEl && r2PopoverEl) {
    const tr = r2TriggerEl.getBoundingClientRect();
    const pr = r2PopoverEl.getBoundingClientRect();
    const placement = r2PopoverEl.getAttribute("data-popover-placement") || "";
    const gapPx = tr.top - pr.bottom;
    const expectedLeft = Math.max(8, Math.min(tr.left, window.innerWidth - pr.width - 8));
    const leftDeltaPx = Math.abs(pr.left - expectedLeft);
    const inViewport =
      pr.left >= -1 &&
      pr.top >= -1 &&
      pr.right <= window.innerWidth + 1 &&
      pr.bottom <= window.innerHeight + 1;
    out.r2.accountPopover = {
      present: true,
      placement,
      gapPx,
      leftDeltaPx,
      inViewport,
    };
  } else {
    out.r2.accountPopover = { present: false };
  }

  const r2SwitcherEl = firstVisible('[data-testid="project-switcher-trigger"]').el;
  const r2GlobalSurfaceEl = firstVisible(
    '[data-testid="col2-global-comm-panel"], [data-testid="col2-global-tasks-panel"], [data-testid="col2-global-docs-panel"], [data-testid="col2-global-preview-panel"], [data-testid="all-projects-comm-view"], [data-testid="all-projects-preview-stage"], [data-testid="all-projects-preview-view"], [data-testid="global-board-mode-switcher"]',
  ).el;
  if (r2SwitcherEl && r2GlobalSurfaceEl) {
    const scopeBefore = r2SwitcherEl.getAttribute("data-scope") || "";
    let scopeAfter = scopeBefore;
    const r2ProbeBtn = firstVisible("[data-r2-inline-trigger]").el;
    if (r2ProbeBtn) {
      r2ProbeBtn.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          button: 0,
        }),
      );
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      scopeAfter = r2SwitcherEl.getAttribute("data-scope") || "";
    }
    const leakedSinglePanels = Array.from(
      document.querySelectorAll(
        '[data-testid="col2-chat-panel"], [data-testid="col2-work-panel"], [data-testid="col2-docs-panel"], [data-testid="col2-preview-panel"]',
      ),
    )
      .filter(visible)
      .map(describe);
    const legacyScopeControls = Array.from(
      document.querySelectorAll(
        '[data-testid="v1-nav-all-projects"], [data-testid="inbox-scope-project"], [data-testid="inbox-scope-all"]',
      ),
    )
      .filter(visible)
      .map(describe);
    out.r2.allProjectsScope = {
      present: true,
      scopeBefore,
      scopeAfter,
      leakedSinglePanels,
      legacyScopeControls,
    };
  } else {
    out.r2.allProjectsScope = { present: false };
  }

  // ---- Trial Polish R3 conditional DOM collectors ----
  const isCircularEl = (el) => {
    const ar = el.getBoundingClientRect();
    const minSide = Math.min(ar.width, ar.height);
    if (minSide <= 0) return { ok: true, reason: "" };
    const rawRad = getComputedStyle(el).borderTopLeftRadius || "0";
    const radPx = rawRad.includes("%")
      ? (parseFloat(rawRad) / 100) * minSide
      : parseFloat(rawRad);
    if (!Number.isFinite(radPx) || radPx < minSide * 0.45) {
      return { ok: false, reason: `${rawRad}(min=${minSide.toFixed(1)})` };
    }
    if (el.querySelectorAll("rect[data-avatar-frame]").length > 0) {
      return { ok: false, reason: "rect[data-avatar-frame]" };
    }
    if (el.hasAttribute("data-avatar-shape") || el.hasAttribute("data-avatar-kind")) {
      const shape = el.getAttribute("data-avatar-shape") || "";
      if (shape !== "circle") {
        return { ok: false, reason: `shape=${shape || "missing"}` };
      }
    }
    return { ok: true, reason: "" };
  };

  const r3BadgeEls = Array.from(
    document.querySelectorAll(
      '[data-avatar-kind], [data-avatar-shape], .gs-v2-proj-badge, .gs-mob-proj-badge, [data-testid^="col2-chat-group-avatar-"], [data-testid^="mobile-comm-group-avatar-"]',
    ),
  ).filter(visible);
  if (r3BadgeEls.length > 0) {
    const badItems = [];
    for (const el of r3BadgeEls) {
      const res = isCircularEl(el);
      if (!res.ok) badItems.push(`${res.reason} @ ${describe(el)}`);
    }
    out.r3.circularAvatarsBadges = {
      present: true,
      count: r3BadgeEls.length,
      badItems,
    };
  } else {
    out.r3.circularAvatarsBadges = { present: false };
  }

  const r3GlobalBoardEl = firstVisible('[data-testid="col2-global-board-panel"]').el;
  if (r3GlobalBoardEl) {
    const forbiddenIds = Array.from(
      r3GlobalBoardEl.querySelectorAll(
        '[data-testid="col2-studio-tool-workflows"], [data-testid="col2-studio-tool-studio"]',
      ),
    )
      .filter(visible)
      .map(describe);
    const txt = (r3GlobalBoardEl.textContent || "").replace(/\s+/g, " ");
    const forbiddenCopy = [];
    for (const word of ["工作流编排", "创意工作室", "创作工作室"]) {
      if (txt.includes(word)) forbiddenCopy.push(word);
    }
    out.r3.globalBoardIa = {
      present: true,
      forbiddenIds,
      forbiddenCopy,
    };
  } else {
    out.r3.globalBoardIa = { present: false };
  }

  const r3GlobalTeamEl = firstVisible('[data-testid="col2-global-team-panel"]').el;
  if (r3GlobalTeamEl) {
    const dupCollabVisible = Boolean(
      firstVisible('[data-testid="col2-global-team-panel"] [data-testid="col2-studio-group-collab"]').el,
    );
    const studioVisible = Boolean(
      firstVisible('[data-testid="col2-global-team-panel"] [data-testid="col2-studio-tool-studio"]').el,
    );
    const workflowsVisible = Boolean(
      firstVisible('[data-testid="col2-global-team-panel"] [data-testid="col2-studio-tool-workflows"]').el,
    );
    out.r3.globalTeamIa = {
      present: true,
      dupCollabVisible,
      studioVisible,
      workflowsVisible,
    };
  } else {
    out.r3.globalTeamIa = { present: false };
  }

  const r3SwitcherEl = firstVisible(
    '[data-testid="project-switcher-popover"], [data-testid="mobile-project-switcher-sheet"]',
  ).el;
  if (r3SwitcherEl) {
    const creatorBtn = Array.from(
      r3SwitcherEl.querySelectorAll(
        '[data-testid="project-switcher-creator-studio"], [data-testid="mobile-project-sheet-creator-studio"]',
      ),
    ).find(visible);
    const newProjBtn = Array.from(
      r3SwitcherEl.querySelectorAll(
        '[data-testid="project-switcher-create-project"], [data-testid="mobile-project-sheet-create-project"]',
      ),
    ).find(visible);
    const creatorText = (creatorBtn?.textContent || "").trim();
    const newProjText = (newProjBtn?.textContent || "").trim();
    const swBadges = Array.from(
      r3SwitcherEl.querySelectorAll(".gs-v2-proj-badge, .gs-mob-proj-badge"),
    ).filter(visible);
    const badBadges = [];
    for (const b of swBadges) {
      const res = isCircularEl(b);
      if (!res.ok) badBadges.push(`${res.reason} @ ${describe(b)}`);
    }
    out.r3.switcherFooter = {
      present: true,
      hasCreatorBtn: Boolean(creatorBtn),
      creatorText,
      hasNewProjBtn: Boolean(newProjBtn),
      newProjText,
      badgeCount: swBadges.length,
      badBadges,
    };
  } else {
    out.r3.switcherFooter = { present: false };
  }

  // ---- Trial Polish R5 conditional DOM collectors ----
  if (col1El) {
    const hasCollapseBtn = Array.from(
      col1El.querySelectorAll('[data-testid="rail-expand-toggle"]'),
    ).some(visible);
    const col1HandleEl = firstVisible('[data-testid="col1-resize-handle"]').el;
    out.r5.col1Drag = {
      present: true,
      hasCollapseBtn,
      hasResizeHandle: Boolean(col1HandleEl),
      handleCursor: col1HandleEl ? getComputedStyle(col1HandleEl).cursor : "",
    };
  } else {
    out.r5.col1Drag = { present: false };
  }

  if (col2El) {
    const collapseBtns = Array.from(
      document.querySelectorAll(
        '[data-testid="sidebar-collapse-button"], [data-testid="col2-collapse-btn"], [data-testid="col3-restore-col2-btn"], [data-testid="col2-restore-btn"], [data-3plus1-col="2"] button[aria-label*="收起列表栏"], [data-3plus1-col="2"] button[aria-label*="折叠"]',
      ),
    )
      .filter(visible)
      .map(describe);
    const col2HandleEl = firstVisible('[data-testid="left-sidebar-resize-handle"]').el;
    out.r5.col2NonCollapsible = {
      present: true,
      collapseBtns,
      hasResizeHandle: Boolean(col2HandleEl),
      handleCursor: col2HandleEl ? getComputedStyle(col2HandleEl).cursor : "",
    };
  } else {
    out.r5.col2NonCollapsible = { present: false };
  }

  const r5CommHeaderEl = firstVisible(
    '.gs-unified-chat-header, [data-testid="unified-chat-header"], [data-testid="supervisor-report-view"] header, [data-testid="member-chat-view"] header, [data-testid="group-chat-view"] header',
  ).el;
  if (r5CommHeaderEl) {
    const forbiddenButtons = [];
    for (const btn of Array.from(r5CommHeaderEl.querySelectorAll("button")).filter(visible)) {
      const tid = btn.getAttribute("data-testid") || "";
      const txt = (btn.textContent || "").replace(/\s+/g, " ").trim();
      const aria = btn.getAttribute("aria-label") || "";
      if (
        tid === "supervisor-open-overview-dock" ||
        tid === "supervisor-open-director-profile" ||
        tid === "member-chat-open-profile-btn" ||
        txt.includes("简报详情") ||
        txt.includes("成员列表") ||
        aria.includes("简报详情") ||
        aria.includes("成员列表")
      ) {
        forbiddenButtons.push(tid || txt || aria);
      }
    }
    const rightSlotEl =
      r5CommHeaderEl.querySelector('[data-unified-chat-header-right="true"]') ||
      r5CommHeaderEl.querySelector('[data-testid="right-dock-utility-cluster"]')?.parentElement ||
      null;
    const rightButtons = rightSlotEl
      ? Array.from(rightSlotEl.querySelectorAll("button")).filter(visible)
      : [];
    const rightButtonIds = rightButtons.map(
      (b) => b.getAttribute("data-testid") || (b.getAttribute("aria-label") || b.textContent || "").trim(),
    );
    out.r5.commHeaderClean = {
      present: true,
      col4Open,
      forbiddenButtons,
      rightButtonIds,
    };
  } else {
    out.r5.commHeaderClean = { present: false };
  }

  const r5GlobalCommTargets = Array.from(
    document.querySelectorAll(
      '[data-testid="col2-global-comm-panel"], [data-testid="all-projects-comm-view"], [data-testid="mobile-studio-pages-list"]',
    ),
  ).filter(visible);
  if (r5GlobalCommTargets.length > 0) {
    const forbiddenEls = Array.from(
      document.querySelectorAll(
        '[data-testid="col2-studio-tool-discussions"], [data-testid="mobile-studio-page-discussions"]',
      ),
    )
      .filter(visible)
      .map(describe);
    const hasForbiddenCopy = r5GlobalCommTargets.some((el) =>
      (el.textContent || "").includes("方案讨论室"),
    );
    const globalCommCol2Visible = Boolean(firstVisible('[data-testid="col2-global-comm-panel"]').el);
    const hasGlobalDispatch = Boolean(firstVisible('[data-testid="col2-studio-tool-global_chat"]').el);
    out.r5.globalCommNoDiscussions = {
      present: true,
      forbiddenEls,
      hasForbiddenCopy,
      globalCommCol2Visible,
      hasGlobalDispatch,
    };
  } else {
    out.r5.globalCommNoDiscussions = { present: false };
  }

  // ---- Trial Polish R6 conditional DOM collectors ----
  const r6ScrollbarThumbVar = getComputedStyle(document.documentElement)
    .getPropertyValue("--gs-scrollbar-thumb")
    .trim();
  const hasR6Shell = Boolean(
    r6ScrollbarThumbVar || document.documentElement.hasAttribute("data-r6-audit"),
  );
  const readAppRegion = (el) => {
    const cs = getComputedStyle(el);
    return (cs.getPropertyValue("-webkit-app-region") || cs.webkitAppRegion || cs.appRegion || "")
      .trim()
      .toLowerCase();
  };

  if (window.innerWidth >= 1024 && hasR6Shell) {
    const hdrEls = Array.from(
      document.querySelectorAll(
        '.gs-v5-col3-header, .gs-v2-page-header, [data-v2-page-header="true"], .gs-unified-chat-header, .gs-v5-master-header, .gs-v3-dock-header, .gs-v5-col4-header',
      ),
    ).filter(visible);
    if (hdrEls.length > 0) {
      const nonDragHeaders = [];
      const nonNoDragControls = [];
      for (const hdr of hdrEls) {
        if (readAppRegion(hdr) !== "drag") {
          nonDragHeaders.push(describe(hdr));
        }
        const ctrls = Array.from(
          hdr.querySelectorAll(
            'button, a, input, textarea, select, [role="button"], [role="tab"], [role="separator"], [data-resize-handle], [data-testid*="resize-handle"]',
          ),
        ).filter(visible);
        for (const ctrl of ctrls) {
          if (readAppRegion(ctrl) !== "no-drag") {
            nonNoDragControls.push(describe(ctrl));
          }
        }
      }
      out.r6.topbarDrag = {
        present: true,
        headerCount: hdrEls.length,
        nonDragHeaders,
        nonNoDragControls,
      };
    } else {
      out.r6.topbarDrag = { present: false };
    }
  } else {
    out.r6.topbarDrag = { present: false };
  }

  if (hasR6Shell) {
    let has5pxRule = false;
    let hasScrollingStateRule = false;
    const walkRules = (rules) => {
      if (!rules) return;
      for (const rule of Array.from(rules)) {
        const text = rule.cssText || "";
        const sel = rule.selectorText || "";
        if (sel.includes("::-webkit-scrollbar") && !sel.includes("thumb") && !sel.includes("button") && !sel.includes("track") && !sel.includes("corner") && /5px/.test(text)) {
          has5pxRule = true;
        }
        if (sel.includes("data-gs-scrolling") || text.includes('data-gs-scrolling="true"')) {
          hasScrollingStateRule = true;
        }
        if (rule.cssRules) walkRules(rule.cssRules);
      }
    };
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        walkRules(sheet.cssRules);
      } catch {
        // Ignore inaccessible cross-origin sheets
      }
    }
    out.r6.autoHideScrollbar = {
      present: true,
      hasThumbVar: Boolean(r6ScrollbarThumbVar),
      has5pxRule,
      hasScrollingStateRule,
    };
  } else {
    out.r6.autoHideScrollbar = { present: false };
  }

  const r6ModalEl = firstVisible(".gs-modal-fixed-height, .gs-modal-fixed-height-wizard").el;
  if (r6ModalEl) {
    const r1 = r6ModalEl.getBoundingClientRect();
    let heightDelta = 0;
    const probeTabs = Array.from(r6ModalEl.querySelectorAll("[data-r6-modal-tab-probe]")).filter(visible);
    if (probeTabs.length >= 2) {
      probeTabs[1].click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const r2 = r6ModalEl.getBoundingClientRect();
      heightDelta = Math.abs(r2.height - r1.height);
      probeTabs[0].click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }
    const hasScrollBody = Array.from(r6ModalEl.querySelectorAll("*")).some((node) => {
      if (!visible(node)) return false;
      const oy = getComputedStyle(node).overflowY;
      return oy === "auto" || oy === "scroll";
    });
    out.r6.fixedHeightModal = {
      present: true,
      heightPx: r1.height,
      viewportH: window.innerHeight,
      hasScrollBody,
      heightDelta,
      probedTabs: probeTabs.length >= 2,
    };
  } else {
    out.r6.fixedHeightModal = { present: false };
  }

  const r6GridEl = firstVisible('[data-testid="avatar-grid-unified"]').el;
  const r6ProfileAvEl = firstVisible('[data-testid="profile-header-avatar"]').el;
  const r6LegacyToggleEl = firstVisible('[data-testid="profile-avatar-toggle-btn"]').el;
  if (r6GridEl || r6ProfileAvEl || r6LegacyToggleEl) {
    const presetTiles = r6GridEl
      ? Array.from(r6GridEl.querySelectorAll('[data-testid^="avatar-modal-preset-studio-a-"]')).filter(visible).length
      : null;
    const hasTonePalette = Boolean(firstVisible('[data-testid="avatar-tone-palette"]').el);
    const gridScopeText = r6GridEl
      ? (r6GridEl.closest('[role="dialog"], [data-testid="avatar-picker-modal"]') || r6GridEl).textContent || ""
      : "";
    const hasLegacyCopy = /(12|24)\s*款/.test(gridScopeText);
    const profileAvatarIsButton = Boolean(
      r6ProfileAvEl &&
        (r6ProfileAvEl.tagName === "BUTTON" ||
          r6ProfileAvEl.getAttribute("role") === "button" ||
          r6ProfileAvEl.closest('button, [role="button"]')),
    );
    const hasExplicitSettingsBtn = r6ProfileAvEl
      ? Boolean(firstVisible('[data-testid="profile-avatar-settings-btn"], [data-testid="profile-avatar-settings-section"]').el)
      : true;
    out.r6.unifiedAvatars = {
      present: true,
      gridVisible: Boolean(r6GridEl),
      presetTiles,
      hasTonePalette,
      hasLegacyCopy,
      legacyToggleVisible: Boolean(r6LegacyToggleEl),
      profileVisible: Boolean(r6ProfileAvEl),
      profileAvatarIsButton,
      hasExplicitSettingsBtn,
    };
  } else {
    out.r6.unifiedAvatars = { present: false };
  }

  const r6ChatAvatars = Array.from(document.querySelectorAll('[data-chat-stream-avatar="true"]')).filter(visible);
  const r6BriefCards = Array.from(
    document.querySelectorAll('[data-testid="supervisor-brief-card"], [data-testid="supervisor-digest-bar"]'),
  ).filter(visible);
  if (r6ChatAvatars.length > 0 || r6BriefCards.length > 0) {
    const badAvatars = [];
    for (const av of r6ChatAvatars) {
      const ar = av.getBoundingClientRect();
      const rad = parseFloat(getComputedStyle(av).borderTopLeftRadius || "0");
      if (Math.abs(ar.width - 36) > 1.5 || Math.abs(ar.height - 36) > 1.5) {
        badAvatars.push(`size=${ar.width.toFixed(1)}x${ar.height.toFixed(1)}`);
      } else if (av.getAttribute("data-avatar-shape") !== "circle" || !(rad >= 16)) {
        badAvatars.push(`shape=${av.getAttribute("data-avatar-shape")} rad=${rad.toFixed(1)}`);
      }
    }
    const producerAsName = Array.from(document.querySelectorAll('[data-chat-sender-name="true"]'))
      .filter(visible)
      .filter((el) => (el.textContent || "").trim() === "制作人")
      .map(describe);
    const rawOwnerTitles = Array.from(document.querySelectorAll('[data-chat-sender-title="true"]'))
      .filter(visible)
      .filter((el) => /^owner$/i.test((el.textContent || "").trim()))
      .map(describe);
    const pinnedBriefs = [];
    const nonInlineCards = [];
    for (const bc of r6BriefCards) {
      if (bc.closest('header, [data-testid="supervisor-report-header"]')) {
        pinnedBriefs.push(describe(bc));
      }
      if (
        bc.getAttribute("data-testid") === "supervisor-brief-card" &&
        bc.getAttribute("data-brief-placement") !== "inline-message"
      ) {
        nonInlineCards.push(describe(bc));
      }
    }
    out.r6.chatIdentityAndBrief = {
      present: true,
      avatarCount: r6ChatAvatars.length,
      badAvatars,
      producerAsName,
      rawOwnerTitles,
      pinnedBriefs,
      nonInlineCards,
    };
  } else {
    out.r6.chatIdentityAndBrief = { present: false };
  }

  // ---- Trial Polish R7 settings reorg & unified plugins audit ----
  const r7SettingsSidebarEl = firstVisible('[data-testid="col2-settings-panel"], [data-testid="v1-settings-sidebar"]').el;
  const r7GroupEls = Array.from(document.querySelectorAll('[data-testid^="settings-nav-group-"]')).filter(visible);
  if (r7SettingsSidebarEl && r7GroupEls.length > 0) {
    const groupIds = r7GroupEls.map((el) => (el.getAttribute("data-testid") || "").replace("settings-nav-group-", ""));
    const itemIds = Array.from(
      document.querySelectorAll('[data-testid^="settings-nav-"]:not([data-testid^="settings-nav-group-"])'),
    )
      .filter(visible)
      .map((el) => (el.getAttribute("data-testid") || "").replace("settings-nav-", ""));
    out.r7.settingsNav = { present: true, groupIds, itemIds };
  } else {
    out.r7.settingsNav = { present: false };
  }

  const r7PluginStoreEl = firstVisible('[data-testid="settings-plugin-store-card"], #plugin-store').el;
  const r7LegacyMdTriggerEl = firstVisible('#settings-markdown-plugins-section, [data-testid="settings-markdown-plugins-section"]').el;
  if (r7PluginStoreEl || r7LegacyMdTriggerEl) {
    const legacyMarkdownEls = Array.from(
      document.querySelectorAll(
        '#settings-markdown-plugins-section, [data-testid="settings-markdown-plugins-section"], [data-testid="settings-markdown-plugins-card"], [data-testid^="settings-plugin-toggle-"]',
      ),
    )
      .filter(visible)
      .map(describe);
    const searchInput = firstVisible('[data-testid="plugin-store-search-input"]').el;
    const kindFilterEl = firstVisible('[data-testid="plugin-store-kind-filter"]').el;
    const isUnfiltered =
      !((searchInput?.value ?? "").trim()) &&
      (!kindFilterEl || /全部/.test((kindFilterEl.textContent ?? "").trim()));
    const pluginItemIds = Array.from(document.querySelectorAll('[data-testid^="plugin-store-item-"]'))
      .filter(visible)
      .map((el) => (el.getAttribute("data-testid") || "").replace("plugin-store-item-", ""));
    out.r7.pluginsUnified = {
      present: true,
      storeVisible: Boolean(r7PluginStoreEl),
      isUnfiltered,
      legacyMarkdownEls,
      pluginItemIds,
    };
  } else {
    out.r7.pluginsUnified = { present: false };
  }

  const r7SettingsViewEl = firstVisible('[data-testid="studio-settings-view"]').el;
  const r7ProModeTriggerEl = firstVisible('[data-testid="pro-mode-toggle"]').el;
  const r7BudgetTriggerEl = firstVisible('#settings-org-budget-link-section, [data-testid="settings-org-budget-link-card"]').el;
  if (r7SettingsViewEl || r7ProModeTriggerEl || r7BudgetTriggerEl) {
    const proModeEls = Array.from(
      document.querySelectorAll('[data-testid="pro-mode-toggle"], [data-testid="settings-pro-mode-toggle"]'),
    )
      .filter(visible)
      .map(describe);
    const deadSwitchEls = Array.from(
      document.querySelectorAll(
        '#settings-org-budget-link-section, [data-testid="settings-org-budget-link-card"], [data-testid^="org-feature-flag-"], [data-testid="settings-templates-manage-jump-btn"]',
      ),
    )
      .filter(visible)
      .map(describe);
    const hasProModeCopy = Boolean(r7SettingsViewEl && /专业工程视图/.test(r7SettingsViewEl.textContent || ""));
    out.r7.settingsClean = {
      present: true,
      proModeEls,
      deadSwitchEls,
      hasProModeCopy,
    };
  } else {
    out.r7.settingsClean = { present: false };
  }

  // ---- R4 Scheme A static DOM audit (single toggle collapsed + 36px A-class tool rail expanded) ----
  const isThreePlusOneShell = Boolean(col1El || col3CanvasEl || shellEl);
  if (isThreePlusOneShell) {
    const legacyHeaderBtns = Array.from(
      document.querySelectorAll(
        '[data-testid="header-tool-browser"], [data-testid="header-tool-preview"], [data-testid="header-tool-add-pane"], [data-testid="header-tool-launcher"]',
      ),
    )
      .filter(visible)
      .map(describe);
    const col3ToggleEls = Array.from(
      document.querySelectorAll('[data-testid="header-tool-dock-toggle"]'),
    ).filter(visible);
    const col3ToggleHasDigits = col3ToggleEls.some((el) => /\d/.test((el.textContent || "").trim()));
    const railEl = firstVisible('[data-testid="right-dock-tool-rail"]').el;
    const railRect = railEl ? rectOf(railEl) : null;
    const col4Rect = col4El ? rectOf(col4El) : null;
    const col4HdrEl = col4El
      ? firstVisible('[data-testid="right-dock-tab-bar"], [data-testid="col4-header"], .gs-v5-col4-header, .gs-col4-header').el
      : null;
    const col4HdrRect = col4HdrEl ? rectOf(col4HdrEl) : null;
    const col4HdrHasLauncher = Boolean(
      col4HdrEl &&
        Array.from(
          col4HdrEl.querySelectorAll(
            '[data-testid="header-tool-add-pane"], [data-testid="header-tool-launcher"], [data-testid="right-dock-tool-launcher"]',
          ),
        ).some(visible),
    );
    const ALLOWED_A_CLASS_KINDS = new Set(["browser", "game_preview", "connectors"]);
    const BANNED_B_CLASS_RE = /trace|project_overview|global_queue|needs_you_queue|执行轨迹|运行中控台|全局队列|待我拍板/i;
    const railButtons = railEl
      ? Array.from(railEl.querySelectorAll('button, [role="button"]')).filter(visible)
      : [];
    const railKinds = railButtons.map((btn) => ({
      kind: btn.getAttribute("data-tool-kind") || "",
      label: btn.getAttribute("aria-label") || (btn.textContent || "").trim(),
      testId: btn.getAttribute("data-testid") || "",
    }));
    const railBadKinds = railKinds.filter(
      (item) =>
        (item.kind && !ALLOWED_A_CLASS_KINDS.has(item.kind) && !item.testId.includes("-plugin-")) ||
        BANNED_B_CLASS_RE.test(`${item.kind} ${item.label} ${item.testId}`),
    );
    const emptyEl = firstVisible('[data-testid="right-dock-empty"]').el;
    const emptyBadCards = emptyEl
      ? Array.from(
          emptyEl.querySelectorAll(
            '[data-testid="right-dock-empty-open-trace"], [data-testid="right-dock-empty-open-overview"], [data-testid="right-dock-empty-open-queue"], [data-testid="right-dock-empty-open-needs-you"]',
          ),
        )
          .filter(visible)
          .map(describe)
      : [];
    const DIRECTIONAL_RE = /展开右侧|展开右侧栏|收起右侧栏|右侧栏|右栏/;
    const directionalHits = [];
    for (const el of [...col3ToggleEls, ...(col4El ? [col4El] : []), ...(railEl ? [railEl] : []), ...(emptyEl ? [emptyEl] : [])]) {
      const aria = el.getAttribute("aria-label") || "";
      if (DIRECTIONAL_RE.test(aria)) directionalHits.push(`aria="${aria}" @ ${describe(el)}`);
      for (const b of Array.from(el.querySelectorAll('button, [role="tablist"]')).filter(visible)) {
        const ba = b.getAttribute("aria-label") || "";
        const bt = b.getAttribute("title") || "";
        if (DIRECTIONAL_RE.test(ba) || DIRECTIONAL_RE.test(bt)) {
          directionalHits.push(`"${ba || bt}" @ ${describe(b)}`);
        }
      }
    }
    out.threePlusOne.dockSchemeA = {
      present: true,
      col4Open,
      legacyHeaderBtns,
      col3ToggleCount: col3ToggleEls.length,
      col3ToggleHasDigits,
      railVisible: Boolean(railEl),
      railWidth: railRect ? railRect.width : null,
      railTopBelowHeader: Boolean(railRect && col4HdrRect && railRect.top >= col4HdrRect.bottom - 1),
      railFlushRight: Boolean(railRect && col4Rect && Math.abs(railRect.right - col4Rect.right) <= 2),
      railCount: railButtons.length,
      railBadKinds,
      col4HdrHasLauncher,
      emptyBadCards,
      directionalHits,
    };
  } else {
    out.threePlusOne.dockSchemeA = { present: false };
  }

  probe.remove();
  return out;
}

export function buildAuditConfig(platform) {
  return {
    geometry: GEOMETRY_SPEC[platform] ?? [],
    multicaColorTokens: [...MULTICA_COLOR_TOKENS],
    bannedCopy: [...BANNED_COPY],
    countChipPattern: COUNT_CHIP_PATTERN,
    titleRowSelector: TITLE_ROW_SELECTOR,
    titleRowBannedChips: [...TITLE_ROW_BANNED_CHIPS],
    headerContainerSelector: HEADER_CONTAINER_SELECTOR,
  };
}

/**
 * Explicit allowlist for static banned-hex rule:
 * - apps/web/src/lib/themes.ts: historical theme preset swatch literals.
 * - apps/web/src/lib/user-avatars.ts: geometric SVG human avatar fill palette literals.
 * - apps/web/src/lib/bot-avatars.ts: geometric SVG bot avatar fill palette literals.
 */
const BANNED_HEX_ALLOWLIST = new Set([
  "apps/web/src/lib/themes.ts",
  "apps/web/src/lib/user-avatars.ts",
  "apps/web/src/lib/bot-avatars.ts",
]);

function stripAllowedCheckboxCheckmarkBlock(content) {
  return content.replace(/\.gs-checkbox:checked::after\s*\{[^}]*\}/g, (m) => " ".repeat(m.length));
}

/** Static source-text scanner for UI v3 iron laws (Gates 1 & 2 + anti-left-bar). */
export function auditStaticSourceText(content, filePath = "<memory>") {
  const hits = [];
  const normalizedPath = String(filePath).replace(/\\/g, "/");
  const pushMatches = (text, rule, regex) => {
    const re = new RegExp(regex.source, regex.flags);
    let m;
    while ((m = re.exec(text)) !== null) {
      hits.push({ rule, match: m[0], filePath });
    }
  };
  pushMatches(content, "typography:no-fractional-font-size", STATIC_GATE_PATTERNS.fractionalFontSize);
  pushMatches(content, "typography:min-font-size", STATIC_GATE_PATTERNS.subMinFontSize);
  pushMatches(content, "style:no-backdrop-filter", STATIC_GATE_PATTERNS.backdropFilter);
  pushMatches(content, "style:no-left-accent-border-tw", STATIC_GATE_PATTERNS.leftAccentBorderTw);
  pushMatches(
    stripAllowedCheckboxCheckmarkBlock(content),
    "style:no-left-accent-border-css",
    STATIC_GATE_PATTERNS.leftAccentBorderCss,
  );
  pushMatches(content, "style:no-left-inset-bar", STATIC_GATE_PATTERNS.leftInsetBarCss);
  pushMatches(content, "copy:no-directional-dock-label", STATIC_GATE_PATTERNS.directionalDockCopy);
  if (!BANNED_HEX_ALLOWLIST.has(normalizedPath)) {
    pushMatches(content, "color:banned-hex", BANNED_HEX_RE);
  }
  return { ok: hits.length === 0, hits };
}

export function runStaticSourceGates({
  rootDir = REPO_ROOT,
  includePaths = ["apps/web/src"],
} = {}) {
  const hits = [];
  const visited = [];
  const walk = (target) => {
    if (!fs.existsSync(target)) return;
    const st = fs.statSync(target);
    if (st.isDirectory()) {
      for (const name of fs.readdirSync(target)) {
        if (name === "node_modules" || name === "dist") continue;
        walk(path.join(target, name));
      }
      return;
    }
    if (!/\.(?:tsx?|css|mjs|jsx?)$/.test(target)) return;
    visited.push(path.relative(rootDir, target));
    const res = auditStaticSourceText(fs.readFileSync(target, "utf8"), path.relative(rootDir, target));
    hits.push(...res.hits);
  };
  for (const rel of includePaths) {
    walk(path.resolve(rootDir, rel));
  }
  return { ok: hits.length === 0, filesScanned: visited.length, hits };
}

/** Asserts 0px geometric variance across the 4 chat composer scenes (Gate 6). */
export function evaluateChatComposerParity(samples = []) {
  const fields = ["shellWidth", "shellRadius", "actionBarHeight", "sendButtonSize", "textareaFontSize"];
  if (samples.length < 2) {
    return { status: "SKIP", detail: `samples=${samples.length} (need >= 2 for parity)`, diffs: {} };
  }
  const diffs = {};
  const bad = [];
  for (const field of fields) {
    const vals = samples.map((s) => s.metrics?.[field]).filter((v) => typeof v === "number" && Number.isFinite(v));
    if (vals.length < 2) continue;
    const diff = Math.max(...vals) - Math.min(...vals);
    diffs[field] = diff;
    if (diff !== 0) {
      bad.push(`${field}: diff=${diff}px (${samples.map((s) => `${s.scene}=${s.metrics?.[field] ?? "n/a"}`).join(", ")})`);
    }
  }
  return {
    status: bad.length === 0 ? "PASS" : "FAIL",
    detail: bad.length === 0 ? `${samples.length} scenes identical (0px diff)` : bad.join(" | "),
    diffs,
  };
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
      await waitFor(browser, `document.readyState === "complete"`, 20_000, "document load");
      if (scriptId) {
        await browser.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: scriptId });
        scriptId = null;
      }
      await waitFor(browser, `document.querySelector('[data-testid="project-switcher-trigger"]')`, 10_000, "switcher trigger");
      await runStep(browser, { click: '[data-testid="project-switcher-trigger"]' });
      await waitFor(browser, `document.querySelector('[data-testid="project-switcher-popover"]')`, 5_000, "switcher popover");
      await sleep(200);
      const info = await evaluate(browser, `(() => {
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
      const routed = await waitFor(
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

// ---------------------------------------------------------------------------
// Node-side evaluation
// ---------------------------------------------------------------------------

function within(actual, expected, tol = 1) {
  return Math.abs(actual - expected) <= tol;
}

/** 把页面审计结果转换为断言列表：[{ id, status: PASS|FAIL|SKIP|WARN, detail }]。 */
export function evaluateAudit(
  audit,
  {
    platform,
    consoleErrors = [],
    exceptions = [],
    geometry = true,
    expectColdStartDockClosed = false,
  } = {},
) {
  const checks = [];
  const push = (id, status, detail = "") => checks.push({ id, status, detail });

  const errs = [...exceptions.map((e) => `exception: ${e}`), ...consoleErrors];
  push("console", errs.length === 0 ? "PASS" : "FAIL", errs.length ? errs.slice(0, 5).join(" | ") : "0 errors");

  const sw = Math.max(audit.scrollWidth, audit.docScrollWidth);
  push(
    "no-horizontal-scroll",
    sw <= audit.innerWidth ? "PASS" : "FAIL",
    `scrollWidth=${sw} innerWidth=${audit.innerWidth}`,
  );

  for (const spec of GEOMETRY_SPEC[platform] ?? []) {
    if (!geometry) {
      push(spec.id, "SKIP", "geometry disabled by recipe");
      continue;
    }
    const g = audit.geometry?.[spec.id];
    if (spec.kind === "absent") {
      if (!g || !g.visible) {
        push(spec.id, "SKIP", "shell scope not present");
        continue;
      }
      const hits = g.matches ?? [];
      push(
        spec.id,
        hits.length === 0 ? "PASS" : "FAIL",
        hits.length === 0 ? "legacy elements absent" : hits.slice(0, 6).join(" | "),
      );
      continue;
    }
    if (!g || !g.visible) {
      push(spec.id, "SKIP", g?.found ? "element hidden / not open" : "element not present");
      continue;
    }
    const r = g.rect;
    if (spec.kind === "sidebar-v2") {
      const expectWidth = g.collapsed ? spec.expectCollapsed : spec.expectExpanded;
      const ok = within(r.width, expectWidth, spec.tol ?? 1);
      push(
        spec.id,
        ok ? "PASS" : "FAIL",
        `width=${r.width.toFixed(1)} (expect ${expectWidth}, collapsed=${Boolean(g.collapsed)})`,
      );
    } else if (spec.kind === "shell-card") {
      const ratioMin = Math.floor(audit.innerWidth * (spec.minRatio ?? 0.78));
      const minWidth = audit.innerWidth >= 1440 ? Math.max(spec.minWidthAt1440 ?? 1120, ratioMin) : ratioMin;
      const ratio = audit.innerWidth > 0 ? (r.width / audit.innerWidth) * 100 : 0;
      push(
        spec.id,
        r.width >= minWidth - 1 ? "PASS" : "FAIL",
        `width=${r.width.toFixed(1)} (${ratio.toFixed(1)}%, min=${minWidth})`,
      );
    } else if (spec.kind === "mobile-tabs-v2") {
      const items = g.items ?? [];
      if (items.length !== spec.expectCount) {
        push(spec.id, "FAIL", `count=${items.length} (expect ${spec.expectCount})`);
        continue;
      }
      const widths = items.map((item) => item.width);
      const minH = Math.min(...items.map((item) => item.height));
      const diff = Math.max(...widths) - Math.min(...widths);
      const overflow = items.some((item) => item.left < -1 || item.right > audit.innerWidth + 1);
      const ok = diff <= (spec.maxWidthDiff ?? 4) && minH >= (spec.minHeight ?? 44) - 1 && !overflow;
      push(
        spec.id,
        ok ? "PASS" : "FAIL",
        `count=${items.length} widths=${widths.map((w) => w.toFixed(1)).join("/")} diff=${diff.toFixed(1)} minH=${minH.toFixed(1)} overflow=${overflow}`,
      );
    } else if (spec.kind === "segments-equal") {
      const segs = g.segments ?? [];
      if (segs.length < 2) {
        push(spec.id, "SKIP", `segments=${segs.length}`);
        continue;
      }
      const diff = Math.max(...segs) - Math.min(...segs);
      push(spec.id, diff <= 1 ? "PASS" : "FAIL", `segments=${segs.map((w) => w.toFixed(1)).join("/")} diff=${diff.toFixed(2)}`);
    } else if (spec.kind === "dock") {
      const okWidth = r.width >= spec.min - 1 && r.width <= spec.max + 1;
      const okOverlap = !g.main || g.main.right <= r.left + 1;
      push(
        spec.id,
        okWidth && okOverlap ? "PASS" : "FAIL",
        `width=${r.width.toFixed(1)} (340..680) mainRight=${g.main ? g.main.right.toFixed(1) : "n/a"} dockLeft=${r.left.toFixed(1)}`,
      );
    } else if (spec.kind === "bottom-anchored") {
      const ok = within(r.bottom, audit.innerHeight) && within(r.left, 0) && within(r.width, audit.innerWidth);
      push(spec.id, ok ? "PASS" : "FAIL", `bottom=${r.bottom.toFixed(1)}/${audit.innerHeight} left=${r.left.toFixed(1)} width=${r.width.toFixed(1)}`);
    } else if (spec.kind === "size") {
      const ok = within(r.width, spec.width) && within(r.height, spec.height);
      push(spec.id, ok ? "PASS" : "FAIL", `${r.width.toFixed(1)}×${r.height.toFixed(1)} (expect ${spec.width}×${spec.height})`);
    } else {
      const actual = r[spec.prop];
      push(spec.id, within(actual, spec.expect, spec.tol ?? 1) ? "PASS" : "FAIL", `${spec.prop}=${actual.toFixed(1)} (expect ${spec.expect})`);
    }
  }

  const parsed = (audit.colors ?? []).map((c) => ({ ...c, rgba: parseCssColor(c.color) }));
  const banned = parsed
    .map((c) => ({ ...c, hex: isBannedColor(c.rgba) }))
    .filter((c) => c.hex);
  push(
    "color:banned",
    banned.length === 0 ? "PASS" : "FAIL",
    banned.length ? banned.slice(0, 6).map((c) => `${c.prop} ${c.hex} @ ${c.sample}`).join(" | ") : `${parsed.length} colors audited`,
  );

  const tokenRgbs = Object.values(audit.tokens ?? {})
    .map(parseCssColor)
    .filter((c) => c && c[3] > 0)
    .map((c) => [c[0], c[1], c[2]]);
  if (tokenRgbs.length === 0) {
    push("color:token-background", "SKIP", "no Multica / --gs-* color tokens found on :root");
    push("color:token-text", "SKIP", "no Multica / --gs-* color tokens found on :root");
  } else {
    const offBg = parsed.filter(
      (c) => c.prop === "background-color" && c.rgba && c.rgba[3] > 0 && !matchesTokenSet(c.rgba, tokenRgbs),
    );
    push(
      "color:token-background",
      offBg.length === 0 ? "PASS" : "FAIL",
      offBg.length
        ? offBg.slice(0, 6).map((c) => `${c.color} ×${c.count} @ ${c.sample}`).join(" | ")
        : `${tokenRgbs.length} tokens`,
    );
    const offText = parsed.filter(
      (c) => c.prop === "color" && c.rgba && c.rgba[3] > 0 && !matchesTokenSet(c.rgba, tokenRgbs),
    );
    push(
      "color:token-text",
      offText.length === 0 ? "PASS" : "WARN",
      offText.length ? offText.slice(0, 4).map((c) => `${c.color} @ ${c.sample}`).join(" | ") : "all text colors on token set",
    );
  }

  push(
    "copy:banned-text",
    audit.bannedCopyHits.length === 0 ? "PASS" : "FAIL",
    audit.bannedCopyHits.join(", ") || "none",
  );
  push("copy:count-chip", audit.countChips.length === 0 ? "PASS" : "FAIL", audit.countChips.slice(0, 4).join(" | ") || "none");
  push(
    "copy:title-row-chip",
    audit.titleRowChips.length === 0 ? "PASS" : "FAIL",
    audit.titleRowChips.slice(0, 4).join(" | ") || "none",
  );

  // ---- Gate 1: zero fractional / <11px font sizes ----
  const fracFs = audit.fractionalFontSizes ?? [];
  push(
    "typography:no-fractional-font-size",
    fracFs.length === 0 ? "PASS" : "FAIL",
    fracFs.length ? fracFs.slice(0, 6).join(" | ") : "0 fractional font sizes",
  );
  const subMinFs = audit.subMinFontSizes ?? [];
  push(
    "typography:min-font-size",
    subMinFs.length === 0 ? "PASS" : "FAIL",
    subMinFs.length ? subMinFs.slice(0, 6).join(" | ") : "all >= 11px",
  );

  // ---- Gate 2: zero backdrop-filter ----
  const bfHits = audit.backdropFilterHits ?? [];
  push(
    "style:no-backdrop-filter",
    bfHits.length === 0 ? "PASS" : "FAIL",
    bfHits.length ? bfHits.slice(0, 6).join(" | ") : "0 backdrop-filter",
  );

  // ---- Gate 3: header button height ∈ {24,28,32,48} & center Y spread <= 4px ----
  const headerGroups = audit.headerButtons ?? [];
  if (!geometry || headerGroups.length === 0) {
    push("header:button-heights", "SKIP", !geometry ? "geometry disabled by recipe" : "no header buttons visible");
    push("header:button-center-y-spread", "SKIP", !geometry ? "geometry disabled by recipe" : "no header buttons visible");
  } else {
    const badHeights = [];
    const badSpreads = [];
    let maxSpread = 0;
    for (const grp of headerGroups) {
      const centers = [];
      for (const b of grp.buttons ?? []) {
        centers.push(b.centerY);
        const okH = ALLOWED_HEADER_BUTTON_HEIGHTS.some((h) => within(b.height, h, 0.5));
        if (!okH) badHeights.push(`${b.height.toFixed(1)}px @ ${b.sample}`);
      }
      if (centers.length >= 2) {
        const spread = Math.max(...centers) - Math.min(...centers);
        maxSpread = Math.max(maxSpread, spread);
        if (spread > HEADER_CENTER_Y_MAX_SPREAD) {
          badSpreads.push(`spread=${spread.toFixed(1)}px @ ${grp.header}`);
        }
      }
    }
    push(
      "header:button-heights",
      badHeights.length === 0 ? "PASS" : "FAIL",
      badHeights.length ? badHeights.slice(0, 6).join(" | ") : `allowed={${ALLOWED_HEADER_BUTTON_HEIGHTS.join(",")}}`,
    );
    push(
      "header:button-center-y-spread",
      badSpreads.length === 0 ? "PASS" : "FAIL",
      badSpreads.length ? badSpreads.slice(0, 4).join(" | ") : `maxSpread=${maxSpread.toFixed(1)}px <= ${HEADER_CENTER_Y_MAX_SPREAD}px`,
    );
  }

  // ---- Gate 4: zero >4 Han-char boxed L4 buttons ----
  const longBtns = audit.longBoxedButtons ?? [];
  push(
    "button:no-long-boxed-l4",
    longBtns.length === 0 ? "PASS" : "FAIL",
    longBtns.length ? longBtns.slice(0, 6).join(" | ") : "0 long boxed buttons",
  );

  // ---- Gate 5: all icon-only buttons have aria-label ----
  const unlabeled = audit.unlabeledIconButtons ?? [];
  push(
    "a11y:icon-button-aria-label",
    unlabeled.length === 0 ? "PASS" : "FAIL",
    unlabeled.length ? unlabeled.slice(0, 6).join(" | ") : "all icon buttons labeled",
  );

  // ---- Gate 6: unique numeric inbox badge + optional cold-start right-dock closed ----
  const allowedBadgeId = platform === "mobile" ? "mobile-tab-inbox-badge" : "v1-nav-inbox-badge";
  const badges = audit.numericBadges ?? [];
  const illegalBadges = badges.filter((b) => b.testId !== allowedBadgeId);
  const badgeOk = illegalBadges.length === 0 && badges.length <= 1;
  push(
    "badge:unique-numeric-inbox",
    badgeOk ? "PASS" : "FAIL",
    badgeOk
      ? `${badges.length} numeric badge (allowed=${allowedBadgeId})`
      : badges.slice(0, 6).map((b) => `${b.testId || "<no-testid>"}=${b.text} @ ${b.sample}`).join(" | "),
  );

  const leftBars = audit.leftAccentBars ?? [];
  push(
    "style:no-left-accent-bar",
    leftBars.length === 0 ? "PASS" : "FAIL",
    leftBars.length ? leftBars.slice(0, 6).join(" | ") : "0 left accent bars",
  );

  const strayBtns = audit.strayBoxedButtons ?? [];
  push(
    "button:no-stray-boxed-controls",
    strayBtns.length === 0 ? "PASS" : "FAIL",
    strayBtns.length ? strayBtns.slice(0, 6).join(" | ") : "0 stray boxed buttons",
  );

  if (expectColdStartDockClosed) {
    push(
      "dock:cold-start-closed",
      !audit.rightDockVisible ? "PASS" : "FAIL",
      audit.rightDockVisible ? "right dock open on cold start" : "right dock closed on cold start",
    );
  }

  // ---- v7.0 3+1 spatial & dock gates (desktop only; graceful SKIP on bare/pre-3+1) ----
  if (platform === "desktop") {
    const tpo = audit.threePlusOne ?? {};

    // 1. col1:rail-width
    if (!geometry || !tpo.col1?.present) {
      push("col1:rail-width", "SKIP", !geometry ? "geometry disabled by recipe" : "3+1 col1 rail not present");
    } else {
      const autoCollapseRequired = Boolean(tpo.col1.col4Open && audit.innerWidth <= 1680);
      const expectWidth = autoCollapseRequired ? 52 : tpo.col1.expanded ? 180 : 52;
      const actualWidth = tpo.col1.rect?.width ?? 0;
      const okWidth = within(actualWidth, expectWidth, 1);
      const okOverflow = !tpo.col1.overflowY;
      const autoCollapseViolation = autoCollapseRequired && tpo.col1.expanded;
      push(
        "col1:rail-width",
        okWidth && okOverflow && !autoCollapseViolation ? "PASS" : "FAIL",
        `width=${actualWidth.toFixed(1)} (expect ${expectWidth}, mode=${tpo.col1.mode}, scrollH=${tpo.col1.scrollHeight}/${tpo.col1.clientHeight}, overflow=${Boolean(tpo.col1.overflowY)}, col4Open=${Boolean(tpo.col1.col4Open)}, vw=${audit.innerWidth}${autoCollapseViolation ? ", autoCollapseRequired=true" : ""})`,
      );
    }

    // 2. col2:unified-no-nested-sidebar
    if (!geometry || !tpo.col2?.shellPresent) {
      push("col2:unified-no-nested-sidebar", "SKIP", !geometry ? "geometry disabled by recipe" : "3+1 shell not present");
    } else {
      const nested = tpo.col2.nestedSidebars ?? [];
      const w = tpo.col2.col2Width;
      const okCol2Width = !tpo.col2.col2Visible || (typeof w === "number" && w >= 219 && w <= 321);
      const ok = nested.length === 0 && okCol2Width;
      push(
        "col2:unified-no-nested-sidebar",
        ok ? "PASS" : "FAIL",
        ok
          ? `0 nested sidebars${tpo.col2.col2Visible ? `, col2=${w.toFixed(1)}px` : ", col2 collapsed"}`
          : `${nested.length ? `nested=[${nested.slice(0, 4).join(" | ")}]` : "0 nested"}${!okCol2Width ? ` col2Width=${w} (expect 220..320)` : ""}`,
      );
    }

    // 3. col3:canvas-ratio
    if (!geometry || !tpo.col3?.present) {
      push("col3:canvas-ratio", "SKIP", !geometry ? "geometry disabled by recipe" : "3+1 col3 canvas not present");
    } else {
      const w = tpo.col3.rect?.width ?? 0;
      const ratio = audit.innerWidth > 0 ? w / audit.innerWidth : 0;
      let ok;
      let ruleDetail;
      if (tpo.col3.col4Open) {
        ok = w >= 519;
        ruleDetail = "min=520px with col4 open";
      } else if (audit.innerWidth >= 1440 && !tpo.col3.col1Expanded) {
        ok = ratio >= 0.7795 && w >= 1119;
        ruleDetail = "min=78% / 1120px default";
      } else {
        ok = w >= 519;
        ruleDetail = "min=520px";
      }
      push(
        "col3:canvas-ratio",
        ok ? "PASS" : "FAIL",
        `width=${w.toFixed(1)} (${(ratio * 100).toFixed(1)}%, ${ruleDetail}, col4Open=${Boolean(tpo.col3.col4Open)}, col1Expanded=${Boolean(tpo.col3.col1Expanded)})`,
      );
    }

    // 4. dock:scheme-a-single-toggle-and-rail
    if (!geometry || !tpo.dockSchemeA?.present) {
      push("dock:scheme-a-single-toggle-and-rail", "SKIP", !geometry ? "geometry disabled by recipe" : "3+1 shell not present");
    } else {
      const ds = tpo.dockSchemeA;
      const issues = [];
      if ((ds.legacyHeaderBtns ?? []).length > 0) {
        issues.push(`legacy=[${ds.legacyHeaderBtns.slice(0, 4).join(",")}]`);
      }
      if ((ds.directionalHits ?? []).length > 0) {
        issues.push(`directional=[${ds.directionalHits.slice(0, 3).join(" | ")}]`);
      }
      if (!ds.col4Open) {
        if (ds.col3ToggleCount !== 1) issues.push(`collapsed toggleCount=${ds.col3ToggleCount} (expect 1)`);
        if (ds.col3ToggleHasDigits) issues.push("toggle contains numeric badge");
        if (ds.railVisible) issues.push("tool rail leaked while collapsed");
      } else {
        if (ds.col3ToggleCount !== 0) issues.push(`expanded duplicate col3ToggleCount=${ds.col3ToggleCount}`);
        if (ds.col4HdrHasLauncher) issues.push("col4 header has duplicate + launcher");
        if (!ds.railVisible) {
          issues.push("missing right-dock-tool-rail");
        } else {
          if (ds.railWidth === null || Math.abs(ds.railWidth - 36) > 2) {
            issues.push(`railW=${ds.railWidth} (expect 36±2)`);
          }
          if (!ds.railTopBelowHeader) issues.push("rail not below 48px col4 header");
          if (!ds.railFlushRight) issues.push("rail not flush to col4 right edge");
          if ((ds.railBadKinds ?? []).length > 0) {
            issues.push(`railBadKinds=[${ds.railBadKinds.map((k) => k.kind || k.label).join(",")}]`);
          }
        }
        if ((ds.emptyBadCards ?? []).length > 0) {
          issues.push(`emptyBadCards=[${ds.emptyBadCards.join(",")}]`);
        }
      }
      push(
        "dock:scheme-a-single-toggle-and-rail",
        issues.length === 0 ? "PASS" : "FAIL",
        issues.length === 0
          ? ds.col4Open
            ? `expanded rail=${ds.railWidth}px (${ds.railCount} A-class tools), below header, 0 legacy/directional`
            : "collapsed single toggle, 0 legacy/digits/rail/directional"
          : issues.join(" | "),
      );
    }

    // 5. win:dynamic-138px-inset
    if (!geometry || !tpo.winInset?.applicable) {
      push("win:dynamic-138px-inset", "SKIP", !geometry ? "geometry disabled by recipe" : "non-macOS Electron frameless shell inactive");
    } else {
      const wi = tpo.winInset;
      const varOk = (wi.insetVarPx ?? 0) >= 136;
      const rightLimit = audit.innerWidth - 138 + 2;
      if (!wi.col4Open) {
        const col3HasInset = wi.col3PaddingRight !== null && wi.col3PaddingRight >= 138;
        const col3Clear = wi.col3MaxBtnRight === null || wi.col3MaxBtnRight <= rightLimit;
        const ok = varOk && col3HasInset && col3Clear;
        push(
          "win:dynamic-138px-inset",
          ok ? "PASS" : "FAIL",
          `col4Open=false var=${wi.insetVarPx}px col3Pr=${wi.col3PaddingRight ?? "n/a"}px col3BtnMaxR=${wi.col3MaxBtnRight?.toFixed(1) ?? "n/a"}/${rightLimit.toFixed(1)}`,
        );
      } else {
        const col3Dropped = wi.col3PaddingRight !== null && wi.col3PaddingRight < 80;
        const col4HasInset = wi.col4PaddingRight !== null && wi.col4PaddingRight >= 138;
        const col4Clear = wi.col4MaxBtnRight === null || wi.col4MaxBtnRight <= rightLimit;
        const col4MinW = wi.col4Width === null || wi.col4Width >= 339;
        const ok = varOk && col3Dropped && col4HasInset && col4Clear && col4MinW;
        push(
          "win:dynamic-138px-inset",
          ok ? "PASS" : "FAIL",
          `col4Open=true var=${wi.insetVarPx}px col3Pr=${wi.col3PaddingRight ?? "n/a"}px col4Pr=${wi.col4PaddingRight ?? "n/a"}px col4W=${wi.col4Width?.toFixed(1) ?? "n/a"} col4BtnMaxR=${wi.col4MaxBtnRight?.toFixed(1) ?? "n/a"}/${rightLimit.toFixed(1)}`,
        );
      }
    }
  }

  // ---- v8.0 automated DOM gates ----
  const v8 = audit.v8 ?? {};
  if (!v8.composer?.present) {
    push("composer:single-plus-trigger", "SKIP", "no chat composer visible");
  } else {
    const plusCount = v8.composer.plusTriggerCount ?? 0;
    const legacy = v8.composer.legacyControls ?? [];
    const extras = v8.composer.extraLeftButtons ?? [];
    const ok = plusCount === 1 && legacy.length === 0 && extras.length === 0;
    push(
      "composer:single-plus-trigger",
      ok ? "PASS" : "FAIL",
      ok
        ? "1 [+] trigger, 0 legacy/extra controls"
        : `plus=${plusCount} legacy=[${legacy.slice(0, 3).join(", ")}] extra=[${extras.slice(0, 3).join(", ")}]`,
    );
  }

  if (!v8.outline?.present) {
    push("outline:overlay-zero-layout-shift", "SKIP", "no minimap outline visible");
  } else {
    const ol = v8.outline;
    const railPosOk = ol.railPosition === "absolute" || ol.railPosition === "fixed";
    const railWidthOk = typeof ol.railWidth === "number" && ol.railWidth <= 24;
    const shiftOk = (ol.layoutShiftPx ?? 0) <= 0.5;
    const pop = ol.popover ?? {};
    const popPosOk = !pop.visible || pop.position === "absolute" || pop.position === "fixed";
    const popBlurOk = !pop.visible || (pop.backdropFilter || "none") === "none";
    const ok = railPosOk && railWidthOk && shiftOk && popPosOk && popBlurOk;
    push(
      "outline:overlay-zero-layout-shift",
      ok ? "PASS" : "FAIL",
      `railPos=${ol.railPosition} railW=${ol.railWidth}px shift=${ol.layoutShiftPx ?? 0}px popPos=${pop.position ?? "hidden"} popBlur=${pop.backdropFilter ?? "none"}`,
    );
  }

  if (platform === "mobile") {
    const leaks = v8.mobileDesktopDockLeak ?? [];
    push(
      "mobile:no-desktop-dock-cluster",
      leaks.length === 0 ? "PASS" : "FAIL",
      leaks.length === 0 ? "0 desktop dock controls on mobile" : leaks.slice(0, 4).join(" | "),
    );
  }

  const walls = v8.exposedChipWalls ?? [];
  push(
    "filters:no-exposed-chip-wall",
    walls.length === 0 ? "PASS" : "FAIL",
    walls.length === 0 ? "0 exposed chip walls" : walls.slice(0, 4).join(" | "),
  );

  // ---- Trial Polish R1 conditional DOM gates ----
  const r1 = audit.r1 ?? {};

  if (!r1.rail?.present) {
    push("rail:minimal-top-collapse-single-avatar", "SKIP", "Col 1 R1 zones not present");
  } else {
    const rr = r1.rail;
    const issues = [];
    if (rr.toggleInZoneA) issues.push("rail-expand-toggle still in zone A");
    if (rr.toggleInZoneC) issues.push("rail-expand-toggle still in zone C");
    const ids = rr.zoneCButtonIds ?? [];
    if (ids.length !== 1 || ids[0] !== "account-menu-trigger") {
      issues.push(`zoneC=[${ids.join(",")}] (expect [account-menu-trigger])`);
    }
    if ((rr.removedBottom ?? []).length > 0) {
      issues.push(`removed=[${rr.removedBottom.slice(0, 4).join(", ")}]`);
    }
    push(
      "rail:minimal-top-collapse-single-avatar",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? "0 rail-expand-toggle buttons, single account-menu-trigger in Zone C" : issues.join(" | "),
    );
  }

  if (!r1.board?.present) {
    push("board:done-no-fold-bar-and-hide-empty", "SKIP", "kanban board not visible");
  } else {
    const rb = r1.board;
    const issues = [];
    if ((rb.foldBars ?? []).length > 0) issues.push(`foldBars=[${rb.foldBars.slice(0, 4).join(", ")}]`);
    if (rb.completedVisible && (rb.completedCardCount ?? 0) === 0) {
      issues.push("kanban-column-completed visible with 0 cards");
    }
    push(
      "board:done-no-fold-bar-and-hide-empty",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0
        ? `0 fold bars, completedVisible=${Boolean(rb.completedVisible)} cards=${rb.completedCardCount ?? 0}`
        : issues.join(" | "),
    );
  }

  if (!r1.docs?.present) {
    push("docs:single-filter-and-default-collapsed", "SKIP", "col2-docs-panel not visible");
  } else {
    const rd = r1.docs;
    const issues = [];
    if ((rd.legacyFilters ?? []).length > 0) issues.push(`legacyFilters=[${rd.legacyFilters.slice(0, 4).join(", ")}]`);
    if (!rd.hasSearchInput) issues.push("missing search input");
    if (!rd.hasLedgersToggle) issues.push("missing col2-docs-group-ledgers-toggle");
    if ((rd.missingAriaExpanded ?? []).length > 0) issues.push(`missing aria-expanded=[${rd.missingAriaExpanded.slice(0, 3).join(", ")}]`);
    if (!rd.searchValue && (rd.expandedCount ?? 0) > 1) {
      issues.push(`expandedCount=${rd.expandedCount} (expect <= 1 when search empty)`);
    }
    push(
      "docs:single-filter-and-default-collapsed",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? `single search input, expanded=${rd.expandedCount ?? 0}/${rd.toggleCount ?? 0}` : issues.join(" | "),
    );
  }

  if (!r1.preview?.present) {
    push("preview:col2-artifacts-only", "SKIP", "col2-preview-panel not visible");
  } else {
    const rp = r1.preview;
    const issues = [];
    if ((rp.legacyControls ?? []).length > 0) issues.push(`legacyControls=[${rp.legacyControls.slice(0, 4).join(", ")}]`);
    if ((rp.invalidGroups ?? []).length > 0) issues.push(`invalidGroups=[${rp.invalidGroups.join(", ")}]`);
    if ((rp.groupCount ?? 0) === 0 && !rp.emptyVisible) issues.push("neither artifact groups nor empty state visible");
    push(
      "preview:col2-artifacts-only",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? `groups=${rp.groupCount ?? 0}, empty=${Boolean(rp.emptyVisible)}` : issues.join(" | "),
    );
  }

  if (!r1.inbox?.present) {
    push("inbox:zero-working-and-empty-groups", "SKIP", "inbox not visible");
  } else {
    const ri = r1.inbox;
    const issues = [];
    if ((ri.forbidden ?? []).length > 0) issues.push(`forbidden=[${ri.forbidden.slice(0, 4).join(", ")}]`);
    if ((ri.emptyGroups ?? []).length > 0) issues.push(`emptyGroups=[${ri.emptyGroups.slice(0, 4).join(", ")}]`);
    push(
      "inbox:zero-working-and-empty-groups",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? "0 working/waiting groups, 0 empty groups" : issues.join(" | "),
    );
  }

  if (!r1.chat?.present) {
    push("chat:40px-avatar-bot-badge-right-expand", "SKIP", "chat member list not visible");
  } else {
    const rc = r1.chat;
    const issues = [];
    if ((rc.memberHeadings ?? []).length > 0) issues.push(`headings=[${rc.memberHeadings.slice(0, 3).join(", ")}]`);
    if ((rc.badAvatarSizes ?? []).length > 0) issues.push(`avatarSizes=[${rc.badAvatarSizes.slice(0, 3).join(", ")}]`);
    if ((rc.badBotBadges ?? []).length > 0) issues.push(`botBadges=[${rc.badBotBadges.slice(0, 3).join(", ")}]`);
    if ((rc.badExpandPositions ?? []).length > 0) issues.push(`expandPos=[${rc.badExpandPositions.slice(0, 3).join(", ")}]`);
    if ((rc.visibleRestingExpand ?? []).length > 0) issues.push(`restingExpand=[${rc.visibleRestingExpand.slice(0, 3).join(", ")}]`);
    push(
      "chat:40px-avatar-bot-badge-right-expand",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? `${rc.memberRowCount} member rows verified (40px, bot badge BL, right hover expand)` : issues.join(" | "),
    );
  }

  // ---- Trial Polish R2 conditional DOM gates ----
  const r2 = audit.r2 ?? {};

  if (!r2.avatars?.present) {
    push("avatar:all-circular-frame", "SKIP", "no [data-avatar-kind] avatars visible");
  } else {
    const ra = r2.avatars;
    const issues = [];
    if ((ra.badShapes ?? []).length > 0) issues.push(`shapes=[${ra.badShapes.slice(0, 3).join(", ")}]`);
    if ((ra.badRadii ?? []).length > 0) issues.push(`radii=[${ra.badRadii.slice(0, 3).join(", ")}]`);
    if ((ra.badFrames ?? []).length > 0) issues.push(`rectFrames=[${ra.badFrames.slice(0, 3).join(", ")}]`);
    push(
      "avatar:all-circular-frame",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? `${ra.count} avatars circular (rounded-full, 0 rect frames)` : issues.join(" | "),
    );
  }

  if (!r2.accountPopover?.present) {
    push("popover:account-menu-above-trigger", "SKIP", "account-menu-popover not open");
  } else {
    const rp = r2.accountPopover;
    const issues = [];
    if (rp.placement !== "top-start") issues.push(`placement=${rp.placement || "missing"} (expect top-start)`);
    if (!(typeof rp.gapPx === "number" && rp.gapPx >= -1 && rp.gapPx <= 24)) {
      issues.push(`gapPx=${typeof rp.gapPx === "number" ? rp.gapPx.toFixed(1) : "n/a"} (expect -1..24)`);
    }
    if (!(typeof rp.leftDeltaPx === "number" && rp.leftDeltaPx <= 16)) {
      issues.push(`leftDeltaPx=${typeof rp.leftDeltaPx === "number" ? rp.leftDeltaPx.toFixed(1) : "n/a"} (expect <=16)`);
    }
    if (!rp.inViewport) issues.push("popover clipped outside viewport");
    push(
      "popover:account-menu-above-trigger",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0
        ? `top-start gap=${rp.gapPx.toFixed(1)}px leftDelta=${rp.leftDeltaPx.toFixed(1)}px inViewport=true`
        : issues.join(" | "),
    );
  }

  if (!r2.allProjectsScope?.present) {
    push("scope:all-projects-inline-stay-global", "SKIP", "global all-projects surface not visible");
  } else {
    const rs = r2.allProjectsScope;
    const issues = [];
    if (rs.scopeBefore !== "all") issues.push(`scopeBefore=${rs.scopeBefore || "missing"} (expect all)`);
    if (rs.scopeAfter !== "all") issues.push(`scopeAfter=${rs.scopeAfter || "missing"} (expect all)`);
    if ((rs.leakedSinglePanels ?? []).length > 0) {
      issues.push(`leakedSinglePanels=[${rs.leakedSinglePanels.slice(0, 3).join(", ")}]`);
    }
    if ((rs.legacyScopeControls ?? []).length > 0) {
      issues.push(`legacyScopeControls=[${rs.legacyScopeControls.slice(0, 3).join(", ")}]`);
    }
    push(
      "scope:all-projects-inline-stay-global",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0
        ? "data-scope stayed 'all' inline with 0 leaked single-project panels"
        : issues.join(" | "),
    );
  }

  // ---- Trial Polish R3 conditional DOM gates ----
  const r3 = audit.r3 ?? {};

  if (!r3.circularAvatarsBadges?.present) {
    push("r3:all-avatars-badges-circular", "SKIP", "no avatars or project/group badges visible");
  } else {
    const rb = r3.circularAvatarsBadges;
    const issues = rb.badItems ?? [];
    push(
      "r3:all-avatars-badges-circular",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0
        ? `${rb.count} avatars/project/group badges circular`
        : issues.slice(0, 4).join(" | "),
    );
  }

  if (!r3.globalBoardIa?.present) {
    push("r3:global-board-no-workflow-or-studio", "SKIP", "col2-global-board-panel not visible");
  } else {
    const rg = r3.globalBoardIa;
    const issues = [];
    if ((rg.forbiddenIds ?? []).length > 0) issues.push(`ids=[${rg.forbiddenIds.slice(0, 3).join(", ")}]`);
    if ((rg.forbiddenCopy ?? []).length > 0) issues.push(`copy=[${rg.forbiddenCopy.join(", ")}]`);
    push(
      "r3:global-board-no-workflow-or-studio",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? "global board excludes workflows & creator studio" : issues.join(" | "),
    );
  }

  if (!r3.globalTeamIa?.present) {
    push("r3:global-team-sole-workflow-no-dup-collab", "SKIP", "col2-global-team-panel not visible");
  } else {
    const rt = r3.globalTeamIa;
    const issues = [];
    if (rt.dupCollabVisible) issues.push("duplicate col2-studio-group-collab visible");
    if (rt.studioVisible) issues.push("col2-studio-tool-studio visible in team");
    if (!rt.workflowsVisible) issues.push("col2-studio-tool-workflows missing from team");
    push(
      "r3:global-team-sole-workflow-no-dup-collab",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? "global team uniquely hosts workflows with 0 dup collab group" : issues.join(" | "),
    );
  }

  if (!r3.switcherFooter?.present) {
    push("r3:switcher-footer-creator-and-new-project", "SKIP", "project switcher popover/sheet not open");
  } else {
    const rs = r3.switcherFooter;
    const issues = [];
    if (!rs.hasCreatorBtn || !rs.creatorText.includes("创意工作室")) {
      issues.push(`creatorBtn=${rs.hasCreatorBtn ? rs.creatorText : "missing"}`);
    }
    if (!rs.hasNewProjBtn || !rs.newProjText.includes("新建项目")) {
      issues.push(`newProjBtn=${rs.hasNewProjBtn ? rs.newProjText : "missing"}`);
    }
    if ((rs.badBadges ?? []).length > 0) {
      issues.push(`badBadges=[${rs.badBadges.slice(0, 3).join(", ")}]`);
    }
    push(
      "r3:switcher-footer-creator-and-new-project",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0
        ? `switcher footer has 创意工作室 + 新建项目, ${rs.badgeCount} badges circular`
        : issues.join(" | "),
    );
  }

  // ---- Trial Polish R5 conditional DOM gates ----
  const r5 = audit.r5 ?? {};

  if (!r5.col1Drag?.present) {
    push("r5:col1-no-collapse-btn-has-resize-handle", "SKIP", "Col 1 rail not present");
  } else {
    const c1 = r5.col1Drag;
    const issues = [];
    if (c1.hasCollapseBtn) issues.push("rail-expand-toggle still visible");
    if (!c1.hasResizeHandle) issues.push("missing col1-resize-handle");
    else if (c1.handleCursor !== "col-resize") issues.push(`handle cursor=${c1.handleCursor} (expect col-resize)`);
    push(
      "r5:col1-no-collapse-btn-has-resize-handle",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? "0 rail-expand-toggle, col1-resize-handle col-resize" : issues.join(" | "),
    );
  }

  if (!r5.col2NonCollapsible?.present) {
    push("r5:col2-non-collapsible-resizable", "SKIP", "Col 2 panel not visible");
  } else {
    const c2 = r5.col2NonCollapsible;
    const issues = [];
    if ((c2.collapseBtns ?? []).length > 0) issues.push(`collapseBtns=[${c2.collapseBtns.slice(0, 4).join(", ")}]`);
    if (!c2.hasResizeHandle) issues.push("missing left-sidebar-resize-handle");
    else if (c2.handleCursor !== "col-resize") issues.push(`handle cursor=${c2.handleCursor} (expect col-resize)`);
    push(
      "r5:col2-non-collapsible-resizable",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? "0 collapse/restore buttons, left-sidebar-resize-handle col-resize" : issues.join(" | "),
    );
  }

  if (!r5.commHeaderClean?.present) {
    push("r5:comm-header-only-dock-toggle", "SKIP", "comm header not visible");
  } else {
    const ch = r5.commHeaderClean;
    const issues = [];
    if ((ch.forbiddenButtons ?? []).length > 0) {
      issues.push(`forbidden=[${ch.forbiddenButtons.slice(0, 4).join(", ")}]`);
    }
    const rightIds = ch.rightButtonIds ?? [];
    if (!ch.col4Open && (rightIds.length !== 1 || rightIds[0] !== "header-tool-dock-toggle")) {
      issues.push(`rightButtons=[${rightIds.join(",")}] (expect [header-tool-dock-toggle])`);
    }
    if (ch.col4Open && rightIds.length !== 0) {
      issues.push(`rightButtonsOpen=[${rightIds.join(",")}] (expect empty)`);
    }
    push(
      "r5:comm-header-only-dock-toggle",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0
        ? ch.col4Open ? "0 forbidden buttons, 0 duplicate toggles when open" : "0 forbidden buttons, strictly 1 [◫] toggle"
        : issues.join(" | "),
    );
  }

  if (!r5.globalCommNoDiscussions?.present) {
    push("r5:global-comm-no-discussions", "SKIP", "global comm / mobile studio pages not visible");
  } else {
    const gc = r5.globalCommNoDiscussions;
    const issues = [];
    if ((gc.forbiddenEls ?? []).length > 0) issues.push(`forbiddenEls=[${gc.forbiddenEls.slice(0, 4).join(", ")}]`);
    if (gc.hasForbiddenCopy) issues.push("forbidden copy 方案讨论室 visible");
    if (gc.globalCommCol2Visible && !gc.hasGlobalDispatch) issues.push("missing col2-studio-tool-global_chat");
    push(
      "r5:global-comm-no-discussions",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? "0 方案讨论室, 全局调度 preserved" : issues.join(" | "),
    );
  }

  // ---- Trial Polish R6 conditional DOM gates ----
  const r6 = audit.r6 ?? {};

  if (!r6.topbarDrag?.present) {
    push("r6:topbar-drag-and-controls-nodrag", "SKIP", "no desktop R6 topbar headers visible");
  } else {
    const td = r6.topbarDrag;
    const issues = [];
    if ((td.nonDragHeaders ?? []).length > 0) issues.push(`nonDragHeaders=[${td.nonDragHeaders.slice(0, 3).join(", ")}]`);
    if ((td.nonNoDragControls ?? []).length > 0) issues.push(`nonNoDragControls=[${td.nonNoDragControls.slice(0, 3).join(", ")}]`);
    push(
      "r6:topbar-drag-and-controls-nodrag",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? `${td.headerCount} headers drag, controls no-drag` : issues.join(" | "),
    );
  }

  if (!r6.autoHideScrollbar?.present) {
    push("r6:auto-hide-5px-scrollbar-mounted", "SKIP", "R6 scrollbar theme var not mounted");
  } else {
    const sb = r6.autoHideScrollbar;
    const issues = [];
    if (!sb.hasThumbVar) issues.push("missing --gs-scrollbar-thumb");
    if (!sb.has5pxRule) issues.push("missing 5px ::-webkit-scrollbar rule");
    if (!sb.hasScrollingStateRule) issues.push("missing [data-gs-scrolling] rule");
    push(
      "r6:auto-hide-5px-scrollbar-mounted",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? "5px auto-hide scrollbar rules & token mounted" : issues.join(" | "),
    );
  }

  if (!r6.fixedHeightModal?.present) {
    push("r6:fixed-height-modal-stable", "SKIP", "no fixed-height modal visible");
  } else {
    const fm = r6.fixedHeightModal;
    const issues = [];
    if (!(fm.heightPx >= 400 && fm.heightPx <= fm.viewportH - 16)) {
      issues.push(`height=${fm.heightPx.toFixed(1)} (expect 400..${fm.viewportH - 16})`);
    }
    if (!fm.hasScrollBody) issues.push("missing internal overflow-y scroll body");
    if (fm.probedTabs && fm.heightDelta > 1) issues.push(`tab heightDelta=${fm.heightDelta.toFixed(1)}px`);
    push(
      "r6:fixed-height-modal-stable",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? `height=${fm.heightPx.toFixed(0)}px stable, inner scroll present` : issues.join(" | "),
    );
  }

  if (!r6.unifiedAvatars?.present) {
    push("r6:unified-36-avatars-no-click-avatar", "SKIP", "no unified avatar grid or profile header visible");
  } else {
    const ua = r6.unifiedAvatars;
    const issues = [];
    if (ua.gridVisible && ua.presetTiles !== 36) issues.push(`tiles=${ua.presetTiles} (expect 36)`);
    if (ua.hasTonePalette) issues.push("legacy avatar-tone-palette visible");
    if (ua.hasLegacyCopy) issues.push("legacy 12/24 款 copy visible");
    if (ua.legacyToggleVisible) issues.push("legacy profile-avatar-toggle-btn visible");
    if (ua.profileVisible && ua.profileAvatarIsButton) issues.push("profile-header-avatar is clickable button");
    if (ua.profileVisible && !ua.hasExplicitSettingsBtn) issues.push("missing explicit profile-avatar-settings-btn");
    push(
      "r6:unified-36-avatars-no-click-avatar",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? "36 Style A avatars unified, no click-avatar trigger" : issues.join(" | "),
    );
  }

  if (!r6.chatIdentityAndBrief?.present) {
    push("r6:chat-36px-real-identity-and-inline-brief", "SKIP", "no chat stream avatars or brief card visible");
  } else {
    const cb = r6.chatIdentityAndBrief;
    const issues = [];
    if ((cb.badAvatars ?? []).length > 0) issues.push(`badAvatars=[${cb.badAvatars.slice(0, 3).join(", ")}]`);
    if ((cb.producerAsName ?? []).length > 0) issues.push(`producerAsName=${cb.producerAsName.length}`);
    if ((cb.rawOwnerTitles ?? []).length > 0) issues.push(`rawOwnerTitles=${cb.rawOwnerTitles.length}`);
    if ((cb.pinnedBriefs ?? []).length > 0) issues.push(`pinnedBriefs=[${cb.pinnedBriefs.slice(0, 2).join(", ")}]`);
    if ((cb.nonInlineCards ?? []).length > 0) issues.push(`nonInlineCards=[${cb.nonInlineCards.slice(0, 2).join(", ")}]`);
    push(
      "r6:chat-36px-real-identity-and-inline-brief",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? `${cb.avatarCount} 36px circular chat avatars, real identity, inline brief` : issues.join(" | "),
    );
  }

  // ---- Trial Polish R7 conditional DOM gates ----
  const r7 = audit.r7 ?? {};
  const R7_EXPECTED_GROUPS = ["preferences", "agents", "connections"];
  const R7_REQUIRED_ITEMS = ["models", "templates", "studio_members", "plugins"];
  const R7_BUILTIN_MD_PLUGIN_IDS = [
    "gs.diagram",
    "gs.media-player",
    "gs.callout",
    "gs.math",
    "gs.attachment-links",
    "gs.code-script",
  ];

  if (!r7.settingsNav?.present) {
    push("r7:settings-3groups-12items", "SKIP", "no R7 settings sidebar visible");
  } else {
    const sn = r7.settingsNav;
    const issues = [];
    const gIds = sn.groupIds ?? [];
    const iIds = sn.itemIds ?? [];
    if (gIds.length !== 3 || gIds.join(",") !== R7_EXPECTED_GROUPS.join(",")) {
      issues.push(`groups=[${gIds.join(",")}] (expect ${R7_EXPECTED_GROUPS.join(",")})`);
    }
    if (iIds.length !== 12) {
      issues.push(`items=${iIds.length} (expect 12)`);
    }
    const missingItems = R7_REQUIRED_ITEMS.filter((id) => !iIds.includes(id));
    if (missingItems.length > 0) {
      issues.push(`missingItems=[${missingItems.join(",")}]`);
    }
    push(
      "r7:settings-3groups-12items",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? `3 groups (${gIds.join("/")}), 12 items incl. models/templates/studio_members/plugins` : issues.join(" | "),
    );
  }

  if (!r7.pluginsUnified?.present) {
    push("r7:plugins-unified-9-no-legacy-section", "SKIP", "no R7 plugin store section visible");
  } else {
    const pu = r7.pluginsUnified;
    const issues = [];
    if ((pu.legacyMarkdownEls ?? []).length > 0) {
      issues.push(`legacyMarkdownEls=[${pu.legacyMarkdownEls.slice(0, 3).join(", ")}]`);
    }
    if (pu.storeVisible && pu.isUnfiltered) {
      const pIds = pu.pluginItemIds ?? [];
      if (pIds.length < 9) {
        issues.push(`plugins=${pIds.length} (expect >=9)`);
      }
      const missingMd = R7_BUILTIN_MD_PLUGIN_IDS.filter((id) => !pIds.includes(id));
      if (missingMd.length > 0) {
        issues.push(`missingMdPlugins=[${missingMd.join(",")}]`);
      }
    }
    push(
      "r7:plugins-unified-9-no-legacy-section",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? `${(pu.pluginItemIds ?? []).length} unified plugins, 6 markdown renderers present, 0 legacy section` : issues.join(" | "),
    );
  }

  if (!r7.settingsClean?.present) {
    push("r7:settings-no-promode-or-dead-switches", "SKIP", "no R7 settings content view visible");
  } else {
    const sc = r7.settingsClean;
    const issues = [];
    if ((sc.proModeEls ?? []).length > 0) {
      issues.push(`proModeEls=[${sc.proModeEls.slice(0, 3).join(", ")}]`);
    }
    if ((sc.deadSwitchEls ?? []).length > 0) {
      issues.push(`deadSwitchEls=[${sc.deadSwitchEls.slice(0, 3).join(", ")}]`);
    }
    if (sc.hasProModeCopy) {
      issues.push("forbidden copy 专业工程视图 visible");
    }
    push(
      "r7:settings-no-promode-or-dead-switches",
      issues.length === 0 ? "PASS" : "FAIL",
      issues.length === 0 ? "0 proMode toggles/copy, 0 dead switches/budget stub" : issues.join(" | "),
    );
  }

  return checks;
}

export function summarizeChecks(checks) {
  const s = { PASS: 0, FAIL: 0, SKIP: 0, WARN: 0 };
  for (const c of checks) s[c.status] = (s[c.status] ?? 0) + 1;
  return s;
}

// ---------------------------------------------------------------------------
// Browser (raw CDP, same strategy as scripts/verify-web-real.mjs)
// ---------------------------------------------------------------------------

function findFileRecursively(dir, targetNames, maxDepth = 4, depth = 0) {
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

export function discoverBrowserExecutable() {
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
      const found = findFileRecursively(path.join(pwCache, dir), [
        "chrome-headless-shell",
        "Google Chrome for Testing",
        "Chromium",
        "chrome",
      ]);
      if (found) return found;
    }
  }
  for (const appPath of [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  ]) {
    if (fs.existsSync(appPath)) return appPath;
  }
  return null;
}

export async function launchBrowser() {
  const exe = discoverBrowserExecutable();
  if (!exe) throw new Error("No local Chromium found (install via `npx playwright install chromium` or set CHROME_EXECUTABLE).");
  fs.mkdirSync(TEMP_BASE, { recursive: true });
  const profileDir = fs.mkdtempSync(path.join(TEMP_BASE, "gs-uiv3-visual-"));
  const child = spawn(
    exe,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--hide-scrollbars",
      "--font-render-hinting=none",
      "--remote-debugging-port=0",
      `--user-data-dir=${profileDir}`,
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = "";
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for DevTools WS:\n${buf}`)), 15_000);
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
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl) ?? targets[0];
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("CDP connect timeout")), 8_000);
    ws.addEventListener("open", () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
    ws.addEventListener("error", (e) => {
      clearTimeout(timer);
      reject(new Error(`CDP ws error ${e?.message ?? ""}`));
    }, { once: true });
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
  const send = (method, params = {}, timeoutMs = 20_000) =>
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

  return {
    executable: exe,
    send,
    onEvent: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    close: async () => {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      if (child.exitCode === null && !child.killed) {
        const exited = new Promise((r) => child.once("exit", r));
        child.kill("SIGKILL");
        await Promise.race([exited, sleep(3000)]);
      }
      try {
        fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        /* Chromium may still flush its profile; leftover temp dir is harmless */
      }
    },
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function evaluate(browser, expression, { awaitPromise = false } = {}) {
  const res = await browser.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise });
  if (res.exceptionDetails) {
    throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? "evaluate failed");
  }
  return res.result?.value;
}

async function waitFor(browser, expression, timeoutMs = 15_000, label = expression) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await evaluate(browser, `Boolean(${expression})`)) return true;
    } catch {
      /* navigation in progress */
    }
    await sleep(120);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function runStep(browser, step) {
  if (step.sleep) return sleep(step.sleep);
  if (step.waitFor) {
    return waitFor(browser, `document.querySelector(${JSON.stringify(step.waitFor)})`, step.timeoutMs ?? 10_000, step.waitFor);
  }
  if (step.click) {
    await waitFor(browser, `document.querySelector(${JSON.stringify(step.click)})`, step.timeoutMs ?? 10_000, step.click);
    return evaluate(browser, `document.querySelector(${JSON.stringify(step.click)}).click()`);
  }
  if (step.clickText) {
    const sel = JSON.stringify(step.selector ?? "button, a, [role=tab], [role=menuitem]");
    const txt = JSON.stringify(step.clickText);
    await waitFor(browser, `Array.from(document.querySelectorAll(${sel})).some(e => (e.textContent||"").trim().includes(${txt}))`, step.timeoutMs ?? 10_000, step.clickText);
    return evaluate(browser, `Array.from(document.querySelectorAll(${sel})).find(e => (e.textContent||"").trim().includes(${txt})).click()`);
  }
  if (step.key) {
    await browser.send("Input.dispatchKeyEvent", { type: "keyDown", key: step.key });
    return browser.send("Input.dispatchKeyEvent", { type: "keyUp", key: step.key });
  }
  if (step.eval) return evaluate(browser, step.eval, { awaitPromise: true });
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
  const consoleErrors = [];
  const exceptions = [];
  const off = browser.onEvent((msg) => {
    if (msg.method === "Runtime.exceptionThrown") {
      const d = msg.params?.exceptionDetails;
      exceptions.push(d?.exception?.description ?? d?.text ?? "Uncaught exception");
    } else if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
      const text = (msg.params.args ?? []).map((a) => a.value ?? a.description ?? "").join(" ").trim();
      if (text) consoleErrors.push(text);
    } else if (msg.method === "Log.entryAdded" && msg.params?.entry?.level === "error") {
      const u = msg.params.entry.url ?? "";
      const txt = msg.params.entry.text ?? "";
      const isExpectedUnauthProbe =
        ignoreExpectedAuth401 && /\/api\/auth\/me(?:\?|$)/.test(u) && /\b401\b/.test(txt);
      if (!u.endsWith("/favicon.ico") && !isExpectedUnauthProbe) {
        consoleErrors.push(`${txt}${u ? ` (${u})` : ""}`);
      }
    }
  });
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
    await waitFor(browser, `document.readyState === "complete"`, 20_000, "document load");
    if (scriptId) {
      await browser.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: scriptId });
      scriptId = null;
    }
    if (ready) await waitFor(browser, `document.querySelector(${JSON.stringify(ready)})`, 20_000, ready);
    for (const step of steps) await runStep(browser, step);
    await evaluate(browser, "document.fonts ? document.fonts.ready.then(() => true) : true", { awaitPromise: true }).catch(() => true);
    await sleep(settleMs);
    if (screenshotPath) {
      const shot = await browser.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.mkdirSync(path.dirname(screenshotPath), { recursive: true });
      fs.writeFileSync(screenshotPath, Buffer.from(shot.data, "base64"));
    }
    const cfg = buildAuditConfig(platform);
    const audit = await evaluate(browser, `(${pageAudit.toString()})(${JSON.stringify(cfg)})`, { awaitPromise: true });
    if (audit.v8?.outline?.present && audit.v8.outline.railCenter) {
      const { x, y } = audit.v8.outline.railCenter;
      const beforeW = audit.v8.outline.containerWidthBefore ?? 0;
      await browser.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }).catch(() => {});
      await sleep(160);
      const hoverProbe = await evaluate(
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
        audit.v8.outline.layoutShiftPx = Math.round(Math.abs((hoverProbe.afterW ?? beforeW) - beforeW) * 10) / 10;
        if (hoverProbe.pop) audit.v8.outline.popover = hoverProbe.pop;
      }
      await browser.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 }).catch(() => {});
    }
    return { audit, consoleErrors: [...consoleErrors], exceptions: [...exceptions], screenshotPath };
  } finally {
    off();
    if (scriptId) await browser.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: scriptId }).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// compare.html
// ---------------------------------------------------------------------------

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function writeCompareHtml(outDir, title, entries) {
  const rel = (p) => (p ? path.relative(outDir, p).split(path.sep).join("/") : null);
  const cards = entries
    .map((e) => {
      const s = summarizeChecks(e.checks ?? []);
      const svg = rel(e.svgPath);
      const png = rel(e.screenshotPath);
      const rows = (e.checks ?? [])
        .map((c) => `<tr class="${c.status}"><td>${escapeHtml(c.status)}</td><td>${escapeHtml(c.id)}</td><td>${escapeHtml(c.detail)}</td></tr>`)
        .join("");
      return `<section class="card" id="${escapeHtml(e.id)}">
  <header><h2>${escapeHtml(e.id)}</h2><span>${escapeHtml(e.title ?? "")}</span>
    <span class="sum">PASS ${s.PASS} · FAIL ${s.FAIL} · SKIP ${s.SKIP} · WARN ${s.WARN}</span>
    <label><input type="checkbox" class="ovl"> 50% 叠加</label></header>
  <div class="pair" style="--w:${e.width ?? 1440}px">
    <figure class="ref">${svg ? `<img src="${escapeHtml(svg)}" alt="design">` : `<div class="na">无设计稿（演示页）</div>`}<figcaption>设计稿 SVG</figcaption></figure>
    <figure class="shot">${png ? `<img src="${escapeHtml(png)}" alt="screenshot">` : `<div class="na">无截图</div>`}<figcaption>实现截图</figcaption></figure>
  </div>
  <details><summary>断言明细</summary><table>${rows}</table></details>
</section>`;
    })
    .join("\n");
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
body{margin:0;padding:24px;background:#16171a;color:#e6e7ea;font:13px/1.5 -apple-system,"PingFang SC",sans-serif}
h1{font-size:18px;margin:0 0 16px} .card{border:1px solid #2c2e33;border-radius:10px;padding:12px;margin:0 0 20px;background:#1c1d21}
header{display:flex;gap:12px;align-items:baseline;flex-wrap:wrap} h2{font-size:14px;margin:0} .sum{color:#9aa0aa}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:10px;position:relative}
figure{margin:0} figure img{width:100%;display:block;border:1px solid #2c2e33;border-radius:6px} figcaption{color:#8a909b;font-size:11px}
.na{height:160px;display:flex;align-items:center;justify-content:center;border:1px dashed #3a3d44;border-radius:6px;color:#8a909b}
.card.overlay .pair{grid-template-columns:1fr} .card.overlay .shot{position:absolute;inset:0;opacity:.5;pointer-events:none}
table{border-collapse:collapse;width:100%;margin-top:6px} td{border-top:1px solid #2c2e33;padding:3px 6px;vertical-align:top}
tr.FAIL td:first-child{color:#c96767} tr.PASS td:first-child{color:#52a878} tr.SKIP td:first-child,tr.WARN td:first-child{color:#cfa14a}
</style></head><body><h1>${escapeHtml(title)}</h1>
${cards}
<script>document.querySelectorAll('.ovl').forEach(function(cb){cb.addEventListener('change',function(){cb.closest('.card').classList.toggle('overlay',cb.checked);});});</script>
</body></html>`;
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, "compare.html");
  fs.writeFileSync(file, html);
  return file;
}

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

function mainWorktreeRoot() {
  try {
    const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (common && path.basename(common) === ".git") return path.dirname(common);
  } catch {
    /* not a git checkout */
  }
  return REPO_ROOT;
}

export function resolveOutDir(explicit) {
  if (explicit) return path.resolve(explicit);
  if (process.env.GS_UI_V3_QA_DIR) return path.resolve(process.env.GS_UI_V3_QA_DIR);
  return path.join(mainWorktreeRoot(), "artifacts", "ui-v3-qa");
}

export function resolveDesignDir(explicit) {
  const candidates = [
    explicit,
    process.env.GS_UI_V3_DESIGN_DIR,
    path.join(REPO_ROOT, "artifacts", "ui-full-review-v3"),
    path.join(mainWorktreeRoot(), "artifacts", "ui-full-review-v3"),
  ].filter(Boolean);
  return candidates.find((d) => fs.existsSync(path.join(d, "core"))) ?? null;
}

// ---------------------------------------------------------------------------
// Self-test demo pages (local, no CDN)
// ---------------------------------------------------------------------------

const DEMO_TOKENS = {
  dark: {
    "--app-shell": "oklch(0.135 0.005 285.823)",
    "--sidebar": "oklch(0.154 0.005 285.823)",
    "--page-canvas": "oklch(0.168 0.005 285.823)",
    "--surface": "oklch(0.205 0.006 285.885)",
    "--surface-raised": "oklch(0.248 0.007 285.885)",
    "--surface-hover": "oklch(0.286 0.006 286.033)",
    "--surface-selected": "oklch(0.308 0.006 286.033)",
    "--sidebar-accent": "oklch(0.286 0.006 286.033)",
    "--sidebar-accent-foreground": "oklch(0.96 0.004 286)",
    "--muted-fill": "oklch(0.286 0.006 286.033)",
    "--foreground": "oklch(0.945 0.004 286)",
    "--muted-foreground": "oklch(0.705 0.015 286.067)",
    "--faint-foreground": "oklch(0.60 0.015 286.067)",
    "--border": "oklch(1 0 0 / 6%)",
    "--surface-border": "oklch(1 0 0 / 8%)",
    "--sidebar-border": "oklch(1 0 0 / 7%)",
    "--primary": "oklch(0.92 0.004 286.32)",
    "--primary-foreground": "oklch(0.21 0.006 285.885)",
    "--brand": "oklch(0.65 0.16 255)",
    "--success": "oklch(0.72 0.15 145)",
    "--warning": "oklch(0.79 0.145 78)",
    "--status-in-progress": "oklch(0.79 0.145 78)",
    "--destructive": "oklch(0.73 0.18 22.216)",
    "--gs-bg": "#08080a", "--gs-rail": "#08080a", "--gs-sidebar": "#0c0c0e", "--gs-surface": "#0f0f11",
    "--gs-card": "#17171a", "--gs-surface-elevated": "#212124", "--gs-surface-hover": "#2a2a2d",
    "--gs-sidebar-active": "#2a2a2d", "--gs-input": "#17171a", "--gs-text": "#ececef",
    "--gs-text-secondary": "#c4c4cc", "--gs-text-muted": "#9f9fa9", "--gs-text-subtle": "#7f7f89",
    "--gs-accent": "#e4e4e7", "--gs-accent-text": "#4390ee", "--gs-accent-fg": "#18181b",
    "--gs-success": "#61bd67", "--gs-warning": "#edae3b", "--gs-danger": "#ff7172",
    "--gs-segment-track": "#17171a", "--gs-segment-thumb": "#2a2a2d",
    "--gs-border": "rgba(255, 255, 255, 0.08)", "--gs-border-strong": "rgba(255, 255, 255, 0.14)",
  },
  light: {
    "--app-shell": "oklch(0.952 0.002 286.375)",
    "--sidebar": "oklch(0.978 0.001 286.375)",
    "--page-canvas": "oklch(0.992 0 0)",
    "--surface": "oklch(1 0 0)",
    "--surface-raised": "oklch(1 0 0)",
    "--surface-hover": "oklch(0.962 0.002 286.375)",
    "--surface-selected": "oklch(0.945 0.002 286.375)",
    "--sidebar-accent": "oklch(0.922 0.003 286.375)",
    "--sidebar-accent-foreground": "oklch(0.23 0.005 285.823)",
    "--muted-fill": "oklch(0.964 0.001 286.375)",
    "--foreground": "oklch(0.265 0.005 285.823)",
    "--muted-foreground": "oklch(0.495 0.012 285.938)",
    "--faint-foreground": "oklch(0.598 0.012 285.938)",
    "--border": "oklch(0 0 0 / 6%)",
    "--surface-border": "oklch(0 0 0 / 8%)",
    "--sidebar-border": "oklch(0 0 0 / 6.5%)",
    "--primary": "oklch(0.21 0.006 285.885)",
    "--primary-foreground": "oklch(0.985 0 0)",
    "--brand": "oklch(0.5608 0.1945 256.41)",
    "--success": "oklch(0.485 0.15 145)",
    "--warning": "oklch(0.495 0.145 72)",
    "--status-in-progress": "oklch(0.61 0.165 65)",
    "--destructive": "oklch(0.515 0.22 27.325)",
    "--gs-bg": "#efeff0", "--gs-rail": "#efeff0", "--gs-sidebar": "#f8f8f8", "--gs-surface": "#fcfcfc",
    "--gs-card": "#ffffff", "--gs-surface-elevated": "#ffffff", "--gs-surface-hover": "#f2f2f4",
    "--gs-sidebar-active": "#e5e5e7", "--gs-input": "#fcfcfc", "--gs-text": "#252528",
    "--gs-text-secondary": "#45454d", "--gs-text-muted": "#616169", "--gs-text-subtle": "#7f7f87",
    "--gs-accent": "#18181b", "--gs-accent-text": "#0070e3", "--gs-accent-fg": "#fafafa",
    "--gs-success": "#06731e", "--gs-warning": "#924f00", "--gs-danger": "#c70006",
    "--gs-segment-track": "#f3f3f4", "--gs-segment-thumb": "#ffffff",
    "--gs-border": "rgba(0, 0, 0, 0.08)", "--gs-border-strong": "rgba(0, 0, 0, 0.14)",
  },
};

export function buildSelfTestPage(variant, theme = "dark") {
  const tokens = DEMO_TOKENS[theme] ?? DEMO_TOKENS.dark;
  const vars = Object.entries(tokens).map(([k, v]) => `${k}:${v};`).join("");
  const bad = variant === "bad";
  const bare = variant === "bare";
  if (variant.startsWith("r7-")) {
    const isBadR7 = variant === "r7-bad-desktop";
    const r7Css = `
:root{${vars}--gs-win-caption-w:138px;--gs-nonmac-electron-inset-r:0px;color-scheme:${theme}}
*{box-sizing:border-box} html,body{margin:0;height:100%;overflow:hidden}
body{background:var(--app-shell);color:var(--foreground);font:13px/1.4 -apple-system,"PingFang SC",sans-serif}
.gs-shell{display:flex;height:100vh;width:100vw;overflow:hidden;background:var(--app-shell)}
.gs-col1{position:relative;width:52px;flex:none;height:100%;display:flex;flex-direction:column;align-items:center;padding:8px 0 12px;gap:4px;background:var(--app-shell);border-right:1px solid var(--sidebar-border)}
.gs-zone{display:flex;flex-direction:column;align-items:center;gap:4px}
.gs-rail-btn{width:36px;height:36px;flex:none;position:relative;border:0;border-radius:8px;background:transparent;color:var(--muted-foreground);display:flex;align-items:center;justify-content:center}
.gs-rail-btn[data-active="true"]{background:var(--sidebar-accent);color:var(--sidebar-accent-foreground)}
.gs-rail-div{width:24px;height:1px;flex:none;background:var(--sidebar-border);margin:6px 0}
.gs-rail-spacer{flex:1}
.gs-resize-handle{position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20}
.inbox-badge{position:absolute;top:0;right:-2px;display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:9999px;background:var(--primary);color:var(--primary-foreground);font-size:11px;font-weight:600;line-height:1}
.gs-col2{position:relative;width:260px;flex:none;height:100%;background:var(--sidebar);border-right:1px solid var(--sidebar-border);padding:8px;display:flex;flex-direction:column;gap:6px;overflow:hidden}
.gs-v5-master-header{height:44px;display:flex;align-items:center;justify-content:space-between;padding:0 8px}
.gs-v5-master-row{width:100%;height:28px;border:0;border-radius:6px;background:transparent;color:var(--foreground);font-family:inherit;font-size:12px;line-height:1.2;padding:0 8px;display:flex;align-items:center;gap:6px;text-align:left}
.gs-v5-master-row[data-active="true"]{background:var(--surface-selected);font-weight:600}
.gs-nav-group-label{font-size:11px;color:var(--faint-foreground);padding:4px 8px 2px}
.gs-col3{flex:1;min-width:340px;height:100%;display:flex;flex-direction:column;background:var(--page-canvas);position:relative;overflow:hidden}
.gs-col3-header{height:48px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 12px;border-bottom:1px solid var(--border)}
.gs-icon-btn{width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center}
.gs-av-sm{width:28px;height:28px;flex:none;display:inline-flex;align-items:center;justify-content:center;border-radius:9999px;background:var(--muted-fill);font-size:11px}
.gs-r7-content{flex:1;min-height:0;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:12px}
.gs-r7-card{border-radius:12px;background:var(--surface);padding:12px;display:flex;flex-direction:column;gap:8px}
.gs-r7-plugin-row{display:flex;align-items:center;justify-content:space-between;padding:6px 8px;border-radius:8px;background:var(--muted-fill);font-size:12px}
.gs-r7-input{height:28px;border:0;border-radius:6px;background:var(--muted-fill);color:var(--foreground);padding:0 8px;font-size:12px}
`;
    const rIcon = (label, active, badge, tid) =>
      `<button type="button" class="gs-rail-btn"${tid ? ` data-testid="${tid}"` : ""} data-active="${active ? "true" : "false"}" aria-label="${label}"><svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>${badge ? `<span class="inbox-badge" data-testid="v1-nav-inbox-badge">${badge}</span>` : ""}</button>`;
    const r7NavRow = (id, label, active = false) =>
      `<button type="button" class="gs-v5-master-row" data-testid="settings-nav-${id}" data-active="${active ? "true" : "false"}">${label}</button>`;
    const r7GroupsHtml = isBadR7
      ? `
        <div data-testid="settings-nav-group-preferences"><div class="gs-nav-group-label">偏好</div>${r7NavRow("general", "通用")}${r7NavRow("appearance", "外观与字体")}${r7NavRow("account", "账户与安全")}</div>
        <div data-testid="settings-nav-group-agents"><div class="gs-nav-group-label">智能体</div>${r7NavRow("dispatch", "调度与自动化")}${r7NavRow("quotas", "额度与订阅")}</div>
        <div data-testid="settings-nav-group-connections"><div class="gs-nav-group-label">连接</div>${r7NavRow("network", "网络与中转")}${r7NavRow("updates", "更新与分发")}${r7NavRow("plugins", "插件与扩展", true)}</div>
        <div data-testid="settings-nav-group-studio"><div class="gs-nav-group-label">工作室</div>${r7NavRow("templates", "成员模板")}${r7NavRow("studio_members", "工作室成员")}${r7NavRow("channels", "外部渠道与桥接")}</div>
      `
      : `
        <div data-testid="settings-nav-group-preferences"><div class="gs-nav-group-label">偏好</div>${r7NavRow("general", "通用")}${r7NavRow("appearance", "外观与字体")}${r7NavRow("account", "账户与安全")}</div>
        <div data-testid="settings-nav-group-agents"><div class="gs-nav-group-label">AI 与团队</div>${r7NavRow("models", "CLI 与模型")}${r7NavRow("dispatch", "调度与执行")}${r7NavRow("quotas", "额度与预算")}${r7NavRow("templates", "角色模板与协作")}${r7NavRow("studio_members", "工作室成员")}</div>
        <div data-testid="settings-nav-group-connections"><div class="gs-nav-group-label">扩展与系统</div>${r7NavRow("plugins", "插件与扩展", true)}${r7NavRow("channels", "外部渠道与桥接")}${r7NavRow("network", "网络与中转")}${r7NavRow("updates", "更新与维护")}</div>
      `;
    const r7PluginIds = isBadR7
      ? ["gs.browser", "gs.unity-game-preview", "gs.web-game-preview"]
      : [
          "gs.browser",
          "gs.unity-game-preview",
          "gs.web-game-preview",
          "gs.diagram",
          "gs.media-player",
          "gs.callout",
          "gs.math",
          "gs.attachment-links",
          "gs.code-script",
        ];
    const r7PluginsHtml = r7PluginIds
      .map((id) => `<div class="gs-r7-plugin-row" data-testid="plugin-store-item-${id}"><span>${id}</span><span>已启用</span></div>`)
      .join("");
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>r7 self-test ${variant}</title><style>${r7Css}</style></head>
<body>
<div class="gs-shell" data-testid="gs-shell" data-3plus1-shell="true" data-col4-open="false">
  <aside class="gs-col1" data-testid="col1-rail" data-3plus1-col="1" data-expanded="false" data-col1-mode="rail">
    <div class="gs-zone" data-testid="primary-rail-zone-a">
      ${rIcon("切换项目", false, "", "project-switcher-trigger")}
      ${rIcon("全局搜索", false, "", "v1-sidebar-search-trigger")}
    </div>
    <div class="gs-rail-div"></div>
    ${rIcon("收件箱", false, "1", "v1-nav-inbox")}
    ${rIcon("会话", false, "", "rail-nav-comm")}
    ${rIcon("任务", false, "", "rail-nav-tasks")}
    ${rIcon("看板", false, "", "project-view-tab-board")}
    ${rIcon("文档", false, "", "rail-nav-docs")}
    ${rIcon("团队与治理", false, "", "project-view-tab-team")}
    ${rIcon("游戏预览", false, "", "rail-nav-preview")}
    <div class="gs-rail-spacer"></div>
    <div class="gs-zone" data-testid="primary-rail-zone-c">
      <button type="button" class="gs-rail-btn" data-testid="account-menu-trigger" aria-label="账户与设置"><span class="gs-av-sm">叶</span></button>
    </div>
    <div class="gs-resize-handle" data-testid="col1-resize-handle" role="separator" aria-label="拖拽展开或收起导航栏"></div>
  </aside>
  <aside class="gs-col2" data-testid="col2-list" data-3plus1-col="2">
    <div data-testid="v1-settings-sidebar" data-collapsed="false" style="display:flex;flex-direction:column;gap:6px;flex:1;min-height:0">
      <div data-testid="col2-settings-panel" style="display:flex;flex-direction:column;gap:6px">
        <div class="gs-v5-master-header"><span>设置</span></div>
        <nav aria-label="设置分类" style="display:flex;flex-direction:column;gap:6px">${r7GroupsHtml}</nav>
      </div>
    </div>
    <div class="gs-resize-handle" data-testid="left-sidebar-resize-handle" role="separator" aria-label="调整侧边栏宽度"></div>
  </aside>
  <main class="gs-col3 gs-main-canvas" data-testid="col3-canvas" data-3plus1-col="3">
    <header class="gs-col3-header" data-testid="settings-section-header" data-v2-page-header="true">
      <span>插件与扩展</span>
      <button type="button" class="gs-icon-btn" data-testid="header-tool-dock-toggle" aria-label="打开辅助面板"><svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="2" width="10" height="10" fill="none" stroke="currentColor"/></svg></button>
    </header>
    <div class="gs-r7-content" data-testid="studio-settings-view">
      <section id="plugin-store" data-testid="settings-plugin-store-card" class="gs-r7-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <input type="text" class="gs-r7-input" data-testid="plugin-store-search-input" aria-label="搜索插件" value="" />
          <span data-testid="plugin-store-kind-filter" style="font-size:12px;color:var(--muted-foreground)">全部</span>
        </div>
        ${r7PluginsHtml}
      </section>
      ${isBadR7 ? `
      <section id="settings-markdown-plugins-section" class="gs-r7-card"><span>旧内容渲染插件区块</span></section>
      <section id="settings-org-budget-link-section" data-testid="settings-org-budget-link-card" class="gs-r7-card"><span>预算跳转空壳</span></section>
      <button type="button" class="gs-v5-master-row" data-testid="pro-mode-toggle">专业工程视图</button>
      ` : ""}
    </div>
  </main>
</div>
</body></html>`;
  }
  if (variant.startsWith("r6-")) {
    const isBadR6 = variant === "r6-bad-desktop";
    const avatarDataUri = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='36' height='36'%3E%3Ccircle cx='18' cy='18' r='18' fill='%238899aa'/%3E%3C/svg%3E";
    const r6Tiles = Array.from({ length: isBadR6 ? 12 : 36 }, (_, i) => {
      const idx = String(i + 1).padStart(2, "0");
      return `<button type="button" data-testid="avatar-modal-preset-studio-a-t${idx}" style="width:24px;height:24px;border:0;padding:0;border-radius:9999px;background:transparent" aria-label="头像${idx}"><img src="${avatarDataUri}" alt="头像${idx}" width="24" height="24" style="border-radius:9999px;display:block"/></button>`;
    }).join("");
    const r6Css = `
:root{${vars}--gs-win-caption-w:138px;--gs-nonmac-electron-inset-r:0px;${isBadR6 ? "" : "--gs-scrollbar-thumb:color-mix(in oklab,var(--foreground) 24%,transparent);"}color-scheme:${theme}}
*{box-sizing:border-box} html,body{margin:0;height:100%;overflow:hidden}
body{background:var(--app-shell);color:var(--foreground);font:13px/1.4 -apple-system,"PingFang SC",sans-serif}
${isBadR6 ? "" : `@supports selector(::-webkit-scrollbar){:where(:not(.gs-v3-no-scrollbar))::-webkit-scrollbar{width:5px;height:5px}[data-gs-scrolling="true"]::-webkit-scrollbar-thumb{background:var(--gs-scrollbar-thumb)}}`}
.gs-shell{display:flex;height:100vh;width:100vw;overflow:hidden;background:var(--app-shell)}
.gs-col1{position:relative;width:52px;flex:none;height:100%;display:flex;flex-direction:column;align-items:center;padding:8px 0 12px;gap:4px;background:var(--app-shell);border-right:1px solid var(--sidebar-border)}
.gs-zone{display:flex;flex-direction:column;align-items:center;gap:4px}
.gs-rail-btn{width:36px;height:36px;flex:none;position:relative;border:0;border-radius:8px;background:transparent;color:var(--muted-foreground);display:flex;align-items:center;justify-content:center}
.gs-rail-btn[data-active="true"]{background:var(--sidebar-accent);color:var(--sidebar-accent-foreground)}
.gs-rail-div{width:24px;height:1px;flex:none;background:var(--sidebar-border);margin:6px 0}
.gs-rail-spacer{flex:1}
.gs-resize-handle{position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20;-webkit-app-region:no-drag}
.inbox-badge{position:absolute;top:0;right:-2px;display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:9999px;background:var(--primary);color:var(--primary-foreground);font-size:11px;font-weight:600;line-height:1}
.gs-col2{position:relative;width:260px;flex:none;height:100%;background:var(--sidebar);border-right:1px solid var(--sidebar-border);padding:8px;display:flex;flex-direction:column;gap:8px;overflow:hidden}
.gs-v5-master-header{height:44px;display:flex;align-items:center;justify-content:space-between;padding:0 8px;-webkit-app-region:${isBadR6 ? "no-drag" : "drag"}}
.gs-col3{flex:1;min-width:340px;height:100%;display:flex;flex-direction:column;background:var(--page-canvas);position:relative;overflow:hidden}
.gs-unified-chat-header{height:48px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 12px;border-bottom:1px solid var(--border);-webkit-app-region:${isBadR6 ? "no-drag" : "drag"}}
.gs-c3-right{display:flex;align-items:center;gap:4px}
.gs-icon-btn{width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center;-webkit-app-region:${isBadR6 ? "drag" : "no-drag"}}
.gs-av-sm{width:28px;height:28px;flex:none;display:inline-flex;align-items:center;justify-content:center;border-radius:9999px;background:var(--muted-fill)}
.gs-chat-stream-avatar{width:${isBadR6 ? 28 : 36}px;height:${isBadR6 ? 28 : 36}px;flex:none;display:inline-flex;align-items:center;justify-content:center;border-radius:${isBadR6 ? "6px" : "9999px"};overflow:hidden}
.gs-modal-fixed-height{position:fixed;right:24px;top:64px;width:360px;height:${isBadR6 ? 280 : 440}px;border-radius:12px;background:var(--surface-raised);display:flex;flex-direction:column;padding:12px;gap:8px;z-index:40}
.gs-r6-modal-body{flex:1;min-height:0;overflow-y:${isBadR6 ? "visible" : "auto"};display:flex;flex-direction:column;gap:8px}
.gs-r6-grid{display:grid;grid-template-columns:repeat(6,24px);gap:4px}
.gs-tab-btn{border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);height:28px;padding:0 8px;font-size:12px}
`;
    const rIcon = (label, active, badge, tid, extra = "") =>
      `<button type="button" class="gs-rail-btn"${tid ? ` data-testid="${tid}"` : ""}${extra} data-active="${active ? "true" : "false"}" aria-label="${label}"><svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>${badge ? `<span class="inbox-badge" data-testid="v1-nav-inbox-badge">${badge}</span>` : ""}</button>`;
    const r6Script = `<script>
(function(){
  var modal = document.querySelector('.gs-modal-fixed-height');
  var tabs = document.querySelectorAll('[data-r6-modal-tab-probe]');
  var alt = document.getElementById('r6-tab-alt');
  if (modal && tabs.length >= 2 && alt) {
    tabs[1].addEventListener('click', function(){ alt.style.display='block'; ${isBadR6 ? "modal.style.height='360px';" : ""} });
    tabs[0].addEventListener('click', function(){ alt.style.display='none'; ${isBadR6 ? "modal.style.height='280px';" : ""} });
  }
})();
</script>`;
    return `<!doctype html><html lang="zh-CN" data-r6-audit="true"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>r6 self-test ${variant}</title><style>${r6Css}</style></head>
<body>
<div class="gs-shell" data-testid="gs-shell" data-3plus1-shell="true" data-col4-open="false">
  <aside class="gs-col1" data-testid="col1-rail" data-3plus1-col="1" data-expanded="false" data-col1-mode="rail">
    <div class="gs-zone" data-testid="primary-rail-zone-a">
      ${rIcon("切换项目", false, "", "project-switcher-trigger", ' data-scope="all"')}
      ${rIcon("全局搜索", false, "", "v1-sidebar-search-trigger")}
    </div>
    <div class="gs-rail-div"></div>
    ${rIcon("收件箱", false, "1", "v1-nav-inbox")}
    ${rIcon("会话", true, "", "rail-nav-comm")}
    ${rIcon("任务", false, "", "rail-nav-tasks")}
    ${rIcon("看板", false, "", "project-view-tab-board")}
    ${rIcon("文档", false, "", "rail-nav-docs")}
    ${rIcon("团队与治理", false, "", "project-view-tab-team")}
    ${rIcon("游戏预览", false, "", "rail-nav-preview")}
    <div class="gs-rail-spacer"></div>
    <div class="gs-zone" data-testid="primary-rail-zone-c">
      <button type="button" class="gs-rail-btn" data-testid="account-menu-trigger" aria-label="账户与设置">
        <span class="gs-av-sm" data-avatar-kind="human" data-avatar-shape="circle"><img src="${avatarDataUri}" alt="账户" width="28" height="28" style="border-radius:9999px;display:block"/></span>
      </button>
    </div>
    <div class="gs-resize-handle" data-testid="col1-resize-handle" role="separator" aria-label="拖拽展开或收起导航栏"></div>
  </aside>
  <aside class="gs-col2" data-testid="col2-list" data-3plus1-col="2">
    <div class="gs-v5-master-header"><span>会话</span></div>
    <div class="gs-resize-handle" data-testid="left-sidebar-resize-handle" role="separator" aria-label="调整侧边栏宽度"></div>
  </aside>
  <main class="gs-col3 gs-main-canvas" data-testid="col3-canvas" data-3plus1-col="3">
    <header class="gs-unified-chat-header" data-testid="supervisor-report-header" data-v2-page-header="true">
      <div style="display:flex;align-items:center;gap:6px"><span>主管汇报</span>${isBadR6 ? `<section data-testid="supervisor-digest-bar">顶置简报</section>` : ""}</div>
      <div class="gs-c3-right" data-unified-chat-header-right="true">
        <div data-testid="right-dock-utility-cluster">
          <button type="button" class="gs-icon-btn" data-testid="header-tool-dock-toggle" aria-label="打开辅助面板"><svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="2" width="10" height="10" fill="none" stroke="currentColor"/></svg></button>
        </div>
      </div>
    </header>
    <div style="padding:16px;display:flex;flex-direction:column;gap:12px" data-testid="dispatch-chat-stream">
      <div style="display:flex;align-items:flex-start;gap:10px">
        <span class="gs-chat-stream-avatar" data-chat-stream-avatar="true" data-avatar-shape="${isBadR6 ? "rounded-square" : "circle"}"><img src="${avatarDataUri}" alt="叶凡" width="36" height="36" style="display:block;width:100%;height:100%"/></span>
        <div>
          <span data-chat-sender-name="true" style="font-weight:600">${isBadR6 ? "制作人" : "叶凡"}</span>
          <span data-chat-sender-title="true" style="color:var(--muted-foreground);font-size:11px;margin-left:6px">${isBadR6 ? "Owner" : "游戏制作人"}</span>
        </div>
      </div>
      <div data-testid="supervisor-brief-card" data-brief-placement="${isBadR6 ? "pinned-top" : "inline-message"}" style="padding:10px;border-radius:10px;background:var(--muted-fill)">内嵌简报卡</div>
      <div style="display:flex;align-items:center;gap:8px">
        ${isBadR6 ? `<button type="button" data-testid="profile-avatar-toggle-btn" class="gs-tab-btn" aria-label="改头像">改头像</button><button type="button" data-testid="profile-header-avatar" class="gs-tab-btn" aria-label="头部头像">头像</button>` : `<div data-testid="profile-header-avatar" style="width:36px;height:36px;border-radius:9999px;overflow:hidden"><img src="${avatarDataUri}" alt="星领" width="36" height="36" style="display:block"/></div><button type="button" data-testid="profile-avatar-settings-btn" class="gs-tab-btn">头像设置</button>`}
      </div>
    </div>
  </main>
</div>
<div class="gs-modal-fixed-height" role="dialog" data-testid="avatar-picker-modal">
  <div style="display:flex;gap:4px">
    <button type="button" class="gs-tab-btn" data-r6-modal-tab-probe="a">页签一</button>
    <button type="button" class="gs-tab-btn" data-r6-modal-tab-probe="b">页签二</button>
  </div>
  ${isBadR6 ? `<div data-testid="avatar-tone-palette">12 款预设</div>` : ""}
  <div class="gs-r6-modal-body">
    <div class="gs-r6-grid" data-testid="avatar-grid-unified">${r6Tiles}</div>
    <div id="r6-tab-alt" style="display:none">页签二内容</div>
  </div>
</div>
${r6Script}
</body></html>`;
  }
  if (variant.startsWith("r5-")) {
    const isBadR5 = variant === "r5-bad-desktop";
    const r5Css = `
:root{${vars}--gs-win-caption-w:138px;--gs-nonmac-electron-inset-r:0px;color-scheme:${theme}}
*{box-sizing:border-box} html,body{margin:0;height:100%;overflow:hidden}
body{background:var(--app-shell);color:var(--foreground);font:13px/1.4 -apple-system,"PingFang SC",sans-serif}
.gs-shell{display:flex;height:100vh;width:100vw;overflow:hidden;background:var(--app-shell)}
.gs-col1{position:relative;width:52px;flex:none;height:100%;display:flex;flex-direction:column;align-items:center;padding:8px 0 12px;gap:4px;background:var(--app-shell);border-right:1px solid var(--sidebar-border)}
.gs-zone{display:flex;flex-direction:column;align-items:center;gap:4px}
.gs-rail-btn{width:36px;height:36px;flex:none;position:relative;border:0;border-radius:8px;background:transparent;color:var(--muted-foreground);display:flex;align-items:center;justify-content:center}
.gs-rail-btn[data-active="true"]{background:var(--sidebar-accent);color:var(--sidebar-accent-foreground)}
.gs-rail-div{width:24px;height:1px;flex:none;background:var(--sidebar-border);margin:6px 0}
.gs-rail-spacer{flex:1}
.gs-resize-handle{position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20}
.inbox-badge{position:absolute;top:0;right:-2px;display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:9999px;background:var(--primary);color:var(--primary-foreground);font-size:11px;font-weight:600;line-height:1}
.gs-col2{position:relative;width:260px;flex:none;height:100%;background:var(--sidebar);border-right:1px solid var(--sidebar-border);padding:8px;display:flex;flex-direction:column;gap:8px;overflow:visible}
.gs-row-btn{width:100%;border:0;border-radius:8px;background:transparent;color:var(--foreground);font-family:inherit;font-size:13px;line-height:1.4;padding:6px 8px;display:flex;align-items:center;gap:8px;text-align:left;cursor:pointer}
.gs-col3{flex:1;min-width:340px;height:100%;display:flex;flex-direction:column;background:var(--page-canvas);position:relative;overflow:hidden}
.gs-unified-chat-header{height:48px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 12px;border-bottom:1px solid var(--border)}
.gs-c3-right{display:flex;align-items:center;gap:4px}
.gs-icon-btn{width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center}
.gs-av-sm{width:28px;height:28px;flex:none;display:inline-flex;align-items:center;justify-content:center;border-radius:9999px;background:var(--muted-fill)}
`;
    const rIcon = (label, active, badge, tid, extra = "") =>
      `<button type="button" class="gs-rail-btn"${tid ? ` data-testid="${tid}"` : ""}${extra} data-active="${active ? "true" : "false"}" aria-label="${label}"><svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>${badge ? `<span class="inbox-badge" data-testid="v1-nav-inbox-badge">${badge}</span>` : ""}</button>`;
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>r5 self-test ${variant}</title><style>${r5Css}</style></head>
<body>
<div class="gs-shell" data-testid="gs-shell" data-3plus1-shell="true" data-col4-open="false">
  <aside class="gs-col1" data-testid="col1-rail" data-3plus1-col="1" data-expanded="false" data-col1-mode="rail">
    <div class="gs-zone" data-testid="primary-rail-zone-a">
      ${rIcon("切换项目", false, "", "project-switcher-trigger", ' data-scope="all"')}
      ${isBadR5 ? rIcon("展开文字轨", false, "", "rail-expand-toggle") : ""}
      ${rIcon("全局搜索", false, "", "v1-sidebar-search-trigger")}
    </div>
    <div class="gs-rail-div"></div>
    ${rIcon("收件箱", false, "1", "v1-nav-inbox")}
    ${rIcon("会话", true, "", "rail-nav-comm")}
    ${rIcon("任务", false, "", "rail-nav-tasks")}
    ${rIcon("看板", false, "", "project-view-tab-board")}
    ${rIcon("文档", false, "", "rail-nav-docs")}
    ${rIcon("团队与治理", false, "", "project-view-tab-team")}
    ${rIcon("游戏预览", false, "", "rail-nav-preview")}
    <div class="gs-rail-spacer"></div>
    <div class="gs-zone" data-testid="primary-rail-zone-c">
      <button type="button" class="gs-rail-btn" data-testid="account-menu-trigger" aria-label="账户与设置">
        <span class="gs-av-sm" data-avatar-kind="preset" data-avatar-shape="circle"><svg width="28" height="28" viewBox="0 0 40 40"><circle data-avatar-frame="human" cx="20" cy="20" r="19.5" fill="none" stroke="currentColor" stroke-width="1"/></svg></span>
      </button>
    </div>
    ${isBadR5 ? "" : `<div class="gs-resize-handle" data-testid="col1-resize-handle" role="separator" aria-label="拖拽展开或收起导航栏"></div>`}
  </aside>
  <aside class="gs-col2" data-testid="col2-list" data-3plus1-col="2">
    ${isBadR5 ? `<button type="button" class="gs-icon-btn" data-testid="sidebar-collapse-button" aria-label="收起列表栏">×</button>` : ""}
    <div data-testid="col2-global-comm-panel">
      ${isBadR5 ? `<button type="button" class="gs-row-btn" data-testid="col2-studio-tool-discussions">方案讨论室</button>` : `<button type="button" class="gs-row-btn" data-testid="col2-studio-tool-global_chat">全局调度</button>`}
    </div>
    ${isBadR5 ? "" : `<div class="gs-resize-handle" data-testid="left-sidebar-resize-handle" role="separator" aria-label="调整侧边栏宽度"></div>`}
  </aside>
  <main class="gs-col3 gs-main-canvas" data-testid="col3-canvas" data-3plus1-col="3">
    <header class="gs-unified-chat-header" data-testid="unified-chat-header" data-v2-page-header="true">
      <div style="display:flex;align-items:center;gap:6px">
        ${isBadR5 ? `<button type="button" class="gs-icon-btn" data-testid="col3-restore-col2-btn" aria-label="恢复列表栏">◧</button>` : ""}
        <span>全部项目 · 会话</span>
      </div>
      <div class="gs-c3-right" data-unified-chat-header-right="true">
        ${isBadR5 ? `<button type="button" data-testid="supervisor-open-overview-dock">简报详情</button><button type="button">成员列表</button>` : ""}
        <div data-testid="right-dock-utility-cluster">
          <button type="button" class="gs-icon-btn" data-testid="header-tool-dock-toggle" aria-label="打开辅助面板"><svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="2" width="10" height="10" fill="none" stroke="currentColor"/></svg></button>
        </div>
      </div>
    </header>
    <div style="padding:16px" data-testid="all-projects-comm-view">R5 夹具</div>
  </main>
</div>
</body></html>`;
  }
  if (variant.startsWith("r3-")) {
    const isBadR3 = variant === "r3-bad-desktop";
    const r3Css = `
:root{${vars}--gs-win-caption-w:138px;--gs-nonmac-electron-inset-r:0px;color-scheme:${theme}}
*{box-sizing:border-box} html,body{margin:0;height:100%;overflow:hidden}
body{background:var(--app-shell);color:var(--foreground);font:13px/1.4 -apple-system,"PingFang SC",sans-serif}
.gs-shell{display:flex;height:100vh;width:100vw;overflow:hidden;background:var(--app-shell)}
.gs-col1{position:relative;width:52px;flex:none;height:100%;display:flex;flex-direction:column;align-items:center;padding:8px 0 12px;gap:4px;background:var(--app-shell);border-right:1px solid var(--sidebar-border)}
.gs-zone{display:flex;flex-direction:column;align-items:center;gap:4px}
.gs-rail-btn{width:36px;height:36px;flex:none;position:relative;border:0;border-radius:8px;background:transparent;color:var(--muted-foreground);display:flex;align-items:center;justify-content:center}
.gs-rail-btn[data-active="true"]{background:var(--sidebar-accent);color:var(--sidebar-accent-foreground)}
.gs-rail-div{width:24px;height:1px;flex:none;background:var(--sidebar-border);margin:6px 0}
.gs-rail-spacer{flex:1}
.inbox-badge{position:absolute;top:0;right:-2px;display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:9999px;background:var(--primary);color:var(--primary-foreground);font-size:11px;font-weight:600;line-height:1}
.gs-col2{position:relative;width:260px;flex:none;height:100%;background:var(--sidebar);border-right:1px solid var(--sidebar-border);padding:8px;display:flex;flex-direction:column;gap:8px;overflow:visible}
.gs-sec{display:flex;flex-direction:column;gap:4px;padding:6px;border-radius:8px;background:var(--surface)}
.gs-row-btn{width:100%;border:0;border-radius:8px;background:transparent;color:var(--foreground);font-family:inherit;font-size:13px;line-height:1.4;padding:6px 8px;display:flex;align-items:center;gap:8px;text-align:left;cursor:pointer}
.gs-v2-proj-badge{width:24px;height:24px;flex:none;display:inline-flex;align-items:center;justify-content:center;border-radius:${isBadR3 ? "6px" : "9999px"};background:var(--muted-fill);font-size:11px;font-weight:600}
.gs-av-sm{width:28px;height:28px;flex:none;display:inline-flex;align-items:center;justify-content:center;border-radius:9999px;background:var(--muted-fill)}
.gs-col3{flex:1;min-width:340px;height:100%;display:flex;flex-direction:column;background:var(--page-canvas);position:relative;overflow:hidden}
.gs-col3-header{height:48px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 12px;border-bottom:1px solid var(--border)}
.gs-c3-right{display:flex;align-items:center;gap:4px}
.gs-icon-btn{width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center}
.gs-popover{position:fixed;left:60px;top:12px;width:260px;border-radius:12px;background:var(--surface-raised);padding:8px;z-index:75;display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--foreground)}
`;
    const rIcon = (label, active, badge, tid, extra = "") =>
      `<button type="button" class="gs-rail-btn"${tid ? ` data-testid="${tid}"` : ""}${extra} data-active="${active ? "true" : "false"}" aria-label="${label}"><svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>${badge ? `<span class="inbox-badge" data-testid="v1-nav-inbox-badge">${badge}</span>` : ""}</button>`;
    const r3Script = `<script>
(function(){
  var launcher = document.querySelector('[data-testid="header-tool-launcher"]');
  var layer = document.getElementById('tool-menu-layer');
  if (launcher && layer) {
    var open = false;
    launcher.addEventListener('click', function(){
      open = !open;
      layer.innerHTML = open ? '<div role="menu" data-testid="tool-launcher-menu" style="position:fixed;top:52px;right:12px;background:var(--surface-raised);padding:6px;border-radius:10px"><button type="button" role="menuitem">运行中控台</button></div>' : '';
    });
    document.addEventListener('keydown', function(e){ if (e.key === 'Escape' && open) { open = false; layer.innerHTML = ''; } });
  }
})();
</script>`;
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>r3 self-test ${variant}</title><style>${r3Css}</style></head>
<body>
<div class="gs-shell" data-testid="gs-shell" data-3plus1-shell="true" data-col4-open="false">
  <aside class="gs-col1" data-testid="col1-rail" data-3plus1-col="1" data-expanded="false" data-col1-mode="rail">
    <div class="gs-zone" data-testid="primary-rail-zone-a">
      ${rIcon("切换项目", false, "", "project-switcher-trigger", ' data-scope="all"')}
      ${rIcon("全局搜索", false, "", "v1-sidebar-search-trigger")}
    </div>
    <div class="gs-rail-div"></div>
    ${rIcon("收件箱", false, "1", "v1-nav-inbox")}
    ${rIcon("会话", false, "", "rail-nav-comm")}
    ${rIcon("任务", false, "", "rail-nav-tasks")}
    ${rIcon("看板", false, "", "project-view-tab-board")}
    ${rIcon("文档", false, "", "rail-nav-docs")}
    ${rIcon("团队与治理", true, "", "project-view-tab-team")}
    ${rIcon("游戏预览", false, "", "rail-nav-preview")}
    <div class="gs-rail-spacer"></div>
    <div class="gs-zone" data-testid="primary-rail-zone-c">
      <button type="button" class="gs-rail-btn" data-testid="account-menu-trigger" aria-label="账户与设置">
        <span class="gs-av-sm" data-avatar-kind="preset" data-avatar-shape="circle"><svg width="28" height="28" viewBox="0 0 40 40"><circle data-avatar-frame="human" cx="20" cy="20" r="19.5" fill="none" stroke="currentColor" stroke-width="1"/></svg></span>
      </button>
    </div>
    <div data-testid="col1-resize-handle" role="separator" aria-label="拖拽展开或收起导航栏" style="position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20"></div>
  </aside>
  <aside class="gs-col2" data-testid="col2-list" data-3plus1-col="2">
    <div data-testid="left-sidebar-resize-handle" role="separator" aria-label="调整侧边栏宽度" style="position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20"></div>
    <div class="gs-sec" data-testid="col2-global-board-panel">
      <button type="button" class="gs-row-btn" data-testid="col2-studio-tool-overview">全部项目总览</button>
      <button type="button" class="gs-row-btn" data-testid="col2-studio-tool-cross_board">跨项目看板</button>
      ${isBadR3 ? `<button type="button" class="gs-row-btn" data-testid="col2-studio-tool-workflows">工作流编排</button><button type="button" class="gs-row-btn" data-testid="col2-studio-tool-studio">创意工作室</button>` : ""}
    </div>
    <div class="gs-sec" data-testid="col2-global-team-panel">
      ${isBadR3 ? `<div data-testid="col2-studio-group-collab"><button type="button" class="gs-row-btn" data-testid="col2-studio-tool-studio">创作工作室</button></div>` : `<button type="button" class="gs-row-btn" data-testid="col2-studio-tool-member_templates">角色模板库</button><button type="button" class="gs-row-btn" data-testid="col2-studio-tool-capabilities">通用能力库</button><button type="button" class="gs-row-btn" data-testid="col2-studio-tool-workflows">工作流编排</button><button type="button" class="gs-row-btn" data-testid="col2-studio-tool-nodes">节点与治理</button><button type="button" class="gs-row-btn" data-testid="col2-studio-tool-users">用户与权限</button>`}
    </div>
  </aside>
  <main class="gs-col3 gs-main-canvas" data-testid="col3-canvas" data-3plus1-col="3">
    <header class="gs-col3-header" data-testid="col3-header" data-v2-page-header="true">
      <span>全部项目 · 团队与治理</span>
      <div class="gs-c3-right" data-testid="right-dock-utility-cluster">
        <button type="button" class="gs-icon-btn" data-testid="header-tool-dock-toggle" aria-label="打开辅助面板"><svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="2" width="10" height="10" fill="none" stroke="currentColor"/></svg></button>
      </div>
    </header>
    <div style="padding:16px">R3 夹具</div>
  </main>
</div>
<div class="gs-popover" data-testid="project-switcher-popover" role="menu">
  <button type="button" class="gs-row-btn" role="menuitem"><span class="gs-v2-proj-badge" data-avatar-shape="${isBadR3 ? "rounded-square" : "circle"}">全</span><span>全部项目</span></button>
  <button type="button" class="gs-row-btn" role="menuitem"><span class="gs-v2-proj-badge" data-avatar-shape="${isBadR3 ? "rounded-square" : "circle"}">星</span><span>星际幸存者</span></button>
  ${isBadR3 ? "" : `<button type="button" class="gs-row-btn" role="menuitem" data-testid="project-switcher-creator-studio">创意工作室</button>`}
  <button type="button" class="gs-row-btn" role="menuitem" data-testid="project-switcher-create-project">新建项目</button>
</div>
<div id="tool-menu-layer"></div>
</body></html>`;
  }
  if (variant.startsWith("r2-")) {
    const isBadR2 = variant === "r2-bad-desktop";
    const r2Css = `
:root{${vars}--gs-win-caption-w:138px;--gs-nonmac-electron-inset-r:0px;color-scheme:${theme}}
*{box-sizing:border-box} html,body{margin:0;height:100%;overflow:hidden}
body{background:var(--app-shell);color:var(--foreground);font:13px/1.4 -apple-system,"PingFang SC",sans-serif}
.gs-shell{display:flex;height:100vh;width:100vw;overflow:hidden;background:var(--app-shell)}
.gs-col1{position:relative;width:52px;flex:none;height:100%;display:flex;flex-direction:column;align-items:center;padding:8px 0 12px;gap:4px;background:var(--app-shell);border-right:1px solid var(--sidebar-border)}
.gs-zone{display:flex;flex-direction:column;align-items:center;gap:4px}
.gs-rail-btn{width:36px;height:36px;flex:none;position:relative;border:0;border-radius:8px;background:transparent;color:var(--muted-foreground);display:flex;align-items:center;justify-content:center}
.gs-rail-btn[data-active="true"]{background:var(--sidebar-accent);color:var(--sidebar-accent-foreground)}
.gs-rail-div{width:24px;height:1px;flex:none;background:var(--sidebar-border);margin:6px 0}
.gs-rail-spacer{flex:1}
.inbox-badge{position:absolute;top:0;right:-2px;display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:9999px;background:var(--primary);color:var(--primary-foreground);font-size:11px;font-weight:600;line-height:1}
.gs-col2{position:relative;width:260px;flex:none;height:100%;background:var(--sidebar);border-right:1px solid var(--sidebar-border);padding:8px;display:flex;flex-direction:column;gap:8px;overflow:visible}
.gs-row-btn{width:100%;border:0;border-radius:8px;background:transparent;color:var(--foreground);font-family:inherit;font-size:13px;line-height:1.4;padding:8px;display:flex;align-items:center;gap:8px;text-align:left;cursor:pointer}
.gs-av{width:40px;height:40px;flex:none;display:inline-flex;align-items:center;justify-content:center;border-radius:${isBadR2 ? "8px" : "9999px"};background:var(--muted-fill)}
.gs-av-sm{width:28px;height:28px;flex:none;display:inline-flex;align-items:center;justify-content:center;border-radius:9999px;background:var(--muted-fill)}
.gs-col3{flex:1;min-width:340px;height:100%;display:flex;flex-direction:column;background:var(--page-canvas);position:relative;overflow:hidden}
.gs-col3-header{height:48px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 12px;border-bottom:1px solid var(--border)}
.gs-c3-right{display:flex;align-items:center;gap:4px}
.gs-icon-btn{width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center}
.gs-popover{position:fixed;left:${isBadR2 ? "60px" : "8px"};bottom:${isBadR2 ? "12px" : "56px"};width:256px;height:180px;border-radius:12px;background:var(--surface-raised);padding:8px;z-index:75;font-size:12px;color:var(--foreground)}
.gs-leaked{display:none;padding:6px;border-radius:8px;background:var(--surface)}
`;
    const rIcon = (label, active, badge, tid, extra = "") =>
      `<button type="button" class="gs-rail-btn"${tid ? ` data-testid="${tid}"` : ""}${extra} data-active="${active ? "true" : "false"}" aria-label="${label}"><svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>${badge ? `<span class="inbox-badge" data-testid="v1-nav-inbox-badge">${badge}</span>` : ""}</button>`;
    const r2Script = `<script>
(function(){
  var launcher = document.querySelector('[data-testid="header-tool-launcher"]');
  var layer = document.getElementById('tool-menu-layer');
  if (launcher && layer) {
    var open = false;
    launcher.addEventListener('click', function(){
      open = !open;
      layer.innerHTML = open ? '<div role="menu" data-testid="tool-launcher-menu" style="position:fixed;top:52px;right:12px;background:var(--surface-raised);padding:6px;border-radius:10px"><button type="button" role="menuitem">运行中控台</button></div>' : '';
    });
    document.addEventListener('keydown', function(e){ if (e.key === 'Escape' && open) { open = false; layer.innerHTML = ''; } });
  }
  var rowBtn = document.querySelector('[data-r2-inline-trigger]');
  var sw = document.querySelector('[data-testid="project-switcher-trigger"]');
  var stage = document.querySelector('[data-testid="all-projects-comm-view"]');
  var leaked = document.querySelector('[data-testid="col2-chat-panel"]');
  if (rowBtn && sw && stage) {
    rowBtn.addEventListener('click', function(){
      if (${isBadR2 ? "true" : "false"}) {
        sw.setAttribute('data-scope', 'project');
        if (leaked) leaked.style.display = 'block';
      } else {
        stage.textContent = '全局态原地已打开 · 项目主管';
      }
    });
  }
})();
</script>`;
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>r2 self-test ${variant}</title><style>${r2Css}</style></head>
<body>
<div class="gs-shell" data-testid="gs-shell" data-3plus1-shell="true" data-col4-open="false">
  <aside class="gs-col1" data-testid="col1-rail" data-3plus1-col="1" data-expanded="false" data-col1-mode="rail">
    <div class="gs-zone" data-testid="primary-rail-zone-a">
      ${rIcon("切换项目", false, "", "project-switcher-trigger", ' data-scope="all"')}
      ${rIcon("全局搜索", false, "", "v1-sidebar-search-trigger")}
    </div>
    <div class="gs-rail-div"></div>
    ${rIcon("收件箱", false, "1", "v1-nav-inbox")}
    ${rIcon("会话", true, "", "rail-nav-comm")}
    ${rIcon("任务", false, "", "rail-nav-tasks")}
    ${rIcon("看板", false, "", "project-view-tab-board")}
    ${rIcon("文档", false, "", "rail-nav-docs")}
    ${rIcon("团队与治理", false, "", "project-view-tab-team")}
    ${rIcon("游戏预览", false, "", "rail-nav-preview")}
    <div class="gs-rail-spacer"></div>
    <div class="gs-zone" data-testid="primary-rail-zone-c">
      <div class="gs-popover" data-testid="account-menu-popover"${isBadR2 ? "" : ' data-popover-placement="top-start"'} role="menu" aria-label="账户与设置菜单">账户与设置菜单</div>
      <button type="button" class="gs-rail-btn" data-testid="account-menu-trigger" aria-label="账户与设置">
        <span class="gs-av-sm" data-avatar-kind="preset" data-avatar-shape="circle"><svg width="28" height="28" viewBox="0 0 40 40"><circle data-avatar-frame="human" cx="20" cy="20" r="19.5" fill="none" stroke="currentColor" stroke-width="1"/></svg></span>
      </button>
    </div>
    <div data-testid="col1-resize-handle" role="separator" aria-label="拖拽展开或收起导航栏" style="position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20"></div>
  </aside>
  <aside class="gs-col2" data-testid="col2-list" data-3plus1-col="2">
    <div data-testid="left-sidebar-resize-handle" role="separator" aria-label="调整侧边栏宽度" style="position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20"></div>
    <div data-testid="col2-global-comm-panel">
      <button type="button" class="gs-row-btn" data-testid="col2-studio-tool-global_chat">全局调度</button>
      <button type="button" class="gs-row-btn" data-r2-inline-trigger="true">
        <span class="gs-av" data-avatar-kind="bot" data-avatar-shape="${isBadR2 ? "rounded-square" : "circle"}"><svg width="40" height="40" viewBox="0 0 40 40">${isBadR2 ? '<rect data-avatar-frame="bot" x="0.5" y="0.5" width="39" height="39" rx="10" fill="none" stroke="currentColor" stroke-width="1"/>' : '<circle data-avatar-frame="bot" cx="20" cy="20" r="19.5" fill="none" stroke="currentColor" stroke-width="1"/>'}</svg></span>
        <span>星际幸存者</span>
      </button>
      <div class="gs-leaked" data-testid="col2-chat-panel">泄漏的单项目面板</div>
    </div>
  </aside>
  <main class="gs-col3 gs-main-canvas" data-testid="col3-canvas" data-3plus1-col="3">
    <header class="gs-col3-header" data-testid="col3-header" data-v2-page-header="true">
      <span>全部项目 · 会话</span>
      <div class="gs-c3-right" data-testid="right-dock-utility-cluster">
        <button type="button" class="gs-icon-btn" data-testid="header-tool-dock-toggle" aria-label="打开辅助面板"><svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="2" width="10" height="10" fill="none" stroke="currentColor"/></svg></button>
      </div>
    </header>
    <div style="padding:16px" data-testid="all-projects-comm-view">全局态会话视图</div>
  </main>
</div>
<div id="tool-menu-layer"></div>
${r2Script}
</body></html>`;
  }
  if (variant.startsWith("r1-")) {
    const isBadR1 = variant === "r1-bad-desktop";
    const r1Css = `
:root{${vars}--gs-win-caption-w:138px;--gs-nonmac-electron-inset-r:0px;color-scheme:${theme}}
*{box-sizing:border-box} html,body{margin:0;height:100%;overflow:hidden}
body{background:var(--app-shell);color:var(--foreground);font:13px/1.4 -apple-system,"PingFang SC",sans-serif}
.gs-shell{display:flex;height:100vh;width:100vw;overflow:hidden;background:var(--app-shell)}
.gs-col1{position:relative;width:52px;flex:none;height:100%;display:flex;flex-direction:column;align-items:center;padding:8px 0 12px;gap:4px;background:var(--app-shell);border-right:1px solid var(--sidebar-border)}
.gs-zone{display:flex;flex-direction:column;align-items:center;gap:4px}
.gs-rail-btn{width:36px;height:36px;flex:none;position:relative;border:0;border-radius:8px;background:transparent;color:var(--muted-foreground);display:flex;align-items:center;justify-content:center}
.gs-rail-btn[data-active="true"]{background:var(--sidebar-accent);color:var(--sidebar-accent-foreground)}
.gs-rail-div{width:24px;height:1px;flex:none;background:var(--sidebar-border);margin:6px 0}
.gs-rail-spacer{flex:1}
.inbox-badge{position:absolute;top:0;right:-2px;display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:9999px;background:var(--primary);color:var(--primary-foreground);font-size:11px;font-weight:600;line-height:1}
.gs-col2{position:relative;width:260px;flex:none;height:100%;background:var(--sidebar);border-right:1px solid var(--sidebar-border);padding:8px;display:flex;flex-direction:column;gap:8px;overflow:visible}
.gs-col2-sec{padding:6px;border-radius:8px;background:var(--surface);display:flex;flex-direction:column;gap:4px}
.gs-col2-sec input{width:100%;height:26px;border:1px solid var(--input-border);border-radius:6px;background:var(--muted-fill);color:var(--foreground);padding:0 8px;font-size:12px}
.gs-mini-btn{height:24px;border:0;border-radius:6px;background:transparent;color:var(--foreground);font-size:12px;text-align:left;padding:0 6px;display:inline-flex;align-items:center;gap:4px}
.gs-col3{flex:1;min-width:340px;height:100%;display:flex;flex-direction:column;background:var(--page-canvas);position:relative;overflow:hidden}
.gs-col3-header{height:48px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 12px;border-bottom:1px solid var(--border)}
.gs-c3-right{display:flex;align-items:center;gap:4px}
.gs-icon-btn{width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center}
.gs-board{flex:1;padding:12px;display:flex;gap:12px}
.gs-col-card{width:240px;border-radius:12px;padding:10px;background:var(--surface);display:flex;flex-direction:column;gap:6px}
.gs-chat-row{position:relative;display:flex;align-items:center;gap:8px;padding:6px;border-radius:8px;background:var(--surface)}
.gs-av-wrap{position:relative;display:inline-flex;flex:none}
.gs-av{width:${isBadR1 ? "28px" : "40px"};height:${isBadR1 ? "28px" : "40px"};border-radius:${isBadR1 ? "8px" : "9999px"};background:var(--muted-fill);display:inline-flex;align-items:center;justify-content:center;font-size:12px}
.gs-bot-badge{position:absolute;left:-5px;bottom:-4px;width:16px;height:16px;border-radius:9999px;background:var(--surface-raised);display:inline-flex;align-items:center;justify-content:center}
.gs-comm-row-expand{width:22px;height:22px;border:0;background:transparent;color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center;opacity:${isBadR1 ? "1" : "0"}}
`;
    const rIcon = (label, active, badge, tid) =>
      `<button type="button" class="gs-rail-btn"${tid ? ` data-testid="${tid}"` : ""} data-active="${active ? "true" : "false"}" aria-label="${label}"><svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>${badge ? `<span class="inbox-badge" data-testid="v1-nav-inbox-badge">${badge}</span>` : ""}</button>`;
    const r1Script = `<script>
(function(){
  var btn = document.querySelector('[data-testid="header-tool-launcher"]');
  var layer = document.getElementById('tool-menu-layer');
  if (btn && layer) {
    var open = false;
    btn.addEventListener('click', function(){
      open = !open;
      layer.innerHTML = open ? '<div role="menu" data-testid="tool-launcher-menu" style="position:fixed;top:52px;right:12px;background:var(--surface-raised);padding:6px;border-radius:10px"><button type="button" role="menuitem">运行中控台</button></div>' : '';
    });
    document.addEventListener('keydown', function(e){ if (e.key === 'Escape' && open) { open = false; layer.innerHTML = ''; } });
  }
})();
</script>`;
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>r1 self-test ${variant}</title><style>${r1Css}</style></head>
<body>
<div class="gs-shell" data-testid="gs-shell" data-3plus1-shell="true" data-col4-open="false">
  <aside class="gs-col1" data-testid="col1-rail" data-3plus1-col="1" data-expanded="false" data-col1-mode="rail">
    <div class="gs-zone" data-testid="primary-rail-zone-a">
      ${rIcon("切换项目", false, "", "project-switcher-trigger")}
      ${rIcon("全局搜索", false, "", "v1-sidebar-search-trigger")}
    </div>
    <div class="gs-rail-div"></div>
    ${rIcon("收件箱", false, "1", "v1-nav-inbox")}
    ${rIcon("会话", true, "", "rail-nav-comm")}
    ${rIcon("任务", false, "", "rail-nav-tasks")}
    ${rIcon("看板", false, "", "project-view-tab-board")}
    ${rIcon("文档", false, "", "rail-nav-docs")}
    ${rIcon("团队与治理", false, "", "project-view-tab-team")}
    ${rIcon("游戏预览", false, "", "rail-nav-preview")}
    <div class="gs-rail-spacer"></div>
    <div class="gs-zone" data-testid="primary-rail-zone-c">
      ${isBadR1 ? `${rIcon("内置浏览器", false, "", "rail-tool-browser")}${rIcon("设置", false, "", "v1-footer-settings-btn")}${rIcon("展开文字轨", false, "", "rail-expand-toggle")}` : ""}
      ${rIcon("账户菜单", false, "", "account-menu-trigger")}
    </div>
    <div data-testid="col1-resize-handle" role="separator" aria-label="拖拽展开或收起导航栏" style="position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20"></div>
  </aside>
  <aside class="gs-col2" data-testid="col2-list" data-3plus1-col="2">
    <div data-testid="left-sidebar-resize-handle" role="separator" aria-label="调整侧边栏宽度" style="position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20"></div>
    <div class="gs-col2-sec" data-testid="col2-docs-panel">
      <input type="text" aria-label="搜索文档" value="" placeholder="搜索文档">
      ${isBadR1 ? `<button type="button" class="gs-mini-btn" data-testid="col2-docs-filter-toggle">全部现行</button>` : ""}
      <div data-testid="col2-docs-group-ledgers"><button type="button" class="gs-mini-btn" data-testid="col2-docs-group-ledgers-toggle" aria-expanded="${isBadR1 ? "true" : "false"}">核心三账本</button></div>
      <div data-testid="col2-docs-group-design"><button type="button" class="gs-mini-btn" data-testid="col2-docs-group-design-toggle" aria-expanded="true">策划文档</button></div>
    </div>
    <div class="gs-col2-sec" data-testid="col2-preview-panel">
      ${isBadR1 ? `<button type="button" class="gs-mini-btn" data-testid="col2-preview-source-web">Web</button><div data-testid="col2-preview-group-controls">控制</div>` : `<div data-testid="col2-preview-group-screenshots">验收截图</div><div data-testid="col2-preview-group-reports">构建报告</div>`}
    </div>
    <div class="gs-col2-sec" data-testid="col2-inbox-panel">
      <div data-testid="col2-inbox-group-needs-me"><div data-testid="col2-inbox-row-d1">待确认</div></div>
      ${isBadR1 ? `<div data-testid="col2-inbox-group-working"><div data-testid="col2-inbox-row-w1">推进中</div></div><div data-testid="col2-inbox-group-alerts"></div>` : ""}
    </div>
    <div class="gs-col2-sec" data-testid="col2-chat-panel">
      <section data-testid="col2-chat-group-bots">
        ${isBadR1 ? `<h4>机器人 1</h4>` : ""}
        <div class="gs-chat-row" data-testid="comm-member-row-m1">
          ${isBadR1 ? `<button type="button" class="gs-comm-row-expand" data-testid="comm-member-expand-m1" aria-label="展开"><svg width="12" height="12" viewBox="0 0 12 12"><path d="M4 2l4 4-4 4" fill="none" stroke="currentColor"/></svg></button>` : ""}
          <span class="gs-av-wrap">
            <span class="gs-av" data-avatar-kind="bot" data-avatar-shape="${isBadR1 ? "rounded-square" : "circle"}">B</span>
            ${isBadR1 ? "" : `<span class="gs-bot-badge" data-avatar-identity-badge="bot"></span>`}
          </span>
          <span style="flex:1;min-width:0">程序</span>
          ${isBadR1 ? "" : `<button type="button" class="gs-comm-row-expand" data-testid="comm-member-expand-m1" aria-label="展开"><svg width="12" height="12" viewBox="0 0 12 12"><path d="M4 2l4 4-4 4" fill="none" stroke="currentColor"/></svg></button>`}
        </div>
      </section>
    </div>
  </aside>
  <main class="gs-col3 gs-main-canvas" data-testid="col3-canvas" data-3plus1-col="3">
    <header class="gs-col3-header" data-testid="col3-header" data-v2-page-header="true">
      <span>R1 Self Test</span>
      <div class="gs-c3-right" data-testid="right-dock-utility-cluster">
        <button type="button" class="gs-icon-btn" data-testid="header-tool-dock-toggle" aria-label="打开辅助面板"><svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="2" width="10" height="10" fill="none" stroke="currentColor"/></svg></button>
      </div>
    </header>
    <div class="gs-board" data-testid="project-task-kanban-board">
      <div class="gs-col-card" data-testid="kanban-column-executing"><div data-testid="kanban-job-card-run-1">运行中</div></div>
      <div class="gs-col-card" data-testid="kanban-column-completed">
        ${isBadR1 ? `<button type="button" class="gs-mini-btn" data-testid="kanban-done-collapse-toggle">折叠</button>` : `<div data-testid="kanban-job-card-done-1">已完成</div>`}
      </div>
    </div>
  </main>
</div>
<div id="tool-menu-layer"></div>
${r1Script}
</body></html>`;
  }
  if (variant.startsWith("v8-")) {
    const isBadDesktop = variant === "v8-bad-desktop";
    const isBadMobile = variant === "v8-bad-mobile";
    const v8Css = `
:root{${vars}--gs-win-caption-w:138px;--gs-nonmac-electron-inset-r:0px;color-scheme:${theme}}
*{box-sizing:border-box} html,body{margin:0;height:100%;overflow:hidden}
body{background:var(--app-shell);color:var(--foreground);font:13px/1.4 -apple-system,"PingFang SC",sans-serif}
.gs-shell{display:flex;height:100vh;width:100vw;overflow:hidden;background:var(--app-shell)}
.gs-col1{position:relative;width:52px;flex:none;height:100%;display:flex;flex-direction:column;align-items:center;padding:8px 0 12px;gap:4px;background:var(--app-shell);border-right:1px solid var(--sidebar-border)}
.gs-rail-btn{width:36px;height:36px;flex:none;position:relative;border:0;border-radius:8px;background:transparent;color:var(--muted-foreground);display:flex;align-items:center;justify-content:center}
.gs-rail-btn[data-active="true"]{background:var(--sidebar-accent);color:var(--sidebar-accent-foreground)}
.gs-rail-div{width:24px;height:1px;flex:none;background:var(--sidebar-border);margin:6px 0}
.gs-rail-spacer{flex:1}
.inbox-badge{position:absolute;top:2px;right:2px;display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:9999px;background:var(--primary);color:var(--primary-foreground);font-size:11px;font-weight:600;line-height:1}
.gs-col2{position:relative;width:260px;flex:none;height:100%;background:var(--sidebar);border-right:1px solid var(--sidebar-border);padding:12px}
.gs-col3{flex:1;min-width:340px;height:100%;display:flex;flex-direction:column;background:var(--page-canvas);position:relative;overflow:hidden}
.gs-col3-header{height:48px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 12px;border-bottom:1px solid var(--border)}
.gs-c3-right{display:flex;align-items:center;gap:4px}
.gs-icon-btn{width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center}
.gs-stream-wrap{position:relative;flex:1;display:flex;flex-direction:column;padding:16px}
.gs-unified-composer{margin-top:auto;border:1px solid var(--surface-border);border-radius:12px;background:var(--surface);padding:10px}
.gs-unified-composer textarea{width:100%;height:38px;border:0;background:transparent;color:var(--foreground);font:14px/1.4 inherit;resize:none}
.gs-composer-bar{display:flex;align-items:center;justify-content:space-between;height:32px}
.gs-composer-left{display:flex;align-items:center;gap:4px}
.gs-send{width:28px;height:28px;border:0;border-radius:9999px;background:var(--primary);color:var(--primary-foreground)}
.gs-chat-minimap-rail{${isBadDesktop ? "position:static;width:120px;height:120px;" : "position:absolute;right:8px;top:50%;transform:translateY(-50%);width:16px;"}display:flex;flex-direction:column;align-items:flex-end;gap:5px}
.gs-tick{width:12px;height:2px;border-radius:9999px;background:var(--muted-foreground)}
.gs-chat-minimap-popover{position:absolute;right:32px;top:80px;width:180px;padding:8px;border-radius:10px;background:var(--surface-raised);border:1px solid var(--surface-border);display:none}
.gs-filter-wall{display:flex;gap:4px;margin-bottom:8px}
.gs-chip{height:24px;border:0;border-radius:6px;padding:0 8px;background:var(--muted-fill);color:var(--foreground);font-size:12px}
.mob{display:none}
@media (max-width:1023px){
  .gs-shell{display:none}
  .mob{display:flex;flex-direction:column;height:100vh}
  [data-testid=mobile-project-header]{height:44px;flex:none;background:var(--app-shell);display:flex;align-items:center;justify-content:space-between;padding:0 12px;border-bottom:1px solid var(--border)}
  .mob-pill{height:32px;border:0;border-radius:9999px;background:var(--muted-fill);color:var(--foreground);padding:0 10px;font-size:13px}
  .mob .content{flex:1;background:var(--page-canvas);padding:16px}
  [data-testid=mobile-tab-bar]{position:fixed;left:0;right:0;bottom:0;height:52px;background:var(--sidebar);border-top:1px solid var(--sidebar-border);display:grid;grid-template-columns:repeat(5,minmax(0,1fr));align-items:stretch}
  [data-testid=mobile-tab-bar] button{position:relative;border:0;background:transparent;color:var(--muted-foreground);font:inherit;min-height:44px;padding:0}
}
`;
    const rIcon = (label, active, badge) =>
      `<button type="button" class="gs-rail-btn" data-active="${active ? "true" : "false"}" aria-label="${label}"><svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>${badge ? `<span class="inbox-badge" data-testid="v1-nav-inbox-badge">${badge}</span>` : ""}</button>`;
    const script = `<script>
(function(){
  var btn = document.querySelector('[data-testid="header-tool-launcher"]');
  var layer = document.getElementById('tool-menu-layer');
  if (btn && layer) {
    var open = false;
    btn.addEventListener('click', function(){
      open = !open;
      layer.innerHTML = open ? '<div role="menu" data-testid="tool-launcher-menu" style="position:fixed;top:52px;right:12px;background:var(--surface-raised);padding:6px;border-radius:10px"><button type="button" role="menuitem">运行中控台</button></div>' : '';
    });
    document.addEventListener('keydown', function(e){ if (e.key === 'Escape' && open) { open = false; layer.innerHTML = ''; } });
  }
  var rail = document.querySelector('.gs-chat-minimap-rail');
  var pop = document.querySelector('.gs-chat-minimap-popover');
  if (rail && pop) {
    rail.addEventListener('mousemove', function(){ pop.style.display = 'block'; });
    rail.addEventListener('mouseenter', function(){ pop.style.display = 'block'; });
  }
})();
</script>`;
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>v8 self-test ${variant}</title><style>${v8Css}</style></head>
<body>
<div class="gs-shell" data-testid="gs-shell" data-3plus1-shell="true" data-col4-open="false">
  <aside class="gs-col1" data-testid="col1-rail" data-3plus1-col="1" data-expanded="false" data-col1-mode="rail">
    <div style="display:flex;flex-direction:column;align-items:center;gap:4px" data-testid="primary-rail-zone-a">
      ${rIcon("切换项目", false)}
      ${rIcon("全局搜索", false)}
    </div>
    <div class="gs-rail-div"></div>
    ${rIcon("收件箱", false, "2")}
    ${rIcon("会话", true)}
    ${rIcon("任务", false)}
    ${rIcon("看板", false)}
    ${rIcon("文档", false)}
    ${rIcon("团队与治理", false)}
    ${rIcon("游戏预览", false)}
    <div class="gs-rail-spacer"></div>
    ${isBadDesktop ? `<div data-testid="v1-nav-all-projects">旧底部全部项目</div>` : ""}
    <div style="display:flex;flex-direction:column;align-items:center;gap:4px" data-testid="primary-rail-zone-c">
      ${rIcon("账户菜单", false).replace('class="gs-rail-btn"', 'class="gs-rail-btn" data-testid="account-menu-trigger"')}
    </div>
    <div data-testid="col1-resize-handle" role="separator" aria-label="拖拽展开或收起导航栏" style="position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20"></div>
  </aside>
  <aside class="gs-col2" data-testid="col2-list" data-3plus1-col="2">会话列表<div data-testid="left-sidebar-resize-handle" role="separator" aria-label="调整侧边栏宽度" style="position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20"></div></aside>
  <main class="gs-col3 gs-main-canvas" data-testid="col3-canvas" data-3plus1-col="3">
    <header class="gs-col3-header" data-testid="col3-header" data-v2-page-header="true">
      <span>项目主管</span>
      <div class="gs-c3-right" data-testid="right-dock-utility-cluster">
        <button type="button" class="gs-icon-btn" data-testid="header-tool-dock-toggle" aria-label="打开辅助面板"><svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="2" width="10" height="10" fill="none" stroke="currentColor"/></svg></button>
      </div>
    </header>
    <div class="gs-stream-wrap">
      ${isBadDesktop ? `<div data-testid="project-needs-you-strip">旧待确认条</div><div data-testid="board-filter-bar" class="gs-filter-wall">${Array.from({ length: 6 }, (_, i) => `<button type="button" class="gs-chip">筛选${i + 1}</button>`).join("")}</div>` : ""}
      <div class="gs-chat-minimap-rail" data-testid="chat-outline-rail"><span class="gs-tick"></span><span class="gs-tick"></span></div>
      <div class="gs-chat-minimap-popover" data-testid="chat-outline-panel">大纲浮层</div>
      <div class="gs-unified-composer" data-testid="dispatch-composer-shell">
        <textarea aria-label="消息输入框" placeholder="输入消息"></textarea>
        <div class="gs-composer-bar" data-unified-composer-bar="true" data-testid="dispatch-composer-bar">
          <div class="gs-composer-left">
            <button type="button" class="gs-icon-btn" data-testid="dispatch-attach-trigger-btn" aria-haspopup="menu" aria-label="添加内容"><svg width="14" height="14" viewBox="0 0 14 14"><path d="M7 2v10M2 7h10" stroke="currentColor"/></svg></button>
            ${isBadDesktop ? `<button type="button" class="gs-icon-btn" data-testid="composer-mode-switch" aria-label="模式">模式</button><button type="button" class="gs-icon-btn" data-testid="dispatch-mention-trigger" aria-label="提及">@</button>` : ""}
          </div>
          <button type="button" class="gs-send" data-unified-primary-action="true" data-testid="dispatch-send-btn" aria-label="发送"><svg width="12" height="12" viewBox="0 0 12 12"><path d="M6 10V2M3 5l3-3 3 3" fill="none" stroke="currentColor"/></svg></button>
        </div>
      </div>
    </div>
  </main>
</div>
<div id="tool-menu-layer"></div>
<div class="mob">
  <header data-testid="mobile-project-header">
    <button type="button" class="mob-pill" data-testid="mobile-project-pill">星际幸存者 ▾</button>
    ${isBadMobile ? `<div data-testid="right-dock-utility-cluster"><button type="button" class="gs-icon-btn" data-testid="header-tool-browser" aria-label="内置浏览器"><svg width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor"/></svg></button></div>` : ""}
  </header>
  <div class="content">v8 移动端视图</div>
  <nav data-testid="mobile-tab-bar">
    <button type="button" data-testid="mobile-tab-inbox">收件箱<span class="inbox-badge" data-testid="mobile-tab-inbox-badge" style="position:static;margin-left:4px">2</span></button>
    <button type="button" data-testid="mobile-tab-comm">会话</button>
    <button type="button" data-testid="mobile-tab-tasks">任务</button>
    <button type="button" data-testid="mobile-tab-preview">预览</button>
    <button type="button" data-testid="mobile-tab-more">更多</button>
  </nav>
</div>
${script}
</body></html>`;
  }
  if (variant.startsWith("3plus1-")) {
    const isOpen =
      variant === "3plus1-good-dock-open" ||
      variant === "3plus1-good-win-open" ||
      variant === "3plus1-bad-open";
    const isWin =
      variant === "3plus1-good-win-closed" ||
      variant === "3plus1-good-win-open" ||
      variant === "3plus1-bad-closed" ||
      variant === "3plus1-bad-open";
    const isBadClosed = variant === "3plus1-bad-closed";
    const isBadOpen = variant === "3plus1-bad-open";
    const isBadOverflow = variant === "3plus1-bad-overflow";
    const isExpanded180 = variant === "3plus1-good-rail-180" || isBadOpen;
    const col1Width = isBadClosed ? 96 : isExpanded180 ? 180 : 52;
    const col2Width = 260;
    const col4Width = isBadOpen ? 560 : 400;
    const htmlAttrs = isWin
      ? ` data-desktop-shell="electron" data-desktop-platform="win32"`
      : ` data-desktop-shell="web" data-desktop-platform="darwin"`;
    const col3PrCss = isBadClosed
      ? "padding-right:12px !important;"
      : isBadOpen
        ? "padding-right:calc(12px + var(--gs-nonmac-electron-inset-r)) !important;"
        : "";
    const col4PrCss = isBadOpen ? "padding-right:10px !important;" : "";
    const launcherMode = isBadClosed ? "broken" : isBadOpen ? "alt-only" : "ok";
    const tpoCss = `
:root{${vars}--gs-win-caption-w:138px;--gs-nonmac-electron-inset-r:0px;color-scheme:${theme}}
html[data-desktop-shell="electron"]:not([data-desktop-platform="darwin"]){--gs-nonmac-electron-inset-r:var(--gs-win-caption-w)}
*{box-sizing:border-box} html,body{margin:0;height:100%;overflow:hidden}
body{background:var(--app-shell);color:var(--foreground);font:13px/1.4 -apple-system,"PingFang SC",sans-serif}
.gs-shell{display:flex;height:100vh;width:100vw;overflow:hidden;background:var(--app-shell)}
.gs-col1{position:relative;width:${col1Width}px;flex:none;height:100%;display:flex;flex-direction:column;align-items:${isExpanded180 ? "stretch" : "center"};padding:${isExpanded180 ? "8px 8px 12px" : "8px 0 12px"};gap:4px;background:var(--app-shell);border-right:1px solid var(--sidebar-border);overflow-y:auto}
.gs-rail-btn{width:${isExpanded180 ? "100%" : "36px"};height:${isExpanded180 ? "32px" : "36px"};flex:none;position:relative;border:0;border-radius:8px;background:transparent;color:var(--muted-foreground);font-family:inherit;font-size:13px;display:flex;align-items:center;justify-content:${isExpanded180 ? "flex-start" : "center"};gap:8px;padding:${isExpanded180 ? "0 8px" : "0"}}
.gs-rail-btn[data-active="true"]{background:var(--sidebar-accent);color:var(--sidebar-accent-foreground);font-weight:600}
.gs-rail-div{width:${isExpanded180 ? "100%" : "24px"};height:1px;flex:none;background:var(--sidebar-border);margin:6px 0}
.gs-rail-spacer{flex:1;min-height:8px}
.inbox-badge{display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:9999px;background:var(--primary);color:var(--primary-foreground);font-size:11px;font-weight:600;line-height:1;${isExpanded180 ? "margin-left:auto" : "position:absolute;top:2px;right:2px"}}
.gs-col2{position:relative;width:${col2Width}px;flex:none;height:100%;display:flex;flex-direction:column;background:var(--sidebar);border-right:1px solid var(--sidebar-border)}
.gs-col2-head{height:44px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 12px;border-bottom:1px solid var(--border);font-weight:600;font-size:14px}
.gs-col2-body{flex:1;padding:8px;display:flex;flex-direction:column;gap:4px}
.gs-list-row{padding:8px 10px;border-radius:8px;color:var(--muted-foreground)}
.gs-list-row[data-active="true"]{background:var(--surface-selected);color:var(--foreground);font-weight:600}
.gs-col3{flex:1;min-width:340px;height:100%;display:flex;flex-direction:column;background:var(--page-canvas);position:relative;overflow:hidden}
.gs-col3-header{height:48px;flex:none;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0 12px;border-bottom:1px solid var(--border);background:var(--page-canvas)}
.gs-shell[data-col4-open="false"] .gs-col3-header{padding-right:calc(12px + var(--gs-nonmac-electron-inset-r))}
.gs-shell[data-col4-open="true"] .gs-col3-header{padding-right:12px}
.gs-col3-header-override{${col3PrCss}}
.gs-c3-right{display:flex;align-items:center;gap:4px;flex:none}
.gs-icon-btn{width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center;cursor:pointer}
.gs-cta{height:28px;border:0;border-radius:8px;padding:0 10px;background:var(--primary);color:var(--primary-foreground);font-size:12px;font-weight:600;cursor:pointer}
.gs-col3-body{flex:1;min-height:0;display:flex;overflow:hidden}
.gs-col3-main{flex:1;min-width:0;padding:16px;overflow-y:auto}
.gs-wiki-sidebar{width:268px;flex:none;height:100%;padding:12px;background:var(--sidebar);border-right:1px solid var(--border)}
.gs-col4{width:${col4Width}px;flex:none;height:100%;display:${isOpen ? "flex" : "none"};flex-direction:column;background:var(--page-canvas);border-left:1px solid var(--border)}
.gs-col4-header{height:48px;flex:none;display:flex;align-items:center;justify-content:space-between;gap:6px;padding:0 10px;border-bottom:1px solid var(--border)}
.gs-shell[data-col4-open="true"] .gs-col4-header{padding-right:calc(10px + var(--gs-nonmac-electron-inset-r))}
.gs-col4-header-override{${col4PrCss}}
.gs-dock-tabs{display:flex;align-items:center;gap:4px;min-width:0;flex:1;overflow:hidden}
.gs-dock-tab{height:28px;padding:0 8px;border:0;border-radius:6px;background:var(--surface-selected);color:var(--foreground);font-size:12px;white-space:nowrap}
.gs-col4-stage{flex:1;min-height:0;min-width:0;display:flex;flex-direction:row;overflow:hidden}
.gs-col4-body{flex:1;min-width:0;padding:12px;font-size:13px;color:var(--muted-foreground)}
.gs-col4-rail{width:36px;flex:none;display:flex;flex-direction:column;align-items:center;gap:6px;padding:8px 0;background:var(--page-canvas);border-left:1px solid var(--border)}
.gs-popover{position:fixed;top:52px;right:16px;width:200px;background:var(--surface-raised);border:1px solid var(--surface-border);border-radius:12px;padding:6px;display:flex;flex-direction:column;gap:2px;z-index:50}
.gs-popover button{height:30px;border:0;border-radius:6px;background:transparent;color:var(--foreground);font-size:13px;text-align:left;padding:0 10px}
.mob{display:none}
@media (max-width:1023px){
  .gs-shell{display:none}
  .mob{display:flex;flex-direction:column;height:100vh}
  [data-testid=mobile-project-header]{height:44px;flex:none;background:var(--app-shell);display:flex;align-items:center;justify-content:space-between;padding:0 12px;border-bottom:1px solid var(--border)}
  .mob-pill{height:32px;border:0;border-radius:9999px;background:var(--muted-fill);color:var(--foreground);padding:0 10px;font-size:13px}
  .mob-icon{width:32px;height:32px;border:0;border-radius:8px;background:transparent;color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center}
  .mob .content{flex:1;background:var(--page-canvas);padding:16px}
  [data-testid=mobile-tab-bar]{position:fixed;left:0;right:0;bottom:0;height:52px;background:var(--sidebar);border-top:1px solid var(--sidebar-border);display:grid;grid-template-columns:repeat(5,minmax(0,1fr));align-items:stretch}
  [data-testid=mobile-tab-bar] button{position:relative;border:0;background:transparent;color:var(--muted-foreground);font:inherit;min-height:44px;padding:0}
}
`;
    const railIcon = (label, active, badge) =>
      `<button type="button" class="gs-rail-btn" data-active="${active ? "true" : "false"}" aria-label="${label}"><svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>${isExpanded180 ? `<span>${label}</span>` : ""}${badge ? `<span class="inbox-badge" data-testid="v1-nav-inbox-badge">${badge}</span>` : ""}</button>`;
    const extraOverflowItems = isBadOverflow
      ? Array.from({ length: 14 }, (_, i) => railIcon(`扩展${i + 1}`, false)).join("")
      : "";
    const launcherScript = `<script>
(function(){
  var btn = document.querySelector('[data-testid="header-tool-launcher"]');
  var layer = document.getElementById('tool-menu-layer');
  if (!btn || !layer) return;
  var mode = ${JSON.stringify(launcherMode)};
  var open = false;
  function render(){
    layer.innerHTML = open
      ? '<div class="gs-popover" role="menu" data-testid="tool-launcher-menu">'
        + '<button type="button" role="menuitem">连接器</button>'
        + '<button type="button" role="menuitem">协作轨迹</button>'
        + '<button type="button" role="menuitem">运行中控台</button>'
        + '<button type="button" role="menuitem">全局队列</button>'
        + '<button type="button" role="menuitem">待我拍板队列</button>'
        + '<button type="button" role="menuitem">扩展插件</button>'
        + '</div>'
      : '';
  }
  btn.addEventListener('click', function(e){
    if (mode === 'broken') return;
    if (mode === 'alt-only' && !e.altKey) return;
    open = !open;
    render();
  });
  document.addEventListener('keydown', function(e){
    if (e.key === 'Escape' && open) { open = false; render(); }
  });
})();
</script>`;
    return `<!doctype html><html lang="zh-CN"${htmlAttrs}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>3plus1 self-test ${variant}</title><style>${tpoCss}</style></head>
<body>
<div class="gs-shell" data-testid="gs-shell" data-3plus1-shell="true" data-col4-open="${isOpen ? "true" : "false"}">
  <aside class="gs-col1" data-testid="col1-rail" data-3plus1-col="1" data-expanded="${isExpanded180 ? "true" : "false"}" data-col1-mode="${isExpanded180 ? "expanded" : "rail"}">
    <div style="display:flex;flex-direction:column;align-items:${isExpanded180 ? "stretch" : "center"};gap:4px" data-testid="primary-rail-zone-a">
      ${railIcon("切换项目", false)}
      ${railIcon("全局搜索", false)}
    </div>
    <div class="gs-rail-div"></div>
    ${railIcon("收件箱", false, "3")}
    ${railIcon("会话", false)}
    ${railIcon("任务", true)}
    ${railIcon("看板", false)}
    ${railIcon("文档", false)}
    ${railIcon("团队与治理", false)}
    ${railIcon("游戏预览", false)}
    ${extraOverflowItems}
    <div class="gs-rail-spacer"></div>
    <div class="gs-rail-div"></div>
    <div style="display:flex;flex-direction:column;align-items:${isExpanded180 ? "stretch" : "center"};gap:4px" data-testid="primary-rail-zone-c">
      ${railIcon("账户菜单", false).replace('class="gs-rail-btn"', 'class="gs-rail-btn" data-testid="account-menu-trigger"')}
    </div>
    <div data-testid="col1-resize-handle" role="separator" aria-label="拖拽展开或收起导航栏" style="position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20"></div>
  </aside>
  <aside class="gs-col2" data-testid="col2-list" data-3plus1-col="2">
    <div class="gs-col2-head"><span>工作项 18</span></div>
    <div data-testid="left-sidebar-resize-handle" role="separator" aria-label="调整侧边栏宽度" style="position:absolute;top:0;bottom:0;right:-3px;width:6px;cursor:col-resize;z-index:20"></div>
    <div class="gs-col2-body">
      <div class="gs-list-row" data-active="true">气泡弹射物理轨迹回放校准</div>
      <div class="gs-list-row">气泡连消连锁结算性能优化</div>
    </div>
  </aside>
  <main class="gs-col3 gs-main-canvas" data-testid="col3-canvas" data-3plus1-col="3">
    <header class="gs-col3-header gs-col3-header-override" data-testid="col3-header" data-v2-page-header="true">
      <span>#1215 / 气泡弹射物理轨迹回放校准</span>
      <div class="gs-c3-right" data-testid="right-dock-utility-cluster">
        <button type="button" class="gs-cta" data-variant="primary">审阅</button>
        ${
          isBadClosed
            ? `<button type="button" class="gs-icon-btn" data-testid="header-tool-browser" aria-label="内置浏览器"><svg width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor"/></svg></button>
        <button type="button" class="gs-icon-btn" data-testid="header-tool-preview" aria-label="伴随预览"><svg width="14" height="14" viewBox="0 0 14 14"><polygon points="4,3 11,7 4,11" fill="currentColor"/></svg></button>
        <button type="button" class="gs-icon-btn" data-testid="header-tool-launcher" aria-label="添加工具面板" data-dock-tabs-count="0"><svg width="14" height="14" viewBox="0 0 14 14"><path d="M7 2v10M2 7h10" stroke="currentColor" stroke-width="1.6"/></svg></button>
        <button type="button" class="gs-icon-btn" data-testid="header-tool-dock-toggle" aria-label="展开右侧栏"><svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="2" width="10" height="10" fill="none" stroke="currentColor"/></svg></button>`
            : !isOpen || isBadOpen
              ? `<button type="button" class="gs-icon-btn" data-testid="header-tool-dock-toggle" aria-label="${isBadOpen ? "展开右侧栏" : "打开辅助面板"}"><svg width="14" height="14" viewBox="0 0 14 14"><rect x="2" y="2" width="10" height="10" fill="none" stroke="currentColor"/></svg></button>`
              : ""
        }
      </div>
    </header>
    <div class="gs-col3-body">
      ${isBadClosed ? `<aside class="gs-wiki-sidebar" data-testid="wiki-inner-sidebar">假嵌套内层侧栏</aside>` : ""}
      <div class="gs-col3-main"><div data-v3-title-row><h1 style="font-size:16px;margin:0">3D 弹射反射线方案</h1></div><p style="color:var(--muted-foreground)">正文阅读区域</p></div>
    </div>
  </main>
  <aside class="gs-col4" data-testid="col4-dock" data-right-dock="true" data-open="${isOpen ? "true" : "false"}">
    <div class="gs-col4-header gs-col4-header-override" data-testid="col4-header">
      <div class="gs-dock-tabs">
        <button type="button" role="tab" class="gs-dock-tab" data-testid="right-dock-tab-diff">Physics.cs</button>
        <button type="button" role="tab" class="gs-dock-tab" data-testid="right-dock-tab-doc">spec.md</button>
      </div>
      ${isBadOpen ? `<button type="button" class="gs-icon-btn" data-testid="header-tool-launcher" aria-label="添加工具面板"><svg width="14" height="14" viewBox="0 0 14 14"><path d="M7 2v10M2 7h10" stroke="currentColor"/></svg></button>` : ""}
      <button type="button" class="gs-icon-btn" aria-label="在主画布打开"><svg width="14" height="14" viewBox="0 0 14 14"><path d="M4 10l6-6M6 4h4v4" fill="none" stroke="currentColor"/></svg></button>
      <button type="button" class="gs-icon-btn" aria-label="${isBadOpen ? "收起右侧栏" : "收起辅助面板"}"><svg width="14" height="14" viewBox="0 0 14 14"><path d="M3 3l8 8M11 3l-8 8" stroke="currentColor"/></svg></button>
    </div>
    <div class="gs-col4-stage">
      <div class="gs-col4-body">辅助面板（Diff / 文档 / 内置浏览器）</div>
      ${
        isBadOpen
          ? `<div class="gs-col4-rail" data-testid="right-dock-tool-rail" style="width:44px">
        <button type="button" class="gs-icon-btn" data-testid="right-dock-tool-rail-trace" data-tool-kind="trace" aria-label="执行轨迹"><svg width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor"/></svg></button>
      </div>`
          : `<div class="gs-col4-rail" data-testid="right-dock-tool-rail" role="toolbar" aria-orientation="vertical" aria-label="快捷工具">
        <button type="button" class="gs-icon-btn" data-testid="right-dock-tool-rail-browser" data-tool-kind="browser" aria-label="内置浏览器"><svg width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor"/></svg></button>
        <button type="button" class="gs-icon-btn" data-testid="right-dock-tool-rail-preview" data-tool-kind="game_preview" aria-label="游戏预览"><svg width="14" height="14" viewBox="0 0 14 14"><polygon points="4,3 11,7 4,11" fill="currentColor"/></svg></button>
        <button type="button" class="gs-icon-btn" data-testid="right-dock-tool-rail-connectors" data-tool-kind="connectors" aria-label="连接器"><svg width="14" height="14" viewBox="0 0 14 14"><path d="M4 7h6" stroke="currentColor"/></svg></button>
      </div>`
      }
    </div>
  </aside>
</div>
<div id="tool-menu-layer"></div>
<div class="mob">
  <header data-testid="mobile-project-header">
    <button type="button" class="mob-pill" data-testid="mobile-project-pill">3DBubbleShoter ▾</button>
    <div class="gs-c3-right">
      <button type="button" class="mob-icon" aria-label="搜索"><svg width="14" height="14" viewBox="0 0 14 14"><circle cx="6" cy="6" r="4" fill="none" stroke="currentColor"/></svg></button>
      <button type="button" class="mob-icon" aria-label="新建"><svg width="14" height="14" viewBox="0 0 14 14"><path d="M7 2v10M2 7h10" stroke="currentColor"/></svg></button>
    </div>
  </header>
  <div class="content">收件箱 · 轮到你</div>
  <nav data-testid="mobile-tab-bar">
    <button type="button" data-testid="mobile-tab-inbox">收件箱<span class="inbox-badge" data-testid="mobile-tab-inbox-badge" style="position:static;margin-left:4px">3</span></button>
    <button type="button" data-testid="mobile-tab-comm">会话</button>
    <button type="button" data-testid="mobile-tab-tasks">任务</button>
    <button type="button" data-testid="mobile-tab-preview">预览</button>
    <button type="button" data-testid="mobile-tab-more">更多</button>
  </nav>
</div>
${launcherScript}
</body></html>`;
  }
  const css = `
:root{${vars}color-scheme:${theme}}
*{box-sizing:border-box} html,body{margin:0;height:100%}
body{background:var(--app-shell);color:var(--foreground);font:13px/1.4 -apple-system,"PingFang SC",sans-serif;overflow-x:auto}
.desk{display:flex;height:100vh;width:100%}
[data-testid=desktop-sidebar]{width:${bad ? 268 : 246}px;flex:none;display:flex;flex-direction:column;background:var(--app-shell);color:var(--foreground)}
.sb-body{flex:1;padding:10px 12px;display:flex;flex-direction:column;gap:4px}
.sb-item{height:30px;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0 8px;border-radius:8px;color:var(--muted-foreground)}
.sb-item.active{background:var(--sidebar-accent);color:var(--sidebar-accent-foreground)}
.inbox-badge{display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 5px;border-radius:9999px;background:var(--warning-soft);color:var(--warning);font-size:11px;font-weight:600;line-height:1}
[data-testid=v1-sidebar-footer]{height:${bad ? 30 : 44}px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 10px;border-top:1px solid var(--sidebar-border)}
[data-testid=app-shell-card]{flex:1;min-width:0;display:flex;margin:${bad ? "0 300px 0 0" : "8px 8px 8px 0"};border-radius:12px;overflow:hidden;background:var(--page-canvas)}
[data-testid=workspace-outlet]{flex:1;min-width:0;display:flex;flex-direction:column}
[data-testid=board-page-header]{height:${bad ? 60 : 48}px;flex:none;display:flex;align-items:center;justify-content:space-between;padding:0 18px;border-bottom:1px solid var(--border);background:var(--page-canvas)}
.hdr-actions{display:flex;align-items:center;gap:6px}
.hdr-icon{width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center}
.hdr-bad-btn{height:35px;border:1px solid var(--border);border-radius:6px;background:var(--surface);color:var(--foreground);padding:0 10px;font-size:12px;transform:translateY(8px)}
main{flex:1;min-width:0;background:var(--page-canvas);padding:16px}
.title{display:flex;align-items:baseline;gap:8px} .title h1{font-size:16px;margin:0} .title span{color:var(--muted-foreground)}
.card{background:var(--surface);border:1px solid var(--surface-border);border-radius:12px;padding:12px;margin-top:12px}
.dot{display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--status-in-progress)}
.btn{background:var(--primary);color:var(--primary-foreground);border:0;border-radius:8px;height:28px;padding:0 10px;font-size:12px}
.bad-glass{backdrop-filter:blur(8px);background:var(--surface);padding:4px}
.bad-frac{font-size:11.5px}
.bad-tiny{font-size:10px}
.bad-left-bar{border-radius:6px;background:var(--surface-selected);box-shadow:inset 2px 0 0 var(--brand);padding:6px 10px;margin-top:8px}
.bad-left-border{border-left:2px solid var(--warning);padding-left:10px;margin-top:8px}
.bad-boxed-btn{height:28px;border:1px solid var(--gs-border-strong);border-radius:6px;background:var(--surface);color:var(--foreground);padding:0 10px;font-size:12px}
[data-testid=execution-inspector-drawer]{width:382px;flex:none;background:var(--sidebar);border-left:1px solid var(--sidebar-border)}
[data-testid=project-rail]{width:56px;flex:none;background:var(--sidebar)}
[data-testid=right-dock-utility-rail]{width:40px;flex:none;background:var(--sidebar)}
.mob{display:none}
@media (max-width:1023px){
  .desk{display:none}
  .mob{display:flex;flex-direction:column;height:100vh}
  [data-testid=mobile-project-header]{height:44px;flex:none;background:var(--app-shell);display:flex;align-items:center;justify-content:space-between;padding:0 12px;border-bottom:1px solid var(--border)}
  .mob-pill{height:32px;border:0;border-radius:9999px;background:var(--muted-fill);color:var(--foreground);padding:0 10px;font-size:13px}
  .mob-icon{width:32px;height:32px;border:0;border-radius:8px;background:transparent;color:var(--muted-foreground);display:inline-flex;align-items:center;justify-content:center}
  .mob .content{flex:1;background:var(--page-canvas);padding:16px}
  [data-testid=mobile-tab-bar]{position:fixed;left:0;right:0;bottom:0;height:52px;background:var(--sidebar);border-top:1px solid var(--sidebar-border);display:grid;grid-template-columns:repeat(5,minmax(0,1fr));align-items:stretch}
  [data-testid=mobile-tab-bar] button{position:relative;border:0;background:transparent;color:var(--muted-foreground);font:inherit;min-height:44px;padding:0}
}
.neon{background:#38bdf8;color:var(--foreground);padding:4px}
.offtoken{background:#7a4bd1;color:var(--foreground);padding:4px}
.wide{width:1700px;height:4px;background:var(--border)}
`;
  if (bare) {
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>bare</title><style>${css}</style></head>
<body><div style="padding:24px"><h1 style="font-size:16px">空白演示页</h1><p style="color:var(--muted-foreground)">无外壳元素：几何断言应全部 SKIP。</p></div></body></html>`;
  }
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>multica-ui-v2 self-test ${variant}</title><style>${css}</style>
${bad ? "<script>console.error('self-test: intentional console error');</script>" : ""}</head>
<body>
<div class="desk">
  ${bad ? `<nav data-testid="project-rail"></nav>` : ""}
  <aside data-testid="desktop-sidebar" data-v2-sidebar="true" data-collapsed="false">
    <div class="sb-body">
      <div class="sb-item active" data-testid="project-switcher-trigger">星际幸存者 ▾</div>
      <div class="sb-item" data-testid="v1-nav-inbox"><span>收件箱</span><span class="inbox-badge" data-testid="v1-nav-inbox-badge">2</span></div>
      ${bad ? `<div class="sb-item" data-testid="v1-nav-all-projects"><span>全部项目</span><span class="inbox-badge" data-testid="bad-extra-badge">7</span></div>` : `<div class="sb-item" data-testid="v1-nav-tasks"><span>任务</span></div>`}
      ${bad ? `<div style="margin-top:8px">团队与机器人</div>` : ""}
    </div>
    <footer data-testid="v1-sidebar-footer"><span>68%</span><button type="button" class="hdr-icon" aria-label="设置"><svg width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5" fill="currentColor"/></svg></button></footer>
  </aside>
  <div data-testid="app-shell-card">
    <div data-testid="workspace-outlet">
      <header data-testid="board-page-header" data-v2-page-header="true" class="gs-v2-page-header">
        <span>星际幸存者 / 任务看板</span>
        <div class="hdr-actions">
          <button type="button" class="hdr-icon" aria-label="筛选"><svg width="14" height="14" viewBox="0 0 14 14"><rect width="12" height="2" x="1" y="3" fill="currentColor"/></svg></button>
          <button type="button" class="btn">新建任务</button>
          ${bad ? `<button type="button" class="hdr-bad-btn">立即同步所有远端任务</button><button type="button" class="hdr-icon"><svg width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="4" fill="currentColor"/></svg></button>` : ""}
        </div>
      </header>
      <main>
        <div class="title" data-v3-title-row><h1>任务看板</h1><span>M2 冲刺</span>${bad ? `<span>项目总管</span>` : ""}</div>
        <div class="card"><span class="dot"></span> 进行中 · WI-211 战斗手感调优</div>
        ${bad ? `<div class="card"><span>143/144</span></div><div class="neon">neon</div><div class="offtoken">off-token</div><div class="bad-glass">blur</div><div class="bad-frac">11.5px text</div><div class="bad-tiny">10px text</div><div class="bad-left-bar">left inset bar</div><div class="bad-left-border">left border bar</div><button type="button" class="bad-boxed-btn">刷新</button>` : ""}
      </main>
    </div>
    <section data-testid="execution-inspector-drawer" data-right-dock="true"></section>
  </div>
  ${bad ? `<div data-testid="right-dock-utility-rail"></div>` : ""}
</div>
${bad ? `<div class="wide"></div>` : ""}
<div class="mob">
  <header data-testid="mobile-project-header">
    <button type="button" class="mob-pill" data-testid="mobile-project-pill">星际幸存者 ▾</button>
    <div class="hdr-actions">
      <button type="button" class="mob-icon" aria-label="搜索"><svg width="14" height="14" viewBox="0 0 14 14"><circle cx="6" cy="6" r="4" fill="none" stroke="currentColor"/></svg></button>
      <button type="button" class="mob-icon" aria-label="新建任务"><svg width="14" height="14" viewBox="0 0 14 14"><path d="M7 2v10M2 7h10" stroke="currentColor"/></svg></button>
    </div>
  </header>
  <div class="content"><div class="card">收件箱 · 轮到你</div></div>
  <nav data-testid="mobile-tab-bar">
    <button type="button" data-testid="mobile-tab-inbox">收件箱<span class="inbox-badge" data-testid="mobile-tab-inbox-badge">2</span></button>
    <button type="button" data-testid="mobile-tab-board">看板</button>
    <button type="button" data-testid="mobile-tab-comm">会话</button>
    <button type="button" data-testid="mobile-tab-preview">预览</button>
    <button type="button" data-testid="mobile-tab-more">更多</button>
  </nav>
</div>
</body></html>`;
}

function startSelfTestServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url ?? "/", "http://127.0.0.1");
      if (u.pathname === "/favicon.ico") {
        res.writeHead(204);
        res.end();
        return;
      }
      const m = /^\/selftest\/(good|bad|bare|3plus1-[a-z0-9-]+|v8-[a-z0-9-]+|r1-[a-z0-9-]+|r2-[a-z0-9-]+|r3-[a-z0-9-]+|r5-[a-z0-9-]+|r6-[a-z0-9-]+|r7-[a-z0-9-]+)$/.exec(u.pathname);
      if (!m) {
        res.writeHead(404);
        res.end("not found");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(buildSelfTestPage(m[1], u.searchParams.get("theme") === "light" ? "light" : "dark"));
    });
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ base: `http://127.0.0.1:${port}`, close: () => new Promise((r) => server.close(() => r())) });
    });
  });
}

const EXPECTED_BAD_FAILURES = Object.freeze([
  "console",
  "no-horizontal-scroll",
  "geometry:desktop-sidebar",
  "geometry:app-shell-card",
  "geometry:legacy-chrome-absent",
  "geometry:v1-sidebar-footer",
  "geometry:page-header",
  "color:banned",
  "color:token-background",
  "copy:banned-text",
  "copy:count-chip",
  "copy:title-row-chip",
  "typography:no-fractional-font-size",
  "typography:min-font-size",
  "style:no-backdrop-filter",
  "style:no-left-accent-bar",
  "header:button-heights",
  "header:button-center-y-spread",
  "button:no-long-boxed-l4",
  "button:no-stray-boxed-controls",
  "a11y:icon-button-aria-label",
  "badge:unique-numeric-inbox",
]);

function printChecks(label, checks) {
  const s = summarizeChecks(checks);
  console.log(`\n▸ ${label}  (PASS ${s.PASS} · FAIL ${s.FAIL} · SKIP ${s.SKIP} · WARN ${s.WARN})`);
  for (const c of checks) console.log(`   ${c.status.padEnd(4)} ${c.id.padEnd(30)} ${c.detail}`);
}

async function runSelfTest({ outDir, skipSeed, port, dataDir, username, password }) {
  const phaseDir = path.join(outDir, "P0", "selftest");
  fs.mkdirSync(phaseDir, { recursive: true });
  const failures = [];
  const entries = [];
  const local = await startSelfTestServer();
  const browser = await launchBrowser();
  console.log(`verify-ui-v3-visual --self-test · browser=${path.basename(browser.executable)} · out=${phaseDir}`);
  try {
    const cases = [
      { id: "selftest-good-dark-desktop", variant: "good", theme: "dark", viewport: "desktop", expect: "pass", skipIds: [...THREE_PLUS_ONE_GATE_IDS, ...V8_CONDITIONAL_GATE_IDS, ...R1_POLISH_DOM_GATE_IDS, ...R2_POLISH_DOM_GATE_IDS, ...R3_POLISH_DOM_GATE_IDS, ...R5_POLISH_DOM_GATE_IDS, ...R6_POLISH_DOM_GATE_IDS, ...R7_POLISH_DOM_GATE_IDS] },
      { id: "selftest-good-dark-mobile", variant: "good", theme: "dark", viewport: "mobile", expect: "pass", skipIds: [...V8_CONDITIONAL_GATE_IDS, ...R1_POLISH_DOM_GATE_IDS, ...R2_POLISH_DOM_GATE_IDS, ...R3_POLISH_DOM_GATE_IDS, ...R5_POLISH_DOM_GATE_IDS, ...R6_POLISH_DOM_GATE_IDS, ...R7_POLISH_DOM_GATE_IDS] },
      { id: "selftest-good-light-desktop", variant: "good", theme: "light", viewport: "desktop", expect: "pass", skipIds: [...THREE_PLUS_ONE_GATE_IDS, ...V8_CONDITIONAL_GATE_IDS, ...R1_POLISH_DOM_GATE_IDS, ...R2_POLISH_DOM_GATE_IDS, ...R3_POLISH_DOM_GATE_IDS, ...R5_POLISH_DOM_GATE_IDS, ...R6_POLISH_DOM_GATE_IDS, ...R7_POLISH_DOM_GATE_IDS] },
      { id: "selftest-good-light-mobile", variant: "good", theme: "light", viewport: "mobile", expect: "pass", skipIds: [...V8_CONDITIONAL_GATE_IDS, ...R1_POLISH_DOM_GATE_IDS, ...R2_POLISH_DOM_GATE_IDS, ...R3_POLISH_DOM_GATE_IDS, ...R5_POLISH_DOM_GATE_IDS, ...R6_POLISH_DOM_GATE_IDS, ...R7_POLISH_DOM_GATE_IDS] },
      { id: "selftest-bare-desktop", variant: "bare", theme: "dark", viewport: "desktop", expect: "skip-geometry" },
      { id: "selftest-bad-desktop", variant: "bad", theme: "dark", viewport: "desktop", expect: "detect", expectedFailures: EXPECTED_BAD_FAILURES },
      {
        id: "selftest-3plus1-good-dark-desktop",
        variant: "3plus1-good",
        theme: "dark",
        viewport: "desktop",
        platform: "desktop",
        expect: "3plus1-pass",
        expectColdStartDockClosed: true,
        mustPass: ["col1:rail-width", "col2:unified-no-nested-sidebar", "col3:canvas-ratio", "dock:scheme-a-single-toggle-and-rail", "dock:cold-start-closed"],
        mustSkip: ["win:dynamic-138px-inset"],
      },
      {
        id: "selftest-3plus1-good-light-compact-1280",
        variant: "3plus1-good",
        theme: "light",
        viewport: "desktopCompact",
        platform: "desktop",
        expect: "3plus1-pass",
        mustPass: ["col1:rail-width", "col2:unified-no-nested-sidebar", "col3:canvas-ratio", "dock:scheme-a-single-toggle-and-rail"],
        mustSkip: ["win:dynamic-138px-inset"],
      },
      {
        id: "selftest-3plus1-good-mobile",
        variant: "3plus1-good",
        theme: "dark",
        viewport: "mobile",
        platform: "mobile",
        expect: "pass",
        skipIds: [...V8_CONDITIONAL_GATE_IDS, ...R1_POLISH_DOM_GATE_IDS, ...R2_POLISH_DOM_GATE_IDS, ...R3_POLISH_DOM_GATE_IDS, ...R5_POLISH_DOM_GATE_IDS, ...R6_POLISH_DOM_GATE_IDS, ...R7_POLISH_DOM_GATE_IDS],
      },
      {
        id: "selftest-3plus1-good-dock-open",
        variant: "3plus1-good-dock-open",
        theme: "light",
        viewport: "desktop",
        platform: "desktop",
        expect: "3plus1-pass",
        mustPass: ["col1:rail-width", "col2:unified-no-nested-sidebar", "col3:canvas-ratio", "dock:scheme-a-single-toggle-and-rail", "geometry:right-dock"],
        mustSkip: ["win:dynamic-138px-inset"],
      },
      {
        id: "selftest-3plus1-good-rail-180",
        variant: "3plus1-good-rail-180",
        theme: "dark",
        viewport: "desktop",
        platform: "desktop",
        expect: "3plus1-pass",
        mustPass: ["col1:rail-width", "col2:unified-no-nested-sidebar", "col3:canvas-ratio", "dock:scheme-a-single-toggle-and-rail"],
        mustSkip: ["win:dynamic-138px-inset"],
      },
      {
        id: "selftest-3plus1-good-win-closed",
        variant: "3plus1-good-win-closed",
        theme: "light",
        viewport: "desktop",
        platform: "desktop",
        expect: "3plus1-pass",
        mustPass: ["col1:rail-width", "col2:unified-no-nested-sidebar", "col3:canvas-ratio", "dock:scheme-a-single-toggle-and-rail", "win:dynamic-138px-inset"],
        mustSkip: [],
      },
      {
        id: "selftest-3plus1-good-win-open",
        variant: "3plus1-good-win-open",
        theme: "light",
        viewport: "desktop",
        platform: "desktop",
        expect: "3plus1-pass",
        mustPass: ["col1:rail-width", "col2:unified-no-nested-sidebar", "col3:canvas-ratio", "dock:scheme-a-single-toggle-and-rail", "win:dynamic-138px-inset"],
        mustSkip: [],
      },
      {
        id: "selftest-3plus1-bad-closed",
        variant: "3plus1-bad-closed",
        theme: "dark",
        viewport: "desktop",
        platform: "desktop",
        expect: "detect",
        expectedFailures: [
          "col1:rail-width",
          "col2:unified-no-nested-sidebar",
          "col3:canvas-ratio",
          "dock:scheme-a-single-toggle-and-rail",
          "win:dynamic-138px-inset",
        ],
      },
      {
        id: "selftest-3plus1-bad-open",
        variant: "3plus1-bad-open",
        theme: "dark",
        viewport: "desktop",
        platform: "desktop",
        expect: "detect",
        expectedFailures: [
          "col1:rail-width",
          "col3:canvas-ratio",
          "dock:scheme-a-single-toggle-and-rail",
          "win:dynamic-138px-inset",
        ],
      },
      {
        id: "selftest-3plus1-bad-overflow",
        variant: "3plus1-bad-overflow",
        theme: "dark",
        viewport: "desktopCompact",
        platform: "desktop",
        expect: "detect",
        expectedFailures: ["col1:rail-width"],
      },
      {
        id: "selftest-v8-good-desktop",
        variant: "v8-good-desktop",
        theme: "dark",
        viewport: "desktop",
        platform: "desktop",
        expect: "3plus1-pass",
        mustPass: [
          "col1:rail-width",
          "col2:unified-no-nested-sidebar",
          "col3:canvas-ratio",
          "dock:scheme-a-single-toggle-and-rail",
          "geometry:legacy-chrome-absent",
          "composer:single-plus-trigger",
          "outline:overlay-zero-layout-shift",
          "filters:no-exposed-chip-wall",
        ],
        mustSkip: ["win:dynamic-138px-inset"],
      },
      {
        id: "selftest-v8-good-mobile",
        variant: "v8-good-mobile",
        theme: "dark",
        viewport: "mobile",
        platform: "mobile",
        expect: "3plus1-pass",
        mustPass: [
          "geometry:mobile-tab-bar-items",
          "mobile:no-desktop-dock-cluster",
          "filters:no-exposed-chip-wall",
        ],
        mustSkip: [...V8_CONDITIONAL_GATE_IDS, ...R1_POLISH_DOM_GATE_IDS, ...R2_POLISH_DOM_GATE_IDS, ...R3_POLISH_DOM_GATE_IDS, ...R5_POLISH_DOM_GATE_IDS, ...R6_POLISH_DOM_GATE_IDS, ...R7_POLISH_DOM_GATE_IDS],
      },
      {
        id: "selftest-v8-bad-desktop",
        variant: "v8-bad-desktop",
        theme: "dark",
        viewport: "desktop",
        platform: "desktop",
        expect: "detect",
        expectedFailures: [
          "composer:single-plus-trigger",
          "outline:overlay-zero-layout-shift",
          "filters:no-exposed-chip-wall",
          "geometry:legacy-chrome-absent",
        ],
      },
      {
        id: "selftest-v8-bad-mobile",
        variant: "v8-bad-mobile",
        theme: "dark",
        viewport: "mobile",
        platform: "mobile",
        expect: "detect",
        expectedFailures: ["mobile:no-desktop-dock-cluster"],
      },
      {
        id: "selftest-r1-good-desktop",
        variant: "r1-good-desktop",
        theme: "dark",
        viewport: "desktop",
        platform: "desktop",
        expect: "3plus1-pass",
        mustPass: [
          "col1:rail-width",
          "col3:canvas-ratio",
          "dock:scheme-a-single-toggle-and-rail",
          "geometry:legacy-chrome-absent",
          ...R1_POLISH_DOM_GATE_IDS,
        ],
        mustSkip: ["win:dynamic-138px-inset"],
      },
      {
        id: "selftest-r1-bad-desktop",
        variant: "r1-bad-desktop",
        theme: "dark",
        viewport: "desktop",
        platform: "desktop",
        expect: "detect",
        expectedFailures: [
          "geometry:legacy-chrome-absent",
          ...R1_POLISH_DOM_GATE_IDS,
        ],
      },
      {
        id: "selftest-r2-good-desktop",
        variant: "r2-good-desktop",
        theme: "dark",
        viewport: "desktop",
        platform: "desktop",
        expect: "3plus1-pass",
        mustPass: [
          "col1:rail-width",
          "col3:canvas-ratio",
          "dock:scheme-a-single-toggle-and-rail",
          "geometry:legacy-chrome-absent",
          "rail:minimal-top-collapse-single-avatar",
          ...R2_POLISH_DOM_GATE_IDS,
        ],
        mustSkip: ["win:dynamic-138px-inset"],
      },
      {
        id: "selftest-r2-bad-desktop",
        variant: "r2-bad-desktop",
        theme: "dark",
        viewport: "desktop",
        platform: "desktop",
        expect: "detect",
        expectedFailures: [...R2_POLISH_DOM_GATE_IDS],
      },
      {
        id: "selftest-r3-good-desktop",
        variant: "r3-good-desktop",
        theme: "dark",
        viewport: "desktop",
        platform: "desktop",
        expect: "3plus1-pass",
        mustPass: [
          "col1:rail-width",
          "col3:canvas-ratio",
          "dock:scheme-a-single-toggle-and-rail",
          "geometry:legacy-chrome-absent",
          ...R3_POLISH_DOM_GATE_IDS,
        ],
        mustSkip: ["win:dynamic-138px-inset"],
      },
      {
        id: "selftest-r3-bad-desktop",
        variant: "r3-bad-desktop",
        theme: "dark",
        viewport: "desktop",
        platform: "desktop",
        expect: "detect",
        expectedFailures: [...R3_POLISH_DOM_GATE_IDS],
      },
      {
        id: "selftest-r5-good-desktop",
        variant: "r5-good-desktop",
        theme: "dark",
        viewport: "desktop",
        platform: "desktop",
        expect: "3plus1-pass",
        mustPass: [
          "col1:rail-width",
          "col3:canvas-ratio",
          "dock:scheme-a-single-toggle-and-rail",
          "geometry:legacy-chrome-absent",
          "rail:minimal-top-collapse-single-avatar",
          ...R5_POLISH_DOM_GATE_IDS,
        ],
        mustSkip: ["win:dynamic-138px-inset"],
      },
      {
        id: "selftest-r5-bad-desktop",
        variant: "r5-bad-desktop",
        theme: "dark",
        viewport: "desktop",
        platform: "desktop",
        expect: "detect",
        expectedFailures: [...R5_POLISH_DOM_GATE_IDS],
      },
      {
        id: "selftest-r6-good-desktop",
        variant: "r6-good-desktop",
        theme: "dark",
        viewport: "desktop",
        platform: "desktop",
        expect: "3plus1-pass",
        mustPass: [
          "col1:rail-width",
          "col3:canvas-ratio",
          "dock:scheme-a-single-toggle-and-rail",
          "geometry:legacy-chrome-absent",
          ...R5_POLISH_DOM_GATE_IDS.filter((id) => id !== "r5:global-comm-no-discussions"),
          ...R6_POLISH_DOM_GATE_IDS,
        ],
        mustSkip: ["win:dynamic-138px-inset"],
      },
      {
        id: "selftest-r6-bad-desktop",
        variant: "r6-bad-desktop",
        theme: "dark",
        viewport: "desktop",
        platform: "desktop",
        expect: "detect",
        expectedFailures: [...R6_POLISH_DOM_GATE_IDS],
      },
      {
        id: "selftest-r7-good-desktop",
        variant: "r7-good-desktop",
        theme: "dark",
        viewport: "desktop",
        platform: "desktop",
        expect: "3plus1-pass",
        mustPass: [
          "col1:rail-width",
          "col3:canvas-ratio",
          "dock:scheme-a-single-toggle-and-rail",
          "geometry:legacy-chrome-absent",
          ...R7_POLISH_DOM_GATE_IDS,
        ],
        mustSkip: ["win:dynamic-138px-inset"],
      },
      {
        id: "selftest-r7-bad-desktop",
        variant: "r7-bad-desktop",
        theme: "dark",
        viewport: "desktop",
        platform: "desktop",
        expect: "detect",
        expectedFailures: [...R7_POLISH_DOM_GATE_IDS],
      },
    ];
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

async function ensureQaServer({ baseUrl, port, dataDir, username, password, startServer }) {
  assertSafeQaTarget({ baseUrl, port, dataDir });
  if (await isServerUp(baseUrl)) return { baseUrl, close: async () => {}, started: false };
  if (!startServer) throw new Error(`No QA server at ${baseUrl} (pass --start-server or run scripts/seed-ui-v3-demo.mjs --start-server --serve).`);
  const handle = await startIsolatedQaServer({ port, dataDir, username, password });
  return { ...handle, started: true };
}

async function runSeedSmoke({ browser, outDir, port, dataDir, username, password, entries }) {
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

// ---------------------------------------------------------------------------
// Phase / screens mode
// ---------------------------------------------------------------------------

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

async function waitHttpOk(url, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (res.status >= 200 && res.status < 500) return true;
    } catch {
      // retry
    }
    await sleep(250);
  }
  return false;
}

async function startDevGalleryServer({ apiBaseUrl, devPort }) {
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

async function runScreens(opts) {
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

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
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

async function main() {
  const { flags, values } = parseArgs(process.argv.slice(2));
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

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().then(
    (ok) => process.exit(ok ? 0 : 1),
    (err) => {
      console.error("verify-ui-v3-visual FAILED:", err?.stack ?? err);
      process.exit(1);
    },
  );
}
