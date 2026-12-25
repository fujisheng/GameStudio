import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ProjectOrgMember, WorkItem } from "@gamestudio/protocol";
import { api, type ProjectDispatchState } from "../../../lib/api";
import { lazyWithRetry } from "../../../lib/lazy-with-retry";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import {
  clearProjectOverviewCache,
  setBoardQuickFilter,
  useBoardFilterState,
} from "../../../lib/v3/use-project-overview-data";
import type { BoardView } from "../../../lib/v3/workspace-state";
import type {
  BoardBatchCleanupPayload,
  BoardDeleteOptions,
  BoardRestorePayload,
} from "../../ProjectTaskKanbanBoard";
import { EmptyState } from "../../ui/EmptyState";
import { StudioIcon } from "../../icons";

const MOBILE_BOARD_SUBTABS: ReadonlyArray<{
  value: BoardView;
  label: string;
}> = [
  { value: "overview", label: "概览" },
  { value: "kanban", label: "看板" },
  { value: "list", label: "列表" },
  { value: "gantt", label: "甘特" },
  { value: "dependency", label: "依赖" },
];

const ProjectOverviewHome = lazyWithRetry(() =>
  import("./ProjectOverviewHome").then((m) => ({
    default: m.ProjectOverviewHome,
  })),
);

const WorkItemCreateModal = lazyWithRetry(() =>
  import("../../board/WorkItemCreateModal").then((m) => ({
    default: m.WorkItemCreateModal,
  })),
);

const ProjectTaskKanbanBoard = lazyWithRetry(() =>
  import("../../ProjectTaskKanbanBoard").then((m) => ({
    default: m.ProjectTaskKanbanBoard,
  })),
);

/**
 * UI v3 看板模式主页：
 * - boardView === "overview"（默认）→ ProjectOverviewHome（项目概览 + 重点任务）
 * - kanban / list / gantt / dependency → ProjectTaskKanbanBoard（驱动对应视图）
 * - 全局集中托管 WorkItemCreateModal，响应概览/侧栏「新建工作项」动作
 */
