import { useEffect, useMemo, useRef, useState } from "react";
import {
  EXECUTION_PHASE_META,
  deriveExecutionPhaseFromLegacy,
} from "@gamestudio/protocol";
import { api, type WorkerJob } from "../../../../lib/api";
import type { MemberAgentRecord } from "../../../../lib/api-v3/member-agents";
import { formatElapsedCompact } from "../../../../lib/dispatch-turn-status";
import { mobileNavStackActions } from "../../../../lib/mobile-navigation";
import { useOptionalRightDockActions } from "../../../../lib/right-dock";
import { useOptionalStudio } from "../../../../lib/store";
import { useWorkerLiveSession } from "../../../../lib/use-worker-live-session";
import { useSwipeDismissKeyboard } from "../../../../lib/v3/use-swipe-dismiss-keyboard";
import { StudioIcon } from "../../../icons";
import { WorkerLiveChatPanel } from "../../../WorkerLiveChatPanel";
import { UnifiedChatHeader } from "../../../chat/UnifiedChatHeader";
import { useMenuTrigger, type MenuItem } from "../../../ui/Menu";
import { StatusDot } from "../../../ui/StatusDot";

/** Merges dispatch Worker jobs with personal AI Agent records for live session rendering. */
export function mergeWorkerJobsWithMemberAgents(
  projectId: string,
  jobs: ReadonlyArray<WorkerJob>,
  memberAgentsByMemberId: Readonly<Record<string, ReadonlyArray<MemberAgentRecord> | undefined>>,
): WorkerJob[] {
  const out: WorkerJob[] = [...jobs];
  const seen = new Set(jobs.map((j) => j.id));
  for (const agentList of Object.values(memberAgentsByMemberId)) {
    if (!agentList) continue;
    for (const agent of agentList) {
      if (!agent.ticketId || seen.has(agent.ticketId)) continue;
      seen.add(agent.ticketId);
      out.push({
        id: agent.ticketId,
        projectId,
        dispatchMessageId: null,
        orcaDispatchId: null,
        taskTitle: agent.title,
        roleLabel: agent.roleLabel,
        agentId: agent.providerId,
        modelId: agent.modelId,
        worktreeMode: "git_worktree",
        skillIds: [],
        specMd: "",
        status: agent.status,
        ownerMemberId: agent.ownerMemberId,
        liveActivity: agent.liveActivity,
        recovery: agent.recovery ?? null,
        telemetry: agent.telemetry ?? null,
        errorCategory: agent.errorCategory ?? null,
        errorSummary: agent.errorSummary ?? null,
        workspaceMode: agent.workspaceMode ?? null,
        createdAt: agent.createdAt,
        updatedAt: agent.updatedAt,
        finishedAt: agent.endedAt,
        archivedAt: agent.archivedAt,
      } as unknown as WorkerJob);
    }
  }
  return out;
}

export interface MobileWorkerLiveViewProps {
  projectId: string;
  projectName?: string;
  jobId: string;
  jobs: WorkerJob[];
  onBack: () => void;
  backLabel?: string;
  onRefresh?: () => Promise<void> | void;
}

/**
 * Full-screen mobile concurrent Worker / personal AI Agent live execution stream.
 * Syncs `mobileNavStackActions.setWorkerSessionOpen` so the bottom tab bar stays hidden.
 */
