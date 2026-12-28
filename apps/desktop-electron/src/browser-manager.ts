import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  BUILTIN_ELECTRON_BROWSER_PLUGIN_ID,
  migrateLegacyElectronBrowserDataDir,
} from "./browser-data-migration.js";
import type {
  ElectronBrowserDevToolsArgs,
  ElectronBrowserDirectActionArgs,
  ElectronBrowserFreezeResult,
  ElectronBrowserSlotBounds,
  ElectronBrowserUiEvent,
} from "./contracts.js";
import type { PasswordVaultService, VaultOriginHint } from "./password-vault.js";
import { BrowserAuthVaultController } from "./browser/manager-auth-vault.js";
import {
  ensureDebuggerAttachedForTab,
  evaluateInTab,
  sendCdpCommand,
} from "./browser/manager-cdp.js";
import {
  clearAllSessionCookies,
  getAllSessionCookies,
  importOriginLocalStorageToSession,
  reloadUserTabsAfterCookieImport,
  setSessionCookies,
} from "./browser/manager-cookies-storage.js";
import {
  isAbortedNavigationError,
  normalizeNavigateUrl,
  serializeTab,
  shouldReportDidFailLoad,
  stripElectronUserAgent,
} from "./browser/manager-helpers.js";
import {
  clearTabLoadError,
  executeDirectAction,
  goBackTab,
  goForwardTab,
  navigateTab,
  reloadTab,
  setBrowserViewport,
  syncTabMeta,
  type BrowserNavigationContext,
} from "./browser/manager-navigation.js";
import { dispatchBrowserRpc } from "./browser/manager-rpc.js";
import { configureBrowserSession } from "./browser/manager-tab-events.js";
import {
  closeManagedTab,
  createManagedTab,
  setManagedTabReadOnly,
  setWatchedTabTarget,
  type BrowserTabLifecycleContext,
} from "./browser/manager-tab-lifecycle.js";
import {
  CHROMIUM_ERR_ABORTED,
  DEFAULT_VIEWPORT,
  createDefaultRuntimeFactory,
  type BrowserBridgeEventPayload,
  type BrowserConsoleEvent,
  type BrowserContentViewLike,
  type BrowserCookieInput,
  type BrowserCookieRecord,
  type BrowserDebuggerLike,
  type BrowserNativeImageLike,
  type BrowserNavigationHistoryLike,
  type BrowserSessionLike,
  type BrowserTabDescriptor,
  type BrowserViewLike,
  type BrowserViewportConfig,
  type BrowserWebContentsLike,
  type BrowserWindowLike,
  type ElectronBrowserHostAccess,
  type ElectronBrowserRuntimeFactory,
  type ManagedTab,
  type PreloadIpcMainLike,
} from "./browser/manager-types.js";
import { BrowserViewLayoutController } from "./browser/manager-view-layout.js";

export {
  CHROMIUM_ERR_ABORTED,
  isAbortedNavigationError,
  normalizeNavigateUrl,
  shouldReportDidFailLoad,
  stripElectronUserAgent,
  type BrowserBridgeEventPayload,
  type BrowserConsoleEvent,
  type BrowserContentViewLike,
  type BrowserCookieInput,
  type BrowserCookieRecord,
  type BrowserDebuggerLike,
  type BrowserNativeImageLike,
  type BrowserNavigationHistoryLike,
  type BrowserSessionLike,
  type BrowserTabDescriptor,
  type BrowserViewLike,
  type BrowserViewportConfig,
  type BrowserWebContentsLike,
  type BrowserWindowLike,
  type ElectronBrowserHostAccess,
  type ElectronBrowserRuntimeFactory,
  type PreloadIpcMainLike,
};

export class ElectronBrowserManager {
  readonly profileDir: string;
  readonly downloadsDir: string;
  private readonly factory: ElectronBrowserRuntimeFactory;
  private readonly host: ElectronBrowserHostAccess;
  private readonly suppressPopupShow: boolean;
  private readonly vault: PasswordVaultService | null;
  private readonly userPreloadPath: string | null;

