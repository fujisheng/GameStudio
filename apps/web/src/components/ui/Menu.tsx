import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { StudioIcon, type StudioIconName } from "../icons";
import { useBackOverlay } from "../../lib/back-overlay-registry";
import { ActionSheet } from "./ActionSheet";
import { readIsCompactViewport, useOverlayLayer, useTopLayerEscape } from "./Sheet";

/**
 * UI v3 菜单原语：右键菜单 / ⋯ 菜单 / 长按 ActionSheet 共用同一份 `MenuItem[]` 数据源。
 *
 * - `Menu`：桌面锚定弹出菜单（`role="menu"`，↑/↓/Home/End/Enter/Space/Esc/Tab）。
 * - `useMenuTrigger`：一次性给出右键 + 长按（contextTriggerProps）与 ⋯ 按钮（moreButtonProps）
 *   的事件绑定；紧凑视口（<1024）自动改用 `ActionSheet`。
 */
export interface MenuItem {
  id: string;
  label: string;
  description?: string;
  icon?: StudioIconName;
  shortcut?: string;
  tone?: "default" | "danger";
  disabled?: boolean;
  /** 在该项之前绘制 1px 分隔线。 */
  dividerBefore?: boolean;
  checked?: boolean;
  testId?: string;
  onSelect: () => void;
}

export interface MenuAnchorPoint {
  x: number;
  y: number;
}

export interface MenuProps {
  open: boolean;
  items: ReadonlyArray<MenuItem>;
  onClose: () => void;
  /** 以视口坐标定位（右键 / 长按）。 */
  anchorPoint?: MenuAnchorPoint | null;
  /** 以元素定位（⋯ 按钮）；优先于 anchorPoint。 */
  anchorRef?: RefObject<HTMLElement | null>;
  align?: "start" | "end";
  ariaLabel?: string;
  testId?: string;
  minWidth?: number;
  /** 点击这些元素不触发「外部点击关闭」（例如触发按钮自身）。 */
  ignoreOutsideRefs?: ReadonlyArray<RefObject<HTMLElement | null>>;
}

const VIEWPORT_MARGIN = 8;

function firstEnabled(items: ReadonlyArray<MenuItem>): number {
  return items.findIndex((i) => !i.disabled);
}

function stepEnabled(items: ReadonlyArray<MenuItem>, from: number, step: 1 | -1): number {
  const n = items.length;
  for (let i = 1; i <= n; i += 1) {
    const idx = (((from + step * i) % n) + n) % n;
    if (!items[idx]?.disabled) return idx;
  }
  return from;
}

