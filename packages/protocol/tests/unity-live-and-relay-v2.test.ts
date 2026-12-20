import { describe, expect, it } from "vitest";
import {
  decodeRelayBinaryFrame,
  encodeRelayBinaryFrame,
  isGsufNonKeyframePacket,
  RELAY_BINARY_FRAME_MAGIC,
  RELAY_BINARY_KIND_WS_FORWARD,
  RELAY_PROTOCOL_VERSION,
  RelayTunnelMessageSchema,
  RelayTunnelRegisteredMessageSchema,
  RelayTunnelRegisterMessageSchema,
  UNITY_LIVE_CODEC_ID_H264,
  UNITY_LIVE_CODEC_ID_JPEG,
  UNITY_LIVE_FRAME_FLAG_KEYFRAME,
  UNITY_LIVE_FRAME_FLAG_SPS_PPS,
  UNITY_LIVE_FRAME_HEADER_BYTES,
  UNITY_LIVE_FRAME_MAGIC,
  UNITY_LIVE_MAX_DIMENSION,
  UnityLiveCaptureModeSchema,
  UnityLiveClientWsMessageSchema,
  UnityLiveControlBodySchema,
  UnityLiveServerWsEventSchema,
  UnityLiveStartBodySchema,
  UnityLiveStatusSchema,
  UnityLiveTransportSchema,
  UnityNativeSurfaceInfoSchema,
} from "../src/index.js";

function makeGsufPacket(options: {
  codecId?: number;
  width?: number;
  height?: number;
  flags?: number;
  payload?: Uint8Array;
}): Uint8Array {
  const payload = options.payload ?? new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x65]);
  const buf = new Uint8Array(UNITY_LIVE_FRAME_HEADER_BYTES + payload.byteLength);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  view.setUint32(0, UNITY_LIVE_FRAME_MAGIC, false);
  view.setUint8(4, 1);
  view.setUint8(5, options.codecId ?? UNITY_LIVE_CODEC_ID_H264);
  view.setUint16(6, options.width ?? 1920, false);
  view.setUint16(8, options.height ?? 1080, false);
  view.setUint16(10, options.flags ?? 0, false);
  view.setUint32(12, payload.byteLength, false);
  buf.set(payload, UNITY_LIVE_FRAME_HEADER_BYTES);
  return buf;
}

