import type {
  BotAutonomyLevel,
  DiscoveredModelEffortOption,
  DiscoveredProviderModel,
  FileAccessMode,
  ModelSwitchMode,
  ProviderCapabilityId,
  ReadOnlySandboxLevel,
} from "@gamestudio/protocol";

export type { DiscoveredModelEffortOption, DiscoveredProviderModel };

export type SessionRole =
  | "coordinator"
  | "global_coordinator"
  | "explorer"
  | "worker"
  | "integrator"
  | "peer"
  | "bot";

export const STUDIO_GLOBAL_COORD_KEY = "__studio_global__";

export function resolveMcpServerName(role: SessionRole): string {
  if (role === "global_coordinator") return "gsglobal";
  if (role === "bot") return "gsorg";
  return `gs-${role}`;
}

export interface PromptImageInput {
  attachmentId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  absPath: string;
  dataBase64?: string;
}

export interface SandboxPolicy {
  role: SessionRole;
  accessMode?: FileAccessMode;
  denySecretPaths?: boolean;
  allowedWorkspaceRoot?: string | null;
  /** 仅允许 READ 工具访问的只读文件路径白名单（例如用户随消息附带的截图或独立技能目录） */
  allowedReadOnlyPaths?: string[];
  allowedMcpPrefixes: string[];
  allowFileReads: boolean;
  allowFileWrites: boolean;
  allowShell: boolean;
  allowWeb: boolean;
}

export interface WorkerRuntimeEnvSpec {
  runtimeRoot: string;
  logsDir: string;
  tmpDir: string;
  cacheDir: string;
  reportsDir: string;
  skillsDir: string;
  configDir: string;
}

export const COORDINATOR_SANDBOX_POLICY: SandboxPolicy = {
  role: "coordinator",
  allowedWorkspaceRoot: null,
  allowedMcpPrefixes: ["gs-coord", "coord_"],
  allowFileReads: false,
  allowFileWrites: false,
  allowShell: false,
  allowWeb: false,
};

export const GLOBAL_COORDINATOR_SANDBOX_POLICY: SandboxPolicy = {
  role: "global_coordinator",
  allowedWorkspaceRoot: null,
  allowedMcpPrefixes: [
    "gsglobal",
    "gs-global_coordinator",
    "gs-global-coord",
    "global_coord_",
  ],
  allowFileReads: false,
  allowFileWrites: false,
  allowShell: false,
  allowWeb: false,
};

export const WORKER_SANDBOX_POLICY: SandboxPolicy = {
  role: "worker",
  accessMode: "scoped_write",
  allowedWorkspaceRoot: null,
  allowedMcpPrefixes: ["gs-worker", "worker_"],
  allowFileReads: true,
  allowFileWrites: true,
  allowShell: true,
  allowWeb: false,
};

/** 严格真只读 Worker 沙箱：仅允许白名单只读文件访问与只读 MCP 工具，Default-Deny 拒绝写/Shell/Web/未知工具 */
export const WORKER_READONLY_SANDBOX_POLICY: SandboxPolicy = {
  role: "worker",
  accessMode: "readonly",
  denySecretPaths: true,
  allowedWorkspaceRoot: null,
  allowedMcpPrefixes: [
    "gs-worker",
    "worker_read_",
    "worker_search_",
    "worker_report",
    "worker_check_inputs",
    "worker_handback",
    "workspace_list_repo_tree",
    "workspace_read_repo_file",
    "workspace_search_repo",
    "workspace_git_info",
    "workspace_request_upgrade",
  ],
  allowFileReads: true,
  allowFileWrites: false,
  allowShell: false,
  allowWeb: false,
};

export const INTEGRATOR_SANDBOX_POLICY: SandboxPolicy = {
  role: "integrator",
  allowedWorkspaceRoot: null,
  allowedMcpPrefixes: ["gs-integrator", "integrator_"],
  allowFileReads: true,
  allowFileWrites: true,
  allowShell: true,
  allowWeb: false,
};

/** 严格只读沙箱：用于跨 CLI 专家会诊（consult）与异构盲审（review），严禁写文件与执行命令 */
export const PEER_READONLY_SANDBOX_POLICY: SandboxPolicy = {
  role: "peer",
  allowedWorkspaceRoot: null,
  allowedMcpPrefixes: ["gs-peer", "worker_read_session", "worker_search_session"],
  allowFileReads: true,
  allowFileWrites: false,
  allowShell: false,
  allowWeb: false,
};

/** 严格只读沙箱：用于 C2 探索顾问（Explorer），允许读工作区源码、调用 explorer_* MCP 与交互，严禁写文件与执行命令 */
export const EXPLORER_SANDBOX_POLICY: SandboxPolicy = {
  role: "explorer",
  allowedWorkspaceRoot: null,
  allowedMcpPrefixes: ["gs-explorer", "explorer_"],
  allowFileReads: true,
  allowFileWrites: false,
  allowShell: false,
  allowWeb: false,
};

