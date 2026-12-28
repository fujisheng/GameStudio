/**
 * Shared visual QA constants: viewports, gate IDs, color tokens, geometry specs, and static patterns.
 */
export { REPO_ROOT, TEMP_BASE } from "../lib/qa-cdp-and-server.mjs";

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

export { V8_CONDITIONAL_GATE_IDS, BANNED_HEX_RE, COLOR_TOLERANCE };
