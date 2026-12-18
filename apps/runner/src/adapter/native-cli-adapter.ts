import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import type { SkillSyncItem } from "@gamestudio/protocol";
import type { CliTemplate } from "../config.js";
import { removeRunSandbox } from "../sandbox/cleanup.js";
import { prepareRunSandbox, type PreparedRunSandbox } from "../sandbox/run-sandbox.js";
import { createTemplateDriver, type CliTemplateConfig } from "./drivers/antigravity.js";
import {
  createDefaultDriverRegistry,
  resolveExecutablePath,
  type DriverRegistry,
} from "./drivers/index.js";
import { isProcessAlive, killProcessTree } from "./process-tree.js";
import type {
  AdapterRunState,
  AgentStreamEvent,
  CleanupWorkspaceRequest,
  CliDriver,
  CliInvocation,
  DriverParseState,
  ExecutionAdapter,
  InspectRunRequest,
  InspectRunResult,
  InstalledAgentInfo,
  ResumeRunRequest,
  RunExitEvent,
  SendRunMessageRequest,
  SendRunMessageResult,
  StartRunRequest,
  StartRunResult,
  StopRunRequest,
  StopRunResult,
} from "./types.js";

const DEFAULT_BRIDGE_URL = "http://127.0.0.1:3910";
const DEFAULT_WARM_IDLE_TTL_MS = 300_000;
const DEFAULT_KILL_GRACE_MS = 3_000;
const DEFAULT_MAX_FINISHED_RUN_RECORDS = 128;
const MAX_STDERR_TAIL_LINES = 50;

const FORBIDDEN_ENV_KEYS = new Set([
  "STUDIO_TASK_TOKEN",
  "TASK_TOKEN",
  "taskToken",
]);

export interface NativeCliAdapterOptions {
  artifactsRoot?: string;
  cacheRoot?: string;
  bridgeUrl?: string;
  mcpCommand?: string;
  mcpArgs?: string[];
  cliPaths?: Record<string, string>;
  cliTemplates?: Record<string, CliTemplate | CliTemplateConfig>;
  warmIdleTtlMs?: number;
  killGraceMs?: number;
  maxFinishedRunRecords?: number;
  registry?: DriverRegistry;
  onStderr?: (runId: string, line: string) => void;
  onRunExit?: (ev: RunExitEvent) => void;
}

interface QueuedTurnMessage {
  messageMd: string;
  messageId?: string;
  model?: string | null;
  effort?: string | null;
  systemPrompt?: string;
}

interface ActiveRunRecord {
  runId: string;
  agentId: string;
  driver: CliDriver;
  localPath: string;
  worktreePath?: string;
  workingDir: string;
  briefMd: string;
  skills: SkillSyncItem[];
  artifactsRoot: string;
  cacheRoot?: string;
  bridgeUrl: string;
  mcpCommand?: string;
  mcpArgs?: string[];
  sandbox: PreparedRunSandbox;
  model?: string | null;
  effort?: string | null;
  systemPrompt?: string;
  extraEnv?: Record<string, string>;
  externalSessionId: string | null;
  state: AdapterRunState;
  child: ChildProcess | null;
  pid: number | null;
  childExited: boolean;
  exitCode: number | null;
  signal: string | null;
  bidirectional: boolean;
  busyInTurn: boolean;
  warmClosing: boolean;
  stopping: boolean;
  interrupting: boolean;
  suppressCrash: boolean;
  warmIdleTimer: NodeJS.Timeout | null;
  warmFallbackTimer: NodeJS.Timeout | null;
  queuedMessages: QueuedTurnMessage[];
  parseState: DriverParseState;
  stderrTail: string[];
  onEvent: (ev: AgentStreamEvent) => void;
  onExit?: (ev: RunExitEvent) => void;
  closePromise: Promise<void> | null;
  finishedAt: number | null;
}

function createLineProcessor(onLine: (line: string) => void): {
  push: (chunk: Buffer) => void;
  flush: () => void;
} {
  const decoder = new StringDecoder("utf8");
  let remainder = "";

  return {
    push(chunk: Buffer) {
      remainder += decoder.write(chunk);
      let nlIdx = remainder.indexOf("\n");
      while (nlIdx !== -1) {
        const line = remainder.slice(0, nlIdx).replace(/\r$/, "");
        remainder = remainder.slice(nlIdx + 1);
        if (line.length > 0) {
          onLine(line);
        }
        nlIdx = remainder.indexOf("\n");
      }
    },
    flush() {
      remainder += decoder.end();
      const tail = remainder.replace(/\r$/, "");
      remainder = "";
      if (tail.length > 0) {
        onLine(tail);
      }
    },
  };
}

