import http from "node:http";
import type {
  BuiltinBrowserConsoleEntry,
  BuiltinBrowserCookie,
  BuiltinBrowserElectronBridgeRegisterBody,
  BuiltinBrowserLaunchMode,
  BuiltinBrowserMirrorSource,
  BuiltinBrowserRuntimeInfo,
  BuiltinBrowserViewport,
} from "@gamestudio/protocol";
import { ServiceError, type ServiceErrorStatusCode } from "../../services/json-helpers.js";
import type {
  BrowserEngineAdapter,
  EngineEventCallbacks,
  EngineLaunchOptions,
  EngineLoginWindowResult,
  EngineTabState,
} from "./engine-adapter.js";

/** Strict SSRF guard: only accept `http://127.0.0.1:<port>` loopback bridge endpoints. */
export function assertLoopbackBridgeUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ServiceError("无效的 Electron 桥接地址", 400, "INVALID_BRIDGE_URL");
  }
  if (parsed.protocol !== "http:") {
    throw new ServiceError("Electron 桥接地址必须使用 http:// 协议", 400, "INVALID_BRIDGE_URL");
  }
  if (parsed.hostname !== "127.0.0.1") {
    throw new ServiceError("Electron 桥接地址仅允许绑定 127.0.0.1 回环接口", 400, "INVALID_BRIDGE_URL");
  }
  const portNum = Number(parsed.port);
  if (!Number.isInteger(portNum) || portNum <= 0 || portNum > 65535) {
    throw new ServiceError("Electron 桥接地址必须包含有效端口", 400, "INVALID_BRIDGE_URL");
  }
  if (parsed.username || parsed.password || (parsed.pathname && parsed.pathname !== "/")) {
    throw new ServiceError("Electron 桥接地址不能包含凭据或子路径", 400, "INVALID_BRIDGE_URL");
  }
  return parsed;
}

export class ElectronNativeBrowserAdapter implements BrowserEngineAdapter {
  readonly mode = "electron-native" as const;
  readonly renderMode = "direct" as const;

  readonly bridgeId: string;
  private readonly baseUrl: URL;
  private readonly token: string;
  private readonly profileDir: string;
  private readonly electronVersion: string;
  private readonly chromiumVersion: string;

  private connected = false;
  private closed = false;
  private running = false;
  private instanceId: string | null = null;
  private launchMode: BuiltinBrowserLaunchMode = "headless";
  private devToolsOpen = false;
  private sseReq: http.ClientRequest | null = null;
  private disconnectNotified = false;

  constructor(
    config: BuiltinBrowserElectronBridgeRegisterBody,
    private readonly callbacks: EngineEventCallbacks,
    private readonly onDisconnected: (bridgeId: string, reason: string) => void,
  ) {
    this.baseUrl = assertLoopbackBridgeUrl(config.url);
    this.token = config.token;
    this.bridgeId = config.bridgeId;
    this.profileDir = config.profileDir;
    this.electronVersion = config.electronVersion ?? "";
    this.chromiumVersion = config.chromiumVersion ?? "";
  }

  isRunning(): boolean {
    return this.connected && this.running;
  }

  getLaunchMode(): BuiltinBrowserLaunchMode {
    return this.launchMode;
  }

  getInstanceId(): string | null {
    return this.instanceId;
  }

  getCdpWsUrl(): string | null {
    return null;
  }

  getProfileDir(): string {
    return this.profileDir;
  }

  getProfileSizeBytes(): number {
    return 0;
  }

  isScreencastActive(): boolean {
    return false;
  }

  isDevToolsOpen(): boolean {
    return this.devToolsOpen;
  }

  getRuntimeInfo(): BuiltinBrowserRuntimeInfo {
    const versionLabel = this.chromiumVersion
      ? `${this.chromiumVersion} (Electron ${this.electronVersion || "45"})`
      : this.electronVersion || "Electron";
    return {
      status: "ready",
      ready: true,
      engine: "electron",
      managedDir: this.profileDir,
      executablePath: null,
      version: versionLabel,
      platform: `${process.platform}-${process.arch}`,
      channel: "Electron",
      source: "electron-native",
      progressPercent: 100,
      downloadedBytes: 0,
      totalBytes: null,
      error: null,
      isolationNote:
        "Electron 原生隔离 Session 直渲模式，Cookie 与站点存储保存在 userData 专属插件目录，不依赖本机浏览器。",
    };
  }

