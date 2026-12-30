import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  TASK_REPORT_DIFF_DEFAULT_PAGE_LINES,
  type TaskReportDiffFileSummary,
  type TaskReportDiffHunk,
  type TaskReportFileDiffResponse,
} from "@gamestudio/protocol";
import { StudioIcon } from "./icons";
import { StudioSelect } from "./ui/StudioSelect";
import { api } from "../lib/api";
import { resolveMediaUrl } from "../lib/runtime";
import {
  findMatchingDiffFile,
  formatDiffByteSize,
  getDiffFileStatusMeta,
  mergeDiffHunkPages,
  normalizeDiffPath,
  splitDiffFilePath,
} from "../lib/report-diff-utils";
import { preserveIfUnchanged } from "../lib/stable-refresh";
import "../styles/v3/reports-wiki-v2.css";

export interface TaskReportFileDiffPanelProps {
  projectId: string;
  taskId: string;
  filePath: string;
  files: ReadonlyArray<TaskReportDiffFileSummary>;
  refreshNonce?: number;
  compactDock?: boolean;
  wrapLinesOverride?: boolean;
  onWrapLinesChange?: (next: boolean) => void;
  onSelectFile: (file: TaskReportDiffFileSummary) => void;
  onBackToReport: () => void;
}

function getStatusTextClass(status: TaskReportFileDiffResponse["status"] | string): string {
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

export function TaskReportFileDiffPanel({
  projectId,
  taskId,
  filePath,
  files,
  refreshNonce = 0,
  compactDock = false,
  wrapLinesOverride,
  onWrapLinesChange,
  onSelectFile,
  onBackToReport,
}: TaskReportFileDiffPanelProps) {
  const [diffData, setDiffData] = useState<TaskReportFileDiffResponse | null>(
    null,
  );
  const [hunks, setHunks] = useState<TaskReportDiffHunk[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wrapLinesState, setWrapLinesState] = useState(() => {
    if (typeof window === "undefined") return false;
    return window.innerWidth < 768;
  });
  const wrapLines = wrapLinesOverride ?? wrapLinesState;
  const setWrapLines = (updater: boolean | ((v: boolean) => boolean)) => {
    const next = typeof updater === "function" ? updater(wrapLines) : updater;
    setWrapLinesState(next);
    onWrapLinesChange?.(next);
  };
  const [copiedPath, setCopiedPath] = useState(false);
  const [imgNewError, setImgNewError] = useState(false);
  const [imgOldError, setImgOldError] = useState(false);
  const [retryTick, setRetryTick] = useState(0);

  const requestSeqRef = useRef(0);
  const loadedFileTargetRef = useRef<string | null>(null);
  const diffDataRef = useRef<TaskReportFileDiffResponse | null>(null);
  diffDataRef.current = diffData;
  const filesRef = useRef(files);
  filesRef.current = files;

  const matchedFile = useMemo(
    () => findMatchingDiffFile(files, filePath),
    [files, filePath],
  );
  const matchedOldPath = matchedFile?.oldPath ?? undefined;

  const currentFileIndex = useMemo(() => {
    const normTarget = normalizeDiffPath(filePath);
    return files.findIndex(
      (f) =>
        normalizeDiffPath(f.path) === normTarget ||
        (Boolean(f.oldPath) && normalizeDiffPath(f.oldPath!) === normTarget),
    );
  }, [files, filePath]);

  const switcherOptions = useMemo(() => {
    if (files.length === 0) {
      const parts = splitDiffFilePath(filePath);
      return [{ value: filePath, label: parts.name, hint: parts.dir || undefined }];
    }
    return files.map((f) => {
      const parts = splitDiffFilePath(f.path);
      const statusMeta = getDiffFileStatusMeta(f.status);
      const statHint = f.isImage
        ? "图片"
        : f.isBinary
          ? "二进制"
          : f.additions > 0 || f.deletions > 0
            ? `+${f.additions} -${f.deletions}`
            : statusMeta.label;
      return {
        value: f.path,
        label:
          f.status === "unavailable"
            ? `– ${parts.name}`
            : `[${statusMeta.code}] ${parts.name}`,
        hint: parts.dir ? `${parts.dir} · ${statHint}` : statHint,
      };
    });
  }, [files, filePath]);

  useEffect(() => {
    const seq = ++requestSeqRef.current;
    let cancelled = false;
    const fileTargetKey = `${projectId}::${taskId}::${normalizeDiffPath(filePath)}`;
    const isSameFileTarget = loadedFileTargetRef.current === fileTargetKey;
    const hasExistingDiff = isSameFileTarget && diffDataRef.current !== null;

    if (!isSameFileTarget) {
      loadedFileTargetRef.current = fileTargetKey;
      setDiffData(null);
      setHunks([]);
      setError(null);
      setLoading(true);
      setLoadingMore(false);
      setImgNewError(false);
      setImgOldError(false);
      setCopiedPath(false);
    } else if (!hasExistingDiff) {
      setError(null);
      setLoading(true);
    }

    const oldPathHint =
      findMatchingDiffFile(filesRef.current, filePath)?.oldPath ?? matchedOldPath;

    void api
      .getTaskReportFileDiff(projectId, taskId, {
        path: filePath,
        oldPath: oldPathHint,
        offsetLines: 0,
        maxLines: TASK_REPORT_DIFF_DEFAULT_PAGE_LINES,
        forceLarge: false,
      })
      .then((res) => {
        if (
          cancelled ||
          seq !== requestSeqRef.current ||
          res.taskId !== taskId ||
          normalizeDiffPath(res.requestedPath) !== normalizeDiffPath(filePath)
        ) {
          return;
        }
        setError(null);
        setDiffData((prev) => preserveIfUnchanged(prev, res));
        setHunks((prev) => preserveIfUnchanged(prev, res.hunks));
      })
      .catch((err) => {
        if (cancelled || seq !== requestSeqRef.current) {
          return;
        }
        if (!hasExistingDiff) {
          setError(err instanceof Error ? err.message : "加载文件 Diff 失败");
        }
      })
      .finally(() => {
        if (!cancelled && seq === requestSeqRef.current) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [projectId, taskId, filePath, matchedOldPath, refreshNonce, retryTick]);

  const handleForceLoadLarge = useCallback(() => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setError(null);

    void api
      .getTaskReportFileDiff(projectId, taskId, {
        path: diffData?.path ?? filePath,
        oldPath: diffData?.oldPath ?? matchedOldPath,
        offsetLines: 0,
        maxLines: TASK_REPORT_DIFF_DEFAULT_PAGE_LINES,
        forceLarge: true,
      })
      .then((res) => {
        if (seq !== requestSeqRef.current) return;
        setDiffData(res);
        setHunks(res.hunks);
      })
      .catch((err) => {
        if (seq !== requestSeqRef.current) return;
        setError(err instanceof Error ? err.message : "按需加载文件 Diff 失败");
      })
      .finally(() => {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      });
  }, [projectId, taskId, diffData, filePath, matchedOldPath]);

  const handleLoadMore = useCallback(() => {
    if (!diffData || loadingMore || !diffData.hasMoreLines) return;
    const seq = requestSeqRef.current;
    setLoadingMore(true);

    const nextOffset = diffData.loadedStartLine + diffData.loadedLineCount;
    void api
      .getTaskReportFileDiff(projectId, taskId, {
        path: diffData.path,
        oldPath: diffData.oldPath ?? undefined,
        offsetLines: nextOffset,
        maxLines: TASK_REPORT_DIFF_DEFAULT_PAGE_LINES,
        forceLarge: true,
      })
      .then((res) => {
        if (seq !== requestSeqRef.current) return;
        setHunks((prev) => mergeDiffHunkPages(prev, res.hunks));
        setDiffData((prev) =>
          prev
            ? {
                ...res,
                loadedStartLine: prev.loadedStartLine,
                loadedLineCount: prev.loadedLineCount + res.loadedLineCount,
              }
            : res,
        );
      })
      .catch((err) => {
        if (seq !== requestSeqRef.current) return;
        setError(err instanceof Error ? err.message : "加载更多 Diff 行失败");
      })
      .finally(() => {
        if (seq === requestSeqRef.current) {
          setLoadingMore(false);
        }
      });
  }, [diffData, loadingMore, projectId, taskId]);

  const handleCopyPath = async () => {
    const target = diffData?.path ?? matchedFile?.path ?? filePath;
    try {
      await navigator.clipboard?.writeText(target);
      setCopiedPath(true);
      setTimeout(() => setCopiedPath(false), 1600);
    } catch {
      // ignore clipboard restriction
    }
  };

  const displayStatus = diffData?.status ?? matchedFile?.status ?? "modified";
  const statusMeta = getDiffFileStatusMeta(displayStatus);
  const displayPath = diffData?.path ?? matchedFile?.path ?? filePath;
  const displayOldPath = diffData?.oldPath ?? matchedFile?.oldPath ?? null;
  const displayAdditions = diffData?.additions ?? matchedFile?.additions ?? 0;
  const displayDeletions = diffData?.deletions ?? matchedFile?.deletions ?? 0;
  const switcherValue = matchedFile?.path ?? displayPath;

  const canPrev = files.length > 1 && currentFileIndex > 0;
  const canNext =
    files.length > 1 &&
    currentFileIndex >= 0 &&
    currentFileIndex < files.length - 1;

  const shortRefLabel = diffData?.headRef
    ? diffData.headRef.slice(0, 8)
    : diffData?.sourceKind === "worktree"
      ? "工作树"
      : null;

  const loadedLinesTotal = diffData
    ? diffData.loadedStartLine + diffData.loadedLineCount
    : 0;
  const remainingLines = diffData
    ? Math.max(0, diffData.totalLines - loadedLinesTotal)
    : 0;

  return (
    <div
      data-testid="task-report-file-diff-panel"
      data-compact-dock={compactDock ? "true" : "false"}
      className={`gs-diff-shell gs-v2-diff-shell flex-1 min-h-0 min-w-0 w-full max-w-full overflow-hidden ${
        compactDock ? "rounded-none border-0 shadow-none" : "gs-ring-hairline gs-squircle"
      }`}
    >
      {/* 顶部工具与文件切换条 */}
      <div className="gs-diff-toolbar gs-v2-diff-toolbar shrink-0 px-3 py-2 space-y-1.5 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          {!compactDock ? (
            <button
              type="button"
              data-testid="drawer-diff-back-to-report"
              onClick={onBackToReport}
              className="gs-btn-ghost inline-flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)]"
            >
              <StudioIcon name="arrow-left" size="xs" />
              <span>返回报告</span>
            </button>
          ) : null}

          <div className="min-w-0 flex-1">
            <StudioSelect
              testId="diff-file-switcher"
              ariaLabel="切换改动文件"
              size="sm"
              value={switcherValue}
              options={switcherOptions}
              onChange={(nextVal) => {
                const target = findMatchingDiffFile(files, nextVal);
                if (target) {
                  onSelectFile(target);
                }
              }}
              className="w-full"
            />
          </div>

          {(displayAdditions > 0 || displayDeletions > 0) && compactDock && (
            <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] tabular-nums">
              <span className="gs-diff-stat-add font-semibold">+{displayAdditions}</span>
              <span className="gs-diff-stat-del font-semibold">-{displayDeletions}</span>
            </span>
          )}

          {compactDock && diffData?.state === "ok" && hunks.length > 0 && (
            <button
              type="button"
              data-testid="diff-toggle-wrap"
              aria-pressed={wrapLines}
              title={wrapLines ? "取消自动换行" : "自动换行"}
              onClick={() => setWrapLines((v) => !v)}
              className={`inline-flex h-[24px] shrink-0 items-center rounded-[5px] border-0 px-2 font-sans text-[11px] font-medium transition-colors ${
                wrapLines
                  ? "bg-[var(--surface-selected,var(--gs-accent-soft))] text-[var(--foreground,var(--gs-text-strong))]"
                  : "bg-transparent gs-text-muted hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
              }`}
            >
              换行
            </button>
          )}

          {files.length > 1 && (
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                data-testid="diff-prev-file"
                aria-label="上一个改动文件"
                title="上一个改动文件"
                disabled={!canPrev}
                onClick={() => {
                  if (canPrev) onSelectFile(files[currentFileIndex - 1]!);
                }}
                className="gs-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-md disabled:opacity-40"
              >
                <StudioIcon name="chevron-left" size="xs" />
              </button>
              <span className="font-mono text-[11px] gs-text-muted tabular-nums px-0.5">
                {currentFileIndex >= 0 ? currentFileIndex + 1 : 1}/{files.length}
              </span>
              <button
                type="button"
                data-testid="diff-next-file"
                aria-label="下一个改动文件"
                title="下一个改动文件"
                disabled={!canNext}
                onClick={() => {
                  if (canNext) onSelectFile(files[currentFileIndex + 1]!);
                }}
                className="gs-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-md disabled:opacity-40"
              >
                <StudioIcon name="chevron-right" size="xs" />
              </button>
            </div>
          )}
        </div>

        {/* 文件路径、状态徽章与变更统计 */}
        {!compactDock && (
        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <span
              className={`${getStatusTextClass(displayStatus)} shrink-0 font-mono text-[11px] font-semibold`}
            >
              [{statusMeta.code}]
            </span>
            <span
              title={
                displayOldPath
                  ? `${displayOldPath} → ${displayPath}`
                  : displayPath
              }
              className="min-w-0 flex-1 truncate font-mono text-[11px] font-medium text-[var(--gs-text)]"
            >
              {displayOldPath
                ? `${displayOldPath} → ${displayPath}`
                : displayPath}
            </span>
            <button
              type="button"
              data-testid="diff-copy-path"
              aria-label="复制文件路径"
              title="复制文件路径"
              onClick={() => void handleCopyPath()}
              className="gs-icon-btn inline-flex h-6 w-6 shrink-0 items-center justify-center rounded gs-text-muted hover:text-[var(--gs-text)]"
            >
              <StudioIcon name={copiedPath ? "check" : "copy"} size="xs" />
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 font-mono text-[11px]">
            {(displayAdditions > 0 || displayDeletions > 0) && (
              <span className="inline-flex items-center gap-1 tabular-nums">
                <span className="gs-diff-stat-add font-semibold">
                  +{displayAdditions}
                </span>
                <span className="gs-diff-stat-del font-semibold">
                  -{displayDeletions}
                </span>
              </span>
            )}
            {shortRefLabel && (
              <span className="font-mono text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                {shortRefLabel}
              </span>
            )}
            {diffData?.state === "ok" && hunks.length > 0 && (
              <button
                type="button"
                data-testid="diff-toggle-wrap"
                aria-pressed={wrapLines}
                onClick={() => setWrapLines((v) => !v)}
                className={`inline-flex h-[24px] items-center rounded-[5px] border-0 px-2 font-sans text-[11px] font-medium transition-colors ${
                  wrapLines
                    ? "bg-[var(--surface-selected,var(--gs-accent-soft))] text-[var(--foreground,var(--gs-text-strong))]"
                    : "bg-transparent gs-text-muted hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
                }`}
              >
                换行
              </button>
            )}
          </div>
        </div>
        )}
      </div>

      {/* 主体 Diff 内容与边界状态容器 */}
      <div className="gs-v2-diff-body flex-1 min-h-0 min-w-0 w-full max-w-full flex flex-col overflow-hidden">
        {loading ? (
          <div
            data-testid="diff-state-loading"
            className="flex-1 flex flex-col items-center justify-center gap-2 p-6 text-xs gs-text-muted"
          >
            <StudioIcon name="loader" size="md" spin />
            <span>正在加载文件 Diff…</span>
          </div>
        ) : error ? (
          <div
            data-testid="diff-state-error"
            className="p-4 space-y-3 overflow-y-auto gs-scroll-chain-y"
          >
            <div className="gs-callout gs-callout-danger rounded-xl p-3.5 space-y-2 text-[12px]">
              <div className="flex items-center gap-1.5 font-semibold">
                <StudioIcon name="alert-triangle" size="sm" tone="danger" />
                <span>读取文件 Diff 失败</span>
              </div>
              <p className="leading-relaxed break-words [overflow-wrap:anywhere]">
                {error}
              </p>
              <button
                type="button"
                data-testid="diff-retry-btn"
                onClick={() => setRetryTick((n) => n + 1)}
                className="gs-btn-ghost inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border-0 px-2.5 text-[11px] font-medium hover:bg-[var(--surface-hover,var(--gs-surface-hover))] disabled:opacity-50"
              >
                <StudioIcon name="refresh" size="xs" />
                <span>重试</span>
              </button>
            </div>
          </div>
        ) : !diffData ? (
          <div
            data-testid="diff-state-unavailable"
            className="p-4 text-xs gs-text-muted"
          >
            暂未获取到文件 Diff 信息。
          </div>
        ) : diffData.state === "too_large" ? (
          <div
            data-testid="diff-state-too-large"
            className="p-4 overflow-y-auto gs-scroll-chain-y"
          >
            <div className="gs-callout gs-callout-warning rounded-xl p-4 space-y-3 text-xs">
              <div className="flex items-center gap-2 font-semibold text-[var(--gs-text)]">
                <StudioIcon name="alert-triangle" size="sm" tone="warning" />
                <span>文件 Diff 过大，已启用按需加载保护</span>
              </div>
              <p className="leading-relaxed text-[var(--gs-text-secondary)]">
                {diffData.message ??
                  "当前文件变更行数或体积较大，默认暂不自动全量展开以保证交互流畅。"}
              </p>
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] gs-text-muted">
                {diffData.totalLines > 0 && (
                  <span>总行数 {diffData.totalLines} 行</span>
                )}
                {diffData.rawByteLength > 0 && (
                  <span>体积 {formatDiffByteSize(diffData.rawByteLength)}</span>
                )}
                {(diffData.additions > 0 || diffData.deletions > 0) && (
                  <span>
                    +{diffData.additions} / -{diffData.deletions}
                  </span>
                )}
              </div>
              <div>
                <button
                  type="button"
                  data-testid="diff-force-load-btn"
                  onClick={handleForceLoadLarge}
                  className="gs-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-semibold"
                >
                  <StudioIcon name="file-code" size="xs" />
                  <span>
                    按需加载前 {TASK_REPORT_DIFF_DEFAULT_PAGE_LINES} 行
                  </span>
                </button>
              </div>
            </div>
          </div>
        ) : diffData.state === "binary" ? (
          <div
            data-testid="diff-state-binary"
            className="p-4 space-y-3 overflow-y-auto gs-scroll-chain-y"
          >
            <div className="space-y-2.5 text-xs">
              <div className="flex items-center gap-2 font-semibold text-[var(--gs-text-strong)]">
                <StudioIcon
                  name={diffData.isImage ? "image" : "file-text"}
                  size="sm"
                  tone="muted"
                />
                <span>
                  {diffData.isImage ? "图片资产变更" : "二进制文件变更"}
                </span>
              </div>
              <p className="text-[12px] gs-text-secondary leading-relaxed">
                {diffData.message ??
                  (diffData.isImage
                    ? "不支持逐行文本对比，可下方查看图片预览。"
                    : "二进制文件不支持逐行 Diff。")}
              </p>
              <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                {diffData.oldSizeBytes !== null &&
                  diffData.oldSizeBytes !== undefined && (
                    <span>
                      旧体积 {formatDiffByteSize(diffData.oldSizeBytes)}
                    </span>
                  )}
                {diffData.newSizeBytes !== null &&
                  diffData.newSizeBytes !== undefined && (
                    <span>
                      新体积 {formatDiffByteSize(diffData.newSizeBytes)}
                    </span>
                  )}
                {diffData.mimeType && (
                  <span>
                    {diffData.mimeType}
                  </span>
                )}
              </div>
            </div>

            {diffData.isImage &&
              (diffData.imagePreviewUrl || diffData.oldImagePreviewUrl) && (
                <div className="grid gap-3">
                  {diffData.oldImagePreviewUrl && (
                    <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2.5 space-y-1.5">
                      <div className="text-[11px] font-medium gs-text-muted">
                        变更前版本
                      </div>
                      {!imgOldError ? (
                        <div className="gs-diff-image-stage flex justify-center rounded-lg border border-[var(--gs-hairline)] p-2">
                          <img
                            src={resolveMediaUrl(diffData.oldImagePreviewUrl)}
                            alt={`${splitDiffFilePath(displayPath).name} (变更前)`}
                            onError={() => setImgOldError(true)}
                            className="max-h-56 max-w-full rounded border border-[var(--gs-hairline)] object-contain"
                          />
                        </div>
                      ) : (
                        <div className="rounded-lg border border-dashed border-[var(--gs-border)] p-3 text-center text-[11px] gs-text-muted">
                          旧版本图片预览加载失败
                        </div>
                      )}
                    </div>
                  )}

                  {diffData.imagePreviewUrl && (
                    <div className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2.5 space-y-1.5">
                      <div className="text-[11px] font-medium gs-text-muted">
                        {diffData.oldImagePreviewUrl ? "变更后版本" : "新增图片预览"}
                      </div>
                      {!imgNewError ? (
                        <div className="gs-diff-image-stage flex justify-center rounded-lg border border-[var(--gs-hairline)] p-2">
                          <img
                            src={resolveMediaUrl(diffData.imagePreviewUrl)}
                            alt={splitDiffFilePath(displayPath).name}
                            onError={() => setImgNewError(true)}
                            className="max-h-64 max-w-full rounded border border-[var(--gs-hairline)] object-contain"
                          />
                        </div>
                      ) : (
                        <div className="rounded-lg border border-dashed border-[var(--gs-border)] p-3 text-center text-[11px] gs-text-muted">
                          图片预览加载失败，请检查文件是否损坏或已被清理。
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
          </div>
        ) : diffData.state === "permission_denied" ? (
          <div
            data-testid="diff-state-permission-denied"
            className="p-4 overflow-y-auto gs-scroll-chain-y"
          >
            <div className="gs-callout gs-callout-danger rounded-xl p-4 space-y-1.5 text-[12px]">
              <div className="flex items-center gap-1.5 font-semibold">
                <StudioIcon name="lock" size="sm" tone="danger" />
                <span>无权访问或路径受限</span>
              </div>
              <p className="leading-relaxed text-[var(--gs-text)]">
                {diffData.message ??
                  "当前进程无权读取该文件，或路径超出仓库边界。"}
              </p>
            </div>
          </div>
        ) : diffData.state === "unavailable" ? (
          <div
            data-testid="diff-state-unavailable"
            className="p-4 overflow-y-auto gs-scroll-chain-y"
          >
            <div className="space-y-1.5 text-[12px]">
              <div className="flex items-center gap-1.5 font-semibold text-[var(--gs-text-strong)]">
                <StudioIcon name="info" size="sm" tone="muted" />
                <span>暂无可用 Git Diff</span>
              </div>
              <p className="leading-relaxed gs-text-secondary">
                {diffData.message ??
                  "缺少关联提交、分支或工作树，无法生成逐行对比。"}
              </p>
            </div>
          </div>
        ) : diffData.state === "error" ? (
          <div
            data-testid="diff-state-error"
            className="p-4 space-y-3 overflow-y-auto gs-scroll-chain-y"
          >
            <div className="gs-callout gs-callout-danger rounded-xl p-3.5 space-y-2 text-[12px]">
              <div className="flex items-center gap-1.5 font-semibold">
                <StudioIcon name="alert-triangle" size="sm" tone="danger" />
                <span>读取文件 Diff 失败</span>
              </div>
              <p className="leading-relaxed text-[var(--gs-text)] break-words [overflow-wrap:anywhere]">
                {diffData.message ?? "读取文件 Diff 异常，请重试。"}
              </p>
              <button
                type="button"
                data-testid="diff-retry-btn"
                onClick={() => setRetryTick((n) => n + 1)}
                className="gs-btn-ghost inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border-0 px-2.5 text-[11px] font-medium hover:bg-[var(--surface-hover,var(--gs-surface-hover))] disabled:opacity-50"
              >
                <StudioIcon name="refresh" size="xs" />
                <span>重试</span>
              </button>
            </div>
          </div>
        ) : diffData.state === "unchanged" || hunks.length === 0 ? (
          <div
            data-testid="diff-state-unchanged"
            className="p-4 overflow-y-auto gs-scroll-chain-y"
          >
            <div className="space-y-1.5 text-[12px]">
              <div className="flex items-center gap-1.5 font-semibold text-[var(--gs-text-strong)]">
                <StudioIcon
                  name={diffData.status === "renamed" ? "git-branch" : "info"}
                  size="sm"
                  tone="muted"
                />
                <span>
                  {diffData.status === "renamed"
                    ? "文件重命名（内容一致）"
                    : diffData.state === "unchanged"
                      ? "当前区间内无文本改动"
                      : "暂无可展示的代码行变更"}
                </span>
              </div>
              {diffData.oldPath && (
                <div className="font-mono text-[11px] text-[var(--gs-text-secondary)] break-all">
                  {diffData.oldPath} → {diffData.path}
                </div>
              )}
              <p className="leading-relaxed gs-text-secondary">
                {diffData.message ?? "该文件在当前提交区间内没有可展示的文本行变更。"}
              </p>
            </div>
          </div>
        ) : (
          <>
            <div
              data-testid="diff-code-scroll"
              className="gs-diff-code-scroll gs-v2-diff-code-scroll gs-scroll-chain-both flex-1 min-h-0 min-w-0 w-full max-w-full"
            >
              {diffData.truncatedBySize && (
                <div className="gs-callout gs-callout-warning m-2.5 rounded-lg px-3 py-1.5 text-[11px]">
                  Diff 原文超过单文件体积上限，已按安全上限截断展示。
                </div>
              )}

              <table
                className="gs-diff-table"
                data-wrap={wrapLines ? "true" : "false"}
              >
                <colgroup>
                  <col className="gs-v2-diff-col-gutter" />
                  <col className="gs-v2-diff-col-gutter" />
                  <col className="gs-v2-diff-col-sign" />
                  <col className="gs-v2-diff-col-code" />
                </colgroup>
                <tbody>
                  {hunks.map((hunk, hunkIdx) => (
                    <FragmentHunk
                      key={`${hunkIdx}-${hunk.header}`}
                      hunk={hunk}
                      hunkIdx={hunkIdx}
                    />
                  ))}
                </tbody>
              </table>
            </div>

            {diffData.hasMoreLines && (
              <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--gs-hairline)] bg-[var(--gs-inspector-band-bg)] px-3 py-2 text-[11px]">
                <span className="gs-text-muted tabular-nums">
                  已加载 {loadedLinesTotal} / {diffData.totalLines} 行
                </span>
                <button
                  type="button"
                  data-testid="diff-load-more-btn"
                  disabled={loadingMore}
                  onClick={handleLoadMore}
                  className="gs-btn-ghost inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border-0 px-2.5 text-[11px] font-medium hover:bg-[var(--surface-hover,var(--gs-surface-hover))] disabled:opacity-50"
                >
                  {loadingMore && <StudioIcon name="loader" size="xs" spin />}
                  <span>
                    {loadingMore
                      ? "加载中…"
                      : `加载更多（剩余 ${remainingLines} 行）`}
                  </span>
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function FragmentHunk({
  hunk,
  hunkIdx,
}: {
  hunk: TaskReportDiffHunk;
  hunkIdx: number;
}) {
  return (
    <>
      <tr className="gs-diff-hunk-row">
        <td colSpan={4} className="gs-diff-hunk-cell">
          {hunk.header}
        </td>
      </tr>
      {hunk.lines.map((line, lineIdx) => {
        const rowClass =
          line.type === "add"
            ? "gs-diff-line gs-diff-line-add"
            : line.type === "delete"
              ? "gs-diff-line gs-diff-line-delete"
              : line.type === "meta"
                ? "gs-diff-line gs-diff-line-meta"
                : "gs-diff-line";
        const sign =
          line.type === "add"
            ? "+"
            : line.type === "delete"
              ? "-"
              : line.type === "meta"
                ? "\\"
                : " ";

        return (
          <tr key={`${hunkIdx}-${lineIdx}`} className={rowClass}>
            <td className="gs-diff-gutter">
              {line.oldLine !== null ? line.oldLine : ""}
            </td>
            <td className="gs-diff-gutter">
              {line.newLine !== null ? line.newLine : ""}
            </td>
            <td className="gs-diff-sign">{sign}</td>
            <td className="gs-diff-code">{line.content || " "}</td>
          </tr>
        );
      })}
    </>
  );
}