function sanitizeChildEnv(
  baseEnv: NodeJS.ProcessEnv,
  injected: {
    runId: string;
    bridgeUrl: string;
    skillsDir: string;
    briefPath: string;
  },
  extraSources: Array<Record<string, string> | undefined>,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...baseEnv };
  for (const key of FORBIDDEN_ENV_KEYS) {
    delete env[key];
  }

  for (const source of extraSources) {
    if (!source) {
      continue;
    }
    for (const [key, val] of Object.entries(source)) {
      if (!FORBIDDEN_ENV_KEYS.has(key)) {
        env[key] = val;
      }
    }
  }

  // 严格仅注入最小权限变量，严禁将 taskToken 放入子进程环境
  env.STUDIO_RUN_ID = injected.runId;
  env.STUDIO_BRIDGE_URL = injected.bridgeUrl;
  env.STUDIO_SKILLS_DIR = injected.skillsDir;
  env.STUDIO_BRIEF_PATH = injected.briefPath;
  return env;
}

function writeStdinPayload(child: ChildProcess, payload: string): void {
  if (!child.stdin || child.stdin.destroyed || !child.stdin.writable) {
    throw new Error("Child process stdin is not writable");
  }
  child.stdin.write(payload, "utf8");
}

/**
 * 原生多 CLI 执行适配器（借鉴 MIT stablyai/orca 驱动机制）：
 * - 严格 shell: false 启动受控子进程，沙箱建于目标仓库外；
 * - 支持双向 JSONL 流 5 分钟空闲热常驻（<200ms 续聊）与到期优雅退出；
 * - 支持 queue 排队与 interrupt 进程树强杀后同会话秒级转向。
 */
export class NativeCliAdapter implements ExecutionAdapter {
  private readonly artifactsRoot: string;
  private readonly cacheRoot?: string;
  private readonly bridgeUrl: string;
  private readonly mcpCommand?: string;
  private readonly mcpArgs?: string[];
  private readonly cliPaths: Record<string, string>;
  private readonly cliTemplates: Record<string, CliTemplate | CliTemplateConfig>;
  private readonly warmIdleTtlMs: number;
  private readonly killGraceMs: number;
  private readonly maxFinishedRunRecords: number;
  private readonly registry: DriverRegistry;
  private readonly onStderr?: (runId: string, line: string) => void;
  private readonly onRunExit?: (ev: RunExitEvent) => void;

  private readonly runs = new Map<string, ActiveRunRecord>();

  constructor(options: NativeCliAdapterOptions = {}) {
    this.artifactsRoot = path.resolve(
      options.artifactsRoot ??
        path.join(os.homedir(), ".gamestudio-runner", "artifacts"),
    );
    this.cacheRoot = options.cacheRoot
      ? path.resolve(options.cacheRoot)
      : undefined;
    this.bridgeUrl = (options.bridgeUrl?.trim() || DEFAULT_BRIDGE_URL).replace(
      /\/+$/,
      "",
    );
    this.mcpCommand = options.mcpCommand;
    this.mcpArgs = options.mcpArgs ? [...options.mcpArgs] : undefined;
    this.cliPaths = { ...(options.cliPaths ?? {}) };
    this.cliTemplates = { ...(options.cliTemplates ?? {}) };
    this.warmIdleTtlMs = options.warmIdleTtlMs ?? DEFAULT_WARM_IDLE_TTL_MS;
    this.killGraceMs = options.killGraceMs ?? DEFAULT_KILL_GRACE_MS;
    this.maxFinishedRunRecords = Math.max(
      1,
      options.maxFinishedRunRecords ?? DEFAULT_MAX_FINISHED_RUN_RECORDS,
    );
    this.registry = options.registry ?? createDefaultDriverRegistry();
    this.onStderr = options.onStderr;
    this.onRunExit = options.onRunExit;
  }

  async discoverAgents(): Promise<InstalledAgentInfo[]> {
    return this.registry.discoverAgents(this.cliPaths, this.cliTemplates);
  }

