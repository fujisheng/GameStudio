import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { TaskReportDiffHunk } from "@gamestudio/protocol";
import { STUDIO_PALETTES, type StudioPaletteId } from "../src/lib/palettes";
import {
  executionDrawerReducer,
  INITIAL_EXECUTION_DRAWER_STATE,
} from "../src/lib/execution-drawer-state";
import {
  formatDiffByteSize,
  getDiffFileStatusMeta,
  mergeDiffHunkPages,
  reconcileReportChangedFiles,
  splitDiffFilePath,
} from "../src/lib/report-diff-utils";

const WEB_ROOT = path.resolve(__dirname, "..");

function parseHex(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const [rl, gl, bl] = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * rl! + 0.7152 * gl! + 0.0722 * bl!;
}

function contrastRatio(
  rgbA: [number, number, number],
  rgbB: [number, number, number],
): number {
  const l1 = relativeLuminance(rgbA);
  const l2 = relativeLuminance(rgbB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function colorDistance(
  a: [number, number, number],
  b: [number, number, number],
): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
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

function resolveCssColor(
  expr: string,
  vars: Record<string, string>,
  depth = 0,
): [number, number, number] {
  if (depth > 8) {
    throw new Error(`Exceeded var resolution depth for ${expr}`);
  }
  const trimmed = expr.trim();
  if (/^#[0-9a-f]{3,6}$/i.test(trimmed)) {
    return parseHex(trimmed);
  }
  const varMatch = /^var\(\s*(--gs-[a-z0-9-]+)\s*\)$/i.exec(trimmed);
  if (varMatch) {
    const target = vars[varMatch[1]!];
    if (!target) {
      throw new Error(`Missing CSS variable ${varMatch[1]}`);
    }
    return resolveCssColor(target, vars, depth + 1);
  }
  const mixMatch =
    /^color-mix\(\s*in\s+srgb\s*,\s*(.+?)\s+(\d+(?:\.\d+)?)%\s*,\s*(.+)\s*\)$/i.exec(
      trimmed,
    );
  if (mixMatch) {
    const pct = Number(mixMatch[2]) / 100;
    const c1 = resolveCssColor(mixMatch[1]!, vars, depth + 1);
    const c2 = resolveCssColor(mixMatch[3]!, vars, depth + 1);
    return [
      Math.round(c1[0] * pct + c2[0] * (1 - pct)),
      Math.round(c1[1] * pct + c2[1] * (1 - pct)),
      Math.round(c1[2] * pct + c2[2] * (1 - pct)),
    ];
  }
  throw new Error(`Unsupported color expression in test resolver: ${trimmed}`);
}

describe("Task report diff utils & drawer state", () => {
  it("reconciles report changedFiles with git manifest without duplicates and preserves rename arrow strings", () => {
    const merged = reconcileReportChangedFiles(
      [
        "apps/web/src/App.tsx",
        "src/old.ts -> src/new.ts",
        "docs/notes/unchanged.md",
      ],
      {
        taskId: "tkt-1",
        projectId: "proj-1",
        sourceKind: "merge_commit",
        baseRef: "a1",
        headRef: "b2",
        branchName: "gs/ticket/tkt-1",
        mergeCommitSha: "b2",
        totals: { files: 4, additions: 20, deletions: 5 },
        files: [
          {
            path: "apps/web/src/App.tsx",
            status: "modified",
            additions: 12,
            deletions: 3,
            isBinary: false,
            isImage: false,
            inReport: true,
            inGit: true,
          },
          {
            path: "src/new.ts",
            oldPath: "src/old.ts",
            status: "renamed",
            additions: 5,
            deletions: 2,
            isBinary: false,
            isImage: false,
            similarity: 90,
            inReport: true,
            inGit: true,
          },
          {
            path: "apps/web/src/extra.ts",
            status: "added",
            additions: 3,
            deletions: 0,
            isBinary: false,
            isImage: false,
            inReport: false,
            inGit: true,
          },
        ],
      },
    );

    expect(merged.map((f) => f.path)).toEqual([
      "apps/web/src/App.tsx",
      "src/new.ts",
      "docs/notes/unchanged.md",
      "apps/web/src/extra.ts",
    ]);
    expect(merged[1]?.oldPath).toBe("src/old.ts");
    expect(merged[2]?.status).toBe("unchanged");
    expect(merged[2]?.inReport).toBe(true);
    expect(merged[2]?.inGit).toBe(false);

    // Fallback when manifest is null
    const fallback = reconcileReportChangedFiles(
      ["assets/hero.png", "./src/index.ts"],
      null,
    );
    expect(fallback).toHaveLength(2);
    expect(fallback[0]?.isImage).toBe(true);
    expect(fallback[1]?.path).toBe("src/index.ts");
  });

  it("merges paginated diff hunks seamlessly across contiguous headers", () => {
    const page1: TaskReportDiffHunk[] = [
      {
        header: "@@ -1,4 +1,4 @@",
        oldStart: 1,
        oldCount: 4,
        newStart: 1,
        newCount: 4,
        lines: [
          { type: "context", oldLine: 1, newLine: 1, content: "a" },
          { type: "add", oldLine: null, newLine: 2, content: "b" },
        ],
      },
    ];
    const page2: TaskReportDiffHunk[] = [
      {
        header: "@@ -1,4 +1,4 @@",
        oldStart: 1,
        oldCount: 4,
        newStart: 1,
        newCount: 4,
        lines: [{ type: "delete", oldLine: 2, newLine: null, content: "old" }],
      },
      {
        header: "@@ -20,2 +20,3 @@",
        oldStart: 20,
        oldCount: 2,
        newStart: 20,
        newCount: 3,
        lines: [{ type: "add", oldLine: null, newLine: 20, content: "c" }],
      },
    ];

    const combined = mergeDiffHunkPages(page1, page2);
    expect(combined).toHaveLength(2);
    expect(combined[0]?.lines).toHaveLength(3);
    expect(combined[1]?.header).toBe("@@ -20,2 +20,3 @@");
  });

  it("splits file paths, formats byte sizes, and resolves status badge tokens", () => {
    expect(splitDiffFilePath("apps/web/src/App.tsx")).toEqual({
      dir: "apps/web/src",
      name: "App.tsx",
    });
    expect(splitDiffFilePath("README.md")).toEqual({
      dir: "",
      name: "README.md",
    });
    expect(formatDiffByteSize(512)).toBe("512 B");
    expect(formatDiffByteSize(2048)).toBe("2.0 KB");
    expect(formatDiffByteSize(2 * 1024 * 1024)).toBe("2.00 MB");

    expect(getDiffFileStatusMeta("added").badgeClass).toContain("gs-badge-neutral");
    expect(getDiffFileStatusMeta("modified").badgeClass).toContain("gs-badge-neutral");
    expect(getDiffFileStatusMeta("deleted").badgeClass).toContain("gs-badge-neutral");
    expect(getDiffFileStatusMeta("renamed").badgeClass).toContain("gs-badge-neutral");
    expect(getDiffFileStatusMeta("unchanged").badgeClass).toContain("gs-badge-neutral");
  });

  it("manages selectedDiffFilePath cleanly in executionDrawerReducer without breaking existing strict equality invariants", () => {
    const s1 = executionDrawerReducer(INITIAL_EXECUTION_DRAWER_STATE, {
      type: "open",
      tab: "report",
      jobId: "job-1",
      projectId: "proj-1",
      scope: "project",
      diffFilePath: "src/App.tsx",
    });
    expect(s1.open).toBe(true);
    expect(s1.tab).toBe("report");
    expect(s1.selectedDiffFilePath).toBe("src/App.tsx");

    // Clicking the same file is referentially idempotent
    const s2 = executionDrawerReducer(s1, {
      type: "open",
      tab: "report",
      jobId: "job-1",
      projectId: "proj-1",
      scope: "project",
      diffFilePath: "src/App.tsx",
    });
    expect(s2).toBe(s1);

    // Switching to another file updates selectedDiffFilePath while keeping drawer open
    const s3 = executionDrawerReducer(s2, {
      type: "open",
      tab: "report",
      jobId: "job-1",
      projectId: "proj-1",
      scope: "project",
      diffFilePath: "src/index.css",
    });
    expect(s3.open).toBe(true);
    expect(s3.selectedDiffFilePath).toBe("src/index.css");

    // Opening another tab without diffFilePath clears & omits selectedDiffFilePath
    const s4 = executionDrawerReducer(s3, {
      type: "open",
      tab: "trace",
      jobId: null,
      capsuleMessageId: "m-cap-1",
    });
    expect("selectedDiffFilePath" in s4).toBe(false);

    // Toggle closes unconditionally in 1 action from diff view
    const s5 = executionDrawerReducer(s3, { type: "toggle" });
    expect(s5.open).toBe(false);
  });

  it("defines --gs-diff-* tokens in index.css with WCAG AA contrast and distinct add/del hues across all 6 palettes x 2 themes", () => {
    const indexCss = fs.readFileSync(
      path.join(WEB_ROOT, "src/index.css"),
      "utf8",
    );
    const baseLight = extractCssVars(
      extractCssBlock(indexCss, 'html[data-theme="light"]'),
    );
    const baseDark = extractCssVars(
      extractCssBlock(indexCss, 'html[data-theme="dark"]'),
    );

    const requiredDiffTokens = [
      "--gs-diff-bg",
      "--gs-diff-gutter-bg",
      "--gs-diff-hunk-bg",
      "--gs-diff-add-bg",
      "--gs-diff-add-gutter-bg",
      "--gs-diff-add-accent",
      "--gs-diff-del-bg",
      "--gs-diff-del-gutter-bg",
      "--gs-diff-del-accent",
    ];

    for (const palette of STUDIO_PALETTES.map((p) => p.id) as StudioPaletteId[]) {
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

        for (const tok of requiredDiffTokens) {
          expect(
            merged[tok],
            `${palette}/${theme} should define ${tok}`,
          ).toBeTruthy();
        }

        const textRgb = resolveCssColor(merged["--gs-text"]!, merged);
        const surfaceRgb = resolveCssColor(merged["--gs-diff-bg"]!, merged);
        const addBgRgb = resolveCssColor(merged["--gs-diff-add-bg"]!, merged);
        const delBgRgb = resolveCssColor(merged["--gs-diff-del-bg"]!, merged);
        const addAccentRgb = resolveCssColor(
          merged["--gs-diff-add-accent"]!,
          merged,
        );
        const delAccentRgb = resolveCssColor(
          merged["--gs-diff-del-accent"]!,
          merged,
        );

        expect(
          contrastRatio(textRgb, addBgRgb),
          `${palette}/${theme} text vs add-bg contrast`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(textRgb, delBgRgb),
          `${palette}/${theme} text vs del-bg contrast`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(addAccentRgb, addBgRgb),
          `${palette}/${theme} add-accent vs add-bg contrast`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(delAccentRgb, delBgRgb),
          `${palette}/${theme} del-accent vs del-bg contrast`,
        ).toBeGreaterThanOrEqual(4.5);

        expect(
          colorDistance(addBgRgb, delBgRgb),
          `${palette}/${theme} add-bg vs del-bg distinction`,
        ).toBeGreaterThanOrEqual(16);
        expect(
          colorDistance(addBgRgb, surfaceRgb),
          `${palette}/${theme} add-bg vs surface distinction`,
        ).toBeGreaterThanOrEqual(10);
        expect(
          colorDistance(delBgRgb, surfaceRgb),
          `${palette}/${theme} del-bg vs surface distinction`,
        ).toBeGreaterThanOrEqual(10);
      }
    }
  });
});
