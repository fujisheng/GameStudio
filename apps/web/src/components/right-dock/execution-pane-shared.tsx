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
  type WorkerJobStatus,
  type WorkerLiveActivity,
} from "../../lib/api";
import {
  getWorkerStatusLabel,
  getWorkerStatusTone,
  sortJobsNewestFirst,
} from "../../lib/inspector-ordering";
import { preserveIfUnchanged } from "../../lib/stable-refresh";
import { resolveWorkerJobSignal } from "../../lib/status-signals";
import { StatusSignalIndicator } from "../ui/StatusSignalIndicator";
import { useStudio } from "../../lib/store";
import { getStatusBadgeClass } from "../../lib/theme-tokens";
import { UI_HELP_COPY } from "../../lib/ui-help-copy";
import { StudioIcon } from "../icons";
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

export function getEditorialToneClass(status: WorkerJobStatus | string): string {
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
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) {
    return `${sec}s`;
  }
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem > 0 ? `${min}m${rem}s` : `${min}m`;
}

export function formatJobDurationLabel(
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
  return (
    job.status === "queued" ||
    job.status === "starting" ||
    job.status === "running" ||
    job.status === "needs_input" ||
    Boolean(ticket?.recovery) ||
    ticket?.status === "waiting_deps" ||
    ticket?.status === "merge_blocked" ||
    merge?.status === "needs_human"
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
  const reqSeqRef = useRef(0);

  const loadState = useCallback(async () => {
    if (!projectId) {
      setDispatchState(null);
      setSchedulingTickets([]);
      setMergeQueue([]);
      return;
    }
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
      }
    }
  }, [projectId, reportCompletedJobsSnapshot]);

  useEffect(() => {
    void loadState();
  }, [loadState, version]);

  const sortedJobs = useMemo(
    () => sortJobsNewestFirst(dispatchState?.jobs ?? []),
    [dispatchState?.jobs],
  );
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
      return [{ value: "", label: "自动（按能力矩阵调度）" }];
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
      className="mt-1.5 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-2.5 space-y-2 text-[11px]"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-[var(--gs-text)]">
          手动切换 CLI 接力
        </span>
        <button
          type="button"
          onClick={onClose}
          className="gs-text-muted hover:text-[var(--gs-text)] text-[10.5px]"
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
            { value: "", label: "自动（按能力矩阵调度）" },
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
  compact?: boolean;
  onRefresh: () => Promise<void> | void;
  onEnterProject?: () => void;
  onOpenReportTab?: (taskId: string) => void;
  onOpenWorkerTab?: (taskId: string) => void;
  onOpenTraceTab?: (taskId: string) => void;
  onOpenPreview?: () => void;
  onActionError: (msg: string | null) => void;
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
  liveActivity,
  report,
  compact = false,
  onRefresh,
  onEnterProject,
  onOpenReportTab,
  onOpenWorkerTab,
  onOpenTraceTab,
  onOpenPreview,
  onActionError,
}: FocusedTaskHeaderBannerProps) {
  const { bumpProjectDispatchVersion } = useStudio();
  const [busyAction, setBusyAction] = useState(false);
  const [depsExpandedTicketId, setDepsExpandedTicketId] = useState<string | null>(
    null,
  );
  const [selectedAddDepId, setSelectedAddDepId] = useState("");
  const [handoffOpen, setHandoffOpen] = useState(false);

  const focusedStatus = job?.status ?? ticket?.status ?? report?.status ?? "queued";
  const focusedTitle =
    job?.taskTitle ?? ticket?.title ?? report?.title ?? `任务 ${taskId}`;
  const focusedAttemptNo = job?.attemptNo ?? report?.attemptNo ?? 1;
  const focusedAgentId = job?.agentId ?? ticket?.providerId ?? null;
  const focusedModelLabel =
    job?.effectiveModelLabel ?? job?.modelId ?? "默认模型";
  const focusedModelTier = job?.modelTier ?? null;
  const focusedBranchName = ticket?.branchName ?? report?.branchName ?? null;
  const focusedRecovery = ticket?.recovery ?? null;
  const focusedNeedsMergeAction =
    mergeItem?.status === "needs_human" || ticket?.status === "merge_blocked";
  const focusedDurationLabel = formatJobDurationLabel(job, report);
  const focusedClockLabel = formatJobClock(job, report);
  const canManualHandoff =
    Boolean(projectId) &&
    focusedStatus !== "done" &&
    ticket?.status !== "merged";

  const focusedSignal = resolveWorkerJobSignal(focusedStatus, {
    ticketStatus: ticket?.status,
    dependencyProgress: ticket?.dependencyProgress,
    dependencyBlocked: ticket?.dependencyBlocked,
  });
  const isFocusedDepWaiting = ticket?.status === "waiting_deps";
  const isFocusedDepBlocked =
    isFocusedDepWaiting &&
    Boolean(ticket?.dependencyBlocked?.abnormalUpstreams?.length);
  const headerBadgeTone = isFocusedDepBlocked
    ? "warning"
    : isFocusedDepWaiting
      ? "neutral"
      : getWorkerStatusTone(focusedStatus);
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

  return (
    <div
      data-testid="drawer-focused-task-header"
      className={`gs-inspector-task-banner shrink-0 ${
        compact
          ? "px-3 py-2 lg:px-3.5 space-y-1.5"
          : "px-3 py-2.5 lg:px-4 lg:py-3 space-y-2"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          {projectName && (
            <span
              data-testid="drawer-focused-project-badge"
              title={projectName}
              className="gs-badge gs-badge-neutral px-1.5 py-0 text-[10px] font-semibold min-w-0 shrink max-w-[120px] truncate"
            >
              {projectName}
            </span>
          )}
          <span
            className={`${getStatusBadgeClass(headerBadgeTone)} px-2 py-0.5 text-[10.5px] font-semibold`}
          >
            <StatusSignalIndicator signal={focusedSignal} showQuietIcon />
            <span>{headerBadgeLabel}</span>
          </span>
          {focusedAttemptNo > 1 && (
            <span className="gs-badge gs-badge-warning px-1.5 py-0.5 text-[10px]">
              自愈第 {focusedAttemptNo} 轮
            </span>
          )}
          {(() => {
            const bannerLiveActivity = liveActivity ?? ticket?.liveActivity ?? null;
            if (
              !bannerLiveActivity ||
              (focusedStatus !== "running" && focusedStatus !== "starting")
            ) {
              return null;
            }
            return (
              <span
                data-testid={`job-live-phase-${taskId}`}
                className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[10px] truncate max-w-[200px]"
              >
                {formatLivePhaseLabel(bannerLiveActivity)}
                {bannerLiveActivity.toolCallCount > 0
                  ? ` · ${bannerLiveActivity.toolCallCount} 次`
                  : ""}
              </span>
            );
          })()}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {showGlobalProjectActions && onEnterProject && (
            <button
              type="button"
              data-testid="drawer-enter-focused-project"
              onClick={onEnterProject}
              className="gs-btn-ghost inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[10.5px] font-medium text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)]"
            >
              <span>进项目</span>
              <StudioIcon name="arrow-up-right" size="xs" />
            </button>
          )}
          {(focusedDurationLabel || focusedClockLabel) && (
            <span className="text-[11px] font-mono gs-text-muted tabular-nums shrink-0">
              {focusedDurationLabel || focusedClockLabel}
            </span>
          )}
        </div>
      </div>

      <h3
        className={`min-w-0 max-w-full font-semibold leading-snug tracking-[-0.015em] text-[var(--gs-text)] ${
          compact
            ? "text-[13px] truncate"
            : "text-[14px] line-clamp-2 break-words [overflow-wrap:anywhere]"
        }`}
      >
        {focusedTitle}
      </h3>

      {!compact && (
        <div className="hidden sm:flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] gs-text-muted">
          {focusedAgentId && (
            <span className="font-mono text-[var(--gs-text-secondary)] truncate max-w-full">
              {focusedAgentId} · {focusedModelLabel}
              {focusedModelTier ? ` · ${focusedModelTier.toUpperCase()}` : ""}
            </span>
          )}
          {focusedBranchName && (
            <span
              data-testid={`job-branch-${taskId}`}
              title={ticket?.worktreePath ?? focusedBranchName}
              className="inline-flex min-w-0 max-w-[220px] overflow-hidden items-center gap-1 font-mono"
            >
              <StudioIcon name="git-branch" size="xs" className="shrink-0" />
              <span className="truncate">{focusedBranchName}</span>
            </span>
          )}
          {mergeItem && (
            <span className="inline-flex items-center gap-1">
              <span
                data-testid={`job-merge-badge-${taskId}`}
                className={`gs-badge px-1.5 py-0 text-[10px] font-mono ${
                  mergeItem.status === "needs_human"
                    ? "gs-badge-warning"
                    : "gs-badge-neutral"
                }`}
              >
                {mergeItem.tier} · {getMergeStatusLabel(mergeItem.status)}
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
                      prev === ticket.id ? "" : ticket.id,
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
                    className="gs-btn-ghost shrink-0 rounded-md border border-[var(--gs-border-strong)] px-2 py-0.5 text-[10px] font-medium disabled:opacity-50"
                  >
                    跳过前置立即执行
                  </button>
                )}
              </div>

              {isExpanded && (
                <div className="space-y-1 pt-0.5">
                  {depItems.map((dep) => (
                    <div
                      key={dep.ticketId}
                      className="flex items-center justify-between gap-2 min-w-0 rounded-md px-1.5 py-1 bg-[var(--gs-surface)] border border-[var(--gs-hairline)]"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenReportTab?.(dep.ticketId)}
                        className="flex items-center gap-1.5 min-w-0 flex-1 text-left hover:underline"
                      >
                        <span className="truncate text-[var(--gs-text)]">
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
                          className="gs-icon-btn rounded p-0.5 text-[11px] gs-text-muted hover:text-[var(--gs-danger)] shrink-0 disabled:opacity-40"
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
                          label: `${cand.title} (${cand.id})`,
                        }))}
                        className="min-w-0 flex-1 text-[10.5px]"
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

      {/* Direct peer-pane action pills (replaces the old fixed 报告|协作|执行 bar) */}
      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
        {onOpenReportTab && (
          <button
            type="button"
            data-testid={`task-header-open-report-${taskId}`}
            onClick={() => onOpenReportTab(taskId)}
            className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10.5px] font-medium"
          >
            <StudioIcon name="file-text" size="xs" />
            <span>任务报告</span>
          </button>
        )}
        {onOpenWorkerTab && (
          <button
            type="button"
            data-testid={`task-header-open-worker-${taskId}`}
            onClick={() => onOpenWorkerTab(taskId)}
            className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10.5px] font-medium"
          >
            <StudioIcon name="message" size="xs" />
            <span>Worker 会话</span>
          </button>
        )}
        {onOpenTraceTab && (
          <button
            type="button"
            data-testid={`task-header-open-trace-${taskId}`}
            onClick={() => onOpenTraceTab(taskId)}
            className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10.5px] font-medium"
          >
            <StudioIcon name="network" size="xs" />
            <span>协作轨迹</span>
          </button>
        )}
        {focusedNeedsMergeAction && (
          <>
            <button
              type="button"
              data-testid={`drawer-merge-approve-${taskId}`}
              disabled={busyAction}
              onClick={() =>
                void runAction(
                  () =>
                    api
                      .approveTicketMerge(projectId!, taskId)
                      .then(() => undefined),
                  "确认合入失败",
                )
              }
              className="gs-btn-primary inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[10.5px] font-semibold disabled:opacity-50"
            >
              确认合入主干
            </button>
            <button
              type="button"
              data-testid={`drawer-merge-discard-${taskId}`}
              disabled={busyAction}
              onClick={() =>
                void runAction(
                  () =>
                    api
                      .discardTicketMerge(projectId!, taskId)
                      .then(() => undefined),
                  "废弃分支失败",
                )
              }
              className="gs-btn-danger inline-flex items-center rounded-lg px-2 py-0.5 text-[10.5px] font-medium disabled:opacity-50"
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
            className="flex flex-wrap items-center gap-1"
          >
            {focusedRecovery && (
              <button
                type="button"
                data-testid={`drawer-retry-now-${taskId}`}
                disabled={busyAction}
                onClick={() =>
                  void runAction(
                    () =>
                      api
                        .retrySchedulingTicket(projectId!, taskId)
                        .then(() => undefined),
                    "立即重试工单失败",
                  )
                }
                className="gs-btn-primary inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[10.5px] font-semibold disabled:opacity-50"
              >
                <StudioIcon name="refresh" size="xs" />
                <span>立即重试</span>
              </button>
            )}
            {job && (job.status === "failed" || job.status === "stopped") && (
              <>
                <button
                  type="button"
                  data-testid={`drawer-retry-incremental-${job.id}`}
                  disabled={busyAction}
                  onClick={() =>
                    void runAction(
                      () =>
                        api
                          .retryDispatchWorker(projectId!, job.id, "incremental")
                          .then(() => undefined),
                      "增量续跑失败",
                    )
                  }
                  className="gs-btn-primary inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[10.5px] font-semibold disabled:opacity-50"
                >
                  增量续跑
                </button>
                <button
                  type="button"
                  data-testid={`drawer-retry-escalate-${job.id}`}
                  disabled={busyAction}
                  onClick={() =>
                    void runAction(
                      () =>
                        api
                          .retryDispatchWorker(projectId!, job.id, "escalate_t3")
                          .then(() => undefined),
                      "升档重试失败",
                    )
                  }
                  className="gs-btn-ghost rounded-lg border px-2 py-0.5 text-[10.5px] font-medium disabled:opacity-50"
                >
                  升至高阶档重试
                </button>
                <button
                  type="button"
                  data-testid={`drawer-retry-rollback-${job.id}`}
                  disabled={busyAction}
                  onClick={() =>
                    void runAction(
                      () =>
                        api
                          .retryDispatchWorker(projectId!, job.id, "rollback_fresh")
                          .then(() => undefined),
                      "回滚重跑失败",
                    )
                  }
                  className="gs-btn-ghost rounded-lg border px-2 py-0.5 text-[10.5px] font-medium disabled:opacity-50"
                >
                  回滚重跑
                </button>
              </>
            )}
          </div>
        )}
        {job &&
          (job.status === "running" ||
            job.status === "starting" ||
            job.status === "needs_input") && (
            <button
              type="button"
              disabled={busyAction}
              onClick={() =>
                void runAction(
                  () =>
                    api
                      .stopDispatchWorker(projectId!, job.id)
                      .then(() => undefined),
                  "停止任务失败",
                )
              }
              className="gs-btn-danger inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[10.5px] font-medium disabled:opacity-50"
            >
              <StudioIcon name="stop" size="xs" />
              <span>停止任务</span>
            </button>
          )}
        {canManualHandoff && (
          <button
            type="button"
            data-testid="drawer-manual-handoff-toggle"
            disabled={busyAction}
            onClick={() => setHandoffOpen((v) => !v)}
            className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10.5px] font-medium disabled:opacity-50"
          >
            <StudioIcon name="git-branch" size="xs" />
            <span>切换 CLI</span>
          </button>
        )}
        {onOpenPreview && job?.previewUrl && (
          <button
            type="button"
            onClick={onOpenPreview}
            className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10.5px] font-medium"
          >
            <StudioIcon name="gamepad" size="xs" />
            <span>试玩预览</span>
          </button>
        )}
      </div>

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