  async startRun(
    req: StartRunRequest,
    onEvent: (ev: AgentStreamEvent) => void,
  ): Promise<StartRunResult> {
    const existing = this.runs.get(req.runId);
    if (existing) {
      if (existing.warmClosing) {
        await this.ensurePreviousChildClosed(existing);
      } else if (
        existing.child &&
        !existing.childExited &&
        existing.pid &&
        isProcessAlive(existing.pid)
      ) {
        throw new Error(`Run '${req.runId}' is already running`);
      }
      this.clearWarmTimers(existing);
    }

    const driver = this.resolveDriver(req.agentId);
    const artifactsRoot = path.resolve(req.artifactsRoot ?? this.artifactsRoot);
    const cacheRoot = req.cacheRoot
      ? path.resolve(req.cacheRoot)
      : this.cacheRoot;
    const bridgeUrl = (req.bridgeUrl?.trim() || this.bridgeUrl).replace(
      /\/+$/,
      "",
    );
    const workingDir = path.resolve(req.worktreePath ?? req.localPath);

    const sandbox = prepareRunSandbox({
      runId: req.runId,
      artifactsRoot,
      cacheRoot,
      repoPath: req.localPath,
      briefMd: req.briefMd,
      skills: req.skills,
      bridgeUrl,
      mcpCommand: req.mcpCommand ?? this.mcpCommand,
      mcpArgs: req.mcpArgs ?? this.mcpArgs,
    });

    const record: ActiveRunRecord = {
      runId: req.runId,
      agentId: req.agentId,
      driver,
      localPath: path.resolve(req.localPath),
      worktreePath: req.worktreePath ? path.resolve(req.worktreePath) : undefined,
      workingDir,
      briefMd: req.briefMd,
      skills: [...req.skills],
      artifactsRoot,
      cacheRoot,
      bridgeUrl,
      mcpCommand: req.mcpCommand ?? this.mcpCommand,
      mcpArgs: req.mcpArgs ?? this.mcpArgs,
      sandbox,
      model: req.model,
      effort: req.effort,
      systemPrompt: req.systemPrompt,
      extraEnv: req.extraEnv ? { ...req.extraEnv } : undefined,
      externalSessionId: req.externalSessionId ?? null,
      state: "starting",
      child: null,
      pid: null,
      childExited: false,
      exitCode: null,
      signal: null,
      bidirectional: false,
      busyInTurn: true,
      warmClosing: false,
      stopping: false,
      interrupting: false,
      suppressCrash: false,
      warmIdleTimer: null,
      warmFallbackTimer: null,
      queuedMessages: [],
      parseState: {
        externalSessionId: req.externalSessionId ?? undefined,
      },
      stderrTail: [],
      onEvent,
      onExit: req.onExit,
      closePromise: null,
      finishedAt: null,
    };

    this.runs.set(req.runId, record);

    const invocation = driver.buildInvocation({
      runId: req.runId,
      prompt: req.briefMd,
      cwd: workingDir,
      sandboxDir: sandbox.sandboxDir,
      briefPath: sandbox.briefPath,
      skillsDir: sandbox.skillsDir,
      mcpConfigPath: sandbox.mcpConfigPath,
      bridgeUrl,
      model: req.model,
      effort: req.effort,
      systemPrompt: req.systemPrompt,
      externalSessionId: req.externalSessionId ?? null,
      isResume: Boolean(req.externalSessionId),
      preferBidirectional: driver.supportsBidirectionalStream,
    });

    await this.spawnProcess(record, invocation);

    return {
      runId: record.runId,
      pid: record.pid,
      externalSessionId: record.externalSessionId,
      sandboxDir: sandbox.sandboxDir,
      briefPath: sandbox.briefPath,
      skillsDir: sandbox.skillsDir,
      mcpConfigPath: sandbox.mcpConfigPath,
      warmReused: false,
    };
  }

