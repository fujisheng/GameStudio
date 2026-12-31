import { useState } from "react";
import type {
  TaskArtifactItem,
  TaskArtifactOpenTarget,
  TaskProcessRecord,
} from "@gamestudio/protocol";
import { StudioIcon, type StudioIconName } from "../../icons";

export interface TaskProcessRecordsSectionProps {
  processRecords: ReadonlyArray<TaskProcessRecord>;
  processThumbnails?: ReadonlyArray<TaskArtifactItem>;
  onOpenTarget: (target: TaskArtifactOpenTarget) => void;
  onOpenSummary: () => void;
}

function recordIcon(kind: TaskProcessRecord["kind"]): StudioIconName {
  switch (kind) {
    case "summary":
      return "clipboard-check";
    case "explore_plan":
      return "message";
    case "task_report":
      return "file-text";
    case "ticket":
      return "terminal";
    case "external_url":
      return "external-link";
    default:
      return "file-text";
  }
}

/**
 * 过程与执行记录区：严格只展示仅留在任务内的过程资产（汇总验收、讨论方案、交付报告、执行记录、外部链接），
 * 不进入文档域，零机械耗时/完整度噪音。
 */
export function TaskProcessRecordsSection({
  processRecords,
  processThumbnails = [],
  onOpenTarget,
  onOpenSummary,
}: TaskProcessRecordsSectionProps) {
  const [failedThumbIds, setFailedThumbIds] = useState<ReadonlySet<string>>(() => new Set());

  if (processRecords.length === 0 && processThumbnails.length === 0) {
    return null;
  }

  return (
    <section
      data-testid="work-detail-process-records-section"
      className="gs-hairline-t space-y-2 pt-5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="m-0 text-[12px] font-semibold text-[var(--muted-foreground,var(--gs-text-muted))]">
            过程与执行记录
          </h2>
          <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
            {processRecords.length}
          </span>
        </div>
      </div>

      <div className="flex flex-col gap-0.5">
        {processRecords.map((rec) => {
          const testId =
            rec.kind === "summary"
              ? "work-detail-summary-entry"
              : `work-detail-process-record-${rec.id}`;
          return (
            <button
              key={rec.id}
              type="button"
              data-testid={testId}
              onClick={() =>
                rec.kind === "summary"
                  ? onOpenSummary()
                  : onOpenTarget(rec.openTarget)
              }
              className="flex min-h-[36px] w-full items-center gap-2.5 rounded-[6px] border-0 bg-transparent px-2 py-1.5 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            >
              <span className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[5px] bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-muted))]">
                <StudioIcon name={recordIcon(rec.kind)} size="xs" aria-hidden />
              </span>
              <span className="w-[60px] shrink-0 text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                {rec.kindLabel}
              </span>
              <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--foreground,var(--gs-text))]">
                {rec.title}
              </span>
              {rec.fileStats && rec.fileStats.files > 0 ? (
                <span className="hidden shrink-0 font-mono text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))] sm:inline">
                  {rec.fileStats.files} 文件
                  {rec.fileStats.additions > 0 || rec.fileStats.deletions > 0
                    ? ` +${rec.fileStats.additions} -${rec.fileStats.deletions}`
                    : ""}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      {processThumbnails.length > 0 ? (
        <div
          data-testid="work-detail-process-thumbnails"
          className="flex flex-wrap items-center gap-2 pt-1"
        >
          {processThumbnails.map((img) => {
            const failed = failedThumbIds.has(img.id) || !img.thumbnailUrl;
            if (failed) return null;
            return (
              <button
                key={img.id}
                type="button"
                title={img.title}
                data-testid={`work-detail-process-thumb-${img.id}`}
                onClick={() => onOpenTarget(img.openTarget)}
                className="gs-ring-hairline group relative h-[48px] w-[78px] shrink-0 overflow-hidden rounded-[6px] border-0 bg-[var(--app-shell,var(--gs-bg))] p-0 transition-opacity hover:opacity-90"
              >
                <img
                  src={img.thumbnailUrl!}
                  alt={img.title}
                  loading="lazy"
                  className="h-full w-full object-cover"
                  onError={() =>
                    setFailedThumbIds((prev) => {
                      const next = new Set(prev);
                      next.add(img.id);
                      return next;
                    })
                  }
                />
              </button>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
