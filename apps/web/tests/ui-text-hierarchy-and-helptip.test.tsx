import fs from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProjectTaskReportsView } from "../src/components/ProjectTaskReportsView";
import { QuickTriageView } from "../src/components/QuickTriageView";
import { StudioSettingsView } from "../src/components/StudioSettingsView";
import { StudioIcon, STUDIO_ICON_REGISTRY } from "../src/components/icons";
import { StudioHelpTip } from "../src/components/ui/StudioHelpTip";
import { api } from "../src/lib/api";
import { computeHelpTipPosition } from "../src/lib/help-tip";
import { StudioProvider } from "../src/lib/store";
import { resolveTextHierarchyClass } from "../src/lib/theme-tokens";
import { UI_HELP_COPY } from "../src/lib/ui-help-copy";
import type { StudioPaletteId } from "../src/lib/palettes";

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
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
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
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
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

describe("1. help-circle Studio Craft Icon & Help Copy Dictionary", () => {
  it("registers bespoke help-circle Studio Craft icon with viewBox 0 0 256 256 and zero hex colors", () => {
    const entry = STUDIO_ICON_REGISTRY["help-circle"];
    expect(entry).toBeDefined();
    expect(entry.source).toBe("studio-craft");

    const { container } = render(
      <StudioIcon name={"help-circle" as keyof typeof STUDIO_ICON_REGISTRY} size="sm" />,
    );
    const svg = container.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("viewBox")).toBe("0 0 256 256");
    expect(container.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,6}/);
  });

  it("provides accurate, concise UI help entries for core complex GameStudio concepts", () => {
    const requiredKeys = [
      "acp",
      "worktree",
      "trustMode",
      "autoMerge",
      "quotaFailover",
      "crossCliCollab",
      "fastPath",
      "evolutionMode",
      "threeLedgers",
      "wikiAdmission",
      "fiveDimReport",
      "deterministicGate",
      "structureStrategy",
      "workerLiveSession",
      "lanDevices",
      "externalRelay",
      "subscriptionQuota",
      "staleness",
      "triage",
    ] as const;

    for (const key of requiredKeys) {
      const item = UI_HELP_COPY[key];
      expect(item, `Missing UI_HELP_COPY.${key}`).toBeDefined();
      expect(item.body.trim().length).toBeGreaterThanOrEqual(12);
      expect(item.body.trim().length).toBeLessThanOrEqual(140);
    }
  });
});

describe("2. computeHelpTipPosition Viewport Clamping & Smart Flip", () => {
  it("keeps popover inside viewport bounds on both desktop (1360x860) and mobile (390x844)", () => {
    const posRightEdge = computeHelpTipPosition(
      { left: 1320, top: 200, width: 20, height: 20, right: 1340, bottom: 220 },
      { width: 280, height: 92 },
      { width: 1360, height: 860 },
      "bottom",
    );
    expect(posRightEdge.left + 280).toBeLessThanOrEqual(1360 - 10);
    expect(posRightEdge.left).toBeGreaterThanOrEqual(10);
    expect(posRightEdge.top).toBeGreaterThanOrEqual(220);

    const posMobileBottomEdge = computeHelpTipPosition(
      { left: 16, top: 790, width: 22, height: 22, right: 38, bottom: 812 },
      { width: 280, height: 110 },
      { width: 390, height: 844 },
      "bottom",
    );
    expect(posMobileBottomEdge.placement).toBe("top");
    expect(posMobileBottomEdge.top).toBeGreaterThanOrEqual(10);

    const posDesktopRight = computeHelpTipPosition(
      { left: 360, top: 180, width: 16, height: 16, right: 376, bottom: 196 },
      { width: 280, height: 96 },
      { width: 1360, height: 860 },
      "right",
    );
    expect(posDesktopRight.placement).toBe("right");
    expect(posDesktopRight.left).toBeGreaterThanOrEqual(376 + 8);

    const posMobileRightFallback = computeHelpTipPosition(
      { left: 220, top: 180, width: 16, height: 16, right: 236, bottom: 196 },
      { width: 280, height: 96 },
      { width: 390, height: 844 },
      "right",
    );
    expect(posMobileRightFallback.placement).toBe("bottom");
    expect(posMobileBottomEdge.top + 110).toBeLessThanOrEqual(790);
    expect(posMobileBottomEdge.left).toBeGreaterThanOrEqual(10);
    expect(posMobileBottomEdge.left + 280).toBeLessThanOrEqual(390 - 10);
  });
});

