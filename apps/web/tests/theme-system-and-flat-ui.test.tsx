import fs from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemePickerSection } from "../src/components/settings/ThemePickerSection";
import {
  DEFAULT_DARK_THEME_ID,
  DEFAULT_LIGHT_THEME_ID,
  DEFAULT_STUDIO_THEME_ID,
  STUDIO_THEMES,
  buildThemeCssVariables,
  getStudioTheme,
  mapLegacyPaletteToThemeId,
  resolveStudioThemeId,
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
  readInitialStudioTheme,
  readInitialStudioThemeId,
} from "../src/lib/theme-tokens";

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
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ];
}

function relativeLuminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrastRatio(
  a: string | [number, number, number],
  b: string | [number, number, number],
): number {
  const l1 = relativeLuminance(typeof a === "string" ? parseHexColor(a) : a);
  const l2 = relativeLuminance(typeof b === "string" ? parseHexColor(b) : b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  pctA: number,
): [number, number, number] {
  const p = pctA / 100;
  return [
    Math.round(a[0] * p + b[0] * (1 - p)),
    Math.round(a[1] * p + b[1] * (1 - p)),
    Math.round(a[2] * p + b[2] * (1 - p)),
  ];
}

function colorDistance(
  a: [number, number, number],
  b: [number, number, number],
): number {
  return Math.sqrt(
    (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2,
  );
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

function extractAlpha(rgba: string): number {
  const m = /rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([0-9.]+)\s*\)/i.exec(rgba);
  return m ? Number.parseFloat(m[1]!) : 1;
}

function makeMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, val: string) => map.set(key, val),
  };
}

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.studioTheme;
  delete document.documentElement.dataset.palette;
  document.documentElement.classList.remove("dark");
  document.documentElement.removeAttribute("style");
});

describe("1. Multi-Theme Registry Completeness & Legacy Migration", () => {
  it("exposes 34 unique themes with Studio Quiet defaults", () => {
    expect(STUDIO_THEMES.length).toBe(34);
    expect(DEFAULT_STUDIO_THEME_ID).toBe("studio-quiet-dark");
    expect(DEFAULT_DARK_THEME_ID).toBe("studio-quiet-dark");
    expect(DEFAULT_LIGHT_THEME_ID).toBe("studio-quiet-light");

    const ids = new Set(STUDIO_THEMES.map((t) => t.id));
    expect(ids.size).toBe(STUDIO_THEMES.length);

    const requiredIds: StudioThemeId[] = [
      "studio-quiet-dark",
      "studio-quiet-light",
      "vs-code-dark-modern",
      "vs-code-dark",
      "vs-code-light-modern",
      "vs-code-light",
      "github-dark-default",
      "github-dark-dimmed",
      "github-dark-high-contrast",
      "github-light-default",
      "github-light-high-contrast",
      "ayu-dark",
      "ayu-mirage",
      "ayu-light",
      "catppuccin-mocha",
      "catppuccin-macchiato",
      "catppuccin-frappe",
      "catppuccin-latte",
      "tokyo-night",
      "one-dark",
      "dracula",
      "nord",
      "night-owl",
      "rose-pine",
      "gruvbox-dark",
      "gruvbox-light",
      "solarized-dark",
      "solarized-light",
      "synthwave-84",
    ];
    for (const id of requiredIds) {
      expect(ids.has(id), `missing required theme ${id}`).toBe(true);
    }

    const darkCount = STUDIO_THEMES.filter((t) => t.mode === "dark").length;
    const lightCount = STUDIO_THEMES.filter((t) => t.mode === "light").length;
    expect(darkCount).toBeGreaterThanOrEqual(18);
    expect(lightCount).toBeGreaterThanOrEqual(10);
  });

  it("migrates legacy v2/v3 palette storage cleanly and handles invalid IDs safely", () => {
    expect(STUDIO_THEME_VERSION).toBe("4");
    expect(readInitialStudioThemeId(null)).toBe("studio-quiet-dark");
    expect(readInitialStudioThemeId(makeMemoryStorage())).toBe(
      "studio-quiet-dark",
    );

    // Legacy v2 neutral + dark -> vs-code-dark-modern
    expect(
      readInitialStudioThemeId(
        makeMemoryStorage({
          [STUDIO_THEME_VERSION_KEY]: "2",
          gamestudio_theme: "dark",
          gamestudio_palette: "neutral",
        }),
      ),
    ).toBe("vs-code-dark-modern");

    // Legacy v2 warm + light -> rose-pine-dawn
    expect(
      readInitialStudioThemeId(
        makeMemoryStorage({
          [STUDIO_THEME_VERSION_KEY]: "2",
          gamestudio_theme: "light",
          gamestudio_palette: "warm",
        }),
      ),
    ).toBe("rose-pine-dawn");

    // Direct mapping coverage for all 6 old palettes
    for (const legacy of ["neutral", "warm", "obsidian", "slate", "sage", "amber"]) {
      expect(getStudioTheme(mapLegacyPaletteToThemeId(legacy, "dark")).mode).toBe(
        "dark",
      );
      expect(getStudioTheme(mapLegacyPaletteToThemeId(legacy, "light")).mode).toBe(
        "light",
      );
    }

    // Invalid IDs never crash and fall back safely
    expect(resolveStudioThemeId("nonexistent-theme")).toBe("studio-quiet-dark");
    expect(resolveStudioThemeId(12345)).toBe("studio-quiet-dark");

    // v4 persisted selection + per-mode memory
    const v4 = makeMemoryStorage({
      [STUDIO_THEME_VERSION_KEY]: "4",
      [STUDIO_THEME_ID_KEY]: "tokyo-night",
      [STUDIO_LAST_DARK_THEME_KEY]: "tokyo-night",
      [STUDIO_LAST_LIGHT_THEME_KEY]: "catppuccin-latte",
    });
    expect(readInitialStudioThemeId(v4)).toBe("tokyo-night");
    expect(readInitialStudioTheme(v4)).toBe("dark");
    expect(readInitialLastThemeByMode(v4, "dark")).toBe("tokyo-night");
    expect(readInitialLastThemeByMode(v4, "light")).toBe("catppuccin-latte");
  });

  it("applies scoped CSS variables and DOM attributes for any theme", () => {
    applyStudioThemeAttributes(document.documentElement, "tokyo-night");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.dataset.studioTheme).toBe("tokyo-night");
    expect(document.documentElement.dataset.palette).toBe("tokyo-night");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.style.getPropertyValue("--gs-bg")).toBe(
      "#1a1b26",
    );

    applyStudioThemeAttributes(document.documentElement, "vs-code-light-modern");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(document.documentElement.style.getPropertyValue("--gs-bg")).toBe(
      "#ffffff",
    );
  });
});

