import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  BUILTIN_BROWSER_API_PREFIX,
  BUILTIN_BROWSER_PLUGIN_ID,
  BUILTIN_BROWSER_USER_SPACE_ID,
  BuiltinBrowserRunStepsBodySchema,
  type BuiltinBrowserCdpBody,
  type BuiltinBrowserClientWsMessage,
  type BuiltinBrowserConsoleEntry,
  type BuiltinBrowserCreateTabBody,
  type BuiltinBrowserElectronBridgeRegisterBody,
  type BuiltinBrowserEvaluateBody,
  type BuiltinBrowserInteractBody,
  type BuiltinBrowserLaunchBody,
  type BuiltinBrowserLaunchMode,
  type BuiltinBrowserMcpInfo,
  type BuiltinBrowserMirrorSource,
  type BuiltinBrowserNavigateBody,
  type BuiltinBrowserOriginLocalStorage,
  type BuiltinBrowserProvisionBody,
  type BuiltinBrowserRunStep,
  type BuiltinBrowserRunStepResult,
  type BuiltinBrowserRunStepsBody,
  type BuiltinBrowserRunStepsResponse,
  type BuiltinBrowserRuntimeInfo,
  type BuiltinBrowserServerWsEvent,
  type BuiltinBrowserSnapshot,
  type BuiltinBrowserSnapshotNode,
  type BuiltinBrowserSpace,
  type BuiltinBrowserSpaceKind,
  type BuiltinBrowserSpaceOwnership,
  type BuiltinBrowserSpaceStatus,
  type BuiltinBrowserStatusResponse,
  type BuiltinBrowserStorageExportBody,
  type BuiltinBrowserStorageExportResponse,
  type BuiltinBrowserStorageImportBody,
  type BuiltinBrowserStorageImportResponse,
  type BuiltinBrowserTab,
  type BuiltinBrowserViewport,
  type BuiltinBrowserViewportPreset,
} from "@gamestudio/protocol";
import type { SessionRole } from "../../scheduling/runtime-driver.js";
import { ServiceError } from "../../services/json-helpers.js";
import type { StudioPluginService } from "../../services/studio-plugin-service.js";
import type {
  StudioPluginMcpCallerContext,
  StudioPluginUtilityBadgeUpdate,
} from "../types.js";
import type {
  BrowserEngineAdapter,
  EngineEventCallbacks,
  EngineTabState,
} from "./engine-adapter.js";
import {
  formatCdpRemoteObject,
  normalizeNavigateUrl,
  tryParseHttpOrigin,
} from "./engine-adapter.js";
import { ElectronNativeBrowserAdapter } from "./electron-adapter.js";
import {
  ManagedChromiumRuntimeManager,
  type LaunchedIsolatedBrowser,
} from "./runtime-manager.js";
import { StandaloneChromiumAdapter } from "./standalone-adapter.js";
import {
  assertMcpCdpMethodAllowed,
  buildLocatorResolveExpression,
  buildSemanticSnapshotFromAxTree,
  normalizeCdpCookiesToStorageState,
  parseBrowserLocator,
  resolveCdpKeyEventParams,
} from "./sdk-helpers.js";

const VIEWPORT_PRESETS: Record<
  BuiltinBrowserViewportPreset,
  { width: number; height: number; deviceScaleFactor: number }
> = {
  desktop: { width: 1280, height: 800, deviceScaleFactor: 1 },
  tablet: { width: 768, height: 1024, deviceScaleFactor: 1 },
  mobile: { width: 390, height: 844, deviceScaleFactor: 2 },
};

const MAX_CONSOLE_ENTRIES = 200;
const MAX_FINISHED_SPACES = 5;
const IDLE_STOP_TIMEOUT_MS = 30 * 60 * 1000;
const USER_SPACE_ID = BUILTIN_BROWSER_USER_SPACE_ID;
const USER_SPACE_NAME = "我的空间";
const STORAGE_EXPORT_WARNING =
  "该文件包含登录会话 Cookie 与本地存储凭证，请妥善保管，切勿上传到公开仓库或分享给他人。";

const BROWSER_MCP_ALLOWED_PROMPT_ROLES = new Set<SessionRole>([
  "worker",
  "explorer",
  "integrator",
]);

const BROWSER_MCP_PROMPT_HINT = [
  "### 内置后台浏览器（gs-browser）",
  "- 你拥有独立的后台浏览空间（与用户「我的空间」完全隔离，但默认共享插件隔离 Profile 中已导入的登录态/Cookie）；请不要尝试操作或关闭用户空间。",
  "- 优先使用 `browser_run_steps` 在单次调用中批量完成 goto / waitForSelector / fill / click / evaluate / snapshot / screenshot；如需多任务并行可先调用 `browser_space_open`。",
  "- 遇到登录墙、验证码（CAPTCHA）、2FA 或人工确认时，请立即调用 `browser_space_handoff`（说明原因）交由用户接管，切勿猜测或硬编码凭据。",
  "- 验证完毕后调用 `browser_space_finish` 释放你创建的后台空间标签页。",
].join("\n");

export interface BuiltinBrowserPluginHooks {
  fetchFn?: typeof fetch;
  extractZipFn?: (zipPath: string, destDir: string) => Promise<void>;
  inspectRuntimeOverride?: () => BuiltinBrowserRuntimeInfo;
  launchRuntime?: (opts: {
    executablePath: string;
    initialUrl: string;
    viewport: BuiltinBrowserViewport;
    mode?: BuiltinBrowserLaunchMode;
    onExit?: (code: number | null, signal: NodeJS.Signals | null) => void;
  }) => Promise<LaunchedIsolatedBrowser>;
}

interface ManagedTabRuntime {
  targetId: string;
  spaceId: string;
  browserContextId: string | null;
  title: string;
  url: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  snapshotNodes: Map<string, BuiltinBrowserSnapshotNode>;
}

interface ManagedSpaceRuntime {
  id: string;
  name: string;
  kind: BuiltinBrowserSpaceKind;
  ownership: BuiltinBrowserSpaceOwnership;
  status: BuiltinBrowserSpaceStatus;
  isolated: boolean;
  browserContextId: string | null;
  activeTabId: string | null;
  handoffReason: string | null;
  userTakeoverActive: boolean;
  callerKey: string | null;
  createdAt: number;
  updatedAt: number;
}

interface ClientSubscription {
  listener: (event: BuiltinBrowserServerWsEvent) => void;
  eventsOnly: boolean;
}

interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const BROWSER_SPACE_TARGET_PROPS = {
  spaceId: { type: "string", description: "可选：目标 AI 后台空间 ID（禁止指定用户空间 space-user）" },
  spaceName: { type: "string", description: "可选：目标 AI 后台空间名称（不存在时自动创建）" },
  tabId: { type: "string", description: "可选：目标标签页 ID" },
  pageId: { type: "string", description: "可选：tabId 别名" },
};

const BROWSER_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "browser_status",
    description:
      "查询插件自有独立浏览器实例状态、当前空间列表、视口与隔离内核信息。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "browser_space_list",
    description:
      "列出所有浏览空间（包含我的空间与 AI 后台空间）、所有权、接管状态及标签页。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "browser_space_open",
    description:
      "创建或复用一个 AI 后台浏览空间（默认共享插件隔离 Profile 登录态，不抢占用户焦点或标签页）。",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "可选空间名称" },
        url: { type: "string", description: "可选初始 URL" },
        isolated: {
          type: "boolean",
          description: "可选：设为 true 时使用独立临时 BrowserContext（不共享已导入登录态）",
        },
        createNew: {
          type: "boolean",
          description: "可选：设为 true 时强制新建空间而不是复用同名/同调用方空间",
        },
      },
    },
  },
  {
    name: "browser_space_handoff",
    description:
      "遇到登录墙、CAPTCHA、2FA 或人工确认时，将当前 AI 空间移交用户接管，并发送实时提醒。",
    inputSchema: {
      type: "object",
      properties: {
        spaceId: { type: "string", description: "可选：目标 AI 空间 ID" },
        spaceName: { type: "string", description: "可选：目标 AI 空间名称" },
        reason: { type: "string", description: "需要用户接管的具体原因" },
      },
      required: ["reason"],
    },
  },
  {
    name: "browser_space_finish",
    description:
      "结束并清理指定 AI 后台空间及其全部标签页（绝不会关闭用户「我的空间」标签页）。",
    inputSchema: {
      type: "object",
      properties: {
        spaceId: { type: "string", description: "可选：目标 AI 空间 ID" },
        spaceName: { type: "string", description: "可选：目标 AI 空间名称" },
      },
    },
  },
  {
    name: "browser_run_steps",
    description:
      "在单次 MCP 往返内按顺序执行一组声明式浏览器步骤（goto / waitForSelector / click / fill / pressKey / evaluate / snapshot / screenshot），零宿主文件系统或 Node 执行。",
    inputSchema: {
      type: "object",
      properties: {
        ...BROWSER_SPACE_TARGET_PROPS,
        stopOnError: { type: "boolean", description: "默认 true：某一步失败后立即停止" },
        steps: {
          type: "array",
          description: "声明式步骤数组（1..25 步）",
          items: {
            type: "object",
            properties: {
              action: {
                type: "string",
                enum: [
                  "goto",
                  "waitForSelector",
                  "click",
                  "fill",
                  "pressKey",
                  "evaluate",
                  "snapshot",
                  "screenshot",
                ],
              },
              url: { type: "string" },
              selector: { type: "string" },
              timeoutMs: { type: "number" },
              target: { type: "string" },
              value: { type: "string" },
              key: { type: "string" },
              expression: { type: "string" },
              awaitPromise: { type: "boolean" },
              scope: { type: "string", enum: ["full_page", "interactive_only"] },
              maxNodes: { type: "number" },
              fullPage: { type: "boolean" },
            },
            required: ["action"],
          },
        },
      },
      required: ["steps"],
    },
  },
  {
    name: "browser_navigate",
    description:
      "在 AI 后台浏览空间中导航至目标 URL（默认自动创建/复用调用方专属后台空间，绝不影响用户空间）。",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "目标 URL（支持 http/https/about:blank）" },
        ...BROWSER_SPACE_TARGET_PROPS,
      },
      required: ["url"],
    },
  },
  {
    name: "browser_tabs",
    description: "管理 AI 后台空间内的标签页：list / create / activate / close（严禁关闭用户空间标签页）。",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "create", "activate", "close"] },
        url: { type: "string", description: "action=create 时的初始 URL" },
        ...BROWSER_SPACE_TARGET_PROPS,
      },
      required: ["action"],
    },
  },
  {
    name: "browser_snapshot",
    description: "抓取 AI 后台空间页面的无障碍语义 DOM 快照，返回带 @ref 的可交互节点。",
    inputSchema: {
      type: "object",
      properties: {
        ...BROWSER_SPACE_TARGET_PROPS,
      },
    },
  },
  {
    name: "browser_click",
    description: "在 AI 后台空间通过 @ref（例如 @e1）、role=/text=/href= 或 CSS 选择器点击页面元素。",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "@ref、语义定位器或 CSS 选择器" },
        ...BROWSER_SPACE_TARGET_PROPS,
      },
      required: ["target"],
    },
  },
  {
    name: "browser_fill",
    description: "在 AI 后台空间聚焦并向目标输入框（@ref、语义定位器或 CSS 选择器）填入文本。",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "@ref、语义定位器或 CSS 选择器" },
        value: { type: "string", description: "输入文本" },
        ...BROWSER_SPACE_TARGET_PROPS,
      },
      required: ["target", "value"],
    },
  },
  {
    name: "browser_press_key",
    description: "向 AI 后台空间页面发送键盘按键（例如 Enter、Escape、Tab、Space）。",
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string", description: "按键名" },
        ...BROWSER_SPACE_TARGET_PROPS,
      },
      required: ["key"],
    },
  },
  {
    name: "browser_screenshot",
    description: "对 AI 后台空间页面执行 PNG 截图并返回保存路径（插件隔离目录）。",
    inputSchema: {
      type: "object",
      properties: {
        ...BROWSER_SPACE_TARGET_PROPS,
        fullPage: { type: "boolean", description: "是否整页截图" },
      },
    },
  },
  {
    name: "browser_evaluate",
    description: "在 AI 后台空间页面上下文执行 JS 表达式并返回序列化结果。",
    inputSchema: {
      type: "object",
      properties: {
        expression: { type: "string", description: "JavaScript 表达式" },
        ...BROWSER_SPACE_TARGET_PROPS,
      },
      required: ["expression"],
    },
  },
  {
    name: "browser_cdp",
    description: "向 AI 后台空间页面会话发送受控 Chrome DevTools Protocol 指令（禁止清空全库、导出 Cookie 或越权操控 Target/Screencast）。",
    inputSchema: {
      type: "object",
      properties: {
        method: { type: "string", description: "CDP 方法名" },
        params: { type: "object", description: "可选参数" },
        ...BROWSER_SPACE_TARGET_PROPS,
      },
      required: ["method"],
    },
  },
  {
    name: "browser_console",
    description: "读取指定 AI 后台空间最近捕获的页面控制台日志（log / warn / error / exception）。",
    inputSchema: {
      type: "object",
      properties: {
        ...BROWSER_SPACE_TARGET_PROPS,
        limit: { type: "number", description: "返回条数上限" },
        clear: { type: "boolean", description: "读取后是否清空该空间日志" },
      },
    },
  },
];

