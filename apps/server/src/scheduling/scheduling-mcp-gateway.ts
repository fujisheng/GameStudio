import crypto from "node:crypto";
import type http from "node:http";
import type { ProjectEngineType } from "@gamestudio/protocol";
import type { SessionRole } from "./runtime-driver.js";
import {
  AGENT_CLI_FORBIDDEN_ROLES,
  BOT_TOOL_NAMES,
  COORDINATOR_FORBIDDEN_ROLES,
  COORDINATOR_TOOL_NAMES,
  appendPluginAgentPromptHints,
  appendPluginMcpPromptHints,
} from "./mcp-gateway/tool-schemas.js";
import {
  assertLiveWorkerTicket,
  assertProjectAllowed,
  consumePendingInputsGuard,
} from "./mcp-gateway/handlers-worker.js";
import {
  createWorkspaceMcpHandlers,
  executeMcpTool,
} from "./mcp-gateway/tool-registry.js";
import {
  cleanupLocalAgentCliConfig,
  cleanupLocalBrowserCliConfig,
  startGatewayServers,
  stopGatewayServers,
  syncLocalAgentCliConfig,
  syncLocalBrowserCliConfig,
  type McpGatewayTransportHost,
} from "./mcp-gateway/transport.js";
import type {
  McpToolHandlerContext,
  PluginAgentCliProvider,
  PluginMcpProvider,
  PluginMcpRpcHandler,
  McpToolHandler,
  SchedulingMcpCallbacks,
  SchedulingMcpGatewayDeps,
  ScopedAgentTokenRecord,
  ScopedMcpTokenRecord,
} from "./mcp-gateway/types.js";

export {
  BOT_TOOL_NAMES,
  COORDINATOR_TOOL_NAMES,
  appendPluginAgentPromptHints,
  appendPluginMcpPromptHints,
  type PluginAgentCliProvider,
  type PluginMcpProvider,
  type PluginMcpRpcHandler,
  type SchedulingMcpCallbacks,
  type SchedulingMcpGatewayDeps,
  type ScopedAgentTokenRecord,
  type ScopedMcpTokenRecord,
};

/**
 * Loopback-only HTTP MCP & Agent CLI RPC server hosting strictly role-isolated
 * tools for coordinator, worker, and integrator ACP sessions.
 */
export class SchedulingMcpGateway implements McpGatewayTransportHost {
  readonly tokens = new Map<string, ScopedMcpTokenRecord>();
  readonly sseClients = new Set<http.ServerResponse>();
  readonly toolsListedTokens = new Set<string>();
  readonly toolsListedWaiters = new Map<string, Array<(ready: boolean) => void>>();
  readonly callbacks: SchedulingMcpCallbacks;
  readonly pluginMcpProviders = new Map<string, PluginMcpProvider>();
  readonly agentCliProviders = new Map<string, PluginAgentCliProvider>();
  readonly agentCliByRoute = new Map<string, PluginAgentCliProvider>();
  server: http.Server | null = null;
  unixServer: http.Server | null = null;
  unixSocketPath: string | null = null;
  localBrowserCliToken: string | null = null;
  localBrowserCliConfigPath: string | null = null;
  readonly localAgentCliStates = new Map<string, { token: string; configPath: string }>();
  boundPort: number | null = null;

  private botToolHandler:
    | ((session: ScopedMcpTokenRecord, toolName: string, args: Record<string, unknown>) => Promise<unknown>)
    | null = null;
  private readonly handlerContext: McpToolHandlerContext;
  private readonly workspaceToolHandlers: Record<string, McpToolHandler>;

  constructor(readonly deps: SchedulingMcpGatewayDeps) {
    this.callbacks = deps.callbacks ?? {};
    this.workspaceToolHandlers = deps.workspaceManager
      ? createWorkspaceMcpHandlers({
          workspaceManager: deps.workspaceManager,
          resolveProjectRoot: deps.resolveProjectRoot,
          onUpgradeApprovalRequired: deps.onUpgradeApprovalRequired,
        })
      : {};
    this.handlerContext = {
      deps: this.deps,
      callbacks: this.callbacks,
      assertProjectAllowed,
      assertLiveWorkerTicket: (session) => assertLiveWorkerTicket(this.deps.engine, session),
      consumePendingInputsGuard: (ticketId) => consumePendingInputsGuard(this.deps.engine, ticketId),
      grantTokenProjectAccess: (token, projectId) => this.grantTokenProjectAccess(token, projectId),
    };
  }

  setBotToolHandler(
    handler:
      | ((session: ScopedMcpTokenRecord, toolName: string, args: Record<string, unknown>) => Promise<unknown>)
      | null,
  ): void {
    this.botToolHandler = handler;
  }

  /** 注册通用插件 MCP 服务提供方（路径：/mcp/plugins/:pluginId/:token） */
  registerPluginMcpProvider(provider: PluginMcpProvider): void {
    this.pluginMcpProviders.set(provider.pluginId, provider);
  }

