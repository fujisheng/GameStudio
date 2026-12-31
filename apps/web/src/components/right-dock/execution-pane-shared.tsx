import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  filterProvidersToSelectedPool,
  type ChatQuote,
} from "@gamestudio/protocol";
import {
  api,
  type DiscoveredProviderInfo,
  type MergeQueueItem,
  type ProjectDispatchState,
  type SchedulingTicket,
  type TaskReportRecord,
  type WorkerJob,
  type WorkerLiveActivity,
  type WorkerSessionSummary,
} from "../../lib/api";
import {
  getWorkerStatusLabel,
  sortJobsNewestFirst,
} from "../../lib/inspector-ordering";
import { studioSingleFlight } from "../../lib/query/invalidation-bus";
import { isTerminalActiveTaskStatus } from "../../lib/v3/active-task-status";
import { preserveIfUnchanged } from "../../lib/stable-refresh";
import { resolveWorkerJobSignal } from "../../lib/status-signals";
import { StatusSignalIndicator } from "../ui/StatusSignalIndicator";
import { useStudio } from "../../lib/store";
import { UI_HELP_COPY } from "../../lib/ui-help-copy";
import {
  consolidateWorkerSessions,
  resolveEffectiveSessionStartMs,
  resolveLogicalAttemptNo,
} from "../../lib/worker-session-consolidation";
import { StudioIcon } from "../icons";
import { StatusDot } from "../ui/StatusDot";
import { StudioHelpTip } from "../ui/StudioHelpTip";
import { StudioSelect } from "../ui/StudioSelect";

const MERGE_STATUS_LABELS: Readonly<Record<string, string>> = {
  queued: "排队合并",
  pending: "待合并",
  merging: "合并中",
  merged: "已合并",
  needs_human: "待裁决",
  discarded: "已废弃",
  failed: "失败",
};

export function getMergeStatusLabel(status: string): string {
  return MERGE_STATUS_LABELS[status] ?? status;
}

export function formatLivePhaseLabel(activity: WorkerLiveActivity): string {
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

export function formatDurationMs(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) {
    return `${sec}s`;
  }
  const hrs = Math.floor(sec / 3600);
  const min = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  if (hrs > 0) {
    if (rem > 0) return `${hrs}h${min}m${rem}s`;
    if (min > 0) return `${hrs}h${min}m`;
    return `${hrs}h`;
  }
  return rem > 0 ? `${min}m${rem}s` : `${min}m`;
}

const ACTIVE_TIMER_STATUSES = new Set([
  "running",
  "starting",
  "needs_input",
  "queued",
  "merging",
  "ready_to_merge",
]);

export interface FormatJobDurationOptions {
  nowMs?: number;
  sessions?: ReadonlyArray<WorkerSessionSummary>;
  isActive?: boolean;
}

export function formatJobDurationLabel(
  job: WorkerJob | null,
  report?: TaskReportRecord | null,
  options?: FormatJobDurationOptions,
): string {
  if (job) {
    const startMs = resolveEffectiveSessionStartMs(job, options?.sessions);
    if (job.finishedAt && startMs !== null) {
      return `耗时 ${formatDurationMs(Math.max(0, job.finishedAt - startMs))}`;
    }
    if (
      job.finishedAt == null &&
      options?.nowMs !== undefined &&
      startMs !== null &&
      (options.isActive || ACTIVE_TIMER_STATUSES.has(job.status))
    ) {
      return `已用 ${formatDurationMs(Math.max(0, options.nowMs - startMs))}`;
    }
  }
  if (report?.durationMs !== null && report?.durationMs !== undefined) {
    return `耗时 ${formatDurationMs(report.durationMs)}`;
  }
  return "";
}

