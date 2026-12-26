import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { StudioIcon, type StudioIconName } from "../icons";

export interface QuoteContextMenuItem {
  id: string;
  label: string;
  icon?: StudioIconName;
  hint?: string;
  tone?: "default" | "danger";
  disabled?: boolean;
  dividerBefore?: boolean;
  testId?: string;
  onSelect: () => void;
}

export interface QuoteContextMenuProps {
  open: boolean;
  x: number;
  y: number;
  headerLabel?: string;
  items: ReadonlyArray<QuoteContextMenuItem>;
  onClose: () => void;
  testId?: string;
}

/**
 * Codex 风格极简上下文右键菜单（Portal 至 body，防溢界裁剪，自动响应 Esc / 外部点击 / 滚动关闭）：
 * 用于卡片选中右键引用、以及已划选文本上的右键引用/批注/复制。
 */
export function QuoteContextMenu({
  open,
  x,
  y,
  headerLabel,
  items,
  onClose,
  testId = "quote-context-menu",
}: QuoteContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [position, setPosition] = useState<{ left: number; top: number }>({
    left: x,
    top: y,
  });

  useLayoutEffect(() => {
    if (!open) return;
    const vw = typeof window !== "undefined" ? window.innerWidth : 1360;
    const vh = typeof window !== "undefined" ? window.innerHeight : 860;
    const rect = menuRef.current?.getBoundingClientRect();
    const width = rect && rect.width > 0 ? rect.width : 216;
    const height =
      rect && rect.height > 0 ? rect.height : items.length * 36 + (headerLabel ? 32 : 12);

    const safeLeft = Math.max(8, Math.min(x, vw - width - 8));
    const safeTop = Math.max(8, Math.min(y, vh - height - 8));
    setPosition({ left: safeLeft, top: safeTop });
  }, [open, x, y, items.length, headerLabel]);

  useEffect(() => {
    if (!open) return;

    const openedAt =
      typeof performance !== "undefined" ? performance.now() : Date.now();

    const handleMouseDown = (evt: MouseEvent) => {
      const target = evt.target as Node | null;
      if (target && menuRef.current?.contains(target)) {
        return;
      }
      onCloseRef.current();
    };

    const handleOutsideContextMenu = (evt: MouseEvent) => {
      const target = evt.target as Node | null;
      if (target && menuRef.current?.contains(target)) {
        evt.preventDefault();
        return;
      }
      onCloseRef.current();
    };

    const handleScroll = (evt: Event) => {
      const target = evt.target;
      if (target instanceof Node && menuRef.current?.contains(target)) {
        return;
      }
      const now =
        typeof performance !== "undefined" ? performance.now() : Date.now();
      if (now - openedAt < 180) {
        return;
      }
      onCloseRef.current();
    };

    const handleKeyDown = (evt: KeyboardEvent) => {
      if (evt.key === "Escape") {
        evt.preventDefault();
        evt.stopPropagation();
        onCloseRef.current();
      }
    };

    document.addEventListener("mousedown", handleMouseDown, true);
    document.addEventListener("contextmenu", handleOutsideContextMenu, true);
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("keydown", handleKeyDown, true);

    return () => {
      document.removeEventListener("mousedown", handleMouseDown, true);
      document.removeEventListener(
        "contextmenu",
        handleOutsideContextMenu,
        true,
      );
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [open]);

  if (!open || items.length === 0 || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={headerLabel || "引用与批注菜单"}
      data-testid={testId}
      data-quote-ignore-selection="true"
      data-annotation-ui="true"
      style={{
        position: "fixed",
        left: `${position.left}px`,
        top: `${position.top}px`,
        zIndex: 90,
      }}
      onContextMenu={(e) => e.preventDefault()}
      className="gs-context-menu gs-ring-hairline-menu min-w-[196px] max-w-[280px] rounded-[10px] p-1.5"
    >
      {headerLabel && (
        <div className="gs-context-menu-header px-2.5 py-1 text-[11px] font-medium truncate">
          {headerLabel}
        </div>
      )}
      {items.map((item) => (
        <div key={item.id}>
          {item.dividerBefore && <div className="gs-context-menu-divider my-1 h-px" />}
          <button
            type="button"
            role="menuitem"
            disabled={item.disabled}
            data-testid={item.testId ?? `context-menu-action-${item.id}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (item.disabled) return;
              onClose();
              item.onSelect();
            }}
            className={`gs-context-menu-item flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-medium disabled:opacity-40 ${
              item.tone === "danger" ? "gs-context-menu-item-danger" : ""
            }`}
          >
            <span className="inline-flex min-w-0 items-center gap-2">
              {item.icon && (
                <StudioIcon name={item.icon} size="xs" className="shrink-0" />
              )}
              <span className="truncate">{item.label}</span>
            </span>
            {item.hint && (
              <span className="shrink-0 text-[11px] gs-text-muted">
                {item.hint}
              </span>
            )}
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}
