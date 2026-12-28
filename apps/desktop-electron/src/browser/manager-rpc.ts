import type {
  BrowserCookieInput,
  BrowserViewportConfig,
} from "./manager-types.js";

export interface BrowserRpcTarget {
  launch: (input?: { viewport?: Partial<BrowserViewportConfig> }) => Promise<unknown>;
  stopAll: () => Promise<unknown>;
  resetProfile: () => Promise<unknown>;
  getSyncState: () => unknown;
  createIsolatedContext: (spaceId: string) => Promise<unknown>;
  disposeIsolatedContext: (browserContextId: string) => Promise<unknown>;
  createTab: (input: {
    spaceId: string;
    spaceKind: "user" | "agent";
    browserContextId?: string | null;
    url?: string;
    readOnly?: boolean;
  }) => Promise<unknown>;
  closeTab: (tabId: string) => Promise<unknown>;
  setWatchedTarget: (input: {
    spaceId: string;
    tabId: string | null;
    readOnly: boolean;
  }) => Promise<unknown>;
  setTabReadOnly: (tabId: string, readOnly: boolean) => Promise<unknown>;
  navigate: (input: { tabId: string; url: string }) => Promise<unknown>;
  reload: (tabId: string) => Promise<unknown>;
  goBack: (tabId: string) => Promise<unknown>;
  goForward: (tabId: string) => Promise<unknown>;
  setViewport: (viewport: BrowserViewportConfig) => Promise<unknown>;
  sendCdp: (
    tabId: string | null,
    method: string,
    params?: Record<string, unknown>,
  ) => Promise<unknown>;
  evaluate: (input: {
    tabId: string;
    expression: string;
    awaitPromise?: boolean;
  }) => Promise<unknown>;
  getAllCookies: () => Promise<unknown>;
  clearAllCookies: () => Promise<unknown>;
  setCookies: (cookies: ReadonlyArray<BrowserCookieInput>) => Promise<unknown>;
  importOriginLocalStorage: (input: {
    origin: string;
    items: Array<{ name: string; value: string }>;
  }) => Promise<unknown>;
  openLoginWindow: (url?: string) => Promise<unknown>;
  closeLoginWindow: () => Promise<unknown>;
}

export async function dispatchBrowserRpc(
  target: BrowserRpcTarget,
  action: string,
  payload: Record<string, unknown> = {},
): Promise<unknown> {
  switch (action) {
    case "launch":
      return target.launch(payload as { viewport?: Partial<BrowserViewportConfig> });
    case "stopAll":
      return target.stopAll();
    case "resetProfile":
      return target.resetProfile();
    case "getSyncState":
      return target.getSyncState();
    case "createIsolatedContext":
      return target.createIsolatedContext(String(payload.spaceId ?? "agent"));
    case "disposeIsolatedContext":
      return target.disposeIsolatedContext(String(payload.browserContextId ?? ""));
    case "createTab":
      return target.createTab({
        spaceId: String(payload.spaceId ?? "space-user"),
        spaceKind: payload.spaceKind === "agent" ? "agent" : "user",
        browserContextId:
          typeof payload.browserContextId === "string" ? payload.browserContextId : null,
        url: typeof payload.url === "string" ? payload.url : undefined,
        readOnly: typeof payload.readOnly === "boolean" ? payload.readOnly : undefined,
      });
    case "closeTab":
      return target.closeTab(String(payload.tabId ?? ""));
    case "setWatchedTarget":
      return target.setWatchedTarget({
        spaceId: String(payload.spaceId ?? "space-user"),
        tabId: typeof payload.tabId === "string" ? payload.tabId : null,
        readOnly: Boolean(payload.readOnly),
      });
    case "setTabReadOnly":
      return target.setTabReadOnly(String(payload.tabId ?? ""), Boolean(payload.readOnly));
    case "navigate":
      return target.navigate({
        tabId: String(payload.tabId ?? ""),
        url: String(payload.url ?? "about:blank"),
      });
    case "reload":
      return target.reload(String(payload.tabId ?? ""));
    case "goBack":
      return target.goBack(String(payload.tabId ?? ""));
    case "goForward":
      return target.goForward(String(payload.tabId ?? ""));
    case "setViewport":
      return target.setViewport(payload as unknown as BrowserViewportConfig);
    case "sendCdp":
      return target.sendCdp(
        typeof payload.tabId === "string" ? payload.tabId : null,
        String(payload.method ?? ""),
        payload.params && typeof payload.params === "object"
          ? (payload.params as Record<string, unknown>)
          : undefined,
      );
    case "evaluate":
      return target.evaluate({
        tabId: String(payload.tabId ?? ""),
        expression: String(payload.expression ?? ""),
        awaitPromise:
          typeof payload.awaitPromise === "boolean" ? payload.awaitPromise : true,
      });
    case "getAllCookies":
      return target.getAllCookies();
    case "clearAllCookies":
      return target.clearAllCookies();
    case "setCookies":
      return target.setCookies(
        Array.isArray(payload.cookies)
          ? (payload.cookies as BrowserCookieInput[])
          : [],
      );
    case "importOriginLocalStorage":
      return target.importOriginLocalStorage({
        origin: String(payload.origin ?? ""),
        items: Array.isArray(payload.items)
          ? (payload.items as Array<{ name: string; value: string }>)
          : [],
      });
    case "openLoginWindow":
      return target.openLoginWindow(
        typeof payload.url === "string" ? payload.url : undefined,
      );
    case "closeLoginWindow":
      return target.closeLoginWindow();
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
