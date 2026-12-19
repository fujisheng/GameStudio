import fs from "node:fs";
import path from "node:path";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Project } from "@gamestudio/protocol";
import {
  StudioIcon,
  STUDIO_ICON_NAMES,
  STUDIO_ICON_REGISTRY,
  ICON_SIZE_PX,
  resolveIconPixelSize,
  resolveIconToneClass,
  resolveIconWeight,
  resolveOpticalStrokeWidth,
  type IconSize,
  type IconTone,
  type StudioIconName,
} from "../src/components/icons";
import { MobileAppHeader } from "../src/components/MobileAppHeader";
import { MobileNavDrawer } from "../src/components/MobileNavDrawer";
import { TurnExecutionStatusCard } from "../src/components/TurnExecutionStatusCard";
import type { DerivedTurnExecutionStatus } from "../src/lib/dispatch-turn-status";

const WEB_ROOT = path.resolve(__dirname, "..");

function makeSampleProject(overrides: Partial<Project> = {}): Project {
  const now = 1_765_000_000_000;
  return {
    id: overrides.id ?? "proj-icon-qa",
    name: overrides.name ?? "GameStudio Demo",
    slug: overrides.slug ?? "gamestudio-demo",
    description: overrides.description ?? "Icon QA test project",
    engineType: overrides.engineType ?? "web",
    priority: overrides.priority ?? 50,
    status: overrides.status ?? "active",
    defaultWorkspaceMode: overrides.defaultWorkspaceMode ?? "shared_locked",
    baseBranch: overrides.baseBranch ?? "main",
    gitRemote: overrides.gitRemote ?? "origin",
    artifactRetentionDays: overrides.artifactRetentionDays ?? 30,
    settings: overrides.settings ?? {},
    createdAt: now,
    updatedAt: now,
  };
}

describe("1. Icon Token Resolution & Optical Stroke Engine", () => {
  it("maps standard icon size tokens to the optical 4/8px grid and falls back safely on invalid numbers", () => {
    expect(ICON_SIZE_PX).toEqual({
      xs: 12,
      sm: 14,
      md: 16,
      lg: 20,
      xl: 24,
      "2xl": 32,
    });

    const sizes: IconSize[] = ["xs", "sm", "md", "lg", "xl", "2xl"];
    for (const s of sizes) {
      expect(resolveIconPixelSize(s)).toBe(ICON_SIZE_PX[s]);
    }

    expect(resolveIconPixelSize(18)).toBe(18);
    expect(resolveIconPixelSize(0)).toBe(ICON_SIZE_PX.sm);
    expect(resolveIconPixelSize(-4)).toBe(ICON_SIZE_PX.sm);
    expect(resolveIconPixelSize(Number.NaN)).toBe(ICON_SIZE_PX.sm);
  });

  it("selects refined optical weights automatically and respects explicit overrides", () => {
    expect(resolveIconWeight(undefined, "xs")).toBe("regular");
    expect(resolveIconWeight(undefined, "sm")).toBe("regular");
    expect(resolveIconWeight(undefined, "md")).toBe("regular");
    expect(resolveIconWeight(undefined, "lg")).toBe("regular");
    expect(resolveIconWeight(undefined, "xl")).toBe("duotone");
    expect(resolveIconWeight(undefined, "2xl")).toBe("duotone");
    expect(resolveIconWeight(undefined, 28)).toBe("duotone");

    expect(resolveIconWeight("bold", "sm")).toBe("bold");
    expect(resolveIconWeight("fill", "md")).toBe("fill");
    expect(resolveIconWeight("regular", "xl")).toBe("regular");
  });

  it("scales SVG viewBox stroke width inversely with rendered pixel size to prevent sub-pixel blur", () => {
    expect(typeof resolveOpticalStrokeWidth).toBe("function");

    const sw12 = resolveOpticalStrokeWidth("regular", 12);
    const sw14 = resolveOpticalStrokeWidth("regular", 14);
    const sw16 = resolveOpticalStrokeWidth("regular", 16);
    const sw20 = resolveOpticalStrokeWidth("regular", 20);
    const sw24 = resolveOpticalStrokeWidth("regular", 24);

    expect(sw12).toBeGreaterThan(sw14);
    expect(sw14).toBeGreaterThan(sw16);
    expect(sw16).toBeGreaterThan(sw20);
    expect(sw20).toBeGreaterThanOrEqual(sw24);

    for (const px of [12, 14, 16, 20, 24, 32]) {
      for (const w of ["regular", "duotone"] as const) {
        const sw = resolveOpticalStrokeWidth(w, px);
        const cssStroke = (sw / 256) * px;
        expect(cssStroke, `rendered stroke at ${px}px (${w})`).toBeGreaterThanOrEqual(1.0);
        expect(cssStroke, `rendered stroke at ${px}px (${w})`).toBeLessThanOrEqual(2.2);
      }
    }

    const swThin = resolveOpticalStrokeWidth("thin", 16);
    const swLight = resolveOpticalStrokeWidth("light", 16);
    const swReg = resolveOpticalStrokeWidth("regular", 16);
    const swBold = resolveOpticalStrokeWidth("bold", 16);
    expect(swThin).toBeLessThan(swLight);
    expect(swLight).toBeLessThan(swReg);
    expect(swReg).toBeLessThan(swBold);
  });

  it("maps every semantic IconTone to its corresponding --gs-icon-* CSS utility class", () => {
    const tones: IconTone[] = [
      "inherit",
      "primary",
      "secondary",
      "muted",
      "accent",
      "on-accent",
      "info",
      "success",
      "warning",
      "danger",
    ];

    for (const tone of tones) {
      const cls = resolveIconToneClass(tone);
      expect(cls).toBe(`gs-icon-tone-${tone}`);
    }
  });
});

