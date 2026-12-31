import {
  cloneElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

export type StudioTooltipPlacement = "top" | "bottom" | "left" | "right";

export interface StudioTooltipProps {
  content: ReactNode;
  shortcut?: string;
  placement?: StudioTooltipPlacement;
  delayMs?: number;
  disabled?: boolean;
  testId?: string;
  children: ReactElement;
}

const TOOLTIP_GAP_PX = 6;
const VIEWPORT_MARGIN_PX = 8;

type TriggerChildProps = {
  "aria-describedby"?: string;
  onMouseEnter?: (event: ReactMouseEvent<HTMLElement>) => void;
  onMouseLeave?: (event: ReactMouseEvent<HTMLElement>) => void;
  onFocus?: (event: ReactFocusEvent<HTMLElement>) => void;
  onBlur?: (event: ReactFocusEvent<HTMLElement>) => void;
  onPointerDown?: (event: ReactPointerEvent<HTMLElement>) => void;
};

function computeTooltipCoords(
  anchorRect: DOMRect,
  tipWidth: number,
  tipHeight: number,
  preferred: StudioTooltipPlacement,
): { top: number; left: number; placement: StudioTooltipPlacement } {
  const vw = typeof window !== "undefined" ? window.innerWidth || 1440 : 1440;
  const vh = typeof window !== "undefined" ? window.innerHeight || 900 : 900;

  let placement = preferred;
  if (preferred === "top" && anchorRect.top - tipHeight - TOOLTIP_GAP_PX < VIEWPORT_MARGIN_PX) {
    placement = "bottom";
  } else if (
    preferred === "bottom" &&
    anchorRect.bottom + tipHeight + TOOLTIP_GAP_PX > vh - VIEWPORT_MARGIN_PX
  ) {
    placement = "top";
  } else if (
    preferred === "left" &&
    anchorRect.left - tipWidth - TOOLTIP_GAP_PX < VIEWPORT_MARGIN_PX
  ) {
    placement = "right";
  } else if (
    preferred === "right" &&
    anchorRect.right + tipWidth + TOOLTIP_GAP_PX > vw - VIEWPORT_MARGIN_PX
  ) {
    placement = "left";
  }

  let top = 0;
  let left = 0;
  switch (placement) {
    case "bottom":
      top = anchorRect.bottom + TOOLTIP_GAP_PX;
      left = anchorRect.left + anchorRect.width / 2 - tipWidth / 2;
      break;
    case "left":
      top = anchorRect.top + anchorRect.height / 2 - tipHeight / 2;
      left = anchorRect.left - tipWidth - TOOLTIP_GAP_PX;
      break;
    case "right":
      top = anchorRect.top + anchorRect.height / 2 - tipHeight / 2;
      left = anchorRect.right + TOOLTIP_GAP_PX;
      break;
    case "top":
    default:
      top = anchorRect.top - tipHeight - TOOLTIP_GAP_PX;
      left = anchorRect.left + anchorRect.width / 2 - tipWidth / 2;
      break;
  }

  return {
    top: Math.max(VIEWPORT_MARGIN_PX, Math.min(top, vh - tipHeight - VIEWPORT_MARGIN_PX)),
    left: Math.max(VIEWPORT_MARGIN_PX, Math.min(left, vw - tipWidth - VIEWPORT_MARGIN_PX)),
    placement,
  };
}

/**
 * UI v3 统一 Tooltip 原语（默认 280ms 延迟、Portal 防裁切、支持平台感知 <kbd> 快捷键）。
 */
export function StudioTooltip({
  content,
  shortcut,
  placement = "bottom",
  delayMs = 280,
  disabled = false,
  testId,
  children,
}: StudioTooltipProps) {
  const tooltipId = useId();
  const anchorElRef = useRef<HTMLElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const pointerDownActiveRef = useRef(false);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    placement: StudioTooltipPlacement;
  } | null>(null);

  const hasContent = content !== null && content !== undefined && content !== false && content !== "";

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const hide = useCallback(() => {
    clearTimer();
    setOpen(false);
  }, [clearTimer]);

  const showNow = useCallback(
    (el?: HTMLElement | null) => {
      if (disabled || !hasContent) return;
      clearTimer();
      if (el) anchorElRef.current = el;
      setOpen(true);
    },
    [clearTimer, disabled, hasContent],
  );

  const scheduleShow = useCallback(
    (el: HTMLElement | null) => {
      if (disabled || !hasContent || typeof window === "undefined") return;
      clearTimer();
      anchorElRef.current = el;
      if (delayMs <= 0) {
        setOpen(true);
        return;
      }
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setOpen(true);
      }, delayMs);
    },
    [clearTimer, delayMs, disabled, hasContent],
  );

  const updateCoords = useCallback(() => {
    const anchor = anchorElRef.current;
    if (!anchor) return;
    const anchorRect = anchor.getBoundingClientRect();
    const measured = tipRef.current?.getBoundingClientRect();
    const width = measured && measured.width > 0 ? measured.width : 84;
    const height = measured && measured.height > 0 ? measured.height : 24;
    setCoords(computeTooltipCoords(anchorRect, width, height, placement));
  }, [placement]);

  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }
    updateCoords();
  }, [open, updateCoords, content, shortcut]);

  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const onEscape = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") hide();
    };
    const onViewport = () => updateCoords();
    window.addEventListener("keydown", onEscape, true);
    window.addEventListener("resize", onViewport);
    window.addEventListener("scroll", onViewport, true);
    return () => {
      window.removeEventListener("keydown", onEscape, true);
      window.removeEventListener("resize", onViewport);
      window.removeEventListener("scroll", onViewport, true);
    };
  }, [hide, open, updateCoords]);

  useEffect(() => () => clearTimer(), [clearTimer]);

  useEffect(() => {
    if (disabled || !hasContent) {
      hide();
    }
  }, [disabled, hasContent, hide]);

  if (!hasContent || disabled) {
    return children;
  }

  const childProps = (children.props ?? {}) as TriggerChildProps;
  const mergedDescribedBy = open
    ? [childProps["aria-describedby"], tooltipId].filter(Boolean).join(" ")
    : childProps["aria-describedby"];

  const trigger = cloneElement(children as ReactElement<TriggerChildProps>, {
    "aria-describedby": mergedDescribedBy || undefined,
    onMouseEnter: (event: ReactMouseEvent<HTMLElement>) => {
      childProps.onMouseEnter?.(event);
      scheduleShow(event.currentTarget);
    },
    onMouseLeave: (event: ReactMouseEvent<HTMLElement>) => {
      childProps.onMouseLeave?.(event);
      hide();
    },
    onFocus: (event: ReactFocusEvent<HTMLElement>) => {
      childProps.onFocus?.(event);
      if (pointerDownActiveRef.current) {
        pointerDownActiveRef.current = false;
        return;
      }
      showNow(event.currentTarget);
    },
    onBlur: (event: ReactFocusEvent<HTMLElement>) => {
      pointerDownActiveRef.current = false;
      childProps.onBlur?.(event);
      hide();
    },
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      pointerDownActiveRef.current = true;
      childProps.onPointerDown?.(event);
      hide();
    },
  });

  const portal =
    open && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={tipRef}
            id={tooltipId}
            role="tooltip"
            data-testid={testId ?? "studio-tooltip"}
            data-placement={coords?.placement ?? placement}
            style={{
              top: coords ? `${coords.top}px` : "8px",
              left: coords ? `${coords.left}px` : "8px",
            }}
            className="gs-tooltip-popover gs-ring-hairline-menu pointer-events-none fixed z-[95] inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium leading-[15px] whitespace-nowrap"
          >
            <span>{content}</span>
            {shortcut ? (
              <kbd className="rounded-[4px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-1 py-0.5 font-mono text-[11px] leading-none text-[var(--muted-foreground,var(--gs-text-muted))]">
                {shortcut}
              </kbd>
            ) : null}
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      {trigger}
      {portal}
    </>
  );
}
