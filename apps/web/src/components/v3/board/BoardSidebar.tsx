import type { Project } from "@gamestudio/protocol";
import { useOptionalStudio } from "../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import type { BoardView } from "../../../lib/v3/workspace-state";
import {
  requestBoardCreateWorkItem,
  setBoardPhaseFilter,
  setBoardQuickFilter,
  useBoardFilterState,
  useProjectOverviewData,
  type BoardSidebarQuickFilter,
} from "../../../lib/v3/use-project-overview-data";
import { StudioIcon, type StudioIconName } from "../../icons";
import { Button } from "../../ui/Button";
import { ProgressBar } from "../../ui/ProgressBar";
import { StatusDot } from "../../ui/StatusDot";

export interface BoardSidebarProps {
  project: Project;
}

interface ViewEntry {
  view: BoardView;
  label: string;
  icon: StudioIconName;
  testId: string;
  dataBoardView?: string;
}

const VIEW_ENTRIES: ReadonlyArray<ViewEntry> = [
  {
    view: "overview",
    label: "概览与重点任务",
    icon: "grid-overview",
    testId: "board-sidebar-view-overview",
  },
  {
    view: "kanban",
    label: "看板",
    icon: "kanban",
    testId: "project-view-tab-board",
    dataBoardView: "kanban",
  },
  {
    view: "list",
    label: "列表",
    icon: "table",
    testId: "board-sidebar-view-list",
  },
  {
    view: "gantt",
    label: "甘特",
    icon: "clock",
    testId: "board-sidebar-view-gantt",
  },
  {
    view: "dependency",
    label: "依赖",
    icon: "git-branch",
    testId: "board-sidebar-view-dependency",
  },
];

const QUICK_FILTERS: ReadonlyArray<{
  key: Exclude<BoardSidebarQuickFilter, "none">;
  label: string;
  icon: StudioIconName;
  tone: "warning" | "neutral" | "accent";
}> = [
  { key: "needs_you", label: "待我拍板", icon: "alert-triangle", tone: "warning" },
  { key: "due_soon", label: "本周截止", icon: "clock", tone: "neutral" },
  { key: "running", label: "运行中", icon: "activity", tone: "accent" },
  { key: "unassigned", label: "未指派", icon: "user", tone: "neutral" },
];

