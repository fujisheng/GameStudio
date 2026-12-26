import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

export interface ComposerPopoverAnchorProps {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  width?: number;
  maxHeight?: number;
  align?: "start" | "end" | "stretch";
  role?: string;
  ariaLabel?: string;
  testId?: string;
  className?: string;
  children: ReactNode;
}

const VIEWPORT_PADDING = 8;
const POPOVER_GAP = 8;

/**
 * Portal-based upward popover anchor for composer menus, @mentions, /commands,
 * and message-type pickers. Anchors to the enclosing `[data-chat-composer-shell]`
 * top edge so menus never obscure the textarea or get clipped by overflow-hidden containers.
 */
export function ComposerPopoverAnchor({
  open,
  anchorRef,
  onClose,
  width = 240,
  maxHeight = 280,
  align = "start",
  role = "menu",
  ariaLabel,
  testId,
  className = "",
  children,
}: ComposerPopoverAnchorProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [style, setStyle] = useState<CSSProperties>({
    position: "fixed",
    left: VIEWPORT_PADDING,
    bottom: 72,
    width,
    maxHeight,
    zIndex: 90,
  });

  const syncPosition = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor || typeof window === "undefined") return;
    const anchorRect = anchor.getBoundingClientRect();
    const shell = anchor.closest<HTMLElement>('[data-chat-composer-shell="true"]');
    const shellRect = shell?.getBoundingClientRect() ?? null;
    const vw = window.innerWidth || 1440;
    const vh = window.innerHeight || 900;

    const targetWidth =
      align === "stretch" && shellRect
        ? Math.max(200, Math.min(shellRect.width, vw - VIEWPORT_PADDING * 2))
        : Math.min(width, Math.max(192, vw - VIEWPORT_PADDING * 2));

    let left = anchorRect.left;
    if (align === "stretch" && shellRect) {
      left = shellRect.left;
    } else if (align === "end") {
      left = anchorRect.right - targetWidth;
    }
    left = Math.max(
      VIEWPORT_PADDING,
      Math.min(left, vw - targetWidth - VIEWPORT_PADDING),
    );

    const topEdge = shellRect ? shellRect.top : anchorRect.top;
    const spaceAbove = topEdge - VIEWPORT_PADDING - POPOVER_GAP;
    const spaceBelow = vh - anchorRect.bottom - VIEWPORT_PADDING - POPOVER_GAP;

    if (spaceAbove >= Math.min(maxHeight, 160) || spaceAbove >= spaceBelow) {
      setStyle({
        position: "fixed",
        left,
        bottom: Math.max(VIEWPORT_PADDING, vh - topEdge + POPOVER_GAP),
        width: targetWidth,
        maxHeight: Math.max(120, Math.min(maxHeight, spaceAbove)),
        zIndex: 90,
        transformOrigin: align === "end" ? "bottom right" : "bottom left",
      });
    } else {
      setStyle({
        position: "fixed",
        left,
        top: Math.max(VIEWPORT_PADDING, anchorRect.bottom + POPOVER_GAP),
        width: targetWidth,
        maxHeight: Math.max(120, Math.min(maxHeight, spaceBelow)),
        zIndex: 90,
        transformOrigin: align === "end" ? "top right" : "top left",
      });
    }
  }, [align, anchorRef, maxHeight, width]);

  useLayoutEffect(() => {
    if (!open) return;
    syncPosition();
  }, [open, syncPosition]);

  useEffect(() => {
    if (!open) return;

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        popoverRef.current?.contains(target) ||
        anchorRef.current?.contains(target)
      ) {
        return;
      }
      onCloseRef.current();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
      }
    };

    const handleReposition = () => {
      syncPosition();
    };

    document.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [anchorRef, open, syncPosition]);

  if (!open || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      ref={popoverRef}
      data-testid={testId}
      role={role}
      aria-label={ariaLabel}
      style={style}
      className={`gs-unified-popover-surface gs-composer-popover gs-squircle overflow-y-auto p-1.5 text-[12px] ${className}`.trim()}
    >
      {children}
    </div>,
    document.body,
  );
}