/** 严格只读协调沙箱：用于多成员组织 Bot 回合（仅允许 gsorg MCP 工具，严禁读写文件、Shell、网络） */
export const BOT_SANDBOX_POLICY: SandboxPolicy = {
  role: "bot",
  allowedWorkspaceRoot: null,
  allowedMcpPrefixes: ["gsorg", "org_"],
  allowFileReads: false,
  allowFileWrites: false,
  allowShell: false,
  allowWeb: false,
};

export interface DiscoveredProviderInfo {
  id: string;
  displayName: string;
  available: boolean;
  resolvedPath: string | null;
  version: string | null;
  supportsHttpMcp: boolean;
  supportsStdioMcp: boolean;
  supportsImagePrompt?: boolean;
  readOnlySandboxLevel?: ReadOnlySandboxLevel;
  capabilities?: ProviderCapabilityId[];
  modes?: string[];
  defaultModelId?: string | null;
  thoughtConfigOptionId?: string | null;
  supportsEffort?: boolean;
  models?: DiscoveredProviderModel[];
  error?: string | null;
}

export interface DriverStartSessionSpec {
  projectId: string;
  engineType?: import("@gamestudio/protocol").ProjectEngineType;
  role: SessionRole;
  providerId: string;
  modelId?: string | null;
  modelEffort?: string | null;
  cwd: string;
  ticketId?: string;
  assignmentId?: string;
  initialPrompt: string;
  images?: PromptImageInput[];
  resumeSessionId?: string | null;
  resumePrompt?: string;
  accessMode?: FileAccessMode;
  runtimeEnv?: WorkerRuntimeEnvSpec;
  sandboxPolicy: SandboxPolicy;
  mcpToken?: string;
  mcpHttpUrl?: string;
  onSessionCreated?: (sessionId: string, meta?: { resumed?: boolean }) => void;
  onModelResolved?: (modelId: string) => void;
  onUpdate?: (event: DriverUpdateEvent) => void;
}

export interface DriverUsageMetrics {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
  usageSource: "provider_actual" | "estimated";
}

export interface DriverSessionHandle {
  sessionId: string;
  providerId: string;
  modelId?: string | null;
  text: string;
  stopReason?: string;
  usage?: DriverUsageMetrics | null;
}

export interface DriverPromptResult {
  sessionId: string;
  text: string;
  stopReason?: string;
  usage?: DriverUsageMetrics | null;
}

export interface DriverUpdateEvent {
  sessionId: string;
  type: string;
  text?: string;
  raw?: unknown;
}

export interface RuntimeHealthStatus {
  reachable: boolean;
  driverName: string;
  providers: DiscoveredProviderInfo[];
  error?: string | null;
}

export interface RuntimeStatus {
  available: boolean;
  appRunning: boolean;
  reachable: boolean;
  driverName: string;
  runtimeId: string;
  appVersion: string | null;
  hosts: Array<{
    id: string;
    name: string;
    kind: string;
    platform?: string;
  }>;
  agents: Array<{
    id: string;
    name: string;
    default: boolean;
  }>;
  providers: DiscoveredProviderInfo[];
  error?: string | null;
}

export interface CoordinatorSwitchRequest {
  providerId: string;
  modelId?: string | null;
  modelEffort?: string | null;
  mode?: ModelSwitchMode;
  reason?: string;
}

export interface CoordinatorSwitchResult {
  status: "applied" | "deferred" | "noop";
  mode: ModelSwitchMode | null;
  activeProviderId?: string;
  activeModelId?: string | null;
  activeModelEffort?: string | null;
  sessionPreserved?: boolean;
}

export interface WarmCoordinatorInfo {
  providerId: string;
  modelId: string | null;
  modelEffort?: string | null;
  resolvedModelId: string | null;
  sessionId: string;
  activeTurns: number;
}

export interface BotResidentPromptUsage {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
  usageSource: "provider_actual" | "estimated";
}

export interface BotResidentMcpContextLike {
  botTurnId?: string;
  onBehalfOfMemberId?: string | null;
  onBehalfOfUserId?: string | null;
  readScopeTier?: "R0" | "R1" | "R2";
  botAutonomy?: BotAutonomyLevel | null;
  canCreateGroup?: boolean;
  triggerThreadId?: string | null;
  triggerMessageId?: string | null;
  triggerIsPrivateDm?: boolean;
  hopCount?: number;
  traceId?: string | null;
  rootSpanId?: string | null;
}

export interface BotResidentHibernationInfoLike {
  sessionKey: string;
  projectId: string;
  memberId: string;
  providerId: string;
  modelId: string | null;
  driverSessionId: string;
  turnCount: number;
  lastActiveAt: number;
  hibernatedAt: number;
  reason: "lru_eviction" | "idle_eviction" | "manual" | "rotation" | "driver_close";
}

