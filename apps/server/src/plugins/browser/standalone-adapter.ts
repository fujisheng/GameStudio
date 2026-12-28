import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  BuiltinBrowserConsoleEntry,
  BuiltinBrowserCookie,
  BuiltinBrowserLaunchMode,
  BuiltinBrowserMirrorSource,
  BuiltinBrowserRuntimeInfo,
  BuiltinBrowserViewport,
} from "@gamestudio/protocol";
import { ServiceError } from "../../services/json-helpers.js";
import { CdpClient, type CdpEventPayload } from "./cdp-client.js";
import {
  formatCdpRemoteObject,
  normalizeNavigateUrl,
  type BrowserEngineAdapter,
  type EngineEventCallbacks,
  type EngineLaunchOptions,
  type EngineLoginWindowResult,
  type EngineTabState,
} from "./engine-adapter.js";
import {
  ManagedChromiumRuntimeManager,
  type LaunchedIsolatedBrowser,
} from "./runtime-manager.js";
import { normalizeStorageStateCookiesForCdp } from "./sdk-helpers.js";

export interface StandaloneChromiumAdapterHooks {
  inspectRuntimeOverride?: () => BuiltinBrowserRuntimeInfo;
  launchRuntime?: (opts: {
    executablePath: string;
    initialUrl: string;
    viewport: BuiltinBrowserViewport;
    mode?: BuiltinBrowserLaunchMode;
    onExit?: (code: number | null, signal: NodeJS.Signals | null) => void;
  }) => Promise<LaunchedIsolatedBrowser>;
}

export class StandaloneChromiumAdapter implements BrowserEngineAdapter {
  readonly mode = "standalone-chromium" as const;
  readonly renderMode = "stream" as const;

  private cdp: CdpClient | null = null;
  private browserProcess: LaunchedIsolatedBrowser | null = null;
  private launchMode: BuiltinBrowserLaunchMode = "headless";
  private intentionalStop = false;
  private sessionByTabId = new Map<string, string>();
  private tabIdBySessionId = new Map<string, string>();
  private tabMetaById = new Map<string, { spaceId: string; browserContextId: string | null }>();
  private downloadMetaByGuid = new Map<
    string,
    { tabId: string | null; url: string; suggestedFilename: string; savePath: string | null }
  >();
  private screencastTabId: string | null = null;
  private viewport: BuiltinBrowserViewport = {
    width: 1280,
    height: 800,
    deviceScaleFactor: 1,
    preset: "desktop",
  };

  constructor(
    readonly runtimeManager: ManagedChromiumRuntimeManager,
    private readonly hooks: StandaloneChromiumAdapterHooks,
    private readonly callbacks: EngineEventCallbacks,
  ) {}

  isRunning(): boolean {
    return Boolean(this.cdp?.isOpen());
  }

  getLaunchMode(): BuiltinBrowserLaunchMode {
    return this.launchMode;
  }

  getInstanceId(): string | null {
    return this.browserProcess?.instanceId ?? null;
  }

  getCdpWsUrl(): string | null {
    return this.browserProcess?.wsUrl ?? null;
  }

  getProfileDir(): string {
    return this.runtimeManager.defaultProfileDir;
  }

  getProfileSizeBytes(): number {
    return this.runtimeManager.getProfileSizeBytes();
  }

  getRuntimeInfo(): BuiltinBrowserRuntimeInfo {
    return this.hooks.inspectRuntimeOverride
      ? this.hooks.inspectRuntimeOverride()
      : this.runtimeManager.inspect();
  }

  isScreencastActive(): boolean {
    return Boolean(this.screencastTabId);
  }

  isDevToolsOpen(): boolean {
    return false;
  }

  async provisionRuntime(opts: {
    mirror: BuiltinBrowserMirrorSource;
    customMirrorUrl?: string;
    version?: string;
    forceReinstall: boolean;
  }): Promise<void> {
    if (opts.forceReinstall && this.isRunning()) {
      await this.stop();
    }
    await this.runtimeManager.provision(opts);
  }

