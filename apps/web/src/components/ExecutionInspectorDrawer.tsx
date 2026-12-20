import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { StudioIcon } from "./icons";
import { StudioSelect } from "./ui/StudioSelect";
import { isExplorePlanConverted } from "@gamestudio/protocol";
import {
  api,
  ApiError,
  type ChatQuote,
  type DiscoveredProviderInfo,
  type ExplorePlan,
  type MergeQueueItem,
  type ProjectDispatchState,
  type ProjectExecutionTrace,
  type SchedulingTicket,
  type StudioGlobalBoardResponse,
  type TaskReportDiffFilesResponse,
  type TaskReportRecord,
  type WorkerJob,
  type WorkerJobStatus,
  type WorkerLiveActivity,
  type WorkerLogEntry,
  type WorkerSessionSummary,
  type WorkerStreamEntry,
} from "../lib/api";
import {
  createCoalescedRefresher,
  preserveIfUnchanged,
  type CoalescedRefresher,
} from "../lib/stable-refresh";
import {
  resolveInspectorMode,
  selectCurrentTaskJobs,
} from "../lib/inspector-focus";
import {
  getWorkerStatusLabel,
  getWorkerStatusTone,
  isJobCurrentlyActive,
  sortJobsNewestFirst,
  sortWorkerSessionsActiveFirst,
} from "../lib/inspector-ordering";
import { MOTION_DURATIONS, useAnimatedPresence } from "../lib/motion";
import { triggerHapticFeedback } from "../lib/runtime";
import {
  clampRightPanelWidth,
  DEFAULT_RIGHT_PANEL_WIDTH,
  MIN_RIGHT_PANEL_WIDTH,
  useStudio,
} from "../lib/store";
import { PanelResizeHandle } from "./ui/PanelResizeHandle";
import { StatusSignalIndicator } from "./ui/StatusSignalIndicator";
import { StudioHelpTip } from "./ui/StudioHelpTip";
import { UI_HELP_COPY } from "../lib/ui-help-copy";
import { useScrollFeather } from "../lib/use-scroll-feather";
import { resolveWorkerJobSignal } from "../lib/status-signals";
import { getStatusBadgeClass } from "../lib/theme-tokens";
import { CapabilityResultViewer } from "./CapabilityResultViewer";
import { ExecutionTraceNetworkView } from "./ExecutionTraceNetworkView";
import {
  ExplorePlanPanel,
  type ExplorePlanExpandedTicketSummary,
} from "./ExplorePlanPanel";
import { InspectorTaskReportBody } from "./InspectorTaskReportBody";
import { TaskReportFileDiffPanel } from "./TaskReportFileDiffPanel";
import { WorkerLiveChatPanel } from "./WorkerLiveChatPanel";
import { reconcileReportChangedFiles } from "../lib/report-diff-utils";
import {
  formatLiveActivityHeadline,
  upsertWorkerStreamEntry,
} from "../lib/worker-stream-presenter";

const MERGE_STATUS_LABELS: Readonly<Record<string, string>> = {
  queued: "排队",
  merging: "合并中",
  merged: "已合并",
  needs_human: "待裁决",
  discarded: "已废弃",
  failed: "失败",
};

function getMergeStatusLabel(status: string): string {
  return MERGE_STATUS_LABELS[status] ?? status;
}

function getEditorialToneClass(status: WorkerJobStatus | string): string {
  switch (getWorkerStatusTone(status)) {
    case "warning":
      return "gs-editorial-card gs-editorial-card-warning";
    case "danger":
      return "gs-editorial-card gs-editorial-card-danger";
    case "success":
    default:
      return "gs-editorial-card";
  }
}

function formatLivePhaseLabel(activity: WorkerLiveActivity): string {
  switch (activity.phase) {
    case "tool_running":
      return `执行工具: ${activity.currentToolTitle || "运行中"}`;
    case "thinking":
      return "模型思考中";
    case "responding":
      return "输出汇报中";
    case "waiting_human":
      return "等待你的确认";
    case "initializing":
    default:
      return "初始化会话中";
  }
}

function formatDurationMs(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) {
    return `${sec}s`;
  }
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem > 0 ? `${min}m${rem}s` : `${min}m`;
}

function formatJobDurationLabel(
  job: WorkerJob | null,
  report?: TaskReportRecord | null,
): string {
  if (job) {
    if (job.startedAt && job.finishedAt) {
      return `耗时 ${formatDurationMs(job.finishedAt - job.startedAt)}`;
    }
    if (job.finishedAt && job.createdAt) {
      return `耗时 ${formatDurationMs(job.finishedAt - job.createdAt)}`;
    }
  }
  if (report?.durationMs !== null && report?.durationMs !== undefined) {
    return `耗时 ${formatDurationMs(report.durationMs)}`;
  }
  return "";
}

function formatJobClock(
  job: WorkerJob | null,
  report?: TaskReportRecord | null,
): string {
  const ts =
    job?.finishedAt ??
    job?.startedAt ??
    job?.createdAt ??
    report?.finishedAt ??
    report?.updatedAt ??
    null;
  if (!ts) return "";
  try {
    return new Date(ts).toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return "";
  }
}

export function ExecutionInspectorDrawer() {
  const {
    executionDrawerOpen,
    executionDrawerScope,
    selectedExecutionJobId,
    selectedExecutionProjectId,
    selectedProjectId,
    projects,
  } = useStudio();

  const isGlobalQueueMode =
    executionDrawerScope === "global_queue" && !selectedExecutionJobId;
  const inspectedProjectId =
    selectedExecutionProjectId ??
    (selectedProjectId !== "all" ? selectedProjectId : (projects[0]?.id ?? null));
  const activeProject =
    (inspectedProjectId
      ? projects.find((p) => p.id === inspectedProjectId)
      : null) ??
    projects[0] ??
    null;

  const presence = useAnimatedPresence(
    executionDrawerOpen && (isGlobalQueueMode || Boolean(activeProject)),
    MOTION_DURATIONS.panel,
  );

  if (!presence.mounted || (!isGlobalQueueMode && !activeProject)) {
    return null;
  }

  return <ExecutionInspectorDrawerBody presencePhase={presence.phase} />;
}

