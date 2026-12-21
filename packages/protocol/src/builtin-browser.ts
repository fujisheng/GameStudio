import { z } from "zod";

export const BUILTIN_BROWSER_PLUGIN_ID = "gs.browser";
export const BUILTIN_BROWSER_API_PREFIX = "/api/plugins/gs.browser";
export const BUILTIN_BROWSER_WS_PATH = "/ws/plugins/gs.browser/stream";
export const BUILTIN_BROWSER_USER_SPACE_ID = "space-user";

/** 内置浏览器视口预设 */
export const BuiltinBrowserViewportPresetSchema = z.enum([
  "desktop",
  "tablet",
  "mobile",
]);
export type BuiltinBrowserViewportPreset = z.infer<
  typeof BuiltinBrowserViewportPresetSchema
>;

/** 插件自有独立浏览器内核准备状态 */
export const BuiltinBrowserRuntimeStatusSchema = z.enum([
  "not_installed",
  "downloading",
  "extracting",
  "ready",
  "error",
]);
export type BuiltinBrowserRuntimeStatus = z.infer<
  typeof BuiltinBrowserRuntimeStatusSchema
>;

/** 独立浏览器内核类型（默认使用完整 Chrome for Testing `chrome`，Electron 桌面端使用 `electron`） */
export const BuiltinBrowserEngineKindSchema = z.enum([
  "chrome",
  "chrome-headless-shell",
  "electron",
]);
export type BuiltinBrowserEngineKind = z.infer<
  typeof BuiltinBrowserEngineKindSchema
>;

/** 浏览器画面渲染模式（串流画布 vs Electron 原生直渲 WebContentsView） */
export const BuiltinBrowserRenderModeSchema = z.enum(["stream", "direct"]);
export type BuiltinBrowserRenderMode = z.infer<
  typeof BuiltinBrowserRenderModeSchema
>;

/** 浏览器底层引擎模式（独立便携 Chromium vs Electron 原生桥接） */
export const BuiltinBrowserEngineModeSchema = z.enum([
  "standalone-chromium",
  "electron-native",
]);
export type BuiltinBrowserEngineMode = z.infer<
  typeof BuiltinBrowserEngineModeSchema
>;

/** 独立浏览器启动模式（后台无头 / 可见登录窗口） */
export const BuiltinBrowserLaunchModeSchema = z.enum(["headless", "headed"]);
export type BuiltinBrowserLaunchMode = z.infer<
  typeof BuiltinBrowserLaunchModeSchema
>;

/** 独立便携内核（Chrome for Testing chrome）下载源 */
export const BuiltinBrowserMirrorSourceSchema = z.enum([
  "auto",
  "npmmirror",
  "official",
  "custom",
]);
export type BuiltinBrowserMirrorSource = z.infer<
  typeof BuiltinBrowserMirrorSourceSchema
>;

/** 插件自有独立隔离内核状态信息（绝不引用本机已安装浏览器） */
export const BuiltinBrowserRuntimeInfoSchema = z.object({
  status: BuiltinBrowserRuntimeStatusSchema,
  ready: z.boolean(),
  engine: BuiltinBrowserEngineKindSchema.optional(),
  managedDir: z.string(),
  executablePath: z.string().nullable(),
  version: z.string().nullable(),
  platform: z.string(),
  channel: z.string().default("Stable"),
  source: z.string().nullable(),
  progressPercent: z.number().min(0).max(100).default(0),
  downloadedBytes: z.number().int().nonnegative().default(0),
  totalBytes: z.number().int().nonnegative().nullable().default(null),
  error: z.string().nullable().default(null),
  isolationNote: z.string(),
});
export type BuiltinBrowserRuntimeInfo = z.infer<
  typeof BuiltinBrowserRuntimeInfoSchema
>;

/** 准备/下载插件自有独立便携内核请求体 */
export const BuiltinBrowserProvisionBodySchema = z.object({
  mirror: BuiltinBrowserMirrorSourceSchema.optional(),
  customMirrorUrl: z.string().trim().max(500).optional(),
  version: z.string().trim().max(64).optional(),
  forceReinstall: z.boolean().optional().default(false),
});
export type BuiltinBrowserProvisionBody = z.infer<
  typeof BuiltinBrowserProvisionBodySchema
>;

