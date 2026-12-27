export const SPATIAL_LAYOUT_V5_STORAGE_KEY = "gamestudio_spatial_layout_v5";
export const COL1_DEFAULT_MODE_STORAGE_KEY = "gamestudio_col1_default_mode";

export const COL1_RAIL_WIDTH = 52;
export const COL1_EXPANDED_WIDTH = 180;
export const COL1_DRAG_TOGGLE_THRESHOLD = 116;
export const COL1_AUTO_COLLAPSE_VIEWPORT_MAX = 1680;

export const MIN_COL2_WIDTH = 220;
export const MAX_COL2_WIDTH = 320;
export const DEFAULT_COL2_WIDTH = 260;
export const COL2_STEP_COMPACT_WIDTH = 240;

export const MIN_COL3_COMFORT_WIDTH = 520;
export const MIN_COL3_HARD_FLOOR = 340;

export const MIN_COL4_WIDTH = 320;
export const MIN_COL4_WIN_FRAMELESS_WIDTH = 340;
export const MAX_COL4_WIDTH = 680;
export const DEFAULT_COL4_WIDTH = 400;
export const DEFAULT_COL4_COMPACT_WIDTH = 360;
export const COL4_COMPACT_VIEWPORT_MAX = 1280;
export const DEFAULT_COL4_WIN_FRAMELESS_WIDTH = 440;

export const DESKTOP_SPATIAL_BREAKPOINT = 1024;

export type Col1Mode = "rail" | "expanded";

export interface SpatialLayoutStateV5 {
  col1Mode: Col1Mode;
  col1UserPrefExpanded: boolean;
  col2Open: boolean;
  col2UserPrefOpen: boolean;
  col2DesiredWidth: number;
  col4Open: boolean;
  col4DesiredWidth: number;
}

export type OverflowCascadeTier = 1 | 2 | 3 | 4 | 5;

export interface ResolvedSpatialLayoutV5 {
  isMobile: boolean;
  col1Width: number;
  col2Width: number;
  col3Width: number;
  col4Width: number;
  col1EffectiveMode: Col1Mode;
  col2EffectiveOpen: boolean;
  col4EffectiveOpen: boolean;
  col1AutoCollapsed: boolean;
  col2AutoCollapsed: boolean;
  col2MaxAllowed: number;
  col4MaxAllowed: number;
  appliedTiers: OverflowCascadeTier[];
}

export const DEFAULT_SPATIAL_LAYOUT_V5: SpatialLayoutStateV5 = Object.freeze({
  col1Mode: "rail",
  col1UserPrefExpanded: false,
  col2Open: true,
  col2UserPrefOpen: true,
  col2DesiredWidth: DEFAULT_COL2_WIDTH,
  col4Open: false,
  col4DesiredWidth: DEFAULT_COL4_WIDTH,
});

export function clampCol2Width(width: number): number {
  if (!Number.isFinite(width)) {
    return DEFAULT_COL2_WIDTH;
  }
  return Math.min(MAX_COL2_WIDTH, Math.max(MIN_COL2_WIDTH, Math.round(width)));
}

export function clampCol4Width(width: number, isWinFrameless = false): number {
  if (!Number.isFinite(width)) {
    return DEFAULT_COL4_WIDTH;
  }
  const min = isWinFrameless ? MIN_COL4_WIN_FRAMELESS_WIDTH : MIN_COL4_WIDTH;
  return Math.min(MAX_COL4_WIDTH, Math.max(min, Math.round(width)));
}

interface PersistedSpatialLayoutV5 {
  col1UserPrefExpanded?: boolean;
  col2UserPrefOpen?: boolean;
  col2Collapsed?: boolean;
  col2DesiredWidth?: number;
  col4DesiredWidth?: number;
}

export function readCol1DefaultMode(
  storage?: Pick<Storage, "getItem"> | null,
): Col1Mode {
  try {
    const target =
      storage ??
      (typeof window !== "undefined" ? window.localStorage : undefined);
    return target?.getItem(COL1_DEFAULT_MODE_STORAGE_KEY) === "expanded"
      ? "expanded"
      : "rail";
  } catch {
    return "rail";
  }
}

export function writeCol1DefaultMode(
  mode: Col1Mode,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  try {
    const target =
      storage ??
      (typeof window !== "undefined" ? window.localStorage : undefined);
    if (!target) return;
    target.setItem(
      COL1_DEFAULT_MODE_STORAGE_KEY,
      mode === "expanded" ? "expanded" : "rail",
    );
  } catch {
    // ignore storage quota/privacy errors
  }
}

