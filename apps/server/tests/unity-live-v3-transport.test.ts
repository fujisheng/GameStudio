import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import {
  UNITY_GAME_PREVIEW_PLUGIN_ID,
  UNITY_LIVE_CODEC_ID_H264,
  UNITY_LIVE_CODEC_ID_JPEG,
  UNITY_LIVE_FRAME_FLAG_KEYFRAME,
  UNITY_LIVE_FRAME_FLAG_SPS_PPS,
  UNITY_LIVE_FRAME_HEADER_BYTES,
  UNITY_LIVE_FRAME_MAGIC,
  UNITY_LIVE_WS_PATH,
  type UnityLiveServerWsEvent,
  type UnityLiveStatus,
} from "@gamestudio/protocol";
import { buildServer } from "../src/app.js";
import { loadServerConfig } from "../src/config.js";
import {
  buildUnityBridgeJsonPacket,
  buildUnityBridgeVideoPacket,
} from "../src/plugins/unity-preview/live-stream-service.js";
import type { UnityPreviewServerPlugin } from "../src/plugins/unity-preview/plugin.js";
import { FakeAcpDriver } from "./helpers/fake-acp-driver.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createTempDir(prefix = "gs-unity-v3-"): string {
  const baseTmp =
    process.env.TMPDIR?.trim() ||
    (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
      ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
      : os.tmpdir());
  fs.mkdirSync(baseTmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(baseTmp, prefix));
  tempDirs.push(dir);
  return dir;
}

function createNestedUnityWorkspace(rootDir: string): string {
  const unityDir = path.join(rootDir, "UnityClient");
  fs.mkdirSync(path.join(unityDir, "Assets", "Scenes"), { recursive: true });
  fs.mkdirSync(path.join(unityDir, "ProjectSettings"), { recursive: true });
  fs.mkdirSync(path.join(unityDir, "Temp"), { recursive: true });
  fs.writeFileSync(
    path.join(unityDir, "ProjectSettings", "ProjectVersion.txt"),
    "m_EditorVersion: 6000.3.22f1\n",
    "utf8",
  );
  fs.writeFileSync(
    path.join(unityDir, "Assets", "Scenes", "Main.unity"),
    "%YAML 1.1\n",
    "utf8",
  );
  fs.writeFileSync(path.join(unityDir, "Temp", "UnityLockfile"), "", "utf8");
  return unityDir;
}

function buildGsufBodyWithFlags(params: {
  codecId: number;
  width: number;
  height: number;
  flags: number;
  payload: Buffer;
}): { bridgePacket: Buffer; gsufBody: Buffer } {
  const bodyLen = UNITY_LIVE_FRAME_HEADER_BYTES + params.payload.length;
  const gsufBody = Buffer.allocUnsafe(bodyLen);
  gsufBody.writeUInt32BE(UNITY_LIVE_FRAME_MAGIC, 0);
  gsufBody.writeUInt8(1, 4);
  gsufBody.writeUInt8(params.codecId, 5);
  gsufBody.writeUInt16BE(params.width, 6);
  gsufBody.writeUInt16BE(params.height, 8);
  gsufBody.writeUInt16BE(params.flags, 10);
  gsufBody.writeUInt32BE(params.payload.length, 12);
  params.payload.copy(gsufBody, UNITY_LIVE_FRAME_HEADER_BYTES);

  const bridgePacket = Buffer.allocUnsafe(5 + bodyLen);
  bridgePacket.writeUInt8(2, 0); // BRIDGE_CHANNEL_VIDEO
  bridgePacket.writeUInt32BE(bodyLen, 1);
  gsufBody.copy(bridgePacket, 5);
  return { bridgePacket, gsufBody };
}

