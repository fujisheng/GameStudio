import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_STUDIO_PLUGIN_MANIFESTS,
  UNITY_GAME_PREVIEW_PLUGIN_ID,
  UNITY_LIVE_CODEC_ID_H264,
  UNITY_LIVE_CODEC_ID_JPEG,
  UNITY_LIVE_FRAME_FLAG_KEYFRAME,
  UNITY_LIVE_FRAME_FLAG_SPS_PPS,
  UNITY_LIVE_FRAME_HEADER_BYTES,
  UNITY_LIVE_FRAME_MAGIC,
  UNITY_LIVE_WS_PATH,
  type Project,
  type StudioPluginRecord,
  type UnityLiveStatus,
  type UnityPreviewStatusResponse,
} from "@gamestudio/protocol";
import { ProjectPreviewView } from "../src/components/ProjectPreviewView";
import { resolveUnityLiveWsUrl } from "../src/lib/api";
import { resolveCustomWsUrl } from "../src/lib/runtime";
import { computeNormalizedFrameCoords } from "../src/lib/plugins/builtin/unity-live-viewport";
import { selectStudioOption } from "./helpers/select-helper";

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
    this.onmessage?.(
      new MessageEvent("message", { data: JSON.stringify(payload) }),
    );
  }

  emitBinaryFrame(buffer: ArrayBuffer) {
    this.onmessage?.(new MessageEvent("message", { data: buffer }));
  }
}

