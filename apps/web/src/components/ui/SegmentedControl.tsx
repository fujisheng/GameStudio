import { useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { StudioIcon, type StudioIconName } from "../icons";

/**
 * UI v3 等宽分段控件（P-B 50/50「看板 / 沟通」模式切换器与筛选组共用）。
 *
 * - `role="tablist"` + 每段 `role="tab"` / `aria-selected`，漫游 tabindex。
 * - ←/→（↑/↓）循环切换，Home/End 跳首尾，自动跳过禁用段。
 * - 等宽：CSS grid `repeat(n, minmax(0, 1fr))`，每段 `min-w-0` + 文本截断，两段宽差 ≤1px。
 * - 高度：sm 24 / md 30（桌面 P-B）/ lg 32（移动 358×32）。
 */
export type SegmentedControlSize = "sm" | "md" | "lg";
export type SegmentIndicatorTone = "warning" | "accent" | "danger" | "success";

export interface SegmentedOption<V extends string = string> {
  value: V;
  label: ReactNode;
  icon?: StudioIconName;
  /** 右上角小圆点（如沟通未读时琥珀点）。 */
  indicator?: SegmentIndicatorTone;
  disabled?: boolean;
  testId?: string;
  ariaLabel?: string;
}

export interface SegmentedControlProps<V extends string = string> {
  options: ReadonlyArray<SegmentedOption<V>>;
  value: V;
  onChange: (value: V) => void;
  ariaLabel: string;
  size?: SegmentedControlSize;
  fullWidth?: boolean;
  testId?: string;
  className?: string;
}

const HEIGHT_CLASS: Record<SegmentedControlSize, string> = {
  sm: "h-[24px]",
  md: "h-[28px]",
  lg: "h-[32px]",
};

const TEXT_CLASS: Record<SegmentedControlSize, string> = {
  sm: "text-[11px]",
  md: "text-xs",
  lg: "text-[13px]",
};

const INDICATOR_COLOR: Record<SegmentIndicatorTone, string> = {
  warning: "var(--gs-warning)",
  accent: "var(--gs-accent)",
  danger: "var(--gs-danger)",
  success: "var(--gs-success)",
};

export function SegmentedControl<V extends string = string>({
  options,
  value,
  onChange,
  ariaLabel,
  size = "md",
  fullWidth = true,
  testId,
  className = "",
}: SegmentedControlProps<V>) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const selectedIndex = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );

  const moveTo = (index: number) => {
    const option = options[index];
    if (!option || option.disabled) return;
    if (option.value !== value) onChange(option.value);
    tabRefs.current[index]?.focus();
  };

  const findEnabled = (start: number, step: 1 | -1): number => {
    const n = options.length;
    for (let i = 1; i <= n; i += 1) {
      const idx = (((start + step * i) % n) + n) % n;
      if (!options[idx]?.disabled) return idx;
    }
    return start;
  };

  const handleKeyDown = (ev: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    let next: number | null = null;
    switch (ev.key) {
      case "ArrowRight":
      case "ArrowDown":
        next = findEnabled(index, 1);
        break;
      case "ArrowLeft":
      case "ArrowUp":
        next = findEnabled(index, -1);
        break;
      case "Home":
        next = options.findIndex((o) => !o.disabled);
        break;
      case "End": {
        for (let i = options.length - 1; i >= 0; i -= 1) {
          if (!options[i]?.disabled) {
            next = i;
            break;
          }
        }
        break;
      }
      default:
        return;
    }
    if (next === null || next < 0) return;
    ev.preventDefault();
    moveTo(next);
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      aria-orientation="horizontal"
      data-testid={testId}
      data-segment-count={options.length}
      className={`${fullWidth ? "grid w-full" : "inline-grid"} ${HEIGHT_CLASS[size]} shrink-0 items-stretch gap-0.5 rounded-lg bg-[var(--gs-segment-track,var(--gs-surface-subtle))] p-0.5 ${className}`.trim()}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((option, index) => {
        const selected = index === selectedIndex;
        return (
          <button
            key={option.value}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-disabled={option.disabled ? true : undefined}
            aria-label={option.ariaLabel}
            tabIndex={selected ? 0 : -1}
            data-testid={option.testId}
            data-value={option.value}
            data-segment-equal="true"
            disabled={option.disabled}
            onClick={() => moveTo(index)}
            onKeyDown={(ev) => handleKeyDown(ev, index)}
            className={`relative inline-flex min-w-0 items-center justify-center gap-1.5 rounded-md px-2 font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--gs-ring)] disabled:cursor-not-allowed disabled:opacity-50 ${TEXT_CLASS[size]} ${
              selected
                ? "bg-[var(--gs-segment-thumb,var(--gs-surface-elevated))] text-[var(--gs-text-strong)]"
                : "bg-transparent text-[var(--gs-text-muted)] hover:enabled:text-[var(--gs-text)]"
            }`}
          >
            {option.icon ? <StudioIcon name={option.icon} size="xs" aria-hidden /> : null}
            <span className="min-w-0 truncate">{option.label}</span>
            {option.indicator ? (
              <span
                data-testid="segment-indicator"
                aria-hidden="true"
                className="gs-dot shrink-0"
                style={{ width: 6, height: 6, backgroundColor: INDICATOR_COLOR[option.indicator] }}
              />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
