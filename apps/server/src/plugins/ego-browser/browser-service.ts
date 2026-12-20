import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  EGO_BROWSER_API_PREFIX,
  EGO_BROWSER_PLUGIN_ID,
  EGO_BROWSER_USER_SPACE_ID,
  EgoBrowserRunStepsBodySchema,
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
  type EgoBrowserRunStep,
  type EgoBrowserRunStepResult,
  type EgoBrowserRunStepsBody,
  type EgoBrowserRunStepsResponse,
  type EgoBrowserRuntimeInfo,
  type EgoBrowserServerWsEvent,
  type EgoBrowserSnapshot,
  type EgoBrowserSnapshotNode,
  type EgoBrowserSpace,
  type EgoBrowserSpaceKind,
  type EgoBrowserSpaceOwnership,
  type EgoBrowserSpaceStatus,
  type EgoBrowserStatusResponse,
  type EgoBrowserStorageExportBody,
  type EgoBrowserStorageExportResponse,
  type EgoBrowserStorageImportBody,
  type EgoBrowserStorageImportResponse,
  type EgoBrowserTab,
  type EgoBrowserViewport,
  type EgoBrowserViewportPreset,
} from "@gamestudio/protocol";
import type { SessionRole } from "../../scheduling/runtime-driver.js";
import { ServiceError } from "../../services/json-helpers.js";
import type { StudioPluginService } from "../../services/studio-plugin-service.js";
import type {
  StudioPluginMcpCallerContext,
  StudioPluginUtilityBadgeUpdate,
} from "../types.js";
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
const MAX_FINISHED_SPACES = 5;
const IDLE_STOP_TIMEOUT_MS = 30 * 60 * 1000;
const USER_SPACE_ID = EGO_BROWSER_USER_SPACE_ID;
const USER_SPACE_NAME = "我的空间";
const STORAGE_EXPORT_WARNING =
  "该文件包含登录会话 Cookie 与本地存储凭证，请妥善保管，切勿上传到公开仓库或分享给他人。";

const EGO_MCP_ALLOWED_PROMPT_ROLES = new Set<SessionRole>([
  "worker",
  "explorer",
  "integrator",
]);

const EGO_MCP_PROMPT_HINT = [
  "### 独立后台浏览器（gs-ego-browser MCP）",
  "- 你拥有独立的后台浏览空间（与用户「我的空间」完全隔离，但默认共享插件隔离 Profile 中已导入的登录态/Cookie）；请不要尝试操作或关闭用户空间。",
  "- 优先使用 `ego_browser_run_steps` 在单次调用中批量完成 goto / waitForSelector / fill / click / evaluate / snapshot / screenshot；如需多任务并行可先调用 `ego_browser_space_open`。",
  "- 遇到登录墙、验证码（CAPTCHA）、2FA 或人工确认时，请立即调用 `ego_browser_space_handoff`（说明原因）交由用户接管，切勿猜测或硬编码凭据。",
  "- 验证完毕后调用 `ego_browser_space_finish` 释放你创建的后台空间标签页。",
].join("\n");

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
  spaceId: string;
  browserContextId: string | null;
  title: string;
  url: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  snapshotNodes: Map<string, EgoBrowserSnapshotNode>;
}

interface ManagedSpaceRuntime {
  id: string;
  name: string;
  kind: EgoBrowserSpaceKind;
  ownership: EgoBrowserSpaceOwnership;
  status: EgoBrowserSpaceStatus;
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
  listener: (event: EgoBrowserServerWsEvent) => void;
  eventsOnly: boolean;
}

interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const EGO_SPACE_TARGET_PROPS = {
  spaceId: { type: "string", description: "可选：目标 AI 后台空间 ID（禁止指定用户空间 space-user）" },
  spaceName: { type: "string", description: "可选：目标 AI 后台空间名称（不存在时自动创建）" },
  tabId: { type: "string", description: "可选：目标标签页 ID" },
  pageId: { type: "string", description: "可选：tabId 别名" },
};

