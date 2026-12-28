/**
 * Self-test fixtures dispatcher, local fixture HTTP server, and self-test case matrix.
 */
import http from "node:http";
import {
  R1_POLISH_DOM_GATE_IDS,
  R2_POLISH_DOM_GATE_IDS,
  R3_POLISH_DOM_GATE_IDS,
  R5_POLISH_DOM_GATE_IDS,
  R6_POLISH_DOM_GATE_IDS,
  R7_POLISH_DOM_GATE_IDS,
  THREE_PLUS_ONE_GATE_IDS,
  V8_CONDITIONAL_GATE_IDS,
} from "../constants.mjs";
import {
  buildBaselineSelfTestPage,
  buildThreePlusOneSelfTestPage,
} from "./baseline-and-3plus1.mjs";
import {
  buildR2SelfTestPage,
  buildR3SelfTestPage,
  buildR5SelfTestPage,
} from "./r2-r3-r5.mjs";
import { buildR6SelfTestPage, buildR7SelfTestPage } from "./r6-r7.mjs";
import { buildR1SelfTestPage, buildV8SelfTestPage } from "./v8-and-r1.mjs";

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

export { DEMO_TOKENS };

export function buildSelfTestPage(variant, theme = "dark") {
  const tokens = DEMO_TOKENS[theme] ?? DEMO_TOKENS.dark;
  const vars = Object.entries(tokens).map(([k, v]) => `${k}:${v};`).join("");
  if (variant.startsWith("r7-")) return buildR7SelfTestPage(variant, theme, vars);
  if (variant.startsWith("r6-")) return buildR6SelfTestPage(variant, theme, vars);
  if (variant.startsWith("r5-")) return buildR5SelfTestPage(variant, theme, vars);
  if (variant.startsWith("r3-")) return buildR3SelfTestPage(variant, theme, vars);
  if (variant.startsWith("r2-")) return buildR2SelfTestPage(variant, theme, vars);
  if (variant.startsWith("r1-")) return buildR1SelfTestPage(variant, theme, vars);
  if (variant.startsWith("v8-")) return buildV8SelfTestPage(variant, theme, vars);
  if (variant.startsWith("3plus1-")) return buildThreePlusOneSelfTestPage(variant, theme, vars);
  return buildBaselineSelfTestPage(variant, theme, vars);
}

export function startSelfTestServer() {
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

export const EXPECTED_BAD_FAILURES = Object.freeze([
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

export function buildSelfTestCases() {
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
  return cases;
}
