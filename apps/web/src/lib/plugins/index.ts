import { defaultGamePreviewPluginRegistry } from "./registry";
import { unityGamePreviewPlugin } from "./builtin/UnityGamePreviewPlugin";
import { webGamePreviewPlugin } from "./builtin/WebGamePreviewPlugin";

// 注册内置游戏预览插件（按 priority 降序匹配；新增游戏插件可在此注册或通过设置内插件 Store 动态注册）
defaultGamePreviewPluginRegistry
  .register(unityGamePreviewPlugin)
  .register(webGamePreviewPlugin);

export type {
  GamePreviewPlugin,
  GamePreviewStageProps,
  GamePreviewViewport,
} from "./types";
export {
  GamePreviewPluginRegistry,
  createDefaultBuiltinPluginRecords,
  createGamePreviewPluginRegistry,
  defaultGamePreviewPluginRegistry,
  findDisabledMatchingPreviewPlugin,
  resolveActiveGamePreviewPlugin,
  useGamePreviewPlugins,
  type ResolvedGamePreviewPlugin,
} from "./registry";
export { unityGamePreviewPlugin } from "./builtin/UnityGamePreviewPlugin";
export { webGamePreviewPlugin } from "./builtin/WebGamePreviewPlugin";
export { createCustomGamePreviewPlugin } from "./builtin/CustomGamePreviewPlugin";
