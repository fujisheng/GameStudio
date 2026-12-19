import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  EGO_BROWSER_PLUGIN_ID,
  type EgoBrowserCdpBody,
  type EgoBrowserClientWsMessage,
  type EgoBrowserConsoleEntry,
  type EgoBrowserCreateTabBody,
  type EgoBrowserDetection,
  type EgoBrowserEvaluateBody,
  type EgoBrowserInteractBody,
  type EgoBrowserLaunchBody,
  type EgoBrowserMcpInfo,
  type EgoBrowserMode,
  type EgoBrowserNavigateBody,
  type EgoBrowserServerWsEvent,
  type EgoBrowserSnapshot,
  type EgoBrowserSnapshotNode,
  type EgoBrowserStatusResponse,
  type EgoBrowserTab,
  type EgoBrowserViewport,
  type EgoBrowserViewportPreset,
  type EgoLocalTaskSpace,
} from "@gamestudio/protocol";
import { ServiceError } from "../json-helpers.js";
import type { StudioPluginService } from "../studio-plugin-service.js";
import { CdpClient, type CdpEventPayload } from "./cdp-client.js";
import { detectEgoBrowserInstallation } from "./ego-browser-detector.js";
import { EgoCliBridge } from "./ego-cli-bridge.js";

const VIEWPORT_PRESETS: Record<
  EgoBrowserViewportPreset,
  { width: number; height: number; deviceScaleFactor: number }
> = {
  desktop: { width: 1280, height: 800, deviceScaleFactor: 1 },
  tablet: { width: 768, height: 1024, deviceScaleFactor: 1 },
  mobile: { width: 390, height: 844, deviceScaleFactor: 2 },
};

const INTERACTIVE_ROLES = new Set([
  "button",
  "link",
  "textbox",
  "searchbox",
  "combobox",
  "checkbox",
  "radio",
  "switch",
  "tab",
  "menuitem",
  "option",
  "slider",
  "spinbutton",
]);

const MAX_CONSOLE_ENTRIES = 200;

export interface LaunchedEmbeddedKernel {
  wsUrl: string;
  serverName: string;
  stop: () => Promise<void>;
}

