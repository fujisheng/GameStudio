import { useEffect, useRef, useState, type RefObject } from "react";
import type { UnityNativeSurfaceInfo } from "@gamestudio/protocol";
import {
  attachUnityNativeSurface,
  detachUnityNativeSurface,
  isConnectedToLocalDesktopServer,
  updateUnityNativeSurfaceRect,
  type UnityNativeSurfaceCapabilities,
  type UnityNativeSurfaceOverlay,
  type UnityNativeSurfaceRect,
} from "../../runtime";

const OVERLAY_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"], [data-gs-overlay="true"]';

export interface UseUnityNativeSurfaceParams {
  slotRef: RefObject<HTMLElement | null>;
  active: boolean;
  surface: UnityNativeSurfaceInfo | null | undefined;
  capabilities: UnityNativeSurfaceCapabilities | null;
  overlay?: UnityNativeSurfaceOverlay | null;
  layoutKey?: string | number | boolean;
  onAttachError?: (message: string) => void;
}

export interface UseUnityNativeSurfaceResult {
  attached: boolean;
  overlayBlocked: boolean;
}

function hasBlockingOverlay(): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  if (document.hidden || document.visibilityState === "hidden") {
    return true;
  }
  return document.querySelector(OVERLAY_SELECTOR) !== null;
}

function computeSlotRect(
  el: HTMLElement | null,
  overlayBlocked: boolean,
  overlay?: UnityNativeSurfaceOverlay | null,
): UnityNativeSurfaceRect {
  const dpr =
    typeof window !== "undefined" &&
    Number.isFinite(window.devicePixelRatio) &&
    window.devicePixelRatio > 0
      ? window.devicePixelRatio
      : 1;
  if (!el) {
    return {
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      dpr,
      visible: false,
      ...(overlay ? { overlay } : {}),
    };
  }
  const r = el.getBoundingClientRect();
  const x = Number.isFinite(r.left) ? r.left : 0;
  const y = Number.isFinite(r.top) ? r.top : 0;
  const width = Number.isFinite(r.width) ? Math.max(0, r.width) : 0;
  const height = Number.isFinite(r.height) ? Math.max(0, r.height) : 0;
  const visible = !overlayBlocked && width > 0 && height > 0;
  return { x, y, width, height, dpr, visible, ...(overlay ? { overlay } : {}) };
}

function overlaysEqual(
  a?: UnityNativeSurfaceOverlay | null,
  b?: UnityNativeSurfaceOverlay | null,
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.cornerRadius === b.cornerRadius &&
    a.cutoutKind === b.cutoutKind &&
    a.cutoutX === b.cutoutX &&
    a.cutoutY === b.cutoutY &&
    a.cutoutW === b.cutoutW &&
    a.cutoutH === b.cutoutH &&
    a.cutoutRadius === b.cutoutRadius &&
    a.showSafeArea === b.showSafeArea &&
    a.safeTop === b.safeTop &&
    a.safeBottom === b.safeBottom &&
    a.safeLeft === b.safeLeft &&
    a.safeRight === b.safeRight
  );
}

function rectsEqual(
  a: UnityNativeSurfaceRect | null,
  b: UnityNativeSurfaceRect,
): boolean {
  if (!a) return false;
  return (
    a.x === b.x &&
    a.y === b.y &&
    a.width === b.width &&
    a.height === b.height &&
    a.dpr === b.dpr &&
    a.visible === b.visible &&
    overlaysEqual(a.overlay, b.overlay)
  );
}

function buildSurfaceKey(surface: UnityNativeSurfaceInfo): string {
  return [
    surface.kind,
    surface.surfaceId ?? "",
    surface.secondarySurfaceId ?? "",
    surface.activeSlot ?? "",
    surface.sharedName ?? "",
    surface.width,
    surface.height,
    surface.pixelFormat,
    surface.flippedY ? 1 : 0,
    surface.generation,
    surface.pid,
  ].join("|");
}