/** 内置浏览器标签页快照 */
export const BuiltinBrowserTabSchema = z.object({
  id: z.string(),
  label: z.string().optional(),
  openerLabel: z.string().nullable().optional(),
  title: z.string(),
  url: z.string(),
  active: z.boolean(),
  loading: z.boolean().default(false),
  canGoBack: z.boolean().default(false),
  canGoForward: z.boolean().default(false),
});
export type BuiltinBrowserTab = z.infer<typeof BuiltinBrowserTabSchema>;

/** 浏览空间类型（用户自有空间 vs AI 后台空间） */
export const BuiltinBrowserSpaceKindSchema = z.enum(["user", "agent"]);
export type BuiltinBrowserSpaceKind = z.infer<
  typeof BuiltinBrowserSpaceKindSchema
>;

/** 浏览空间所有权状态 */
export const BuiltinBrowserSpaceOwnershipSchema = z.enum([
  "user",
  "agent",
  "agentDelegatedToUser",
]);
export type BuiltinBrowserSpaceOwnership = z.infer<
  typeof BuiltinBrowserSpaceOwnershipSchema
>;

/** 浏览空间生命周期状态 */
export const BuiltinBrowserSpaceStatusSchema = z.enum([
  "active",
  "handoff_pending",
  "finished",
]);
export type BuiltinBrowserSpaceStatus = z.infer<
  typeof BuiltinBrowserSpaceStatusSchema
>;

/** 独立浏览空间快照 */
export const BuiltinBrowserSpaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: BuiltinBrowserSpaceKindSchema,
  ownership: BuiltinBrowserSpaceOwnershipSchema,
  status: BuiltinBrowserSpaceStatusSchema,
  isolated: z.boolean().default(false),
  browserContextId: z.string().nullable().default(null),
  activeTabId: z.string().nullable(),
  tabs: z.array(BuiltinBrowserTabSchema),
  handoffReason: z.string().nullable().default(null),
  userTakeoverActive: z.boolean().default(false),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type BuiltinBrowserSpace = z.infer<typeof BuiltinBrowserSpaceSchema>;

/** 页面控制台日志条目 */
export const BuiltinBrowserConsoleEntrySchema = z.object({
  id: z.string(),
  tabId: z.string(),
  level: z.enum(["log", "info", "warn", "error", "debug"]),
  text: z.string(),
  source: z.string().nullable().default(null),
  timestamp: z.number(),
});
export type BuiltinBrowserConsoleEntry = z.infer<
  typeof BuiltinBrowserConsoleEntrySchema
>;

/** 语义快照节点（支持 @ref 定向操作，人与 AI 共享） */
export const BuiltinBrowserSnapshotNodeSchema = z.object({
  ref: z.string(),
  role: z.string(),
  name: z.string(),
  value: z.string().optional(),
  backendDOMNodeId: z.number().int().optional(),
  interactive: z.boolean().default(false),
});
export type BuiltinBrowserSnapshotNode = z.infer<
  typeof BuiltinBrowserSnapshotNodeSchema
>;

/** 页面语义快照结果 */
export const BuiltinBrowserSnapshotSchema = z.object({
  tabId: z.string(),
  url: z.string(),
  title: z.string(),
  capturedAt: z.number(),
  text: z.string(),
  nodes: z.array(BuiltinBrowserSnapshotNodeSchema),
});
export type BuiltinBrowserSnapshot = z.infer<
  typeof BuiltinBrowserSnapshotSchema
>;

/** 内置浏览器视口尺寸 */
export const BuiltinBrowserViewportSchema = z.object({
  width: z.number().int().min(320).max(2560),
  height: z.number().int().min(240).max(1600),
  deviceScaleFactor: z.number().min(1).max(3).default(1),
  preset: BuiltinBrowserViewportPresetSchema.default("desktop"),
});
export type BuiltinBrowserViewport = z.infer<
  typeof BuiltinBrowserViewportSchema
>;

/** gs-browser CLI 接入元数据 */
export const BuiltinBrowserCliInfoSchema = z.object({
  enabled: z.boolean(),
  autoInjectWorkerCli: z.boolean(),
  commandName: z.string(),
  agentEndpointPath: z.string(),
  shareUserSessionByDefault: z.boolean(),
});
export type BuiltinBrowserCliInfo = z.infer<typeof BuiltinBrowserCliInfoSchema>;

