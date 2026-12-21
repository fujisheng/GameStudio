import { z } from "zod";

export const EGO_BROWSER_PLUGIN_ID = "gs.ego-browser";
export const EGO_BROWSER_API_PREFIX = "/api/plugins/gs.ego-browser";
export const EGO_BROWSER_WS_PATH = "/ws/plugins/gs.ego-browser/stream";
export const EGO_BROWSER_USER_SPACE_ID = "space-user";

/** 内嵌浏览器视口预设 */
export const EgoBrowserViewportPresetSchema = z.enum([
  "desktop",
  "tablet",
  "mobile",
]);
export type EgoBrowserViewportPreset = z.infer<
  typeof EgoBrowserViewportPresetSchema
>;

/** 插件自有独立浏览器内核准备状态 */
export const EgoBrowserRuntimeStatusSchema = z.enum([
  "not_installed",
  "downloading",
  "extracting",
  "ready",
  "error",
]);
export type EgoBrowserRuntimeStatus = z.infer<
  typeof EgoBrowserRuntimeStatusSchema
>;

/** 独立浏览器内核类型（默认使用完整 Chrome for Testing `chrome`，Electron 桌面端使用 `electron`） */
export const EgoBrowserEngineKindSchema = z.enum([
  "chrome",
  "chrome-headless-shell",
  "electron",
]);
export type EgoBrowserEngineKind = z.infer<typeof EgoBrowserEngineKindSchema>;

/** 浏览器画面渲染模式（串流画布 vs Electron 原生直渲 WebContentsView） */
export const EgoBrowserRenderModeSchema = z.enum(["stream", "direct"]);
export type EgoBrowserRenderMode = z.infer<typeof EgoBrowserRenderModeSchema>;

/** 浏览器底层引擎模式（独立便携 Chromium vs Electron 原生桥接） */
export const EgoBrowserEngineModeSchema = z.enum([
  "standalone-chromium",
  "electron-native",
]);
export type EgoBrowserEngineMode = z.infer<typeof EgoBrowserEngineModeSchema>;

/** 独立浏览器启动模式（后台无头 / 可见登录窗口） */
export const EgoBrowserLaunchModeSchema = z.enum(["headless", "headed"]);
export type EgoBrowserLaunchMode = z.infer<typeof EgoBrowserLaunchModeSchema>;

/** 独立便携内核（Chrome for Testing chrome）下载源 */
export const EgoBrowserMirrorSourceSchema = z.enum([
  "auto",
  "npmmirror",
  "official",
  "custom",
]);
export type EgoBrowserMirrorSource = z.infer<
  typeof EgoBrowserMirrorSourceSchema
>;

/** 插件自有独立隔离内核状态信息（绝不引用本机已安装浏览器） */
export const EgoBrowserRuntimeInfoSchema = z.object({
  status: EgoBrowserRuntimeStatusSchema,
  ready: z.boolean(),
  engine: EgoBrowserEngineKindSchema.optional(),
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
export type EgoBrowserRuntimeInfo = z.infer<
  typeof EgoBrowserRuntimeInfoSchema
>;

/** 准备/下载插件自有独立便携内核请求体 */
export const EgoBrowserProvisionBodySchema = z.object({
  mirror: EgoBrowserMirrorSourceSchema.optional(),
  customMirrorUrl: z.string().trim().max(500).optional(),
  version: z.string().trim().max(64).optional(),
  forceReinstall: z.boolean().optional().default(false),
});
export type EgoBrowserProvisionBody = z.infer<
  typeof EgoBrowserProvisionBodySchema
>;

/** 内嵌浏览器标签页快照 */
export const EgoBrowserTabSchema = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string(),
  active: z.boolean(),
  loading: z.boolean().default(false),
  canGoBack: z.boolean().default(false),
  canGoForward: z.boolean().default(false),
});
export type EgoBrowserTab = z.infer<typeof EgoBrowserTabSchema>;

/** 浏览空间类型（用户自有空间 vs AI 后台空间） */
export const EgoBrowserSpaceKindSchema = z.enum(["user", "agent"]);
export type EgoBrowserSpaceKind = z.infer<typeof EgoBrowserSpaceKindSchema>;