export interface EgoBrowserServiceHooks {
  detect?: (opts: {
    executablePathOverride?: string | null;
    cliPathOverride?: string | null;
  }) => EgoBrowserDetection;
  launchEmbeddedKernel?: (opts: {
    executablePath: string;
    profileDir: string;
    serverName: string;
    initialUrl: string;
    viewport: EgoBrowserViewport;
  }) => Promise<LaunchedEmbeddedKernel>;
  cliBridge?: EgoCliBridge;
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
      "查询 Ego Light 内嵌浏览器内核状态、当前模式（独立内嵌/本机复用）、活跃标签页、视口与探测信息。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "ego_browser_navigate",
    description:
      "在 Ego Light 内嵌浏览器中导航至目标 URL（未启动内核时自动拉起），返回当前页面标题与地址。",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "目标 URL（支持 http/https/about:blank）" },
        tabId: { type: "string", description: "可选：目标标签页 ID，默认使用当前活跃标签页" },
      },
      required: ["url"],
    },
  },
  {
    name: "ego_browser_tabs",
    description:
      "管理内嵌浏览器标签页：list（列出）、create（新建）、activate（切换）、close（关闭）。",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list", "create", "activate", "close"],
          description: "标签页操作类型",
        },
        url: { type: "string", description: "action=create 时的初始 URL" },
        tabId: { type: "string", description: "action=activate/close 时的目标标签页 ID" },
      },
      required: ["action"],
    },
  },
  {
    name: "ego_browser_snapshot",
    description:
      "获取当前页面的无障碍语义 DOM 快照，返回带 @ref 标记的精简可交互节点树，用于后续 click/fill。",
    inputSchema: {
      type: "object",
      properties: {
        tabId: { type: "string", description: "可选标签页 ID" },
      },
    },
  },
  {
    name: "ego_browser_click",
    description:
      "通过快照 @ref（例如 @e1）或 CSS 选择器点击页面元素。",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "快照 @ref（如 @e1）或 CSS 选择器" },
        tabId: { type: "string", description: "可选标签页 ID" },
      },
      required: ["target"],
    },
  },
  {
    name: "ego_browser_fill",
    description:
      "聚焦并向目标输入框（@ref 或 CSS 选择器）填入文本。",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "快照 @ref 或 CSS 选择器" },
        value: { type: "string", description: "要输入的文本内容" },
        tabId: { type: "string", description: "可选标签页 ID" },
      },
      required: ["target", "value"],
    },
  },
  {
    name: "ego_browser_press_key",
    description: "向当前页面发送键盘按键（例如 Enter、Escape、Tab、Space、ArrowDown）。",
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string", description: "按键名称" },
        tabId: { type: "string", description: "可选标签页 ID" },
      },
      required: ["key"],
    },
  },
  {
    name: "ego_browser_screenshot",
    description: "对当前内嵌浏览器页面执行截图（返回 PNG Base64 摘要与可选落盘路径）。",
    inputSchema: {
      type: "object",
      properties: {
        tabId: { type: "string", description: "可选标签页 ID" },
        fullPage: { type: "boolean", description: "是否整页截图，默认 false" },
        savePath: { type: "string", description: "可选：保存截图到指定绝对路径" },
      },
    },
  },
  {
    name: "ego_browser_evaluate",
    description: "在当前页面上下文中执行 JavaScript 表达式并返回序列化结果。",
    inputSchema: {
      type: "object",
      properties: {
        expression: { type: "string", description: "要执行的 JavaScript 表达式" },
        tabId: { type: "string", description: "可选标签页 ID" },
      },
      required: ["expression"],
    },
  },
  {
    name: "ego_browser_cdp",
    description:
      "向当前页面会话或浏览器发送原生 Chrome DevTools Protocol (CDP) 指令（如 Network.enable、Emulation.setDeviceMetricsOverride 等）。",
    inputSchema: {
      type: "object",
      properties: {
        method: { type: "string", description: "CDP 方法名（如 Page.reload、DOM.getDocument）" },
        params: { type: "object", description: "可选 CDP 参数对象" },
        tabId: { type: "string", description: "可选标签页 ID（省略则使用当前活跃页）" },
      },
      required: ["method"],
    },
  },
  {
    name: "ego_browser_console",
    description: "读取内嵌浏览器最近捕获的页面控制台日志（console.log / warn / error / runtime exception）。",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "返回条数上限，默认 50" },
        clear: { type: "boolean", description: "读取后是否清空缓冲" },
      },
    },
  },
  {
    name: "ego_browser_local_spaces",
    description: "列出本机已安装的桌面版 Ego Lite 当前运行中的 TaskSpace 列表（复用本机已登录态协同）。",
    inputSchema: { type: "object", properties: {} },
  },
];

function normalizeNavigateUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "about:blank";
  if (/^(https?:|about:|data:|file:)/i.test(trimmed)) {
    return trimmed;
  }
  if (/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(\/|$)/i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  return `https://${trimmed}`;
}

function formatCdpRemoteObject(arg: Record<string, unknown>): string {
  if (arg.value !== undefined) {
    return typeof arg.value === "string" ? arg.value : JSON.stringify(arg.value);
  }
  if (typeof arg.description === "string") {
    return arg.description;
  }
  if (typeof arg.unserializableValue === "string") {
    return arg.unserializableValue;
  }
  return String(arg.type ?? "unknown");
}

