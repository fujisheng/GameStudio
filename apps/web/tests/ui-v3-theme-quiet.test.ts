import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_DARK_THEME_ID,
  DEFAULT_LIGHT_THEME_ID,
  DEFAULT_STUDIO_THEME_ID,
  STUDIO_THEMES,
  buildThemeCssVariables,
  getStudioTheme,
  type StudioThemeId,
} from "../src/lib/themes";
import {
  STUDIO_LAST_DARK_THEME_KEY,
  STUDIO_LAST_LIGHT_THEME_KEY,
  STUDIO_THEME_ID_KEY,
  STUDIO_THEME_VERSION,
  STUDIO_THEME_VERSION_KEY,
  applyStudioThemeAttributes,
  readInitialLastThemeByMode,
  readInitialStudioThemeId,
} from "../src/lib/theme-tokens";
import * as runtime from "../src/lib/runtime";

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
      bg: "#141517",
      rail: "#141517",
      sidebar: "#18191c",
      surface: "#1e2024",
      card: "#24262b",
      surfaceSubtle: "#24262b",
      surfaceElevated: "#2a2d33",
      surfaceHover: "#282b31",
      sidebarActive: "#2c313b",
      composer: "#191b1f",
      input: "#191b1f",
      textStrong: "#eceef2",
      text: "#eceef2",
      textSecondary: "#b7bcc6",
      textMuted: "#8a909b",
      textSubtle: "#686e7a",
      accent: "#4c7bb0",
      accentText: "#8eb4de",
      accentFg: "#f4f7fb",
      success: "#52a878",
      warning: "#cfa14a",
      danger: "#c96767",
      segmentTrack: "#24272e",
      segmentThumb: "#313640",
    });

    expect(quietLight.tokens).toMatchObject({
      bg: "#f1f3f6",
      rail: "#eceef2",
      sidebar: "#f6f7f9",
      surface: "#ffffff",
      card: "#ffffff",
      surfaceSubtle: "#f3f5f8",
      surfaceElevated: "#f3f5f8",
      surfaceHover: "#edeff4",
      sidebarActive: "#e6ebf2",
      composer: "#f5f7fa",
      input: "#f5f7fa",
      textStrong: "#171a1f",
      text: "#171a1f",
      textSecondary: "#3e4450",
      textMuted: "#6b7280",
      textSubtle: "#8b929e",
      accent: "#356396",
      accentText: "#356396",
      accentFg: "#ffffff",
      success: "#2c7a52",
      warning: "#a16b17",
      danger: "#b54545",
      segmentTrack: "#e9ecf1",
      segmentThumb: "#ffffff",
    });
  });

  it("emits new v3 CSS variables with zero-regression legacy fallbacks and uniform key sets across all 34 themes", () => {
    const quietDark = getStudioTheme("studio-quiet-dark" as StudioThemeId);
    const quietLight = getStudioTheme("studio-quiet-light" as StudioThemeId);

    const darkVars = buildThemeCssVariables(quietDark);
    expect(darkVars["--gs-rail"]).toBe("#141517");
    expect(darkVars["--gs-card"]).toBe("#24262b");
    expect(darkVars["--gs-input"]).toBe("#191b1f");
    expect(darkVars["--gs-accent-text"]).toBe("#8eb4de");
    expect(darkVars["--gs-segment-track"]).toBe("#24272e");
    expect(darkVars["--gs-segment-thumb"]).toBe("#313640");
    expect(darkVars["--gs-border"]).toBe("rgba(255, 255, 255, 0.08)");
    expect(darkVars["--gs-hairline"]).toBe("rgba(255, 255, 255, 0.05)");
    expect(darkVars["--gs-border-strong"]).toBe("rgba(255, 255, 255, 0.14)");

    const lightVars = buildThemeCssVariables(quietLight);
    expect(lightVars["--gs-rail"]).toBe("#eceef2");
    expect(lightVars["--gs-card"]).toBe("#ffffff");
    expect(lightVars["--gs-input"]).toBe("#f5f7fa");
    expect(lightVars["--gs-accent-text"]).toBe("#356396");
    expect(lightVars["--gs-segment-track"]).toBe("#e9ecf1");
    expect(lightVars["--gs-segment-thumb"]).toBe("#ffffff");
    expect(lightVars["--gs-border"]).toBe("rgba(0, 0, 0, 0.09)");
    expect(lightVars["--gs-hairline"]).toBe("rgba(0, 0, 0, 0.06)");
    expect(lightVars["--gs-border-strong"]).toBe("rgba(0, 0, 0, 0.15)");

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
    await runtime.syncWindowAppearance("light", "#f1f3f6");
    expect(statusSetBg).toHaveBeenLastCalledWith({ color: "#eceef2" });

    applyStudioThemeAttributes(document.documentElement, "studio-quiet-dark" as StudioThemeId);
    await runtime.syncWindowAppearance("dark", "#141517");
    expect(statusSetBg).toHaveBeenLastCalledWith({ color: "#141517" });

    applyStudioThemeAttributes(document.documentElement, "tokyo-night");
    await runtime.syncWindowAppearance("dark", "#1a1b26");
    expect(statusSetBg).toHaveBeenLastCalledWith({ color: "#1a1b26" });

    const capCfg = fs.readFileSync(
      path.join(REPO_ROOT, "apps/mobile/capacitor.config.ts"),
      "utf8",
    );
    expect(capCfg).toContain('backgroundColor: "#141517"');
  });
});
