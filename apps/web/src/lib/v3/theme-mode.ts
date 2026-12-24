import { useCallback, useSyncExternalStore } from "react";
import {
  STUDIO_LAST_DARK_THEME_KEY,
  STUDIO_LAST_LIGHT_THEME_KEY,
  STUDIO_THEME_ID_KEY,
} from "../theme-tokens";
import {
  DEFAULT_DARK_THEME_ID,
  DEFAULT_LIGHT_THEME_ID,
  getStudioTheme,
  isStudioThemeId,
  type StudioThemeId,
} from "../themes";

/**
 * UI v3 外观「主题模式」：浅色 / 深色 / 跟随系统（P5-A）。
 *
 * - `light` / `dark`：固定模式（沿用 store 内的 lastDark / lastLight 主题）。
 * - `system`：跟随 `prefers-color-scheme`，系统切换时自动在 lastDark / lastLight 间切换。
 *
 * 不改动 store：偏好单独持久化在 `gamestudio_v3_theme_mode`，由 {@link SystemThemeSync}
 * （挂载在常驻组件中）监听系统配色并调用 store 的 `toggleTheme()`；启动前由
 * {@link applySystemThemeModeBeforeBoot} 预写主题 ID，避免首屏闪烁。
 */
export type ThemeModePreference = "light" | "dark" | "system";
export type SystemColorScheme = "light" | "dark";

export const THEME_MODE_KEY = "gamestudio_v3_theme_mode";
export const THEME_MODE_EVENT = "gamestudio:v3-theme-mode";
export const PREFERS_DARK_QUERY = "(prefers-color-scheme: dark)";

const VALID_MODES: ReadonlySet<string> = new Set(["light", "dark", "system"]);

type ReadableStorage = Pick<Storage, "getItem">;
type WritableStorage = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function normalizeThemeModePreference(raw: unknown): ThemeModePreference | null {
  return typeof raw === "string" && VALID_MODES.has(raw.trim())
    ? (raw.trim() as ThemeModePreference)
    : null;
}

/** 读取已保存的主题模式；未设置时返回 null（调用方以当前主题明暗作为固定模式）。 */
export function readThemeModePreference(
  storage?: ReadableStorage | null,
): ThemeModePreference | null {
  const s = storage ?? defaultStorage();
  if (!s) return null;
  try {
    return normalizeThemeModePreference(s.getItem(THEME_MODE_KEY));
  } catch {
    return null;
  }
}

export function writeThemeModePreference(
  mode: ThemeModePreference,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  const s = storage ?? defaultStorage();
  if (s) {
    try {
      s.setItem(THEME_MODE_KEY, mode);
    } catch {
      // ignore storage errors
    }
  }
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent(THEME_MODE_EVENT, { detail: mode }));
    } catch {
      // ignore (very old runtimes)
    }
  }
}

export function getSystemColorScheme(
  matchMediaImpl: ((query: string) => { matches: boolean }) | null = typeof window !==
    "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia.bind(window)
    : null,
): SystemColorScheme {
  if (!matchMediaImpl) return "dark";
  try {
    return matchMediaImpl(PREFERS_DARK_QUERY).matches ? "dark" : "light";
  } catch {
    return "dark";
  }
}

export function subscribeSystemColorScheme(
  listener: (scheme: SystemColorScheme) => void,
): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  let mql: MediaQueryList;
  try {
    mql = window.matchMedia(PREFERS_DARK_QUERY);
  } catch {
    return () => {};
  }
  const handler = (event: MediaQueryListEvent | { matches: boolean }) => {
    listener(event.matches ? "dark" : "light");
  };
  if (typeof mql.addEventListener === "function") {
    mql.addEventListener("change", handler);
    return () => mql.removeEventListener("change", handler);
  }
  if (typeof mql.addListener === "function") {
    mql.addListener(handler);
    return () => mql.removeListener(handler);
  }
  return () => {};
}

/** 纯函数：在 `system` 模式下当前明暗与系统配色不一致时需要切换。 */
export function shouldToggleForSystemScheme(input: {
  preference: ThemeModePreference | null;
  currentMode: SystemColorScheme;
  systemScheme: SystemColorScheme;
}): boolean {
  return input.preference === "system" && input.currentMode !== input.systemScheme;
}

/** 纯函数：解析界面上应高亮的模式分段。 */
export function resolveActiveThemeMode(
  preference: ThemeModePreference | null,
  currentMode: SystemColorScheme,
): ThemeModePreference {
  return preference === "system" ? "system" : currentMode;
}

/**
 * 启动前（React 挂载前）在 `system` 模式下把 `gamestudio_studio_theme_id` 预写成
 * 与系统配色一致的 lastDark / lastLight 主题，避免首屏先渲染错误明暗再切换。
 * 返回最终写入的主题 ID（未处理时返回 null）。
 */
export function applySystemThemeModeBeforeBoot(
  storage: WritableStorage | null = defaultStorage(),
  scheme: SystemColorScheme = getSystemColorScheme(),
): StudioThemeId | null {
  if (!storage) return null;
  if (readThemeModePreference(storage) !== "system") return null;
  try {
    const current = storage.getItem(STUDIO_THEME_ID_KEY)?.trim() ?? "";
    if (current && isStudioThemeId(current) && getStudioTheme(current).mode === scheme) {
      return current;
    }
    const lastKey = scheme === "dark" ? STUDIO_LAST_DARK_THEME_KEY : STUDIO_LAST_LIGHT_THEME_KEY;
    const fallback = scheme === "dark" ? DEFAULT_DARK_THEME_ID : DEFAULT_LIGHT_THEME_ID;
    const last = storage.getItem(lastKey)?.trim() ?? "";
    const next =
      last && isStudioThemeId(last) && getStudioTheme(last).mode === scheme ? last : fallback;
    storage.setItem(STUDIO_THEME_ID_KEY, next);
    return next;
  } catch {
    return null;
  }
}

function subscribeThemeModePreference(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === THEME_MODE_KEY) onChange();
  };
  window.addEventListener(THEME_MODE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(THEME_MODE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** 订阅式读取主题模式偏好（多组件共享，切换即时同步）。 */
export function useThemeModePreference(): [
  ThemeModePreference | null,
  (mode: ThemeModePreference) => void,
] {
  const pref = useSyncExternalStore(
    subscribeThemeModePreference,
    () => readThemeModePreference(),
    () => null,
  );
  const setPref = useCallback((mode: ThemeModePreference) => {
    writeThemeModePreference(mode);
  }, []);
  return [pref, setPref];
}

/** 订阅系统配色（prefers-color-scheme）。 */
export function useSystemColorScheme(): SystemColorScheme {
  return useSyncExternalStore(
    (onChange) => subscribeSystemColorScheme(() => onChange()),
    () => getSystemColorScheme(),
    () => "dark",
  );
}
