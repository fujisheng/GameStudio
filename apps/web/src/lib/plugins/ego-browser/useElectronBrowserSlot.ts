import { useEffect, useRef, useState, type RefObject } from "react";
import {
  freezeElectronBrowserForOverlay,
  restoreElectronBrowserFromOverlay,
  setElectronBrowserDevTools,
  setElectronBrowserSlotBounds,
  type ElectronBrowserSlotBounds,
} from "../../runtime";

const OVERLAY_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"], [data-gs-overlay="true"]';

let globalOverlaySeq = 0;
function nextOverlaySeq(): number {
  globalOverlaySeq += 1;
  return globalOverlaySeq;
}

function hasBlockingOverlay(): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  if (document.hidden || document.visibilityState === "hidden") {
    return true;
  }
  const nodes = document.querySelectorAll(OVERLAY_SELECTOR);
  for (let i = 0; i < nodes.length; i += 1) {
    const el = nodes[i];
    if (!el) continue;
    if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") {
        continue;
      }
    }
    return true;
  }
  return false;
}

function computeSlotBounds(
  el: HTMLElement | null,
  visible: boolean,
  borderRadius: number,
): ElectronBrowserSlotBounds {
  if (!el) {
    return { x: 0, y: 0, width: 0, height: 0, borderRadius, visible: false };
  }
  const r = el.getBoundingClientRect();
  const x = Number.isFinite(r.left) ? r.left : 0;
  const y = Number.isFinite(r.top) ? r.top : 0;
  const width = Number.isFinite(r.width) ? Math.max(0, r.width) : 0;
  const height = Number.isFinite(r.height) ? Math.max(0, r.height) : 0;
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
    borderRadius,
    visible: visible && width > 0 && height > 0,
  };
}

function boundsEqual(
  a: ElectronBrowserSlotBounds | null,
  b: ElectronBrowserSlotBounds,
): boolean {
  if (!a) return false;
  return (
    a.x === b.x &&
    a.y === b.y &&
    a.width === b.width &&
    a.height === b.height &&
    (a.borderRadius ?? 0) === (b.borderRadius ?? 0) &&
    a.visible === b.visible
  );
}

export interface UseElectronBrowserSlotParams {
  enabled: boolean;
  active: boolean;
  slotRef: RefObject<HTMLElement | null>;
  devToolsSlotRef: RefObject<HTMLElement | null>;
  devToolsOpen: boolean;
  borderRadius?: number;
}

export interface UseElectronBrowserSlotResult {
  overlayBlocked: boolean;
  frozenDataUrl: string | null;
}

/**
 * Synchronizes the right-dock browser DOM slot and embedded DevTools slot with
 * Electron main-process native WebContentsViews, freezing via capturePage()
 * whenever UI modals/popovers/menus/document visibility overlap the slot.
 */
