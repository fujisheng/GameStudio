import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

export const DEFAULT_NEAR_BOTTOM_THRESHOLD_PX = 72;
const SCROLLABLE_SLACK_PX = 4;
const PROGRAMMATIC_LOCK_TIMEOUT_MS = 450;

export interface UseChatAutoScrollOptions {
  scrollRef: RefObject<HTMLDivElement | null>;
  innerRef?: RefObject<HTMLDivElement | null>;
  sessionKey: string;
  dataReady: boolean;
  contentVersion: string;
  tailKey?: string;
  isDetachedHistory?: boolean;
  nearBottomThresholdPx?: number;
  shouldSuppressAutoPin?: () => boolean;
  onScrollExtra?: (el: HTMLDivElement) => void;
}

export interface UseChatAutoScrollResult {
  handleScroll: () => void;
  showScrollToBottom: boolean;
  hasNewMessages: boolean;
  scrollToBottom: (behavior?: ScrollBehavior) => void;
  notifyUserSentMessage: () => void;
  pauseAutoFollow: () => void;
  isNearBottomRef: RefObject<boolean>;
}

function getPrefersReducedMotion(): boolean {
  if (typeof document !== "undefined") {
    if (document.documentElement?.getAttribute("data-reduced-motion") === "true") {
      return true;
    }
  }
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }
  return false;
}

/**
 * Shared auto-scroll & scroll-to-bottom state machine for all chat views.
 * - Instant initial pin on sessionKey switch once dataReady is true (no flash or stale scrollTop).
 * - Continuous ResizeObserver + capture-phase image load pinning while following bottom.
 * - Immediately pauses follow on upward wheel/touch/scrollbar-track gesture.
 * - Locks programmatic smooth scroll against mid-animation onScroll flicker.
 */
