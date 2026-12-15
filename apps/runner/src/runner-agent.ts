import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";
import {
  ServerToRunnerMessageSchema,
  type McpToolName,
  type RunKind,
  type RunnerArch,
  type RunnerOs,
  type RunnerToServerMessage,
  type ServerToRunnerMessage,
} from "@gamestudio/protocol";
import { NativeCliAdapter } from "./adapter/native-cli-adapter.js";
import type {
  AgentStreamEvent,
  ExecutionAdapter,
  RunExitEvent,
} from "./adapter/types.js";
import {
  LoopbackBridge,
  type ForwardMcpInvokeInput,
  type ForwardMcpInvokeResult,
} from "./bridge/loopback-bridge.js";
import {
  checkProjectAccessibility,
  type RunnerConfig,
} from "./config.js";
import {
  createWorktree,
  mergeBranches,
  removeWorktree,
  runGit,
  syncBranch,
} from "./git/git-manager.js";
import {
  checkFreeDiskBytes,
  cleanupStaleSandboxes,
  type CleanupStaleSandboxesResult,
} from "./sandbox/cleanup.js";
import { syncSkillCache } from "./sandbox/run-sandbox.js";
import { inspectLocalProjectPath } from "./local-path-inspector.js";

const DEFAULT_HEARTBEAT_INTERVAL_MS = 15_000;
const DEFAULT_CLEANUP_INTERVAL_MS = 6 * 3600 * 1000;
const DEFAULT_STALE_SANDBOX_MAX_AGE_MS = 7 * 24 * 3600 * 1000;
const DEFAULT_MCP_TIMEOUT_MS = 60_000;
const DEFAULT_RECONNECT_DELAYS_MS = [1_000, 2_000, 5_000, 30_000];

export interface RunnerAgentOptions {
  config: RunnerConfig;
  adapter?: ExecutionAdapter;
  bridge?: LoopbackBridge;
  heartbeatIntervalMs?: number;
  cleanupIntervalMs?: number;
  staleSandboxMaxAgeMs?: number;
  mcpTimeoutMs?: number;
  mcpCommand?: string;
  mcpArgs?: string[];
  reconnectDelaysMs?: number[];
  onStderr?: (runId: string, line: string) => void;
  onError?: (err: Error) => void;
  onRegistered?: () => void;
}

interface PendingMcpRequest {
  runId: string;
  toolName: McpToolName;
  args: unknown;
  timer: NodeJS.Timeout;
  resolve: (result: ForwardMcpInvokeResult) => void;
}