  unregisterPluginMcpProvider(pluginId: string): void {
    this.pluginMcpProviders.delete(pluginId);
  }

  /** 注册通用插件 Agent CLI RPC 提供方（路径：/agent/:routeName/rpc） */
  registerAgentCliProvider(provider: PluginAgentCliProvider): void {
    this.agentCliProviders.set(provider.pluginId, provider);
    this.agentCliByRoute.set(provider.routeName, provider);
    if (this.boundPort !== null) {
      if (provider.routeName === "browser") syncLocalBrowserCliConfig(this);
      else if (provider.routeName === "preview") syncLocalAgentCliConfig(this, "preview", "preview-cli.json");
    }
  }

  unregisterAgentCliProvider(pluginId: string): void {
    const existing = this.agentCliProviders.get(pluginId);
    if (!existing) return;
    this.agentCliProviders.delete(pluginId);
    if (this.agentCliByRoute.get(existing.routeName)?.pluginId === pluginId) {
      this.agentCliByRoute.delete(existing.routeName);
      if (existing.routeName === "browser") cleanupLocalBrowserCliConfig(this);
      else cleanupLocalAgentCliConfig(this, existing.routeName);
    }
  }

  isAgentCliAllowedForRole(
    provider: PluginAgentCliProvider,
    role: SessionRole,
  ): boolean {
    if (AGENT_CLI_FORBIDDEN_ROLES.has(role)) return false;
    return provider.allowedRoles.has(role);
  }

  private matchesProjectEngine(
    engineTypes: ReadonlyArray<ProjectEngineType> | undefined,
    ctx?: { projectId?: string; engineType?: ProjectEngineType | null },
  ): boolean {
    if (!engineTypes || engineTypes.length === 0) return true;
    const effectiveEngine =
      ctx?.engineType ??
      (ctx?.projectId ? (this.deps.resolveProjectEngineType?.(ctx.projectId) ?? null) : null);
    if (!effectiveEngine) return true;
    return engineTypes.includes(effectiveEngine);
  }

  listAvailableAgentCliForRole(
    role: SessionRole,
    ctx?: { projectId?: string; engineType?: ProjectEngineType | null },
  ): PluginAgentCliProvider[] {
    if (AGENT_CLI_FORBIDDEN_ROLES.has(role)) return [];
    const out: PluginAgentCliProvider[] = [];
    for (const provider of this.agentCliProviders.values()) {
      if (!this.isAgentCliAllowedForRole(provider, role)) continue;
      if (!this.matchesProjectEngine(provider.engineTypes, ctx)) continue;
      if (!provider.isEnabled()) continue;
      out.push(provider);
    }
    return out;
  }

  getAgentCliEndpoint(routeName: string): string {
    if (this.boundPort === null) {
      throw new Error("SchedulingMcpGateway is not started");
    }
    return `http://127.0.0.1:${this.boundPort}/agent/${encodeURIComponent(routeName)}/rpc`;
  }

  getAgentSocketPath(): string | null {
    return this.unixSocketPath;
  }

  buildAgentCliSessionInjection(
    role: SessionRole,
    token: string,
    ctx: {
      projectId: string;
      engineType?: ProjectEngineType | null;
      ticketId?: string;
      assignmentId?: string;
    },
  ): {
    extraEnv: Record<string, string>;
    prependPathDirs: string[];
    promptHints: string[];
  } {
    const providers = this.listAvailableAgentCliForRole(role, {
      projectId: ctx.projectId,
      engineType: ctx.engineType ?? null,
    });
    if (providers.length === 0 || this.boundPort === null) {
      return { extraEnv: {}, prependPathDirs: [], promptHints: [] };
    }
    const extraEnv: Record<string, string> = {};
    const prependPathDirs: string[] = [];
    const promptHints: string[] = [];
    for (const provider of providers) {
      const endpoint = this.getAgentCliEndpoint(provider.routeName);
      const binDir = provider.resolveBinDir?.();
      if (binDir) prependPathDirs.push(binDir);
      if (provider.buildEnv) {
        Object.assign(
          extraEnv,
          provider.buildEnv({
            endpoint,
            socketPath: this.unixSocketPath,
            token,
            role,
            projectId: ctx.projectId,
            ticketId: ctx.ticketId,
            assignmentId: ctx.assignmentId,
          }),
        );
      }
      const hint = provider.getPromptHint?.(role)?.trim();
      if (hint) promptHints.push(hint);
    }
    return { extraEnv, prependPathDirs, promptHints };
  }

  isPluginMcpAllowedForRole(
    provider: PluginMcpProvider,
    role: SessionRole,
  ): boolean {
    if (COORDINATOR_FORBIDDEN_ROLES.has(role)) return false;
    return provider.allowedRoles.has(role);
  }

