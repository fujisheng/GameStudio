import fs from "node:fs";
import path from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_BROWSER_PLUGIN_ID,
  StudioPluginManifestSchema,
  type Project,
  type StudioPluginRecord,
  type User,
} from "@gamestudio/protocol";
import { App } from "../src/App";
import {
  ICON_SIZE_PX,
  STUDIO_ICON_REGISTRY,
  StudioIcon,
  TOOLBAR_ICON_SIZE_PX,
  TOOLBAR_ICON_STROKE_WIDTH,
  resolveIconPixelSize,
  resolveOpticalStrokeWidth,
} from "../src/components/icons";
import { Button } from "../src/components/ui/Button";
import { FilterTrigger } from "../src/components/ui/FilterTrigger";
import { HighlightedText } from "../src/components/ui/HighlightedText";
import { IconActionButton } from "../src/components/ui/IconActionButton";
import { QuietTabs } from "../src/components/ui/QuietTabs";
import { ToastProvider } from "../src/components/ui/Toast";
import { MarkdownContent } from "../src/components/MarkdownContent";
import {
  HeaderUtilityClusterProvider,
  RightDockUtilityCluster,
} from "../src/components/right-dock/RightDockUtilityCluster";
import {
  registerBackOverlay,
  resetBackOverlayRegistryForTests,
} from "../src/lib/back-overlay-registry";
import {
  formatBrowserShortcut,
  formatRightDockShortcut,
  matchesBrowserShortcut,
  matchesRightDockShortcut,
} from "../src/lib/platform-shortcuts";
import {
  defaultStudioToolPluginRegistry,
  setPluginUtilityBadge,
  clearPluginUtilityBadges,
} from "../src/lib/plugins";
import {
  INITIAL_RIGHT_DOCK_STATE,
  MAX_RIGHT_DOCK_TABS,
  RightDockActionsContext,
  handleRightDockEscape,
  openExternalLink,
  resolveCanonicalSingletonKey,
  resolveRightDockPaneScope,
  rightDockReducer,
  type RightDockActionsContextValue,
  type RightDockState,
} from "../src/lib/right-dock";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import {
  WorkspaceV3Provider,
  deriveActiveDomain,
  normalizeActiveDomainV5,
  useWorkspaceV3,
} from "../src/lib/v3/workspace-context";

const WEB_ROOT = path.resolve(__dirname, "..");
const NOW = 1_766_600_000_000;

const TEST_USER: User = {
  id: "u-t1",
  username: "admin",
  displayName: "制作人",
  role: "admin",
  permissions: [],
  allProjects: true,
  projectAccess: [],
  isActive: true,
  mustChangePassword: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const PROJECT_1: Project = {
  id: "proj-one",
  name: "苍穹计划",
  slug: "sky-plan",
  description: "Track 1 test project A",
  engineType: "web",
  priority: 90,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW,
  updatedAt: NOW,
};

const PROJECT_2: Project = {
  id: "proj-two",
  name: "霜月迷宫",
  slug: "frost-maze",
  description: "Track 1 test project B",
  engineType: "unity",
  priority: 80,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW,
  updatedAt: NOW,
};

class QuietWebSocket {
  readyState = 1;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  constructor() {
    queueMicrotask(() => this.onopen?.(new Event("open")));
  }
  send() {}
  close() {
    this.readyState = 3;
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeBrowserPluginRecord(enabled = true): StudioPluginRecord {
  return {
    manifest: StudioPluginManifestSchema.parse({
      id: BUILTIN_BROWSER_PLUGIN_ID,
      name: "内置浏览器",
      description: "独立隔离 Chromium 内核",
      version: "2.0.0",
      author: "GameStudio",
      icon: "globe",
      kind: "tool",
      source: "local",
      engineTypes: [],
      capabilities: ["embedded_browser"],
      tags: ["浏览器"],
      priority: 220,
      defaultInstalled: true,
      defaultEnabled: true,
      removable: true,
      previewSubdirs: [],
      contributes: {
        sidebarNav: false,
        rightDockPanel: true,
        rightDockUtility: {
          id: "browser",
          label: "内置浏览器",
          icon: "globe",
          priority: 220,
          paneKind: "browser",
          keepAlive: true,
        },
        linkHandler: {
          schemes: ["http", "https"],
          priority: 220,
          surfaces: ["chat", "report", "wiki", "composer"],
        },
        previewToolbarAction: true,
        wsChannels: ["stream"],
        managedRuntime: true,
      },
      settingsSchema: [],
    }),
    installed: enabled,
    enabled,
    status: enabled ? "active" : "not_installed",
    config: {},
    installedAt: NOW,
    updatedAt: NOW,
  };
}

function installShellMockFetch() {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const rawUrl =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const pathname = new URL(rawUrl, "http://127.0.0.1:3900").pathname;

    if (pathname === "/api/auth/me") {
      return jsonResponse({ user: TEST_USER, producerMemberId: "m-owner" });
    }
    if (pathname === "/healthz") {
      return jsonResponse({ status: "ok", serverVersion: "0.8.1" });
    }
    if (pathname === "/api/projects") {
      return jsonResponse({ projects: [PROJECT_1, PROJECT_2] });
    }
    if (pathname === "/api/plugins") {
      return jsonResponse({ plugins: [makeBrowserPluginRecord(true)] });
    }
    if (pathname === "/api/studio/overview") {
      return jsonResponse({
        generatedAt: NOW,
        filter: "all",
        totals: {
          totalProjects: 2,
          activeProjects: 2,
          attentionProjects: 1,
          runningProjects: 0,
          runningAgents: 0,
          needsYou: 1,
          todaySpendUsd: 0,
          budgetRemainingPct: 100,
        },
        projects: [],
        needsYouWorkItems: [],
      });
    }
    if (pathname === "/api/dispatch/overview") {
      return jsonResponse({ projects: [], pendingDecisions: [] });
    }
    if (pathname === "/api/org/inbox") {
      return jsonResponse({
        memberId: "m-owner",
        needsYouItems: [
          {
            id: "ny-t1-1",
            source: "work_item",
            projectId: PROJECT_1.id,
            projectName: PROJECT_1.name,
            title: "待审批通知测试",
            summary: "验证铃铛未读红点",
            status: "waiting_for_user",
            createdAt: NOW,
          },
        ],
        assignedToMeItems: [],
        ownedByMeItems: [],
        unclaimedItems: [],
        unreadDecisions: 1,
        deliveries: [],
        directorDigests: [],
        pendingMemberProposals: [],
      });
    }
    if (pathname.endsWith("/dispatch")) {
      return jsonResponse({
        thread: {
          projectId: PROJECT_1.id,
          status: "idle",
          dispatcherAgent: "opencode2",
          dispatcherModel: "",
          activeGoal: "",
          latestDigest: "",
          lastError: null,
          createdAt: NOW,
          updatedAt: NOW,
        },
        messages: [],
        jobs: [],
        messagePagination: {
          totalCount: 0,
          hasMoreOlder: false,
          hasMoreNewer: false,
          oldestCursor: null,
          newestCursor: null,
        },
      });
    }
    return jsonResponse({
      orgSettings: { orgMode: "solo", autoCreateItemForL1Tickets: false },
      blockers: [],
      gates: [],
      chats: [],
      runners: [],
      locks: [],
      waitQueue: [],
      tokens: [],
      skills: [],
      roles: [],
      members: [],
      threads: [],
      templates: [],
      runs: [],
      discussions: [],
      users: [],
      plugins: [],
      items: [],
      tabs: [],
      spaces: [],
      running: false,
      pluginEnabled: true,
    });
  });
}

function makePartialStudio(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    projects: [PROJECT_1, PROJECT_2],
    selectedProjectId: PROJECT_1.id,
    activeTab: "chat",
    projectViewMode: "overview",
    rightDockOpen: false,
    rightDockTabs: [],
    activeRightDockTab: null,
    activeRightDockTabId: null,
    rightDockWide: false,
    studioPlugins: [makeBrowserPluginRecord(true)],
    openRightDockPane: vi.fn(() => "rd-1"),
    openRightDock: vi.fn(),
    closeRightDock: vi.fn(),
    openSettings: vi.fn(),
    setActiveTab: vi.fn(),
    ...overrides,
  } as unknown as StudioContextValue;
}