async function waitFor(
  predicate: () => boolean | Promise<boolean>,
  label: string,
  timeoutMs = 4000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

async function startTestServer() {
  const dataDir = createTempDir("gs-unity-v3-data-");
  const config = loadServerConfig({
    STUDIO_DATA_DIR: dataDir,
    STUDIO_ADMIN_PASSWORD: "secret-unity-v3-pass",
    STUDIO_PORT: "0",
    STUDIO_HOST: "127.0.0.1",
  });
  const server = await buildServer(config, {
    runtimeDriver: new FakeAcpDriver(),
    enableStartupWarmup: false,
  });
  await server.app.listen({ host: "127.0.0.1", port: 0 });
  const address = server.app.server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const httpBase = `http://127.0.0.1:${port}`;
  cleanups.push(async () => {
    await server.close();
  });

  const loginRes = await fetch(`${httpBase}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "secret-unity-v3-pass" }),
  });
  expect(loginRes.status).toBe(200);
  const cookie = (loginRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  expect(cookie).toContain("studio_session=");

  const workspace = createTempDir("gs-unity-v3-proj-");
  createNestedUnityWorkspace(workspace);
  const project = server.ctx.projectService.createProject({
    name: "UnityV3Demo",
    slug: "unity-v3-demo",
    engineType: "unity",
    settings: { unityProjectPath: workspace },
  });

  return { server, httpBase, cookie, workspace, project };
}

async function connectMockBridge(
  attachPath: string,
  helloOverrides: Record<string, unknown>,
  onCommand?: (cmd: Record<string, unknown>, sendJson: (p: Record<string, unknown>) => void) => void,
) {
  const attach = JSON.parse(fs.readFileSync(attachPath, "utf8")) as {
    host: string;
    port: number;
    token: string;
  };
  const received: Array<Record<string, unknown>> = [];
  let buf = Buffer.alloc(0);

  const socket = await new Promise<net.Socket>((resolve, reject) => {
    const sock = net.createConnection({ host: attach.host, port: attach.port }, () => {
      resolve(sock);
    });
    sock.once("error", reject);
  });

  const sendJson = (payload: Record<string, unknown>) => {
    socket.write(buildUnityBridgeJsonPacket(payload));
  };

  socket.on("data", (chunk: Buffer) => {
    buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk]);
    while (buf.length >= 5) {
      const len = buf.readUInt32BE(1);
      if (buf.length < 5 + len) break;
      const body = buf.subarray(5, 5 + len);
      buf = buf.subarray(5 + len);
      const parsed = JSON.parse(body.toString("utf8")) as Record<string, unknown>;
      received.push(parsed);
      onCommand?.(parsed, sendJson);
    }
  });

  sendJson({
    type: "hello",
    token: attach.token,
    sceneName: "Main",
    width: 2560,
    height: 1440,
    isPlaying: true,
    isPaused: false,
    ...helloOverrides,
  });

  return {
    socket,
    received,
    sendJson,
    sendPacket: (packet: Buffer) => socket.write(packet),
    close: () => socket.destroy(),
  };
}

async function openWsClient(httpBase: string, cookie: string, query: Record<string, string>) {
  const params = new URLSearchParams(query);
  const url = `${httpBase.replace("http://", "ws://")}${UNITY_LIVE_WS_PATH}?${params.toString()}`;
  const jsonEvents: UnityLiveServerWsEvent[] = [];
  const binaryFrames: Buffer[] = [];
  const ws = new WebSocket(url, { headers: { Cookie: cookie } });

  ws.on("message", (raw, isBinary) => {
    if (isBinary) {
      const buf = Buffer.isBuffer(raw)
        ? raw
        : Array.isArray(raw)
          ? Buffer.concat(raw)
          : Buffer.from(raw);
      binaryFrames.push(buf);
      return;
    }
    jsonEvents.push(JSON.parse(raw.toString("utf8")) as UnityLiveServerWsEvent);
  });

  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });

  cleanups.push(async () => {
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      ws.close();
    }
  });

  return {
    ws,
    jsonEvents,
    binaryFrames,
    sendJson: (payload: Record<string, unknown>) => ws.send(JSON.stringify(payload)),
    lastSubscriberState: () => {
      for (let i = jsonEvents.length - 1; i >= 0; i--) {
        const ev = jsonEvents[i]!;
        if (ev.type === "subscriber_state") return ev;
      }
      return null;
    },
  };
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Unity Live Preview v3 Transport Arbitration, Binary WS & On-Demand Snapshots", () => {
  it("1. keeps local desktop on zero-copy native_surface with 0 binary frames and updates status.nativeSurface on surface_ready", async () => {
    const { httpBase, cookie, workspace, project } = await startTestServer();
    const startRes = await fetch(
      `${httpBase}/api/projects/${project.id}/plugins/unity-preview/live/start`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          carrier: "editor_attach",
          width: 2560,
          height: 1440,
          streamWidth: 1920,
          streamHeight: 1080,
          streamFps: 60,
          bitrateKbps: 6000,
        }),
      },
    );
    expect(startRes.status).toBe(200);

    const attachPath = path.join(workspace, ".gamestudio", "unity-previews", "live-attach.json");
    const bridge = await connectMockBridge(attachPath, {
      nativePluginLoaded: true,
      nativeSurfaceCapable: true,
      hwEncoderAvailable: true,
      hwEncoderName: "VideoToolbox H.264",
      graphicsApi: "Metal",
    });
    cleanups.push(async () => bridge.close());

    const localClient = await openWsClient(httpBase, cookie, {
      projectId: project.id,
      clientKind: "desktop_local",
      binaryFrames: "1",
      supportsWebCodecs: "1",
      supportsMseH264: "1",
      preferredTransport: "auto",
    });

    await waitFor(
      () =>
        bridge.received.some(
          (c) => c.type === "set_stream_mode" && c.mode === "native_surface",
        ) &&
        localClient.lastSubscriberState()?.effectiveTransport === "native_surface" &&
        localClient.lastSubscriberState()?.captureMode === "native_surface",
      "native_surface mode negotiation",
    );

    const surfaceInfo = {
      kind: "macos_iosurface" as const,
      surfaceId: 42,
      secondarySurfaceId: 43,
      activeSlot: 0 as const,
      sharedName: null,
      width: 2560,
      height: 1440,
      pixelFormat: "bgra8" as const,
      flippedY: true,
      generation: 1,
      pid: 12345,
    };
    bridge.sendJson({ type: "surface_ready", ...surfaceInfo });

    const { bridgePacket } = buildGsufBodyWithFlags({
      codecId: UNITY_LIVE_CODEC_ID_H264,
      width: 1920,
      height: 1080,
      flags: UNITY_LIVE_FRAME_FLAG_KEYFRAME | UNITY_LIVE_FRAME_FLAG_SPS_PPS,
      payload: Buffer.from([0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0x00, 0x1f]),
    });
    bridge.sendPacket(bridgePacket);

    await waitFor(async () => {
      const res = await fetch(
        `${httpBase}/api/projects/${project.id}/plugins/unity-preview/live/status`,
        { headers: { Cookie: cookie } },
      );
      const status = (await res.json()) as UnityLiveStatus;
      return status.nativeSurface?.surfaceId === 42;
    }, "surface_ready reflected in status");

    const statusRes = await fetch(
      `${httpBase}/api/projects/${project.id}/plugins/unity-preview/live/status`,
      { headers: { Cookie: cookie } },
    );
    const status = (await statusRes.json()) as UnityLiveStatus;
    expect(status.captureMode).toBe("native_surface");
    expect(status.nativePluginLoaded).toBe(true);
    expect(status.hwEncoderAvailable).toBe(true);
    expect(status.hwEncoderName).toBe("VideoToolbox H.264");
    expect(status.graphicsApi).toBe("Metal");
    expect(status.nativeSurface).toEqual(surfaceInfo);

    // Local desktop on native_surface must receive ZERO binary video frames and ZERO JSON frames!
    await new Promise((r) => setTimeout(r, 80));
    expect(localClient.binaryFrames).toHaveLength(0);
    expect(localClient.jsonEvents.some((e) => e.type === "frame")).toBe(false);
  });

  it("2 & 3. supports simultaneous local native_surface + remote plain-HTTP MSE hw_h264 and per-subscriber set_transport", async () => {
    const { httpBase, cookie, workspace, project } = await startTestServer();
    await fetch(`${httpBase}/api/projects/${project.id}/plugins/unity-preview/live/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        carrier: "editor_attach",
        width: 2560,
        height: 1440,
        streamWidth: 1920,
        streamHeight: 1080,
        streamFps: 60,
        bitrateKbps: 6000,
      }),
    });

    const attachPath = path.join(workspace, ".gamestudio", "unity-previews", "live-attach.json");
    const bridge = await connectMockBridge(attachPath, {
      nativePluginLoaded: true,
      nativeSurfaceCapable: true,
      hwEncoderAvailable: true,
      hwEncoderName: "VideoToolbox H.264",
      graphicsApi: "Metal",
    });
    cleanups.push(async () => bridge.close());

    const localClient = await openWsClient(httpBase, cookie, {
      projectId: project.id,
      clientKind: "desktop_local",
      binaryFrames: "1",
      supportsWebCodecs: "1",
      supportsMseH264: "1",
    });

    await waitFor(
      () => localClient.lastSubscriberState()?.captureMode === "native_surface",
      "initial native_surface mode",
    );

    // Plain-HTTP LAN browser: WebCodecs unavailable, MSE H.264 available
    const remoteMse = await openWsClient(httpBase, cookie, {
      projectId: project.id,
      clientKind: "remote_web",
      binaryFrames: "1",
      supportsWebCodecs: "0",
      supportsMseH264: "1",
    });

    await waitFor(
      () =>
        bridge.received.some(
          (c) => c.type === "set_stream_mode" && c.mode === "native_and_h264",
        ) &&
        remoteMse.lastSubscriberState()?.effectiveTransport === "hw_h264" &&
        remoteMse.lastSubscriberState()?.captureMode === "native_and_h264" &&
        localClient.lastSubscriberState()?.effectiveTransport === "native_surface" &&
        localClient.lastSubscriberState()?.captureMode === "native_and_h264",
      "native_and_h264 arbitration",
    );

    const idrAnnexB = Buffer.from([
      0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0x00, 0x1f,
      0x00, 0x00, 0x00, 0x01, 0x68, 0xce, 0x38, 0x80,
      0x00, 0x00, 0x00, 0x01, 0x65, 0x88, 0x84,
    ]);
    const { bridgePacket, gsufBody } = buildGsufBodyWithFlags({
      codecId: UNITY_LIVE_CODEC_ID_H264,
      width: 1920,
      height: 1080,
      flags: UNITY_LIVE_FRAME_FLAG_KEYFRAME | UNITY_LIVE_FRAME_FLAG_SPS_PPS,
      payload: idrAnnexB,
    });
    bridge.sendPacket(bridgePacket);

    await waitFor(() => remoteMse.binaryFrames.length === 1, "remote receives binary GSUF");
    expect(remoteMse.binaryFrames[0]!.equals(gsufBody)).toBe(true);
    expect(remoteMse.jsonEvents.some((e) => e.type === "frame")).toBe(false);
    expect(localClient.binaryFrames).toHaveLength(0);

    // Task 3 Scenario #3: Local switches itself to hw_h264 without affecting remote
    localClient.sendJson({ type: "set_transport", transport: "hw_h264" });
    await waitFor(
      () =>
        localClient.lastSubscriberState()?.effectiveTransport === "hw_h264" &&
        localClient.lastSubscriberState()?.captureMode === "hw_h264" &&
        bridge.received.some((c) => c.type === "set_stream_mode" && c.mode === "hw_h264") &&
        localClient.binaryFrames.length >= 1,
      "local switches to hw_h264 and receives cached IDR",
    );
    expect(localClient.binaryFrames[0]!.equals(gsufBody)).toBe(true);
    expect(remoteMse.lastSubscriberState()?.effectiveTransport).toBe("hw_h264");

    // Local switches back to auto -> restores native_surface while remote remains hw_h264
    localClient.sendJson({ type: "set_transport", transport: "auto" });
    await waitFor(
      () =>
        localClient.lastSubscriberState()?.effectiveTransport === "native_surface" &&
        localClient.lastSubscriberState()?.captureMode === "native_and_h264" &&
        remoteMse.lastSubscriberState()?.effectiveTransport === "hw_h264",
      "local restores auto -> native_surface",
    );

    // Verify 1920x1080 encoded video frames did NOT clobber surfaceWidth=2560 / surfaceHeight=1440
    const hwModeAfterFrame = [...bridge.received]
      .reverse()
      .find((c) => c.type === "set_stream_mode" && c.mode === "hw_h264");
    expect(hwModeAfterFrame?.surfaceWidth).toBe(2560);
    expect(hwModeAfterFrame?.surfaceHeight).toBe(1440);
    const restoredModeCmd = [...bridge.received]
      .reverse()
      .find((c) => c.type === "set_stream_mode" && c.mode === "native_and_h264");
    expect(restoredModeCmd?.surfaceWidth).toBe(2560);
    expect(restoredModeCmd?.surfaceHeight).toBe(1440);
  });

  it("4. replays cached IDR keyframe + sends request_keyframe on mid-stream join and applies GOP backpressure > 2 MiB", async () => {
    const { server, httpBase, cookie, workspace, project } = await startTestServer();
    await fetch(`${httpBase}/api/projects/${project.id}/plugins/unity-preview/live/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        carrier: "editor_attach",
        streamWidth: 1920,
        streamHeight: 1080,
        streamFps: 60,
      }),
    });

    const attachPath = path.join(workspace, ".gamestudio", "unity-previews", "live-attach.json");
    const bridge = await connectMockBridge(attachPath, {
      nativePluginLoaded: true,
      nativeSurfaceCapable: false,
      hwEncoderAvailable: true,
      hwEncoderName: "VideoToolbox H.264",
      graphicsApi: "Metal",
    });
    cleanups.push(async () => bridge.close());

    const remote1 = await openWsClient(httpBase, cookie, {
      projectId: project.id,
      clientKind: "remote_web",
      binaryFrames: "1",
      supportsWebCodecs: "1",
    });
    await waitFor(
      () => remote1.lastSubscriberState()?.effectiveTransport === "hw_h264",
      "remote1 hw_h264",
    );

    const idr1 = buildGsufBodyWithFlags({
      codecId: UNITY_LIVE_CODEC_ID_H264,
      width: 1920,
      height: 1080,
      flags: UNITY_LIVE_FRAME_FLAG_KEYFRAME | UNITY_LIVE_FRAME_FLAG_SPS_PPS,
      payload: Buffer.from([0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0x00, 0x1f, 0x00, 0x00, 0x00, 0x01, 0x65, 0x01]),
    });
    const delta1 = buildGsufBodyWithFlags({
      codecId: UNITY_LIVE_CODEC_ID_H264,
      width: 1920,
      height: 1080,
      flags: 0,
      payload: Buffer.from([0x00, 0x00, 0x00, 0x01, 0x41, 0x02]),
    });
    bridge.sendPacket(idr1.bridgePacket);
    bridge.sendPacket(delta1.bridgePacket);
    await waitFor(() => remote1.binaryFrames.length === 2, "remote1 got IDR + delta");

    const keyframeReqsBeforeJoin = bridge.received.filter(
      (c) => c.type === "request_keyframe",
    ).length;

    // Second remote client joins mid-stream after delta -> must immediately receive cached IDR AND Unity gets request_keyframe
    const remote2 = await openWsClient(httpBase, cookie, {
      projectId: project.id,
      clientKind: "remote_web",
      binaryFrames: "1",
      supportsWebCodecs: "1",
    });
    await waitFor(
      () =>
        remote2.binaryFrames.length >= 1 &&
        bridge.received.filter((c) => c.type === "request_keyframe").length >
          keyframeReqsBeforeJoin,
      "remote2 IDR replay + bridge request_keyframe",
    );
    expect(remote2.binaryFrames[0]!.equals(idr1.gsufBody)).toBe(true);

    // GOP backpressure test using liveService directly with deterministic getBufferedAmount
    const liveService = server.ctx.pluginHost.getPlugin<UnityPreviewServerPlugin>(
      UNITY_GAME_PREVIEW_PLUGIN_ID,
    )!.liveService;
    let simulatedBufferedAmount = 3 * 1024 * 1024; // > 2 MiB
    const slowPackets: Buffer[] = [];
    const slowHandle = liveService.subscribeClient(
      project.id,
      () => {},
      {
        clientKind: "remote_web",
        supportsWebCodecs: true,
        binaryFrames: true,
        onBinaryFrame: (pkt) => slowPackets.push(Buffer.from(pkt)),
        getBufferedAmount: () => simulatedBufferedAmount,
      },
    );
    cleanups.push(async () => slowHandle.unsubscribe());
    slowPackets.length = 0; // discard initial cached IDR replay

    const delta2 = buildGsufBodyWithFlags({
      codecId: UNITY_LIVE_CODEC_ID_H264,
      width: 1920,
      height: 1080,
      flags: 0,
      payload: Buffer.from([0x00, 0x00, 0x00, 0x01, 0x41, 0x03]),
    });
    const idr2 = buildGsufBodyWithFlags({
      codecId: UNITY_LIVE_CODEC_ID_H264,
      width: 1920,
      height: 1080,
      flags: UNITY_LIVE_FRAME_FLAG_KEYFRAME | UNITY_LIVE_FRAME_FLAG_SPS_PPS,
      payload: Buffer.from([0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0x00, 0x1f, 0x00, 0x00, 0x00, 0x01, 0x65, 0x04]),
    });
    const delta3 = buildGsufBodyWithFlags({
      codecId: UNITY_LIVE_CODEC_ID_H264,
      width: 1920,
      height: 1080,
      flags: 0,
      payload: Buffer.from([0x00, 0x00, 0x00, 0x01, 0x41, 0x05]),
    });

    // Wait for slowHandle's own mid-stream join request_keyframe to arrive on TCP before testing drop throttling
    await waitFor(
      () =>
        bridge.received.filter((c) => c.type === "request_keyframe").length >=
        keyframeReqsBeforeJoin + 2,
      "slowHandle join request_keyframe received",
    );
    const keyframeReqsBeforeDrop = bridge.received.filter(
      (c) => c.type === "request_keyframe",
    ).length;
    bridge.sendPacket(delta2.bridgePacket); // MUST be dropped while buffered > 2 MiB
    bridge.sendPacket(delta2.bridgePacket); // second delta within 500ms must NOT double-request keyframe
    await waitFor(
      () =>
        bridge.received.filter((c) => c.type === "request_keyframe").length >
        keyframeReqsBeforeDrop,
      "throttled request_keyframe sent on H.264 backpressure drop",
    );
    await new Promise((r) => setTimeout(r, 40));
    const keyframeReqsDuringDrop = bridge.received.filter(
      (c) => c.type === "request_keyframe",
    ).length;
    expect(keyframeReqsDuringDrop).toBe(keyframeReqsBeforeDrop + 1);

    bridge.sendPacket(idr2.bridgePacket);   // MUST pass even while buffered > 2 MiB
    await waitFor(() => slowPackets.length === 1, "IDR passes under backpressure");
    expect(slowPackets[0]!.equals(idr2.gsufBody)).toBe(true);

    simulatedBufferedAmount = 0;
    bridge.sendPacket(delta3.bridgePacket); // MUST pass after IDR cleared awaitingKeyframe & buffer drained
    await waitFor(() => slowPackets.length === 2, "delta passes after IDR recovery");
    expect(slowPackets[1]!.equals(delta3.gsufBody)).toBe(true);
  });

  it("4b. rejects captureScreenshot with NO_LIVE_FRAME_AVAILABLE after stopLiveSession (no stale JPEG returned)", async () => {
    const { httpBase, cookie, workspace, project } = await startTestServer();
    await fetch(`${httpBase}/api/projects/${project.id}/plugins/unity-preview/live/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ carrier: "editor_attach" }),
    });

    const attachPath = path.join(workspace, ".gamestudio", "unity-previews", "live-attach.json");
    const bridge = await connectMockBridge(attachPath, {
      nativePluginLoaded: false,
      nativeSurfaceCapable: false,
      hwEncoderAvailable: false,
      hwEncoderName: null,
      graphicsApi: "Metal",
    });
    cleanups.push(async () => bridge.close());

    const remote = await openWsClient(httpBase, cookie, {
      projectId: project.id,
      clientKind: "remote_web",
      binaryFrames: "1",
    });
    await waitFor(
      () => remote.lastSubscriberState()?.effectiveTransport === "mjpeg_binary",
      "mjpeg_binary active before JPEG push",
    );

    const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x12, 0x34, 0xff, 0xd9]);
    bridge.sendPacket(
      buildUnityBridgeVideoPacket({
        codecId: UNITY_LIVE_CODEC_ID_JPEG,
        width: 640,
        height: 360,
        keyframe: true,
        payload: fakeJpeg,
      }),
    );
    await waitFor(() => remote.binaryFrames.length >= 1, "JPEG cached");

    const stopRes = await fetch(
      `${httpBase}/api/projects/${project.id}/plugins/unity-preview/live/stop`,
      { method: "POST", headers: { Cookie: cookie } },
    );
    expect(stopRes.status).toBe(200);

    const shotRes = await fetch(
      `${httpBase}/api/projects/${project.id}/plugins/unity-preview/live/screenshot`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ fileName: "stale-after-stop" }),
      },
    );
    expect(shotRes.status).toBe(409);
    const errBody = (await shotRes.json()) as { code?: string; error?: string };
    expect(errBody.code ?? errBody.error).toBe("NO_LIVE_FRAME_AVAILABLE");
  });

  it("5. captures on-demand JPEG snapshots via request_snapshot in native_surface / hw_h264 for HTTP and MCP", async () => {
    const { server, httpBase, cookie, workspace, project } = await startTestServer();
    await fetch(`${httpBase}/api/projects/${project.id}/plugins/unity-preview/live/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ carrier: "editor_attach" }),
    });

    const fakeSnapshotJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xaa, 0xbb, 0xff, 0xd9]);
    const attachPath = path.join(workspace, ".gamestudio", "unity-previews", "live-attach.json");
    const bridge = await connectMockBridge(
      attachPath,
      {
        nativePluginLoaded: true,
        nativeSurfaceCapable: true,
        hwEncoderAvailable: true,
        hwEncoderName: "VideoToolbox H.264",
        graphicsApi: "Metal",
      },
      (cmd, sendJson) => {
        if (cmd.type === "request_snapshot" && typeof cmd.requestId === "string") {
          sendJson({
            type: "snapshot_result",
            requestId: cmd.requestId,
            width: 2560,
            height: 1440,
            dataBase64: fakeSnapshotJpeg.toString("base64"),
          });
        }
      },
    );
    cleanups.push(async () => bridge.close());

    const localClient = await openWsClient(httpBase, cookie, {
      projectId: project.id,
      clientKind: "desktop_local",
      binaryFrames: "1",
    });
    await waitFor(
      () => localClient.lastSubscriberState()?.captureMode === "native_surface",
      "native_surface active with 0 JPEG frames cached",
    );

    const shotRes = await fetch(
      `${httpBase}/api/projects/${project.id}/plugins/unity-preview/live/screenshot`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ fileName: "v3-http-shot" }),
      },
    );
    expect(shotRes.status).toBe(200);
    const shot = (await shotRes.json()) as {
      filePath: string;
      width: number;
      height: number;
      codec: string;
      dataBase64: string;
    };
    expect(shot.filePath.endsWith(".jpg")).toBe(true);
    expect(fs.existsSync(shot.filePath)).toBe(true);
    expect(fs.readFileSync(shot.filePath).equals(fakeSnapshotJpeg)).toBe(true);
    expect(shot.width).toBe(2560);
    expect(shot.height).toBe(1440);
    expect(shot.codec).toBe("jpeg");

    const liveService = server.ctx.pluginHost.getPlugin<UnityPreviewServerPlugin>(
      UNITY_GAME_PREVIEW_PLUGIN_ID,
    )!.liveService;
    const mcpRes = await liveService.handleMcpRpcRequest({
      jsonrpc: "2.0",
      id: 99,
      method: "tools/call",
      params: {
        name: "unity_preview_screenshot",
        arguments: { projectId: project.id, fileName: "v3-mcp-shot" },
      },
    });
    const text = (mcpRes?.result as { content: Array<{ text: string }> }).content[0]!.text;
    const mcpShot = JSON.parse(text) as { filePath: string; width: number; height: number };
    expect(mcpShot.filePath.endsWith(".jpg")).toBe(true);
    expect(fs.existsSync(mcpShot.filePath)).toBe(true);
    expect(mcpShot.width).toBe(2560);
    expect(mcpShot.height).toBe(1440);
    expect(bridge.received.filter((c) => c.type === "request_snapshot").length).toBeGreaterThanOrEqual(2);
  });

  it("5b. returns 504 SNAPSHOT_TIMEOUT when Unity does not reply to request_snapshot within timeoutMs", async () => {
    const { httpBase, cookie, workspace, project } = await startTestServer();
    await fetch(`${httpBase}/api/projects/${project.id}/plugins/unity-preview/live/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ carrier: "editor_attach" }),
    });

    const attachPath = path.join(workspace, ".gamestudio", "unity-previews", "live-attach.json");
    const bridge = await connectMockBridge(attachPath, {
      nativePluginLoaded: true,
      nativeSurfaceCapable: true,
      hwEncoderAvailable: true,
      hwEncoderName: "VideoToolbox H.264",
      graphicsApi: "Metal",
    });
    cleanups.push(async () => bridge.close());

    const localClient = await openWsClient(httpBase, cookie, {
      projectId: project.id,
      clientKind: "desktop_local",
      binaryFrames: "1",
    });
    await waitFor(
      () => localClient.lastSubscriberState()?.captureMode === "native_surface",
      "native_surface active before timeout test",
    );

    const shotRes = await fetch(
      `${httpBase}/api/projects/${project.id}/plugins/unity-preview/live/screenshot`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ fileName: "timeout-shot", timeoutMs: 150 }),
      },
    );
    expect(shotRes.status).toBe(504);
    expect(bridge.received.some((c) => c.type === "request_snapshot")).toBe(true);
  });

  it("6. clamps streamWidth <= 1280, streamHeight <= 720, streamFps <= 24 for CPU mjpeg_binary fallback", async () => {
    const { httpBase, cookie, workspace, project } = await startTestServer();
    await fetch(`${httpBase}/api/projects/${project.id}/plugins/unity-preview/live/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        carrier: "editor_attach",
        width: 2560,
        height: 1440,
        streamWidth: 1920,
        streamHeight: 1080,
        streamFps: 60,
        bitrateKbps: 6000,
        quality: 80,
      }),
    });

    const attachPath = path.join(workspace, ".gamestudio", "unity-previews", "live-attach.json");
    const bridge = await connectMockBridge(attachPath, {
      nativePluginLoaded: true,
      nativeSurfaceCapable: false,
      hwEncoderAvailable: false,
      hwEncoderName: null,
      graphicsApi: "Metal",
    });
    cleanups.push(async () => bridge.close());

    const remote = await openWsClient(httpBase, cookie, {
      projectId: project.id,
      clientKind: "remote_web",
      binaryFrames: "1",
      supportsWebCodecs: "1",
      supportsMseH264: "1",
    });

    await waitFor(
      () =>
        remote.lastSubscriberState()?.effectiveTransport === "mjpeg_binary" &&
        bridge.received.some((c) => c.type === "set_stream_mode" && c.mode === "mjpeg_binary"),
      "mjpeg_binary fallback with safety clamp",
    );

    const modeCmd = [...bridge.received]
      .reverse()
      .find((c) => c.type === "set_stream_mode" && c.mode === "mjpeg_binary");
    expect(modeCmd).toBeDefined();
    expect(modeCmd!.streamWidth).toBeLessThanOrEqual(1280);
    expect(modeCmd!.streamHeight).toBeLessThanOrEqual(720);
    expect(modeCmd!.streamFps).toBeLessThanOrEqual(24);
    expect(modeCmd!.quality).toBe(80);

    // Binary JPEG frame still flows cleanly with zero Base64 JSON
    const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x11, 0x22, 0xff, 0xd9]);
    const pkt = buildUnityBridgeVideoPacket({
      codecId: UNITY_LIVE_CODEC_ID_JPEG,
      width: 1280,
      height: 720,
      keyframe: true,
      payload: fakeJpeg,
    });
    bridge.sendPacket(pkt);
    await waitFor(() => remote.binaryFrames.length === 1, "remote receives binary JPEG");
    expect(remote.binaryFrames[0]!.equals(pkt.subarray(5))).toBe(true);
    expect(remote.jsonEvents.some((e) => e.type === "frame")).toBe(false);
  });

  it("7. falls back to mjpeg_binary when a client requesting hw_h264 cannot decode H.264 or lacks binaryFrames", async () => {
    const { httpBase, cookie, workspace, project } = await startTestServer();
    await fetch(`${httpBase}/api/projects/${project.id}/plugins/unity-preview/live/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        carrier: "editor_attach",
        transport: "hw_h264",
        streamWidth: 1920,
        streamHeight: 1080,
        streamFps: 60,
      }),
    });

    const attachPath = path.join(workspace, ".gamestudio", "unity-previews", "live-attach.json");
    const bridge = await connectMockBridge(attachPath, {
      nativePluginLoaded: true,
      nativeSurfaceCapable: false,
      hwEncoderAvailable: true,
      hwEncoderName: "VideoToolbox H.264",
      graphicsApi: "Metal",
    });
    cleanups.push(async () => bridge.close());

    // Binary client with neither WebCodecs nor MSE H.264 explicitly requesting hw_h264
    const noH264Binary = await openWsClient(httpBase, cookie, {
      projectId: project.id,
      clientKind: "remote_web",
      binaryFrames: "1",
      supportsWebCodecs: "0",
      supportsMseH264: "0",
      preferredTransport: "hw_h264",
    });
    await waitFor(
      () =>
        noH264Binary.lastSubscriberState()?.effectiveTransport === "mjpeg_binary" &&
        noH264Binary.lastSubscriberState()?.captureMode === "mjpeg_binary",
      "noH264Binary falls back to mjpeg_binary",
    );

    // Legacy JSON client (binaryFrames=0) with supportsWebCodecs=1 sending set_transport: hw_h264
    const legacyJson = await openWsClient(httpBase, cookie, {
      projectId: project.id,
      clientKind: "remote_web",
      binaryFrames: "0",
      supportsWebCodecs: "1",
    });
    legacyJson.sendJson({ type: "set_transport", transport: "hw_h264" });
    await waitFor(
      () =>
        legacyJson.lastSubscriberState()?.effectiveTransport === "mjpeg_binary" &&
        legacyJson.lastSubscriberState()?.captureMode === "mjpeg_binary",
      "legacyJson requesting hw_h264 falls back to mjpeg_binary",
    );
  });

  it("8. suppresses redundant state broadcasts and inspectUnityProject scans on rapid double-buffered activeSlot flips", async () => {
    const { server, httpBase, cookie, workspace, project } = await startTestServer();
    await fetch(`${httpBase}/api/projects/${project.id}/plugins/unity-preview/live/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        carrier: "editor_attach",
        width: 1280,
        height: 720,
      }),
    });

    const attachPath = path.join(workspace, ".gamestudio", "unity-previews", "live-attach.json");
    const bridge = await connectMockBridge(attachPath, {
      nativePluginLoaded: true,
      nativeSurfaceCapable: true,
      hwEncoderAvailable: false,
      graphicsApi: "Metal",
    });
    cleanups.push(async () => bridge.close());

    const localClient = await openWsClient(httpBase, cookie, {
      projectId: project.id,
      clientKind: "desktop_local",
      binaryFrames: "1",
      supportsWebCodecs: "1",
      supportsMseH264: "1",
    });

    await waitFor(
      () => localClient.lastSubscriberState()?.captureMode === "native_surface",
      "native_surface negotiated before slot flip storm",
    );

    const inspectSpy = vi.spyOn(server.ctx.unityPreviewService, "inspectUnityProject");
    const baseSurface = {
      kind: "macos_iosurface" as const,
      surfaceId: 101,
      secondarySurfaceId: 102,
      activeSlot: 0 as 0 | 1,
      sharedName: null,
      width: 1280,
      height: 720,
      pixelFormat: "bgra8" as const,
      flippedY: false,
      generation: 1,
      pid: 4321,
    };

    const stateCountBefore = localClient.jsonEvents.filter((e) => e.type === "state").length;
    bridge.sendJson({ type: "surface_ready", ...baseSurface });
    await waitFor(
      () =>
        localClient.jsonEvents.filter((e) => e.type === "state").length >=
        stateCountBefore + 1,
      "initial surface_ready broadcasts state",
    );

    const stateCountAfterFirst = localClient.jsonEvents.filter((e) => e.type === "state").length;
    const inspectCountAfterFirst = inspectSpy.mock.calls.length;

    // 30 rapid double-buffer activeSlot flips must not trigger WS state broadcasts or filesystem rescans
    for (let i = 1; i <= 30; i++) {
      bridge.sendJson({
        type: "surface_ready",
        ...baseSurface,
        activeSlot: (i % 2) as 0 | 1,
      });
    }
    await new Promise((r) => setTimeout(r, 120));

    expect(localClient.jsonEvents.filter((e) => e.type === "state").length).toBe(
      stateCountAfterFirst,
    );
    expect(inspectSpy.mock.calls.length).toBe(inspectCountAfterFirst);

    // Explicit HTTP status call still reflects the latest activeSlot (30 % 2 === 0 -> 0)
    bridge.sendJson({ type: "surface_ready", ...baseSurface, activeSlot: 1 });
    await waitFor(async () => {
      const res = await fetch(
        `${httpBase}/api/projects/${project.id}/plugins/unity-preview/live/status`,
        { headers: { Cookie: cookie } },
      );
      const status = (await res.json()) as UnityLiveStatus;
      return status.nativeSurface?.activeSlot === 1;
    }, "status reflects latest flipped activeSlot");

    // Bumping generation MUST immediately broadcast a state event (reusing cached inspection)
    const stateCountBeforeGenBump = localClient.jsonEvents.filter(
      (e) => e.type === "state",
    ).length;
    bridge.sendJson({
      type: "surface_ready",
      ...baseSurface,
      activeSlot: 1,
      generation: 2,
    });
    await waitFor(
      () =>
        localClient.jsonEvents.filter((e) => e.type === "state").length ===
        stateCountBeforeGenBump + 1,
      "generation bump broadcasts state immediately",
    );
  });
});
