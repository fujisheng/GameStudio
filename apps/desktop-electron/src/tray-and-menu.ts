import fs from "node:fs";
import path from "node:path";
import { Menu, Tray, nativeImage, type MenuItemConstructorOptions } from "electron";

export interface TrayAndMenuCallbacks {
  onOpenWindow: () => void;
  onReloadUi: () => void;
  onRestartServer: () => void;
  onQuitKeepServer: () => void;
  onQuitStopServer: () => void;
}

export function resolveWindowIconPath(opts: {
  resourceDir?: string | null;
  appDir: string;
  platform?: NodeJS.Platform;
}): string | null {
  const platform = opts.platform ?? process.platform;
  const candidates: string[] = [];
  if (platform === "win32") {
    if (opts.resourceDir) {
      candidates.push(path.join(opts.resourceDir, "icon.ico"));
    }
    candidates.push(
      path.join(opts.appDir, "assets", "icon.ico"),
      path.resolve(opts.appDir, "../desktop/src-tauri/icons/icon.ico"),
    );
  }
  if (opts.resourceDir) {
    candidates.push(path.join(opts.resourceDir, "icon.png"));
  }
  candidates.push(
    path.join(opts.appDir, "assets", "icon.png"),
    path.resolve(opts.appDir, "../desktop/src-tauri/icons/icon.png"),
  );
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export function resolveTrayIconPath(opts: {
  resourceDir?: string | null;
  appDir: string;
  platform?: NodeJS.Platform;
}): string | null {
  const platform = opts.platform ?? process.platform;
  const candidates: string[] = [];
  if (platform === "win32") {
    if (opts.resourceDir) {
      candidates.push(path.join(opts.resourceDir, "icon.ico"));
    }
    candidates.push(
      path.join(opts.appDir, "assets", "icon.ico"),
      path.resolve(opts.appDir, "../desktop/src-tauri/icons/icon.ico"),
    );
  }
  if (opts.resourceDir) {
    candidates.push(path.join(opts.resourceDir, "tray.png"));
    candidates.push(path.join(opts.resourceDir, "icon.png"));
  }
  candidates.push(
    path.join(opts.appDir, "assets", "tray.png"),
    path.join(opts.appDir, "assets", "icon.png"),
    path.resolve(opts.appDir, "../desktop/src-tauri/icons/32x32.png"),
    path.resolve(opts.appDir, "../desktop/src-tauri/icons/128x128.png"),
    path.resolve(opts.appDir, "../desktop/src-tauri/icons/icon.png"),
  );
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export function formatTrayBadgeTitle(count: number): string {
  return count > 0 ? ` ⚡${count}` : "";
}

export function installApplicationMenu(
  callbacks: TrayAndMenuCallbacks,
  platform: NodeJS.Platform = process.platform,
): void {
  if (platform === "win32") {
    // Suppress the native Windows "编辑 视图 窗口" menu bar so it never clashes with the fused titlebar.
    Menu.setApplicationMenu(null);
    return;
  }
  const isMac = platform === "darwin";
  const template: MenuItemConstructorOptions[] = [];

  if (isMac) {
    template.push({
      label: "GameStudio",
      submenu: [
        { role: "about", label: "关于 GameStudio" },
        { type: "separator" },
        {
          label: "刷新客户端界面（后台任务不中断）",
          accelerator: "CmdOrCtrl+R",
          click: callbacks.onReloadUi,
        },
        {
          label: "重启后台服务（安全续跑）",
          click: callbacks.onRestartServer,
        },
        { type: "separator" },
        { role: "hide", label: "隐藏 GameStudio" },
        { role: "hideOthers", label: "隐藏其他" },
        { role: "unhide", label: "全部显示" },
        { type: "separator" },
        {
          label: "退出桌面端（后台任务继续）",
          accelerator: "CmdOrCtrl+Q",
          click: callbacks.onQuitKeepServer,
        },
      ],
    });
  }

  template.push(
    {
      label: "编辑",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        ...(isMac
          ? ([
              { role: "pasteAndMatchStyle" },
              { role: "delete" },
              { role: "selectAll" },
            ] as MenuItemConstructorOptions[])
          : ([{ role: "delete" }, { type: "separator" }, { role: "selectAll" }] as MenuItemConstructorOptions[])),
      ],
    },
    {
      label: "视图",
      submenu: [
        {
          label: "刷新客户端界面",
          accelerator: "CmdOrCtrl+Shift+R",
          click: callbacks.onReloadUi,
        },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
        { role: "toggleDevTools" },
      ],
    },
    {
      label: "窗口",
      submenu: [
        { role: "minimize" },
        { role: "zoom" },
        ...(isMac
          ? ([{ type: "separator" }, { role: "front" }] as MenuItemConstructorOptions[])
          : ([{ role: "close" }] as MenuItemConstructorOptions[])),
      ],
    },
  );

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

export class TrayController {
  private tray: Tray | null = null;
  private readonly callbacks: TrayAndMenuCallbacks;

  constructor(callbacks: TrayAndMenuCallbacks) {
    this.callbacks = callbacks;
  }

  init(opts: { resourceDir?: string | null; appDir: string }): void {
    if (this.tray) return;
    const iconPath = resolveTrayIconPath(opts);
    let img = iconPath ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
    if (!img.isEmpty() && process.platform === "darwin") {
      img = img.resize({ width: 18, height: 18 });
    }
    this.tray = new Tray(img);
    this.tray.setToolTip("GameStudio 个人游戏创作台");
    const menu = Menu.buildFromTemplate([
      { label: "打开 GameStudio", click: this.callbacks.onOpenWindow },
      {
        label: "刷新客户端界面（后台任务不中断）",
        click: this.callbacks.onReloadUi,
      },
      {
        label: "重启后台服务（安全续跑）",
        click: this.callbacks.onRestartServer,
      },
      { type: "separator" },
      {
        label: "退出桌面端（后台任务继续）",
        click: this.callbacks.onQuitKeepServer,
      },
      {
        label: "退出并停止后台服务",
        click: this.callbacks.onQuitStopServer,
      },
    ]);
    this.tray.setContextMenu(menu);
    this.tray.on("click", () => {
      this.callbacks.onOpenWindow();
    });
  }

  setBadge(count: number): void {
    if (!this.tray) return;
    const safeCount = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
    if (process.platform === "darwin") {
      this.tray.setTitle(formatTrayBadgeTitle(safeCount));
    }
    this.tray.setToolTip(
      safeCount > 0
        ? `GameStudio 个人游戏创作台 (${safeCount} 项待处理)`
        : "GameStudio 个人游戏创作台",
    );
  }

  destroy(): void {
    if (this.tray) {
      this.tray.destroy();
      this.tray = null;
    }
  }
}
