import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { StudioIcon } from "../icons";
import { useBackOverlay } from "../../lib/back-overlay-registry";
import { formatBytes } from "../../lib/format";
import { usePrefersReducedMotion } from "../../lib/motion";
import {
  applyPinchZoom,
  applyWheelZoom,
  clampPanOffset,
  computeFitScale,
  computePinchMetrics,
  computeZoomBounds,
  createActualTransform,
  createFitTransform,
  extractDisplaySourcePath,
  inferMediaFormatLabel,
  stepGalleryIndex,
  stepMediaZoom,
  toggleQuickZoom,
  type MediaLightboxItem,
  type MediaPoint,
  type MediaSize,
  type MediaTransformState,
} from "../../lib/media-viewer";

export type LightboxStageBackdrop = "checker" | "dark" | "light";

export interface MediaRegionAnnotation {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MediaLightboxProps {
  open: boolean;
  items: readonly MediaLightboxItem[];
  index: number;
  onIndexChange: (nextIndex: number) => void;
  onClose: () => void;
  testId?: string;
  dialogAriaLabel?: string;
  closeAriaLabel?: string;
  initialBackdrop?: LightboxStageBackdrop;
  extraActions?: (item: MediaLightboxItem) => ReactNode;
  onOpenInRightDock?: (item: MediaLightboxItem) => void;
  onSubmitRegionSteer?: (input: {
    item: MediaLightboxItem;
    region: MediaRegionAnnotation;
    note: string;
  }) => Promise<void> | void;
}

const FALLBACK_STAGE_SIZE: MediaSize = { width: 960, height: 640 };

export function MediaLightbox({
  open,
  items,
  index,
  onIndexChange,
  onClose,
  testId = "media-lightbox",
  dialogAriaLabel,
  closeAriaLabel = "关闭大图查看",
  initialBackdrop = "checker",
  extraActions,
  onOpenInRightDock,
  onSubmitRegionSteer,
}: MediaLightboxProps) {
  const reducedMotion = usePrefersReducedMotion();
  const safeIndex =
    items.length > 0 ? Math.min(Math.max(0, index), items.length - 1) : 0;
  const activeItem = open && items.length > 0 ? (items[safeIndex] ?? null) : null;
  useBackOverlay(Boolean(activeItem), onClose, "media-lightbox");

  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const prevFocusedRef = useRef<HTMLElement | null>(null);
  const pointerDownInsidePanelRef = useRef(false);

  const [stageSize, setStageSize] = useState<MediaSize>(FALLBACK_STAGE_SIZE);
  const [naturalSize, setNaturalSize] = useState<MediaSize | null>(null);
  const [status, setStatus] = useState<"loading" | "loaded" | "error">("loading");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [backdrop, setBackdrop] = useState<LightboxStageBackdrop>(initialBackdrop);
  const [infoOpen, setInfoOpen] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [annotateMode, setAnnotateMode] = useState(false);
  const [selectedRegion, setSelectedRegion] = useState<MediaRegionAnnotation | null>(
    null,
  );
  const [regionNote, setRegionNote] = useState("");
  const [submittingRegion, setSubmittingRegion] = useState(false);
  const regionDragStartRef = useRef<MediaPoint | null>(null);

  const effectiveViewport = useMemo<MediaSize>(
    () =>
      stageSize.width > 0 && stageSize.height > 0
        ? stageSize
        : FALLBACK_STAGE_SIZE,
    [stageSize],
  );

  const effectiveNatural = useMemo<MediaSize>(() => {
    if (naturalSize && naturalSize.width > 0 && naturalSize.height > 0) {
      return naturalSize;
    }
    if (
      activeItem?.width &&
      activeItem.height &&
      activeItem.width > 0 &&
      activeItem.height > 0
    ) {
      return { width: activeItem.width, height: activeItem.height };
    }
    return effectiveViewport;
  }, [naturalSize, activeItem?.width, activeItem?.height, effectiveViewport]);

  const fitScale = useMemo(
    () => computeFitScale(effectiveNatural, effectiveViewport, 28),
    [effectiveNatural, effectiveViewport],
  );

  const zoomBounds = useMemo(() => computeZoomBounds(fitScale), [fitScale]);

  const [transform, setTransform] = useState<MediaTransformState>(() =>
    createFitTransform(effectiveNatural, effectiveViewport, 28),
  );

  const transformRef = useRef(transform);
  transformRef.current = transform;

  const activePointersRef = useRef<Map<number, MediaPoint>>(new Map());
  const dragSessionRef = useRef<{
    startClient: MediaPoint;
    startOffset: MediaPoint;
    pointerType: string;
    moved: boolean;
  } | null>(null);
  const pinchSessionRef = useRef<{
    startTransform: MediaTransformState;
    startMetrics: { distance: number; center: MediaPoint };
  } | null>(null);

  const resetToFit = useCallback(() => {
    setTransform(createFitTransform(effectiveNatural, effectiveViewport, 28));
  }, [effectiveNatural, effectiveViewport]);

  // Body scroll lock & focus restoration
  useEffect(() => {
    if (!activeItem || typeof document === "undefined") return;
    prevFocusedRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    queueMicrotask(() => {
      closeBtnRef.current?.focus({ preventScroll: true });
    });
    return () => {
      document.body.style.overflow = prevOverflow;
      const prev = prevFocusedRef.current;
      if (prev && typeof prev.focus === "function" && prev.isConnected) {
        prev.focus({ preventScroll: true });
      }
      prevFocusedRef.current = null;
    };
  }, [Boolean(activeItem)]);

  // Observe stage dimensions
  useEffect(() => {
    const el = stageRef.current;
    if (!activeItem || !el) return;

    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0) {
        setStageSize((prev) =>
          prev.width === w && prev.height === h ? prev : { width: w, height: h },
        );
      }
    };
    measure();

    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [Boolean(activeItem)]);

