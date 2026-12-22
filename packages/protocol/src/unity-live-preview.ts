import { z } from "zod";
import { UNITY_GAME_PREVIEW_PLUGIN_ID } from "./plugins.js";

/** Unity 原生实时画面推流 WebSocket 通道路径（挂载在通用插件 WS 网关下） */
export const UNITY_LIVE_WS_CHANNEL = "live";
export const UNITY_LIVE_WS_PATH = `/ws/plugins/${UNITY_GAME_PREVIEW_PLUGIN_ID}/${UNITY_LIVE_WS_CHANNEL}`;

/** Unity 原生实时预览 Worker MCP 服务名称（严格仅对 Worker/QA 开放，禁止注入总控） */
export const UNITY_LIVE_MCP_SERVER_NAME = "gs-unity-preview";

/**
 * 二进制帧协议常量（GameStudio Unity Live Bridge v1）：
 * 16 字节大端头：
 * - [0..3] Magic: "GSUF" (0x47, 0x53, 0x55, 0x46)
 * - [4]    Version: 1
 * - [5]    Codec: 1 = JPEG, 2 = H264_ANNEX_B (Phase 2 WebCodecs)
 * - [6..7] Width (uint16 BE)
 * - [8..9] Height (uint16 BE)
 * - [10..11] Flags (bit0 = keyframe, bit1 = sps_pps_prepended)
 * - [12..15] Payload Length (uint32 BE)
 * 后接 Payload 字节流（JPEG 图像或 H.264 Annex-B NAL 单元）。
 */
export const UNITY_LIVE_FRAME_MAGIC = 0x47535546; // "GSUF"
export const UNITY_LIVE_FRAME_HEADER_BYTES = 16;
export const UNITY_LIVE_CODEC_ID_JPEG = 1;
export const UNITY_LIVE_CODEC_ID_H264 = 2;
export const UNITY_LIVE_FRAME_FLAG_KEYFRAME = 1;
export const UNITY_LIVE_FRAME_FLAG_SPS_PPS = 2;
export const UNITY_LIVE_MAX_DIMENSION = 5120;

export const UnityLiveCarrierSchema = z.enum([
  "editor_attach",
  "standalone_player",
]);
export type UnityLiveCarrier = z.infer<typeof UnityLiveCarrierSchema>;

export const UnityLiveCodecSchema = z.enum(["jpeg", "h264"]);
export type UnityLiveCodec = z.infer<typeof UnityLiveCodecSchema>;

export const UnityLiveTransportSchema = z.enum([
  "auto",
  "native_surface",
  "hw_h264",
  "mjpeg_binary",
]);
export type UnityLiveTransport = z.infer<typeof UnityLiveTransportSchema>;

export const UnityLiveCaptureModeSchema = z.enum([
  "off",
  "native_surface",
  "hw_h264",
  "mjpeg_binary",
  "native_and_h264",
  "native_and_mjpeg",
]);
export type UnityLiveCaptureMode = z.infer<typeof UnityLiveCaptureModeSchema>;

export const UnityLiveClientKindSchema = z.enum([
  "desktop_local",
  "remote_web",
]);
export type UnityLiveClientKind = z.infer<typeof UnityLiveClientKindSchema>;

