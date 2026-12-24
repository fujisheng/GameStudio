import type {
  MilestoneSummaryData,
  ProjectOverviewStatusCounts,
} from "../../../lib/v3/use-project-overview-data";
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
  { key: "in_progress", label: "进行中", tone: "accent" },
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
    <Card testId="milestone-summary-card" padding="md" className="space-y-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <StatusDot tone={milestone.isFallback ? "neutral" : "accent"} size={7} />
            <span className="text-[11px] font-medium text-[var(--gs-text-muted)]">
              {milestone.isFallback ? "项目整体进度" : "当前里程碑"}
            </span>
            {dueDateLabel ? (
              <span className="text-[11px] tabular-nums text-[var(--gs-text-subtle)]">
                截止 {dueDateLabel}
              </span>
            ) : null}
          </div>
          <div className="mt-1 truncate text-[15px] font-semibold text-[var(--gs-text-strong)]">
            {milestone.title}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-[20px] font-semibold leading-none tabular-nums text-[var(--gs-text-strong)]">
            {milestone.progressPct}%
          </div>
          <div className="mt-1 text-[11px] tabular-nums text-[var(--gs-text-muted)]">
            {milestone.doneCount} 项已完成 · 共 {milestone.totalCount} 项
          </div>
        </div>
      </div>

      <ProgressBar
        value={milestone.progressPct}
        tone="accent"
        size="md"
        label={milestone.title}
      />

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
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
              className={`gs-v3-board-kpi-tile text-left transition-colors ${
                clickable
                  ? "cursor-pointer hover:border-[var(--gs-border-strong)] hover:bg-[var(--gs-surface-hover)]"
                  : "cursor-default"
              }`}
            >
              <span className="flex items-center gap-1.5 text-[11px] text-[var(--gs-text-muted)]">
                <StatusDot tone={tile.tone} size={6} />
                <span className="truncate">{tile.label}</span>
              </span>
              <span className="text-[16px] font-semibold tabular-nums text-[var(--gs-text-strong)]">
                {count}
              </span>
            </button>
          );
        })}
      </div>
    </Card>
  );
}
