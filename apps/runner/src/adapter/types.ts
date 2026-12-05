import type {
  RunMessageMode,
  SkillSyncItem,
  TranscriptEventKind,
  WorkspaceMode,
} from "@gamestudio/protocol";

/** 已探测的宿主 CLI Agent 描述信息 */
export interface InstalledAgentInfo {
  agentId: string;
  driverName: string;
  displayName: string;
  binPath: string;
  available: boolean;
  supportsBidirectionalStream: boolean;
  supportsMcpConfig: boolean;
  source: "config" | "path" | "template";
}

/** 适配器归一化后的实时流式事件 */
export interface AgentStreamEvent {
  runId: string;
  eventKind: TranscriptEventKind;
  text?: string;
  toolName?: string;
  toolCallId?: string;
  externalSessionId?: string;
  payload?: Record<string, unknown>;
  ts: number;
}

/** 子进程退出通知事件 */
export interface RunExitEvent {
  runId: string;
  exitCode: number | null;
  signal: string | null;
  externalSessionId?: string | null;
  expected: boolean;
  reason?: string;
  stderrTail: string[];
  ts: number;
}

/** 启动新 Run 的执行请求 */
export interface StartRunRequest {
  runId: string;
  projectId?: string;
  taskId?: string;
  agentId: string;
  localPath: string;
  worktreePath?: string;
  workspaceMode?: WorkspaceMode;
  briefMd: string;
  skills: SkillSyncItem[];
  model?: string | null;
  effort?: string | null;
  systemPrompt?: string;
  externalSessionId?: string | null;
  artifactsRoot?: string;
  cacheRoot?: string;
  bridgeUrl?: string;
  mcpCommand?: string;
  mcpArgs?: string[];
  extraEnv?: Record<string, string>;
  onExit?: (ev: RunExitEvent) => void;
}

/** 续聊或唤醒已有 Run 的执行请求 */
export interface ResumeRunRequest {
  runId: string;
  agentId?: string;
  localPath?: string;
  worktreePath?: string;
  messageMd: string;
  externalSessionId?: string | null;
  model?: string | null;
  effort?: string | null;
  systemPrompt?: string;
  briefMd?: string;
  skills?: SkillSyncItem[];
  artifactsRoot?: string;
  cacheRoot?: string;
  bridgeUrl?: string;
  mcpCommand?: string;
  mcpArgs?: string[];
  extraEnv?: Record<string, string>;
  onExit?: (ev: RunExitEvent) => void;
}

/** 手机/Web 直聊消息投递请求（支持 queue 排队与 interrupt 强杀转向） */
export interface SendRunMessageRequest {
  mode: RunMessageMode;
  messageMd: string;
  messageId?: string;
  externalSessionId?: string | null;
  model?: string | null;
  effort?: string | null;
  systemPrompt?: string;
  payload?: Record<string, unknown>;
}

/** 直聊消息投递结果 */
export interface SendRunMessageResult {
  runId: string;
  delivery: "warm_stdin" | "queued" | "cold_resumed" | "interrupted_resumed";
  pid?: number | null;
  externalSessionId?: string | null;
  queuedCount: number;
}

/** 停止 Run 请求 */
export interface StopRunRequest {
  runId: string;
  reason?: string;
  graceMs?: number;
}

/** 停止 Run 结果 */
export interface StopRunResult {
  runId: string;
  stopped: boolean;
  wasRunning: boolean;
  pid?: number | null;
  externalSessionId?: string | null;
}

/** 探查 Run 请求 */
export interface InspectRunRequest {
  runId: string;
}

export type AdapterRunState =
  | "starting"
  | "running"
  | "warm_idle"
  | "stopping"
  | "exited"
  | "failed"
  | "cancelled";

/** 探查 Run 实时运行态快照 */
export interface InspectRunResult {
  runId: string;
  found: boolean;
  state: AdapterRunState | "unknown";
  pid?: number | null;
  processAlive: boolean;
  warmAlive: boolean;
  busyInTurn: boolean;
  queuedMessages: number;
  externalSessionId?: string | null;
  sandboxDir?: string;
  workingDir?: string;
  driverName?: string;
  exitCode?: number | null;
  signal?: string | null;
  stderrTail?: string[];
}

/** 清理 Run 外置沙箱请求 */
export interface CleanupWorkspaceRequest {
  runId: string;
  sandboxDir?: string;
  artifactsRoot?: string;
}

/** 启动或续聊 Run 返回结果 */
export interface StartRunResult {
  runId: string;
  pid: number | null;
  externalSessionId?: string | null;
  sandboxDir: string;
  briefPath: string;
  skillsDir: string;
  mcpConfigPath: string;
  warmReused: boolean;
}

/** 单次 CLI 进程拉起参数与输入模式描述 */
export interface CliInvocation {
  args: string[];
  stdinPayload?: string;
  keepStdinOpen: boolean;
  bidirectional: boolean;
  extraEnv?: Record<string, string>;
}

/** CLI 驱动构造调用参数时的上下文 */
export interface CliDriverBuildContext {
  runId: string;
  prompt: string;
  cwd: string;
  sandboxDir: string;
  briefPath: string;
  skillsDir: string;
  mcpConfigPath: string;
  bridgeUrl: string;
  model?: string | null;
  effort?: string | null;
  systemPrompt?: string;
  externalSessionId?: string | null;
  isResume: boolean;
  preferBidirectional?: boolean;
}

/** 单次 Run 在单个驱动解析周期内的可变状态 */
export interface DriverParseState {
  externalSessionId?: string;
  seenTextDelta?: boolean;
  seenSessionInit?: boolean;
  emittedTurnDone?: boolean;
}

/** 多 CLI 统一驱动接口 */
export interface CliDriver {
  readonly name: string;
  readonly displayName: string;
  readonly defaultBin: string;
  readonly supportsBidirectionalStream: boolean;
  readonly supportsMcpConfig: boolean;
  buildInvocation(ctx: CliDriverBuildContext): CliInvocation;
  formatStdinTurn?(ctx: {
    prompt: string;
    externalSessionId?: string | null;
    runId: string;
  }): string;
  parseStdoutLine(
    line: string,
    runId: string,
    state: DriverParseState,
  ): AgentStreamEvent[];
}

/** Runner 执行适配器标准抽象接口 */
export interface ExecutionAdapter {
  discoverAgents(): Promise<InstalledAgentInfo[]>;
  startRun(
    req: StartRunRequest,
    onEvent: (ev: AgentStreamEvent) => void,
  ): Promise<StartRunResult>;
  resumeRun(
    req: ResumeRunRequest,
    onEvent: (ev: AgentStreamEvent) => void,
  ): Promise<StartRunResult>;
  sendMessage(
    runId: string,
    msg: SendRunMessageRequest,
    onEvent?: (ev: AgentStreamEvent) => void,
  ): Promise<SendRunMessageResult>;
  stopRun(req: StopRunRequest): Promise<StopRunResult>;
  inspectRun(req: InspectRunRequest): Promise<InspectRunResult>;
  cleanupWorkspace(req: CleanupWorkspaceRequest): Promise<void>;
  dispose?(): Promise<void>;
}
