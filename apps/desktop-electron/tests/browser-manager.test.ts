import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ElectronBrowserManager,
  stripElectronUserAgent,
  type BrowserSessionLike,
  type BrowserViewLike,
  type BrowserWindowLike,
  type ElectronBrowserRuntimeFactory,
} from "../src/browser-manager.js";
import { ElectronBrowserBridgeServer } from "../src/browser-bridge-server.js";
import { PasswordVaultService } from "../src/password-vault.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir());

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  }
});

function createMockSession(label: string) {
  let ua = "Mozilla/5.0 Chrome/156.0.0.0 Electron/45.8.2 GameStudio/0.4.20 Safari/537.36";
  const cookies: Array<Record<string, unknown>> = [];
  const flushStore = vi.fn(async () => undefined);
  const clearStorageData = vi.fn(async () => undefined);
  const clearCache = vi.fn(async () => undefined);
  const setUserAgent = vi.fn((next: string) => {
    ua = next;
  });
  const sess: BrowserSessionLike & { label: string; flushStore: typeof flushStore; clearStorageData: typeof clearStorageData; clearCache: typeof clearCache; setUserAgent: typeof setUserAgent } = {
    label,
    flushStore,
    clearStorageData,
    clearCache,
    getUserAgent: () => ua,
    setUserAgent,
    cookies: {
      get: vi.fn(async () => [...cookies]),
      set: vi.fn(async (details) => {
        cookies.push({ ...details });
      }),
      remove: vi.fn(async (_url, name) => {
        const idx = cookies.findIndex((c) => c.name === name);
        if (idx >= 0) cookies.splice(idx, 1);
      }),
      flushStore,
    },
    setPermissionRequestHandler: vi.fn(),
    on: vi.fn(),
  };
  return sess;
}

function createMockWindow(name: string) {
  const emitter = new EventEmitter();
  const children: BrowserViewLike[] = [];
  let destroyed = false;
  let visible = true;
  let minimized = false;
  const win: BrowserWindowLike & {
    name: string;
    children: BrowserViewLike[];
    isDestroyed: () => boolean;
    setWindowVisible: (v: boolean) => void;
    setWindowMinimized: (m: boolean) => void;
    emitEvent: (e: string) => void;
  } = {
    name,
    children,
    contentView: {
      addChildView: vi.fn((v) => {
        if (!children.includes(v)) children.push(v);
      }),
      removeChildView: vi.fn((v) => {
        const idx = children.indexOf(v);
        if (idx >= 0) children.splice(idx, 1);
      }),
    },
    isDestroyed: () => destroyed,
    isVisible: () => visible,
    isMinimized: () => minimized,
    setWindowVisible: (v) => {
      visible = v;
    },
    setWindowMinimized: (m) => {
      minimized = m;
    },
    setIgnoreMouseEvents: vi.fn(),
    showInactive: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
    close: vi.fn(() => {
      destroyed = true;
      emitter.emit("closed");
    }),
    destroy: vi.fn(() => {
      destroyed = true;
      emitter.emit("closed");
    }),
    loadURL: vi.fn(async () => undefined),
    on: (e, listener) => emitter.on(e, listener),
    emitEvent: (e) => emitter.emit(e),
  };
  return win;
}

function createMockView() {
  const wcEmitter = new EventEmitter();
  const dbgEmitter = new EventEmitter();
  const order: string[] = [];
  let url = "";
  let attached = false;
  let destroyed = false;
  let visible = true;
  let bounds = { x: 0, y: 0, width: 0, height: 0 };
  let radius = 0;
  let captureResolver: ((val: { toPNG: () => Buffer; getSize: () => { width: number; height: number } }) => void) | null = null;
  let windowOpenHandler: ((details: { url: string; frameName?: string; features?: string; disposition?: string }) => unknown) | null = null;
  const sentCommands: Array<{ method: string; params: Record<string, unknown> }> = [];
  const ipcSent: Array<{ channel: string; args: unknown[] }> = [];

  const view: BrowserViewLike & {
    order: string[];
    sentCommands: typeof sentCommands;
    ipcSent: typeof ipcSent;
    isVisible: () => boolean;
    getBorderRadius: () => number;
    simulateDetach: () => void;
    emitWcEvent: (event: string, ...args: unknown[]) => void;
    resolveCapture: (png: Buffer) => void;
    invokeWindowOpen: (
      details: string | { url: string; frameName?: string; features?: string; disposition?: string },
    ) => unknown;
    emitWc: (event: string, ...args: unknown[]) => void;
    setDevToolsOpenSpy: ReturnType<typeof vi.fn>;
  } = {
    order,
    sentCommands,
    ipcSent,
    isVisible: () => visible,
    getBorderRadius: () => radius,
    simulateDetach: () => {
      attached = false;
      dbgEmitter.emit("detach", {}, "target closed");
    },
    emitWcEvent: (event, ...args) => {
      wcEmitter.emit(event, ...args);
    },
    resolveCapture: (png) => {
      captureResolver?.({ toPNG: () => png, getSize: () => ({ width: 400, height: 300 }) });
      captureResolver = null;
    },
    invokeWindowOpen: (d) =>
      windowOpenHandler?.(typeof d === "string" ? { url: d } : d),
    emitWc: (event, ...args) => {
      wcEmitter.emit(event, ...args);
    },
    setDevToolsOpenSpy: vi.fn(),
    webContents: {
      loadURL: vi.fn(async (nextUrl: string) => {
        order.push(`loadURL:${nextUrl}`);
        url = nextUrl;
      }),
      send: vi.fn((channel: string, ...args: unknown[]) => {
        ipcSent.push({ channel, args });
      }),
      getURL: () => url,
      getTitle: () => (url ? `Title(${url})` : ""),
      isDestroyed: () => destroyed,
      isLoading: () => false,
      reload: vi.fn(),
      stop: vi.fn(),
      focus: vi.fn(),
      invalidate: vi.fn(() => {
        order.push("invalidate");
      }),
      close: vi.fn(() => {
        destroyed = true;
      }),
      setZoomFactor: vi.fn(),
      executeJavaScript: vi.fn(async () => 1),
      capturePage: vi.fn(() =>
        new Promise((resolve) => {
          captureResolver = resolve;
          // Auto-resolve synchronously only when test does not override? Keep manual helper or default below.
          queueMicrotask(() => {
            if (captureResolver) {
              const r = captureResolver;
              captureResolver = null;
              r({ toPNG: () => Buffer.from("PNG_DATA"), getSize: () => ({ width: 400, height: 300 }) });
            }
          });
        }),
      ),
      setDevToolsWebContents: vi.fn(),
      openDevTools: vi.fn(),
      closeDevTools: vi.fn(),
      inspectElement: vi.fn(),
      setWindowOpenHandler: (handler) => {
        windowOpenHandler = handler;
      },
      on: (e, listener) => wcEmitter.on(e, listener),
      navigationHistory: {
        canGoBack: () => true,
        canGoForward: () => false,
        goBack: vi.fn(),
        goForward: vi.fn(),
      },
      debugger: {
        attach: vi.fn(() => {
          order.push("debugger.attach");
          attached = true;
        }),
        detach: vi.fn(() => {
          attached = false;
        }),
        isAttached: () => attached,
        sendCommand: vi.fn(async (method: string, params: Record<string, unknown> = {}) => {
          order.push(`cdp:${method}`);
          sentCommands.push({ method, params });
          return { ok: true };
        }),
        on: (e, listener) => dbgEmitter.on(e, listener),
      },
    },
    setBounds: vi.fn((next) => {
      bounds = next;
    }),
    getBounds: () => bounds,
    setBorderRadius: vi.fn((r) => {
      radius = r;
    }),
    setVisible: vi.fn((v) => {
      visible = v;
    }),
  };
  return view;
}

