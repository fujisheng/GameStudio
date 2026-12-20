import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  EGO_BROWSER_API_PREFIX,
  EGO_BROWSER_PLUGIN_ID,
  type EgoBrowserCdpBody,
  type EgoBrowserClientWsMessage,
  type EgoBrowserConsoleEntry,
  type EgoBrowserCreateTabBody,
  type EgoBrowserEvaluateBody,
  type EgoBrowserInteractBody,
  type EgoBrowserLaunchBody,
  type EgoBrowserLaunchMode,
  type EgoBrowserMcpInfo,
  type EgoBrowserMirrorSource,
  type EgoBrowserNavigateBody,
  type EgoBrowserOriginLocalStorage,
  type EgoBrowserProvisionBody,
  type EgoBrowserRuntimeInfo,
  type EgoBrowserServerWsEvent,
  type EgoBrowserSnapshot,
  type EgoBrowserSnapshotNode,
  type EgoBrowserStatusResponse,
  type EgoBrowserStorageExportBody,
  type EgoBrowserStorageExportResponse,
  type EgoBrowserStorageImportBody,
  type EgoBrowserStorageImportResponse,
  type EgoBrowserTab,
  type EgoBrowserViewport,
  type EgoBrowserViewportPreset,
} from "@gamestudio/protocol";
import { ServiceError } from "../../services/json-helpers.js";
import type { StudioPluginService } from "../../services/studio-plugin-service.js";
import { CdpClient, type CdpEventPayload } from "./cdp-client.js";
import {
  ManagedChromiumRuntimeManager,
  type LaunchedIsolatedBrowser,
} from "./runtime-manager.js";
import {
  assertMcpCdpMethodAllowed,
  buildLocatorResolveExpression,
  buildSemanticSnapshotFromAxTree,
  normalizeCdpCookiesToStorageState,
  normalizeStorageStateCookiesForCdp,
  parseEgoLocator,
} from "./sdk-helpers.js";

const VIEWPORT_PRESETS: Record<
  EgoBrowserViewportPreset,
  { width: number; height: number; deviceScaleFactor: number }
> = {
  desktop: { width: 1280, height: 800, deviceScaleFactor: 1 },
  tablet: { width: 768, height: 1024, deviceScaleFactor: 1 },
  mobile: { width: 390, height: 844, deviceScaleFactor: 2 },
};

const MAX_CONSOLE_ENTRIES = 200;
const IDLE_STOP_TIMEOUT_MS = 30 * 60 * 1000;
const STORAGE_EXPORT_WARNING =
  "该文件包含登录会话 Cookie 与本地存储凭证，请妥善保管，切勿上传到公开仓库或分享给他人。";

export interface EgoBrowserPluginHooks {
  fetchFn?: typeof fetch;
  extractZipFn?: (zipPath: string, destDir: string) => Promise<void>;
  inspectRuntimeOverride?: () => EgoBrowserRuntimeInfo;
  launchRuntime?: (opts: {
    executablePath: string;
    initialUrl: string;
    viewport: EgoBrowserViewport;
    mode?: EgoBrowserLaunchMode;
    onExit?: (code: number | null, signal: NodeJS.Signals | null) => void;
  }) => Promise<LaunchedIsolatedBrowser>;
}

interface ManagedTabRuntime {
  targetId: string;
  sessionId: string;
  title: string;
  url: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  snapshotNodes: Map<string, EgoBrowserSnapshotNode>;
}

interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const EGO_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "ego_browser_status",
    description:
      "查询插件自有独立浏览器实例状态、运行目录、活跃标签页、视口与隔离内核信息。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "ego_browser_navigate",
    description:
      "在独立内嵌浏览器中导航至目标 URL（未启动时自动拉起），返回最新状态。",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "目标 URL（支持 http/https/about:blank）" },
        tabId: { type: "string", description: "可选：目标标签页 ID" },
      },
      required: ["url"],
    },
  },
  {
    name: "ego_browser_tabs",
    description: "管理独立浏览器标签页：list / create / activate / close。",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "create", "activate", "close"] },
        url: { type: "string", description: "action=create 时的初始 URL" },
        tabId: { type: "string", description: "action=activate/close 时的标签页 ID" },
      },
      required: ["action"],
    },
  },
  {
    name: "ego_browser_snapshot",
    description: "抓取当前页面的无障碍语义 DOM 快照，返回带 @ref 的可交互节点。",
    inputSchema: {
      type: "object",
      properties: { tabId: { type: "string", description: "可选标签页 ID" } },
    },
  },
  {
    name: "ego_browser_click",
    description: "通过 @ref（例如 @e1）或 CSS 选择器点击页面元素。",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "@ref 或 CSS 选择器" },
        tabId: { type: "string", description: "可选标签页 ID" },
      },
      required: ["target"],
    },
  },
  {
    name: "ego_browser_fill",
    description: "聚焦并向目标输入框（@ref 或 CSS 选择器）填入文本。",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "@ref 或 CSS 选择器" },
        value: { type: "string", description: "输入文本" },
        tabId: { type: "string", description: "可选标签页 ID" },
      },
      required: ["target", "value"],
    },
  },
  {
    name: "ego_browser_press_key",
    description: "向当前页面发送键盘按键（例如 Enter、Escape、Tab、Space）。",
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string", description: "按键名" },
        tabId: { type: "string", description: "可选标签页 ID" },
      },
      required: ["key"],
    },
  },
  {
    name: "ego_browser_screenshot",
    description: "对当前独立浏览器页面执行 PNG 截图并返回保存路径（插件隔离目录）。",
    inputSchema: {
      type: "object",
      properties: {
        tabId: { type: "string", description: "可选标签页 ID" },
        fullPage: { type: "boolean", description: "是否整页截图" },
        savePath: { type: "string", description: "可选自定义输出绝对路径" },
      },
    },
  },
  {
    name: "ego_browser_evaluate",
    description: "在当前页面上下文执行 JS 表达式并返回序列化结果。",
    inputSchema: {
      type: "object",
      properties: {
        expression: { type: "string", description: "JavaScript 表达式" },
        tabId: { type: "string", description: "可选标签页 ID" },
      },
      required: ["expression"],
    },
  },
  {
    name: "ego_browser_cdp",
    description: "向当前页面会话或浏览器发送原生 Chrome DevTools Protocol 指令。",
    inputSchema: {
      type: "object",
      properties: {
        method: { type: "string", description: "CDP 方法名" },
        params: { type: "object", description: "可选参数" },
        tabId: { type: "string", description: "可选标签页 ID" },
      },
      required: ["method"],
    },
  },
  {
    name: "ego_browser_console",
    description: "读取最近捕获的页面控制台日志（log / warn / error / exception）。",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "返回条数上限" },
        clear: { type: "boolean", description: "读取后是否清空" },
      },
    },
  },
];

function normalizeNavigateUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "about:blank";
  if (/^(https?:|about:|data:|file:)/i.test(trimmed)) return trimmed;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(\/|$)/i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  return `https://${trimmed}`;
}