describe("Unity Live Preview v3.1 dual-transport schemas", () => {
  it("validates UnityLiveStartBodySchema up to 4K/120fps and preserves defaults for {}", () => {
    const defaults = UnityLiveStartBodySchema.parse({});
    expect(defaults).toEqual({
      codec: "jpeg",
      fps: 24,
      quality: 75,
      width: 1280,
      height: 720,
      rebuildPlayer: false,
      launchEditor: false,
      transport: "auto",
      streamWidth: 1920,
      streamHeight: 1080,
      streamFps: 60,
      bitrateKbps: 4500,
    });

    const max4k = UnityLiveStartBodySchema.parse({
      width: 3840,
      height: 2160,
      fps: 120,
      transport: "auto",
      streamWidth: 1920,
      streamHeight: 1080,
      streamFps: 60,
      bitrateKbps: 6000,
    });
    expect(max4k.width).toBe(3840);
    expect(max4k.height).toBe(2160);
    expect(max4k.fps).toBe(120);
    expect(max4k.transport).toBe("auto");
    expect(max4k.streamWidth).toBe(1920);
    expect(max4k.streamHeight).toBe(1080);
    expect(max4k.streamFps).toBe(60);
    expect(max4k.bitrateKbps).toBe(6000);

    expect(UNITY_LIVE_MAX_DIMENSION).toBe(5120);
    expect(UnityLiveStartBodySchema.safeParse({ width: 160, height: 120, fps: 5, bitrateKbps: 500 }).success).toBe(true);
    expect(UnityLiveStartBodySchema.safeParse({ width: 1206, height: 2622, streamWidth: 1206, streamHeight: 2622 }).success).toBe(true);
    expect(UnityLiveStartBodySchema.safeParse({ width: 1644, height: 3840, streamWidth: 1644, streamHeight: 3840 }).success).toBe(true);
    expect(UnityLiveStartBodySchema.safeParse({ width: 5120, height: 1440, streamWidth: 5120, streamHeight: 1440 }).success).toBe(true);
    expect(UnityLiveStartBodySchema.safeParse({ bitrateKbps: 25000 }).success).toBe(true);
    expect(UnityLiveStartBodySchema.safeParse({ bitrateKbps: 499 }).success).toBe(false);
    expect(UnityLiveStartBodySchema.safeParse({ bitrateKbps: 25001 }).success).toBe(false);
    expect(UnityLiveStartBodySchema.safeParse({ fps: 121 }).success).toBe(false);
    expect(UnityLiveStartBodySchema.safeParse({ width: 5121 }).success).toBe(false);
    expect(UnityLiveStartBodySchema.safeParse({ height: 5121 }).success).toBe(false);
    expect(UnityLiveStartBodySchema.safeParse({ streamWidth: 5121 }).success).toBe(false);
    expect(UnityLiveStartBodySchema.safeParse({ streamHeight: 5121 }).success).toBe(false);

    const ctrl4k = UnityLiveControlBodySchema.parse({
      action: "set_resolution",
      width: 3840,
      height: 2160,
      fps: 120,
    });
    expect(ctrl4k.fps).toBe(120);
    expect(UnityLiveControlBodySchema.safeParse({ action: "set_resolution", width: 1206, height: 2622 }).success).toBe(true);
    expect(UnityLiveControlBodySchema.safeParse({ action: "set_resolution", width: 1644, height: 3840 }).success).toBe(true);
    expect(UnityLiveControlBodySchema.safeParse({ action: "set_resolution", width: 5120, height: 1440 }).success).toBe(true);
    expect(UnityLiveControlBodySchema.safeParse({ action: "set_resolution", width: 5121, height: 1440 }).success).toBe(false);
    expect(UnityLiveControlBodySchema.safeParse({ action: "set_resolution", width: 1644, height: 5121 }).success).toBe(false);
    expect(UnityLiveControlBodySchema.safeParse({ action: "set_quality", width: 160, height: 120 }).success).toBe(true);
  });

  it("validates UnityLiveStatusSchema for both legacy v2 and v3 native_surface/hw_h264 payloads", () => {
    expect(UNITY_LIVE_FRAME_FLAG_KEYFRAME).toBe(1);
    expect(UNITY_LIVE_FRAME_FLAG_SPS_PPS).toBe(2);
    expect(UnityLiveTransportSchema.options).toEqual([
      "auto",
      "native_surface",
      "hw_h264",
      "mjpeg_binary",
    ]);
    expect(UnityLiveCaptureModeSchema.options).toEqual([
      "off",
      "native_surface",
      "hw_h264",
      "mjpeg_binary",
      "native_and_h264",
      "native_and_mjpeg",
    ]);

    const legacyV2Status = UnityLiveStatusSchema.parse({
      projectId: "proj-1",
      state: "streaming",
      carrier: "standalone_player",
      codec: "jpeg",
      supportedCodecs: ["jpeg", "h264"],
      fps: 24,
      targetFps: 24,
      quality: 75,
      width: 1280,
      height: 720,
      sceneName: "Assets/Scenes/Main.unity",
      isPlaying: true,
      isPaused: false,
      subscribers: 1,
      bridgeConnected: true,
      editorRunning: false,
      standalonePlayerReady: true,
      standalonePlayerPath: "/tmp/player.app",
      bridgeInstalled: true,
      lastFrameAt: 1700000000000,
      error: null,
    });
    expect(legacyV2Status.state).toBe("streaming");
    expect(UnityLiveStatusSchema.safeParse({ ...legacyV2Status, width: 1644, height: 3840 }).success).toBe(true);
    expect(UnityLiveStatusSchema.safeParse({ ...legacyV2Status, width: 5120, height: 1440 }).success).toBe(true);
    expect(UnityLiveStatusSchema.safeParse({ ...legacyV2Status, width: 5121, height: 1440 }).success).toBe(false);
    expect(UnityLiveStatusSchema.safeParse({ ...legacyV2Status, width: 1644, height: 5121 }).success).toBe(false);

    const v3Status = UnityLiveStatusSchema.parse({
      ...legacyV2Status,
      codec: "h264",
      targetFps: 120,
      width: 3840,
      height: 2160,
      transport: "native_surface",
      requestedTransport: "auto",
      captureMode: "native_and_h264",
      nativePluginLoaded: true,
      hwEncoderAvailable: true,
      hwEncoderName: "VideoToolbox H.264",
      graphicsApi: "Metal",
      nativeSurface: {
        kind: "macos_iosurface",
        surfaceId: 42,
        secondarySurfaceId: 43,
        activeSlot: 0,
        sharedName: null,
        width: 2560,
        height: 1440,
        pixelFormat: "bgra8",
        flippedY: true,
        generation: 3,
        pid: 999,
      },
    });
    expect(v3Status.captureMode).toBe("native_and_h264");
    expect(v3Status.nativeSurface?.surfaceId).toBe(42);

    const winSurface = UnityNativeSurfaceInfoSchema.parse({
      kind: "windows_dxgi_named",
      surfaceId: null,
      sharedName: "Local\\GameStudioUnitySurface_proj1_1",
      width: 1920,
      height: 1080,
      pixelFormat: "bgra8",
      flippedY: false,
      generation: 1,
      pid: 4321,
    });
    expect(winSurface.kind).toBe("windows_dxgi_named");
  });

  it("validates enriched WS client messages and subscriber_state server event", () => {
    const sub = UnityLiveClientWsMessageSchema.parse({
      type: "subscribe",
      projectId: "proj-1",
      preferredCodec: "h264",
      clientKind: "desktop_local",
      preferredTransport: "auto",
      supportsWebCodecs: true,
      supportsMseH264: true,
      binaryFrames: true,
    });
    expect(sub.type).toBe("subscribe");

    const setTransport = UnityLiveClientWsMessageSchema.parse({
      type: "set_transport",
      transport: "hw_h264",
    });
    expect(setTransport.type).toBe("set_transport");

    const reqKeyframe = UnityLiveClientWsMessageSchema.parse({
      type: "request_keyframe",
    });
    expect(reqKeyframe.type).toBe("request_keyframe");

    const subState = UnityLiveServerWsEventSchema.parse({
      type: "subscriber_state",
      effectiveTransport: "native_surface",
      captureMode: "native_and_h264",
    });
    expect(subState.type).toBe("subscriber_state");
  });
});

