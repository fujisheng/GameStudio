import { EGO_BROWSER_PLUGIN_ID } from "@gamestudio/protocol";
import type { ServerConfig } from "../config.js";
import type { StudioPluginService } from "../services/studio-plugin-service.js";
import type { EgoBrowserPluginHooks } from "./ego-browser/browser-service.js";
import { createEgoBrowserServerPlugin } from "./ego-browser/plugin.js";
import type { StudioPluginHost } from "./host.js";

/** 注册本地扩展插件包（全部通过 StudioPluginHost 统一装配，默认未安装，需在插件商店安装后启用） */
export function registerLocalServerPlugins(
  host: StudioPluginHost,
  deps: {
    config: ServerConfig;
    studioPluginService: StudioPluginService;
    pluginOptions?: Record<string, unknown>;
  },
): void {
  const egoHooks = deps.pluginOptions?.[EGO_BROWSER_PLUGIN_ID] as
    | EgoBrowserPluginHooks
    | undefined;
  host.register(
    createEgoBrowserServerPlugin({
      config: deps.config,
      studioPluginService: deps.studioPluginService,
      hooks: egoHooks,
    }),
  );
}
