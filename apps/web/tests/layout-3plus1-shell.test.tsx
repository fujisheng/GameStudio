import fs from "node:fs";
import path from "node:path";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
import { ToastProvider } from "../src/components/ui/Toast";
import { STUDIO_ICON_REGISTRY } from "../src/components/icons";
import { getProjectMonogram } from "../src/components/v3/shell/PrimaryIconRail";
import {
  resetAllProjectsSubViewForTests,
  resetInboxCategoryFilterForTests,
} from "../src/components/v3/shell/Col2DomainHost";
import { ContextualMasterListShell } from "../src/components/v3/shell/ContextualMasterListShell";
import {
  ensureBuiltinRightDockPanesRegistered,
  HeaderUtilityClusterProvider,
  RightDockUtilityCluster,
} from "../src/components/right-dock";
import { RightDockEmptyState } from "../src/components/v3/dock/RightDockEmptyState";
import { defaultRightDockPaneRegistry } from "../src/lib/right-dock";
import {
  COL1_EXPANDED_WIDTH,
  COL1_RAIL_WIDTH,
  DEFAULT_COL2_WIDTH,
  DEFAULT_COL4_WIDTH,
  DEFAULT_SPATIAL_LAYOUT_V5,
  MIN_COL2_WIDTH,
  MIN_COL3_COMFORT_WIDTH,
  MIN_COL3_HARD_FLOOR,
  MIN_COL4_WIDTH,
  MIN_COL4_WIN_FRAMELESS_WIDTH,
  SPATIAL_LAYOUT_V5_STORAGE_KEY,
  readPersistedSpatialLayoutV5,
  resolveSpatialLayoutV5,
  setCol1UserExpanded,
  setCol2UserOpen,
  setCol4OpenState,
  writePersistedSpatialLayoutV5,
} from "../src/lib/spatial-layout-v5";
import {
  DEFAULT_LEFT_SIDEBAR_WIDTH,
  DEFAULT_RIGHT_PANEL_WIDTH,
  MIN_LEFT_SIDEBAR_WIDTH,
  MIN_RIGHT_PANEL_WIDTH,
} from "../src/lib/panel-layout";
import {
  formatCol1ToggleShortcut,
  formatCol2ToggleShortcut,
  matchesCol1ToggleShortcut,
  matchesCol2ToggleShortcut,
} from "../src/lib/platform-shortcuts";
import { StudioContext, type StudioContextValue } from "../src/lib/store";

const WEB_ROOT = path.resolve(__dirname, "..");
const NOW = 1_766_700_000_000;