describe("3. StudioHelpTip Accessible Hover / Focus / Mobile Tap Interaction", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("mounts popover content ONLY when open (strict DOM cleanliness), and supports hover, focus, tap toggle, outside dismiss & Escape", async () => {
    const user = userEvent.setup();
    const helpBody = "零冲突且 gate.json 验证全绿后自动合入目标分支。";

    render(
      <div>
        <div data-testid="outside-area">外部空白</div>
        <StudioHelpTip
          testId="auto-merge-help"
          title="零冲突自动合入"
          content={helpBody}
        />
      </div>,
    );

    const trigger = screen.getByTestId("auto-merge-help");
    expect(trigger.tagName).toBe("BUTTON");
    expect(trigger.getAttribute("type")).toBe("button");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(trigger.getAttribute("aria-label")).toContain("零冲突自动合入");
    expect(screen.queryByText(helpBody)).toBeNull();

    // Desktop hover opens portal popover
    fireEvent.mouseEnter(trigger);
    const popoverAfterHover = await screen.findByTestId("studio-help-tip-popover");
    expect(popoverAfterHover.className).toContain("gs-help-popover");
    expect(popoverAfterHover.className).toContain("gs-glass-popover");
    expect(within(popoverAfterHover).getByText(helpBody)).toBeInTheDocument();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");

    // Hover leave closes popover cleanly after grace timeout
    fireEvent.mouseLeave(trigger);
    await waitFor(() => {
      expect(screen.queryByText(helpBody)).toBeNull();
    });

    // Keyboard focus opens and Escape closes cleanly
    fireEvent.focus(trigger);
    expect(await screen.findByText(helpBody)).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByText(helpBody)).toBeNull();
    });

    // Mobile/touch click pins popover open, close button or outside pointerdown dismisses it
    await user.click(trigger);
    const pinnedPopover = await screen.findByTestId("studio-help-tip-popover");
    expect(within(pinnedPopover).getByText(helpBody)).toBeInTheDocument();

    fireEvent.pointerDown(screen.getByTestId("outside-area"));
    await waitFor(() => {
      expect(screen.queryByText(helpBody)).toBeNull();
    });

    // Re-open by tap and close via compact close button
    await user.click(trigger);
    const closeBtn = await screen.findByRole("button", { name: /关闭说明/ });
    await user.click(closeBtn);
    await waitFor(() => {
      expect(screen.queryByText(helpBody)).toBeNull();
    });
  });
});

