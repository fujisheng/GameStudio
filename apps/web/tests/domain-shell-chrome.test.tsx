import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MemberTemplate, OrgTemplate, Project, ProjectOrgMember, Skill, User, WorkItem } from "@gamestudio/protocol";
import { App } from "../src/App";
import { ToastProvider, ToastStackPortal } from "../src/components/ui/Toast";
import { resetAllProjectsSubViewForTests, resetInboxCategoryFilterForTests } from "../src/components/v3/shell/Col2DomainHost";
import { formatBackShortcut, formatModKey, formatSendShortcutLabel, isApplePlatform } from "../src/lib/platform-shortcuts";
import { DEFAULT_LEFT_SIDEBAR_WIDTH, DEFAULT_RIGHT_PANEL_WIDTH, DESKTOP_COLLAPSED_SIDEBAR_WIDTH, DESKTOP_FIXED_CHROME_WIDTH, DESKTOP_PROJECT_RAIL_WIDTH, DESKTOP_UTILITY_RAIL_WIDTH, resolveEffectivePanelWidths } from "../src/lib/panel-layout";
import fs from "node:fs";
import path from "node:path";
import userEvent from "@testing-library/user-event";
import { ContextualMasterListShell } from "../src/components/v3/shell/ContextualMasterListShell";
import { AddMemberModal } from "../src/components/team/AddMemberModal";
import { api } from "../src/lib/api";
import { CommandPalette } from "../src/components/v3/overlays/CommandPalette";
import { NotificationCenter } from "../src/components/v3/overlays/NotificationCenter";
import { StaleServerRecoveryDialog } from "../src/components/v3/overlays/StaleServerRecoveryDialog";
import { ConnectionBanner } from "../src/components/v3/shell/ConnectionBanner";
import { CapabilityCuiPalette } from "../src/components/CapabilityCuiPalette";
import { MediaLightbox } from "../src/components/media/MediaLightbox";
import { SubscriptionQuotaEntry } from "../src/components/SubscriptionQuotaEntry";
import { clearStudioNotifications, getNotificationsSnapshot, markAllNotificationsRead, markNotificationRead, pushStudioNotification, resetNotificationsStoreForTests } from "../src/lib/v3/notifications";
import { StudioContext, type StudioContextValue, StudioProvider } from "../src/lib/store";
import { WorkspaceV3Provider } from "../src/lib/v3/workspace-context";
import { computeOverview } from "../src/lib/v3/use-project-overview-data";
import { WorkspaceOutlet } from "../src/components/v3/shell/WorkspaceOutlet";
import { GlobalOverviewView } from "../src/components/v3/global/GlobalOverviewView";
import { CreateGroupModal } from "../src/components/v3/comm/CreateGroupModal";
import { MobileNavDrawer } from "../src/components/MobileNavDrawer";
import { LanPairingApprovalToast } from "../src/components/LanPairingApprovalToast";
import { NativeUpdateToast } from "../src/components/NativeUpdateToast";
import { isQaUpdateToastSuppressed, QA_SUPPRESS_UPDATE_TOAST_KEY } from "../src/lib/web-build";
import * as overviewApi from "../src/lib/api-v3/overview";
import { INITIAL_RIGHT_DOCK_STATE, rightDockReducer } from "../src/lib/right-dock";
import { resolveWorkerJobSignal } from "../src/lib/status-signals";
import { getWorkerStatusLabel } from "../src/lib/inspector-ordering";
import { MOBILE_HOME_MIGRATION_KEY } from "../src/lib/mobile-navigation";
import { ALL_PROJECTS_SCOPE_KEY, boardLastSubviewStorageKey, boardViewStorageKey, commPrefsStorageKey, commSelectionStorageKey, deriveWorkspaceMode, GLOBAL_FILTER_KEY, normalizeLegacyProjectViewMode, parseStartupDeepLink, readAllProjectsScope, readBoardLastSubview, readBoardView, readCommPrefs, readCommSelection, readGlobalFilter, readStartupPreference, resolveStartupLocation, STARTUP_PREF_KEY, writeAllProjectsScope, writeBoardLastSubview, writeBoardView, writeCommPrefs, writeCommSelection, writeGlobalFilter, writeStartupPreference } from "../src/lib/v3/workspace-state";

