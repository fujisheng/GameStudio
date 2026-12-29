import { useEffect, useRef, type RefObject } from "react";
import { dismissMobileKeyboard } from "../runtime";

export interface UseSwipeDismissKeyboardOptions {
  enabled?: boolean;
  thresholdPx?: number;
  onDismiss?: () => void;
}

function isEditableFocused(): boolean {
  if (typeof document === "undefined") return false;
  const active = document.activeElement as HTMLElement | null;
  if (!active) return false;
  const tag = active.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    active.isContentEditable
  );
}

/**
 * Reusable mobile gesture hook for Phase A/B chat streams:
 * dragging downward on a scrollable container blurs the focused input and
 * calls Capacitor `Keyboard.hide()` gracefully when native.
 */
export function useSwipeDismissKeyboard(
  containerRef: RefObject<HTMLElement | null>,
  options?: UseSwipeDismissKeyboardOptions,
): void {
  const enabled = options?.enabled ?? true;
  const thresholdPx = options?.thresholdPx ?? 36;
  const onDismissRef = useRef(options?.onDismiss);
  onDismissRef.current = options?.onDismiss;

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    const el = containerRef.current;
    if (!el) return;

    let startX = 0;
    let startY = 0;
    let tracking = false;
    let dismissedForGesture = false;

    const onTouchStart = (ev: TouchEvent) => {
      const touch = ev.touches[0];
      if (!touch) {
        tracking = false;
        return;
      }
      startX = touch.clientX;
      startY = touch.clientY;
      tracking = true;
      dismissedForGesture = false;
    };

    const onTouchMove = (ev: TouchEvent) => {
      if (!tracking || dismissedForGesture) return;
      const touch = ev.touches[0];
      if (!touch) return;
      const dy = touch.clientY - startY;
      const dx = Math.abs(touch.clientX - startX);
      const keyboardOpen =
        typeof document !== "undefined" &&
        document.documentElement.dataset.keyboardOpen === "true";
      if (!keyboardOpen && !isEditableFocused()) return;
      if (dy >= thresholdPx && dy > dx * 1.2) {
        dismissedForGesture = true;
        dismissMobileKeyboard();
        onDismissRef.current?.();
      }
    };

    const onTouchEnd = () => {
      tracking = false;
      dismissedForGesture = false;
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: true });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchEnd, { passive: true });

    return () => {
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [containerRef, enabled, thresholdPx]);
}