const TEST_USER: User = {
  id: "u-w1-3p1",
  username: "admin",
  displayName: "林川",
  role: "admin",
  permissions: [],
  allProjects: true,
  projectAccess: [],
  isActive: true,
  mustChangePassword: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const PROJECT_A: Project = {
  id: "p-3b",
  name: "3DBubbleShoter",
  slug: "3d-bubble-shoter",
  description: "3D 泡泡射击",
  engineType: "unity",
  priority: 95,
  status: "active",
  defaultWorkspaceMode: "git_worktree",
  baseBranch: "main",
  gitRemote: "origin",
  artifactRetentionDays: 30,
  settings: {},
  createdAt: NOW,
  updatedAt: NOW,
};

const PROJECT_B: Project = {
  id: "p-gs",
  name: "GameStudio",
  slug: "gamestudio",
  description: "自举工作台",
  engineType: "web",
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

function makeBrowserPlugin(): StudioPluginRecord {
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
    installed: true,
    enabled: true,
    status: "active",
    config: {},
    installedAt: NOW,
    updatedAt: NOW,
  };
}

function installFetch(options?: { pendingOnProjectB?: boolean }) {
  const pendingOnB = options?.pendingOnProjectB ?? true;
  const needsYouItems = pendingOnB
    ? [
        {
          id: "ny-b-1",
          source: "work_item",
          projectId: PROJECT_B.id,
          projectName: PROJECT_B.name,
          title: "确认发布包签名",
          summary: "等待拍板",
          status: "waiting_for_user",
          createdAt: NOW,
        },
      ]
    : [];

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
      return jsonResponse({ projects: [PROJECT_A, PROJECT_B] });
    }
    if (pathname === "/api/plugins") {
      return jsonResponse({ plugins: [makeBrowserPlugin()] });
    }
    if (pathname === "/api/studio/overview") {
      return jsonResponse({
        generatedAt: NOW,
        filter: "all",
        totals: {
          totalProjects: 2,
          activeProjects: 2,
          attentionProjects: needsYouItems.length > 0 ? 1 : 0,
          runningProjects: 1,
          runningAgents: 1,
          needsYou: needsYouItems.length,
          todaySpendUsd: 0.4,
          budgetRemainingPct: 92,
        },
        projects: [],
        needsYouWorkItems: [],
      });
    }
    if (pathname === "/api/dispatch/overview") {
      return jsonResponse({
        projects: [
          {
            projectId: PROJECT_A.id,
            projectName: PROJECT_A.name,
            runningCount: 1,
            pendingDecisionCount: 0,
          },
          {
            projectId: PROJECT_B.id,
            projectName: PROJECT_B.name,
            runningCount: 0,
            pendingDecisionCount: pendingOnB ? 1 : 0,
          },
        ],
        pendingDecisions: [],
      });
    }
    if (pathname === "/api/org/inbox") {
      return jsonResponse({
        memberId: "m-owner",
        needsYouItems,
        assignedToMeItems: [],
        ownedByMeItems: [],
        unclaimedItems: [],
        unreadDecisions: needsYouItems.length,
        deliveries: [],
        directorDigests: [],
        pendingMemberProposals: [],
      });
    }
    if (pathname.endsWith("/org/members")) {
      return jsonResponse({
        members: [
          {
            memberId: "m-dir",
            projectId: PROJECT_A.id,
            kind: "bot",
            orgRole: "director",
            displayName: "Nova",
            enabled: true,
          },
          {
            memberId: "m-kiro",
            projectId: PROJECT_A.id,
            kind: "bot",
            orgRole: "member",
            displayName: "Kiro",
            title: "核心逻辑",
            enabled: true,
          },
        ],
      });
    }
    if (pathname.endsWith("/org/threads")) {
      return jsonResponse({
        threads: [
          {
            id: "th-sync",
            projectId: PROJECT_A.id,
            kind: "channel",
            title: "核心玩法同步",
            archivedAt: null,
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
      });
    }
    if (pathname.endsWith("/knowledge")) {
      return jsonResponse({ workspaceRoot: "/repo", counts: { all: 0 }, items: [] });
    }
    if (pathname.endsWith("/work-items")) {
      return jsonResponse({ items: [] });
    }
    if (pathname.endsWith("/dispatch")) {
      return jsonResponse({
        thread: {
          projectId: PROJECT_A.id,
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
      templates: [],
      archetypes: [],
      runs: [],
      discussions: [],
      users: [],
      plugins: [],
      items: [],
    });
  });
}

function makePartialStudio(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    projects: [PROJECT_A, PROJECT_B],
    selectedProjectId: PROJECT_A.id,
    activeTab: "chat",
    projectViewMode: "overview",
    rightDockOpen: false,
    rightDockTabs: [],
    activeRightDockTab: null,
    activeRightDockTabId: null,
    rightDockWide: false,
    studioPlugins: [makeBrowserPlugin()],
    openRightDockPane: vi.fn(() => "rd-1"),
    openRightDock: vi.fn(),
    closeRightDock: vi.fn(),
    openSettings: vi.fn(),
    setActiveTab: vi.fn(),
    ...overrides,
  } as unknown as StudioContextValue;
}

describe("3+1 SpatialLayoutStateV5 & Overflow Priority Cascade", () => {
  it("exports v5 default widths synced with panel-layout.ts", () => {
    expect(DEFAULT_COL2_WIDTH).toBe(260);
    expect(MIN_COL2_WIDTH).toBe(220);
    expect(DEFAULT_COL4_WIDTH).toBe(400);
    expect(MIN_COL4_WIDTH).toBe(320);
    expect(MIN_COL4_WIN_FRAMELESS_WIDTH).toBe(340);
    expect(DEFAULT_LEFT_SIDEBAR_WIDTH).toBe(260);
    expect(MIN_LEFT_SIDEBAR_WIDTH).toBe(220);
    expect(DEFAULT_RIGHT_PANEL_WIDTH).toBe(400);
    expect(MIN_RIGHT_PANEL_WIDTH).toBe(320);
  });

  it("matches exact pixel budgets at 1920, 1440, 1280, 1024 and mobile <1024", () => {
    const base = { ...DEFAULT_SPATIAL_LAYOUT_V5 };

    // 1440 default: 52 + 260 + 1128 + 0
    const d1440 = resolveSpatialLayoutV5({ viewportWidth: 1440, state: base });
    expect(d1440.col1Width).toBe(52);
    expect(d1440.col2Width).toBe(260);
    expect(d1440.col3Width).toBe(1128);
    expect(d1440.col4Width).toBe(0);
    expect(d1440.col3Width / 1440).toBeGreaterThanOrEqual(0.78);

    // 1440 3+1 full open: 52 + 260 + 728 + 400
    const full1440 = resolveSpatialLayoutV5({
      viewportWidth: 1440,
      state: setCol4OpenState(base, true),
    });
    expect(full1440.col1Width).toBe(52);
    expect(full1440.col2Width).toBe(260);
    expect(full1440.col3Width).toBe(728);
    expect(full1440.col4Width).toBe(400);

    // 1920 expanded C1 + C4 480 stays expanded (>1680)
    const exp1920 = resolveSpatialLayoutV5({
      viewportWidth: 1920,
      state: setCol4OpenState(
        { ...setCol1UserExpanded(base, true), col4DesiredWidth: 480 },
        true,
      ),
    });
    expect(exp1920.col1Width).toBe(COL1_EXPANDED_WIDTH);
    expect(exp1920.col1AutoCollapsed).toBe(false);
    expect(exp1920.col3Width).toBe(1000);

    // 1280 compact 3+1: default Col 4 converges to 360px (52 + 260 + 608 + 360)
    const default1280 = resolveSpatialLayoutV5({
      viewportWidth: 1280,
      state: setCol4OpenState(base, true),
    });
    expect(default1280.col1Width).toBe(52);
    expect(default1280.col2Width).toBe(260);
    expect(default1280.col4Width).toBe(360);
    expect(default1280.col3Width).toBe(608);

    // Windows frameless default (440) at 1280 also converges to 360 (>= 340)
    const winDefault1280 = resolveSpatialLayoutV5({
      viewportWidth: 1280,
      state: setCol4OpenState({ ...base, col4DesiredWidth: 440 }, true),
      isWinFrameless: true,
    });
    expect(winDefault1280.col4Width).toBe(360);
    expect(winDefault1280.col3Width).toBe(608);

    // 1280 compact 3+1: shrinks Col 2 / Col 4 to protect Col 3 >= 520
    const c1280 = resolveSpatialLayoutV5({
      viewportWidth: 1280,
      state: setCol4OpenState({ ...base, col4DesiredWidth: 500 }, true),
    });
    expect(c1280.col1Width + c1280.col2Width + c1280.col3Width + c1280.col4Width).toBe(1280);
    expect(c1280.col3Width).toBeGreaterThanOrEqual(MIN_COL3_COMFORT_WIDTH);

    // 1024 narrow desktop + Col 4 360: Col 2 stays visible (non-collapsible, min 220px), Col 4 shrinks to protect Col 3
    const n1024 = resolveSpatialLayoutV5({
      viewportWidth: 1024,
      state: setCol4OpenState({ ...base, col4DesiredWidth: 360 }, true),
    });
    expect(n1024.col1Width).toBe(COL1_RAIL_WIDTH);
    expect(n1024.col2EffectiveOpen).toBe(true);
    expect(n1024.col2Width).toBe(MIN_COL2_WIDTH);
    expect(n1024.col2AutoCollapsed).toBe(false);
    expect(n1024.col1Width + n1024.col2Width + n1024.col3Width + n1024.col4Width).toBe(1024);
    expect(n1024.col3Width).toBeGreaterThanOrEqual(MIN_COL3_HARD_FLOOR);

    // Windows frameless enforces min Col 4 = 340px
    const win1024 = resolveSpatialLayoutV5({
      viewportWidth: 1024,
      state: setCol4OpenState({ ...base, col4DesiredWidth: 320 }, true),
      isWinFrameless: true,
    });
    expect(win1024.col4Width).toBeGreaterThanOrEqual(MIN_COL4_WIN_FRAMELESS_WIDTH);
    expect(win1024.col3Width).toBeGreaterThanOrEqual(MIN_COL3_HARD_FLOOR);

    // Mobile < 1024
    const mobile = resolveSpatialLayoutV5({ viewportWidth: 390, state: base });
    expect(mobile.isMobile).toBe(true);
    expect(mobile.col1Width).toBe(0);
    expect(mobile.col2Width).toBe(0);
    expect(mobile.col3Width).toBe(390);
  });

  it("auto-collapses Col 1 (180 -> 52px) when col4Open && vw <= 1680 and restores 180px without mutating col1UserPrefExpanded", () => {
    const expandedPref = setCol1UserExpanded(DEFAULT_SPATIAL_LAYOUT_V5, true);
    const withDockOpen = resolveSpatialLayoutV5({
      viewportWidth: 1440,
      state: setCol4OpenState(expandedPref, true),
    });
    expect(withDockOpen.col1Width).toBe(52);
    expect(withDockOpen.col1EffectiveMode).toBe("rail");
    expect(withDockOpen.col1AutoCollapsed).toBe(true);
    expect(withDockOpen.appliedTiers).toContain(1);
    expect(expandedPref.col1UserPrefExpanded).toBe(true);

    const afterDockClose = resolveSpatialLayoutV5({
      viewportWidth: 1440,
      state: setCol4OpenState(expandedPref, false),
    });
    expect(afterDockClose.col1Width).toBe(180);
    expect(afterDockClose.col1EffectiveMode).toBe("expanded");
    expect(afterDockClose.col1AutoCollapsed).toBe(false);
  });

  it("persists width preferences in localStorage, ignores col2UserPrefOpen:false, and always forces col4Open false on cold start", () => {
    const memory = new Map<string, string>();
    const storage = {
      getItem: (k: string) => memory.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memory.set(k, v);
      },
    };
    const next = setCol4OpenState(
      setCol2UserOpen(
        setCol1UserExpanded({ ...DEFAULT_SPATIAL_LAYOUT_V5, col2DesiredWidth: 288, col4DesiredWidth: 440 }, true),
        false,
      ),
      true,
    );
    writePersistedSpatialLayoutV5(next, storage);
    expect(memory.has(SPATIAL_LAYOUT_V5_STORAGE_KEY)).toBe(true);

    // Without explicit default mode key, cold start stays on 52px rail; Col 2 ignores collapse
    const restoredDefault = readPersistedSpatialLayoutV5(storage);
    expect(restoredDefault.col1UserPrefExpanded).toBe(false);
    expect(restoredDefault.col1Mode).toBe("rail");
    expect(restoredDefault.col2UserPrefOpen).toBe(true);
    expect(restoredDefault.col2Open).toBe(true);
    expect(restoredDefault.col2DesiredWidth).toBe(288);
    expect(restoredDefault.col4DesiredWidth).toBe(440);
    expect(restoredDefault.col4Open).toBe(false);

    // Setting explicit cold-start default key expands Col 1
    memory.set("gamestudio_col1_default_mode", "expanded");
    const restoredExpanded = readPersistedSpatialLayoutV5(storage);
    expect(restoredExpanded.col1UserPrefExpanded).toBe(true);
    expect(restoredExpanded.col1Mode).toBe("expanded");
  });

  it("formats and matches ⌘B/Ctrl+B and ⌘⇧\\/Ctrl+Shift+\\ shortcuts", () => {
    expect(formatCol2ToggleShortcut({ isMac: true })).toBe("⌘B");
    expect(formatCol2ToggleShortcut({ isMac: false })).toBe("Ctrl+B");
    expect(formatCol1ToggleShortcut({ isMac: true })).toBe("⌘⇧\\");
    expect(formatCol1ToggleShortcut({ isMac: false })).toBe("Ctrl+Shift+\\");

    expect(
      matchesCol2ToggleShortcut({
        metaKey: true,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        key: "b",
        code: "KeyB",
      }),
    ).toBe(true);
    expect(
      matchesCol1ToggleShortcut({
        metaKey: false,
        ctrlKey: true,
        shiftKey: true,
        altKey: false,
        key: "|",
        code: "Backslash",
      }),
    ).toBe(true);
  });

  it("registers all required Wave 1 & Wave 2 Lucide icons and computes crisp project monograms", () => {
    for (const icon of [
      "check-check",
      "user-plus",
      "rotate-cw",
      "gantt-chart",
      "bookmark",
      "clipboard-check",
      "folder-plus",
      "sliders-horizontal",
      "list-filter",
      "message-square-plus",
    ] as const) {
      expect(STUDIO_ICON_REGISTRY[icon], icon).toBeDefined();
    }
    expect(getProjectMonogram({ name: "3DBubbleShoter", slug: "3d-bubble" })).toBe("3B");
    expect(getProjectMonogram({ name: "GameStudio", slug: "gs" })).toBe("GS");
    expect(getProjectMonogram({ name: "星际幸存者", slug: "star" })).toBe("星");
  });
});