export function BoardSidebar({ project }: BoardSidebarProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const data = useProjectOverviewData(project.id, { includeSecondary: false });
  const filterState = useBoardFilterState(project.id);

  const projectViewMode = studio?.projectViewMode ?? "overview";
  const currentBoardView: BoardView = v3?.boardView ?? "overview";
  const isInBoardSurface = projectViewMode === "overview" || projectViewMode === "board";

  const boardUnread =
    studio?.isProjectSubviewUnread?.(project.id, "overview") ||
    studio?.isProjectSubviewUnread?.(project.id, "board") ||
    false;

  const viewCounts: Record<BoardView, number> = {
    overview: data.keyTasks.length,
    kanban: data.workItems.length,
    list: data.workItems.length,
    gantt: data.scheduledCount,
    dependency: data.dependencyCount,
  };

  const handleSelectView = (view: BoardView) => {
    v3?.setBoardView(view);
    if (!isInBoardSurface) {
      studio?.openProjectView?.(project.id, "overview", {
        navigationMode: "peer",
      });
    }
  };

  const handleQuickFilter = (key: Exclude<BoardSidebarQuickFilter, "none">) => {
    setBoardQuickFilter(project.id, key);
    if (currentBoardView === "overview") {
      v3?.setBoardView("list");
    }
    if (!isInBoardSurface) {
      studio?.openProjectView?.(project.id, "overview", { navigationMode: "peer" });
    }
  };

  const handlePhaseSelect = (phaseName: string) => {
    setBoardPhaseFilter(
      project.id,
      filterState.phaseFilter === phaseName ? "all" : phaseName,
    );
    if (currentBoardView === "overview") {
      v3?.setBoardView("kanban");
    }
    if (!isInBoardSurface) {
      studio?.openProjectView?.(project.id, "overview", { navigationMode: "peer" });
    }
  };

  const activeTeamSection = v3?.getProjectTeamSection?.(project.id) ?? "members";

  const openAssetSubview = (mode: "reports" | "knowledge" | "skills" | "team") => {
    if (mode === "team") {
      v3?.setProjectTeamSection?.(project.id, "members");
    }
    studio?.openProjectView?.(project.id, mode, { navigationMode: "peer" });
  };

  const openPreviewDock = () => {
    studio?.openRightDockPane?.({
      kind: "game_preview",
      singletonKey: "game_preview",
      title: `预览 · ${project.name}`,
      payload: { projectId: project.id, mode: null },
    });
  };

  const openTurnsCostView = () => {
    v3?.setProjectTeamSection?.(project.id, "costs");
    studio?.openProjectView?.(project.id, "team", { navigationMode: "peer" });
  };

  return (
    <div
      data-testid="board-sidebar"
      className="flex min-h-0 flex-1 flex-col gap-3 pt-1"
    >
      {/* 视图 */}
      <nav aria-label="项目看板导航" className="flex flex-col gap-0.5">
        <div className="px-2 pb-1 text-[10.5px] font-medium text-[var(--gs-text-subtle)]">
          视图
        </div>
        {VIEW_ENTRIES.map((entry) => {
          const isActive = isInBoardSurface && currentBoardView === entry.view;
          const isBoardTab = entry.testId === "project-view-tab-board";
          const unread = isBoardTab ? boardUnread : false;
          const count = viewCounts[entry.view];
          return (
            <div
              key={entry.view}
              className={`flex h-8 w-full items-center gap-1 rounded-md px-1 transition-colors ${
                isActive
                  ? "bg-[var(--gs-accent-soft)]"
                  : "hover:bg-[var(--gs-surface-hover)]"
              }`}
            >
              <button
                type="button"
                data-testid={entry.testId}
                data-board-view={entry.dataBoardView}
                data-active={isActive ? "true" : undefined}
                data-unread={isBoardTab ? (unread ? "true" : "false") : undefined}
                onClick={() => handleSelectView(entry.view)}
                className={`flex h-full min-w-0 flex-1 items-center gap-2 px-1 text-left text-[12.5px] ${
                  isActive
                    ? "font-medium text-[var(--gs-text-strong)]"
                    : "text-[var(--gs-text)]"
                }`}
              >
                <StudioIcon
                  name={entry.icon}
                  size="sm"
                  className={
                    isActive
                      ? "shrink-0 text-[var(--gs-accent-text,var(--gs-accent))]"
                      : "shrink-0 text-[var(--gs-text-muted)]"
                  }
                />
                <span className="min-w-0 flex-1 truncate">{entry.label}</span>
              </button>
              {unread ? (
                <span
                  data-testid="project-view-unread-overview"
                  className="inline-flex shrink-0 items-center pr-1"
                >
                  <StatusDot tone="warning" size={6} />
                </span>
              ) : (
                <span className="shrink-0 pr-1.5 text-[11px] tabular-nums text-[var(--gs-text-subtle)]">
                  {count}
                </span>
              )}
            </div>
          );
        })}
      </nav>

      {/* 快捷筛选 */}
      <div className="flex flex-col gap-0.5">
        <div className="px-2 pb-1 text-[10.5px] font-medium text-[var(--gs-text-subtle)]">
          快捷筛选
        </div>
        {QUICK_FILTERS.map((qf) => {
          const active = filterState.quickFilter === qf.key;
          const count = data.quickFilterCounts[qf.key];
          return (
            <button
              key={qf.key}
              type="button"
              data-testid={`board-quick-filter-${qf.key}`}
              data-active={active ? "true" : undefined}
              onClick={() => handleQuickFilter(qf.key)}
              className={`flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] transition-colors ${
                active
                  ? "bg-[var(--gs-accent-soft)] font-medium text-[var(--gs-text-strong)]"
                  : "text-[var(--gs-text)] hover:bg-[var(--gs-surface-hover)]"
              }`}
            >
              <StudioIcon name={qf.icon} size="xs" className="shrink-0 text-[var(--gs-text-muted)]" />
              <span className="min-w-0 flex-1 truncate">{qf.label}</span>
              {qf.key === "needs_you" && count > 0 ? (
                <StatusDot tone="warning" size={5} />
              ) : null}
              <span className="shrink-0 text-[11px] tabular-nums text-[var(--gs-text-subtle)]">
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* 阶段与里程碑 */}
      {data.phases.length > 0 ? (
        <div className="flex flex-col gap-1">
          <div className="px-2 text-[10.5px] font-medium text-[var(--gs-text-subtle)]">
            阶段与里程碑
          </div>
          {data.phases.slice(0, 5).map((ph) => {
            const active = filterState.phaseFilter === ph.name;
            return (
              <button
                key={ph.name}
                type="button"
                data-testid={`board-sidebar-phase-${ph.name}`}
                onClick={() => handlePhaseSelect(ph.name)}
                className={`flex flex-col items-stretch overflow-hidden gap-1 rounded-md px-2 py-1.5 text-left transition-colors ${
                  active
                    ? "bg-[var(--gs-accent-soft)]"
                    : "hover:bg-[var(--gs-surface-hover)]"
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[11.5px]">
                  <span className="truncate font-medium text-[var(--gs-text)]">
                    {ph.name}
                  </span>
                  <span className="shrink-0 tabular-nums text-[10.5px] text-[var(--gs-text-subtle)]">
                    {ph.progressPct}%
                  </span>
                </div>
                <ProgressBar value={ph.progressPct} size="sm" tone="accent" label={ph.name} />
              </button>
            );
          })}
        </div>
      ) : null}

      {/* 项目资料 */}
      <nav aria-label="项目资料导航" className="flex flex-col gap-0.5">
        <div className="px-2 pb-1 text-[10.5px] font-medium text-[var(--gs-text-subtle)]">
          项目资料
        </div>
        {(
          [
            { mode: "reports", label: "任务报告", icon: "file-text", testId: "project-view-tab-reports" },
            { mode: "knowledge", label: "项目 Wiki", icon: "book-open", testId: "project-view-tab-kb" },
            { mode: "skills", label: "能力与插件", icon: "sliders", testId: "project-view-tab-skills" },
          ] as const
        ).map((item) => {
          const isActive = projectViewMode === item.mode;
          const unread = studio?.isProjectSubviewUnread?.(project.id, item.mode) ?? false;
          return (
            <div
              key={item.mode}
              className={`flex h-8 w-full items-center gap-1 rounded-md px-1 transition-colors ${
                isActive ? "bg-[var(--gs-accent-soft)]" : "hover:bg-[var(--gs-surface-hover)]"
              }`}
            >
              <button
                type="button"
                data-testid={item.testId}
                data-active={isActive ? "true" : undefined}
                data-unread={unread ? "true" : "false"}
                onClick={() => openAssetSubview(item.mode)}
                className={`flex h-full min-w-0 flex-1 items-center gap-2 px-1 text-left text-[12.5px] ${
                  isActive ? "font-medium text-[var(--gs-text-strong)]" : "text-[var(--gs-text)]"
                }`}
              >
                <StudioIcon name={item.icon} size="sm" className="shrink-0 text-[var(--gs-text-muted)]" />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
              </button>
              {unread ? (
                <span
                  data-testid={`project-view-unread-${item.mode}`}
                  className="inline-flex shrink-0 items-center pr-1"
                >
                  <StatusDot tone="warning" size={6} />
                </span>
              ) : null}
            </div>
          );
        })}

        <button
          type="button"
          data-testid="board-sidebar-asset-preview"
          onClick={openPreviewDock}
          className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[12.5px] text-[var(--gs-text)] transition-colors hover:bg-[var(--gs-surface-hover)]"
        >
          <StudioIcon name="gamepad" size="sm" className="shrink-0 text-[var(--gs-text-muted)]" />
          <span className="min-w-0 flex-1 truncate">游戏预览</span>
        </button>

        <button
          type="button"
          data-testid="project-view-tab-team"
          data-active={projectViewMode === "team" && activeTeamSection !== "costs" ? "true" : undefined}
          onClick={() => openAssetSubview("team")}
          className={`flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[12.5px] transition-colors ${
            projectViewMode === "team" && activeTeamSection !== "costs"
              ? "bg-[var(--gs-accent-soft)] font-medium text-[var(--gs-text-strong)]"
              : "text-[var(--gs-text)] hover:bg-[var(--gs-surface-hover)]"
          }`}
        >
          <StudioIcon name="users" size="sm" className="shrink-0 text-[var(--gs-text-muted)]" />
          <span className="min-w-0 flex-1 truncate">成员与权限</span>
        </button>

        <button
          type="button"
          data-testid="board-sidebar-asset-turns-cost"
          data-active={projectViewMode === "team" && activeTeamSection === "costs" ? "true" : undefined}
          onClick={openTurnsCostView}
          className={`flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[12.5px] transition-colors ${
            projectViewMode === "team" && activeTeamSection === "costs"
              ? "bg-[var(--gs-accent-soft)] font-medium text-[var(--gs-text-strong)]"
              : "text-[var(--gs-text)] hover:bg-[var(--gs-surface-hover)]"
          }`}
        >
          <StudioIcon name="activity" size="sm" className="shrink-0 text-[var(--gs-text-muted)]" />
          <span className="min-w-0 flex-1 truncate">回合与成本</span>
        </button>
      </nav>

      {/* 底部新建工作项 */}
      <div className="mt-auto pt-2">
        <Button
          variant="primary"
          size="md"
          fullWidth
          leadingIcon="plus"
          testId="board-sidebar-create-work-item"
          onClick={() => requestBoardCreateWorkItem(project.id)}
        >
          新建工作项
        </Button>
      </div>
    </div>
  );
}
