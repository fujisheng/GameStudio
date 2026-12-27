import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { StudioIcon } from "./icons";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { IconActionButton } from "./ui/IconActionButton";
import { StatusDot } from "./ui/StatusDot";
import { StudioSelect } from "./ui/StudioSelect";
import type { StudioSelectOptionOrGroup } from "../lib/select-controls";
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
        if (event.defaultPrevented || document.querySelector('[role="listbox"]')) {
          return;
        }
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

  const filteredEntries = useMemo<WorkspaceDirEntry[]>(() => {
    const list = data?.entries ?? [];
    const q = filterText.trim().toLowerCase();
    if (!q) return list;
    return list.filter((entry) => entry.name.toLowerCase().includes(q));
  }, [data?.entries, filterText]);

  const quickRootOptions = useMemo<StudioSelectOptionOrGroup[]>(() => {
    const roots = data?.quickRoots ?? [];
    if (roots.length === 0) return [];
    const projectOpts = roots
      .filter((r) => r.kind === "default_games" || r.kind === "existing_projects")
      .map((r) => ({ value: r.path, label: r.label, hint: r.path }));
    const commonOpts = roots
      .filter((r) => r.kind === "home" || r.kind === "common" || (r.kind !== "default_games" && r.kind !== "existing_projects" && r.kind !== "volume"))
      .map((r) => ({ value: r.path, label: r.label, hint: r.path }));
    const volumeOpts = roots
      .filter((r) => r.kind === "volume")
      .map((r) => ({ value: r.path, label: r.label, hint: r.path }));
    const groups: StudioSelectOptionOrGroup[] = [];
    if (projectOpts.length > 0) groups.push({ label: "项目目录", options: projectOpts });
    if (commonOpts.length > 0) groups.push({ label: "常用目录", options: commonOpts });
    if (volumeOpts.length > 0) groups.push({ label: "外置卷", options: volumeOpts });
    return groups;
  }, [data?.quickRoots]);

  const currentPath = data?.currentPath ?? (initialPath?.trim() || "");
  const matchedQuickRootPath = useMemo(() => {
    const roots = data?.quickRoots ?? [];
    return roots.find((r) => r.path === currentPath)?.path ?? "";
  }, [data?.quickRoots, currentPath]);

  if (!open) {
    return null;
  }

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
    <Dialog
      open={open}
      onClose={onClose}
      title={resolvedTitle}
      ariaLabel={resolvedTitle}
      description={
        mode === "select_existing"
          ? "单击选中目录，双击或点击右侧箭头进入子目录"
          : "选择新建项目的父级目录，将在该目录下生成专属项目文件夹"
      }
      size="lg"
      testId="workspace-directory-picker"
      className="gs-modal-fixed-height"
      bodyClassName="flex min-h-0 flex-1 flex-col !overflow-hidden !p-0"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-0.5 text-[11px]">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[var(--muted-foreground,var(--gs-text-muted))] shrink-0">已选目录：</span>
              <code
                data-testid="picker-selected-path"
                className="font-mono font-semibold text-[var(--foreground,var(--gs-text))] truncate"
              >
                {effectiveTarget || "未选择"}
              </code>
            </div>
            {mode === "select_parent" &&
              effectiveTarget &&
              cleanSlugPreview && (
                <div className="text-[var(--muted-foreground,var(--gs-text-muted))] truncate">
                  将创建项目文件夹：
                  <code className="ml-1 font-mono text-[var(--muted-foreground,var(--gs-text-secondary))]">
                    {effectiveTarget}/{cleanSlugPreview}
                  </code>
                </div>
              )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button variant="ghost" size="lg" onClick={onClose}>
              取消
            </Button>
            <Button
              variant="primary"
              size="lg"
              leadingIcon="check"
              testId="picker-confirm-btn"
              disabled={!effectiveTarget || loading}
              onClick={handleConfirm}
            >
              {mode === "select_existing" ? "选择此工作区" : "选择此目录"}
            </Button>
          </div>
        </div>
      }
    >
        {/* 路径跳转与操作栏 */}
        <div className="shrink-0 space-y-2 gs-hairline-b px-5 py-2.5 text-xs">
          <form onSubmit={handleJumpSubmit} className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
            <IconActionButton
              icon="arrow-up"
              label="返回上一级目录"
              testId="picker-up-btn"
              disabled={loading || !data?.parentPath}
              onClick={() => {
                if (data?.parentPath) {
                  void loadDirectory(data.parentPath, showHidden);
                }
              }}
            />
            {quickRootOptions.length > 0 && (
              <StudioSelect
                testId="picker-quick-roots-select"
                ariaLabel="快捷位置"
                leadingIcon="folder-open"
                size="sm"
                placeholder="快捷位置"
                preserveUnknownValue={false}
                value={matchedQuickRootPath}
                onChange={(nextPath) => {
                  if (nextPath) void loadDirectory(nextPath, showHidden);
                }}
                options={quickRootOptions}
                preferredMenuWidth={260}
                menuClassName="!z-[110]"
                className="w-[144px] shrink-0"
              />
            )}
            <input
              type="text"
              data-testid="picker-path-jump-input"
              value={pathInput}
              onChange={(e) => setPathInput(e.target.value)}
              placeholder="/Volumes/FData/..."
              className="gs-input h-8 min-w-0 flex-1 rounded-[7px] px-2.5 font-mono text-xs"
            />
            <Button
              type="submit"
              variant="secondary"
              size="md"
              testId="picker-path-jump-btn"
              disabled={loading || !pathInput.trim()}
            >
              跳转
            </Button>
            <IconActionButton
              icon="refresh"
              label="刷新目录"
              loading={loading}
              disabled={loading}
              onClick={() => void loadDirectory(currentPath, showHidden)}
            />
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
                className="gs-input h-7 w-full rounded-[7px] pl-7 pr-2.5 text-[12px]"
              />
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] cursor-pointer">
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
              <Button
                variant="ghost"
                size="sm"
                leadingIcon="folder-plus"
                testId="picker-new-folder-toggle"
                disabled={!currentPath}
                onClick={() => {
                  setCreatingFolder((v) => !v);
                  setNewFolderName("");
                }}
              >
                新建文件夹
              </Button>
            </div>
          </div>

          {creatingFolder && (
            <form
              onSubmit={handleCreateFolderSubmit}
              className="flex items-center gap-1.5 rounded-[8px] bg-[var(--muted-fill,var(--gs-surface-subtle))] p-2"
            >
              <input
                type="text"
                data-testid="picker-new-folder-input"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="输入新文件夹名称，例如：MyGames"
                autoFocus
                className="gs-input h-7 min-w-0 flex-1 rounded-[6px] px-2.5 text-xs"
              />
              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={submittingFolder}
                testId="picker-new-folder-submit"
                disabled={!newFolderName.trim()}
              >
                {submittingFolder ? "创建中..." : "创建"}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setCreatingFolder(false)}
              >
                取消
              </Button>
            </form>
          )}
        </div>

        {/* 错误提示 */}
        {errorMsg && (
          <div className="mx-5 mt-2.5 shrink-0 gs-callout gs-callout-danger rounded-[8px] px-3 py-2 text-xs flex items-center gap-2">
            <StudioIcon name="alert-triangle" size="sm" />
            <span className="min-w-0 flex-1 break-words">{errorMsg}</span>
          </div>
        )}

        {/* 目录条目列表 */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain gs-scroll-pane px-5 py-2.5">
          {loading && !data ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-[var(--muted-foreground,var(--gs-text-muted))]">
              <StudioIcon name="loader" size="md" spin />
              <span>正在读取目录...</span>
            </div>
          ) : filteredEntries.length === 0 ? (
            <div className="py-12 text-center text-xs text-[var(--muted-foreground,var(--gs-text-muted))] space-y-1">
              <div>当前目录下没有匹配的子文件夹</div>
              <div className="text-[11px]">
                可直接确认当前目录，或点击右上角「新建文件夹」创建目录
              </div>
            </div>
          ) : (
            <div className="space-y-0.5">
              {filteredEntries.map((entry) => {
                const selected = selectedEntryPath === entry.path;
                return (
                  <div
                    key={entry.path}
                    className={`flex items-center justify-between gap-2 rounded-[8px] px-3 py-2 text-xs transition-colors ${
                      selected
                        ? "bg-[var(--surface-selected,var(--gs-accent-soft))]"
                        : "hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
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
                      <span className="min-w-0 flex-1 truncate font-medium text-[var(--foreground,var(--gs-text))]">
                        {entry.name}
                      </span>
                      <span className="flex items-center gap-2 shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                        {entry.detectedEngine !== "custom" && (
                          <span>{ENGINE_TYPE_LABELS[entry.detectedEngine]}</span>
                        )}
                        {entry.isGitRepo && <span>Git</span>}
                        {entry.hasGamestudioDir && (
                          <span className="font-mono">.gamestudio</span>
                        )}
                        {!entry.readable && (
                          <span className="inline-flex items-center gap-1 text-[var(--destructive,var(--gs-danger))]">
                            <StatusDot tone="danger" size={5} />
                            <span>无权限</span>
                          </span>
                        )}
                      </span>
                    </button>
                    <IconActionButton
                      icon="chevron-right"
                      size="sm"
                      label={`进入 ${entry.name}`}
                      disabled={!entry.readable}
                      onClick={() => void loadDirectory(entry.path, showHidden)}
                    />
                  </div>
                );
              })}
              {data?.truncated && (
                <div className="pt-2 text-center text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  当前目录文件夹较多，已显示前 300 项，可通过上方筛选框快速定位
                </div>
              )}
            </div>
          )}
        </div>
    </Dialog>
  );
}
