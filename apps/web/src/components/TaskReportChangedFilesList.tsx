import { useEffect, useId, useState } from "react";
import type { TaskReportDiffFileSummary } from "@gamestudio/protocol";
import { StudioIcon } from "./icons";
import {
  getDiffFileStatusMeta,
  normalizeDiffPath,
  splitDiffFilePath,
} from "../lib/report-diff-utils";
import { formatSmartTruncatedDir } from "../lib/task-report-presentation";
import "../styles/v3/reports-wiki-v2.css";

export interface TaskReportChangedFilesListProps {
  files: ReadonlyArray<TaskReportDiffFileSummary>;
  activeFilePath?: string | null;
  loading?: boolean;
  totals?: { files: number; additions: number; deletions: number } | null;
  unavailableReason?: string | null;
  compact?: boolean;
  defaultExpanded?: boolean;
  initialVisibleCount?: number;
  resetKey?: string | null;
  onSelectFile: (file: TaskReportDiffFileSummary) => void;
}

function getStatusCodeColorClass(status: TaskReportDiffFileSummary["status"]): string {
  switch (status) {
    case "added":
      return "gs-diff-code-add";
    case "deleted":
      return "gs-diff-code-del";
    case "renamed":
    case "copied":
      return "gs-diff-code-ren";
    case "modified":
    case "type_changed":
      return "gs-diff-code-mod";
    default:
      return "gs-diff-code-muted";
  }
}

