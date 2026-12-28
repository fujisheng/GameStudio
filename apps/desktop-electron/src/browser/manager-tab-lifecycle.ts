import crypto from "node:crypto";
import type { ElectronBrowserUiEvent } from "../contracts.js";
import type { PasswordVaultService } from "../password-vault.js";
import type { BrowserAuthVaultController } from "./manager-auth-vault.js";
import {
  ensureDebuggerAttachedForTab,
  ensureTabPrewarmed,
  type BrowserCdpContext,
} from "./manager-cdp.js";
import { normalizeNavigateUrl, serializeTab } from "./manager-helpers.js";
import { bindTabEvents } from "./manager-tab-events.js";
import type {
  BrowserBridgeEventPayload,
  BrowserSessionLike,
  BrowserTabDescriptor,
  BrowserWindowLike,
  ElectronBrowserHostAccess,
  ElectronBrowserRuntimeFactory,
  ManagedTab,
} from "./manager-types.js";
import type { BrowserViewLayoutController } from "./manager-view-layout.js";

export interface BrowserTabLifecycleContext {
  downloadsDir: string;
  factory: ElectronBrowserRuntimeFactory;
  host: ElectronBrowserHostAccess;
  vault: PasswordVaultService | null;
  suppressPopupShow: boolean;
  userPreloadPath: string | null;
  isolatedSessions: Map<string, BrowserSessionLike>;
  popupWindows: Set<BrowserWindowLike>;
  tabs: Map<string, ManagedTab>;
  tabByWebContents: WeakMap<object, ManagedTab>;
  layout: BrowserViewLayoutController;
  authVault: BrowserAuthVaultController;
  launch: () => Promise<unknown>;
  ensureBrowserSession: () => BrowserSessionLike;
  cdpCtx: () => BrowserCdpContext;
  getTabOrThrow: (tabId: string) => ManagedTab;
  setWatchedSpaceId: (spaceId: string) => void;
  syncTabMeta: (tab: ManagedTab, opts?: { preferTabUrl?: boolean }) => void;
  clearTabLoadError: (tab: ManagedTab) => void;
  emitBridgeEvent: (event: BrowserBridgeEventPayload) => void;
  emitUiEvent: (event: ElectronBrowserUiEvent) => void;
  navigate: (input: { tabId: string; url: string }) => Promise<BrowserTabDescriptor>;
  goBack: (tabId: string) => Promise<BrowserTabDescriptor>;
  goForward: (tabId: string) => Promise<BrowserTabDescriptor>;
  reload: (tabId: string) => Promise<BrowserTabDescriptor>;
  setDevToolsOpen: (open: boolean) => void;
}