/**
 * Synchronizes a local Tauri zero-copy native Unity surface (IOSurface / DXGI)
 * with a transparent DOM slot, auto-hiding immediately whenever modals,
 * popovers, menus, listboxes, or document visibility hide the slot, and always
 * detaching on deactivation or unmount.
 */
export function useUnityNativeSurface({
  slotRef,
  active,
  surface,
  capabilities,
  overlay,
  layoutKey,
  onAttachError,
}: UseUnityNativeSurfaceParams): UseUnityNativeSurfaceResult {
  const [attached, setAttached] = useState(false);
  const [overlayBlocked, setOverlayBlocked] = useState(() => hasBlockingOverlay());

  const shouldAttach =
    active &&
    isConnectedToLocalDesktopServer() &&
    Boolean(capabilities?.supported) &&
    Boolean(surface);

  const surfaceKey = surface ? buildSurfaceKey(surface) : null;

  const surfaceRef = useRef(surface);
  const overlayRef = useRef(overlay);
  const shouldAttachRef = useRef(shouldAttach);
  const attachedRef = useRef(false);
  const attachInFlightRef = useRef(false);
  const attachSeqRef = useRef(0);
  const lastAttemptedSurfaceKeyRef = useRef<string | null>(null);
  const lastSentRectRef = useRef<UnityNativeSurfaceRect | null>(null);
  const lastBlockedRef = useRef<boolean>(overlayBlocked);
  const onAttachErrorRef = useRef(onAttachError);
  const attemptAttachRef = useRef<() => void>(() => {});
  const sendRectUpdateRef = useRef<(nextRect: UnityNativeSurfaceRect) => void>(() => {});

  surfaceRef.current = surface;
  overlayRef.current = overlay;
  shouldAttachRef.current = shouldAttach;
  onAttachErrorRef.current = onAttachError;

  sendRectUpdateRef.current = (nextRect: UnityNativeSurfaceRect) => {
    const sentSurfaceKey = lastAttemptedSurfaceKeyRef.current;
    lastSentRectRef.current = nextRect;
    void updateUnityNativeSurfaceRect(nextRect).then((ok) => {
      if (
        nextRect.visible &&
        !ok &&
        shouldAttachRef.current &&
        !attachInFlightRef.current &&
        rectsEqual(lastSentRectRef.current, nextRect) &&
        lastAttemptedSurfaceKeyRef.current === sentSurfaceKey
      ) {
        attachedRef.current = false;
        lastAttemptedSurfaceKeyRef.current = null;
        lastSentRectRef.current = null;
        setAttached(false);
        attemptAttachRef.current();
      }
    });
  };

  attemptAttachRef.current = () => {
    const currentSurface = surfaceRef.current;
    if (!shouldAttachRef.current || !currentSurface) {
      return;
    }
    const nextSurfaceKey = buildSurfaceKey(currentSurface);
    if (lastAttemptedSurfaceKeyRef.current === nextSurfaceKey) {
      return;
    }

    const blocked = hasBlockingOverlay();
    lastBlockedRef.current = blocked;
    setOverlayBlocked(blocked);

    const rect = computeSlotRect(slotRef.current, blocked, overlayRef.current);
    lastAttemptedSurfaceKeyRef.current = nextSurfaceKey;
    lastSentRectRef.current = rect;

    const seq = ++attachSeqRef.current;
    attachInFlightRef.current = true;

    void attachUnityNativeSurface(currentSurface, rect).then((res) => {
      if (seq === attachSeqRef.current) {
        attachInFlightRef.current = false;
      }
      if (!shouldAttachRef.current) {
        if (res?.ok) {
          void detachUnityNativeSurface();
        }
        return;
      }
      if (seq !== attachSeqRef.current) {
        return;
      }
      if (res?.ok) {
        attachedRef.current = true;
        setAttached(true);
        const latestBlocked = hasBlockingOverlay();
        if (latestBlocked !== lastBlockedRef.current) {
          lastBlockedRef.current = latestBlocked;
          setOverlayBlocked(latestBlocked);
        }
        const latestRect = computeSlotRect(slotRef.current, latestBlocked, overlayRef.current);
        if (!rectsEqual(lastSentRectRef.current, latestRect)) {
          sendRectUpdateRef.current(latestRect);
        }
        return;
      }
      if (res && !res.ok) {
        onAttachErrorRef.current?.(res.message ?? "本地原生画面挂载失败");
      }
    });
  };

  // Effect 1: Observe slot geometry and blocking overlays while eligible, and guarantee detach on exit/unmount.
  useEffect(() => {
    if (!shouldAttach) {
      if (attachedRef.current || attachInFlightRef.current) {
        attachedRef.current = false;
        attachInFlightRef.current = false;
        lastAttemptedSurfaceKeyRef.current = null;
        lastSentRectRef.current = null;
        setAttached(false);
        void detachUnityNativeSurface();
      } else {
        lastAttemptedSurfaceKeyRef.current = null;
      }
      return;
    }

    let rafId: number | null = null;
    let delayedSyncTimer: number | null = null;

    const pushRectNow = () => {
      const blocked = hasBlockingOverlay();
      if (blocked !== lastBlockedRef.current) {
        lastBlockedRef.current = blocked;
        setOverlayBlocked(blocked);
      }
      if (!attachedRef.current) {
        return;
      }
      const nextRect = computeSlotRect(slotRef.current, blocked, overlayRef.current);
      if (rectsEqual(lastSentRectRef.current, nextRect)) {
        return;
      }
      sendRectUpdateRef.current(nextRect);
    };

    const scheduleRectSync = () => {
      if (rafId !== null) {
        return;
      }
      if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          pushRectNow();
        });
      } else {
        rafId = globalThis.setTimeout(() => {
          rafId = null;
          pushRectNow();
        }, 16) as unknown as number;
      }
    };

    const cancelScheduledSync = () => {
      if (delayedSyncTimer !== null) {
        globalThis.clearTimeout(delayedSyncTimer);
        delayedSyncTimer = null;
      }
      if (rafId === null) {
        return;
      }
      if (typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(rafId);
      } else {
        globalThis.clearTimeout(rafId);
      }
      rafId = null;
    };

    const handleLayoutTransition = () => {
      lastSentRectRef.current = null;
      scheduleRectSync();
      if (delayedSyncTimer !== null) {
        globalThis.clearTimeout(delayedSyncTimer);
      }
      delayedSyncTimer = globalThis.setTimeout(() => {
        delayedSyncTimer = null;
        if (!disposed) {
          pushRectNow();
        }
      }, 200) as unknown as number;
    };

    let overlayCheckPending = false;
    let disposed = false;
    const handleOverlayCheck = () => {
      if (overlayCheckPending || disposed) return;
      overlayCheckPending = true;
      queueMicrotask(() => {
        overlayCheckPending = false;
        if (disposed) return;
        const blocked = hasBlockingOverlay();
        if (blocked !== lastBlockedRef.current) {
          cancelScheduledSync();
          pushRectNow();
        }
      });
    };

    const handleScroll = (ev: Event) => {
      const target = ev.target;
      if (
        target === document ||
        target === window ||
        (target instanceof Node && slotRef.current && target.contains(slotRef.current))
      ) {
        scheduleRectSync();
      }
    };

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && slotRef.current) {
      resizeObserver = new ResizeObserver(() => {
        scheduleRectSync();
      });
      resizeObserver.observe(slotRef.current);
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
      window.addEventListener("resize", scheduleRectSync);
      window.addEventListener("orientationchange", handleLayoutTransition);
      window.addEventListener("scroll", handleScroll, true);
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleOverlayCheck);
      document.addEventListener("fullscreenchange", handleLayoutTransition);
      document.addEventListener("webkitfullscreenchange", handleLayoutTransition);
    }

    return () => {
      disposed = true;
      cancelScheduledSync();
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      if (typeof window !== "undefined") {
        window.removeEventListener("resize", scheduleRectSync);
        window.removeEventListener("orientationchange", handleLayoutTransition);
        window.removeEventListener("scroll", handleScroll, true);
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleOverlayCheck);
        document.removeEventListener("fullscreenchange", handleLayoutTransition);
        document.removeEventListener("webkitfullscreenchange", handleLayoutTransition);
      }
      if (attachedRef.current || attachInFlightRef.current) {
        attachedRef.current = false;
        attachInFlightRef.current = false;
        lastAttemptedSurfaceKeyRef.current = null;
        lastSentRectRef.current = null;
        setAttached(false);
        void detachUnityNativeSurface();
      } else {
        lastAttemptedSurfaceKeyRef.current = null;
      }
    };
  }, [shouldAttach, slotRef]);

  // Effect 2: Attach or hot-update the surface descriptor without detaching on double-buffer slot flips.
  // Key strictly on surfaceKey (not object identity) so repeated WS state frames never retry in-flight/failed attaches.
  useEffect(() => {
    if (!shouldAttach || !surfaceKey) {
      return;
    }
    attemptAttachRef.current();
  }, [shouldAttach, surfaceKey, slotRef]);

  // Effect 3: Push device overlay updates (corner radius, cutout, safe-area guide) without reattaching IOSurface.
  const overlayKey = overlay
    ? [
        overlay.cornerRadius,
        overlay.cutoutKind,
        overlay.cutoutX,
        overlay.cutoutY,
        overlay.cutoutW,
        overlay.cutoutH,
        overlay.cutoutRadius,
        overlay.showSafeArea ? 1 : 0,
        overlay.safeTop,
        overlay.safeBottom,
        overlay.safeLeft,
        overlay.safeRight,
      ].join("|")
    : "none";

  useEffect(() => {
    if (!shouldAttach || !attachedRef.current) {
      return;
    }
    const nextRect = computeSlotRect(
      slotRef.current,
      lastBlockedRef.current,
      overlayRef.current,
    );
    if (!rectsEqual(lastSentRectRef.current, nextRect)) {
      sendRectUpdateRef.current(nextRect);
    }
  }, [overlayKey, shouldAttach, slotRef]);

  // Effect 4: Force rect resync across CSS-only layout shifts (such as preview fullscreen toggle).
  useEffect(() => {
    if (!shouldAttach || !attachedRef.current) {
      return;
    }
    let cancelled = false;
    let raf1: number | null = null;
    let raf2: number | null = null;
    const syncNow = () => {
      if (cancelled || !shouldAttachRef.current || !attachedRef.current) {
        return;
      }
      lastSentRectRef.current = null;
      const blocked = hasBlockingOverlay();
      if (blocked !== lastBlockedRef.current) {
        lastBlockedRef.current = blocked;
        setOverlayBlocked(blocked);
      }
      const nextRect = computeSlotRect(
        slotRef.current,
        blocked,
        overlayRef.current,
      );
      sendRectUpdateRef.current(nextRect);
    };
    syncNow();
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      raf1 = window.requestAnimationFrame(() => {
        raf1 = null;
        raf2 = window.requestAnimationFrame(() => {
          raf2 = null;
          syncNow();
        });
      });
    }
    const timer = globalThis.setTimeout(syncNow, 200);
    return () => {
      cancelled = true;
      if (raf1 !== null && typeof window !== "undefined") window.cancelAnimationFrame(raf1);
      if (raf2 !== null && typeof window !== "undefined") window.cancelAnimationFrame(raf2);
      globalThis.clearTimeout(timer);
    };
  }, [layoutKey, shouldAttach, slotRef]);

  return { attached, overlayBlocked };
}