/** 插件自有独立浏览器核心服务：支持 Standalone Chromium 与 Electron 原生直渲双引擎适配器 */
export class BuiltinBrowserPluginService {
  readonly runtimeManager: ManagedChromiumRuntimeManager;
  private readonly hooks: BuiltinBrowserPluginHooks;
  private readonly standaloneAdapter: StandaloneChromiumAdapter;
  private electronAdapter: ElectronNativeBrowserAdapter | null = null;
  private activeAdapter: BrowserEngineAdapter;

  private runtimeStatus: "stopped" | "starting" | "running" | "error" = "stopped";
  private launchMode: BuiltinBrowserLaunchMode = "headless";
  private intentionalStop = false;
  private lastError: string | null = null;
  private tabs = new Map<string, ManagedTabRuntime>();
  private spaces = new Map<string, ManagedSpaceRuntime>();
  private watchedSpaceId: string = USER_SPACE_ID;
  private preservedModeSwitchSpace: {
    space: ManagedSpaceRuntime;
    resumeUrl?: string;
  } | null = null;
  private activeTabId: string | null = null;
  private viewport: BuiltinBrowserViewport = {
    ...VIEWPORT_PRESETS.desktop,
    preset: "desktop",
  };
  private consoleEntries: BuiltinBrowserConsoleEntry[] = [];
  private subscriptions = new Set<ClientSubscription>();
  private badgeEmitter: ((badge: StudioPluginUtilityBadgeUpdate) => void) | null = null;
  private lastEmittedBadgeCount = -1;
  private launchingPromise: Promise<BuiltinBrowserStatusResponse> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    pluginDataDir: string,
    private readonly studioPluginService: StudioPluginService,
    hooks: BuiltinBrowserPluginHooks = {},
  ) {
    this.hooks = hooks;
    this.ensureUserSpace();
    this.runtimeManager = new ManagedChromiumRuntimeManager({
      pluginDataDir,
      fetchFn: hooks.fetchFn,
      extractZipFn: hooks.extractZipFn,
      onProgress: () => {
        this.broadcastState();
      },
    });
    const callbacks = this.createEngineCallbacks();
    this.standaloneAdapter = new StandaloneChromiumAdapter(
      this.runtimeManager,
      hooks,
      callbacks,
    );
    this.activeAdapter = this.standaloneAdapter;
  }

  private createEngineCallbacks(): EngineEventCallbacks {
    return {
      onStateDirty: () => {
        this.broadcastState();
      },
      onTabUpdated: (patch) => {
        const tab = this.tabs.get(patch.id);
        if (!tab) return;
        if (patch.title !== undefined) tab.title = patch.title;
        if (patch.url !== undefined) tab.url = patch.url;
        if (patch.loading !== undefined) tab.loading = patch.loading;
        if (patch.canGoBack !== undefined) tab.canGoBack = patch.canGoBack;
        if (patch.canGoForward !== undefined) tab.canGoForward = patch.canGoForward;
        this.broadcastState();
      },
      onTabClosed: (tabId) => {
        const tab = this.tabs.get(tabId);
        if (!tab) return;
        this.tabs.delete(tabId);
        const space = this.spaces.get(tab.spaceId);
        if (space && space.activeTabId === tabId) {
          const remaining = this.getTabsInSpace(space.id);
          space.activeTabId = remaining[0]?.targetId ?? null;
        }
        this.syncWatchedActiveTab();
        this.broadcastState();
      },
      onConsoleEntry: (entry) => {
        this.pushConsoleEntry(entry);
      },
      onFrame: (frame) => {
        this.broadcast({
          type: "frame",
          tabId: frame.tabId,
          format: frame.format,
          dataBase64: frame.dataBase64,
          width: frame.width,
          height: frame.height,
          timestamp: frame.timestamp,
        });
      },
      onDevToolsStateChanged: () => {
        this.broadcastState();
      },
      onLoginWindowClosed: () => {
        this.launchMode = "headless";
        this.broadcastState();
      },
      onUnexpectedDisconnect: ({ prevMode, wasIntentional }) => {
        this.handleUnexpectedDisconnect(prevMode, wasIntentional);
      },
    };
  }

  async registerElectronBridge(
    input: BuiltinBrowserElectronBridgeRegisterBody,
  ): Promise<BuiltinBrowserStatusResponse> {
    const adapter = new ElectronNativeBrowserAdapter(
      input,
      this.createEngineCallbacks(),
      (bridgeId) => {
        if (this.electronAdapter?.bridgeId === bridgeId) {
          void this.detachElectronBridgeInternal();
        }
      },
    );
    const sync = await adapter.connect();

    const prevElectron = this.electronAdapter;
    const isSameBridge = prevElectron?.bridgeId === adapter.bridgeId;
    const prevSpaces = isSameBridge
      ? new Map(this.spaces)
      : new Map<string, ManagedSpaceRuntime>();
    if (prevElectron) {
      await prevElectron.close().catch(() => undefined);
    }
    if (this.standaloneAdapter.isRunning()) {
      await this.standaloneAdapter.stop().catch(() => undefined);
    }

    this.clearIdleTimer();
    this.electronAdapter = adapter;
    this.activeAdapter = adapter;
    this.tabs.clear();
    this.spaces.clear();
    this.ensureUserSpace();
    this.watchedSpaceId = USER_SPACE_ID;
    this.activeTabId = null;
    this.launchMode = adapter.getLaunchMode();
    this.lastError = null;

    if (sync.running) {
      this.runtimeStatus = "running";
      if (sync.viewport) {
        this.viewport = { ...sync.viewport };
      }
      for (const tabState of sync.tabs ?? []) {
        this.registerTabRuntime(tabState);
        if (tabState.spaceId !== USER_SPACE_ID && !this.spaces.has(tabState.spaceId)) {
          const existingSpace = prevSpaces.get(tabState.spaceId);
          if (existingSpace && existingSpace.kind === "agent") {
            this.spaces.set(tabState.spaceId, {
              ...existingSpace,
              browserContextId:
                tabState.browserContextId ?? existingSpace.browserContextId,
              isolated: Boolean(tabState.browserContextId ?? existingSpace.browserContextId),
              activeTabId: existingSpace.activeTabId ?? tabState.id,
            });
          } else {
            const now = Date.now();
            this.spaces.set(tabState.spaceId, {
              id: tabState.spaceId,
              name: tabState.spaceId,
              kind: "agent",
              ownership: "agent",
              status: "active",
              isolated: Boolean(tabState.browserContextId),
              browserContextId: tabState.browserContextId,
              activeTabId: tabState.id,
              handoffReason: null,
              userTakeoverActive: false,
              callerKey: null,
              createdAt: now,
              updatedAt: now,
            });
          }
        }
      }
      if (sync.watchedSpaceId && this.spaces.has(sync.watchedSpaceId)) {
        this.watchedSpaceId = sync.watchedSpaceId;
      }
      this.syncWatchedActiveTab();
    } else {
      this.runtimeStatus = "stopped";
    }

    this.emitBadgeUpdate();
    this.broadcastState();
    return this.getStatus();
  }

  async unregisterElectronBridge(bridgeId?: string): Promise<BuiltinBrowserStatusResponse> {
    if (!this.electronAdapter) {
      return this.getStatus();
    }
    if (bridgeId && this.electronAdapter.bridgeId !== bridgeId) {
      return this.getStatus();
    }
    await this.detachElectronBridgeInternal();
    return this.getStatus();
  }

  private async detachElectronBridgeInternal(): Promise<void> {
    const adapter = this.electronAdapter;
    this.electronAdapter = null;
    this.activeAdapter = this.standaloneAdapter;
    if (adapter) {
      await adapter.close().catch(() => undefined);
    }
    this.tabs.clear();
    this.spaces.clear();
    this.ensureUserSpace();
    this.watchedSpaceId = USER_SPACE_ID;
    this.activeTabId = null;
    this.launchMode = "headless";
    this.runtimeStatus = "stopped";
    this.emitBadgeUpdate();
    this.broadcastState();
  }

  private registerTabRuntime(state: EngineTabState): ManagedTabRuntime {
    const tab: ManagedTabRuntime = {
      targetId: state.id,
      spaceId: state.spaceId,
      browserContextId: state.browserContextId,
      title: state.title,
      url: state.url,
      loading: state.loading,
      canGoBack: state.canGoBack,
      canGoForward: state.canGoForward,
      snapshotNodes: new Map(),
    };
    this.tabs.set(state.id, tab);
    const space = this.spaces.get(state.spaceId);
    if (space && !space.activeTabId) {
      space.activeTabId = state.id;
    }
    return tab;
  }

  private isSpaceReadOnlyForUser(space: ManagedSpaceRuntime): boolean {
    if (space.kind === "user") return false;
    return !(space.ownership === "agentDelegatedToUser" && space.userTakeoverActive);
  }

  private async syncWatchedTargetToAdapter(): Promise<void> {
    if (!this.activeAdapter.setWatchedTarget) return;
    const watched = this.spaces.get(this.watchedSpaceId) ?? this.ensureUserSpace();
    const activeTab = this.syncWatchedActiveTab();
    await this.activeAdapter
      .setWatchedTarget({
        spaceId: watched.id,
        tabId: activeTab?.targetId ?? null,
        readOnly: this.isSpaceReadOnlyForUser(watched),
      })
      .catch(() => undefined);
  }

  setUtilityBadgeEmitter(
    emitter: ((badge: StudioPluginUtilityBadgeUpdate) => void) | null,
  ): void {
    this.badgeEmitter = emitter;
    this.lastEmittedBadgeCount = -1;
    this.emitBadgeUpdate();
  }

  getMcpPromptHint(role: SessionRole): string | null {
    if (!this.shouldAutoMountWorkerMcp()) return null;
    if (!BROWSER_MCP_ALLOWED_PROMPT_ROLES.has(role)) return null;
    return BROWSER_MCP_PROMPT_HINT;
  }

  private ensureUserSpace(): ManagedSpaceRuntime {
    const existing = this.spaces.get(USER_SPACE_ID);
    if (existing) return existing;
    const now = Date.now();
    const userSpace: ManagedSpaceRuntime = {
      id: USER_SPACE_ID,
      name: USER_SPACE_NAME,
      kind: "user",
      ownership: "user",
      status: "active",
      isolated: false,
      browserContextId: null,
      activeTabId: null,
      handoffReason: null,
      userTakeoverActive: false,
      callerKey: null,
      createdAt: now,
      updatedAt: now,
    };
    this.spaces.set(USER_SPACE_ID, userSpace);
    return userSpace;
  }

  private hasScreencastSubscribers(): boolean {
    for (const sub of this.subscriptions) {
      if (!sub.eventsOnly) return true;
    }
    return false;
  }

  private getTabsInSpace(spaceId: string): ManagedTabRuntime[] {
    const out: ManagedTabRuntime[] = [];
    for (const tab of this.tabs.values()) {
      if (tab.spaceId === spaceId) out.push(tab);
    }
    return out;
  }

  private serializeSpace(space: ManagedSpaceRuntime): BuiltinBrowserSpace {
    const spaceTabs = this.getTabsInSpace(space.id);
    const activeId =
      space.activeTabId && spaceTabs.some((t) => t.targetId === space.activeTabId)
        ? space.activeTabId
        : (spaceTabs[0]?.targetId ?? null);
    return {
      id: space.id,
      name: space.name,
      kind: space.kind,
      ownership: space.ownership,
      status: space.status,
      isolated: space.isolated,
      browserContextId: space.browserContextId,
      activeTabId: activeId,
      tabs: spaceTabs.map((t) => ({
        id: t.targetId,
        title: t.title,
        url: t.url,
        active: t.targetId === activeId,
        loading: t.loading,
        canGoBack: t.canGoBack,
        canGoForward: t.canGoForward,
      })),
      handoffReason: space.handoffReason,
      userTakeoverActive: space.userTakeoverActive,
      createdAt: space.createdAt,
      updatedAt: space.updatedAt,
    };
  }

  private getPendingHandoffCount(): number {
    let count = 0;
    for (const space of this.spaces.values()) {
      if (
        space.kind === "agent" &&
        space.status === "handoff_pending" &&
        space.ownership === "agentDelegatedToUser"
      ) {
        count += 1;
      }
    }
    return count;
  }

  private emitBadgeUpdate(): void {
    const count = this.getPendingHandoffCount();
    if (count === this.lastEmittedBadgeCount) return;
    this.lastEmittedBadgeCount = count;
    if (!this.badgeEmitter) return;
    try {
      this.badgeEmitter({
        count,
        tone: "warning",
        label: count > 0 ? `${count} 个 AI 浏览空间待接管` : undefined,
      });
    } catch {
      // ignore broadcaster errors
    }
  }

  listSpaces(): BuiltinBrowserSpace[] {
    const userSpace = this.ensureUserSpace();
    const activeAgents: ManagedSpaceRuntime[] = [];
    const finishedAgents: ManagedSpaceRuntime[] = [];
    for (const space of this.spaces.values()) {
      if (space.id === USER_SPACE_ID) continue;
      if (space.status === "finished") {
        finishedAgents.push(space);
      } else {
        activeAgents.push(space);
      }
    }
    activeAgents.sort((a, b) => b.updatedAt - a.updatedAt);
    finishedAgents.sort((a, b) => b.updatedAt - a.updatedAt);
    return [
      this.serializeSpace(userSpace),
      ...activeAgents.map((s) => this.serializeSpace(s)),
      ...finishedAgents.slice(0, MAX_FINISHED_SPACES).map((s) => this.serializeSpace(s)),
    ];
  }

  private pruneFinishedSpaces(): void {
    const finished: ManagedSpaceRuntime[] = [];
    for (const space of this.spaces.values()) {
      if (space.kind === "agent" && space.status === "finished") {
        finished.push(space);
      }
    }
    if (finished.length <= MAX_FINISHED_SPACES) return;
    finished.sort((a, b) => b.updatedAt - a.updatedAt);
    for (const stale of finished.slice(MAX_FINISHED_SPACES)) {
      this.spaces.delete(stale.id);
    }
  }

  private syncWatchedActiveTab(): ManagedTabRuntime | null {
    const watched = this.spaces.get(this.watchedSpaceId) ?? this.ensureUserSpace();
    if (watched.status === "finished") {
      this.watchedSpaceId = USER_SPACE_ID;
      return this.syncWatchedActiveTab();
    }
    const tabsInWatched = this.getTabsInSpace(watched.id);
    const active =
      (watched.activeTabId
        ? tabsInWatched.find((t) => t.targetId === watched.activeTabId)
        : undefined) ??
      tabsInWatched[0] ??
      null;
    watched.activeTabId = active?.targetId ?? null;
    this.activeTabId = watched.activeTabId;
    return active;
  }

  private resolveSpaceOrThrow(spaceId?: string): ManagedSpaceRuntime {
    const targetId = spaceId?.trim() || this.watchedSpaceId || USER_SPACE_ID;
    const space = this.spaces.get(targetId);
    if (!space) {
      throw new ServiceError(`未找到浏览空间 '${targetId}'`, 404, "SPACE_NOT_FOUND");
    }
    return space;
  }

  private assertSpaceWritableByUser(space: ManagedSpaceRuntime): void {
    if (space.status === "finished") {
      throw new ServiceError("该 AI 浏览空间已结束", 409, "SPACE_FINISHED");
    }
    if (space.kind === "user") return;
    if (space.ownership === "agentDelegatedToUser" && space.userTakeoverActive) return;
    throw new ServiceError(
      "当前为 AI 空间只读观摩模式，请先点击「接管」后再交互。",
      403,
      "SPACE_READ_ONLY",
    );
  }

  private assertSpaceWritableByAgent(space: ManagedSpaceRuntime): void {
    if (space.kind === "user" || space.id === USER_SPACE_ID) {
      throw new ServiceError(
        "AI Agent 无权修改或关闭用户「我的空间」及其标签页。",
        403,
        "USER_SPACE_PROTECTED",
      );
    }
    if (space.status === "finished") {
      throw new ServiceError(`AI 空间 '${space.name}' 已结束。`, 409, "SPACE_FINISHED");
    }
    if (space.ownership !== "agent") {
      throw new ServiceError(
        `AI 空间 '${space.name}' 已移交用户接管，请等待用户完成操作并点击「完成并交回 AI」后再继续。`,
        409,
        "SPACE_DELEGATED_TO_USER",
      );
    }
  }

  private getPluginConfig(): Record<string, unknown> {
    return this.studioPluginService.getPlugin(BUILTIN_BROWSER_PLUGIN_ID)?.config ?? {};
  }

  isPluginActive(): boolean {
    return this.studioPluginService.isPluginActive(BUILTIN_BROWSER_PLUGIN_ID);
  }

  shouldAutoMountWorkerMcp(): boolean {
    if (!this.isPluginActive()) return false;
    return this.getPluginConfig().autoMountWorkerMcp !== false;
  }

  assertPluginActive(): void {
    if (!this.isPluginActive()) {
      throw new ServiceError(
        "「内置浏览器」插件未安装或已禁用，请在设置中心的「插件与扩展」中安装并启用。",
        403,
        "PLUGIN_DISABLED",
      );
    }
  }

  private getRuntimeInfo(): BuiltinBrowserRuntimeInfo {
    return this.activeAdapter.getRuntimeInfo();
  }

  private syncViewportFromConfig(): void {
    const cfg = this.getPluginConfig();
    const presetRaw = cfg.defaultViewport;
    if (
      this.runtimeStatus !== "running" &&
      (presetRaw === "desktop" || presetRaw === "tablet" || presetRaw === "mobile")
    ) {
      this.viewport = {
        ...VIEWPORT_PRESETS[presetRaw],
        preset: presetRaw,
      };
    }
  }

  getMcpInfo(): BuiltinBrowserMcpInfo {
    const active = this.isPluginActive();
    const autoMount = this.shouldAutoMountWorkerMcp();
    return {
      enabled: active,
      autoMountWorkerMcp: autoMount,
      serverName: "gs-browser",
      httpEndpointPath: `${BUILTIN_BROWSER_API_PREFIX}/mcp`,
      toolCount: BROWSER_MCP_TOOLS.length,
      tools: BROWSER_MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
    };
  }

  getStatus(): BuiltinBrowserStatusResponse {
    this.syncViewportFromConfig();
    const rec = this.studioPluginService.getPlugin(BUILTIN_BROWSER_PLUGIN_ID);
    const activeWatchedTab = this.syncWatchedActiveTab();
    const watchedSpace = this.spaces.get(this.watchedSpaceId) ?? this.ensureUserSpace();
    const tabs: BuiltinBrowserTab[] = this.getTabsInSpace(watchedSpace.id).map((t) => ({
      id: t.targetId,
      title: t.title,
      url: t.url,
      active: t.targetId === activeWatchedTab?.targetId,
      loading: t.loading,
      canGoBack: t.canGoBack,
      canGoForward: t.canGoForward,
    }));
    const spaces = this.listSpaces();
    const pendingHandoffCount = this.getPendingHandoffCount();

    return {
      pluginId: BUILTIN_BROWSER_PLUGIN_ID,
      pluginInstalled: Boolean(rec?.installed),
      pluginEnabled: Boolean(rec?.installed && rec?.enabled),
      running: this.runtimeStatus === "running" && this.activeAdapter.isRunning(),
      status: this.runtimeStatus,
      mode: this.activeAdapter.getLaunchMode(),
      error: this.lastError,
      instanceId: this.activeAdapter.getInstanceId(),
      cdpWsUrl: this.activeAdapter.getCdpWsUrl(),
      profileDir: this.activeAdapter.getProfileDir(),
      profileSizeBytes: this.activeAdapter.getProfileSizeBytes(),
      runtime: this.getRuntimeInfo(),
      activeTabId: activeWatchedTab?.targetId ?? null,
      tabs,
      spaces,
      watchedSpaceId: watchedSpace.id,
      pendingHandoffCount,
      viewport: this.viewport,
      screencastActive: this.activeAdapter.isScreencastActive(),
      connectedClients: this.subscriptions.size,
      consoleCount: this.consoleEntries.length,
      renderMode: this.activeAdapter.renderMode,
      engineMode: this.activeAdapter.mode,
      devToolsOpen: this.activeAdapter.isDevToolsOpen(),
      bridgeConnected: this.electronAdapter !== null,
      mcp: this.getMcpInfo(),
    };
  }

  async provisionRuntime(
    body: BuiltinBrowserProvisionBody = { forceReinstall: false },
  ): Promise<BuiltinBrowserStatusResponse> {
    this.assertPluginActive();
    const cfg = this.getPluginConfig();
    const mirror = (body.mirror ??
      (typeof cfg.runtimeMirror === "string"
        ? (cfg.runtimeMirror as BuiltinBrowserMirrorSource)
        : "auto")) as BuiltinBrowserMirrorSource;
    const customMirrorUrl =
      body.customMirrorUrl ??
      (typeof cfg.customMirrorUrl === "string" ? cfg.customMirrorUrl : undefined);

    if (body.forceReinstall && this.runtimeStatus === "running") {
      await this.stop();
    }
    await this.activeAdapter.provisionRuntime({
      mirror,
      customMirrorUrl,
      version: body.version,
      forceReinstall: Boolean(body.forceReinstall),
    });
    this.broadcastState();
    return this.getStatus();
  }

  async removeRuntime(): Promise<BuiltinBrowserStatusResponse> {
    this.assertPluginActive();
    await this.stop();
    await this.activeAdapter.removeRuntime();
    this.broadcastState();
    return this.getStatus();
  }

  async resetProfile(): Promise<{
    ok: true;
    profileDir: string;
    status: BuiltinBrowserStatusResponse;
  }> {
    this.assertPluginActive();
    await this.stop();
    const profileDir = await this.activeAdapter.resetProfile();
    this.consoleEntries = [];
    this.broadcastState();
    return {
      ok: true,
      profileDir,
      status: this.getStatus(),
    };
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private touchIdleTimer(): void {
    this.clearIdleTimer();
    if (
      this.activeAdapter.mode === "electron-native" ||
      this.runtimeStatus !== "running" ||
      this.hasScreencastSubscribers() ||
      this.launchMode === "headed"
    ) {
      return;
    }
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (
        !this.hasScreencastSubscribers() &&
        this.launchMode === "headless" &&
        this.runtimeStatus === "running"
      ) {
        void this.stop().catch(() => undefined);
      }
    }, IDLE_STOP_TIMEOUT_MS);
    this.idleTimer.unref?.();
  }

  async openLoginWindow(url?: string): Promise<BuiltinBrowserStatusResponse> {
    this.assertPluginActive();
    if (this.activeAdapter.mode === "electron-native") {
      if (!this.activeAdapter.isRunning()) {
        await this.launch({ url: url?.trim() || undefined, autoProvision: true });
      }
      const res = await this.activeAdapter.openLoginWindow({
        url: url?.trim() || undefined,
        viewport: this.viewport,
        allowAutoProvision: true,
      });
      this.launchMode = res.mode;
      this.broadcastState();
      return this.getStatus();
    }
    return this.launch({
      url: url?.trim() || undefined,
      mode: "headed",
      autoProvision: true,
    });
  }

  async returnToHeadless(url?: string): Promise<BuiltinBrowserStatusResponse> {
    this.assertPluginActive();
    if (this.activeAdapter.mode === "electron-native") {
      const res = await this.activeAdapter.closeLoginWindow({
        url: url?.trim() || undefined,
        viewport: this.viewport,
        allowAutoProvision: true,
      });
      this.launchMode = res.mode;
      this.broadcastState();
      return this.getStatus();
    }
    return this.launch({
      url: url?.trim() || undefined,
      mode: "headless",
      autoProvision: true,
    });
  }

  private handleUnexpectedDisconnect(prevMode: BuiltinBrowserLaunchMode, wasIntentional: boolean): void {
    const watchedSpace = this.spaces.get(this.watchedSpaceId);
    if (
      !wasIntentional &&
      prevMode === "headed" &&
      watchedSpace &&
      watchedSpace.kind === "agent" &&
      watchedSpace.ownership === "agentDelegatedToUser" &&
      watchedSpace.status !== "finished"
    ) {
      const watchedTab = this.syncWatchedActiveTab();
      this.preservedModeSwitchSpace = {
        space: { ...watchedSpace, activeTabId: null },
        resumeUrl:
          watchedTab?.url && watchedTab.url !== "about:blank"
            ? watchedTab.url
            : undefined,
      };
    }
    this.clearIdleTimer();
    this.tabs.clear();
    this.spaces.clear();
    this.ensureUserSpace();
    this.watchedSpaceId = USER_SPACE_ID;
    this.activeTabId = null;
    this.launchMode = "headless";
    if (this.runtimeStatus === "running") {
      this.runtimeStatus = "stopped";
    }
    this.emitBadgeUpdate();
    this.broadcastState();

    // 当用户手动关闭可见登录窗口时，自动以同一隔离 Profile 切回后台无头模式，确保登录态立即可用
    if (!wasIntentional && prevMode === "headed" && this.isPluginActive() && !this.launchingPromise) {
      void this.launch({ mode: "headless", autoProvision: false }).catch(() => undefined);
    }
  }

  async launch(input: BuiltinBrowserLaunchBody = {}): Promise<BuiltinBrowserStatusResponse> {
    this.assertPluginActive();
    if (this.launchingPromise) return this.launchingPromise;

    const targetMode: BuiltinBrowserLaunchMode = input.mode ?? this.launchMode ?? "headless";
    if (this.runtimeStatus === "running" && this.activeAdapter.isRunning()) {
      if (this.launchMode === targetMode || this.activeAdapter.mode === "electron-native") {
        this.touchIdleTimer();
        if (input.url?.trim()) {
          return this.navigate({ url: input.url.trim(), spaceId: USER_SPACE_ID });
        }
        return this.getStatus();
      }
      // 切换 headless <-> headed 时保留当前活跃页面地址与已接管 AI 空间并先安全释放单实例锁
      const watchedSpace = this.spaces.get(this.watchedSpaceId);
      const watchedTab = this.syncWatchedActiveTab();
      const preserved =
        watchedSpace &&
        watchedSpace.kind === "agent" &&
        watchedSpace.ownership === "agentDelegatedToUser" &&
        watchedSpace.status !== "finished"
          ? {
              space: { ...watchedSpace, activeTabId: null },
              resumeUrl:
                input.url?.trim() ||
                (watchedTab?.url && watchedTab.url !== "about:blank"
                  ? watchedTab.url
                  : undefined),
            }
          : null;
      const userTab = this.getTabsInSpace(USER_SPACE_ID)[0];
      const resumeUrl =
        !preserved
          ? input.url?.trim() ||
            (userTab?.url && userTab.url !== "about:blank" ? userTab.url : undefined)
          : undefined;
      this.launchingPromise = (async () => {
        await this.stop({ preserveModeSwitch: Boolean(preserved) });
        if (preserved) {
          this.preservedModeSwitchSpace = preserved;
        }
        return this.launchInternal({
          ...input,
          mode: targetMode,
          ...(resumeUrl ? { url: resumeUrl } : {}),
        });
      })();
      try {
        return await this.launchingPromise;
      } finally {
        this.launchingPromise = null;
      }
    }

    this.launchingPromise = this.launchInternal({ ...input, mode: targetMode });
    try {
      return await this.launchingPromise;
    } finally {
      this.launchingPromise = null;
    }
  }

  private async launchInternal(
    input: BuiltinBrowserLaunchBody,
  ): Promise<BuiltinBrowserStatusResponse> {
    const mode: BuiltinBrowserLaunchMode = input.mode ?? "headless";
    this.intentionalStop = false;
    this.launchMode = mode;
    this.lastError = null;
    this.runtimeStatus = "starting";
    this.broadcastState();

    const cfg = this.getPluginConfig();
    if (input.viewport) {
      const preset = input.viewport.preset ?? this.viewport.preset;
      const base = VIEWPORT_PRESETS[preset];
      this.viewport = {
        width: input.viewport.width ?? base.width,
        height: input.viewport.height ?? base.height,
        deviceScaleFactor: input.viewport.deviceScaleFactor ?? base.deviceScaleFactor,
        preset,
      };
    }

    const allowAutoProvision =
      input.autoProvision === true ||
      (input.autoProvision === undefined && cfg.autoProvisionOnLaunch !== false);

    if (this.activeAdapter.mode === "standalone-chromium") {
      const runtimeInfo = this.getRuntimeInfo();
      if (!runtimeInfo.ready || !runtimeInfo.executablePath) {
        if (!allowAutoProvision) {
          this.runtimeStatus = "error";
          this.lastError = "独立完整版 Chromium 内核尚未准备，请等待自动准备或点击重试。";
          this.broadcastState();
          throw new ServiceError(this.lastError, 409, "RUNTIME_NOT_PROVISIONED");
        }
        try {
          await this.provisionRuntime({ forceReinstall: false });
        } catch (err) {
          this.runtimeStatus = "error";
          this.lastError = err instanceof Error ? err.message : String(err);
          this.broadcastState();
          throw new ServiceError(this.lastError, 502, "RUNTIME_PROVISION_FAILED");
        }
      }
    }

    const defaultUrlRaw =
      input.url?.trim() ||
      (typeof cfg.defaultUrl === "string" && cfg.defaultUrl.trim()
        ? cfg.defaultUrl.trim()
        : "about:blank");
    const initialUrl = normalizeNavigateUrl(defaultUrlRaw);

    try {
      const launchRes = await this.activeAdapter.launch({
        mode,
        initialUrl,
        viewport: this.viewport,
        allowAutoProvision,
      });

      this.tabs.clear();
      this.spaces.clear();
      this.ensureUserSpace();
      this.watchedSpaceId = USER_SPACE_ID;
      this.activeTabId = null;

      for (const tabState of launchRes.discoveredTabs ?? []) {
        this.registerTabRuntime(tabState);
      }

      if (this.getTabsInSpace(USER_SPACE_ID).length === 0) {
        await this.createTabInSpace(USER_SPACE_ID, {
          url: initialUrl,
          switchWatched: false,
        });
      } else if (initialUrl !== "about:blank") {
        await this.navigateInternal({ url: initialUrl, spaceId: USER_SPACE_ID });
      }

      if (this.preservedModeSwitchSpace) {
        const preserved = this.preservedModeSwitchSpace;
        this.preservedModeSwitchSpace = null;
        this.spaces.set(preserved.space.id, {
          ...preserved.space,
          isolated: false,
          browserContextId: null,
          updatedAt: Date.now(),
        });
        await this.createTabInSpace(preserved.space.id, {
          url: preserved.resumeUrl || "about:blank",
          switchWatched: false,
        });
        this.watchedSpaceId = preserved.space.id;
      }

      this.syncWatchedActiveTab();
      await this.syncWatchedTargetToAdapter();
      this.runtimeStatus = "running";
      if (this.hasScreencastSubscribers()) {
        await this.ensureScreencastRunning().catch(() => undefined);
      }
      this.touchIdleTimer();
      this.emitBadgeUpdate();
      this.broadcastState();
      return this.getStatus();
    } catch (err) {
      await this.stop().catch(() => undefined);
      this.runtimeStatus = "error";
      this.lastError = err instanceof Error ? err.message : String(err);
      this.broadcastState();
      throw err;
    }
  }

  async stop(options?: { preserveModeSwitch?: boolean }): Promise<BuiltinBrowserStatusResponse> {
    this.intentionalStop = true;
    this.clearIdleTimer();
    this.tabs.clear();
    if (!options?.preserveModeSwitch) {
      this.preservedModeSwitchSpace = null;
    }
    this.spaces.clear();
    this.ensureUserSpace();
    this.watchedSpaceId = USER_SPACE_ID;
    this.activeTabId = null;
    this.launchMode = "headless";
    this.runtimeStatus = "stopped";
    this.lastError = null;

    await this.activeAdapter.stop(options).catch(() => undefined);

    this.emitBadgeUpdate();
    this.broadcastState();
    return this.getStatus();
  }

  async close(): Promise<void> {
    this.intentionalStop = true;
    this.clearIdleTimer();
    this.runtimeManager.cancelProvision();
    await this.stop();
    if (this.electronAdapter) {
      await this.electronAdapter.close().catch(() => undefined);
      this.electronAdapter = null;
    }
    await this.standaloneAdapter.close().catch(() => undefined);
    this.activeAdapter = this.standaloneAdapter;
    this.subscriptions.clear();
  }

  private async ensureRunning(): Promise<BrowserEngineAdapter> {
    this.assertPluginActive();
    if (!this.activeAdapter.isRunning()) {
      await this.launch({ autoProvision: true });
    }
    if (!this.activeAdapter.isRunning()) {
      throw new ServiceError("独立浏览器内核未就绪", 503, "BROWSER_KERNEL_NOT_RUNNING");
    }
    this.touchIdleTimer();
    return this.activeAdapter;
  }

  private resolveTargetTab(tabId?: string, spaceId?: string): ManagedTabRuntime {
    if (tabId) {
      const explicit = this.tabs.get(tabId);
      if (!explicit) {
        throw new ServiceError(`未找到标签页 '${tabId}'`, 404, "BROWSER_TAB_NOT_FOUND");
      }
      if (spaceId && explicit.spaceId !== spaceId) {
        throw new ServiceError(
          `标签页 '${tabId}' 不属于空间 '${spaceId}'`,
          403,
          "BROWSER_TAB_SPACE_MISMATCH",
        );
      }
      return explicit;
    }
    const targetSpace = this.resolveSpaceOrThrow(spaceId);
    const spaceTabs = this.getTabsInSpace(targetSpace.id);
    const active =
      (targetSpace.activeTabId
        ? spaceTabs.find((t) => t.targetId === targetSpace.activeTabId)
        : undefined) ?? spaceTabs[0];
    if (!active) {
      throw new ServiceError("当前没有可用标签页", 404, "BROWSER_TAB_NOT_FOUND");
    }
    targetSpace.activeTabId = active.targetId;
    if (targetSpace.id === this.watchedSpaceId) {
      this.activeTabId = active.targetId;
    }
    return active;
  }

  private async createTabInSpace(
    spaceId: string,
    opts: { url?: string; switchWatched?: boolean } = {},
  ): Promise<ManagedTabRuntime> {
    const adapter = await this.ensureRunning();
    const space = this.resolveSpaceOrThrow(spaceId);
    const targetUrl = normalizeNavigateUrl(opts.url?.trim() || "about:blank");
    const tabState = await adapter.createTab({
      spaceId: space.id,
      spaceKind: space.kind,
      browserContextId: space.browserContextId,
      url: targetUrl,
      viewport: this.viewport,
      switchWatched: Boolean(opts.switchWatched),
      readOnly: this.isSpaceReadOnlyForUser(space),
    });
    const tab = this.registerTabRuntime(tabState);
    space.activeTabId = tab.targetId;
    space.updatedAt = Date.now();
    if (opts.switchWatched) {
      this.watchedSpaceId = space.id;
    }
    if (space.id === this.watchedSpaceId) {
      this.activeTabId = tab.targetId;
      await this.syncWatchedTargetToAdapter();
      if (this.hasScreencastSubscribers()) {
        await this.restartScreencastForWatchedTab();
      }
    }
    return tab;
  }

  async openAgentSpace(
    opts: {
      name?: string;
      url?: string;
      isolated?: boolean;
      callerKey?: string | null;
      createNew?: boolean;
    } = {},
  ): Promise<{ space: BuiltinBrowserSpace; tabId: string; status: BuiltinBrowserStatusResponse }> {
    const adapter = await this.ensureRunning();
    const cleanName = opts.name?.trim() || null;
    const callerKey = opts.callerKey?.trim() || null;

    let space: ManagedSpaceRuntime | null = null;
    if (!opts.createNew) {
      for (const candidate of this.spaces.values()) {
        if (candidate.kind !== "agent" || candidate.status === "finished") continue;
        if (cleanName && candidate.name === cleanName) {
          space = candidate;
          break;
        }
        if (!cleanName && callerKey && candidate.callerKey === callerKey) {
          space = candidate;
          break;
        }
      }
    }

    let tab: ManagedTabRuntime;
    if (space) {
      const existingTabs = this.getTabsInSpace(space.id);
      if (existingTabs.length === 0) {
        tab = await this.createTabInSpace(space.id, {
          url: opts.url ?? "about:blank",
          switchWatched: false,
        });
      } else {
        tab =
          (space.activeTabId
            ? existingTabs.find((t) => t.targetId === space!.activeTabId)
            : undefined) ?? existingTabs[0]!;
        if (opts.url?.trim()) {
          this.assertSpaceWritableByAgent(space);
          await this.navigateInternal({
            url: opts.url.trim(),
            tabId: tab.targetId,
            spaceId: space.id,
          });
        }
      }
      space.updatedAt = Date.now();
    } else {
      const id = `space-agent-${crypto.randomUUID().slice(0, 8)}`;
      const now = Date.now();
      let browserContextId: string | null = null;
      const isolated = Boolean(opts.isolated);
      if (isolated) {
        browserContextId = await adapter.createIsolatedContext(id);
      }
      const nextCount =
        Array.from(this.spaces.values()).filter((s) => s.kind === "agent").length + 1;
      space = {
        id,
        name: cleanName ?? `AI 空间 ${nextCount}`,
        kind: "agent",
        ownership: "agent",
        status: "active",
        isolated,
        browserContextId,
        activeTabId: null,
        handoffReason: null,
        userTakeoverActive: false,
        callerKey,
        createdAt: now,
        updatedAt: now,
      };
      this.spaces.set(id, space);
      // 背景标签页绝不调用 setWatchedTarget / Target.activateTarget，零焦点抢占
      tab = await this.createTabInSpace(id, {
        url: opts.url ?? "about:blank",
        switchWatched: false,
      });
    }

    this.broadcastState();
    return {
      space: this.serializeSpace(space),
      tabId: tab.targetId,
      status: this.getStatus(),
    };
  }

  async watchSpace(spaceId: string): Promise<BuiltinBrowserStatusResponse> {
    this.assertPluginActive();
    const space = this.resolveSpaceOrThrow(spaceId);
    if (space.status === "finished") {
      throw new ServiceError("该 AI 浏览空间已结束，无法切换观摩。", 409, "SPACE_FINISHED");
    }
    this.watchedSpaceId = space.id;
    this.syncWatchedActiveTab();
    await this.syncWatchedTargetToAdapter();
    if (this.hasScreencastSubscribers()) {
      await this.restartScreencastForWatchedTab().catch(() => undefined);
    }
    this.broadcastState();
    return this.getStatus();
  }

  async handOffSpace(
    spaceId: string,
    reason: string,
  ): Promise<{ space: BuiltinBrowserSpace; status: BuiltinBrowserStatusResponse }> {
    this.assertPluginActive();
    const space = this.resolveSpaceOrThrow(spaceId);
    if (space.kind === "user" || space.id === USER_SPACE_ID) {
      throw new ServiceError("用户「我的空间」无需请求接管。", 400, "INVALID_SPACE_HANDOFF");
    }
    if (space.status === "finished") {
      throw new ServiceError("该 AI 浏览空间已结束。", 409, "SPACE_FINISHED");
    }
    const cleanReason = reason.trim();
    if (!cleanReason) {
      throw new ServiceError("请提供需要用户接管的原因。", 400, "MISSING_HANDOFF_REASON");
    }
    space.ownership = "agentDelegatedToUser";
    space.status = "handoff_pending";
    space.userTakeoverActive = false;
    space.handoffReason = cleanReason;
    space.updatedAt = Date.now();
    const serialized = this.serializeSpace(space);
    this.broadcast({
      type: "space_handoff",
      space: serialized,
      reason: cleanReason,
      timestamp: Date.now(),
    });
    this.emitBadgeUpdate();
    this.broadcastState();
    return { space: serialized, status: this.getStatus() };
  }

  async takeOverSpace(spaceId: string): Promise<BuiltinBrowserStatusResponse> {
    this.assertPluginActive();
    const space = this.resolveSpaceOrThrow(spaceId);
    if (space.kind === "user" || space.id === USER_SPACE_ID) {
      return this.watchSpace(USER_SPACE_ID);
    }
    if (space.status === "finished") {
      throw new ServiceError("该 AI 浏览空间已结束。", 409, "SPACE_FINISHED");
    }
    space.ownership = "agentDelegatedToUser";
    space.status = "active";
    space.userTakeoverActive = true;
    space.updatedAt = Date.now();
    this.watchedSpaceId = space.id;
    this.syncWatchedActiveTab();
    await this.syncWatchedTargetToAdapter();
    if (this.hasScreencastSubscribers()) {
      await this.restartScreencastForWatchedTab().catch(() => undefined);
    }
    this.emitBadgeUpdate();
    this.broadcastState();
    return this.getStatus();
  }

  async handBackSpace(spaceId: string): Promise<BuiltinBrowserStatusResponse> {
    this.assertPluginActive();
    const space = this.resolveSpaceOrThrow(spaceId);
    if (space.kind === "user" || space.id === USER_SPACE_ID) {
      throw new ServiceError("用户「我的空间」不能交回 AI。", 400, "INVALID_SPACE_HANDBACK");
    }
    if (space.status === "finished") {
      throw new ServiceError("该 AI 浏览空间已结束。", 409, "SPACE_FINISHED");
    }
    space.ownership = "agent";
    space.status = "active";
    space.userTakeoverActive = false;
    space.handoffReason = null;
    space.updatedAt = Date.now();
    if (this.activeAdapter.setTabReadOnly) {
      for (const tab of this.getTabsInSpace(space.id)) {
        await this.activeAdapter.setTabReadOnly(tab.targetId, true).catch(() => undefined);
      }
    }
    if (this.watchedSpaceId === space.id) {
      await this.syncWatchedTargetToAdapter();
    }
    this.emitBadgeUpdate();
    this.broadcastState();
    return this.getStatus();
  }

  async finishAgentSpace(
    spaceId: string,
  ): Promise<{ finished: true; spaceId: string; closedTabs: number; status: BuiltinBrowserStatusResponse }> {
    this.assertPluginActive();
    const space = this.resolveSpaceOrThrow(spaceId);
    if (space.kind === "user" || space.id === USER_SPACE_ID) {
      throw new ServiceError(
        "禁止结束或关闭用户「我的空间」。",
        403,
        "USER_SPACE_PROTECTED",
      );
    }
    const spaceTabs = this.getTabsInSpace(space.id);
    let closedTabs = 0;
    for (const tab of spaceTabs) {
      if (this.activeAdapter.isRunning()) {
        await this.activeAdapter.closeTab(tab.targetId).catch(() => undefined);
      }
      this.tabs.delete(tab.targetId);
      closedTabs += 1;
    }
    if (space.isolated && space.browserContextId && this.activeAdapter.isRunning()) {
      await this.activeAdapter
        .disposeIsolatedContext(space.browserContextId)
        .catch(() => undefined);
    }
    space.status = "finished";
    space.ownership = "agent";
    space.userTakeoverActive = false;
    space.handoffReason = null;
    space.activeTabId = null;
    space.browserContextId = null;
    space.updatedAt = Date.now();
    this.pruneFinishedSpaces();

    if (this.watchedSpaceId === space.id) {
      this.watchedSpaceId = USER_SPACE_ID;
      this.syncWatchedActiveTab();
      await this.syncWatchedTargetToAdapter();
      if (this.hasScreencastSubscribers()) {
        await this.restartScreencastForWatchedTab().catch(() => undefined);
      }
    }
    this.emitBadgeUpdate();
    this.broadcastState();
    return {
      finished: true,
      spaceId: space.id,
      closedTabs,
      status: this.getStatus(),
    };
  }

  async createTab(
    input: BuiltinBrowserCreateTabBody = {},
    options?: { actor?: "user" | "agent" },
  ): Promise<BuiltinBrowserStatusResponse> {
    await this.ensureRunning();
    const space = this.resolveSpaceOrThrow(input.spaceId);
    if (options?.actor === "agent") {
      this.assertSpaceWritableByAgent(space);
    } else {
      this.assertSpaceWritableByUser(space);
    }
    await this.createTabInSpace(space.id, {
      url: input.url,
      switchWatched: false,
    });
    this.broadcastState();
    return this.getStatus();
  }

  async activateTab(
    tabId: string,
    options?: { actor?: "user" | "agent"; spaceId?: string },
  ): Promise<BuiltinBrowserStatusResponse> {
    const adapter = await this.ensureRunning();
    const tab = this.tabs.get(tabId);
    if (!tab) {
      throw new ServiceError(`未找到标签页 '${tabId}'`, 404, "BROWSER_TAB_NOT_FOUND");
    }
    const space = this.resolveSpaceOrThrow(options?.spaceId ?? tab.spaceId);
    if (tab.spaceId !== space.id) {
      throw new ServiceError(
        `标签页 '${tabId}' 不属于空间 '${space.id}'`,
        403,
        "BROWSER_TAB_SPACE_MISMATCH",
      );
    }
    if (options?.actor === "agent") {
      this.assertSpaceWritableByAgent(space);
    }
    space.activeTabId = tabId;
    space.updatedAt = Date.now();
    await this.refreshTabHistory(tab).catch(() => undefined);
    // 仅用户操作当前观摩空间时才激活底层 target / reparent 与重切 screencast，AI 后台绝不抢占
    if (options?.actor !== "agent" && space.id === this.watchedSpaceId) {
      this.activeTabId = tabId;
      await adapter.activateTab(tabId, { activateTarget: true }).catch(() => undefined);
      await this.syncWatchedTargetToAdapter();
      if (this.hasScreencastSubscribers()) {
        await this.restartScreencastForWatchedTab();
      }
    }
    this.broadcastState();
    return this.getStatus();
  }

  async closeTab(
    tabId: string,
    options?: { actor?: "user" | "agent" },
  ): Promise<BuiltinBrowserStatusResponse> {
    const adapter = await this.ensureRunning();
    const tab = this.tabs.get(tabId);
    if (!tab) {
      throw new ServiceError(`未找到标签页 '${tabId}'`, 404, "BROWSER_TAB_NOT_FOUND");
    }
    const space = this.resolveSpaceOrThrow(tab.spaceId);
    if (options?.actor === "agent") {
      this.assertSpaceWritableByAgent(space);
    } else {
      this.assertSpaceWritableByUser(space);
    }
    await adapter.closeTab(tabId).catch(() => undefined);
    this.tabs.delete(tabId);
    const remaining = this.getTabsInSpace(space.id);
    if (remaining.length === 0 && space.id === USER_SPACE_ID) {
      await this.createTabInSpace(USER_SPACE_ID, {
        url: "about:blank",
        switchWatched: false,
      });
    } else {
      space.activeTabId = remaining[0]?.targetId ?? null;
      space.updatedAt = Date.now();
      if (space.id === this.watchedSpaceId) {
        this.activeTabId = space.activeTabId;
        await this.syncWatchedTargetToAdapter();
        if (this.hasScreencastSubscribers()) {
          await this.restartScreencastForWatchedTab();
        }
      }
    }
    this.broadcastState();
    return this.getStatus();
  }

  async navigate(
    input: BuiltinBrowserNavigateBody,
    options?: { actor?: "user" | "agent" },
  ): Promise<BuiltinBrowserStatusResponse> {
    await this.ensureRunning();
    const space = this.resolveSpaceOrThrow(input.spaceId);
    if (options?.actor === "agent") {
      this.assertSpaceWritableByAgent(space);
    } else {
      this.assertSpaceWritableByUser(space);
    }
    return this.navigateInternal({ ...input, spaceId: space.id });
  }

  private async navigateInternal(
    input: BuiltinBrowserNavigateBody,
  ): Promise<BuiltinBrowserStatusResponse> {
    const adapter = await this.ensureRunning();
    const tab = this.resolveTargetTab(input.tabId, input.spaceId);
    const normalizedUrl = normalizeNavigateUrl(input.url);
    tab.loading = true;
    tab.url = normalizedUrl;
    this.broadcastState();

    const patch = await adapter.navigate(tab.targetId, normalizedUrl);
    if (patch.url) tab.url = patch.url;
    if (patch.title) tab.title = patch.title;
    if (patch.canGoBack !== undefined) tab.canGoBack = patch.canGoBack;
    if (patch.canGoForward !== undefined) tab.canGoForward = patch.canGoForward;
    tab.loading = false;
    this.broadcastState();
    return this.getStatus();
  }

  async reload(tabId?: string, spaceId?: string): Promise<BuiltinBrowserStatusResponse> {
    const adapter = await this.ensureRunning();
    const tab = this.resolveTargetTab(tabId, spaceId);
    this.assertSpaceWritableByUser(this.resolveSpaceOrThrow(tab.spaceId));
    tab.loading = true;
    this.broadcastState();
    await adapter.reload(tab.targetId);
    tab.loading = false;
    this.broadcastState();
    return this.getStatus();
  }

  async goBack(tabId?: string, spaceId?: string): Promise<BuiltinBrowserStatusResponse> {
    const adapter = await this.ensureRunning();
    const tab = this.resolveTargetTab(tabId, spaceId);
    this.assertSpaceWritableByUser(this.resolveSpaceOrThrow(tab.spaceId));
    const patch = await adapter.goBack(tab.targetId);
    if (patch.url) tab.url = patch.url;
    if (patch.title) tab.title = patch.title;
    if (patch.canGoBack !== undefined) tab.canGoBack = patch.canGoBack;
    if (patch.canGoForward !== undefined) tab.canGoForward = patch.canGoForward;
    this.broadcastState();
    return this.getStatus();
  }

  async goForward(tabId?: string, spaceId?: string): Promise<BuiltinBrowserStatusResponse> {
    const adapter = await this.ensureRunning();
    const tab = this.resolveTargetTab(tabId, spaceId);
    this.assertSpaceWritableByUser(this.resolveSpaceOrThrow(tab.spaceId));
    const patch = await adapter.goForward(tab.targetId);
    if (patch.url) tab.url = patch.url;
    if (patch.title) tab.title = patch.title;
    if (patch.canGoBack !== undefined) tab.canGoBack = patch.canGoBack;
    if (patch.canGoForward !== undefined) tab.canGoForward = patch.canGoForward;
    this.broadcastState();
    return this.getStatus();
  }

  private async refreshTabHistory(tab: ManagedTabRuntime): Promise<void> {
    if (!this.activeAdapter.isRunning()) return;
    const patch = await this.activeAdapter.refreshTabHistory(tab.targetId);
    if (patch.canGoBack !== undefined) tab.canGoBack = patch.canGoBack;
    if (patch.canGoForward !== undefined) tab.canGoForward = patch.canGoForward;
    if (patch.url) tab.url = patch.url;
    if (patch.title) tab.title = patch.title;
  }

  async setViewport(opts: {
    width: number;
    height: number;
    deviceScaleFactor?: number;
    preset?: BuiltinBrowserViewportPreset;
    tabId?: string;
    spaceId?: string;
  }): Promise<BuiltinBrowserStatusResponse> {
    const adapter = await this.ensureRunning();
    this.viewport = {
      width: Math.max(320, Math.min(2560, Math.round(opts.width))),
      height: Math.max(240, Math.min(1600, Math.round(opts.height))),
      deviceScaleFactor: opts.deviceScaleFactor ?? this.viewport.deviceScaleFactor,
      preset: opts.preset ?? this.viewport.preset,
    };
    const tab = this.resolveTargetTab(opts.tabId, opts.spaceId);
    await adapter.setViewport(this.viewport, tab.targetId);
    if (this.hasScreencastSubscribers()) {
      await this.restartScreencastForWatchedTab();
    }
    this.broadcastState();
    return this.getStatus();
  }

  async captureSnapshot(
    tabId?: string,
    opts?: {
      spaceId?: string;
      scope?: "full_page" | "interactive_only";
      maxNodes?: number;
    },
  ): Promise<BuiltinBrowserSnapshot> {
    const adapter = await this.ensureRunning();
    const tab = this.resolveTargetTab(tabId, opts?.spaceId);
    const axRes = await adapter.sendCdp(
      tab.targetId,
      "Accessibility.getFullAXTree",
      { depth: 6 },
      { timeoutMs: 10_000 },
    );
    const rawNodes = Array.isArray(axRes.nodes)
      ? (axRes.nodes as Array<Record<string, unknown>>)
      : [];
    const { text, nodes } = buildSemanticSnapshotFromAxTree(rawNodes, {
      scope: opts?.scope,
      maxNodes: opts?.maxNodes,
    });
    tab.snapshotNodes.clear();
    for (const n of nodes) {
      tab.snapshotNodes.set(n.ref, n);
    }
    return {
      tabId: tab.targetId,
      url: tab.url,
      title: tab.title,
      capturedAt: Date.now(),
      text,
      nodes,
    };
  }

  async captureScreenshot(opts: {
    tabId?: string;
    spaceId?: string;
    fullPage?: boolean;
    savePath?: string;
    enforcePluginDir?: boolean;
  } = {}): Promise<{
    tabId: string;
    format: "png";
    dataBase64: string;
    savedPath: string | null;
    timestamp: number;
  }> {
    const adapter = await this.ensureRunning();
    const tab = this.resolveTargetTab(opts.tabId, opts.spaceId);
    const res = await adapter.sendCdp(
      tab.targetId,
      "Page.captureScreenshot",
      {
        format: "png",
        captureBeyondViewport: Boolean(opts.fullPage),
      },
      { timeoutMs: 15_000 },
    );
    const dataBase64 = String(res.data ?? "");
    fs.mkdirSync(this.runtimeManager.screenshotsDir, { recursive: true });
    let outPath = path.join(this.runtimeManager.screenshotsDir, `shot-${Date.now()}-${crypto.randomUUID().slice(0, 6)}.png`);
    if (opts.savePath?.trim()) {
      const candidate = path.resolve(opts.savePath.trim());
      if (opts.enforcePluginDir) {
        const root = path.resolve(this.runtimeManager.screenshotsDir) + path.sep;
        if (!candidate.startsWith(root)) {
          throw new ServiceError(
            "MCP 截图仅允许保存在插件隔离目录内。",
            403,
            "SCREENSHOT_PATH_FORBIDDEN",
          );
        }
      }
      outPath = candidate;
    }
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    if (dataBase64) {
      fs.writeFileSync(outPath, Buffer.from(dataBase64, "base64"));
    }
    return {
      tabId: tab.targetId,
      format: "png",
      dataBase64,
      savedPath: dataBase64 ? outPath : null,
      timestamp: Date.now(),
    };
  }

  async evaluate(
    input: BuiltinBrowserEvaluateBody,
    options?: { actor?: "user" | "agent" },
  ): Promise<{
    tabId: string;
    type: string;
    value: unknown;
    exception: string | null;
  }> {
    const adapter = await this.ensureRunning();
    const tab = this.resolveTargetTab(input.tabId, input.spaceId);
    if (options?.actor === "agent") {
      this.assertSpaceWritableByAgent(this.resolveSpaceOrThrow(tab.spaceId));
    }
    const res = await adapter.evaluate(tab.targetId, input.expression, {
      awaitPromise: input.awaitPromise ?? true,
      timeoutMs: 15_000,
    });
    return {
      tabId: tab.targetId,
      type: res.type,
      value: res.value,
      exception: res.exception,
    };
  }

  async sendCdp(
    input: BuiltinBrowserCdpBody,
    options?: { fromMcp?: boolean },
  ): Promise<{
    tabId: string | null;
    method: string;
    result: Record<string, unknown>;
  }> {
    let targetSpace: ManagedSpaceRuntime | null = null;
    if (options?.fromMcp) {
      targetSpace = input.spaceId ? this.resolveSpaceOrThrow(input.spaceId) : null;
      if (targetSpace) {
        this.assertSpaceWritableByAgent(targetSpace);
      }
      assertMcpCdpMethodAllowed(
        input.method,
        input.params,
        targetSpace ? targetSpace.browserContextId : undefined,
      );
    }
    const adapter = await this.ensureRunning();
    const isBrowserLevel =
      input.method.startsWith("Browser.") || input.method.startsWith("Target.");
    const tab = isBrowserLevel
      ? null
      : this.resolveTargetTab(input.tabId, input.spaceId);
    if (options?.fromMcp && tab) {
      this.assertSpaceWritableByAgent(this.resolveSpaceOrThrow(tab.spaceId));
    }
    const result = await adapter.sendCdp(tab?.targetId ?? null, input.method, input.params, {
      timeoutMs: 15_000,
    });
    return {
      tabId: tab?.targetId ?? null,
      method: input.method,
      result,
    };
  }

  /** 仅用户 HTTP 接口调用：导出独立 Profile 中的 Cookies 与各 Origin localStorage（Playwright storageState 兼容） */
  async exportStorageState(
    input: BuiltinBrowserStorageExportBody = {},
  ): Promise<BuiltinBrowserStorageExportResponse> {
    const adapter = await this.ensureRunning();
    const tab = this.resolveTargetTab(undefined, USER_SPACE_ID);
    const rawCookies = await adapter.getAllCookies(tab.targetId);
    const cookies = normalizeCdpCookiesToStorageState(rawCookies);

    const originFilter =
      input.origins && input.origins.length > 0
        ? new Set(input.origins.map((o) => tryParseHttpOrigin(o) ?? o))
        : null;
    const seenOrigins = new Set<string>();
    const origins: BuiltinBrowserOriginLocalStorage[] = [];

    for (const openTab of this.tabs.values()) {
      if (openTab.browserContextId !== null) continue;
      const origin = tryParseHttpOrigin(openTab.url);
      if (!origin || seenOrigins.has(origin)) continue;
      if (originFilter && !originFilter.has(origin)) continue;
      seenOrigins.add(origin);
      const evalRes = await adapter
        .evaluate(
          openTab.targetId,
          `(() => {
            const items = [];
            for (let i = 0; i < window.localStorage.length; i += 1) {
              const k = window.localStorage.key(i);
              if (k !== null) {
                items.push({ name: k, value: String(window.localStorage.getItem(k) ?? "") });
              }
            }
            return items;
          })()`,
          { awaitPromise: false, timeoutMs: 5_000 },
        )
        .catch(() => null);
      const itemsRaw = evalRes?.value;
      if (Array.isArray(itemsRaw) && itemsRaw.length > 0) {
        origins.push({
          origin,
          localStorage: itemsRaw
            .filter(
              (item): item is { name: string; value: string } =>
                Boolean(item) &&
                typeof item === "object" &&
                typeof (item as { name?: unknown }).name === "string",
            )
            .map((item) => ({
              name: item.name,
              value: typeof item.value === "string" ? item.value : String(item.value ?? ""),
            })),
        });
      }
    }

    return {
      ok: true,
      exportedAt: Date.now(),
      cookieCount: cookies.length,
      originCount: origins.length,
      warning: STORAGE_EXPORT_WARNING,
      storageState: { cookies, origins },
    };
  }

  /** 仅用户 HTTP 接口调用：导入 Playwright storageState.json 到插件独立 Profile */
  async importStorageState(
    input: BuiltinBrowserStorageImportBody,
  ): Promise<BuiltinBrowserStorageImportResponse> {
    const adapter = await this.ensureRunning();
    const tab = this.resolveTargetTab(undefined, USER_SPACE_ID);

    const warnings: string[] = [];
    if (input.clearExisting) {
      await adapter.clearAllCookies(tab.targetId).catch((err) => {
        warnings.push(`清空旧 Cookie 失败: ${err instanceof Error ? err.message : String(err)}`);
      });
    }

    const cookieRes = await adapter.setCookies(tab.targetId, input.storageState.cookies ?? []);
    warnings.push(...cookieRes.warnings);

    let importedOrigins = 0;
    for (const originEntry of input.storageState.origins ?? []) {
      const origin = tryParseHttpOrigin(originEntry.origin);
      if (!origin || originEntry.localStorage.length === 0) continue;

      const existingTab = Array.from(this.tabs.values()).find(
        (t) => t.browserContextId === null && tryParseHttpOrigin(t.url) === origin,
      );
      try {
        const ok = await adapter.importOriginLocalStorage(
          origin,
          originEntry.localStorage,
          existingTab?.targetId ?? null,
        );
        if (ok) importedOrigins += 1;
      } catch (err) {
        warnings.push(
          `Origin '${origin}' localStorage 导入失败: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    return {
      ok: true,
      importedCookies: cookieRes.imported,
      importedOrigins,
      skippedCookies: cookieRes.skipped,
      warnings,
    };
  }

  async interact(
    input: BuiltinBrowserInteractBody,
    options?: { actor?: "user" | "agent" },
  ): Promise<{ ok: true; detail: string }> {
    const adapter = await this.ensureRunning();
    const tab = this.resolveTargetTab(input.tabId, input.spaceId);
    const space = this.resolveSpaceOrThrow(tab.spaceId);
    if (options?.actor === "agent") {
      this.assertSpaceWritableByAgent(space);
    } else {
      this.assertSpaceWritableByUser(space);
    }

    if (input.action === "press_key") {
      const key = input.key?.trim() || "Enter";
      await adapter.dispatchKeyEvent(
        tab.targetId,
        resolveCdpKeyEventParams(key, "keyDown"),
      );
      await adapter.dispatchKeyEvent(
        tab.targetId,
        resolveCdpKeyEventParams(key, "keyUp"),
      );
      return { ok: true, detail: `已发送按键 ${key}` };
    }

    if (input.action === "scroll") {
      const deltaY = Number(input.deltaY ?? 400);
      await adapter.dispatchMouseEvent(tab.targetId, {
        type: "mouseWheel",
        x: Math.round(this.viewport.width / 2),
        y: Math.round(this.viewport.height / 2),
        deltaX: 0,
        deltaY,
      });
      return { ok: true, detail: `已滚动页面 deltaY=${deltaY}` };
    }

    const target = input.target?.trim();
    if (!target) {
      throw new ServiceError("缺少目标元素 target（@ref 或 CSS 选择器）", 400, "MISSING_TARGET");
    }

    if (input.action === "click") {
      const coords = await this.resolveElementCenter(adapter, tab, target);
      await adapter.dispatchMouseEvent(tab.targetId, {
        type: "mouseMoved",
        x: coords.x,
        y: coords.y,
      });
      await adapter.dispatchMouseEvent(tab.targetId, {
        type: "mousePressed",
        x: coords.x,
        y: coords.y,
        button: "left",
        clickCount: 1,
      });
      await adapter.dispatchMouseEvent(tab.targetId, {
        type: "mouseReleased",
        x: coords.x,
        y: coords.y,
        button: "left",
        clickCount: 1,
      });
      return {
        ok: true,
        detail: `已点击 ${target} (${Math.round(coords.x)}, ${Math.round(coords.y)})`,
      };
    }

    if (input.action === "fill") {
      const text = input.value ?? "";
      const locator = parseBrowserLocator(target);
      const refNode = locator.kind === "ref" ? tab.snapshotNodes.get(locator.ref) : undefined;
      if (refNode?.backendDOMNodeId) {
        await adapter.sendCdp(tab.targetId, "DOM.focus", {
          backendNodeId: refNode.backendDOMNodeId,
        });
      } else if (locator.kind !== "ref") {
        await adapter.evaluate(
          tab.targetId,
          buildLocatorResolveExpression(locator, "focus"),
          { awaitPromise: false },
        );
      } else {
        throw new ServiceError(
          `未在当前快照中找到引用 '${target}'，请先执行一次语义快照。`,
          404,
          "SNAPSHOT_REF_NOT_FOUND",
        );
      }
      await adapter
        .evaluate(
          tab.targetId,
          `(() => {
            const el = document.activeElement;
            if (!el) return false;
            if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
              const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
              const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
              if (setter) setter.call(el, "");
              else el.value = "";
              el.dispatchEvent(new Event("input", { bubbles: true }));
              return true;
            }
            if (el instanceof HTMLElement && el.isContentEditable) {
              const sel = window.getSelection();
              if (sel) {
                const range = document.createRange();
                range.selectNodeContents(el);
                sel.removeAllRanges();
                sel.addRange(range);
                sel.deleteFromDocument();
              }
              return true;
            }
            return false;
          })()`,
          { awaitPromise: false },
        )
        .catch(() => undefined);
      await adapter.insertText(tab.targetId, text);
      return { ok: true, detail: `已向 ${target} 填入 ${text.length} 个字符` };
    }

    throw new ServiceError(`不支持的交互动作: ${String(input.action)}`, 400, "INVALID_ACTION");
  }

  private async resolveElementCenter(
    adapter: BrowserEngineAdapter,
    tab: ManagedTabRuntime,
    target: string,
  ): Promise<{ x: number; y: number }> {
    const locator = parseBrowserLocator(target);
    if (locator.kind === "ref") {
      const node = tab.snapshotNodes.get(locator.ref);
      if (!node?.backendDOMNodeId) {
        throw new ServiceError(
          `未在当前快照中找到引用 '${target}'，请先执行一次语义快照。`,
          404,
          "SNAPSHOT_REF_NOT_FOUND",
        );
      }
      const box = await adapter.sendCdp(tab.targetId, "DOM.getBoxModel", {
        backendNodeId: node.backendDOMNodeId,
      });
      const quad = (box.model as { content?: number[] } | undefined)?.content;
      if (!Array.isArray(quad) || quad.length < 8) {
        throw new ServiceError(`元素 '${target}' 当前不可见或无包围盒`, 400, "ELEMENT_NOT_VISIBLE");
      }
      return {
        x: (quad[0]! + quad[2]! + quad[4]! + quad[6]!) / 4,
        y: (quad[1]! + quad[3]! + quad[5]! + quad[7]!) / 4,
      };
    }

    const evalRes = await adapter.evaluate(
      tab.targetId,
      buildLocatorResolveExpression(locator, "center"),
      { awaitPromise: false },
    );
    const val = evalRes.value as { x: number; y: number } | null | undefined;
    if (!val || typeof val.x !== "number" || typeof val.y !== "number") {
      throw new ServiceError(`未找到匹配选择器 '${target}' 的可见元素`, 404, "ELEMENT_NOT_FOUND");
    }
    return val;
  }

  getConsoleEntries(
    limit = 100,
    clear = false,
    spaceId?: string,
  ): BuiltinBrowserConsoleEntry[] {
    const safeLimit = Math.max(1, Math.min(MAX_CONSOLE_ENTRIES, Math.round(limit)));
    if (!spaceId) {
      const result = this.consoleEntries.slice(-safeLimit);
      if (clear) {
        this.consoleEntries = [];
        this.broadcastState();
      }
      return result;
    }
    const tabIds = new Set(this.getTabsInSpace(spaceId).map((t) => t.targetId));
    const filtered = this.consoleEntries.filter((e) => tabIds.has(e.tabId));
    const result = filtered.slice(-safeLimit);
    if (clear && tabIds.size > 0) {
      this.consoleEntries = this.consoleEntries.filter((e) => !tabIds.has(e.tabId));
      this.broadcastState();
    }
    return result;
  }

  subscribeClient(
    listener: (event: BuiltinBrowserServerWsEvent) => void,
    options?: { eventsOnly?: boolean },
  ): () => void {
    const sub: ClientSubscription = {
      listener,
      eventsOnly: Boolean(options?.eventsOnly),
    };
    this.subscriptions.add(sub);
    if (!sub.eventsOnly) {
      this.clearIdleTimer();
    }
    listener({ type: "state", status: this.getStatus() });

    if (!sub.eventsOnly && this.runtimeStatus === "running" && this.activeAdapter.isRunning()) {
      void this.ensureScreencastRunning().catch(() => undefined);
    }

    return () => {
      this.subscriptions.delete(sub);
      if (!this.hasScreencastSubscribers()) {
        void this.stopScreencast().catch(() => undefined);
        this.touchIdleTimer();
      }
      this.broadcastState();
    };
  }

  async handleClientWsMessage(msg: BuiltinBrowserClientWsMessage): Promise<void> {
    this.assertPluginActive();
    if (msg.type === "ping") return;
    if (msg.type === "watch_space") {
      await this.watchSpace(msg.spaceId);
      return;
    }
    const watchedSpace = this.spaces.get(this.watchedSpaceId) ?? this.ensureUserSpace();
    if (msg.type === "viewport") {
      await this.setViewport({
        width: msg.width,
        height: msg.height,
        deviceScaleFactor: msg.deviceScaleFactor,
        preset: msg.preset,
        spaceId: watchedSpace.id,
      });
      return;
    }
    // 严格门禁：观摩 AI 后台空间时默认只读，必须先「接管」才允许转发输入事件
    this.assertSpaceWritableByUser(watchedSpace);
    if (!this.activeAdapter.isRunning()) return;
    const tab = this.syncWatchedActiveTab();
    if (!tab) return;

    if (msg.type === "mouse") {
      await this.activeAdapter.dispatchMouseEvent(tab.targetId, {
        type: msg.eventType,
        x: msg.x,
        y: msg.y,
        button: msg.button ?? "none",
        buttons: msg.buttons ?? 0,
        clickCount: msg.clickCount ?? 0,
        deltaX: msg.deltaX ?? 0,
        deltaY: msg.deltaY ?? 0,
        modifiers: msg.modifiers ?? 0,
      });
      return;
    }

    if (msg.type === "key") {
      await this.activeAdapter.dispatchKeyEvent(tab.targetId, {
        type: msg.eventType,
        key: msg.key,
        code: msg.code,
        text: msg.text,
        windowsVirtualKeyCode: msg.windowsVirtualKeyCode,
        modifiers: msg.modifiers ?? 0,
      });
      return;
    }

    if (msg.type === "insert_text") {
      await this.activeAdapter.insertText(tab.targetId, msg.text);
    }
  }

  private async ensureScreencastRunning(): Promise<void> {
    if (!this.activeAdapter.isRunning() || !this.hasScreencastSubscribers()) return;
    const watchedTab = this.syncWatchedActiveTab();
    if (!watchedTab) return;
    if (this.activeAdapter.isScreencastActive()) return;
    await this.restartScreencastForWatchedTab();
  }

  private async restartScreencastForWatchedTab(): Promise<void> {
    await this.stopScreencast().catch(() => undefined);
    if (!this.activeAdapter.isRunning() || !this.hasScreencastSubscribers()) return;
    const tab = this.syncWatchedActiveTab();
    if (!tab) return;
    await this.activeAdapter.startScreencast(tab.targetId, this.viewport);
  }

  private async stopScreencast(): Promise<void> {
    await this.activeAdapter.stopScreencast();
  }

  private pushConsoleEntry(entry: BuiltinBrowserConsoleEntry): void {
    if (entry.id && this.consoleEntries.some((existing) => existing.id === entry.id)) {
      return;
    }
    this.consoleEntries.push(entry);
    if (this.consoleEntries.length > MAX_CONSOLE_ENTRIES) {
      this.consoleEntries.splice(0, this.consoleEntries.length - MAX_CONSOLE_ENTRIES);
    }
    this.broadcast({ type: "console", entry });
  }

  private broadcast(event: BuiltinBrowserServerWsEvent): void {
    for (const sub of this.subscriptions) {
      if (sub.eventsOnly && event.type === "frame") continue;
      try {
        sub.listener(event);
      } catch {
        // ignore listener errors
      }
    }
  }

  private broadcastState(): void {
    if (this.subscriptions.size === 0) return;
    this.broadcast({ type: "state", status: this.getStatus() });
  }

  private deriveCallerKey(caller?: StudioPluginMcpCallerContext): string {
    if (!caller) return "mcp:default";
    if (caller.ticketId) {
      return `ticket:${caller.ticketId}:${caller.assignmentId ?? caller.tokenKey}`;
    }
    return `${caller.role}:${caller.projectId}:${caller.tokenKey}`;
  }

  private async resolveAgentSpaceForMcp(
    args: { spaceId?: string; spaceName?: string; tabId?: string; pageId?: string },
    caller?: StudioPluginMcpCallerContext,
    options: { requireWritable?: boolean; autoCreate?: boolean } = {},
  ): Promise<{ space: ManagedSpaceRuntime; tabId?: string }> {
    const requestedTabId = (args.tabId ?? args.pageId)?.trim() || undefined;
    const requestedSpaceId = args.spaceId?.trim() || undefined;
    const requestedSpaceName = args.spaceName?.trim() || undefined;

    if (requestedSpaceId === USER_SPACE_ID) {
      throw new ServiceError(
        "AI Agent 无权访问或修改用户「我的空间」(space-user)。",
        403,
        "USER_SPACE_PROTECTED",
      );
    }

    if (requestedTabId) {
      const explicitTab = this.tabs.get(requestedTabId);
      if (!explicitTab) {
        throw new ServiceError(`未找到标签页 '${requestedTabId}'`, 404, "BROWSER_TAB_NOT_FOUND");
      }
      const tabSpace = this.resolveSpaceOrThrow(explicitTab.spaceId);
      if (tabSpace.kind === "user" || tabSpace.id === USER_SPACE_ID) {
        throw new ServiceError(
          "AI Agent 无权访问或操作用户「我的空间」的标签页。",
          403,
          "USER_SPACE_PROTECTED",
        );
      }
      if (requestedSpaceId && tabSpace.id !== requestedSpaceId) {
        throw new ServiceError(
          `标签页 '${requestedTabId}' 不属于空间 '${requestedSpaceId}'`,
          403,
          "BROWSER_TAB_SPACE_MISMATCH",
        );
      }
      if (options.requireWritable) {
        this.assertSpaceWritableByAgent(tabSpace);
      }
      return { space: tabSpace, tabId: requestedTabId };
    }

    if (requestedSpaceId) {
      const space = this.resolveSpaceOrThrow(requestedSpaceId);
      if (space.kind === "user" || space.id === USER_SPACE_ID) {
        throw new ServiceError(
          "AI Agent 无权访问或修改用户「我的空间」(space-user)。",
          403,
          "USER_SPACE_PROTECTED",
        );
      }
      if (options.requireWritable) {
        this.assertSpaceWritableByAgent(space);
      }
      return { space };
    }

    if (requestedSpaceName) {
      for (const candidate of this.spaces.values()) {
        if (
          candidate.kind === "agent" &&
          candidate.status !== "finished" &&
          candidate.name === requestedSpaceName
        ) {
          if (options.requireWritable) {
            this.assertSpaceWritableByAgent(candidate);
          }
          return { space: candidate };
        }
      }
    } else {
      const callerKey = this.deriveCallerKey(caller);
      for (const candidate of this.spaces.values()) {
        if (
          candidate.kind === "agent" &&
          candidate.status !== "finished" &&
          candidate.callerKey === callerKey
        ) {
          if (options.requireWritable) {
            this.assertSpaceWritableByAgent(candidate);
          }
          return { space: candidate };
        }
      }
    }

    if (options.autoCreate === false) {
      throw new ServiceError("当前没有可用的 AI 后台浏览空间，请先调用 browser_space_open。", 404, "SPACE_NOT_FOUND");
    }

    const opened = await this.openAgentSpace({
      name: requestedSpaceName,
      callerKey: this.deriveCallerKey(caller),
    });
    const createdSpace = this.resolveSpaceOrThrow(opened.space.id);
    if (options.requireWritable) {
      this.assertSpaceWritableByAgent(createdSpace);
    }
    return { space: createdSpace, tabId: opened.tabId };
  }

  private async waitForSelectorInTab(
    adapter: BrowserEngineAdapter,
    tab: ManagedTabRuntime,
    selector: string,
    timeoutMs = 5_000,
  ): Promise<{ x: number; y: number }> {
    const locator = parseBrowserLocator(selector);
    if (locator.kind === "ref") {
      return this.resolveElementCenter(adapter, tab, selector);
    }
    const deadline = Date.now() + Math.max(100, Math.min(15_000, timeoutMs));
    const expr = buildLocatorResolveExpression(locator, "center");
    while (true) {
      const evalRes = await adapter.evaluate(tab.targetId, expr, {
        awaitPromise: false,
        timeoutMs: 4_000,
      });
      const val = evalRes.value as { x: number; y: number } | null | undefined;
      if (val && typeof val.x === "number" && typeof val.y === "number") {
        return val;
      }
      if (Date.now() >= deadline) {
        throw new ServiceError(
          `等待元素 '${selector}' 超时（${timeoutMs}ms）`,
          504,
          "WAIT_SELECTOR_TIMEOUT",
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  async runSteps(
    rawInput: BuiltinBrowserRunStepsBody,
    caller?: StudioPluginMcpCallerContext,
    options: { actor?: "user" | "agent" } = { actor: "agent" },
  ): Promise<BuiltinBrowserRunStepsResponse> {
    const parsed = BuiltinBrowserRunStepsBodySchema.parse(rawInput);
    const actor = options.actor ?? "agent";
    const adapter = await this.ensureRunning();

    let targetSpace: ManagedSpaceRuntime;
    let initialTabId: string | undefined;
    if (actor === "agent") {
      const resolved = await this.resolveAgentSpaceForMcp(
        {
          spaceId: parsed.spaceId,
          spaceName: parsed.spaceName,
          tabId: parsed.tabId,
          pageId: parsed.pageId,
        },
        caller,
        { requireWritable: true, autoCreate: true },
      );
      targetSpace = resolved.space;
      initialTabId = resolved.tabId;
    } else {
      targetSpace = this.resolveSpaceOrThrow(parsed.spaceId);
      this.assertSpaceWritableByUser(targetSpace);
      initialTabId = parsed.tabId ?? parsed.pageId;
    }

    const tab = this.resolveTargetTab(initialTabId, targetSpace.id);
    const stepsResults: BuiltinBrowserRunStepResult[] = [];
    let stoppedEarly = false;

    for (let i = 0; i < parsed.steps.length; i += 1) {
      const step: BuiltinBrowserRunStep = parsed.steps[i]!;
      const startedAt = Date.now();
      try {
        let result: unknown;
        switch (step.action) {
          case "goto": {
            await this.navigate(
              { url: step.url, tabId: tab.targetId, spaceId: targetSpace.id },
              { actor },
            );
            result = { url: tab.url, title: tab.title };
            break;
          }
          case "waitForSelector": {
            const coords = await this.waitForSelectorInTab(
              adapter,
              tab,
              step.selector,
              step.timeoutMs ?? 5_000,
            );
            result = { selector: step.selector, found: true, x: Math.round(coords.x), y: Math.round(coords.y) };
            break;
          }
          case "click": {
            result = await this.interact(
              { action: "click", target: step.target, tabId: tab.targetId, spaceId: targetSpace.id },
              { actor },
            );
            break;
          }
          case "fill": {
            result = await this.interact(
              {
                action: "fill",
                target: step.target,
                value: step.value,
                tabId: tab.targetId,
                spaceId: targetSpace.id,
              },
              { actor },
            );
            break;
          }
          case "pressKey": {
            result = await this.interact(
              {
                action: "press_key",
                key: step.key,
                tabId: tab.targetId,
                spaceId: targetSpace.id,
              },
              { actor },
            );
            break;
          }
          case "evaluate": {
            const evalRes = await this.evaluate(
              {
                expression: step.expression,
                tabId: tab.targetId,
                spaceId: targetSpace.id,
                awaitPromise: step.awaitPromise ?? true,
              },
              { actor },
            );
            if (evalRes.exception) {
              throw new Error(evalRes.exception);
            }
            result = { type: evalRes.type, value: evalRes.value };
            break;
          }
          case "snapshot": {
            const snap = await this.captureSnapshot(tab.targetId, {
              spaceId: targetSpace.id,
              scope: step.scope,
              maxNodes: step.maxNodes,
            });
            result = {
              url: snap.url,
              title: snap.title,
              nodeCount: snap.nodes.length,
              interactiveCount: snap.nodes.filter((n) => n.interactive).length,
              text: snap.text.slice(0, 6_000),
            };
            break;
          }
          case "screenshot": {
            const shot = await this.captureScreenshot({
              tabId: tab.targetId,
              spaceId: targetSpace.id,
              fullPage: step.fullPage,
              enforcePluginDir: actor === "agent",
            });
            result = {
              tabId: shot.tabId,
              format: shot.format,
              bytes: Buffer.from(shot.dataBase64, "base64").length,
              savedPath: shot.savedPath,
              timestamp: shot.timestamp,
            };
            break;
          }
        }
        stepsResults.push({
          index: i,
          action: step.action,
          ok: true,
          durationMs: Date.now() - startedAt,
          result,
        });
      } catch (err) {
        stepsResults.push({
          index: i,
          action: step.action,
          ok: false,
          durationMs: Date.now() - startedAt,
          error: err instanceof Error ? err.message : String(err),
        });
        if (parsed.stopOnError !== false) {
          stoppedEarly = i < parsed.steps.length - 1;
          break;
        }
      }
    }

    const ok = stepsResults.every((s) => s.ok);
    return {
      spaceId: targetSpace.id,
      spaceName: targetSpace.name,
      tabId: tab.targetId,
      ok,
      completedSteps: stepsResults.length,
      totalSteps: parsed.steps.length,
      stoppedEarly,
      steps: stepsResults,
    };
  }

  async handleMcpRpcRequest(
    body: Record<string, unknown>,
    caller?: StudioPluginMcpCallerContext,
  ): Promise<Record<string, unknown> | null> {
    this.assertPluginActive();

    const id = body.id ?? null;
    const method = typeof body.method === "string" ? body.method : "";
    const params = (body.params as Record<string, unknown> | undefined) ?? {};

    if (method === "notifications/initialized" || method === "notifications/cancelled") {
      return null;
    }
    if (method === "initialize") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion:
            typeof params.protocolVersion === "string"
              ? params.protocolVersion
              : "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "gs-browser", version: "3.0.0" },
        },
      };
    }
    if (method === "ping") return { jsonrpc: "2.0", id, result: {} };
    if (method === "tools/list") {
      return { jsonrpc: "2.0", id, result: { tools: BROWSER_MCP_TOOLS } };
    }
    if (method === "tools/call") {
      const toolName = typeof params.name === "string" ? params.name : "";
      const args = (params.arguments as Record<string, unknown> | undefined) ?? {};
      try {
        const resultData = await this.executeMcpTool(toolName, args, caller);
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [
              {
                type: "text",
                text:
                  typeof resultData === "string"
                    ? resultData
                    : JSON.stringify(resultData, null, 2),
              },
            ],
          },
        };
      } catch (err) {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
          },
        };
      }
    }
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  }

  private async executeMcpTool(
    toolName: string,
    args: Record<string, unknown>,
    caller?: StudioPluginMcpCallerContext,
  ): Promise<unknown> {
    const targetArgs = {
      spaceId: typeof args.spaceId === "string" ? args.spaceId : undefined,
      spaceName: typeof args.spaceName === "string" ? args.spaceName : undefined,
      tabId: typeof args.tabId === "string" ? args.tabId : undefined,
      pageId: typeof args.pageId === "string" ? args.pageId : undefined,
    };

    switch (toolName) {
      case "browser_status":
        return this.getStatus();
      case "browser_space_list":
        return {
          spaces: this.listSpaces(),
          watchedSpaceId: this.watchedSpaceId,
          pendingHandoffCount: this.getPendingHandoffCount(),
        };
      case "browser_space_open": {
        const opened = await this.openAgentSpace({
          name: targetArgs.spaceName ?? (typeof args.name === "string" ? args.name : undefined),
          url: typeof args.url === "string" ? args.url : undefined,
          isolated: Boolean(args.isolated),
          createNew: Boolean(args.createNew),
          callerKey: this.deriveCallerKey(caller),
        });
        return {
          spaceId: opened.space.id,
          tabId: opened.tabId,
          space: opened.space,
        };
      }
      case "browser_space_handoff": {
        const reason = String(args.reason ?? "").trim();
        if (!reason) throw new Error("Missing required argument 'reason'");
        const resolved = await this.resolveAgentSpaceForMcp(targetArgs, caller, {
          requireWritable: false,
          autoCreate: false,
        });
        const res = await this.handOffSpace(resolved.space.id, reason);
        return {
          spaceId: res.space.id,
          ownership: res.space.ownership,
          status: res.space.status,
          handoffReason: res.space.handoffReason,
        };
      }
      case "browser_space_finish": {
        const resolved = await this.resolveAgentSpaceForMcp(targetArgs, caller, {
          requireWritable: false,
          autoCreate: false,
        });
        const res = await this.finishAgentSpace(resolved.space.id);
        return {
          ok: true,
          spaceId: res.spaceId,
          closedTabs: res.closedTabs,
        };
      }
      case "browser_run_steps": {
        return this.runSteps(args as unknown as BuiltinBrowserRunStepsBody, caller, {
          actor: "agent",
        });
      }
      case "browser_navigate": {
        const url = String(args.url ?? "").trim();
        if (!url) throw new Error("Missing required argument 'url'");
        const resolved = await this.resolveAgentSpaceForMcp(targetArgs, caller, {
          requireWritable: true,
          autoCreate: true,
        });
        await this.navigate(
          { url, tabId: resolved.tabId, spaceId: resolved.space.id },
          { actor: "agent" },
        );
        return {
          spaceId: resolved.space.id,
          space: this.serializeSpace(resolved.space),
        };
      }
      case "browser_tabs": {
        const action = String(args.action ?? "list");
        const resolved = await this.resolveAgentSpaceForMcp(targetArgs, caller, {
          requireWritable: action !== "list",
          autoCreate: true,
        });
        if (action === "list") {
          const space = this.serializeSpace(resolved.space);
          return { spaceId: space.id, tabs: space.tabs };
        }
        if (action === "create") {
          await this.createTab(
            {
              url: typeof args.url === "string" ? args.url : undefined,
              spaceId: resolved.space.id,
            },
            { actor: "agent" },
          );
          const space = this.serializeSpace(resolved.space);
          return { spaceId: space.id, activeTabId: space.activeTabId, tabs: space.tabs };
        }
        const tabId = (targetArgs.tabId ?? targetArgs.pageId)?.trim() ?? "";
        if (!tabId) throw new Error(`Action '${action}' requires 'tabId'`);
        if (action === "activate") {
          await this.activateTab(tabId, { actor: "agent", spaceId: resolved.space.id });
          const space = this.serializeSpace(resolved.space);
          return { spaceId: space.id, activeTabId: space.activeTabId, tabs: space.tabs };
        }
        if (action === "close") {
          await this.closeTab(tabId, { actor: "agent" });
          const space = this.serializeSpace(resolved.space);
          return { spaceId: space.id, activeTabId: space.activeTabId, tabs: space.tabs };
        }
        throw new Error(`Unsupported tabs action '${action}'`);
      }
      case "browser_snapshot": {
        const resolved = await this.resolveAgentSpaceForMcp(targetArgs, caller, {
          requireWritable: false,
          autoCreate: true,
        });
        const snap = await this.captureSnapshot(resolved.tabId, {
          spaceId: resolved.space.id,
        });
        return { spaceId: resolved.space.id, ...snap };
      }
      case "browser_click": {
        const resolved = await this.resolveAgentSpaceForMcp(targetArgs, caller, {
          requireWritable: true,
          autoCreate: true,
        });
        return this.interact(
          {
            action: "click",
            target: String(args.target ?? ""),
            tabId: resolved.tabId,
            spaceId: resolved.space.id,
          },
          { actor: "agent" },
        );
      }
      case "browser_fill": {
        const resolved = await this.resolveAgentSpaceForMcp(targetArgs, caller, {
          requireWritable: true,
          autoCreate: true,
        });
        return this.interact(
          {
            action: "fill",
            target: String(args.target ?? ""),
            value: String(args.value ?? ""),
            tabId: resolved.tabId,
            spaceId: resolved.space.id,
          },
          { actor: "agent" },
        );
      }
      case "browser_press_key": {
        const resolved = await this.resolveAgentSpaceForMcp(targetArgs, caller, {
          requireWritable: true,
          autoCreate: true,
        });
        return this.interact(
          {
            action: "press_key",
            key: String(args.key ?? "Enter"),
            tabId: resolved.tabId,
            spaceId: resolved.space.id,
          },
          { actor: "agent" },
        );
      }
      case "browser_screenshot": {
        const resolved = await this.resolveAgentSpaceForMcp(targetArgs, caller, {
          requireWritable: false,
          autoCreate: true,
        });
        const shot = await this.captureScreenshot({
          tabId: resolved.tabId,
          spaceId: resolved.space.id,
          fullPage: Boolean(args.fullPage),
          enforcePluginDir: true,
        });
        return {
          spaceId: resolved.space.id,
          tabId: shot.tabId,
          format: shot.format,
          bytes: Buffer.from(shot.dataBase64, "base64").length,
          savedPath: shot.savedPath,
          timestamp: shot.timestamp,
        };
      }
      case "browser_evaluate": {
        const resolved = await this.resolveAgentSpaceForMcp(targetArgs, caller, {
          requireWritable: true,
          autoCreate: true,
        });
        return this.evaluate(
          {
            expression: String(args.expression ?? ""),
            tabId: resolved.tabId,
            spaceId: resolved.space.id,
            awaitPromise: true,
          },
          { actor: "agent" },
        );
      }
      case "browser_cdp": {
        const method = String(args.method ?? "");
        const params =
          args.params && typeof args.params === "object"
            ? (args.params as Record<string, unknown>)
            : undefined;
        // 先校验危险 CDP 方法，避免仅为了拒绝非法指令而无谓启动浏览器
        assertMcpCdpMethodAllowed(method, params);
        const resolved = await this.resolveAgentSpaceForMcp(targetArgs, caller, {
          requireWritable: true,
          autoCreate: true,
        });
        return this.sendCdp(
          {
            method,
            params,
            tabId: resolved.tabId,
            spaceId: resolved.space.id,
          },
          { fromMcp: true },
        );
      }
      case "browser_console": {
        const resolved = await this.resolveAgentSpaceForMcp(targetArgs, caller, {
          requireWritable: false,
          autoCreate: false,
        }).catch(() => null);
        return {
          spaceId: resolved?.space.id ?? null,
          entries: resolved
            ? this.getConsoleEntries(
                typeof args.limit === "number" ? args.limit : 50,
                Boolean(args.clear),
                resolved.space.id,
              )
            : [],
        };
      }
      default:
        throw new Error(`Unknown browser tool '${toolName}'`);
    }
  }
}
