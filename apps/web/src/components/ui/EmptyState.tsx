import type { ReactNode } from "react";
import { StudioIcon, type StudioIconName } from "../icons";
import { Button, type ButtonVariant } from "./Button";

/**
 * UI v3 空状态：图标 + 标题 + 说明 + ≤2 个动作，所有 S 类边界屏共用。
 */
export interface StateAction {
  label: string;
  onClick: () => void;
  icon?: StudioIconName;
  variant?: ButtonVariant;
  testId?: string;
  disabled?: boolean;
}

export interface EmptyStateProps {
  title: ReactNode;
  description?: ReactNode;
  icon?: StudioIconName;
  primaryAction?: StateAction;
  secondaryAction?: StateAction;
  children?: ReactNode;
  size?: "sm" | "md";
  testId?: string;
  className?: string;
}

export function EmptyState({
  title,
  description,
  icon,
  primaryAction,
  secondaryAction,
  children,
  size = "md",
  testId,
  className = "",
}: EmptyStateProps) {
  const compact = size === "sm";
  return (
    <div
      data-testid={testId}
      data-ui-state="empty"
      className={`flex min-w-0 flex-col items-center justify-center text-center ${
        compact ? "gap-2 px-4 py-6" : "gap-3 px-6 py-12"
      } ${className}`.trim()}
    >
      {icon ? (
        <div
          aria-hidden="true"
          className={`flex items-center justify-center rounded-[10px] bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-muted))] ${
            compact ? "h-8 w-8" : "h-10 w-10"
          }`}
        >
          <StudioIcon name={icon} size={compact ? "sm" : "md"} />
        </div>
      ) : null}
      <div className="min-w-0 max-w-[420px]">
        <div
          className={`font-semibold text-[var(--gs-text-strong)] ${compact ? "text-[13px]" : "text-[15px]"}`}
        >
          {title}
        </div>
        {description ? (
          <div className={`mt-1 text-[var(--gs-text-muted)] ${compact ? "text-[12px]" : "text-[13px]"} leading-5`}>
            {description}
          </div>
        ) : null}
      </div>
      {primaryAction || secondaryAction ? (
        <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
          {primaryAction ? (
            <Button
              variant={primaryAction.variant ?? "primary"}
              size={compact ? "md" : "lg"}
              leadingIcon={primaryAction.icon}
              onClick={primaryAction.onClick}
              testId={primaryAction.testId}
              disabled={primaryAction.disabled}
            >
              {primaryAction.label}
            </Button>
          ) : null}
          {secondaryAction ? (
            <Button
              variant={secondaryAction.variant ?? "ghost"}
              size={compact ? "md" : "lg"}
              leadingIcon={secondaryAction.icon}
              onClick={secondaryAction.onClick}
              testId={secondaryAction.testId}
              disabled={secondaryAction.disabled}
            >
              {secondaryAction.label}
            </Button>
          ) : null}
        </div>
      ) : null}
      {children}
    </div>
  );
}