describe("Track 1 · Icons, Integer Tokens & 1fe9316 CSS Invariants", () => {
  it("registers annotate, file-diff, at-sign, and layout-grid with toolbar 15px / 1.6 optical stroke", () => {
    for (const name of ["annotate", "file-diff", "at-sign", "layout-grid"] as const) {
      expect(STUDIO_ICON_REGISTRY[name], `icon ${name}`).toBeDefined();
      const { container, unmount } = render(<StudioIcon name={name} size="toolbar" />);
      const svg = container.querySelector("svg");
      expect(svg?.getAttribute("width")).toBe("15");
      expect(svg?.getAttribute("height")).toBe("15");
      expect(svg?.getAttribute("stroke-width")).toBe("1.6");
      unmount();
    }

    expect(ICON_SIZE_PX).toEqual({
      xs: 12,
      sm: 14,
      md: 16,
      lg: 20,
      xl: 24,
      "2xl": 32,
    });
    expect(TOOLBAR_ICON_SIZE_PX).toBe(15);
    expect(TOOLBAR_ICON_STROKE_WIDTH).toBe(1.6);
    expect(resolveIconPixelSize("toolbar")).toBe(15);
    expect(resolveOpticalStrokeWidth("regular", 15)).toBe(1.6);
  });

  it("keeps zero decimal/sub-11px font sizes, zero backdrop-filter, and 1fe9316 invariants across Track 1 files", () => {
    const trackedFiles = [
      "src/styles/multica-tokens.css",
      "src/index.css",
      "src/components/ui/Button.tsx",
      "src/components/ui/IconActionButton.tsx",
      "src/components/ui/FilterTrigger.tsx",
      "src/components/ui/QuietTabs.tsx",
      "src/components/ui/StudioTooltip.tsx",
      "src/components/ui/HighlightedText.tsx",
      "src/components/right-dock/RightDockUtilityCluster.tsx",
      "src/components/v3/shell/WorkspaceOutlet.tsx",
      "src/components/v3/overlays/CommandPalette.tsx",
      "src/components/MarkdownContent.tsx",
      "src/lib/markdown-plugins/builtin/MediaPlugin.tsx",
      "src/lib/markdown-plugins/builtin/AttachmentLinkPlugin.tsx",
    ];
    const decimalRe = /(?:text-\[|font-size\s*:\s*)\d+\.\d+px/;
    const sub11Re = /text-\[(?:[0-9]|10)px\]|font-size:\s*(?:[0-9]|10)px/;

    for (const rel of trackedFiles) {
      const content = fs.readFileSync(path.join(WEB_ROOT, rel), "utf8");
      expect(content, `${rel} decimal font`).not.toMatch(decimalRe);
      expect(content, `${rel} <11px font`).not.toMatch(sub11Re);
      expect(content, `${rel} backdrop-filter`).not.toMatch(/backdrop-filter\s*:/);
    }

    const pagesCss = fs.readFileSync(path.join(WEB_ROOT, "src/styles/v3/pages.css"), "utf8");
    const settingsCss = fs.readFileSync(path.join(WEB_ROOT, "src/styles/v3/settings.css"), "utf8");
    expect(pagesCss).toMatch(/\.gs-v3-page-tab\s*\{[^}]*font-size:\s*13px;/s);
    expect(settingsCss).toMatch(/\.gs-v3-login-tab\s*\{[^}]*font-size:\s*12px;/s);

    const indexCss = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");
    expect(indexCss).toMatch(/html,\s*body,\s*#root\s*\{[^}]*overflow:\s*hidden\s*;/s);
    expect(indexCss).toMatch(/\.gs-main-canvas\s*\{[^}]*position:\s*relative\s*;/s);
    expect(indexCss).toMatch(/\.gs-switch-control\s*\{[^}]*position:\s*relative\s*;/s);
  });
});

describe("Track 1 · L1–L4 Icon-First Primitives", () => {
  it("renders IconActionButton in md (28×28 / 15px) & sm (24×24 / 14px) with aria-label, dotTone, and shortcut tooltip", async () => {
    const user = userEvent.setup();
    render(
      <div>
        <IconActionButton
          icon="globe"
          label="内置浏览器"
          shortcut="⌘⇧B"
          dotTone="success"
          dotTestId="iab-dot"
          tooltipDelayMs={0}
          testId="iab-md"
        />
        <IconActionButton
          icon="trash"
          label="删除"
          size="sm"
          tone="danger"
          testId="iab-sm"
        />
      </div>,
    );

    const mdBtn = screen.getByTestId("iab-md");
    expect(mdBtn).toHaveAttribute("aria-label", "内置浏览器");
    expect(mdBtn.className).toContain("h-[28px]");
    expect(mdBtn.className).toContain("w-[28px]");
    expect(mdBtn.querySelector("svg")?.getAttribute("width")).toBe("15");
    expect(screen.getByTestId("iab-dot")).toHaveAttribute("data-dot-tone", "success");

    await user.hover(mdBtn);
    const tip = await screen.findByRole("tooltip");
    expect(tip).toHaveTextContent("内置浏览器");
    expect(tip).toHaveTextContent("⌘⇧B");
    await user.unhover(mdBtn);

    const smBtn = screen.getByTestId("iab-sm");
    expect(smBtn.className).toContain("h-[24px]");
    expect(smBtn.className).toContain("w-[24px]");
    expect(smBtn.querySelector("svg")?.getAttribute("width")).toBe("14");
    expect(smBtn).toHaveAttribute("data-tone", "danger");
  });

  it("renders FilterTrigger with active dot, count, and non-nested sibling clear button", async () => {
    const user = userEvent.setup();
    const onClear = vi.fn();
    const { rerender } = render(
      <FilterTrigger label="筛选" testId="flt-btn" activeCount={0} onClear={onClear} />,
    );

    expect(screen.getByTestId("flt-btn")).toHaveAttribute("data-active", "false");
    expect(screen.queryByTestId("flt-btn-dot")).toBeNull();
    expect(screen.queryByTestId("flt-btn-clear")).toBeNull();

    rerender(<FilterTrigger label="筛选" testId="flt-btn" activeCount={2} onClear={onClear} />);
    const btn = screen.getByTestId("flt-btn");
    expect(btn).toHaveAttribute("data-active", "true");
    expect(btn).toHaveTextContent("筛选 · 2");
    expect(screen.getByTestId("flt-btn-dot")).toBeInTheDocument();
    const clearBtn = screen.getByTestId("flt-btn-clear");
    expect(btn.contains(clearBtn)).toBe(false);
    await user.click(clearBtn);
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("renders QuietTabs underline & subtle variants with keyboard navigation", async () => {
    const onChange = vi.fn();
    const items = [
      { value: "overview" as const, label: "概览" },
      { value: "kanban" as const, label: "看板" },
      { value: "list" as const, label: "列表" },
    ];
    const { rerender } = render(
      <QuietTabs
        items={items}
        value="overview"
        onChange={onChange}
        ariaLabel="看板视图"
        testId="qt"
      />,
    );

    const overviewTab = screen.getByTestId("qt-overview");
    overviewTab.focus();
    fireEvent.keyDown(overviewTab, { key: "ArrowRight" });
    expect(onChange).toHaveBeenCalledWith("kanban");

    fireEvent.keyDown(overviewTab, { key: "End" });
    expect(onChange).toHaveBeenCalledWith("list");

    rerender(
      <QuietTabs
        variant="subtle"
        items={[
          { value: "chart", label: "图表" },
          { value: "source", label: "源码" },
        ]}
        value="source"
        onChange={onChange}
        ariaLabel="代码视图"
        testId="qt-sub"
      />,
    );
    expect(screen.getByTestId("qt-sub")).toHaveAttribute("data-variant", "subtle");
    expect(screen.getByTestId("qt-sub-source")).toHaveAttribute("aria-selected", "true");
  });

  it("keeps Button compatible with integer 12px sm size and dangerSolid opt-in", () => {
    render(
      <div>
        <Button variant="primary" size="md" testId="btn-pri">
          新建
        </Button>
        <Button variant="secondary" size="sm" testId="btn-sec">
          取消
        </Button>
        <Button variant="danger" dangerSolid size="lg" testId="btn-del">
          删除
        </Button>
      </div>,
    );
    expect(screen.getByTestId("btn-sec").className).toContain("text-[12px]");
    expect(screen.getByTestId("btn-sec").className).not.toContain("11.5px");
    expect(screen.getByTestId("btn-pri")).toHaveAttribute("data-variant", "primary");
    expect(screen.getByTestId("btn-del")).toHaveAttribute("data-danger-solid", "true");
  });

  it("highlights regex-special query substrings safely via HighlightedText", () => {
    render(<HighlightedText text="Price is (10+2) total" query="(10+2)" />);
    expect(screen.getByTestId("search-highlight")).toHaveTextContent("(10+2)");
  });
});

describe("Track 1 · RightDock Canonical Kernel, Scope Reconciliation, LRU-8 & LIFO Esc", () => {
  it("computes canonical singleton keys across all built-in pane kinds including knowledge_doc", () => {
    expect(resolveRightDockPaneScope("knowledge_doc")).toBe("project");
    expect(resolveRightDockPaneScope("game_preview")).toBe("project_synced");
    expect(resolveRightDockPaneScope("needs_you_queue")).toBe("global");
    expect(resolveRightDockPaneScope("browser")).toBe("utility");

    expect(
      resolveCanonicalSingletonKey("knowledge_doc", {
        projectId: "p1",
        path: "docs/design/GDD.md",
      }),
    ).toBe("kdoc:p1:docs/design/GDD.md");
    expect(
      resolveCanonicalSingletonKey("work_item", { projectId: "p1", itemId: "wi-9" }),
    ).toBe("wi:p1:wi-9");
    expect(
      resolveCanonicalSingletonKey("file_diff", {
        projectId: "p1",
        taskId: "t-1",
        filePath: "src/a.ts",
      }),
    ).toBe("diff:p1:t-1:src/a.ts");
    expect(
      resolveCanonicalSingletonKey("member_profile", { projectId: "p1", memberId: "m-2" }),
    ).toBe("member:p1:m-2");
    expect(
      resolveCanonicalSingletonKey("org_thread", { projectId: "p1", threadId: "th-1" }),
    ).toBe("thread:p1:th-1:root");
    expect(resolveCanonicalSingletonKey("browser", {})).toBe("browser:default");
    expect(resolveCanonicalSingletonKey("browser", { tabSlot: "docs" })).toBe("browser:docs");

    // Dedupes legacy caller singletonKey mismatches via canonical key
    const s1 = rightDockReducer(INITIAL_RIGHT_DOCK_STATE, {
      type: "open_pane",
      id: "t1",
      input: {
        kind: "work_item",
        singletonKey: "wi:wi-9",
        payload: { projectId: "p1", itemId: "wi-9" },
      },
      now: 1,
    });
    const s2 = rightDockReducer(s1, {
      type: "open_pane",
      id: "t2",
      input: {
        kind: "work_item",
        singletonKey: "legacy:other",
        payload: { projectId: "p1", itemId: "wi-9" },
      },
      now: 2,
    });
    expect(s2.tabs).toHaveLength(1);
    expect(s2.tabs[0]?.singletonKey).toBe("wi:p1:wi-9");
  });

  it("reconciles project scope on project switch: drops project tabs, keeps utility/global, syncs game_preview", () => {
    let state: RightDockState = INITIAL_RIGHT_DOCK_STATE;
    const opens: Array<{ id: string; kind: string; payload: Record<string, unknown>; title?: string }> = [
      { id: "k1", kind: "knowledge_doc", payload: { projectId: "p1", path: "docs/a.md" } },
      { id: "w1", kind: "work_item", payload: { projectId: "p1", itemId: "item-1" } },
      { id: "br", kind: "browser", payload: { url: "https://example.com" } },
      { id: "nq", kind: "needs_you_queue", payload: {} },
      { id: "gp", kind: "game_preview", payload: { projectId: "p1" }, title: "预览 · Alpha" },
    ];
    for (let i = 0; i < opens.length; i += 1) {
      const o = opens[i]!;
      state = rightDockReducer(state, {
        type: "open_pane",
        id: o.id,
        input: { kind: o.kind, payload: o.payload, title: o.title },
        now: i + 1,
      });
    }

    const switched = rightDockReducer(state, {
      type: "reconcile_project_scope",
      projectId: "p2",
      projectName: "Beta",
    });
    expect(switched.open).toBe(true);
    expect(switched.tabs.map((t) => t.id)).toEqual(["br", "nq", "gp"]);
    const previewTab = switched.tabs.find((t) => t.id === "gp");
    expect(previewTab?.payload.projectId).toBe("p2");
    expect(previewTab?.title).toBe("预览 · Beta");

    // Switching when ONLY project tabs exist closes the dock cleanly
    let onlyProj = rightDockReducer(INITIAL_RIGHT_DOCK_STATE, {
      type: "open_pane",
      id: "only-k",
      input: {
        kind: "knowledge_doc",
        payload: { projectId: "p1", path: "docs/spec.md" },
      },
      now: 1,
    });
    onlyProj = rightDockReducer(onlyProj, {
      type: "reconcile_project_scope",
      projectId: "p2",
      projectName: "Beta",
    });
    expect(onlyProj).toEqual(INITIAL_RIGHT_DOCK_STATE);
  });

  it("inserts chained child tabs right after active tab, enforces LRU cap of 8, and unwinds Escape in LIFO order", () => {
    let state = rightDockReducer(INITIAL_RIGHT_DOCK_STATE, {
      type: "open_pane",
      id: "tab-0",
      input: {
        kind: "task_report",
        payload: { projectId: "p1", taskId: "t0" },
      },
      now: 10,
    });
    state = rightDockReducer(state, {
      type: "open_pane",
      id: "tab-tail",
      input: {
        kind: "task_report",
        payload: { projectId: "p1", taskId: "tail" },
      },
      now: 11,
    });
    state = rightDockReducer(state, { type: "activate_tab", tabId: "tab-0", now: 12 });
    state = rightDockReducer(state, {
      type: "open_pane",
      id: "tab-child",
      input: {
        kind: "knowledge_doc",
        payload: { projectId: "p1", path: "docs/c.md" },
        fromRightDock: true,
      },
      now: 13,
    });
    expect(state.tabs.map((t) => t.id)).toEqual(["tab-0", "tab-child", "tab-tail"]);
    expect(state.tabs[1]?.parentTabId).toBe("tab-0");

    // Fill past MAX_RIGHT_DOCK_TABS (8) -> evicts oldest inactive project tab (tab-tail at ts=11)
    for (let i = 1; i <= 7; i += 1) {
      state = rightDockReducer(state, {
        type: "open_pane",
        id: `tab-fill-${i}`,
        input: {
          kind: "work_item",
          payload: { projectId: "p1", itemId: `w-${i}` },
        },
        now: 20 + i,
      });
    }
    expect(state.tabs.length).toBe(MAX_RIGHT_DOCK_TABS);
    expect(state.tabs.some((t) => t.id === "tab-tail")).toBe(false);
    expect(state.tabs.some((t) => t.id === "tab-fill-7")).toBe(true);

    // Full LIFO Escape order: overlay -> blur input -> pop chained child -> collapse dock
    resetBackOverlayRegistryForTests();
    const overlayClose = vi.fn();
    const unreg = registerBackOverlay("t1-overlay", overlayClose);

    expect(
      handleRightDockEscape({
        hasActiveOverlay: true,
        consumeOverlay: () => {
          overlayClose();
          unreg();
          return true;
        },
        dockOpen: true,
        popDockEscape: () => "collapse_dock",
      }),
    ).toBe("overlay");
    expect(overlayClose).toHaveBeenCalledTimes(1);

    const input = document.createElement("input");
    const blurSpy = vi.spyOn(input, "blur");
    expect(
      handleRightDockEscape({
        hasActiveOverlay: false,
        consumeOverlay: () => false,
        activeElement: input,
        dockOpen: true,
        popDockEscape: () => "collapse_dock",
      }),
    ).toBe("blur_input");
    expect(blurSpy).toHaveBeenCalledTimes(1);

    let stack = rightDockReducer(INITIAL_RIGHT_DOCK_STATE, {
      type: "open_pane",
      id: "parent",
      input: { kind: "work_item", payload: { projectId: "p1", itemId: "p" } },
      now: 1,
    });
    stack = rightDockReducer(stack, {
      type: "open_pane",
      id: "child",
      input: {
        kind: "knowledge_doc",
        payload: { projectId: "p1", path: "docs/p.md" },
        fromRightDock: true,
      },
      now: 2,
    });
    const afterPopChild = rightDockReducer(stack, { type: "pop_escape" });
    expect(afterPopChild.open).toBe(true);
    expect(afterPopChild.tabs.map((t) => t.id)).toEqual(["parent"]);
    expect(afterPopChild.activeTabId).toBe("parent");

    const afterCollapse = rightDockReducer(afterPopChild, { type: "pop_escape" });
    expect(afterCollapse.open).toBe(false);
    expect(afterCollapse.tabs).toHaveLength(1);
    expect(afterCollapse.lastCollapsedSnapshot?.activeTabId).toBe("parent");
  });

  it("routes external links via openExternalLink with openInNewTab and respects modifier/middle-click bypass", () => {
    const openPane = vi.fn(() => "tab-b");
    expect(
      openExternalLink("https://docs.example.com/a", "wiki", {
        event: { metaKey: true, button: 0 },
        openPane,
      }),
    ).toBe(false);
    expect(
      openExternalLink("https://docs.example.com/a", "wiki", {
        event: { ctrlKey: true, button: 0 },
        openPane,
      }),
    ).toBe(false);
    expect(
      openExternalLink("https://docs.example.com/a", "wiki", {
        event: { button: 1 },
        openPane,
      }),
    ).toBe(false);
    expect(openPane).not.toHaveBeenCalled();

    expect(
      openExternalLink("https://docs.example.com/a", "wiki", {
        event: { button: 0 },
        openPane,
      }),
    ).toBe(true);
    expect(openPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "browser",
        payload: expect.objectContaining({
          url: "https://docs.example.com/a",
          openInNewTab: true,
        }),
      }),
    );
  });

  it("formats and matches ⌘⇧B / Ctrl+Shift+B and ⌘. / Ctrl+. cross-platform shortcuts", () => {
    expect(formatBrowserShortcut({ isMac: true })).toBe("⌘⇧B");
    expect(formatBrowserShortcut({ isMac: false })).toBe("Ctrl+Shift+B");
    expect(formatRightDockShortcut({ isMac: true })).toBe("⌘.");
    expect(formatRightDockShortcut({ isMac: false })).toBe("Ctrl+.");
    expect(
      matchesBrowserShortcut({
        metaKey: true,
        ctrlKey: false,
        shiftKey: true,
        altKey: false,
        key: "B",
        code: "KeyB",
      }),
    ).toBe(true);
    expect(
      matchesRightDockShortcut({
        metaKey: false,
        ctrlKey: true,
        shiftKey: false,
        altKey: false,
        key: ".",
        code: "Period",
      }),
    ).toBe(true);
  });
});

describe("Track 1 · RightDockUtilityCluster & Markdown Interception", () => {
  afterEach(() => {
    clearPluginUtilityBadges();
    vi.restoreAllMocks();
  });

  it("renders collapsed single toggle with 5px neutral dot, hides when expanded, and exposes A-class + custom plugin tools on 36px RightDockToolRail", async () => {
    const user = userEvent.setup();
    defaultStudioToolPluginRegistry.register({
      id: "test.t1-utility",
      name: "测试插件工具",
      description: "验证动态插件入口",
      priority: 10,
      rightDockUtility: {
        id: "t1-custom",
        testId: "utility-custom",
        label: "自定义工具",
        icon: "wrench",
        paneKind: "t1_custom",
      },
    });
    const customPluginRecord: StudioPluginRecord = {
      manifest: StudioPluginManifestSchema.parse({
        id: "test.t1-utility",
        name: "测试插件工具",
        description: "验证动态插件入口",
        version: "1.0.0",
        author: "Test",
        icon: "wrench",
        kind: "tool",
        source: "local",
        engineTypes: [],
        capabilities: [],
        tags: [],
        priority: 10,
        defaultInstalled: true,
        defaultEnabled: true,
        removable: true,
        previewSubdirs: [],
        contributes: {
          sidebarNav: false,
          rightDockPanel: true,
          rightDockUtility: {
            id: "t1-custom",
            label: "自定义工具",
            icon: "wrench",
            priority: 10,
            paneKind: "t1_custom",
            keepAlive: false,
          },
          previewToolbarAction: false,
          wsChannels: [],
          managedRuntime: false,
        },
        settingsSchema: [],
      }),
      installed: true,
      enabled: true,
      status: "active",
      config: {},
      installedAt: NOW,
      updatedAt: NOW,
    };
    const studioPluginsWithCustom = [makeBrowserPluginRecord(true), customPluginRecord];
    const openRightDockPane = vi.fn(() => "rd-1");
    const openRightDock = vi.fn();
    const closeRightDock = vi.fn();

    try {
      const { rerender } = render(
        <StudioContext.Provider
          value={makePartialStudio({
            studioPlugins: studioPluginsWithCustom,
            openRightDockPane,
            openRightDock,
            closeRightDock,
          })}
        >
          <HeaderUtilityClusterProvider>
            <RightDockUtilityCluster />
            <RightDockUtilityCluster slotMode="shell-fallback" />
          </HeaderUtilityClusterProvider>
        </StudioContext.Provider>,
      );

      // Only inline cluster mounts; shell-fallback hides automatically; strictly 1 toggle button
      expect(screen.getAllByTestId("right-dock-utility-cluster")).toHaveLength(1);
      expect(screen.queryByTestId("header-tool-browser")).toBeNull();
      expect(screen.queryByTestId("header-tool-preview")).toBeNull();
      expect(screen.queryByTestId("header-tool-add-pane")).toBeNull();
      expect(screen.getByTestId("header-tool-dock-toggle")).toBeInTheDocument();
      await user.click(screen.getByTestId("header-tool-dock-toggle"));
      expect(openRightDock).toHaveBeenCalledTimes(1);

      // Expanded state with active browser + background preview -> hides Col 3 toggle and shows 36px tool rail with custom plugin
      act(() => {
        setPluginUtilityBadge(BUILTIN_BROWSER_PLUGIN_ID, { count: 1, tone: "warning" });
      });
      const { RightDockToolRail } = await import("../src/components/right-dock");
      rerender(
        <StudioContext.Provider
          value={makePartialStudio({
            studioPlugins: studioPluginsWithCustom,
            rightDockOpen: true,
            rightDockTabs: [
              {
                id: "b1",
                kind: "browser",
                singletonKey: "browser:default",
                payload: {},
                openedAt: NOW,
              },
              {
                id: "p1",
                kind: "game_preview",
                singletonKey: "game_preview",
                payload: { projectId: PROJECT_1.id },
                openedAt: NOW,
              },
            ],
            activeRightDockTab: {
              id: "b1",
              kind: "browser",
              singletonKey: "browser:default",
              payload: {},
              openedAt: NOW,
            },
            openRightDockPane,
            openRightDock,
            closeRightDock,
          })}
        >
          <HeaderUtilityClusterProvider>
            <RightDockUtilityCluster />
          </HeaderUtilityClusterProvider>
          <RightDockToolRail
            tabs={[
              {
                id: "b1",
                kind: "browser",
                singletonKey: "browser:default",
                payload: {},
                openedAt: NOW,
              },
              {
                id: "p1",
                kind: "game_preview",
                singletonKey: "game_preview",
                payload: { projectId: PROJECT_1.id },
                openedAt: NOW,
              },
            ]}
            activeTab={{
              id: "b1",
              kind: "browser",
              singletonKey: "browser:default",
              payload: {},
              openedAt: NOW,
            }}
            projectId={PROJECT_1.id}
            projectName={PROJECT_1.name}
            onOpenPane={openRightDockPane}
            onActivateTab={vi.fn()}
          />
        </StudioContext.Provider>,
      );

      expect(screen.queryByTestId("header-tool-dock-toggle")).toBeNull();
      const rail = screen.getByTestId("right-dock-tool-rail");
      expect(within(rail).getByTestId("right-dock-tool-rail-browser")).toHaveAttribute("data-active", "true");
      expect(within(rail).getByTestId("right-dock-tool-rail-preview")).toBeInTheDocument();
      expect(within(rail).getByTestId("right-dock-tool-rail-connectors")).toBeInTheDocument();
      expect(within(rail).getByTestId("right-dock-tool-rail-plugin-t1-custom")).toBeInTheDocument();
      expect(within(rail).queryByTestId("right-dock-tool-rail-trace")).toBeNull();
      await user.click(within(rail).getByTestId("right-dock-tool-rail-connectors"));
      expect(openRightDockPane).toHaveBeenCalledWith({
        kind: "connectors",
        payload: {},
      });
    } finally {
      defaultStudioToolPluginRegistry.unregister("test.t1-utility");
    }
  });

  it("intercepts external http(s) links, relative .md docs (knowledge_doc), and images on all surfaces while preserving Cmd/Ctrl+Click", () => {
    const openRightDockPane = vi.fn(() => "rd-x");
    const openExtSpy = vi.fn(() => true);
    const onOpenKnowledgeDoc = vi.fn();
    const dockCtx: RightDockActionsContextValue = {
      openRightDockPane,
      activateRightDockTab: vi.fn(),
      closeRightDockTab: vi.fn(),
      closeRightDock: vi.fn(),
      canHandleExternalLink: (url) => /^https?:\/\//i.test(url),
      openExternalLink: openExtSpy,
    };

    render(
      <RightDockActionsContext.Provider value={dockCtx}>
        <MarkdownContent
          content={[
            "[参考外链](https://example.org/spec)",
            "",
            "[设计规范](./arch.md)",
            "",
            "![预览图](https://example.org/shot.png)",
          ].join("\n")}
          context={{
            surface: "generic",
            projectId: "proj-one",
            docPath: "docs/design/index.md",
            onOpenKnowledgeDoc,
          }}
        />
      </RightDockActionsContext.Provider>,
    );

    const extLink = screen.getByRole("link", { name: "参考外链" });
    expect(extLink).toHaveAttribute("data-right-dock-browser-link", "true");
    fireEvent.click(extLink);
    expect(openExtSpy).toHaveBeenCalledWith("https://example.org/spec", "generic");

    openExtSpy.mockClear();
    const bypassed = fireEvent.click(extLink, { ctrlKey: true });
    expect(bypassed).toBe(true);
    expect(openExtSpy).not.toHaveBeenCalled();

    const mdLink = screen.getByTestId("markdown-wiki-doc-link");
    fireEvent.click(mdLink);
    expect(openRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "knowledge_doc",
        payload: expect.objectContaining({
          projectId: "proj-one",
          path: "docs/design/arch.md",
        }),
      }),
    );

    fireEvent.click(mdLink, { metaKey: true });
    expect(onOpenKnowledgeDoc).toHaveBeenCalledWith("docs/design/arch.md");

    const img = screen.getByAltText("预览图");
    fireEvent.click(img);
    expect(openRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "image_viewer",
        payload: expect.objectContaining({
          src: "https://example.org/shot.png",
        }),
      }),
    );
  });
});