describe("Relay Binary Tunnel v2 GSRB frame codec & capabilities", () => {
  it("encodes and decodes GSRB frames cleanly and rejects malformed inputs", () => {
    expect(RELAY_BINARY_FRAME_MAGIC).toBe(0x47535242);
    expect(RELAY_BINARY_KIND_WS_FORWARD).toBe(1);

    const payload = new Uint8Array([0x47, 0x53, 0x55, 0x46, 0x01, 0x02, 0xaa, 0xbb]);
    const encoded = encodeRelayBinaryFrame("conn-42", payload);

    // Verify 8-byte header layout
    const headerView = new DataView(encoded.buffer, encoded.byteOffset, encoded.byteLength);
    expect(headerView.getUint32(0, false)).toBe(0x47535242);
    expect(headerView.getUint8(4)).toBe(1);
    expect(headerView.getUint8(5)).toBe(1);
    expect(headerView.getUint16(6, false)).toBe("conn-42".length);

    const decoded = decodeRelayBinaryFrame(encoded);
    expect(decoded).not.toBeNull();
    expect(decoded?.version).toBe(1);
    expect(decoded?.kind).toBe(RELAY_BINARY_KIND_WS_FORWARD);
    expect(decoded?.connId).toBe("conn-42");
    expect(Array.from(decoded!.payload)).toEqual(Array.from(payload));

    // Works on Uint8Array subarray with non-zero byteOffset
    const padded = new Uint8Array(encoded.byteLength + 10);
    padded.set(encoded, 5);
    const sliced = padded.subarray(5, 5 + encoded.byteLength);
    const decodedSliced = decodeRelayBinaryFrame(sliced);
    expect(decodedSliced?.connId).toBe("conn-42");
    expect(Array.from(decodedSliced!.payload)).toEqual(Array.from(payload));

    // Rejects wrong magic
    const badMagic = new Uint8Array(encoded);
    badMagic[0] = 0x00;
    expect(decodeRelayBinaryFrame(badMagic)).toBeNull();

    // Rejects truncated header or truncated connId
    expect(decodeRelayBinaryFrame(encoded.subarray(0, 7))).toBeNull();
    expect(decodeRelayBinaryFrame(encoded.subarray(0, 10))).toBeNull();
  });

  it("classifies GSUF keyframe vs delta frames in isGsufNonKeyframePacket", () => {
    const h264Delta = makeGsufPacket({ codecId: UNITY_LIVE_CODEC_ID_H264, flags: 0 });
    expect(isGsufNonKeyframePacket(h264Delta)).toBe(true);

    const h264Idr = makeGsufPacket({
      codecId: UNITY_LIVE_CODEC_ID_H264,
      flags: UNITY_LIVE_FRAME_FLAG_KEYFRAME | UNITY_LIVE_FRAME_FLAG_SPS_PPS,
    });
    expect(isGsufNonKeyframePacket(h264Idr)).toBe(false);

    const jpegKeyframe = makeGsufPacket({
      codecId: UNITY_LIVE_CODEC_ID_JPEG,
      flags: UNITY_LIVE_FRAME_FLAG_KEYFRAME,
    });
    expect(isGsufNonKeyframePacket(jpegKeyframe)).toBe(false);

    // Non-GSUF payload or short packet must return false (never drop control/unknown binary)
    expect(isGsufNonKeyframePacket(new Uint8Array([1, 2, 3, 4]))).toBe(false);
    expect(isGsufNonKeyframePacket(new TextEncoder().encode("{\"type\":\"pong\"}"))).toBe(false);
  });

  it("supports both legacy v1 and v2 capability-negotiated tunnel register messages", () => {
    expect(RELAY_PROTOCOL_VERSION).toBe(1);

    const legacyReg = RelayTunnelRegisterMessageSchema.parse({
      type: "tunnel.register",
      protocolVersion: 1,
      nodeId: "mac-mini-01",
      nodeName: "Mac mini",
      authSecret: "secret-12345",
      clientAccessToken: "token-1234567890",
    });
    expect(legacyReg.capabilities).toBeUndefined();

    const v2Reg = RelayTunnelRegisterMessageSchema.parse({
      type: "tunnel.register",
      protocolVersion: 1,
      nodeId: "mac-mini-01",
      nodeName: "Mac mini",
      authSecret: "secret-12345",
      clientAccessToken: "token-1234567890",
      capabilities: { binaryWsFrames: true },
    });
    expect(v2Reg.capabilities?.binaryWsFrames).toBe(true);

    const legacyAck = RelayTunnelRegisteredMessageSchema.parse({
      type: "tunnel.registered",
      nodeId: "mac-mini-01",
      sessionId: "sess-1",
      heartbeatIntervalMs: 25000,
      serverTime: 1700000000000,
    });
    expect(legacyAck.negotiatedCapabilities).toBeUndefined();

    const v2Ack = RelayTunnelRegisteredMessageSchema.parse({
      type: "tunnel.registered",
      nodeId: "mac-mini-01",
      sessionId: "sess-1",
      heartbeatIntervalMs: 25000,
      serverTime: 1700000000000,
      negotiatedCapabilities: { binaryWsFrames: true },
    });
    expect(v2Ack.negotiatedCapabilities?.binaryWsFrames).toBe(true);

    expect(RelayTunnelMessageSchema.safeParse(v2Reg).success).toBe(true);
    expect(RelayTunnelMessageSchema.safeParse(v2Ack).success).toBe(true);
  });
});