export interface BotResidentTurnSpecLike {
  projectId: string;
  memberId: string;
  providerId: string;
  modelId?: string | null;
  modelEffort?: string | null;
  prompt: string;
  coldFallbackPrompt?: string;
  images?: PromptImageInput[];
  savedDriverSessionId?: string | null;
  forceFreshSession?: boolean;
  maxIdleMs?: number;
  maxTurns?: number;
  poolMaxEntries?: number;
  mcpContext?: BotResidentMcpContextLike;
  now?: number;
  onBeforeEvict?: (info: BotResidentHibernationInfoLike) => void;
  onModelResolved?: (modelId: string) => void;
  onUpdate?: (event: DriverUpdateEvent) => void;
}

export interface BotResidentTurnResultLike extends DriverSessionHandle {
  sessionKey: string;
  warmSessionReused: boolean;
  resumedViaLoadSession: boolean;
  usage: BotResidentPromptUsage | null;
}

/**
 * Pluggable agent runtime contract isolating SchedulingOrchestrator / Engine
 * from any specific CLI host (self-hosted ACP vs legacy Orca).
 */
export interface AgentRuntimeDriver {
  readonly driverName: string;
  hasWarmCoordinator?(
    projectId: string,
    providerId: string,
    modelId?: string | null,
    modelEffort?: string | null,
  ): boolean;
  getWarmCoordinatorInfo?(projectId: string): WarmCoordinatorInfo | null;
  listWarmCoordinatorKeys?(): string[];
  requestCoordinatorSwitch?(
    projectId: string,
    spec: CoordinatorSwitchRequest,
  ): Promise<CoordinatorSwitchResult>;
  cancelPendingCoordinatorSwitch?(projectId: string): void;
  startCoordinatorTurn(spec: {
    projectId: string;
    role?: "coordinator" | "global_coordinator";
    allowedProjectIds?: Set<string> | null;
    authorUserId?: string | null;
    canManageProjects?: boolean;
    providerId: string;
    modelId?: string | null;
    modelEffort?: string | null;
    prompt: string;
    images?: PromptImageInput[];
    mcpToken?: string;
    mcpHttpUrl?: string;
    traceId?: string | null;
    rootSpanId?: string | null;
    onSessionCreated?: (sessionId: string) => void;
    onModelResolved?: (modelId: string) => void;
    onUpdate?: (event: DriverUpdateEvent) => void;
  }): Promise<DriverSessionHandle>;
  startSession(spec: DriverStartSessionSpec): Promise<DriverSessionHandle>;
  sendPrompt(
    sessionId: string,
    text: string,
    options?: {
      onDispatched?: () => void;
      shouldSkip?: () => boolean;
      images?: PromptImageInput[];
    },
  ): Promise<DriverPromptResult>;
  cancelTurn(sessionId: string): Promise<void>;
  stopSession(sessionId: string): Promise<void>;
  isSessionAlive?(sessionId: string): boolean;
  getProviderDescriptor?(providerId: string): {
    id: string;
    readOnlySandboxLevel?: ReadOnlySandboxLevel;
    failoverProfile?: import("./acp-provider-registry.js").ProviderFailoverProfile;
  } | null;
  switchSessionModel?(
    sessionId: string,
    modelId: string,
    modelEffort?: string | null,
  ): Promise<boolean>;
  invalidateCoordinator?(
    projectId: string,
    options?: { force?: boolean },
  ): Promise<void>;
  invalidateAllCoordinators?(options?: { force?: boolean }): Promise<void>;
  getCachedProviders?(): DiscoveredProviderInfo[] | null;
  prewarmCoordinator?(spec: {
    projectId: string;
    role?: "coordinator" | "global_coordinator";
    allowedProjectIds?: Set<string> | null;
    authorUserId?: string | null;
    canManageProjects?: boolean;
    providerId: string;
    modelId?: string | null;
    modelEffort?: string | null;
  }): Promise<void>;
  startBotResidentTurn?(
    spec: BotResidentTurnSpecLike,
  ): Promise<BotResidentTurnResultLike>;
  hibernateBotResidentSession?(
    projectId: string,
    memberId: string,
    reason?: BotResidentHibernationInfoLike["reason"],
    now?: number,
  ): Promise<BotResidentHibernationInfoLike | boolean | null>;
  evictIdleBotResidentSessions?(
    maxIdleMs: number,
    now?: number,
  ): Promise<BotResidentHibernationInfoLike[] | number>;
  listProviders(forceRefresh?: boolean): Promise<DiscoveredProviderInfo[]>;
  checkHealth(forceRefresh?: boolean): Promise<RuntimeHealthStatus>;
  close(): Promise<void>;
}