/** Agent Browser RPC 请求体 */
export const BuiltinBrowserAgentRpcRequestSchema = z.object({
  op: z.string().trim().min(1).max(64),
  params: z.record(z.unknown()).optional(),
});
export type BuiltinBrowserAgentRpcRequest = z.infer<
  typeof BuiltinBrowserAgentRpcRequestSchema
>;

/** CLI 末行空间摘要结构 */
export const BuiltinBrowserSpaceSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: BuiltinBrowserSpaceKindSchema,
  status: BuiltinBrowserSpaceStatusSchema,
  ownership: BuiltinBrowserSpaceOwnershipSchema,
  isolated: z.boolean(),
  pages: z.array(
    z.object({
      label: z.string(),
      tabId: z.string(),
      title: z.string(),
      url: z.string(),
      active: z.boolean(),
      openerLabel: z.string().nullable().optional(),
    }),
  ),
});
export type BuiltinBrowserSpaceSummary = z.infer<
  typeof BuiltinBrowserSpaceSummarySchema
>;

/** 内置浏览器插件完整运行状态（严格自托管独立实例） */
export const BuiltinBrowserStatusResponseSchema = z.object({
  pluginId: z.string(),
  pluginInstalled: z.boolean(),
  pluginEnabled: z.boolean(),
  running: z.boolean(),
  status: z.enum(["stopped", "starting", "running", "error"]),
  mode: BuiltinBrowserLaunchModeSchema.optional(),
  error: z.string().nullable(),
  instanceId: z.string().nullable(),
  cdpWsUrl: z.string().nullable(),
  profileDir: z.string(),
  profileSizeBytes: z.number().int().nonnegative().optional(),
  runtime: BuiltinBrowserRuntimeInfoSchema,
  activeTabId: z.string().nullable(),
  tabs: z.array(BuiltinBrowserTabSchema),
  spaces: z.array(BuiltinBrowserSpaceSchema).optional(),
  watchedSpaceId: z.string().nullable().optional(),
  pendingHandoffCount: z.number().int().nonnegative().optional(),
  viewport: BuiltinBrowserViewportSchema,
  screencastActive: z.boolean(),
  connectedClients: z.number().int().nonnegative(),
  consoleCount: z.number().int().nonnegative(),
  renderMode: BuiltinBrowserRenderModeSchema.optional(),
  engineMode: BuiltinBrowserEngineModeSchema.optional(),
  devToolsOpen: z.boolean().optional(),
  bridgeConnected: z.boolean().optional(),
  cli: BuiltinBrowserCliInfoSchema.optional(),
});
export type BuiltinBrowserStatusResponse = z.infer<
  typeof BuiltinBrowserStatusResponseSchema
>;

/** Electron 原生浏览器 loopback 桥接注册请求体 */
export const BuiltinBrowserElectronBridgeRegisterBodySchema = z.object({
  url: z.string().trim().min(1).max(256),
  token: z.string().trim().min(16).max(256),
  bridgeId: z.string().trim().min(1).max(128),
  profileDir: z.string().trim().min(1).max(1024),
  electronVersion: z.string().trim().max(64).optional(),
  chromiumVersion: z.string().trim().max(64).optional(),
});
export type BuiltinBrowserElectronBridgeRegisterBody = z.infer<
  typeof BuiltinBrowserElectronBridgeRegisterBodySchema
>;

/** Electron 原生浏览器 loopback 桥接注销请求体 */
export const BuiltinBrowserElectronBridgeUnregisterBodySchema = z.object({
  bridgeId: z.string().trim().min(1).max(128).optional(),
});
export type BuiltinBrowserElectronBridgeUnregisterBody = z.infer<
  typeof BuiltinBrowserElectronBridgeUnregisterBodySchema
>;

/** 重置独立浏览器 Profile 响应体 */
export const BuiltinBrowserResetProfileResponseSchema = z.object({
  ok: z.literal(true),
  profileDir: z.string(),
  status: BuiltinBrowserStatusResponseSchema,
});
export type BuiltinBrowserResetProfileResponse = z.infer<
  typeof BuiltinBrowserResetProfileResponseSchema
>;