export function useChatAutoScroll({
  scrollRef,
  innerRef,
  sessionKey,
  dataReady,
  contentVersion,
  tailKey,
  isDetachedHistory = false,
  nearBottomThresholdPx = DEFAULT_NEAR_BOTTOM_THRESHOLD_PX,
  shouldSuppressAutoPin,
  onScrollExtra,
}: UseChatAutoScrollOptions): UseChatAutoScrollResult {
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [hasNewMessages, setHasNewMessages] = useState(false);

  const pendingInitialPinRef = useRef(true);
  const stickToBottomRef = useRef(!isDetachedHistory);
  const isNearBottomRef = useRef(!isDetachedHistory);
  const userForcePinRef = useRef(false);
  const lastTailKeyRef = useRef<string | undefined>(undefined);
  const programmaticLockRef = useRef(false);
  const lockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lockCleanupRef = useRef<(() => void) | null>(null);

  const suppressRef = useRef(shouldSuppressAutoPin);
  suppressRef.current = shouldSuppressAutoPin;
  const onScrollExtraRef = useRef(onScrollExtra);
  onScrollExtraRef.current = onScrollExtra;
  const isDetachedRef = useRef(isDetachedHistory);
  isDetachedRef.current = isDetachedHistory;
  const thresholdRef = useRef(nearBottomThresholdPx);
  thresholdRef.current = nearBottomThresholdPx;

  const releaseProgrammaticLock = useCallback(() => {
    programmaticLockRef.current = false;
    if (lockTimerRef.current !== null) {
      clearTimeout(lockTimerRef.current);
      lockTimerRef.current = null;
    }
    lockCleanupRef.current?.();
    lockCleanupRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      releaseProgrammaticLock();
    };
  }, [releaseProgrammaticLock]);

  // Reset state whenever the active session changes.
  useLayoutEffect(() => {
    releaseProgrammaticLock();
    pendingInitialPinRef.current = true;
    stickToBottomRef.current = !isDetachedRef.current;
    isNearBottomRef.current = !isDetachedRef.current;
    userForcePinRef.current = false;
    lastTailKeyRef.current = undefined;
    setShowScrollToBottom(isDetachedRef.current);
    setHasNewMessages(false);
  }, [sessionKey, releaseProgrammaticLock]);

  // Handle initial pin and subsequent message/content growth.
  useLayoutEffect(() => {
    if (suppressRef.current?.()) {
      return;
    }
    const el = scrollRef.current;
    if (!el) {
      return;
    }
    const nextTail = tailKey ?? contentVersion;

    if (pendingInitialPinRef.current) {
      if (!dataReady) {
        return;
      }
      pendingInitialPinRef.current = false;
      stickToBottomRef.current = !isDetachedHistory;
      isNearBottomRef.current = !isDetachedHistory;
      lastTailKeyRef.current = nextTail;
      if (!isDetachedHistory) {
        el.scrollTop = el.scrollHeight;
        setShowScrollToBottom(false);
        setHasNewMessages(false);
      } else {
        setShowScrollToBottom(true);
      }
      return;
    }

    const tailChanged =
      lastTailKeyRef.current !== undefined && nextTail !== lastTailKeyRef.current;
    lastTailKeyRef.current = nextTail;

    if (userForcePinRef.current || (stickToBottomRef.current && !isDetachedHistory)) {
      userForcePinRef.current = false;
      el.scrollTop = el.scrollHeight;
      isNearBottomRef.current = true;
      setShowScrollToBottom(false);
      setHasNewMessages(false);
    } else if (tailChanged && !stickToBottomRef.current) {
      const scrollable = el.scrollHeight - el.clientHeight > SCROLLABLE_SLACK_PX;
      if (scrollable || isDetachedHistory) {
        setHasNewMessages(true);
        setShowScrollToBottom(true);
      }
    }
  }, [scrollRef, sessionKey, dataReady, contentVersion, tailKey, isDetachedHistory]);

  // Keep bottom pinned across async ResizeObserver changes & image loads, and detect user upward intent.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) {
      return;
    }

    const repinIfSticking = () => {
      if (
        pendingInitialPinRef.current ||
        !stickToBottomRef.current ||
        isDetachedRef.current ||
        suppressRef.current?.()
      ) {
        return;
      }
      el.scrollTop = el.scrollHeight;
      isNearBottomRef.current = true;
      setShowScrollToBottom(false);
    };

    const observedNode = innerRef?.current ?? el.firstElementChild;
    let ro: ResizeObserver | null = null;
    if (observedNode && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(repinIfSticking);
      ro.observe(observedNode);
    }

    const onCaptureLoad = () => {
      repinIfSticking();
    };
    el.addEventListener("load", onCaptureLoad, true);

    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) {
        releaseProgrammaticLock();
        stickToBottomRef.current = false;
      }
    };

    let touchStartY: number | null = null;
    const onTouchStart = (event: TouchEvent) => {
      touchStartY = event.touches[0]?.clientY ?? null;
    };
    const onTouchMove = (event: TouchEvent) => {
      const currentY = event.touches[0]?.clientY;
      if (touchStartY !== null && currentY !== undefined && currentY > touchStartY + 6) {
        releaseProgrammaticLock();
        stickToBottomRef.current = false;
      }
    };
    const onTouchEnd = () => {
      touchStartY = null;
    };

    const onPointerDown = (event: PointerEvent) => {
      // Detect clicks/drags on vertical scrollbar gutter outside content box
      if (event.offsetX > el.clientWidth) {
        releaseProgrammaticLock();
        stickToBottomRef.current = false;
      }
    };

    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: true });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("pointerdown", onPointerDown, { passive: true });

    return () => {
      ro?.disconnect();
      el.removeEventListener("load", onCaptureLoad, true);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("pointerdown", onPointerDown);
    };
  }, [scrollRef, innerRef, sessionKey, dataReady, isDetachedHistory, releaseProgrammaticLock]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) {
      return;
    }
    onScrollExtraRef.current?.(el);
    const maxScrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
    const isScrollable = maxScrollTop > SCROLLABLE_SLACK_PX;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = !isScrollable || distanceFromBottom <= thresholdRef.current;
    const detached = isDetachedRef.current;

    if (programmaticLockRef.current) {
      if (nearBottom && !detached) {
        releaseProgrammaticLock();
        stickToBottomRef.current = true;
        isNearBottomRef.current = true;
        setShowScrollToBottom(false);
        setHasNewMessages(false);
      }
      return;
    }

    isNearBottomRef.current = nearBottom;
    stickToBottomRef.current = nearBottom && !detached;
    setShowScrollToBottom(detached ? true : !nearBottom);
    if (nearBottom && !detached) {
      setHasNewMessages(false);
    }
  }, [scrollRef, releaseProgrammaticLock]);

  const scrollToBottom = useCallback(
    (behavior: ScrollBehavior = "smooth") => {
      const el = scrollRef.current;
      if (!el) {
        return;
      }
      stickToBottomRef.current = true;
      isNearBottomRef.current = true;
      setShowScrollToBottom(false);
      setHasNewMessages(false);

      const effectiveBehavior: ScrollBehavior =
        behavior === "smooth" && getPrefersReducedMotion() ? "auto" : behavior;

      if (effectiveBehavior === "smooth" && typeof el.scrollTo === "function") {
        releaseProgrammaticLock();
        programmaticLockRef.current = true;
        const onScrollEnd = () => {
          releaseProgrammaticLock();
        };
        el.addEventListener("scrollend", onScrollEnd, { once: true });
        lockCleanupRef.current = () => {
          el.removeEventListener("scrollend", onScrollEnd);
        };
        lockTimerRef.current = setTimeout(() => {
          releaseProgrammaticLock();
        }, PROGRAMMATIC_LOCK_TIMEOUT_MS);

        el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
        const distAfter = el.scrollHeight - el.scrollTop - el.clientHeight;
        if (distAfter <= thresholdRef.current) {
          releaseProgrammaticLock();
        }
      } else {
        releaseProgrammaticLock();
        el.scrollTop = el.scrollHeight;
      }
    },
    [scrollRef, releaseProgrammaticLock],
  );

  const notifyUserSentMessage = useCallback(() => {
    releaseProgrammaticLock();
    userForcePinRef.current = true;
    stickToBottomRef.current = true;
    isNearBottomRef.current = true;
    setShowScrollToBottom(false);
    setHasNewMessages(false);
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [scrollRef, releaseProgrammaticLock]);

  const pauseAutoFollow = useCallback(() => {
    releaseProgrammaticLock();
    stickToBottomRef.current = false;
    userForcePinRef.current = false;
    pendingInitialPinRef.current = false;
  }, [releaseProgrammaticLock]);

  return {
    handleScroll,
    showScrollToBottom: isDetachedHistory ? true : showScrollToBottom,
    hasNewMessages,
    scrollToBottom,
    notifyUserSentMessage,
    pauseAutoFollow,
    isNearBottomRef,
  };
}
