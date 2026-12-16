import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { STUDIO_PALETTES, type StudioPaletteId } from "../src/lib/palettes";
import {
  clampRightPanelWidth,
  DEFAULT_RIGHT_PANEL_WIDTH,
  MAX_RIGHT_PANEL_WIDTH,
  MIN_RIGHT_PANEL_WIDTH,
} from "../src/lib/store";
import {
  applyStudioThemeAttributes,
  getCalloutClass,
  getStatusBadgeClass,
  getStatusDotClass,
  getStatusTextClass,
  resolveStudioPalette,
  resolveStudioTheme,
  type StatusTone,
} from "../src/lib/theme-tokens";
import { priorityBadgeClass, taskStatusBadgeClass } from "../src/lib/format";
import { getWorkerJobStatusMeta } from "../src/lib/dispatch-turn-status";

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

  it("clamps right panel width strictly to [340, 680] and falls back safely on NaN/Infinity", () => {
    expect(MIN_RIGHT_PANEL_WIDTH).toBe(340);
    expect(MAX_RIGHT_PANEL_WIDTH).toBe(680);
    expect(DEFAULT_RIGHT_PANEL_WIDTH).toBe(420);

    expect(clampRightPanelWidth(420)).toBe(420);
    expect(clampRightPanelWidth(200)).toBe(340);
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

    for (const p of STUDIO_PALETTES) {
      expect(resolveStudioPalette(p.id)).toBe(p.id);
    }
    expect(resolveStudioPalette("unknown-palette")).toBe("neutral");
    expect(resolveStudioPalette(undefined)).toBe("neutral");

    applyStudioThemeAttributes(document.documentElement, "dark", "slate");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.dataset.palette).toBe("slate");
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    applyStudioThemeAttributes(document.documentElement, "light", "warm");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.dataset.palette).toBe("warm");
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

  it("ensures all 6 palettes x 2 themes define full surface/composer/ring tokens and meet WCAG contrast ratios", () => {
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

    const palettes: StudioPaletteId[] = [
      "neutral",
      "warm",
      "obsidian",
      "slate",
      "sage",
      "amber",
    ];

    for (const palette of palettes) {
      for (const theme of ["light", "dark"] as const) {
        const base = theme === "light" ? baseLight : baseDark;
        const paletteBlock =
          palette === "neutral"
            ? {}
            : extractCssVars(
                extractCssBlock(
                  indexCss,
                  `html[data-palette="${palette}"][data-theme="${theme}"]`,
                ),
              );
        const merged = { ...base, ...paletteBlock };

        for (const v of requiredPaletteVars) {
          expect(
            merged[v],
            `${palette}/${theme} should define ${v}`,
          ).toBeTruthy();
        }

        // Every non-neutral palette should explicitly harmonize composer & ring
        if (palette !== "neutral") {
          expect(
            paletteBlock["--gs-composer"],
            `${palette}/${theme} should override --gs-composer`,
          ).toBeTruthy();
          expect(
            paletteBlock["--gs-ring"],
            `${palette}/${theme} should override --gs-ring`,
          ).toBeTruthy();
        }

        // Contrast verification on hex colors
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
          `${palette}/${theme} --gs-text vs --gs-bg contrast`,
        ).toBeGreaterThanOrEqual(7.0);
        expect(
          textVsSurface,
          `${palette}/${theme} --gs-text vs --gs-surface contrast`,
        ).toBeGreaterThanOrEqual(7.0);
        expect(
          secondaryVsSurface,
          `${palette}/${theme} --gs-text-secondary vs --gs-surface contrast`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          mutedVsSurface,
          `${palette}/${theme} --gs-text-muted vs --gs-surface contrast`,
        ).toBeGreaterThanOrEqual(3.8);
        expect(
          accentFgVsAccent,
          `${palette}/${theme} --gs-accent-fg vs --gs-accent contrast`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("eliminates discordant hardcoded Tailwind slate/indigo/cyan/low-contrast status colors from polished core components", () => {
    const coreFiles = [
      "src/components/AppShell.tsx",
      "src/components/ProjectDispatcherChatView.tsx",
      "src/components/ExecutionInspectorDrawer.tsx",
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
      "src/components/MobileGlobalHomeView.tsx",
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
