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
import {
  normalizeExactOrigin,
  type PasswordVaultService,
  type VaultOriginHint,
} from "./password-vault.js";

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
  | { type: "popup_created"; openerTabId: string; tab: BrowserTabDescriptor; activate?: boolean }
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
  hostOnly?: boolean;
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
  setWindowOpenHandler: (
    handler: (details: {
      url: string;
      frameName?: string;
      features?: string;
      disposition?: string;
    }) => unknown,
  ) => void;
  send?: (channel: string, ...args: unknown[]) => void;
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
  isVisible?: () => boolean;
  isMinimized?: () => boolean;
  setIgnoreMouseEvents?: (ignore: boolean) => void;
  showInactive: () => void;
  show: () => void;
  focus: () => void;
  close: () => void;
  destroy: () => void;
  loadURL?: (url: string) => Promise<void>;
  on: (event: string, listener: (...args: unknown[]) => void) => unknown;
  setTitle?: (title: string) => void;
  webContents?: BrowserWebContentsLike;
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
    preload?: string;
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
  navigationSeq: number;
  explicitNavSeq: number;
  lastLoadError: { code: number; description: string; url: string; navSeq: number } | null;
}

export const CHROMIUM_ERR_ABORTED = -3;
const FREEZE_CAPTURE_TIMEOUT_MS = 600;

function isChromiumErrorPageUrl(rawUrl: string): boolean {
  return /^chrome-error:\/\//i.test(rawUrl.trim());
}

export function isAbortedNavigationError(err: unknown): boolean {
  if (!err || typeof err !== "object") {
    return typeof err === "string" && /\bERR_ABORTED\b|\(-3\)/i.test(err);
  }
  const e = err as { errno?: unknown; code?: unknown; message?: unknown };
  if (e.errno === CHROMIUM_ERR_ABORTED) return true;
  if (typeof e.code === "string" && e.code.toUpperCase() === "ERR_ABORTED") return true;
  if (typeof e.message === "string" && /\bERR_ABORTED\b|\(-3\)/i.test(e.message)) return true;
  return false;
}

export function shouldReportDidFailLoad(params: {
  errorCode: number;
  errorDescription?: string;
  validatedURL?: string;
  isMainFrame?: boolean;
  currentUrl?: string;
  pendingUrl?: string;
}): boolean {
  if (params.isMainFrame === false) return false;
  if (params.errorCode === CHROMIUM_ERR_ABORTED) return false;
  if (
    typeof params.errorDescription === "string" &&
    /\bERR_ABORTED\b/i.test(params.errorDescription)
  ) {
    return false;
  }
  const failedUrl = (params.validatedURL ?? "").trim();
  if (!failedUrl || failedUrl === "about:blank") return false;
  const currentUrl = (params.currentUrl ?? "").trim();
  const pendingUrl = (params.pendingUrl ?? "").trim();
  const matchesCurrent = !currentUrl || currentUrl === "about:blank" || currentUrl === failedUrl;
  const matchesPending = Boolean(pendingUrl && pendingUrl === failedUrl);
  if (!matchesCurrent && !matchesPending) {
    return false;
  }
  return true;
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

function isLocalOrIpHost(host: string): boolean {
  const clean = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!clean) return false;
  if (clean === "localhost" || clean.endsWith(".localhost")) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(clean)) return true;
  if (clean.includes(":")) return true; // IPv6
  return false;
}

