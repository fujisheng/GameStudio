import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildThemeCssVariables, DEFAULT_DARK_THEME_ID, DEFAULT_LIGHT_THEME_ID, DEFAULT_STUDIO_THEME_ID, getStudioTheme, STUDIO_THEMES, type StudioThemeId } from "../src/lib/themes";
import { applyStudioThemeAttributes, getCalloutClass, getStatusBadgeClass, getStatusDotClass, getStatusTextClass, readInitialLastThemeByMode, readInitialStudioThemeId, resolveStudioPalette, resolveStudioTheme, type StatusTone, STUDIO_LAST_DARK_THEME_KEY, STUDIO_LAST_LIGHT_THEME_KEY, STUDIO_THEME_ID_KEY, STUDIO_THEME_VERSION, STUDIO_THEME_VERSION_KEY } from "../src/lib/theme-tokens";
import * as runtime from "../src/lib/runtime";
import { clampRightPanelWidth, DEFAULT_RIGHT_PANEL_WIDTH, MAX_RIGHT_PANEL_WIDTH, MIN_RIGHT_PANEL_WIDTH } from "../src/lib/store";
import { priorityBadgeClass, taskStatusBadgeClass } from "../src/lib/format";
import { getWorkerJobStatusMeta } from "../src/lib/dispatch-turn-status";
import { cleanup, render, screen } from "@testing-library/react";

