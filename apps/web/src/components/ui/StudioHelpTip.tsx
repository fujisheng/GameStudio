import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { StudioIcon } from "../icons";
import {
  computeHelpTipPosition,
  type HelpTipPlacement,
  type HelpTipPosition,
} from "../../lib/help-tip";

export interface StudioHelpTipProps {
  content: string;
  title?: string;
  label?: string;
  placement?: HelpTipPlacement;
  className?: string;
  testId?: string;
}

export function StudioHelpTip({
  content,
  title,
  label,
  placement = "bottom",
  className = "",
  testId,
}: StudioHelpTipProps) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState<HelpTipPosition | null>(null);
  const popoverId = useId();

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleHoverClose = () => {
    clearCloseTimer();
    if (pinned || typeof window === "undefined") return;
    closeTimerRef.current = window.setTimeout(() => {
      setOpen(false);
    }, 120);
  };

  const closeAll = () => {
    clearCloseTimer();
    setPinned(false);
    setOpen(false);
  };

  const updatePosition = () => {
    const anchorEl = triggerRef.current;
    if (!anchorEl || typeof window === "undefined") return;
    const anchorRect = anchorEl.getBoundingClientRect();
    const measured = popoverRef.current?.getBoundingClientRect();
    const popoverSize = {
      width: measured && measured.width > 0 ? measured.width : 272,
      height: measured && measured.height > 0 ? measured.height : 96,
    };
    const nextPos = computeHelpTipPosition(
      anchorRect,
      popoverSize,
      { width: window.innerWidth, height: window.innerHeight },
      placement,
    );
    setPos(nextPos);
  };

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    updatePosition();
    const raf =
      typeof requestAnimationFrame === "function"
        ? requestAnimationFrame(updatePosition)
        : 0;
    return () => {
      if (raf && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(raf);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, placement, content, title]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: Event) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        triggerRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      closeAll();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeAll();
      }
    };
    const handleViewportChange = () => {
      updatePosition();
    };

    document.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    return () => clearCloseTimer();
  }, []);

  const ariaLabel = label ?? (title ? `查看「${title}」说明` : "查看帮助说明");

  const popoverNode =
    open && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={popoverRef}
            id={popoverId}
            role="tooltip"
            data-testid="studio-help-tip-popover"
            data-placement={pos?.placement ?? placement}
            style={{
              position: "fixed",
              top: pos ? `${pos.top}px` : "10px",
              left: pos ? `${pos.left}px` : "10px",
            }}
            onClick={(e) => e.stopPropagation()}
            onMouseEnter={() => {
              clearCloseTimer();
              setOpen(true);
            }}
            onMouseLeave={() => {
              if (!pinned) {
                scheduleHoverClose();
              }
            }}
            className="gs-help-popover gs-glass-popover z-[85] w-[min(296px,calc(100vw-20px))] rounded-xl border px-3 py-2.5 text-left"
          >
            <div className="flex items-start justify-between gap-2">
              {title ? (
                <div className="text-[12px] font-semibold leading-snug gs-text-strong">
                  {title}
                </div>
              ) : (
                <span className="sr-only">说明</span>
              )}
              <button
                type="button"
                aria-label="关闭说明"
                onClick={(e) => {
                  e.stopPropagation();
                  closeAll();
                }}
                className="gs-help-close -mr-0.5 -mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md gs-text-muted hover:text-[var(--gs-text-strong)] transition"
              >
                <StudioIcon name="close" size="xs" />
              </button>
            </div>
            <p className="mt-1 text-[12px] leading-[1.6] gs-text-secondary break-words">
              {content}
            </p>
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-testid={testId}
        data-open={open ? "true" : "false"}
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-describedby={open ? popoverId : undefined}
        onMouseEnter={() => {
          clearCloseTimer();
          setOpen(true);
        }}
        onMouseLeave={() => {
          if (!pinned) {
            scheduleHoverClose();
          }
        }}
        onFocus={() => {
          clearCloseTimer();
          setOpen(true);
        }}
        onBlur={(e) => {
          const next = e.relatedTarget as Node | null;
          if (next && popoverRef.current?.contains(next)) {
            return;
          }
          if (!pinned) {
            closeAll();
          }
        }}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          clearCloseTimer();
          if (open && pinned) {
            closeAll();
          } else {
            setPinned(true);
            setOpen(true);
          }
        }}
        className={`gs-help-trigger inline-flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-full transition ${className}`.trim()}
      >
        <StudioIcon name="help-circle" size="xs" />
      </button>
      {popoverNode}
    </>
  );
}
