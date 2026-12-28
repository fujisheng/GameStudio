import fs from "node:fs";
import path from "node:path";
import type { MenuItemConstructorOptions } from "electron";
import type { ElectronBrowserUiEvent } from "../contracts.js";
import type { PasswordVaultService } from "../password-vault.js";
import {
  hasExplicitPopupFeatures,
  isChromiumErrorPageUrl,
  parsePopupSize,
  shouldReportDidFailLoad,
  stripElectronUserAgent,
} from "./manager-helpers.js";
import {
  USER_SAFE_PERMISSIONS,
  type BrowserBridgeEventPayload,
  type BrowserSessionLike,
  type BrowserTabDescriptor,
  type BrowserWebContentsLike,
  type BrowserWindowLike,
  type ElectronBrowserRuntimeFactory,
  type ManagedTab,
} from "./manager-types.js";

export interface BrowserTabEventsCallbacks {
  downloadsDir: string;
  factory: ElectronBrowserRuntimeFactory;
  vault: PasswordVaultService | null;
  suppressPopupShow: boolean;
  popupWindows: Set<BrowserWindowLike>;
  tabByWebContents: WeakMap<object, ManagedTab>;
  syncTabMeta: (tab: ManagedTab, opts?: { preferTabUrl?: boolean }) => void;
  clearTabLoadError: (tab: ManagedTab) => void;
  emitBridgeEvent: (event: BrowserBridgeEventPayload) => void;
  emitUiEvent: (event: ElectronBrowserUiEvent) => void;
  emitOriginMatchesForTab: (tab: ManagedTab, rawUrl?: string) => void;
  handleWebContentsLogin: (
    wc: unknown,
    event: { preventDefault: () => void },
    request: { url?: string } | undefined,
    authInfo:
      | { isProxy?: boolean; scheme?: string; host?: string; port?: number; realm?: string }
      | undefined,
    callback: (username?: string, password?: string) => void,
    knownTab?: ManagedTab,
  ) => boolean;
  createTab: (input: {
    spaceId: string;
    spaceKind: "user" | "agent";
    browserContextId?: string | null;
    url?: string;
    readOnly?: boolean;
  }) => Promise<BrowserTabDescriptor>;
  goBack: (tabId: string) => Promise<BrowserTabDescriptor>;
  goForward: (tabId: string) => Promise<BrowserTabDescriptor>;
  reload: (tabId: string) => Promise<BrowserTabDescriptor>;
  isDevToolsOpen: () => boolean;
  setDevToolsOpen: (open: boolean) => void;
  refreshAttachedTabBounds: (tab: ManagedTab) => void;
}

