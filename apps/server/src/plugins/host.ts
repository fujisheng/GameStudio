import path from "node:path";
import type { FastifyInstance } from "fastify";
import type { ProjectEngineType, StudioPluginRecord } from "@gamestudio/protocol";
import { AuthError } from "../auth/tokens.js";
import type { ServerConfig } from "../config.js";
import { ServiceError } from "../services/json-helpers.js";
import type { StudioPluginService } from "../services/studio-plugin-service.js";
import type {
  GamePreviewProvider,
  StudioPluginCapabilityTarget,
  StudioPluginHostContext,
  StudioPluginHostRuntimeAdapters,
  StudioPluginImageGenProvider,
  StudioPluginLogger,
  StudioPluginMcpGatewayTarget,
  StudioPluginPublicConfig,
  StudioPluginWsChannelDefinition,
  StudioPluginWsHubTarget,
  StudioServerPlugin,
} from "./types.js";

function createDefaultPluginLogger(pluginId: string): StudioPluginLogger {
  const prefix = `[plugin:${pluginId}]`;
  return {
    info: (msg, meta) => {
      if (meta) console.info(prefix, msg, meta);
      else console.info(prefix, msg);
    },
    warn: (msg, meta) => {
      if (meta) console.warn(prefix, msg, meta);
      else console.warn(prefix, msg);
    },
    error: (msg, meta) => {
      if (meta) console.error(prefix, msg, meta);
      else console.error(prefix, msg);
    },
    debug: (msg, meta) => {
      if (meta) console.debug(prefix, msg, meta);
      else console.debug(prefix, msg);
    },
  };
}

/** 服务端通用插件宿主：统一托管清单同步、窄权上下文、HTTP 路由、WS 通道、MCP/CLI/能力提供方及热卸载生命周期 */
export class StudioPluginHost {
  private readonly plugins = new Map<string, StudioServerPlugin>();
  private readonly disposersByPlugin = new Map<string, Array<() => void>>();
  private readonly previewProviders = new Map<string, GamePreviewProvider>();
  private readonly routesRegisteredPluginIds = new Set<string>();
  private wsHubTarget: StudioPluginWsHubTarget | null = null;
  private capabilityTarget: StudioPluginCapabilityTarget | null = null;

  constructor(
    private readonly config: ServerConfig,
    private readonly studioPluginService: StudioPluginService,
  ) {}

  private addDisposer(pluginId: string, disposer: () => void): () => void {
    let called = false;
    const wrapped = () => {
      if (called) return;
      called = true;
      disposer();
    };
    const list = this.disposersByPlugin.get(pluginId) ?? [];
    list.push(wrapped);
    this.disposersByPlugin.set(pluginId, list);
    return wrapped;
  }

  private buildPublicConfig(): StudioPluginPublicConfig {
    return Object.freeze({
      dataDir: this.config.dataDir,
      host: this.config.host,
      port: this.config.port,
      cookieName: this.config.cookieName,
      sessionTtlSec: this.config.sessionTtlSec,
      cookieSecure: this.config.cookieSecure,
    });
  }

