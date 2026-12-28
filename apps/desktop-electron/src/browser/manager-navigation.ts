import type {
  ElectronBrowserDirectActionArgs,
  ElectronBrowserUiEvent,
} from "../contracts.js";
import { applyViewportMetricsToTab } from "./manager-cdp.js";
import {
  isAbortedNavigationError,
  isChromiumErrorPageUrl,
  normalizeNavigateUrl,
  serializeTab,
} from "./manager-helpers.js";
import type {
  BrowserBridgeEventPayload,
  BrowserTabDescriptor,
  BrowserViewportConfig,
  ManagedTab,
} from "./manager-types.js";

export interface BrowserNavigationContext {
  tabs: Map<string, ManagedTab>;
  getTabOrThrow: (tabId: string) => ManagedTab;
  getAttachedTabId: () => string | null;
  getViewport: () => BrowserViewportConfig;
  setViewportValue: (viewport: BrowserViewportConfig) => void;
  isDevToolsOpen: () => boolean;
  openDevTools: () => void;
  refreshAttachedTabBounds: (tab: ManagedTab) => void;
  emitBridgeEvent: (event: BrowserBridgeEventPayload) => void;
  emitUiEvent: (event: ElectronBrowserUiEvent) => void;
}

export function syncTabMeta(
  ctx: BrowserNavigationContext,
  tab: ManagedTab,
  opts?: { preferTabUrl?: boolean },
): void {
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
  const serialized = serializeTab(tab);
  ctx.emitBridgeEvent({ type: "tab_updated", tab: serialized });
  ctx.emitUiEvent({ kind: "tab_updated", payload: serialized as unknown as Record<string, unknown> });
}

export function clearTabLoadError(ctx: BrowserNavigationContext, tab: ManagedTab): void {
  const hadError = tab.lastLoadError !== null;
  tab.lastLoadError = null;
  if (hadError || tab.spaceKind === "user") {
    ctx.emitUiEvent({
      kind: "navigation_error_cleared",
      payload: { tabId: tab.id, url: tab.url },
    });
  }
}

export async function executeDirectAction(
  ctx: BrowserNavigationContext,
  args: ElectronBrowserDirectActionArgs,
): Promise<{ ok: boolean }> {
  const attachedId = ctx.getAttachedTabId();
  const activeTab = attachedId ? ctx.tabs.get(attachedId) : undefined;
  if (!activeTab || activeTab.view.webContents.isDestroyed()) {
    return { ok: false };
  }
  const wc = activeTab.view.webContents;
  switch (args.action) {
    case "stop":
      wc.stop();
      syncTabMeta(ctx, activeTab);
      return { ok: true };
    case "focus":
      wc.focus();
      return { ok: true };
    case "inspect_element":
      if (!ctx.isDevToolsOpen()) {
        ctx.openDevTools();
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

export async function navigateTab(
  ctx: BrowserNavigationContext,
  input: { tabId: string; url: string },
): Promise<BrowserTabDescriptor> {
  const tab = ctx.getTabOrThrow(input.tabId);
  const wc = tab.view.webContents;
  const normalized = normalizeNavigateUrl(input.url);
  const prevCommittedUrl = wc.isDestroyed() ? "" : wc.getURL();
  const explicitNavSeq = ++tab.explicitNavSeq;
  const navSeq = ++tab.navigationSeq;
  tab.loading = true;
  tab.url = normalized;
  clearTabLoadError(ctx, tab);
  syncTabMeta(ctx, tab, { preferTabUrl: true });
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
    syncTabMeta(ctx, tab, {
      preferTabUrl:
        isChromiumErrorPageUrl(postUrl) ||
        (hasNewerTabUrl && postUrl === prevCommittedUrl),
    });
    ctx.refreshAttachedTabBounds(tab);
    return serializeTab(tab);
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
      syncTabMeta(ctx, tab, { preferTabUrl: !urlAdvancedInWc });
      ctx.refreshAttachedTabBounds(tab);
      return serializeTab(tab);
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
    syncTabMeta(ctx, tab, { preferTabUrl: true });
    if (!alreadyReportedForNav) {
      ctx.emitUiEvent({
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

export async function reloadTab(
  ctx: BrowserNavigationContext,
  tabId: string,
): Promise<BrowserTabDescriptor> {
  const tab = ctx.getTabOrThrow(tabId);
  tab.loading = true;
  syncTabMeta(ctx, tab);
  tab.view.webContents.reload();
  return serializeTab(tab);
}

export async function goBackTab(
  ctx: BrowserNavigationContext,
  tabId: string,
): Promise<BrowserTabDescriptor> {
  const tab = ctx.getTabOrThrow(tabId);
  const wc = tab.view.webContents;
  if (wc.navigationHistory?.canGoBack()) {
    wc.navigationHistory.goBack();
  } else if (wc.canGoBack?.()) {
    wc.goBack?.();
  }
  syncTabMeta(ctx, tab);
  return serializeTab(tab);
}

export async function goForwardTab(
  ctx: BrowserNavigationContext,
  tabId: string,
): Promise<BrowserTabDescriptor> {
  const tab = ctx.getTabOrThrow(tabId);
  const wc = tab.view.webContents;
  if (wc.navigationHistory?.canGoForward()) {
    wc.navigationHistory.goForward();
  } else if (wc.canGoForward?.()) {
    wc.goForward?.();
  }
  syncTabMeta(ctx, tab);
  return serializeTab(tab);
}

export async function setBrowserViewport(
  ctx: BrowserNavigationContext,
  viewport: BrowserViewportConfig,
): Promise<{ viewport: BrowserViewportConfig }> {
  const next: BrowserViewportConfig = {
    width: Math.max(320, Math.min(2560, Math.round(viewport.width))),
    height: Math.max(240, Math.min(1600, Math.round(viewport.height))),
    deviceScaleFactor: viewport.deviceScaleFactor,
    preset: viewport.preset,
  };
  ctx.setViewportValue(next);
  const attachedId = ctx.getAttachedTabId();
  for (const tab of ctx.tabs.values()) {
    if (tab.id !== attachedId) {
      tab.view.setBounds({
        x: 0,
        y: 0,
        width: next.width,
        height: next.height,
      });
    }
    await applyViewportMetricsToTab(tab, next).catch(() => undefined);
  }
  return { viewport: { ...next } };
}