  // Reset image load/transform state whenever active item changes
  useEffect(() => {
    if (!activeItem) return;
    const initNatural =
      activeItem.width &&
      activeItem.height &&
      activeItem.width > 0 &&
      activeItem.height > 0
        ? { width: activeItem.width, height: activeItem.height }
        : null;
    setNaturalSize(initNatural);
    setStatus("loading");
    setCopiedPath(false);
    setIsDragging(false);
    setSelectedRegion(null);
    setRegionNote("");
    regionDragStartRef.current = null;
    activePointersRef.current.clear();
    dragSessionRef.current = null;
    pinchSessionRef.current = null;

    const nat = initNatural ?? effectiveViewport;
    setTransform(createFitTransform(nat, effectiveViewport, 28));

    queueMicrotask(() => {
      const img = imgRef.current;
      if (img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
        const loadedNat = { width: img.naturalWidth, height: img.naturalHeight };
        setNaturalSize(loadedNat);
        setStatus("loaded");
        setTransform(createFitTransform(loadedNat, effectiveViewport, 28));
      }
    });
  }, [activeItem?.id, activeItem?.src, reloadNonce]);

  // Keep fit mode synced if stage size updates while user hasn't manually zoomed
  useEffect(() => {
    if (!activeItem) return;
    setTransform((prev) => {
      if (prev.mode !== "fit") return prev;
      return createFitTransform(effectiveNatural, effectiveViewport, 28);
    });
  }, [activeItem?.id, effectiveNatural.width, effectiveNatural.height, effectiveViewport.width, effectiveViewport.height]);

