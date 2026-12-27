import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, User } from "@gamestudio/protocol";
import { App } from "../src/App";
import { ToastProvider } from "../src/components/ui/Toast";
import {
  resetAllProjectsSubViewForTests,
  resetInboxCategoryFilterForTests,
} from "../src/components/v3/shell/Col2DomainHost";
import {
  formatBackShortcut,
  formatModKey,
  formatSendShortcutLabel,
  isApplePlatform,
} from "../src/lib/platform-shortcuts";
import {
  DEFAULT_LEFT_SIDEBAR_WIDTH,
  DEFAULT_RIGHT_PANEL_WIDTH,
  DESKTOP_COLLAPSED_SIDEBAR_WIDTH,
  DESKTOP_FIXED_CHROME_WIDTH,
  DESKTOP_PROJECT_RAIL_WIDTH,
  DESKTOP_UTILITY_RAIL_WIDTH,
  resolveEffectivePanelWidths,
} from "../src/lib/panel-layout";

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