/** 浏览空间所有权状态 */
export const EgoBrowserSpaceOwnershipSchema = z.enum([
  "user",
  "agent",
  "agentDelegatedToUser",
]);
export type EgoBrowserSpaceOwnership = z.infer<
  typeof EgoBrowserSpaceOwnershipSchema
>;

/** 浏览空间生命周期状态 */
export const EgoBrowserSpaceStatusSchema = z.enum([
  "active",
  "handoff_pending",
  "finished",
]);
export type EgoBrowserSpaceStatus = z.infer<typeof EgoBrowserSpaceStatusSchema>;

/** 独立浏览空间快照 */
export const EgoBrowserSpaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: EgoBrowserSpaceKindSchema,
  ownership: EgoBrowserSpaceOwnershipSchema,
  status: EgoBrowserSpaceStatusSchema,
  isolated: z.boolean().default(false),
  browserContextId: z.string().nullable().default(null),
  activeTabId: z.string().nullable(),
  tabs: z.array(EgoBrowserTabSchema),
  handoffReason: z.string().nullable().default(null),
  userTakeoverActive: z.boolean().default(false),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type EgoBrowserSpace = z.infer<typeof EgoBrowserSpaceSchema>;

/** 页面控制台日志条目 */
export const EgoBrowserConsoleEntrySchema = z.object({
  id: z.string(),
  tabId: z.string(),
  level: z.enum(["log", "info", "warn", "error", "debug"]),
  text: z.string(),
  source: z.string().nullable().default(null),
  timestamp: z.number(),
});
export type EgoBrowserConsoleEntry = z.infer<
  typeof EgoBrowserConsoleEntrySchema
>;

/** 语义快照节点（支持 @ref 定向操作，人与 AI 共享） */
export const EgoBrowserSnapshotNodeSchema = z.object({
  ref: z.string(),
  role: z.string(),
  name: z.string(),
  value: z.string().optional(),
  backendDOMNodeId: z.number().int().optional(),
  interactive: z.boolean().default(false),
});
export type EgoBrowserSnapshotNode = z.infer<
  typeof EgoBrowserSnapshotNodeSchema
>;

/** 页面语义快照结果 */
export const EgoBrowserSnapshotSchema = z.object({
  tabId: z.string(),
  url: z.string(),
  title: z.string(),
  capturedAt: z.number(),
  text: z.string(),
  nodes: z.array(EgoBrowserSnapshotNodeSchema),
});
export type EgoBrowserSnapshot = z.infer<typeof EgoBrowserSnapshotSchema>;

/** 内嵌浏览器视口尺寸 */
export const EgoBrowserViewportSchema = z.object({
  width: z.number().int().min(320).max(2560),
  height: z.number().int().min(240).max(1600),
  deviceScaleFactor: z.number().min(1).max(3).default(1),
  preset: EgoBrowserViewportPresetSchema.default("desktop"),
});
export type EgoBrowserViewport = z.infer<typeof EgoBrowserViewportSchema>;

/** MCP 接入元数据 */
export const EgoBrowserMcpInfoSchema = z.object({
  enabled: z.boolean(),
  autoMountWorkerMcp: z.boolean(),
  serverName: z.string(),
  httpEndpointPath: z.string(),
  toolCount: z.number().int().nonnegative(),
  tools: z.array(
    z.object({
      name: z.string(),
      description: z.string(),
    }),
  ),
});
export type EgoBrowserMcpInfo = z.infer<typeof EgoBrowserMcpInfoSchema>;