export function TaskReportChangedFilesList({
  files,
  activeFilePath,
  loading = false,
  totals,
  unavailableReason,
  compact = false,
  defaultExpanded = true,
  initialVisibleCount = 5,
  resetKey,
  onSelectFile,
}: TaskReportChangedFilesListProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [showAll, setShowAll] = useState(false);
  const panelId = useId();

  useEffect(() => {
    setExpanded(defaultExpanded);
    setShowAll(false);
  }, [resetKey, defaultExpanded]);

  const normalizedActive = activeFilePath
    ? normalizeDiffPath(activeFilePath)
    : null;

  const effectiveLimit = Math.max(1, initialVisibleCount);
  const hiddenCount = Math.max(0, files.length - effectiveLimit);
  const visibleFiles = showAll ? files : files.slice(0, effectiveLimit);

  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <button
        type="button"
        data-testid="report-changed-files-toggle"
        aria-expanded={expanded}
        aria-controls={panelId}
        data-open={expanded ? "true" : "false"}
        title={expanded ? "折叠改动文件列表" : "展开查看改动文件列表"}
        onClick={() => setExpanded((prev) => !prev)}
        className="gs-changed-files-toggle gs-v2-changed-files-toggle h-[28px]"
      >
        <span className="inline-flex items-center gap-1.5 min-w-0">
          <StudioIcon
            name="file-diff"
            size="xs"
            tone="muted"
            className="shrink-0"
          />
          <span
            className={`${
              compact
                ? "text-[12px] font-semibold"
                : "text-[13px] font-semibold"
            } text-[var(--foreground,var(--gs-text-strong))] inline-flex items-center gap-1.5`}
          >
            <span>改动文件 ({files.length})</span>
          </span>
          {loading && <StudioIcon name="loader" size="xs" spin tone="muted" />}
        </span>

        <span className="inline-flex items-center gap-2 shrink-0">
          {totals && (totals.additions > 0 || totals.deletions > 0) && (
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums shrink-0">
              {totals.additions > 0 && (
                <span className="gs-diff-code-add font-medium">
                  +{totals.additions}
                </span>
              )}
              {totals.deletions > 0 && (
                <span className="gs-diff-code-del font-medium">
                  -{totals.deletions}
                </span>
              )}
            </span>
          )}
          <StudioIcon
            name="chevron-right"
            size="xs"
            tone="muted"
            className="gs-chevron shrink-0"
            data-open={expanded ? "true" : "false"}
          />
        </span>
      </button>

      {expanded && (
        <div
          id={panelId}
          data-testid="report-changed-files-panel"
          className="flex flex-col gap-0.5 min-w-0"
        >
          {unavailableReason && files.length > 0 && (
            <div className="border-t border-[var(--border,var(--gs-hairline))] pt-1.5 my-1 text-[11px] gs-text-muted leading-snug">
              {unavailableReason}
            </div>
          )}

          <div className="flex flex-col gap-0.5 min-w-0">
            {visibleFiles.map((file) => {
              const isActive =
                normalizedActive !== null &&
                (normalizeDiffPath(file.path) === normalizedActive ||
                  (Boolean(file.oldPath) &&
                    normalizeDiffPath(file.oldPath!) === normalizedActive));
              const statusMeta = getDiffFileStatusMeta(file.status);
              const statusColorClass = getStatusCodeColorClass(file.status);
              const newParts = splitDiffFilePath(file.path);
              const oldParts = file.oldPath
                ? splitDiffFilePath(file.oldPath)
                : null;
              const fileName = oldParts
                ? `${oldParts.name} → ${newParts.name}`
                : newParts.name;
              const shortDir = formatSmartTruncatedDir(newParts.dir);

              return (
                <button
                  key={`${file.oldPath ?? ""}=>${file.path}`}
                  type="button"
                  data-testid="report-changed-file-item"
                  data-file-path={file.path}
                  data-active={isActive ? "true" : "false"}
                  title={
                    file.oldPath
                      ? `${file.oldPath} → ${file.path}（点击查看 Diff）`
                      : `${file.path}（点击查看 Diff）`
                  }
                  onClick={() => onSelectFile(file)}
                  className="gs-changed-file-row gs-v2-changed-file-row group cursor-pointer border-0 bg-transparent"
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
                    <span
                      title={statusMeta.label}
                      className={`${statusColorClass} w-3.5 shrink-0 text-center font-mono text-[11px] font-semibold`}
                    >
                      {statusMeta.code}
                    </span>
                    <span className="min-w-0 flex-1 flex items-baseline overflow-hidden font-mono text-[12px]">
                      {shortDir && !compact && (
                        <>
                          <span className="min-w-0 truncate text-[var(--faint-foreground,var(--gs-text-muted))]">
                            {shortDir}
                          </span>
                          <span className="shrink-0 text-[var(--faint-foreground,var(--gs-text-muted))]">
                            /
                          </span>
                        </>
                      )}
                      <span className="shrink-0 max-w-full truncate font-medium text-[var(--foreground,var(--gs-text))]">
                        {fileName}
                      </span>
                    </span>
                  </span>

                  <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums">
                    {file.isImage ? (
                      <span className="font-sans text-[11px] text-[var(--faint-foreground,var(--gs-text-muted))]">
                        图片
                      </span>
                    ) : file.isBinary ? (
                      <span className="font-sans text-[11px] text-[var(--faint-foreground,var(--gs-text-muted))]">
                        二进制
                      </span>
                    ) : file.additions > 0 || file.deletions > 0 ? (
                      <span className="inline-flex items-center gap-1.5">
                        {file.additions > 0 && (
                          <span className="gs-diff-code-add font-medium">
                            +{file.additions}
                          </span>
                        )}
                        {file.deletions > 0 && (
                          <span className="gs-diff-code-del font-medium">
                            -{file.deletions}
                          </span>
                        )}
                      </span>
                    ) : file.status === "renamed" ? (
                      <span className="font-sans text-[11px] text-[var(--faint-foreground,var(--gs-text-muted))]">
                        {file.similarity !== null && file.similarity !== undefined
                          ? `${file.similarity}%`
                          : "重命名"}
                      </span>
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>

          {hiddenCount > 0 && (
            <button
              type="button"
              data-testid="report-changed-files-expand-rest"
              aria-expanded={showAll}
              onClick={() => setShowAll((prev) => !prev)}
              className="mt-0.5 inline-flex h-[28px] w-fit items-center gap-1 rounded-[6px] border-0 bg-transparent px-2 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))] transition cursor-pointer"
            >
              <span>
                {showAll
                  ? `仅显示前 ${effectiveLimit} 个文件`
                  : `展开其余 ${hiddenCount} 个文件`}
              </span>
              <StudioIcon
                name="chevron-down"
                size="xs"
                className={`shrink-0 transition-transform duration-150 ${showAll ? "rotate-180" : ""}`}
              />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
