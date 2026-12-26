import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  computeBatchCleanupCandidates,
  evaluateDagTaskStaleness,
  evaluateWorkerJobStaleness,
  type ProjectOrgMember,
  type WorkItem,
} from "@gamestudio/protocol";
import { api, type ProjectDispatchState, type WorkerJob } from "../../../lib/api";
import { lazyWithRetry } from "../../../lib/lazy-with-retry";
import { buildMemberSelectOptions } from "../../../lib/member-display";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import { formatLiveActivityHeadline } from "../../../lib/worker-stream-presenter";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import {
  clearAllBoardFilters,
  clearProjectOverviewCache,
  countActiveBoardFilters,
  requestBoardArchivedToggle,
  requestBoardBatchCleanup,
  requestBoardDepToggleAdd,
  requestBoardGanttJumpToday,
  requestBoardGanttToggleUnscheduled,
  setBoardDependencyOptions,
  setBoardExpandLinkedTickets,
  setBoardGanttOptions,
  setBoardLifecycleFilter,
  setBoardMemberFilter,
  setBoardMilestoneOnly,
  setBoardPhaseFilter,
  setBoardPriorityFilter,
  setBoardQuickFilterExact,
  setBoardSearchQuery,
  useBoardFilterState,
} from "../../../lib/v3/use-project-overview-data";
import type { BoardView } from "../../../lib/v3/workspace-state";
import type {
  BoardBatchCleanupPayload,
  BoardDeleteOptions,
  BoardRestorePayload,
} from "../../ProjectTaskKanbanBoard";
import { StudioIcon, type StudioIconName } from "../../icons";
import { RightDockUtilityCluster } from "../../right-dock";
import { Button } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { FilterTrigger } from "../../ui/FilterTrigger";
import { IconActionButton } from "../../ui/IconActionButton";
import { Menu, type MenuItem } from "../../ui/Menu";
import { StudioTooltip } from "../../ui/StudioTooltip";
import { Col2RestoreTrigger } from "../shell/Col2DomainHost";
import {
  setWorkCol2SelectedItemId,
  useWorkCol2State,
} from "../../../lib/v3/work-col2-store";
import { BoardFilterPopover, type BoardFilterCounts } from "./BoardFilterPopover";
import "../../../styles/work-detail-v5.css";

const WorkItemDetailCanvas = lazyWithRetry(() =>
  import("./WorkItemDetailCanvas").then((m) => ({
    default: m.WorkItemDetailCanvas,
  })),
);

const BOARD_VIEW_TABS: ReadonlyArray<{
  value: BoardView;
  label: string;
  icon: StudioIconName;
  tooltip: string;
  testId: string;
}> = [
  {
    value: "overview",
    label: "概览",
    icon: "grid-overview",
    tooltip: "概览 · 项目进度与关键任务",
    testId: "board-view-switcher-overview",
  },
  {
    value: "kanban",
    label: "看板",
    icon: "kanban",
    tooltip: "看板 · 5 列任务流转",
    testId: "board-view-switcher-kanban",
  },
  {
    value: "list",
    label: "列表",
    icon: "table",
    tooltip: "列表 · 紧凑表格明细",
    testId: "board-view-switcher-list",
  },
  {
    value: "gantt",
    label: "甘特",
    icon: "gantt-chart",
    tooltip: "甘特 · 排期与里程碑",
    testId: "board-view-switcher-gantt",
  },
  {
    value: "dependency",
    label: "依赖",
    icon: "network",
    tooltip: "依赖 · DAG 与关键路径",
    testId: "board-view-switcher-dependency",
  },
];

const WEEK_MS = 7 * 86_400_000;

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

function mapJobToFiveColDone(job: WorkerJob): boolean {
  return job.status === "done";
}

function mapDagToFiveColDone(status: string): boolean {
  return status === "done" || status === "cancelled";
}