  // Attach non-passive wheel listener to prevent page scroll and zoom smoothly
  useEffect(() => {
    const el = stageRef.current;
    if (!activeItem || !el) return;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      const rect = el.getBoundingClientRect();
      const cursor: MediaPoint =
        rect.width > 0 && rect.height > 0
          ? {
              x: ev.clientX - (rect.left + rect.width / 2),
              y: ev.clientY - (rect.top + rect.height / 2),
            }
          : { x: 0, y: 0 };
      setTransform((prev) =>
        applyWheelZoom(prev, {
          deltaY: ev.deltaY,
          deltaMode: ev.deltaMode,
          ctrlKey: ev.ctrlKey,
          cursor,
          natural: effectiveNatural,
          viewport: effectiveViewport,
          fitScale,
        }),
      );
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [activeItem?.id, effectiveNatural, effectiveViewport, fitScale]);

  // Capture-phase keyboard controls
  useEffect(() => {
    if (!activeItem) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      const key = ev.key;
      if (key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        onClose();
        return;
      }
      if (key === "ArrowLeft" && items.length > 1) {
        ev.preventDefault();
        ev.stopPropagation();
        onIndexChange(stepGalleryIndex(safeIndex, -1, items.length));
        return;
      }
      if (key === "ArrowRight" && items.length > 1) {
        ev.preventDefault();
        ev.stopPropagation();
        onIndexChange(stepGalleryIndex(safeIndex, 1, items.length));
        return;
      }
      if (key === "Home" && items.length > 1) {
        ev.preventDefault();
        onIndexChange(0);
        return;
      }
      if (key === "End" && items.length > 1) {
        ev.preventDefault();
        onIndexChange(items.length - 1);
        return;
      }
      if (key === "+" || key === "=") {
        ev.preventDefault();
        setTransform((prev) =>
          stepMediaZoom(prev, "in", effectiveNatural, effectiveViewport, fitScale),
        );
        return;
      }
      if (key === "-" || key === "_") {
        ev.preventDefault();
        setTransform((prev) =>
          stepMediaZoom(prev, "out", effectiveNatural, effectiveViewport, fitScale),
        );
        return;
      }
      if (key === "0" || key === "f" || key === "F") {
        ev.preventDefault();
        resetToFit();
        return;
      }
      if (key === "1") {
        ev.preventDefault();
        setTransform(createActualTransform(effectiveNatural, effectiveViewport));
        return;
      }
      if (key === "i" || key === "I") {
        ev.preventDefault();
        setInfoOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    activeItem,
    items.length,
    safeIndex,
    onClose,
    onIndexChange,
    effectiveNatural,
    effectiveViewport,
    fitScale,
    resetToFit,
  ]);

  if (!activeItem) {
    return null;
  }

  const displayCaption =
    activeItem.alt?.trim() || activeItem.title?.trim() || "图片预览";
  const displaySourcePath = extractDisplaySourcePath(
    activeItem.src,
    activeItem.sourcePath,
  );
  const formatLabel = inferMediaFormatLabel(
    activeItem.src,
    activeItem.mimeType,
    displaySourcePath || displayCaption,
  );
  const zoomPercent = Math.round(transform.scale * 100);
  const isPannable =
    transform.scale > fitScale + 0.015 || transform.scale > 1.015;

  const handleCopyPath = () => {
    if (!displaySourcePath || typeof navigator === "undefined" || !navigator.clipboard) {
      return;
    }
    void navigator.clipboard.writeText(displaySourcePath).then(() => {
      setCopiedPath(true);
      setTimeout(() => setCopiedPath(false), 1500);
    });
  };

  const handlePointerDown = (ev: ReactPointerEvent<HTMLDivElement>) => {
    if (ev.button !== 0 && ev.pointerType === "mouse") return;
    if ((ev.target as HTMLElement | null)?.closest("button, a, input")) return;
    if (annotateMode && onSubmitRegionSteer && imgRef.current) {
      const rect = imgRef.current.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nx = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
        const ny = Math.min(1, Math.max(0, (ev.clientY - rect.top) / rect.height));
        regionDragStartRef.current = { x: nx, y: ny };
        setSelectedRegion({ x: nx, y: ny, w: 0, h: 0 });
        return;
      }
    }
    const pid = typeof ev.pointerId === "number" ? ev.pointerId : 1;
    const pt = { x: ev.clientX, y: ev.clientY };
    activePointersRef.current.set(pid, pt);
    if (typeof ev.currentTarget.setPointerCapture === "function") {
      try {
        ev.currentTarget.setPointerCapture(pid);
      } catch {
        // ignore synthetic events without pointer capture support
      }
    }

    if (activePointersRef.current.size === 2) {
      const pts = Array.from(activePointersRef.current.values());
      dragSessionRef.current = null;
      setIsDragging(false);
      pinchSessionRef.current = {
        startTransform: transformRef.current,
        startMetrics: computePinchMetrics(pts[0]!, pts[1]!),
      };
      return;
    }

    if (activePointersRef.current.size === 1) {
      pinchSessionRef.current = null;
      dragSessionRef.current = {
        startClient: pt,
        startOffset: {
          x: transformRef.current.offsetX,
          y: transformRef.current.offsetY,
        },
        pointerType: ev.pointerType || "mouse",
        moved: false,
      };
      if (isPannable) {
        setIsDragging(true);
      }
    }
  };

  const handlePointerMove = (ev: ReactPointerEvent<HTMLDivElement>) => {
    if (annotateMode && regionDragStartRef.current && imgRef.current) {
      const rect = imgRef.current.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const start = regionDragStartRef.current;
        const cx = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
        const cy = Math.min(1, Math.max(0, (ev.clientY - rect.top) / rect.height));
        setSelectedRegion({
          x: Math.min(start.x, cx),
          y: Math.min(start.y, cy),
          w: Math.abs(cx - start.x),
          h: Math.abs(cy - start.y),
        });
      }
      return;
    }
    const pid = typeof ev.pointerId === "number" ? ev.pointerId : 1;
    if (!activePointersRef.current.has(pid)) return;
    const pt = { x: ev.clientX, y: ev.clientY };
    activePointersRef.current.set(pid, pt);

    if (activePointersRef.current.size === 2 && pinchSessionRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const rect = ev.currentTarget.getBoundingClientRect();
      const stageCenter: MediaPoint =
        rect.width > 0 && rect.height > 0
          ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
          : { x: 0, y: 0 };
      const currentMetrics = computePinchMetrics(pts[0]!, pts[1]!);
      setTransform(
        applyPinchZoom(
          pinchSessionRef.current.startTransform,
          pinchSessionRef.current.startMetrics,
          currentMetrics,
          stageCenter,
          effectiveNatural,
          effectiveViewport,
          fitScale,
        ),
      );
      return;
    }

    const drag = dragSessionRef.current;
    if (!drag) return;
    const dx = pt.x - drag.startClient.x;
    const dy = pt.y - drag.startClient.y;
    if (Math.hypot(dx, dy) > 3) {
      drag.moved = true;
    }

    if (isPannable) {
      const cur = transformRef.current;
      const clamped = clampPanOffset(
        drag.startOffset.x + dx,
        drag.startOffset.y + dy,
        cur.scale,
        effectiveNatural,
        effectiveViewport,
      );
      setTransform({
        ...cur,
        offsetX: clamped.offsetX,
        offsetY: clamped.offsetY,
      });
    }
  };

