import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const WEB_ROOT = path.resolve(__dirname, "..");
const SRC_ROOT = path.join(WEB_ROOT, "src");
const STYLES_ROOT = path.join(SRC_ROOT, "styles");

function walkCssFiles(dir: string, out: string[] = []): string[] {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkCssFiles(full, out);
    else if (ent.name.endsWith(".css")) out.push(full);
  }
  return out;
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function readRel(rel: string): string {
  return fs.readFileSync(path.join(SRC_ROOT, rel), "utf8");
}

function getAllCssEntries(): Array<{ rel: string; raw: string; stripped: string }> {
  const files = [path.join(SRC_ROOT, "index.css"), ...walkCssFiles(STYLES_ROOT).sort()];
  return files.map((full) => {
    const raw = fs.readFileSync(full, "utf8");
    return {
      rel: path.relative(SRC_ROOT, full).replaceAll(path.sep, "/"),
      raw,
      stripped: stripComments(raw),
    };
  });
}

function hasClassSelector(css: string, cls: string): boolean {
  const escaped = cls.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`\\.${escaped}(?![a-zA-Z0-9_-])`);
  return re.test(css);
}

const EXPECTED_Z_TOKENS: ReadonlyArray<readonly [string, string]> = [
  ["--gs-z-base", "1"],
  ["--gs-z-sticky", "2"],
  ["--gs-z-scroll-fade", "6"],
  ["--gs-z-raised", "10"],
  ["--gs-z-handle", "20"],
  ["--gs-z-minimap", "25"],
  ["--gs-z-header", "30"],
  ["--gs-z-overlay", "42"],
  ["--gs-z-scrim", "44"],
  ["--gs-z-tabbar", "46"],
  ["--gs-z-dropdown", "50"],
  ["--gs-z-drawer", "55"],
  ["--gs-z-modal", "60"],
  ["--gs-z-toast", "60"],
  ["--gs-z-sheet-menu", "62"],
  ["--gs-z-popover", "88"],
  ["--gs-z-popover-top", "90"],
  ["--gs-z-popover-max", "95"],
  ["--gs-z-lightbox", "100"],
];

const DELETED_DEAD_CLASSES: readonly string[] = [
  // W1-2 orphan-cleanup leftovers (6 of 7 groups; .gs-v3-titlebar remains test-locked)
  "gs-v3-titlebar-nodrag",
  "gs-comm-sidebar",
  "gs-v3-mobile-mode-switcher-wrap",
  "gs-v3-wiki-filter-popover",
  "gs-p5-discussions-grid",
  "gs-project-needs-you-strip",
  "gs-project-needs-you-bar",
  "gs-project-needs-you-list",
  // Retired component dead selectors
  "gs-board-card",
  "gs-board-card-stale",
  "gs-board-header",
  "gs-board-lane",
  "gs-board-lane-done",
  "gs-board-lane-accent",
  "gs-desktop-sidebar-inner",
  "gs-v3-utility-rail",
  "gs-v2-tools-bar",
  "gs-v2-digest-bar",
  "gs-v2-digest-decision-chip",
  "gs-v2-supervisor-header",
  "gs-v2-sidebar",
  "gs-v2-sb-item",
  "gs-v2-chip",
  "gs-v2-team-tabs",
  "gs-v2-preview-ctrl-btn",
  "gs-v5-docs-dir-btn",
  "gs-v5-docs-report-row",
  "gs-v2-inbox-seg",
  "gs-model-matrix-row",
  "gs-inspector-pill-strip",
  "gs-ring-hairline-page",
  "gs-v3-compare-bar",
  "gs-v3-compare-bar-accent",
  "gs-work-col2-focus-btn",
];