/** 启动独立内置浏览器请求体 */
export const BuiltinBrowserLaunchBodySchema = z.object({
  url: z.string().trim().max(4096).optional(),
  viewport: BuiltinBrowserViewportSchema.partial().optional(),
  autoProvision: z.boolean().optional(),
  mode: BuiltinBrowserLaunchModeSchema.optional(),
});
export type BuiltinBrowserLaunchBody = z.infer<
  typeof BuiltinBrowserLaunchBodySchema
>;

/** 打开可见登录窗口请求体 */
export const BuiltinBrowserLoginWindowBodySchema = z.object({
  url: z.string().trim().max(4096).optional(),
});
export type BuiltinBrowserLoginWindowBody = z.infer<
  typeof BuiltinBrowserLoginWindowBodySchema
>;

/** Playwright 兼容 Cookie 结构 */
export const BuiltinBrowserCookieSchema = z.object({
  name: z.string().min(1),
  value: z.string(),
  domain: z.string().optional(),
  path: z.string().default("/"),
  expires: z.number().optional(),
  httpOnly: z.boolean().optional(),
  secure: z.boolean().optional(),
  sameSite: z.enum(["Strict", "Lax", "None"]).optional(),
  url: z.string().optional(),
});
export type BuiltinBrowserCookie = z.infer<typeof BuiltinBrowserCookieSchema>;

/** 单 Origin 的 localStorage 条目集合 */
export const BuiltinBrowserOriginLocalStorageSchema = z.object({
  origin: z.string().trim().min(1),
  localStorage: z.array(
    z.object({
      name: z.string(),
      value: z.string(),
    }),
  ),
});
export type BuiltinBrowserOriginLocalStorage = z.infer<
  typeof BuiltinBrowserOriginLocalStorageSchema
>;

/** Playwright 兼容 storageState.json 会话状态 */
export const BuiltinBrowserStorageStateSchema = z.object({
  cookies: z.array(BuiltinBrowserCookieSchema).default([]),
  origins: z.array(BuiltinBrowserOriginLocalStorageSchema).default([]),
});
export type BuiltinBrowserStorageState = z.infer<
  typeof BuiltinBrowserStorageStateSchema
>;

/** 导出 storageState.json 请求体（仅用户 HTTP 接口） */
export const BuiltinBrowserStorageExportBodySchema = z.object({
  origins: z.array(z.string().trim().min(1)).max(32).optional(),
});
export type BuiltinBrowserStorageExportBody = z.infer<
  typeof BuiltinBrowserStorageExportBodySchema
>;

/** 导出 storageState.json 响应体 */
export const BuiltinBrowserStorageExportResponseSchema = z.object({
  ok: z.literal(true),
  exportedAt: z.number(),
  cookieCount: z.number().int().nonnegative(),
  originCount: z.number().int().nonnegative(),
  warning: z.string(),
  storageState: BuiltinBrowserStorageStateSchema,
});
export type BuiltinBrowserStorageExportResponse = z.infer<
  typeof BuiltinBrowserStorageExportResponseSchema
>;

/** 导入 storageState.json 请求体（仅用户 HTTP 接口） */
export const BuiltinBrowserStorageImportBodySchema = z.object({
  storageState: BuiltinBrowserStorageStateSchema,
  clearExisting: z.boolean().optional().default(false),
});
export type BuiltinBrowserStorageImportBody = z.infer<
  typeof BuiltinBrowserStorageImportBodySchema
>;

/** 导入 storageState.json 响应体 */
export const BuiltinBrowserStorageImportResponseSchema = z.object({
  ok: z.literal(true),
  importedCookies: z.number().int().nonnegative(),
  importedOrigins: z.number().int().nonnegative(),
  skippedCookies: z.number().int().nonnegative(),
  warnings: z.array(z.string()),
});
export type BuiltinBrowserStorageImportResponse = z.infer<
  typeof BuiltinBrowserStorageImportResponseSchema
>;

/** 创建 AI 后台浏览空间请求体 */
export const BuiltinBrowserSpaceCreateBodySchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  url: z.string().trim().max(4096).optional(),
  isolated: z.boolean().optional().default(false),
  createNew: z.boolean().optional().default(false),
});
export type BuiltinBrowserSpaceCreateBody = z.infer<
  typeof BuiltinBrowserSpaceCreateBodySchema
>;