  const handlePointerUpOrCancel = (ev: ReactPointerEvent<HTMLDivElement>) => {
    if (annotateMode && regionDragStartRef.current) {
      regionDragStartRef.current = null;
      return;
    }
    const drag = dragSessionRef.current;
    if (
      activePointersRef.current.size === 1 &&
      drag &&
      !isPannable &&
      drag.pointerType === "touch" &&
      items.length > 1
    ) {
      const dx = ev.clientX - drag.startClient.x;
      const dy = ev.clientY - drag.startClient.y;
      if (Math.abs(dx) > 56 && Math.abs(dy) < 48) {
        onIndexChange(
          stepGalleryIndex(safeIndex, dx < 0 ? 1 : -1, items.length),
        );
      }
    }

    const pid = typeof ev.pointerId === "number" ? ev.pointerId : 1;
    activePointersRef.current.delete(pid);
    if (activePointersRef.current.size < 2) {
      pinchSessionRef.current = null;
    }
    if (activePointersRef.current.size === 0) {
      dragSessionRef.current = null;
      setIsDragging(false);
    }
  };

  const handleStageDoubleClick = (ev: React.MouseEvent<HTMLDivElement>) => {
    if ((ev.target as HTMLElement | null)?.closest("button, a")) return;
    const rect = ev.currentTarget.getBoundingClientRect();
    const cursor: MediaPoint =
      rect.width > 0 && rect.height > 0
        ? {
            x: ev.clientX - (rect.left + rect.width / 2),
            y: ev.clientY - (rect.top + rect.height / 2),
          }
        : { x: 0, y: 0 };
    setTransform((prev) =>
      toggleQuickZoom(prev, cursor, effectiveNatural, effectiveViewport, fitScale),
    );
  };

  const stageBgClass =
    backdrop === "dark"
      ? "gs-keep-dark bg-[var(--gs-terminal-bg)]"
      : backdrop === "light"
        ? "bg-[var(--gs-surface)]"
        : "gs-wiki-checkerboard";

