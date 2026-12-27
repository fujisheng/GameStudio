import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_BROWSER_PLUGIN_ID,
  BUILTIN_STUDIO_PLUGIN_MANIFESTS,
  StudioPluginManifestSchema,
  type Project,
  type StudioPluginRecord,
  type UnityLiveStatus,
  type UnityPreviewStatusResponse,
} from "@gamestudio/protocol";
import { MarkdownContent } from "../src/components/MarkdownContent";
import { ChatAutolinkText } from "../src/components/right-dock/ChatAutolinkText";
import { ProjectPreviewView } from "../src/components/ProjectPreviewView";
import {
  ensureBuiltinRightDockPanesRegistered,
} from "../src/components/right-dock";
import { GamePreviewRightDockPane } from "../src/components/right-dock/GamePreviewRightDockPane";
import { InspectorTaskReportBody } from "../src/components/InspectorTaskReportBody";
import {
  buildGamePreviewHref,
  builtinGamePreviewLinkHandler,
  defaultStudioToolPluginRegistry,
  isGamePreviewLinkUrl,
  parseGamePreviewUrl,
  resolveActiveLinkHandler,
} from "../src/lib/plugins";
import {
  defaultRightDockPaneRegistry,
  INITIAL_RIGHT_DOCK_STATE,
  RightDockActionsContext,
  rightDockReducer,
  type OpenRightDockPaneInput,
  type RightDockActionsContextValue,
} from "../src/lib/right-dock";
import { App } from "../src/App";

function createJsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeProject(overrides: Partial<Project> = {}): Project {
  const now = 1_765_000_000_000;
  return {
    id: "proj-link-1",
    slug: "link-game",
    name: "超链接试玩游戏",
    description: "Right dock preview test project",
    engineType: "unity",
    priority: 80,
    status: "active",
    defaultWorkspaceMode: "shared_locked",
    baseBranch: "main",
    gitRemote: "origin",
    artifactRetentionDays: 30,
    settings: {},
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeBuiltinRecords(): StudioPluginRecord[] {
  const now = 1_765_000_000_000;
  const builtins: StudioPluginRecord[] = BUILTIN_STUDIO_PLUGIN_MANIFESTS.map((manifest) => ({
    manifest,
    installed: true,
    enabled: true,
    status: "active",
    config: {},
    installedAt: now,
    updatedAt: now,
  }));
  if (!builtins.some((r) => r.manifest.id === BUILTIN_BROWSER_PLUGIN_ID)) {
    builtins.push({
      manifest: StudioPluginManifestSchema.parse({
        id: BUILTIN_BROWSER_PLUGIN_ID,
        name: "内置浏览器",
        description: "内置隔离 Chromium 浏览器",
        version: "3.0.0",
        author: "GameStudio",
        icon: "globe",
        kind: "tool",
        source: "local",
        engineTypes: [],
        capabilities: ["embedded_browser"],
        tags: ["内置浏览器"],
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
            label: "浏览器",
            icon: "globe",
            paneKind: "browser",
            desktopOnly: true,
            order: 10,
          },
          linkHandlers: [
            {
              schemes: ["http", "https"],
              priority: 100,
              surfaces: ["chat", "report", "wiki", "composer"],
              desktopOnly: true,
            },
          ],
        },
      }),
      installed: true,
      enabled: true,
      status: "active",
      config: {},
      installedAt: now,
      updatedAt: now,
    });
  }
  return builtins;
}

function makeUnityStatus(projectId: string): UnityPreviewStatusResponse {
  return {
    projectId,
    pluginId: "gamestudio.unity-preview",
    pluginEnabled: true,
    inspection: {
      isUnityProject: true,
      unityVersion: "6000.0.28f1",
      unityEditorPath: "/Applications/Unity/Unity.app/Contents/MacOS/Unity",
      hasWebGLModule: true,
      scenes: ["Assets/Scenes/Main.unity"],
      configuredBuildPath: null,
      standaloneBuildReady: true,
      standalonePlayerPath: "/tmp/player",
      standaloneBuildStale: false,
      standaloneBuildStaleReason: null,
      defaultViewport: { width: 1280, height: 720, orientation: "landscape" },
    },
    build: {
      available: true,
      source: "workspace",
      buildDir: "/tmp/webgl",
      entryFile: "index.html",
      url: `/sandbox/unity/${projectId}/index.html`,
      sizeBytes: 1024,
      updatedAt: 1_765_000_000_000,
    },
    runtimeHint: null,
  } as unknown as UnityPreviewStatusResponse;
}

