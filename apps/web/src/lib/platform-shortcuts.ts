import { getDesktopPlatform, isDesktopRuntime } from "./runtime";

export interface PlatformShortcutEnv {
  desktopPlatform?: "win32" | "darwin" | "linux" | "none";
  navigatorPlatform?: string;
  userAgent?: string;
  userAgentDataPlatform?: string;
}

/**
 * 判断当前运行环境是否为 Apple 桌面/移动平台（用于显示 ⌘ / Ctrl 快捷键提示）。
 * 在 Electron / Tauri 下优先信任 desktopPlatform；非桌面端读取 navigator 提示。
 */
export function isApplePlatform(env?: PlatformShortcutEnv): boolean {
  if (env?.desktopPlatform && env.desktopPlatform !== "none") {
    return env.desktopPlatform === "darwin";
  }
  if (!env && isDesktopRuntime()) {
    const plat = getDesktopPlatform();
    if (plat !== "none") {
      return plat === "darwin";
    }
  }
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  const uaData = env?.userAgentDataPlatform ?? (nav as { userAgentData?: { platform?: string } } | undefined)?.userAgentData?.platform ?? "";
  const rawPlat = env?.navigatorPlatform ?? nav?.platform ?? "";
  const ua = env?.userAgent ?? nav?.userAgent ?? "";
  const hint = `${uaData} ${rawPlat} ${ua}`.toLowerCase();
  if (hint.includes("win") || hint.includes("linux") || hint.includes("android")) {
    return false;
  }
  if (hint.includes("mac") || hint.includes("darwin") || hint.includes("iphone") || hint.includes("ipad")) {
    return true;
  }
  return false;
}

export function formatModKey(key: string, options?: { isMac?: boolean }): string {
  const isMac = options?.isMac ?? isApplePlatform();
  if (key === "Enter") {
    return isMac ? "⌘↵" : "Ctrl+Enter";
  }
  return isMac ? `⌘${key}` : `Ctrl+${key}`;
}

export function formatSendShortcutLabel(options?: { isMac?: boolean }): string {
  const isMac = options?.isMac ?? isApplePlatform();
  return isMac ? "⌘ + Enter" : "Ctrl + Enter";
}

export function formatBackShortcut(options?: { isMac?: boolean }): string {
  const isMac = options?.isMac ?? isApplePlatform();
  return isMac ? "⌘[" : "Alt+←";
}

export function formatModShiftKey(key: string, options?: { isMac?: boolean }): string {
  const isMac = options?.isMac ?? isApplePlatform();
  const upper = key.length === 1 ? key.toUpperCase() : key;
  return isMac ? `⌘⇧${upper}` : `Ctrl+Shift+${upper}`;
}

export function formatBrowserShortcut(options?: { isMac?: boolean }): string {
  return formatModShiftKey("B", options);
}

export function formatRightDockShortcut(options?: { isMac?: boolean }): string {
  return formatModKey(".", options);
}

export function formatCol2ToggleShortcut(options?: { isMac?: boolean }): string {
  return formatModKey("B", options);
}

export function formatCol1ToggleShortcut(options?: { isMac?: boolean }): string {
  return formatModShiftKey("\\", options);
}

export function formatTraceShortcut(options?: { isMac?: boolean }): string {
  return formatModShiftKey("T", options);
}

export function formatNotificationsShortcut(options?: { isMac?: boolean }): string {
  return formatModShiftKey("N", options);
}

export function formatSettingsShortcut(options?: { isMac?: boolean }): string {
  return formatModKey(",", options);
}

export function matchesCol2ToggleShortcut(
  event: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "key" | "code">,
): boolean {
  return (
    (event.metaKey || event.ctrlKey) &&
    !event.shiftKey &&
    !event.altKey &&
    (event.key.toLowerCase() === "b" || event.code === "KeyB")
  );
}

export function matchesCol1ToggleShortcut(
  event: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "key" | "code">,
): boolean {
  return (
    (event.metaKey || event.ctrlKey) &&
    event.shiftKey &&
    !event.altKey &&
    (event.code === "Backslash" || event.key === "\\" || event.key === "|")
  );
}

export function matchesBrowserShortcut(
  event: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "key" | "code">,
): boolean {
  return (
    (event.metaKey || event.ctrlKey) &&
    event.shiftKey &&
    !event.altKey &&
    (event.key.toLowerCase() === "b" || event.code === "KeyB")
  );
}

export function matchesRightDockShortcut(
  event: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "key" | "code">,
): boolean {
  return (
    (event.metaKey || event.ctrlKey) &&
    !event.shiftKey &&
    !event.altKey &&
    (event.key === "." || event.code === "Period")
  );
}

export function matchesSettingsShortcut(
  event: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "key" | "code">,
): boolean {
  return (
    (event.metaKey || event.ctrlKey) &&
    !event.shiftKey &&
    !event.altKey &&
    (event.key === "," || event.code === "Comma")
  );
}