  async connect(): Promise<{
    running: boolean;
    instanceId: string | null;
    devToolsOpen: boolean;
    watchedSpaceId: string;
    attachedTabId: string | null;
    viewport: BuiltinBrowserViewport;
    tabs: EngineTabState[];
  }> {
    await this.httpGetJson("/bridge/health");
    this.connected = true;
    try {
      const sync = (await this.rpc("getSyncState", {})) as {
        running: boolean;
        instanceId: string | null;
        devToolsOpen: boolean;
        watchedSpaceId: string;
        attachedTabId: string | null;
        viewport: BuiltinBrowserViewport;
        tabs: EngineTabState[];
      };
      this.running = Boolean(sync.running);
      this.instanceId = sync.instanceId ?? null;
      this.devToolsOpen = Boolean(sync.devToolsOpen);
      this.startSseLoop();
      return sync;
    } catch (err) {
      this.connected = false;
      this.running = false;
      if (this.sseReq) {
        this.sseReq.destroy();
        this.sseReq = null;
      }
      throw err;
    }
  }

  private notifyDisconnect(reason: string): void {
    if (this.closed || this.disconnectNotified) return;
    this.disconnectNotified = true;
    this.connected = false;
    this.running = false;
    this.onDisconnected(this.bridgeId, reason);
  }