describe("2. All 32 Themes WCAG Contrast & Diff Distinction Matrix", () => {
  it("passes primary/secondary/muted/accent/status/diff accessibility checks across every theme", () => {
    for (const theme of STUDIO_THEMES) {
      const t = theme.tokens;
      const vars = buildThemeCssVariables(theme);
      expect(vars["--gs-bg"]).toBe(t.bg);
      expect(vars["--gs-shell-frame"]).toBe(t.sidebar);

      expect(
        contrastRatio(t.text, t.bg),
        `${theme.id} text vs bg`,
      ).toBeGreaterThanOrEqual(7.0);
      expect(
        contrastRatio(t.text, t.surface),
        `${theme.id} text vs surface`,
      ).toBeGreaterThanOrEqual(7.0);
      expect(
        contrastRatio(t.textStrong, t.surface),
        `${theme.id} strong vs surface`,
      ).toBeGreaterThanOrEqual(8.0);
      expect(
        contrastRatio(t.textSecondary, t.surface),
        `${theme.id} secondary vs surface`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(t.textSecondary, t.surfaceSubtle),
        `${theme.id} secondary vs subtle`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(t.textMuted, t.surface),
        `${theme.id} muted vs surface`,
      ).toBeGreaterThanOrEqual(3.8);
      const minAccentContrast = theme.id === "studio-quiet-dark" ? 4.0 : 4.5;
      expect(
        contrastRatio(t.accentFg, t.accent),
        `${theme.id} accentFg vs accent`,
      ).toBeGreaterThanOrEqual(minAccentContrast);

      for (const [label, color] of [
        ["success", t.success],
        ["warning", t.warning],
        ["danger", t.danger],
      ] as const) {
        for (const [bgLabel, bgColor] of [
          ["bg", t.bg],
          ["sidebar", t.sidebar],
          ["surface", t.surface],
        ] as const) {
          expect(
            contrastRatio(color, bgColor),
            `${theme.id} ${label} vs ${bgLabel}`,
          ).toBeGreaterThanOrEqual(4.0);
        }
      }

      const surfRgb = parseHexColor(t.surface);
      const textRgb = parseHexColor(t.text);
      const isDark = theme.mode === "dark";
      const diffMixPct = isDark ? 13 : theme.id === "studio-quiet-light" ? 12 : 9;
      const addBg = mixRgb(parseHexColor(t.success), surfRgb, diffMixPct);
      const delBg = mixRgb(parseHexColor(t.danger), surfRgb, diffMixPct);
      const addAcc = isDark
        ? parseHexColor(t.success)
        : mixRgb(parseHexColor(t.success), textRgb, 82);
      const delAcc = mixRgb(
        parseHexColor(t.danger),
        textRgb,
        isDark ? 82 : 84,
      );

      expect(contrastRatio(textRgb, addBg), `${theme.id} text/addBg`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(textRgb, delBg), `${theme.id} text/delBg`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(addAcc, addBg), `${theme.id} addAcc/addBg`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(delAcc, delBg), `${theme.id} delAcc/delBg`).toBeGreaterThanOrEqual(4.5);
      expect(colorDistance(addBg, delBg), `${theme.id} dist(add,del)`).toBeGreaterThanOrEqual(16);
      expect(colorDistance(addBg, surfRgb), `${theme.id} dist(add,surf)`).toBeGreaterThanOrEqual(10);
      expect(colorDistance(delBg, surfRgb), `${theme.id} dist(del,surf)`).toBeGreaterThanOrEqual(10);
    }
  });
});

