import { useCallback, useEffect, useMemo, useState } from "react";
import { selectCurrentTaskJobs } from "../../lib/inspector-focus";
import {
  api,
  type WorkerJob,
  type WorkerLogEntry,
  type WorkerStreamEntry,
} from "../../lib/api";
import {
  getWorkerStatusLabel,
  getWorkerStatusTone,
} from "../../lib/inspector-ordering";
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
import { getStatusBadgeClass } from "../../lib/theme-tokens";
import { UI_HELP_COPY } from "../../lib/ui-help-copy";
import { useScrollFeather } from "../../lib/use-scroll-feather";
import { formatLiveActivityHeadline } from "../../lib/worker-stream-presenter";
import { StudioIcon } from "../icons";
import { StudioHelpTip } from "../ui/StudioHelpTip";
import { WorkerLiveChatPanel } from "../WorkerLiveChatPanel";
import {
  formatJobDurationLabel,
  formatLivePhaseLabel,
  getMergeStatusLabel,
  isJobCurrentlyActive,
  ManualHandoffForm,
  useProjectTaskData,
  useResolvedDockProject,
} from "./execution-pane-shared";

export function ProjectOverviewRightDockPane({
  payload,
  openPane,
  updateTab,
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
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [draftText, setDraftText] = useState("");
  const [sending, setSending] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [compacting, setCompacting] = useState(false);
  const [reflecting, setReflecting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [handoffTargetId, setHandoffTargetId] = useState<string | null>(null);

  useEffect(() => {
    if (project?.name) {
      updateTab({ title: project.name });
    }
  }, [project?.name, updateTab]);

  const loadWorkerLogs = useCallback(
    async (jobId: string) => {
      if (!projectId || typeof api.getDispatchWorkerLogs !== "function") return;
      setLoadingLogs(true);
      try {
        const res = await api.getDispatchWorkerLogs(projectId, jobId);
        setLogs(res.messages ?? []);
        setStreamEntries(res.entries ?? []);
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
  const dagTasks = projectId ? (dagByProject[projectId]?.tasks ?? []) : [];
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

  return (
    <div
      ref={scrollRef}
      data-testid="right-dock-project-overview-pane"
      className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather p-4 space-y-3.5 bg-[var(--gs-surface)]"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[13px] font-semibold tracking-[-0.015em] text-[var(--gs-text)] truncate">
            {project?.name ?? "项目执行概览"}
          </span>
          <span className="text-[11px] gs-text-muted shrink-0">执行概览</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() =>
              openPane({
                kind: "trace",
                payload: {
                  projectId,
                  capsuleMessageId: payload.capsuleMessageId ?? null,
                },
              })
            }
            className="gs-btn-ghost inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-medium"
          >
            <StudioIcon name="network" size="xs" />
            <span>协作轨迹</span>
          </button>
          <button
            type="button"
            aria-label="刷新项目执行状态"
            onClick={() => void loadState()}
            className="gs-icon-btn rounded-md p-1 gs-text-muted hover:text-[var(--gs-text)]"
          >
            <StudioIcon name="refresh" size="xs" />
          </button>
        </div>
      </div>

      {actionError && (
        <div className="gs-callout gs-callout-danger rounded-xl px-3 py-2 text-xs">
          {actionError}
        </div>
      )}

      {/* Shared v3 milestone summary synced with ProjectOverviewHome */}
      {!overviewData.loading || overviewData.workItems.length > 0 ? (
        <div
          data-testid="dock-overview-milestone-summary"
          className="rounded-[10px] border border-[var(--gs-border)] bg-[var(--gs-card,var(--gs-surface-elevated))] p-3 space-y-2 text-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[var(--gs-text-strong)]">
              <StatusDot
                tone={overviewData.milestone.isFallback ? "neutral" : "accent"}
                size={6}
              />
              <span className="truncate">{overviewData.milestone.title}</span>
            </span>
            <span className="shrink-0 tabular-nums font-semibold text-[var(--gs-text-strong)]">
              {overviewData.milestone.progressPct}%
            </span>
          </div>
          <ProgressBar
            value={overviewData.milestone.progressPct}
            size="sm"
            tone="accent"
            label={overviewData.milestone.title}
          />
          <div className="flex items-center justify-between text-[11px] tabular-nums text-[var(--gs-text-muted)]">
            <span>
              {overviewData.milestone.doneCount} 项已完成 · 共 {overviewData.milestone.totalCount} 项
            </span>
            <span>
              待拍板 {overviewData.statusCounts.needs_you} · 阻塞/等待 {overviewData.statusCounts.waiting_blocked}
            </span>
          </div>
        </div>
      ) : null}

      {/* Project progress & memory strip */}
      <div
        data-testid="project-progress-strip"
        className="gs-card rounded-2xl border p-3 space-y-2.5 text-xs"
      >
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold tracking-[-0.01em] tabular-nums text-[var(--gs-text)]">
              项目进度 {progressPct}% ({doneCount}/{totalCount})
            </span>
            {dispatchState?.metrics && (
              <span className="text-[10.5px] gs-text-muted tabular-nums">
                ${(dispatchState.metrics.totalCostUsd ?? 0).toFixed(4)} · 压缩{" "}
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
              disabled={compacting}
              onClick={() => void handleCompact()}
              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10.5px] font-medium disabled:opacity-50"
            >
              <StudioIcon name="retry" size="xs" tone="muted" />
              <span>{compacting ? "压缩中…" : "压缩记忆"}</span>
            </button>
            <StudioHelpTip
              testId="drawer-compact-help"
              title={UI_HELP_COPY.compactContext.title}
              content={UI_HELP_COPY.compactContext.body}
            />
            <button
              type="button"
              data-testid="trigger-reflect-button"
              disabled={reflecting}
              onClick={() => void handleReflect()}
              className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10.5px] font-medium disabled:opacity-50"
            >
              <StudioIcon name="sparkles" size="xs" tone="muted" />
              <span>{reflecting ? "复盘中…" : "复盘进化"}</span>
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
                if (v3?.enterProjectBoard) {
                  v3.enterProjectBoard(projectId, {
                    view: "kanban",
                    navigationMode: "drill",
                  });
                } else {
                  openProjectView(projectId, "overview", { navigationMode: "drill" });
                }
                if (isMobileViewport) closeDock();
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

      {/* Job / worker cards */}
      {currentTaskJobs.length === 0 ? (
        <div className="gs-empty-state gs-stack-section space-y-2.5">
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
              const tone = getWorkerStatusTone(job.status);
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
              const phaseHint =
                job.status === "running" || job.status === "starting"
                  ? formatLiveActivityHeadline(
                      ticket?.liveActivity ?? job.liveActivity ?? null,
                    )
                  : null;
              const canSend = [
                "queued",
                "starting",
                "running",
                "needs_input",
                "waiting_human",
                "ready_to_merge",
                "merging",
                "merge_blocked",
              ].includes(job.status ?? ticket?.status ?? "");

              return (
                <div
                  key={job.id}
                  data-testid={`drawer-worker-card-${job.id}`}
                  data-worker-active={isActive ? "true" : "false"}
                  data-worker-expanded={isExpanded ? "true" : "false"}
                  onClick={() => handleToggleExpand(job)}
                  className={`gs-card gs-card-interactive min-w-0 overflow-hidden cursor-pointer rounded-xl border p-3 transition space-y-2 ${
                    isExpanded
                      ? "border-[var(--gs-accent)] bg-[var(--gs-surface-elevated)]"
                      : "hover:border-[var(--gs-border-strong)]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="flex flex-1 items-center gap-1.5 min-w-0 overflow-hidden">
                      <StatusSignalIndicator signal={signal} showQuietIcon />
                      {(isActive || idx === 0) && (
                        <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[9.5px] shrink-0">
                          {isActive ? "当前活动" : "最新"}
                        </span>
                      )}
                      <span className="rounded-md bg-[var(--gs-surface-subtle)] border border-[var(--gs-hairline)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--gs-text-secondary)] shrink min-w-0 max-w-[110px] truncate">
                        {job.roleLabel}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-xs font-semibold text-[var(--gs-text)]">
                        {job.taskTitle}
                      </span>
                    </div>
                    <span
                      className={`${getStatusBadgeClass(tone)} px-1.5 py-0.5 text-[10px] shrink-0`}
                    >
                      {getWorkerStatusLabel(job.status)}
                    </span>
                  </div>

                  {(ticket?.branchName || mergeItem || recovery || phaseHint) && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                      {recovery && (
                        <span
                          data-testid={`job-recovery-badge-${job.id}`}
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
                            className="gs-badge gs-badge-neutral px-1.5 py-0.5 truncate max-w-[260px]"
                          >
                            {formatLivePhaseLabel(ticket.liveActivity)}
                            {ticket.liveActivity.toolCallCount > 0
                              ? ` · ${ticket.liveActivity.toolCallCount} 次工具`
                              : ""}
                          </span>
                        )}
                      {ticket?.branchName && (
                        <span
                          data-testid={`job-branch-${job.id}`}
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
                          {mergeItem.tier} · {getMergeStatusLabel(mergeItem.status)}
                        </span>
                      )}
                    </div>
                  )}

                  {(recovery?.reason ||
                    (job.status === "failed" && job.lastError)) && (
                    <div
                      data-testid={`job-error-summary-${job.id}`}
                      title={recovery?.reason ?? job.lastError ?? undefined}
                      className={`truncate text-[11px] ${
                        recovery
                          ? "gs-status-text-warning"
                          : "gs-status-text-danger"
                      }`}
                    >
                      {recovery?.reason ?? job.lastError}
                    </div>
                  )}

                  {(mergeItem?.status === "needs_human" ||
                    ticket?.status === "merge_blocked") && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        data-testid={`drawer-merge-approve-${job.id}`}
                        disabled={busyAction}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!projectId) return;
                          setBusyAction(true);
                          void api
                            .approveTicketMerge(projectId, job.id)
                            .then(() => {
                              bumpProjectDispatchVersion(projectId);
                              return loadState();
                            })
                            .catch((err) =>
                              setActionError(
                                err instanceof Error ? err.message : "确认合入失败",
                              ),
                            )
                            .finally(() => setBusyAction(false));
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
                          if (!projectId) return;
                          setBusyAction(true);
                          void api
                            .discardTicketMerge(projectId, job.id)
                            .then(() => {
                              bumpProjectDispatchVersion(projectId);
                              return loadState();
                            })
                            .catch((err) =>
                              setActionError(
                                err instanceof Error ? err.message : "废弃分支失败",
                              ),
                            )
                            .finally(() => setBusyAction(false));
                        }}
                        className="gs-btn-danger inline-flex items-center rounded-lg px-2 py-0.5 text-[10px] font-medium disabled:opacity-50 transition"
                      >
                        废弃分支
                      </button>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10.5px] gs-text-muted pt-0.5">
                    <span className="truncate font-mono">
                      {job.agentId} ·{" "}
                      {job.effectiveModelLabel ?? job.modelId ?? "默认模型"}
                      {formatJobDurationLabel(job)
                        ? ` · ${formatJobDurationLabel(job)}`
                        : ""}
                    </span>
                    <div className="flex flex-wrap items-center gap-1 shrink-0">
                      <button
                        type="button"
                        data-testid={`drawer-open-worker-chat-${job.id}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          openPane({
                            kind: "worker_session",
                            singletonKey: `worker:${job.id}`,
                            title: job.taskTitle,
                            payload: { projectId, jobId: job.id },
                          });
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
                          openPane({
                            kind: "task_report",
                            singletonKey: `report:${job.id}`,
                            title: job.taskTitle,
                            payload: {
                              projectId,
                              taskId: job.id,
                              capsuleMessageId: job.dispatchMessageId ?? null,
                            },
                          });
                        }}
                        className="gs-btn-ghost rounded-md border px-1.5 py-0.5 text-[10px] font-medium"
                      >
                        报告
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openPane({
                            kind: "trace",
                            payload: {
                              projectId,
                              jobId: job.id,
                              capsuleMessageId: job.dispatchMessageId ?? null,
                            },
                          });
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
                            if (!projectId) return;
                            setBusyAction(true);
                            void api
                              .retrySchedulingTicket(projectId, job.id)
                              .then(() => {
                                bumpProjectDispatchVersion(projectId);
                                return loadState();
                              })
                              .catch((err) =>
                                setActionError(
                                  err instanceof Error
                                    ? err.message
                                    : "立即重试工单失败",
                                ),
                              )
                              .finally(() => setBusyAction(false));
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
                            if (!projectId) return;
                            setBusyAction(true);
                            void api
                              .stopDispatchWorker(projectId, job.id)
                              .then(() => loadState())
                              .finally(() => setBusyAction(false));
                          }}
                          className="gs-btn-danger inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[10px] font-medium"
                        >
                          <StudioIcon name="stop" size="xs" />
                          <span>停止</span>
                        </button>
                      )}
                      {job.status !== "done" && ticket?.status !== "merged" && (
                        <button
                          type="button"
                          data-testid={
                            idx === 0 || isExpanded
                              ? "drawer-manual-handoff-toggle"
                              : `drawer-manual-handoff-toggle-${job.id}`
                          }
                          disabled={busyAction}
                          onClick={(e) => {
                            e.stopPropagation();
                            setHandoffTargetId((prev) =>
                              prev === job.id ? null : job.id,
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
                  {handoffTargetId === job.id && projectId && (
                    <ManualHandoffForm
                      projectId={projectId}
                      ticketId={job.id}
                      currentProviderId={ticket?.providerId ?? job.agentId}
                      onSuccess={loadState}
                      onClose={() => setHandoffTargetId(null)}
                      onError={(msg) => setActionError(msg)}
                    />
                  )}

                  <div className="border-t border-[var(--gs-hairline)] pt-1.5">
                    <button
                      type="button"
                      data-testid={`drawer-worker-detail-toggle-${job.id}`}
                      aria-expanded={isExpanded}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleToggleExpand(job);
                      }}
                      className="gs-btn-ghost flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-[11px] font-medium text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)]"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <StudioIcon
                          name={isExpanded ? "chevron-down" : "chevron-right"}
                          size="xs"
                        />
                        <span>
                          {isExpanded ? "收起 Worker 详情" : "查看 Worker 详情"}
                        </span>
                      </span>
                      {!isExpanded && phaseHint && (
                        <span className="min-w-0 truncate text-[10px] gs-text-muted">
                          {phaseHint}
                        </span>
                      )}
                    </button>
                  </div>

                  {isExpanded && (
                    <div
                      id={`drawer-worker-detail-${job.id}`}
                      data-testid={`drawer-worker-detail-${job.id}`}
                      onClick={(e) => e.stopPropagation()}
                      className="pt-1"
                    >
                      <WorkerLiveChatPanel
                        projectId={projectId}
                        taskTitle={job.taskTitle}
                        roleLabel={job.roleLabel}
                        jobStatus={job.status}
                        entries={streamEntries}
                        rawLogs={logs}
                        loading={loadingLogs}
                        onRefresh={() => void loadWorkerLogs(job.id)}
                        liveActivity={
                          ticket?.liveActivity ?? job.liveActivity ?? null
                        }
                        canSendMessage={canSend}
                        cannotSendReason={null}
                        showComposer={canSend || Boolean(job.orcaDispatchId)}
                        draftText={draftText}
                        onDraftChange={setDraftText}
                        sending={sending}
                        onSend={() => {
                          if (!projectId || !draftText.trim() || sending) return;
                          setSending(true);
                          void api
                            .steerDispatchWorker(projectId, job.id, draftText.trim())
                            .then(() => {
                              setDraftText("");
                              return loadWorkerLogs(job.id);
                            })
                            .finally(() => setSending(false));
                        }}
                        fallbackEmptySummary={job.resultSummary ?? null}
                        compact
                        embedded
                        hideHeaderContext
                        variant="drawer"
                        onExpandFocused={() =>
                          openPane({
                            kind: "worker_session",
                            singletonKey: `worker:${job.id}`,
                            title: job.taskTitle,
                            payload: { projectId, jobId: job.id },
                          })
                        }
                        onOpenInCanvas={
                          projectId
                            ? () =>
                                openWorkerLiveSession(job.id, {
                                  projectId,
                                  target: "center",
                                })
                            : undefined
                        }
                        sendShortcut={sendShortcut}
                        skills={skills}
                        projectEngine={project?.engineType ?? null}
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