describe("Track 1 · AppShell Integration: Footer Bell, Preview Center-Only, ⌘⇧B & CommandPalette", () => {
  const originalWs = globalThis.WebSocket;
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1440,
    });
    globalThis.WebSocket = QuietWebSocket as unknown as typeof WebSocket;
  });

  afterEach(() => {
    globalThis.WebSocket = originalWs;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: originalWidth,
    });
    vi.restoreAllMocks();
  });

  it("renders footer bell with brand dot (no numeric badge) in expanded & collapsed rails, keeps sidebar preview center-only, and opens browser via ⌘⇧B", async () => {
    installShellMockFetch();
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <App />
      </ToastProvider>,
    );

    const rail = await screen.findByTestId("primary-icon-rail");
    expect(within(rail).queryByTestId("v1-footer-notifications-btn")).toBeNull();
    expect(within(rail).queryByTestId("rail-tool-browser")).toBeNull();
    expect(within(rail).queryByTestId("rail-tool-trace")).toBeNull();
    expect(within(rail).queryByTestId("v1-footer-settings-btn")).toBeNull();
    expect(within(rail).queryByTestId("rail-expand-toggle")).toBeNull();
    expect(within(rail).getByTestId("col1-resize-handle")).toBeInTheDocument();

    // Left sidebar preview switches center ONLY (does NOT open right dock)
    const navPreview = screen.getByTestId("v1-nav-preview");
    await user.click(navPreview);
    await waitFor(() => {
      expect(navPreview).toHaveAttribute("data-active", "true");
    });
    expect(navPreview).not.toHaveAttribute("data-dock-open");
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();

    // Switch to single project so Team domain exposes project-view-tab-skills in Col 2; Col 2 stays pinned (R5 non-collapsible)
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-proj-one"));
    await user.click(screen.getByTestId("project-view-tab-team"));
    expect(await screen.findByTestId("project-view-tab-skills")).toBeInTheDocument();
    expect(screen.queryByTestId("sidebar-collapse-button")).toBeNull();
    expect(screen.getByTestId("account-menu-trigger")).toBeInTheDocument();
    expect(screen.getByTestId("col2-domain-host")).toBeInTheDocument();

    // ⌘⇧B opens RightDock browser pane
    fireEvent.keyDown(window, { key: "B", metaKey: true, shiftKey: true });
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    expect(drawer).toHaveAttribute("data-active-pane-kind", "browser");

    // CommandPalette includes browser / notifications / connectors / trace and drops dead routes
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const palette = await screen.findByTestId("command-palette-dialog");
    expect(within(palette).getByTestId("palette-item-dock-browser")).toBeInTheDocument();
    expect(within(palette).getByTestId("palette-item-action-notifications")).toBeInTheDocument();
    expect(within(palette).getByTestId("palette-item-dock-connectors")).toBeInTheDocument();
    expect(within(palette).queryByTestId("palette-item-dock-trace")).toBeNull();
    expect(within(palette).queryByTestId("palette-item-board")).toBeNull();
    expect(within(palette).queryByTestId("palette-item-chats")).toBeNull();
    expect(within(palette).queryByTestId("palette-item-dashboard")).toBeNull();
  });
});