  private browserSession: BrowserSessionLike | null = null;
  private sessionConfigured = false;
  private isolatedSessions = new Map<string, BrowserSessionLike>();
  private loginWindow: BrowserWindowLike | null = null;
  private popupWindows = new Set<BrowserWindowLike>();
  private tabs = new Map<string, ManagedTab>();

  private watchedSpaceId = "space-user";
  private running = false;
  private instanceId: string | null = null;
  private viewport: BrowserViewportConfig = { ...DEFAULT_VIEWPORT };
  private eventListeners = new Set<(event: BrowserBridgeEventPayload) => void>();
  private tabByWebContents = new WeakMap<object, ManagedTab>();

  private readonly layout: BrowserViewLayoutController;
  private readonly authVault: BrowserAuthVaultController;

  constructor(opts: {
    userDataDir: string;
    host: ElectronBrowserHostAccess;
    factory?: ElectronBrowserRuntimeFactory;
    suppressPopupShow?: boolean;
    vault?: PasswordVaultService;
    userPreloadPath?: string;
  }) {
    migrateLegacyElectronBrowserDataDir(opts.userDataDir);
    this.profileDir = path.join(
      opts.userDataDir,
      "plugins",
      BUILTIN_ELECTRON_BROWSER_PLUGIN_ID,
      "profiles",
      "default",
    );
    this.downloadsDir = path.join(
      opts.userDataDir,
      "plugins",
      BUILTIN_ELECTRON_BROWSER_PLUGIN_ID,
      "downloads",
    );
    fs.mkdirSync(this.profileDir, { recursive: true });
    fs.mkdirSync(this.downloadsDir, { recursive: true });
    this.host = opts.host;
    this.factory = opts.factory ?? createDefaultRuntimeFactory();
    this.suppressPopupShow =
      opts.suppressPopupShow ?? process.env.GAMESTUDIO_ELECTRON_SUPPRESS_POPUPS === "1";
    this.vault = opts.vault ?? null;
    this.userPreloadPath = opts.userPreloadPath ?? null;

    this.layout = new BrowserViewLayoutController({
      factory: this.factory,
      host: this.host,
      tabs: this.tabs,
      getViewport: () => this.viewport,
      getWatchedSpaceId: () => this.watchedSpaceId,
      ensureDebuggerAttached: (tab) => ensureDebuggerAttachedForTab(this.cdpCtx(), tab),
      emitBridgeEvent: (ev) => this.emitBridgeEvent(ev),
      emitUiEvent: (ev) => this.emitUiEvent(ev),
    });

    this.authVault = new BrowserAuthVaultController({
      vault: this.vault,
      tabs: this.tabs,
      tabByWebContents: this.tabByWebContents,
      getAttachedTabId: () => this.layout.attachedTabId,
      emitUiEvent: (ev) => this.emitUiEvent(ev),
    });
  }

  private cdpCtx() {
    return {
      getViewport: () => this.viewport,
      getAttachedTabId: () => this.layout.attachedTabId,
      getTabOrThrow: (tabId: string) => this.getTabOrThrow(tabId),
      getFallbackTab: () =>
        this.layout.attachedTabId
          ? this.tabs.get(this.layout.attachedTabId)
          : this.tabs.values().next().value,
      emitBridgeEvent: (ev: BrowserBridgeEventPayload) => this.emitBridgeEvent(ev),
    };
  }