export function formatJobClock(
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

export function isJobCurrentlyActive(
  job: WorkerJob,
  opts: {
    ticketById: Map<string, SchedulingTicket>;
    mergeByTicketId: Map<string, MergeQueueItem>;
  },
): boolean {
  const ticket = opts.ticketById.get(job.id);
  const merge = opts.mergeByTicketId.get(job.id);
  if (
    Boolean(ticket?.recovery) ||
    ticket?.status === "merge_blocked" ||
    merge?.status === "needs_human"
  ) {
    return true;
  }
  const effectiveTicketStatus = ticket?.status ?? job.ticketStatus ?? null;
  if (effectiveTicketStatus && isTerminalActiveTaskStatus(effectiveTicketStatus)) {
    return false;
  }
  if (isTerminalActiveTaskStatus(job.status) && !effectiveTicketStatus) {
    return false;
  }
  const normalizedTicketStatus = effectiveTicketStatus
    ? String(effectiveTicketStatus).trim().toLowerCase()
    : "";
  return (
    job.status === "queued" ||
    job.status === "starting" ||
    job.status === "running" ||
    job.status === "needs_input" ||
    normalizedTicketStatus === "waiting_deps" ||
    normalizedTicketStatus === "waiting_dependencies" ||
    normalizedTicketStatus === "waiting_schedule" ||
    normalizedTicketStatus === "waiting_executor"
  );
}

export function useResolvedDockProject(explicitProjectId?: string | null) {
  const { projects, selectedProjectId } = useStudio();
  const resolvedId =
    explicitProjectId ??
    (selectedProjectId !== "all" ? selectedProjectId : (projects[0]?.id ?? null));
  const project =
    (resolvedId ? projects.find((p) => p.id === resolvedId) : null) ??
    projects[0] ??
    null;
  return { projectId: project?.id ?? resolvedId ?? null, project };
}

export function useDrawerQuoteToChat(projectId: string | null) {
  const {
    activeTab,
    projectViewMode,
    stageQuoteToGlobalChat,
    stageQuoteToProjectChat,
  } = useStudio();
  const isInGlobalView =
    activeTab === "global_board" ||
    activeTab === "global_chat" ||
    activeTab === "global_home";

  return useCallback(
    (quote: ChatQuote) => {
      if (isInGlobalView) {
        stageQuoteToGlobalChat?.(quote, {
          navigateToChat: false,
        });
        return;
      }
      if (!projectId) return;
      stageQuoteToProjectChat?.(projectId, quote, {
        navigateToChat: !(
          activeTab === "chat" &&
          (projectViewMode === "comm" || projectViewMode === "chat")
        ),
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
}

export function useProjectTaskData(projectId: string | null) {
  const {
    dispatchVersionByProject,
    reportCompletedJobsSnapshot,
  } = useStudio();
  const version = projectId ? (dispatchVersionByProject[projectId] ?? 0) : 0;

  const [dispatchState, setDispatchState] =
    useState<ProjectDispatchState | null>(null);
  const [schedulingTickets, setSchedulingTickets] = useState<SchedulingTicket[]>(
    [],
  );
  const [mergeQueue, setMergeQueue] = useState<MergeQueueItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const reqSeqRef = useRef(0);

  useEffect(() => {
    setHasLoaded(false);
    setDispatchState(null);
    setSchedulingTickets([]);
    setMergeQueue([]);
  }, [projectId]);

  const loadState = useCallback(async () => {
    if (!projectId) {
      setDispatchState(null);
      setSchedulingTickets([]);
      setMergeQueue([]);
      setHasLoaded(false);
      return;
    }
    await studioSingleFlight.run(`project_task_data:${projectId}`, async () => {
      const seq = ++reqSeqRef.current;
      setLoading(true);
      try {
        const [disp, sched] = await Promise.all([
          typeof api.getProjectDispatch === "function"
            ? api.getProjectDispatch(projectId).catch(() => null)
            : Promise.resolve(null),
          typeof api.getSchedulingTickets === "function"
            ? api.getSchedulingTickets(projectId).catch(() => null)
            : Promise.resolve(null),
        ]);
        if (reqSeqRef.current !== seq) return;
        if (disp) {
          setDispatchState((prev) => preserveIfUnchanged(prev, disp));
          if (Array.isArray(disp.jobs)) {
            reportCompletedJobsSnapshot?.(
              projectId,
              disp.jobs.map((j) => ({
                id: j.id,
                status: j.status,
                finishedAt: j.finishedAt,
                updatedAt: j.updatedAt,
              })),
            );
          }
        }
        if (sched) {
          setSchedulingTickets((prev) =>
            preserveIfUnchanged(prev, sched.tickets ?? []),
          );
          setMergeQueue((prev) =>
            preserveIfUnchanged(prev, sched.mergeQueue ?? []),
          );
        }
      } finally {
        if (reqSeqRef.current === seq) {
          setLoading(false);
          setHasLoaded(true);
        }
      }
    });
  }, [projectId, reportCompletedJobsSnapshot]);

  useEffect(() => {
    void loadState();
  }, [loadState, version]);

  const sortedJobs = useMemo(() => {
    const baseJobs = dispatchState?.jobs ?? [];
    const seenIds = new Set(baseJobs.map((j) => j.id));
    const projectedTickets: WorkerJob[] = [];
    for (const t of schedulingTickets) {
      if (!t.id || seenIds.has(t.id)) continue;
      const normalizedTicketStatus = String(t.status ?? "").trim().toLowerCase();
      const mappedStatus: WorkerJob["status"] =
        normalizedTicketStatus === "merged"
          ? "done"
          : normalizedTicketStatus === "failed"
            ? "failed"
            : normalizedTicketStatus === "stopped"
              ? "stopped"
              : normalizedTicketStatus === "running"
                ? "running"
                : normalizedTicketStatus === "waiting_deps" ||
                    normalizedTicketStatus === "waiting_dependencies" ||
                    normalizedTicketStatus === "waiting_schedule" ||
                    normalizedTicketStatus === "waiting_executor" ||
                    normalizedTicketStatus === "queued"
                  ? "queued"
                  : "queued";
      projectedTickets.push({
        id: t.id,
        projectId: projectId ?? "",
        dispatchMessageId: null,
        orcaDispatchId: null,
        taskTitle: t.title,
        roleLabel: t.roleLabel,
        agentId: t.providerId ?? "",
        modelId: t.modelId ?? "",
        worktreeMode: "auto",
        skillIds: [],
        specMd: "",
        status: mappedStatus,
        ticketStatus: t.status,
        dependencyProgress: t.dependencyProgress,
        dependencyBlocked: t.dependencyBlocked,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
        finishedAt: t.endedAt ?? null,
      } as unknown as WorkerJob);
    }
    return sortJobsNewestFirst(
      projectedTickets.length > 0 ? [...baseJobs, ...projectedTickets] : baseJobs,
    );
  }, [dispatchState?.jobs, projectId, schedulingTickets]);
  const ticketById = useMemo(() => {
    const map = new Map<string, SchedulingTicket>();
    for (const t of schedulingTickets) map.set(t.id, t);
    return map;
  }, [schedulingTickets]);
  const mergeByTicketId = useMemo(() => {
    const map = new Map<string, MergeQueueItem>();
    for (const m of mergeQueue) map.set(m.ticketId, m);
    return map;
  }, [mergeQueue]);

  return {
    dispatchState,
    schedulingTickets,
    mergeQueue,
    sortedJobs,
    ticketById,
    mergeByTicketId,
    loading,
    hasLoaded,
    version,
    loadState,
  };
}

export interface ManualHandoffFormProps {
  projectId: string;
  ticketId: string;
  currentProviderId?: string | null;
  onSuccess: () => Promise<void> | void;
  onClose: () => void;
  onError: (msg: string) => void;
}

export function ManualHandoffForm({
  projectId,
  ticketId,
  currentProviderId,
  onSuccess,
  onClose,
  onError,
}: ManualHandoffFormProps) {
  const { runtimeStatus, studioSettings, refreshAll } = useStudio();
  const [discoveredProviders, setDiscoveredProviders] = useState<
    DiscoveredProviderInfo[]
  >([]);
  const rawProviderOptions = useMemo(() => {
    const list =
      runtimeStatus?.providers && runtimeStatus.providers.length > 0
        ? runtimeStatus.providers
        : discoveredProviders;
    if (list.length > 0) return list;
    return (runtimeStatus?.agents ?? []).map((a) => ({
      id: a.id,
      displayName: a.name,
      available: true,
      resolvedPath: null,
      version: null,
      supportsHttpMcp: true,
      supportsStdioMcp: true,
      models: [],
    }));
  }, [discoveredProviders, runtimeStatus?.agents, runtimeStatus?.providers]);

  const isV3Pool =
    studioSettings?.dispatchSchemaVersion === 3 && Boolean(studioSettings?.modelPool);
  const providerOptions = useMemo(() => {
    if (!isV3Pool || !studioSettings?.modelPool) return rawProviderOptions;
    const filtered = filterProvidersToSelectedPool(
      rawProviderOptions,
      studioSettings.modelPool,
    );
    const nonEmpty = filtered.filter((p) => (p.models?.length ?? 0) > 0);
    return nonEmpty.length > 0 ? nonEmpty : filtered;
  }, [isV3Pool, rawProviderOptions, studioSettings?.modelPool]);

  const preferred =
    providerOptions.find((p) => p.id !== currentProviderId) ?? providerOptions[0];
  const [providerId, setProviderId] = useState(preferred?.id ?? "");
  const [modelId, setModelId] = useState("");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (
      discoveredProviders.length === 0 &&
      (runtimeStatus?.providers?.length ?? 0) === 0 &&
      typeof api.getRuntimeProviders === "function"
    ) {
      void api
        .getRuntimeProviders()
        .then((res) => {
          if (res.providers.length > 0) setDiscoveredProviders(res.providers);
        })
        .catch(() => undefined);
    }
  }, [discoveredProviders.length, runtimeStatus?.providers?.length]);

  useEffect(() => {
    if (
      providerId &&
      providerOptions.length > 0 &&
      !providerOptions.some((p) => p.id === providerId)
    ) {
      setProviderId(providerOptions[0]!.id);
      setModelId("");
    }
  }, [providerOptions, providerId]);

  const selectedMeta = providerOptions.find((p) => p.id === providerId);
  const modelSelectOptions = useMemo(() => {
    if (!providerId.trim()) {
      return [{ value: "", label: "自动（按模型池调度）" }];
    }
    return [
      { value: "", label: "该 CLI 默认已选模型" },
      ...(selectedMeta?.models ?? []).map((m) => ({
        value: m.id,
        label: m.displayName?.trim() || m.name?.trim() || m.id,
      })),
    ];
  }, [providerId, selectedMeta?.models]);

  const handleSubmit = async () => {
    if (submitting) return;
    const trimmedProvider = providerId.trim();
    setSubmitting(true);
    try {
      await api.manualHandoffTicket(
        projectId,
        ticketId,
        !trimmedProvider
          ? {
              mode: "auto",
              note: note.trim(),
            }
          : {
              mode: "manual",
              providerId: trimmedProvider,
              modelId: modelId.trim(),
              note: note.trim(),
            },
      );
      await Promise.all([onSuccess(), refreshAll()]);
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : "手动切换 CLI 交接失败");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-testid="drawer-manual-handoff-form"
      onClick={(e) => e.stopPropagation()}
      className="mt-1.5 rounded-xl gs-ring-hairline bg-[var(--surface,var(--gs-surface-subtle))] p-2.5 space-y-2 text-[11px]"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-[var(--gs-text)]">
          手动切换 CLI 接力
        </span>
        <button
          type="button"
          onClick={onClose}
          className="gs-text-muted hover:text-[var(--gs-text)] text-[11px]"
        >
          取消
        </button>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
        <StudioSelect
          ariaLabel="目标 CLI"
          testId="drawer-manual-handoff-provider"
          size="sm"
          value={providerId}
          onChange={(nextProv) => {
            setProviderId(nextProv);
            setModelId("");
          }}
          options={[
            { value: "", label: "自动（按模型池调度）" },
            ...providerOptions.map((p) => ({
              value: p.id,
              label: p.displayName || p.id,
            })),
          ]}
        />
        <StudioSelect
          ariaLabel="目标模型"
          testId="drawer-manual-handoff-model"
          size="sm"
          disabled={!providerId.trim()}
          value={modelId}
          onChange={setModelId}
          options={modelSelectOptions}
        />
      </div>
      <input
        type="text"
        data-testid="drawer-manual-handoff-note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="交接备注（可选）"
        className="gs-input h-7 w-full rounded-lg px-2 text-[11px]"
      />
      <div className="flex justify-end">
        <button
          type="button"
          data-testid="drawer-manual-handoff-submit"
          disabled={submitting}
          onClick={() => void handleSubmit()}
          className="gs-btn-primary rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
        >
          {submitting ? "交接中…" : "确认切换"}
        </button>
      </div>
    </div>
  );
}

export interface FocusedTaskHeaderBannerProps {
  projectId: string | null;
  projectName?: string | null;
  showGlobalProjectActions?: boolean;
  taskId: string;
  job: WorkerJob | null;
  ticket: SchedulingTicket | null;
  mergeItem: MergeQueueItem | null;
  schedulingTickets: ReadonlyArray<SchedulingTicket>;
  liveActivity: WorkerLiveActivity | null;
  report?: TaskReportRecord | null;
  sessions?: ReadonlyArray<WorkerSessionSummary>;
  nowMs?: number;
  compact?: boolean;
  onRefresh: () => Promise<void> | void;
  onEnterProject?: () => void;
  onOpenReportTab?: (taskId: string) => void;
  onOpenWorkerTab?: (taskId: string) => void;
  onOpenTraceTab?: (taskId: string) => void;
  onOpenPreview?: () => void;
  onActionError: (msg: string | null) => void;
  onRegisterOverflowItems?: (items: import("../../lib/right-dock").RightDockOverflowMenuItem[]) => void;
}

export function FocusedTaskHeaderBanner({
  projectId,
  projectName,
  showGlobalProjectActions = false,
  taskId,
  job,
  ticket,
  mergeItem,
  schedulingTickets,
  report,
  sessions,
  nowMs,
  compact = false,
  onRefresh,
  onEnterProject,
  onOpenReportTab,
  onOpenWorkerTab,
  onOpenTraceTab,
  onOpenPreview,
  onActionError,
  onRegisterOverflowItems,
}: FocusedTaskHeaderBannerProps) {
  const { bumpProjectDispatchVersion } = useStudio();
  const [busyAction, setBusyAction] = useState(false);
  const [depsExpandedTicketId, setDepsExpandedTicketId] = useState<string | null>(
    null,
  );
  const [selectedAddDepId, setSelectedAddDepId] = useState("");
  const [handoffOpen, setHandoffOpen] = useState(false);
  const [internalNowMs, setInternalNowMs] = useState(() => Date.now());

  const focusedStatus = job?.status ?? ticket?.status ?? report?.status ?? "not_found";
  const isBannerTimerActive = Boolean(
    job && job.finishedAt == null && ACTIVE_TIMER_STATUSES.has(focusedStatus),
  );
  useEffect(() => {
    if (!isBannerTimerActive || nowMs !== undefined) return;
    setInternalNowMs(Date.now());
    const timer = setInterval(() => {
      setInternalNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [isBannerTimerActive, nowMs]);

  const consolidatedSessions = useMemo(
    () => consolidateWorkerSessions(sessions ?? job?.workerSessions ?? []),
    [job?.workerSessions, sessions],
  );
  const focusedTitle =
    job?.taskTitle ?? ticket?.title ?? report?.title ?? `任务 ${taskId}`;
  const focusedAttemptNo = resolveLogicalAttemptNo(
    job,
    consolidatedSessions,
    report,
  );
  const focusedAgentId = job?.agentId ?? ticket?.providerId ?? null;
  const focusedModelLabel =
    job?.effectiveModelLabel ?? job?.modelId ?? "默认模型";
  const focusedModelTier = job?.modelTier ?? null;
  const focusedBranchName = ticket?.branchName ?? report?.branchName ?? null;
  const focusedRecovery = ticket?.recovery ?? null;
  const focusedNeedsMergeAction =
    mergeItem?.status === "needs_human" || ticket?.status === "merge_blocked";
  const effectiveNowMs = nowMs ?? internalNowMs;
  const focusedDurationLabel = formatJobDurationLabel(job, report, {
    nowMs: effectiveNowMs,
    sessions: consolidatedSessions,
    isActive: isBannerTimerActive,
  });
  const focusedClockLabel = formatJobClock(job, report);
  const effectiveStartMs = resolveEffectiveSessionStartMs(
    job,
    consolidatedSessions,
  );
  const canManualHandoff =
    Boolean(projectId) &&
    focusedStatus !== "done" &&
    focusedStatus !== "not_found" &&
    ticket?.status !== "merged";

  const focusedSignal = resolveWorkerJobSignal(focusedStatus, {
    ticketStatus: ticket?.status,
    dependencyProgress: ticket?.dependencyProgress,
    dependencyBlocked: ticket?.dependencyBlocked,
  });
  const isFocusedDepWaiting = ticket?.status === "waiting_deps";
  const headerBadgeLabel = isFocusedDepWaiting
    ? focusedSignal.label
    : getWorkerStatusLabel(focusedStatus);

  const runAction = async (fn: () => Promise<void>, errMsg: string) => {
    if (!projectId || busyAction) return;
    setBusyAction(true);
    onActionError(null);
    try {
      await fn();
      await onRefresh();
      bumpProjectDispatchVersion(projectId);
    } catch (err) {
      onActionError(err instanceof Error ? err.message : errMsg);
    } finally {
      setBusyAction(false);
    }
  };

  useEffect(() => {
    if (!onRegisterOverflowItems) return;
    const items: import("../../lib/right-dock").RightDockOverflowMenuItem[] = [];
    if (onOpenReportTab) {
      items.push({
        id: "open-report",
        label: "查看任务报告",
        icon: "file-text",
        testId: `task-header-open-report-${taskId}`,
        onSelect: () => onOpenReportTab(taskId),
      });
    }
    if (onOpenWorkerTab) {
      items.push({
        id: "open-worker",
        label: "查看 Worker 会话",
        icon: "message",
        testId: `task-header-open-worker-${taskId}`,
        onSelect: () => onOpenWorkerTab(taskId),
      });
    }
    if (onOpenTraceTab) {
      items.push({
        id: "open-trace",
        label: "查看协作轨迹",
        icon: "network",
        testId: `task-header-open-trace-${taskId}`,
        onSelect: () => onOpenTraceTab(taskId),
      });
    }
    if (onOpenPreview && job?.previewUrl) {
      items.push({
        id: "open-preview",
        label: "试玩预览",
        icon: "play",
        onSelect: () => onOpenPreview(),
      });
    }
    if (showGlobalProjectActions && onEnterProject) {
      items.push({
        id: "enter-project",
        label: "进入所属项目",
        icon: "arrow-up-right",
        onSelect: () => onEnterProject(),
      });
    }
    if (focusedRecovery && projectId) {
      items.push({
        id: "retry-now",
        label: "立即重试",
        icon: "refresh",
        dividerBefore: items.length > 0,
        disabled: busyAction,
        onSelect: () =>
          void runAction(
            () => api.retrySchedulingTicket(projectId, taskId).then(() => undefined),
            "立即重试工单失败",
          ),
      });
    }
    if (job && (job.status === "failed" || job.status === "stopped") && projectId) {
      items.push(
        {
          id: "retry-incremental",
          label: "增量续跑",
          icon: "play",
          disabled: busyAction,
          onSelect: () =>
            void runAction(
              () => api.retryDispatchWorker(projectId, job.id, "incremental").then(() => undefined),
              "增量续跑失败",
            ),
        },
        {
          id: "retry-escalate",
          label: "升至高阶档重试",
          icon: "sparkles",
          disabled: busyAction,
          onSelect: () =>
            void runAction(
              () => api.retryDispatchWorker(projectId, job.id, "escalate_t3").then(() => undefined),
              "升档重试失败",
            ),
        },
        {
          id: "retry-rollback",
          label: "回滚重跑",
          icon: "retry",
          disabled: busyAction,
          onSelect: () =>
            void runAction(
              () => api.retryDispatchWorker(projectId, job.id, "rollback_fresh").then(() => undefined),
              "回滚重跑失败",
            ),
        },
      );
    }
    if (canManualHandoff) {
      items.push({
        id: "toggle-handoff",
        label: "切换 CLI",
        icon: "git-branch",
        disabled: busyAction,
        testId: "drawer-manual-handoff-toggle",
        onSelect: () => setHandoffOpen((v) => !v),
      });
    }
    if (
      job &&
      projectId &&
      (job.status === "running" || job.status === "starting" || job.status === "needs_input")
    ) {
      items.push({
        id: "stop-worker",
        label: "停止任务",
        icon: "stop",
        tone: "danger",
        dividerBefore: true,
        disabled: busyAction,
        onSelect: () =>
          void runAction(
            () => api.stopDispatchWorker(projectId, job.id).then(() => undefined),
            "停止任务失败",
          ),
      });
    }
    if (focusedNeedsMergeAction && projectId) {
      items.push({
        id: "discard-merge",
        label: "废弃分支",
        icon: "trash",
        tone: "danger",
        dividerBefore: true,
        disabled: busyAction,
        testId: `drawer-merge-discard-${taskId}`,
        onSelect: () =>
          void runAction(
            () => api.discardTicketMerge(projectId, taskId).then(() => undefined),
            "废弃分支失败",
          ),
      });
    }
    onRegisterOverflowItems(items);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    busyAction,
    canManualHandoff,
    focusedNeedsMergeAction,
    focusedRecovery,
    job?.id,
    job?.previewUrl,
    job?.status,
    onRegisterOverflowItems,
    projectId,
    showGlobalProjectActions,
    taskId,
  ]);

  return (
    <div
      data-testid="drawer-focused-task-header"
      className={`gs-inspector-task-banner shrink-0 border-b border-[var(--border,var(--gs-border))] bg-[var(--page-canvas,var(--gs-surface))] ${
        compact ? "px-4 py-1.5 space-y-1" : "px-3.5 py-2 space-y-1.5"
      }`}
    >
      {/* Slim metadata strip */}
      <div className={`flex items-center justify-between gap-2 ${compact ? "min-h-[24px]" : "min-h-[28px]"}`}>
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
          {compact ? (
            <span className="shrink-0 inline-flex items-center gap-1.5 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              <StatusSignalIndicator signal={focusedSignal} showQuietIcon />
              <span>{headerBadgeLabel}</span>
              <span aria-hidden="true" className="text-[var(--faint-foreground,var(--gs-text-subtle))]">·</span>
            </span>
          ) : (
            <span className="shrink-0 inline-flex items-center gap-1.5 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              <StatusSignalIndicator signal={focusedSignal} showQuietIcon />
              <span>{headerBadgeLabel}</span>
            </span>
          )}
          <span
            title={focusedTitle}
            className="min-w-0 truncate text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))]"
          >
            {focusedTitle}
          </span>
          {focusedAttemptNo > 1 && (
            <span className="shrink-0 font-mono text-[11px] text-[var(--warning,var(--gs-warning))] tabular-nums">
              #{focusedAttemptNo}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
          {(focusedDurationLabel || focusedClockLabel) && (
            <span
              data-testid="drawer-focused-task-duration"
              title={
                effectiveStartMs !== null
                  ? `开始于 ${new Date(effectiveStartMs).toLocaleTimeString("zh-CN", {
                      hour: "2-digit",
                      minute: "2-digit",
                      second: "2-digit",
                      hour12: false,
                    })}`
                  : undefined
              }
              className="font-mono tabular-nums mr-0.5 whitespace-nowrap"
            >
              {focusedDurationLabel || focusedClockLabel}
            </span>
          )}
          {!compact && onOpenReportTab && (
            <button
              type="button"
              data-testid={`task-header-open-report-${taskId}`}
              onClick={() => onOpenReportTab(taskId)}
              className="inline-flex h-[24px] items-center rounded px-1.5 text-[11px] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
            >
              报告
            </button>
          )}
          {!compact && onOpenWorkerTab && (
            <button
              type="button"
              data-testid={`task-header-open-worker-${taskId}`}
              onClick={() => onOpenWorkerTab(taskId)}
              className="inline-flex h-[24px] items-center rounded px-1.5 text-[11px] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
            >
              会话
            </button>
          )}
          {!compact && onOpenTraceTab && (
            <button
              type="button"
              data-testid={`task-header-open-trace-${taskId}`}
              onClick={() => onOpenTraceTab(taskId)}
              className="inline-flex h-[24px] items-center rounded px-1.5 text-[11px] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
            >
              轨迹
            </button>
          )}
        </div>
      </div>

      {!compact && (focusedAgentId || focusedBranchName || mergeItem || projectName) && (
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
          {projectName && (
            <span
              data-testid="drawer-focused-project-badge"
              className="truncate max-w-[120px] font-medium"
            >
              {projectName}
            </span>
          )}
          {focusedAgentId && (
            <span className="font-mono truncate max-w-full">
              {focusedAgentId} · {focusedModelLabel}
              {focusedModelTier ? ` · ${focusedModelTier.toUpperCase()}` : ""}
            </span>
          )}
          {focusedBranchName && (
            <span
              data-testid={`job-branch-${taskId}`}
              title={ticket?.worktreePath ?? focusedBranchName}
              className="inline-flex min-w-0 max-w-[200px] overflow-hidden items-center gap-1 font-mono"
            >
              <StudioIcon name="git-branch" size="xs" className="shrink-0" />
              <span className="truncate">{focusedBranchName}</span>
            </span>
          )}
          {mergeItem && (
            <span className="inline-flex items-center gap-1">
              <span
                data-testid={`job-merge-badge-${taskId}`}
                className={`inline-flex items-center gap-1 text-[11px] font-mono ${
                  mergeItem.status === "needs_human"
                    ? "text-[var(--warning,var(--gs-warning))] font-medium"
                    : "text-[var(--muted-foreground,var(--gs-text-muted))]"
                }`}
              >
                <StatusDot
                  tone={mergeItem.status === "needs_human" ? "warning" : "neutral"}
                  size={5}
                />
                <span>{mergeItem.tier} · {getMergeStatusLabel(mergeItem.status)}</span>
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
          data-testid={`job-recovery-badge-${taskId}`}
          title={focusedRecovery.reason}
          className="gs-callout gs-callout-warning rounded-lg px-2.5 py-1.5 text-[11px] leading-snug"
        >
          <span className="font-semibold">
            {focusedRecovery.state === "waiting_network"
              ? `等待网络恢复 · 第 ${focusedRecovery.attempt} 次`
              : `自动自愈中 · #${focusedRecovery.attempt}`}
          </span>
          {focusedRecovery.reason && (
            <span className="ml-1.5 opacity-90">{focusedRecovery.reason}</span>
          )}
        </div>
      )}

      {ticket &&
        (ticket.status === "waiting_deps" ||
          (ticket.dependsOn?.length ?? 0) > 0 ||
          (ticket.dependencyProgress?.total ?? 0) > 0 ||
          (ticket.dependencySpec?.barrier &&
            ticket.dependencySpec.barrier !== "none")) &&
        (() => {
          const progress = ticket.dependencyProgress ?? null;
          const depItems = progress?.items ?? [];
          const isWaitingDeps = ticket.status === "waiting_deps";
          const canEditDeps =
            ticket.status === "waiting_deps" || ticket.status === "queued";
          const abnormalCount =
            ticket.dependencyBlocked?.abnormalUpstreams?.length ?? 0;
          const isExpanded =
            depsExpandedTicketId === ticket.id ||
            (depsExpandedTicketId === null && isWaitingDeps);
          const existingDepIds = new Set<string>([
            ticket.id,
            ...(ticket.dependsOn ?? []),
            ...depItems.map((it) => it.ticketId),
          ]);
          const addCandidates = schedulingTickets.filter(
            (cand) =>
              !existingDepIds.has(cand.id) &&
              cand.status !== "merged" &&
              cand.status !== "stopped",
          );
          const barrierLabel =
            ticket.dependencySpec?.barrier === "snapshot_active"
              ? "快照锁集"
              : ticket.dependencySpec?.barrier === "drain_writes"
                ? `动态排空${
                    (ticket.drainDeferCount ?? 0) > 0
                      ? `·顺延${ticket.drainDeferCount}次`
                      : ""
                  }`
                : null;
          return (
            <div
              data-testid={`drawer-ticket-dependencies-${ticket.id}`}
              className={`rounded-lg gs-ring-hairline px-2.5 py-1.5 text-[11px] space-y-1.5 ${
                abnormalCount > 0
                  ? "gs-callout gs-callout-warning"
                  : "bg-[var(--muted-fill,var(--gs-surface-subtle))]"
              }`}
            >
              <div className="flex items-center justify-between gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() =>
                    setDepsExpandedTicketId((prev) =>
                      prev === ticket.id ? "" : ticket.id,
                    )
                  }
                  className="flex items-center gap-1.5 min-w-0 text-left font-medium text-[var(--foreground,var(--gs-text))]"
                >
                  <StudioIcon name="clock" size="xs" tone="muted" />
                  <span className="truncate">
                    前置依赖
                    {progress && progress.total > 0
                      ? ` (${progress.satisfied}/${progress.total})`
                      : ""}
                  </span>
                  {barrierLabel && (
                    <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] shrink-0">
                      · {barrierLabel}
                    </span>
                  )}
                  {abnormalCount > 0 && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--warning,var(--gs-warning))] shrink-0">
                      <StatusDot tone="warning" size={5} />
                      <span>{abnormalCount} 项异常</span>
                    </span>
                  )}
                </button>
                {isWaitingDeps && (
                  <button
                    type="button"
                    data-testid={`drawer-force-release-deps-${ticket.id}`}
                    disabled={busyAction}
                    onClick={() =>
                      void runAction(
                        () =>
                          api
                            .forceReleaseTicketDependencies(projectId!, ticket.id, {
                              detachBarrier: true,
                              reason: "制作人在检查栏跳过前置立即执行",
                            })
                            .then(() => undefined),
                        "跳过前置放行失败",
                      )
                    }
                    className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium text-[var(--brand,var(--gs-accent-text))] hover:bg-[var(--brand-soft,var(--gs-accent-soft))] disabled:opacity-50"
                  >
                    跳过前置
                  </button>
                )}
              </div>

              {isExpanded && (
                <div className="space-y-1 pt-0.5">
                  {depItems.map((dep) => (
                    <div
                      key={dep.ticketId}
                      className="flex items-center justify-between gap-2 min-w-0 rounded-md px-1.5 py-1 bg-[var(--surface,var(--gs-surface))]"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenReportTab?.(dep.ticketId)}
                        className="flex items-center gap-1.5 min-w-0 flex-1 text-left hover:underline"
                      >
                        <span className="truncate text-[var(--foreground,var(--gs-text))]">
                          {dep.title}
                        </span>
                      </button>
                      {canEditDeps && dep.resolution !== "satisfied" && (
                        <button
                          type="button"
                          aria-label={`移除前置 ${dep.title}`}
                          data-testid={`drawer-remove-dep-${ticket.id}-${dep.ticketId}`}
                          disabled={busyAction}
                          onClick={() =>
                            void runAction(
                              () =>
                                api
                                  .updateTicketDependencies(projectId!, ticket.id, {
                                    removeDependsOn: [dep.ticketId],
                                  })
                                  .then(() => undefined),
                              "移除前置依赖失败",
                            )
                          }
                          className="gs-icon-btn rounded p-0.5 text-[11px] gs-text-muted hover:text-[var(--destructive,var(--gs-danger))] shrink-0 disabled:opacity-40"
                        >
                          ×
                        </button>
                      )}
                    </div>
                  ))}
                  {canEditDeps && addCandidates.length > 0 && (
                    <div className="flex items-center gap-1.5 pt-1">
                      <StudioSelect
                        ariaLabel="追加前置工单"
                        testId={`drawer-add-dep-select-${ticket.id}`}
                        size="sm"
                        value={selectedAddDepId}
                        onChange={setSelectedAddDepId}
                        placeholder="选择要追加的前置工单…"
                        options={addCandidates.map((cand) => ({
                          value: cand.id,
                          label: cand.title,
                        }))}
                        className="min-w-0 flex-1 text-[11px]"
                      />
                      <button
                        type="button"
                        data-testid={`drawer-add-dep-btn-${ticket.id}`}
                        disabled={!selectedAddDepId || busyAction}
                        onClick={() =>
                          void runAction(async () => {
                            await api.updateTicketDependencies(projectId!, ticket.id, {
                              addDependsOn: [selectedAddDepId.trim()],
                            });
                            setSelectedAddDepId("");
                          }, "追加前置依赖失败")
                        }
                        className="gs-btn-ghost inline-flex h-[28px] shrink-0 items-center rounded-md px-2 text-[11px] font-medium disabled:opacity-40"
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

      {focusedNeedsMergeAction && projectId && (
        <div className="flex items-center justify-end gap-1.5 pt-0.5">
          <button
            type="button"
            data-testid={`drawer-merge-approve-${taskId}`}
            disabled={busyAction}
            onClick={() =>
              void runAction(
                () => api.approveTicketMerge(projectId, taskId).then(() => undefined),
                "确认合入失败",
              )
            }
            className="gs-btn-primary inline-flex h-[28px] items-center rounded-[7px] px-2.5 text-[12px] font-medium disabled:opacity-50"
          >
            确认合入主干
          </button>
        </div>
      )}

      {handoffOpen && projectId && (
        <ManualHandoffForm
          projectId={projectId}
          ticketId={taskId}
          currentProviderId={ticket?.providerId ?? focusedAgentId}
          onSuccess={onRefresh}
          onClose={() => setHandoffOpen(false)}
          onError={(msg) => onActionError(msg)}
        />
      )}
    </div>
  );
}