describe("2. <StudioIcon /> Component Rendering, A11y & Spin Behavior", () => {
  it("renders decorative icons with currentColor, optical sizing, studio-craft metadata, and aria-hidden=true by default", () => {
    const { container } = render(
      <StudioIcon name="refresh" size="md" tone="muted" />,
    );
    const svg = container.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("viewBox")).toBe("0 0 256 256");
    expect(svg?.getAttribute("width")).toBe("16");
    expect(svg?.getAttribute("height")).toBe("16");
    expect(svg?.getAttribute("aria-hidden")).toBe("true");
    expect(svg?.getAttribute("role")).toBeNull();
    expect(svg?.getAttribute("data-studio-icon")).toBe("refresh");
    expect(svg?.getAttribute("data-icon-size")).toBe("md");
    expect(svg?.getAttribute("data-icon-weight")).toBe("regular");
    expect(svg?.getAttribute("data-icon-source")).toBe("studio-craft");
    expect(svg?.getAttribute("data-icon-category")).toBe("action");
    expect(svg?.className.baseVal).toContain("gs-icon");
    expect(svg?.className.baseVal).toContain("gs-icon-tone-muted");
  });

  it("renders accessible icons with role=img and aria-label when label is supplied", () => {
    const { container } = render(
      <StudioIcon name="chat-outline" size="md" label="会话大纲" />,
    );
    const svg = container.querySelector("svg");
    expect(svg?.getAttribute("role")).toBe("img");
    expect(svg?.getAttribute("aria-label")).toBe("会话大纲");
    expect(svg?.getAttribute("aria-hidden")).toBeNull();
  });

  it("applies reduced-motion-aware .gs-icon-spin class when spin=true", () => {
    const { container } = render(
      <StudioIcon name="loader" size="sm" spin />,
    );
    const svg = container.querySelector("svg");
    expect(svg?.className.baseVal).toContain("gs-icon-spin");
    expect(svg?.className.baseVal).not.toContain("animate-spin");
  });
});

