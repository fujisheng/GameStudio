import fs from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUILTIN_BROWSER_PLUGIN_ID, type DirectorDailyDigest, type Project, type ProjectOrgMember, StudioPluginManifestSchema, type StudioPluginRecord, type User } from "@gamestudio/protocol";
import { App } from "../src/App";
import { ToastProvider } from "../src/components/ui/Toast";
import { STUDIO_ICON_REGISTRY } from "../src/components/icons";
import { getProjectMonogram } from "../src/components/v3/shell/PrimaryIconRail";
import { resetAllProjectsSubViewForTests, resetInboxCategoryFilterForTests } from "../src/components/v3/shell/Col2DomainHost";
import { ContextualMasterListShell } from "../src/components/v3/shell/ContextualMasterListShell";
import { ensureBuiltinRightDockPanesRegistered, HeaderUtilityClusterProvider, RightDockUtilityCluster } from "../src/components/right-dock";
import { RightDockEmptyState } from "../src/components/v3/dock/RightDockEmptyState";
import { defaultRightDockPaneRegistry, RightDockActionsContext } from "../src/lib/right-dock";
import { COL1_EXPANDED_WIDTH, COL1_RAIL_WIDTH, DEFAULT_COL2_WIDTH, DEFAULT_COL4_WIDTH, DEFAULT_SPATIAL_LAYOUT_V5, MIN_COL2_WIDTH, MIN_COL3_COMFORT_WIDTH, MIN_COL3_HARD_FLOOR, MIN_COL4_WIDTH, MIN_COL4_WIN_FRAMELESS_WIDTH, readPersistedSpatialLayoutV5, resolveSpatialLayoutV5, setCol1UserExpanded, setCol2UserOpen, setCol4OpenState, SPATIAL_LAYOUT_V5_STORAGE_KEY, toggleCol2UserOpen, writePersistedSpatialLayoutV5 } from "../src/lib/spatial-layout-v5";
import { DEFAULT_LEFT_SIDEBAR_WIDTH, DEFAULT_RIGHT_PANEL_WIDTH, DESKTOP_FIXED_CHROME_WIDTH, DESKTOP_PROJECT_RAIL_WIDTH, DESKTOP_UTILITY_RAIL_WIDTH, MIN_LEFT_SIDEBAR_WIDTH, MIN_MAIN_CANVAS_WIDTH, MIN_RIGHT_PANEL_WIDTH, resolveEffectivePanelWidths } from "../src/lib/panel-layout";
import { formatCol1ToggleShortcut, formatCol2ToggleShortcut, matchesCol1ToggleShortcut, matchesCol2ToggleShortcut } from "../src/lib/platform-shortcuts";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { SupervisorReportView } from "../src/components/v3/comm/SupervisorReportView";
import { MemberChatView } from "../src/components/v3/comm/MemberChatView";
import { GroupChatView } from "../src/components/v3/comm/GroupChatView";
import { AllProjectsCommView } from "../src/components/v3/global/AllProjectsCommView";
import { GlobalCommCol2Panel } from "../src/components/v3/global/GlobalCommCol2Panel";
import { CommandPalette } from "../src/components/v3/overlays/CommandPalette";
import { MobileGovernanceHubView } from "../src/components/v3/mobile/MobileGovernanceHubView";
import { StudioCenterCol2Panel } from "../src/components/v3/shell/col2/StudioCenterCol2Panel";
import { api } from "../src/lib/api";
import * as threadsApi from "../src/lib/api-v3/threads";
import type { OrgThreadV3 } from "../src/lib/api-v3/threads";
import { resolveInitialStudioTab } from "../src/lib/mobile-navigation";
import { UI_HELP_COPY } from "../src/lib/ui-help-copy";
import { getAllProjectsInlineState, getAllProjectsSubViewSnapshot, setAllProjectsCommSubView, setGlobalCommTarget } from "../src/lib/v3/workspace-scope";
import { ChatStreamAvatar, resolveCurrentUserChatIdentity, resolveOtherHumanOrBotIdentity } from "../src/components/chat/ChatSenderIdentity";
import { AddMemberModal } from "../src/components/team/AddMemberModal";
import { SupervisorBriefCard } from "../src/components/v3/comm/SupervisorBriefCard";

describe("[layout-3plus1-shell]", () => {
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

      // Option 2A: Single-project A has 0 unread while B has 1 -> badge hidden in A, other-project dot shown
      await waitFor(() => {
        expect(within(rail).queryByTestId("v1-nav-inbox-badge")).toBeNull();
        expect(within(rail).getByTestId("project-switcher-other-pending-dot")).toBeInTheDocument();
      });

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
      await waitFor(() => {
        expect(within(rail).getByTestId("v1-nav-inbox-badge")).toHaveTextContent("1");
      });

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
});

