import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef } from "react";
import type { Project, SubscriptionUsageSummary } from "@gamestudio/protocol";
import {
  DEFAULT_MOBILE_PRIMARY_TAB,
  MOBILE_PRIMARY_TABS,
  RAIL_DOMAINS,
} from "../src/lib/domains/domain-registry";
import {
  getMobileTabScroll,
  mobileNavStackActions,
  resetMobileNavStackForTests,
  resolveInitialStudioTab,
  resolveMobileBackAction,
  saveMobileTabScroll,
  shouldHideMobileTabBar,
  useMobileNavStack,
} from "../src/lib/mobile-navigation";
import { resolveStartupLocation } from "../src/lib/v3/workspace-state";
import { useSwipeDismissKeyboard } from "../src/lib/v3/use-swipe-dismiss-keyboard";
import { MobileTabBar } from "../src/components/v3/mobile/MobileTabBar";
import { MobileShellHeader } from "../src/components/v3/shell/MobileShell";
import { MobileSettingsHome } from "../src/components/v3/mobile/MobileSettingsHome";
import { MobileHyperlinkSheet } from "../src/components/v3/mobile/MobileHyperlinkSheet";
import { MobileGovernanceHubView } from "../src/components/v3/mobile/MobileGovernanceHubView";
import { MobileHostConnectionCard } from "../src/components/v3/mobile/MobileHostConnectionCard";
import { ToastProvider } from "../src/components/ui/Toast";
import { createRightDockPaneRegistry, type RightDockTab } from "../src/lib/right-dock";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { StudioSettingsView } from "../src/components/StudioSettingsView";
import * as lanDiscovery from "../src/lib/lan-discovery";
import * as runtime from "../src/lib/runtime";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const BASE_MOBILE_HEADER_PROPS = {
  settingsSection: "general" as const,
  connectionChannel: "lan_direct" as const,
  onOpenSettings: () => {},
  displayName: "制作人",
  username: "admin",
  roleLabel: "Owner",
  mustChangePassword: false,
  loadingData: false,
  topAccountMenuOpen: false,
  onTopAccountMenuOpenChange: () => {},
  onOpenAccountModal: () => {},
  onRefreshAll: () => {},
  onLogout: () => {},
};

const NOW = 1_766_500_000_000;