describe("Wave 4-1 CSS hygiene guardrails", () => {
  it("defines the complete monotonic --gs-z-* semantic z-index scale in multica-tokens.css", () => {
    const tokensCss = stripComments(readRel("styles/multica-tokens.css"));
    let prev = 0;
    for (const [token, value] of EXPECTED_Z_TOKENS) {
      const re = new RegExp(`${token}\\s*:\\s*${value}\\s*;`);
      expect(tokensCss, `multica-tokens.css must define ${token}: ${value};`).toMatch(re);
      const numeric = Number(value);
      expect(numeric).toBeGreaterThanOrEqual(prev);
      prev = numeric;
    }
  });

  it("uses only var(--gs-z-*) for all z-index declarations and eliminates z-index: 60 !important", () => {
    const violations: string[] = [];
    for (const file of getAllCssEntries()) {
      expect(file.stripped, `${file.rel} must not contain z-index: 60 !important`).not.toMatch(
        /z-index\s*:\s*60\s*!important/i,
      );
      const matches = file.stripped.matchAll(/z-index\s*:\s*([^;}\n]+)/g);
      for (const match of matches) {
        const val = match[1]?.trim() ?? "";
        if (!/^var\(--gs-z-[a-z0-9-]+\)$/.test(val)) {
          violations.push(`${file.rel}: z-index: ${val}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("prevents regression of deleted dead CSS classes across all stylesheets", () => {
    const regressions: string[] = [];
    for (const file of getAllCssEntries()) {
      for (const cls of DELETED_DEAD_CLASSES) {
        if (hasClassSelector(file.stripped, cls)) {
          regressions.push(`${file.rel}: .${cls}`);
        }
      }
    }
    expect(regressions).toEqual([]);
  });

  it("keeps auto-hide-scrollbars.css consolidated, dead-exclusion-free, and 1fe9316-safe", () => {
    const css = stripComments(readRel("styles/v3/auto-hide-scrollbars.css"));
    for (const dead of [".gs-inspector-pill-strip", ".gs-v2-team-tabs", ".gs-v2-page-tabs"]) {
      expect(css, `dead exclusion class ${dead} must stay removed`).not.toContain(dead);
    }
    const exclusionCount = (css.match(/:not\(\[data-gs-embedded-scroll-viewport\]\)/g) ?? []).length;
    expect(exclusionCount).toBeLessThanOrEqual(2);
    expect(css).toContain("width: 5px;");
    expect(css).toContain("height: 5px;");
    expect(css).toContain('[data-gs-scrolling="true"]');
    expect(css).not.toMatch(/\boverflow(?:-[xy])?\s*:/);
  });

  it("consolidates desktop topbar drag selectors in layout-3plus1.css", () => {
    const css = stripComments(readRel("styles/layout-3plus1.css"));
    const mediaIdx = css.indexOf("@media (min-width: 1024px)");
    expect(mediaIdx).toBeGreaterThan(-1);
    const desktopBlock = css.slice(mediaIdx);
    const masterHeaderCount = (desktopBlock.match(/\.gs-v5-master-header\b/g) ?? []).length;
    expect(masterHeaderCount).toBe(1);
    for (const dead of [".gs-v3-titlebar-nodrag", ".gs-panel-resize-handle", ".gs-v2-proj-menu-pop"]) {
      expect(desktopBlock, `dead selector ${dead} must stay removed`).not.toContain(dead);
    }
  });

  it("keeps !important usage reduced and preserves prefers-reduced-motion safeguards", () => {
    const zeroImportantFiles = [
      "styles/work-detail-v5.css",
      "styles/v3/board.css",
      "styles/v3/settings.css",
      "styles/v3/settings-global-v2.css",
      "styles/layout-3plus1.css",
      "styles/v3/shell.css",
    ];
    for (const rel of zeroImportantFiles) {
      const stripped = stripComments(readRel(rel));
      const count = (stripped.match(/!important/g) ?? []).length;
      expect(count, `${rel} should have 0 !important`).toBe(0);
    }

    const totalImportant = getAllCssEntries().reduce(
      (sum, file) => sum + (file.stripped.match(/!important/g) ?? []).length,
      0,
    );
    expect(totalImportant).toBeLessThanOrEqual(46);

    expect(readRel("index.css")).toContain("@media (prefers-reduced-motion: reduce)");
    expect(readRel("styles/message-feedback.css")).toContain("@media (prefers-reduced-motion: reduce)");
  });

  it("preserves all 38 @fontsource imports in styles/fonts.css", () => {
    const fontsCss = readRel("styles/fonts.css");
    const packages = new Set(
      Array.from(fontsCss.matchAll(/url\(["'](@fontsource(?:-variable)?\/[^/"']+)/g), (m) => m[1]),
    );
    expect(packages.size).toBe(38);
  });
});