export const UnityNativeSurfaceInfoSchema = z.object({
  kind: z.enum(["macos_iosurface", "windows_dxgi_named"]),
  surfaceId: z.number().int().nonnegative().nullable(),
  secondarySurfaceId: z.number().int().nonnegative().nullable().optional(),
  activeSlot: z.union([z.literal(0), z.literal(1)]).optional(),
  sharedName: z.string().nullable(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  pixelFormat: z.enum(["bgra8", "rgba8"]),
  flippedY: z.boolean(),
  generation: z.number().int().nonnegative(),
  pid: z.number().int().nonnegative(),
});
export type UnityNativeSurfaceInfo = z.infer<typeof UnityNativeSurfaceInfoSchema>;

export const UnityLiveSessionStateSchema = z.enum([
  "idle",
  "preparing",
  "building_player",
  "starting",
  "streaming",
  "paused",
  "error",
]);
export type UnityLiveSessionState = z.infer<typeof UnityLiveSessionStateSchema>;

export const UnityLiveConsoleEntrySchema = z.object({
  id: z.number().int().nonnegative(),
  level: z.enum(["log", "warning", "error", "exception"]),
  message: z.string(),
  stackTrace: z.string().optional(),
  ts: z.number(),
});
export type UnityLiveConsoleEntry = z.infer<typeof UnityLiveConsoleEntrySchema>;

export const UnityLiveSafeAreaSchema = z.object({
  top: z.number().min(0).max(0.5),
  bottom: z.number().min(0).max(0.5),
  left: z.number().min(0).max(0.5),
  right: z.number().min(0).max(0.5),
  cutoutType: z
    .enum(["none", "dynamic_island", "notch", "punch_hole"])
    .optional(),
  profileId: z.string().trim().max(64).optional(),
});
export type UnityLiveSafeArea = z.infer<typeof UnityLiveSafeAreaSchema>;

export const UnityLiveStatusSchema = z.object({
  projectId: z.string(),
  state: UnityLiveSessionStateSchema,
  carrier: UnityLiveCarrierSchema.nullable(),
  codec: UnityLiveCodecSchema,
  supportedCodecs: z.array(UnityLiveCodecSchema),
  fps: z.number().nonnegative(),
  targetFps: z.number().int().min(1).max(120),
  quality: z.number().int().min(20).max(95),
  width: z.number().int().min(160).max(UNITY_LIVE_MAX_DIMENSION),
  height: z.number().int().min(120).max(UNITY_LIVE_MAX_DIMENSION),
  sceneName: z.string().nullable(),
  isPlaying: z.boolean(),
  isPaused: z.boolean(),
  autoEnterPlay: z.boolean().optional(),
  reconnecting: z.boolean().optional(),
  backgroundEditor: z.boolean().optional(),
  managedEditorRunning: z.boolean().optional(),
  subscribers: z.number().int().nonnegative(),
  bridgeConnected: z.boolean(),
  editorRunning: z.boolean(),
  standalonePlayerReady: z.boolean(),
  standalonePlayerPath: z.string().nullable(),
  standaloneBuildStale: z.boolean().optional(),
  standaloneBuildStaleReason: z.string().nullable().optional(),
  standaloneBuiltAt: z.number().int().nonnegative().nullable().optional(),
  editorLockActive: z.boolean().optional(),
  bridgeInstalled: z.boolean(),
  lastFrameAt: z.number().nullable(),
  error: z.string().nullable(),
  buildLogTail: z.array(z.string()).optional(),
  transport: UnityLiveTransportSchema.optional(),
  requestedTransport: UnityLiveTransportSchema.optional(),
  captureMode: UnityLiveCaptureModeSchema.optional(),
  nativePluginLoaded: z.boolean().optional(),
  hwEncoderAvailable: z.boolean().optional(),
  hwEncoderName: z.string().nullable().optional(),
  graphicsApi: z.string().nullable().optional(),
  nativeSurface: UnityNativeSurfaceInfoSchema.nullable().optional(),
});
export type UnityLiveStatus = z.infer<typeof UnityLiveStatusSchema>;

export const UnityLiveStartBodySchema = z.object({
  carrier: UnityLiveCarrierSchema.optional(),
  codec: UnityLiveCodecSchema.optional().default("jpeg"),
  fps: z.number().int().min(5).max(120).optional().default(24),
  quality: z.number().int().min(30).max(95).optional().default(75),
  width: z.number().int().min(160).max(UNITY_LIVE_MAX_DIMENSION).optional().default(1280),
  height: z.number().int().min(120).max(UNITY_LIVE_MAX_DIMENSION).optional().default(720),
  rebuildPlayer: z.boolean().optional().default(false),
  launchEditor: z.boolean().optional().default(false),
  autoEnterPlay: z.boolean().optional(),
  backgroundEditor: z.boolean().optional(),
  safeArea: UnityLiveSafeAreaSchema.optional(),
  editorPath: z.string().trim().max(500).optional(),
  sceneName: z.string().trim().max(260).optional(),
  transport: UnityLiveTransportSchema.optional().default("auto"),
  streamWidth: z.number().int().min(160).max(UNITY_LIVE_MAX_DIMENSION).optional().default(1920),
  streamHeight: z.number().int().min(120).max(UNITY_LIVE_MAX_DIMENSION).optional().default(1080),
  streamFps: z.number().int().min(5).max(120).optional().default(60),
  bitrateKbps: z.number().int().min(500).max(25000).optional().default(4500),
});
export type UnityLiveStartBody = z.infer<typeof UnityLiveStartBodySchema>;

export const UnityLiveControlBodySchema = z.object({
  action: z.enum([
    "play",
    "pause",
    "step",
    "load_scene",
    "set_quality",
    "set_resolution",
    "reload_scene",
    "exit_play",
    "refresh_assets",
    "open_visible_editor",
  ]),
  sceneName: z.string().trim().max(260).optional(),
  fps: z.number().int().min(5).max(120).optional(),
  quality: z.number().int().min(30).max(95).optional(),
  width: z.number().int().min(160).max(UNITY_LIVE_MAX_DIMENSION).optional(),
  height: z.number().int().min(120).max(UNITY_LIVE_MAX_DIMENSION).optional(),
  safeArea: UnityLiveSafeAreaSchema.optional(),
});
export type UnityLiveControlBody = z.infer<typeof UnityLiveControlBodySchema>;

const UnityLiveInputModifiersSchema = z.number().int().min(0).max(15).optional();
const UnityLivePointerTypeSchema = z.enum(["mouse", "touch", "pen"]).optional();
const UnityLivePointerIdSchema = z.number().int().min(0).max(65535).optional();
const UnityLivePressureSchema = z.number().min(0).max(1).optional();
const UnityLiveClickCountSchema = z.number().int().min(1).max(4).optional();

export const UnityLiveInputEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("pointer_move"),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    buttons: z.number().int().min(0).max(31).optional(),
    pointerId: UnityLivePointerIdSchema,
    pointerType: UnityLivePointerTypeSchema,
    modifiers: UnityLiveInputModifiersSchema,
    pressure: UnityLivePressureSchema,
  }),
  z.object({
    type: z.literal("pointer_down"),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    button: z.number().int().min(0).max(4).default(0),
    buttons: z.number().int().min(0).max(31).optional(),
    pointerId: UnityLivePointerIdSchema,
    pointerType: UnityLivePointerTypeSchema,
    clickCount: UnityLiveClickCountSchema,
    modifiers: UnityLiveInputModifiersSchema,
    pressure: UnityLivePressureSchema,
  }),
  z.object({
    type: z.literal("pointer_up"),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    button: z.number().int().min(0).max(4).default(0),
    buttons: z.number().int().min(0).max(31).optional(),
    pointerId: UnityLivePointerIdSchema,
    pointerType: UnityLivePointerTypeSchema,
    modifiers: UnityLiveInputModifiersSchema,
  }),
  z.object({
    type: z.literal("pointer_cancel"),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    button: z.number().int().min(0).max(4).optional(),
    pointerId: UnityLivePointerIdSchema,
    pointerType: UnityLivePointerTypeSchema,
    modifiers: UnityLiveInputModifiersSchema,
  }),
  z.object({
    type: z.literal("pointer_enter"),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    pointerId: UnityLivePointerIdSchema,
    pointerType: UnityLivePointerTypeSchema,
    modifiers: UnityLiveInputModifiersSchema,
  }),
  z.object({
    type: z.literal("pointer_leave"),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    pointerId: UnityLivePointerIdSchema,
    pointerType: UnityLivePointerTypeSchema,
    modifiers: UnityLiveInputModifiersSchema,
  }),
  z.object({
    type: z.literal("wheel"),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    deltaX: z.number(),
    deltaY: z.number(),
    deltaMode: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
    modifiers: UnityLiveInputModifiersSchema,
  }),
  z.object({
    type: z.literal("key_down"),
    code: z.string().min(1).max(64),
    key: z.string().max(32).optional(),
    repeat: z.boolean().optional(),
    modifiers: UnityLiveInputModifiersSchema,
    ctrlKey: z.boolean().optional(),
    shiftKey: z.boolean().optional(),
    altKey: z.boolean().optional(),
    metaKey: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("key_up"),
    code: z.string().min(1).max(64),
    key: z.string().max(32).optional(),
    modifiers: UnityLiveInputModifiersSchema,
    ctrlKey: z.boolean().optional(),
    shiftKey: z.boolean().optional(),
    altKey: z.boolean().optional(),
    metaKey: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("text_input"),
    text: z.string().min(1).max(200),
    modifiers: UnityLiveInputModifiersSchema,
  }),
  z.object({
    type: z.literal("focus_change"),
    focused: z.boolean(),
  }),
]);
export type UnityLiveInputEvent = z.infer<typeof UnityLiveInputEventSchema>;

