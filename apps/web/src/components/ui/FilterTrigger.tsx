import { forwardRef, type ButtonHTMLAttributes } from "react";
import { StudioIcon, type StudioIconName } from "../icons";
import { StudioTooltip } from "./StudioTooltip";

export interface FilterTriggerProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  label: string;
  icon?: StudioIconName;
  activeCount?: number;
  active?: boolean;
  open?: boolean;
  onClear?: () => void;
  clearAriaLabel?: string;
  tooltip?: string;
  testId?: string;
  clearTestId?: string;
}

/**
 * UI v3 L2 极简无框筛选下拉触发器（高 28px，[图标 + 短标签 + ▾]）。
 * 有激活筛选时浮现极淡品牌底色、5px 圆点与计数，并可在旁渲染无框一键清除 × 按钮。
 */
export const FilterTrigger = forwardRef<HTMLButtonElement, FilterTriggerProps>(
  function FilterTrigger(
    {
      label,
      icon = "filter",
      activeCount = 0,
      active,
      open = false,
      onClear,
      clearAriaLabel,
      tooltip,
      testId,
      clearTestId,
      disabled,
      className = "",
      type = "button",
      ...rest
    },
    ref,
  ) {
    const isActive = Boolean(active ?? activeCount > 0);
    const displayLabel = activeCount > 0 ? `${label} · ${activeCount}` : label;
    const dotId = testId ? `${testId}-dot` : "filter-trigger-dot";

    const buttonNode = (
      <button
        ref={ref}
        type={type}
        disabled={disabled}
        aria-haspopup={rest["aria-haspopup"] ?? "menu"}
        aria-expanded={rest["aria-expanded"] ?? open}
        data-testid={testId}
        data-active={isActive ? "true" : "false"}
        data-open={open ? "true" : "false"}
        className={`gs-filter-trigger inline-flex shrink-0 items-center justify-center whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))] disabled:cursor-not-allowed disabled:opacity-50 ${className}`.trim()}
        {...rest}
      >
        <StudioIcon name={icon} size="sm" strokeWidth={1.6} aria-hidden />
        <span className="min-w-0 truncate">{displayLabel}</span>
        {isActive ? (
          <span
            data-testid={dotId}
            aria-hidden="true"
            className="h-[5px] w-[5px] shrink-0 rounded-full bg-[var(--brand,var(--gs-accent))]"
          />
        ) : null}
        <StudioIcon
          name="chevron-down"
          size="xs"
          strokeWidth={1.6}
          className="shrink-0 opacity-70"
          aria-hidden
        />
      </button>
    );

    const wrappedButton = tooltip ? (
      <StudioTooltip content={tooltip}>{buttonNode}</StudioTooltip>
    ) : (
      buttonNode
    );

    if (!isActive || !onClear) {
      return wrappedButton;
    }

    return (
      <div className="inline-flex shrink-0 items-center gap-0.5">
        {wrappedButton}
        <button
          type="button"
          data-testid={clearTestId ?? (testId ? `${testId}-clear` : "filter-trigger-clear")}
          aria-label={clearAriaLabel ?? `清空${label}`}
          disabled={disabled}
          onClick={(ev) => {
            ev.stopPropagation();
            onClear();
          }}
          className="gs-icon-action-btn inline-flex h-[24px] w-[24px] shrink-0 items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <StudioIcon name="close" size="xs" strokeWidth={1.6} aria-hidden />
        </button>
      </div>
    );
  },
);