function buildSemanticSnapshotFromAxTree(
  nodesRaw: Array<Record<string, unknown>>,
): { text: string; nodes: EgoBrowserSnapshotNode[] } {
  const nodes: EgoBrowserSnapshotNode[] = [];
  const lines: string[] = [];
  let seq = 0;

  for (const raw of nodesRaw) {
    if (raw.ignored === true) continue;
    const roleObj = raw.role as { value?: string } | undefined;
    const nameObj = raw.name as { value?: string } | undefined;
    const valObj = raw.value as { value?: unknown } | undefined;
    const role = String(roleObj?.value ?? "").trim();
    const name = String(nameObj?.value ?? "").trim();
    const value =
      valObj?.value !== undefined && valObj.value !== null
        ? String(valObj.value)
        : undefined;
    const backendDOMNodeId =
      typeof raw.backendDOMNodeId === "number" ? raw.backendDOMNodeId : undefined;

    if (!role || role === "none" || role === "generic" || role === "InlineTextBox") {
      continue;
    }

    const interactive = INTERACTIVE_ROLES.has(role.toLowerCase());
    if (!interactive && !name && !value) {
      continue;
    }
    if (nodes.length >= 240) {
      break;
    }

    seq += 1;
    const ref = `@e${seq}`;
    const node: EgoBrowserSnapshotNode = {
      ref,
      role,
      name: name.slice(0, 160),
      ...(value !== undefined ? { value: value.slice(0, 160) } : {}),
      ...(backendDOMNodeId !== undefined ? { backendDOMNodeId } : {}),
      interactive,
    };
    nodes.push(node);

    const suffix = value ? ` value=${JSON.stringify(value.slice(0, 80))}` : "";
    const tag = interactive ? `[${ref}] ` : "";
    lines.push(`${tag}${role}${name ? ` "${name.slice(0, 120)}"` : ""}${suffix}`);
  }

  return {
    text: lines.join("\n") || "(页面暂无可提取的语义节点)",
    nodes,
  };
}

/** 启动本机 Ego Lite（或降级 Chromium）纯无头内嵌内核进程 */
async function defaultLaunchEmbeddedKernel(opts: {
  executablePath: string;
  profileDir: string;
  serverName: string;
  initialUrl: string;
  viewport: EgoBrowserViewport;
}): Promise<LaunchedEmbeddedKernel> {
  fs.mkdirSync(opts.profileDir, { recursive: true });
  const isEgo = /ego/i.test(path.basename(opts.executablePath));
  const args = [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${opts.profileDir}`,
    `--window-size=${opts.viewport.width},${opts.viewport.height}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
  ];
  if (isEgo) {
    args.push(`--ego-server-name=${opts.serverName}`);
  }
  args.push(opts.initialUrl || "about:blank");

  const child: ChildProcess = spawn(opts.executablePath, args, {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  const wsUrl = await new Promise<string>((resolve, reject) => {
    let stderrBuf = "";
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill("SIGTERM");
        reject(
          new Error(
            `Ego Lite headless kernel failed to expose CDP endpoint within 12s. Output: ${stderrBuf.slice(-400)}`,
          ),
        );
      }
    }, 12_000);

    const checkBuf = (chunk: Buffer | string) => {
      stderrBuf += chunk.toString("utf8");
      const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m?.[1] && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve(m[1]);
      }
    };

    child.stderr?.on("data", checkBuf);
    child.stdout?.on("data", checkBuf);
    child.once("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
    child.once("exit", (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(
          new Error(
            `Ego Lite kernel exited early (code=${String(code)}): ${stderrBuf.slice(-400)}`,
          ),
        );
      }
    });
  });

  return {
    wsUrl,
    serverName: opts.serverName,
    stop: async () => {
      if (child.killed || child.exitCode !== null) return;
      await new Promise<void>((resolve) => {
        const killTimer = setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            // ignore
          }
          resolve();
        }, 2_500);
        child.once("exit", () => {
          clearTimeout(killTimer);
          resolve();
        });
        try {
          child.kill("SIGTERM");
        } catch {
          clearTimeout(killTimer);
          resolve();
        }
      });
    },
  };
}

/** Ego Light 内嵌浏览器插件核心服务：统一内核生命周期、CDP Screencast、CLI 协同与 MCP 网关 */
export class EgoBrowserService {
  private readonly profileDir: string;
  private readonly cliBridge: EgoCliBridge;
  private readonly detectFn: NonNullable<EgoBrowserServiceHooks["detect"]>;
  private readonly launchKernelFn: NonNullable<
    EgoBrowserServiceHooks["launchEmbeddedKernel"]
  >;

