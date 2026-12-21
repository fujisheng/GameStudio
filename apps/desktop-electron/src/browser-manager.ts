import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  BaseWindow,
  BrowserWindow,
  Menu,
  WebContentsView,
  session,
  type MenuItemConstructorOptions,
} from "electron";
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

export interface BrowserViewportConfig {
  width: number;
  height: number;
  deviceScaleFactor: number;
  preset: "desktop" | "tablet" | "mobile";
}

export interface BrowserTabDescriptor {
  id: string;
  spaceId: string;
  browserContextId: string | null;
  title: string;
  url: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  readOnly: boolean;
}

export interface BrowserConsoleEvent {
  id: string;
  tabId: string;
  level: "log" | "info" | "warn" | "error" | "debug";
  text: string;
  source: string | null;
  timestamp: number;
}

export type BrowserBridgeEventPayload =
  | { type: "tab_updated"; tab: BrowserTabDescriptor }
  | { type: "tab_closed"; tabId: string; spaceId: string }
  | { type: "console"; entry: BrowserConsoleEvent }
  | {
      type: "dialog_opened";
      tabId: string;
      dialog: { type: string; message: string; defaultPrompt?: string; url?: string };
    }
  | { type: "dialog_closed"; tabId: string }
  | { type: "popup_created"; openerTabId: string; tab: BrowserTabDescriptor }
  | {
      type: "download";
      tabId: string | null;
      download: {
        url: string;
        suggestedFilename: string;
        savePath: string | null;
        state: "started" | "completed" | "canceled" | "failed";
      };
    }
  | { type: "devtools_changed"; open: boolean; tabId: string | null }
  | { type: "login_window_closed" }
  | { type: "stopped" };

export interface BrowserCookieRecord {
  name: string;
  value: string;
  domain?: string;
  path: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: "Strict" | "Lax" | "None";
}

export interface BrowserCookieInput {
  name: string;
  value: string;
  url?: string;
  domain?: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: "Strict" | "Lax" | "None";
}

export interface BrowserNativeImageLike {
  toPNG: () => Buffer;
  toJPEG?: (quality: number) => Buffer;
  getSize: () => { width: number; height: number };
}

export interface BrowserDebuggerLike {
  attach: (protocolVersion?: string) => void;
  detach: () => void;
  isAttached: () => boolean;
  sendCommand: (
    method: string,
    commandParams?: Record<string, unknown>,
  ) => Promise<unknown>;
  on: (event: string, listener: (...args: unknown[]) => void) => unknown;
}

export interface BrowserNavigationHistoryLike {
  canGoBack: () => boolean;
  canGoForward: () => boolean;
  goBack: () => void;
  goForward: () => void;
}

export interface BrowserWebContentsLike {
  loadURL: (url: string) => Promise<void>;
  getURL: () => string;
  getTitle: () => string;
  isDestroyed: () => boolean;
  isLoading: () => boolean;
  reload: () => void;
  stop: () => void;
  focus: () => void;
  invalidate: () => void;
  close: (opts?: { waitForBeforeUnload?: boolean }) => void;
  setZoomFactor: (factor: number) => void;
  executeJavaScript: (code: string, userGesture?: boolean) => Promise<unknown>;
  capturePage: (rect?: { x: number; y: number; width: number; height: number }) => Promise<BrowserNativeImageLike>;
  setDevToolsWebContents: (devToolsWebContents: BrowserWebContentsLike) => void;
  openDevTools: (options?: { mode?: "left" | "right" | "bottom" | "undocked" | "detach"; activate?: boolean }) => void;
  closeDevTools: () => void;
  inspectElement: (x: number, y: number) => void;
  setWindowOpenHandler: (handler: (details: { url: string }) => unknown) => void;
  on: (event: string, listener: (...args: unknown[]) => void) => unknown;
  navigationHistory?: BrowserNavigationHistoryLike;
  canGoBack?: () => boolean;
  canGoForward?: () => boolean;
  goBack?: () => void;
  goForward?: () => void;
  copy?: () => void;
  cut?: () => void;
  paste?: () => void;
  debugger: BrowserDebuggerLike;
}

export interface BrowserViewLike {
  webContents: BrowserWebContentsLike;
  setBounds: (bounds: { x: number; y: number; width: number; height: number }) => void;
  getBounds: () => { x: number; y: number; width: number; height: number };
  setBorderRadius?: (radius: number) => void;
  setVisible?: (visible: boolean) => void;
  setBackgroundColor?: (color: string) => void;
}

export interface BrowserContentViewLike {
  addChildView: (view: BrowserViewLike, index?: number) => void;
  removeChildView: (view: BrowserViewLike) => void;
}

export interface BrowserWindowLike {
  contentView: BrowserContentViewLike;
  isDestroyed: () => boolean;
  setIgnoreMouseEvents?: (ignore: boolean) => void;
  showInactive: () => void;
  show: () => void;
  focus: () => void;
  close: () => void;
  destroy: () => void;
  loadURL?: (url: string) => Promise<void>;
  on: (event: string, listener: (...args: unknown[]) => void) => unknown;
  getNativeWindowHandle?: () => Buffer;
}

export interface BrowserSessionLike {
  getUserAgent: () => string;
  setUserAgent: (userAgent: string) => void;
  cookies: {
    get: (filter: Record<string, unknown>) => Promise<Array<Record<string, unknown>>>;
    set: (details: Record<string, unknown>) => Promise<void>;
    remove: (url: string, name: string) => Promise<void>;
    flushStore: () => Promise<void>;
  };
  clearStorageData: (options?: Record<string, unknown>) => Promise<void>;
  clearCache: () => Promise<void>;
  setPermissionRequestHandler?: (
    handler: (
      webContents: unknown,
      permission: string,
      callback: (permissionGranted: boolean) => void,
    ) => void,
  ) => void;
  on?: (event: string, listener: (...args: unknown[]) => void) => unknown;
}

export interface ElectronBrowserRuntimeFactory {
  sessionFromPath: (profileDir: string) => BrowserSessionLike;
  sessionFromPartition: (partition: string) => BrowserSessionLike;
  createHostWindow: (opts: {
    show: false;
    width: number;
    height: number;
    opacity: 0;
    focusable: false;
    skipTaskbar: true;
    frame: false;
    hasShadow: false;
  }) => BrowserWindowLike;
  createLoginWindow: (opts: {
    width: number;
    height: number;
    title: string;
    session: BrowserSessionLike;
    show: boolean;
  }) => BrowserWindowLike;
  createWebContentsView: (opts: {
    session?: BrowserSessionLike;
    backgroundThrottling: boolean;
  }) => BrowserViewLike;
  showContextMenu?: (items: MenuItemConstructorOptions[]) => void;
}

export interface ElectronBrowserHostAccess {
  getMainWindow: () => BrowserWindowLike | null;
  getNativeWindowHandle: () => Buffer | null;
  bringUnitySurfaceToFront?: (nativeHandle: Buffer | null) => boolean;
  onUiEvent?: (event: ElectronBrowserUiEvent) => void;
}