/**
 * Unified UI v3 Track 3 任务看板工作区主页：
 * - 单行 48px 页眉（QuietTabs 5 视图 · 极轻纯文字进度 · 可展开搜索 · 单筛选浮层 · ⋯ 菜单 · [+ 新建] · RightDockUtilityCluster）
 * - 页眉下方 0 常驻第二排按钮条
 * - 统一管理筛选状态，联动概览 / 看板 / 列表 / 甘特 / 依赖 5 视图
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
  const [searchExpanded, setSearchExpanded] = useState(false);
  const [filterPopoverOpen, setFilterPopoverOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [workersPopoverOpen, setWorkersPopoverOpen] = useState(false);
  const [workersPopoverPos, setWorkersPopoverPos] = useState<{ top: number; left: number }>({
    top: 56,
    left: 16,
  });

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const desktopFilterBtnRef = useRef<HTMLButtonElement | null>(null);
  const mobileFilterBtnRef = useRef<HTMLButtonElement | null>(null);
  const activeFilterAnchorRef = useRef<HTMLElement | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement | null>(null);
  const workersBtnRef = useRef<HTMLButtonElement | null>(null);
  const workersPanelRef = useRef<HTMLDivElement | null>(null);
  const desktopTabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const prevProjectIdRef = useRef<string>("");

  const projectId = project?.id ?? "";
  const workCol2State = useWorkCol2State(projectId);
  const selectedWorkItemId = v3?.selectedWorkItemId ?? workCol2State.selectedItemId ?? null;
  const dispatchVersion = studio?.dispatchVersionByProject?.[projectId] ?? 0;
  const workItemsVersion = studio?.workItemsVersionByProject?.[projectId] ?? 0;
  const orgMembersVersion = studio?.orgMembersVersionByProject?.[projectId] ?? 0;
  const boardView = v3?.boardView ?? "overview";
  const effectiveBoardView: BoardView =
    boardView === "overview" && studio?.projectViewMode === "board"
      ? "kanban"
      : boardView;
  const filterState = useBoardFilterState(projectId);
  const lastCreateSeqRef = useRef(filterState.createRequestSeq);

  const isSearchVisible = searchExpanded || filterState.searchQuery.length > 0;

  useEffect(() => {
    if (filterState.createRequestSeq > lastCreateSeqRef.current) {
      lastCreateSeqRef.current = filterState.createRequestSeq;
      setCreateModalOpen(true);
    }
  }, [filterState.createRequestSeq]);

  // Global "/" keyboard shortcut to expand and focus inline search
  useEffect(() => {
    if (!projectId) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== "/" || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      const target = ev.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          target.isContentEditable
        ) {
          return;
        }
      }
      ev.preventDefault();
      setSearchExpanded(true);
      window.setTimeout(() => {
        searchInputRef.current?.focus();
      }, 0);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [projectId]);

  // Position & dismiss running workers popover (never takes document flow)
  const updateWorkersPopoverPos = useCallback(() => {
    const anchor = workersBtnRef.current;
    if (!anchor || typeof window === "undefined") return;
    const vw = window.innerWidth || 1440;
    const rect = anchor.getBoundingClientRect();
    const width = 340;
    const left = Math.max(8, Math.min(rect.right - width, vw - width - 8));
    setWorkersPopoverPos({ top: rect.bottom + 6, left });
  }, []);

  useLayoutEffect(() => {
    if (!workersPopoverOpen) return;
    updateWorkersPopoverPos();
  }, [workersPopoverOpen, updateWorkersPopoverPos]);

  useEffect(() => {
    if (!workersPopoverOpen) return;
    const onMouseDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (workersPanelRef.current?.contains(target)) return;
      if (workersBtnRef.current?.contains(target)) return;
      setWorkersPopoverOpen(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        setWorkersPopoverOpen(false);
      }
    };
    const onResize = () => updateWorkersPopoverPos();
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
    };
  }, [updateWorkersPopoverPos, workersPopoverOpen]);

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

  useEffect(() => {
    if (typeof window === "undefined" || !projectId) return;
    let highlightTimer: number | null = null;
    let retryTimer: number | null = null;
    const onHighlight = (ev: Event) => {
      const detail = (ev as CustomEvent<{ projectId?: string; itemId?: string }>).detail;
      if (!detail || detail.projectId !== projectId || !detail.itemId) return;
      const selector = `[data-testid="kanban-work-item-card-${detail.itemId}"]`;
      const apply = (attempt: number) => {
        const el = document.querySelector(selector) as HTMLElement | null;
        if (!el) {
          if (attempt < 8) {
            retryTimer = window.setTimeout(() => apply(attempt + 1), 150);
          }
          return;
        }
        el.scrollIntoView({ block: "center", inline: "nearest" });
        el.setAttribute("data-highlighted", "true");
        if (highlightTimer) window.clearTimeout(highlightTimer);
        highlightTimer = window.setTimeout(() => {
          el.removeAttribute("data-highlighted");
        }, 3500);
      };
      apply(0);
    };
    window.addEventListener("gs:board-highlight-work-item", onHighlight);
    return () => {
      window.removeEventListener("gs:board-highlight-work-item", onHighlight);
      if (highlightTimer) window.clearTimeout(highlightTimer);
      if (retryTimer) window.clearTimeout(retryTimer);
    };
  }, [projectId]);

  useEffect(() => {
    const prevId = prevProjectIdRef.current;
    prevProjectIdRef.current = projectId;
    if (prevId && prevId !== projectId) {
      v3?.setSelectedWorkItemId?.(null);
      setWorkCol2SelectedItemId(prevId, null);
    }
  }, [projectId, v3]);

  const handleBackToBoard = useCallback(() => {
    v3?.setSelectedWorkItemId?.(null);
    if (projectId) {
      setWorkCol2SelectedItemId(projectId, null);
    }
  }, [projectId, v3]);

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

  const handleQuickDispatchWorkItem = useCallback(
    (item: WorkItem) => {
      if (!project) return;
      const linked = jobs.find(
        (j) =>
          j.itemId === item.id &&
          (j.status === "running" || j.status === "starting" || j.status === "needs_input"),
      );
      if (linked) {
        rightDockActions?.openRightDockPane({
          kind: "worker_session",
          payload: { projectId: project.id, jobId: linked.id },
        });
        return;
      }
      if (typeof api.dispatchTicketFromWorkItem === "function") {
        void api
          .dispatchTicketFromWorkItem(project.id, item.id, {
            title: item.title,
            mandate: item.descriptionMd || item.title,
          })
          .then((res) => {
            studio?.bumpWorkItemsVersion?.(project.id);
            void loadData();
            rightDockActions?.openRightDockPane({
              kind: "worker_session",
              payload: { projectId: project.id, jobId: res.ticketId },
            });
          })
          .catch(() => {
            rightDockActions?.openRightDockPane({
              kind: "work_item",
              payload: { projectId: project.id, itemId: item.id },
            });
          });
        return;
      }
      rightDockActions?.openRightDockPane({
        kind: "work_item",
        payload: { projectId: project.id, itemId: item.id },
      });
    },
    [jobs, loadData, project, rightDockActions, studio],
  );

  const handleOpenWorkItemDiscussion = useCallback(
    (item: WorkItem) => {
      if (!project) return;
      if (v3?.enterProjectComm) {
        v3.enterProjectComm(project.id, {
          navigationMode: "peer",
          selection: item.assigneeMemberId
            ? { kind: "member", memberId: item.assigneeMemberId }
            : { kind: "supervisor" },
        });
        return;
      }
      studio?.openProjectView?.(project.id, "comm", { navigationMode: "peer" });
    },
    [project, studio, v3],
  );

  const activeWorkItems = useMemo(
    () => workItems.filter((w) => w.archivedAt == null),
    [workItems],
  );
  const allWorkItemIds = useMemo(
    () => new Set(workItems.map((w) => w.id)),
    [workItems],
  );
  const orgBoardEnabled =
    studio?.orgFeatureFlags?.org_work_items_board_v1 !== false &&
    Boolean(projectId || workItems.length > 0);

  const unlinkedJobs = useMemo(() => {
    if (!orgBoardEnabled || workItems.length === 0 || filterState.expandLinkedTickets) {
      return jobs;
    }
    return jobs.filter((j) => !j.itemId || !allWorkItemIds.has(j.itemId));
  }, [allWorkItemIds, filterState.expandLinkedTickets, jobs, orgBoardEnabled, workItems.length]);

  const progressSummary = useMemo(() => {
    let total = 0;
    let done = 0;
    for (const wi of orgBoardEnabled ? activeWorkItems : []) {
      total += 1;
      if (wi.status === "done" || wi.status === "canceled") done += 1;
    }
    for (const j of unlinkedJobs) {
      total += 1;
      if (mapJobToFiveColDone(j)) done += 1;
    }
    for (const t of dagTasks) {
      total += 1;
      if (mapDagToFiveColDone(t.status)) done += 1;
    }
    return {
      total,
      done,
      pct: total > 0 ? Math.round((done / total) * 100) : 0,
    };
  }, [activeWorkItems, dagTasks, orgBoardEnabled, unlinkedJobs]);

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

  const phaseOptions = useMemo(() => {
    const names = new Set<string>();
    for (const wi of activeWorkItems) {
      names.add(wi.phaseName?.trim() || "未分阶段");
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, "zh-CN"));
  }, [activeWorkItems]);

  const memberFilterOptions = useMemo(
    () => [
      { value: "all", label: "全部成员" },
      { value: "mine", label: "我的任务" },
      { value: "unclaimed", label: "未认领" },
      ...buildMemberSelectOptions({
        members: projectMembers,
        extraMembers: workItems.flatMap((wi) => [wi.owner, wi.assignee]),
        selectedMemberId:
          filterState.memberFilter !== "all" &&
          filterState.memberFilter !== "mine" &&
          filterState.memberFilter !== "unclaimed"
            ? filterState.memberFilter
            : null,
        currentMemberId: studio?.currentMemberId ?? null,
        currentUserId: studio?.user?.id ?? null,
        currentUser: studio?.user ?? null,
      }),
    ],
    [
      filterState.memberFilter,
      projectMembers,
      studio?.currentMemberId,
      studio?.user,
      workItems,
    ],
  );

  const filterCounts = useMemo<BoardFilterCounts>(() => {
    const nowMs = Date.now();
    const jobStatusById = new Map(jobs.map((j) => [j.id, j.status]));
    let staleJobs = 0;
    let staleDags = 0;
    for (const job of jobs) {
      if (evaluateWorkerJobStaleness(job, { nowMs, jobStatusById }).isStale) {
        staleJobs += 1;
      }
    }
    for (const task of dagTasks) {
      if (evaluateDagTaskStaleness(task, { nowMs }).isStale) {
        staleDags += 1;
      }
    }
    const staleItems = activeWorkItems.filter((w) =>
      w.healthFlags?.includes("overdue"),
    ).length;

    const needsYou =
      activeWorkItems.filter((w) => w.status === "needs_you").length +
      jobs.filter((j) => j.status === "needs_input").length;
    const running =
      activeWorkItems.filter((w) => w.status === "in_progress").length +
      jobs.filter((j) => j.status === "running" || j.status === "starting").length;
    const dueSoon = activeWorkItems.filter(
      (w) =>
        w.status !== "done" &&
        w.status !== "canceled" &&
        w.dueAt != null &&
        w.dueAt <= nowMs + WEEK_MS,
    ).length;
    const unassigned = activeWorkItems.filter(
      (w) =>
        w.status !== "done" &&
        w.status !== "canceled" &&
        w.assigneeMemberId == null,
    ).length;

    const q = filterState.searchQuery.trim().toLowerCase();
    const matchedItems = activeWorkItems.filter((item) => {
      if (q) {
        const hay = `#${item.number} WI-${item.number} ${item.title} ${item.descriptionMd} ${item.phaseName} ${item.labels.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (
        filterState.lifecycleFilter === "active" &&
        (item.status === "done" || item.status === "canceled")
      ) {
        return false;
      }
      if (filterState.lifecycleFilter === "stale" && !item.healthFlags?.includes("overdue")) {
        return false;
      }
      if (filterState.priorityFilter !== "all" && item.priority !== filterState.priorityFilter) {
        return false;
      }
      if (
        filterState.phaseFilter !== "all" &&
        (item.phaseName?.trim() || "未分阶段") !== filterState.phaseFilter
      ) {
        return false;
      }
      if (filterState.milestoneOnly && !item.isMilestone) {
        return false;
      }
      if (filterState.quickFilter === "needs_you" && item.status !== "needs_you") {
        return false;
      }
      if (filterState.quickFilter === "running" && item.status !== "in_progress") {
        return false;
      }
      if (
        filterState.quickFilter === "due_soon" &&
        (item.status === "done" ||
          item.status === "canceled" ||
          item.dueAt == null ||
          item.dueAt > nowMs + WEEK_MS)
      ) {
        return false;
      }
      if (
        filterState.quickFilter === "unassigned" &&
        (item.status === "done" ||
          item.status === "canceled" ||
          item.assigneeMemberId != null)
      ) {
        return false;
      }
      const curMemberId = studio?.currentMemberId ?? null;
      if (filterState.memberFilter === "mine" && curMemberId) {
        if (item.assigneeMemberId !== curMemberId && item.ownerMemberId !== curMemberId) {
          return false;
        }
      } else if (filterState.memberFilter === "unclaimed") {
        if (item.assigneeMemberId !== null) return false;
      } else if (filterState.memberFilter !== "all") {
        if (
          item.assigneeMemberId !== filterState.memberFilter &&
          item.ownerMemberId !== filterState.memberFilter
        ) {
          return false;
        }
      }
      return true;
    }).length;

    const totalAll = progressSummary.total;
    const staleTotal = staleItems + staleJobs + staleDags;
    const doneTotal = progressSummary.done;

    return {
      total: totalAll,
      matched: matchedItems,
      active: Math.max(0, totalAll - doneTotal),
      stale: staleTotal,
      needsYou,
      dueSoon,
      running,
      unassigned,
    };
  }, [
    activeWorkItems,
    dagTasks,
    filterState.lifecycleFilter,
    filterState.memberFilter,
    filterState.milestoneOnly,
    filterState.phaseFilter,
    filterState.priorityFilter,
    filterState.quickFilter,
    filterState.searchQuery,
    jobs,
    progressSummary.done,
    progressSummary.total,
    studio?.currentMemberId,
  ]);

  const cleanupCandidatesCount = useMemo(
    () =>
      computeBatchCleanupCandidates(jobs, dagTasks, {
        nowMs: Date.now(),
        preset: "stale_and_blocked",
      }).totalCount,
    [dagTasks, jobs],
  );

  const archivedTotalCount =
    (dispatchState?.archivedJobsCount ?? 0) +
    (dispatchState?.archivedDagTasksCount ?? 0);

  const activeFilterCount = countActiveBoardFilters(filterState, effectiveBoardView);

  if (!project || !studio) {
    return (
      <div
        data-testid="v3-project-board-empty"
        className="flex h-full min-h-0 flex-1 items-center justify-center bg-[var(--page-canvas,var(--gs-surface))]"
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

  if (selectedWorkItemId) {
    return (
      <Suspense fallback={<div className="flex flex-1 min-h-0" aria-busy="true" />}>
        <WorkItemDetailCanvas
          project={project}
          itemId={selectedWorkItemId}
          workItems={workItems}
          jobs={jobs}
          projectMembers={projectMembers}
          onBackToBoard={handleBackToBoard}
          onRefreshBoard={loadData}
        />
      </Suspense>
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

  const handleOpenFilterFrom = (el: HTMLElement | null) => {
    activeFilterAnchorRef.current = el;
    setFilterPopoverOpen((prev) => !prev);
  };

  const activeChipList: Array<{ id: string; label: string; onRemove: () => void }> = [];
  if (filterState.quickFilter !== "none") {
    const map: Record<string, string> = {
      needs_you: "待我拍板",
      running: "运行中",
      due_soon: "本周截止",
      unassigned: "未指派",
    };
    activeChipList.push({
      id: "quick",
      label: map[filterState.quickFilter] ?? filterState.quickFilter,
      onRemove: () => setBoardQuickFilterExact(project.id, "none"),
    });
  }
  if (filterState.lifecycleFilter !== "all") {
    activeChipList.push({
      id: "lifecycle",
      label: filterState.lifecycleFilter === "active" ? "活跃" : "已过期",
      onRemove: () => setBoardLifecycleFilter(project.id, "all"),
    });
  }
  if (filterState.priorityFilter !== "all") {
    activeChipList.push({
      id: "priority",
      label: filterState.priorityFilter.toUpperCase(),
      onRemove: () => setBoardPriorityFilter(project.id, "all"),
    });
  }
  if (filterState.memberFilter !== "all") {
    const mLabel =
      memberFilterOptions.find((m) => m.value === filterState.memberFilter)?.label ??
      filterState.memberFilter;
    activeChipList.push({
      id: "member",
      label: mLabel,
      onRemove: () => setBoardMemberFilter(project.id, "all"),
    });
  }
  if (filterState.phaseFilter !== "all") {
    activeChipList.push({
      id: "phase",
      label: filterState.phaseFilter,
      onRemove: () => setBoardPhaseFilter(project.id, "all"),
    });
  }
  if (filterState.milestoneOnly) {
    activeChipList.push({
      id: "milestone",
      label: "仅里程碑",
      onRemove: () => setBoardMilestoneOnly(project.id, false),
    });
  }

  const moreMenuItems: MenuItem[] = [
    {
      id: "refresh",
      label: "刷新数据",
      icon: "refresh",
      onSelect: () => {
        clearProjectOverviewCache(project.id);
        void loadData();
      },
    },
    {
      id: "auto-refresh",
      label: "自动刷新 (15s)",
      icon: "clock",
      checked: autoRefresh,
      onSelect: () => setAutoRefresh((v) => !v),
    },
    ...(effectiveBoardView === "gantt"
      ? [
          {
            id: "gantt-today",
            label: "跳转今日",
            icon: "history" as const,
            dividerBefore: true,
            onSelect: () => requestBoardGanttJumpToday(project.id),
          },
          {
            id: "gantt-unscheduled",
            label: "未排期任务",
            icon: "layers" as const,
            onSelect: () => requestBoardGanttToggleUnscheduled(project.id),
          },
        ]
      : []),
    ...(effectiveBoardView === "dependency"
      ? [
          {
            id: "dep-add",
            label: "新建依赖",
            icon: "git-branch" as const,
            dividerBefore: true,
            onSelect: () => requestBoardDepToggleAdd(project.id),
          },
        ]
      : []),
    ...(effectiveBoardView === "kanban" || effectiveBoardView === "list"
      ? [
          {
            id: "expand-tickets",
            label: "展开底层工单",
            icon: "terminal" as const,
            checked: filterState.expandLinkedTickets,
            dividerBefore: true,
            onSelect: () =>
              setBoardExpandLinkedTickets(project.id, !filterState.expandLinkedTickets),
          },
        ]
      : []),
    {
      id: "batch-cleanup",
      label:
        cleanupCandidatesCount > 0
          ? `清理过期/受阻 (${cleanupCandidatesCount})`
          : "清理过期/受阻",
      icon: "sparkles",
      dividerBefore: true,
      testId: "kanban-batch-cleanup-trigger",
      onSelect: () => {
        if (effectiveBoardView === "overview") {
          handleSelectBoardView("kanban");
        }
        requestBoardBatchCleanup(project.id);
      },
    },
    {
      id: "archived",
      label: archivedTotalCount > 0 ? `已归档回收站 (${archivedTotalCount})` : "已归档回收站",
      icon: "archive",
      testId: "kanban-archived-drawer-trigger",
      onSelect: () => {
        if (effectiveBoardView === "overview") {
          handleSelectBoardView("kanban");
        }
        requestBoardArchivedToggle(project.id);
      },
    },
    {
      id: "back-to-chat",
      label: "返回总控对话",
      icon: "message",
      dividerBefore: true,
      onSelect: () => studio.setProjectViewMode("comm"),
    },
  ];

  return (
    <div
      data-testid="v3-project-board-home"
      className="gs-board-home-shell flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
    >
      {/* Desktop (>=1024) single-row 48px PageHeader */}
      <header
        data-testid="board-page-header"
        data-v2-page-header="true"
        className="gs-v2-page-header gs-v5-col3-header hidden lg:flex"
      >
        <div className="gs-v3-no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
          <Col2RestoreTrigger slotMode="inline" className="hidden lg:inline-flex" />
          <div
            role="tablist"
            aria-label="看板视图切换"
            data-testid="desktop-board-view-switcher"
            data-variant="underline"
            onKeyDown={(ev) => {
              const currentIdx = BOARD_VIEW_TABS.findIndex((t) => t.value === effectiveBoardView);
              let targetIdx: number | null = null;
              if (ev.key === "ArrowRight") targetIdx = (currentIdx + 1) % BOARD_VIEW_TABS.length;
              else if (ev.key === "ArrowLeft")
                targetIdx = (currentIdx - 1 + BOARD_VIEW_TABS.length) % BOARD_VIEW_TABS.length;
              else if (ev.key === "Home") targetIdx = 0;
              else if (ev.key === "End") targetIdx = BOARD_VIEW_TABS.length - 1;
              if (targetIdx === null) return;
              ev.preventDefault();
              const target = BOARD_VIEW_TABS[targetIdx];
              if (!target) return;
              handleSelectBoardView(target.value);
              desktopTabRefs.current[targetIdx]?.focus();
            }}
            className="gs-board-view-switcher"
          >
            {BOARD_VIEW_TABS.map((tab, idx) => {
              const active = effectiveBoardView === tab.value;
              return (
                <StudioTooltip key={tab.value} content={tab.tooltip} placement="bottom">
                  <button
                    ref={(el) => {
                      desktopTabRefs.current[idx] = el;
                    }}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    aria-label={tab.label}
                    tabIndex={active ? 0 : -1}
                    data-active={active ? "true" : "false"}
                    data-testid={tab.testId}
                    onClick={() => {
                      if (tab.value !== effectiveBoardView) {
                        handleSelectBoardView(tab.value);
                      }
                    }}
                    className="gs-board-view-tab outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))]"
                  >
                    <StudioIcon name={tab.icon} size="sm" strokeWidth={1.6} aria-hidden />
                    <span className="gs-board-view-tab-label">{tab.label}</span>
                    {active ? (
                      <span className="gs-board-view-tab-underline" aria-hidden="true" />
                    ) : null}
                  </button>
                </StudioTooltip>
              );
            })}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {/* Quiet progress text + floating active worker indicator (hidden <860px container) */}
          <div className="gs-board-header-progress mr-2 shrink-0">
            {activeWorkerJobs.length > 0 ? (
              <button
                ref={workersBtnRef}
                type="button"
                data-testid="kanban-active-workers-toggle"
                aria-expanded={workersPopoverOpen}
                onClick={() => setWorkersPopoverOpen((v) => !v)}
                className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-[6px] px-1.5 text-[12px] leading-4 tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
              >
                <span
                  aria-hidden="true"
                  className="gs-dot-breathe h-1.5 w-1.5 rounded-full bg-[var(--status-in-progress,var(--gs-warning))]"
                />
                <span>{activeWorkersTotal} 运行中</span>
              </button>
            ) : null}
            <span
              data-testid="board-header-progress"
              className="whitespace-nowrap text-[12px] leading-4 tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]"
            >
              {progressSummary.done}/{progressSummary.total} · {progressSummary.pct}%
            </span>
          </div>

          {/* Expandable inline search ([🔍] -> 200×28 input) */}
          {isSearchVisible ? (
            <div className="gs-board-header-search relative flex h-7 w-[200px] shrink-0 items-center">
              <StudioIcon
                name="search"
                size="xs"
                className="pointer-events-none absolute left-2 text-[var(--faint-foreground,var(--gs-text-subtle))]"
                aria-hidden
              />
              <input
                ref={searchInputRef}
                type="text"
                autoFocus
                data-testid="kanban-search-input"
                value={filterState.searchQuery}
                onChange={(e) => setBoardSearchQuery(project.id, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setBoardSearchQuery(project.id, "");
                    setSearchExpanded(false);
                  }
                }}
                onBlur={() => {
                  if (!filterState.searchQuery.trim()) {
                    setSearchExpanded(false);
                  }
                }}
                placeholder="搜索任务、编号、阶段…"
                className="gs-ring-hairline h-7 w-full rounded-[6px] border-0 bg-[var(--surface,var(--gs-surface))] pl-7 pr-6 text-[12px] leading-4 text-[var(--foreground,var(--gs-text))] outline-none placeholder:text-[var(--faint-foreground,var(--gs-text-subtle))] focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))]"
              />
              <button
                type="button"
                aria-label="清空并收起搜索"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setBoardSearchQuery(project.id, "");
                  setSearchExpanded(false);
                }}
                className="absolute right-1 inline-flex h-5 w-5 items-center justify-center rounded text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
              >
                <StudioIcon name="close" size="xs" aria-hidden />
              </button>
            </div>
          ) : (
            <IconActionButton
              icon="search"
              label="搜索任务"
              shortcut="/"
              testId="board-header-search-toggle"
              onClick={() => {
                setSearchExpanded(true);
                window.setTimeout(() => searchInputRef.current?.focus(), 0);
              }}
            />
          )}

          {/* Single FilterTrigger -> 312px BoardFilterPopover */}
          <FilterTrigger
            ref={desktopFilterBtnRef}
            label="筛选"
            icon="filter"
            activeCount={activeFilterCount}
            open={filterPopoverOpen}
            testId="board-header-filter-trigger"
            onClick={() => handleOpenFilterFrom(desktopFilterBtnRef.current)}
            onClear={() => clearAllBoardFilters(project.id)}
          />

          {/* More menu [⋯] */}
          <IconActionButton
            ref={moreBtnRef}
            icon="more-horizontal"
            label="更多操作"
            testId="kanban-batch-actions-trigger"
            active={moreMenuOpen}
            dotTone={cleanupCandidatesCount > 0 ? "warning" : null}
            aria-haspopup="menu"
            aria-expanded={moreMenuOpen}
            onClick={() => setMoreMenuOpen((v) => !v)}
          />
          <Menu
            open={moreMenuOpen}
            items={moreMenuItems}
            onClose={() => setMoreMenuOpen(false)}
            anchorRef={moreBtnRef}
            ignoreOutsideRefs={[moreBtnRef]}
            align="end"
            minWidth={196}
            ariaLabel="看板更多操作"
            testId="kanban-batch-actions-menu"
          />

          {/* Single short primary CTA */}
          <Button
            variant="primary"
            size="sm"
            leadingIcon="plus"
            testId="board-header-create-btn"
            onClick={() => setCreateModalOpen(true)}
            className="ml-0.5"
          >
            新建
          </Button>

          {/* RightDockUtilityCluster with hairline divider (replaces duplicate preview btn) */}
          <RightDockUtilityCluster showDivider className="ml-0.5" />
        </div>
      </header>

      {/* Mobile (<1024) single control row: scrollable 5 views + compact search/filter */}
      <nav
        aria-label="看板视图切换"
        data-testid="mobile-board-subtabs"
        className="gs-hairline-b flex shrink-0 items-center justify-between gap-2 bg-[var(--page-canvas,var(--gs-surface))] px-3 py-1.5 lg:hidden"
      >
        <div className="gs-v3-no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {BOARD_VIEW_TABS.map((tab) => {
            const isActive = effectiveBoardView === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                data-testid={`mobile-board-tab-${tab.value}`}
                data-active={isActive ? "true" : "false"}
                aria-current={isActive ? "page" : undefined}
                onClick={() => handleSelectBoardView(tab.value)}
                className={`h-[28px] shrink-0 rounded-[6px] px-2.5 text-[12px] font-medium leading-4 transition-colors ${
                  isActive
                    ? "bg-[var(--surface-selected,var(--gs-accent-soft))] text-[var(--foreground,var(--gs-text-strong))]"
                    : "text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <IconActionButton
            ref={mobileFilterBtnRef}
            icon="filter"
            label="筛选任务"
            size="md"
            active={filterPopoverOpen || activeFilterCount > 0}
            dotTone={activeFilterCount > 0 ? "brand" : null}
            testId="mobile-board-filter-trigger"
            onClick={() => handleOpenFilterFrom(mobileFilterBtnRef.current)}
          />
        </div>
      </nav>

      {/* Optional 24px transparent active-filter summary strip (0px when no filters active) */}
      {activeChipList.length > 0 ? (
        <div
          data-testid="board-active-filter-chips"
          className="flex h-6 shrink-0 items-center gap-2 overflow-x-auto bg-[var(--page-canvas,var(--gs-surface))] px-4 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]"
        >
          {activeChipList.map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={chip.onRemove}
              className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[var(--foreground,var(--gs-text-secondary))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            >
              <span>{chip.label}</span>
              <StudioIcon name="close" size="xs" aria-hidden />
            </button>
          ))}
          <button
            type="button"
            onClick={() => clearAllBoardFilters(project.id)}
            className="shrink-0 px-1 text-[var(--faint-foreground,var(--gs-text-subtle))] hover:text-[var(--foreground,var(--gs-text-strong))]"
          >
            清除
          </button>
        </div>
      ) : null}

      <div
        className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden ${
          effectiveBoardView === "kanban" || effectiveBoardView === "dependency"
            ? "overflow-y-auto md:overflow-y-hidden"
            : "overflow-y-auto"
        }`}
      >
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
          <div
            data-board-view={effectiveBoardView}
            className={`gs-board-view-host flex min-h-0 min-w-0 flex-1 flex-col px-3 lg:px-4 ${
              effectiveBoardView === "kanban"
                ? "pt-2.5 pb-0 lg:pt-3 lg:pb-0"
                : effectiveBoardView === "dependency"
                  ? "py-2.5 lg:py-3"
                  : "py-2.5 lg:py-3"
            }`}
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
                hostedInPageHeader
                onOpenCreateWorkItem={() => setCreateModalOpen(true)}
                onRefreshWorkItems={() => {
                  clearProjectOverviewCache(project.id);
                  return loadData();
                }}
                onOpenWorkItem={handleOpenWorkItem}
                onQuickDispatchWorkItem={handleQuickDispatchWorkItem}
                onOpenWorkItemDiscussion={handleOpenWorkItemDiscussion}
                archivedJobsCount={archivedTotalCount}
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

      {/* Shared BoardFilterPopover */}
      <BoardFilterPopover
        open={filterPopoverOpen}
        anchorRef={activeFilterAnchorRef}
        onClose={() => setFilterPopoverOpen(false)}
        boardView={effectiveBoardView}
        showWorkItemViews={orgBoardEnabled}
        filterState={filterState}
        counts={filterCounts}
        memberOptions={memberFilterOptions}
        phaseOptions={phaseOptions}
        onSelectQuickFilter={(next) => setBoardQuickFilterExact(project.id, next)}
        onSelectLifecycleFilter={(next) => setBoardLifecycleFilter(project.id, next)}
        onSelectPriorityFilter={(next) => setBoardPriorityFilter(project.id, next)}
        onSelectMemberFilter={(next) => setBoardMemberFilter(project.id, next)}
        onSelectPhaseFilter={(next) => setBoardPhaseFilter(project.id, next)}
        onToggleMilestoneOnly={(next) => setBoardMilestoneOnly(project.id, next)}
        onToggleExpandLinkedTickets={(next) => setBoardExpandLinkedTickets(project.id, next)}
        onUpdateGanttOptions={(patch) => setBoardGanttOptions(project.id, patch)}
        onUpdateDependencyOptions={(patch) => setBoardDependencyOptions(project.id, patch)}
        onClearAll={() => clearAllBoardFilters(project.id)}
      />

      {/* Running workers floating popover (zero document flow intrusion) */}
      {workersPopoverOpen && activeWorkerJobs.length > 0 && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={workersPanelRef}
              role="dialog"
              aria-label="运行中的执行工单"
              data-testid="kanban-active-workers-panel"
              style={{ top: workersPopoverPos.top, left: workersPopoverPos.left, width: 340 }}
              className="gs-ring-hairline-menu gs-squircle fixed z-[75] max-h-[360px] max-w-[calc(100vw-16px)] overflow-y-auto bg-[var(--surface-raised,var(--gs-surface-elevated))] p-2.5 text-[var(--foreground,var(--gs-text))]"
            >
              <div className="mb-2 flex items-center justify-between px-1 text-[11px] font-medium leading-[15px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                <span>运行中的 Worker ({activeWorkersTotal})</span>
                <button
                  type="button"
                  aria-label="关闭"
                  onClick={() => setWorkersPopoverOpen(false)}
                  className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                >
                  <StudioIcon name="close" size="xs" aria-hidden />
                </button>
              </div>
              <div className="space-y-1.5">
                {activeWorkerJobs.map((job) => {
                  const phaseText = formatLiveActivityHeadline(job.liveActivity);
                  return (
                    <div
                      key={job.id}
                      data-testid={`kanban-active-worker-item-${job.id}`}
                      className="flex items-center justify-between gap-2 rounded-[8px] px-2 py-1.5 transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                    >
                      <button
                        type="button"
                        data-testid={`kanban-active-worker-inspect-${job.id}`}
                        onClick={() => {
                          setWorkersPopoverOpen(false);
                          studio.markCompletedJobSeen(project.id, job);
                          studio.openExecutionDrawer("report", job.id, job.dispatchMessageId ?? null);
                        }}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center gap-1.5">
                          <span
                            aria-hidden="true"
                            className="gs-dot-breathe h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--status-in-progress,var(--gs-warning))]"
                          />
                          <span className="truncate text-[12px] font-medium leading-4 text-[var(--foreground,var(--gs-text-strong))]">
                            {job.taskTitle}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate pl-3 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                          {job.roleLabel}
                          {phaseText ? ` · ${phaseText}` : ""}
                        </div>
                      </button>
                      <IconActionButton
                        icon="message"
                        label="实时对话"
                        size="sm"
                        testId={`kanban-active-worker-chat-${job.id}`}
                        onClick={() => {
                          setWorkersPopoverOpen(false);
                          studio.openWorkerLiveSession(job.id, {
                            projectId: project.id,
                            returnView: "overview",
                          });
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            </div>,
            document.body,
          )
        : null}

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