describe("RightDockUtilityCluster [+] Tool-Menu Fix & 运行中控台 Rename", () => {
  it("renders ONLY 1 collapsed [◫] toggle when closed, hides when expanded, and removes legacy 3 buttons", async () => {
    const user = userEvent.setup();
    const openRightDock = vi.fn();
    const closeRightDock = vi.fn();
    const { rerender } = render(
      <StudioContext.Provider
        value={makePartialStudio({
          rightDockOpen: false,
          rightDockTabs: [],
          openRightDock,
          closeRightDock,
        })}
      >
        <HeaderUtilityClusterProvider>
          <RightDockUtilityCluster />
        </HeaderUtilityClusterProvider>
      </StudioContext.Provider>,
    );

    expect(screen.queryByTestId("header-tool-browser")).toBeNull();
    expect(screen.queryByTestId("header-tool-preview")).toBeNull();
    expect(screen.queryByTestId("header-tool-add-pane")).toBeNull();
    expect(screen.getByTestId("header-tool-dock-toggle")).toBeInTheDocument();
    expect(screen.getByTestId("header-tool-dock-toggle")).toHaveAttribute(
      "aria-label",
      "打开辅助面板",
    );

    await user.click(screen.getByTestId("header-tool-dock-toggle"));
    expect(openRightDock).toHaveBeenCalledTimes(1);

    // >0 tabs + dock open -> Col 3 hides toggle to prevent duplicate
    rerender(
      <StudioContext.Provider
        value={makePartialStudio({
          rightDockOpen: true,
          rightDockTabs: [
            {
              id: "t1",
              kind: "browser",
              singletonKey: "browser:default",
              payload: {},
              openedAt: NOW,
            },
          ],
          activeRightDockTab: {
            id: "t1",
            kind: "browser",
            singletonKey: "browser:default",
            payload: {},
            openedAt: NOW,
          },
          openRightDock,
          closeRightDock,
        })}
      >
        <RightDockUtilityCluster />
      </StudioContext.Provider>,
    );

    expect(screen.queryByTestId("header-tool-dock-toggle")).toBeNull();
    expect(screen.queryByTestId("right-dock-utility-cluster")).toBeNull();
  });

  it("renames project_overview to 运行中控台 in builtin registry and prunes it from RightDockEmptyState", () => {
    ensureBuiltinRightDockPanesRegistered();
    const def = defaultRightDockPaneRegistry.get("project_overview");
    expect(def?.defaultTitle).toBe("运行中控台");
    expect(def?.ariaLabel).toBe("项目运行中控台");

    render(
      <RightDockEmptyState
        projectId={PROJECT_A.id}
        projectName={PROJECT_A.name}
        onOpenPane={vi.fn()}
      />,
    );
    expect(screen.getByTestId("right-dock-empty-open-browser")).toBeInTheDocument();
    expect(screen.getByTestId("right-dock-empty-open-preview")).toBeInTheDocument();
    expect(screen.getByTestId("right-dock-empty-open-connectors")).toBeInTheDocument();
    expect(screen.queryByTestId("right-dock-empty-open-overview")).toBeNull();
    expect(screen.queryByTestId("right-dock-empty-open-trace")).toBeNull();
  });
});