describe("v8 Wave 0 W4a · WorkspaceV3 routing & openBlocker fix", () => {
  it("routes reports to work domain, docs always to knowledge, consumes enterProjectBoard itemId+subTab, and opens dag_task for blockers", async () => {
    expect(deriveActiveDomain("chat", "reports")).toBe("work");
    expect(deriveActiveDomain("chat", "knowledge")).toBe("docs");

    const openProjectView = vi.fn();
    const openRightDockPane = vi.fn(() => "rd-blk");
    const mockStudio = makePartialStudio({
      openProjectView,
      openRightDockPane,
      inbox: {
        blockers: [
          {
            id: "blk-1",
            projectId: PROJECT_1.id,
            taskId: "dag-task-1",
            taskTitle: "DAG 阻塞",
            detailMd: "等待依赖",
            createdAt: NOW,
          },
        ],
        gates: [],
      } as unknown as StudioContextValue["inbox"],
    });

    let captured!: ReturnType<typeof useWorkspaceV3>;
    function Probe() {
      captured = useWorkspaceV3();
      return null;
    }

    render(
      <StudioContext.Provider value={mockStudio}>
        <WorkspaceV3Provider>
          <Probe />
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );

    act(() => {
      captured.setActiveDomain("docs");
    });
    expect(openProjectView).toHaveBeenCalledWith(PROJECT_1.id, "knowledge", {
      navigationMode: "peer",
    });

    act(() => {
      captured.enterProjectBoard(PROJECT_1.id, {
        itemId: "wi-9",
        subTab: "report",
        view: "kanban",
      });
    });
    expect(captured.selectedWorkItemId).toBe("wi-9");
    expect(captured.selectedWorkDetailSubTab).toBe("report");
    expect(openProjectView).toHaveBeenCalledWith(PROJECT_1.id, "board", {
      navigationMode: "drill",
    });

    const blockerItem = captured.needsYouItems.find((i) => i.id === "blocker:blk-1");
    expect(blockerItem).toBeDefined();
    act(() => {
      blockerItem!.respond("open");
    });
    expect(openRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "dag_task",
        payload: { projectId: PROJECT_1.id, taskId: "dag-task-1" },
      }),
    );
  });
});