  async resumeRun(
    req: ResumeRunRequest,
    onEvent: (ev: AgentStreamEvent) => void,
  ): Promise<StartRunResult> {
    let record = this.runs.get(req.runId);

    if (!record) {
      if (!req.agentId || !req.localPath) {
        throw new Error(
          `Cannot resume unknown run '${req.runId}' without agentId and localPath`,
        );
      }
      return this.startRun(
        {
          runId: req.runId,
          agentId: req.agentId,
          localPath: req.localPath,
          worktreePath: req.worktreePath,
          briefMd: req.messageMd,
          skills: req.skills ?? [],
          model: req.model,
          effort: req.effort,
          systemPrompt: req.systemPrompt,
          externalSessionId: req.externalSessionId,
          artifactsRoot: req.artifactsRoot,
          cacheRoot: req.cacheRoot,
          bridgeUrl: req.bridgeUrl,
          mcpCommand: req.mcpCommand,
          mcpArgs: req.mcpArgs,
          extraEnv: req.extraEnv,
          onExit: req.onExit,
        },
        onEvent,
      );
    }

    // 热常驻路径：双向流子进程存活时直接向 stdin 写入新回合，实现 <200ms 续聊
    if (
      this.isWarmChildUsable(record) &&
      !record.busyInTurn &&
      record.driver.formatStdinTurn
    ) {
      this.clearWarmTimers(record);
      record.onEvent = onEvent;
      if (req.onExit) {
        record.onExit = req.onExit;
      }
      if (req.externalSessionId) {
        record.externalSessionId = req.externalSessionId;
        record.parseState.externalSessionId = req.externalSessionId;
      }
      if (req.model !== undefined) {
        record.model = req.model;
      }
      if (req.effort !== undefined) {
        record.effort = req.effort;
      }
      if (req.systemPrompt !== undefined) {
        record.systemPrompt = req.systemPrompt;
      }
      if (req.worktreePath) {
        record.worktreePath = path.resolve(req.worktreePath);
        record.workingDir = record.worktreePath;
      }
      this.dispatchWarmStdinTurn(record, req.messageMd);
      return {
        runId: record.runId,
        pid: record.pid,
        externalSessionId: record.externalSessionId,
        sandboxDir: record.sandbox.sandboxDir,
        briefPath: record.sandbox.briefPath,
        skillsDir: record.sandbox.skillsDir,
        mcpConfigPath: record.sandbox.mcpConfigPath,
        warmReused: true,
      };
    }

    // 冷重启路径：若上一个进程（例如 warmClosing 退场中）仍在关闭，先等待并在超时后强杀，再重置状态与定时器
    await this.ensurePreviousChildClosed(record);

    this.clearWarmTimers(record);
    record.onEvent = onEvent;
    if (req.onExit) {
      record.onExit = req.onExit;
    }
    if (req.externalSessionId) {
      record.externalSessionId = req.externalSessionId;
      record.parseState.externalSessionId = req.externalSessionId;
    }
    if (req.model !== undefined) {
      record.model = req.model;
    }
    if (req.effort !== undefined) {
      record.effort = req.effort;
    }
    if (req.systemPrompt !== undefined) {
      record.systemPrompt = req.systemPrompt;
    }
    if (req.worktreePath) {
      record.worktreePath = path.resolve(req.worktreePath);
      record.workingDir = record.worktreePath;
    }

    // 若热进程仍在忙或处于冷启动态，确保沙箱仍存在并按 externalSessionId 冷重启
    if (!fs.existsSync(record.sandbox.sandboxDir)) {
      record.sandbox = prepareRunSandbox({
        runId: record.runId,
        artifactsRoot: record.artifactsRoot,
        cacheRoot: record.cacheRoot,
        repoPath: record.localPath,
        briefMd: req.briefMd ?? record.briefMd,
        skills: req.skills ?? record.skills,
        bridgeUrl: record.bridgeUrl,
        mcpCommand: record.mcpCommand,
        mcpArgs: record.mcpArgs,
      });
    }

    const effectiveSessionId =
      req.externalSessionId ?? record.externalSessionId ?? null;
    record.parseState = {
      externalSessionId: effectiveSessionId ?? undefined,
      seenSessionInit: false,
      seenTextDelta: false,
      emittedTurnDone: false,
    };
    record.warmClosing = false;
    record.stopping = false;
    record.interrupting = false;
    record.suppressCrash = false;
    record.busyInTurn = true;
    record.state = "starting";

    const invocation = record.driver.buildInvocation({
      runId: record.runId,
      prompt: req.messageMd,
      cwd: record.workingDir,
      sandboxDir: record.sandbox.sandboxDir,
      briefPath: record.sandbox.briefPath,
      skillsDir: record.sandbox.skillsDir,
      mcpConfigPath: record.sandbox.mcpConfigPath,
      bridgeUrl: record.bridgeUrl,
      model: record.model,
      effort: record.effort,
      systemPrompt: record.systemPrompt,
      externalSessionId: effectiveSessionId,
      isResume: Boolean(effectiveSessionId),
      preferBidirectional: record.driver.supportsBidirectionalStream,
    });

    await this.spawnProcess(record, invocation);

    return {
      runId: record.runId,
      pid: record.pid,
      externalSessionId: record.externalSessionId,
      sandboxDir: record.sandbox.sandboxDir,
      briefPath: record.sandbox.briefPath,
      skillsDir: record.sandbox.skillsDir,
      mcpConfigPath: record.sandbox.mcpConfigPath,
      warmReused: false,
    };
  }

