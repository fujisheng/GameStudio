import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Button, IconButton } from "./Button";
import { useIsCompactViewport } from "./Sheet";
import { StatusDot, type StatusDotTone } from "./StatusDot";

/**
 * UI v3 Toast：`ToastProvider` + `useToast()`。
 *
 * - 自动消失（默认 4000ms，`durationMs: 0` 常驻），悬停暂停。
 * - 堆叠上限 `maxVisible`（默认 3），超出丢弃最旧一条。
 * - 桌面右下角（让开 26px 状态栏），紧凑视口底部居中（让开移动 Tab 栏）。
 * - 可独立挂载：Provider 自带 portal 视口，无需全局 CSS；在 Provider 之外调用 useToast() 降级为 no-op。
 */
export type ToastTone = "neutral" | "info" | "success" | "warning" | "danger";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  /** 指定 id 时同 id 的 toast 会被替换（去重）。 */
  id?: string;
  title: ReactNode;
  description?: ReactNode;
  tone?: ToastTone;
  durationMs?: number;
  action?: ToastAction;
  testId?: string;
}

export interface ToastRecord extends Required<Pick<ToastOptions, "id" | "title" | "tone">> {
  description?: ReactNode;
  durationMs: number;
  action?: ToastAction;
  testId?: string;
  createdAt: number;
}

export interface ToastApi {
  show: (options: ToastOptions) => string;
  success: (title: ReactNode, options?: Omit<ToastOptions, "title" | "tone">) => string;
  info: (title: ReactNode, options?: Omit<ToastOptions, "title" | "tone">) => string;
  warning: (title: ReactNode, options?: Omit<ToastOptions, "title" | "tone">) => string;
  error: (title: ReactNode, options?: Omit<ToastOptions, "title" | "tone">) => string;
  dismiss: (id: string) => void;
  clear: () => void;
}

export type ToastPlacement = "auto" | "bottom-right" | "bottom-center" | "top-center";

const ToastContext = createContext<ToastApi | null>(null);
const ToastSlotContext = createContext<HTMLDivElement | null>(null);

export function useToastStackSlot(): HTMLDivElement | null {
  return useContext(ToastSlotContext);
}

/**
 * 将专用通知卡片（更新提示、局域网配对审批、前端构建刷新）汇入统一的右下角 Toast 堆叠槽位。
 * 当组件在独立单测或未挂载 ToastProvider 的上下文中渲染时，自动回退为右下角固定定位浮层。
 */
export function ToastStackPortal({ children }: { children: ReactNode }) {
  const slot = useToastStackSlot();
  if (slot) {
    return createPortal(
      <div className="pointer-events-auto flex flex-col items-end gap-2">{children}</div>,
      slot,
    );
  }
  return (
    <div className="pointer-events-none fixed bottom-9 right-4 z-[85] flex flex-col items-end gap-2">
      <div className="pointer-events-auto flex flex-col items-end gap-2">{children}</div>
    </div>
  );
}

let fallbackWarned = false;
const FALLBACK_API: ToastApi = (() => {
  const warn = () => {
    if (!fallbackWarned) {
      fallbackWarned = true;
      console.warn("[ui/Toast] useToast() called outside <ToastProvider>; toast ignored.");
    }
    return "";
  };
  return {
    show: warn,
    success: warn,
    info: warn,
    warning: warn,
    error: warn,
    dismiss: () => {},
    clear: () => {},
  };
})();

export function useToast(): ToastApi {
  return useContext(ToastContext) ?? FALLBACK_API;
}

let toastSeq = 0;

export interface ToastProviderProps {
  children?: ReactNode;
  maxVisible?: number;
  defaultDurationMs?: number;
  placement?: ToastPlacement;
}

