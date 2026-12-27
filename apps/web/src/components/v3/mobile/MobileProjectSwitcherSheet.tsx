import { useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "@gamestudio/protocol";
import type { DispatchProjectOverviewItem } from "../../../lib/api";
import { useBackOverlay } from "../../../lib/back-overlay-registry";
import { MOTION_DURATIONS, useAnimatedPresence } from "../../../lib/motion";
import { triggerHapticFeedback } from "../../../lib/runtime";
import { shouldAutoFocusSearchInput } from "../../../lib/select-controls";
import type { ProjectDagState } from "../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import { StudioIcon } from "../../icons";
import { StatusDot } from "../../ui/StatusDot";
import {
  setCreatorStudioOpen,
  useCreatorStudioOpen,
} from "../shell/ProjectSwitcherPopover";
import "../../../styles/mobile-v2.css";

const ENGINE_LABELS: Record<string, string> = {
  unity: "Unity",
  godot: "Godot",
  unreal: "Unreal",
  web: "Web",
  custom: "工具",
};

const BADGE_TONE_CLASSES = [
  "gs-mob-badge-brand",
  "gs-mob-badge-cat",
  "gs-mob-badge-ok",
  "gs-mob-badge-warn",
] as const;

export function getMobileProjectBadgeTone(projectId: string): string {
  let hash = 0;
  for (let i = 0; i < projectId.length; i += 1) {
    hash = (hash * 31 + projectId.charCodeAt(i)) | 0;
  }
  return BADGE_TONE_CLASSES[Math.abs(hash) % BADGE_TONE_CLASSES.length]!;
}

export function getMobileProjectInitial(project: Pick<Project, "name" | "slug">): string {
  return (project.name.trim()[0] || project.slug[0] || "P").toUpperCase();
}

export interface MobileProjectSwitcherSheetProps {
  open: boolean;
  onClose: () => void;
  projects: ReadonlyArray<Project>;
  activeProjectId: string | null;
  pinnedProjectIds?: ReadonlyArray<string>;
  overviewByProjectId?: Map<string, DispatchProjectOverviewItem>;
  dagByProject?: Record<string, ProjectDagState>;
  canManageProjects?: boolean;
  isAllProjectsScope?: boolean;
  onSelectAllProjectsScope?: () => void;
  onSelectProject: (projectId: string) => void;
  onOpenAllProjects: () => void;
  onOpenCreatorStudio?: () => void;
  onCreateProject?: () => void;
}

/**
 * Multica UI v2 移动端 Bottom-Sheet 项目切换面板（390×844）：
 * - 顶部固定「全部项目」单一点选作用域开关（与单项目切换并列，严格保留当前域）；
 * - 内联实时搜索（移动端/触屏不强弹软键盘）；
 * - 置顶优先项目列表，展示徽标、运行态元信息、待拍板计数 pill 与当前选中 ✓；
 * - 底部提供「新建项目」，支持下滑手势、遮罩点击、Esc 与返回键关闭。
 */
export function MobileProjectSwitcherSheet({
  open,
  onClose,
  projects,
  activeProjectId,
  pinnedProjectIds,
  overviewByProjectId,
  dagByProject,
  canManageProjects = false,
  isAllProjectsScope,
  onSelectAllProjectsScope,
  onSelectProject,
  onOpenAllProjects,
  onOpenCreatorStudio,
  onCreateProject,
}: MobileProjectSwitcherSheetProps) {
  const v3 = useOptionalWorkspaceV3();
  const creatorStudioOpen = useCreatorStudioOpen();
  const effectiveAllScope = isAllProjectsScope ?? Boolean(v3?.isAllProjectsScope);
  const presence = useAnimatedPresence(open, MOTION_DURATIONS.panel);
  const [searchQuery, setSearchQuery] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  useBackOverlay(open, onClose, "mobile-project-switcher-sheet");

  useEffect(() => {
    if (!open) {
      setSearchQuery("");
      return;
    }
    let focusTimer: number | null = null;
    if (shouldAutoFocusSearchInput()) {
      focusTimer = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 20);
    }
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      if (focusTimer !== null) window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [onClose, open]);

  const effectivePinnedIds = pinnedProjectIds ?? v3?.pinnedProjectIds ?? [];

  const filteredProjects = useMemo(() => {
    const pinnedSet = new Set(effectivePinnedIds);
    const sorted = [...projects].sort((a, b) => {
      const pa = pinnedSet.has(a.id) ? 0 : 1;
      const pb = pinnedSet.has(b.id) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return b.priority - a.priority;
    });
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter((proj) => {
      const haystack = `${proj.name} ${proj.slug} ${proj.description ?? ""} ${proj.engineType}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [effectivePinnedIds, projects, searchQuery]);

  const showAllProjectsRow = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return "全部项目 all projects".includes(q);
  }, [searchQuery]);

  const handleSelectAllProjects = () => {
    void triggerHapticFeedback("selection");
    setCreatorStudioOpen(false);
    if (onSelectAllProjectsScope) {
      onSelectAllProjectsScope();
    } else if (v3?.selectAllProjectsScope) {
      v3.selectAllProjectsScope();
    } else {
      onOpenAllProjects();
    }
    onClose();
  };

  if (!presence.mounted) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 lg:hidden">
      <div
        data-testid="mobile-project-sheet-scrim"
        data-motion-state={presence.phase}
        onClick={() => {
          void triggerHapticFeedback("light");
          onClose();
        }}
        className="gs-mob-scrim"
      />

      <div
        data-testid="mobile-project-sheet"
        data-presentation="sheet"
        data-sheet-variant="bottom"
        data-motion-state={presence.phase}
        role="dialog"
        aria-modal="true"
        aria-label="切换项目"
        className="gs-mob-bsheet gs-squircle"
      >
        <div
          className="flex flex-col gap-2 pt-0.5 touch-none"
          onTouchStart={(ev) => {
            const t = ev.touches[0];
            if (t) {
              touchStartRef.current = { x: t.clientX, y: t.clientY };
            }
          }}
          onTouchEnd={(ev) => {
            const start = touchStartRef.current;
            const end = ev.changedTouches[0];
            touchStartRef.current = null;
            if (!start || !end) return;
            const dy = end.clientY - start.y;
            const dx = Math.abs(end.clientX - start.x);
            if (dy > 56 && dy > dx) {
              void triggerHapticFeedback("light");
              onClose();
            }
          }}
        >
          <div className="gs-mob-grab" aria-hidden="true" />
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
              切换项目
            </span>
            <span className="text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
              {projects.length} 个项目
            </span>
          </div>
        </div>

        <div className="gs-mob-bsheet-search">
          <StudioIcon
            name="search"
            size="sm"
            className="shrink-0 text-[var(--faint-foreground,var(--gs-text-subtle))]"
          />
          <input
            ref={inputRef}
            type="text"
            data-testid="mobile-project-sheet-search"
            aria-label="搜索项目"
            placeholder="搜索项目..."
            value={searchQuery}
            onChange={(ev) => setSearchQuery(ev.target.value)}
            onKeyDown={(ev) => {
              if (ev.key === "Enter") {
                if (filteredProjects.length > 0) {
                  ev.preventDefault();
                  void triggerHapticFeedback("selection");
                  setCreatorStudioOpen(false);
                  if (v3?.selectSingleProjectScope) {
                    v3.selectSingleProjectScope(filteredProjects[0]!.id);
                  } else {
                    onSelectProject(filteredProjects[0]!.id);
                  }
                  onClose();
                } else if (showAllProjectsRow) {
                  ev.preventDefault();
                  handleSelectAllProjects();
                }
              }
            }}
          />
          {searchQuery ? (
            <button
              type="button"
              aria-label="清空项目搜索"
              onClick={() => setSearchQuery("")}
              className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--faint-foreground,var(--gs-text-subtle))] hover:text-[var(--foreground,var(--gs-text))]"
            >
              <StudioIcon name="close" size="xs" />
            </button>
          ) : null}
        </div>

        <div
          data-testid="mobile-project-sheet-list"
          className="gs-mob-bsheet-list"
          role="group"
          aria-label="项目列表"
        >
          {showAllProjectsRow ? (
            <>
              <button
                type="button"
                data-testid="mobile-project-sheet-all-projects"
                data-active={effectiveAllScope ? "true" : "false"}
                onClick={handleSelectAllProjects}
                className="gs-mob-bsheet-row"
              >
                <span
                  aria-hidden="true"
                  data-avatar-shape="circle"
                  style={{ borderRadius: "9999px" }}
                  className="gs-mob-proj-badge gs-mob-proj-badge-lg gs-mob-badge-brand rounded-full"
                >
                  <StudioIcon name="layers" size="xs" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium leading-5 text-[var(--foreground,var(--gs-text-strong))]">
                    全部项目
                  </span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                    <span>{projects.length} 个项目</span>
                    <span aria-hidden="true">·</span>
                    <span>跨项目全局视角</span>
                  </span>
                </span>
                {effectiveAllScope ? (
                  <span
                    data-testid="mobile-project-sheet-check-all"
                    className="inline-flex shrink-0 text-[var(--brand,var(--gs-accent))]"
                  >
                    <StudioIcon name="check" size="sm" />
                  </span>
                ) : null}
              </button>
              {filteredProjects.length > 0 ? (
                <div className="gs-mob-bsheet-sep" aria-hidden="true" />
              ) : null}
            </>
          ) : null}
          {filteredProjects.length === 0 && !showAllProjectsRow ? (
            <div className="px-3 py-6 text-center text-[13px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              未找到匹配项目
            </div>
          ) : (
            filteredProjects.map((proj) => {
              const isSelected = !effectiveAllScope && proj.id === activeProjectId;
              const overview = overviewByProjectId?.get(proj.id);
              const attn = v3?.projectAttentionById?.[proj.id];
              const projectDags = dagByProject?.[proj.id]?.tasks ?? [];
              const runningCount = Math.max(
                (overview?.runningCount ?? overview?.activeWorkersCount ?? 0) +
                  projectDags.filter((t) => t.status === "in_progress").length,
                attn?.runningCount ?? 0,
              );
              const needsCount = Math.max(
                overview?.pendingDecisionCount ?? 0,
                attn?.needsYouCount ?? 0,
              );
              const isRunning = runningCount > 0;
              const engineLabel = ENGINE_LABELS[proj.engineType] ?? proj.engineType;
              const statusText = isRunning
                ? `${runningCount} 运行中`
                : proj.status === "paused"
                  ? "已暂停"
                  : "空闲";

              return (
                <button
                  key={proj.id}
                  type="button"
                  data-testid={`mobile-project-sheet-item-${proj.id}`}
                  data-project-slug={proj.slug}
                  data-active={isSelected ? "true" : "false"}
                  data-status-signal={needsCount > 0 ? "waiting_for_user" : isRunning ? "running" : "idle"}
                  onClick={() => {
                    void triggerHapticFeedback("selection");
                    setCreatorStudioOpen(false);
                    if (v3?.selectSingleProjectScope) {
                      v3.selectSingleProjectScope(proj.id);
                    } else {
                      onSelectProject(proj.id);
                    }
                    onClose();
                  }}
                  className="gs-mob-bsheet-row"
                >
                  <span
                    aria-hidden="true"
                    data-avatar-shape="circle"
                    style={{ borderRadius: "9999px" }}
                    className={`gs-mob-proj-badge gs-mob-proj-badge-lg rounded-full ${getMobileProjectBadgeTone(proj.id)}`}
                  >
                    {getMobileProjectInitial(proj)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-medium leading-5 text-[var(--foreground,var(--gs-text-strong))]">
                      {proj.name}
                    </span>
                    <span className="mt-0.5 flex items-center gap-1.5 text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
                      <span>{engineLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        {isRunning ? <StatusDot tone="success" size={5} pulse /> : null}
                        {statusText}
                      </span>
                    </span>
                  </span>
                  {needsCount > 0 ? (
                    <span
                      data-testid={`mobile-project-sheet-needs-${proj.id}`}
                      className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-[var(--warning,var(--gs-warning))] tabular-nums"
                      title={`${needsCount} 项待拍板`}
                    >
                      <StatusDot tone="warning" size={6} />
                      <span>{needsCount}</span>
                    </span>
                  ) : null}
                  {isSelected ? (
                    <span
                      data-testid={`mobile-project-sheet-check-${proj.id}`}
                      className="inline-flex shrink-0 text-[var(--brand,var(--gs-accent))]"
                    >
                      <StudioIcon name="check" size="sm" />
                    </span>
                  ) : null}
                </button>
              );
            })
          )}
        </div>

        <div className="gs-mob-bsheet-sep" aria-hidden="true" />
        <div className="flex flex-col gap-0.5">
          <button
            type="button"
            data-testid="mobile-project-sheet-creator-studio"
            data-active={creatorStudioOpen ? "true" : "false"}
            onClick={() => {
              void triggerHapticFeedback("light");
              onClose();
              if (onOpenCreatorStudio) {
                onOpenCreatorStudio();
              } else {
                setCreatorStudioOpen(true);
              }
            }}
            className="gs-mob-bsheet-action"
          >
            <StudioIcon
              name="wand"
              size="sm"
              className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
            />
            <span>创意工作室</span>
          </button>
          {canManageProjects && onCreateProject ? (
            <button
              type="button"
              data-testid="mobile-project-sheet-create-project"
              onClick={() => {
                void triggerHapticFeedback("light");
                setCreatorStudioOpen(false);
                onClose();
                onCreateProject();
              }}
              className="gs-mob-bsheet-action"
            >
              <StudioIcon
                name="plus"
                size="sm"
                className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
              />
              <span>新建项目</span>
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