export function useElectronBrowserSlot({
  enabled,
  active,
  slotRef,
  devToolsSlotRef,
  devToolsOpen,
  borderRadius = 10,
}: UseElectronBrowserSlotParams): UseElectronBrowserSlotResult {
  const [overlayBlocked, setOverlayBlocked] = useState(() => hasBlockingOverlay());
  const [frozenDataUrl, setFrozenDataUrl] = useState<string | null>(null);

  const lastSlotBoundsRef = useRef<ElectronBrowserSlotBounds | null>(null);
  const lastDtBoundsRef = useRef<ElectronBrowserSlotBounds | null>(null);
  const lastBlockedRef = useRef<boolean>(overlayBlocked);
  const lastSentSeqRef = useRef(0);
  const devToolsOpenRef = useRef(devToolsOpen);
  devToolsOpenRef.current = devToolsOpen;

  useEffect(() => {
    if (!enabled || !active) {
      lastBlockedRef.current = false;
      setOverlayBlocked(false);
      lastSlotBoundsRef.current = null;
      lastDtBoundsRef.current = null;
      setFrozenDataUrl(null);
      if (enabled) {
        void setElectronBrowserSlotBounds({
          x: 0,
          y: 0,
          width: 0,
          height: 0,
          borderRadius,
          visible: false,
        });
        void setElectronBrowserDevTools(false);
      }
      return;
    }

    let rafId: number | null = null;
    let disposed = false;

    const pushBoundsNow = () => {
      if (disposed) return;
      const blocked = hasBlockingOverlay();
      const prevBlocked = lastBlockedRef.current;

      if (blocked !== prevBlocked) {
        lastBlockedRef.current = blocked;
        setOverlayBlocked(blocked);
        const seq = nextOverlaySeq();
        lastSentSeqRef.current = seq;
        if (blocked) {
          void freezeElectronBrowserForOverlay(seq).then((res) => {
            if (!disposed && seq === lastSentSeqRef.current && res?.ok && res.dataUrl) {
              setFrozenDataUrl(res.dataUrl);
            }
          });
        } else {
          setFrozenDataUrl(null);
          const restoredBounds = computeSlotBounds(slotRef.current, true, borderRadius);
          lastSlotBoundsRef.current = restoredBounds;
          void restoreElectronBrowserFromOverlay(seq, restoredBounds);
        }
      }

      if (!blocked) {
        const nextBounds = computeSlotBounds(slotRef.current, true, borderRadius);
        if (!boundsEqual(lastSlotBoundsRef.current, nextBounds)) {
          lastSlotBoundsRef.current = nextBounds;
          void setElectronBrowserSlotBounds(nextBounds);
        }
      }

      if (devToolsOpenRef.current) {
        const nextDtBounds = computeSlotBounds(devToolsSlotRef.current, !blocked, 0);
        if (!boundsEqual(lastDtBoundsRef.current, nextDtBounds)) {
          lastDtBoundsRef.current = nextDtBounds;
          void setElectronBrowserDevTools(true, nextDtBounds);
        }
      }
    };

    const scheduleSync = () => {
      if (rafId !== null) return;
      if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          pushBoundsNow();
        });
      } else {
        rafId = globalThis.setTimeout(() => {
          rafId = null;
          pushBoundsNow();
        }, 16) as unknown as number;
      }
    };

    const cancelSync = () => {
      if (rafId === null) return;
      if (typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(rafId);
      } else {
        globalThis.clearTimeout(rafId);
      }
      rafId = null;
    };

    let overlayCheckPending = false;
    const handleOverlayCheck = () => {
      if (overlayCheckPending || disposed) return;
      overlayCheckPending = true;
      queueMicrotask(() => {
        overlayCheckPending = false;
        if (disposed) return;
        const blocked = hasBlockingOverlay();
        if (blocked !== lastBlockedRef.current) {
          cancelSync();
          pushBoundsNow();
        }
      });
    };

    const handleWindowFocus = () => {
      handleOverlayCheck();
      scheduleSync();
    };

    const handleScroll = (ev: Event) => {
      const target = ev.target;
      if (
        target === document ||
        target === window ||
        (target instanceof Node && slotRef.current && target.contains(slotRef.current))
      ) {
        scheduleSync();
      }
    };

    // Initial sync: always use monotonic global seq and restore atomically when unblocked
    // so remounting after an unmounted overlay never leaves main-process overlayFrozen stuck true.
    const initialBlocked = hasBlockingOverlay();
    lastBlockedRef.current = initialBlocked;
    setOverlayBlocked(initialBlocked);
    const initialSeq = nextOverlaySeq();
    lastSentSeqRef.current = initialSeq;
    if (initialBlocked) {
      void freezeElectronBrowserForOverlay(initialSeq).then((res) => {
        if (!disposed && initialSeq === lastSentSeqRef.current && res?.ok && res.dataUrl) {
          setFrozenDataUrl(res.dataUrl);
        }
      });
    } else {
      setFrozenDataUrl(null);
      const initialBounds = computeSlotBounds(slotRef.current, true, borderRadius);
      lastSlotBoundsRef.current = initialBounds;
      void restoreElectronBrowserFromOverlay(initialSeq, initialBounds);
      if (devToolsOpenRef.current) {
        const nextDtBounds = computeSlotBounds(devToolsSlotRef.current, true, 0);
        lastDtBoundsRef.current = nextDtBounds;
        void setElectronBrowserDevTools(true, nextDtBounds);
      }
    }

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(scheduleSync);
      if (slotRef.current) resizeObserver.observe(slotRef.current);
      if (devToolsSlotRef.current) resizeObserver.observe(devToolsSlotRef.current);
    }

    let mutationObserver: MutationObserver | null = null;
    if (typeof MutationObserver !== "undefined" && typeof document !== "undefined" && document.body) {
      mutationObserver = new MutationObserver(handleOverlayCheck);
      mutationObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["role", "data-gs-overlay"],
      });
    }

    if (typeof window !== "undefined") {
      window.addEventListener("resize", scheduleSync);
      window.addEventListener("focus", handleWindowFocus);
      window.addEventListener("scroll", handleScroll, true);
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleOverlayCheck);
    }

    return () => {
      disposed = true;
      cancelSync();
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      if (typeof window !== "undefined") {
        window.removeEventListener("resize", scheduleSync);
        window.removeEventListener("focus", handleWindowFocus);
        window.removeEventListener("scroll", handleScroll, true);
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleOverlayCheck);
      }
      lastBlockedRef.current = false;
      lastSlotBoundsRef.current = null;
      lastDtBoundsRef.current = null;
      void setElectronBrowserSlotBounds({
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        borderRadius,
        visible: false,
      });
      void setElectronBrowserDevTools(false);
    };
  }, [enabled, active, slotRef, devToolsSlotRef, borderRadius]);

  useEffect(() => {
    if (!enabled || !active) return;
    if (!devToolsOpen) {
      lastDtBoundsRef.current = null;
      void setElectronBrowserDevTools(false);
      return;
    }
    const pushDtBounds = () => {
      const nextDtBounds = computeSlotBounds(
        devToolsSlotRef.current,
        !lastBlockedRef.current,
        0,
      );
      lastDtBoundsRef.current = nextDtBounds;
      void setElectronBrowserDevTools(true, nextDtBounds);
    };
    pushDtBounds();
    let dtResizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && devToolsSlotRef.current) {
      dtResizeObserver = new ResizeObserver(pushDtBounds);
      dtResizeObserver.observe(devToolsSlotRef.current);
    }
    return () => {
      dtResizeObserver?.disconnect();
    };
  }, [enabled, active, devToolsOpen, devToolsSlotRef]);

  return { overlayBlocked, frozenDataUrl };
}
