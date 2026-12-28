import { useCallback, useEffect, useMemo, useState } from "react";
import { selectCurrentTaskJobs } from "../../lib/inspector-focus";
import {
  api,
  type WorkerJob,
  type WorkerLogEntry,
  type WorkerStreamEntry,
} from "../../lib/api";
import { getWorkerStatusLabel } from "../../lib/inspector-ordering";
import type {
  ProjectOverviewPanePayload,
  RightDockPaneRenderContext,
} from "../../lib/right-dock";
import { resolveWorkerJobSignal } from "../../lib/status-signals";
import { StatusSignalIndicator } from "../ui/StatusSignalIndicator";
import { useStudio } from "../../lib/store";
import { useProjectOverviewData } from "../../lib/v3/use-project-overview-data";
import { useOptionalWorkspaceV3 } from "../../lib/v3/workspace-context";
import { ProgressBar } from "../ui/ProgressBar";
import { StatusDot } from "../ui/StatusDot";
import { IconActionButton } from "../ui/IconActionButton";
import { Menu, type MenuItem } from "../ui/Menu";
import { useScrollFeather } from "../../lib/use-scroll-feather";
import { formatLiveActivityHeadline } from "../../lib/worker-stream-presenter";
import { StudioIcon } from "../icons";
import { WorkerLiveChatPanel } from "../WorkerLiveChatPanel";
import {
  resolveWorkerResumeCapability,
  WORKER_CHAT_SEND_INTERRUPT,
  type WorkerLogsResponseCompat,
  type WorkerResumeCapability,
} from "../../lib/use-worker-live-session";
import {
  formatJobDurationLabel,
  isJobCurrentlyActive,
  ManualHandoffForm,
  useProjectTaskData,
  useResolvedDockProject,
} from "./execution-pane-shared";
import { useRegisterRightDockShell } from "./RightDockShellBridge";

