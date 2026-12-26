import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { StudioIcon } from "../icons";
import { Button } from "./Button";
import { Dialog } from "./Dialog";

/**
 * UI v3 确认对话框（`role="alertdialog"`）。
 *
 * - `requireTypedText`：「输入名称确认」——输入与目标完全一致（首尾空白忽略）前确认按钮禁用。
 * - `onConfirm` 可返回 Promise：等待期间按钮 busy、禁止关闭；失败时在弹窗内显示错误信息。
 */
export type ConfirmTone = "default" | "danger" | "warning";

export interface ConfirmDialogProps {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmTone;
  requireTypedText?: string;
  /** 输入框上方提示，默认「请输入「{requireTypedText}」以确认」。 */
  typedTextHint?: ReactNode;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  role?: "dialog" | "alertdialog";
  testId?: string;
  children?: ReactNode;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "确认",
  cancelLabel = "取消",
  tone = "default",
  requireTypedText,
  typedTextHint,
  onConfirm,
  onCancel,
  role = "alertdialog",
  testId,
  children,
}: ConfirmDialogProps) {
  const [typed, setTyped] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const inputId = useId();
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!open) {
      setTyped("");
      setPending(false);
      setError(null);
    }
  }, [open]);

  const needsTyping = typeof requireTypedText === "string" && requireTypedText.trim().length > 0;
  const matched = !needsTyping || typed.trim() === requireTypedText!.trim();

  const handleConfirm = async () => {
    if (!matched || pending) return;
    setError(null);
    let result: void | Promise<void>;
    try {
      result = onConfirm();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return;
    }
    if (result && typeof (result as Promise<void>).then === "function") {
      setPending(true);
      try {
        await result;
      } catch (err) {
        if (mountedRef.current) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (mountedRef.current) setPending(false);
      }
    }
  };

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!pending) onCancel();
      }}
      title={
        tone === "danger" ? (
          <span className="inline-flex items-center gap-2">
            <StudioIcon
              name="alert-triangle"
              size="sm"
              tone="danger"
              className="shrink-0 !text-[var(--destructive,var(--gs-danger))]"
            />
            <span>{title}</span>
          </span>
        ) : (
          title
        )
      }
      description={description}
      role={role}
      size="sm"
      testId={testId}
      dismissOnScrim={!pending}
      initialFocusRef={needsTyping ? inputRef : undefined}
      footer={
        <>
          <Button variant="ghost" size="lg" className="min-h-[44px] sm:min-h-0 flex-1 sm:flex-none" onClick={onCancel} disabled={pending}>
            {cancelLabel}
          </Button>
          <Button
            variant={tone === "danger" ? "danger" : tone === "warning" ? "warning" : "primary"}
            dangerSolid={tone === "danger"}
            size="lg"
            className={`min-h-[44px] sm:min-h-0 flex-1 sm:flex-none${
              tone === "danger"
                ? " disabled:!opacity-100 disabled:!bg-[var(--destructive-soft,var(--gs-danger-soft))] disabled:!text-[var(--destructive,var(--gs-danger))] disabled:!border-[var(--destructive,var(--gs-danger))]/25"
                : ""
            }`}
            onClick={() => {
              void handleConfirm();
            }}
            disabled={!matched}
            loading={pending}
            testId={testId ? `${testId}-confirm` : undefined}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
      {needsTyping ? (
        <div className="mt-1 flex flex-col gap-1.5">
          <label htmlFor={inputId} className="text-[12px] text-[var(--gs-text-secondary)]">
            {typedTextHint ?? (
              <>
                请输入「<span className="font-semibold text-[var(--gs-text-strong)]">{requireTypedText}</span>」以确认
              </>
            )}
          </label>
          <input
            id={inputId}
            ref={inputRef}
            type="text"
            autoComplete="off"
            spellCheck={false}
            value={typed}
            onChange={(ev) => setTyped(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key === "Enter" && matched) {
                ev.preventDefault();
                void handleConfirm();
              }
            }}
            className={`h-9 w-full rounded-[8px] border border-[var(--input-border,var(--gs-border))] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 text-[13px] text-[var(--foreground,var(--gs-text))] outline-none placeholder:text-[var(--muted-foreground,var(--gs-text-subtle))] ${
              tone === "danger"
                ? "focus:border-[var(--destructive,var(--gs-danger))] focus-visible:ring-2 focus-visible:ring-[var(--destructive,var(--gs-danger))]/35"
                : "focus:border-[var(--foreground,var(--gs-border-strong))] focus-visible:ring-2 focus-visible:ring-[var(--gs-ring)]"
            }`}
          />
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-[12px] text-[var(--gs-danger)]">
          {error}
        </p>
      ) : null}
    </Dialog>
  );
}
