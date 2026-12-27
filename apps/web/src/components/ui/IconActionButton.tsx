import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { StudioIcon, type StudioIconName } from "../icons";
import { StudioTooltip, type StudioTooltipPlacement } from "./StudioTooltip";

export type IconActionButtonSize = "md" | "sm";
export type IconActionButtonTone = "default" | "danger" | "accent";
export type IconActionDotTone = "brand" | "success" | "warning" | "danger" | "neutral";

export interface IconActionButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "aria-label"> {
  icon: StudioIconName;
  /** Required accessible name for icon-only actions. */
  label: string;
  /** Custom tooltip content; pass `false` to suppress tooltip. Defaults to `label`. */
  tooltip?: ReactNode | false;
  shortcut?: string;
  tooltipPlacement?: StudioTooltipPlacement;
  tooltipDelayMs?: number;
  size?: IconActionButtonSize;
  tone?: IconActionButtonTone;
  active?: boolean;
  loading?: boolean;
  /** Optional status indicator dot (never a numeric badge). */
  dotTone?: IconActionDotTone | null;
  dotSize?: 5 | 6;
  dotPulse?: boolean;
  dotTestId?: string;
  testId?: string;
}

const SIZE_CLASS: Record<IconActionButtonSize, string> = {
  md: "h-[28px] w-[28px]",
  sm: "h-[24px] w-[24px]",
};

const DOT_BG_CLASS: Record<IconActionDotTone, string> = {
  brand: "bg-[var(--brand,var(--gs-accent))]",
  success: "bg-[var(--success,var(--gs-success))]",
  warning: "bg-[var(--warning,var(--gs-warning))]",
  danger: "bg-[var(--destructive,var(--gs-danger))]",
  neutral: "bg-[var(--muted-foreground,var(--gs-text-muted))]",
};

/**
 * UI v3 L1 图标优先控制原语：
 * - 桌面标准 28×28px（15px 图标，strokeWidth 1.6），紧凑 24×24px（14px 图标，strokeWidth 1.6）；
 * - 默认无边框透明底，6px 圆角，Hover 浮出 --surface-hover；
 * - 强制 aria-label + 默认包裹 StudioTooltip（支持平台感知快捷键）。
 */
export const IconActionButton = forwardRef<HTMLButtonElement, IconActionButtonProps>(
  function IconActionButton(
    {
      icon,
      label,
      tooltip,
      shortcut,
      tooltipPlacement = "bottom",
      tooltipDelayMs,
      size = "md",
      tone = "default",
      active = false,
      loading = false,
      dotTone = null,
      dotSize = 6,
      dotPulse = false,
      dotTestId,
      testId,
      disabled,
      className = "",
      type = "button",
      ...rest
    },
    ref,
  ) {
    const isDisabled = Boolean(disabled || loading);
    const buttonNode = (
      <button
        ref={ref}
        type={type}
        aria-label={label}
        aria-busy={loading ? true : undefined}
        aria-pressed={rest["aria-pressed"] ?? (active ? true : undefined)}
        data-testid={testId}
        data-active={active ? "true" : "false"}
        data-tone={tone}
        data-size={size}
        disabled={isDisabled}
        className={`gs-icon-action-btn relative inline-flex shrink-0 items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))] disabled:cursor-not-allowed disabled:opacity-50 ${SIZE_CLASS[size]} ${className}`.trim()}
        {...rest}
      >
        <StudioIcon
          name={loading ? "loader" : icon}
          size={size === "md" ? "toolbar" : "sm"}
          strokeWidth={1.6}
          spin={loading}
          aria-hidden
        />
        {dotTone ? (
          <span
            data-testid={dotTestId}
            data-dot-tone={dotTone}
            aria-hidden="true"
            className={`pointer-events-none absolute top-[4px] right-[4px] ${
              dotSize === 5 ? "h-[5px] w-[5px]" : "h-1.5 w-1.5"
            } rounded-full ${DOT_BG_CLASS[dotTone]} ${
              dotPulse ? "gs-dot-breathe" : ""
            }`.trim()}
          />
        ) : null}
      </button>
    );

    if (tooltip === false) {
      return buttonNode;
    }

    return (
      <StudioTooltip
        content={tooltip === undefined ? label : tooltip}
        shortcut={shortcut}
        placement={tooltipPlacement}
        delayMs={tooltipDelayMs}
      >
        {buttonNode}
      </StudioTooltip>
    );
  },
);