describe("3. 100% Bespoke Studio Craft v2 Registry & Geometric Quality Guards", () => {
  it("registers all 115 bespoke studio-craft icons and renders each cleanly in regular and duotone without hardcoded hex colors", () => {
    expect(STUDIO_ICON_NAMES.length).toBeGreaterThanOrEqual(115);

    const validCategories = new Set(["navigation", "action", "status", "domain", "brand"]);

    for (const name of STUDIO_ICON_NAMES) {
      const entry = STUDIO_ICON_REGISTRY[name] as {
        source: string;
        sourceName: string;
        category?: string;
      };
      expect(entry, `registry entry for ${name}`).toBeDefined();
      expect(entry.source, `${name} source`).toBe("studio-craft");
      expect(validCategories.has(entry.category ?? ""), `${name} category`).toBe(true);
      expect(entry.sourceName.length).toBeGreaterThan(0);

      for (const weight of ["regular", "duotone"] as const) {
        const { container, unmount } = render(
          <StudioIcon name={name} size="md" weight={weight} />,
        );
        const svg = container.querySelector("svg");
        expect(svg, `svg for ${name} (${weight})`).not.toBeNull();
        expect(svg?.getAttribute("viewBox")).toBe("0 0 256 256");
        expect(svg?.getAttribute("data-icon-source")).toBe("studio-craft");
        expect(
          svg?.querySelector("path, circle, rect, line, polyline, polygon"),
          `geometric primitive for ${name}`,
        ).not.toBeNull();
        expect(container.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
        unmount();
      }
    }
  });

  it("covers every primary navigation, toolbar action, and inspector semantic icon", () => {
    const requiredNavAndActionIcons: StudioIconName[] = [
      // Navigation & shell
      "message",
      "kanban",
      "file-text",
      "book-open",
      "sliders",
      "gamepad",
      "layers",
      "sparkles",
      "zap",
      "blocks",
      "home",
      "settings",
      "palette",
      "bot",
      "smartphone",
      "user-cog",
      "logout",
      "network",
      "cpu",
      "panel-left-open",
      "panel-left-close",
      "panel-right-open",
      "panel-right-close",
      "brand-mark",
      "chat-outline",
      // Core actions
      "refresh",
      "plus",
      "minus",
      "close",
      "search",
      "check",
      "check-circle",
      "retry",
      "copy",
      "edit",
      "trash",
      "save",
      "download",
      "send",
      "archive",
      "filter",
      "chevron-right",
      "chevron-down",
      "chevron-left",
      "chevrons-up-down",
      "arrow-up",
      "arrow-down",
      "arrow-left",
      "arrow-right",
      "arrow-up-right",
      "loader",
    ];

    for (const name of requiredNavAndActionIcons) {
      expect(STUDIO_ICON_REGISTRY[name], `required icon ${name}`).toBeDefined();
    }
  });

  it("uses minimalist monochrome obsidian/alabaster GameStudio mark in public/icon.svg", () => {
    const publicIcon = fs.readFileSync(
      path.join(WEB_ROOT, "public/icon.svg"),
      "utf8",
    );
    expect(publicIcon).not.toContain("#22d3ee");
    expect(publicIcon).not.toContain("#f59e0b");
    expect(publicIcon).toContain("#f8fafc");
  });
});

describe("4. CSS Icon Design Tokens, Interactive States & Reduced-Motion Rules", () => {
  const indexCss = fs.readFileSync(
    path.join(WEB_ROOT, "src/index.css"),
    "utf8",
  );

  it("declares --gs-icon-* tokens, --gs-icon-duotone-opacity, hover/disabled states, and reduced-motion safeguards", () => {
    for (const token of [
      "--gs-icon-default",
      "--gs-icon-primary",
      "--gs-icon-secondary",
      "--gs-icon-muted",
      "--gs-icon-accent",
      "--gs-icon-on-accent",
      "--gs-icon-info",
      "--gs-icon-success",
      "--gs-icon-warning",
      "--gs-icon-danger",
      "--gs-icon-duotone-opacity",
      "--gs-icon-xs",
      "--gs-icon-sm",
      "--gs-icon-md",
      "--gs-icon-lg",
      "--gs-icon-xl",
      "--gs-icon-2xl",
    ]) {
      expect(indexCss).toContain(token);
    }

    for (const cls of [
      ".gs-icon",
      ".gs-icon-duotone-fill",
      ".gs-icon-spin",
      ".gs-icon-tone-inherit",
      ".gs-icon-tone-primary",
      ".gs-icon-tone-secondary",
      ".gs-icon-tone-muted",
      ".gs-icon-tone-accent",
      ".gs-icon-tone-on-accent",
      ".gs-icon-tone-info",
      ".gs-icon-tone-success",
      ".gs-icon-tone-warning",
      ".gs-icon-tone-danger",
      ".gs-sidebar-leaf:hover .gs-icon-tone-muted",
      ".gs-nav-item:hover .gs-icon-tone-muted",
    ]) {
      expect(indexCss).toContain(cls);
    }

    expect(indexCss).toContain('button:disabled:not([class*="disabled:opacity-"]) .gs-icon');
    expect(indexCss).toMatch(/prefers-reduced-motion:\s*reduce[\s\S]*\.gs-icon-spin/);
    expect(indexCss).toMatch(/data-reduced-motion="true"[\s\S]*\.gs-icon-spin/);
  });
});

describe("5. Mobile Navigation & Action Icon Alignment + A11y Guards", () => {
  it("renders crisp 16px (md) Studio Craft icons for mobile drawer nav & actions and 20px (lg) header triggers with full a11y", () => {
    const project = makeSampleProject();
    render(
      <>
        <MobileAppHeader
          activeTab="chat"
          projectViewMode="chat"
          settingsSection="general"
          projectName={project.name}
          connectionChannel="lan_direct"
          wsStatus="connected"
          triageCount={1}
          activeWorkersCount={0}
          mobileDrawerOpen={false}
          onOpenDrawer={vi.fn()}
          executionDrawerOpen={false}
          onToggleExecutionDrawer={vi.fn()}
          subscriptionUsage={null}
          subscriptionUsageLoading={false}
          subscriptionUsageError={null}
          mobileQuotaPopoverOpen={false}
          onMobileQuotaOpenChange={vi.fn()}
          onRefreshSubscriptionUsage={vi.fn()}
          onOpenSettings={vi.fn()}
          displayName="制作人"
          displayInitial="制"
          username="admin"
          roleLabel="管理员"
          mustChangePassword={false}
          loadingData={false}
          topAccountMenuOpen={false}
          onTopAccountMenuOpenChange={vi.fn()}
          onOpenAccountModal={vi.fn()}
          onRefreshAll={vi.fn()}
          onLogout={vi.fn()}
          onReturnGlobalHome={vi.fn()}
        />
        <MobileNavDrawer
          open={true}
          onClose={vi.fn()}
          activeTab="chat"
          projectViewMode="chat"
          effectiveProjectId={project.id}
          projects={[project]}
          overviewByProjectId={new Map()}
          dagByProject={{}}
          knowledgeCountByProject={{ [project.id]: 4 }}
          triageCount={1}
          connectionLabel="在线"
          canManageProjects={true}
          refreshingRuntime={false}
          isProjectSubviewUnread={() => false}
          markProjectSubviewSeen={vi.fn()}
          onOpenGlobalHome={vi.fn()}
          onSelectProjectChat={vi.fn()}
          onOpenProjectView={vi.fn()}
          onRefreshRuntime={vi.fn()}
          onCreateProject={vi.fn()}
          displayName="制作人"
          displayInitial="制"
          username="admin"
          roleLabel="管理员"
          mustChangePassword={false}
          loadingData={false}
          accountMenuOpen={false}
          onAccountMenuOpenChange={vi.fn()}
          quotaPopoverOpen={false}
          onQuotaPopoverOpenChange={vi.fn()}
          subscriptionUsage={null}
          subscriptionUsageLoading={false}
          subscriptionUsageError={null}
          onRefreshSubscriptionUsage={vi.fn()}
          onOpenSettings={vi.fn()}
          onOpenAccountModal={vi.fn()}
          onRefreshAll={vi.fn()}
          onLogout={vi.fn()}
        />
      </>,
    );

    const headerTriggerIcon = screen
      .getByTestId("mobile-drawer-trigger")
      .querySelector("svg[data-studio-icon]");
    expect(headerTriggerIcon?.getAttribute("data-icon-size")).toBe("lg");
    expect(headerTriggerIcon?.getAttribute("data-icon-source")).toBe("studio-craft");

    const inspectorTriggerIcon = screen
      .getByTestId("mobile-open-inspector-button")
      .querySelector("svg[data-studio-icon]");
    expect(inspectorTriggerIcon?.getAttribute("data-icon-size")).toBe("lg");

    const drawer = screen.getByTestId("mobile-nav-drawer");
    const refreshBtn = within(drawer).getByTestId("drawer-refresh-runtime-button");
    const newBtn = within(drawer).getByTestId("drawer-new-project-button");

    expect(refreshBtn.getAttribute("aria-label")).toBeTruthy();
    expect(refreshBtn.getAttribute("title")).toBeTruthy();
    expect(newBtn.getAttribute("aria-label")).toBeTruthy();
    expect(newBtn.getAttribute("title")).toBeTruthy();

    expect(
      refreshBtn.querySelector("svg[data-studio-icon]")?.getAttribute("data-icon-size"),
    ).toBe("md");
    expect(
      newBtn.querySelector("svg[data-studio-icon]")?.getAttribute("data-icon-size"),
    ).toBe("md");

    for (const tid of [
      "drawer-global-home",
      `drawer-project-${project.slug}-chat`,
      `drawer-project-${project.slug}-board`,
      `drawer-project-${project.slug}-reports`,
      `drawer-project-${project.slug}-kb`,
      `drawer-project-${project.slug}-skills`,
      `drawer-project-${project.slug}-preview`,
    ]) {
      const svg = within(drawer).getByTestId(tid).querySelector("svg[data-studio-icon]");
      expect(svg?.getAttribute("data-icon-size"), `${tid} icon size`).toBe("md");
      expect(svg?.getAttribute("data-icon-source"), `${tid} icon source`).toBe("studio-craft");
    }
  });
});

describe("6. Codebase-Wide Zero-Third-Party-Icon-Pack & On-Grid Size Guard", () => {
  it("removes lucide-react and @phosphor-icons/react from web dependencies and eliminates off-grid numeric <StudioIcon> sizes", () => {
    const pkgJson = JSON.parse(
      fs.readFileSync(path.join(WEB_ROOT, "package.json"), "utf8"),
    ) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };

    expect(pkgJson.dependencies?.["lucide-react"]).toBeUndefined();
    expect(pkgJson.devDependencies?.["lucide-react"]).toBeUndefined();
    expect(pkgJson.dependencies?.["@phosphor-icons/react"]).toBeUndefined();
    expect(pkgJson.devDependencies?.["@phosphor-icons/react"]).toBeUndefined();

    const walk = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walk(full));
        else if (full.endsWith(".ts") || full.endsWith(".tsx")) out.push(full);
      }
      return out;
    };

    const allowedNumericSizes = new Set(Object.values(ICON_SIZE_PX));
    const srcFiles = walk(path.join(WEB_ROOT, "src"));
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, "utf8");
      const rel = path.relative(WEB_ROOT, file);
      expect(content, `${rel} should not import lucide-react`).not.toMatch(
        /from\s+["']lucide-react["']/,
      );
      expect(content, `${rel} should not import @phosphor-icons/react`).not.toMatch(
        /from\s+["']@phosphor-icons\/react/,
      );

      for (const m of content.matchAll(/<StudioIcon\b[^>]*\bsize=\{(\d+)\}/g)) {
        const px = Number(m[1]);
        expect(
          allowedNumericSizes.has(px),
          `${rel} uses off-grid numeric StudioIcon size={${px}}`,
        ).toBe(true);
      }
    }
  });
});