describe("3. <ThemePickerSection /> Dropdown, Search, Keyboard & Live Switch Preview", () => {
  it("renders accessible combobox grouped by dark/light, live-previews on hover/keyboard, stops Escape propagation, and applies on select", async () => {
    const user = userEvent.setup();
    const onSelectTheme = vi.fn();
    const onToggleMode = vi.fn();
    const onResetTheme = vi.fn();
    const parentKeyDown = vi.fn();

    render(
      <div onKeyDown={parentKeyDown}>
        <ThemePickerSection
          studioThemeId="studio-quiet-dark"
          onSelectTheme={onSelectTheme}
          onToggleMode={onToggleMode}
          onResetTheme={onResetTheme}
        />
      </div>,
    );

    const trigger = screen.getByTestId("settings-theme-select");
    expect(trigger).toHaveAttribute("role", "combobox");
    expect(trigger).toHaveAttribute("data-value", "studio-quiet-dark");

    // Live preview card renders directly below with scoped CSS variables
    const stage = screen.getByTestId("settings-theme-preview-stage");
    expect(stage).toHaveAttribute("data-preview-theme-id", "studio-quiet-dark");
    expect(stage.style.getPropertyValue("--gs-bg")).toBe("#141517");

    // Reset button is disabled when default theme is already active
    expect(screen.getByTestId("settings-theme-reset-button")).toBeDisabled();

    // Open dropdown -> shows Dark & Light groups
    await user.click(trigger);
    const listbox = await screen.findByTestId("settings-theme-listbox");
    expect(within(listbox).getByRole("group", { name: "深色主题" })).toBeInTheDocument();
    expect(within(listbox).getByRole("group", { name: "浅色主题" })).toBeInTheDocument();

    // Hovering Tokyo Night updates live preview without committing onSelectTheme yet
    const tokyoOption = within(listbox).getByTestId("settings-theme-option-tokyo-night");
    fireEvent.mouseEnter(tokyoOption);
    expect(stage).toHaveAttribute("data-preview-theme-id", "tokyo-night");
    expect(stage.style.getPropertyValue("--gs-bg")).toBe("#1a1b26");
    expect(screen.getByTestId("settings-theme-preview-status")).toHaveTextContent(
      "预览中",
    );
    expect(onSelectTheme).not.toHaveBeenCalled();

    // Escape closes dropdown, stops bubbling, and restores preview to active theme
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("settings-theme-listbox")).toBeNull();
    expect(parentKeyDown).not.toHaveBeenCalled();
    expect(stage).toHaveAttribute("data-preview-theme-id", "studio-quiet-dark");

    // Search filters themes and Enter applies highlighted result
    await user.click(trigger);
    const searchInput = await screen.findByTestId("settings-theme-search");
    await user.type(searchInput, "Catppuccin Latte");
    const filteredList = screen.getByTestId("settings-theme-listbox");
    expect(within(filteredList).queryByTestId("settings-theme-option-tokyo-night")).toBeNull();
    expect(within(filteredList).getByTestId("settings-theme-option-catppuccin-latte")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Enter" });

    expect(onSelectTheme).toHaveBeenCalledWith("catppuccin-latte");
    expect(screen.queryByTestId("settings-theme-listbox")).toBeNull();
  });
});

