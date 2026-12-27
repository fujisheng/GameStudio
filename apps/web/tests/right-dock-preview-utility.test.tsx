import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_STUDIO_PLUGIN_MANIFESTS,
  type Project,
  type StudioPluginRecord,
} from "@gamestudio/protocol";
import { App } from "../src/App";
import { MobileAppHeader } from "../src/components/MobileAppHeader";
import { resolveActiveScopeProject } from "../src/components/right-dock/GamePreviewRightDockPane";
import { api } from "../src/lib/api";

class NoopWebSocket {
  static OPEN = 1;
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  send = vi.fn();
  close = vi.fn();
  constructor(_url: string) {
    setTimeout(() => this.onopen?.(), 0);
  }
}

function makeBuiltinPlugins(): StudioPluginRecord[] {
  const now = 1_765_000_000_000;
  return BUILTIN_STUDIO_PLUGIN_MANIFESTS.map((manifest) => ({
    manifest,
    installed: true,
    enabled: true,
    status: "active",
    config: {},
    installedAt: now,
    updatedAt: now,
  }));
}

function makeProject(overrides: Partial<Project> & { id: string; slug: string; name: string }): Project {
  const now = 1_765_000_000_000;
  return {
    description: "",
    engineType: "unity",
    status: "active",
    settings: {},
    createdAt: now,
    updatedAt: now,
    ...overrides,
  } as Project;
}

function jsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Item 68: RightDockUtilityRail universal preview & auto-follow project switch", () => {
  const origInnerWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", "p-alpha");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
    Object.defineProperty(window, "innerWidth", { value: 1280, configurable: true });
    vi.stubGlobal("WebSocket", NoopWebSocket as unknown as typeof WebSocket);
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "innerWidth", { value: origInnerWidth, configurable: true });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("resolveActiveScopeProject never falls back to projects[0] in global or 'all' scope", () => {
    const pA = makeProject({ id: "p-a", slug: "alpha", name: "Alpha" });
    const pB = makeProject({ id: "p-b", slug: "beta", name: "Beta" });
    expect(
      resolveActiveScopeProject({ projects: [pA, pB], selectedProjectId: "p-b", activeTab: "chat" }),
    ).toEqual({ projectId: "p-b", project: pB });
    expect(
      resolveActiveScopeProject({ projects: [pA, pB], selectedProjectId: "all", activeTab: "chat" }),
    ).toEqual({ projectId: null, project: null });
    expect(
      resolveActiveScopeProject({ projects: [pA, pB], selectedProjectId: "p-a", activeTab: "global_board" }),
    ).toEqual({ projectId: null, project: null });
    expect(
      resolveActiveScopeProject({ projects: [pA, pB], selectedProjectId: "p-a", activeTab: "global_chat" }),
    ).toEqual({ projectId: null, project: null });
    expect(
      resolveActiveScopeProject({ projects: [], selectedProjectId: "p-a", activeTab: "chat" }),
    ).toEqual({ projectId: null, project: null });
  });

  it("toggles preview from utility rail, removes left-tree duplicate, auto-follows project switch, stops old live stream, handles global empty state & wide mode", async () => {
    const now = 1_765_000_000_000;
    const pA = makeProject({ id: "p-alpha", slug: "alpha-unity", name: "AlphaUnity", engineType: "unity" });
    const pB = makeProject({ id: "p-beta", slug: "beta-web", name: "BetaWeb", engineType: "web" });
    const authUser = {
      id: "u1",
      username: "admin",
      displayName: "制作人",
      role: "admin",
      createdAt: now,
    };

    const stopUnitySpy = vi.spyOn(api, "stopUnityLive").mockResolvedValue({
      projectId: pA.id,
      state: "idle",
      carrier: null,
      codec: "jpeg",
      supportedCodecs: ["jpeg"],
      fps: 0,
      targetFps: 24,
      quality: 75,
      width: 1280,
      height: 720,
      sceneName: null,
      isPlaying: false,
      isPaused: false,
      subscribers: 0,
      bridgeConnected: false,
      editorRunning: false,
      standalonePlayerReady: false,
      standalonePlayerPath: null,
      bridgeInstalled: false,
      lastFrameAt: null,
      error: null,
    });
    const startUnitySpy = vi.spyOn(api, "startUnityLive");

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/auth/me")) return jsonRes({ user: authUser });
        if (url.includes("/api/healthz")) return jsonRes({ ok: true, version: "0.6.4" });
        if (url.includes("/api/studio/plugins")) return jsonRes({ plugins: makeBuiltinPlugins() });
        if (url.includes(`/api/projects/${pA.id}/plugins/unity-preview/live/status`)) {
          return jsonRes({
            projectId: pA.id,
            state: "streaming",
            carrier: "editor_attach",
            codec: "jpeg",
            supportedCodecs: ["jpeg"],
            fps: 30,
            targetFps: 30,
            quality: 75,
            width: 640,
            height: 360,
            sceneName: "Main",
            isPlaying: true,
            isPaused: false,
            subscribers: 1,
            bridgeConnected: true,
            editorRunning: true,
            standalonePlayerReady: false,
            standalonePlayerPath: null,
            bridgeInstalled: true,
            lastFrameAt: now,
            error: null,
          });
        }
        if (url.includes(`/api/projects/${pA.id}/plugins/unity-preview/status`)) {
          return jsonRes({
            pluginEnabled: true,
            inspection: {
              isUnityProject: true,
              unityVersion: "6000.3.22f1",
              editorAvailable: true,
              webglBuildReady: false,
              discoveredEditors: [],
            },
            build: null,
            buildJob: null,
          });
        }
        if (url.includes("/preview-status")) {
          return jsonRes({ available: true, url: "/sandbox/preview", screenshots: [] });
        }
        if (url.includes(`/api/projects/${pA.id}/dispatch`)) {
          return jsonRes({
            project: pA,
            thread: { id: "t-a", projectId: pA.id, status: "idle", updatedAt: now },
            messages: [],
            jobs: [],
            tickets: [],
            merges: [],
            decisions: [],
          });
        }
        if (url.includes(`/api/projects/${pB.id}/dispatch`)) {
          return jsonRes({
            project: pB,
            thread: { id: "t-b", projectId: pB.id, status: "idle", updatedAt: now },
            messages: [],
            jobs: [],
            tickets: [],
            merges: [],
            decisions: [],
          });
        }
        if (url.includes("/api/dispatch/global/board")) {
          return jsonRes({
            capacity: { used: 0, max: 4, queued: 0 },
            projects: [],
            attentionItems: [],
            recentOutcomes: [],
            summary: { activeProjects: 2, pendingDecisions: 0, runningWorkers: 0, queuedJobs: 0 },
          });
        }
        if (url.includes("/api/projects")) return jsonRes({ projects: [pA, pB] });
        if (url.includes("/overview")) {
          return jsonRes({
            projects: [
              { projectId: pA.id, name: pA.name, slug: pA.slug, status: "idle", activeWorkersCount: 0, pendingDecisionCount: 0, updatedAt: now },
              { projectId: pB.id, name: pB.name, slug: pB.slug, status: "idle", activeWorkersCount: 0, pendingDecisionCount: 0, updatedAt: now },
            ],
            pendingDecisions: [],
          });
        }
        if (url.includes("/api/workers")) return jsonRes({ workers: [] });
        if (url.includes("/api/skills")) return jsonRes({ skills: [] });
        if (url.includes("/api/providers")) return jsonRes({ providers: [] });
        if (url.includes("/api/acp")) return jsonRes({ providers: [] });
        if (url.includes("/api/relay")) return jsonRes({ connected: false });
        if (url.includes("/api/unity")) return jsonRes({ editors: [] });
        return jsonRes({});
      }),
    );

    const user = userEvent.setup();
    render(<App />);

    // 1. Wait until AlphaUnity project view is loaded; desktop sidebar exposes single preview row
    await user.click(await screen.findByTestId("v1-nav-supervisor"));
    expect(screen.queryByTestId("project-view-tab-preview")).toBeNull();
    const railPreview = await screen.findByTestId("v1-nav-preview");
    expect(railPreview).toHaveAttribute("aria-label", expect.stringContaining("游戏预览"));
    expect(railPreview).toHaveAttribute("data-active", "false");

    // 2. Wait for inline cluster in ProjectDispatcherChatView before clicking header [▶]
    await screen.findByTestId("project-dispatcher-chat-view");
    expect(railPreview).not.toHaveAttribute("data-dock-open");
    await user.click(await screen.findByTestId("header-tool-dock-toggle"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    await user.click(await within(drawer).findByTestId("right-dock-tool-rail-preview"));
    expect(railPreview).toHaveAttribute("data-active", "false");
    expect(railPreview).not.toHaveAttribute("data-dock-open");
    await within(drawer).findByTestId("right-dock-game-preview-pane");
    expect(await within(drawer).findByTestId("unity-live-stage")).toBeInTheDocument();

    // Wide toggle lives in the unified 48px shell header ⋯ menu
    await user.click(within(drawer).getByTestId("right-dock-more-menu-trigger"));
    await user.click(await screen.findByTestId("right-dock-wide-toggle"));

    // Toggle off via Ctrl+. and back on via header preview button
    await user.keyboard("{Control>}.{/Control}");
    await waitFor(() => expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull());
    expect(railPreview).toHaveAttribute("data-active", "false");
    await user.click(await screen.findByTestId("header-tool-dock-toggle"));
    const reopened = await screen.findByTestId("execution-inspector-drawer");
    await within(reopened).findByTestId("unity-live-stage");

    // 3. Switch to Connectors tab via 36px attached tool rail, then switch back to preview & switch project A -> B
    await user.click(within(reopened).getByTestId("right-dock-tool-rail-connectors"));
    await within(reopened).findByTestId("right-dock-connectors-pane");
    // Switch back to AlphaUnity preview live stream before testing A -> B stop cleanup
    await user.click(within(reopened).getByTestId("right-dock-tool-rail-preview"));
    await within(reopened).findByTestId("unity-live-stage");
    await user.click(await screen.findByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-item-p-beta"));

    // Old AlphaUnity live stream MUST be stopped cleanly; new BetaWeb does NOT auto-start
    await waitFor(() => expect(stopUnitySpy).toHaveBeenCalledWith(pA.id));
    expect(startUnitySpy).not.toHaveBeenCalled();

    // Re-focus preview tab -> shows BetaWeb preview in idle click-to-start state
    await user.click(within(reopened).getByTestId("right-dock-tool-rail-preview"));
    await waitFor(() => {
      expect(within(reopened).getByRole("tab", { name: /预览 · BetaWeb/ })).toBeInTheDocument();
    });
    expect(within(reopened).queryByTestId("project-preview-iframe")).toBeNull();
    expect(within(reopened).getByTestId("preview-start-btn")).toBeInTheDocument();

    // 4. Switch to All Projects scope + Board -> empty select-project prompt shown cleanly
    await user.click(screen.getByTestId("project-switcher-trigger"));
    await user.click(await screen.findByTestId("project-switcher-all-projects"));
    await user.click(screen.getByTestId("project-view-tab-board"));
    expect(await within(reopened).findByTestId("game-preview-select-project-empty")).toBeInTheDocument();
    expect(within(reopened).getByText("请选择项目进行预览")).toBeInTheDocument();

    // Quick-pick AlphaUnity from empty state card
    await user.click(within(reopened).getByTestId("game-preview-pick-project-alpha-unity"));
    expect(await within(reopened).findByTestId("unity-live-stage")).toBeInTheDocument();

    // 5. Close preview tab button switches cleanly to Connectors tab; close-all closes dock
    await user.click(within(reopened).getByRole("button", { name: "关闭标签页 预览 · AlphaUnity" }));
    await within(reopened).findByTestId("right-dock-connectors-pane");
    await user.click(within(reopened).getByRole("button", { name: "关闭标签页 连接器" }));
    await waitFor(() => expect(screen.queryByTestId("execution-inspector-drawer")).toBeNull());
  });

  it("exposes mobile preview trigger in MobileAppHeader when viewing a project", async () => {
    const onOpenPreview = vi.fn();
    const user = userEvent.setup();
    render(
      <MobileAppHeader
        activeTab="chat"
        projectViewMode="chat"
        settingsSection="general"
        projectName="AlphaUnity"
        connectionChannel="local"
        wsStatus="connected"
        triageCount={0}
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
        username="admin"
        roleLabel="管理员"
        mustChangePassword={false}
        loadingData={false}
        topAccountMenuOpen={false}
        onTopAccountMenuOpenChange={vi.fn()}
        onOpenAccountModal={vi.fn()}
        onRefreshAll={vi.fn()}
        onLogout={vi.fn()}
        showPreviewButton={true}
        previewActive={false}
        onOpenPreview={onOpenPreview}
      />,
    );
    const btn = screen.getByTestId("mobile-open-preview-button");
    expect(btn).toHaveAttribute("aria-label", "预览");
    await act(async () => {
      await user.click(btn);
    });
    expect(onOpenPreview).toHaveBeenCalledTimes(1);
  });
});