  private mode: EgoBrowserMode = "embedded_kernel";
  private runtimeStatus: "stopped" | "starting" | "running" | "error" = "stopped";
  private lastError: string | null = null;
  private kernel: LaunchedEmbeddedKernel | null = null;
  private cdp: CdpClient | null = null;
  private tabs = new Map<string, ManagedTabRuntime>();
  private activeTabId: string | null = null;
  private viewport: EgoBrowserViewport = {
    ...VIEWPORT_PRESETS.desktop,
    preset: "desktop",
  };
  private screencastTabId: string | null = null;
  private consoleEntries: EgoBrowserConsoleEntry[] = [];
  private readonly subscribers = new Set<(event: EgoBrowserServerWsEvent) => void>();
  private launchPromise: Promise<EgoBrowserStatusResponse> | null = null;
  private cachedDetection: { value: EgoBrowserDetection; at: number } | null = null;

  constructor(
    private readonly config: { dataDir: string },
    private readonly studioPluginService: StudioPluginService,
    hooks: EgoBrowserServiceHooks = {},
  ) {
    this.profileDir = path.join(
      this.config.dataDir,
      "plugins",
      "ego-browser",
      "profiles",
      "embedded",
    );
    this.cliBridge = hooks.cliBridge ?? new EgoCliBridge();
    this.detectFn =
      hooks.detect ??
      ((opts) =>
        detectEgoBrowserInstallation({
          executablePathOverride: opts.executablePathOverride,
          cliPathOverride: opts.cliPathOverride,
        }));
    this.launchKernelFn = hooks.launchEmbeddedKernel ?? defaultLaunchEmbeddedKernel;
    this.syncDefaultsFromPluginConfig();
  }

  private getPluginConfig(): Record<string, unknown> {
    return this.studioPluginService.getPlugin(EGO_BROWSER_PLUGIN_ID)?.config ?? {};
  }

  private syncDefaultsFromPluginConfig(): void {
    const cfg = this.getPluginConfig();
    if (cfg.mode === "attach_local" || cfg.mode === "embedded_kernel") {
      this.mode = cfg.mode;
    }
    const preset = cfg.defaultViewport;
    if (preset === "desktop" || preset === "tablet" || preset === "mobile") {
      this.viewport = { ...VIEWPORT_PRESETS[preset], preset };
    }
  }

  isPluginActive(): boolean {
    return this.studioPluginService.isPluginActive(EGO_BROWSER_PLUGIN_ID);
  }

  shouldAutoMountWorkerMcp(): boolean {
    if (!this.isPluginActive()) return false;
    const cfg = this.getPluginConfig();
    return cfg.autoMountWorkerMcp !== false;
  }

  assertPluginActive(): void {
    if (!this.isPluginActive()) {
      throw new ServiceError(
        "「Ego Light 内嵌浏览器」插件未安装或已禁用，请在设置中心插件 Store 启用。",
        403,
        "PLUGIN_DISABLED",
      );
    }
  }

  detectEnvironment(forceRefresh = false): EgoBrowserDetection {
    const now = Date.now();
    if (!forceRefresh && this.cachedDetection && now - this.cachedDetection.at < 15_000) {
      return this.cachedDetection.value;
    }
    const cfg = this.getPluginConfig();
    const detected = this.detectFn({
      executablePathOverride:
        typeof cfg.executablePath === "string" ? cfg.executablePath : null,
      cliPathOverride: typeof cfg.cliPath === "string" ? cfg.cliPath : null,
    });
    this.cachedDetection = { value: detected, at: now };
    return detected;
  }

  getMcpInfo(): EgoBrowserMcpInfo {
    const active = this.isPluginActive();
    const cfg = this.getPluginConfig();
    return {
      enabled: active,
      autoMountWorkerMcp: active && cfg.autoMountWorkerMcp !== false,
      serverName: "gs-ego-browser",
      httpEndpointPath: "/api/plugins/ego-browser/mcp",
      toolCount: EGO_MCP_TOOLS.length,
      tools: EGO_MCP_TOOLS.map((t) => ({
        name: t.name,
        description: t.description,
      })),
    };
  }