function formatCdpRemoteObject(arg: Record<string, unknown>): string {
  if (arg.value !== undefined) {
    return typeof arg.value === "string" ? arg.value : JSON.stringify(arg.value);
  }
  if (typeof arg.description === "string") return arg.description;
  if (typeof arg.unserializableValue === "string") return arg.unserializableValue;
  return String(arg.type ?? "unknown");
}

function tryParseHttpOrigin(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

/** 插件自有独立浏览器核心服务：仅管理插件私有 Chromium 实例、CDP 画面流与 Worker MCP */
export class EgoBrowserPluginService {
  readonly runtimeManager: ManagedChromiumRuntimeManager;
  private readonly hooks: EgoBrowserPluginHooks;

  private runtimeStatus: "stopped" | "starting" | "running" | "error" = "stopped";
  private launchMode: EgoBrowserLaunchMode = "headless";
  private intentionalStop = false;
  private lastError: string | null = null;
  private browserProcess: LaunchedIsolatedBrowser | null = null;
  private cdp: CdpClient | null = null;
  private tabs = new Map<string, ManagedTabRuntime>();
  private activeTabId: string | null = null;
  private viewport: EgoBrowserViewport = {
    ...VIEWPORT_PRESETS.desktop,
    preset: "desktop",
  };
  private screencastTabId: string | null = null;
  private consoleEntries: EgoBrowserConsoleEntry[] = [];
  private subscribers = new Set<(event: EgoBrowserServerWsEvent) => void>();
  private launchingPromise: Promise<EgoBrowserStatusResponse> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    pluginDataDir: string,
    private readonly studioPluginService: StudioPluginService,
    hooks: EgoBrowserPluginHooks = {},
  ) {
    this.hooks = hooks;
    this.runtimeManager = new ManagedChromiumRuntimeManager({
      pluginDataDir,
      fetchFn: hooks.fetchFn,
      extractZipFn: hooks.extractZipFn,
      onProgress: () => {
        this.broadcastState();
      },
    });
  }

  private getPluginConfig(): Record<string, unknown> {
    return this.studioPluginService.getPlugin(EGO_BROWSER_PLUGIN_ID)?.config ?? {};
  }

  isPluginActive(): boolean {
    return this.studioPluginService.isPluginActive(EGO_BROWSER_PLUGIN_ID);
  }

  shouldAutoMountWorkerMcp(): boolean {
    if (!this.isPluginActive()) return false;
    return this.getPluginConfig().autoMountWorkerMcp !== false;
  }

  assertPluginActive(): void {
    if (!this.isPluginActive()) {
      throw new ServiceError(
        "「Ego Light 内嵌浏览器」插件未安装或已禁用，请在设置中心的「插件与扩展」中安装并启用。",
        403,
        "PLUGIN_DISABLED",
      );
    }
  }

  private getRuntimeInfo(): EgoBrowserRuntimeInfo {
    return this.hooks.inspectRuntimeOverride
      ? this.hooks.inspectRuntimeOverride()
      : this.runtimeManager.inspect();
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

  getMcpInfo(): EgoBrowserMcpInfo {
    const active = this.isPluginActive();
    const autoMount = this.shouldAutoMountWorkerMcp();
    return {
      enabled: active,
      autoMountWorkerMcp: autoMount,
      serverName: "gs-ego-browser",
      httpEndpointPath: `${EGO_BROWSER_API_PREFIX}/mcp`,
      toolCount: EGO_MCP_TOOLS.length,
      tools: EGO_MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
    };
  }

  getStatus(): EgoBrowserStatusResponse {
    this.syncViewportFromConfig();
    const rec = this.studioPluginService.getPlugin(EGO_BROWSER_PLUGIN_ID);
    const tabs: EgoBrowserTab[] = Array.from(this.tabs.values()).map((t) => ({
      id: t.targetId,
      title: t.title,
      url: t.url,
      active: t.targetId === this.activeTabId,
      loading: t.loading,
      canGoBack: t.canGoBack,
      canGoForward: t.canGoForward,
    }));

    return {
      pluginId: EGO_BROWSER_PLUGIN_ID,
      pluginInstalled: Boolean(rec?.installed),
      pluginEnabled: Boolean(rec?.installed && rec?.enabled),
      running: this.runtimeStatus === "running" && Boolean(this.cdp?.isOpen()),
      status: this.runtimeStatus,
      mode: this.launchMode,
      error: this.lastError,
      instanceId: this.browserProcess?.instanceId ?? null,
      cdpWsUrl: this.browserProcess?.wsUrl ?? null,
      profileDir: this.runtimeManager.defaultProfileDir,
      profileSizeBytes: this.runtimeManager.getProfileSizeBytes(),
      runtime: this.getRuntimeInfo(),
      activeTabId: this.activeTabId,
      tabs,
      viewport: this.viewport,
      screencastActive: Boolean(this.screencastTabId),
      connectedClients: this.subscribers.size,
      consoleCount: this.consoleEntries.length,
      mcp: this.getMcpInfo(),
    };
  }

  async provisionRuntime(
    body: EgoBrowserProvisionBody = { forceReinstall: false },
  ): Promise<EgoBrowserStatusResponse> {
    this.assertPluginActive();
    const cfg = this.getPluginConfig();
    const mirror = (body.mirror ??
      (typeof cfg.runtimeMirror === "string"
        ? (cfg.runtimeMirror as EgoBrowserMirrorSource)
        : "auto")) as EgoBrowserMirrorSource;
    const customMirrorUrl =
      body.customMirrorUrl ??
      (typeof cfg.customMirrorUrl === "string" ? cfg.customMirrorUrl : undefined);

    if (body.forceReinstall && this.runtimeStatus === "running") {
      await this.stop();
    }
    await this.runtimeManager.provision({
      mirror,
      customMirrorUrl,
      version: body.version,
      forceReinstall: Boolean(body.forceReinstall),
    });
    this.broadcastState();
    return this.getStatus();
  }

  async removeRuntime(): Promise<EgoBrowserStatusResponse> {
    this.assertPluginActive();
    await this.stop();
    this.runtimeManager.removeRuntime();
    this.broadcastState();
    return this.getStatus();
  }

  async resetProfile(): Promise<{
    ok: true;
    profileDir: string;
    status: EgoBrowserStatusResponse;
  }> {
    this.assertPluginActive();
    await this.stop();
    const profileDir = this.runtimeManager.resetProfile();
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
    if (this.runtimeStatus !== "running" || this.subscribers.size > 0 || this.launchMode === "headed") {
      return;
    }
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.subscribers.size === 0 && this.launchMode === "headless" && this.runtimeStatus === "running") {
        void this.stop().catch(() => undefined);
      }
    }, IDLE_STOP_TIMEOUT_MS);
    this.idleTimer.unref?.();
  }

  async openLoginWindow(url?: string): Promise<EgoBrowserStatusResponse> {
    this.assertPluginActive();
    return this.launch({
      url: url?.trim() || undefined,
      mode: "headed",
      autoProvision: true,
    });
  }

  async returnToHeadless(url?: string): Promise<EgoBrowserStatusResponse> {
    this.assertPluginActive();
    return this.launch({
      url: url?.trim() || undefined,
      mode: "headless",
      autoProvision: true,
    });
  }

  private handleUnexpectedDisconnect(cdpRef: CdpClient | null, procRef: LaunchedIsolatedBrowser | null): void {
    const matchesCurrent =
      (cdpRef && this.cdp === cdpRef) || (procRef && this.browserProcess === procRef);
    if (!matchesCurrent) return;
    const prevMode = this.launchMode;
    const wasIntentional = this.intentionalStop;
    const oldCdp = this.cdp;
    this.clearIdleTimer();
    this.cdp = null;
    this.browserProcess = null;
    this.tabs.clear();
    this.activeTabId = null;
    this.screencastTabId = null;
    this.launchMode = "headless";
    if (this.runtimeStatus === "running") {
      this.runtimeStatus = "stopped";
    }
    if (oldCdp) {
      void oldCdp.close().catch(() => undefined);
    }
    this.broadcastState();

    // 当用户手动关闭可见登录窗口时，自动以同一隔离 Profile 切回后台无头模式，确保登录态立即可用
    if (!wasIntentional && prevMode === "headed" && this.isPluginActive() && !this.launchingPromise) {
      void this.launch({ mode: "headless", autoProvision: false }).catch(() => undefined);
    }
  }

  async launch(input: EgoBrowserLaunchBody = {}): Promise<EgoBrowserStatusResponse> {
    this.assertPluginActive();
    if (this.launchingPromise) return this.launchingPromise;

    const targetMode: EgoBrowserLaunchMode = input.mode ?? this.launchMode ?? "headless";
    if (this.runtimeStatus === "running" && this.cdp?.isOpen()) {
      if (this.launchMode === targetMode) {
        this.touchIdleTimer();
        if (input.url?.trim()) {
          return this.navigate({ url: input.url.trim() });
        }
        return this.getStatus();
      }
      // 切换 headless <-> headed 时保留当前活跃页面地址并先安全释放单实例锁
      const activeTab = this.activeTabId ? this.tabs.get(this.activeTabId) : undefined;
      const resumeUrl = input.url?.trim() || (activeTab?.url && activeTab.url !== "about:blank" ? activeTab.url : undefined);
      this.launchingPromise = (async () => {
        await this.stop();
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
    input: EgoBrowserLaunchBody,
  ): Promise<EgoBrowserStatusResponse> {
    const mode: EgoBrowserLaunchMode = input.mode ?? "headless";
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

    let runtimeInfo = this.getRuntimeInfo();
    const allowAutoProvision =
      input.autoProvision === true ||
      (input.autoProvision === undefined && cfg.autoProvisionOnLaunch !== false);

    if (!runtimeInfo.ready || !runtimeInfo.executablePath) {
      if (!allowAutoProvision) {
        this.runtimeStatus = "error";
        this.lastError = "独立完整版 Chromium 内核尚未准备，请等待自动准备或点击重试。";
        this.broadcastState();
        throw new ServiceError(this.lastError, 409, "RUNTIME_NOT_PROVISIONED");
      }
      try {
        await this.provisionRuntime({ forceReinstall: false });
        runtimeInfo = this.getRuntimeInfo();
      } catch (err) {
        this.runtimeStatus = "error";
        this.lastError = err instanceof Error ? err.message : String(err);
        this.broadcastState();
        throw new ServiceError(this.lastError, 502, "RUNTIME_PROVISION_FAILED");
      }
    }

    if (!runtimeInfo.executablePath) {
      this.runtimeStatus = "error";
      this.lastError = "独立 Chromium 内核可执行文件路径缺失。";
      this.broadcastState();
      throw new ServiceError(this.lastError, 500, "RUNTIME_MISSING");
    }

    const defaultUrlRaw =
      input.url?.trim() ||
      (typeof cfg.defaultUrl === "string" && cfg.defaultUrl.trim()
        ? cfg.defaultUrl.trim()
        : "about:blank");
    const initialUrl = normalizeNavigateUrl(defaultUrlRaw);

    try {
      const launcher =
        this.hooks.launchRuntime ??
        ((opts) => this.runtimeManager.launchProcess(opts));
      let procRef: LaunchedIsolatedBrowser | null = null;
      const proc = await launcher({
        executablePath: runtimeInfo.executablePath,
        initialUrl,
        viewport: this.viewport,
        mode,
        onExit: () => {
          this.handleUnexpectedDisconnect(null, procRef);
        },
      });
      procRef = proc;
      this.browserProcess = proc;

      const cdp = new CdpClient(proc.wsUrl);
      cdp.on("event", (evt: CdpEventPayload) => this.handleCdpEvent(evt));
      cdp.on("close", () => {
        this.handleUnexpectedDisconnect(cdp, null);
      });

      await cdp.connect();
      this.cdp = cdp;
      this.tabs.clear();
      this.activeTabId = null;

      await this.discoverAndAttachTargets();
      if (this.tabs.size === 0) {
        await this.createTabInternal(cdp, { url: initialUrl });
      } else if (initialUrl !== "about:blank") {
        await this.navigateInternal(cdp, { url: initialUrl });
      }

      this.runtimeStatus = "running";
      if (this.subscribers.size > 0) {
        await this.ensureScreencastRunning().catch(() => undefined);
      }
      this.touchIdleTimer();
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

  async stop(): Promise<EgoBrowserStatusResponse> {
    this.intentionalStop = true;
    this.clearIdleTimer();
    await this.stopScreencast().catch(() => undefined);
    const cdp = this.cdp;
    const proc = this.browserProcess;
    this.cdp = null;
    this.browserProcess = null;
    this.tabs.clear();
    this.activeTabId = null;
    this.screencastTabId = null;
    this.launchMode = "headless";
    this.runtimeStatus = "stopped";
    this.lastError = null;

    if (cdp) await cdp.close().catch(() => undefined);
    if (proc) await proc.stop().catch(() => undefined);

    this.broadcastState();
    return this.getStatus();
  }

  async close(): Promise<void> {
    this.intentionalStop = true;
    this.clearIdleTimer();
    this.runtimeManager.cancelProvision();
    await this.stop();
    this.subscribers.clear();
  }

  private async ensureRunning(): Promise<CdpClient> {
    this.assertPluginActive();
    if (!this.cdp?.isOpen()) {
      await this.launch({ autoProvision: true });
    }
    if (!this.cdp?.isOpen()) {
      throw new ServiceError("独立浏览器内核未就绪", 503, "EGO_KERNEL_NOT_RUNNING");
    }
    this.touchIdleTimer();
    return this.cdp;
  }

  private async discoverAndAttachTargets(): Promise<void> {
    if (!this.cdp) return;
    const res = await this.cdp.send("Target.getTargets");
    const infos = Array.isArray(res.targetInfos)
      ? (res.targetInfos as Array<Record<string, unknown>>)
      : [];
    for (const info of infos.filter((t) => t.type === "page")) {
      const targetId = String(info.targetId ?? "");
      if (!targetId || this.tabs.has(targetId)) continue;
      await this.attachTarget(
        targetId,
        String(info.title ?? "新标签页"),
        String(info.url ?? "about:blank"),
      );
    }
    if (!this.activeTabId && this.tabs.size > 0) {
      this.activeTabId = Array.from(this.tabs.keys())[0] ?? null;
    }
  }

  private async attachTarget(
    targetId: string,
    title = "新标签页",
    url = "about:blank",
  ): Promise<ManagedTabRuntime> {
    const cdp = this.cdp!;
    const attached = await cdp.send("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    const sessionId = String(attached.sessionId ?? "");
    const tab: ManagedTabRuntime = {
      targetId,
      sessionId,
      title,
      url,
      loading: false,
      canGoBack: false,
      canGoForward: false,
      snapshotNodes: new Map(),
    };
    this.tabs.set(targetId, tab);

    await Promise.allSettled([
      cdp.send("Page.enable", {}, { sessionId, timeoutMs: 4_000 }),
      cdp.send("Runtime.enable", {}, { sessionId, timeoutMs: 4_000 }),
      cdp.send("Log.enable", {}, { sessionId, timeoutMs: 4_000 }),
      cdp.send("DOM.enable", {}, { sessionId, timeoutMs: 4_000 }),
      cdp.send("Accessibility.enable", {}, { sessionId, timeoutMs: 4_000 }),
      cdp.send(
        "Emulation.setDeviceMetricsOverride",
        {
          width: this.viewport.width,
          height: this.viewport.height,
          deviceScaleFactor: this.viewport.deviceScaleFactor,
          mobile: this.viewport.preset === "mobile",
        },
        { sessionId, timeoutMs: 4_000 },
      ),
    ]);

    return tab;
  }

  private resolveTargetTab(tabId?: string): ManagedTabRuntime {
    const id = tabId ?? this.activeTabId;
    if (id && this.tabs.has(id)) return this.tabs.get(id)!;
    const first = Array.from(this.tabs.values())[0];
    if (!first) {
      throw new ServiceError("当前没有可用标签页", 404, "EGO_TAB_NOT_FOUND");
    }
    this.activeTabId = first.targetId;
    return first;
  }

  async createTab(input: EgoBrowserCreateTabBody = {}): Promise<EgoBrowserStatusResponse> {
    const cdp = await this.ensureRunning();
    return this.createTabInternal(cdp, input);
  }

  private async createTabInternal(
    cdp: CdpClient,
    input: EgoBrowserCreateTabBody = {},
  ): Promise<EgoBrowserStatusResponse> {
    const targetUrl = normalizeNavigateUrl(input.url?.trim() || "about:blank");
    const created = await cdp.send("Target.createTarget", { url: targetUrl });
    const targetId = String(created.targetId ?? "");
    if (!targetId) {
      throw new ServiceError("创建新标签页失败", 500, "EGO_CREATE_TAB_FAILED");
    }
    await this.attachTarget(
      targetId,
      targetUrl === "about:blank" ? "新标签页" : targetUrl,
      targetUrl,
    );
    this.activeTabId = targetId;
    if (this.subscribers.size > 0) {
      await this.restartScreencastForActiveTab();
    }
    this.broadcastState();
    return this.getStatus();
  }

  async activateTab(tabId: string): Promise<EgoBrowserStatusResponse> {
    const cdp = await this.ensureRunning();
    const tab = this.tabs.get(tabId);
    if (!tab) {
      throw new ServiceError(`未找到标签页 '${tabId}'`, 404, "EGO_TAB_NOT_FOUND");
    }
    this.activeTabId = tabId;
    await cdp.send("Target.activateTarget", { targetId: tabId }).catch(() => undefined);
    await this.refreshTabHistory(tab).catch(() => undefined);
    if (this.subscribers.size > 0) {
      await this.restartScreencastForActiveTab();
    }
    this.broadcastState();
    return this.getStatus();
  }

  async closeTab(tabId: string): Promise<EgoBrowserStatusResponse> {
    const cdp = await this.ensureRunning();
    if (!this.tabs.has(tabId)) {
      throw new ServiceError(`未找到标签页 '${tabId}'`, 404, "EGO_TAB_NOT_FOUND");
    }
    if (this.screencastTabId === tabId) {
      await this.stopScreencast().catch(() => undefined);
    }
    await cdp.send("Target.closeTarget", { targetId: tabId }).catch(() => undefined);
    this.tabs.delete(tabId);
    if (this.tabs.size === 0) {
      await this.createTab({ url: "about:blank" });
    } else if (this.activeTabId === tabId) {
      this.activeTabId = Array.from(this.tabs.keys())[0] ?? null;
      if (this.subscribers.size > 0) {
        await this.restartScreencastForActiveTab();
      }
    }
    this.broadcastState();
    return this.getStatus();
  }

  async navigate(input: EgoBrowserNavigateBody): Promise<EgoBrowserStatusResponse> {
    const cdp = await this.ensureRunning();
    return this.navigateInternal(cdp, input);
  }

  private async navigateInternal(
    cdp: CdpClient,
    input: EgoBrowserNavigateBody,
  ): Promise<EgoBrowserStatusResponse> {
    const tab = this.resolveTargetTab(input.tabId);
    const normalizedUrl = normalizeNavigateUrl(input.url);
    tab.loading = true;
    tab.url = normalizedUrl;
    this.broadcastState();

    await cdp.send(
      "Page.navigate",
      { url: normalizedUrl },
      { sessionId: tab.sessionId, timeoutMs: 20_000 },
    );

    const titleRes = await cdp
      .send(
        "Runtime.evaluate",
        { expression: "document.title", returnByValue: true },
        { sessionId: tab.sessionId, timeoutMs: 3_000 },
      )
      .catch(() => null);
    const titleVal = (titleRes?.result as { value?: unknown } | undefined)?.value;
    if (typeof titleVal === "string" && titleVal.trim()) {
      tab.title = titleVal.trim();
    }
    await this.refreshTabHistory(tab).catch(() => undefined);
    tab.loading = false;
    this.broadcastState();
    return this.getStatus();
  }

  async reload(tabId?: string): Promise<EgoBrowserStatusResponse> {
    const cdp = await this.ensureRunning();
    const tab = this.resolveTargetTab(tabId);
    tab.loading = true;
    this.broadcastState();
    await cdp.send("Page.reload", {}, { sessionId: tab.sessionId });
    tab.loading = false;
    this.broadcastState();
    return this.getStatus();
  }

  async goBack(tabId?: string): Promise<EgoBrowserStatusResponse> {
    const cdp = await this.ensureRunning();
    const tab = this.resolveTargetTab(tabId);
    const hist = await cdp.send("Page.getNavigationHistory", {}, { sessionId: tab.sessionId });
    const idx = Number(hist.currentIndex ?? 0);
    const entries = Array.isArray(hist.entries)
      ? (hist.entries as Array<{ id: number; url?: string; title?: string }>)
      : [];
    const targetEntry = entries[idx - 1];
    if (targetEntry) {
      await cdp.send(
        "Page.navigateToHistoryEntry",
        { entryId: targetEntry.id },
        { sessionId: tab.sessionId },
      );
      if (targetEntry.url) tab.url = targetEntry.url;
      if (targetEntry.title) tab.title = targetEntry.title;
      await this.refreshTabHistory(tab).catch(() => undefined);
      this.broadcastState();
    }
    return this.getStatus();
  }

  async goForward(tabId?: string): Promise<EgoBrowserStatusResponse> {
    const cdp = await this.ensureRunning();
    const tab = this.resolveTargetTab(tabId);
    const hist = await cdp.send("Page.getNavigationHistory", {}, { sessionId: tab.sessionId });
    const idx = Number(hist.currentIndex ?? 0);
    const entries = Array.isArray(hist.entries)
      ? (hist.entries as Array<{ id: number; url?: string; title?: string }>)
      : [];
    const targetEntry = entries[idx + 1];
    if (targetEntry) {
      await cdp.send(
        "Page.navigateToHistoryEntry",
        { entryId: targetEntry.id },
        { sessionId: tab.sessionId },
      );
      if (targetEntry.url) tab.url = targetEntry.url;
      if (targetEntry.title) tab.title = targetEntry.title;
      await this.refreshTabHistory(tab).catch(() => undefined);
      this.broadcastState();
    }
    return this.getStatus();
  }

  private async refreshTabHistory(tab: ManagedTabRuntime): Promise<void> {
    if (!this.cdp?.isOpen()) return;
    const hist = await this.cdp.send(
      "Page.getNavigationHistory",
      {},
      { sessionId: tab.sessionId, timeoutMs: 3_000 },
    );
    const idx = Number(hist.currentIndex ?? 0);
    const entries = Array.isArray(hist.entries)
      ? (hist.entries as Array<{ url?: string; title?: string }>)
      : [];
    tab.canGoBack = idx > 0;
    tab.canGoForward = idx >= 0 && idx < entries.length - 1;
    const current = entries[idx];
    if (current?.url) tab.url = current.url;
    if (current?.title) tab.title = current.title;
  }

  async setViewport(opts: {
    width: number;
    height: number;
    deviceScaleFactor?: number;
    preset?: EgoBrowserViewportPreset;
    tabId?: string;
  }): Promise<EgoBrowserStatusResponse> {
    const cdp = await this.ensureRunning();
    this.viewport = {
      width: Math.max(320, Math.min(2560, Math.round(opts.width))),
      height: Math.max(240, Math.min(1600, Math.round(opts.height))),
      deviceScaleFactor: opts.deviceScaleFactor ?? this.viewport.deviceScaleFactor,
      preset: opts.preset ?? this.viewport.preset,
    };
    const tab = this.resolveTargetTab(opts.tabId);
    await cdp.send(
      "Emulation.setDeviceMetricsOverride",
      {
        width: this.viewport.width,
        height: this.viewport.height,
        deviceScaleFactor: this.viewport.deviceScaleFactor,
        mobile: this.viewport.preset === "mobile",
      },
      { sessionId: tab.sessionId },
    );
    if (this.subscribers.size > 0) {
      await this.restartScreencastForActiveTab();
    }
    this.broadcastState();
    return this.getStatus();
  }

  async captureSnapshot(tabId?: string): Promise<EgoBrowserSnapshot> {
    const cdp = await this.ensureRunning();
    const tab = this.resolveTargetTab(tabId);
    const axRes = await cdp.send(
      "Accessibility.getFullAXTree",
      { depth: 6 },
      { sessionId: tab.sessionId, timeoutMs: 10_000 },
    );
    const rawNodes = Array.isArray(axRes.nodes)
      ? (axRes.nodes as Array<Record<string, unknown>>)
      : [];
    const { text, nodes } = buildSemanticSnapshotFromAxTree(rawNodes);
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
    fullPage?: boolean;
    savePath?: string;
  } = {}): Promise<{
    tabId: string;
    format: "png";
    dataBase64: string;
    savedPath: string | null;
    timestamp: number;
  }> {
    const cdp = await this.ensureRunning();
    const tab = this.resolveTargetTab(opts.tabId);
    const res = await cdp.send(
      "Page.captureScreenshot",
      {
        format: "png",
        captureBeyondViewport: Boolean(opts.fullPage),
      },
      { sessionId: tab.sessionId, timeoutMs: 15_000 },
    );
    const dataBase64 = String(res.data ?? "");
    fs.mkdirSync(this.runtimeManager.screenshotsDir, { recursive: true });
    const outPath = opts.savePath?.trim()
      ? path.resolve(opts.savePath.trim())
      : path.join(this.runtimeManager.screenshotsDir, `shot-${Date.now()}.png`);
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

  async evaluate(input: EgoBrowserEvaluateBody): Promise<{
    tabId: string;
    type: string;
    value: unknown;
    exception: string | null;
  }> {
    const cdp = await this.ensureRunning();
    const tab = this.resolveTargetTab(input.tabId);
    const res = await cdp.send(
      "Runtime.evaluate",
      {
        expression: input.expression,
        returnByValue: true,
        awaitPromise: input.awaitPromise ?? true,
      },
      { sessionId: tab.sessionId, timeoutMs: 15_000 },
    );
    const resultObj = (res.result ?? {}) as { type?: string; value?: unknown };
    const excObj = res.exceptionDetails as
      | { text?: string; exception?: { description?: string } }
      | undefined;
    return {
      tabId: tab.targetId,
      type: String(resultObj.type ?? "undefined"),
      value: resultObj.value,
      exception: excObj ? (excObj.exception?.description ?? excObj.text ?? "Error") : null,
    };
  }

  async sendCdp(
    input: EgoBrowserCdpBody,
    options?: { fromMcp?: boolean },
  ): Promise<{
    tabId: string | null;
    method: string;
    result: Record<string, unknown>;
  }> {
    if (options?.fromMcp) {
      assertMcpCdpMethodAllowed(input.method, input.params);
    }
    const cdp = await this.ensureRunning();
    const isBrowserLevel =
      input.method.startsWith("Browser.") || input.method.startsWith("Target.");
    const tab = isBrowserLevel ? null : this.resolveTargetTab(input.tabId);
    const result = await cdp.send(input.method, input.params, {
      sessionId: tab?.sessionId,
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
    input: EgoBrowserStorageExportBody = {},
  ): Promise<EgoBrowserStorageExportResponse> {
    const cdp = await this.ensureRunning();
    const tab = this.resolveTargetTab();
    await cdp
      .send("Network.enable", {}, { sessionId: tab.sessionId, timeoutMs: 4_000 })
      .catch(() => undefined);

    let rawCookies: Array<Record<string, unknown>> = [];
    try {
      const res = await cdp.send(
        "Network.getAllCookies",
        {},
        { sessionId: tab.sessionId, timeoutMs: 8_000 },
      );
      if (Array.isArray(res.cookies)) {
        rawCookies = res.cookies as Array<Record<string, unknown>>;
      }
    } catch {
      const res = await cdp.send(
        "Storage.getCookies",
        {},
        { sessionId: tab.sessionId, timeoutMs: 8_000 },
      );
      if (Array.isArray(res.cookies)) {
        rawCookies = res.cookies as Array<Record<string, unknown>>;
      }
    }
    const cookies = normalizeCdpCookiesToStorageState(rawCookies);

    const originFilter =
      input.origins && input.origins.length > 0
        ? new Set(input.origins.map((o) => tryParseHttpOrigin(o) ?? o))
        : null;
    const seenOrigins = new Set<string>();
    const origins: EgoBrowserOriginLocalStorage[] = [];

    for (const openTab of this.tabs.values()) {
      const origin = tryParseHttpOrigin(openTab.url);
      if (!origin || seenOrigins.has(origin)) continue;
      if (originFilter && !originFilter.has(origin)) continue;
      seenOrigins.add(origin);
      const evalRes = await cdp
        .send(
          "Runtime.evaluate",
          {
            expression: `(() => {
              const items = [];
              for (let i = 0; i < window.localStorage.length; i += 1) {
                const k = window.localStorage.key(i);
                if (k !== null) {
                  items.push({ name: k, value: String(window.localStorage.getItem(k) ?? "") });
                }
              }
              return items;
            })()`,
            returnByValue: true,
          },
          { sessionId: openTab.sessionId, timeoutMs: 5_000 },
        )
        .catch(() => null);
      const itemsRaw = (evalRes?.result as { value?: unknown } | undefined)?.value;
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
    input: EgoBrowserStorageImportBody,
  ): Promise<EgoBrowserStorageImportResponse> {
    const cdp = await this.ensureRunning();
    const tab = this.resolveTargetTab();
    await cdp
      .send("Network.enable", {}, { sessionId: tab.sessionId, timeoutMs: 4_000 })
      .catch(() => undefined);

    const warnings: string[] = [];
    if (input.clearExisting) {
      await cdp
        .send("Network.clearBrowserCookies", {}, { sessionId: tab.sessionId, timeoutMs: 8_000 })
        .catch((err) => {
          warnings.push(`清空旧 Cookie 失败: ${err instanceof Error ? err.message : String(err)}`);
        });
    }

    const rawCookies = input.storageState.cookies ?? [];
    const normalized = normalizeStorageStateCookiesForCdp(rawCookies);
    let skippedCookies = rawCookies.length - normalized.length;
    let importedCookies = 0;

    if (normalized.length > 0) {
      try {
        await cdp.send(
          "Network.setCookies",
          { cookies: normalized },
          { sessionId: tab.sessionId, timeoutMs: 12_000 },
        );
        importedCookies = normalized.length;
      } catch {
        for (const cookieParam of normalized) {
          try {
            const res = await cdp.send(
              "Network.setCookie",
              cookieParam,
              { sessionId: tab.sessionId, timeoutMs: 5_000 },
            );
            if (res.success === false) {
              skippedCookies += 1;
            } else {
              importedCookies += 1;
            }
          } catch (err) {
            skippedCookies += 1;
            warnings.push(
              `Cookie '${String(cookieParam.name)}' 导入失败: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
      }
    }

    let importedOrigins = 0;
    for (const originEntry of input.storageState.origins ?? []) {
      const origin = tryParseHttpOrigin(originEntry.origin);
      if (!origin || originEntry.localStorage.length === 0) continue;

      const existingTab = Array.from(this.tabs.values()).find(
        (t) => tryParseHttpOrigin(t.url) === origin,
      );
      const injectExpression = `(() => {
        const pairs = ${JSON.stringify(originEntry.localStorage)};
        for (const item of pairs) {
          window.localStorage.setItem(item.name, item.value);
        }
        return pairs.length;
      })()`;

      if (existingTab) {
        try {
          await cdp.send(
            "Runtime.evaluate",
            { expression: injectExpression, returnByValue: true },
            { sessionId: existingTab.sessionId, timeoutMs: 6_000 },
          );
          importedOrigins += 1;
        } catch (err) {
          warnings.push(
            `Origin '${origin}' localStorage 写入失败: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        continue;
      }

      let tempTargetId: string | null = null;
      try {
        const created = await cdp.send(
          "Target.createTarget",
          { url: origin },
          { timeoutMs: 8_000 },
        );
        tempTargetId = String(created.targetId ?? "");
        if (!tempTargetId) {
          throw new Error("createTarget returned empty targetId");
        }
        const attached = await cdp.send(
          "Target.attachToTarget",
          { targetId: tempTargetId, flatten: true },
          { timeoutMs: 6_000 },
        );
        const tempSessionId = String(attached.sessionId ?? "");
        await cdp
          .send("Page.navigate", { url: origin }, { sessionId: tempSessionId, timeoutMs: 10_000 })
          .catch(() => undefined);
        await new Promise((resolve) => setTimeout(resolve, 120));
        await cdp.send(
          "Runtime.evaluate",
          { expression: injectExpression, returnByValue: true },
          { sessionId: tempSessionId, timeoutMs: 6_000 },
        );
        importedOrigins += 1;
      } catch (err) {
        warnings.push(
          `Origin '${origin}' localStorage 导入失败: ${err instanceof Error ? err.message : String(err)}`,
        );
      } finally {
        if (tempTargetId) {
          await cdp
            .send("Target.closeTarget", { targetId: tempTargetId }, { timeoutMs: 4_000 })
            .catch(() => undefined);
        }
      }
    }

    return {
      ok: true,
      importedCookies,
      importedOrigins,
      skippedCookies,
      warnings,
    };
  }

  async interact(input: EgoBrowserInteractBody): Promise<{ ok: true; detail: string }> {
    const cdp = await this.ensureRunning();
    const tab = this.resolveTargetTab(input.tabId);

    if (input.action === "press_key") {
      const key = input.key?.trim() || "Enter";
      await cdp.send(
        "Input.dispatchKeyEvent",
        { type: "keyDown", key, text: key.length === 1 ? key : undefined },
        { sessionId: tab.sessionId },
      );
      await cdp.send(
        "Input.dispatchKeyEvent",
        { type: "keyUp", key },
        { sessionId: tab.sessionId },
      );
      return { ok: true, detail: `已发送按键 ${key}` };
    }

    if (input.action === "scroll") {
      const deltaY = Number(input.deltaY ?? 400);
      await cdp.send(
        "Input.dispatchMouseEvent",
        {
          type: "mouseWheel",
          x: Math.round(this.viewport.width / 2),
          y: Math.round(this.viewport.height / 2),
          deltaX: 0,
          deltaY,
        },
        { sessionId: tab.sessionId },
      );
      return { ok: true, detail: `已滚动页面 deltaY=${deltaY}` };
    }

    const target = input.target?.trim();
    if (!target) {
      throw new ServiceError("缺少目标元素 target（@ref 或 CSS 选择器）", 400, "MISSING_TARGET");
    }

    if (input.action === "click") {
      const coords = await this.resolveElementCenter(cdp, tab, target);
      await cdp.send(
        "Input.dispatchMouseEvent",
        { type: "mouseMoved", x: coords.x, y: coords.y },
        { sessionId: tab.sessionId },
      );
      await cdp.send(
        "Input.dispatchMouseEvent",
        { type: "mousePressed", x: coords.x, y: coords.y, button: "left", clickCount: 1 },
        { sessionId: tab.sessionId },
      );
      await cdp.send(
        "Input.dispatchMouseEvent",
        { type: "mouseReleased", x: coords.x, y: coords.y, button: "left", clickCount: 1 },
        { sessionId: tab.sessionId },
      );
      return {
        ok: true,
        detail: `已点击 ${target} (${Math.round(coords.x)}, ${Math.round(coords.y)})`,
      };
    }

    if (input.action === "fill") {
      const text = input.value ?? "";
      const locator = parseEgoLocator(target);
      const refNode = locator.kind === "ref" ? tab.snapshotNodes.get(locator.ref) : undefined;
      if (refNode?.backendDOMNodeId) {
        await cdp.send(
          "DOM.focus",
          { backendNodeId: refNode.backendDOMNodeId },
          { sessionId: tab.sessionId },
        );
      } else if (locator.kind !== "ref") {
        await cdp.send(
          "Runtime.evaluate",
          {
            expression: buildLocatorResolveExpression(locator, "focus"),
            returnByValue: true,
          },
          { sessionId: tab.sessionId },
        );
      } else {
        throw new ServiceError(
          `未在当前快照中找到引用 '${target}'，请先执行一次语义快照。`,
          404,
          "SNAPSHOT_REF_NOT_FOUND",
        );
      }
      await cdp.send("Input.insertText", { text }, { sessionId: tab.sessionId });
      return { ok: true, detail: `已向 ${target} 填入 ${text.length} 个字符` };
    }

    throw new ServiceError(`不支持的交互动作: ${String(input.action)}`, 400, "INVALID_ACTION");
  }

  private async resolveElementCenter(
    cdp: CdpClient,
    tab: ManagedTabRuntime,
    target: string,
  ): Promise<{ x: number; y: number }> {
    const locator = parseEgoLocator(target);
    if (locator.kind === "ref") {
      const node = tab.snapshotNodes.get(locator.ref);
      if (!node?.backendDOMNodeId) {
        throw new ServiceError(
          `未在当前快照中找到引用 '${target}'，请先执行一次语义快照。`,
          404,
          "SNAPSHOT_REF_NOT_FOUND",
        );
      }
      const box = await cdp.send(
        "DOM.getBoxModel",
        { backendNodeId: node.backendDOMNodeId },
        { sessionId: tab.sessionId },
      );
      const quad = (box.model as { content?: number[] } | undefined)?.content;
      if (!Array.isArray(quad) || quad.length < 8) {
        throw new ServiceError(`元素 '${target}' 当前不可见或无包围盒`, 400, "ELEMENT_NOT_VISIBLE");
      }
      return {
        x: (quad[0]! + quad[2]! + quad[4]! + quad[6]!) / 4,
        y: (quad[1]! + quad[3]! + quad[5]! + quad[7]!) / 4,
      };
    }

    const evalRes = await cdp.send(
      "Runtime.evaluate",
      {
        expression: buildLocatorResolveExpression(locator, "center"),
        returnByValue: true,
      },
      { sessionId: tab.sessionId },
    );
    const val = (evalRes.result as { value?: { x: number; y: number } | null } | undefined)?.value;
    if (!val || typeof val.x !== "number" || typeof val.y !== "number") {
      throw new ServiceError(`未找到匹配选择器 '${target}' 的可见元素`, 404, "ELEMENT_NOT_FOUND");
    }
    return val;
  }

  getConsoleEntries(limit = 100, clear = false): EgoBrowserConsoleEntry[] {
    const safeLimit = Math.max(1, Math.min(MAX_CONSOLE_ENTRIES, Math.round(limit)));
    const result = this.consoleEntries.slice(-safeLimit);
    if (clear) {
      this.consoleEntries = [];
      this.broadcastState();
    }
    return result;
  }

  subscribeClient(listener: (event: EgoBrowserServerWsEvent) => void): () => void {
    this.subscribers.add(listener);
    this.clearIdleTimer();
    listener({ type: "state", status: this.getStatus() });

    if (this.runtimeStatus === "running" && this.cdp?.isOpen()) {
      void this.ensureScreencastRunning().catch(() => undefined);
    }

    return () => {
      this.subscribers.delete(listener);
      if (this.subscribers.size === 0) {
        void this.stopScreencast().catch(() => undefined);
        this.touchIdleTimer();
      }
      this.broadcastState();
    };
  }

  async handleClientWsMessage(msg: EgoBrowserClientWsMessage): Promise<void> {
    this.assertPluginActive();
    if (msg.type === "ping") return;
    if (msg.type === "viewport") {
      await this.setViewport({
        width: msg.width,
        height: msg.height,
        deviceScaleFactor: msg.deviceScaleFactor,
        preset: msg.preset,
      });
      return;
    }
    if (!this.cdp?.isOpen() || !this.activeTabId) return;
    const tab = this.tabs.get(this.activeTabId);
    if (!tab) return;

    if (msg.type === "mouse") {
      await this.cdp.send(
        "Input.dispatchMouseEvent",
        {
          type: msg.eventType,
          x: msg.x,
          y: msg.y,
          button: msg.button ?? "none",
          buttons: msg.buttons ?? 0,
          clickCount: msg.clickCount ?? 0,
          deltaX: msg.deltaX ?? 0,
          deltaY: msg.deltaY ?? 0,
          modifiers: msg.modifiers ?? 0,
        },
        { sessionId: tab.sessionId, timeoutMs: 3_000 },
      );
      return;
    }

    if (msg.type === "key") {
      await this.cdp.send(
        "Input.dispatchKeyEvent",
        {
          type: msg.eventType,
          key: msg.key,
          code: msg.code,
          text: msg.text,
          windowsVirtualKeyCode: msg.windowsVirtualKeyCode,
          modifiers: msg.modifiers ?? 0,
        },
        { sessionId: tab.sessionId, timeoutMs: 3_000 },
      );
      return;
    }

    if (msg.type === "insert_text") {
      await this.cdp.send(
        "Input.insertText",
        { text: msg.text },
        { sessionId: tab.sessionId, timeoutMs: 3_000 },
      );
    }
  }

  private async ensureScreencastRunning(): Promise<void> {
    if (!this.cdp?.isOpen() || !this.activeTabId) return;
    if (this.screencastTabId === this.activeTabId) return;
    await this.restartScreencastForActiveTab();
  }

  private async restartScreencastForActiveTab(): Promise<void> {
    await this.stopScreencast().catch(() => undefined);
    if (!this.cdp?.isOpen() || !this.activeTabId || this.subscribers.size === 0) return;
    const tab = this.tabs.get(this.activeTabId);
    if (!tab) return;
    this.screencastTabId = tab.targetId;
    await this.cdp.send(
      "Page.startScreencast",
      {
        format: "jpeg",
        quality: 75,
        maxWidth: this.viewport.width,
        maxHeight: this.viewport.height,
        everyNthFrame: 2,
      },
      { sessionId: tab.sessionId, timeoutMs: 5_000 },
    );
    this.broadcastState();
  }

  private async stopScreencast(): Promise<void> {
    if (!this.screencastTabId) return;
    const prevTab = this.tabs.get(this.screencastTabId);
    this.screencastTabId = null;
    if (prevTab && this.cdp?.isOpen()) {
      await this.cdp
        .send("Page.stopScreencast", {}, { sessionId: prevTab.sessionId, timeoutMs: 2_000 })
        .catch(() => undefined);
    }
  }

  private handleCdpEvent(evt: CdpEventPayload): void {
    const tab = evt.sessionId
      ? Array.from(this.tabs.values()).find((t) => t.sessionId === evt.sessionId)
      : undefined;

    if (evt.method === "Page.screencastFrame" && tab) {
      const dataBase64 = String(evt.params.data ?? "");
      const ackSessionId = Number(evt.params.sessionId ?? 0);
      const metadata = (evt.params.metadata ?? {}) as {
        deviceWidth?: number;
        deviceHeight?: number;
      };
      if (ackSessionId && this.cdp?.isOpen()) {
        void this.cdp
          .send(
            "Page.screencastFrameAck",
            { sessionId: ackSessionId },
            { sessionId: tab.sessionId, timeoutMs: 2_000 },
          )
          .catch(() => undefined);
      }
      if (dataBase64) {
        this.broadcast({
          type: "frame",
          tabId: tab.targetId,
          format: "jpeg",
          dataBase64,
          width: Math.round(metadata.deviceWidth ?? this.viewport.width),
          height: Math.round(metadata.deviceHeight ?? this.viewport.height),
          timestamp: Date.now(),
        });
      }
      return;
    }

    if (evt.method === "Runtime.consoleAPICalled" && tab) {
      const rawType = String(evt.params.type ?? "log");
      const level: EgoBrowserConsoleEntry["level"] =
        rawType === "warning"
          ? "warn"
          : rawType === "error" || rawType === "assert"
            ? "error"
            : rawType === "info"
              ? "info"
              : rawType === "debug"
                ? "debug"
                : "log";
      const args = Array.isArray(evt.params.args)
        ? (evt.params.args as Array<Record<string, unknown>>)
        : [];
      const text = args.map(formatCdpRemoteObject).join(" ").trim();
      if (text) {
        this.pushConsoleEntry({
          id: `con-${crypto.randomUUID().slice(0, 8)}`,
          tabId: tab.targetId,
          level,
          text: text.slice(0, 2000),
          source: "console",
          timestamp: Date.now(),
        });
      }
      return;
    }

    if (evt.method === "Runtime.exceptionThrown" && tab) {
      const details = (evt.params.exceptionDetails ?? {}) as {
        text?: string;
        exception?: { description?: string };
      };
      const text =
        details.exception?.description ?? details.text ?? "Uncaught runtime exception";
      this.pushConsoleEntry({
        id: `con-${crypto.randomUUID().slice(0, 8)}`,
        tabId: tab.targetId,
        level: "error",
        text: text.slice(0, 2000),
        source: "exception",
        timestamp: Date.now(),
      });
      return;
    }

    if (evt.method === "Page.frameNavigated" && tab) {
      const frame = (evt.params.frame ?? {}) as { parentId?: string; url?: string };
      if (!frame.parentId && typeof frame.url === "string") {
        tab.url = frame.url;
        this.broadcastState();
      }
      return;
    }

    if (evt.method === "Page.loadEventFired" && tab) {
      tab.loading = false;
      void this.refreshTabHistory(tab)
        .catch(() => undefined)
        .finally(() => this.broadcastState());
    }
  }

  private pushConsoleEntry(entry: EgoBrowserConsoleEntry): void {
    this.consoleEntries.push(entry);
    if (this.consoleEntries.length > MAX_CONSOLE_ENTRIES) {
      this.consoleEntries.splice(0, this.consoleEntries.length - MAX_CONSOLE_ENTRIES);
    }
    this.broadcast({ type: "console", entry });
  }

  private broadcast(event: EgoBrowserServerWsEvent): void {
    for (const listener of this.subscribers) {
      try {
        listener(event);
      } catch {
        // ignore listener errors
      }
    }
  }

  private broadcastState(): void {
    if (this.subscribers.size === 0) return;
    this.broadcast({ type: "state", status: this.getStatus() });
  }

  async handleMcpRpcRequest(
    body: Record<string, unknown>,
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
          serverInfo: { name: "gs-ego-browser", version: "2.1.0" },
        },
      };
    }
    if (method === "ping") return { jsonrpc: "2.0", id, result: {} };
    if (method === "tools/list") {
      return { jsonrpc: "2.0", id, result: { tools: EGO_MCP_TOOLS } };
    }
    if (method === "tools/call") {
      const toolName = typeof params.name === "string" ? params.name : "";
      const args = (params.arguments as Record<string, unknown> | undefined) ?? {};
      try {
        const resultData = await this.executeMcpTool(toolName, args);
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
  ): Promise<unknown> {
    switch (toolName) {
      case "ego_browser_status":
        return this.getStatus();
      case "ego_browser_navigate": {
        const url = String(args.url ?? "").trim();
        if (!url) throw new Error("Missing required argument 'url'");
        return this.navigate({
          url,
          tabId: typeof args.tabId === "string" ? args.tabId : undefined,
        });
      }
      case "ego_browser_tabs": {
        const action = String(args.action ?? "list");
        if (action === "list") return { tabs: this.getStatus().tabs };
        if (action === "create") {
          return this.createTab({
            url: typeof args.url === "string" ? args.url : undefined,
          });
        }
        const tabId = String(args.tabId ?? "").trim();
        if (!tabId) throw new Error(`Action '${action}' requires 'tabId'`);
        if (action === "activate") return this.activateTab(tabId);
        if (action === "close") return this.closeTab(tabId);
        throw new Error(`Unsupported tabs action '${action}'`);
      }
      case "ego_browser_snapshot":
        return this.captureSnapshot(typeof args.tabId === "string" ? args.tabId : undefined);
      case "ego_browser_click":
        return this.interact({
          action: "click",
          target: String(args.target ?? ""),
          tabId: typeof args.tabId === "string" ? args.tabId : undefined,
        });
      case "ego_browser_fill":
        return this.interact({
          action: "fill",
          target: String(args.target ?? ""),
          value: String(args.value ?? ""),
          tabId: typeof args.tabId === "string" ? args.tabId : undefined,
        });
      case "ego_browser_press_key":
        return this.interact({
          action: "press_key",
          key: String(args.key ?? "Enter"),
          tabId: typeof args.tabId === "string" ? args.tabId : undefined,
        });
      case "ego_browser_screenshot": {
        const shot = await this.captureScreenshot({
          tabId: typeof args.tabId === "string" ? args.tabId : undefined,
          fullPage: Boolean(args.fullPage),
          savePath: typeof args.savePath === "string" ? args.savePath : undefined,
        });
        return {
          tabId: shot.tabId,
          format: shot.format,
          bytes: Buffer.from(shot.dataBase64, "base64").length,
          savedPath: shot.savedPath,
          timestamp: shot.timestamp,
        };
      }
      case "ego_browser_evaluate":
        return this.evaluate({
          expression: String(args.expression ?? ""),
          tabId: typeof args.tabId === "string" ? args.tabId : undefined,
          awaitPromise: true,
        });
      case "ego_browser_cdp":
        return this.sendCdp(
          {
            method: String(args.method ?? ""),
            params:
              args.params && typeof args.params === "object"
                ? (args.params as Record<string, unknown>)
                : undefined,
            tabId: typeof args.tabId === "string" ? args.tabId : undefined,
          },
          { fromMcp: true },
        );
      case "ego_browser_console":
        return {
          entries: this.getConsoleEntries(
            typeof args.limit === "number" ? args.limit : 50,
            Boolean(args.clear),
          ),
        };
      default:
        throw new Error(`Unknown Ego Browser MCP tool '${toolName}'`);
    }
  }
}