  const content = (
    <div
      data-testid={testId}
      data-media-lightbox="true"
      data-motion-state="entered"
      data-reduced-motion={reducedMotion ? "true" : "false"}
      role="dialog"
      aria-modal="true"
      aria-label={dialogAriaLabel ?? `大图查看: ${displayCaption}`}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) {
          pointerDownInsidePanelRef.current = false;
        }
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !pointerDownInsidePanelRef.current) {
          onClose();
        }
        pointerDownInsidePanelRef.current = false;
      }}
      className="gs-modal-backdrop gs-modal-scrim fixed inset-0 z-[70] flex items-center justify-center p-2 sm:p-5"
    >
      <div
        data-motion-state="entered"
        onPointerDown={() => {
          pointerDownInsidePanelRef.current = true;
        }}
        onClick={(e) => e.stopPropagation()}
        className="gs-media-lightbox-panel gs-surface-elevated flex h-[96dvh] sm:h-[94dvh] max-h-[96dvh] sm:max-h-[94dvh] w-full max-w-[1220px] flex-col overflow-hidden rounded-2xl border border-[var(--gs-border-strong)]"
      >
        {/* 顶部标题、元信息与关闭操作条 */}
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--gs-border)] bg-[var(--gs-surface)] px-3 py-2 sm:px-4">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <StudioIcon name="image" size="sm" tone="muted" className="shrink-0" />
            <span
              title={displayCaption}
              className="min-w-0 truncate text-xs sm:text-[13px] font-semibold text-[var(--gs-text)]"
            >
              {displayCaption}
            </span>
            {items.length > 1 && (
              <span
                data-testid="media-lightbox-counter"
                className="gs-badge gs-badge-neutral shrink-0 px-2 py-0.5 text-[10.5px] font-mono tabular-nums"
              >
                {safeIndex + 1} / {items.length}
              </span>
            )}
            <span className="gs-badge gs-badge-neutral hidden sm:inline-flex shrink-0 px-1.5 py-0 text-[10px] font-mono">
              {formatLabel}
            </span>
            {naturalSize && naturalSize.width > 0 && naturalSize.height > 0 && (
              <span className="hidden md:inline-flex shrink-0 text-[11px] font-mono tabular-nums gs-text-muted">
                {naturalSize.width}×{naturalSize.height}
              </span>
            )}
            {typeof activeItem.sizeBytes === "number" && activeItem.sizeBytes > 0 && (
              <span className="hidden lg:inline-flex shrink-0 text-[11px] font-mono tabular-nums gs-text-muted">
                {formatBytes(activeItem.sizeBytes)}
              </span>
            )}
            {activeItem.sourceLabel && (
              <span className="hidden md:inline-flex shrink-0 rounded-md border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[10px] gs-text-secondary">
                {activeItem.sourceLabel}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenInRightDock && (
              <button
                type="button"
                data-testid="media-lightbox-open-dock"
                title="在右侧栏打开图片"
                onClick={() => onOpenInRightDock(activeItem)}
                className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium"
              >
                <StudioIcon name="panel-right-open" size="xs" />
                <span className="hidden sm:inline">在右侧栏打开</span>
              </button>
            )}
            {extraActions?.(activeItem)}
            <button
              type="button"
              data-testid="media-lightbox-info-toggle"
              aria-expanded={infoOpen}
              title="查看完整路径与图片元数据 (I)"
              onClick={() => setInfoOpen((v) => !v)}
              className={`gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium ${
                infoOpen ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)]" : ""
              }`}
            >
              <StudioIcon name="info" size="xs" />
              <span className="hidden sm:inline">详情</span>
            </button>
            <a
              href={activeItem.src}
              target="_blank"
              rel="noopener noreferrer"
              title="在新标签打开原图"
              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium"
            >
              <StudioIcon name="external-link" size="xs" />
              <span className="hidden sm:inline">原图</span>
            </a>
            <button
              ref={closeBtnRef}
              type="button"
              data-testid="media-lightbox-close"
              aria-label={closeAriaLabel}
              onClick={onClose}
              className="gs-btn-ghost inline-flex h-7 w-7 items-center justify-center rounded-lg border gs-text-secondary hover:text-[var(--gs-text)]"
            >
              <StudioIcon name="close" size="sm" />
            </button>
          </div>
        </header>

        {/* 可折叠图片元信息抽屉 */}
        {infoOpen && (
          <div
            data-testid="media-lightbox-info-panel"
            className="border-b border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2.5 sm:px-4 text-[11.5px] space-y-1.5"
          >
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="font-medium text-[var(--gs-text)] break-words [overflow-wrap:anywhere]">
                说明：{displayCaption}
              </span>
              <span className="font-mono gs-text-muted">格式：{formatLabel}</span>
              {naturalSize && naturalSize.width > 0 && naturalSize.height > 0 && (
                <span className="font-mono tabular-nums gs-text-muted">
                  尺寸：{naturalSize.width} × {naturalSize.height} px
                </span>
              )}
              {typeof activeItem.sizeBytes === "number" && activeItem.sizeBytes > 0 && (
                <span className="font-mono tabular-nums gs-text-muted">
                  大小：{formatBytes(activeItem.sizeBytes)}
                </span>
              )}
            </div>
            {displaySourcePath && (
              <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                <code className="min-w-0 flex-1 font-mono text-[11px] gs-text-secondary break-all">
                  来源：{displaySourcePath}
                </code>
                <button
                  type="button"
                  onClick={handleCopyPath}
                  className="gs-btn-ghost inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px]"
                >
                  <StudioIcon name={copiedPath ? "check" : "copy"} size="xs" />
                  <span>{copiedPath ? "已复制" : "复制路径"}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* 主交互舞台（滚轮缩放 / 双指缩放 / 拖拽平移 / 前后切换） */}
        <div
          ref={stageRef}
          data-testid="media-lightbox-stage"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUpOrCancel}
          onPointerCancel={handlePointerUpOrCancel}
          onDoubleClick={handleStageDoubleClick}
          style={{ touchAction: "none" }}
          className={`gs-media-lightbox-stage relative flex-1 min-h-0 overflow-hidden flex items-center justify-center select-none ${stageBgClass} ${
            isDragging
              ? "cursor-grabbing"
              : isPannable
                ? "cursor-grab"
                : "cursor-zoom-in"
          }`}
        >
          {status === "error" ? (
            <div
              data-testid="media-lightbox-error"
              className="mx-4 max-w-md rounded-2xl border border-[var(--gs-warning-border)] bg-[var(--gs-warning-soft)] p-5 text-xs space-y-2.5"
            >
              <div className="flex items-center gap-2 font-semibold text-[var(--gs-text)]">
                <StudioIcon name="alert-triangle" size="md" tone="warning" />
                <span>图片原图加载失败：{displayCaption}</span>
              </div>
              {displaySourcePath && (
                <p className="font-mono text-[11px] gs-text-secondary break-all">
                  {displaySourcePath}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setStatus("loading");
                    setReloadNonce((n) => n + 1);
                  }}
                  className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium"
                >
                  <StudioIcon name="retry" size="xs" />
                  <span>重试加载</span>
                </button>
                <a
                  href={activeItem.src}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium"
                >
                  <StudioIcon name="external-link" size="xs" />
                  <span>新窗口打开</span>
                </a>
              </div>
            </div>
          ) : (
            <div
              data-testid="media-lightbox-canvas"
              className={`relative shrink-0 flex items-center justify-center will-change-transform ${
                isDragging || reducedMotion ? "" : "gs-media-canvas-smooth"
              }`}
              style={{
                transform: `translate3d(${transform.offsetX}px, ${transform.offsetY}px, 0) scale(${transform.scale})`,
                transformOrigin: "center center",
              }}
            >
              <img
                ref={imgRef}
                key={`${activeItem.id}:${reloadNonce}`}
                data-testid="media-lightbox-image"
                src={activeItem.src}
                alt={displayCaption}
                draggable={false}
                onLoad={(e) => {
                  const nw = e.currentTarget.naturalWidth;
                  const nh = e.currentTarget.naturalHeight;
                  setStatus("loaded");
                  if (nw > 0 && nh > 0) {
                    const loadedNat = { width: nw, height: nh };
                    setNaturalSize(loadedNat);
                    setTransform(
                      createFitTransform(loadedNat, effectiveViewport, 28),
                    );
                  }
                }}
                onError={() => setStatus("error")}
                style={
                  naturalSize && naturalSize.width > 0 && naturalSize.height > 0
                    ? {
                        width: naturalSize.width,
                        height: naturalSize.height,
                        maxWidth: "none",
                        maxHeight: "none",
                      }
                    : undefined
                }
                className={
                  naturalSize && naturalSize.width > 0 && naturalSize.height > 0
                    ? "block shrink-0 select-none rounded-sm border border-[var(--gs-border)]"
                    : "block shrink-0 max-h-[72dvh] max-w-[88vw] select-none rounded-sm border border-[var(--gs-border)] object-contain"
                }
              />
              {selectedRegion && selectedRegion.w > 0.01 && selectedRegion.h > 0.01 && (
                <div
                  data-testid="media-lightbox-region-box"
                  className="pointer-events-none absolute border-2 border-dashed border-[var(--gs-accent)] bg-[var(--gs-surface)]/15"
                  style={{
                    left: `${selectedRegion.x * 100}%`,
                    top: `${selectedRegion.y * 100}%`,
                    width: `${selectedRegion.w * 100}%`,
                    height: `${selectedRegion.h * 100}%`,
                  }}
                />
              )}
            </div>
          )}

          {status === "loading" && (
            <div
              data-testid="media-lightbox-loading"
              className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 inline-flex items-center gap-1.5 rounded-full border border-[var(--gs-border)] bg-[var(--gs-surface)] px-3 py-1 text-[11px] gs-text-secondary"
            >
              <StudioIcon name="loader" size="xs" spin />
              <span>正在加载原图…</span>
            </div>
          )}

          {/* 桌面端左右切换浮钮（不遮挡核心居中区域，保持实色高对比底色） */}
          {items.length > 1 && (
            <>
              <button
                type="button"
                data-testid="media-lightbox-prev"
                aria-label="上一张图片"
                onClick={(e) => {
                  e.stopPropagation();
                  onIndexChange(stepGalleryIndex(safeIndex, -1, items.length));
                }}
                className="hidden sm:inline-flex absolute left-3 top-1/2 -translate-y-1/2 h-9 w-9 items-center justify-center rounded-full border border-[var(--gs-border-strong)] bg-[var(--gs-surface)] text-[var(--gs-text)] hover:bg-[var(--gs-surface-hover)] transition"
              >
                <StudioIcon name="chevron-left" size="md" />
              </button>
              <button
                type="button"
                data-testid="media-lightbox-next"
                aria-label="下一张图片"
                onClick={(e) => {
                  e.stopPropagation();
                  onIndexChange(stepGalleryIndex(safeIndex, 1, items.length));
                }}
                className="hidden sm:inline-flex absolute right-3 top-1/2 -translate-y-1/2 h-9 w-9 items-center justify-center rounded-full border border-[var(--gs-border-strong)] bg-[var(--gs-surface)] text-[var(--gs-text)] hover:bg-[var(--gs-surface-hover)] transition"
              >
                <StudioIcon name="chevron-right" size="md" />
              </button>
            </>
          )}
        </div>

        {/* 底部统一缩放、背景切换与多图缩略轨 */}
        <footer className="border-t border-[var(--gs-border)] bg-[var(--gs-surface)] px-3 py-2 sm:px-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* 缩放控制簇 */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                data-testid="media-lightbox-zoom-out"
                aria-label="缩小"
                title="缩小 (-)"
                disabled={transform.scale <= zoomBounds.minScale + 0.005}
                onClick={() =>
                  setTransform((prev) =>
                    stepMediaZoom(
                      prev,
                      "out",
                      effectiveNatural,
                      effectiveViewport,
                      fitScale,
                    ),
                  )
                }
                className="gs-btn-ghost inline-flex h-7 w-7 items-center justify-center rounded-lg border disabled:opacity-40"
              >
                <StudioIcon name="zoom-out" size="xs" />
              </button>
              <span
                data-testid="media-lightbox-zoom-level"
                className="min-w-[46px] text-center font-mono text-[11px] font-semibold tabular-nums text-[var(--gs-text)]"
              >
                {zoomPercent}%
              </span>
              <button
                type="button"
                data-testid="media-lightbox-zoom-in"
                aria-label="放大"
                title="放大 (+)"
                disabled={transform.scale >= zoomBounds.maxScale - 0.005}
                onClick={() =>
                  setTransform((prev) =>
                    stepMediaZoom(
                      prev,
                      "in",
                      effectiveNatural,
                      effectiveViewport,
                      fitScale,
                    ),
                  )
                }
                className="gs-btn-ghost inline-flex h-7 w-7 items-center justify-center rounded-lg border disabled:opacity-40"
              >
                <StudioIcon name="zoom-in" size="xs" />
              </button>
              <button
                type="button"
                data-testid="media-lightbox-fit"
                title="适配屏幕 (0 / F)"
                onClick={resetToFit}
                className={`gs-btn-ghost inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium ${
                  transform.mode === "fit"
                    ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] text-[var(--gs-text)]"
                    : ""
                }`}
              >
                <StudioIcon name="fit-screen" size="xs" />
                <span>适配</span>
              </button>
              <button
                type="button"
                data-testid="media-lightbox-actual"
                title="实际像素尺寸 1:1 (1)"
                onClick={() =>
                  setTransform(
                    createActualTransform(effectiveNatural, effectiveViewport),
                  )
                }
                className={`gs-btn-ghost inline-flex h-7 items-center rounded-lg border px-2 font-mono text-[11px] font-medium ${
                  transform.mode === "actual"
                    ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] text-[var(--gs-text)]"
                    : ""
                }`}
              >
                1:1
              </button>
            </div>

            {/* 移动窄屏前后切换按钮 */}
            {items.length > 1 && (
              <div className="flex sm:hidden items-center gap-1">
                <button
                  type="button"
                  aria-label="上一张"
                  onClick={() =>
                    onIndexChange(stepGalleryIndex(safeIndex, -1, items.length))
                  }
                  className="gs-btn-ghost inline-flex h-7 w-7 items-center justify-center rounded-lg border"
                >
                  <StudioIcon name="chevron-left" size="xs" />
                </button>
                <button
                  type="button"
                  aria-label="下一张"
                  onClick={() =>
                    onIndexChange(stepGalleryIndex(safeIndex, 1, items.length))
                  }
                  className="gs-btn-ghost inline-flex h-7 w-7 items-center justify-center rounded-lg border"
                >
                  <StudioIcon name="chevron-right" size="xs" />
                </button>
              </div>
            )}

            {/* 舞台底色与路径摘要 */}
            <div className="flex items-center gap-2 min-w-0">
              {onSubmitRegionSteer && (
                <button
                  type="button"
                  data-testid="media-lightbox-annotate-toggle"
                  onClick={() => {
                    setAnnotateMode((prev) => !prev);
                    setSelectedRegion(null);
                  }}
                  className={`gs-btn-ghost inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium ${
                    annotateMode
                      ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] text-[var(--gs-text-strong)]"
                      : ""
                  }`}
                >
                  <span>{annotateMode ? "完成框选" : "框选批注"}</span>
                </button>
              )}
              {displaySourcePath && (
                <span
                  title={displaySourcePath}
                  className="hidden lg:inline-block max-w-[260px] truncate font-mono text-[10.5px] gs-text-muted"
                >
                  {displaySourcePath}
                </span>
              )}
              <div
                role="group"
                aria-label="预览底色切换"
                className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-0.5 text-[10.5px]"
              >
                {(
                  [
                    ["checker", "网格"],
                    ["dark", "暗底"],
                    ["light", "亮底"],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setBackdrop(mode)}
                    className={`rounded-md px-1.5 py-0.5 transition ${
                      backdrop === mode
                        ? "bg-[var(--gs-surface)] font-semibold text-[var(--gs-text)]"
                        : "gs-text-muted hover:text-[var(--gs-text)]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className="hidden xl:inline text-[10.5px] gs-text-muted shrink-0">
                滚轮缩放 · 拖拽平移 · Esc 关闭
              </span>
            </div>
          </div>

          {/* 框选区域批注提交栏 */}
          {onSubmitRegionSteer && annotateMode && activeItem && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!regionNote.trim() || submittingRegion) return;
                setSubmittingRegion(true);
                try {
                  await onSubmitRegionSteer({
                    item: activeItem,
                    region: selectedRegion ?? { x: 0, y: 0, w: 1, h: 1 },
                    note: regionNote.trim(),
                  });
                  setRegionNote("");
                  setSelectedRegion(null);
                  setAnnotateMode(false);
                  onClose();
                } finally {
                  setSubmittingRegion(false);
                }
              }}
              className="flex flex-wrap items-center gap-2 pt-1 border-t border-[var(--gs-hairline)]"
            >
              <input
                type="text"
                data-testid="media-lightbox-region-note"
                value={regionNote}
                onChange={(e) => setRegionNote(e.target.value)}
                placeholder="拖拽框选图中局部后，在此输入纠偏说明…"
                className="gs-input flex-1 min-w-[200px] h-7 px-2.5 text-xs"
              />
              <button
                type="submit"
                data-testid="media-lightbox-region-submit"
                disabled={!regionNote.trim() || submittingRegion}
                className="gs-btn-primary inline-flex h-7 items-center rounded-lg px-2.5 text-[11px] font-semibold disabled:opacity-40"
              >
                提交局部纠偏
              </button>
            </form>
          )}

          {/* 多图缩略轨 */}
          {items.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 gs-scroll-pane">
              {items.map((item, idx) => {
                const selected = idx === safeIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onIndexChange(idx)}
                    title={item.alt || item.title}
                    className={`h-10 w-14 shrink-0 overflow-hidden rounded-lg border transition ${
                      selected
                        ? "border-[var(--gs-accent)] ring-1 ring-[var(--gs-accent)]"
                        : "border-[var(--gs-border)] opacity-75 hover:opacity-100"
                    }`}
                  >
                    <img
                      src={item.thumbnailSrc ?? item.src}
                      alt={item.alt || item.title || `第 ${idx + 1} 张`}
                      className="h-full w-full object-cover bg-[var(--gs-surface-subtle)]"
                    />
                  </button>
                );
              })}
            </div>
          )}
        </footer>
      </div>
    </div>
  );

  if (typeof document !== "undefined" && document.body) {
    return createPortal(content, document.body);
  }
  return content;
}
