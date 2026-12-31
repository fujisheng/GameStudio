import { useState } from "react";
import type {
  TaskArtifactItem,
  TaskArtifactKind,
  TaskArtifactOpenTarget,
  TaskDetailViewModel,
} from "@gamestudio/protocol";
import { StudioIcon, type StudioIconName } from "../../icons";
import { StatusDot, type StatusDotTone } from "../../ui/StatusDot";
import { TaskConsolidatedSummaryCard } from "./TaskConsolidatedSummaryCard";

export interface TaskArtifactsSectionProps {
  viewModel: TaskDetailViewModel;
  onOpenTarget: (target: TaskArtifactOpenTarget) => void;
  onOpenSummary: () => void;
  highlightedKind?: TaskArtifactKind | null;
}

function artifactIcon(kind: TaskArtifactKind): StudioIconName {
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

function statusDotTone(status: string): StatusDotTone {
  const s = status.trim().toLowerCase();
  if (s === "pass" || s === "passed" || s === "done" || s === "merged" || s === "saved" || s === "ready") {
    return "success";
  }
  if (s === "conditional_pass" || s === "needs_you" || s === "reviewing") {
    return "warning";
  }
  if (s === "fail" || s === "failed" || s === "blocked") {
    return "danger";
  }
  if (s === "running" || s === "starting" || s === "in_progress") {
    return "info";
  }
  return "neutral";
}

function shortStatusLabel(status: string): string {
  const s = status.trim().toLowerCase();
  if (s === "pass" || s === "passed") return "通过";
  if (s === "conditional_pass") return "有条件通过";
  if (s === "fail" || s === "failed") return "未通过";
  if (s === "done" || s === "merged") return "已完成";
  if (s === "saved") return "已保存";
  if (s === "ready") return "已关联";
  if (s === "running" || s === "starting") return "运行中";
  if (s === "in_progress") return "进行中";
  if (s === "reviewing") return "待审阅";
  if (s === "blocked") return "阻塞";
  return "";
}

function ArtifactRow({
  item,
  onOpenTarget,
}: {
  item: TaskArtifactItem;
  onOpenTarget: (target: TaskArtifactOpenTarget) => void;
}) {
  const statusText = shortStatusLabel(item.status);
  return (
    <button
      type="button"
      data-testid={`work-detail-artifact-${item.id}`}
      onClick={() => onOpenTarget(item.openTarget)}
      className="flex w-full items-center justify-between gap-3 rounded-[6px] border-0 bg-transparent px-2 py-2.5 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
    >
      <span className="flex min-w-0 flex-1 items-start gap-2.5">
        <StudioIcon
          name={artifactIcon(item.kind)}
          size="xs"
          className="mt-1 shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
          aria-hidden
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium leading-[18px] text-[var(--foreground,var(--gs-text-strong))]">
            {item.title}
          </span>
          {(item.subtitle || item.discipline || item.fileStats) ? (
            <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              {item.discipline ? <span>{item.discipline}</span> : null}
              {item.discipline && item.subtitle ? <span aria-hidden="true">·</span> : null}
              {item.subtitle ? <span className="min-w-0 truncate max-w-[420px]">{item.subtitle}</span> : null}
              {item.fileStats && item.fileStats.files > 0 ? (
                <span className="shrink-0 font-mono tabular-nums">
                  · {item.fileStats.files} 文件
                  {item.fileStats.additions > 0 || item.fileStats.deletions > 0
                    ? ` +${item.fileStats.additions} -${item.fileStats.deletions}`
                    : ""}
                </span>
              ) : null}
            </span>
          ) : null}
        </span>
      </span>
      <span className="inline-flex shrink-0 items-center gap-2 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
        {statusText ? (
          <span className="inline-flex items-center gap-1">
            <StatusDot tone={statusDotTone(item.status)} size={5} />
            <span>{statusText}</span>
          </span>
        ) : null}
        <StudioIcon name="chevron-right" size="xs" className="opacity-60" aria-hidden />
      </span>
    </button>
  );
}

/**
 * 动态产出物挂载区：
 * - 轻量任务：收敛为单行极简交付/会话入口（零空分组、零空占位）
 * - 复杂多产出任务：顶部引用式汇总卡 + 仅渲染真实存在的类别（美术资产直接展示缩略图网格）
 */
export function TaskArtifactsSection({
  viewModel,
  onOpenTarget,
  onOpenSummary,
  highlightedKind,
}: TaskArtifactsSectionProps) {
  const [failedThumbIds, setFailedThumbIds] = useState<ReadonlySet<string>>(() => new Set());

  if (viewModel.allArtifacts.length === 0) {
    return null;
  }

  // Lightweight task: collapse into a single restrained delivery/session row
  if (viewModel.isLightweightTask) {
    const primary = viewModel.allArtifacts[0]!;
    return (
      <section
        data-testid="work-detail-artifacts-section"
        className="gs-hairline-t pt-4"
      >
        <div
          data-testid="work-detail-lightweight-delivery"
          className="divide-y divide-[var(--border,var(--gs-hairline))]"
        >
          <button
            type="button"
            data-testid={`work-detail-artifact-${primary.id}`}
            onClick={() => onOpenTarget(primary.openTarget)}
            className="flex w-full items-center justify-between gap-3 rounded-[8px] border-0 bg-[var(--surface,var(--gs-surface-subtle))] px-3 py-2.5 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
          >
            <span className="flex min-w-0 flex-1 items-center gap-2.5">
              <StatusDot tone={statusDotTone(primary.status)} size={6} />
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                {primary.title}
              </span>
              {viewModel.dedupedChangedFilesCount > 0 ? (
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                  {viewModel.dedupedChangedFilesCount} 文件
                  {viewModel.totalAdditions > 0 || viewModel.totalDeletions > 0 ? (
                    <>
                      {" "}
                      <span className="text-[var(--success,var(--gs-success))]">
                        +{viewModel.totalAdditions}
                      </span>{" "}
                      <span className="text-[var(--destructive,var(--gs-danger))]">
                        -{viewModel.totalDeletions}
                      </span>
                    </>
                  ) : null}
                </span>
              ) : null}
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              <span>查看详情</span>
              <StudioIcon name="arrow-up-right" size="xs" aria-hidden />
            </span>
          </button>
        </div>
      </section>
    );
  }

  return (
    <section
      data-testid="work-detail-artifacts-section"
      className="gs-hairline-t space-y-4 pt-5"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-[12px] font-semibold text-[var(--muted-foreground,var(--gs-text-muted))]">
          关联文档与产出
        </h2>
        <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
          {viewModel.allArtifacts.length} 项
          {viewModel.dedupedChangedFilesCount > 0
            ? ` · ${viewModel.dedupedChangedFilesCount} 文件`
            : ""}
        </span>
      </div>

      {viewModel.consolidatedSummary?.canShowSummary ? (
        <TaskConsolidatedSummaryCard
          summary={viewModel.consolidatedSummary}
          variant="entry"
          onOpenSummary={onOpenSummary}
        />
      ) : null}

      <div className="space-y-4">
        {viewModel.artifactGroups.map((group) => {
          const isHighlighted = highlightedKind === group.kind;
          const isArt = group.kind === "art_asset";
          const imageArtItems = isArt
            ? group.items.filter((i) => Boolean(i.thumbnailUrl))
            : [];
          const nonImageArtItems = isArt
            ? group.items.filter((i) => !i.thumbnailUrl)
            : group.items;

          return (
            <div
              key={group.kind}
              data-testid={`work-detail-artifact-group-${group.kind}`}
              className={`space-y-1.5 rounded-[8px] transition-colors ${
                isHighlighted ? "bg-[var(--brand-soft,var(--gs-accent-soft))] p-2 -mx-2" : ""
              }`}
            >
              <div className="flex items-center justify-between px-1 text-[11px] font-medium text-[var(--faint-foreground,var(--gs-text-subtle))]">
                <span>{group.label}</span>
                <span className="font-mono tabular-nums">{group.count}</span>
              </div>

              {imageArtItems.length > 0 ? (
                <div
                  data-testid="work-detail-art-gallery"
                  className="gs-task-art-grid grid grid-cols-2 gap-2.5 sm:grid-cols-3 pt-1"
                >
                  {imageArtItems.map((img) => (
                    <button
                      key={img.id}
                      type="button"
                      data-testid={`work-detail-artifact-${img.id}`}
                      onClick={() => onOpenTarget(img.openTarget)}
                      className="gs-ring-hairline group flex flex-col items-stretch overflow-hidden rounded-[8px] border-0 bg-[var(--surface,var(--gs-surface-subtle))] p-0 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                    >
                      <span className="inline-flex aspect-[16/10] w-full items-center justify-center overflow-hidden bg-[var(--app-shell,var(--gs-bg))]">
                        {failedThumbIds.has(img.id) || !img.thumbnailUrl ? (
                          <StudioIcon name="image" size="md" tone="muted" aria-hidden />
                        ) : (
                          <img
                            src={img.thumbnailUrl!}
                            alt={img.title}
                            loading="lazy"
                            className="h-full w-full object-cover transition-transform duration-150 group-hover:scale-[1.03]"
                            onError={() =>
                              setFailedThumbIds((prev) => {
                                const next = new Set(prev);
                                next.add(img.id);
                                return next;
                              })
                            }
                          />
                        )}
                      </span>
                      <span className="px-2.5 py-2">
                        <span className="block truncate text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                          {img.title}
                        </span>
                        {img.subtitle ? (
                          <span className="block truncate text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                            {img.subtitle}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}

              {nonImageArtItems.length > 0 ? (
                <div className="divide-y divide-[var(--border,var(--gs-hairline))] border-y border-[var(--border,var(--gs-hairline))]">
                  {nonImageArtItems.map((item) => (
                    <ArtifactRow key={item.id} item={item} onOpenTarget={onOpenTarget} />
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