export function Menu({
  open,
  items,
  onClose,
  anchorPoint,
  anchorRef,
  align = "start",
  ariaLabel = "操作菜单",
  testId,
  minWidth = 176,
  ignoreOutsideRefs,
}: MenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const menuId = useId();
  const [activeIndex, setActiveIndex] = useState<number>(() => firstEnabled(items));
  const [coords, setCoords] = useState<{ top: number; left: number }>(() => ({
    top: anchorPoint?.y ?? 0,
    left: anchorPoint?.x ?? 0,
  }));
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const close = useCallback(() => onCloseRef.current(), []);

  useBackOverlay(open, close, "ui-menu");
  const isTop = useOverlayLayer(open, "menu");
  useTopLayerEscape(open, isTop, close);

  const updatePosition = useCallback(() => {
    const menuEl = menuRef.current;
    const vw = window.innerWidth || 1440;
    const vh = window.innerHeight || 900;
    const w = menuEl ? Math.ceil(menuEl.getBoundingClientRect().width) || minWidth : minWidth;
    const h = menuEl ? Math.ceil(menuEl.getBoundingClientRect().height) || items.length * 30 + 12 : items.length * 30 + 12;
    let left = 0;
    let top = 0;
    const anchorEl = anchorRef?.current;
    if (anchorEl) {
      const rect = anchorEl.getBoundingClientRect();
      left = align === "end" ? rect.right - w : rect.left;
      top = rect.bottom + 4;
      if (top + h > vh - VIEWPORT_MARGIN && rect.top - 4 - h >= VIEWPORT_MARGIN) {
        top = rect.top - 4 - h;
      }
    } else if (anchorPoint) {
      left = anchorPoint.x;
      top = anchorPoint.y;
      if (top + h > vh - VIEWPORT_MARGIN) top = anchorPoint.y - h;
      if (left + w > vw - VIEWPORT_MARGIN) left = anchorPoint.x - w;
    }
    left = Math.max(VIEWPORT_MARGIN, Math.min(left, vw - w - VIEWPORT_MARGIN));
    top = Math.max(VIEWPORT_MARGIN, Math.min(top, vh - h - VIEWPORT_MARGIN));
    setCoords((prev) => (prev.top === top && prev.left === left ? prev : { top, left }));
  }, [align, anchorPoint, anchorRef, items.length, minWidth]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const start = firstEnabled(items);
    setActiveIndex(start);
    // 打开后聚焦首个可用项
    itemRefs.current[start]?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    itemRefs.current[activeIndex]?.focus({ preventScroll: true });
  }, [activeIndex, open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (menuRef.current?.contains(target)) return;
      if (ignoreOutsideRefs?.some((r) => r.current?.contains(target))) return;
      close();
    };
    const onResize = () => updatePosition();
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("resize", onResize);
    };
  }, [close, ignoreOutsideRefs, open, updatePosition]);

  if (!open || typeof document === "undefined" || items.length === 0) return null;

  const select = (index: number) => {
    const item = items[index];
    if (!item || item.disabled) return;
    item.onSelect();
    close();
  };

  const handleKeyDown = (ev: ReactKeyboardEvent<HTMLDivElement>) => {
    switch (ev.key) {
      case "ArrowDown":
        ev.preventDefault();
        setActiveIndex((i) => stepEnabled(items, i, 1));
        break;
      case "ArrowUp":
        ev.preventDefault();
        setActiveIndex((i) => stepEnabled(items, i, -1));
        break;
      case "Home":
        ev.preventDefault();
        setActiveIndex(firstEnabled(items));
        break;
      case "End": {
        ev.preventDefault();
        for (let i = items.length - 1; i >= 0; i -= 1) {
          if (!items[i]?.disabled) {
            setActiveIndex(i);
            break;
          }
        }
        break;
      }
      case "Enter":
      case " ":
        ev.preventDefault();
        select(activeIndex);
        break;
      case "Tab":
        close();
        break;
      default:
        break;
    }
  };

  return createPortal(
    <div
      ref={menuRef}
      id={menuId}
      role="menu"
      aria-label={ariaLabel}
      data-testid={testId}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      onContextMenu={(ev) => ev.preventDefault()}
      className="fixed z-[85] max-w-[280px] rounded-[10px] border border-[var(--gs-border-strong)] bg-[var(--gs-card,var(--gs-surface-elevated))] p-1 text-[var(--gs-text)] outline-none"
      style={{ top: coords.top, left: coords.left, minWidth, boxShadow: "var(--gs-shadow-popover, var(--gs-shadow-floating))" }}
    >
      {items.map((item, index) => (
        <MenuRow
          key={item.id}
          item={item}
          active={index === activeIndex}
          refCallback={(el) => {
            itemRefs.current[index] = el;
          }}
          onHover={() => {
            if (!item.disabled) setActiveIndex(index);
          }}
          onSelect={() => select(index)}
        />
      ))}
    </div>,
    document.body,
  );
}

function MenuRow({
  item,
  active,
  refCallback,
  onHover,
  onSelect,
}: {
  item: MenuItem;
  active: boolean;
  refCallback: (el: HTMLButtonElement | null) => void;
  onHover: () => void;
  onSelect: () => void;
}) {
  const danger = item.tone === "danger";
  return (
    <>
      {item.dividerBefore ? (
        <div role="separator" className="mx-1 my-1 h-px bg-[var(--gs-border)]" />
      ) : null}
      <button
        ref={refCallback}
        type="button"
        role="menuitem"
        tabIndex={-1}
        aria-disabled={item.disabled ? true : undefined}
        data-testid={item.testId}
        data-tone={item.tone ?? "default"}
        data-active={active ? "true" : undefined}
        onMouseEnter={onHover}
        onClick={(ev) => {
          ev.stopPropagation();
          if (!item.disabled) onSelect();
        }}
        className={`flex h-[30px] w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-[12.5px] outline-none ${
          item.disabled
            ? "cursor-not-allowed text-[var(--gs-text-subtle)]"
            : danger
              ? "text-[var(--gs-danger)]"
              : "text-[var(--gs-text)]"
        } ${active && !item.disabled ? "bg-[var(--gs-surface-hover)]" : ""}`}
      >
        {item.icon ? (
          <StudioIcon name={item.icon} size="xs" aria-hidden />
        ) : item.checked !== undefined ? (
          <span className="inline-flex w-3.5 justify-center" aria-hidden="true">
            {item.checked ? <StudioIcon name="check" size="xs" /> : null}
          </span>
        ) : null}
        <span className="min-w-0 flex-1 truncate">{item.label}</span>
        {item.shortcut ? (
          <span className="shrink-0 text-[11px] text-[var(--gs-text-subtle)]">{item.shortcut}</span>
        ) : null}
      </button>
    </>
  );
}