function computeSvgArcCenter(
  x1: number,
  y1: number,
  rx: number,
  ry: number,
  phiDeg: number,
  fA: number,
  fS: number,
  x2: number,
  y2: number,
): { cx: number; cy: number } {
  const phi = (phiDeg * Math.PI) / 180;
  const dx2 = (x1 - x2) / 2;
  const dy2 = (y1 - y2) / 2;
  const x1p = Math.cos(phi) * dx2 + Math.sin(phi) * dy2;
  const y1p = -Math.sin(phi) * dx2 + Math.cos(phi) * dy2;
  let rx2 = rx * rx;
  let ry2 = ry * ry;
  const x1p2 = x1p * x1p;
  const y1p2 = y1p * y1p;
  const lambda = x1p2 / rx2 + y1p2 / ry2;
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
    rx2 = rx * rx;
    ry2 = ry * ry;
  }
  const sign = fA === fS ? -1 : 1;
  const sq = Math.max(
    0,
    (rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2) / (rx2 * y1p2 + ry2 * x1p2),
  );
  const coef = sign * Math.sqrt(sq);
  const cxp = coef * ((rx * y1p) / ry);
  const cyp = coef * (-(ry * x1p) / rx);
  return {
    cx: Math.cos(phi) * cxp - Math.sin(phi) * cyp + (x1 + x2) / 2,
    cy: Math.sin(phi) * cxp + Math.cos(phi) * cyp + (y1 + y2) / 2,
  };
}

