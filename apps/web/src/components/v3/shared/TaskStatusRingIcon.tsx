import type { SVGProps } from "react";

export type TaskStatusRingKind =
  | "backlog"
  | "todo"
  | "in_progress"
  | "discussing"
  | "reviewing"
  | "blocked"
  | "done"
  | "cancelled";

export interface TaskStatusRingIconProps {
  status?: string | null;
  lifecycleStage?: string | null;
  progress?: number | null;
  size?: 12 | 14 | 16;
  className?: string;
  title?: string;
}

const DEFAULT_LABELS: Readonly<Record<TaskStatusRingKind, string>> = {
  backlog: "计划中",
  todo: "待开始",
  in_progress: "进行中",
  discussing: "讨论中",
  reviewing: "待审阅",
  blocked: "受阻",
  done: "已完成",
  cancelled: "已取消",
};

/**
 * 将任务状态与生命周期阶段映射至统一的「外圆环 + 内部几何」图标家族类型。
 */
export function resolveTaskStatusRingKind(
  status?: string | null,
  lifecycleStage?: string | null,
): TaskStatusRingKind {
  const s = (status ?? "").trim().toLowerCase();
  const stage = (lifecycleStage ?? "").trim().toLowerCase();

  if (s === "done" || s === "completed" || s === "merged" || s === "passed" || s === "pass" || s === "succeeded") {
    return "done";
  }
  if (s === "canceled" || s === "cancelled" || s === "stopped") {
    return "cancelled";
  }
  if (s === "blocked" || s === "failed" || s === "error" || s === "merge_blocked") {
    return "blocked";
  }
  if (
    s === "reviewing" ||
    s === "in_review" ||
    s === "needs_you" ||
    s === "needs_input" ||
    s === "waiting_human" ||
    s === "waiting_auth_recovery" ||
    s === "ready_to_merge"
  ) {
    return "reviewing";
  }
  if (s === "discussing") {
    return "discussing";
  }
  if (stage === "reviewing" && (s === "in_progress" || s === "running" || s === "starting" || !s)) {
    return "reviewing";
  }
  if (stage === "planning" && (s === "in_progress" || s === "planned" || !s)) {
    return "discussing";
  }
  if (
    s === "in_progress" ||
    s === "running" ||
    s === "starting" ||
    s === "executing" ||
    s === "merging" ||
    s === "active"
  ) {
    return "in_progress";
  }
  if (s === "todo" || s === "pending" || s === "ready") {
    return "todo";
  }
  if (s === "backlog" || s === "planned" || s === "waiting" || s === "queued") {
    return "backlog";
  }
  if (stage === "completed") return "done";
  if (stage === "executing") return "in_progress";
  if (stage === "backlog") return "backlog";
  return "backlog";
}

