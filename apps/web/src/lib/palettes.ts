import {
  DEFAULT_STUDIO_THEME_ID,
  STUDIO_THEMES,
  getStudioTheme,
  isStudioThemeId,
  type StudioThemeId,
  type StudioThemePreset,
  type StudioThemeSwatches,
} from "./themes";

/**
 * Compatibility bridge for legacy palette imports.
 * All theme definitions live solely in `apps/web/src/lib/themes.ts`.
 */
export type StudioPaletteId = StudioThemeId;
export type StudioPaletteSwatches = StudioThemeSwatches;
export type StudioPalettePreset = StudioThemePreset;

export const DEFAULT_STUDIO_PALETTE: StudioPaletteId = DEFAULT_STUDIO_THEME_ID;
export const STUDIO_PALETTES: ReadonlyArray<StudioPalettePreset> = STUDIO_THEMES;

export function isStudioPaletteId(value: string): value is StudioPaletteId {
  return isStudioThemeId(value);
}

export function getStudioPalette(id: StudioPaletteId): StudioPalettePreset {
  return getStudioTheme(id);
}