/** 内嵌浏览器插件完整运行状态（严格自托管独立实例） */
export const EgoBrowserStatusResponseSchema = z.object({
  pluginId: z.string(),
  pluginInstalled: z.boolean(),
  pluginEnabled: z.boolean(),
  running: z.boolean(),
  status: z.enum(["stopped", "starting", "running", "error"]),
  mode: EgoBrowserLaunchModeSchema.optional(),
  error: z.string().nullable(),
  instanceId: z.string().nullable(),
  cdpWsUrl: z.string().nullable(),
  profileDir: z.string(),
  profileSizeBytes: z.number().int().nonnegative().optional(),
  runtime: EgoBrowserRuntimeInfoSchema,
  activeTabId: z.string().nullable(),
  tabs: z.array(EgoBrowserTabSchema),
  spaces: z.array(EgoBrowserSpaceSchema).optional(),
  watchedSpaceId: z.string().nullable().optional(),
  pendingHandoffCount: z.number().int().nonnegative().optional(),
  viewport: EgoBrowserViewportSchema,
  screencastActive: z.boolean(),
  connectedClients: z.number().int().nonnegative(),
  consoleCount: z.number().int().nonnegative(),
  renderMode: EgoBrowserRenderModeSchema.optional(),
  engineMode: EgoBrowserEngineModeSchema.optional(),
  devToolsOpen: z.boolean().optional(),
  bridgeConnected: z.boolean().optional(),
  mcp: EgoBrowserMcpInfoSchema,
});
export type EgoBrowserStatusResponse = z.infer<
  typeof EgoBrowserStatusResponseSchema
>;

/** Electron 原生浏览器 loopback 桥接注册请求体 */
export const EgoBrowserElectronBridgeRegisterBodySchema = z.object({
  url: z.string().trim().min(1).max(256),
  token: z.string().trim().min(16).max(256),
  bridgeId: z.string().trim().min(1).max(128),
  profileDir: z.string().trim().min(1).max(1024),
  electronVersion: z.string().trim().max(64).optional(),
  chromiumVersion: z.string().trim().max(64).optional(),
});
export type EgoBrowserElectronBridgeRegisterBody = z.infer<
  typeof EgoBrowserElectronBridgeRegisterBodySchema
>;

/** Electron 原生浏览器 loopback 桥接注销请求体 */
export const EgoBrowserElectronBridgeUnregisterBodySchema = z.object({
  bridgeId: z.string().trim().min(1).max(128).optional(),
});
export type EgoBrowserElectronBridgeUnregisterBody = z.infer<
  typeof EgoBrowserElectronBridgeUnregisterBodySchema
>;

/** 重置独立浏览器 Profile 响应体 */
export const EgoBrowserResetProfileResponseSchema = z.object({
  ok: z.literal(true),
  profileDir: z.string(),
  status: EgoBrowserStatusResponseSchema,
});
export type EgoBrowserResetProfileResponse = z.infer<
  typeof EgoBrowserResetProfileResponseSchema
>;

/** 启动独立内嵌浏览器请求体 */
export const EgoBrowserLaunchBodySchema = z.object({
  url: z.string().trim().max(4096).optional(),
  viewport: EgoBrowserViewportSchema.partial().optional(),
  autoProvision: z.boolean().optional(),
  mode: EgoBrowserLaunchModeSchema.optional(),
});
export type EgoBrowserLaunchBody = z.infer<typeof EgoBrowserLaunchBodySchema>;

/** 打开可见登录窗口请求体 */
export const EgoBrowserLoginWindowBodySchema = z.object({
  url: z.string().trim().max(4096).optional(),
});
export type EgoBrowserLoginWindowBody = z.infer<
  typeof EgoBrowserLoginWindowBodySchema
>;

