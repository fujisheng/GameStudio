import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ProjectOrgMember, WorkItem } from "@gamestudio/protocol";
import { api, type ProjectDispatchState } from "../../../lib/api";
import { lazyWithRetry } from "../../../lib/lazy-with-retry";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import {
  clearProjectOverviewCache,
  useBoardFilterState,
} from "../../../lib/v3/use-project-overview-data";
import type { BoardView } from "../../../lib/v3/workspace-state";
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

  const activeBoardTabLabel =
    MOBILE_BOARD_SUBTABS.find((t) => t.value === effectiveBoardView)?.label ?? "概览";

  const handleSelectBoardView = (nextView: BoardView) => {
    if (nextView === "overview") {
      v3?.setBoardView("overview");
      studio.setProjectViewMode("overview");
    } else {
      v3?.setBoardView(nextView);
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
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden bg-[var(--page-canvas,var(--gs-surface))]"
    >
      {/* Desktop (>=1024) 48px PageHeader with breadcrumb + 5-view segmented switcher */}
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
          <span className="shrink-0 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
            {activeBoardTabLabel}
          </span>
        </div>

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

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            data-testid="board-header-preview-btn"
            onClick={handleOpenPreview}
            className="gs-btn-ghost inline-flex h-7 items-center gap-1 rounded-[7px] px-2 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] transition hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
          >
            <StudioIcon name="play" size="xs" />
            <span>预览</span>
          </button>
          <button
            type="button"
            data-testid="board-header-create-btn"
            onClick={() => setCreateModalOpen(true)}
            className="inline-flex h-7 items-center gap-1 rounded-[7px] bg-[var(--primary,var(--gs-accent))] px-2.5 text-[12px] font-medium text-[var(--primary-foreground,var(--gs-accent-fg))] transition hover:opacity-90"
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
        className="gs-v3-no-scrollbar flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-[var(--gs-border)] bg-[var(--gs-surface)] px-3 py-2 lg:hidden"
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
              className={`h-7 shrink-0 rounded-full border px-3 text-[12px] font-medium transition-colors ${
                isActive
                  ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] text-[var(--gs-text-strong)]"
                  : "border-[var(--gs-border)] bg-[var(--gs-surface)] text-[var(--gs-text-muted)]"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      {effectiveBoardView === "overview" ? (
        <Suspense fallback={<div className="flex-1 min-h-0" aria-busy="true" />}>
          <ProjectOverviewHome
            project={project}
            onOpenWorkItem={handleOpenWorkItem}
            onCreateWorkItem={() => setCreateModalOpen(true)}
          />
        </Suspense>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col px-3 py-2.5 lg:px-4 lg:py-3">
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
              isJobCompletionUnread={(job) => studio.isCompletedJobUnread(project.id, job)}
              onMarkJobCompletionSeen={(job) => studio.markCompletedJobSeen(project.id, job)}
              onOpenWorkerChat={(jobId) => {
                studio.openWorkerLiveSession(jobId, {
                  projectId: project.id,
                  returnView: "board",
                });
              }}
              onSelectDagTask={(taskId) => studio.openTaskInspector(taskId)}
              onOpenKnowledgePath={(docPath) => studio.openKnowledgeDoc(docPath, project.id)}
              onBackToChat={() => studio.setProjectViewMode("comm")}
            />
          </Suspense>
        </div>
      )}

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
