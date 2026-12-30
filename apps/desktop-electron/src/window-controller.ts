import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BaseWindow,
  WebContentsView,
  app,
  nativeTheme,
  session,
  type BaseWindowConstructorOptions,
} from "electron";
import {
  IPC_EVENT_CHANNEL_PREFIX,
  WINDOWS_APP_USER_MODEL_ID,
  type DesktopEventName,
} from "./contracts.js";
import {
  desktopInstanceLockPath,
  normalizeWindowsVerbatimPath,
  resolveCurrentAppBundlePath,
} from "./paths.js";
import { resolveWindowIconPath } from "./tray-and-menu.js";
import type { UnityNativeSurfaceController } from "./unity-surface.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_APP_DIR = path.resolve(__dirname, "..");

export const WINDOWS_TITLEBAR_OVERLAY_HEIGHT = 47;

export function normalizeWindowsTitleBarOverlayHeight(
  height?: number | null,
): number {
  if (typeof height !== "number" || !Number.isFinite(height)) {
    return WINDOWS_TITLEBAR_OVERLAY_HEIGHT;
  }
  return Math.min(64, Math.max(24, Math.round(height)));
}

export function normalizeHexBackgroundColor(
  theme: string,
  bgHex?: string | null,
): string {
  const isDark = theme !== "light";
  const fallback = isDark ? "#141517" : "#f1f3f6";
  if (!bgHex) return fallback;
  const clean = bgHex.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return `#${clean.toLowerCase()}`;
  }
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    const expanded = clean
      .split("")
      .map((ch) => ch + ch)
      .join("");
    return `#${expanded.toLowerCase()}`;
  }
  return fallback;
}

export function computeWindowsTitleBarOverlay(
  theme: string,
  bgHex?: string | null,
  height: number = WINDOWS_TITLEBAR_OVERLAY_HEIGHT,
): { color: string; symbolColor: string; height: number } {
  const color = normalizeHexBackgroundColor(theme, bgHex);
  const r = Number.parseInt(color.slice(1, 3), 16);
  const g = Number.parseInt(color.slice(3, 5), 16);
  const b = Number.parseInt(color.slice(5, 7), 16);
  const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
  return {
    color,
    symbolColor: luminance < 140 ? "#eceef2" : "#171a1f",
    height,
  };
}

export function buildWindowsWindowAppDetails(opts: {
  execPath: string;
  iconPath?: string | null;
  isPackaged: boolean;
  productName?: string;
}): Electron.AppDetailsOptions {
  const productName = opts.productName || "GameStudio";
  const details: Electron.AppDetailsOptions = {
    appId: WINDOWS_APP_USER_MODEL_ID,
  };
  if (opts.isPackaged && /\.exe$/i.test(opts.execPath)) {
    details.appIconPath = opts.execPath;
    details.appIconIndex = 0;
    details.relaunchCommand = `"${opts.execPath}"`;
    details.relaunchDisplayName = productName;
  } else if (opts.iconPath) {
    details.appIconPath = opts.iconPath;
    details.appIconIndex = 0;
  }
  return details;
}

export function createMainWindowOptions(opts: {
  platform: NodeJS.Platform;
  iconPath?: string | null;
  initialTheme?: string;
  initialBgHex?: string | null;
}): BaseWindowConstructorOptions {
  const base: BaseWindowConstructorOptions = {
    width: 1320,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: "GameStudio",
    backgroundColor: "#141517",
    show: false,
  };
  if (opts.platform === "darwin") {
    return {
      ...base,
      titleBarStyle: "hiddenInset",
      trafficLightPosition: { x: 14, y: 10 },
    };
  }
  if (opts.platform === "win32") {
    return {
      ...base,
      backgroundColor: "#141517",
      titleBarStyle: "hidden",
      titleBarOverlay: computeWindowsTitleBarOverlay(
        opts.initialTheme ?? "dark",
        opts.initialBgHex ?? "#141517",
      ),
      autoHideMenuBar: true,
      ...(opts.iconPath ? { icon: opts.iconPath } : {}),
    };
  }
  return {
    ...base,
    ...(opts.iconPath ? { icon: opts.iconPath } : {}),
  };
}

