import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { lazyWithRetry } from "../lib/lazy-with-retry";
import { StudioIcon } from "./icons";
import { MediaLightbox } from "./media";
import { QuietTabs } from "./ui/QuietTabs";
import { StatusDot, type StatusDotTone } from "./ui/StatusDot";
import { StatusSignalIndicator } from "./ui/StatusSignalIndicator";
import { StudioHelpTip } from "./ui/StudioHelpTip";
import { StudioSelect } from "./ui/StudioSelect";
import { PriorityMicroText, WorkItemCard } from "./board/WorkItemCard";
import { WorkItemCreateModal } from "./board/WorkItemCreateModal";
import { ProjectBoardListView } from "./board/ProjectBoardListView";
import {
  KANBAN_LIFECYCLE_COLUMNS,
  deriveWorkItemLifecycle,
  mapDagTaskToLifecycleColumn,
  mapJobToLifecycleColumn,
  mapWorkItemToLifecycleColumn,
  sortLifecycleColumnWorkItems,
  type KanbanLifecycleColumnKey,
} from "./v3/board/BoardKanbanView";

const LazyProjectBoardGanttView = lazyWithRetry(() =>
  import("./board/ProjectBoardGanttView").then((m) => ({
    default: m.ProjectBoardGanttView,
  })),
);
const LazyBoardDependencyView = lazyWithRetry(() =>
  import("./v3/board/BoardDependencyView").then((m) => ({
    default: m.BoardDependencyView,
  })),
);
import { useOptionalWorkspaceV3 } from "../lib/v3/workspace-context";
import {
  clearBoardSidebarFilters,
  setBoardDependencyOptions,
  setBoardGanttOptions,
  setBoardPhaseFilter,
  useBoardFilterState,
} from "../lib/v3/use-project-overview-data";
import {
  MobileActionOverflowMenu,
  type MobileOverflowActionItem,
} from "./ui/MobileActionOverflowMenu";
import { resolveWorkerJobSignal } from "../lib/status-signals";
import { useScrollFeather } from "../lib/use-scroll-feather";
import { UI_HELP_COPY } from "../lib/ui-help-copy";
import type { MediaLightboxItem } from "../lib/media-viewer";
import { resolveMediaUrl } from "../lib/runtime";
import { buildMemberSelectOptions } from "../lib/member-display";
import { useOptionalStudio } from "../lib/store";
import {
  computeBatchCleanupCandidates,
  evaluateDagTaskStaleness,
  evaluateWorkerJobStaleness,
  groupCompletedByTimeBucket,
  projectBoardWorkEntries,
  type BatchCleanupPreset,
  type BoardTimelineResponse,
  type CompletedTimeBucketKey,
  type ProjectOrgMember,
  type Task,
  type TaskBoardDeleteMode,
  type TaskLifecycleStage,
  type TaskStalenessResult,
  type WorkItem,
  type WorkItemDependency,
  type WorkItemPriority,
  type WorkItemStatus,
} from "@gamestudio/protocol";
import {
  api,
  type DispatchThreadStatus,
  type WorkerJob,
  type WorkerJobStatus,
} from "../lib/api";
import { TASK_STATUS_LABELS } from "../lib/format";
import { formatLiveActivityHeadline } from "../lib/worker-stream-presenter";
import {
  DONE_VIRTUALIZE_THRESHOLD,
  buildVirtualDoneRows,
  formatRelativeTimeZh,
  formatShortTaskId,
  matchesDagTaskSearch,
  matchesJobSearch,
  sliceVirtualDoneRows,
  type DoneEntry,
} from "../lib/task-board";

type KanbanColumnKey = KanbanLifecycleColumnKey;
type BoardQuickFilter = "all" | "active" | "stale";
const DONE_PREVIEW_LIMIT = 5;

function getWorkItemRecency(item: WorkItem): number {
  return item.completedAt ?? item.updatedAt ?? item.createdAt ?? 0;
}

function getJobRecency(job: WorkerJob): number {
  return job.finishedAt ?? job.updatedAt ?? job.createdAt ?? 0;
}

function getDagTaskRecency(task: Task): number {
  return task.updatedAt ?? task.createdAt ?? 0;
}

export interface BoardDeleteOptions {
  mode: TaskBoardDeleteMode;
  reason?: string;
}

export interface BoardBatchCleanupPayload {
  jobIds: string[];
  dagTaskIds: string[];
  mode: TaskBoardDeleteMode;
  reason?: string;
}

export interface BoardBatchCleanupResult {
  cleanedJobIds: string[];
  cleanedDagTaskIds: string[];
  skippedJobIds?: string[];
  skippedDagTaskIds?: string[];
  failedItems?: Array<{ kind: "job" | "dag"; id: string; error: string }>;
}

export interface BoardRestorePayload {
  jobIds: string[];
  dagTaskIds: string[];
}

interface DeleteTargetState {
  kind: "job" | "dag";
  id: string;
  title: string;
  statusLabel: string;
  isActiveRunning: boolean;
  staleReason: string | null;
}

interface UndoBannerState {
  jobIds: string[];
  dagTaskIds: string[];
  label: string;
}

interface ProjectTaskKanbanBoardProps {
  projectId?: string;
  projectName: string;
  jobs: WorkerJob[];
  dagTasks: Task[];
  workItems?: WorkItem[];
  projectMembers?: ProjectOrgMember[];
  currentMemberId?: string | null;
  orgFeatureFlags?: {
    org_member_templates_v1: boolean;
    org_work_items_board_v1: boolean;
    org_gantt_view_v1: boolean;
  };
  hostedInPageHeader?: boolean;
  onOpenCreateWorkItem?: () => void;
  onRefreshWorkItems?: () => Promise<void> | void;
  onOpenWorkItem?: (itemId: string) => void;
  onOpenWorkItemInDock?: (itemId: string) => void;
  onOpenWorkItemReport?: (itemId: string) => void;
  onFocusNeedsYou?: (itemId: string) => void;
  onQuickDispatchWorkItem?: (item: WorkItem) => void;
  onOpenWorkItemDiscussion?: (item: WorkItem) => void;
  archivedJobsCount?: number;
  threadStatus: DispatchThreadStatus;
  loading: boolean;
  autoRefresh: boolean;
  onToggleAutoRefresh: () => void;
  refreshIntervalSec: number;
  lastUpdatedAt: number | null;
  onRefreshNow: () => void;
  onSelectJob: (jobId: string) => void;
  onOpenWorkerChat?: (jobId: string) => void;
  onStopJob?: (jobId: string) => void;
  onRetryJob?: (
    jobId: string,
    mode?: "incremental" | "escalate_t3" | "rollback_fresh",
  ) => void;
  onDeleteJob?: (jobId: string, options: BoardDeleteOptions) => Promise<void> | void;
  onDeleteDagTask?: (
    taskId: string,
    options: BoardDeleteOptions,
  ) => Promise<void> | void;
  onBatchCleanup?: (
    payload: BoardBatchCleanupPayload,
  ) => Promise<BoardBatchCleanupResult | void> | void;
  onRestoreItems?: (payload: BoardRestorePayload) => Promise<void> | void;
  onLoadArchivedItems?: () => Promise<{ jobs: WorkerJob[]; dagTasks: Task[] }>;
  onSelectDagTask?: (taskId: string) => void;
  onOpenKnowledgePath?: (path: string) => void;
  onBackToChat: () => void;
  isJobCompletionUnread?: (job: WorkerJob) => boolean;
  onMarkJobCompletionSeen?: (job: WorkerJob) => void;
}

const JOB_STATUS_META: Readonly<
  Record<
    WorkerJobStatus,
    { label: string; dotTone: StatusDotTone; textClass: string; dotClass: string; active?: boolean }
  >
> = {
  queued: {
    label: "排队中",
    dotTone: "neutral",
    textClass: "text-[var(--muted-foreground,var(--gs-text-muted))]",
    dotClass: resolveWorkerJobSignal("queued").dotClass,
  },
  starting: {
    label: "启动中",
    dotTone: "success",
    textClass: "text-[var(--success,var(--gs-success))]",
    dotClass: resolveWorkerJobSignal("starting").dotClass,
    active: true,
  },
  running: {
    label: "执行中",
    dotTone: "success",
    textClass: "text-[var(--success,var(--gs-success))]",
    dotClass: resolveWorkerJobSignal("running").dotClass,
    active: true,
  },
  needs_input: {
    label: "待你确认",
    dotTone: "warning",
    textClass: "text-[var(--warning,var(--gs-warning))]",
    dotClass: resolveWorkerJobSignal("needs_input").dotClass,
  },
  done: {
    label: "已完成",
    dotTone: "neutral",
    textClass: "text-[var(--muted-foreground,var(--gs-text-muted))]",
    dotClass: resolveWorkerJobSignal("done").dotClass,
  },
  failed: {
    label: "执行失败",
    dotTone: "danger",
    textClass: "text-[var(--destructive,var(--gs-danger))]",
    dotClass: resolveWorkerJobSignal("failed").dotClass,
  },
  stopped: {
    label: "已停止",
    dotTone: "neutral",
    textClass: "text-[var(--muted-foreground,var(--gs-text-muted))]",
    dotClass: resolveWorkerJobSignal("stopped").dotClass,
  },
};

const COLUMNS: ReadonlyArray<{
  key: KanbanColumnKey;
  title: string;
  accentStyle: string;
  emptyText: string;
  targetWorkItemStatus: WorkItemStatus;
  targetLifecycleStage: TaskLifecycleStage;
  allowCreate: boolean;
}> = KANBAN_LIFECYCLE_COLUMNS.map((col) => ({
  key: col.key,
  title: col.title,
  accentStyle:
    col.key === "executing"
      ? "var(--gs-accent)"
      : col.key === "reviewing"
        ? "var(--info, var(--gs-accent))"
        : col.key === "completed"
          ? "var(--gs-border)"
          : "var(--gs-border-strong)",
  emptyText:
    col.key === "backlog"
      ? "暂无待办任务"
      : col.key === "executing"
        ? "当前无进行中任务"
        : col.key === "reviewing"
          ? "暂无待审阅任务"
          : "尚无已完成任务",
  targetWorkItemStatus: col.targetWorkItemStatus,
  targetLifecycleStage: col.targetLifecycleStage,
  allowCreate: col.allowCreate,
}));

const CLEANUP_PRESETS: ReadonlyArray<{
  key: BatchCleanupPreset;
  label: string;
  desc: string;
}> = [
  {
    key: "stale_and_blocked",
    label: "过期与受阻/失败",
    desc: "含所有已过期、受阻、失败与已停止条目",
  },
  {
    key: "stale_only",
    label: "仅已过期",
    desc: "仅清理超过滞留阈值或前置失效的条目",
  },
  {
    key: "failed_and_stopped",
    label: "失败与已停止",
    desc: "仅清理失败、已停止或已取消条目",
  },
];

function formatDurationMs(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) {
    return `${sec}s`;
  }
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem > 0 ? `${min}m${rem}s` : `${min}m`;
}

function mapJobToColumn(job: WorkerJob): KanbanColumnKey {
  return mapJobToLifecycleColumn(job);
}

function mapDagTaskToColumn(status: Task["status"]): KanbanColumnKey {
  return mapDagTaskToLifecycleColumn(status);
}