describe("4. Flat / No-Box UI & Visual Polish Regression Guards", () => {
  it("keeps shell card, topbar, right dock, tab bar, sidebar divider, cards, and badges borderless at rest with ultra-subtle border tokens", () => {
    const indexCss = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");
    const darkBlock = extractCssBlock(indexCss, 'html[data-theme="dark"]');
    const lightBlock = extractCssBlock(indexCss, 'html[data-theme="light"]');

    for (const [name, blk] of [
      ["dark", darkBlock],
      ["light", lightBlock],
    ] as const) {
      const m = /--gs-border:\s*(rgba\([^)]+\));/.exec(blk);
      expect(m, `${name} --gs-border should use subtle rgba`).toBeTruthy();
      expect(extractAlpha(m![1]!), `${name} --gs-border alpha`).toBeLessThanOrEqual(0.09);
    }

    expect(extractCssBlock(indexCss, ".gs-sidebar-divider")).toContain(
      "background-color: transparent;",
    );
    expect(extractCssBlock(indexCss, ".gs-shell-card")).toContain("border: none;");
    expect(extractCssBlock(indexCss, ".gs-card")).toContain("border-color: transparent;");
    expect(extractCssBlock(indexCss, ".gs-starter-card")).toContain(
      "border: 1px solid transparent;",
    );
    expect(extractCssBlock(indexCss, ".gs-badge-neutral")).toContain(
      "border-color: transparent;",
    );
    expect(extractCssBlock(indexCss, ".gs-btn-ghost")).toContain(
      "border-color: transparent;",
    );
    expect(extractCssBlock(indexCss, ".gs-settings-list")).toContain("border: none;");

    const appShell = fs.readFileSync(
      path.join(WEB_ROOT, "src/components/AppShell.tsx"),
      "utf8",
    );
    expect(appShell).not.toContain('lg:border lg:border-[var(--gs-border)]"');
    const topbarIdx = appShell.indexOf("gs-topbar gs-chrome");
    expect(appShell.slice(topbarIdx, topbarIdx + 180)).not.toContain("border-b");

    const rightDock = fs.readFileSync(
      path.join(WEB_ROOT, "src/components/right-dock/RightDockHost.tsx"),
      "utf8",
    );
    expect(rightDock).not.toContain("lg:border lg:border-[var(--gs-border)]");
    expect(rightDock).not.toContain("lg:min-w-[var(--gs-right-panel-w)]");
    const tabBarIdx = rightDock.indexOf('data-testid="right-dock-tab-bar"');
    expect(rightDock.slice(tabBarIdx, tabBarIdx + 220)).not.toContain("border-b");
  });

  it("enforces all logged visual polish fixes (neutral connectors badges, hidden desktop UNITY pill, dropdown sizing, nowrap WebGL Sandbox, flat lazy fallback)", () => {
    const connectors = fs.readFileSync(
      path.join(WEB_ROOT, "src/components/right-dock/ConnectorsRightDockPane.tsx"),
      "utf8",
    );
    expect(connectors).not.toContain("gs-badge-success");

    const preview = fs.readFileSync(
      path.join(WEB_ROOT, "src/components/ProjectPreviewView.tsx"),
      "utf8",
    );
    expect(preview).not.toContain("lg:hidden gs-badge gs-badge-neutral");
    expect(preview).toContain("w-[360px]");
    expect(preview).toContain("max-h-[min(540px,calc(100vh-148px))]");

    const unityPlugin = fs.readFileSync(
      path.join(WEB_ROOT, "src/lib/plugins/builtin/UnityGamePreviewPlugin.tsx"),
      "utf8",
    );
    expect(unityPlugin).not.toContain("WebGL Sandbox");
    expect(unityPlugin).not.toContain("gs-terminal-header");
    for (const testId of [
      "unity-mode-editor-play",
      "unity-mode-packaged",
      "unity-mode-webgl",
    ]) {
      const idx = unityPlugin.indexOf(testId);
      expect(idx).toBeGreaterThan(-1);
      expect(unityPlugin.slice(Math.max(0, idx - 120), idx + 560)).toContain(
        "whitespace-nowrap",
      );
    }

    const lazyRetry = fs.readFileSync(
      path.join(WEB_ROOT, "src/lib/lazy-with-retry.tsx"),
      "utf8",
    );
    expect(lazyRetry).not.toContain("shadow-lg");
  });
});
