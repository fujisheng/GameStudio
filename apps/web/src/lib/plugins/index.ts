import {
  defaultGamePreviewPluginRegistry,
  defaultStudioToolPluginRegistry,
} from "./registry";
import { unityGamePreviewPlugin } from "./builtin/UnityGamePreviewPlugin";
import { webGamePreviewPlugin } from "./builtin/WebGamePreviewPlugin";
import { builtinBrowserToolPlugin } from "./browser";
import { builtinGamePreviewLinkHandler } from "./preview-link-handler";

// 注册内置游戏预览插件（按 priority 降序匹配；新增游戏插件可在此注册或通过设置内插件 Store 动态注册）
defaultGamePreviewPluginRegistry
  .register(unityGamePreviewPlugin)
  .register(webGamePreviewPlugin);

// 注册工具插件扩展点适配器（仅在插件商店明确安装并启用后才会激活挂载 UI）
defaultStudioToolPluginRegistry.register(builtinBrowserToolPlugin);

// 注册内置核心超链接处理器（gamestudio://preview/<projectId> / gs://preview/<projectId>）
defaultStudioToolPluginRegistry.registerCoreLinkHandler(
  "builtin:game_preview",
  builtinGamePreviewLinkHandler,
);

export type {
  GamePreviewPlugin,
  GamePreviewStageProps,
  GamePreviewViewport,
  PluginDockPanelProps,
  PluginLinkSurface,
  PluginSettingsPanelProps,
  PreviewToolbarSlots,
  StatusBarItemRenderContext,
  StudioLinkHandlerContribution,
  StudioPreviewToolbarActionContribution,
  StudioRightDockUtilityContribution,
  StudioSidebarNavContribution,
  StudioStatusBarAlignment,
  StudioStatusBarItemContribution,
  StudioToolPlugin,
} from "./types";
export {
  GamePreviewPluginRegistry,
  StudioToolPluginRegistry,
  clearPluginUtilityBadges,
  createDefaultBuiltinPluginRecords,
  createGamePreviewPluginRegistry,
  createStudioToolPluginRegistry,
  defaultGamePreviewPluginRegistry,
  defaultStudioToolPluginRegistry,
  findDisabledMatchingPreviewPlugin,
  resolveActiveGamePreviewPlugin,
  resolveActiveLinkHandler,
  resolveActiveRightDockUtilities,
  resolveActiveStatusBarItems,
  resolveActiveToolPlugins,
  resolvePluginIdForRightDockTab,
  resolveRightDockOpenInputForToolPlugin,
  setPluginUtilityBadge,
  syncToolPluginRightDockPanes,
  useGamePreviewPlugins,
  usePluginUtilityBadges,
  useStatusBarItems,
  useStudioToolPlugins,
  type PluginUtilityBadge,
  type ResolvedGamePreviewPlugin,
  type ResolvedLinkHandler,
  type ResolvedRightDockUtility,
  type ResolvedStatusBarItem,
  type ResolvedStudioToolPlugin,
} from "./registry";
export { unityGamePreviewPlugin } from "./builtin/UnityGamePreviewPlugin";
export { webGamePreviewPlugin } from "./builtin/WebGamePreviewPlugin";
export { createCustomGamePreviewPlugin } from "./builtin/CustomGamePreviewPlugin";
export { builtinBrowserToolPlugin } from "./browser";
export {
  GAME_PREVIEW_LINK_SCHEMES,
  buildGamePreviewHref,
  builtinGamePreviewLinkHandler,
  isGamePreviewLinkUrl,
  parseGamePreviewUrl,
  type ParsedGamePreviewLink,
} from "./preview-link-handler";