  private startSseLoop(): void {
    if (this.sseReq) {
      this.sseReq.destroy();
      this.sseReq = null;
    }
    const req = http.request(
      {
        hostname: this.baseUrl.hostname,
        port: Number(this.baseUrl.port),
        path: "/bridge/events",
        method: "GET",
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: "text/event-stream",
        },
      },
      (res) => {
        if ((res.statusCode ?? 0) !== 200) {
          res.resume();
          this.notifyDisconnect(`SSE HTTP ${res.statusCode ?? 0}`);
          return;
        }
        let buffer = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          buffer += chunk;
          let idx = buffer.indexOf("\n\n");
          while (idx >= 0) {
            const rawBlock = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            this.handleSseBlock(rawBlock);
            idx = buffer.indexOf("\n\n");
          }
        });
        res.on("end", () => {
          this.notifyDisconnect("SSE stream ended");
        });
        res.on("error", (err) => {
          this.notifyDisconnect(err.message);
        });
      },
    );
    req.on("error", (err) => {
      this.notifyDisconnect(err.message);
    });
    req.end();
    this.sseReq = req;
  }

  private handleSseBlock(block: string): void {
    const lines = block.split("\n");
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const rawJson = line.slice(5).trim();
      if (!rawJson) continue;
      let evt: Record<string, unknown>;
      try {
        evt = JSON.parse(rawJson) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (evt.type === "tab_updated" && evt.tab && typeof evt.tab === "object") {
        this.callbacks.onTabUpdated(evt.tab as Partial<EngineTabState> & { id: string });
      } else if (evt.type === "tab_closed") {
        this.callbacks.onTabClosed?.(String(evt.tabId ?? ""), String(evt.spaceId ?? ""));
      } else if (evt.type === "console" && evt.entry && typeof evt.entry === "object") {
        this.callbacks.onConsoleEntry(evt.entry as BuiltinBrowserConsoleEntry);
      } else if (evt.type === "dialog_opened" && evt.dialog && typeof evt.dialog === "object") {
        const d = evt.dialog as {
          type?: string;
          message?: string;
          defaultPrompt?: string;
          url?: string;
        };
        this.callbacks.onDialogOpened?.({
          tabId: String(evt.tabId ?? ""),
          type: String(d.type ?? "alert"),
          message: String(d.message ?? ""),
          ...(typeof d.defaultPrompt === "string" ? { defaultPrompt: d.defaultPrompt } : {}),
          ...(typeof d.url === "string" ? { url: d.url } : {}),
        });
      } else if (evt.type === "dialog_closed") {
        this.callbacks.onDialogClosed?.({ tabId: String(evt.tabId ?? "") });
      } else if (evt.type === "popup_created" && evt.tab && typeof evt.tab === "object") {
        this.callbacks.onPopupCreated?.({
          openerTabId: String(evt.openerTabId ?? ""),
          tab: evt.tab as EngineTabState,
          ...(typeof evt.activate === "boolean" ? { activate: evt.activate } : {}),
        });
      } else if (evt.type === "download" && evt.download && typeof evt.download === "object") {
        const dl = evt.download as {
          url?: string;
          suggestedFilename?: string;
          savePath?: string | null;
          state?: "started" | "completed" | "canceled" | "failed";
        };
        this.callbacks.onDownload?.({
          tabId: typeof evt.tabId === "string" ? evt.tabId : null,
          url: String(dl.url ?? ""),
          suggestedFilename: String(dl.suggestedFilename ?? "download"),
          savePath: typeof dl.savePath === "string" ? dl.savePath : null,
          state: dl.state ?? "started",
        });
      } else if (evt.type === "devtools_changed") {
        this.devToolsOpen = Boolean(evt.open);
        this.callbacks.onDevToolsStateChanged?.(this.devToolsOpen);
      } else if (evt.type === "login_window_closed") {
        this.launchMode = "headless";
        this.callbacks.onLoginWindowClosed?.();
      } else if (evt.type === "stopped") {
        this.running = false;
        this.instanceId = null;
        this.launchMode = "headless";
        this.devToolsOpen = false;
        this.callbacks.onStateDirty();
      }
    }
  }

  private httpGetJson(urlPath: string): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: this.baseUrl.hostname,
          port: Number(this.baseUrl.port),
          path: urlPath,
          method: "GET",
          headers: { Authorization: `Bearer ${this.token}` },
          timeout: 5_000,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            if ((res.statusCode ?? 500) >= 400) {
              reject(
                new ServiceError(
                  `Electron 桥接健康检查失败 (HTTP ${res.statusCode})`,
                  502,
                  "ELECTRON_BRIDGE_HEALTH_FAILED",
                ),
              );
              return;
            }
            try {
              resolve(JSON.parse(text) as Record<string, unknown>);
            } catch {
              reject(new ServiceError("Electron 桥接返回无效 JSON", 502, "ELECTRON_BRIDGE_BAD_JSON"));
            }
          });
        },
      );
      req.on("timeout", () => {
        req.destroy(new Error("Electron bridge health timeout"));
      });
      req.on("error", (err) => {
        reject(
          new ServiceError(
            `无法连接 Electron 浏览器桥接: ${err.message}`,
            502,
            "ELECTRON_BRIDGE_UNREACHABLE",
          ),
        );
      });
      req.end();
    });
  }

  async rpc<T = unknown>(
    action: string,
    payload: Record<string, unknown> = {},
    timeoutMs = 20_000,
  ): Promise<T> {
    if (this.closed) {
      throw new ServiceError("Electron 浏览器桥接已关闭", 503, "ELECTRON_BRIDGE_CLOSED");
    }
    const body = JSON.stringify({ action, payload });
    return new Promise<T>((resolve, reject) => {
      let timedOut = false;
      const req = http.request(
        {
          hostname: this.baseUrl.hostname,
          port: Number(this.baseUrl.port),
          path: "/bridge/rpc",
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.token}`,
            "Content-Type": "application/json; charset=utf-8",
            "Content-Length": Buffer.byteLength(body),
          },
          timeout: timeoutMs,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            let parsed: { ok?: boolean; data?: T; error?: string; code?: string; statusCode?: number };
            try {
              parsed = JSON.parse(text) as typeof parsed;
            } catch {
              reject(new ServiceError("Electron 桥接响应解析失败", 502, "ELECTRON_BRIDGE_BAD_JSON"));
              return;
            }
            if (!parsed.ok || (res.statusCode ?? 500) >= 400) {
              const status =
                typeof parsed.statusCode === "number"
                  ? parsed.statusCode
                  : (res.statusCode ?? 500);
              const statusCode: ServiceErrorStatusCode =
                status === 400 ||
                status === 401 ||
                status === 403 ||
                status === 404 ||
                status === 409 ||
                status === 429 ||
                status === 502 ||
                status === 503 ||
                status === 504
                  ? status
                  : 500;
              reject(
                new ServiceError(
                  parsed.error || `Electron RPC '${action}' failed`,
                  statusCode,
                  parsed.code || "ELECTRON_BRIDGE_RPC_FAILED",
                ),
              );
              return;
            }
            resolve(parsed.data as T);
          });
        },
      );
      req.on("timeout", () => {
        timedOut = true;
        req.destroy(new Error(`Electron RPC '${action}' timed out after ${timeoutMs}ms`));
      });
      req.on("error", (err) => {
        if (timedOut) {
          reject(
            new ServiceError(
              `Electron RPC '${action}' timed out after ${timeoutMs}ms`,
              504,
              "ELECTRON_BRIDGE_RPC_TIMEOUT",
            ),
          );
          return;
        }
        this.notifyDisconnect(err.message);
        reject(
          new ServiceError(
            `Electron 浏览器桥接通信失败: ${err.message}`,
            502,
            "ELECTRON_BRIDGE_RPC_ERROR",
          ),
        );
      });
      req.write(body);
      req.end();
    });
  }

  async provisionRuntime(_opts: {
    mirror: BuiltinBrowserMirrorSource;
    customMirrorUrl?: string;
    version?: string;
    forceReinstall: boolean;
  }): Promise<void> {
    // Electron ships with its own built-in Chromium runtime.
  }

  async removeRuntime(): Promise<void> {
    await this.stop();
  }

  async resetProfile(): Promise<string> {
    const res = await this.rpc<{ profileDir: string }>("resetProfile", {});
    this.running = false;
    this.instanceId = null;
    this.devToolsOpen = false;
    return res.profileDir || this.profileDir;
  }

  async launch(opts: EngineLaunchOptions): Promise<{
    discoveredTabs?: EngineTabState[];
    viewport: BuiltinBrowserViewport;
  }> {
    const res = await this.rpc<{
      instanceId: string;
      profileDir: string;
      viewport: BuiltinBrowserViewport;
    }>("launch", { viewport: opts.viewport });
    this.running = true;
    this.instanceId = res.instanceId;
    this.launchMode = opts.mode;
    return { viewport: res.viewport ?? opts.viewport };
  }

  async stop(): Promise<void> {
    this.running = false;
    this.instanceId = null;
    this.launchMode = "headless";
    this.devToolsOpen = false;
    if (!this.closed && this.connected) {
      await this.rpc("stopAll", {}).catch(() => undefined);
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    this.connected = false;
    this.running = false;
    if (this.sseReq) {
      this.sseReq.destroy();
      this.sseReq = null;
    }
  }

  async openLoginWindow(opts: { url?: string }): Promise<EngineLoginWindowResult> {
    await this.rpc("openLoginWindow", opts.url ? { url: opts.url } : {});
    this.launchMode = "headed";
    return { restarted: false, mode: "headed" };
  }

  async closeLoginWindow(_opts?: { url?: string }): Promise<EngineLoginWindowResult> {
    await this.rpc("closeLoginWindow", {});
    this.launchMode = "headless";
    return { restarted: false, mode: "headless" };
  }

  async createIsolatedContext(spaceId: string): Promise<string | null> {
    const res = await this.rpc<{ browserContextId: string }>("createIsolatedContext", {
      spaceId,
    });
    return res.browserContextId || null;
  }

  async disposeIsolatedContext(browserContextId: string): Promise<void> {
    await this.rpc("disposeIsolatedContext", { browserContextId }).catch(() => undefined);
  }

  async createTab(opts: {
    spaceId: string;
    spaceKind: "user" | "agent";
    browserContextId: string | null;
    url: string;
    viewport: BuiltinBrowserViewport;
    switchWatched: boolean;
    readOnly: boolean;
  }): Promise<EngineTabState> {
    return this.rpc<EngineTabState>("createTab", {
      spaceId: opts.spaceId,
      spaceKind: opts.spaceKind,
      browserContextId: opts.browserContextId,
      url: opts.url,
      readOnly: opts.readOnly,
    });
  }

  async activateTab(_tabId: string, _opts: { activateTarget: boolean }): Promise<void> {
    // Reparenting is driven explicitly via setWatchedTarget on watched space changes.
  }

  async closeTab(tabId: string): Promise<void> {
    await this.rpc("closeTab", { tabId });
  }

  async setWatchedTarget(opts: {
    spaceId: string;
    tabId: string | null;
    readOnly: boolean;
  }): Promise<void> {
    await this.rpc("setWatchedTarget", {
      spaceId: opts.spaceId,
      tabId: opts.tabId,
      readOnly: opts.readOnly,
    });
  }

  async setTabReadOnly(tabId: string, readOnly: boolean): Promise<void> {
    await this.rpc("setTabReadOnly", { tabId, readOnly });
  }

  async navigate(tabId: string, url: string): Promise<Partial<EngineTabState>> {
    return this.rpc<EngineTabState>("navigate", { tabId, url }, 25_000);
  }

  async reload(tabId: string): Promise<void> {
    await this.rpc("reload", { tabId });
  }

  async goBack(tabId: string): Promise<Partial<EngineTabState>> {
    return this.rpc<EngineTabState>("goBack", { tabId });
  }

  async goForward(tabId: string): Promise<Partial<EngineTabState>> {
    return this.rpc<EngineTabState>("goForward", { tabId });
  }

  async refreshTabHistory(tabId: string): Promise<Partial<EngineTabState>> {
    const sync = await this.rpc<{ tabs: EngineTabState[] }>("getSyncState", {});
    const found = sync.tabs.find((t) => t.id === tabId);
    return found
      ? {
          url: found.url,
          title: found.title,
          loading: found.loading,
          canGoBack: found.canGoBack,
          canGoForward: found.canGoForward,
        }
      : {};
  }

  async setViewport(viewport: BuiltinBrowserViewport, _tabId?: string | null): Promise<void> {
    await this.rpc("setViewport", viewport as unknown as Record<string, unknown>);
  }

  async sendCdp(
    tabId: string | null,
    method: string,
    params?: Record<string, unknown>,
    opts?: { timeoutMs?: number },
  ): Promise<Record<string, unknown>> {
    return this.rpc<Record<string, unknown>>(
      "sendCdp",
      { tabId, method, params: params ?? {} },
      opts?.timeoutMs ?? 20_000,
    );
  }

  async evaluate(
    tabId: string,
    expression: string,
    opts?: { awaitPromise?: boolean; timeoutMs?: number },
  ): Promise<{ type: string; value: unknown; exception: string | null }> {
    return this.rpc(
      "evaluate",
      { tabId, expression, awaitPromise: opts?.awaitPromise ?? true },
      opts?.timeoutMs ?? 20_000,
    );
  }

  async getAllCookies(_tabId: string): Promise<Array<Record<string, unknown>>> {
    const res = await this.rpc<{ cookies: Array<Record<string, unknown>> }>("getAllCookies", {});
    return Array.isArray(res.cookies) ? res.cookies : [];
  }

  async clearAllCookies(_tabId: string): Promise<void> {
    await this.rpc("clearAllCookies", {});
  }

  async setCookies(
    _tabId: string,
    cookies: ReadonlyArray<BuiltinBrowserCookie>,
  ): Promise<{ imported: number; skipped: number; warnings: string[] }> {
    return this.rpc("setCookies", { cookies });
  }

  async importOriginLocalStorage(
    origin: string,
    items: Array<{ name: string; value: string }>,
  ): Promise<boolean> {
    const res = await this.rpc<{ ok: boolean }>("importOriginLocalStorage", {
      origin,
      items,
    });
    return Boolean(res.ok);
  }

  async dispatchMouseEvent(tabId: string, params: Record<string, unknown>): Promise<void> {
    await this.sendCdp(tabId, "Input.dispatchMouseEvent", params, { timeoutMs: 3_000 });
  }

  async dispatchKeyEvent(tabId: string, params: Record<string, unknown>): Promise<void> {
    await this.sendCdp(tabId, "Input.dispatchKeyEvent", params, { timeoutMs: 3_000 });
  }

  async insertText(tabId: string, text: string): Promise<void> {
    await this.sendCdp(tabId, "Input.insertText", { text }, { timeoutMs: 3_000 });
  }

  async startScreencast(): Promise<void> {
    // Direct-render WebContentsView does not use CDP screencast streaming.
  }

  async stopScreencast(): Promise<void> {
    // No-op in direct-render mode.
  }
}
