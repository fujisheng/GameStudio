import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StudioIcon } from "./icons";
import { IconActionButton } from "./ui/IconActionButton";
import { RightDockUtilityCluster } from "./right-dock/RightDockUtilityCluster";
import { WorkerLiveChatPanel } from "./WorkerLiveChatPanel";
import { WorkerSessionBreadcrumb } from "./WorkerSessionBreadcrumb";
import {
  api,
  ApiError,
  hasSendableChatQuoteContent,
  type ChatQuote,
  type DiscoveredProviderInfo,
  type WorkerJob,
  type WorkerLiveActivity,
  type WorkerLogEntry,
  type WorkerSessionSummary,
  type WorkerStreamEntry,
} from "../lib/api";
import { formatElapsedCompact } from "../lib/dispatch-turn-status";
import {
  useStudio,
  type ActiveWorkerSessionHeaderActions,
} from "../lib/store";
import { resolveWorkerBreadcrumbTarget } from "../lib/worker-session-breadcrumb";
import { upsertWorkerStreamEntry } from "../lib/worker-stream-presenter";
import { preserveIfUnchanged } from "../lib/stable-refresh";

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
    openRightDockPane,
    openExecutionDrawer,
    setActiveCapabilityRun,
    bumpProjectDispatchVersion,
    subscribeWorkerStream,
    setActiveWorkerSessionHeader,
  } = useStudio();

  const [fetchedJob, setFetchedJob] = useState<WorkerJob | null>(null);
  const [workers, setWorkers] = useState<WorkerSessionSummary[]>([]);
  const [selectedAssignmentId, setSelectedAssignmentId] = useState<string | null>(
    null,
  );
  const [entries, setEntries] = useState<WorkerStreamEntry[]>([]);
  const [rawLogs, setRawLogs] = useState<WorkerLogEntry[]>([]);
  const [liveActivity, setLiveActivity] = useState<WorkerLiveActivity | null>(
    null,
  );
  const [canSendMessage, setCanSendMessage] = useState<boolean | null>(null);
  const [cannotSendReason, setCannotSendReason] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [draftText, setDraftText] = useState("");
  const [pendingQuotes, setPendingQuotes] = useState<ChatQuote[]>([]);
  const [sending, setSending] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [discoveredProviders, setDiscoveredProviders] = useState<
    DiscoveredProviderInfo[]
  >([]);
  const [switchingModel, setSwitchingModel] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const loadedLogsKeyRef = useRef<string | null>(null);
  const logsReqSeqRef = useRef(0);
  const currentLogsTargetKey =
    projectId && jobId
      ? `${projectId}::${jobId}::${selectedAssignmentId ?? ""}`
      : null;
  const activeLogsTargetKeyRef = useRef<string | null>(currentLogsTargetKey);
  activeLogsTargetKeyRef.current = currentLogsTargetKey;

  const contextJob = useMemo(
    () => jobs.find((j) => j.id === jobId) ?? null,
    [jobs, jobId],
  );
  const activeJob = useMemo(() => {
    if (
      fetchedJob &&
      fetchedJob.id === jobId &&
      (!contextJob || (fetchedJob.updatedAt ?? 0) >= (contextJob.updatedAt ?? 0))
    ) {
      return fetchedJob;
    }
    return contextJob ?? fetchedJob;
  }, [contextJob, fetchedJob, jobId]);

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

  const loadLogs = useCallback(async () => {
    if (!projectId || !jobId || !currentLogsTargetKey) return;
    const targetKey = currentLogsTargetKey;
    const isSameTargetLoaded = loadedLogsKeyRef.current === targetKey;
    const reqSeq = ++logsReqSeqRef.current;
    if (!isSameTargetLoaded) {
      setLoading(true);
    }
    try {
      const res = await api.getDispatchWorkerLogs(
        projectId,
        jobId,
        240,
        false,
        selectedAssignmentId ?? undefined,
      );
      if (
        activeLogsTargetKeyRef.current !== targetKey ||
        logsReqSeqRef.current !== reqSeq
      ) {
        return;
      }
      loadedLogsKeyRef.current = targetKey;
      const nextWorkers = Array.isArray(res.workers) ? res.workers : [];
      const nextEntries = Array.isArray(res.entries) ? res.entries : [];
      const nextRawLogs = Array.isArray(res.messages) ? res.messages : [];
      setFetchedJob((prev) => preserveIfUnchanged(prev, res.job));
      setWorkers((prev) => preserveIfUnchanged(prev, nextWorkers));
      setEntries((prev) => preserveIfUnchanged(prev, nextEntries));
      setRawLogs((prev) => preserveIfUnchanged(prev, nextRawLogs));
      if (res.liveActivity !== undefined) {
        setLiveActivity((prev) =>
          preserveIfUnchanged(prev, res.liveActivity ?? null),
        );
      }
      if (typeof res.canSendMessage === "boolean") {
        setCanSendMessage(res.canSendMessage);
      }
      setCannotSendReason(res.cannotSendReason ?? null);
      setError(null);
    } catch (err) {
      if (
        activeLogsTargetKeyRef.current !== targetKey ||
        logsReqSeqRef.current !== reqSeq
      ) {
        return;
      }
      if (!isSameTargetLoaded) {
        setError(
          err instanceof ApiError && err.status === 401
            ? "登录状态已过期，正在返回登录页…"
            : err instanceof Error
              ? err.message
              : "加载 Worker 实时会话失败",
        );
      }
    } finally {
      if (
        activeLogsTargetKeyRef.current === targetKey &&
        logsReqSeqRef.current === reqSeq
      ) {
        setLoading(false);
      }
    }
  }, [projectId, jobId, selectedAssignmentId, currentLogsTargetKey]);

  useEffect(() => {
    loadedLogsKeyRef.current = null;
    logsReqSeqRef.current += 1;
    setSelectedAssignmentId(null);
    setFetchedJob(null);
    setEntries([]);
    setRawLogs([]);
    setLiveActivity(null);
    setCanSendMessage(null);
    setCannotSendReason(null);
    setPendingQuotes([]);
  }, [projectId, jobId]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  // Real-time WebSocket stream subscription
  useEffect(() => {
    return subscribeWorkerStream(jobId, (ev) => {
      if (ev.liveActivity !== undefined) {
        setLiveActivity(ev.liveActivity ?? null);
      }
      if (
        selectedAssignmentId &&
        ev.entry.assignmentId &&
        ev.entry.assignmentId !== selectedAssignmentId
      ) {
        return;
      }
      setEntries((prev) => upsertWorkerStreamEntry(prev, ev.entry));
      setRawLogs((prev) => {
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
  }, [jobId, selectedAssignmentId, subscribeWorkerStream]);

  const effectiveStatus = activeJob?.status ?? (loading ? "queued" : "not_found");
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
  const isJobActive =
    ["queued", "starting", "running", "needs_input"].includes(effectiveStatus) ||
    ["ready_to_merge", "merging"].includes(effectiveStatus);

  // Ticking elapsed clock + 3s safety refresh while active
  useEffect(() => {
    if (!isJobActive) return;
    setNowMs(Date.now());
    const tick = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    const poll = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void loadLogs();
    }, 3000);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [isJobActive, loadLogs]);

  const effectiveWorkers = useMemo(
    () =>
      workers.length > 0
        ? workers
        : activeJob?.workerSessions ?? EMPTY_WORKER_SESSIONS,
    [workers, activeJob?.workerSessions],
  );
  const effectiveLiveActivity = liveActivity ?? activeJob?.liveActivity ?? null;
  const effectiveCanSendMessage =
    !activeJob && !loading
      ? false
      : canSendMessage !== null
        ? canSendMessage
        : [
            "queued",
            "starting",
            "running",
            "needs_input",
            "waiting_human",
            "ready_to_merge",
            "merging",
            "merge_blocked",
          ].includes(effectiveStatus);

  const handleSend = async (override?: {
    text: string;
    quotes: ChatQuote[];
    attachmentIds?: string[];
    preserveComposerDraft?: boolean;
  }) => {
    const clean = (override?.text ?? draftText).trim();
    const quotesToSend = override?.quotes ?? pendingQuotes;
    const attachmentIdsToSend = override?.attachmentIds?.filter(Boolean) ?? [];
    if (
      (!hasSendableChatQuoteContent(clean, quotesToSend) &&
        attachmentIdsToSend.length === 0) ||
      sending ||
      !effectiveCanSendMessage
    ) {
      return;
    }
    setSending(true);
    setError(null);
    try {
      const res =
        attachmentIdsToSend.length > 0
          ? await api.sendDispatchWorkerMessage(
              projectId,
              jobId,
              clean,
              true,
              quotesToSend,
              attachmentIdsToSend,
            )
          : quotesToSend.length > 0
            ? await api.sendDispatchWorkerMessage(
                projectId,
                jobId,
                clean,
                true,
                quotesToSend,
              )
            : await api.sendDispatchWorkerMessage(
                projectId,
                jobId,
                clean,
                true,
              );
      if (!override?.preserveComposerDraft) {
        setDraftText("");
        setPendingQuotes([]);
      }
      if (res.entry) {
        const sentEntry = res.entry;
        setEntries((prev) => upsertWorkerStreamEntry(prev, sentEntry));
        setRawLogs((prev) => [
          ...prev.filter((item) => item.id !== sentEntry.id),
          {
            id: sentEntry.id,
            role: sentEntry.role,
            subject: sentEntry.subject,
            body: sentEntry.body,
            createdAt: sentEntry.createdAt,
          },
        ]);
        if (activeJob?.ticketStatus === "merge_blocked") {
          void loadLogs();
        }
      } else {
        await loadLogs();
      }
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 401
          ? "登录状态已过期，正在返回登录页…"
          : err instanceof Error
            ? err.message
            : "向 Worker 发送消息失败",
      );
    } finally {
      setSending(false);
    }
  };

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
            ? "登录状态已过期，正在返回登录页…"
            : err instanceof Error
              ? err.message
              : "切换 Worker 模型失败",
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
      actionsRef: headerActionsRef,
    });
  }, [
    activeSiblingJobs,
    busyAction,
    canRetry,
    canStop,
    effectiveStatus,
    effectiveWorkers,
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

  const startMs = activeJob?.startedAt ?? activeJob?.createdAt ?? null;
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
          returnView={workerSessionReturnView ?? null}
          siblingJobs={activeSiblingJobs}
          workers={effectiveWorkers}
          selectedAssignmentId={selectedAssignmentId}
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
            <button
              type="button"
              data-tauri-drag-region="false"
              data-testid="worker-topbar-retry"
              disabled={busyAction}
              onClick={() => void headerActionsRef.current.onRetry?.()}
              className="gs-btn-primary inline-flex h-[28px] items-center gap-1 rounded-lg px-2.5 text-[12px] font-medium disabled:opacity-50"
            >
              <StudioIcon name="retry" size="xs" />
              <span>续跑</span>
            </button>
          )}
          <IconActionButton
            icon="panel-right-open"
            size="md"
            label="停靠右侧栏"
            tooltip="停靠右侧栏"
            testId="worker-canvas-dock-right"
            onClick={handleDockRight}
          />
          <div className="hidden lg:inline-flex items-center">
            <RightDockUtilityCluster showDivider />
          </div>
        </div>
      </header>

      {error && (
        <div className="shrink-0 px-3.5 sm:px-8 pt-2">
          <div
            role="alert"
            className="mx-auto flex w-full max-w-[760px] items-center justify-between gap-2 rounded-xl gs-callout gs-callout-danger px-3.5 py-2 text-xs"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              className="rounded p-0.5 hover:opacity-75"
            >
              <StudioIcon name="close" size="xs" />
            </button>
          </div>
        </div>
      )}

      {/* Orca 风格主画布实时会话流 + 底部固定交互框 */}
      <WorkerLiveChatPanel
        key={`${projectId}:${jobId}`}
        projectId={projectId}
        variant="canvas"
        hideHeaderContext
        taskTitle={taskTitle}
        roleLabel={roleLabel}
        jobStatus={activeJob?.ticketStatus === "merge_blocked" ? "merge_blocked" : effectiveStatus}
        runtimeMetaLabel={runtimeMetaLabel}
        elapsedLabel={elapsedLabel}
        selectedRoundLabel={selectedRoundLabel}
        onClearRoundFilter={() => setSelectedAssignmentId(null)}
        jobErrorBanner={jobErrorBanner}
        entries={entries}
        rawLogs={rawLogs}
        loading={loading}
        liveActivity={effectiveLiveActivity}
        canSendMessage={effectiveCanSendMessage}
        cannotSendReason={
          !activeJob && !loading
            ? (cannotSendReason ?? "未找到对应的 Worker 工单")
            : cannotSendReason
        }
        showComposer={effectiveCanSendMessage || Boolean(activeJob?.orcaDispatchId)}
        draftText={draftText}
        onDraftChange={setDraftText}
        pendingQuotes={pendingQuotes}
        onPendingQuotesChange={setPendingQuotes}
        sending={sending}
        onSend={() => void handleSend()}
        onStop={canStop ? () => void headerActionsRef.current.onStop?.() : undefined}
        onSendWithQuotes={(payload) => handleSend(payload)}
        sendShortcut={sendShortcut}
        skills={skills}
        projectEngine={resolvedProject?.engineType ?? null}
        onRunCapabilityResult={(result) => {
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
        }}
        modelSwitcher={
          activeJob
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
            : null
        }
        fallbackEmptySummary={activeJob?.resultSummary ?? null}
      />
    </section>
  );
}
