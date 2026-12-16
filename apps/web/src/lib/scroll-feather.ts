export interface ScrollFeatherMetrics {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  threshold?: number;
}

export type ScrollFeatherState = "none" | "top" | "bottom" | "both";

/**
 * Pure computation of scroll container edge feather state so scrollable lists fade
 * only along edges where clipped content extends out of view.
 */
export function computeScrollFeatherState({
  scrollTop,
  scrollHeight,
  clientHeight,
  threshold = 6,
}: ScrollFeatherMetrics): ScrollFeatherState {
  if (
    !Number.isFinite(scrollTop) ||
    !Number.isFinite(scrollHeight) ||
    !Number.isFinite(clientHeight) ||
    clientHeight <= 0 ||
    scrollHeight <= clientHeight + threshold
  ) {
    return "none";
  }

  const hasTop = scrollTop > threshold;
  const hasBottom = scrollTop + clientHeight < scrollHeight - threshold;

  if (hasTop && hasBottom) return "both";
  if (hasTop) return "top";
  if (hasBottom) return "bottom";
  return "none";
}

/**
 * Syncs `data-feather` directly on the scrollable DOM element without triggering
 * React re-renders on scroll ticks.
 */
export function syncElementScrollFeather(
  el: HTMLElement | null | undefined,
  threshold = 6,
): ScrollFeatherState {
  if (!el) return "none";
  const next = computeScrollFeatherState({
    scrollTop: el.scrollTop,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
    threshold,
  });
  if (el.dataset.feather !== next) {
    el.dataset.feather = next;
  }
  return next;
}