describe("4. Unified 4-Tier White/Gray Text Hierarchy Across 6 Palettes x Light/Dark", () => {
  it("resolves canonical white/gray text hierarchy CSS classes from theme-tokens.ts", () => {
    expect(resolveTextHierarchyClass("strong")).toBe("gs-text-strong");
    expect(resolveTextHierarchyClass("primary")).toBe("gs-text-primary");
    expect(resolveTextHierarchyClass("secondary")).toBe("gs-text-secondary");
    expect(resolveTextHierarchyClass("muted")).toBe("gs-text-muted");
    expect(resolveTextHierarchyClass("subtle")).toBe("gs-text-subtle");
  });

  it("defines monotonic, WCAG-accessible white/gray text tier tokens across all 12 palette x theme pairs", () => {
    const indexCss = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");
    const baseLight = extractCssVars(extractCssBlock(indexCss, 'html[data-theme="light"]'));
    const baseDark = extractCssVars(extractCssBlock(indexCss, 'html[data-theme="dark"]'));

    for (const cls of [
      ".gs-text-strong",
      ".gs-text-primary",
      ".gs-text-secondary",
      ".gs-text-muted",
      ".gs-text-subtle",
    ]) {
      expect(indexCss, `index.css should define ${cls}`).toContain(cls);
    }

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
        const override =
          palette === "neutral"
            ? {}
            : extractCssVars(
                extractCssBlock(
                  indexCss,
                  `html[data-palette="${palette}"][data-theme="${theme}"]`,
                ),
              );
        const merged = { ...base, ...override };

        expect(merged["--gs-text-strong"], `${palette}/${theme} missing --gs-text-strong`).toBeTruthy();
        expect(merged["--gs-text-subtle"], `${palette}/${theme} missing --gs-text-subtle`).toBeTruthy();

        const strongC = contrastRatio(merged["--gs-text-strong"]!, merged["--gs-surface"]!);
        const primaryC = contrastRatio(merged["--gs-text"]!, merged["--gs-surface"]!);
        const secondaryC = contrastRatio(merged["--gs-text-secondary"]!, merged["--gs-surface"]!);
        const mutedC = contrastRatio(merged["--gs-text-muted"]!, merged["--gs-surface"]!);

        expect(strongC, `${palette}/${theme} strong >= primary`).toBeGreaterThanOrEqual(primaryC);
        expect(strongC, `${palette}/${theme} strong >= 8.0`).toBeGreaterThanOrEqual(8.0);
        expect(primaryC, `${palette}/${theme} primary > secondary`).toBeGreaterThan(secondaryC);
        expect(secondaryC, `${palette}/${theme} secondary > muted`).toBeGreaterThan(mutedC);

        const lumStrong = relativeLuminance(merged["--gs-text-strong"]!);
        const lumPrimary = relativeLuminance(merged["--gs-text"]!);
        const lumSecondary = relativeLuminance(merged["--gs-text-secondary"]!);
        const lumMuted = relativeLuminance(merged["--gs-text-muted"]!);
        const lumSubtle = relativeLuminance(merged["--gs-text-subtle"]!);

        if (theme === "dark") {
          expect(lumStrong).toBeGreaterThanOrEqual(lumPrimary);
          expect(lumPrimary).toBeGreaterThan(lumSecondary);
          expect(lumSecondary).toBeGreaterThan(lumMuted);
          expect(lumMuted).toBeGreaterThanOrEqual(lumSubtle);
        } else {
          expect(lumStrong).toBeLessThanOrEqual(lumPrimary);
          expect(lumPrimary).toBeLessThan(lumSecondary);
          expect(lumSecondary).toBeLessThan(lumMuted);
          expect(lumMuted).toBeLessThanOrEqual(lumSubtle);
        }
      }
    }
  });
});

function installCleanStudioFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(
        typeof input === "string" ? input : input.toString(),
        "http://127.0.0.1:3900",
      );
      if (url.pathname === "/api/auth/me") {
        return new Response(
          JSON.stringify({
            user: {
              id: "u-admin",
              username: "admin",
              displayName: "制作人",
              role: "admin",
              isActive: true,
              allProjects: true,
              permissions: [
                "view",
                "discuss",
                "task_manage",
                "project_manage",
                "governance_manage",
                "user_manage",
              ],
              createdAt: 1_765_000_000_000,
            },
            producerMemberId: "m-admin",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.pathname === "/api/projects") {
        return new Response(JSON.stringify({ projects: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.pathname === "/api/dispatch/overview") {
        return new Response(
          JSON.stringify({ projects: [], pendingDecisions: [], pendingEvolutions: [] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.pathname === "/api/inbox") {
        return new Response(JSON.stringify({ blockers: [], gates: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
}

describe("5. Component Integration: Copy Cleanup, De-Boxed Surfaces & Interactive '?' Help Tips", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders '?' help triggers closed by default in StudioSettingsView and opens/dismisses cleanly on hover, click & Escape", async () => {
    const user = userEvent.setup();
    installCleanStudioFetch();

    render(
      <StudioProvider>
        <StudioSettingsView />
      </StudioProvider>,
    );
    const proViewsHelp = await screen.findByTestId("settings-help-pro-views");
    expect(proViewsHelp.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText(UI_HELP_COPY.proViews.body)).toBeNull();

    fireEvent.mouseEnter(proViewsHelp);
    const popover = await screen.findByTestId("studio-help-tip-popover");
    expect(popover.className).toContain("gs-glass-popover");
    expect(within(popover).getByText(UI_HELP_COPY.proViews.body)).toBeInTheDocument();

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByText(UI_HELP_COPY.proViews.body)).toBeNull();
    });

    await user.click(screen.getByTestId("settings-nav-dispatch"));
    const trustHelp = await screen.findByTestId("settings-help-trust-mode");
    await user.click(trustHelp);
    expect(await screen.findByText(UI_HELP_COPY.trustMode.body)).toBeInTheDocument();
  });

  it("replaces verbose explainers with interactive '?' help tips in QuickTriageView", async () => {
    const user = userEvent.setup();
    installCleanStudioFetch();
    render(
      <StudioProvider>
        <div>
          <div data-testid="triage-outside" />
          <QuickTriageView />
        </div>
      </StudioProvider>,
    );

    expect(screen.queryByText(UI_HELP_COPY.triage.body)).toBeNull();
    const triageHelp = screen.getByTestId("triage-help-tip");
    await user.click(triageHelp);
    expect(await screen.findByText(UI_HELP_COPY.triage.body)).toBeInTheDocument();

    fireEvent.pointerDown(screen.getByTestId("triage-outside"));
    await waitFor(() => {
      expect(screen.queryByText(UI_HELP_COPY.triage.body)).toBeNull();
    });
  });

  it("renders de-boxed editorial rollup surfaces and '?' isolation help in ProjectTaskReportsView", async () => {
    const user = userEvent.setup();
    installCleanStudioFetch();
    vi.spyOn(api, "listProjectTaskReports").mockResolvedValue({
      summary: {
        totalTasks: 1,
        completedTasks: 1,
        runningTasks: 0,
        attentionTasks: 0,
        structuredReportsCount: 1,
        synthesizedReportsCount: 0,
        coveragePercent: 100,
        totalDecisionsCount: 1,
        totalTechChoicesCount: 1,
        totalProcessArtifactsCount: 0,
        recentDecisions: [],
        recentTechChoices: [],
        architectureHighlights: [],
      },
      reports: [],
      unlinkedProcessArtifacts: [],
    });

    render(
      <StudioProvider>
        <div>
          <div data-testid="reports-outside" />
          <ProjectTaskReportsView projectId="proj-1" projectName="GameStudio" />
        </div>
      </StudioProvider>,
    );

    const rollupView = await screen.findByTestId("task-reports-rollup-view");
    expect(rollupView.querySelectorAll(".gs-doc-surface").length).toBeGreaterThanOrEqual(4);
    expect(rollupView.querySelectorAll(".gs-wiki-paper").length).toBe(0);

    const rollupHelp = within(rollupView).getByTestId("reports-rollup-help");
    expect(screen.queryByText(UI_HELP_COPY.processArchiveIsolation.body)).toBeNull();

    await user.click(rollupHelp);
    expect(
      await screen.findByText(UI_HELP_COPY.processArchiveIsolation.body),
    ).toBeInTheDocument();

    fireEvent.pointerDown(screen.getByTestId("reports-outside"));
    await waitFor(() => {
      expect(screen.queryByText(UI_HELP_COPY.processArchiveIsolation.body)).toBeNull();
    });
  });
});