function createHarness(opts?: { withVault?: boolean; userPreloadPath?: string }) {
  fs.mkdirSync(TEMP_BASE, { recursive: true });
  const userDataDir = fs.mkdtempSync(path.join(TEMP_BASE, "gs-ebm-"));
  tempDirs.push(userDataDir);

  const mainWindow = createMockWindow("main");
  const sessions = new Map<string, ReturnType<typeof createMockSession>>();
  const hostWindows: ReturnType<typeof createMockWindow>[] = [];
  const hostOptsList: Array<Record<string, unknown>> = [];
  const loginWindows: ReturnType<typeof createMockWindow>[] = [];
  const views: ReturnType<typeof createMockView>[] = [];
  const viewOptsList: Array<Record<string, unknown>> = [];
  const bringUnitySurfaceToFront = vi.fn(() => true);
  const uiEvents: Array<{ kind: string; payload?: Record<string, unknown> }> = [];
  const vault = opts?.withVault
    ? new PasswordVaultService({
        userDataDir,
        primitives: {
          isEncryptionAvailable: () => true,
          encryptString: (s) => Buffer.from(`W:${s}`, "utf8"),
          decryptString: (b) => b.toString("utf8").slice(2),
        },
      })
    : undefined;

  const factory: ElectronBrowserRuntimeFactory = {
    sessionFromPath: vi.fn((p: string) => {
      if (!sessions.has(p)) sessions.set(p, createMockSession(`path:${p}`));
      return sessions.get(p)!;
    }),
    sessionFromPartition: vi.fn((part: string) => {
      if (!sessions.has(part)) sessions.set(part, createMockSession(`part:${part}`));
      return sessions.get(part)!;
    }),
    createHostWindow: vi.fn((opts) => {
      hostOptsList.push(opts as unknown as Record<string, unknown>);
      const w = createMockWindow("ai-host");
      hostWindows.push(w);
      return w;
    }),
    createLoginWindow: vi.fn(() => {
      const w = createMockWindow("login");
      loginWindows.push(w);
      return w;
    }),
    createWebContentsView: vi.fn((viewOpts) => {
      viewOptsList.push(viewOpts as unknown as Record<string, unknown>);
      const v = createMockView();
      views.push(v);
      return v;
    }),
    showContextMenu: vi.fn(),
  };

  const manager = new ElectronBrowserManager({
    userDataDir,
    factory,
    ...(vault ? { vault } : {}),
    ...(opts?.userPreloadPath ? { userPreloadPath: opts.userPreloadPath } : {}),
    host: {
      getMainWindow: () => mainWindow,
      getNativeWindowHandle: () => Buffer.alloc(8, 1),
      bringUnitySurfaceToFront,
      onUiEvent: (ev) => uiEvents.push(ev),
    },
  });

  return {
    userDataDir,
    manager,
    vault,
    factory,
    mainWindow,
    sessions,
    hostWindows,
    hostOptsList,
    loginWindows,
    views,
    viewOptsList,
    bringUnitySurfaceToFront,
    uiEvents,
  };
}

