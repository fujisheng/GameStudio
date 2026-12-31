import { useState, type FormEvent, type KeyboardEvent } from "react";
import { StudioIcon } from "./icons";

export interface DecisionCardOption {
  id: string;
  label: string;
  description?: string;
}

export interface DecisionReplySubmission {
  choice?: string;
  freeText?: string;
}

export interface DecisionCardReplyControlsProps {
  cardId: string;
  options: DecisionCardOption[];
  value: string;
  onChange: (nextValue: string) => void;
  onSubmit: (submission: DecisionReplySubmission) => Promise<void> | void;
  submitting?: boolean;
  error?: string | null;
  onRetry?: () => Promise<void> | void;
}

/**
 * 总控 / 子代理决策卡片统一交互区：
 * - 支持纯自由文本输入（Enter 或发送按钮直发，空输入明确禁用与提示）
 * - 支持一键点击选项，或填写补充说明后再点选项组合提交
 * - 失败时保留输入内容并提供卡片内联重试
 */
export function DecisionCardReplyControls({
  cardId,
  options,
  value,
  onChange,
  onSubmit,
  submitting = false,
  error = null,
  onRetry,
}: DecisionCardReplyControlsProps) {
  const [emptyAttempted, setEmptyAttempted] = useState(false);

  const trimmed = value.trim();
  const hasOptions = options.length > 0;
  const canSubmitFreeText = trimmed.length > 0 && !submitting;
  const hintId = `decision-hint-${cardId}`;

  const submitFreeText = () => {
    if (submitting) {
      return;
    }
    if (!trimmed) {
      setEmptyAttempted(true);
      return;
    }
    setEmptyAttempted(false);
    void onSubmit({ freeText: trimmed });
  };

  const handleFormSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    submitFreeText();
  };

  const handleInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) {
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitFreeText();
    }
  };

  const handleOptionClick = (opt: DecisionCardOption) => {
    if (submitting) {
      return;
    }
    setEmptyAttempted(false);
    void onSubmit({
      choice: opt.label,
      ...(trimmed ? { freeText: trimmed } : {}),
    });
  };

  const placeholder = hasOptions
    ? "输入自定义回复或补充说明…"
    : "输入你的回复（Enter 发送）";

  const hintText = submitting
    ? "正在提交给总控，请稍候..."
    : trimmed.length === 0
      ? hasOptions
        ? "请输入回复内容后按 Enter 或点击「发送」，或直接点击上方选项（空内容无法发送）"
        : "请输入回复内容后按 Enter 或点击「发送」（空内容无法发送）"
      : hasOptions
        ? "按 Enter 或点击「发送」直接提交文字；点击上方选项将附带此说明一并提交"
        : "按 Enter 或点击「发送」提交给总控";

  return (
    <div className="space-y-2.5 pt-1">
      {hasOptions && (
        <div className="flex flex-wrap gap-2">
          {options.map((opt, idx) => {
            const isCancelLike = /^(?:取消|暂不|拒绝|放弃|先不)/.test(opt.label.trim());
            const isPrimaryOpt = idx === 0 && !isCancelLike;
            return (
              <button
                key={opt.id}
                type="button"
                data-option-variant={isPrimaryOpt ? "primary" : "secondary"}
                disabled={submitting}
                onClick={() => handleOptionClick(opt)}
                className={
                  isPrimaryOpt
                    ? "rounded-[8px] border-0 bg-[var(--primary,var(--gs-accent))] px-3.5 py-1.5 text-left text-[12px] font-semibold leading-4 text-[var(--primary-foreground,var(--gs-accent-fg))] transition-opacity hover:enabled:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                    : "gs-ring-hairline rounded-[8px] bg-[var(--surface,var(--gs-surface-elevated))] px-3 py-1.5 text-left text-[12px] font-medium leading-4 text-[var(--foreground,var(--gs-text-strong))] transition-colors hover:enabled:bg-[var(--surface-hover,var(--gs-surface-hover))] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                }
              >
                <div>{opt.label}</div>
                {opt.description && (
                  <div
                    className={`text-[11px] font-normal mt-0.5 ${
                      isPrimaryOpt ? "opacity-80" : "gs-text-muted"
                    }`}
                  >
                    {opt.description}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}

      <form
        onSubmit={handleFormSubmit}
        noValidate
        className="flex items-center gap-2"
      >
        <input
          type="text"
          data-testid={`decision-input-${cardId}`}
          aria-label="回复总控决策"
          aria-describedby={hintId}
          aria-invalid={Boolean(error)}
          disabled={submitting}
          value={value}
          onChange={(e) => {
            if (emptyAttempted && e.target.value.trim().length > 0) {
              setEmptyAttempted(false);
            }
            onChange(e.target.value);
          }}
          onKeyDown={handleInputKeyDown}
          placeholder={placeholder}
          className="gs-input min-w-0 flex-1 rounded-xl border px-3 py-2 text-base sm:text-[12px] disabled:opacity-60"
        />
        <button
          type="submit"
          data-variant={canSubmitFreeText ? "primary" : "ghost"}
          data-testid={`decision-submit-${cardId}`}
          disabled={!canSubmitFreeText}
          title={canSubmitFreeText ? "发送回复 (Enter)" : "请输入内容后再发送"}
          className={`shrink-0 inline-flex h-[32px] items-center justify-center gap-1.5 rounded-[7px] border-0 px-3.5 text-[12px] font-semibold leading-4 transition-colors ${
            canSubmitFreeText
              ? "bg-[var(--primary,var(--gs-accent))] text-[var(--primary-foreground,var(--gs-accent-fg))] hover:opacity-90 cursor-pointer"
              : "bg-[var(--board-column-bg,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-muted))] cursor-not-allowed opacity-70"
          }`}
        >
          {submitting ? (
            <>
              <StudioIcon name="loader" size="sm" spin />
              <span>发送中</span>
            </>
          ) : (
            <>
              <StudioIcon name="send" size="sm" />
              <span>发送</span>
            </>
          )}
        </button>
      </form>

      <p
        id={hintId}
        data-testid={`decision-hint-${cardId}`}
        role="status"
        data-empty-feedback={emptyAttempted ? "true" : "false"}
        className={`text-[11px] leading-relaxed ${
          emptyAttempted || submitting ? "block" : "hidden sm:block"
        } ${
          emptyAttempted ? "gs-status-text-warning font-medium" : "gs-text-muted"
        }`}
      >
        {hintText}
      </p>

      {error && (
        <div
          data-testid={`decision-error-${cardId}`}
          role="alert"
          className="gs-callout gs-callout-danger flex items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-[12px] leading-4"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <StudioIcon name="alert-triangle" size="sm" className="mt-0.5" />
            <span className="min-w-0 break-words leading-relaxed">{error}</span>
          </div>
          {onRetry && (
            <button
              type="button"
              data-testid={`decision-retry-${cardId}`}
              disabled={submitting}
              onClick={() => void onRetry()}
              className="shrink-0 inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 bg-transparent px-2 text-[11px] font-medium leading-[15px] text-[var(--foreground,var(--gs-text))] transition-colors hover:enabled:bg-[var(--surface-hover,var(--gs-surface-hover))] disabled:opacity-50"
            >
              <StudioIcon name="retry" size="xs" />
              <span>重试</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