class MockRightDockWs {
  static instances: MockRightDockWs[] = [];
  static readonly OPEN = 1;
  static readonly CLOSED = 3;
  readyState = MockRightDockWs.OPEN;
  sent: Array<Record<string, unknown>> = [];
  onopen: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  constructor(public readonly url: string) {
    MockRightDockWs.instances.push(this);
    queueMicrotask(() => this.onopen?.(new Event("open")));
  }
  send(data: string) {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close() {
    this.readyState = MockRightDockWs.CLOSED;
    this.onclose?.(new CloseEvent("close"));
  }
  emitServerMessage(payload: unknown) {
    this.onmessage?.(new MessageEvent("message", { data: JSON.stringify(payload) }));
  }
}

describe("Right-Dock Game Preview Hyperlink Viewer", () => {
  afterEach(() => {
    MockRightDockWs.instances = [];
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete document.documentElement.dataset.gsPreviewFullscreen;
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });

  it("registers game_preview pane with gamepad icon, wide support, keepAlive, and shared singleton key", () => {
    ensureBuiltinRightDockPanesRegistered();
    const def = defaultRightDockPaneRegistry.get("game_preview");
    expect(def).toBeDefined();
    expect(def?.icon).toBe("gamepad");
    expect(def?.supportsWide).toBe(true);
    expect(def?.keepAlive).toBe(true);
    expect(def?.resolveSingletonKey?.({ projectId: "proj-42" })).toBe("game_preview");
    expect(def?.render).toBeTypeOf("function");
    expect(GamePreviewRightDockPane).toBeTypeOf("function");
  });

  it("parses gamestudio://preview/ and gs://preview/ links, rejects unsafe or non-preview URLs", () => {
    expect(buildGamePreviewHref("proj 1", { mode: "webgl" })).toBe(
      "gamestudio://preview/proj%201?mode=webgl",
    );
    expect(parseGamePreviewUrl("gamestudio://preview/p-alpha")).toEqual({
      projectId: "p-alpha",
    });
    expect(parseGamePreviewUrl("gs://preview/p-beta?mode=webgl")).toEqual({
      projectId: "p-beta",
      mode: "webgl",
    });
    expect(isGamePreviewLinkUrl("gamestudio://preview/p-alpha")).toBe(true);
    expect(isGamePreviewLinkUrl("gs://preview/p-beta")).toBe(true);
    expect(isGamePreviewLinkUrl("javascript:alert(1)")).toBe(false);
    expect(isGamePreviewLinkUrl("https://example.com/preview/p-alpha")).toBe(false);
    expect(isGamePreviewLinkUrl("gamestudio://other/p-alpha")).toBe(false);

    const openInput = builtinGamePreviewLinkHandler.buildOpenPaneInput(
      "gs://preview/p-beta?mode=packaged",
    );
    expect(openInput).toEqual({
      kind: "game_preview",
      singletonKey: "game_preview",
      payload: { projectId: "p-beta", mode: "packaged" },
    });

    const records = makeBuiltinRecords();
    for (const surface of ["chat", "report", "wiki", "composer"] as const) {
      expect(
        resolveActiveLinkHandler(
          defaultStudioToolPluginRegistry,
          records,
          "gamestudio://preview/p-alpha?mode=webgl",
          surface,
        )?.openInput,
      ).toEqual({
        kind: "game_preview",
        singletonKey: "game_preview",
        payload: { projectId: "p-alpha", mode: "webgl" },
      });
      expect(
        resolveActiveLinkHandler(
          defaultStudioToolPluginRegistry,
          records,
          "javascript:alert(1)",
          surface,
        ),
      ).toBeNull();
    }
    expect(
      resolveActiveLinkHandler(
        defaultStudioToolPluginRegistry,
        records,
        "https://example.com/docs",
        "chat",
      )?.plugin?.id,
    ).toBe(BUILTIN_BROWSER_PLUGIN_ID);
  });

  it("routes Markdown preview links, bare gs:// autolinks, and report footer link to right dock while keeping https:// on browser handler", async () => {
    const opened: OpenRightDockPaneInput[] = [];
    const records = makeBuiltinRecords();
    const actions: RightDockActionsContextValue = {
      openRightDockPane: (input) => {
        opened.push(input as OpenRightDockPaneInput);
        return "tab-1";
      },
      activateRightDockTab: vi.fn(),
      closeRightDockTab: vi.fn(),
      closeRightDock: vi.fn(),
      canHandleExternalLink: (url, surface) => {
        const pluginSurface =
          surface === "capability" || surface === "generic" ? undefined : surface;
        return (
          resolveActiveLinkHandler(
            defaultStudioToolPluginRegistry,
            records,
            url,
            pluginSurface,
          ) !== null
        );
      },
      openExternalLink: (url, surface) => {
        const pluginSurface =
          surface === "capability" || surface === "generic" ? undefined : surface;
        const matched = resolveActiveLinkHandler(
          defaultStudioToolPluginRegistry,
          records,
          url,
          pluginSurface,
        );
        if (!matched) return false;
        opened.push(matched.openInput);
        return true;
      },
    };
    const onOpenPreview = vi.fn();
    const user = userEvent.setup();

    render(
      <RightDockActionsContext.Provider value={actions}>
        <div data-testid="md-wrap">
          <MarkdownContent
            context={{ surface: "chat" }}
            content={
              "[试玩预览](gamestudio://preview/p-md?mode=webgl) · [外部文档](https://example.com/docs) · [危险](javascript:alert(1))"
            }
          />
        </div>
        <div data-testid="autolink-wrap">
          <ChatAutolinkText text="直接点开 gs://preview/p-bare?mode=packaged 即可" />
        </div>
        <div data-testid="report-wrap">
          <InspectorTaskReportBody
            projectId="p-rep"
            taskId="job-1"
            job={{
              id: "job-1",
              projectId: "p-rep",
              taskTitle: "验收报告",
              role: "qa",
              status: "completed",
              agentType: "codex",
              prompt: "",
              summary: "ok",
              previewUrl: "/sandbox/projects/p-rep/preview",
              createdAt: 1_765_000_000_000,
              updatedAt: 1_765_000_000_000,
            } as never}
            structuredReport={null}
            loadingStructuredReport={false}
            liveActivity={null}
            diffFiles={[]}
            diffTotals={null}
            diffUnavailableReason={null}
            loadingDiffFiles={false}
            onOpenFileDiff={vi.fn()}
            onOpenLiveSession={vi.fn()}
            onOpenFullTaskReport={vi.fn()}
            onOpenRelatedTaskReport={vi.fn()}
            onOpenKnowledgeDoc={vi.fn()}
            onOpenCoordinatorChat={vi.fn()}
            onOpenWorkerSession={vi.fn()}
            onQuoteToChat={vi.fn()}
            onOpenPreview={onOpenPreview}
          />
        </div>
      </RightDockActionsContext.Provider>,
    );

    const mdWrap = screen.getByTestId("md-wrap");
    const mdPreview = within(mdWrap).getByRole("link", { name: "试玩预览" });
    expect(mdPreview).toHaveAttribute("data-right-dock-preview-link", "true");
    await user.click(mdPreview);

    const mdDocs = within(mdWrap).getByRole("link", { name: "外部文档" });
    expect(mdDocs).toHaveAttribute("data-right-dock-browser-link", "true");
    await user.click(mdDocs);

    const dangerous = within(mdWrap).queryByRole("link", { name: "危险" });
    if (dangerous) {
      expect(dangerous.getAttribute("href") ?? "").not.toMatch(/^javascript:/i);
    }

    const bareLink = within(screen.getByTestId("autolink-wrap")).getByRole("link", {
      name: "gs://preview/p-bare?mode=packaged",
    });
    expect(bareLink).toHaveAttribute("data-right-dock-preview-link", "true");
    await user.click(bareLink);

    const footerLink = within(screen.getByTestId("report-wrap")).getByTestId(
      "report-footer-preview-link",
    );
    expect(footerLink).toHaveAttribute("data-right-dock-preview-link", "true");
    await user.click(footerLink);
    expect(onOpenPreview).not.toHaveBeenCalled();

    expect(opened[0]).toEqual({
      kind: "game_preview",
      singletonKey: "game_preview",
      payload: { projectId: "p-md", mode: "webgl" },
    });
    expect(opened[1]?.kind).toBe("browser");
    expect(opened[2]).toEqual({
      kind: "game_preview",
      singletonKey: "game_preview",
      payload: { projectId: "p-bare", mode: "packaged" },
    });
    expect(opened[3]).toEqual({
      kind: "game_preview",
      singletonKey: "game_preview",
      payload: { projectId: "p-rep" },
    });
  });

  it("opens sidebar preview link in right dock without switching center chat, clears unread dot, reflects active state, and opens report header preview in right dock", async () => {
    const project = makeProject({ engineType: "web" });
    const now = 1_765_000_000_000;
    const authUser = {
      id: "u1",
      username: "admin",
      displayName: "制作人",
      role: "admin",
      createdAt: now,
    };
    const job = {
      id: "job-r1",
      projectId: project.id,
      dispatchMessageId: "msg-out-1",
      taskTitle: "预览任务",
      role: "engineer",
      status: "completed",
      agentType: "codex",
      prompt: "",
      summary: "已完成",
      previewUrl: `/sandbox/projects/${project.id}/preview`,
      createdAt: now - 1000,
      updatedAt: now,
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/auth/me")) return createJsonRes({ user: authUser });
        if (url.includes("/api/healthz")) return createJsonRes({ ok: true, version: "0.5.2" });
        if (url.includes("/api/studio/plugins")) return createJsonRes({ plugins: makeBuiltinRecords() });
        if (url.includes("/api/projects") && url.includes("/preview-status")) {
          return createJsonRes({
            available: true,
            url: `/sandbox/projects/${project.id}/preview`,
            screenshots: [],
          });
        }
        if (url.includes(`/api/projects/${project.id}/dispatch`)) {
          return createJsonRes({
            project,
            thread: { id: "th-1", projectId: project.id, status: "idle", updatedAt: now },
            messages: [
              {
                id: "msg-out-1",
                threadId: "th-1",
                projectId: project.id,
                role: "system",
                kind: "outcome_card",
                contentMd: "新成果 [试玩预览](gamestudio://preview/" + project.id + ")",
                payload: { jobIds: [job.id], previewUrl: `/sandbox/projects/${project.id}/preview` },
                status: "resolved",
                decisionChoice: null,
                resolvedAt: null,
                createdAt: now,
              },
            ],
            jobs: [job],
            tickets: [],
            merges: [],
            decisions: [],
          });
        }
        if (url.includes("/api/projects")) return createJsonRes({ projects: [project] });
        if (url.includes("/api/overview")) return createJsonRes({ projects: [project], threads: [] });
        if (url.includes("/api/workers")) return createJsonRes({ workers: [] });
        if (url.includes("/api/skills")) return createJsonRes({ skills: [] });
        if (url.includes("/api/providers")) return createJsonRes({ providers: [] });
        if (url.includes("/api/acp")) return createJsonRes({ providers: [] });
        if (url.includes("/api/relay")) return createJsonRes({ connected: false });
        if (url.includes("/api/unity")) return createJsonRes({ editors: [] });
        if (url.includes("/api/reports")) return createJsonRes({ report: null });
        if (url.includes("/diff-files")) return createJsonRes({ taskId: job.id, files: [], totals: null });
        return createJsonRes({});
      }),
    );

    const user = userEvent.setup();
    window.localStorage.setItem("gamestudio_v3_startup", "last_location");
    window.localStorage.setItem("gamestudio_selected_project_id", "proj-link-1");
    window.localStorage.setItem("gamestudio_active_tab", "chat");
    window.localStorage.setItem("gamestudio_project_view", "chat");
    render(<App />);

    expect(screen.queryByTestId("project-view-tab-preview")).toBeNull();
    const railPreview = await screen.findByTestId("v1-nav-preview");
    expect(railPreview).toHaveAttribute("aria-label", "游戏预览");
    expect(railPreview).not.toHaveAttribute("data-dock-open");

    // Wait for inline RightDockUtilityCluster inside ProjectDispatcherChatView (shell-fallback unmounts)
    await screen.findByTestId("project-dispatcher-chat-view");
    // Opening auxiliary panel via single [◫] toggle then clicking 36px tool rail preview keeps center chat visible
    await user.click(await screen.findByTestId("header-tool-dock-toggle"));
    const drawer = await screen.findByTestId("execution-inspector-drawer");
    await user.click(await within(drawer).findByTestId("right-dock-tool-rail-preview"));
    expect(await within(drawer).findByTestId("right-dock-game-preview-pane")).toBeInTheDocument();
    expect(await screen.findByTestId("project-dispatcher-chat-view")).toBeInTheDocument();
    expect(railPreview).toHaveAttribute("data-active", "false");
    expect(railPreview).not.toHaveAttribute("data-dock-open");

    // Open report tab, then click header「试玩预览」-> switches right dock back to game_preview tab
    await user.click(await screen.findByTestId("outcome-open-report-msg-out-1"));
    await within(drawer).findByTestId("right-dock-task-report-pane");
    const reportPreviewBtn = within(drawer).getByTestId("report-footer-preview-link");
    await user.click(reportPreviewBtn);
    expect(await within(drawer).findByTestId("right-dock-game-preview-pane")).toBeInTheDocument();
    expect(await screen.findByTestId("project-dispatcher-chat-view")).toBeInTheDocument();
  });

