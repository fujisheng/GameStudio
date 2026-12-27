import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { Project } from "@gamestudio/protocol";
import { StudioIcon } from "../../icons";
import { StatusDot } from "../../ui/StatusDot";
import type { ProjectAttentionSummary } from "../../../lib/v3/needs-you";
import { useOptionalStudio } from "../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";

const ENGINE_LABELS: Record<string, string> = {
  unity: "Unity",
  godot: "Godot",
  unreal: "Unreal",
  web: "Web",
  custom: "工具",
};

const BADGE_TONE_CLASSES = [
  "gs-v2-proj-badge-brand",
  "gs-v2-proj-badge-cat",
  "gs-v2-proj-badge-ok",
  "gs-v2-proj-badge-warn",
] as const;

export function getProjectBadgeToneClass(projectId: string): string {
  let hash = 0;
  for (let i = 0; i < projectId.length; i += 1) {
    hash = (hash * 31 + projectId.charCodeAt(i)) | 0;
  }
  return BADGE_TONE_CLASSES[Math.abs(hash) % BADGE_TONE_CLASSES.length]!;
}

export function getProjectInitial(project: Pick<Project, "name" | "slug">): string {
  return (project.name.trim()[0] || project.slug[0] || "P").toUpperCase();
}

let creatorStudioOpenState = false;
const creatorStudioOpenListeners = new Set<() => void>();

function subscribeCreatorStudioOpen(listener: () => void): () => void {
  creatorStudioOpenListeners.add(listener);
  return () => {
    creatorStudioOpenListeners.delete(listener);
  };
}

export function getCreatorStudioOpenSnapshot(): boolean {
  return creatorStudioOpenState;
}

export function useCreatorStudioOpen(): boolean {
  return useSyncExternalStore(
    subscribeCreatorStudioOpen,
    getCreatorStudioOpenSnapshot,
    getCreatorStudioOpenSnapshot,
  );
}

export function setCreatorStudioOpen(open: boolean): void {
  if (creatorStudioOpenState === open) return;
  creatorStudioOpenState = open;
  for (const listener of creatorStudioOpenListeners) {
    listener();
  }
}

export function resetCreatorStudioOpenForTests(): void {
  setCreatorStudioOpen(false);
}

export interface ProjectSwitcherPopoverProps {
  open: boolean;
  projects: ReadonlyArray<Project>;
  activeProjectId: string | null;
  pinnedProjectIds: ReadonlyArray<string>;
  attentionById: Record<string, ProjectAttentionSummary | undefined>;
  runningCountById: Record<string, number | undefined>;
  isAllProjectsScope?: boolean;
  onSelectAllProjectsScope?: () => void;
  onSelectProject: (projectId: string) => void;
  onOpenAllProjects: () => void;
  onOpenProjectSettings?: (projectId: string) => void;
  onOpenCreatorStudio?: () => void;
  onCreateProject: () => void;
  onClose: () => void;
  anchorRef?: React.RefObject<HTMLElement | null>;
}

/**
 * Multica UI v2 顶部悬浮项目切换器（Project Switcher Popover）：
 * - 顶部固定「全部项目」单一点选作用域开关（与单项目切换并列，严格保留当前域）；
 * - 内联实时搜索全部真实项目（名称 / slug / 引擎 / 描述）；
 * - 展示徽标、运行态元信息、待处理「轮到你」紧凑 pill 与当前项勾选；
 * - 底部提供「项目设置」（单项目作用域）与「新建项目」。
 */
