import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { useBackOverlay } from "../../lib/back-overlay-registry";
import { IconButton } from "./Button";

/**
 * UI v3 弹层基座：Sheet + 共享的焦点陷阱 / 弹层层级 / 视口断点工具。
 *
 * - `innerWidth < SHEET_BREAKPOINT_PX (1024)` 视为紧凑视口：Dialog 自动呈现为底部 Sheet。
 * - 所有模态弹层都注册到 `back-overlay-registry`（移动端返回键 / 边缘返回 LIFO 关闭）。
 * - Esc 只关闭最上层弹层（模块级 layer stack）。
 */
export const SHEET_BREAKPOINT_PX = 1024;

export function readIsCompactViewport(): boolean {
  if (typeof window === "undefined") return false;
  return window.innerWidth < SHEET_BREAKPOINT_PX;
}

/** 订阅视口宽度是否 < 1024px。 */
export function useIsCompactViewport(): boolean {
  const [compact, setCompact] = useState<boolean>(() => readIsCompactViewport());
  useEffect(() => {
    if (typeof window === "undefined") return;
    const update = () => setCompact(readIsCompactViewport());
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return compact;
}

// ---------------------------------------------------------------------------
// Overlay layer stack（Esc 仅作用于最上层）
// ---------------------------------------------------------------------------

const overlayLayerStack: string[] = [];

/** 注册一个弹层层级；返回「当前是否为最上层」的判定函数。 */
export function useOverlayLayer(active: boolean, prefix = "layer"): () => boolean {
  const reactId = useId();
  const id = `${prefix}:${reactId}`;
  useEffect(() => {
    if (!active) return;
    overlayLayerStack.push(id);
    return () => {
      const idx = overlayLayerStack.lastIndexOf(id);
      if (idx >= 0) overlayLayerStack.splice(idx, 1);
    };
  }, [active, id]);
  return useCallback(() => overlayLayerStack[overlayLayerStack.length - 1] === id, [id]);
}

/** 最上层弹层监听 Escape。 */
export function useTopLayerEscape(
  active: boolean,
  isTop: () => boolean,
  onEscape: () => void,
): void {
  const handlerRef = useRef(onEscape);
  handlerRef.current = onEscape;
  useEffect(() => {
    if (!active || typeof document === "undefined") return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || ev.defaultPrevented) return;
      if (!isTop()) return;
      ev.preventDefault();
      handlerRef.current();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [active, isTop]);
}

// ---------------------------------------------------------------------------
// Focus trap
// ---------------------------------------------------------------------------

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
  "[contenteditable='true']",
].join(",");

export function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute("disabled") && el.getAttribute("aria-hidden") !== "true",
  );
}

/**
 * 焦点陷阱：激活时聚焦 `initialFocusRef` / 首个可聚焦元素 / 容器；
 * Tab 与 Shift+Tab 在容器内循环；关闭时把焦点还给打开前的元素。
 * 返回需挂在容器上的 onKeyDown 处理器。
 */
