import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import {
  UNITY_GAME_PREVIEW_PLUGIN_ID,
  UNITY_LIVE_CODEC_ID_H264,
  UNITY_LIVE_CODEC_ID_JPEG,
  UNITY_LIVE_FRAME_HEADER_BYTES,
  UNITY_LIVE_FRAME_MAGIC,
  type UnityLiveCarrier,
  type UnityLiveCodec,
  type UnityLiveConsoleEntry,
  type UnityLiveControlBody,
  type UnityLiveInputEvent,
  type UnityLiveServerWsEvent,
  type UnityLiveSessionState,
  type UnityLiveStartBody,
  type UnityLiveStatus,
} from "@gamestudio/protocol";
import type { ServerConfig } from "../../config.js";
import { killPosixProcessTree } from "../../scheduling/acp-client.js";
import { ServiceError } from "../../services/json-helpers.js";
import type { ProjectService } from "../../services/project-service.js";
import type { StudioPluginService } from "../../services/studio-plugin-service.js";
import type { UnityPreviewService } from "../../services/unity-preview-service.js";
import { ensureUnityLiveBridgeInstalled } from "./bridge-generator.js";

const BRIDGE_CHANNEL_JSON = 1;
const BRIDGE_CHANNEL_VIDEO = 2;
const MAX_BRIDGE_PACKET_BYTES = 16 * 1024 * 1024;
const MAX_CONSOLE_ENTRIES = 200;
const DEFAULT_IDLE_TIMEOUT_MS = 300_000;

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
  }) => Promise<{ stop: () => Promise<void> }>;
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
  sceneName: string | null;
  isPlaying: boolean;
  isPaused: boolean;
  token: string;
  tcpServer: net.Server | null;
  tcpPort: number | null;
  bridgeSocket: net.Socket | null;
  bridgeAuthenticated: boolean;
  attachFilePath: string | null;
  playerHandle: { stop: () => Promise<void> } | null;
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
  consoleEntries: UnityLiveConsoleEntry[];
  nextConsoleId: number;
  subscribers: Set<(ev: UnityLiveServerWsEvent) => void>;
  idleTimer: ReturnType<typeof setTimeout> | null;
  error: string | null;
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
        sceneName: null,
        isPlaying: false,
        isPaused: false,
        token: crypto.randomBytes(24).toString("hex"),
        tcpServer: null,
        tcpPort: null,
        bridgeSocket: null,
        bridgeAuthenticated: false,
        attachFilePath: null,
        playerHandle: null,
        buildProcess: null,
        buildLogTail: [],
        lastFrame: null,
        consoleEntries: [],
        nextConsoleId: 1,
        subscribers: new Set(),
        idleTimer: null,
        error: null,
      };
      this.sessions.set(projectId, sess);
    }
    return sess;
  }

  getLiveStatus(projectId: string): UnityLiveStatus {
    this.opts.projectService.requireProjectById(projectId);
    const inspection = this.opts.unityPreviewService.inspectUnityProject(projectId);
    const storageRoot =
      this.opts.unityPreviewService.resolvePreviewStorageRootForProject(projectId);
    const target = resolveStandaloneBuildOutputTarget(storageRoot);
    const actualExec =
      process.platform === "darwin"
        ? resolveActualMacExecutable(target.outputPath, target.executablePath)
        : target.executablePath;
    const standalonePlayerReady = fs.existsSync(actualExec);

    const sess = this.sessions.get(projectId);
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
      subscribers: sess?.subscribers.size ?? 0,
      bridgeConnected: Boolean(sess?.bridgeSocket && sess.bridgeAuthenticated),
      editorRunning: Boolean(inspection.editorRunning),
      standalonePlayerReady,
      standalonePlayerPath: standalonePlayerReady ? actualExec : null,
      bridgeInstalled: Boolean(inspection.bridgeInstalled),
      lastFrameAt: sess?.lastFrame?.ts ?? null,
      error: sess?.error ?? null,
      buildLogTail: sess?.buildLogTail ? [...sess.buildLogTail] : [],
    };
  }

  private broadcast(sess: ProjectLiveSession, event: UnityLiveServerWsEvent): void {
    for (const listener of sess.subscribers) {
      try {
        listener(event);
      } catch {
        // isolate failing subscriber
      }
    }
  }

  private broadcastState(sess: ProjectLiveSession): void {
    try {
      this.broadcast(sess, {
        type: "state",
        status: this.getLiveStatus(sess.projectId),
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

  subscribeClient(
    projectId: string,
    listener: (ev: UnityLiveServerWsEvent) => void,
  ): () => void {
    this.opts.projectService.requireProjectById(projectId);
    const sess = this.getOrCreateSession(projectId);
    const wasZero = sess.subscribers.size === 0;
    sess.subscribers.add(listener);
    this.clearIdleTimer(sess);

    // Send initial state + cached latest frame immediately
    listener({ type: "state", status: this.getLiveStatus(projectId) });
    if (sess.lastFrame) {
      listener({
        type: "frame",
        codec: sess.lastFrame.codec,
        width: sess.lastFrame.width,
        height: sess.lastFrame.height,
        keyframe: sess.lastFrame.keyframe,
        dataBase64: sess.lastFrame.buffer.toString("base64"),
        ts: sess.lastFrame.ts,
      });
    }

    if (wasZero && sess.bridgeAuthenticated) {
      this.sendBridgeJson(sess, { type: "set_streaming", active: true });
    }
    this.broadcastState(sess);

    return () => {
      sess.subscribers.delete(listener);
      if (sess.subscribers.size === 0) {
        if (sess.bridgeAuthenticated) {
          this.sendBridgeJson(sess, { type: "set_streaming", active: false });
        }
        this.scheduleIdleReclaimIfNeeded(sess);
      }
      this.broadcastState(sess);
    };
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
            sess.state = "streaming";
            sess.error = null;
            if (typeof msg.sceneName === "string" && msg.sceneName.trim()) {
              sess.sceneName = msg.sceneName.trim();
            }
            if (typeof msg.width === "number" && msg.width > 0) sess.width = msg.width;
            if (typeof msg.height === "number" && msg.height > 0) sess.height = msg.height;
            if (typeof msg.isPlaying === "boolean") sess.isPlaying = msg.isPlaying;
            if (typeof msg.isPaused === "boolean") {
              sess.isPaused = msg.isPaused;
              if (msg.isPaused) sess.state = "paused";
            }
            // Inform bridge whether viewers are currently subscribed
            this.sendBridgeJson(sess, {
              type: "set_streaming",
              active: sess.subscribers.size > 0,
            });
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
        if (sess.state === "streaming" || sess.state === "paused") {
          sess.state = sess.carrier === "editor_attach" ? "starting" : "idle";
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
      if (typeof msg.sceneName === "string" && msg.sceneName.trim()) {
        sess.sceneName = msg.sceneName.trim();
      }
      if (typeof msg.isPlaying === "boolean") sess.isPlaying = msg.isPlaying;
      if (typeof msg.isPaused === "boolean") {
        sess.isPaused = msg.isPaused;
        sess.state = msg.isPaused ? "paused" : "streaming";
      }
      this.broadcastState(sess);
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
    const codec: UnityLiveCodec =
      codecId === UNITY_LIVE_CODEC_ID_H264 ? "h264" : "jpeg";
    if (codecId !== UNITY_LIVE_CODEC_ID_JPEG && codecId !== UNITY_LIVE_CODEC_ID_H264) {
      return;
    }
    const payload = Buffer.from(
      body.subarray(
        UNITY_LIVE_FRAME_HEADER_BYTES,
        UNITY_LIVE_FRAME_HEADER_BYTES + payloadLen,
      ),
    );
    const now = Date.now();
    sess.codec = codec;
    sess.width = width;
    sess.height = height;
    sess.lastFrame = {
      codec,
      width,
      height,
      keyframe: (flags & 1) === 1,
      buffer: payload,
      ts: now,
    };

    // Rolling 2-second FPS window
    sess.frameTimestamps.push(now);
    const cutoff = now - 2_000;
    while (sess.frameTimestamps.length > 0 && sess.frameTimestamps[0]! < cutoff) {
      sess.frameTimestamps.shift();
    }
    sess.measuredFps = Math.round((sess.frameTimestamps.length / 2) * 10) / 10;

    if (sess.subscribers.size > 0) {
      this.broadcast(sess, {
        type: "frame",
        codec,
        width,
        height,
        keyframe: (flags & 1) === 1,
        dataBase64: payload.toString("base64"),
        ts: now,
      });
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
  }): Promise<{ stop: () => Promise<void> }> {
    if (this.opts.hooks?.spawnStandalonePlayer) {
      return this.opts.hooks.spawnStandalonePlayer({
        projectId: params.sess.projectId,
        executablePath: params.executablePath,
        cwd: params.cwd,
        args: params.args,
      });
    }
    const child = spawn(params.executablePath, params.args, {
      cwd: params.cwd,
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
      windowsHide: true,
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
        if (child.killed || child.exitCode !== null) return;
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
            if (child.exitCode === null) {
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

    const sess = this.getOrCreateSession(projectId);
    await this.stopLiveSession(projectId);

    const carrier: UnityLiveCarrier =
      input.carrier ??
      (inspection.editorRunning ? "editor_attach" : "standalone_player");

    sess.carrier = carrier;
    sess.codec = input.codec ?? "jpeg";
    sess.targetFps = input.fps ?? 24;
    sess.quality = input.quality ?? 75;
    sess.width = input.width ?? 1280;
    sess.height = input.height ?? 720;
    sess.token = crypto.randomBytes(24).toString("hex");
    sess.error = null;
    sess.buildLogTail = [];
    sess.state = "preparing";
    this.broadcastState(sess);

    // Install isolated git-excluded C# Bridge
    ensureUnityLiveBridgeInstalled(unityDir, inspection.workspacePath);

    const bridgePort = await this.ensureBridgeTcpServer(sess);
    const storageRoot =
      this.opts.unityPreviewService.resolvePreviewStorageRootForProject(projectId);
    fs.mkdirSync(storageRoot, { recursive: true });

    if (carrier === "editor_attach") {
      const attachPath = path.join(storageRoot, "live-attach.json");
      fs.writeFileSync(
        attachPath,
        JSON.stringify(
          {
            host: "127.0.0.1",
            port: bridgePort,
            token: sess.token,
            projectId,
            targetFps: sess.targetFps,
            quality: sess.quality,
            width: sess.width,
            height: sess.height,
            sceneName: input.sceneName ?? null,
            createdAt: Date.now(),
          },
          null,
          2,
        ),
        "utf8",
      );
      sess.attachFilePath = attachPath;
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

    if (!fs.existsSync(executablePath) || input.rebuildPlayer) {
      if (inspection.editorRunning) {
        sess.state = "error";
        sess.error =
          "检测到 Unity Editor 正在打开当前工程（Temp/UnityLockfile 存在），无法同时触发无头构建；请先切到「附着运行中 Editor」模式，或关闭 Unity Editor 后再构建 Standalone Player。";
        this.broadcastState(sess);
        throw new ServiceError(sess.error, 409, "UNITY_EDITOR_LOCKED");
      }
      const plugin = this.opts.pluginService.getPlugin(UNITY_GAME_PREVIEW_PLUGIN_ID);
      const configuredEditor =
        input.editorPath?.trim() ||
        (typeof plugin?.config?.unityEditorPath === "string"
          ? plugin.config.unityEditorPath.trim()
          : undefined);
      const editor =
        this.opts.unityPreviewService.discoverUnityEditors(configuredEditor)[0] ?? null;
      if (!editor) {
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
        editorPath: editor.editorPath,
        outputPath: target.outputPath,
      })
        .then(async () => {
          if (sess.state !== "building_player") return;
          const builtExec =
            process.platform === "darwin"
              ? resolveActualMacExecutable(target.outputPath, target.executablePath)
              : target.executablePath;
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
    sess.playerHandle = await this.spawnPlayerRuntime({
      sess,
      executablePath,
      cwd: path.dirname(executablePath),
      args,
    });
    this.scheduleIdleReclaimIfNeeded(sess);
    this.broadcastState(sess);
  }

  async stopLiveSession(projectId: string): Promise<UnityLiveStatus> {
    const sess = this.sessions.get(projectId);
    if (!sess) {
      return this.getLiveStatus(projectId);
    }
    this.clearIdleTimer(sess);

    if (sess.buildProcess && sess.buildProcess.exitCode === null) {
      const pid = sess.buildProcess.pid;
      if (pid && process.platform !== "win32") {
        killPosixProcessTree(pid, "SIGTERM");
      } else {
        try {
          sess.buildProcess.kill("SIGTERM");
        } catch {}
      }
      sess.buildProcess = null;
    }

    if (sess.playerHandle) {
      await sess.playerHandle.stop().catch(() => undefined);
      sess.playerHandle = null;
    }

    if (sess.bridgeSocket) {
      try {
        sess.bridgeSocket.destroy();
      } catch {}
      sess.bridgeSocket = null;
      sess.bridgeAuthenticated = false;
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

    sess.state = "idle";
    sess.isPlaying = false;
    sess.isPaused = false;
    sess.measuredFps = 0;
    sess.frameTimestamps = [];
    sess.error = null;
    this.broadcastState(sess);
    return this.getLiveStatus(projectId);
  }

  sendControl(projectId: string, command: UnityLiveControlBody): { sent: boolean } {
    this.assertActive();
    const sess = this.sessions.get(projectId);
    if (!sess) return { sent: false };
    if (command.action === "set_quality") {
      if (command.fps) sess.targetFps = command.fps;
      if (command.quality) sess.quality = command.quality;
    } else if (command.action === "set_resolution") {
      if (command.width) sess.width = command.width;
      if (command.height) sess.height = command.height;
    }
    const sent = this.sendBridgeJson(sess, {
      type: "control",
      ...command,
    });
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

  captureScreenshot(
    projectId: string,
    options?: { fileName?: string },
  ): {
    filePath: string;
    width: number;
    height: number;
    codec: UnityLiveCodec;
    ts: number;
    dataBase64: string;
  } {
    this.assertActive();
    const sess = this.sessions.get(projectId);
    if (!sess?.lastFrame) {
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
    const ext = sess.lastFrame.codec === "jpeg" ? ".jpg" : ".bin";
    const finalName = safeBase.endsWith(ext) ? safeBase : `${safeBase}${ext}`;
    const filePath = path.join(shotsDir, finalName);
    fs.writeFileSync(filePath, sess.lastFrame.buffer);
    return {
      filePath,
      width: sess.lastFrame.width,
      height: sess.lastFrame.height,
      codec: sess.lastFrame.codec,
      ts: sess.lastFrame.ts,
      dataBase64: sess.lastFrame.buffer.toString("base64"),
    };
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
              description: "向运行中的 Unity 实例发送控制指令（play / pause / step / load_scene / reload_scene）",
              inputSchema: {
                type: "object",
                properties: {
                  projectId: { type: "string" },
                  action: {
                    type: "string",
                    enum: ["play", "pause", "step", "load_scene", "reload_scene", "set_quality"],
                  },
                  sceneName: { type: "string" },
                  fps: { type: "number" },
                  quality: { type: "number" },
                },
                required: ["projectId", "action"],
              },
            },
            {
              name: "unity_preview_interact",
              description: "向运行中的 Unity 实时画面注入鼠标点击/移动/滚轮或键盘输入（归一化坐标 x,y 范围为 0..1）",
              inputSchema: {
                type: "object",
                properties: {
                  projectId: { type: "string" },
                  type: {
                    type: "string",
                    enum: ["pointer_move", "pointer_down", "pointer_up", "wheel", "key_down", "key_up", "text_input"],
                  },
                  x: { type: "number" },
                  y: { type: "number" },
                  button: { type: "number" },
                  code: { type: "string" },
                  text: { type: "string" },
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
          });
        } else if (name === "unity_preview_interact") {
          const { projectId: _pid, ...ev } = args;
          resultData = this.sendInput(projectId, ev as unknown as UnityLiveInputEvent);
        } else if (name === "unity_preview_screenshot") {
          const shot = this.captureScreenshot(projectId, {
            fileName: typeof args.fileName === "string" ? args.fileName : undefined,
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