/** 请求人工接管浏览空间请求体 */
export const BuiltinBrowserSpaceHandoffBodySchema = z.object({
  reason: z.string().trim().min(1).max(1000),
});
export type BuiltinBrowserSpaceHandoffBody = z.infer<
  typeof BuiltinBrowserSpaceHandoffBodySchema
>;

/** 批处理声明式浏览器步骤（单次往返安全执行，零宿主文件系统/Node 执行） */
export const BuiltinBrowserRunStepSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("goto"),
    url: z.string().trim().min(1).max(4096),
  }),
  z.object({
    action: z.literal("waitForSelector"),
    selector: z.string().trim().min(1).max(512),
    timeoutMs: z.number().int().min(100).max(15_000).optional(),
  }),
  z.object({
    action: z.literal("click"),
    target: z.string().trim().min(1).max(512),
  }),
  z.object({
    action: z.literal("fill"),
    target: z.string().trim().min(1).max(512),
    value: z.string().max(16_384),
  }),
  z.object({
    action: z.literal("pressKey"),
    key: z.string().trim().min(1).max(64),
  }),
  z.object({
    action: z.literal("evaluate"),
    expression: z.string().min(1).max(32_768),
    awaitPromise: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("snapshot"),
    scope: z.enum(["full_page", "interactive_only"]).optional(),
    maxNodes: z.number().int().min(1).max(240).optional(),
  }),
  z.object({
    action: z.literal("screenshot"),
    fullPage: z.boolean().optional(),
  }),
]);
export type BuiltinBrowserRunStep = z.infer<typeof BuiltinBrowserRunStepSchema>;

/** 批处理执行请求体 */
export const BuiltinBrowserRunStepsBodySchema = z.object({
  spaceId: z.string().trim().min(1).optional(),
  spaceName: z.string().trim().min(1).max(120).optional(),
  tabId: z.string().trim().min(1).optional(),
  pageId: z.string().trim().min(1).optional(),
  stopOnError: z.boolean().optional().default(true),
  steps: z.array(BuiltinBrowserRunStepSchema).min(1).max(25),
});
export type BuiltinBrowserRunStepsBody = z.infer<
  typeof BuiltinBrowserRunStepsBodySchema
>;

/** 批处理单步执行结果 */
export const BuiltinBrowserRunStepResultSchema = z.object({
  index: z.number().int().nonnegative(),
  action: z.string(),
  ok: z.boolean(),
  durationMs: z.number().nonnegative(),
  result: z.unknown().optional(),
  error: z.string().optional(),
});
export type BuiltinBrowserRunStepResult = z.infer<
  typeof BuiltinBrowserRunStepResultSchema
>;

/** 批处理执行响应体 */
export const BuiltinBrowserRunStepsResponseSchema = z.object({
  spaceId: z.string(),
  spaceName: z.string(),
  tabId: z.string(),
  ok: z.boolean(),
  completedSteps: z.number().int().nonnegative(),
  totalSteps: z.number().int().nonnegative(),
  stoppedEarly: z.boolean(),
  steps: z.array(BuiltinBrowserRunStepResultSchema),
});
export type BuiltinBrowserRunStepsResponse = z.infer<
  typeof BuiltinBrowserRunStepsResponseSchema
>;

/** 导航请求体 */
export const BuiltinBrowserNavigateBodySchema = z.object({
  url: z.string().trim().min(1).max(4096),
  tabId: z.string().trim().min(1).optional(),
  spaceId: z.string().trim().min(1).optional(),
});
export type BuiltinBrowserNavigateBody = z.infer<
  typeof BuiltinBrowserNavigateBodySchema
>;

/** 新建标签页请求体 */
export const BuiltinBrowserCreateTabBodySchema = z.object({
  url: z.string().trim().max(4096).optional(),
  spaceId: z.string().trim().min(1).optional(),
});
export type BuiltinBrowserCreateTabBody = z.infer<
  typeof BuiltinBrowserCreateTabBodySchema
>;

/** 视口调整请求体 */
export const BuiltinBrowserViewportBodySchema = z.object({
  width: z.number().int().min(320).max(2560),
  height: z.number().int().min(240).max(1600),
  deviceScaleFactor: z.number().min(1).max(3).optional(),
  preset: BuiltinBrowserViewportPresetSchema.optional(),
  tabId: z.string().trim().min(1).optional(),
  spaceId: z.string().trim().min(1).optional(),
});
export type BuiltinBrowserViewportBody = z.infer<
  typeof BuiltinBrowserViewportBodySchema
