import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";

export interface PanelResizeHandleProps {
  side: "left" | "right";
  testId: string;
  ariaLabel: string;
  width: number;
  minWidth: number;
  maxWidth: number;
  defaultWidth: number;
  onWidthChange: (nextWidth: number) => void;
  onReset: () => void;
  onResizeStart?: () => void;
  onResizeEnd?: () => void;
  className?: string;
}

type BoundaryState = "none" | "min" | "max";

interface DragSession {
  mode: "pointer" | "mouse";
  pointerId: number | null;
  targetEl: HTMLDivElement | null;
  hasPointerCapture: boolean;
  startX: number;
  startWidth: number;
  prevBodyCursor: string;
  prevBodyUserSelect: string;
  removeListeners: () => void;
}

const KEY_STEP_NORMAL = 16;
const KEY_STEP_SHIFT = 32;

export function PanelResizeHandle({
  side,
  testId,
  ariaLabel,
  width,
  minWidth,
  maxWidth,
  defaultWidth,
  onWidthChange,
  onReset,
  onResizeStart,
  onResizeEnd,
  className,
}: PanelResizeHandleProps) {
  const [isHovered, setIsHovered] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [boundary, setBoundary] = useState<BoundaryState>("none");
  const [liveWidth, setLiveWidth] = useState(width);

  const handleRef = useRef<HTMLDivElement | null>(null);
  const dragSessionRef = useRef<DragSession | null>(null);
  const lastCommittedWidthRef = useRef(width);

  const sideRef = useRef(side);
  sideRef.current = side;
  const widthRef = useRef(width);
  widthRef.current = width;
  const minWidthRef = useRef(minWidth);
  minWidthRef.current = minWidth;
  const maxWidthRef = useRef(maxWidth);
  maxWidthRef.current = maxWidth;
  const onWidthChangeRef = useRef(onWidthChange);
  onWidthChangeRef.current = onWidthChange;
  const onResetRef = useRef(onReset);
  onResetRef.current = onReset;
  const onResizeStartRef = useRef(onResizeStart);
  onResizeStartRef.current = onResizeStart;
  const onResizeEndRef = useRef(onResizeEnd);
  onResizeEndRef.current = onResizeEnd;

  const finishDrag = useCallback(
    (releasePoint?: { x: number; y: number } | null) => {
      const session = dragSessionRef.current;
      if (!session) return;
      dragSessionRef.current = null;
      session.removeListeners();

      if (
        session.hasPointerCapture &&
        session.pointerId !== null &&
        session.targetEl
      ) {
        try {
          session.targetEl.releasePointerCapture?.(session.pointerId);
        } catch {
          // ignore pointer release errors on detached elements
        }
      }

      if (typeof document !== "undefined") {
        document.body.style.cursor = session.prevBodyCursor;
        document.body.style.userSelect = session.prevBodyUserSelect;
      }

      setIsDragging(false);
      setBoundary("none");
      if (releasePoint === null) {
        setIsHovered(false);
      } else if (releasePoint) {
        const rect = handleRef.current?.getBoundingClientRect();
        if (rect && (rect.width > 0 || rect.height > 0)) {
          setIsHovered(
            releasePoint.x >= rect.left &&
              releasePoint.x <= rect.right &&
              releasePoint.y >= rect.top &&
              releasePoint.y <= rect.bottom,
          );
        }
      }
      onResizeEndRef.current?.();
    },
    [],
  );

  const handleMoveClientX = useCallback((clientX: number) => {
    const session = dragSessionRef.current;
    if (!session) return;

    const delta =
      sideRef.current === "left"
        ? clientX - session.startX
        : session.startX - clientX;
    const raw = session.startWidth + delta;
    const min = minWidthRef.current;
    const max = Math.max(min, maxWidthRef.current);
    const clamped = Math.min(max, Math.max(min, Math.round(raw)));

    const nextBoundary: BoundaryState =
      raw <= min ? "min" : raw >= max ? "max" : "none";
    setBoundary(nextBoundary);
    setLiveWidth(clamped);

    if (clamped !== lastCommittedWidthRef.current) {
      lastCommittedWidthRef.current = clamped;
      onWidthChangeRef.current(clamped);
    }
  }, []);

  useEffect(() => {
    return () => {
      finishDrag(null);
    };
  }, [finishDrag]);

  const startDrag = (
    mode: "pointer" | "mouse",
    clientX: number,
    pointerId: number | null,
    targetEl: HTMLDivElement | null,
  ) => {
    if (dragSessionRef.current) return;

    let hasPointerCapture = false;
    if (mode === "pointer" && pointerId !== null && targetEl) {
      try {
        targetEl.setPointerCapture?.(pointerId);
        hasPointerCapture = true;
      } catch {
        hasPointerCapture = false;
      }
    }

    const prevBodyCursor =
      typeof document !== "undefined" ? document.body.style.cursor : "";
    const prevBodyUserSelect =
      typeof document !== "undefined" ? document.body.style.userSelect : "";

    if (typeof document !== "undefined") {
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
    }

    const onPointerMove = (event: PointerEvent) => {
      if (
        dragSessionRef.current?.mode === "pointer" &&
        (dragSessionRef.current.pointerId === null ||
          event.pointerId === dragSessionRef.current.pointerId)
      ) {
        handleMoveClientX(event.clientX);
      }
    };
    const onPointerUp = (event: PointerEvent) => {
      if (
        dragSessionRef.current?.mode === "pointer" &&
        (dragSessionRef.current.pointerId === null ||
          event.pointerId === dragSessionRef.current.pointerId)
      ) {
        finishDrag({ x: event.clientX, y: event.clientY });
      }
    };
    const onPointerCancel = (event: PointerEvent) => {
      if (
        dragSessionRef.current?.mode === "pointer" &&
        (dragSessionRef.current.pointerId === null ||
          event.pointerId === dragSessionRef.current.pointerId)
      ) {
        finishDrag(null);
      }
    };
    const onMouseMove = (event: MouseEvent) => {
      if (dragSessionRef.current?.mode === "mouse") {
        handleMoveClientX(event.clientX);
      }
    };
    const onMouseUp = (event: MouseEvent) => {
      if (dragSessionRef.current?.mode === "mouse") {
        finishDrag({ x: event.clientX, y: event.clientY });
      }
    };
    const onWindowBlur = () => {
      finishDrag(null);
    };

    const removeListeners = () => {
      if (typeof window === "undefined") return;
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      window.removeEventListener("blur", onWindowBlur);
    };

    if (typeof window !== "undefined") {
      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onPointerCancel);
      window.addEventListener("mousemove", onMouseMove);
      window.addEventListener("mouseup", onMouseUp);
      window.addEventListener("blur", onWindowBlur);
    }

    const startWidth = widthRef.current;
    lastCommittedWidthRef.current = startWidth;
    dragSessionRef.current = {
      mode,
      pointerId,
      targetEl,
      hasPointerCapture,
      startX: clientX,
      startWidth,
      prevBodyCursor,
      prevBodyUserSelect,
      removeListeners,
    };

    setLiveWidth(startWidth);
    setBoundary("none");
    setIsDragging(true);
    onResizeStartRef.current?.();
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }
    event.preventDefault();
    startDrag("pointer", event.clientX, event.pointerId, event.currentTarget);
  };

  const handleMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    if (dragSessionRef.current) {
      return;
    }
    startDrag("mouse", event.clientX, null, event.currentTarget);
  };

  const handleDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (widthRef.current !== defaultWidth) {
      setIsHovered(false);
    }
    onResetRef.current();
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? KEY_STEP_SHIFT : KEY_STEP_NORMAL;
    const min = minWidthRef.current;
    const max = Math.max(min, maxWidthRef.current);
    let next: number | null = null;

    if (event.key === "ArrowRight") {
      next = sideRef.current === "left" ? widthRef.current + step : widthRef.current - step;
    } else if (event.key === "ArrowLeft") {
      next = sideRef.current === "left" ? widthRef.current - step : widthRef.current + step;
    } else if (event.key === "Home") {
      next = min;
    } else if (event.key === "End") {
      next = max;
    } else if (event.key === "Enter" || event.key === "0") {
      event.preventDefault();
      onResetRef.current();
      return;
    }

    if (next !== null) {
      event.preventDefault();
      const clamped = Math.min(max, Math.max(min, Math.round(next)));
      onWidthChangeRef.current(clamped);
    }
  };

  return (
    <>
      {isDragging &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            data-testid="panel-resize-overlay"
            aria-hidden="true"
            className="fixed inset-0 z-50 cursor-col-resize select-none"
          />,
          document.body,
        )}

      <div
        ref={handleRef}
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label={ariaLabel}
        aria-valuemin={minWidth}
        aria-valuemax={maxWidth}
        aria-valuenow={width}
        aria-valuetext={`${width}px`}
        data-testid={testId}
        data-side={side}
        data-hovered={isHovered ? "true" : "false"}
        data-dragging={isDragging ? "true" : "false"}
        data-boundary={isDragging ? boundary : "none"}
        data-tauri-drag-region="false"
        title={`${ariaLabel} · 双击重置默认 (${defaultWidth}px)`}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        onPointerDown={handlePointerDown}
        onMouseDown={handleMouseDown}
        onDoubleClick={handleDoubleClick}
        onKeyDown={handleKeyDown}
        className={`gs-resize-handle hidden lg:flex items-center justify-center ${className ?? ""}`}
      >
        <span
          data-testid={`${testId}-grip`}
          data-visible={isHovered || isDragging ? "true" : "false"}
          aria-hidden="true"
          className="gs-resize-grip inline-flex shrink-0 items-center justify-center"
        >
          <span className="gs-resize-grip-dots grid grid-cols-2 gap-[2px]">
            <span className="gs-resize-grip-dot" />
            <span className="gs-resize-grip-dot" />
            <span className="gs-resize-grip-dot" />
            <span className="gs-resize-grip-dot" />
            <span className="gs-resize-grip-dot" />
            <span className="gs-resize-grip-dot" />
          </span>
        </span>
        {isDragging && (
          <span
            data-testid={`${testId}-readout`}
            className="gs-resize-readout font-mono tabular-nums"
          >
            {liveWidth}px
            {boundary === "min"
              ? " · 最窄"
              : boundary === "max"
                ? " · 最宽"
                : ""}
          </span>
        )}
      </div>
    </>
  );
}