const EGO_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "ego_browser_status",
    description:
      "查询插件自有独立浏览器实例状态、当前空间列表、视口与隔离内核信息。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "ego_browser_space_list",
    description:
      "列出所有浏览空间（包含我的空间与 AI 后台空间）、所有权、接管状态及标签页。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "ego_browser_space_open",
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
    name: "ego_browser_space_handoff",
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
    name: "ego_browser_space_finish",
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
    name: "ego_browser_run_steps",
    description:
      "在单次 MCP 往返内按顺序执行一组声明式浏览器步骤（goto / waitForSelector / click / fill / pressKey / evaluate / snapshot / screenshot），零宿主文件系统或 Node 执行。",
    inputSchema: {
      type: "object",
      properties: {
        ...EGO_SPACE_TARGET_PROPS,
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
    name: "ego_browser_navigate",
    description:
      "在 AI 后台浏览空间中导航至目标 URL（默认自动创建/复用调用方专属后台空间，绝不影响用户空间）。",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "目标 URL（支持 http/https/about:blank）" },
        ...EGO_SPACE_TARGET_PROPS,
      },
      required: ["url"],
    },
  },
  {
    name: "ego_browser_tabs",
    description: "管理 AI 后台空间内的标签页：list / create / activate / close（严禁关闭用户空间标签页）。",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "create", "activate", "close"] },
        url: { type: "string", description: "action=create 时的初始 URL" },
        ...EGO_SPACE_TARGET_PROPS,
      },
      required: ["action"],
    },
  },
  {
    name: "ego_browser_snapshot",
    description: "抓取 AI 后台空间页面的无障碍语义 DOM 快照，返回带 @ref 的可交互节点。",
    inputSchema: {
      type: "object",
      properties: {
        ...EGO_SPACE_TARGET_PROPS,
      },
    },
  },
  {
    name: "ego_browser_click",
    description: "在 AI 后台空间通过 @ref（例如 @e1）、role=/text=/href= 或 CSS 选择器点击页面元素。",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "@ref、语义定位器或 CSS 选择器" },
        ...EGO_SPACE_TARGET_PROPS,
      },
      required: ["target"],
    },
  },
  {
    name: "ego_browser_fill",
    description: "在 AI 后台空间聚焦并向目标输入框（@ref、语义定位器或 CSS 选择器）填入文本。",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "@ref、语义定位器或 CSS 选择器" },
        value: { type: "string", description: "输入文本" },
        ...EGO_SPACE_TARGET_PROPS,
      },
      required: ["target", "value"],
    },
  },
  {
    name: "ego_browser_press_key",
    description: "向 AI 后台空间页面发送键盘按键（例如 Enter、Escape、Tab、Space）。",
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string", description: "按键名" },
        ...EGO_SPACE_TARGET_PROPS,
      },
      required: ["key"],
    },
  },
  {
    name: "ego_browser_screenshot",
    description: "对 AI 后台空间页面执行 PNG 截图并返回保存路径（插件隔离目录）。",
    inputSchema: {
      type: "object",
      properties: {
        ...EGO_SPACE_TARGET_PROPS,
        fullPage: { type: "boolean", description: "是否整页截图" },
      },
    },
  },
  {
    name: "ego_browser_evaluate",
    description: "在 AI 后台空间页面上下文执行 JS 表达式并返回序列化结果。",
    inputSchema: {
      type: "object",
      properties: {
        expression: { type: "string", description: "JavaScript 表达式" },
        ...EGO_SPACE_TARGET_PROPS,
      },
      required: ["expression"],
    },
  },
  {
    name: "ego_browser_cdp",
    description: "向 AI 后台空间页面会话发送受控 Chrome DevTools Protocol 指令（禁止清空全库、导出 Cookie 或越权操控 Target/Screencast）。",
    inputSchema: {
      type: "object",
      properties: {
        method: { type: "string", description: "CDP 方法名" },
        params: { type: "object", description: "可选参数" },
        ...EGO_SPACE_TARGET_PROPS,
      },
      required: ["method"],
    },
  },
  {
    name: "ego_browser_console",
    description: "读取指定 AI 后台空间最近捕获的页面控制台日志（log / warn / error / exception）。",
    inputSchema: {
      type: "object",
      properties: {
        ...EGO_SPACE_TARGET_PROPS,
        limit: { type: "number", description: "返回条数上限" },
        clear: { type: "boolean", description: "读取后是否清空该空间日志" },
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
  private spaces = new Map<string, ManagedSpaceRuntime>();
  private watchedSpaceId: string = USER_SPACE_ID;
  private preservedModeSwitchSpace: {
    space: ManagedSpaceRuntime;
    resumeUrl?: string;
  } | null = null;
  private activeTabId: string | null = null;
  private viewport: EgoBrowserViewport = {
    ...VIEWPORT_PRESETS.desktop,
    preset: "desktop",
  };
  private screencastTabId: string | null = null;
  private consoleEntries: EgoBrowserConsoleEntry[] = [];
  private subscriptions = new Set<ClientSubscription>();
  private badgeEmitter: ((badge: StudioPluginUtilityBadgeUpdate) => void) | null = null;
  private lastEmittedBadgeCount = -1;
  private launchingPromise: Promise<EgoBrowserStatusResponse> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    pluginDataDir: string,
    private readonly studioPluginService: StudioPluginService,
    hooks: EgoBrowserPluginHooks = {},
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
    if (!EGO_MCP_ALLOWED_PROMPT_ROLES.has(role)) return null;
    return EGO_MCP_PROMPT_HINT;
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

  private serializeSpace(space: ManagedSpaceRuntime): EgoBrowserSpace {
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

  listSpaces(): EgoBrowserSpace[] {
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
    const activeWatchedTab = this.syncWatchedActiveTab();
    const watchedSpace = this.spaces.get(this.watchedSpaceId) ?? this.ensureUserSpace();
    const tabs: EgoBrowserTab[] = this.getTabsInSpace(watchedSpace.id).map((t) => ({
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
      activeTabId: activeWatchedTab?.targetId ?? null,
      tabs,
      spaces,
      watchedSpaceId: watchedSpace.id,
      pendingHandoffCount,
      viewport: this.viewport,
      screencastActive: Boolean(this.screencastTabId),
      connectedClients: this.subscriptions.size,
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
    if (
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
    this.cdp = null;
    this.browserProcess = null;
    this.tabs.clear();
    this.spaces.clear();
    this.ensureUserSpace();
    this.watchedSpaceId = USER_SPACE_ID;
    this.activeTabId = null;
    this.screencastTabId = null;
    this.launchMode = "headless";
    if (this.runtimeStatus === "running") {
      this.runtimeStatus = "stopped";
    }
    if (oldCdp) {
      void oldCdp.close().catch(() => undefined);
    }
    this.emitBadgeUpdate();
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
      this.spaces.clear();
      this.ensureUserSpace();
      this.watchedSpaceId = USER_SPACE_ID;
      this.activeTabId = null;

      await this.discoverAndAttachTargets();
      if (this.getTabsInSpace(USER_SPACE_ID).length === 0) {
        await this.createTabInSpace(cdp, USER_SPACE_ID, {
          url: initialUrl,
          switchWatched: false,
        });
      } else if (initialUrl !== "about:blank") {
        await this.navigateInternal(cdp, { url: initialUrl, spaceId: USER_SPACE_ID });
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
        await this.createTabInSpace(cdp, preserved.space.id, {
          url: preserved.resumeUrl || "about:blank",
          switchWatched: false,
        });
        this.watchedSpaceId = preserved.space.id;
      }

      this.syncWatchedActiveTab();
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

  async stop(options?: { preserveModeSwitch?: boolean }): Promise<EgoBrowserStatusResponse> {
    this.intentionalStop = true;
    this.clearIdleTimer();
    await this.stopScreencast().catch(() => undefined);
    const cdp = this.cdp;
    const proc = this.browserProcess;
    this.cdp = null;
    this.browserProcess = null;
    this.tabs.clear();
    if (!options?.preserveModeSwitch) {
      this.preservedModeSwitchSpace = null;
    }
    this.spaces.clear();
    this.ensureUserSpace();
    this.watchedSpaceId = USER_SPACE_ID;
    this.activeTabId = null;
    this.screencastTabId = null;
    this.launchMode = "headless";
    this.runtimeStatus = "stopped";
    this.lastError = null;

    if (cdp) await cdp.close().catch(() => undefined);
    if (proc) await proc.stop().catch(() => undefined);

    this.emitBadgeUpdate();
    this.broadcastState();
    return this.getStatus();
  }

  async close(): Promise<void> {
    this.intentionalStop = true;
    this.clearIdleTimer();
    this.runtimeManager.cancelProvision();
    await this.stop();
    this.subscriptions.clear();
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
    this.ensureUserSpace();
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
        USER_SPACE_ID,
        null,
      );
    }
    this.syncWatchedActiveTab();
  }

  private async attachTarget(
    targetId: string,
    title = "新标签页",
    url = "about:blank",
    spaceId = USER_SPACE_ID,
    browserContextId: string | null = null,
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
      spaceId,
      browserContextId,
      title,
      url,
      loading: false,
      canGoBack: false,
      canGoForward: false,
      snapshotNodes: new Map(),
    };
    this.tabs.set(targetId, tab);
    const space = this.spaces.get(spaceId);
    if (space && !space.activeTabId) {
      space.activeTabId = targetId;
    }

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

  private resolveTargetTab(tabId?: string, spaceId?: string): ManagedTabRuntime {
    if (tabId) {
      const explicit = this.tabs.get(tabId);
      if (!explicit) {
        throw new ServiceError(`未找到标签页 '${tabId}'`, 404, "EGO_TAB_NOT_FOUND");
      }
      if (spaceId && explicit.spaceId !== spaceId) {
        throw new ServiceError(
          `标签页 '${tabId}' 不属于空间 '${spaceId}'`,
          403,
          "EGO_TAB_SPACE_MISMATCH",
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
      throw new ServiceError("当前没有可用标签页", 404, "EGO_TAB_NOT_FOUND");
    }
    targetSpace.activeTabId = active.targetId;
    if (targetSpace.id === this.watchedSpaceId) {
      this.activeTabId = active.targetId;
    }
    return active;
  }

  private async createTabInSpace(
    cdp: CdpClient,
    spaceId: string,
    opts: { url?: string; switchWatched?: boolean } = {},
  ): Promise<ManagedTabRuntime> {
    const space = this.resolveSpaceOrThrow(spaceId);
    const targetUrl = normalizeNavigateUrl(opts.url?.trim() || "about:blank");
    const createParams: Record<string, unknown> = { url: targetUrl };
    if (space.kind === "agent" && !opts.switchWatched) {
      createParams.background = true;
    }
    if (space.isolated && space.browserContextId) {
      createParams.browserContextId = space.browserContextId;
    }
    const created = await cdp.send("Target.createTarget", createParams);
    const targetId = String(created.targetId ?? "");
    if (!targetId) {
      throw new ServiceError("创建新标签页失败", 500, "EGO_CREATE_TAB_FAILED");
    }
    const tab = await this.attachTarget(
      targetId,
      targetUrl === "about:blank" ? "新标签页" : targetUrl,
      targetUrl,
      space.id,
      space.browserContextId,
    );
    space.activeTabId = targetId;
    space.updatedAt = Date.now();
    if (opts.switchWatched) {
      this.watchedSpaceId = space.id;
    }
    if (space.id === this.watchedSpaceId) {
      this.activeTabId = targetId;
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
  ): Promise<{ space: EgoBrowserSpace; tabId: string; status: EgoBrowserStatusResponse }> {
    const cdp = await this.ensureRunning();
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
        tab = await this.createTabInSpace(cdp, space.id, {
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
          await this.navigateInternal(cdp, {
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
        const ctxRes = await cdp.send("Target.createBrowserContext", {
          disposeOnDetach: true,
        });
        browserContextId =
          typeof ctxRes.browserContextId === "string" && ctxRes.browserContextId
            ? ctxRes.browserContextId
            : null;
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
      // 背景标签页不调用 Target.activateTarget，绝不修改 watchedSpaceId 或用户 screencast
      tab = await this.createTabInSpace(cdp, id, {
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

  async watchSpace(spaceId: string): Promise<EgoBrowserStatusResponse> {
    this.assertPluginActive();
    const space = this.resolveSpaceOrThrow(spaceId);
    if (space.status === "finished") {
      throw new ServiceError("该 AI 浏览空间已结束，无法切换观摩。", 409, "SPACE_FINISHED");
    }
    this.watchedSpaceId = space.id;
    this.syncWatchedActiveTab();
    if (this.hasScreencastSubscribers()) {
      await this.restartScreencastForWatchedTab().catch(() => undefined);
    }
    this.broadcastState();
    return this.getStatus();
  }

  async handOffSpace(
    spaceId: string,
    reason: string,
  ): Promise<{ space: EgoBrowserSpace; status: EgoBrowserStatusResponse }> {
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

  async takeOverSpace(spaceId: string): Promise<EgoBrowserStatusResponse> {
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
    if (this.hasScreencastSubscribers()) {
      await this.restartScreencastForWatchedTab().catch(() => undefined);
    }
    this.emitBadgeUpdate();
    this.broadcastState();
    return this.getStatus();
  }

  async handBackSpace(spaceId: string): Promise<EgoBrowserStatusResponse> {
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
    this.emitBadgeUpdate();
    this.broadcastState();
    return this.getStatus();
  }

  async finishAgentSpace(
    spaceId: string,
  ): Promise<{ finished: true; spaceId: string; closedTabs: number; status: EgoBrowserStatusResponse }> {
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
      if (this.screencastTabId === tab.targetId) {
        await this.stopScreencast().catch(() => undefined);
      }
      if (this.cdp?.isOpen()) {
        await this.cdp
          .send("Target.closeTarget", { targetId: tab.targetId })
          .catch(() => undefined);
      }
      this.tabs.delete(tab.targetId);
      closedTabs += 1;
    }
    if (space.isolated && space.browserContextId && this.cdp?.isOpen()) {
      await this.cdp
        .send("Target.disposeBrowserContext", {
          browserContextId: space.browserContextId,
        })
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
    input: EgoBrowserCreateTabBody = {},
    options?: { actor?: "user" | "agent" },
  ): Promise<EgoBrowserStatusResponse> {
    const cdp = await this.ensureRunning();
    const space = this.resolveSpaceOrThrow(input.spaceId);
    if (options?.actor === "agent") {
      this.assertSpaceWritableByAgent(space);
    } else {
      this.assertSpaceWritableByUser(space);
    }
    await this.createTabInSpace(cdp, space.id, {
      url: input.url,
      switchWatched: false,
    });
    this.broadcastState();
    return this.getStatus();
  }

  async activateTab(
    tabId: string,
    options?: { actor?: "user" | "agent"; spaceId?: string },
  ): Promise<EgoBrowserStatusResponse> {
    const cdp = await this.ensureRunning();
    const tab = this.tabs.get(tabId);
    if (!tab) {
      throw new ServiceError(`未找到标签页 '${tabId}'`, 404, "EGO_TAB_NOT_FOUND");
    }
    const space = this.resolveSpaceOrThrow(options?.spaceId ?? tab.spaceId);
    if (tab.spaceId !== space.id) {
      throw new ServiceError(
        `标签页 '${tabId}' 不属于空间 '${space.id}'`,
        403,
        "EGO_TAB_SPACE_MISMATCH",
      );
    }
    if (options?.actor === "agent") {
      this.assertSpaceWritableByAgent(space);
    }
    space.activeTabId = tabId;
    space.updatedAt = Date.now();
    await this.refreshTabHistory(tab).catch(() => undefined);
    // 仅用户操作当前观摩空间时才激活底层 target 与重切 screencast，AI 后台绝不抢占
    if (options?.actor !== "agent" && space.id === this.watchedSpaceId) {
      this.activeTabId = tabId;
      await cdp.send("Target.activateTarget", { targetId: tabId }).catch(() => undefined);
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
  ): Promise<EgoBrowserStatusResponse> {
    const cdp = await this.ensureRunning();
    const tab = this.tabs.get(tabId);
    if (!tab) {
      throw new ServiceError(`未找到标签页 '${tabId}'`, 404, "EGO_TAB_NOT_FOUND");
    }
    const space = this.resolveSpaceOrThrow(tab.spaceId);
    if (options?.actor === "agent") {
      this.assertSpaceWritableByAgent(space);
    } else {
      this.assertSpaceWritableByUser(space);
    }
    if (this.screencastTabId === tabId) {
      await this.stopScreencast().catch(() => undefined);
    }
    await cdp.send("Target.closeTarget", { targetId: tabId }).catch(() => undefined);
    this.tabs.delete(tabId);
    const remaining = this.getTabsInSpace(space.id);
    if (remaining.length === 0 && space.id === USER_SPACE_ID) {
      await this.createTabInSpace(cdp, USER_SPACE_ID, {
        url: "about:blank",
        switchWatched: false,
      });
    } else {
      space.activeTabId = remaining[0]?.targetId ?? null;
      space.updatedAt = Date.now();
      if (space.id === this.watchedSpaceId) {
        this.activeTabId = space.activeTabId;
        if (this.hasScreencastSubscribers()) {
          await this.restartScreencastForWatchedTab();
        }
      }
    }
    this.broadcastState();
    return this.getStatus();
  }

  async navigate(
    input: EgoBrowserNavigateBody,
    options?: { actor?: "user" | "agent" },
  ): Promise<EgoBrowserStatusResponse> {
    const cdp = await this.ensureRunning();
    const space = this.resolveSpaceOrThrow(input.spaceId);
    if (options?.actor === "agent") {
      this.assertSpaceWritableByAgent(space);
    } else {
      this.assertSpaceWritableByUser(space);
    }
    return this.navigateInternal(cdp, { ...input, spaceId: space.id });
  }

  private async navigateInternal(
    cdp: CdpClient,
    input: EgoBrowserNavigateBody,
  ): Promise<EgoBrowserStatusResponse> {
    const tab = this.resolveTargetTab(input.tabId, input.spaceId);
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

  async reload(tabId?: string, spaceId?: string): Promise<EgoBrowserStatusResponse> {
    const cdp = await this.ensureRunning();
    const tab = this.resolveTargetTab(tabId, spaceId);
    this.assertSpaceWritableByUser(this.resolveSpaceOrThrow(tab.spaceId));
    tab.loading = true;
    this.broadcastState();
    await cdp.send("Page.reload", {}, { sessionId: tab.sessionId });
    tab.loading = false;
    this.broadcastState();
    return this.getStatus();
  }

  async goBack(tabId?: string, spaceId?: string): Promise<EgoBrowserStatusResponse> {
    const cdp = await this.ensureRunning();
    const tab = this.resolveTargetTab(tabId, spaceId);
    this.assertSpaceWritableByUser(this.resolveSpaceOrThrow(tab.spaceId));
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

  async goForward(tabId?: string, spaceId?: string): Promise<EgoBrowserStatusResponse> {
    const cdp = await this.ensureRunning();
    const tab = this.resolveTargetTab(tabId, spaceId);
    this.assertSpaceWritableByUser(this.resolveSpaceOrThrow(tab.spaceId));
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
    spaceId?: string;
  }): Promise<EgoBrowserStatusResponse> {
    const cdp = await this.ensureRunning();
    this.viewport = {
      width: Math.max(320, Math.min(2560, Math.round(opts.width))),
      height: Math.max(240, Math.min(1600, Math.round(opts.height))),
      deviceScaleFactor: opts.deviceScaleFactor ?? this.viewport.deviceScaleFactor,
      preset: opts.preset ?? this.viewport.preset,
    };
    const tab = this.resolveTargetTab(opts.tabId, opts.spaceId);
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
  ): Promise<EgoBrowserSnapshot> {
    const cdp = await this.ensureRunning();
    const tab = this.resolveTargetTab(tabId, opts?.spaceId);
    const axRes = await cdp.send(
      "Accessibility.getFullAXTree",
      { depth: 6 },
      { sessionId: tab.sessionId, timeoutMs: 10_000 },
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
    const cdp = await this.ensureRunning();
    const tab = this.resolveTargetTab(opts.tabId, opts.spaceId);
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
    input: EgoBrowserEvaluateBody,
    options?: { actor?: "user" | "agent" },
  ): Promise<{
    tabId: string;
    type: string;
    value: unknown;
    exception: string | null;
  }> {
    const cdp = await this.ensureRunning();
    const tab = this.resolveTargetTab(input.tabId, input.spaceId);
    if (options?.actor === "agent") {
      this.assertSpaceWritableByAgent(this.resolveSpaceOrThrow(tab.spaceId));
    }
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
    const cdp = await this.ensureRunning();
    const isBrowserLevel =
      input.method.startsWith("Browser.") || input.method.startsWith("Target.");
    const tab = isBrowserLevel
      ? null
      : this.resolveTargetTab(input.tabId, input.spaceId);
    if (options?.fromMcp && tab) {
      this.assertSpaceWritableByAgent(this.resolveSpaceOrThrow(tab.spaceId));
    }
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
    const tab = this.resolveTargetTab(undefined, USER_SPACE_ID);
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
      if (openTab.browserContextId !== null) continue;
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
    const tab = this.resolveTargetTab(undefined, USER_SPACE_ID);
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
        (t) => t.browserContextId === null && tryParseHttpOrigin(t.url) === origin,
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

  async interact(
    input: EgoBrowserInteractBody,
    options?: { actor?: "user" | "agent" },
  ): Promise<{ ok: true; detail: string }> {
    const cdp = await this.ensureRunning();
    const tab = this.resolveTargetTab(input.tabId, input.spaceId);
    const space = this.resolveSpaceOrThrow(tab.spaceId);
    if (options?.actor === "agent") {
      this.assertSpaceWritableByAgent(space);
    } else {
      this.assertSpaceWritableByUser(space);
    }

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

  getConsoleEntries(
    limit = 100,
    clear = false,
    spaceId?: string,
  ): EgoBrowserConsoleEntry[] {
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
    listener: (event: EgoBrowserServerWsEvent) => void,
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

    if (!sub.eventsOnly && this.runtimeStatus === "running" && this.cdp?.isOpen()) {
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

  async handleClientWsMessage(msg: EgoBrowserClientWsMessage): Promise<void> {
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
    if (!this.cdp?.isOpen()) return;
    const tab = this.syncWatchedActiveTab();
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
    if (!this.cdp?.isOpen() || !this.hasScreencastSubscribers()) return;
    const watchedTab = this.syncWatchedActiveTab();
    if (!watchedTab) return;
    if (this.screencastTabId === watchedTab.targetId) return;
    await this.restartScreencastForWatchedTab();
  }

  private async restartScreencastForWatchedTab(): Promise<void> {
    await this.stopScreencast().catch(() => undefined);
    if (!this.cdp?.isOpen() || !this.hasScreencastSubscribers()) return;
    const tab = this.syncWatchedActiveTab();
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
        throw new ServiceError(`未找到标签页 '${requestedTabId}'`, 404, "EGO_TAB_NOT_FOUND");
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
          "EGO_TAB_SPACE_MISMATCH",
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
      throw new ServiceError("当前没有可用的 AI 后台浏览空间，请先调用 ego_browser_space_open。", 404, "SPACE_NOT_FOUND");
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
    cdp: CdpClient,
    tab: ManagedTabRuntime,
    selector: string,
    timeoutMs = 5_000,
  ): Promise<{ x: number; y: number }> {
    const locator = parseEgoLocator(selector);
    if (locator.kind === "ref") {
      return this.resolveElementCenter(cdp, tab, selector);
    }
    const deadline = Date.now() + Math.max(100, Math.min(15_000, timeoutMs));
    const expr = buildLocatorResolveExpression(locator, "center");
    while (true) {
      const evalRes = await cdp.send(
        "Runtime.evaluate",
        { expression: expr, returnByValue: true },
        { sessionId: tab.sessionId, timeoutMs: 4_000 },
      );
      const val = (evalRes.result as { value?: { x: number; y: number } | null } | undefined)
        ?.value;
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
    rawInput: EgoBrowserRunStepsBody,
    caller?: StudioPluginMcpCallerContext,
    options: { actor?: "user" | "agent" } = { actor: "agent" },
  ): Promise<EgoBrowserRunStepsResponse> {
    const parsed = EgoBrowserRunStepsBodySchema.parse(rawInput);
    const actor = options.actor ?? "agent";
    const cdp = await this.ensureRunning();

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
    const stepsResults: EgoBrowserRunStepResult[] = [];
    let stoppedEarly = false;

    for (let i = 0; i < parsed.steps.length; i += 1) {
      const step: EgoBrowserRunStep = parsed.steps[i]!;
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
              cdp,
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
          serverInfo: { name: "gs-ego-browser", version: "2.2.0" },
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
      case "ego_browser_status":
        return this.getStatus();
      case "ego_browser_space_list":
        return {
          spaces: this.listSpaces(),
          watchedSpaceId: this.watchedSpaceId,
          pendingHandoffCount: this.getPendingHandoffCount(),
        };
      case "ego_browser_space_open": {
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
      case "ego_browser_space_handoff": {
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
      case "ego_browser_space_finish": {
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
      case "ego_browser_run_steps": {
        return this.runSteps(args as unknown as EgoBrowserRunStepsBody, caller, {
          actor: "agent",
        });
      }
      case "ego_browser_navigate": {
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
      case "ego_browser_tabs": {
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
      case "ego_browser_snapshot": {
        const resolved = await this.resolveAgentSpaceForMcp(targetArgs, caller, {
          requireWritable: false,
          autoCreate: true,
        });
        const snap = await this.captureSnapshot(resolved.tabId, {
          spaceId: resolved.space.id,
        });
        return { spaceId: resolved.space.id, ...snap };
      }
      case "ego_browser_click": {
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
      case "ego_browser_fill": {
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
      case "ego_browser_press_key": {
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
      case "ego_browser_screenshot": {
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
      case "ego_browser_evaluate": {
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
      case "ego_browser_cdp": {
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
      case "ego_browser_console": {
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
        throw new Error(`Unknown Ego Browser MCP tool '${toolName}'`);
    }
  }
}