export function MobileWorkerLiveView({
  projectId,
  projectName,
  jobId,
  jobs,
  onBack,
  backLabel = "返回",
  onRefresh,
}: MobileWorkerLiveViewProps) {
  const studio = useOptionalStudio();
  const rightDock = useOptionalRightDockActions();
  const [busyAction, setBusyAction] = useState(false);
  const [showRawLogs, setShowRawLogs] = useState(false);
  const streamWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    mobileNavStackActions.setWorkerSessionOpen(true);
    return () => {
      mobileNavStackActions.setWorkerSessionOpen(false);
    };
  }, []);

  useSwipeDismissKeyboard(streamWrapRef, { enabled: true });

  const session = useWorkerLiveSession({
    projectId,
    jobId,
    surface: "center",
    jobs,
    logLimit: 240,
    subscribeWorkerStream: studio?.subscribeWorkerStream,
  });

  const {
    activeJob,
    entries,
    rawLogs,
    liveActivity,
    telemetry,
    capability,
    loading,
    draftText,
    setDraftText,
    pendingQuotes,
    setPendingQuotes,
    sending,
    error,
    setError,
    nowMs,
    effectiveStatus,
    isJobActive,
    loadLogs,
    sendMessage,
  } = session;

  const liveStoreTelemetry = studio?.executionTelemetryByTicketId?.[jobId] ?? null;
  const effectiveTelemetry =
    liveStoreTelemetry && (telemetry ?? activeJob?.telemetry)
      ? liveStoreTelemetry.updatedAt >= (telemetry ?? activeJob?.telemetry)!.updatedAt
        ? liveStoreTelemetry
        : (telemetry ?? activeJob?.telemetry ?? null)
      : (liveStoreTelemetry ?? telemetry ?? activeJob?.telemetry ?? null);
  const effectivePhase = deriveExecutionPhaseFromLegacy({
    telemetry: effectiveTelemetry,
    ticketStatus: activeJob?.ticketStatus ?? null,
    jobStatus: effectiveStatus,
    recoveryState: activeJob?.recovery?.state ?? null,
    retainedReason: activeJob?.recovery?.reason ?? activeJob?.blockedReason ?? null,
    lastError: activeJob?.lastError ?? null,
    liveActivity: liveActivity ?? activeJob?.liveActivity ?? null,
    errorCategory: activeJob?.errorCategory ?? null,
  });
  const effectivePhaseMeta = EXECUTION_PHASE_META[effectivePhase];

  const taskTitle = activeJob?.taskTitle || jobId;
  const roleLabel = activeJob?.roleLabel || "AI 助手";
  const statusText = effectivePhaseMeta.labelZh;
  const isPreMergeActive =
    ["queued", "starting", "running", "needs_input"].includes(effectiveStatus);
  const canStop = Boolean(isPreMergeActive && !busyAction);
  const canRetry = Boolean(
    (effectiveStatus === "failed" || effectiveStatus === "stopped") && !busyAction,
  );

  const startMs = activeJob?.startedAt ?? activeJob?.createdAt ?? null;
  const endMs =
    activeJob?.finishedAt ??
    (isJobActive ? nowMs : activeJob?.updatedAt ?? nowMs);
  const elapsedLabel =
    startMs !== null ? formatElapsedCompact(Math.max(0, endMs - startMs)) : null;

  const subtitleParts = [
    statusText,
    roleLabel,
    elapsedLabel,
    projectName?.trim() || null,
  ].filter(Boolean);

  const resolvedProject = useMemo(
    () => studio?.projects?.find((p) => p.id === projectId) ?? null,
    [projectId, studio?.projects],
  );

  const handleStop = async () => {
    if (busyAction) return;
    setBusyAction(true);
    setError(null);
    try {
      await api.stopDispatchWorker(projectId, jobId);
      await loadLogs();
      await onRefresh?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "停止任务失败");
    } finally {
      setBusyAction(false);
    }
  };

  const handleRetry = async () => {
    if (busyAction) return;
    setBusyAction(true);
    setError(null);
    try {
      await api.retryDispatchWorker(projectId, jobId, "incremental");
      await loadLogs();
      await onRefresh?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "重试任务失败");
    } finally {
      setBusyAction(false);
    }
  };

  const menuItems: MenuItem[] = [
    ...(canStop
      ? [
          {
            id: "stop",
            label: "停止运行",
            icon: "stop" as const,
            tone: "danger" as const,
            testId: "mobile-worker-menu-stop",
            onSelect: () => void handleStop(),
          },
        ]
      : []),
    ...(canRetry
      ? [
          {
            id: "retry",
            label: "增量续跑",
            icon: "play" as const,
            testId: "mobile-worker-menu-retry",
            onSelect: () => void handleRetry(),
          },
        ]
      : []),
    {
      id: "toggle-raw",
      label: showRawLogs ? "查看对话流" : "切换原始日志",
      icon: "terminal",
      testId: "mobile-worker-menu-raw-logs",
      onSelect: () => setShowRawLogs((v) => !v),
    },
    {
      id: "refresh",
      label: "刷新会话",
      icon: "refresh",
      testId: "mobile-worker-menu-refresh",
      onSelect: () => {
        void loadLogs();
        void onRefresh?.();
      },
    },
  ];

  const overflowMenu = useMenuTrigger({
    items: menuItems,
    ariaLabel: `${taskTitle} 操作菜单`,
    testId: "mobile-worker-live-menu",
  });

  const runtimeMetaLabel = activeJob
    ? `${activeJob.agentId ?? "acp"} · ${activeJob.effectiveModelLabel ?? activeJob.modelId ?? "默认模型"}`
    : null;

  return (
    <section
      data-testid="mobile-worker-live-view"
      data-worker-job-id={jobId}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-bg))]"
    >
      <UnifiedChatHeader
        testId="mobile-worker-live-header"
        onBack={onBack}
        backLabel={backLabel}
        showRightDockTools={false}
        leading={<StatusDot tone={effectivePhaseMeta.tone} pulse={effectivePhaseMeta.pulse} size={8} />}
        title={taskTitle}
        mobileSubtitle={subtitleParts.join(" · ")}
        actions={
          <button
            type="button"
            data-testid="mobile-worker-live-more-btn"
            aria-label="更多操作"
            {...overflowMenu.moreButtonProps}
            className="gs-icon-action-btn inline-flex h-[48px] w-[44px] shrink-0 items-center justify-center rounded-[8px] border-0 bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))]"
          >
            <StudioIcon name="more-horizontal" size="sm" strokeWidth={1.6} />
          </button>
        }
      />

      {error ? (
        <div className="shrink-0 px-3 pt-2">
          <div
            role="alert"
            data-testid="mobile-worker-live-error"
            className="gs-callout gs-callout-danger flex items-center justify-between gap-2 rounded-[10px] px-3 py-2 text-[12px]"
          >
            <span className="min-w-0 flex-1">{error}</span>
            <button
              type="button"
              aria-label="关闭错误提示"
              onClick={() => setError(null)}
              className="inline-flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded border-0 bg-transparent"
            >
              <StudioIcon name="close" size="xs" />
            </button>
          </div>
        </div>
      ) : null}

      <div ref={streamWrapRef} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <WorkerLiveChatPanel
          key={`${projectId}:${jobId}`}
          session={{
            sessionKey: `${projectId}:${jobId}`,
            projectId,
            ticketId: jobId,
            taskTitle,
            roleLabel,
            jobStatus:
              activeJob?.ticketStatus === "merge_blocked"
                ? "merge_blocked"
                : effectiveStatus,
            ticketStatus: activeJob?.ticketStatus ?? null,
            runtimeMetaLabel,
            elapsedLabel,
            showRawLogs,
            onToggleRawLogs: setShowRawLogs,
            onRefresh: () => {
              void loadLogs();
              void onRefresh?.();
            },
            entries,
            rawLogs,
            loading,
            liveActivity: liveActivity ?? activeJob?.liveActivity ?? null,
            telemetry: effectiveTelemetry,
            recoveryState: activeJob?.recovery?.state ?? null,
            retainedReason: activeJob?.recovery?.reason ?? activeJob?.blockedReason ?? null,
            lastError: activeJob?.lastError ?? null,
            errorCategory: activeJob?.errorCategory ?? null,
            workspaceMode: activeJob?.workspaceMode ?? activeJob?.worktreeMode ?? null,
            startedAt: activeJob?.startedAt ?? null,
            updatedAt: activeJob?.updatedAt ?? null,
            finishedAt: activeJob?.finishedAt ?? null,
            onRecovered: () => {
              void loadLogs();
              void onRefresh?.();
            },
          }}
          composer={{
            canSendMessage: capability.canSendMessage,
            cannotSendReason: capability.cannotSendReason,
            sendMode: capability.sendMode,
            showComposer:
              capability.canSendMessage || Boolean(activeJob?.orcaDispatchId),
            draftText,
            onDraftChange: setDraftText,
            pendingQuotes,
            onPendingQuotesChange: setPendingQuotes,
            sending,
            onSend: () => void sendMessage(),
            onStop: canStop ? () => void handleStop() : undefined,
            onSendWithQuotes: (payload) => sendMessage(payload),
            sendShortcut: studio?.sendShortcut ?? "enter",
            skills: studio?.skills ?? [],
            projectEngine: resolvedProject?.engineType ?? null,
            onRunCapabilityResult: (result) => {
              studio?.setActiveCapabilityRun?.(result);
              rightDock?.openRightDockPane({
                kind: "capability_run",
                title: result.slug || undefined,
                payload: { result },
              });
            },
          }}
          slots={{
            fallbackEmptySummary: activeJob?.resultSummary ?? null,
          }}
          ui={{
            variant: "canvas",
            hideHeaderContext: true,
          }}
        />
      </div>

      {overflowMenu.menu}
    </section>
  );
}