/** Playwright 兼容 Cookie 结构 */
export const EgoBrowserCookieSchema = z.object({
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
export type EgoBrowserCookie = z.infer<typeof EgoBrowserCookieSchema>;

/** 单 Origin 的 localStorage 条目集合 */
export const EgoBrowserOriginLocalStorageSchema = z.object({
  origin: z.string().trim().min(1),
  localStorage: z.array(
    z.object({
      name: z.string(),
      value: z.string(),
    }),
  ),
});
export type EgoBrowserOriginLocalStorage = z.infer<
  typeof EgoBrowserOriginLocalStorageSchema
>;

/** Playwright 兼容 storageState.json 会话状态 */
export const EgoBrowserStorageStateSchema = z.object({
  cookies: z.array(EgoBrowserCookieSchema).default([]),
  origins: z.array(EgoBrowserOriginLocalStorageSchema).default([]),
});
export type EgoBrowserStorageState = z.infer<
  typeof EgoBrowserStorageStateSchema
>;

/** 导出 storageState.json 请求体（仅用户 HTTP 接口） */
export const EgoBrowserStorageExportBodySchema = z.object({
  origins: z.array(z.string().trim().min(1)).max(32).optional(),
});
export type EgoBrowserStorageExportBody = z.infer<
  typeof EgoBrowserStorageExportBodySchema
>;

/** 导出 storageState.json 响应体 */
export const EgoBrowserStorageExportResponseSchema = z.object({
  ok: z.literal(true),
  exportedAt: z.number(),
  cookieCount: z.number().int().nonnegative(),
  originCount: z.number().int().nonnegative(),
  warning: z.string(),
  storageState: EgoBrowserStorageStateSchema,
});
export type EgoBrowserStorageExportResponse = z.infer<
  typeof EgoBrowserStorageExportResponseSchema
>;

/** 导入 storageState.json 请求体（仅用户 HTTP 接口） */
export const EgoBrowserStorageImportBodySchema = z.object({
  storageState: EgoBrowserStorageStateSchema,
  clearExisting: z.boolean().optional().default(false),
});
export type EgoBrowserStorageImportBody = z.infer<
  typeof EgoBrowserStorageImportBodySchema
>;

/** 导入 storageState.json 响应体 */
export const EgoBrowserStorageImportResponseSchema = z.object({
  ok: z.literal(true),
  importedCookies: z.number().int().nonnegative(),
  importedOrigins: z.number().int().nonnegative(),
  skippedCookies: z.number().int().nonnegative(),
  warnings: z.array(z.string()),
});
export type EgoBrowserStorageImportResponse = z.infer<
  typeof EgoBrowserStorageImportResponseSchema
>;

/** 创建 AI 后台浏览空间请求体 */
export const EgoBrowserSpaceCreateBodySchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  url: z.string().trim().max(4096).optional(),
  isolated: z.boolean().optional().default(false),
  createNew: z.boolean().optional().default(false),
});
export type EgoBrowserSpaceCreateBody = z.infer<
  typeof EgoBrowserSpaceCreateBodySchema
>;

/** 请求人工接管浏览空间请求体 */
export const EgoBrowserSpaceHandoffBodySchema = z.object({
  reason: z.string().trim().min(1).max(1000),
});
export type EgoBrowserSpaceHandoffBody = z.infer<
  typeof EgoBrowserSpaceHandoffBodySchema
>;

