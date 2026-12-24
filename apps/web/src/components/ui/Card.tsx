import { forwardRef, type HTMLAttributes, type ReactNode } from "react";

/**
 * UI v3 卡片原语：圆角 10、1px token 边框、`--gs-card`（缺省回退 `--gs-surface-elevated`）。
 * 不使用阴影与渐变；`interactive` 提供悬停态，`selected` 以钢蓝细线标注。
 */
export type CardPadding = "none" | "sm" | "md" | "lg";
export type CardVariant = "default" | "subtle" | "outline";

const PADDING_CLASS: Record<CardPadding, string> = {
  none: "",
  sm: "p-2.5",
  md: "p-3.5",
  lg: "p-5",
};

const VARIANT_CLASS: Record<CardVariant, string> = {
  default: "border-[var(--gs-border)] bg-[var(--gs-card,var(--gs-surface-elevated))]",
  subtle: "border-transparent bg-[var(--gs-surface-subtle)]",
  outline: "border-[var(--gs-border)] bg-transparent",
};

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  padding?: CardPadding;
  variant?: CardVariant;
  interactive?: boolean;
  selected?: boolean;
  testId?: string;
}

export const Card = forwardRef<HTMLDivElement, CardProps>(function Card(
  {
    padding = "md",
    variant = "default",
    interactive = false,
    selected = false,
    testId,
    className = "",
    children,
    ...rest
  },
  ref,
) {
  return (
    <div
      ref={ref}
      data-testid={testId}
      data-variant={variant}
      data-interactive={interactive ? "true" : undefined}
      data-selected={selected ? "true" : undefined}
      className={`min-w-0 rounded-[10px] border text-[var(--gs-text)] ${VARIANT_CLASS[variant]} ${PADDING_CLASS[padding]} ${
        interactive
          ? "cursor-pointer transition-colors hover:border-[var(--gs-border-strong)] hover:bg-[var(--gs-surface-hover)]"
          : ""
      } ${selected ? "border-[color-mix(in_srgb,var(--gs-accent)_42%,transparent)]" : ""} ${className}`.trim()}
      {...rest}
    >
      {children}
    </div>
  );
});

export interface CardHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

/** 卡片标题行：标题 + 副标题 + 右侧动作（≤3 个）。 */
export function CardHeader({ title, subtitle, actions, className = "" }: CardHeaderProps) {
  return (
    <div className={`flex min-w-0 items-start gap-3 ${className}`.trim()}>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-semibold text-[var(--gs-text-strong)]">{title}</div>
        {subtitle ? (
          <div className="mt-0.5 truncate text-[11.5px] text-[var(--gs-text-muted)]">{subtitle}</div>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
    </div>
  );
}