export function ToastProvider({
  children,
  maxVisible = 3,
  defaultDurationMs = 4000,
  placement = "auto",
}: ToastProviderProps) {
  const parentApi = useContext(ToastContext);
  const [toasts, setToasts] = useState<ToastRecord[]>([]);
  const [slotEl, setSlotEl] = useState<HTMLDivElement | null>(null);
  const limit = Math.max(1, Math.floor(maxVisible));

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const clear = useCallback(() => setToasts([]), []);

  const show = useCallback(
    (options: ToastOptions): string => {
      toastSeq += 1;
      const id = options.id ?? `toast-${toastSeq}`;
      const record: ToastRecord = {
        id,
        title: options.title,
        description: options.description,
        tone: options.tone ?? "neutral",
        durationMs: options.durationMs ?? defaultDurationMs,
        action: options.action,
        testId: options.testId,
        createdAt: Date.now(),
      };
      setToasts((prev) => {
        const next = [...prev.filter((t) => t.id !== id), record];
        return next.length > limit ? next.slice(next.length - limit) : next;
      });
      return id;
    },
    [defaultDurationMs, limit],
  );

  const api = useMemo<ToastApi>(
    () => ({
      show,
      success: (title, o) => show({ ...o, title, tone: "success" }),
      info: (title, o) => show({ ...o, title, tone: "info" }),
      warning: (title, o) => show({ ...o, title, tone: "warning" }),
      error: (title, o) => show({ ...o, title, tone: "danger" }),
      dismiss,
      clear,
    }),
    [clear, dismiss, show],
  );

  if (parentApi) {
    return <>{children}</>;
  }

  return (
    <ToastContext.Provider value={api}>
      <ToastSlotContext.Provider value={slotEl}>
        {children}
      </ToastSlotContext.Provider>
      <ToastViewport
        toasts={toasts}
        onDismiss={dismiss}
        maxVisible={limit}
        placement={placement}
        onSlotRef={setSlotEl}
      />
    </ToastContext.Provider>
  );
}

const PLACEMENT_CLASS: Record<Exclude<ToastPlacement, "auto">, string> = {
  "bottom-right": "right-4 bottom-[38px] items-end",
  "bottom-center": "left-1/2 -translate-x-1/2 bottom-[calc(env(safe-area-inset-bottom)+72px)] items-center",
  "top-center": "left-1/2 -translate-x-1/2 top-[calc(env(safe-area-inset-top)+12px)] items-center",
};

function ToastViewport({
  toasts,
  onDismiss,
  maxVisible,
  placement,
  onSlotRef,
}: {
  toasts: ToastRecord[];
  onDismiss: (id: string) => void;
  maxVisible: number;
  placement: ToastPlacement;
  onSlotRef: (el: HTMLDivElement | null) => void;
}) {
  const compact = useIsCompactViewport();
  if (typeof document === "undefined") return null;
  const resolved: Exclude<ToastPlacement, "auto"> =
    placement === "auto" ? (compact ? "bottom-center" : "bottom-right") : placement;
  return createPortal(
    <div
      data-testid="ui-toast-viewport"
      data-max-visible={maxVisible}
      data-placement={resolved}
      aria-live="polite"
      className={`pointer-events-none fixed z-[90] flex flex-col gap-2 ${PLACEMENT_CLASS[resolved]}`}
    >
      <div
        ref={onSlotRef}
        data-testid="ui-toast-stack-slot"
        className="gs-v3-toast-slot pointer-events-none"
      />
      {toasts.map((t) => (
        <ToastItem key={t.id} toast={t} onDismiss={onDismiss} />
      ))}
    </div>,
    document.body,
  );
}

const TONE_DOT: Record<ToastTone, StatusDotTone> = {
  neutral: "neutral",
  info: "accent",
  success: "success",
  warning: "warning",
  danger: "danger",
};

function ToastItem({ toast, onDismiss }: { toast: ToastRecord; onDismiss: (id: string) => void }) {
  const [paused, setPaused] = useState(false);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    if (toast.durationMs <= 0 || paused) return;
    const timer = setTimeout(() => onDismissRef.current(toast.id), toast.durationMs);
    return () => clearTimeout(timer);
  }, [paused, toast.durationMs, toast.id]);

  return (
    <div
      role={toast.tone === "danger" ? "alert" : "status"}
      data-testid="ui-toast"
      data-toast-id={toast.id}
      data-tone={toast.tone}
      data-custom-testid={toast.testId}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className="pointer-events-auto flex w-[340px] max-w-[calc(100vw-24px)] items-start gap-2.5 rounded-[10px] border border-[var(--gs-border-strong)] bg-[var(--gs-card,var(--gs-surface-elevated))] px-3 py-2.5 text-[var(--gs-text)]"
      style={{ boxShadow: "var(--gs-shadow-floating)" }}
    >
      <span className="mt-[5px] inline-flex">
        <StatusDot tone={TONE_DOT[toast.tone]} size={7} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="break-words text-[12.5px] font-medium leading-5 text-[var(--gs-text-strong)]">{toast.title}</div>
        {toast.description ? (
          <div className="mt-0.5 break-words text-[11.5px] leading-5 text-[var(--gs-text-muted)]">{toast.description}</div>
        ) : null}
      </div>
      {toast.action ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            toast.action?.onClick();
            onDismissRef.current(toast.id);
          }}
        >
          {toast.action.label}
        </Button>
      ) : null}
      <IconButton icon="close" label="关闭通知" size="sm" onClick={() => onDismissRef.current(toast.id)} />
    </div>
  );
}
