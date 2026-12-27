import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_BROWSER_PLUGIN_ID,
  StudioPluginManifestSchema,
  type Project,
  type StudioPluginRecord,
} from "@gamestudio/protocol";
import {
  ensureBuiltinRightDockPanesRegistered,
  HeaderUtilityClusterProvider,
  RightDockHost,
  RightDockUtilityCluster,
} from "../src/components/right-dock";
import { RightDockEmptyState } from "../src/components/v3/dock/RightDockEmptyState";
import { ToastProvider } from "../src/components/ui/Toast";
import { registerRightDockPane, type RightDockTab } from "../src/lib/right-dock";
import { StudioContext, type StudioContextValue } from "../src/lib/store";
import { useEffect, useState } from "react";

const NOW = 1_766_800_000_000;

const PROJECT_A: Project = {
  id: "proj-r4-a",
  name: "StarSurvivor",
  slug: "star-survivor",
  description: "R4 RightDock Scheme A test project",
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

function makeBrowserPlugin(enabled = true): StudioPluginRecord {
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
    status: enabled ? "active" : "disabled",
    config: {},
    installedAt: NOW,
    updatedAt: NOW,
  };
}

function makeStudioValue(overrides: Partial<StudioContextValue> = {}): StudioContextValue {
  return {
    projects: [PROJECT_A],
    selectedProjectId: PROJECT_A.id,
    activeTab: "chat",
    projectViewMode: "comm",
    studioPlugins: [makeBrowserPlugin(true)],
    rightDockOpen: false,
    rightDockTabs: [],
    activeRightDockTabId: null,
    activeRightDockTab: null,
    rightDockWide: false,
    executionDrawerOpen: false,
    effectiveRightPanelWidth: 420,
    rightPanelMaxAllowed: 680,
    setRightPanelWidth: vi.fn(),
    resetRightPanelWidth: vi.fn(),
    openRightDockPane: vi.fn(() => "rd-new"),
    activateRightDockTab: vi.fn(),
    closeRightDockTab: vi.fn(),
    closeAllRightDockTabs: vi.fn(),
    openRightDock: vi.fn(),
    closeRightDock: vi.fn(),
    closeExecutionDrawer: vi.fn(),
    toggleRightDockWide: vi.fn(),
    updateRightDockTab: vi.fn(),
    openProjectView: vi.fn(),
    openTaskReport: vi.fn(),
    openCreativeReport: vi.fn(),
    openKnowledgeDoc: vi.fn(),
    openWorkerLiveSession: vi.fn(),
    openSettings: vi.fn(),
    setActiveTab: vi.fn(),
    refreshStudioPlugins: vi.fn(async () => undefined),
    refreshLanDiscoveryStatus: vi.fn(async () => undefined),
    wsStatus: "connected",
    connectionChannel: "local",
    runtimeStatus: { providers: [], agents: [] },
    dispatchVersionByProject: { [PROJECT_A.id]: 0 },
    orgMembersVersionByProject: { [PROJECT_A.id]: 0 },
    orgTurnsVersionByProject: { [PROJECT_A.id]: 0 },
    workItemsVersionByProject: { [PROJECT_A.id]: 0 },
    globalBoardVersion: 0,
    can: () => true,
    ...overrides,
  } as unknown as StudioContextValue;
}

const DIRECTIONAL_COPY_RE = /展开右侧|展开右侧栏|收起右侧栏|右侧栏|右栏/;

