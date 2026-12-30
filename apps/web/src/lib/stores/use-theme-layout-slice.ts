import { useCallback, useEffect, useMemo, useState } from "react";
import {
  DEFAULT_DARK_THEME_ID,
  DEFAULT_LIGHT_THEME_ID,
  DEFAULT_STUDIO_THEME_ID,
  getStudioTheme,
  resolveStudioThemeId,
  type StudioThemeId,
} from "../themes";
import {
  applyStudioThemeAttributes,
  readInitialLastThemeByMode,
  readInitialStudioThemeId,
  STUDIO_LAST_DARK_THEME_KEY,
  STUDIO_LAST_LIGHT_THEME_KEY,
  STUDIO_THEME_ID_KEY,
  STUDIO_THEME_VERSION,
  STUDIO_THEME_VERSION_KEY,
} from "../theme-tokens";
import {
  useNotificationsEnabled,
  writeNotificationsEnabled,
} from "../v3/native-notifications";
import {
  applyStudioTypographyAttributes,
  DEFAULT_STUDIO_TYPOGRAPHY,
  normalizeStudioTypography,
  persistStudioTypography,
  readInitialStudioTypography,
  type StudioTypographySettings,
} from "../typography";
import {
  subscribePrefersReducedMotion,
  syncReducedMotionAttribute,
} from "../motion";
import {
  getDesktopPlatform,
  isDesktopRuntime,
  isElectronRuntime,
  isTauriRuntime,
  isWindowsElectronRuntime,
  resolveWindowsTitleBarBgHex,
  subscribeWindowsCaptionOverlayInset,
  syncDocumentThemeMeta,
  syncWindowAppearance,
} from "../runtime";
import {
  clampCol2Width,
  clampCol4Width,
  type Col1Mode,
  DEFAULT_LEFT_SIDEBAR_WIDTH,
  DEFAULT_RIGHT_PANEL_WIDTH,
  DEFAULT_SPATIAL_LAYOUT_V5,
  LEFT_SIDEBAR_WIDTH_STORAGE_KEY,
  readCol1DefaultMode,
  readPersistedLeftSidebarWidth,
  readPersistedRightPanelWidth,
  readPersistedSpatialLayoutV5,
  resolveSpatialLayoutV5,
  RIGHT_PANEL_WIDTH_STORAGE_KEY,
  setCol1UserExpanded,
  setCol2UserOpen,
  setCol2WidthPref,
  setCol4WidthPref,
  SPATIAL_LAYOUT_V5_STORAGE_KEY,
  type SpatialLayoutStateV5,
  toggleCol1UserExpanded,
  toggleCol2UserOpen,
  writeCol1DefaultMode,
  writePersistedSpatialLayoutV5,
} from "../panel-layout";
import type {
  AuthStatus,
  SendShortcutMode,
  StudioTheme,
  StudioThemeLayoutSlice,
} from "./types";

export interface UseThemeLayoutSliceOptions {
  authStatus: AuthStatus;
  rightDockOpen: boolean;
}