  private registerSingleCapabilityProvider(
    plugin: StudioServerPlugin | undefined,
    pluginId: string,
    ig: StudioPluginImageGenProvider,
    target: StudioPluginCapabilityTarget,
  ): () => void {
    const defaultKind = plugin?.agentCliProvider
      ? "plugin_cli"
      : plugin?.mcpProvider
        ? "plugin_mcp"
        : "custom_provider";
    const dispose = target.registerImageGenProvider({
      id: ig.id?.trim() || `plugin:${pluginId}:image_gen`,
      label: ig.label,
      kind: ig.kind ?? defaultKind,
      ...(ig.providerIds ? { providerIds: ig.providerIds } : {}),
      isAvailable: () => {
        if (!this.studioPluginService.isPluginActive(pluginId)) {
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
    return this.addDisposer(pluginId, dispose);
  }

  register(plugin: StudioServerPlugin): this {
    this.plugins.set(plugin.id, plugin);
    if (plugin.previewProvider) {
      this.registerGamePreviewProvider(plugin.id, plugin.previewProvider);
    }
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

  registerGamePreviewProvider(
    pluginId: string,
    provider: GamePreviewProvider,
  ): () => void {
    this.previewProviders.set(pluginId, provider);
    return this.addDisposer(pluginId, () => {
      if (this.previewProviders.get(pluginId) === provider) {
        this.previewProviders.delete(pluginId);
      }
    });
  }

  getGamePreviewProvider(pluginId: string): GamePreviewProvider | undefined {
    return this.previewProviders.get(pluginId);
  }

  listGamePreviewProviders(): GamePreviewProvider[] {
    return Array.from(this.previewProviders.values());
  }

  findGamePreviewProviderForEngine(
    engineType: ProjectEngineType,
  ): GamePreviewProvider | undefined {
    for (const provider of this.previewProviders.values()) {
      if (provider.engineTypes.includes(engineType)) {
        return provider;
      }
    }
    return undefined;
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

  private registerSingleWsChannel(
    pluginId: string,
    ch: StudioPluginWsChannelDefinition,
    wsHub: StudioPluginWsHubTarget,
  ): () => void {
    wsHub.registerPluginWsChannel({
      pluginId,
      channel: ch.channel,
      isActive: () =>
        this.plugins.has(pluginId) &&
        this.studioPluginService.isPluginActive(pluginId),
      onConnect: (ws, user, searchParams) =>
        ch.onConnect({
          user,
          ws,
          pluginId,
          channel: ch.channel,
          searchParams,
        }),
    });
    return this.addDisposer(pluginId, () => {
      wsHub.unregisterPluginWsChannel(pluginId, ch.channel);
    });
  }

  attachWsChannels(wsHub: StudioPluginWsHubTarget): void {
    this.wsHubTarget = wsHub;
    for (const plugin of this.listPlugins()) {
      if (plugin.attachWsBroadcaster) {
        plugin.attachWsBroadcaster((badge) => {
          if (!this.plugins.has(plugin.id)) return;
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
        this.registerSingleWsChannel(plugin.id, ch, wsHub);
      }
    }
  }

  attachMcpProviders(mcpGateway: StudioPluginMcpGatewayTarget): void {
    for (const plugin of this.listPlugins()) {
      if (!plugin.mcpProvider) continue;
      const provider = plugin.mcpProvider;
      mcpGateway.registerPluginMcpProvider({
        pluginId: plugin.id,
        serverName: provider.serverName,
        allowedRoles: provider.allowedRoles,
        ...(provider.engineTypes ?? plugin.manifest.engineTypes
          ? { engineTypes: provider.engineTypes ?? plugin.manifest.engineTypes }
          : {}),
        isEnabled: () =>
          this.plugins.has(plugin.id) &&
          this.studioPluginService.isPluginActive(plugin.id) &&
          provider.isEnabled(),
        handleRpc: (body, caller) => provider.handleRpc(body, caller),
        ...(provider.getPromptHint ? { getPromptHint: provider.getPromptHint } : {}),
      });
      this.addDisposer(plugin.id, () => {
        mcpGateway.unregisterPluginMcpProvider(plugin.id);
      });
    }
  }

  attachAgentCliProviders(mcpGateway: StudioPluginMcpGatewayTarget): void {
    for (const plugin of this.listPlugins()) {
      if (!plugin.agentCliProvider) continue;
      const provider = plugin.agentCliProvider;
      mcpGateway.registerAgentCliProvider({
        pluginId: plugin.id,
        routeName: provider.routeName,
        commandName: provider.commandName,
        allowedRoles: provider.allowedRoles,
        ...(provider.engineTypes ?? plugin.manifest.engineTypes
          ? { engineTypes: provider.engineTypes ?? plugin.manifest.engineTypes }
          : {}),
        isPluginActive: () =>
          this.plugins.has(plugin.id) &&
          this.studioPluginService.isPluginActive(plugin.id),
        isEnabled: () =>
          this.plugins.has(plugin.id) &&
          this.studioPluginService.isPluginActive(plugin.id) &&
          provider.isEnabled(),
        handleAgentRpc: (body, caller) => provider.handleAgentRpc(body, caller),
        ...(provider.getPromptHint ? { getPromptHint: provider.getPromptHint } : {}),
        ...(provider.resolveBinDir ? { resolveBinDir: provider.resolveBinDir } : {}),
        ...(provider.buildEnv ? { buildEnv: provider.buildEnv } : {}),
      });
      this.addDisposer(plugin.id, () => {
        mcpGateway.unregisterAgentCliProvider(plugin.id);
      });
    }
  }

  attachCapabilityProviders(target: StudioPluginCapabilityTarget): void {
    this.capabilityTarget = target;
    for (const plugin of this.listPlugins()) {
      const ig = plugin.imageGenProvider;
      if (!ig) continue;
      this.registerSingleCapabilityProvider(plugin, plugin.id, ig, target);
    }
  }

  async registerAllRoutes(
    app: FastifyInstance,
    adapters: StudioPluginHostRuntimeAdapters,
  ): Promise<void> {
    const publicConfig = this.buildPublicConfig();

    for (const plugin of this.listPlugins()) {
      if (!plugin.registerRoutes) continue;
      if (this.routesRegisteredPluginIds.has(plugin.id)) continue;
      this.routesRegisteredPluginIds.add(plugin.id);

      const routeGate = { active: true };
      this.addDisposer(plugin.id, () => {
        routeGate.active = false;
      });

      const hostCtx: StudioPluginHostContext = {
        config: publicConfig,
        logger: adapters.logger ?? createDefaultPluginLogger(plugin.id),
        auth: {
          requireUserSession: () => adapters.requireUserSession(),
          hasPermission: (user, permission, projectId) =>
            adapters.authService.hasPermission(
              user,
              permission,
              projectId ?? undefined,
            ),
          assertPermission: (user, permission, projectId) => {
            if (
              !adapters.authService.hasPermission(
                user,
                permission,
                projectId ?? undefined,
              )
            ) {
              throw new AuthError(
                `Permission '${permission}' denied`,
                403,
                "FORBIDDEN",
              );
            }
          },
        },
        projectAccess: {
          canUserAccessProject: (user, projectId) =>
            adapters.authService.canUserAccessProject(user, projectId),
          assertProjectVisible: (user, projectId) => {
            if (!adapters.authService.canUserAccessProject(user, projectId)) {
              throw new AuthError(
                `Project '${projectId}' access denied`,
                403,
                "FORBIDDEN",
              );
            }
          },
          getProjectMeta: (projectId) => adapters.getProjectMeta(projectId),
        },
        pluginConfig: {
          getPluginConfig: (targetPluginId = plugin.id) =>
            this.studioPluginService.getPlugin(targetPluginId)?.config ?? {},
          getProjectConfig: (projectId, targetPluginId = plugin.id) =>
            this.studioPluginService.getProjectPluginConfig(
              projectId,
              targetPluginId,
            ),
          setProjectConfig: (projectId, patch, options) =>
            this.studioPluginService.setProjectPluginConfig(
              projectId,
              options?.pluginId ?? plugin.id,
              patch,
              options?.replace !== undefined ? { replace: options.replace } : undefined,
            ),
        },
        previewService: {
          registerProvider: (provider) =>
            this.registerGamePreviewProvider(plugin.id, provider),
          getProvider: (targetPluginId) =>
            this.getGamePreviewProvider(targetPluginId),
          listProviders: () => this.listGamePreviewProviders(),
        },
        registerRoutes: async (callback) => {
          await app.register(async (subApp) => {
            subApp.addHook("onRequest", async (_req, reply) => {
              if (!routeGate.active) {
                return reply.status(410).send({
                  error: "PLUGIN_UNLOADED",
                  message: `Plugin '${plugin.id}' has been unloaded`,
                });
              }
            });
            await callback(subApp);
          });
        },
        registerWsChannel: (def) => {
          if (!this.wsHubTarget) {
            return () => undefined;
          }
          return this.registerSingleWsChannel(plugin.id, def, this.wsHubTarget);
        },
        registerCapabilityProvider: (provider) => {
          if (!this.capabilityTarget) {
            return () => undefined;
          }
          return this.registerSingleCapabilityProvider(
            plugin,
            plugin.id,
            provider,
            this.capabilityTarget,
          );
        },
        assertPluginActive: (targetPluginId = plugin.id) =>
          this.assertPluginActive(targetPluginId),
        getPluginDataDir: (targetPluginId = plugin.id) =>
          this.getPluginDataDir(targetPluginId),
      };

      await app.register(async (pluginApp) => {
        pluginApp.addHook("onRequest", async (_req, reply) => {
          if (!routeGate.active) {
            return reply.status(410).send({
              error: "PLUGIN_UNLOADED",
              message: `Plugin '${plugin.id}' has been unloaded`,
            });
          }
        });
        await plugin.registerRoutes!(pluginApp, hostCtx);
      });
    }
  }

  async notifyPluginStateChanged(record: StudioPluginRecord): Promise<void> {
    const plugin = this.plugins.get(record.manifest.id);
    if (!plugin?.onStateChanged) return;
    await plugin.onStateChanged(record);
  }

  /** 热卸载插件：逆序执行所有 disposer（路由闸门/WS/MCP/CLI/能力源/预览提供方）并调用 onUninstall/close */
  async unloadPlugin(pluginId: string): Promise<{
    unloaded: boolean;
    disposedCount: number;
  }> {
    const plugin = this.plugins.get(pluginId);
    const disposers = this.disposersByPlugin.get(pluginId) ?? [];
    this.plugins.delete(pluginId);
    this.disposersByPlugin.delete(pluginId);
    this.routesRegisteredPluginIds.delete(pluginId);

    let disposedCount = 0;
    for (let i = disposers.length - 1; i >= 0; i -= 1) {
      try {
        disposers[i]!();
        disposedCount += 1;
      } catch {
        // Continue releasing remaining resources during hot unload
      }
    }

    const previewProvider = this.previewProviders.get(pluginId);
    if (previewProvider) {
      this.previewProviders.delete(pluginId);
    }

    const previewToClose = plugin?.previewProvider ?? previewProvider;
    if (previewToClose?.close) {
      await Promise.resolve(previewToClose.close()).catch(() => undefined);
    }
    if (plugin?.onUninstall) {
      await Promise.resolve(plugin.onUninstall()).catch(() => undefined);
    }
    if (plugin?.close) {
      await Promise.resolve(plugin.close()).catch(() => undefined);
    }

    return {
      unloaded: Boolean(plugin || disposedCount > 0 || previewProvider),
      disposedCount,
    };
  }

  async closeAll(): Promise<void> {
    const activePlugins = this.listPlugins();
    await Promise.allSettled(
      activePlugins.map(async (plugin) => {
        if (plugin.close) {
          await plugin.close();
        }
      }),
    );

    for (const [pluginId, disposers] of Array.from(this.disposersByPlugin.entries())) {
      this.disposersByPlugin.delete(pluginId);
      for (let i = disposers.length - 1; i >= 0; i -= 1) {
        try {
          disposers[i]!();
        } catch {
          // ignore cleanup failures during shutdown
        }
      }
    }
    this.plugins.clear();
    this.previewProviders.clear();
    this.routesRegisteredPluginIds.clear();
  }
}