describe("v8 Wave 2A · Wave 2B thin state contract (tasks/board split & all-projects scope)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("supports tasks/board ActiveDomainV5 compat, enterProjectTasks/enterProjectBoard Col 2 auto-collapse/restore, and domain-preserving scope switching", () => {
    expect(normalizeActiveDomainV5("work")).toBe("tasks");
    expect(normalizeActiveDomainV5("board")).toBe("board");
    expect(normalizeActiveDomainV5("tasks")).toBe("tasks");
    expect(deriveActiveDomain("chat", "reports")).toBe("work");
    expect(deriveActiveDomain("chat", "board", "tasks")).toBe("tasks");
    expect(deriveActiveDomain("chat", "board", "board")).toBe("board");

    const openProjectView = vi.fn();
    const setSelectedProjectId = vi.fn();
    const setCol2Open = vi.fn();
    const switchProjectPreservingView = vi.fn();
    let currentTab: StudioContextValue["activeTab"] = "triage";
    let currentViewMode: StudioContextValue["projectViewMode"] = "overview";
    let currentCol2Open = true;

    const makeDynamicStudio = () =>
      makePartialStudio({
        activeTab: currentTab,
        projectViewMode: currentViewMode,
        col2Open: currentCol2Open,
        setCol2Open: (next: boolean | ((prev: boolean) => boolean)) => {
          const resolved = typeof next === "function" ? next(currentCol2Open) : next;
          currentCol2Open = resolved;
          setCol2Open(resolved);
        },
        openProjectView: (pid, mode, opts) => {
          currentTab = "chat";
          currentViewMode = mode;
          openProjectView(pid, mode, opts);
        },
        setSelectedProjectId,
        switchProjectPreservingView,
      });

    let captured!: ReturnType<typeof useWorkspaceV3>;
    function Probe() {
      captured = useWorkspaceV3();
      return null;
    }

    const { rerender } = render(
      <StudioContext.Provider value={makeDynamicStudio()}>
        <WorkspaceV3Provider>
          <Probe />
        </WorkspaceV3Provider>
      </StudioContext.Provider>,
    );

    const sync = () =>
      rerender(
        <StudioContext.Provider value={makeDynamicStudio()}>
          <WorkspaceV3Provider>
            <Probe />
          </WorkspaceV3Provider>
        </StudioContext.Provider>,
      );

    // 1. selectAllProjectsScope in inbox preserves inbox domain
    expect(captured.isAllProjectsScope).toBe(false);
    expect(captured.activeDomain).toBe("inbox");
    act(() => {
      captured.selectAllProjectsScope();
    });
    expect(captured.isAllProjectsScope).toBe(true);
    expect(captured.activeDomain).toBe("inbox");

    // 2. selectSingleProjectScope in inbox keeps inbox activeTab & updates selectedProjectId
    act(() => {
      captured.selectSingleProjectScope(PROJECT_2.id);
    });
    expect(captured.isAllProjectsScope).toBe(false);
    expect(captured.activeDomain).toBe("inbox");
    expect(setSelectedProjectId).toHaveBeenCalledWith(PROJECT_2.id);

    // 3. enterProjectBoard sets activeDomain = "board" without mutating col2Open (R5: full-width declaratively)
    act(() => {
      captured.enterProjectBoard(PROJECT_1.id, { view: "kanban" });
    });
    sync();
    expect(captured.activeDomain).toBe("board");
    expect(setCol2Open).not.toHaveBeenCalledWith(false);
    expect(currentCol2Open).toBe(true);

    // 4. selectAllProjectsScope while in board preserves board domain
    act(() => {
      captured.selectAllProjectsScope();
    });
    expect(captured.isAllProjectsScope).toBe(true);
    expect(captured.activeDomain).toBe("board");

    // 5. enterProjectTasks restores Col 2 and applies itemId + subTab
    act(() => {
      captured.enterProjectTasks(PROJECT_1.id, {
        itemId: "wi-2b",
        subTab: "report",
      });
    });
    sync();
    expect(captured.activeDomain).toBe("tasks");
    expect(captured.selectedWorkItemId).toBe("wi-2b");
    expect(captured.selectedWorkDetailSubTab).toBe("report");
    expect(currentCol2Open).toBe(true);
    expect(openProjectView).toHaveBeenCalledWith(PROJECT_1.id, "board", {
      navigationMode: "drill",
    });
    // R2: enterProjectTasks stays inline in All Projects scope until explicit switcher exit
    expect(captured.isAllProjectsScope).toBe(true);

    // 6. selectAllProjectsScope preserves comm and team domains too
    act(() => {
      captured.selectSingleProjectScope(PROJECT_1.id);
    });
    sync();
    expect(captured.isAllProjectsScope).toBe(false);
    act(() => {
      captured.setActiveDomain("comm", { projectId: PROJECT_1.id });
    });
    sync();
    expect(captured.activeDomain).toBe("comm");
    act(() => {
      captured.selectAllProjectsScope();
    });
    expect(captured.isAllProjectsScope).toBe(true);
    expect(captured.activeDomain).toBe("comm");

    act(() => {
      captured.setActiveDomain("team", { projectId: PROJECT_1.id });
    });
    sync();
    expect(captured.activeDomain).toBe("team");
    act(() => {
      captured.selectAllProjectsScope();
    });
    expect(captured.isAllProjectsScope).toBe(true);
    expect(captured.activeDomain).toBe("team");
  });
});
