import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StudioIcon } from "./icons";
import { IconActionButton } from "./ui/IconActionButton";
import { RightDockUtilityCluster } from "./right-dock/RightDockUtilityCluster";
import { WorkerLiveChatPanel } from "./WorkerLiveChatPanel";
import { WorkerSessionBreadcrumb } from "./WorkerSessionBreadcrumb";
import {
  api,
  ApiError,
  formatFriendlyApiError,
  isUnauthorizedApiError,
  trySilentLocalDesktopReauth,
  type DiscoveredProviderInfo,
  type WorkerJob,
  type WorkerSessionSummary,
} from "../lib/api";
import { formatElapsedCompact } from "../lib/dispatch-turn-status";
import {
  useStudio,
  type ActiveWorkerSessionHeaderActions,
} from "../lib/store";
import { useWorkerLiveSession } from "../lib/use-worker-live-session";
import { clearProjectOverviewCache, useProjectOverviewData } from "../lib/v3/use-project-overview-data";
import { invalidateScopedWorkItemsCache } from "../lib/v3/use-scoped-work-items";
import { useOptionalWorkspaceV3 } from "../lib/v3/workspace-context";
import { resolveWorkerBreadcrumbTarget } from "../lib/worker-session-breadcrumb";
import {
  consolidateWorkerSessions,
  resolveEffectiveSessionStartMs,
} from "../lib/worker-session-consolidation";

const EMPTY_WORKER_SESSIONS: WorkerSessionSummary[] = [];

export interface ProjectWorkerLiveSessionViewProps {
  projectId: string;
  projectName?: string;
  jobId: string;
  jobs: WorkerJob[];
  onRefreshDispatch?: () => Promise<void> | void;
  onStopJob?: (jobId: string) => Promise<void> | void;
  onRetryJob?: (
    jobId: string,
    mode: "incremental" | "escalate_t3" | "rollback_fresh",
  ) => Promise<void> | void;
}

