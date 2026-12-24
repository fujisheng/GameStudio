import { getStatusDotClass } from "../../lib/theme-tokens";

/**
 * UI v3 状态圆点：语义色只以 ≤8px 圆点出现（plan §0.4）。
 * 复用 `getStatusDotClass()`；`accent` 走 `--gs-accent`。
 */
export type StatusDotTone = "neutral" | "info" | "success" | "warning" | "danger" | "accent";

export const STATUS_DOT_MAX_PX = 8;
export const STATUS_DOT_MIN_PX = 4;

export interface StatusDotProps {
  tone?: StatusDotTone;
  /** 直径 px，夹取到 [4, 8]，默认 8。 */
  size?: number;
  pulse?: boolean;
  /** 提供时以 role="img" 暴露可访问名称，否则 aria-hidden。 */
  label?: string;
  /** 外圈 2px 描边（叠在头像 / 图标角上时与底色分离）。 */
  ring?: boolean;
  testId?: string;
  className?: string;
}

export function StatusDot({
  tone = "neutral",
  size = STATUS_DOT_MAX_PX,
  pulse = false,
  label,
  ring = false,
  testId,
  className = "",
}: StatusDotProps) {
  const px = Math.max(STATUS_DOT_MIN_PX, Math.min(STATUS_DOT_MAX_PX, Math.round(size)));
  const baseClass =
    tone === "accent" ? `gs-dot${pulse ? " gs-dot-breathe" : ""}` : getStatusDotClass(tone, pulse);
  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-testid={testId}
      data-tone={tone}
      className={`${baseClass} ${className}`.trim()}
      style={{
        width: `${px}px`,
        height: `${px}px`,
        backgroundColor: tone === "accent" ? "var(--gs-accent)" : undefined,
        boxShadow: ring ? "0 0 0 2px var(--gs-surface)" : undefined,
      }}
    />
  );
}