  it("detaches and reattaches native surface across keepAlive active switches and supports dock drag/wheel/keyboard input", async () => {
    ensureBuiltinRightDockPanesRegistered();
    const project = makeProject();
    const invokeCalls: Array<{ cmd: string; args?: unknown }> = [];
    const nativeSurfaceInfo = {
      surfaceId: "surf-dock-1",
      backend: "iosurface",
      width: 640,
      height: 360,
    };
    const streamingStatus: UnityLiveStatus = {
      projectId: project.id,
      state: "streaming",
      carrier: "editor_attach",
      bridgeConnected: true,
      isPlaying: true,
      isPaused: false,
      sceneName: "Main",
      fps: 60,
      width: 640,
      height: 360,
      nativeSurface: nativeSurfaceInfo,
    } as unknown as UnityLiveStatus;

    (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
      invoke: vi.fn(async (cmd: string, args?: unknown) => {
        invokeCalls.push({ cmd, args });
        if (cmd === "unity_native_surface_capabilities") {
          return { supported: true, backend: "iosurface", platform: "darwin" };
        }
        return { ok: true };
      }),
    };
    vi.stubGlobal("WebSocket", MockRightDockWs as unknown as typeof WebSocket);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/unity-preview/live/status")) return createJsonRes(streamingStatus);
        if (url.includes("/unity-preview/status")) return createJsonRes(makeUnityStatus(project.id));
        return createJsonRes({});
      }),
    );

    // Singleton deduplication & wide toggle reducer behavior
    let s = rightDockReducer(INITIAL_RIGHT_DOCK_STATE, {
      type: "open_pane",
      id: "tab-preview",
      input: {
        kind: "game_preview",
        singletonKey: `preview:${project.id}`,
        payload: { projectId: project.id },
      },
    });
    s = rightDockReducer(s, {
      type: "open_pane",
      id: "tab-preview-dup",
      input: {
        kind: "game_preview",
        singletonKey: `preview:${project.id}`,
        payload: { projectId: project.id, mode: "webgl" },
      },
    });
    expect(s.tabs).toHaveLength(1);
    expect(s.tabs[0]?.payload).toEqual({ projectId: project.id, mode: "webgl" });
    s = rightDockReducer(s, { type: "toggle_wide" });
    expect(s.wide).toBe(true);

    const { rerender } = render(
      <ProjectPreviewView
        variant="dock"
        active={true}
        wide={false}
        project={project}
        dispatchState={null}
        loading={false}
        onRefresh={vi.fn()}
        onOpenReport={vi.fn()}
        onBackToChat={vi.fn()}
        studioPlugins={makeBuiltinRecords()}
      />,
    );

    await screen.findByTestId("unity-live-stage");
    await waitFor(() => expect(MockRightDockWs.instances.length).toBeGreaterThanOrEqual(1));
    const ws = MockRightDockWs.instances[MockRightDockWs.instances.length - 1]!;
    act(() => {
      ws.emitServerMessage({ type: "state", status: streamingStatus });
      ws.emitServerMessage({
        type: "subscriber_state",
        effectiveTransport: "native_surface",
        captureMode: "native_surface",
      });
    });

    const nativeSlot = await screen.findByTestId("unity-native-surface-slot");
    nativeSlot.getBoundingClientRect = () =>
      ({
        left: 20,
        top: 60,
        right: 380,
        bottom: 262,
        width: 360,
        height: 202,
        x: 20,
        y: 60,
        toJSON: () => ({}),
      }) as DOMRect;

    await waitFor(() =>
      expect(invokeCalls.some((c) => c.cmd === "unity_native_surface_attach")).toBe(true),
    );

    // Drag, wheel, and keyboard input inside dock variant
    ws.sent = [];
    const ptrDown = new Event("pointerdown", { bubbles: true, cancelable: true });
    Object.assign(ptrDown, { pointerId: 4, pointerType: "mouse", clientX: 110, clientY: 110, button: 0, buttons: 1 });
    fireEvent(nativeSlot, ptrDown);
    const wheelEv = new Event("wheel", { bubbles: true, cancelable: true });
    Object.assign(wheelEv, { deltaX: 0, deltaY: -80, deltaMode: 0 });
    fireEvent(nativeSlot, wheelEv);
    expect(wheelEv.defaultPrevented).toBe(true);
    nativeSlot.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyW", key: "w", bubbles: true, cancelable: true }));
    const ptrUp = new Event("pointerup", { bubbles: true, cancelable: true });
    Object.assign(ptrUp, { pointerId: 4, pointerType: "mouse", clientX: 200, clientY: 160, button: 0, buttons: 0 });
    fireEvent(nativeSlot, ptrUp);

    const inputTypes = ws.sent
      .filter((m) => m.type === "input")
      .map((m) => (m.event as Record<string, unknown>).type);
    expect(inputTypes).toContain("pointer_down");
    expect(inputTypes).toContain("wheel");
    expect(inputTypes).toContain("key_down");
    expect(inputTypes).toContain("pointer_up");

    // Switching right-dock tab away (active=false) hides/detaches native surface; switching back reattaches
    const detachesBefore = invokeCalls.filter((c) => c.cmd === "unity_native_surface_detach").length;
    rerender(
      <ProjectPreviewView
        variant="dock"
        active={false}
        wide={false}
        project={project}
        dispatchState={null}
        loading={false}
        onRefresh={vi.fn()}
        onOpenReport={vi.fn()}
        onBackToChat={vi.fn()}
        studioPlugins={makeBuiltinRecords()}
      />,
    );
    await waitFor(() =>
      expect(invokeCalls.filter((c) => c.cmd === "unity_native_surface_detach").length).toBeGreaterThan(detachesBefore),
    );

    const attachesBefore = invokeCalls.filter((c) => c.cmd === "unity_native_surface_attach").length;
    rerender(
      <ProjectPreviewView
        variant="dock"
        active={true}
        wide={true}
        project={project}
        dispatchState={null}
        loading={false}
        onRefresh={vi.fn()}
        onOpenReport={vi.fn()}
        onBackToChat={vi.fn()}
        studioPlugins={makeBuiltinRecords()}
      />,
    );
    await waitFor(() =>
      expect(invokeCalls.filter((c) => c.cmd === "unity_native_surface_attach").length).toBeGreaterThan(attachesBefore),
    );
  });
});