  async sendMessage(
    runId: string,
    msg: SendRunMessageRequest,
    onEvent?: (ev: AgentStreamEvent) => void,
  ): Promise<SendRunMessageResult> {
    const record = this.runs.get(runId);
    if (!record) {
      throw new Error(`Run '${runId}' is not registered in NativeCliAdapter`);
    }

    if (onEvent) {
      record.onEvent = onEvent;
    }
    if (msg.externalSessionId && !record.externalSessionId) {
      record.externalSessionId = msg.externalSessionId;
      record.parseState.externalSessionId = msg.externalSessionId;
    }

    if (msg.mode === "queue") {
      if (record.busyInTurn) {
        record.queuedMessages.push({
          messageMd: msg.messageMd,
          messageId: msg.messageId,
          model: msg.model,
          effort: msg.effort,
          systemPrompt: msg.systemPrompt,
        });
        return {
          runId,
          delivery: "queued",
          pid: record.pid,
          externalSessionId: record.externalSessionId,
          queuedCount: record.queuedMessages.length,
        };
      }

      const resumed = await this.resumeRun(
        {
          runId,
          messageMd: msg.messageMd,
          externalSessionId: msg.externalSessionId ?? record.externalSessionId,
          model: msg.model,
          effort: msg.effort,
          systemPrompt: msg.systemPrompt,
        },
        record.onEvent,
      );
      return {
        runId,
        delivery: resumed.warmReused ? "warm_stdin" : "cold_resumed",
        pid: resumed.pid,
        externalSessionId: resumed.externalSessionId,
        queuedCount: record.queuedMessages.length,
      };
    }

    // mode === "interrupt": 抑制误报崩溃，硬杀当前进程树后以同一 externalSessionId 立即重启新指令
    this.clearWarmTimers(record);
    record.queuedMessages = [];
    record.interrupting = true;
    record.suppressCrash = true;

    const oldPid = record.pid;
    if (oldPid && !record.childExited && isProcessAlive(oldPid)) {
      await killProcessTree(oldPid, this.killGraceMs);
    }
    if (record.closePromise) {
      await Promise.race([
        record.closePromise,
        new Promise<void>((resolve) => setTimeout(resolve, 500)),
      ]);
    }

    const preservedSessionId =
      msg.externalSessionId ?? record.externalSessionId;
    record.interrupting = false;
    record.suppressCrash = false;
    record.busyInTurn = false;
    record.warmClosing = false;

    const resumed = await this.resumeRun(
      {
        runId,
        messageMd: msg.messageMd,
        externalSessionId: preservedSessionId,
        model: msg.model,
        effort: msg.effort,
        systemPrompt: msg.systemPrompt,
      },
      record.onEvent,
    );

    return {
      runId,
      delivery: "interrupted_resumed",
      pid: resumed.pid,
      externalSessionId: resumed.externalSessionId ?? preservedSessionId,
      queuedCount: 0,
    };
  }

  async stopRun(req: StopRunRequest): Promise<StopRunResult> {
    const record = this.runs.get(req.runId);
    if (!record) {
      return {
        runId: req.runId,
        stopped: false,
        wasRunning: false,
      };
    }

    const previousState = record.state;
    this.clearWarmTimers(record);
    record.queuedMessages = [];
    record.stopping = true;
    record.suppressCrash = true;
    record.state = "stopping";

    const pid = record.pid;
    const wasRunning = Boolean(
      pid && !record.childExited && isProcessAlive(pid),
    );

    if (pid && !record.childExited) {
      await killProcessTree(pid, req.graceMs ?? this.killGraceMs);
    }
    if (record.closePromise) {
      await Promise.race([
        record.closePromise,
        new Promise<void>((resolve) => setTimeout(resolve, 500)),
      ]);
    }

    if (
      wasRunning ||
      previousState === "starting" ||
      previousState === "running" ||
      previousState === "warm_idle" ||
      previousState === "stopping"
    ) {
      record.state = "cancelled";
    } else {
      record.state = previousState;
    }
    record.busyInTurn = false;
    record.child = null;
    record.childExited = true;

    return {
      runId: req.runId,
      stopped: true,
      wasRunning,
      pid,
      externalSessionId: record.externalSessionId,
    };
  }

