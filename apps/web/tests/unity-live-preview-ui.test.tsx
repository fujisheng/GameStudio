import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_STUDIO_PLUGIN_MANIFESTS,
  UNITY_GAME_PREVIEW_PLUGIN_ID,
  UNITY_LIVE_WS_PATH,
  type Project,
  type StudioPluginRecord,
  type UnityLiveStatus,
  type UnityPreviewStatusResponse,
} from "@gamestudio/protocol";
import { ProjectPreviewView } from "../src/components/ProjectPreviewView";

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

function makeUnityProject(): Project {
  const now = 1_765_000_000_000;
  return {
    id: "proj-unity-live",
    slug: "bubble-live",
    name: "3DBubbleShoter",
    description: "Unity 3D Puzzle",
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
  };
}

class MockLiveWebSocket {
  static instances: MockLiveWebSocket[] = [];
  static readonly OPEN = 1;
  static readonly CLOSED = 3;

  readonly url: string;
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
    this.onmessage?.(
      new MessageEvent("message", { data: JSON.stringify(payload) }),
    );
  }
}

describe("Unity Dual-Mode Preview UI (Live Native Stream + WebGL Sandbox)", () => {
  afterEach(() => {
    MockLiveWebSocket.instances = [];
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("switches between WebGL Sandbox and Live Native Stream, starts editor_attach, renders WS frame/console, forwards pointer input, controls, and captures screenshot", async () => {
    const project = makeUnityProject();
    vi.stubGlobal("WebSocket", MockLiveWebSocket as unknown as typeof WebSocket);

    const previewStatus: UnityPreviewStatusResponse = {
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
        scenes: ["Assets/Scenes/Main.unity", "Assets/Scenes/Level2.unity"],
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
        bridgeInstalled: false,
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

    let liveStatus: UnityLiveStatus = {
      projectId: project.id,
      state: "idle",
      carrier: null,
      codec: "jpeg",
      supportedCodecs: ["jpeg", "h264"],
      fps: 0,
      targetFps: 24,
      quality: 75,
      width: 1280,
      height: 720,
      sceneName: null,
      isPlaying: false,
      isPaused: false,
      subscribers: 1,
      bridgeConnected: false,
      editorRunning: true,
      standalonePlayerReady: false,
      standalonePlayerPath: null,
      bridgeInstalled: false,
      lastFrameAt: null,
      error: null,
      buildLogTail: [],
    };

    const startBodies: Array<Record<string, unknown>> = [];
    const controlBodies: Array<Record<string, unknown>> = [];
    let stopCalls = 0;
    let screenshotCalls = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/plugins/unity-preview/live/status") && method === "GET") {
        return createJsonRes(liveStatus);
      }
      if (url.includes("/plugins/unity-preview/live/start") && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        startBodies.push(body);
        liveStatus = {
          ...liveStatus,
          state: "starting",
          carrier: (body.carrier as UnityLiveStatus["carrier"]) ?? "editor_attach",
          bridgeInstalled: true,
        };
        return createJsonRes(liveStatus);
      }
      if (url.includes("/plugins/unity-preview/live/control") && method === "POST") {
        controlBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return createJsonRes({ sent: true });
      }
      if (url.includes("/plugins/unity-preview/live/screenshot") && method === "POST") {
        screenshotCalls += 1;
        return createJsonRes({
          filePath: "/Volumes/FData/3DBubbleShoter/.gamestudio/unity-previews/live-screenshots/shot-1.jpg",
          width: 640,
          height: 360,
          codec: "jpeg",
          ts: Date.now(),
          dataBase64: "AAAA",
        });
      }
      if (url.includes("/plugins/unity-preview/live/stop") && method === "POST") {
        stopCalls += 1;
        liveStatus = {
          ...liveStatus,
          state: "idle",
          bridgeConnected: false,
          isPlaying: false,
        };
        return createJsonRes(liveStatus);
      }
      if (url.includes("/plugins/unity-preview/status") && method === "GET") {
        return createJsonRes(previewStatus);
      }
      return createJsonRes({});
    });

    const user = userEvent.setup();
    const { container } = render(
      <ProjectPreviewView
        project={project}
        dispatchState={null}
        loading={false}
        onRefresh={vi.fn()}
        onOpenReport={vi.fn()}
        onBackToChat={vi.fn()}
        studioPlugins={makeBuiltinRecords()}
        onOpenPluginStore={vi.fn()}
      />,
    );

    // 1. Default mode renders WebGL sandbox iframe + mode switcher pill
    expect(await screen.findByTestId("unity-preview-iframe")).toBeInTheDocument();
    const liveTab = screen.getByTestId("unity-mode-live");
    expect(liveTab).toBeInTheDocument();

    // 2. Switch to Live Native Stream
    await user.click(liveTab);
    expect(await screen.findByTestId("unity-live-stage")).toBeInTheDocument();
    expect(container.querySelectorAll("select")).toHaveLength(0);

    await waitFor(() => {
      expect(MockLiveWebSocket.instances.length).toBeGreaterThanOrEqual(1);
    });
    const ws = MockLiveWebSocket.instances[MockLiveWebSocket.instances.length - 1]!;
    expect(ws.url).toContain(UNITY_LIVE_WS_PATH);
    expect(ws.url).toContain(`projectId=${project.id}`);

    // 3. Switch carrier toggle and start editor_attach live stream
    await user.click(screen.getByTestId("unity-live-carrier-standalone"));
    await user.click(screen.getByTestId("unity-live-carrier-editor"));
    await user.click(screen.getByTestId("unity-live-start-btn"));

    await waitFor(() => expect(startBodies).toHaveLength(1));
    expect(startBodies[0]?.carrier).toBe("editor_attach");

    // 4. Simulate live bridge streaming state + video frame + console log via WS
    const streamingStatus: UnityLiveStatus = {
      ...liveStatus,
      state: "streaming",
      carrier: "editor_attach",
      bridgeConnected: true,
      isPlaying: true,
      isPaused: false,
      sceneName: "Main",
      fps: 24,
      width: 640,
      height: 360,
    };
    ws.emitServerMessage({ type: "state", status: streamingStatus });
    ws.emitServerMessage({
      type: "frame",
      codec: "jpeg",
      width: 640,
      height: 360,
      keyframe: true,
      dataBase64: "AAAA",
      ts: Date.now(),
    });
    ws.emitServerMessage({
      type: "console",
      entry: {
        id: 1,
        level: "warning",
        message: "Low battery shader",
        ts: Date.now(),
      },
    });

    const canvas = await screen.findByTestId("unity-live-canvas");
    expect(screen.getByTestId("unity-live-stage")).toHaveTextContent("24 FPS");
    expect(container.querySelectorAll("select")).toHaveLength(0);

    // 5. Clicking on canvas forwards pointer_down and pointer_up via WS
    fireEvent.mouseDown(canvas, { clientX: 100, clientY: 50, button: 0 });
    fireEvent.mouseUp(canvas, { clientX: 100, clientY: 50, button: 0 });
    expect(
      ws.sent.some(
        (m) =>
          m.type === "input" &&
          (m.event as Record<string, unknown>)?.type === "pointer_down",
      ),
    ).toBe(true);
    expect(
      ws.sent.some(
        (m) =>
          m.type === "input" &&
          (m.event as Record<string, unknown>)?.type === "pointer_up",
      ),
    ).toBe(true);

    // 6. Pause, Screenshot, Console Drawer, and Stop controls
    await user.click(screen.getByTestId("unity-live-pause-btn"));
    await waitFor(() =>
      expect(controlBodies.some((c) => c.action === "pause")).toBe(true),
    );

    await user.click(screen.getByTestId("unity-live-screenshot-btn"));
    await waitFor(() => expect(screenshotCalls).toBe(1));
    expect(screen.getByTestId("unity-live-stage")).toHaveTextContent("shot-1.jpg");

    await user.click(screen.getByTestId("unity-live-console-toggle"));
    const drawer = await screen.findByTestId("unity-live-console-drawer");
    expect(drawer).toHaveTextContent("Low battery shader");

    await user.click(screen.getByTestId("unity-live-stop-btn"));
    await waitFor(() => expect(stopCalls).toBe(1));

    // 7. Switch back to WebGL Sandbox mode cleanly
    await user.click(screen.getByTestId("unity-mode-webgl"));
    expect(await screen.findByTestId("unity-preview-iframe")).toBeInTheDocument();
  });
});
