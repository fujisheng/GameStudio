export const MIN_LEFT_SIDEBAR_WIDTH = 220;
export const MAX_LEFT_SIDEBAR_WIDTH = 320;
export const DEFAULT_LEFT_SIDEBAR_WIDTH = 260;
export const DESKTOP_COLLAPSED_SIDEBAR_WIDTH = 52;
export const LEFT_SIDEBAR_WIDTH_STORAGE_KEY = "gamestudio_left_sidebar_width";

export const MIN_RIGHT_PANEL_WIDTH = 320;
export const MIN_RIGHT_PANEL_WIN_FRAMELESS_WIDTH = 340;
export const MAX_RIGHT_PANEL_WIDTH = 680;
export const DEFAULT_RIGHT_PANEL_WIDTH = 400;
export const RIGHT_PANEL_WIDTH_STORAGE_KEY = "gamestudio_right_panel_width";

export const DESKTOP_PROJECT_RAIL_WIDTH = 0;
export const DESKTOP_UTILITY_RAIL_WIDTH = 0;
export const DESKTOP_FIXED_CHROME_WIDTH = 0;

export const MIN_MAIN_CANVAS_WIDTH = 340;
export const DESKTOP_LAYOUT_BREAKPOINT = 1024;

export function clampLeftSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) {
    return DEFAULT_LEFT_SIDEBAR_WIDTH;
  }
  return Math.min(
    MAX_LEFT_SIDEBAR_WIDTH,
    Math.max(MIN_LEFT_SIDEBAR_WIDTH, Math.round(width)),
  );
}

export function clampRightPanelWidth(width: number, minWidth = MIN_RIGHT_PANEL_WIDTH): number {
  if (!Number.isFinite(width)) {
    return DEFAULT_RIGHT_PANEL_WIDTH;
  }
  return Math.min(
    MAX_RIGHT_PANEL_WIDTH,
    Math.max(minWidth, Math.round(width)),
  );
}

export function readPersistedLeftSidebarWidth(
  storage?: Pick<Storage, "getItem"> | null,
): number {
  try {
    const target =
      storage ??
      (typeof window !== "undefined" ? window.localStorage : undefined);
    const saved = target?.getItem(LEFT_SIDEBAR_WIDTH_STORAGE_KEY);
    if (!saved) return DEFAULT_LEFT_SIDEBAR_WIDTH;
    const parsed = Number(saved);
    return Number.isFinite(parsed)
      ? clampLeftSidebarWidth(parsed)
      : DEFAULT_LEFT_SIDEBAR_WIDTH;
  } catch {
    return DEFAULT_LEFT_SIDEBAR_WIDTH;
  }
}

export function readPersistedRightPanelWidth(
  storage?: Pick<Storage, "getItem"> | null,
): number {
  try {
    const target =
      storage ??
      (typeof window !== "undefined" ? window.localStorage : undefined);
    const saved = target?.getItem(RIGHT_PANEL_WIDTH_STORAGE_KEY);
    if (!saved) return DEFAULT_RIGHT_PANEL_WIDTH;
    const parsed = Number(saved);
    return Number.isFinite(parsed)
      ? clampRightPanelWidth(parsed)
      : DEFAULT_RIGHT_PANEL_WIDTH;
  } catch {
    return DEFAULT_RIGHT_PANEL_WIDTH;
  }
}

export interface EffectivePanelWidthsInput {
  viewportWidth: number;
  leftDesiredWidth: number;
  leftCollapsed: boolean;
  rightDesiredWidth: number;
  rightOpen: boolean;
  fixedChromeWidth?: number;
}

export interface EffectivePanelWidths {
  leftWidth: number;
  rightWidth: number;
  leftMaxAllowed: number;
  rightMaxAllowed: number;
  mainWidth: number;
}

export function resolveEffectivePanelWidths(
  input: EffectivePanelWidthsInput,
): EffectivePanelWidths {
  const leftDesired = clampLeftSidebarWidth(input.leftDesiredWidth);
  const rightDesired = clampRightPanelWidth(input.rightDesiredWidth);

  if (
    !Number.isFinite(input.viewportWidth) ||
    input.viewportWidth < DESKTOP_LAYOUT_BREAKPOINT
  ) {
    const leftWidth = input.leftCollapsed ? 0 : leftDesired;
    const rightWidth = input.rightOpen ? rightDesired : 0;
    const vw = Number.isFinite(input.viewportWidth)
      ? Math.max(0, Math.floor(input.viewportWidth))
      : 0;
    return {
      leftWidth,
      rightWidth,
      leftMaxAllowed: MAX_LEFT_SIDEBAR_WIDTH,
      rightMaxAllowed: MAX_RIGHT_PANEL_WIDTH,
      mainWidth: Math.max(0, vw - leftWidth - rightWidth),
    };
  }

  const vw = Math.floor(input.viewportWidth);
  const fixedChrome = Number.isFinite(input.fixedChromeWidth)
    ? Math.max(0, Math.floor(input.fixedChromeWidth ?? 0))
    : 0;
  const availableVw = Math.max(0, vw - fixedChrome);
  const sideBudget = Math.max(0, availableVw - MIN_MAIN_CANVAS_WIDTH);
  let leftWidth = input.leftCollapsed ? DESKTOP_COLLAPSED_SIDEBAR_WIDTH : leftDesired;
  let rightWidth = input.rightOpen ? rightDesired : 0;

  if (leftWidth + rightWidth > sideBudget) {
    let overflow = leftWidth + rightWidth - sideBudget;
    if (input.rightOpen && overflow > 0) {
      const rightShrinkable = Math.max(0, rightWidth - MIN_RIGHT_PANEL_WIDTH);
      const shrinkRight = Math.min(overflow, rightShrinkable);
      rightWidth -= shrinkRight;
      overflow -= shrinkRight;
    }
    if (!input.leftCollapsed && overflow > 0) {
      const leftShrinkable = Math.max(0, leftWidth - MIN_LEFT_SIDEBAR_WIDTH);
      const shrinkLeft = Math.min(overflow, leftShrinkable);
      leftWidth -= shrinkLeft;
    }
  }

  const leftMaxAllowed = input.leftCollapsed
    ? MAX_LEFT_SIDEBAR_WIDTH
    : Math.max(
        MIN_LEFT_SIDEBAR_WIDTH,
        Math.min(MAX_LEFT_SIDEBAR_WIDTH, sideBudget - rightWidth),
      );

  const rightMaxAllowed = !input.rightOpen
    ? MAX_RIGHT_PANEL_WIDTH
    : Math.max(
        MIN_RIGHT_PANEL_WIDTH,
        Math.min(MAX_RIGHT_PANEL_WIDTH, sideBudget - leftWidth),
      );

  return {
    leftWidth,
    rightWidth,
    leftMaxAllowed,
    rightMaxAllowed,
    mainWidth: Math.max(0, availableVw - leftWidth - rightWidth),
  };
}

export * from "./spatial-layout-v5";