describe("[trial-polish-r5-shell]", () => {
  const NOW = 1_766_800_000_000;

  const TEST_USER: User = {
    id: "u-r5",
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
    id: "p-r5-a",
    name: "星际幸存者",
    slug: "star-survivor",
    description: "动作射击",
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
    id: "p-r5-b",
    name: "潮汐工坊",
    slug: "tide-workshop",
    description: "模拟经营",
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

  const DIRECTOR: ProjectOrgMember = {
    memberId: "m-dir",
    projectId: PROJECT_A.id,
    kind: "bot",
    orgRole: "director",
    displayName: "Nova",
    title: "项目主管",
    enabled: true,
  } as ProjectOrgMember;

  const MEMBER_KIRO: ProjectOrgMember = {
    memberId: "m-kiro",
    projectId: PROJECT_A.id,
    kind: "bot",
    orgRole: "member",
    displayName: "Kiro",
    title: "核心程序",
    enabled: true,
  } as ProjectOrgMember;

  const MEMBER_MOMO: ProjectOrgMember = {
    memberId: "m-momo",
    projectId: PROJECT_A.id,
    kind: "human",
    orgRole: "member",
    displayName: "Momo",
    title: "策划",
    enabled: true,
  } as ProjectOrgMember;

  const SAMPLE_DIGEST: DirectorDailyDigest = {
    projectId: PROJECT_A.id,
    dateKey: "2026-12-28",
    windowHours: 24,
    completed: [{ itemId: "wi-done-1", number: 1, title: "物理校准" }],
    inProgressCount: 2,
    risksAndBlocked: [],
    budgetSummary: {
      ticketsDispatchedInWindow: 3,
      estimatedCostUsd: null,
    },
    projectProgressPct: 45,
  } as unknown as DirectorDailyDigest;

  const GROUP_THREAD: OrgThreadV3 = {
    id: "grp-r5",
    projectId: PROJECT_A.id,
    kind: "channel",
    title: "核心战斗群",
    description: "讨论技能与打击感",
    participants: [DIRECTOR.memberId, MEMBER_KIRO.memberId],
    ownerMemberId: null,
    workItemId: null,
    isPrivate: false,
    settings: { mentionOnly: true },
    version: 1,
    createdByMemberId: "m-owner",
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

  function makePartialStudio(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
    return {
      user: TEST_USER,
      projects: [PROJECT_A, PROJECT_B],
      selectedProjectId: PROJECT_A.id,
      activeTab: "chat",
      projectViewMode: "comm",
      rightDockOpen: false,
      rightDockTabs: [],
      activeRightDockTab: null,
      activeRightDockTabId: null,
      rightDockWide: false,
      studioPlugins: [],
      discussions: [
        {
          id: "disc-legacy-1",
          projectId: PROJECT_A.id,
          title: "旧版讨论室议题",
          status: "active",
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      skills: [],
      members: [DIRECTOR, MEMBER_KIRO, MEMBER_MOMO],
      currentMemberId: "m-owner",
      dispatchOverview: {
        projects: [],
        pendingDecisions: [],
        pendingEvolutionCount: 0,
        globalThread: null,
      },
      inbox: { blockers: [], gates: [] },
      dagByProject: {},
      studioSettings: {},
      orgFeatureFlags: {},
      openRightDockPane: vi.fn(() => "rd-1"),
      openRightDock: vi.fn(),
      closeRightDock: vi.fn(),
      openSettings: vi.fn(),
      setActiveTab: vi.fn(),
      setSelectedDiscussionId: vi.fn(),
      openCreateProjectModal: vi.fn(),
      openProjectView: vi.fn(),
      can: () => true,
      wsStatus: "connected",
      sendShortcut: "enter",
      pendingGlobalMentionProjectIds: [],
      ...overrides,
    } as unknown as StudioContextValue;
  }

  function installAppFetch() {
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
        return jsonResponse({ plugins: [] });
      }
      if (pathname === "/api/studio/overview") {
        return jsonResponse({
          generatedAt: NOW,
          filter: "all",
          totals: {
            totalProjects: 2,
            activeProjects: 2,
            attentionProjects: 0,
            runningProjects: 0,
            runningAgents: 0,
            needsYou: 0,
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
          needsYouItems: [],
          assignedToMeItems: [],
          ownedByMeItems: [],
          unclaimedItems: [],
          unreadDecisions: 0,
          deliveries: [],
          directorDigests: [],
          pendingMemberProposals: [],
        });
      }
      if (pathname.endsWith("/org/members")) {
        return jsonResponse({ members: [DIRECTOR, MEMBER_KIRO, MEMBER_MOMO] });
      }
      if (pathname.endsWith("/org/threads")) {
        return jsonResponse({ threads: [GROUP_THREAD] });
      }
      if (pathname.endsWith("/org/messages")) {
        return jsonResponse({ messages: [] });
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
      if (pathname === "/api/global/dispatch") {
        return jsonResponse({
          thread: {
            id: "global-thread",
            status: "idle",
            dispatcherAgent: "opencode2",
            dispatcherModel: "",
            latestDigest: "",
            lastError: null,
            createdAt: NOW,
            updatedAt: NOW,
          },
          messages: [],
          jobs: [],
        });
      }
      if (pathname === "/api/settings") {
        return jsonResponse({
          settings: {
            outputLanguage: "zh-CN",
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
        reports: [],
      });
    });
  }

  describe("R5 Shell Drag, Header Clean & Discussions Removal", () => {
    const originalWs = globalThis.WebSocket;
    const originalWidth = window.innerWidth;

    beforeEach(() => {
      window.localStorage.clear();
      resetAllProjectsSubViewForTests();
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

    it("Req 1: keeps SupervisorReportView header clean with only single [◫] toggle when collapsed and 0 when expanded, while brief card still opens RightDock", () => {
      const openRightDockPane = vi.fn(() => "rd-1");
      const dockActions = {
        openRightDockPane,
        openExternalLink: vi.fn(),
        openDocument: vi.fn(),
        openWorkItem: vi.fn(),
        openTaskReport: vi.fn(),
        openWorkerSession: vi.fn(),
      };

      const { rerender } = render(
        <StudioContext.Provider value={makePartialStudio({ rightDockOpen: false })}>
          <RightDockActionsContext.Provider value={dockActions as never}>
            <HeaderUtilityClusterProvider>
              <SupervisorReportView
                projectId={PROJECT_A.id}
                directorMember={DIRECTOR}
                initialDigest={SAMPLE_DIGEST}
                chatSlot={<div data-testid="mock-sup-chat">chat</div>}
              />
            </HeaderUtilityClusterProvider>
          </RightDockActionsContext.Provider>
        </StudioContext.Provider>,
      );

      const header = screen.getByTestId("supervisor-report-header");
      expect(within(header).queryByTestId("supervisor-open-overview-dock")).toBeNull();
      expect(within(header).queryByTestId("supervisor-open-director-profile")).toBeNull();
      expect(within(header).queryByText("简报详情")).toBeNull();
      expect(within(header).queryByText("成员列表")).toBeNull();
      const rightSlot = header.querySelector('[data-unified-chat-header-right="true"]');
      expect(rightSlot).not.toBeNull();
      expect(rightSlot!.querySelectorAll("button")).toHaveLength(1);
      expect(within(header).getByTestId("header-tool-dock-toggle")).toBeInTheDocument();

      // Item 128 Track 2: SupervisorReportView no longer injects bottom SupervisorBriefCard
      expect(screen.queryByTestId("supervisor-brief-card")).toBeNull();

      // Standalone SupervisorBriefCard opening a work item link still opens RightDock
      const briefStandalone = render(
        <RightDockActionsContext.Provider value={dockActions as never}>
          <SupervisorBriefCard
            projectId={PROJECT_A.id}
            directorMember={DIRECTOR}
            initialDigest={SAMPLE_DIGEST}
            defaultCollapsed
          />
        </RightDockActionsContext.Provider>,
      );
      fireEvent.click(within(briefStandalone.container).getByTestId("supervisor-brief-toggle"));
      fireEvent.click(within(briefStandalone.container).getByRole("button", { name: /WI-1 物理校准/ }));
      expect(openRightDockPane).toHaveBeenCalledWith({
        kind: "work_item",
        payload: { projectId: PROJECT_A.id, itemId: "wi-done-1" },
      });
      briefStandalone.unmount();

      // When col4Open=true, top-right hides the duplicate toggle completely
      rerender(
        <StudioContext.Provider value={makePartialStudio({ rightDockOpen: true })}>
          <RightDockActionsContext.Provider value={dockActions as never}>
            <HeaderUtilityClusterProvider>
              <SupervisorReportView
                projectId={PROJECT_A.id}
                directorMember={DIRECTOR}
                initialDigest={SAMPLE_DIGEST}
                chatSlot={<div data-testid="mock-sup-chat">chat</div>}
              />
            </HeaderUtilityClusterProvider>
          </RightDockActionsContext.Provider>
        </StudioContext.Provider>,
      );
      const expandedRight = screen
        .getByTestId("supervisor-report-header")
        .querySelector('[data-unified-chat-header-right="true"]');
      expect(expandedRight?.querySelectorAll("button").length ?? 0).toBe(0);
    });

    it("Req 1: keeps MemberChatView header clean with only [◫] and retains profile/new-session/search via leading avatar & title menu", async () => {
      vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
        thread: { id: "dm-1" } as never,
        messages: [],
      });
      const openRightDockPane = vi.fn(() => "rd-mem");
      const dockActions = {
        openRightDockPane,
        openExternalLink: vi.fn(),
        openDocument: vi.fn(),
        openWorkItem: vi.fn(),
        openTaskReport: vi.fn(),
        openWorkerSession: vi.fn(),
      };
      const user = userEvent.setup();
      render(
        <StudioContext.Provider value={makePartialStudio({ rightDockOpen: false })}>
          <RightDockActionsContext.Provider value={dockActions as never}>
            <HeaderUtilityClusterProvider>
              <MemberChatView
                projectId={PROJECT_A.id}
                member={MEMBER_KIRO}
                sessions={[
                  {
                    id: "dm-1",
                    projectId: PROJECT_A.id,
                    kind: "dm",
                    title: "架构沟通",
                    participants: [MEMBER_KIRO.memberId],
                    ownerMemberId: null,
                    workItemId: null,
                    isPrivate: true,
                    version: 1,
                    createdByMemberId: "m-owner",
                    createdAt: NOW,
                    updatedAt: NOW,
                  },
                ]}
                activeThreadId="dm-1"
              />
            </HeaderUtilityClusterProvider>
          </RightDockActionsContext.Provider>
        </StudioContext.Provider>,
      );

      const header = screen.getByTestId("member-chat-header");
      expect(within(header).queryByTestId("member-chat-open-profile-btn")).toBeNull();
      expect(within(header).queryByTestId("member-chat-new-session-btn")).toBeNull();
      expect(within(header).queryByTestId("member-chat-search-toggle")).toBeNull();
      const rightSlot = header.querySelector('[data-unified-chat-header-right="true"]');
      expect(rightSlot?.querySelectorAll("button")).toHaveLength(1);
      expect(within(header).getByTestId("header-tool-dock-toggle")).toBeInTheDocument();

      // Leading avatar opens member profile
      await user.click(within(header).getByTestId("member-chat-leading-profile-btn"));
      expect(openRightDockPane).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "member_profile" }),
      );

      // Title menu retains profile, new session, search
      await user.click(within(header).getByTestId("member-chat-title-trigger"));
      expect(await screen.findByTestId("member-chat-menu-profile")).toBeInTheDocument();
      expect(screen.getByTestId("member-chat-menu-new-session")).toBeInTheDocument();
      expect(screen.getByTestId("member-chat-menu-search")).toBeInTheDocument();
    });

    it("Req 1: keeps GroupChatView header clean with only [◫] and provides member add/remove in group-info-dialog", async () => {
      vi.spyOn(api, "listOrgThreadMessages").mockResolvedValue({
        thread: GROUP_THREAD as never,
        messages: [],
      });
      const updateThreadSpy = vi
        .spyOn(threadsApi, "updateThread")
        .mockImplementation(async (_pid, _tid, patch) => {
          if (patch.addParticipants?.length) {
            return {
              ...GROUP_THREAD,
              participants: [...(GROUP_THREAD.participants ?? []), ...patch.addParticipants],
            };
          }
          if (patch.removeParticipants?.length) {
            return {
              ...GROUP_THREAD,
              participants: (GROUP_THREAD.participants ?? []).filter(
                (id) => !patch.removeParticipants!.includes(id),
              ),
            };
          }
          return { ...GROUP_THREAD, ...patch } as OrgThreadV3;
        });
      const onThreadUpdated = vi.fn();
      const user = userEvent.setup();

      render(
        <StudioContext.Provider value={makePartialStudio({ rightDockOpen: false })}>
          <RightDockActionsContext.Provider
            value={{ openRightDockPane: vi.fn(), openExternalLink: vi.fn() } as never}
          >
            <HeaderUtilityClusterProvider>
              <GroupChatView
                projectId={PROJECT_A.id}
                thread={GROUP_THREAD}
                members={[DIRECTOR, MEMBER_KIRO, MEMBER_MOMO]}
                onThreadUpdated={onThreadUpdated}
              />
            </HeaderUtilityClusterProvider>
          </RightDockActionsContext.Provider>
        </StudioContext.Provider>,
      );

      const header = screen.getByTestId("group-chat-header");
      expect(within(header).queryByTestId("group-search-toggle")).toBeNull();
      expect(within(header).queryByTestId("group-open-thread-dock-btn")).toBeNull();
      expect(within(header).queryByTestId("group-settings-trigger")).toBeNull();
      expect(within(header).queryByText("成员列表")).toBeNull();
      const rightSlot = header.querySelector('[data-unified-chat-header-right="true"]');
      expect(rightSlot?.querySelectorAll("button")).toHaveLength(1);
      expect(within(header).getByTestId("header-tool-dock-toggle")).toBeInTheDocument();

      // Open quiet group info & members modal from title trigger
      await user.click(within(header).getByTestId("group-info-trigger"));
      const dialog = await screen.findByTestId("group-info-dialog");
      expect(within(dialog).getByTestId("group-info-members-section")).toBeInTheDocument();

      await user.click(within(dialog).getByTestId(`group-member-add-${MEMBER_MOMO.memberId}`));
      await waitFor(() => {
        expect(updateThreadSpy).toHaveBeenCalledWith(PROJECT_A.id, GROUP_THREAD.id, {
          addParticipants: [MEMBER_MOMO.memberId],
        });
      });

      await user.click(within(dialog).getByTestId(`group-member-remove-${MEMBER_KIRO.memberId}`));
      await waitFor(() => {
        expect(updateThreadSpy).toHaveBeenCalledWith(PROJECT_A.id, GROUP_THREAD.id, {
          removeParticipants: [MEMBER_KIRO.memberId],
        });
      });
    });

    it("Req 2: removes 方案讨论室 across visible surfaces, keeps 全局调度, and falls back legacy routes safely", async () => {
      const studio = makePartialStudio();

      const { unmount: u1 } = render(
        <StudioContext.Provider value={studio}>
          <GlobalCommCol2Panel projects={[PROJECT_A, PROJECT_B]} />
        </StudioContext.Provider>,
      );
      expect(screen.queryByTestId("col2-studio-tool-discussions")).toBeNull();
      expect(screen.queryByText("方案讨论室")).toBeNull();
      expect(screen.getByTestId("col2-studio-tool-global_chat")).toBeInTheDocument();
      u1();

      const { unmount: u2 } = render(
        <StudioContext.Provider value={studio}>
          <AllProjectsCommView projects={[PROJECT_A, PROJECT_B]} isMobileViewport />
        </StudioContext.Provider>,
      );
      expect(screen.queryByTestId("mobile-global-comm-tab-discussions")).toBeNull();
      expect(screen.queryByTestId("mobile-global-comm-tab-global_chat")).toBeNull();
      expect(screen.queryByText("方案讨论室")).toBeNull();
      expect(await screen.findByTestId("mobile-comm-global-chat-row")).toBeInTheDocument();
      u2();

      const { unmount: u3 } = render(
        <StudioContext.Provider value={studio}>
          <CommandPalette open onClose={vi.fn()} />
        </StudioContext.Provider>,
      );
      expect(screen.queryByText("方案讨论室")).toBeNull();
      expect(screen.getByText("全局调度")).toBeInTheDocument();
      u3();

      const { unmount: u5 } = render(
        <StudioContext.Provider value={studio}>
          <StudioCenterCol2Panel projectId={null} project={null} />
        </StudioContext.Provider>,
      );
      expect(screen.queryByTestId("col2-studio-tool-discussions")).toBeNull();
      expect(screen.queryByText("方案讨论室")).toBeNull();
      expect(screen.getByTestId("col2-studio-tool-global_chat")).toBeInTheDocument();
      u5();

      const { unmount: u6 } = render(
        <MobileGovernanceHubView
          canManageUsers={true}
          onBack={vi.fn()}
          onSelectTool={vi.fn()}
        />,
      );
      expect(screen.queryByText("方案讨论室")).toBeNull();
      expect(screen.getByText("工作流编排")).toBeInTheDocument();
      u6();

      // Graceful fallbacks for stale saved tabs/targets
      expect(
        resolveInitialStudioTab({
          savedTab: "discussions",
          isMobile: false,
          mobileHomeMigrated: true,
        }),
      ).toBe("global_chat");
      expect(
        resolveInitialStudioTab({
          savedTab: "global_discussions",
          isMobile: false,
          mobileHomeMigrated: true,
        }),
      ).toBe("global_chat");
      setGlobalCommTarget({ kind: "discussions" });
      expect(getAllProjectsInlineState().commTarget.kind).toBe("global_chat");
      setAllProjectsCommSubView("discussions");
      expect(getAllProjectsSubViewSnapshot().comm).toBe("global_chat");
    });

    it("Req 3 & 4: spatial layout ignores historical col2Collapsed/col2UserPrefOpen:false and initializes Col 1 strictly from default mode key", () => {
      const memory = new Map<string, string>();
      const storage = {
        getItem: (k: string) => memory.get(k) ?? null,
        setItem: (k: string, v: string) => {
          memory.set(k, v);
        },
      };
      memory.set(
        SPATIAL_LAYOUT_V5_STORAGE_KEY,
        JSON.stringify({
          col1UserPrefExpanded: true,
          col2UserPrefOpen: false,
          col2Collapsed: true,
          col2DesiredWidth: 288,
          col4DesiredWidth: 440,
        }),
      );

      // Without default mode key -> Col 1 defaults to "rail" (52px); Col 2 stays open!
      const restoredDefault = readPersistedSpatialLayoutV5(storage);
      expect(restoredDefault.col1Mode).toBe("rail");
      expect(restoredDefault.col1UserPrefExpanded).toBe(false);
      expect(restoredDefault.col2Open).toBe(true);
      expect(restoredDefault.col2UserPrefOpen).toBe(true);
      expect(restoredDefault.col2DesiredWidth).toBe(288);
      expect(restoredDefault.col4DesiredWidth).toBe(440);
      expect(restoredDefault.col4Open).toBe(false);

      // With default mode key = "expanded" -> cold start expands Col 1
      memory.set("gamestudio_col1_default_mode", "expanded");
      const restoredExpanded = readPersistedSpatialLayoutV5(storage);
      expect(restoredExpanded.col1Mode).toBe("expanded");
      expect(restoredExpanded.col1UserPrefExpanded).toBe(true);

      // writePersistedSpatialLayoutV5 must never overwrite cold-start default key
      writePersistedSpatialLayoutV5(
        setCol1UserExpanded(setCol2UserOpen(restoredExpanded, false), false),
        storage,
      );
      expect(memory.get("gamestudio_col1_default_mode")).toBe("expanded");

      // toggleCol2UserOpen / setCol2UserOpen cannot collapse Col 2
      expect(toggleCol2UserOpen(restoredDefault).col2Open).toBe(true);
      expect(setCol2UserOpen(restoredDefault, false).col2UserPrefOpen).toBe(true);

      // At 1024px with Col 4 open, Col 2 stays visible (never auto-collapsed to 0px)
      const n1024 = resolveSpatialLayoutV5({
        viewportWidth: 1024,
        state: setCol4OpenState(DEFAULT_SPATIAL_LAYOUT_V5, true),
      });
      expect(n1024.col2EffectiveOpen).toBe(true);
      expect(n1024.col2AutoCollapsed).toBe(false);
      expect(n1024.col2Width).toBeGreaterThanOrEqual(220);

      // col4Open && vw <= 1680 still auto-collapses Col 1 (180 -> 52px)
      const autoCol1 = resolveSpatialLayoutV5({
        viewportWidth: 1440,
        state: setCol4OpenState(setCol1UserExpanded(DEFAULT_SPATIAL_LAYOUT_V5, true), true),
      });
      expect(autoCol1.col1Width).toBe(52);
      expect(autoCol1.col1AutoCollapsed).toBe(true);
    });

    it("Req 3 & 4: App shell removes Col 1/Col 2 collapse buttons, drags Col 1 52↔180, ignores ⌘B, saves settings default without overwriting on drag, and keeps full-width views clean", async () => {
      window.localStorage.setItem("gamestudio_selected_project_id", PROJECT_A.id);
      window.localStorage.setItem(
        SPATIAL_LAYOUT_V5_STORAGE_KEY,
        JSON.stringify({ col2UserPrefOpen: false, col2DesiredWidth: 260 }),
      );
      installAppFetch();
      const user = userEvent.setup();

      render(
        <ToastProvider>
          <App />
        </ToastProvider>,
      );

      const rail = await screen.findByTestId("primary-icon-rail");
      expect(within(rail).queryByTestId("rail-expand-toggle")).toBeNull();
      expect(rail).toHaveAttribute("data-col1-mode", "rail");
      const col1Handle = within(rail).getByTestId("col1-resize-handle");
      expect(col1Handle).toHaveAttribute("role", "separator");

      // Drag Col 1 right past 116px threshold -> expands to 180px without mutating default key
      fireEvent.mouseDown(col1Handle, { button: 0, clientX: 52 });
      fireEvent.mouseMove(window, { clientX: 140 });
      fireEvent.mouseUp(window, { clientX: 140 });
      expect(rail).toHaveAttribute("data-col1-mode", "expanded");
      expect(window.localStorage.getItem("gamestudio_col1_default_mode")).toBeNull();

      // Double click toggles back to 52px
      fireEvent.doubleClick(col1Handle);
      expect(rail).toHaveAttribute("data-col1-mode", "rail");

      // Col 2 stays open despite persisted col2UserPrefOpen: false, has NO collapse/restore button, ignores ⌘B
      expect(await screen.findByTestId("col2-domain-host")).toBeInTheDocument();
      expect(screen.queryByTestId("sidebar-collapse-button")).toBeNull();
      expect(screen.queryByTestId("col3-restore-col2-btn")).toBeNull();
      expect(screen.getByTestId("left-sidebar-resize-handle")).toBeInTheDocument();

      fireEvent.keyDown(window, { key: "b", code: "KeyB", metaKey: true });
      expect(screen.getByTestId("col2-domain-host")).toBeInTheDocument();

      // Settings exposes 「左侧导航栏默认状态」 and previews immediately
      await user.click(within(rail).getByTestId("account-menu-trigger"));
      await user.click(within(await screen.findByTestId("account-menu-popover")).getByTestId("nav-settings"));
      const defaultSelect = await screen.findByTestId("settings-rail-default-mode");
      await user.click(defaultSelect);
      await user.click(await screen.findByRole("option", { name: /展开（显示名称）/ }));
      expect(window.localStorage.getItem("gamestudio_col1_default_mode")).toBe("expanded");
      expect(screen.getByTestId("primary-icon-rail")).toHaveAttribute("data-col1-mode", "expanded");

      // Runtime drag back to rail must NOT overwrite saved default mode
      fireEvent.doubleClick(screen.getByTestId("col1-resize-handle"));
      expect(screen.getByTestId("primary-icon-rail")).toHaveAttribute("data-col1-mode", "rail");
      expect(window.localStorage.getItem("gamestudio_col1_default_mode")).toBe("expanded");

      // Single-project Board renders full-width (no Col 2) and no restore button
      await user.click(within(rail).getByTestId("project-view-tab-board"));
      await waitFor(() => {
        expect(screen.queryByTestId("col2-domain-host")).toBeNull();
      });
      expect(screen.queryByTestId("col3-restore-col2-btn")).toBeNull();
    });

    it("P2 polish: omits divider on shell-fallback RightDockUtilityCluster in global_chat and shows help icon on settings-row-rail-default-mode", async () => {
      installAppFetch();
      const user = userEvent.setup();

      render(
        <ToastProvider>
          <App />
        </ToastProvider>,
      );

      const rail = await screen.findByTestId("primary-icon-rail");
      await user.click(await screen.findByTestId("project-switcher-trigger"));
      await user.click(await screen.findByTestId("project-switcher-all-projects"));
      await user.click(await screen.findByTestId("rail-nav-comm"));
      const col2 = await screen.findByTestId("col2-global-comm-panel");
      await user.click(within(col2).getByTestId("col2-studio-tool-global_chat"));

      await waitFor(() => {
        const fallback = document.querySelector(
          '[data-testid="right-dock-utility-cluster"][data-slot-mode="shell-fallback"]',
        );
        expect(fallback).not.toBeNull();
        expect(within(fallback as HTMLElement).getByTestId("header-tool-dock-toggle")).toBeInTheDocument();
      });
      const fallbackEl = document.querySelector(
        '[data-testid="right-dock-utility-cluster"][data-slot-mode="shell-fallback"]',
      );
      expect(fallbackEl?.querySelector(".gs-header-utility-divider")).toBeNull();

      await user.click(within(rail).getByTestId("account-menu-trigger"));
      await user.click(within(await screen.findByTestId("account-menu-popover")).getByTestId("nav-settings"));
      const railDefaultRow = await screen.findByTestId("settings-row-rail-default-mode");
      const helpBtn = within(railDefaultRow).getByTestId("settings-help-rail-default-mode");
      expect(helpBtn).toBeInTheDocument();
      await user.click(helpBtn);
      const helpCopyKey = "railDefaultMode" as keyof typeof UI_HELP_COPY;
      expect(await screen.findByText(UI_HELP_COPY[helpCopyKey].body)).toBeInTheDocument();
    });
  });
});

describe("[ui-v3-shell-geometry]", () => {
  const NOW = 1_766_500_000_000;

  const TEST_USER: User = {
    id: "u-v3",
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

  const TEST_PROJECT: Project = {
    id: "p-star",
    name: "星际幸存者",
    slug: "star-survivor",
    description: "肉鸽动作",
    engineType: "unity",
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

  function installFetch() {
    return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const pathname = new URL(rawUrl, "http://127.0.0.1:3900").pathname;
      if (pathname === "/api/auth/me") return jsonResponse({ user: TEST_USER, producerMemberId: "m-1" });
      if (pathname === "/healthz") return jsonResponse({ status: "ok", serverVersion: "0.7.0" });
      if (pathname === "/api/projects") return jsonResponse({ projects: [TEST_PROJECT] });
      if (pathname === "/api/studio/overview") {
        return jsonResponse({
          generatedAt: NOW,
          filter: "all",
          totals: {
            totalProjects: 1,
            activeProjects: 1,
            attentionProjects: 0,
            runningProjects: 0,
            runningAgents: 0,
            needsYou: 0,
            todaySpendUsd: null,
            budgetRemainingPct: null,
          },
          projects: [],
          needsYouWorkItems: [],
        });
      }
      if (pathname === "/api/dispatch/overview") return jsonResponse({ projects: [], pendingDecisions: [] });
      if (pathname === "/api/org/inbox") {
        return jsonResponse({
          memberId: "m-1",
          needsYouItems: [],
          assignedToMeItems: [],
          ownedByMeItems: [],
          unclaimedItems: [],
          unreadDecisions: 0,
          deliveries: [],
          directorDigests: [],
          pendingMemberProposals: [],
        });
      }
      if (pathname.endsWith("/org/members")) return jsonResponse({ members: [] });
      if (pathname.endsWith("/work-items")) return jsonResponse({ items: [] });
      if (pathname.endsWith("/dispatch")) {
        return jsonResponse({
          thread: {
            projectId: TEST_PROJECT.id,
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
          messagePagination: { totalCount: 0, hasMoreOlder: false, hasMoreNewer: false, oldestCursor: null, newestCursor: null },
        });
      }
      return jsonResponse({ blockers: [], gates: [], chats: [], runners: [], locks: [], waitQueue: [], tokens: [], skills: [], roles: [], members: [], templates: [], runs: [], discussions: [], users: [], plugins: [] });
    });
  }

  describe("UI v3 shell geometry", () => {
    const originalWs = globalThis.WebSocket;
    const originalWidth = window.innerWidth;

    beforeEach(() => {
      window.localStorage.clear();
      Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
      globalThis.WebSocket = QuietWebSocket as unknown as typeof WebSocket;
    });

    afterEach(() => {
      globalThis.WebSocket = originalWs;
      Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: originalWidth });
      vi.restoreAllMocks();
    });

    it("uses 3+1 default widths (260 / 400) and protects main canvas width on narrow viewports with zero fixed rails", () => {
      expect(DESKTOP_PROJECT_RAIL_WIDTH).toBe(0);
      expect(DESKTOP_UTILITY_RAIL_WIDTH).toBe(0);
      expect(DESKTOP_FIXED_CHROME_WIDTH).toBe(0);
      expect(DEFAULT_LEFT_SIDEBAR_WIDTH).toBe(260);
      expect(DEFAULT_RIGHT_PANEL_WIDTH).toBe(400);

      const desk1440 = resolveEffectivePanelWidths({
        viewportWidth: 1440,
        leftDesiredWidth: DEFAULT_LEFT_SIDEBAR_WIDTH,
        leftCollapsed: false,
        rightDesiredWidth: DEFAULT_RIGHT_PANEL_WIDTH,
        rightOpen: true,
        fixedChromeWidth: DESKTOP_FIXED_CHROME_WIDTH,
      });
      expect(desk1440.leftWidth).toBe(260);
      expect(desk1440.rightWidth).toBe(400);
      expect(desk1440.mainWidth).toBe(1440 - 260 - 400);

      for (const vw of [1024, 1200, 1279]) {
        const narrow = resolveEffectivePanelWidths({
          viewportWidth: vw,
          leftDesiredWidth: 260,
          leftCollapsed: false,
          rightDesiredWidth: 680,
          rightOpen: true,
          fixedChromeWidth: DESKTOP_FIXED_CHROME_WIDTH,
        });
        expect(narrow.mainWidth).toBeGreaterThanOrEqual(MIN_MAIN_CANVAS_WIDTH);
        expect(narrow.rightWidth).toBeGreaterThanOrEqual(320);
        expect(narrow.rightWidth).toBeLessThanOrEqual(680);
        expect(narrow.leftWidth + narrow.mainWidth + narrow.rightWidth).toBe(vw);
      }
    });

    it("renders 3+1 desktop shell landmarks (PrimaryIconRail + Col2DomainHost + AppShellCard), account popover with quota entry, and no legacy '团队与机器人' text", async () => {
      window.localStorage.setItem("gamestudio_selected_project_id", TEST_PROJECT.id);
      installFetch();
      render(
        <ToastProvider>
          <App />
        </ToastProvider>,
      );

      expect(await screen.findByTestId("app-shell-root")).toBeInTheDocument();
      expect(screen.queryByTestId("titlebar")).toBeNull();
      expect(screen.queryByTestId("project-rail")).toBeNull();
      expect(screen.queryByTestId("right-dock-utility-rail")).toBeNull();
      expect(screen.queryByTestId("bottom-status-bar")).toBeNull();
      expect(screen.queryByTestId("workspace-mode-switcher")).toBeNull();

      const sidebar = await screen.findByTestId("desktop-sidebar");
      expect(sidebar).toHaveAttribute("data-v5-sidebar", "true");
      const rail = screen.getByTestId("primary-icon-rail");
      expect(rail.style.getPropertyValue("--gs-v5-col1-w")).toBe("52px");
      const col2 = screen.getByTestId("col2-domain-host");
      expect(col2.style.getPropertyValue("--gs-v5-col2-w")).toBe("260px");

      expect(screen.getByTestId("app-shell-card")).toBeInTheDocument();
      expect(screen.getByTestId("project-switcher-trigger")).toHaveAttribute(
        "aria-label",
        `切换项目：${TEST_PROJECT.name}`,
      );
      expect(screen.getByTestId("workspace-outlet")).toBeInTheDocument();

      // Quota entry and account menu live inside Owner avatar popover on Col 1
      const accountTrigger = within(rail).getByTestId("account-menu-trigger");
      fireEvent.click(accountTrigger);
      const popover = await screen.findByTestId("account-menu-popover");
      expect(within(popover).getByTestId("subscription-quota-trigger")).toBeInTheDocument();

      // Switch between purified docs (Wiki) and comm/supervisor cleanly
      fireEvent.click(within(rail).getByTestId("rail-nav-docs"));
      await screen.findByTestId("col2-docs-panel");
      expect(screen.queryByTestId("project-view-tab-reports")).toBeNull();
      await waitFor(() => {
        expect(within(rail).getByTestId("rail-nav-docs")).toHaveAttribute("data-active", "true");
      });
      fireEvent.click(within(rail).getByTestId("rail-nav-comm"));
      fireEvent.click(await screen.findByTestId("v1-nav-supervisor"));
      await waitFor(() => {
        expect(screen.getByTestId("v1-nav-supervisor")).toHaveAttribute("data-active", "true");
      });
      fireEvent.click(within(rail).getByTestId("rail-nav-docs"));
      await waitFor(() => {
        expect(within(rail).getByTestId("rail-nav-docs")).toHaveAttribute("data-active", "true");
      });

      expect(document.body.textContent).not.toContain("团队与机器人");
    });
  });
});

describe("[r6-cross-track-integration]", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const NOW = 1_766_800_000_000;

  const BASE_USER: User = {
    id: "u-yefan",
    username: "yefan",
    displayName: "叶凡华",
    role: "admin",
    roleTitle: "游戏制作人 & 主创",
    isActive: true,
    avatarId: "studio-a-producer-2-bear-director",
    avatarTone: "sand",
    avatarUrl: null,
    createdAt: NOW - 10_000,
  };

  const STALE_OWNER_MEMBER = {
    id: "pm-owner",
    projectId: "proj-1",
    memberId: "m-owner",
    kind: "human",
    slug: "owner",
    displayName: "制作人",
    userId: BASE_USER.id,
    orgRole: "owner",
    title: "Owner",
    reportsToMemberId: null,
    permissions: {},
    notifyPrefs: {},
    avatar: {
      presetId: "h01",
      customUrl: "/api/auth/me/avatar?stale=1",
    },
    sourceTemplateId: null,
    sourceTemplateVersion: null,
    templateSnapshot: {},
    overrides: {},
    enabled: true,
    isActive: true,
    joinedAt: NOW - 10_000,
  } as unknown as ProjectOrgMember;

  describe("R6 Cross-Track Integration (Tracks 1 + 2 + 3)", () => {
    it("resolveCurrentUserChatIdentity consumes Track 2 roleTitle, displayName, Style A avatarId, blocks Owner leak, and ignores stale member customUrl", () => {
      const id = resolveCurrentUserChatIdentity({
        user: BASE_USER,
        currentMemberId: STALE_OWNER_MEMBER.memberId,
        projectMembers: [STALE_OWNER_MEMBER],
      });
      expect(id.kind).toBe("human");
      expect(id.displayName).toBe("叶凡华");
      expect(id.roleTitle).toBe("游戏制作人 & 主创");
      expect(id.avatarId).toBe("studio-a-producer-2-bear-director");
      expect(id.avatarUrl).toBeNull();
      expect(id.avatar).toBeNull();
      expect(id.resolvedAvatarUrl).toContain("/avatars/studio-a/producer-2-bear-director.webp");

      // When user.roleTitle is absent and member.title is raw "Owner", falls back to "制作人" subtitle without leaking "Owner"
      const noTitleUser: User = { ...BASE_USER, roleTitle: null };
      const idFallbackTitle = resolveCurrentUserChatIdentity({
        user: noTitleUser,
        currentMemberId: STALE_OWNER_MEMBER.memberId,
        projectMembers: [STALE_OWNER_MEMBER],
      });
      expect(idFallbackTitle.displayName).toBe("叶凡华");
      expect(idFallbackTitle.roleTitle).toBe("制作人");
      expect(idFallbackTitle.roleTitle).not.toBe("Owner");

      // Empty user never falls back displayName to "制作人"
      const emptyId = resolveCurrentUserChatIdentity({ user: null });
      expect(emptyId.displayName).toBe("创作者");
      expect(emptyId.displayName).not.toBe("制作人");

      // Other human sender with raw "Owner" title also sanitizes cleanly
      const otherHuman = resolveOtherHumanOrBotIdentity({
        kind: "human",
        displayName: "协作者",
        roleTitle: "Owner",
        avatarId: "h04",
      });
      expect(otherHuman.roleTitle).toBe("制作人");
      expect(otherHuman.resolvedAvatarUrl).toContain("/avatars/studio-a/");
    });

    it("ChatStreamAvatar renders 36px circular UserAvatar/MemberAvatar with Style A WebP img", () => {
      const humanIdentity = resolveCurrentUserChatIdentity({
        user: BASE_USER,
        currentMemberId: STALE_OWNER_MEMBER.memberId,
        projectMembers: [STALE_OWNER_MEMBER],
      });
      const botIdentity = resolveOtherHumanOrBotIdentity({
        kind: "bot",
        displayName: "星领",
        roleTitle: "项目主管",
        avatarId: "b01",
      });

      render(
        <div>
          <ChatStreamAvatar identity={humanIdentity} testId="r6-human-avatar" />
          <ChatStreamAvatar identity={botIdentity} testId="r6-bot-avatar" />
        </div>,
      );

      const human = screen.getByTestId("r6-human-avatar");
      expect(human.className).toContain("h-[36px]");
      expect(human.className).toContain("w-[36px]");
      expect(human.className).toContain("rounded-full");
      expect(human).toHaveAttribute("data-avatar-shape", "circle");
      const humanImg = human.querySelector("img");
      expect(humanImg).not.toBeNull();
      expect(humanImg?.getAttribute("src")).toContain("/avatars/studio-a/producer-2-bear-director.webp");

      const bot = screen.getByTestId("r6-bot-avatar");
      expect(bot.className).toContain("h-[36px]");
      expect(bot.className).toContain("w-[36px]");
      expect(bot.className).toContain("rounded-full");
      expect(bot).toHaveAttribute("data-avatar-shape", "circle");
      const botImg = bot.querySelector("img");
      expect(botImg).not.toBeNull();
      expect(botImg?.getAttribute("src")).toContain("/avatars/studio-a/");
    });

    it("AddMemberModal blank tab displays 36 Style A presets with zero 12/24 legacy copy", async () => {
      vi.spyOn(api, "listMemberTemplates").mockResolvedValue({ templates: [] });
      vi.spyOn(api, "listOrgTemplates").mockResolvedValue({ templates: [] });
      vi.spyOn(api, "listStudioMembers").mockResolvedValue({ members: [] });

      render(
        <AddMemberModal
          open
          projectId="proj-1"
          existingMembers={[STALE_OWNER_MEMBER]}
          onClose={vi.fn()}
        />,
      );

      fireEvent.click(await screen.findByTestId("add-member-tab-blank"));
      await waitFor(() => {
        const modal = screen.getByTestId("add-member-modal");
        expect(modal.textContent).toContain("36 款");
        expect(modal.textContent).not.toMatch(/(12|24)\s*款/);
      });
      expect(screen.getAllByTestId(/^add-member-avatar-studio-a-/)).toHaveLength(36);
    });

    it("SupervisorBriefCard risk link carries gs-comm-link matching completed link affordance", () => {
      const digest: DirectorDailyDigest = {
        projectId: "proj-1",
        dateKey: "2026-12-28",
        generatedAt: NOW,
        windowHours: 24,
        directorMemberId: "m-dir",
        directorName: "星领",
        needsYou: [],
        completed: [{ itemId: "wi-8", number: 8, title: "战斗优化", status: "done" }],
        risksAndBlocked: [{ itemId: "wi-7", number: 7, title: "证书续期", status: "blocked", note: "明日过期" }],
        inProgressCount: 1,
        slowestInProgress: null,
        budgetSummary: { dailyBudgetUsd: null, ticketsDispatchedInWindow: 2 },
        markdownSummary: "",
      };

      const dockActions = {
        openRightDockPane: vi.fn(),
        activateRightDockTab: vi.fn(),
        closeRightDockTab: vi.fn(),
        closeRightDock: vi.fn(),
        openExternalLink: vi.fn(),
      };

      render(
        <RightDockActionsContext.Provider value={dockActions}>
          <SupervisorBriefCard
            projectId="proj-1"
            initialDigest={digest}
            needsYouItems={[]}
            todaySpendUsd={null}
            defaultCollapsed={false}
          />
        </RightDockActionsContext.Provider>,
      );

      const completedBtn = screen.getByRole("button", { name: /WI-8/ });
      const riskBtn = screen.getByRole("button", { name: /WI-7/ });
      expect(completedBtn.className).toContain("gs-comm-link");
      expect(riskBtn.className).toContain("gs-comm-link");
    });
  });
});
