import { useEffect, useId, useRef } from "react";

interface BackOverlayEntry {
  id: string;
  handler: () => void;
}

const overlayStack: BackOverlayEntry[] = [];
const overlayListeners = new Set<() => void>();

function notifyOverlayChange(): void {
  for (const listener of overlayListeners) {
    try {
      listener();
    } catch {
      // 忽略订阅者异常
    }
  }
}

/**
 * Registers an active transient overlay/modal/sheet into the LIFO back-navigation stack.
 * When the user presses hardware back, browser back, or swipe back, the topmost overlay is closed first.
 */
export function registerBackOverlay(
  id: string,
  handler: () => void,
): () => void {
  const existingIdx = overlayStack.findIndex((entry) => entry.id === id);
  if (existingIdx >= 0) {
    overlayStack.splice(existingIdx, 1);
  }
  overlayStack.push({ id, handler });
  notifyOverlayChange();

  let disposed = false;
  return () => {
    if (disposed) {
      return;
    }
    disposed = true;
    const idx = overlayStack.findIndex((entry) => entry.id === id);
    if (idx >= 0) {
      overlayStack.splice(idx, 1);
      notifyOverlayChange();
    }
  };
}

/** Returns true when at least one registered transient overlay is currently active. */
export function hasActiveBackOverlay(): boolean {
  return overlayStack.length > 0;
}

/** Closes the topmost active overlay (LIFO) and returns true if an overlay handled the back action. */
export function consumeTopBackOverlay(): boolean {
  const top = overlayStack[overlayStack.length - 1];
  if (!top) {
    return false;
  }
  top.handler();
  return true;
}

/** Subscribes to changes in the overlay stack (used by navigation shell state refs). */
export function subscribeBackOverlays(listener: () => void): () => void {
  overlayListeners.add(listener);
  return () => {
    overlayListeners.delete(listener);
  };
}

/** Clears all overlays (test-only helper). */
export function resetBackOverlayRegistryForTests(): void {
  if (overlayStack.length === 0) {
    return;
  }
  overlayStack.length = 0;
  notifyOverlayChange();
}

/** React hook that binds an active modal/overlay/lightbox to the global LIFO back stack. */
export function useBackOverlay(
  active: boolean,
  onClose: () => void,
  idPrefix = "overlay",
): void {
  const reactId = useId();
  const overlayId = `${idPrefix}:${reactId}`;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!active) {
      return;
    }
    return registerBackOverlay(overlayId, () => {
      onCloseRef.current();
    });
  }, [active, overlayId]);
}