export function ProjectSwitcherPopover({
  open,
  projects,
  activeProjectId,
  pinnedProjectIds,
  attentionById,
  runningCountById,
  isAllProjectsScope,
  onSelectAllProjectsScope,
  onSelectProject,
  onOpenAllProjects,
  onOpenProjectSettings,
  onOpenCreatorStudio,
  onCreateProject,
  onClose,
  anchorRef,
}: ProjectSwitcherPopoverProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const creatorStudioOpen = useCreatorStudioOpen();
  const effectiveAllScope = isAllProjectsScope ?? Boolean(v3?.isAllProjectsScope);
  const [query, setQuery] = useState("");
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [popPos, setPopPos] = useState<{ left: number; top: number }>({
    left: 60,
    top: 44,
  });

  useLayoutEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const anchor = anchorRef?.current;
      if (!anchor) {
        setPopPos({ left: 60, top: 44 });
        return;
      }
      const rect = anchor.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setPopPos({ left: 60, top: 44 });
        return;
      }
      const popW = 280;
      const margin = 8;
      const railEl = anchor.closest('[data-3plus1-col="1"], aside');
      const railRect = railEl?.getBoundingClientRect();
      const rawLeft = (railRect && railRect.width > 0 ? railRect.right : rect.right) + margin;
      const maxLeft = Math.max(margin, window.innerWidth - popW - margin);
      const maxTop = Math.max(margin, window.innerHeight - 360);
      setPopPos({
        left: Math.max(margin, Math.min(rawLeft, maxLeft)),
        top: Math.max(margin, Math.min(rect.top, maxTop)),
      });
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [anchorRef, open]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    const focusTimer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 10);
    const onMouseDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (anchorRef?.current?.contains(target)) return;
      onClose();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [anchorRef, onClose, open]);

  const filteredProjects = useMemo(() => {
    const pinnedSet = new Set(pinnedProjectIds);
    const sorted = [...projects].sort((a, b) => {
      const pa = pinnedSet.has(a.id) ? 0 : 1;
      const pb = pinnedSet.has(b.id) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return b.priority - a.priority;
    });
    const q = query.trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter((proj) => {
      const haystack = `${proj.name} ${proj.slug} ${proj.description ?? ""} ${proj.engineType}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [pinnedProjectIds, projects, query]);

  const totalNeedsYou = useMemo(
    () =>
      Object.values(attentionById).reduce(
        (acc, item) => acc + (item?.needsYouCount ?? 0),
        0,
      ),
    [attentionById],
  );

  const showAllProjectsRow = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return "全部项目 all projects".includes(q);
  }, [query]);

  const handleSelectAllProjects = () => {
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

  const handleOpenCreatorStudio = () => {
    if (onOpenCreatorStudio) {
      onOpenCreatorStudio();
    } else {
      setCreatorStudioOpen(true);
    }
    onClose();
  };

  if (!open) return null;

  const popoverNode = (
    <div
      ref={popoverRef}
      data-testid="project-switcher-popover"
      data-portal="true"
      role="menu"
      aria-label="切换项目"
      style={{
        position: "fixed",
        left: `${popPos.left}px`,
        top: `${popPos.top}px`,
        width: "280px",
        zIndex: 90,
      }}
      className="gs-v2-switcher-pop gs-squircle"
    >
      <div className="gs-v2-switcher-search">
        <StudioIcon name="search" size="xs" className="shrink-0 text-[var(--faint-foreground)]" />
        <input
          ref={inputRef}
          type="text"
          data-testid="project-switcher-search"
          aria-label="搜索项目"
          placeholder="搜索项目..."
          value={query}
          onChange={(ev) => setQuery(ev.target.value)}
          onKeyDown={(ev) => {
            if (ev.key === "Enter") {
              if (filteredProjects.length > 0) {
                ev.preventDefault();
                setCreatorStudioOpen(false);
                onSelectProject(filteredProjects[0]!.id);
                onClose();
              } else if (showAllProjectsRow) {
                ev.preventDefault();
                handleSelectAllProjects();
              }
            }
          }}
        />
        {query ? (
          <button
            type="button"
            aria-label="清空项目搜索"
            onClick={() => setQuery("")}
            className="inline-flex h-4 w-4 items-center justify-center rounded text-[var(--faint-foreground)] hover:text-[var(--foreground)]"
          >
            <StudioIcon name="close" size="xs" />
          </button>
        ) : null}
      </div>

      <div className="gs-v2-switcher-list" role="group" aria-label="项目列表">
        {showAllProjectsRow ? (
          <>
            <button
              type="button"
              role="menuitem"
              data-testid="project-switcher-all-projects"
              data-active={effectiveAllScope ? "true" : "false"}
              onClick={handleSelectAllProjects}
              className="gs-v2-switcher-row"
            >
              <span
                aria-hidden="true"
                data-avatar-shape="circle"
                style={{ borderRadius: "9999px" }}
                className="gs-v2-proj-badge gs-v2-proj-badge-lg gs-v2-proj-badge-brand rounded-full"
              >
                <StudioIcon name="layers" size="xs" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium leading-[17px] text-[var(--foreground)]">
                  全部项目
                </span>
                <span className="mt-0.5 flex items-center gap-1.5 text-[11px] leading-[15px] text-[var(--faint-foreground)] tabular-nums">
                  <span>{projects.length} 个项目</span>
                  <span>·</span>
                  <span>跨项目全局视角</span>
                </span>
              </span>
              {totalNeedsYou > 0 ? (
                <span
                  data-testid="project-switcher-needs-all"
                  className="gs-v2-switcher-pill tabular-nums"
                  title={`${totalNeedsYou} 项待拍板`}
                >
                  {totalNeedsYou}
                </span>
              ) : null}
              <span
                aria-hidden={!effectiveAllScope}
                className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center"
              >
                {effectiveAllScope ? (
                  <StudioIcon
                    name="check"
                    size="xs"
                    className="text-[var(--brand)]"
                  />
                ) : null}
              </span>
            </button>
            {filteredProjects.length > 0 ? (
              <div className="gs-v2-switcher-sep" aria-hidden="true" />
            ) : null}
          </>
        ) : null}
        {filteredProjects.length === 0 && !showAllProjectsRow ? (
          <div className="px-2.5 py-4 text-center text-[12px] text-[var(--faint-foreground)]">
            未找到匹配项目
          </div>
        ) : (
          filteredProjects.map((proj) => {
            const isSelected = !effectiveAllScope && proj.id === activeProjectId;
            const attn = attentionById[proj.id];
            const needsCount = attn?.needsYouCount ?? 0;
            const runningCount = runningCountById[proj.id] ?? (attn?.isRunning ? 1 : 0);
            const hasNeedsYou = needsCount > 0;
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
                role="menuitem"
                data-testid={`project-switcher-item-${proj.id}`}
                data-active={isSelected ? "true" : "false"}
                data-status-signal={hasNeedsYou ? "waiting_for_user" : isRunning ? "running" : "idle"}
                data-needs-you-count={String(needsCount)}
                onClick={() => {
                  setCreatorStudioOpen(false);
                  onSelectProject(proj.id);
                  onClose();
                }}
                className="gs-v2-switcher-row"
              >
                <span
                  aria-hidden="true"
                  data-avatar-shape="circle"
                  style={{ borderRadius: "9999px" }}
                  className={`gs-v2-proj-badge gs-v2-proj-badge-lg rounded-full ${getProjectBadgeToneClass(proj.id)}`}
                >
                  {getProjectInitial(proj)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium leading-[17px] text-[var(--foreground)]">
                    {proj.name}
                  </span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-[11px] leading-[15px] text-[var(--faint-foreground)]">
                    <span>{engineLabel}</span>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      {isRunning ? <StatusDot tone="success" size={5} pulse /> : null}
                      {statusText}
                    </span>
                  </span>
                </span>
                {hasNeedsYou ? (
                  <span
                    data-testid={`project-switcher-needs-${proj.id}`}
                    className="gs-v2-switcher-pill tabular-nums"
                    title={`${needsCount} 项待拍板`}
                  >
                    {needsCount}
                  </span>
                ) : null}
                <span
                  aria-hidden={!isSelected}
                  className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center"
                >
                  {isSelected ? (
                    <StudioIcon
                      name="check"
                      size="xs"
                      className="text-[var(--brand)]"
                    />
                  ) : null}
                </span>
              </button>
            );
          })
        )}
      </div>

      <div className="gs-v2-switcher-sep" aria-hidden="true" />

      {!effectiveAllScope && activeProjectId && (onOpenProjectSettings || (v3?.setActiveDomain && v3?.setTeamSubView)) ? (
        <button
          type="button"
          role="menuitem"
          data-testid="project-switcher-project-settings"
          onClick={() => {
            setCreatorStudioOpen(false);
            if (v3?.setActiveDomain && v3?.setTeamSubView) {
              v3.setActiveDomain("team", { projectId: activeProjectId });
              v3.setTeamSubView("project_settings");
              studio?.openProjectView?.(activeProjectId, "team", {
                navigationMode: "peer",
              });
            } else if (onOpenProjectSettings) {
              onOpenProjectSettings(activeProjectId);
            }
            onClose();
          }}
          className="gs-v2-switcher-action"
        >
          <StudioIcon name="settings" size="xs" className="shrink-0 text-[var(--muted-foreground)]" />
          <span>项目设置</span>
        </button>
      ) : null}
      <button
        type="button"
        role="menuitem"
        data-testid="project-switcher-creator-studio"
        data-active={creatorStudioOpen ? "true" : "false"}
        onClick={handleOpenCreatorStudio}
        className="gs-v2-switcher-action"
      >
        <StudioIcon name="wand" size="xs" className="shrink-0 text-[var(--muted-foreground)]" />
        <span>创意工作室</span>
      </button>
      <button
        type="button"
        role="menuitem"
        data-testid="project-switcher-create-project"
        onClick={() => {
          setCreatorStudioOpen(false);
          onCreateProject();
          onClose();
        }}
        className="gs-v2-switcher-action"
      >
        <StudioIcon name="plus" size="xs" className="shrink-0 text-[var(--muted-foreground)]" />
        <span>新建项目</span>
      </button>
    </div>
  );

  return typeof document !== "undefined"
    ? createPortal(popoverNode, document.body)
    : popoverNode;
}
