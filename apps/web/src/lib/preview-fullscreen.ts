import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { useBackOverlay } from "./back-overlay-registry";

interface VendorFullscreenDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface VendorFullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

const NESTED_OVERLAY_SELECTOR =
  '[role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"]';

export function getFullscreenElement(): Element | null {
  if (typeof document === "undefined") {
    return null;
  }
  const doc = document as VendorFullscreenDocument;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

export function supportsElementFullscreen(el: HTMLElement | null): boolean {
  if (!el) {
    return false;
  }
  const vendorEl = el as VendorFullscreenElement;
  return (
    typeof vendorEl.requestFullscreen === "function" ||
    typeof vendorEl.webkitRequestFullscreen === "function"
  );
}

export async function tryRequestElementFullscreen(
  el: HTMLElement | null,
): Promise<boolean> {
  if (!el) {
    return false;
  }
  const vendorEl = el as VendorFullscreenElement;
  try {
    if (typeof vendorEl.requestFullscreen === "function") {
      await vendorEl.requestFullscreen();
      return getFullscreenElement() === el;
    }
    if (typeof vendorEl.webkitRequestFullscreen === "function") {
      await vendorEl.webkitRequestFullscreen();
      return getFullscreenElement() === el;
    }
  } catch {
    return false;
  }
  return false;
}

export async function tryExitDocumentFullscreen(): Promise<void> {
  if (typeof document === "undefined") {
    return;
  }
  const doc = document as VendorFullscreenDocument;
  try {
    if (typeof doc.exitFullscreen === "function") {
      await doc.exitFullscreen();
    } else if (typeof doc.webkitExitFullscreen === "function") {
      await doc.webkitExitFullscreen();
    }
  } catch {
    // ignore exit rejection when browser already left fullscreen
  }
}

export interface UsePreviewFullscreenResult {
  isFullscreen: boolean;
  isNativeFullscreen: boolean;
  enterFullscreen: () => Promise<void>;
  exitFullscreen: () => Promise<void>;
  toggleFullscreen: () => Promise<void>;
}

/**
 * Unified fullscreen controller for the preview stage:
 * - Attempts native Fullscreen API (`element.requestFullscreen`) when supported.
 * - Falls back seamlessly to CSS `fixed inset-0` full-viewport theater mode on
 *   iOS Safari / Capacitor WKWebView or whenever `requestFullscreen` rejects.
 * - Syncs with `fullscreenchange`, Escape key, and mobile hardware back stack.
 */
export function usePreviewFullscreen(
  targetRef: RefObject<HTMLElement | null>,
): UsePreviewFullscreenResult {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const nativeActiveRef = useRef(false);
  const isFullscreenRef = useRef(false);
  const mountedRef = useRef(true);

  isFullscreenRef.current = isFullscreen;

  const exitFullscreen = useCallback(async () => {
    const hadNative = nativeActiveRef.current;
    nativeActiveRef.current = false;
    isFullscreenRef.current = false;
    if (mountedRef.current) {
      setIsFullscreen(false);
      setIsNativeFullscreen(false);
    }
    const activeEl = getFullscreenElement();
    if (activeEl && (hadNative || activeEl === targetRef.current)) {
      await tryExitDocumentFullscreen();
    }
  }, [targetRef]);

  const enterFullscreen = useCallback(async () => {
    const el = targetRef.current;
    isFullscreenRef.current = true;
    if (mountedRef.current) {
      setIsFullscreen(true);
    }
    const enteredNative = await tryRequestElementFullscreen(el);
    if (!mountedRef.current) {
      if (enteredNative) {
        await tryExitDocumentFullscreen();
      }
      return;
    }
    if (!isFullscreenRef.current) {
      if (enteredNative) {
        await tryExitDocumentFullscreen();
      }
      return;
    }
    nativeActiveRef.current = enteredNative;
    setIsNativeFullscreen(enteredNative);
  }, [targetRef]);

  const toggleFullscreen = useCallback(async () => {
    if (isFullscreenRef.current) {
      await exitFullscreen();
    } else {
      await enterFullscreen();
    }
  }, [enterFullscreen, exitFullscreen]);

  // Keep state synced with external native fullscreen changes (e.g., browser Esc / macOS button).
  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }
    const handleFullscreenChange = () => {
      const current = getFullscreenElement();
      const target = targetRef.current;
      if (current && target && current === target) {
        nativeActiveRef.current = true;
        isFullscreenRef.current = true;
        setIsFullscreen(true);
        setIsNativeFullscreen(true);
        return;
      }
      if (!current && nativeActiveRef.current) {
        nativeActiveRef.current = false;
        isFullscreenRef.current = false;
        setIsFullscreen(false);
        setIsNativeFullscreen(false);
      }
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    document.addEventListener("webkitfullscreenchange", handleFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", handleFullscreenChange);
    };
  }, [targetRef]);

  // Escape exits fullscreen cleanly unless a nested menu/listbox/dialog consumes it first.
  useEffect(() => {
    if (!isFullscreen || typeof window === "undefined") {
      return;
    }
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || ev.defaultPrevented) {
        return;
      }
      const target = targetRef.current;
      if (target && target.querySelector(NESTED_OVERLAY_SELECTOR)) {
        return;
      }
      ev.preventDefault();
      ev.stopPropagation();
      void exitFullscreen();
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [exitFullscreen, isFullscreen, targetRef]);

  // Mark document root so CSS can disable ancestor layout containment/overflow while fullscreen.
  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }
    const root = document.documentElement;
    if (isFullscreen) {
      root.dataset.gsPreviewFullscreen = "true";
      return () => {
        delete root.dataset.gsPreviewFullscreen;
      };
    }
    delete root.dataset.gsPreviewFullscreen;
    return undefined;
  }, [isFullscreen]);

  // Register with mobile/Capacitor hardware back-navigation stack.
  useBackOverlay(
    isFullscreen,
    () => {
      void exitFullscreen();
    },
    "preview-fullscreen",
  );

  // Clean up on unmount.
  useEffect(() => {
    mountedRef.current = true;
    const target = targetRef.current;
    return () => {
      mountedRef.current = false;
      if (typeof document !== "undefined") {
        delete document.documentElement.dataset.gsPreviewFullscreen;
      }
      const activeEl = getFullscreenElement();
      if (activeEl && (nativeActiveRef.current || activeEl === target)) {
        nativeActiveRef.current = false;
        void tryExitDocumentFullscreen();
      }
    };
  }, [targetRef]);

  return {
    isFullscreen,
    isNativeFullscreen,
    enterFullscreen,
    exitFullscreen,
    toggleFullscreen,
  };
}