export async function createManagedTab(
  ctx: BrowserTabLifecycleContext,
  input: {
    spaceId: string;
    spaceKind: "user" | "agent";
    browserContextId?: string | null;
    url?: string;
    readOnly?: boolean;
  },
): Promise<BrowserTabDescriptor> {
  await ctx.launch();
  const sess =
    input.browserContextId && ctx.isolatedSessions.has(input.browserContextId)
      ? ctx.isolatedSessions.get(input.browserContextId)!
      : ctx.ensureBrowserSession();
  const view = ctx.factory.createWebContentsView({
    session: sess,
    backgroundThrottling: false,
    ...(input.spaceKind === "user" && ctx.userPreloadPath
      ? { preload: ctx.userPreloadPath }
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
  ctx.tabs.set(tabId, tab);
  ctx.tabByWebContents.set(view.webContents as unknown as object, tab);
  bindTabEvents(tab, {
    downloadsDir: ctx.downloadsDir,
    factory: ctx.factory,
    vault: ctx.vault,
    suppressPopupShow: ctx.suppressPopupShow,
    popupWindows: ctx.popupWindows,
    tabByWebContents: ctx.tabByWebContents,
    syncTabMeta: ctx.syncTabMeta,
    clearTabLoadError: ctx.clearTabLoadError,
    emitBridgeEvent: ctx.emitBridgeEvent,
    emitUiEvent: ctx.emitUiEvent,
    emitOriginMatchesForTab: (t, rawUrl) => {
      ctx.authVault.emitOriginMatchesForTab(t, rawUrl);
    },
    handleWebContentsLogin: (wc, ev, req, info, cb, known) =>
      ctx.authVault.handleWebContentsLogin(wc, ev, req, info, cb, known),
    createTab: (tabInput) => createManagedTab(ctx, tabInput),
    goBack: ctx.goBack,
    goForward: ctx.goForward,
    reload: ctx.reload,
    isDevToolsOpen: () => ctx.layout.devToolsOpen,
    setDevToolsOpen: ctx.setDevToolsOpen,
    refreshAttachedTabBounds: (t) => ctx.layout.refreshAttachedTabBounds(t),
  });
  ctx.layout.parkView(tab);

  const targetUrl = normalizeNavigateUrl(input.url?.trim() || "about:blank");
  if (input.spaceKind === "agent") {
    // Pre-warm about:blank and attach CDP debugger eagerly only for AI background Spaces.
    await ensureTabPrewarmed(tab);
    await ensureDebuggerAttachedForTab(ctx.cdpCtx(), tab);
    if (targetUrl !== "about:blank") {
      await ctx.navigate({ tabId, url: targetUrl });
    }
  } else if (targetUrl !== "about:blank") {
    await ctx.navigate({ tabId, url: targetUrl });
  } else {
    await ensureTabPrewarmed(tab);
  }
  return serializeTab(tab);
}

export async function closeManagedTab(
  ctx: BrowserTabLifecycleContext,
  tabId: string,
): Promise<{ ok: true }> {
  const tab = ctx.tabs.get(tabId);
  if (!tab) return { ok: true };
  ctx.tabs.delete(tabId);
  ctx.authVault.clearForTab(tabId);
  ctx.layout.detachTabViews(tab);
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
  ctx.emitBridgeEvent({ type: "tab_closed", tabId: tab.id, spaceId: tab.spaceId });
  return { ok: true };
}

export async function setWatchedTabTarget(
  ctx: BrowserTabLifecycleContext,
  input: {
    spaceId: string;
    tabId: string | null;
    readOnly: boolean;
  },
): Promise<{ ok: true; attachedTabId: string | null; reparentMs: number }> {
  const t0 = performance.now();
  ctx.setWatchedSpaceId(input.spaceId);
  const prevTab = ctx.layout.attachedTabId ? ctx.tabs.get(ctx.layout.attachedTabId) : undefined;
  const nextTab = input.tabId ? ctx.tabs.get(input.tabId) : undefined;

  if (prevTab && prevTab.id !== nextTab?.id) {
    ctx.layout.parkView(prevTab);
    if (prevTab.debuggerAttached && !prevTab.view.webContents.isDestroyed()) {
      await prevTab.view.webContents.debugger
        .sendCommand("Input.setIgnoreInputEvents", { ignore: false })
        .catch(() => undefined);
    }
  }

  if (!nextTab) {
    ctx.layout.attachedTabId = null;
    if (ctx.layout.devToolsOpen) {
      ctx.layout.closeDevToolsInternal();
    }
    return {
      ok: true,
      attachedTabId: null,
      reparentMs: Math.round((performance.now() - t0) * 1000) / 1000,
    };
  }

  const mainWin = ctx.host.getMainWindow();
  if (mainWin && !mainWin.isDestroyed()) {
    ctx.layout.ensureViewAttachedToMainWindow(
      nextTab,
      ctx.layout.attachedViewOnMain !== nextTab.view || !ctx.layout.wasViewVisibleOnMain,
    );
    ctx.layout.applySlotBoundsToView(
      nextTab.view,
      ctx.layout.slotBounds,
      ctx.layout.shouldShowAttachedView(),
      true,
    );
  }

  ctx.layout.attachedTabId = nextTab.id;
  await setManagedTabReadOnly(ctx, nextTab.id, input.readOnly);

  if (ctx.layout.devToolsOpen && ctx.layout.devToolsTargetTabId !== nextTab.id) {
    ctx.layout.attachDevToolsToTab(nextTab);
  }
  return {
    ok: true,
    attachedTabId: nextTab.id,
    reparentMs: Math.round((performance.now() - t0) * 1000) / 1000,
  };
}

export async function setManagedTabReadOnly(
  ctx: BrowserTabLifecycleContext,
  tabId: string,
  readOnly: boolean,
): Promise<{ ok: true }> {
  const tab = ctx.getTabOrThrow(tabId);
  tab.readOnly = readOnly;
  if (tab.spaceKind === "user" && !readOnly && !tab.debuggerAttached) {
    ctx.syncTabMeta(tab);
    return { ok: true };
  }
  await ensureDebuggerAttachedForTab(ctx.cdpCtx(), tab);
  const effectiveIgnore = readOnly && ctx.layout.attachedTabId === tab.id;
  await tab.view.webContents.debugger
    .sendCommand("Input.setIgnoreInputEvents", { ignore: effectiveIgnore })
    .catch(() => undefined);
  ctx.syncTabMeta(tab);
  return { ok: true };
}
