import {
  TASK_ARTIFACT_GROUP_LABELS,
  TASK_ARTIFACT_GROUP_ORDER,
  type AcceptanceGateStatus,
  type ConsolidatedAcceptanceSummary,
  type TaskArtifactKind,
  type TaskArtifactOpenTarget,
} from "@gamestudio/protocol";
import {
  dedupeRoleMetricsLine,
  formatTaskStatusLabelZh,
} from "../../../lib/task-display-formatters";
import { StudioIcon, type StudioIconName } from "../../icons";
import { StatusDot, type StatusDotTone } from "../../ui/StatusDot";

export interface TaskConsolidatedSummaryCardProps {
  summary: ConsolidatedAcceptanceSummary;
  variant: "entry" | "panel";
  onOpenSummary?: () => void;
  onOpenTarget?: (target: TaskArtifactOpenTarget) => void;
  className?: string;
}

function gateTone(status: AcceptanceGateStatus): StatusDotTone {
  switch (status) {
    case "pass":
      return "success";
    case "warn":
      return "warning";
    case "fail":
      return "danger";
    default:
      return "neutral";
  }
}

function gateLabelText(status: AcceptanceGateStatus): string {
  switch (status) {
    case "pass":
      return "通过";
    case "warn":
      return "需关注";
    case "fail":
      return "未通过";
    default:
      return "待验收";
  }
}

function gateTextClass(status: AcceptanceGateStatus): string {
  switch (status) {
    case "pass":
      return "text-[var(--success,var(--gs-success))]";
    case "warn":
      return "text-[var(--warning,var(--gs-warning))]";
    case "fail":
      return "text-[var(--destructive,var(--gs-danger))]";
    default:
      return "text-[var(--muted-foreground,var(--gs-text-muted))]";
  }
}

function refKindIcon(kind: TaskArtifactKind): StudioIconName {
  switch (kind) {
    case "gdd":
      return "lightbulb";
    case "tech_spec":
      return "cpu";
    case "art_asset":
      return "image";
    case "qa_report":
      return "shield-check";
    case "summary_report":
      return "clipboard-check";
    default:
      return "terminal";
  }
}

/**
 * 纯引用式汇总验收报告组件：
 * - entry：主画布顶部紧凑入口卡（结论 + 真实门禁灯 + 一键打开汇总面板）
 * - panel：辅助面板完整引用视图（门禁网格 + 可钻取引用卡片，零正文复制）
 */