export function ProjectWorkerLiveSessionView({
  projectId,
  projectName,
  jobId,
  jobs,
  onRefreshDispatch,
  onStopJob,
  onRetryJob,
}: ProjectWorkerLiveSessionViewProps) {
  const {
    projects,
    currentMemberId,
    skills,
    runtimeStatus,
    studioSettings,
    sendShortcut,
    workerSessionReturnView,
    navigationBackTarget,
    goBackNavigation,
    openProjectView,
    openWorkerLiveSession,
    closeWorkerLiveSession,
    openWorkItem,
    openRightDockPane,
    openExecutionDrawer,
    setActiveCapabilityRun,
    bumpProjectDispatchVersion,
    bumpWorkItemsVersion,
    subscribeWorkerStream,
    setActiveWorkerSessionHeader,
  } = useStudio();
  const v3 = useOptionalWorkspaceV3();
  const overviewData = useProjectOverviewData(projectId, { includeSecondary: false });

  const [busyAction, setBusyAction] = useState(false);
  const [linkingBusy, setLinkingBusy] = useState(false);
  const [discoveredProviders, setDiscoveredProviders] = useState<
    DiscoveredProviderInfo[]
  >([]);
  const [switchingModel, setSwitchingModel] = useState(false);

  const session = useWorkerLiveSession({
    projectId,
    jobId,
    surface: "center",
    jobs,
    logLimit: 240,
    subscribeWorkerStream,
  });
  const {
    activeJob,
    workers,
    selectedAssignmentId,
    setSelectedAssignmentId,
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

  const resolvedProject = useMemo(
    () => projects?.find((p) => p.id === projectId) ?? null,
    [projects, projectId],
  );
  const resolvedProjectName = useMemo(
    () =>
      projectName?.trim() ||
      resolvedProject?.name ||
      "项目",
    [projectName, resolvedProject],
  );

  const availableProviders = useMemo(() => {
    const byId = new Map<string, DiscoveredProviderInfo>();
    for (const p of discoveredProviders) {
      byId.set(p.id, p);
    }
    for (const p of runtimeStatus?.providers ?? []) {
      if (!byId.has(p.id)) {
        byId.set(p.id, p);
      }
    }
    if (activeJob?.agentId && !byId.has(activeJob.agentId)) {
      byId.set(activeJob.agentId, {
        id: activeJob.agentId,
        displayName: activeJob.agentId,
        available: true,
        resolvedPath: null,
        version: null,
        supportsHttpMcp: true,
        supportsStdioMcp: true,
        models: [],
      });
    }
    return Array.from(byId.values());
  }, [discoveredProviders, runtimeStatus?.providers, activeJob?.agentId]);

  const ensureProvidersLoaded = useCallback(() => {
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

  const activeSiblingJobs = useMemo(
    () =>
      jobs
        .filter((j) =>
          ["running", "starting", "queued", "needs_input"].includes(j.status),
        )
        .map((j) => ({
          id: j.id,
          roleLabel: j.roleLabel,
          taskTitle: j.taskTitle,
          status: j.status,
        })),
    [jobs],
  );

  const canSwitchModel =
    Boolean(activeJob) &&
    !["merged", "ready_to_merge", "merging"].includes(effectiveStatus ?? "") &&
    !["merged", "ready_to_merge", "merging"].includes(
      activeJob?.ticketStatus ?? "",
    );
  const effectiveLiveActivityPre = liveActivity ?? activeJob?.liveActivity ?? null;
  const isMergingStage =
    ["ready_to_merge", "merging"].includes(effectiveStatus) ||
    Boolean(
      effectiveLiveActivityPre?.currentToolTitle &&
        (effectiveLiveActivityPre.currentToolTitle.startsWith("合并") ||
          effectiveLiveActivityPre.currentToolTitle.startsWith("L1 ")),
    );
  const isPreMergeActive =
    ["queued", "starting", "running", "needs_input"].includes(effectiveStatus) &&
    !isMergingStage;

  const effectiveWorkers = useMemo(
    () =>
      consolidateWorkerSessions(
        workers.length > 0
          ? workers
          : activeJob?.workerSessions ?? EMPTY_WORKER_SESSIONS,
      ),
    [workers, activeJob?.workerSessions],
  );
  const effectiveLiveActivity = liveActivity ?? activeJob?.liveActivity ?? null;
  const effectiveCanSendMessage = capability.canSendMessage;
  const effectiveSendMode = capability.sendMode;
  const cannotSendReason = capability.cannotSendReason;

  const handleSwitchModel = useCallback(
    async (target: {
      mode?: "manual" | "auto";
      providerId: string;
      modelId: string;
      modelEffort: string;
    }) => {
      if (!projectId || !jobId || switchingModel) {
        return;
      }
      setSwitchingModel(true);
      setError(null);
      try {
        const res =
          target.mode === "auto"
            ? await api.manualHandoffTicket(projectId, jobId, {
                mode: "auto",
              })
            : await api.manualHandoffTicket(projectId, jobId, {
                mode: "manual",
                providerId: target.providerId,
                modelId: target.modelId,
                modelEffort: target.modelEffort,
              });
        await Promise.all([loadLogs(), onRefreshDispatch?.()]);
        bumpProjectDispatchVersion?.(projectId);
        return {
          switchMode: res.switchMode ?? null,
          sessionPreserved: res.sessionPreserved,
        };
      } catch (err) {
        setError(
          err instanceof ApiError && err.status === 401
            ? "本机连接凭证已失效，点击重新连接即可恢复"
            : formatFriendlyApiError(err, "切换 Worker 模型失败"),
        );
        throw err;
      } finally {
        setSwitchingModel(false);
      }
    },
    [
      projectId,
      jobId,
      switchingModel,
      loadLogs,
      onRefreshDispatch,
      bumpProjectDispatchVersion,
    ],
  );

  const handleDockRight = useCallback(() => {
    closeWorkerLiveSession();
    if (typeof openRightDockPane === "function") {
      openRightDockPane({
        kind: "worker_session",
        singletonKey: `worker:${jobId}`,
        payload: { projectId, jobId },
      });
      return;
    }
    openExecutionDrawer(
      "workers",
      jobId,
      activeJob?.dispatchMessageId ?? null,
      projectId,
      "project",
    );
  }, [
    activeJob?.dispatchMessageId,
    closeWorkerLiveSession,
    jobId,
    openRightDockPane,
    openExecutionDrawer,
    projectId,
  ]);

  const canStop = Boolean(activeJob && isPreMergeActive && onStopJob);
  const canRetry = Boolean(
    (effectiveStatus === "failed" || effectiveStatus === "stopped") &&
      onRetryJob,
  );

  const headerActionsRef = useRef<ActiveWorkerSessionHeaderActions>({
    onSelectAssignment: () => undefined,
    onDockRight: () => undefined,
  });
  headerActionsRef.current = {
    onSelectAssignment: (assignmentId) => setSelectedAssignmentId(assignmentId),
    onStop: canStop
      ? async () => {
          setBusyAction(true);
          try {
            await onStopJob?.(jobId);
            await onRefreshDispatch?.();
            await loadLogs();
          } finally {
            setBusyAction(false);
          }
        }
      : undefined,
    onRetry: canRetry
      ? async () => {
          setBusyAction(true);
          try {
            await onRetryJob?.(jobId, "incremental");
            await onRefreshDispatch?.();
            await loadLogs();
          } finally {
            setBusyAction(false);
          }
        }
      : undefined,
    onDockRight: handleDockRight,
  };

  const taskTitle = activeJob?.taskTitle ?? jobId;
  const roleLabel = activeJob?.roleLabel ?? "Worker";
  const projectWorkItems = useMemo(
    () => (overviewData.workItems ?? []).filter((w) => w.archivedAt == null),
    [overviewData.workItems],
  );
  const boundWorkItem = useMemo(
    () =>
      activeJob?.itemId
        ? (projectWorkItems.find((w) => w.id === activeJob.itemId) ?? null)
        : null,
    [activeJob?.itemId, projectWorkItems],
  );
  const initiatorDisplayName = useMemo(() => {
    if (activeJob?.initiatorDisplayName?.trim()) {
      return activeJob.initiatorDisplayName.trim();
    }
    const targetId = activeJob?.initiatorMemberId ?? activeJob?.ownerMemberId ?? null;
    if (!targetId) return null;
    const matched = (overviewData.members ?? []).find((m) => m.memberId === targetId);
    return matched?.displayName ?? null;
  }, [
    activeJob?.initiatorDisplayName,
    activeJob?.initiatorMemberId,
    activeJob?.ownerMemberId,
    overviewData.members,
  ]);
  const isPersonalAdHocSession = Boolean(
    activeJob &&
      !activeJob.itemId &&
      (activeJob.sessionPurpose === "ad_hoc" ||
        (currentMemberId != null &&
          activeJob.initiatorMemberId != null &&
          activeJob.initiatorMemberId === currentMemberId) ||
        (!activeJob.dispatchMessageId &&
          currentMemberId != null &&
          activeJob.ownerMemberId === currentMemberId)),
  );

  const handleNavigateWorkItem = useCallback(
    (targetItemId: string) => {
      closeWorkerLiveSession();
      if (v3?.enterProjectTasks) {
        v3.enterProjectTasks(projectId, {
          itemId: targetItemId,
          navigationMode: "drill",
        });
        return;
      }
      if (openWorkItem) {
        openWorkItem(projectId, targetItemId, { navigationMode: "drill" });
        return;
      }
      openProjectView?.(projectId, "board", { navigationMode: "drill" });
    },
    [closeWorkerLiveSession, openProjectView, openWorkItem, projectId, v3],
  );

  const handleLinkSessionToWorkItem = useCallback(
    async (targetItemId: string) => {
      if (linkingBusy) return;
      setLinkingBusy(true);
      setError(null);
      try {
        await api.linkSessionToWorkItem(projectId, targetItemId, jobId);
        clearProjectOverviewCache(projectId);
        invalidateScopedWorkItemsCache(projectId);
        bumpWorkItemsVersion?.(projectId);
        bumpProjectDispatchVersion?.(projectId);
        await Promise.all([loadLogs(), onRefreshDispatch?.()]);
        handleNavigateWorkItem(targetItemId);
      } catch (err) {
        setError(err instanceof Error ? err.message : "关联任务失败");
      } finally {
        setLinkingBusy(false);
      }
    },
    [
      bumpProjectDispatchVersion,
      bumpWorkItemsVersion,
      handleNavigateWorkItem,
      jobId,
      linkingBusy,
      loadLogs,
      onRefreshDispatch,
      projectId,
    ],
  );

  const handleConvertSessionToWorkItem = useCallback(async () => {
    if (linkingBusy) return;
    setLinkingBusy(true);
    setError(null);
    try {
      const res = await api.convertTicketToWorkItem(projectId, jobId);
      clearProjectOverviewCache(projectId);
      invalidateScopedWorkItemsCache(projectId);
      bumpWorkItemsVersion?.(projectId);
      bumpProjectDispatchVersion?.(projectId);
      await onRefreshDispatch?.();
      handleNavigateWorkItem(res.item.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "转为任务失败");
    } finally {
      setLinkingBusy(false);
    }
  }, [
    bumpProjectDispatchVersion,
    bumpWorkItemsVersion,
    handleNavigateWorkItem,
    jobId,
    linkingBusy,
    onRefreshDispatch,
    projectId,
  ]);

  useEffect(() => {
    setActiveWorkerSessionHeader?.({
      projectId,
      projectName: resolvedProjectName,
      jobId,
      taskTitle,
      roleLabel,
      status: effectiveStatus,
      canStop,
      canRetry,
      busyAction,
      siblingJobs: activeSiblingJobs,
      workers: effectiveWorkers,
      selectedAssignmentId,
      itemId: activeJob?.itemId ?? null,
      workItemNumber: boundWorkItem?.number ?? null,
      workItemTitle: boundWorkItem?.title ?? null,
      initiatorDisplayName,
      sessionPurpose: activeJob?.sessionPurpose ?? null,
      actionsRef: headerActionsRef,
    });
  }, [
    activeJob?.itemId,
    activeJob?.sessionPurpose,
    activeSiblingJobs,
    boundWorkItem?.number,
    boundWorkItem?.title,
    busyAction,
    canRetry,
    canStop,
    effectiveStatus,
    effectiveWorkers,
    initiatorDisplayName,
    jobId,
    projectId,
    resolvedProjectName,
    roleLabel,
    selectedAssignmentId,
    setActiveWorkerSessionHeader,
    taskTitle,
  ]);

  useEffect(() => {
    return () => {
      setActiveWorkerSessionHeader?.(null);
    };
  }, [setActiveWorkerSessionHeader]);

  const startMs = resolveEffectiveSessionStartMs(activeJob, effectiveWorkers);
  const endMs =
    activeJob?.finishedAt ??
    (isJobActive ? nowMs : activeJob?.updatedAt ?? nowMs);
  const elapsedLabel =
    startMs !== null ? formatElapsedCompact(Math.max(0, endMs - startMs)) : null;

  const runtimeMetaLabel = `${activeJob?.agentId ?? "acp"} · ${
    activeJob?.effectiveModelLabel ?? activeJob?.modelId ?? "默认模型"
  }`;

  const selectedRoundSession = selectedAssignmentId
    ? effectiveWorkers.find((w) => w.assignmentId === selectedAssignmentId) ??
      null
    : null;
  const selectedRoundLabel = selectedRoundSession
    ? `#${selectedRoundSession.attemptNo} ${selectedRoundSession.providerId}`
    : null;

  const jobErrorBanner =
    effectiveStatus === "failed" && activeJob?.lastError
      ? activeJob.lastError
      : null;

  return (
    <section
      data-testid="worker-live-session-canvas"
      className="gs-view-enter flex flex-1 min-h-0 flex-col bg-[var(--page-canvas,var(--gs-bg))]"
    >
      {/* 单一统一会话顶栏（桌面 48px / 移动 44px，零双层顶栏、零重复停止按钮） */}
      <header
        data-testid="worker-canvas-header"
        data-v2-page-header="true"
        data-v3-title-row="true"
        className="gs-v2-page-header gs-hairline-b flex h-[44px] lg:h-[48px] shrink-0 items-center justify-between gap-2 bg-[var(--page-canvas,var(--gs-surface))] px-3 lg:px-4"
      >
        
        {navigationBackTarget?.activeTab === "global_board" && goBackNavigation && (
          <button
            type="button"
            data-tauri-drag-region="false"
            data-testid="topbar-back-button"
            aria-label={`返回 ${navigationBackTarget.label}`}
            title={`返回 ${navigationBackTarget.label}`}
            onClick={() => goBackNavigation()}
            className="hidden lg:inline-flex h-[28px] shrink-0 items-center gap-1 rounded-[6px] px-1.5 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-accent-soft))] hover:text-[var(--foreground,var(--gs-text))] transition"
          >
            <StudioIcon name="arrow-left" size="xs" />
            <span>{navigationBackTarget.label}</span>
          </button>
        )}
        <WorkerSessionBreadcrumb
          testIdPrefix="worker-breadcrumb"
          projectId={projectId}
          projectName={resolvedProjectName}
          jobId={jobId}
          taskTitle={taskTitle}
          roleLabel={roleLabel}
          status={effectiveStatus}
          elapsedLabel={elapsedLabel}
          returnView={workerSessionReturnView ?? null}
          siblingJobs={activeSiblingJobs}
          workers={effectiveWorkers}
          selectedAssignmentId={selectedAssignmentId}
          workItemId={activeJob?.itemId ?? null}
          workItemNumber={boundWorkItem?.number ?? null}
          workItemTitle={boundWorkItem?.title ?? null}
          initiatorDisplayName={initiatorDisplayName}
          sessionPurpose={activeJob?.sessionPurpose ?? null}
          isPersonalAdHocSession={isPersonalAdHocSession}
          availableWorkItems={projectWorkItems}
          linkingBusy={linkingBusy}
          onNavigateWorkItem={handleNavigateWorkItem}
          onLinkWorkItem={(targetId) => void handleLinkSessionToWorkItem(targetId)}
          onConvertToWorkItem={() => void handleConvertSessionToWorkItem()}
          onNavigateProject={() => {
            if (openProjectView) {
              openProjectView(
                projectId,
                resolveWorkerBreadcrumbTarget(
                  "project",
                  workerSessionReturnView ?? null,
                ),
                { navigationMode: "peer" },
              );
            } else {
              closeWorkerLiveSession();
            }
          }}
          onNavigateTask={() => {
            if (openProjectView) {
              openProjectView(
                projectId,
                resolveWorkerBreadcrumbTarget(
                  "task",
                  workerSessionReturnView ?? null,
                ),
                { navigationMode: "peer" },
              );
            } else {
              closeWorkerLiveSession();
            }
          }}
          onSwitchSiblingJob={(nextJobId) =>
            openWorkerLiveSession(nextJobId, {
              projectId,
              returnView: workerSessionReturnView ?? "board",
              replace: true,
              target: "center",
            })
          }
          onSelectAssignment={setSelectedAssignmentId}
        />

        <div className="flex shrink-0 items-center gap-1">
          {!canStop && canRetry && (
            <IconActionButton
              icon="play"
              size="md"
              label="增量续跑"
              tooltip="增量续跑"
              data-tauri-drag-region="false"
              loading={busyAction}
              disabled={busyAction}
              testId="worker-topbar-retry"
              onClick={() => void headerActionsRef.current.onRetry?.()}
            />
          )}
          <IconActionButton
            icon="arrow-up-right"
            size="md"
            label="停靠辅助面板"
            tooltip="停靠辅助面板"
            testId="worker-canvas-dock-right"
            onClick={handleDockRight}
          />
          <div className="hidden lg:inline-flex items-center">
            <RightDockUtilityCluster showDivider />
          </div>
        </div>
      </header>

      {error && (
        <div className="shrink-0 px-3 sm:px-6 pt-2 pb-1">
          <div
            role="alert"
            className="mx-auto flex w-full max-w-[760px] items-center justify-between gap-2 rounded-xl gs-callout gs-callout-danger px-3.5 py-2 text-xs"
          >
            <span className="min-w-0 truncate">{formatFriendlyApiError(error)}</span>
            <div className="flex shrink-0 items-center gap-1.5">
              {isUnauthorizedApiError(error) ? (
                <button
                  type="button"
                  data-testid="chat-reconnect-auth-btn"
                  onClick={() => {
                    void trySilentLocalDesktopReauth().finally(() => {
                      setError(null);
                      void loadLogs();
                    });
                  }}
                  className="gs-btn-ghost shrink-0 rounded-[6px] px-2 py-0.5 text-[11px] font-medium"
                >
                  重新连接
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setError(null)}
                className="rounded p-0.5 hover:opacity-75"
              >
                <StudioIcon name="close" size="xs" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Orca 风格主画布实时会话流 + 底部固定交互框 */}
      <WorkerLiveChatPanel
        key={`${projectId}:${jobId}`}
        session={{
          sessionKey: `${projectId}:${jobId}:${selectedAssignmentId ?? "all"}`,
          projectId,
          ticketId: jobId,
          taskTitle,
          roleLabel,
          jobStatus: activeJob?.ticketStatus === "merge_blocked" ? "merge_blocked" : effectiveStatus,
          ticketStatus: activeJob?.ticketStatus ?? null,
          runtimeMetaLabel,
          elapsedLabel,
          selectedRoundLabel,
          onClearRoundFilter: () => setSelectedAssignmentId(null),
          jobErrorBanner,
          entries,
          rawLogs,
          loading,
          liveActivity: effectiveLiveActivity,
          telemetry: telemetry ?? activeJob?.telemetry ?? null,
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
            void onRefreshDispatch?.();
          },
        }}
        composer={{
          canSendMessage: effectiveCanSendMessage,
          cannotSendReason,
          sendMode: effectiveSendMode,
          showComposer: effectiveCanSendMessage || Boolean(activeJob?.orcaDispatchId),
          draftText,
          onDraftChange: setDraftText,
          pendingQuotes,
          onPendingQuotesChange: setPendingQuotes,
          sending,
          onSend: () => void sendMessage(),
          onStop: canStop ? () => void headerActionsRef.current.onStop?.() : undefined,
          onSendWithQuotes: (payload) => sendMessage(payload),
          sendShortcut,
          skills,
          projectEngine: resolvedProject?.engineType ?? null,
          onRunCapabilityResult: (result) => {
            setActiveCapabilityRun?.(result);
            if (typeof openRightDockPane === "function") {
              openRightDockPane({
                kind: "capability_run",
                title: result.slug || undefined,
                payload: { result },
              });
              return;
            }
            openExecutionDrawer("report", null, null, projectId, "project");
          },
          modelSwitcher: activeJob
            ? {
                providerId: activeJob.agentId || "acp",
                modelId: activeJob.modelId ?? "",
                modelLabel:
                  activeJob.effectiveModelLabel ??
                  activeJob.modelId ??
                  "默认模型",
                modelEffort: activeJob.modelEffort ?? null,
                providers: availableProviders,
                modelPool:
                  studioSettings?.dispatchSchemaVersion === 3
                    ? studioSettings.modelPool ?? null
                    : null,
                canSwitch: canSwitchModel,
                disabledReason: canSwitchModel
                  ? null
                  : "当前工单处于合入中或已合入阶段，暂不支持切换模型或 CLI",
                switching: switchingModel,
                isLiveSession: isPreMergeActive,
                onOpenMenu: ensureProvidersLoaded,
                onSwitch: handleSwitchModel,
              }
            : null,
        }}
        slots={{
          fallbackEmptySummary: activeJob?.resultSummary ?? null,
        }}
        ui={{
          variant: "canvas",
          hideHeaderContext: true,
        }}
      />
    </section>
  );
}
