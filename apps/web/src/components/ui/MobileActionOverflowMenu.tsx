import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { StudioIcon, type StudioIconName } from "../icons";
import { useBackOverlay } from "../../lib/back-overlay-registry";

export interface MobileOverflowActionItem {
  id: string;
  label: string;
  icon?: StudioIconName;
  onClick: () => void;
  disabled?: boolean;
  tone?: "default" | "danger";
  dividerBefore?: boolean;
  testId?: string;
}

export interface MobileActionOverflowMenuProps {
  testId: string;
  ariaLabel?: string;
  title?: string;
  items: ReadonlyArray<MobileOverflowActionItem>;
  align?: "left" | "right";
  buttonClassName?: string;
  iconSize?: "sm" | "md";
  borderless?: boolean;
}

/**
 * 移动端单行工具栏收口用的扁平“更多操作”溢出菜单：
 * 复用 --gs-* 语义令牌，支持点击外部、Escape 与移动端返回键 LIFO 拦截关闭。
 */
export function MobileActionOverflowMenu({
  testId,
  ariaLabel = "更多操作",
  title = "更多操作",
  items,
  align = "right",
  buttonClassName = "",
  iconSize = "md",
  borderless = false,
}: MobileActionOverflowMenuProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; maxWidth: number }>({
    top: 0,
    left: 8,
    maxWidth: 240,
  });
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();

  useBackOverlay(open, () => setOpen(false), `mobile-overflow-${testId}`);

  const updatePosition = useCallback(() => {
    const btn = buttonRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const viewportW = window.innerWidth || 390;
    const viewportH = window.innerHeight || 844;
    const maxWidth = Math.max(168, Math.min(240, viewportW - 16));
    const menuEl = menuRef.current;
    const measuredW = menuEl ? Math.ceil(menuEl.getBoundingClientRect().width) : 0;
    const menuW = Math.min(maxWidth, Math.max(176, measuredW || 196));
    const measuredH = menuEl ? Math.ceil(menuEl.getBoundingClientRect().height) : 0;
    const menuH = measuredH || items.length * 36 + 16;

    let left = align === "left" ? rect.left : rect.right - menuW;
    left = Math.max(8, Math.min(left, viewportW - menuW - 8));

    let top = rect.bottom + 6;
    if (top + menuH > viewportH - 8 && rect.top - 6 - menuH >= 8) {
      top = rect.top - menuH - 6;
    }
    top = Math.max(8, Math.min(top, Math.max(8, viewportH - menuH - 8)));

    setCoords({ top, left, maxWidth });
  }, [align, items.length]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const rafId = window.requestAnimationFrame(() => updatePosition());
    return () => window.cancelAnimationFrame(rafId);
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      const inTrigger = Boolean(target && wrapRef.current?.contains(target));
      const inMenu = Boolean(target && menuRef.current?.contains(target));
      if (!inTrigger && !inMenu) {
        setOpen(false);
      }
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.stopPropagation();
        setOpen(false);
      }
    };
    const handleScroll = (ev: Event) => {
      const target = ev.target as Node | null;
      if (target && menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [open, updatePosition]);

  if (items.length === 0) {
    return null;
  }

  const menuNode = open ? (
    <div
      ref={menuRef}
      id={menuId}
      role="menu"
      aria-label={ariaLabel}
      data-motion-state="entered"
      style={{
        top: `${coords.top}px`,
        left: `${coords.left}px`,
        maxWidth: `${coords.maxWidth}px`,
      }}
      className={`gs-surface-elevated gs-popover fixed z-[70] min-w-[176px] rounded-xl border border-[var(--gs-border-strong)] p-1.5 text-xs space-y-0.5 ${
        align === "left" ? "origin-top-left" : "origin-top-right"
      }`}
    >
      {items.map((item) => (
        <div key={item.id}>
          {item.dividerBefore && (
            <div className="my-1 border-t border-[var(--gs-hairline)]" />
          )}
          <button
            type="button"
            role="menuitem"
            data-testid={item.testId}
            disabled={item.disabled}
            onClick={() => {
              setOpen(false);
              item.onClick();
            }}
            className={`gs-nav-item flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition disabled:opacity-45 ${
              item.tone === "danger"
                ? "gs-status-text-danger"
                : "text-[var(--gs-text)]"
            }`}
          >
            {item.icon && (
              <StudioIcon
                name={item.icon}
                size="sm"
                tone={item.tone === "danger" ? "danger" : "muted"}
              />
            )}
            <span className="truncate">{item.label}</span>
          </button>
        </div>
      ))}
    </div>
  ) : null;

  return (
    <div ref={wrapRef} className="relative inline-flex shrink-0">
      <button
        ref={buttonRef}
        type="button"
        data-testid={testId}
        aria-label={ariaLabel}
        title={title}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((prev) => !prev)}
        className={
          borderless
            ? `gs-mob-icon-btn ${
                open
                  ? "bg-[var(--surface-selected,var(--gs-surface-hover))] text-[var(--foreground,var(--gs-text-strong))]"
                  : ""
              } ${buttonClassName}`
            : `gs-icon-btn gs-btn-ghost inline-flex h-[32px] w-[32px] items-center justify-center rounded-xl border transition active:scale-95 ${
                open
                  ? "border-[var(--gs-border-strong)] bg-[var(--gs-surface-hover)] text-[var(--gs-text)]"
                  : ""
              } ${buttonClassName}`
        }
      >
        <StudioIcon name="more-horizontal" size={iconSize} />
      </button>

      {menuNode && typeof document !== "undefined"
        ? createPortal(menuNode, document.body)
        : menuNode}
    </div>
  );
}