interface ManagedTab {
  id: string;
  spaceId: string;
  spaceKind: "user" | "agent";
  browserContextId: string | null;
  session: BrowserSessionLike;
  view: BrowserViewLike;
  title: string;
  url: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  readOnly: boolean;
  debuggerAttached: boolean;
  domainsEnabled: boolean;
  debuggerListenersBound: boolean;
  prewarmed: boolean;
}

const DEFAULT_VIEWPORT: BrowserViewportConfig = {
  width: 1280,
  height: 800,
  deviceScaleFactor: 1,
  preset: "desktop",
};

const USER_SAFE_PERMISSIONS = new Set([
  "clipboard-read",
  "clipboard-sanitized-write",
  "fullscreen",
  "pointerLock",
]);

export function stripElectronUserAgent(rawUa: string): string {
  return rawUa
    .replace(/\s*Electron\/[^\s]+/gi, "")
    .replace(/\s*GameStudio\/[^\s]+/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function normalizeNavigateUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "about:blank";
  if (/^(https?:|about:|data:|file:)/i.test(trimmed)) return trimmed;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(\/|$)/i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  return `https://${trimmed}`;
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

function formatCdpRemoteObject(arg: Record<string, unknown>): string {
  if (arg.value !== undefined) {
    return typeof arg.value === "string" ? arg.value : JSON.stringify(arg.value);
  }
  if (typeof arg.description === "string") return arg.description;
  if (typeof arg.unserializableValue === "string") return arg.unserializableValue;
  return String(arg.type ?? "unknown");
}

function toElectronSameSite(
  raw?: "Strict" | "Lax" | "None",
): "strict" | "lax" | "no_restriction" | undefined {
  if (raw === "Strict") return "strict";
  if (raw === "Lax") return "lax";
  if (raw === "None") return "no_restriction";
  return undefined;
}

function fromElectronSameSite(
  raw: unknown,
): "Strict" | "Lax" | "None" | undefined {
  if (raw === "strict" || raw === "Strict") return "Strict";
  if (raw === "lax" || raw === "Lax") return "Lax";
  if (raw === "no_restriction" || raw === "None") return "None";
  return undefined;
}

function buildCookieUrl(cookie: BrowserCookieInput): string | null {
  if (cookie.url && /^https?:\/\//i.test(cookie.url)) {
    return cookie.url;
  }
  const rawDomain = (cookie.domain ?? "").trim();
  if (!rawDomain) return null;
  const host = rawDomain.replace(/^\./, "");
  const scheme = cookie.secure ? "https" : "http";
  const cookiePath = cookie.path && cookie.path.startsWith("/") ? cookie.path : "/";
  return `${scheme}://${host}${cookiePath}`;
}

function createDefaultRuntimeFactory(): ElectronBrowserRuntimeFactory {
  return {
    sessionFromPath: (profileDir) =>
      session.fromPath(profileDir) as unknown as BrowserSessionLike,
    sessionFromPartition: (partition) =>
      session.fromPartition(partition) as unknown as BrowserSessionLike,
    createHostWindow: (opts) =>
      new BaseWindow(opts) as unknown as BrowserWindowLike,
    createLoginWindow: (opts) => {
      const win = new BrowserWindow({
        width: opts.width,
        height: opts.height,
        title: opts.title,
        show: opts.show,
        webPreferences: {
          session: opts.session as unknown as Electron.Session,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      return win as unknown as BrowserWindowLike;
    },
    createWebContentsView: (opts) =>
      new WebContentsView({
        webPreferences: {
          ...(opts.session ? { session: opts.session as unknown as Electron.Session } : {}),
          backgroundThrottling: opts.backgroundThrottling,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      }) as unknown as BrowserViewLike,
    showContextMenu: (items) => {
      Menu.buildFromTemplate(items).popup();
    },
  };
}

export class ElectronBrowserManager {
  readonly profileDir: string;
  readonly downloadsDir: string;
  private readonly factory: ElectronBrowserRuntimeFactory;
  private readonly host: ElectronBrowserHostAccess;
  private readonly suppressPopupShow: boolean;

  private browserSession: BrowserSessionLike | null = null;
  private sessionConfigured = false;
  private isolatedSessions = new Map<string, BrowserSessionLike>();
  private aiHostWindow: BrowserWindowLike | null = null;
  private loginWindow: BrowserWindowLike | null = null;
  private popupWindows = new Set<BrowserWindowLike>();
  private tabs = new Map<string, ManagedTab>();

  private attachedTabId: string | null = null;
  private watchedSpaceId = "space-user";
  private slotBounds: ElectronBrowserSlotBounds = {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    borderRadius: 10,
    visible: false,
  };
  private devToolsBounds: ElectronBrowserSlotBounds = {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    visible: false,
  };
  private devToolsView: BrowserViewLike | null = null;
  private devToolsOpen = false;
  private devToolsTargetTabId: string | null = null;
  private overlayFrozen = false;
  private lastOverlaySeq = 0;
  private windowHidden = false;
  private running = false;
  private instanceId: string | null = null;
  private viewport: BrowserViewportConfig = { ...DEFAULT_VIEWPORT };
  private eventListeners = new Set<(event: BrowserBridgeEventPayload) => void>();
  private tabByWebContents = new WeakMap<object, ManagedTab>();

  constructor(opts: {
    userDataDir: string;
    host: ElectronBrowserHostAccess;
    factory?: ElectronBrowserRuntimeFactory;
    suppressPopupShow?: boolean;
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
        // ignore listener errors
      }
    }
  }

  private emitUiEvent(event: ElectronBrowserUiEvent): void {
    try {
      this.host.onUiEvent?.(event);
    } catch {
      // ignore ui event errors
    }
  }

  isRunning(): boolean {
    return this.running;
  }

  isDevToolsOpen(): boolean {
    return this.devToolsOpen;
  }

  getInstanceId(): string | null {
    return this.instanceId;
  }

  getSlotBounds(): ElectronBrowserSlotBounds {
    return { ...this.slotBounds };
  }

  private ensureBrowserSession(): BrowserSessionLike {
    if (!this.browserSession) {
      fs.mkdirSync(this.profileDir, { recursive: true });
      this.browserSession = this.factory.sessionFromPath(this.profileDir);
    }
    if (!this.sessionConfigured) {
      this.sessionConfigured = true;
      this.configureSession(this.browserSession);
    }
    return this.browserSession;
  }

  private configureSession(sess: BrowserSessionLike): void {
    const cleanUa = stripElectronUserAgent(sess.getUserAgent());
    if (cleanUa) {
      sess.setUserAgent(cleanUa);
    }
    sess.setPermissionRequestHandler?.((wc, permission, callback) => {
      const tab = wc && typeof wc === "object" ? this.tabByWebContents.get(wc) : undefined;
      if (tab && tab.spaceKind === "agent" && tab.readOnly) {
        callback(false);
        return;
      }
      callback(USER_SAFE_PERMISSIONS.has(permission));
    });
    sess.on?.("will-download", (_ev, itemRaw, wcRaw) => {
      const item = itemRaw as {
        getFilename?: () => string;
        getURL?: () => string;
        setSavePath?: (savePath: string) => void;
        once?: (event: string, listener: (...args: unknown[]) => void) => void;
      } | null;
      if (!item || typeof item.setSavePath !== "function") return;
      try {
        fs.mkdirSync(this.downloadsDir, { recursive: true });
        const rawName = path.basename(item.getFilename?.() || `download-${Date.now()}`);
        const safeName = rawName.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_") || `download-${Date.now()}`;
        const savePath = path.join(this.downloadsDir, safeName);
        const downloadUrl = item.getURL?.() || "";
        const sourceTab =
          wcRaw && typeof wcRaw === "object" ? this.tabByWebContents.get(wcRaw) : undefined;
        item.setSavePath(savePath);
        this.emitBridgeEvent({
          type: "download",
          tabId: sourceTab?.id ?? null,
          download: {
            url: downloadUrl,
            suggestedFilename: safeName,
            savePath,
            state: "started",
          },
        });
        item.once?.("done", (_doneEv, stateRaw) => {
          const doneState =
            stateRaw === "completed" ? "completed" : stateRaw === "cancelled" ? "canceled" : "failed";
          this.emitBridgeEvent({
            type: "download",
            tabId: sourceTab?.id ?? null,
            download: {
              url: downloadUrl,
              suggestedFilename: safeName,
              savePath,
              state: doneState,
            },
          });
        });
      } catch {
        // ignore download save path failures
      }
    });
  }

  private ensureAiHostWindow(): BrowserWindowLike {
    if (this.aiHostWindow && !this.aiHostWindow.isDestroyed()) {
      return this.aiHostWindow;
    }
    // CRITICAL (Electron 45 POC): NEVER use show:false BaseWindow without opacity:0 + showInactive(),
    // otherwise Chromium throttles rAF to 0 FPS on parked WebContentsViews.
    const hostWin = this.factory.createHostWindow({
      show: false,
      width: Math.max(320, this.viewport.width),
      height: Math.max(240, this.viewport.height),
      opacity: 0,
      focusable: false,
      skipTaskbar: true,
      frame: false,
      hasShadow: false,
    });
    hostWin.setIgnoreMouseEvents?.(true);
    hostWin.showInactive();
    this.aiHostWindow = hostWin;
    return hostWin;
  }

  private parkView(tab: ManagedTab): void {
    const mainWin = this.host.getMainWindow();
    if (mainWin && !mainWin.isDestroyed()) {
      try {
        mainWin.contentView.removeChildView(tab.view);
      } catch {
        // ignore if not attached to mainWindow
      }
    }
    const hostWin = this.ensureAiHostWindow();
    try {
      hostWin.contentView.removeChildView(tab.view);
    } catch {
      // ignore if not attached to hostWin
    }
    hostWin.contentView.addChildView(tab.view);
    tab.view.setBounds({
      x: 0,
      y: 0,
      width: Math.max(320, this.viewport.width),
      height: Math.max(240, this.viewport.height),
    });
    tab.view.setVisible?.(true);
  }

  private shouldShowAttachedView(): boolean {
    return (
      !this.overlayFrozen &&
      !this.windowHidden &&
      this.slotBounds.visible &&
      this.slotBounds.width > 0 &&
      this.slotBounds.height > 0
    );
  }

  private applySlotBoundsToView(view: BrowserViewLike, bounds: ElectronBrowserSlotBounds, visible: boolean): void {
    if (visible && bounds.width > 0 && bounds.height > 0) {
      view.setBorderRadius?.(bounds.borderRadius ?? 10);
      view.setBounds({
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.round(bounds.width),
        height: Math.round(bounds.height),
      });
      view.setVisible?.(true);
      view.webContents.invalidate();
    } else {
      view.setVisible?.(false);
    }
  }

  private bringUnityToFrontIfNeeded(): void {
    const handle = this.host.getNativeWindowHandle();
    if (handle) {
      this.host.bringUnitySurfaceToFront?.(handle);
    }
  }

  private serializeTab(tab: ManagedTab): BrowserTabDescriptor {
    return {
      id: tab.id,
      spaceId: tab.spaceId,
      browserContextId: tab.browserContextId,
      title: tab.title,
      url: tab.url,
      loading: tab.loading,
      canGoBack: tab.canGoBack,
      canGoForward: tab.canGoForward,
      readOnly: tab.readOnly,
    };
  }

  private syncTabMeta(tab: ManagedTab): void {
    const wc = tab.view.webContents;
    if (wc.isDestroyed()) return;
    try {
      const u = wc.getURL();
      if (u) tab.url = u;
      const t = wc.getTitle();
      if (t) tab.title = t;
      tab.loading = wc.isLoading();
      if (wc.navigationHistory) {
        tab.canGoBack = wc.navigationHistory.canGoBack();
        tab.canGoForward = wc.navigationHistory.canGoForward();
      } else {
        tab.canGoBack = Boolean(wc.canGoBack?.());
        tab.canGoForward = Boolean(wc.canGoForward?.());
      }
    } catch {
      // ignore transient navigation inspection errors
    }
    const serialized = this.serializeTab(tab);
    this.emitBridgeEvent({ type: "tab_updated", tab: serialized });
    this.emitUiEvent({ kind: "tab_updated", payload: serialized as unknown as Record<string, unknown> });
  }

  private bindTabEvents(tab: ManagedTab): void {
    const wc = tab.view.webContents;
    const onMetaEvent = () => this.syncTabMeta(tab);
    wc.on("did-start-loading", () => {
      tab.loading = true;
      this.syncTabMeta(tab);
    });
    wc.on("did-stop-loading", () => {
      tab.loading = false;
      this.syncTabMeta(tab);
    });
    wc.on("did-navigate", onMetaEvent);
    wc.on("did-navigate-in-page", onMetaEvent);
    wc.on("page-title-updated", (_ev, title) => {
      if (typeof title === "string" && title.trim()) {
        tab.title = title.trim();
      }
      this.syncTabMeta(tab);
    });

    wc.setWindowOpenHandler((details) => {
      if (tab.spaceKind === "agent") {
        // AI 后台空间弹窗收敛为同空间后台标签页，零 OS 弹窗与零焦点抢占
        const popupUrl = typeof details.url === "string" && details.url.trim()
          ? details.url.trim()
          : "about:blank";
        void this.createTab({
          spaceId: tab.spaceId,
          spaceKind: "agent",
          browserContextId: tab.browserContextId,
          url: popupUrl,
          readOnly: tab.readOnly,
        })
          .then((createdTab) => {
            this.emitBridgeEvent({
              type: "popup_created",
              openerTabId: tab.id,
              tab: createdTab,
            });
          })
          .catch(() => undefined);
        return { action: "deny" };
      }
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          width: 520,
          height: 640,
          show: !this.suppressPopupShow,
          title: details.url ? `OAuth: ${details.url}` : "GameStudio Browser",
          webPreferences: {
            session: tab.session,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      };
    });

    wc.on("did-create-window", (childWinRaw) => {
      const childWin = childWinRaw as BrowserWindowLike;
      if (!childWin) return;
      this.popupWindows.add(childWin);
      childWin.on("closed", () => {
        this.popupWindows.delete(childWin);
      });
    });

    wc.on("context-menu", (_ev, paramsRaw) => {
      if (tab.readOnly || !this.factory.showContextMenu) return;
      const params = (paramsRaw ?? {}) as { x?: number; y?: number; linkURL?: string };
      const x = typeof params.x === "number" ? params.x : 0;
      const y = typeof params.y === "number" ? params.y : 0;
      const items: MenuItemConstructorOptions[] = [
        {
          label: "后退",
          enabled: tab.canGoBack,
          click: () => {
            void this.goBack(tab.id).catch(() => undefined);
          },
        },
        {
          label: "前进",
          enabled: tab.canGoForward,
          click: () => {
            void this.goForward(tab.id).catch(() => undefined);
          },
        },
        {
          label: "重新加载",
          click: () => {
            void this.reload(tab.id).catch(() => undefined);
          },
        },
        { type: "separator" },
        { label: "剪切", role: "cut" },
        { label: "复制", role: "copy" },
        { label: "粘贴", role: "paste" },
        { type: "separator" },
        {
          label: "检查元素",
          click: () => {
            if (!this.devToolsOpen) {
              this.setDevTools({ open: true });
            }
            if (!wc.isDestroyed()) {
              wc.inspectElement(x, y);
            }
          },
        },
      ];
      this.factory.showContextMenu(items);
    });
  }

  private async ensurePrewarmed(tab: ManagedTab): Promise<void> {
    if (tab.prewarmed) return;
    // CRITICAL (Electron 45 POC): Load about:blank before debugger.attach("1.3") + Page.enable
    // to prevent Page.enable from hanging indefinitely.
    await tab.view.webContents.loadURL("about:blank");
    tab.prewarmed = true;
  }

  private async ensureDebuggerAttached(tab: ManagedTab): Promise<void> {
    const wc = tab.view.webContents;
    if (wc.isDestroyed()) {
      throw new Error(`Tab '${tab.id}' webContents is destroyed`);
    }
    await this.ensurePrewarmed(tab);
    if (!tab.debuggerListenersBound) {
      tab.debuggerListenersBound = true;
      wc.debugger.on("detach", () => {
        tab.debuggerAttached = false;
        tab.domainsEnabled = false;
      });
      wc.debugger.on("message", (_ev, methodRaw, paramsRaw) => {
        const method = String(methodRaw ?? "");
        const params = (paramsRaw ?? {}) as Record<string, unknown>;
        if (method === "Runtime.consoleAPICalled") {
          const rawType = String(params.type ?? "log");
          const level: BrowserConsoleEvent["level"] =
            rawType === "warning"
              ? "warn"
              : rawType === "error" || rawType === "assert"
                ? "error"
                : rawType === "info"
                  ? "info"
                  : rawType === "debug"
                    ? "debug"
                    : "log";
          const args = Array.isArray(params.args)
            ? (params.args as Array<Record<string, unknown>>)
            : [];
          const text = args.map(formatCdpRemoteObject).join(" ").trim();
          if (text) {
            this.emitBridgeEvent({
              type: "console",
              entry: {
                id: `con-${crypto.randomUUID().slice(0, 8)}`,
                tabId: tab.id,
                level,
                text: text.slice(0, 2000),
                source: "console",
                timestamp: Date.now(),
              },
            });
          }
          return;
        }
        if (method === "Runtime.exceptionThrown") {
          const details = (params.exceptionDetails ?? {}) as {
            text?: string;
            exception?: { description?: string };
          };
          const text =
            details.exception?.description ?? details.text ?? "Uncaught runtime exception";
          this.emitBridgeEvent({
            type: "console",
            entry: {
              id: `con-${crypto.randomUUID().slice(0, 8)}`,
              tabId: tab.id,
              level: "error",
              text: text.slice(0, 2000),
              source: "exception",
              timestamp: Date.now(),
            },
          });
          return;
        }
        if (method === "Page.javascriptDialogOpening") {
          this.emitBridgeEvent({
            type: "dialog_opened",
            tabId: tab.id,
            dialog: {
              type: String(params.type ?? "alert"),
              message: String(params.message ?? ""),
              ...(typeof params.defaultPrompt === "string"
                ? { defaultPrompt: params.defaultPrompt }
                : {}),
              ...(typeof params.url === "string" ? { url: params.url } : {}),
            },
          });
          return;
        }
        if (method === "Page.javascriptDialogClosed") {
          this.emitBridgeEvent({
            type: "dialog_closed",
            tabId: tab.id,
          });
        }
      });
    }

    if (!tab.debuggerAttached || !wc.debugger.isAttached()) {
      wc.debugger.attach("1.3");
      tab.debuggerAttached = true;
      tab.domainsEnabled = false;
    }

    if (!tab.domainsEnabled) {
      tab.domainsEnabled = true;
      await Promise.allSettled([
        wc.debugger.sendCommand("Page.enable"),
        wc.debugger.sendCommand("Runtime.enable"),
        wc.debugger.sendCommand("DOM.enable"),
        wc.debugger.sendCommand("Accessibility.enable"),
      ]);
      if (tab.readOnly && this.attachedTabId === tab.id) {
        await wc.debugger
          .sendCommand("Input.setIgnoreInputEvents", { ignore: true })
          .catch(() => undefined);
      }
      await this.applyViewportMetricsToTab(tab).catch(() => undefined);
    }
  }

  private async applyViewportMetricsToTab(tab: ManagedTab): Promise<void> {
    if (!tab.debuggerAttached) return;
    if (this.viewport.preset === "desktop") {
      // Clear override so Electron right-dock WebContentsView renders natively at Retina 2x DPR.
      await tab.view.webContents.debugger
        .sendCommand("Emulation.clearDeviceMetricsOverride")
        .catch(() => undefined);
      return;
    }
    await tab.view.webContents.debugger.sendCommand("Emulation.setDeviceMetricsOverride", {
      width: this.viewport.width,
      height: this.viewport.height,
      deviceScaleFactor: this.viewport.deviceScaleFactor,
      mobile: this.viewport.preset === "mobile",
    });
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

  async launch(input?: {
    viewport?: Partial<BrowserViewportConfig>;
  }): Promise<{
    instanceId: string;
    profileDir: string;
    viewport: BrowserViewportConfig;
  }> {
    this.ensureBrowserSession();
    this.ensureAiHostWindow();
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
    this.configureSession(isoSession);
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
    await this.launch();
    const sess =
      input.browserContextId && this.isolatedSessions.has(input.browserContextId)
        ? this.isolatedSessions.get(input.browserContextId)!
        : this.ensureBrowserSession();
    const view = this.factory.createWebContentsView({
      session: sess,
      backgroundThrottling: false,
    });
    const tabId = `tab-e-${crypto.randomUUID().slice(0, 8)}`;
    const readOnly = input.readOnly ?? input.spaceKind === "agent";
    const tab: ManagedTab = {
      id: tabId,
      spaceId: input.spaceId,
      spaceKind: input.spaceKind,
      browserContextId: input.browserContextId ?? null,
      session: sess,
      view,
      title: input.url && input.url !== "about:blank" ? input.url : "新标签页",
      url: "about:blank",
      loading: false,
      canGoBack: false,
      canGoForward: false,
      readOnly,
      debuggerAttached: false,
      domainsEnabled: false,
      debuggerListenersBound: false,
      prewarmed: false,
    };
    this.tabs.set(tabId, tab);
    this.tabByWebContents.set(view.webContents as unknown as object, tab);
    this.bindTabEvents(tab);
    this.parkView(tab);

    // Pre-warm about:blank and attach CDP debugger before navigating to target URL.
    await this.ensurePrewarmed(tab);
    await this.ensureDebuggerAttached(tab);

    const targetUrl = normalizeNavigateUrl(input.url?.trim() || "about:blank");
    if (targetUrl !== "about:blank") {
      await this.navigate({ tabId, url: targetUrl });
    }
    return this.serializeTab(tab);
  }

  async closeTab(tabId: string): Promise<{ ok: true }> {
    const tab = this.tabs.get(tabId);
    if (!tab) return { ok: true };
    this.tabs.delete(tabId);
    if (this.devToolsTargetTabId === tabId) {
      this.closeDevToolsInternal();
    }
    if (this.attachedTabId === tabId) {
      this.attachedTabId = null;
    }
    const mainWin = this.host.getMainWindow();
    if (mainWin && !mainWin.isDestroyed()) {
      try {
        mainWin.contentView.removeChildView(tab.view);
      } catch {
        // ignore
      }
    }
    if (this.aiHostWindow && !this.aiHostWindow.isDestroyed()) {
      try {
        this.aiHostWindow.contentView.removeChildView(tab.view);
      } catch {
        // ignore
      }
    }
    try {
      if (tab.view.webContents.debugger.isAttached()) {
        tab.view.webContents.debugger.detach();
      }
    } catch {
      // ignore
    }
    try {
      if (!tab.view.webContents.isDestroyed()) {
        tab.view.webContents.close();
      }
    } catch {
      // ignore
    }
    this.emitBridgeEvent({ type: "tab_closed", tabId: tab.id, spaceId: tab.spaceId });
    return { ok: true };
  }

  async setWatchedTarget(input: {
    spaceId: string;
    tabId: string | null;
    readOnly: boolean;
  }): Promise<{ ok: true; attachedTabId: string | null; reparentMs: number }> {
    const t0 = performance.now();
    this.watchedSpaceId = input.spaceId;
    const prevTab = this.attachedTabId ? this.tabs.get(this.attachedTabId) : undefined;
    const nextTab = input.tabId ? this.tabs.get(input.tabId) : undefined;

    if (prevTab && prevTab.id !== nextTab?.id) {
      this.parkView(prevTab);
      if (prevTab.debuggerAttached && !prevTab.view.webContents.isDestroyed()) {
        await prevTab.view.webContents.debugger
          .sendCommand("Input.setIgnoreInputEvents", { ignore: false })
          .catch(() => undefined);
      }
    }

    if (!nextTab) {
      this.attachedTabId = null;
      if (this.devToolsOpen) {
        this.closeDevToolsInternal();
      }
      return {
        ok: true,
        attachedTabId: null,
        reparentMs: Math.round((performance.now() - t0) * 1000) / 1000,
      };
    }

    const mainWin = this.host.getMainWindow();
    if (mainWin && !mainWin.isDestroyed()) {
      if (this.aiHostWindow && !this.aiHostWindow.isDestroyed()) {
        try {
          this.aiHostWindow.contentView.removeChildView(nextTab.view);
        } catch {
          // ignore
        }
      }
      try {
        mainWin.contentView.removeChildView(nextTab.view);
      } catch {
        // ignore
      }
      mainWin.contentView.addChildView(nextTab.view);
      this.applySlotBoundsToView(
        nextTab.view,
        this.slotBounds,
        this.shouldShowAttachedView(),
      );
      this.bringUnityToFrontIfNeeded();
    }

    this.attachedTabId = nextTab.id;
    await this.setTabReadOnly(nextTab.id, input.readOnly);

    if (this.devToolsOpen && this.devToolsTargetTabId !== nextTab.id) {
      this.attachDevToolsToTab(nextTab);
    }
    return {
      ok: true,
      attachedTabId: nextTab.id,
      reparentMs: Math.round((performance.now() - t0) * 1000) / 1000,
    };
  }

  async setTabReadOnly(tabId: string, readOnly: boolean): Promise<{ ok: true }> {
    const tab = this.getTabOrThrow(tabId);
    tab.readOnly = readOnly;
    await this.ensureDebuggerAttached(tab);
    const effectiveIgnore = readOnly && this.attachedTabId === tab.id;
    await tab.view.webContents.debugger
      .sendCommand("Input.setIgnoreInputEvents", { ignore: effectiveIgnore })
      .catch(() => undefined);
    this.syncTabMeta(tab);
    return { ok: true };
  }

  setSlotBounds(bounds: ElectronBrowserSlotBounds): boolean {
    this.slotBounds = {
      x: Number.isFinite(bounds.x) ? bounds.x : 0,
      y: Number.isFinite(bounds.y) ? bounds.y : 0,
      width: Number.isFinite(bounds.width) ? Math.max(0, bounds.width) : 0,
      height: Number.isFinite(bounds.height) ? Math.max(0, bounds.height) : 0,
      borderRadius: bounds.borderRadius ?? this.slotBounds.borderRadius ?? 10,
      visible: Boolean(bounds.visible),
    };
    const activeTab = this.attachedTabId ? this.tabs.get(this.attachedTabId) : undefined;
    if (activeTab) {
      this.applySlotBoundsToView(
        activeTab.view,
        this.slotBounds,
        this.shouldShowAttachedView(),
      );
    }
    return true;
  }

  async freezeForOverlay(seq: number): Promise<ElectronBrowserFreezeResult> {
    if (seq < this.lastOverlaySeq) {
      return { ok: false, dataUrl: null, width: 0, height: 0, seq };
    }
    this.lastOverlaySeq = seq;
    const activeTab = this.attachedTabId ? this.tabs.get(this.attachedTabId) : undefined;
    let dataUrl: string | null = null;
    let width = 0;
    let height = 0;
    if (activeTab && !activeTab.view.webContents.isDestroyed()) {
      try {
        const img = await activeTab.view.webContents.capturePage();
        const size = img.getSize();
        width = size.width;
        height = size.height;
        if (typeof img.toJPEG === "function") {
          const jpg = img.toJPEG(82);
          if (jpg.length > 0) {
            dataUrl = `data:image/jpeg;base64,${jpg.toString("base64")}`;
          }
        } else {
          const png = img.toPNG();
          if (png.length > 0) {
            dataUrl = `data:image/png;base64,${png.toString("base64")}`;
          }
        }
      } catch {
        // still hide native view to prevent z-order penetration
      }
    }
    // Race guard: if a newer restore arrived while capturePage() was awaiting, do NOT hide.
    if (seq < this.lastOverlaySeq) {
      return { ok: false, dataUrl: null, width: 0, height: 0, seq };
    }
    this.overlayFrozen = true;
    if (activeTab) {
      activeTab.view.setVisible?.(false);
    }
    if (this.devToolsView) {
      this.devToolsView.setVisible?.(false);
    }
    return { ok: true, dataUrl, width, height, seq };
  }

  restoreFromOverlay(seq: number, bounds?: ElectronBrowserSlotBounds): boolean {
    if (seq < this.lastOverlaySeq) {
      return false;
    }
    this.lastOverlaySeq = seq;
    this.overlayFrozen = false;
    if (bounds) {
      this.slotBounds = {
        ...this.slotBounds,
        ...bounds,
      };
    }
    const activeTab = this.attachedTabId ? this.tabs.get(this.attachedTabId) : undefined;
    if (activeTab) {
      this.applySlotBoundsToView(
        activeTab.view,
        this.slotBounds,
        this.shouldShowAttachedView(),
      );
    }
    if (this.devToolsOpen && this.devToolsView) {
      const showDt =
        !this.windowHidden &&
        this.devToolsBounds.visible &&
        this.devToolsBounds.width > 0 &&
        this.devToolsBounds.height > 0;
      this.applySlotBoundsToView(this.devToolsView, this.devToolsBounds, showDt);
    }
    return true;
  }

  setWindowHidden(hidden: boolean): void {
    this.windowHidden = hidden;
    const activeTab = this.attachedTabId ? this.tabs.get(this.attachedTabId) : undefined;
    if (activeTab) {
      this.applySlotBoundsToView(
        activeTab.view,
        this.slotBounds,
        this.shouldShowAttachedView(),
      );
    }
    if (this.devToolsView && this.devToolsOpen) {
      this.applySlotBoundsToView(
        this.devToolsView,
        this.devToolsBounds,
        !hidden && !this.overlayFrozen && this.devToolsBounds.visible,
      );
    }
  }

  private attachDevToolsToTab(tab: ManagedTab): void {
    const mainWin = this.host.getMainWindow();
    if (!mainWin || mainWin.isDestroyed() || tab.view.webContents.isDestroyed()) return;
    if (!this.devToolsView) {
      this.devToolsView = this.factory.createWebContentsView({
        backgroundThrottling: false,
      });
    }
    try {
      mainWin.contentView.removeChildView(this.devToolsView);
    } catch {
      // ignore
    }
    mainWin.contentView.addChildView(this.devToolsView);
    const showDt =
      !this.overlayFrozen &&
      !this.windowHidden &&
      this.devToolsBounds.visible &&
      this.devToolsBounds.width > 0 &&
      this.devToolsBounds.height > 0;
    this.applySlotBoundsToView(this.devToolsView, this.devToolsBounds, showDt);
    this.bringUnityToFrontIfNeeded();

    if (this.devToolsTargetTabId && this.devToolsTargetTabId !== tab.id) {
      const prev = this.tabs.get(this.devToolsTargetTabId);
      if (prev && !prev.view.webContents.isDestroyed()) {
        try {
          prev.view.webContents.closeDevTools();
        } catch {
          // ignore
        }
      }
    }
    this.devToolsTargetTabId = tab.id;
    tab.view.webContents.setDevToolsWebContents(this.devToolsView.webContents);
    tab.view.webContents.openDevTools({ mode: "detach" });
    this.devToolsOpen = true;
    this.emitBridgeEvent({ type: "devtools_changed", open: true, tabId: tab.id });
    this.emitUiEvent({ kind: "devtools_changed", payload: { open: true, tabId: tab.id } });
  }

  private closeDevToolsInternal(): void {
    const prevTab = this.devToolsTargetTabId
      ? this.tabs.get(this.devToolsTargetTabId)
      : undefined;
    if (prevTab && !prevTab.view.webContents.isDestroyed()) {
      try {
        prevTab.view.webContents.closeDevTools();
      } catch {
        // ignore
      }
    }
    const mainWin = this.host.getMainWindow();
    if (this.devToolsView && mainWin && !mainWin.isDestroyed()) {
      try {
        mainWin.contentView.removeChildView(this.devToolsView);
      } catch {
        // ignore
      }
    }
    if (this.devToolsView) {
      this.devToolsView.setVisible?.(false);
    }
    const wasOpen = this.devToolsOpen;
    this.devToolsOpen = false;
    this.devToolsTargetTabId = null;
    if (prevTab && !prevTab.view.webContents.isDestroyed()) {
      // Defensive re-attach if closing DevTools detached CDP debugger.
      if (!prevTab.view.webContents.debugger.isAttached()) {
        prevTab.debuggerAttached = false;
        prevTab.domainsEnabled = false;
        void this.ensureDebuggerAttached(prevTab).catch(() => undefined);
      }
    }
    if (wasOpen) {
      this.emitBridgeEvent({ type: "devtools_changed", open: false, tabId: null });
      this.emitUiEvent({ kind: "devtools_changed", payload: { open: false, tabId: null } });
    }
  }

  setDevTools(args: ElectronBrowserDevToolsArgs): boolean {
    if (args.bounds) {
      this.devToolsBounds = {
        x: args.bounds.x,
        y: args.bounds.y,
        width: Math.max(0, args.bounds.width),
        height: Math.max(0, args.bounds.height),
        borderRadius: args.bounds.borderRadius ?? 0,
        visible: Boolean(args.bounds.visible),
      };
    }
    if (!args.open) {
      this.closeDevToolsInternal();
      return true;
    }
    const activeTab = this.attachedTabId ? this.tabs.get(this.attachedTabId) : undefined;
    if (!activeTab) {
      return false;
    }
    if (this.devToolsOpen && this.devToolsTargetTabId === activeTab.id && this.devToolsView) {
      const showDt =
        !this.overlayFrozen &&
        !this.windowHidden &&
        this.devToolsBounds.visible &&
        this.devToolsBounds.width > 0 &&
        this.devToolsBounds.height > 0;
      this.applySlotBoundsToView(this.devToolsView, this.devToolsBounds, showDt);
      return true;
    }
    this.attachDevToolsToTab(activeTab);
    return true;
  }

  async directAction(args: ElectronBrowserDirectActionArgs): Promise<{ ok: boolean }> {
    const activeTab = this.attachedTabId ? this.tabs.get(this.attachedTabId) : undefined;
    if (!activeTab || activeTab.view.webContents.isDestroyed()) {
      return { ok: false };
    }
    const wc = activeTab.view.webContents;
    switch (args.action) {
      case "stop":
        wc.stop();
        this.syncTabMeta(activeTab);
        return { ok: true };
      case "focus":
        wc.focus();
        return { ok: true };
      case "inspect_element":
        if (!this.devToolsOpen) {
          this.setDevTools({ open: true });
        }
        wc.inspectElement(Math.round(args.x ?? 0), Math.round(args.y ?? 0));
        return { ok: true };
      case "set_zoom": {
        const factor = Math.max(0.5, Math.min(3, args.zoomFactor ?? 1));
        wc.setZoomFactor(factor);
        return { ok: true };
      }
      default:
        return { ok: false };
    }
  }

  async navigate(input: { tabId: string; url: string }): Promise<BrowserTabDescriptor> {
    const tab = this.getTabOrThrow(input.tabId);
    const normalized = normalizeNavigateUrl(input.url);
    tab.loading = true;
    tab.url = normalized;
    this.syncTabMeta(tab);
    await tab.view.webContents.loadURL(normalized);
    tab.prewarmed = true;
    tab.loading = false;
    this.syncTabMeta(tab);
    return this.serializeTab(tab);
  }

  async reload(tabId: string): Promise<BrowserTabDescriptor> {
    const tab = this.getTabOrThrow(tabId);
    tab.loading = true;
    this.syncTabMeta(tab);
    tab.view.webContents.reload();
    return this.serializeTab(tab);
  }

  async goBack(tabId: string): Promise<BrowserTabDescriptor> {
    const tab = this.getTabOrThrow(tabId);
    const wc = tab.view.webContents;
    if (wc.navigationHistory?.canGoBack()) {
      wc.navigationHistory.goBack();
    } else if (wc.canGoBack?.()) {
      wc.goBack?.();
    }
    this.syncTabMeta(tab);
    return this.serializeTab(tab);
  }

  async goForward(tabId: string): Promise<BrowserTabDescriptor> {
    const tab = this.getTabOrThrow(tabId);
    const wc = tab.view.webContents;
    if (wc.navigationHistory?.canGoForward()) {
      wc.navigationHistory.goForward();
    } else if (wc.canGoForward?.()) {
      wc.goForward?.();
    }
    this.syncTabMeta(tab);
    return this.serializeTab(tab);
  }

  async setViewport(viewport: BrowserViewportConfig): Promise<{ viewport: BrowserViewportConfig }> {
    this.viewport = {
      width: Math.max(320, Math.min(2560, Math.round(viewport.width))),
      height: Math.max(240, Math.min(1600, Math.round(viewport.height))),
      deviceScaleFactor: viewport.deviceScaleFactor,
      preset: viewport.preset,
    };
    for (const tab of this.tabs.values()) {
      if (tab.id !== this.attachedTabId) {
        tab.view.setBounds({
          x: 0,
          y: 0,
          width: this.viewport.width,
          height: this.viewport.height,
        });
      }
      await this.applyViewportMetricsToTab(tab).catch(() => undefined);
    }
    return { viewport: { ...this.viewport } };
  }

  async sendCdp(
    tabId: string | null,
    method: string,
    params?: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const resolvedTab = tabId
      ? this.getTabOrThrow(tabId)
      : this.attachedTabId
        ? this.tabs.get(this.attachedTabId)
        : this.tabs.values().next().value;
    if (!resolvedTab) {
      throw new Error("当前没有可用的 Electron 浏览器标签页");
    }
    await this.ensureDebuggerAttached(resolvedTab);
    const shouldTempAllowInput =
      resolvedTab.readOnly &&
      this.attachedTabId === resolvedTab.id &&
      (method === "Input.dispatchMouseEvent" ||
        method === "Input.dispatchKeyEvent" ||
        method === "Input.insertText");
    const runCommand = async () => {
      if (shouldTempAllowInput) {
        await resolvedTab.view.webContents.debugger
          .sendCommand("Input.setIgnoreInputEvents", { ignore: false })
          .catch(() => undefined);
      }
      try {
        const res = await resolvedTab.view.webContents.debugger.sendCommand(
          method,
          params ?? {},
        );
        return (res && typeof res === "object" ? res : {}) as Record<string, unknown>;
      } finally {
        if (
          shouldTempAllowInput &&
          resolvedTab.readOnly &&
          this.attachedTabId === resolvedTab.id &&
          !resolvedTab.view.webContents.isDestroyed() &&
          resolvedTab.view.webContents.debugger.isAttached()
        ) {
          await resolvedTab.view.webContents.debugger
            .sendCommand("Input.setIgnoreInputEvents", { ignore: true })
            .catch(() => undefined);
        }
      }
    };
    try {
      return await runCommand();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/detached|not attached/i.test(msg)) {
        resolvedTab.debuggerAttached = false;
        resolvedTab.domainsEnabled = false;
        await this.ensureDebuggerAttached(resolvedTab);
        return await runCommand();
      }
      throw err;
    }
  }

  async evaluate(input: {
    tabId: string;
    expression: string;
    awaitPromise?: boolean;
  }): Promise<{ type: string; value: unknown; exception: string | null }> {
    const res = await this.sendCdp(input.tabId, "Runtime.evaluate", {
      expression: input.expression,
      returnByValue: true,
      awaitPromise: input.awaitPromise ?? true,
    });
    const resultObj = (res.result ?? {}) as { type?: string; value?: unknown };
    const excObj = res.exceptionDetails as
      | { text?: string; exception?: { description?: string } }
      | undefined;
    return {
      type: String(resultObj.type ?? "undefined"),
      value: resultObj.value,
      exception: excObj ? (excObj.exception?.description ?? excObj.text ?? "Error") : null,
    };
  }

  async getAllCookies(): Promise<{ cookies: BrowserCookieRecord[] }> {
    const sess = this.ensureBrowserSession();
    const rawCookies = await sess.cookies.get({});
    const cookies: BrowserCookieRecord[] = rawCookies
      .filter((c) => typeof c.name === "string" && c.name.length > 0)
      .map((c) => {
        const sameSite = fromElectronSameSite(c.sameSite);
        const exp = typeof c.expirationDate === "number" && Number.isFinite(c.expirationDate)
          ? c.expirationDate
          : undefined;
        return {
          name: String(c.name),
          value: typeof c.value === "string" ? c.value : "",
          ...(typeof c.domain === "string" ? { domain: c.domain } : {}),
          path: typeof c.path === "string" && c.path ? c.path : "/",
          ...(exp !== undefined ? { expires: exp } : {}),
          ...(typeof c.httpOnly === "boolean" ? { httpOnly: c.httpOnly } : {}),
          ...(typeof c.secure === "boolean" ? { secure: c.secure } : {}),
          ...(sameSite ? { sameSite } : {}),
        };
      });
    return { cookies };
  }

  async clearAllCookies(): Promise<{ ok: true }> {
    const sess = this.ensureBrowserSession();
    const existing = await sess.cookies.get({});
    for (const c of existing) {
      const name = typeof c.name === "string" ? c.name : "";
      const domain = typeof c.domain === "string" ? c.domain.replace(/^\./, "") : "";
      const cookiePath = typeof c.path === "string" && c.path ? c.path : "/";
      if (!name || !domain) continue;
      const scheme = c.secure ? "https" : "http";
      await sess.cookies.remove(`${scheme}://${domain}${cookiePath}`, name).catch(() => undefined);
    }
    await sess.cookies.flushStore().catch(() => undefined);
    return { ok: true };
  }

  async setCookies(
    cookies: ReadonlyArray<BrowserCookieInput>,
  ): Promise<{ imported: number; skipped: number; warnings: string[] }> {
    const sess = this.ensureBrowserSession();
    let imported = 0;
    let skipped = 0;
    const warnings: string[] = [];

    for (const cookie of cookies) {
      const url = buildCookieUrl(cookie);
      if (!url || !cookie.name) {
        skipped += 1;
        continue;
      }
      const sameSite = toElectronSameSite(cookie.sameSite);
      try {
        await sess.cookies.set({
          url,
          name: cookie.name,
          value: cookie.value ?? "",
          ...(cookie.domain ? { domain: cookie.domain } : {}),
          path: cookie.path || "/",
          ...(typeof cookie.expires === "number" && cookie.expires > 0
            ? { expirationDate: cookie.expires }
            : {}),
          ...(typeof cookie.httpOnly === "boolean" ? { httpOnly: cookie.httpOnly } : {}),
          ...(typeof cookie.secure === "boolean" ? { secure: cookie.secure } : {}),
          ...(sameSite ? { sameSite } : {}),
        });
        imported += 1;
      } catch (err) {
        skipped += 1;
        warnings.push(
          `Cookie '${cookie.name}' 导入失败: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    await sess.cookies.flushStore().catch(() => undefined);
    return { imported, skipped, warnings };
  }

  async importOriginLocalStorage(input: {
    origin: string;
    items: Array<{ name: string; value: string }>;
  }): Promise<{ ok: boolean }> {
    const origin = tryParseHttpOrigin(input.origin);
    if (!origin || input.items.length === 0) return { ok: false };
    const expr = `(() => {
      const pairs = ${JSON.stringify(input.items)};
      for (const item of pairs) {
        window.localStorage.setItem(item.name, item.value);
      }
      return pairs.length;
    })()`;

    for (const tab of this.tabs.values()) {
      if (tab.browserContextId !== null) continue;
      if (tryParseHttpOrigin(tab.url) === origin) {
        await tab.view.webContents.executeJavaScript(expr, false);
        return { ok: true };
      }
    }

    // Create a short-lived parked view on the shared session to write origin localStorage.
    const sess = this.ensureBrowserSession();
    const hostWin = this.ensureAiHostWindow();
    const tempView = this.factory.createWebContentsView({
      session: sess,
      backgroundThrottling: false,
    });
    hostWin.contentView.addChildView(tempView);
    tempView.setBounds({ x: 0, y: 0, width: 640, height: 480 });
    try {
      await tempView.webContents.loadURL(origin);
      await tempView.webContents.executeJavaScript(expr, false);
      return { ok: true };
    } finally {
      try {
        hostWin.contentView.removeChildView(tempView);
      } catch {
        // ignore
      }
      try {
        if (!tempView.webContents.isDestroyed()) {
          tempView.webContents.close();
        }
      } catch {
        // ignore
      }
    }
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
      devToolsOpen: this.devToolsOpen,
      watchedSpaceId: this.watchedSpaceId,
      attachedTabId: this.attachedTabId,
      viewport: { ...this.viewport },
      tabs: Array.from(this.tabs.values()).map((t) => this.serializeTab(t)),
    };
  }

  async flushCookies(): Promise<void> {
    if (this.browserSession) {
      await this.browserSession.cookies.flushStore().catch(() => undefined);
    }
  }

  async stopAll(): Promise<{ ok: true }> {
    this.closeDevToolsInternal();
    if (this.devToolsView) {
      try {
        if (!this.devToolsView.webContents.isDestroyed()) {
          this.devToolsView.webContents.close();
        }
      } catch {
        // ignore
      }
      this.devToolsView = null;
    }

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

    if (this.aiHostWindow) {
      const hostWin = this.aiHostWindow;
      this.aiHostWindow = null;
      try {
        if (!hostWin.isDestroyed()) hostWin.destroy();
      } catch {
        // ignore
      }
    }

    await this.flushCookies();
    this.attachedTabId = null;
    this.running = false;
    this.instanceId = null;
    this.overlayFrozen = false;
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
    switch (action) {
      case "launch":
        return this.launch(payload as { viewport?: Partial<BrowserViewportConfig> });
      case "stopAll":
        return this.stopAll();
      case "resetProfile":
        return this.resetProfile();
      case "getSyncState":
        return this.getSyncState();
      case "createIsolatedContext":
        return this.createIsolatedContext(String(payload.spaceId ?? "agent"));
      case "disposeIsolatedContext":
        return this.disposeIsolatedContext(String(payload.browserContextId ?? ""));
      case "createTab":
        return this.createTab({
          spaceId: String(payload.spaceId ?? "space-user"),
          spaceKind: payload.spaceKind === "agent" ? "agent" : "user",
          browserContextId:
            typeof payload.browserContextId === "string" ? payload.browserContextId : null,
          url: typeof payload.url === "string" ? payload.url : undefined,
          readOnly: typeof payload.readOnly === "boolean" ? payload.readOnly : undefined,
        });
      case "closeTab":
        return this.closeTab(String(payload.tabId ?? ""));
      case "setWatchedTarget":
        return this.setWatchedTarget({
          spaceId: String(payload.spaceId ?? "space-user"),
          tabId: typeof payload.tabId === "string" ? payload.tabId : null,
          readOnly: Boolean(payload.readOnly),
        });
      case "setTabReadOnly":
        return this.setTabReadOnly(String(payload.tabId ?? ""), Boolean(payload.readOnly));
      case "navigate":
        return this.navigate({
          tabId: String(payload.tabId ?? ""),
          url: String(payload.url ?? "about:blank"),
        });
      case "reload":
        return this.reload(String(payload.tabId ?? ""));
      case "goBack":
        return this.goBack(String(payload.tabId ?? ""));
      case "goForward":
        return this.goForward(String(payload.tabId ?? ""));
      case "setViewport":
        return this.setViewport(payload as unknown as BrowserViewportConfig);
      case "sendCdp":
        return this.sendCdp(
          typeof payload.tabId === "string" ? payload.tabId : null,
          String(payload.method ?? ""),
          payload.params && typeof payload.params === "object"
            ? (payload.params as Record<string, unknown>)
            : undefined,
        );
      case "evaluate":
        return this.evaluate({
          tabId: String(payload.tabId ?? ""),
          expression: String(payload.expression ?? ""),
          awaitPromise:
            typeof payload.awaitPromise === "boolean" ? payload.awaitPromise : true,
        });
      case "getAllCookies":
        return this.getAllCookies();
      case "clearAllCookies":
        return this.clearAllCookies();
      case "setCookies":
        return this.setCookies(
          Array.isArray(payload.cookies)
            ? (payload.cookies as BrowserCookieInput[])
            : [],
        );
      case "importOriginLocalStorage":
        return this.importOriginLocalStorage({
          origin: String(payload.origin ?? ""),
          items: Array.isArray(payload.items)
            ? (payload.items as Array<{ name: string; value: string }>)
            : [],
        });
      case "openLoginWindow":
        return this.openLoginWindow(
          typeof payload.url === "string" ? payload.url : undefined,
        );
      case "closeLoginWindow":
        return this.closeLoginWindow();
      default: {
        const err = new Error(`Unknown Electron browser RPC action: ${action}`) as Error & {
          code?: string;
          statusCode?: number;
        };
        err.code = "UNKNOWN_BRIDGE_ACTION";
        err.statusCode = 400;
        throw err;
      }
    }
  }
}
