import crypto from "node:crypto";
import type { IncomingMessage, Server as HttpServer } from "node:http";
import path from "node:path";
import type { Duplex } from "node:stream";
import type Database from "better-sqlite3";
import { WebSocket, WebSocketServer } from "ws";
import {
  RunnerToServerMessageSchema,
  type DiscussionToolEvent,
  type Gate,
  type RunMessageMode,
  type RunStatus,
  type RunnerToServerMessage,
  type ServerToRunnerMessage,
  type ServerToWebEvent,
  type Task,
  type TaskRun,
} from "@gamestudio/protocol";
import type { AuthService, AuthUser } from "../auth/auth-service.js";
import {
  AuthError,
  hashToken,
  signTaskToken,
  type TaskTokenRevocationSet,
  verifyTaskToken,
} from "../auth/tokens.js";
import type { ServerConfig } from "../config.js";
import { backupDatabase } from "../db/database.js";
import { logRuntimeEvent, sanitizeLogPath } from "../lib/runtime-log.js";
import type { ArtifactService } from "../services/artifact-service.js";
import type { BlockerService } from "../services/blocker-service.js";
import type { BlueprintService } from "../services/blueprint-service.js";
import type {
  ConversationService,
  McpSideEffect,
} from "../services/conversation-service.js";
import type { DiscussionService } from "../services/discussion-service.js";
import type { GateService } from "../services/gate-service.js";
import { ServiceError } from "../services/json-helpers.js";
import type {
  LockService,
  ReleasedGrant,
  RevokedLockInfo,
} from "../services/lock-service.js";
import type { McpDispatcher } from "../services/mcp-dispatcher.js";
import type { ProjectService } from "../services/project-service.js";
import type { RunnerService } from "../services/runner-service.js";
import type {
  DispatchedRunPlan,
  SchedulerService,
} from "../services/scheduler-service.js";
import type { SkillService } from "../services/skill-service.js";
import {
  TERMINAL_RUN_STATUSES,
  collectChildArtifactIdsForEpic,
  type TaskService,
} from "../services/task-service.js";
import type { TranscriptCoalescer } from "./transcript-buffer.js";

export interface RegisteredPluginWsChannel {
  pluginId: string;
  channel: string;
  isActive: () => boolean;
  onConnect: (
    ws: WebSocket,
    user: AuthUser,
    searchParams: URLSearchParams,
  ) => void;
}

const SWEEP_INTERVAL_MS = 15_000;
const DAILY_MAINTENANCE_MS = 24 * 3600 * 1000;
export const DEFAULT_WS_MAX_BUFFERED_BYTES = 4 * 1024 * 1024;
export const DEFAULT_MAX_PENDING_RUN_MESSAGES = 500;
const DROPPABLE_STREAM_EVENT_TYPES: ReadonlySet<string> = new Set([
  "worker.stream",
  "transcript.delta",
  "discussion.delta",
  "bot_turn.delta",
]);

/**
 * Determines whether a WebSocket event may be dropped when a slow client exceeds
 * the 4 MB `bufferedAmount` watermark. `execution.telemetry` is droppable ONLY
 * for throttled progress ticks (`isProgressTick === true`); phase transitions
 * must NEVER be dropped.
 */
export function isDroppableEvent(ev: ServerToWebEvent): boolean {
  if (DROPPABLE_STREAM_EVENT_TYPES.has(ev.type)) {
    return true;
  }
  if (ev.type === "execution.telemetry") {
    return ev.isProgressTick === true;
  }
  return false;
}

type RunStartMsg = Extract<ServerToRunnerMessage, { type: "run.start" }>;
type RunMessageMsg = Extract<ServerToRunnerMessage, { type: "run.message" }>;

export interface WsHubOptions {
  config: ServerConfig;
  db: Database.Database;
  authService: AuthService;
  projectService: ProjectService;
  runnerService: RunnerService;
  skillService: SkillService;
  taskService: TaskService;
  schedulerService: SchedulerService;
  lockService: LockService;
  blockerService: BlockerService;
  gateService: GateService;
  artifactService: ArtifactService;
  conversationService: ConversationService;
  discussionService?: DiscussionService;
  blueprintService?: BlueprintService;
  mcpDispatcher: McpDispatcher;
  revocationSet: TaskTokenRevocationSet;
  transcriptCoalescer: TranscriptCoalescer;
  /** Maximum socket `bufferedAmount` before dropping recoverable stream chunks (default 4 MB). */
  maxBufferedAmountBytes?: number;
  /** Maximum global FIFO entries retained in `pendingRunMessages` (default 500). */
  maxPendingRunMessages?: number;
}

interface RunnerSocketState {
  tokenId: string;
  runnerId: string | null;
}

interface WebClientState {
  userId: string;
  subscribedProjectId: string | null;
  sessionTokenHash?: string;
}

interface CachedRunMeta {
  projectId: string;
  taskId: string;
  memberId: string;
  runnerId: string;
}

interface PendingRunMessageEntry {
  runId: string;
  mode: RunMessageMode;
  messageMd: string;
  messageId?: string;
  payload?: Record<string, unknown>;
  enqueuedSeq: number;
}

interface PendingInspectRequest {
  runnerId: string;
  resolve: (
    result: Extract<RunnerToServerMessage, { type: "runner.inspect_path_result" }>,
  ) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface TrackedDiscussionRun {
  discussionId: string;
  projectId: string | null;
  runnerId: string;
  agentId: string;
  externalSessionId: string | null;
  bufferText: string;
  bufferTruncated: boolean;
  toolEvents: DiscussionToolEvent[];
  settled: boolean;
  startedAt: number;
  lastActivityAt: number;
}

const MAX_DISCUSSION_BUFFER_CHARS = 512 * 1024;
const MAX_DISCUSSION_TOOL_EVENTS = 200;
const MAX_DISCUSSION_TOOL_EVENT_TEXT_CHARS = 4096;
const MAX_TRACKED_DISCUSSION_RUNS = 200;
const MAX_DISCUSSION_RUN_IDLE_MS = 30 * 60 * 1000;

function releaseDiscussionRunBuffers(discRun: TrackedDiscussionRun): void {
  discRun.bufferText = "";
  discRun.toolEvents.length = 0;
}

function appendDiscussionDeltaToRun(
  discRun: TrackedDiscussionRun,
  msg: Extract<RunnerToServerMessage, { type: "transcript.delta" }>,
): void {
  discRun.lastActivityAt = msg.ts || Date.now();
  if (msg.externalSessionId) {
    discRun.externalSessionId = msg.externalSessionId;
  }
  if (msg.eventKind === "assistant_delta" && msg.text) {
    if (!discRun.bufferTruncated) {
      const remaining = MAX_DISCUSSION_BUFFER_CHARS - discRun.bufferText.length;
      if (remaining <= 0) {
        discRun.bufferTruncated = true;
      } else if (msg.text.length > remaining) {
        discRun.bufferText += msg.text.slice(0, remaining);
        discRun.bufferTruncated = true;
      } else {
        discRun.bufferText += msg.text;
      }
    }
  } else if (
    msg.eventKind === "tool_use" ||
    msg.eventKind === "tool_result" ||
    msg.eventKind === "thinking_summary"
  ) {
    if (discRun.toolEvents.length < MAX_DISCUSSION_TOOL_EVENTS) {
      const cappedText =
        typeof msg.text === "string" &&
        msg.text.length > MAX_DISCUSSION_TOOL_EVENT_TEXT_CHARS
          ? msg.text.slice(0, MAX_DISCUSSION_TOOL_EVENT_TEXT_CHARS)
          : msg.text;
      discRun.toolEvents.push({
        seq: msg.seq,
        eventKind: msg.eventKind,
        toolName: msg.toolName,
        text: cappedText,
        payload: msg.payload,
      });
    }
  }
}

const WAITING_WAKEABLE_RUN_STATUSES = new Set<RunStatus>([
  "waiting_input",
  "waiting_reply",
  "paused_gate",
]);

function parseCookiesHeader(rawHeader: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!rawHeader) {
    return cookies;
  }
  for (const part of rawHeader.split(";")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const key = part.slice(0, eqIndex).trim();
    const rawVal = part.slice(eqIndex + 1).trim();
    if (!key) {
      continue;
    }
    try {
      cookies[key] = decodeURIComponent(rawVal);
    } catch {
      cookies[key] = rawVal;
    }
  }
  return cookies;
}

function rejectUpgrade(
  socket: Duplex,
  statusCode: 400 | 401 | 403 | 404,
  code: string,
  reqPath?: string,
): void {
  logRuntimeEvent("warn", "ws.hub", "auth.rejected", {
    statusCode,
    code,
    path: sanitizeLogPath(reqPath),
  });
  const statusText =
    statusCode === 400
      ? "Bad Request"
      : statusCode === 401
        ? "Unauthorized"
        : statusCode === 403
          ? "Forbidden"
          : "Not Found";
  socket.write(
    `HTTP/1.1 ${statusCode} ${statusText}\r\n` +
      "Content-Type: application/json\r\n" +
      "Connection: close\r\n\r\n" +
      JSON.stringify({ error: code }),
  );
  socket.destroy();
}

/**
 * 双向 WebSocket 控制枢纽：
 * - `/ws/runner`（Bearer Token 鉴权）：分发全部 RunnerToServerMessage 上行帧并投递下行控制指令
 * - `/ws/client`（Cookie 鉴权）：按项目订阅实时广播任务/Run/闸门/卡点/锁/转写流事件
 * - 后台巡检定时器：每 15s 扫失联 Runner（>90s）与超时问答（>15m），每日清理过期产物并热备 SQLite
 */
