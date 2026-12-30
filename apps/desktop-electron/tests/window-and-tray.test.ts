import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BaseWindow, Menu, WebContentsView, app } from "./helpers/electron-mock.js";
import {
  WINDOWS_TITLEBAR_OVERLAY_HEIGHT,
  WindowController,
  buildWindowsWindowAppDetails,
  computeWindowsTitleBarOverlay,
  createMainWindowOptions,
  resolveNonMacWindowShortcutAction,
} from "../src/window-controller.js";
import {
  installApplicationMenu,
  resolveTrayIconPath,
  resolveWindowIconPath,
} from "../src/tray-and-menu.js";

const TEMP_BASE =
  process.env.TMPDIR?.trim() ||
  (fs.existsSync("/Volumes/FData/MacStorage/Temporary/gamestudio")
    ? "/Volumes/FData/MacStorage/Temporary/gamestudio"
    : os.tmpdir());
const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  fs.mkdirSync(TEMP_BASE, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TEMP_BASE, prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  }
});

describe("Windows integrated titlebar & overlay helpers", () => {
  it("computes theme-matched titleBarOverlay colors with accessible contrast", () => {
    expect(computeWindowsTitleBarOverlay("dark", "#181818")).toEqual({
      color: "#181818",
      symbolColor: "#eceef2",
      height: WINDOWS_TITLEBAR_OVERLAY_HEIGHT,
    });
    expect(WINDOWS_TITLEBAR_OVERLAY_HEIGHT).toBe(47);

    expect(computeWindowsTitleBarOverlay("light", "#ffffff")).toEqual({
      color: "#ffffff",
      symbolColor: "#171a1f",
      height: 47,
    });

    // Bright custom bg under dark mode flips symbol color dark for contrast
    expect(computeWindowsTitleBarOverlay("dark", "#f5f5f5").symbolColor).toBe("#171a1f");
    // Dark custom bg under light mode flips symbol color light for contrast
    expect(computeWindowsTitleBarOverlay("light", "#111827").symbolColor).toBe("#eceef2");
  });

  it("builds platform-specific BaseWindow options without regressing macOS hiddenInset", () => {
    const macOpts = createMainWindowOptions({ platform: "darwin", iconPath: "C:\\icon.png" });
    expect(macOpts.backgroundColor).toBe("#141517");
    expect(macOpts.titleBarStyle).toBe("hiddenInset");
    expect(macOpts.trafficLightPosition).toEqual({ x: 14, y: 10 });
    expect(macOpts.titleBarOverlay).toBeUndefined();
    expect(macOpts.autoHideMenuBar).toBeUndefined();

    const winOpts = createMainWindowOptions({ platform: "win32", iconPath: "C:\\icon.ico" });
    expect(winOpts.backgroundColor).toBe("#141517");
    expect(winOpts.titleBarStyle).toBe("hidden");
    expect(winOpts.titleBarOverlay).toEqual({
      color: "#141517",
      symbolColor: "#eceef2",
      height: 47,
    });
    expect(winOpts.autoHideMenuBar).toBe(true);
    expect(winOpts.icon).toBe("C:\\icon.ico");
    expect(winOpts.trafficLightPosition).toBeUndefined();

    const linuxOpts = createMainWindowOptions({ platform: "linux", iconPath: "/opt/icon.png" });
    expect(linuxOpts.titleBarStyle).toBeUndefined();
    expect(linuxOpts.titleBarOverlay).toBeUndefined();
    expect(linuxOpts.icon).toBe("/opt/icon.png");
  });

  it("syncs setTitleBarOverlay on win32 and skips it on darwin during setWindowAppearance", () => {
    const fakeUnity = { syncOverlayWindow: vi.fn(), detach: vi.fn() } as never;

    const winCtrl = new WindowController({ unitySurface: fakeUnity, platform: "win32" });
    const winMock = {
      isDestroyed: () => false,
      setBackgroundColor: vi.fn(),
      setTitleBarOverlay: vi.fn(),
    };
    const uiMock = {
      webContents: { isDestroyed: () => false },
      setBackgroundColor: vi.fn(),
    };
    (winCtrl as unknown as { mainWindow: unknown; uiView: unknown }).mainWindow = winMock;
    (winCtrl as unknown as { mainWindow: unknown; uiView: unknown }).uiView = uiMock;

    winCtrl.setWindowAppearance("dark", "#141517", "#0f0f11");
    expect(winMock.setBackgroundColor).toHaveBeenCalledWith("#141517");
    expect(uiMock.setBackgroundColor).toHaveBeenCalledWith("#141517");
    expect(winMock.setTitleBarOverlay).toHaveBeenCalledWith({
      color: "#0f0f11",
      symbolColor: "#eceef2",
      height: 47,
    });

    winCtrl.setWindowAppearance("light", "#efeff0", "#fcfcfc");
    expect(winMock.setBackgroundColor).toHaveBeenCalledWith("#efeff0");
    expect(uiMock.setBackgroundColor).toHaveBeenCalledWith("#efeff0");
    expect(winMock.setTitleBarOverlay).toHaveBeenCalledWith({
      color: "#fcfcfc",
      symbolColor: "#171a1f",
      height: 47,
    });

    winCtrl.setWindowAppearance("light", "#f1f3f6");
    expect(winMock.setBackgroundColor).toHaveBeenCalledWith("#f1f3f6");
    expect(uiMock.setBackgroundColor).toHaveBeenCalledWith("#f1f3f6");
    expect(winMock.setTitleBarOverlay).toHaveBeenCalledWith({
      color: "#f1f3f6",
      symbolColor: "#171a1f",
      height: 47,
    });

    // Supports optional clamped titleBarHeight override
    winCtrl.setWindowAppearance("dark", "#141517", "#18191c", 40);
    expect(winMock.setTitleBarOverlay).toHaveBeenCalledWith({
      color: "#18191c",
      symbolColor: "#eceef2",
      height: 40,
    });
    winCtrl.setWindowAppearance("dark", "#141517", "#18191c", 10);
    expect(winMock.setTitleBarOverlay).toHaveBeenCalledWith({
      color: "#18191c",
      symbolColor: "#eceef2",
      height: 24,
    });
    winCtrl.setWindowAppearance("dark", "#141517", "#18191c", 120);
    expect(winMock.setTitleBarOverlay).toHaveBeenCalledWith({
      color: "#18191c",
      symbolColor: "#eceef2",
      height: 64,
    });

    const macCtrl = new WindowController({ unitySurface: fakeUnity, platform: "darwin" });
    const macWinMock = {
      isDestroyed: () => false,
      setBackgroundColor: vi.fn(),
      setTitleBarOverlay: vi.fn(),
    };
    (macCtrl as unknown as { mainWindow: unknown; uiView: unknown }).mainWindow = macWinMock;
    (macCtrl as unknown as { mainWindow: unknown; uiView: unknown }).uiView = uiMock;
    macCtrl.setWindowAppearance("dark", "#141517", "#18191c");
    expect(macWinMock.setTitleBarOverlay).not.toHaveBeenCalled();
  });

  it("registers maximize and unmaximize listeners to resync WebContentsView and Unity overlay bounds", () => {
    const fakeWinProto = BaseWindow.prototype as Record<string, unknown>;
    const origIsDestroyed = fakeWinProto.isDestroyed;
    const origGetContentSize = fakeWinProto.getContentSize;
    const origGetNativeHandle = fakeWinProto.getNativeWindowHandle;
    const origOn = fakeWinProto.on;
    const origContentView = fakeWinProto.contentView;
    const origSetAppDetails = fakeWinProto.setAppDetails;
    const origRemoveMenu = fakeWinProto.removeMenu;
    const origSetMenuBarVisibility = fakeWinProto.setMenuBarVisibility;

    const fakeViewProto = WebContentsView.prototype as Record<string, unknown>;
    const origSetBg = fakeViewProto.setBackgroundColor;
    const origSetBounds = fakeViewProto.setBounds;
    const origWebContents = fakeViewProto.webContents;

    const handlers = new Map<string, Array<() => void>>();
    let currentSize: [number, number] = [1320, 860];
    const setBoundsSpy = vi.fn();
    const syncOverlaySpy = vi.fn();

    fakeWinProto.isDestroyed = () => false;
    fakeWinProto.getContentSize = () => currentSize;
    fakeWinProto.getNativeWindowHandle = () => Buffer.alloc(8);
    fakeWinProto.on = (ev: string, cb: () => void) => {
      const list = handlers.get(ev) ?? [];
      list.push(cb);
      handlers.set(ev, list);
    };
    fakeWinProto.contentView = { addChildView: () => {} };
    fakeWinProto.setAppDetails = () => {};
    fakeWinProto.removeMenu = () => {};
    fakeWinProto.setMenuBarVisibility = () => {};
    fakeViewProto.setBackgroundColor = () => {};
    fakeViewProto.setBounds = setBoundsSpy;
    fakeViewProto.webContents = {
      on: () => {},
      once: () => {},
      loadURL: async () => {},
      isDestroyed: () => false,
    };

    try {
      const fakeUnity = { syncOverlayWindow: syncOverlaySpy, detach: vi.fn() } as never;
      const winCtrl = new WindowController({ unitySurface: fakeUnity, platform: "win32" });
      winCtrl.createMainWindow("gamestudio://localhost/");

      expect(handlers.has("maximize")).toBe(true);
      expect(handlers.has("unmaximize")).toBe(true);

      setBoundsSpy.mockClear();
      syncOverlaySpy.mockClear();
      currentSize = [1920, 1080];
      for (const cb of handlers.get("maximize") ?? []) cb();
      expect(setBoundsSpy).toHaveBeenCalledWith({ x: 0, y: 0, width: 1920, height: 1080 });
      expect(syncOverlaySpy).toHaveBeenCalledTimes(1);

      setBoundsSpy.mockClear();
      syncOverlaySpy.mockClear();
      currentSize = [1320, 860];
      for (const cb of handlers.get("unmaximize") ?? []) cb();
      expect(setBoundsSpy).toHaveBeenCalledWith({ x: 0, y: 0, width: 1320, height: 860 });
      expect(syncOverlaySpy).toHaveBeenCalledTimes(1);
    } finally {
      fakeWinProto.isDestroyed = origIsDestroyed;
      fakeWinProto.getContentSize = origGetContentSize;
      fakeWinProto.getNativeWindowHandle = origGetNativeHandle;
      fakeWinProto.on = origOn;
      fakeWinProto.contentView = origContentView;
      fakeWinProto.setAppDetails = origSetAppDetails;
      fakeWinProto.removeMenu = origRemoveMenu;
      fakeWinProto.setMenuBarVisibility = origSetMenuBarVisibility;
      fakeViewProto.setBackgroundColor = origSetBg;
      fakeViewProto.setBounds = origSetBounds;
      fakeViewProto.webContents = origWebContents;
    }
  });

  it("maps non-mac keyboard shortcuts when native menu bar is suppressed", () => {
    expect(resolveNonMacWindowShortcutAction({ type: "keyDown", key: "F5" })).toBe("reload");
    expect(
      resolveNonMacWindowShortcutAction({ type: "keyDown", key: "R", control: true, shift: true }),
    ).toBe("reload");
    expect(resolveNonMacWindowShortcutAction({ type: "keyDown", key: "F12" })).toBe(
      "toggle_devtools",
    );
    expect(
      resolveNonMacWindowShortcutAction({ type: "keyDown", key: "I", control: true, shift: true }),
    ).toBe("toggle_devtools");
    expect(resolveNonMacWindowShortcutAction({ type: "keyDown", key: "F11" })).toBe(
      "toggle_fullscreen",
    );
    expect(
      resolveNonMacWindowShortcutAction({ type: "keyDown", key: "0", control: true }),
    ).toBe("reset_zoom");
    expect(
      resolveNonMacWindowShortcutAction({ type: "keyDown", key: "=", control: true }),
    ).toBe("zoom_in");
    expect(
      resolveNonMacWindowShortcutAction({ type: "keyDown", key: "+", control: true, shift: true }),
    ).toBe("zoom_in");
    expect(
      resolveNonMacWindowShortcutAction({ type: "keyDown", key: "-", control: true }),
    ).toBe("zoom_out");
    expect(
      resolveNonMacWindowShortcutAction({ type: "keyDown", key: "c", control: true }),
    ).toBeNull();
    expect(resolveNonMacWindowShortcutAction({ type: "keyUp", key: "F5" })).toBeNull();
  });
});