  getStatus(forceDetect = false): EgoBrowserStatusResponse {
    const plugin = this.studioPluginService.getPlugin(EGO_BROWSER_PLUGIN_ID);
    const tabs: EgoBrowserTab[] = Array.from(this.tabs.values()).map((t) => ({
      id: t.targetId,
      title: t.title || t.url || "新标签页",
      url: t.url || "about:blank",
      active: t.targetId === this.activeTabId,
      loading: t.loading,
      canGoBack: t.canGoBack,
      canGoForward: t.canGoForward,
    }));

    return {
      pluginId: EGO_BROWSER_PLUGIN_ID,
      pluginInstalled: Boolean(plugin?.installed),
      pluginEnabled: Boolean(plugin?.installed && plugin?.enabled),
      mode: this.mode,
      running: this.runtimeStatus === "running" && Boolean(this.cdp?.isOpen()),
      status: this.runtimeStatus,
      error: this.lastError,
      cdpWsUrl: this.kernel?.wsUrl ?? null,
      serverName: this.kernel?.serverName ?? null,
      profileDir: this.profileDir,
      activeTabId: this.activeTabId,
      tabs,
      viewport: { ...this.viewport },
      screencastActive: Boolean(this.screencastTabId),
      connectedClients: this.subscribers.size,
      consoleCount: this.consoleEntries.length,
      detection: this.detectEnvironment(forceDetect),
      mcp: this.getMcpInfo(),
    };
  }

  setMode(mode: EgoBrowserMode): EgoBrowserStatusResponse {
    this.assertPluginActive();
    this.mode = mode;
    this.broadcastState();
    return this.getStatus();
  }

  async launch(input: EgoBrowserLaunchBody = {}): Promise<EgoBrowserStatusResponse> {
    this.assertPluginActive();
    if (input.mode) {
      this.mode = input.mode;
    }
    if (input.viewport) {
      const preset = input.viewport.preset ?? this.viewport.preset;
      const base = VIEWPORT_PRESETS[preset] ?? this.viewport;
      this.viewport = {
        width: input.viewport.width ?? base.width,
        height: input.viewport.height ?? base.height,
        deviceScaleFactor: input.viewport.deviceScaleFactor ?? base.deviceScaleFactor,
        preset,
      };
    }

    if (this.runtimeStatus === "running" && this.cdp?.isOpen()) {
      if (input.url?.trim()) {
        await this.navigate({ url: input.url.trim() });
      }
      return this.getStatus();
    }
    if (this.launchPromise) {
      return this.launchPromise;
    }

    this.launchPromise = this.launchInternal(input.url).finally(() => {
      this.launchPromise = null;
    });
    return this.launchPromise;
  }

  private async launchInternal(initialUrlRaw?: string): Promise<EgoBrowserStatusResponse> {
    const cfg = this.getPluginConfig();
    const detection = this.detectEnvironment(true);
    const exePath =
      detection.executablePath ||
      (typeof cfg.executablePath === "string" && cfg.executablePath.trim()
        ? cfg.executablePath.trim()
        : null);

    // 若调用者注入了自定义 launchEmbeddedKernel（例如测试），允许不校验本机文件
    if (!exePath && this.launchKernelFn === defaultLaunchEmbeddedKernel) {
      this.runtimeStatus = "error";
      this.lastError = detection.note;
      this.broadcastState();
      throw new ServiceError(detection.note, 503, "EGO_KERNEL_NOT_FOUND");
    }

    const defaultUrl =
      typeof cfg.defaultUrl === "string" && cfg.defaultUrl.trim()
        ? cfg.defaultUrl.trim()
        : "about:blank";
    const initialUrl = normalizeNavigateUrl(initialUrlRaw?.trim() || defaultUrl);

    this.runtimeStatus = "starting";
    this.lastError = null;
    this.broadcastState();

    try {
      const serverName = `gamestudio-${process.pid}-${crypto.randomBytes(2).toString("hex")}`;
      const launched = await this.launchKernelFn({
        executablePath: exePath ?? "ego-lite",
        profileDir: this.profileDir,
        serverName,
        initialUrl: "about:blank",
        viewport: this.viewport,
      });

      const cdp = new CdpClient(launched.wsUrl);
      await cdp.connect();

      this.kernel = launched;
      this.cdp = cdp;
      this.tabs.clear();
      this.activeTabId = null;

      cdp.on("event", (evt: CdpEventPayload) => {
        this.handleCdpEvent(evt);
      });
      cdp.on("close", () => {
        if (this.cdp === cdp) {
          this.cdp = null;
          this.screencastTabId = null;
          this.runtimeStatus = "stopped";
          this.broadcastState();
        }
      });

      await this.discoverAndAttachTargets();
      if (this.tabs.size === 0) {
        await this.createTabInternal(cdp, { url: "about:blank" });
      }

      this.runtimeStatus = "running";
      this.lastError = null;

      if (initialUrl && initialUrl !== "about:blank") {
        await this.navigateInternal(cdp, { url: initialUrl });
      }

      if (this.subscribers.size > 0) {
        await this.ensureScreencastRunning();
      }
      this.broadcastState();
      return this.getStatus();
    } catch (err) {
      this.runtimeStatus = "error";
      this.lastError = err instanceof Error ? err.message : String(err);
      await this.stop().catch(() => undefined);
      this.runtimeStatus = "error";
      this.lastError = err instanceof Error ? err.message : String(err);
      this.broadcastState();
      throw err;
    }
  }

