import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import {
  DEFAULT_DARK_THEME_ID,
  DEFAULT_LIGHT_THEME_ID,
  getStudioTheme,
  STUDIO_THEMES,
} from "../src/lib/themes";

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

  it("renders brand mark emblem in v3/v2 shell and tactile switches in StudioSettingsView while keeping hard constraints", () => {
    const appShellSrc = [
      fs.readFileSync(path.join(COMPONENTS_DIR, "AppShell.tsx"), "utf8"),
      fs.readFileSync(path.join(COMPONENTS_DIR, "v3/shell/PrimaryIconRail.tsx"), "utf8"),
      fs.readFileSync(path.join(COMPONENTS_DIR, "v3/shell/Col2DomainHost.tsx"), "utf8"),
      fs.readFileSync(path.join(COMPONENTS_DIR, "v3/shell/AppShellCard.tsx"), "utf8"),
    ].join("\n");
    expect(appShellSrc).toContain("gs-brand-mark");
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