export type NonMacShortcutAction =
  | "reload"
  | "toggle_devtools"
  | "toggle_fullscreen"
  | "zoom_in"
  | "zoom_out"
  | "reset_zoom"
  | null;

export function resolveNonMacWindowShortcutAction(input: {
  type?: string;
  key?: string;
  control?: boolean;
  shift?: boolean;
  alt?: boolean;
  meta?: boolean;
}): NonMacShortcutAction {
  if (input.type !== undefined && input.type !== "keyDown") {
    return null;
  }
  const key = String(input.key ?? "").toLowerCase();
  const ctrl = Boolean(input.control);
  const shift = Boolean(input.shift);
  const alt = Boolean(input.alt);
  const meta = Boolean(input.meta);

  if (key === "f5" && !ctrl && !alt && !meta) return "reload";
  if (key === "r" && ctrl && shift && !alt && !meta) return "reload";
  if (key === "f12" && !alt && !meta) return "toggle_devtools";
  if (key === "i" && ctrl && shift && !alt && !meta) return "toggle_devtools";
  if (key === "f11" && !ctrl && !alt && !meta) return "toggle_fullscreen";
  if (key === "0" && ctrl && !shift && !alt && !meta) return "reset_zoom";
  if ((key === "=" || key === "+") && ctrl && !alt && !meta) return "zoom_in";
  if (key === "-" && ctrl && !alt && !meta) return "zoom_out";
  return null;
}

export function shouldHideInsteadOfClose(isExiting: boolean): boolean {
  return !isExiting;
}

export interface WindowLifecycleHooks {
  onWindowHide?: () => void;
  onWindowShow?: () => void;
  onWindowMinimize?: () => void;
  onWindowRestore?: () => void;
  onWindowFocus?: () => void;
  onUiReloaded?: () => void;
}

export function buildCleanRelaunchEnv(
  sourceEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = { ...sourceEnv };
  delete clean.ELECTRON_RUN_AS_NODE;
  delete clean.NODE_OPTIONS;
  delete clean.GAMESTUDIO_WEB_DEV_URL;
  delete clean.ELECTRON_ENABLE_LOGGING;
  delete clean.NODE_INSPECT_RESUME_ON_START;
  return clean;
}

export class WindowController {
  private mainWindow: BaseWindow | null = null;
  private uiView: WebContentsView | null = null;
  private isExiting = false;
  private readonly unitySurface: UnityNativeSurfaceController;
  private readonly preloadPath: string;
  private readonly startHidden: boolean;
  private readonly resourceDir: string | null;
  private readonly appDir: string;
  private readonly platform: NodeJS.Platform;
  private lifecycleHooks: WindowLifecycleHooks = {};

  constructor(opts: {
    unitySurface: UnityNativeSurfaceController;
    preloadPath?: string;
    startHidden?: boolean;
    resourceDir?: string | null;
    appDir?: string;
    platform?: NodeJS.Platform;
  }) {
    this.unitySurface = opts.unitySurface;
    this.preloadPath = opts.preloadPath ?? path.join(__dirname, "preload.cjs");
    this.startHidden = Boolean(opts.startHidden);
    this.resourceDir = opts.resourceDir ?? null;
    this.appDir = opts.appDir ?? DEFAULT_APP_DIR;
    this.platform = opts.platform ?? process.platform;
  }

  setLifecycleHooks(hooks: WindowLifecycleHooks): void {
    this.lifecycleHooks = hooks;
  }

  getMainWindow(): BaseWindow | null {
    return this.mainWindow;
  }

  getUiView(): WebContentsView | null {
    return this.uiView;
  }

  getNativeWindowHandle(): Buffer | null {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return null;
    return this.mainWindow.getNativeWindowHandle();
  }

  setExiting(val: boolean): void {
    this.isExiting = val;
  }