  listAvailablePluginMcpServersForRole(
    role: SessionRole,
    ctx?: { projectId?: string; engineType?: ProjectEngineType | null },
  ): Array<{
    pluginId: string;
    serverName: string;
    getUrl: (token: string) => string;
    promptHint: string | null;
  }> {
    const out: Array<{
      pluginId: string;
      serverName: string;
      getUrl: (token: string) => string;
      promptHint: string | null;
    }> = [];
    for (const provider of this.pluginMcpProviders.values()) {
      if (!this.isPluginMcpAllowedForRole(provider, role)) continue;
      if (!this.matchesProjectEngine(provider.engineTypes, ctx)) continue;
      if (!provider.isEnabled()) continue;
      out.push({
        pluginId: provider.pluginId,
        serverName: provider.serverName,
        getUrl: (token: string) => this.getPluginMcpUrl(provider.pluginId, token),
        promptHint: provider.getPromptHint?.(role)?.trim() || null,
      });
    }
    return out;
  }

  getPluginMcpUrl(pluginId: string, token: string): string {
    if (this.boundPort === null) {
      throw new Error("SchedulingMcpGateway is not started");
    }
    return `http://127.0.0.1:${this.boundPort}/mcp/plugins/${encodeURIComponent(pluginId)}/${token}`;
  }

  start(): Promise<{ port: number; baseUrl: string }> {
    return startGatewayServers(this);
  }

  stop(): Promise<void> {
    return stopGatewayServers(this);
  }

  getPort(): number | null {
    return this.boundPort;
  }

  issueToken(params: Omit<ScopedMcpTokenRecord, "token" | "createdAt">): string {
    const token = crypto.randomBytes(24).toString("hex");
    this.tokens.set(token, {
      ...params,
      token,
      createdAt: Date.now(),
    });
    return token;
  }

  updateTokenAllowedProjects(
    token: string,
    allowedProjectIds: Set<string> | null,
  ): void {
    this.updateTokenGlobalContext(token, { allowedProjectIds });
  }

  updateTokenGlobalContext(
    token: string,
    ctx: {
      allowedProjectIds?: Set<string> | null;
      authorUserId?: string | null;
      canManageProjects?: boolean;
      traceId?: string | null;
      rootSpanId?: string | null;
    },
  ): void {
    const rec = this.tokens.get(token);
    if (!rec) return;
    if (ctx.allowedProjectIds !== undefined) {
      rec.allowedProjectIds = ctx.allowedProjectIds;
    }
    if (ctx.authorUserId !== undefined) {
      rec.authorUserId = ctx.authorUserId;
    }
    if (ctx.canManageProjects !== undefined) {
      rec.canManageProjects = ctx.canManageProjects;
    }
    if (ctx.traceId !== undefined) {
      rec.traceId = ctx.traceId;
    }
    if (ctx.rootSpanId !== undefined) {
      rec.rootSpanId = ctx.rootSpanId;
    }
  }

  updateTokenTraceContext(
    token: string,
    ctx: {
      traceId?: string | null;
      rootSpanId?: string | null;
    },
  ): void {
    const rec = this.tokens.get(token);
    if (!rec) return;
    if (ctx.traceId !== undefined) {
      rec.traceId = ctx.traceId;
    }
    if (ctx.rootSpanId !== undefined) {
      rec.rootSpanId = ctx.rootSpanId;
    }
  }

  grantTokenProjectAccess(token: string, projectId: string): void {
    const rec = this.tokens.get(token);
    if (!rec || !projectId) return;
    if (rec.allowedProjectIds instanceof Set) {
      rec.allowedProjectIds.add(projectId);
    }
  }

  revokeToken(token: string): void {
    this.tokens.delete(token);
    this.toolsListedTokens.delete(token);
    const waiters = this.toolsListedWaiters.get(token);
    if (waiters) {
      this.toolsListedWaiters.delete(token);
      for (const resolve of waiters) resolve(false);
    }
  }

  waitForToolsListed(token: string, timeoutMs = 1500): Promise<boolean> {
    if (this.toolsListedTokens.has(token)) {
      return Promise.resolve(true);
    }
    if (!this.tokens.has(token)) {
      return Promise.resolve(false);
    }
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(ok);
      };
      const timer = setTimeout(() => {
        const list = this.toolsListedWaiters.get(token);
        if (list) {
          const next = list.filter((fn) => fn !== done);
          if (next.length > 0) this.toolsListedWaiters.set(token, next);
          else this.toolsListedWaiters.delete(token);
        }
        done(false);
      }, timeoutMs);
      timer.unref?.();

      const existing = this.toolsListedWaiters.get(token) ?? [];
      existing.push(done);
      this.toolsListedWaiters.set(token, existing);
    });
  }

  getHttpMcpUrl(token: string): string {
    if (this.boundPort === null) {
      throw new Error("SchedulingMcpGateway is not started");
    }
    return `http://127.0.0.1:${this.boundPort}/mcp/${token}`;
  }

  executeTool(
    session: ScopedMcpTokenRecord,
    toolName: string,
    rawArgs: Record<string, unknown>,
  ): Promise<unknown> {
    return executeMcpTool(
      this.handlerContext,
      session,
      toolName,
      rawArgs,
      this.botToolHandler,
      this.workspaceToolHandlers,
    );
  }
}