describe("Item 87: RightDock Scheme A & 20-Pane Independence", () => {
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    ensureBuiltinRightDockPanesRegistered();
    delete document.documentElement.dataset.desktopShell;
    delete document.documentElement.dataset.desktopPlatform;
    delete (window as unknown as Record<string, unknown>).gsDesktop;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1440,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const body = url.includes("/trace")
          ? {
              projectId: PROJECT_A.id,
              selectedBatchId: null,
              coordinator: {
                agentId: "codex",
                modelId: "gpt-5",
                effectiveModelLabel: "gpt-5",
                modelSource: "default",
                status: "idle",
              },
              batches: [],
              nodes: [],
              edges: [],
              steps: [],
            }
          : {};
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );
  });

  afterEach(() => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: originalWidth,
    });
    delete document.documentElement.dataset.desktopShell;
    delete document.documentElement.dataset.desktopPlatform;
    delete (window as unknown as Record<string, unknown>).gsDesktop;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("renders ONLY 1 non-directional toggle [◫] when collapsed, removes legacy 3 buttons, shows 5px neutral dot when tabs suspended, and hides when expanded", async () => {
    const user = userEvent.setup();
    const openRightDock = vi.fn();

    const { rerender } = render(
      <StudioContext.Provider
        value={makeStudioValue({
          rightDockOpen: false,
          rightDockTabs: [],
          openRightDock,
        })}
      >
        <HeaderUtilityClusterProvider>
          <RightDockUtilityCluster showDivider />
        </HeaderUtilityClusterProvider>
      </StudioContext.Provider>,
    );

    const cluster = screen.getByTestId("right-dock-utility-cluster");
    expect(within(cluster).queryByTestId("header-tool-browser")).toBeNull();
    expect(within(cluster).queryByTestId("header-tool-preview")).toBeNull();
    expect(within(cluster).queryByTestId("header-tool-add-pane")).toBeNull();
    expect(within(cluster).queryByTestId("header-tool-launcher")).toBeNull();
    expect(screen.queryByTestId("right-dock-tool-rail")).toBeNull();

    const toggle = within(cluster).getByTestId("header-tool-dock-toggle");
    expect(within(cluster).getAllByRole("button")).toHaveLength(1);
    expect(toggle).toHaveAttribute("aria-label", "打开辅助面板");
    expect(toggle.getAttribute("aria-label") ?? "").not.toMatch(DIRECTIONAL_COPY_RE);
    expect(within(cluster).queryByTestId("header-tool-dock-suspended-dot")).toBeNull();
    expect(toggle.textContent ?? "").not.toMatch(/\d/);

    await user.click(toggle);
    expect(openRightDock).toHaveBeenCalledTimes(1);

    // Suspended background tab -> 5px neutral dot, zero numeric badge
    const suspendedTab: RightDockTab = {
      id: "tab-suspended-1",
      kind: "connectors",
      singletonKey: "connectors",
      payload: {},
      openedAt: NOW,
    };
    rerender(
      <StudioContext.Provider
        value={makeStudioValue({
          rightDockOpen: false,
          rightDockTabs: [suspendedTab],
          activeRightDockTab: suspendedTab,
          activeRightDockTabId: suspendedTab.id,
          openRightDock,
        })}
      >
        <HeaderUtilityClusterProvider>
          <RightDockUtilityCluster showDivider />
        </HeaderUtilityClusterProvider>
      </StudioContext.Provider>,
    );

    const dot = screen.getByTestId("header-tool-dock-suspended-dot");
    expect(dot).toHaveAttribute("data-dot-tone", "neutral");
    expect(dot.className).toContain("h-[5px]");
    expect(dot.className).toContain("w-[5px]");
    expect(screen.getByTestId("header-tool-dock-toggle").textContent ?? "").not.toMatch(/\d/);

    // Expanded state hides Col 3 toggle completely to avoid duplicate
    rerender(
      <StudioContext.Provider
        value={makeStudioValue({
          rightDockOpen: true,
          rightDockTabs: [suspendedTab],
          activeRightDockTab: suspendedTab,
          activeRightDockTabId: suspendedTab.id,
          openRightDock,
        })}
      >
        <HeaderUtilityClusterProvider>
          <RightDockUtilityCluster showDivider />
        </HeaderUtilityClusterProvider>
      </StudioContext.Provider>,
    );
    expect(screen.queryByTestId("header-tool-dock-toggle")).toBeNull();
    expect(screen.queryByTestId("right-dock-utility-cluster")).toBeNull();
  });

  it("restores suspended keep-alive pane instantaneously without unmounting or reloading across collapse -> expand", async () => {
    let mountCount = 0;
    let unmountCount = 0;

    function StatefulKeepAliveProbe() {
      const [counter, setCounter] = useState(0);
      useEffect(() => {
        mountCount += 1;
        return () => {
          unmountCount += 1;
        };
      }, []);
      return (
        <button
          type="button"
          data-testid="keepalive-probe-btn"
          onClick={() => setCounter((c) => c + 1)}
        >
          count:{counter}
        </button>
      );
    }

    const unregister = registerRightDockPane({
      kind: "test.scheme_a_keepalive",
      scope: "utility",
      defaultTitle: "状态保持探针",
      icon: "globe",
      keepAlive: true,
      render: () => <StatefulKeepAliveProbe />,
    });

    const probeTab: RightDockTab = {
      id: "tab-ka-1",
      kind: "test.scheme_a_keepalive",
      singletonKey: "ka-1",
      payload: {},
      openedAt: NOW,
    };

    try {
      const { rerender } = render(
        <ToastProvider>
          <StudioContext.Provider
            value={makeStudioValue({
              rightDockOpen: true,
              rightDockTabs: [probeTab],
              activeRightDockTabId: probeTab.id,
              activeRightDockTab: probeTab,
            })}
          >
            <RightDockHost inShellCard />
          </StudioContext.Provider>
        </ToastProvider>,
      );

      const probeBtn = await screen.findByTestId("keepalive-probe-btn");
      fireEvent.click(probeBtn);
      expect(probeBtn).toHaveTextContent("count:1");
      expect(mountCount).toBe(1);

      // Collapse dock -> drawer testid disappears, suspended host keeps pane mounted
      rerender(
        <ToastProvider>
          <StudioContext.Provider
            value={makeStudioValue({
              rightDockOpen: false,
              rightDockTabs: [probeTab],
              activeRightDockTabId: probeTab.id,
              activeRightDockTab: probeTab,
            })}
          >
            <RightDockHost inShellCard />
          </StudioContext.Provider>
        </ToastProvider>,
      );

      await waitFor(() => {
        expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull();
      });
      expect(screen.getByTestId("right-dock-suspended-host")).toBeInTheDocument();
      expect(unmountCount).toBe(0);

      // Re-expand -> exact same instance & state preserved with mountCount === 1
      rerender(
        <ToastProvider>
          <StudioContext.Provider
            value={makeStudioValue({
              rightDockOpen: true,
              rightDockTabs: [probeTab],
              activeRightDockTabId: probeTab.id,
              activeRightDockTab: probeTab,
            })}
          >
            <RightDockHost inShellCard />
          </StudioContext.Provider>
        </ToastProvider>,
      );

      const restoredBtn = await screen.findByTestId("keepalive-probe-btn");
      expect(restoredBtn).toHaveTextContent("count:1");
      expect(mountCount).toBe(1);
      expect(unmountCount).toBe(0);
    } finally {
      unregister();
    }
  });

  it("renders Scheme A expanded layout: 48px header without + menu, 36px attached rail below header containing strictly A-class tools, and zero B-class viewers", async () => {
    const user = userEvent.setup();
    const openRightDockPane = vi.fn(() => "rd-new");
    const activateRightDockTab = vi.fn();

    const connectorsTab: RightDockTab = {
      id: "tab-conn-1",
      kind: "connectors",
      singletonKey: "connectors",
      payload: {},
      openedAt: NOW,
    };

    const { rerender } = render(
      <ToastProvider>
        <StudioContext.Provider
          value={makeStudioValue({
            rightDockOpen: true,
            rightDockTabs: [connectorsTab],
            activeRightDockTabId: connectorsTab.id,
            activeRightDockTab: connectorsTab,
            openRightDockPane,
            activateRightDockTab,
          })}
        >
          <RightDockHost inShellCard />
        </StudioContext.Provider>
      </ToastProvider>,
    );

    const drawer = await screen.findByTestId("execution-inspector-drawer");
    const tabBar = within(drawer).getByTestId("right-dock-tab-bar");
    expect(tabBar.className).toContain("h-[48px]");
    expect(tabBar.className).toContain("pl-2.5");
    expect(tabBar.className).toContain("pr-[4px]");
    expect(tabBar.className).not.toContain("px-2.5");
    expect(within(tabBar).queryByTestId("header-tool-add-pane")).toBeNull();
    expect(within(tabBar).queryByTestId("header-tool-launcher")).toBeNull();

    const closeBtn = within(tabBar).getByTestId("right-dock-close-btn");
    expect(closeBtn).toHaveAttribute("aria-label", "收起辅助面板");
    expect(drawer.getAttribute("aria-label") ?? "").not.toMatch(DIRECTIONAL_COPY_RE);
    expect(within(tabBar).getByRole("tablist")).toHaveAttribute("aria-label", "辅助面板已打开标签页");

    // 36px rail is placed BELOW 48px top bar (NOT inside right-dock-tab-bar)
    const rail = within(drawer).getByTestId("right-dock-tool-rail");
    expect(tabBar.contains(rail)).toBe(false);
    expect(rail.className).toContain("w-[36px]");
    expect(rail.className).toContain("gs-hairline-l");

    const railButtons = within(rail).getAllByRole("button");
    expect(railButtons).toHaveLength(3);
    expect(within(rail).getByTestId("right-dock-tool-rail-browser")).toBeInTheDocument();
    expect(within(rail).getByTestId("right-dock-tool-rail-preview")).toBeInTheDocument();
    expect(within(rail).getByTestId("right-dock-tool-rail-connectors")).toHaveAttribute("data-active", "true");

    // Zero B-class viewers in 36px rail
    expect(within(rail).queryByTestId("right-dock-tool-rail-trace")).toBeNull();
    expect(within(rail).queryByTestId("right-dock-tool-rail-overview")).toBeNull();
    expect(within(rail).queryByTestId("right-dock-tool-rail-queue")).toBeNull();
    expect(within(rail).queryByTestId("right-dock-tool-rail-needs-you")).toBeNull();
    expect(rail.innerHTML).not.toMatch(/execution_trace|执行轨迹|运行中控台|全局队列|待我拍板/);

    // Clicking already-open tool activates existing tab without opening duplicate
    await user.click(within(rail).getByTestId("right-dock-tool-rail-connectors"));
    expect(activateRightDockTab).toHaveBeenCalledWith(connectorsTab.id);
    expect(openRightDockPane).not.toHaveBeenCalled();

    // Clicking unopened tool opens it via openRightDockPane
    await user.click(within(rail).getByTestId("right-dock-tool-rail-preview"));
    expect(openRightDockPane).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "game_preview",
        payload: expect.objectContaining({ projectId: PROJECT_A.id }),
      }),
    );

    // When gs.browser plugin is disabled -> only 2 A-class tools remain
    rerender(
      <ToastProvider>
        <StudioContext.Provider
          value={makeStudioValue({
            studioPlugins: [makeBrowserPlugin(false)],
            rightDockOpen: true,
            rightDockTabs: [connectorsTab],
            activeRightDockTabId: connectorsTab.id,
            activeRightDockTab: connectorsTab,
            openRightDockPane,
            activateRightDockTab,
          })}
        >
          <RightDockHost inShellCard />
        </StudioContext.Provider>
      </ToastProvider>,
    );
    expect(within(screen.getByTestId("right-dock-tool-rail")).getAllByRole("button")).toHaveLength(2);
    expect(within(screen.getByTestId("right-dock-tool-rail")).queryByTestId("right-dock-tool-rail-browser")).toBeNull();
  });

  it("shows a 5px success indicator dot on connectors rail button when connectors tab is open in background", async () => {
    const browserTab: RightDockTab = {
      id: "tab-browser-bg-test",
      kind: "browser",
      singletonKey: "browser:default",
      payload: {},
      openedAt: NOW,
    };
    const connectorsTab: RightDockTab = {
      id: "tab-conn-bg-test",
      kind: "connectors",
      singletonKey: "connectors",
      payload: {},
      openedAt: NOW,
    };

    render(
      <ToastProvider>
        <StudioContext.Provider
          value={makeStudioValue({
            rightDockOpen: true,
            rightDockTabs: [browserTab, connectorsTab],
            activeRightDockTabId: browserTab.id,
            activeRightDockTab: browserTab,
          })}
        >
          <RightDockHost inShellCard />
        </StudioContext.Provider>
      </ToastProvider>,
    );

    const rail = await screen.findByTestId("right-dock-tool-rail");
    const connectorsBtn = within(rail).getByTestId("right-dock-tool-rail-connectors");
    const connectorsDot = connectorsBtn.querySelector('[data-dot-tone="success"]');
    expect(connectorsDot).not.toBeNull();
    expect(connectorsDot?.className).toContain("h-[5px]");
    expect(connectorsDot?.className).toContain("w-[5px]");

    const browserBtn = within(rail).getByTestId("right-dock-tool-rail-browser");
    expect(browserBtn.querySelector('[data-dot-tone="success"]')).toBeNull();
  });

  it("renders ONLY A-class tool cards in empty state and zero directional copy or B-class viewers", () => {
    const onOpenPane = vi.fn();
    render(
      <StudioContext.Provider value={makeStudioValue()}>
        <RightDockEmptyState
          projectId={PROJECT_A.id}
          projectName={PROJECT_A.name}
          onOpenPane={onOpenPane}
        />
      </StudioContext.Provider>,
    );

    const empty = screen.getByTestId("right-dock-empty");
    expect(within(empty).getByTestId("right-dock-empty-open-browser")).toBeInTheDocument();
    expect(within(empty).getByTestId("right-dock-empty-open-preview")).toBeInTheDocument();
    expect(within(empty).getByTestId("right-dock-empty-open-connectors")).toBeInTheDocument();
    expect(within(empty).getAllByRole("button")).toHaveLength(3);

    // Strictly forbids B-class context viewers
    expect(within(empty).queryByTestId("right-dock-empty-open-trace")).toBeNull();
    expect(within(empty).queryByTestId("right-dock-empty-open-overview")).toBeNull();
    expect(within(empty).queryByTestId("right-dock-empty-open-queue")).toBeNull();
    expect(within(empty).queryByTestId("right-dock-empty-open-needs-you")).toBeNull();

    expect(empty.textContent ?? "").not.toMatch(DIRECTIONAL_COPY_RE);
    expect(empty.textContent ?? "").toContain("点击左侧文档、工单、报告或执行卡片也会在此自动打开");
  });

  it("preserves B-class trace auto-open inside Col 4 while keeping 36px rail separate below Win 138px inset header", async () => {
    document.documentElement.dataset.desktopShell = "electron";
    document.documentElement.dataset.desktopPlatform = "win32";

    const traceTab: RightDockTab = {
      id: "tab-trace-1",
      kind: "trace",
      singletonKey: `trace:${PROJECT_A.id}:job-1`,
      payload: { projectId: PROJECT_A.id, jobId: "job-1" },
      openedAt: NOW,
    };

    render(
      <ToastProvider>
        <StudioContext.Provider
          value={makeStudioValue({
            rightDockOpen: true,
            rightDockTabs: [traceTab],
            activeRightDockTabId: traceTab.id,
            activeRightDockTab: traceTab,
          })}
        >
          <RightDockHost inShellCard />
        </StudioContext.Provider>
      </ToastProvider>,
    );

    const drawer = await screen.findByTestId("execution-inspector-drawer");
    expect(drawer).toHaveAttribute("data-active-pane-kind", "trace");
    expect(await within(drawer).findByTestId("right-dock-trace-pane")).toBeInTheDocument();

    const tabBar = within(drawer).getByTestId("right-dock-tab-bar");
    expect(tabBar.className).toContain("gs-v5-col4-header");
    expect(tabBar.className).toContain("gs-v3-dock-header");

    const rail = within(drawer).getByTestId("right-dock-tool-rail");
    expect(tabBar.contains(rail)).toBe(false);
    expect(rail.className).toContain("w-[36px]");
  });

  it("does NOT leak desktop toggle or 36px tool rail onto mobile 390x844 viewport", async () => {
    act(() => {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: 390,
      });
      window.dispatchEvent(new Event("resize"));
    });

    const connTab: RightDockTab = {
      id: "tab-mob-1",
      kind: "connectors",
      singletonKey: "connectors",
      payload: {},
      openedAt: NOW,
    };

    const { rerender } = render(
      <ToastProvider>
        <StudioContext.Provider
          value={makeStudioValue({
            rightDockOpen: false,
            rightDockTabs: [connTab],
            activeRightDockTabId: connTab.id,
            activeRightDockTab: connTab,
          })}
        >
          <HeaderUtilityClusterProvider>
            <RightDockUtilityCluster showDivider />
          </HeaderUtilityClusterProvider>
          <RightDockHost inShellCard />
        </StudioContext.Provider>
      </ToastProvider>,
    );

    expect(screen.queryByTestId("right-dock-tool-rail")).toBeNull();
    expect(screen.getByTestId("right-dock-utility-cluster").className).toContain("hidden lg:inline-flex");

    rerender(
      <ToastProvider>
        <StudioContext.Provider
          value={makeStudioValue({
            rightDockOpen: true,
            rightDockTabs: [connTab],
            activeRightDockTabId: connTab.id,
            activeRightDockTab: connTab,
          })}
        >
          <HeaderUtilityClusterProvider>
            <RightDockUtilityCluster showDivider />
          </HeaderUtilityClusterProvider>
          <RightDockHost inShellCard />
        </StudioContext.Provider>
      </ToastProvider>,
    );

    expect(screen.queryByTestId("right-dock-tool-rail")).toBeNull();
    expect(screen.queryByTestId("right-dock-utility-cluster")).toBeNull();
    expect(await screen.findByTestId("mobile-hyperlink-sheet")).toBeInTheDocument();
  });
});