  createMainWindow(initialUrl: string): BaseWindow {
    const iconPath = resolveWindowIconPath({
      resourceDir: this.resourceDir,
      appDir: this.appDir,
      platform: this.platform,
    });
    const win = new BaseWindow(
      createMainWindowOptions({
        platform: this.platform,
        iconPath,
      }),
    );
    if (this.platform === "win32") {
      try {
        win.setAppDetails?.(
          buildWindowsWindowAppDetails({
            execPath: process.execPath,
            iconPath,
            isPackaged: Boolean(app.isPackaged),
            productName: "GameStudio",
          }),
        );
      } catch {
        // ignore if unsupported
      }
      try {
        win.removeMenu?.();
      } catch {
        // ignore if unsupported
      }
      try {
        win.setMenuBarVisibility?.(false);
      } catch {
        // ignore if unsupported
      }
    }

    const uiView = new WebContentsView({
      webPreferences: {
        preload: this.preloadPath,
        backgroundThrottling: false,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    uiView.setBackgroundColor("#141517");
    win.contentView.addChildView(uiView);

    const syncBounds = () => {
      if (win.isDestroyed()) return;
      const [width, height] = win.getContentSize();
      uiView.setBounds({ x: 0, y: 0, width, height });
      this.unitySurface.syncOverlayWindow(win.getNativeWindowHandle());
    };
    syncBounds();

    win.on("resize", syncBounds);
    win.on("maximize", syncBounds);
    win.on("unmaximize", syncBounds);
    win.on("enter-full-screen", syncBounds);
    win.on("leave-full-screen", syncBounds);
    uiView.webContents.on("enter-html-full-screen", syncBounds);
    uiView.webContents.on("leave-html-full-screen", syncBounds);
    win.on("move", () => {
      if (!win.isDestroyed()) {
        this.unitySurface.syncOverlayWindow(win.getNativeWindowHandle());
      }
    });

    if (this.platform !== "darwin") {
      uiView.webContents.on("before-input-event", (event, input) => {
        const action = resolveNonMacWindowShortcutAction(input);
        if (!action) return;
        event.preventDefault();
        if (action === "reload") {
          try {
            this.reloadClientUi();
          } catch {
            // ignore
          }
        } else if (action === "toggle_devtools") {
          if (!uiView.webContents.isDestroyed()) {
            uiView.webContents.toggleDevTools();
          }
        } else if (action === "toggle_fullscreen") {
          if (!win.isDestroyed()) {
            win.setFullScreen(!win.isFullScreen());
          }
        } else if (action === "reset_zoom") {
          if (!uiView.webContents.isDestroyed()) {
            uiView.webContents.setZoomLevel(0);
          }
        } else if (action === "zoom_in") {
          if (!uiView.webContents.isDestroyed()) {
            uiView.webContents.setZoomLevel(
              Math.min(5, uiView.webContents.getZoomLevel() + 0.5),
            );
          }
        } else if (action === "zoom_out") {
          if (!uiView.webContents.isDestroyed()) {
            uiView.webContents.setZoomLevel(
              Math.max(-3, uiView.webContents.getZoomLevel() - 0.5),
            );
          }
        }
      });
    }

    if (this.platform !== "darwin") {
      win.on("minimize", () => {
        this.unitySurface.detach();
        this.lifecycleHooks.onWindowMinimize?.();
      });
    } else {
      win.on("minimize", () => {
        this.lifecycleHooks.onWindowMinimize?.();
      });
    }

    win.on("restore", () => {
      this.lifecycleHooks.onWindowRestore?.();
    });

    win.on("hide", () => {
      this.lifecycleHooks.onWindowHide?.();
    });

    win.on("show", () => {
      this.lifecycleHooks.onWindowShow?.();
    });

    win.on("focus", () => {
      this.lifecycleHooks.onWindowFocus?.();
    });

    win.on("close", (ev) => {
      this.unitySurface.detach();
      if (shouldHideInsteadOfClose(this.isExiting)) {
        ev.preventDefault();
        win.hide();
      }
    });

    win.on("closed", () => {
      this.unitySurface.detach();
      this.mainWindow = null;
      this.uiView = null;
    });

    uiView.webContents.once("did-finish-load", () => {
      if (!this.startHidden && !win.isDestroyed()) {
        win.show();
      }
    });

    uiView.webContents.on("did-finish-load", () => {
      this.lifecycleHooks.onUiReloaded?.();
    });

    this.mainWindow = win;
    this.uiView = uiView;
    void uiView.webContents.loadURL(initialUrl);
    return win;
  }

  focus(): void {
    const win = this.mainWindow;
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  hide(): void {
    const win = this.mainWindow;
    if (!win || win.isDestroyed()) return;
    this.unitySurface.detach();
    win.hide();
  }

  reloadClientUi(): void {
    const wc = this.uiView?.webContents;
    if (!wc || wc.isDestroyed()) {
      throw new Error("未找到主窗口");
    }
    wc.reload();
  }

  setWindowAppearance(
    theme: string,
    bgHex?: string | null,
    titleBarBgHex?: string | null,
    titleBarHeight?: number | null,
  ): void {
    const isDark = theme !== "light";
    nativeTheme.themeSource = isDark ? "dark" : "light";
    const bg = normalizeHexBackgroundColor(theme, bgHex);
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.setBackgroundColor(bg);
      if (
        this.platform === "win32" &&
        typeof this.mainWindow.setTitleBarOverlay === "function"
      ) {
        const overlayBg = titleBarBgHex
          ? normalizeHexBackgroundColor(theme, titleBarBgHex)
          : bg;
        const overlayHeight = normalizeWindowsTitleBarOverlayHeight(titleBarHeight);
        this.mainWindow.setTitleBarOverlay(
          computeWindowsTitleBarOverlay(theme, overlayBg, overlayHeight),
        );
      }
    }
    if (this.uiView && !this.uiView.webContents.isDestroyed()) {
      this.uiView.setBackgroundColor(bg);
    }
  }

  emitEvent(eventName: DesktopEventName, payload: unknown): void {
    const wc = this.uiView?.webContents;
    if (!wc || wc.isDestroyed()) return;
    wc.send(`${IPC_EVENT_CHANNEL_PREFIX}${eventName}`, payload);
  }

  async flushCookies(): Promise<void> {
    try {
      await session.defaultSession.cookies.flushStore();
    } catch {
      // ignore flush errors during shutdown
    }
  }

  async relaunchInPlace(opts: {
    dataDir: string;
    releaseInstanceLock: () => Promise<void>;
  }): Promise<void> {
    this.isExiting = true;
    await opts.releaseInstanceLock();
    this.unitySurface.detach();
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.hide();
    }
    await this.flushCookies();

    const currentPid = process.pid;
    const bundlePath = resolveCurrentAppBundlePath(process.execPath);

    if (process.platform === "darwin" && bundlePath && bundlePath.endsWith(".app")) {
      const child = spawn(
        "/bin/sh",
        [
          "-c",
          'pid="$1"; bundle="$2"; i=0; while kill -0 "$pid" 2>/dev/null && [ "$i" -lt 100 ]; do sleep 0.1; i=$((i+1)); done; open -n "$bundle" --args --replace-existing',
          "_",
          String(currentPid),
          bundlePath,
        ],
        {
          detached: true,
          stdio: "ignore",
          env: buildCleanRelaunchEnv(process.env),
        },
      );
      child.unref();
      app.exit(0);
      return;
    }

    if (process.platform === "win32" && bundlePath && app.isPackaged) {
      const exePath = normalizeWindowsVerbatimPath(process.execPath).replace(/'/g, "''");
      const lockPath = normalizeWindowsVerbatimPath(desktopInstanceLockPath(opts.dataDir)).replace(
        /'/g,
        "''",
      );
      const script = [
        `$oldPid=${currentPid}; $exe='${exePath}'; $lock='${lockPath}';`,
        `for ($i=0; $i -lt 80; $i++) { if (-not (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) { break }; Start-Sleep -Milliseconds 100 };`,
        `Start-Sleep -Milliseconds 900;`,
        `if (Test-Path $lock) { try { $j = Get-Content $lock -Raw | ConvertFrom-Json; if ($j.pid -and $j.pid -ne $oldPid -and (Get-Process -Id ([int]$j.pid) -ErrorAction SilentlyContinue)) { exit 0 } } catch {} };`,
        `Start-Process -FilePath $exe -ArgumentList '--replace-existing'`,
      ].join(" ");
      const child = spawn(
        "powershell",
        ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script],
        {
          detached: true,
          windowsHide: true,
          stdio: "ignore",
        },
      );
      child.unref();
      app.exit(0);
      return;
    }

    const args = process.argv
      .slice(1)
      .filter((a) => a !== "--replace-existing");
    args.push("--replace-existing");
    app.relaunch({ args });
    app.exit(0);
  }
}
