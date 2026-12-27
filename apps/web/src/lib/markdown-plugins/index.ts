import { attachmentLinkPlugin } from "./builtin/AttachmentLinkPlugin";
import { calloutPlugin } from "./builtin/CalloutPlugin";
import { codeScriptPlugin } from "./builtin/CodeScriptPlugin";
import { diagramPlugin } from "./builtin/DiagramPlugin";
import { mathPlugin } from "./builtin/MathPlugin";
import { mediaPlayerPlugin } from "./builtin/MediaPlugin";
import { defaultMarkdownPluginRegistry } from "./registry";

// 注册全部内置 Markdown 渲染插件（按 priority 从高到低匹配，新增能力只需新增插件文件并 register）
defaultMarkdownPluginRegistry
  .register(diagramPlugin)
  .register(mediaPlayerPlugin)
  .register(calloutPlugin)
  .register(mathPlugin)
  .register(attachmentLinkPlugin)
  .register(codeScriptPlugin);

export type {
  MarkdownBlockRenderProps,
  MarkdownBlockquoteRenderProps,
  MarkdownImageRenderProps,
  MarkdownInlineCodeRenderProps,
  MarkdownLinkRenderProps,
  MarkdownPluginCategory,
  MarkdownPluginSnapshot,
  MarkdownRenderContext,
  MarkdownRendererPlugin,
  MarkdownSurface,
} from "./types";
export {
  MARKDOWN_PLUGINS_STORAGE_KEY,
  MarkdownPluginRegistry,
  clearLegacyMarkdownPluginOverrides,
  collectPendingLegacyMarkdownPluginMigrations,
  computeLegacyMarkdownPluginMigrations,
  createMarkdownPluginRegistry,
  defaultMarkdownPluginRegistry,
  extractMarkdownPluginEnabledStates,
  readLegacyMarkdownPluginOverrides,
  useMarkdownPlugins,
  type MarkdownPluginMigrationPatch,
  type MarkdownPluginSyncSourceRecord,
  type ResolvedPluginMatch,
} from "./registry";
export { PluginErrorBoundary, PluginSlot } from "./PluginErrorBoundary";
export {
  classifyMediaUrl,
  extractResourceExtension,
  extractResourceFileName,
  isSafeUrl,
  resolveMarkdownResourceUrl,
  resolveWorkspaceRelativePath,
  type ClassifiedMediaKind,
} from "./resource-resolver";
export {
  VideoMediaCard,
  AudioMediaCard,
  ImageMediaCard,
  mediaPlayerPlugin,
} from "./builtin/MediaPlugin";
export { diagramPlugin } from "./builtin/DiagramPlugin";
export { codeScriptPlugin } from "./builtin/CodeScriptPlugin";
export { calloutPlugin } from "./builtin/CalloutPlugin";
export { mathPlugin } from "./builtin/MathPlugin";
export { attachmentLinkPlugin } from "./builtin/AttachmentLinkPlugin";