export function useFocusTrap(
  containerRef: RefObject<HTMLElement | null>,
  active: boolean,
  initialFocusRef?: RefObject<HTMLElement | null>,
): (ev: ReactKeyboardEvent<HTMLElement>) => void {
  useEffect(() => {
    if (!active || typeof document === "undefined") return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const container = containerRef.current;
    const target =
      initialFocusRef?.current ??
      getFocusableElements(container).find((el) => !el.dataset.overlayClose) ??
      getFocusableElements(container)[0] ??
      container;
    target?.focus({ preventScroll: true });
    return () => {
      if (previouslyFocused && typeof previouslyFocused.focus === "function" && previouslyFocused.isConnected) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
    // 仅在激活状态切换时运行
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  return useCallback(
    (ev: ReactKeyboardEvent<HTMLElement>) => {
      if (ev.key !== "Tab") return;
      const container = containerRef.current;
      const focusables = getFocusableElements(container);
      if (focusables.length === 0) {
        ev.preventDefault();
        container?.focus();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const current = document.activeElement as HTMLElement | null;
      if (ev.shiftKey) {
        if (current === first || !container?.contains(current)) {
          ev.preventDefault();
          last.focus();
        }
      } else if (current === last || !container?.contains(current)) {
        ev.preventDefault();
        first.focus();
      }
    },
    [containerRef],
  );
}

// ---------------------------------------------------------------------------
// Body scroll lock（引用计数）
// ---------------------------------------------------------------------------

let scrollLockCount = 0;
let scrollLockPrevOverflow = "";

export function useBodyScrollLock(active: boolean): void {
  useEffect(() => {
    if (!active || typeof document === "undefined") return;
    if (scrollLockCount === 0) {
      scrollLockPrevOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    scrollLockCount += 1;
    return () => {
      scrollLockCount = Math.max(0, scrollLockCount - 1);
      if (scrollLockCount === 0) {
        document.body.style.overflow = scrollLockPrevOverflow;
      }
    };
  }, [active]);
}

// ---------------------------------------------------------------------------
// ModalLayer：Dialog 与 Sheet 共用的模态实现
// ---------------------------------------------------------------------------

export type ModalPresentation = "dialog" | "sheet";
export type SheetVariant = "bottom" | "full";

export interface ModalLayerBaseProps {
  open: boolean;
  onClose: () => void;
  /** 标题（同时作为 aria-labelledby）。 */
  title?: ReactNode;
  /** 无可见标题时的可访问名称。 */
  ariaLabel?: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  testId?: string;
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** 点击遮罩是否关闭，默认 true。 */
  dismissOnScrim?: boolean;
  /** Esc / 返回键是否关闭，默认 true。 */
  dismissOnEscape?: boolean;
  hideCloseButton?: boolean;
  role?: "dialog" | "alertdialog";
  className?: string;
  bodyClassName?: string;
}

interface ModalLayerProps extends ModalLayerBaseProps {
  presentation: ModalPresentation;
  /** dialog 呈现时的最大宽度（px）。 */
  width?: number;
  sheetVariant?: SheetVariant;
  showHandle?: boolean;
}

export function ModalLayer({
  open,
  onClose,
  title,
  ariaLabel,
  description,
  children,
  footer,
  testId,
  initialFocusRef,
  dismissOnScrim = true,
  dismissOnEscape = true,
  hideCloseButton = false,
  role = "dialog",
  className = "",
  bodyClassName = "",
  presentation,
  width = 520,
  sheetVariant = "bottom",
  showHandle,
}: ModalLayerProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const descId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const requestClose = useCallback(() => {
    if (dismissOnEscape) onCloseRef.current();
  }, [dismissOnEscape]);

  useBackOverlay(open, requestClose, presentation === "sheet" ? "ui-sheet" : "ui-dialog");
  const isTop = useOverlayLayer(open, "modal");
  useTopLayerEscape(open, isTop, requestClose);
  useBodyScrollLock(open);
  const onTrapKeyDown = useFocusTrap(panelRef, open, initialFocusRef);

  if (!open || typeof document === "undefined") return null;

  const isSheet = presentation === "sheet";
  const isFull = isSheet && sheetVariant === "full";
  const handleVisible = isSheet && !isFull && showHandle !== false;

  const wrapperClass = isSheet
    ? `fixed inset-0 z-[80] flex ${isFull ? "items-stretch" : "items-end"} justify-center`
    : "fixed inset-0 z-[80] flex items-center justify-center p-4";

  const panelClass = isSheet
    ? isFull
      ? "relative flex h-full w-full flex-col overflow-hidden bg-[var(--gs-surface)] pt-[env(safe-area-inset-top)] text-[var(--gs-text)]"
      : "relative flex max-h-[85vh] w-full flex-col overflow-hidden rounded-t-[14px] border-t border-[var(--gs-border-strong)] bg-[var(--gs-card,var(--gs-surface-elevated))] pb-[env(safe-area-inset-bottom)] text-[var(--gs-text)]"
    : "relative flex max-h-[min(86vh,760px)] w-full flex-col overflow-hidden rounded-[10px] border border-[var(--gs-border-strong)] bg-[var(--gs-card,var(--gs-surface-elevated))] text-[var(--gs-text)]";

  const hasHeader = Boolean(title) || !hideCloseButton;

  return createPortal(
    <div className={wrapperClass} data-ui-overlay={presentation}>
      <div
        data-testid="ui-overlay-scrim"
        aria-hidden="true"
        className="gs-modal-scrim absolute inset-0"
        onMouseDown={(ev) => {
          if (ev.target === ev.currentTarget && dismissOnScrim) onCloseRef.current();
        }}
      />
      <div
        ref={panelRef}
        role={role}
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-label={title ? undefined : ariaLabel}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        data-testid={testId}
        data-presentation={presentation}
        data-sheet-variant={isSheet ? sheetVariant : undefined}
        onKeyDown={onTrapKeyDown}
        className={`${panelClass} outline-none ${className}`.trim()}
        style={{
          maxWidth: isSheet ? undefined : `${width}px`,
          boxShadow: isFull ? undefined : "var(--gs-shadow-floating)",
        }}
      >
        {handleVisible ? (
          <div
            data-testid="ui-sheet-handle"
            aria-hidden="true"
            className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-[var(--gs-border-strong)]"
          />
        ) : null}
        {hasHeader ? (
          <div className="flex shrink-0 items-start gap-3 px-4 pt-3.5 pb-2">
            <div className="min-w-0 flex-1">
              {title ? (
                <h2 id={titleId} className="truncate text-[14px] font-semibold leading-6 text-[var(--gs-text-strong)]">
                  {title}
                </h2>
              ) : null}
              {description ? (
                <p id={descId} className="mt-0.5 text-[12px] leading-5 text-[var(--gs-text-muted)]">
                  {description}
                </p>
              ) : null}
            </div>
            {!hideCloseButton ? (
              <IconButton
                icon="close"
                label="关闭"
                size="sm"
                data-overlay-close="true"
                onClick={() => onCloseRef.current()}
              />
            ) : null}
          </div>
        ) : description ? (
          <p id={descId} className="sr-only">
            {description}
          </p>
        ) : null}
        <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 ${hasHeader ? "" : "pt-4"} ${bodyClassName}`.trim()}>
          {children}
        </div>
        {footer ? (
          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--gs-border-subtle,var(--gs-border))] px-4 py-3">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------------------
// Sheet
// ---------------------------------------------------------------------------

export interface SheetProps extends ModalLayerBaseProps {
  /** bottom = 底部抽屉（默认）；full = 全屏查看器（移动端右栏 pane）。 */
  variant?: SheetVariant;
  showHandle?: boolean;
}

export function Sheet({ variant = "bottom", showHandle, ...rest }: SheetProps) {
  return <ModalLayer presentation="sheet" sheetVariant={variant} showHandle={showHandle} {...rest} />;
}
