import type {
  BuiltinBrowserConsoleEntry,
  BuiltinBrowserCookie,
  BuiltinBrowserEngineMode,
  BuiltinBrowserLaunchMode,
  BuiltinBrowserMirrorSource,
  BuiltinBrowserRenderMode,
  BuiltinBrowserRuntimeInfo,
  BuiltinBrowserViewport,
} from "@gamestudio/protocol";

export interface EngineTabState {
  id: string;
  sessionId?: string;
  spaceId: string;
  browserContextId: string | null;
  title: string;
  url: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
}

export interface EngineFrameEvent {
  tabId: string;
  format: "jpeg" | "png";
  dataBase64: string;
  width: number;
  height: number;
  timestamp: number;
}

export interface EngineEventCallbacks {
  onStateDirty: () => void;
  onTabUpdated: (tab: Partial<EngineTabState> & { id: string }) => void;
  onTabClosed?: (tabId: string, spaceId: string) => void;
  onConsoleEntry: (entry: BuiltinBrowserConsoleEntry) => void;
  onFrame?: (frame: EngineFrameEvent) => void;
  onDevToolsStateChanged?: (open: boolean) => void;
  onLoginWindowClosed?: () => void;
  onDialogOpened?: (dialog: {
    tabId: string;
    type: string;
    message: string;
    defaultPrompt?: string;
    url?: string;
  }) => void;
  onDialogClosed?: (info: { tabId: string }) => void;
  onPopupCreated?: (info: { openerTabId: string; tab: EngineTabState; activate?: boolean }) => void;
  onDownload?: (download: {
    tabId: string | null;
    url: string;
    suggestedFilename: string;
    savePath: string | null;
    state: "started" | "completed" | "canceled" | "failed";
  }) => void;
  onUnexpectedDisconnect?: (info: {
    prevMode: BuiltinBrowserLaunchMode;
    wasIntentional: boolean;
  }) => void;
}

export interface EngineLaunchOptions {
  mode: BuiltinBrowserLaunchMode;
  initialUrl: string;
  viewport: BuiltinBrowserViewport;
  allowAutoProvision: boolean;
}

export interface EngineLoginWindowResult {
  restarted: boolean;
  mode: BuiltinBrowserLaunchMode;
  discoveredTabs?: EngineTabState[];
}

export interface BrowserEngineAdapter {
  readonly mode: BuiltinBrowserEngineMode;
  readonly renderMode: BuiltinBrowserRenderMode;

  isRunning(): boolean;
  getLaunchMode(): BuiltinBrowserLaunchMode;
  getInstanceId(): string | null;
  getCdpWsUrl(): string | null;
  getProfileDir(): string;
  getProfileSizeBytes(): number;
  getRuntimeInfo(): BuiltinBrowserRuntimeInfo;
  isScreencastActive(): boolean;
  isDevToolsOpen(): boolean;

  provisionRuntime(opts: {
    mirror: BuiltinBrowserMirrorSource;
    customMirrorUrl?: string;
    version?: string;
    forceReinstall: boolean;
  }): Promise<void>;
  removeRuntime(): Promise<void>;
  resetProfile(): Promise<string>;

  launch(opts: EngineLaunchOptions): Promise<{
    discoveredTabs?: EngineTabState[];
    viewport: BuiltinBrowserViewport;
  }>;
  stop(opts?: { preserveModeSwitch?: boolean }): Promise<void>;
  close(): Promise<void>;

  openLoginWindow(opts: {
    url?: string;
    viewport: BuiltinBrowserViewport;
    allowAutoProvision: boolean;
  }): Promise<EngineLoginWindowResult>;
  closeLoginWindow(opts: {
    url?: string;
    viewport: BuiltinBrowserViewport;
    allowAutoProvision: boolean;
  }): Promise<EngineLoginWindowResult>;

  createIsolatedContext(spaceId: string): Promise<string | null>;
  disposeIsolatedContext(browserContextId: string): Promise<void>;

  createTab(opts: {
    spaceId: string;
    spaceKind: "user" | "agent";
    browserContextId: string | null;
    url: string;
    viewport: BuiltinBrowserViewport;
    switchWatched: boolean;
    readOnly: boolean;
  }): Promise<EngineTabState>;
  activateTab(tabId: string, opts: { activateTarget: boolean }): Promise<void>;
  closeTab(tabId: string): Promise<void>;
  setWatchedTarget?(opts: {
    spaceId: string;
    tabId: string | null;
    readOnly: boolean;
  }): Promise<void>;
  setTabReadOnly?(tabId: string, readOnly: boolean): Promise<void>;

  navigate(tabId: string, url: string): Promise<Partial<EngineTabState>>;
  reload(tabId: string): Promise<void>;
  goBack(tabId: string): Promise<Partial<EngineTabState>>;
  goForward(tabId: string): Promise<Partial<EngineTabState>>;
  refreshTabHistory(tabId: string): Promise<Partial<EngineTabState>>;
  setViewport(viewport: BuiltinBrowserViewport, tabId?: string | null): Promise<void>;

  sendCdp(
    tabId: string | null,
    method: string,
    params?: Record<string, unknown>,
    opts?: { timeoutMs?: number },
  ): Promise<Record<string, unknown>>;
  evaluate(
    tabId: string,
    expression: string,
    opts?: { awaitPromise?: boolean; timeoutMs?: number },
  ): Promise<{ type: string; value: unknown; exception: string | null }>;

  getAllCookies(tabId: string): Promise<Array<Record<string, unknown>>>;
  clearAllCookies(tabId: string): Promise<void>;
  setCookies(
    tabId: string,
    cookies: ReadonlyArray<BuiltinBrowserCookie>,
  ): Promise<{ imported: number; skipped: number; warnings: string[] }>;
  importOriginLocalStorage(
    origin: string,
    items: Array<{ name: string; value: string }>,
    existingTabId?: string | null,
  ): Promise<boolean>;

  dispatchMouseEvent(tabId: string, params: Record<string, unknown>): Promise<void>;
  dispatchKeyEvent(tabId: string, params: Record<string, unknown>): Promise<void>;
  insertText(tabId: string, text: string): Promise<void>;

  startScreencast(tabId: string, viewport: BuiltinBrowserViewport): Promise<void>;
  stopScreencast(): Promise<void>;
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

export function tryParseHttpOrigin(rawUrl: string): string | null {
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

export function formatCdpRemoteObject(arg: Record<string, unknown>): string {
  if (arg.value !== undefined) {
    return typeof arg.value === "string" ? arg.value : JSON.stringify(arg.value);
  }
  if (typeof arg.description === "string") return arg.description;
  if (typeof arg.unserializableValue === "string") return arg.unserializableValue;
  return String(arg.type ?? "unknown");
}
