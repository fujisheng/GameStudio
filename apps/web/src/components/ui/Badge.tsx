import type { ReactNode } from "react";
import { StudioIcon, type StudioIconName } from "../icons";
import { getStatusBadgeClass } from "../../lib/theme-tokens";

/**
 * UI v3 徽章原语。
 *
 * - `Badge`：小字语义标签（neutral / accent / success / warning / danger），
 *   复用 `getStatusBadgeClass()`；不提供 info 色（站点守卫禁止 info 徽章）。
 * - `CountBadge`：单个数字角标（>max 显示 `99+`），用于 Rail / 分段器 / 列表计数。
 *   严禁用于 `143/144` 式「已完成/总数」计数芯片（v3 禁用文案）。
 */
export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger";
export type BadgeSize = "sm" | "md";

const BADGE_SIZE_CLASS: Record<BadgeSize, string> = {
  sm: "h-4 px-1.5 text-[11px]",
  md: "h-5 px-2 text-[11px]",
};

const ACCENT_BADGE_CLASS =
  "gs-badge border-0 bg-[var(--brand-soft,var(--gs-accent-soft))] text-[var(--brand,var(--gs-accent-text,var(--gs-accent)))]";

export interface BadgeProps {
  tone?: BadgeTone;
  size?: BadgeSize;
  icon?: StudioIconName;
  children: ReactNode;
  testId?: string;
  className?: string;
  title?: string;
}

export function Badge({
  tone = "neutral",
  size = "sm",
  icon,
  children,
  testId,
  className = "",
  title,
}: BadgeProps) {
  const toneClass = tone === "accent" ? ACCENT_BADGE_CLASS : getStatusBadgeClass(tone);
  return (
    <span
      data-testid={testId}
      data-tone={tone}
      title={title}
      className={`${toneClass} rounded-[4px] border-0 ${BADGE_SIZE_CLASS[size]} min-w-0 truncate ${className}`.trim()}
    >
      {icon ? <StudioIcon name={icon} size="xs" aria-hidden /> : null}
      {children}
    </span>
  );
}

export type CountBadgeTone = "accent" | "warning" | "danger" | "neutral";

const COUNT_TONE_STYLE: Record<CountBadgeTone, { background: string; color: string }> = {
  accent: { background: "var(--gs-accent)", color: "var(--gs-accent-fg)" },
  warning: { background: "var(--gs-warning)", color: "var(--gs-bg)" },
  danger: { background: "var(--gs-danger)", color: "var(--gs-accent-fg)" },
  neutral: { background: "var(--gs-surface-subtle)", color: "var(--gs-text-secondary)" },
};

export interface CountBadgeProps {
  count: number;
  max?: number;
  tone?: CountBadgeTone;
  /** 可访问名称前缀，例如「待拍板」→ aria-label="待拍板 3"。 */
  label?: string;
  showZero?: boolean;
  size?: BadgeSize;
  testId?: string;
  className?: string;
}

export function formatCount(count: number, max = 99): string {
  const n = Math.max(0, Math.floor(count));
  return n > max ? `${max}+` : String(n);
}

export function CountBadge({
  count,
  max = 99,
  tone = "accent",
  label,
  showZero = false,
  size = "sm",
  testId,
  className = "",
}: CountBadgeProps) {
  if (count <= 0 && !showZero) return null;
  const text = formatCount(count, max);
  const ariaLabel = label ? `${label} ${Math.max(0, Math.floor(count))}` : String(Math.max(0, Math.floor(count)));
  return (
    <span
      data-testid={testId}
      data-tone={tone}
      aria-label={ariaLabel}
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold tabular-nums leading-none ${
        size === "sm" ? "h-4 min-w-4 px-1 text-[11px]" : "h-5 min-w-5 px-1.5 text-[11px]"
      } ${className}`.trim()}
      style={COUNT_TONE_STYLE[tone]}
    >
      {text}
    </span>
  );
}