describe("ElectronBrowserManager & ElectronBrowserBridgeServer", () => {
  it("strips Electron and GameStudio tokens from User-Agent", () => {
    const cleaned = stripElectronUserAgent(
      "Mozilla/5.0 Chrome/156.0.0.0 Electron/45.8.2 GameStudio/0.4.20 Safari/537.36",
    );
    expect(cleaned).not.toMatch(/Electron\//i);
    expect(cleaned).not.toMatch(/GameStudio\//i);
    expect(cleaned).toContain("Chrome/156.0.0.0");
  });

  it("places profile inside userData, creates opacity:0 AI host, prewarms about:blank before CDP attach, and supports ephemeral isolated sessions", async () => {
    const h = createHarness();
    await h.manager.launch();

    expect(h.manager.profileDir).toBe(
      path.join(h.userDataDir, "plugins", "gs.browser", "profiles", "default"),
    );
    const defaultSess = h.sessions.get(h.manager.profileDir)!;
    expect(defaultSess.setUserAgent).toHaveBeenCalledTimes(1);
    expect(defaultSess.getUserAgent()).not.toContain("Electron/");

    expect(h.hostOptsList[0]).toMatchObject({
      opacity: 0,
      focusable: false,
      skipTaskbar: true,
      frame: false,
      hasShadow: false,
    });
    expect(h.hostWindows[0]!.setIgnoreMouseEvents).toHaveBeenCalledWith(true);
    expect(h.hostWindows[0]!.showInactive).toHaveBeenCalled();

    const userTab = await h.manager.createTab({
      spaceId: "space-user",
      spaceKind: "user",
      url: "https://example.com",
      readOnly: false,
    });
    const userView = h.views[0]!;
    expect(userView.order.indexOf("debugger.attach")).toBe(-1);
    expect(userView.webContents.debugger.isAttached()).toBe(false);
    expect(userView.invokeWindowOpen("https://accounts.example.com/oauth")).toMatchObject({
      action: "allow",
    });

    const iso = await h.manager.createIsolatedContext("space-agent-1");
    expect(iso.browserContextId.startsWith("persist:")).toBe(false);
    const isoTab = await h.manager.createTab({
      spaceId: "space-agent-1",
      spaceKind: "agent",
      browserContextId: iso.browserContextId,
      readOnly: true,
    });
    const isoView = h.views[1]!;
    const idxBlank = isoView.order.indexOf("loadURL:about:blank");
    const idxAttach = isoView.order.indexOf("debugger.attach");
    const idxPageEnable = isoView.order.indexOf("cdp:Page.enable");
    expect(idxBlank).toBeGreaterThanOrEqual(0);
    expect(idxAttach).toBeGreaterThan(idxBlank);
    expect(idxPageEnable).toBeGreaterThan(idxAttach);
    expect(isoView.invokeWindowOpen("https://popup.example.com")).toEqual({ action: "deny" });
    expect(isoTab.readOnly).toBe(true);
    await h.manager.disposeIsolatedContext(iso.browserContextId);
    expect(h.sessions.get(iso.browserContextId)!.clearStorageData).toHaveBeenCalled();
    expect(userTab.spaceId).toBe("space-user");
  });

  it("reparents AI view into mainWindow on live watch, brings Unity surface to front, toggles read-only input, and manages explicit DevTools state + detach recovery", async () => {
    const h = createHarness();
    await h.manager.launch();
    h.manager.setSlotBounds({ x: 800, y: 40, width: 420, height: 700, borderRadius: 12, visible: true });

    const userTab = await h.manager.createTab({ spaceId: "space-user", spaceKind: "user", readOnly: false });
    const aiTab = await h.manager.createTab({ spaceId: "space-agent-1", spaceKind: "agent", readOnly: true });

    // Parked background AI tab MUST NOT ignore input events so AI CDP clicks work.
    expect(h.views[1]!.sentCommands).not.toContainEqual({
      method: "Input.setIgnoreInputEvents",
      params: { ignore: true },
    });

    await h.manager.setWatchedTarget({ spaceId: "space-user", tabId: userTab.id, readOnly: false });
    expect(h.mainWindow.children).toContain(h.views[0]!);
    expect(h.bringUnitySurfaceToFront).toHaveBeenCalled();

    // Watch AI tab (read-only)
    const watchRes = await h.manager.setWatchedTarget({
      spaceId: "space-agent-1",
      tabId: aiTab.id,
      readOnly: true,
    });
    expect(typeof watchRes.reparentMs).toBe("number");
    expect(h.mainWindow.children).toContain(h.views[1]!);
    expect(h.hostWindows[0]!.children).toContain(h.views[0]!);
    expect(h.views[1]!.getBorderRadius()).toBe(12);
    expect(h.views[1]!.order).toContain("invalidate");
    expect(h.views[1]!.sentCommands).toContainEqual({
      method: "Input.setIgnoreInputEvents",
      params: { ignore: true },
    });

    // AI CDP mouse click while user watches read-only temporarily lifts & restores ignore flag
    h.views[1]!.sentCommands.length = 0;
    await h.manager.sendCdp(aiTab.id, "Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: 10,
      y: 10,
    });
    expect(h.views[1]!.sentCommands.map((c) => [c.method, c.params])).toEqual([
      ["Input.setIgnoreInputEvents", { ignore: false }],
      ["Input.dispatchMouseEvent", { type: "mousePressed", x: 10, y: 10 }],
      ["Input.setIgnoreInputEvents", { ignore: true }],
    ]);

    // Takeover unlocks input, handback locks again
    await h.manager.setTabReadOnly(aiTab.id, false);
    expect(h.views[1]!.sentCommands).toContainEqual({
      method: "Input.setIgnoreInputEvents",
      params: { ignore: false },
    });
    await h.manager.setTabReadOnly(aiTab.id, true);

    // Parking AI tab back clears Input.setIgnoreInputEvents so background AI clicks continue working
    h.views[1]!.sentCommands.length = 0;
    await h.manager.setWatchedTarget({ spaceId: "space-user", tabId: userTab.id, readOnly: false });
    expect(h.views[1]!.sentCommands).toContainEqual({
      method: "Input.setIgnoreInputEvents",
      params: { ignore: false },
    });
    await h.manager.setWatchedTarget({ spaceId: "space-agent-1", tabId: aiTab.id, readOnly: true });

    // Embedded DevTools tracks open state explicitly and re-attaches debugger if detached
    expect(h.manager.setDevTools({ open: true, bounds: { x: 800, y: 500, width: 420, height: 240, visible: true } })).toBe(true);
    expect(h.manager.isDevToolsOpen()).toBe(true);
    expect(h.views[1]!.webContents.setDevToolsWebContents).toHaveBeenCalled();
    h.views[1]!.simulateDetach();
    expect(h.manager.setDevTools({ open: false })).toBe(true);
    expect(h.manager.isDevToolsOpen()).toBe(false);
    await h.manager.sendCdp(aiTab.id, "Runtime.evaluate", { expression: "1+1" });
    expect(h.views[1]!.webContents.debugger.isAttached()).toBe(true);
  });

  it("handles overlay freeze/restore with monotonic seq race protection and cleans only plugin resources on stopAll", async () => {
    const h = createHarness();
    await h.manager.launch();
    const userTab = await h.manager.createTab({ spaceId: "space-user", spaceKind: "user", readOnly: false });
    await h.manager.setWatchedTarget({ spaceId: "space-user", tabId: userTab.id, readOnly: false });
    h.manager.setSlotBounds({ x: 800, y: 40, width: 420, height: 700, visible: true });

    const frozen = await h.manager.freezeForOverlay(10);
    expect(frozen.ok).toBe(true);
    expect(frozen.dataUrl).toMatch(/^data:image\/png;base64,/);
    expect(h.views[0]!.isVisible()).toBe(false);

    // Stale restore ignored
    expect(h.manager.restoreFromOverlay(9)).toBe(false);
    expect(h.views[0]!.isVisible()).toBe(false);

    // Valid restore makes view visible again
    expect(h.manager.restoreFromOverlay(11)).toBe(true);
    expect(h.views[0]!.isVisible()).toBe(true);

    // Login window opens without restarting browser
    await h.manager.openLoginWindow("https://github.com/login");
    expect(h.loginWindows).toHaveLength(1);
    expect(h.manager.isRunning()).toBe(true);

    await h.manager.stopAll();
    expect(h.manager.isRunning()).toBe(false);
    expect(h.mainWindow.isDestroyed()).toBe(false);
    expect(h.hostWindows[0]!.isDestroyed()).toBe(true);
    expect(h.loginWindows[0]!.isDestroyed()).toBe(true);
    expect(h.sessions.get(h.manager.profileDir)!.flushStore).toHaveBeenCalled();

    // Clean re-enable works
    await h.manager.launch();
    expect(h.manager.isRunning()).toBe(true);
  });

  it("prefers fast toJPEG(82) capture when available in freezeForOverlay and falls back to toPNG()", async () => {
    const h = createHarness();
    await h.manager.launch();
    const userTab = await h.manager.createTab({ spaceId: "space-user", spaceKind: "user", readOnly: false });
    await h.manager.setWatchedTarget({ spaceId: "space-user", tabId: userTab.id, readOnly: false });
    h.manager.setSlotBounds({ x: 800, y: 40, width: 420, height: 700, visible: true });

    const toJPEG = vi.fn(() => Buffer.from("JPEG_DATA"));
    const toPNG = vi.fn(() => Buffer.from("PNG_DATA"));
    (h.views[0]!.webContents.capturePage as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      toJPEG,
      toPNG,
      getSize: () => ({ width: 400, height: 300 }),
    });

    const frozen = await h.manager.freezeForOverlay(20);
    expect(frozen.ok).toBe(true);
    expect(toJPEG).toHaveBeenCalledWith(82);
    expect(toPNG).not.toHaveBeenCalled();
    expect(frozen.dataUrl).toBe(`data:image/jpeg;base64,${Buffer.from("JPEG_DATA").toString("base64")}`);
  });

  it("clears stale overlayFrozen when slot closes (visible:false, 0x0) so reopening shows the view immediately", async () => {
    const h = createHarness();
    await h.manager.launch();
    const userTab = await h.manager.createTab({ spaceId: "space-user", spaceKind: "user", readOnly: false });
    await h.manager.setWatchedTarget({ spaceId: "space-user", tabId: userTab.id, readOnly: false });
    h.manager.setSlotBounds({ x: 800, y: 40, width: 420, height: 700, visible: true });

    await h.manager.freezeForOverlay(5);
    expect(h.views[0]!.isVisible()).toBe(false);

    h.manager.setSlotBounds({ x: 0, y: 0, width: 0, height: 0, visible: false });
    const invBefore = (h.views[0]!.webContents.invalidate as ReturnType<typeof vi.fn>).mock.calls.length;
    h.manager.setSlotBounds({ x: 800, y: 40, width: 420, height: 700, visible: true });
    expect(h.views[0]!.isVisible()).toBe(true);
    expect((h.views[0]!.webContents.invalidate as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(invBefore);
  });

  it("resets overlayFrozen and lastOverlaySeq via resetOverlayState() after renderer reload", async () => {
    const h = createHarness();
    await h.manager.launch();
    const userTab = await h.manager.createTab({ spaceId: "space-user", spaceKind: "user", readOnly: false });
    await h.manager.setWatchedTarget({ spaceId: "space-user", tabId: userTab.id, readOnly: false });
    h.manager.setSlotBounds({ x: 800, y: 40, width: 420, height: 700, visible: true });

    await h.manager.freezeForOverlay(10);
    expect(h.views[0]!.isVisible()).toBe(false);

    (h.manager as unknown as { resetOverlayState: () => void }).resetOverlayState();
    const frozenAgain = await h.manager.freezeForOverlay(1);
    expect(frozenAgain.ok).toBe(true);
    expect(h.views[0]!.isVisible()).toBe(false);

    expect(h.manager.restoreFromOverlay(2)).toBe(true);
    expect(h.views[0]!.isVisible()).toBe(true);
  });

  it("auto-attaches an existing watched tab when setSlotBounds becomes visible with attachedTabId === null", async () => {
    const h = createHarness();
    await h.manager.launch();
    await h.manager.createTab({ spaceId: "space-user", spaceKind: "user", readOnly: false });
    expect(h.mainWindow.children).toHaveLength(0);

    h.manager.setSlotBounds({ x: 800, y: 40, width: 420, height: 700, visible: true });
    expect(h.mainWindow.children).toContain(h.views[0]);
    expect(h.views[0]!.isVisible()).toBe(true);
  });

  it("self-heals windowHidden when mainWindow is visible and not minimized", async () => {
    const h = createHarness();
    await h.manager.launch();
    const userTab = await h.manager.createTab({ spaceId: "space-user", spaceKind: "user", readOnly: false });
    await h.manager.setWatchedTarget({ spaceId: "space-user", tabId: userTab.id, readOnly: false });

    h.mainWindow.setWindowVisible(true);
    h.mainWindow.setWindowMinimized(false);
    h.manager.setWindowHidden(true);
    h.manager.setSlotBounds({ x: 800, y: 40, width: 420, height: 700, visible: true });
    expect(h.views[0]!.isVisible()).toBe(true);
  });

  it("invalidates attached visible tab on navigate() and did-stop-loading", async () => {
    const h = createHarness();
    await h.manager.launch();
    const userTab = await h.manager.createTab({ spaceId: "space-user", spaceKind: "user", readOnly: false });
    await h.manager.setWatchedTarget({ spaceId: "space-user", tabId: userTab.id, readOnly: false });
    h.manager.setSlotBounds({ x: 800, y: 40, width: 420, height: 700, visible: true });

    const invBeforeNav = (h.views[0]!.webContents.invalidate as ReturnType<typeof vi.fn>).mock.calls.length;
    await h.manager.navigate({ tabId: userTab.id, url: "https://www.google.com/" });
    const invAfterNav = (h.views[0]!.webContents.invalidate as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(invAfterNav).toBeGreaterThan(invBeforeNav);

    h.views[0]!.emitWcEvent("did-stop-loading");
    expect((h.views[0]!.webContents.invalidate as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(invAfterNav);
  });

  it("authenticates loopback bridge requests and streams SSE events", async () => {
    const h = createHarness();
    const bridge = new ElectronBrowserBridgeServer(h.manager);
    const info = await bridge.start();
    try {
      const unauth = await fetch(`${info.url}/bridge/health`);
      expect(unauth.status).toBe(401);

      const badToken = await fetch(`${info.url}/bridge/health`, {
        headers: { Authorization: "Bearer wrong-token" },
      });
      expect(badToken.status).toBe(401);

      const health = await fetch(`${info.url}/bridge/health`, {
        headers: { Authorization: `Bearer ${info.token}` },
      });
      expect(health.status).toBe(200);
      const healthJson = (await health.json()) as { ok: boolean; bridgeId: string };
      expect(healthJson.ok).toBe(true);
      expect(healthJson.bridgeId).toBe(info.bridgeId);

      const rpcRes = await fetch(`${info.url}/bridge/rpc`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${info.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ action: "launch", payload: {} }),
      });
      expect(rpcRes.status).toBe(200);
      const rpcJson = (await rpcRes.json()) as { ok: boolean; data: { instanceId: string } };
      expect(rpcJson.ok).toBe(true);
      expect(rpcJson.data.instanceId).toMatch(/^electron-/);
    } finally {
      await bridge.stop();
    }
  });

  it("Phase C: enforces lazy debugger detach on User Space, smart tab vs recursive OAuth popup, HTTP Basic Auth, preload isolation, vault save/autofill gating, and bridge denial", async () => {
    const h = createHarness({ withVault: true, userPreloadPath: "/mock/browser-user-preload.cjs" });
    try {
      const bridgeEvents: Array<Record<string, unknown>> = [];
      h.manager.onEvent((ev) => bridgeEvents.push(ev as unknown as Record<string, unknown>));

      const userTab = await h.manager.createTab({
        spaceId: "space-user",
        spaceKind: "user",
        url: "https://login.example.com",
        readOnly: false,
      });
      const agentTab = await h.manager.createTab({
        spaceId: "space-agent-1",
        spaceKind: "agent",
        url: "https://agent.example.com",
        readOnly: true,
      });

      expect(h.viewOptsList[0]?.preload).toBe("/mock/browser-user-preload.cjs");
      expect(h.viewOptsList[1]?.preload).toBeUndefined();

      await h.manager.setWatchedTarget({ spaceId: "space-user", tabId: userTab.id, readOnly: false });
      expect(h.views[0]!.webContents.debugger.isAttached()).toBe(false);
      await h.manager.sendCdp(userTab.id, "Runtime.evaluate", { expression: "1" });
      expect(h.views[0]!.webContents.debugger.isAttached()).toBe(true);
      h.manager.setDevTools({ open: true, bounds: { x: 0, y: 0, width: 300, height: 200, visible: true } });
      h.manager.setDevTools({ open: false });
      expect(h.views[0]!.webContents.debugger.isAttached()).toBe(false);

      const tabRes = h.views[0]!.invokeWindowOpen({
        url: "https://docs.example.com",
        disposition: "foreground-tab",
        features: "",
      });
      expect(tabRes).toEqual({ action: "deny" });
      await new Promise((r) => setTimeout(r, 20));
      expect(
        bridgeEvents.some(
          (e) => e.type === "popup_created" && e.openerTabId === userTab.id && e.activate === true,
        ),
      ).toBe(true);

      const oauthRes = h.views[0]!.invokeWindowOpen({
        url: "https://oauth.example.com/step1",
        disposition: "new-window",
        features: "width=600,height=700",
      }) as { action: string; overrideBrowserWindowOptions?: { width: number; height: number } };
      expect(oauthRes.action).toBe("allow");
      expect(oauthRes.overrideBrowserWindowOptions?.width).toBe(600);
      const childView = createMockView();
      const childWin = Object.assign(createMockWindow("oauth-popup"), {
        setTitle: vi.fn(),
        webContents: childView.webContents,
      });
      h.views[0]!.emitWc("did-create-window", childWin);
      childView.emitWc("page-title-updated", {}, "OAuth Step 2");
      expect(childWin.setTitle).toHaveBeenCalledWith("OAuth Step 2");
      expect(
        childView.invokeWindowOpen({
          url: "https://oauth.example.com/step2",
          disposition: "new-window",
          features: "width=500,height=600",
        }),
      ).toMatchObject({ action: "allow" });

      const agentCb = vi.fn();
      h.views[1]!.emitWc(
        "login",
        { preventDefault: vi.fn() },
        { url: "https://agent.example.com/private" },
        { host: "agent.example.com", port: 443, scheme: "basic", realm: "Restricted", isProxy: false },
        agentCb,
      );
      expect(agentCb).toHaveBeenCalledWith();

      const userCb = vi.fn();
      h.views[0]!.emitWc(
        "login",
        { preventDefault: vi.fn() },
        { url: "https://login.example.com/basic" },
        { host: "login.example.com", port: 443, scheme: "basic", realm: "Admin", isProxy: false },
        userCb,
      );
      const authEvt = h.uiEvents.find((e) => e.kind === "http_auth_required");
      expect(authEvt?.payload?.origin).toBe("https://login.example.com");
      h.manager.submitHttpAuth({
        requestId: String(authEvt!.payload!.requestId),
        action: "submit",
        username: "admin",
        password: "basic-password",
        saveToVault: true,
      });
      expect(userCb).toHaveBeenCalledWith("admin", "basic-password");
      expect(h.vault!.listOriginHints("https://login.example.com")[0]?.usernameHint).toBe("admin");

      expect(
        h.manager.handlePreloadFormSubmitted(h.views[1]!.webContents, {
          origin: "https://agent.example.com",
          username: "x",
          password: "y",
        }),
      ).toEqual({ offered: false, reason: "not_user_space" });
      expect(
        h.manager.handlePreloadFormSubmitted(h.views[0]!.webContents, {
          origin: "https://evil.example.com",
          username: "x",
          password: "y",
        }),
      ).toEqual({ offered: false, reason: "origin_mismatch" });

      const offered = h.manager.handlePreloadFormSubmitted(h.views[0]!.webContents, {
        origin: "https://login.example.com",
        username: "alice",
        password: "FormSecret!1",
      });
      expect(offered.offered).toBe(true);
      const offerEvt = h.uiEvents.find(
        (e) => e.kind === "vault_save_offer" && e.payload?.offerId === offered.offerId,
      );
      expect(JSON.stringify(offerEvt)).not.toContain("FormSecret!1");
      h.manager.respondToSaveOffer({ offerId: offered.offerId!, decision: "save" });
      const aliceHint = h.vault!.listOriginHints("https://login.example.com").find((x) => x.usernameHint === "alice")!;
      h.manager.autofillCredential({ credentialId: aliceHint.id, tabId: userTab.id });
      expect(h.views[0]!.ipcSent).toContainEqual({
        channel: "gs:browser-vault:fill",
        args: [
          {
            expectedOrigin: "https://login.example.com",
            username: "alice",
            password: "FormSecret!1",
          },
        ],
      });
      expect(() =>
        h.manager.autofillCredential({ credentialId: aliceHint.id, tabId: agentTab.id }),
      ).toThrow(/用户空间/);

      await expect(h.manager.handleRpc("vault.list", {})).rejects.toThrow(/Unknown Electron browser RPC/);
      await expect(h.manager.handleRpc("import.execute", {})).rejects.toThrow(/Unknown Electron browser RPC/);
    } finally {
      h.vault?.close();
    }
  });

  it("ignores ERR_ABORTED (-3) on navigate() redirects, supersedes stale load errors, filters did-fail-load, keeps popup creation working, and times out stalled capturePage()", async () => {
    const h = createHarness();
    await h.manager.launch();
    const userTab = await h.manager.createTab({
      spaceId: "space-user",
      spaceKind: "user",
      url: "https://example.com",
      readOnly: false,
    });
    const view = h.views[0]!;
    await h.manager.setWatchedTarget({ spaceId: "space-user", tabId: userTab.id, readOnly: false });
    h.manager.setSlotBounds({ x: 800, y: 40, width: 420, height: 700, visible: true });

    // 1. Simulate Google multi-hop redirect rejecting loadURL with ERR_ABORTED (-3)
    const loadUrlMock = view.webContents.loadURL as ReturnType<typeof vi.fn>;
    loadUrlMock.mockImplementationOnce(async () => {
      // Simulate redirect committing to final account chooser URL while loadURL rejects with ERR_ABORTED
      view.emitWcEvent("did-redirect-navigation", {}, "https://accounts.google.com/v3/signin/accountchooser", false, true);
      view.emitWcEvent("did-fail-load", {}, -3, "ERR_ABORTED", "https://accounts.google.com/ServiceLogin", true);
      const err = Object.assign(
        new Error("ERR_ABORTED (-3) loading 'https://accounts.google.com/ServiceLogin'"),
        { errno: -3, code: "ERR_ABORTED" },
      );
      throw err;
    });

    const navTab = await h.manager.navigate({
      tabId: userTab.id,
      url: "https://accounts.google.com/ServiceLogin",
    });
    expect(navTab.url).toBe("https://accounts.google.com/v3/signin/accountchooser");
    expect(navTab.canGoBack).toBe(true);
    expect(navTab.canGoForward).toBe(false);
    expect(h.uiEvents.filter((e) => e.kind === "navigation_error")).toHaveLength(0);

    // 2. Superseded non-aborted load error is ignored when a newer navigation started
    let rejectStale!: (e: Error) => void;
    loadUrlMock.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectStale = reject;
        }),
    );
    const stalePromise = h.manager.navigate({ tabId: userTab.id, url: "https://stale.example.com" });
    loadUrlMock.mockImplementationOnce(async () => {
      view.emitWcEvent("did-navigate", {}, "https://fresh.example.com");
      view.emitWcEvent("did-finish-load");
    });
    await h.manager.navigate({ tabId: userTab.id, url: "https://fresh.example.com" });
    rejectStale(new Error("ERR_FAILED (-2) loading 'https://stale.example.com'"));
    await expect(stalePromise).resolves.toBeDefined();
    expect(h.uiEvents.filter((e) => e.kind === "navigation_error")).toHaveLength(0);

    // 2b. Genuine main-frame load failure in navigate() must NOT be swallowed by did-start-navigation on the same URL, and chrome-error:// must not clear lastLoadError
    const prevGetUrl = view.webContents.getURL;
    let fakeWcUrl = "https://fresh.example.com";
    view.webContents.getURL = () => fakeWcUrl;
    let clearedAtFailLoad = -1;
    loadUrlMock.mockImplementationOnce(async () => {
      view.emitWcEvent("did-start-navigation", { url: "https://missing-nav.invalid/", isInPlace: false, isMainFrame: true }, "https://missing-nav.invalid/", false, true);
      view.emitWcEvent("did-fail-load", {}, -105, "ERR_NAME_NOT_RESOLVED", "https://missing-nav.invalid/", true);
      clearedAtFailLoad = h.uiEvents.filter((e) => e.kind === "navigation_error_cleared").length;
      // Electron 45 commits the error page while getURL() stays on the failed URL and emits did-navigate(-1) + did-finish-load
      fakeWcUrl = "https://missing-nav.invalid/";
      view.emitWcEvent("did-navigate", {}, "https://missing-nav.invalid/", -1, "");
      view.emitWcEvent("did-finish-load");
      // Also guard chrome-error:// commits
      fakeWcUrl = "chrome-error://chromewebdata/";
      view.emitWcEvent("did-start-navigation", {}, "chrome-error://chromewebdata/", false, true);
      view.emitWcEvent("did-finish-load");
      throw Object.assign(
        new Error("ERR_NAME_NOT_RESOLVED (-105) loading 'https://missing-nav.invalid/'"),
        { errno: -105, code: "ERR_NAME_NOT_RESOLVED" },
      );
    });
    await expect(
      h.manager.navigate({ tabId: userTab.id, url: "https://missing-nav.invalid/" }),
    ).rejects.toThrow(/ERR_NAME_NOT_RESOLVED/);
    expect(h.uiEvents.filter((e) => e.kind === "navigation_error")).toHaveLength(1);
    expect(clearedAtFailLoad).toBeGreaterThanOrEqual(0);
    expect(h.uiEvents.filter((e) => e.kind === "navigation_error_cleared").length).toBe(
      clearedAtFailLoad,
    );
    view.webContents.getURL = prevGetUrl;
    // Clear that error before step 3 assertions
    h.uiEvents.length = 0;

    // 3. Subframe, ERR_ABORTED & stale URL did-fail-load are ignored; real main-frame failure emits navigation_error and clears on navigation/finish
    view.emitWcEvent("did-fail-load", {}, -105, "ERR_NAME_NOT_RESOLVED", "https://ads.example.com", false);
    view.emitWcEvent("did-fail-load", {}, -105, "ERR_NAME_NOT_RESOLVED", "https://stale-old.invalid/", true);
    expect(h.uiEvents.filter((e) => e.kind === "navigation_error")).toHaveLength(0);

    view.emitWcEvent("did-start-navigation", {}, "https://missing.invalid/", false, true);
    view.emitWcEvent("did-fail-load", {}, -105, "ERR_NAME_NOT_RESOLVED", "https://missing.invalid/", true);
    expect(h.uiEvents.filter((e) => e.kind === "navigation_error")).toHaveLength(1);
    expect(h.uiEvents.find((e) => e.kind === "navigation_error")?.payload).toMatchObject({
      tabId: userTab.id,
      code: -105,
      description: "ERR_NAME_NOT_RESOLVED",
    });

    const clearedBefore = h.uiEvents.filter((e) => e.kind === "navigation_error_cleared").length;
    view.emitWcEvent("did-start-navigation", {}, "https://ok.example.com", false, true);
    expect(h.uiEvents.filter((e) => e.kind === "navigation_error_cleared").length).toBeGreaterThan(clearedBefore);

    // Also clears on did-finish-load
    const clearedBeforeFinish = h.uiEvents.filter((e) => e.kind === "navigation_error_cleared").length;
    view.emitWcEvent("did-finish-load");
    expect(h.uiEvents.filter((e) => e.kind === "navigation_error_cleared").length).toBeGreaterThan(clearedBeforeFinish);

    // 4. createTab() with redirecting ERR_ABORTED URL still succeeds and emits popup_created
    const bridgeEvents: Array<Record<string, unknown>> = [];
    h.manager.onEvent((ev) => bridgeEvents.push(ev as unknown as Record<string, unknown>));
    loadUrlMock.mockImplementationOnce(async () => {
      throw Object.assign(new Error("ERR_ABORTED (-3) loading 'https://redirect.example.com'"), {
        errno: -3,
        code: "ERR_ABORTED",
      });
    });
    const createdPopupTab = await h.manager.createTab({
      spaceId: "space-user",
      spaceKind: "user",
      url: "https://redirect.example.com",
      readOnly: false,
    });
    expect(createdPopupTab.id).toBeTruthy();

    loadUrlMock.mockImplementationOnce(async () => {
      throw Object.assign(new Error("ERR_ABORTED (-3) loading 'https://fg.example.com'"), {
        errno: -3,
        code: "ERR_ABORTED",
      });
    });
    view.invokeWindowOpen({ url: "https://fg.example.com", disposition: "foreground-tab" });
    await new Promise((r) => setTimeout(r, 30));
    expect(
      bridgeEvents.some((e) => e.type === "popup_created" && e.openerTabId === userTab.id && e.activate === true),
    ).toBe(true);

    // 5. freezeForOverlay() still hides WebContentsView when capturePage() stalls past timeout
    (view.webContents.capturePage as ReturnType<typeof vi.fn>).mockImplementationOnce(
      () => new Promise(() => undefined),
    );
    const t0 = Date.now();
    const frozen = await h.manager.freezeForOverlay(99);
    const elapsed = Date.now() - t0;
    expect(frozen.ok).toBe(true);
    expect(view.isVisible()).toBe(false);
    expect(elapsed).toBeLessThan(2000);
  });

  it("handles hostOnly, __Host-/__Secure- prefixes, SameSite=None without secure, cookie cancellation/progress/warning cap, and reloads user tabs only", async () => {
    const h = createHarness();
    await h.manager.launch();
    const sess = h.sessions.get(h.manager.profileDir)!;
    const setSpy = sess.cookies.set as ReturnType<typeof vi.fn>;
    const progressCalls: Array<[number, number]> = [];

    const res = await h.manager.setCookies(
      [
        {
          name: "__Host-GAPS",
          value: "host-val",
          domain: "accounts.google.com",
          path: "/sub",
          hostOnly: true,
          secure: false,
          httpOnly: true,
          sameSite: "Lax",
        },
        {
          name: "__Secure-1PSID",
          value: "sec-val",
          domain: ".google.com",
          path: "/",
          hostOnly: false,
          secure: false,
          httpOnly: true,
          sameSite: "None",
        },
        {
          name: "local_sid",
          value: "local-val",
          domain: "127.0.0.1",
          path: "/",
          hostOnly: true,
          secure: false,
          httpOnly: true,
          sameSite: "None",
        },
        {
          name: "host_only_plain",
          value: "plain-val",
          domain: "portal.example.com",
          path: "/app",
          hostOnly: true,
          secure: true,
        },
        {
          name: "domain_cookie",
          value: "dom-val",
          domain: ".example.com",
          path: "/",
          hostOnly: false,
          secure: true,
        },
      ],
      {
        onProgress: (processed, total) => progressCalls.push([processed, total]),
      },
    );

    expect(res.imported).toBe(5);
    expect(res.skipped).toBe(0);
    expect(sess.cookies.flushStore).toHaveBeenCalled();
    expect(progressCalls.at(-1)).toEqual([5, 5]);

    const calls = setSpy.mock.calls.map((c) => c[0] as Record<string, unknown>);
    const hostGaps = calls.find((c) => c.name === "__Host-GAPS")!;
    expect(hostGaps.url).toBe("https://accounts.google.com/");
    expect(hostGaps.path).toBe("/");
    expect(hostGaps.secure).toBe(true);
    expect("domain" in hostGaps).toBe(false);

    const secPsid = calls.find((c) => c.name === "__Secure-1PSID")!;
    expect(secPsid.url).toBe("https://google.com/");
    expect(secPsid.secure).toBe(true);
    expect(secPsid.domain).toBe(".google.com");
    expect(secPsid.sameSite).toBe("no_restriction");

    const localSid = calls.find((c) => c.name === "local_sid")!;
    expect(localSid.url).toBe("http://127.0.0.1/");
    expect("domain" in localSid).toBe(false);
    expect("sameSite" in localSid).toBe(false);

    const hostOnlyPlain = calls.find((c) => c.name === "host_only_plain")!;
    expect("domain" in hostOnlyPlain).toBe(false);
    expect(hostOnlyPlain.url).toBe("https://portal.example.com/app");

    const domCookie = calls.find((c) => c.name === "domain_cookie")!;
    expect(domCookie.domain).toBe(".example.com");

    // Warning cap on repeated failures
    setSpy.mockRejectedValue(new Error("cookie boom"));
    const manyFail = await h.manager.setCookies(
      Array.from({ length: 12 }, (_, i) => ({ name: `f${i}`, value: "v", domain: ".fail.test", path: "/" })),
    );
    expect(manyFail.skipped).toBe(12);
    expect(manyFail.warnings.length).toBeLessThanOrEqual(6);
    setSpy.mockImplementation(async () => undefined);

    // AbortSignal stops importing remaining cookies
    const ac = new AbortController();
    ac.abort();
    const cancelled = await h.manager.setCookies(
      [{ name: "skip_me", value: "1", domain: ".x.test", path: "/" }],
      { signal: ac.signal },
    );
    expect(cancelled.imported).toBe(0);

    // reloadUserTabsAfterCookieImport reloads http(s) user tabs only, skipping about:blank and agent tabs
    await h.manager.createTab({ spaceId: "space-user", spaceKind: "user", url: "https://logged-in.example.com", readOnly: false });
    await h.manager.createTab({ spaceId: "space-user", spaceKind: "user", url: "about:blank", readOnly: false });
    await h.manager.createTab({ spaceId: "space-agent-1", spaceKind: "agent", url: "https://agent.example.com", readOnly: true });
    const reloaded = h.manager.reloadUserTabsAfterCookieImport();
    expect(reloaded).toBe(1);
    expect(h.views[0]!.webContents.reload).toHaveBeenCalledTimes(1);
    expect(h.views[1]!.webContents.reload).not.toHaveBeenCalled();
    expect(h.views[2]!.webContents.reload).not.toHaveBeenCalled();
  });

  it("returns idempotent unsubscribe from bindPreloadIpc, replaces prior bindings, and unbinds on stopAll", async () => {
    const h = createHarness();
    const ipc = new EventEmitter();

    const unsub1 = h.manager.bindPreloadIpc(ipc);
    expect(typeof unsub1).toBe("function");
    expect(ipc.listenerCount("gs:browser-vault:form-submitted")).toBe(1);
    expect(ipc.listenerCount("gs:browser-vault:field-focus")).toBe(1);

    // Calling unsubscribe removes both listeners and is idempotent
    unsub1();
    expect(ipc.listenerCount("gs:browser-vault:form-submitted")).toBe(0);
    expect(ipc.listenerCount("gs:browser-vault:field-focus")).toBe(0);
    unsub1();
    expect(ipc.listenerCount("gs:browser-vault:form-submitted")).toBe(0);
    expect(ipc.listenerCount("gs:browser-vault:field-focus")).toBe(0);

    // Rebinding replaces previous binding cleanly without leaking duplicate listeners
    h.manager.bindPreloadIpc(ipc);
    h.manager.bindPreloadIpc(ipc);
    expect(ipc.listenerCount("gs:browser-vault:form-submitted")).toBe(1);
    expect(ipc.listenerCount("gs:browser-vault:field-focus")).toBe(1);

    // stopAll automatically unbinds preload IPC listeners
    await h.manager.stopAll();
    expect(ipc.listenerCount("gs:browser-vault:form-submitted")).toBe(0);
    expect(ipc.listenerCount("gs:browser-vault:field-focus")).toBe(0);
  });
});