function makePreviewStatus(project: Project): UnityPreviewStatusResponse {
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
      scenes: ["Assets/Scenes/Main.unity", "Assets/Scenes/Level2.unity"],
      configuredBuildPath: "artifacts/builds/webgl",
      discoveredEditors: [
        {
          version: "6000.3.22f1",
          editorPath:
            "/Applications/Unity/Hub/Editor/6000.3.22f1/Unity.app/Contents/MacOS/Unity",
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
}

function makeBaseLiveStatus(
  projectId: string,
  overrides?: Partial<UnityLiveStatus>,
): UnityLiveStatus {
  return {
    projectId,
    state: "idle",
    carrier: null,
    codec: "jpeg",
    supportedCodecs: ["jpeg", "h264"],
    fps: 0,
    targetFps: 60,
    quality: 75,
    width: 1280,
    height: 720,
    sceneName: "Main",
    isPlaying: false,
    isPaused: false,
    subscribers: 1,
    bridgeConnected: false,
    editorRunning: true,
    standalonePlayerReady: true,
    standalonePlayerPath: null,
    bridgeInstalled: true,
    lastFrameAt: null,
    error: null,
    buildLogTail: [],
    ...overrides,
  };
}

function makeGsufH264Keyframe(width = 1280, height = 720): ArrayBuffer {
  // Annex-B SPS (Baseline 42E01F) + PPS + minimal IDR slice
  const payload = new Uint8Array([
    0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0xe0, 0x1f, 0x8c, 0x8d,
    0x00, 0x00, 0x00, 0x01, 0x68, 0xce, 0x38, 0x80,
    0x00, 0x00, 0x00, 0x01, 0x65, 0x88, 0x84, 0x00,
  ]);
  const buf = new ArrayBuffer(UNITY_LIVE_FRAME_HEADER_BYTES + payload.byteLength);
  const view = new DataView(buf);
  view.setUint32(0, UNITY_LIVE_FRAME_MAGIC, false);
  view.setUint8(4, 1);
  view.setUint8(5, UNITY_LIVE_CODEC_ID_H264);
  view.setUint16(6, width, false);
  view.setUint16(8, height, false);
  view.setUint16(
    10,
    UNITY_LIVE_FRAME_FLAG_KEYFRAME | UNITY_LIVE_FRAME_FLAG_SPS_PPS,
    false,
  );
  view.setUint32(12, payload.byteLength, false);
  new Uint8Array(buf, UNITY_LIVE_FRAME_HEADER_BYTES).set(payload);
  return buf;
}

function makeGsufJpegFrame(width = 640, height = 360): ArrayBuffer {
  const payload = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  const buf = new ArrayBuffer(UNITY_LIVE_FRAME_HEADER_BYTES + payload.byteLength);
  const view = new DataView(buf);
  view.setUint32(0, UNITY_LIVE_FRAME_MAGIC, false);
  view.setUint8(4, 1);
  view.setUint8(5, UNITY_LIVE_CODEC_ID_JPEG);
  view.setUint16(6, width, false);
  view.setUint16(8, height, false);
  view.setUint16(10, UNITY_LIVE_FRAME_FLAG_KEYFRAME, false);
  view.setUint32(12, payload.byteLength, false);
  new Uint8Array(buf, UNITY_LIVE_FRAME_HEADER_BYTES).set(payload);
  return buf;
}

describe("Unity Dual-Mode Preview UI (Live Native Stream + WebGL Sandbox)", () => {
  afterEach(() => {
    MockLiveWebSocket.instances = [];
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    delete (window as unknown as Record<string, unknown>).__TAURI__;
    window.localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("auto-starts hidden standalone_player on open with zero Editor prompts, renders WS frame/console, forwards pointer input, controls, captures screenshot, and switches to WebGL", async () => {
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
        defaultScreenWidth: 1080,
        defaultScreenHeight: 1920,
        defaultOrientation: "portrait",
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
      width: 540,
      height: 960,
      sceneName: null,
      isPlaying: false,
      isPaused: false,
      subscribers: 1,
      bridgeConnected: false,
      editorRunning: true,
      standalonePlayerReady: true,
      standalonePlayerPath: "/tmp/GameStudioPreviewPlayer.app",
      standaloneBuildStale: false,
      standaloneBuildStaleReason: null,
      bridgeInstalled: true,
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
          carrier: (body.carrier as UnityLiveStatus["carrier"]) ?? "standalone_player",
          width: (body.width as number) ?? 540,
          height: (body.height as number) ?? 960,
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
          width: 540,
          height: 960,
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

    // 1. Default mode stays idle until explicit click on 开始预览, auto-applies ProjectSettings portrait 9:16, zero Editor prompts
    const stage = await screen.findByTestId("unity-live-stage");
    expect(screen.getByTestId("unity-mode-editor-play")).toHaveAttribute("data-active", "true");
    expect(screen.getByTestId("unity-mode-packaged")).toHaveAttribute("data-active", "false");
    expect(container.querySelectorAll("select")).toHaveLength(0);
    expect(startBodies).toHaveLength(0);
    expect(await screen.findByTestId("preview-idle-start-screen")).toBeInTheDocument();
    expect(screen.getByTestId("preview-start-card")).toBeInTheDocument();
    await user.click(screen.getByTestId("unity-live-start-btn"));
    await waitFor(() => expect(startBodies).toHaveLength(1));
    expect(startBodies[0]?.carrier).toBe("editor_attach");
    expect(startBodies[0]?.launchEditor).toBe(true);
    expect(startBodies[0]?.autoEnterPlay).toBe(true);
    expect(startBodies[0]?.width).toBe(1080);
    expect(startBodies[0]?.height).toBe(1920);
    expect(startBodies[0]?.streamWidth).toBe(1080);
    expect(startBodies[0]?.streamHeight).toBe(1920);
    expect(screen.queryByTestId("unity-live-carrier-editor")).toBeNull();
    expect(stage).not.toHaveTextContent("启动 Unity Editor");
    expect(stage).not.toHaveTextContent("附着运行中 Editor");
    expect(await screen.findByTestId("preview-device-dropdown-trigger")).toHaveTextContent(
      "经典 16:9 · 1080×1920",
    );

    await waitFor(() => {
      expect(MockLiveWebSocket.instances.length).toBeGreaterThanOrEqual(1);
    });
    const ws = MockLiveWebSocket.instances[MockLiveWebSocket.instances.length - 1]!;
    expect(ws.url).toContain(UNITY_LIVE_WS_PATH);
    expect(ws.url).toContain(`projectId=${project.id}`);

    // 2. Simulate live bridge streaming state + video frame + console log via WS
    const streamingStatus: UnityLiveStatus = {
      ...liveStatus,
      state: "streaming",
      carrier: "standalone_player",
      bridgeConnected: true,
      isPlaying: true,
      isPaused: false,
      sceneName: "Main",
      fps: 24,
      width: 540,
      height: 960,
    };
    act(() => {
      ws.emitServerMessage({ type: "state", status: streamingStatus });
      ws.emitServerMessage({
        type: "frame",
        codec: "jpeg",
        width: 540,
        height: 960,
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
    });

    const canvas = await screen.findByTestId("unity-live-canvas");
    expect(container.querySelectorAll("select")).toHaveLength(0);

    // 3. Clicking on canvas forwards pointer_down and pointer_up via WS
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

    // 4. Pause, Screenshot, Console Drawer (includes FPS/resolution meta), and Stop controls
    await user.click(screen.getByTestId("preview-overflow-menu-trigger"));
    await user.click(await screen.findByTestId("unity-live-pause-btn"));
    await waitFor(() =>
      expect(controlBodies.some((c) => c.action === "pause")).toBe(true),
    );

    await user.click(await screen.findByTestId("unity-live-screenshot-btn"));
    await waitFor(() => expect(screenshotCalls).toBe(1));
    expect(screen.getByTestId("unity-live-stage")).toHaveTextContent("shot-1.jpg");

    await user.click(screen.getByTestId("unity-live-console-toggle"));
    const drawer = await screen.findByTestId("unity-live-console-drawer");
    expect(drawer).toHaveTextContent("Low battery shader");
    expect(within(drawer).getByTestId("unity-live-resolution-meta")).toHaveTextContent("24 FPS");

    await user.click(screen.getByTestId("preview-overflow-menu-trigger"));
    await user.click(await screen.findByTestId("unity-live-stop-btn"));
    await waitFor(() => expect(stopCalls).toBe(1));
    expect(await screen.findByTestId("unity-live-stopped-card")).toBeInTheDocument();

    // 5. Switch back to WebGL mode -> requires explicit click before mounting iframe
    await user.click(screen.getByTestId("unity-mode-webgl"));
    expect(screen.queryByTestId("unity-preview-iframe")).toBeNull();
    await user.click(await screen.findByTestId("preview-start-btn"));
    expect(await screen.findByTestId("unity-preview-iframe")).toBeInTheDocument();
  });

  it("opens binary WS with binaryFrames=1, renders WebCodecs hw_h264 badge and frame, and switches transport via StudioSelect", async () => {
    const project = makeUnityProject();
    vi.stubGlobal("WebSocket", MockLiveWebSocket as unknown as typeof WebSocket);

    const decodedChunks: unknown[] = [];
    const configuredConfigs: unknown[] = [];
    let closedDecoderCount = 0;
    class MockVideoDecoder {
      state = "unconfigured";
      constructor(_init: { output: (frame: unknown) => void; error: (err: unknown) => void }) {}
      configure(cfg: unknown) {
        this.state = "configured";
        configuredConfigs.push(cfg);
      }
      decode(chunk: unknown) {
        decodedChunks.push(chunk);
      }
      reset() {
        this.state = "unconfigured";
      }
      close() {
        if (this.state !== "closed") {
          closedDecoderCount += 1;
        }
        this.state = "closed";
      }
    }
    class MockEncodedVideoChunk {
      constructor(public readonly init: unknown) {}
    }
    vi.stubGlobal("VideoDecoder", MockVideoDecoder);
    vi.stubGlobal("EncodedVideoChunk", MockEncodedVideoChunk);

    const drawImageSpy = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: drawImageSpy,
    } as unknown as CanvasRenderingContext2D);
    let resolveBitmap!: (bitmap: { width: number; height: number; close: () => void }) => void;
    const staleBitmapClose = vi.fn();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(
        () =>
          new Promise<{ width: number; height: number; close: () => void }>(
            (resolve) => {
              resolveBitmap = resolve;
            },
          ),
      ),
    );

    const streamingStatus = makeBaseLiveStatus(project.id, {
      state: "streaming",
      carrier: "standalone_player",
      codec: "h264",
      fps: 60,
      bridgeConnected: true,
      isPlaying: true,
      transport: "hw_h264",
      captureMode: "hw_h264",
      hwEncoderAvailable: true,
    });
    const previewStatus = makePreviewStatus(project);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/plugins/unity-preview/live/status") && method === "GET") {
        return createJsonRes(streamingStatus);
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

    await screen.findByTestId("unity-live-stage");
    await waitFor(() => expect(MockLiveWebSocket.instances.length).toBeGreaterThanOrEqual(1));
    const ws = MockLiveWebSocket.instances[MockLiveWebSocket.instances.length - 1]!;
    expect(ws.binaryType).toBe("arraybuffer");
    expect(ws.url).toContain("binaryFrames=1");
    expect(ws.url).toContain("supportsWebCodecs=1");

    act(() => {
      ws.emitServerMessage({ type: "state", status: streamingStatus });
      ws.emitServerMessage({
        type: "subscriber_state",
        effectiveTransport: "hw_h264",
        captureMode: "hw_h264",
      });
    });

    expect(await screen.findByTestId("unity-live-canvas")).toBeInTheDocument();
    await user.click(screen.getByTestId("preview-overflow-menu-trigger"));
    expect(await screen.findByTestId("unity-live-transport-badge")).toHaveTextContent(
      "硬件编码 H.264",
    );
    expect(container.querySelectorAll("select")).toHaveLength(0);

    act(() => {
      ws.emitBinaryFrame(makeGsufH264Keyframe(1280, 720));
    });
    await waitFor(() => expect(configuredConfigs.length).toBe(1));
    expect(decodedChunks.length).toBe(1);

    const transportTrigger = screen.getByTestId("unity-live-transport-select");
    await selectStudioOption(user, transportTrigger, "mjpeg_binary");
    expect(
      ws.sent.some(
        (m) => m.type === "set_transport" && m.transport === "mjpeg_binary",
      ),
    ).toBe(true);
    expect(container.querySelectorAll("select")).toHaveLength(0);

    // Toggling hw_h264 -> mjpeg_binary disposes WebCodecs decoder
    act(() => {
      ws.emitServerMessage({
        type: "subscriber_state",
        effectiveTransport: "mjpeg_binary",
        captureMode: "mjpeg_binary",
      });
    });
    await waitFor(() => expect(closedDecoderCount).toBe(1));

    // In-flight JPEG decode arriving before switching back to hw_h264 must be discarded without painting
    act(() => {
      ws.emitBinaryFrame(makeGsufJpegFrame(640, 360));
    });
    act(() => {
      ws.emitServerMessage({
        type: "subscriber_state",
        effectiveTransport: "hw_h264",
        captureMode: "hw_h264",
      });
    });
    await act(async () => {
      resolveBitmap({ width: 640, height: 360, close: staleBitmapClose });
      await Promise.resolve();
    });
    expect(staleBitmapClose).toHaveBeenCalledTimes(1);
    expect(drawImageSpy).not.toHaveBeenCalled();

    // Switching back to hw_h264 creates and configures a fresh WebCodecs decoder
    act(() => {
      ws.emitBinaryFrame(makeGsufH264Keyframe(1280, 720));
    });
    await waitFor(() => expect(configuredConfigs.length).toBe(2));
    expect(decodedChunks.length).toBe(2);
  });

  it("renders plain-HTTP LAN MSE <video> with transparent input overlay forwarding mouse and keyboard events when VideoDecoder is unavailable", async () => {
    const project = makeUnityProject();
    vi.stubGlobal("WebSocket", MockLiveWebSocket as unknown as typeof WebSocket);
    vi.stubGlobal("VideoDecoder", undefined);
    vi.stubGlobal("EncodedVideoChunk", undefined);

    class MockMediaSource {
      static isTypeSupported(mime: string) {
        return mime.includes("avc1.42E01F");
      }
      readyState = "open";
      addEventListener() {}
      removeEventListener() {}
      addSourceBuffer() {
        return {
          mode: "segments",
          updating: false,
          buffered: { length: 0, start: () => 0, end: () => 0 },
          addEventListener() {},
          removeEventListener() {},
          appendBuffer() {},
          remove() {},
        };
      }
      removeSourceBuffer() {}
      endOfStream() {}
    }
    vi.stubGlobal("MediaSource", MockMediaSource);
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(() => "blob:mock-mse"),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });

    try {
      const streamingStatus = makeBaseLiveStatus(project.id, {
        state: "streaming",
        carrier: "standalone_player",
        codec: "h264",
        fps: 60,
        bridgeConnected: true,
        isPlaying: true,
        transport: "hw_h264",
        captureMode: "hw_h264",
        hwEncoderAvailable: true,
      });
      const previewStatus = makePreviewStatus(project);

      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = (init?.method ?? "GET").toUpperCase();
        if (url.includes("/plugins/unity-preview/live/status") && method === "GET") {
          return createJsonRes(streamingStatus);
        }
        if (url.includes("/plugins/unity-preview/status") && method === "GET") {
          return createJsonRes(previewStatus);
        }
        return createJsonRes({});
      });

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

      await screen.findByTestId("unity-live-stage");
      await waitFor(() => expect(MockLiveWebSocket.instances.length).toBeGreaterThanOrEqual(1));
      const ws = MockLiveWebSocket.instances[MockLiveWebSocket.instances.length - 1]!;
      expect(ws.url).toContain("supportsWebCodecs=0");
      expect(ws.url).toContain("supportsMseH264=1");

      act(() => {
        ws.emitServerMessage({ type: "state", status: streamingStatus });
        ws.emitServerMessage({
          type: "subscriber_state",
          effectiveTransport: "hw_h264",
          captureMode: "hw_h264",
        });
      });

      const video = await screen.findByTestId("unity-live-mse-video");
      const overlay = await screen.findByTestId("unity-live-input-overlay");
      expect(video.tagName).toBe("VIDEO");
      expect(container.querySelectorAll("select")).toHaveLength(0);

      fireEvent.mouseDown(overlay, { clientX: 80, clientY: 40, button: 0 });
      fireEvent.mouseUp(overlay, { clientX: 80, clientY: 40, button: 0 });
      fireEvent.keyDown(overlay, { code: "Space", key: " " });
      fireEvent.keyUp(overlay, { code: "Space", key: " " });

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
      expect(
        ws.sent.some(
          (m) =>
            m.type === "input" &&
            (m.event as Record<string, unknown>)?.type === "key_down" &&
            (m.event as Record<string, unknown>)?.code === "Space",
        ),
      ).toBe(true);
      expect(
        ws.sent.some(
          (m) =>
            m.type === "input" &&
            (m.event as Record<string, unknown>)?.type === "key_up" &&
            (m.event as Record<string, unknown>)?.code === "Space",
        ),
      ).toBe(true);
    } finally {
      Object.defineProperty(URL, "createObjectURL", {
        configurable: true,
        writable: true,
        value: origCreateObjectURL,
      });
      Object.defineProperty(URL, "revokeObjectURL", {
        configurable: true,
        writable: true,
        value: origRevokeObjectURL,
      });
    }
  });

  it("attaches local Tauri native_surface, hides on modal dialog mount, restores on removal, and detaches on unmount", async () => {
    const project = makeUnityProject();
    vi.stubGlobal("WebSocket", MockLiveWebSocket as unknown as typeof WebSocket);

    const invokeCalls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
    const mockInvoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      invokeCalls.push({ cmd, args });
      if (cmd === "unity_native_surface_capabilities") {
        return { supported: true, platform: "macos", backend: "iosurface" };
      }
      if (cmd === "unity_native_surface_attach") {
        return {
          ok: true,
          backend: "iosurface",
          generation: 1,
          hotUpdated: false,
          message: null,
        };
      }
      if (cmd === "unity_native_surface_update_rect") {
        return true;
      }
      if (cmd === "unity_native_surface_detach") {
        return true;
      }
      return null;
    });
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      invoke: mockInvoke,
    };

    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      x: 280,
      y: 64,
      left: 280,
      top: 64,
      right: 920,
      bottom: 424,
      width: 640,
      height: 360,
      toJSON: () => ({}),
    });

    const nativeSurfaceInfo = {
      kind: "macos_iosurface" as const,
      surfaceId: 42,
      secondarySurfaceId: 43,
      activeSlot: 0 as const,
      sharedName: null,
      width: 1280,
      height: 720,
      pixelFormat: "bgra8" as const,
      flippedY: true,
      generation: 1,
      pid: 4242,
    };

    const nativeStatus = makeBaseLiveStatus(project.id, {
      state: "streaming",
      carrier: "standalone_player",
      fps: 60,
      bridgeConnected: true,
      isPlaying: true,
      transport: "native_surface",
      captureMode: "native_surface",
      nativePluginLoaded: true,
      nativeSurface: nativeSurfaceInfo,
    });
    const previewStatus = makePreviewStatus(project);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/plugins/unity-preview/live/status") && method === "GET") {
        return createJsonRes(nativeStatus);
      }
      if (url.includes("/plugins/unity-preview/status") && method === "GET") {
        return createJsonRes(previewStatus);
      }
      return createJsonRes({});
    });

    const { unmount } = render(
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

    await screen.findByTestId("unity-live-stage");
    await waitFor(() => expect(MockLiveWebSocket.instances.length).toBeGreaterThanOrEqual(1));
    const ws = MockLiveWebSocket.instances[MockLiveWebSocket.instances.length - 1]!;
    expect(ws.url).toContain("clientKind=desktop_local");

    act(() => {
      ws.emitServerMessage({ type: "state", status: nativeStatus });
      ws.emitServerMessage({
        type: "subscriber_state",
        effectiveTransport: "native_surface",
        captureMode: "native_surface",
      });
    });

    expect(await screen.findByTestId("unity-native-surface-slot")).toBeInTheDocument();
    const nativeSlot = screen.getByTestId("unity-native-surface-slot");
    nativeSlot.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        right: 640,
        bottom: 360,
        width: 640,
        height: 360,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;
    const captureSpy = vi.fn();
    const releaseSpy = vi.fn();
    (nativeSlot as HTMLElement & { setPointerCapture: typeof captureSpy }).setPointerCapture = captureSpy;
    (nativeSlot as HTMLElement & { hasPointerCapture: (id: number) => boolean }).hasPointerCapture = () => true;
    (nativeSlot as HTMLElement & { releasePointerCapture: typeof releaseSpy }).releasePointerCapture = releaseSpy;
    ws.sent = [];
    const dispatchSlotPtr = (
      type: string,
      opts: { pointerId: number; clientX: number; clientY: number; button?: number; buttons?: number },
    ) => {
      const ev = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(ev, opts);
      fireEvent(nativeSlot, ev);
    };
    dispatchSlotPtr("pointerdown", { pointerId: 3, clientX: 160, clientY: 90, button: 0, buttons: 1 });
    dispatchSlotPtr("pointermove", { pointerId: 3, clientX: 320, clientY: 180, buttons: 1 });
    dispatchSlotPtr("pointerup", { pointerId: 3, clientX: 480, clientY: 270, button: 0, buttons: 0 });
    expect(captureSpy).toHaveBeenCalledWith(3);
    expect(releaseSpy).toHaveBeenCalledWith(3);
    const slotInputs = ws.sent
      .filter((m) => m.type === "input")
      .map((m) => m.event as Record<string, unknown>);
    expect(slotInputs.map((e) => e.type)).toEqual([
      "focus_change",
      "pointer_down",
      "pointer_move",
      "pointer_move",
      "pointer_up",
    ]);
    expect(slotInputs[0]).toMatchObject({ type: "focus_change", focused: true });
    expect(slotInputs[1]).toMatchObject({ type: "pointer_down", x: 0.25, y: 0.25, button: 0 });
    expect(slotInputs[2]).toMatchObject({ type: "pointer_move", x: 0.5, y: 0.5, buttons: 1 });
    expect(slotInputs[3]).toMatchObject({ type: "pointer_move", x: 0.75, y: 0.75, buttons: 1 });
    expect(slotInputs[4]).toMatchObject({ type: "pointer_up", x: 0.75, y: 0.75, button: 0 });
    await waitFor(() =>
      expect(invokeCalls.some((c) => c.cmd === "unity_native_surface_attach")).toBe(
        true,
      ),
    );
    const attachCall = invokeCalls.find((c) => c.cmd === "unity_native_surface_attach")!;
    expect(attachCall.args).toMatchObject({
      params: {
        surface: nativeSurfaceInfo,
        rect: { width: 640, height: 360, visible: true },
      },
    });

    // Mount modal dialog -> hides native overlay
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.appendChild(dialog);
    await waitFor(() => {
      const updates = invokeCalls.filter(
        (c) => c.cmd === "unity_native_surface_update_rect",
      );
      expect(updates.length).toBeGreaterThanOrEqual(1);
      expect((updates[updates.length - 1]!.args as { rect: { visible: boolean } }).rect.visible).toBe(
        false,
      );
    });

    // Remove modal dialog -> restores native overlay
    dialog.remove();
    await waitFor(() => {
      const updates = invokeCalls.filter(
        (c) => c.cmd === "unity_native_surface_update_rect",
      );
      expect(updates.length).toBeGreaterThanOrEqual(2);
      expect((updates[updates.length - 1]!.args as { rect: { visible: boolean } }).rect.visible).toBe(
        true,
      );
    });

    // Unmount -> detaches native surface
    unmount();
    await waitFor(() =>
      expect(invokeCalls.some((c) => c.cmd === "unity_native_surface_detach")).toBe(
        true,
      ),
    );
  });

  it("does not duplicate in-flight or failed native_surface attaches on repeated WS state messages, and hot-updates when activeSlot/generation changes", async () => {
    const project = makeUnityProject();
    vi.stubGlobal("WebSocket", MockLiveWebSocket as unknown as typeof WebSocket);

    let attachCallCount = 0;
    const attachResolvers: Array<
      (val: {
        ok: boolean;
        backend: string;
        generation: number;
        hotUpdated: boolean;
        message: string | null;
      }) => void
    > = [];
    const mockInvoke = vi.fn(async (cmd: string) => {
      if (cmd === "unity_native_surface_capabilities") {
        return { supported: true, platform: "macos", backend: "iosurface" };
      }
      if (cmd === "unity_native_surface_attach") {
        attachCallCount += 1;
        return await new Promise((resolve) => {
          attachResolvers.push(resolve);
        });
      }
      if (cmd === "unity_native_surface_update_rect") {
        return true;
      }
      if (cmd === "unity_native_surface_detach") {
        return true;
      }
      return null;
    });
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      invoke: mockInvoke,
    };

    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      x: 280,
      y: 64,
      left: 280,
      top: 64,
      right: 920,
      bottom: 424,
      width: 640,
      height: 360,
      toJSON: () => ({}),
    });

    const baseSurface = {
      kind: "macos_iosurface" as const,
      surfaceId: 42,
      secondarySurfaceId: 43,
      activeSlot: 0 as 0 | 1,
      sharedName: null,
      width: 1280,
      height: 720,
      pixelFormat: "bgra8" as const,
      flippedY: true,
      generation: 1,
      pid: 4242,
    };

    const makeNativeStatus = (surface: typeof baseSurface, fps = 60) =>
      makeBaseLiveStatus(project.id, {
        state: "streaming",
        carrier: "standalone_player",
        fps,
        bridgeConnected: true,
        isPlaying: true,
        transport: "native_surface",
        captureMode: "native_surface",
        nativePluginLoaded: true,
        nativeSurface: surface,
      });

    const previewStatus = makePreviewStatus(project);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/plugins/unity-preview/live/status") && method === "GET") {
        return createJsonRes(makeNativeStatus({ ...baseSurface }));
      }
      if (url.includes("/plugins/unity-preview/status") && method === "GET") {
        return createJsonRes(previewStatus);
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
        onOpenPluginStore={vi.fn()}
      />,
    );

    await screen.findByTestId("unity-live-stage");
    await waitFor(() => expect(MockLiveWebSocket.instances.length).toBeGreaterThanOrEqual(1));
    const ws = MockLiveWebSocket.instances[MockLiveWebSocket.instances.length - 1]!;

    act(() => {
      ws.emitServerMessage({ type: "state", status: makeNativeStatus({ ...baseSurface }) });
      ws.emitServerMessage({
        type: "subscriber_state",
        effectiveTransport: "native_surface",
        captureMode: "native_surface",
      });
    });

    await waitFor(() => expect(attachCallCount).toBe(1));

    // Repeated WS state frames while attach is still in-flight must NOT re-invoke attach
    act(() => {
      ws.emitServerMessage({ type: "state", status: makeNativeStatus({ ...baseSurface }, 59) });
      ws.emitServerMessage({ type: "state", status: makeNativeStatus({ ...baseSurface }, 60) });
    });
    expect(attachCallCount).toBe(1);

    // Resolve first attach as failure -> repeated WS state frames with same surfaceKey must NOT retry-storm
    await act(async () => {
      attachResolvers[0]!({
        ok: false,
        backend: "none",
        generation: 1,
        hotUpdated: false,
        message: "surface unavailable",
      });
      await Promise.resolve();
    });
    expect(await screen.findByText("surface unavailable")).toBeInTheDocument();

    act(() => {
      ws.emitServerMessage({ type: "state", status: makeNativeStatus({ ...baseSurface }, 58) });
      ws.emitServerMessage({ type: "state", status: makeNativeStatus({ ...baseSurface }, 57) });
    });
    expect(attachCallCount).toBe(1);

    // Real surfaceKey change (activeSlot + generation) MUST hot-update via attach
    act(() => {
      ws.emitServerMessage({
        type: "state",
        status: makeNativeStatus({ ...baseSurface, activeSlot: 1 as const, generation: 2 }),
      });
    });
    await waitFor(() => expect(attachCallCount).toBe(2));
    await act(async () => {
      attachResolvers[1]!({
        ok: true,
        backend: "iosurface",
        generation: 2,
        hotUpdated: true,
        message: null,
      });
      await Promise.resolve();
    });
  });

  it("re-attaches native_surface when updateUnityNativeSurfaceRect returns false on restore (visible: true)", async () => {
    const project = makeUnityProject();
    vi.stubGlobal("WebSocket", MockLiveWebSocket as unknown as typeof WebSocket);

    let attachCount = 0;
    let failNextVisibleUpdate = false;
    const updateCalls: Array<{ visible: boolean }> = [];
    const mockInvoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "unity_native_surface_capabilities") {
        return { supported: true, platform: "macos", backend: "iosurface" };
      }
      if (cmd === "unity_native_surface_attach") {
        attachCount += 1;
        return {
          ok: true,
          backend: "iosurface",
          generation: 1,
          hotUpdated: false,
          message: null,
        };
      }
      if (cmd === "unity_native_surface_update_rect") {
        const rect = (args as { rect: { visible: boolean } }).rect;
        updateCalls.push({ visible: rect.visible });
        if (rect.visible && failNextVisibleUpdate) {
          failNextVisibleUpdate = false;
          return false;
        }
        return true;
      }
      if (cmd === "unity_native_surface_detach") {
        return true;
      }
      return null;
    });
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      invoke: mockInvoke,
    };

    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      x: 280,
      y: 64,
      left: 280,
      top: 64,
      right: 920,
      bottom: 424,
      width: 640,
      height: 360,
      toJSON: () => ({}),
    });

    const nativeSurfaceInfo = {
      kind: "macos_iosurface" as const,
      surfaceId: 77,
      secondarySurfaceId: 78,
      activeSlot: 0 as const,
      sharedName: null,
      width: 1280,
      height: 720,
      pixelFormat: "bgra8" as const,
      flippedY: false,
      generation: 1,
      pid: 7777,
    };

    const nativeStatus = makeBaseLiveStatus(project.id, {
      state: "streaming",
      carrier: "standalone_player",
      fps: 60,
      bridgeConnected: true,
      isPlaying: true,
      transport: "native_surface",
      captureMode: "native_surface",
      nativePluginLoaded: true,
      nativeSurface: nativeSurfaceInfo,
    });
    const previewStatus = makePreviewStatus(project);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/plugins/unity-preview/live/status") && method === "GET") {
        return createJsonRes(nativeStatus);
      }
      if (url.includes("/plugins/unity-preview/status") && method === "GET") {
        return createJsonRes(previewStatus);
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
        onOpenPluginStore={vi.fn()}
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

    await waitFor(() => expect(attachCount).toBe(1));

    // Simulate hide (modal overlay) followed by Rust host returning false on restore (tray-hide / minimize detach)
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.appendChild(dialog);
    await waitFor(() => expect(updateCalls.some((u) => !u.visible)).toBe(true));

    failNextVisibleUpdate = true;
    dialog.remove();

    await waitFor(() => expect(updateCalls.some((u) => u.visible)).toBe(true));
    await waitFor(() => expect(attachCount).toBe(2));
  });

  it("appends Tauri Bearer token and relayToken with & when WS path already contains query params (no double ?)", async () => {
    const project = makeUnityProject();
    vi.stubGlobal("WebSocket", MockLiveWebSocket as unknown as typeof WebSocket);

    const mockInvoke = vi.fn(async (cmd: string) => {
      if (cmd === "unity_native_surface_capabilities") {
        return { supported: true, platform: "macos", backend: "iosurface" };
      }
      return null;
    });
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      invoke: mockInvoke,
    };
    window.localStorage.setItem("gamestudio_app_token", "test-tok");

    const liveUrl = resolveUnityLiveWsUrl(project.id);
    expect((liveUrl.match(/\?/g) ?? []).length).toBe(1);
    const parsedLive = new URL(liveUrl);
    expect(parsedLive.searchParams.get("projectId")).toBe(project.id);
    expect(parsedLive.searchParams.get("token")).toBe("test-tok");

    window.localStorage.setItem("gamestudio_relay_token", "relay-tok");
    const relayUrl = resolveCustomWsUrl(
      `${UNITY_LIVE_WS_PATH}?projectId=${encodeURIComponent(project.id)}`,
    );
    expect((relayUrl.match(/\?/g) ?? []).length).toBe(1);
    const parsedRelay = new URL(relayUrl);
    expect(parsedRelay.searchParams.get("projectId")).toBe(project.id);
    expect(parsedRelay.searchParams.get("token")).toBe("test-tok");
    expect(parsedRelay.searchParams.get("relayToken")).toBe("relay-tok");
    window.localStorage.removeItem("gamestudio_relay_token");

    const previewStatus = makePreviewStatus(project);
    const liveStatus = makeBaseLiveStatus(project.id);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/plugins/unity-preview/live/status") && method === "GET") {
        return createJsonRes(liveStatus);
      }
      if (url.includes("/plugins/unity-preview/status") && method === "GET") {
        return createJsonRes(previewStatus);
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
        onOpenPluginStore={vi.fn()}
      />,
    );

    await waitFor(() =>
      expect(MockLiveWebSocket.instances.length).toBeGreaterThanOrEqual(1),
    );
    const ws = MockLiveWebSocket.instances[MockLiveWebSocket.instances.length - 1]!;
    expect((ws.url.match(/\?/g) ?? []).length).toBe(1);
    const parsedWs = new URL(ws.url);
    expect(parsedWs.searchParams.get("projectId")).toBe(project.id);
    expect(parsedWs.searchParams.get("token")).toBe("test-tok");
    expect(parsedWs.searchParams.get("clientKind")).toBe("desktop_local");
  });

  it("defaults Unity preview to live mode, respects explicit defaultPreviewMode config, and allows switching between live and webgl", async () => {
    const project = makeUnityProject();
    vi.stubGlobal("WebSocket", MockLiveWebSocket as unknown as typeof WebSocket);

    const previewStatus = makePreviewStatus(project);
    const liveStatus = makeBaseLiveStatus(project.id);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/plugins/unity-preview/live/status") && method === "GET") {
        return createJsonRes(liveStatus);
      }
      if (url.includes("/plugins/unity-preview/status") && method === "GET") {
        return createJsonRes(previewStatus);
      }
      return createJsonRes({});
    });

    const user = userEvent.setup();
    const withConfig = (config: Record<string, unknown>): StudioPluginRecord[] =>
      makeBuiltinRecords().map((rec) =>
        rec.manifest.id === UNITY_GAME_PREVIEW_PLUGIN_ID
          ? { ...rec, config }
          : rec,
      );

    // Case 1: no defaultPreviewMode -> defaults to live, can switch to webgl
    const view1 = render(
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
    expect(await screen.findByTestId("unity-live-stage")).toBeInTheDocument();
    expect(screen.getByTestId("unity-mode-editor-play")).toHaveAttribute("data-active", "true");
    await user.click(screen.getByTestId("unity-mode-webgl"));
    expect(screen.queryByTestId("unity-preview-iframe")).toBeNull();
    await user.click(await screen.findByTestId("preview-start-btn"));
    expect(await screen.findByTestId("unity-preview-iframe")).toBeInTheDocument();
    view1.unmount();

    // Case 2: defaultPreviewMode: "auto" -> defaults to live
    const view2 = render(
      <ProjectPreviewView
        project={project}
        dispatchState={null}
        loading={false}
        onRefresh={vi.fn()}
        onOpenReport={vi.fn()}
        onBackToChat={vi.fn()}
        studioPlugins={withConfig({ defaultPreviewMode: "auto" })}
        onOpenPluginStore={vi.fn()}
      />,
    );
    expect(await screen.findByTestId("unity-live-stage")).toBeInTheDocument();
    view2.unmount();

    // Case 3: defaultPreviewMode: "webgl" -> opens webgl, can switch to Unity Play 模式
    const view3 = render(
      <ProjectPreviewView
        project={project}
        dispatchState={null}
        loading={false}
        onRefresh={vi.fn()}
        onOpenReport={vi.fn()}
        onBackToChat={vi.fn()}
        studioPlugins={withConfig({ defaultPreviewMode: "webgl" })}
        onOpenPluginStore={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("unity-preview-iframe")).toBeNull();
    await user.click(await screen.findByTestId("preview-start-btn"));
    expect(await screen.findByTestId("unity-preview-iframe")).toBeInTheDocument();
    await user.click(screen.getByTestId("unity-mode-editor-play"));
    expect(await screen.findByTestId("unity-live-stage")).toBeInTheDocument();
    view3.unmount();

    // Case 4: defaultPreviewMode: "live" -> opens live
    const view4 = render(
      <ProjectPreviewView
        project={project}
        dispatchState={null}
        loading={false}
        onRefresh={vi.fn()}
        onOpenReport={vi.fn()}
        onBackToChat={vi.fn()}
        studioPlugins={withConfig({ defaultPreviewMode: "live" })}
        onOpenPluginStore={vi.fn()}
      />,
    );
    expect(await screen.findByTestId("unity-live-stage")).toBeInTheDocument();
    view4.unmount();
  });

  it("captures pointer, preserves held buttons across drag moves, flushes final drag position before pointer_up, and suppresses mouse duplicates", async () => {
    const project = makeUnityProject();
    vi.stubGlobal("WebSocket", MockLiveWebSocket as unknown as typeof WebSocket);

    const streamingStatus = makeBaseLiveStatus(project.id, {
      state: "streaming",
      carrier: "standalone_player",
      codec: "jpeg",
      fps: 30,
      width: 200,
      height: 100,
      bridgeConnected: true,
      isPlaying: true,
      transport: "mjpeg_binary",
      captureMode: "mjpeg_binary",
    });
    const previewStatus = makePreviewStatus(project);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/plugins/unity-preview/live/status") && method === "GET") {
        return createJsonRes(streamingStatus);
      }
      if (url.includes("/plugins/unity-preview/status") && method === "GET") {
        return createJsonRes(previewStatus);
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
        onOpenPluginStore={vi.fn()}
      />,
    );

    const canvas = await screen.findByTestId("unity-live-canvas");
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 200,
      height: 100,
      right: 200,
      bottom: 100,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const captureSpy = vi.fn();
    const releaseSpy = vi.fn();
    (canvas as HTMLElement & { setPointerCapture: typeof captureSpy }).setPointerCapture = captureSpy;
    (canvas as HTMLElement & { hasPointerCapture: (id: number) => boolean }).hasPointerCapture = () => true;
    (canvas as HTMLElement & { releasePointerCapture: typeof releaseSpy }).releasePointerCapture = releaseSpy;

    await waitFor(() => expect(MockLiveWebSocket.instances.length).toBeGreaterThanOrEqual(1));
    const ws = MockLiveWebSocket.instances[MockLiveWebSocket.instances.length - 1]!;
    ws.emitServerMessage({ type: "state", status: streamingStatus });
    ws.sent = [];

    // Full drag via PointerEvents (including a move with buttons=0 fallback inferred from active pointerId,
    // and an immediate final drag coordinate flushed right before pointer_up)
    // In jsdom, PointerEvent constructor is absent so fireEvent.pointerDown builds a generic Event
    // without pointerId unless explicitly defined. Dispatch real-shaped pointer events.
    const dispatchPtr = (
      type: string,
      opts: { pointerId: number; clientX: number; clientY: number; button?: number; buttons?: number },
    ) => {
      const ev = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(ev, opts);
      fireEvent(canvas, ev);
    };
    dispatchPtr("pointerdown", { pointerId: 7, clientX: 40, clientY: 20, button: 0, buttons: 1 });
    // Simulated duplicate mouseDown after pointerDown must be ignored
    fireEvent.mouseDown(canvas, { clientX: 40, clientY: 20, button: 0, buttons: 1 });
    dispatchPtr("pointermove", { pointerId: 7, clientX: 100, clientY: 50, buttons: 0 });
    dispatchPtr("pointermove", { pointerId: 7, clientX: 140, clientY: 70, buttons: 1 });
    dispatchPtr("pointerup", { pointerId: 7, clientX: 160, clientY: 80, button: 0, buttons: 0 });

    expect(captureSpy).toHaveBeenCalledWith(7);
    expect(releaseSpy).toHaveBeenCalledWith(7);

    const inputs = ws.sent
      .filter((m) => m.type === "input")
      .map((m) => m.event as Record<string, unknown>);
    expect(inputs.map((e) => e.type)).toEqual([
      "focus_change",
      "pointer_down",
      "pointer_move",
      "pointer_move",
      "pointer_up",
    ]);
    expect(inputs[0]).toMatchObject({ type: "focus_change", focused: true });
    expect(inputs[1]).toMatchObject({ type: "pointer_down", x: 0.2, y: 0.2, button: 0 });
    expect(inputs[2]).toMatchObject({ type: "pointer_move", x: 0.5, y: 0.5, buttons: 1 });
    expect(inputs[3]).toMatchObject({ type: "pointer_move", x: 0.8, y: 0.8, buttons: 1 });
    expect(inputs[4]).toMatchObject({ type: "pointer_up", x: 0.8, y: 0.8, button: 0 });
    expect(canvas).toHaveClass("select-none", "touch-none");
  });

  it("shows non-blocking stale rebuild pill while streaming, hides Editor attach in overflow menu, switches aspect presets via set_resolution, and maps letterboxed coordinates accurately", async () => {
    const project = makeUnityProject();
    vi.stubGlobal("WebSocket", MockLiveWebSocket as unknown as typeof WebSocket);

    const previewStatus = makePreviewStatus(project);
    const streamingStatus = makeBaseLiveStatus(project.id, {
      state: "streaming",
      carrier: "standalone_player",
      bridgeConnected: true,
      isPlaying: true,
      editorRunning: false,
      standalonePlayerReady: true,
      standaloneBuildStale: true,
      standaloneBuildStaleReason: "工程资源或脚本已更新",
      width: 1280,
      height: 720,
    });
    const startBodies: Array<Record<string, unknown>> = [];
    const controlBodies: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/plugins/unity-preview/live/status") && method === "GET") {
        return createJsonRes(streamingStatus);
      }
      if (url.includes("/plugins/unity-preview/live/start") && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        startBodies.push(body);
        return createJsonRes({
          ...streamingStatus,
          state: body.rebuildPlayer ? "building_player" : "starting",
          carrier: (body.carrier as UnityLiveStatus["carrier"]) ?? "standalone_player",
          bridgeConnected: false,
        });
      }
      if (url.includes("/plugins/unity-preview/live/control") && method === "POST") {
        controlBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return createJsonRes({ sent: true });
      }
      if (url.includes("/plugins/unity-preview/status") && method === "GET") {
        return createJsonRes(previewStatus);
      }
      return createJsonRes({});
    });

    const user = userEvent.setup();
    render(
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

    // 1. Switch to 真机包预览 -> reconnects to already-running standalone_player session without starting a new one
    await user.click(await screen.findByTestId("unity-mode-packaged"));
    expect(startBodies).toHaveLength(0);
    const ws = MockLiveWebSocket.instances[MockLiveWebSocket.instances.length - 1]!;
    act(() => {
      ws.emitServerMessage({ type: "state", status: streamingStatus });
    });
    const stalePill = await screen.findByTestId("unity-live-stale-rebuild-btn");
    expect(stalePill).toHaveTextContent("工程已更新 · 重新构建");
    expect(screen.queryByTestId("unity-live-carrier-editor")).toBeNull();
    expect(screen.getByTestId("unity-live-stage")).not.toHaveTextContent("启动 Unity Editor");

    // 2. Open grouped device dropdown -> verify groups & real high-res presets & select iPhone 16 Pro (Dynamic Island)
    await user.click(await screen.findByTestId("preview-device-dropdown-trigger"));
    const menu = await screen.findByTestId("preview-device-dropdown-menu");
    expect(menu).toHaveTextContent("桌面显示器");
    expect(menu).toHaveTextContent("平板");
    expect(menu).toHaveTextContent("手机（含超宽/异形屏）");
    expect(menu).toHaveTextContent("1206×2622");
    expect(menu).toHaveTextContent("1320×2868");
    expect(menu).toHaveTextContent("1644×3840");
    expect(menu).toHaveTextContent("2064×2752");
    expect(menu).toHaveTextContent("5120×1440");
    await user.click(screen.getByTestId("preview-device-option-phone-iphone-16-pro"));
    expect(screen.getByTestId("preview-device-dropdown-trigger")).toHaveTextContent(
      "iPhone 16 Pro · 1206×2622 · 19.5:9",
    );
    await waitFor(() =>
      expect(
        controlBodies.some(
          (c) => {
            const sa = c.safeArea as Record<string, unknown> | undefined;
            return (
              c.action === "set_resolution" &&
              c.width === 884 &&
              c.height === 1920 &&
              sa?.cutoutType === "dynamic_island" &&
              Math.abs(Number(sa?.top) - 186 / 2622) < 0.001 &&
              Math.abs(Number(sa?.bottom) - 102 / 2622) < 0.001
            );
          },
        ),
      ).toBe(true),
    );
    const islandCutout = await screen.findByTestId("preview-device-cutout");
    expect(islandCutout).toHaveAttribute("data-cutout-type", "dynamic_island");

    // 3. Toggle safe-area guide overlay (inside unified overflow menu) and flip orientation to landscape
    await user.click(screen.getByTestId("preview-overflow-menu-trigger"));
    await user.click(await screen.findByTestId("preview-safe-area-toggle"));
    expect(await screen.findByTestId("preview-safe-area-guide")).toBeInTheDocument();
    await user.click(screen.getByTestId("preview-viewport-flip"));
    await waitFor(() =>
      expect(
        controlBodies.some(
          (c) =>
            c.action === "set_resolution" &&
            c.width === 1920 &&
            c.height === 884 &&
            ((c.safeArea as Record<string, unknown> | undefined)?.left as number) > 0,
        ),
      ).toBe(true),
    );

    // 4. Select ultra-wide 21:9 (3440x1440), 32:9 (3840x1080 / 5120x1440) & custom high-res/standard resolutions
    await user.click(screen.getByTestId("preview-device-dropdown-trigger"));
    await user.click(await screen.findByTestId("preview-device-option-desktop-21-9-uwqhd"));
    await waitFor(() =>
      expect(
        controlBodies.some(
          (c) => c.action === "set_resolution" && c.width === 1920 && c.height === 804,
        ),
      ).toBe(true),
    );
    await user.click(screen.getByTestId("preview-device-dropdown-trigger"));
    await user.click(await screen.findByTestId("preview-device-option-desktop-32-9"));
    await waitFor(() =>
      expect(
        controlBodies.some(
          (c) => c.action === "set_resolution" && c.width === 1920 && c.height === 540,
        ),
      ).toBe(true),
    );
    await user.click(screen.getByTestId("preview-device-dropdown-trigger"));
    await user.click(await screen.findByTestId("preview-device-option-desktop-32-9-dqhd"));
    await waitFor(() =>
      expect(
        controlBodies.filter(
          (c) => c.action === "set_resolution" && c.width === 1920 && c.height === 540,
        ).length,
      ).toBeGreaterThanOrEqual(2),
    );
    await user.click(screen.getByTestId("preview-device-dropdown-trigger"));
    const wInputTall = await screen.findByTestId("preview-custom-width-input");
    const hInputTall = await screen.findByTestId("preview-custom-height-input");
    await user.clear(wInputTall);
    await user.type(wInputTall, "1206");
    await user.clear(hInputTall);
    await user.type(hInputTall, "2622");
    await user.click(screen.getByTestId("preview-custom-apply-btn"));
    await waitFor(() =>
      expect(
        controlBodies.some(
          (c) => c.action === "set_resolution" && c.width === 884 && c.height === 1920,
        ),
      ).toBe(true),
    );
    await user.click(screen.getByTestId("preview-device-dropdown-trigger"));
    const wInput = await screen.findByTestId("preview-custom-width-input");
    const hInput = await screen.findByTestId("preview-custom-height-input");
    await user.clear(wInput);
    await user.type(wInput, "1000");
    await user.clear(hInput);
    await user.type(hInput, "500");
    await user.click(screen.getByTestId("preview-custom-apply-btn"));
    await waitFor(() =>
      expect(
        controlBodies.some(
          (c) => c.action === "set_resolution" && c.width === 1000 && c.height === 500,
        ),
      ).toBe(true),
    );

    // 5. Clicking stale pill triggers silent rebuildPlayer=true and overflow menu contains ONLY packaged rebuild
    await user.click(screen.getByTestId("preview-overflow-menu-trigger"));
    expect(await screen.findByTestId("unity-live-rebuild-btn")).toBeInTheDocument();
    expect(screen.queryByTestId("unity-live-advanced-editor-attach")).toBeNull();
    await user.click(screen.getByTestId("unity-live-stale-rebuild-btn"));
    await waitFor(() =>
      expect(startBodies.some((b) => b.carrier === "standalone_player" && b.rebuildPlayer === true)).toBe(true),
    );
    expect(await screen.findByTestId("unity-live-building-card")).toBeInTheDocument();

    // 6. Switch back to Unity 预览 -> does not auto-start, shows domain-reload reconnecting message once server reports it
    await user.click(screen.getByTestId("unity-mode-editor-play"));
    expect(startBodies.filter((b) => b.carrier === "editor_attach")).toHaveLength(0);
    act(() => {
      ws.emitServerMessage({
        type: "state",
        status: makeBaseLiveStatus(project.id, {
          state: "starting",
          carrier: "editor_attach",
          bridgeConnected: false,
          reconnecting: true,
        }),
      });
    });
    expect(await screen.findByTestId("unity-live-connecting")).toHaveTextContent("正在重连 Unity 预览");

    // 7. Letterboxed coordinate mapping unit check: 540x960 frame inside 400x400 box & 21:9/32:9 ultra-wide
    const fakeEl = {
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }),
    } as HTMLElement;
    expect(computeNormalizedFrameCoords(fakeEl, 87.5, 0, { width: 540, height: 960 })).toEqual({
      x: 0,
      y: 0,
    });
    expect(computeNormalizedFrameCoords(fakeEl, 200, 200, { width: 540, height: 960 })).toEqual({
      x: 0.5,
      y: 0.5,
    });
    expect(computeNormalizedFrameCoords(fakeEl, 312.5, 400, { width: 540, height: 960 })).toEqual({
      x: 1,
      y: 1,
    });
    // 32:9 (1600x450) inside 400x400 -> rendered height 112.5 centered at top=143.75
    expect(computeNormalizedFrameCoords(fakeEl, 0, 143.75, { width: 1600, height: 450 })).toEqual({
      x: 0,
      y: 0,
    });
    expect(computeNormalizedFrameCoords(fakeEl, 400, 256.25, { width: 1600, height: 450 })).toEqual({
      x: 1,
      y: 1,
    });
  });

  it("captures full Unity input events (right/middle/double-click/hover/wheel/keys+modifiers/IME/multi-touch/cancel), releases on blur, and never steals sibling input keys", async () => {
    const project = makeUnityProject();
    vi.stubGlobal("WebSocket", MockLiveWebSocket as unknown as typeof WebSocket);
    const previewStatus = makePreviewStatus(project);
    const streamingStatus = makeBaseLiveStatus(project.id, {
      state: "streaming",
      carrier: "editor_attach",
      bridgeConnected: true,
      isPlaying: true,
      sceneName: "Main",
      width: 1280,
      height: 720,
      fps: 60,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/unity-preview/live/status")) return createJsonRes(streamingStatus);
        if (url.includes("/unity-preview/status")) return createJsonRes(previewStatus);
        return createJsonRes({ ok: true });
      }),
    );

    render(
      <div>
        <input data-testid="sibling-chat-input" type="text" defaultValue="" />
        <ProjectPreviewView
          project={project}
          dispatchState={null}
          loading={false}
          onRefresh={vi.fn()}
          onOpenReport={vi.fn()}
          onBackToChat={vi.fn()}
          studioPlugins={makeBuiltinRecords()}
          onOpenPluginStore={vi.fn()}
        />
      </div>,
    );

    const canvas = await screen.findByTestId("unity-live-canvas");
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 200,
      height: 100,
      right: 200,
      bottom: 100,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    await waitFor(() => expect(MockLiveWebSocket.instances.length).toBeGreaterThanOrEqual(1));
    const ws = MockLiveWebSocket.instances[MockLiveWebSocket.instances.length - 1]!;
    act(() => {
      ws.emitServerMessage({ type: "state", status: streamingStatus });
    });

    // Unfocused sibling input must not leak key events to Unity
    const siblingInput = screen.getByTestId("sibling-chat-input");
    ws.sent = [];
    fireEvent.keyDown(siblingInput, { code: "KeyW", key: "w" });
    expect(ws.sent.filter((m) => m.type === "input")).toHaveLength(0);

    const dispatchPtr = (
      type: string,
      opts: Record<string, unknown>,
    ) => {
      const ev = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(ev, opts);
      fireEvent(canvas, ev);
      return ev;
    };

    // Hover enter/leave (React synthesizes onPointerEnter/Leave from pointerover/pointerout), right/middle click, double click
    dispatchPtr("pointerover", { pointerId: 1, pointerType: "mouse", clientX: 50, clientY: 25 });
    dispatchPtr("pointerdown", { pointerId: 1, pointerType: "mouse", clientX: 50, clientY: 25, button: 2, buttons: 2, shiftKey: true });
    dispatchPtr("pointerup", { pointerId: 1, pointerType: "mouse", clientX: 50, clientY: 25, button: 2, buttons: 0 });
    dispatchPtr("pointerdown", { pointerId: 1, pointerType: "mouse", clientX: 60, clientY: 30, button: 1, buttons: 4 });
    dispatchPtr("pointerup", { pointerId: 1, pointerType: "mouse", clientX: 60, clientY: 30, button: 1, buttons: 0 });
    dispatchPtr("pointerdown", { pointerId: 1, pointerType: "mouse", clientX: 100, clientY: 50, button: 0, buttons: 1 });
    dispatchPtr("pointerup", { pointerId: 1, pointerType: "mouse", clientX: 100, clientY: 50, button: 0, buttons: 0 });
    dispatchPtr("pointerdown", { pointerId: 1, pointerType: "mouse", clientX: 100, clientY: 50, button: 0, buttons: 1 });
    dispatchPtr("pointerup", { pointerId: 1, pointerType: "mouse", clientX: 100, clientY: 50, button: 0, buttons: 0 });
    dispatchPtr("pointerout", { pointerId: 1, pointerType: "mouse", clientX: 199, clientY: 99 });

    // Non-passive wheel preventDefault + deltaX/deltaY/deltaMode/modifiers
    const wheelEv = new Event("wheel", { bubbles: true, cancelable: true });
    Object.assign(wheelEv, { deltaX: 12, deltaY: -120, deltaMode: 0, ctrlKey: true, shiftKey: false, altKey: false, metaKey: false });
    fireEvent(canvas, wheelEv);
    expect(wheelEv.defaultPrevented).toBe(true);

    // Keyboard modifiers, repeat, gameplay key preventDefault, printable text_input, Escape/Meta preserved
    const spaceDown = new KeyboardEvent("keydown", {
      code: "Space",
      key: " ",
      repeat: true,
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    canvas.dispatchEvent(spaceDown);
    expect(spaceDown.defaultPrevented).toBe(true);

    const aDown = new KeyboardEvent("keydown", { code: "KeyA", key: "a", bubbles: true, cancelable: true });
    canvas.dispatchEvent(aDown);
    const escDown = new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true, cancelable: true });
    canvas.dispatchEvent(escDown);
    expect(escDown.defaultPrevented).toBe(false);
    const metaDown = new KeyboardEvent("keydown", { code: "KeyK", key: "k", metaKey: true, bubbles: true, cancelable: true });
    canvas.dispatchEvent(metaDown);
    expect(metaDown.defaultPrevented).toBe(false);

    // IME composition suppresses keydown during composition and emits text_input on compositionend
    fireEvent.compositionStart(canvas);
    canvas.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyZ", key: "z", bubbles: true, cancelable: true }));
    fireEvent.compositionEnd(canvas, { data: "你好" });

    // 2-finger multi-touch + pointer_cancel
    dispatchPtr("pointerdown", { pointerId: 11, pointerType: "touch", clientX: 40, clientY: 20, button: 0, buttons: 1, pressure: 0.6 });
    dispatchPtr("pointerdown", { pointerId: 12, pointerType: "touch", clientX: 160, clientY: 80, button: 0, buttons: 1, pressure: 0.8 });
    dispatchPtr("pointercancel", { pointerId: 12, pointerType: "touch", clientX: 160, clientY: 80, button: 0, buttons: 0 });

    // Hold a key and mouse button, then blur -> must release held inputs + send focus_change(false)
    dispatchPtr("pointerdown", { pointerId: 1, pointerType: "mouse", clientX: 80, clientY: 40, button: 0, buttons: 1 });
    canvas.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyD", key: "d", bubbles: true, cancelable: true }));
    fireEvent.blur(canvas);

    const events = ws.sent
      .filter((m) => m.type === "input")
      .map((m) => m.event as Record<string, unknown>);

    expect(events.some((e) => e.type === "pointer_enter")).toBe(true);
    expect(events.some((e) => e.type === "pointer_leave")).toBe(true);
    expect(events.some((e) => e.type === "pointer_down" && e.button === 1 && e.modifiers === 1)).toBe(true);
    expect(events.some((e) => e.type === "pointer_down" && e.button === 2)).toBe(true);
    expect(events.some((e) => e.type === "pointer_down" && e.button === 0 && e.clickCount === 2)).toBe(true);
    expect(events.some((e) => e.type === "wheel" && e.deltaX === 12 && e.deltaY === -120 && e.deltaMode === 0 && e.modifiers === 2)).toBe(true);
    expect(events.some((e) => e.type === "key_down" && e.code === "Space" && e.repeat === true && e.ctrlKey === true && e.shiftKey === true)).toBe(true);
    expect(events.some((e) => e.type === "text_input" && e.text === "a")).toBe(true);
    expect(events.some((e) => e.type === "text_input" && e.text === "你好")).toBe(true);
    expect(events.some((e) => e.type === "key_down" && e.code === "KeyZ")).toBe(false);
    expect(events.some((e) => e.type === "pointer_down" && e.pointerId === 11 && e.pointerType === "touch")).toBe(true);
    expect(events.some((e) => e.type === "pointer_down" && e.pointerId === 12 && e.pointerType === "touch")).toBe(true);
    expect(events.some((e) => e.type === "pointer_cancel" && e.pointerId === 12 && e.pointerType === "touch")).toBe(true);
    expect(events.some((e) => e.type === "key_up" && e.code === "KeyD")).toBe(true);
    expect(events.some((e) => e.type === "pointer_up" && e.button === 0)).toBe(true);
    expect(events.some((e) => e.type === "focus_change" && e.focused === false)).toBe(true);
  });
});