export function readPersistedSpatialLayoutV5(
  storage?: Pick<Storage, "getItem"> | null,
  isWinFrameless = false,
): SpatialLayoutStateV5 {
  const defaultCol4 = isWinFrameless
    ? DEFAULT_COL4_WIN_FRAMELESS_WIDTH
    : DEFAULT_COL4_WIDTH;
  const col1DefaultMode = readCol1DefaultMode(storage);
  const col1UserPrefExpanded = col1DefaultMode === "expanded";
  const fallbackState: SpatialLayoutStateV5 = {
    ...DEFAULT_SPATIAL_LAYOUT_V5,
    col1Mode: col1DefaultMode,
    col1UserPrefExpanded,
    col2Open: true,
    col2UserPrefOpen: true,
    col4DesiredWidth: defaultCol4,
  };
  try {
    const target =
      storage ??
      (typeof window !== "undefined" ? window.localStorage : undefined);
    const raw = target?.getItem(SPATIAL_LAYOUT_V5_STORAGE_KEY);
    if (!raw) {
      return fallbackState;
    }
    const parsed = JSON.parse(raw) as PersistedSpatialLayoutV5 | null;
    if (!parsed || typeof parsed !== "object") {
      return fallbackState;
    }
    // R5: ignore any historical col2UserPrefOpen:false / col2Collapsed:true
    const col2DesiredWidth = clampCol2Width(
      typeof parsed.col2DesiredWidth === "number"
        ? parsed.col2DesiredWidth
        : DEFAULT_COL2_WIDTH,
    );
    const col4DesiredWidth = clampCol4Width(
      typeof parsed.col4DesiredWidth === "number"
        ? parsed.col4DesiredWidth
        : defaultCol4,
      isWinFrameless,
    );
    return {
      col1Mode: col1DefaultMode,
      col1UserPrefExpanded,
      col2Open: true,
      col2UserPrefOpen: true,
      col2DesiredWidth,
      // Cold start strictly forces RightDock closed
      col4Open: false,
      col4DesiredWidth,
    };
  } catch {
    return fallbackState;
  }
}

