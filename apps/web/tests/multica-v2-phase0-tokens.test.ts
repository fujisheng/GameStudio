import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_DARK_THEME_ID,
  DEFAULT_LIGHT_THEME_ID,
  STUDIO_THEMES,
  buildThemeCssVariables,
  getStudioTheme,
} from "../src/lib/themes";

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
    expect(lightBlock).toContain("--status-in-progress: oklch(0.79 0.165 80)");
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
    expect(lightVars["--status-in-progress"]).toBe("oklch(0.79 0.165 80)");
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