function clampPct(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function formatCoord(n: number): string {
  return Number(n.toFixed(3)).toString();
}

/**
 * 从顶部 12 点钟（-90°）顺时针按真实百分比生成 SVG 扇形路径（半径 r 默认 4.2，与 r=6 外环保留细缝）。
 */
export function buildProgressWedgePath(
  visualPct: number,
  cx = 8,
  cy = 8,
  r = 4.2,
): string {
  const clamped = Math.max(0, Math.min(100, visualPct));
  if (clamped <= 0) return "";
  if (clamped >= 100) {
    return `M ${formatCoord(cx)} ${formatCoord(cy - r)} A ${formatCoord(r)} ${formatCoord(r)} 0 1 1 ${formatCoord(cx)} ${formatCoord(cy + r)} A ${formatCoord(r)} ${formatCoord(r)} 0 1 1 ${formatCoord(cx)} ${formatCoord(cy - r)} Z`;
  }
  const angleRad = (-90 + (clamped / 100) * 360) * (Math.PI / 180);
  const endX = cx + r * Math.cos(angleRad);
  const endY = cy + r * Math.sin(angleRad);
  const largeArc = clamped > 50 ? 1 : 0;
  return `M ${formatCoord(cx)} ${formatCoord(cy)} L ${formatCoord(cx)} ${formatCoord(cy - r)} A ${formatCoord(r)} ${formatCoord(r)} 0 ${largeArc} 1 ${formatCoord(endX)} ${formatCoord(endY)} Z`;
}

/**
 * 全站统一的任务阶段 / 状态 / 动态进度圆形图标家族（16×16 viewBox，统一 r=6 外环）。
 * 严格使用主题 CSS 令牌（零硬编码颜色）；已完成状态采用「绿外圆环 + 绿内圆点」。
 */
export function TaskStatusRingIcon({
  status,
  lifecycleStage,
  progress,
  size = 14,
  className = "",
  title,
}: TaskStatusRingIconProps) {
  const kind = resolveTaskStatusRingKind(status, lifecycleStage);
  const rawPct =
    kind === "done"
      ? 100
      : kind === "cancelled"
        ? 0
        : kind === "reviewing"
          ? progress != null && Number.isFinite(progress) && progress > 0
            ? clampPct(progress)
            : 90
          : clampPct(progress);
  const visualPct =
    kind === "in_progress" || kind === "discussing"
      ? rawPct === 0
        ? 15
        : rawPct
      : rawPct;

  const ariaLabel = title?.trim() || DEFAULT_LABELS[kind];
  const svgProps: SVGProps<SVGSVGElement> & Record<`data-${string}`, string> = {
    width: size,
    height: size,
    viewBox: "0 0 16 16",
    fill: "none",
    role: "img",
    "aria-label": ariaLabel,
    "data-status-ring-kind": kind,
    "data-progress-pct": String(rawPct),
    className: `shrink-0 inline-block ${className}`.trim(),
  };

  if (kind === "backlog") {
    return (
      <svg {...svgProps}>
        {title ? <title>{title}</title> : null}
        <circle
          cx="8"
          cy="8"
          r="6"
          fill="none"
          stroke="var(--faint-foreground, var(--muted-foreground))"
          strokeWidth="1.5"
          strokeDasharray="2.2 2"
        />
      </svg>
    );
  }

  if (kind === "todo") {
    return (
      <svg {...svgProps}>
        {title ? <title>{title}</title> : null}
        <circle
          cx="8"
          cy="8"
          r="6"
          fill="none"
          stroke="var(--muted-foreground)"
          strokeWidth="1.5"
        />
      </svg>
    );
  }

  if (kind === "in_progress" || kind === "discussing") {
    const color =
      kind === "discussing"
        ? "var(--category, var(--brand))"
        : "var(--brand, var(--info))";
    const wedgePath = buildProgressWedgePath(visualPct, 8, 8, 4.2);
    return (
      <svg {...svgProps}>
        {title ? <title>{title}</title> : null}
        <circle
          cx="8"
          cy="8"
          r="6"
          fill="none"
          stroke={color}
          strokeWidth="1.5"
        />
        <path data-progress-wedge="true" d={wedgePath} fill={color} />
      </svg>
    );
  }

  if (kind === "reviewing") {
    return (
      <svg {...svgProps}>
        {title ? <title>{title}</title> : null}
        <circle
          cx="8"
          cy="8"
          r="6"
          fill="none"
          stroke="var(--warning)"
          strokeWidth="1.5"
          strokeDasharray="2.5 1.8"
        />
        <circle cx="8" cy="8" r="2.6" fill="var(--warning)" />
      </svg>
    );
  }

  if (kind === "blocked") {
    return (
      <svg {...svgProps}>
        {title ? <title>{title}</title> : null}
        <circle
          cx="8"
          cy="8"
          r="6"
          fill="none"
          stroke="var(--destructive)"
          strokeWidth="1.5"
        />
        <circle cx="8" cy="8" r="2.6" fill="var(--destructive)" />
      </svg>
    );
  }

  if (kind === "done") {
    return (
      <svg {...svgProps}>
        {title ? <title>{title}</title> : null}
        <circle
          cx="8"
          cy="8"
          r="6"
          fill="none"
          stroke="var(--success)"
          strokeWidth="1.5"
        />
        <circle cx="8" cy="8" r="2.8" fill="var(--success)" />
      </svg>
    );
  }

  // cancelled
  return (
    <svg {...svgProps}>
      {title ? <title>{title}</title> : null}
      <circle
        cx="8"
        cy="8"
        r="6"
        fill="none"
        stroke="var(--faint-foreground, var(--muted-foreground))"
        strokeWidth="1.5"
      />
      <circle
        cx="8"
        cy="8"
        r="2"
        fill="var(--faint-foreground, var(--muted-foreground))"
      />
    </svg>
  );
}
