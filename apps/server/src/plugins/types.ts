import type { FastifyInstance, preHandlerHookHandler } from "fastify";
import type { WebSocket } from "ws";
import type {
  ImageGenSourceKind,
  ProjectEngineType,
  ServerToWebEvent,
  StudioPluginManifest,
  StudioPluginRecord,
  UserPermission,
} from "@gamestudio/protocol";
import type { AuthService, AuthUser } from "../auth/auth-service.js";
import type { ImageGenCapabilityProvider } from "../scheduling/image-gen-providers.js";
import type {
  PluginAgentCliProvider,
  PluginMcpProvider,
} from "../scheduling/mcp-gateway/types.js";
import type { SessionRole } from "../scheduling/runtime-driver.js";

/** 插件 WebSocket 通道连接上下文 */
export interface StudioPluginWsConnectionContext {
  user: AuthUser;
  ws: WebSocket;
  pluginId: string;
  channel: string;
  searchParams: URLSearchParams;
}

/** 插件声明的 WebSocket 通道定义（挂载于 /ws/plugins/:pluginId/:channel） */
export interface StudioPluginWsChannelDefinition {
  channel: string;
  onConnect: (ctx: StudioPluginWsConnectionContext) => void;
}

/** 插件 MCP 调用方会话上下文（用于按 Worker/任务隔离默认资源） */
export interface StudioPluginMcpCallerContext {
  role: SessionRole;
  projectId: string;
  ticketId?: string;
  assignmentId?: string;
  tokenKey: string;
}

/** 插件向右侧工具栏广播的轻量徽标状态（零具体业务硬编码） */
export interface StudioPluginUtilityBadgeUpdate {
  count: number;
  tone?: "warning" | "accent" | "danger";
  label?: string;
}

/** 插件声明的 MCP 服务提供方（挂载于 /mcp/plugins/:pluginId/:token） */
export interface StudioPluginMcpProvider {
  serverName: string;
  allowedRoles: ReadonlySet<SessionRole>;
  isEnabled: () => boolean;
  handleRpc: (
    body: Record<string, unknown>,
    caller?: StudioPluginMcpCallerContext,
  ) => Promise<Record<string, unknown> | null>;
  getPromptHint?: (role: SessionRole) => string | null;
}

/** 插件 Agent CLI 调用方会话上下文（用于角色隔离与工作区/空间归属校验） */
export interface StudioPluginAgentCallerContext {
  role: SessionRole;
  projectId: string;
  ticketId?: string;
  assignmentId?: string;
  allowedWorkspaceRoot?: string | null;
  tokenKey: string;
  isLocalCli?: boolean;
}

/** 插件声明的本地 Agent CLI RPC 提供方（挂载于 /agent/:routeName/rpc） */
export interface StudioPluginAgentCliProvider {
  routeName: string;
  commandName: string;
  allowedRoles: ReadonlySet<SessionRole>;
  isEnabled: () => boolean;
  handleAgentRpc: (
    body: Record<string, unknown>,
    caller: StudioPluginAgentCallerContext,
  ) => Promise<Record<string, unknown>>;
  getPromptHint?: (role: SessionRole) => string | null;
  resolveBinDir?: () => string | null;
  buildEnv?: (params: {
    endpoint: string;
    socketPath: string | null;
    token: string;
    role: SessionRole;
    projectId: string;
    ticketId?: string;
    assignmentId?: string;
  }) => Record<string, string>;
}

/** 多引擎游戏预览可托管构建产物定位结果 */
export interface GamePreviewServableTarget {
  buildDir: string | null;
  entryFile?: string | null;
  searchedSubdirs?: ReadonlyArray<string>;
}

/** 标准多引擎游戏预览提供方契约（供 Unity / Godot / Unreal / Web 等插件平权接入） */
export interface GamePreviewProvider {
  readonly pluginId: string;
  readonly engineTypes: ReadonlyArray<ProjectEngineType>;
  readonly supportsLiveStream?: boolean;
  readonly supportsHeadlessBuild?: boolean;
  readonly supportsVerificationSample?: boolean;
  getStatus: (projectId: string) => Promise<unknown> | unknown;
  resolveServableDir: (
    projectId: string,
  ) => Promise<GamePreviewServableTarget> | GamePreviewServableTarget;
  updateConfig?: (
    projectId: string,
    config: Record<string, unknown>,
  ) => Promise<unknown> | unknown;
  startHeadlessBuild?: (
    projectId: string,
    input: Record<string, unknown>,
  ) => Promise<unknown> | unknown;
  generateVerificationSample?: (
    projectId: string,
    input: Record<string, unknown>,
  ) => Promise<unknown> | unknown;
  close?: () => Promise<void> | void;
}

/** 插件可见的非敏感公开配置（严禁包含 tokenSecret） */
export interface StudioPluginPublicConfig {
  readonly dataDir: string;
  readonly host: string;
  readonly port: number;
  readonly cookieName: string;
  readonly sessionTtlSec: number;
  readonly cookieSecure: boolean;
}

/** 插件窄日志接口 */
export interface StudioPluginLogger {
  info: (msg: string, meta?: Record<string, unknown>) => void;
  warn: (msg: string, meta?: Record<string, unknown>) => void;
  error: (msg: string, meta?: Record<string, unknown>) => void;
  debug: (msg: string, meta?: Record<string, unknown>) => void;
}

/** 插件窄鉴权能力接口 */
export interface StudioPluginAuthGuard {
  requireUserSession: () => preHandlerHookHandler;
  hasPermission: (
    user: AuthUser,
    permission: UserPermission,
    projectId?: string | null,
  ) => boolean;
  assertPermission: (
    user: AuthUser,
    permission: UserPermission,
    projectId?: string | null,
  ) => void;
}

