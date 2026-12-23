import { useEffect, type RefObject } from "react";

function isVerticallyScrollableStyle(el: HTMLElement): boolean {
  const style = window.getComputedStyle(el);
  const oy = style.overflowY;
  return oy === "auto" || oy === "scroll" || oy === "overlay";
}

function isHorizontallyScrollableStyle(el: HTMLElement): boolean {
  const style = window.getComputedStyle(el);
  const ox = style.overflowX;
  return ox === "auto" || ox === "scroll" || ox === "overlay";
}

export function normalizeWheelDelta(
  delta: number,
  deltaMode: number,
  container: HTMLElement | null,
): number {
  if (!Number.isFinite(delta) || delta === 0) return 0;
  if (deltaMode === 1) {
    // DOM_DELTA_LINE
    return delta * 24;
  }
  if (deltaMode === 2) {
    // DOM_DELTA_PAGE
    const pageSize = container?.clientHeight || window.innerHeight || 600;
    return delta * pageSize;
  }
  return delta;
}

export function findOuterScrollContainer(el: HTMLElement | null): HTMLElement | null {
  if (typeof window === "undefined") return null;
  let curr: HTMLElement | null = el ? el.parentElement : null;
  let fallbackPane: HTMLElement | null = null;
  while (curr) {
    if (!curr.hasAttribute("data-gs-embedded-scroll-viewport")) {
      if (
        !fallbackPane &&
        (curr.classList.contains("gs-split-main") ||
          curr.classList.contains("gs-scroll-pane"))
      ) {
        fallbackPane = curr;
      }
      if (
        isVerticallyScrollableStyle(curr) &&
        curr.scrollHeight > curr.clientHeight + 1
      ) {
        return curr;
      }
    }
    curr = curr.parentElement;
  }
  if (fallbackPane) return fallbackPane;
  const docScroller = document.scrollingElement;
  return docScroller instanceof HTMLElement ? docScroller : null;
}

/**
 * 将内嵌区域的滚动增量逐级透传给外层可滚动容器，并在内层外容器触底/触顶时继续向上链式传导。
 */
export function scrollOuterBy(
  originEl: HTMLElement | null,
  deltaY: number,
  deltaX = 0,
): boolean {
  if (typeof window === "undefined") return false;
  let remY = Number.isFinite(deltaY) ? deltaY : 0;
  let remX = Number.isFinite(deltaX) ? deltaX : 0;
  if (Math.abs(remY) < 0.01 && Math.abs(remX) < 0.01) return false;

  let scrolled = false;
  let curr: HTMLElement | null = originEl ? originEl.parentElement : null;

  while (curr && (Math.abs(remY) >= 0.01 || Math.abs(remX) >= 0.01)) {
    if (!curr.hasAttribute("data-gs-embedded-scroll-viewport")) {
      const canY =
        Math.abs(remY) >= 0.01 &&
        isVerticallyScrollableStyle(curr) &&
        curr.scrollHeight > curr.clientHeight + 1;
      if (canY) {
        const maxY = Math.max(0, curr.scrollHeight - curr.clientHeight);
        const beforeY = curr.scrollTop;
        const nextY = Math.max(0, Math.min(maxY, beforeY + remY));
        if (nextY !== beforeY) {
          curr.scrollTop = nextY;
          remY -= nextY - beforeY;
          scrolled = true;
        }
      }

      const canX =
        Math.abs(remX) >= 0.01 &&
        isHorizontallyScrollableStyle(curr) &&
        curr.scrollWidth > curr.clientWidth + 1;
      if (canX) {
        const maxX = Math.max(0, curr.scrollWidth - curr.clientWidth);
        const beforeX = curr.scrollLeft;
        const nextX = Math.max(0, Math.min(maxX, beforeX + remX));
        if (nextX !== beforeX) {
          curr.scrollLeft = nextX;
          remX -= nextX - beforeX;
          scrolled = true;
        }
      }
    }
    curr = curr.parentElement;
  }

  const docScroller = document.scrollingElement;
  if (
    docScroller instanceof HTMLElement &&
    (Math.abs(remY) >= 0.01 || Math.abs(remX) >= 0.01) &&
    docScroller.scrollHeight > docScroller.clientHeight + 1
  ) {
    const maxY = Math.max(0, docScroller.scrollHeight - docScroller.clientHeight);
    const beforeY = docScroller.scrollTop;
    const nextY = Math.max(0, Math.min(maxY, beforeY + remY));
    if (nextY !== beforeY) {
      docScroller.scrollTop = nextY;
      scrolled = true;
    }
  }

  return scrolled;
}

/**
 * 在覆盖层/透明护盾元素上拦截 wheel 事件并透传至外层滚动容器，避免内嵌 iframe 或滚动盒吞噬滚轮手势。
 */
export function useOuterScrollPassThrough(
  ref: RefObject<HTMLElement | null>,
  enabled = true,
): void {
  useEffect(() => {
    if (!enabled) return;
    const el = ref.current;
    if (!el) return;

    const handleWheel = (event: WheelEvent) => {
      // 保留 Ctrl/Meta 双指捏合缩放语义
      if (event.ctrlKey || event.metaKey) return;
      const targetContainer = findOuterScrollContainer(el);
      const dy = normalizeWheelDelta(event.deltaY, event.deltaMode, targetContainer);
      const dx = normalizeWheelDelta(event.deltaX, event.deltaMode, targetContainer);
      if (dy === 0 && dx === 0) return;
      event.preventDefault();
      scrollOuterBy(el, dy, dx);
    };

    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", handleWheel);
    };
  }, [ref, enabled]);
}
