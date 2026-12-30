import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
  type UIEventHandler,
} from "react";
import {
  EMBED_SCROLL_MSG_METRICS,
  EMBED_SCROLL_MSG_SCROLL_TO,
  EMBED_SCROLL_MSG_WHEEL,
  appendEmbedScrollParams,
  injectEmbedScrollBridgeHtml,
  sanitizeEmbedScrollChannel,
} from "../../lib/embed-scroll-bridge";
import {
  findOuterScrollContainer,
  normalizeWheelDelta,
  scrollOuterBy,
  useOuterScrollPassThrough,
} from "../../lib/use-outer-scroll-pass-through";

export interface EmbeddedScrollMetrics {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
}

const ZERO_METRICS: EmbeddedScrollMetrics = {
  scrollTop: 0,
  scrollHeight: 0,
  clientHeight: 0,
  scrollLeft: 0,
  scrollWidth: 0,
  clientWidth: 0,
};

const MIN_THUMB_Y_PX = 32;
const MIN_THUMB_X_PX = 36;

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (!ref) return;
  if (typeof ref === "function") {
    ref(value);
  } else {
    (ref as { current: T | null }).current = value;
  }
}

function computeThumbGeometry(
  trackSize: number,
  contentSize: number,
  viewportSize: number,
  scrollOffset: number,
  minThumbPx: number,
): { sizePx: number; offsetPx: number; maxScroll: number; maxTravel: number } {
  const maxScroll = Math.max(0, contentSize - viewportSize);
  if (trackSize <= 0 || contentSize <= 0 || maxScroll <= 0) {
    return { sizePx: 0, offsetPx: 0, maxScroll: 0, maxTravel: 0 };
  }
  const ratio = Math.min(1, Math.max(0.05, viewportSize / contentSize));
  const sizePx = Math.min(trackSize, Math.max(minThumbPx, Math.round(trackSize * ratio)));
  const maxTravel = Math.max(0, trackSize - sizePx);
  const progress = Math.min(1, Math.max(0, scrollOffset / maxScroll));
  const offsetPx = Math.round(maxTravel * progress);
  return { sizePx, offsetPx, maxScroll, maxTravel };
}

interface CustomScrollRailProps {
  orientation: "vertical" | "horizontal";
  contentSize: number;
  viewportSize: number;
  scrollOffset: number;
  ariaLabel: string;
  onScrollTo: (nextOffset: number) => void;
}