  async stop(): Promise<EgoBrowserStatusResponse> {
    await this.stopScreencast().catch(() => undefined);
    const cdp = this.cdp;
    const kernel = this.kernel;
    this.cdp = null;
    this.kernel = null;
    this.tabs.clear();
    this.activeTabId = null;
    this.screencastTabId = null;
    this.runtimeStatus = "stopped";
    this.lastError = null;

    if (cdp) {
      await cdp.close().catch(() => undefined);
    }
    if (kernel) {
      await kernel.stop().catch(() => undefined);
    }
    this.broadcastState();
    return this.getStatus();
  }

  async close(): Promise<void> {
    this.subscribers.clear();
    await this.stop();
  }

  private async ensureRunning(): Promise<CdpClient> {
    this.assertPluginActive();
    if (!this.cdp || !this.cdp.isOpen() || this.runtimeStatus !== "running") {
      await this.launch();
    }
    if (!this.cdp || !this.cdp.isOpen()) {
      throw new ServiceError(
        "Ego Lite 内嵌内核未就绪",
        503,
        "EGO_KERNEL_UNAVAILABLE",
      );
    }
    return this.cdp;
  }

  private async discoverAndAttachTargets(): Promise<void> {
    if (!this.cdp) return;
    const res = await this.cdp.send("Target.getTargets");
    const infos = Array.isArray(res.targetInfos)
      ? (res.targetInfos as Array<Record<string, unknown>>)
      : [];
    const pageInfos = infos.filter((t) => t.type === "page");
    for (const info of pageInfos) {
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

    // 启用基础 CDP Domain 与视口规格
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
    if (id && this.tabs.has(id)) {
      return this.tabs.get(id)!;
    }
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
    await this.attachTarget(targetId, targetUrl === "about:blank" ? "新标签页" : targetUrl, targetUrl);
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

    // 同步读取标题与历史状态（兼容单页与 Mock CDP）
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
    const hist = await cdp.send(
      "Page.getNavigationHistory",
      {},
      { sessionId: tab.sessionId },
    );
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
    const hist = await cdp.send(
      "Page.getNavigationHistory",
      {},
      { sessionId: tab.sessionId },
    );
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

  async captureScreenshot(options: {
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
    const tab = this.resolveTargetTab(options.tabId);
    const res = await cdp.send(
      "Page.captureScreenshot",
      {
        format: "png",
        ...(options.fullPage ? { captureBeyondViewport: true } : {}),
      },
      { sessionId: tab.sessionId, timeoutMs: 15_000 },
    );
    const dataBase64 = String(res.data ?? "");
    let savedPath: string | null = null;
    if (options.savePath?.trim()) {
      const absPath = path.resolve(options.savePath.trim());
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, Buffer.from(dataBase64, "base64"));
      savedPath = absPath;
    }
    return {
      tabId: tab.targetId,
      format: "png",
      dataBase64,
      savedPath,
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

    const exceptionDetails = res.exceptionDetails as
      | { text?: string; exception?: { description?: string } }
      | undefined;
    const exception = exceptionDetails
      ? exceptionDetails.exception?.description ?? exceptionDetails.text ?? "Evaluation error"
      : null;
    const remote = (res.result ?? {}) as Record<string, unknown>;
    return {
      tabId: tab.targetId,
      type: String(remote.type ?? "undefined"),
      value:
        remote.value !== undefined
          ? remote.value
          : remote.description ?? null,
      exception,
    };
  }

  async sendCdp(input: EgoBrowserCdpBody): Promise<{
    tabId: string | null;
    method: string;
    result: Record<string, unknown>;
  }> {
    const cdp = await this.ensureRunning();
    const isBrowserDomain =
      input.method.startsWith("Browser.") || input.method.startsWith("Target.");
    if (isBrowserDomain && !input.tabId) {
      const result = await cdp.send(input.method, input.params);
      return { tabId: null, method: input.method, result };
    }
    const tab = this.resolveTargetTab(input.tabId);
    const result = await cdp.send(input.method, input.params, {
      sessionId: tab.sessionId,
    });
    return { tabId: tab.targetId, method: input.method, result };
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
      return { ok: true, detail: `已点击 ${target} (${Math.round(coords.x)}, ${Math.round(coords.y)})` };
    }

    if (input.action === "fill") {
      const text = input.value ?? "";
      const refNode = target.startsWith("@") ? tab.snapshotNodes.get(target) : undefined;
      if (refNode?.backendDOMNodeId) {
        await cdp.send(
          "DOM.focus",
          { backendNodeId: refNode.backendDOMNodeId },
          { sessionId: tab.sessionId },
        );
      } else {
        await cdp.send(
          "Runtime.evaluate",
          {
            expression: `(() => {
              const el = document.querySelector(${JSON.stringify(target)});
              if (!el) throw new Error("Element not found");
              el.focus();
              if ("value" in el) el.value = "";
            })()`,
            returnByValue: true,
          },
          { sessionId: tab.sessionId },
        );
      }
      await cdp.send(
        "Input.insertText",
        { text },
        { sessionId: tab.sessionId },
      );
      return { ok: true, detail: `已向 ${target} 填入 ${text.length} 个字符` };
    }

    throw new ServiceError(`不支持的交互动作: ${String(input.action)}`, 400, "INVALID_ACTION");
  }

  private async resolveElementCenter(
    cdp: CdpClient,
    tab: ManagedTabRuntime,
    target: string,
  ): Promise<{ x: number; y: number }> {
    if (target.startsWith("@")) {
      const node = tab.snapshotNodes.get(target);
      if (!node || !node.backendDOMNodeId) {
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
        throw new ServiceError(`元素 '${target}' 当前不可见或无几何包围盒`, 400, "ELEMENT_NOT_VISIBLE");
      }
      const x = (quad[0]! + quad[2]! + quad[4]! + quad[6]!) / 4;
      const y = (quad[1]! + quad[3]! + quad[5]! + quad[7]!) / 4;
      return { x, y };
    }

    const evalRes = await cdp.send(
      "Runtime.evaluate",
      {
        expression: `(() => {
          const el = document.querySelector(${JSON.stringify(target)});
          if (!el) return null;
          el.scrollIntoView({ block: "center", inline: "center" });
          const r = el.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`,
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

  async listLocalTaskSpaces(): Promise<EgoLocalTaskSpace[]> {
    this.assertPluginActive();
    const detection = this.detectEnvironment();
    if (!detection.cliPath) {
      throw new ServiceError(
        "未探测到本机 ego-browser CLI，无法列举桌面版 Ego Lite TaskSpace。",
        503,
        "EGO_CLI_NOT_FOUND",
      );
    }
    return this.cliBridge.listLocalTaskSpaces(detection.cliPath);
  }

  async openUrlInLocalDesktopEgo(url: string, spaceName?: string) {
    this.assertPluginActive();
    const detection = this.detectEnvironment();
    if (!detection.cliPath) {
      throw new ServiceError(
        "未探测到本机 ego-browser CLI，无法操作桌面版 Ego Lite。",
        503,
        "EGO_CLI_NOT_FOUND",
      );
    }
    return this.cliBridge.openUrlInLocalSpace(
      detection.cliPath,
      normalizeNavigateUrl(url),
      spaceName,
    );
  }

  async handOffLocalDesktopEgo(spaceName?: string): Promise<void> {
    this.assertPluginActive();
    const detection = this.detectEnvironment();
    if (!detection.cliPath) {
      throw new ServiceError(
        "未探测到本机 ego-browser CLI。",
        503,
        "EGO_CLI_NOT_FOUND",
      );
    }
    await this.cliBridge.handOffLocalSpace(detection.cliPath, spaceName);
  }

  /** 订阅实时画面帧与状态广播（自动按需启停 CDP Screencast，零闲置 CPU 占用） */
  subscribeClient(listener: (event: EgoBrowserServerWsEvent) => void): () => void {
    this.subscribers.add(listener);
    listener({ type: "state", status: this.getStatus() });

    if (this.runtimeStatus === "running" && this.cdp?.isOpen()) {
      void this.ensureScreencastRunning().catch(() => undefined);
    }

    return () => {
      this.subscribers.delete(listener);
      if (this.subscribers.size === 0) {
        void this.stopScreencast().catch(() => undefined);
      }
      this.broadcastState();
    };
  }

  async handleClientWsMessage(msg: EgoBrowserClientWsMessage): Promise<void> {
    this.assertPluginActive();
    if (msg.type === "ping") {
      return;
    }
    if (msg.type === "viewport") {
      await this.setViewport({
        width: msg.width,
        height: msg.height,
        deviceScaleFactor: msg.deviceScaleFactor,
        preset: msg.preset,
      });
      return;
    }
    if (!this.cdp?.isOpen() || !this.activeTabId) {
      return;
    }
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
    if (!this.cdp?.isOpen() || !this.activeTabId || this.subscribers.size === 0) {
      return;
    }
    const tab = this.tabs.get(this.activeTabId);
    if (!tab) return;
    this.screencastTabId = tab.targetId;
    await this.cdp.send(
      "Page.startScreencast",
      {
        format: "jpeg",
        quality: 78,
        maxWidth: this.viewport.width,
        maxHeight: this.viewport.height,
        everyNthFrame: 1,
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
      // 立即 ACK 避免 Chromium Screencast 背压停帧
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
      const frame = (evt.params.frame ?? {}) as {
        parentId?: string;
        url?: string;
      };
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

  /** 统一 MCP JSON-RPC 2.0 处理器（供 HTTP 端点与 ACP Worker MCP 网关共同调用） */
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
          serverInfo: {
            name: "gs-ego-browser",
            version: "1.0.0",
          },
        },
      };
    }

    if (method === "ping") {
      return { jsonrpc: "2.0", id, result: {} };
    }

    if (method === "tools/list") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          tools: EGO_MCP_TOOLS,
        },
      };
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
            content: [
              {
                type: "text",
                text: err instanceof Error ? err.message : String(err),
              },
            ],
          },
        };
      }
    }

    return {
      jsonrpc: "2.0",
      id,
      error: {
        code: -32601,
        message: `Method not found: ${method}`,
      },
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
        const tabId = typeof args.tabId === "string" ? args.tabId : undefined;
        return this.navigate({ url, tabId });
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
        return this.captureSnapshot(
          typeof args.tabId === "string" ? args.tabId : undefined,
        );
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
        return this.sendCdp({
          method: String(args.method ?? ""),
          params:
            args.params && typeof args.params === "object"
              ? (args.params as Record<string, unknown>)
              : undefined,
          tabId: typeof args.tabId === "string" ? args.tabId : undefined,
        });
      case "ego_browser_console":
        return {
          entries: this.getConsoleEntries(
            typeof args.limit === "number" ? args.limit : 50,
            Boolean(args.clear),
          ),
        };
      case "ego_browser_local_spaces":
        return {
          spaces: await this.listLocalTaskSpaces(),
        };
      default:
        throw new Error(`Unknown Ego Browser MCP tool '${toolName}'`);
    }
  }
}