export function configureBrowserSession(
  sess: BrowserSessionLike,
  ctx: Pick<
    BrowserTabEventsCallbacks,
    "downloadsDir" | "tabByWebContents" | "emitBridgeEvent"
  >,
): void {
  const cleanUa = stripElectronUserAgent(sess.getUserAgent());
  if (cleanUa) {
    sess.setUserAgent(cleanUa);
  }
  sess.setPermissionRequestHandler?.((wc, permission, callback) => {
    const tab = wc && typeof wc === "object" ? ctx.tabByWebContents.get(wc) : undefined;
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
      fs.mkdirSync(ctx.downloadsDir, { recursive: true });
      const rawName = path.basename(item.getFilename?.() || `download-${Date.now()}`);
      const safeName = rawName.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_") || `download-${Date.now()}`;
      const savePath = path.join(ctx.downloadsDir, safeName);
      const downloadUrl = item.getURL?.() || "";
      const sourceTab =
        wcRaw && typeof wcRaw === "object" ? ctx.tabByWebContents.get(wcRaw) : undefined;
      item.setSavePath(savePath);
      ctx.emitBridgeEvent({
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
        ctx.emitBridgeEvent({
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

export function bindWindowOpenAndPopupRecursive(
  wc: BrowserWebContentsLike,
  sess: BrowserSessionLike,
  ownerTab: ManagedTab,
  ctx: BrowserTabEventsCallbacks,
): void {
  wc.setWindowOpenHandler((details) => {
    const popupUrl =
      typeof details.url === "string" && details.url.trim()
        ? details.url.trim()
        : "about:blank";
    if (ownerTab.spaceKind === "agent") {
      // AI 后台空间弹窗收敛为同空间后台标签页，零 OS 弹窗与零焦点抢占
      void ctx
        .createTab({
          spaceId: ownerTab.spaceId,
          spaceKind: "agent",
          browserContextId: ownerTab.browserContextId,
          url: popupUrl,
          readOnly: ownerTab.readOnly,
        })
        .then((createdTab) => {
          ctx.emitBridgeEvent({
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
      void ctx
        .createTab({
          spaceId: ownerTab.spaceId,
          spaceKind: "user",
          browserContextId: ownerTab.browserContextId,
          url: popupUrl,
          readOnly: false,
        })
        .then((createdTab) => {
          ctx.emitBridgeEvent({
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
        show: !ctx.suppressPopupShow,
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
    ctx.popupWindows.add(childWin);
    childWin.on("closed", () => {
      ctx.popupWindows.delete(childWin);
    });
    const childWc = childWin.webContents;
    if (childWc) {
      childWc.on("page-title-updated", (_ev, title) => {
        if (typeof title === "string" && title.trim()) {
          childWin.setTitle?.(title.trim());
        }
      });
      childWc.on("login", (ev, req, authInfo, cb) => {
        ctx.handleWebContentsLogin(
          childWc,
          ev as { preventDefault: () => void },
          req as { url?: string },
          authInfo as { isProxy?: boolean; scheme?: string; host?: string; port?: number; realm?: string },
          cb as (username?: string, password?: string) => void,
          ownerTab,
        );
      });
      bindWindowOpenAndPopupRecursive(childWc, sess, ownerTab, ctx);
    }
  });
}

export function bindTabEvents(tab: ManagedTab, ctx: BrowserTabEventsCallbacks): void {
  const wc = tab.view.webContents;
  const onMetaEvent = () => {
    ctx.syncTabMeta(tab);
    if (tab.spaceKind === "user" && ctx.vault) {
      const currentUrl = tab.view.webContents.getURL() || tab.url;
      ctx.vault.recordVisit(currentUrl, tab.title);
      ctx.emitOriginMatchesForTab(tab, currentUrl);
    }
  };
  wc.on("did-start-loading", () => {
    tab.loading = true;
    ctx.syncTabMeta(tab);
  });
  wc.on("did-stop-loading", () => {
    tab.loading = false;
    ctx.syncTabMeta(tab);
    if (tab.spaceKind === "user" && ctx.vault) {
      ctx.emitOriginMatchesForTab(tab, tab.view.webContents.getURL() || tab.url);
    }
    ctx.refreshAttachedTabBounds(tab);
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
    ctx.clearTabLoadError(tab);
    ctx.syncTabMeta(tab, { preferTabUrl: Boolean(navUrl.trim()) });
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
    ctx.clearTabLoadError(tab);
    ctx.syncTabMeta(tab, { preferTabUrl: Boolean(navUrl.trim()) });
  });
  wc.on("did-finish-load", () => {
    tab.loading = false;
    const finishedUrl = wc.isDestroyed() ? "" : wc.getURL();
    const sameFailedNav =
      tab.lastLoadError !== null && tab.lastLoadError.navSeq === tab.navigationSeq;
    if (!isChromiumErrorPageUrl(finishedUrl) && !sameFailedNav) {
      ctx.clearTabLoadError(tab);
    }
    ctx.syncTabMeta(tab, { preferTabUrl: isChromiumErrorPageUrl(finishedUrl) || sameFailedNav });
    ctx.refreshAttachedTabBounds(tab);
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
    ctx.syncTabMeta(tab, { preferTabUrl: true });
    const label = errorDescription || `Error ${errorCode}`;
    ctx.emitUiEvent({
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
      ctx.clearTabLoadError(tab);
    }
    onMetaEvent();
  });
  wc.on("did-navigate-in-page", () => {
    ctx.clearTabLoadError(tab);
    onMetaEvent();
  });
  wc.on("page-title-updated", (_ev, title) => {
    if (typeof title === "string" && title.trim()) {
      tab.title = title.trim();
    }
    ctx.syncTabMeta(tab);
  });
  wc.on("login", (ev, req, authInfo, cb) => {
    ctx.handleWebContentsLogin(
      wc,
      ev as { preventDefault: () => void },
      req as { url?: string },
      authInfo as { isProxy?: boolean; scheme?: string; host?: string; port?: number; realm?: string },
      cb as (username?: string, password?: string) => void,
      tab,
    );
  });

  bindWindowOpenAndPopupRecursive(wc, tab.session, tab, ctx);

  wc.on("context-menu", (_ev, paramsRaw) => {
    if (tab.readOnly || !ctx.factory.showContextMenu) return;
    const params = (paramsRaw ?? {}) as { x?: number; y?: number; linkURL?: string };
    const x = typeof params.x === "number" ? params.x : 0;
    const y = typeof params.y === "number" ? params.y : 0;
    const items: MenuItemConstructorOptions[] = [
      {
        label: "后退",
        enabled: tab.canGoBack,
        click: () => {
          void ctx.goBack(tab.id).catch(() => undefined);
        },
      },
      {
        label: "前进",
        enabled: tab.canGoForward,
        click: () => {
          void ctx.goForward(tab.id).catch(() => undefined);
        },
      },
      {
        label: "重新加载",
        click: () => {
          void ctx.reload(tab.id).catch(() => undefined);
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
          if (!ctx.isDevToolsOpen()) {
            ctx.setDevToolsOpen(true);
          }
          if (!wc.isDestroyed()) {
            wc.inspectElement(x, y);
          }
        },
      },
    ];
    ctx.factory.showContextMenu(items);
  });
}
