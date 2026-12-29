import { execFile, spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import {
  UNITY_GAME_PREVIEW_PLUGIN_ID,
  UNITY_LIVE_CODEC_ID_H264,
  UNITY_LIVE_CODEC_ID_JPEG,
  UNITY_LIVE_FRAME_FLAG_KEYFRAME,
  UNITY_LIVE_FRAME_HEADER_BYTES,
  UNITY_LIVE_FRAME_MAGIC,
  UNITY_LIVE_MAX_DIMENSION,
  UnityLiveControlBodySchema,
  UnityLiveInputEventSchema,
  UnityNativeSurfaceInfoSchema,
  type UnityLiveCaptureMode,
  type UnityLiveCarrier,
  type UnityLiveClientKind,
  type UnityLiveCodec,
  type UnityLiveConsoleEntry,
  type UnityLiveControlBody,
  type UnityLiveInputEvent,
  type UnityLiveSafeArea,
  type UnityLiveServerWsEvent,
  type UnityLiveSessionState,
  type UnityLiveStartBody,
  type UnityLiveStatus,
  type UnityLiveTransport,
  type UnityNativeSurfaceInfo,
} from "@gamestudio/protocol";
import type { ServerConfig } from "../../config.js";
import { killPosixProcessTree } from "../../scheduling/acp-client.js";
import { ServiceError } from "../../services/json-helpers.js";
import type { ProjectService } from "../../services/project-service.js";
import type { StudioPluginService } from "../../services/studio-plugin-service.js";
import {
  getCachedUnityEditorLockActive,
  isUnityEditorProcessLockActive,
  refreshUnityEditorLockActive,
  type UnityPreviewService,
} from "../../services/unity-preview-service.js";
import {
  UNITY_UPM_PACKAGE_NAME,
  computeNativePluginSha256,
  computeUnityBridgeRuntimeSha256,
  ensureUnityLiveBridgeInstalled,
} from "./bridge-generator.js";
import type { StudioPluginAgentCallerContext } from "../types.js";

const execFileAsync = promisify(execFile);

const BRIDGE_CHANNEL_JSON = 1;
const BRIDGE_CHANNEL_VIDEO = 2;
const MAX_BRIDGE_PACKET_BYTES = 16 * 1024 * 1024;
const MAX_CONSOLE_ENTRIES = 200;
const DEFAULT_IDLE_TIMEOUT_MS = 300_000;
const MAX_VIDEO_BUFFERED_BYTES = 2 * 1024 * 1024;
const MJPEG_MAX_WIDTH = 1280;
const MJPEG_MAX_HEIGHT = 720;
const MJPEG_MAX_FPS = 24;
const H264_MAX_WIDTH = 3840;
const H264_MAX_HEIGHT = 2160;
const DEFAULT_SNAPSHOT_TIMEOUT_MS = 3_000;
const INSPECTION_CACHE_TTL_MS = 2_000;

function isDoubleBufferedActiveSlotOnlyFlip(
  prev: UnityNativeSurfaceInfo | null,
  next: UnityNativeSurfaceInfo,
): boolean {
  if (
    !prev ||
    prev.kind !== "macos_iosurface" ||
    next.kind !== "macos_iosurface"
  ) {
    return false;
  }
  if (
    typeof next.surfaceId !== "number" ||
    next.surfaceId <= 0 ||
    typeof next.secondarySurfaceId !== "number" ||
    next.secondarySurfaceId <= 0 ||
    next.secondarySurfaceId === next.surfaceId
  ) {
    return false;
  }
  return (
    prev.surfaceId === next.surfaceId &&
    prev.secondarySurfaceId === next.secondarySurfaceId &&
    (prev.sharedName ?? null) === (next.sharedName ?? null) &&
    prev.width === next.width &&
    prev.height === next.height &&
    prev.pixelFormat === next.pixelFormat &&
    prev.flippedY === next.flippedY &&
    prev.generation === next.generation &&
    prev.pid === next.pid
  );
}

export interface UnityLiveSubscriberOptions {
  clientKind?: UnityLiveClientKind;
  preferredTransport?: UnityLiveTransport;
  supportsWebCodecs?: boolean;
  supportsMseH264?: boolean;
  binaryFrames?: boolean;
  onBinaryFrame?: (gsufPacket: Buffer) => void;
  getBufferedAmount?: () => number;
}

export interface UnityLiveSubscriberPreferencesPatch {
  clientKind?: UnityLiveClientKind;
  preferredTransport?: UnityLiveTransport;
  supportsWebCodecs?: boolean;
  supportsMseH264?: boolean;
  binaryFrames?: boolean;
}

export type UnityLiveSubscriberHandle = (() => void) & {
  unsubscribe: () => void;
  updatePreferences: (patch: UnityLiveSubscriberPreferencesPatch) => void;
  requestKeyframe: () => void;
};

interface LiveSubscriber {
  id: number;
  listener: (ev: UnityLiveServerWsEvent) => void;
  clientKind: UnityLiveClientKind;
  preferredTransport: UnityLiveTransport;
  supportsWebCodecs: boolean;
  supportsMseH264: boolean;
  binaryFrames: boolean;
  onBinaryFrame?: (gsufPacket: Buffer) => void;
  getBufferedAmount?: () => number;
  effectiveTransport: UnityLiveTransport;
  awaitingKeyframe: boolean;
}

interface PendingSnapshot {
  resolve: (snap: { width: number; height: number; buffer: Buffer; ts: number }) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export function buildUnityBridgeJsonPacket(payload: Record<string, unknown>): Buffer {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  const out = Buffer.allocUnsafe(5 + body.length);
  out.writeUInt8(BRIDGE_CHANNEL_JSON, 0);
  out.writeUInt32BE(body.length, 1);
  body.copy(out, 5);
  return out;
}

export function buildUnityBridgeVideoPacket(params: {
  codecId: number;
  width: number;
  height: number;
  keyframe?: boolean;
  payload: Buffer;
}): Buffer {
  const bodyLen = UNITY_LIVE_FRAME_HEADER_BYTES + params.payload.length;
  const out = Buffer.allocUnsafe(5 + bodyLen);
  out.writeUInt8(BRIDGE_CHANNEL_VIDEO, 0);
  out.writeUInt32BE(bodyLen, 1);
  out.writeUInt32BE(UNITY_LIVE_FRAME_MAGIC, 5);
  out.writeUInt8(1, 9);
  out.writeUInt8(params.codecId, 10);
  out.writeUInt16BE(params.width, 11);
  out.writeUInt16BE(params.height, 13);
  out.writeUInt16BE(params.keyframe === false ? 0 : 1, 15);
  out.writeUInt32BE(params.payload.length, 17);
  params.payload.copy(out, 21);
  return out;
}

export interface UnityLiveManagedEditorHandle {
  pid?: number | null;
  stop: () => Promise<void>;
}

export interface UnityLiveHooks {
  buildStandalonePlayer?: (params: {
    projectId: string;
    unityProjectPath: string;
    editorPath: string;
    outputPath: string;
    onLog: (line: string) => void;
  }) => Promise<void>;
  spawnStandalonePlayer?: (params: {
    projectId: string;
    executablePath: string;
    cwd: string;
    args: string[];
    env?: Record<string, string>;
  }) => Promise<{ stop: () => Promise<void> }>;
  launchUnityEditor?: (params: {
    projectId: string;
    unityProjectPath: string;
    editorPath: string;
    args: string[];
    env: Record<string, string>;
    backgroundEditor: boolean;
    logPath: string | null;
  }) => Promise<UnityLiveManagedEditorHandle | void>;
}

interface ProjectLiveSession {
  projectId: string;
  state: UnityLiveSessionState;
  carrier: UnityLiveCarrier | null;
  codec: UnityLiveCodec;
  targetFps: number;
  measuredFps: number;
  frameTimestamps: number[];
  quality: number;
  width: number;
  height: number;
  streamWidth: number;
  streamHeight: number;
  streamFps: number;
  bitrateKbps: number;
  requestedTransport: UnityLiveTransport;
  captureMode: UnityLiveCaptureMode;
  nativePluginLoaded: boolean;
  nativeSurfaceCapable: boolean;
  hwEncoderAvailable: boolean;
  hwEncoderName: string | null;
  graphicsApi: string | null;
  nativeSurface: UnityNativeSurfaceInfo | null;
  sceneName: string | null;
  isPlaying: boolean;
  isPaused: boolean;
  autoEnterPlay: boolean;
  backgroundEditor: boolean;
  reconnecting: boolean;
  safeArea: UnityLiveSafeArea | null;
  requestedSceneName: string | null;
  lastEditorPath: string | null;
  token: string;
  tcpServer: net.Server | null;
  tcpPort: number | null;
  bridgeSocket: net.Socket | null;
  bridgeAuthenticated: boolean;
  attachFilePath: string | null;
  playerHandle: { stop: () => Promise<void> } | null;
  managedEditorHandle: { pid: number | null; stop: () => Promise<void> } | null;
  managedEditorLogPath: string | null;
  managedEditorUnityDir: string | null;
  managedEditorStopping: boolean;
  buildProcess: ChildProcess | null;
  buildLogTail: string[];
  lastFrame: {
    codec: UnityLiveCodec;
    width: number;
    height: number;
    keyframe: boolean;
    buffer: Buffer;
    ts: number;
  } | null;
  lastJpegFrame: {
    width: number;
    height: number;
    buffer: Buffer;
    ts: number;
  } | null;
  lastKeyframePacket: Buffer | null;
  lastKeyframeReqAt: number;
  lastSentStreamModeKey: string | null;
  lastSentStreamingActive: boolean | null;
  pendingSnapshots: Map<string, PendingSnapshot>;
  consoleEntries: UnityLiveConsoleEntry[];
  nextConsoleId: number;
  subscribers: Set<LiveSubscriber>;
  nextSubscriberId: number;
  idleTimer: ReturnType<typeof setTimeout> | null;
  error: string | null;
  cachedInspection: {
    editorRunning: boolean;
    editorLockActive: boolean;
    bridgeInstalled: boolean;
    standalonePlayerReady: boolean;
    standalonePlayerPath: string | null;
    standaloneBuildStale: boolean;
    standaloneBuildStaleReason: string | null;
    standaloneBuiltAt: number | null;
    updatedAt: number;
  } | null;
}

export function fitWithinBoxPreservingAspect(
  w: number,
  h: number,
  maxW: number,
  maxH: number,
): { width: number; height: number } {
  const safeMaxW = Math.max(160, Math.floor(maxW / 2) * 2);
  const safeMaxH = Math.max(120, Math.floor(maxH / 2) * 2);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return {
      width: Math.min(1280, safeMaxW),
      height: Math.min(720, safeMaxH),
    };
  }
  const scale = Math.min(1, safeMaxW / w, safeMaxH / h);
  const scaledW = Math.round((w * scale) / 2) * 2;
  const scaledH = Math.round((h * scale) / 2) * 2;
  return {
    width: Math.min(safeMaxW, Math.max(160, scaledW)),
    height: Math.min(safeMaxH, Math.max(120, scaledH)),
  };
}

function resolveDisplaySafeInitialSize(
  defaultW?: number | null,
  defaultH?: number | null,
): { width: number; height: number } {
  if (!defaultW || !defaultH || defaultW <= 0 || defaultH <= 0) {
    return { width: 1280, height: 720 };
  }
  if (defaultH > defaultW) {
    return fitWithinBoxPreservingAspect(defaultW, defaultH, 960, 960);
  }
  return fitWithinBoxPreservingAspect(defaultW, defaultH, 1280, 720);
}

function resolveStandaloneBuildOutputTarget(
  storageRoot: string,
  platform: NodeJS.Platform = process.platform,
): { outputPath: string; executablePath: string } {
  const dir = path.join(storageRoot, "standalone-player");
  if (platform === "darwin") {
    const appPath = path.join(dir, "GameStudioPreviewPlayer.app");
    return {
      outputPath: appPath,
      executablePath: path.join(appPath, "Contents", "MacOS", "GameStudioPreviewPlayer"),
    };
  }
  if (platform === "win32") {
    const exe = path.join(dir, "GameStudioPreviewPlayer.exe");
    return { outputPath: exe, executablePath: exe };
  }
  const bin = path.join(dir, "GameStudioPreviewPlayer.x86_64");
  return { outputPath: bin, executablePath: bin };
}

function resolveActualMacExecutable(appBundlePath: string, defaultExec: string): string {
  if (fs.existsSync(defaultExec)) return defaultExec;
  const macOsDir = path.join(appBundlePath, "Contents", "MacOS");
  if (fs.existsSync(macOsDir)) {
    try {
      const files = fs.readdirSync(macOsDir);
      for (const f of files) {
        const full = path.join(macOsDir, f);
        if (fs.statSync(full).isFile()) {
          return full;
        }
      }
    } catch {
      // ignore
    }
  }
  return defaultExec;
}

const BRIDGE_FINGERPRINT_FILENAME = ".bridge-fingerprint.json";
const PROJECT_FP_MAX_DEPTH = 8;
const PROJECT_FP_MAX_FILES = 4000;

interface StandaloneFingerprintPayload {
  runtimeCsSha256?: string;
  projectFingerprint?: string;
  projectLatestMtimeMs?: number;
  builtAt?: number;
}

function resolveBridgeFingerprintPath(storageRoot: string): string {
  return path.join(storageRoot, "standalone-player", BRIDGE_FINGERPRINT_FILENAME);
}

export function computeUnityProjectContentFingerprint(unityProjectPath: string): {
  fingerprint: string;
  latestMtimeMs: number;
  fileCount: number;
} {
  const entries: Array<{ rel: string; size: number; mtimeMs: number }> = [];
  let latestMtimeMs = 0;

  const recordFile = (rel: string, fullPath: string) => {
    try {
      const st = fs.statSync(fullPath);
      if (!st.isFile()) return;
      const mtimeMs = Math.trunc(st.mtimeMs);
      if (mtimeMs > latestMtimeMs) latestMtimeMs = mtimeMs;
      entries.push({ rel, size: st.size, mtimeMs });
    } catch {
      // ignore vanished files
    }
  };

  const walkDir = (baseDir: string, relPrefix: string) => {
    if (!fs.existsSync(baseDir)) return;
    const queue: Array<{ dir: string; depth: number }> = [{ dir: baseDir, depth: 0 }];
    while (queue.length > 0 && entries.length < PROJECT_FP_MAX_FILES) {
      const cur = queue.shift()!;
      let dirents: fs.Dirent[];
      try {
        dirents = fs.readdirSync(cur.dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const d of dirents) {
        if (entries.length >= PROJECT_FP_MAX_FILES) break;
        if (d.name.startsWith(".")) continue;
        if (
          relPrefix === "Assets" &&
          (d.name === "GameStudioPreviewBridge" ||
            d.name === "GameStudioPreviewBridge.meta")
        ) {
          continue;
        }
        const full = path.join(cur.dir, d.name);
        if (d.isDirectory()) {
          if (cur.depth < PROJECT_FP_MAX_DEPTH) {
            queue.push({ dir: full, depth: cur.depth + 1 });
          }
        } else if (d.isFile()) {
          const rel = path
            .relative(unityProjectPath, full)
            .split(path.sep)
            .join("/");
          recordFile(rel, full);
        }
      }
    }
  };

  walkDir(path.join(unityProjectPath, "Assets"), "Assets");
  walkDir(path.join(unityProjectPath, "ProjectSettings"), "ProjectSettings");
  recordFile(
    "Packages/manifest.json",
    path.join(unityProjectPath, "Packages", "manifest.json"),
  );
  recordFile(
    "Packages/packages-lock.json",
    path.join(unityProjectPath, "Packages", "packages-lock.json"),
  );

  entries.sort((a, b) => a.rel.localeCompare(b.rel));
  const hash = crypto.createHash("sha256");
  for (const item of entries) {
    hash.update(`${item.rel}|${item.size}|${item.mtimeMs}\n`);
  }
  return {
    fingerprint: hash.digest("hex"),
    latestMtimeMs,
    fileCount: entries.length,
  };
}

function writeStandaloneBridgeFingerprint(
  storageRoot: string,
  unityProjectPath?: string | null,
): void {
  try {
    const fpPath = resolveBridgeFingerprintPath(storageRoot);
    fs.mkdirSync(path.dirname(fpPath), { recursive: true });
    const projFp = unityProjectPath
      ? computeUnityProjectContentFingerprint(unityProjectPath)
      : null;
    const payload: StandaloneFingerprintPayload = {
      runtimeCsSha256: computeUnityBridgeRuntimeSha256(),
      ...(projFp
        ? {
            projectFingerprint: projFp.fingerprint,
            projectLatestMtimeMs: projFp.latestMtimeMs,
          }
        : {}),
      builtAt: Date.now(),
    };
    fs.writeFileSync(fpPath, JSON.stringify(payload, null, 2), "utf8");
  } catch {
    // non-fatal
  }
}

function evaluateStandaloneBuildStaleness(
  storageRoot: string,
  outputPath: string,
  executablePath: string,
  unityProjectPath?: string | null,
): { stale: boolean; reason: string | null; builtAt: number | null } {
  if (!fs.existsSync(executablePath)) {
    return { stale: false, reason: null, builtAt: null };
  }
  const fallbackBuiltAt = (() => {
    try {
      return Math.trunc(fs.statSync(executablePath).mtimeMs);
    } catch {
      return null;
    }
  })();

  const fpPath = resolveBridgeFingerprintPath(storageRoot);
  const expectedRuntimeSha = computeUnityBridgeRuntimeSha256();
  let parsed: StandaloneFingerprintPayload | null = null;
  let bridgeStale = false;

  if (fs.existsSync(fpPath)) {
    try {
      parsed = JSON.parse(
        fs.readFileSync(fpPath, "utf8"),
      ) as StandaloneFingerprintPayload;
      bridgeStale = parsed.runtimeCsSha256 !== expectedRuntimeSha;
    } catch {
      bridgeStale = true;
    }
  } else {
    // Treat real macOS Player bundles missing a fingerprint file as stale so upgraded GameStudio
    // builds flag outdated C# bridge code without blocking instant launch.
    bridgeStale =
      process.platform === "darwin" &&
      fs.existsSync(
        path.join(outputPath, "Contents", "Resources", "Data", "Managed"),
      );
  }

  const builtAt =
    typeof parsed?.builtAt === "number" && Number.isFinite(parsed.builtAt)
      ? Math.trunc(parsed.builtAt)
      : fallbackBuiltAt;

  let projectStale = false;
  if (unityProjectPath && fs.existsSync(unityProjectPath)) {
    const projFp = computeUnityProjectContentFingerprint(unityProjectPath);
    if (parsed?.projectFingerprint) {
      projectStale = parsed.projectFingerprint !== projFp.fingerprint;
    } else if (builtAt !== null && projFp.latestMtimeMs > builtAt + 2_000) {
      projectStale = true;
    }
  }

  const stale = bridgeStale || projectStale;
  const reason =
    bridgeStale && projectStale
      ? "工程资源与桥接脚本已更新"
      : projectStale
        ? "工程资源或脚本已更新"
        : bridgeStale
          ? "预览桥接脚本已更新"
          : null;
  return { stale, reason, builtAt };
}

const MH_MAGIC_32 = 0xfeedface;
const MH_CIGAM_32 = 0xcefaedfe;
const MH_MAGIC_64 = 0xfeedfacf;
const MH_CIGAM_64 = 0xcffaedfe;
const FAT_MAGIC = 0xcafebabe;
const FAT_CIGAM = 0xbebafeca;
const MH_DYLIB = 6;

function isMachOSliceDylib(buf: Buffer, offset: number): boolean {
  if (offset < 0 || offset + 16 > buf.length) return false;
  const magicLE = buf.readUInt32LE(offset);
  if (magicLE === MH_MAGIC_64 || magicLE === MH_MAGIC_32) {
    return buf.readUInt32LE(offset + 12) === MH_DYLIB;
  }
  if (magicLE === MH_CIGAM_64 || magicLE === MH_CIGAM_32) {
    return buf.readUInt32BE(offset + 12) === MH_DYLIB;
  }
  return false;
}

export function isMachODylib(filePath: string): boolean {
  try {
    if (!filePath || !fs.existsSync(filePath)) return false;
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < 16) return false;
    const fd = fs.openSync(filePath, "r");
    try {
      const readLen = Math.min(stat.size, 64 * 1024);
      const buf = Buffer.allocUnsafe(readLen);
      const n = fs.readSync(fd, buf, 0, readLen, 0);
      if (n < 16) return false;
      const head = buf.subarray(0, n);
      const magicBE = head.readUInt32BE(0);
      if (magicBE === FAT_MAGIC || magicBE === FAT_CIGAM) {
        const isLE = magicBE === FAT_CIGAM;
        const nfat = isLE ? head.readUInt32LE(4) : head.readUInt32BE(4);
        const maxArchs = Math.min(nfat, 16);
        for (let i = 0; i < maxArchs; i += 1) {
          const entryOff = 8 + i * 20;
          if (entryOff + 20 > head.length) break;
          const sliceOff = isLE
            ? head.readUInt32LE(entryOff + 8)
            : head.readUInt32BE(entryOff + 8);
          if (sliceOff + 16 <= head.length) {
            if (isMachOSliceDylib(head, sliceOff)) return true;
          } else if (sliceOff + 16 <= stat.size) {
            const sliceHdr = Buffer.allocUnsafe(16);
            const sn = fs.readSync(fd, sliceHdr, 0, 16, sliceOff);
            if (sn === 16 && isMachOSliceDylib(sliceHdr, 0)) return true;
          }
        }
        return false;
      }
      return isMachOSliceDylib(head, 0);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

function resolveMacAppBundleFromPath(inputPath: string): string | null {
  let cur = inputPath;
  for (let i = 0; i < 6; i += 1) {
    if (cur.endsWith(".app")) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

export function ensureMacOsStandalonePlistSilent(appOrExecPath: string): boolean {
  const appPath = resolveMacAppBundleFromPath(appOrExecPath);
  if (!appPath) return false;
  const plistPath = path.join(appPath, "Contents", "Info.plist");
  if (!fs.existsSync(plistPath)) return false;
  try {
    const orig = fs.readFileSync(plistPath, "utf8");
    let next = orig;
    if (/<key>\s*LSUIElement\s*<\/key>\s*<(?:true|false)\s*\/>/i.test(next)) {
      next = next.replace(
        /<key>\s*LSUIElement\s*<\/key>\s*<(?:true|false)\s*\/>/i,
        "<key>LSUIElement</key>\n\t<true/>",
      );
    } else if (next.includes("</dict>")) {
      const idx = next.lastIndexOf("</dict>");
      next = `${next.slice(0, idx)}\t<key>LSUIElement</key>\n\t<true/>\n${next.slice(idx)}`;
    }
    if (/<key>\s*LSBackgroundOnly\s*<\/key>\s*<true\s*\/>/i.test(next)) {
      next = next.replace(
        /<key>\s*LSBackgroundOnly\s*<\/key>\s*<true\s*\/>/i,
        "<key>LSBackgroundOnly</key>\n\t<false/>",
      );
    }
    if (next === orig) return false;
    fs.writeFileSync(plistPath, next, "utf8");
    return true;
  } catch {
    return false;
  }
}

export function buildStandaloneLaunchEnv(params: {
  platform?: NodeJS.Platform;
  appBundlePath: string;
  baseEnv?: NodeJS.ProcessEnv | Record<string, string | undefined>;
}): Record<string, string> {
  const platform = params.platform ?? process.platform;
  const baseEnv = params.baseEnv ?? process.env;
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(baseEnv)) {
    if (typeof v === "string") env[k] = v;
  }
  env.GAMESTUDIO_SILENT_PLAYER = "1";
  if (platform === "darwin") {
    const appPath = resolveMacAppBundleFromPath(params.appBundlePath);
    if (appPath) {
      const pluginBin = path.join(
        appPath,
        "Contents",
        "PlugIns",
        "GameStudioUnityBridge.bundle",
        "Contents",
        "MacOS",
        "GameStudioUnityBridge",
      );
      if (isMachODylib(pluginBin)) {
        const existing = env.DYLD_INSERT_LIBRARIES?.trim();
        env.DYLD_INSERT_LIBRARIES = existing ? `${pluginBin}:${existing}` : pluginBin;
      }
    }
  }
  return env;
}

export async function syncCachedStandaloneNativePlugin(
  outputPath: string,
  sourceNativePluginPath: string | null,
  platform: NodeJS.Platform = process.platform,
): Promise<boolean> {
  if (!sourceNativePluginPath || !fs.existsSync(sourceNativePluginPath)) {
    return false;
  }
  try {
    let destPath: string | null = null;
    if (platform === "darwin") {
      const macPluginDir = path.join(outputPath, "Contents", "PlugIns");
      if (fs.existsSync(macPluginDir)) {
        destPath = path.join(macPluginDir, "GameStudioUnityBridge.bundle");
      }
    } else if (platform === "win32") {
      const winPluginDir = path.join(
        path.dirname(outputPath),
        "GameStudioPreviewPlayer_Data",
        "Plugins",
        "x86_64",
      );
      if (fs.existsSync(winPluginDir)) {
        destPath = path.join(winPluginDir, "GameStudioUnityBridge.dll");
      }
    }
    if (!destPath) return false;
    const srcHash = computeNativePluginSha256(sourceNativePluginPath);
    const dstHash = computeNativePluginSha256(destPath);
    if (!srcHash || srcHash === dstHash) return false;
    fs.rmSync(destPath, { recursive: true, force: true });
    fs.cpSync(sourceNativePluginPath, destPath, { recursive: true, dereference: true });
    if (platform === "darwin" && process.platform === "darwin" && destPath.endsWith(".bundle")) {
      try {
        await execFileAsync("codesign", ["--force", "--sign", "-", destPath], {
          windowsHide: true,
        });
      } catch {
        // Non-fatal in mock/minimal environments
      }
    }
    return true;
  } catch {
    return false;
  }
}

function readUnityEditorLogTail(logPath: string | null, maxLines = 12): string[] {
  if (!logPath) return [];
  try {
    if (!fs.existsSync(logPath)) return [];
    const stat = fs.statSync(logPath);
    const readSize = Math.min(stat.size, 32 * 1024);
    if (readSize <= 0) return [];
    const fd = fs.openSync(logPath, "r");
    try {
      const buf = Buffer.allocUnsafe(readSize);
      fs.readSync(fd, buf, 0, readSize, stat.size - readSize);
      const lines = buf
        .toString("utf8")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      const errorLines = lines.filter((line) =>
        /error|exception|failed|invalid dependencies|license|aborting|crash|cannot/i.test(line),
      );
      const chosen = errorLines.length > 0 ? errorLines : lines;
      return chosen.slice(-maxLines);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return [];
  }
}

export interface UnityLiveStreamServiceOptions {
  config: ServerConfig;
  projectService: ProjectService;
  pluginService: StudioPluginService;
  unityPreviewService: UnityPreviewService;
  hooks?: UnityLiveHooks;
  idleTimeoutMs?: number;
}

/**
 * Unity 原生实时画面推流服务端管理器（双载体：附着运行中 Editor + 后台无头 Standalone Player）：
 * - 零外部原生依赖：通过 127.0.0.1 TCP 二进制分帧协议接收 Unity C# Bridge 实时帧与日志；
 * - 全端免 TURN 穿透：复用 GameStudio 单端口 WsHub 通道向浏览器/桌面/移动端广播画面并回传输入；
 * - 无订阅自动停帧 + 空闲自动回收后台 Player，杜绝空耗 GPU/CPU 或残留僵尸进程；
 * - 内置 7 个 Worker MCP 工具（gs-unity-preview），支持 QA Worker 实时操控、截帧与日志核验。
 */
export class UnityLiveStreamService {
  private readonly sessions = new Map<string, ProjectLiveSession>();
  private readonly idleTimeoutMs: number;

  constructor(private readonly opts: UnityLiveStreamServiceOptions) {
    this.idleTimeoutMs = opts.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  }

  private assertActive(): void {
    if (!this.opts.pluginService.isPluginActive(UNITY_GAME_PREVIEW_PLUGIN_ID)) {
      throw new ServiceError(
        "「Unity 游戏预览」插件未安装或已禁用，请在设置中心插件 Store 启用。",
        403,
        "PLUGIN_DISABLED",
      );
    }
  }

  shouldAutoMountWorkerMcp(): boolean {
    const rec = this.opts.pluginService.getPlugin(UNITY_GAME_PREVIEW_PLUGIN_ID);
    if (!rec || !rec.installed || !rec.enabled) return false;
    return rec.config.autoMountWorkerMcp !== false;
  }

  private getOrCreateSession(projectId: string): ProjectLiveSession {
    let sess = this.sessions.get(projectId);
    if (!sess) {
      sess = {
        projectId,
        state: "idle",
        carrier: null,
        codec: "jpeg",
        targetFps: 24,
        measuredFps: 0,
        frameTimestamps: [],
        quality: 75,
        width: 1280,
        height: 720,
        streamWidth: 1920,
        streamHeight: 1080,
        streamFps: 60,
        bitrateKbps: 4500,
        requestedTransport: "auto",
        captureMode: "off",
        nativePluginLoaded: false,
        nativeSurfaceCapable: false,
        hwEncoderAvailable: false,
        hwEncoderName: null,
        graphicsApi: null,
        nativeSurface: null,
        sceneName: null,
        isPlaying: false,
        isPaused: false,
        autoEnterPlay: false,
        backgroundEditor: false,
        reconnecting: false,
        safeArea: null,
        requestedSceneName: null,
        lastEditorPath: null,
        token: crypto.randomBytes(24).toString("hex"),
        tcpServer: null,
        tcpPort: null,
        bridgeSocket: null,
        bridgeAuthenticated: false,
        attachFilePath: null,
        playerHandle: null,
        managedEditorHandle: null,
        managedEditorLogPath: null,
        managedEditorUnityDir: null,
        managedEditorStopping: false,
        buildProcess: null,
        buildLogTail: [],
        lastFrame: null,
        lastJpegFrame: null,
        lastKeyframePacket: null,
        lastKeyframeReqAt: 0,
        lastSentStreamModeKey: null,
        lastSentStreamingActive: null,
        pendingSnapshots: new Map(),
        consoleEntries: [],
        nextConsoleId: 1,
        subscribers: new Set(),
        nextSubscriberId: 1,
        idleTimer: null,
        error: null,
        cachedInspection: null,
      };
      this.sessions.set(projectId, sess);
    }
    return sess;
  }

  async getLiveStatusAsync(
    projectId: string,
    options?: { allowCachedInspection?: boolean },
  ): Promise<UnityLiveStatus> {
    this.opts.projectService.requireProjectById(projectId);
    const inspection = this.opts.unityPreviewService.inspectUnityProject(projectId);
    if (inspection.unityProjectPath) {
      await refreshUnityEditorLockActive(inspection.unityProjectPath);
    }
    return this.getLiveStatus(projectId, options);
  }

  getLiveStatus(
    projectId: string,
    options?: { allowCachedInspection?: boolean },
  ): UnityLiveStatus {
    this.opts.projectService.requireProjectById(projectId);
    const sess = this.sessions.get(projectId);
    const now = Date.now();
    let editorRunning: boolean;
    let editorLockActive: boolean;
    let bridgeInstalled: boolean;
    let standalonePlayerReady: boolean;
    let standalonePlayerPath: string | null;
    let standaloneBuildStale: boolean;
    let standaloneBuildStaleReason: string | null;
    let standaloneBuiltAt: number | null;
    if (
      options?.allowCachedInspection &&
      sess?.cachedInspection &&
      now - sess.cachedInspection.updatedAt < INSPECTION_CACHE_TTL_MS
    ) {
      editorRunning = sess.cachedInspection.editorRunning;
      editorLockActive = sess.cachedInspection.editorLockActive;
      bridgeInstalled = sess.cachedInspection.bridgeInstalled;
      standalonePlayerReady = sess.cachedInspection.standalonePlayerReady;
      standalonePlayerPath = sess.cachedInspection.standalonePlayerPath;
      standaloneBuildStale = sess.cachedInspection.standaloneBuildStale;
      standaloneBuildStaleReason = sess.cachedInspection.standaloneBuildStaleReason;
      standaloneBuiltAt = sess.cachedInspection.standaloneBuiltAt;
    } else {
      const inspection = this.opts.unityPreviewService.inspectUnityProject(projectId);
      const storageRoot =
        this.opts.unityPreviewService.resolvePreviewStorageRootForProject(projectId);
      const target = resolveStandaloneBuildOutputTarget(storageRoot);
      const actualExec =
        process.platform === "darwin"
          ? resolveActualMacExecutable(target.outputPath, target.executablePath)
          : target.executablePath;
      editorRunning = Boolean(inspection.editorRunning);
      editorLockActive = inspection.unityProjectPath
        ? getCachedUnityEditorLockActive(inspection.unityProjectPath)
        : false;
      bridgeInstalled = Boolean(inspection.bridgeInstalled);
      standalonePlayerReady = fs.existsSync(actualExec);
      standalonePlayerPath = standalonePlayerReady ? actualExec : null;
      const staleness = standalonePlayerReady
        ? evaluateStandaloneBuildStaleness(
            storageRoot,
            target.outputPath,
            actualExec,
            inspection.unityProjectPath ?? inspection.workspacePath,
          )
        : { stale: false, reason: null, builtAt: null };
      standaloneBuildStale = staleness.stale;
      standaloneBuildStaleReason = staleness.reason;
      standaloneBuiltAt = staleness.builtAt;
      if (sess) {
        sess.cachedInspection = {
          editorRunning,
          editorLockActive,
          bridgeInstalled,
          standalonePlayerReady,
          standalonePlayerPath,
          standaloneBuildStale,
          standaloneBuildStaleReason,
          standaloneBuiltAt,
          updatedAt: now,
        };
      }
    }

    const captureMode: UnityLiveCaptureMode = sess?.captureMode ?? "off";
    const transport: UnityLiveTransport =
      captureMode === "native_surface" ||
      captureMode === "native_and_h264" ||
      captureMode === "native_and_mjpeg"
        ? "native_surface"
        : captureMode === "hw_h264"
          ? "hw_h264"
          : captureMode === "mjpeg_binary"
            ? "mjpeg_binary"
            : (sess?.requestedTransport ?? "auto");
    return {
      projectId,
      state: sess?.state ?? "idle",
      carrier: sess?.carrier ?? null,
      codec: sess?.codec ?? "jpeg",
      supportedCodecs: ["jpeg", "h264"],
      fps: sess?.measuredFps ?? 0,
      targetFps: sess?.targetFps ?? 24,
      quality: sess?.quality ?? 75,
      width: sess?.width ?? 1280,
      height: sess?.height ?? 720,
      sceneName: sess?.sceneName ?? null,
      isPlaying: sess?.isPlaying ?? false,
      isPaused: sess?.isPaused ?? false,
      autoEnterPlay: sess?.autoEnterPlay ?? false,
      reconnecting: sess?.reconnecting ?? false,
      backgroundEditor: sess?.backgroundEditor ?? false,
      managedEditorRunning: Boolean(sess?.managedEditorHandle),
      subscribers: sess?.subscribers.size ?? 0,
      bridgeConnected: Boolean(sess?.bridgeSocket && sess.bridgeAuthenticated),
      editorRunning,
      editorLockActive,
      standalonePlayerReady,
      standalonePlayerPath,
      standaloneBuildStale,
      standaloneBuildStaleReason,
      standaloneBuiltAt,
      bridgeInstalled,
      lastFrameAt: sess?.lastFrame?.ts ?? null,
      error: sess?.error ?? null,
      buildLogTail: sess?.buildLogTail ? [...sess.buildLogTail] : [],
      transport,
      requestedTransport: sess?.requestedTransport ?? "auto",
      captureMode,
      nativePluginLoaded: sess?.nativePluginLoaded ?? false,
      hwEncoderAvailable: sess?.hwEncoderAvailable ?? false,
      hwEncoderName: sess?.hwEncoderName ?? null,
      graphicsApi: sess?.graphicsApi ?? null,
      nativeSurface: sess?.nativeSurface ?? null,
    };
  }

  private broadcast(sess: ProjectLiveSession, event: UnityLiveServerWsEvent): void {
    for (const sub of sess.subscribers) {
      try {
        sub.listener(event);
      } catch {
        // isolate failing subscriber
      }
    }
  }

  private broadcastState(sess: ProjectLiveSession): void {
    try {
      this.broadcast(sess, {
        type: "state",
        status: this.getLiveStatus(sess.projectId, { allowCachedInspection: true }),
      });
    } catch {
      // ignore if project deleted
    }
  }

  private sendBridgeJson(sess: ProjectLiveSession, payload: Record<string, unknown>): boolean {
    if (!sess.bridgeSocket || !sess.bridgeAuthenticated || sess.bridgeSocket.destroyed) {
      return false;
    }
    try {
      sess.bridgeSocket.write(buildUnityBridgeJsonPacket(payload));
      return true;
    } catch {
      return false;
    }
  }

  private clearIdleTimer(sess: ProjectLiveSession): void {
    if (sess.idleTimer) {
      clearTimeout(sess.idleTimer);
      sess.idleTimer = null;
    }
  }

  private scheduleIdleReclaimIfNeeded(sess: ProjectLiveSession): void {
    this.clearIdleTimer(sess);
    if (sess.subscribers.size > 0 || sess.state === "idle") {
      return;
    }
    sess.idleTimer = setTimeout(() => {
      sess.idleTimer = null;
      if (sess.subscribers.size === 0 && sess.state !== "idle") {
        void this.stopLiveSession(sess.projectId);
      }
    }, this.idleTimeoutMs);
    sess.idleTimer.unref?.();
  }

  private rejectPendingSnapshots(sess: ProjectLiveSession, err: Error): void {
    for (const [requestId, pending] of sess.pendingSnapshots) {
      sess.pendingSnapshots.delete(requestId);
      clearTimeout(pending.timer);
      pending.reject(err);
    }
  }

  private buildSetStreamModePayload(
    sess: ProjectLiveSession,
    mode: UnityLiveCaptureMode,
  ): Record<string, unknown> {
    const usesMjpeg = mode === "mjpeg_binary" || mode === "native_and_mjpeg";
    const usesH264 = mode === "hw_h264" || mode === "native_and_h264";
    const fittedStream = usesMjpeg
      ? fitWithinBoxPreservingAspect(
          sess.streamWidth,
          sess.streamHeight,
          MJPEG_MAX_WIDTH,
          MJPEG_MAX_HEIGHT,
        )
      : usesH264
        ? fitWithinBoxPreservingAspect(
            sess.streamWidth,
            sess.streamHeight,
            H264_MAX_WIDTH,
            H264_MAX_HEIGHT,
          )
        : { width: sess.streamWidth, height: sess.streamHeight };
    const streamFps = usesMjpeg
      ? Math.min(sess.streamFps, MJPEG_MAX_FPS)
      : sess.streamFps;
    return {
      type: "set_stream_mode",
      mode,
      surfaceWidth: sess.width,
      surfaceHeight: sess.height,
      streamWidth: fittedStream.width,
      streamHeight: fittedStream.height,
      streamFps,
      bitrateKbps: sess.bitrateKbps,
      quality: sess.quality,
    };
  }

  private computeCaptureAndSubscriberModes(sess: ProjectLiveSession): {
    captureMode: UnityLiveCaptureMode;
    effectiveBySubscriber: Map<LiveSubscriber, UnityLiveTransport>;
  } {
    const effectiveBySubscriber = new Map<LiveSubscriber, UnityLiveTransport>();
    if (sess.subscribers.size === 0) {
      return { captureMode: "off", effectiveBySubscriber };
    }

    let needsNative = false;
    let needsH264 = false;
    let needsMjpeg = false;

    for (const sub of sess.subscribers) {
      const pref: UnityLiveTransport =
        sub.preferredTransport !== "auto"
          ? sub.preferredTransport
          : sess.requestedTransport;
      const canDecodeH264 =
        sub.binaryFrames && (sub.supportsWebCodecs || sub.supportsMseH264);

      let eff: UnityLiveTransport;
      if (pref === "mjpeg_binary") {
        eff = "mjpeg_binary";
      } else if (pref === "hw_h264") {
        eff = sess.hwEncoderAvailable && canDecodeH264 ? "hw_h264" : "mjpeg_binary";
      } else if (pref === "native_surface") {
        if (sub.clientKind === "desktop_local" && sess.nativeSurfaceCapable) {
          eff = "native_surface";
        } else if (sess.hwEncoderAvailable && canDecodeH264) {
          eff = "hw_h264";
        } else {
          eff = "mjpeg_binary";
        }
      } else {
        if (sub.clientKind === "desktop_local" && sess.nativeSurfaceCapable) {
          eff = "native_surface";
        } else if (sess.hwEncoderAvailable && canDecodeH264) {
          eff = "hw_h264";
        } else {
          eff = "mjpeg_binary";
        }
      }

      effectiveBySubscriber.set(sub, eff);
      if (eff === "native_surface") needsNative = true;
      else if (eff === "hw_h264") needsH264 = true;
      else needsMjpeg = true;
    }

    // Single remote encoder rule: if any remote subscriber requires mjpeg_binary
    // (or hw encoder is unavailable), downgrade other remote hw_h264 subscribers to mjpeg_binary.
    let captureMode: UnityLiveCaptureMode;
    if (needsMjpeg) {
      for (const [sub, eff] of effectiveBySubscriber) {
        if (eff === "hw_h264") {
          effectiveBySubscriber.set(sub, "mjpeg_binary");
        }
      }
      captureMode = needsNative ? "native_and_mjpeg" : "mjpeg_binary";
    } else if (needsH264) {
      captureMode = needsNative ? "native_and_h264" : "hw_h264";
    } else if (needsNative) {
      captureMode = "native_surface";
    } else {
      captureMode = "off";
    }

    return { captureMode, effectiveBySubscriber };
  }

  private recomputeStreamMode(
    sess: ProjectLiveSession,
    options?: {
      forceBridgeSend?: boolean;
      forceNotifySubscriber?: LiveSubscriber;
    },
  ): void {
    const prevCaptureMode = sess.captureMode;
    const { captureMode, effectiveBySubscriber } =
      this.computeCaptureAndSubscriberModes(sess);
    sess.captureMode = captureMode;

    // Drop cached keyframe if no remote encoder is active or codec family changed
    const wantsH264 = captureMode === "hw_h264" || captureMode === "native_and_h264";
    const wantsJpeg = captureMode === "mjpeg_binary" || captureMode === "native_and_mjpeg";
    if (!wantsH264 && !wantsJpeg) {
      sess.lastKeyframePacket = null;
    } else if (
      sess.lastKeyframePacket &&
      sess.lastKeyframePacket.length >= UNITY_LIVE_FRAME_HEADER_BYTES
    ) {
      const cachedCodecId = sess.lastKeyframePacket.readUInt8(5);
      if (
        (wantsH264 && cachedCodecId !== UNITY_LIVE_CODEC_ID_H264) ||
        (wantsJpeg && cachedCodecId !== UNITY_LIVE_CODEC_ID_JPEG)
      ) {
        sess.lastKeyframePacket = null;
      }
    }

    const modePayload = this.buildSetStreamModePayload(sess, captureMode);
    const modeKey = JSON.stringify(modePayload);
    if (
      sess.bridgeAuthenticated &&
      (options?.forceBridgeSend || modeKey !== sess.lastSentStreamModeKey)
    ) {
      this.sendBridgeJson(sess, modePayload);
      sess.lastSentStreamModeKey = modeKey;
      const active = captureMode !== "off";
      if (options?.forceBridgeSend || active !== sess.lastSentStreamingActive) {
        this.sendBridgeJson(sess, { type: "set_streaming", active });
        sess.lastSentStreamingActive = active;
      }
    }

    for (const sub of sess.subscribers) {
      const prevEff = sub.effectiveTransport;
      const nextEff = effectiveBySubscriber.get(sub) ?? "mjpeg_binary";
      sub.effectiveTransport = nextEff;
      if (
        sub === options?.forceNotifySubscriber ||
        nextEff !== prevEff ||
        captureMode !== prevCaptureMode
      ) {
        try {
          sub.listener({
            type: "subscriber_state",
            effectiveTransport: nextEff,
            captureMode,
          });
        } catch {
          // isolate failing subscriber
        }
      }
      if (
        sub !== options?.forceNotifySubscriber &&
        prevEff !== "hw_h264" &&
        nextEff === "hw_h264"
      ) {
        this.replayKeyframeForSubscriber(sess, sub);
      }
    }
  }

  private replayKeyframeForSubscriber(
    sess: ProjectLiveSession,
    sub: LiveSubscriber,
  ): void {
    if (sub.effectiveTransport === "native_surface") {
      return;
    }
    if (sub.effectiveTransport === "hw_h264") {
      const hasCachedH264Idr =
        sess.lastKeyframePacket !== null &&
        sess.lastKeyframePacket.length >= UNITY_LIVE_FRAME_HEADER_BYTES &&
        sess.lastKeyframePacket.readUInt8(5) === UNITY_LIVE_CODEC_ID_H264;
      if (sub.binaryFrames && sub.onBinaryFrame && hasCachedH264Idr) {
        try {
          sub.onBinaryFrame(sess.lastKeyframePacket!);
        } catch {
          // isolate failing subscriber
        }
        sub.awaitingKeyframe = false;
      } else {
        sub.awaitingKeyframe = true;
      }
      if (sess.bridgeAuthenticated) {
        this.sendBridgeJson(sess, { type: "request_keyframe" });
      }
      return;
    }
    // mjpeg_binary
    if (sub.binaryFrames && sub.onBinaryFrame) {
      const hasCachedJpeg =
        sess.lastKeyframePacket !== null &&
        sess.lastKeyframePacket.length >= UNITY_LIVE_FRAME_HEADER_BYTES &&
        sess.lastKeyframePacket.readUInt8(5) === UNITY_LIVE_CODEC_ID_JPEG;
      if (hasCachedJpeg) {
        try {
          sub.onBinaryFrame(sess.lastKeyframePacket!);
        } catch {
          // isolate failing subscriber
        }
      }
      return;
    }
    // Legacy JSON subscriber: replay latest cached JPEG frame immediately
    if (sess.lastFrame && sess.lastFrame.codec === "jpeg") {
      try {
        sub.listener({
          type: "frame",
          codec: sess.lastFrame.codec,
          width: sess.lastFrame.width,
          height: sess.lastFrame.height,
          keyframe: sess.lastFrame.keyframe,
          dataBase64: sess.lastFrame.buffer.toString("base64"),
          ts: sess.lastFrame.ts,
        });
      } catch {
        // isolate failing subscriber
      }
    }
  }

  private applyBridgeCapabilities(
    sess: ProjectLiveSession,
    msg: Record<string, unknown>,
  ): void {
    if (typeof msg.sceneName === "string" && msg.sceneName.trim()) {
      sess.sceneName = msg.sceneName.trim();
    }
    if (typeof msg.width === "number" && msg.width > 0) sess.width = msg.width;
    if (typeof msg.height === "number" && msg.height > 0) sess.height = msg.height;
    if (
      msg.syncStreamSize === true &&
      typeof msg.width === "number" &&
      msg.width > 0 &&
      typeof msg.height === "number" &&
      msg.height > 0
    ) {
      sess.streamWidth = msg.width;
      sess.streamHeight = msg.height;
    }
    if (typeof msg.isPlaying === "boolean") sess.isPlaying = msg.isPlaying;
    if (typeof msg.isPaused === "boolean") {
      sess.isPaused = msg.isPaused;
      sess.state = msg.isPaused ? "paused" : "streaming";
    }
    if (typeof msg.nativePluginLoaded === "boolean") {
      sess.nativePluginLoaded = msg.nativePluginLoaded;
    }
    if (typeof msg.nativeSurfaceCapable === "boolean") {
      sess.nativeSurfaceCapable = msg.nativeSurfaceCapable;
    }
    if (typeof msg.hwEncoderAvailable === "boolean") {
      sess.hwEncoderAvailable = msg.hwEncoderAvailable;
    }
    if (msg.hwEncoderName === null || typeof msg.hwEncoderName === "string") {
      sess.hwEncoderName = msg.hwEncoderName;
    }
    if (msg.graphicsApi === null || typeof msg.graphicsApi === "string") {
      sess.graphicsApi = msg.graphicsApi;
    }
  }

  subscribeClient(
    projectId: string,
    listener: (ev: UnityLiveServerWsEvent) => void,
    options?: UnityLiveSubscriberOptions,
  ): UnityLiveSubscriberHandle {
    this.opts.projectService.requireProjectById(projectId);
    const sess = this.getOrCreateSession(projectId);
    const sub: LiveSubscriber = {
      id: sess.nextSubscriberId++,
      listener,
      clientKind: options?.clientKind ?? "remote_web",
      preferredTransport: options?.preferredTransport ?? "auto",
      supportsWebCodecs: Boolean(options?.supportsWebCodecs),
      supportsMseH264: Boolean(options?.supportsMseH264),
      binaryFrames: Boolean(options?.binaryFrames),
      onBinaryFrame: options?.onBinaryFrame,
      getBufferedAmount: options?.getBufferedAmount,
      effectiveTransport: "mjpeg_binary",
      awaitingKeyframe: false,
    };

    sess.subscribers.add(sub);
    this.clearIdleTimer(sess);

    // Send initial state + arbitrate mode and notify subscriber immediately
    try {
      listener({ type: "state", status: this.getLiveStatus(projectId) });
    } catch {
      // isolate failing subscriber
    }
    this.recomputeStreamMode(sess, { forceNotifySubscriber: sub });
    this.replayKeyframeForSubscriber(sess, sub);
    this.broadcastState(sess);

    let unsubscribed = false;
    const unsubscribe = () => {
      if (unsubscribed) return;
      unsubscribed = true;
      sess.subscribers.delete(sub);
      this.recomputeStreamMode(sess);
      if (sess.subscribers.size === 0) {
        if (sess.bridgeAuthenticated) {
          this.sendBridgeJson(sess, {
            type: "input",
            inputType: "focus_change",
            focused: false,
          });
        }
        this.scheduleIdleReclaimIfNeeded(sess);
      }
      this.broadcastState(sess);
    };

    const handle = Object.assign(() => unsubscribe(), {
      unsubscribe,
      updatePreferences: (patch: UnityLiveSubscriberPreferencesPatch) => {
        if (unsubscribed) return;
        const prevBinary = sub.binaryFrames;
        const prevEff = sub.effectiveTransport;
        if (patch.clientKind !== undefined) sub.clientKind = patch.clientKind;
        if (patch.preferredTransport !== undefined) {
          sub.preferredTransport = patch.preferredTransport;
        }
        if (patch.supportsWebCodecs !== undefined) {
          sub.supportsWebCodecs = patch.supportsWebCodecs;
        }
        if (patch.supportsMseH264 !== undefined) {
          sub.supportsMseH264 = patch.supportsMseH264;
        }
        if (patch.binaryFrames !== undefined) {
          sub.binaryFrames = patch.binaryFrames;
        }
        this.recomputeStreamMode(sess, { forceNotifySubscriber: sub });
        if (
          sub.effectiveTransport === "hw_h264" &&
          (prevEff !== "hw_h264" || (!prevBinary && sub.binaryFrames))
        ) {
          this.replayKeyframeForSubscriber(sess, sub);
        }
        this.broadcastState(sess);
      },
      requestKeyframe: () => {
        if (unsubscribed) return;
        this.sendBridgeJson(sess, { type: "request_keyframe" });
      },
    });

    return handle;
  }

  private async ensureBridgeTcpServer(sess: ProjectLiveSession): Promise<number> {
    if (sess.tcpServer && sess.tcpPort) {
      return sess.tcpPort;
    }
    const server = net.createServer((socket) => {
      this.handleIncomingBridgeSocket(sess, socket);
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    sess.tcpServer = server;
    sess.tcpPort = port;
    return port;
  }

  private handleIncomingBridgeSocket(
    sess: ProjectLiveSession,
    socket: net.Socket,
  ): void {
    socket.setNoDelay(true);
    let authenticated = false;
    let buf: Buffer = Buffer.alloc(0);

    socket.on("data", (chunk: Buffer) => {
      buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk]);
      while (buf.length >= 5) {
        const channel = buf.readUInt8(0);
        const bodyLen = buf.readUInt32BE(1);
        if (bodyLen === 0 || bodyLen > MAX_BRIDGE_PACKET_BYTES) {
          socket.destroy();
          return;
        }
        if (buf.length < 5 + bodyLen) {
          return;
        }
        const body = buf.subarray(5, 5 + bodyLen);
        buf = buf.subarray(5 + bodyLen);

        if (channel === BRIDGE_CHANNEL_JSON) {
          let msg: Record<string, unknown>;
          try {
            msg = JSON.parse(body.toString("utf8")) as Record<string, unknown>;
          } catch {
            socket.destroy();
            return;
          }
          if (!authenticated) {
            if (msg.type !== "hello" || msg.token !== sess.token) {
              socket.destroy();
              return;
            }
            authenticated = true;
            if (sess.bridgeSocket && sess.bridgeSocket !== socket) {
              sess.bridgeSocket.destroy();
            }
            sess.bridgeSocket = socket;
            sess.bridgeAuthenticated = true;
            sess.cachedInspection = null;
            sess.state = "streaming";
            sess.reconnecting = false;
            sess.error = null;
            this.applyBridgeCapabilities(sess, msg);
            this.recomputeStreamMode(sess, { forceBridgeSend: true });
            this.broadcastState(sess);
            continue;
          }
          this.handleBridgeJsonMessage(sess, msg);
        } else if (channel === BRIDGE_CHANNEL_VIDEO) {
          if (!authenticated) {
            socket.destroy();
            return;
          }
          this.handleBridgeVideoPacket(sess, body);
        }
      }
    });

    const onDisconnect = () => {
      if (sess.bridgeSocket === socket) {
        sess.bridgeSocket = null;
        sess.bridgeAuthenticated = false;
        sess.cachedInspection = null;
        sess.lastSentStreamModeKey = null;
        sess.lastSentStreamingActive = null;
        this.rejectPendingSnapshots(
          sess,
          new ServiceError("Unity 桥接连接已断开，截图失败。", 502, "BRIDGE_DISCONNECTED"),
        );
        if (sess.state === "streaming" || sess.state === "paused") {
          if (sess.carrier === "editor_attach") {
            sess.state = "starting";
            sess.reconnecting = true;
          } else {
            sess.state = "idle";
            sess.reconnecting = false;
          }
        }
        this.broadcastState(sess);
      }
    };
    socket.once("close", onDisconnect);
    socket.once("error", onDisconnect);
  }

  private handleBridgeJsonMessage(
    sess: ProjectLiveSession,
    msg: Record<string, unknown>,
  ): void {
    if (msg.type === "hello" || msg.type === "state") {
      this.applyBridgeCapabilities(sess, msg);
      this.recomputeStreamMode(sess);
      this.broadcastState(sess);
      return;
    }

    if (msg.type === "bridge_error") {
      sess.state = "error";
      sess.reconnecting = false;
      sess.error =
        typeof msg.message === "string" && msg.message.trim()
          ? msg.message.trim()
          : "Unity Editor 预览异常";
      this.broadcastState(sess);
      return;
    }

    if (msg.type === "surface_ready") {
      const raw = (msg.surface ?? msg) as Record<string, unknown>;
      const parsed = UnityNativeSurfaceInfoSchema.safeParse(raw);
      if (parsed.success) {
        const prevSurface = sess.nativeSurface;
        sess.nativeSurface = parsed.data;
        if (!isDoubleBufferedActiveSlotOnlyFlip(prevSurface, parsed.data)) {
          this.broadcastState(sess);
        }
      }
      return;
    }

    if (msg.type === "snapshot_result") {
      const requestId = typeof msg.requestId === "string" ? msg.requestId : "";
      const pending = sess.pendingSnapshots.get(requestId);
      if (!pending) return;
      sess.pendingSnapshots.delete(requestId);
      clearTimeout(pending.timer);
      if (typeof msg.error === "string" && msg.error.trim()) {
        pending.reject(
          new ServiceError(`Unity 截图失败：${msg.error.trim()}`, 502, "SNAPSHOT_FAILED"),
        );
        return;
      }
      const dataBase64 = typeof msg.dataBase64 === "string" ? msg.dataBase64.trim() : "";
      if (!dataBase64) {
        pending.reject(
          new ServiceError("Unity 截图响应缺少图像数据", 502, "SNAPSHOT_FAILED"),
        );
        return;
      }
      const buffer = Buffer.from(dataBase64, "base64");
      const width =
        typeof msg.width === "number" && Number.isFinite(msg.width) && msg.width > 0
          ? Math.round(msg.width)
          : sess.width;
      const height =
        typeof msg.height === "number" && Number.isFinite(msg.height) && msg.height > 0
          ? Math.round(msg.height)
          : sess.height;
      pending.resolve({ width, height, buffer, ts: Date.now() });
      return;
    }

    if (msg.type === "console") {
      const levelRaw = String(msg.level ?? "log");
      const level: UnityLiveConsoleEntry["level"] =
        levelRaw === "warning" || levelRaw === "error" || levelRaw === "exception"
          ? levelRaw
          : "log";
      const entry: UnityLiveConsoleEntry = {
        id: sess.nextConsoleId++,
        level,
        message: String(msg.message ?? ""),
        stackTrace:
          typeof msg.stackTrace === "string" && msg.stackTrace
            ? msg.stackTrace.slice(0, 1500)
            : undefined,
        ts: Date.now(),
      };
      sess.consoleEntries.push(entry);
      if (sess.consoleEntries.length > MAX_CONSOLE_ENTRIES) {
        sess.consoleEntries.splice(0, sess.consoleEntries.length - MAX_CONSOLE_ENTRIES);
      }
      this.broadcast(sess, { type: "console", entry });
    }
  }

  private handleBridgeVideoPacket(sess: ProjectLiveSession, body: Buffer): void {
    if (body.length < UNITY_LIVE_FRAME_HEADER_BYTES) return;
    const magic = body.readUInt32BE(0);
    if (magic !== UNITY_LIVE_FRAME_MAGIC) return;
    const codecId = body.readUInt8(5);
    if (codecId !== UNITY_LIVE_CODEC_ID_JPEG && codecId !== UNITY_LIVE_CODEC_ID_H264) {
      return;
    }
    const width = body.readUInt16BE(6);
    const height = body.readUInt16BE(8);
    const flags = body.readUInt16BE(10);
    const payloadLen = body.readUInt32BE(12);
    if (
      payloadLen === 0 ||
      body.length < UNITY_LIVE_FRAME_HEADER_BYTES + payloadLen
    ) {
      return;
    }
    const isKeyframe = (flags & UNITY_LIVE_FRAME_FLAG_KEYFRAME) !== 0;
    const codec: UnityLiveCodec =
      codecId === UNITY_LIVE_CODEC_ID_H264 ? "h264" : "jpeg";
    const packetLen = UNITY_LIVE_FRAME_HEADER_BYTES + payloadLen;
    const exactPacket = body.length === packetLen ? body : body.subarray(0, packetLen);
    const payloadCopy = Buffer.from(
      body.subarray(UNITY_LIVE_FRAME_HEADER_BYTES, packetLen),
    );
    const now = Date.now();
    sess.codec = codec;
    sess.lastFrame = {
      codec,
      width,
      height,
      keyframe: isKeyframe,
      buffer: payloadCopy,
      ts: now,
    };
    if (codec === "jpeg") {
      sess.lastJpegFrame = {
        width,
        height,
        buffer: payloadCopy,
        ts: now,
      };
    }
    if (isKeyframe) {
      sess.lastKeyframePacket = Buffer.from(exactPacket);
    }

    // Rolling 2-second FPS window
    sess.frameTimestamps.push(now);
    const cutoff = now - 2_000;
    while (sess.frameTimestamps.length > 0 && sess.frameTimestamps[0]! < cutoff) {
      sess.frameTimestamps.shift();
    }
    sess.measuredFps = Math.round((sess.frameTimestamps.length / 2) * 10) / 10;

    if (sess.subscribers.size === 0) return;

    let cachedJsonFrameEvent: UnityLiveServerWsEvent | null = null;
    for (const sub of sess.subscribers) {
      if (sub.effectiveTransport === "native_surface") {
        continue;
      }
      const wantsCodec: UnityLiveCodec =
        sub.effectiveTransport === "hw_h264" ? "h264" : "jpeg";
      if (wantsCodec !== codec) {
        continue;
      }
      if (sub.binaryFrames && sub.onBinaryFrame) {
        const buffered = sub.getBufferedAmount ? sub.getBufferedAmount() : 0;
        if (!isKeyframe) {
          if (buffered > MAX_VIDEO_BUFFERED_BYTES) {
            if (codec === "h264") {
              sub.awaitingKeyframe = true;
              if (sess.bridgeAuthenticated && now - sess.lastKeyframeReqAt >= 500) {
                sess.lastKeyframeReqAt = now;
                this.sendBridgeJson(sess, { type: "request_keyframe" });
              }
            }
            continue;
          }
          if (codec === "h264" && sub.awaitingKeyframe) {
            continue;
          }
        } else if (codec === "h264") {
          sub.awaitingKeyframe = false;
        }
        try {
          sub.onBinaryFrame(exactPacket);
        } catch {
          // isolate failing subscriber
        }
      } else if (!sub.binaryFrames) {
        // Legacy JSON subscriber path: encode base64 lazily only when needed
        if (!cachedJsonFrameEvent) {
          cachedJsonFrameEvent = {
            type: "frame",
            codec,
            width,
            height,
            keyframe: isKeyframe,
            dataBase64: payloadCopy.toString("base64"),
            ts: now,
          };
        }
        try {
          sub.listener(cachedJsonFrameEvent);
        } catch {
          // isolate failing subscriber
        }
      }
    }
  }

  private async runDefaultStandaloneBuild(params: {
    sess: ProjectLiveSession;
    unityProjectPath: string;
    editorPath: string;
    outputPath: string;
  }): Promise<void> {
    const appendLog = (line: string) => {
      const clean = line.trimEnd();
      if (!clean) return;
      params.sess.buildLogTail = [...params.sess.buildLogTail, clean].slice(-40);
      this.broadcastState(params.sess);
    };

    if (this.opts.hooks?.buildStandalonePlayer) {
      await this.opts.hooks.buildStandalonePlayer({
        projectId: params.sess.projectId,
        unityProjectPath: params.unityProjectPath,
        editorPath: params.editorPath,
        outputPath: params.outputPath,
        onLog: appendLog,
      });
      return;
    }

    fs.mkdirSync(path.dirname(params.outputPath), { recursive: true });
    appendLog(`Starting incremental Unity Standalone build -> ${params.outputPath}`);
    const buildTarget =
      process.platform === "darwin"
        ? "OSXUniversal"
        : process.platform === "win32"
          ? "Win64"
          : "Linux64";

    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        params.editorPath,
        [
          "-batchmode",
          "-quit",
          "-nographics",
          "-projectPath",
          params.unityProjectPath,
          "-buildTarget",
          buildTarget,
          "-executeMethod",
          "GameStudio.Preview.Live.StandaloneBuilder.BuildStandaloneForPreview",
          "-gsOutputPath",
          params.outputPath,
          "-logFile",
          "-",
        ],
        {
          cwd: params.unityProjectPath,
          stdio: ["ignore", "pipe", "pipe"],
          detached: process.platform !== "win32",
          windowsHide: true,
        },
      );
      params.sess.buildProcess = child;
      const onChunk = (chunk: Buffer) => {
        for (const line of chunk.toString("utf8").split(/\r?\n/)) {
          if (line.trim()) appendLog(line);
        }
      };
      child.stdout?.on("data", onChunk);
      child.stderr?.on("data", onChunk);
      child.once("error", (err) => {
        params.sess.buildProcess = null;
        reject(err);
      });
      child.once("close", (code) => {
        params.sess.buildProcess = null;
        if (code === 0) resolve();
        else reject(new Error(`Unity Standalone build exited with code ${code ?? -1}`));
      });
    });
  }

  private async spawnPlayerRuntime(params: {
    sess: ProjectLiveSession;
    executablePath: string;
    cwd: string;
    args: string[];
    env?: Record<string, string>;
  }): Promise<{ stop: () => Promise<void> }> {
    if (this.opts.hooks?.spawnStandalonePlayer) {
      return this.opts.hooks.spawnStandalonePlayer({
        projectId: params.sess.projectId,
        executablePath: params.executablePath,
        cwd: params.cwd,
        args: params.args,
        env: params.env,
      });
    }
    const child = spawn(params.executablePath, params.args, {
      cwd: params.cwd,
      stdio: "ignore",
      detached: process.platform !== "win32",
      windowsHide: true,
      ...(params.env ? { env: params.env } : {}),
    });
    child.once("close", () => {
      if (params.sess.state === "streaming" || params.sess.state === "starting") {
        params.sess.state = "idle";
        params.sess.playerHandle = null;
        this.broadcastState(params.sess);
      }
    });
    return {
      stop: async () => {
        if (child.exitCode !== null || child.signalCode !== null) return;
        const pid = child.pid;
        if (pid && process.platform !== "win32") {
          killPosixProcessTree(pid, "SIGTERM");
        } else {
          try {
            child.kill("SIGTERM");
          } catch {}
        }
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            if (child.exitCode === null && child.signalCode === null) {
              if (pid && process.platform !== "win32") {
                killPosixProcessTree(pid, "SIGKILL");
              } else {
                try {
                  child.kill("SIGKILL");
                } catch {}
              }
            }
            resolve();
          }, 1500);
          timer.unref?.();
          child.once("close", () => {
            clearTimeout(timer);
            resolve();
          });
        });
      },
    };
  }

  private async stopManagedEditor(
    sess: ProjectLiveSession,
    options?: { sendExitPlay?: boolean },
  ): Promise<void> {
    const handle = sess.managedEditorHandle;
    if (!handle) return;
    sess.managedEditorStopping = true;
    sess.managedEditorHandle = null;
    try {
      if (options?.sendExitPlay && sess.carrier === "editor_attach" && sess.bridgeAuthenticated) {
        this.sendBridgeJson(sess, { type: "control", action: "exit_play" });
        await new Promise<void>((resolve) => setTimeout(resolve, 80));
      }
      await handle.stop().catch(() => undefined);
    } finally {
      sess.managedEditorUnityDir = null;
      sess.managedEditorStopping = false;
      sess.cachedInspection = null;
    }
  }

  private async waitForEditorLockRelease(
    unityDir: string,
    timeoutMs = 3_000,
  ): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (!(await isUnityEditorProcessLockActive(unityDir))) {
        return true;
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 100));
    }
    return !(await isUnityEditorProcessLockActive(unityDir));
  }

  private spawnManagedUnityEditor(params: {
    sess: ProjectLiveSession;
    editorPath: string;
    unityDir: string;
    args: string[];
    env: Record<string, string>;
    logPath: string;
  }): { pid: number | null; stop: () => Promise<void> } {
    const { sess, editorPath, unityDir, args, env, logPath } = params;
    const child = spawn(editorPath, args, {
      cwd: unityDir,
      detached: process.platform !== "win32",
      stdio: "ignore",
      windowsHide: true,
      env: {
        ...process.env,
        ...env,
      },
    });
    const pid = child.pid ?? null;

    const handleUnexpectedExit = (message: string) => {
      if (sess.managedEditorHandle?.pid !== pid) return;
      sess.managedEditorHandle = null;
      sess.managedEditorUnityDir = null;
      sess.cachedInspection = null;
      if (sess.managedEditorStopping) return;
      if (
        sess.state === "preparing" ||
        sess.state === "starting" ||
        sess.state === "streaming" ||
        sess.state === "paused"
      ) {
        const tail = readUnityEditorLogTail(logPath, 60);
        sess.buildLogTail = tail.slice(-12);
        sess.state = "error";
        sess.reconnecting = false;
        sess.isPlaying = false;
        const primaryErrorLine =
          [...tail].reverse().find((line) => /\berror\s+CS\d+\b/i.test(line)) ??
          [...tail].reverse().find((line) => /compilation failed|fatal error/i.test(line)) ??
          tail[tail.length - 1];
        const summary = primaryErrorLine ? `：${primaryErrorLine}` : "";
        sess.error = `${message}${summary}`;
        this.broadcastState(sess);
      }
    };

    child.once("error", (err) => {
      handleUnexpectedExit(`后台 Unity Editor 启动失败 (${err.message})`);
    });
    child.once("close", (code, signal) => {
      if (code === 0 && !sess.managedEditorStopping) {
        handleUnexpectedExit("后台 Unity Editor 提前退出 (code=0)");
        return;
      }
      if (code !== 0) {
        const suffix = signal ? `signal=${signal}` : `code=${code ?? -1}`;
        handleUnexpectedExit(`后台 Unity Editor 异常退出 (${suffix})`);
      } else if (sess.managedEditorHandle?.pid === pid) {
        sess.managedEditorHandle = null;
        sess.managedEditorUnityDir = null;
        sess.cachedInspection = null;
      }
    });

    return {
      pid,
      stop: async () => {
        if (child.killed || child.exitCode !== null) return;
        const targetPid = child.pid;
        if (targetPid && process.platform !== "win32") {
          killPosixProcessTree(targetPid, "SIGTERM");
        } else {
          try {
            child.kill("SIGTERM");
          } catch {}
        }
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            if (child.exitCode === null) {
              if (targetPid && process.platform !== "win32") {
                killPosixProcessTree(targetPid, "SIGKILL");
              } else {
                try {
                  child.kill("SIGKILL");
                } catch {}
              }
            }
            resolve();
          }, 3_000);
          timer.unref?.();
          child.once("close", () => {
            clearTimeout(timer);
            resolve();
          });
        });
      },
    };
  }

  private writeLiveAttachFile(
    sess: ProjectLiveSession,
    projectId: string,
    attachPath: string,
  ): void {
    const safe = sess.safeArea;
    fs.writeFileSync(
      attachPath,
      JSON.stringify(
        {
          host: "127.0.0.1",
          port: sess.tcpPort,
          token: sess.token,
          projectId,
          targetFps: sess.targetFps,
          quality: sess.quality,
          width: sess.width,
          height: sess.height,
          autoEnterPlay: sess.autoEnterPlay,
          backgroundEditor: sess.backgroundEditor,
          sceneName: sess.requestedSceneName ?? null,
          bridgeVersion: 5,
          hasSafeArea: Boolean(safe),
          safeTop: safe?.top ?? 0,
          safeBottom: safe?.bottom ?? 0,
          safeLeft: safe?.left ?? 0,
          safeRight: safe?.right ?? 0,
          cutoutType: safe?.cutoutType ?? "none",
          profileId: safe?.profileId ?? "responsive",
          createdAt: Date.now(),
        },
        null,
        2,
      ),
      "utf8",
    );
  }

  async startLiveSession(
    projectId: string,
    input: Partial<UnityLiveStartBody> = {},
  ): Promise<UnityLiveStatus> {
    this.assertActive();
    this.opts.projectService.requireProjectById(projectId);
    const inspection = this.opts.unityPreviewService.inspectUnityProject(projectId);
    const unityDir = inspection.unityProjectPath ?? inspection.workspacePath;
    if (!inspection.isUnityProject || !unityDir) {
      throw new ServiceError(
        "当前项目尚未检测到有效的本地 Unity 工程目录（需包含 Assets/ 与 ProjectSettings/）",
        400,
        "NOT_A_UNITY_PROJECT",
      );
    }
    this.opts.unityPreviewService.assertUnityEditorWorkspaceSafe(
      projectId,
      unityDir,
      { operation: "both" },
    );

    const storageRoot =
      this.opts.unityPreviewService.resolvePreviewStorageRootForProject(projectId);
    fs.mkdirSync(storageRoot, { recursive: true });

    // Owner policy: default to Unity Editor Play mode ("editor_attach").
    const carrier: UnityLiveCarrier = input.carrier ?? "editor_attach";
    const editorLockActivePrecheck = await isUnityEditorProcessLockActive(unityDir);

    // Guard packaged rebuild / missing-player build BEFORE tearing down any already-streaming session.
    // If our own managed background Editor holds the lock, release it automatically before building.
    if (carrier === "standalone_player") {
      const targetPrecheck = resolveStandaloneBuildOutputTarget(storageRoot);
      const execPrecheck =
        process.platform === "darwin"
          ? resolveActualMacExecutable(targetPrecheck.outputPath, targetPrecheck.executablePath)
          : targetPrecheck.executablePath;
      const existsPrecheck = fs.existsSync(execPrecheck);
      if ((!existsPrecheck || input.rebuildPlayer) && editorLockActivePrecheck) {
        const existingSess = this.sessions.get(projectId);
        if (existingSess?.managedEditorHandle) {
          await this.stopManagedEditor(existingSess, { sendExitPlay: true });
          const released = await this.waitForEditorLockRelease(unityDir, 3_000);
          if (!released && (await isUnityEditorProcessLockActive(unityDir))) {
            throw new ServiceError(
              "Unity Editor 正在占用当前工程，无法同时执行无头打包构建；请先关闭 Unity Editor 后重试，或切换至「Unity Play 模式」实时预览。",
              409,
              "UNITY_EDITOR_LOCKED",
            );
          }
        } else {
          throw new ServiceError(
            "Unity Editor 正在占用当前工程，无法同时执行无头打包构建；请先关闭 Unity Editor 后重试，或切换至「Unity Play 模式」实时预览。",
            409,
            "UNITY_EDITOR_LOCKED",
          );
        }
      }
    }

    const sess = this.getOrCreateSession(projectId);
    const wantsBackgroundEditor = input.backgroundEditor !== false;
    const keepManagedEditor =
      carrier === "editor_attach" &&
      Boolean(sess.managedEditorHandle && sess.backgroundEditor && wantsBackgroundEditor);
    await this.stopLiveSession(projectId, {
      suppressBroadcast: true,
      keepManagedEditor,
    });
    sess.cachedInspection = null;

    const defaultSize = resolveDisplaySafeInitialSize(
      inspection.defaultScreenWidth,
      inspection.defaultScreenHeight,
    );
    const hasExplicitSize =
      typeof input.width === "number" && typeof input.height === "number";
    const normalizedSize = hasExplicitSize
      ? fitWithinBoxPreservingAspect(
          input.width!,
          input.height!,
          UNITY_LIVE_MAX_DIMENSION,
          UNITY_LIVE_MAX_DIMENSION,
        )
      : defaultSize;
    const resolvedWidth = normalizedSize.width;
    const resolvedHeight = normalizedSize.height;
    const rawStreamWidth =
      typeof input.streamWidth === "number" ? input.streamWidth : resolvedWidth;
    const rawStreamHeight =
      typeof input.streamHeight === "number"
        ? input.streamHeight
        : resolvedHeight;
    const normalizedStream = fitWithinBoxPreservingAspect(
      rawStreamWidth,
      rawStreamHeight,
      UNITY_LIVE_MAX_DIMENSION,
      UNITY_LIVE_MAX_DIMENSION,
    );
    const resolvedStreamWidth = normalizedStream.width;
    const resolvedStreamHeight = normalizedStream.height;

    sess.carrier = carrier;
    sess.codec = input.codec ?? "jpeg";
    sess.targetFps = input.fps ?? 24;
    sess.quality = input.quality ?? 75;
    sess.width = resolvedWidth;
    sess.height = resolvedHeight;
    sess.requestedTransport = input.transport ?? "auto";
    sess.streamWidth = resolvedStreamWidth;
    sess.streamHeight = resolvedStreamHeight;
    sess.streamFps = input.streamFps ?? 60;
    sess.bitrateKbps = input.bitrateKbps ?? 4500;
    sess.autoEnterPlay =
      carrier === "editor_attach" ? input.autoEnterPlay !== false : false;
    sess.reconnecting = false;
    sess.safeArea = input.safeArea ?? null;
    sess.requestedSceneName = input.sceneName ?? null;
    sess.nativePluginLoaded = false;
    sess.nativeSurfaceCapable = false;
    sess.hwEncoderAvailable = false;
    sess.hwEncoderName = null;
    sess.graphicsApi = null;
    sess.nativeSurface = null;
    sess.lastFrame = null;
    sess.lastJpegFrame = null;
    sess.lastKeyframePacket = null;
    sess.lastKeyframeReqAt = 0;
    sess.lastSentStreamModeKey = null;
    sess.lastSentStreamingActive = null;
    sess.captureMode = "off";
    sess.token = crypto.randomBytes(24).toString("hex");
    sess.error = null;
    sess.buildLogTail = [];
    sess.state = "preparing";
    this.broadcastState(sess);

    // Mount standalone UPM package via Packages/manifest.json (zero Assets/ pollution)
    const installedBridge = ensureUnityLiveBridgeInstalled(unityDir, inspection.workspacePath, {
      stageDir: path.join(storageRoot, "upm", UNITY_UPM_PACKAGE_NAME),
    });

    const bridgePort = await this.ensureBridgeTcpServer(sess);

    if (carrier === "editor_attach") {
      const attachPath = path.join(storageRoot, "live-attach.json");
      sess.attachFilePath = attachPath;
      const liveEditorRunning = await isUnityEditorProcessLockActive(unityDir);
      sess.backgroundEditor = keepManagedEditor
        ? true
        : liveEditorRunning
          ? false
          : input.launchEditor
            ? wantsBackgroundEditor
            : false;
      this.writeLiveAttachFile(sess, projectId, attachPath);
      if (input.launchEditor && !liveEditorRunning && !sess.managedEditorHandle) {
        const plugin = this.opts.pluginService.getPlugin(UNITY_GAME_PREVIEW_PLUGIN_ID);
        const configuredEditor =
          input.editorPath?.trim() ||
          (typeof plugin?.config?.unityEditorPath === "string"
            ? plugin.config.unityEditorPath.trim()
            : undefined);
        const editors = this.opts.unityPreviewService.discoverUnityEditors(configuredEditor);
        const matchedEditor =
          (configuredEditor
            ? editors.find((e) => {
                try {
                  return e.editorPath === fs.realpathSync(configuredEditor);
                } catch {
                  return false;
                }
              })
            : undefined) ??
          (inspection.unityVersion
            ? editors.find((e) => e.version === inspection.unityVersion)
            : undefined) ??
          editors[0] ??
          null;
        if (!matchedEditor) {
          try {
            fs.rmSync(attachPath, { force: true });
          } catch {}
          sess.attachFilePath = null;
          sess.backgroundEditor = false;
          sess.state = "error";
          sess.error =
            "未检测到本机 Unity Editor，无法自动启动；请在插件设置中指定 Unity Editor 路径。";
          this.broadcastState(sess);
          throw new ServiceError(sess.error, 400, "UNITY_EDITOR_NOT_FOUND");
        }
        sess.lastEditorPath = matchedEditor.editorPath;
        const editorLogPath = path.join(storageRoot, "unity-editor-live.log");
        const isBackgroundLaunch = wantsBackgroundEditor;
        const launchArgs = isBackgroundLaunch
          ? [
              "-batchmode",
              "-silent-crashes",
              "-projectPath",
              unityDir,
              "-logFile",
              editorLogPath,
            ]
          : ["-projectPath", unityDir];
        const launchEnv: Record<string, string> = isBackgroundLaunch
          ? {
              GAMESTUDIO_LIVE_ATTACH_FILE: attachPath,
              GAMESTUDIO_BACKGROUND_EDITOR: "1",
            }
          : {
              GAMESTUDIO_LIVE_ATTACH_FILE: attachPath,
            };
        if (this.opts.hooks?.launchUnityEditor) {
          const handle = await this.opts.hooks.launchUnityEditor({
            projectId,
            unityProjectPath: unityDir,
            editorPath: matchedEditor.editorPath,
            args: launchArgs,
            env: launchEnv,
            backgroundEditor: isBackgroundLaunch,
            logPath: isBackgroundLaunch ? editorLogPath : null,
          });
          if (handle && typeof handle.stop === "function") {
            sess.managedEditorHandle = {
              pid: handle.pid ?? null,
              stop: handle.stop,
            };
            sess.managedEditorLogPath = isBackgroundLaunch ? editorLogPath : null;
            sess.managedEditorUnityDir = unityDir;
          }
        } else if (isBackgroundLaunch) {
          sess.managedEditorLogPath = editorLogPath;
          sess.managedEditorUnityDir = unityDir;
          sess.managedEditorHandle = this.spawnManagedUnityEditor({
            sess,
            editorPath: matchedEditor.editorPath,
            unityDir,
            args: launchArgs,
            env: launchEnv,
            logPath: editorLogPath,
          });
        } else {
          const child = spawn(matchedEditor.editorPath, launchArgs, {
            cwd: unityDir,
            detached: true,
            stdio: "ignore",
            windowsHide: false,
            env: {
              ...process.env,
              ...launchEnv,
            },
          });
          child.unref();
        }
      }
      sess.state = "starting";
      this.broadcastState(sess);
      this.scheduleIdleReclaimIfNeeded(sess);
      return this.getLiveStatus(projectId);
    }

    // standalone_player carrier: check / build incremental player, then launch WITHOUT -nographics!
    const target = resolveStandaloneBuildOutputTarget(storageRoot);
    let executablePath =
      process.platform === "darwin"
        ? resolveActualMacExecutable(target.outputPath, target.executablePath)
        : target.executablePath;

    const playerExists = fs.existsSync(executablePath);
    if (playerExists && !input.rebuildPlayer) {
      await syncCachedStandaloneNativePlugin(target.outputPath, installedBridge.nativePluginPath);
    }

    const plugin = this.opts.pluginService.getPlugin(UNITY_GAME_PREVIEW_PLUGIN_ID);
    const configuredEditor =
      input.editorPath?.trim() ||
      (typeof plugin?.config?.unityEditorPath === "string"
        ? plugin.config.unityEditorPath.trim()
        : undefined);
    const discoveredEditor =
      this.opts.unityPreviewService.discoverUnityEditors(configuredEditor)[0] ?? null;

    const editorLockActive = await isUnityEditorProcessLockActive(unityDir);

    // Owner policy: ALWAYS launch the cached hidden standalone player immediately for instant preview,
    // even when project files or bridge code changed (UI shows a non-blocking rebuild pill).
    // Only invoke silent -batchmode build when no cached player exists or user explicitly requested rebuild.
    if (!playerExists || input.rebuildPlayer) {
      if (editorLockActive) {
        sess.state = "error";
        sess.error =
          "检测到 Unity Editor 进程正在占用当前工程，无法同时触发无头构建；请关闭 Unity Editor 后重试构建。";
        this.broadcastState(sess);
        throw new ServiceError(sess.error, 409, "UNITY_EDITOR_LOCKED");
      }
      if (!discoveredEditor) {
        sess.state = "error";
        sess.error =
          "未检测到本机 Unity Editor，无法构建 Standalone Player；请在插件配置中指定 Unity 路径，或直接使用 WebGL 沙箱预览。";
        this.broadcastState(sess);
        throw new ServiceError(sess.error, 400, "UNITY_EDITOR_NOT_FOUND");
      }
      sess.state = "building_player";
      this.broadcastState(sess);

      // Run incremental build asynchronously so HTTP returns immediately with building_player state!
      void this.runDefaultStandaloneBuild({
        sess,
        unityProjectPath: unityDir,
        editorPath: discoveredEditor.editorPath,
        outputPath: target.outputPath,
      })
        .then(async () => {
          if (sess.state !== "building_player") return;
          writeStandaloneBridgeFingerprint(storageRoot, unityDir);
          sess.cachedInspection = null;
          const builtExec =
            process.platform === "darwin"
              ? resolveActualMacExecutable(target.outputPath, target.executablePath)
              : target.executablePath;
          await syncCachedStandaloneNativePlugin(target.outputPath, installedBridge.nativePluginPath);
          await this.launchStandaloneAfterReady(sess, builtExec, bridgePort);
        })
        .catch((err) => {
          sess.state = "error";
          sess.error = err instanceof Error ? err.message : String(err);
          this.broadcastState(sess);
        });
      return this.getLiveStatus(projectId);
    }

    await this.launchStandaloneAfterReady(sess, executablePath, bridgePort);
    return this.getLiveStatus(projectId);
  }

  private async launchStandaloneAfterReady(
    sess: ProjectLiveSession,
    executablePath: string,
    bridgePort: number,
  ): Promise<void> {
    sess.state = "starting";
    this.broadcastState(sess);
    // CRITICAL: NEVER pass -nographics to runtime Standalone Player — GPU (Metal/D3D11/Vulkan) MUST remain active!
    const args = [
      "-screen-fullscreen",
      "0",
      "-screen-width",
      String(sess.width),
      "-screen-height",
      String(sess.height),
      "-gsWidth",
      String(sess.width),
      "-gsHeight",
      String(sess.height),
      "-gsBridgeHost",
      "127.0.0.1",
      "-gsBridgePort",
      String(bridgePort),
      "-gsBridgeToken",
      sess.token,
      "-gsProjectId",
      sess.projectId,
      "-gsFps",
      String(sess.targetFps),
      "-gsQuality",
      String(sess.quality),
      ...(process.platform === "win32" ? ["-popupwindow"] : []),
    ];
    if (process.platform === "darwin") {
      ensureMacOsStandalonePlistSilent(executablePath);
    }
    const launchEnv = buildStandaloneLaunchEnv({
      appBundlePath: executablePath,
      baseEnv: process.env,
    });
    sess.playerHandle = await this.spawnPlayerRuntime({
      sess,
      executablePath,
      cwd: path.dirname(executablePath),
      args,
      env: launchEnv,
    });
    this.scheduleIdleReclaimIfNeeded(sess);
    this.broadcastState(sess);
  }

  async openVisibleEditor(projectId: string): Promise<UnityLiveStatus> {
    this.assertActive();
    this.opts.projectService.requireProjectById(projectId);
    const inspection = this.opts.unityPreviewService.inspectUnityProject(projectId);
    const unityDir = inspection.unityProjectPath ?? inspection.workspacePath;
    if (!inspection.isUnityProject || !unityDir) {
      throw new ServiceError(
        "当前项目尚未检测到有效的本地 Unity 工程目录（需包含 Assets/ 与 ProjectSettings/）",
        400,
        "NOT_A_UNITY_PROJECT",
      );
    }
    const existing = this.sessions.get(projectId);
    const prevAutoEnterPlay = existing?.autoEnterPlay ?? true;
    const prevWidth = existing?.width;
    const prevHeight = existing?.height;
    const prevSafeArea = existing?.safeArea ?? undefined;
    const prevEditorPath = existing?.lastEditorPath ?? undefined;
    if (existing?.managedEditorHandle) {
      await this.stopManagedEditor(existing, { sendExitPlay: true });
      await this.waitForEditorLockRelease(unityDir, 3_000);
    }
    return this.startLiveSession(projectId, {
      carrier: "editor_attach",
      launchEditor: true,
      backgroundEditor: false,
      autoEnterPlay: prevAutoEnterPlay,
      ...(prevWidth ? { width: prevWidth } : {}),
      ...(prevHeight ? { height: prevHeight } : {}),
      ...(prevSafeArea ? { safeArea: prevSafeArea } : {}),
      ...(prevEditorPath ? { editorPath: prevEditorPath } : {}),
    });
  }

  async stopLiveSession(
    projectId: string,
    options?: { suppressBroadcast?: boolean; keepManagedEditor?: boolean },
  ): Promise<UnityLiveStatus> {
    const sess = this.sessions.get(projectId);
    if (!sess) {
      return this.getLiveStatus(projectId);
    }
    this.clearIdleTimer(sess);

    if (sess.buildProcess && sess.buildProcess.exitCode === null && sess.buildProcess.signalCode === null) {
      const buildProc = sess.buildProcess;
      const pid = buildProc.pid;
      if (pid && process.platform !== "win32") {
        killPosixProcessTree(pid, "SIGTERM");
      } else {
        try {
          buildProc.kill("SIGTERM");
        } catch {}
      }
      const killTimer = setTimeout(() => {
        if (buildProc.exitCode === null && buildProc.signalCode === null) {
          if (pid && process.platform !== "win32") {
            killPosixProcessTree(pid, "SIGKILL");
          } else {
            try {
              buildProc.kill("SIGKILL");
            } catch {}
          }
        }
      }, 1_500);
      killTimer.unref?.();
      buildProc.once("close", () => clearTimeout(killTimer));
      sess.buildProcess = null;
    }

    if (sess.playerHandle) {
      await sess.playerHandle.stop().catch(() => undefined);
      sess.playerHandle = null;
    }

    if (sess.bridgeSocket) {
      if (sess.bridgeAuthenticated) {
        this.sendBridgeJson(sess, {
          type: "input",
          inputType: "focus_change",
          focused: false,
        });
      }
      if (sess.carrier === "editor_attach" && sess.bridgeAuthenticated) {
        this.sendBridgeJson(sess, { type: "control", action: "exit_play" });
        await new Promise<void>((resolve) => setTimeout(resolve, 40));
      }
      try {
        sess.bridgeSocket.destroy();
      } catch {}
      sess.bridgeSocket = null;
      sess.bridgeAuthenticated = false;
    }

    if (!options?.keepManagedEditor) {
      await this.stopManagedEditor(sess);
      sess.backgroundEditor = false;
      sess.managedEditorLogPath = null;
    }

    if (sess.tcpServer) {
      const srv = sess.tcpServer;
      sess.tcpServer = null;
      sess.tcpPort = null;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }

    if (sess.attachFilePath) {
      try {
        fs.rmSync(sess.attachFilePath, { force: true });
      } catch {}
      sess.attachFilePath = null;
    }

    this.rejectPendingSnapshots(
      sess,
      new ServiceError("Unity 实时预览会话已停止，截图已取消。", 409, "LIVE_SESSION_STOPPED"),
    );

    sess.state = "idle";
    sess.captureMode = "off";
    sess.nativePluginLoaded = false;
    sess.nativeSurfaceCapable = false;
    sess.hwEncoderAvailable = false;
    sess.hwEncoderName = null;
    sess.graphicsApi = null;
    sess.nativeSurface = null;
    sess.lastFrame = null;
    sess.lastJpegFrame = null;
    sess.lastKeyframePacket = null;
    sess.lastKeyframeReqAt = 0;
    sess.lastSentStreamModeKey = null;
    sess.lastSentStreamingActive = null;
    sess.isPlaying = false;
    sess.isPaused = false;
    sess.reconnecting = false;
    sess.measuredFps = 0;
    sess.frameTimestamps = [];
    sess.error = null;
    sess.cachedInspection = null;
    if (!options?.suppressBroadcast) {
      this.broadcastState(sess);
    }
    return this.getLiveStatus(projectId);
  }

  sendControl(projectId: string, command: UnityLiveControlBody): { sent: boolean } {
    this.assertActive();
    const sess = this.sessions.get(projectId);
    if (!sess) return { sent: false };
    if (command.action === "set_quality") {
      if (command.fps) {
        sess.targetFps = command.fps;
        sess.streamFps = command.fps;
      }
      if (command.quality) sess.quality = command.quality;
    } else if (command.action === "set_resolution") {
      if (command.width && command.height) {
        const fitted = fitWithinBoxPreservingAspect(
          command.width,
          command.height,
          UNITY_LIVE_MAX_DIMENSION,
          UNITY_LIVE_MAX_DIMENSION,
        );
        sess.width = fitted.width;
        sess.height = fitted.height;
        sess.streamWidth = fitted.width;
        sess.streamHeight = fitted.height;
      } else {
        if (command.width) {
          const safeW = Math.min(
            UNITY_LIVE_MAX_DIMENSION,
            Math.max(160, Math.round(command.width / 2) * 2),
          );
          sess.width = safeW;
          sess.streamWidth = safeW;
        }
        if (command.height) {
          const safeH = Math.min(
            UNITY_LIVE_MAX_DIMENSION,
            Math.max(120, Math.round(command.height / 2) * 2),
          );
          sess.height = safeH;
          sess.streamHeight = safeH;
        }
      }
      if (command.safeArea !== undefined) {
        sess.safeArea = command.safeArea;
      }
      if (sess.carrier === "editor_attach" && sess.attachFilePath) {
        try {
          this.writeLiveAttachFile(sess, projectId, sess.attachFilePath);
        } catch {
          // ignore transient filesystem write issues
        }
      }
    } else if (command.action === "open_visible_editor") {
      void this.openVisibleEditor(projectId).catch((err) => {
        sess.state = "error";
        sess.error = err instanceof Error ? err.message : String(err);
        this.broadcastState(sess);
      });
      return { sent: true };
    } else if (command.action === "exit_play") {
      sess.autoEnterPlay = false;
      if (sess.carrier === "editor_attach" && sess.attachFilePath) {
        try {
          this.writeLiveAttachFile(sess, projectId, sess.attachFilePath);
        } catch {
          // ignore
        }
      }
    }
    const bridgePayload: Record<string, unknown> = {
      type: "control",
      ...command,
    };
    if (command.action === "set_resolution") {
      bridgePayload.width = sess.width;
      bridgePayload.height = sess.height;
      if (command.safeArea) {
        bridgePayload.hasSafeArea = true;
        bridgePayload.safeTop = command.safeArea.top;
        bridgePayload.safeBottom = command.safeArea.bottom;
        bridgePayload.safeLeft = command.safeArea.left;
        bridgePayload.safeRight = command.safeArea.right;
        bridgePayload.cutoutType = command.safeArea.cutoutType ?? "none";
        bridgePayload.profileId = command.safeArea.profileId ?? "";
      }
    }
    const sent = this.sendBridgeJson(sess, bridgePayload);
    if (command.action === "set_quality" || command.action === "set_resolution") {
      this.recomputeStreamMode(sess);
    }
    this.broadcastState(sess);
    return { sent };
  }

  sendInput(projectId: string, event: UnityLiveInputEvent): { sent: boolean } {
    this.assertActive();
    const sess = this.sessions.get(projectId);
    if (!sess) return { sent: false };
    const { type: inputType, ...rest } = event;
    const sent = this.sendBridgeJson(sess, {
      type: "input",
      inputType,
      ...rest,
    });
    return { sent };
  }

  getConsoleEntries(projectId: string, limit = 100): UnityLiveConsoleEntry[] {
    this.opts.projectService.requireProjectById(projectId);
    const sess = this.sessions.get(projectId);
    if (!sess) return [];
    const safeLimit = Math.min(Math.max(1, limit), MAX_CONSOLE_ENTRIES);
    return sess.consoleEntries.slice(-safeLimit);
  }

  async captureScreenshot(
    projectId: string,
    options?: { fileName?: string; timeoutMs?: number; fresh?: boolean },
  ): Promise<{
    filePath: string;
    width: number;
    height: number;
    codec: UnityLiveCodec;
    ts: number;
    dataBase64: string;
  }> {
    this.assertActive();
    const sess = this.sessions.get(projectId);
    if (!sess) {
      throw new ServiceError(
        "当前项目尚未收到 Unity 实时画面帧，请先启动 Live 推流后再截图。",
        409,
        "NO_LIVE_FRAME_AVAILABLE",
      );
    }

    const storageRoot =
      this.opts.unityPreviewService.resolvePreviewStorageRootForProject(projectId);
    const shotsDir = path.join(storageRoot, "live-screenshots");
    fs.mkdirSync(shotsDir, { recursive: true });
    const safeBase = (options?.fileName || `unity-live-${Date.now()}`)
      .replace(/[^a-zA-Z0-9._-]/g, "_")
      .replace(/\.+$/, "");

    const inNonJpegMode =
      sess.captureMode === "native_surface" ||
      sess.captureMode === "hw_h264" ||
      sess.captureMode === "native_and_h264";

    let snap: {
      width: number;
      height: number;
      buffer: Buffer;
      codec: UnityLiveCodec;
      ts: number;
    };

    const sessionLive = sess.bridgeAuthenticated && sess.captureMode !== "off";

    if (!options?.fresh && sessionLive && !inNonJpegMode && sess.lastJpegFrame) {
      snap = {
        width: sess.lastJpegFrame.width,
        height: sess.lastJpegFrame.height,
        buffer: sess.lastJpegFrame.buffer,
        codec: "jpeg",
        ts: sess.lastJpegFrame.ts,
      };
    } else if (sess.bridgeAuthenticated && sess.bridgeSocket && !sess.bridgeSocket.destroyed) {
      const requestId = `snap_${Date.now()}_${crypto.randomBytes(6).toString("hex")}`;
      const timeoutMs = options?.timeoutMs ?? DEFAULT_SNAPSHOT_TIMEOUT_MS;
      const onDemand = await new Promise<{
        width: number;
        height: number;
        buffer: Buffer;
        ts: number;
      }>((resolve, reject) => {
        const timer = setTimeout(() => {
          sess.pendingSnapshots.delete(requestId);
          reject(
            new ServiceError(
              `Unity 截图响应超时（${timeoutMs}ms）`,
              504,
              "SNAPSHOT_TIMEOUT",
            ),
          );
        }, timeoutMs);
        timer.unref?.();
        sess.pendingSnapshots.set(requestId, { resolve, reject, timer });
        const sent = this.sendBridgeJson(sess, {
          type: "request_snapshot",
          requestId,
        });
        if (!sent) {
          clearTimeout(timer);
          sess.pendingSnapshots.delete(requestId);
          reject(
            new ServiceError(
              "无法向 Unity 桥接发送截图请求。",
              502,
              "BRIDGE_DISCONNECTED",
            ),
          );
        }
      });
      snap = { ...onDemand, codec: "jpeg" };
    } else if (!options?.fresh && sessionLive && sess.lastFrame) {
      snap = {
        width: sess.lastFrame.width,
        height: sess.lastFrame.height,
        buffer: sess.lastFrame.buffer,
        codec: sess.lastFrame.codec,
        ts: sess.lastFrame.ts,
      };
    } else {
      throw new ServiceError(
        "当前项目尚未收到 Unity 实时画面帧，请先启动 Live 推流后再截图。",
        409,
        "NO_LIVE_FRAME_AVAILABLE",
      );
    }

    const ext = snap.codec === "jpeg" ? ".jpg" : ".bin";
    const finalName = safeBase.endsWith(ext) ? safeBase : `${safeBase}${ext}`;
    const filePath = path.join(shotsDir, finalName);
    fs.writeFileSync(filePath, snap.buffer);
    return {
      filePath,
      width: snap.width,
      height: snap.height,
      codec: snap.codec,
      ts: snap.ts,
      dataBase64: snap.buffer.toString("base64"),
    };
  }

  shouldAutoInjectWorkerCli(): boolean {
    return this.shouldAutoMountWorkerMcp();
  }

  getCliPromptHint(_role: string): string | null {
    if (!this.shouldAutoInjectWorkerCli()) return null;
    return "Unity 实时预览自动化：可用 `gs-preview` CLI（projects/status/start/wait/stop/click/drag/key/type/wheel/interact/control/screenshot/console）直接操作预览窗口并取帧。";
  }

  listUnityProjects(): Array<{
    id: string;
    slug: string;
    name: string;
    engineType: string;
    unityProjectPath: string | null;
    liveState: UnityLiveSessionState;
    carrier: UnityLiveCarrier | null;
    bridgeConnected: boolean;
  }> {
    this.assertActive();
    return this.opts.projectService
      .listProjects()
      .filter((p) => p.engineType === "unity")
      .map((p) => {
        const live = this.getLiveStatus(p.id);
        const settingsObj = p.settings as Record<string, unknown> | undefined;
        const unityPath =
          typeof settingsObj?.unityProjectPath === "string"
            ? settingsObj.unityProjectPath
            : null;
        return {
          id: p.id,
          slug: p.slug,
          name: p.name,
          engineType: p.engineType,
          unityProjectPath: unityPath,
          liveState: live.state,
          carrier: live.carrier,
          bridgeConnected: live.bridgeConnected,
        };
      });
  }

  resolveProjectId(projectRef: string): string {
    const trimmed = projectRef.trim();
    if (!trimmed) {
      throw new ServiceError("缺少目标 Unity 项目标识 (project)。", 400, "MISSING_PROJECT");
    }
    const direct = this.opts.projectService.getProjectById(trimmed);
    if (direct) return direct.id;
    const bySlug = this.opts.projectService.getProjectBySlug(trimmed);
    if (bySlug) return bySlug.id;

    const lower = trimmed.toLowerCase();
    const projects = this.opts.projectService.listProjects();
    const byName = projects.find((p) => p.name.trim().toLowerCase() === lower);
    if (byName) return byName.id;

    const normalizedRef = path.resolve(trimmed);
    const byPath = projects.find((p) => {
      if (p.engineType !== "unity") return false;
      const settingsObj = p.settings as Record<string, unknown> | undefined;
      const rawCfg =
        typeof settingsObj?.unityProjectPath === "string"
          ? settingsObj.unityProjectPath.trim()
          : "";
      if (!rawCfg) return false;
      const resolvedCfg = path.resolve(rawCfg);
      if (resolvedCfg === normalizedRef) return true;
      if (normalizedRef.startsWith(`${resolvedCfg}${path.sep}`)) return true;
      return false;
    });
    if (byPath) return byPath.id;

    throw new ServiceError(
      `未找到匹配的 Unity 项目: ${trimmed}`,
      404,
      "PROJECT_NOT_FOUND",
    );
  }

  async waitUntilReady(
    projectId: string,
    options?: { timeoutMs?: number; requireFrame?: boolean },
  ): Promise<UnityLiveStatus> {
    this.assertActive();
    const timeoutMs = Math.max(500, Math.min(300_000, options?.timeoutMs ?? 90_000));
    const requireFrame = options?.requireFrame === true;
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      const status = this.getLiveStatus(projectId);
      const sess = this.sessions.get(projectId);
      if (status.state === "error") {
        throw new ServiceError(
          status.error || "Unity 实时预览启动失败",
          502,
          "UNITY_PREVIEW_START_FAILED",
        );
      }
      if (status.state === "idle") {
        throw new ServiceError(
          status.error || "Unity 实时预览会话已退出（idle）。",
          409,
          "UNITY_PREVIEW_NOT_RUNNING",
        );
      }
      if (status.state === "streaming" && status.bridgeConnected) {
        if (!requireFrame) {
          return status;
        }
        if (sess?.lastFrame || status.nativeSurface) {
          return status;
        }
        // With 0 WS subscribers, verify Unity can deliver a real snapshot frame
        if (sess && sess.subscribers.size === 0) {
          try {
            await this.captureScreenshot(projectId, {
              fresh: true,
              timeoutMs: Math.min(5_000, Math.max(500, deadline - Date.now())),
            });
            return this.getLiveStatus(projectId);
          } catch {
            // keep polling until deadline
          }
        }
      }
      await new Promise<void>((r) => setTimeout(r, 200));
    }

    const last = this.getLiveStatus(projectId);
    throw new ServiceError(
      `等待 Unity 实时预览就绪超时（${timeoutMs}ms，当前状态=${last.state}，bridgeConnected=${last.bridgeConnected}）${last.error ? `：${last.error}` : ""}`,
      504,
      "UNITY_PREVIEW_WAIT_TIMEOUT",
    );
  }

  async dispatchInteractBatch(
    projectId: string,
    events: ReadonlyArray<Record<string, unknown>>,
  ): Promise<{ dispatched: number; results: Array<{ index: number; type: string; sent: boolean }> }> {
    this.assertActive();
    const results: Array<{ index: number; type: string; sent: boolean }> = [];
    for (let i = 0; i < events.length; i += 1) {
      const raw = events[i] ?? {};
      const delayMsRaw = typeof raw.delayMs === "number" ? raw.delayMs : 0;
      const delayMs = Math.max(0, Math.min(2_000, Math.round(delayMsRaw)));
      if (delayMs > 0) {
        await new Promise<void>((r) => setTimeout(r, delayMs));
      }
      const { delayMs: _d, ...eventBody } = raw;
      const parsed = UnityLiveInputEventSchema.safeParse(eventBody);
      if (!parsed.success) {
        throw new ServiceError(
          `interact 事件 #${i} 参数非法: ${parsed.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ")}`,
          400,
          "INVALID_INPUT_EVENT",
        );
      }
      const sent = this.sendInput(projectId, parsed.data);
      results.push({ index: i, type: parsed.data.type, sent: sent.sent });
    }
    return { dispatched: results.length, results };
  }

  async handleAgentRpc(
    body: Record<string, unknown>,
    caller?: StudioPluginAgentCallerContext,
  ): Promise<Record<string, unknown>> {
    this.assertActive();
    const method = String(body.method ?? body.action ?? "").trim();
    if (!method) {
      throw new ServiceError("缺少 RPC method 字段", 400, "MISSING_METHOD");
    }

    if (method === "projects") {
      return { ok: true, data: { projects: this.listUnityProjects() } };
    }

    const rawProjectRef =
      typeof body.project === "string" && body.project.trim()
        ? body.project.trim()
        : typeof body.projectId === "string" && body.projectId.trim()
          ? body.projectId.trim()
          : caller?.projectId && caller.projectId !== "local-cli"
            ? caller.projectId
            : "";
    const projectId = this.resolveProjectId(rawProjectRef);

    if (method === "status") {
      return {
        ok: true,
        data: {
          projectId,
          preview: this.opts.unityPreviewService.getUnityPreviewStatus(projectId),
          live: this.getLiveStatus(projectId),
        },
      };
    }

    if (method === "start") {
      const startStatus = await this.startLiveSession(projectId, {
        carrier: body.carrier as UnityLiveCarrier | undefined,
        fps: typeof body.fps === "number" ? body.fps : undefined,
        quality: typeof body.quality === "number" ? body.quality : undefined,
        width: typeof body.width === "number" ? body.width : undefined,
        height: typeof body.height === "number" ? body.height : undefined,
        sceneName: typeof body.sceneName === "string" ? body.sceneName : undefined,
        rebuildPlayer: body.rebuildPlayer === true,
        launchEditor: body.launchEditor !== undefined ? Boolean(body.launchEditor) : true,
        autoEnterPlay:
          typeof body.autoEnterPlay === "boolean" ? body.autoEnterPlay : undefined,
        backgroundEditor:
          typeof body.backgroundEditor === "boolean" ? body.backgroundEditor : undefined,
      });
      if (body.wait === true) {
        const ready = await this.waitUntilReady(projectId, {
          timeoutMs: typeof body.timeoutMs === "number" ? body.timeoutMs : 90_000,
          requireFrame: body.requireFrame === true,
        });
        return { ok: true, data: ready };
      }
      return { ok: true, data: startStatus };
    }

    if (method === "wait") {
      const ready = await this.waitUntilReady(projectId, {
        timeoutMs: typeof body.timeoutMs === "number" ? body.timeoutMs : 90_000,
        requireFrame: body.requireFrame === true,
      });
      return { ok: true, data: ready };
    }

    if (method === "stop") {
      const stopped = await this.stopLiveSession(projectId);
      return { ok: true, data: stopped };
    }

    if (method === "interact") {
      if (Array.isArray(body.events)) {
        const res = await this.dispatchInteractBatch(
          projectId,
          body.events as Array<Record<string, unknown>>,
        );
        return { ok: true, data: res };
      }
      if (body.event && typeof body.event === "object" && !Array.isArray(body.event)) {
        const res = await this.dispatchInteractBatch(projectId, [
          body.event as Record<string, unknown>,
        ]);
        return { ok: true, data: res };
      }
      throw new ServiceError("interact 需要提供 event 或 events 数组", 400, "INVALID_INPUT_EVENT");
    }

    if (method === "control") {
      const rawAction = String(body.action ?? "").trim();
      const mappedAction = rawAction === "resume" ? "play" : rawAction;
      if (mappedAction === "open_visible_editor") {
        const status = await this.openVisibleEditor(projectId);
        return { ok: true, data: { sent: true, status } };
      }
      const parsedCtrl = UnityLiveControlBodySchema.safeParse({
        action: mappedAction,
        sceneName: typeof body.sceneName === "string" ? body.sceneName : undefined,
        fps: typeof body.fps === "number" ? body.fps : undefined,
        quality: typeof body.quality === "number" ? body.quality : undefined,
        width: typeof body.width === "number" ? body.width : undefined,
        height: typeof body.height === "number" ? body.height : undefined,
      });
      if (!parsedCtrl.success) {
        throw new ServiceError(
          `control 参数非法: ${parsedCtrl.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ")}`,
          400,
          "INVALID_CONTROL_COMMAND",
        );
      }
      return { ok: true, data: this.sendControl(projectId, parsedCtrl.data) };
    }

    if (method === "screenshot") {
      const shot = await this.captureScreenshot(projectId, {
        fileName: typeof body.fileName === "string" ? body.fileName : undefined,
        timeoutMs: typeof body.timeoutMs === "number" ? body.timeoutMs : undefined,
        fresh: body.fresh === true,
      });
      const includeBase64 = body.includeBase64 !== false;
      return {
        ok: true,
        data: {
          filePath: shot.filePath,
          width: shot.width,
          height: shot.height,
          codec: shot.codec,
          ts: shot.ts,
          ...(includeBase64 ? { dataBase64: shot.dataBase64 } : {}),
        },
      };
    }

    if (method === "console") {
      const limit = typeof body.limit === "number" ? body.limit : 100;
      const level = typeof body.level === "string" ? body.level.trim().toLowerCase() : "";
      let entries = this.getConsoleEntries(projectId, limit);
      if (level) {
        entries = entries.filter((e) => e.level === level);
      }
      return { ok: true, data: { entries } };
    }

    throw new ServiceError(`未知的 preview RPC method: ${method}`, 400, "UNKNOWN_METHOD");
  }

  async handleMcpRpcRequest(
    body: Record<string, unknown>,
  ): Promise<Record<string, unknown> | null> {
    const id = body.id;
    const method = typeof body.method === "string" ? body.method : "";

    if (method === "notifications/initialized") {
      return null;
    }

    if (method === "initialize") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: {
            name: "gs-unity-preview",
            version: "2.0.0",
          },
        },
      };
    }

    if (method === "tools/list") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          tools: [
            {
              name: "unity_preview_status",
              description: "获取指定 Unity 项目的工程检测、WebGL 产物与原生实时推流（Live）状态",
              inputSchema: {
                type: "object",
                properties: { projectId: { type: "string" } },
                required: ["projectId"],
              },
            },
            {
              name: "unity_preview_start_live",
              description: "启动 Unity 原生实时画面推流（支持 editor_attach 或 standalone_player 双载体）",
              inputSchema: {
                type: "object",
                properties: {
                  projectId: { type: "string" },
                  carrier: { type: "string", enum: ["editor_attach", "standalone_player"] },
                  fps: { type: "number" },
                  quality: { type: "number" },
                  width: { type: "number" },
                  height: { type: "number" },
                  sceneName: { type: "string" },
                  launchEditor: { type: "boolean" },
                  autoEnterPlay: { type: "boolean" },
                  backgroundEditor: { type: "boolean" },
                  rebuildPlayer: { type: "boolean" },
                },
                required: ["projectId"],
              },
            },
            {
              name: "unity_preview_stop_live",
              description: "停止 Unity 实时推流并回收后台 Standalone Player 进程",
              inputSchema: {
                type: "object",
                properties: { projectId: { type: "string" } },
                required: ["projectId"],
              },
            },
            {
              name: "unity_preview_control",
              description: "向运行中的 Unity 实例发送控制指令（play / pause / step / load_scene / reload_scene / set_quality / set_resolution / exit_play / refresh_assets / open_visible_editor）",
              inputSchema: {
                type: "object",
                properties: {
                  projectId: { type: "string" },
                  action: {
                    type: "string",
                    enum: [
                      "play",
                      "pause",
                      "step",
                      "load_scene",
                      "reload_scene",
                      "set_quality",
                      "set_resolution",
                      "exit_play",
                      "refresh_assets",
                      "open_visible_editor",
                    ],
                  },
                  sceneName: { type: "string" },
                  fps: { type: "number" },
                  quality: { type: "number" },
                  width: { type: "number" },
                  height: { type: "number" },
                },
                required: ["projectId", "action"],
              },
            },
            {
              name: "unity_preview_interact",
              description: "向运行中的 Unity 实时画面注入鼠标点击/拖拽/悬停/滚轮、触控、键盘或文本输入（归一化坐标 x,y 范围为 0..1）",
              inputSchema: {
                type: "object",
                properties: {
                  projectId: { type: "string" },
                  type: {
                    type: "string",
                    enum: [
                      "pointer_move",
                      "pointer_down",
                      "pointer_up",
                      "pointer_cancel",
                      "pointer_enter",
                      "pointer_leave",
                      "wheel",
                      "key_down",
                      "key_up",
                      "text_input",
                      "focus_change",
                    ],
                  },
                  x: { type: "number" },
                  y: { type: "number" },
                  button: { type: "number" },
                  buttons: { type: "number" },
                  pointerId: { type: "number" },
                  pointerType: { type: "string", enum: ["mouse", "touch", "pen"] },
                  clickCount: { type: "number" },
                  pressure: { type: "number" },
                  deltaX: { type: "number" },
                  deltaY: { type: "number" },
                  deltaMode: { type: "number" },
                  modifiers: { type: "number" },
                  code: { type: "string" },
                  key: { type: "string" },
                  repeat: { type: "boolean" },
                  text: { type: "string" },
                  focused: { type: "boolean" },
                },
                required: ["projectId", "type"],
              },
            },
            {
              name: "unity_preview_screenshot",
              description: "截取当前 Unity 实时推流画面并落盘到项目预览截图目录，返回路径与分辨率信息",
              inputSchema: {
                type: "object",
                properties: {
                  projectId: { type: "string" },
                  fileName: { type: "string" },
                  fresh: { type: "boolean" },
                },
                required: ["projectId"],
              },
            },
            {
              name: "unity_preview_console",
              description: "读取 Unity 运行时最近采集的 Console 日志/告警/异常列表",
              inputSchema: {
                type: "object",
                properties: {
                  projectId: { type: "string" },
                  limit: { type: "number" },
                },
                required: ["projectId"],
              },
            },
          ],
        },
      };
    }

    if (method === "tools/call") {
      const params = (body.params ?? {}) as {
        name?: string;
        arguments?: Record<string, unknown>;
      };
      const name = String(params.name ?? "");
      const args = (params.arguments ?? {}) as Record<string, unknown>;
      const projectId = String(args.projectId ?? "").trim();
      try {
        if (!projectId) {
          throw new Error("Missing required argument: projectId");
        }
        let resultData: unknown;
        if (name === "unity_preview_status") {
          resultData = {
            preview: this.opts.unityPreviewService.getUnityPreviewStatus(projectId),
            live: this.getLiveStatus(projectId),
          };
        } else if (name === "unity_preview_start_live") {
          resultData = await this.startLiveSession(projectId, {
            carrier: args.carrier as UnityLiveCarrier | undefined,
            fps: typeof args.fps === "number" ? args.fps : undefined,
            quality: typeof args.quality === "number" ? args.quality : undefined,
            width: typeof args.width === "number" ? args.width : undefined,
            height: typeof args.height === "number" ? args.height : undefined,
            sceneName: typeof args.sceneName === "string" ? args.sceneName : undefined,
            launchEditor:
              typeof args.launchEditor === "boolean" ? args.launchEditor : undefined,
            autoEnterPlay:
              typeof args.autoEnterPlay === "boolean" ? args.autoEnterPlay : undefined,
            backgroundEditor:
              typeof args.backgroundEditor === "boolean" ? args.backgroundEditor : undefined,
            rebuildPlayer: Boolean(args.rebuildPlayer),
          });
        } else if (name === "unity_preview_stop_live") {
          resultData = await this.stopLiveSession(projectId);
        } else if (name === "unity_preview_control") {
          resultData = this.sendControl(projectId, {
            action: args.action as UnityLiveControlBody["action"],
            sceneName: typeof args.sceneName === "string" ? args.sceneName : undefined,
            fps: typeof args.fps === "number" ? args.fps : undefined,
            quality: typeof args.quality === "number" ? args.quality : undefined,
            width: typeof args.width === "number" ? args.width : undefined,
            height: typeof args.height === "number" ? args.height : undefined,
          });
        } else if (name === "unity_preview_interact") {
          const { projectId: _pid, ...ev } = args;
          resultData = this.sendInput(projectId, ev as unknown as UnityLiveInputEvent);
        } else if (name === "unity_preview_screenshot") {
          const shot = await this.captureScreenshot(projectId, {
            fileName: typeof args.fileName === "string" ? args.fileName : undefined,
            fresh: args.fresh === true,
          });
          resultData = {
            filePath: shot.filePath,
            width: shot.width,
            height: shot.height,
            codec: shot.codec,
            ts: shot.ts,
          };
        } else if (name === "unity_preview_console") {
          resultData = {
            entries: this.getConsoleEntries(
              projectId,
              typeof args.limit === "number" ? args.limit : 100,
            ),
          };
        } else {
          throw new Error(`Unknown Unity preview MCP tool: ${name}`);
        }
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(resultData, null, 2) }],
          },
        };
      } catch (err) {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [
              {
                type: "text",
                text: err instanceof Error ? err.message : String(err),
              },
            ],
          },
        };
      }
    }

    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  }

  async close(): Promise<void> {
    await Promise.allSettled(
      Array.from(this.sessions.keys()).map((projectId) =>
        this.stopLiveSession(projectId),
      ),
    );
    this.sessions.clear();
  }
}
