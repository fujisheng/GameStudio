import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { StudioIcon } from "./icons";
import { useBackOverlay } from "../lib/back-overlay-registry";
import {
  ApiError,
  api,
  type BrowseWorkspaceDirsResponse,
  type WorkspaceDirEntry,
} from "../lib/api";
import { ENGINE_TYPE_LABELS } from "../lib/format";

export interface WorkspaceDirectoryPickerProps {
  open: boolean;
  mode: "select_existing" | "select_parent";
  title?: string;
  initialPath?: string;
  projectFolderSlugPreview?: string;
  onSelect: (dirPath: string) => void;
  onClose: () => void;
}

export function WorkspaceDirectoryPicker({
  open,
  mode,
  title,
  initialPath,
  projectFolderSlugPreview,
  onSelect,
  onClose,
}: WorkspaceDirectoryPickerProps) {
  const [data, setData] = useState<BrowseWorkspaceDirsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pathInput, setPathInput] = useState("");
  const [filterText, setFilterText] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [selectedEntryPath, setSelectedEntryPath] = useState<string | null>(
    null,
  );
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [submittingFolder, setSubmittingFolder] = useState(false);

  const loadDirectory = useCallback(
    async (targetPath?: string, nextShowHidden = showHidden) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await api.browseWorkspaceDirectories({
          path: targetPath?.trim() || undefined,
          showHidden: nextShowHidden,
        });
        setData(res);
        setPathInput(res.currentPath);
        setSelectedEntryPath(null);
      } catch (err) {
        if (targetPath?.trim()) {
          // 若记忆的初始路径已失效，自动回退到服务端默认起始目录
          try {
            const fallback = await api.browseWorkspaceDirectories({
              showHidden: nextShowHidden,
            });
            setData(fallback);
            setPathInput(fallback.currentPath);
            setSelectedEntryPath(null);
            setErrorMsg(
              err instanceof ApiError
                ? `${err.message}，已回到默认目录`
                : "原路径不可访问，已回到默认目录",
            );
            return;
          } catch {
            // fall through to primary error
          }
        }
        setErrorMsg(
          err instanceof ApiError ? err.message : "读取目录列表失败",
        );
      } finally {
        setLoading(false);
      }
    },
    [showHidden],
  );

  useEffect(() => {
    if (!open) return;
    setFilterText("");
    setCreatingFolder(false);
    setNewFolderName("");
    setSelectedEntryPath(null);
    void loadDirectory(initialPath, showHidden);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialPath]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation?.();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () =>
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [open, onClose]);

  useBackOverlay(open, onClose, "workspace-dir-picker");

  const filteredEntries = useMemo<WorkspaceDirEntry[]>(() => {
    const list = data?.entries ?? [];
    const q = filterText.trim().toLowerCase();
    if (!q) return list;
    return list.filter((entry) => entry.name.toLowerCase().includes(q));
  }, [data?.entries, filterText]);

  if (!open) {
    return null;
  }

  const currentPath = data?.currentPath ?? (initialPath?.trim() || "");
  const effectiveTarget = selectedEntryPath ?? currentPath;
  const cleanSlugPreview = (projectFolderSlugPreview ?? "").trim();

  const handleJumpSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!pathInput.trim()) return;
    void loadDirectory(pathInput.trim(), showHidden);
  };

  const handleCreateFolderSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newFolderName.trim();
    if (!trimmed || !currentPath || submittingFolder) return;
    setSubmittingFolder(true);
    setErrorMsg(null);
    try {
      const created = await api.createWorkspaceDirectory({
        parentPath: currentPath,
        name: trimmed,
      });
      setCreatingFolder(false);
      setNewFolderName("");
      await loadDirectory(created.path, showHidden);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : "新建文件夹失败",
      );
    } finally {
      setSubmittingFolder(false);
    }
  };

  const handleConfirm = () => {
    if (!effectiveTarget) return;
    onSelect(effectiveTarget);
  };

  const resolvedTitle =
    title ??
    (mode === "select_existing"
      ? "选择已有项目工作区文件夹"
      : "选择新建项目存放目录");

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={resolvedTitle}
      data-testid="workspace-directory-picker"
      className="gs-modal-backdrop gs-modal-scrim fixed inset-0 z-[60] flex items-center justify-center p-4"
    >
      <div className="gs-surface-elevated gs-modal-panel flex w-full max-w-2xl max-h-[88vh] flex-col overflow-hidden rounded-2xl border">
        {/* 顶栏 */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--gs-border)] px-5 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--gs-surface-subtle)] border border-[var(--gs-border)] text-[var(--gs-text-secondary)]">
              <StudioIcon name="folder-open" size="md" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-[var(--gs-text-strong)] truncate">
                {resolvedTitle}
              </h3>
              <p className="text-[11px] gs-text-muted truncate">
                {mode === "select_existing"
                  ? "单击选中目录，双击或点击右侧箭头进入子目录"
                  : "选择新建项目的父级目录，将在该目录下生成专属项目文件夹"}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭目录选择器"
            onClick={onClose}
            className="gs-icon-btn gs-nav-item rounded-lg p-1.5 gs-text-muted shrink-0"
          >
            <StudioIcon name="close" size="md" />
          </button>
        </div>

        {/* 快捷根目录条 */}
        {data && data.quickRoots.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-5 py-2">
            <span className="text-[11px] gs-text-muted mr-1">快捷位置：</span>
            {data.quickRoots.map((root) => {
              const active = currentPath === root.path;
              return (
                <button
                  key={root.id}
                  type="button"
                  data-testid={`picker-quick-root-${root.id}`}
                  onClick={() => void loadDirectory(root.path, showHidden)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                    active
                      ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] text-[var(--gs-text-strong)]"
                      : "gs-surface gs-text-secondary hover:border-[var(--gs-border-strong)] hover:text-[var(--gs-text)]"
                  }`}
                >
                  {root.label}
                </button>
              );
            })}
          </div>
        )}

        {/* 路径跳转与操作栏 */}
        <div className="space-y-2 border-b border-[var(--gs-border)] px-5 py-2.5 text-xs">
          <form onSubmit={handleJumpSubmit} className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="picker-up-btn"
              title="返回上一级目录"
              aria-label="返回上一级目录"
              disabled={loading || !data?.parentPath}
              onClick={() => {
                if (data?.parentPath) {
                  void loadDirectory(data.parentPath, showHidden);
                }
              }}
              className="gs-btn-ghost inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border disabled:opacity-40"
            >
              <StudioIcon name="arrow-up" size="sm" />
            </button>
            <input
              type="text"
              data-testid="picker-path-jump-input"
              value={pathInput}
              onChange={(e) => setPathInput(e.target.value)}
              placeholder="/Volumes/FData/..."
              className="gs-input h-8 min-w-0 flex-1 rounded-lg border px-2.5 font-mono text-xs"
            />
            <button
              type="submit"
              data-testid="picker-path-jump-btn"
              disabled={loading || !pathInput.trim()}
              className="gs-btn-ghost h-8 shrink-0 rounded-lg border px-3 text-xs font-medium disabled:opacity-40"
            >
              跳转
            </button>
            <button
              type="button"
              title="刷新目录"
              aria-label="刷新目录"
              disabled={loading}
              onClick={() => void loadDirectory(currentPath, showHidden)}
              className="gs-btn-ghost inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border disabled:opacity-40"
            >
              <StudioIcon name="refresh" size="sm" spin={loading} />
            </button>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[160px]">
              <StudioIcon
                name="search"
                size="xs"
                tone="muted"
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2"
              />
              <input
                type="search"
                data-testid="picker-filter-input"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="筛选当前目录文件夹..."
                className="gs-input h-7 w-full rounded-lg border pl-7 pr-2.5 text-[11.5px]"
              />
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <label className="inline-flex items-center gap-1.5 text-[11px] gs-text-muted cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="picker-show-hidden-checkbox"
                  checked={showHidden}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setShowHidden(next);
                    void loadDirectory(currentPath, next);
                  }}
                  className="gs-checkbox"
                />
                <span>显示隐藏目录</span>
              </label>
              <button
                type="button"
                data-testid="picker-new-folder-toggle"
                disabled={!currentPath}
                onClick={() => {
                  setCreatingFolder((v) => !v);
                  setNewFolderName("");
                }}
                className="gs-btn-ghost inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium"
              >
                <StudioIcon name="folder-plus" size="xs" />
                <span>新建文件夹</span>
              </button>
            </div>
          </div>

          {creatingFolder && (
            <form
              onSubmit={handleCreateFolderSubmit}
              className="flex items-center gap-1.5 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2"
            >
              <input
                type="text"
                data-testid="picker-new-folder-input"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="输入新文件夹名称，例如：MyGames"
                autoFocus
                className="gs-input h-7 min-w-0 flex-1 rounded-lg border px-2.5 text-xs"
              />
              <button
                type="submit"
                data-testid="picker-new-folder-submit"
                disabled={submittingFolder || !newFolderName.trim()}
                className="gs-btn-primary h-7 rounded-lg px-3 text-[11px] font-semibold disabled:opacity-50"
              >
                {submittingFolder ? "创建中..." : "创建"}
              </button>
              <button
                type="button"
                onClick={() => setCreatingFolder(false)}
                className="gs-btn-ghost h-7 rounded-lg border px-2.5 text-[11px]"
              >
                取消
              </button>
            </form>
          )}
        </div>

        {/* 错误提示 */}
        {errorMsg && (
          <div className="mx-5 mt-2.5 gs-callout gs-callout-danger rounded-xl px-3 py-2 text-xs flex items-center gap-2">
            <StudioIcon name="alert-triangle" size="sm" />
            <span className="min-w-0 flex-1 break-words">{errorMsg}</span>
          </div>
        )}

        {/* 目录条目列表 */}
        <div className="flex-1 min-h-[220px] max-h-[340px] overflow-y-auto overscroll-contain gs-scroll-pane px-5 py-2.5">
          {loading && !data ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs gs-text-muted">
              <StudioIcon name="loader" size="md" spin />
              <span>正在读取目录...</span>
            </div>
          ) : filteredEntries.length === 0 ? (
            <div className="py-12 text-center text-xs gs-text-muted space-y-1">
              <div>当前目录下没有匹配的子文件夹</div>
              <div className="text-[11px]">
                可直接确认当前目录，或点击右上角「新建文件夹」创建目录
              </div>
            </div>
          ) : (
            <div className="space-y-1">
              {filteredEntries.map((entry) => {
                const selected = selectedEntryPath === entry.path;
                return (
                  <div
                    key={entry.path}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs transition ${
                      selected
                        ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)]"
                        : "border-transparent hover:bg-[var(--gs-surface-hover)]"
                    } ${!entry.readable ? "opacity-50" : ""}`}
                  >
                    <button
                      type="button"
                      disabled={!entry.readable}
                      onClick={() => setSelectedEntryPath(entry.path)}
                      onDoubleClick={() => {
                        if (entry.readable) {
                          void loadDirectory(entry.path, showHidden);
                        }
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <StudioIcon
                        name={entry.isGitRepo ? "folder-git" : "folder-open"}
                        size="md"
                        tone={selected ? "primary" : "muted"}
                      />
                      <span className="min-w-0 flex-1 truncate font-medium text-[var(--gs-text)]">
                        {entry.name}
                      </span>
                      <span className="flex items-center gap-1 shrink-0">
                        {entry.detectedEngine !== "custom" && (
                          <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px]">
                            {ENGINE_TYPE_LABELS[entry.detectedEngine]}
                          </span>
                        )}
                        {entry.isGitRepo && (
                          <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px]">
                            Git
                          </span>
                        )}
                        {entry.hasGamestudioDir && (
                          <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px] font-mono">
                            .gamestudio
                          </span>
                        )}
                        {!entry.readable && (
                          <span className="gs-badge gs-badge-danger px-1.5 py-0 text-[10px]">
                            无权限
                          </span>
                        )}
                      </span>
                    </button>
                    <button
                      type="button"
                      title={`进入 ${entry.name}`}
                      aria-label={`进入 ${entry.name}`}
                      disabled={!entry.readable}
                      onClick={() => void loadDirectory(entry.path, showHidden)}
                      className="gs-icon-btn rounded-lg p-1 gs-text-muted hover:text-[var(--gs-text)] disabled:opacity-40 shrink-0"
                    >
                      <StudioIcon name="chevron-right" size="sm" />
                    </button>
                  </div>
                );
              })}
              {data?.truncated && (
                <div className="pt-2 text-center text-[11px] gs-text-muted">
                  当前目录文件夹较多，已显示前 300 项，可通过上方筛选框快速定位
                </div>
              )}
            </div>
          )}
        </div>

        {/* 底部已选路径与确认按钮 */}
        <div className="border-t border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-5 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-0.5 text-[11px]">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="gs-text-muted shrink-0">已选目录：</span>
              <code
                data-testid="picker-selected-path"
                className="font-mono font-semibold text-[var(--gs-text)] truncate"
              >
                {effectiveTarget || "未选择"}
              </code>
            </div>
            {mode === "select_parent" &&
              effectiveTarget &&
              cleanSlugPreview && (
                <div className="gs-text-muted truncate">
                  将创建项目文件夹：
                  <code className="ml-1 font-mono text-[var(--gs-text-secondary)]">
                    {effectiveTarget}/{cleanSlugPreview}
                  </code>
                </div>
              )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="gs-btn-ghost rounded-xl border px-3.5 py-1.5 text-xs font-medium"
            >
              取消
            </button>
            <button
              type="button"
              data-testid="picker-confirm-btn"
              disabled={!effectiveTarget || loading}
              onClick={handleConfirm}
              className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-semibold disabled:opacity-50"
            >
              <StudioIcon name="check" size="xs" />
              <span>
                {mode === "select_existing" ? "选择此工作区" : "选择此目录"}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
