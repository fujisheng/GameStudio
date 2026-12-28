import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  BUILTIN_BROWSER_PLUGIN_ID,
  BUILTIN_BROWSER_USER_SPACE_ID,
  BuiltinBrowserAgentRpcRequestSchema,
  type BuiltinBrowserCdpBody,
  type BuiltinBrowserCliInfo,
  type BuiltinBrowserClientWsMessage,
  type BuiltinBrowserConsoleEntry,
  type BuiltinBrowserCreateTabBody,
  type BuiltinBrowserElectronBridgeRegisterBody,
  type BuiltinBrowserEvaluateBody,
  type BuiltinBrowserInteractBody,
  type BuiltinBrowserLaunchBody,
  type BuiltinBrowserLaunchMode,
  type BuiltinBrowserMirrorSource,
  type BuiltinBrowserNavigateBody,
  type BuiltinBrowserOriginLocalStorage,
  type BuiltinBrowserProvisionBody,
  type BuiltinBrowserRunStep,
  type BuiltinBrowserRunStepResult,
  type BuiltinBrowserRunStepsBody,
  type BuiltinBrowserRunStepsResponse,
  BuiltinBrowserRunStepsBodySchema,
  type BuiltinBrowserRuntimeInfo,
  type BuiltinBrowserServerWsEvent,
  type BuiltinBrowserSnapshot,
  type BuiltinBrowserSnapshotNode,
  type BuiltinBrowserSpace,
  type BuiltinBrowserSpaceKind,
  type BuiltinBrowserSpaceOwnership,
  type BuiltinBrowserSpaceStatus,
  type BuiltinBrowserSpaceSummary,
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
  StudioPluginAgentCallerContext,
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
  assertAgentCdpMethodAllowed,
  buildLocatorResolveExpression,
  buildSelectOptionExpression,
  buildSemanticSnapshotFromAxTree,
  buildWaitForSelectorStateExpression,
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

const BROWSER_AGENT_CLI_ALLOWED_ROLES = new Set<SessionRole>([
  "worker",
  "integrator",
]);

const BROWSER_CLI_PROMPT_HINT = [
  "### 内置浏览器 CLI（gs-browser）",
  "- 需要操作网页时，请通过 shell 执行 `gs-browser run <<'EOF' ... EOF`（或 `gs-browser run -e '...'`），先运行 `gs-browser skill` 查看精简 API 手册。",
  "- 你拥有独立的后台浏览空间（默认与用户「我的空间」隔离，严禁操作或关闭 `space-user`、导出 Cookie 或访问密码库）。",
  "- 遇登录墙、验证码（CAPTCHA）、2FA 或人工确认时，立即调用 `await space.handOff(\"原因\")` 交由用户接管，再用 `await space.waitForControl()` 等待交回，切勿硬编码或猜测凭据。",
  "- 验证完毕后调用 `await space.finish()` 释放后台空间标签页。",
].join("\n");

const AGENT_FORBIDDEN_OPS = new Set([
  "storage.export",
  "storage.import",
  "profile.reset",
  "runtime.remove",
  "runtime.provision",
  "loginWindow.open",
  "loginWindow.close",
  "stop",
  "launch",
]);

export interface BrowserDialogInfo {
  type: string;
  message: string;
  defaultPrompt?: string;
  url?: string;
}