export class WsHub {
  private readonly runnerWss = new WebSocketServer({ noServer: true });
  private readonly clientWss = new WebSocketServer({ noServer: true });
  private readonly pluginWss = new WebSocketServer({ noServer: true });
  private readonly pluginWsChannels = new Map<string, RegisteredPluginWsChannel>();
  private readonly pluginSockets = new Set<WebSocket>();
  private readonly runnerSockets = new Map<string, WebSocket>();
  private readonly activeRunnerSockets = new Set<WebSocket>();
  private readonly runnerStates = new WeakMap<WebSocket, RunnerSocketState>();
  private readonly runnerMessageChains = new WeakMap<WebSocket, Promise<void>>();
  private readonly clientSockets = new Map<WebSocket, WebClientState>();
  private readonly runMetaCache = new Map<string, CachedRunMeta>();
  private readonly pendingRunMessages = new Map<string, PendingRunMessageEntry[]>();
  private readonly maxBufferedAmountBytes: number;
  private readonly maxPendingRunMessages: number;
  private pendingRunMessageTotal = 0;
  private nextPendingRunMsgSeq = 1;
  private droppedBackpressureFrames = 0;
  private evictedPendingRunMessages = 0;
  private readonly pendingInspectRequests = new Map<string, PendingInspectRequest>();
  private readonly discussionRuns = new Map<string, TrackedDiscussionRun>();

  private attachedServer: HttpServer | null = null;
  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private dailyTimer: ReturnType<typeof setInterval> | null = null;
  private activeBackupPromise: Promise<void> | null = null;
  private closed = false;

  private readonly upgradeHandler = (
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ) => {
    this.handleHttpUpgrade(req, socket, head);
  };

  constructor(private readonly deps: WsHubOptions) {
    this.maxBufferedAmountBytes = Math.max(
      0,
      Math.trunc(deps.maxBufferedAmountBytes ?? DEFAULT_WS_MAX_BUFFERED_BYTES),
    );
    this.maxPendingRunMessages = Math.max(
      1,
      Math.trunc(deps.maxPendingRunMessages ?? DEFAULT_MAX_PENDING_RUN_MESSAGES),
    );
    this.runnerWss.on("error", (err) => {
      logRuntimeEvent("error", "ws.hub", "ws.error", {
        channel: "runner",
        message: err instanceof Error ? err.message : String(err),
        error: err,
      });
    });
    this.clientWss.on("error", (err) => {
      logRuntimeEvent("error", "ws.hub", "ws.error", {
        channel: "client",
        message: err instanceof Error ? err.message : String(err),
        error: err,
      });
    });
    this.pluginWss.on("error", (err) => {
      logRuntimeEvent("error", "ws.hub", "ws.error", {
        channel: "plugin",
        message: err instanceof Error ? err.message : String(err),
        error: err,
      });
    });
  }

  /** 返回因慢客户端背压而被丢弃的高频可恢复流分片数 */
  getDroppedBackpressureFrameCount(): number {
    return this.droppedBackpressureFrames;
  }

  /** 返回因超过 FIFO 上限而被淘汰的离线 Runner 缓冲消息数 */
  getEvictedPendingRunMessageCount(): number {
    return this.evictedPendingRunMessages;
  }

  /** 返回当前离线 Runner 待投递消息缓冲条数 */
  getPendingRunMessageCount(runnerId?: string): number {
    if (runnerId !== undefined) {
      return this.pendingRunMessages.get(runnerId)?.length ?? 0;
    }
    return this.pendingRunMessageTotal;
  }

  /** 注册通用插件 WebSocket 通道（挂载路径：/ws/plugins/:pluginId/:channel） */
  registerPluginWsChannel(def: RegisteredPluginWsChannel): void {
    const key = `${def.pluginId}/${def.channel}`;
    this.pluginWsChannels.set(key, def);
  }

  unregisterPluginWsChannel(pluginId: string, channel?: string): void {
    if (channel) {
      this.pluginWsChannels.delete(`${pluginId}/${channel}`);
      return;
    }
    const prefix = `${pluginId}/`;
    for (const key of Array.from(this.pluginWsChannels.keys())) {
      if (key.startsWith(prefix)) {
        this.pluginWsChannels.delete(key);
      }
    }
  }

  /** 将 WebSocket 升级路由及后台定时器挂载到 HTTP Server */
  attachToServer(httpServer: HttpServer): void {
    if (this.attachedServer === httpServer) {
      return;
    }
    this.attachedServer = httpServer;
    httpServer.on("upgrade", this.upgradeHandler);
    this.startBackgroundTimers();
  }

  /** 向指定在线 Runner 下发控制指令，离线或发送失败时返回 false */
  sendToRunner(runnerId: string, msg: ServerToRunnerMessage): boolean {
    const ws = this.runnerSockets.get(runnerId);
    if (!ws) {
      return false;
    }
    return this.safeWsSend(ws, JSON.stringify(msg));
  }

