import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Global restrained motion durations (ms) aligned with CSS custom properties in index.css.
 */
export const MOTION_DURATIONS = {
  instant: 90,
  fast: 150,
  base: 210,
  panel: 260,
  sheet: 280,
} as const;

export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

export type MotionPresencePhase =
  | "unmounted"
  | "entering"
  | "entered"
  | "exiting";

/**
 * Safely reads the system `prefers-reduced-motion: reduce` media query.
 */
export function getPrefersReducedMotion(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  try {
    return window.matchMedia(REDUCED_MOTION_QUERY).matches;
  } catch {
    return false;
  }
}

/**
 * Returns 0ms when reduced motion is active, otherwise the requested duration.
 */
export function getEffectiveMotionDuration(
  durationMs: number,
  reducedMotion: boolean,
): number {
  return reducedMotion ? 0 : Math.max(0, durationMs);
}

/**
 * Mirrors reduced-motion state onto `<html data-reduced-motion="...">` for CSS clamping.
 */
export function syncReducedMotionAttribute(reduced: boolean): void {
  if (typeof document === "undefined") {
    return;
  }
  document.documentElement.dataset.reducedMotion = reduced ? "true" : "false";
}

/**
 * Subscribes to system `prefers-reduced-motion` changes and syncs DOM state immediately.
 */
export function subscribePrefersReducedMotion(
  onChange: (reduced: boolean) => void,
): () => void {
  const initial = getPrefersReducedMotion();
  syncReducedMotionAttribute(initial);

  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return () => undefined;
  }

  let mql: MediaQueryList;
  try {
    mql = window.matchMedia(REDUCED_MOTION_QUERY);
  } catch {
    return () => undefined;
  }

  const handleChange = (event: MediaQueryListEvent) => {
    const next = Boolean(event.matches);
    syncReducedMotionAttribute(next);
    onChange(next);
  };

  if (typeof mql.addEventListener === "function") {
    mql.addEventListener("change", handleChange);
    return () => {
      mql.removeEventListener("change", handleChange);
    };
  }

  if (typeof mql.addListener === "function") {
    mql.addListener(handleChange);
    return () => {
      mql.removeListener(handleChange);
    };
  }

  return () => undefined;
}

/**
 * Reactive React hook tracking `prefers-reduced-motion: reduce`.
 */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() =>
    getPrefersReducedMotion(),
  );

  useEffect(() => {
    setReduced(getPrefersReducedMotion());
    return subscribePrefersReducedMotion(setReduced);
  }, []);

  return reduced;
}

/**
 * Two-frame enter / timed exit presence state machine for CSS transitions.
 * Immediately mounts/unmounts without delay when `prefers-reduced-motion` is enabled.
 */
export function useAnimatedPresence(
  open: boolean,
  exitDurationMs: number = MOTION_DURATIONS.panel,
): {
  mounted: boolean;
  phase: MotionPresencePhase;
  reducedMotion: boolean;
} {
  const reducedMotion = usePrefersReducedMotion();
  const [phase, setPhase] = useState<MotionPresencePhase>(() =>
    open ? (reducedMotion ? "entered" : "entering") : "unmounted",
  );

  const raf1Ref = useRef<number | null>(null);
  const raf2Ref = useRef<number | null>(null);
  const enterTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const phaseRef = useRef<MotionPresencePhase>(phase);
  phaseRef.current = phase;

  const clearEnterSchedule = useCallback(() => {
    if (
      typeof window !== "undefined" &&
      typeof window.cancelAnimationFrame === "function"
    ) {
      if (raf1Ref.current !== null) {
        window.cancelAnimationFrame(raf1Ref.current);
      }
      if (raf2Ref.current !== null) {
        window.cancelAnimationFrame(raf2Ref.current);
      }
    }
    raf1Ref.current = null;
    raf2Ref.current = null;
    if (enterTimerRef.current !== null) {
      clearTimeout(enterTimerRef.current);
      enterTimerRef.current = null;
    }
  }, []);

  const clearExitSchedule = useCallback(() => {
    if (exitTimerRef.current !== null) {
      clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearEnterSchedule();
      clearExitSchedule();
    };
  }, [clearEnterSchedule, clearExitSchedule]);

  useEffect(() => {
    if (open) {
      clearExitSchedule();
      if (reducedMotion) {
        clearEnterSchedule();
        setPhase("entered");
        return;
      }
      if (phaseRef.current === "exiting") {
        clearEnterSchedule();
        setPhase("entered");
        return;
      }
      if (phaseRef.current === "unmounted" || phaseRef.current === "entering") {
        setPhase("entering");
        clearEnterSchedule();
        if (
          typeof window !== "undefined" &&
          typeof window.requestAnimationFrame === "function"
        ) {
          raf1Ref.current = window.requestAnimationFrame(() => {
            raf1Ref.current = null;
            raf2Ref.current = window.requestAnimationFrame(() => {
              raf2Ref.current = null;
              if (enterTimerRef.current !== null) {
                clearTimeout(enterTimerRef.current);
                enterTimerRef.current = null;
              }
              setPhase("entered");
            });
          });
          // Bounded safety fallback in case rAF is paused (e.g. occluded window on macOS).
          enterTimerRef.current = setTimeout(() => {
            enterTimerRef.current = null;
            if (
              typeof window !== "undefined" &&
              typeof window.cancelAnimationFrame === "function"
            ) {
              if (raf1Ref.current !== null) window.cancelAnimationFrame(raf1Ref.current);
              if (raf2Ref.current !== null) window.cancelAnimationFrame(raf2Ref.current);
            }
            raf1Ref.current = null;
            raf2Ref.current = null;
            setPhase("entered");
          }, 64);
        } else {
          enterTimerRef.current = setTimeout(() => {
            enterTimerRef.current = null;
            setPhase("entered");
          }, 16);
        }
      }
      return;
    }

    clearEnterSchedule();
    if (phaseRef.current === "unmounted") {
      return;
    }
    if (reducedMotion || exitDurationMs <= 0) {
      clearExitSchedule();
      setPhase("unmounted");
      return;
    }
    setPhase("exiting");
    clearExitSchedule();
    exitTimerRef.current = setTimeout(() => {
      exitTimerRef.current = null;
      setPhase("unmounted");
    }, exitDurationMs);
  }, [
    open,
    reducedMotion,
    exitDurationMs,
    clearEnterSchedule,
    clearExitSchedule,
  ]);

  return {
    mounted: phase !== "unmounted",
    phase,
    reducedMotion,
  };
}
