/**
 * UI v3 进度条：细轨（3/4/6px）+ token 填充色，`role="progressbar"`。
 */
export type ProgressTone = "accent" | "success" | "warning" | "danger" | "neutral";
export type ProgressSize = "sm" | "md" | "lg";

const FILL_COLOR: Record<ProgressTone, string> = {
  accent: "var(--gs-accent)",
  success: "var(--gs-success)",
  warning: "var(--gs-warning)",
  danger: "var(--gs-danger)",
  neutral: "var(--gs-text-muted)",
};

const HEIGHT_PX: Record<ProgressSize, number> = { sm: 3, md: 4, lg: 6 };

export interface ProgressBarProps {
  value: number;
  max?: number;
  tone?: ProgressTone;
  size?: ProgressSize;
  label?: string;
  /** 在条右侧显示百分比文字。 */
  showValue?: boolean;
  testId?: string;
  className?: string;
}

export function clampProgress(value: number, max = 100): number {
  if (!Number.isFinite(value) || max <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((value / max) * 100)));
}

export function ProgressBar({
  value,
  max = 100,
  tone = "accent",
  size = "md",
  label,
  showValue = false,
  testId,
  className = "",
}: ProgressBarProps) {
  const pct = clampProgress(value, max);
  const height = HEIGHT_PX[size];
  return (
    <div className={`flex min-w-0 items-center gap-2 ${className}`.trim()}>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        data-testid={testId}
        data-tone={tone}
        className="relative min-w-0 flex-1 overflow-hidden rounded-full"
        style={{
          height: `${height}px`,
          backgroundColor:
            "var(--gs-progress-track-bg, color-mix(in oklab, var(--foreground, var(--gs-text)) 13%, transparent))",
        }}
      >
        <div
          data-testid="ui-progress-fill"
          className="h-full rounded-full transition-[width] duration-300"
          style={{ width: `${pct}%`, backgroundColor: FILL_COLOR[tone] }}
        />
      </div>
      {showValue ? (
        <span className="shrink-0 text-[11px] tabular-nums text-[var(--gs-text-muted)]">{pct}%</span>
      ) : null}
    </div>
  );
}