export function TaskConsolidatedSummaryCard({
  summary,
  variant,
  onOpenSummary,
  onOpenTarget,
  className = "",
}: TaskConsolidatedSummaryCardProps) {
  if (variant === "entry") {
    return (
      <button
        type="button"
        data-testid="work-detail-summary-entry"
        onClick={onOpenSummary}
        className={`gs-task-summary-entry gs-ring-hairline flex w-full flex-col items-stretch overflow-hidden gap-2.5 rounded-[10px] bg-[var(--surface,var(--gs-surface-subtle))] p-3.5 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] ${className}`}
      >
        <div className="flex w-full items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-2">
            <StatusDot tone={gateTone(summary.verdictStatus)} size={7} />
            <span className="truncate text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              汇总验收报告
            </span>
            <span className={`shrink-0 text-[11px] font-medium ${gateTextClass(summary.verdictStatus)}`}>
              {gateLabelText(summary.verdictStatus)}
            </span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
            <span>{summary.referenceCards.length} 项引用</span>
            <StudioIcon name="arrow-up-right" size="xs" aria-hidden />
          </span>
        </div>
        <div className="text-[12px] leading-[18px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
          {summary.verdictHeadline}
        </div>
        {summary.gateLamps.length > 0 ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5 text-[11px]">
            {summary.gateLamps.map((lamp) => (
              <span key={lamp.key} className="inline-flex items-center gap-1.5">
                <StatusDot tone={gateTone(lamp.status)} size={6} />
                <span className="text-[var(--muted-foreground,var(--gs-text-muted))]">
                  {lamp.label}
                </span>
                <span className="font-mono tabular-nums text-[var(--foreground,var(--gs-text))]">
                  {lamp.evidenceSummary}
                </span>
              </span>
            ))}
          </div>
        ) : null}
      </button>
    );
  }

  return (
    <div
      data-testid="task-consolidated-summary-panel"
      className={`flex flex-col gap-5 ${className}`}
    >
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2">
            <StatusDot tone={gateTone(summary.verdictStatus)} size={8} />
            <span className="text-[15px] font-semibold leading-[22px] text-[var(--foreground,var(--gs-text-strong))]">
              汇总验收报告
            </span>
            <span className={`text-[12px] font-medium ${gateTextClass(summary.verdictStatus)}`}>
              {gateLabelText(summary.verdictStatus)}
            </span>
          </span>
          {summary.totalChangedFiles > 0 ? (
            <span className="font-mono text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
              {summary.totalChangedFiles} 文件
              {summary.additions > 0 || summary.deletions > 0 ? (
                <>
                  {" "}
                  <span className="text-[var(--success,var(--gs-success))]">+{summary.additions}</span>{" "}
                  <span className="text-[var(--destructive,var(--gs-danger))]">-{summary.deletions}</span>
                </>
              ) : null}
            </span>
          ) : null}
        </div>
        <p className="text-[13px] leading-[20px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
          {summary.verdictHeadline}。下方均为权威产出引用入口，不复制正文内容。
        </p>
      </div>

      {summary.gateLamps.length > 0 ? (
        <section
          data-testid="task-summary-gate-lamps"
          className="grid grid-cols-2 gap-2.5"
        >
          {summary.gateLamps.map((lamp) => {
            const linkedRef = lamp.targetArtifactId
              ? summary.referenceCards.find((r) => r.artifactId === lamp.targetArtifactId)
              : null;
            return (
              <button
                key={lamp.key}
                type="button"
                disabled={!linkedRef || !onOpenTarget}
                onClick={() => linkedRef && onOpenTarget?.(linkedRef.openTarget)}
                className="gs-ring-hairline flex flex-col items-stretch overflow-hidden gap-1 rounded-[8px] bg-[var(--surface,var(--gs-surface-subtle))] p-3 text-left transition-colors enabled:hover:bg-[var(--surface-hover,var(--gs-surface-hover))] disabled:cursor-default"
              >
                <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  <StatusDot tone={gateTone(lamp.status)} size={6} />
                  <span>{lamp.label}</span>
                </span>
                <span className="text-[13px] font-semibold tabular-nums text-[var(--foreground,var(--gs-text-strong))]">
                  {lamp.evidenceSummary}
                </span>
              </button>
            );
          })}
        </section>
      ) : null}

      <section data-testid="task-summary-references" className="space-y-3">
        <div className="flex items-center justify-between text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-subtle))]">
          <span>关联引用清单</span>
          <span className="font-mono tabular-nums">{summary.referenceCards.length} 项</span>
        </div>
        <div className="space-y-2.5">
          {TASK_ARTIFACT_GROUP_ORDER.filter((k) => k !== "summary_report").map((kind) => {
            const refs = summary.referenceCards.filter((r) => r.kind === kind);
            if (refs.length === 0) return null;
            return (
              <details
                key={kind}
                open
                data-testid={`task-summary-ref-group-${kind}`}
                className="gs-report-disclosure rounded-[8px] border-t border-[var(--border,var(--gs-hairline))] pt-2"
              >
                <summary className="cursor-pointer list-none flex items-center justify-between gap-2 px-1 py-1 text-[11px] font-semibold text-[var(--muted-foreground,var(--gs-text-muted))]">
                  <span className="inline-flex items-center gap-1.5">
                    <StudioIcon name={refKindIcon(kind)} size="xs" aria-hidden />
                    <span>{TASK_ARTIFACT_GROUP_LABELS[kind]}</span>
                    <span className="font-mono font-normal tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                      {refs.length}
                    </span>
                  </span>
                  <StudioIcon name="chevron-right" size="xs" className="gs-disclosure-chevron shrink-0" aria-hidden />
                </summary>
                <div className="mt-1 divide-y divide-[var(--border,var(--gs-hairline))]">
                  {refs.map((ref) => (
                    <button
                      key={ref.artifactId}
                      type="button"
                      data-testid={`task-summary-ref-${ref.artifactId}`}
                      onClick={() => onOpenTarget?.(ref.openTarget)}
                      className="flex w-full items-center justify-between gap-3 py-2 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] px-1.5 rounded-[6px]"
                    >
                      <span className="flex min-w-0 flex-1 items-start gap-2.5">
                        <StudioIcon
                          name={refKindIcon(ref.kind)}
                          size="xs"
                          className="mt-0.5 shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
                          aria-hidden
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                            {ref.title}
                          </span>
                          <span className="block truncate text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                            {dedupeRoleMetricsLine(ref.oneLineMetrics)}
                          </span>
                        </span>
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                        <span>{formatTaskStatusLabelZh(ref.statusLabel)}</span>
                        <StudioIcon name="arrow-up-right" size="xs" aria-hidden />
                      </span>
                    </button>
                  ))}
                </div>
              </details>
            );
          })}
        </div>
      </section>
    </div>
  );
}
