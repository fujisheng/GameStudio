import {
  DEFAULT_STUDIO_PALETTE,
  isStudioPaletteId,
  type StudioPaletteId,
} from "./palettes";

export type StudioThemeMode = "light" | "dark";

export const DEFAULT_STUDIO_THEME: StudioThemeMode = "dark";
export const STUDIO_THEME_VERSION_KEY = "gamestudio_theme_version";
export const STUDIO_THEME_VERSION = "2";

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

export function resolveStudioPalette(value: unknown): StudioPaletteId {
  if (typeof value === "string" && isStudioPaletteId(value)) {
    return value;
  }
  return DEFAULT_STUDIO_PALETTE;
}

export function readInitialStudioTheme(
  storage: Pick<Storage, "getItem"> | null | undefined,
): StudioThemeMode {
  if (!storage || storage.getItem(STUDIO_THEME_VERSION_KEY) !== STUDIO_THEME_VERSION) {
    return DEFAULT_STUDIO_THEME;
  }
  return resolveStudioTheme(storage.getItem("gamestudio_theme"));
}

export function readInitialStudioPalette(
  storage: Pick<Storage, "getItem"> | null | undefined,
): StudioPaletteId {
  if (!storage || storage.getItem(STUDIO_THEME_VERSION_KEY) !== STUDIO_THEME_VERSION) {
    return DEFAULT_STUDIO_PALETTE;
  }
  return resolveStudioPalette(storage.getItem("gamestudio_palette"));
}

export function applyStudioThemeAttributes(
  rootElement: HTMLElement | null | undefined,
  theme: StudioThemeMode,
  palette: StudioPaletteId,
): void {
  if (!rootElement) {
    return;
  }
  rootElement.dataset.theme = theme;
  rootElement.dataset.palette = palette;
  rootElement.classList.toggle("dark", theme === "dark");
}

export function getStatusBadgeClass(tone: StatusTone): string {
  return `gs-badge gs-badge-${tone}`;
}

export function getStatusDotClass(tone: StatusTone, breathing = false): string {
  return breathing ? `gs-dot gs-dot-${tone} gs-dot-breathe` : `gs-dot gs-dot-${tone}`;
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
    ? "h-7 rounded-lg px-2 text-[11.5px]"
    : "h-8 rounded-lg px-2.5 text-xs";
}