export interface BrowserDownloadInfo {
  tabId: string | null;
  url: string;
  suggestedFilename: string;
  savePath: string | null;
  state: "started" | "completed" | "canceled" | "failed";
}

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
  label: string;
  openerLabel: string | null;
  spaceId: string;
  browserContextId: string | null;
  title: string;
  url: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  pendingDialog: BrowserDialogInfo | null;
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
  nextPageSeq: number;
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
  private controlWaiters = new Map<string, Set<(outcome: "agent" | "finished") => void>>();
  private popupWaiters = new Map<
    string,
    Set<{ resolve: (tab: ManagedTabRuntime) => void; reject: (err: Error) => void }>
  >();
  private dialogWaiters = new Map<
    string,
    Set<{ resolve: (dialog: BrowserDialogInfo) => void; reject: (err: Error) => void }>
  >();
  private downloadWaiters = new Map<
    string,
    Set<{ resolve: (download: BrowserDownloadInfo) => void; reject: (err: Error) => void }>
  >();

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
      onDialogOpened: (dialog) => {
        const tab = this.tabs.get(dialog.tabId);
        const info: BrowserDialogInfo = {
          type: dialog.type,
          message: dialog.message,
          ...(dialog.defaultPrompt !== undefined ? { defaultPrompt: dialog.defaultPrompt } : {}),
          ...(dialog.url !== undefined ? { url: dialog.url } : {}),
        };
        if (tab) {
          tab.pendingDialog = info;
        }
        const waiters = this.dialogWaiters.get(dialog.tabId);
        if (waiters) {
          this.dialogWaiters.delete(dialog.tabId);
          for (const entry of waiters) entry.resolve(info);
        }
      },
      onDialogClosed: ({ tabId }) => {
        const tab = this.tabs.get(tabId);
        if (tab) tab.pendingDialog = null;
      },
      onPopupCreated: ({ openerTabId, tab: engineTab, activate }) => {
        const openerTab = this.tabs.get(openerTabId);
        const created = this.registerTabRuntime(engineTab, openerTab?.label ?? null);
        if (activate && engineTab.spaceId === USER_SPACE_ID) {
          const space = this.spaces.get(USER_SPACE_ID);
          if (space) {
            space.activeTabId = created.targetId;
            space.updatedAt = Date.now();
          }
          if (this.watchedSpaceId === USER_SPACE_ID) {
            this.activeTabId = created.targetId;
            void this.syncWatchedTargetToAdapter().catch(() => undefined);
          }
        }
        const waiters = this.popupWaiters.get(openerTabId);
        if (waiters) {
          this.popupWaiters.delete(openerTabId);
          for (const entry of waiters) entry.resolve(created);
        }
        this.broadcastState();
      },
      onDownload: (download) => {
        if (!download.tabId) {
          for (const waiters of this.downloadWaiters.values()) {
            for (const entry of waiters) entry.resolve(download);
          }
          this.downloadWaiters.clear();
          return;
        }
        const keys = [download.tabId, "*"];
        for (const k of keys) {
          const waiters = this.downloadWaiters.get(k);
          if (!waiters) continue;
          this.downloadWaiters.delete(k);
          for (const entry of waiters) entry.resolve(download);
        }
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
              nextPageSeq: 1,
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
      await this.syncWatchedTargetToAdapter();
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

  private registerTabRuntime(
    state: EngineTabState,
    openerLabel: string | null = null,
  ): ManagedTabRuntime {
    const existing = this.tabs.get(state.id);
    if (existing) {
      return existing;
    }
    const space = this.spaces.get(state.spaceId);
    const label = space ? `p${space.nextPageSeq++}` : `p${this.tabs.size + 1}`;
    const tab: ManagedTabRuntime = {
      targetId: state.id,
      label,
      openerLabel,
      spaceId: state.spaceId,
      browserContextId: state.browserContextId,
      title: state.title,
      url: state.url,
      loading: state.loading,
      canGoBack: state.canGoBack,
      canGoForward: state.canGoForward,
      pendingDialog: null,
      snapshotNodes: new Map(),
    };
    this.tabs.set(state.id, tab);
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

  getCliPromptHint(role: SessionRole): string | null {
    if (!this.shouldAutoInjectWorkerCli()) return null;
    if (!BROWSER_AGENT_CLI_ALLOWED_ROLES.has(role)) return null;
    return BROWSER_CLI_PROMPT_HINT;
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
      nextPageSeq: 1,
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
        label: t.label,
        openerLabel: t.openerLabel,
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

  shouldAutoInjectWorkerCli(): boolean {
    if (!this.isPluginActive()) return false;
    return this.getPluginConfig().autoInjectWorkerCli !== false;
  }

  shouldShareUserSessionByDefault(): boolean {
    return this.getPluginConfig().shareUserSessionByDefault !== false;
  }

  getSpacesSummary(): BuiltinBrowserSpaceSummary[] {
    return this.listSpaces().map((space) => ({
      id: space.id,
      name: space.name,
      kind: space.kind,
      status: space.status,
      ownership: space.ownership,
      isolated: space.isolated,
      pages: space.tabs.map((t) => ({
        label: t.label ?? t.id,
        tabId: t.id,
        title: t.title,
        url: t.url,
        active: t.active,
        ...(t.openerLabel ? { openerLabel: t.openerLabel } : {}),
      })),
    }));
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

  getCliInfo(): BuiltinBrowserCliInfo {
    return {
      enabled: this.isPluginActive(),
      autoInjectWorkerCli: this.shouldAutoInjectWorkerCli(),
      commandName: "gs-browser",
      agentEndpointPath: "/agent/browser/rpc",
      shareUserSessionByDefault: this.shouldShareUserSessionByDefault(),
    };
  }

  getStatus(): BuiltinBrowserStatusResponse {
    this.syncViewportFromConfig();
    const rec = this.studioPluginService.getPlugin(BUILTIN_BROWSER_PLUGIN_ID);
    const activeWatchedTab = this.syncWatchedActiveTab();
    const watchedSpace = this.spaces.get(this.watchedSpaceId) ?? this.ensureUserSpace();
    const tabs: BuiltinBrowserTab[] = this.getTabsInSpace(watchedSpace.id).map((t) => ({
      id: t.targetId,
      label: t.label,
      openerLabel: t.openerLabel,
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
      cli: this.getCliInfo(),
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

  private clearEventWaiters(reason: string): void {
    const err = new ServiceError(reason, 503, "BROWSER_STOPPED");
    for (const waiters of this.popupWaiters.values()) {
      for (const entry of waiters) {
        if (typeof entry === "object" && entry !== null && typeof entry.reject === "function") {
          entry.reject(err);
        }
      }
    }
    this.popupWaiters.clear();
    for (const waiters of this.dialogWaiters.values()) {
      for (const entry of waiters) {
        if (typeof entry === "object" && entry !== null && typeof entry.reject === "function") {
          entry.reject(err);
        }
      }
    }
    this.dialogWaiters.clear();
    for (const waiters of this.downloadWaiters.values()) {
      for (const entry of waiters) {
        if (typeof entry === "object" && entry !== null && typeof entry.reject === "function") {
          entry.reject(err);
        }
      }
    }
    this.downloadWaiters.clear();
  }

  async stop(options?: { preserveModeSwitch?: boolean }): Promise<BuiltinBrowserStatusResponse> {
    this.intentionalStop = true;
    this.clearIdleTimer();
    this.tabs.clear();
    if (!options?.preserveModeSwitch) {
      this.preservedModeSwitchSpace = null;
    }
    for (const spaceId of Array.from(this.controlWaiters.keys())) {
      this.resolveControlWaiters(spaceId, "finished");
    }
    this.clearEventWaiters("内置浏览器已停止，等待事件已取消");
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
    this.clearEventWaiters("内置浏览器已关闭，等待事件已取消");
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
      if (explicit) {
        if (spaceId && explicit.spaceId !== spaceId) {
          throw new ServiceError(
            `标签页 '${tabId}' 不属于空间 '${spaceId}'`,
            403,
            "BROWSER_TAB_SPACE_MISMATCH",
          );
        }
        return explicit;
      }
      if (spaceId) {
        const byLabel = this.getTabsInSpace(spaceId).find((t) => t.label === tabId);
        if (byLabel) return byLabel;
      } else {
        for (const t of this.tabs.values()) {
          if (t.label === tabId && t.spaceId === this.watchedSpaceId) return t;
        }
      }
      throw new ServiceError(`未找到标签页 '${tabId}'`, 404, "BROWSER_TAB_NOT_FOUND");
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
      const isolated =
        opts.isolated !== undefined
          ? Boolean(opts.isolated)
          : !this.shouldShareUserSessionByDefault();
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
        nextPageSeq: 1,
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
    this.resolveControlWaiters(space.id, "agent");
    this.emitBadgeUpdate();
    this.broadcastState();
    return this.getStatus();
  }

  private resolveControlWaiters(spaceId: string, outcome: "agent" | "finished"): void {
    const waiters = this.controlWaiters.get(spaceId);
    if (!waiters) return;
    this.controlWaiters.delete(spaceId);
    for (const resolve of waiters) resolve(outcome);
  }

  async finishAgentSpace(
    spaceId: string,
    opts?: { keep?: ReadonlyArray<string> },
  ): Promise<{
    finished: boolean;
    spaceId: string;
    closedTabs: number;
    keptTabs: string[];
    status: BuiltinBrowserStatusResponse;
  }> {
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
    const keepSet = new Set(
      (opts?.keep ?? []).map((item) => item.trim()).filter(Boolean),
    );
    const keptTabs: ManagedTabRuntime[] = [];
    const tabsToClose: ManagedTabRuntime[] = [];
    for (const tab of spaceTabs) {
      if (keepSet.size > 0 && (keepSet.has(tab.targetId) || keepSet.has(tab.label))) {
        keptTabs.push(tab);
      } else {
        tabsToClose.push(tab);
      }
    }

    let closedTabs = 0;
    for (const tab of tabsToClose) {
      if (this.activeAdapter.isRunning()) {
        await this.activeAdapter.closeTab(tab.targetId).catch(() => undefined);
      }
      this.tabs.delete(tab.targetId);
      closedTabs += 1;
    }

    if (keptTabs.length > 0) {
      space.activeTabId = keptTabs[0]!.targetId;
      space.updatedAt = Date.now();
      this.broadcastState();
      return {
        finished: false,
        spaceId: space.id,
        closedTabs,
        keptTabs: keptTabs.map((t) => t.label),
        status: this.getStatus(),
      };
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
    this.resolveControlWaiters(space.id, "finished");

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
      keptTabs: [],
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
    if (tab.spaceId === this.watchedSpaceId) {
      await this.syncWatchedTargetToAdapter();
    }
    const normalizedUrl = normalizeNavigateUrl(input.url);
    tab.loading = true;
    tab.url = normalizedUrl;
    this.broadcastState();

    try {
      const patch = await adapter.navigate(tab.targetId, normalizedUrl);
      if (patch.url) tab.url = patch.url;
      if (patch.title) tab.title = patch.title;
      if (patch.canGoBack !== undefined) tab.canGoBack = patch.canGoBack;
      if (patch.canGoForward !== undefined) tab.canGoForward = patch.canGoForward;
      tab.loading = patch.loading ?? false;
      this.broadcastState();
      return this.getStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/\bERR_ABORTED\b|\(-3\)/i.test(msg)) {
        await this.refreshTabHistory(tab).catch(() => undefined);
        tab.loading = false;
        this.broadcastState();
        return this.getStatus();
      }
      tab.loading = false;
      this.broadcastState();
      throw err;
    }
  }

  async reload(
    tabId?: string,
    spaceId?: string,
    options?: { actor?: "user" | "agent" },
  ): Promise<BuiltinBrowserStatusResponse> {
    const adapter = await this.ensureRunning();
    const tab = this.resolveTargetTab(tabId, spaceId);
    const space = this.resolveSpaceOrThrow(tab.spaceId);
    if (options?.actor === "agent") {
      this.assertSpaceWritableByAgent(space);
    } else {
      this.assertSpaceWritableByUser(space);
    }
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
      scope?: "viewport" | "full_page" | "interactive" | "interactive_only" | "subtree";
      root?: string;
      maxNodes?: number;
    },
  ): Promise<BuiltinBrowserSnapshot> {
    const adapter = await this.ensureRunning();
    const tab = this.resolveTargetTab(tabId, opts?.spaceId);
    const scope = opts?.scope ?? "full_page";
    let rawNodes: Array<Record<string, unknown>> | null = null;
    if (opts?.root?.trim()) {
      const rootLocator = parseBrowserLocator(opts.root.trim());
      let backendNodeId: number | undefined;
      if (rootLocator.kind === "ref") {
        backendNodeId = tab.snapshotNodes.get(rootLocator.ref)?.backendDOMNodeId;
      } else {
        const findExpr = buildLocatorResolveExpression(rootLocator, "center").replace(
          "return { x: r.left + r.width / 2, y: r.top + r.height / 2 };",
          "return el;",
        );
        const evalRes = await adapter
          .sendCdp(tab.targetId, "Runtime.evaluate", { expression: findExpr, returnByValue: false }, { timeoutMs: 4_000 })
          .catch(() => null);
        const objectId = (evalRes?.result as { objectId?: string } | undefined)?.objectId;
        if (objectId) {
          const desc = await adapter
            .sendCdp(tab.targetId, "DOM.describeNode", { objectId }, { timeoutMs: 4_000 })
            .catch(() => null);
          const id = (desc?.node as { backendNodeId?: number } | undefined)?.backendNodeId;
          if (typeof id === "number") backendNodeId = id;
        }
      }
      if (typeof backendNodeId === "number") {
        const partial = await adapter
          .sendCdp(
            tab.targetId,
            "Accessibility.getPartialAXTree",
            { backendNodeId, fetchRelatives: false },
            { timeoutMs: 6_000 },
          )
          .catch(() => null);
        if (partial && Array.isArray(partial.nodes)) {
          rawNodes = partial.nodes as Array<Record<string, unknown>>;
        }
      }
    }
    if (!rawNodes) {
      const axRes = await adapter.sendCdp(
        tab.targetId,
        "Accessibility.getFullAXTree",
        { depth: 6 },
        { timeoutMs: 10_000 },
      );
      rawNodes = Array.isArray(axRes.nodes)
        ? (axRes.nodes as Array<Record<string, unknown>>)
        : [];
    }
    const { text, nodes } = buildSemanticSnapshotFromAxTree(rawNodes, {
      scope,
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

  private resolveSafeAgentScreenshotPath(
    requestedPath: string,
    allowedWorkspaceRoot?: string | null,
  ): string {
    const pluginRoot = path.resolve(this.runtimeManager.screenshotsDir);
    const workspaceRoot = allowedWorkspaceRoot?.trim()
      ? path.resolve(allowedWorkspaceRoot.trim())
      : null;
    const candidate = path.isAbsolute(requestedPath)
      ? path.resolve(requestedPath)
      : path.resolve(workspaceRoot ?? pluginRoot, requestedPath);

    const resolveCanonicalForCheck = (p: string): string => {
      let cur = p;
      const tail: string[] = [];
      while (true) {
        if (fs.existsSync(cur)) {
          try {
            return path.join(fs.realpathSync(cur), ...tail.reverse());
          } catch {
            return p;
          }
        }
        const parent = path.dirname(cur);
        if (parent === cur) return p;
        tail.push(path.basename(cur));
        cur = parent;
      }
    };

    const isInside = (root: string, target: string): boolean => {
      const canonRoot = fs.existsSync(root) ? fs.realpathSync(root) : root;
      const canonTarget = resolveCanonicalForCheck(target);
      const normRoot = canonRoot.endsWith(path.sep) ? canonRoot : `${canonRoot}${path.sep}`;
      return canonTarget === canonRoot || canonTarget.startsWith(normRoot);
    };

    if (isInside(pluginRoot, candidate)) {
      return candidate;
    }
    if (workspaceRoot && isInside(workspaceRoot, candidate)) {
      return candidate;
    }
    throw new ServiceError(
      "Agent 截图仅允许保存在插件 screenshots 目录或当前 Worker 工作区内。",
      403,
      "SCREENSHOT_PATH_FORBIDDEN",
    );
  }

  async captureScreenshot(opts: {
    tabId?: string;
    spaceId?: string;
    fullPage?: boolean;
    savePath?: string;
    enforcePluginDir?: boolean;
    allowedWorkspaceRoot?: string | null;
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
    let outPath = path.join(
      this.runtimeManager.screenshotsDir,
      `shot-${Date.now()}-${crypto.randomUUID().slice(0, 6)}.png`,
    );
    if (opts.savePath?.trim()) {
      const requested = opts.savePath.trim();
      outPath = opts.enforcePluginDir
        ? this.resolveSafeAgentScreenshotPath(requested, opts.allowedWorkspaceRoot)
        : path.resolve(requested);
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
    options?: { fromAgent?: boolean },
  ): Promise<{
    tabId: string | null;
    method: string;
    result: Record<string, unknown>;
  }> {
    let targetSpace: ManagedSpaceRuntime | null = null;
    if (options?.fromAgent) {
      targetSpace = input.spaceId ? this.resolveSpaceOrThrow(input.spaceId) : null;
      if (targetSpace) {
        this.assertSpaceWritableByAgent(targetSpace);
      }
      assertAgentCdpMethodAllowed(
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
    if (options?.fromAgent && tab) {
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
    const normalizedLimit = Number.isFinite(limit) ? Math.round(limit) : 100;
    const safeLimit = Math.max(1, Math.min(MAX_CONSOLE_ENTRIES, normalizedLimit));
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

  private deriveCallerKey(caller?: StudioPluginAgentCallerContext): string {
    if (!caller) return "cli:default";
    if (caller.ticketId) {
      return `ticket:${caller.ticketId}:${caller.assignmentId ?? caller.tokenKey}`;
    }
    return `${caller.role}:${caller.projectId}:${caller.tokenKey}`;
  }

  private async resolveAgentSpace(
    args: { spaceId?: string; spaceName?: string; tabId?: string; pageId?: string },
    caller?: StudioPluginAgentCallerContext,
    options: { requireWritable?: boolean; autoCreate?: boolean } = {},
  ): Promise<{ space: ManagedSpaceRuntime; tabId?: string }> {
    const requestedTabOrLabel = (args.tabId ?? args.pageId)?.trim() || undefined;
    const requestedSpaceId = args.spaceId?.trim() || undefined;
    const requestedSpaceName = args.spaceName?.trim() || undefined;

    if (requestedSpaceId === USER_SPACE_ID) {
      throw new ServiceError(
        "AI Agent 无权访问或修改用户「我的空间」(space-user)。",
        403,
        "USER_SPACE_PROTECTED",
      );
    }

    const findTabInSpace = (
      space: ManagedSpaceRuntime,
      idOrLabel: string,
    ): ManagedTabRuntime | undefined => {
      const direct = this.tabs.get(idOrLabel);
      if (direct) return direct;
      return this.getTabsInSpace(space.id).find((t) => t.label === idOrLabel);
    };

    if (requestedTabOrLabel) {
      const directTab = this.tabs.get(requestedTabOrLabel);
      if (directTab) {
        const tabSpace = this.resolveSpaceOrThrow(directTab.spaceId);
        if (tabSpace.kind === "user" || tabSpace.id === USER_SPACE_ID) {
          throw new ServiceError(
            "AI Agent 无权访问或操作用户「我的空间」的标签页。",
            403,
            "USER_SPACE_PROTECTED",
          );
        }
        if (requestedSpaceId && tabSpace.id !== requestedSpaceId) {
          throw new ServiceError(
            `标签页 '${requestedTabOrLabel}' 不属于空间 '${requestedSpaceId}'`,
            403,
            "BROWSER_TAB_SPACE_MISMATCH",
          );
        }
        if (options.requireWritable) {
          this.assertSpaceWritableByAgent(tabSpace);
        }
        return { space: tabSpace, tabId: directTab.targetId };
      }
    }

    let resolvedSpace: ManagedSpaceRuntime | undefined;
    if (requestedSpaceId) {
      resolvedSpace = this.resolveSpaceOrThrow(requestedSpaceId);
      if (resolvedSpace.kind === "user" || resolvedSpace.id === USER_SPACE_ID) {
        throw new ServiceError(
          "AI Agent 无权访问或修改用户「我的空间」(space-user)。",
          403,
          "USER_SPACE_PROTECTED",
        );
      }
    } else if (requestedSpaceName) {
      for (const candidate of this.spaces.values()) {
        if (
          candidate.kind === "agent" &&
          candidate.status !== "finished" &&
          (candidate.name === requestedSpaceName || candidate.id === requestedSpaceName)
        ) {
          resolvedSpace = candidate;
          break;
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
          resolvedSpace = candidate;
          break;
        }
      }
    }

    if (resolvedSpace) {
      if (options.requireWritable) {
        this.assertSpaceWritableByAgent(resolvedSpace);
      }
      if (requestedTabOrLabel) {
        const matched = findTabInSpace(resolvedSpace, requestedTabOrLabel);
        if (!matched) {
          throw new ServiceError(
            `未在空间 '${resolvedSpace.name}' 中找到标签页 '${requestedTabOrLabel}'`,
            404,
            "BROWSER_TAB_NOT_FOUND",
          );
        }
        return { space: resolvedSpace, tabId: matched.targetId };
      }
      return { space: resolvedSpace };
    }

    if (options.autoCreate === false) {
      throw new ServiceError(
        "当前没有可用的 AI 后台浏览空间，请先调用 openSpace()。",
        404,
        "SPACE_NOT_FOUND",
      );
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
    state: "visible" | "attached" | "hidden" = "visible",
  ): Promise<{ matched: boolean; x?: number; y?: number }> {
    const locator = parseBrowserLocator(selector);
    if (locator.kind === "ref") {
      if (state === "hidden") {
        const node = tab.snapshotNodes.get(locator.ref);
        if (!node) return { matched: true };
        throw new ServiceError(`引用 '${selector}' 仍存在于当前快照`, 504, "WAIT_SELECTOR_TIMEOUT");
      }
      const center = await this.resolveElementCenter(adapter, tab, selector);
      return { matched: true, x: center.x, y: center.y };
    }
    const deadline = Date.now() + Math.max(100, Math.min(30_000, timeoutMs));
    const expr = buildWaitForSelectorStateExpression(locator, state);
    while (true) {
      const evalRes = await adapter.evaluate(tab.targetId, expr, {
        awaitPromise: false,
        timeoutMs: 4_000,
      });
      const val = evalRes.value as { matched?: boolean; x?: number; y?: number } | null | undefined;
      if (val && val.matched) {
        return { matched: true, ...(typeof val.x === "number" ? { x: val.x } : {}), ...(typeof val.y === "number" ? { y: val.y } : {}) };
      }
      if (Date.now() >= deadline) {
        throw new ServiceError(
          `等待元素 '${selector}' (${state}) 超时（${timeoutMs}ms）`,
          504,
          "WAIT_SELECTOR_TIMEOUT",
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  async runSteps(
    rawInput: BuiltinBrowserRunStepsBody,
    caller?: StudioPluginAgentCallerContext,
    options: { actor?: "user" | "agent" } = { actor: "agent" },
  ): Promise<BuiltinBrowserRunStepsResponse> {
    const parsed = BuiltinBrowserRunStepsBodySchema.parse(rawInput);
    const actor = options.actor ?? "agent";
    const adapter = await this.ensureRunning();

    let targetSpace: ManagedSpaceRuntime;
    let initialTabId: string | undefined;
    if (actor === "agent") {
      const resolved = await this.resolveAgentSpace(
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
            result = {
              selector: step.selector,
              found: true,
              x: Math.round(coords.x ?? 0),
              y: Math.round(coords.y ?? 0),
            };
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
              allowedWorkspaceRoot: caller?.allowedWorkspaceRoot,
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

  /** Agent CLI RPC 统一入口（仅供 `gs-browser` 经网关鉴权调用，严格隔离用户空间与敏感操作） */
  async handleAgentRpc(
    body: Record<string, unknown>,
    caller: StudioPluginAgentCallerContext,
  ): Promise<Record<string, unknown>> {
    this.assertPluginActive();
    const parsedReq = BuiltinBrowserAgentRpcRequestSchema.safeParse(body);
    if (!parsedReq.success) {
      throw new ServiceError(
        `无效的 Agent Browser RPC 请求: ${parsedReq.error.issues.map((i) => i.message).join("; ")}`,
        400,
        "INVALID_AGENT_RPC_REQUEST",
      );
    }
    const { op, params = {} } = parsedReq.data;

    if (
      AGENT_FORBIDDEN_OPS.has(op) ||
      op.startsWith("vault.") ||
      op.startsWith("import.") ||
      op.startsWith("storage.") ||
      op.startsWith("profile.") ||
      op.startsWith("runtime.") ||
      op.startsWith("loginWindow.")
    ) {
      throw new ServiceError(
        `操作 '${op}' 在 Agent CLI 通道被禁止（仅限用户在桌面设置面板操作）。`,
        403,
        "AGENT_OPERATION_FORBIDDEN",
      );
    }

    const data = await this.executeAgentOp(op, params, caller);
    return {
      ok: true,
      data,
      spacesSummary: this.getSpacesSummary(),
    };
  }

  private async executeAgentOp(
    op: string,
    args: Record<string, unknown>,
    caller: StudioPluginAgentCallerContext,
  ): Promise<unknown> {
    const targetArgs = {
      spaceId: typeof args.spaceId === "string" ? args.spaceId : undefined,
      spaceName: typeof args.spaceName === "string" ? args.spaceName : undefined,
      tabId: typeof args.tabId === "string" ? args.tabId : undefined,
      pageId: typeof args.pageId === "string" ? args.pageId : undefined,
    };

    switch (op) {
      case "status":
        return this.getStatus();

      case "spaces.list":
        return {
          spaces: this.listSpaces(),
          watchedSpaceId: this.watchedSpaceId,
          pendingHandoffCount: this.getPendingHandoffCount(),
        };

      case "spaces.open": {
        const requestedName =
          targetArgs.spaceName ?? (typeof args.name === "string" ? args.name : undefined);
        if (targetArgs.spaceId === USER_SPACE_ID || requestedName === USER_SPACE_ID) {
          throw new ServiceError(
            "AI Agent 无权修改或接管用户「我的空间」(space-user)。",
            403,
            "USER_SPACE_PROTECTED",
          );
        }
        const isolated =
          typeof args.isolated === "boolean" ? args.isolated : undefined;
        const opened = await this.openAgentSpace({
          name: requestedName,
          url: typeof args.url === "string" ? args.url : undefined,
          isolated,
          createNew: Boolean(args.createNew),
          callerKey: this.deriveCallerKey(caller),
        });
        const firstTab = opened.space.tabs.find((t) => t.id === opened.tabId);
        return {
          spaceId: opened.space.id,
          tabId: opened.tabId,
          pageLabel: firstTab?.label ?? "p1",
          space: opened.space,
        };
      }

      case "spaces.use": {
        const nameOrId =
          typeof args.nameOrId === "string" ? args.nameOrId.trim() : "";
        const lookupArgs = nameOrId
          ? {
              spaceId:
                nameOrId === USER_SPACE_ID || nameOrId.startsWith("space-")
                  ? nameOrId
                  : targetArgs.spaceId,
              spaceName: !nameOrId.startsWith("space-") ? nameOrId : targetArgs.spaceName,
            }
          : targetArgs;
        const resolved = await this.resolveAgentSpace(lookupArgs, caller, {
          requireWritable: false,
          autoCreate: false,
        });
        const serialized = this.serializeSpace(resolved.space);
        return {
          spaceId: serialized.id,
          space: serialized,
        };
      }

      case "spaces.handoff": {
        const reason = String(args.reason ?? "").trim();
        if (!reason) {
          throw new ServiceError("缺少必填参数 'reason'", 400, "MISSING_HANDOFF_REASON");
        }
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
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

      case "spaces.waitForControl": {
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: false,
          autoCreate: false,
        });
        const space = resolved.space;
        if (space.status === "finished") {
          throw new ServiceError(`AI 空间 '${space.name}' 已结束。`, 409, "SPACE_FINISHED");
        }
        if (space.ownership === "agent") {
          return { spaceId: space.id, ownership: "agent", status: space.status, space: this.serializeSpace(space) };
        }
        const timeoutMs = Math.max(
          100,
          Math.min(300_000, typeof args.timeoutMs === "number" ? args.timeoutMs : 60_000),
        );
        const outcome = await new Promise<"agent" | "finished" | "timeout">((resolve) => {
          const done = (val: "agent" | "finished" | "timeout") => {
            clearTimeout(timer);
            const set = this.controlWaiters.get(space.id);
            if (set) {
              set.delete(listener);
              if (set.size === 0) this.controlWaiters.delete(space.id);
            }
            resolve(val);
          };
          const listener = (res: "agent" | "finished") => done(res);
          const existing = this.controlWaiters.get(space.id) ?? new Set();
          existing.add(listener);
          this.controlWaiters.set(space.id, existing);
          const timer = setTimeout(() => done("timeout"), timeoutMs);
          timer.unref?.();
        });
        if (outcome === "finished") {
          throw new ServiceError(`AI 空间 '${space.name}' 已结束。`, 409, "SPACE_FINISHED");
        }
        if (outcome === "timeout") {
          throw new ServiceError(
            `AI 空间 '${space.name}' 仍处于用户接管状态（等待超时 ${timeoutMs}ms）。`,
            409,
            "SPACE_DELEGATED_TO_USER",
          );
        }
        return {
          spaceId: space.id,
          ownership: "agent",
          status: space.status,
          space: this.serializeSpace(space),
        };
      }

      case "spaces.finish": {
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: false,
          autoCreate: false,
        });
        const keep = Array.isArray(args.keep)
          ? args.keep.filter((v): v is string => typeof v === "string")
          : undefined;
        const res = await this.finishAgentSpace(resolved.space.id, keep ? { keep } : undefined);
        return {
          ok: true,
          finished: res.finished,
          spaceId: res.spaceId,
          closedTabs: res.closedTabs,
          keptTabs: res.keptTabs,
        };
      }

      case "pages.list": {
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: false,
          autoCreate: true,
        });
        const serialized = this.serializeSpace(resolved.space);
        return {
          spaceId: serialized.id,
          activeTabId: serialized.activeTabId,
          tabs: serialized.tabs,
        };
      }

      case "pages.create": {
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: true,
          autoCreate: true,
        });
        const createdTab = await this.createTabInSpace(resolved.space.id, {
          url: typeof args.url === "string" ? args.url : undefined,
          switchWatched: false,
        });
        this.broadcastState();
        return {
          spaceId: resolved.space.id,
          tabId: createdTab.targetId,
          label: createdTab.label,
          url: createdTab.url,
          title: createdTab.title,
        };
      }

      case "pages.activate": {
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: true,
          autoCreate: false,
        });
        const tab = this.resolveTargetTab(resolved.tabId, resolved.space.id);
        await this.activateTab(tab.targetId, { actor: "agent", spaceId: resolved.space.id });
        return {
          spaceId: resolved.space.id,
          tabId: tab.targetId,
          label: tab.label,
        };
      }

      case "pages.close": {
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: true,
          autoCreate: false,
        });
        const tab = this.resolveTargetTab(resolved.tabId, resolved.space.id);
        await this.closeTab(tab.targetId, { actor: "agent" });
        return { ok: true, spaceId: resolved.space.id, tabId: tab.targetId, label: tab.label };
      }

      case "page.info": {
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: false,
          autoCreate: true,
        });
        const tab = this.resolveTargetTab(resolved.tabId, resolved.space.id);
        await this.refreshTabHistory(tab).catch(() => undefined);
        return {
          spaceId: resolved.space.id,
          tabId: tab.targetId,
          label: tab.label,
          openerLabel: tab.openerLabel,
          url: tab.url,
          title: tab.title,
          loading: tab.loading,
          canGoBack: tab.canGoBack,
          canGoForward: tab.canGoForward,
        };
      }

      case "page.goto": {
        const url = String(args.url ?? "").trim();
        if (!url) throw new ServiceError("缺少必填参数 'url'", 400, "MISSING_URL");
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: true,
          autoCreate: true,
        });
        const tab = this.resolveTargetTab(resolved.tabId, resolved.space.id);
        await this.navigate(
          { url, tabId: tab.targetId, spaceId: resolved.space.id },
          { actor: "agent" },
        );
        const waitUntil =
          typeof args.waitUntil === "string" ? args.waitUntil : "load";
        const timeoutMs = Math.max(
          500,
          Math.min(30_000, typeof args.timeoutMs === "number" ? args.timeoutMs : 15_000),
        );
        if (waitUntil !== "commit") {
          const targetState = waitUntil === "domcontentloaded" ? "interactive" : "complete";
          const deadline = Date.now() + timeoutMs;
          const adapter = await this.ensureRunning();
          while (Date.now() < deadline) {
            const check = await adapter
              .evaluate(
                tab.targetId,
                targetState === "interactive"
                  ? `document.readyState === "interactive" || document.readyState === "complete"`
                  : `document.readyState === "complete"`,
                { awaitPromise: false, timeoutMs: 3_000 },
              )
              .catch(() => null);
            if (check?.value === true) break;
            await new Promise((r) => setTimeout(r, 80));
          }
          await this.refreshTabHistory(tab).catch(() => undefined);
        }
        return {
          spaceId: resolved.space.id,
          tabId: tab.targetId,
          label: tab.label,
          url: tab.url,
          title: tab.title,
        };
      }

      case "page.reload": {
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: true,
          autoCreate: false,
        });
        const tab = this.resolveTargetTab(resolved.tabId, resolved.space.id);
        await this.reload(tab.targetId, resolved.space.id, { actor: "agent" });
        return {
          spaceId: resolved.space.id,
          tabId: tab.targetId,
          label: tab.label,
          url: tab.url,
          title: tab.title,
        };
      }

      case "page.snapshot": {
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: false,
          autoCreate: true,
        });
        const tab = this.resolveTargetTab(resolved.tabId, resolved.space.id);
        const scopeRaw = typeof args.scope === "string" ? args.scope : "full_page";
        const scope =
          scopeRaw === "viewport" ||
          scopeRaw === "full_page" ||
          scopeRaw === "interactive" ||
          scopeRaw === "interactive_only" ||
          scopeRaw === "subtree"
            ? scopeRaw
            : "full_page";
        const snap = await this.captureSnapshot(tab.targetId, {
          spaceId: resolved.space.id,
          scope,
          root: typeof args.root === "string" ? args.root : undefined,
          maxNodes: typeof args.maxNodes === "number" ? args.maxNodes : undefined,
        });
        return { spaceId: resolved.space.id, label: tab.label, ...snap };
      }

      case "page.screenshot": {
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: false,
          autoCreate: true,
        });
        const tab = this.resolveTargetTab(resolved.tabId, resolved.space.id);
        const requestedPath =
          typeof args.path === "string" && args.path.trim()
            ? args.path.trim()
            : typeof args.savePath === "string" && args.savePath.trim()
              ? args.savePath.trim()
              : undefined;
        const shot = await this.captureScreenshot({
          tabId: tab.targetId,
          spaceId: resolved.space.id,
          fullPage: Boolean(args.fullPage),
          savePath: requestedPath,
          enforcePluginDir: true,
          allowedWorkspaceRoot: caller.allowedWorkspaceRoot,
        });
        return {
          spaceId: resolved.space.id,
          tabId: shot.tabId,
          label: tab.label,
          format: shot.format,
          bytes: Buffer.from(shot.dataBase64, "base64").length,
          savedPath: shot.savedPath,
          timestamp: shot.timestamp,
        };
      }

      case "page.console": {
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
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

      case "page.click": {
        const target = String(args.target ?? "").trim();
        if (!target) throw new ServiceError("缺少必填参数 'target'", 400, "MISSING_TARGET");
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: true,
          autoCreate: true,
        });
        const tab = this.resolveTargetTab(resolved.tabId, resolved.space.id);
        return this.interact(
          { action: "click", target, tabId: tab.targetId, spaceId: resolved.space.id },
          { actor: "agent" },
        );
      }

      case "page.fill": {
        const target = String(args.target ?? "").trim();
        if (!target) throw new ServiceError("缺少必填参数 'target'", 400, "MISSING_TARGET");
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: true,
          autoCreate: true,
        });
        const tab = this.resolveTargetTab(resolved.tabId, resolved.space.id);
        return this.interact(
          {
            action: "fill",
            target,
            value: String(args.value ?? ""),
            tabId: tab.targetId,
            spaceId: resolved.space.id,
          },
          { actor: "agent" },
        );
      }

      case "page.press": {
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: true,
          autoCreate: true,
        });
        const tab = this.resolveTargetTab(resolved.tabId, resolved.space.id);
        return this.interact(
          {
            action: "press_key",
            key: String(args.key ?? "Enter"),
            tabId: tab.targetId,
            spaceId: resolved.space.id,
          },
          { actor: "agent" },
        );
      }

      case "page.hover": {
        const target = String(args.target ?? "").trim();
        if (!target) throw new ServiceError("缺少必填参数 'target'", 400, "MISSING_TARGET");
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: true,
          autoCreate: true,
        });
        const adapter = await this.ensureRunning();
        const tab = this.resolveTargetTab(resolved.tabId, resolved.space.id);
        const coords = await this.resolveElementCenter(adapter, tab, target);
        await adapter.dispatchMouseEvent(tab.targetId, {
          type: "mouseMoved",
          x: coords.x,
          y: coords.y,
        });
        return {
          ok: true,
          detail: `已悬停 ${target} (${Math.round(coords.x)}, ${Math.round(coords.y)})`,
        };
      }

      case "page.selectOption": {
        const target = String(args.target ?? "").trim();
        if (!target) throw new ServiceError("缺少必填参数 'target'", 400, "MISSING_TARGET");
        const rawVals = Array.isArray(args.values)
          ? args.values.map((v) => String(v))
          : args.value !== undefined
            ? [String(args.value)]
            : [];
        if (rawVals.length === 0) {
          throw new ServiceError("缺少必填参数 'value' 或 'values'", 400, "MISSING_VALUE");
        }
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: true,
          autoCreate: true,
        });
        const adapter = await this.ensureRunning();
        const tab = this.resolveTargetTab(resolved.tabId, resolved.space.id);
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
          const resolvedObj = await adapter.sendCdp(tab.targetId, "DOM.resolveNode", {
            backendNodeId: node.backendDOMNodeId,
          });
          const objectId = String((resolvedObj.object as { objectId?: string } | undefined)?.objectId ?? "");
          if (!objectId) {
            throw new ServiceError(`无法解析引用 '${target}'`, 404, "ELEMENT_NOT_FOUND");
          }
          const callRes = await adapter.sendCdp(tab.targetId, "Runtime.callFunctionOn", {
            objectId,
            functionDeclaration: `function(wanted) {
              if (!(this instanceof HTMLSelectElement)) return { ok: false, error: "Target element is not a <select>" };
              const selected = [];
              if (!this.multiple) {
                const target = wanted[0];
                const opt = Array.from(this.options).find((o) => o.value === target || (o.textContent || "").trim() === target);
                if (!opt) return { ok: false, error: "Option not found: " + String(target) };
                this.value = opt.value;
                selected.push(opt.value);
              } else {
                for (const opt of Array.from(this.options)) {
                  const hit = wanted.includes(opt.value) || wanted.includes((opt.textContent || "").trim());
                  opt.selected = hit;
                  if (hit) selected.push(opt.value);
                }
              }
              this.dispatchEvent(new Event("input", { bubbles: true }));
              this.dispatchEvent(new Event("change", { bubbles: true }));
              return { ok: true, selected };
            }`,
            arguments: [{ value: rawVals }],
            returnByValue: true,
          });
          const val = (callRes.result as { value?: { ok?: boolean; selected?: string[]; error?: string } } | undefined)?.value;
          if (!val?.ok) {
            throw new ServiceError(val?.error ?? "selectOption 失败", 400, "SELECT_OPTION_FAILED");
          }
          return { ok: true, selected: val.selected ?? [] };
        }
        const evalRes = await adapter.evaluate(
          tab.targetId,
          buildSelectOptionExpression(locator, rawVals),
          { awaitPromise: false },
        );
        const val = evalRes.value as { ok?: boolean; selected?: string[]; error?: string } | undefined;
        if (!val?.ok) {
          throw new ServiceError(val?.error ?? "selectOption 失败", 400, "SELECT_OPTION_FAILED");
        }
        return { ok: true, selected: val.selected ?? [] };
      }

      case "page.mouse": {
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: true,
          autoCreate: true,
        });
        const adapter = await this.ensureRunning();
        const tab = this.resolveTargetTab(resolved.tabId, resolved.space.id);
        const action = String(args.action ?? "move");
        const x = Number(args.x ?? 0);
        const y = Number(args.y ?? 0);
        const button =
          args.button === "right" || args.button === "middle" ? args.button : "left";
        const clickCount = typeof args.clickCount === "number" ? args.clickCount : 1;
        if (action === "click") {
          await adapter.dispatchMouseEvent(tab.targetId, { type: "mouseMoved", x, y });
          await adapter.dispatchMouseEvent(tab.targetId, { type: "mousePressed", x, y, button, clickCount });
          await adapter.dispatchMouseEvent(tab.targetId, { type: "mouseReleased", x, y, button, clickCount });
        } else if (action === "move") {
          await adapter.dispatchMouseEvent(tab.targetId, { type: "mouseMoved", x, y });
        } else if (action === "down") {
          await adapter.dispatchMouseEvent(tab.targetId, { type: "mousePressed", x, y, button, clickCount });
        } else if (action === "up") {
          await adapter.dispatchMouseEvent(tab.targetId, { type: "mouseReleased", x, y, button, clickCount });
        } else if (action === "wheel") {
          await adapter.dispatchMouseEvent(tab.targetId, {
            type: "mouseWheel",
            x,
            y,
            deltaX: Number(args.deltaX ?? 0),
            deltaY: Number(args.deltaY ?? 0),
          });
        } else {
          throw new ServiceError(`不支持的 mouse 动作 '${action}'`, 400, "INVALID_MOUSE_ACTION");
        }
        return { ok: true, action };
      }

      case "page.keyboard": {
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: true,
          autoCreate: true,
        });
        const adapter = await this.ensureRunning();
        const tab = this.resolveTargetTab(resolved.tabId, resolved.space.id);
        const action = String(args.action ?? "press");
        if (action === "press") {
          const key = String(args.key ?? "Enter");
          await adapter.dispatchKeyEvent(tab.targetId, resolveCdpKeyEventParams(key, "keyDown"));
          await adapter.dispatchKeyEvent(tab.targetId, resolveCdpKeyEventParams(key, "keyUp"));
        } else if (action === "down") {
          await adapter.dispatchKeyEvent(tab.targetId, resolveCdpKeyEventParams(String(args.key ?? ""), "keyDown"));
        } else if (action === "up") {
          await adapter.dispatchKeyEvent(tab.targetId, resolveCdpKeyEventParams(String(args.key ?? ""), "keyUp"));
        } else if (action === "type" || action === "insertText") {
          await adapter.insertText(tab.targetId, String(args.text ?? ""));
        } else {
          throw new ServiceError(`不支持的 keyboard 动作 '${action}'`, 400, "INVALID_KEYBOARD_ACTION");
        }
        return { ok: true, action };
      }

      case "page.dialog": {
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: true,
          autoCreate: false,
        });
        const adapter = await this.ensureRunning();
        const tab = this.resolveTargetTab(resolved.tabId, resolved.space.id);
        const accept = Boolean(args.accept);
        const promptText =
          typeof args.promptText === "string" ? args.promptText : undefined;
        await adapter.sendCdp(tab.targetId, "Page.handleJavaScriptDialog", {
          accept,
          ...(promptText !== undefined ? { promptText } : {}),
        });
        tab.pendingDialog = null;
        return { ok: true, accept };
      }

      case "page.evaluate": {
        const rawExpr = String(args.expression ?? "");
        if (!rawExpr.trim()) {
          throw new ServiceError("缺少必填参数 'expression'", 400, "MISSING_EXPRESSION");
        }
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: true,
          autoCreate: true,
        });
        const tab = this.resolveTargetTab(resolved.tabId, resolved.space.id);
        const expression =
          typeof args.argJson === "string"
            ? `(${rawExpr})(${args.argJson})`
            : rawExpr;
        return this.evaluate(
          {
            expression,
            tabId: tab.targetId,
            spaceId: resolved.space.id,
            awaitPromise: args.awaitPromise !== false,
          },
          { actor: "agent" },
        );
      }

      case "page.fetch": {
        const url = String(args.url ?? "").trim();
        if (!url) throw new ServiceError("缺少必填参数 'url'", 400, "MISSING_URL");
        const init =
          args.init && typeof args.init === "object"
            ? (args.init as Record<string, unknown>)
            : {};
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: true,
          autoCreate: true,
        });
        const tab = this.resolveTargetTab(resolved.tabId, resolved.space.id);
        const evalRes = await this.evaluate(
          {
            expression: `(async () => {
              const res = await fetch(${JSON.stringify(url)}, ${JSON.stringify(init)});
              const headers = {};
              res.headers.forEach((v, k) => { headers[k] = v; });
              const body = await res.text();
              return { ok: res.ok, status: res.status, statusText: res.statusText, url: res.url, headers, body };
            })()`,
            tabId: tab.targetId,
            spaceId: resolved.space.id,
            awaitPromise: true,
          },
          { actor: "agent" },
        );
        if (evalRes.exception) {
          throw new ServiceError(evalRes.exception, 502, "PAGE_FETCH_FAILED");
        }
        return evalRes.value;
      }

      case "page.cdp": {
        const method = String(args.method ?? "");
        const params =
          args.params && typeof args.params === "object"
            ? (args.params as Record<string, unknown>)
            : undefined;
        // 先校验危险 CDP 方法，避免仅为了拒绝非法指令而无谓启动浏览器
        assertAgentCdpMethodAllowed(method, params);
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: true,
          autoCreate: true,
        });
        const tab = this.resolveTargetTab(resolved.tabId, resolved.space.id);
        return this.sendCdp(
          {
            method,
            params,
            tabId: tab.targetId,
            spaceId: resolved.space.id,
          },
          { fromAgent: true },
        );
      }

      case "page.waitForSelector": {
        const target = String(args.target ?? args.selector ?? "").trim();
        if (!target) throw new ServiceError("缺少必填参数 'target'", 400, "MISSING_TARGET");
        const stateRaw = typeof args.state === "string" ? args.state : "visible";
        const state =
          stateRaw === "attached" || stateRaw === "hidden" ? stateRaw : "visible";
        const timeoutMs =
          typeof args.timeoutMs === "number" ? args.timeoutMs : 5_000;
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: false,
          autoCreate: true,
        });
        const adapter = await this.ensureRunning();
        const tab = this.resolveTargetTab(resolved.tabId, resolved.space.id);
        return this.waitForSelectorInTab(adapter, tab, target, timeoutMs, state);
      }

      case "page.waitForURL": {
        const pattern = String(args.pattern ?? "").trim();
        if (!pattern) throw new ServiceError("缺少必填参数 'pattern'", 400, "MISSING_PATTERN");
        const isRegex = Boolean(args.isRegex);
        const regex = isRegex
          ? new RegExp(pattern, typeof args.regexFlags === "string" ? args.regexFlags : "")
          : null;
        const timeoutMs = Math.max(
          100,
          Math.min(30_000, typeof args.timeoutMs === "number" ? args.timeoutMs : 10_000),
        );
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: false,
          autoCreate: true,
        });
        const tab = this.resolveTargetTab(resolved.tabId, resolved.space.id);
        const deadline = Date.now() + timeoutMs;
        while (true) {
          await this.refreshTabHistory(tab).catch(() => undefined);
          const matched = regex ? regex.test(tab.url) : tab.url.includes(pattern);
          if (matched) {
            return { matched: true, url: tab.url, title: tab.title };
          }
          if (Date.now() >= deadline) {
            throw new ServiceError(
              `等待 URL 匹配 '${pattern}' 超时（当前 '${tab.url}'）`,
              504,
              "WAIT_URL_TIMEOUT",
            );
          }
          await new Promise((r) => setTimeout(r, 100));
        }
      }

      case "page.waitForFunction": {
        const rawExpr = String(args.expression ?? "").trim();
        if (!rawExpr) {
          throw new ServiceError("缺少必填参数 'expression'", 400, "MISSING_EXPRESSION");
        }
        const timeoutMs = Math.max(
          100,
          Math.min(30_000, typeof args.timeoutMs === "number" ? args.timeoutMs : 10_000),
        );
        const pollingMs = Math.max(
          40,
          Math.min(2_000, typeof args.pollingMs === "number" ? args.pollingMs : 100),
        );
        const expr =
          typeof args.argJson === "string"
            ? `(${rawExpr})(${args.argJson})`
            : rawExpr;
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: true,
          autoCreate: true,
        });
        const adapter = await this.ensureRunning();
        const tab = this.resolveTargetTab(resolved.tabId, resolved.space.id);
        const deadline = Date.now() + timeoutMs;
        while (true) {
          const evalRes = await adapter.evaluate(tab.targetId, expr, {
            awaitPromise: true,
            timeoutMs: 4_000,
          });
          if (evalRes.exception) {
            throw new ServiceError(evalRes.exception, 500, "WAIT_FUNCTION_ERROR");
          }
          if (Boolean(evalRes.value)) {
            return { matched: true, value: evalRes.value };
          }
          if (Date.now() >= deadline) {
            throw new ServiceError(
              `waitForFunction 超时（${timeoutMs}ms）`,
              504,
              "WAIT_FUNCTION_TIMEOUT",
            );
          }
          await new Promise((r) => setTimeout(r, pollingMs));
        }
      }

      case "page.waitForEvent": {
        const eventType = String(args.event ?? "");
        const timeoutMs = Math.max(
          100,
          Math.min(30_000, typeof args.timeoutMs === "number" ? args.timeoutMs : 10_000),
        );
        const resolved = await this.resolveAgentSpace(targetArgs, caller, {
          requireWritable: false,
          autoCreate: true,
        });
        const tab = this.resolveTargetTab(resolved.tabId, resolved.space.id);
        if (eventType === "dialog") {
          if (tab.pendingDialog) {
            return { event: "dialog", dialog: tab.pendingDialog };
          }
          const dialog = await new Promise<BrowserDialogInfo>((resolve, reject) => {
            const set = this.dialogWaiters.get(tab.targetId) ?? new Set();
            const entry = {
              resolve: (info: BrowserDialogInfo) => {
                clearTimeout(timer);
                resolve(info);
              },
              reject: (err: Error) => {
                clearTimeout(timer);
                reject(err);
              },
            };
            set.add(entry);
            this.dialogWaiters.set(tab.targetId, set);
            const timer = setTimeout(() => {
              const cur = this.dialogWaiters.get(tab.targetId);
              if (cur) {
                cur.delete(entry);
                if (cur.size === 0) this.dialogWaiters.delete(tab.targetId);
              }
              reject(new ServiceError(`等待 dialog 事件超时（${timeoutMs}ms）`, 504, "WAIT_EVENT_TIMEOUT"));
            }, timeoutMs);
            timer.unref?.();
          });
          return { event: "dialog", dialog };
        }
        if (eventType === "popup") {
          const popupTab = await new Promise<ManagedTabRuntime>((resolve, reject) => {
            const set = this.popupWaiters.get(tab.targetId) ?? new Set();
            const entry = {
              resolve: (created: ManagedTabRuntime) => {
                clearTimeout(timer);
                resolve(created);
              },
              reject: (err: Error) => {
                clearTimeout(timer);
                reject(err);
              },
            };
            set.add(entry);
            this.popupWaiters.set(tab.targetId, set);
            const timer = setTimeout(() => {
              const cur = this.popupWaiters.get(tab.targetId);
              if (cur) {
                cur.delete(entry);
                if (cur.size === 0) this.popupWaiters.delete(tab.targetId);
              }
              reject(new ServiceError(`等待 popup 事件超时（${timeoutMs}ms）`, 504, "WAIT_EVENT_TIMEOUT"));
            }, timeoutMs);
            timer.unref?.();
          });
          return {
            event: "popup",
            spaceId: popupTab.spaceId,
            tabId: popupTab.targetId,
            label: popupTab.label,
            openerLabel: popupTab.openerLabel,
            url: popupTab.url,
            title: popupTab.title,
          };
        }
        if (eventType === "download") {
          const download = await new Promise<BrowserDownloadInfo>((resolve, reject) => {
            const set = this.downloadWaiters.get(tab.targetId) ?? new Set();
            const entry = {
              resolve: (info: BrowserDownloadInfo) => {
                clearTimeout(timer);
                resolve(info);
              },
              reject: (err: Error) => {
                clearTimeout(timer);
                reject(err);
              },
            };
            set.add(entry);
            this.downloadWaiters.set(tab.targetId, set);
            const timer = setTimeout(() => {
              const cur = this.downloadWaiters.get(tab.targetId);
              if (cur) {
                cur.delete(entry);
                if (cur.size === 0) this.downloadWaiters.delete(tab.targetId);
              }
              reject(new ServiceError(`等待 download 事件超时（${timeoutMs}ms）`, 504, "WAIT_EVENT_TIMEOUT"));
            }, timeoutMs);
            timer.unref?.();
          });
          return { event: "download", download };
        }
        throw new ServiceError(
          `不支持的事件类型 '${eventType}'（仅支持 popup / download / dialog）`,
          400,
          "INVALID_EVENT_TYPE",
        );
      }

      default:
        throw new ServiceError(`未知的 Agent Browser RPC 操作 '${op}'`, 400, "UNKNOWN_AGENT_OP");
    }
  }
}
