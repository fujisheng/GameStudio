import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import type { Project, WorkItem } from "@gamestudio/protocol";
import { api, type TaskReportRecord, type WorkerJob } from "../../../../lib/api";
import { lazyWithRetry } from "../../../../lib/lazy-with-retry";
import {
  mobileNavStackActions,
  useMobileNavStack,
} from "../../../../lib/mobile-navigation";
import { formatWorkItemKey } from "../../../../lib/v3/key-tasks";
import { resolveWorkItemAssigneeDisplay } from "../../../../lib/work-item-assignee";
import { useScopedWorkItems } from "../../../../lib/v3/use-scoped-work-items";
import { StudioIcon } from "../../../icons";
import { EmptyState } from "../../../ui/EmptyState";
import { StudioSelect } from "../../../ui/StudioSelect";
import { TaskStatusRingIcon } from "../../shared/TaskStatusRingIcon";
import {
  deriveWorkItemLifecycle,
  mapLifecycleStageToColumn,
} from "../../board/BoardKanbanView";

const LazyWorkItemDetailCanvas = lazy(() =>
  import("../../board/WorkItemDetailCanvas").then((m) => ({
    default: m.WorkItemDetailCanvas,
  })),
);

const LazyWorkStandaloneReportView = lazyWithRetry(() =>
  import("../../board/WorkStandaloneReportView").then((m) => ({
    default: m.WorkStandaloneReportView,
  })),
);

type TaskStatusFilter =
  | "all"
  | "executing"
  | "reviewing"
  | "backlog"
  | "completed"
  | "blocked"
  | "unlinked_reports";

const STATUS_FILTER_OPTIONS: ReadonlyArray<{
  value: TaskStatusFilter;
  label: string;
}> = [
  { value: "all", label: "全部" },
  { value: "executing", label: "进行中" },
  { value: "reviewing", label: "待审阅" },
  { value: "backlog", label: "待办" },
  { value: "completed", label: "已完成" },
  { value: "blocked", label: "阻塞" },
  { value: "unlinked_reports", label: "个人会话产出" },
];

const GROUP_ORDER: ReadonlyArray<{
  key: "executing" | "reviewing" | "blocked" | "backlog" | "completed";
  label: string;
}> = [
  { key: "executing", label: "进行中" },
  { key: "reviewing", label: "待审阅" },
  { key: "blocked", label: "阻塞" },
  { key: "backlog", label: "待办" },
  { key: "completed", label: "已完成" },
];

const PRIORITY_LABEL: Readonly<Record<string, string>> = {
  p0: "P0",
  p1: "P1",
  p2: "P2",
  p3: "P3",
};

export interface MobileWorkbenchTasksTabProps {
  project: Project;
}