export function useThemeLayoutSlice({
  authStatus,
  rightDockOpen,
}: UseThemeLayoutSliceOptions): StudioThemeLayoutSlice {
  const [studioThemeId, setStudioThemeIdState] = useState<StudioThemeId>(() => {
    try {
      return readInitialStudioThemeId(window.localStorage);
    } catch {
      return DEFAULT_STUDIO_THEME_ID;
    }
  });
  const [lastDarkThemeId, setLastDarkThemeId] = useState<StudioThemeId>(() => {
    try {
      return readInitialLastThemeByMode(window.localStorage, "dark");
    } catch {
      return DEFAULT_DARK_THEME_ID;
    }
  });
  const [lastLightThemeId, setLastLightThemeId] = useState<StudioThemeId>(() => {
    try {
      return readInitialLastThemeByMode(window.localStorage, "light");
    } catch {
      return DEFAULT_LIGHT_THEME_ID;
    }
  });
  const studioTheme = useMemo(
    () => getStudioTheme(studioThemeId),
    [studioThemeId],
  );
  const theme: StudioTheme = studioTheme.mode;
  const palette: StudioThemeId = studioThemeId;
  const [typography, setTypographyState] = useState<StudioTypographySettings>(
    () => {
      try {
        return readInitialStudioTypography(window.localStorage);
      } catch {
        return { ...DEFAULT_STUDIO_TYPOGRAPHY };
      }
    },
  );
  const notificationsEnabled = useNotificationsEnabled();
  const [sendShortcut, setSendShortcutState] = useState<SendShortcutMode>(
    () => {
      try {
        const saved = window.localStorage.getItem("gamestudio_send_shortcut");
        return saved === "mod_enter" ? "mod_enter" : "enter";
      } catch {
        return "enter";
      }
    },
  );
  const [col1DefaultMode, setCol1DefaultModeState] = useState<Col1Mode>(() =>
    readCol1DefaultMode(),
  );
  const [spatialLayoutBase, setSpatialLayoutBase] =
    useState<SpatialLayoutStateV5>(() => {
      try {
        const defaultCol1Mode = readCol1DefaultMode();
        const defaultExpanded = defaultCol1Mode === "expanded";
        const hasV5 =
          typeof window !== "undefined" &&
          Boolean(window.localStorage.getItem(SPATIAL_LAYOUT_V5_STORAGE_KEY));
        if (hasV5) {
          return readPersistedSpatialLayoutV5(
            undefined,
            isWindowsElectronRuntime(),
          );
        }
        return {
          ...DEFAULT_SPATIAL_LAYOUT_V5,
          col1Mode: defaultCol1Mode,
          col1UserPrefExpanded: defaultExpanded,
          col2Open: true,
          col2UserPrefOpen: true,
          col2DesiredWidth: readPersistedLeftSidebarWidth(),
          col4DesiredWidth: readPersistedRightPanelWidth(),
        };
      } catch {
        return { ...DEFAULT_SPATIAL_LAYOUT_V5 };
      }
    });
  const rightPanelWidth = spatialLayoutBase.col4DesiredWidth;
  const leftSidebarWidth = spatialLayoutBase.col2DesiredWidth;
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== "undefined" ? window.innerWidth : 1360,
  );

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const syncWidth = () => {
      setViewportWidth(window.innerWidth);
    };
    syncWidth();
    window.addEventListener("resize", syncWidth);
    return () => {
      window.removeEventListener("resize", syncWidth);
    };
  }, []);

  useEffect(() => {
    return subscribePrefersReducedMotion(syncReducedMotionAttribute);
  }, []);

  useEffect(() => {
    return subscribeWindowsCaptionOverlayInset();
  }, []);

  useEffect(() => {
    const bgHex = studioTheme.tokens.bg;
    const isElectron = isElectronRuntime();
    const platform = getDesktopPlatform();
    if (typeof document !== "undefined") {
      applyStudioThemeAttributes(document.documentElement, studioThemeId);
      document.documentElement.dataset.desktop = isDesktopRuntime()
        ? "true"
        : "false";
      document.documentElement.dataset.desktopShell = isElectron
        ? "electron"
        : isTauriRuntime()
          ? "tauri"
          : "none";
      document.documentElement.dataset.desktopPlatform = platform;
      document.documentElement.dataset.desktopFrameless =
        isElectron && (platform === "win32" || platform === "darwin")
          ? "true"
          : "false";
      syncDocumentThemeMeta(studioTheme.mode, bgHex);
    }
    const titleBarBgHex = isWindowsElectronRuntime()
      ? resolveWindowsTitleBarBgHex({
          themeId: studioTheme.id,
          bgHex,
          surfaceHex: studioTheme.tokens.surface,
          isAuthenticatedShell: authStatus === "authenticated",
        })
      : undefined;
    void syncWindowAppearance(studioTheme.mode, bgHex, titleBarBgHex);
    try {
      window.localStorage.setItem(STUDIO_THEME_ID_KEY, studioThemeId);
      window.localStorage.setItem(STUDIO_LAST_DARK_THEME_KEY, lastDarkThemeId);
      window.localStorage.setItem(STUDIO_LAST_LIGHT_THEME_KEY, lastLightThemeId);
      window.localStorage.setItem("gamestudio_theme", studioTheme.mode);
      window.localStorage.setItem("gamestudio_palette", studioThemeId);
      window.localStorage.setItem(
        STUDIO_THEME_VERSION_KEY,
        STUDIO_THEME_VERSION,
      );
    } catch {
      // ignore storage errors
    }
  }, [studioThemeId, studioTheme, lastDarkThemeId, lastLightThemeId, authStatus]);

  useEffect(() => {
    if (typeof document !== "undefined") {
      applyStudioTypographyAttributes(document.documentElement, typography);
    }
    try {
      persistStudioTypography(window.localStorage, typography);
    } catch {
      // ignore storage errors
    }
  }, [typography]);

  const setStudioTheme = useCallback(
    (next: StudioThemeId) => {
      const resolvedId = resolveStudioThemeId(next, theme);
      const nextPreset = getStudioTheme(resolvedId);
      setStudioThemeIdState(resolvedId);
      if (nextPreset.mode === "dark") {
        setLastDarkThemeId(resolvedId);
      } else {
        setLastLightThemeId(resolvedId);
      }
    },
    [theme],
  );

  const toggleTheme = useCallback(() => {
    if (theme === "light") {
      setStudioThemeIdState(lastDarkThemeId);
    } else {
      setStudioThemeIdState(lastLightThemeId);
    }
  }, [theme, lastDarkThemeId, lastLightThemeId]);

  const setPalette = useCallback(
    (next: StudioThemeId) => {
      setStudioTheme(next);
    },
    [setStudioTheme],
  );

  const resetStudioTheme = useCallback(() => {
    setStudioThemeIdState(DEFAULT_STUDIO_THEME_ID);
    setLastDarkThemeId(DEFAULT_DARK_THEME_ID);
    setLastLightThemeId(DEFAULT_LIGHT_THEME_ID);
  }, []);

  const resetPalette = resetStudioTheme;

  const setTypography = useCallback(
    (patch: Partial<StudioTypographySettings>) => {
      setTypographyState((prev) => normalizeStudioTypography({ ...prev, ...patch }));
    },
    [],
  );

  const resetTypography = useCallback(() => {
    setTypographyState({ ...DEFAULT_STUDIO_TYPOGRAPHY });
  }, []);

  const setNotificationsEnabled = useCallback((value: boolean) => {
    writeNotificationsEnabled(value);
  }, []);

  const setSendShortcut = useCallback((mode: SendShortcutMode) => {
    setSendShortcutState(mode);
    try {
      window.localStorage.setItem("gamestudio_send_shortcut", mode);
    } catch {
      // ignore storage errors
    }
  }, []);

  const setRightPanelWidth = useCallback((width: number) => {
    const isWin = isWindowsElectronRuntime();
    const clamped = clampCol4Width(width, isWin);
    setSpatialLayoutBase((prev) => {
      const next = setCol4WidthPref(prev, clamped, isWin);
      writePersistedSpatialLayoutV5(next);
      return next;
    });
    try {
      window.localStorage.setItem(
        RIGHT_PANEL_WIDTH_STORAGE_KEY,
        String(clamped),
      );
    } catch {
      // ignore storage errors
    }
  }, []);

  const resetRightPanelWidth = useCallback(() => {
    setRightPanelWidth(DEFAULT_RIGHT_PANEL_WIDTH);
  }, [setRightPanelWidth]);

  const setLeftSidebarWidth = useCallback((width: number) => {
    const clamped = clampCol2Width(width);
    setSpatialLayoutBase((prev) => {
      const next = setCol2WidthPref(prev, clamped);
      writePersistedSpatialLayoutV5(next);
      return next;
    });
    try {
      window.localStorage.setItem(
        LEFT_SIDEBAR_WIDTH_STORAGE_KEY,
        String(clamped),
      );
    } catch {
      // ignore storage errors
    }
  }, []);

  const resetLeftSidebarWidth = useCallback(() => {
    setLeftSidebarWidth(DEFAULT_LEFT_SIDEBAR_WIDTH);
  }, [setLeftSidebarWidth]);

  const setCol1DefaultMode = useCallback((mode: Col1Mode) => {
    const normalized: Col1Mode = mode === "expanded" ? "expanded" : "rail";
    setCol1DefaultModeState(normalized);
    writeCol1DefaultMode(normalized);
    setSpatialLayoutBase((prev) =>
      setCol1UserExpanded(prev, normalized === "expanded"),
    );
  }, []);

  const setCol1Expanded = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      setSpatialLayoutBase((prev) => {
        const resolvedNext =
          typeof next === "function" ? next(prev.col1UserPrefExpanded) : next;
        return setCol1UserExpanded(prev, resolvedNext);
      });
    },
    [],
  );

  const toggleCol1Mode = useCallback(() => {
    setSpatialLayoutBase((prev) => toggleCol1UserExpanded(prev));
  }, []);

  const setCol2Open = useCallback(
    (_next: boolean | ((prev: boolean) => boolean)) => {
      setSpatialLayoutBase((prev) => {
        if (prev.col2Open && prev.col2UserPrefOpen) return prev;
        return setCol2UserOpen(prev, true);
      });
    },
    [],
  );

  const toggleCol2Open = useCallback(() => {
    setSpatialLayoutBase((prev) => {
      if (prev.col2Open && prev.col2UserPrefOpen) return prev;
      return toggleCol2UserOpen(prev);
    });
  }, []);

  const setLeftSidebarCollapsed = useCallback(
    (_next: boolean | ((prev: boolean) => boolean)) => {
      setSpatialLayoutBase((prev) => {
        if (prev.col2Open && prev.col2UserPrefOpen) return prev;
        return setCol2UserOpen(prev, true);
      });
    },
    [],
  );

  const resolvedSpatialLayout = useMemo(
    () =>
      resolveSpatialLayoutV5({
        viewportWidth,
        state: { ...spatialLayoutBase, col4Open: rightDockOpen },
        isWinFrameless: isWindowsElectronRuntime(),
      }),
    [viewportWidth, spatialLayoutBase, rightDockOpen],
  );
  const spatialLayout = useMemo<SpatialLayoutStateV5>(
    () => ({
      col1Mode: resolvedSpatialLayout.col1EffectiveMode,
      col1UserPrefExpanded: spatialLayoutBase.col1UserPrefExpanded,
      col2Open: resolvedSpatialLayout.col2EffectiveOpen,
      col2UserPrefOpen: spatialLayoutBase.col2UserPrefOpen,
      col2DesiredWidth: spatialLayoutBase.col2DesiredWidth,
      col4Open: rightDockOpen,
      col4DesiredWidth: spatialLayoutBase.col4DesiredWidth,
    }),
    [resolvedSpatialLayout, spatialLayoutBase, rightDockOpen],
  );
  const col1Mode = resolvedSpatialLayout.col1EffectiveMode;
  const col2Open = resolvedSpatialLayout.col2EffectiveOpen;
  const leftSidebarCollapsed = !col2Open;
  const effectiveCol1Width = resolvedSpatialLayout.col1Width;
  const effectiveCol2Width = col2Open
    ? resolvedSpatialLayout.col2Width
    : spatialLayoutBase.col2DesiredWidth;
  const effectiveLeftSidebarWidth = effectiveCol2Width;
  const effectiveRightPanelWidth = rightDockOpen
    ? resolvedSpatialLayout.col4Width
    : spatialLayoutBase.col4DesiredWidth;
  const col2MaxAllowed = resolvedSpatialLayout.col2MaxAllowed;
  const rightPanelMaxAllowed = resolvedSpatialLayout.col4MaxAllowed;

  return useMemo<StudioThemeLayoutSlice>(
    () => ({
      theme,
      toggleTheme,
      studioThemeId,
      studioTheme,
      setStudioTheme,
      resetStudioTheme,
      palette,
      setPalette,
      resetPalette,
      typography,
      setTypography,
      resetTypography,
      notificationsEnabled,
      setNotificationsEnabled,
      sendShortcut,
      setSendShortcut,
      rightPanelWidth,
      setRightPanelWidth,
      resetRightPanelWidth,
      leftSidebarWidth,
      setLeftSidebarWidth,
      resetLeftSidebarWidth,
      leftSidebarCollapsed,
      setLeftSidebarCollapsed,
      effectiveLeftSidebarWidth,
      effectiveRightPanelWidth,
      leftSidebarMaxAllowed: col2MaxAllowed,
      rightPanelMaxAllowed,
      spatialLayout,
      resolvedSpatialLayout,
      col1Mode,
      col1DefaultMode,
      setCol1DefaultMode,
      col1UserPrefExpanded: spatialLayoutBase.col1UserPrefExpanded,
      setCol1Expanded,
      toggleCol1Mode,
      col2Open,
      col2UserPrefOpen: spatialLayoutBase.col2UserPrefOpen,
      setCol2Open,
      toggleCol2Open,
      effectiveCol1Width,
      effectiveCol2Width,
      col2MaxAllowed,
      setCol2Width: setLeftSidebarWidth,
      resetCol2Width: resetLeftSidebarWidth,
    }),
    [
      theme,
      toggleTheme,
      studioThemeId,
      studioTheme,
      setStudioTheme,
      resetStudioTheme,
      palette,
      setPalette,
      resetPalette,
      typography,
      setTypography,
      resetTypography,
      notificationsEnabled,
      setNotificationsEnabled,
      sendShortcut,
      setSendShortcut,
      rightPanelWidth,
      setRightPanelWidth,
      resetRightPanelWidth,
      leftSidebarWidth,
      setLeftSidebarWidth,
      resetLeftSidebarWidth,
      leftSidebarCollapsed,
      setLeftSidebarCollapsed,
      effectiveLeftSidebarWidth,
      effectiveRightPanelWidth,
      rightPanelMaxAllowed,
      spatialLayout,
      resolvedSpatialLayout,
      col1Mode,
      col1DefaultMode,
      setCol1DefaultMode,
      spatialLayoutBase.col1UserPrefExpanded,
      setCol1Expanded,
      toggleCol1Mode,
      col2Open,
      spatialLayoutBase.col2UserPrefOpen,
      setCol2Open,
      toggleCol2Open,
      effectiveCol1Width,
      effectiveCol2Width,
      col2MaxAllowed,
    ],
  );
}
