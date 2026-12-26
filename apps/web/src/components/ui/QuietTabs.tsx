import { useRef, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { StudioIcon, type StudioIconName } from "../icons";

export type QuietTabsVariant = "underline" | "subtle";
export type QuietTabsHeight = "header" | "subbar" | "compact";

export interface QuietTabItem<T extends string = string> {
  value: T;
  label: string;
  icon?: StudioIconName;
  count?: number;
  badgeDot?: boolean;
  disabled?: boolean;
  testId?: string;
}

export interface QuietTabsProps<T extends string = string> {
  items: ReadonlyArray<QuietTabItem<T>>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  variant?: QuietTabsVariant;
  height?: QuietTabsHeight;
  className?: string;
  testId?: string;
}

const UNDERLINE_HEIGHT_CLASS: Record<QuietTabsHeight, string> = {
  header: "h-[48px]",
  subbar: "h-[36px]",
  compact: "h-[28px]",
};

/**
 * UI v3 L3 无框分段视图切换器：
 * - L3-A `underline`（默认）：无外框、无灰底槽，13px 整数，激活态加粗并贴底 2px 实体下划线；
 * - L3-B `subtle`：仅限 2 项互斥切换，高 28px，激活项浮出极淡 --surface-selected。
 */
export function QuietTabs<T extends string = string>({
  items,
  value,
  onChange,
  ariaLabel,
  variant = "underline",
  height = "header",
  className = "",
  testId,
}: QuietTabsProps<T>) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const enabledIndices = items.reduce<number[]>((acc, item, idx) => {
    if (!item.disabled) acc.push(idx);
    return acc;
  }, []);

  const handleKeyDown = (ev: ReactKeyboardEvent<HTMLDivElement>) => {
    if (enabledIndices.length === 0) return;
    const currentIdx = items.findIndex((item) => item.value === value);
    const posInEnabled = enabledIndices.indexOf(currentIdx);
    let targetIdx: number | null = null;

    if (ev.key === "ArrowRight") {
      const nextPos = posInEnabled < 0 ? 0 : (posInEnabled + 1) % enabledIndices.length;
      targetIdx = enabledIndices[nextPos] ?? null;
    } else if (ev.key === "ArrowLeft") {
      const prevPos =
        posInEnabled < 0
          ? enabledIndices.length - 1
          : (posInEnabled - 1 + enabledIndices.length) % enabledIndices.length;
      targetIdx = enabledIndices[prevPos] ?? null;
    } else if (ev.key === "Home") {
      targetIdx = enabledIndices[0] ?? null;
    } else if (ev.key === "End") {
      targetIdx = enabledIndices[enabledIndices.length - 1] ?? null;
    }

    if (targetIdx === null) return;
    ev.preventDefault();
    const target = items[targetIdx];
    if (!target || target.disabled) return;
    onChange(target.value);
    tabRefs.current[targetIdx]?.focus();
  };

  const containerClass =
    variant === "subtle" ? "gs-quiet-tabs-subtle" : "gs-quiet-tabs-underline";

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      data-testid={testId}
      data-variant={variant}
      onKeyDown={handleKeyDown}
      className={`${containerClass} shrink-0 ${className}`.trim()}
    >
      {items.map((item, idx) => {
        const isActive = item.value === value;
        const itemClass =
          variant === "subtle"
            ? "gs-quiet-tab-subtle"
            : `gs-quiet-tab-underline ${UNDERLINE_HEIGHT_CLASS[height]}`;

        return (
          <button
            key={item.value}
            ref={(el) => {
              tabRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            aria-selected={isActive}
            tabIndex={isActive ? 0 : -1}
            disabled={item.disabled}
            data-active={isActive ? "true" : "false"}
            data-testid={item.testId ?? (testId ? `${testId}-${item.value}` : undefined)}
            onClick={() => {
              if (!item.disabled && item.value !== value) {
                onChange(item.value);
              }
            }}
            className={`${itemClass} outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))] disabled:cursor-not-allowed disabled:opacity-45`.trim()}
          >
            {item.icon ? (
              <StudioIcon name={item.icon} size="sm" strokeWidth={1.6} aria-hidden />
            ) : null}
            <span>{item.label}</span>
            {typeof item.count === "number" ? (
              <span className="text-[11px] font-normal tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                {item.count}
              </span>
            ) : null}
            {item.badgeDot ? (
              <span
                aria-hidden="true"
                className="h-[5px] w-[5px] shrink-0 rounded-full bg-[var(--brand,var(--gs-accent))]"
              />
            ) : null}
            {variant === "underline" && isActive ? (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-[var(--foreground,var(--gs-text-strong))]"
              />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