function buildNormalizedCookieDetails(
  cookie: BrowserCookieInput,
): Record<string, unknown> | null {
  const name = (cookie.name ?? "").trim();
  if (!name) return null;
  const isHostPrefix = name.startsWith("__Host-");
  const isSecurePrefix = name.startsWith("__Secure-");
  const effectiveSecure = isHostPrefix || isSecurePrefix ? true : Boolean(cookie.secure);
  const effectivePath = isHostPrefix
    ? "/"
    : cookie.path && cookie.path.startsWith("/")
      ? cookie.path
      : "/";

  const rawDomain = (cookie.domain ?? "").trim();
  let url = cookie.url && /^https?:\/\//i.test(cookie.url) ? cookie.url : "";
  if (!url) {
    if (!rawDomain) return null;
    const host = rawDomain.replace(/^\./, "");
    if (!host) return null;
    const scheme = effectiveSecure ? "https" : "http";
    url = `${scheme}://${host}${effectivePath}`;
  } else if (effectiveSecure && /^http:\/\//i.test(url)) {
    url = url.replace(/^http:\/\//i, "https://");
  }

  let effectiveHost = "";
  try {
    effectiveHost = new URL(url).hostname;
  } catch {
    return null;
  }
  const hasLeadingDot = rawDomain.startsWith(".");
  const omitDomain =
    isHostPrefix ||
    cookie.hostOnly === true ||
    !rawDomain ||
    (!hasLeadingDot && isLocalOrIpHost(rawDomain)) ||
    isLocalOrIpHost(effectiveHost);

  let sameSite = toElectronSameSite(cookie.sameSite);
  if (sameSite === "no_restriction" && !effectiveSecure) {
    sameSite = undefined;
  }

  const details: Record<string, unknown> = {
    url,
    name,
    value: cookie.value ?? "",
    path: effectivePath,
    ...(omitDomain ? {} : { domain: rawDomain }),
    ...(typeof cookie.expires === "number" && Number.isFinite(cookie.expires) && cookie.expires > 0
      ? { expirationDate: cookie.expires }
      : {}),
    ...(typeof cookie.httpOnly === "boolean" ? { httpOnly: cookie.httpOnly } : {}),
    ...(cookie.secure !== undefined || isHostPrefix || isSecurePrefix
      ? { secure: effectiveSecure }
      : {}),
    ...(sameSite ? { sameSite } : {}),
  };
  return details;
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
          ...(opts.preload ? { preload: opts.preload } : {}),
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

function hasExplicitPopupFeatures(features?: string): boolean {
  if (!features || !features.trim()) return false;
  return /(^|,|\s)(width|height|left|top|popup)(\s*=|\s*,|\s*$)/i.test(features);
}

function parsePopupSize(features?: string): { width: number; height: number } {
  const raw = features ?? "";
  const wMatch = /\bwidth\s*=\s*(\d+)/i.exec(raw);
  const hMatch = /\bheight\s*=\s*(\d+)/i.exec(raw);
  const width = wMatch ? Math.max(360, Math.min(1200, Number(wMatch[1]))) : 520;
  const height = hMatch ? Math.max(400, Math.min(900, Number(hMatch[1]))) : 640;
  return { width, height };
}

interface PendingHttpAuthEntry {
  requestId: string;
  tabId: string | null;
  origin: string;
  url: string;
  realm: string;
  isProxy: boolean;
  scheme: string;
  host: string;
  port: number;
  callback: (username?: string, password?: string) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface PendingSaveOfferEntry {
  offerId: string;
  tabId: string;
  origin: string;
  host: string;
  username: string;
  password: string;
  mode: "save" | "update";
  timer: ReturnType<typeof setTimeout>;
}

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
  private aiHostWindow: BrowserWindowLike | null = null;
  private loginWindow: BrowserWindowLike | null = null;
  private popupWindows = new Set<BrowserWindowLike>();
  private tabs = new Map<string, ManagedTab>();

  private attachedTabId: string | null = null;
  private attachedViewOnMain: BrowserViewLike | null = null;
  private wasViewVisibleOnMain = false;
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
  private pendingHttpAuth = new Map<string, PendingHttpAuthEntry>();
  private pendingSaveOffers = new Map<string, PendingSaveOfferEntry>();
  private handledLoginEvents = new WeakSet<object>();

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
    if (this.attachedViewOnMain === tab.view) {
      this.attachedViewOnMain = null;
      this.wasViewVisibleOnMain = false;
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

  private ensureViewAttachedToMainWindow(tab: ManagedTab, forceBringToTop = false): void {
    const mainWin = this.host.getMainWindow();
    if (!mainWin || mainWin.isDestroyed()) return;
    if (this.aiHostWindow && !this.aiHostWindow.isDestroyed()) {
      try {
        this.aiHostWindow.contentView.removeChildView(tab.view);
      } catch {
        // ignore if not attached to hostWin
      }
    }
    if (this.attachedViewOnMain !== tab.view || forceBringToTop) {
      try {
        mainWin.contentView.removeChildView(tab.view);
      } catch {
        // ignore if not attached to mainWin
      }
      mainWin.contentView.addChildView(tab.view);
      this.attachedViewOnMain = tab.view;
      this.bringUnityToFrontIfNeeded();
    }
  }

  resetOverlayState(): void {
    this.overlayFrozen = false;
    this.lastOverlaySeq = 0;
  }

  private shouldShowAttachedView(): boolean {
    if (this.windowHidden) {
      const mainWin = this.host.getMainWindow();
      if (
        mainWin &&
        !mainWin.isDestroyed() &&
        mainWin.isVisible?.() === true &&
        mainWin.isMinimized?.() !== true
      ) {
        this.windowHidden = false;
      }
    }
    return (
      !this.overlayFrozen &&
      !this.windowHidden &&
      this.slotBounds.visible &&
      this.slotBounds.width > 0 &&
      this.slotBounds.height > 0
    );
  }

  private applySlotBoundsToView(
    view: BrowserViewLike,
    bounds: ElectronBrowserSlotBounds,
    visible: boolean,
    isPrimaryTab = false,
  ): void {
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
      if (isPrimaryTab) {
        this.wasViewVisibleOnMain = true;
      }
    } else {
      view.setVisible?.(false);
      if (isPrimaryTab) {
        this.wasViewVisibleOnMain = false;
      }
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

  private syncTabMeta(tab: ManagedTab, opts?: { preferTabUrl?: boolean }): void {
    const wc = tab.view.webContents;
    if (wc.isDestroyed()) return;
    try {
      if (!opts?.preferTabUrl) {
        const u = wc.getURL();
        if (u && !isChromiumErrorPageUrl(u)) tab.url = u;
      }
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

  private emitOriginMatchesForTab(tab: ManagedTab, rawUrl?: string): VaultOriginHint[] {
    if (tab.spaceKind !== "user" || !this.vault) return [];
    const origin = normalizeExactOrigin(rawUrl ?? tab.url);
    const matches = origin ? this.vault.listOriginHints(origin) : [];
    this.emitUiEvent({
      kind: "vault_origin_matches",
      payload: {
        tabId: tab.id,
        origin,
        matches,
      },
    });
    return matches;
  }

  private bindWindowOpenAndPopupRecursive(
    wc: BrowserWebContentsLike,
    sess: BrowserSessionLike,
    ownerTab: ManagedTab,
  ): void {
    wc.setWindowOpenHandler((details) => {
      const popupUrl =
        typeof details.url === "string" && details.url.trim()
          ? details.url.trim()
          : "about:blank";
      if (ownerTab.spaceKind === "agent") {
        // AI 后台空间弹窗收敛为同空间后台标签页，零 OS 弹窗与零焦点抢占
        void this.createTab({
          spaceId: ownerTab.spaceId,
          spaceKind: "agent",
          browserContextId: ownerTab.browserContextId,
          url: popupUrl,
          readOnly: ownerTab.readOnly,
        })
          .then((createdTab) => {
            this.emitBridgeEvent({
              type: "popup_created",
              openerTabId: ownerTab.id,
              tab: createdTab,
              activate: false,
            });
          })
          .catch(() => undefined);
        return { action: "deny" };
      }

      const disposition = details.disposition ?? "";
      const isTabOpen =
        (disposition === "foreground-tab" || disposition === "background-tab") &&
        !hasExplicitPopupFeatures(details.features);
      if (isTabOpen) {
        void this.createTab({
          spaceId: ownerTab.spaceId,
          spaceKind: "user",
          browserContextId: ownerTab.browserContextId,
          url: popupUrl,
          readOnly: false,
        })
          .then((createdTab) => {
            this.emitBridgeEvent({
              type: "popup_created",
              openerTabId: ownerTab.id,
              tab: createdTab,
              activate: disposition === "foreground-tab",
            });
          })
          .catch(() => undefined);
        return { action: "deny" };
      }

      const size = parsePopupSize(details.features);
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          width: size.width,
          height: size.height,
          show: !this.suppressPopupShow,
          title: details.url ? `登录: ${details.url}` : "GameStudio Browser",
          webPreferences: {
            session: sess,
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
      const childWc = childWin.webContents;
      if (childWc) {
        childWc.on("page-title-updated", (_ev, title) => {
          if (typeof title === "string" && title.trim()) {
            childWin.setTitle?.(title.trim());
          }
        });
        childWc.on("login", (ev, req, authInfo, cb) => {
          this.handleWebContentsLogin(
            childWc,
            ev as { preventDefault: () => void },
            req as { url?: string },
            authInfo as { isProxy?: boolean; scheme?: string; host?: string; port?: number; realm?: string },
            cb as (username?: string, password?: string) => void,
            ownerTab,
          );
        });
        this.bindWindowOpenAndPopupRecursive(childWc, sess, ownerTab);
      }
    });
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
    if (event && typeof event === "object") {
      if (this.handledLoginEvents.has(event)) {
        return true;
      }
      this.handledLoginEvents.add(event);
    }
    const tab =
      knownTab ??
      (wc && typeof wc === "object" ? this.tabByWebContents.get(wc) : undefined);
    if (tab && tab.spaceKind === "agent") {
      event.preventDefault();
      callback();
      return true;
    }
    event.preventDefault();
    const requestId = `auth-${crypto.randomUUID().slice(0, 10)}`;
    const host = String(authInfo?.host ?? "");
    const port = Number(authInfo?.port ?? 0);
    const isProxy = Boolean(authInfo?.isProxy);
    const scheme = String(authInfo?.scheme ?? "basic");
    const realm = String(authInfo?.realm ?? "");
    const url = String(request?.url ?? tab?.url ?? "");
    const origin =
      normalizeExactOrigin(url) ??
      (host ? `${port === 443 ? "https" : "http"}://${host}${port && port !== 80 && port !== 443 ? `:${port}` : ""}` : "");
    const savedUsernames =
      origin && this.vault ? this.vault.listOriginHints(origin).map((h) => h.usernameHint) : [];

    const timer = setTimeout(() => {
      if (this.pendingHttpAuth.has(requestId)) {
        this.pendingHttpAuth.delete(requestId);
        callback();
        this.emitUiEvent({ kind: "http_auth_resolved", payload: { requestId } });
      }
    }, 120_000);
    timer.unref?.();

    this.pendingHttpAuth.set(requestId, {
      requestId,
      tabId: tab?.id ?? null,
      origin,
      url,
      realm,
      isProxy,
      scheme,
      host,
      port,
      callback,
      timer,
    });
    this.emitUiEvent({
      kind: "http_auth_required",
      payload: {
        requestId,
        tabId: tab?.id ?? null,
        origin,
        url,
        realm,
        isProxy,
        scheme,
        host,
        port,
        savedUsernames,
      },
    });
    return true;
  }

  submitHttpAuth(input: {
    requestId: string;
    action: "submit" | "cancel";
    username?: string;
    password?: string;
    saveToVault?: boolean;
  }): { ok: boolean } {
    const entry = this.pendingHttpAuth.get(input.requestId);
    if (!entry) {
      return { ok: false };
    }
    this.pendingHttpAuth.delete(input.requestId);
    clearTimeout(entry.timer);
    if (input.action === "cancel") {
      entry.callback();
      this.emitUiEvent({
        kind: "http_auth_resolved",
        payload: { requestId: input.requestId },
      });
      return { ok: true };
    }
    const username = input.username ?? "";
    const password = input.password ?? "";
    if (
      input.saveToVault &&
      this.vault &&
      entry.origin &&
      username &&
      password &&
      !this.vault.isNeverSaveOrigin(entry.origin)
    ) {
      try {
        this.vault.saveOrUpdateCredential({
          origin: entry.origin,
          username,
          password,
          source: "http-auth",
        });
        this.emitUiEvent({ kind: "vault_state_changed" });
      } catch {
        // do not block HTTP auth submit if vault is locked or unavailable
      }
    }
    entry.callback(username, password);
    this.emitUiEvent({
      kind: "http_auth_resolved",
      payload: { requestId: input.requestId },
    });
    return { ok: true };
  }

  bindPreloadIpc(ipcMainLike: {
    on: (channel: string, listener: (event: { sender: unknown }, payload: unknown) => void) => void;
  }): void {
    ipcMainLike.on("gs:browser-vault:form-submitted", (event, payload) => {
      if (payload && typeof payload === "object") {
        this.handlePreloadFormSubmitted(
          event.sender,
          payload as { origin?: unknown; username?: unknown; password?: unknown },
        );
      }
    });
    ipcMainLike.on("gs:browser-vault:field-focus", (event, payload) => {
      if (payload && typeof payload === "object") {
        this.handlePreloadFieldFocus(event.sender, payload as { origin?: unknown });
      }
    });
  }

  handlePreloadFormSubmitted(
    sender: unknown,
    payload: { origin?: unknown; username?: unknown; password?: unknown },
  ): { offered: boolean; offerId?: string; reason?: string } {
    if (!this.vault || !sender || typeof sender !== "object") {
      return { offered: false, reason: "vault_unavailable" };
    }
    const tab = this.tabByWebContents.get(sender);
    if (!tab || tab.spaceKind !== "user") {
      return { offered: false, reason: "not_user_space" };
    }
    const senderOrigin = normalizeExactOrigin(tab.view.webContents.getURL());
    const reportedOrigin =
      typeof payload.origin === "string" ? normalizeExactOrigin(payload.origin) : null;
    if (!senderOrigin || !reportedOrigin || senderOrigin !== reportedOrigin) {
      return { offered: false, reason: "origin_mismatch" };
    }
    const password = typeof payload.password === "string" ? payload.password : "";
    const username = typeof payload.username === "string" ? payload.username.trim() : "";
    if (!password) {
      return { offered: false, reason: "empty_password" };
    }
    if (this.vault.isNeverSaveOrigin(senderOrigin)) {
      return { offered: false, reason: "never_save" };
    }
    let match: { status: "new" | "unchanged" | "updated"; existingId: string | null };
    try {
      match = this.vault.checkCredentialMatch(senderOrigin, username, password);
    } catch {
      return { offered: false, reason: "vault_unavailable" };
    }
    if (match.status === "unchanged") {
      return { offered: false, reason: "unchanged" };
    }

    for (const [oldId, existing] of this.pendingSaveOffers.entries()) {
      if (existing.tabId === tab.id) {
        clearTimeout(existing.timer);
        this.pendingSaveOffers.delete(oldId);
      }
    }

    const offerId = `offer-${crypto.randomUUID().slice(0, 10)}`;
    const host = new URL(senderOrigin).host;
    const timer = setTimeout(() => {
      const stale = this.pendingSaveOffers.get(offerId);
      if (stale) {
        this.pendingSaveOffers.delete(offerId);
        this.emitUiEvent({
          kind: "vault_save_offer",
          payload: { offerId, expired: true },
        });
      }
    }, 30_000);
    timer.unref?.();

    this.pendingSaveOffers.set(offerId, {
      offerId,
      tabId: tab.id,
      origin: senderOrigin,
      host,
      username,
      password,
      mode: match.status === "updated" ? "update" : "save",
      timer,
    });
    this.emitUiEvent({
      kind: "vault_save_offer",
      payload: {
        offerId,
        tabId: tab.id,
        origin: senderOrigin,
        host,
        usernameHint: username || "(未填写用户名)",
        mode: match.status === "updated" ? "update" : "save",
      },
    });
    return { offered: true, offerId };
  }

  handlePreloadFieldFocus(
    sender: unknown,
    payload: { origin?: unknown },
  ): { ok: boolean; matches: VaultOriginHint[] } {
    if (!this.vault || !sender || typeof sender !== "object") {
      return { ok: false, matches: [] };
    }
    const tab = this.tabByWebContents.get(sender);
    if (!tab || tab.spaceKind !== "user") {
      return { ok: false, matches: [] };
    }
    const senderOrigin = normalizeExactOrigin(tab.view.webContents.getURL());
    const reportedOrigin =
      typeof payload.origin === "string" ? normalizeExactOrigin(payload.origin) : null;
    if (!senderOrigin || !reportedOrigin || senderOrigin !== reportedOrigin) {
      return { ok: false, matches: [] };
    }
    const matches = this.emitOriginMatchesForTab(tab, senderOrigin);
    return { ok: true, matches };
  }

  respondToSaveOffer(input: {
    offerId: string;
    decision: "save" | "dismiss" | "never";
  }): { ok: boolean; action: string } {
    const offer = this.pendingSaveOffers.get(input.offerId);
    if (!offer) {
      return { ok: false, action: "expired" };
    }
    this.pendingSaveOffers.delete(input.offerId);
    clearTimeout(offer.timer);
    if (input.decision === "dismiss") {
      return { ok: true, action: "dismissed" };
    }
    if (!this.vault) {
      return { ok: false, action: "vault_unavailable" };
    }
    if (input.decision === "never") {
      this.vault.addNeverSaveOrigin(offer.origin);
      this.emitUiEvent({ kind: "vault_state_changed" });
      return { ok: true, action: "never_saved" };
    }
    const saved = this.vault.saveOrUpdateCredential({
      origin: offer.origin,
      username: offer.username,
      password: offer.password,
      source: "capture",
    });
    const tab = this.tabs.get(offer.tabId);
    if (tab) {
      this.emitOriginMatchesForTab(tab, offer.origin);
    }
    this.emitUiEvent({ kind: "vault_state_changed" });
    return { ok: true, action: saved.action };
  }

  getOriginMatchesForTab(tabId?: string | null): { origin: string | null; matches: VaultOriginHint[] } {
    const tab =
      (tabId ? this.tabs.get(tabId) : undefined) ??
      (this.attachedTabId ? this.tabs.get(this.attachedTabId) : undefined) ??
      Array.from(this.tabs.values()).find((t) => t.spaceKind === "user");
    if (!tab || tab.spaceKind !== "user" || !this.vault) {
      return { origin: null, matches: [] };
    }
    const origin = normalizeExactOrigin(tab.view.webContents.getURL() || tab.url);
    return {
      origin,
      matches: origin ? this.vault.listOriginHints(origin) : [],
    };
  }

  autofillCredential(input: { credentialId: string; tabId?: string | null }): { ok: boolean } {
    if (!this.vault) {
      throw new Error("密码库未初始化");
    }
    const tab =
      (input.tabId ? this.tabs.get(input.tabId) : undefined) ??
      (this.attachedTabId ? this.tabs.get(this.attachedTabId) : undefined);
    if (!tab || tab.spaceKind !== "user") {
      const err = new Error("仅允许在用户空间标签页执行自动填充。") as Error & {
        code?: string;
        statusCode?: number;
      };
      err.code = "VAULT_USER_SPACE_ONLY";
      err.statusCode = 403;
      throw err;
    }
    const expectedOrigin = normalizeExactOrigin(tab.view.webContents.getURL() || tab.url);
    if (!expectedOrigin) {
      return { ok: false };
    }
    const cred = this.vault.getCredentialForAutofill(input.credentialId, expectedOrigin);
    if (!tab.view.webContents.isDestroyed()) {
      tab.view.webContents.send?.("gs:browser-vault:fill", {
        expectedOrigin: cred.origin,
        username: cred.username,
        password: cred.password,
      });
    }
    return { ok: true };
  }

  private clearTabLoadError(tab: ManagedTab): void {
    const hadError = tab.lastLoadError !== null;
    tab.lastLoadError = null;
    if (hadError || tab.spaceKind === "user") {
      this.emitUiEvent({
        kind: "navigation_error_cleared",
        payload: { tabId: tab.id, url: tab.url },
      });
    }
  }

  private bindTabEvents(tab: ManagedTab): void {
    const wc = tab.view.webContents;
    const onMetaEvent = () => {
      this.syncTabMeta(tab);
      if (tab.spaceKind === "user" && this.vault) {
        const currentUrl = tab.view.webContents.getURL() || tab.url;
        this.vault.recordVisit(currentUrl, tab.title);
        this.emitOriginMatchesForTab(tab, currentUrl);
      }
    };
    wc.on("did-start-loading", () => {
      tab.loading = true;
      this.syncTabMeta(tab);
    });
    wc.on("did-stop-loading", () => {
      tab.loading = false;
      this.syncTabMeta(tab);
      if (tab.spaceKind === "user" && this.vault) {
        this.emitOriginMatchesForTab(tab, tab.view.webContents.getURL() || tab.url);
      }
      if (
        tab.id === this.attachedTabId &&
        this.shouldShowAttachedView() &&
        !wc.isDestroyed()
      ) {
        this.applySlotBoundsToView(tab.view, this.slotBounds, true, true);
      }
    });
    wc.on("did-start-navigation", (ev, urlRaw, isInPlaceRaw, isMainFrameRaw) => {
      const details =
        ev && typeof ev === "object"
          ? (ev as { url?: unknown; isInPlace?: unknown; isMainFrame?: unknown })
          : null;
      const isMainFrame =
        typeof details?.isMainFrame === "boolean"
          ? details.isMainFrame
          : isMainFrameRaw !== false;
      if (!isMainFrame) return;
      const navUrl =
        typeof details?.url === "string"
          ? details.url
          : typeof urlRaw === "string"
            ? urlRaw
            : "";
      if (isChromiumErrorPageUrl(navUrl)) return;
      tab.navigationSeq += 1;
      const isInPlace =
        typeof details?.isInPlace === "boolean" ? details.isInPlace : Boolean(isInPlaceRaw);
      if (!isInPlace) {
        tab.loading = true;
      }
      if (navUrl.trim()) {
        tab.url = navUrl.trim();
      }
      this.clearTabLoadError(tab);
      this.syncTabMeta(tab, { preferTabUrl: Boolean(navUrl.trim()) });
    });
    wc.on("did-redirect-navigation", (ev, urlRaw, _isInPlaceRaw, isMainFrameRaw) => {
      const details =
        ev && typeof ev === "object"
          ? (ev as { url?: unknown; isMainFrame?: unknown })
          : null;
      const isMainFrame =
        typeof details?.isMainFrame === "boolean"
          ? details.isMainFrame
          : isMainFrameRaw !== false;
      if (!isMainFrame) return;
      const navUrl =
        typeof details?.url === "string"
          ? details.url
          : typeof urlRaw === "string"
            ? urlRaw
            : "";
      if (isChromiumErrorPageUrl(navUrl)) return;
      tab.navigationSeq += 1;
      if (navUrl.trim()) {
        tab.url = navUrl.trim();
      }
      this.clearTabLoadError(tab);
      this.syncTabMeta(tab, { preferTabUrl: Boolean(navUrl.trim()) });
    });
    wc.on("did-finish-load", () => {
      tab.loading = false;
      const finishedUrl = wc.isDestroyed() ? "" : wc.getURL();
      const sameFailedNav =
        tab.lastLoadError !== null && tab.lastLoadError.navSeq === tab.navigationSeq;
      if (!isChromiumErrorPageUrl(finishedUrl) && !sameFailedNav) {
        this.clearTabLoadError(tab);
      }
      this.syncTabMeta(tab, { preferTabUrl: isChromiumErrorPageUrl(finishedUrl) || sameFailedNav });
      if (
        tab.id === this.attachedTabId &&
        this.shouldShowAttachedView() &&
        !wc.isDestroyed()
      ) {
        this.applySlotBoundsToView(tab.view, this.slotBounds, true, true);
      }
    });
    const onFailLoad = (
      _ev: unknown,
      errorCodeRaw: unknown,
      errorDescriptionRaw: unknown,
      validatedURLRaw: unknown,
      isMainFrameRaw: unknown,
    ) => {
      const errorCode = Number(errorCodeRaw ?? 0);
      const errorDescription = String(errorDescriptionRaw ?? "");
      const validatedURL = String(validatedURLRaw ?? "");
      const isMainFrame = isMainFrameRaw !== false;
      const currentUrl = wc.isDestroyed() ? "" : wc.getURL();
      if (
        !shouldReportDidFailLoad({
          errorCode,
          errorDescription,
          validatedURL,
          isMainFrame,
          currentUrl,
          pendingUrl: tab.url,
        })
      ) {
        return;
      }
      tab.lastLoadError = {
        code: errorCode,
        description: errorDescription,
        url: validatedURL,
        navSeq: tab.navigationSeq,
      };
      tab.loading = false;
      if (validatedURL) {
        tab.url = validatedURL;
      }
      this.syncTabMeta(tab, { preferTabUrl: true });
      const label = errorDescription || `Error ${errorCode}`;
      this.emitUiEvent({
        kind: "navigation_error",
        payload: {
          tabId: tab.id,
          code: errorCode,
          description: errorDescription,
          url: validatedURL,
          message: `${label} (${errorCode}) loading '${validatedURL}'`,
        },
      });
    };
    wc.on("did-fail-load", onFailLoad);
    wc.on("did-fail-provisional-load", onFailLoad);
    wc.on("did-navigate", (_ev, _urlRaw, httpResponseCodeRaw) => {
      const navUrl = wc.isDestroyed() ? "" : wc.getURL();
      const httpCode = typeof httpResponseCodeRaw === "number" ? httpResponseCodeRaw : undefined;
      const sameFailedErrorCommit =
        tab.lastLoadError !== null &&
        tab.lastLoadError.navSeq === tab.navigationSeq &&
        !(httpCode !== undefined && httpCode >= 100);
      if (!isChromiumErrorPageUrl(navUrl) && !sameFailedErrorCommit) {
        this.clearTabLoadError(tab);
      }
      onMetaEvent();
    });
    wc.on("did-navigate-in-page", () => {
      this.clearTabLoadError(tab);
      onMetaEvent();
    });
    wc.on("page-title-updated", (_ev, title) => {
      if (typeof title === "string" && title.trim()) {
        tab.title = title.trim();
      }
      this.syncTabMeta(tab);
    });
    wc.on("login", (ev, req, authInfo, cb) => {
      this.handleWebContentsLogin(
        wc,
        ev as { preventDefault: () => void },
        req as { url?: string },
        authInfo as { isProxy?: boolean; scheme?: string; host?: string; port?: number; realm?: string },
        cb as (username?: string, password?: string) => void,
        tab,
      );
    });

    this.bindWindowOpenAndPopupRecursive(wc, tab.session, tab);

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
    const currentUrl = tab.view.webContents.getURL();
    if (!currentUrl) {
      // CRITICAL (Electron 45 POC): Load about:blank before debugger.attach("1.3") + Page.enable
      // to prevent Page.enable from hanging indefinitely on fresh views.
      try {
        await tab.view.webContents.loadURL("about:blank");
      } catch (err) {
        if (!isAbortedNavigationError(err)) {
          throw err;
        }
      }
    }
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
      ...(input.spaceKind === "user" && this.userPreloadPath
        ? { preload: this.userPreloadPath }
        : {}),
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
      navigationSeq: 0,
      explicitNavSeq: 0,
      lastLoadError: null,
    };
    this.tabs.set(tabId, tab);
    this.tabByWebContents.set(view.webContents as unknown as object, tab);
    this.bindTabEvents(tab);
    this.parkView(tab);

    const targetUrl = normalizeNavigateUrl(input.url?.trim() || "about:blank");
    if (input.spaceKind === "agent") {
      // Pre-warm about:blank and attach CDP debugger eagerly only for AI background Spaces.
      await this.ensurePrewarmed(tab);
      await this.ensureDebuggerAttached(tab);
      if (targetUrl !== "about:blank") {
        await this.navigate({ tabId, url: targetUrl });
      }
    } else {
      // User Space tabs stay detached from CDP debugger on creation to avoid anti-bot login blocks.
      if (targetUrl !== "about:blank") {
        await this.navigate({ tabId, url: targetUrl });
      } else {
        await this.ensurePrewarmed(tab);
      }
    }
    return this.serializeTab(tab);
  }

  async closeTab(tabId: string): Promise<{ ok: true }> {
    const tab = this.tabs.get(tabId);
    if (!tab) return { ok: true };
    this.tabs.delete(tabId);
    for (const [reqId, auth] of this.pendingHttpAuth.entries()) {
      if (auth.tabId === tabId) {
        this.pendingHttpAuth.delete(reqId);
        clearTimeout(auth.timer);
        auth.callback();
        this.emitUiEvent({ kind: "http_auth_resolved", payload: { requestId: reqId } });
      }
    }
    for (const [offerId, offer] of this.pendingSaveOffers.entries()) {
      if (offer.tabId === tabId) {
        this.pendingSaveOffers.delete(offerId);
        clearTimeout(offer.timer);
      }
    }
    if (this.devToolsTargetTabId === tabId) {
      this.closeDevToolsInternal();
    }
    if (this.attachedTabId === tabId) {
      this.attachedTabId = null;
    }
    if (this.attachedViewOnMain === tab.view) {
      this.attachedViewOnMain = null;
      this.wasViewVisibleOnMain = false;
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
      this.ensureViewAttachedToMainWindow(
        nextTab,
        this.attachedViewOnMain !== nextTab.view || !this.wasViewVisibleOnMain,
      );
      this.applySlotBoundsToView(
        nextTab.view,
        this.slotBounds,
        this.shouldShowAttachedView(),
        true,
      );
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
    if (tab.spaceKind === "user" && !readOnly && !tab.debuggerAttached) {
      this.syncTabMeta(tab);
      return { ok: true };
    }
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
    if (
      !this.slotBounds.visible &&
      this.slotBounds.width === 0 &&
      this.slotBounds.height === 0
    ) {
      // Explicit slot hide/unmount must never leak a frozen state to the next open.
      this.overlayFrozen = false;
    }
    let activeTab = this.attachedTabId ? this.tabs.get(this.attachedTabId) : undefined;
    if (!activeTab && this.shouldShowAttachedView() && this.tabs.size > 0) {
      let fallback: ManagedTab | undefined;
      for (const tab of this.tabs.values()) {
        if (tab.spaceId === this.watchedSpaceId) {
          fallback = tab;
          break;
        }
      }
      fallback ??= this.tabs.values().next().value;
      if (fallback) {
        this.attachedTabId = fallback.id;
        activeTab = fallback;
      }
    }
    if (activeTab) {
      const show = this.shouldShowAttachedView();
      if (show) {
        this.ensureViewAttachedToMainWindow(activeTab, !this.wasViewVisibleOnMain);
      }
      this.applySlotBoundsToView(activeTab.view, this.slotBounds, show, true);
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
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        const img = await Promise.race([
          activeTab.view.webContents.capturePage(),
          new Promise<null>((resolve) => {
            timer = setTimeout(() => resolve(null), FREEZE_CAPTURE_TIMEOUT_MS);
            timer.unref?.();
          }),
        ]);
        if (img) {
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
        }
      } catch {
        // still hide native view to prevent z-order penetration
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    // Race guard: if a newer restore arrived while capturePage() was awaiting, do NOT hide.
    if (seq < this.lastOverlaySeq) {
      return { ok: false, dataUrl: null, width: 0, height: 0, seq };
    }
    this.overlayFrozen = true;
    if (activeTab) {
      activeTab.view.setVisible?.(false);
      this.wasViewVisibleOnMain = false;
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
      const show = this.shouldShowAttachedView();
      if (show) {
        this.ensureViewAttachedToMainWindow(activeTab, !this.wasViewVisibleOnMain);
      }
      this.applySlotBoundsToView(activeTab.view, this.slotBounds, show, true);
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
      const show = !hidden && this.shouldShowAttachedView();
      if (show) {
        this.ensureViewAttachedToMainWindow(activeTab, !this.wasViewVisibleOnMain);
      }
      this.applySlotBoundsToView(activeTab.view, this.slotBounds, show, true);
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
      if (prevTab.spaceKind === "user") {
        // Detach debugger on User Space once DevTools closes to avoid persistent anti-bot detection.
        try {
          if (prevTab.view.webContents.debugger.isAttached()) {
            prevTab.view.webContents.debugger.detach();
          }
        } catch {
          // ignore detach failures
        }
        prevTab.debuggerAttached = false;
        prevTab.domainsEnabled = false;
      } else if (!prevTab.view.webContents.debugger.isAttached()) {
        // Defensive re-attach for Agent Spaces if closing DevTools detached CDP debugger.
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
    const wc = tab.view.webContents;
    const normalized = normalizeNavigateUrl(input.url);
    const prevCommittedUrl = wc.isDestroyed() ? "" : wc.getURL();
    const explicitNavSeq = ++tab.explicitNavSeq;
    const navSeq = ++tab.navigationSeq;
    tab.loading = true;
    tab.url = normalized;
    this.clearTabLoadError(tab);
    this.syncTabMeta(tab, { preferTabUrl: true });
    try {
      await wc.loadURL(normalized);
      tab.prewarmed = true;
      tab.loading = wc.isDestroyed() ? false : wc.isLoading();
      const postUrl = wc.isDestroyed() ? "" : wc.getURL();
      const hasNewerTabUrl = tab.navigationSeq !== navSeq && tab.url !== normalized;
      if (
        postUrl &&
        !isChromiumErrorPageUrl(postUrl) &&
        (!hasNewerTabUrl || postUrl !== prevCommittedUrl)
      ) {
        tab.url = postUrl;
      }
      this.syncTabMeta(tab, {
        preferTabUrl:
          isChromiumErrorPageUrl(postUrl) ||
          (hasNewerTabUrl && postUrl === prevCommittedUrl),
      });
      if (
        tab.id === this.attachedTabId &&
        this.shouldShowAttachedView() &&
        !wc.isDestroyed()
      ) {
        this.applySlotBoundsToView(tab.view, this.slotBounds, true, true);
      }
      return this.serializeTab(tab);
    } catch (err) {
      const superseded =
        tab.explicitNavSeq !== explicitNavSeq ||
        (tab.url !== normalized && !isChromiumErrorPageUrl(tab.url));
      if (isAbortedNavigationError(err) || superseded) {
        tab.prewarmed = true;
        const postUrl = wc.isDestroyed() ? "" : wc.getURL();
        const urlAdvancedInWc = Boolean(
          postUrl && postUrl !== prevCommittedUrl && !isChromiumErrorPageUrl(postUrl),
        );
        if (urlAdvancedInWc) {
          tab.url = postUrl;
        }
        tab.loading = wc.isDestroyed() ? false : wc.isLoading();
        this.syncTabMeta(tab, { preferTabUrl: !urlAdvancedInWc });
        if (
          tab.id === this.attachedTabId &&
          this.shouldShowAttachedView() &&
          !wc.isDestroyed()
        ) {
          this.applySlotBoundsToView(tab.view, this.slotBounds, true, true);
        }
        return this.serializeTab(tab);
      }
      const message = err instanceof Error ? err.message : String(err);
      const code =
        typeof (err as { errno?: unknown })?.errno === "number"
          ? Number((err as { errno?: unknown }).errno)
          : -2;
      const alreadyReportedForNav =
        tab.lastLoadError !== null && tab.lastLoadError.navSeq === tab.navigationSeq;
      tab.loading = false;
      tab.lastLoadError = {
        code,
        description: message,
        url: normalized,
        navSeq: tab.navigationSeq,
      };
      this.syncTabMeta(tab, { preferTabUrl: true });
      if (!alreadyReportedForNav) {
        this.emitUiEvent({
          kind: "navigation_error",
          payload: {
            tabId: tab.id,
            code,
            description: message,
            url: normalized,
            message: message || `Error ${code} loading '${normalized}'`,
          },
        });
      }
      throw err;
    }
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
    opts?: {
      signal?: AbortSignal;
      onProgress?: (processed: number, total: number) => void;
    },
  ): Promise<{ imported: number; skipped: number; warnings: string[] }> {
    const sess = this.ensureBrowserSession();
    let imported = 0;
    let skipped = 0;
    let failedCount = 0;
    const warnings: string[] = [];
    const total = cookies.length;
    const CHUNK_SIZE = 25;
    const MAX_DETAIL_WARNINGS = 5;

    for (let offset = 0; offset < total; offset += CHUNK_SIZE) {
      if (opts?.signal?.aborted) {
        break;
      }
      const chunk = cookies.slice(offset, offset + CHUNK_SIZE);
      const settled = await Promise.allSettled(
        chunk.map(async (cookie) => {
          const details = buildNormalizedCookieDetails(cookie);
          if (!details) {
            return { status: "skipped" as const };
          }
          await sess.cookies.set(details);
          return { status: "imported" as const };
        }),
      );
      for (let i = 0; i < settled.length; i += 1) {
        const result = settled[i]!;
        if (result.status === "fulfilled") {
          if (result.value.status === "imported") imported += 1;
          else skipped += 1;
        } else {
          skipped += 1;
          failedCount += 1;
          if (warnings.length < MAX_DETAIL_WARNINGS) {
            const cookie = chunk[i]!;
            const msg = result.reason instanceof Error ? result.reason.message : String(result.reason);
            warnings.push(`Cookie '${cookie.name}' 导入失败: ${msg}`);
          }
        }
      }
      const processed = Math.min(total, offset + chunk.length);
      opts?.onProgress?.(processed, total);
    }
    if (failedCount > MAX_DETAIL_WARNINGS) {
      warnings.push(`另有 ${failedCount - MAX_DETAIL_WARNINGS} 条 Cookie 因校验或站点策略被跳过。`);
    }
    await sess.cookies.flushStore().catch(() => undefined);
    return { imported, skipped, warnings };
  }

  reloadUserTabsAfterCookieImport(): number {
    let reloaded = 0;
    for (const tab of this.tabs.values()) {
      if (tab.spaceKind !== "user") continue;
      const wc = tab.view.webContents;
      if (wc.isDestroyed()) continue;
      const currentUrl = wc.getURL() || tab.url;
      if (!/^https?:\/\//i.test(currentUrl)) continue;
      try {
        wc.reload();
        reloaded += 1;
      } catch {
        // ignore reload failure on individual tab
      }
    }
    return reloaded;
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
      try {
        await tempView.webContents.loadURL(origin);
      } catch (err) {
        if (!isAbortedNavigationError(err)) throw err;
      }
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
    for (const [reqId, auth] of this.pendingHttpAuth.entries()) {
      this.pendingHttpAuth.delete(reqId);
      clearTimeout(auth.timer);
      auth.callback();
    }
    for (const [offerId, offer] of this.pendingSaveOffers.entries()) {
      this.pendingSaveOffers.delete(offerId);
      clearTimeout(offer.timer);
    }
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
    this.attachedViewOnMain = null;
    this.wasViewVisibleOnMain = false;
    this.running = false;
    this.instanceId = null;
    this.overlayFrozen = false;
    this.lastOverlaySeq = 0;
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
