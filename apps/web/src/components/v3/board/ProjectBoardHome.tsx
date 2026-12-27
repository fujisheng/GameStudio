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
  computePhaseSummaries,
  computeProjectProgressSummary,
  deriveTaskLifecycleStage,
  evaluateDagTaskStaleness,
  evaluateWorkerJobStaleness,
  resolveProjectMilestoneSummary,
  type BoardTimelineResponse,
  type ProjectOrgMember,
  type WorkItem,
  type WorkItemDependency,
  type WorkItemStatus,
} from "@gamestudio/protocol";
import { api, type ProjectDispatchState } from "../../../lib/api";
import { lazyWithRetry } from "../../../lib/lazy-with-retry";
import { buildMemberSelectOptions } from "../../../lib/member-display";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import { formatLiveActivityHeadline } from "../../../lib/worker-stream-presenter";
import { useOptionalWorkspaceV3 } from "../../../lib/v3/workspace-context";
import {
  invalidateScopedWorkItemsCache,
  useScopedWorkItems,
} from "../../../lib/v3/use-scoped-work-items";
import {
  setAllProjectsBoardSubView,
  setGlobalBoardProjectFilter,
  setGlobalCrossBoardView,
  setGlobalStandaloneTaskProjectId,
  setGlobalTaskTarget,
  useAllProjectsInlineState,
  type WorkspaceScope,
} from "../../../lib/v3/workspace-scope";
import {
  clearAllBoardFilters,
  clearProjectOverviewCache,
  countActiveBoardFilters,
  requestBoardArchivedToggle,
  requestBoardBatchCleanup,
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
  setBoardStageFilter,
  useBoardFilterState,
  type MilestoneSummaryData,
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
import { StatusDot } from "../../ui/StatusDot";
import { StudioTooltip } from "../../ui/StudioTooltip";
import { Col2RestoreTrigger } from "../shell/Col2DomainHost";
import {
  setWorkCol2SelectedItemId,
  setWorkDetailSubTab,
  useWorkCol2State,
  type WorkDetailSubTab,
} from "../../../lib/v3/work-col2-store";
import { BoardFilterPopover, type BoardFilterCounts } from "./BoardFilterPopover";
import { BoardKanbanView, deriveWorkItemLifecycle } from "./BoardKanbanView";
import { ProjectBoardListView } from "../../board/ProjectBoardListView";
import { MilestonePopover } from "./MilestonePopover";
import "../../../styles/work-detail-v5.css";

const WorkItemDetailCanvas = lazyWithRetry(() =>
  import("./WorkItemDetailCanvas").then((m) => ({
    default: m.WorkItemDetailCanvas,
  })),
);

const WorkStandaloneReportView = lazyWithRetry(() =>
  import("./WorkStandaloneReportView").then((m) => ({
    default: m.WorkStandaloneReportView,
  })),
);

const WorkItemCreateModal = lazyWithRetry(() =>
  import("../../board/WorkItemCreateModal").then((m) => ({
    default: m.WorkItemCreateModal,
  })),
);

const LazyWorkCol2Panel = lazyWithRetry(() =>
  import("../shell/col2/WorkCol2Panel").then((m) => ({
    default: m.WorkCol2Panel,
  })),
);

const LazyBoardGanttView = lazyWithRetry(() =>
  import("../../board/ProjectBoardGanttView").then((m) => ({
    default: m.ProjectBoardGanttView,
  })),
);

const LazyBoardDependencyView = lazyWithRetry(() =>
  import("./BoardDependencyView").then((m) => ({
    default: m.BoardDependencyView,
  })),
);

const ProjectTaskKanbanBoard = lazyWithRetry(() =>
  import("../../ProjectTaskKanbanBoard").then((m) => ({
    default: m.ProjectTaskKanbanBoard,
  })),
);

const BOARD_VIEW_TABS: ReadonlyArray<{
  value: Exclude<BoardView, "overview">;
  label: string;
  icon: StudioIconName;
  tooltip: string;
  testId: string;
}> = [
  {
    value: "kanban",
    label: "看板",
    icon: "kanban",
    tooltip: "看板 · 4 列生命周期流转",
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

/**
 * v8 Split Work Domain Host:
 * - Tasks domain (`activeDomain === "tasks" || activeDomain === "work"`): IssueStudio master-detail
 *   surface (ALWAYS mounts WorkItemDetailCanvas / WorkStandaloneReportView / empty creation state; NEVER Kanban).
 * - Board domain (`activeDomain === "board"`): Independent full-width 4-view space
 *   (看板 | 列表 | 甘特 | 依赖) with ZERO ProjectNeedsYouStrip — only a quiet frameless header jump
 *   link `● 待确认 N ↗` routed to Inbox when pending count > 0.
 */
export interface ProjectBoardHomeProps {
  scope?: WorkspaceScope;
  forceDomain?: "tasks" | "board";
}

export function ProjectBoardHome({
  scope,
  forceDomain,
}: ProjectBoardHomeProps = {}) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const inlineState = useAllProjectsInlineState();
  const rightDockActions = useOptionalRightDockActions();
  const projects = studio?.projects ?? [];
  const resolvedScope: WorkspaceScope = useMemo(() => {
    if (scope) return scope;
    if (v3?.isAllProjectsScope) return { kind: "all" };
    const pid =
      studio?.selectedProjectId && studio.selectedProjectId !== "all"
        ? studio.selectedProjectId
        : "";
    return { kind: "project", projectId: pid };
  }, [scope, studio?.selectedProjectId, v3?.isAllProjectsScope]);
  const isAllScope = resolvedScope.kind === "all";
  const scopedData = useScopedWorkItems(resolvedScope, projects, {
    enabled: isAllScope,
    includeDispatch: true,
    includeMembers: true,
  });
  const [globalSearchQuery, setGlobalSearchQuery] = useState("");
  const [globalTimeline, setGlobalTimeline] = useState<BoardTimelineResponse | null>(null);
  const [globalDeps, setGlobalDeps] = useState<WorkItemDependency[]>([]);
  const [globalTimelineLoading, setGlobalTimelineLoading] = useState(false);

  const project = useMemo(() => {
    if (!studio || isAllScope) return null;
    if (studio.selectedProjectId === "all") return null;
    return studio.projects.find((p) => p.id === studio.selectedProjectId) ?? null;
  }, [isAllScope, studio]);

  const [dispatchState, setDispatchState] = useState<ProjectDispatchState | null>(null);
  const [workItems, setWorkItems] = useState<WorkItem[]>([]);
  const [projectMembers, setProjectMembers] = useState<ProjectOrgMember[]>([]);
  const [loading, setLoading] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth < 1024 : false,
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    const sync = () => setIsMobileViewport(window.innerWidth < 1024);
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, []);
  const [searchExpanded, setSearchExpanded] = useState(false);
  const [filterPopoverOpen, setFilterPopoverOpen] = useState(false);
  const [milestonePopoverOpen, setMilestonePopoverOpen] = useState(false);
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
  const milestoneBtnRef = useRef<HTMLButtonElement | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement | null>(null);
  const workersBtnRef = useRef<HTMLButtonElement | null>(null);
  const workersPanelRef = useRef<HTMLDivElement | null>(null);
  const desktopTabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const prevProjectIdRef = useRef<string>("");

  const projectId = project?.id ?? "";
  const activeDomain = v3?.activeDomain;
  const isTasksDomain = forceDomain
    ? forceDomain === "tasks"
    : activeDomain === "tasks" || activeDomain === "work";
  const isExplicitBoardDomain = forceDomain
    ? forceDomain === "board"
    : activeDomain === "board";
  const col2Open = studio?.col2Open ?? true;
  const workCol2State = useWorkCol2State(projectId);
  const selectedWorkItemId = isAllScope
    ? (inlineState.taskTarget?.itemId ?? null)
    : (v3?.selectedWorkItemId ?? workCol2State.selectedItemId ?? null);
  const selectedStandaloneReportId = v3?.selectedStandaloneReportId ?? null;
  const standaloneWorkView = v3?.standaloneWorkView ?? null;
  const dispatchVersion = studio?.dispatchVersionByProject?.[projectId] ?? 0;
  const workItemsVersion = studio?.workItemsVersionByProject?.[projectId] ?? 0;
  const orgMembersVersion = studio?.orgMembersVersionByProject?.[projectId] ?? 0;
  const rawBoardView = isAllScope ? inlineState.crossBoardView : (v3?.boardView ?? "kanban");
  const effectiveBoardView: Exclude<BoardView, "overview"> =
    rawBoardView === "overview" ? "kanban" : rawBoardView;
  const filterState = useBoardFilterState(projectId);
  const lastCreateSeqRef = useRef(filterState.createRequestSeq);
  const createTargetProjectId = isAllScope
    ? (inlineState.boardProjectFilter !== "all"
        ? inlineState.boardProjectFilter
        : inlineState.tasksProjectFilter !== "all"
          ? inlineState.tasksProjectFilter
          : projects[0]?.id ?? "")
    : projectId;
  const globalFilterState = useBoardFilterState(createTargetProjectId);

  const isSearchVisible = isAllScope
    ? searchExpanded || globalSearchQuery.length > 0
    : !col2Open && (searchExpanded || filterState.searchQuery.length > 0);

  useEffect(() => {
    const seq = isAllScope ? globalFilterState.createRequestSeq : filterState.createRequestSeq;
    if (seq > lastCreateSeqRef.current) {
      lastCreateSeqRef.current = seq;
      setCreateModalOpen(true);
    }
  }, [filterState.createRequestSeq, globalFilterState.createRequestSeq, isAllScope]);

  // Global "/" shortcut focuses Col 2 search when expanded, else Col 3 search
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
      if (col2Open) {
        const col2Input = document.querySelector<HTMLInputElement>(
          '[data-testid="col2-work-panel"] input[type="search"], [data-testid="col2-work-panel"] input[type="text"]',
        );
        if (col2Input) {
          col2Input.focus();
          return;
        }
      }
      setSearchExpanded(true);
      window.setTimeout(() => {
        searchInputRef.current?.focus();
      }, 0);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [col2Open, projectId]);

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
      if (ev.key === "Escape") setWorkersPopoverOpen(false);
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", updateWorkersPopoverPos);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", updateWorkersPopoverPos);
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

  const loadGlobalTimelines = useCallback(async () => {
    if (!isAllScope || !isExplicitBoardDomain) return;
    if (effectiveBoardView !== "gantt" && effectiveBoardView !== "dependency") return;
    const targetPids =
      inlineState.boardProjectFilter !== "all"
        ? [inlineState.boardProjectFilter]
        : projects.map((p) => p.id);
    if (targetPids.length === 0 || typeof api.getProjectBoardTimeline !== "function") {
      setGlobalTimeline(null);
      setGlobalDeps([]);
      return;
    }
    setGlobalTimelineLoading(true);
    try {
      const results = await Promise.allSettled(
        targetPids.map((pid) => api.getProjectBoardTimeline(pid)),
      );
      const rows: BoardTimelineResponse["rows"] = [];
      const unscheduledRows: BoardTimelineResponse["unscheduledRows"] = [];
      const links: BoardTimelineResponse["links"] = [];
      let rangeStartAt = Number.POSITIVE_INFINITY;
      let rangeEndAt = 0;
      let nowMs = Date.now();
      for (const r of results) {
        if (r.status !== "fulfilled" || !r.value) continue;
        rows.push(...(r.value.rows ?? []));
        unscheduledRows.push(...(r.value.unscheduledRows ?? []));
        links.push(...(r.value.links ?? []));
        if (r.value.rangeStartAt) rangeStartAt = Math.min(rangeStartAt, r.value.rangeStartAt);
        if (r.value.rangeEndAt) rangeEndAt = Math.max(rangeEndAt, r.value.rangeEndAt);
        if (r.value.nowMs) nowMs = r.value.nowMs;
      }
      const dependencies: WorkItemDependency[] = links.map((l) => ({
        itemId: l.toItemId,
        dependsOnItemId: l.fromItemId,
        depType: l.depType,
        lagHours: l.lagHours,
        createdAt: nowMs,
      }));
      setGlobalDeps(dependencies);
      setGlobalTimeline({
        projectId: targetPids[0] ?? "all",
        rangeStartAt: Number.isFinite(rangeStartAt) ? rangeStartAt : nowMs - 7 * 86_400_000,
        rangeEndAt: rangeEndAt > 0 ? rangeEndAt : nowMs + 14 * 86_400_000,
        nowMs,
        rows,
        unscheduledRows,
        links,
      });
    } finally {
      setGlobalTimelineLoading(false);
    }
  }, [effectiveBoardView, inlineState.boardProjectFilter, isAllScope, isExplicitBoardDomain, projects]);

  const workItemsVersionSum = useMemo(
    () =>
      projects.reduce(
        (sum, p) => sum + (studio?.workItemsVersionByProject?.[p.id] ?? 0),
        0,
      ),
    [projects, studio?.workItemsVersionByProject],
  );

  useEffect(() => {
    void loadGlobalTimelines();
  }, [loadGlobalTimelines, workItemsVersionSum]);

  useEffect(() => {
    if (isAllScope) return;
    if (!projectId) {
      setDispatchState(null);
      setWorkItems([]);
      setProjectMembers([]);
      return;
    }
    void loadData();
  }, [isAllScope, projectId, dispatchVersion, workItemsVersion, orgMembersVersion, loadData]);

  useEffect(() => {
    if (!autoRefresh || !projectId) return;
    const timer = window.setInterval(() => {
      void loadData();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, loadData, projectId]);

  useEffect(() => {
    if (isAllScope) return;
    const prevId = prevProjectIdRef.current;
    prevProjectIdRef.current = projectId;
    if (prevId && prevId !== projectId) {
      v3?.setSelectedWorkItemId?.(null);
      v3?.setSelectedStandaloneReportId?.(null);
      v3?.setStandaloneWorkView?.(null);
      setWorkCol2SelectedItemId(prevId, null);
    }
  }, [isAllScope, projectId, v3]);

  const handleBackToBoard = useCallback(() => {
    if (v3?.clearWorkDetailAndStandalone) {
      v3.clearWorkDetailAndStandalone();
    } else {
      v3?.setSelectedWorkItemId?.(null);
      v3?.setSelectedStandaloneReportId?.(null);
      v3?.setStandaloneWorkView?.(null);
    }
    if (projectId) {
      setWorkCol2SelectedItemId(projectId, null);
    }
  }, [projectId, v3]);

  // Unified main click: routes straight into Tasks master-detail when enterProjectTasks is available
  const handleOpenWorkItem = useCallback(
    (itemId: string, subTab?: WorkDetailSubTab) => {
      if (!projectId) return;
      if (v3?.enterProjectTasks) {
        v3.enterProjectTasks(projectId, {
          navigationMode: "drill",
          itemId,
          subTab: subTab ?? null,
        });
        return;
      }
      v3?.setSelectedStandaloneReportId?.(null);
      v3?.setStandaloneWorkView?.(null);
      v3?.setSelectedWorkItemId?.(itemId);
      setWorkCol2SelectedItemId(projectId, itemId);
      if (subTab) {
        setWorkDetailSubTab(projectId, itemId, subTab);
        v3?.setSelectedWorkDetailSubTab?.(subTab);
      }
    },
    [projectId, v3],
  );

  // Secondary explicit dock open (Cmd/Ctrl+Click or card overflow menu)
  const handleOpenWorkItemInDock = useCallback(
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
    invalidateScopedWorkItemsCache(projectId);
    studio?.bumpWorkItemsVersion?.(projectId);
    void loadData();
    void v3?.refreshOverview?.();
  }, [loadData, projectId, studio, v3]);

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
        return { ...job, liveActivity: snap.activity };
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
          .catch(() => handleOpenWorkItem(item.id));
        return;
      }
      handleOpenWorkItem(item.id);
    },
    [handleOpenWorkItem, jobs, loadData, project, rightDockActions, studio],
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

  const firstActiveTaskId = useMemo(() => {
    const projectScoped = activeWorkItems.filter(
      (w) => !w.projectId || w.projectId === projectId,
    );
    if (projectScoped.length === 0) return null;
    const jobsByItem = new Map<string, typeof jobs>();
    for (const job of jobs) {
      if (!job.itemId) continue;
      const arr = jobsByItem.get(job.itemId) ?? [];
      arr.push(job);
      jobsByItem.set(job.itemId, arr);
    }
    const stageRank = (item: WorkItem): number => {
      const stage = deriveWorkItemLifecycle(item, jobsByItem.get(item.id)).stage;
      if (stage === "executing") return 0;
      if (stage === "reviewing") return 1;
      if (stage === "backlog" || stage === "planning") return 2;
      return 3;
    };
    const sorted = projectScoped.slice().sort((a, b) => {
      const rankDiff = stageRank(a) - stageRank(b);
      if (rankDiff !== 0) return rankDiff;
      return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
    });
    return sorted[0]?.id ?? null;
  }, [activeWorkItems, jobs, projectId]);

  useEffect(() => {
    if (
      isMobileViewport ||
      !isTasksDomain ||
      !projectId ||
      selectedWorkItemId ||
      selectedStandaloneReportId ||
      standaloneWorkView ||
      !firstActiveTaskId
    ) {
      return;
    }
    v3?.setSelectedWorkItemId?.(firstActiveTaskId);
    setWorkCol2SelectedItemId(projectId, firstActiveTaskId);
  }, [
    firstActiveTaskId,
    isMobileViewport,
    isTasksDomain,
    projectId,
    selectedStandaloneReportId,
    selectedWorkItemId,
    standaloneWorkView,
    v3,
  ]);

  const effectiveSelectedWorkItemId = isExplicitBoardDomain
    ? null
    : isTasksDomain
      ? selectedWorkItemId ??
        (!isMobileViewport && !selectedStandaloneReportId && !standaloneWorkView
          ? firstActiveTaskId
          : null)
      : selectedWorkItemId;
  const orgBoardEnabled =
    studio?.orgFeatureFlags?.org_work_items_board_v1 !== false &&
    Boolean(projectId || workItems.length > 0);

  const projectProgressSummary = useMemo(
    () => computeProjectProgressSummary(activeWorkItems),
    [activeWorkItems],
  );

  const projectPendingCount = useMemo(() => {
    const fromV3Queue = (v3?.projectNeedsYouItems ?? []).filter(
      (it) => !it.projectId || it.projectId === projectId,
    ).length;
    const fromAttention = projectId
      ? (v3?.projectAttentionById?.[projectId]?.needsYouCount ?? 0)
      : 0;
    return Math.max(fromV3Queue, fromAttention, projectProgressSummary.needsYouCount);
  }, [
    projectId,
    projectProgressSummary.needsYouCount,
    v3?.projectAttentionById,
    v3?.projectNeedsYouItems,
  ]);

  const handleOpenInboxFromBoard = useCallback(() => {
    if (!projectId) {
      studio?.setActiveTab("triage");
      return;
    }
    if (v3?.setActiveDomain) {
      v3.setActiveDomain("inbox", { projectId });
    } else {
      studio?.setActiveTab("triage");
    }
  }, [projectId, studio, v3]);

  const milestoneData = useMemo<MilestoneSummaryData>(() => {
    const selected = resolveProjectMilestoneSummary(activeWorkItems);
    if (selected) {
      return {
        id: selected.item.id,
        title: selected.item.title,
        isFallback: false,
        dueAt: selected.item.dueAt ?? null,
        doneCount: selected.doneCount,
        totalCount: selected.totalCount,
        progressPct: selected.progressPct,
      };
    }
    return {
      id: null,
      title: "全部活跃工作项",
      isFallback: true,
      dueAt: null,
      doneCount: projectProgressSummary.doneCount,
      totalCount: projectProgressSummary.totalCount,
      progressPct: projectProgressSummary.completionPct,
    };
  }, [activeWorkItems, projectProgressSummary.completionPct, projectProgressSummary.doneCount, projectProgressSummary.totalCount]);

  const phaseSummaries = useMemo(
    () =>
      computePhaseSummaries(activeWorkItems).map(({ name, total, done, progressPct }) => ({
        name,
        total,
        done,
        progressPct,
      })),
    [activeWorkItems],
  );

  const headerMilestoneLabel = useMemo(() => {
    if (activeWorkItems.length === 0 && (jobs.length > 0 || dagTasks.length > 0)) {
      const total = jobs.length + dagTasks.length;
      const done =
        jobs.filter((j) => j.status === "done").length +
        dagTasks.filter((t) => t.status === "done" || t.status === "cancelled").length;
      const pct = total > 0 ? Math.round((done / total) * 100) : 0;
      return `进度 · ${done}/${total} (${pct}%)`;
    }
    const shortTitle = milestoneData.isFallback
      ? "进度"
      : milestoneData.title.length > 10
        ? `${milestoneData.title.slice(0, 10)}…`
        : milestoneData.title;
    return `${shortTitle} · ${projectProgressSummary.doneCount}/${projectProgressSummary.totalCount} 完成`;
  }, [activeWorkItems.length, dagTasks, jobs, milestoneData.isFallback, milestoneData.title, projectProgressSummary.doneCount, projectProgressSummary.totalCount]);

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
      if (evaluateWorkerJobStaleness(job, { nowMs, jobStatusById }).isStale) staleJobs += 1;
    }
    for (const task of dagTasks) {
      if (evaluateDagTaskStaleness(task, { nowMs }).isStale) staleDags += 1;
    }
    const staleItems = activeWorkItems.filter((w) => w.healthFlags?.includes("overdue")).length;
    const q = filterState.searchQuery.trim().toLowerCase();
    const matchedItems = activeWorkItems.filter((item) => {
      const derived = deriveTaskLifecycleStage({
        status: item.status,
        lifecycleStage: item.lifecycleStage,
        actualStartAt: item.actualStartAt,
        archivedAt: item.archivedAt,
        needsYouPayload: item.needsYouPayload,
        linkedTickets: item.linkedTickets,
        hasPlan: item.hasPlan,
        explorePlanIds: item.explorePlanIds,
        reportCount: item.reportCount,
      });
      if (q) {
        const hay = `#${item.number} WI-${item.number} ${item.title} ${item.descriptionMd} ${item.phaseName} ${item.labels.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filterState.lifecycleFilter === "active" && derived.stage === "completed") return false;
      if (filterState.lifecycleFilter === "stale" && !item.healthFlags?.includes("overdue")) {
        return false;
      }
      if (filterState.stageFilter !== "all" && derived.stage !== filterState.stageFilter) {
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
      if (filterState.milestoneOnly && !item.isMilestone) return false;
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

    return {
      total: projectProgressSummary.totalCount,
      matched: matchedItems,
      active: Math.max(0, projectProgressSummary.totalCount - projectProgressSummary.doneCount),
      stale: staleItems + staleJobs + staleDags,
      needsYou: projectProgressSummary.needsYouCount,
      dueSoon: activeWorkItems.filter(
        (w) =>
          w.status !== "done" &&
          w.status !== "canceled" &&
          w.dueAt != null &&
          w.dueAt <= nowMs + WEEK_MS,
      ).length,
      running: projectProgressSummary.inProgressCount,
      unassigned: activeWorkItems.filter(
        (w) => w.status !== "done" && w.status !== "canceled" && w.assigneeMemberId == null,
      ).length,
    };
  }, [
    activeWorkItems,
    dagTasks,
    filterState.lifecycleFilter,
    filterState.memberFilter,
    filterState.milestoneOnly,
    filterState.phaseFilter,
    filterState.priorityFilter,
    filterState.searchQuery,
    filterState.stageFilter,
    jobs,
    projectProgressSummary.doneCount,
    projectProgressSummary.inProgressCount,
    projectProgressSummary.needsYouCount,
    projectProgressSummary.totalCount,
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

  if (isAllScope) {
    if (!studio) return null;

    const allFilteredByProject = <T extends { projectId: string }>(items: T[]): T[] =>
      inlineState.boardProjectFilter === "all"
        ? items
        : items.filter((w) => w.projectId === inlineState.boardProjectFilter);

    const handleGlobalOpenWorkItem = (itemId: string, subTab?: WorkDetailSubTab) => {
      const matched = scopedData.allWorkItems.find((w) => w.id === itemId);
      const targetPid = matched?.projectId || projects[0]?.id || "";
      if (!targetPid) return;
      setGlobalTaskTarget({
        projectId: targetPid,
        itemId,
        subTab: subTab ?? undefined,
      });
      setGlobalStandaloneTaskProjectId(null);
      if (v3?.enterProjectTasks) {
        v3.enterProjectTasks(targetPid, {
          navigationMode: "peer",
          itemId,
          subTab: subTab ?? null,
        });
      }
    };

    const handleGlobalMutation = async (
      item: WorkItem,
      fn: () => Promise<unknown>,
    ) => {
      await fn();
      clearProjectOverviewCache(item.projectId);
      invalidateScopedWorkItemsCache(item.projectId);
      studio.bumpWorkItemsVersion?.(item.projectId);
      await scopedData.refreshProject(item.projectId);
      void v3?.refreshOverview?.();
      if (effectiveBoardView === "gantt" || effectiveBoardView === "dependency") {
        void loadGlobalTimelines();
      }
    };

    const renderGlobalCreateModal = () =>
      createModalOpen && createTargetProjectId ? (
        <Suspense fallback={null}>
          <WorkItemCreateModal
            projectId={createTargetProjectId}
            members={scopedData.membersByProject.get(createTargetProjectId) ?? []}
            currentMemberId={studio.currentMemberId}
            onClose={() => setCreateModalOpen(false)}
            onCreated={() => {
              clearProjectOverviewCache(createTargetProjectId);
              invalidateScopedWorkItemsCache(createTargetProjectId);
              studio.bumpWorkItemsVersion?.(createTargetProjectId);
              void scopedData.refreshProject(createTargetProjectId);
              void v3?.refreshOverview?.();
            }}
          />
        </Suspense>
      ) : null;

    if (isTasksDomain) {
      const standalonePid = inlineState.standaloneTaskProjectId;
      const standaloneProject = standalonePid
        ? projects.find((p) => p.id === standalonePid) ?? null
        : null;

      if ((selectedStandaloneReportId || standaloneWorkView) && standaloneProject) {
        return (
          <div
            data-testid="all-projects-tasks-view"
            className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            <Suspense fallback={<div className="flex flex-1 min-h-0" aria-busy="true" />}>
              <WorkStandaloneReportView
                project={standaloneProject}
                workItems={scopedData.workItemsByProject.get(standaloneProject.id) ?? []}
                jobs={scopedData.jobsByProject.get(standaloneProject.id) ?? []}
                standaloneReportId={selectedStandaloneReportId}
                standaloneWorkView={standaloneWorkView}
                hideBackToBoard={!isMobileViewport && col2Open}
                backLabel={isMobileViewport ? "返回任务" : "返回任务列表"}
                backTestId={isMobileViewport ? "mobile-task-detail-back" : undefined}
                onBackToBoard={() => {
                  setGlobalTaskTarget(null);
                  setGlobalStandaloneTaskProjectId(null);
                  v3?.clearWorkDetailAndStandalone?.();
                }}
                onOpenWorkItem={(itemId) => handleGlobalOpenWorkItem(itemId)}
                onOpenStandaloneReport={(taskId) =>
                  v3?.openStandaloneReport?.(standaloneProject.id, taskId)
                }
                onRefreshBoard={() => scopedData.refreshProject(standaloneProject.id)}
              />
            </Suspense>
            {renderGlobalCreateModal()}
          </div>
        );
      }

      const activeGlobalTasks = scopedData.allWorkItems.filter((w) => {
        if (w.archivedAt != null) return false;
        if (
          inlineState.tasksProjectFilter !== "all" &&
          w.projectId !== inlineState.tasksProjectFilter
        ) {
          return false;
        }
        return true;
      });
      const fallbackItem = !isMobileViewport
        ? activeGlobalTasks.slice().sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0] ?? null
        : null;
      const targetItem = inlineState.taskTarget
        ? scopedData.allWorkItems.find((w) => w.id === inlineState.taskTarget!.itemId) ?? null
        : fallbackItem;
      const targetPid =
        inlineState.taskTarget?.projectId || targetItem?.projectId || "";
      const targetProject = targetPid
        ? projects.find((p) => p.id === targetPid) ?? null
        : null;
      const resolvedItemId = inlineState.taskTarget?.itemId ?? targetItem?.id ?? null;

      if (targetProject && resolvedItemId) {
        return (
          <div
            data-testid="all-projects-tasks-view"
            className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            <Suspense fallback={<div className="flex flex-1 min-h-0" aria-busy="true" />}>
              <WorkItemDetailCanvas
                key={`${targetProject.id}:${resolvedItemId}`}
                project={targetProject}
                itemId={resolvedItemId}
                workItems={scopedData.workItemsByProject.get(targetProject.id) ?? []}
                jobs={scopedData.jobsByProject.get(targetProject.id) ?? []}
                projectMembers={scopedData.membersByProject.get(targetProject.id) ?? []}
                hideBackToBoard={!isMobileViewport}
                backLabel={isMobileViewport ? "返回任务" : "返回看板"}
                backTestId={isMobileViewport ? "mobile-task-detail-back" : "work-detail-back-to-board"}
                onBackToBoard={() => {
                  setGlobalTaskTarget(null);
                  v3?.clearWorkDetailAndStandalone?.();
                }}
                onRefreshBoard={() => scopedData.refreshProject(targetProject.id)}
              />
            </Suspense>
            {renderGlobalCreateModal()}
          </div>
        );
      }

      if (isMobileViewport) {
        return (
          <div
            data-testid="all-projects-tasks-view"
            className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
          >
            <Suspense fallback={<div className="flex flex-1 min-h-0" aria-busy="true" />}>
              <LazyWorkCol2Panel
                scope={{ kind: "all" }}
                projectId={null}
                project={null}
              />
            </Suspense>
            {renderGlobalCreateModal()}
          </div>
        );
      }

      return (
        <div
          data-testid="all-projects-tasks-view"
          className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
        >
          <header
            data-testid="global-tasks-header"
            data-v2-page-header="true"
            className="gs-v2-page-header gs-v5-col3-header flex h-[48px] shrink-0 items-center justify-between gap-2 px-4"
          >
            <div className="flex min-w-0 items-center gap-2">
              <Col2RestoreTrigger slotMode="inline" className="hidden lg:inline-flex" />
              <h1 className="truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
                跨项目任务
              </h1>
              <span className="font-mono text-[11px] tabular-nums text-[var(--muted-foreground)]">
                {projects.length} 个项目
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <IconActionButton
                icon="refresh"
                label="刷新跨项目任务"
                loading={scopedData.loading}
                onClick={() => void scopedData.refreshAll()}
              />
              <div className="hidden lg:inline-flex items-center">
                <RightDockUtilityCluster showDivider className="ml-0.5" />
              </div>
            </div>
          </header>
          <div className="flex min-h-0 flex-1 items-center justify-center p-6">
            {scopedData.loading ? (
              <div className="text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                正在加载跨项目任务…
              </div>
            ) : (
              <EmptyState
                icon="clipboard-check"
                title={projects.length === 0 ? "暂无项目任务" : "选择左侧任务查看详情"}
                description={
                  projects.length === 0
                    ? "创建第一个项目后即可跨项目追踪任务与待拍板事项。"
                    : "可在左侧搜索、按项目或阶段筛选并直接处理各项目任务。"
                }
                primaryAction={
                  projects.length === 0
                    ? {
                        label: "新建项目",
                        icon: "plus",
                        onClick: () => studio.openCreateProjectModal("idea"),
                      }
                    : createTargetProjectId
                      ? {
                          label: "新建任务",
                          icon: "plus",
                          onClick: () => setCreateModalOpen(true),
                        }
                      : undefined
                }
              />
            )}
          </div>
          {renderGlobalCreateModal()}
        </div>
      );
    }

    const gq = globalSearchQuery.trim().toLowerCase();
    const visibleWorkItems = allFilteredByProject(scopedData.allWorkItems).filter((wi) => {
      if (wi.archivedAt != null) return false;
      if (!gq) return true;
      const pname = scopedData.projectNameById.get(wi.projectId) ?? "";
      return `${wi.title} #${wi.number} WI-${wi.number} ${pname} ${wi.phaseName ?? ""}`
        .toLowerCase()
        .includes(gq);
    });
    const visibleJobs = allFilteredByProject(
      scopedData.allJobs.map((j) => {
        const snap = studio.liveWorkerActivityByTicketId?.[j.id];
        if (!snap || snap.projectId !== j.projectId) return j;
        return { ...j, liveActivity: snap.activity };
      }),
    ).filter((j) => {
      if (!gq) return true;
      const pname = scopedData.projectNameById.get(j.projectId) ?? "";
      return `${j.taskTitle} ${j.roleLabel} ${pname}`.toLowerCase().includes(gq);
    });
    const linkedJobsByWi = new Map<string, typeof visibleJobs>();
    for (const j of visibleJobs) {
      if (!j.itemId) continue;
      const arr = linkedJobsByWi.get(j.itemId) ?? [];
      arr.push(j);
      linkedJobsByWi.set(j.itemId, arr);
    }
    const projectIdByItemId = new Map<string, string>();
    for (const wi of scopedData.allWorkItems) {
      projectIdByItemId.set(wi.id, wi.projectId);
    }
    const activeProjectFilterName =
      inlineState.boardProjectFilter === "all"
        ? "全部项目"
        : (scopedData.projectNameById.get(inlineState.boardProjectFilter) ?? "项目");
    const globalProjectMenuItems: MenuItem[] = [
      {
        id: "all",
        label: "全部项目",
        checked: inlineState.boardProjectFilter === "all",
        testId: "global-board-project-opt-all",
        onSelect: () => setGlobalBoardProjectFilter("all"),
      },
      ...projects.map((p) => ({
        id: p.id,
        label: p.name,
        checked: inlineState.boardProjectFilter === p.id,
        testId: `global-board-project-opt-${p.id}`,
        onSelect: () => setGlobalBoardProjectFilter(p.id),
      })),
    ];

    return (
      <div
        data-testid="v3-project-board-home"
        data-board-scope="all"
        className="gs-board-home-shell flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
      >
        <header
          data-testid="board-page-header"
          data-v2-page-header="true"
          className="gs-v2-page-header gs-v5-col3-header hidden h-[48px] lg:flex"
        >
          <div className="gs-v3-no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
            <Col2RestoreTrigger slotMode="inline" className="hidden lg:inline-flex" />
            <div
              role="tablist"
              aria-label="跨项目看板视图切换"
              data-testid="desktop-board-view-switcher"
              data-variant="underline"
              className="gs-board-view-switcher"
            >
              {BOARD_VIEW_TABS.map((tab) => {
                const active = effectiveBoardView === tab.value;
                return (
                  <StudioTooltip key={tab.value} content={tab.tooltip} placement="bottom">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={active}
                      aria-label={tab.label}
                      data-active={active ? "true" : "false"}
                      data-testid={tab.testId}
                      onClick={() => setGlobalCrossBoardView(tab.value)}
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
            <span aria-hidden="true" className="gs-header-utility-divider mx-1" />
            <button
              type="button"
              data-testid="global-board-back-to-overview"
              onClick={() => setAllProjectsBoardSubView("overview")}
              className="inline-flex h-[26px] shrink-0 items-center gap-1 rounded-[6px] border-0 bg-transparent px-2 text-[12px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            >
              <StudioIcon name="grid-overview" size="xs" />
              <span>项目总览</span>
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {isSearchVisible ? (
              <div className="gs-board-header-search relative flex h-7 w-[180px] shrink-0 items-center">
                <StudioIcon
                  name="search"
                  size="xs"
                  className="pointer-events-none absolute left-2 text-[var(--faint-foreground)]"
                  aria-hidden
                />
                <input
                  ref={searchInputRef}
                  type="text"
                  autoFocus
                  data-testid="kanban-search-input"
                  value={globalSearchQuery}
                  onChange={(e) => setGlobalSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      setGlobalSearchQuery("");
                      setSearchExpanded(false);
                    }
                  }}
                  onBlur={() => {
                    if (!globalSearchQuery.trim()) setSearchExpanded(false);
                  }}
                  placeholder="搜索跨项目任务…"
                  className="gs-ring-hairline h-7 w-full rounded-[6px] border-0 bg-[var(--surface)] pl-7 pr-6 text-[12px] leading-4 text-[var(--foreground)] outline-none placeholder:text-[var(--faint-foreground)]"
                />
                <button
                  type="button"
                  aria-label="清空并收起搜索"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setGlobalSearchQuery("");
                    setSearchExpanded(false);
                  }}
                  className="absolute right-1 inline-flex h-5 w-5 items-center justify-center rounded text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)]"
                >
                  <StudioIcon name="close" size="xs" aria-hidden />
                </button>
              </div>
            ) : (
              <IconActionButton
                icon="search"
                label="搜索跨项目任务"
                shortcut="/"
                testId="board-header-search-toggle"
                onClick={() => {
                  setSearchExpanded(true);
                  window.setTimeout(() => searchInputRef.current?.focus(), 0);
                }}
              />
            )}

            <FilterTrigger
              ref={desktopFilterBtnRef}
              label={activeProjectFilterName}
              icon="layers"
              active={inlineState.boardProjectFilter !== "all"}
              open={filterPopoverOpen}
              testId="global-board-project-filter"
              onClick={() => setFilterPopoverOpen((v) => !v)}
              onClear={
                inlineState.boardProjectFilter !== "all"
                  ? () => setGlobalBoardProjectFilter("all")
                  : undefined
              }
            />
            <Menu
              open={filterPopoverOpen}
              items={globalProjectMenuItems}
              onClose={() => setFilterPopoverOpen(false)}
              anchorRef={desktopFilterBtnRef}
              ignoreOutsideRefs={[desktopFilterBtnRef]}
              align="end"
              minWidth={180}
              ariaLabel="按项目筛选看板"
              testId="global-board-project-menu"
            />

            <IconActionButton
              icon="refresh"
              label="刷新跨项目看板"
              loading={scopedData.loading || globalTimelineLoading}
              onClick={() => {
                void scopedData.refreshAll();
                void loadGlobalTimelines();
              }}
            />

            {createTargetProjectId ? (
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
            ) : null}

            <div className="hidden lg:inline-flex items-center">
              <RightDockUtilityCluster showDivider className="ml-0.5" />
            </div>
          </div>
        </header>

        <nav
          aria-label="跨项目看板视图切换"
          data-testid="mobile-board-subtabs"
          className="gs-hairline-b flex shrink-0 items-center justify-between gap-2 bg-[var(--page-canvas)] px-3 py-1.5 lg:hidden"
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
                  onClick={() => setGlobalCrossBoardView(tab.value)}
                  className={`h-[28px] shrink-0 rounded-[6px] px-2.5 text-[12px] font-medium ${
                    isActive
                      ? "bg-[var(--surface-selected)] text-[var(--foreground)]"
                      : "text-[var(--muted-foreground)]"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
          <FilterTrigger
            ref={mobileFilterBtnRef}
            label={activeProjectFilterName}
            icon="layers"
            active={inlineState.boardProjectFilter !== "all"}
            open={moreMenuOpen}
            testId="mobile-global-board-project-filter"
            onClick={() => setMoreMenuOpen((v) => !v)}
            onClear={
              inlineState.boardProjectFilter !== "all"
                ? () => setGlobalBoardProjectFilter("all")
                : undefined
            }
          />
          <Menu
            open={moreMenuOpen}
            items={globalProjectMenuItems}
            onClose={() => setMoreMenuOpen(false)}
            anchorRef={mobileFilterBtnRef}
            ignoreOutsideRefs={[mobileFilterBtnRef]}
            align="end"
            minWidth={172}
            ariaLabel="按项目筛选看板"
            testId="mobile-global-board-project-menu"
          />
        </nav>

        <div
          className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden ${
            effectiveBoardView === "kanban" ||
            effectiveBoardView === "dependency" ||
            effectiveBoardView === "gantt"
              ? "overflow-y-auto md:overflow-y-hidden"
              : "overflow-y-auto"
          }`}
        >
          <div
            data-board-view={effectiveBoardView}
            className={`gs-board-view-host flex min-h-0 min-w-0 flex-1 flex-col ${
              effectiveBoardView === "list" ||
              effectiveBoardView === "gantt" ||
              effectiveBoardView === "dependency"
                ? "p-0"
                : "px-3 pt-2.5 pb-0 lg:px-4 lg:pt-3 lg:pb-0"
            }`}
          >
            <Suspense fallback={<div className="flex-1 min-h-0" aria-busy="true" />}>
              {effectiveBoardView === "list" ? (
                <ProjectBoardListView
                  items={visibleWorkItems}
                  projectMembers={scopedData.allMembers}
                  projectNameById={scopedData.projectNameById}
                  currentMemberId={studio.currentMemberId}
                  searchQuery={globalSearchQuery}
                  onOpen={(id) => handleGlobalOpenWorkItem(id)}
                  onOpenInDock={(id) => {
                    const pid = projectIdByItemId.get(id) ?? "";
                    if (pid) {
                      rightDockActions?.openRightDockPane({
                        kind: "work_item",
                        payload: { projectId: pid, itemId: id },
                      });
                    }
                  }}
                  onOpenReport={(id) => handleGlobalOpenWorkItem(id, "report")}
                  onClaim={(item) => {
                    void handleGlobalMutation(item, () =>
                      api.claimWorkItem(item.projectId, item.id, item.version),
                    );
                  }}
                  onStatusChange={(item, nextStatus: WorkItemStatus) => {
                    void handleGlobalMutation(item, () =>
                      api.transitionWorkItem(item.projectId, item.id, {
                        expectedVersion: item.version,
                        toStatus: nextStatus,
                      }),
                    );
                  }}
                  onStageChange={(item, nextStatus, nextStage) => {
                    void handleGlobalMutation(item, () =>
                      api.transitionWorkItem(item.projectId, item.id, {
                        expectedVersion: item.version,
                        toStatus: nextStatus,
                        lifecycleStage: nextStage,
                      }),
                    );
                  }}
                />
              ) : effectiveBoardView === "gantt" ? (
                <LazyBoardGanttView
                  projectId={createTargetProjectId}
                  timeline={globalTimeline}
                  projectNameById={scopedData.projectNameById}
                  projectIdByItemId={projectIdByItemId}
                  loading={globalTimelineLoading}
                  hostedInPageHeader
                  onRefresh={async () => {
                    await Promise.allSettled([scopedData.refreshAll(), loadGlobalTimelines()]);
                  }}
                  onOpenWorkItem={(id) => handleGlobalOpenWorkItem(id)}
                  onOpenJob={(jobId) => {
                    const matched = visibleJobs.find((j) => j.id === jobId);
                    if (matched) {
                      rightDockActions?.openRightDockPane({
                        kind: "task_report",
                        payload: { projectId: matched.projectId, taskId: jobId },
                      });
                    }
                  }}
                />
              ) : effectiveBoardView === "dependency" ? (
                <LazyBoardDependencyView
                  items={visibleWorkItems}
                  dependencies={globalDeps}
                  projectNameById={scopedData.projectNameById}
                  hostedInPageHeader
                  onOpenWorkItem={(id) => handleGlobalOpenWorkItem(id)}
                />
              ) : (
                <BoardKanbanView
                  workItems={visibleWorkItems}
                  jobs={visibleJobs}
                  dagTasks={[]}
                  linkedJobsByWorkItemId={linkedJobsByWi}
                  projectNameById={scopedData.projectNameById}
                  currentMemberId={studio.currentMemberId}
                  searchQuery={globalSearchQuery}
                  onOpenWorkItem={(id) => handleGlobalOpenWorkItem(id)}
                  onOpenWorkItemInDock={(id) => {
                    const pid = projectIdByItemId.get(id) ?? "";
                    if (pid) {
                      rightDockActions?.openRightDockPane({
                        kind: "work_item",
                        payload: { projectId: pid, itemId: id },
                      });
                    }
                  }}
                  onOpenWorkItemReport={(id) => handleGlobalOpenWorkItem(id, "report")}
                  onFocusNeedsYou={(id) => handleGlobalOpenWorkItem(id)}
                  onOpenJob={(jobId) => {
                    const matched = visibleJobs.find((j) => j.id === jobId);
                    if (matched) {
                      rightDockActions?.openRightDockPane({
                        kind: "task_report",
                        payload: { projectId: matched.projectId, taskId: jobId },
                      });
                    }
                  }}
                  onOpenDagTask={(taskId) => studio.openTaskInspector(taskId)}
                  onClaimWorkItem={(item) => {
                    void handleGlobalMutation(item, () =>
                      api.claimWorkItem(item.projectId, item.id, item.version),
                    );
                  }}
                  onCompleteWorkItem={(item) => {
                    void handleGlobalMutation(item, () =>
                      api.transitionWorkItem(item.projectId, item.id, {
                        expectedVersion: item.version,
                        toStatus: "done",
                        lifecycleStage: "completed",
                      }),
                    );
                  }}
                  onArchiveWorkItem={(item) => {
                    void handleGlobalMutation(item, () =>
                      api.archiveOrDeleteWorkItem(item.projectId, item.id, "archive"),
                    );
                  }}
                  onMoveWorkItemStage={(item, nextStatus, nextStage) => {
                    void handleGlobalMutation(item, () =>
                      api.transitionWorkItem(item.projectId, item.id, {
                        expectedVersion: item.version,
                        toStatus: nextStatus,
                        lifecycleStage: nextStage,
                      }),
                    );
                  }}
                  onOpenWorkItemDiscussion={(item) => {
                    v3?.enterProjectComm(item.projectId, {
                      navigationMode: "peer",
                      selection: item.assigneeMemberId
                        ? { kind: "member", memberId: item.assigneeMemberId }
                        : { kind: "supervisor" },
                    });
                  }}
                  onRequestCreateInColumn={
                    createTargetProjectId ? () => setCreateModalOpen(true) : undefined
                  }
                />
              )}
            </Suspense>
          </div>
        </div>

        {renderGlobalCreateModal()}
      </div>
    );
  }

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

  const renderCreateModal = () =>
    createModalOpen ? (
      <Suspense fallback={null}>
        <WorkItemCreateModal
          projectId={project.id}
          members={projectMembers}
          currentMemberId={studio.currentMemberId}
          onClose={() => setCreateModalOpen(false)}
          onCreated={handleWorkItemCreated}
        />
      </Suspense>
    ) : null;

  // Tasks domain: IssueStudio master-detail (NEVER renders Kanban board)
  if (isTasksDomain) {
    if (selectedStandaloneReportId || standaloneWorkView) {
      return (
        <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <Suspense fallback={<div className="flex flex-1 min-h-0" aria-busy="true" />}>
            <WorkStandaloneReportView
              project={project}
              workItems={workItems}
              jobs={jobs}
              standaloneReportId={selectedStandaloneReportId}
              standaloneWorkView={standaloneWorkView}
              hideBackToBoard={!isMobileViewport && col2Open}
              backLabel={isMobileViewport ? "返回任务" : "返回任务列表"}
              backTestId={isMobileViewport ? "mobile-task-detail-back" : undefined}
              onBackToBoard={handleBackToBoard}
              onOpenWorkItem={handleOpenWorkItem}
              onOpenStandaloneReport={(taskId) => v3?.openStandaloneReport?.(project.id, taskId)}
              onRefreshBoard={loadData}
            />
          </Suspense>
          {renderCreateModal()}
        </div>
      );
    }

    if (effectiveSelectedWorkItemId) {
      return (
        <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <Suspense fallback={<div className="flex flex-1 min-h-0" aria-busy="true" />}>
            <WorkItemDetailCanvas
              project={project}
              itemId={effectiveSelectedWorkItemId}
              workItems={workItems}
              jobs={jobs}
              projectMembers={projectMembers}
              hideBackToBoard={!isMobileViewport}
              backLabel={isMobileViewport ? "返回任务" : "返回看板"}
              backTestId={isMobileViewport ? "mobile-task-detail-back" : "work-detail-back-to-board"}
              onBackToBoard={handleBackToBoard}
              onRefreshBoard={loadData}
            />
          </Suspense>
          {renderCreateModal()}
        </div>
      );
    }

    if (isMobileViewport) {
      return (
        <div
          data-testid="mobile-tasks-list-view"
          className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
        >
          <Suspense fallback={<div className="flex flex-1 min-h-0" aria-busy="true" />}>
            <LazyWorkCol2Panel projectId={project.id} project={project} />
          </Suspense>
          {renderCreateModal()}
        </div>
      );
    }

    return (
      <div
        data-testid="v3-tasks-empty-shell"
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
      >
        <header
          data-testid="tasks-empty-header"
          data-v2-page-header="true"
          className="gs-v2-page-header gs-v5-col3-header flex h-[48px] shrink-0 items-center justify-between gap-2 px-4"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Col2RestoreTrigger slotMode="inline" className="hidden lg:inline-flex" />
            <h1 className="truncate text-[14px] font-semibold leading-5 text-[var(--foreground,var(--gs-text-strong))]">
              任务
            </h1>
          </div>
          <div className="hidden lg:inline-flex items-center">
            <RightDockUtilityCluster showDivider className="ml-0.5" />
          </div>
        </header>
        <div className="flex min-h-0 flex-1 items-center justify-center p-6">
          {loading ? (
            <div className="text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              正在加载任务…
            </div>
          ) : (
            <EmptyState
              icon="file-text"
              title="暂无任务"
              description="当前项目还没有活跃任务，新建一个任务开始推进。"
              primaryAction={{
                label: "新建任务",
                icon: "plus",
                onClick: () => setCreateModalOpen(true),
              }}
            />
          )}
        </div>
        {renderCreateModal()}
      </div>
    );
  }

  // Fallback detail/standalone modes for legacy unit tests that leave activeDomain unset
  if (!isExplicitBoardDomain && effectiveSelectedWorkItemId) {
    return (
      <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <Suspense fallback={<div className="flex flex-1 min-h-0" aria-busy="true" />}>
          <WorkItemDetailCanvas
            project={project}
            itemId={effectiveSelectedWorkItemId}
            workItems={workItems}
            jobs={jobs}
            projectMembers={projectMembers}
            hideBackToBoard={false}
            onBackToBoard={handleBackToBoard}
            onRefreshBoard={loadData}
          />
        </Suspense>
        {renderCreateModal()}
      </div>
    );
  }

  if (!isExplicitBoardDomain && (selectedStandaloneReportId || standaloneWorkView)) {
    return (
      <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <Suspense fallback={<div className="flex flex-1 min-h-0" aria-busy="true" />}>
          <WorkStandaloneReportView
            project={project}
            workItems={workItems}
            jobs={jobs}
            standaloneReportId={selectedStandaloneReportId}
            standaloneWorkView={standaloneWorkView}
            onBackToBoard={handleBackToBoard}
            onOpenWorkItem={handleOpenWorkItem}
            onOpenStandaloneReport={(taskId) => v3?.openStandaloneReport?.(project.id, taskId)}
            onRefreshBoard={loadData}
          />
        </Suspense>
        {renderCreateModal()}
      </div>
    );
  }

  const handleSelectBoardView = (nextView: Exclude<BoardView, "overview">) => {
    v3?.setBoardView(nextView);
  };

  const handleOpenFilterFrom = (el: HTMLElement | null) => {
    activeFilterAnchorRef.current = el;
    setFilterPopoverOpen((prev) => !prev);
  };

  const activeChipList: Array<{ id: string; label: string; onRemove: () => void }> = [];
  if (filterState.lifecycleFilter !== "all") {
    activeChipList.push({
      id: "lifecycle",
      label: filterState.lifecycleFilter === "active" ? "活跃" : "已过期",
      onRemove: () => setBoardLifecycleFilter(project.id, "all"),
    });
  }
  if (filterState.stageFilter !== "all") {
    const stageLabels: Record<string, string> = {
      backlog: "需求待办",
      planning: "方案设计",
      executing: "执行中",
      reviewing: "验收中",
      completed: "已完成",
    };
    activeChipList.push({
      id: "stage",
      label: stageLabels[filterState.stageFilter] ?? filterState.stageFilter,
      onRemove: () => setBoardStageFilter(project.id, "all"),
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

  // #14: single canonical action location (no duplicate gantt-today, unscheduled, dep-add, expand-tickets)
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
    {
      id: "work-rollup",
      label: "项目交付汇总",
      icon: "clipboard-check",
      dividerBefore: true,
      testId: "work-rollup-trigger",
      onSelect: () => v3?.openWorkRollup?.(project.id),
    },
    {
      id: "batch-cleanup",
      label:
        cleanupCandidatesCount > 0
          ? `清理过期/受阻 (${cleanupCandidatesCount})`
          : "清理过期/受阻",
      icon: "sparkles",
      dividerBefore: true,
      testId: "kanban-batch-cleanup-trigger",
      onSelect: () => requestBoardBatchCleanup(project.id),
    },
    {
      id: "archived",
      label: archivedTotalCount > 0 ? `已归档回收站 (${archivedTotalCount})` : "已归档回收站",
      icon: "archive",
      testId: "kanban-archived-drawer-trigger",
      onSelect: () => requestBoardArchivedToggle(project.id),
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
        className="gs-v2-page-header gs-v5-col3-header hidden h-[48px] lg:flex"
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
                    onClick={() => handleSelectBoardView(tab.value)}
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
          {/* Compact 1-line milestone progress button + running workers */}
          <div className="gs-board-header-progress mr-1.5 flex shrink-0 items-center gap-1.5">
            {activeWorkerJobs.length > 0 ? (
              <button
                ref={workersBtnRef}
                type="button"
                data-testid="kanban-active-workers-toggle"
                aria-expanded={workersPopoverOpen}
                onClick={() => setWorkersPopoverOpen((v) => !v)}
                className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-1.5 text-[12px] leading-4 tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
              >
                <span
                  aria-hidden="true"
                  className="gs-dot-breathe h-1.5 w-1.5 rounded-full bg-[var(--status-in-progress,var(--gs-warning))]"
                />
                <span>{activeWorkersTotal} 运行中</span>
              </button>
            ) : null}
            <button
              ref={milestoneBtnRef}
              type="button"
              data-testid="board-header-progress"
              aria-haspopup="dialog"
              aria-expanded={milestonePopoverOpen}
              onClick={() => setMilestonePopoverOpen((v) => !v)}
              className="inline-flex h-6 shrink-0 items-center whitespace-nowrap rounded-[6px] border-0 bg-transparent px-1.5 text-[12px] leading-4 tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
            >
              {headerMilestoneLabel}
            </button>
          </div>

          {projectPendingCount > 0 ? (
            <button
              type="button"
              data-testid="board-header-needs-you-link"
              onClick={handleOpenInboxFromBoard}
              className="inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[6px] border-0 bg-transparent px-1.5 text-[12px] font-medium leading-4 tabular-nums text-[var(--warning,var(--gs-warning))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            >
              <StatusDot tone="warning" size={6} />
              <span>待确认 {projectPendingCount}</span>
              <StudioIcon name="arrow-up-right" size="xs" aria-hidden />
            </button>
          ) : null}

          {/* Unique search box: only shown in Col 3 when Col 2 is collapsed */}
          {!col2Open ? (
            isSearchVisible ? (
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
                    if (!filterState.searchQuery.trim()) setSearchExpanded(false);
                  }}
                  placeholder="搜索任务、WI-编号…"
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
                  className="absolute right-1 inline-flex h-5 w-5 items-center justify-center rounded text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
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
            )
          ) : null}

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

          <div className="hidden lg:inline-flex items-center">
            <RightDockUtilityCluster showDivider className="ml-0.5" />
          </div>
        </div>
      </header>

      {/* Mobile (<1024) single control row */}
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
          {projectPendingCount > 0 ? (
            <button
              type="button"
              data-testid="mobile-board-needs-you-link"
              onClick={handleOpenInboxFromBoard}
              className="inline-flex h-[28px] shrink-0 items-center gap-1 whitespace-nowrap rounded-[6px] border-0 bg-transparent px-1.5 text-[11px] font-medium leading-[15px] tabular-nums text-[var(--warning,var(--gs-warning))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            >
              <StatusDot tone="warning" size={6} />
              <span>待确认 {projectPendingCount}</span>
              <StudioIcon name="arrow-up-right" size="xs" aria-hidden />
            </button>
          ) : null}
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

      {/* Optional 24px active filter summary strip */}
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
          effectiveBoardView === "kanban" ||
          effectiveBoardView === "dependency" ||
          effectiveBoardView === "gantt"
            ? "overflow-y-auto md:overflow-y-hidden"
            : "overflow-y-auto"
        }`}
      >
        <div
          data-board-view={effectiveBoardView}
          className={`gs-board-view-host flex min-h-0 min-w-0 flex-1 flex-col ${
            effectiveBoardView === "list" ||
            effectiveBoardView === "gantt" ||
            effectiveBoardView === "dependency"
              ? "p-0"
              : "px-3 pt-2.5 pb-0 lg:px-4 lg:pt-3 lg:pb-0"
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
                invalidateScopedWorkItemsCache(project.id);
                return loadData();
              }}
              onOpenWorkItem={(itemId) => handleOpenWorkItem(itemId)}
              onOpenWorkItemInDock={handleOpenWorkItemInDock}
              onOpenWorkItemReport={(itemId) => handleOpenWorkItem(itemId, "report")}
              onFocusNeedsYou={(itemId) => handleOpenWorkItem(itemId)}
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
                invalidateScopedWorkItemsCache(project.id);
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
      </div>

      {/* Milestone progress popover */}
      <MilestonePopover
        open={milestonePopoverOpen}
        anchorRef={milestoneBtnRef}
        onClose={() => setMilestonePopoverOpen(false)}
        milestone={milestoneData}
        progressSummary={projectProgressSummary}
        phases={phaseSummaries}
        activePhaseFilter={filterState.phaseFilter}
        onSelectPhase={(phase) => setBoardPhaseFilter(project.id, phase)}
      />

      {/* Shared BoardFilterPopover (single instance in Col 3) */}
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
        onSelectStageFilter={(next) => setBoardStageFilter(project.id, next)}
        onSelectPriorityFilter={(next) => setBoardPriorityFilter(project.id, next)}
        onSelectMemberFilter={(next) => setBoardMemberFilter(project.id, next)}
        onSelectPhaseFilter={(next) => setBoardPhaseFilter(project.id, next)}
        onToggleMilestoneOnly={(next) => setBoardMilestoneOnly(project.id, next)}
        onToggleExpandLinkedTickets={(next) => setBoardExpandLinkedTickets(project.id, next)}
        onUpdateGanttOptions={(patch) => setBoardGanttOptions(project.id, patch)}
        onUpdateDependencyOptions={(patch) => setBoardDependencyOptions(project.id, patch)}
        onClearAll={() => clearAllBoardFilters(project.id)}
      />

      {/* Running workers floating popover */}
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

      {renderCreateModal()}
    </div>
  );
}