function CustomScrollRail({
  orientation,
  contentSize,
  viewportSize,
  scrollOffset,
  ariaLabel,
  onScrollTo,
}: CustomScrollRailProps) {
  const isVertical = orientation === "vertical";
  const railRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragStateRef = useRef<{
    pointerId: number;
    startClient: number;
    startScroll: number;
    maxTravel: number;
    maxScroll: number;
  } | null>(null);

  const maxScroll = Math.max(0, contentSize - viewportSize);
  const ratio = contentSize > 0 ? Math.min(1, Math.max(0.08, viewportSize / contentSize)) : 1;
  const thumbPct = Math.round(ratio * 1000) / 10;
  const progress = maxScroll > 0 ? Math.min(1, Math.max(0, scrollOffset / maxScroll)) : 0;
  const availPct = Math.max(0, 100 - thumbPct);
  const offsetPct = Math.round(availPct * progress * 10) / 10;

  const getTrackSize = () => {
    const el = railRef.current;
    if (!el) return viewportSize || 1;
    const rect = el.getBoundingClientRect();
    return Math.max(1, isVertical ? rect.height : rect.width);
  };

  const handleTrackPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    event.preventDefault();
    event.stopPropagation();
    const rail = railRef.current;
    if (!rail || maxScroll <= 0) return;

    const rect = rail.getBoundingClientRect();
    const trackSize = Math.max(1, isVertical ? rect.height : rect.width);
    const geom = computeThumbGeometry(
      trackSize,
      contentSize,
      viewportSize,
      scrollOffset,
      isVertical ? MIN_THUMB_Y_PX : MIN_THUMB_X_PX,
    );
    const pointerPos = isVertical ? event.clientY - rect.top : event.clientX - rect.left;
    const targetOffset = Math.max(0, Math.min(geom.maxTravel, pointerPos - geom.sizePx / 2));
    const jumpedScroll =
      geom.maxTravel > 0 ? Math.round((targetOffset / geom.maxTravel) * geom.maxScroll) : 0;
    onScrollTo(jumpedScroll);

    dragStateRef.current = {
      pointerId: event.pointerId,
      startClient: isVertical ? event.clientY : event.clientX,
      startScroll: jumpedScroll,
      maxTravel: geom.maxTravel,
      maxScroll: geom.maxScroll,
    };
    setDragging(true);
    try {
      rail.setPointerCapture?.(event.pointerId);
    } catch {
      // jsdom or unsupported environments ignore pointer capture
    }
  };

  const handleThumbPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    event.preventDefault();
    event.stopPropagation();
    const rail = railRef.current;
    if (!rail || maxScroll <= 0) return;

    const rect = rail.getBoundingClientRect();
    const trackSize = Math.max(1, isVertical ? rect.height : rect.width);
    const geom = computeThumbGeometry(
      trackSize,
      contentSize,
      viewportSize,
      scrollOffset,
      isVertical ? MIN_THUMB_Y_PX : MIN_THUMB_X_PX,
    );
    dragStateRef.current = {
      pointerId: event.pointerId,
      startClient: isVertical ? event.clientY : event.clientX,
      startScroll: scrollOffset,
      maxTravel: geom.maxTravel,
      maxScroll: geom.maxScroll,
    };
    setDragging(true);
    try {
      (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    } catch {
      // ignore
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const currentClient = isVertical ? event.clientY : event.clientX;
    if (!Number.isFinite(currentClient) || !Number.isFinite(drag.startClient)) return;
    const deltaPx = currentClient - drag.startClient;
    const trackSize = getTrackSize();
    const effectiveMaxTravel = Math.max(
      1,
      drag.maxTravel || trackSize * (1 - Math.min(0.95, viewportSize / Math.max(1, contentSize))),
    );
    const deltaScroll = (deltaPx / effectiveMaxTravel) * drag.maxScroll;
    const nextScroll = Math.max(0, Math.min(drag.maxScroll, Math.round(drag.startScroll + deltaScroll)));
    if (Number.isFinite(nextScroll)) {
      onScrollTo(nextScroll);
    }
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragStateRef.current = null;
    setDragging(false);
    try {
      (event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
    } catch {
      // ignore
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (maxScroll <= 0) return;
    const step = Math.max(40, Math.round(viewportSize * 0.15));
    const pageStep = Math.max(120, Math.round(viewportSize * 0.85));
    let next: number | null = null;
    if (event.key === "Home") next = 0;
    else if (event.key === "End") next = maxScroll;
    else if (isVertical && event.key === "ArrowDown") next = scrollOffset + step;
    else if (isVertical && event.key === "ArrowUp") next = scrollOffset - step;
    else if (isVertical && event.key === "PageDown") next = scrollOffset + pageStep;
    else if (isVertical && event.key === "PageUp") next = scrollOffset - pageStep;
    else if (!isVertical && event.key === "ArrowRight") next = scrollOffset + step;
    else if (!isVertical && event.key === "ArrowLeft") next = scrollOffset - step;
    if (next !== null) {
      event.preventDefault();
      event.stopPropagation();
      onScrollTo(Math.max(0, Math.min(maxScroll, next)));
    }
  };

  return (
    <div
      ref={railRef}
      role="scrollbar"
      tabIndex={0}
      aria-orientation={orientation}
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={Math.round(maxScroll)}
      aria-valuenow={Math.round(Math.max(0, Math.min(maxScroll, scrollOffset)))}
      data-testid={
        isVertical
          ? "embedded-scroll-rail-vertical"
          : "embedded-scroll-rail-horizontal"
      }
      data-dragging={dragging ? "true" : "false"}
      onPointerDown={handleTrackPointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={handleKeyDown}
      className={`gs-embedded-rail ${
        isVertical ? "gs-embedded-rail-y" : "gs-embedded-rail-x"
      }`}
    >
      <div className="gs-embedded-rail-track">
        <div
          data-testid={
            isVertical
              ? "embedded-scroll-thumb-vertical"
              : "embedded-scroll-thumb-horizontal"
          }
          data-dragging={dragging ? "true" : "false"}
          onPointerDown={handleThumbPointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className="gs-embedded-rail-thumb"
          style={
            isVertical
              ? { top: `${offsetPct}%`, height: `${thumbPct}%`, minHeight: `${MIN_THUMB_Y_PX}px` }
              : { left: `${offsetPct}%`, width: `${thumbPct}%`, minWidth: `${MIN_THUMB_X_PX}px` }
          }
        />
      </div>
    </div>
  );
}

export interface EmbeddedScrollRegionProps {
  axes?: "vertical" | "horizontal" | "both";
  maxHeightClassName?: string;
  className?: string;
  viewportClassName?: string;
  viewportRef?: Ref<HTMLDivElement>;
  viewportTestId?: string;
  ariaLabel?: string;
  measureKey?: string | number | boolean;
  onViewportScroll?: UIEventHandler<HTMLDivElement>;
  onContextMenu?: React.MouseEventHandler<HTMLDivElement>;
  "data-annotation-nested-root"?: string;
  children: ReactNode;
}

/**
 * 内嵌内容安全滚动容器（遵循 W3C 原生 Scroll Chaining 规范）：
 * - Class 1（axes="horizontal"）：overflow-x-auto + overflow-y-hidden + overscroll-x-contain + overscroll-y-auto + touch-action: pan-x pan-y，
 *   桌面垂直滚轮与手机竖滑直接滚动外层容器，横向滚轮/横滑原生浏览宽内容，绝不产生隐形纵向滚动锁；
 * - Class 2（axes="vertical" | "both"）：启用 overscroll-y-auto + touch-action: pan-x pan-y，
 *   内部滚到底/到顶后由浏览器原生滚动链无缝接力滚动外层容器；
 * - 隐藏原生滚动条并同步侧边/底部自定义拖拽滚动条轨（CustomScrollRail）。
 */
export function EmbeddedScrollRegion({
  axes = "vertical",
  maxHeightClassName,
  className = "",
  viewportClassName = "",
  viewportRef,
  viewportTestId,
  ariaLabel = "内嵌内容滚动控制",
  measureKey,
  onViewportScroll,
  onContextMenu,
  "data-annotation-nested-root": annotationNestedRoot,
  children,
}: EmbeddedScrollRegionProps) {
  const internalVpRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [metrics, setMetrics] = useState<EmbeddedScrollMetrics>(ZERO_METRICS);
  const rafRef = useRef<number | null>(null);

  const allowY = axes === "vertical" || axes === "both";
  const allowX = axes === "horizontal" || axes === "both";
  const viewportScrollClass =
    axes === "horizontal"
      ? "overflow-x-auto overflow-y-hidden overscroll-x-contain overscroll-y-auto [touch-action:pan-x_pan-y]"
      : axes === "vertical"
        ? "overflow-x-hidden overflow-y-auto overscroll-x-auto overscroll-y-auto [touch-action:pan-x_pan-y]"
        : "overflow-x-auto overflow-y-auto overscroll-x-contain overscroll-y-auto [touch-action:pan-x_pan-y]";

  const setMergedViewportRef = useCallback(
    (node: HTMLDivElement | null) => {
      internalVpRef.current = node;
      assignRef(viewportRef, node);
    },
    [viewportRef],
  );

  const measure = useCallback(() => {
    const vp = internalVpRef.current;
    if (!vp) return;
    const next: EmbeddedScrollMetrics = {
      scrollTop: vp.scrollTop,
      scrollHeight: vp.scrollHeight,
      clientHeight: vp.clientHeight,
      scrollLeft: vp.scrollLeft,
      scrollWidth: vp.scrollWidth,
      clientWidth: vp.clientWidth,
    };
    setMetrics((prev) =>
      prev.scrollTop === next.scrollTop &&
      prev.scrollHeight === next.scrollHeight &&
      prev.clientHeight === next.clientHeight &&
      prev.scrollLeft === next.scrollLeft &&
      prev.scrollWidth === next.scrollWidth &&
      prev.clientWidth === next.clientWidth
        ? prev
        : next,
    );
  }, []);

  const scheduleMeasure = useCallback(() => {
    if (rafRef.current !== null) return;
    if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
      measure();
      return;
    }
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      measure();
    });
  }, [measure]);

  useEffect(() => {
    measure();
    const vp = internalVpRef.current;
    const content = contentRef.current;
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && vp) {
      ro = new ResizeObserver(() => scheduleMeasure());
      ro.observe(vp);
      if (content) ro.observe(content);
    }
    let mo: MutationObserver | null = null;
    if (typeof MutationObserver !== "undefined" && content) {
      mo = new MutationObserver(() => scheduleMeasure());
      mo.observe(content, { childList: true, subtree: true, characterData: true });
    }
    window.addEventListener("resize", measure);
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      ro?.disconnect();
      mo?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [measure, scheduleMeasure]);

  useEffect(() => {
    measure();
    const raf =
      typeof window !== "undefined" && typeof window.requestAnimationFrame === "function"
        ? window.requestAnimationFrame(() => measure())
        : null;
    const timer =
      typeof window !== "undefined" ? window.setTimeout(() => measure(), 180) : null;
    return () => {
      if (raf !== null) window.cancelAnimationFrame(raf);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [measureKey, measure]);

  const canScrollY = allowY && metrics.scrollHeight > metrics.clientHeight + 2;
  const canScrollX = allowX && metrics.scrollWidth > metrics.clientWidth + 2;
  const showFadeRight =
    canScrollX && metrics.scrollLeft + metrics.clientWidth < metrics.scrollWidth - 2;

  const handleScrollY = useCallback((nextTop: number) => {
    const vp = internalVpRef.current;
    if (!vp) return;
    vp.scrollTop = nextTop;
    setMetrics((prev) => (prev.scrollTop === vp.scrollTop ? prev : { ...prev, scrollTop: vp.scrollTop }));
  }, []);

  const handleScrollX = useCallback((nextLeft: number) => {
    const vp = internalVpRef.current;
    if (!vp) return;
    vp.scrollLeft = nextLeft;
    setMetrics((prev) => (prev.scrollLeft === vp.scrollLeft ? prev : { ...prev, scrollLeft: vp.scrollLeft }));
  }, []);

  return (
    <div
      data-gs-embedded-scroll-root="true"
      className={`gs-embedded-scroll-root relative min-w-0 ${className}`}
    >
      <div className="relative min-w-0 flex items-stretch">
        <div
          ref={setMergedViewportRef}
          data-testid={viewportTestId}
          data-gs-embedded-scroll-viewport="true"
          data-gs-scroll-axes={axes}
          data-annotation-nested-root={annotationNestedRoot}
          onContextMenu={onContextMenu}
          onScroll={(e) => {
            scheduleMeasure();
            onViewportScroll?.(e);
          }}
          className={`flex-1 min-w-0 ${viewportScrollClass} ${
            maxHeightClassName ?? ""
          } ${canScrollY ? "pr-2" : ""} ${viewportClassName}`}
        >
          <div ref={contentRef} className="min-w-0">
            {children}
          </div>
        </div>

        {showFadeRight && (
          <div
            aria-hidden="true"
            data-gs-scroll-fade="right"
            className="gs-embedded-scroll-fade-right pointer-events-none absolute inset-y-0 right-0 w-7"
            style={canScrollY ? { right: "8px" } : undefined}
          />
        )}

        {canScrollY && (
          <CustomScrollRail
            orientation="vertical"
            contentSize={metrics.scrollHeight}
            viewportSize={metrics.clientHeight}
            scrollOffset={metrics.scrollTop}
            ariaLabel={`${ariaLabel} 纵向滚动条`}
            onScrollTo={handleScrollY}
          />
        )}
      </div>

      {canScrollX && (
        <CustomScrollRail
          orientation="horizontal"
          contentSize={metrics.scrollWidth}
          viewportSize={metrics.clientWidth}
          scrollOffset={metrics.scrollLeft}
          ariaLabel={`${ariaLabel} 横向滚动条`}
          onScrollTo={handleScrollX}
        />
      )}
    </div>
  );
}

export interface EmbeddedIframeScrollRegionProps {
  title: string;
  src?: string;
  srcDoc?: string;
  sandbox: string;
  heightClassName?: string;
  iframeClassName?: string;
  iframeTestId?: string;
  iframeRef?: Ref<HTMLIFrameElement>;
  ariaLabel?: string;
  className?: string;
}

/**
 * 严格沙箱 iframe 滚动包装器：
 * - 绝不添加 allow-same-origin；
 * - 默认覆盖透明滚动护盾（wheel 透传 + touch-action: pan-y），滑动页面永不卡死；
 * - 配合服务端 ?gsEmbedScroll=1 注入的 postMessage 桥，通过侧边/底部自定义滚动条拖动控制内部滚动；
 * - 单击护盾或点击「交互」按钮进入交互模式，交互期间滚轮仍透传外层容器。
 */
export function EmbeddedIframeScrollRegion({
  title,
  src,
  srcDoc,
  sandbox,
  heightClassName = "h-60",
  iframeClassName = "",
  iframeTestId,
  iframeRef: externalIframeRef,
  ariaLabel,
  className = "",
}: EmbeddedIframeScrollRegionProps) {
  const reactId = useId();
  const channelId = useMemo(
    () => sanitizeEmbedScrollChannel(`gse_${reactId}`),
    [reactId],
  );
  const rootRef = useRef<HTMLDivElement | null>(null);
  const localIframeRef = useRef<HTMLIFrameElement | null>(null);
  const shieldRef = useRef<HTMLDivElement | null>(null);
  const tapStartRef = useRef<{ x: number; y: number } | null>(null);
  const [interactive, setInteractive] = useState(false);
  const [metrics, setMetrics] = useState<EmbeddedScrollMetrics>(ZERO_METRICS);

  const setMergedIframeRef = useCallback(
    (node: HTMLIFrameElement | null) => {
      localIframeRef.current = node;
      assignRef(externalIframeRef, node);
    },
    [externalIframeRef],
  );

  useOuterScrollPassThrough(shieldRef, !interactive);

  const resolvedSrc = useMemo(
    () => (src ? appendEmbedScrollParams(src, channelId) : undefined),
    [src, channelId],
  );
  const resolvedSrcDoc = useMemo(
    () => (srcDoc ? injectEmbedScrollBridgeHtml(srcDoc, channelId) : undefined),
    [srcDoc, channelId],
  );

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const iframeWin = localIframeRef.current?.contentWindow;
      if (!iframeWin || event.source !== iframeWin) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || data.channel !== channelId) return;

      if (data.type === EMBED_SCROLL_MSG_METRICS) {
        const next: EmbeddedScrollMetrics = {
          scrollTop: Number(data.scrollTop) || 0,
          scrollHeight: Number(data.scrollHeight) || 0,
          clientHeight: Number(data.clientHeight) || 0,
          scrollLeft: Number(data.scrollLeft) || 0,
          scrollWidth: Number(data.scrollWidth) || 0,
          clientWidth: Number(data.clientWidth) || 0,
        };
        setMetrics(next);
      } else if (data.type === EMBED_SCROLL_MSG_WHEEL) {
        const outer = findOuterScrollContainer(rootRef.current);
        const dy = normalizeWheelDelta(Number(data.deltaY) || 0, Number(data.deltaMode) || 0, outer);
        const dx = normalizeWheelDelta(Number(data.deltaX) || 0, Number(data.deltaMode) || 0, outer);
        scrollOuterBy(rootRef.current, dy, dx);
      }
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [channelId]);

  const postScrollTo = useCallback(
    (next: { top?: number; left?: number }) => {
      const win = localIframeRef.current?.contentWindow;
      if (!win) return;
      try {
        win.postMessage(
          {
            type: EMBED_SCROLL_MSG_SCROLL_TO,
            channel: channelId,
            top: next.top,
            left: next.left,
          },
          "*",
        );
      } catch {
        // ignore closed frame
      }
    },
    [channelId],
  );

  const canScrollY = metrics.scrollHeight > metrics.clientHeight + 2;
  const canScrollX = metrics.scrollWidth > metrics.clientWidth + 2;
  const label = ariaLabel || title;

  return (
    <div
      ref={rootRef}
      data-gs-embedded-scroll-root="true"
      className={`gs-embedded-scroll-root relative min-w-0 ${className}`}
    >
      <div className="relative flex items-stretch min-w-0">
        <div className={`relative flex-1 min-w-0 ${heightClassName}`}>
          <iframe
            ref={setMergedIframeRef}
            data-testid={iframeTestId}
            title={title}
            src={resolvedSrc}
            srcDoc={resolvedSrcDoc}
            sandbox={sandbox}
            className={`h-full w-full rounded-lg border border-[var(--gs-border)] bg-white ${iframeClassName}`}
          />

          {!interactive && (
            <div
              ref={shieldRef}
              data-testid="embedded-iframe-scroll-shield"
              aria-hidden="true"
              onPointerDown={(e) => {
                tapStartRef.current = { x: e.clientX, y: e.clientY };
              }}
              onPointerUp={(e) => {
                const start = tapStartRef.current;
                tapStartRef.current = null;
                if (!start) return;
                const moved = Math.hypot(e.clientX - start.x, e.clientY - start.y);
                if (moved < 6 && e.pointerType === "mouse" && e.button === 0) {
                  setInteractive(true);
                }
              }}
              onPointerCancel={() => {
                tapStartRef.current = null;
              }}
              className="absolute inset-0 z-10 rounded-lg bg-transparent [touch-action:pan-y] cursor-default"
            />
          )}

          <button
            type="button"
            data-testid="embedded-iframe-interactive-toggle"
            aria-pressed={interactive}
            onClick={() => setInteractive((v) => !v)}
            className={`absolute right-2 top-2 z-20 inline-flex h-[24px] items-center gap-1 rounded-md border-0 px-2 text-[11px] font-medium transition ${
              interactive
                ? "bg-[var(--primary,var(--gs-accent))] text-[var(--primary-foreground,var(--gs-accent-fg))]"
                : "bg-[var(--surface-raised,var(--gs-surface))] text-[var(--muted-foreground,var(--gs-text-secondary))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
            }`}
          >
            {interactive ? "退出交互" : "交互"}
          </button>
        </div>

        {canScrollY && (
          <CustomScrollRail
            orientation="vertical"
            contentSize={metrics.scrollHeight}
            viewportSize={metrics.clientHeight}
            scrollOffset={metrics.scrollTop}
            ariaLabel={`${label} 纵向滚动条`}
            onScrollTo={(top) => {
              setMetrics((prev) => ({ ...prev, scrollTop: top }));
              postScrollTo({ top, left: metrics.scrollLeft });
            }}
          />
        )}
      </div>

      {canScrollX && (
        <CustomScrollRail
          orientation="horizontal"
          contentSize={metrics.scrollWidth}
          viewportSize={metrics.clientWidth}
          scrollOffset={metrics.scrollLeft}
          ariaLabel={`${label} 横向滚动条`}
          onScrollTo={(left) => {
            setMetrics((prev) => ({ ...prev, scrollLeft: left }));
            postScrollTo({ top: metrics.scrollTop, left });
          }}
        />
      )}
    </div>
  );
}