// ---------------------------------------------------------------------------
// useMenuTrigger：右键 / ⋯ / 长按 → 同一份 items
// ---------------------------------------------------------------------------

export interface UseMenuTriggerOptions {
  items: ReadonlyArray<MenuItem>;
  ariaLabel?: string;
  /** 长按触发阈值，默认 500ms。 */
  longPressMs?: number;
  /** 长按期间允许的最大位移，超过即取消，默认 10px。 */
  moveTolerancePx?: number;
  disabled?: boolean;
  testId?: string;
}

export interface MenuTriggerBindings {
  open: boolean;
  openAt: (point: MenuAnchorPoint | null, source?: "context" | "more" | "longpress") => void;
  close: () => void;
  contextTriggerProps: {
    onContextMenu: (ev: ReactMouseEvent<HTMLElement>) => void;
    onPointerDown: (ev: ReactPointerEvent<HTMLElement>) => void;
    onPointerMove: (ev: ReactPointerEvent<HTMLElement>) => void;
    onPointerUp: () => void;
    onPointerCancel: () => void;
    onPointerLeave: () => void;
  };
  moreButtonProps: {
    ref: RefObject<HTMLButtonElement | null>;
    onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => void;
    "aria-haspopup": "menu";
    "aria-expanded": boolean;
  };
  /** 需渲染到树中的菜单节点（桌面 Menu / 紧凑视口 ActionSheet）。 */
  menu: ReactNode;
}

export function useMenuTrigger({
  items,
  ariaLabel = "操作菜单",
  longPressMs = 500,
  moveTolerancePx = 10,
  disabled = false,
  testId,
}: UseMenuTriggerOptions): MenuTriggerBindings {
  const [state, setState] = useState<{
    open: boolean;
    point: MenuAnchorPoint | null;
    mode: "menu" | "sheet";
    fromMore: boolean;
  }>({ open: false, point: null, mode: "menu", fromMore: false });
  const moreRef = useRef<HTMLButtonElement | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startRef = useRef<MenuAnchorPoint | null>(null);
  const longPressFiredRef = useRef(false);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  const openAt = useCallback(
    (point: MenuAnchorPoint | null, source: "context" | "more" | "longpress" = "context") => {
      if (disabled || items.length === 0) return;
      setState({
        open: true,
        point,
        mode: readIsCompactViewport() ? "sheet" : "menu",
        fromMore: source === "more",
      });
    },
    [disabled, items.length],
  );

  const close = useCallback(() => {
    setState((prev) => (prev.open ? { ...prev, open: false } : prev));
  }, []);

  const contextTriggerProps: MenuTriggerBindings["contextTriggerProps"] = {
    onContextMenu: (ev) => {
      if (disabled) return;
      ev.preventDefault();
      if (longPressFiredRef.current) {
        // 安卓长按会补发 contextmenu：已由长按打开时忽略
        longPressFiredRef.current = false;
        return;
      }
      openAt({ x: ev.clientX, y: ev.clientY }, "context");
    },
    onPointerDown: (ev) => {
      if (disabled || ev.pointerType === "mouse") return;
      clearTimer();
      longPressFiredRef.current = false;
      const point = { x: ev.clientX ?? 0, y: ev.clientY ?? 0 };
      startRef.current = point;
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        longPressFiredRef.current = true;
        openAt(point, "longpress");
      }, longPressMs);
    },
    onPointerMove: (ev) => {
      const start = startRef.current;
      if (!start || timerRef.current === null) return;
      const dx = (ev.clientX ?? 0) - start.x;
      const dy = (ev.clientY ?? 0) - start.y;
      if (Math.hypot(dx, dy) > moveTolerancePx) clearTimer();
    },
    onPointerUp: clearTimer,
    onPointerCancel: clearTimer,
    onPointerLeave: clearTimer,
  };

  const moreButtonProps: MenuTriggerBindings["moreButtonProps"] = {
    ref: moreRef,
    onClick: (ev) => {
      ev.stopPropagation();
      if (state.open) {
        close();
      } else {
        openAt(null, "more");
      }
    },
    "aria-haspopup": "menu",
    "aria-expanded": state.open,
  };

  const menu =
    state.mode === "sheet" ? (
      <ActionSheet open={state.open} title={ariaLabel} items={items} onClose={close} testId={testId} />
    ) : (
      <Menu
        open={state.open}
        items={items}
        onClose={close}
        ariaLabel={ariaLabel}
        testId={testId}
        anchorPoint={state.fromMore ? null : state.point}
        anchorRef={state.fromMore ? moreRef : undefined}
        align={state.fromMore ? "end" : "start"}
        ignoreOutsideRefs={[moreRef]}
      />
    );

  return { open: state.open, openAt, close, contextTriggerProps, moreButtonProps, menu };
}
