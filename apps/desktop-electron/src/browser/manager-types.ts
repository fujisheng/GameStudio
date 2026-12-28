import {
  BaseWindow,
  BrowserWindow,
  Menu,
  WebContentsView,
  session,
  type MenuItemConstructorOptions,
} from "electron";
import type { ElectronBrowserUiEvent } from "../contracts.js";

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

export type PreloadIpcListener = (event: { sender: unknown }, payload: unknown) => void;

export interface PreloadIpcMainLike {
  on: (channel: string, listener: PreloadIpcListener) => unknown;
  removeListener?: (channel: string, listener: PreloadIpcListener) => unknown;
  off?: (channel: string, listener: PreloadIpcListener) => unknown;
}

export interface ManagedTab {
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

export interface PendingHttpAuthEntry {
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

export interface PendingSaveOfferEntry {
  offerId: string;
  tabId: string;
  origin: string;
  host: string;
  username: string;
  password: string;
  mode: "save" | "update";
  timer: ReturnType<typeof setTimeout>;
}

export const CHROMIUM_ERR_ABORTED = -3;
export const FREEZE_CAPTURE_TIMEOUT_MS = 600;

export const DEFAULT_VIEWPORT: BrowserViewportConfig = {
  width: 1280,
  height: 800,
  deviceScaleFactor: 1,
  preset: "desktop",
};

export const USER_SAFE_PERMISSIONS = new Set([
  "clipboard-read",
  "clipboard-sanitized-write",
  "fullscreen",
  "pointerLock",
]);

export function createDefaultRuntimeFactory(): ElectronBrowserRuntimeFactory {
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