describe("Application menu suppression & icon resolution", () => {
  beforeEach(() => {
    vi.spyOn(Menu, "setApplicationMenu").mockImplementation(() => {});
    vi.spyOn(Menu, "buildFromTemplate").mockImplementation(() => ({ popup: () => {} }));
  });

  it("removes native application menu bar on win32 and keeps full menu on darwin", () => {
    const callbacks = {
      onOpenWindow: vi.fn(),
      onReloadUi: vi.fn(),
      onRestartServer: vi.fn(),
      onQuitKeepServer: vi.fn(),
      onQuitStopServer: vi.fn(),
    };

    installApplicationMenu(callbacks, "win32");
    expect(Menu.buildFromTemplate).not.toHaveBeenCalled();
    expect(Menu.setApplicationMenu).toHaveBeenCalledWith(null);

    vi.mocked(Menu.setApplicationMenu).mockClear();
    installApplicationMenu(callbacks, "darwin");
    expect(Menu.buildFromTemplate).toHaveBeenCalledTimes(1);
    const tpl = vi.mocked(Menu.buildFromTemplate).mock.calls[0]?.[0] as Array<{ label?: string }>;
    expect(tpl.map((item) => item.label)).toEqual(["GameStudio", "编辑", "视图", "窗口"]);
    expect(Menu.setApplicationMenu).toHaveBeenCalledTimes(1);
  });

  it("prefers multi-size icon.ico on win32 and png icons on darwin", () => {
    const root = createTempDir("gs-icon-res-");
    const appDir = path.join(root, "app");
    const resDir = path.join(root, "resources");
    fs.mkdirSync(path.join(appDir, "assets"), { recursive: true });
    fs.mkdirSync(resDir, { recursive: true });
    fs.writeFileSync(path.join(appDir, "assets", "icon.ico"), "app-ico");
    fs.writeFileSync(path.join(appDir, "assets", "icon.png"), "app-png");
    fs.writeFileSync(path.join(appDir, "assets", "tray.png"), "app-tray");
    fs.writeFileSync(path.join(resDir, "icon.ico"), "res-ico");
    fs.writeFileSync(path.join(resDir, "icon.png"), "res-png");
    fs.writeFileSync(path.join(resDir, "tray.png"), "res-tray");

    expect(resolveWindowIconPath({ resourceDir: resDir, appDir, platform: "win32" })).toBe(
      path.join(resDir, "icon.ico"),
    );
    expect(resolveWindowIconPath({ resourceDir: null, appDir, platform: "win32" })).toBe(
      path.join(appDir, "assets", "icon.ico"),
    );
    expect(resolveTrayIconPath({ resourceDir: resDir, appDir, platform: "win32" })).toBe(
      path.join(resDir, "icon.ico"),
    );

    expect(resolveWindowIconPath({ resourceDir: resDir, appDir, platform: "darwin" })).toBe(
      path.join(resDir, "icon.png"),
    );
    expect(resolveTrayIconPath({ resourceDir: resDir, appDir, platform: "darwin" })).toBe(
      path.join(resDir, "tray.png"),
    );
  });

  it("sets Windows AppUserModelId inside main.ts gated on win32", () => {
    const mainSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, "../src/main.ts"),
      "utf8",
    );
    expect(mainSrc).toContain("WINDOWS_APP_USER_MODEL_ID");
    expect(mainSrc).toMatch(/process\.platform === "win32"[\s\S]*app\.setAppUserModelId\(WINDOWS_APP_USER_MODEL_ID\)/);
  });

  it("builds Windows AppDetailsOptions and calls win.setAppDetails only on win32", () => {
    expect(
      buildWindowsWindowAppDetails({
        execPath: "C:\\Users\\dev\\AppData\\Local\\Programs\\GameStudio\\GameStudio.exe",
        iconPath: "C:\\Users\\dev\\AppData\\Local\\Programs\\GameStudio\\resources\\icon.ico",
        isPackaged: true,
        productName: "GameStudio",
      }),
    ).toEqual({
      appId: "com.gamestudio.workbench",
      appIconPath: "C:\\Users\\dev\\AppData\\Local\\Programs\\GameStudio\\GameStudio.exe",
      appIconIndex: 0,
      relaunchCommand: '"C:\\Users\\dev\\AppData\\Local\\Programs\\GameStudio\\GameStudio.exe"',
      relaunchDisplayName: "GameStudio",
    });

    expect(
      buildWindowsWindowAppDetails({
        execPath: "/opt/node/electron",
        iconPath: "/repo/apps/desktop-electron/assets/icon.ico",
        isPackaged: false,
        productName: "GameStudio",
      }),
    ).toEqual({
      appId: "com.gamestudio.workbench",
      appIconPath: "/repo/apps/desktop-electron/assets/icon.ico",
      appIconIndex: 0,
    });

    const setAppDetailsSpy = vi.fn();
    const fakeWinProto = BaseWindow.prototype as Record<string, unknown>;
    const origIsDestroyed = fakeWinProto.isDestroyed;
    const origGetContentSize = fakeWinProto.getContentSize;
    const origGetNativeHandle = fakeWinProto.getNativeWindowHandle;
    const origOn = fakeWinProto.on;
    const origContentView = fakeWinProto.contentView;
    const origSetAppDetails = fakeWinProto.setAppDetails;
    const origRemoveMenu = fakeWinProto.removeMenu;
    const origSetMenuBarVisibility = fakeWinProto.setMenuBarVisibility;
    const origIsPackaged = app.isPackaged;

    const fakeViewProto = WebContentsView.prototype as Record<string, unknown>;
    const origSetBg = fakeViewProto.setBackgroundColor;
    const origSetBounds = fakeViewProto.setBounds;
    const origWebContents = fakeViewProto.webContents;

    fakeWinProto.isDestroyed = () => false;
    fakeWinProto.getContentSize = () => [1320, 860];
    fakeWinProto.getNativeWindowHandle = () => Buffer.alloc(8);
    fakeWinProto.on = () => {};
    fakeWinProto.contentView = { addChildView: () => {} };
    fakeWinProto.setAppDetails = setAppDetailsSpy;
    fakeWinProto.removeMenu = () => {};
    fakeWinProto.setMenuBarVisibility = () => {};
    fakeViewProto.setBackgroundColor = () => {};
    fakeViewProto.setBounds = () => {};
    fakeViewProto.webContents = {
      on: () => {},
      once: () => {},
      loadURL: async () => {},
      isDestroyed: () => false,
    };

    try {
      const fakeUnity = { syncOverlayWindow: vi.fn(), detach: vi.fn() } as never;
      app.isPackaged = false;
      const winCtrl = new WindowController({ unitySurface: fakeUnity, platform: "win32" });
      winCtrl.createMainWindow("gamestudio://localhost/");
      expect(setAppDetailsSpy).toHaveBeenCalledTimes(1);
      expect(setAppDetailsSpy.mock.calls[0]?.[0]).toMatchObject({
        appId: "com.gamestudio.workbench",
        appIconIndex: 0,
      });

      setAppDetailsSpy.mockClear();
      const macCtrl = new WindowController({ unitySurface: fakeUnity, platform: "darwin" });
      macCtrl.createMainWindow("gamestudio://localhost/");
      expect(setAppDetailsSpy).not.toHaveBeenCalled();
    } finally {
      app.isPackaged = origIsPackaged;
      fakeWinProto.isDestroyed = origIsDestroyed;
      fakeWinProto.getContentSize = origGetContentSize;
      fakeWinProto.getNativeWindowHandle = origGetNativeHandle;
      fakeWinProto.on = origOn;
      fakeWinProto.contentView = origContentView;
      fakeWinProto.setAppDetails = origSetAppDetails;
      fakeWinProto.removeMenu = origRemoveMenu;
      fakeWinProto.setMenuBarVisibility = origSetMenuBarVisibility;
      fakeViewProto.setBackgroundColor = origSetBg;
      fakeViewProto.setBounds = origSetBounds;
      fakeViewProto.webContents = origWebContents;
    }
  });
});