const TEST_PROJECT: Project = {
  id: "proj-v9-1",
  name: "星际幸存者",
  slug: "star-survivor",
  description: "动作肉鸽",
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

const SAMPLE_USAGE: SubscriptionUsageSummary = {
  generatedAt: NOW,
  dailyBudgetUsd: 10,
  overall: {
    level: "plenty",
    label: "充裕",
    ratio: 0.2,
    percent: 20,
    enabledCount: 1,
    measurableCount: 1,
    unavailableCount: 0,
    bottleneckId: null,
    bottleneckName: null,
    totalTodayRuns: 2,
    totalActiveRuns: 1,
    totalTodayTokens: 8000,
    totalTodayCostUsd: 0.5,
  },
  items: [],
};

describe("Mobile v9.0 Phase A — 4-Tab Shell, Push Stack, Safe Area & Tab 4 「我」", () => {
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    resetMobileNavStackForTests();
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
  });

  afterEach(() => {
    resetMobileNavStackForTests();
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: originalWidth,
    });
    delete document.documentElement.dataset.keyboardOpen;
    vi.restoreAllMocks();
  });

  describe("1. 4-Tab mobile registry & cold-start default", () => {
    it("keeps desktop RAIL_DOMAINS at 7 domains untouched", () => {
      expect(RAIL_DOMAINS.map((d) => d.id)).toEqual([
        "inbox",
        "comm",
        "tasks",
        "board",
        "docs",
        "team",
        "preview",
      ]);
    });

    it("defines MOBILE_PRIMARY_TABS in exact order 沟通 · 收件箱 · 项目 · 我 with default comm", () => {
      expect(DEFAULT_MOBILE_PRIMARY_TAB).toBe("comm");
      expect(MOBILE_PRIMARY_TABS.map((t) => ({ id: t.id, label: t.label, testId: t.testId }))).toEqual([
        { id: "comm", label: "沟通", testId: "mobile-tab-comm" },
        { id: "inbox", label: "收件箱", testId: "mobile-tab-inbox" },
        { id: "projects", label: "项目", testId: "mobile-tab-projects" },
        { id: "me", label: "我", testId: "mobile-tab-me" },
      ]);
    });

    it("defaults cold-start mobile startup to comm while keeping desktop behavior intact", () => {
      expect(
        resolveInitialStudioTab({
          savedTab: null,
          isMobile: true,
          mobileHomeMigrated: false,
          hasSavedProject: true,
        }),
      ).toBe("chat");
      expect(
        resolveInitialStudioTab({
          savedTab: null,
          isMobile: true,
          mobileHomeMigrated: false,
          hasSavedProject: false,
        }),
      ).toBe("global_chat");
      expect(
        resolveInitialStudioTab({
          savedTab: null,
          isMobile: false,
          mobileHomeMigrated: false,
          hasSavedProject: false,
        }),
      ).toBe("global_board");

      expect(
        resolveStartupLocation({
          isMobile: true,
          projects: [TEST_PROJECT],
          lastProjectId: TEST_PROJECT.id,
          pref: "last_project_board",
        }),
      ).toEqual({
        activeTab: "chat",
        projectId: TEST_PROJECT.id,
        viewMode: "comm",
      });
      expect(
        resolveStartupLocation({
          isMobile: true,
          projects: [],
          pref: "last_project_board",
        }),
      ).toEqual({
        activeTab: "global_chat",
        projectId: "all",
        viewMode: "comm",
      });
      expect(
        resolveStartupLocation({
          isMobile: false,
          projects: [TEST_PROJECT],
          lastProjectId: TEST_PROJECT.id,
          pref: "last_project_board",
        }),
      ).toEqual({
        activeTab: "chat",
        projectId: TEST_PROJECT.id,
        viewMode: "overview",
      });
    });

    it("renders MobileTabBar with 4 equal tabs, zero More button, and sole amber badge on 收件箱", async () => {
      const user = userEvent.setup();
      const onSelectTab = vi.fn();

      const { rerender } = render(
        <MobileTabBar
          activeTab="comm"
          needsYouCount={7}
          onSelectTab={onSelectTab}
        />,
      );

      const bar = screen.getByTestId("mobile-tab-bar");
      const buttons = within(bar).getAllByRole("button");
      expect(buttons.map((b) => b.textContent?.replace(/\d+/g, "").trim())).toEqual([
        "沟通",
        "收件箱",
        "项目",
        "我",
      ]);
      expect(within(bar).queryByTestId("mobile-tab-more")).toBeNull();
      expect(within(bar).getByTestId("mobile-tab-comm")).toHaveAttribute("aria-current", "page");
      expect(within(bar).getByTestId("mobile-tab-inbox-badge")).toHaveTextContent("7");
      for (const btn of buttons) {
        if (btn.getAttribute("data-testid") !== "mobile-tab-inbox") {
          expect(within(btn).queryByTestId("mobile-tab-inbox-badge")).toBeNull();
        }
      }

      await user.click(within(bar).getByTestId("mobile-tab-me"));
      expect(onSelectTab).toHaveBeenCalledWith("me");

      rerender(
        <MobileTabBar
          activeTab="comm"
          hidden={true}
          needsYouCount={7}
          onSelectTab={onSelectTab}
        />,
      );
      expect(screen.queryByTestId("mobile-tab-bar")).toBeNull();
    });
  });

  describe("2. Explicit push-stack navigation & shouldHideMobileTabBar", () => {
    it("shows tab bar on 4 roots and hides it on every pushed detail, workbench, sheet, and keyboard open", () => {
      const base = {
        activeMobileTab: "comm" as const,
        commDetailOpen: false,
        workerSessionOpen: false,
        inboxDetailOpen: false,
        projectWorkbenchId: null as string | null,
        projectWorkbenchSubTab: "tasks" as const,
        projectDetailOpen: false,
        meSettingsSection: null,
        meGovernanceListOpen: false,
        meStudioPage: null,
        hyperlinkSheetOpen: false,
        keyboardOpen: false,
      };

      expect(shouldHideMobileTabBar(base)).toBe(false);
      expect(shouldHideMobileTabBar({ ...base, activeMobileTab: "inbox" })).toBe(false);
      expect(shouldHideMobileTabBar({ ...base, activeMobileTab: "projects" })).toBe(false);
      expect(shouldHideMobileTabBar({ ...base, activeMobileTab: "me" })).toBe(false);

      expect(shouldHideMobileTabBar({ ...base, commDetailOpen: true })).toBe(true);
      expect(shouldHideMobileTabBar({ ...base, workerSessionOpen: true })).toBe(true);
      expect(shouldHideMobileTabBar({ ...base, inboxDetailOpen: true })).toBe(true);
      expect(shouldHideMobileTabBar({ ...base, projectWorkbenchId: "p-1" })).toBe(true);
      expect(shouldHideMobileTabBar({ ...base, projectDetailOpen: true })).toBe(true);
      expect(shouldHideMobileTabBar({ ...base, meSettingsSection: "general" })).toBe(true);
      expect(shouldHideMobileTabBar({ ...base, activeMobileTab: "me", meSettingsSection: null })).toBe(false);
      expect(shouldHideMobileTabBar({ ...base, meGovernanceListOpen: true })).toBe(true);
      expect(shouldHideMobileTabBar({ ...base, meStudioPage: "workflows" })).toBe(true);
      expect(shouldHideMobileTabBar({ ...base, hyperlinkSheetOpen: true })).toBe(true);
      expect(shouldHideMobileTabBar({ ...base, keyboardOpen: true })).toBe(true);
    });

    it("unwinds back stack deterministically one layer at a time", () => {
      const base = {
        activeMobileTab: "comm" as const,
        commDetailOpen: false,
        workerSessionOpen: false,
        inboxDetailOpen: false,
        projectWorkbenchId: null as string | null,
        projectDetailOpen: false,
        meSettingsSection: null,
        meGovernanceListOpen: false,
        meStudioPage: null,
        hyperlinkSheetOpen: false,
        mobileDrawerOpen: false,
        activeTab: "global_chat" as const,
        projectViewMode: "comm" as const,
      };

      expect(resolveMobileBackAction(base)).toBe("none");
      expect(resolveMobileBackAction({ ...base, hasActiveOverlay: true, commDetailOpen: true })).toBe("close_active_overlay");
      expect(resolveMobileBackAction({ ...base, mobileDrawerOpen: true, commDetailOpen: true })).toBe("close_mobile_drawer");
      expect(resolveMobileBackAction({ ...base, hyperlinkSheetOpen: true, commDetailOpen: true })).toBe("close_hyperlink_sheet");
      expect(resolveMobileBackAction({ ...base, workerSessionOpen: true, commDetailOpen: true })).toBe("close_worker_live_session");
      expect(resolveMobileBackAction({ ...base, projectDetailOpen: true, projectWorkbenchId: "p-1" })).toBe("exit_project_detail");
      expect(resolveMobileBackAction({ ...base, commDetailOpen: true })).toBe("exit_comm_detail");
      expect(resolveMobileBackAction({ ...base, inboxDetailOpen: true })).toBe("exit_inbox_detail");
      expect(resolveMobileBackAction({ ...base, meSettingsSection: "appearance" })).toBe("exit_me_settings");
      expect(resolveMobileBackAction({ ...base, meStudioPage: "nodes" })).toBe("exit_me_studio_page");
      expect(resolveMobileBackAction({ ...base, meGovernanceListOpen: true })).toBe("exit_me_governance");
      expect(resolveMobileBackAction({ ...base, projectWorkbenchId: "p-1" })).toBe("exit_project_workbench");
      expect(resolveMobileBackAction({ ...base, activeMobileTab: "me" })).toBe("return_comm_root");
    });

    it("tracks stack actions and preserves scroll position per root tab", () => {
      const { result } = renderHook(() => useMobileNavStack());
      expect(result.current.activeMobileTab).toBe("comm");

      act(() => {
        saveMobileTabScroll("comm", 320);
        saveMobileTabScroll("me", 140);
        mobileNavStackActions.openProjectWorkbench("proj-v9-1", "board");
      });

      expect(result.current.activeMobileTab).toBe("projects");
      expect(result.current.projectWorkbenchId).toBe("proj-v9-1");
      expect(result.current.projectWorkbenchSubTab).toBe("board");
      expect(getMobileTabScroll("comm")).toBe(320);
      expect(getMobileTabScroll("me")).toBe(140);

      act(() => {
        mobileNavStackActions.closeProjectWorkbench();
      });
      expect(result.current.projectWorkbenchId).toBeNull();
    });
  });

  describe("3. Tab 4 「我」 & mobile StudioSettingsView (no SettingsInlineSidebar)", () => {
    it("renders circular profile card (non-clickable avatar + explicit 头像与资料), host health card, governance hub, 3×12 R7 settings, and logout confirmation", async () => {
      const user = userEvent.setup();
      const onOpenSettings = vi.fn();
      const onOpenGovernance = vi.fn();
      const onOpenCreatorStudio = vi.fn();
      const onLogout = vi.fn();
      vi.spyOn(lanDiscovery, "discoverLanServers").mockResolvedValue({
        servers: [
          {
            proto: "gamestudio-lan-v1",
            instanceId: "srv-1",
            serverName: "Mac Studio",
            httpPort: 3900,
            lanUrls: ["http://192.168.1.10:3900"],
            version: "0.9.0",
            pairingRequired: true,
            reachableUrl: "http://192.168.1.10:3900",
            latencyMs: 12,
          },
        ],
        diagnostics: {
          nativeScanAvailable: false,
          wifiConnected: true,
          udpSentCount: 0,
          mdnsFoundCount: 0,
          interfacesCount: 1,
          probedUrlsCount: 1,
          errors: [],
          hint: null,
        },
      });

      render(
        <ToastProvider>
          <MobileSettingsHome
            displayName="林致远"
            username="linzhiyuan"
            roleLabel="主制作人"
            connectionLabel="内网 · 在线"
            serverVersion="0.9.0"
            usage={SAMPLE_USAGE}
            onOpenQuota={vi.fn()}
            onOpenSettings={onOpenSettings}
            onOpenGovernance={onOpenGovernance}
            onOpenCreatorStudio={onOpenCreatorStudio}
            onOpenAccountModal={vi.fn()}
            onRefreshAll={vi.fn()}
            onLogout={onLogout}
          />
        </ToastProvider>,
      );

      // Identity card: clicking avatar must NOT open picker
      const headerAvatar = screen.getByTestId("mobile-me-header-avatar");
      fireEvent.click(headerAvatar);
      expect(screen.queryByTestId("avatar-picker-modal")).toBeNull();
      const avatarBtn = screen.getByTestId("mobile-me-avatar-btn");
      expect(avatarBtn).toHaveAttribute("data-avatar-settings-entry", "explicit");
      expect(avatarBtn).toHaveTextContent("头像与资料");

      // Host connection health card
      const healthCard = screen.getByTestId("mobile-host-health-card");
      expect(within(healthCard).getByText(/v0\.9\.0/)).toBeInTheDocument();
      const qrBtn = within(healthCard).getByTestId("mobile-host-qr-pair-btn");
      const lanBtn = within(healthCard).getByTestId("mobile-host-lan-discover-btn");
      const relayBtn = within(healthCard).getByTestId("mobile-host-relay-toggle-btn");
      expect(qrBtn).toHaveTextContent("扫码配对");
      expect(lanBtn).toHaveTextContent("局域网发现");
      expect(relayBtn).toHaveTextContent("切换中转");

      await user.click(qrBtn);
      expect(await screen.findByTestId("login-pairing-qr-section")).toBeInTheDocument();
      fireEvent.keyDown(document, { key: "Escape" });

      await user.click(lanBtn);
      expect(await screen.findByTestId("mobile-lan-discovery-dialog")).toBeInTheDocument();
      expect(await screen.findByText("Mac Studio")).toBeInTheDocument();
      fireEvent.keyDown(document, { key: "Escape" });

      // Redundant 通知中心 entry removed
      expect(screen.queryByTestId("mobile-me-notifications")).toBeNull();
      expect(screen.queryByTestId("mobile-me-studio-pages")).toBeNull();

      // Quick access entries
      await user.click(screen.getByTestId("mobile-me-creator-studio"));
      expect(onOpenCreatorStudio).toHaveBeenCalledTimes(1);
      await user.click(screen.getByTestId("mobile-me-governance"));
      expect(onOpenGovernance).toHaveBeenCalledTimes(1);

      // R7 3 groups x 12 sections
      expect(screen.getByTestId("mobile-settings-group-preferences")).toBeInTheDocument();
      expect(screen.getByTestId("mobile-settings-group-agents")).toBeInTheDocument();
      expect(screen.getByTestId("mobile-settings-group-connections")).toBeInTheDocument();
      expect(screen.getAllByRole("button").filter((b) => (b.getAttribute("data-testid") ?? "").startsWith("mobile-me-settings-"))).toHaveLength(12);

      // Logout opens ConfirmDialog instead of immediately signing out
      await user.click(screen.getByTestId("mobile-me-logout-btn"));
      expect(onLogout).not.toHaveBeenCalled();
      const dialog = await screen.findByTestId("mobile-me-logout-confirm");
      await user.click(within(dialog).getByTestId("mobile-me-logout-confirm-confirm"));
      expect(onLogout).toHaveBeenCalledTimes(1);
    });

    it("renders MobileGovernanceHubView with 5 global tools respecting user_manage permission", async () => {
      const user = userEvent.setup();
      const onSelectTool = vi.fn();

      const { rerender } = render(
        <MobileGovernanceHubView
          canManageUsers={true}
          onBack={vi.fn()}
          onSelectTool={onSelectTool}
        />,
      );
      expect(screen.getByTestId("mobile-governance-header")).toBeInTheDocument();
      expect(screen.getByTestId("mobile-governance-tool-users")).toBeInTheDocument();
      await user.click(screen.getByTestId("mobile-governance-tool-workflows"));
      expect(onSelectTool).toHaveBeenCalledWith("workflows");

      rerender(
        <MobileGovernanceHubView
          canManageUsers={false}
          onBack={vi.fn()}
          onSelectTool={onSelectTool}
        />,
      );
      expect(screen.queryByTestId("mobile-governance-tool-users")).toBeNull();
    });

    it("removes SettingsInlineSidebar on mobile StudioSettingsView and renders single ← 我 header", () => {
      const onBack = vi.fn();
      const mockStudio = {
        activeTab: "settings",
        setActiveTab: vi.fn(),
        studioSettings: null,
        settingsSection: "appearance",
        setSettingsSection: vi.fn(),
        settingsAnchorId: null,
        clearSettingsAnchorId: vi.fn(),
        can: () => true,
        loadingData: false,
        canGoBackNavigation: false,
        goBackNavigation: vi.fn(),
      } as unknown as StudioContextValue;

      render(
        <StudioContext.Provider value={mockStudio}>
          <StudioSettingsView
            externalSidebarNav={false}
            onBackToSettingsHome={onBack}
          />
        </StudioContext.Provider>,
      );

      expect(screen.queryByTestId("settings-search-input")).toBeNull();
      expect(screen.queryByTestId("settings-mobile-back-home")).toBeNull();
      expect(screen.queryByTestId("settings-nav-general")).toBeNull();
      const header = screen.getByTestId("mobile-settings-detail-header");
      expect(header).toHaveTextContent("外观与字体");
      fireEvent.click(within(header).getByTestId("mobile-settings-back-btn"));
      expect(onBack).toHaveBeenCalledTimes(1);
    });
  });

  describe("4. Safe area CSS, swipe-dismiss keyboard, and MobileHyperlinkSheet stack pill", () => {
    it("enforces env(safe-area-inset-top) on mobile chat header and 4-col tabbar grid in CSS", () => {
      const commCss = fs.readFileSync(path.join(REPO_ROOT, "apps/web/src/styles/v3/comm.css"), "utf8");
      const mobileV2Css = fs.readFileSync(path.join(REPO_ROOT, "apps/web/src/styles/mobile-v2.css"), "utf8");
      const appShellSrc = fs.readFileSync(path.join(REPO_ROOT, "apps/web/src/components/AppShell.tsx"), "utf8");

      expect(commCss).toMatch(/\.gs-unified-chat-header[\s\S]*env\(safe-area-inset-top/);
      expect(mobileV2Css).toContain("repeat(4, minmax(0, 1fr))");
      expect(mobileV2Css).not.toContain("repeat(5, minmax(0, 1fr))");
      // Ensure root left-edge swipe never hijacks mobileDrawerOpen
      expect(appShellSrc).not.toMatch(/start\.x\s*<=\s*36[\s\S]{0,600}setMobileDrawerOpen\(true\)/);
    });

    it("hides MobileHyperlinkSheet stack pill when depth=1 and shows (2/2) when depth=2", () => {
      const registry = createRightDockPaneRegistry();
      registry.register({
        kind: "knowledge_doc",
        defaultTitle: "文档",
        icon: "book-open",
        resolveShortTitle: (tab) => tab.title || "文档",
        render: ({ tab }) => <div>{tab.title}</div>,
      });
      const tab1: RightDockTab = {
        id: "t1",
        kind: "knowledge_doc",
        title: "设计规范",
        singletonKey: "doc:1",
        payload: {},
        openedAt: NOW,
        parentTabId: null,
        scope: "project",
      };
      const tab2: RightDockTab = {
        id: "t2",
        kind: "knowledge_doc",
        title: "数值公式",
        singletonKey: "doc:2",
        payload: {},
        openedAt: NOW + 1,
        parentTabId: "t1",
        scope: "project",
      };

      const { rerender } = render(
        <MobileHyperlinkSheet open={true} tabs={[tab1]} activeTabId="t1" registry={registry} />,
      );
      expect(screen.queryByTestId("mobile-hyperlink-sheet-stack-pill")).toBeNull();

      rerender(
        <MobileHyperlinkSheet open={true} tabs={[tab1, tab2]} activeTabId="t2" registry={registry} />,
      );
      expect(screen.getByTestId("mobile-hyperlink-sheet-stack-pill")).toHaveTextContent("(2/2)");
    });

    it("dismisses focused input on downward drag via useSwipeDismissKeyboard", () => {
      const dismissSpy = vi.spyOn(runtime, "dismissMobileKeyboard").mockImplementation(() => {});
      function Harness() {
        const ref = useRef<HTMLDivElement | null>(null);
        useSwipeDismissKeyboard(ref, { enabled: true });
        return (
          <div ref={ref} data-testid="swipe-scroller">
            <input data-testid="chat-inp" />
          </div>
        );
      }

      render(<Harness />);
      const input = screen.getByTestId("chat-inp");
      input.focus();
      const scroller = screen.getByTestId("swipe-scroller");
      fireEvent.touchStart(scroller, { touches: [{ clientX: 100, clientY: 100 }] });
      fireEvent.touchMove(scroller, { touches: [{ clientX: 104, clientY: 160 }] });
      expect(dismissSpy).toHaveBeenCalledTimes(1);
    });

    it("binds MobileHostConnectionCard dot tone strictly to live reachability and avoids 未连接 on connected same-origin web", () => {
      vi.spyOn(runtime, "getServerBaseUrl").mockReturnValue("");
      vi.spyOn(lanDiscovery, "getSavedLanProfile").mockReturnValue(null);

      const { rerender } = render(
        <MobileHostConnectionCard
          connectionLabel="内网直连"
          serverVersion="0.9.0"
          wsStatus="disconnected"
          connectionChannel="lan_direct"
          onOpenNetworkSettings={vi.fn()}
        />,
      );
      expect(screen.getByTestId("mobile-host-health-dot")).toHaveAttribute("data-tone", "danger");
      expect(screen.getByTestId("mobile-host-health-card")).toHaveTextContent("未连接");

      rerender(
        <MobileHostConnectionCard
          connectionLabel="内网直连"
          serverVersion="0.9.0"
          wsStatus="connected"
          connectionChannel="lan_direct"
          onOpenNetworkSettings={vi.fn()}
        />,
      );
      expect(screen.getByTestId("mobile-host-health-dot")).toHaveAttribute("data-tone", "success");
      expect(screen.getByTestId("mobile-host-health-card")).not.toHaveTextContent("未连接");
    });

    it("v9.1: anchors inbox badge on left calc(50% + ...) for 3/13/99+ and renders single comm header without / 沟通 or inspector button at depth 0", () => {
      const { rerender } = render(
        <MobileTabBar activeTab="comm" needsYouCount={3} onSelectTab={vi.fn()} />,
      );
      expect(screen.getByTestId("mobile-tab-inbox-badge")).toHaveTextContent("3");
      rerender(<MobileTabBar activeTab="comm" needsYouCount={13} onSelectTab={vi.fn()} />);
      expect(screen.getByTestId("mobile-tab-inbox-badge")).toHaveTextContent("13");
      rerender(<MobileTabBar activeTab="comm" needsYouCount={142} onSelectTab={vi.fn()} />);
      expect(screen.getByTestId("mobile-tab-inbox-badge")).toHaveTextContent("99+");

      const mobCss = fs.readFileSync(
        path.join(REPO_ROOT, "apps/web/src/styles/mobile-v2.css"),
        "utf8",
      );
      const badgeBlock = mobCss.match(/\.gs-mob-tab-badge\s*\{[\s\S]*?\}/)?.[0] ?? "";
      expect(badgeBlock).toContain("left: calc(50% + 11px);");
      expect(badgeBlock).not.toMatch(/\bright\s*:\s*calc\(50%/);

      render(
        <MobileShellHeader
          activeMobileRootTab="comm"
          headerProps={{
            ...BASE_MOBILE_HEADER_PROPS,
            activeTab: "chat",
            projectViewMode: "comm",
            projectName: "3DBubbleShoter",
            wsStatus: "connected",
            triageCount: 13,
            activeWorkersCount: 1,
            mobileDrawerOpen: false,
            executionDrawerOpen: false,
            onOpenDrawer: vi.fn(),
            onToggleExecutionDrawer: vi.fn(),
            onNavigateBack: vi.fn(),
            canGoBack: false,
          }}
        />,
      );
      const header = screen.getByTestId("mobile-project-header");
      expect(within(header).queryByTestId("mobile-header-view-label")).toBeNull();
      expect(within(header).queryByTestId("mobile-open-inspector-button")).toBeNull();
      expect(within(header).getByTestId("mobile-project-pill")).toHaveTextContent("3DBubbleShoter");
    });

    it("v9.1: keeps root tab 我 clean without back arrow, / 我 breadcrumb, search icon, or inspector button even when mobileMeOpen is true", () => {
      render(
        <MobileShellHeader
          activeMobileRootTab="me"
          headerProps={{
            ...BASE_MOBILE_HEADER_PROPS,
            activeTab: "chat",
            projectViewMode: "comm",
            projectName: "3DBubbleShoter",
            mobileMeOpen: true,
            wsStatus: "connected",
            triageCount: 13,
            activeWorkersCount: 0,
            mobileDrawerOpen: false,
            executionDrawerOpen: false,
            onOpenDrawer: vi.fn(),
            onToggleExecutionDrawer: vi.fn(),
            onNavigateBack: vi.fn(),
            canGoBack: true,
          }}
        />,
      );
      const header = screen.getByTestId("mobile-project-header");
      expect(within(header).getByTestId("mobile-header-title")).toHaveTextContent("我");
      expect(within(header).queryByTestId("mobile-header-back")).toBeNull();
      expect(within(header).queryByTestId("mobile-header-view-label")).toBeNull();
      expect(within(header).queryByTestId("mobile-header-search-btn")).toBeNull();
      expect(within(header).queryByTestId("mobile-open-inspector-button")).toBeNull();
    });
  });
});