function ExecutionInspectorDrawerBody({
  presencePhase,
}: {
  presencePhase: ReturnType<typeof useAnimatedPresence>["phase"];
}) {
  const {
    executionDrawerOpen,
    executionDrawerTab,
    selectedExecutionJobId,
    selectedExecutionCapsuleId,
    selectedExecutionProjectId,
    selectedExecutionPlanId,
    setSelectedExecutionPlanId,
    openCreativeReport,
    executionDrawerScope,
    selectedExecutionDiffFilePath,
    activeTab,
    globalBoardVersion,
    openExecutionDrawer,
    openReportFileDiff,
    clearReportFileDiff,
    closeExecutionDrawer,
    openWorkerLiveSession,
    liveWorkerActivityByTicketId,
    activeCapabilityRun,
    setActiveCapabilityRun,
    openKnowledgeDoc,
    openTaskReport,
    openProjectView,
    projectViewMode,
    selectedProjectId,
    projects,
    skills,
    effectiveRightPanelWidth,
    rightPanelMaxAllowed,
    setRightPanelWidth,
    resetRightPanelWidth,
    dagByProject,
    dispatchVersionByProject,
    bumpProjectDispatchVersion,
    subscribeWorkerStream,
    runtimeStatus,
    wsStatus,
    refreshAll,
    reportCompletedJobsSnapshot,
    isCompletedJobUnread,
    markCompletedJobSeen,
    sendShortcut,
    stageQuoteToProjectChat,
    stageQuoteToGlobalChat,
  } = useStudio();

  const closeDrawerOnMobile = useCallback(() => {
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      closeExecutionDrawer();
    }
  }, [closeExecutionDrawer]);

  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth < 1024 : false,
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncViewport = () => setIsMobileViewport(window.innerWidth < 1024);
    syncViewport();
    window.addEventListener("resize", syncViewport);
    return () => window.removeEventListener("resize", syncViewport);
  }, []);

  const isInGlobalView =
    activeTab === "global_board" ||
    activeTab === "global_chat" ||
    activeTab === "global_home";
  const isGlobalQueueMode =
    executionDrawerScope === "global_queue" && !selectedExecutionJobId;
  const inspectedProjectId =
    selectedExecutionProjectId ??
    (selectedProjectId !== "all" ? selectedProjectId : (projects[0]?.id ?? null));
  const activeProject =
    (inspectedProjectId
      ? projects.find((p) => p.id === inspectedProjectId)
      : null) ??
    projects[0] ??
    null;
  const projectId = activeProject?.id ?? null;
  const version = projectId ? (dispatchVersionByProject[projectId] ?? 0) : 0;

  const handleDrawerQuoteToChat = useCallback(
    (quote: ChatQuote) => {
      if (isInGlobalView) {
        stageQuoteToGlobalChat?.(quote, {
          navigateToChat: activeTab !== "global_chat",
        });
        return;
      }
      if (!projectId) return;
      stageQuoteToProjectChat?.(projectId, quote, {
        navigateToChat: !(activeTab === "chat" && projectViewMode === "chat"),
      });
    },
    [
      activeTab,
      isInGlobalView,
      projectId,
      projectViewMode,
      stageQuoteToGlobalChat,
      stageQuoteToProjectChat,
    ],
  );

  const inspectorScope = isGlobalQueueMode
    ? "global_queue"
    : resolveInspectorMode(selectedExecutionJobId);
  const isTaskFocused = !isGlobalQueueMode && inspectorScope === "task";
  const focusedTaskId = isTaskFocused ? selectedExecutionJobId!.trim() : null;

  const [isResizing, setIsResizing] = useState(false);

  const [dispatchState, setDispatchState] =
    useState<ProjectDispatchState | null>(null);
  const [schedulingTickets, setSchedulingTickets] = useState<
    SchedulingTicket[]
  >([]);
  const [mergeQueue, setMergeQueue] = useState<MergeQueueItem[]>([]);
  const [depsExpandedTicketId, setDepsExpandedTicketId] = useState<string | null>(null);
  const [selectedAddDepId, setSelectedAddDepId] = useState<string>("");
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [logs, setLogs] = useState<WorkerLogEntry[]>([]);
  const [streamEntries, setStreamEntries] = useState<WorkerStreamEntry[]>([]);
  const [workerSessions, setWorkerSessions] = useState<WorkerSessionSummary[]>(
    [],
  );
  const [selectedAssignmentId, setSelectedAssignmentId] = useState<
    string | null
  >(null);
  const [canSendWorkerMessage, setCanSendWorkerMessage] = useState<
    boolean | null
  >(null);
  const [cannotSendWorkerReason, setCannotSendWorkerReason] = useState<
    string | null
  >(null);
  const [liveActivityOverride, setLiveActivityOverride] =
    useState<WorkerLiveActivity | null>(null);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [steerText, setSteerText] = useState("");
  const [steerQuotes, setSteerQuotes] = useState<ChatQuote[]>([]);
  const [busyAction, setBusyAction] = useState(false);
  const [compactingHistory, setCompactingHistory] = useState(false);
  const [reflectingEvolution, setReflectingEvolution] = useState(false);
  const [activeExplorePlan, setActiveExplorePlan] = useState<ExplorePlan | null>(null);
  const [harnessPlans, setHarnessPlans] = useState<ExplorePlan[]>([]);
  const [expandedTicketsByPlanId, setExpandedTicketsByPlanId] = useState<
    Record<string, ExplorePlanExpandedTicketSummary[]>
  >({});
  const [explicitPlanDetail, setExplicitPlanDetail] = useState<{
    plan: ExplorePlan;
    expandedTickets: ExplorePlanExpandedTicketSummary[];
  } | null>(null);
  const [explorePlanBusy, setExplorePlanBusy] = useState(false);
  const [preferTaskReportOverPlan, setPreferTaskReportOverPlan] = useState(false);
  const [expandedWorkerJobId, setExpandedWorkerJobId] = useState<string | null>(
    null,
  );
  const [focusedWorkerDetailExpanded, setFocusedWorkerDetailExpanded] =
    useState(true);
  const [focusedSessionExpandedId, setFocusedSessionExpandedId] = useState<
    string | null | undefined
  >(undefined);
  const logsReqIdRef = useRef(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [structuredReport, setStructuredReport] =
    useState<TaskReportRecord | null>(null);
  const [loadingStructuredReport, setLoadingStructuredReport] = useState(false);
  const { scrollRef: globalQueueScrollRef } = useScrollFeather<HTMLDivElement>();
  const { scrollRef: mainDrawerScrollRef } = useScrollFeather<HTMLDivElement>();
  const [diffFilesManifest, setDiffFilesManifest] =
    useState<TaskReportDiffFilesResponse | null>(null);
  const [loadingDiffFiles, setLoadingDiffFiles] = useState(false);
  const [diffRefreshNonce, setDiffRefreshNonce] = useState(0);
  const [traceData, setTraceData] = useState<ProjectExecutionTrace | null>(
    null,
  );
  const [loadingTrace, setLoadingTrace] = useState(false);
  const [traceError, setTraceError] = useState<string | null>(null);
  const [selectedTraceCapsuleId, setSelectedTraceCapsuleId] = useState<
    string | null
  >(null);
  const [traceScope, setTraceScope] = useState<"latest" | "all">("latest");
  const [handoffTargetId, setHandoffTargetId] = useState<string | null>(null);
  const [handoffProviderId, setHandoffProviderId] = useState("opencode2");
  const [handoffModelId, setHandoffModelId] = useState("");
  const [handoffNote, setHandoffNote] = useState("");
  const [handoffSubmitting, setHandoffSubmitting] = useState(false);
  const [discoveredProviders, setDiscoveredProviders] = useState<
    DiscoveredProviderInfo[]
  >([]);
  const [globalQueueBoard, setGlobalQueueBoard] =
    useState<StudioGlobalBoardResponse | null>(null);
  const [loadingGlobalQueue, setLoadingGlobalQueue] = useState(false);
  const [globalQueueError, setGlobalQueueError] = useState<string | null>(null);
  const prevProjectIdRef = useRef<string | null>(null);
  const activeProjectIdRef = useRef<string | null>(projectId);
  activeProjectIdRef.current = projectId;
  const globalQueueBoardRef = useRef<StudioGlobalBoardResponse | null>(null);
  globalQueueBoardRef.current = globalQueueBoard;
  const globalQueueSeqRef = useRef(0);
  const stateReqSeqRef = useRef(0);
  const logsLoadedTargetRef = useRef<string | null>(null);
  const traceLoadedTargetRef = useRef<string | null>(null);
  const traceReqSeqRef = useRef(0);
  const sheetTouchStartYRef = useRef<number | null>(null);
  const [sheetDragY, setSheetDragY] = useState(0);

  useEffect(() => {
    if (!executionDrawerOpen) {
      setSheetDragY(0);
      setIsResizing(false);
    }
  }, [executionDrawerOpen]);

  useEffect(() => {
    if (prevProjectIdRef.current !== projectId) {
      prevProjectIdRef.current = projectId;
      stateReqSeqRef.current += 1;
      traceReqSeqRef.current += 1;
      traceLoadedTargetRef.current = null;
      logsLoadedTargetRef.current = null;
      setSelectedJobId(selectedExecutionJobId ?? null);
      setExpandedWorkerJobId(null);
      setFocusedWorkerDetailExpanded(true);
      setFocusedSessionExpandedId(undefined);
      setSchedulingTickets([]);
      setMergeQueue([]);
      setStructuredReport(null);
      setTraceData(null);
      setTraceError(null);
      setSelectedTraceCapsuleId(selectedExecutionCapsuleId ?? null);
      setTraceScope("latest");
      return;
    }
    if (selectedExecutionJobId) {
      setSelectedJobId(selectedExecutionJobId);
    } else if (selectedExecutionCapsuleId && dispatchState?.jobs) {
      const preferred =
        selectCurrentTaskJobs(dispatchState.jobs, {
          selectedCapsuleId: selectedExecutionCapsuleId,
        })[0]?.id ?? null;
      if (preferred) {
        setSelectedJobId(preferred);
      }
    }
  }, [
    projectId,
    selectedExecutionJobId,
    selectedExecutionCapsuleId,
    executionDrawerOpen,
    dispatchState?.jobs,
  ]);

  useEffect(() => {
    setSelectedTraceCapsuleId(selectedExecutionCapsuleId ?? null);
    setTraceScope("latest");
  }, [selectedExecutionCapsuleId]);

  const loadGlobalQueue = useCallback(async () => {
    if (!executionDrawerOpen || !isGlobalQueueMode) {
      return;
    }
    const reqSeq = ++globalQueueSeqRef.current;
    const hasData = Boolean(globalQueueBoardRef.current);
    if (!hasData) {
      setLoadingGlobalQueue(true);
    }
    try {
      const res = await api.getGlobalDispatchBoard({ limit: 40 });
      if (globalQueueSeqRef.current !== reqSeq) {
        return;
      }
      setGlobalQueueBoard((prev) => preserveIfUnchanged(prev, res));
      setGlobalQueueError(null);
    } catch (err) {
      if (globalQueueSeqRef.current !== reqSeq) {
        return;
      }
      setGlobalQueueError(
        err instanceof Error ? err.message : "加载全工作室执行队列失败",
      );
    } finally {
      if (globalQueueSeqRef.current === reqSeq) {
        setLoadingGlobalQueue(false);
      }
    }
  }, [executionDrawerOpen, isGlobalQueueMode]);

  useEffect(() => {
    void loadGlobalQueue();
  }, [executionDrawerOpen, isGlobalQueueMode, globalBoardVersion, loadGlobalQueue]);

  const loadState = useCallback(async () => {
    if (!executionDrawerOpen || !projectId || isGlobalQueueMode) {
      return;
    }
    const targetProjectId = projectId;
    const reqSeq = ++stateReqSeqRef.current;
    const [res, sched] = await Promise.all([
      api.getProjectDispatch(targetProjectId).catch(() => null),
      api.getSchedulingTickets(targetProjectId).catch(() => null),
    ]);
    if (
      activeProjectIdRef.current !== targetProjectId ||
      stateReqSeqRef.current !== reqSeq
    ) {
      return;
    }
    if (res) {
      setDispatchState((prev) => preserveIfUnchanged(prev, res));
      reportCompletedJobsSnapshot?.(
        targetProjectId,
        res.jobs ?? [],
        selectedExecutionJobId ?? null,
      );
      setSelectedJobId((prev) => {
        if (selectedExecutionJobId) {
          return selectedExecutionJobId;
        }
        const scoped = selectCurrentTaskJobs(res.jobs, {
          selectedCapsuleId: selectedExecutionCapsuleId,
        });
        if (prev && scoped.some((j) => j.id === prev)) {
          return prev;
        }
        return scoped[0]?.id ?? null;
      });
    }
    if (sched) {
      const nextTickets = Array.isArray(sched.tickets) ? sched.tickets : [];
      const nextMergeQueue = Array.isArray(sched.mergeQueue)
        ? sched.mergeQueue
        : [];
      setSchedulingTickets((prev) => preserveIfUnchanged(prev, nextTickets));
      setMergeQueue((prev) => preserveIfUnchanged(prev, nextMergeQueue));
    }
  }, [
    executionDrawerOpen,
    projectId,
    isGlobalQueueMode,
    selectedExecutionJobId,
    selectedExecutionCapsuleId,
    reportCompletedJobsSnapshot,
  ]);

  useEffect(() => {
    void loadState();
  }, [loadState, version]);

  const sortedJobs: WorkerJob[] = useMemo(() => {
    const raw = sortJobsNewestFirst(dispatchState?.jobs ?? []);
    return raw.map((job) => {
      const isLive =
        job.status === "queued" ||
        job.status === "starting" ||
        job.status === "running" ||
        job.status === "needs_input";
      if (!isLive) return job;
      const snap = liveWorkerActivityByTicketId[job.id];
      if (!snap || snap.projectId !== job.projectId) return job;
      if (
        job.liveActivity &&
        job.liveActivity.lastEventAt > snap.activity.lastEventAt
      ) {
        return job;
      }
      return { ...job, liveActivity: snap.activity };
    });
  }, [dispatchState?.jobs, liveWorkerActivityByTicketId]);

  const ticketById = useMemo(
    () => new Map((schedulingTickets ?? []).map((t) => [t.id, t])),
    [schedulingTickets],
  );
  const mergeByTicketId = useMemo(
    () => new Map((mergeQueue ?? []).map((m) => [m.ticketId, m])),
    [mergeQueue],
  );

  const currentTaskJobs: WorkerJob[] = useMemo(
    () =>
      selectCurrentTaskJobs(sortedJobs, {
        selectedCapsuleId: selectedExecutionCapsuleId,
        ticketById,
        mergeByTicketId,
      }),
    [sortedJobs, selectedExecutionCapsuleId, ticketById, mergeByTicketId],
  );

  useEffect(() => {
    if (
      expandedWorkerJobId &&
      !currentTaskJobs.some((j) => j.id === expandedWorkerJobId)
    ) {
      setExpandedWorkerJobId(null);
    }
  }, [expandedWorkerJobId, currentTaskJobs]);

  const activeJob = useMemo(() => {
    if (isTaskFocused && focusedTaskId) {
      return sortedJobs.find((j) => j.id === focusedTaskId) ?? null;
    }
    return (
      currentTaskJobs.find((j) => j.id === selectedJobId) ??
      currentTaskJobs[0] ??
      null
    );
  }, [
    isTaskFocused,
    focusedTaskId,
    sortedJobs,
    currentTaskJobs,
    selectedJobId,
  ]);

  const activeTaskId = focusedTaskId ?? activeJob?.id ?? null;

  useEffect(() => {
    setFocusedWorkerDetailExpanded(true);
    setFocusedSessionExpandedId(undefined);
  }, [activeTaskId]);

  const effectiveWorkerSessions: WorkerSessionSummary[] = useMemo(() => {
    const source =
      workerSessions.length > 0
        ? workerSessions
        : activeJob?.workerSessions && activeJob.workerSessions.length > 0
          ? activeJob.workerSessions
          : [];
    return sortWorkerSessionsActiveFirst(source);
  }, [workerSessions, activeJob?.workerSessions]);

  const expandedFocusedSessionId = useMemo(() => {
    if (!isTaskFocused || effectiveWorkerSessions.length <= 1) {
      return null;
    }
    if (focusedSessionExpandedId === null) {
      return null;
    }
    if (
      focusedSessionExpandedId &&
      effectiveWorkerSessions.some(
        (ws) => ws.assignmentId === focusedSessionExpandedId,
      )
    ) {
      return focusedSessionExpandedId;
    }
    return effectiveWorkerSessions[0]?.assignmentId ?? null;
  }, [isTaskFocused, effectiveWorkerSessions, focusedSessionExpandedId]);

  const effectiveSelectedAssignmentId = isTaskFocused
    ? effectiveWorkerSessions.length > 1
      ? expandedFocusedSessionId
      : selectedAssignmentId
    : selectedAssignmentId;

  const logTargetJobId =
    executionDrawerTab === "workers"
      ? isTaskFocused
        ? activeTaskId
        : expandedWorkerJobId
      : null;

  useEffect(() => {
    if (executionDrawerOpen && projectId && activeJob && activeJob.status === "done") {
      markCompletedJobSeen?.(projectId, activeJob);
    }
  }, [executionDrawerOpen, projectId, activeJob, markCompletedJobSeen]);

  const handoffProviderOptions = useMemo(() => {
    const byId = new Map<string, DiscoveredProviderInfo>();
    for (const provider of discoveredProviders) {
      byId.set(provider.id, provider);
    }
    for (const provider of runtimeStatus?.providers ?? []) {
      if (!byId.has(provider.id)) {
        byId.set(provider.id, provider);
      }
    }
    for (const fallbackId of ["opencode2", "antigravity"]) {
      if (!byId.has(fallbackId)) {
        byId.set(fallbackId, {
          id: fallbackId,
          displayName: fallbackId,
          available: true,
          resolvedPath: null,
          version: null,
          supportsHttpMcp: true,
          supportsStdioMcp: true,
          models: [],
        });
      }
    }
    return Array.from(byId.values());
  }, [discoveredProviders, runtimeStatus?.providers]);

  const ensureHandoffProvidersLoaded = useCallback(() => {
    if (
      discoveredProviders.length === 0 &&
      (runtimeStatus?.providers?.length ?? 0) === 0
    ) {
      void api
        .getRuntimeProviders()
        .then((res) => {
          if (res.providers.length > 0) {
            setDiscoveredProviders(res.providers);
          }
        })
        .catch(() => undefined);
    }
  }, [discoveredProviders.length, runtimeStatus?.providers?.length]);

  // Fetch five-dimension structured task report (tkt-460655cc) for the active task
  const structuredReportTargetKey =
    executionDrawerOpen && projectId && activeTaskId
      ? `${projectId}::${activeTaskId}`
      : null;
  const structuredReportTargetRef = useRef<string | null>(null);
  const structuredReportSeqRef = useRef(0);
  const structuredReportRef = useRef<TaskReportRecord | null>(null);
  structuredReportRef.current = structuredReport;
  const latestStructuredParamsRef = useRef({
    targetKey: structuredReportTargetKey,
    projectId,
    activeTaskId,
  });
  latestStructuredParamsRef.current = {
    targetKey: structuredReportTargetKey,
    projectId,
    activeTaskId,
  };

  const fetchStructuredReportNow = useCallback(async () => {
    const {
      targetKey: reqTarget,
      projectId: pid,
      activeTaskId: tid,
    } = latestStructuredParamsRef.current;
    if (!reqTarget || !pid || !tid) {
      setStructuredReport(null);
      setLoadingStructuredReport(false);
      return;
    }
    const reqSeq = ++structuredReportSeqRef.current;
    const hasSameTargetData =
      structuredReportRef.current?.projectId === pid &&
      structuredReportRef.current?.taskId === tid;
    if (!hasSameTargetData) {
      setLoadingStructuredReport(true);
    }
    try {
      const res = await api.getProjectTaskReport(pid, tid);
      if (
        structuredReportTargetRef.current !== reqTarget ||
        structuredReportSeqRef.current !== reqSeq
      ) {
        return;
      }
      setStructuredReport((prev) =>
        preserveIfUnchanged(prev, res?.report ?? null),
      );
    } catch (err) {
      if (
        structuredReportTargetRef.current !== reqTarget ||
        structuredReportSeqRef.current !== reqSeq
      ) {
        return;
      }
      const isNotFound = err instanceof ApiError && err.status === 404;
      if (isNotFound || !hasSameTargetData) {
        setStructuredReport(null);
      }
    } finally {
      if (
        structuredReportTargetRef.current === reqTarget &&
        structuredReportSeqRef.current === reqSeq
      ) {
        setLoadingStructuredReport(false);
      }
    }
  }, []);

  const structuredReportRefresherRef = useRef<CoalescedRefresher | null>(null);
  const getStructuredReportRefresher = useCallback(() => {
    if (!structuredReportRefresherRef.current) {
      structuredReportRefresherRef.current = createCoalescedRefresher(
        () => fetchStructuredReportNow(),
        { minIntervalMs: 350 },
      );
    }
    return structuredReportRefresherRef.current;
  }, [fetchStructuredReportNow]);

  useEffect(() => {
    return () => {
      structuredReportRefresherRef.current?.dispose();
      structuredReportRefresherRef.current = null;
    };
  }, []);

  const loadStructuredReport = useCallback(async () => {
    const { targetKey } = latestStructuredParamsRef.current;
    if (!targetKey) {
      structuredReportTargetRef.current = null;
      structuredReportSeqRef.current += 1;
      structuredReportRefresherRef.current?.reset();
      setStructuredReport(null);
      setLoadingStructuredReport(false);
      return;
    }
    getStructuredReportRefresher().trigger({ immediate: true });
  }, [getStructuredReportRefresher]);

  useEffect(() => {
    const prevTarget = structuredReportTargetRef.current;
    const refresher = getStructuredReportRefresher();
    if (prevTarget !== structuredReportTargetKey) {
      structuredReportTargetRef.current = structuredReportTargetKey;
      structuredReportSeqRef.current += 1;
      refresher.reset();
      if (!structuredReportTargetKey) {
        setStructuredReport(null);
        setLoadingStructuredReport(false);
        return;
      }
      setStructuredReport(null);
      setLoadingStructuredReport(true);
      refresher.trigger({ immediate: true });
      return;
    }
    if (structuredReportTargetKey) {
      refresher.trigger();
    }
  }, [structuredReportTargetKey, version, getStructuredReportRefresher]);

  const explorePlanTargetKey =
    executionDrawerOpen &&
    projectId &&
    typeof api.getProjectHarnessState === "function"
      ? projectId
      : null;
  const explorePlanTargetRef = useRef<string | null>(null);
  const explorePlanSeqRef = useRef(0);
  const activeExplorePlanRef = useRef<ExplorePlan | null>(null);
  activeExplorePlanRef.current = activeExplorePlan;
  const latestExplorePlanTargetRef = useRef<string | null>(explorePlanTargetKey);
  latestExplorePlanTargetRef.current = explorePlanTargetKey;

  const fetchExplorePlanNow = useCallback(async () => {
    const reqTarget = latestExplorePlanTargetRef.current;
    if (!reqTarget || typeof api.getProjectHarnessState !== "function") {
      return;
    }
    const reqSeq = ++explorePlanSeqRef.current;
    try {
      const res = await api.getProjectHarnessState(reqTarget);
      if (
        explorePlanTargetRef.current !== reqTarget ||
        explorePlanSeqRef.current !== reqSeq
      ) {
        return;
      }
      const nextPlan = res?.activePlan ?? null;
      const safeActive =
        nextPlan && !isExplorePlanConverted(nextPlan) ? nextPlan : null;
      const prevPlanId = activeExplorePlanRef.current?.id ?? null;
      setActiveExplorePlan((prev) => preserveIfUnchanged(prev, safeActive));
      setHarnessPlans((prev) =>
        preserveIfUnchanged(prev, Array.isArray(res?.plans) ? res.plans : []),
      );
      setExpandedTicketsByPlanId((prev) =>
        preserveIfUnchanged(prev, res?.expandedTicketsByPlanId ?? {}),
      );
      if (safeActive && safeActive.id !== prevPlanId) {
        setPreferTaskReportOverPlan(false);
      }
    } catch {
      if (
        explorePlanTargetRef.current !== reqTarget ||
        explorePlanSeqRef.current !== reqSeq
      ) {
        return;
      }
      if (!activeExplorePlanRef.current) {
        setActiveExplorePlan(null);
      }
    }
  }, []);

  useEffect(() => {
    if (
      !executionDrawerOpen ||
      !projectId ||
      !selectedExecutionPlanId ||
      typeof api.getExplorePlan !== "function"
    ) {
      setExplicitPlanDetail(null);
      return;
    }
    let cancelled = false;
    void api
      .getExplorePlan(projectId, selectedExecutionPlanId)
      .then((res) => {
        if (!cancelled && res?.plan) {
          setExplicitPlanDetail({
            plan: res.plan,
            expandedTickets: res.expandedTickets ?? [],
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setExplicitPlanDetail(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [executionDrawerOpen, projectId, selectedExecutionPlanId, version]);

  const inspectedExplorePlan = useMemo<ExplorePlan | null>(() => {
    if (selectedExecutionPlanId) {
      const fromList = harnessPlans.find((p) => p.id === selectedExecutionPlanId);
      if (fromList) return fromList;
      if (explicitPlanDetail?.plan.id === selectedExecutionPlanId) {
        return explicitPlanDetail.plan;
      }
      if (activeExplorePlan?.id === selectedExecutionPlanId) {
        return activeExplorePlan;
      }
    }
    if (
      activeExplorePlan &&
      !isExplorePlanConverted(activeExplorePlan) &&
      !preferTaskReportOverPlan &&
      (!isTaskFocused || currentTaskJobs.length === 0)
    ) {
      return activeExplorePlan;
    }
    return null;
  }, [
    activeExplorePlan,
    currentTaskJobs.length,
    explicitPlanDetail,
    harnessPlans,
    isTaskFocused,
    preferTaskReportOverPlan,
    selectedExecutionPlanId,
  ]);

  const inspectedExpandedTickets = useMemo<ExplorePlanExpandedTicketSummary[]>(() => {
    if (!inspectedExplorePlan) return [];
    const fromMap = expandedTicketsByPlanId[inspectedExplorePlan.id];
    if (fromMap && fromMap.length > 0) return fromMap;
    if (explicitPlanDetail?.plan.id === inspectedExplorePlan.id) {
      return explicitPlanDetail.expandedTickets;
    }
    return [];
  }, [expandedTicketsByPlanId, explicitPlanDetail, inspectedExplorePlan]);

  const explorePlanRefresherRef = useRef<CoalescedRefresher | null>(null);
  const getExplorePlanRefresher = useCallback(() => {
    if (!explorePlanRefresherRef.current) {
      explorePlanRefresherRef.current = createCoalescedRefresher(
        () => fetchExplorePlanNow(),
        { minIntervalMs: 350 },
      );
    }
    return explorePlanRefresherRef.current;
  }, [fetchExplorePlanNow]);

  useEffect(() => {
    return () => {
      explorePlanRefresherRef.current?.dispose();
      explorePlanRefresherRef.current = null;
    };
  }, []);

  useEffect(() => {
    const prevTarget = explorePlanTargetRef.current;
    const refresher = getExplorePlanRefresher();
    if (prevTarget !== explorePlanTargetKey) {
      explorePlanTargetRef.current = explorePlanTargetKey;
      explorePlanSeqRef.current += 1;
      refresher.reset();
      setActiveExplorePlan(null);
      setPreferTaskReportOverPlan(false);
      if (explorePlanTargetKey) {
        refresher.trigger({ immediate: true });
      }
      return;
    }
    if (explorePlanTargetKey) {
      refresher.trigger();
    }
  }, [explorePlanTargetKey, version, getExplorePlanRefresher]);

  const diffFilesTargetKey =
    executionDrawerOpen &&
    executionDrawerTab === "report" &&
    projectId &&
    activeTaskId &&
    typeof api.getTaskReportDiffFiles === "function"
      ? `${projectId}::${activeTaskId}`
      : null;
  const diffFilesTargetRef = useRef<string | null>(null);
  const diffFilesSeqRef = useRef(0);
  const diffFilesManifestRef = useRef<TaskReportDiffFilesResponse | null>(null);
  diffFilesManifestRef.current = diffFilesManifest;
  const lastDiffRefreshNonceRef = useRef(diffRefreshNonce);
  const latestDiffParamsRef = useRef({
    targetKey: diffFilesTargetKey,
    projectId,
    activeTaskId,
  });
  latestDiffParamsRef.current = {
    targetKey: diffFilesTargetKey,
    projectId,
    activeTaskId,
  };

  const fetchDiffFilesNow = useCallback(async () => {
    const {
      targetKey: reqTarget,
      projectId: pid,
      activeTaskId: tid,
    } = latestDiffParamsRef.current;
    if (
      !reqTarget ||
      !pid ||
      !tid ||
      typeof api.getTaskReportDiffFiles !== "function"
    ) {
      setDiffFilesManifest(null);
      setLoadingDiffFiles(false);
      return;
    }
    const reqSeq = ++diffFilesSeqRef.current;
    const hasSameTargetData =
      diffFilesManifestRef.current?.projectId === pid &&
      diffFilesManifestRef.current?.taskId === tid;
    if (!hasSameTargetData) {
      setLoadingDiffFiles(true);
    }
    try {
      const res = await api.getTaskReportDiffFiles(pid, tid);
      if (
        diffFilesTargetRef.current !== reqTarget ||
        diffFilesSeqRef.current !== reqSeq
      ) {
        return;
      }
      setDiffFilesManifest((prev) => preserveIfUnchanged(prev, res ?? null));
    } catch (err) {
      if (
        diffFilesTargetRef.current !== reqTarget ||
        diffFilesSeqRef.current !== reqSeq
      ) {
        return;
      }
      const isNotFound = err instanceof ApiError && err.status === 404;
      if (isNotFound || !hasSameTargetData) {
        setDiffFilesManifest(null);
      }
    } finally {
      if (
        diffFilesTargetRef.current === reqTarget &&
        diffFilesSeqRef.current === reqSeq
      ) {
        setLoadingDiffFiles(false);
      }
    }
  }, []);

  const diffFilesRefresherRef = useRef<CoalescedRefresher | null>(null);
  const getDiffFilesRefresher = useCallback(() => {
    if (!diffFilesRefresherRef.current) {
      diffFilesRefresherRef.current = createCoalescedRefresher(
        () => fetchDiffFilesNow(),
        { minIntervalMs: 350 },
      );
    }
    return diffFilesRefresherRef.current;
  }, [fetchDiffFilesNow]);

  useEffect(() => {
    return () => {
      diffFilesRefresherRef.current?.dispose();
      diffFilesRefresherRef.current = null;
    };
  }, []);

  useEffect(() => {
    const prevTarget = diffFilesTargetRef.current;
    const nonceChanged = lastDiffRefreshNonceRef.current !== diffRefreshNonce;
    lastDiffRefreshNonceRef.current = diffRefreshNonce;
    const refresher = getDiffFilesRefresher();
    if (prevTarget !== diffFilesTargetKey) {
      diffFilesTargetRef.current = diffFilesTargetKey;
      diffFilesSeqRef.current += 1;
      refresher.reset();
      if (!diffFilesTargetKey) {
        setDiffFilesManifest(null);
        setLoadingDiffFiles(false);
        return;
      }
      setDiffFilesManifest(null);
      setLoadingDiffFiles(true);
      refresher.trigger({ immediate: true });
      return;
    }
    if (diffFilesTargetKey) {
      refresher.trigger({ immediate: nonceChanged });
    }
  }, [diffFilesTargetKey, version, diffRefreshNonce, getDiffFilesRefresher]);

  const reconciledDiffFiles = useMemo(
    () =>
      reconcileReportChangedFiles(
        structuredReport?.implementation.changedFiles ?? [],
        diffFilesManifest && diffFilesManifest.taskId === activeTaskId
          ? diffFilesManifest
          : null,
      ),
    [structuredReport, diffFilesManifest, activeTaskId],
  );

  const isDiffViewActive =
    executionDrawerTab === "report" &&
    Boolean(selectedExecutionDiffFilePath) &&
    Boolean(projectId) &&
    Boolean(activeTaskId);

  const loadLogs = useCallback(async () => {
    if (!executionDrawerOpen || !projectId || !logTargetJobId) {
      setLoadingLogs(false);
      return;
    }
    const targetKey = `${projectId}::${logTargetJobId}::${effectiveSelectedAssignmentId ?? ""}`;
    const isSameTargetLoaded = logsLoadedTargetRef.current === targetKey;
    const reqId = ++logsReqIdRef.current;
    if (!isSameTargetLoaded) {
      setLoadingLogs(true);
    }
    try {
      const res = await api.getDispatchWorkerLogs(
        projectId,
        logTargetJobId,
        120,
        false,
        effectiveSelectedAssignmentId ?? undefined,
      );
      if (reqId !== logsReqIdRef.current) {
        return;
      }
      logsLoadedTargetRef.current = targetKey;
      const nextMessages = res.messages ?? [];
      const nextEntries = Array.isArray(res.entries) ? res.entries : [];
      const nextWorkers = Array.isArray(res.workers) ? res.workers : [];
      setLogs((prev) => preserveIfUnchanged(prev, nextMessages));
      setStreamEntries((prev) => preserveIfUnchanged(prev, nextEntries));
      setWorkerSessions((prev) => preserveIfUnchanged(prev, nextWorkers));
      setCanSendWorkerMessage(
        typeof res.canSendMessage === "boolean" ? res.canSendMessage : null,
      );
      setCannotSendWorkerReason(res.cannotSendReason ?? null);
      if (res.liveActivity !== undefined) {
        setLiveActivityOverride((prev) =>
          preserveIfUnchanged(prev, res.liveActivity ?? null),
        );
      }
    } catch {
      if (reqId !== logsReqIdRef.current) {
        return;
      }
      if (!isSameTargetLoaded) {
        setLogs([]);
        setStreamEntries([]);
        setWorkerSessions([]);
        setCanSendWorkerMessage(null);
        setCannotSendWorkerReason(null);
      }
    } finally {
      if (reqId === logsReqIdRef.current) {
        setLoadingLogs(false);
      }
    }
  }, [
    executionDrawerOpen,
    projectId,
    logTargetJobId,
    effectiveSelectedAssignmentId,
  ]);

  useEffect(() => {
    logsReqIdRef.current += 1;
    logsLoadedTargetRef.current = null;
    setLogs([]);
    setStreamEntries([]);
    setWorkerSessions([]);
    setSelectedAssignmentId(null);
    setCanSendWorkerMessage(null);
    setCannotSendWorkerReason(null);
    setLiveActivityOverride(null);
  }, [logTargetJobId]);

  useEffect(() => {
    logsLoadedTargetRef.current = null;
    setLogs([]);
    setStreamEntries([]);
  }, [effectiveSelectedAssignmentId]);

  useEffect(() => {
    if (
      executionDrawerOpen &&
      executionDrawerTab === "workers" &&
      logTargetJobId
    ) {
      void loadLogs();
    }
  }, [executionDrawerOpen, executionDrawerTab, logTargetJobId, loadLogs, version]);

  useEffect(() => {
    if (
      !executionDrawerOpen ||
      executionDrawerTab !== "workers" ||
      !logTargetJobId
    ) {
      return;
    }
    return subscribeWorkerStream(logTargetJobId, (ev) => {
      if (ev.liveActivity !== undefined) {
        setLiveActivityOverride((prev) =>
          preserveIfUnchanged(prev, ev.liveActivity ?? null),
        );
      }
      if (
        effectiveSelectedAssignmentId &&
        ev.entry.assignmentId &&
        ev.entry.assignmentId !== effectiveSelectedAssignmentId
      ) {
        return;
      }
      setStreamEntries((prev) => upsertWorkerStreamEntry(prev, ev.entry));
      setLogs((prev) => {
        const legacyItem: WorkerLogEntry = {
          id: ev.entry.id,
          role: ev.entry.kind === "thinking" ? "reasoning" : ev.entry.role,
          subject: ev.entry.subject,
          body: ev.entry.body,
          createdAt: ev.entry.createdAt,
        };
        const idx = prev.findIndex((item) => item.id === legacyItem.id);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = legacyItem;
          return next;
        }
        return [...prev, legacyItem];
      });
    });
  }, [
    executionDrawerOpen,
    executionDrawerTab,
    logTargetJobId,
    effectiveSelectedAssignmentId,
    subscribeWorkerStream,
  ]);

  const effectiveTraceCapsuleId =
    selectedTraceCapsuleId ??
    activeJob?.dispatchMessageId ??
    currentTaskJobs[0]?.dispatchMessageId ??
    null;

  const loadTrace = useCallback(async () => {
    if (!executionDrawerOpen || executionDrawerTab !== "trace" || !projectId) {
      return;
    }
    const targetKey = `${projectId}::${isTaskFocused ? `task:${activeTaskId ?? ""}` : traceScope}::${effectiveTraceCapsuleId ?? ""}`;
    const isSameTargetLoaded = traceLoadedTargetRef.current === targetKey;
    const reqSeq = ++traceReqSeqRef.current;
    if (!isSameTargetLoaded) {
      setLoadingTrace(true);
    }
    try {
      const next = await api.getProjectExecutionTrace(projectId, {
        capsuleMessageId:
          !isTaskFocused && traceScope === "all"
            ? undefined
            : (effectiveTraceCapsuleId ?? undefined),
        scope: isTaskFocused ? "latest" : traceScope,
      });
      if (traceReqSeqRef.current !== reqSeq) {
        return;
      }
      traceLoadedTargetRef.current = targetKey;
      setTraceData((prev) => preserveIfUnchanged(prev, next));
      setTraceError(null);
    } catch (err) {
      if (traceReqSeqRef.current !== reqSeq) {
        return;
      }
      if (!isSameTargetLoaded) {
        setTraceError(
          err instanceof Error ? err.message : "加载执行轨迹失败",
        );
      }
    } finally {
      if (traceReqSeqRef.current === reqSeq) {
        setLoadingTrace(false);
      }
    }
  }, [
    executionDrawerOpen,
    executionDrawerTab,
    projectId,
    isTaskFocused,
    activeTaskId,
    effectiveTraceCapsuleId,
    traceScope,
  ]);

  useEffect(() => {
    void loadTrace();
  }, [loadTrace, version]);

  const hasActiveDrawerJob = isTaskFocused
    ? Boolean(
        activeJob &&
          ["queued", "starting", "running", "needs_input"].includes(
            activeJob.status,
          ),
      )
    : currentTaskJobs.some((j) =>
        ["queued", "starting", "running", "needs_input"].includes(j.status),
      );

  useEffect(() => {
    if (!executionDrawerOpen || !projectId || !hasActiveDrawerJob) {
      return;
    }
    const pollIntervalMs = wsStatus === "connected" ? 8000 : 3000;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) {
        return;
      }
      void loadState();
      if (executionDrawerTab === "report" && structuredReportTargetKey) {
        getStructuredReportRefresher().trigger();
        if (diffFilesTargetKey) {
          getDiffFilesRefresher().trigger();
        }
      } else if (executionDrawerTab === "workers" && logTargetJobId) {
        void loadLogs();
      } else if (executionDrawerTab === "trace") {
        void loadTrace();
      }
    }, pollIntervalMs);
    return () => clearInterval(timer);
  }, [
    executionDrawerOpen,
    projectId,
    hasActiveDrawerJob,
    wsStatus,
    executionDrawerTab,
    structuredReportTargetKey,
    diffFilesTargetKey,
    logTargetJobId,
    loadState,
    loadLogs,
    loadTrace,
    getStructuredReportRefresher,
    getDiffFilesRefresher,
  ]);

  const drawerTabIndex =
    executionDrawerTab === "report"
      ? 0
      : executionDrawerTab === "trace"
        ? 1
        : 2;

  const dagTasks = projectId ? (dagByProject[projectId]?.tasks ?? []) : [];
  const doneJobCount = sortedJobs.filter((j) => j.status === "done").length;
  const doneDagCount = dagTasks.filter(
    (t) => t.status === "done" || t.status === "cancelled",
  ).length;
  const totalTaskCount = sortedJobs.length + dagTasks.length;
  const doneTaskCount = doneJobCount + doneDagCount;
  const progressPct =
    totalTaskCount > 0 ? Math.round((doneTaskCount / totalTaskCount) * 100) : 0;

  const focusedTicket = activeTaskId ? ticketById.get(activeTaskId) : undefined;
  const focusedMergeItem = activeTaskId
    ? mergeByTicketId.get(activeTaskId)
    : undefined;
  const focusedRecovery = focusedTicket?.recovery ?? null;
  const focusedNeedsMergeAction =
    focusedMergeItem?.status === "needs_human" ||
    focusedTicket?.status === "merge_blocked";

  const focusedStatus =
    activeJob?.status ?? structuredReport?.status ?? focusedTicket?.status ?? "done";
  const focusedRoleLabel =
    activeJob?.roleLabel ??
    structuredReport?.roleLabel ??
    focusedTicket?.roleLabel ??
    "任务";
  const focusedTitle =
    activeJob?.taskTitle ??
    structuredReport?.title ??
    focusedTicket?.title ??
    activeTaskId ??
    "任务详情";
  const focusedAgentId =
    activeJob?.agentId ?? structuredReport?.agentId ?? null;
  const focusedModelLabel =
    activeJob?.effectiveModelLabel ??
    activeJob?.modelId ??
    structuredReport?.modelId ??
    "默认模型";
  const focusedModelTier =
    activeJob?.modelTier ?? structuredReport?.modelTier ?? null;
  const focusedBranchName =
    focusedTicket?.branchName ?? structuredReport?.branchName ?? null;
  const focusedAttemptNo =
    activeJob?.attemptNo ?? structuredReport?.attemptNo ?? 1;
  const focusedDurationLabel = formatJobDurationLabel(
    activeJob,
    structuredReport,
  );
  const focusedClockLabel = formatJobClock(activeJob, structuredReport);

  const effectiveLiveActivity: WorkerLiveActivity | null =
    liveActivityOverride ??
    activeJob?.liveActivity ??
    focusedTicket?.liveActivity ??
    null;

  const effectiveCanSendMessage =
    canSendWorkerMessage !== null
      ? canSendWorkerMessage
      : [
          "queued",
          "starting",
          "running",
          "needs_input",
          "waiting_human",
          "ready_to_merge",
          "merging",
          "merge_blocked",
        ].includes(activeJob?.status ?? focusedTicket?.status ?? "");

  const showWorkerComposer =
    effectiveCanSendMessage || Boolean(activeJob?.orcaDispatchId);

  const handleToggleWorkerDetail = (job: WorkerJob) => {
    if (projectId) {
      markCompletedJobSeen?.(projectId, job);
    }
    setSelectedJobId(job.id);
    setExpandedWorkerJobId((prev) => (prev === job.id ? null : job.id));
  };

  const handleSteer = async (
    targetJob?: WorkerJob | null,
    override?: {
      text: string;
      quotes: ChatQuote[];
      attachmentIds?: string[];
      preserveComposerDraft?: boolean;
    },
  ) => {
    const target = targetJob ?? activeJob;
    const clean = (override?.text ?? steerText).trim();
    const quotesToSend = override?.quotes ?? steerQuotes;
    const attachmentIdsToSend = override?.attachmentIds?.filter(Boolean) ?? [];
    const targetTicket = target ? ticketById.get(target.id) : undefined;
    const targetCanSend =
      target && target.id === activeJob?.id
        ? effectiveCanSendMessage
        : Boolean(
            target &&
              [
                "queued",
                "starting",
                "running",
                "needs_input",
                "waiting_human",
                "ready_to_merge",
                "merging",
                "merge_blocked",
              ].includes(target.status ?? targetTicket?.status ?? ""),
          );
    if (
      !projectId ||
      !target ||
      (!clean &&
        !quotesToSend.some((q) => Boolean(q.note?.trim())) &&
        attachmentIdsToSend.length === 0) ||
      busyAction ||
      !targetCanSend
    ) {
      return;
    }
    setBusyAction(true);
    setActionError(null);
    try {
      const res =
        attachmentIdsToSend.length > 0
          ? await api.sendDispatchWorkerMessage(
              projectId,
              target.id,
              clean,
              true,
              quotesToSend,
              attachmentIdsToSend,
            )
          : quotesToSend.length > 0
            ? await api.sendDispatchWorkerMessage(
                projectId,
                target.id,
                clean,
                true,
                quotesToSend,
              )
            : await api.sendDispatchWorkerMessage(
                projectId,
                target.id,
                clean,
                true,
              );
      if (!override?.preserveComposerDraft) {
        setSteerText("");
        setSteerQuotes([]);
      }
      if (res.entry) {
        const sentEntry = res.entry;
        setStreamEntries((prev) => upsertWorkerStreamEntry(prev, sentEntry));
        setLogs((prev) => [
          ...prev.filter((item) => item.id !== sentEntry.id),
          {
            id: sentEntry.id,
            role: sentEntry.role,
            subject: sentEntry.subject,
            body: sentEntry.body,
            createdAt: sentEntry.createdAt,
          },
        ]);
      } else {
        await loadLogs();
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "向 Worker 发送消息失败");
    } finally {
      setBusyAction(false);
    }
  };

  const handleStop = async (jobId: string) => {
    if (!projectId || busyAction) {
      return;
    }
    setBusyAction(true);
    setActionError(null);
    try {
      await api.stopDispatchWorker(projectId, jobId);
      await loadState();
      bumpProjectDispatchVersion(projectId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "停止任务失败");
    } finally {
      setBusyAction(false);
    }
  };

  const handleRetry = async (
    jobId: string,
    mode: "incremental" | "escalate_t3" | "rollback_fresh",
  ) => {
    if (!projectId || busyAction) {
      return;
    }
    setBusyAction(true);
    setActionError(null);
    try {
      await api.retryDispatchWorker(projectId, jobId, mode);
      await loadState();
      bumpProjectDispatchVersion(projectId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "重派恢复任务失败");
    } finally {
      setBusyAction(false);
    }
  };

  const handleImmediateRetry = async (ticketId: string) => {
    if (!projectId || busyAction) {
      return;
    }
    setBusyAction(true);
    setActionError(null);
    try {
      await api.retrySchedulingTicket(projectId, ticketId);
      await loadState();
      bumpProjectDispatchVersion(projectId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "立即重试工单失败");
    } finally {
      setBusyAction(false);
    }
  };

  const handleAddDependency = async (ticketId: string, depTicketId: string) => {
    if (!projectId || busyAction || !depTicketId.trim()) {
      return;
    }
    setBusyAction(true);
    setActionError(null);
    try {
      await api.updateTicketDependencies(projectId, ticketId, {
        addDependsOn: [depTicketId.trim()],
      });
      setSelectedAddDepId("");
      await loadState();
      bumpProjectDispatchVersion(projectId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "追加前置依赖失败");
    } finally {
      setBusyAction(false);
    }
  };

  const handleRemoveDependency = async (ticketId: string, depTicketId: string) => {
    if (!projectId || busyAction || !depTicketId.trim()) {
      return;
    }
    setBusyAction(true);
    setActionError(null);
    try {
      await api.updateTicketDependencies(projectId, ticketId, {
        removeDependsOn: [depTicketId.trim()],
      });
      await loadState();
      bumpProjectDispatchVersion(projectId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "移除前置依赖失败");
    } finally {
      setBusyAction(false);
    }
  };

  const handleForceReleaseDependencies = async (ticketId: string) => {
    if (!projectId || busyAction) {
      return;
    }
    setBusyAction(true);
    setActionError(null);
    try {
      await api.forceReleaseTicketDependencies(projectId, ticketId, {
        detachBarrier: true,
        reason: "制作人在检查栏跳过前置立即执行",
      });
      await loadState();
      bumpProjectDispatchVersion(projectId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "跳过前置放行失败");
    } finally {
      setBusyAction(false);
    }
  };

  const handleMergeDecision = async (
    ticketId: string,
    decision: "approve" | "discard",
  ) => {
    if (!projectId || busyAction) {
      return;
    }
    setBusyAction(true);
    setActionError(null);
    try {
      if (decision === "approve") {
        await api.approveTicketMerge(projectId, ticketId);
      } else {
        await api.discardTicketMerge(projectId, ticketId);
      }
      await loadState();
      bumpProjectDispatchVersion(projectId);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : decision === "approve"
            ? "确认合入失败"
            : "废弃分支失败",
      );
    } finally {
      setBusyAction(false);
    }
  };

  const handleCompactHistory = async () => {
    if (!projectId || compactingHistory) {
      return;
    }
    setCompactingHistory(true);
    setActionError(null);
    try {
      await api.compactProjectHistory(projectId);
      await loadState();
      bumpProjectDispatchVersion(projectId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "记忆保真压缩失败");
    } finally {
      setCompactingHistory(false);
    }
  };

  const handleTriggerReflect = async () => {
    if (!projectId || reflectingEvolution) {
      return;
    }
    setReflectingEvolution(true);
    setActionError(null);
    try {
      await api.reflectProjectEvolution(projectId, { triggerKind: "manual" });
      await Promise.all([loadState(), refreshAll()]);
      bumpProjectDispatchVersion(projectId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "触发复盘进化失败");
    } finally {
      setReflectingEvolution(false);
    }
  };

  const handleQuickSwitchWorkerModel = async (
    ticketId: string,
    target: { providerId: string; modelId: string; modelEffort: string },
  ) => {
    if (!projectId || handoffSubmitting) {
      return;
    }
    setHandoffSubmitting(true);
    setActionError(null);
    try {
      const res = await api.manualHandoffTicket(projectId, ticketId, {
        providerId: target.providerId,
        modelId: target.modelId,
        modelEffort: target.modelEffort,
      });
      await Promise.all([loadState(), loadLogs(), refreshAll()]);
      bumpProjectDispatchVersion(projectId);
      return {
        switchMode: res.switchMode ?? null,
        sessionPreserved: res.sessionPreserved,
      };
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "切换 Worker 模型或 CLI 失败",
      );
      throw err;
    } finally {
      setHandoffSubmitting(false);
    }
  };

  const openManualHandoff = (
    ticketId: string,
    currentProviderId?: string | null,
  ) => {
    if (handoffTargetId === ticketId) {
      setHandoffTargetId(null);
      return;
    }
    if (
      discoveredProviders.length === 0 &&
      (runtimeStatus?.providers?.length ?? 0) === 0
    ) {
      void api
        .getRuntimeProviders()
        .then((res) => {
          if (res.providers.length > 0) {
            setDiscoveredProviders(res.providers);
          }
        })
        .catch(() => undefined);
    }
    const preferred =
      handoffProviderOptions.find((p) => p.id !== currentProviderId) ??
      handoffProviderOptions[0];
    setHandoffTargetId(ticketId);
    setHandoffProviderId(preferred?.id ?? "antigravity");
    setHandoffModelId("");
    setHandoffNote("");
    setActionError(null);
  };

  const handleSubmitManualHandoff = async (ticketId: string) => {
    if (!projectId || !handoffProviderId.trim() || handoffSubmitting) {
      return;
    }
    setHandoffSubmitting(true);
    setActionError(null);
    try {
      await api.manualHandoffTicket(projectId, ticketId, {
        providerId: handoffProviderId.trim(),
        modelId: handoffModelId.trim(),
        note: handoffNote.trim(),
      });
      setHandoffTargetId(null);
      setHandoffModelId("");
      setHandoffNote("");
      await Promise.all([loadState(), refreshAll()]);
      bumpProjectDispatchVersion(projectId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "手动切换 CLI 交接失败");
    } finally {
      setHandoffSubmitting(false);
    }
  };

  const renderManualHandoffForm = (ticketId: string) => {
    const selectedMeta = handoffProviderOptions.find(
      (p) => p.id === handoffProviderId,
    );
    const modelListId = `handoff-models-${ticketId}`;
    return (
      <div
        data-testid="drawer-manual-handoff-form"
        onClick={(e) => e.stopPropagation()}
        className="mt-1.5 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2.5 space-y-2 text-[11px]"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-medium text-[var(--gs-text-strong)]">
            <span>切换 CLI / 交接工作区</span>
            <StudioHelpTip
              testId="drawer-handoff-help"
              title={UI_HELP_COPY.cliHandoff.title}
              content={UI_HELP_COPY.cliHandoff.body}
            />
          </span>
        </div>
        <div className="grid gap-1.5 sm:grid-cols-2">
          <StudioSelect
            testId="drawer-manual-handoff-provider"
            ariaLabel="选择移交 CLI"
            size="sm"
            value={handoffProviderId}
            disabled={handoffSubmitting}
            onChange={(next) => setHandoffProviderId(next)}
            className="w-full"
            options={handoffProviderOptions.map((provider) => ({
              value: provider.id,
              label: `${provider.displayName || provider.id}${
                provider.available ? "" : " (未就绪)"
              }`,
            }))}
          />
          <div>
            <input
              type="text"
              data-testid="drawer-manual-handoff-model"
              list={modelListId}
              value={handoffModelId}
              disabled={handoffSubmitting}
              onChange={(e) => setHandoffModelId(e.target.value)}
              placeholder="目标模型 ID（可选）"
              className="gs-input w-full rounded-lg border px-2 py-1 text-[11px]"
            />
            <datalist id={modelListId}>
              {(selectedMeta?.models ?? []).map((model) => (
                <option key={model.id} value={model.id}>
                  {model.name}
                </option>
              ))}
            </datalist>
          </div>
        </div>
        <input
          type="text"
          data-testid="drawer-manual-handoff-note"
          value={handoffNote}
          disabled={handoffSubmitting}
          onChange={(e) => setHandoffNote(e.target.value)}
          placeholder="交接说明（可选）"
          className="gs-input w-full rounded-lg border px-2 py-1 text-[11px]"
        />
        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            disabled={handoffSubmitting}
            onClick={() => setHandoffTargetId(null)}
            className="gs-btn-ghost rounded-lg border px-2 py-1 text-[10.5px] font-medium"
          >
            取消
          </button>
          <button
            type="button"
            data-testid="drawer-manual-handoff-submit"
            disabled={handoffSubmitting || !handoffProviderId.trim()}
            onClick={() => void handleSubmitManualHandoff(ticketId)}
            className="gs-btn-primary rounded-lg px-2.5 py-1 text-[10.5px] font-semibold disabled:opacity-50"
          >
            {handoffSubmitting ? "交接中…" : "确认交接"}
          </button>
        </div>
      </div>
    );
  };

  const canManualHandoffFocused =
    focusedStatus !== "done" && focusedStatus !== "cancelled";

  const hasFocusedActions = Boolean(
    activeTaskId &&
      (focusedNeedsMergeAction ||
        Boolean(focusedRecovery) ||
        focusedStatus === "failed" ||
        focusedStatus === "stopped" ||
        focusedStatus === "running" ||
        focusedStatus === "starting" ||
        focusedStatus === "needs_input" ||
        Boolean(projectId && activeJob?.previewUrl) ||
        canManualHandoffFocused),
  );

  return (
    <>
      <div
        data-testid="execution-drawer-backdrop"
        data-motion-state={presencePhase}
        onClick={() => {
          void triggerHapticFeedback("light");
          closeExecutionDrawer();
        }}
        className="gs-sheet-backdrop gs-modal-scrim fixed inset-0 z-30 lg:hidden"
      />
      <aside
        id="execution-inspector-drawer"
        data-testid="execution-inspector-drawer"
        data-docked="true"
        data-inspector-scope={inspectorScope}
        data-mobile-sheet="true"
        data-motion-state={presencePhase}
        data-resizing={isResizing ? "true" : "false"}
        aria-label={
          isGlobalQueueMode
            ? "全工作室执行队列右侧栏"
            : isTaskFocused
              ? "单任务执行详情右侧栏"
              : "项目执行与详情右侧栏"
        }
        style={
          {
            "--gs-right-panel-w": `${effectiveRightPanelWidth}px`,
            ...(sheetDragY > 0
              ? {
                  transform: `translateY(${sheetDragY}px)`,
                  transition: "none",
                }
              : {}),
          } as CSSProperties
        }
        className="gs-execution-drawer fixed inset-x-0 bottom-0 z-40 flex h-[86dvh] max-h-[86dvh] w-full flex-col rounded-t-[24px] border-t border-[var(--gs-border-strong)] gs-surface gs-sheet pb-safe-flush lg:relative lg:inset-auto lg:z-auto lg:my-[var(--gs-shell-inset)] lg:mr-[var(--gs-shell-inset)] lg:h-[calc(100%-var(--gs-shell-inset)*2)] lg:max-h-none lg:w-[var(--gs-right-panel-w)] lg:shrink-0 lg:rounded-[var(--gs-shell-radius)] lg:border lg:border-[var(--gs-border)] lg:pb-0 gs-desktop-dock"
      >
        {executionDrawerOpen && (
          <PanelResizeHandle
            side="right"
            testId="right-panel-resize-handle"
            ariaLabel="调整右侧栏宽度"
            width={effectiveRightPanelWidth}
            minWidth={MIN_RIGHT_PANEL_WIDTH}
            maxWidth={rightPanelMaxAllowed}
            defaultWidth={DEFAULT_RIGHT_PANEL_WIDTH}
            onWidthChange={(nextWidth) =>
              setRightPanelWidth(clampRightPanelWidth(nextWidth))
            }
            onReset={resetRightPanelWidth}
            onResizeStart={() => setIsResizing(true)}
            onResizeEnd={() => setIsResizing(false)}
          />
        )}

        <div className="flex h-full w-full lg:w-[var(--gs-right-panel-w)] lg:min-w-[var(--gs-right-panel-w)] min-w-0 overflow-hidden rounded-[inherit] flex-col min-h-0">
          {/* 移动端下拉关闭手柄 */}
          <div
            data-testid="execution-drawer-sheet-handle"
            className="flex shrink-0 justify-center pt-2.5 pb-1 lg:hidden touch-none"
            onTouchStart={(e) => {
              sheetTouchStartYRef.current = e.touches[0]?.clientY ?? null;
              setSheetDragY(0);
            }}
            onTouchMove={(e) => {
              const startY = sheetTouchStartYRef.current;
              const curY = e.touches[0]?.clientY ?? null;
              if (startY !== null && curY !== null) {
                const delta = curY - startY;
                if (delta > 0) {
                  setSheetDragY(Math.min(delta, 360));
                }
              }
            }}
            onTouchEnd={(e) => {
              const startY = sheetTouchStartYRef.current;
              const endY = e.changedTouches[0]?.clientY ?? null;
              sheetTouchStartYRef.current = null;
              setSheetDragY(0);
              if (startY !== null && endY !== null && endY - startY > 72) {
                void triggerHapticFeedback("light");
                closeExecutionDrawer();
              }
            }}
          >
            <div className="h-1 w-10 rounded-full bg-[var(--gs-border-strong)]" />
          </div>

          {/* 右侧栏头部（保持无冗余关闭按钮规范，桌面端与 Shell Topbar 齐平） */}
          <div
            data-tauri-drag-region
            className="flex h-10 lg:h-9 shrink-0 items-center justify-between gap-2 border-b border-[var(--gs-hairline)] px-3.5 overflow-hidden"
          >
            <div
              data-tauri-drag-region
              className="flex flex-1 items-center gap-2 min-w-0 overflow-hidden"
            >
              {isGlobalQueueMode ? (
                <>
                  <StudioIcon name="layers" size="sm" tone="muted" />
                  <span
                    data-tauri-drag-region
                    className="text-[13px] font-semibold tracking-[-0.015em] truncate text-[var(--gs-text)]"
                  >
                    全工作室执行队列
                  </span>
                  {globalQueueBoard &&
                    globalQueueBoard.capacity.max > 0 &&
                    (globalQueueBoard.capacity.used > 0 ||
                      globalQueueBoard.capacity.queued > 0) && (
                      <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px] tabular-nums shrink-0">
                        {globalQueueBoard.capacity.used}/
                        {globalQueueBoard.capacity.max}
                      </span>
                    )}
                </>
              ) : isTaskFocused ? (
                <>
                  <button
                    type="button"
                    data-tauri-drag-region="false"
                    data-testid="drawer-exit-task-focus"
                    title={isInGlobalView ? "返回全工作室执行队列" : "返回项目全部任务概览"}
                    onClick={() =>
                      isInGlobalView
                        ? openExecutionDrawer(
                            "workers",
                            null,
                            null,
                            null,
                            "global_queue",
                          )
                        : openExecutionDrawer(
                            executionDrawerTab,
                            null,
                            activeJob?.dispatchMessageId ?? null,
                          )
                    }
                    className="gs-btn-ghost inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-1.5 text-[11px] font-medium text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)] transition"
                  >
                    <StudioIcon name="arrow-left" size="xs" />
                    <span>{isInGlobalView ? "全局队列" : "全部任务"}</span>
                  </button>
                  {activeProject && (
                    <span
                      data-testid="drawer-focused-project-badge"
                      title={activeProject.name}
                      className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px] font-semibold min-w-0 shrink max-w-[104px] truncate"
                    >
                      {activeProject.name}
                    </span>
                  )}
                  <StatusSignalIndicator
                    signal={resolveWorkerJobSignal(focusedStatus, {
                      ticketStatus: focusedTicket?.status,
                      dependencyProgress: focusedTicket?.dependencyProgress,
                      dependencyBlocked: focusedTicket?.dependencyBlocked,
                    })}
                    size="sm"
                    showQuietIcon
                  />
                  <span
                    data-tauri-drag-region
                    className="hidden sm:inline text-[13px] font-semibold tracking-[-0.015em] shrink-0 whitespace-nowrap text-[var(--gs-text)]"
                  >
                    任务详情
                  </span>
                  <span
                    title={focusedRoleLabel}
                    className="hidden sm:inline-flex gs-badge gs-badge-neutral px-1.5 py-0 text-[10px] min-w-0 shrink max-w-[96px] truncate"
                  >
                    {focusedRoleLabel}
                  </span>
                </>
              ) : (
                <>
                  <span
                    data-tauri-drag-region
                    className="text-[13px] font-semibold tracking-[-0.015em] truncate text-[var(--gs-text)]"
                  >
                    {activeProject?.name ?? ""}
                  </span>
                  <StudioIcon
                    name="chevron-right"
                    size="xs"
                    tone="muted"
                    className="opacity-50 shrink-0"
                  />
                  <span
                    data-tauri-drag-region
                    className="text-[11.5px] font-medium gs-text-muted shrink-0"
                  >
                    执行检查
                  </span>
                </>
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {isInGlobalView && !isGlobalQueueMode && activeProject && (
                <button
                  type="button"
                  data-tauri-drag-region="false"
                  data-testid="drawer-enter-focused-project"
                  onClick={() => {
                    openProjectView(activeProject.id, "chat", {
                      navigationMode: "drill",
                    });
                    closeExecutionDrawer();
                  }}
                  className="gs-btn-ghost inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] font-medium text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)] transition"
                >
                  <span>进项目</span>
                  <StudioIcon name="arrow-up-right" size="xs" />
                </button>
              )}
              <button
                type="button"
                data-tauri-drag-region="false"
                aria-label={
                  isGlobalQueueMode ? "刷新全局执行队列" : "刷新项目执行状态"
                }
                onClick={() => {
                  if (isGlobalQueueMode) {
                    void loadGlobalQueue();
                    return;
                  }
                  void loadState();
                  void loadStructuredReport();
                  setDiffRefreshNonce((n) => n + 1);
                  if (executionDrawerTab === "trace") {
                    void loadTrace();
                  } else if (executionDrawerTab === "workers" && logTargetJobId) {
                    void loadLogs();
                  }
                }}
                className="gs-icon-btn gs-nav-item rounded-md p-1.5 gs-text-muted transition"
              >
                <StudioIcon name="refresh" size="sm" />
              </button>
              {isMobileViewport && (
                <button
                  type="button"
                  data-testid="execution-drawer-mobile-close"
                  aria-label="收起详情面板"
                  title="收起详情面板"
                  onClick={() => {
                    void triggerHapticFeedback("light");
                    closeExecutionDrawer();
                  }}
                  className="lg:hidden gs-icon-btn gs-nav-item rounded-md p-1.5 gs-text-muted transition"
                >
                  <StudioIcon name="close" size="sm" />
                </button>
              )}
            </div>
          </div>

          {/* 单任务聚焦模式下置顶的精炼任务身份头卡（在执行流与代码 Diff 模式下自动精简为紧凑条，把更多纵向高度留给正文/代码区） */}
          {isTaskFocused && activeTaskId && (
            <div
              data-testid="drawer-focused-task-header"
              className={`gs-inspector-task-banner shrink-0 ${
                executionDrawerTab === "workers" || isDiffViewActive
                  ? "px-3 py-2 lg:px-3.5 space-y-1.5"
                  : "px-3 py-2.5 lg:px-4 lg:py-3 space-y-2"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  {(() => {
                    const focusedSignal = resolveWorkerJobSignal(focusedStatus, {
                      ticketStatus: focusedTicket?.status,
                      dependencyProgress: focusedTicket?.dependencyProgress,
                      dependencyBlocked: focusedTicket?.dependencyBlocked,
                    });
                    const isFocusedDepWaiting =
                      focusedTicket?.status === "waiting_deps";
                    const isFocusedDepBlocked =
                      isFocusedDepWaiting &&
                      Boolean(
                        focusedTicket?.dependencyBlocked?.abnormalUpstreams
                          ?.length,
                      );
                    const headerBadgeTone = isFocusedDepBlocked
                      ? "warning"
                      : isFocusedDepWaiting
                        ? "neutral"
                        : getWorkerStatusTone(focusedStatus);
                    const headerBadgeLabel = isFocusedDepWaiting
                      ? focusedSignal.label
                      : getWorkerStatusLabel(focusedStatus);
                    return (
                      <span
                        className={`${getStatusBadgeClass(headerBadgeTone)} px-2 py-0.5 text-[10.5px] font-semibold`}
                      >
                        <StatusSignalIndicator
                          signal={focusedSignal}
                          showQuietIcon
                        />
                        <span>{headerBadgeLabel}</span>
                      </span>
                    );
                  })()}
                  {focusedAttemptNo > 1 && (
                    <span className="gs-badge gs-badge-warning px-1.5 py-0.5 text-[10px]">
                      自愈第 {focusedAttemptNo} 轮
                    </span>
                  )}
                  {(() => {
                    const bannerLiveActivity =
                      effectiveLiveActivity ?? focusedTicket?.liveActivity ?? null;
                    if (
                      !bannerLiveActivity ||
                      (focusedStatus !== "running" &&
                        focusedStatus !== "starting")
                    ) {
                      return null;
                    }
                    return (
                      <span
                        data-testid={`job-live-phase-${activeTaskId}`}
                        className="gs-badge gs-badge-success px-1.5 py-0.5 text-[10px] truncate max-w-[200px]"
                      >
                        {formatLivePhaseLabel(bannerLiveActivity)}
                        {bannerLiveActivity.toolCallCount > 0
                          ? ` · ${bannerLiveActivity.toolCallCount} 次`
                          : ""}
                      </span>
                    );
                  })()}
                </div>
                {(focusedDurationLabel || focusedClockLabel) && (
                  <span className="text-[11px] font-mono gs-text-muted tabular-nums shrink-0">
                    {focusedDurationLabel || focusedClockLabel}
                  </span>
                )}
              </div>

              <h3
                className={`min-w-0 max-w-full font-semibold leading-snug tracking-[-0.015em] text-[var(--gs-text)] ${
                  executionDrawerTab === "workers" || isDiffViewActive
                    ? "text-[13px] truncate"
                    : "text-[14px] line-clamp-2 break-words [overflow-wrap:anywhere]"
                }`}
              >
                {focusedTitle}
              </h3>

              {executionDrawerTab !== "workers" && !isDiffViewActive && (
                <div className="hidden sm:flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] gs-text-muted">
                  {focusedAgentId && (
                    <span className="font-mono text-[var(--gs-text-secondary)] truncate max-w-full">
                      {focusedAgentId} · {focusedModelLabel}
                      {focusedModelTier ? ` · ${focusedModelTier.toUpperCase()}` : ""}
                    </span>
                  )}
                  {focusedBranchName && (
                    <span
                      data-testid={`job-branch-${activeTaskId}`}
                      title={focusedTicket?.worktreePath ?? focusedBranchName}
                      className="inline-flex min-w-0 max-w-[220px] overflow-hidden items-center gap-1 font-mono"
                    >
                      <StudioIcon name="git-branch" size="xs" className="shrink-0" />
                      <span className="truncate">{focusedBranchName}</span>
                    </span>
                  )}
                  {focusedMergeItem && (
                    <span className="inline-flex items-center gap-1">
                      <span
                        data-testid={`job-merge-badge-${activeTaskId}`}
                        className={`gs-badge px-1.5 py-0 text-[10px] font-mono ${
                          focusedMergeItem.status === "needs_human"
                            ? "gs-badge-warning"
                            : "gs-badge-neutral"
                        }`}
                      >
                        {focusedMergeItem.tier} ·{" "}
                        {getMergeStatusLabel(focusedMergeItem.status)}
                      </span>
                      <StudioHelpTip
                        testId="drawer-merge-tier-help"
                        title={UI_HELP_COPY.mergeTiers.title}
                        content={UI_HELP_COPY.mergeTiers.body}
                      />
                    </span>
                  )}
                </div>
              )}

              {focusedRecovery && (
                <div
                  data-testid={`job-recovery-badge-${activeTaskId}`}
                  title={focusedRecovery.reason}
                  className="gs-callout gs-callout-warning rounded-lg px-2.5 py-1.5 text-[11px] leading-snug"
                >
                  <span className="font-semibold">
                    {focusedRecovery.state === "waiting_network"
                      ? `等待网络恢复 · 第 ${focusedRecovery.attempt} 次`
                      : `自动自愈中 · #${focusedRecovery.attempt}`}
                  </span>
                  {focusedRecovery.reason && (
                    <span className="ml-1.5 opacity-90">
                      {focusedRecovery.reason}
                    </span>
                  )}
                </div>
              )}

              {focusedTicket &&
                (focusedTicket.status === "waiting_deps" ||
                  (focusedTicket.dependsOn?.length ?? 0) > 0 ||
                  (focusedTicket.dependencyProgress?.total ?? 0) > 0 ||
                  (focusedTicket.dependencySpec?.barrier &&
                    focusedTicket.dependencySpec.barrier !== "none")) &&
                (() => {
                  const progress = focusedTicket.dependencyProgress ?? null;
                  const depItems = progress?.items ?? [];
                  const isWaitingDeps = focusedTicket.status === "waiting_deps";
                  const canEditDeps =
                    focusedTicket.status === "waiting_deps" ||
                    focusedTicket.status === "queued";
                  const abnormalCount =
                    focusedTicket.dependencyBlocked?.abnormalUpstreams?.length ?? 0;
                  const isExpanded =
                    depsExpandedTicketId === focusedTicket.id ||
                    (depsExpandedTicketId === null && isWaitingDeps);
                  const existingDepIds = new Set<string>([
                    focusedTicket.id,
                    ...(focusedTicket.dependsOn ?? []),
                    ...depItems.map((it) => it.ticketId),
                  ]);
                  const addCandidates = schedulingTickets.filter(
                    (cand) =>
                      !existingDepIds.has(cand.id) &&
                      cand.status !== "merged" &&
                      cand.status !== "stopped",
                  );
                  const barrierLabel =
                    focusedTicket.dependencySpec?.barrier === "snapshot_active"
                      ? "快照锁集"
                      : focusedTicket.dependencySpec?.barrier === "drain_writes"
                        ? `动态排空${
                            (focusedTicket.drainDeferCount ?? 0) > 0
                              ? `·顺延${focusedTicket.drainDeferCount}次`
                              : ""
                          }`
                        : null;
                  return (
                    <div
                      data-testid={`drawer-ticket-dependencies-${focusedTicket.id}`}
                      className={`rounded-lg border px-2.5 py-2 text-[11px] space-y-1.5 ${
                        abnormalCount > 0
                          ? "gs-callout gs-callout-warning border-[var(--gs-warning-border)]"
                          : "border-[var(--gs-border)] bg-[var(--gs-surface-subtle)]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <button
                          type="button"
                          onClick={() =>
                            setDepsExpandedTicketId((prev) =>
                              prev === focusedTicket.id ? "" : focusedTicket.id,
                            )
                          }
                          className="flex items-center gap-1.5 min-w-0 text-left font-medium text-[var(--gs-text)]"
                        >
                          <StudioIcon name="clock" size="xs" tone="muted" />
                          <span className="truncate">
                            前置依赖
                            {progress && progress.total > 0
                              ? ` (${progress.satisfied}/${progress.total})`
                              : ""}
                          </span>
                          {barrierLabel && (
                            <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[9.5px] shrink-0">
                              {barrierLabel}
                            </span>
                          )}
                          {abnormalCount > 0 && (
                            <span className="gs-badge gs-badge-warning px-1.5 py-0 text-[9.5px] shrink-0">
                              {abnormalCount} 项异常
                            </span>
                          )}
                        </button>
                        {isWaitingDeps && (
                          <button
                            type="button"
                            data-testid={`drawer-force-release-deps-${focusedTicket.id}`}
                            disabled={busyAction}
                            onClick={() =>
                              void handleForceReleaseDependencies(focusedTicket.id)
                            }
                            className="gs-btn-ghost shrink-0 rounded-md border border-[var(--gs-border-strong)] px-2 py-0.5 text-[10px] font-medium text-[var(--gs-text)] disabled:opacity-50"
                          >
                            跳过前置立即执行
                          </button>
                        )}
                      </div>

                      {isExpanded && (
                        <div className="space-y-1 pt-0.5">
                          {depItems.length > 0 ? (
                            depItems.map((dep) => {
                              const depDotClass =
                                dep.resolution === "satisfied"
                                  ? "bg-[var(--gs-success)]"
                                  : dep.resolution === "failed"
                                    ? "bg-[var(--gs-warning)]"
                                    : dep.resolution === "skipped"
                                      ? "bg-[var(--gs-border-strong)]"
                                      : "bg-[var(--gs-text-muted)]";
                              return (
                                <div
                                  key={dep.ticketId}
                                  className="flex items-center justify-between gap-2 min-w-0 rounded-md px-1.5 py-1 bg-[var(--gs-surface)] border border-[var(--gs-hairline)]"
                                >
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openExecutionDrawer(
                                        "report",
                                        dep.ticketId,
                                        null,
                                        projectId ?? undefined,
                                        "project",
                                      )
                                    }
                                    className="flex items-center gap-1.5 min-w-0 flex-1 text-left hover:underline"
                                  >
                                    <span
                                      className={`h-1.5 w-1.5 rounded-full shrink-0 ${depDotClass}`}
                                    />
                                    <span className="truncate text-[var(--gs-text)]">
                                      {dep.title}
                                    </span>
                                    <span className="shrink-0 text-[10px] gs-text-muted font-mono">
                                      {dep.resolution === "satisfied"
                                        ? "已满足"
                                        : dep.resolution === "skipped"
                                          ? "已跳过"
                                          : dep.resolution === "failed"
                                            ? "异常"
                                            : "等待中"}
                                    </span>
                                  </button>
                                  {canEditDeps && dep.resolution !== "satisfied" && (
                                    <button
                                      type="button"
                                      aria-label={`移除前置 ${dep.title}`}
                                      data-testid={`drawer-remove-dep-${focusedTicket.id}-${dep.ticketId}`}
                                      disabled={busyAction}
                                      onClick={() =>
                                        void handleRemoveDependency(
                                          focusedTicket.id,
                                          dep.ticketId,
                                        )
                                      }
                                      className="gs-icon-btn rounded p-0.5 text-[11px] gs-text-muted hover:text-[var(--gs-danger)] shrink-0 disabled:opacity-40"
                                    >
                                      ×
                                    </button>
                                  )}
                                </div>
                              );
                            })
                          ) : (
                            <p className="text-[10.5px] gs-text-muted">
                              当前无显式前置工单（已启用汇聚屏障或等待评估）
                            </p>
                          )}

                          {canEditDeps && addCandidates.length > 0 && (
                            <div className="flex items-center gap-1.5 pt-1">
                              <StudioSelect
                                ariaLabel="追加前置工单"
                                testId={`drawer-add-dep-select-${focusedTicket.id}`}
                                size="sm"
                                value={selectedAddDepId}
                                onChange={(nextValue) =>
                                  setSelectedAddDepId(nextValue)
                                }
                                placeholder="选择要追加的前置工单…"
                                options={addCandidates.map((cand) => ({
                                  value: cand.id,
                                  label: `${cand.title} (${cand.id})`,
                                }))}
                                className="min-w-0 flex-1 text-[10.5px]"
                              />
                              <button
                                type="button"
                                data-testid={`drawer-add-dep-btn-${focusedTicket.id}`}
                                disabled={!selectedAddDepId || busyAction}
                                onClick={() =>
                                  void handleAddDependency(
                                    focusedTicket.id,
                                    selectedAddDepId,
                                  )
                                }
                                className="gs-btn-ghost h-7 shrink-0 rounded-md border border-[var(--gs-border-strong)] px-2 text-[10.5px] font-medium disabled:opacity-40"
                              >
                                追加
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}

              {hasFocusedActions && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  {focusedNeedsMergeAction && (
                    <>
                      <button
                        type="button"
                        data-testid={`drawer-merge-approve-${activeTaskId}`}
                        disabled={busyAction}
                        onClick={() =>
                          void handleMergeDecision(activeTaskId, "approve")
                        }
                        className="gs-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                      >
                        <span>确认合入主干</span>
                      </button>
                      <button
                        type="button"
                        data-testid={`drawer-merge-discard-${activeTaskId}`}
                        disabled={busyAction}
                        onClick={() =>
                          void handleMergeDecision(activeTaskId, "discard")
                        }
                        className="gs-btn-danger inline-flex items-center rounded-lg px-2.5 py-1 text-[11px] font-medium disabled:opacity-50 transition"
                      >
                        废弃分支
                      </button>
                    </>
                  )}
                  {(Boolean(focusedRecovery) ||
                    focusedStatus === "failed" ||
                    focusedStatus === "stopped") && (
                    <div
                      data-testid="drawer-recovery-actions"
                      className="flex flex-wrap items-center gap-1.5"
                    >
                      {focusedRecovery && (
                        <button
                          type="button"
                          data-testid={`drawer-retry-now-${activeTaskId}`}
                          disabled={busyAction}
                          onClick={() =>
                            void handleImmediateRetry(activeTaskId)
                          }
                          className="gs-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                        >
                          <StudioIcon name="refresh" size="xs" />
                          <span>立即重试</span>
                        </button>
                      )}
                      {activeJob &&
                        (activeJob.status === "failed" ||
                          activeJob.status === "stopped") && (
                          <>
                            <button
                              type="button"
                              data-testid={`drawer-retry-incremental-${activeJob.id}`}
                              disabled={busyAction}
                              onClick={() =>
                                void handleRetry(activeJob.id, "incremental")
                              }
                              className="gs-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                            >
                              <StudioIcon name="refresh" size="xs" />
                              <span>增量续跑</span>
                            </button>
                            <button
                              type="button"
                              data-testid={`drawer-retry-escalate-${activeJob.id}`}
                              disabled={busyAction}
                              onClick={() =>
                                void handleRetry(activeJob.id, "escalate_t3")
                              }
                              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium disabled:opacity-50"
                            >
                              <span>升档 T3</span>
                            </button>
                            <button
                              type="button"
                              data-testid={`drawer-retry-rollback-${activeJob.id}`}
                              disabled={busyAction}
                              onClick={() =>
                                void handleRetry(activeJob.id, "rollback_fresh")
                              }
                              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium disabled:opacity-50"
                            >
                              <StudioIcon name="retry" size="xs" />
                              <span>回滚重跑</span>
                            </button>
                          </>
                        )}
                      <StudioHelpTip
                        testId="drawer-recovery-help"
                        title={UI_HELP_COPY.recoveryActions.title}
                        content={UI_HELP_COPY.recoveryActions.body}
                      />
                    </div>
                  )}
                  {activeJob &&
                    (activeJob.status === "running" ||
                      activeJob.status === "starting" ||
                      activeJob.status === "needs_input") && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleStop(activeJob.id)}
                        className="gs-btn-danger inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium disabled:opacity-50 transition"
                      >
                        <StudioIcon name="stop" size="xs" />
                        <span>停止任务</span>
                      </button>
                    )}
                  {canManualHandoffFocused && activeTaskId && (
                    <button
                      type="button"
                      data-testid="drawer-manual-handoff-toggle"
                      disabled={busyAction || handoffSubmitting}
                      onClick={() =>
                        openManualHandoff(
                          activeTaskId,
                          focusedTicket?.providerId ?? focusedAgentId,
                        )
                      }
                      className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium disabled:opacity-50"
                    >
                      <StudioIcon name="git-branch" size="xs" />
                      <span>切换 CLI</span>
                    </button>
                  )}
                  {projectId && activeJob?.previewUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        openProjectView(projectId, "preview", {
                          navigationMode: "drill",
                        });
                        closeDrawerOnMobile();
                      }}
                      className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium"
                    >
                      <StudioIcon name="gamepad" size="xs" />
                      <span>试玩预览</span>
                    </button>
                  )}
                </div>
              )}
              {activeTaskId &&
                handoffTargetId === activeTaskId &&
                renderManualHandoffForm(activeTaskId)}
            </div>
          )}

          {isGlobalQueueMode ? (
            <div
              ref={globalQueueScrollRef}
              data-testid="drawer-global-queue-panel"
              className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather p-4 space-y-3"
            >
              {globalQueueError && (
                <div className="gs-callout gs-callout-danger rounded-xl px-3 py-2 text-xs">
                  {globalQueueError}
                </div>
              )}
              {loadingGlobalQueue && !globalQueueBoard ? (
                <div className="gs-card rounded-xl border p-4 text-xs gs-text-muted text-center">
                  正在加载全工作室执行队列…
                </div>
              ) : (globalQueueBoard?.tasks ?? []).length === 0 &&
                (globalQueueBoard?.recentReports ?? []).length === 0 ? (
                <div className="gs-card rounded-xl border p-5 text-center space-y-1.5">
                  <div className="text-xs font-medium text-[var(--gs-text)]">
                    全工作室当前暂无运行或待处理工单
                  </div>
                  <p className="text-[11px] gs-text-muted">
                    可在「通用调度」或单项目发起需求。
                  </p>
                </div>
              ) : (
                <>
                  {(globalQueueBoard?.tasks ?? []).length > 0 && (
                    <div className="space-y-2">
                      <div className="gs-section-label px-0.5">
                        跨项目工单 ({globalQueueBoard!.tasks.length})
                      </div>
                      {globalQueueBoard!.tasks.map((task) => {
                        const tone = getWorkerStatusTone(task.status);
                        return (
                          <div
                            key={`${task.projectId}:${task.id}`}
                            role="button"
                            tabIndex={0}
                            data-testid={`drawer-global-task-${task.id}`}
                            title="点击查看任务状态与报告"
                            onClick={() =>
                              openExecutionDrawer(
                                "report",
                                task.id,
                                null,
                                task.projectId,
                                "project",
                              )
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                openExecutionDrawer(
                                  "report",
                                  task.id,
                                  null,
                                  task.projectId,
                                  "project",
                                );
                              }
                            }}
                            className="gs-list-item w-full min-w-0 cursor-pointer overflow-hidden rounded-xl border border-[var(--gs-border)] p-3 text-left space-y-1.5 hover:border-[var(--gs-border-strong)] transition"
                          >
                            <div className="flex items-center justify-between gap-2 min-w-0">
                              <span
                                title={task.projectName}
                                className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px] font-medium truncate max-w-[140px]"
                              >
                                {task.projectName}
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span
                                  className={`${getStatusBadgeClass(tone)} shrink-0 px-1.5 py-0 text-[10px]`}
                                >
                                  {getWorkerStatusLabel(task.status)}
                                </span>
                                <button
                                  type="button"
                                  data-testid={`drawer-global-task-chat-${task.id}`}
                                  aria-label={`查看 ${task.title} 对话详情`}
                                  title="查看对话详情（进入子 Worker 实时会话）"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openWorkerLiveSession(task.id, {
                                      projectId: task.projectId,
                                    });
                                  }}
                                  className="gs-btn-ghost inline-flex h-5 w-5 items-center justify-center rounded-md border gs-text-muted transition hover:text-[var(--gs-text)]"
                                >
                                  <StudioIcon name="message" size="xs" />
                                </button>
                              </div>
                            </div>
                            <div className="text-xs font-semibold text-[var(--gs-text)] line-clamp-2 break-words [overflow-wrap:anywhere]">
                              {task.title}
                            </div>
                            {(task.reportSummary ||
                              task.blockedReason ||
                              task.liveToolTitle ||
                              task.resultSummary) && (
                              <div className="text-[11px] gs-text-muted line-clamp-2 break-words [overflow-wrap:anywhere]">
                                {task.reportSummary ||
                                  task.blockedReason ||
                                  task.liveToolTitle ||
                                  task.resultSummary}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {(globalQueueBoard?.recentReports ?? []).length > 0 && (
                    <div className="space-y-2 pt-1">
                      <div className="gs-section-label px-0.5">
                        最新任务报告 ({globalQueueBoard!.recentReports.length})
                      </div>
                      {globalQueueBoard!.recentReports.slice(0, 6).map((r) => (
                        <button
                          key={`${r.projectId}:${r.taskId}`}
                          type="button"
                          onClick={() =>
                            openExecutionDrawer(
                              "report",
                              r.taskId,
                              null,
                              r.projectId,
                              "project",
                            )
                          }
                          className="gs-list-item w-full min-w-0 overflow-hidden rounded-xl border border-[var(--gs-border)] p-3 text-left space-y-1 hover:border-[var(--gs-border-strong)] transition"
                        >
                          <div className="flex items-center justify-between gap-2 min-w-0">
                            <span
                              title={r.projectName}
                              className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px] font-medium truncate max-w-[140px]"
                            >
                              {r.projectName}
                            </span>
                            <span className="text-[10px] gs-text-muted font-medium tabular-nums shrink-0">
                              完整度 {r.completenessScore}/{r.completenessTotal}
                            </span>
                          </div>
                          <div className="text-xs font-medium text-[var(--gs-text)] truncate">
                            {r.title}
                          </div>
                          <div className="text-[11px] gs-text-muted line-clamp-2 break-words [overflow-wrap:anywhere]">
                            {r.executiveSummary}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          ) : activeProject ? (
            <>
              {/* 3 栏精致分段导航（报告 / 协作 / 执行） */}
          <div className="shrink-0 border-b border-[var(--gs-hairline)] px-3.5 py-2">
            <div className="gs-segmented gs-segmented-sliding relative grid grid-cols-3 rounded-xl p-1 text-[11.5px]">
              <span
                aria-hidden="true"
                data-testid="drawer-segmented-thumb"
                className="gs-segmented-thumb"
                style={{
                  width: "calc((100% - 8px) / 3)",
                  transform: `translateX(${drawerTabIndex * 100}%)`,
                }}
              />
              <button
                type="button"
                data-testid="drawer-tab-report"
                onClick={() => {
                  void triggerHapticFeedback("selection");
                  openExecutionDrawer("report");
                }}
                className={`relative z-10 inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 font-medium transition ${
                  executionDrawerTab === "report"
                    ? "text-[var(--gs-text)] font-semibold"
                    : "gs-text-muted hover:text-[var(--gs-text)]"
                }`}
              >
                <StudioIcon
                  name="file-text"
                  size="sm"
                  weight={executionDrawerTab === "report" ? "duotone" : "regular"}
                />
                <span className="truncate">报告</span>
              </button>
              <button
                type="button"
                data-testid="drawer-tab-trace"
                onClick={() => {
                  void triggerHapticFeedback("selection");
                  openExecutionDrawer("trace");
                }}
                className={`relative z-10 inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 font-medium transition ${
                  executionDrawerTab === "trace"
                    ? "text-[var(--gs-text)] font-semibold"
                    : "gs-text-muted hover:text-[var(--gs-text)]"
                }`}
              >
                <StudioIcon
                  name="network"
                  size="sm"
                  weight={executionDrawerTab === "trace" ? "duotone" : "regular"}
                />
                <span className="truncate">协作</span>
              </button>
              <button
                type="button"
                data-testid="drawer-tab-workers"
                onClick={() => {
                  void triggerHapticFeedback("selection");
                  openExecutionDrawer("workers");
                }}
                className={`relative z-10 inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 font-medium transition ${
                  executionDrawerTab === "workers"
                    ? "text-[var(--gs-text)] font-semibold"
                    : "gs-text-muted hover:text-[var(--gs-text)]"
                }`}
              >
                <StudioIcon
                  name="cpu"
                  size="sm"
                  weight={executionDrawerTab === "workers" ? "duotone" : "regular"}
                />
                <span className="truncate">
                  执行
                  {!isTaskFocused && currentTaskJobs.length > 0
                    ? ` (${currentTaskJobs.length})`
                    : ""}
                </span>
              </button>
            </div>
          </div>

          {actionError && (
            <div className="gs-callout gs-callout-danger mx-4 mt-3 rounded-xl px-3 py-2 text-xs">
              {actionError}
            </div>
          )}

          {/* 主体滚动区（单 Worker 实时对话及文件 Diff 模式下全高停靠，确保工具栏/输入框固定而内容区独立滚动） */}
          <div
            ref={mainDrawerScrollRef}
            className={`flex-1 min-h-0 min-w-0 p-4 ${
              (executionDrawerTab === "workers" &&
                isTaskFocused &&
                Boolean(activeTaskId) &&
                effectiveWorkerSessions.length <= 1) ||
              isDiffViewActive
                ? "flex flex-col overflow-hidden"
                : "overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather"
            }`}
          >
            <div
              key={`${inspectorScope}:${executionDrawerTab}:${isDiffViewActive ? "diff" : "body"}`}
              className={`gs-view-enter min-w-0 ${
                (executionDrawerTab === "workers" &&
                  isTaskFocused &&
                  Boolean(activeTaskId) &&
                  effectiveWorkerSessions.length <= 1) ||
                isDiffViewActive
                  ? "flex flex-1 min-h-0 flex-col gap-3"
                  : "gs-stack-section"
              }`}
            >
              {/* ============ 1. 报告视图 ============ */}
              {executionDrawerTab === "report" && (
                <>
                  {isDiffViewActive && projectId && activeTaskId && selectedExecutionDiffFilePath ? (
                    <TaskReportFileDiffPanel
                      projectId={projectId}
                      taskId={activeTaskId}
                      filePath={selectedExecutionDiffFilePath}
                      files={reconciledDiffFiles}
                      refreshNonce={diffRefreshNonce}
                      onSelectFile={(file) =>
                        openReportFileDiff(activeTaskId, file.path, projectId)
                      }
                      onBackToReport={clearReportFileDiff}
                    />
                  ) : isTaskFocused && activeTaskId ? (
                    <InspectorTaskReportBody
                      projectId={projectId}
                      taskId={activeTaskId}
                      job={activeJob}
                      structuredReport={structuredReport}
                      loadingStructuredReport={loadingStructuredReport}
                      liveActivity={effectiveLiveActivity}
                      diffFiles={reconciledDiffFiles}
                      diffTotals={
                        diffFilesManifest?.taskId === activeTaskId
                          ? diffFilesManifest.totals
                          : null
                      }
                      diffUnavailableReason={
                        diffFilesManifest?.taskId === activeTaskId
                          ? diffFilesManifest.unavailableReason
                          : null
                      }
                      loadingDiffFiles={loadingDiffFiles}
                      activeDiffFilePath={selectedExecutionDiffFilePath}
                      onOpenFileDiff={(file) =>
                        openReportFileDiff(activeTaskId, file.path, projectId)
                      }
                      onOpenLiveSession={() =>
                        openWorkerLiveSession(activeTaskId, {
                          projectId: projectId ?? undefined,
                        })
                      }
                      onOpenFullTaskReport={openTaskReport}
                      onOpenKnowledgeDoc={(docPath) =>
                        openKnowledgeDoc(docPath, projectId ?? undefined)
                      }
                      onOpenCoordinatorChat={() => {
                        if (!projectId) return;
                        openProjectView(projectId, "chat", {
                          navigationMode: "drill",
                        });
                        closeDrawerOnMobile();
                      }}
                      onOpenWorkerSession={(tid) =>
                        openWorkerLiveSession(tid, {
                          projectId: projectId ?? undefined,
                        })
                      }
                      onQuoteToChat={handleDrawerQuoteToChat}
                    />
                  ) : (
                    <>
                      {activeCapabilityRun ? (
                        <div
                          data-testid="inspector-capability-preview"
                          className="space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-[11px]">
                            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--gs-text-strong)]">
                              <StudioIcon name="terminal" size="xs" tone="muted" />
                              <span>能力工具运行结果</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => setActiveCapabilityRun(null)}
                              className="gs-btn-ghost rounded-md border px-2 py-0.5 text-[10.5px] font-medium"
                            >
                              返回任务报告
                            </button>
                          </div>
                          <CapabilityResultViewer
                            result={activeCapabilityRun}
                            compact
                          />
                        </div>
                      ) : inspectedExplorePlan ? (
                        <ExplorePlanPanel
                          plan={inspectedExplorePlan}
                          projectId={projectId ?? undefined}
                          layout="drawer"
                          busy={explorePlanBusy}
                          refreshTrigger={version}
                          expandedTickets={inspectedExpandedTickets}
                          hasTaskReports={currentTaskJobs.length > 0}
                          onViewTaskReports={() => {
                            setSelectedExecutionPlanId?.(null);
                            setPreferTaskReportOverPlan(true);
                          }}
                          onOpenFullPage={
                            projectId
                              ? () =>
                                  openCreativeReport?.(
                                    inspectedExplorePlan.id,
                                    projectId,
                                    { mode: "fullpage", navigationMode: "drill" },
                                  )
                              : undefined
                          }
                          onOpenTicket={(tid) => {
                            setSelectedExecutionPlanId?.(null);
                            openExecutionDrawer("report", tid, null, projectId);
                          }}
                          onAnnotationsChanged={() => {
                            if (projectId) bumpProjectDispatchVersion(projectId);
                          }}
                          onQuoteToChat={handleDrawerQuoteToChat}
                          onToggleTask={async (taskKey, nextSelected) => {
                            if (!projectId || typeof api.updateExplorePlan !== "function") {
                              return;
                            }
                            setExplorePlanBusy(true);
                            try {
                              const nextTasks = inspectedExplorePlan.tasks.map((t) =>
                                t.key === taskKey ? { ...t, selected: nextSelected } : t,
                              );
                              const res = await api.updateExplorePlan(
                                projectId,
                                inspectedExplorePlan.id,
                                { tasks: nextTasks },
                              );
                              setActiveExplorePlan(
                                isExplorePlanConverted(res.plan) ? null : res.plan,
                              );
                              setHarnessPlans((prev) =>
                                prev.map((p) => (p.id === res.plan.id ? res.plan : p)),
                              );
                            } finally {
                              setExplorePlanBusy(false);
                            }
                          }}
                          onUpdateQuestions={async (nextQuestions) => {
                            if (!projectId || typeof api.updateExplorePlan !== "function") {
                              return;
                            }
                            const res = await api.updateExplorePlan(
                              projectId,
                              inspectedExplorePlan.id,
                              { openQuestions: nextQuestions },
                            );
                            setActiveExplorePlan(
                              isExplorePlanConverted(res.plan) ? null : res.plan,
                            );
                            setHarnessPlans((prev) =>
                              prev.map((p) => (p.id === res.plan.id ? res.plan : p)),
                            );
                          }}
                          onRevise={async (input) => {
                            if (!projectId || typeof api.reviseExplorePlan !== "function") {
                              return;
                            }
                            setExplorePlanBusy(true);
                            try {
                              const res = await api.reviseExplorePlan(
                                projectId,
                                inspectedExplorePlan.id,
                                input,
                              );
                              setActiveExplorePlan(res.plan);
                              setHarnessPlans((prev) =>
                                prev.map((p) => (p.id === res.plan.id ? res.plan : p)),
                              );
                              bumpProjectDispatchVersion(projectId);
                            } finally {
                              setExplorePlanBusy(false);
                            }
                          }}
                          onExpand={async () => {
                            if (!projectId || typeof api.expandExplorePlan !== "function") {
                              return;
                            }
                            setExplorePlanBusy(true);
                            try {
                              const res = await api.expandExplorePlan(
                                projectId,
                                inspectedExplorePlan.id,
                              );
                              setActiveExplorePlan(null);
                              setSelectedExecutionPlanId?.(null);
                              setHarnessPlans((prev) =>
                                prev.map((p) => (p.id === res.plan.id ? res.plan : p)),
                              );
                              bumpProjectDispatchVersion(projectId);
                              openExecutionDrawer("workers", null, null);
                            } finally {
                              setExplorePlanBusy(false);
                            }
                          }}
                          onSave={async () => {
                            if (!projectId || typeof api.saveExplorePlan !== "function") {
                              return;
                            }
                            setExplorePlanBusy(true);
                            try {
                              const res = await api.saveExplorePlan(
                                projectId,
                                inspectedExplorePlan.id,
                              );
                              setActiveExplorePlan(
                                isExplorePlanConverted(res.plan) ? null : res.plan,
                              );
                              setHarnessPlans((prev) =>
                                prev.map((p) => (p.id === res.plan.id ? res.plan : p)),
                              );
                              bumpProjectDispatchVersion(projectId);
                            } finally {
                              setExplorePlanBusy(false);
                            }
                          }}
                          onSkip={async () => {
                            if (
                              !projectId ||
                              typeof api.skipExplorePlanToDispatch !== "function"
                            ) {
                              return;
                            }
                            setExplorePlanBusy(true);
                            try {
                              await api.skipExplorePlanToDispatch(
                                projectId,
                                inspectedExplorePlan.id,
                              );
                              setActiveExplorePlan(null);
                              setSelectedExecutionPlanId?.(null);
                              bumpProjectDispatchVersion(projectId);
                            } finally {
                              setExplorePlanBusy(false);
                            }
                          }}
                        />
                      ) : currentTaskJobs.length === 0 ? (
                        <div className="gs-empty-state space-y-2.5">
                          <span className="gs-empty-medallion mx-auto">
                            <StudioIcon name="file-text" size="md" />
                          </span>
                          <div className="space-y-1">
                            <div className="text-[13px] font-semibold text-[var(--gs-text)]">
                              暂无执行报告
                            </div>
                            <p className="text-[11.5px] gs-text-muted leading-relaxed">
                              派发任务后，执行结论与门禁校验将显示在此。
                            </p>
                          </div>
                        </div>
                      ) : (
                        <div className="gs-stack-section">
                          {/* 当前任务多 Worker 切换条（严格按活动优先排列，不展示无关历史） */}
                      {currentTaskJobs.length > 1 && (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="gs-section-label">
                              当前任务 Worker（{currentTaskJobs.length}）
                            </span>
                            {activeJob && (
                              <span className="gs-text-muted tabular-nums font-mono text-[10.5px]">
                                {formatJobClock(activeJob)}
                              </span>
                            )}
                          </div>
                          <div className="gs-inspector-pill-strip">
                            {currentTaskJobs.map((job, idx) => {
                              const selected = activeJob?.id === job.id;
                              const pillUnread =
                                !selected &&
                                Boolean(projectId) &&
                                (isCompletedJobUnread?.(projectId!, job) ?? false);
                              const pillSignal = resolveWorkerJobSignal(job.status, {
                                unreadCompletion: pillUnread,
                              });
                              const isActivePill = isJobCurrentlyActive(job, {
                                ticketById,
                                mergeByTicketId,
                              });
                              return (
                                <button
                                  key={job.id}
                                  type="button"
                                  data-testid={`report-job-pill-${job.id}`}
                                  data-active={selected ? "true" : "false"}
                                  onClick={() => {
                                    if (projectId) {
                                      markCompletedJobSeen?.(projectId, job);
                                    }
                                    setSelectedJobId(job.id);
                                  }}
                                  className="gs-inspector-pill inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium"
                                >
                                  {selected ? (
                                    <span className="h-1.5 w-1.5 rounded-full shrink-0 bg-current" />
                                  ) : (
                                    <StatusSignalIndicator
                                      signal={pillSignal}
                                      showQuietIcon
                                    />
                                  )}
                                  {idx === 0 && (
                                    <span
                                      className={`rounded px-1.5 py-0 text-[9.5px] font-semibold ${
                                        selected
                                          ? "border border-current/30 bg-current/12"
                                          : "bg-[var(--gs-surface-subtle)] text-[var(--gs-text-secondary)]"
                                      }`}
                                    >
                                      {isActivePill ? "当前活动" : "最新"}
                                    </span>
                                  )}
                                  <span className="font-semibold">
                                    {job.roleLabel}
                                  </span>
                                  <span className="max-w-[132px] truncate opacity-85">
                                    {job.taskTitle}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {activeJob && (
                        <>
                          {/* 项目概览下的当前选中任务摘要头卡 */}
                          <div
                            className={`${getEditorialToneClass(activeJob.status)} rounded-2xl p-4 pl-5 space-y-2.5`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`${getStatusBadgeClass(getWorkerStatusTone(activeJob.status))} px-2 py-0.5 text-[10.5px] font-semibold`}
                                >
                                  <StatusSignalIndicator
                                    signal={resolveWorkerJobSignal(activeJob.status)}
                                    showQuietIcon
                                  />
                                  <span>
                                    {getWorkerStatusLabel(activeJob.status)}
                                  </span>
                                </span>
                                <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[10.5px]">
                                  {activeJob.roleLabel}
                                </span>
                              </div>
                              {formatJobDurationLabel(activeJob) && (
                                <span className="text-[11px] font-mono gs-text-muted tabular-nums shrink-0">
                                  {formatJobDurationLabel(activeJob)}
                                </span>
                              )}
                            </div>

                            <h3 className="text-[14.5px] font-semibold leading-snug tracking-[-0.015em] text-[var(--gs-text)]">
                              {activeJob.taskTitle}
                            </h3>

                            <div className="gs-inspector-meta-grid text-[11px]">
                              <div className="gs-inspector-meta-cell">
                                <div className="text-[10px] gs-text-muted">
                                  执行器 / 模型
                                </div>
                                <div className="mt-0.5 truncate font-mono font-medium text-[var(--gs-text)]">
                                  {activeJob.agentId} ·{" "}
                                  {activeJob.effectiveModelLabel ??
                                    activeJob.modelId ??
                                    "默认模型"}
                                </div>
                              </div>
                              <div className="gs-inspector-meta-cell">
                                <div className="text-[10px] gs-text-muted">
                                  档位与消耗
                                </div>
                                <div className="mt-0.5 truncate font-mono text-[var(--gs-text-secondary)] tabular-nums">
                                  {activeJob.modelTier
                                    ? activeJob.modelTier.toUpperCase()
                                    : "默认档"}
                                  {(activeJob.costUsd ?? 0) > 0
                                    ? ` · $${(activeJob.costUsd ?? 0).toFixed(4)}`
                                    : ""}
                                </div>
                              </div>
                            </div>
                          </div>

                          <InspectorTaskReportBody
                            projectId={projectId}
                            taskId={activeJob.id}
                            job={activeJob}
                            structuredReport={structuredReport}
                            loadingStructuredReport={loadingStructuredReport}
                            liveActivity={effectiveLiveActivity}
                            diffFiles={reconciledDiffFiles}
                            diffTotals={
                              diffFilesManifest?.taskId === activeJob.id
                                ? diffFilesManifest.totals
                                : null
                            }
                            diffUnavailableReason={
                              diffFilesManifest?.taskId === activeJob.id
                                ? diffFilesManifest.unavailableReason
                                : null
                            }
                            loadingDiffFiles={loadingDiffFiles}
                            activeDiffFilePath={selectedExecutionDiffFilePath}
                            onOpenFileDiff={(file) =>
                              openReportFileDiff(activeJob.id, file.path, projectId)
                            }
                            onOpenLiveSession={() =>
                              openWorkerLiveSession(activeJob.id, {
                                projectId: projectId ?? undefined,
                              })
                            }
                            onOpenFullTaskReport={openTaskReport}
                            onOpenKnowledgeDoc={openKnowledgeDoc}
                            onOpenCoordinatorChat={() =>
                              projectId && openProjectView(projectId, "chat")
                            }
                            onOpenWorkerSession={(tid) =>
                              openWorkerLiveSession(tid, {
                                projectId: projectId ?? undefined,
                              })
                            }
                            onQuoteToChat={handleDrawerQuoteToChat}
                          />
                        </>
                      )}
                    </div>
                  )}
                    </>
                  )}
                </>
              )}

              {/* ============ 2. 协作视图（单任务聚焦时仅展示当前任务上下文） ============ */}
              {executionDrawerTab === "trace" && (
                <ExecutionTraceNetworkView
                  trace={traceData}
                  loading={loadingTrace}
                  error={traceError}
                  scope={traceScope}
                  selectedBatchId={effectiveTraceCapsuleId}
                  focusedJobId={isTaskFocused ? activeTaskId : null}
                  onSelectBatch={(batchId, nextScope) => {
                    setSelectedTraceCapsuleId(batchId);
                    setTraceScope(nextScope);
                  }}
                  onRefresh={() => void loadTrace()}
                  onOpenJobReport={(jobId) => {
                    const matched = sortedJobs.find((j) => j.id === jobId);
                    openExecutionDrawer(
                      "report",
                      jobId,
                      matched?.dispatchMessageId ?? null,
                    );
                  }}
                  onOpenJobLogs={(jobId) => {
                    const matched = sortedJobs.find((j) => j.id === jobId);
                    openExecutionDrawer(
                      "workers",
                      jobId,
                      matched?.dispatchMessageId ?? null,
                    );
                  }}
                />
              )}

              {/* ============ 3. 执行视图 ============ */}
              {executionDrawerTab === "workers" && isTaskFocused && activeTaskId && (
                <div
                  data-testid="drawer-focused-worker-view"
                  className={
                    effectiveWorkerSessions.length > 1
                      ? "space-y-2.5"
                      : "flex flex-1 min-h-0 flex-col gap-2"
                  }
                >
                  {/* 精简任务 Worker 列表头卡 */}
                  <section
                    data-testid="task-worker-roster"
                    className="gs-card shrink-0 rounded-xl border px-3 py-2 space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--gs-text)]">
                        <StudioIcon name="cpu" size="xs" tone="secondary" />
                        <span>
                          本任务 Worker ({Math.max(1, effectiveWorkerSessions.length)})
                        </span>
                        <span className="hidden sm:inline font-mono text-[10px] font-normal gs-text-muted truncate max-w-[140px]">
                          {focusedAgentId ?? "acp"} · {focusedModelLabel}
                        </span>
                      </span>
                      <div className="flex items-center gap-1.5">
                        {effectiveWorkerSessions.length <= 1 && (
                          <button
                            type="button"
                            data-testid={`drawer-worker-detail-toggle-${activeTaskId}`}
                            aria-expanded={focusedWorkerDetailExpanded}
                            onClick={() =>
                              setFocusedWorkerDetailExpanded((prev) => !prev)
                            }
                            className="gs-btn-ghost inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-medium"
                          >
                            <StudioIcon
                              name={
                                focusedWorkerDetailExpanded
                                  ? "chevron-down"
                                  : "chevron-right"
                              }
                              size="xs"
                            />
                            <span>
                              {focusedWorkerDetailExpanded
                                ? "收起 Worker 详情"
                                : "查看 Worker 详情"}
                            </span>
                          </button>
                        )}
                        <button
                          type="button"
                          data-testid="drawer-back-to-worker-list"
                          onClick={() =>
                            openExecutionDrawer(
                              "workers",
                              null,
                              activeJob?.dispatchMessageId ?? null,
                            )
                          }
                          className="gs-btn-ghost inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-medium"
                        >
                          <span>全部 Worker</span>
                        </button>
                      </div>
                    </div>

                    {activeJob?.status === "failed" && activeJob.lastError && (
                      <div
                        data-testid={`job-error-summary-${activeJob.id}`}
                        className="gs-callout gs-callout-danger rounded-lg px-2.5 py-1.5 text-[11px] leading-relaxed"
                      >
                        {activeJob.lastError}
                      </div>
                    )}
                  </section>

                  {effectiveWorkerSessions.length > 1 ? (
                    <div className="space-y-2">
                      {effectiveWorkerSessions.map((ws, idx) => {
                        const isSessionExpanded =
                          expandedFocusedSessionId === ws.assignmentId;
                        const sessionLabel =
                          ws.role === "integrator"
                            ? `合并集成 Worker #${ws.attemptNo}`
                            : `${ws.roleLabel} Worker #${ws.attemptNo}`;
                        const sessionStatusValue = ws.isActive
                          ? "running"
                          : ws.status;
                        const sessionSignal =
                          resolveWorkerJobSignal(sessionStatusValue);
                        const sessionTone =
                          getWorkerStatusTone(sessionStatusValue);
                        const sessionHeadline = ws.isActive
                          ? formatLiveActivityHeadline(
                              ws.liveActivity ?? effectiveLiveActivity,
                            )
                          : null;

                        return (
                          <div
                            key={ws.assignmentId}
                            data-testid={`drawer-session-card-${ws.assignmentId}`}
                            data-worker-active={ws.isActive ? "true" : "false"}
                            data-worker-expanded={
                              isSessionExpanded ? "true" : "false"
                            }
                            className={`gs-card min-w-0 overflow-hidden rounded-xl border p-3 transition space-y-2 ${
                              isSessionExpanded
                                ? "border-[var(--gs-accent)] bg-[var(--gs-surface-elevated)]"
                                : "hover:border-[var(--gs-border-strong)]"
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2 min-w-0">
                              <div className="flex flex-1 items-center gap-1.5 min-w-0 overflow-hidden">
                                <StatusSignalIndicator
                                  signal={sessionSignal}
                                  showQuietIcon
                                />
                                {(idx === 0 || ws.isActive) && (
                                  <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[9.5px] shrink-0">
                                    {ws.isActive ? "当前活动" : "最新"}
                                  </span>
                                )}
                                <span
                                  title={sessionLabel}
                                  className="min-w-0 flex-1 truncate text-xs font-semibold tracking-[-0.01em] text-[var(--gs-text)]"
                                >
                                  {sessionLabel}
                                </span>
                              </div>
                              <span
                                className={`${getStatusBadgeClass(sessionTone)} px-1.5 py-0.5 text-[10px] shrink-0`}
                              >
                                {getWorkerStatusLabel(sessionStatusValue)}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] gs-text-muted font-mono min-w-0">
                              <span className="min-w-0 flex-1 truncate">
                                {ws.providerId} · {ws.effectiveModelLabel}
                              </span>
                              {ws.branchName && (
                                <span className="truncate max-w-[160px]">
                                  {ws.branchName}
                                </span>
                              )}
                            </div>

                            {ws.lastError && (
                              <div
                                title={ws.lastError}
                                className="truncate text-[11px] gs-status-text-danger"
                              >
                                {ws.lastError}
                              </div>
                            )}

                            <div className="border-t border-[var(--gs-hairline)] pt-1.5">
                              <button
                                type="button"
                                data-testid={`task-worker-session-${ws.assignmentId}`}
                                aria-expanded={isSessionExpanded}
                                aria-controls={`drawer-session-detail-${ws.assignmentId}`}
                                onClick={() =>
                                  setFocusedSessionExpandedId((prev) => {
                                    const current =
                                      prev === undefined
                                        ? effectiveWorkerSessions[0]
                                            ?.assignmentId ?? null
                                        : prev;
                                    return current === ws.assignmentId
                                      ? null
                                      : ws.assignmentId;
                                  })
                                }
                                className="gs-btn-ghost flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)] transition"
                              >
                                <span className="inline-flex items-center gap-1.5 shrink-0">
                                  <StudioIcon
                                    name={
                                      isSessionExpanded
                                        ? "chevron-down"
                                        : "chevron-right"
                                    }
                                    size="xs"
                                  />
                                  <span>
                                    {isSessionExpanded
                                      ? "收起 Worker 详情"
                                      : "查看 Worker 详情"}
                                  </span>
                                </span>
                                {!isSessionExpanded && sessionHeadline && (
                                  <span className="min-w-0 truncate text-[10px] gs-text-muted">
                                    {sessionHeadline}
                                  </span>
                                )}
                              </button>
                            </div>

                            {isSessionExpanded && (
                              <div
                                id={`drawer-session-detail-${ws.assignmentId}`}
                                data-testid={`drawer-session-detail-${ws.assignmentId}`}
                                className="pt-1"
                              >
                                <WorkerLiveChatPanel
                                  projectId={projectId}
                                  compact
                                  embedded
                                  variant="drawer"
                                  hideHeaderContext
                                  taskTitle={focusedTitle}
                                  roleLabel={ws.roleLabel}
                                  jobStatus={sessionStatusValue}
                                  entries={streamEntries}
                                  rawLogs={logs}
                                  loading={loadingLogs}
                                  liveActivity={
                                    ws.liveActivity ?? effectiveLiveActivity
                                  }
                                  canSendMessage={
                                    ws.canSendMessage && effectiveCanSendMessage
                                  }
                                  cannotSendReason={cannotSendWorkerReason}
                                  showComposer={
                                    ws.canSendMessage || showWorkerComposer
                                  }
                                  draftText={steerText}
                                  onDraftChange={setSteerText}
                                  pendingQuotes={steerQuotes}
                                  onPendingQuotesChange={setSteerQuotes}
                                  sending={busyAction}
                                  onSend={() => void handleSteer()}
                                  onSendWithQuotes={(p) => handleSteer(undefined, p)}
                                  sendShortcut={sendShortcut}
                                  skills={skills}
                                  projectEngine={activeProject?.engineType ?? null}
                                  onRunCapabilityResult={(result) => {
                                    setActiveCapabilityRun(result);
                                    openExecutionDrawer("report", activeTaskId, null);
                                  }}
                                  modelSwitcher={
                                    activeTaskId
                                      ? {
                                          providerId: ws.providerId || "acp",
                                          modelId: ws.modelId ?? "",
                                          modelLabel:
                                            ws.effectiveModelLabel ||
                                            ws.modelId ||
                                            "默认模型",
                                          modelEffort: ws.modelEffort ?? null,
                                          providers: handoffProviderOptions,
                                          canSwitch:
                                            !["merged", "ready_to_merge", "merging"].includes(
                                              ws.ticketStatus || sessionStatusValue,
                                            ),
                                          disabledReason:
                                            "当前工单处于合入中或已合入阶段，暂不支持切换模型或 CLI",
                                          switching: handoffSubmitting,
                                          isLiveSession:
                                            ws.status === "running" ||
                                            sessionStatusValue === "running",
                                          onOpenMenu: ensureHandoffProvidersLoaded,
                                          onSwitch: (target) =>
                                            handleQuickSwitchWorkerModel(
                                              activeTaskId,
                                              target,
                                            ),
                                        }
                                      : null
                                  }
                                  onOpenInCanvas={() =>
                                    openWorkerLiveSession(activeTaskId, {
                                      projectId: projectId ?? undefined,
                                    })
                                  }
                                  fallbackEmptySummary={
                                    activeJob?.resultSummary ??
                                    structuredReport?.executiveSummary ??
                                    null
                                  }
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    focusedWorkerDetailExpanded && (
                      <WorkerLiveChatPanel
                        projectId={projectId}
                        variant="drawer"
                        hideHeaderContext
                        taskTitle={focusedTitle}
                        roleLabel={focusedRoleLabel}
                        jobStatus={focusedStatus}
                        entries={streamEntries}
                        rawLogs={logs}
                        loading={loadingLogs}
                        liveActivity={effectiveLiveActivity}
                        canSendMessage={effectiveCanSendMessage}
                        cannotSendReason={cannotSendWorkerReason}
                        showComposer={showWorkerComposer}
                        draftText={steerText}
                        onDraftChange={setSteerText}
                        pendingQuotes={steerQuotes}
                        onPendingQuotesChange={setSteerQuotes}
                        sending={busyAction}
                        onSend={() => void handleSteer()}
                        onSendWithQuotes={(p) => handleSteer(undefined, p)}
                        sendShortcut={sendShortcut}
                        skills={skills}
                        projectEngine={activeProject?.engineType ?? null}
                        onRunCapabilityResult={(result) => {
                          setActiveCapabilityRun(result);
                          openExecutionDrawer("report", activeTaskId, null);
                        }}
                        modelSwitcher={
                          activeTaskId && activeJob
                            ? {
                                providerId: activeJob.agentId || "acp",
                                modelId: activeJob.modelId ?? "",
                                modelLabel:
                                  activeJob.effectiveModelLabel ??
                                  activeJob.modelId ??
                                  "默认模型",
                                modelEffort: activeJob.modelEffort ?? null,
                                providers: handoffProviderOptions,
                                canSwitch:
                                  !["merged", "ready_to_merge", "merging"].includes(
                                    activeJob.ticketStatus ?? focusedStatus,
                                  ),
                                disabledReason:
                                  "当前工单处于合入中或已合入阶段，暂不支持切换模型或 CLI",
                                switching: handoffSubmitting,
                                isLiveSession:
                                  focusedStatus === "running" ||
                                  focusedStatus === "starting",
                                onOpenMenu: ensureHandoffProvidersLoaded,
                                onSwitch: (target) =>
                                  handleQuickSwitchWorkerModel(
                                    activeTaskId,
                                    target,
                                  ),
                              }
                            : null
                        }
                        onOpenInCanvas={() =>
                          openWorkerLiveSession(activeTaskId, {
                            projectId: projectId ?? undefined,
                          })
                        }
                        fallbackEmptySummary={
                          activeJob?.resultSummary ??
                          structuredReport?.executiveSummary ??
                          null
                        }
                      />
                    )
                  )}
                </div>
              )}

              {/* ============ 3B. 当前任务执行视图（仅展示当前任务，活动 Worker 置顶，条目内就地展开详情） ============ */}
              {executionDrawerTab === "workers" && !isTaskFocused && (
                <>
                  {/* 精炼的项目进度与记忆运维卡（置顶展示） */}
                  <div
                    data-testid="project-progress-strip"
                    className="gs-card rounded-2xl border p-3 space-y-2.5 text-xs"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold tracking-[-0.01em] tabular-nums text-[var(--gs-text)]">
                          项目进度 {progressPct}% ({doneTaskCount}/{totalTaskCount})
                        </span>
                        {dispatchState?.metrics && (
                          <span className="text-[10.5px] gs-text-muted tabular-nums">
                            ${(dispatchState.metrics.totalCostUsd ?? 0).toFixed(4)} ·
                            压缩{" "}
                            {dispatchState.thread.compactionCount ??
                              dispatchState.metrics.compactionCount}{" "}
                            轮
                          </span>
                        )}
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--gs-surface-subtle)]">
                        <div
                          className="h-full rounded-full bg-[var(--gs-accent)] transition-all duration-500"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          data-testid="compact-history-button"
                          disabled={compactingHistory}
                          onClick={() => void handleCompactHistory()}
                          className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10.5px] font-medium disabled:opacity-50"
                        >
                          <StudioIcon name="retry" size="xs" tone="muted" />
                          <span>{compactingHistory ? "压缩中…" : "压缩记忆"}</span>
                        </button>
                        <StudioHelpTip
                          testId="drawer-compact-help"
                          title={UI_HELP_COPY.compactContext.title}
                          content={UI_HELP_COPY.compactContext.body}
                        />
                        <button
                          type="button"
                          data-testid="trigger-reflect-button"
                          disabled={reflectingEvolution}
                          onClick={() => void handleTriggerReflect()}
                          className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10.5px] font-medium disabled:opacity-50"
                        >
                          <StudioIcon name="sparkles" size="xs" tone="muted" />
                          <span>{reflectingEvolution ? "复盘中…" : "复盘进化"}</span>
                        </button>
                        <StudioHelpTip
                          testId="drawer-reflect-help"
                          title={UI_HELP_COPY.reflectEvolution.title}
                          content={UI_HELP_COPY.reflectEvolution.body}
                        />
                      </div>
                      {projectId && (
                        <button
                          type="button"
                          onClick={() => {
                            openProjectView(projectId, "board", {
                              navigationMode: "drill",
                            });
                            closeDrawerOnMobile();
                          }}
                          className="inline-flex items-center gap-1 shrink-0 text-[11px] font-medium text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)] transition"
                        >
                          <StudioIcon name="kanban" size="xs" />
                          <span>看板</span>
                          <StudioIcon name="arrow-up-right" size="xs" tone="muted" />
                        </button>
                      )}
                    </div>
                  </div>

                  {currentTaskJobs.length === 0 ? (
                    <div className="gs-empty-state space-y-2.5">
                      <span className="gs-empty-medallion mx-auto">
                        <StudioIcon name="cpu" size="md" />
                      </span>
                      <div className="space-y-1">
                        <div className="text-[13px] font-semibold text-[var(--gs-text)]">
                          暂无当前任务执行记录
                        </div>
                        <p className="text-[11.5px] gs-text-muted">
                          当前尚未调起后台 Worker，历史记录请见「任务看板」。
                        </p>
                      </div>
                    </div>
                  ) : (
                    (() => {
                      const activeWorkerCount = currentTaskJobs.filter((job) =>
                        isJobCurrentlyActive(job, {
                          ticketById,
                          mergeByTicketId,
                        }),
                      ).length;

                      return (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between text-[11px]">
                            <span
                              data-testid="drawer-current-task-workers-header"
                              className="gs-section-label"
                            >
                              当前任务 Worker
                              {activeWorkerCount > 0
                                ? ` · ${activeWorkerCount} 活跃`
                                : ""}
                              {currentTaskJobs.length > 1
                                ? ` · 共 ${currentTaskJobs.length} 个`
                                : ""}
                            </span>
                          </div>
                          <div className="gs-stack-list">
                            {currentTaskJobs.map((job, idx) => {
                              const isExpanded = expandedWorkerJobId === job.id;
                              const selected =
                                isExpanded || activeJob?.id === job.id;
                              const ticket = ticketById.get(job.id);
                              const recovery = ticket?.recovery ?? null;
                              const mergeItem = mergeByTicketId.get(job.id);
                              const needsMergeAction =
                                mergeItem?.status === "needs_human" ||
                                ticket?.status === "merge_blocked";
                              const isActiveWorker = isJobCurrentlyActive(job, {
                                ticketById,
                                mergeByTicketId,
                              });
                              const tone = getWorkerStatusTone(job.status);
                              const cardUnread =
                                !selected &&
                                Boolean(projectId) &&
                                (isCompletedJobUnread?.(projectId!, job) ?? false);
                              const cardSignal = resolveWorkerJobSignal(job.status, {
                                unreadCompletion: cardUnread,
                                ticketStatus: ticket?.status ?? job.ticketStatus,
                                dependencyProgress:
                                  ticket?.dependencyProgress ??
                                  job.dependencyProgress,
                                dependencyBlocked:
                                  ticket?.dependencyBlocked ??
                                  job.dependencyBlocked,
                              });
                              const cardLiveActivity =
                                (isExpanded ? liveActivityOverride : null) ??
                                ticket?.liveActivity ??
                                job.liveActivity ??
                                null;
                              const collapsedPhaseHint =
                                job.status === "running" ||
                                job.status === "starting"
                                  ? formatLiveActivityHeadline(cardLiveActivity)
                                  : null;
                              const cardCanSendMessage =
                                isExpanded && canSendWorkerMessage !== null
                                  ? canSendWorkerMessage
                                  : [
                                      "queued",
                                      "starting",
                                      "running",
                                      "needs_input",
                                      "waiting_human",
                                      "ready_to_merge",
                                      "merging",
                                      "merge_blocked",
                                    ].includes(job.status ?? ticket?.status ?? "");
                              const cardShowComposer =
                                cardCanSendMessage || Boolean(job.orcaDispatchId);
                              return (
                                <div
                                  key={job.id}
                                  data-testid={`drawer-worker-card-${job.id}`}
                                  data-worker-active={
                                    isActiveWorker ? "true" : "false"
                                  }
                                  data-worker-expanded={
                                    isExpanded ? "true" : "false"
                                  }
                                  onClick={() => handleToggleWorkerDetail(job)}
                                  className={`gs-card gs-card-interactive min-w-0 overflow-hidden cursor-pointer rounded-xl border p-3 transition space-y-2 ${
                                    isExpanded
                                      ? "border-[var(--gs-accent)] bg-[var(--gs-surface-elevated)]"
                                      : selected
                                        ? "border-[var(--gs-border-strong)] bg-[var(--gs-surface-elevated)]"
                                        : "hover:border-[var(--gs-border-strong)]"
                                  }`}
                                >
                                  <div className="flex items-start justify-between gap-2 min-w-0">
                                    <div className="flex flex-1 items-center gap-1.5 min-w-0 overflow-hidden">
                                      <StatusSignalIndicator
                                        signal={cardSignal}
                                        showQuietIcon
                                      />
                                      {(isActiveWorker || idx === 0) && (
                                        <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[9.5px] shrink-0">
                                          {isActiveWorker ? "当前活动" : "最新"}
                                        </span>
                                      )}
                                      <span
                                        title={job.roleLabel}
                                        className="rounded-md bg-[var(--gs-surface-subtle)] border border-[var(--gs-hairline)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--gs-text-secondary)] shrink min-w-0 max-w-[110px] truncate"
                                      >
                                        {job.roleLabel}
                                      </span>
                                      <span
                                        title={job.taskTitle}
                                        className="min-w-0 flex-1 truncate text-xs font-semibold tracking-[-0.01em] text-[var(--gs-text)]"
                                      >
                                        {job.taskTitle}
                                      </span>
                                    </div>
                                    <span
                                      className={`${getStatusBadgeClass(
                                        (ticket?.status ?? job.ticketStatus) ===
                                          "waiting_deps"
                                          ? (ticket?.dependencyBlocked
                                              ?.abnormalUpstreams?.length ??
                                              job.dependencyBlocked
                                                ?.abnormalUpstreams?.length ??
                                              0) > 0
                                            ? "warning"
                                            : "neutral"
                                          : tone,
                                      )} px-1.5 py-0.5 text-[10px] shrink-0`}
                                    >
                                      {(ticket?.status ?? job.ticketStatus) ===
                                      "waiting_deps"
                                        ? cardSignal.label
                                        : getWorkerStatusLabel(job.status)}
                                      {job.attemptNo > 1
                                        ? ` · 自愈#${job.attemptNo}`
                                        : ""}
                                    </span>
                                  </div>

                                  {(ticket?.branchName ||
                                    mergeItem ||
                                    Boolean(recovery) ||
                                    (ticket?.liveActivity &&
                                      (job.status === "running" ||
                                        job.status === "starting"))) && (
                                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                                      {recovery && (
                                        <span
                                          data-testid={`job-recovery-badge-${job.id}`}
                                          title={recovery.reason}
                                          className="gs-badge gs-badge-warning px-1.5 py-0.5 truncate max-w-[260px]"
                                        >
                                          {recovery.state === "waiting_network"
                                            ? `等待网络恢复 · 第 ${recovery.attempt} 次`
                                            : `自动自愈中 · #${recovery.attempt}`}
                                        </span>
                                      )}
                                      {ticket?.liveActivity &&
                                        (job.status === "running" ||
                                          job.status === "starting") && (
                                          <span
                                            data-testid={`job-live-phase-${job.id}`}
                                            className="gs-badge gs-badge-success px-1.5 py-0.5 truncate max-w-[260px]"
                                          >
                                            {formatLivePhaseLabel(
                                              ticket.liveActivity,
                                            )}
                                            {ticket.liveActivity.toolCallCount > 0
                                              ? ` · ${ticket.liveActivity.toolCallCount} 次工具`
                                              : ""}
                                          </span>
                                        )}
                                      {ticket?.branchName && (
                                        <span
                                          data-testid={`job-branch-${job.id}`}
                                          title={ticket.worktreePath ?? undefined}
                                          className="gs-badge gs-badge-neutral px-1.5 py-0.5 truncate max-w-[210px]"
                                        >
                                          {ticket.branchName}
                                        </span>
                                      )}
                                      {mergeItem && (
                                        <span
                                          data-testid={`job-merge-badge-${job.id}`}
                                          className={`gs-badge px-1.5 py-0.5 ${
                                            mergeItem.status === "needs_human"
                                              ? "gs-badge-warning"
                                              : "gs-badge-neutral"
                                          }`}
                                        >
                                          {mergeItem.tier} ·{" "}
                                          {getMergeStatusLabel(mergeItem.status)}
                                          {mergeItem.conflictingFiles.length > 0
                                            ? ` (${mergeItem.conflictingFiles.length} 冲突)`
                                            : ""}
                                        </span>
                                      )}
                                    </div>
                                  )}

                                  {(recovery?.reason ||
                                    (job.status === "failed" && job.lastError)) && (
                                    <div
                                      data-testid={`job-error-summary-${job.id}`}
                                      title={
                                        recovery?.reason ??
                                        job.lastError ??
                                        undefined
                                      }
                                      className={`truncate text-[11px] ${
                                        recovery
                                          ? "gs-status-text-warning"
                                          : "gs-status-text-danger"
                                      }`}
                                    >
                                      {recovery?.reason ?? job.lastError}
                                    </div>
                                  )}

                                  {needsMergeAction && (
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <button
                                        type="button"
                                        data-testid={`drawer-merge-approve-${job.id}`}
                                        disabled={busyAction}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void handleMergeDecision(
                                            job.id,
                                            "approve",
                                          );
                                        }}
                                        className="gs-btn-success inline-flex items-center rounded-lg px-2 py-0.5 text-[10px] font-medium disabled:opacity-50 transition"
                                      >
                                        确认合入主干
                                      </button>
                                      <button
                                        type="button"
                                        data-testid={`drawer-merge-discard-${job.id}`}
                                        disabled={busyAction}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void handleMergeDecision(
                                            job.id,
                                            "discard",
                                          );
                                        }}
                                        className="gs-btn-danger inline-flex items-center rounded-lg px-2 py-0.5 text-[10px] font-medium disabled:opacity-50 transition"
                                      >
                                        废弃分支
                                      </button>
                                    </div>
                                  )}

                                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 text-[10.5px] gs-text-muted pt-0.5 min-w-0">
                                    <span
                                      title={`${job.agentId} · ${job.effectiveModelLabel ?? job.modelId ?? "默认模型"}`}
                                      className="basis-full sm:basis-auto min-w-0 sm:flex-1 truncate font-mono"
                                    >
                                      {job.agentId} ·{" "}
                                      {job.effectiveModelLabel ??
                                        job.modelId ??
                                        "默认模型"}
                                      {job.modelTier
                                        ? ` (${job.modelTier.toUpperCase()})`
                                        : ""}
                                      {formatJobDurationLabel(job)
                                        ? ` · ${formatJobDurationLabel(job)}`
                                        : ""}
                                    </span>
                                    <div className="flex flex-wrap items-center gap-1 shrink-0 max-w-full">
                                      <button
                                        type="button"
                                        data-testid={`drawer-open-worker-chat-${job.id}`}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          openExecutionDrawer(
                                            "workers",
                                            job.id,
                                            job.dispatchMessageId ?? null,
                                          );
                                        }}
                                        className="gs-btn-ghost inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[10px] font-medium text-[var(--gs-text)]"
                                      >
                                        <StudioIcon name="message" size="xs" />
                                        <span>对话</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          openExecutionDrawer(
                                            "report",
                                            job.id,
                                            job.dispatchMessageId ?? null,
                                          );
                                        }}
                                        className="gs-btn-ghost rounded-md border px-1.5 py-0.5 text-[10px] font-medium"
                                      >
                                        报告
                                      </button>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          openExecutionDrawer(
                                            "trace",
                                            job.id,
                                            job.dispatchMessageId ?? null,
                                          );
                                        }}
                                        className="gs-btn-ghost rounded-md border px-1.5 py-0.5 text-[10px] font-medium"
                                      >
                                        协作
                                      </button>
                                      {(Boolean(recovery) ||
                                        job.status === "failed" ||
                                        job.status === "stopped") && (
                                        <button
                                          type="button"
                                          data-testid={`drawer-retry-now-${job.id}`}
                                          disabled={busyAction}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            void handleImmediateRetry(job.id);
                                          }}
                                          className="gs-btn-warning inline-flex items-center rounded-lg px-2 py-0.5 text-[10px] font-medium disabled:opacity-50 transition"
                                        >
                                          立即重试
                                        </button>
                                      )}
                                      {(job.status === "running" ||
                                        job.status === "starting" ||
                                        job.status === "needs_input") && (
                                        <button
                                          type="button"
                                          disabled={busyAction}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            void handleStop(job.id);
                                          }}
                                          className="gs-btn-danger inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[10px] font-medium transition"
                                        >
                                          <StudioIcon name="stop" size="xs" />
                                          <span>停止</span>
                                        </button>
                                      )}
                                      {job.status !== "done" &&
                                        ticket?.status !== "merged" && (
                                          <button
                                            type="button"
                                            data-testid={
                                              selected
                                                ? "drawer-manual-handoff-toggle"
                                                : `drawer-manual-handoff-toggle-${job.id}`
                                            }
                                            disabled={busyAction || handoffSubmitting}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              openManualHandoff(
                                                job.id,
                                                ticket?.providerId ?? job.agentId,
                                              );
                                            }}
                                            className="gs-btn-ghost inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[10px] font-medium"
                                          >
                                            <StudioIcon name="git-branch" size="xs" />
                                            <span>切换 CLI</span>
                                          </button>
                                        )}
                                    </div>
                                  </div>
                                  {handoffTargetId === job.id &&
                                    renderManualHandoffForm(job.id)}

                                  {/* 条目内就地展开「查看 Worker 详情」（替代原面板底部的独立输出区域） */}
                                  <div className="border-t border-[var(--gs-hairline)] pt-1.5">
                                    <button
                                      type="button"
                                      data-testid={`drawer-worker-detail-toggle-${job.id}`}
                                      aria-expanded={isExpanded}
                                      aria-controls={`drawer-worker-detail-${job.id}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleToggleWorkerDetail(job);
                                      }}
                                      className="gs-btn-ghost flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)] transition"
                                    >
                                      <span className="inline-flex items-center gap-1.5 shrink-0">
                                        <StudioIcon
                                          name={
                                            isExpanded
                                              ? "chevron-down"
                                              : "chevron-right"
                                          }
                                          size="xs"
                                        />
                                        <span>
                                          {isExpanded
                                            ? "收起 Worker 详情"
                                            : "查看 Worker 详情"}
                                        </span>
                                        {(job.workerSessions?.length ?? 0) > 1 && (
                                          <span className="text-[10px] gs-text-muted tabular-nums">
                                            · {job.workerSessions!.length} 个实例
                                          </span>
                                        )}
                                      </span>
                                      {!isExpanded && collapsedPhaseHint && (
                                        <span className="min-w-0 truncate text-[10px] gs-text-muted">
                                          {collapsedPhaseHint}
                                        </span>
                                      )}
                                    </button>
                                  </div>

                                  {isExpanded && (
                                    <div
                                      id={`drawer-worker-detail-${job.id}`}
                                      data-testid={`drawer-worker-detail-${job.id}`}
                                      onClick={(e) => e.stopPropagation()}
                                      className="pt-1 space-y-2"
                                    >
                                      {effectiveWorkerSessions.length > 1 && (
                                        <div className="flex flex-wrap gap-1.5">
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setSelectedAssignmentId(null)
                                            }
                                            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10.5px] font-medium transition ${
                                              selectedAssignmentId === null
                                                ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] text-[var(--gs-text)]"
                                                : "border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] gs-text-muted hover:text-[var(--gs-text)]"
                                            }`}
                                          >
                                            <span>
                                              全部实例 (
                                              {effectiveWorkerSessions.length})
                                            </span>
                                          </button>
                                          {effectiveWorkerSessions.map((ws) => {
                                            const isSel =
                                              selectedAssignmentId ===
                                              ws.assignmentId;
                                            return (
                                              <button
                                                key={ws.assignmentId}
                                                type="button"
                                                onClick={() =>
                                                  setSelectedAssignmentId((prev) =>
                                                    prev === ws.assignmentId
                                                      ? null
                                                      : ws.assignmentId,
                                                  )
                                                }
                                                className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-[10.5px] transition ${
                                                  isSel
                                                    ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] text-[var(--gs-text)] font-medium"
                                                    : "border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] gs-text-muted hover:text-[var(--gs-text)]"
                                                }`}
                                              >
                                                <StatusSignalIndicator
                                                  signal={resolveWorkerJobSignal(
                                                    ws.isActive
                                                      ? "running"
                                                      : ws.status,
                                                  )}
                                                  showQuietIcon
                                                />
                                                <span>
                                                  {ws.role === "integrator"
                                                    ? `整合 #${ws.attemptNo}`
                                                    : `${ws.roleLabel} #${ws.attemptNo}`}
                                                </span>
                                              </button>
                                            );
                                          })}
                                        </div>
                                      )}
                                      <WorkerLiveChatPanel
                                        projectId={projectId}
                                        compact
                                        embedded
                                        variant="drawer"
                                        hideHeaderContext
                                        taskTitle={job.taskTitle}
                                        roleLabel={job.roleLabel}
                                        jobStatus={job.status}
                                        entries={streamEntries}
                                        rawLogs={logs}
                                        loading={loadingLogs}
                                        liveActivity={cardLiveActivity}
                                        canSendMessage={cardCanSendMessage}
                                        cannotSendReason={cannotSendWorkerReason}
                                        showComposer={cardShowComposer}
                                        draftText={steerText}
                                        onDraftChange={setSteerText}
                                        pendingQuotes={steerQuotes}
                                        onPendingQuotesChange={setSteerQuotes}
                                        sending={busyAction}
                                        onSend={() => void handleSteer(job)}
                                        onSendWithQuotes={(p) => handleSteer(job, p)}
                                        sendShortcut={sendShortcut}
                                        skills={skills}
                                        projectEngine={activeProject?.engineType ?? null}
                                        onRunCapabilityResult={(result) => {
                                          setActiveCapabilityRun(result);
                                          openExecutionDrawer("report", job.id, null);
                                        }}
                                        modelSwitcher={{
                                          providerId: job.agentId || "acp",
                                          modelId: job.modelId ?? "",
                                          modelLabel:
                                            job.effectiveModelLabel ??
                                            job.modelId ??
                                            "默认模型",
                                          modelEffort: job.modelEffort ?? null,
                                          providers: handoffProviderOptions,
                                          canSwitch:
                                            !["merged", "ready_to_merge", "merging"].includes(
                                              job.ticketStatus ?? job.status,
                                            ),
                                          disabledReason:
                                            "当前工单处于合入中或已合入阶段，暂不支持切换模型或 CLI",
                                          switching: handoffSubmitting,
                                          isLiveSession:
                                            job.status === "running" ||
                                            job.status === "starting",
                                          onOpenMenu: ensureHandoffProvidersLoaded,
                                          onSwitch: (target) =>
                                            handleQuickSwitchWorkerModel(
                                              job.id,
                                              target,
                                            ),
                                        }}
                                        fallbackEmptySummary={
                                          job.resultSummary ?? null
                                        }
                                        onExpandFocused={() =>
                                          openExecutionDrawer(
                                            "workers",
                                            job.id,
                                            job.dispatchMessageId ?? null,
                                          )
                                        }
                                        onOpenInCanvas={() =>
                                          openWorkerLiveSession(job.id, {
                                            projectId: projectId ?? undefined,
                                          })
                                        }
                                      />
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()
                  )}
                </>
              )}
            </div>
          </div>
            </>
          ) : null}
        </div>
      </aside>
    </>
  );
}