function LiveJobElapsedLabel({
  job,
  fallbackNowMs,
}: {
  job: WorkerJob;
  fallbackNowMs: number;
}) {
  const isRunning = job.status === "running" || job.status === "starting";
  const [tickNowMs, setTickNowMs] = useState(() => fallbackNowMs);

  useEffect(() => {
    setTickNowMs(fallbackNowMs);
  }, [fallbackNowMs]);

  useEffect(() => {
    if (!isRunning) return;
    setTickNowMs(Date.now());
    const timer = setInterval(() => {
      setTickNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [isRunning]);

  return <span className="shrink-0">{formatJobElapsed(job, isRunning ? tickNowMs : fallbackNowMs)}</span>;
}

function formatJobElapsed(job: WorkerJob, nowMs: number): string {
  if (job.status === "queued") {
    return "排队等待";
  }
  const anchor = job.startedAt ?? job.createdAt;
  if (job.finishedAt) {
    return `耗时 ${formatDurationMs(job.finishedAt - anchor)}`;
  }
  if (job.status === "starting" || job.status === "running") {
    return `已运行 ${formatDurationMs(nowMs - anchor)}`;
  }
  return formatRelativeTimeZh(job.updatedAt || job.createdAt, nowMs);
}

function formatKanbanLivePhase(
  activity?: WorkerJob["liveActivity"],
  status?: WorkerJobStatus,
): string | null {
  const headline = formatLiveActivityHeadline(activity);
  if (headline) return headline;
  if (status === "queued") return "排队启动中";
  if (status === "starting") return "正在启动会话";
  if (status === "needs_input") return "等待你的确认";
  if (status === "running") return "执行推进中";
  return null;
}

export function ProjectTaskKanbanBoard({
  projectId,
  projectName,
  jobs,
  dagTasks,
  workItems = [],
  projectMembers = [],
  currentMemberId,
  orgFeatureFlags,
  hostedInPageHeader = false,
  onOpenCreateWorkItem,
  onRefreshWorkItems,
  onOpenWorkItem,
  onOpenWorkItemInDock,
  onOpenWorkItemReport,
  onFocusNeedsYou,
  onQuickDispatchWorkItem,
  onOpenWorkItemDiscussion,
  archivedJobsCount = 0,
  threadStatus,
  loading,
  onRefreshNow,
  onSelectJob,
  onOpenWorkerChat,
  onStopJob,
  onRetryJob,
  onDeleteJob,
  onDeleteDagTask,
  onBatchCleanup,
  onRestoreItems,
  onLoadArchivedItems,
  onSelectDagTask,
  onOpenKnowledgePath,
  onBackToChat,
  isJobCompletionUnread,
  onMarkJobCompletionSeen,
}: ProjectTaskKanbanBoardProps) {
  const studio = useOptionalStudio();
  const kanbanScrollWrapRef = useRef<HTMLDivElement | null>(null);
  const kanbanScrollRef = useRef<HTMLDivElement | null>(null);
  const [kanbanScrollEdges, setKanbanScrollEdges] = useState<{
    left: boolean;
    right: boolean;
  }>({ left: false, right: false });
  const syncKanbanScrollEdges = useCallback(() => {
    const el = kanbanScrollRef.current;
    if (!el) return;
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setKanbanScrollEdges((prev) =>
      prev.left === left && prev.right === right ? prev : { left, right },
    );
  }, []);
  const effectiveCurrentMemberId = currentMemberId ?? studio?.currentMemberId ?? null;
  const hasActiveJob = useMemo(
    () =>
      jobs.some((j) => j.status === "starting" || j.status === "running"),
    [jobs],
  );
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [deliverableLightbox, setDeliverableLightbox] = useState<{
    items: MediaLightboxItem[];
    index: number;
  } | null>(null);
  const v3 = useOptionalWorkspaceV3();
  const sidebarFilter = useBoardFilterState(projectId ?? "");
  const phaseOptions = useMemo(() => {
    const names = new Set<string>();
    for (const wi of workItems) {
      if (wi.archivedAt != null) continue;
      names.add(wi.phaseName?.trim() || "未分阶段");
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, "zh-CN"));
  }, [workItems]);
  const [localSearchQuery, setLocalSearchQuery] = useState("");
  const [localQuickFilter, setLocalQuickFilter] = useState<BoardQuickFilter>("all");
  const searchQuery = hostedInPageHeader ? sidebarFilter.searchQuery : localSearchQuery;
  const setSearchQuery = setLocalSearchQuery;
  const quickFilter: BoardQuickFilter = hostedInPageHeader
    ? sidebarFilter.lifecycleFilter
    : localQuickFilter;
  const setQuickFilter = setLocalQuickFilter;
  const [localViewMode, setLocalViewMode] = useState<"kanban" | "list" | "gantt" | "dep_graph">("kanban");
  const viewMode: "kanban" | "list" | "gantt" | "dep_graph" =
    v3 && v3.boardView !== "overview"
      ? v3.boardView === "dependency"
        ? "dep_graph"
        : v3.boardView
      : localViewMode;
  useEffect(() => {
    if (viewMode !== "kanban") return;
    const raf = window.requestAnimationFrame(() => syncKanbanScrollEdges());
    const el = kanbanScrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") {
      return () => window.cancelAnimationFrame(raf);
    }
    const ro = new ResizeObserver(() => syncKanbanScrollEdges());
    ro.observe(el);
    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [dagTasks.length, jobs.length, syncKanbanScrollEdges, viewMode, workItems.length]);
  const setViewMode = useCallback(
    (next: "kanban" | "list" | "gantt" | "dep_graph") => {
      setLocalViewMode(next);
      if (v3) {
        v3.setBoardView(next === "dep_graph" ? "dependency" : next);
      }
    },
    [v3],
  );
  const [localExpandLinkedTickets, setLocalExpandLinkedTickets] = useState(false);
  const expandLinkedTickets = hostedInPageHeader
    ? sidebarFilter.expandLinkedTickets
    : localExpandLinkedTickets;
  const setExpandLinkedTickets = setLocalExpandLinkedTickets;
  const [localMemberFilter, setLocalMemberFilter] = useState<string>("all");
  const memberFilter = hostedInPageHeader ? sidebarFilter.memberFilter : localMemberFilter;
  const setMemberFilter = setLocalMemberFilter;
  const memberFilterOptions = useMemo(
    () => [
      { value: "all", label: "全部成员" },
      { value: "mine", label: "我的任务" },
      { value: "unclaimed", label: "未认领" },
      ...buildMemberSelectOptions({
        members: projectMembers,
        extraMembers: workItems.flatMap((wi) => [wi.owner, wi.assignee]),
        selectedMemberId:
          memberFilter !== "all" && memberFilter !== "mine" && memberFilter !== "unclaimed"
            ? memberFilter
            : null,
        currentMemberId: effectiveCurrentMemberId,
        currentUserId: studio?.user?.id ?? null,
        currentUser: studio?.user ?? null,
      }),
    ],
    [
      projectMembers,
      workItems,
      memberFilter,
      effectiveCurrentMemberId,
      studio?.user,
    ],
  );
  const [localPriorityFilter, setLocalPriorityFilter] = useState<"all" | WorkItemPriority>("all");
  const priorityFilter: "all" | WorkItemPriority = hostedInPageHeader
    ? sidebarFilter.priorityFilter
    : localPriorityFilter;
  const setPriorityFilter = setLocalPriorityFilter;
  const milestoneOnly = hostedInPageHeader ? sidebarFilter.milestoneOnly : false;
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [timeline, setTimeline] = useState<BoardTimelineResponse | null>(null);
  const [timelineLoading, setTimelineLoading] = useState(false);
  const [orgNotice, setOrgNotice] = useState<string | null>(null);
  const draggedWorkItemRef = useRef<WorkItem | null>(null);
  const orgBoardEnabled =
    orgFeatureFlags?.org_work_items_board_v1 !== false &&
    Boolean(projectId || workItems.length > 0);
  const ganttEnabled =
    orgBoardEnabled && orgFeatureFlags?.org_gantt_view_v1 !== false && Boolean(projectId);

  const loadTimeline = useCallback(async () => {
    if (!projectId || !ganttEnabled) return;
    setTimelineLoading(true);
    try {
      const res = await api.getProjectBoardTimeline(projectId);
      setTimeline(res);
    } catch {
      // keep existing
    } finally {
      setTimelineLoading(false);
    }
  }, [projectId, ganttEnabled]);

  useEffect(() => {
    if ((viewMode === "gantt" || viewMode === "dep_graph") && ganttEnabled) {
      void loadTimeline();
    }
  }, [viewMode, ganttEnabled, loadTimeline, workItems.length]);

  const [mobileLaneFilter, setMobileLaneFilter] = useState<
    "all" | KanbanColumnKey
  >("all");
  const [mobileToolbarOpen, setMobileToolbarOpen] = useState(false);

  // 已完成列默认展示前 5 项，支持展开查看更多与收起
  const [doneExpanded, setDoneExpanded] = useState(false);
  const [collapsedDoneBuckets, setCollapsedDoneBuckets] = useState<
    Record<string, boolean>
  >({});
  const [doneScrollTop, setDoneScrollTop] = useState(0);
  const [doneViewportHeight, setDoneViewportHeight] = useState(440);
  const doneViewportRef = useRef<HTMLDivElement | null>(null);

  // 删除/清理/归档/撤销状态
  const [deleteTarget, setDeleteTarget] = useState<DeleteTargetState | null>(
    null,
  );
  const [deleteMode, setDeleteMode] = useState<TaskBoardDeleteMode>("archive");
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);
  const [deleteModalError, setDeleteModalError] = useState<string | null>(null);

  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchPreset, setBatchPreset] =
    useState<BatchCleanupPreset>("stale_and_blocked");
  const [batchSelectedKeys, setBatchSelectedKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const [batchMode, setBatchMode] = useState<TaskBoardDeleteMode>("archive");
  const [batchSubmitting, setBatchSubmitting] = useState(false);
  const [batchModalError, setBatchModalError] = useState<string | null>(null);

  const [undoBanner, setUndoBanner] = useState<UndoBannerState | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [archivedPanelOpen, setArchivedPanelOpen] = useState(false);
  const [batchActionsMenuOpen, setBatchActionsMenuOpen] = useState(false);
  const [dragOverCol, setDragOverCol] = useState<KanbanColumnKey | null>(null);
  const batchActionsMenuRef = useRef<HTMLDivElement | null>(null);
  const [activeWorkersExpanded, setActiveWorkersExpanded] = useState(false);
  const [archivedLoading, setArchivedLoading] = useState(false);
  const [archivedData, setArchivedData] = useState<{
    jobs: WorkerJob[];
    dagTasks: Task[];
  }>({ jobs: [], dagTasks: [] });
  const [restoringKey, setRestoringKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (!hasActiveJob) {
      return;
    }
    setNowMs(Date.now());
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => clearInterval(timer);
  }, [hasActiveJob]);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) {
        clearTimeout(undoTimerRef.current);
      }
    };
  }, []);

  const showUndoToast = useCallback((banner: UndoBannerState) => {
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
    }
    setUndoBanner(banner);
    undoTimerRef.current = setTimeout(() => {
      setUndoBanner(null);
    }, 8500);
  }, []);

  // 计算每项任务的过期/滞留元数据
  const jobStatusById = useMemo(
    () => new Map(jobs.map((j) => [j.id, j.status])),
    [jobs],
  );
  const jobTitleMap = useMemo(
    () => new Map(jobs.map((j) => [j.id, j.taskTitle])),
    [jobs],
  );

  const jobStalenessMap = useMemo(() => {
    const map = new Map<string, TaskStalenessResult>();
    for (const job of jobs) {
      map.set(
        job.id,
        evaluateWorkerJobStaleness(job, { nowMs, jobStatusById }),
      );
    }
    return map;
  }, [jobs, nowMs, jobStatusById]);

  const dagStalenessMap = useMemo(() => {
    const map = new Map<string, TaskStalenessResult>();
    for (const task of dagTasks) {
      map.set(task.id, evaluateDagTaskStaleness(task, { nowMs }));
    }
    return map;
  }, [dagTasks, nowMs]);

  const staleCount = useMemo(() => {
    let count = 0;
    for (const r of jobStalenessMap.values()) {
      if (r.isStale) count += 1;
    }
    for (const r of dagStalenessMap.values()) {
      if (r.isStale) count += 1;
    }
    return count;
  }, [jobStalenessMap, dagStalenessMap]);

  const defaultCleanupCandidates = useMemo(
    () =>
      computeBatchCleanupCandidates(jobs, dagTasks, {
        nowMs,
        preset: "stale_and_blocked",
      }),
    [jobs, dagTasks, nowMs],
  );

  useEffect(() => {
    if (!batchActionsMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        batchActionsMenuRef.current &&
        !batchActionsMenuRef.current.contains(e.target as Node)
      ) {
        setBatchActionsMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setBatchActionsMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [batchActionsMenuOpen]);

  // 搜索与快捷筛选后的条目
  const trimmedSearch = searchQuery.trim().toLowerCase();
  const filteredJobs = useMemo(() => {
    return jobs.filter((job) => {
      if (!matchesJobSearch(job, trimmedSearch)) return false;
      const jobCol = mapJobToColumn(job);
      if (quickFilter === "active" && jobCol === "completed") {
        return false;
      }
      if (quickFilter === "stale" && !jobStalenessMap.get(job.id)?.isStale) {
        return false;
      }
      if (sidebarFilter.quickFilter === "needs_you" && job.status !== "needs_input") {
        return false;
      }
      if (
        sidebarFilter.quickFilter === "running" &&
        job.status !== "running" &&
        job.status !== "starting"
      ) {
        return false;
      }
      return true;
    });
  }, [jobs, trimmedSearch, quickFilter, jobStalenessMap, sidebarFilter.quickFilter]);

  const filteredDagTasks = useMemo(() => {
    return dagTasks.filter((task) => {
      if (!matchesDagTaskSearch(task, trimmedSearch)) return false;
      if (quickFilter === "active" && mapDagTaskToColumn(task.status) === "completed") {
        return false;
      }
      if (quickFilter === "stale" && !dagStalenessMap.get(task.id)?.isStale) {
        return false;
      }
      if (sidebarFilter.quickFilter === "needs_you" && task.status !== "in_review") {
        return false;
      }
      if (sidebarFilter.quickFilter === "running" && task.status !== "in_progress") {
        return false;
      }
      return true;
    });
  }, [dagTasks, trimmedSearch, quickFilter, dagStalenessMap, sidebarFilter.quickFilter]);

  // Work Items 过滤与无重复卡片投影（OD-3 + WI-N 搜索修复）
  const filteredWorkItems = useMemo(() => {
    if (!orgBoardEnabled) return [] as WorkItem[];
    return workItems.filter((item) => {
      if (item.archivedAt != null) return false;
      const derived = deriveWorkItemLifecycle(item);
      if (trimmedSearch) {
        const hay = `#${item.number} WI-${item.number} ${item.title} ${item.descriptionMd} ${item.phaseName} ${item.labels.join(" ")}`.toLowerCase();
        if (!hay.includes(trimmedSearch)) return false;
      }
      if (
        quickFilter === "active" &&
        derived.stage === "completed"
      ) {
        return false;
      }
      if (quickFilter === "stale" && !item.healthFlags?.includes("overdue")) {
        return false;
      }
      if (
        sidebarFilter.stageFilter !== "all" &&
        derived.stage !== sidebarFilter.stageFilter
      ) {
        return false;
      }
      if (priorityFilter !== "all" && item.priority !== priorityFilter) {
        return false;
      }
      if (
        sidebarFilter.phaseFilter !== "all" &&
        (item.phaseName?.trim() || "未分阶段") !== sidebarFilter.phaseFilter
      ) {
        return false;
      }
      if (milestoneOnly && !item.isMilestone) {
        return false;
      }
      if (sidebarFilter.quickFilter === "needs_you" && !derived.needsYou) {
        return false;
      }
      if (
        sidebarFilter.quickFilter === "due_soon" &&
        (derived.stage === "completed" ||
          item.dueAt == null ||
          item.dueAt > nowMs + 7 * 86_400_000)
      ) {
        return false;
      }
      if (sidebarFilter.quickFilter === "running" && derived.stage !== "executing") {
        return false;
      }
      if (
        sidebarFilter.quickFilter === "unassigned" &&
        (derived.stage === "completed" || item.assigneeMemberId != null)
      ) {
        return false;
      }
      if (memberFilter === "mine" && currentMemberId) {
        if (
          item.assigneeMemberId !== currentMemberId &&
          item.ownerMemberId !== currentMemberId
        ) {
          return false;
        }
      } else if (memberFilter === "unclaimed") {
        if (item.assigneeMemberId !== null) return false;
      } else if (memberFilter !== "all") {
        if (
          item.assigneeMemberId !== memberFilter &&
          item.ownerMemberId !== memberFilter
        ) {
          return false;
        }
      }
      return true;
    });
  }, [
    orgBoardEnabled,
    workItems,
    trimmedSearch,
    quickFilter,
    priorityFilter,
    memberFilter,
    currentMemberId,
    sidebarFilter.phaseFilter,
    sidebarFilter.quickFilter,
    sidebarFilter.stageFilter,
    milestoneOnly,
    nowMs,
  ]);

  const projectedEntries = useMemo(() => {
    if (!orgBoardEnabled || workItems.length === 0) return null;
    return projectBoardWorkEntries<WorkerJob, Task>({
      workItems: filteredWorkItems,
      jobs: filteredJobs,
      dagTasks: filteredDagTasks,
      expandLinkedTickets,
    });
  }, [
    orgBoardEnabled,
    workItems.length,
    filteredWorkItems,
    filteredJobs,
    filteredDagTasks,
    expandLinkedTickets,
  ]);

  const linkedJobsByWorkItemId = useMemo(() => {
    const map = new Map<string, WorkerJob[]>();
    if (!projectedEntries) return map;
    for (const entry of projectedEntries) {
      if (entry.kind === "work_item") {
        map.set(entry.id, entry.linkedTickets);
      }
    }
    return map;
  }, [projectedEntries]);

  const visibleJobs = useMemo(() => {
    if (!orgBoardEnabled || workItems.length === 0 || expandLinkedTickets) {
      return filteredJobs;
    }
    const allWorkItemIds = new Set(workItems.map((w) => w.id));
    return filteredJobs.filter((j) => !j.itemId || !allWorkItemIds.has(j.itemId));
  }, [orgBoardEnabled, workItems, expandLinkedTickets, filteredJobs]);

  const visibleDagTasks = useMemo(() => {
    if (!orgBoardEnabled || workItems.length === 0) return filteredDagTasks;
    const converted = new Set(
      workItems.map((w) => w.legacyTaskId).filter((id): id is string => Boolean(id)),
    );
    return filteredDagTasks.filter((t) => !converted.has(t.id));
  }, [orgBoardEnabled, workItems, filteredDagTasks]);

  const groupedWorkItems = useMemo(() => {
    const map: Record<KanbanColumnKey, WorkItem[]> = {
      backlog: [],
      executing: [],
      reviewing: [],
      completed: [],
    };
    for (const wi of filteredWorkItems) {
      map[mapWorkItemToLifecycleColumn(wi, linkedJobsByWorkItemId.get(wi.id))].push(wi);
    }
    map.backlog = sortLifecycleColumnWorkItems(map.backlog, linkedJobsByWorkItemId);
    map.executing = sortLifecycleColumnWorkItems(map.executing, linkedJobsByWorkItemId);
    map.reviewing = sortLifecycleColumnWorkItems(map.reviewing, linkedJobsByWorkItemId);
    map.completed.sort((a, b) => getWorkItemRecency(b) - getWorkItemRecency(a));
    return map;
  }, [filteredWorkItems, linkedJobsByWorkItemId]);

  const handleClaimWorkItem = useCallback(
    async (item: WorkItem) => {
      if (!projectId) return;
      setOrgNotice(null);
      try {
        await api.claimWorkItem(projectId, item.id, item.version);
        await onRefreshWorkItems?.();
      } catch (err) {
        setOrgNotice(err instanceof Error ? err.message : "认领失败，可能已被他人认领");
      }
    },
    [projectId, onRefreshWorkItems],
  );

  const handleCompleteWorkItem = useCallback(
    async (item: WorkItem) => {
      if (!projectId) return;
      setOrgNotice(null);
      try {
        await api.transitionWorkItem(projectId, item.id, {
          expectedVersion: item.version,
          toStatus: "done",
          lifecycleStage: "completed",
        });
        await onRefreshWorkItems?.();
      } catch (err) {
        setOrgNotice(err instanceof Error ? err.message : "标记完成失败");
      }
    },
    [projectId, onRefreshWorkItems],
  );

  const handleWorkItemStatusChange = useCallback(
    async (item: WorkItem, nextStatus: WorkItemStatus) => {
      if (!projectId || item.status === nextStatus) return;
      setOrgNotice(null);
      try {
        await api.transitionWorkItem(projectId, item.id, {
          expectedVersion: item.version,
          toStatus: nextStatus,
          lifecycleStage:
            nextStatus === "done"
              ? "completed"
              : nextStatus === "planned"
                ? "backlog"
                : nextStatus === "in_progress"
                  ? "executing"
                  : undefined,
          waitingNote: nextStatus === "waiting" ? "等待外部响应" : undefined,
          blockedReason: nextStatus === "blocked" ? "看板标为受阻" : undefined,
          reason: nextStatus === "canceled" ? "看板操作取消" : undefined,
        });
        await onRefreshWorkItems?.();
      } catch (err) {
        setOrgNotice(err instanceof Error ? err.message : "状态更新失败");
      }
    },
    [projectId, onRefreshWorkItems],
  );

  const handleWorkItemStageChange = useCallback(
    async (item: WorkItem, nextStatus: WorkItemStatus, nextStage: TaskLifecycleStage) => {
      if (!projectId) return;
      const curCol = mapWorkItemToLifecycleColumn(item, linkedJobsByWorkItemId.get(item.id));
      const nextCol =
        nextStage === "backlog" || nextStage === "planning"
          ? "backlog"
          : nextStage === "executing"
            ? "executing"
            : nextStage === "reviewing"
              ? "reviewing"
              : "completed";
      if (curCol === nextCol && item.lifecycleStage === nextStage && item.status === nextStatus) {
        return;
      }
      setOrgNotice(null);
      try {
        await api.transitionWorkItem(projectId, item.id, {
          expectedVersion: item.version,
          toStatus: nextStatus,
          lifecycleStage: nextStage,
        });
        await onRefreshWorkItems?.();
      } catch (err) {
        setOrgNotice(err instanceof Error ? err.message : "阶段更新失败");
      }
    },
    [linkedJobsByWorkItemId, onRefreshWorkItems, projectId],
  );

  // 全量分组统计（过滤已归档项，不受搜索干扰）
  const rawCounts = useMemo(() => {
    const counts: Record<KanbanColumnKey, number> = {
      backlog: 0,
      executing: 0,
      reviewing: 0,
      completed: 0,
    };
    let attention = 0;
    const allWorkItemIds = new Set(workItems.map((w) => w.id));
    for (const wi of orgBoardEnabled ? workItems : []) {
      if (wi.archivedAt != null) continue;
      const derived = deriveWorkItemLifecycle(wi);
      counts[mapWorkItemToLifecycleColumn(wi)] += 1;
      if (derived.needsYou || derived.exception === "blocked" || derived.exception === "failed") {
        attention += 1;
      }
    }
    for (const job of jobs) {
      if (orgBoardEnabled && !expandLinkedTickets && job.itemId && allWorkItemIds.has(job.itemId)) {
        continue;
      }
      counts[mapJobToColumn(job)] += 1;
      if (job.status === "needs_input" || job.status === "failed" || job.blockedReason) {
        attention += 1;
      }
    }
    for (const task of dagTasks) {
      counts[mapDagTaskToColumn(task.status)] += 1;
      if (task.status === "blocked" || task.status === "in_review") {
        attention += 1;
      }
    }
    return { ...counts, attention };
  }, [jobs, dagTasks, workItems, orgBoardEnabled, expandLinkedTickets]);

  const totalCount =
    rawCounts.backlog +
    rawCounts.executing +
    rawCounts.reviewing +
    rawCounts.completed;
  const doneCount = rawCounts.completed;
  const runningCount = rawCounts.executing;
  const queuedCount = rawCounts.backlog;
  const reviewingCount = rawCounts.reviewing;
  const attentionCount = rawCounts.attention;
  const activeCount = totalCount - doneCount;
  const progressPct =
    totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

  // 当前可见列分组
  const grouped = useMemo(() => {
    const map: Record<
      KanbanColumnKey,
      { jobs: WorkerJob[]; dagTasks: Task[] }
    > = {
      backlog: { jobs: [], dagTasks: [] },
      executing: { jobs: [], dagTasks: [] },
      reviewing: { jobs: [], dagTasks: [] },
      completed: { jobs: [], dagTasks: [] },
    };

    for (const job of visibleJobs) {
      map[mapJobToColumn(job)].jobs.push(job);
    }
    for (const task of visibleDagTasks) {
      map[mapDagTaskToColumn(task.status)].dagTasks.push(task);
    }

    // 进行中列优先把待拍板/失败/受阻工单置顶
    map.executing.jobs.sort((a, b) => {
      const rank = (j: WorkerJob) =>
        j.status === "needs_input"
          ? 0
          : j.status === "failed" || Boolean(j.blockedReason)
            ? 1
            : jobStalenessMap.get(j.id)?.isStale
              ? 2
              : 3;
      const diff = rank(a) - rank(b);
      if (diff !== 0) return diff;
      return (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt);
    });
    map.completed.jobs.sort((a, b) => getJobRecency(b) - getJobRecency(a));
    map.completed.dagTasks.sort((a, b) => getDagTaskRecency(b) - getDagTaskRecency(a));

    return map;
  }, [visibleJobs, visibleDagTasks, jobStalenessMap]);

  const dependencyEdges = useMemo<WorkItemDependency[]>(() => {
    const byKey = new Map<string, WorkItemDependency>();
    for (const wi of filteredWorkItems) {
      for (const upId of wi.dependsOnItemIds ?? []) {
        const key = `${upId}->${wi.id}`;
        byKey.set(key, {
          dependsOnItemId: upId,
          itemId: wi.id,
          depType: "finish_to_start",
          lagHours: 0,
          createdAt: wi.createdAt,
        });
      }
    }
    for (const link of timeline?.links ?? []) {
      const key = `${link.fromItemId}->${link.toItemId}`;
      if (!byKey.has(key)) {
        byKey.set(key, {
          dependsOnItemId: link.fromItemId,
          itemId: link.toItemId,
          depType: link.depType ?? "finish_to_start",
          lagHours: 0,
          createdAt: Date.now(),
        });
      }
    }
    return Array.from(byKey.values());
  }, [filteredWorkItems, timeline?.links]);

  // 已完成区：按时间分组 + 智能默认折叠 + 虚拟列表数据
  const doneEntries = useMemo<DoneEntry[]>(() => {
    const entries: DoneEntry[] = [];
    for (const job of grouped.completed.jobs) {
      entries.push({
        kind: "job",
        id: job.id,
        timestamp: job.finishedAt ?? job.updatedAt ?? job.createdAt,
        job,
      });
    }
    for (const task of grouped.completed.dagTasks) {
      entries.push({
        kind: "dag",
        id: task.id,
        timestamp: task.updatedAt ?? task.createdAt,
        task,
      });
    }
    return entries;
  }, [grouped.completed]);

  const doneTimeGroups = useMemo(
    () => groupCompletedByTimeBucket(doneEntries, (e) => e.timestamp, nowMs),
    [doneEntries, nowMs],
  );

  const visibleDoneCount = doneEntries.length;
  // 搜索时自动展开匹配项，保证“找得到”；默认展示前 5 项，可手动展开/收起
  const isDoneExpanded = trimmedSearch.length > 0 || doneExpanded;

  const useDoneVirtualList =
    isDoneExpanded && visibleDoneCount > DONE_VIRTUALIZE_THRESHOLD;

  const virtualDoneLayout = useMemo(() => {
    if (!useDoneVirtualList) {
      return { rows: [], totalHeight: 0 };
    }
    return buildVirtualDoneRows(doneTimeGroups, collapsedDoneBuckets);
  }, [useDoneVirtualList, doneTimeGroups, collapsedDoneBuckets]);

  const visibleVirtualRows = useMemo(() => {
    if (!useDoneVirtualList) return [];
    return sliceVirtualDoneRows(
      virtualDoneLayout.rows,
      doneScrollTop,
      doneViewportHeight,
      5,
    );
  }, [
    useDoneVirtualList,
    virtualDoneLayout.rows,
    doneScrollTop,
    doneViewportHeight,
  ]);

  const { scrollRef: featherDoneScrollRef } = useScrollFeather(doneViewportRef, [
    visibleVirtualRows.length,
    doneExpanded,
  ]);

  useEffect(() => {
    const el = doneViewportRef.current;
    if (!el || !useDoneVirtualList) return;
    if (el.clientHeight > 0) {
      setDoneViewportHeight(el.clientHeight);
    }
  }, [useDoneVirtualList, isDoneExpanded]);

  // 打开批量清理弹窗时同步预设勾选项
  const openBatchCleanupModal = useCallback(
    (preset: BatchCleanupPreset = "stale_and_blocked") => {
      setActionError(null);
      setBatchModalError(null);
      setBatchPreset(preset);
      setBatchMode("archive");
      const cand = computeBatchCleanupCandidates(jobs, dagTasks, {
        nowMs,
        preset,
      });
      const keys = new Set<string>();
      for (const id of cand.jobIds) keys.add(`job:${id}`);
      for (const id of cand.dagTaskIds) keys.add(`dag:${id}`);
      setBatchSelectedKeys(keys);
      setBatchModalOpen(true);
    },
    [jobs, dagTasks, nowMs],
  );

  const handleSelectBatchPreset = (preset: BatchCleanupPreset) => {
    setBatchModalError(null);
    setBatchPreset(preset);
    const cand = computeBatchCleanupCandidates(jobs, dagTasks, {
      nowMs,
      preset,
    });
    const keys = new Set<string>();
    for (const id of cand.jobIds) keys.add(`job:${id}`);
    for (const id of cand.dagTaskIds) keys.add(`dag:${id}`);
    setBatchSelectedKeys(keys);
  };

  // 所有可纳入批量清理弹窗展示的候选项（过期/受阻/失败/停止/取消，严格不含运行中与已完成）
  const allCleanableItems = useMemo(() => {
    const list: Array<{
      key: string;
      kind: "job" | "dag";
      id: string;
      title: string;
      statusLabel: string;
      reason: string;
      isStale: boolean;
    }> = [];

    for (const job of jobs) {
      if (
        job.status === "running" ||
        job.status === "starting" ||
        job.status === "done"
      ) {
        continue;
      }
      const st = jobStalenessMap.get(job.id);
      const isBlockedOrTerminal =
        job.status === "failed" ||
        job.status === "stopped" ||
        job.status === "needs_input" ||
        Boolean(job.blockedReason?.trim());
      if (!st?.isStale && !isBlockedOrTerminal) {
        continue;
      }
      list.push({
        key: `job:${job.id}`,
        kind: "job",
        id: job.id,
        title: job.taskTitle,
        statusLabel:
          job.status === "queued" && job.blockedReason
            ? "受阻"
            : JOB_STATUS_META[job.status].label,
        reason: st?.reason ?? job.blockedReason ?? job.lastError ?? "非活跃任务",
        isStale: Boolean(st?.isStale),
      });
    }

    for (const task of dagTasks) {
      if (task.status === "in_progress" || task.status === "done") {
        continue;
      }
      const st = dagStalenessMap.get(task.id);
      const isBlockedOrCancelled =
        task.status === "blocked" ||
        task.status === "cancelled" ||
        task.status === "changes_requested";
      if (!st?.isStale && !isBlockedOrCancelled) {
        continue;
      }
      list.push({
        key: `dag:${task.id}`,
        kind: "dag",
        id: task.id,
        title: task.title,
        statusLabel: TASK_STATUS_LABELS[task.status],
        reason: st?.reason ?? task.statusSummary ?? "DAG 受阻/取消项",
        isStale: Boolean(st?.isStale),
      });
    }

    list.sort((a, b) => Number(b.isStale) - Number(a.isStale));
    return list;
  }, [jobs, dagTasks, jobStalenessMap, dagStalenessMap]);

  // 弹窗打开期间，若看板条目发生变化则同步裁剪已失效的勾选项
  useEffect(() => {
    if (!batchModalOpen) return;
    const validKeys = new Set(allCleanableItems.map((item) => item.key));
    setBatchSelectedKeys((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const key of prev) {
        if (validKeys.has(key)) {
          next.add(key);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [batchModalOpen, allCleanableItems]);

  // 支持 Esc 关闭确认弹窗（提交中除外）
  useEffect(() => {
    if (!deleteTarget && !batchModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (deleteTarget && !deleteSubmitting) {
        setDeleteTarget(null);
        setDeleteModalError(null);
      } else if (batchModalOpen && !batchSubmitting) {
        setBatchModalOpen(false);
        setBatchModalError(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleteTarget, deleteSubmitting, batchModalOpen, batchSubmitting]);

  const refreshArchivedPanelIfOpen = useCallback(async () => {
    if (!archivedPanelOpen || !onLoadArchivedItems) return;
    try {
      const res = await onLoadArchivedItems();
      setArchivedData(res);
    } catch {
      // 保留当前已加载列表，避免干扰主操作成功反馈
    }
  }, [archivedPanelOpen, onLoadArchivedItems]);

  const openSingleDeleteModal = (target: DeleteTargetState) => {
    setActionError(null);
    setDeleteModalError(null);
    setDeleteMode("archive");
    setDeleteTarget(target);
  };

  const closeSingleDeleteModal = () => {
    if (deleteSubmitting) return;
    setDeleteTarget(null);
    setDeleteModalError(null);
  };

  const handleConfirmSingleDelete = async () => {
    if (!deleteTarget || deleteSubmitting) return;
    setDeleteSubmitting(true);
    setDeleteModalError(null);
    setActionError(null);
    try {
      const rawReason = deleteTarget.staleReason ?? "看板手动清理";
      const reason = rawReason.trim().slice(0, 300) || "看板手动清理";
      if (deleteTarget.kind === "job") {
        await onDeleteJob?.(deleteTarget.id, { mode: deleteMode, reason });
      } else {
        await onDeleteDagTask?.(deleteTarget.id, { mode: deleteMode, reason });
      }
      const removed = deleteTarget;
      const usedMode = deleteMode;
      setDeleteTarget(null);
      setDeleteModalError(null);
      if (usedMode === "archive" && onRestoreItems) {
        showUndoToast({
          jobIds: removed.kind === "job" ? [removed.id] : [],
          dagTaskIds: removed.kind === "dag" ? [removed.id] : [],
          label: `已将「${removed.title}」移入归档`,
        });
      }
      await refreshArchivedPanelIfOpen();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "清理任务失败";
      setDeleteModalError(msg);
      setActionError(msg);
    } finally {
      setDeleteSubmitting(false);
    }
  };

  const handleConfirmBatchCleanup = async () => {
    if (batchSelectedKeys.size === 0 || batchSubmitting) return;
    const jobIds: string[] = [];
    const dagTaskIds: string[] = [];
    for (const key of batchSelectedKeys) {
      if (key.startsWith("job:")) jobIds.push(key.slice(4));
      else if (key.startsWith("dag:")) dagTaskIds.push(key.slice(4));
    }
    if (jobIds.length + dagTaskIds.length === 0) return;

    setBatchSubmitting(true);
    setBatchModalError(null);
    setActionError(null);
    try {
      const result = await onBatchCleanup?.({
        jobIds,
        dagTaskIds,
        mode: batchMode,
        reason: "批量清理过期/受阻任务",
      });
      const actualJobIds = result?.cleanedJobIds ?? jobIds;
      const actualDagIds = result?.cleanedDagTaskIds ?? dagTaskIds;
      const failedItems = result?.failedItems ?? [];
      const skippedCount =
        (result?.skippedJobIds?.length ?? 0) +
        (result?.skippedDagTaskIds?.length ?? 0);
      const totalCleaned = actualJobIds.length + actualDagIds.length;
      const usedMode = batchMode;

      if (totalCleaned === 0 && failedItems.length > 0) {
        const firstErr = failedItems[0]?.error ?? "未知错误";
        const msg = `批量清理失败（共 ${failedItems.length} 项失败：${firstErr}），请重试`;
        setBatchModalError(msg);
        setActionError(msg);
        return;
      }

      setBatchModalOpen(false);
      setBatchModalError(null);

      if (failedItems.length > 0) {
        const firstErr = failedItems[0]?.error ?? "未知错误";
        setActionError(
          `已清理 ${totalCleaned} 项，但有 ${failedItems.length} 项清理失败（${firstErr}），可在看板中重试`,
        );
      } else if (totalCleaned === 0 && skippedCount > 0) {
        setActionError(
          `所选 ${skippedCount} 项均受保护或已清理，无需重复操作`,
        );
      }

      if (usedMode === "archive" && totalCleaned > 0 && onRestoreItems) {
        showUndoToast({
          jobIds: actualJobIds,
          dagTaskIds: actualDagIds,
          label: `已批量归档 ${totalCleaned} 项任务`,
        });
      }
      await refreshArchivedPanelIfOpen();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "批量清理失败";
      setBatchModalError(msg);
      setActionError(msg);
    } finally {
      setBatchSubmitting(false);
    }
  };

  const handleUndoCleanup = async () => {
    if (!undoBanner || !onRestoreItems || undoBusy) return;
    setUndoBusy(true);
    setActionError(null);
    try {
      await onRestoreItems({
        jobIds: undoBanner.jobIds,
        dagTaskIds: undoBanner.dagTaskIds,
      });
      setUndoBanner(null);
      await refreshArchivedPanelIfOpen();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "撤销恢复失败");
    } finally {
      setUndoBusy(false);
    }
  };

  const handleToggleArchivedPanel = async () => {
    const nextOpen = !archivedPanelOpen;
    setArchivedPanelOpen(nextOpen);
    if (nextOpen && onLoadArchivedItems) {
      setArchivedLoading(true);
      setActionError(null);
      try {
        const res = await onLoadArchivedItems();
        setArchivedData(res);
      } catch (err) {
        setActionError(err instanceof Error ? err.message : "加载已归档任务失败");
      } finally {
        setArchivedLoading(false);
      }
    }
  };

  const handleRestoreArchivedItem = async (
    kind: "job" | "dag",
    id: string,
  ) => {
    if (!onRestoreItems || restoringKey) return;
    setRestoringKey(`${kind}:${id}`);
    setActionError(null);
    try {
      await onRestoreItems({
        jobIds: kind === "job" ? [id] : [],
        dagTaskIds: kind === "dag" ? [id] : [],
      });
      setArchivedData((prev) => ({
        jobs:
          kind === "job" ? prev.jobs.filter((j) => j.id !== id) : prev.jobs,
        dagTasks:
          kind === "dag"
            ? prev.dagTasks.filter((t) => t.id !== id)
            : prev.dagTasks,
      }));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "恢复任务失败");
    } finally {
      setRestoringKey(null);
    }
  };

  const handlePermanentPurgeArchived = async (
    kind: "job" | "dag",
    id: string,
  ) => {
    if (restoringKey) return;
    setRestoringKey(`purge:${kind}:${id}`);
    setActionError(null);
    try {
      if (kind === "job") {
        await onDeleteJob?.(id, { mode: "permanent", reason: "从归档彻底删除" });
      } else {
        await onDeleteDagTask?.(id, { mode: "permanent", reason: "从归档彻底删除" });
      }
      setArchivedData((prev) => ({
        jobs:
          kind === "job" ? prev.jobs.filter((j) => j.id !== id) : prev.jobs,
        dagTasks:
          kind === "dag"
            ? prev.dagTasks.filter((t) => t.id !== id)
            : prev.dagTasks,
      }));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "彻底删除失败");
    } finally {
      setRestoringKey(null);
    }
  };

  const toggleDoneBucket = (bucketKey: CompletedTimeBucketKey) => {
    setCollapsedDoneBuckets((prev) => ({
      ...prev,
      [bucketKey]: !prev[bucketKey],
    }));
  };

  const renderDoneEntryRow = (entry: DoneEntry) => {
    if (entry.kind === "job") {
      const job = entry.job;
      const unreadCompletion = isJobCompletionUnread?.(job) ?? false;
      const openDoneJob = () => {
        onMarkJobCompletionSeen?.(job);
        onSelectJob(job.id);
      };
      return (
        <div
          key={`job-${job.id}`}
          role="button"
          tabIndex={0}
          data-testid={`kanban-job-card-${job.id}`}
          data-unread-completion={unreadCompletion ? "true" : "false"}
          onClick={openDoneJob}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              openDoneJob();
            }
          }}
          className="gs-v2-board-done-row gs-squircle group cursor-pointer px-2.5 py-2 text-left"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center gap-1.5">
                {unreadCompletion ? (
                  <span
                    data-testid={`kanban-job-unread-dot-${job.id}`}
                    data-unread-completion="true"
                    data-status-signal="unread_completion"
                    data-signal-breathing="false"
                    title="刚完成 · 点击查看"
                    className="h-1.5 w-1.5 rounded-full gs-dot gs-dot-success shrink-0"
                  />
                ) : (
                  <StudioIcon name="check-circle" size="xs" tone="muted" className="opacity-75" />
                )}
                <span className="truncate text-[12px] font-medium leading-snug">
                  {job.taskTitle}
                </span>
              </div>
              <div className="flex items-center gap-1.5 pl-[18px] text-[11px] gs-text-muted tabular-nums">
                <span className="truncate max-w-[92px]">{job.roleLabel}</span>
                <span>·</span>
                <span>{formatRelativeTimeZh(entry.timestamp, nowMs)}</span>
                {job.deliverables && job.deliverables.length > 0 && (
                  <>
                    <span>·</span>
                    <span>{job.deliverables.length} 产物</span>
                  </>
                )}
              </div>
            </div>

            {onDeleteJob && (
              <button
                type="button"
                aria-label={`清理任务 ${job.taskTitle}`}
                data-testid={`kanban-delete-job-${job.id}`}
                onClick={(e) => {
                  e.stopPropagation();
                  openSingleDeleteModal({
                    kind: "job",
                    id: job.id,
                    title: job.taskTitle,
                    statusLabel: "已完成",
                    isActiveRunning: false,
                    staleReason: null,
                  });
                }}
                className="gs-icon-btn shrink-0 rounded-md p-1 opacity-60 group-hover:opacity-100 focus-visible:opacity-100 gs-text-muted hover:text-[var(--gs-danger)]"
                title="归档 / 删除"
              >
                <StudioIcon name="trash" size="xs" />
              </button>
            )}
          </div>
        </div>
      );
    }

    const task = entry.task;
    return (
      <div
        key={`dag-${task.id}`}
        role="button"
        tabIndex={0}
        data-testid={`kanban-dag-card-${task.id}`}
        onClick={() => onSelectDagTask?.(task.id)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelectDagTask?.(task.id);
          }
        }}
        className="gs-v2-board-done-row gs-squircle group cursor-pointer px-2.5 py-2 text-left"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center gap-1.5">
              <StudioIcon name="check-circle" size="xs" tone="muted" className="opacity-75" />
              <span className="truncate text-[12px] font-medium leading-snug">
                {task.title}
              </span>
            </div>
            <div className="flex items-center gap-1.5 pl-[18px] text-[11px] gs-text-muted tabular-nums">
              <span className="font-mono">DAG · {task.priority.toUpperCase()}</span>
              <span>·</span>
              <span>{TASK_STATUS_LABELS[task.status]}</span>
              <span>·</span>
              <span>{formatRelativeTimeZh(entry.timestamp, nowMs)}</span>
            </div>
          </div>

          {onDeleteDagTask && (
            <button
              type="button"
              aria-label={`清理 DAG 任务 ${task.title}`}
              data-testid={`kanban-delete-dag-${task.id}`}
              onClick={(e) => {
                e.stopPropagation();
                openSingleDeleteModal({
                  kind: "dag",
                  id: task.id,
                  title: task.title,
                  statusLabel: TASK_STATUS_LABELS[task.status],
                  isActiveRunning: false,
                  staleReason: null,
                });
              }}
              className="gs-icon-btn shrink-0 rounded-md p-1 opacity-60 group-hover:opacity-100 focus-visible:opacity-100 gs-text-muted hover:text-[var(--gs-danger)]"
              title="归档 / 删除"
            >
              <StudioIcon name="trash" size="xs" />
            </button>
          )}
        </div>
      </div>
    );
  };

  const activeWorkerJobs = useMemo(
    () =>
      jobs.filter(
        (j) =>
          j.status === "running" ||
          j.status === "starting" ||
          j.status === "needs_input",
      ),
    [jobs],
  );
  const activeWorkersTotal = useMemo(
    () =>
      activeWorkerJobs.reduce(
        (sum, j) => sum + Math.max(1, j.activeWorkersCount ?? 0),
        0,
      ),
    [activeWorkerJobs],
  );

  const lastBatchCleanupSeqRef = useRef(sidebarFilter.batchCleanupRequestSeq);
  const lastArchivedToggleSeqRef = useRef(sidebarFilter.archivedToggleRequestSeq);

  useEffect(() => {
    if (!hostedInPageHeader) return;
    if (sidebarFilter.batchCleanupRequestSeq > lastBatchCleanupSeqRef.current) {
      lastBatchCleanupSeqRef.current = sidebarFilter.batchCleanupRequestSeq;
      openBatchCleanupModal("stale_and_blocked");
    }
  }, [hostedInPageHeader, openBatchCleanupModal, sidebarFilter.batchCleanupRequestSeq]);

  useEffect(() => {
    if (!hostedInPageHeader) return;
    if (sidebarFilter.archivedToggleRequestSeq > lastArchivedToggleSeqRef.current) {
      lastArchivedToggleSeqRef.current = sidebarFilter.archivedToggleRequestSeq;
      void handleToggleArchivedPanel();
    }
  });

  const filteredTimeline = useMemo<BoardTimelineResponse | null>(() => {
    if (!timeline) return null;
    const matchRow = (r: BoardTimelineResponse["rows"][number]) => {
      if (trimmedSearch) {
        const hay = `${r.number ? `#${r.number} WI-${r.number} ` : ""}${r.title} ${r.phaseName ?? ""}`.toLowerCase();
        if (!hay.includes(trimmedSearch)) return false;
      }
      if (quickFilter === "active" && (r.status === "done" || r.status === "canceled")) {
        return false;
      }
      if (quickFilter === "stale" && !r.healthFlags?.includes("overdue")) {
        return false;
      }
      if (priorityFilter !== "all" && r.priority !== priorityFilter) {
        return false;
      }
      if (
        sidebarFilter.phaseFilter !== "all" &&
        (r.phaseName?.trim() || "未分阶段") !== sidebarFilter.phaseFilter
      ) {
        return false;
      }
      if (milestoneOnly && !r.isMilestone) {
        return false;
      }
      if (sidebarFilter.quickFilter === "needs_you" && r.status !== "needs_you") {
        return false;
      }
      if (sidebarFilter.quickFilter === "running" && r.status !== "in_progress") {
        return false;
      }
      if (
        sidebarFilter.quickFilter === "due_soon" &&
        (r.status === "done" ||
          r.status === "canceled" ||
          r.dueAt == null ||
          r.dueAt > nowMs + 7 * 86_400_000)
      ) {
        return false;
      }
      if (
        sidebarFilter.quickFilter === "unassigned" &&
        (r.status === "done" || r.status === "canceled" || Boolean(r.assignee))
      ) {
        return false;
      }
      if (memberFilter === "mine" && currentMemberId) {
        if (r.assignee?.id !== currentMemberId && r.owner?.id !== currentMemberId) {
          return false;
        }
      } else if (memberFilter === "unclaimed") {
        if (r.assignee != null) return false;
      } else if (memberFilter !== "all") {
        if (r.assignee?.id !== memberFilter && r.owner?.id !== memberFilter) {
          return false;
        }
      }
      return true;
    };
    return {
      ...timeline,
      rows: timeline.rows.filter(matchRow),
      unscheduledRows: timeline.unscheduledRows.filter(matchRow),
    };
  }, [
    currentMemberId,
    memberFilter,
    milestoneOnly,
    nowMs,
    priorityFilter,
    quickFilter,
    sidebarFilter.phaseFilter,
    sidebarFilter.quickFilter,
    timeline,
    trimmedSearch,
  ]);

  const openCreateWorkItem = useCallback(() => {
    if (onOpenCreateWorkItem) {
      onOpenCreateWorkItem();
    } else {
      setCreateModalOpen(true);
    }
  }, [onOpenCreateWorkItem]);

  const hasBatchMenuItems = Boolean(
    onBatchCleanup || archivedJobsCount > 0 || onLoadArchivedItems,
  );

  const donePct = totalCount > 0 ? (doneCount / totalCount) * 100 : 0;
  const runningPct = totalCount > 0 ? (runningCount / totalCount) * 100 : 0;
  const attentionPct = totalCount > 0 ? (attentionCount / totalCount) * 100 : 0;

  const isFullBleedHosted =
    hostedInPageHeader &&
    (viewMode === "list" || viewMode === "gantt" || viewMode === "dep_graph");

  return (
    <div
      data-testid="project-task-kanban-board"
      className={
        isFullBleedHosted
          ? "gs-kanban-container relative flex min-h-0 w-full min-w-0 flex-1 flex-col"
          : "gs-kanban-container relative w-full min-w-0 space-y-3 pb-6"
      }
    >
      {/* Standalone toolbar only: when hostedInPageHeader === true, all controls live in the single 48px PageHeader */}
      {!hostedInPageHeader ? (
      <div
        data-testid="project-kanban-summary"
        className="gs-v2-board-card-shell gs-squircle space-y-2.5 px-3 py-2.5 sm:space-y-3 sm:px-4 sm:py-3"
      >
        <div
          className={
            hostedInPageHeader
              ? "flex shrink-0 flex-wrap items-center gap-2"
              : "flex flex-wrap items-center justify-between gap-2.5"
          }
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-2.5">
            {!hostedInPageHeader && (
              <h1 className="hidden lg:inline text-[14px] font-semibold tracking-tight text-[var(--foreground,var(--gs-text))]">
                任务看板
              </h1>
            )}
            <span className="text-[12px] font-semibold leading-4 tabular-nums text-[var(--foreground,var(--gs-text))]">
              {progressPct}%
            </span>
            <span className="text-[12px] leading-4 tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
              {hostedInPageHeader ? `完成 ${doneCount}/${totalCount}` : `已完成 ${doneCount} / ${totalCount}`}
            </span>
            {(threadStatus === "planning" || runningCount > 0) &&
              activeWorkerJobs.length === 0 && (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium leading-[15px] text-[var(--success,var(--gs-success))]">
                  <StatusDot tone="success" size={6} pulse />
                  <span>实时推进中</span>
                </span>
              )}
            {activeWorkerJobs.length > 0 && (
              <button
                type="button"
                data-testid="kanban-active-workers-toggle"
                aria-expanded={activeWorkersExpanded}
                onClick={() => setActiveWorkersExpanded((v) => !v)}
                className={`inline-flex h-[24px] items-center gap-1.5 rounded-[6px] border-0 px-2 text-[11px] font-medium leading-[15px] tabular-nums transition-colors ${
                  activeWorkersExpanded
                    ? "bg-[var(--surface-selected,var(--gs-surface-subtle))] text-[var(--foreground,var(--gs-text-strong))]"
                    : "bg-transparent text-[var(--muted-foreground,var(--gs-text-secondary))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                }`}
              >
                <StudioIcon name="cpu" size="xs" />
                <span>{activeWorkersTotal} 个 Worker 执行中</span>
                <StudioIcon
                  name={activeWorkersExpanded ? "chevron-down" : "chevron-right"}
                  size="xs"
                />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              data-testid="kanban-mobile-search-toggle"
              aria-label="搜索与筛选任务"
              aria-expanded={mobileToolbarOpen}
              onClick={() => setMobileToolbarOpen((v) => !v)}
              className={`md:hidden inline-flex h-[28px] w-[28px] items-center justify-center rounded-[6px] border-0 transition-colors ${
                mobileToolbarOpen || Boolean(searchQuery) || quickFilter !== "all"
                  ? "bg-[var(--surface-selected,var(--gs-surface-hover))] text-[var(--foreground,var(--gs-text-strong))]"
                  : "bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
              }`}
            >
              <StudioIcon name="search" size="sm" />
            </button>

            <div className="md:hidden">
              <MobileActionOverflowMenu
                testId="kanban-mobile-more-actions"
                ariaLabel="看板更多操作"
                items={((): MobileOverflowActionItem[] => {
                  const list: MobileOverflowActionItem[] = [
                    {
                      id: "filter-all",
                      label: `全部任务 (${totalCount})`,
                      icon: "layers",
                      onClick: () => setQuickFilter("all"),
                    },
                    {
                      id: "filter-active",
                      label: `仅看活跃 (${activeCount})`,
                      icon: "activity",
                      onClick: () => setQuickFilter("active"),
                    },
                    {
                      id: "filter-stale",
                      label: `仅看已过期 (${staleCount})`,
                      icon: "clock",
                      onClick: () => setQuickFilter("stale"),
                    },
                  ];
                  if (onBatchCleanup) {
                    list.push({
                      id: "batch-cleanup",
                      label:
                        defaultCleanupCandidates.totalCount > 0
                          ? `清理过期/受阻 (${defaultCleanupCandidates.totalCount})`
                          : "清理过期/受阻",
                      icon: "sparkles",
                      dividerBefore: true,
                      disabled: allCleanableItems.length === 0,
                      onClick: () => openBatchCleanupModal("stale_and_blocked"),
                    });
                  }
                  if (archivedJobsCount > 0 || onLoadArchivedItems) {
                    list.push({
                      id: "archived",
                      label:
                        archivedJobsCount > 0
                          ? `已归档 (${archivedJobsCount})`
                          : "已归档",
                      icon: "archive",
                      dividerBefore: !onBatchCleanup,
                      onClick: () => void handleToggleArchivedPanel(),
                    });
                  }
                  return list;
                })()}
              />
            </div>

            <button
              type="button"
              data-testid="kanban-refresh-button"
              aria-label="刷新任务看板"
              title="刷新任务看板"
              onClick={onRefreshNow}
              className="inline-flex h-[28px] w-[28px] items-center justify-center rounded-[6px] border-0 bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
            >
              <StudioIcon name="refresh" size="xs" spin={loading} />
            </button>
          </div>
        </div>

        {/* 多段式语义进度条（宿主 PageHeader 模式下收隐，避免厚重双栏头） */}
        {!hostedInPageHeader && (
          <div className="space-y-1.5">
            <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--gs-surface-subtle)]">
              {donePct > 0 && (
                <div
                  className="h-full transition-all duration-500"
                  style={{
                    width: `${donePct}%`,
                    backgroundColor: "var(--gs-success)",
                  }}
                />
              )}
              {runningPct > 0 && (
                <div
                  className="h-full transition-all duration-500"
                  style={{
                    width: `${runningPct}%`,
                    backgroundColor: "var(--gs-info)",
                  }}
                />
              )}
              {attentionPct > 0 && (
                <div
                  className="h-full transition-all duration-500"
                  style={{
                    width: `${attentionPct}%`,
                    backgroundColor: "var(--gs-warning)",
                  }}
                />
              )}
            </div>
          </div>
        )}

        {/* 第二行工具条：搜索、视图筛选、批量清理与归档回收站（移动端随搜索按钮展开） */}
        <div
          className={`${
            mobileToolbarOpen ? "flex" : "hidden md:flex"
          } ${
            hostedInPageHeader
              ? "flex-1 min-w-0 flex-wrap items-center justify-end gap-1.5"
              : "flex-wrap items-center justify-between gap-2 pt-2 md:pt-1 border-t border-[var(--gs-board-hairline)]"
          }`}
        >
          <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-[180px]">
            <div
              className={`relative flex-1 ${
                hostedInPageHeader ? "min-w-[150px] max-w-[220px]" : "min-w-[180px] max-w-[300px]"
              }`}
            >
              <StudioIcon name="search" size="sm" tone="muted" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                data-testid="kanban-search-input"
                placeholder="搜索任务标题、角色或阻塞原因…"
                className="gs-input h-9 sm:h-7 w-full rounded-lg border pl-8 pr-7 text-base sm:text-[12px]"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="清空搜索"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 gs-text-muted hover:text-[var(--gs-text)]"
                >
                  <StudioIcon name="close" size="xs" />
                </button>
              )}
            </div>

            <div
              className="gs-board-filter-tray inline-flex items-center rounded-lg text-[11px]"
              role="tablist"
              aria-label="任务筛选"
            >
              {(
                [
                  { key: "all", label: "全部", count: totalCount },
                  { key: "active", label: "活跃", count: activeCount },
                  { key: "stale", label: "已过期", count: staleCount },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={quickFilter === tab.key}
                  data-active={quickFilter === tab.key}
                  data-testid={`kanban-filter-${tab.key}`}
                  onClick={() => setQuickFilter(tab.key)}
                  className="gs-board-filter-tab inline-flex items-center gap-1 rounded-md px-2 py-0.5 tabular-nums"
                >
                  <span>{tab.label}</span>
                  <span className="text-[11px] opacity-75">{tab.count}</span>
                </button>
              ))}
            </div>
            <StudioHelpTip
              title={UI_HELP_COPY.staleness.title}
              content={UI_HELP_COPY.staleness.body}
            />

            {orgBoardEnabled && (
              <>
                {!hostedInPageHeader && (
                  <QuietTabs
                    variant="underline"
                    height="compact"
                    testId="board-view-switcher"
                    ariaLabel="看板视图切换"
                    value={viewMode}
                    onChange={(next) => setViewMode(next as typeof viewMode)}
                    items={[
                      { value: "kanban", label: "看板", testId: "board-view-tab-kanban" },
                      { value: "list", label: "列表", testId: "board-view-tab-list" },
                      ...(ganttEnabled
                        ? [{ value: "gantt", label: "甘特图", testId: "board-view-tab-gantt" }]
                        : []),
                      { value: "dep_graph", label: "依赖图", testId: "board-view-tab-dep_graph" },
                    ]}
                  />
                )}

                <div className="w-36">
                  <StudioSelect
                    value={memberFilter}
                    onChange={setMemberFilter}
                    options={memberFilterOptions}
                    preserveUnknownValue={false}
                    size="sm"
                    testId="board-member-filter"
                  />
                </div>

                <div className="w-28">
                  <StudioSelect
                    value={priorityFilter}
                    onChange={(v) => setPriorityFilter(v as "all" | WorkItemPriority)}
                    options={[
                      { value: "all", label: "全部优先级" },
                      { value: "p0", label: "P0" },
                      { value: "p1", label: "P1" },
                      { value: "p2", label: "P2" },
                      { value: "p3", label: "P3" },
                    ]}
                    size="sm"
                    testId="board-priority-filter"
                  />
                </div>

                {projectId && phaseOptions.length > 1 && (
                  <div className="w-28">
                    <StudioSelect
                      value={sidebarFilter.phaseFilter}
                      onChange={(v) => setBoardPhaseFilter(projectId, v)}
                      options={[
                        { value: "all", label: "全部阶段" },
                        ...phaseOptions.map((p) => ({ value: p, label: p })),
                      ]}
                      size="sm"
                      testId="board-phase-filter"
                    />
                  </div>
                )}

                <label className="inline-flex items-center gap-1 text-[11px] text-[var(--gs-text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="board-expand-linked-tickets-toggle"
                    checked={expandLinkedTickets}
                    onChange={(e) => setExpandLinkedTickets(e.target.checked)}
                  />
                  展开底层工单
                </label>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {!hostedInPageHeader && orgBoardEnabled && projectId && (
              <button
                type="button"
                data-variant="primary"
                data-testid="kanban-create-work-item-btn"
                onClick={openCreateWorkItem}
                className="inline-flex h-[28px] items-center gap-1 rounded-[7px] bg-[var(--primary,var(--gs-accent))] px-2.5 text-[12px] font-medium text-[var(--primary-foreground,var(--gs-accent-fg))] transition hover:opacity-90"
              >
                <StudioIcon name="plus" size="xs" />
                <span>新建任务</span>
              </button>
            )}
            {hasBatchMenuItems && (
              <div ref={batchActionsMenuRef} className="relative shrink-0">
                <button
                  type="button"
                  data-testid="kanban-batch-actions-trigger"
                  aria-label="看板批量操作"
                  aria-haspopup="menu"
                  aria-expanded={batchActionsMenuOpen}
                  title="批量清理与已归档"
                  onClick={() => setBatchActionsMenuOpen((v) => !v)}
                  className={`relative inline-flex h-[28px] w-[28px] items-center justify-center rounded-[6px] border-0 transition-colors ${
                    batchActionsMenuOpen || archivedPanelOpen
                      ? "bg-[var(--surface-selected,var(--gs-surface-hover))] text-[var(--foreground,var(--gs-text-strong))]"
                      : "bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                  }`}
                >
                  <StudioIcon name="more-horizontal" size="sm" />
                  {defaultCleanupCandidates.totalCount > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-[var(--warning,var(--gs-warning))]"
                    />
                  )}
                </button>
                {batchActionsMenuOpen && (
                  <div
                    role="menu"
                    aria-label="看板批量操作菜单"
                    data-testid="kanban-batch-actions-menu"
                    className="gs-v2-board-menu gs-squircle absolute right-0 top-8 z-30 min-w-[188px] space-y-0.5"
                  >
                    {onBatchCleanup && (
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="kanban-batch-cleanup-trigger"
                        disabled={allCleanableItems.length === 0}
                        onClick={() => {
                          setBatchActionsMenuOpen(false);
                          openBatchCleanupModal("stale_and_blocked");
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[12px] font-medium text-[var(--foreground,var(--gs-text))] transition hover:bg-[var(--surface-hover,var(--gs-surface-hover))] disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <span className="inline-flex items-center gap-2 min-w-0">
                          <StudioIcon name="sparkles" size="xs" />
                          <span className="truncate">清理过期/受阻</span>
                        </span>
                        {defaultCleanupCandidates.totalCount > 0 && (
                          <span className="text-[11px] font-medium leading-[15px] tabular-nums text-[var(--warning,var(--gs-warning))]">
                            {defaultCleanupCandidates.totalCount}
                          </span>
                        )}
                      </button>
                    )}
                    {(archivedJobsCount > 0 || onLoadArchivedItems) && (
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="kanban-archived-drawer-trigger"
                        onClick={() => {
                          setBatchActionsMenuOpen(false);
                          void handleToggleArchivedPanel();
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[12px] font-medium text-[var(--foreground,var(--gs-text))] transition hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                      >
                        <span className="inline-flex items-center gap-2 min-w-0">
                          <StudioIcon name="archive" size="xs" />
                          <span className="truncate">已归档</span>
                        </span>
                        {archivedJobsCount > 0 && (
                          <span className="text-[11px] font-medium leading-[15px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                            {archivedJobsCount}
                          </span>
                        )}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {(searchQuery.trim() ||
          quickFilter !== "all" ||
          memberFilter !== "all" ||
          priorityFilter !== "all" ||
          sidebarFilter.phaseFilter !== "all" ||
          sidebarFilter.quickFilter !== "none") && (
          <div
            data-testid="board-active-filter-chips"
            className="flex flex-wrap items-center gap-1.5 border-t border-[var(--gs-border)] pt-2"
          >
            {searchQuery.trim() && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 bg-[var(--board-column-bg,var(--gs-surface-subtle))] px-2 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-secondary))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
              >
                <span>搜索: {searchQuery.trim()}</span>
                <StudioIcon name="close" size="xs" />
              </button>
            )}
            {quickFilter !== "all" && (
              <button
                type="button"
                onClick={() => setQuickFilter("all")}
                className="inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 bg-[var(--board-column-bg,var(--gs-surface-subtle))] px-2 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-secondary))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
              >
                <span>{quickFilter === "active" ? "活跃" : "已过期"}</span>
                <StudioIcon name="close" size="xs" />
              </button>
            )}
            {memberFilter !== "all" && (
              <button
                type="button"
                onClick={() => setMemberFilter("all")}
                className="inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 bg-[var(--board-column-bg,var(--gs-surface-subtle))] px-2 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-secondary))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
              >
                <span>
                  成员: {memberFilterOptions.find((m) => m.value === memberFilter)?.label ?? memberFilter}
                </span>
                <StudioIcon name="close" size="xs" />
              </button>
            )}
            {priorityFilter !== "all" && (
              <button
                type="button"
                onClick={() => setPriorityFilter("all")}
                className="inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 bg-[var(--board-column-bg,var(--gs-surface-subtle))] px-2 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-secondary))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
              >
                <span>优先级: {priorityFilter.toUpperCase()}</span>
                <StudioIcon name="close" size="xs" />
              </button>
            )}
            {sidebarFilter.phaseFilter !== "all" && (
              <button
                type="button"
                onClick={() => projectId && setBoardPhaseFilter(projectId, "all")}
                className="inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 bg-[var(--board-column-bg,var(--gs-surface-subtle))] px-2 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-secondary))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
              >
                <span>阶段: {sidebarFilter.phaseFilter}</span>
                <StudioIcon name="close" size="xs" />
              </button>
            )}
            {sidebarFilter.quickFilter !== "none" && (
              <button
                type="button"
                onClick={() => projectId && clearBoardSidebarFilters(projectId)}
                className="inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 bg-[var(--board-column-bg,var(--gs-surface-subtle))] px-2 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-secondary))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
              >
                <span>
                  {sidebarFilter.quickFilter === "needs_you"
                    ? "待我拍板"
                    : sidebarFilter.quickFilter === "due_soon"
                      ? "本周截止"
                      : sidebarFilter.quickFilter === "running"
                        ? "运行中"
                        : "未指派"}
                </span>
                <StudioIcon name="close" size="xs" />
              </button>
            )}
            <button
              type="button"
              data-testid="board-clear-all-filters"
              onClick={() => {
                setSearchQuery("");
                setQuickFilter("all");
                setMemberFilter("all");
                setPriorityFilter("all");
                if (projectId) clearBoardSidebarFilters(projectId);
              }}
              className="h-6 px-1.5 text-[11px] text-[var(--gs-text-muted)] hover:text-[var(--gs-text-strong)]"
            >
              清空筛选
            </button>
          </div>
        )}
      </div>
      ) : null}

      {/* 按需展开的执行中 Worker 精炼列表（仅独立非宿主模式；宿主模式在顶栏浮层展示） */}
      {!hostedInPageHeader && activeWorkersExpanded && activeWorkerJobs.length > 0 && (
        <div
          data-testid="kanban-active-workers-panel"
          className="gs-surface rounded-xl border border-[var(--gs-border)] p-3 space-y-2"
        >
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--gs-text-strong)]">
              <StudioIcon name="cpu" size="xs" tone="secondary" />
              <span>当前执行中的 Worker</span>
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {activeWorkerJobs.map((job) => {
              const phaseText = formatKanbanLivePhase(job.liveActivity, job.status);
              const workerCount = Math.max(
                1,
                job.activeWorkersCount ?? job.workerSessions?.length ?? 1,
              );
              return (
                <div
                  key={job.id}
                  data-testid={`kanban-active-worker-item-${job.id}`}
                  className="gs-card flex items-stretch justify-between gap-2 overflow-hidden rounded-xl border transition hover:border-[var(--gs-border-strong)]"
                >
                  <button
                    type="button"
                    data-testid={`kanban-active-worker-inspect-${job.id}`}
                    title="点击查看任务状态与报告"
                    onClick={() => onSelectJob(job.id)}
                    className="min-w-0 flex-1 space-y-0.5 px-3 py-2 text-left transition hover:bg-[var(--gs-surface-hover)]/45"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <StatusSignalIndicator
                        signal={resolveWorkerJobSignal(job.status)}
                        showQuietIcon
                      />
                      <span className="shrink-0 text-[11px] font-medium leading-[15px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                        {job.roleLabel}
                      </span>
                      <span className="truncate text-xs font-semibold text-[var(--gs-text)]">
                        {job.taskTitle}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 pl-3 text-[11px] gs-text-muted tabular-nums">
                      <span>{workerCount} Worker</span>
                      {phaseText && (
                        <>
                          <span>·</span>
                          <span className="truncate max-w-[180px] text-[var(--gs-text-secondary)]">
                            {phaseText}
                          </span>
                        </>
                      )}
                      <span>·</span>
                      <span className="font-mono truncate max-w-[140px]">
                        {job.agentId} /{" "}
                        {job.effectiveModelLabel ?? job.modelId ?? "默认模型"}
                      </span>
                    </div>
                  </button>
                  <div className="flex shrink-0 items-center pr-2.5">
                    <button
                      type="button"
                      data-testid={`kanban-active-worker-chat-${job.id}`}
                      title="查看对话详情（进入子 Worker 实时会话）"
                      onClick={() => (onOpenWorkerChat ?? onSelectJob)(job.id)}
                      className="inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 bg-transparent px-2 text-[11px] font-medium leading-[15px] text-[var(--foreground,var(--gs-text))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                    >
                      <StudioIcon name="message" size="xs" />
                      <span>实时对话</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="gs-callout gs-callout-danger flex items-center justify-between gap-2 rounded-xl px-3.5 py-2 text-xs"
        >
          <span>{actionError}</span>
          <button
            type="button"
            aria-label="关闭错误提示"
            onClick={() => setActionError(null)}
            className="rounded p-0.5 hover:opacity-75"
          >
            <StudioIcon name="close" size="sm" />
          </button>
        </div>
      )}

      {/* 已归档回收站面板（宿主模式以轻量居中弹窗展示，独立模式内联展开） */}
      {archivedPanelOpen && (
        <div
          data-testid="kanban-archived-panel"
          role={hostedInPageHeader ? "dialog" : undefined}
          aria-modal={hostedInPageHeader ? true : undefined}
          aria-label={hostedInPageHeader ? "已归档回收站" : undefined}
          onClick={hostedInPageHeader ? () => setArchivedPanelOpen(false) : undefined}
          className={
            hostedInPageHeader
              ? "gs-modal-backdrop gs-modal-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
              : "gs-surface rounded-xl border p-3.5 space-y-2.5"
          }
        >
          <div
            onClick={hostedInPageHeader ? (e) => e.stopPropagation() : undefined}
            className={
              hostedInPageHeader
                ? "gs-surface-elevated gs-squircle w-full max-w-lg max-h-[80vh] overflow-hidden rounded-2xl border p-4 space-y-2.5"
                : "space-y-2.5"
            }
          >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <StudioIcon name="archive" size="sm" tone="muted" />
              <span className="text-xs font-semibold">
                已归档
              </span>
              <span className="rounded-md bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[11px] gs-text-muted tabular-nums">
                {archivedData.jobs.length + archivedData.dagTasks.length}
              </span>
            </div>
            <button
              type="button"
              aria-label="关闭已归档面板"
              onClick={() => setArchivedPanelOpen(false)}
              className="gs-icon-btn rounded-md p-1 gs-text-muted"
            >
              <StudioIcon name="close" size="sm" />
            </button>
          </div>

          {archivedLoading ? (
            <div className="flex items-center justify-center gap-2 py-6 text-xs gs-text-muted">
              <StudioIcon name="loader" size="sm" spin />
              <span>正在加载已归档任务…</span>
            </div>
          ) : archivedData.jobs.length + archivedData.dagTasks.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--gs-border)] py-5 text-center text-xs gs-text-muted">
              暂无已归档任务
            </div>
          ) : (
            <div className="max-h-[240px] overflow-y-auto gs-scroll-pane space-y-1.5 pr-1">
              {archivedData.jobs.map((job) => (
                <div
                  key={`arch-job-${job.id}`}
                  className="gs-board-done-row flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[11px] gs-text-muted">
                        {formatShortTaskId(job.id)}
                      </span>
                      <span className="truncate font-medium text-[var(--gs-text)]">
                        {job.taskTitle}
                      </span>
                    </div>
                    <div className="text-[11px] gs-text-muted">
                      {job.archivedReason || "已归档"}
                      {job.archivedAt
                        ? ` · ${formatRelativeTimeZh(job.archivedAt, nowMs)}`
                        : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {onRestoreItems && (
                      <button
                        type="button"
                        data-testid={`kanban-restore-job-${job.id}`}
                        disabled={restoringKey !== null}
                        onClick={() =>
                          void handleRestoreArchivedItem("job", job.id)
                        }
                        className="inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 bg-transparent px-2 text-[11px] font-medium leading-[15px] text-[var(--foreground,var(--gs-text))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] disabled:opacity-50"
                      >
                        <StudioIcon name="archive-restore" size="xs" />
                        <span>恢复</span>
                      </button>
                    )}
                    {onDeleteJob && (
                      <button
                        type="button"
                        data-testid={`kanban-purge-job-${job.id}`}
                        disabled={restoringKey !== null}
                        onClick={() =>
                          void handlePermanentPurgeArchived("job", job.id)
                        }
                        className="gs-btn-danger inline-flex items-center rounded-lg px-2 py-1 text-[11px] font-medium transition"
                      >
                        彻底删除
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {archivedData.dagTasks.map((task) => (
                <div
                  key={`arch-dag-${task.id}`}
                  className="gs-board-done-row flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[11px] gs-text-muted">
                        DAG
                      </span>
                      <span className="truncate font-medium text-[var(--gs-text)]">
                        {task.title}
                      </span>
                    </div>
                    <div className="text-[11px] gs-text-muted">
                      {TASK_STATUS_LABELS[task.status]}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {onRestoreItems && (
                      <button
                        type="button"
                        data-testid={`kanban-restore-dag-${task.id}`}
                        disabled={restoringKey !== null}
                        onClick={() =>
                          void handleRestoreArchivedItem("dag", task.id)
                        }
                        className="inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 bg-transparent px-2 text-[11px] font-medium leading-[15px] text-[var(--foreground,var(--gs-text))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] disabled:opacity-50"
                      >
                        <StudioIcon name="archive-restore" size="xs" />
                        <span>恢复</span>
                      </button>
                    )}
                    {onDeleteDagTask && (
                      <button
                        type="button"
                        data-testid={`kanban-purge-dag-${task.id}`}
                        disabled={restoringKey !== null}
                        onClick={() =>
                          void handlePermanentPurgeArchived("dag", task.id)
                        }
                        className="gs-btn-danger inline-flex items-center rounded-lg px-2 py-1 text-[11px] font-medium transition"
                      >
                        彻底删除
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          </div>
        </div>
      )}

      {orgNotice && (
        <div className="flex items-center justify-between rounded-xl border border-[var(--gs-danger)] bg-[var(--gs-danger-soft)] px-3 py-2 text-xs text-[var(--gs-danger)]">
          <span>{orgNotice}</span>
          <button type="button" aria-label="关闭提示" onClick={() => setOrgNotice(null)}>
            <StudioIcon name="close" size="xs" />
          </button>
        </div>
      )}

      {orgBoardEnabled && viewMode === "list" ? (
        <ProjectBoardListView
          items={filteredWorkItems}
          projectMembers={projectMembers}
          currentMemberId={effectiveCurrentMemberId}
          searchQuery={searchQuery}
          onOpen={(id) => onOpenWorkItem?.(id)}
          onOpenInDock={onOpenWorkItemInDock}
          onOpenReport={onOpenWorkItemReport}
          onClaim={(item) => void handleClaimWorkItem(item)}
          onStatusChange={(item, next) => void handleWorkItemStatusChange(item, next)}
          onStageChange={(item, nextStatus, nextStage) =>
            void handleWorkItemStageChange(item, nextStatus, nextStage)
          }
        />
      ) : orgBoardEnabled && viewMode === "gantt" && projectId ? (
        <Suspense fallback={<div className="flex-1 min-h-[240px]" aria-busy="true" />}>
        <LazyProjectBoardGanttView
          projectId={projectId}
          timeline={filteredTimeline}
          loading={timelineLoading}
          hostedInPageHeader={hostedInPageHeader}
          zoom={hostedInPageHeader ? sidebarFilter.ganttZoom : undefined}
          onZoomChange={
            hostedInPageHeader
              ? (next) => setBoardGanttOptions(projectId, { ganttZoom: next })
              : undefined
          }
          groupBy={hostedInPageHeader ? sidebarFilter.ganttGroupBy : undefined}
          onGroupByChange={
            hostedInPageHeader
              ? (next) => setBoardGanttOptions(projectId, { ganttGroupBy: next })
              : undefined
          }
          showDeps={hostedInPageHeader ? sidebarFilter.ganttShowDeps : undefined}
          onShowDepsChange={
            hostedInPageHeader
              ? (next) => setBoardGanttOptions(projectId, { ganttShowDeps: next })
              : undefined
          }
          cascadeDownstream={hostedInPageHeader ? sidebarFilter.ganttCascadeDownstream : undefined}
          onCascadeDownstreamChange={
            hostedInPageHeader
              ? (next) => setBoardGanttOptions(projectId, { ganttCascadeDownstream: next })
              : undefined
          }
          jumpTodaySeq={hostedInPageHeader ? sidebarFilter.ganttJumpTodayRequestSeq : 0}
          toggleUnscheduledSeq={
            hostedInPageHeader ? sidebarFilter.ganttToggleUnscheduledRequestSeq : 0
          }
          onRefresh={async () => {
            await onRefreshWorkItems?.();
            await loadTimeline();
          }}
          onOpenWorkItem={(id) => onOpenWorkItem?.(id)}
          onOpenJob={(jobId) => onSelectJob(jobId)}
        />
        </Suspense>
      ) : orgBoardEnabled && viewMode === "dep_graph" ? (
        <Suspense fallback={<div className="flex-1 min-h-[240px]" aria-busy="true" />}>
        <LazyBoardDependencyView
          items={filteredWorkItems}
          dependencies={dependencyEdges}
          hostedInPageHeader={hostedInPageHeader}
          highlightCritical={hostedInPageHeader ? sidebarFilter.depHighlightCritical : undefined}
          onHighlightCriticalChange={
            hostedInPageHeader && projectId
              ? (next) => setBoardDependencyOptions(projectId, { depHighlightCritical: next })
              : undefined
          }
          blockedOnly={hostedInPageHeader ? sidebarFilter.depBlockedOnly : undefined}
          onBlockedOnlyChange={
            hostedInPageHeader && projectId
              ? (next) => setBoardDependencyOptions(projectId, { depBlockedOnly: next })
              : undefined
          }
          toggleAddSeq={hostedInPageHeader ? sidebarFilter.depToggleAddRequestSeq : 0}
          onOpenWorkItem={(id) => onOpenWorkItem?.(id)}
          onAddDependency={
            projectId
              ? async (upId, downId) => {
                  await api.addWorkItemDependency(projectId, downId, upId, "finish_to_start");
                  await onRefreshWorkItems?.();
                  await loadTimeline();
                }
              : undefined
          }
        />
        </Suspense>
      ) : totalCount === 0 ? (
        <div className="gs-surface rounded-2xl border border-dashed p-10 text-center space-y-3">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--gs-surface-subtle)] text-[var(--gs-text-muted)]">
            <StudioIcon name="layers" size="lg" />
          </div>
          <div className="text-sm font-semibold">
            「{projectName}」暂时还没有拆解出任务
          </div>
          <p className="text-xs gs-text-muted max-w-md mx-auto">
            在总控对话下发需求后，拆解的任务将自动同步至此。
          </p>
          <div className="flex items-center justify-center gap-2">
            {orgBoardEnabled && projectId && (
              <button
                type="button"
                data-testid="kanban-empty-create-work-item-btn"
                onClick={() => setCreateModalOpen(true)}
                className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition"
              >
                <StudioIcon name="plus" size="sm" />
                <span>新建任务</span>
              </button>
            )}
            <button
              type="button"
              onClick={onBackToChat}
              className="inline-flex h-[32px] items-center gap-1.5 rounded-[7px] border-0 bg-transparent px-3 text-[12px] font-medium leading-4 text-[var(--muted-foreground,var(--gs-text-secondary))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
            >
              <StudioIcon name="message" size="sm" />
              <span>返回总控对话</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col space-y-3">
          {(() => {
            const completedTotalCount =
              grouped.completed.jobs.length +
              grouped.completed.dagTasks.length +
              groupedWorkItems.completed.length;
            const visibleColumns =
              completedTotalCount > 0
                ? COLUMNS
                : COLUMNS.filter((col) => col.key !== "completed");
            const effectiveMobileLane: "all" | KanbanColumnKey =
              mobileLaneFilter === "completed" && completedTotalCount === 0
                ? "all"
                : mobileLaneFilter;
            const allActiveColsEmpty =
              grouped.backlog.jobs.length + grouped.backlog.dagTasks.length + groupedWorkItems.backlog.length === 0 &&
              grouped.executing.jobs.length + grouped.executing.dagTasks.length + groupedWorkItems.executing.length === 0 &&
              grouped.reviewing.jobs.length + grouped.reviewing.dagTasks.length + groupedWorkItems.reviewing.length === 0 &&
              completedTotalCount > 0;
            return (
          <>
          {!hostedInPageHeader && (
            <QuietTabs
              variant="underline"
              height="compact"
              testId="kanban-mobile-lane-filter"
              ariaLabel="移动端看板状态筛选"
              className="overflow-x-auto pb-0.5 md:hidden"
              value={effectiveMobileLane}
              onChange={setMobileLaneFilter}
              items={[
                { value: "all", label: "全部", count: totalCount, testId: "kanban-mobile-lane-all" },
                { value: "backlog", label: "待办", count: queuedCount, testId: "kanban-mobile-lane-backlog" },
                { value: "executing", label: "进行中", count: runningCount, testId: "kanban-mobile-lane-executing" },
                { value: "reviewing", label: "待审阅", count: reviewingCount, testId: "kanban-mobile-lane-reviewing" },
                ...(completedTotalCount > 0
                  ? [
                      {
                        value: "completed" as const,
                        label: "已完成",
                        count: completedTotalCount,
                        testId: "kanban-mobile-lane-completed",
                      },
                    ]
                  : []),
              ]}
            />
          )}
          <div
            ref={kanbanScrollWrapRef}
            data-can-scroll-left={kanbanScrollEdges.left ? "true" : "false"}
            data-can-scroll-right={kanbanScrollEdges.right ? "true" : "false"}
            className="gs-v2-board-scroll-wrap"
          >
          <div
            ref={kanbanScrollRef}
            onScroll={syncKanbanScrollEdges}
            data-kanban-cols={completedTotalCount > 0 ? "4" : "3"}
            data-all-completed={allActiveColsEmpty ? "true" : "false"}
            className="gs-v2-board-scroll"
          >
          {visibleColumns.map((col) => {
            const colWorkItems = groupedWorkItems[col.key];
            const colJobs = grouped[col.key].jobs;
            const colDagTasks = grouped[col.key].dagTasks;
            const colCount = colWorkItems.length + colJobs.length + colDagTasks.length;
            const isDoneCol = col.key === "completed";
            const isCompactEmptyCol = !isDoneCol && colCount === 0 && allActiveColsEmpty;
            const isExpandedDoneCol = isDoneCol && allActiveColsEmpty;
            const hiddenOnMobile =
              effectiveMobileLane !== "all"
                ? effectiveMobileLane !== col.key
                : colCount === 0 && totalCount > 0;
            const shouldSliceDone = isDoneCol && !isDoneExpanded && colCount > DONE_PREVIEW_LIMIT;
            const foldedHiddenCount = shouldSliceDone ? colCount - DONE_PREVIEW_LIMIT : 0;
            const donePreviewEntries = shouldSliceDone
              ? [
                  ...colWorkItems.map((wi) => ({
                    kind: "work_item" as const,
                    ts: getWorkItemRecency(wi),
                    wi,
                  })),
                  ...doneEntries.map((entry) => ({
                    kind: "done_entry" as const,
                    ts: entry.timestamp,
                    entry,
                  })),
                ]
                  .sort((a, b) => b.ts - a.ts)
                  .slice(0, DONE_PREVIEW_LIMIT)
              : [];

            return (
              <section
                key={col.key}
                data-testid={`kanban-column-${col.key}`}
                data-empty-compact={isCompactEmptyCol ? "true" : "false"}
                data-expanded-lane={isExpandedDoneCol ? "true" : "false"}
                data-drag-over={dragOverCol === col.key ? "true" : undefined}
                onDragOver={(e) => {
                  if (draggedWorkItemRef.current) {
                    e.preventDefault();
                    setDragOverCol(col.key);
                  }
                }}
                onDragLeave={() => {
                  if (dragOverCol === col.key) setDragOverCol(null);
                }}
                onDrop={() => {
                  setDragOverCol(null);
                  const dragged = draggedWorkItemRef.current;
                  draggedWorkItemRef.current = null;
                  if (!dragged) return;
                  void handleWorkItemStageChange(
                    dragged,
                    col.targetWorkItemStatus,
                    col.targetLifecycleStage,
                  );
                }}
                className={`gs-v2-board-column gs-squircle space-y-2 ${
                  hiddenOnMobile ? "hidden md:flex" : ""
                } ${
                  isCompactEmptyCol
                    ? "min-h-0"
                    : isDoneCol
                      ? "min-h-0 md:min-h-[160px]"
                      : "min-h-0 md:min-h-[220px]"
                }`}
              >
                {/* 列标题（4 列纯净工作流，无顶色条、6px 状态点、弱化计数） */}
                <div className="gs-v2-board-column-header">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {col.key === "executing" ? (
                      <span
                        aria-hidden="true"
                        className={`h-1.5 w-1.5 rounded-full shrink-0 bg-[var(--status-in-progress,var(--gs-warning))] ${
                          colCount > 0 ? "gs-dot-breathe" : ""
                        }`}
                      />
                    ) : col.key === "reviewing" ? (
                      <span
                        aria-hidden="true"
                        className="h-1.5 w-1.5 rounded-full shrink-0 bg-[var(--info,var(--gs-accent))]"
                      />
                    ) : col.key === "completed" ? (
                      <StudioIcon name="check-circle" size="xs" tone="muted" />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="h-1.5 w-1.5 rounded-full shrink-0 bg-[var(--faint-foreground,var(--gs-text-subtle))]"
                      />
                    )}
                    <h2
                      className={`truncate text-[13px] font-semibold leading-[18px] ${
                        isDoneCol
                          ? "text-[var(--muted-foreground,var(--gs-text-secondary))]"
                          : "text-[var(--foreground,var(--gs-text-strong))]"
                      }`}
                    >
                      {col.title}
                    </h2>
                    <span className="shrink-0 text-[11px] font-medium leading-[15px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                      {colCount}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {col.allowCreate && orgBoardEnabled && projectId && (
                      <button
                        type="button"
                        aria-label={`在${col.title}新建任务`}
                        title={`新建任务`}
                        onClick={openCreateWorkItem}
                        className="inline-flex h-6 w-6 items-center justify-center rounded-[6px] text-[var(--muted-foreground,var(--gs-text-muted))] transition hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
                      >
                        <StudioIcon name="plus" size="xs" />
                      </button>
                    )}
                  </div>
                </div>

                {/* 泳道主体 */}
                {colCount === 0 ? (
                  <div className="rounded-lg border border-dashed border-[var(--gs-border)] px-3 py-6 text-center text-[11px] gs-text-muted">
                    {trimmedSearch || quickFilter !== "all"
                      ? "当前筛选下无匹配项"
                      : col.emptyText}
                  </div>
                ) : isDoneCol ? (
                  shouldSliceDone ? (
                    /* 已完成列默认展示前 5 项（按最近更新/完成排序），超出时底部克制无框「展开查看更多」 */
                    <div className="space-y-2">
                      {donePreviewEntries.map((entry) =>
                        entry.kind === "work_item" ? (
                          <WorkItemCard
                            key={entry.wi.id}
                            item={entry.wi}
                            linkedJobs={linkedJobsByWorkItemId.get(entry.wi.id) ?? []}
                            currentMemberId={currentMemberId}
                            searchQuery={searchQuery}
                            onOpen={(id) => onOpenWorkItem?.(id)}
                            onOpenInDock={onOpenWorkItemInDock}
                            onOpenReport={onOpenWorkItemReport}
                            onFocusNeedsYou={onFocusNeedsYou}
                            onQuickDispatch={onQuickDispatchWorkItem}
                            onOpenDiscussion={onOpenWorkItemDiscussion}
                            onStageChange={(item, nextStatus, nextStage) =>
                              void handleWorkItemStageChange(item, nextStatus, nextStage)
                            }
                            onStatusChange={(item, next) =>
                              void handleWorkItemStatusChange(item, next)
                            }
                            onArchive={
                              projectId
                                ? (item) => {
                                    void api
                                      .archiveOrDeleteWorkItem(projectId, item.id, "archive")
                                      .then(() => onRefreshWorkItems?.());
                                  }
                                : undefined
                            }
                            onOpenJob={(job) => onSelectJob(job.id)}
                          />
                        ) : (
                          renderDoneEntryRow(entry.entry)
                        ),
                      )}
                      {foldedHiddenCount > 0 ? (
                        <button
                          type="button"
                          data-testid="kanban-done-expand-button"
                          onClick={() => {
                            setCollapsedDoneBuckets({});
                            setDoneExpanded(true);
                          }}
                          className="inline-flex h-[28px] w-full items-center justify-center gap-1 rounded-[6px] border-0 bg-transparent px-2 text-[12px] font-medium leading-4 text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                        >
                          <StudioIcon name="chevron-down" size="xs" aria-hidden />
                          <span className="tabular-nums">
                            展开查看更多（还有 {foldedHiddenCount} 项）
                          </span>
                        </button>
                      ) : null}
                    </div>
                  ) : useDoneVirtualList ? (
                    /* 大任务量（>18项）虚拟滚动视口，保证 DOM 数量受控、滚动丝滑 */
                    <div className="space-y-2">
                    <div
                      ref={featherDoneScrollRef}
                      data-testid="kanban-done-virtual-viewport"
                      onScroll={(e) => {
                        const target = e.currentTarget;
                        setDoneScrollTop(target.scrollTop);
                        if (target.clientHeight > 0) {
                          setDoneViewportHeight(target.clientHeight);
                        }
                      }}
                      className="gs-scroll-feather max-h-[520px] overflow-y-auto overflow-x-hidden gs-scroll-chain-y pr-1"
                    >
                      <div
                        className="relative w-full"
                        style={{ height: `${virtualDoneLayout.totalHeight}px` }}
                      >
                        {visibleVirtualRows.map((vRow) =>
                          vRow.type === "header" ? (
                            <div
                              key={vRow.key}
                              data-testid={`kanban-done-group-${vRow.bucketKey}`}
                              style={{
                                position: "absolute",
                                top: `${vRow.top}px`,
                                left: 0,
                                right: 0,
                                height: `${vRow.height}px`,
                              }}
                              className="flex items-center"
                            >
                              <button
                                type="button"
                                onClick={() => toggleDoneBucket(vRow.bucketKey)}
                                className="flex w-full items-center justify-between rounded-md px-1.5 py-1 text-[11px] font-semibold gs-text-muted hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)] transition"
                              >
                                <span className="inline-flex items-center gap-1">
                                  {vRow.collapsed ? (
                                    <StudioIcon name="chevron-right" size="xs" />
                                  ) : (
                                    <StudioIcon name="chevron-down" size="xs" />
                                  )}
                                  <span>{vRow.label}</span>
                                </span>
                                <span className="tabular-nums">{vRow.count}</span>
                              </button>
                            </div>
                          ) : (
                            <div
                              key={vRow.key}
                              style={{
                                position: "absolute",
                                top: `${vRow.top}px`,
                                left: 0,
                                right: 0,
                                height: `${vRow.height - 4}px`,
                              }}
                            >
                              {renderDoneEntryRow(vRow.entry)}
                            </div>
                          ),
                        )}
                      </div>
                    </div>
                    {trimmedSearch.length === 0 && colCount > DONE_PREVIEW_LIMIT ? (
                      <button
                        type="button"
                        data-testid="kanban-done-collapse-button"
                        onClick={() => setDoneExpanded(false)}
                        className="inline-flex h-[28px] w-full items-center justify-center gap-1 rounded-[6px] border-0 bg-transparent px-2 text-[12px] font-medium leading-4 text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                      >
                        <StudioIcon name="chevron-down" size="xs" className="rotate-180" aria-hidden />
                        <span>收起（仅显示前 {DONE_PREVIEW_LIMIT} 项）</span>
                      </button>
                    ) : null}
                    </div>
                  ) : (
                    /* 中小任务量已完成区：按时间分组展示紧凑低权重行 + 已完成工作项 */
                    <div className="space-y-2.5">
                      {colWorkItems.length > 0 && (
                        <div className="space-y-2">
                          {colWorkItems.map((wi) => (
                            <WorkItemCard
                              key={wi.id}
                              item={wi}
                              linkedJobs={linkedJobsByWorkItemId.get(wi.id) ?? []}
                              currentMemberId={currentMemberId}
                              searchQuery={searchQuery}
                              onOpen={(id) => onOpenWorkItem?.(id)}
                              onOpenInDock={onOpenWorkItemInDock}
                              onOpenReport={onOpenWorkItemReport}
                              onFocusNeedsYou={onFocusNeedsYou}
                              onQuickDispatch={onQuickDispatchWorkItem}
                              onOpenDiscussion={onOpenWorkItemDiscussion}
                              onStageChange={(item, nextStatus, nextStage) =>
                                void handleWorkItemStageChange(item, nextStatus, nextStage)
                              }
                              onStatusChange={(item, next) =>
                                void handleWorkItemStatusChange(item, next)
                              }
                              onArchive={
                                projectId
                                  ? (item) => {
                                      void api
                                        .archiveOrDeleteWorkItem(projectId, item.id, "archive")
                                        .then(() => onRefreshWorkItems?.());
                                    }
                                  : undefined
                              }
                              onOpenJob={(job) => onSelectJob(job.id)}
                            />
                          ))}
                        </div>
                      )}
                      {doneTimeGroups.map((group) => {
                        const bucketCollapsed = Boolean(
                          collapsedDoneBuckets[group.key],
                        );
                        return (
                          <div
                            key={group.key}
                            data-testid={`kanban-done-group-${group.key}`}
                            className="space-y-1.5"
                          >
                            {doneTimeGroups.length > 1 && (
                              <button
                                type="button"
                                onClick={() => toggleDoneBucket(group.key)}
                                className="flex w-full items-center justify-between rounded-md px-1 py-0.5 text-[11px] font-semibold gs-text-muted hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)] transition"
                              >
                                <span className="inline-flex items-center gap-1">
                                  {bucketCollapsed ? (
                                    <StudioIcon name="chevron-right" size="xs" />
                                  ) : (
                                    <StudioIcon name="chevron-down" size="xs" />
                                  )}
                                  <span>{group.label}</span>
                                </span>
                                <span className="tabular-nums">
                                  {group.items.length}
                                </span>
                              </button>
                            )}
                            {!bucketCollapsed && (
                              <div className="space-y-1.5">
                                {group.items.map((entry) =>
                                  renderDoneEntryRow(entry),
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {trimmedSearch.length === 0 && colCount > DONE_PREVIEW_LIMIT ? (
                        <button
                          type="button"
                          data-testid="kanban-done-collapse-button"
                          onClick={() => setDoneExpanded(false)}
                          className="inline-flex h-[28px] w-full items-center justify-center gap-1 rounded-[6px] border-0 bg-transparent px-2 text-[12px] font-medium leading-4 text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                        >
                          <StudioIcon name="chevron-down" size="xs" className="rotate-180" aria-hidden />
                          <span>收起（仅显示前 {DONE_PREVIEW_LIMIT} 项）</span>
                        </button>
                      ) : null}
                    </div>
                  )
                ) : (
                  /* 非已完成活跃列：精致 Linear 风格卡片 */
                  <div className="space-y-2">
                    {colWorkItems.map((wi) => (
                      <WorkItemCard
                        key={wi.id}
                        item={wi}
                        linkedJobs={linkedJobsByWorkItemId.get(wi.id) ?? []}
                        currentMemberId={currentMemberId}
                        searchQuery={searchQuery}
                        onOpen={(id) => onOpenWorkItem?.(id)}
                        onOpenInDock={onOpenWorkItemInDock}
                        onOpenReport={onOpenWorkItemReport}
                        onFocusNeedsYou={onFocusNeedsYou}
                        onQuickDispatch={onQuickDispatchWorkItem}
                        onOpenDiscussion={onOpenWorkItemDiscussion}
                        onClaim={(item) => void handleClaimWorkItem(item)}
                        onComplete={(item) => void handleCompleteWorkItem(item)}
                        onStageChange={(item, nextStatus, nextStage) =>
                          void handleWorkItemStageChange(item, nextStatus, nextStage)
                        }
                        onStatusChange={(item, next) =>
                          void handleWorkItemStatusChange(item, next)
                        }
                        onArchive={
                          projectId
                            ? (item) => {
                                void api
                                  .archiveOrDeleteWorkItem(projectId, item.id, "archive")
                                  .then(() => onRefreshWorkItems?.());
                              }
                            : undefined
                        }
                        onOpenJob={(job) => onSelectJob(job.id)}
                        draggable
                        onDragStart={(_, item) => {
                          draggedWorkItemRef.current = item;
                        }}
                      />
                    ))}
                    {colJobs.map((job) => {
                      const isBlockedQueued =
                        job.status === "queued" && Boolean(job.blockedReason?.trim());
                      const statusMeta = isBlockedQueued
                        ? {
                            label: "已受阻",
                            dotTone: "warning" as StatusDotTone,
                            textClass: "text-[var(--warning,var(--gs-warning))]",
                            dotClass: "gs-dot-warning",
                            active: false,
                          }
                        : JOB_STATUS_META[job.status];
                      const staleness = jobStalenessMap.get(job.id);
                      const isActive =
                        job.status === "starting" ||
                        job.status === "running" ||
                        job.status === "needs_input";
                      const showWorkerStatusRow =
                        isActive || (job.status === "queued" && !isBlockedQueued);
                      const workerPhaseText = formatKanbanLivePhase(
                        job.liveActivity,
                        job.status,
                      );
                      const toolCallsCount = job.liveActivity?.toolCallCount ?? 0;
                      const depNames = job.dependsOnJobIds
                        .map(
                          (depId) => jobTitleMap.get(depId) ?? depId.slice(0, 8),
                        );
                      const isWaitingDeps = job.ticketStatus === "waiting_deps";
                      const depBlockedCount =
                        job.dependencyBlocked?.abnormalUpstreams?.length ?? 0;
                      const depSignal = isWaitingDeps
                        ? resolveWorkerJobSignal(job.status, {
                            ticketStatus: job.ticketStatus,
                            dependencyProgress: job.dependencyProgress,
                            dependencyBlocked: job.dependencyBlocked,
                          })
                        : null;
                      const displayBadgeLabel = depSignal?.label ?? statusMeta.label;
                      const displayDotTone: StatusDotTone = isWaitingDeps
                        ? depBlockedCount > 0
                          ? "warning"
                          : "neutral"
                        : statusMeta.dotTone;
                      const displayTextClass = isWaitingDeps
                        ? depBlockedCount > 0
                          ? "text-[var(--warning,var(--gs-warning))]"
                          : "text-[var(--muted-foreground,var(--gs-text-muted))]"
                        : statusMeta.textClass;

                      return (
                        <div
                          key={job.id}
                          role="button"
                          tabIndex={0}
                          data-testid={`kanban-job-card-${job.id}`}
                          onClick={() => onSelectJob(job.id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              onSelectJob(job.id);
                            }
                          }}
                          className={`gs-v2-board-card gs-squircle min-w-0 overflow-hidden group cursor-pointer space-y-2 text-left ${
                            staleness?.isStale ? "gs-v2-board-card-stale" : ""
                          }`}
                        >
                          {/* 顶部标识与状态行：单行零挤压 */}
                          <div className="flex items-center justify-between gap-2 min-w-0">
                            <span
                              title={`${job.roleLabel} · ${job.id}`}
                              className="min-w-0 max-w-[120px] truncate text-[11px] font-medium leading-[15px] text-[var(--muted-foreground,var(--gs-text-secondary))]"
                            >
                              {job.roleLabel}
                            </span>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <span
                                className={`inline-flex items-center gap-1 text-[11px] font-medium leading-[15px] ${displayTextClass}`}
                              >
                                <StatusDot
                                  tone={displayDotTone}
                                  size={6}
                                  pulse={Boolean(statusMeta.active && !isWaitingDeps)}
                                />
                                <span>{displayBadgeLabel}</span>
                              </span>

                              {onDeleteJob && (
                                <button
                                  type="button"
                                  aria-label={`清理任务 ${job.taskTitle}`}
                                  data-testid={`kanban-delete-job-${job.id}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openSingleDeleteModal({
                                      kind: "job",
                                      id: job.id,
                                      title: job.taskTitle,
                                      statusLabel: statusMeta.label,
                                      isActiveRunning:
                                        job.status === "running" ||
                                        job.status === "starting",
                                      staleReason: staleness?.reason ?? null,
                                    });
                                  }}
                                  className="gs-icon-btn rounded-md p-1 opacity-65 group-hover:opacity-100 focus-visible:opacity-100 gs-text-muted hover:text-[var(--gs-danger)]"
                                  title="清理 / 删除任务"
                                >
                                  <StudioIcon name="trash" size="xs" />
                                </button>
                              )}
                            </div>
                          </div>

                          {/* 标题 */}
                          <div className="min-w-0 text-[13px] font-semibold leading-[1.42] text-[var(--gs-text)] line-clamp-2 break-words [overflow-wrap:anywhere]">
                            {job.taskTitle}
                          </div>

                          {/* 执行态 Worker 实时状态条：整行可点击直接进入实时对话流 */}
                          {showWorkerStatusRow && (
                            <button
                              type="button"
                              data-testid={`kanban-job-workers-row-${job.id}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                (onOpenWorkerChat ?? onSelectJob)(job.id);
                              }}
                              title="点击进入该 Worker 的实时对话并直接发消息"
                              className="flex w-full items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-1.5 py-1 text-left text-[11px] leading-[15px] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                            >
                              <span className="inline-flex items-center gap-1.5 min-w-0 gs-text-secondary">
                                <StatusSignalIndicator
                                  signal={resolveWorkerJobSignal(job.status, {
                                    isBlockedQueued,
                                  })}
                                  showQuietIcon
                                />
                                <StudioIcon name="cpu" size="xs" tone="muted" />
                                <span className="font-semibold text-[var(--foreground,var(--gs-text))] shrink-0">
                                  {Math.max(
                                    1,
                                    job.activeWorkersCount ??
                                      job.workerSessions?.length ??
                                      1,
                                  )}{" "}
                                  Worker
                                </span>
                                {workerPhaseText && (
                                  <span className="truncate text-[var(--muted-foreground,var(--gs-text-secondary))]">
                                    · {workerPhaseText}
                                  </span>
                                )}
                                {toolCallsCount > 0 && (
                                  <span className="shrink-0 font-mono text-[11px] leading-[15px] text-[var(--faint-foreground,var(--gs-text-muted))]">
                                    · {toolCallsCount}步
                                  </span>
                                )}
                              </span>
                              <span
                                data-testid={`kanban-open-worker-chat-${job.id}`}
                                className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium leading-[15px] text-[var(--muted-foreground,var(--gs-text-secondary))]"
                              >
                                <StudioIcon name="message" size="xs" />
                                <span>实时对话</span>
                              </span>
                            </button>
                          )}

                          {/* 阻塞/过期合并提示条（不拥挤、一眼扫清） */}
                          {(job.blockedReason || staleness?.isStale) && (
                            <div className="gs-callout gs-callout-warning flex items-start gap-1.5 rounded-lg px-2 py-1.5 text-[11px] leading-snug text-[var(--gs-text-secondary)]">
                              {staleness?.isStale && (
                                <span
                                  data-testid={`kanban-stale-badge-${job.id}`}
                                  title={staleness.reason ?? "任务已过期"}
                                  className="shrink-0 text-[11px] font-semibold leading-[15px] text-[var(--warning,var(--gs-warning))]"
                                >
                                  已过期
                                </span>
                              )}
                              <span className="min-w-0 line-clamp-2">
                                {job.blockedReason ?? staleness?.reason}
                              </span>
                            </div>
                          )}

                          {/* 报错或简明摘要 */}
                          {(job.lastError || job.resultSummary) && (
                            <p
                              className={`min-w-0 text-[11px] leading-relaxed line-clamp-2 break-words [overflow-wrap:anywhere] ${
                                job.lastError
                                  ? "gs-status-text-danger"
                                  : "gs-text-muted"
                              }`}
                            >
                              {job.lastError ?? job.resultSummary}
                            </p>
                          )}

                          {depNames.length > 0 && (
                            <div
                              data-testid={`kanban-job-deps-${job.id}`}
                              title={`前置依赖：${depNames.join("、")}`}
                              className={`truncate rounded-md px-2 py-1 text-[11px] ${
                                isWaitingDeps && depBlockedCount > 0
                                  ? "gs-callout gs-callout-warning gs-status-text-warning"
                                  : "bg-[var(--gs-surface-subtle)] gs-text-muted"
                              }`}
                            >
                              {isWaitingDeps && job.dependencyProgress
                                ? `前置 (${job.dependencyProgress.satisfied}/${job.dependencyProgress.total}): ${depNames.join(" / ")}`
                                : `前置: ${depNames.join(" / ")}`}
                            </div>
                          )}

                          {/* 产物链接芯片 */}
                          {job.deliverables && job.deliverables.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1">
                              {job.deliverables.slice(0, 2).map((doc) => (
                                <button
                                  key={doc.path}
                                  type="button"
                                  data-testid="kanban-deliverable-chip"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (doc.kind === "image" && doc.rawUrl) {
                                      const jobImages: MediaLightboxItem[] = (
                                        job.deliverables ?? []
                                      )
                                        .filter((d) => d.kind === "image" && Boolean(d.rawUrl))
                                        .map((d) => ({
                                          id: `kanban-img:${job.id}:${d.path}`,
                                          src: resolveMediaUrl(d.rawUrl!),
                                          alt: d.title || d.name,
                                          title: d.name,
                                          sourcePath: d.path,
                                          sourceLabel: job.taskTitle,
                                          wikiPath: d.path,
                                        }));
                                      const idx = jobImages.findIndex(
                                        (x) => x.sourcePath === doc.path,
                                      );
                                      if (jobImages.length > 0) {
                                        setDeliverableLightbox({
                                          items: jobImages,
                                          index: idx >= 0 ? idx : 0,
                                        });
                                        return;
                                      }
                                    }
                                    if (onOpenKnowledgePath) {
                                      onOpenKnowledgePath(doc.path);
                                    } else {
                                      onSelectJob(job.id);
                                    }
                                  }}
                                  title={doc.path}
                                  className="inline-flex h-[24px] max-w-[150px] items-center gap-1 rounded-[6px] border-0 bg-[var(--board-column-bg,var(--gs-surface-subtle))] px-1.5 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-secondary))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                                >
                                  {doc.kind === "image" ? (
                                    <StudioIcon name="image" size="xs" tone="muted" />
                                  ) : (
                                    <StudioIcon name="file-text" size="xs" tone="muted" />
                                  )}
                                  <span className="truncate">{doc.name}</span>
                                </button>
                              ))}
                              {job.deliverables.length > 2 && (
                                <span className="rounded bg-[var(--gs-surface-subtle)] px-1.5 py-0.5 text-[11px] gs-text-muted">
                                  +{job.deliverables.length - 2}
                                </span>
                              )}
                            </div>
                          )}

                          {/* 底部精简元数据与快捷操作 */}
                          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--gs-board-hairline)] text-[11px] gs-text-muted tabular-nums min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
                              <span className="font-mono truncate">
                                {job.effectiveModelLabel ??
                                  job.modelId ??
                                  job.agentId}
                              </span>
                              <span>·</span>
                              <LiveJobElapsedLabel job={job} fallbackNowMs={nowMs} />
                              {job.gateStatus === "passed" && (
                                <span
                                  title={UI_HELP_COPY.deterministicGate.body}
                                  className="gs-text-secondary shrink-0"
                                >
                                  · 门禁✓
                                </span>
                              )}
                              {job.gateStatus === "failed" && (
                                <span
                                  title={UI_HELP_COPY.deterministicGate.body}
                                  className="gs-status-text-danger shrink-0"
                                >
                                  · 门禁×
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              {(job.status === "failed" ||
                                job.status === "stopped") &&
                                onRetryJob && (
                                  <button
                                    type="button"
                                    data-testid={`kanban-retry-job-${job.id}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onRetryJob(job.id, "incremental");
                                    }}
                                    className="gs-btn-success inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-[11px] font-medium transition"
                                  >
                                    <StudioIcon name="retry" size="xs" />
                                    <span>重试</span>
                                  </button>
                                )}
                              {isActive && onStopJob && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onStopJob(job.id);
                                  }}
                                  className="gs-btn-danger inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-[11px] font-medium transition"
                                >
                                  <StudioIcon name="stop" size="xs" />
                                  <span>停止</span>
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    {colDagTasks.map((task) => {
                      const staleness = dagStalenessMap.get(task.id);
                      return (
                        <div
                          key={task.id}
                          role="button"
                          tabIndex={0}
                          data-testid={`kanban-dag-card-${task.id}`}
                          onClick={() => onSelectDagTask?.(task.id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              onSelectDagTask?.(task.id);
                            }
                          }}
                          className={`gs-v2-board-card gs-squircle group cursor-pointer space-y-2 text-left ${
                            staleness?.isStale ? "gs-v2-board-card-stale" : ""
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="inline-flex items-center gap-1 font-mono text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                              <span>DAG</span>
                              <span aria-hidden="true">·</span>
                              <PriorityMicroText priority={task.priority} />
                            </span>
                            <div className="flex items-center gap-1.5">
                              {staleness?.isStale && (
                                <span
                                  data-testid={`kanban-stale-badge-${task.id}`}
                                  title={staleness.reason ?? "任务已过期"}
                                  className="text-[11px] font-medium leading-[15px] text-[var(--warning,var(--gs-warning))]"
                                >
                                  已过期
                                </span>
                              )}
                              <span className="text-[11px] gs-text-muted">
                                {TASK_STATUS_LABELS[task.status]}
                              </span>
                              {onDeleteDagTask && (
                                <button
                                  type="button"
                                  aria-label={`清理 DAG 任务 ${task.title}`}
                                  data-testid={`kanban-delete-dag-${task.id}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openSingleDeleteModal({
                                      kind: "dag",
                                      id: task.id,
                                      title: task.title,
                                      statusLabel:
                                        TASK_STATUS_LABELS[task.status],
                                      isActiveRunning:
                                        task.status === "in_progress",
                                      staleReason: staleness?.reason ?? null,
                                    });
                                  }}
                                  className="gs-icon-btn rounded-md p-1 opacity-65 group-hover:opacity-100 focus-visible:opacity-100 gs-text-muted hover:text-[var(--gs-danger)]"
                                  title="清理 / 删除任务"
                                >
                                  <StudioIcon name="trash" size="xs" />
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="text-[13px] font-semibold leading-[1.4] text-[var(--gs-text)] line-clamp-2">
                            {task.title}
                          </div>

                          {staleness?.isStale && staleness.reason && (
                            <div className="gs-callout gs-callout-warning rounded-lg px-2 py-1 text-[11px] text-[var(--gs-text-secondary)]">
                              {staleness.reason}
                            </div>
                          )}

                          <div className="space-y-1">
                            <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--gs-surface-subtle)]">
                              <div
                                className="h-full rounded-full bg-[var(--gs-accent)]"
                                style={{ width: `${task.progressPct}%` }}
                              />
                            </div>
                            <div className="flex items-center justify-between text-[11px] gs-text-muted tabular-nums">
                              <span>
                                {formatRelativeTimeZh(
                                  task.updatedAt || task.createdAt,
                                  nowMs,
                                )}
                              </span>
                              <span>{task.progressPct}%</span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
          </div>
          </div>
          </>
            );
          })()}
        </div>
      )}

      {createModalOpen && projectId && (
        <WorkItemCreateModal
          projectId={projectId}
          members={projectMembers}
          currentMemberId={currentMemberId}
          onClose={() => setCreateModalOpen(false)}
          onCreated={() => {
            void onRefreshWorkItems?.();
            if (viewMode === "gantt") void loadTimeline();
          }}
        />
      )}

      {/* 单条删除/归档二次确认弹窗 */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="确认清理任务"
          data-testid="kanban-delete-modal"
          className="gs-modal-backdrop gs-modal-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
          onClick={closeSingleDeleteModal}
        >
          <div
            className="gs-surface-elevated w-full max-w-md rounded-2xl border p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-[var(--gs-text)]">
                  确认清理该任务？
                </h3>
                <p className="text-xs gs-text-muted">
                  「{deleteTarget.title}」（{deleteTarget.statusLabel}）
                </p>
              </div>
              <button
                type="button"
                disabled={deleteSubmitting}
                onClick={closeSingleDeleteModal}
                aria-label="关闭确认弹窗"
                title="关闭"
                className="gs-icon-btn rounded-lg p-1 gs-text-muted"
              >
                <StudioIcon name="close" size="md" />
              </button>
            </div>

            {deleteTarget.isActiveRunning && (
              <div className="gs-callout gs-callout-warning rounded-xl px-3 py-2 text-xs text-[var(--gs-text)]">
                任务运行中，清理前会自动安全停止。
              </div>
            )}

            {deleteTarget.staleReason && (
              <div className="gs-callout gs-callout-neutral rounded-xl px-3 py-2 text-xs gs-text-secondary">
                系统识别原因：{deleteTarget.staleReason}
              </div>
            )}

            <div className="space-y-2 text-xs">
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-3">
                <input
                  type="radio"
                  name="delete-mode"
                  checked={deleteMode === "archive"}
                  onChange={() => {
                    setDeleteMode("archive");
                    setDeleteModalError(null);
                  }}
                  className="mt-0.5"
                />
                <div className="space-y-0.5">
                  <div className="font-semibold text-[var(--gs-text)]">
                    移出看板并归档（推荐）
                  </div>
                  <div className="text-[11px] gs-text-muted">
                    保留记录，可随时在「已归档」恢复。
                  </div>
                </div>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--gs-border)] p-3">
                <input
                  type="radio"
                  name="delete-mode"
                  checked={deleteMode === "permanent"}
                  onChange={() => {
                    setDeleteMode("permanent");
                    setDeleteModalError(null);
                  }}
                  className="mt-0.5"
                />
                <div className="space-y-0.5">
                  <div className="font-semibold gs-status-text-danger">
                    彻底永久删除（不可恢复）
                  </div>
                  <div className="text-[11px] gs-text-muted">
                    永久移除，不可撤销。
                  </div>
                </div>
              </label>
            </div>

            {deleteModalError && (
              <div
                role="alert"
                data-testid="kanban-delete-modal-error"
                className="gs-callout gs-callout-danger rounded-xl px-3 py-2 text-xs text-[var(--gs-text)]"
              >
                {deleteModalError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deleteSubmitting}
                onClick={closeSingleDeleteModal}
                className="inline-flex h-[32px] items-center rounded-[7px] border-0 bg-transparent px-3 text-[12px] font-medium leading-4 text-[var(--muted-foreground,var(--gs-text-secondary))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
              >
                取消
              </button>
              <button
                type="button"
                data-testid="kanban-delete-confirm-button"
                disabled={deleteSubmitting}
                onClick={() => void handleConfirmSingleDelete()}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                  deleteMode === "permanent" ? "gs-btn-danger" : "gs-btn-primary"
                }`}
              >
                {deleteSubmitting && (
                  <StudioIcon name="loader" size="sm" spin />
                )}
                <span>
                  {deleteModalError
                    ? deleteMode === "permanent"
                      ? "重试彻底删除"
                      : "重试移出看板"
                    : deleteMode === "permanent"
                      ? "确认彻底删除"
                      : "确认移出看板"}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 批量清理过期/受阻任务弹窗 */}
      {batchModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="批量清理过期与受阻任务"
          data-testid="kanban-batch-cleanup-modal"
          className="gs-modal-backdrop gs-modal-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
          onClick={() => !batchSubmitting && setBatchModalOpen(false)}
        >
          <div
            className="gs-surface-elevated w-full max-w-lg max-h-[85vh] flex flex-col rounded-2xl border p-5 space-y-3.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-[var(--gs-text)]">
                  批量清理过期与受阻任务
                </h3>
                <p className="text-[12px] gs-text-muted">
                  执行中与已完成任务不会被批量清理。
                </p>
              </div>
              <button
                type="button"
                aria-label="关闭批量清理弹窗"
                disabled={batchSubmitting}
                onClick={() => setBatchModalOpen(false)}
                className="gs-icon-btn rounded-lg p-1 gs-text-muted"
              >
                <StudioIcon name="close" size="md" />
              </button>
            </div>

            {/* 预设范围选择（#39：预设项转 StudioSelect） */}
            <div className="flex items-center gap-2">
              <div className="w-[180px] shrink-0">
                <StudioSelect
                  testId="kanban-cleanup-preset-select"
                  ariaLabel="清理范围预设"
                  value={batchPreset}
                  onChange={(v) => handleSelectBatchPreset(v as BatchCleanupPreset)}
                  options={CLEANUP_PRESETS.map((preset) => ({
                    value: preset.key,
                    label: preset.label,
                  }))}
                  size="sm"
                  className="w-full"
                />
              </div>
              <span className="min-w-0 truncate text-[11px] gs-text-muted">
                {CLEANUP_PRESETS.find((p) => p.key === batchPreset)?.desc}
              </span>
            </div>

            {/* 候选勾选清单 */}
            <div className="flex-1 min-h-0 overflow-y-auto gs-scroll-pane rounded-xl border border-[var(--gs-border)] divide-y divide-[var(--gs-board-hairline)]">
              {allCleanableItems.length === 0 ? (
                <div className="p-6 text-center text-xs gs-text-muted">
                  当前没有需要清理的过期或受阻任务。
                </div>
              ) : (
                allCleanableItems.map((item) => {
                  const checked = batchSelectedKeys.has(item.key);
                  return (
                    <label
                      key={item.key}
                      className="flex cursor-pointer items-start gap-2.5 px-3 py-2.5 text-xs hover:bg-[var(--gs-surface-hover)] transition"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setBatchSelectedKeys((prev) => {
                            const next = new Set(prev);
                            if (next.has(item.key)) next.delete(item.key);
                            else next.add(item.key);
                            return next;
                          });
                        }}
                        className="gs-checkbox mt-0.5"
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="min-w-0 flex-1 truncate font-medium text-[var(--gs-text)]">
                            {item.title}
                          </span>
                          <span className="text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                            {item.statusLabel}
                          </span>
                          {item.isStale && (
                            <span className="text-[11px] font-medium leading-[15px] text-[var(--warning,var(--gs-warning))]">
                              已过期
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] gs-text-muted truncate">
                          {item.reason}
                        </div>
                      </div>
                    </label>
                  );
                })
              )}
            </div>

            {batchModalError && (
              <div
                role="alert"
                data-testid="kanban-batch-modal-error"
                className="gs-callout gs-callout-danger rounded-xl px-3 py-2 text-xs text-[var(--gs-text)]"
              >
                {batchModalError}
              </div>
            )}

            {/* 模式选择 + 提交栏 */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] gs-text-secondary">
                <input
                  type="checkbox"
                  checked={batchMode === "permanent"}
                  onChange={(e) => {
                    setBatchMode(e.target.checked ? "permanent" : "archive");
                    setBatchModalError(null);
                  }}
                  className="gs-checkbox"
                />
                <span>彻底删除（不可撤销）</span>
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={batchSubmitting}
                  onClick={() => {
                    setBatchModalOpen(false);
                    setBatchModalError(null);
                  }}
                  className="inline-flex h-[32px] items-center rounded-[7px] border-0 bg-transparent px-3 text-[12px] font-medium leading-4 text-[var(--muted-foreground,var(--gs-text-secondary))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                >
                  取消
                </button>
                <button
                  type="button"
                  data-testid="kanban-batch-cleanup-confirm"
                  disabled={batchSelectedKeys.size === 0 || batchSubmitting}
                  onClick={() => void handleConfirmBatchCleanup()}
                  className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold disabled:opacity-45"
                >
                  {batchSubmitting ? (
                    <StudioIcon name="loader" size="sm" spin />
                  ) : (
                    <StudioIcon name="check" size="sm" />
                  )}
                  <span>
                    {batchMode === "permanent"
                      ? `彻底删除 (${batchSelectedKeys.size})`
                      : `移出看板 (${batchSelectedKeys.size})`}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 软删除后即时撤销 Toast */}
      {undoBanner && (
        <div
          role="status"
          data-testid="kanban-undo-toast"
          className="gs-board-undo-toast fixed bottom-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-xl px-4 py-2.5 text-xs"
        >
          <span>{undoBanner.label}</span>
          <button
            type="button"
            data-testid="kanban-undo-button"
            disabled={undoBusy}
            onClick={() => void handleUndoCleanup()}
            className="inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 bg-[color-mix(in_oklab,currentColor_16%,transparent)] px-2 text-[11px] font-semibold leading-[15px] transition-colors hover:bg-[color-mix(in_oklab,currentColor_26%,transparent)] disabled:opacity-50"
          >
            <StudioIcon name="undo" size="xs" />
            <span>{undoBusy ? "恢复中…" : "撤销恢复"}</span>
          </button>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => setUndoBanner(null)}
            className="opacity-70 hover:opacity-100"
          >
            <StudioIcon name="close" size="sm" />
          </button>
        </div>
      )}
      <MediaLightbox
        open={Boolean(deliverableLightbox)}
        items={deliverableLightbox?.items ?? []}
        index={deliverableLightbox?.index ?? 0}
        onIndexChange={(next) =>
          setDeliverableLightbox((prev) =>
            prev ? { ...prev, index: next } : null,
          )
        }
        onClose={() => setDeliverableLightbox(null)}
        extraActions={
          onOpenKnowledgePath
            ? (item) =>
                item.wikiPath ? (
                  <button
                    type="button"
                    onClick={() => {
                      const targetPath = item.wikiPath!;
                      setDeliverableLightbox(null);
                      onOpenKnowledgePath(targetPath);
                    }}
                    className="inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 bg-transparent px-2 text-[11px] font-medium leading-[15px] text-[var(--foreground,var(--gs-text))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                  >
                    <StudioIcon name="external-link" size="xs" />
                    <span>打开位置</span>
                  </button>
                ) : null
            : undefined
        }
      />
    </div>
  );
}
