export const AUTO_HIDE_SCROLLBAR_ATTR = "data-gs-scrolling";
export const AUTO_HIDE_SCROLLBAR_HIDE_DELAY_MS = 2000;

export interface AutoHideScrollbarsOptions {
  hideDelayMs?: number;
  targetDocument?: Document;
  targetWindow?: Window;
}

export interface AutoHideScrollbarsHandle {
  destroy: () => void;
}

function isElementLike(node: unknown): node is Element {
  return (
    typeof node === "object" &&
    node !== null &&
    typeof (node as Element).setAttribute === "function" &&
    typeof (node as Element).removeAttribute === "function"
  );
}

/**
 * Installs a global capture-phase passive scroll listener that marks actively
 * scrolling containers with `data-gs-scrolling="true"` and removes it after
 * `hideDelayMs` (default 2000ms) of inactivity.
 *
 * Strictly avoids reading or mutating scroll/layout geometry (scrollTop,
 * scrollHeight, clientHeight, overflow) to preserve the 1fe9316 zero-jitter
 * invariant.
 */
export function installAutoHideScrollbars(
  options: AutoHideScrollbarsOptions = {},
): AutoHideScrollbarsHandle {
  const doc =
    options.targetDocument ??
    (typeof document !== "undefined" ? document : undefined);
  const win =
    options.targetWindow ??
    (typeof window !== "undefined" ? window : undefined);
  const hideDelayMs =
    typeof options.hideDelayMs === "number" && options.hideDelayMs >= 0
      ? options.hideDelayMs
      : AUTO_HIDE_SCROLLBAR_HIDE_DELAY_MS;

  if (!doc && !win) {
    return { destroy: () => {} };
  }

  const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>();
  const activeElements = new Set<Element>();
  let destroyed = false;

  const resolveTarget = (target: EventTarget | null): Element | null => {
    const rootEl = doc?.documentElement ?? null;
    if (
      target === null ||
      target === doc ||
      target === win ||
      target === doc?.defaultView ||
      target === doc?.body ||
      target === rootEl
    ) {
      return rootEl;
    }
    return isElementLike(target) ? target : null;
  };

  const clearElement = (el: Element): void => {
    const existing = timers.get(el);
    if (existing !== undefined) {
      clearTimeout(existing);
      timers.delete(el);
    }
    activeElements.delete(el);
    el.removeAttribute(AUTO_HIDE_SCROLLBAR_ATTR);
  };

  const markElement = (el: Element | null): void => {
    if (destroyed || !el) return;

    const existing = timers.get(el);
    if (existing !== undefined) {
      clearTimeout(existing);
    }
    if (el.getAttribute(AUTO_HIDE_SCROLLBAR_ATTR) !== "true") {
      el.setAttribute(AUTO_HIDE_SCROLLBAR_ATTR, "true");
    }
    activeElements.add(el);

    const timer = setTimeout(() => {
      timers.delete(el);
      activeElements.delete(el);
      if (!destroyed) {
        el.removeAttribute(AUTO_HIDE_SCROLLBAR_ATTR);
      }
    }, hideDelayMs);
    timers.set(el, timer);
  };

  const markScrolling = (event: Event): void => {
    markElement(resolveTarget(event.target));
  };

  const markRootScrolling = (): void => {
    markElement(doc?.documentElement ?? null);
  };

  const docListenerOptions: AddEventListenerOptions = {
    capture: true,
    passive: true,
  };
  const winListenerOptions: AddEventListenerOptions = {
    passive: true,
  };

  doc?.addEventListener("scroll", markScrolling, docListenerOptions);
  win?.addEventListener("scroll", markRootScrolling, winListenerOptions);

  return {
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      doc?.removeEventListener("scroll", markScrolling, docListenerOptions);
      win?.removeEventListener("scroll", markRootScrolling, winListenerOptions);
      for (const el of Array.from(activeElements)) {
        clearElement(el);
      }
    },
  };
}