export function ProjectOverviewRightDockPane({
  tab,
  payload,
  openPane,
  updateTab,
  closeTab,
  closeDock,
  isMobileViewport,
}: RightDockPaneRenderContext<ProjectOverviewPanePayload>) {
  const {
    dagByProject,
    openProjectView,
    openWorkerLiveSession,
    isCompletedJobUnread,
    bumpProjectDispatchVersion,
    sendShortcut,
    skills,
  } = useStudio();
  const { projectId, project } = useResolvedDockProject(payload.projectId);
  const {
    dispatchState,
    sortedJobs,
    ticketById,
    mergeByTicketId,
    loadState,
  } = useProjectTaskData(projectId);
  const overviewData = useProjectOverviewData(projectId);
  const v3 = useOptionalWorkspaceV3();
  const { scrollRef } = useScrollFeather<HTMLDivElement>();

  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);
  const [logs, setLogs] = useState<WorkerLogEntry[]>([]);
  const [streamEntries, setStreamEntries] = useState<WorkerStreamEntry[]>([]);
  const [inlineCapByJobId, setInlineCapByJobId] = useState<
    Record<string, { canSendMessage: boolean | null; sendMode: WorkerResumeCapability["sendMode"] | null; cannotSendReason: string | null }>
  >({});
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [draftText, setDraftText] = useState("");
  const [sending, setSending] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [compacting, setCompacting] = useState(false);
  const [reflecting, setReflecting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [handoffTargetId, setHandoffTargetId] = useState<string | null>(null);
  const [workerMenuJobId, setWorkerMenuJobId] = useState<string | null>(null);
  const workerMenuRefs = useMemo(() => new Map<string, { current: HTMLButtonElement | null }>(), []);

  useEffect(() => {
    if (tab.title && tab.title !== "运行中控台" && project?.name && tab.title === project.name) {
      updateTab({ title: "运行中控台" });
    }
  }, [project?.name, tab.title, updateTab]);

  const loadWorkerLogs = useCallback(
    async (jobId: string) => {
      if (!projectId || typeof api.getDispatchWorkerLogs !== "function") return;
      setLoadingLogs(true);
      try {
        const res = (await api.getDispatchWorkerLogs(projectId, jobId)) as WorkerLogsResponseCompat;
        setLogs(res.messages ?? []);
        setStreamEntries(res.entries ?? []);
        setInlineCapByJobId((prev) => ({
          ...prev,
          [jobId]: {
            canSendMessage:
              typeof res.canSendMessage === "boolean" ? res.canSendMessage : null,
            sendMode:
              res.sendMode === "live" ||
              res.sendMode === "reopen_session" ||
              res.sendMode === "readonly"
                ? res.sendMode
                : null,
            cannotSendReason: res.cannotSendReason ?? null,
          },
        }));
      } catch {
        // ignore
      } finally {
        setLoadingLogs(false);
      }
    },
    [projectId],
  );

  const handleToggleExpand = (job: WorkerJob) => {
    setExpandedJobId((prev) => {
      const next = prev === job.id ? null : job.id;
      if (next) void loadWorkerLogs(next);
      return next;
    });
  };

  const currentTaskJobs = useMemo(
    () =>
      selectCurrentTaskJobs(sortedJobs, {
        selectedCapsuleId: payload.capsuleMessageId ?? null,
        ticketById,
        mergeByTicketId,
      }),
    [mergeByTicketId, payload.capsuleMessageId, sortedJobs, ticketById],
  );
  const dagTasks = projectId ? (dagByProject?.[projectId]?.tasks ?? []) : [];
  const doneJobCount = sortedJobs.filter((j) => j.status === "done").length;
  const doneDagCount = dagTasks.filter(
    (t) => t.status === "done" || t.status === "cancelled",
  ).length;
  const totalCount = sortedJobs.length + dagTasks.length;
  const doneCount = doneJobCount + doneDagCount;
  const progressPct =
    totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
  const activeCount = currentTaskJobs.filter((job) =>
    isJobCurrentlyActive(job, { ticketById, mergeByTicketId }),
  ).length;

  const handleCompact = async () => {
    if (!projectId || compacting || typeof api.compactProjectHistory !== "function") {
      return;
    }
    setCompacting(true);
    setActionError(null);
    try {
      await api.compactProjectHistory(projectId);
      await loadState();
      bumpProjectDispatchVersion(projectId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "压缩记忆失败");
    } finally {
      setCompacting(false);
    }
  };

  const handleReflect = async () => {
    if (
      !projectId ||
      reflecting ||
      typeof api.reflectProjectEvolution !== "function"
    ) {
      return;
    }
    setReflecting(true);
    setActionError(null);
    try {
      await api.reflectProjectEvolution(projectId, { triggerKind: "manual" });
      await loadState();
      bumpProjectDispatchVersion(projectId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "触发复盘失败");
    } finally {
      setReflecting(false);
    }
  };

  useRegisterRightDockShell(tab.id, {
    openInMain: projectId
      ? {
          label: "进入任务看板",
          onClick: () => {
            if (v3?.enterProjectBoard) {
              v3.enterProjectBoard(projectId, {
                view: "kanban",
                navigationMode: "drill",
              });
            } else {
              openProjectView(projectId, "board", { navigationMode: "drill" });
            }
            closeTab();
          },
        }
      : null,
    onRefresh: () => void loadState(),
    refreshing: false,
    overflowItems: [
      {
        id: "open-trace",
        label: "协作轨迹",
        icon: "network",
        onSelect: () =>
          openPane({
            kind: "trace",
            payload: {
              projectId,
              capsuleMessageId: payload.capsuleMessageId ?? null,
            },
            fromRightDock: true,
          }),
      },
      {
        id: "compact-memory",
        label: compacting ? "压缩记忆中…" : "压缩项目记忆",
        icon: "retry",
        disabled: compacting || !projectId,
        testId: "compact-history-button",
        onSelect: () => void handleCompact(),
      },
      {
        id: "reflect-evolution",
        label: reflecting ? "复盘中…" : "触发复盘进化",
        icon: "sparkles",
        disabled: reflecting || !projectId,
        testId: "trigger-reflect-button",
        onSelect: () => void handleReflect(),
      },
      {
        id: "open-preview",
        label: "试玩预览",
        icon: "play",
        disabled: !projectId,
        onSelect: () =>
          openPane({
            kind: "game_preview",
            payload: { projectId },
            fromRightDock: true,
          }),
      },
    ],
  });

  const resolvedMilestonePct =
    overviewData.workItems.length > 0
      ? overviewData.milestone.progressPct
      : progressPct;
  const resolvedMilestoneTitle =
    overviewData.workItems.length > 0
      ? overviewData.milestone.title
      : "当前项目进度";

  return (
    <div
      ref={scrollRef}
      data-testid="right-dock-project-overview-pane"
      className="gs-stack-section flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather p-3.5 bg-[var(--page-canvas,var(--gs-surface))]"
    >
      {actionError && (
        <div className="gs-callout gs-callout-danger rounded-xl px-3 py-2 text-[12px]">
          {actionError}
        </div>
      )}

      {/* Single unified milestone & progress card (merged duplicate strips) */}
      <div
        data-testid="dock-overview-milestone-summary"
        className="rounded-[10px] gs-ring-hairline bg-[var(--surface,var(--gs-card))] p-3 space-y-2 text-[12px]"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[var(--foreground,var(--gs-text-strong))]">
            <StatusDot
              tone={overviewData.milestone.isFallback ? "neutral" : "accent"}
              size={6}
            />
            <span className="truncate">{resolvedMilestoneTitle}</span>
          </span>
          <span className="shrink-0 tabular-nums font-semibold text-[var(--foreground,var(--gs-text-strong))]">
            {resolvedMilestonePct}%
          </span>
        </div>
        <ProgressBar
          value={resolvedMilestonePct}
          size="sm"
          tone="accent"
          label={resolvedMilestoneTitle}
        />
        <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
          <span>
            {overviewData.workItems.length > 0
              ? `已完成 ${overviewData.milestone.doneCount}/${overviewData.milestone.totalCount} 项（加权）`
              : `已完成 ${doneCount}/${totalCount} 项`}
          </span>
          <span>
            待拍板 {overviewData.statusCounts.needs_you} · 阻塞 {overviewData.statusCounts.waiting_blocked}
            {dispatchState?.metrics
              ? ` · $${(dispatchState.metrics.totalCostUsd ?? 0).toFixed(2)}`
              : ""}
          </span>
        </div>
      </div>

      {/* Job / worker cards (single row click -> worker_session, tail ⋯ menu replaces 7 buttons) */}
      {currentTaskJobs.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-10 px-4 text-center space-y-2">
          <StudioIcon name="cpu" size="md" tone="muted" strokeWidth={1.5} />
          <div className="space-y-1">
            <div className="text-[13px] font-medium text-[var(--foreground,var(--gs-text))]">
              暂无当前任务执行记录
            </div>
            <p className="text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              当前尚未调起后台 Worker，历史记录请见「工作」视图。
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px]">
            <span
              data-testid="drawer-current-task-workers-header"
              className="gs-section-label"
            >
              当前任务 Worker
              {activeCount > 0 ? ` · ${activeCount} 活跃` : ""}
              {currentTaskJobs.length > 1 ? ` · 共 ${currentTaskJobs.length} 个` : ""}
            </span>
          </div>

          <div className="gs-stack-list">
            {currentTaskJobs.map((job, idx) => {
              const isExpanded = expandedJobId === job.id;
              const ticket = ticketById.get(job.id);
              const recovery = ticket?.recovery ?? null;
              const mergeItem = mergeByTicketId.get(job.id);
              const isActive = isJobCurrentlyActive(job, {
                ticketById,
                mergeByTicketId,
              });
              const unread =
                Boolean(projectId) &&
                (isCompletedJobUnread?.(projectId!, job) ?? false);
              const signal = resolveWorkerJobSignal(job.status, {
                unreadCompletion: unread,
                ticketStatus: ticket?.status ?? job.ticketStatus,
                dependencyProgress:
                  ticket?.dependencyProgress ?? job.dependencyProgress,
                dependencyBlocked:
                  ticket?.dependencyBlocked ?? job.dependencyBlocked,
              });
              const liveActivity = ticket?.liveActivity ?? job.liveActivity ?? null;
              const phaseHint =
                job.status === "running" || job.status === "starting"
                  ? liveActivity?.phase === "tool_running" && liveActivity.currentToolTitle
                    ? `执行工具: ${liveActivity.currentToolTitle}${liveActivity.toolCallCount > 0 ? ` · ${liveActivity.toolCallCount} 次工具` : ""}`
                    : (() => {
                        const headline = formatLiveActivityHeadline(liveActivity);
                        if (!headline) return null;
                        return liveActivity && liveActivity.toolCallCount > 0
                          ? `${headline} · ${liveActivity.toolCallCount} 次工具`
                          : headline;
                      })()
                  : null;
              const inlineCap = inlineCapByJobId[job.id];
              const resolvedCap = resolveWorkerResumeCapability({
                hasJob: true,
                loading: isExpanded && loadingLogs,
                jobStatus: job.status,
                ticketStatus: ticket?.status ?? job.ticketStatus ?? null,
                archivedAt:
                  (ticket as { archivedAt?: number | null } | undefined)?.archivedAt ??
                  (job as { archivedAt?: number | null }).archivedAt ??
                  null,
                serverCanSendMessage: inlineCap?.canSendMessage ?? null,
                serverSendMode: inlineCap?.sendMode ?? null,
                serverCannotSendReason: inlineCap?.cannotSendReason ?? null,
              });
              const canSend = resolvedCap.canSendMessage;

              let btnRef = workerMenuRefs.get(job.id);
              if (!btnRef) {
                btnRef = { current: null };
                workerMenuRefs.set(job.id, btnRef);
              }

              const menuItems: MenuItem[] = [
                {
                  id: "open-chat",
                  label: "打开 Worker 会话",
                  icon: "message",
                  testId: `drawer-open-worker-chat-${job.id}`,
                  onSelect: () =>
                    openPane({
                      kind: "worker_session",
                      payload: { projectId, jobId: job.id },
                      fromRightDock: true,
                    }),
                },
                {
                  id: "open-report",
                  label: "查看任务报告",
                  icon: "file-text",
                  onSelect: () =>
                    openPane({
                      kind: "task_report",
                      payload: {
                        projectId,
                        taskId: job.id,
                        capsuleMessageId: job.dispatchMessageId ?? null,
                      },
                      fromRightDock: true,
                    }),
                },
                {
                  id: "open-trace",
                  label: "查看协作轨迹",
                  icon: "network",
                  onSelect: () =>
                    openPane({
                      kind: "trace",
                      payload: {
                        projectId,
                        jobId: job.id,
                        capsuleMessageId: job.dispatchMessageId ?? null,
                      },
                      fromRightDock: true,
                    }),
                },
                {
                  id: "toggle-inline",
                  label: isExpanded ? "收起内联日志" : "展开内联日志",
                  icon: isExpanded ? "minimize" : "maximize",
                  onSelect: () => handleToggleExpand(job),
                },
                ...(mergeItem?.status === "needs_human" || ticket?.status === "merge_blocked"
                  ? [
                      {
                        id: "merge-approve",
                        label: "确认合入主干",
                        icon: "check-circle" as const,
                        dividerBefore: true,
                        disabled: busyAction || !projectId,
                        testId: `drawer-merge-approve-${job.id}`,
                        onSelect: () => {
                          if (!projectId) return;
                          setBusyAction(true);
                          void api
                            .approveTicketMerge(projectId, job.id)
                            .then(() => {
                              bumpProjectDispatchVersion(projectId);
                              return loadState();
                            })
                            .catch((err) =>
                              setActionError(err instanceof Error ? err.message : "确认合入失败"),
                            )
                            .finally(() => setBusyAction(false));
                        },
                      },
                      {
                        id: "merge-discard",
                        label: "废弃分支",
                        icon: "trash" as const,
                        tone: "danger" as const,
                        disabled: busyAction || !projectId,
                        testId: `drawer-merge-discard-${job.id}`,
                        onSelect: () => {
                          if (!projectId) return;
                          setBusyAction(true);
                          void api
                            .discardTicketMerge(projectId, job.id)
                            .then(() => {
                              bumpProjectDispatchVersion(projectId);
                              return loadState();
                            })
                            .catch((err) =>
                              setActionError(err instanceof Error ? err.message : "废弃分支失败"),
                            )
                            .finally(() => setBusyAction(false));
                        },
                      },
                    ]
                  : []),
                ...(Boolean(recovery) || job.status === "failed" || job.status === "stopped"
                  ? [
                      {
                        id: "retry-now",
                        label: "立即重试",
                        icon: "refresh" as const,
                        dividerBefore: true,
                        disabled: busyAction || !projectId,
                        testId: `drawer-retry-now-${job.id}`,
                        onSelect: () => {
                          if (!projectId) return;
                          setBusyAction(true);
                          void api
                            .retrySchedulingTicket(projectId, job.id)
                            .then(() => {
                              bumpProjectDispatchVersion(projectId);
                              return loadState();
                            })
                            .catch((err) =>
                              setActionError(err instanceof Error ? err.message : "立即重试工单失败"),
                            )
                            .finally(() => setBusyAction(false));
                        },
                      },
                    ]
                  : []),
                ...(job.status !== "done" && ticket?.status !== "merged"
                  ? [
                      {
                        id: "handoff",
                        label: "切换 CLI",
                        icon: "git-branch" as const,
                        disabled: busyAction,
                        testId:
                          idx === 0 || isExpanded
                            ? "drawer-manual-handoff-toggle"
                            : `drawer-manual-handoff-toggle-${job.id}`,
                        onSelect: () =>
                          setHandoffTargetId((prev) => (prev === job.id ? null : job.id)),
                      },
                    ]
                  : []),
                ...(job.status === "running" ||
                job.status === "starting" ||
                job.status === "needs_input"
                  ? [
                      {
                        id: "stop",
                        label: "停止任务",
                        icon: "stop" as const,
                        tone: "danger" as const,
                        dividerBefore: true,
                        disabled: busyAction || !projectId,
                        onSelect: () => {
                          if (!projectId) return;
                          setBusyAction(true);
                          void api
                            .stopDispatchWorker(projectId, job.id)
                            .then(() => loadState())
                            .finally(() => setBusyAction(false));
                        },
                      },
                    ]
                  : []),
              ];

              return (
                <div
                  key={job.id}
                  data-testid={`drawer-worker-card-${job.id}`}
                  data-worker-active={isActive ? "true" : "false"}
                  data-worker-expanded={isExpanded ? "true" : "false"}
                  className="gs-ring-hairline min-w-0 overflow-hidden rounded-[10px] bg-[var(--surface,var(--gs-card))] transition hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                >
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() =>
                      openPane({
                        kind: "worker_session",
                        payload: { projectId, jobId: job.id },
                        fromRightDock: true,
                      })
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        openPane({
                          kind: "worker_session",
                          payload: { projectId, jobId: job.id },
                          fromRightDock: true,
                        });
                      }
                    }}
                    className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2.5"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <StatusSignalIndicator signal={signal} showQuietIcon />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="truncate text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                            {job.taskTitle}
                          </span>
                        </div>
                        <div className="flex min-w-0 items-center gap-1.5 overflow-hidden text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                          <span>{job.roleLabel}</span>
                          <span>·</span>
                          <span className="truncate font-mono">
                            {job.agentId}
                            {formatJobDurationLabel(job) ? ` · ${formatJobDurationLabel(job)}` : ""}
                          </span>
                          {phaseHint ? (
                            <>
                              <span>·</span>
                              <span
                                data-testid={`job-live-phase-${job.id}`}
                                className="truncate"
                              >
                                {phaseHint}
                              </span>
                            </>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div
                      className="flex shrink-0 items-center gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] shrink-0">
                        {getWorkerStatusLabel(job.status)}
                      </span>
                      <IconActionButton
                        ref={(el) => {
                          btnRef!.current = el;
                        }}
                        icon="more-horizontal"
                        size="sm"
                        label="更多操作"
                        testId={`drawer-worker-more-${job.id}`}
                        active={workerMenuJobId === job.id}
                        aria-haspopup="menu"
                        aria-expanded={workerMenuJobId === job.id}
                        onClick={() =>
                          setWorkerMenuJobId((prev) => (prev === job.id ? null : job.id))
                        }
                      />
                      <Menu
                        open={workerMenuJobId === job.id}
                        items={menuItems}
                        anchorRef={btnRef}
                        align="end"
                        testId={`drawer-worker-menu-${job.id}`}
                        onClose={() => setWorkerMenuJobId(null)}
                        ignoreOutsideRefs={[btnRef]}
                      />
                    </div>
                  </div>

                  {(ticket?.branchName || mergeItem || recovery) && (
                    <div className="flex flex-wrap items-center gap-1.5 px-3 pb-2 min-w-0">
                      {ticket?.branchName && (
                        <span
                          data-testid={`job-branch-${job.id}`}
                          title={ticket.worktreePath ?? ticket.branchName}
                          className="inline-flex min-w-0 max-w-[180px] overflow-hidden items-center gap-1 font-mono text-[11px] gs-text-muted"
                        >
                          <StudioIcon name="git-branch" size="xs" className="shrink-0" />
                          <span className="truncate">{ticket.branchName}</span>
                        </span>
                      )}
                      {mergeItem && (
                        <span
                          data-testid={`job-merge-badge-${job.id}`}
                          className={`inline-flex items-center gap-1 font-mono text-[11px] shrink-0 ${
                            mergeItem.status === "needs_human"
                              ? "text-[var(--warning,var(--gs-warning))] font-medium"
                              : "text-[var(--muted-foreground,var(--gs-text-muted))]"
                          }`}
                        >
                          <StatusDot
                            tone={mergeItem.status === "needs_human" ? "warning" : "neutral"}
                            size={5}
                          />
                          <span>
                            {mergeItem.tier} · {mergeItem.status === "needs_human" ? "待人工确认" : mergeItem.status}
                          </span>
                        </span>
                      )}
                      {recovery && (
                        <span
                          data-testid={`job-recovery-badge-${job.id}`}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--warning,var(--gs-warning))] shrink-0"
                        >
                          <StatusDot tone="warning" size={5} />
                          <span>
                            {recovery.state === "waiting_network"
                              ? `等待网络恢复 · 第 ${recovery.attempt} 次`
                              : `自动自愈中 · #${recovery.attempt}`}
                          </span>
                        </span>
                      )}
                    </div>
                  )}

                  {(recovery?.reason || (job.status === "failed" && job.lastError)) && (
                    <div
                      data-testid={`job-error-summary-${job.id}`}
                      title={recovery?.reason ?? job.lastError ?? undefined}
                      className={`mx-3 mb-2 truncate text-[11px] ${
                        recovery
                          ? "text-[var(--warning,var(--gs-warning))]"
                          : "text-[var(--destructive,var(--gs-danger))]"
                      }`}
                    >
                      {recovery?.reason ?? job.lastError}
                    </div>
                  )}

                  {handoffTargetId === job.id && projectId && (
                    <div className="px-3 pb-2.5">
                      <ManualHandoffForm
                        projectId={projectId}
                        ticketId={job.id}
                        currentProviderId={ticket?.providerId ?? job.agentId}
                        onSuccess={loadState}
                        onClose={() => setHandoffTargetId(null)}
                        onError={(msg) => setActionError(msg)}
                      />
                    </div>
                  )}

                  {isExpanded && (
                    <div
                      id={`drawer-worker-detail-${job.id}`}
                      data-testid={`drawer-worker-detail-${job.id}`}
                      onClick={(e) => e.stopPropagation()}
                      className="border-t border-[var(--border,var(--gs-hairline))] p-2.5"
                    >
                      <WorkerLiveChatPanel
                        session={{
                          projectId,
                          taskTitle: job.taskTitle,
                          roleLabel: job.roleLabel,
                          jobStatus: job.status,
                          entries: streamEntries,
                          rawLogs: logs,
                          loading: loadingLogs,
                          onRefresh: () => void loadWorkerLogs(job.id),
                          liveActivity: ticket?.liveActivity ?? job.liveActivity ?? null,
                        }}
                        composer={{
                          canSendMessage: canSend,
                          cannotSendReason: resolvedCap.cannotSendReason,
                          sendMode: resolvedCap.sendMode,
                          showComposer: canSend || Boolean(job.orcaDispatchId),
                          draftText,
                          onDraftChange: setDraftText,
                          sending,
                          onSend: () => {
                            const text = draftText.trim();
                            if (!projectId || !text || sending || !canSend) return;
                            setSending(true);
                            const sendPromise =
                              typeof api.sendDispatchWorkerMessage === "function"
                                ? api.sendDispatchWorkerMessage(
                                    projectId,
                                    job.id,
                                    text,
                                    WORKER_CHAT_SEND_INTERRUPT,
                                  )
                                : api.steerDispatchWorker(
                                    projectId,
                                    job.id,
                                    text,
                                    WORKER_CHAT_SEND_INTERRUPT,
                                  );
                            void sendPromise
                              .then(() => {
                                setDraftText("");
                                bumpProjectDispatchVersion(projectId);
                                return Promise.all([loadWorkerLogs(job.id), loadState()]);
                              })
                              .finally(() => setSending(false));
                          },
                          sendShortcut,
                          skills,
                          projectEngine: project?.engineType ?? null,
                        }}
                        slots={{
                          fallbackEmptySummary: job.resultSummary ?? null,
                        }}
                        ui={{
                          compact: true,
                          embedded: true,
                          hideHeaderContext: true,
                          variant: "drawer",
                          onExpandFocused: () =>
                            openPane({
                              kind: "worker_session",
                              payload: { projectId, jobId: job.id },
                              fromRightDock: true,
                            }),
                          onOpenInCanvas: projectId
                            ? () => {
                                openWorkerLiveSession(job.id, {
                                  projectId,
                                  target: "center",
                                });
                                if (isMobileViewport) closeDock();
                              }
                            : undefined,
                        }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