describe("3+1 Shell Integration: PrimaryIconRail, Col2DomainHost, 8 Slots & Windows Safe Area", () => {
  const originalWs = globalThis.WebSocket;
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    resetAllProjectsSubViewForTests();
    resetInboxCategoryFilterForTests();
    delete document.documentElement.dataset.desktopShell;
    delete document.documentElement.dataset.desktopPlatform;
    delete (window as unknown as Record<string, unknown>).gsDesktop;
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
    delete (window as unknown as Record<string, unknown>).gsDesktop;
    vi.restoreAllMocks();
  });

  it("renders 7-domain rail with sole numeric badge, top-left All Projects scope switcher preserving activeDomain, pins Col 1 in settings, enforces C1 preview, and toggles Col 2/Col 1 via shortcuts", async () => {
    window.localStorage.setItem("gamestudio_selected_project_id", PROJECT_A.id);
    installFetch({ pendingOnProjectB: true });
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <App />
      </ToastProvider>,
    );

    const rail = await screen.findByTestId("primary-icon-rail");
    const zoneB = within(rail).getByTestId("primary-rail-zone-b");
    const zoneBButtons = Array.from(zoneB.querySelectorAll("button[data-rail-domain]"));
    expect(zoneBButtons).toHaveLength(7);
    expect(zoneBButtons.map((b) => b.getAttribute("data-rail-domain"))).toEqual([
      "inbox",
      "comm",
      "tasks",
      "board",
      "docs",
      "team",
      "preview",
    ]);
    // R5: Zone A has NO rail-expand-toggle button (replaced by right-edge drag handle); Zone C holds ONLY single Owner avatar
    const zoneA = within(rail).getByTestId("primary-rail-zone-a");
    expect(within(zoneA).queryByTestId("rail-expand-toggle")).toBeNull();
    expect(within(rail).getByTestId("col1-resize-handle")).toBeInTheDocument();
    const zoneC = within(rail).getByTestId("primary-rail-zone-c");
    expect(within(zoneC).getByTestId("account-menu-trigger")).toBeInTheDocument();
    expect(within(zoneC).queryByTestId("rail-expand-toggle")).toBeNull();
    expect(within(rail).queryByTestId("v1-nav-all-projects")).toBeNull();
    expect(within(rail).queryByTestId("rail-tool-browser")).toBeNull();
    expect(within(rail).queryByTestId("rail-tool-trace")).toBeNull();
    expect(within(rail).queryByTestId("v1-footer-notifications-btn")).toBeNull();
    expect(within(rail).queryByTestId("v1-footer-settings-btn")).toBeNull();

    // Sole numeric badge on Inbox
    await waitFor(() => {
      expect(within(rail).getByTestId("v1-nav-inbox-badge")).toHaveTextContent("1");
    });
    expect(within(rail).getByTestId("project-switcher-other-pending-dot")).toBeInTheDocument();

    // Switch through all 7 single-project domains
    expect(await screen.findByTestId("col2-work-panel")).toBeInTheDocument();

    await user.click(within(rail).getByTestId("v1-nav-inbox"));
    expect(await screen.findByTestId("col2-inbox-panel")).toBeInTheDocument();

    await user.click(within(rail).getByTestId("rail-nav-comm"));
    expect(await screen.findByTestId("col2-chat-panel")).toBeInTheDocument();

    await user.click(within(rail).getByTestId("rail-nav-tasks"));
    expect(await screen.findByTestId("col2-work-panel")).toBeInTheDocument();

    await user.click(within(rail).getByTestId("rail-nav-docs"));
    expect(await screen.findByTestId("col2-docs-panel")).toBeInTheDocument();

    await user.click(within(rail).getByTestId("project-view-tab-team"));
    expect(await screen.findByTestId("col2-team-panel")).toBeInTheDocument();

    // C1: Preview switches center only, RightDock stays closed
    await user.click(within(rail).getByTestId("v1-nav-preview"));
    expect(await screen.findByTestId("col2-preview-panel")).toBeInTheDocument();
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();

    // Top-left switcher: All Projects option at the VERY TOP preserves activeDomain (stay on inbox)
    await user.click(within(rail).getByTestId("v1-nav-inbox"));
    expect(await screen.findByTestId("col2-inbox-panel")).toBeInTheDocument();
    await user.click(within(rail).getByTestId("project-switcher-trigger"));
    const pop = await screen.findByTestId("project-switcher-popover");
    const firstMenuItem = pop.querySelector('.gs-v2-switcher-list [role="menuitem"]');
    expect(firstMenuItem).toHaveAttribute("data-testid", "project-switcher-all-projects");
    await user.click(within(pop).getByTestId("project-switcher-all-projects"));
    expect(await screen.findByTestId("col2-inbox-panel")).toBeInTheDocument();
    expect(within(rail).getByTestId("project-switcher-trigger")).toHaveAttribute(
      "data-scope",
      "all",
    );

    // All Projects responds across board (GlobalOverview only, no workflows/studio), tasks, docs, preview, comm, and team (5 governance tools incl. 通用能力库 & 工作流编排)
    await user.click(within(rail).getByTestId("project-view-tab-board"));
    expect(await screen.findByTestId("global-overview-view")).toBeInTheDocument();
    const globalBoardCol2 = await screen.findByTestId("col2-global-board-panel");
    expect(within(globalBoardCol2).getByTestId("col2-studio-tool-overview")).toBeInTheDocument();
    expect(within(globalBoardCol2).getByTestId("col2-studio-tool-cross_board")).toBeInTheDocument();
    expect(within(globalBoardCol2).queryByTestId("col2-studio-tool-workflows")).toBeNull();
    expect(within(globalBoardCol2).queryByTestId("col2-studio-tool-studio")).toBeNull();

    await user.click(within(rail).getByTestId("rail-nav-tasks"));
    expect(await screen.findByTestId("all-projects-tasks-view")).toBeInTheDocument();

    await user.click(within(rail).getByTestId("rail-nav-docs"));
    expect(await screen.findByTestId("all-projects-docs-view")).toBeInTheDocument();

    await user.click(within(rail).getByTestId("v1-nav-preview"));
    expect(await screen.findByTestId("all-projects-preview-view")).toBeInTheDocument();
    expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();

    await user.click(within(rail).getByTestId("rail-nav-comm"));
    expect(await screen.findByTestId("col2-global-comm-panel")).toBeInTheDocument();

    await user.click(within(rail).getByTestId("project-view-tab-team"));
    const studioPanel = await screen.findByTestId("col2-global-team-panel");
    expect(within(studioPanel).queryByTestId("col2-studio-group-collab")).toBeNull();
    expect(within(studioPanel).getByTestId("col2-studio-tool-capabilities")).toHaveTextContent(
      "通用能力库",
    );
    expect(within(studioPanel).getByTestId("col2-studio-tool-workflows")).toHaveTextContent(
      "工作流编排",
    );
    expect(studioPanel.querySelectorAll("button[data-testid^='col2-studio-tool-']")).toHaveLength(
      5,
    );

    // Settings via Codex avatar menu keeps Col 1 pinned and shows shortcut hint
    await user.click(within(rail).getByTestId("account-menu-trigger"));
    const acctMenu = await screen.findByTestId("account-menu-popover");
    expect(acctMenu).toHaveAttribute("data-popover-placement", "top-start");
    expect(acctMenu.className).not.toContain("bottom-3");
    expect(acctMenu.style.left).toBe("8px");
    expect(acctMenu.style.bottom).toBe("52px");
    const settingsMenuItem = within(acctMenu).getByTestId("nav-settings");
    expect(settingsMenuItem).toHaveTextContent("设置");
    expect(settingsMenuItem.textContent).toMatch(/⌘,|Ctrl\+,/);
    await user.click(settingsMenuItem);
    expect(await screen.findByTestId("col2-settings-panel")).toBeInTheDocument();
    expect(screen.getByTestId("primary-icon-rail")).toBeInTheDocument();
    expect(screen.getByTestId("v1-settings-sidebar")).toBeInTheDocument();

    // Return to workspace and confirm ⌘, / Ctrl+, opens Settings directly
    await user.click(within(screen.getByTestId("v1-settings-sidebar")).getByTestId("settings-back-to-workspace"));
    await waitFor(() => {
      expect(screen.queryByTestId("v1-settings-sidebar")).toBeNull();
    });
    fireEvent.keyDown(window, { key: ",", code: "Comma", metaKey: true });
    expect(await screen.findByTestId("col2-settings-panel")).toBeInTheDocument();

    // R5: Col 2 has NO collapse/restore button and ignores ⌘B; only resize handle remains
    expect(screen.queryByTestId("sidebar-collapse-button")).toBeNull();
    expect(screen.queryByTestId("col3-restore-col2-btn")).toBeNull();
    expect(screen.getByTestId("left-sidebar-resize-handle")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "b", metaKey: true });
    expect(screen.getByTestId("col2-domain-host")).toBeInTheDocument();

    // ⌘⇧\ toggles Col 1 rail <-> expanded
    expect(rail).toHaveAttribute("data-col1-mode", "rail");
    fireEvent.keyDown(window, { key: "|", code: "Backslash", metaKey: true, shiftKey: true });
    expect(screen.getByTestId("primary-icon-rail")).toHaveAttribute("data-col1-mode", "expanded");
  });

  it("focuses ContextualMasterListShell search on '/' and clears + blurs on Escape", async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <ContextualMasterListShell
        title="工作项"
        count={4}
        searchPlaceholder="搜索..."
        searchValue=""
        onSearchChange={onChange}
      >
        <div>row</div>
      </ContextualMasterListShell>,
    );

    const input = screen.getByTestId("col2-search-input");
    fireEvent.keyDown(window, { key: "/" });
    expect(document.activeElement).toBe(input);

    rerender(
      <ContextualMasterListShell
        title="工作项"
        count={4}
        searchPlaceholder="搜索..."
        searchValue="物理"
        onSearchChange={onChange}
      >
        <div>row</div>
      </ContextualMasterListShell>,
    );
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onChange).toHaveBeenCalledWith("");
    expect(document.activeElement).not.toBe(input);
  });

  it("updates data-col4-open attribute for dynamic Windows 138px inset and preserves 1fe9316 CSS invariants", async () => {
    (window as unknown as Record<string, unknown>).gsDesktop = {
      runtime: "electron",
      platform: "win32",
      invoke: vi.fn(async () => null),
      listen: vi.fn(() => () => {}),
    };
    installFetch({ pendingOnProjectB: false });
    render(
      <ToastProvider>
        <App />
      </ToastProvider>,
    );

    const shell = await screen.findByTestId("spatial-shell-v5");
    expect(shell).toHaveAttribute("data-col4-open", "false");
    expect(screen.getByTestId("rail-nav-docs").getAttribute("title")).toMatch(/^文档(\s|\(|$)/);
    expect(screen.getByTestId("rail-nav-docs").getAttribute("title")).not.toContain("报告 · Wiki");
    expect(screen.getByTestId("v1-sidebar-search-trigger").getAttribute("title")).toContain(
      "Ctrl+K",
    );

    // Opening browser in Col 4 flips data-col4-open to "true"
    fireEvent.keyDown(window, { key: "B", ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      expect(shell).toHaveAttribute("data-col4-open", "true");
    });

    const layoutCss = fs.readFileSync(
      path.join(WEB_ROOT, "src/styles/layout-3plus1.css"),
      "utf8",
    );
    expect(layoutCss).toContain('[data-col4-open="false"]');
    expect(layoutCss).toContain('[data-col4-open="true"]');
    expect(layoutCss).toContain("--gs-nonmac-electron-inset-r");

    const indexCss = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");
    expect(indexCss).toMatch(/html,\s*body,\s*#root\s*\{[^}]*overflow:\s*hidden\s*;/s);
    expect(indexCss).toMatch(/\.gs-main-canvas\s*\{[^}]*position:\s*relative\s*;/s);
    expect(indexCss).toMatch(/\.gs-switch-control\s*\{[^}]*position:\s*relative\s*;/s);
  });

  it("anchors account-menu-popover directly above the bottom-left avatar trigger in both collapsed and expanded rail modes", async () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1440,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 900,
    });
    window.localStorage.setItem("gamestudio_selected_project_id", PROJECT_A.id);
    installFetch({ pendingOnProjectB: false });
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <App />
      </ToastProvider>,
    );

    const rail = await screen.findByTestId("primary-icon-rail");
    let triggerRect = {
      left: 10,
      top: 856,
      right: 42,
      bottom: 888,
      width: 32,
      height: 32,
      x: 10,
      y: 856,
      toJSON: () => ({}),
    };
    const origGetRect = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.getAttribute("data-testid") === "account-menu-trigger") {
        return triggerRect as DOMRect;
      }
      return origGetRect.call(this);
    });

    const triggerCollapsed = within(rail).getByTestId("account-menu-trigger");
    await user.click(triggerCollapsed);
    const popoverCollapsed = await screen.findByTestId("account-menu-popover");
    expect(popoverCollapsed).toHaveAttribute("data-popover-placement", "top-start");
    expect(popoverCollapsed.className).not.toContain("bottom-3");
    expect(popoverCollapsed.style.left).toBe("10px");
    expect(popoverCollapsed.style.bottom).toBe("52px");
    expect(popoverCollapsed.style.maxHeight).toBe("840px");

    // Close menu, expand rail to 180px, reopen and verify alignment directly above expanded trigger
    await user.click(within(rail).getByTestId("account-menu-trigger"));
    await waitFor(() => {
      expect(screen.queryByTestId("account-menu-popover")).toBeNull();
    });
    fireEvent.doubleClick(within(rail).getByTestId("col1-resize-handle"));
    expect(rail).toHaveAttribute("data-col1-mode", "expanded");

    triggerRect = {
      left: 8,
      top: 856,
      right: 172,
      bottom: 888,
      width: 164,
      height: 32,
      x: 8,
      y: 856,
      toJSON: () => ({}),
    };
    const triggerExpanded = within(rail).getByTestId("account-menu-trigger");
    await user.click(triggerExpanded);
    const popoverExpanded = await screen.findByTestId("account-menu-popover");
    expect(popoverExpanded).toHaveAttribute("data-popover-placement", "top-start");
    expect(popoverExpanded.style.left).toBe("8px");
    expect(popoverExpanded.style.bottom).toBe("52px");
    expect(popoverExpanded.style.maxHeight).toBe("840px");
  });
});
