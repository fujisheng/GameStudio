import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_STUDIO_PLUGIN_MANIFESTS,
  UNITY_GAME_PREVIEW_PLUGIN_ID,
  type Project,
  type StudioPluginRecord,
  type UnityLiveStatus,
  type UnityPreviewStatusResponse,
} from "@gamestudio/protocol";
import { ProjectPreviewView } from "../src/components/ProjectPreviewView";
import {
  consumeTopBackOverlay,
  hasActiveBackOverlay,
  resetBackOverlayRegistryForTests,
} from "../src/lib/back-overlay-registry";
import {
  createCustomGamePreviewPlugin,
  defaultGamePreviewPluginRegistry,
} from "../src/lib/plugins";

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function createJsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeBuiltinRecords(): StudioPluginRecord[] {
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

function makeProject(overrides: Partial<Project> = {}): Project {
  const now = 1_765_000_000_000;
  return {
    id: overrides.id ?? "proj-fs-1",
    slug: overrides.slug ?? "fs-game",
    name: overrides.name ?? "FullscreenTestGame",
    description: overrides.description ?? "Test project",
    engineType: overrides.engineType ?? "web",
    priority: overrides.priority ?? 80,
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

function makeUnityPreviewStatus(project: Project): UnityPreviewStatusResponse {
  return {
    projectId: project.id,
    pluginId: UNITY_GAME_PREVIEW_PLUGIN_ID,
    pluginInstalled: true,
    pluginEnabled: true,
    inspection: {
      isUnityProject: true,
      workspacePath: "/Volumes/FData/3DBubbleShoter",
      unityProjectPath: "/Volumes/FData/3DBubbleShoter/UnityClient",
      unityProjectSubdir: "UnityClient",
      unityVersion: "6000.3.22f1",
      scenes: ["Assets/Scenes/Main.unity"],
      configuredBuildPath: "artifacts/builds/webgl",
      discoveredEditors: [
        {
          version: "6000.3.22f1",
          editorPath: "/Applications/Unity/Hub/Editor/6000.3.22f1/Unity.app/Contents/MacOS/Unity",
          hasWebGLSupport: true,
        },
      ],
      webglBuildReady: true,
      standaloneBuildReady: true,
      editorRunning: true,
      bridgeInstalled: true,
      buildSupportNote: "就绪",
    },
    build: {
      available: true,
      source: "workspace_build",
      buildDir: "/Volumes/FData/3DBubbleShoter/artifacts/builds/webgl",
      entryFile: "index.html",
      loaderFile: "Build/webgl.loader.js",
      frameworkFile: "Build/webgl.framework.js",
      wasmFile: "Build/webgl.wasm",
      dataFile: "Build/webgl.data",
      compression: "none",
      fileCount: 5,
      totalSizeBytes: 102400,
      builtAt: 1_765_000_000_000,
      previewUrl: `/sandbox/projects/${project.id}/plugins/unity-preview/`,
    },
    buildJob: {
      status: "idle",
      startedAt: null,
      finishedAt: null,
      exitCode: null,
      error: null,
      logTail: [],
      editorVersion: null,
      outputDir: null,
    },
  };
}

function makeBaseLiveStatus(
  projectId: string,
  overrides?: Partial<UnityLiveStatus>,
): UnityLiveStatus {
  return {
    projectId,
    state: "streaming",
    carrier: "editor_attach",
    codec: "jpeg",
    supportedCodecs: ["jpeg", "h264"],
    fps: 60,
    targetFps: 60,
    quality: 75,
    width: 1206,
    height: 2622,
    sceneName: "Main",
    isPlaying: true,
    isPaused: false,
    subscribers: 1,
    bridgeConnected: true,
    editorRunning: true,
    standalonePlayerReady: true,
    standalonePlayerPath: null,
    bridgeInstalled: true,
    lastFrameAt: 1_765_000_000_000,
    error: null,
    buildLogTail: [],
    ...overrides,
  };
}

class MockLiveWebSocket {
  static instances: MockLiveWebSocket[] = [];
  static readonly OPEN = 1;
  static readonly CLOSED = 3;

  readonly url: string;
  binaryType = "blob";
  readyState = MockLiveWebSocket.OPEN;
  sent: Array<Record<string, unknown>> = [];
  onopen: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockLiveWebSocket.instances.push(this);
    queueMicrotask(() => {
      this.onopen?.(new Event("open"));
    });
  }

  send(data: string) {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  close() {
    this.readyState = MockLiveWebSocket.CLOSED;
    this.onclose?.(new CloseEvent("close"));
  }

  emitServerMessage(payload: unknown) {
    this.onmessage?.(new MessageEvent("message", { data: JSON.stringify(payload) }));
  }
}

function assertNotHiddenOnMobile(el: HTMLElement) {
  let node: HTMLElement | null = el;
  while (node) {
    const cls = node.className || "";
    if (typeof cls === "string") {
      expect(cls).not.toMatch(/(?:^|\s)hidden(?:\s|$)/);
    }
    node = node.parentElement;
  }
}

describe("Preview Fullscreen Mode (Desktop + Mobile + Native IOSurface)", () => {
  const originalFullscreenDesc = Object.getOwnPropertyDescriptor(
    Document.prototype,
    "fullscreenElement",
  );
  const originalExitFullscreenDesc = Object.getOwnPropertyDescriptor(
    Document.prototype,
    "exitFullscreen",
  );

  beforeEach(() => {
    MockLiveWebSocket.instances = [];
    resetBackOverlayRegistryForTests();
    delete document.documentElement.dataset.gsPreviewFullscreen;
    window.localStorage.clear();
  });

  afterEach(() => {
    if (originalFullscreenDesc) {
      Object.defineProperty(Document.prototype, "fullscreenElement", originalFullscreenDesc);
    } else {
      delete (document as unknown as Record<string, unknown>).fullscreenElement;
    }
    if (originalExitFullscreenDesc) {
      Object.defineProperty(Document.prototype, "exitFullscreen", originalExitFullscreenDesc);
    } else {
      delete (document as unknown as Record<string, unknown>).exitFullscreen;
    }
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    delete (window as unknown as Record<string, unknown>).__TAURI__;
    delete document.documentElement.dataset.gsPreviewFullscreen;
    resetBackOverlayRegistryForTests();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders a mobile-visible fullscreen toggle for WebGame, Unity Live (editor_play & packaged), Unity WebGL, and CustomGame", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("WebSocket", MockLiveWebSocket as unknown as typeof WebSocket);

    // 1. WebGame
    const webProject = makeProject({ id: "proj-web-fs", engineType: "web" });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/plugins/unity-preview/live/status")) {
        return createJsonRes(makeBaseLiveStatus("proj-unity-fs"));
      }
      if (url.includes("/plugins/unity-preview/status")) {
        return createJsonRes(makeUnityPreviewStatus(makeProject({ id: "proj-unity-fs", engineType: "unity" })));
      }
      if (url.includes("/plugins/custom.godot-fs/preview-status")) {
        return createJsonRes({
          projectId: "proj-godot-fs",
          pluginId: "custom.godot-fs",
          pluginInstalled: true,
          pluginEnabled: true,
          available: true,
          entryFile: "index.html",
          searchedSubdirs: ["export/web"],
          previewUrl: "/sandbox/projects/proj-godot-fs/plugins/custom.godot-fs/",
        });
      }
      return new Response("<html><body>ok</body></html>", { status: 200 });
    });

    const { unmount: unmountWeb } = render(
      <ProjectPreviewView
        project={webProject}
        dispatchState={null}
        loading={false}
        onRefresh={vi.fn()}
        onOpenReport={vi.fn()}
        onBackToChat={vi.fn()}
        studioPlugins={makeBuiltinRecords()}
      />,
    );
    const webBtn = await screen.findByTestId("preview-fullscreen-toggle");
    assertNotHiddenOnMobile(webBtn);
    unmountWeb();

    // 2. Unity Live (editor_play & packaged) + Unity WebGL
    const unityProject = makeProject({ id: "proj-unity-fs", engineType: "unity" });
    const { unmount: unmountUnity } = render(
      <ProjectPreviewView
        project={unityProject}
        dispatchState={null}
        loading={false}
        onRefresh={vi.fn()}
        onOpenReport={vi.fn()}
        onBackToChat={vi.fn()}
        studioPlugins={makeBuiltinRecords()}
      />,
    );
    const unityTopBtn = await screen.findByTestId("preview-fullscreen-toggle");
    assertNotHiddenOnMobile(unityTopBtn);
    expect(screen.queryByTestId("unity-live-fullscreen-btn")).toBeNull();

    await user.click(screen.getByTestId("unity-mode-packaged"));
    expect(screen.getByTestId("preview-fullscreen-toggle")).toBeInTheDocument();
    expect(screen.queryByTestId("unity-live-fullscreen-btn")).toBeNull();

    await user.click(screen.getByTestId("unity-mode-webgl"));
    expect(screen.queryByTestId("unity-preview-iframe")).toBeNull();
    await user.click(await screen.findByTestId("preview-start-btn"));
    expect(await screen.findByTestId("unity-preview-iframe")).toBeInTheDocument();
    assertNotHiddenOnMobile(screen.getByTestId("preview-fullscreen-toggle"));
    unmountUnity();

    // 3. CustomGame
    const godotRecord: StudioPluginRecord = {
      manifest: {
        id: "custom.godot-fs",
        name: "Godot HTML5",
        description: "Godot adapter",
        version: "1.0.0",
        author: "Studio",
        icon: "gamepad",
        kind: "game_preview",
        source: "custom",
        engineTypes: ["godot"],
        capabilities: ["html5_sandbox"],
        tags: ["Godot"],
        priority: 150,
        defaultInstalled: true,
        defaultEnabled: true,
        removable: true,
        previewSubdirs: ["export/web"],
        settingsSchema: [],
      },
      installed: true,
      enabled: true,
      status: "active",
      config: {},
      installedAt: 1,
      updatedAt: 1,
    };
    defaultGamePreviewPluginRegistry.register(createCustomGamePreviewPlugin(godotRecord));
    const godotProject = makeProject({ id: "proj-godot-fs", engineType: "godot" });
    const { unmount: unmountCustom } = render(
      <ProjectPreviewView
        project={godotProject}
        dispatchState={null}
        loading={false}
        onRefresh={vi.fn()}
        onOpenReport={vi.fn()}
        onBackToChat={vi.fn()}
        studioPlugins={[...makeBuiltinRecords(), godotRecord]}
      />,
    );
    const customBtn = await screen.findByTestId("preview-fullscreen-toggle");
    assertNotHiddenOnMobile(customBtn);
    expect(screen.queryByTestId("custom-plugin-preview-iframe")).toBeNull();
    await user.click(await screen.findByTestId("preview-start-btn"));
    await screen.findByTestId("custom-plugin-preview-iframe");
    unmountCustom();
  });

  it("syncs with native Fullscreen API and fullscreenchange, hides terminal header and QA strip, and removes 820px/1120px/p-6 caps", async () => {
    const user = userEvent.setup();
    let currentFsEl: Element | null = null;
    Object.defineProperty(Document.prototype, "fullscreenElement", {
      configurable: true,
      get: () => currentFsEl,
    });
    const exitFullscreenMock = vi.fn(async () => {
      currentFsEl = null;
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    Object.defineProperty(Document.prototype, "exitFullscreen", {
      configurable: true,
      value: exitFullscreenMock,
    });

    const project = makeProject({ id: "proj-web-native", engineType: "web" });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("<html><body>ok</body></html>", { status: 200 }),
    );

    const dispatchState = {
      thread: { orcaRepoPath: "/repo/fs" },
      jobs: [],
      screenshots: [{ name: "shot-1.png", url: "/api/shots/shot-1.png" }],
    } as never;

    const { container } = render(
      <ProjectPreviewView
        project={project}
        dispatchState={dispatchState}
        loading={false}
        onRefresh={vi.fn()}
        onOpenReport={vi.fn()}
        onBackToChat={vi.fn()}
        studioPlugins={makeBuiltinRecords()}
      />,
    );

    const fsContainer = await screen.findByTestId("project-preview-fullscreen-container");
    const requestFsMock = vi.fn(async () => {
      currentFsEl = fsContainer;
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    (fsContainer as HTMLElement & { requestFullscreen: typeof requestFsMock }).requestFullscreen =
      requestFsMock;

    expect(screen.getByTestId("preview-qa-screenshots")).toBeInTheDocument();
    expect(container.querySelector(".gs-terminal-header")).toBeNull();

    // Select a landscape profile; 1120px/820px caps are removed to maximize preview canvas
    await user.click(screen.getByTestId("preview-device-dropdown-trigger"));
    await user.click(screen.getByTestId("preview-device-option-desktop-16-9-fhd"));
    const bezelBefore = container.querySelector(".gs-preview-bezel") as HTMLElement;
    expect(bezelBefore.style.maxHeight).not.toBe("820px");
    expect(bezelBefore.style.maxWidth).not.toBe("1120px");

    // Re-open dropdown, then enter fullscreen -> dropdown closes automatically
    await user.click(screen.getByTestId("preview-device-dropdown-trigger"));
    expect(screen.getByTestId("preview-device-dropdown-menu")).toBeInTheDocument();

    await user.click(screen.getByTestId("preview-fullscreen-toggle"));
    await waitFor(() => expect(requestFsMock).toHaveBeenCalledTimes(1));

    expect(fsContainer).toHaveAttribute("data-fullscreen", "true");
    expect(document.documentElement.dataset.gsPreviewFullscreen).toBe("true");
    expect(screen.getByTestId("preview-fullscreen-toggle")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("preview-device-dropdown-menu")).toBeNull();
    expect(screen.queryByTestId("preview-qa-screenshots")).toBeNull();
    expect(container.querySelector(".gs-terminal-header")).toBeNull();
    expect(screen.getByTestId("preview-fullscreen-exit-floating")).toBeInTheDocument();

    const bezelFs = container.querySelector(".gs-preview-bezel") as HTMLElement;
    expect(bezelFs.style.maxHeight).not.toBe("820px");
    expect(bezelFs.style.maxWidth).not.toBe("1120px");
    expect(fsContainer.querySelector(".p-6")).toBeNull();

    // External fullscreenchange (e.g. browser Esc) exits cleanly
    act(() => {
      currentFsEl = null;
      document.dispatchEvent(new Event("fullscreenchange"));
    });

    await waitFor(() => {
      expect(fsContainer).toHaveAttribute("data-fullscreen", "false");
    });
    expect(document.documentElement.dataset.gsPreviewFullscreen).toBeUndefined();
    expect(screen.getByTestId("preview-qa-screenshots")).toBeInTheDocument();
    expect(container.querySelector(".gs-terminal-header")).toBeNull();
    expect(screen.queryByTestId("preview-fullscreen-exit-floating")).toBeNull();
  });

  it("falls back to CSS fixed inset-0 when requestFullscreen is unavailable or rejects, and exits via Escape, floating button, and back-overlay", async () => {
    const user = userEvent.setup();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const project = makeProject({ id: "proj-web-fallback", engineType: "web" });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("<html><body>ok</body></html>", { status: 200 }),
    );

    render(
      <ProjectPreviewView
        project={project}
        dispatchState={null}
        loading={false}
        onRefresh={vi.fn()}
        onOpenReport={vi.fn()}
        onBackToChat={vi.fn()}
        studioPlugins={makeBuiltinRecords()}
      />,
    );

    const fsContainer = await screen.findByTestId("project-preview-fullscreen-container");
    // Case A: requestFullscreen undefined (iOS Safari / Capacitor WKWebView)
    Object.defineProperty(fsContainer, "requestFullscreen", {
      configurable: true,
      value: undefined,
    });

    await user.click(screen.getByTestId("preview-fullscreen-toggle"));
    expect(fsContainer).toHaveAttribute("data-fullscreen", "true");
    expect(fsContainer.className).toContain("fixed");
    expect(fsContainer.className).toContain("inset-0");
    expect(hasActiveBackOverlay()).toBe(true);

    // Exit via Escape
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(fsContainer).toHaveAttribute("data-fullscreen", "false"));
    expect(hasActiveBackOverlay()).toBe(false);

    // Case B: requestFullscreen rejects
    Object.defineProperty(fsContainer, "requestFullscreen", {
      configurable: true,
      value: vi.fn(async () => {
        throw new Error("fullscreen denied");
      }),
    });
    await user.click(screen.getByTestId("preview-fullscreen-toggle"));
    await waitFor(() => expect(fsContainer).toHaveAttribute("data-fullscreen", "true"));

    // Exit via floating button
    await user.click(screen.getByTestId("preview-fullscreen-exit-floating"));
    await waitFor(() => expect(fsContainer).toHaveAttribute("data-fullscreen", "false"));

    // Case C: Mobile hardware back exits fullscreen via back-overlay-registry
    await user.click(screen.getByTestId("preview-fullscreen-toggle"));
    await waitFor(() => expect(fsContainer).toHaveAttribute("data-fullscreen", "true"));
    act(() => {
      expect(consumeTopBackOverlay()).toBe(true);
    });
    await waitFor(() => expect(fsContainer).toHaveAttribute("data-fullscreen", "false"));
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("preserves portrait aspect ratio without 820px cap, keeps device overlay aligned, and ensures floating controls do not block pointer or native surface", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("WebSocket", MockLiveWebSocket as unknown as typeof WebSocket);
    const project = makeProject({ id: "proj-unity-portrait", engineType: "unity" });
    const status = makeUnityPreviewStatus(project);
    const liveStatus = makeBaseLiveStatus(project.id, {
      width: 1206,
      height: 2622,
      fps: 60,
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/plugins/unity-preview/live/status")) {
        return createJsonRes(liveStatus);
      }
      if (url.includes("/plugins/unity-preview/status")) {
        return createJsonRes(status);
      }
      return createJsonRes({});
    });

    render(
      <ProjectPreviewView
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
    await user.click(screen.getByTestId("preview-device-dropdown-trigger"));
    await user.click(screen.getByTestId("preview-device-option-phone-iphone-16-pro"));

    await user.click(screen.getByTestId("preview-fullscreen-toggle"));
    const fsContainer = screen.getByTestId("project-preview-fullscreen-container");
    expect(fsContainer).toHaveAttribute("data-fullscreen", "true");

    const controls = screen.getByTestId("preview-fullscreen-controls");
    expect(controls.className).toContain("pointer-events-none");
    expect(controls.getAttribute("data-gs-overlay")).toBeNull();
    expect(controls.getAttribute("role")).toBeNull();
    const exitBtn = screen.getByTestId("preview-fullscreen-exit-floating");
    expect(exitBtn.className).toContain("pointer-events-auto");
    expect(screen.getByTestId("preview-fullscreen-flip")).toBeInTheDocument();

    const bezel = screen.getByTestId("unity-live-stage");
    expect(bezel.style.maxHeight).not.toBe("820px");
    expect(screen.getByTestId("preview-device-overlay")).toBeInTheDocument();
  });

  it("syncs Electron native IOSurface rect on fullscreen toggle without window.resize, keeps drag working, and reserves top bar only for landscape/responsive native surface", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("WebSocket", MockLiveWebSocket as unknown as typeof WebSocket);
    const invokeCalls: Array<{ cmd: string; args?: unknown }> = [];
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      invoke: vi.fn(async (cmd: string, args?: unknown) => {
        invokeCalls.push({ cmd, args });
        if (cmd === "unity_native_surface_capabilities") {
          return { supported: true, platform: "macos", backend: "iosurface" };
        }
        if (cmd === "unity_native_surface_attach") {
          return { ok: true, backend: "iosurface", generation: 1, hotUpdated: false, message: null };
        }
        if (cmd === "unity_native_surface_update_rect") {
          return true;
        }
        if (cmd === "unity_native_surface_detach") {
          return true;
        }
        return null;
      }),
    };

    const project = makeProject({ id: "proj-unity-native-fs", engineType: "unity" });
    const nativeStatus = makeBaseLiveStatus(project.id, {
      carrier: "standalone_player",
      width: 1280,
      height: 720,
      transport: "native_surface",
      captureMode: "native_surface",
      nativePluginLoaded: true,
      nativeSurface: {
        kind: "macos_iosurface",
        surfaceId: 101,
        secondarySurfaceId: 102,
        activeSlot: 0,
        sharedName: null,
        width: 1280,
        height: 720,
        pixelFormat: "bgra8",
        flippedY: false,
        generation: 1,
        pid: 1234,
      },
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/plugins/unity-preview/live/status")) {
        return createJsonRes(nativeStatus);
      }
      if (url.includes("/plugins/unity-preview/status")) {
        return createJsonRes(makeUnityPreviewStatus(project));
      }
      return createJsonRes({});
    });

    render(
      <ProjectPreviewView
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
    await waitFor(() => expect(MockLiveWebSocket.instances.length).toBeGreaterThanOrEqual(1));
    const ws = MockLiveWebSocket.instances[MockLiveWebSocket.instances.length - 1]!;
    act(() => {
      ws.emitServerMessage({ type: "state", status: nativeStatus });
      ws.emitServerMessage({
        type: "subscriber_state",
        effectiveTransport: "native_surface",
        captureMode: "native_surface",
      });
    });

    const nativeSlot = await screen.findByTestId("unity-native-surface-slot");
    expect(nativeSlot).toHaveAttribute("data-overlay-blocked", "false");
    let slotRect = { left: 260, top: 100, right: 900, bottom: 460, width: 640, height: 360 };
    nativeSlot.getBoundingClientRect = () =>
      ({ ...slotRect, x: slotRect.left, y: slotRect.top, toJSON: () => ({}) }) as DOMRect;

    await waitFor(() =>
      expect(invokeCalls.some((c) => c.cmd === "unity_native_surface_attach")).toBe(true),
    );
    const updatesBeforeFs = invokeCalls.filter((c) => c.cmd === "unity_native_surface_update_rect").length;

    // Enter fullscreen on landscape/responsive native surface -> reserves pt-12 so exit pill stays clickable
    slotRect = { left: 0, top: 48, right: 1280, bottom: 768, width: 1280, height: 720 };
    await user.click(screen.getByTestId("preview-fullscreen-toggle"));

    const stageBodyWrap = screen.getByTestId("unity-live-frame-box").parentElement?.parentElement;
    expect(stageBodyWrap?.className).toContain("pt-12");

    await waitFor(() => {
      const updates = invokeCalls.filter((c) => c.cmd === "unity_native_surface_update_rect");
      expect(updates.length).toBeGreaterThan(updatesBeforeFs);
      const last = updates[updates.length - 1]!.args as { rect: { width: number; height: number; visible: boolean } };
      expect(last.rect).toMatchObject({ width: 1280, height: 720, visible: true });
    });
    expect(nativeSlot).toHaveAttribute("data-overlay-blocked", "false");

    // Verify drag still forwards pointer_down -> pointer_move -> pointer_up with setPointerCapture
    const captureSpy = vi.fn();
    const releaseSpy = vi.fn();
    (nativeSlot as HTMLElement & { setPointerCapture: typeof captureSpy }).setPointerCapture = captureSpy;
    (nativeSlot as HTMLElement & { hasPointerCapture: () => boolean }).hasPointerCapture = () => true;
    (nativeSlot as HTMLElement & { releasePointerCapture: typeof releaseSpy }).releasePointerCapture = releaseSpy;
    ws.sent = [];
    const sendPtr = (type: string, opts: { pointerId: number; clientX: number; clientY: number; button?: number; buttons?: number }) => {
      const ev = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(ev, opts);
      fireEvent(nativeSlot, ev);
    };
    sendPtr("pointerdown", { pointerId: 9, clientX: 320, clientY: 228, button: 0, buttons: 1 });
    sendPtr("pointermove", { pointerId: 9, clientX: 640, clientY: 408, buttons: 1 });
    sendPtr("pointerup", { pointerId: 9, clientX: 960, clientY: 588, button: 0, buttons: 0 });
    expect(captureSpy).toHaveBeenCalledWith(9);
    expect(releaseSpy).toHaveBeenCalledWith(9);
    const inputs = ws.sent.filter((m) => m.type === "input").map((m) => m.event as Record<string, unknown>);
    expect(inputs.map((e) => e.type)).toEqual([
      "focus_change",
      "pointer_down",
      "pointer_move",
      "pointer_move",
      "pointer_up",
    ]);
    expect(inputs[0]).toMatchObject({ type: "focus_change", focused: true });
    expect(inputs[1]).toMatchObject({ type: "pointer_down", x: 0.25, y: 0.25, button: 0 });
    expect(inputs[2]).toMatchObject({ type: "pointer_move", x: 0.5, y: 0.5, buttons: 1 });

    // Exit fullscreen -> syncs rect back even without window.resize
    const updatesBeforeExit = invokeCalls.filter((c) => c.cmd === "unity_native_surface_update_rect").length;
    slotRect = { left: 260, top: 100, right: 900, bottom: 460, width: 640, height: 360 };
    await user.click(screen.getByTestId("preview-fullscreen-exit-floating"));
    await waitFor(() => {
      const updates = invokeCalls.filter((c) => c.cmd === "unity_native_surface_update_rect");
      expect(updates.length).toBeGreaterThan(updatesBeforeExit);
    });

    // Portrait phone profile in fullscreen uses p-0 (full vertical height)
    await user.click(screen.getByTestId("preview-device-dropdown-trigger"));
    await user.click(screen.getByTestId("preview-device-option-phone-iphone-16-pro"));
    await user.click(screen.getByTestId("preview-fullscreen-toggle"));
    expect(stageBodyWrap?.className).toContain("p-0");
    expect(stageBodyWrap?.className).not.toContain("pt-12");
  });

  it("unsets container-type containment on .gs-main-canvas while preview fullscreen is active", () => {
    const css = fs.readFileSync(path.join(WEB_ROOT, "src/index.css"), "utf8");
    expect(css).toMatch(/html\[data-gs-preview-fullscreen="true"\]\s+\.gs-main-canvas\s*\{[\s\S]*?container-type:\s*normal;/);
    expect(css).toMatch(
      /html\[data-gs-preview-fullscreen="true"\]\s+\.gs-execution-drawer\s*\{[\s\S]*?transform:\s*none\s*!important;[\s\S]*?overflow:\s*visible\s*!important;[\s\S]*?z-index:\s*var\(--gs-z-[a-z-]+\);/,
    );
  });
});
