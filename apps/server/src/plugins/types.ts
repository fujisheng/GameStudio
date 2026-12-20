import type { FastifyInstance } from "fastify";
import type { WebSocket } from "ws";
import type {
  StudioPluginManifest,
  StudioPluginRecord,
} from "@gamestudio/protocol";
import type { AuthUser } from "../auth/auth-service.js";
import type { ServerConfig } from "../config.js";
import type { AppContext } from "../http/middleware.js";
import type { SessionRole } from "../scheduling/runtime-driver.js";
import type { StudioPluginService } from "../services/studio-plugin-service.js";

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

/** 宿主向服务端插件注入的统一受控上下文 */
export interface StudioPluginHostContext {
  config: ServerConfig;
  studioPluginService: StudioPluginService;
  appCtx: AppContext;
  assertPluginActive: (pluginId: string) => void;
  getPluginDataDir: (pluginId: string) => string;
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
  onStateChanged?: (record: StudioPluginRecord) => Promise<void> | void;
  close?: () => Promise<void> | void;
}