export function writePersistedSpatialLayoutV5(
  state: SpatialLayoutStateV5,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  try {
    const target =
      storage ??
      (typeof window !== "undefined" ? window.localStorage : undefined);
    if (!target) return;
    // R5: never overwrite COL1_DEFAULT_MODE_STORAGE_KEY on runtime drag/toggle;
    // Col 2 is always non-collapsible.
    const payload: PersistedSpatialLayoutV5 = {
      col2UserPrefOpen: true,
      col2DesiredWidth: clampCol2Width(state.col2DesiredWidth),
      col4DesiredWidth: clampCol4Width(state.col4DesiredWidth, false),
    };
    target.setItem(SPATIAL_LAYOUT_V5_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage quota/privacy errors
  }
}

export function setCol1UserExpanded(
  state: SpatialLayoutStateV5,
  expanded: boolean,
): SpatialLayoutStateV5 {
  return {
    ...state,
    col1UserPrefExpanded: expanded,
    col1Mode: expanded ? "expanded" : "rail",
  };
}

export function toggleCol1UserExpanded(
  state: SpatialLayoutStateV5,
): SpatialLayoutStateV5 {
  return setCol1UserExpanded(state, !state.col1UserPrefExpanded);
}

export function setCol2UserOpen(
  state: SpatialLayoutStateV5,
  _open: boolean,
): SpatialLayoutStateV5 {
  return {
    ...state,
    col2UserPrefOpen: true,
    col2Open: true,
  };
}

export function toggleCol2UserOpen(
  state: SpatialLayoutStateV5,
): SpatialLayoutStateV5 {
  return setCol2UserOpen(state, true);
}

export function setCol2WidthPref(
  state: SpatialLayoutStateV5,
  width: number,
): SpatialLayoutStateV5 {
  return {
    ...state,
    col2DesiredWidth: clampCol2Width(width),
  };
}

export function setCol4OpenState(
  state: SpatialLayoutStateV5,
  open: boolean,
): SpatialLayoutStateV5 {
  return {
    ...state,
    col4Open: open,
  };
}

export function setCol4WidthPref(
  state: SpatialLayoutStateV5,
  width: number,
  isWinFrameless = false,
): SpatialLayoutStateV5 {
  return {
    ...state,
    col4DesiredWidth: clampCol4Width(width, isWinFrameless),
  };
}

export interface ResolveSpatialLayoutV5Input {
  viewportWidth: number;
  state: SpatialLayoutStateV5;
  isWinFrameless?: boolean;
}

/**
 * Deterministic Tier 1..5 Overflow Priority Cascade for GameStudio 3+1 desktop shell.
 * Never mutates user preference flags (`col1UserPrefExpanded`, `col2UserPrefOpen`).
 * Guarantees `col1Width + col2Width + col3Width + col4Width === Math.floor(viewportWidth)`
 * on desktop viewports (>= 1024px) and `col3Width >= MIN_COL3_COMFORT_WIDTH (520px)`
 * whenever mathematically achievable (hard floor `MIN_COL3_HARD_FLOOR = 340px`).
 */
export function resolveSpatialLayoutV5({
  viewportWidth,
  state,
  isWinFrameless = false,
}: ResolveSpatialLayoutV5Input): ResolvedSpatialLayoutV5 {
  if (!Number.isFinite(viewportWidth) || viewportWidth < DESKTOP_SPATIAL_BREAKPOINT) {
    const vw = Number.isFinite(viewportWidth) ? Math.max(0, Math.floor(viewportWidth)) : 0;
    return {
      isMobile: true,
      col1Width: 0,
      col2Width: 0,
      col3Width: vw,
      col4Width: 0,
      col1EffectiveMode: "rail",
      col2EffectiveOpen: false,
      col4EffectiveOpen: Boolean(state.col4Open),
      col1AutoCollapsed: false,
      col2AutoCollapsed: false,
      col2MaxAllowed: MAX_COL2_WIDTH,
      col4MaxAllowed: MAX_COL4_WIDTH,
      appliedTiers: [],
    };
  }

  const vw = Math.floor(viewportWidth);
  const wantCol1Expanded = Boolean(state.col1UserPrefExpanded);
  const col4Open = Boolean(state.col4Open);
  const minCol4 = isWinFrameless ? MIN_COL4_WIN_FRAMELESS_WIDTH : MIN_COL4_WIDTH;

  let col1Width = wantCol1Expanded ? COL1_EXPANDED_WIDTH : COL1_RAIL_WIDTH;
  let col1AutoCollapsed = false;

  // R5: Col 2 is non-collapsible on desktop viewports; only resizable within 220..320px
  const col2Open = true;
  let col2Width = clampCol2Width(state.col2DesiredWidth);
  const col2AutoCollapsed = false;

  const defaultCol4ForPlatform = isWinFrameless
    ? DEFAULT_COL4_WIN_FRAMELESS_WIDTH
    : DEFAULT_COL4_WIDTH;
  const rawDesiredCol4 = clampCol4Width(state.col4DesiredWidth, isWinFrameless);
  const effectiveDesiredCol4 =
    vw <= COL4_COMPACT_VIEWPORT_MAX && rawDesiredCol4 === defaultCol4ForPlatform
      ? DEFAULT_COL4_COMPACT_WIDTH
      : rawDesiredCol4;
  const desiredCol4 = col4Open ? effectiveDesiredCol4 : 0;
  let col4Width = desiredCol4;

  const appliedTiers: OverflowCascadeTier[] = [];
  const remaining = () => vw - col1Width - col2Width - col4Width;

  // Tier 1: Collapse Col 1 (180 -> 52px) when vw <= 1680 with Col 4 open OR when Col 3 < 520px
  if (
    col1Width === COL1_EXPANDED_WIDTH &&
    ((vw <= COL1_AUTO_COLLAPSE_VIEWPORT_MAX && col4Open) ||
      remaining() < MIN_COL3_COMFORT_WIDTH)
  ) {
    col1Width = COL1_RAIL_WIDTH;
    col1AutoCollapsed = true;
    appliedTiers.push(1);
  }

  // Tier 2: Stepwise shrink Col 2 (desired -> 240 -> 220) if Col 3 < 520px
  if (remaining() < MIN_COL3_COMFORT_WIDTH && col2Open && col2Width > MIN_COL2_WIDTH) {
    if (col2Width > COL2_STEP_COMPACT_WIDTH) {
      col2Width = COL2_STEP_COMPACT_WIDTH;
    }
    if (remaining() < MIN_COL3_COMFORT_WIDTH && col2Width > MIN_COL2_WIDTH) {
      col2Width = MIN_COL2_WIDTH;
    }
    appliedTiers.push(2);
  }

  // Tier 3: Shrink Col 4 toward minWidth (320 Web/macOS, 340 Win frameless) if Col 3 < 520px
  if (remaining() < MIN_COL3_COMFORT_WIDTH && col4Open && col4Width > minCol4) {
    const needed = MIN_COL3_COMFORT_WIDTH - remaining();
    col4Width = Math.max(minCol4, col4Width - needed);
    appliedTiers.push(3);
  }

  // Tier 5: Hard floor protection (340px) if viewport is still ultra-narrow
  if (remaining() < MIN_COL3_COMFORT_WIDTH) {
    appliedTiers.push(5);
    if (remaining() < MIN_COL3_HARD_FLOOR && col4Open) {
      col4Width = Math.max(0, vw - col1Width - col2Width - MIN_COL3_HARD_FLOOR);
    }
  }

  const col3Width = Math.max(0, vw - col1Width - col2Width - col4Width);
  const col2MinFootprint = col2Open ? MIN_COL2_WIDTH : 0;
  const col4MinFootprint = col4Open ? minCol4 : 0;
  const col2MaxAllowed = Math.max(
    MIN_COL2_WIDTH,
    Math.min(MAX_COL2_WIDTH, vw - col1Width - col4MinFootprint - MIN_COL3_COMFORT_WIDTH),
  );
  const col4MaxAllowed = Math.max(
    minCol4,
    Math.min(MAX_COL4_WIDTH, vw - col1Width - col2MinFootprint - MIN_COL3_COMFORT_WIDTH),
  );

  return {
    isMobile: false,
    col1Width,
    col2Width,
    col3Width,
    col4Width,
    col1EffectiveMode: col1Width === COL1_EXPANDED_WIDTH ? "expanded" : "rail",
    col2EffectiveOpen: col2Open,
    col4EffectiveOpen: col4Open && col4Width > 0,
    col1AutoCollapsed,
    col2AutoCollapsed,
    col2MaxAllowed,
    col4MaxAllowed,
    appliedTiers,
  };
}