describe("[multica-v2-wave1-shell]", () => {
  const NOW = 1_766_500_000_000;

  const TEST_USER: User = {
    id: "u-w1",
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

  const PROJECT_A: Project = {
    id: "p-alpha",
    name: "星际幸存者",
    slug: "star-survivor",
    description: "太空肉鸽动作",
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
    id: "p-beta",
    name: "深渊棋局",
    slug: "abyss-chess",
    description: "暗黑战棋策略",
    engineType: "godot",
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

  function installFetch(options?: { pendingOnProjectB?: boolean; pendingOnProjectA?: boolean }) {
    const pendingOnB = options?.pendingOnProjectB ?? true;
    const pendingOnA = options?.pendingOnProjectA ?? false;
    const needsYouItems = [
      ...(pendingOnB
        ? [
            {
              id: "ny-b-1",
              source: "work_item",
              projectId: PROJECT_B.id,
              projectName: PROJECT_B.name,
              title: "确认深渊棋局战斗平衡",
              summary: "等待 Owner 拍板",
              status: "waiting_for_user",
              createdAt: NOW,
            },
          ]
        : []),
      ...(pendingOnA
        ? [
            {
              id: "ny-a-1",
              source: "work_item",
              projectId: PROJECT_A.id,
              projectName: PROJECT_A.name,
              title: "确认星际幸存者关卡难度",
              summary: "等待 Owner 拍板",
              status: "waiting_for_user",
              createdAt: NOW,
            },
          ]
        : []),
    ];

    return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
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
      if (pathname === "/api/studio/overview") {
        return jsonResponse({
          generatedAt: NOW,
          filter: "all",
          totals: {
            totalProjects: 2,
            activeProjects: 2,
            attentionProjects: needsYouItems.length > 0 ? 1 : 0,
            runningProjects: 1,
            runningAgents: 2,
            needsYou: needsYouItems.length,
            todaySpendUsd: 1.25,
            budgetRemainingPct: 88,
          },
          projects: [
            {
              pulse: {
                id: PROJECT_A.id,
                projectId: PROJECT_A.id,
                name: PROJECT_A.name,
                slug: PROJECT_A.slug,
                engineType: PROJECT_A.engineType,
                status: "active",
                runningCount: 2,
                needsYouCount: pendingOnA ? 1 : 0,
                signal: pendingOnA ? "waiting_for_user" : "running",
                latestDigest: "正在构建核心波次",
                updatedAt: NOW,
              },
              activeTasks: [],
            },
            {
              pulse: {
                id: PROJECT_B.id,
                projectId: PROJECT_B.id,
                name: PROJECT_B.name,
                slug: PROJECT_B.slug,
                engineType: PROJECT_B.engineType,
                status: "active",
                runningCount: 0,
                needsYouCount: pendingOnB ? 1 : 0,
                signal: pendingOnB ? "waiting_for_user" : "idle",
                latestDigest: "等待平衡拍板",
                updatedAt: NOW,
              },
              activeTasks: [],
            },
          ],
          needsYouWorkItems: [],
        });
      }
      if (pathname === "/api/dispatch/overview") {
        return jsonResponse({
          projects: [
            {
              projectId: PROJECT_A.id,
              projectName: PROJECT_A.name,
              runningCount: 2,
              pendingDecisionCount: pendingOnA ? 1 : 0,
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
        const isAlpha = pathname.includes(PROJECT_A.id);
        return jsonResponse({
          members: isAlpha
            ? [
                {
                  memberId: "m-owner",
                  projectId: PROJECT_A.id,
                  userId: TEST_USER.id,
                  kind: "human",
                  orgRole: "producer",
                  displayName: "制作人",
                  enabled: true,
                },
                {
                  memberId: "m-dir-a",
                  projectId: PROJECT_A.id,
                  kind: "bot",
                  orgRole: "director",
                  displayName: "星际总管",
                  enabled: true,
                },
                {
                  memberId: "m-bot-a1",
                  projectId: PROJECT_A.id,
                  kind: "bot",
                  orgRole: "member",
                  displayName: "关卡策划Bot",
                  title: "系统与关卡",
                  enabled: true,
                },
                {
                  memberId: "m-bot-a2",
                  projectId: PROJECT_A.id,
                  kind: "bot",
                  orgRole: "member",
                  displayName: "程序Bot",
                  title: "Unity 主程",
                  enabled: true,
                },
              ]
            : [
                {
                  memberId: "m-dir-b",
                  projectId: PROJECT_B.id,
                  kind: "bot",
                  orgRole: "director",
                  displayName: "深渊总管",
                  enabled: true,
                },
              ],
        });
      }
      if (pathname.endsWith("/org/threads")) {
        return jsonResponse({
          threads: pathname.includes(PROJECT_A.id)
            ? [
                {
                  id: "th-alpha-1",
                  projectId: PROJECT_A.id,
                  kind: "channel",
                  title: "M1 冲刺群",
                  archivedAt: null,
                  createdAt: NOW,
                  updatedAt: NOW,
                },
              ]
            : [],
        });
      }
      if (pathname.endsWith("/work-items")) return jsonResponse({ items: [] });
      if (pathname.endsWith("/dispatch")) {
        const pid = pathname.includes(PROJECT_B.id) ? PROJECT_B.id : PROJECT_A.id;
        return jsonResponse({
          thread: {
            projectId: pid,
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

  function renderApp() {
    return render(
      <ToastProvider>
        <App />
      </ToastProvider>,
    );
  }

  describe("Multica UI v2 Wave 1 desktop shell", () => {
    const originalWs = globalThis.WebSocket;
    const originalWidth = window.innerWidth;

    beforeEach(() => {
      window.localStorage.clear();
      resetAllProjectsSubViewForTests();
      resetInboxCategoryFilterForTests();
      delete document.documentElement.dataset.desktop;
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

    it("uses 3+1 Col1/Col2/Col4 widths and keeps RightDock closed on cold start even with pending needs_you items", async () => {
      expect(DESKTOP_PROJECT_RAIL_WIDTH).toBe(0);
      expect(DESKTOP_UTILITY_RAIL_WIDTH).toBe(0);
      expect(DESKTOP_FIXED_CHROME_WIDTH).toBe(0);
      expect(DEFAULT_LEFT_SIDEBAR_WIDTH).toBe(260);
      expect(DESKTOP_COLLAPSED_SIDEBAR_WIDTH).toBe(52);
      expect(DEFAULT_RIGHT_PANEL_WIDTH).toBe(400);

      const expanded = resolveEffectivePanelWidths({
        viewportWidth: 1440,
        leftDesiredWidth: DEFAULT_LEFT_SIDEBAR_WIDTH,
        leftCollapsed: false,
        rightDesiredWidth: DEFAULT_RIGHT_PANEL_WIDTH,
        rightOpen: false,
      });
      expect(expanded.mainWidth).toBe(1180);
      expect(expanded.mainWidth).toBeGreaterThanOrEqual(1120);

      const collapsed = resolveEffectivePanelWidths({
        viewportWidth: 1440,
        leftDesiredWidth: DEFAULT_LEFT_SIDEBAR_WIDTH,
        leftCollapsed: true,
        rightDesiredWidth: DEFAULT_RIGHT_PANEL_WIDTH,
        rightOpen: false,
      });
      expect(collapsed.leftWidth).toBe(52);
      expect(collapsed.mainWidth).toBe(1388);

      installFetch({ pendingOnProjectB: true });
      renderApp();

      const sidebar = await screen.findByTestId("desktop-sidebar");
      expect(sidebar).toHaveAttribute("data-v5-sidebar", "true");
      expect(screen.getByTestId("primary-icon-rail")).toBeInTheDocument();
      expect(screen.getByTestId("col2-domain-host")).toBeInTheDocument();
      expect(screen.getByTestId("app-shell-card")).toBeInTheDocument();

      // Legacy 5-piece chrome must be absent on desktop
      expect(screen.queryByTestId("project-rail")).toBeNull();
      expect(screen.queryByTestId("right-dock-utility-rail")).toBeNull();
      expect(screen.queryByTestId("bottom-status-bar")).toBeNull();
      expect(screen.queryByTestId("titlebar")).toBeNull();
      expect(screen.queryByTestId("workspace-mode-switcher")).toBeNull();

      // Cold-start RightDock must stay closed even when needs_you items exist
      await waitFor(() => {
        expect(screen.getByTestId("v1-nav-inbox-badge")).toHaveTextContent("1");
      });
      expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
    });

    it("supports Top Project Switcher pending dot, live search filtering, real switching, Esc close, all-projects, and create-project", async () => {
      window.localStorage.setItem("gamestudio_selected_project_id", PROJECT_A.id);
      installFetch({ pendingOnProjectB: true, pendingOnProjectA: false });
      renderApp();

      const trigger = await screen.findByTestId("project-switcher-trigger");
      await waitFor(() => {
        expect(trigger).toHaveAttribute("aria-label", "切换项目：星际幸存者");
        expect(screen.getByTestId("project-switcher-other-pending-dot")).toBeInTheDocument();
      });

      // Open popover and filter
      fireEvent.click(trigger);
      const popover = await screen.findByTestId("project-switcher-popover");
      const search = within(popover).getByTestId("project-switcher-search");
      fireEvent.change(search, { target: { value: "深渊" } });
      expect(within(popover).queryByTestId(`project-switcher-item-${PROJECT_A.id}`)).toBeNull();
      const betaRow = within(popover).getByTestId(`project-switcher-item-${PROJECT_B.id}`);
      expect(betaRow).toHaveTextContent("深渊棋局");

      // Esc closes popover
      fireEvent.keyDown(window, { key: "Escape" });
      await waitFor(() => {
        expect(screen.queryByTestId("project-switcher-popover")).toBeNull();
      });

      // Reopen and switch to Project B
      fireEvent.click(trigger);
      const popover2 = await screen.findByTestId("project-switcher-popover");
      fireEvent.click(within(popover2).getByTestId(`project-switcher-item-${PROJECT_B.id}`));

      await waitFor(() => {
        expect(screen.getByTestId("project-switcher-trigger")).toHaveAttribute(
          "aria-label",
          "切换项目：深渊棋局",
        );
        expect(screen.getByTestId("col2-work-panel")).toBeInTheDocument();
      });
      // Now only the active project (B) has pending items, so other-project dot disappears
      expect(screen.queryByTestId("project-switcher-other-pending-dot")).toBeNull();

      // All projects action strictly preserves activeDomain (tasks), then clicking Board opens GlobalOverviewView
      fireEvent.click(screen.getByTestId("project-switcher-trigger"));
      fireEvent.click(await screen.findByTestId("project-switcher-all-projects"));
      await waitFor(() => {
        expect(screen.getByTestId("all-projects-tasks-view")).toBeInTheDocument();
        expect(screen.getByTestId("col2-global-tasks-panel")).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId("project-view-tab-board"));
      await waitFor(() => {
        expect(screen.getByTestId("global-overview-view")).toBeInTheDocument();
        expect(screen.getByTestId("col2-global-board-panel")).toBeInTheDocument();
      });

      // Create project action opens modal
      fireEvent.click(screen.getByTestId("project-switcher-trigger"));
      fireEvent.click(await screen.findByTestId("project-switcher-create-project"));
      await waitFor(() => {
        expect(screen.getByTestId("create-project-modal")).toBeInTheDocument();
      });
    });

    it("renders unified 3+1 Col2TeamPanel and collapses/restores Col 2 while keeping Col 1 rail pinned", async () => {
      window.localStorage.setItem("gamestudio_selected_project_id", PROJECT_A.id);
      installFetch({ pendingOnProjectB: false });
      renderApp();

      fireEvent.click(await screen.findByTestId("project-view-tab-team"));
      expect(await screen.findByTestId("col2-team-panel")).toBeInTheDocument();
      expect(screen.getByTestId("project-view-tab-skills")).toBeInTheDocument();

      // R5: Col 2 is non-collapsible (only resizable) and Col 1 rail stays pinned
      expect(screen.queryByTestId("sidebar-collapse-button")).toBeNull();
      expect(screen.queryByTestId("col3-restore-col2-btn")).toBeNull();
      expect(screen.getByTestId("col2-domain-host")).toBeInTheDocument();
      expect(screen.getByTestId("left-sidebar-resize-handle")).toBeInTheDocument();
      expect(screen.getByTestId("primary-icon-rail")).toBeInTheDocument();
    });

    it("switches smoothly into V1SettingsSidebar with zero double sidebar and returns cleanly to workspace", async () => {
      installFetch({ pendingOnProjectB: false });
      renderApp();

      const avatarTrigger = await screen.findByTestId("account-menu-trigger");
      fireEvent.click(avatarTrigger);
      const popover = await screen.findByTestId("account-menu-popover");
      fireEvent.click(within(popover).getByTestId("nav-settings"));

      const settingsSidebar = await screen.findByTestId("v1-settings-sidebar");
      const settingsView = await screen.findByTestId("studio-settings-view");
      expect(settingsSidebar).toBeInTheDocument();
      // Zero double sidebar inside StudioSettingsView
      expect(settingsView.querySelector(".gs-settings-sidebar")).toBeNull();

      // 3 groups and 12 sections including CLI 与模型, templates, studio_members, channels
      expect(within(settingsSidebar).getByTestId("settings-nav-group-preferences")).toBeInTheDocument();
      expect(within(settingsSidebar).getByTestId("settings-nav-group-agents")).toBeInTheDocument();
      expect(within(settingsSidebar).getByTestId("settings-nav-group-connections")).toBeInTheDocument();
      expect(within(settingsSidebar).queryByTestId("settings-nav-group-studio")).toBeNull();
      expect(within(settingsSidebar).getByTestId("settings-nav-models")).toBeInTheDocument();
      expect(within(settingsSidebar).getByTestId("settings-nav-templates")).toBeInTheDocument();
      expect(within(settingsSidebar).getByTestId("settings-nav-studio_members")).toBeInTheDocument();
      expect(within(settingsSidebar).getByTestId("settings-nav-channels")).toBeInTheDocument();

      // Return to workspace
      fireEvent.click(within(settingsSidebar).getByTestId("settings-back-to-workspace"));
      await waitFor(() => {
        expect(screen.queryByTestId("v1-settings-sidebar")).toBeNull();
        expect(screen.getByTestId("project-switcher-trigger")).toBeInTheDocument();
      });
    });

    it("formats keyboard shortcut hints according to platform and renders Ctrl labels on Windows Electron", async () => {
      expect(isApplePlatform({ desktopPlatform: "darwin" })).toBe(true);
      expect(isApplePlatform({ desktopPlatform: "win32" })).toBe(false);
      expect(isApplePlatform({ desktopPlatform: "linux" })).toBe(false);
      expect(formatModKey("K", { isMac: true })).toBe("⌘K");
      expect(formatModKey("K", { isMac: false })).toBe("Ctrl+K");
      expect(formatModKey("Enter", { isMac: true })).toBe("⌘↵");
      expect(formatModKey("Enter", { isMac: false })).toBe("Ctrl+Enter");
      expect(formatSendShortcutLabel({ isMac: true })).toBe("⌘ + Enter");
      expect(formatSendShortcutLabel({ isMac: false })).toBe("Ctrl + Enter");
      expect(formatBackShortcut({ isMac: true })).toBe("⌘[");
      expect(formatBackShortcut({ isMac: false })).toBe("Alt+←");

      (window as unknown as Record<string, unknown>).gsDesktop = {
        runtime: "electron",
        platform: "win32",
        invoke: vi.fn(async () => null),
        listen: vi.fn(() => () => {}),
      };
      installFetch({ pendingOnProjectB: false });
      renderApp();

      const searchBtn = await screen.findByTestId("v1-sidebar-search-trigger");
      expect(searchBtn.getAttribute("title")).toContain("Ctrl+K");
      expect(searchBtn.getAttribute("title")).not.toContain("⌘K");

      fireEvent.click(searchBtn);
      await waitFor(() => {
        const palette = screen.getByTestId("command-palette-dialog");
        expect(palette.textContent).toMatch(/Ctrl\+Enter\s*在辅助面板打开/);
      });
    });
  });
});

describe("[r6-track1-drag-scroll-modals]", () => {
  const WEB_ROOT = path.resolve(__dirname, "..");

  function readWebFile(relPath: string): string {
    return fs.readFileSync(path.join(WEB_ROOT, relPath), "utf8");
  }

  function createTemplate(index: number): MemberTemplate {
    return {
      id: `tpl-${index}`,
      slug: `tpl-role-${index}`,
      name: `测试角色 ${index}`,
      kind: index % 2 === 0 ? "bot" : "human",
      category: "engineering",
      source: "system",
      defaultTitle: `工程师 ${index}`,
      description: "用于验证固定高度弹框内部滚动行为的角色模板",
      behaviorProfile: "specialist",
      readScope: { tier: "R1" },
      isArchived: false,
      avatar: { presetId: "b01", tone: "slate" },
    } as unknown as MemberTemplate;
  }

  const SAMPLE_TEMPLATES: MemberTemplate[] = Array.from({ length: 10 }, (_, idx) =>
    createTemplate(idx + 1),
  );

  const SAMPLE_ORG_TEMPLATES: OrgTemplate[] = [
    {
      id: "ot-1",
      slug: "core-indie-squad",
      name: "核心独立小队",
      description: "标准研发小组",
      slots: [
        { roleKey: "dir", title: "总控" },
        { roleKey: "eng", title: "程序" },
      ],
      isArchived: false,
    } as unknown as OrgTemplate,
  ];

  const SAMPLE_MEMBERS: ProjectOrgMember[] = [
    {
      memberId: "m-owner",
      projectId: "proj-r6",
      kind: "human",
      orgRole: "owner",
      displayName: "林川",
      title: "制作人",
      enabled: true,
    } as ProjectOrgMember,
  ];

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.documentElement.removeAttribute("data-gs-scrolling");
  });

  describe("R6 Track 1: Desktop topbar full-width drag regions", () => {
    it("enables -webkit-app-region: drag across Col 1/2/3/4 topbars on desktop only and protects interactive controls with no-drag", () => {
      const layoutCss = readWebFile("src/styles/layout-3plus1.css");
      const shellCss = readWebFile("src/styles/v3/shell.css");

      expect(layoutCss).toContain("@media (min-width: 1024px)");
      const desktopBlockStart = layoutCss.indexOf("@media (min-width: 1024px)");
      const desktopBlock = layoutCss.slice(desktopBlockStart);

      // Drag targets spanning Col 1, Col 2, Col 3, and Col 4
      for (const selector of [
        '[data-testid="mac-traffic-light-inset"]',
        '[data-testid="primary-rail-zone-a"]',
        '[data-testid="col2-mac-traffic-light-inset"]',
        ".gs-v5-master-header",
        ".gs-v5-col3-header",
        ".gs-v2-page-header",
        '[data-v2-page-header="true"]',
        ".gs-unified-chat-header",
        ".gs-v2-team-header",
        ".gs-v2-inbox-header",
        ".gs-v2-preview-toolbar",
        ".gs-v3-dock-header",
        ".gs-v5-col4-header",
      ]) {
        expect(desktopBlock).toContain(selector);
      }
      expect(desktopBlock).toContain("-webkit-app-region: drag;");
      expect(desktopBlock).toContain("html :where(");

      // No-drag protections for all interactive controls and resize handles
      for (const selector of [
        "button",
        "a",
        "input",
        "textarea",
        "select",
        '[role="button"]',
        '[role="tab"]',
        '[role="menuitem"]',
        "[aria-haspopup]",
        '[draggable="true"]',
        '[data-tauri-drag-region="false"]',
        "[data-resize-handle]",
        '[data-testid="col1-resize-handle"]',
        '[data-testid="panel-resize-handle"]',
        '[data-testid="left-sidebar-resize-handle"]',
        '[data-testid="right-panel-resize-handle"]',
        ".gs-col1-resize-handle",
      ]) {
        expect(desktopBlock).toContain(selector);
      }
      expect(desktopBlock).toContain("-webkit-app-region: no-drag;");

      // TitleBar and Windows titlebar remain draggable with no-drag descendants
      expect(shellCss).toContain(".gs-v3-titlebar");
      expect(shellCss).toContain(".gs-v2-win-titlebar");
      expect(shellCss).toContain("-webkit-app-region: drag;");
      expect(shellCss).toContain("-webkit-app-region: no-drag;");
    });

    it("marks ContextualMasterListShell header as drag region and header actions as no-drag", () => {
      const { container } = render(
        <ContextualMasterListShell
          title="团队"
          count={4}
          headerActions={[
            {
              id: "add",
              icon: "plus",
              label: "添加成员",
              testId: "test-col2-add",
              onClick: vi.fn(),
            },
          ]}
          searchPlaceholder="搜索成员"
          searchValue=""
          onSearchChange={vi.fn()}
        >
          <div>内容</div>
        </ContextualMasterListShell>,
      );

      const header = container.querySelector(".gs-v5-master-header");
      expect(header).not.toBeNull();
      expect(header).toHaveAttribute("data-tauri-drag-region");

      const actionButton = screen.getByTestId("test-col2-add");
      const actionsWrapper = actionButton.closest('[data-tauri-drag-region="false"]');
      expect(actionsWrapper).not.toBeNull();
    });
  });

  describe("R6 Track 1: Global 5px auto-hide scrollbars", () => {
    it("sets data-gs-scrolling on scroll, retains at 1999ms, removes at 2000ms, resets timer on repeated scrolls, handles document/window, and cleans up on destroy", async () => {
      vi.useFakeTimers();
      const mod = await import("../src/lib/auto-hide-scrollbars");
      expect(mod.AUTO_HIDE_SCROLLBAR_ATTR).toBe("data-gs-scrolling");
      expect(mod.AUTO_HIDE_SCROLLBAR_HIDE_DELAY_MS).toBe(2000);

      const handle = mod.installAutoHideScrollbars();
      const pane = document.createElement("div");
      document.body.appendChild(pane);

      try {
        // Inner scrollable element
        act(() => {
          pane.dispatchEvent(new Event("scroll", { bubbles: false }));
        });
        expect(pane.getAttribute("data-gs-scrolling")).toBe("true");

        act(() => {
          vi.advanceTimersByTime(1999);
        });
        expect(pane.getAttribute("data-gs-scrolling")).toBe("true");

        act(() => {
          vi.advanceTimersByTime(1);
        });
        expect(pane.getAttribute("data-gs-scrolling")).toBeNull();

        // Continuous scrolling resets the 2000ms timer
        act(() => {
          pane.dispatchEvent(new Event("scroll", { bubbles: false }));
        });
        act(() => {
          vi.advanceTimersByTime(1500);
        });
        expect(pane.getAttribute("data-gs-scrolling")).toBe("true");

        act(() => {
          pane.dispatchEvent(new Event("scroll", { bubbles: false }));
        });
        act(() => {
          vi.advanceTimersByTime(1999);
        });
        expect(pane.getAttribute("data-gs-scrolling")).toBe("true");

        act(() => {
          vi.advanceTimersByTime(1);
        });
        expect(pane.getAttribute("data-gs-scrolling")).toBeNull();

        // Document scroll sets attribute on document.documentElement
        act(() => {
          document.dispatchEvent(new Event("scroll", { bubbles: true }));
        });
        expect(document.documentElement.getAttribute("data-gs-scrolling")).toBe("true");
        act(() => {
          vi.advanceTimersByTime(2000);
        });
        expect(document.documentElement.getAttribute("data-gs-scrolling")).toBeNull();

        // Window scroll sets attribute on document.documentElement
        act(() => {
          window.dispatchEvent(new Event("scroll"));
        });
        expect(document.documentElement.getAttribute("data-gs-scrolling")).toBe("true");

        // destroy() immediately removes active flags and ignores future events
        act(() => {
          pane.dispatchEvent(new Event("scroll", { bubbles: false }));
        });
        expect(pane.getAttribute("data-gs-scrolling")).toBe("true");

        handle.destroy();
        expect(pane.getAttribute("data-gs-scrolling")).toBeNull();
        expect(document.documentElement.getAttribute("data-gs-scrolling")).toBeNull();

        act(() => {
          pane.dispatchEvent(new Event("scroll", { bubbles: false }));
        });
        expect(pane.getAttribute("data-gs-scrolling")).toBeNull();
      } finally {
        handle.destroy();
        pane.remove();
      }
    });

    it("defines 5px transparent-at-rest scrollbar CSS with Firefox fallback and wires it in main.tsx without backdrop-filter or hex", () => {
      const css = readWebFile("src/styles/v3/auto-hide-scrollbars.css");
      const mainTsx = readWebFile("src/main.tsx");
      const shellCss = readWebFile("src/styles/v3/shell.css");

      expect(css).toContain("width: 5px;");
      expect(css).toContain("height: 5px;");
      expect(css).toContain("border: 0;");
      expect(css).toContain("background: transparent;");
      expect(css).toContain("background-color: transparent;");
      expect(css).toContain('[data-gs-scrolling="true"]');
      expect(css).toContain("@supports selector(::-webkit-scrollbar)");
      expect(css).toContain("@supports not selector(::-webkit-scrollbar)");
      expect(css).toContain("scrollbar-width: thin;");
      expect(css).toContain("scrollbar-color: transparent transparent;");
      expect(css).toContain("[data-gs-embedded-scroll-viewport]");
      expect(css).toContain(".gs-v3-no-scrollbar");
      expect(css).toContain("html .gs-v2-diff-code-scroll");
      expect(css).toContain(":where(:not([data-gs-embedded-scroll-viewport])");
      expect(css).not.toMatch(/backdrop-filter/i);
      expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);

      expect(mainTsx).toContain('./styles/v3/auto-hide-scrollbars.css');
      expect(mainTsx).toContain("installAutoHideScrollbars()");

      // Shell CSS no longer sets bare scrollbar-width on .gs-v2-sb-scroll that overrides WebKit rules in Chromium
      const sbScrollIdx = shellCss.indexOf(".gs-v2-sb-scroll");
      const sbScrollSnippet = sbScrollIdx >= 0 ? shellCss.slice(sbScrollIdx, sbScrollIdx + 240) : "";
      expect(sbScrollSnippet).not.toContain("scrollbar-width:");
    });
  });

  describe("R6 Track 1: Fixed-height internal-scroll modals", () => {
    beforeEach(() => {
      vi.spyOn(api, "listMemberTemplates").mockResolvedValue({ templates: SAMPLE_TEMPLATES });
      vi.spyOn(api, "listOrgTemplates").mockResolvedValue({ templates: SAMPLE_ORG_TEMPLATES });
      vi.spyOn(api, "listStudioMembers").mockResolvedValue({ members: [] });
    });

    it("defines .gs-modal-fixed-height with desktop and mobile viewport-clamped flex layout", () => {
      const overlaysCss = readWebFile("src/styles/v3/overlays.css");
      expect(overlaysCss).toContain(".gs-modal-fixed-height");
      expect(overlaysCss).toContain("height: min(var(--gs-modal-fixed-h, 640px), calc(100vh - 64px));");
      expect(overlaysCss).toContain("display: flex;");
      expect(overlaysCss).toContain("flex-direction: column;");
      expect(overlaysCss).toContain("overflow: hidden;");
      expect(overlaysCss).toContain("@media (max-width: 1023px)");
      expect(overlaysCss).toContain("calc(100dvh - 32px)");
    });

    it("keeps AddMemberModal fixed-height with pinned header/tabs/footer and scrollable body across all tabs", async () => {
      const user = userEvent.setup();
      render(
        <AddMemberModal
          open
          projectId="proj-r6"
          projectName="测试项目"
          existingMembers={SAMPLE_MEMBERS}
          onClose={vi.fn()}
        />,
      );

      const dialog = await screen.findByTestId("add-member-modal");
      expect(dialog).toHaveClass("gs-modal-fixed-height");

      const body = screen.getByTestId("add-member-modal-body");
      expect(body).toHaveClass("flex-1", "min-h-0", "overflow-y-auto");

      const footer = screen.getByTestId("add-member-modal-footer");
      expect(footer).toHaveClass("shrink-0");

      // Wait for templates to load
      await waitFor(() => {
        expect(screen.getByTestId("add-member-template-card-tpl-role-1")).toBeInTheDocument();
      });

      // Selecting a template keeps fixed height class, scrollable body, and pinned footer
      await user.click(screen.getByTestId("add-member-template-card-tpl-role-1"));
      expect(screen.getByTestId("add-member-confirm-template-btn")).toBeInTheDocument();
      expect(dialog).toHaveClass("gs-modal-fixed-height");
      expect(body).toHaveClass("flex-1", "min-h-0", "overflow-y-auto");
      expect(footer).toHaveClass("shrink-0");

      // Switch to blank tab and toggle bot <-> human
      await user.click(screen.getByTestId("add-member-tab-blank"));
      expect(dialog).toHaveClass("gs-modal-fixed-height");
      expect(footer.contains(screen.getByTestId("add-member-blank-submit"))).toBe(true);
      expect(body).toHaveClass("flex-1", "min-h-0", "overflow-y-auto");

      await user.click(screen.getByTestId("add-member-blank-kind-human"));
      expect(dialog).toHaveClass("gs-modal-fixed-height");
      expect(footer.contains(screen.getByTestId("add-member-blank-submit"))).toBe(true);

      // Switch to reuse tab
      await user.click(screen.getByTestId("add-member-tab-reuse"));
      expect(dialog).toHaveClass("gs-modal-fixed-height");
      expect(footer).toHaveClass("shrink-0");

      // Switch back to template tab
      await user.click(screen.getByTestId("add-member-tab-template"));
      expect(dialog).toHaveClass("gs-modal-fixed-height");
      expect(body).toHaveClass("flex-1", "min-h-0", "overflow-y-auto");
      expect(footer).toHaveClass("shrink-0");
    });

    it("applies fixed-height class to multi-tab/multi-step/filterable-list modals and keeps compact confirm dialogs auto-height", () => {
      const fixedHeightModals = [
        "src/components/CreateProjectModal.tsx",
        "src/components/WorkspaceDirectoryPicker.tsx",
        "src/components/settings/ModelPickerModal.tsx",
        "src/components/v3/overlays/CommandPalette.tsx",
        "src/components/team/MemberTemplateEditorModal.tsx",
        "src/components/onboarding/OnboardingWizard.tsx",
        "src/lib/plugins/browser/BrowserImportDialog.tsx",
        "src/lib/plugins/browser/BrowserVaultDialog.tsx",
        "src/components/settings/DispatchSimulatorDialog.tsx",
      ];
      for (const relPath of fixedHeightModals) {
        expect(readWebFile(relPath), relPath).toContain("gs-modal-fixed-height");
      }

      const compactDialogs = [
        "src/components/ui/ConfirmDialog.tsx",
        "src/components/v3/projects/DeleteProjectConfirmDialog.tsx",
      ];
      for (const relPath of compactDialogs) {
        expect(readWebFile(relPath), relPath).not.toContain("gs-modal-fixed-height");
      }
    });
  });
});

describe("[ui-v3-overlays]", () => {
  const NOW = 1_766_500_000_000;

  const TEST_USER: User = {
    id: "u-p6a",
    username: "admin",
    displayName: "制作人",
    role: "admin",
    permissions: ["view", "discuss", "task_manage", "project_manage", "governance_manage", "user_manage"],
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

  function installFetch(extraHandler?: (pathname: string, method: string) => Response | null) {
    return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const pathname = new URL(rawUrl, "http://127.0.0.1:3920").pathname;
      const method = (init?.method ?? "GET").toUpperCase();
      const custom = extraHandler?.(pathname, method);
      if (custom) return custom;
      if (pathname === "/api/auth/me") return jsonResponse({ user: TEST_USER, producerMemberId: "m-1" });
      if (pathname === "/healthz") return jsonResponse({ status: "ok", serverVersion: "0.7.0" });
      if (pathname === "/api/projects") return jsonResponse({ projects: [TEST_PROJECT] });
      if (pathname === "/api/studio/overview") {
        return jsonResponse({
          generatedAt: NOW,
          totals: { projects: 1, running: 0, needsYou: 1, waiting: 0, completedToday: 0 },
          projects: [],
          needsYouWorkItems: [
            {
              id: "wi-99",
              projectId: "p-star",
              projectName: "星际幸存者",
              number: 99,
              key: "WI-99",
              title: "确认 Boss 掉落率",
              question: "选择掉落区间",
              options: [],
              createdAt: NOW,
              updatedAt: NOW,
            },
          ],
        });
      }
      if (pathname === "/api/dispatch/overview") {
        return jsonResponse({ projects: [], pendingDecisions: [], pendingEvolutions: [], pendingEvolutionCount: 0 });
      }
      if (pathname === "/api/inbox") return jsonResponse({ blockers: [], gates: [] });
      if (pathname === "/api/org/inbox") return jsonResponse({ items: [], unreadCount: 0 });
      if (pathname === "/api/skills") return jsonResponse({ skills: [] });
      if (pathname === "/api/lan-pairing/pending") return jsonResponse({ requests: [] });
      if (pathname.endsWith("/work-items")) {
        return jsonResponse({
          items: [{ id: "wi-12", projectId: "p-star", number: 12, key: "WI-12", title: " Boss 阶段转场音效", status: "in_progress" }],
        });
      }
      if (pathname.endsWith("/knowledge")) {
        return jsonResponse({
          workspaceRoot: "/tmp",
          counts: { all: 1 },
          items: [{ path: "docs/design/combat.md", name: "combat.md", title: "战斗系统详案", category: "design" }],
        });
      }
      if (pathname.endsWith("/task-reports")) {
        return jsonResponse({
          reports: [{ taskId: "task-7", title: "UI 性能优化报告", status: "completed" }],
        });
      }
      if (pathname.endsWith("/org/members")) {
        return jsonResponse({
          members: [{ memberId: "m-lead", projectId: "p-star", kind: "bot", displayName: "程序主程", orgRole: "lead", enabled: true }],
          orgSettings: {},
          effectivePermissions: {},
        });
      }
      return jsonResponse({});
    });
  }

  describe("UI v3 P6-A overlays, notifications, confirm, recovery, lightbox, slash", () => {
    beforeEach(() => {
      window.localStorage.clear();
      resetNotificationsStoreForTests();
      Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1440 });
      Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: 900 });
      vi.stubGlobal("WebSocket", QuietWebSocket as unknown as typeof WebSocket);
      installFetch();
    });

    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    it("notifications store persists, deduplicates, caps at 100, and tracks read state", () => {
      for (let i = 0; i < 105; i += 1) {
        pushStudioNotification({ id: `n-${i}`, category: "system", title: `消息 ${i}`, tone: "info" });
      }
      expect(getNotificationsSnapshot().items.length).toBe(100);
      pushStudioNotification({ id: "n-104", category: "system", title: "更新消息 104", tone: "warning" });
      expect(getNotificationsSnapshot().items.filter((x) => x.id === "n-104").length).toBe(1);
      markNotificationRead("n-104");
      expect(getNotificationsSnapshot().items.find((x) => x.id === "n-104")?.read).toBe(true);
      markAllNotificationsRead();
      expect(getNotificationsSnapshot().items.every((x) => x.read)).toBe(true);
      clearStudioNotifications();
      expect(getNotificationsSnapshot().items.length).toBe(0);
    });

    it("NotificationCenter renders unread list, filters, marks all read, and shows empty state", () => {
      pushStudioNotification({ id: "notif-1", category: "system", title: "构建完成", tone: "success" });
      pushStudioNotification({ id: "notif-2", category: "update", title: "发现新版本", tone: "info" });
      const onOpenNeedsYou = vi.fn();
      render(
        <NotificationCenter
          open={true}
          onClose={vi.fn()}
          onOpenNeedsYouDock={onOpenNeedsYou}
        />,
      );

      expect(screen.getByTestId("notification-center-popover")).toBeTruthy();
      expect(screen.getByTestId("notification-item-notif-1")).toBeTruthy();
      expect(screen.getByTestId("notification-item-notif-2")).toBeTruthy();

      fireEvent.click(screen.getByTestId("notification-center-mark-all-read"));
      fireEvent.click(screen.getByTestId("notification-center-filter-unread"));
      expect(screen.getByTestId("notification-center-empty")).toBeTruthy();

      fireEvent.click(screen.getByTestId("notification-center-open-needs-you"));
      expect(onOpenNeedsYou).toHaveBeenCalledTimes(1);
    });

    it("ToastProvider is nested-safe and ToastStackPortal renders inside ui-toast-stack-slot", () => {
      render(
        <ToastProvider>
          <ToastProvider>
            <ToastStackPortal>
              <div data-testid="custom-stacked-toast">堆叠提示</div>
            </ToastStackPortal>
          </ToastProvider>
        </ToastProvider>,
      );
      expect(screen.getAllByTestId("ui-toast-viewport").length).toBe(1);
      const slot = screen.getByTestId("ui-toast-stack-slot");
      expect(within(slot).getByTestId("custom-stacked-toast")).toBeTruthy();
    });

    it("ToastStackPortal falls back gracefully when rendered standalone outside ToastProvider", () => {
      render(
        <ToastStackPortal>
          <div data-testid="standalone-toast">独立提示</div>
        </ToastStackPortal>,
      );
      expect(screen.getByTestId("standalone-toast")).toBeTruthy();
      expect(screen.queryByTestId("ui-toast-stack-slot")).toBeNull();
    });

    it("CommandPalette searches work items, docs, reports, members, highlights matches, and preserves P1-A testids", async () => {
      window.localStorage.setItem("gamestudio_selected_project_id", "p-star");
      const onClose = vi.fn();
      render(
        <ToastProvider>
          <StudioProvider>
            <WorkspaceV3Provider>
              <CommandPalette open={true} onClose={onClose} />
            </WorkspaceV3Provider>
          </StudioProvider>
        </ToastProvider>,
      );

      await screen.findByTestId("palette-item-global-overview");
      expect(screen.getByTestId("palette-item-action-new-project")).toBeTruthy();
      expect(screen.getByTestId("palette-item-action-settings")).toBeTruthy();
      expect(screen.getByTestId("palette-item-action-theme")).toBeTruthy();

      const input = screen.getByTestId("command-palette-input");
      fireEvent.change(input, { target: { value: "WI-12" } });
      const wiOption = await screen.findByTestId("palette-item-wi-wi-12");
      expect(wiOption.querySelector("mark.gs-v3-palette-mark")?.textContent).toBe("WI-12");

      fireEvent.change(input, { target: { value: "不存在的神秘指令xyz" } });
      expect(screen.getByText("没有匹配的结果")).toBeTruthy();
    });

    it("renders ConnectionBanner recovery details button and StaleServerRecoveryDialog preservation checklist", () => {
      const onOpenRecovery = vi.fn();
      const onRetry = vi.fn();
      const onPrimary = vi.fn();
      const onDismiss = vi.fn();

      render(
        <>
          <ConnectionBanner
            visible={true}
            serverRestartState={{ phase: "idle", activeTasksCount: 1 }}
            wsStatus="disconnected"
            syncStatus="error"
            syncError="控制面连接已中断"
            reconnectAttempt={3}
            nextRetrySeconds={5}
            onRetry={onRetry}
            onOpenRecoveryDialog={onOpenRecovery}
          />
          <StaleServerRecoveryDialog
            open={true}
            mode="stale_server"
            clientBuild="build-100"
            serverBuild="build-104"
            onPrimaryAction={onPrimary}
            onDismiss={onDismiss}
          />
        </>,
      );

      fireEvent.click(screen.getByTestId("connection-sync-recovery-details-btn"));
      expect(onOpenRecovery).toHaveBeenCalledTimes(1);

      const dialog = screen.getByTestId("stale-server-recovery-dialog");
      expect(dialog.textContent).toContain("输入草稿已自动保存在本地");
      expect(dialog.textContent).toContain("辅助面板已打开标签页状态已保留");
      expect(dialog.textContent).toContain("build-104");

      fireEvent.click(screen.getByTestId("stale-server-recovery-primary"));
      expect(onPrimary).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByTestId("stale-server-recovery-dismiss"));
      expect(onDismiss).toHaveBeenCalledTimes(1);
    });

    it("renders MediaLightbox with quiet chrome, thumbnail strip, and optional right-dock action", () => {
      const onOpenInRightDock = vi.fn();
      const onClose = vi.fn();
      const items = [
        { id: "i1", src: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='64' height='64'/>", alt: "图1", title: "图1" },
        { id: "i2", src: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='64' height='64'/>", alt: "图2", title: "图2" },
      ];
      render(
        <MediaLightbox
          open={true}
          items={items}
          index={0}
          onIndexChange={vi.fn()}
          onClose={onClose}
          onOpenInRightDock={onOpenInRightDock}
        />,
      );
      const lb = screen.getByTestId("media-lightbox");
      expect(lb.className).not.toContain("bg-black");
      fireEvent.click(screen.getByTestId("media-lightbox-open-dock"));
      expect(onOpenInRightDock).toHaveBeenCalledTimes(1);
      fireEvent.keyDown(window, { key: "Escape" });
      expect(onClose).toHaveBeenCalled();
    });

    it("CapabilityCuiPalette supports empty state and keyboard navigation", () => {
      const skills = [
        {
          id: "s1",
          slug: "slice-2d",
          name: "切图工具",
          status: "active",
          cuiSpec: { slashCommand: "/slice", aliases: [] },
        },
        {
          id: "s2",
          slug: "style-bible",
          name: "画风手册",
          status: "active",
          cuiSpec: { slashCommand: "/style", aliases: [] },
        },
      ] as unknown as Skill[];

      const { rerender } = render(
        <CapabilityCuiPalette
          skills={skills}
          query="/nonexistent"
          onClose={vi.fn()}
          onInsertPrompt={vi.fn()}
          onRunResult={vi.fn()}
        />,
      );
      expect(screen.getByTestId("cui-slash-empty")).toBeTruthy();

      rerender(
        <CapabilityCuiPalette
          skills={skills}
          query="/"
          onClose={vi.fn()}
          onInsertPrompt={vi.fn()}
          onRunResult={vi.fn()}
        />,
      );
      fireEvent.keyDown(window, { key: "ArrowDown" });
      expect(screen.getByTestId("cui-slash-item-style-bible").getAttribute("data-active")).toBe("true");
    });

    it("renders SubscriptionQuotaEntry popover cleanly with statusbar trigger", () => {
      render(
        <SubscriptionQuotaEntry
          variant="statusbar"
          testIdPrefix="subscription-quota"
          usage={{
            updatedAt: NOW,
            overall: { level: "high", ratio: 0.72 },
            items: [],
            pools: [],
          } as never}
          loading={false}
          error={null}
          open={true}
          onOpenChange={vi.fn()}
          onRefresh={vi.fn()}
          onOpenQuotaSettings={vi.fn()}
        />,
      );
      expect(screen.getByTestId("subscription-quota-trigger")).toBeTruthy();
      expect(document.getElementById("subscription-quota-popover")).toBeTruthy();
    });
  });
});

describe("[ui-v3-blind-fixes]", () => {
  const WEB_ROOT = path.resolve(__dirname, "..");

  const SAMPLE_PROJECT: Project = {
    id: "proj-star",
    slug: "uiv3-star-survivor",
    name: "星际幸存者",
    engineType: "unity",
    description: "demo",
    status: "active",
    priority: 80,
    defaultWorkspaceMode: "shared_locked",
    settings: {},
    createdAt: 1,
    updatedAt: 2,
  } as unknown as Project;

  function makeStudioStub(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
    return {
      authStatus: "authenticated",
      user: {
        id: "u1",
        username: "admin",
        displayName: "制作人",
        role: "admin",
        mustChangePassword: false,
      },
      projects: [SAMPLE_PROJECT],
      selectedProjectId: SAMPLE_PROJECT.id,
      activeTab: "chat",
      projectViewMode: "overview",
      leftSidebarCollapsed: false,
      effectiveLeftSidebarWidth: 268,
      leftSidebarMaxAllowed: 420,
      setLeftSidebarCollapsed: vi.fn(),
      setLeftSidebarWidth: vi.fn(),
      resetLeftSidebarWidth: vi.fn(),
      openProjectView: vi.fn(),
      openSettings: vi.fn(),
      openCreateProjectModal: vi.fn(),
      openRightDockPane: vi.fn(() => ""),
      setActiveTab: vi.fn(),
      setProjectViewMode: vi.fn(),
      isProjectSubviewUnread: () => false,
      can: () => true,
      refreshAll: vi.fn(async () => undefined),
      loadingData: false,
      dispatchOverview: { projects: [], pendingDecisions: [], pendingEvolutions: [] },
      inbox: { blockers: [], gates: [] },
      pendingLanPairings: [],
      approveLanPairing: vi.fn(async () => undefined),
      rejectLanPairing: vi.fn(async () => undefined),
      globalBoardVersion: 0,
      orgInboxVersion: 0,
      orgMembersVersionByProject: {},
      orgMessagesVersionByProject: {},
      ...overrides,
    } as unknown as StudioContextValue;
  }

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  describe("UI v3 blind-review remediation regressions", () => {
    it("HF-01 & P1-10b: gates QA galleries behind import.meta.env.DEV and keeps a single ToastProvider", () => {
      const appSrc = fs.readFileSync(path.join(WEB_ROOT, "src/App.tsx"), "utf8");
      const mainSrc = fs.readFileSync(path.join(WEB_ROOT, "src/main.tsx"), "utf8");
      expect(appSrc).toContain("import.meta.env.DEV");
      expect(appSrc).toContain("<ToastProvider>");
      expect(mainSrc).not.toContain("<ToastProvider>");
      expect(mainSrc).not.toContain("ToastProvider");
    });

    it("P1-01: main v3 surface styles use var(--gs-surface) for 3-tier hierarchy", () => {
      const shellCss = fs.readFileSync(path.join(WEB_ROOT, "src/styles/v3/shell.css"), "utf8");
      const boardCss = fs.readFileSync(path.join(WEB_ROOT, "src/styles/v3/board.css"), "utf8");
      const pagesCss = fs.readFileSync(path.join(WEB_ROOT, "src/styles/v3/pages.css"), "utf8");
      expect(shellCss).toMatch(/\.gs-v3-outlet\s*\{[^}]*var\(--gs-surface\)/);
      expect(boardCss).toMatch(/\.gs-v3-board-page\s*\{[^}]*var\(--gs-surface\)/);
      expect(pagesCss).toMatch(/\.gs-v3-page-shell\s*\{[^}]*var\(--gs-surface\)/);
      expect(shellCss).toContain("container-type: inline-size");
      expect(shellCss).toContain(".gs-v3-global-kpi-grid");
    });

    it("HF-04: WorkspaceOutlet omits generic header when hideHeader=true", () => {
      const { rerender } = render(
        <WorkspaceOutlet title="项目" hideHeader>
          <div data-testid="child">body</div>
        </WorkspaceOutlet>,
      );
      expect(screen.queryByTestId("workspace-outlet-header")).toBeNull();
      expect(screen.getByTestId("child")).toBeInTheDocument();

      rerender(
        <WorkspaceOutlet title="全局总览">
          <div data-testid="child">body</div>
        </WorkspaceOutlet>,
      );
      expect(screen.getByTestId("workspace-outlet-header")).toBeInTheDocument();
    });

    it("P1-04: GlobalOverviewView removes duplicate needs-you button and uses container-query grid", async () => {
      const openRightDockPane = vi.fn(() => "");
      vi.spyOn(overviewApi, "fetchStudioOverview").mockResolvedValue({
        generatedAt: Date.now(),
        filter: "all",
        totals: {
          totalProjects: 1,
          activeProjects: 1,
          attentionProjects: 0,
          runningProjects: 0,
          runningAgents: 0,
          needsYou: 1,
          todaySpendUsd: null,
          budgetRemainingPct: null,
        },
        projects: [],
      } as never);
      const studio = makeStudioStub({
        activeTab: "global_board",
        openRightDockPane,
      });
      render(
        <StudioContext.Provider value={studio}>
          <WorkspaceV3Provider>
            <GlobalOverviewView />
          </WorkspaceV3Provider>
        </StudioContext.Provider>,
      );
      expect(screen.getByTestId("global-overview-view").className).toContain("gs-v3-global-overview");
      expect(screen.queryByTestId("global-overview-open-needs-you")).toBeNull();
      // V-08: clicking needs_you KPI filters in-place without stealing focus to RightDock
      const needsYouTab = await screen.findByTestId("global-filter-tab-needs_you");
      fireEvent.click(needsYouTab);
      expect(openRightDockPane).not.toHaveBeenCalled();
    });

    it("P1-05: milestone progress respects manual mode", () => {
      const baseItems: WorkItem[] = [
        {
          id: "m1",
          projectId: "proj-star",
          number: 1,
          title: "M2 核心战斗闭环",
          itemType: "milestone",
          status: "in_progress",
          priority: "p0",
          isMilestone: true,
          phaseName: "M2",
          progressMode: "manual",
          progressPct: 64,
          labels: [],
          createdAt: 1,
          updatedAt: 1,
        } as unknown as WorkItem,
        ...Array.from({ length: 8 }, (_, idx) => ({
          id: `w${idx}`,
          projectId: "proj-star",
          number: idx + 2,
          title: `任务 ${idx}`,
          itemType: "task",
          status: idx === 0 ? "done" : "in_progress",
          priority: "p1",
          isMilestone: false,
          phaseName: "M2",
          progressMode: "auto",
          progressPct: idx === 0 ? 100 : 0,
          labels: [],
          createdAt: 1,
          updatedAt: 1,
        } as unknown as WorkItem)),
      ];
      const manualRes = computeOverview(
        {
          workItems: baseItems,
          members: [],
          reports: [],
          digest: null,
          turns: [],
          dispatchState: null,
          fetchedAt: Date.now(),
        } as never,
        false,
        async () => undefined,
      );
      expect(manualRes.milestone.progressPct).toBe(64);
      expect(manualRes.phases[0]?.progressPct).toBe(64);

      const autoItems = baseItems.map((it) =>
        it.id === "m1" ? { ...it, progressMode: "auto" as const, progressPct: 0 } : it,
      );
      const autoRes = computeOverview(
        {
          workItems: autoItems,
          members: [],
          reports: [],
          digest: null,
          turns: [],
          dispatchState: null,
          fetchedAt: Date.now(),
        } as never,
        false,
        async () => undefined,
      );
      expect(autoRes.milestone.progressPct).toBe(13);
      expect(autoRes.phases[0]?.progressPct).toBe(13);
    });

    it("P2: QA suppress flag hides live update toast without blocking gallery previewOutcome", () => {
      expect(isQaUpdateToastSuppressed()).toBe(false);
      window.localStorage.setItem(QA_SUPPRESS_UPDATE_TOAST_KEY, "1");
      expect(isQaUpdateToastSuppressed()).toBe(true);

      const { rerender } = render(
        <ToastProvider>
          <NativeUpdateToast serverVersion="0.8.0" />
        </ToastProvider>,
      );
      expect(screen.queryByTestId("native-update-toast")).toBeNull();

      rerender(
        <ToastProvider>
          <NativeUpdateToast
            serverVersion="0.8.0"
            previewOutcome={{
              status: "update_available",
              platform: "desktop",
              desktopUpdate: {
                available: true,
                version: "0.9.0",
                sourceEndpoint: "https://example.com",
              },
            } as never}
          />
        </ToastProvider>,
      );
      expect(screen.getByTestId("native-update-toast")).toBeInTheDocument();
    });

    it("P1-07: CreateGroupModal disables submit when title is empty or 0 members selected", () => {
      render(
        <CreateGroupModal
          open
          projectId="proj-star"
          members={[
            {
              memberId: "m1",
              projectId: "proj-star",
              kind: "bot",
              displayName: "周程序",
              orgRole: "member",
              enabled: true,
              title: "主程",
            } as never,
          ]}
          onClose={vi.fn()}
        />,
      );
      const submit = screen.getByTestId("create-group-submit-btn");
      expect(submit).toBeDisabled();
      fireEvent.change(screen.getByTestId("create-group-title-input"), {
        target: { value: "战斗讨论组" },
      });
      expect(submit).toBeDisabled();
      fireEvent.click(screen.getByTestId("create-group-member-m1"));
      expect(submit).not.toBeDisabled();
    });

    it("P1-08: MobileNavDrawer renders v3 switcher without legacy labels or 9-item tree", () => {
      render(
        <MobileNavDrawer
          open
          onClose={vi.fn()}
          activeTab="chat"
          projectViewMode="overview"
          effectiveProjectId={SAMPLE_PROJECT.id}
          projects={[SAMPLE_PROJECT]}
          overviewByProjectId={new Map()}
          dagByProject={{}}
          knowledgeCountByProject={{}}
          triageCount={2}
          connectionLabel="局域网"
          canManageProjects={true}
          refreshingRuntime={false}
          isProjectSubviewUnread={() => false}
          markProjectSubviewSeen={vi.fn()}
          onOpenGlobalHome={vi.fn()}
          onOpenMemberTemplates={vi.fn()}
          onSelectProjectChat={vi.fn()}
          onOpenProjectView={vi.fn()}
          onRefreshRuntime={vi.fn()}
          onCreateProject={vi.fn()}
          displayName="制作人"
          username="admin"
          roleLabel="管理员"
          mustChangePassword={false}
          loadingData={false}
          accountMenuOpen={false}
          onAccountMenuOpenChange={vi.fn()}
          onOpenSettings={vi.fn()}
          onOpenAccountModal={vi.fn()}
          onRefreshAll={vi.fn()}
          onLogout={vi.fn()}
        />,
      );
      const drawer = screen.getByTestId("mobile-nav-drawer");
      expect(within(drawer).getByText("全局总览")).toBeInTheDocument();
      expect(within(drawer).getByTestId(`drawer-project-${SAMPLE_PROJECT.slug}-board`)).toBeInTheDocument();
      expect(within(drawer).getByTestId(`drawer-project-${SAMPLE_PROJECT.slug}-comm`)).toBeInTheDocument();
      expect(within(drawer).getByTestId("drawer-global-member-templates")).toBeInTheDocument();
      expect(within(drawer).getByTestId("drawer-global-settings")).toBeInTheDocument();
      for (const banned of ["全局中心", "项目总览", "通用调度", "通用能力库", "机器人模板"]) {
        expect(drawer.textContent).not.toContain(banned);
      }
    });

    it("P1-11: QA flag suppresses LanPairingApprovalToast", () => {
      const studioWithPairing = makeStudioStub({
        pendingLanPairings: [
          {
            id: "pair-1",
            deviceName: "iPhone",
            deviceModel: "iPhone 16",
            platform: "ios",
            remoteIp: "192.168.1.5",
            verificationCode: "123456",
            createdAt: Date.now(),
            expiresAt: Date.now() + 60_000,
          },
        ] as never,
      });
      window.localStorage.setItem("gamestudio_qa_suppress_lan_pairing", "1");
      const { rerender } = render(
        <ToastProvider>
          <StudioContext.Provider value={studioWithPairing}>
            <LanPairingApprovalToast />
          </StudioContext.Provider>
        </ToastProvider>,
      );
      expect(screen.queryByTestId("lan-pairing-approval-toast")).toBeNull();

      window.localStorage.removeItem("gamestudio_qa_suppress_lan_pairing");
      rerender(
        <ToastProvider>
          <StudioContext.Provider value={studioWithPairing}>
            <LanPairingApprovalToast />
          </StudioContext.Provider>
        </ToastProvider>,
      );
      expect(screen.getByTestId("lan-pairing-approval-toast")).toBeInTheDocument();
    });
  });
});

describe("[ui-v3-blind-round2-fixes]", () => {
  describe("UI v3 Blind Review Round 2 invariants", () => {
    it("P1-04: Right->Right child tabs pop LIFO on Escape while independent root tabs collapse", () => {
      let state = INITIAL_RIGHT_DOCK_STATE;
      state = rightDockReducer(state, {
        type: "open_pane",
        id: "rd-1",
        input: {
          kind: "org_thread",
          title: "线程回复",
          payload: { projectId: "p1", threadId: "t1" },
        },
      });
      const rootTabId = state.tabs[0]!.id;
      expect(state.tabs).toHaveLength(1);

      // Chained child opened with injected fromRightDock/parentTabId
      state = rightDockReducer(state, {
        type: "open_pane",
        id: "rd-2",
        input: {
          kind: "member_profile",
          title: "周程序",
          payload: { projectId: "p1", memberId: "m1" },
          fromRightDock: true,
          parentTabId: rootTabId,
        },
      });
      expect(state.tabs).toHaveLength(2);
      expect(state.tabs[1]!.parentTabId).toBe(rootTabId);

      // First Esc pops child tab back to parent (2 -> 1)
      state = rightDockReducer(state, { type: "pop_escape" });
      expect(state.open).toBe(true);
      expect(state.tabs).toHaveLength(1);
      expect(state.tabs[0]!.id).toBe(rootTabId);

      // Second Esc collapses dock preserving snapshot
      state = rightDockReducer(state, { type: "pop_escape" });
      expect(state.open).toBe(false);
      expect(state.tabs).toHaveLength(1);
      expect(state.lastCollapsedSnapshot?.activeTabId).toBe(rootTabId);

      // Two independent root tabs (parentTabId === null) collapse together
      state = rightDockReducer(state, {
        type: "open_pane",
        id: "rd-3",
        input: { kind: "work_item", title: "WI-1", payload: { projectId: "p1", itemId: "w1" } },
      });
      state = rightDockReducer(state, {
        type: "open_pane",
        id: "rd-4",
        input: { kind: "work_item", title: "WI-2", payload: { projectId: "p1", itemId: "w2" } },
      });
      expect(state.tabs.every((t: { parentTabId?: string | null }) => !t.parentTabId)).toBe(true);
      state = rightDockReducer(state, { type: "pop_escape" });
      expect(state.open).toBe(false);
    });

    it("P1-04: WorkItem->WorkerSession and WorkerSession->CapabilityRun pop LIFO", () => {
      let state = INITIAL_RIGHT_DOCK_STATE;
      state = rightDockReducer(state, {
        type: "open_pane",
        id: "wi-1",
        input: { kind: "work_item", title: "WI-1", payload: { projectId: "p1", itemId: "w1" } },
      });
      state = rightDockReducer(state, {
        type: "open_pane",
        id: "ws-1",
        input: {
          kind: "worker_session",
          title: "Worker",
          payload: { projectId: "p1", jobId: "j1" },
          fromRightDock: true,
          parentTabId: "wi-1",
        },
      });
      state = rightDockReducer(state, {
        type: "open_pane",
        id: "cap-1",
        input: {
          kind: "capability_run",
          title: "Run",
          payload: { result: { slug: "test" } },
          fromRightDock: true,
          parentTabId: "ws-1",
        },
      });
      expect(state.tabs.map((t) => t.id)).toEqual(["wi-1", "ws-1", "cap-1"]);
      state = rightDockReducer(state, { type: "pop_escape" });
      expect(state.open).toBe(true);
      expect(state.tabs.map((t) => t.id)).toEqual(["wi-1", "ws-1"]);
      state = rightDockReducer(state, { type: "pop_escape" });
      expect(state.open).toBe(true);
      expect(state.tabs.map((t) => t.id)).toEqual(["wi-1"]);
      state = rightDockReducer(state, { type: "pop_escape" });
      expect(state.open).toBe(false);
    });

    it("P2-10: unknown/missing worker job resolves to quiet neutral 未找到", () => {
      expect(getWorkerStatusLabel("not_found")).toBe("未找到");
      const sig = resolveWorkerJobSignal("not_found");
      expect(sig.label).toBe("未找到");
      expect(sig.showDot).toBe(false);
      expect(sig.breathing).toBe(false);
    });
  });
});

describe("[ui-v3-workspace-startup]", () => {
  const PROJECTS = [
    { id: "p-star", status: "active" },
    { id: "p-mist", status: "active" },
    { id: "p-archived", status: "archived" },
  ];

  describe("UI v3 workspace startup resolution", () => {
    beforeEach(() => {
      window.localStorage.clear();
    });

    it("1. lands on project overview board for valid lastProjectId under default last_project_board", () => {
      expect(
        resolveStartupLocation({
          pref: "last_project_board",
          lastProjectId: "p-star",
          projects: PROJECTS,
          accessibleProjectIds: new Set(["p-star", "p-mist"]),
        }),
      ).toEqual({
        activeTab: "chat",
        projectId: "p-star",
        viewMode: "overview",
      });
    });

    it("2. falls back to global_board when lastProjectId was deleted", () => {
      expect(
        resolveStartupLocation({
          pref: "last_project_board",
          lastProjectId: "p-deleted",
          projects: PROJECTS,
          accessibleProjectIds: new Set(["p-star", "p-mist"]),
        }),
      ).toEqual({
        activeTab: "global_board",
        projectId: "all",
        viewMode: "overview",
      });
    });

    it("3. falls back to global_board when there are no projects or no history", () => {
      expect(
        resolveStartupLocation({
          pref: "last_project_board",
          lastProjectId: null,
          projects: [],
        }),
      ).toEqual({
        activeTab: "global_board",
        projectId: "all",
        viewMode: "overview",
      });
      expect(
        resolveStartupLocation({
          pref: "last_project_board",
          lastProjectId: "all",
          projects: PROJECTS,
        }),
      ).toEqual({
        activeTab: "global_board",
        projectId: "all",
        viewMode: "overview",
      });
    });

    it("4. falls back to global_board when lastProjectId is inaccessible", () => {
      expect(
        resolveStartupLocation({
          pref: "last_project_board",
          lastProjectId: "p-mist",
          projects: PROJECTS,
          accessibleProjectIds: ["p-star"],
        }),
      ).toEqual({
        activeTab: "global_board",
        projectId: "all",
        viewMode: "overview",
      });
    });

    it("5. falls back to global_board when lastProjectId is archived locally or by status", () => {
      expect(
        resolveStartupLocation({
          pref: "last_project_board",
          lastProjectId: "p-star",
          projects: PROJECTS,
          archivedProjectIds: ["p-star"],
        }),
      ).toEqual({
        activeTab: "global_board",
        projectId: "all",
        viewMode: "overview",
      });
      expect(
        resolveStartupLocation({
          pref: "last_project_board",
          lastProjectId: "p-archived",
          projects: PROJECTS,
        }),
      ).toEqual({
        activeTab: "global_board",
        projectId: "all",
        viewMode: "overview",
      });
    });

    it("6. honors global_overview preference even with a valid lastProjectId", () => {
      expect(
        resolveStartupLocation({
          pref: "global_overview",
          lastProjectId: "p-star",
          projects: PROJECTS,
        }),
      ).toEqual({
        activeTab: "global_board",
        projectId: "all",
        viewMode: "overview",
      });
    });

    it("7. maps legacy gamestudio_project_view=chat to comm and global_home to global_board", () => {
      expect(normalizeLegacyProjectViewMode("chat")).toBe("comm");
      expect(normalizeLegacyProjectViewMode("reports")).toBe("board");
      expect(normalizeLegacyProjectViewMode("board")).toBe("board");
      expect(normalizeLegacyProjectViewMode("unknown")).toBe("overview");

      expect(
        resolveStartupLocation({
          pref: "last_location",
          lastProjectId: "p-star",
          projects: PROJECTS,
          savedTab: "chat",
          savedProjectView: "chat",
        }),
      ).toEqual({
        activeTab: "chat",
        projectId: "p-star",
        viewMode: "comm",
      });

      expect(
        resolveStartupLocation({
          pref: "last_location",
          lastProjectId: "p-star",
          projects: PROJECTS,
          savedTab: "global_home",
          savedProjectView: "board",
        }),
      ).toEqual({
        activeTab: "global_board",
        projectId: "all",
        viewMode: "overview",
      });
      expect(
        resolveStartupLocation({
          pref: "last_location",
          lastProjectId: "p-star",
          projects: PROJECTS,
          savedTab: "capabilities",
        }),
      ).toEqual({
        activeTab: "capabilities",
        projectId: "all",
        viewMode: "overview",
      });
      expect(
        resolveStartupLocation({
          pref: "last_location",
          lastProjectId: "p-star",
          projects: PROJECTS,
          savedTab: "chat",
          savedProjectView: "skills",
        }),
      ).toEqual({
        activeTab: "chat",
        projectId: "p-star",
        viewMode: "skills",
      });
    });

    it("8. applies the same startup preference on mobile without forcing global_home", () => {
      expect(MOBILE_HOME_MIGRATION_KEY).toBe("gamestudio_mobile_home_v4_init");
      expect(
        resolveStartupLocation({
          pref: "last_project_board",
          lastProjectId: "p-star",
          projects: PROJECTS,
          isMobile: true,
        }),
      ).toEqual({
        activeTab: "chat",
        projectId: "p-star",
        viewMode: "overview",
      });
    });

    it("derives workspaceMode cleanly from ProjectViewMode", () => {
      expect(deriveWorkspaceMode("comm")).toBe("comm");
      expect(deriveWorkspaceMode("chat")).toBe("comm");
      expect(deriveWorkspaceMode("overview")).toBe("board");
      expect(deriveWorkspaceMode("board")).toBe("board");
      expect(deriveWorkspaceMode("reports")).toBe("board");
      expect(deriveWorkspaceMode("knowledge")).toBe("board");
      expect(deriveWorkspaceMode("skills")).toBe("board");
      expect(deriveWorkspaceMode("preview")).toBe("board");
      expect(deriveWorkspaceMode("team")).toBe("board");
    });

    it("persists and restores per-project board/comm/global preferences safely", () => {
      expect(STARTUP_PREF_KEY).toBe("gamestudio_v3_startup");
      expect(GLOBAL_FILTER_KEY).toBe("gamestudio_v3_global_filter");
      expect(boardViewStorageKey("p-1")).toBe("gamestudio_v3_board_view:p-1");
      expect(commSelectionStorageKey("p-1")).toBe("gamestudio_v3_comm_sel:p-1");
      expect(commPrefsStorageKey("p-1")).toBe("gamestudio_v3_comm_prefs:p-1");
      expect(boardLastSubviewStorageKey("p-1")).toBe("gamestudio_v3_board_subview:p-1");

      expect(readStartupPreference()).toBe("last_project_board");
      writeStartupPreference("global_overview");
      expect(readStartupPreference()).toBe("global_overview");

      expect(readGlobalFilter()).toBe("all");
      writeGlobalFilter("attention");
      expect(readGlobalFilter()).toBe("attention");

      expect(readBoardView("p-1")).toBe("kanban");
      writeBoardView("p-1", "gantt");
      expect(readBoardView("p-1")).toBe("gantt");

      expect(readBoardLastSubview("p-1")).toBe("overview");
      writeBoardLastSubview("p-1", "reports");
      expect(readBoardLastSubview("p-1")).toBe("reports");

      expect(readCommSelection("p-1")).toEqual({ kind: "supervisor" });
      writeCommSelection("p-1", { kind: "group", threadId: "t-1" });
      expect(readCommSelection("p-1")).toEqual({ kind: "group", threadId: "t-1" });
      window.localStorage.setItem(commSelectionStorageKey("p-1"), "{bad json");
      expect(readCommSelection("p-1")).toEqual({ kind: "supervisor" });

      expect(readCommPrefs("p-1")).toEqual({});
      writeCommPrefs("p-1", { m1: { expanded: true, pinned: true, muted: false } });
      expect(readCommPrefs("p-1")).toEqual({ m1: { expanded: true, pinned: true, muted: false } });
    });

    it("parses startup deep links (?project=&item=&tab=&report=&plan=)", () => {
      expect(parseStartupDeepLink("")).toBeNull();
      expect(parseStartupDeepLink("?foo=bar")).toBeNull();
      expect(
        parseStartupDeepLink("?project=p-star&item=wi-12&tab=report"),
      ).toEqual({
        projectId: "p-star",
        itemId: "wi-12",
        tab: "report",
        reportId: null,
        planId: null,
      });
      expect(
        parseStartupDeepLink("?project=p-star&report=tkt-9&tab=invalid"),
      ).toEqual({
        projectId: "p-star",
        itemId: null,
        tab: null,
        reportId: "tkt-9",
        planId: null,
      });
    });

    it("persists isAllProjectsScope safely with default false", () => {
      expect(ALL_PROJECTS_SCOPE_KEY).toBe("gamestudio_v8_all_projects_scope");
      expect(readAllProjectsScope()).toBe(false);
      writeAllProjectsScope(true);
      expect(readAllProjectsScope()).toBe(true);
      window.localStorage.setItem(ALL_PROJECTS_SCOPE_KEY, "1");
      expect(readAllProjectsScope()).toBe(true);
      writeAllProjectsScope(false);
      expect(readAllProjectsScope()).toBe(false);
      window.localStorage.setItem(ALL_PROJECTS_SCOPE_KEY, "invalid");
      expect(readAllProjectsScope()).toBe(false);
    });
  });
});
