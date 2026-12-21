import path from "node:path";
import type { FastifyInstance } from "fastify";
import type { StudioPluginRecord } from "@gamestudio/protocol";
import type { ServerConfig } from "../config.js";
import type { AppContext } from "../http/middleware.js";
import type { WsHub } from "../realtime/ws-hub.js";
import type { ImageGenCapabilityProvider } from "../scheduling/image-gen-providers.js";
import type { SchedulingMcpGateway } from "../scheduling/scheduling-mcp-gateway.js";
import { ServiceError } from "../services/json-helpers.js";
import type { StudioPluginService } from "../services/studio-plugin-service.js";
import type { StudioPluginHostContext, StudioServerPlugin } from "./types.js";

/** 服务端通用插件宿主：统一托管清单同步、HTTP 路由、WS 通道、MCP 提供方及生命周期回调 */
export class StudioPluginHost {
  private readonly plugins = new Map<string, StudioServerPlugin>();

  constructor(
    private readonly config: ServerConfig,
    private readonly studioPluginService: StudioPluginService,
  ) {}

  register(plugin: StudioServerPlugin): this {
    this.plugins.set(plugin.id, plugin);
    return this;
  }

  getPlugin<T extends StudioServerPlugin = StudioServerPlugin>(
    pluginId: string,
  ): T | undefined {
    return this.plugins.get(pluginId) as T | undefined;
  }

  listPlugins(): StudioServerPlugin[] {
    return Array.from(this.plugins.values());
  }

  getPluginDataDir(pluginId: string): string {
    return path.join(this.config.dataDir, "plugins", pluginId);
  }

  assertPluginActive(pluginId: string): void {
    const rec = this.studioPluginService.getPlugin(pluginId);
    if (!rec || !rec.installed || !rec.enabled) {
      throw new ServiceError(
        `插件 '${pluginId}' 未安装或已禁用，请在设置中心的「插件与扩展」启用。`,
        403,
        "PLUGIN_DISABLED",
      );
    }
  }

  syncManifestsToStore(): void {
    const manifests = this.listPlugins().map((p) => p.manifest);
    if (manifests.length === 0) return;

    const sanitizeConfigKeysByPluginId: Record<string, ReadonlyArray<string>> = {};
    for (const plugin of this.listPlugins()) {
      if (plugin.deprecatedConfigKeys && plugin.deprecatedConfigKeys.length > 0) {
        sanitizeConfigKeysByPluginId[plugin.id] = plugin.deprecatedConfigKeys;
      }
    }
    this.studioPluginService.syncPluginManifests(manifests, {
      sanitizeConfigKeysByPluginId,
    });
  }

  attachWsChannels(wsHub: WsHub): void {
    for (const plugin of this.listPlugins()) {
      if (plugin.attachWsBroadcaster) {
        plugin.attachWsBroadcaster((badge) => {
          wsHub.broadcastToWeb(null, {
            type: "plugin.badge_updated",
            pluginId: plugin.id,
            count: Math.max(0, Math.floor(badge.count)),
            ...(badge.tone ? { tone: badge.tone } : {}),
            ...(badge.label ? { label: badge.label } : {}),
            ts: Date.now(),
          });
        });
      }
      if (!plugin.wsChannels || plugin.wsChannels.length === 0) continue;
      for (const ch of plugin.wsChannels) {
        wsHub.registerPluginWsChannel({
          pluginId: plugin.id,
          channel: ch.channel,
          isActive: () => this.studioPluginService.isPluginActive(plugin.id),
          onConnect: (ws, user, searchParams) =>
            ch.onConnect({
              user,
              ws,
              pluginId: plugin.id,
              channel: ch.channel,
              searchParams,
            }),
        });
      }
    }
  }

  attachMcpProviders(mcpGateway: SchedulingMcpGateway): void {
    for (const plugin of this.listPlugins()) {
      if (!plugin.mcpProvider) continue;
      const provider = plugin.mcpProvider;
      mcpGateway.registerPluginMcpProvider({
        pluginId: plugin.id,
        serverName: provider.serverName,
        allowedRoles: provider.allowedRoles,
        isEnabled: () =>
          this.studioPluginService.isPluginActive(plugin.id) &&
          provider.isEnabled(),
        handleRpc: (body, caller) => provider.handleRpc(body, caller),
        ...(provider.getPromptHint ? { getPromptHint: provider.getPromptHint } : {}),
      });
    }
  }

  attachAgentCliProviders(mcpGateway: SchedulingMcpGateway): void {
    for (const plugin of this.listPlugins()) {
      if (!plugin.agentCliProvider) continue;
      const provider = plugin.agentCliProvider;
      mcpGateway.registerAgentCliProvider({
        pluginId: plugin.id,
        routeName: provider.routeName,
        commandName: provider.commandName,
        allowedRoles: provider.allowedRoles,
        isPluginActive: () => this.studioPluginService.isPluginActive(plugin.id),
        isEnabled: () =>
          this.studioPluginService.isPluginActive(plugin.id) &&
          provider.isEnabled(),
        handleAgentRpc: (body, caller) => provider.handleAgentRpc(body, caller),
        ...(provider.getPromptHint ? { getPromptHint: provider.getPromptHint } : {}),
        ...(provider.resolveBinDir ? { resolveBinDir: provider.resolveBinDir } : {}),
        ...(provider.buildEnv ? { buildEnv: provider.buildEnv } : {}),
      });
    }
  }

  attachCapabilityProviders(target: {
    registerImageGenProvider: (provider: ImageGenCapabilityProvider) => () => void;
  }): void {
    for (const plugin of this.listPlugins()) {
      const ig = plugin.imageGenProvider;
      if (!ig) continue;
      const defaultKind = plugin.agentCliProvider
        ? "plugin_cli"
        : plugin.mcpProvider
          ? "plugin_mcp"
          : "custom_provider";
      target.registerImageGenProvider({
        id: ig.id?.trim() || `plugin:${plugin.id}:image_gen`,
        label: ig.label,
        kind: ig.kind ?? defaultKind,
        ...(ig.providerIds ? { providerIds: ig.providerIds } : {}),
        isAvailable: () => {
          if (!this.studioPluginService.isPluginActive(plugin.id)) {
            return false;
          }
          try {
            return Boolean(ig.isAvailable());
          } catch {
            return false;
          }
        },
        ...(ig.getExecutionHint ? { getExecutionHint: ig.getExecutionHint } : {}),
      });
    }
  }

  async registerAllRoutes(
    app: FastifyInstance,
    appCtx: AppContext,
  ): Promise<void> {
    const hostCtx: StudioPluginHostContext = {
      config: this.config,
      studioPluginService: this.studioPluginService,
      appCtx,
      assertPluginActive: (id) => this.assertPluginActive(id),
      getPluginDataDir: (id) => this.getPluginDataDir(id),
    };
    for (const plugin of this.listPlugins()) {
      if (plugin.registerRoutes) {
        await plugin.registerRoutes(app, hostCtx);
      }
    }
  }

  async notifyPluginStateChanged(record: StudioPluginRecord): Promise<void> {
    const plugin = this.plugins.get(record.manifest.id);
    if (!plugin?.onStateChanged) return;
    await plugin.onStateChanged(record);
  }

  async closeAll(): Promise<void> {
    await Promise.allSettled(
      this.listPlugins().map(async (plugin) => {
        if (plugin.close) {
          await plugin.close();
        }
      }),
    );
  }
}