export function ProjectBoardHome() {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const rightDockActions = useOptionalRightDockActions();
  const project = useMemo(() => {
    if (!studio) return null;
    if (studio.selectedProjectId === "all") return null;
    return studio.projects.find((p) => p.id === studio.selectedProjectId) ?? null;
  }, [studio]);

  const [dispatchState, setDispatchState] = useState<ProjectDispatchState | null>(null);
  const [workItems, setWorkItems] = useState<WorkItem[]>([]);
  const [projectMembers, setProjectMembers] = useState<ProjectOrgMember[]>([]);
  const [loading, setLoading] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [createModalOpen, setCreateModalOpen] = useState(false);

  const projectId = project?.id ?? "";
  const dispatchVersion = studio?.dispatchVersionByProject?.[projectId] ?? 0;
  const workItemsVersion = studio?.workItemsVersionByProject?.[projectId] ?? 0;
  const orgMembersVersion = studio?.orgMembersVersionByProject?.[projectId] ?? 0;
  const boardView = v3?.boardView ?? "overview";
  const effectiveBoardView =
    boardView === "overview" && studio?.projectViewMode === "board"
      ? "kanban"
      : boardView;
  const filterState = useBoardFilterState(projectId);
  const lastCreateSeqRef = useRef(filterState.createRequestSeq);

  useEffect(() => {
    if (filterState.createRequestSeq > lastCreateSeqRef.current) {
      lastCreateSeqRef.current = filterState.createRequestSeq;
      setCreateModalOpen(true);
    }
  }, [filterState.createRequestSeq]);

  const loadData = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    try {
      const [dispatchRes, wiRes, membersRes] = await Promise.allSettled([
        api.getProjectDispatch(projectId),
        api.listWorkItems(projectId),
        api.listProjectOrgMembers(projectId),
      ]);
      if (dispatchRes.status === "fulfilled") {
        setDispatchState(dispatchRes.value);
      }
      if (wiRes.status === "fulfilled" && Array.isArray(wiRes.value?.items)) {
        setWorkItems(wiRes.value.items);
      }
      if (membersRes.status === "fulfilled" && Array.isArray(membersRes.value?.members)) {
        setProjectMembers(membersRes.value.members);
      }
      setLastUpdatedAt(Date.now());
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    if (!projectId) {
      setDispatchState(null);
      setWorkItems([]);
      setProjectMembers([]);
      return;
    }
    void loadData();
  }, [projectId, dispatchVersion, workItemsVersion, orgMembersVersion, loadData]);

  useEffect(() => {
    if (!autoRefresh || !projectId) return;
    const timer = window.setInterval(() => {
      void loadData();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, loadData, projectId]);

  const handleOpenWorkItem = useCallback(
    (itemId: string) => {
      if (!project) return;
      rightDockActions?.openRightDockPane({
        kind: "work_item",
        payload: { projectId: project.id, itemId },
      });
    },
    [project, rightDockActions],
  );

  const handleWorkItemCreated = useCallback(() => {
    if (!projectId) return;
    clearProjectOverviewCache(projectId);
    studio?.bumpWorkItemsVersion?.(projectId);
    void loadData();
  }, [loadData, projectId, studio]);

  const handleDeleteJob = useCallback(
    async (jobId: string, options: BoardDeleteOptions) => {
      if (!projectId || typeof api.archiveDispatchWorker !== "function") return;
      await api.archiveDispatchWorker(projectId, jobId, options);
      clearProjectOverviewCache(projectId);
      studio?.bumpProjectDispatchVersion?.(projectId);
      await loadData();
    },
    [loadData, projectId, studio],
  );

  const handleDeleteDagTask = useCallback(
    async (taskId: string, options: BoardDeleteOptions) => {
      if (!projectId || typeof api.archiveDagTask !== "function") return;
      await api.archiveDagTask(taskId, options);
      clearProjectOverviewCache(projectId);
      await studio?.refreshProjectDag?.(projectId);
      await loadData();
    },
    [loadData, projectId, studio],
  );

  const handleBatchCleanup = useCallback(
    async (payload: BoardBatchCleanupPayload) => {
      if (!projectId || typeof api.batchCleanupBoardItems !== "function") {
        return {
          cleanedJobIds: [],
          cleanedDagTaskIds: [],
          skippedJobIds: [],
          skippedDagTaskIds: [],
          failedItems: [],
        };
      }
      const res = await api.batchCleanupBoardItems(projectId, payload);
      clearProjectOverviewCache(projectId);
      studio?.bumpProjectDispatchVersion?.(projectId);
      await loadData();
      return res;
    },
    [loadData, projectId, studio],
  );

  const handleRestoreBoardItems = useCallback(
    async (payload: BoardRestorePayload) => {
      if (!projectId || typeof api.batchRestoreBoardItems !== "function") return;
      await api.batchRestoreBoardItems(projectId, payload);
      clearProjectOverviewCache(projectId);
      studio?.bumpProjectDispatchVersion?.(projectId);
      await loadData();
    },
    [loadData, projectId, studio],
  );

  const handleLoadArchivedBoardItems = useCallback(async () => {
    if (!projectId || typeof api.listArchivedBoardItems !== "function") {
      return { jobs: [], dagTasks: [] };
    }
    return api.listArchivedBoardItems(projectId);
  }, [projectId]);

  const dagTasks = project && studio ? (studio.dagByProject?.[project.id]?.tasks ?? []) : [];
  const rawJobs = dispatchState?.jobs ?? [];
  const liveWorkerActivityByTicketId = studio?.liveWorkerActivityByTicketId;
  const jobs = useMemo(
    () =>
      rawJobs.map((job) => {
        const isLive =
          job.status === "queued" ||
          job.status === "starting" ||
          job.status === "running" ||
          job.status === "needs_input";
        if (!isLive) return job;
        const snap = liveWorkerActivityByTicketId?.[job.id];
        if (!snap || snap.projectId !== job.projectId) return job;
        if (
          job.liveActivity &&
          job.liveActivity.lastEventAt > snap.activity.lastEventAt
        ) {
          return job;
        }
        return {
          ...job,
          liveActivity: snap.activity,
        };
      }),
    [rawJobs, liveWorkerActivityByTicketId],
  );

  const quickNeedsYouCount = useMemo(
    () =>
      workItems.filter((w) => w.archivedAt == null && w.status === "needs_you").length +
      jobs.filter((j) => j.status === "needs_input").length,
    [workItems, jobs],
  );

  const quickRunningCount = useMemo(
    () =>
      workItems.filter((w) => w.archivedAt == null && w.status === "in_progress").length +
      jobs.filter((j) => j.status === "running" || j.status === "starting").length,
    [workItems, jobs],
  );

  if (!project || !studio) {
    return (
      <div
        data-testid="v3-project-board-empty"
        className="flex h-full min-h-0 flex-1 items-center justify-center bg-[var(--gs-surface)]"
      >
        <EmptyState
          icon="kanban"
          title="尚未选择项目"
          description="从左侧项目栏选择一个项目，或前往全局总览查看所有项目进度。"
          primaryAction={{
            label: "前往全局总览",
            onClick: () => studio?.setActiveTab("global_board"),
          }}
        />
      </div>
    );
  }

  const handleSelectBoardView = (nextView: BoardView) => {
    if (nextView === "overview") {
      v3?.setBoardView("overview");
      studio.setProjectViewMode("overview");
    } else {
      v3?.setBoardView(nextView);
    }
  };

  const handleSelectQuickFilter = (target: "all" | "needs_you" | "running") => {
    if (target === "all") {
      if (filterState.quickFilter !== "none") {
        setBoardQuickFilter(project.id, filterState.quickFilter);
      }
      return;
    }
    if (filterState.quickFilter !== target) {
      setBoardQuickFilter(project.id, target);
    }
  };

  const handleOpenPreview = () => {
    rightDockActions?.openRightDockPane({
      kind: "game_preview",
      singletonKey: "game_preview",
      title: `预览 · ${project.name}`,
      payload: { projectId: project.id, mode: null },
    });
  };

  return (
    <div
      data-testid="v3-project-board-home"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
    >
      {/* Desktop (>=1024) 48px PageHeader: breadcrumb + 5-view switcher + quick filters + preview + single create CTA */}
      <header
        data-testid="board-page-header"
        className="gs-v2-page-header hidden lg:flex"
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))]">
            {project.name}
          </span>
          <span aria-hidden="true" className="text-[var(--faint-foreground,var(--gs-text-subtle))]">
            /
          </span>
          <span className="shrink-0 whitespace-nowrap text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
            任务看板
          </span>
        </div>

        <div className="flex min-w-0 shrink-0 items-center gap-2">
          <div
            role="tablist"
            aria-label="看板视图切换"
            data-testid="desktop-board-view-switcher"
            className="gs-v2-view-seg"
          >
            {MOBILE_BOARD_SUBTABS.map((tab) => {
              const isActive = effectiveBoardView === tab.value;
              return (
                <button
                  key={tab.value}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  data-testid={`board-view-switcher-${tab.value}`}
                  data-active={isActive ? "true" : "false"}
                  onClick={() => handleSelectBoardView(tab.value)}
                  className="gs-v2-view-seg-btn"
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <span
            aria-hidden="true"
            className="h-4 w-px shrink-0 bg-[var(--border,var(--gs-border))]"
          />

          <div
            role="group"
            aria-label="快捷筛选"
            data-testid="board-header-quick-filters"
            className="gs-v2-board-qfilter-group"
          >
            <button
              type="button"
              data-testid="board-quick-filter-all"
              data-active={filterState.quickFilter === "none" ? "true" : "false"}
              aria-pressed={filterState.quickFilter === "none"}
              onClick={() => handleSelectQuickFilter("all")}
              className="gs-v2-board-qfilter-pill"
            >
              全部
            </button>
            <button
              type="button"
              data-testid="board-quick-filter-needs_you"
              data-active={filterState.quickFilter === "needs_you" ? "true" : "false"}
              aria-pressed={filterState.quickFilter === "needs_you"}
              onClick={() => handleSelectQuickFilter("needs_you")}
              className="gs-v2-board-qfilter-pill"
            >
              <span>待我拍板</span>
              {quickNeedsYouCount > 0 ? (
                <span className="text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                  {quickNeedsYouCount}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              data-testid="board-quick-filter-running"
              data-active={filterState.quickFilter === "running" ? "true" : "false"}
              aria-pressed={filterState.quickFilter === "running"}
              onClick={() => handleSelectQuickFilter("running")}
              className="gs-v2-board-qfilter-pill"
            >
              <span>运行中</span>
              {quickRunningCount > 0 ? (
                <span className="text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                  {quickRunningCount}
                </span>
              ) : null}
            </button>
          </div>

          <span
            aria-hidden="true"
            className="h-4 w-px shrink-0 bg-[var(--border,var(--gs-border))]"
          />

          <button
            type="button"
            data-testid="board-header-preview-btn"
            onClick={handleOpenPreview}
            className="gs-ring-hairline inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[7px] bg-[var(--surface,var(--gs-surface))] px-2.5 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] transition hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
          >
            <StudioIcon name="play" size="xs" />
            <span>预览</span>
          </button>
          <button
            type="button"
            data-testid="board-header-create-btn"
            onClick={() => setCreateModalOpen(true)}
            className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-[7px] bg-[var(--primary,var(--gs-accent))] px-2.5 text-[12px] font-medium text-[var(--primary-foreground,var(--gs-accent-fg))] transition hover:opacity-90"
          >
            <StudioIcon name="plus" size="xs" />
            <span>新建任务</span>
          </button>
        </div>
      </header>

      {/* Mobile (<1024) 5-view board subtabs */}
      <nav
        aria-label="看板视图切换"
        data-testid="mobile-board-subtabs"
        className="gs-v3-no-scrollbar gs-hairline-b flex shrink-0 items-center gap-1.5 overflow-x-auto bg-[var(--page-canvas,var(--gs-surface))] px-3 py-2 lg:hidden"
      >
        {MOBILE_BOARD_SUBTABS.map((tab) => {
          const isActive = effectiveBoardView === tab.value;
          return (
            <button
              key={tab.value}
              type="button"
              data-testid={`mobile-board-tab-${tab.value}`}
              data-active={isActive ? "true" : "false"}
              aria-current={isActive ? "page" : undefined}
              onClick={() => handleSelectBoardView(tab.value)}
              className={`h-7 shrink-0 rounded-full px-3 text-[12px] font-medium transition-colors ${
                isActive
                  ? "gs-ring-hairline bg-[var(--surface-selected,var(--gs-accent-soft))] text-[var(--foreground,var(--gs-text-strong))]"
                  : "text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden">
        {effectiveBoardView === "overview" ? (
          <Suspense fallback={<div className="flex-1 min-h-0" aria-busy="true" />}>
            <ProjectOverviewHome
              project={project}
              onOpenWorkItem={handleOpenWorkItem}
              onCreateWorkItem={() => setCreateModalOpen(true)}
              embeddedInBoardShell
              quickFilter={filterState.quickFilter}
            />
          </Suspense>
        ) : (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col px-3 py-2.5 lg:px-4 lg:py-3">
            <Suspense fallback={<div className="flex-1 min-h-0" aria-busy="true" />}>
              <ProjectTaskKanbanBoard
                projectId={project.id}
                projectName={project.name}
                jobs={jobs}
                dagTasks={dagTasks}
                workItems={workItems}
                projectMembers={projectMembers}
                currentMemberId={studio.currentMemberId}
                orgFeatureFlags={studio.orgFeatureFlags}
                hostedInPageHeader
                onOpenCreateWorkItem={() => setCreateModalOpen(true)}
                onRefreshWorkItems={() => {
                  clearProjectOverviewCache(project.id);
                  return loadData();
                }}
                onOpenWorkItem={handleOpenWorkItem}
                archivedJobsCount={
                  (dispatchState?.archivedJobsCount ?? 0) +
                  (dispatchState?.archivedDagTasksCount ?? 0)
                }
                threadStatus={dispatchState?.thread?.status ?? "idle"}
                loading={loading}
                autoRefresh={autoRefresh}
                onToggleAutoRefresh={() => setAutoRefresh((v) => !v)}
                refreshIntervalSec={15}
                lastUpdatedAt={lastUpdatedAt}
                onRefreshNow={() => {
                  clearProjectOverviewCache(project.id);
                  void loadData();
                }}
                onSelectJob={(jobId) => {
                  const matched = jobs.find((item) => item.id === jobId);
                  if (matched) {
                    studio.markCompletedJobSeen(project.id, matched);
                  }
                  studio.openExecutionDrawer("report", jobId, matched?.dispatchMessageId ?? null);
                }}
                onDeleteJob={handleDeleteJob}
                onDeleteDagTask={handleDeleteDagTask}
                onBatchCleanup={handleBatchCleanup}
                onRestoreItems={handleRestoreBoardItems}
                onLoadArchivedItems={handleLoadArchivedBoardItems}
                isJobCompletionUnread={(job) => studio.isCompletedJobUnread(project.id, job)}
                onMarkJobCompletionSeen={(job) => studio.markCompletedJobSeen(project.id, job)}
                onOpenWorkerChat={(jobId) => {
                  studio.openWorkerLiveSession(jobId, {
                    projectId: project.id,
                    returnView: "overview",
                  });
                }}
                onSelectDagTask={(taskId) => studio.openTaskInspector(taskId)}
                onOpenKnowledgePath={(docPath) => studio.openKnowledgeDoc(docPath, project.id)}
                onBackToChat={() => studio.setProjectViewMode("comm")}
              />
            </Suspense>
          </div>
        )}
      </div>

      {createModalOpen ? (
        <Suspense fallback={null}>
          <WorkItemCreateModal
            projectId={project.id}
            members={projectMembers}
            currentMemberId={studio.currentMemberId}
            onClose={() => setCreateModalOpen(false)}
            onCreated={handleWorkItemCreated}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
