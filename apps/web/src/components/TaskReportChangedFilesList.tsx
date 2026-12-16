import type { TaskReportDiffFileSummary } from "@gamestudio/protocol";
import { StudioIcon } from "./icons";
import {
  getDiffFileStatusMeta,
  normalizeDiffPath,
  splitDiffFilePath,
} from "../lib/report-diff-utils";

export interface TaskReportChangedFilesListProps {
  files: ReadonlyArray<TaskReportDiffFileSummary>;
  activeFilePath?: string | null;
  loading?: boolean;
  totals?: { files: number; additions: number; deletions: number } | null;
  unavailableReason?: string | null;
  compact?: boolean;
  onSelectFile: (file: TaskReportDiffFileSummary) => void;
}

export function TaskReportChangedFilesList({
  files,
  activeFilePath,
  loading = false,
  totals,
  unavailableReason,
  compact = false,
  onSelectFile,
}: TaskReportChangedFilesListProps) {
  const normalizedActive = activeFilePath
    ? normalizeDiffPath(activeFilePath)
    : null;

  return (
    <div className="flex flex-col gap-2 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span
            className={`${compact ? "text-xs font-semibold text-[var(--gs-text-strong)]" : "text-[11px] font-semibold gs-text-muted"} inline-flex items-center gap-1.5`}
          >
            {compact && <StudioIcon name="file-code" size="sm" tone="muted" />}
            <span>关键改动文件 ({files.length})</span>
          </span>
          <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px]">
            点击查看 Diff
          </span>
          {loading && <StudioIcon name="loader" size="xs" spin tone="muted" />}
        </div>

        {totals && (totals.additions > 0 || totals.deletions > 0) && (
          <div className="flex items-center gap-1.5 font-mono text-[10.5px] shrink-0">
            {totals.additions > 0 && (
              <span className="gs-diff-stat-add font-semibold">
                +{totals.additions}
              </span>
            )}
            {totals.deletions > 0 && (
              <span className="gs-diff-stat-del font-semibold">
                -{totals.deletions}
              </span>
            )}
          </div>
        )}
      </div>

      {unavailableReason && files.length > 0 && (
        <div className="rounded-lg border border-[var(--gs-hairline)] bg-[var(--gs-inspector-band-bg)] px-2.5 py-1.5 text-[10.5px] gs-text-muted leading-snug">
          {unavailableReason}（仍可点击条目查看状态说明）
        </div>
      )}

      <div className="flex flex-col gap-1.5 min-w-0">
        {files.map((file) => {
          const isActive =
            normalizedActive !== null &&
            (normalizeDiffPath(file.path) === normalizedActive ||
              (Boolean(file.oldPath) &&
                normalizeDiffPath(file.oldPath!) === normalizedActive));
          const statusMeta = getDiffFileStatusMeta(file.status);
          const newParts = splitDiffFilePath(file.path);
          const oldParts = file.oldPath
            ? splitDiffFilePath(file.oldPath)
            : null;
          const displayTitle = oldParts
            ? `${oldParts.name} → ${newParts.name}`
            : newParts.name;
          const displaySub = oldParts
            ? `${file.oldPath} → ${newParts.dir ? `${newParts.dir}/` : ""}${newParts.name}`
            : newParts.dir;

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
              className="gs-changed-file-row group cursor-pointer"
            >
              <span className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
                <span
                  title={statusMeta.label}
                  className={`${statusMeta.badgeClass} shrink-0 px-1.5 py-0 font-mono text-[10px] font-semibold`}
                >
                  {statusMeta.code}
                </span>
                <StudioIcon
                  name={
                    file.isImage
                      ? "image"
                      : file.isBinary
                        ? "file-text"
                        : "file-code"
                  }
                  size="xs"
                  tone={isActive ? "primary" : "muted"}
                  className="shrink-0"
                />
                <span className="min-w-0 flex-1 overflow-hidden">
                  <span className="block truncate font-mono text-[11.5px] font-medium text-[var(--gs-text)]">
                    {displayTitle}
                  </span>
                  {displaySub && (
                    <span className="block truncate font-mono text-[10px] gs-text-muted">
                      {displaySub}
                    </span>
                  )}
                </span>
              </span>

              <span className="flex shrink-0 items-center gap-1.5 font-mono text-[10.5px]">
                {file.isImage ? (
                  <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[9.5px]">
                    图片
                  </span>
                ) : file.isBinary ? (
                  <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[9.5px]">
                    二进制
                  </span>
                ) : file.additions > 0 || file.deletions > 0 ? (
                  <span className="inline-flex items-center gap-1">
                    {file.additions > 0 && (
                      <span className="gs-diff-stat-add font-semibold">
                        +{file.additions}
                      </span>
                    )}
                    {file.deletions > 0 && (
                      <span className="gs-diff-stat-del font-semibold">
                        -{file.deletions}
                      </span>
                    )}
                  </span>
                ) : file.status === "renamed" ? (
                  <span className="text-[10px] gs-text-muted">
                    {file.similarity !== null && file.similarity !== undefined
                      ? `${file.similarity}%`
                      : "重命名"}
                  </span>
                ) : null}

                <span
                  className={
                    isActive
                      ? "rounded border border-[var(--gs-border-strong)] bg-[var(--gs-surface-active)] px-1.5 py-0 font-sans text-[9.5px] font-semibold text-[var(--gs-text-strong)]"
                      : "rounded border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-1.5 py-0 font-sans text-[9.5px] font-medium gs-text-secondary transition group-hover:border-[var(--gs-border-strong)] group-hover:text-[var(--gs-text)]"
                  }
                >
                  {isActive ? "查看中" : "Diff"}
                </span>
                <StudioIcon
                  name="chevron-right"
                  size="xs"
                  tone={isActive ? "primary" : "muted"}
                  className="shrink-0 transition-transform group-hover:translate-x-0.5"
                />
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