  async inspectRun(req: InspectRunRequest): Promise<InspectRunResult> {
    const record = this.runs.get(req.runId);
    if (!record) {
      return {
        runId: req.runId,
        found: false,
        state: "unknown",
        processAlive: false,
        warmAlive: false,
        busyInTurn: false,
        queuedMessages: 0,
      };
    }

    const processAlive = Boolean(
      record.pid && !record.childExited && isProcessAlive(record.pid),
    );
    return {
      runId: record.runId,
      found: true,
      state: record.state,
      pid: record.pid,
      processAlive,
      warmAlive: this.isWarmChildUsable(record) && processAlive,
      busyInTurn: record.busyInTurn,
      queuedMessages: record.queuedMessages.length,
      externalSessionId: record.externalSessionId,
      sandboxDir: record.sandbox.sandboxDir,
      workingDir: record.workingDir,
      driverName: record.driver.name,
      exitCode: record.exitCode,
      signal: record.signal,
      stderrTail: [...record.stderrTail],
    };
  }

  async cleanupWorkspace(req: CleanupWorkspaceRequest): Promise<void> {
    const record = this.runs.get(req.runId);
    const artifactsRoot = path.resolve(
      req.artifactsRoot ?? record?.artifactsRoot ?? this.artifactsRoot,
    );
    const runsRoot = path.join(artifactsRoot, "runs");
    const targetSandboxDir = req.sandboxDir
      ? path.resolve(req.sandboxDir)
      : record?.sandbox.sandboxDir ?? path.join(runsRoot, req.runId);

    if (record) {
      this.clearWarmTimers(record);
    }
    removeRunSandbox(targetSandboxDir, { allowedRoot: runsRoot });
    if (record && (!record.child || record.childExited)) {
      this.runs.delete(req.runId);
    }
  }

  async dispose(): Promise<void> {
    const runIds = Array.from(this.runs.keys());
    for (const runId of runIds) {
      const record = this.runs.get(runId);
      if (!record) {
        continue;
      }
      this.clearWarmTimers(record);
      if (record.child && !record.childExited) {
        try {
          await this.stopRun({ runId, reason: "Adapter disposed" });
        } catch {
          // 忽略释放适配器阶段的进程终止异常
        }
      }
    }
    this.runs.clear();
  }

