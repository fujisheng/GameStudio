import { useCallback, useEffect, useRef, type RefObject } from "react";
import { syncElementScrollFeather } from "./scroll-feather";

/**
 * Lightweight hook attaching passive scroll & resize observers to update
 * `data-feather="none|top|bottom|both"` cleanly without re-rendering React trees.
 */
export function useScrollFeather<T extends HTMLElement>(
  externalRef?: RefObject<T | null>,
  deps: ReadonlyArray<unknown> = [],
) {
  const internalRef = useRef<T | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  const attach = useCallback(
    (node: T | null) => {
      cleanupRef.current?.();
      cleanupRef.current = null;

      internalRef.current = node;
      if (externalRef && "current" in externalRef) {
        (externalRef as { current: T | null }).current = node;
      }
      if (!node) return;

      const update = () => {
        syncElementScrollFeather(node);
      };

      update();
      const onScroll = () => update();
      node.addEventListener("scroll", onScroll, { passive: true });

      let ro: ResizeObserver | null = null;
      if (typeof ResizeObserver !== "undefined") {
        ro = new ResizeObserver(update);
        ro.observe(node);
        if (node.firstElementChild) {
          ro.observe(node.firstElementChild);
        }
      }

      const rafId =
        typeof requestAnimationFrame === "function"
          ? requestAnimationFrame(update)
          : 0;

      cleanupRef.current = () => {
        if (rafId && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(rafId);
        }
        node.removeEventListener("scroll", onScroll);
        ro?.disconnect();
      };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [externalRef],
  );

  useEffect(() => {
    const node = externalRef?.current ?? internalRef.current;
    if (node) {
      syncElementScrollFeather(node);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, []);

  return {
    scrollRef: attach,
    ref: attach,
  };
}
