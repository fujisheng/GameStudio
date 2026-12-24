import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import type { ProjectOrgMember, WorkItem } from "@gamestudio/protocol";
import { api, type ProjectDispatchState } from "../../../lib/api";
import { lazyWithRetry } from "../../../lib/lazy-with-retry";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import { EmptyState } from "../../ui/EmptyState";

const ProjectTaskKanbanBoard = lazyWithRetry(() =>
  import("../../ProjectTaskKanbanBoard").then((m) => ({
    default: m.ProjectTaskKanbanBoard,
  })),
);

/**
 * UI v3 看板模式占位包装（P1 包装既有 ProjectTaskKanbanBoard；P2 将替换为完整看板工作台）。
 */
export function ProjectBoardHome() {
  const studio = useOptionalStudio();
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

  const projectId = project?.id ?? "";
  const dispatchVersion = studio?.dispatchVersionByProject?.[projectId] ?? 0;
  const workItemsVersion = studio?.workItemsVersionByProject?.[projectId] ?? 0;
  const orgMembersVersion = studio?.orgMembersVersionByProject?.[projectId] ?? 0;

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

  if (!project || !studio) {
    return (
      <div
        data-testid="v3-project-board-empty"
        className="flex h-full min-h-0 flex-1 items-center justify-center bg-[var(--gs-bg)]"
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

  const dagTasks = studio.dagByProject?.[project.id]?.tasks ?? [];
  const rawJobs = dispatchState?.jobs ?? [];
  const liveWorkerActivityByTicketId = studio.liveWorkerActivityByTicketId;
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

  return (
    <div
      data-testid="v3-project-board-home"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden bg-[var(--gs-bg)] px-4 py-3"
    >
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
          onRefreshWorkItems={loadData}
          onOpenWorkItem={(itemId) => {
            rightDockActions?.openRightDockPane({
              kind: "work_item",
              payload: { projectId: project.id, itemId },
            });
          }}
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
          onRefreshNow={() => void loadData()}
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
  );
}