export const UnityLiveClientWsMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("subscribe"),
    projectId: z.string().min(1),
    preferredCodec: UnityLiveCodecSchema.optional(),
    clientKind: UnityLiveClientKindSchema.optional(),
    preferredTransport: UnityLiveTransportSchema.optional(),
    supportsWebCodecs: z.boolean().optional(),
    supportsMseH264: z.boolean().optional(),
    binaryFrames: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("set_transport"),
    transport: UnityLiveTransportSchema,
  }),
  z.object({
    type: z.literal("request_keyframe"),
  }),
  z.object({
    type: z.literal("input"),
    event: UnityLiveInputEventSchema,
  }),
  z.object({
    type: z.literal("control"),
    command: UnityLiveControlBodySchema,
  }),
  z.object({
    type: z.literal("ping"),
  }),
]);
export type UnityLiveClientWsMessage = z.infer<typeof UnityLiveClientWsMessageSchema>;

export const UnityLiveServerWsEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("state"),
    status: UnityLiveStatusSchema,
  }),
  z.object({
    type: z.literal("subscriber_state"),
    effectiveTransport: UnityLiveTransportSchema,
    captureMode: UnityLiveCaptureModeSchema,
  }),
  z.object({
    type: z.literal("frame"),
    codec: UnityLiveCodecSchema,
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    keyframe: z.boolean().optional(),
    dataBase64: z.string(),
    ts: z.number(),
  }),
  z.object({
    type: z.literal("console"),
    entry: UnityLiveConsoleEntrySchema,
  }),
  z.object({
    type: z.literal("error"),
    message: z.string(),
  }),
  z.object({
    type: z.literal("pong"),
    ts: z.number(),
  }),
]);
export type UnityLiveServerWsEvent = z.infer<typeof UnityLiveServerWsEventSchema>;