  /** 通过指定在线 Runner 探测本机目录存在性、引擎类型及 .agents/skills */
  async inspectRunnerPath(
    runnerId: string,
    localPath: string,
    scanSkills = true,
    timeoutMs = 8_000,
  ): Promise<
    Extract<RunnerToServerMessage, { type: "runner.inspect_path_result" }>
  > {
    if (!this.isRunnerConnected(runnerId)) {
      throw new ServiceError(
        `Runner '${runnerId}' is offline`,
        409,
        "RUNNER_OFFLINE",
      );
    }

    const requestId = crypto.randomUUID();
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingInspectRequests.delete(requestId);
        reject(
          new ServiceError(
            `Inspect path timed out on runner '${runnerId}'`,
            504,
            "RUNNER_INSPECT_TIMEOUT",
          ),
        );
      }, timeoutMs);
      timer.unref?.();

      this.pendingInspectRequests.set(requestId, {
        runnerId,
        resolve,
        reject,
        timer,
      });

      const sent = this.sendToRunner(runnerId, {
        type: "runner.inspect_path",
        requestId,
        localPath,
        scanSkills,
      });
      if (!sent) {
        clearTimeout(timer);
        this.pendingInspectRequests.delete(requestId);
        reject(
          new ServiceError(
            `Failed to send inspect request to runner '${runnerId}'`,
            409,
            "RUNNER_OFFLINE",
          ),
        );
      }
    });
  }

  /** 返回当前内存中追踪的讨论运行实例数量（供运维监控与单测验证无泄漏） */
  getTrackedDiscussionRunCount(): number {
    return this.discussionRuns.size;
  }

  private evictDiscussionRun(runId: string): TrackedDiscussionRun | undefined {
    const tracked = this.discussionRuns.get(runId);
    if (tracked) {
      this.discussionRuns.delete(runId);
    }
    return tracked;
  }

  private evictStaleDiscussionRuns(graceMs: number, nowMs: number): void {
    for (const [discRunId, disc] of Array.from(this.discussionRuns.entries())) {
      const idleMs = nowMs - disc.lastActivityAt;
      const runnerOffline = !this.isRunnerConnected(disc.runnerId);
      const shouldEvict =
        disc.settled ||
        idleMs >= MAX_DISCUSSION_RUN_IDLE_MS ||
        (runnerOffline && idleMs >= graceMs);
      if (!shouldEvict) {
        continue;
      }
      this.discussionRuns.delete(discRunId);
      if (!disc.settled) {
        disc.settled = true;
        const reason = runnerOffline
          ? `Runner '${disc.runnerId}' 已离线超时`
          : "讨论回合长时间无活动已自动回收";
        const updated = this.deps.discussionService?.recordDiscussionSystemError(
          disc.discussionId,
          discRunId,
          reason,
        );
        this.deps.blueprintService?.clearPendingActionByDiscussionId(
          disc.discussionId,
        );
        if (updated) {
          this.broadcastToWeb(updated.projectId, {
            type: "discussion.updated",
            discussionId: updated.id,
            projectId: updated.projectId,
            status: updated.status,
            activeRunId: updated.activeRunId,
            ts: nowMs,
          });
        }
      }
      releaseDiscussionRunBuffers(disc);
    }
  }

  /** 派发独立方案讨论运行实例给指定在线 Runner */
  startDiscussionRun(params: {
    discussionId: string;
    projectId: string | null;
    runnerId: string;
    agentId: string;
    startMessage: RunStartMsg;
  }): boolean {
    const now = Date.now();
    // Evict any stale entry already tracking the same discussionId
    for (const [existingRunId, existing] of Array.from(this.discussionRuns.entries())) {
      if (existing.discussionId === params.discussionId) {
        this.discussionRuns.delete(existingRunId);
        if (!existing.settled) {
          existing.settled = true;
          this.deps.discussionService?.clearActiveRun(
            existing.discussionId,
            existingRunId,
          );
          this.deps.blueprintService?.clearPendingActionByDiscussionId(
            existing.discussionId,
          );
        }
        releaseDiscussionRunBuffers(existing);
      }
    }
    // Enforce hard upper bound on tracked discussion runs
    while (this.discussionRuns.size >= MAX_TRACKED_DISCUSSION_RUNS) {
      const oldest = this.discussionRuns.entries().next().value as
        | [string, TrackedDiscussionRun]
        | undefined;
      if (!oldest) break;
      const [oldestRunId, oldestEntry] = oldest;
      this.discussionRuns.delete(oldestRunId);
      if (!oldestEntry.settled) {
        oldestEntry.settled = true;
        this.deps.discussionService?.clearActiveRun(
          oldestEntry.discussionId,
          oldestRunId,
        );
        this.deps.blueprintService?.clearPendingActionByDiscussionId(
          oldestEntry.discussionId,
        );
      }
      releaseDiscussionRunBuffers(oldestEntry);
    }

    const tracked: TrackedDiscussionRun = {
      discussionId: params.discussionId,
      projectId: params.projectId,
      runnerId: params.runnerId,
      agentId: params.agentId,
      externalSessionId: params.startMessage.externalSessionId ?? null,
      bufferText: "",
      bufferTruncated: false,
      toolEvents: [],
      settled: false,
      startedAt: now,
      lastActivityAt: now,
    };
    this.discussionRuns.set(params.startMessage.runId, tracked);
    if (!this.sendToRunner(params.runnerId, params.startMessage)) {
      this.discussionRuns.delete(params.startMessage.runId);
      releaseDiscussionRunBuffers(tracked);
      this.deps.discussionService?.clearActiveRun(
        params.discussionId,
        params.startMessage.runId,
      );
      return false;
    }
    const existing = this.deps.discussionService?.getDiscussionById(
      params.discussionId,
    );
    if (existing) {
      this.broadcastToWeb(existing.projectId, {
        type: "discussion.updated",
        discussionId: existing.id,
        projectId: existing.projectId,
        status: existing.status,
        activeRunId: existing.activeRunId,
        ts: now,
      });
    }
    return true;
  }

  /** 中断并结束方案讨论正在运行的流式回合 */
  cancelDiscussionRun(discussionId: string, runId: string): void {
    const tracked = this.evictDiscussionRun(runId);
    if (tracked) {
      tracked.settled = true;
      try {
        if (tracked.bufferText.trim()) {
          this.deps.discussionService?.finalizeDiscussionTurn({
            discussionId: tracked.discussionId,
            runId,
            agentId: tracked.agentId,
            bodyMd: `${tracked.bufferText.trim()}\n\n*(已手动停止生成)*`,
            toolEvents: tracked.toolEvents,
            externalSessionId: tracked.externalSessionId,
            clearActiveRun: true,
          });
          this.deps.blueprintService?.clearPendingActionByDiscussionId(
            tracked.discussionId,
          );
        } else {
          this.deps.discussionService?.clearActiveRun(discussionId, runId);
          this.deps.blueprintService?.clearPendingActionByDiscussionId(
            discussionId,
          );
        }
      } finally {
        releaseDiscussionRunBuffers(tracked);
      }
      this.sendToRunner(tracked.runnerId, {
        type: "run.cancel",
        runId,
        reason: "Cancelled by user",
      });
    } else {
      const existing = this.deps.discussionService?.clearActiveRun(
        discussionId,
        runId,
      );
      this.deps.blueprintService?.clearPendingActionByDiscussionId(discussionId);
      if (existing?.runnerId) {
        this.sendToRunner(existing.runnerId, {
          type: "run.cancel",
          runId,
          reason: "Cancelled by user",
        });
      }
    }

    const updated = this.deps.discussionService?.getDiscussionById(discussionId);
    if (updated) {
      this.broadcastToWeb(updated.projectId, {
        type: "discussion.updated",
        discussionId: updated.id,
        projectId: updated.projectId,
        status: updated.status,
        activeRunId: updated.activeRunId,
        ts: Date.now(),
      });
    }
  }

  /** 判断指定 Runner 当前是否保持着已打开的 WebSocket 连接 */
  isRunnerConnected(runnerId: string): boolean {
    const ws = this.runnerSockets.get(runnerId);
    return Boolean(ws && ws.readyState === WebSocket.OPEN);
  }

  /** 缓存元数据并直接向在线 Runner 派发单次 RunStart 指令（如 <24h 会话接续） */
  dispatchRunStartDirect(
    runnerId: string,
    run: TaskRun,
    startMessage: RunStartMsg,
    ts = Date.now(),
  ): boolean {
    this.cacheRunMeta(run);
    if (!this.sendToRunner(runnerId, startMessage)) {
      this.runMetaCache.delete(run.id);
      return false;
    }
    this.broadcastRunUpdated(run, ts);
    return true;
  }

  /** 立即断开使用指定 runner_token 的全部活跃 Runner WebSocket 连接 */
  disconnectRunnerByTokenId(tokenId: string): number {
    let disconnected = 0;
    for (const ws of this.activeRunnerSockets) {
      const state = this.runnerStates.get(ws);
      if (!state || state.tokenId !== tokenId) {
        continue;
      }
      disconnected += 1;
      if (
        ws.readyState === WebSocket.OPEN ||
        ws.readyState === WebSocket.CONNECTING
      ) {
        ws.close(1008, "Runner token revoked");
        const forceTimer = setTimeout(() => {
          if (ws.readyState !== WebSocket.CLOSED) {
            ws.terminate();
          }
        }, 250);
        forceTimer.unref();
      }
    }
    return disconnected;
  }

  /** 立即断开使用指定会话令牌哈希的活跃 Web/移动端 WebSocket 连接 */
  disconnectClientBySessionTokenHash(
    sessionTokenHash: string,
    code = 4401,
    reason = "DEVICE_REVOKED",
  ): number {
    if (!sessionTokenHash) {
      return 0;
    }
    let disconnected = 0;
    for (const [ws, state] of this.clientSockets) {
      if (state.sessionTokenHash !== sessionTokenHash) {
        continue;
      }
      disconnected += 1;
      if (
        ws.readyState === WebSocket.OPEN ||
        ws.readyState === WebSocket.CONNECTING
      ) {
        ws.close(code, reason);
        const forceTimer = setTimeout(() => {
          if (ws.readyState !== WebSocket.CLOSED) {
            ws.terminate();
          }
        }, 250);
        forceTimer.unref();
      }
    }
    return disconnected;
  }

  /** 清理已进入终态的 Run 在转写缓冲与元数据缓存中的内存状态 */
  evictTerminalRun(runId: string): void {
    this.deps.transcriptCoalescer.evictRun(runId);
    this.runMetaCache.delete(runId);
  }

  hasCachedRunMeta(runId: string): boolean {
    return this.runMetaCache.has(runId);
  }

  /** 向在线 Runner 投递 run.message；若 Runner 离线则暂存，待上线后重新签发令牌并激活运行 */
  deliverOrQueueRunMessage(runnerId: string, msg: RunMessageMsg): boolean {
    return this.deliverWakeupMessage({
      runnerId,
      runId: msg.runId,
      mode: msg.mode,
      messageMd: msg.messageMd,
      messageId: msg.messageId,
      payload: msg.payload,
      fallbackWaitingStatus:
        msg.payload?.kind === "question_reply" ? "waiting_reply" : null,
    }).delivered;
  }

  /**
   * 投递唤醒/直聊消息给目标 Run：
   * - Runner WS 在线时：若 Run 处于暂停/等待态先切回 running 并广播，再附带最新 taskToken 投递
   * - Runner WS 离线时：保持或回退 Run 为等待态（避免巡检误判 lost），仅入队待重连后刷新投递
   */
  deliverWakeupMessage(params: {
    runnerId: string;
    runId: string;
    mode?: RunMessageMode;
    messageMd: string;
    messageId?: string;
    payload?: Record<string, unknown>;
    fallbackWaitingStatus?: RunStatus | null;
  }): { delivered: boolean } {
    const run = this.deps.taskService.getRunById(params.runId);
    if (!run || TERMINAL_RUN_STATUSES.has(run.status)) {
      return { delivered: false };
    }

    const mode = params.mode ?? "queue";
    const nowMs = Date.now();
    const ws = this.runnerSockets.get(params.runnerId);

    const queuePending = (currentStatus: RunStatus) => {
      if (
        params.fallbackWaitingStatus &&
        WAITING_WAKEABLE_RUN_STATUSES.has(params.fallbackWaitingStatus) &&
        currentStatus === "running"
      ) {
        this.deps.db
          .prepare(
            "UPDATE task_runs SET status = ?, last_activity_at = ? WHERE id = ? AND status = 'running'",
          )
          .run(params.fallbackWaitingStatus, nowMs, run.id);
      }

      const queue = this.pendingRunMessages.get(params.runnerId);
      const entry: PendingRunMessageEntry = {
        runId: run.id,
        mode,
        messageMd: params.messageMd,
        messageId: params.messageId,
        payload: params.payload,
        enqueuedSeq: this.nextPendingRunMsgSeq++,
      };
      if (queue) {
        queue.push(entry);
      } else {
        this.pendingRunMessages.set(params.runnerId, [entry]);
      }
      this.pendingRunMessageTotal += 1;
      while (this.pendingRunMessageTotal > this.maxPendingRunMessages) {
        let oldestRunnerId: string | null = null;
        let oldestSeq = Number.POSITIVE_INFINITY;
        for (const [rid, items] of this.pendingRunMessages.entries()) {
          const head = items[0];
          if (head && head.enqueuedSeq < oldestSeq) {
            oldestSeq = head.enqueuedSeq;
            oldestRunnerId = rid;
          }
        }
        if (!oldestRunnerId) break;
        const oldestQueue = this.pendingRunMessages.get(oldestRunnerId);
        if (!oldestQueue || oldestQueue.length === 0) break;
        oldestQueue.shift();
        if (oldestQueue.length === 0) {
          this.pendingRunMessages.delete(oldestRunnerId);
        }
        this.pendingRunMessageTotal -= 1;
        this.evictedPendingRunMessages += 1;
        if (
          this.evictedPendingRunMessages === 1 ||
          this.evictedPendingRunMessages % 50 === 0
        ) {
          console.warn(
            `[WsHub] pendingRunMessages FIFO cap (${this.maxPendingRunMessages}) reached; evicted oldest entry for runner=${oldestRunnerId} (totalEvicted=${this.evictedPendingRunMessages})`,
          );
        }
      }
    };

    if (!ws || ws.readyState !== WebSocket.OPEN) {
      queuePending(run.status);
      return { delivered: false };
    }

    const taskToken = this.signFreshRunToken(run, nowMs);
    const prevStatus = run.status;
    let activeRun = run;

    if (WAITING_WAKEABLE_RUN_STATUSES.has(run.status)) {
      activeRun = this.deps.db.transaction(() => {
        this.deps.db
          .prepare(
            `UPDATE task_runs
             SET status = 'running', last_activity_at = ?
             WHERE id = ? AND status IN ('waiting_input', 'waiting_reply', 'paused_gate')`,
          )
          .run(nowMs, run.id);
        return this.deps.taskService.requireRunById(run.id);
      })();
    }

    const msg: RunMessageMsg = {
      type: "run.message",
      runId: activeRun.id,
      mode,
      messageMd: params.messageMd,
      ...(params.messageId ? { messageId: params.messageId } : {}),
      externalSessionId: activeRun.externalSessionId,
      taskToken,
      ...(params.payload ? { payload: params.payload } : {}),
    };

    if (!this.sendToRunner(params.runnerId, msg)) {
      if (WAITING_WAKEABLE_RUN_STATUSES.has(prevStatus)) {
        this.deps.db.transaction(() => {
          this.deps.db
            .prepare(
              "UPDATE task_runs SET status = ?, last_activity_at = ? WHERE id = ? AND status = 'running'",
            )
            .run(prevStatus, nowMs, activeRun.id);
        })();
      }
      queuePending(prevStatus);
      return { delivered: false };
    }

    if (WAITING_WAKEABLE_RUN_STATUSES.has(prevStatus)) {
      this.broadcastRunUpdated(activeRun, nowMs);
    }

    return { delivered: true };
  }

  /** 按项目作用域广播实时事件给已鉴权 Web/PWA 客户端（严格校验用户项目权限，projectId 为 null 时全局广播） */
  broadcastToWeb(projectId: string | null, ev: ServerToWebEvent): void {
    let payload: string | null = null;
    const accessByUserId = projectId !== null ? new Map<string, boolean>() : null;
    for (const [ws, state] of this.clientSockets) {
      if (ws.readyState !== WebSocket.OPEN) {
        continue;
      }
      if (
        state.subscribedProjectId !== null &&
        projectId !== null &&
        state.subscribedProjectId !== projectId
      ) {
        continue;
      }
      if (projectId !== null && accessByUserId !== null) {
        let allowed = accessByUserId.get(state.userId);
        if (allowed === undefined) {
          allowed = this.deps.authService.canUserAccessProject(
            state.userId,
            projectId,
          );
          accessByUserId.set(state.userId, allowed);
        }
        if (!allowed) {
          continue;
        }
      }
      if (payload === null) {
        payload = JSON.stringify(ev);
      }
      const droppable = isDroppableEvent(ev);
      this.safeWsSend(
        ws,
        payload,
        () => {
          this.clientSockets.delete(ws);
        },
        droppable,
      );
    }
  }

  /** 按目标用户 ID 精确推送实时事件（不广播给其他用户，适用于按人收件箱与 @ 提醒） */
  broadcastToUser(userId: string, ev: ServerToWebEvent): void {
    let payload: string | null = null;
    const droppable = isDroppableEvent(ev);
    for (const [ws, state] of this.clientSockets) {
      if (ws.readyState !== WebSocket.OPEN) {
        continue;
      }
      if (state.userId !== userId) {
        continue;
      }
      if (payload === null) {
        payload = JSON.stringify(ev);
      }
      this.safeWsSend(
        ws,
        payload,
        () => {
          this.clientSockets.delete(ws);
        },
        droppable,
      );
    }
  }

  /** 将当前可出队的就绪任务及等待中 Run 派发给对应在线 Runner */
  dispatchReadyRuns(): DispatchedRunPlan[] {
    const plans: DispatchedRunPlan[] = [];

    const waitingRuns = this.deps.db
      .prepare(
        `SELECT tr.id
         FROM task_runs tr
         INNER JOIN tasks t ON t.id = tr.task_id
         WHERE tr.run_kind = 'execution'
           AND tr.status = 'waiting_lock'
           AND t.active_run_id = tr.id
           AND t.status IN ('queued', 'ready', 'changes_requested')
           AND NOT EXISTS (
             SELECT 1 FROM lock_wait_queue q
             WHERE q.run_id = tr.id AND q.status = 'waiting'
           )
         ORDER BY tr.started_at ASC`,
      )
      .all() as Array<{ id: string }>;

    for (const row of waitingRuns) {
      const plan = this.deps.schedulerService.dispatchWaitingRun(row.id);
      if (plan) {
        plans.push(plan);
      }
    }

    plans.push(...this.deps.schedulerService.dispatchReadyTasks());

    const ts = Date.now();
    for (const plan of plans) {
      this.cacheRunMeta(plan.run);
      this.sendToRunner(plan.runnerId, plan.startMessage);
      this.broadcastTaskUpdated(plan.task, ts);
      this.broadcastRunUpdated(plan.run, ts);
    }

    return plans;
  }

  /** 应用 McpDispatcher / ConversationService 产出的副作用队列 */
  applyMcpSideEffects(effects: McpSideEffect[]): void {
    let shouldDispatch = false;
    for (const effect of effects) {
      switch (effect.type) {
        case "run.start":
          this.cacheRunMeta(effect.plan.run);
          this.sendToRunner(effect.runnerId, effect.message);
          break;
        case "run.message":
          this.deliverOrQueueRunMessage(effect.runnerId, effect.message);
          break;
        case "lock.granted":
          this.sendToRunner(effect.runnerId, effect.message);
          break;
        case "web.broadcast":
          this.broadcastToWeb(effect.projectId, effect.event);
          break;
        case "scheduler.dispatch":
          shouldDispatch = true;
          break;
        case "human.notification":
        case "message.created":
          break;
      }
    }

    if (shouldDispatch) {
      this.dispatchReadyRuns();
    }
  }

  /** 处理锁释放或回收后产生的等待队列授锁结果 */
  processReleasedGrants(grants: ReleasedGrant[], ts = Date.now()): void {
    for (const grant of grants) {
      const stillWaiting = this.deps.db
        .prepare(
          "SELECT 1 FROM lock_wait_queue WHERE run_id = ? AND status = 'waiting' LIMIT 1",
        )
        .get(grant.runId);

      if (!stillWaiting) {
        const dispatchedPlan = this.deps.schedulerService.dispatchWaitingRun(
          grant.runId,
        );
        if (dispatchedPlan) {
          this.cacheRunMeta(dispatchedPlan.run);
          this.sendToRunner(dispatchedPlan.runnerId, dispatchedPlan.startMessage);
          this.broadcastTaskUpdated(dispatchedPlan.task, ts);
          this.broadcastRunUpdated(dispatchedPlan.run, ts);
        } else {
          const waitingRun = this.deps.taskService.getRunById(grant.runId);
          const waitingTask = waitingRun
            ? this.deps.taskService.getTaskById(waitingRun.taskId)
            : null;
          if (
            waitingRun &&
            waitingRun.status === "waiting_lock" &&
            waitingTask &&
            waitingTask.status === "in_progress"
          ) {
            this.deps.db
              .prepare(
                `UPDATE task_runs
                 SET status = 'running', last_activity_at = ?
                 WHERE id = ? AND status = 'waiting_lock'`,
              )
              .run(ts, waitingRun.id);

            const resumedRun = this.deps.taskService.requireRunById(waitingRun.id);
            this.sendToRunner(grant.runnerId, {
              type: "lock.granted",
              lockKey: grant.lockKey,
              runId: grant.runId,
              taskId: grant.taskId,
              leaseToken: grant.leaseToken,
              leaseExpiresAt: grant.leaseExpiresAt,
              ticketId: grant.ticketId,
            });
            this.broadcastRunUpdated(resumedRun, ts);
          }
        }
      }

      this.broadcastToWeb(grant.projectId, {
        type: "lock.updated",
        runnerId: grant.runnerId,
        lockKey: grant.lockKey,
        action: "acquired",
        holderRunId: grant.runId,
        ts,
      });
    }
  }

  /** 当锁被强释或超时撤回时通知目标 Runner 并广播给 Web 端 */
  handleLockRevoked(revoked: RevokedLockInfo): void {
    this.sendToRunner(revoked.runnerId, {
      type: "lock.revoked",
      lockKey: revoked.lockKey,
      runId: revoked.runId,
      reason: revoked.reason,
    });
    this.broadcastToWeb(revoked.projectId, {
      type: "lock.updated",
      runnerId: revoked.runnerId,
      lockKey: revoked.lockKey,
      action: "revoked",
      holderRunId: null,
      ts: Date.now(),
    });
  }

  /** 当父级 Epic 所有子任务完成且需要终审闸门时创建 release_approval 闸门并广播 */
  handleEpicNeedsFinalGate(info: {
    projectId: string;
    epicTask: Task;
    childIds: string[];
    gate?: Gate;
  }): void {
    let gate = info.gate;
    if (!gate) {
      const pending = this.deps.gateService.listGatesForTask(
        info.epicTask.id,
        "pending",
      );
      if (pending.length > 0) {
        gate = pending[0];
      } else {
        const childArtifactIds = collectChildArtifactIdsForEpic(
          this.deps.db,
          info.projectId,
          info.epicTask.id,
        );
        gate = this.deps.gateService.requestGate({
          projectId: info.projectId,
          taskId: info.epicTask.id,
          runId: null,
          gateType: "release_approval",
          onApprove: "complete_task",
          title: `Final gate: ${info.epicTask.title}`,
          summaryMd: `All ${info.childIds.length} child tasks are done. Ready for final Epic approval.`,
          reviewerMemberId:
            info.epicTask.reviewerMemberId ?? info.epicTask.creatorMemberId,
          artifactIds: childArtifactIds,
        });
      }
    }

    const ts = Date.now();
    const updatedEpic = this.deps.taskService.requireTaskById(info.epicTask.id);
    this.broadcastToWeb(info.projectId, {
      type: "gate.updated",
      projectId: info.projectId,
      taskId: updatedEpic.id,
      gateId: gate.id,
      status: gate.status,
      ts,
    });
    this.broadcastTaskUpdated(updatedEpic, ts);
  }

  /** 向全部在线 Runner 同步最新的 Studio 级 Skill 列表 */
  broadcastSkillsSync(): void {
    const studioSkills = this.deps.skillService.listSkillsForProject();
    if (studioSkills.length === 0) {
      return;
    }
    const payload = this.deps.skillService.getSkillBundlePayload(
      studioSkills.map((s) => s.id),
    );
    const msg: ServerToRunnerMessage = {
      type: "skills.sync",
      skills: payload,
    };
    for (const runnerId of this.runnerSockets.keys()) {
      this.sendToRunner(runnerId, msg);
    }
  }

  /** 广播任务状态更新 */
  broadcastTaskUpdated(task: Task, ts = Date.now()): void {
    this.broadcastToWeb(task.projectId, {
      type: "task.updated",
      projectId: task.projectId,
      taskId: task.id,
      status: task.status,
      progressPct: task.progressPct,
      statusSummary: task.statusSummary,
      ts,
    });
  }

  /** 广播 Run 状态更新 */
  broadcastRunUpdated(run: TaskRun, ts = Date.now()): void {
    this.broadcastToWeb(run.projectId, {
      type: "run.updated",
      projectId: run.projectId,
      taskId: run.taskId,
      runId: run.id,
      status: run.status,
      externalSessionId: run.externalSessionId,
      ts,
    });
  }

  /** 关闭定时器、全部 WebSocket 连接并刷盘转写缓冲 */
  async close(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;

    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    if (this.dailyTimer) {
      clearInterval(this.dailyTimer);
      this.dailyTimer = null;
    }

    if (this.attachedServer) {
      this.attachedServer.off("upgrade", this.upgradeHandler);
      this.attachedServer = null;
    }

    const closeSocket = (ws: WebSocket) =>
      new Promise<void>((resolve) => {
        if (ws.readyState === WebSocket.CLOSED) {
          resolve();
          return;
        }
        const timer = setTimeout(() => {
          ws.terminate();
          resolve();
        }, 500);
        ws.once("close", () => {
          clearTimeout(timer);
          resolve();
        });
        ws.close();
      });

    const closings: Array<Promise<void>> = [];
    for (const ws of this.activeRunnerSockets) {
      closings.push(closeSocket(ws));
    }
    for (const ws of this.clientSockets.keys()) {
      closings.push(closeSocket(ws));
    }
    for (const ws of this.pluginSockets) {
      closings.push(closeSocket(ws));
    }
    this.activeRunnerSockets.clear();
    this.runnerSockets.clear();
    this.clientSockets.clear();
    this.pluginSockets.clear();
    this.pluginWsChannels.clear();
    this.pendingRunMessages.clear();
    this.pendingRunMessageTotal = 0;
    this.runMetaCache.clear();
    this.discussionRuns.clear();
    for (const [reqId, pending] of this.pendingInspectRequests) {
      clearTimeout(pending.timer);
      pending.reject(new Error("WsHub closed"));
      this.pendingInspectRequests.delete(reqId);
    }

    await Promise.all(closings);
    await new Promise<void>((resolve) => this.runnerWss.close(() => resolve()));
    await new Promise<void>((resolve) => this.clientWss.close(() => resolve()));
    await new Promise<void>((resolve) => this.pluginWss.close(() => resolve()));
    if (this.activeBackupPromise) {
      await this.activeBackupPromise.catch(() => undefined);
    }
    await this.deps.transcriptCoalescer.stop();
  }

  private startBackgroundTimers(): void {
    if (!this.sweepTimer) {
      this.sweepTimer = setInterval(() => {
        try {
          this.runPeriodicSweep();
        } catch {
          // 后台周期巡检错误不得导致控制面进程崩溃
        }
      }, SWEEP_INTERVAL_MS);
      this.sweepTimer.unref();
    }

    if (!this.dailyTimer) {
      this.dailyTimer = setInterval(() => {
        void this.runDailyMaintenance();
      }, DAILY_MAINTENANCE_MS);
      this.dailyTimer.unref();
    }
  }

  /** 执行一次周期性失联 Runner、超期锁、孤儿 Run 与超时问答巡检 */
  runPeriodicSweep(nowMs = Date.now()): void {
    const graceMs = this.deps.config.disconnectGraceSec * 1000;
    const newlyOffline = this.deps.runnerService.markStaleRunnersOffline(
      graceMs,
      nowMs,
    );
    for (const runnerId of newlyOffline) {
      this.deps.lockService.handleRunnerDisconnect(runnerId, nowMs);
      this.broadcastToWeb(null, {
        type: "runner.updated",
        runnerId,
        status: "offline",
        ts: nowMs,
      });
    }

    const grants = this.deps.lockService.reclaimExpiredLeases(nowMs);
    if (grants.length > 0) {
      this.processReleasedGrants(grants, nowMs);
    }

    this.reclaimOrphanedRunsBeyondGrace(graceMs, nowMs);
    this.evictStaleDiscussionRuns(graceMs, nowMs);

    const escalations = this.deps.conversationService.sweepTimedOutQuestions(nowMs);
    for (const esc of escalations) {
      this.applyMcpSideEffects(esc.sideEffects);
    }

    this.dispatchReadyRuns();
  }

  private async runDailyMaintenance(): Promise<void> {
    if (this.closed) {
      return;
    }
    try {
      this.deps.artifactService.pruneExpiredArtifacts(Date.now());
    } catch {
      // 忽略单次清理失败，继续尝试数据库热备
    }
    if (this.closed) {
      return;
    }
    const backupTask = backupDatabase(
      this.deps.db,
      path.join(this.deps.config.dataDir, "backups"),
      this.deps.config.backupKeepCount,
    )
      .then(() => undefined)
      .catch(() => undefined);
    this.activeBackupPromise = backupTask;
    try {
      await backupTask;
    } finally {
      if (this.activeBackupPromise === backupTask) {
        this.activeBackupPromise = null;
      }
    }
  }

  private reclaimOrphanedRunsBeyondGrace(graceMs: number, nowMs: number): void {
    const cutoff = nowMs - graceMs;
    const orphanedRows = this.deps.db
      .prepare(
        `SELECT tr.id
         FROM task_runs tr
         INNER JOIN runners r ON r.id = tr.runner_id
         WHERE r.status = 'offline'
           AND tr.status IN ('starting', 'running')
           AND (r.last_heartbeat_at IS NULL OR r.last_heartbeat_at <= ?)`,
      )
      .all(cutoff) as Array<{ id: string }>;

    for (const row of orphanedRows) {
      const run = this.deps.taskService.getRunById(row.id);
      if (!run || TERMINAL_RUN_STATUSES.has(run.status)) {
        continue;
      }

      void this.deps.transcriptCoalescer.flushRun(run.id);
      const txResult = this.deps.db.transaction(() => {
        const res = this.deps.db
          .prepare(
            `UPDATE task_runs
             SET status = 'lost', pid = NULL, ended_at = ?, last_activity_at = ?, outcome_summary = ?
             WHERE id = ? AND status NOT IN ('succeeded', 'failed', 'cancelled', 'lost')`,
          )
          .run(nowMs, nowMs, "Runner disconnected beyond grace period", run.id);
        if (res.changes === 0) {
          return null;
        }
        const txGrants = this.deps.lockService.releaseLocksForRun(run.id, nowMs);
        let txBlocker: ReturnType<WsHubOptions["blockerService"]["reportBlocker"]> | null = null;
        let txTask: ReturnType<WsHubOptions["taskService"]["requireTaskById"]> | null = null;

        const task = this.deps.taskService.getTaskById(run.taskId);
        if (
          task &&
          run.runKind === "execution" &&
          task.activeRunId === run.id &&
          task.status === "in_progress"
        ) {
          txBlocker = this.deps.blockerService.reportBlocker({
            projectId: task.projectId,
            taskId: task.id,
            runId: run.id,
            reportedByMemberId: run.memberId,
            ownerMemberId: task.creatorMemberId,
            category: "tool_or_env_error",
            title: "Runner disconnected beyond grace period",
            detailMd: `Runner '${run.runnerId}' remained offline beyond ${this.deps.config.disconnectGraceSec}s while run '${run.id}' was active.`,
            pauseActiveRun: false,
          });
          this.deps.db
            .prepare(
              "UPDATE tasks SET active_run_id = NULL, updated_at = ? WHERE id = ? AND active_run_id = ?",
            )
            .run(nowMs, task.id, run.id);
          txTask = this.deps.taskService.requireTaskById(task.id);
        }
        const txLostRun = this.deps.taskService.requireRunById(run.id);
        return {
          grants: txGrants,
          reportedBlocker: txBlocker,
          updatedTask: txTask,
          lostRun: txLostRun,
        };
      })();

      if (!txResult) {
        continue;
      }
      this.deps.revocationSet.revoke(run.id);
      this.evictTerminalRun(run.id);
      if (txResult.grants.length > 0) {
        this.processReleasedGrants(txResult.grants, nowMs);
      }
      if (txResult.updatedTask && txResult.reportedBlocker) {
        this.broadcastTaskUpdated(txResult.updatedTask, nowMs);
        this.broadcastToWeb(txResult.reportedBlocker.projectId, {
          type: "blocker.updated",
          projectId: txResult.reportedBlocker.projectId,
          taskId: txResult.reportedBlocker.taskId,
          blockerId: txResult.reportedBlocker.id,
          status: txResult.reportedBlocker.status,
          category: txResult.reportedBlocker.category,
          ts: nowMs,
        });
      }
      this.broadcastRunUpdated(txResult.lostRun, nowMs);
    }
  }

  private handleHttpUpgrade(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ): void {
    let urlObj: URL;
    try {
      urlObj = new URL(req.url ?? "/", "http://localhost");
    } catch {
      rejectUpgrade(socket, 400, "INVALID_REQUEST");
      return;
    }
    const pathname = urlObj.pathname;

    if (pathname === "/ws/runner") {
      const authHeader = req.headers.authorization;
      const token =
        typeof authHeader === "string" && authHeader.startsWith("Bearer ")
          ? authHeader.slice(7).trim()
          : "";
      const verified = this.deps.authService.verifyRunnerToken(token);
      if (!verified) {
        rejectUpgrade(socket, 401, "UNAUTHORIZED", pathname);
        return;
      }

      const state: RunnerSocketState = {
        tokenId: verified.id,
        runnerId: verified.runnerId,
      };
      this.runnerWss.handleUpgrade(req, socket, head, (ws) => {
        this.onRunnerConnected(ws, state);
      });
      return;
    }

    if (pathname === "/ws/client") {
      const cookies = parseCookiesHeader(req.headers.cookie);
      const rawSession =
        cookies[this.deps.config.cookieName] ||
        urlObj.searchParams.get("token")?.trim() ||
        "";
      const user = this.deps.authService.verifySessionToken(rawSession);
      if (!user) {
        rejectUpgrade(socket, 401, "UNAUTHORIZED", pathname);
        return;
      }

      const rawProjectId = urlObj.searchParams.get("projectId")?.trim() || null;
      const state: WebClientState = {
        userId: user.id,
        subscribedProjectId: rawProjectId,
        sessionTokenHash: rawSession ? hashToken(rawSession) : undefined,
      };
      this.clientWss.handleUpgrade(req, socket, head, (ws) => {
        this.onClientConnected(ws, state);
      });
      return;
    }

    const pluginWsMatch = /^\/ws\/plugins\/([a-z0-9._-]+)\/([a-z0-9._-]+)$/.exec(
      pathname,
    );
    if (pluginWsMatch) {
      const cookies = parseCookiesHeader(req.headers.cookie);
      const rawSession =
        cookies[this.deps.config.cookieName] ||
        urlObj.searchParams.get("token")?.trim() ||
        "";
      const user = this.deps.authService.verifySessionToken(rawSession);
      if (!user) {
        rejectUpgrade(socket, 401, "UNAUTHORIZED", pathname);
        return;
      }
      const key = `${pluginWsMatch[1]}/${pluginWsMatch[2]}`;
      const channel = this.pluginWsChannels.get(key);
      if (!channel) {
        rejectUpgrade(socket, 404, "NOT_FOUND");
        return;
      }
      if (!channel.isActive()) {
        rejectUpgrade(socket, 403, "PLUGIN_DISABLED");
        return;
      }
      const targetProjectId = urlObj.searchParams.get("projectId")?.trim() || undefined;
      if (
        targetProjectId &&
        !this.deps.authService.canUserAccessProject(user, targetProjectId)
      ) {
        rejectUpgrade(socket, 403, "FORBIDDEN");
        return;
      }
      if (
        !this.deps.authService.hasPermission(user, "capability_manage", targetProjectId) &&
        !this.deps.authService.hasPermission(user, "task_manage", targetProjectId)
      ) {
        rejectUpgrade(socket, 403, "FORBIDDEN");
        return;
      }
      this.pluginWss.handleUpgrade(req, socket, head, (ws) => {
        this.pluginSockets.add(ws);
        const untrack = () => {
          this.pluginSockets.delete(ws);
        };
        ws.on("close", untrack);
        ws.on("error", untrack);
        channel.onConnect(ws, user, urlObj.searchParams);
      });
      return;
    }

    rejectUpgrade(socket, 404, "NOT_FOUND");
  }

  private onRunnerConnected(ws: WebSocket, state: RunnerSocketState): void {
    this.activeRunnerSockets.add(ws);
    this.runnerStates.set(ws, state);

    ws.on("error", () => {
      this.activeRunnerSockets.delete(ws);
      try {
        ws.terminate();
      } catch {
        // 忽略错误终止时的二次异常
      }
    });

    ws.on("message", (rawData) => {
      const prev = this.runnerMessageChains.get(ws) ?? Promise.resolve();
      const next = prev
        .catch(() => undefined)
        .then(() => this.onRunnerMessage(ws, rawData));
      this.runnerMessageChains.set(ws, next);
    });

    ws.on("close", (code, reason) => {
      if (code !== 1000 && code !== 1001 && code !== 1005) {
        logRuntimeEvent("warn", "ws.hub", "ws.abnormal_close", {
          channel: "runner",
          code,
          reason: reason?.toString("utf8") || undefined,
        });
      }
      this.activeRunnerSockets.delete(ws);
      const currentState = this.runnerStates.get(ws);
      const runnerId = currentState?.runnerId;
      if (!runnerId) {
        return;
      }
      // 仅当关闭的是当前活跃连接时才标记离线，避免重连竞态误杀
      if (this.runnerSockets.get(runnerId) !== ws) {
        return;
      }

      this.runnerSockets.delete(runnerId);
      for (const [reqId, pending] of this.pendingInspectRequests) {
        if (pending.runnerId === runnerId) {
          clearTimeout(pending.timer);
          this.pendingInspectRequests.delete(reqId);
          pending.reject(
            new ServiceError(
              `Runner '${runnerId}' disconnected during inspection`,
              503,
              "RUNNER_DISCONNECTED",
            ),
          );
        }
      }
      for (const [discRunId, disc] of Array.from(this.discussionRuns.entries())) {
        if (disc.runnerId !== runnerId) {
          continue;
        }
        this.discussionRuns.delete(discRunId);
        if (!disc.settled) {
          disc.settled = true;
          const updated = this.deps.discussionService?.recordDiscussionSystemError(
            disc.discussionId,
            discRunId,
            `Runner '${runnerId}' 已离线断开`,
          );
          this.deps.blueprintService?.clearPendingActionByDiscussionId(
            disc.discussionId,
          );
          if (updated) {
            this.broadcastToWeb(updated.projectId, {
              type: "discussion.updated",
              discussionId: updated.id,
              projectId: updated.projectId,
              status: updated.status,
              activeRunId: updated.activeRunId,
              ts: Date.now(),
            });
          }
        }
        releaseDiscussionRunBuffers(disc);
      }
      const now = Date.now();
      this.deps.db
        .prepare("UPDATE runners SET status = 'offline' WHERE id = ?")
        .run(runnerId);
      this.deps.lockService.handleRunnerDisconnect(runnerId, now);
      this.broadcastToWeb(null, {
        type: "runner.updated",
        runnerId,
        status: "offline",
        ts: now,
      });
    });
  }

  private onClientConnected(ws: WebSocket, state: WebClientState): void {
    this.clientSockets.set(ws, state);

    ws.on("error", () => {
      this.clientSockets.delete(ws);
      try {
        ws.terminate();
      } catch {
        // 忽略错误终止时的二次异常
      }
    });

    ws.on("message", (rawData) => {
      try {
        const parsed = JSON.parse(rawData.toString("utf8")) as {
          type?: unknown;
          projectId?: unknown;
        };
        if (parsed.type === "ping") {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "pong", ts: Date.now() }));
          }
          return;
        }
        if (parsed.type === "subscribe") {
          state.subscribedProjectId =
            typeof parsed.projectId === "string" && parsed.projectId.trim()
              ? parsed.projectId.trim()
              : null;
        }
      } catch {
        // 忽略客户端非 JSON 探测消息
      }
    });

    ws.on("close", (code, reason) => {
      if (code !== 1000 && code !== 1001 && code !== 1005) {
        logRuntimeEvent("warn", "ws.hub", "ws.abnormal_close", {
          channel: "client",
          code,
          reason: reason?.toString("utf8") || undefined,
        });
      }
      this.clientSockets.delete(ws);
    });
  }

  private async onRunnerMessage(
    ws: WebSocket,
    rawData: WebSocket.RawData,
  ): Promise<void> {
    let rawJson: unknown;
    try {
      rawJson = JSON.parse(rawData.toString("utf8"));
    } catch {
      return;
    }

    const parsed = RunnerToServerMessageSchema.safeParse(rawJson);
    if (!parsed.success) {
      return;
    }

    const msg = parsed.data;
    const state = this.runnerStates.get(ws);
    if (!state) {
      return;
    }

    try {
      await this.dispatchRunnerMessage(ws, state, msg);
    } catch (err) {
      if (msg.type === "mcp.invoke") {
        const code =
          err instanceof AuthError || err instanceof ServiceError
            ? err.statusCode
            : 500;
        const message =
          err instanceof Error ? err.message : "Internal MCP dispatch error";
        if (ws.readyState === WebSocket.OPEN) {
          this.safeWsSend(
            ws,
            JSON.stringify({
              type: "mcp.result",
              requestId: msg.requestId,
              runId: msg.runId,
              ok: false,
              error: { code, message },
            } satisfies ServerToRunnerMessage),
          );
        }
      }
    }
  }

  private async dispatchRunnerMessage(
    ws: WebSocket,
    state: RunnerSocketState,
    msg: RunnerToServerMessage,
  ): Promise<void> {
    if (msg.type === "runner.register") {
      this.handleRunnerRegister(ws, state, msg);
      return;
    }

    const runnerId = state.runnerId;
    if (!runnerId) {
      if (msg.type === "mcp.invoke") {
        throw new AuthError("Runner must register before invoking MCP", 401);
      }
      return;
    }

    switch (msg.type) {
      case "runner.heartbeat": {
        const runner = this.deps.runnerService.recordHeartbeat(runnerId, msg);
        this.deps.lockService.renewLeasesForRunner(
          runnerId,
          msg.activeRunIds,
          msg.ts,
        );
        this.broadcastToWeb(null, {
          type: "runner.updated",
          runnerId: runner.id,
          status: runner.status,
          activeRuns: msg.activeRunIds.length,
          ts: msg.ts,
        });
        break;
      }

      case "mcp.invoke": {
        await this.handleMcpInvoke(ws, runnerId, msg);
        break;
      }

      case "run.started": {
        const discRun = this.discussionRuns.get(msg.runId);
        if (discRun && discRun.runnerId === runnerId) {
          if (msg.externalSessionId) {
            discRun.externalSessionId = msg.externalSessionId;
            this.deps.db
              .prepare(
                "UPDATE discussions SET external_session_id = ?, updated_at = ? WHERE id = ?",
              )
              .run(msg.externalSessionId, msg.ts, discRun.discussionId);
          }
          break;
        }
        const ownedRun = this.getOwnedRun(runnerId, msg.runId);
        if (!ownedRun) {
          return;
        }
        this.deps.db.transaction(() => {
          this.deps.schedulerService.markRunStarted(
            msg.runId,
            msg.pid ?? null,
            msg.externalSessionId ?? undefined,
          );
          if (
            msg.branchName !== undefined ||
            msg.baseCommitSha !== undefined ||
            msg.worktreePath !== undefined
          ) {
            this.deps.db
              .prepare(
                `UPDATE task_runs
                 SET branch_name = COALESCE(?, branch_name),
                     base_commit_sha = COALESCE(?, base_commit_sha),
                     worktree_path = COALESCE(?, worktree_path)
                 WHERE id = ?`,
              )
              .run(
                msg.branchName ?? null,
                msg.baseCommitSha ?? null,
                msg.worktreePath ?? null,
                msg.runId,
              );
          }
        })();
        const run = this.deps.taskService.requireRunById(msg.runId);
        const task = this.deps.taskService.requireTaskById(run.taskId);
        this.cacheRunMeta(run);
        this.broadcastRunUpdated(run, msg.ts);
        this.broadcastTaskUpdated(task, msg.ts);
        break;
      }

      case "run.exited": {
        await this.handleRunExited(runnerId, msg);
        break;
      }

      case "run.failed": {
        await this.handleRunFailed(runnerId, msg);
        break;
      }

      case "git.sync_result": {
        if (!this.isRunnerAuthorizedForGitTask(runnerId, msg.projectId, msg.taskId)) {
          return;
        }
        const dirtyDetail =
          msg.dirtyFiles && msg.dirtyFiles.length > 0
            ? `${msg.error ? `${msg.error}\n` : ""}Dirty files:\n${msg.dirtyFiles
                .map((f) => `- ${f}`)
                .join("\n")}`
            : msg.error;
        this.deps.schedulerService.recordGitSyncOutcome(msg.taskId, {
          ok: msg.ok,
          headCommitSha: msg.headCommitSha,
          conflictingFiles: msg.conflictingFiles,
          error: dirtyDetail,
        });
        this.broadcastGitOutcomeSideEffects(msg.projectId, msg.taskId, msg.ok);
        break;
      }

      case "git.merge_result": {
        if (!this.isRunnerAuthorizedForGitTask(runnerId, msg.projectId, msg.taskId)) {
          return;
        }
        this.deps.schedulerService.recordGitSyncOutcome(msg.taskId, {
          ok: msg.ok,
          headCommitSha: msg.headCommitSha,
          conflictingFiles: msg.conflictingFiles,
          error: msg.error,
        });
        this.broadcastGitOutcomeSideEffects(msg.projectId, msg.taskId, msg.ok);
        break;
      }

      case "transcript.delta": {
        const discRun = this.discussionRuns.get(msg.runId);
        if (discRun && discRun.runnerId === runnerId) {
          appendDiscussionDeltaToRun(discRun, msg);

          this.broadcastToWeb(discRun.projectId, {
            type: "discussion.delta",
            discussionId: discRun.discussionId,
            projectId: discRun.projectId,
            runId: msg.runId,
            seq: msg.seq,
            eventKind: msg.eventKind,
            text: msg.text,
            toolName: msg.toolName,
            toolCallId: msg.toolCallId,
            payload: msg.payload,
            ts: msg.ts,
          });

          if (msg.eventKind === "turn_done" && !discRun.settled) {
            discRun.settled = true;
            this.discussionRuns.delete(msg.runId);
            const finalBody = discRun.bufferTruncated
              ? `${discRun.bufferText}\n\n*(输出超出上限已截断)*`
              : discRun.bufferText;
            try {
              this.deps.discussionService?.finalizeDiscussionTurn({
                discussionId: discRun.discussionId,
                runId: msg.runId,
                agentId: discRun.agentId,
                bodyMd: finalBody,
                toolEvents: discRun.toolEvents,
                externalSessionId: discRun.externalSessionId,
                clearActiveRun: true,
              });
              this.deps.blueprintService?.applyDiscussionReplyToBlueprint(
                discRun.discussionId,
                finalBody,
              );
            } finally {
              releaseDiscussionRunBuffers(discRun);
            }
            const updated = this.deps.discussionService?.getDiscussionById(
              discRun.discussionId,
            );
            if (updated) {
              this.broadcastToWeb(updated.projectId, {
                type: "discussion.updated",
                discussionId: updated.id,
                projectId: updated.projectId,
                status: updated.status,
                activeRunId: updated.activeRunId,
                ts: msg.ts,
              });
            }
            this.sendToRunner(runnerId, {
              type: "run.cancel",
              runId: msg.runId,
              reason: "Discussion turn finished",
            });
          }
          break;
        }
        const meta = this.resolveRunMetaCached(msg.runId);
        if (!meta || meta.runnerId !== runnerId) {
          return;
        }
        // 纯内存实时向订阅 Web 端广播，禁止逐条直写 SQLite
        this.broadcastToWeb(meta.projectId, {
          type: "transcript.delta",
          projectId: meta.projectId,
          taskId: meta.taskId,
          runId: msg.runId,
          seq: msg.seq,
          eventKind: msg.eventKind,
          text: msg.text,
          toolName: msg.toolName,
          toolCallId: msg.toolCallId,
          payload: msg.payload,
          ts: msg.ts,
        });
        this.deps.transcriptCoalescer.pushDelta({
          ...msg,
          projectId: meta.projectId,
          taskId: meta.taskId,
          memberId: meta.memberId,
        });
        break;
      }

      case "cleanup.report": {
        // 清理统计无需高频落库，保持无错消费即可
        break;
      }

      case "runner.inspect_path_result": {
        const pending = this.pendingInspectRequests.get(msg.requestId);
        if (pending && pending.runnerId === runnerId) {
          clearTimeout(pending.timer);
          this.pendingInspectRequests.delete(msg.requestId);
          pending.resolve(msg);
        }
        break;
      }
    }
  }

  private handleRunnerRegister(
    ws: WebSocket,
    state: RunnerSocketState,
    msg: Extract<RunnerToServerMessage, { type: "runner.register" }>,
  ): void {
    const runner = this.deps.db.transaction(() => {
      const reg = this.deps.runnerService.registerRunner(state.tokenId, {
        name: msg.name,
        os: msg.os,
        arch: msg.arch,
        adapterType: msg.adapterType,
        installedAgents: msg.installedAgents,
        capabilities: msg.capabilities,
        maxConcurrentRuns: msg.maxConcurrentRuns,
        resourcePools: msg.resourcePools,
        artifactsRoot: msg.artifactsRoot ?? null,
        cacheRoot: msg.cacheRoot ?? null,
      });

      // 重连成功立即解除失联宽限倒计时，防止首轮心跳前误回收已持锁
      this.deps.lockService.handleRunnerReconnect(reg.id);

      for (const binding of msg.bindings) {
        const project = this.deps.projectService.getProjectById(binding.projectId);
        if (!project) {
          continue;
        }
        const existing = this.deps.projectService
          .listBindings(binding.projectId)
          .find((b) => b.runnerId === reg.id);

        this.deps.projectService.upsertRunnerBinding({
          projectId: binding.projectId,
          runnerId: reg.id,
          localPath: binding.localPath,
          repoKind: existing?.repoKind,
          adapterMetadata: existing?.adapterMetadata,
          projectLocks: existing?.projectLocks,
          isPrimary: existing?.isPrimary,
          enabled: binding.accessible,
        });
      }
      return reg;
    })();

    state.runnerId = runner.id;
    const prevSocket = this.runnerSockets.get(runner.id);
    this.runnerSockets.set(runner.id, ws);
    if (prevSocket && prevSocket !== ws && prevSocket.readyState === WebSocket.OPEN) {
      prevSocket.close();
    }

    this.broadcastToWeb(null, {
      type: "runner.updated",
      runnerId: runner.id,
      status: runner.status,
      activeRuns: 0,
      ts: Date.now(),
    });

    const queuedMessages = this.pendingRunMessages.get(runner.id);
    if (queuedMessages && queuedMessages.length > 0) {
      this.pendingRunMessages.delete(runner.id);
      this.pendingRunMessageTotal = Math.max(
        0,
        this.pendingRunMessageTotal - queuedMessages.length,
      );
      for (const queued of queuedMessages) {
        this.deliverWakeupMessage({
          runnerId: runner.id,
          runId: queued.runId,
          mode: queued.mode,
          messageMd: queued.messageMd,
          messageId: queued.messageId,
          payload: queued.payload,
        });
      }
    }

    this.dispatchReadyRuns();
  }

  private async handleMcpInvoke(
    ws: WebSocket,
    runnerId: string,
    msg: Extract<RunnerToServerMessage, { type: "mcp.invoke" }>,
  ): Promise<void> {
    const tokenPayload = verifyTaskToken(
      msg.taskToken,
      this.deps.config.tokenSecret,
      this.deps.revocationSet,
    );
    if (tokenPayload.runId !== msg.runId) {
      throw new AuthError("runId does not match taskToken", 403, "RUN_ID_MISMATCH");
    }

    const run = this.deps.taskService.requireRunById(msg.runId);
    if (run.runnerId !== runnerId) {
      throw new AuthError(
        "Runner is not authorized to invoke MCP for another runner's run",
        403,
        "RUNNER_MISMATCH",
      );
    }

    const res = await this.deps.mcpDispatcher.dispatch(
      tokenPayload,
      msg.toolName,
      msg.args,
    );

    const postRun = this.deps.taskService.getRunById(msg.runId);
    const isTerminalAfterMcp =
      postRun !== null && TERMINAL_RUN_STATUSES.has(postRun.status);

    if (
      isTerminalAfterMcp ||
      msg.toolName === "studio_complete_task" ||
      msg.toolName === "studio_fail_task"
    ) {
      await this.deps.transcriptCoalescer.flushRun(msg.runId);
    }
    if (isTerminalAfterMcp) {
      this.evictTerminalRun(msg.runId);
    }

    if (ws.readyState === WebSocket.OPEN) {
      this.safeWsSend(
        ws,
        JSON.stringify({
          type: "mcp.result",
          requestId: msg.requestId,
          runId: msg.runId,
          ok: true,
          result: res.output,
        } satisfies ServerToRunnerMessage),
      );
    }

    this.applyMcpSideEffects(res.effects);
  }

  private async handleRunExited(
    runnerId: string,
    msg: Extract<RunnerToServerMessage, { type: "run.exited" }>,
  ): Promise<void> {
    const discRun = this.discussionRuns.get(msg.runId);
    if (discRun && discRun.runnerId === runnerId) {
      if (msg.externalSessionId) {
        discRun.externalSessionId = msg.externalSessionId;
      }
      this.discussionRuns.delete(msg.runId);
      try {
        if (!discRun.settled) {
          discRun.settled = true;
          if (msg.exitCode === 0) {
            const finalBody = discRun.bufferTruncated
              ? `${discRun.bufferText}\n\n*(输出超出上限已截断)*`
              : discRun.bufferText;
            this.deps.discussionService?.finalizeDiscussionTurn({
              discussionId: discRun.discussionId,
              runId: msg.runId,
              agentId: discRun.agentId,
              bodyMd: finalBody,
              toolEvents: discRun.toolEvents,
              externalSessionId: discRun.externalSessionId,
              clearActiveRun: true,
            });
            this.deps.blueprintService?.applyDiscussionReplyToBlueprint(
              discRun.discussionId,
              finalBody,
            );
          } else {
            this.deps.discussionService?.recordDiscussionSystemError(
              discRun.discussionId,
              msg.runId,
              `CLI 进程以退出码 ${msg.exitCode} 异常结束`,
            );
            this.deps.blueprintService?.clearPendingActionByDiscussionId(
              discRun.discussionId,
            );
          }
        }
      } finally {
        releaseDiscussionRunBuffers(discRun);
      }
      const updated = this.deps.discussionService?.getDiscussionById(
        discRun.discussionId,
      );
      if (updated) {
        this.broadcastToWeb(updated.projectId, {
          type: "discussion.updated",
          discussionId: updated.id,
          projectId: updated.projectId,
          status: updated.status,
          activeRunId: updated.activeRunId,
          ts: msg.ts,
        });
      }
      return;
    }
    if (!this.getOwnedRun(runnerId, msg.runId)) {
      return;
    }
    await this.deps.transcriptCoalescer.flushRun(msg.runId);

    let updatedRun!: ReturnType<WsHubOptions["taskService"]["requireRunById"]>;
    let updatedTask!: ReturnType<WsHubOptions["taskService"]["requireTaskById"]>;
    let grants: ReturnType<WsHubOptions["lockService"]["releaseLocksForRun"]> = [];
    this.deps.db.transaction(() => {
      if (msg.externalSessionId || msg.headCommitSha) {
        this.deps.db
          .prepare(
            `UPDATE task_runs
             SET external_session_id = COALESCE(?, external_session_id),
                 head_commit_sha = COALESCE(?, head_commit_sha)
             WHERE id = ?`,
          )
          .run(msg.externalSessionId ?? null, msg.headCommitSha ?? null, msg.runId);
      }

      this.deps.schedulerService.handleProcessExit(msg.runId, msg.exitCode);

      updatedRun = this.deps.taskService.requireRunById(msg.runId);
      updatedTask = this.deps.taskService.requireTaskById(updatedRun.taskId);

      if (TERMINAL_RUN_STATUSES.has(updatedRun.status)) {
        grants = this.deps.lockService.releaseLocksForRun(msg.runId, msg.ts);
      }
    })();

    if (TERMINAL_RUN_STATUSES.has(updatedRun.status)) {
      this.evictTerminalRun(msg.runId);
      if (grants.length > 0) {
        this.processReleasedGrants(grants, msg.ts);
      }
    }

    this.broadcastRunUpdated(updatedRun, msg.ts);
    this.broadcastTaskUpdated(updatedTask, msg.ts);
    if (updatedTask.status === "blocked") {
      this.broadcastLatestOpenBlocker(updatedTask.id, msg.ts);
    }

    this.dispatchReadyRuns();
  }

  private async handleRunFailed(
    runnerId: string,
    msg: Extract<RunnerToServerMessage, { type: "run.failed" }>,
  ): Promise<void> {
    const discRun = this.discussionRuns.get(msg.runId);
    if (discRun && discRun.runnerId === runnerId) {
      this.discussionRuns.delete(msg.runId);
      try {
        if (!discRun.settled) {
          discRun.settled = true;
          this.deps.discussionService?.recordDiscussionSystemError(
            discRun.discussionId,
            msg.runId,
            msg.reason,
          );
          this.deps.blueprintService?.clearPendingActionByDiscussionId(
            discRun.discussionId,
          );
        }
      } finally {
        releaseDiscussionRunBuffers(discRun);
      }
      const updated = this.deps.discussionService?.getDiscussionById(
        discRun.discussionId,
      );
      if (updated) {
        this.broadcastToWeb(updated.projectId, {
          type: "discussion.updated",
          discussionId: updated.id,
          projectId: updated.projectId,
          status: updated.status,
          activeRunId: updated.activeRunId,
          ts: msg.ts,
        });
      }
      return;
    }
    if (!this.getOwnedRun(runnerId, msg.runId)) {
      return;
    }
    await this.deps.transcriptCoalescer.flushRun(msg.runId);

    const existingRun = this.deps.taskService.requireRunById(msg.runId);
    const existingTask = this.deps.taskService.requireTaskById(existingRun.taskId);

    if (!TERMINAL_RUN_STATUSES.has(existingRun.status)) {
      const isPrimaryExecution =
        existingRun.runKind === "execution" &&
        !this.deps.taskService.isExecutionRunSuperseded(existingTask, existingRun);

      if (isPrimaryExecution) {
        this.deps.taskService.failTask(
          msg.runId,
          "RUN_FAILED",
          msg.reason,
        );
      } else {
        const failCode =
          msg.exitCode !== undefined && msg.exitCode !== null && msg.exitCode !== 0
            ? msg.exitCode
            : 1;
        this.deps.schedulerService.handleProcessExit(msg.runId, failCode);
      }
    }

    const updatedRun = this.deps.taskService.requireRunById(msg.runId);
    const updatedTask = this.deps.taskService.requireTaskById(updatedRun.taskId);

    if (TERMINAL_RUN_STATUSES.has(updatedRun.status)) {
      this.evictTerminalRun(msg.runId);
      const grants = this.deps.lockService.releaseLocksForRun(msg.runId, msg.ts);
      if (grants.length > 0) {
        this.processReleasedGrants(grants, msg.ts);
      }
    }

    this.broadcastRunUpdated(updatedRun, msg.ts);
    this.broadcastTaskUpdated(updatedTask, msg.ts);
    if (updatedTask.status === "blocked") {
      this.broadcastLatestOpenBlocker(updatedTask.id, msg.ts);
    }

    this.dispatchReadyRuns();
  }

  private broadcastGitOutcomeSideEffects(
    projectId: string,
    taskId: string,
    ok: boolean,
  ): void {
    const ts = Date.now();
    const task = this.deps.taskService.getTaskById(taskId);
    if (!task) {
      return;
    }

    if (!ok) {
      const latestRun = this.deps.db
        .prepare(
          "SELECT id FROM task_runs WHERE task_id = ? AND run_kind = 'execution' ORDER BY attempt_no DESC, started_at DESC LIMIT 1",
        )
        .get(taskId) as { id: string } | undefined;
      if (latestRun) {
        const run = this.deps.taskService.getRunById(latestRun.id);
        if (run && TERMINAL_RUN_STATUSES.has(run.status)) {
          void this.deps.transcriptCoalescer.flushRun(run.id);
          this.evictTerminalRun(run.id);
          const grants = this.deps.lockService.releaseLocksForRun(run.id, ts);
          if (grants.length > 0) {
            this.processReleasedGrants(grants, ts);
          }
          this.broadcastRunUpdated(run, ts);
        }
      }
      this.broadcastLatestOpenBlocker(taskId, ts);
      this.dispatchReadyRuns();
    }

    this.broadcastToWeb(projectId, {
      type: "task.updated",
      projectId: task.projectId,
      taskId: task.id,
      status: task.status,
      progressPct: task.progressPct,
      statusSummary: task.statusSummary,
      ts,
    });
  }

  private broadcastLatestOpenBlocker(taskId: string, ts: number): void {
    const blockers = this.deps.blockerService.listBlockersForTask(taskId);
    const latestOpen = [...blockers]
      .reverse()
      .find((b) => b.status === "open");
    if (!latestOpen) {
      return;
    }
    this.broadcastToWeb(latestOpen.projectId, {
      type: "blocker.updated",
      projectId: latestOpen.projectId,
      taskId: latestOpen.taskId,
      blockerId: latestOpen.id,
      status: latestOpen.status,
      category: latestOpen.category,
      ts,
    });
  }

  private cacheRunMeta(run: TaskRun): void {
    this.runMetaCache.set(run.id, {
      projectId: run.projectId,
      taskId: run.taskId,
      memberId: run.memberId,
      runnerId: run.runnerId,
    });
  }

  private resolveRunMetaCached(runId: string): CachedRunMeta | null {
    const cached = this.runMetaCache.get(runId);
    if (cached) {
      return cached;
    }
    const run = this.deps.taskService.getRunById(runId);
    if (!run) {
      return null;
    }
    const meta: CachedRunMeta = {
      projectId: run.projectId,
      taskId: run.taskId,
      memberId: run.memberId,
      runnerId: run.runnerId,
    };
    this.runMetaCache.set(runId, meta);
    return meta;
  }

  private getOwnedRun(runnerId: string, runId: string): TaskRun | null {
    const run = this.deps.taskService.getRunById(runId);
    if (!run || run.runnerId !== runnerId) {
      return null;
    }
    return run;
  }

  private isRunnerAuthorizedForGitTask(
    runnerId: string,
    projectId: string,
    taskId: string,
  ): boolean {
    const task = this.deps.taskService.getTaskById(taskId);
    if (!task || task.projectId !== projectId) {
      return false;
    }
    const binding = this.deps.db
      .prepare(
        "SELECT 1 FROM runner_project_bindings WHERE project_id = ? AND runner_id = ? AND enabled = 1 LIMIT 1",
      )
      .get(projectId, runnerId);
    if (!binding) {
      return false;
    }

    if (task.activeRunId) {
      const activeRun = this.deps.taskService.getRunById(task.activeRunId);
      return activeRun !== null && activeRun.runnerId === runnerId;
    }

    const latestRun = this.deps.db
      .prepare(
        "SELECT runner_id FROM task_runs WHERE task_id = ? AND run_kind = 'execution' ORDER BY attempt_no DESC, started_at DESC LIMIT 1",
      )
      .get(taskId) as { runner_id: string } | undefined;

    return latestRun !== undefined && latestRun.runner_id === runnerId;
  }

  private signFreshRunToken(run: TaskRun, nowMs: number): string {
    const roleRow = this.deps.db
      .prepare(
        `SELECT COALESCE(pm.role_override_id, m.role_profile_id) AS role_profile_id
         FROM members m
         LEFT JOIN project_members pm ON pm.project_id = ? AND pm.member_id = m.id
         WHERE m.id = ?
         LIMIT 1`,
      )
      .get(run.projectId, run.memberId) as { role_profile_id: string } | undefined;

    return signTaskToken(
      {
        projectId: run.projectId,
        taskId: run.taskId,
        runId: run.id,
        memberId: run.memberId,
        roleProfileId: roleRow?.role_profile_id ?? "role-client-dev",
        exp: Math.floor(nowMs / 1000) + this.deps.config.taskTokenTtlSec,
      },
      this.deps.config.tokenSecret,
    );
  }

  private safeWsSend(
    ws: WebSocket,
    payload: string,
    onFailure?: () => void,
    droppable = false,
  ): boolean {
    if (ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    if (droppable) {
      const buffered =
        typeof ws.bufferedAmount === "number" && Number.isFinite(ws.bufferedAmount)
          ? ws.bufferedAmount
          : 0;
      if (buffered > this.maxBufferedAmountBytes) {
        this.droppedBackpressureFrames += 1;
        return false;
      }
    }
    try {
      ws.send(payload, (err) => {
        if (err) {
          onFailure?.();
        }
      });
      return true;
    } catch {
      onFailure?.();
      return false;
    }
  }
}

export type { RunStartMsg };
