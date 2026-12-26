import {
  DEFAULT_DARK_THEME_ID,
  DEFAULT_LIGHT_THEME_ID,
  DEFAULT_STUDIO_THEME_ID,
  buildThemeCssVariables,
  getStudioTheme,
  isStudioThemeId,
  mapLegacyPaletteToThemeId,
  resolveStudioThemeId,
  type StudioThemeId,
  type StudioThemeMode,
} from "./themes";

export type { StudioThemeMode, StudioThemeId };

export const DEFAULT_STUDIO_THEME: StudioThemeMode = "dark";
export const STUDIO_THEME_VERSION_KEY = "gamestudio_theme_version";
export const STUDIO_THEME_VERSION = "4";
export const STUDIO_THEME_ID_KEY = "gamestudio_studio_theme_id";
export const STUDIO_LAST_DARK_THEME_KEY = "gamestudio_last_dark_theme_id";
export const STUDIO_LAST_LIGHT_THEME_KEY = "gamestudio_last_light_theme_id";

const LEGACY_V3_DEFAULT_DARK_THEME_ID: StudioThemeId = "vs-code-dark-modern";
const LEGACY_V3_DEFAULT_LIGHT_THEME_ID: StudioThemeId = "vs-code-light-modern";

export type StatusTone = "neutral" | "info" | "success" | "warning" | "danger";

export type TextHierarchyLevel =
  | "strong"
  | "primary"
  | "secondary"
  | "muted"
  | "subtle";

export function resolveTextHierarchyClass(level: TextHierarchyLevel): string {
  return `gs-text-${level}`;
}

export type FlatButtonVariant =
  | "primary"
  | "ghost"
  | "danger"
  | "warning"
  | "success";

export function resolveStudioTheme(value: unknown): StudioThemeMode {
  return value === "light" ? "light" : DEFAULT_STUDIO_THEME;
}

export function resolveStudioPalette(value: unknown): StudioThemeId {
  return resolveStudioThemeId(value, DEFAULT_STUDIO_THEME);
}

export function readInitialStudioThemeId(
  storage: Pick<Storage, "getItem"> | null | undefined,
): StudioThemeId {
  if (!storage) {
    return DEFAULT_STUDIO_THEME_ID;
  }
  const version = storage.getItem(STUDIO_THEME_VERSION_KEY);
  if (version === STUDIO_THEME_VERSION) {
    const savedId =
      storage.getItem(STUDIO_THEME_ID_KEY) ??
      storage.getItem("gamestudio_palette");
    if (savedId) {
      return resolveStudioThemeId(savedId, DEFAULT_STUDIO_THEME);
    }
    return DEFAULT_STUDIO_THEME_ID;
  }
  if (version === "3") {
    const savedId = (
      storage.getItem(STUDIO_THEME_ID_KEY) ??
      storage.getItem("gamestudio_palette")
    )?.trim();
    if (!savedId) {
      return storage.getItem("gamestudio_theme") === "light"
        ? DEFAULT_LIGHT_THEME_ID
        : DEFAULT_DARK_THEME_ID;
    }
    if (savedId === LEGACY_V3_DEFAULT_DARK_THEME_ID) {
      return DEFAULT_DARK_THEME_ID;
    }
    if (savedId === LEGACY_V3_DEFAULT_LIGHT_THEME_ID) {
      return DEFAULT_LIGHT_THEME_ID;
    }
    return resolveStudioThemeId(savedId, DEFAULT_STUDIO_THEME);
  }
  if (version === "2") {
    const legacyMode = resolveStudioTheme(storage.getItem("gamestudio_theme"));
    const legacyPalette = storage.getItem("gamestudio_palette");
    return mapLegacyPaletteToThemeId(legacyPalette, legacyMode);
  }
  return DEFAULT_STUDIO_THEME_ID;
}

export function readInitialLastThemeByMode(
  storage: Pick<Storage, "getItem"> | null | undefined,
  mode: StudioThemeMode,
): StudioThemeId {
  const fallback =
    mode === "light" ? DEFAULT_LIGHT_THEME_ID : DEFAULT_DARK_THEME_ID;
  if (!storage) {
    return fallback;
  }
  const version = storage.getItem(STUDIO_THEME_VERSION_KEY);
  const key =
    mode === "light" ? STUDIO_LAST_LIGHT_THEME_KEY : STUDIO_LAST_DARK_THEME_KEY;
  const saved = storage.getItem(key)?.trim();
  if (saved && isStudioThemeId(saved) && getStudioTheme(saved).mode === mode) {
    if (version === "3") {
      if (mode === "dark" && saved === LEGACY_V3_DEFAULT_DARK_THEME_ID) {
        return DEFAULT_DARK_THEME_ID;
      }
      if (mode === "light" && saved === LEGACY_V3_DEFAULT_LIGHT_THEME_ID) {
        return DEFAULT_LIGHT_THEME_ID;
      }
    }
    return saved;
  }
  const currentId = readInitialStudioThemeId(storage);
  if (getStudioTheme(currentId).mode === mode) {
    return currentId;
  }
  return fallback;
}

export function readInitialStudioTheme(
  storage: Pick<Storage, "getItem"> | null | undefined,
): StudioThemeMode {
  return getStudioTheme(readInitialStudioThemeId(storage)).mode;
}

export function readInitialStudioPalette(
  storage: Pick<Storage, "getItem"> | null | undefined,
): StudioThemeId {
  return readInitialStudioThemeId(storage);
}

/**
 * Applies the selected theme's mode attributes and complete `--gs-*` token set
 * to `rootElement`. Accepts either a single `StudioThemeId` or the legacy
 * `(mode, palette)` pair for backwards compatibility.
 */
export function applyStudioThemeAttributes(
  rootElement: HTMLElement | null | undefined,
  themeOrId: StudioThemeId | StudioThemeMode,
  legacyPalette?: string,
): void {
  if (!rootElement) {
    return;
  }
  let resolvedId: StudioThemeId;
  if (themeOrId === "light" || themeOrId === "dark") {
    resolvedId = mapLegacyPaletteToThemeId(legacyPalette, themeOrId);
  } else {
    resolvedId = resolveStudioThemeId(themeOrId, DEFAULT_STUDIO_THEME);
  }
  const preset = getStudioTheme(resolvedId);
  rootElement.dataset.theme = preset.mode;
  rootElement.dataset.studioTheme = preset.id;
  rootElement.dataset.palette = preset.id;
  rootElement.classList.toggle("dark", preset.mode === "dark");
  rootElement.style.colorScheme = preset.mode;

  const vars = buildThemeCssVariables(preset);
  for (const [token, value] of Object.entries(vars)) {
    rootElement.style.setProperty(token, value);
  }
}

export function getStatusBadgeClass(tone: StatusTone): string {
  return `gs-badge gs-badge-${tone}`;
}

export function getStatusDotClass(tone: StatusTone, breathing = false): string {
  return breathing
    ? `gs-dot gs-dot-${tone} gs-dot-breathe`
    : `gs-dot gs-dot-${tone}`;
}

export function getStatusTextClass(tone: StatusTone): string {
  return `gs-status-text-${tone}`;
}

export function getCalloutClass(tone: StatusTone): string {
  return `gs-callout gs-callout-${tone}`;
}

export function getFlatButtonClass(variant: FlatButtonVariant): string {
  return `gs-btn-${variant}`;
}

export function getFlatControlSizeClass(size: "sm" | "md" = "md"): string {
  return size === "sm"
    ? "h-[28px] rounded-lg px-2 text-[12px]"
    : "h-[32px] rounded-lg px-2.5 text-[12px]";
}