>;

/** 脚本求值请求体 */
export const BuiltinBrowserEvaluateBodySchema = z.object({
  expression: z.string().min(1).max(32_768),
  tabId: z.string().trim().min(1).optional(),
  spaceId: z.string().trim().min(1).optional(),
  awaitPromise: z.boolean().optional().default(true),
});
export type BuiltinBrowserEvaluateBody = z.infer<
  typeof BuiltinBrowserEvaluateBodySchema
>;

/** 原始 CDP 指令请求体 */
export const BuiltinBrowserCdpBodySchema = z.object({
  method: z.string().trim().min(1).max(128),
  params: z.record(z.unknown()).optional(),
  tabId: z.string().trim().min(1).optional(),
  spaceId: z.string().trim().min(1).optional(),
});
export type BuiltinBrowserCdpBody = z.infer<typeof BuiltinBrowserCdpBodySchema>;

/** 语义元素交互请求体（点击/填充/按键/滚动） */
export const BuiltinBrowserInteractBodySchema = z.object({
  action: z.enum(["click", "fill", "press_key", "scroll"]),
  target: z.string().trim().min(1).max(512).optional(),
  value: z.string().max(16_384).optional(),
  key: z.string().trim().min(1).max(64).optional(),
  deltaY: z.number().optional(),
  tabId: z.string().trim().min(1).optional(),
  spaceId: z.string().trim().min(1).optional(),
});
export type BuiltinBrowserInteractBody = z.infer<
  typeof BuiltinBrowserInteractBodySchema
>;

/** 前端 -> 服务端内置浏览器 WS 控制消息 */
export const BuiltinBrowserClientWsMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("mouse"),
    eventType: z.enum([
      "mouseMoved",
      "mousePressed",
      "mouseReleased",
      "mouseWheel",
    ]),
    x: z.number(),
    y: z.number(),
    button: z.enum(["none", "left", "middle", "right"]).optional(),
    buttons: z.number().int().optional(),
    clickCount: z.number().int().optional(),
    deltaX: z.number().optional(),
    deltaY: z.number().optional(),
    modifiers: z.number().int().optional(),
  }),
  z.object({
    type: z.literal("key"),
    eventType: z.enum(["keyDown", "keyUp", "rawKeyDown", "char"]),
    key: z.string().optional(),
    code: z.string().optional(),
    text: z.string().optional(),
    windowsVirtualKeyCode: z.number().int().optional(),
    modifiers: z.number().int().optional(),
  }),
  z.object({
    type: z.literal("insert_text"),
    text: z.string().max(16_384),
  }),
  z.object({
    type: z.literal("viewport"),
    width: z.number().int().min(320).max(2560),
    height: z.number().int().min(240).max(1600),
    deviceScaleFactor: z.number().min(1).max(3).optional(),
    preset: BuiltinBrowserViewportPresetSchema.optional(),
  }),
  z.object({
    type: z.literal("watch_space"),
    spaceId: z.string().trim().min(1),
  }),
  z.object({
    type: z.literal("ping"),
  }),
]);
export type BuiltinBrowserClientWsMessage = z.infer<
  typeof BuiltinBrowserClientWsMessageSchema
>;

/** 服务端 -> 前端内置浏览器 WS 实时事件 */
export const BuiltinBrowserServerWsEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("frame"),
    tabId: z.string(),
    format: z.enum(["jpeg", "png"]),
    dataBase64: z.string(),
    width: z.number().int(),
    height: z.number().int(),
    timestamp: z.number(),
  }),
  z.object({
    type: z.literal("state"),
    status: BuiltinBrowserStatusResponseSchema,
  }),
  z.object({
    type: z.literal("space_handoff"),
    space: BuiltinBrowserSpaceSchema,
    reason: z.string(),
    timestamp: z.number(),
  }),
  z.object({
    type: z.literal("console"),
    entry: BuiltinBrowserConsoleEntrySchema,
  }),
  z.object({
    type: z.literal("error"),
    code: z.string(),
    message: z.string(),
  }),
  z.object({
    type: z.literal("pong"),
    timestamp: z.number(),
  }),
]);
export type BuiltinBrowserServerWsEvent = z.infer<
  typeof BuiltinBrowserServerWsEventSchema
>;