  private async ensurePreviousChildClosed(record: ActiveRunRecord): Promise<void> {
    if (!record.child || record.childExited) {
      return;
    }

    const graceMs = Math.min(this.killGraceMs, 500);
    if (record.closePromise) {
      await Promise.race([
        record.closePromise,
        new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, graceMs);
          timer.unref();
        }),
      ]);
    }

    if (
      !record.childExited &&
      record.child &&
      record.pid &&
      isProcessAlive(record.pid)
    ) {
      record.suppressCrash = true;
      await killProcessTree(record.pid, this.killGraceMs);
      if (record.closePromise) {
        await Promise.race([
          record.closePromise,
          new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 500);
            timer.unref();
          }),
        ]);
      }
    }

    if (!record.childExited) {
      record.child = null;
      record.childExited = true;
    }
  }

  private pruneFinishedRuns(): void {
    const finished: Array<{ runId: string; finishedAt: number }> = [];
    for (const [runId, record] of this.runs) {
      if (
        record.childExited &&
        !record.child &&
        record.queuedMessages.length === 0 &&
        record.finishedAt !== null
      ) {
        finished.push({ runId, finishedAt: record.finishedAt });
      }
    }
    if (finished.length <= this.maxFinishedRunRecords) {
      return;
    }
    finished.sort((a, b) => a.finishedAt - b.finishedAt);
    const excess = finished.length - this.maxFinishedRunRecords;
    for (let i = 0; i < excess; i += 1) {
      this.runs.delete(finished[i]!.runId);
    }
  }

  private resolveDriver(agentId: string): CliDriver {
    const template = this.cliTemplates[agentId];
    if (template) {
      return createTemplateDriver(agentId, template);
    }
    return this.registry.getDriver(agentId);
  }

  private isWarmChildUsable(record: ActiveRunRecord): boolean {
    return Boolean(
      record.bidirectional &&
        record.child &&
        !record.childExited &&
        !record.warmClosing &&
        !record.stopping &&
        !record.interrupting &&
        record.child.stdin &&
        !record.child.stdin.destroyed &&
        record.child.stdin.writable,
    );
  }

  private clearWarmTimers(record: ActiveRunRecord): void {
    if (record.warmIdleTimer) {
      clearTimeout(record.warmIdleTimer);
      record.warmIdleTimer = null;
    }
    if (record.warmFallbackTimer) {
      clearTimeout(record.warmFallbackTimer);
      record.warmFallbackTimer = null;
    }
  }

  private armWarmIdleTimer(record: ActiveRunRecord): void {
    this.clearWarmTimers(record);
    if (!this.isWarmChildUsable(record)) {
      return;
    }

    record.warmIdleTimer = setTimeout(() => {
      record.warmIdleTimer = null;
      if (!this.isWarmChildUsable(record) || record.busyInTurn) {
        return;
      }
      record.warmClosing = true;
      try {
        record.child?.stdin?.end();
      } catch {
        // 忽略已关闭 stdin 错误
      }

      const pid = record.pid;
      const fallbackDelayMs = Math.min(this.killGraceMs, 1500);
      record.warmFallbackTimer = setTimeout(() => {
        record.warmFallbackTimer = null;
        if (pid && !record.childExited && isProcessAlive(pid)) {
          void killProcessTree(pid, 500);
        }
      }, fallbackDelayMs);
    }, this.warmIdleTtlMs);
  }

  private dispatchWarmStdinTurn(
    record: ActiveRunRecord,
    prompt: string,
  ): void {
    if (!record.child || !record.driver.formatStdinTurn) {
      throw new Error(`Run '${record.runId}' does not support warm stdin turns`);
    }
    this.clearWarmTimers(record);
    record.parseState.emittedTurnDone = false;
    record.parseState.seenTextDelta = false;
    record.finishedAt = null;
    record.busyInTurn = true;
    record.state = "running";

    const payload = record.driver.formatStdinTurn({
      prompt,
      externalSessionId: record.externalSessionId,
      runId: record.runId,
    });
    writeStdinPayload(record.child, payload);
  }

  private async spawnProcess(
    record: ActiveRunRecord,
    invocation: CliInvocation,
  ): Promise<void> {
    const probe = await resolveExecutablePath(
      record.agentId,
      record.driver,
      this.cliPaths,
      this.cliTemplates,
    );
    if (!probe.available) {
      record.state = "failed";
      record.busyInTurn = false;
      throw new Error(
        `CLI executable for agent '${record.agentId}' not found or not executable: '${probe.binPath}'`,
      );
    }

    const env = sanitizeChildEnv(
      process.env,
      {
        runId: record.runId,
        bridgeUrl: record.bridgeUrl,
        skillsDir: record.sandbox.skillsDir,
        briefPath: record.sandbox.briefPath,
      },
      [invocation.extraEnv, record.extraEnv],
    );

    const child = spawn(probe.binPath, invocation.args, {
      cwd: record.workingDir,
      env,
      shell: false,
      detached: process.platform !== "win32",
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });

    record.child = child;
    record.childExited = false;
    record.finishedAt = null;
    record.exitCode = null;
    record.signal = null;
    record.bidirectional = invocation.bidirectional;
    record.state = "running";
    record.busyInTurn = true;

    child.stdin?.on("error", () => {
      // 子进程抢先退出时忽略 stdin EPIPE
    });

    const stdoutProcessor = createLineProcessor((line) => {
      this.handleStdoutLine(record, line);
    });
    const stderrProcessor = createLineProcessor((line) => {
      this.handleStderrLine(record, line);
    });

    child.stdout?.on("data", (chunk: Buffer) => {
      stdoutProcessor.push(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderrProcessor.push(chunk);
    });

    let resolveClose!: () => void;
    record.closePromise = new Promise<void>((resolve) => {
      resolveClose = resolve;
    });

    let settledSpawn = false;
    await new Promise<void>((resolve, reject) => {
      child.once("spawn", () => {
        settledSpawn = true;
        record.pid = child.pid ?? null;
        resolve();
      });
      child.once("error", (err) => {
        if (!settledSpawn) {
          settledSpawn = true;
          record.state = "failed";
          record.busyInTurn = false;
          record.childExited = true;
          record.child = null;
          resolveClose();
          reject(err);
        } else {
          this.handleStderrLine(
            record,
            `Process error: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      });

      child.once("close", (code, signal) => {
        stdoutProcessor.flush();
        stderrProcessor.flush();
        this.handleChildClose(record, child, code, signal);
        resolveClose();
      });
    });

    if (invocation.stdinPayload && !record.childExited) {
      writeStdinPayload(child, invocation.stdinPayload);
    }
    if (!invocation.keepStdinOpen && !record.childExited) {
      child.stdin?.end();
    }
  }

  private handleStdoutLine(record: ActiveRunRecord, line: string): void {
    const events = record.driver.parseStdoutLine(
      line,
      record.runId,
      record.parseState,
    );
    for (const ev of events) {
      if (ev.externalSessionId) {
        record.externalSessionId = ev.externalSessionId;
      }
      record.onEvent(ev);
      if (ev.eventKind === "turn_done") {
        this.handleTurnDone(record);
      }
    }
  }

  private handleStderrLine(record: ActiveRunRecord, line: string): void {
    record.stderrTail.push(line);
    if (record.stderrTail.length > MAX_STDERR_TAIL_LINES) {
      record.stderrTail.shift();
    }
    try {
      this.onStderr?.(record.runId, line);
    } catch {
      // stderr 诊断回调异常不影响主运行流
    }
  }

  private handleTurnDone(record: ActiveRunRecord): void {
    if (record.stopping || record.interrupting) {
      record.busyInTurn = false;
      return;
    }

    // 仅当热常驻进程可用或子进程已退出时立即解除 busyInTurn；
    // 非双向流子进程在 turn_done 后到 close 前保持 busyInTurn=true，避免队列并发拉起两份进程。
    if (this.isWarmChildUsable(record)) {
      record.busyInTurn = false;
      if (record.queuedMessages.length > 0) {
        const next = record.queuedMessages.shift()!;
        if (next.model !== undefined) {
          record.model = next.model;
        }
        if (next.effort !== undefined) {
          record.effort = next.effort;
        }
        if (next.systemPrompt !== undefined) {
          record.systemPrompt = next.systemPrompt;
        }
        this.dispatchWarmStdinTurn(record, next.messageMd);
        return;
      }

      record.state = "warm_idle";
      this.armWarmIdleTimer(record);
      return;
    }

    if (record.childExited) {
      record.busyInTurn = false;
    }
  }

  private handleChildClose(
    record: ActiveRunRecord,
    closedChild: ChildProcess,
    code: number | null,
    signal: NodeJS.Signals | null,
  ): void {
    if (record.child !== closedChild) {
      return;
    }

    this.clearWarmTimers(record);
    record.child = null;
    record.childExited = true;
    record.exitCode = code;
    record.signal = signal;
    record.finishedAt = Date.now();

    // 非流式或纯文本 CLI 正常退出 0 时若尚未发出 turn_done，自动补齐回合结束事件
    if (
      !record.parseState.emittedTurnDone &&
      record.busyInTurn &&
      code === 0 &&
      !record.stopping &&
      !record.interrupting &&
      !record.suppressCrash &&
      !record.warmClosing
    ) {
      record.parseState.emittedTurnDone = true;
      record.onEvent({
        runId: record.runId,
        eventKind: "turn_done",
        externalSessionId: record.externalSessionId ?? undefined,
        ts: Date.now(),
      });
    }

    record.busyInTurn = false;

    const wasExpected = Boolean(
      record.warmClosing ||
        record.stopping ||
        record.interrupting ||
        record.suppressCrash ||
        code === 0,
    );

    if (record.stopping) {
      record.state = "cancelled";
    } else if (record.interrupting || record.suppressCrash) {
      record.state = "exited";
    } else if (record.warmClosing || code === 0) {
      record.state = "exited";
    } else {
      record.state = "failed";
    }

    const exitReason = record.stopping
      ? "stopped"
      : record.interrupting
        ? "interrupted"
        : record.warmClosing
          ? "warm_idle_timeout"
          : code === 0
            ? "completed"
            : `exit_${code ?? signal ?? "unknown"}`;

    const exitEvent: RunExitEvent = {
      runId: record.runId,
      exitCode: code,
      signal,
      externalSessionId: record.externalSessionId,
      expected: wasExpected,
      reason: exitReason,
      stderrTail: [...record.stderrTail],
      ts: Date.now(),
    };

    try {
      record.onExit?.(exitEvent);
    } catch {
      // 避免回调异常阻断清理
    }
    try {
      this.onRunExit?.(exitEvent);
    } catch {
      // 避免回调异常阻断清理
    }

    // 非双向流进程退出后若仍有排队消息，继续自动冷唤醒消费下一条
    if (
      record.queuedMessages.length > 0 &&
      !record.stopping &&
      !record.interrupting &&
      !record.suppressCrash
    ) {
      const next = record.queuedMessages.shift()!;
      void this.resumeRun(
        {
          runId: record.runId,
          messageMd: next.messageMd,
          externalSessionId: record.externalSessionId,
          model: next.model,
          effort: next.effort,
          systemPrompt: next.systemPrompt,
        },
        record.onEvent,
      ).catch((err) => {
        this.handleStderrLine(
          record,
          `Failed to drain queued message: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
      return;
    }

    this.pruneFinishedRuns();
  }
}