  onEvent(listener: (event: BrowserBridgeEventPayload) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  private emitBridgeEvent(event: BrowserBridgeEventPayload): void {
    for (const listener of this.eventListeners) {
      try {
        listener(event);
      } catch {
        // isolate bridge event listener errors
      }
    }
  }

  private emitUiEvent(event: ElectronBrowserUiEvent): void {
    try {
      this.host.onUiEvent?.(event);
    } catch {
      // isolate UI event listener errors
    }
  }

  isRunning(): boolean {
    return this.running;
  }

  isDevToolsOpen(): boolean {
    return this.layout.devToolsOpen;
  }

  getInstanceId(): string | null {
    return this.instanceId;
  }

  getSlotBounds(): ElectronBrowserSlotBounds {
    return { ...this.layout.slotBounds };
  }

  resetOverlayState(): void {
    this.layout.resetOverlayState();
  }

  private ensureBrowserSession(): BrowserSessionLike {
    if (!this.browserSession) {
      fs.mkdirSync(this.profileDir, { recursive: true });
      this.browserSession = this.factory.sessionFromPath(this.profileDir);
    }
    if (!this.sessionConfigured) {
      this.sessionConfigured = true;
      configureBrowserSession(this.browserSession, {
        downloadsDir: this.downloadsDir,
        tabByWebContents: this.tabByWebContents,
        emitBridgeEvent: (ev) => this.emitBridgeEvent(ev),
      });
    }
    return this.browserSession;
  }

  private navCtx(): BrowserNavigationContext {
    return {
      tabs: this.tabs,
      getTabOrThrow: (tabId) => this.getTabOrThrow(tabId),
      getAttachedTabId: () => this.layout.attachedTabId,
      getViewport: () => this.viewport,
      setViewportValue: (vp) => {
        this.viewport = vp;
      },
      isDevToolsOpen: () => this.layout.devToolsOpen,
      openDevTools: () => {
        this.setDevTools({ open: true });
      },
      refreshAttachedTabBounds: (tab) => this.layout.refreshAttachedTabBounds(tab),
      emitBridgeEvent: (ev) => this.emitBridgeEvent(ev),
      emitUiEvent: (ev) => this.emitUiEvent(ev),
    };
  }

  private lifecycleCtx(): BrowserTabLifecycleContext {
    return {
      downloadsDir: this.downloadsDir,
      factory: this.factory,
      host: this.host,
      vault: this.vault,
      suppressPopupShow: this.suppressPopupShow,
      userPreloadPath: this.userPreloadPath,
      isolatedSessions: this.isolatedSessions,
      popupWindows: this.popupWindows,
      tabs: this.tabs,
      tabByWebContents: this.tabByWebContents,
      layout: this.layout,
      authVault: this.authVault,
      launch: () => this.launch(),
      ensureBrowserSession: () => this.ensureBrowserSession(),
      cdpCtx: () => this.cdpCtx(),
      getTabOrThrow: (tabId) => this.getTabOrThrow(tabId),
      setWatchedSpaceId: (spaceId) => {
        this.watchedSpaceId = spaceId;
      },
      syncTabMeta: (tab, opts) => this.syncTabMeta(tab, opts),
      clearTabLoadError: (tab) => this.clearTabLoadError(tab),
      emitBridgeEvent: (ev) => this.emitBridgeEvent(ev),
      emitUiEvent: (ev) => this.emitUiEvent(ev),
      navigate: (input) => this.navigate(input),
      goBack: (id) => this.goBack(id),
      goForward: (id) => this.goForward(id),
      reload: (id) => this.reload(id),
      setDevToolsOpen: (open) => {
        this.setDevTools({ open });
      },
    };
  }

  private syncTabMeta(tab: ManagedTab, opts?: { preferTabUrl?: boolean }): void {
    syncTabMeta(this.navCtx(), tab, opts);
  }

  private clearTabLoadError(tab: ManagedTab): void {
    clearTabLoadError(this.navCtx(), tab);
  }

  private getTabOrThrow(tabId: string): ManagedTab {
    const tab = this.tabs.get(tabId);
    if (!tab) {
      const err = new Error(`未找到标签页 '${tabId}'`) as Error & {
        code?: string;
        statusCode?: number;
      };
      err.code = "BROWSER_TAB_NOT_FOUND";
      err.statusCode = 404;
      throw err;
    }
    return tab;
  }

  handleWebContentsLogin(
    wc: unknown,
    event: { preventDefault: () => void },
    request: { url?: string } | undefined,
    authInfo:
      | { isProxy?: boolean; scheme?: string; host?: string; port?: number; realm?: string }
      | undefined,
    callback: (username?: string, password?: string) => void,
    knownTab?: ManagedTab,
  ): boolean {
    return this.authVault.handleWebContentsLogin(wc, event, request, authInfo, callback, knownTab);
  }

  submitHttpAuth(input: {
    requestId: string;
    action: "submit" | "cancel";
    username?: string;
    password?: string;
    saveToVault?: boolean;
  }): { ok: boolean } {
    return this.authVault.submitHttpAuth(input);
  }

  bindPreloadIpc(ipcMainLike: PreloadIpcMainLike): () => void {
    return this.authVault.bindPreloadIpc(ipcMainLike);
  }

  handlePreloadFormSubmitted(
    sender: unknown,
    payload: { origin?: unknown; username?: unknown; password?: unknown },
  ): { offered: boolean; offerId?: string; reason?: string } {
    return this.authVault.handlePreloadFormSubmitted(sender, payload);
  }

  handlePreloadFieldFocus(
    sender: unknown,
    payload: { origin?: unknown },
  ): { ok: boolean; matches: VaultOriginHint[] } {
    return this.authVault.handlePreloadFieldFocus(sender, payload);
  }

  respondToSaveOffer(input: {
    offerId: string;
    decision: "save" | "dismiss" | "never";
  }): { ok: boolean; action: string } {
    return this.authVault.respondToSaveOffer(input);
  }

  getOriginMatchesForTab(tabId?: string | null): { origin: string | null; matches: VaultOriginHint[] } {
    return this.authVault.getOriginMatchesForTab(tabId);
  }

  autofillCredential(input: { credentialId: string; tabId?: string | null }): { ok: boolean } {
    return this.authVault.autofillCredential(input);
  }

  async launch(input?: {
    viewport?: Partial<BrowserViewportConfig>;
  }): Promise<{
    instanceId: string;
    profileDir: string;
    viewport: BrowserViewportConfig;
  }> {
    this.ensureBrowserSession();
    this.layout.ensureAiHostWindow();
    if (input?.viewport) {
      this.viewport = {
        width: input.viewport.width ?? this.viewport.width,
        height: input.viewport.height ?? this.viewport.height,
        deviceScaleFactor:
          input.viewport.deviceScaleFactor ?? this.viewport.deviceScaleFactor,
        preset: input.viewport.preset ?? this.viewport.preset,
      };
    }
    if (!this.running) {
      this.running = true;
      this.instanceId = `electron-${crypto.randomUUID().slice(0, 8)}`;
    }
    return {
      instanceId: this.instanceId!,
      profileDir: this.profileDir,
      viewport: { ...this.viewport },
    };
  }

  async createIsolatedContext(spaceId: string): Promise<{ browserContextId: string }> {
    const browserContextId = `gs-browser-isolated-${spaceId}-${crypto.randomUUID().slice(0, 6)}`;
    // No `persist:` prefix => ephemeral in-memory Electron session.
    const isoSession = this.factory.sessionFromPartition(browserContextId);
    configureBrowserSession(isoSession, {
      downloadsDir: this.downloadsDir,
      tabByWebContents: this.tabByWebContents,
      emitBridgeEvent: (ev) => this.emitBridgeEvent(ev),
    });
    this.isolatedSessions.set(browserContextId, isoSession);
    return { browserContextId };
  }

  async disposeIsolatedContext(browserContextId: string): Promise<{ ok: true }> {
    const isoSession = this.isolatedSessions.get(browserContextId);
    this.isolatedSessions.delete(browserContextId);
    if (isoSession) {
      await isoSession.clearStorageData().catch(() => undefined);
    }
    return { ok: true };
  }

  async createTab(input: {
    spaceId: string;
    spaceKind: "user" | "agent";
    browserContextId?: string | null;
    url?: string;
    readOnly?: boolean;
  }): Promise<BrowserTabDescriptor> {
    return createManagedTab(this.lifecycleCtx(), input);
  }

  async closeTab(tabId: string): Promise<{ ok: true }> {
    return closeManagedTab(this.lifecycleCtx(), tabId);
  }

  async setWatchedTarget(input: {
    spaceId: string;
    tabId: string | null;
    readOnly: boolean;
  }): Promise<{ ok: true; attachedTabId: string | null; reparentMs: number }> {
    return setWatchedTabTarget(this.lifecycleCtx(), input);
  }

  async setTabReadOnly(tabId: string, readOnly: boolean): Promise<{ ok: true }> {
    return setManagedTabReadOnly(this.lifecycleCtx(), tabId, readOnly);
  }

  setSlotBounds(bounds: ElectronBrowserSlotBounds): boolean {
    return this.layout.setSlotBounds(bounds);
  }

  async freezeForOverlay(seq: number): Promise<ElectronBrowserFreezeResult> {
    return this.layout.freezeForOverlay(seq);
  }

  restoreFromOverlay(seq: number, bounds?: ElectronBrowserSlotBounds): boolean {
    return this.layout.restoreFromOverlay(seq, bounds);
  }

  setWindowHidden(hidden: boolean): void {
    this.layout.setWindowHidden(hidden);
  }

  setDevTools(args: ElectronBrowserDevToolsArgs): boolean {
    return this.layout.setDevTools(args);
  }

  async directAction(args: ElectronBrowserDirectActionArgs): Promise<{ ok: boolean }> {
    return executeDirectAction(this.navCtx(), args);
  }

  async navigate(input: { tabId: string; url: string }): Promise<BrowserTabDescriptor> {
    return navigateTab(this.navCtx(), input);
  }

  async reload(tabId: string): Promise<BrowserTabDescriptor> {
    return reloadTab(this.navCtx(), tabId);
  }

  async goBack(tabId: string): Promise<BrowserTabDescriptor> {
    return goBackTab(this.navCtx(), tabId);
  }

  async goForward(tabId: string): Promise<BrowserTabDescriptor> {
    return goForwardTab(this.navCtx(), tabId);
  }

  async setViewport(viewport: BrowserViewportConfig): Promise<{ viewport: BrowserViewportConfig }> {
    return setBrowserViewport(this.navCtx(), viewport);
  }

  async sendCdp(
    tabId: string | null,
    method: string,
    params?: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return sendCdpCommand(this.cdpCtx(), tabId, method, params);
  }

  async evaluate(input: {
    tabId: string;
    expression: string;
    awaitPromise?: boolean;
  }): Promise<{ type: string; value: unknown; exception: string | null }> {
    return evaluateInTab(this.cdpCtx(), input);
  }

  async getAllCookies(): Promise<{ cookies: BrowserCookieRecord[] }> {
    return getAllSessionCookies(this.ensureBrowserSession());
  }

  async clearAllCookies(): Promise<{ ok: true }> {
    return clearAllSessionCookies(this.ensureBrowserSession());
  }

  async setCookies(
    cookies: ReadonlyArray<BrowserCookieInput>,
    opts?: {
      signal?: AbortSignal;
      onProgress?: (processed: number, total: number) => void;
    },
  ): Promise<{ imported: number; skipped: number; warnings: string[] }> {
    return setSessionCookies(this.ensureBrowserSession(), cookies, opts);
  }

  reloadUserTabsAfterCookieImport(): number {
    return reloadUserTabsAfterCookieImport(this.tabs.values());
  }

  async importOriginLocalStorage(input: {
    origin: string;
    items: Array<{ name: string; value: string }>;
  }): Promise<{ ok: boolean }> {
    return importOriginLocalStorageToSession({
      input,
      tabs: this.tabs.values(),
      ensureBrowserSession: () => this.ensureBrowserSession(),
      ensureAiHostWindow: () => this.layout.ensureAiHostWindow(),
      factory: this.factory,
    });
  }

  async openLoginWindow(url?: string): Promise<{ ok: true; url: string }> {
    const sess = this.ensureBrowserSession();
    const targetUrl = normalizeNavigateUrl(url?.trim() || "about:blank");
    if (this.loginWindow && !this.loginWindow.isDestroyed()) {
      if (targetUrl !== "about:blank" && this.loginWindow.loadURL) {
        await this.loginWindow.loadURL(targetUrl).catch(() => undefined);
      }
      this.loginWindow.show();
      this.loginWindow.focus();
      return { ok: true, url: targetUrl };
    }
    const win = this.factory.createLoginWindow({
      width: 1120,
      height: 760,
      title: "GameStudio · 登录窗口",
      session: sess,
      show: !this.suppressPopupShow,
    });
    this.loginWindow = win;
    win.on("closed", () => {
      if (this.loginWindow === win) {
        this.loginWindow = null;
        void sess.cookies.flushStore().catch(() => undefined);
        this.emitBridgeEvent({ type: "login_window_closed" });
      }
    });
    if (win.loadURL) {
      await win.loadURL(targetUrl).catch(() => undefined);
    }
    return { ok: true, url: targetUrl };
  }

  async closeLoginWindow(): Promise<{ ok: true }> {
    const win = this.loginWindow;
    this.loginWindow = null;
    if (win && !win.isDestroyed()) {
      win.close();
    }
    if (this.browserSession) {
      await this.browserSession.cookies.flushStore().catch(() => undefined);
    }
    return { ok: true };
  }

  getSyncState(): {
    running: boolean;
    instanceId: string | null;
    devToolsOpen: boolean;
    watchedSpaceId: string;
    attachedTabId: string | null;
    viewport: BrowserViewportConfig;
    tabs: BrowserTabDescriptor[];
  } {
    return {
      running: this.running,
      instanceId: this.instanceId,
      devToolsOpen: this.layout.devToolsOpen,
      watchedSpaceId: this.watchedSpaceId,
      attachedTabId: this.layout.attachedTabId,
      viewport: { ...this.viewport },
      tabs: Array.from(this.tabs.values()).map((t) => serializeTab(t)),
    };
  }

  async flushCookies(): Promise<void> {
    if (this.browserSession) {
      await this.browserSession.cookies.flushStore().catch(() => undefined);
    }
  }

  async stopAll(): Promise<{ ok: true }> {
    this.authVault.clearAll();
    this.layout.stopDevTools();

    for (const tabId of Array.from(this.tabs.keys())) {
      await this.closeTab(tabId);
    }

    for (const popup of Array.from(this.popupWindows)) {
      this.popupWindows.delete(popup);
      try {
        if (!popup.isDestroyed()) popup.destroy();
      } catch {
        // ignore
      }
    }

    if (this.loginWindow) {
      const win = this.loginWindow;
      this.loginWindow = null;
      try {
        if (!win.isDestroyed()) win.destroy();
      } catch {
        // ignore
      }
    }

    for (const contextId of Array.from(this.isolatedSessions.keys())) {
      await this.disposeIsolatedContext(contextId);
    }

    this.layout.destroyAiHostAndReset();
    await this.flushCookies();
    this.running = false;
    this.instanceId = null;
    this.emitBridgeEvent({ type: "stopped" });
    this.emitUiEvent({ kind: "stopped" });
    return { ok: true };
  }

  async resetProfile(): Promise<{ ok: true; profileDir: string }> {
    await this.stopAll();
    const sess = this.ensureBrowserSession();
    await sess.clearStorageData().catch(() => undefined);
    await sess.clearCache().catch(() => undefined);
    await sess.cookies.flushStore().catch(() => undefined);
    return { ok: true, profileDir: this.profileDir };
  }

  async handleRpc(action: string, payload: Record<string, unknown> = {}): Promise<unknown> {
    return dispatchBrowserRpc(this, action, payload);
  }
}