/** 插件窄项目访问能力接口 */
export interface StudioPluginProjectAccess {
  canUserAccessProject: (user: AuthUser, projectId: string) => boolean;
  assertProjectVisible: (user: AuthUser, projectId: string) => void;
  getProjectMeta: (
    projectId: string,
  ) => { id: string; name: string; engineType: ProjectEngineType } | null;
}

/** 插件窄配置持久化能力接口（禁止裸暴露 db） */
export interface StudioPluginConfigAccessor {
  getPluginConfig: (pluginId?: string) => Record<string, unknown>;
  getProjectConfig: (projectId: string, pluginId?: string) => Record<string, unknown>;
  setProjectConfig: (
    projectId: string,
    patch: Record<string, unknown>,
    options?: { pluginId?: string; replace?: boolean },
  ) => Record<string, unknown>;
}

/** 插件窄游戏预览注册/查询接口 */
export interface StudioPluginPreviewServiceAccessor {
  registerProvider: (provider: GamePreviewProvider) => () => void;
  getProvider: (pluginId: string) => GamePreviewProvider | undefined;
  listProviders: () => GamePreviewProvider[];
}

/** 宿主挂载插件路由时接收的最小运行时适配集（切断对 HTTP 中间件 AppContext 的反向依赖） */
export interface StudioPluginHostRuntimeAdapters {
  authService: Pick<
    AuthService,
    "verifySessionTokenWithMeta" | "hasPermission" | "canUserAccessProject"
  >;
  requireUserSession: () => preHandlerHookHandler;
  getProjectMeta: (
    projectId: string,
  ) => { id: string; name: string; engineType: ProjectEngineType } | null;
  logger?: StudioPluginLogger;
}

/** 插件宿主对接 WsHub 的窄结构契约 */
export interface StudioPluginWsHubTarget {
  broadcastToWeb: (projectId: string | null, event: ServerToWebEvent) => void;
  registerPluginWsChannel: (def: {
    pluginId: string;
    channel: string;
    isActive: () => boolean;
    onConnect: (
      ws: WebSocket,
      user: AuthUser,
      searchParams: URLSearchParams,
    ) => void;
  }) => void;
  unregisterPluginWsChannel: (pluginId: string, channel?: string) => void;
}

/** 插件宿主对接 MCP 网关的窄结构契约 */
export interface StudioPluginMcpGatewayTarget {
  registerPluginMcpProvider: (provider: PluginMcpProvider) => void;
  unregisterPluginMcpProvider: (pluginId: string) => void;
  registerAgentCliProvider: (provider: PluginAgentCliProvider) => void;
  unregisterAgentCliProvider: (pluginId: string) => void;
}

/** 宿主向服务端插件注入的统一受控上下文（最小权限，零 db / tokenSecret / 完整 AppContext 暴露） */
export interface StudioPluginHostContext {
  readonly config: StudioPluginPublicConfig;
  readonly logger: StudioPluginLogger;
  readonly auth: StudioPluginAuthGuard;
  readonly projectAccess: StudioPluginProjectAccess;
  readonly pluginConfig: StudioPluginConfigAccessor;
  readonly previewService: StudioPluginPreviewServiceAccessor;
  registerRoutes: (
    callback: (app: FastifyInstance) => Promise<void> | void,
  ) => Promise<void>;
  registerWsChannel: (def: StudioPluginWsChannelDefinition) => () => void;
  registerCapabilityProvider: (provider: StudioPluginImageGenProvider) => () => void;
  assertPluginActive: (pluginId?: string) => void;
  getPluginDataDir: (pluginId?: string) => string;
  /**
   * @deprecated 向后兼容未改动的内置插件（gs.browser / gs.unity-game-preview，待 W3-5 合入后移除）。
   * 运行时仅冻结暴露 `{ config: StudioPluginPublicConfig, authService }` 两个属性，
   * 绝不暴露 `db`、`tokenSecret` 或其他 `AppContext` 服务。
   */
  readonly appCtx: never;
}

/** 插件声明的生图能力提供方（挂载后参与能力目录与 image_create 调度） */
export interface StudioPluginImageGenProvider {
  id?: string;
  label: string;
  kind?: ImageGenSourceKind;
  providerIds?: ReadonlyArray<string>;
  isAvailable: () => boolean;
  getExecutionHint?: (ctx: {
    providerId: string;
    modelId: string | null;
  }) => string | null;
}

/** 插件能力提供方注册目标（由调度层提供并返回 disposer） */
export interface StudioPluginCapabilityTarget {
  registerImageGenProvider: (provider: ImageGenCapabilityProvider) => () => void;
}

/** GameStudio 通用服务端插件契约（与具体业务插件零耦合） */
export interface StudioServerPlugin {
  id: string;
  manifest: StudioPluginManifest;
  deprecatedConfigKeys?: ReadonlyArray<string>;
  registerRoutes?: (
    app: FastifyInstance,
    host: StudioPluginHostContext,
  ) => Promise<void> | void;
  wsChannels?: ReadonlyArray<StudioPluginWsChannelDefinition>;
  attachWsBroadcaster?: (
    emitUtilityBadge: (badge: StudioPluginUtilityBadgeUpdate) => void,
  ) => void;
  mcpProvider?: StudioPluginMcpProvider;
  agentCliProvider?: StudioPluginAgentCliProvider;
  imageGenProvider?: StudioPluginImageGenProvider;
  previewProvider?: GamePreviewProvider;
  onStateChanged?: (record: StudioPluginRecord) => Promise<void> | void;
  onUninstall?: () => Promise<void> | void;
  close?: () => Promise<void> | void;
}