export function MobileWorkbenchTasksTab({ project }: MobileWorkbenchTasksTabProps) {
  const mobileNavStack = useMobileNavStack();
  const scope = useMemo(() => ({ kind: "project" as const, projectId: project.id }), [project.id]);
  const projectsArr = useMemo(() => [project], [project]);
  const scoped = useScopedWorkItems(scope, projectsArr);

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<TaskStatusFilter>("all");
  const [reports, setReports] = useState<TaskReportRecord[]>([]);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const detailPushedRef = useRef(false);
  const observedDetailTrueRef = useRef(false);

  const workItems = useMemo(
    () =>
      (scoped.workItemsByProject.get(project.id) ?? []).filter(
        (item) => item.archivedAt == null,
      ),
    [project.id, scoped.workItemsByProject],
  );
  const jobs = useMemo(
    () => scoped.jobsByProject.get(project.id) ?? [],
    [project.id, scoped.jobsByProject],
  );
  const members = useMemo(
    () => scoped.membersByProject.get(project.id) ?? [],
    [project.id, scoped.membersByProject],
  );

  const linkedJobsByWorkItemId = useMemo(() => {
    const map = new Map<string, WorkerJob[]>();
    for (const job of jobs) {
      if (!job.itemId) continue;
      const list = map.get(job.itemId) ?? [];
      list.push(job);
      map.set(job.itemId, list);
    }
    return map;
  }, [jobs]);

  const memberById = useMemo(() => {
    const map = new Map<string, (typeof members)[number]>();
    for (const m of members) {
      map.set(m.memberId, m);
    }
    return map;
  }, [members]);

  const memberNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of members) {
      map.set(m.memberId, m.displayName);
    }
    return map;
  }, [members]);

  useEffect(() => {
    if (typeof api.listProjectTaskReports !== "function") return;
    let cancelled = false;
    void api
      .listProjectTaskReports(project.id)
      .then((res) => {
        if (!cancelled && Array.isArray(res?.reports)) {
          setReports(res.reports);
        }
      })
      .catch(() => {
        // ignore optional report load failure
      });
    return () => {
      cancelled = true;
    };
  }, [project.id]);

  // Bidirectional sync with Phase A push stack
  useEffect(() => {
    if (mobileNavStack.projectDetailOpen) {
      observedDetailTrueRef.current = true;
      return;
    }
    if (
      detailPushedRef.current &&
      observedDetailTrueRef.current &&
      (selectedItemId != null || selectedReportId != null)
    ) {
      detailPushedRef.current = false;
      observedDetailTrueRef.current = false;
      setSelectedItemId(null);
      setSelectedReportId(null);
    }
  }, [mobileNavStack.projectDetailOpen, selectedItemId, selectedReportId]);

  useEffect(() => {
    return () => {
      if (detailPushedRef.current) {
        detailPushedRef.current = false;
        observedDetailTrueRef.current = false;
        mobileNavStackActions.setProjectDetailOpen(false);
      }
    };
  }, []);

  const openTaskDetail = (itemId: string) => {
    detailPushedRef.current = true;
    observedDetailTrueRef.current = false;
    setSelectedReportId(null);
    setSelectedItemId(itemId);
    mobileNavStackActions.setProjectDetailOpen(true);
  };

  const openReportDetail = (taskId: string) => {
    detailPushedRef.current = true;
    observedDetailTrueRef.current = false;
    setSelectedItemId(null);
    setSelectedReportId(taskId);
    mobileNavStackActions.setProjectDetailOpen(true);
  };

  const closeDetail = () => {
    detailPushedRef.current = false;
    observedDetailTrueRef.current = false;
    setSelectedItemId(null);
    setSelectedReportId(null);
    mobileNavStackActions.setProjectDetailOpen(false);
  };

  const queryLower = searchQuery.trim().toLowerCase();

  const unlinkedReports = useMemo(
    () =>
      reports.filter((rep) => {
        if (rep.workItemId) return false;
        if (!queryLower) return true;
        return `${rep.title} ${rep.executiveSummary ?? ""} ${rep.roleLabel ?? ""}`
          .toLowerCase()
          .includes(queryLower);
      }),
    [queryLower, reports],
  );

  const groupedItems = useMemo(() => {
    const buckets: Record<
      "executing" | "reviewing" | "blocked" | "backlog" | "completed",
      WorkItem[]
    > = {
      executing: [],
      reviewing: [],
      blocked: [],
      backlog: [],
      completed: [],
    };

    for (const item of workItems) {
      if (queryLower) {
        const key = formatWorkItemKey(item).toLowerCase();
        const assignee = item.assigneeMemberId
          ? (memberNameById.get(item.assigneeMemberId) ?? "")
          : "";
        const hay = `${key} ${item.title} ${assignee} ${item.phaseName ?? ""}`.toLowerCase();
        if (!hay.includes(queryLower)) continue;
      }

      const derived = deriveWorkItemLifecycle(item, linkedJobsByWorkItemId.get(item.id));
      const isBlocked =
        item.status === "blocked" ||
        derived.exception === "blocked" ||
        derived.exception === "failed";

      if (statusFilter === "blocked") {
        if (isBlocked) buckets.blocked.push(item);
        continue;
      }
      if (statusFilter === "unlinked_reports") {
        continue;
      }
      if (isBlocked && statusFilter === "all") {
        buckets.blocked.push(item);
        continue;
      }
      const col = mapLifecycleStageToColumn(derived.stage);
      if (statusFilter !== "all" && col !== statusFilter) continue;
      buckets[col].push(item);
    }

    return buckets;
  }, [linkedJobsByWorkItemId, memberNameById, queryLower, statusFilter, workItems]);

  if (selectedItemId) {
    return (
      <div
        data-testid="mobile-task-detail-view"
        className="gs-mob-wb-detail-host"
      >
        <Suspense
          fallback={
            <div className="flex flex-1 items-center justify-center text-[12px] text-[var(--muted-foreground)]">
              正在加载任务详情…
            </div>
          }
        >
          <LazyWorkItemDetailCanvas
            project={project}
            itemId={selectedItemId}
            workItems={workItems}
            jobs={jobs}
            projectMembers={members}
            hideBackToBoard={false}
            backLabel="任务"
            backTestId="mobile-task-detail-back"
            onBackToBoard={closeDetail}
            onRefreshBoard={() => scoped.refreshProject(project.id)}
          />
        </Suspense>
      </div>
    );
  }

  if (selectedReportId) {
    return (
      <div
        data-testid="mobile-task-report-detail-view"
        className="gs-mob-wb-detail-host"
      >
        <Suspense
          fallback={
            <div className="flex flex-1 items-center justify-center text-[12px] text-[var(--muted-foreground)]">
              正在加载报告…
            </div>
          }
        >
          <LazyWorkStandaloneReportView
            project={project}
            workItems={workItems}
            jobs={jobs}
            standaloneReportId={selectedReportId}
            standaloneWorkView={null}
            hideBackToBoard={false}
            backLabel="任务"
            backTestId="mobile-task-detail-back"
            onBackToBoard={closeDetail}
            onOpenWorkItem={(itemId) => openTaskDetail(itemId)}
            onOpenStandaloneReport={(taskId) => openReportDetail(taskId)}
            onRefreshBoard={() => scoped.refreshProject(project.id)}
          />
        </Suspense>
      </div>
    );
  }

  const visibleGroups = GROUP_ORDER.filter((g) => groupedItems[g.key].length > 0);
  const totalTaskMatches = visibleGroups.reduce(
    (sum, g) => sum + groupedItems[g.key].length,
    0,
  );

  return (
    <div
      data-testid="mobile-workbench-tasks-tab"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-bg))]"
    >
      {/* Single search input + single status dropdown */}
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border,var(--gs-border))] bg-[var(--page-canvas,var(--gs-surface))] px-3 py-2">
        <div className="flex h-[40px] min-w-0 flex-1 items-center gap-2 rounded-[10px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3">
          <StudioIcon name="search" size="xs" tone="muted" className="shrink-0" />
          <input
            type="search"
            data-testid="mobile-tasks-search-input"
            value={searchQuery}
            onChange={(ev) => setSearchQuery(ev.target.value)}
            placeholder="搜索任务标题或编号…"
            className="min-w-0 flex-1 border-0 bg-transparent text-[16px] leading-[22px] text-[var(--foreground,var(--gs-text))] outline-none placeholder:text-[var(--faint-foreground,var(--gs-text-subtle))]"
          />
        </div>
        <div className="w-[120px] shrink-0">
          <StudioSelect
            ariaLabel="按状态筛选任务"
            testId="mobile-tasks-status-filter"
            value={statusFilter}
            onChange={(val) => setStatusFilter(val as TaskStatusFilter)}
            options={STATUS_FILTER_OPTIONS.map((opt) => ({
              value: opt.value,
              label: opt.label,
            }))}
            className="min-h-[40px] w-full"
          />
        </div>
      </div>

      {/* Grouped breathable task list (zero empty groups) */}
      <div className="flex flex-1 min-h-0 flex-col gap-4 overflow-y-auto overflow-x-hidden overscroll-contain px-3 py-3 pb-[max(20px,env(safe-area-inset-bottom,0px))]">
        {statusFilter === "unlinked_reports" ? (
          unlinkedReports.length === 0 ? (
            <EmptyState
              testId="mobile-tasks-empty"
              icon="file-text"
              title="暂无个人会话产出"
              description="通过「我的会话」发起的自由会话报告会汇总于此。"
            />
          ) : (
            <section
              data-testid="mobile-tasks-group-unlinked_reports"
              className="flex flex-col gap-1.5"
            >
              <div className="flex items-center justify-between px-1 text-[12px] font-semibold text-[var(--muted-foreground,var(--gs-text-muted))]">
                <span>个人会话产出</span>
                <span className="font-mono tabular-nums">{unlinkedReports.length}</span>
              </div>
              <div className="overflow-hidden gs-mob-elevated-card divide-y divide-[var(--border,var(--gs-border))]">
                {unlinkedReports.map((rep) => (
                  <button
                    key={rep.taskId}
                    type="button"
                    data-testid={`mobile-unlinked-report-${rep.taskId}`}
                    onClick={() => openReportDetail(rep.taskId)}
                    className="flex min-h-[56px] w-full items-center gap-3 border-0 bg-transparent px-3.5 py-2.5 text-left active:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                  >
                    <StudioIcon name="file-text" size="sm" tone="muted" className="shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14px] font-medium leading-5 text-[var(--foreground,var(--gs-text-strong))]">
                        {rep.title}
                      </div>
                      <div className="mt-0.5 truncate text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
                        {rep.roleLabel || "交付报告"}
                        {rep.executiveSummary ? ` · ${rep.executiveSummary}` : ""}
                      </div>
                    </div>
                    <StudioIcon name="chevron-right" size="sm" tone="muted" className="shrink-0" />
                  </button>
                ))}
              </div>
            </section>
          )
        ) : totalTaskMatches === 0 ? (
          <EmptyState
            testId="mobile-tasks-empty"
            icon="clipboard-check"
            title={scoped.loading ? "正在加载任务…" : "暂无匹配任务"}
            description={
              searchQuery || statusFilter !== "all"
                ? "调整搜索关键词或状态筛选条件后再试。"
                : "该项目还没有工作项。"
            }
          />
        ) : (
          visibleGroups.map((group) => {
            const list = groupedItems[group.key];
            return (
              <section
                key={group.key}
                data-testid={`mobile-tasks-group-${group.key}`}
                className="flex flex-col gap-1.5"
              >
                <div className="flex items-center gap-2 px-1 text-[12px] font-semibold text-[var(--muted-foreground,var(--gs-text-muted))]">
                  <TaskStatusRingIcon
                    status={
                      group.key === "completed"
                        ? "done"
                        : group.key === "executing"
                          ? "in_progress"
                          : group.key === "reviewing"
                            ? "reviewing"
                            : group.key === "blocked"
                              ? "blocked"
                              : "backlog"
                    }
                    progress={group.key === "executing" ? 50 : undefined}
                    size={14}
                  />
                  <span>{group.label}</span>
                  <span className="font-mono tabular-nums opacity-80">{list.length}</span>
                </div>
                <div className="overflow-hidden gs-mob-elevated-card divide-y divide-[var(--border,var(--gs-border))]">
                  {list.map((item) => {
                    const resolvedAssignee = resolveWorkItemAssigneeDisplay(item, memberById, {
                      fallbackJobs: linkedJobsByWorkItemId.get(item.id),
                    });
                    const assigneeName = resolvedAssignee.displayName;
                    const priorityText = PRIORITY_LABEL[item.priority] ?? item.priority.toUpperCase();
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-testid={`mobile-task-row-${item.id}`}
                        onClick={() => openTaskDetail(item.id)}
                        className="flex min-h-[56px] w-full items-center gap-3 border-0 bg-transparent px-3.5 py-2.5 text-left active:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                      >
                        <TaskStatusRingIcon
                          status={group.key === "blocked" ? "blocked" : item.status}
                          lifecycleStage={item.lifecycleStage}
                          progress={item.effectiveProgress ?? item.progressPct}
                          size={14}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="line-clamp-2 text-[14px] font-medium leading-[20px] text-[var(--foreground,var(--gs-text-strong))]">
                            {item.title}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                            <span className="font-mono">{formatWorkItemKey(item)}</span>
                            <span aria-hidden="true" className="opacity-50">·</span>
                            <span>{priorityText}</span>
                            <span aria-hidden="true" className="opacity-50">·</span>
                            <span className="truncate">{assigneeName}</span>
                          </div>
                        </div>
                        <StudioIcon name="chevron-right" size="sm" tone="muted" className="shrink-0" />
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}