describe("7. Concentric Spinner Geometry, Rotation Origin & Container Alignment Guards", () => {
  it("renders LoaderArcGlyph with strictly concentric equal-stroke circles and zero path eccentricity", () => {
    for (const size of ["xs", "sm", "md", "xl"] as const) {
      const { container, unmount } = render(
        <StudioIcon name="loader" size={size} spin />,
      );
      const svg = container.querySelector("svg");
      expect(svg?.getAttribute("data-studio-icon")).toBe("loader");
      expect(svg?.className.baseVal).toContain("gs-icon-spin");

      expect(container.querySelectorAll("path").length).toBe(0);
      const track = container.querySelector("circle.gs-loader-track");
      const arc = container.querySelector("circle.gs-loader-arc");
      expect(track, `loader(${size}) track`).not.toBeNull();
      expect(arc, `loader(${size}) arc`).not.toBeNull();

      expect(track?.getAttribute("cx")).toBe("128");
      expect(track?.getAttribute("cy")).toBe("128");
      expect(track?.getAttribute("r")).toBe("82");
      expect(arc?.getAttribute("cx")).toBe("128");
      expect(arc?.getAttribute("cy")).toBe("128");
      expect(arc?.getAttribute("r")).toBe("82");

      const trackSw = Number(track?.getAttribute("stroke-width"));
      const arcSw = Number(arc?.getAttribute("stroke-width"));
      expect(Number.isFinite(trackSw) && trackSw > 0).toBe(true);
      expect(arcSw).toBe(trackSw);

      const dash = (arc?.getAttribute("stroke-dasharray") ?? "")
        .trim()
        .split(/\s+/)
        .map(Number);
      expect(dash.length).toBe(2);
      expect(dash[0]).toBeGreaterThan(0);
      expect(dash[1]).toBeGreaterThan(0);
      expect(Math.abs(dash[0]! + dash[1]! - 2 * Math.PI * 82)).toBeLessThan(0.1);
      expect(arc?.getAttribute("transform")).toBeNull();
      unmount();
    }
  });

  it("aligns RefreshGlyph arcs and arrowheads strictly concentrically around (128, 128)", () => {
    const { container } = render(<StudioIcon name="refresh" size="md" spin />);
    const paths = Array.from(container.querySelectorAll("path"));
    expect(paths.length).toBe(2);

    for (const p of paths) {
      const d = p.getAttribute("d") ?? "";
      const m = /^M([\d.]+)\s+([\d.]+)A([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([01])\s+([01])\s+([\d.]+)\s+([\d.]+)$/.exec(d);
      expect(m, `arc path d="${d}"`).not.toBeNull();
      const center = computeSvgArcCenter(
        Number(m![1]),
        Number(m![2]),
        Number(m![3]),
        Number(m![4]),
        Number(m![5]),
        Number(m![6]),
        Number(m![7]),
        Number(m![8]),
        Number(m![9]),
      );
      expect(Math.abs(center.cx - 128)).toBeLessThan(0.05);
      expect(Math.abs(center.cy - 128)).toBeLessThan(0.05);
    }

    const polylines = Array.from(container.querySelectorAll("polyline"));
    expect(polylines.length).toBe(2);
    const pts1 = (polylines[0]?.getAttribute("points") ?? "").trim().split(/\s+/).map(Number);
    const pts2 = (polylines[1]?.getAttribute("points") ?? "").trim().split(/\s+/).map(Number);
    expect(pts1.length).toBe(6);
    expect(pts2.length).toBe(6);
    for (let i = 0; i < 6; i += 1) {
      expect(Math.abs(pts1[i]! + pts2[i]! - 256)).toBeLessThan(0.05);
    }
  });

  it("defines explicit transform-origin/transform-box, stationary loader track, and reduced-motion safeguards in index.css", () => {
    const indexCss = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");
    expect(indexCss).toMatch(/\.gs-icon-spin\s*\{[\s\S]*transform-box:\s*view-box;[\s\S]*transform-origin:\s*(center|50%\s+50%);/);
    expect(indexCss).toMatch(/\.gs-icon-spin\[data-studio-icon="loader"\]\s*\{[\s\S]*animation:\s*none;/);
    expect(indexCss).toMatch(
      /\.gs-icon-spin\[data-studio-icon="loader"\]\s+\.gs-loader-arc\s*\{[\s\S]*transform-box:\s*fill-box;[\s\S]*transform-origin:\s*(center|50%\s+50%);[\s\S]*animation:\s*gsIconSpin\b/,
    );
    expect(indexCss).toMatch(/prefers-reduced-motion:\s*reduce[\s\S]*\.gs-icon-spin[\s\S]*\.gs-loader-arc[\s\S]*animation:\s*none\s*!important/);
    expect(indexCss).toMatch(/data-reduced-motion="true"[\s\S]*\.gs-icon-spin[\s\S]*\.gs-loader-arc[\s\S]*animation:\s*none\s*!important/);
  });

  it("uses an even-pixel circular wrapper around the TurnExecutionStatusCard spinner to avoid sub-pixel eccentricity", () => {
    const workingStatus: DerivedTurnExecutionStatus = {
      stage: "working",
      stageLabel: "执行中",
      headline: "正在推进当前任务",
      detail: "1 个后台任务运行中",
      elapsedMs: 1200,
      steps: [
        { key: "received", label: "已接收", state: "done" },
        { key: "planning", label: "规划", state: "done" },
        { key: "working", label: "执行", state: "active" },
      ],
      activeWorkersCount: 1,
      queuedWorkersCount: 0,
      needsInputWorkersCount: 0,
      doneWorkersCount: 0,
      failedWorkersCount: 0,
      totalWorkersCount: 1,
      activeWorkerLabel: "开发 · 修复转圈图标",
      canRetry: false,
      retryKind: null,
      retryText: null,
      canRestoreDraft: false,
      canRefresh: false,
      isPlanningCompat: false,
    };

    const { container } = render(
      <TurnExecutionStatusCard
        status={workingStatus}
        activeAgent="codex"
        effectiveModelLabel="gpt-5.4"
      />,
    );
    const loaderSvg = container.querySelector('svg[data-studio-icon="loader"]');
    expect(loaderSvg).not.toBeNull();
    const wrapper = loaderSvg?.parentElement;
    expect(wrapper?.className).toContain("h-[24px]");
    expect(wrapper?.className).toContain("w-[24px]");
    expect(wrapper?.className).not.toContain("h-6");
    expect(wrapper?.className).not.toContain("w-6");
  });

  it("does not spin asymmetric folder-sync icon directly across web components", () => {
    const walk = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walk(full));
        else if (full.endsWith(".tsx")) out.push(full);
      }
      return out;
    };

    const componentFiles = walk(path.join(WEB_ROOT, "src/components"));
    for (const file of componentFiles) {
      const content = fs.readFileSync(file, "utf8");
      const rel = path.relative(WEB_ROOT, file);
      expect(
        content,
        `${rel} should not spin asymmetric folder-sync icon`,
      ).not.toMatch(/<StudioIcon\b[^>]*name="folder-sync"[^>]*\bspin\b/);
    }
  });
});