  async removeRuntime(): Promise<void> {
    await this.stop();
    this.runtimeManager.removeRuntime();
  }

  async resetProfile(): Promise<string> {
    await this.stop();
    return this.runtimeManager.resetProfile();
  }

  async launch(opts: EngineLaunchOptions): Promise<{
    discoveredTabs: EngineTabState[];
    viewport: BuiltinBrowserViewport;
  }> {
    this.intentionalStop = false;
    this.launchMode = opts.mode;
    this.viewport = { ...opts.viewport };

    let runtimeInfo = this.getRuntimeInfo();
    if (!runtimeInfo.ready || !runtimeInfo.executablePath) {
      if (!opts.allowAutoProvision) {
        throw new ServiceError(
          "独立完整版 Chromium 内核尚未准备，请等待自动准备或点击重试。",
          409,
          "RUNTIME_NOT_PROVISIONED",
        );
      }
      try {
        await this.runtimeManager.provision({
          mirror: "auto",
          forceReinstall: false,
        });
        runtimeInfo = this.getRuntimeInfo();
      } catch (err) {
        throw new ServiceError(
          err instanceof Error ? err.message : String(err),
          502,
          "RUNTIME_PROVISION_FAILED",
        );
      }
    }

    if (!runtimeInfo.executablePath) {
      throw new ServiceError("独立 Chromium 内核可执行文件路径缺失。", 500, "RUNTIME_MISSING");
    }

    const launcher =
      this.hooks.launchRuntime ??
      ((launchOpts) => this.runtimeManager.launchProcess(launchOpts));
    let procRef: LaunchedIsolatedBrowser | null = null;
    const proc = await launcher({
      executablePath: runtimeInfo.executablePath,
      initialUrl: opts.initialUrl,
      viewport: this.viewport,
      mode: opts.mode,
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

    try {
      await cdp.connect();
      this.cdp = cdp;
      this.sessionByTabId.clear();
      this.tabIdBySessionId.clear();
      this.tabMetaById.clear();
      this.downloadMetaByGuid.clear();

      fs.mkdirSync(this.runtimeManager.downloadsDir, { recursive: true });
      await Promise.allSettled([
        cdp.send("Target.setDiscoverTargets", { discover: true }, { timeoutMs: 4_000 }),
        cdp.send(
          "Browser.setDownloadBehavior",
          {
            behavior: "allowAndName",
            downloadPath: this.runtimeManager.downloadsDir,
            eventsEnabled: true,
          },
          { timeoutMs: 4_000 },
        ),
      ]);

      const discoveredTabs = await this.discoverAndAttachTargets();
      return { discoveredTabs, viewport: { ...this.viewport } };
    } catch (err) {
      if (this.cdp === cdp) {
        this.cdp = null;
      }
      if (this.browserProcess === proc) {
        this.browserProcess = null;
      }
      this.sessionByTabId.clear();
      this.tabIdBySessionId.clear();
      this.tabMetaById.clear();
      this.downloadMetaByGuid.clear();
      this.screencastTabId = null;
      await cdp.close().catch(() => undefined);
      await proc.stop().catch(() => undefined);
      throw err;
    }
  }

  private handleUnexpectedDisconnect(
    cdpRef: CdpClient | null,
    procRef: LaunchedIsolatedBrowser | null,
  ): void {
    const matchesCurrent =
      (cdpRef && this.cdp === cdpRef) || (procRef && this.browserProcess === procRef);
    if (!matchesCurrent) return;
    const prevMode = this.launchMode;
    const wasIntentional = this.intentionalStop;
    const oldCdp = this.cdp;
    this.cdp = null;
    this.browserProcess = null;
    this.sessionByTabId.clear();
    this.tabIdBySessionId.clear();
    this.tabMetaById.clear();
    this.downloadMetaByGuid.clear();
    this.screencastTabId = null;
    this.launchMode = "headless";
    if (oldCdp) {
      void oldCdp.close().catch(() => undefined);
    }
    this.callbacks.onUnexpectedDisconnect?.({ prevMode, wasIntentional });
  }

  async stop(_opts?: { preserveModeSwitch?: boolean }): Promise<void> {
    this.intentionalStop = true;
    await this.stopScreencast().catch(() => undefined);
    const cdp = this.cdp;
    const proc = this.browserProcess;
    this.cdp = null;
    this.browserProcess = null;
    this.sessionByTabId.clear();
    this.tabIdBySessionId.clear();
    this.tabMetaById.clear();
    this.downloadMetaByGuid.clear();
    this.screencastTabId = null;
    this.launchMode = "headless";
    if (cdp) await cdp.close().catch(() => undefined);
    if (proc) await proc.stop().catch(() => undefined);
  }

  async close(): Promise<void> {
    this.intentionalStop = true;
    this.runtimeManager.cancelProvision();
    await this.stop();
  }

  async openLoginWindow(opts: {
    url?: string;
    viewport: BuiltinBrowserViewport;
    allowAutoProvision: boolean;
  }): Promise<EngineLoginWindowResult> {
    await this.stop({ preserveModeSwitch: true });
    const res = await this.launch({
      mode: "headed",
      initialUrl: normalizeNavigateUrl(opts.url?.trim() || "about:blank"),
      viewport: opts.viewport,
      allowAutoProvision: opts.allowAutoProvision,
    });
    return {
      restarted: true,
      mode: "headed",
      discoveredTabs: res.discoveredTabs,
    };
  }

  async closeLoginWindow(opts: {
    url?: string;
    viewport: BuiltinBrowserViewport;
    allowAutoProvision: boolean;
  }): Promise<EngineLoginWindowResult> {
    await this.stop({ preserveModeSwitch: true });
    const res = await this.launch({
      mode: "headless",
      initialUrl: normalizeNavigateUrl(opts.url?.trim() || "about:blank"),
      viewport: opts.viewport,
      allowAutoProvision: opts.allowAutoProvision,
    });
    return {
      restarted: true,
      mode: "headless",
      discoveredTabs: res.discoveredTabs,
    };
  }

  private requireCdp(): CdpClient {
    if (!this.cdp?.isOpen()) {
      throw new ServiceError("独立浏览器内核未就绪", 503, "BROWSER_KERNEL_NOT_RUNNING");
    }
    return this.cdp;
  }

  private async discoverAndAttachTargets(): Promise<EngineTabState[]> {
    const cdp = this.requireCdp();
    const res = await cdp.send("Target.getTargets");
    const infos = Array.isArray(res.targetInfos)
      ? (res.targetInfos as Array<Record<string, unknown>>)
      : [];
    const out: EngineTabState[] = [];
    for (const info of infos.filter((t) => t.type === "page")) {
      const targetId = String(info.targetId ?? "");
      if (!targetId || this.sessionByTabId.has(targetId)) continue;
      const attached = await this.attachTarget(
        targetId,
        String(info.title ?? "新标签页"),
        String(info.url ?? "about:blank"),
        "space-user",
        null,
      );
      out.push(attached);
    }
    return out;
  }

  private async attachTarget(
    targetId: string,
    title: string,
    url: string,
    spaceId: string,
    browserContextId: string | null,
  ): Promise<EngineTabState> {
    const cdp = this.requireCdp();
    const attached = await cdp.send("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    const sessionId = String(attached.sessionId ?? "");
    this.sessionByTabId.set(targetId, sessionId);
    this.tabMetaById.set(targetId, { spaceId, browserContextId });
    if (sessionId) {
      this.tabIdBySessionId.set(sessionId, targetId);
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
    return {
      id: targetId,
      sessionId,
      spaceId,
      browserContextId,
      title,
      url,
      loading: false,
      canGoBack: false,
      canGoForward: false,
    };
  }

  async createIsolatedContext(_spaceId: string): Promise<string | null> {
    const cdp = this.requireCdp();
    const ctxRes = await cdp.send("Target.createBrowserContext", {
      disposeOnDetach: true,
    });
    return typeof ctxRes.browserContextId === "string" && ctxRes.browserContextId
      ? ctxRes.browserContextId
      : null;
  }

  async disposeIsolatedContext(browserContextId: string): Promise<void> {
    if (!this.cdp?.isOpen()) return;
    await this.cdp
      .send("Target.disposeBrowserContext", { browserContextId })
      .catch(() => undefined);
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
    this.viewport = { ...opts.viewport };
    const cdp = this.requireCdp();
    const targetUrl = normalizeNavigateUrl(opts.url?.trim() || "about:blank");
    const createParams: Record<string, unknown> = { url: targetUrl };
    if (opts.spaceKind === "agent" && !opts.switchWatched) {
      createParams.background = true;
    }
    if (opts.browserContextId) {
      createParams.browserContextId = opts.browserContextId;
    }
    const created = await cdp.send("Target.createTarget", createParams);
    const targetId = String(created.targetId ?? "");
    if (!targetId) {
      throw new ServiceError("创建新标签页失败", 500, "BROWSER_CREATE_TAB_FAILED");
    }
    return this.attachTarget(
      targetId,
      targetUrl === "about:blank" ? "新标签页" : targetUrl,
      targetUrl,
      opts.spaceId,
      opts.browserContextId,
    );
  }

  async activateTab(tabId: string, opts: { activateTarget: boolean }): Promise<void> {
    if (!opts.activateTarget || !this.cdp?.isOpen()) return;
    await this.cdp.send("Target.activateTarget", { targetId: tabId }).catch(() => undefined);
  }

  async closeTab(tabId: string): Promise<void> {
    if (this.screencastTabId === tabId) {
      await this.stopScreencast().catch(() => undefined);
    }
    const sessionId = this.sessionByTabId.get(tabId);
    this.sessionByTabId.delete(tabId);
    this.tabMetaById.delete(tabId);
    if (sessionId) this.tabIdBySessionId.delete(sessionId);
    if (this.cdp?.isOpen()) {
      await this.cdp.send("Target.closeTarget", { targetId: tabId }).catch(() => undefined);
    }
  }

  async navigate(tabId: string, url: string): Promise<Partial<EngineTabState>> {
    const cdp = this.requireCdp();
    const sessionId = this.sessionByTabId.get(tabId);
    const normalizedUrl = normalizeNavigateUrl(url);
    await cdp.send(
      "Page.navigate",
      { url: normalizedUrl },
      { sessionId, timeoutMs: 20_000 },
    );
    const titleRes = await cdp
      .send(
        "Runtime.evaluate",
        { expression: "document.title", returnByValue: true },
        { sessionId, timeoutMs: 3_000 },
      )
      .catch(() => null);
    const titleVal = (titleRes?.result as { value?: unknown } | undefined)?.value;
    const hist = await this.refreshTabHistory(tabId).catch(() => ({}));
    return {
      url: normalizedUrl,
      ...(typeof titleVal === "string" && titleVal.trim() ? { title: titleVal.trim() } : {}),
      ...hist,
      loading: false,
    };
  }

  async reload(tabId: string): Promise<void> {
    const cdp = this.requireCdp();
    await cdp.send("Page.reload", {}, { sessionId: this.sessionByTabId.get(tabId) });
  }

  async goBack(tabId: string): Promise<Partial<EngineTabState>> {
    const cdp = this.requireCdp();
    const sessionId = this.sessionByTabId.get(tabId);
    const hist = await cdp.send("Page.getNavigationHistory", {}, { sessionId });
    const idx = Number(hist.currentIndex ?? 0);
    const entries = Array.isArray(hist.entries)
      ? (hist.entries as Array<{ id: number; url?: string; title?: string }>)
      : [];
    const targetEntry = entries[idx - 1];
    if (!targetEntry) return {};
    await cdp.send("Page.navigateToHistoryEntry", { entryId: targetEntry.id }, { sessionId });
    const updated = await this.refreshTabHistory(tabId).catch(() => ({}));
    return {
      ...(targetEntry.url ? { url: targetEntry.url } : {}),
      ...(targetEntry.title ? { title: targetEntry.title } : {}),
      ...updated,
    };
  }

  async goForward(tabId: string): Promise<Partial<EngineTabState>> {
    const cdp = this.requireCdp();
    const sessionId = this.sessionByTabId.get(tabId);
    const hist = await cdp.send("Page.getNavigationHistory", {}, { sessionId });
    const idx = Number(hist.currentIndex ?? 0);
    const entries = Array.isArray(hist.entries)
      ? (hist.entries as Array<{ id: number; url?: string; title?: string }>)
      : [];
    const targetEntry = entries[idx + 1];
    if (!targetEntry) return {};
    await cdp.send("Page.navigateToHistoryEntry", { entryId: targetEntry.id }, { sessionId });
    const updated = await this.refreshTabHistory(tabId).catch(() => ({}));
    return {
      ...(targetEntry.url ? { url: targetEntry.url } : {}),
      ...(targetEntry.title ? { title: targetEntry.title } : {}),
      ...updated,
    };
  }

  async refreshTabHistory(tabId: string): Promise<Partial<EngineTabState>> {
    if (!this.cdp?.isOpen()) return {};
    const sessionId = this.sessionByTabId.get(tabId);
    const hist = await this.cdp.send(
      "Page.getNavigationHistory",
      {},
      { sessionId, timeoutMs: 3_000 },
    );
    const idx = Number(hist.currentIndex ?? 0);
    const entries = Array.isArray(hist.entries)
      ? (hist.entries as Array<{ url?: string; title?: string }>)
      : [];
    const current = entries[idx];
    return {
      canGoBack: idx > 0,
      canGoForward: idx >= 0 && idx < entries.length - 1,
      ...(current?.url ? { url: current.url } : {}),
      ...(current?.title ? { title: current.title } : {}),
    };
  }

  async setViewport(viewport: BuiltinBrowserViewport, tabId?: string | null): Promise<void> {
    this.viewport = { ...viewport };
    if (!tabId) return;
    const cdp = this.requireCdp();
    await cdp.send(
      "Emulation.setDeviceMetricsOverride",
      {
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: viewport.deviceScaleFactor,
        mobile: viewport.preset === "mobile",
      },
      { sessionId: this.sessionByTabId.get(tabId) },
    );
  }

  async sendCdp(
    tabId: string | null,
    method: string,
    params?: Record<string, unknown>,
    opts?: { timeoutMs?: number },
  ): Promise<Record<string, unknown>> {
    const cdp = this.requireCdp();
    const sessionId = tabId ? this.sessionByTabId.get(tabId) : undefined;
    return cdp.send(method, params, {
      sessionId,
      timeoutMs: opts?.timeoutMs ?? 15_000,
    });
  }

  async evaluate(
    tabId: string,
    expression: string,
    opts?: { awaitPromise?: boolean; timeoutMs?: number },
  ): Promise<{ type: string; value: unknown; exception: string | null }> {
    const res = await this.sendCdp(
      tabId,
      "Runtime.evaluate",
      {
        expression,
        returnByValue: true,
        awaitPromise: opts?.awaitPromise ?? true,
      },
      { timeoutMs: opts?.timeoutMs ?? 15_000 },
    );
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

  async getAllCookies(tabId: string): Promise<Array<Record<string, unknown>>> {
    const cdp = this.requireCdp();
    const sessionId = this.sessionByTabId.get(tabId);
    await cdp.send("Network.enable", {}, { sessionId, timeoutMs: 4_000 }).catch(() => undefined);
    try {
      const res = await cdp.send("Network.getAllCookies", {}, { sessionId, timeoutMs: 8_000 });
      return Array.isArray(res.cookies) ? (res.cookies as Array<Record<string, unknown>>) : [];
    } catch {
      const res = await cdp.send("Storage.getCookies", {}, { sessionId, timeoutMs: 8_000 });
      return Array.isArray(res.cookies) ? (res.cookies as Array<Record<string, unknown>>) : [];
    }
  }

  async clearAllCookies(tabId: string): Promise<void> {
    const cdp = this.requireCdp();
    const sessionId = this.sessionByTabId.get(tabId);
    await cdp.send("Network.enable", {}, { sessionId, timeoutMs: 4_000 }).catch(() => undefined);
    await cdp.send("Network.clearBrowserCookies", {}, { sessionId, timeoutMs: 8_000 });
  }

  async setCookies(
    tabId: string,
    rawCookies: ReadonlyArray<BuiltinBrowserCookie>,
  ): Promise<{ imported: number; skipped: number; warnings: string[] }> {
    const cdp = this.requireCdp();
    const sessionId = this.sessionByTabId.get(tabId);
    await cdp.send("Network.enable", {}, { sessionId, timeoutMs: 4_000 }).catch(() => undefined);
    const normalized = normalizeStorageStateCookiesForCdp(rawCookies);
    let skipped = rawCookies.length - normalized.length;
    let imported = 0;
    const warnings: string[] = [];

    if (normalized.length > 0) {
      try {
        await cdp.send("Network.setCookies", { cookies: normalized }, { sessionId, timeoutMs: 12_000 });
        imported = normalized.length;
      } catch {
        for (const cookieParam of normalized) {
          try {
            const res = await cdp.send("Network.setCookie", cookieParam, {
              sessionId,
              timeoutMs: 5_000,
            });
            if (res.success === false) {
              skipped += 1;
            } else {
              imported += 1;
            }
          } catch (err) {
            skipped += 1;
            warnings.push(
              `Cookie '${String(cookieParam.name)}' 导入失败: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
      }
    }
    return { imported, skipped, warnings };
  }

  async importOriginLocalStorage(
    origin: string,
    items: Array<{ name: string; value: string }>,
    existingTabId?: string | null,
  ): Promise<boolean> {
    const cdp = this.requireCdp();
    const injectExpression = `(() => {
      const pairs = ${JSON.stringify(items)};
      for (const item of pairs) {
        window.localStorage.setItem(item.name, item.value);
      }
      return pairs.length;
    })()`;

    if (existingTabId) {
      await cdp.send(
        "Runtime.evaluate",
        { expression: injectExpression, returnByValue: true },
        { sessionId: this.sessionByTabId.get(existingTabId), timeoutMs: 6_000 },
      );
      return true;
    }

    let tempTargetId: string | null = null;
    try {
      const created = await cdp.send("Target.createTarget", { url: origin }, { timeoutMs: 8_000 });
      tempTargetId = String(created.targetId ?? "");
      if (!tempTargetId) throw new Error("createTarget returned empty targetId");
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
      return true;
    } finally {
      if (tempTargetId) {
        await cdp
          .send("Target.closeTarget", { targetId: tempTargetId }, { timeoutMs: 4_000 })
          .catch(() => undefined);
      }
    }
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

  async startScreencast(tabId: string, viewport: BuiltinBrowserViewport): Promise<void> {
    this.viewport = { ...viewport };
    await this.stopScreencast().catch(() => undefined);
    if (!this.cdp?.isOpen()) return;
    const sessionId = this.sessionByTabId.get(tabId);
    if (!sessionId) return;
    this.screencastTabId = tabId;
    await this.cdp.send(
      "Page.startScreencast",
      {
        format: "jpeg",
        quality: 75,
        maxWidth: viewport.width,
        maxHeight: viewport.height,
        everyNthFrame: 2,
      },
      { sessionId, timeoutMs: 5_000 },
    );
    this.callbacks.onStateDirty();
  }

  async stopScreencast(): Promise<void> {
    if (!this.screencastTabId) return;
    const prevTabId = this.screencastTabId;
    this.screencastTabId = null;
    const sessionId = this.sessionByTabId.get(prevTabId);
    if (sessionId && this.cdp?.isOpen()) {
      await this.cdp
        .send("Page.stopScreencast", {}, { sessionId, timeoutMs: 2_000 })
        .catch(() => undefined);
    }
  }

  private handleCdpEvent(evt: CdpEventPayload): void {
    if (evt.method === "Target.targetCreated") {
      const targetInfo = (evt.params.targetInfo ?? {}) as {
        targetId?: string;
        type?: string;
        openerId?: string;
        title?: string;
        url?: string;
      };
      const targetId = String(targetInfo.targetId ?? "");
      const openerId = String(targetInfo.openerId ?? "");
      if (
        targetInfo.type === "page" &&
        targetId &&
        openerId &&
        !this.sessionByTabId.has(targetId)
      ) {
        const openerMeta = this.tabMetaById.get(openerId);
        if (openerMeta && this.cdp?.isOpen()) {
          void this.attachTarget(
            targetId,
            String(targetInfo.title ?? "新窗口"),
            String(targetInfo.url ?? "about:blank"),
            openerMeta.spaceId,
            openerMeta.browserContextId,
          )
            .then((tab) => {
              this.callbacks.onPopupCreated?.({ openerTabId: openerId, tab });
            })
            .catch(() => undefined);
        }
      }
      return;
    }

    if (evt.method === "Target.targetDestroyed") {
      const targetId = String(evt.params.targetId ?? "");
      if (targetId) {
        const sessionId = this.sessionByTabId.get(targetId);
        const meta = this.tabMetaById.get(targetId);
        if (sessionId) {
          this.tabIdBySessionId.delete(sessionId);
        }
        const hadTab = this.sessionByTabId.delete(targetId) || this.tabMetaById.delete(targetId);
        this.tabMetaById.delete(targetId);
        if (this.screencastTabId === targetId) {
          this.screencastTabId = null;
        }
        if (hadTab) {
          this.callbacks.onTabClosed?.(targetId, meta?.spaceId ?? "");
        }
      }
      return;
    }

    if (evt.method === "Target.detachedFromTarget") {
      const detachedSessionId = String(evt.params.sessionId ?? "");
      const paramTargetId = String(evt.params.targetId ?? "");
      const mappedTargetId = detachedSessionId ? this.tabIdBySessionId.get(detachedSessionId) : undefined;
      if (detachedSessionId) {
        this.tabIdBySessionId.delete(detachedSessionId);
      }
      const targetId = paramTargetId || mappedTargetId || "";
      if (targetId) {
        const curSession = this.sessionByTabId.get(targetId);
        if (!detachedSessionId || !curSession || curSession === detachedSessionId) {
          const meta = this.tabMetaById.get(targetId);
          const hadTab = this.sessionByTabId.delete(targetId) || this.tabMetaById.delete(targetId);
          this.tabMetaById.delete(targetId);
          if (this.screencastTabId === targetId) {
            this.screencastTabId = null;
          }
          if (hadTab) {
            this.callbacks.onTabClosed?.(targetId, meta?.spaceId ?? "");
          }
        }
      }
      return;
    }

    if (evt.method === "Browser.downloadWillBegin" || evt.method === "Page.downloadWillBegin") {
      const guid = String(evt.params.guid ?? "");
      const suggestedFilename = String(evt.params.suggestedFilename ?? "download");
      const url = String(evt.params.url ?? "");
      const tabId = evt.sessionId
        ? (this.tabIdBySessionId.get(evt.sessionId) ?? null)
        : null;
      const savePath = guid
        ? path.join(this.runtimeManager.downloadsDir, guid)
        : null;
      if (guid) {
        this.downloadMetaByGuid.set(guid, { tabId, url, suggestedFilename, savePath });
      }
      this.callbacks.onDownload?.({
        tabId,
        url,
        suggestedFilename,
        savePath,
        state: "started",
      });
      return;
    }

    if (evt.method === "Browser.downloadProgress" || evt.method === "Page.downloadProgress") {
      const guid = String(evt.params.guid ?? "");
      const rawState = String(evt.params.state ?? "inProgress");
      if (rawState === "inProgress") return;
      const meta = guid ? this.downloadMetaByGuid.get(guid) : undefined;
      if (guid) this.downloadMetaByGuid.delete(guid);
      const tabId =
        meta?.tabId ??
        (evt.sessionId ? (this.tabIdBySessionId.get(evt.sessionId) ?? null) : null);
      this.callbacks.onDownload?.({
        tabId,
        url: meta?.url ?? "",
        suggestedFilename: meta?.suggestedFilename ?? guid,
        savePath: meta?.savePath ?? null,
        state: rawState === "completed" ? "completed" : "canceled",
      });
      return;
    }

    const tabId = evt.sessionId ? this.tabIdBySessionId.get(evt.sessionId) : undefined;
    if (!tabId) return;

    if (evt.method === "Page.javascriptDialogOpening") {
      this.callbacks.onDialogOpened?.({
        tabId,
        type: String(evt.params.type ?? "alert"),
        message: String(evt.params.message ?? ""),
        ...(typeof evt.params.defaultPrompt === "string"
          ? { defaultPrompt: evt.params.defaultPrompt }
          : {}),
        ...(typeof evt.params.url === "string" ? { url: evt.params.url } : {}),
      });
      return;
    }

    if (evt.method === "Page.javascriptDialogClosed") {
      this.callbacks.onDialogClosed?.({ tabId });
      return;
    }

    if (evt.method === "Page.screencastFrame") {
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
            { sessionId: evt.sessionId, timeoutMs: 2_000 },
          )
          .catch(() => undefined);
      }
      if (dataBase64) {
        this.callbacks.onFrame?.({
          tabId,
          format: "jpeg",
          dataBase64,
          width: Math.round(metadata.deviceWidth ?? this.viewport.width),
          height: Math.round(metadata.deviceHeight ?? this.viewport.height),
          timestamp: Date.now(),
        });
      }
      return;
    }

    if (evt.method === "Runtime.consoleAPICalled") {
      const rawType = String(evt.params.type ?? "log");
      const level: BuiltinBrowserConsoleEntry["level"] =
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
        this.callbacks.onConsoleEntry({
          id: `con-${crypto.randomUUID().slice(0, 8)}`,
          tabId,
          level,
          text: text.slice(0, 2000),
          source: "console",
          timestamp: Date.now(),
        });
      }
      return;
    }

    if (evt.method === "Runtime.exceptionThrown") {
      const details = (evt.params.exceptionDetails ?? {}) as {
        text?: string;
        exception?: { description?: string };
      };
      const text = details.exception?.description ?? details.text ?? "Uncaught runtime exception";
      this.callbacks.onConsoleEntry({
        id: `con-${crypto.randomUUID().slice(0, 8)}`,
        tabId,
        level: "error",
        text: text.slice(0, 2000),
        source: "exception",
        timestamp: Date.now(),
      });
      return;
    }

    if (evt.method === "Page.frameNavigated") {
      const frame = (evt.params.frame ?? {}) as { parentId?: string; url?: string };
      if (!frame.parentId && typeof frame.url === "string") {
        this.callbacks.onTabUpdated({ id: tabId, url: frame.url });
      }
      return;
    }

    if (evt.method === "Page.loadEventFired") {
      void this.refreshTabHistory(tabId)
        .catch(() => ({}))
        .then((hist) => {
          this.callbacks.onTabUpdated({ id: tabId, ...hist, loading: false });
        });
    }
  }
}
