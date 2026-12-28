import type {
  ElectronBrowserDevToolsArgs,
  ElectronBrowserFreezeResult,
  ElectronBrowserSlotBounds,
  ElectronBrowserUiEvent,
} from "../contracts.js";
import {
  FREEZE_CAPTURE_TIMEOUT_MS,
  type BrowserBridgeEventPayload,
  type BrowserViewLike,
  type BrowserViewportConfig,
  type BrowserWindowLike,
  type ElectronBrowserHostAccess,
  type ElectronBrowserRuntimeFactory,
  type ManagedTab,
} from "./manager-types.js";

export interface BrowserViewLayoutCallbacks {
  factory: ElectronBrowserRuntimeFactory;
  host: ElectronBrowserHostAccess;
  tabs: Map<string, ManagedTab>;
  getViewport: () => BrowserViewportConfig;
  getWatchedSpaceId: () => string;
  ensureDebuggerAttached: (tab: ManagedTab) => Promise<void>;
  emitBridgeEvent: (event: BrowserBridgeEventPayload) => void;
  emitUiEvent: (event: ElectronBrowserUiEvent) => void;
}

/**
 * Manages AI offscreen host window, WebContentsView parking/reparenting,
 * slot bounds & overlay freeze/restore race protection, and embedded DevTools.
 */
export class BrowserViewLayoutController {
  aiHostWindow: BrowserWindowLike | null = null;
  attachedTabId: string | null = null;
  attachedViewOnMain: BrowserViewLike | null = null;
  wasViewVisibleOnMain = false;
  slotBounds: ElectronBrowserSlotBounds = {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    borderRadius: 10,
    visible: false,
  };
  devToolsBounds: ElectronBrowserSlotBounds = {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    visible: false,
  };
  devToolsView: BrowserViewLike | null = null;
  devToolsOpen = false;
  devToolsTargetTabId: string | null = null;
  overlayFrozen = false;
  lastOverlaySeq = 0;
  windowHidden = false;

  constructor(private readonly ctx: BrowserViewLayoutCallbacks) {}

  ensureAiHostWindow(): BrowserWindowLike {
    if (this.aiHostWindow && !this.aiHostWindow.isDestroyed()) {
      return this.aiHostWindow;
    }
    // CRITICAL (Electron 45 POC): NEVER use show:false BaseWindow without opacity:0 + showInactive(),
    // otherwise Chromium throttles rAF to 0 FPS on parked WebContentsViews.
    const viewport = this.ctx.getViewport();
    const hostWin = this.ctx.factory.createHostWindow({
      show: false,
      width: Math.max(320, viewport.width),
      height: Math.max(240, viewport.height),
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

  parkView(tab: ManagedTab): void {
    const mainWin = this.ctx.host.getMainWindow();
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
    const viewport = this.ctx.getViewport();
    hostWin.contentView.addChildView(tab.view);
    tab.view.setBounds({
      x: 0,
      y: 0,
      width: Math.max(320, viewport.width),
      height: Math.max(240, viewport.height),
    });
    tab.view.setVisible?.(true);
  }

  ensureViewAttachedToMainWindow(tab: ManagedTab, forceBringToTop = false): void {
    const mainWin = this.ctx.host.getMainWindow();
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

  bringUnityToFrontIfNeeded(): void {
    const handle = this.ctx.host.getNativeWindowHandle();
    if (handle) {
      this.ctx.host.bringUnitySurfaceToFront?.(handle);
    }
  }

  resetOverlayState(): void {
    this.overlayFrozen = false;
    this.lastOverlaySeq = 0;
  }

  shouldShowAttachedView(): boolean {
    if (this.windowHidden) {
      const mainWin = this.ctx.host.getMainWindow();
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

  applySlotBoundsToView(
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

  refreshAttachedTabBounds(tab: ManagedTab): void {
    if (
      tab.id === this.attachedTabId &&
      this.shouldShowAttachedView() &&
      !tab.view.webContents.isDestroyed()
    ) {
      this.applySlotBoundsToView(tab.view, this.slotBounds, true, true);
    }
  }

  detachTabViews(tab: ManagedTab): void {
    if (this.devToolsTargetTabId === tab.id) {
      this.closeDevToolsInternal();
    }
    if (this.attachedTabId === tab.id) {
      this.attachedTabId = null;
    }
    if (this.attachedViewOnMain === tab.view) {
      this.attachedViewOnMain = null;
      this.wasViewVisibleOnMain = false;
    }
    const mainWin = this.ctx.host.getMainWindow();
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
    let activeTab = this.attachedTabId ? this.ctx.tabs.get(this.attachedTabId) : undefined;
    if (!activeTab && this.shouldShowAttachedView() && this.ctx.tabs.size > 0) {
      const watchedSpaceId = this.ctx.getWatchedSpaceId();
      let fallback: ManagedTab | undefined;
      for (const tab of this.ctx.tabs.values()) {
        if (tab.spaceId === watchedSpaceId) {
          fallback = tab;
          break;
        }
      }
      fallback ??= this.ctx.tabs.values().next().value;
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
    const activeTab = this.attachedTabId ? this.ctx.tabs.get(this.attachedTabId) : undefined;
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
    const activeTab = this.attachedTabId ? this.ctx.tabs.get(this.attachedTabId) : undefined;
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
    const activeTab = this.attachedTabId ? this.ctx.tabs.get(this.attachedTabId) : undefined;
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

  attachDevToolsToTab(tab: ManagedTab): void {
    const mainWin = this.ctx.host.getMainWindow();
    if (!mainWin || mainWin.isDestroyed() || tab.view.webContents.isDestroyed()) return;
    if (!this.devToolsView) {
      this.devToolsView = this.ctx.factory.createWebContentsView({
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
      const prev = this.ctx.tabs.get(this.devToolsTargetTabId);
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
    this.ctx.emitBridgeEvent({ type: "devtools_changed", open: true, tabId: tab.id });
    this.ctx.emitUiEvent({ kind: "devtools_changed", payload: { open: true, tabId: tab.id } });
  }

  closeDevToolsInternal(): void {
    const prevTab = this.devToolsTargetTabId
      ? this.ctx.tabs.get(this.devToolsTargetTabId)
      : undefined;
    if (prevTab && !prevTab.view.webContents.isDestroyed()) {
      try {
        prevTab.view.webContents.closeDevTools();
      } catch {
        // ignore
      }
    }
    const mainWin = this.ctx.host.getMainWindow();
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
        void this.ctx.ensureDebuggerAttached(prevTab).catch(() => undefined);
      }
    }
    if (wasOpen) {
      this.ctx.emitBridgeEvent({ type: "devtools_changed", open: false, tabId: null });
      this.ctx.emitUiEvent({ kind: "devtools_changed", payload: { open: false, tabId: null } });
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
    const activeTab = this.attachedTabId ? this.ctx.tabs.get(this.attachedTabId) : undefined;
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

  stopDevTools(): void {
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
  }

  destroyAiHostAndReset(): void {
    if (this.aiHostWindow) {
      const hostWin = this.aiHostWindow;
      this.aiHostWindow = null;
      try {
        if (!hostWin.isDestroyed()) hostWin.destroy();
      } catch {
        // ignore
      }
    }
    this.attachedTabId = null;
    this.attachedViewOnMain = null;
    this.wasViewVisibleOnMain = false;
    this.overlayFrozen = false;
    this.lastOverlaySeq = 0;
  }
}