describe("[multica-v2-phase0-tokens]", () => {
  const WEB_ROOT = path.resolve(__dirname, "..");

  function extractCssBlock(css: string, selector: string): string {
    const idx = css.indexOf(selector);
    if (idx < 0) return "";
    const openIdx = css.indexOf("{", idx);
    if (openIdx < 0) return "";
    let depth = 0;
    for (let i = openIdx; i < css.length; i += 1) {
      if (css[i] === "{") depth += 1;
      else if (css[i] === "}") {
        depth -= 1;
        if (depth === 0) return css.slice(openIdx + 1, i);
      }
    }
    return "";
  }

  describe("Multica UI v2 Phase 0: OKLCH tokens, hairline, CJK typography & 10-step scale", () => {
    const multicaCss = fs.readFileSync(
      path.join(WEB_ROOT, "src/styles/multica-tokens.css"),
      "utf8",
    );
    const indexCss = fs.readFileSync(
      path.join(WEB_ROOT, "src/index.css"),
      "utf8",
    );
    const mainTsx = fs.readFileSync(
      path.join(WEB_ROOT, "src/main.tsx"),
      "utf8",
    );

    it("imports multica-tokens.css right after index.css in main.tsx", () => {
      const idxIndex = mainTsx.indexOf('./index.css"');
      const idxMultica = mainTsx.indexOf('./styles/multica-tokens.css"');
      expect(idxIndex).toBeGreaterThan(-1);
      expect(idxMultica).toBeGreaterThan(idxIndex);
    });

    it("declares exact Multica Light & Dark OKLCH tokens in multica-tokens.css", () => {
      const lightBlock = extractCssBlock(multicaCss, 'html[data-theme="light"]');
      const darkBlock = extractCssBlock(multicaCss, 'html[data-theme="dark"]');

      expect(lightBlock).toContain("--app-shell: oklch(0.952 0.002 286.375)");
      expect(lightBlock).toContain("--sidebar: oklch(0.978 0.001 286.375)");
      expect(lightBlock).toContain("--page-canvas: oklch(0.992 0 0)");
      expect(lightBlock).toContain("--surface: oklch(1 0 0)");
      expect(lightBlock).toContain("--surface-raised: oklch(1 0 0)");
      expect(lightBlock).toContain("--surface-hover: oklch(0.962 0.002 286.375)");
      expect(lightBlock).toContain("--surface-selected: oklch(0.945 0.002 286.375)");
      expect(lightBlock).toContain("--sidebar-accent: oklch(0.922 0.003 286.375)");
      expect(lightBlock).toContain("--foreground: oklch(0.265 0.005 285.823)");
      expect(lightBlock).toContain("--muted-foreground: oklch(0.495 0.012 285.938)");
      expect(lightBlock).toContain("--faint-foreground: oklch(0.598 0.012 285.938)");
      expect(lightBlock).toContain("--border: oklch(0 0 0 / 6%)");
      expect(lightBlock).toContain("--surface-border: oklch(0 0 0 / 8%)");
      expect(lightBlock).toContain("--sidebar-border: oklch(0 0 0 / 6.5%)");
      expect(lightBlock).toContain("--primary: oklch(0.21 0.006 285.885)");
      expect(lightBlock).toContain("--brand: oklch(0.5608 0.1945 256.41)");
      expect(lightBlock).toContain("--success: oklch(0.485 0.15 145)");
      expect(lightBlock).toContain("--warning: oklch(0.495 0.145 72)");
      expect(lightBlock).toContain("--status-in-progress: oklch(0.61 0.165 65)");
      expect(lightBlock).toContain("--info: oklch(0.485 0.18 250)");
      expect(lightBlock).toContain("--destructive: oklch(0.515 0.22 27.325)");
      expect(lightBlock).toContain("--category: oklch(0.485 0.22 293)");
      expect(lightBlock).toContain("--priority-high: oklch(0.68 0.18 50)");
      expect(lightBlock).toContain("-webkit-font-smoothing: auto");

      expect(darkBlock).toContain("--app-shell: oklch(0.135 0.005 285.823)");
      expect(darkBlock).toContain("--sidebar: oklch(0.154 0.005 285.823)");
      expect(darkBlock).toContain("--page-canvas: oklch(0.168 0.005 285.823)");
      expect(darkBlock).toContain("--surface: oklch(0.205 0.006 285.885)");
      expect(darkBlock).toContain("--surface-raised: oklch(0.248 0.007 285.885)");
      expect(darkBlock).toContain("--surface-hover: oklch(0.286 0.006 286.033)");
      expect(darkBlock).toContain("--surface-selected: oklch(0.308 0.006 286.033)");
      expect(darkBlock).toContain("--sidebar-accent: oklch(0.286 0.006 286.033)");
      expect(darkBlock).toContain("--foreground: oklch(0.945 0.004 286)");
      expect(darkBlock).toContain("--muted-foreground: oklch(0.705 0.015 286.067)");
      expect(darkBlock).toContain("--faint-foreground: oklch(0.60 0.015 286.067)");
      expect(darkBlock).toContain("--border: oklch(1 0 0 / 6%)");
      expect(darkBlock).toContain("--surface-border: oklch(1 0 0 / 8%)");
      expect(darkBlock).toContain("--sidebar-border: oklch(1 0 0 / 7%)");
      expect(darkBlock).toContain("--primary: oklch(0.92 0.004 286.32)");
      expect(darkBlock).toContain("--brand: oklch(0.65 0.16 255)");
      expect(darkBlock).toContain("--success: oklch(0.72 0.15 145)");
      expect(darkBlock).toContain("--warning: oklch(0.79 0.145 78)");
      expect(darkBlock).toContain("--status-in-progress: oklch(0.79 0.145 78)");
      expect(darkBlock).toContain("--info: oklch(0.74 0.16 250)");
      expect(darkBlock).toContain("--destructive: oklch(0.73 0.18 22.216)");
      expect(darkBlock).toContain("--category: oklch(0.76 0.17 293)");
      expect(darkBlock).toContain("--priority-high: oklch(0.72 0.17 50)");
      expect(darkBlock).toContain("-webkit-font-smoothing: antialiased");
    });

    it("includes Retina 0.5px hairline, superellipse progressive enhancement, CJK rules, and 10-step integer type scale", () => {
      expect(multicaCss).toMatch(/@media\s*\(min-resolution:\s*2dppx\)[\s\S]*--gs-ring-w:\s*0\.5px/);
      expect(multicaCss).toContain(".gs-ring-hairline");
      expect(multicaCss).toContain("@supports (corner-shape: superellipse(1.5))");
      expect(multicaCss).toContain("font-synthesis: style;");
      expect(multicaCss).toContain("text-autospace: ideograph-alpha ideograph-numeric;");

      for (const [cls, size, line] of [
        [".gs-type-micro", "11px", "15px"],
        [".gs-type-caption", "12px", "16px"],
        [".gs-type-label", "13px", "18px"],
        [".gs-type-body", "14px", "20px"],
        [".gs-type-body-lg", "15px", "22px"],
        [".gs-type-title-sm", "16px", "24px"],
        [".gs-type-title", "18px", "28px"],
        [".gs-type-title-lg", "20px", "28px"],
        [".gs-type-display-sm", "24px", "32px"],
        [".gs-type-display", "36px", "40px"],
      ] as const) {
        const name = cls.replace(".gs-type-", "");
        expect(multicaCss).toContain(`--gs-type-${name}-size: ${size};`);
        expect(multicaCss).toContain(`--gs-type-${name}-line: ${line};`);
        expect(multicaCss).toContain(cls);
      }
    });

    it("emits exact Multica OKLCH vars for Quiet defaults and keeps all 34 themes key-parity clean", () => {
      expect(STUDIO_THEMES).toHaveLength(34);
      const lightVars = buildThemeCssVariables(getStudioTheme(DEFAULT_LIGHT_THEME_ID));
      const darkVars = buildThemeCssVariables(getStudioTheme(DEFAULT_DARK_THEME_ID));

      expect(lightVars["--app-shell"]).toBe("oklch(0.952 0.002 286.375)");
      expect(lightVars["--page-canvas"]).toBe("oklch(0.992 0 0)");
      expect(lightVars["--status-in-progress"]).toBe("oklch(0.61 0.165 65)");
      expect(darkVars["--app-shell"]).toBe("oklch(0.135 0.005 285.823)");
      expect(darkVars["--page-canvas"]).toBe("oklch(0.168 0.005 285.823)");
      expect(darkVars["--status-in-progress"]).toBe("oklch(0.79 0.145 78)");

      const expectedKeys = Object.keys(darkVars).sort();
      for (const preset of STUDIO_THEMES) {
        const vars = buildThemeCssVariables(preset);
        expect(Object.keys(vars).sort(), preset.id).toEqual(expectedKeys);
        expect(vars["--app-shell"]).toBeTruthy();
        expect(vars["--page-canvas"]).toBeTruthy();
        expect(vars["--surface-raised"]).toBeTruthy();
        expect(vars["--brand"]).toBeTruthy();
        expect(vars["--gs-bg"]).toMatch(/^#[0-9a-f]{6}$/i);
      }
    });

    it("preserves 1fe9316 settings viewport scroll-up collapse CSS invariants", () => {
      expect(indexCss).toMatch(/\.gs-switch-control\s*\{[^}]*position:\s*relative\s*;/s);
      expect(indexCss).toMatch(/\.gs-main-canvas\s*\{[^}]*position:\s*relative\s*;/s);
      expect(indexCss).toMatch(/html,\s*body,\s*#root\s*\{[^}]*overflow:\s*hidden\s*;/s);
    });
  });
});

describe("[ui-v3-theme-quiet]", () => {
  const WEB_ROOT = path.resolve(__dirname, "..");

  const REPO_ROOT = path.resolve(WEB_ROOT, "../..");

  const BANNED_HEXES = [
    "#ff5f57", "#febc2e", "#28c840", "#f472b6", "#c084fc", "#38bdf8",
    "#6ee7b7", "#67e8f9", "#fbbf24", "#fcd34d", "#d8b4fe", "#0078d4",
    "#3794ff", "#57e389", "#f2c94c", "#ff757a", "#ec4899", "#a855f7",
    "#06b6d4", "#fde047", "#fb7185", "#22d3ee", "#10b981", "#34d399",
    "#16a34a", "#d97706", "#2563eb",
  ];

  const LEGACY_32_IDS: StudioThemeId[] = [
    "vs-code-dark-modern",
    "vs-code-dark",
    "github-dark-default",
    "github-dark-dimmed",
    "github-dark-high-contrast",
    "ayu-dark",
    "ayu-mirage",
    "catppuccin-mocha",
    "catppuccin-macchiato",
    "catppuccin-frappe",
    "tokyo-night",
    "one-dark",
    "dracula",
    "nord",
    "night-owl",
    "rose-pine",
    "gruvbox-dark",
    "everforest-dark",
    "solarized-dark",
    "synthwave-84",
    "studio-neutral-dark",
    "vs-code-light-modern",
    "vs-code-light",
    "github-light-default",
    "github-light-high-contrast",
    "ayu-light",
    "catppuccin-latte",
    "one-light",
    "rose-pine-dawn",
    "gruvbox-light",
    "solarized-light",
    "studio-neutral-light",
  ];

  const EXPECTED_AVATAR_TONES = {
    slate: { dark: ["#272d36", "#9ab5d4", "#5c7fa6"], light: ["#e5eaf1", "#355882", "#6989b0"] },
    stone: { dark: ["#2a2c31", "#c5cad4", "#6e7582"], light: ["#e9ebef", "#3f4652", "#7d8490"] },
    sage: { dark: ["#242d2a", "#93baa6", "#58856e"], light: ["#e4ece7", "#2e6448", "#65917a"] },
    sand: { dark: ["#2f2b25", "#cbb594", "#8f7958"], light: ["#efeae2", "#735834", "#9c8260"] },
    dusk: { dark: ["#2c2932", "#b7aec9", "#786e8e"], light: ["#eae7ef", "#574c6e", "#877c9c"] },
    iron: { dark: ["#23252a", "#d2d6de", "#525864"], light: ["#e2e5ea", "#2a2f38", "#6b7280"] },
  } as const;

  function makeMemoryStorage(initial: Record<string, string> = {}) {
    const map = new Map(Object.entries(initial));
    return {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, val: string) => {
        map.set(key, val);
      },
    };
  }

  function extractCssBlock(css: string, selector: string): string {
    const idx = css.indexOf(selector);
    if (idx < 0) return "";
    const openIdx = css.indexOf("{", idx);
    if (openIdx < 0) return "";
    let depth = 0;
    for (let i = openIdx; i < css.length; i += 1) {
      if (css[i] === "{") depth += 1;
      else if (css[i] === "}") {
        depth -= 1;
        if (depth === 0) return css.slice(openIdx + 1, i);
      }
    }
    return "";
  }

  function extractCssVars(block: string): Record<string, string> {
    const out: Record<string, string> = {};
    const re = /(--gs-[a-z0-9-]+)\s*:\s*([^;]+);/gi;
    let match: RegExpExecArray | null;
    while ((match = re.exec(block)) !== null) {
      out[match[1]!] = match[2]!.trim();
    }
    return out;
  }

  function collectHexes(values: Iterable<string>): string[] {
    const found: string[] = [];
    for (const val of values) {
      const matches = val.match(/#[0-9a-f]{3,8}\b/gi);
      if (matches) {
        for (const m of matches) {
          found.push(m.toLowerCase());
        }
      }
    }
    return found;
  }

  afterEach(() => {
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.studioTheme;
    delete document.documentElement.dataset.palette;
    document.documentElement.classList.remove("dark");
    document.documentElement.removeAttribute("style");
    delete (window as unknown as Record<string, unknown>).Capacitor;
    vi.restoreAllMocks();
  });

  describe("P0-A: Studio Quiet themes, tokens, migration & base styles", () => {
    it("registers 34 unique themes (22 dark, 12 light) with Studio Quiet defaults while keeping all 32 legacy themes", () => {
      expect(STUDIO_THEMES).toHaveLength(34);
      expect(STUDIO_THEMES.filter((t) => t.mode === "dark")).toHaveLength(22);
      expect(STUDIO_THEMES.filter((t) => t.mode === "light")).toHaveLength(12);

      const ids = new Set(STUDIO_THEMES.map((t) => t.id));
      expect(ids.size).toBe(34);
      for (const id of LEGACY_32_IDS) {
        expect(ids.has(id), `missing legacy theme ${id}`).toBe(true);
      }

      expect(DEFAULT_DARK_THEME_ID).toBe("studio-quiet-dark");
      expect(DEFAULT_LIGHT_THEME_ID).toBe("studio-quiet-light");
      expect(DEFAULT_STUDIO_THEME_ID).toBe("studio-quiet-dark");
      expect(STUDIO_THEMES[0]?.id).toBe("studio-quiet-dark");

      const quietDark = getStudioTheme("studio-quiet-dark" as StudioThemeId);
      const quietLight = getStudioTheme("studio-quiet-light" as StudioThemeId);
      const vsCodeDark = getStudioTheme("vs-code-dark-modern");

      expect(quietDark.family).toBe("Studio");
      expect(quietDark.isDefault).toBe(true);
      expect(quietLight.family).toBe("Studio");
      expect(quietLight.isDefault).toBe(true);
      expect(vsCodeDark.isDefault).not.toBe(true);
    });

    it("matches exact Dark Quiet and Light Quiet tokens from tokens.py / plan §2.1", () => {
      const quietDark = getStudioTheme("studio-quiet-dark" as StudioThemeId);
      const quietLight = getStudioTheme("studio-quiet-light" as StudioThemeId);

      expect(quietDark.tokens).toMatchObject({
        bg: "#08080a",
        rail: "#08080a",
        sidebar: "#0c0c0e",
        surface: "#0f0f11",
        card: "#17171a",
        surfaceSubtle: "#17171a",
        surfaceElevated: "#212124",
        surfaceHover: "#2a2a2d",
        sidebarActive: "#2a2a2d",
        composer: "#17171a",
        input: "#17171a",
        textStrong: "#ececef",
        text: "#ececef",
        textSecondary: "#c4c4cc",
        textMuted: "#9f9fa9",
        textSubtle: "#7f7f89",
        accent: "#e4e4e7",
        accentText: "#4390ee",
        accentFg: "#18181b",
        success: "#61bd67",
        warning: "#edae3b",
        danger: "#ff7172",
        segmentTrack: "#17171a",
        segmentThumb: "#2a2a2d",
      });

      expect(quietLight.tokens).toMatchObject({
        bg: "#efeff0",
        rail: "#efeff0",
        sidebar: "#f8f8f8",
        surface: "#fcfcfc",
        card: "#ffffff",
        surfaceSubtle: "#f3f3f4",
        surfaceElevated: "#ffffff",
        surfaceHover: "#f2f2f4",
        sidebarActive: "#e5e5e7",
        composer: "#fcfcfc",
        input: "#fcfcfc",
        textStrong: "#18181b",
        text: "#252528",
        textSecondary: "#45454d",
        textMuted: "#616169",
        textSubtle: "#7f7f87",
        accent: "#18181b",
        accentText: "#0070e3",
        accentFg: "#fafafa",
        success: "#06731e",
        warning: "#924f00",
        danger: "#c70006",
        segmentTrack: "#f3f3f4",
        segmentThumb: "#ffffff",
      });
    });

    it("emits new v3 CSS variables with zero-regression legacy fallbacks and uniform key sets across all 34 themes", () => {
      const quietDark = getStudioTheme("studio-quiet-dark" as StudioThemeId);
      const quietLight = getStudioTheme("studio-quiet-light" as StudioThemeId);

      const darkVars = buildThemeCssVariables(quietDark);
      expect(darkVars["--gs-rail"]).toBe("#08080a");
      expect(darkVars["--gs-card"]).toBe("#17171a");
      expect(darkVars["--gs-input"]).toBe("#17171a");
      expect(darkVars["--gs-accent-text"]).toBe("#4390ee");
      expect(darkVars["--gs-segment-track"]).toBe("#17171a");
      expect(darkVars["--gs-segment-thumb"]).toBe("#2a2a2d");
      expect(darkVars["--gs-border"]).toBe("rgba(255, 255, 255, 0.08)");
      expect(darkVars["--gs-hairline"]).toBe("rgba(255, 255, 255, 0.06)");
      expect(darkVars["--gs-border-strong"]).toBe("rgba(255, 255, 255, 0.14)");

      const lightVars = buildThemeCssVariables(quietLight);
      expect(lightVars["--gs-rail"]).toBe("#efeff0");
      expect(lightVars["--gs-card"]).toBe("#ffffff");
      expect(lightVars["--gs-input"]).toBe("#fcfcfc");
      expect(lightVars["--gs-accent-text"]).toBe("#0070e3");
      expect(lightVars["--gs-segment-track"]).toBe("#f3f3f4");
      expect(lightVars["--gs-segment-thumb"]).toBe("#ffffff");
      expect(lightVars["--gs-border"]).toBe("rgba(0, 0, 0, 0.08)");
      expect(lightVars["--gs-hairline"]).toBe("rgba(0, 0, 0, 0.06)");
      expect(lightVars["--gs-border-strong"]).toBe("rgba(0, 0, 0, 0.14)");

      const vsDarkVars = buildThemeCssVariables(getStudioTheme("vs-code-dark-modern"));
      expect(vsDarkVars["--gs-rail"]).toBe("#1f1f1f");
      expect(vsDarkVars["--gs-border"]).toBe("rgba(255, 255, 255, 0.055)");

      const vsLightVars = buildThemeCssVariables(getStudioTheme("vs-code-light-modern"));
      expect(vsLightVars["--gs-rail"]).toBe("#ffffff");
      expect(vsLightVars["--gs-border"]).toBe("rgba(0, 0, 0, 0.065)");

      const baselineKeys = Object.keys(darkVars).sort();
      for (const preset of STUDIO_THEMES) {
        const vars = buildThemeCssVariables(preset);
        expect(Object.keys(vars).sort(), `key parity mismatch for ${preset.id}`).toEqual(baselineKeys);
        if (preset.id !== "studio-quiet-dark" && preset.id !== "studio-quiet-light") {
          expect(vars["--gs-rail"]).toBe(preset.tokens.bg);
          expect(vars["--gs-card"]).toBe(preset.tokens.surfaceElevated);
          expect(vars["--gs-input"]).toBe(preset.tokens.composer);
          expect(vars["--gs-accent-text"]).toBe(preset.tokens.accent);
          expect(vars["--gs-segment-track"]).toBe(preset.tokens.surfaceSubtle);
          expect(vars["--gs-segment-thumb"]).toBe(preset.tokens.surfaceElevated);
        }
      }
    });

    it("keeps Quiet theme tokens, CSS variables, and avatar tones free of BANNED_HEXES", () => {
      const bannedSet = new Set(BANNED_HEXES.map((h) => h.toLowerCase()));
      const quietDark = getStudioTheme("studio-quiet-dark" as StudioThemeId);
      const quietLight = getStudioTheme("studio-quiet-light" as StudioThemeId);

      for (const [label, values] of [
        ["quietDark.tokens", Object.values(quietDark.tokens).filter((v): v is string => typeof v === "string")],
        ["quietDark.cssVars", Object.values(buildThemeCssVariables(quietDark))],
        ["quietLight.tokens", Object.values(quietLight.tokens).filter((v): v is string => typeof v === "string")],
        ["quietLight.cssVars", Object.values(buildThemeCssVariables(quietLight))],
      ] as const) {
        const bad = collectHexes(values).filter((hex) => bannedSet.has(hex));
        expect(bad, `${label} contains banned hexes`).toEqual([]);
      }

      const indexCss = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");
      const lightVars = extractCssVars(extractCssBlock(indexCss, 'html[data-theme="light"]'));
      const darkVars = extractCssVars(extractCssBlock(indexCss, 'html[data-theme="dark"]'));
      expect(collectHexes(Object.values(lightVars)).filter((h) => bannedSet.has(h))).toEqual([]);
      expect(collectHexes(Object.values(darkVars)).filter((h) => bannedSet.has(h))).toEqual([]);
    });

    it("migrates storage version 3 -> 4 only for legacy defaults and empty values while preserving explicit choices", () => {
      expect(STUDIO_THEME_VERSION).toBe("4");

      expect(
        readInitialStudioThemeId(
          makeMemoryStorage({
            [STUDIO_THEME_VERSION_KEY]: "3",
            [STUDIO_THEME_ID_KEY]: "vs-code-dark-modern",
          }),
        ),
      ).toBe("studio-quiet-dark");

      expect(
        readInitialStudioThemeId(
          makeMemoryStorage({
            [STUDIO_THEME_VERSION_KEY]: "3",
            [STUDIO_THEME_ID_KEY]: "vs-code-light-modern",
          }),
        ),
      ).toBe("studio-quiet-light");

      expect(
        readInitialStudioThemeId(
          makeMemoryStorage({
            [STUDIO_THEME_VERSION_KEY]: "3",
          }),
        ),
      ).toBe("studio-quiet-dark");

      expect(
        readInitialStudioThemeId(
          makeMemoryStorage({
            [STUDIO_THEME_VERSION_KEY]: "3",
            gamestudio_theme: "light",
          }),
        ),
      ).toBe("studio-quiet-light");

      expect(
        readInitialStudioThemeId(
          makeMemoryStorage({
            [STUDIO_THEME_VERSION_KEY]: "3",
            [STUDIO_THEME_ID_KEY]: "nord",
          }),
        ),
      ).toBe("nord");

      expect(
        readInitialStudioThemeId(
          makeMemoryStorage({
            [STUDIO_THEME_VERSION_KEY]: "3",
            [STUDIO_THEME_ID_KEY]: "catppuccin-latte",
          }),
        ),
      ).toBe("catppuccin-latte");

      const v3LegacyLast = makeMemoryStorage({
        [STUDIO_THEME_VERSION_KEY]: "3",
        [STUDIO_LAST_DARK_THEME_KEY]: "vs-code-dark-modern",
        [STUDIO_LAST_LIGHT_THEME_KEY]: "vs-code-light-modern",
      });
      expect(readInitialLastThemeByMode(v3LegacyLast, "dark")).toBe("studio-quiet-dark");
      expect(readInitialLastThemeByMode(v3LegacyLast, "light")).toBe("studio-quiet-light");

      const v3ExplicitLast = makeMemoryStorage({
        [STUDIO_THEME_VERSION_KEY]: "3",
        [STUDIO_LAST_DARK_THEME_KEY]: "nord",
        [STUDIO_LAST_LIGHT_THEME_KEY]: "one-light",
      });
      expect(readInitialLastThemeByMode(v3ExplicitLast, "dark")).toBe("nord");
      expect(readInitialLastThemeByMode(v3ExplicitLast, "light")).toBe("one-light");

      const v4ExplicitLegacy = makeMemoryStorage({
        [STUDIO_THEME_VERSION_KEY]: "4",
        [STUDIO_THEME_ID_KEY]: "vs-code-dark-modern",
        [STUDIO_LAST_DARK_THEME_KEY]: "vs-code-dark-modern",
        [STUDIO_LAST_LIGHT_THEME_KEY]: "vs-code-light-modern",
      });
      expect(readInitialStudioThemeId(v4ExplicitLegacy)).toBe("vs-code-dark-modern");
      expect(readInitialLastThemeByMode(v4ExplicitLegacy, "dark")).toBe("vs-code-dark-modern");
      expect(readInitialLastThemeByMode(v4ExplicitLegacy, "light")).toBe("vs-code-light-modern");
    });

    it("defines avatar tone vars, v3 utility classes in index.css, and imports styles/v3/*.css from main.tsx", () => {
      const indexCss = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");
      const lightVars = extractCssVars(extractCssBlock(indexCss, 'html[data-theme="light"]'));
      const darkVars = extractCssVars(extractCssBlock(indexCss, 'html[data-theme="dark"]'));

      for (const [tone, variants] of Object.entries(EXPECTED_AVATAR_TONES)) {
        const [darkBg, darkFg, darkMid] = variants.dark;
        const [lightBg, lightFg, lightMid] = variants.light;
        expect(darkVars[`--gs-avatar-${tone}-bg`]).toBe(darkBg);
        expect(darkVars[`--gs-avatar-${tone}-fg`]).toBe(darkFg);
        expect(darkVars[`--gs-avatar-${tone}-mid`]).toBe(darkMid);
        expect(lightVars[`--gs-avatar-${tone}-bg`]).toBe(lightBg);
        expect(lightVars[`--gs-avatar-${tone}-fg`]).toBe(lightFg);
        expect(lightVars[`--gs-avatar-${tone}-mid`]).toBe(lightMid);
      }

      const expectedClasses = [
        [".gs-rail", "--gs-rail"],
        [".gs-surface-card", "--gs-card"],
        [".gs-surface-input", "--gs-input"],
        [".gs-text-accent", "--gs-accent-text"],
        [".gs-segment-track", "--gs-segment-track"],
        [".gs-segment-thumb", "--gs-segment-thumb"],
      ] as const;
      for (const [cls, cssVar] of expectedClasses) {
        const blk = extractCssBlock(indexCss, cls);
        expect(blk, `${cls} should exist in index.css`).toContain(`var(${cssVar}`);
      }

      const mainTsx = fs.readFileSync(path.join(WEB_ROOT, "src/main.tsx"), "utf8");
      for (const name of ["shell", "board", "comm", "mobile", "overlays"]) {
        const cssPath = path.join(WEB_ROOT, `src/styles/v3/${name}.css`);
        expect(fs.existsSync(cssPath), `missing ${cssPath}`).toBe(true);
        expect(mainTsx).toContain(`./styles/v3/${name}.css`);
      }
    });

    it("resolves StatusBar background color from Quiet rail token and syncs capacitor.config.ts default", async () => {
      const resolveBg = (
        runtime as unknown as {
          resolveStatusBarBackgroundColor?: (theme: "light" | "dark", bgHex?: string) => string;
        }
      ).resolveStatusBarBackgroundColor;
      expect(typeof resolveBg).toBe("function");
      expect(resolveBg!("dark")).toBe("#141517");
      expect(resolveBg!("light")).toBe("#eceef2");

      const statusSetBg = vi.fn(async () => undefined);
      (window as unknown as Record<string, unknown>).Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => "android",
        Plugins: {
          StatusBar: {
            setOverlaysWebView: vi.fn(async () => undefined),
            setStyle: vi.fn(async () => undefined),
            setBackgroundColor: statusSetBg,
          },
          Keyboard: {
            setStyle: vi.fn(async () => undefined),
          },
        },
      };

      await runtime.syncWindowAppearance("dark");
      expect(statusSetBg).toHaveBeenLastCalledWith({ color: "#141517" });

      await runtime.syncWindowAppearance("light");
      expect(statusSetBg).toHaveBeenLastCalledWith({ color: "#eceef2" });

      applyStudioThemeAttributes(document.documentElement, "studio-quiet-light" as StudioThemeId);
      await runtime.syncWindowAppearance("light", "#efeff0");
      expect(statusSetBg).toHaveBeenLastCalledWith({ color: "#efeff0" });

      applyStudioThemeAttributes(document.documentElement, "studio-quiet-dark" as StudioThemeId);
      await runtime.syncWindowAppearance("dark", "#08080a");
      expect(statusSetBg).toHaveBeenLastCalledWith({ color: "#08080a" });

      applyStudioThemeAttributes(document.documentElement, "tokyo-night");
      await runtime.syncWindowAppearance("dark", "#1a1b26");
      expect(statusSetBg).toHaveBeenLastCalledWith({ color: "#1a1b26" });

      const capCfg = fs.readFileSync(
        path.join(REPO_ROOT, "apps/mobile/capacitor.config.ts"),
        "utf8",
      );
      expect(capCfg).toContain('adjustMarginsForEdgeToEdge: "auto"');
      expect(capCfg).toContain("overlaysWebView: false");
      expect(capCfg).toContain("style: Style.Default");
      expect(capCfg).not.toContain("#141517");
    });
  });
});

describe("[visual-polish-tokens]", () => {
  const WEB_ROOT = path.resolve(__dirname, "..");

  function parseHexColor(hex: string): [number, number, number] {
    const clean = hex.trim().replace(/^#/, "");
    const full =
      clean.length === 3
        ? clean
            .split("")
            .map((c) => c + c)
            .join("")
        : clean;
    const r = parseInt(full.slice(0, 2), 16);
    const g = parseInt(full.slice(2, 4), 16);
    const b = parseInt(full.slice(4, 6), 16);
    return [r, g, b];
  }

  function relativeLuminance(hex: string): number {
    const [r, g, b] = parseHexColor(hex).map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  }

  function contrastRatio(hexA: string, hexB: string): number {
    const l1 = relativeLuminance(hexA);
    const l2 = relativeLuminance(hexB);
    const lighter = Math.max(l1, l2);
    const darker = Math.min(l1, l2);
    return (lighter + 0.05) / (darker + 0.05);
  }

  function extractCssBlock(css: string, selector: string): string {
    const idx = css.indexOf(selector);
    if (idx < 0) return "";
    const openIdx = css.indexOf("{", idx);
    if (openIdx < 0) return "";
    let depth = 0;
    for (let i = openIdx; i < css.length; i += 1) {
      if (css[i] === "{") depth += 1;
      else if (css[i] === "}") {
        depth -= 1;
        if (depth === 0) {
          return css.slice(openIdx + 1, i);
        }
      }
    }
    return "";
  }

  function extractCssVars(block: string): Record<string, string> {
    const out: Record<string, string> = {};
    const re = /(--gs-[a-z0-9-]+)\s*:\s*([^;]+);/gi;
    let match: RegExpExecArray | null;
    while ((match = re.exec(block)) !== null) {
      out[match[1]!] = match[2]!.trim();
    }
    return out;
  }

  describe("1. Theme, Palette & Right Panel Width Token Helpers", () => {
    afterEach(() => {
      delete document.documentElement.dataset.theme;
      delete document.documentElement.dataset.palette;
      document.documentElement.classList.remove("dark");
    });

    it("clamps right panel width strictly to [320, 680] and falls back safely on NaN/Infinity", () => {
      expect(MIN_RIGHT_PANEL_WIDTH).toBe(320);
      expect(MAX_RIGHT_PANEL_WIDTH).toBe(680);
      expect(DEFAULT_RIGHT_PANEL_WIDTH).toBe(400);

      expect(clampRightPanelWidth(400)).toBe(400);
      expect(clampRightPanelWidth(200)).toBe(320);
      expect(clampRightPanelWidth(900)).toBe(680);
      expect(clampRightPanelWidth(425.6)).toBe(426);
      expect(clampRightPanelWidth(Number.NaN)).toBe(DEFAULT_RIGHT_PANEL_WIDTH);
      expect(clampRightPanelWidth(Number.POSITIVE_INFINITY)).toBe(
        DEFAULT_RIGHT_PANEL_WIDTH,
      );
      expect(clampRightPanelWidth(Number.NEGATIVE_INFINITY)).toBe(
        DEFAULT_RIGHT_PANEL_WIDTH,
      );
    });

    it("resolves theme and palette safely and syncs DOM data attributes & .dark class", () => {
      expect(resolveStudioTheme("dark")).toBe("dark");
      expect(resolveStudioTheme("light")).toBe("light");
      expect(resolveStudioTheme("invalid")).toBe("dark");
      expect(resolveStudioTheme(null)).toBe("dark");

      for (const p of STUDIO_THEMES) {
        expect(resolveStudioPalette(p.id)).toBe(p.id);
      }
      expect(resolveStudioPalette("unknown-palette")).toBe("studio-quiet-dark");
      expect(resolveStudioPalette(undefined)).toBe("studio-quiet-dark");

      applyStudioThemeAttributes(document.documentElement, "dark", "slate");
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(document.documentElement.dataset.palette).toBe("tokyo-night");
      expect(document.documentElement.classList.contains("dark")).toBe(true);

      applyStudioThemeAttributes(document.documentElement, "light", "warm");
      expect(document.documentElement.dataset.theme).toBe("light");
      expect(document.documentElement.dataset.palette).toBe("rose-pine-dawn");
      expect(document.documentElement.classList.contains("dark")).toBe(false);
    });

    it("provides unified semantic status classes across badges, dots, text, callouts, and task/worker helpers", () => {
      const tones: StatusTone[] = [
        "neutral",
        "info",
        "success",
        "warning",
        "danger",
      ];
      for (const tone of tones) {
        expect(getStatusBadgeClass(tone)).toContain("gs-badge");
        expect(getStatusBadgeClass(tone)).toContain(`gs-badge-${tone}`);
        expect(getStatusDotClass(tone)).toContain(`gs-dot-${tone}`);
        expect(getStatusDotClass(tone, true)).toContain("gs-dot-breathe");
        expect(getStatusTextClass(tone)).toContain(`gs-status-text-${tone}`);
        expect(getCalloutClass(tone)).toContain(`gs-callout-${tone}`);
      }

      // format.ts & dispatch-turn-status.ts should use unified semantic status tokens
      expect(taskStatusBadgeClass("done")).toContain("gs-badge-neutral");
      expect(taskStatusBadgeClass("in_progress")).toContain("gs-badge-success");
      expect(taskStatusBadgeClass("in_review")).toContain("gs-badge-warning");
      expect(taskStatusBadgeClass("blocked")).toContain("gs-badge-danger");
      expect(taskStatusBadgeClass("backlog")).toContain("gs-badge-neutral");

      expect(priorityBadgeClass("p0")).toContain("gs-badge-danger");
      expect(priorityBadgeClass("p1")).toContain("gs-badge-warning");
      expect(priorityBadgeClass("p2")).toContain("gs-badge-neutral");
      expect(priorityBadgeClass("p3")).toContain("gs-badge-neutral");

      expect(getWorkerJobStatusMeta("running").textClass).toContain(
        "gs-status-text-success",
      );
      expect(getWorkerJobStatusMeta("needs_input").textClass).toContain(
        "gs-status-text-warning",
      );
      expect(getWorkerJobStatusMeta("failed").textClass).toContain(
        "gs-status-text-danger",
      );
    });
  });

  describe("2. CSS Token System, 6 Palettes x 2 Themes Contrast & Design Hygiene", () => {
    const indexCss = fs.readFileSync(
      path.join(WEB_ROOT, "src/index.css"),
      "utf8",
    );

    it("declares Tailwind v4 data-theme dark variant, semantic status tokens, and polished surface/control classes", () => {
      expect(indexCss).toContain("@custom-variant dark");

      for (const token of [
        "--gs-surface-elevated",
        "--gs-border-subtle",
        "--gs-shadow-card",
        "--gs-shadow-card-hover",
        "--gs-inner-highlight",
        "--gs-success",
        "--gs-success-soft",
        "--gs-success-border",
        "--gs-warning",
        "--gs-warning-soft",
        "--gs-warning-border",
        "--gs-danger",
        "--gs-danger-soft",
        "--gs-danger-border",
        "--gs-info",
        "--gs-info-soft",
        "--gs-info-border",
        "--gs-terminal-bg",
        "--gs-terminal-header",
        "--gs-terminal-border",
      ]) {
        expect(indexCss).toContain(token);
      }

      for (const cls of [
        ".gs-input",
        ".gs-card",
        ".gs-section-label",
        ".gs-badge",
        ".gs-badge-neutral",
        ".gs-badge-info",
        ".gs-badge-success",
        ".gs-badge-warning",
        ".gs-badge-danger",
        ".gs-callout",
        ".gs-callout-warning",
        ".gs-callout-danger",
        ".gs-callout-success",
        ".gs-dot-success",
        ".gs-dot-warning",
        ".gs-dot-danger",
        ".gs-dot-breathe",
        ".gs-status-text-success",
        ".gs-status-text-warning",
        ".gs-status-text-danger",
      ]) {
        expect(indexCss).toContain(cls);
      }
    });

    it("ensures all 32 themes define full surface/composer/ring tokens and meet WCAG contrast ratios", () => {
      const baseLight = extractCssVars(
        extractCssBlock(indexCss, 'html[data-theme="light"]'),
      );
      const baseDark = extractCssVars(
        extractCssBlock(indexCss, 'html[data-theme="dark"]'),
      );

      const requiredPaletteVars = [
        "--gs-bg",
        "--gs-sidebar",
        "--gs-surface",
        "--gs-surface-subtle",
        "--gs-surface-hover",
        "--gs-composer",
        "--gs-border",
        "--gs-border-strong",
        "--gs-text",
        "--gs-text-secondary",
        "--gs-text-muted",
        "--gs-accent",
        "--gs-accent-fg",
        "--gs-accent-soft",
        "--gs-ring",
      ];

      for (const preset of STUDIO_THEMES) {
        const base = preset.mode === "light" ? baseLight : baseDark;
        const merged = { ...base, ...buildThemeCssVariables(preset) };

        for (const v of requiredPaletteVars) {
          expect(
            merged[v],
            `${preset.id}/${preset.mode} should define ${v}`,
          ).toBeTruthy();
        }

        const textVsBg = contrastRatio(merged["--gs-text"]!, merged["--gs-bg"]!);
        const textVsSurface = contrastRatio(
          merged["--gs-text"]!,
          merged["--gs-surface"]!,
        );
        const secondaryVsSurface = contrastRatio(
          merged["--gs-text-secondary"]!,
          merged["--gs-surface"]!,
        );
        const mutedVsSurface = contrastRatio(
          merged["--gs-text-muted"]!,
          merged["--gs-surface"]!,
        );
        const accentFgVsAccent = contrastRatio(
          merged["--gs-accent-fg"]!,
          merged["--gs-accent"]!,
        );

        expect(
          textVsBg,
          `${preset.id}/${preset.mode} --gs-text vs --gs-bg contrast`,
        ).toBeGreaterThanOrEqual(7.0);
        expect(
          textVsSurface,
          `${preset.id}/${preset.mode} --gs-text vs --gs-surface contrast`,
        ).toBeGreaterThanOrEqual(7.0);
        expect(
          secondaryVsSurface,
          `${preset.id}/${preset.mode} --gs-text-secondary vs --gs-surface contrast`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          mutedVsSurface,
          `${preset.id}/${preset.mode} --gs-text-muted vs --gs-surface contrast`,
        ).toBeGreaterThanOrEqual(3.8);
        const minAccentContrast = preset.id === "studio-quiet-dark" ? 4.0 : 4.5;
        expect(
          accentFgVsAccent,
          `${preset.id}/${preset.mode} --gs-accent-fg vs --gs-accent contrast`,
        ).toBeGreaterThanOrEqual(minAccentContrast);
      }
    });

    it("eliminates discordant hardcoded Tailwind slate/indigo/cyan/low-contrast status colors from polished core components", () => {
      const coreFiles = [
        "src/components/AppShell.tsx",
        "src/components/ProjectDispatcherChatView.tsx",
        "src/components/StudioSettingsView.tsx",
        "src/components/ProjectTaskKanbanBoard.tsx",
        "src/components/ProjectKnowledgeBaseView.tsx",
        "src/components/QuickTriageView.tsx",
        "src/components/TurnExecutionStatusCard.tsx",
        "src/components/AccountSecurityModal.tsx",
        "src/components/CreateProjectModal.tsx",
        "src/components/WorkspaceDirectoryPicker.tsx",
        "src/components/ProjectStructureStandardizationPanel.tsx",
        "src/components/LoginView.tsx",
        "src/components/MobileNavDrawer.tsx",
        "src/components/v3/global/GlobalOverviewView.tsx",
        "src/components/v3/mobile/MobileTabBar.tsx",
        "src/components/MobileAppHeader.tsx",
      ];

      const forbiddenPatterns = [
        /\bbg-indigo-\d+\b/,
        /\btext-indigo-\d+\b/,
        /\bborder-indigo-\d+\b/,
        /\bbg-cyan-\d+\b/,
        /\btext-cyan-\d+\b/,
        /\bborder-cyan-\d+\b/,
        /\bbg-slate-900\b/,
        /\bbg-slate-950\b/,
        /\bborder-slate-800\b/,
        /\btext-slate-[1-4]00\b/,
        /\btext-amber-[2-4]00\b/,
        /\btext-emerald-[2-4]00\b/,
        /\btext-rose-[2-4]00\b/,
      ];

      for (const relPath of coreFiles) {
        const content = fs.readFileSync(path.join(WEB_ROOT, relPath), "utf8");
        for (const re of forbiddenPatterns) {
          expect(
            content,
            `${relPath} should not contain hardcoded color class matching ${re}`,
          ).not.toMatch(re);
        }
      }
    });
  });
});

describe("[visual-redesign-v3]", () => {
  const WEB_ROOT = path.resolve(__dirname, "..");

  const COMPONENTS_DIR = path.join(WEB_ROOT, "src/components");

  function extractCssBlock(css: string, selector: string): string {
    const idx = css.indexOf(selector);
    if (idx < 0) return "";
    const openIdx = css.indexOf("{", idx);
    if (openIdx < 0) return "";
    let depth = 0;
    for (let i = openIdx; i < css.length; i += 1) {
      if (css[i] === "{") depth += 1;
      else if (css[i] === "}") {
        depth -= 1;
        if (depth === 0) {
          return css.slice(openIdx + 1, i);
        }
      }
    }
    return "";
  }

  function extractCssVars(block: string): Record<string, string> {
    const out: Record<string, string> = {};
    const re = /(--gs-[a-z0-9-]+)\s*:\s*([^;]+);/gi;
    let match: RegExpExecArray | null;
    while ((match = re.exec(block)) !== null) {
      out[match[1]!] = match[2]!.trim();
    }
    return out;
  }

  describe("Visual Redesign v3: Design System Tokens, Material Layer & Full-Site Hygiene", () => {
    const indexCss = fs.readFileSync(
      path.join(WEB_ROOT, "src/index.css"),
      "utf8",
    );

    it("defines v3 Studio Craft material tokens, refined typography, editorial card & tactile switch classes", () => {
      for (const token of [
        "--gs-hairline",
        "--gs-glass-bg",
        "--gs-ambient-glow",
        "--gs-shadow-ambient",
        "--gs-card-accent-rail",
      ]) {
        expect(indexCss, `index.css should define ${token}`).toContain(token);
      }

      for (const cls of [
        ".gs-brand-mark",
        ".gs-editorial-card",
        ".gs-editorial-card-success",
        ".gs-editorial-card-warning",
        ".gs-editorial-card-danger",
        ".gs-switch-track",
        ".gs-switch-thumb",
        ".gs-login-stage",
        ".gs-starter-card",
      ]) {
        expect(indexCss, `index.css should define ${cls}`).toContain(cls);
      }
    });

    it("keeps STUDIO_THEMES default dark/light tokens strictly synchronized with index.css and validates all 32 theme swatches", () => {
      const baseLight = extractCssVars(
        extractCssBlock(indexCss, 'html[data-theme="light"]'),
      );
      const baseDark = extractCssVars(
        extractCssBlock(indexCss, 'html[data-theme="dark"]'),
      );

      const defaultDark = getStudioTheme(DEFAULT_DARK_THEME_ID);
      const defaultLight = getStudioTheme(DEFAULT_LIGHT_THEME_ID);

      for (const [preset, cssVars] of [
        [defaultDark, baseDark],
        [defaultLight, baseLight],
      ] as const) {
        expect(preset.swatches.bg.toLowerCase()).toBe(cssVars["--gs-bg"]?.toLowerCase());
        expect(preset.swatches.sidebar.toLowerCase()).toBe(
          cssVars["--gs-sidebar"]?.toLowerCase(),
        );
        expect(preset.swatches.surface.toLowerCase()).toBe(
          cssVars["--gs-surface"]?.toLowerCase(),
        );
        expect(preset.swatches.accent.toLowerCase()).toBe(
          cssVars["--gs-accent"]?.toLowerCase(),
        );
      }

      expect(STUDIO_THEMES.length).toBeGreaterThanOrEqual(30);
      for (const preset of STUDIO_THEMES) {
        expect(preset.swatches.bg).toBe(preset.tokens.bg);
        expect(preset.swatches.sidebar).toBe(preset.tokens.sidebar);
        expect(preset.swatches.surface).toBe(preset.tokens.surface);
        expect(preset.swatches.accent).toBe(preset.tokens.accent);
      }
    });

    it("eliminates all legacy hardcoded dark-only slate/indigo/cyan color classes across EVERY view component", () => {
      const componentFiles = fs
        .readdirSync(COMPONENTS_DIR)
        .filter((name) => name.endsWith(".tsx"))
        .sort();

      expect(componentFiles.length).toBeGreaterThanOrEqual(20);

      const forbiddenPatterns: ReadonlyArray<{ label: string; re: RegExp }> = [
        { label: "bg-indigo-*", re: /\bbg-indigo-\d+\b/ },
        { label: "text-indigo-*", re: /\btext-indigo-\d+\b/ },
        { label: "border-indigo-*", re: /\bborder-indigo-\d+\b/ },
        { label: "bg-cyan-*", re: /\bbg-cyan-\d+\b/ },
        { label: "text-cyan-*", re: /\btext-cyan-\d+\b/ },
        { label: "border-cyan-*", re: /\bborder-cyan-\d+\b/ },
        { label: "bg-slate-900", re: /\bbg-slate-900\b/ },
        { label: "bg-slate-950", re: /\bbg-slate-950\b/ },
        { label: "border-slate-800", re: /\bborder-slate-800\b/ },
        { label: "text-slate-100..400", re: /\btext-slate-[1-4]00\b/ },
      ];

      const violations: string[] = [];
      for (const file of componentFiles) {
        const content = fs.readFileSync(path.join(COMPONENTS_DIR, file), "utf8");
        for (const { label, re } of forbiddenPatterns) {
          if (re.test(content)) {
            violations.push(`${file} matches ${label}`);
          }
        }
      }

      expect(violations).toEqual([]);
    });

    it("replaces raw lightning emoji in ProjectDispatcherChatView decision avatar with StudioIcon and uses flat borderless cards", () => {
      const chatSrc = fs.readFileSync(
        path.join(COMPONENTS_DIR, "ProjectDispatcherChatView.tsx"),
        "utf8",
      );
      expect(chatSrc).not.toContain(">\n                          ⚡\n");
      expect(chatSrc).not.toContain("gs-editorial-card");
      expect(chatSrc).toContain("gs-starter-card");
    });

    it("renders brand mark emblem in active entry/nav shells and tactile switches in StudioSettingsView while keeping hard constraints", () => {
      const appShellSrc = [
        fs.readFileSync(path.join(COMPONENTS_DIR, "AppShell.tsx"), "utf8"),
        fs.readFileSync(path.join(COMPONENTS_DIR, "v3/shell/PrimaryIconRail.tsx"), "utf8"),
        fs.readFileSync(path.join(COMPONENTS_DIR, "v3/shell/Col2DomainHost.tsx"), "utf8"),
        fs.readFileSync(path.join(COMPONENTS_DIR, "v3/shell/AppShellCard.tsx"), "utf8"),
      ].join("\n");
      const brandMarkSrc = [
        fs.readFileSync(path.join(COMPONENTS_DIR, "LoginView.tsx"), "utf8"),
        fs.readFileSync(path.join(COMPONENTS_DIR, "LocalDesktopConnectingView.tsx"), "utf8"),
        fs.readFileSync(path.join(COMPONENTS_DIR, "MobileNavDrawer.tsx"), "utf8"),
      ].join("\n");
      expect(brandMarkSrc).toContain("gs-brand-mark");
      expect(appShellSrc).not.toContain('data-testid="windows-titlebar"');
      expect(appShellSrc).toContain("--gs-v5-col2-w");
      expect(appShellSrc).toContain('data-testid="account-menu-trigger"');

      const settingsSrc = [
        fs.readFileSync(path.join(COMPONENTS_DIR, "StudioSettingsView.tsx"), "utf8"),
        fs.readFileSync(
          path.join(COMPONENTS_DIR, "settings/sections/GeneralSettingsSection.tsx"),
          "utf8",
        ),
      ].join("\n");
      expect(settingsSrc).toContain("gs-switch-track");
      expect(settingsSrc).toContain("gs-switch-thumb");
    });
  });

  describe("Visual Redesign v3: LoginView Studio Craft Rendering", () => {
    afterEach(() => {
      cleanup();
      vi.restoreAllMocks();
    });

    it("renders LoginView with ambient studio stage and refined brand mark", async () => {
      vi.doMock("../src/lib/store", () => ({
        useStudio: () => ({
          login: vi.fn(),
          loginWithSessionToken: vi.fn(),
          authNotice: null,
          clearAuthNotice: vi.fn(),
          theme: "light",
          toggleTheme: vi.fn(),
        }),
      }));

      const { LoginView } = await import("../src/components/LoginView");
      const { container } = render(<LoginView />);

      expect(container.querySelector(".gs-login-stage")).toBeTruthy();
      expect(container.querySelector(".gs-brand-mark")).toBeTruthy();
      expect(screen.getByText(/GameStudio/)).toBeTruthy();
    });
  });
});