/** 批处理声明式浏览器步骤（单次往返安全执行，零宿主文件系统/Node 执行） */
export const EgoBrowserRunStepSchema = z.discriminatedUnion("action", [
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
export type EgoBrowserRunStep = z.infer<typeof EgoBrowserRunStepSchema>;

/** 批处理执行请求体 */
export const EgoBrowserRunStepsBodySchema = z.object({
  spaceId: z.string().trim().min(1).optional(),
  spaceName: z.string().trim().min(1).max(120).optional(),
  tabId: z.string().trim().min(1).optional(),
  pageId: z.string().trim().min(1).optional(),
  stopOnError: z.boolean().optional().default(true),
  steps: z.array(EgoBrowserRunStepSchema).min(1).max(25),
});
export type EgoBrowserRunStepsBody = z.infer<
  typeof EgoBrowserRunStepsBodySchema
>;

/** 批处理单步执行结果 */
export const EgoBrowserRunStepResultSchema = z.object({
  index: z.number().int().nonnegative(),
  action: z.string(),
  ok: z.boolean(),
  durationMs: z.number().nonnegative(),
  result: z.unknown().optional(),
  error: z.string().optional(),
});
export type EgoBrowserRunStepResult = z.infer<
  typeof EgoBrowserRunStepResultSchema
>;

/** 批处理执行响应体 */
export const EgoBrowserRunStepsResponseSchema = z.object({
  spaceId: z.string(),
  spaceName: z.string(),
  tabId: z.string(),
  ok: z.boolean(),
  completedSteps: z.number().int().nonnegative(),
  totalSteps: z.number().int().nonnegative(),
  stoppedEarly: z.boolean(),
  steps: z.array(EgoBrowserRunStepResultSchema),
});
export type EgoBrowserRunStepsResponse = z.infer<
  typeof EgoBrowserRunStepsResponseSchema
>;

/** 导航请求体 */
export const EgoBrowserNavigateBodySchema = z.object({
  url: z.string().trim().min(1).max(4096),
  tabId: z.string().trim().min(1).optional(),
  spaceId: z.string().trim().min(1).optional(),
});
export type EgoBrowserNavigateBody = z.infer<
  typeof EgoBrowserNavigateBodySchema
>;

/** 新建标签页请求体 */
export const EgoBrowserCreateTabBodySchema = z.object({
  url: z.string().trim().max(4096).optional(),
  spaceId: z.string().trim().min(1).optional(),
});
export type EgoBrowserCreateTabBody = z.infer<
  typeof EgoBrowserCreateTabBodySchema
>;

/** 视口调整请求体 */
export const EgoBrowserViewportBodySchema = z.object({
  width: z.number().int().min(320).max(2560),
  height: z.number().int().min(240).max(1600),
  deviceScaleFactor: z.number().min(1).max(3).optional(),
  preset: EgoBrowserViewportPresetSchema.optional(),
  tabId: z.string().trim().min(1).optional(),
  spaceId: z.string().trim().min(1).optional(),
});
export type EgoBrowserViewportBody = z.infer<
  typeof EgoBrowserViewportBodySchema
>;

/** 脚本求值请求体 */
export const EgoBrowserEvaluateBodySchema = z.object({
  expression: z.string().min(1).max(32_768),
  tabId: z.string().trim().min(1).optional(),
  spaceId: z.string().trim().min(1).optional(),
  awaitPromise: z.boolean().optional().default(true),
});
export type EgoBrowserEvaluateBody = z.infer<
  typeof EgoBrowserEvaluateBodySchema
>;

/** 原始 CDP 指令请求体 */
export const EgoBrowserCdpBodySchema = z.object({
  method: z.string().trim().min(1).max(128),
  params: z.record(z.unknown()).optional(),
  tabId: z.string().trim().min(1).optional(),
  spaceId: z.string().trim().min(1).optional(),
});
export type EgoBrowserCdpBody = z.infer<typeof EgoBrowserCdpBodySchema>;

/** 语义元素交互请求体（点击/填充/按键/滚动） */
export const EgoBrowserInteractBodySchema = z.object({
  action: z.enum(["click", "fill", "press_key", "scroll"]),
  target: z.string().trim().min(1).max(512).optional(),
  value: z.string().max(16_384).optional(),
  key: z.string().trim().min(1).max(64).optional(),
  deltaY: z.number().optional(),
  tabId: z.string().trim().min(1).optional(),
  spaceId: z.string().trim().min(1).optional(),
});
export type EgoBrowserInteractBody = z.infer<
  typeof EgoBrowserInteractBodySchema
>;

/** 前端 -> 服务端内嵌浏览器 WS 控制消息 */
export const EgoBrowserClientWsMessageSchema = z.discriminatedUnion("type", [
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
    preset: EgoBrowserViewportPresetSchema.optional(),
  }),
  z.object({
    type: z.literal("watch_space"),
    spaceId: z.string().trim().min(1),
  }),
  z.object({
    type: z.literal("ping"),
  }),
]);
export type EgoBrowserClientWsMessage = z.infer<
  typeof EgoBrowserClientWsMessageSchema
>;

/** 服务端 -> 前端内嵌浏览器 WS 实时事件 */
export const EgoBrowserServerWsEventSchema = z.discriminatedUnion("type", [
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
    status: EgoBrowserStatusResponseSchema,
  }),
  z.object({
    type: z.literal("space_handoff"),
    space: EgoBrowserSpaceSchema,
    reason: z.string(),
    timestamp: z.number(),
  }),
  z.object({
    type: z.literal("console"),
    entry: EgoBrowserConsoleEntrySchema,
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
export type EgoBrowserServerWsEvent = z.infer<
  typeof EgoBrowserServerWsEventSchema
>;