interface TrackedRun {
  runId: string;
  projectId: string;
  taskId: string;
  agentId: string;
  runKind: RunKind;
  localPath: string;
  worktreePath?: string;
  branchName?: string | null;
  baseCommitSha?: string | null;
  externalSessionId?: string | null;
  seq: number;
  startedSent: boolean;
  pendingExit: RunExitEvent | null;
  pendingQueuedStart: boolean;
  queuedStartPoller: boolean;
  activeTurn: boolean;
  terminal: boolean;
  cancelled: boolean;
  startingPromise: Promise<void> | null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mapRunnerOs(platform: NodeJS.Platform = process.platform): RunnerOs {
  if (platform === "darwin") {
    return "darwin";
  }
  if (platform === "win32") {
    return "win32";
  }
  return "linux";
}

function mapRunnerArch(arch: string = process.arch): RunnerArch {
  if (arch === "arm64") {
    return "arm64";
  }
  return "x64";
}

function resolveServerEndpoints(rawUrl: string): {
  httpBaseUrl: string;
  wsUrl: string;
} {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch (err) {
    throw new Error(
      `Invalid serverUrl '${rawUrl}': ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  let httpProtocol: string;
  let wsProtocol: string;
  if (parsed.protocol === "http:" || parsed.protocol === "ws:") {
    httpProtocol = "http:";
    wsProtocol = "ws:";
  } else if (parsed.protocol === "https:" || parsed.protocol === "wss:") {
    httpProtocol = "https:";
    wsProtocol = "wss:";
  } else {
    throw new Error(
      `Unsupported serverUrl protocol '${parsed.protocol}'; expected http/https/ws/wss`,
    );
  }

  let basePath = parsed.pathname.replace(/\/+$/, "");
  if (basePath.endsWith("/ws/runner")) {
    basePath = basePath.slice(0, -"/ws/runner".length);
  }

  const hostPart = parsed.host;
  const httpBaseUrl = `${httpProtocol}//${hostPart}${basePath}`;
  const wsUrl = `${wsProtocol}//${hostPart}${basePath}/ws/runner`;
  return { httpBaseUrl, wsUrl };
}

function computeJitteredBackoff(
  attemptIndex: number,
  delaysMs: number[],
): number {
  const idx = Math.min(attemptIndex, delaysMs.length - 1);
  const base = delaysMs[idx] ?? 30_000;
  const jitterFactor = 0.8 + Math.random() * 0.4;
  return Math.max(50, Math.round(base * jitterFactor));
}

/**
 * Runner WS 双向控制端：
 * - 先启动 LoopbackBridge，再以 Bearer Token 建立 /ws/runner 长连接（1s->2s->5s->30s 抖动指数退避重连）；
 * - 上报 OS/Arch、CLI 探活结果与多项目路径可达性（runner.register），15s 心跳自动续租持锁；
 * - 完整处理全部 9 类 ServerToRunnerMessage 下行指令并转发实时流式转写与 Git 同步/合并结果。
 */
export class RunnerAgent {
  private readonly config: RunnerConfig;
  private readonly bridge: LoopbackBridge;
  private readonly providedAdapter?: ExecutionAdapter;
  private adapter: ExecutionAdapter | null = null;
  private readonly heartbeatIntervalMs: number;
  private readonly cleanupIntervalMs: number;
  private readonly staleSandboxMaxAgeMs: number;
  private readonly mcpTimeoutMs: number;
  private readonly mcpCommand?: string;
  private readonly mcpArgs?: string[];
  private readonly reconnectDelaysMs: number[];
  private readonly onStderr?: (runId: string, line: string) => void;
  private readonly onError?: (err: Error) => void;
  private readonly onRegistered?: () => void;

  private readonly httpBaseUrl: string;
  private readonly wsUrl: string;
  private readonly runs = new Map<string, TrackedRun>();
  private readonly pendingCancels = new Map<
    string,
    {
      taskId?: string;
      localPath?: string;
      branchName?: string | null;
      promise: Promise<void>;
    }
  >();
  private readonly pendingMcpRequests = new Map<string, PendingMcpRequest>();
  private readonly heldLeasesByRun = new Map<string, Map<string, string>>();

  private ws: WebSocket | null = null;
  private started = false;
  private stopped = false;
  private registered = false;
  private reconnectAttempt = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private cleanupTimer: NodeJS.Timeout | null = null;
  private registerWaiters: Array<{
    resolve: () => void;
    reject: (err: Error) => void;
    timer: NodeJS.Timeout;
  }> = [];

  constructor(options: RunnerAgentOptions) {
    this.config = options.config;
    const endpoints = resolveServerEndpoints(options.config.serverUrl);
    this.httpBaseUrl = endpoints.httpBaseUrl;
    this.wsUrl = endpoints.wsUrl;

    this.providedAdapter = options.adapter;
    this.bridge =
      options.bridge ??
      new LoopbackBridge({
        port: options.config.bridgePort,
      });
    this.heartbeatIntervalMs =
      options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
    this.cleanupIntervalMs =
      options.cleanupIntervalMs ?? DEFAULT_CLEANUP_INTERVAL_MS;
    this.staleSandboxMaxAgeMs =
      options.staleSandboxMaxAgeMs ?? DEFAULT_STALE_SANDBOX_MAX_AGE_MS;
    this.mcpTimeoutMs = options.mcpTimeoutMs ?? DEFAULT_MCP_TIMEOUT_MS;
    this.mcpCommand = options.mcpCommand;
    this.mcpArgs = options.mcpArgs ? [...options.mcpArgs] : undefined;
    this.reconnectDelaysMs =
      options.reconnectDelaysMs && options.reconnectDelaysMs.length > 0
        ? [...options.reconnectDelaysMs]
        : DEFAULT_RECONNECT_DELAYS_MS;
    this.onStderr = options.onStderr;
    this.onError = options.onError;
    this.onRegistered = options.onRegistered;
  }

  async start(): Promise<void> {
    if (this.started && !this.stopped) {
      return;
    }
    const token = this.config.runnerToken?.trim();
    if (!token) {
      throw new Error(
        "RunnerAgent requires config.runnerToken to authenticate against /ws/runner",
      );
    }

    this.stopped = false;
    this.started = true;
    this.registered = false;
    this.reconnectAttempt = 0;

    await this.bridge.start();
    const bridgeUrl = this.bridge.getBaseUrl();

    this.bridge.configureServerUpload({
      serverHttpBaseUrl: this.httpBaseUrl,
      runnerToken: token,
    });
    this.bridge.setForwardMcpInvoke((input) => this.forwardMcpInvoke(input));

    if (!this.adapter) {
      this.adapter =
        this.providedAdapter ??
        new NativeCliAdapter({
          artifactsRoot: this.config.artifactsRoot,
          cacheRoot: this.config.cacheRoot,
          bridgeUrl,
          mcpCommand: this.mcpCommand,
          mcpArgs: this.mcpArgs,
          cliPaths: this.config.cliPaths,
          cliTemplates: this.config.cliTemplates,
          warmIdleTtlMs: this.config.warmIdleTtlMs,
          onStderr: (runId, line) => {
            this.handleAdapterStderr(runId, line);
          },
        });
    }

    this.openWebSocket();
  }

  async stop(): Promise<void> {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    this.registered = false;

    this.clearReconnectTimer();
    this.stopPeriodicTimers();
    this.rejectRegisterWaiters(new Error("RunnerAgent stopped"));
    this.settlePendingMcpOnDisconnect("RunnerAgent is stopping");

    const activeRunIds = Array.from(this.runs.keys());
    for (const runId of activeRunIds) {
      const tracked = this.runs.get(runId);
      if (tracked) {
        tracked.cancelled = true;
        tracked.terminal = true;
        if (tracked.startingPromise) {
          await tracked.startingPromise.catch(() => {});
        }
      }
      this.bridge.revokeRun(runId);
      if (this.adapter) {
        try {
          await this.adapter.stopRun({
            runId,
            reason: "RunnerAgent stopping",
          });
        } catch {
          // 忽略关闭阶段的进程强杀异常
        }
        try {
          await this.adapter.cleanupWorkspace({
            runId,
            artifactsRoot: this.config.artifactsRoot,
          });
        } catch {
          // ignore sandbox cleanup errors on shutdown
        }
      }
      if (tracked?.worktreePath) {
        const wtPath = tracked.worktreePath;
        tracked.worktreePath = undefined;
        await removeWorktree({
          localPath: tracked.localPath,
          worktreePath: wtPath,
        }).catch(() => {});
      }
    }
    this.heldLeasesByRun.clear();
    this.runs.clear();
    await this.adapter?.dispose?.();

    const ws = this.ws;
    this.ws = null;
    if (
      ws &&
      ws.readyState !== WebSocket.CLOSED &&
      ws.readyState !== WebSocket.CLOSING
    ) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            ws.terminate();
          } catch {
            // ignore
          }
          resolve();
        }, 500);
        timer.unref();
        ws.once("close", () => {
          clearTimeout(timer);
          resolve();
        });
        try {
          ws.close();
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });
    }

    await this.bridge.stop();
  }

  waitForRegistered(timeoutMs = 10_000): Promise<void> {
    if (this.registered && this.isConnected()) {
      return Promise.resolve();
    }
    if (this.stopped) {
      return Promise.reject(new Error("RunnerAgent is stopped"));
    }
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.registerWaiters = this.registerWaiters.filter(
          (w) => w.timer !== timer,
        );
        reject(
          new Error(
            `Timed out after ${timeoutMs}ms waiting for RunnerAgent registration`,
          ),
        );
      }, timeoutMs);
      timer.unref();
      this.registerWaiters.push({ resolve, reject, timer });
    });
  }

  isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  isRegistered(): boolean {
    return this.registered && this.isConnected();
  }

  getBridge(): LoopbackBridge {
    return this.bridge;
  }

  getBridgePort(): number {
    return this.bridge.getPort();
  }

  getBridgeUrl(): string {
    return this.bridge.getBaseUrl();
  }

  getAdapter(): ExecutionAdapter {
    if (!this.adapter) {
      throw new Error("RunnerAgent adapter is not initialized before start()");
    }
    return this.adapter;
  }

  getActiveRunIds(): string[] {
    const ids = new Set<string>();
    for (const [runId, tracked] of this.runs) {
      if (!tracked.terminal && !tracked.cancelled) {
        ids.add(runId);
      }
    }
    for (const [runId, leases] of this.heldLeasesByRun) {
      if (leases.size > 0) {
        ids.add(runId);
      }
    }
    return Array.from(ids);
  }

  getHeldLeaseTokens(): string[] {
    const tokens = new Set<string>();
    for (const leases of this.heldLeasesByRun.values()) {
      for (const token of leases.keys()) {
        tokens.add(token);
      }
    }
    return Array.from(tokens);
  }

  runCleanupCycle(): CleanupStaleSandboxesResult {
    const result = cleanupStaleSandboxes(
      this.config.artifactsRoot,
      this.staleSandboxMaxAgeMs,
    );
    if (this.isConnected()) {
      this.sendWs({
        type: "cleanup.report",
        freedBytes: result.freedBytes,
        cleanedPaths: result.cleanedPaths,
        ts: Date.now(),
      });
    }
    return result;
  }

  private openWebSocket(): void {
    if (this.stopped) {
      return;
    }
    const token = this.config.runnerToken?.trim() ?? "";
    const ws = new WebSocket(this.wsUrl, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    this.ws = ws;

    ws.on("error", (err) => {
      this.reportError(err instanceof Error ? err : new Error(String(err)));
    });

    ws.on("open", () => {
      void this.handleWsOpen(ws);
    });

    ws.on("message", (rawData) => {
      void this.handleWsMessage(rawData);
    });

    ws.on("close", () => {
      if (this.ws === ws) {
        this.ws = null;
      }
      this.registered = false;
      this.stopPeriodicTimers();
      this.settlePendingMcpOnDisconnect("Runner WebSocket disconnected");
      if (!this.stopped) {
        this.scheduleReconnect();
      }
    });
  }

  private async handleWsOpen(ws: WebSocket): Promise<void> {
    if (this.stopped || this.ws !== ws || ws.readyState !== WebSocket.OPEN) {
      return;
    }

    this.reconnectAttempt = 0;

    try {
      const adapter = this.getAdapter();
      const discovered = await adapter.discoverAgents();
      if (this.stopped || this.ws !== ws || ws.readyState !== WebSocket.OPEN) {
        return;
      }

      const installedAgents = discovered
        .filter((agent) => agent.available)
        .map((agent) => agent.agentId);

      const bindings = this.config.projects
        .filter(
          (p): p is typeof p & { projectId: string } =>
            typeof p.projectId === "string" && p.projectId.trim().length > 0,
        )
        .map((project) => {
          const access = checkProjectAccessibility(project);
          return {
            projectId: project.projectId,
            localPath: access.localPath,
            accessible: access.accessible,
          };
        });

      const registerMsg: RunnerToServerMessage = {
        type: "runner.register",
        name: this.config.runnerName,
        os: mapRunnerOs(),
        arch: mapRunnerArch(),
        adapterType: this.config.adapter,
        installedAgents,
        capabilities: [],
        maxConcurrentRuns: this.config.maxConcurrentRuns,
        resourcePools: { ...this.config.resourcePools },
        artifactsRoot: this.config.artifactsRoot,
        cacheRoot: this.config.cacheRoot,
        bindings,
      };

      this.sendWs(registerMsg);
      this.registered = true;
      this.resolveRegisterWaiters();
      this.onRegistered?.();
      this.startPeriodicTimers();
    } catch (err) {
      this.reportError(err instanceof Error ? err : new Error(String(err)));
    }
  }

  private startPeriodicTimers(): void {
    this.stopPeriodicTimers();

    this.heartbeatTimer = setInterval(() => {
      this.sendHeartbeat();
    }, this.heartbeatIntervalMs);
    this.heartbeatTimer.unref();

    this.cleanupTimer = setInterval(() => {
      try {
        this.runCleanupCycle();
      } catch (err) {
        this.reportError(err instanceof Error ? err : new Error(String(err)));
      }
    }, this.cleanupIntervalMs);
    this.cleanupTimer.unref();
  }

  private stopPeriodicTimers(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) {
      return;
    }
    const delayMs = computeJitteredBackoff(
      this.reconnectAttempt,
      this.reconnectDelaysMs,
    );
    this.reconnectAttempt += 1;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.stopped) {
        this.openWebSocket();
      }
    }, delayMs);
    this.reconnectTimer.unref();
  }

  private sendHeartbeat(): void {
    if (!this.isConnected()) {
      return;
    }
    let freeDiskBytes: number | undefined;
    try {
      freeDiskBytes = checkFreeDiskBytes(this.config.artifactsRoot);
    } catch {
      freeDiskBytes = undefined;
    }

    const cpuLoad = os.loadavg()[0];
    this.sendWs({
      type: "runner.heartbeat",
      cpuLoad: typeof cpuLoad === "number" && cpuLoad >= 0 ? cpuLoad : 0,
      freeMemoryBytes: Math.max(0, os.freemem()),
      ...(freeDiskBytes !== undefined ? { freeDiskBytes } : {}),
      activeRunIds: this.getActiveRunIds(),
      heldLeaseTokens: this.getHeldLeaseTokens(),
      ts: Date.now(),
    });
  }

  private sendWs(msg: RunnerToServerMessage): boolean {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      ws.send(JSON.stringify(msg));
      return true;
    } catch (err) {
      this.reportError(err instanceof Error ? err : new Error(String(err)));
      return false;
    }
  }

  private async handleWsMessage(rawData: WebSocket.RawData): Promise<void> {
    let rawJson: unknown;
    try {
      rawJson = JSON.parse(rawData.toString("utf8"));
    } catch (err) {
      this.reportError(
        new Error(
          `Invalid JSON received from server WS: ${err instanceof Error ? err.message : String(err)}`,
        ),
      );
      return;
    }

    const parsed = ServerToRunnerMessageSchema.safeParse(rawJson);
    if (!parsed.success) {
      this.reportError(
        new Error(
          `Invalid ServerToRunnerMessage: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
        ),
      );
      return;
    }

    try {
      await this.dispatchServerMessage(parsed.data);
    } catch (err) {
      this.reportError(err instanceof Error ? err : new Error(String(err)));
    }
  }

  private async dispatchServerMessage(
    msg: ServerToRunnerMessage,
  ): Promise<void> {
    switch (msg.type) {
      case "skills.sync":
        syncSkillCache(this.config.cacheRoot, msg.skills);
        return;

      case "run.start":
        await this.handleRunStart(msg);
        return;

      case "run.message":
        await this.handleRunMessage(msg);
        return;

      case "run.cancel":
        await this.handleRunCancel(msg);
        return;

      case "git.sync":
        await this.handleGitSync(msg);
        return;

      case "git.merge":
        await this.handleGitMerge(msg);
        return;

      case "mcp.result":
        this.handleMcpResult(msg);
        return;

      case "lock.granted":
        await this.handleLockGranted(msg);
        return;

      case "lock.revoked":
        this.handleLockRevoked(msg);
        return;

      case "runner.inspect_path":
        this.handleInspectPath(msg);
        return;
    }
  }

  private handleInspectPath(
    msg: Extract<ServerToRunnerMessage, { type: "runner.inspect_path" }>,
  ): void {
    try {
      const inspected = inspectLocalProjectPath(msg.localPath, msg.scanSkills);
      this.sendWs({
        type: "runner.inspect_path_result",
        requestId: msg.requestId,
        ok: true,
        localPath: inspected.localPath,
        exists: inspected.exists,
        isDirectory: inspected.isDirectory,
        isGitRepo: inspected.isGitRepo,
        detectedEngine: inspected.detectedEngine,
        hasAgentsMd: inspected.hasAgentsMd,
        agentsMdPreview: inspected.agentsMdPreview,
        discoveredSkills: inspected.discoveredSkills,
      });
    } catch (err) {
      this.sendWs({
        type: "runner.inspect_path_result",
        requestId: msg.requestId,
        ok: false,
        localPath: msg.localPath,
        exists: false,
        isDirectory: false,
        isGitRepo: false,
        detectedEngine: "custom",
        hasAgentsMd: false,
        discoveredSkills: [],
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async downloadRunAttachments(
    runId: string,
    attachments: ReadonlyArray<{
      id: string;
      name: string;
      mimeType: string;
      downloadPath: string;
    }>,
  ): Promise<Array<{ name: string; localFilePath: string; mimeType: string }>> {
    if (attachments.length === 0) {
      return [];
    }
    const attachDir = path.join(
      path.resolve(this.config.artifactsRoot),
      "runs",
      runId,
      "attachments",
    );
    fs.mkdirSync(attachDir, { recursive: true });

    const saved: Array<{ name: string; localFilePath: string; mimeType: string }> =
      [];

    for (const att of attachments) {
      try {
        const safeBase =
          path.basename(att.name).replace(/[^\w.\-\u4e00-\u9fff]+/g, "_") ||
          "attachment";
        const destPath = path.join(attachDir, `${att.id.slice(0, 8)}-${safeBase}`);
        const targetUrl = att.downloadPath.startsWith("http")
          ? att.downloadPath
          : `${this.httpBaseUrl}${att.downloadPath.startsWith("/") ? "" : "/"}${att.downloadPath}`;
        const runnerToken = this.config.runnerToken?.trim() ?? "";
        const res = await fetch(targetUrl, {
          headers: runnerToken
            ? {
                Authorization: `Bearer ${runnerToken}`,
              }
            : undefined,
          signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) {
          continue;
        }
        const buf = Buffer.from(await res.arrayBuffer());
        fs.writeFileSync(destPath, buf);
        saved.push({
          name: att.name,
          localFilePath: destPath,
          mimeType: att.mimeType,
        });
      } catch {
        // 单个附件拉取失败不阻断主体会话执行
      }
    }
    return saved;
  }

  private async handleRunStart(
    msg: Extract<ServerToRunnerMessage, { type: "run.start" }>,
  ): Promise<void> {
    if (this.stopped) {
      return;
    }

    const effectiveLocalPath =
      msg.localPath === "__STUDIO_SANDBOX__"
        ? path.join(
            path.resolve(this.config.cacheRoot),
            "discussion-workspaces",
            msg.runId,
          )
        : msg.localPath;
    if (msg.localPath === "__STUDIO_SANDBOX__") {
      fs.mkdirSync(effectiveLocalPath, { recursive: true });
    }

    const resolvedLocalPath = path.resolve(effectiveLocalPath);
    let effectiveBranchName =
      msg.workspaceMode === "git_worktree"
        ? msg.branchName?.trim() || `studio/task-${msg.taskId.slice(0, 8)}`
        : (msg.branchName ?? null);
    let effectiveBaseCommitSha = msg.baseCommitSha ?? null;

    const tracked: TrackedRun = {
      runId: msg.runId,
      projectId: msg.projectId,
      taskId: msg.taskId,
      agentId: msg.agentId,
      runKind: msg.runKind ?? "execution",
      localPath: resolvedLocalPath,
      worktreePath: undefined,
      branchName: effectiveBranchName,
      baseCommitSha: effectiveBaseCommitSha,
      externalSessionId: msg.externalSessionId ?? null,
      seq: 0,
      startedSent: false,
      pendingExit: null,
      pendingQueuedStart: false,
      queuedStartPoller: false,
      activeTurn: true,
      terminal: false,
      cancelled: false,
      startingPromise: null,
    };
    this.runs.set(msg.runId, tracked);

    const startTask = (async () => {
      let worktreePath: string | undefined;
      let bridgeRegistered = false;
      try {
        try {
          const freeBytes = checkFreeDiskBytes(this.config.artifactsRoot);
          if (freeBytes < this.config.minFreeDiskBytes) {
            tracked.terminal = true;
            this.heldLeasesByRun.delete(msg.runId);
            this.runs.delete(msg.runId);
            if (!tracked.cancelled && !this.stopped) {
              this.sendWs({
                type: "run.failed",
                runId: msg.runId,
                reason: `INSUFFICIENT_DISK_SPACE: available ${freeBytes} bytes < minimum ${this.config.minFreeDiskBytes} bytes`,
                exitCode: null,
                ts: Date.now(),
              });
            }
            return;
          }
        } catch (err) {
          tracked.terminal = true;
          this.heldLeasesByRun.delete(msg.runId);
          this.runs.delete(msg.runId);
          if (!tracked.cancelled && !this.stopped) {
            this.sendWs({
              type: "run.failed",
              runId: msg.runId,
              reason: `DISK_CHECK_FAILED: ${err instanceof Error ? err.message : String(err)}`,
              exitCode: null,
              ts: Date.now(),
            });
          }
          return;
        }

        const matchingCancels = Array.from(this.pendingCancels.values()).filter(
          (entry) =>
            entry.taskId === msg.taskId ||
            (msg.workspaceMode === "git_worktree" &&
              entry.localPath === resolvedLocalPath &&
              (!entry.branchName ||
                !effectiveBranchName ||
                entry.branchName === effectiveBranchName)),
        );
        if (matchingCancels.length > 0) {
          await Promise.allSettled(matchingCancels.map((entry) => entry.promise));
        }

        if (tracked.cancelled || this.stopped) {
          tracked.terminal = true;
          this.heldLeasesByRun.delete(msg.runId);
          this.runs.delete(msg.runId);
          return;
        }

        if (msg.workspaceMode === "git_worktree" && effectiveBranchName) {
          const candidateWorktree = path.join(
            path.resolve(this.config.artifactsRoot),
            "worktrees",
            msg.runId,
          );
          const wtResult = await createWorktree({
            localPath: msg.localPath,
            worktreePath: candidateWorktree,
            branchName: effectiveBranchName,
            baseRef: msg.baseCommitSha?.trim() || "HEAD",
            protectedBranches: this.config.gitSync.protectedBranches,
          });

          if (tracked.cancelled || this.stopped) {
            if (wtResult.ok && wtResult.worktreePath) {
              await removeWorktree({
                localPath: msg.localPath,
                worktreePath: wtResult.worktreePath,
              }).catch(() => {});
            }
            tracked.worktreePath = undefined;
            tracked.terminal = true;
            this.heldLeasesByRun.delete(msg.runId);
            this.runs.delete(msg.runId);
            return;
          }

          if (!wtResult.ok) {
            tracked.terminal = true;
            this.heldLeasesByRun.delete(msg.runId);
            this.runs.delete(msg.runId);
            this.sendWs({
              type: "run.failed",
              runId: msg.runId,
              reason: wtResult.error ?? "Failed to create git worktree",
              exitCode: null,
              ts: Date.now(),
            });
            return;
          }

          worktreePath = wtResult.worktreePath;
          tracked.worktreePath = worktreePath;
          effectiveBranchName = wtResult.branchName;
          tracked.branchName = effectiveBranchName;
          if (wtResult.headCommitSha) {
            effectiveBaseCommitSha = wtResult.headCommitSha;
            tracked.baseCommitSha = effectiveBaseCommitSha;
          }
        }

        const bridgeLocalPath = worktreePath ?? resolvedLocalPath;
        this.bridge.registerRun({
          runId: msg.runId,
          taskToken: msg.taskToken,
          projectId: msg.projectId,
          taskId: msg.taskId,
          runnerId: this.config.runnerName,
          localPath: bridgeLocalPath,
          sandboxDir: path.join(
            path.resolve(this.config.artifactsRoot),
            "runs",
            msg.runId,
          ),
        });
        bridgeRegistered = true;

        const downloadedAttachments = msg.attachments?.length
          ? await this.downloadRunAttachments(msg.runId, msg.attachments)
          : [];
        const attachmentNote =
          downloadedAttachments.length > 0
            ? `\n\n## Attached Files (Downloaded to local disk for inspection)\n${downloadedAttachments
                .map((a) => `- ${a.name} (${a.mimeType}): \`${a.localFilePath}\``)
                .join("\n")}`
            : "";

        const result = await this.getAdapter().startRun(
          {
            runId: msg.runId,
            projectId: msg.projectId,
            taskId: msg.taskId,
            agentId: msg.agentId,
            localPath: resolvedLocalPath,
            worktreePath,
            workspaceMode: msg.workspaceMode,
            briefMd: `${msg.briefMd}${attachmentNote}`,
            skills: msg.skills,
            model: msg.model,
            effort: msg.effort,
            systemPrompt: msg.systemPrompt,
            externalSessionId: msg.externalSessionId,
            artifactsRoot: this.config.artifactsRoot,
            cacheRoot: this.config.cacheRoot,
            bridgeUrl: this.bridge.getBaseUrl(),
            mcpCommand: this.mcpCommand,
            mcpArgs: this.mcpArgs,
            onExit: (ev) => {
              void this.handleAdapterRunExit(tracked, ev);
            },
          },
          (ev) => {
            this.handleAdapterStreamEvent(tracked, ev);
          },
        );

        tracked.externalSessionId =
          result.externalSessionId ?? tracked.externalSessionId ?? null;
        tracked.startedSent = true;

        if (!tracked.cancelled) {
          this.sendWs({
            type: "run.started",
            runId: msg.runId,
            pid: result.pid ?? null,
            externalSessionId: tracked.externalSessionId ?? null,
            branchName: tracked.branchName ?? null,
            baseCommitSha: tracked.baseCommitSha ?? null,
            worktreePath: tracked.worktreePath ?? null,
            ts: Date.now(),
          });
        }

        if (tracked.pendingExit) {
          const deferred = tracked.pendingExit;
          tracked.pendingExit = null;
          await this.handleAdapterRunExit(tracked, deferred);
        }
      } catch (err) {
        tracked.terminal = true;
        this.heldLeasesByRun.delete(msg.runId);
        if (bridgeRegistered) {
          this.bridge.unregisterRun(msg.runId);
        }
        this.runs.delete(msg.runId);
        if (worktreePath) {
          tracked.worktreePath = undefined;
          await removeWorktree({
            localPath: msg.localPath,
            worktreePath,
          }).catch(() => {});
        }
        if (!tracked.cancelled && !this.stopped) {
          this.sendWs({
            type: "run.failed",
            runId: msg.runId,
            reason: err instanceof Error ? err.message : String(err),
            exitCode: null,
            ts: Date.now(),
          });
        }
      } finally {
        tracked.startingPromise = null;
      }
    })();

    tracked.startingPromise = startTask;
    await startTask;
  }

  private async handleRunMessage(
    msg: Extract<ServerToRunnerMessage, { type: "run.message" }>,
  ): Promise<void> {
    const tracked = this.runs.get(msg.runId);
    if (!tracked || tracked.cancelled || tracked.terminal) {
      return;
    }

    if (tracked.startingPromise) {
      await tracked.startingPromise;
      if (tracked.cancelled || tracked.terminal) {
        return;
      }
    }

    if (msg.taskToken) {
      this.bridge.updateTaskToken(msg.runId, msg.taskToken);
    }
    if (msg.externalSessionId) {
      tracked.externalSessionId = msg.externalSessionId;
    }

    try {
      const downloadedAttachments = msg.attachments?.length
        ? await this.downloadRunAttachments(msg.runId, msg.attachments)
        : [];
      const attachmentSuffix =
        downloadedAttachments.length > 0
          ? `\n\n[附件已下载至本地供读取]\n${downloadedAttachments
              .map((a) => `- ${a.name} (${a.mimeType}): ${a.localFilePath}`)
              .join("\n")}`
          : "";
      const effectiveMessageMd = `${msg.messageMd}${attachmentSuffix}`;

      const inspection = await this.getAdapter().inspectRun({
        runId: msg.runId,
      });

      let pid: number | null | undefined;
      let externalSessionId: string | null | undefined;
      let shouldEmitStarted = false;

      if (inspection.found) {
        const res = await this.getAdapter().sendMessage(
          msg.runId,
          {
            mode: msg.mode,
            messageMd: effectiveMessageMd,
            messageId: msg.messageId,
            externalSessionId:
              msg.externalSessionId ?? tracked.externalSessionId,
            payload: msg.payload,
          },
          (ev) => {
            this.handleAdapterStreamEvent(tracked, ev);
          },
        );
        pid = res.pid;
        externalSessionId = res.externalSessionId;
        shouldEmitStarted = res.delivery !== "queued";
      } else {
        const resumed = await this.getAdapter().resumeRun(
          {
            runId: msg.runId,
            agentId: tracked.agentId,
            localPath: tracked.localPath,
            worktreePath: tracked.worktreePath,
            messageMd: effectiveMessageMd,
            externalSessionId:
              msg.externalSessionId ?? tracked.externalSessionId,
            artifactsRoot: this.config.artifactsRoot,
            cacheRoot: this.config.cacheRoot,
            bridgeUrl: this.bridge.getBaseUrl(),
            mcpCommand: this.mcpCommand,
            mcpArgs: this.mcpArgs,
            onExit: (ev) => {
              void this.handleAdapterRunExit(tracked, ev);
            },
          },
          (ev) => {
            this.handleAdapterStreamEvent(tracked, ev);
          },
        );
        pid = resumed.pid;
        externalSessionId = resumed.externalSessionId;
        shouldEmitStarted = true;
      }

      if (externalSessionId) {
        tracked.externalSessionId = externalSessionId;
      }

      if (shouldEmitStarted && !tracked.cancelled) {
        tracked.activeTurn = true;
        tracked.pendingQueuedStart = false;
        this.sendWs({
          type: "run.started",
          runId: msg.runId,
          pid: pid ?? null,
          externalSessionId: tracked.externalSessionId ?? null,
          branchName: tracked.branchName ?? null,
          baseCommitSha: tracked.baseCommitSha ?? null,
          worktreePath: tracked.worktreePath ?? null,
          ts: Date.now(),
        });
      }
    } catch (err) {
      if (!tracked.cancelled && !this.stopped) {
        this.sendWs({
          type: "run.failed",
          runId: msg.runId,
          reason: err instanceof Error ? err.message : String(err),
          exitCode: null,
          ts: Date.now(),
        });
      }
    }
  }

  private async handleRunCancel(
    msg: Extract<ServerToRunnerMessage, { type: "run.cancel" }>,
  ): Promise<void> {
    const existingCancel = this.pendingCancels.get(msg.runId);
    if (existingCancel) {
      await existingCancel.promise;
      return;
    }

    const tracked = this.runs.get(msg.runId);
    const cancelTask = (async () => {
      try {
        this.bridge.revokeRun(msg.runId);
        this.heldLeasesByRun.delete(msg.runId);

        if (tracked) {
          tracked.cancelled = true;
          tracked.terminal = true;
          tracked.activeTurn = false;
          if (tracked.startingPromise) {
            await tracked.startingPromise.catch(() => {});
          }
        }

        await this.getAdapter().stopRun({
          runId: msg.runId,
          reason: msg.reason,
        });

        try {
          await this.getAdapter().cleanupWorkspace({
            runId: msg.runId,
            artifactsRoot: this.config.artifactsRoot,
          });
        } catch {
          // 忽略不存在或已清理的沙箱目录
        }

        if (tracked?.worktreePath) {
          const wtPath = tracked.worktreePath;
          tracked.worktreePath = undefined;
          await removeWorktree({
            localPath: tracked.localPath,
            worktreePath: wtPath,
          }).catch(() => {});
        }

        this.runs.delete(msg.runId);
      } finally {
        this.pendingCancels.delete(msg.runId);
      }
    })();

    this.pendingCancels.set(msg.runId, {
      taskId: tracked?.taskId,
      localPath: tracked?.localPath,
      branchName: tracked?.branchName,
      promise: cancelTask,
    });
    await cancelTask;
  }

  private async handleGitSync(
    msg: Extract<ServerToRunnerMessage, { type: "git.sync" }>,
  ): Promise<void> {
    try {
      const res = await syncBranch({
        localPath: msg.localPath,
        branchName: msg.branchName,
        baseBranch: msg.baseBranch,
        gitRemote: msg.gitRemote,
        action: msg.action,
        targetCommitSha: msg.targetCommitSha,
        protectedBranches: this.config.gitSync.protectedBranches,
      });
      this.sendWs({
        type: "git.sync_result",
        requestId: msg.requestId,
        projectId: msg.projectId,
        taskId: msg.taskId,
        ok: res.ok,
        ...(res.headCommitSha ? { headCommitSha: res.headCommitSha } : {}),
        ...(res.conflictingFiles
          ? { conflictingFiles: res.conflictingFiles }
          : {}),
        ...(res.dirtyFiles ? { dirtyFiles: res.dirtyFiles } : {}),
        ...(res.error ? { error: res.error } : {}),
      });
    } catch (err) {
      this.sendWs({
        type: "git.sync_result",
        requestId: msg.requestId,
        projectId: msg.projectId,
        taskId: msg.taskId,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async handleGitMerge(
    msg: Extract<ServerToRunnerMessage, { type: "git.merge" }>,
  ): Promise<void> {
    try {
      const res = await mergeBranches({
        localPath: msg.localPath,
        targetBranch: msg.targetBranch,
        sourceBranches: msg.sourceBranches,
        protectedBranches: this.config.gitSync.protectedBranches,
      });
      this.sendWs({
        type: "git.merge_result",
        requestId: msg.requestId,
        projectId: msg.projectId,
        taskId: msg.taskId,
        ok: res.ok,
        ...(res.headCommitSha ? { headCommitSha: res.headCommitSha } : {}),
        ...(res.conflictingFiles
          ? { conflictingFiles: res.conflictingFiles }
          : {}),
        ...(res.error ? { error: res.error } : {}),
      });
    } catch (err) {
      this.sendWs({
        type: "git.merge_result",
        requestId: msg.requestId,
        projectId: msg.projectId,
        taskId: msg.taskId,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private handleMcpResult(
    msg: Extract<ServerToRunnerMessage, { type: "mcp.result" }>,
  ): void {
    const pending = this.pendingMcpRequests.get(msg.requestId);
    if (!pending) {
      return;
    }
    this.pendingMcpRequests.delete(msg.requestId);
    clearTimeout(pending.timer);

    if (msg.ok) {
      this.trackLeaseSideEffects(
        pending.runId,
        pending.toolName,
        pending.args,
        msg.result,
      );
      if (
        pending.toolName === "studio_complete_task" ||
        pending.toolName === "studio_fail_task"
      ) {
        const tracked = this.runs.get(pending.runId);
        if (tracked) {
          tracked.terminal = true;
          queueMicrotask(() => {
            void this.cleanupWarmTerminalRun(tracked);
          });
        }
        this.heldLeasesByRun.delete(pending.runId);
      } else if (pending.toolName === "studio_reply_message") {
        const tracked = this.runs.get(pending.runId);
        if (tracked && tracked.runKind === "consultation") {
          tracked.terminal = true;
          this.heldLeasesByRun.delete(pending.runId);
          this.bridge.revokeRun(pending.runId);
          queueMicrotask(() => {
            void this.cleanupWarmTerminalRun(tracked);
          });
        }
      }
      pending.resolve({
        ok: true,
        status: 200,
        result: msg.result,
      });
      return;
    }

    const code = msg.error?.code;
    pending.resolve({
      ok: false,
      status: typeof code === "number" && code >= 400 && code < 600 ? code : 400,
      error: msg.error ?? {
        code: 500,
        message: "MCP call failed on server",
      },
    });
  }

  private async handleLockGranted(
    msg: Extract<ServerToRunnerMessage, { type: "lock.granted" }>,
  ): Promise<void> {
    const tracked = this.runs.get(msg.runId);
    if (!tracked || tracked.cancelled || tracked.terminal || this.stopped) {
      return;
    }

    if (tracked.startingPromise) {
      await tracked.startingPromise;
      if (
        this.stopped ||
        tracked.cancelled ||
        tracked.terminal ||
        this.runs.get(msg.runId) !== tracked
      ) {
        return;
      }
    }

    let leaseMap = this.heldLeasesByRun.get(msg.runId);
    if (!leaseMap) {
      leaseMap = new Map();
      this.heldLeasesByRun.set(msg.runId, leaseMap);
    }
    leaseMap.set(msg.leaseToken, msg.lockKey);

    const wakeupMd = [
      `[STUDIO_LOCK_GRANTED] Resource lock '${msg.lockKey}' has been granted.`,
      `leaseToken: ${msg.leaseToken}`,
      `leaseExpiresAt: ${msg.leaseExpiresAt}`,
      ...(msg.ticketId ? [`ticketId: ${msg.ticketId}`] : []),
    ].join("\n");

    try {
      const inspection = await this.getAdapter().inspectRun({
        runId: msg.runId,
      });
      if (inspection.found) {
        const res = await this.getAdapter().sendMessage(
          msg.runId,
          {
            mode: "queue",
            messageMd: wakeupMd,
            externalSessionId: tracked.externalSessionId,
            payload: {
              kind: "lock_granted",
              lockKey: msg.lockKey,
              leaseToken: msg.leaseToken,
              leaseExpiresAt: msg.leaseExpiresAt,
              ticketId: msg.ticketId,
            },
          },
          (ev) => {
            this.handleAdapterStreamEvent(tracked, ev);
          },
        );
        if (res.externalSessionId) {
          tracked.externalSessionId = res.externalSessionId;
        }
        if (res.delivery !== "queued" && !tracked.cancelled) {
          tracked.activeTurn = true;
          tracked.pendingQueuedStart = false;
          this.sendWs({
            type: "run.started",
            runId: msg.runId,
            pid: res.pid ?? null,
            externalSessionId: tracked.externalSessionId ?? null,
            branchName: tracked.branchName ?? null,
            baseCommitSha: tracked.baseCommitSha ?? null,
            worktreePath: tracked.worktreePath ?? null,
            ts: Date.now(),
          });
        }
      }
    } catch (err) {
      if (!tracked.cancelled && !this.stopped) {
        this.sendWs({
          type: "run.failed",
          runId: msg.runId,
          reason: err instanceof Error ? err.message : String(err),
          exitCode: null,
          ts: Date.now(),
        });
      }
    }
  }

  private handleLockRevoked(
    msg: Extract<ServerToRunnerMessage, { type: "lock.revoked" }>,
  ): void {
    const leaseMap = this.heldLeasesByRun.get(msg.runId);
    if (!leaseMap) {
      return;
    }
    for (const [leaseToken, lockKey] of leaseMap.entries()) {
      if (lockKey === msg.lockKey) {
        leaseMap.delete(leaseToken);
      }
    }
    if (leaseMap.size === 0) {
      this.heldLeasesByRun.delete(msg.runId);
    }
  }

  private trackLeaseSideEffects(
    runId: string,
    toolName: McpToolName,
    args: unknown,
    result: unknown,
  ): void {
    if (
      toolName === "studio_acquire_lock" &&
      isPlainRecord(result) &&
      result.status === "acquired" &&
      typeof result.leaseToken === "string" &&
      typeof result.lockKey === "string"
    ) {
      const tracked = this.runs.get(runId);
      if (!tracked || tracked.cancelled || tracked.terminal) {
        return;
      }
      let leaseMap = this.heldLeasesByRun.get(runId);
      if (!leaseMap) {
        leaseMap = new Map();
        this.heldLeasesByRun.set(runId, leaseMap);
      }
      leaseMap.set(result.leaseToken, result.lockKey);
      return;
    }

    if (
      toolName === "studio_release_lock" &&
      isPlainRecord(args) &&
      typeof args.leaseToken === "string"
    ) {
      const leaseMap = this.heldLeasesByRun.get(runId);
      if (leaseMap) {
        leaseMap.delete(args.leaseToken);
        if (leaseMap.size === 0) {
          this.heldLeasesByRun.delete(runId);
        }
      }
    }
  }

  private forwardMcpInvoke(
    input: ForwardMcpInvokeInput,
  ): Promise<ForwardMcpInvokeResult> {
    if (!this.isConnected()) {
      return Promise.resolve({
        ok: false,
        status: 503,
        error: {
          code: "RUNNER_DISCONNECTED",
          message: "Runner is not connected to server WebSocket",
        },
      });
    }

    const requestId = crypto.randomUUID();
    return new Promise<ForwardMcpInvokeResult>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingMcpRequests.delete(requestId);
        resolve({
          ok: false,
          status: 504,
          error: {
            code: "MCP_INVOKE_TIMEOUT",
            message: `Timed out waiting for mcp.result (${input.toolName}) after ${this.mcpTimeoutMs}ms`,
          },
        });
      }, this.mcpTimeoutMs);
      timer.unref();

      this.pendingMcpRequests.set(requestId, {
        runId: input.runId,
        toolName: input.toolName,
        args: input.args,
        timer,
        resolve,
      });

      const sent = this.sendWs({
        type: "mcp.invoke",
        requestId,
        runId: input.runId,
        taskToken: input.taskToken,
        toolName: input.toolName,
        args: input.args,
      });

      if (!sent) {
        this.pendingMcpRequests.delete(requestId);
        clearTimeout(timer);
        resolve({
          ok: false,
          status: 503,
          error: {
            code: "RUNNER_DISCONNECTED",
            message: "Failed to transmit mcp.invoke over WebSocket",
          },
        });
      }
    });
  }

  private handleAdapterStreamEvent(
    tracked: TrackedRun,
    ev: AgentStreamEvent,
  ): void {
    if (tracked.cancelled || this.stopped) {
      return;
    }

    if (ev.externalSessionId) {
      tracked.externalSessionId = ev.externalSessionId;
    }

    if (tracked.pendingQueuedStart) {
      tracked.pendingQueuedStart = false;
      void this.emitQueuedTurnStarted(tracked);
    }

    this.sendWs({
      type: "transcript.delta",
      runId: tracked.runId,
      seq: tracked.seq++,
      eventKind: ev.eventKind,
      ...(ev.text !== undefined ? { text: ev.text } : {}),
      ...(ev.toolName !== undefined ? { toolName: ev.toolName } : {}),
      ...(ev.toolCallId !== undefined ? { toolCallId: ev.toolCallId } : {}),
      ...(ev.payload !== undefined ? { payload: ev.payload } : {}),
      ...(ev.externalSessionId !== undefined
        ? { externalSessionId: ev.externalSessionId }
        : tracked.externalSessionId
          ? { externalSessionId: tracked.externalSessionId }
          : {}),
      ts: ev.ts,
    });

    if (ev.eventKind === "turn_done" && tracked.terminal) {
      queueMicrotask(() => {
        void this.cleanupWarmTerminalRun(tracked);
      });
    }
  }

  private async cleanupWarmTerminalRun(tracked: TrackedRun): Promise<void> {
    if (this.stopped || tracked.cancelled || !tracked.terminal) {
      return;
    }
    const inspect = await this.getAdapter().inspectRun({
      runId: tracked.runId,
    });
    if (!inspect.found || !inspect.warmAlive || inspect.busyInTurn) {
      return;
    }
    try {
      await this.getAdapter().stopRun({
        runId: tracked.runId,
        reason: "Run completed terminally",
      });
    } catch {
      // 忽略终态暖进程清理异常
    }
    try {
      await this.getAdapter().cleanupWorkspace({
        runId: tracked.runId,
        artifactsRoot: this.config.artifactsRoot,
      });
    } catch {
      // 忽略终态沙箱清理异常
    }
    this.heldLeasesByRun.delete(tracked.runId);
    this.bridge.unregisterRun(tracked.runId);
    this.runs.delete(tracked.runId);
  }

  private async emitQueuedTurnStarted(tracked: TrackedRun): Promise<void> {
    if (tracked.cancelled || tracked.terminal || this.stopped) {
      return;
    }
    const deadline = Date.now() + 2_000;
    while (Date.now() < deadline) {
      if (tracked.cancelled || tracked.terminal || this.stopped) {
        return;
      }
      const inspect = await this.getAdapter().inspectRun({
        runId: tracked.runId,
      });
      if (inspect.pid && inspect.processAlive) {
        tracked.activeTurn = true;
        this.sendWs({
          type: "run.started",
          runId: tracked.runId,
          pid: inspect.pid,
          externalSessionId:
            inspect.externalSessionId ?? tracked.externalSessionId ?? null,
          branchName: tracked.branchName ?? null,
          baseCommitSha: tracked.baseCommitSha ?? null,
          worktreePath: tracked.worktreePath ?? null,
          ts: Date.now(),
        });
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  private handleAdapterStderr(runId: string, line: string): void {
    const tracked = this.runs.get(runId);
    if (
      tracked &&
      tracked.pendingQueuedStart &&
      line.startsWith("Failed to drain queued message:")
    ) {
      tracked.pendingQueuedStart = false;
      tracked.terminal = true;
      this.heldLeasesByRun.delete(runId);
      this.bridge.unregisterRun(runId);
      this.runs.delete(runId);
      void this.getAdapter()
        .cleanupWorkspace({
          runId,
          artifactsRoot: this.config.artifactsRoot,
        })
        .catch(() => {});
      if (!tracked.cancelled && !this.stopped) {
        this.sendWs({
          type: "run.failed",
          runId,
          reason: line,
          exitCode: null,
          ts: Date.now(),
        });
      }
    }

    try {
      this.onStderr?.(runId, line);
    } catch {
      // 忽略诊断回调异常
    }
  }

  private async handleAdapterRunExit(
    tracked: TrackedRun,
    ev: RunExitEvent,
  ): Promise<void> {
    if (!tracked.startedSent) {
      tracked.pendingExit = ev;
      return;
    }

    if (
      this.stopped ||
      tracked.cancelled ||
      ev.reason === "stopped" ||
      ev.reason === "interrupted"
    ) {
      return;
    }

    if (ev.externalSessionId) {
      tracked.externalSessionId = ev.externalSessionId;
    }

    const inspection = await this.getAdapter().inspectRun({
      runId: tracked.runId,
    });
    if (
      inspection.queuedMessages > 0 &&
      (ev.exitCode === 0 || ev.reason === "warm_idle_timeout")
    ) {
      tracked.pendingQueuedStart = true;
      if (!tracked.queuedStartPoller) {
        tracked.queuedStartPoller = true;
        void this.emitQueuedTurnStarted(tracked).finally(() => {
          tracked.queuedStartPoller = false;
        });
      }
      return;
    }

    tracked.activeTurn = false;

    const effectiveExitCode =
      ev.reason === "warm_idle_timeout" ? 0 : ev.exitCode;

    if (effectiveExitCode === null) {
      tracked.terminal = true;
      this.heldLeasesByRun.delete(tracked.runId);
      this.bridge.unregisterRun(tracked.runId);
      this.runs.delete(tracked.runId);
      await this.getAdapter()
        .cleanupWorkspace({
          runId: tracked.runId,
          artifactsRoot: this.config.artifactsRoot,
        })
        .catch(() => {});
      this.sendWs({
        type: "run.failed",
        runId: tracked.runId,
        reason: ev.reason ?? "Child process exited without exit code",
        exitCode: null,
        ts: ev.ts,
      });
      return;
    }

    let headCommitSha: string | null = null;
    if (effectiveExitCode === 0) {
      const repoDir = tracked.worktreePath ?? tracked.localPath;
      if (fs.existsSync(path.join(repoDir, ".git"))) {
        try {
          const headRes = await runGit(repoDir, ["rev-parse", "HEAD"], {
            throwOnError: false,
          });
          if (headRes.exitCode === 0) {
            headCommitSha = headRes.stdout.trim() || null;
          }
        } catch {
          // 忽略非 Git 或空仓库 rev-parse 异常
        }
      }
    }

    this.sendWs({
      type: "run.exited",
      runId: tracked.runId,
      exitCode: effectiveExitCode,
      headCommitSha,
      externalSessionId: tracked.externalSessionId ?? null,
      ts: ev.ts,
    });

    if (effectiveExitCode !== 0 || tracked.terminal) {
      tracked.terminal = true;
      this.heldLeasesByRun.delete(tracked.runId);
      this.bridge.unregisterRun(tracked.runId);
      this.runs.delete(tracked.runId);
      await this.getAdapter()
        .cleanupWorkspace({
          runId: tracked.runId,
          artifactsRoot: this.config.artifactsRoot,
        })
        .catch(() => {});
    }
  }

  private settlePendingMcpOnDisconnect(message: string): void {
    for (const [requestId, pending] of this.pendingMcpRequests) {
      clearTimeout(pending.timer);
      this.pendingMcpRequests.delete(requestId);
      pending.resolve({
        ok: false,
        status: 503,
        error: {
          code: "RUNNER_DISCONNECTED",
          message,
        },
      });
    }
  }

  private resolveRegisterWaiters(): void {
    const waiters = this.registerWaiters;
    this.registerWaiters = [];
    for (const waiter of waiters) {
      clearTimeout(waiter.timer);
      waiter.resolve();
    }
  }

  private rejectRegisterWaiters(err: Error): void {
    const waiters = this.registerWaiters;
    this.registerWaiters = [];
    for (const waiter of waiters) {
      clearTimeout(waiter.timer);
      waiter.reject(err);
    }
  }

  private reportError(err: Error): void {
    try {
      this.onError?.(err);
    } catch {
      // 避免用户错误回调引发二次崩溃
    }
  }
}
