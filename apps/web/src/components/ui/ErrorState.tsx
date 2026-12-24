import type { ReactNode } from "react";
import { Button } from "./Button";
import { StatusDot } from "./StatusDot";

/**
 * UI v3 错误状态：`role="alert"`，红色只以 8px 圆点出现，正文保持中性色；可选「重试」与技术细节折叠。
 */
export interface ErrorStateProps {
  title?: ReactNode;
  message?: ReactNode;
  /** 技术细节（错误码 / 堆栈摘要），默认折叠。 */
  details?: ReactNode;
  onRetry?: () => void;
  retryLabel?: string;
  retrying?: boolean;
  size?: "sm" | "md";
  testId?: string;
  className?: string;
  children?: ReactNode;
}

export function ErrorState({
  title = "加载失败",
  message,
  details,
  onRetry,
  retryLabel = "重试",
  retrying = false,
  size = "md",
  testId,
  className = "",
  children,
}: ErrorStateProps) {
  const compact = size === "sm";
  return (
    <div
      role="alert"
      data-testid={testId}
      data-ui-state="error"
      className={`flex min-w-0 flex-col items-center justify-center text-center ${
        compact ? "gap-2 px-4 py-6" : "gap-3 px-6 py-12"
      } ${className}`.trim()}
    >
      <div className="flex min-w-0 items-center gap-2">
        <StatusDot tone="danger" />
        <span className={`font-semibold text-[var(--gs-text-strong)] ${compact ? "text-[13px]" : "text-[15px]"}`}>
          {title}
        </span>
      </div>
      {message ? (
        <div className={`max-w-[440px] text-[var(--gs-text-muted)] ${compact ? "text-[11.5px]" : "text-[12.5px]"} leading-5`}>
          {message}
        </div>
      ) : null}
      {onRetry ? (
        <Button variant="secondary" size={compact ? "md" : "lg"} leadingIcon="retry" loading={retrying} onClick={onRetry}>
          {retryLabel}
        </Button>
      ) : null}
      {details ? (
        <details className="max-w-[440px] text-left text-[11px] text-[var(--gs-text-subtle)]">
          <summary className="cursor-pointer select-none text-center">技术细节</summary>
          <pre className="mt-1 whitespace-pre-wrap break-all rounded-md bg-[var(--gs-surface-subtle)] p-2 font-mono">
            {details}
          </pre>
        </details>
      ) : null}
      {children}
    </div>
  );
}
