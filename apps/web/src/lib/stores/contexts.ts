import { createContext, use, useContext } from "react";
import type {
  StudioAuthSlice,
  StudioConnectionSlice,
  StudioContextValue,
  StudioDataCachesSlice,
  StudioNavigationSlice,
  StudioRightDockSlice,
  StudioThemeLayoutSlice,
} from "./types";

export const StudioContext = createContext<StudioContextValue | null>(null);
export const StudioAuthContext = createContext<StudioAuthSlice | null>(null);
export const StudioConnectionContext =
  createContext<StudioConnectionSlice | null>(null);
export const StudioThemeLayoutContext =
  createContext<StudioThemeLayoutSlice | null>(null);
export const StudioNavigationContext =
  createContext<StudioNavigationSlice | null>(null);
export const StudioDataCachesContext =
  createContext<StudioDataCachesSlice | null>(null);
export const StudioRightDockContext =
  createContext<StudioRightDockSlice | null>(null);

export function useOptionalStudio(): StudioContextValue | null {
  return useContext(StudioContext);
}

export function useStudio(): StudioContextValue {
  const ctx = useContext(StudioContext);
  if (!ctx) {
    throw new Error("useStudio must be used inside StudioProvider");
  }
  return ctx;
}

export function useOptionalStudioAuth(): StudioAuthSlice | null {
  const slice = useContext(StudioAuthContext);
  if (slice !== null) return slice;
  return use(StudioContext);
}

export function useStudioAuth(): StudioAuthSlice {
  const ctx = useOptionalStudioAuth();
  if (!ctx) {
    throw new Error("useStudioAuth must be used inside StudioProvider");
  }
  return ctx;
}

export function useOptionalStudioConnection(): StudioConnectionSlice | null {
  const slice = useContext(StudioConnectionContext);
  if (slice !== null) return slice;
  return use(StudioContext);
}

export function useStudioConnection(): StudioConnectionSlice {
  const ctx = useOptionalStudioConnection();
  if (!ctx) {
    throw new Error("useStudioConnection must be used inside StudioProvider");
  }
  return ctx;
}

export function useOptionalStudioThemeLayout(): StudioThemeLayoutSlice | null {
  const slice = useContext(StudioThemeLayoutContext);
  if (slice !== null) return slice;
  return use(StudioContext);
}

export function useStudioThemeLayout(): StudioThemeLayoutSlice {
  const ctx = useOptionalStudioThemeLayout();
  if (!ctx) {
    throw new Error("useStudioThemeLayout must be used inside StudioProvider");
  }
  return ctx;
}

export function useOptionalStudioNavigation(): StudioNavigationSlice | null {
  const slice = useContext(StudioNavigationContext);
  if (slice !== null) return slice;
  return use(StudioContext);
}

export function useStudioNavigation(): StudioNavigationSlice {
  const ctx = useOptionalStudioNavigation();
  if (!ctx) {
    throw new Error("useStudioNavigation must be used inside StudioProvider");
  }
  return ctx;
}

export function useOptionalStudioDataCaches(): StudioDataCachesSlice | null {
  const slice = useContext(StudioDataCachesContext);
  if (slice !== null) return slice;
  return use(StudioContext);
}

export function useStudioDataCaches(): StudioDataCachesSlice {
  const ctx = useOptionalStudioDataCaches();
  if (!ctx) {
    throw new Error("useStudioDataCaches must be used inside StudioProvider");
  }
  return ctx;
}

export function useOptionalStudioRightDock(): StudioRightDockSlice | null {
  const slice = useContext(StudioRightDockContext);
  if (slice !== null) return slice;
  return use(StudioContext);
}

export function useStudioRightDock(): StudioRightDockSlice {
  const ctx = useOptionalStudioRightDock();
  if (!ctx) {
    throw new Error("useStudioRightDock must be used inside StudioProvider");
  }
  return ctx;
}
