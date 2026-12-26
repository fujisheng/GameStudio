import type {
  MilestoneSummaryData,
  ProjectOverviewStatusCounts,
} from "../../../lib/v3/use-project-overview-data";
import { StudioIcon } from "../../icons";
import { Card } from "../../ui/Card";
import { ProgressBar } from "../../ui/ProgressBar";
import { StatusDot, type StatusDotTone } from "../../ui/StatusDot";

export interface MilestoneSummaryCardProps {
  milestone: MilestoneSummaryData;
  statusCounts: ProjectOverviewStatusCounts;
  onSelectStatus?: (bucket: keyof ProjectOverviewStatusCounts) => void;
}

function formatIsoDate(ts: number | null): string | null {
  if (!ts) return null;
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const STATUS_TILES: ReadonlyArray<{
  key: keyof ProjectOverviewStatusCounts;
  label: string;
  tone: StatusDotTone;
}> = [
  { key: "planned", label: "待办", tone: "neutral" },
  { key: "in_progress", label: "进行中", tone: "info" },
  { key: "needs_you", label: "待我拍板", tone: "warning" },
  { key: "waiting_blocked", label: "阻塞/等待", tone: "danger" },
  { key: "done", label: "已完成", tone: "success" },
];

export function MilestoneSummaryCard({
  milestone,
  statusCounts,
  onSelectStatus,
}: MilestoneSummaryCardProps) {
  const dueDateLabel = formatIsoDate(milestone.dueAt);

  return (
    <Card testId="milestone-summary-card" padding="md" className="gs-v2-board-card-shell gs-squircle space-y-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <StatusDot tone={milestone.isFallback ? "neutral" : "accent"} size={7} />
            <span className="text-[11px] font-medium leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              {milestone.isFallback ? "项目整体进度" : "当前里程碑"}
            </span>
            {dueDateLabel ? (
              <span className="text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                截止 {dueDateLabel}
              </span>
            ) : null}
          </div>
          <div className="mt-1 truncate text-[15px] font-semibold leading-[22px] text-[var(--foreground,var(--gs-text-strong))]">
            {milestone.title}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-[20px] font-semibold leading-none tabular-nums text-[var(--foreground,var(--gs-text-strong))]">
            {milestone.progressPct}%
          </div>
          <div className="mt-1 text-[11px] leading-[15px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
            {milestone.doneCount} 项已完成 · 共 {milestone.totalCount} 项
          </div>
        </div>
      </div>

      <div className="gs-board-progress-track">
        <ProgressBar
          value={milestone.progressPct}
          tone="accent"
          size="md"
          label={milestone.title}
        />
      </div>

      <div className="gs-milestone-kpi-grid">
        {STATUS_TILES.map((tile) => {
          const count = statusCounts[tile.key];
          const clickable = Boolean(onSelectStatus);
          return (
            <button
              key={tile.key}
              type="button"
              disabled={!clickable}
              data-testid={`milestone-status-${tile.key}`}
              onClick={() => onSelectStatus?.(tile.key)}
              className={`gs-squircle gs-milestone-kpi-tile flex min-w-0 flex-col items-stretch overflow-hidden rounded-[var(--radius-board-card,8px)] border-0 bg-[var(--board-column-bg,var(--gs-surface-subtle))] text-left shadow-none transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))] ${
                clickable
                  ? "cursor-pointer hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                  : "cursor-default"
              }`}
            >
              <span className="flex items-center gap-1.5 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                {tile.key === "done" ? (
                  <StudioIcon
                    name="check-circle"
                    size="xs"
                    className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
                    aria-hidden
                  />
                ) : (
                  <StatusDot tone={tile.tone} size={6} />
                )}
                <span className="truncate">{tile.label}</span>
              </span>
              <span className="text-[16px] font-semibold leading-6 tabular-nums text-[var(--foreground,var(--gs-text-strong))]">
                {count}
              </span>
            </button>
          );
        })}
      </div>
    </Card>
  );
}
