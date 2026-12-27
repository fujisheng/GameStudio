import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChatQuote } from "@gamestudio/protocol";
import {
  ApiError,
  api,
  hasSendableChatQuoteContent,
  type WorkerLiveActivity,
  type WorkerLogEntry,
  type WorkerSessionSummary,
  type WorkerStreamEntry,
} from "../../lib/api";
import {
  getWorkerStatusLabel,
  getWorkerStatusTone,
  sortWorkerSessionsActiveFirst,
} from "../../lib/inspector-ordering";
import type {
  RightDockPaneRenderContext,
  WorkerSessionPanePayload,
} from "../../lib/right-dock";
import { preserveIfUnchanged } from "../../lib/stable-refresh";
import { useStudio } from "../../lib/store";
import {
  buildEntityChainNodes,
  type EntityChainKind,
} from "../../lib/v3/studio-col2-store";
import { upsertWorkerStreamEntry } from "../../lib/worker-stream-presenter";
import { StudioIcon } from "../icons";
import { StatusDot } from "../ui/StatusDot";
import { WorkerLiveChatPanel } from "../WorkerLiveChatPanel";
import {
  FocusedTaskHeaderBanner,
  useProjectTaskData,
  useResolvedDockProject,
} from "./execution-pane-shared";
import { useRegisterRightDockShell } from "./RightDockShellBridge";
import type { RightDockOverflowMenuItem } from "../../lib/right-dock";

interface AssignmentLogBucket {
  logs: WorkerLogEntry[];
  entries: WorkerStreamEntry[];
  loading: boolean;
  canSendMessage: boolean | null;
  cannotSendReason: string | null;
  liveActivity: WorkerLiveActivity | null;
}

export function WorkerSessionRightDockPane({
  tab,
  payload,
  openPane,
  updateTab,
  closeTab,
}: RightDockPaneRenderContext<WorkerSessionPanePayload>) {
  const {
    skills,
    dagByProject,
    sendShortcut,
    openWorkerLiveSession,
    subscribeWorkerStream,
    bumpProjectDispatchVersion,
  } = useStudio();
  const { projectId, project } = useResolvedDockProject(payload.projectId);
  const tasks = projectId ? (dagByProject?.[projectId]?.tasks ?? []) : [];
  const jobId = payload.jobId;
  const {
    dispatchState,
    sortedJobs,
    ticketById,
    mergeByTicketId,
    schedulingTickets,
    hasLoaded,
    loadState,
  } = useProjectTaskData(projectId);

  const [logs, setLogs] = useState<WorkerLogEntry[]>([]);
  const [streamEntries, setStreamEntries] = useState<WorkerStreamEntry[]>([]);
  const [workerSessions, setWorkerSessions] = useState<WorkerSessionSummary[]>([]);
  const [expandedAssignmentId, setExpandedAssignmentId] = useState<string | null>(
    null,
  );
  const [assignmentBuckets, setAssignmentBuckets] = useState<
    Record<string, AssignmentLogBucket>
  >({});
  const [canSendMessage, setCanSendMessage] = useState<boolean | null>(null);
  const [cannotSendReason, setCannotSendReason] = useState<string | null>(null);
  const [liveActivityOverride, setLiveActivityOverride] =
    useState<WorkerLiveActivity | null>(null);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [draftText, setDraftText] = useState("");
  const [pendingQuotes, setPendingQuotes] = useState<ChatQuote[]>([]);
  const [sending, setSending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [bannerOverflowItems, setBannerOverflowItems] = useState<RightDockOverflowMenuItem[]>([]);
  const [linkedWorkItem, setLinkedWorkItem] = useState<{
    id: string;
    number: number;
    title: string;
    legacyTaskId?: string | null;
    status?: string;
  } | null>(null);
  const reqSeqRef = useRef(0);
  const expandedInitRef = useRef<string | null>(null);

  const job = useMemo(
    () => sortedJobs.find((j) => j.id === jobId) ?? null,
    [sortedJobs, jobId],
  );
  const ticket = ticketById.get(jobId) ?? null;
  const mergeItem = mergeByTicketId.get(jobId) ?? null;

  useEffect(() => {
    if (!projectId || typeof api.listWorkItems !== "function") {
      setLinkedWorkItem(null);
      return;
    }
    let cancelled = false;
    void api
      .listWorkItems(projectId)
      .then((res) => {
        if (cancelled) return;
        const match = (res.items ?? []).find(
          (wi) =>
            (job?.itemId && wi.id === job.itemId) ||
            (wi.linkedTickets ?? []).some((t) => t.id === jobId),
        );
        setLinkedWorkItem(
          match
            ? {
                id: match.id,
                number: match.number,
                title: match.title,
                legacyTaskId: match.legacyTaskId ?? null,
                status: match.status,
              }
            : null,
        );
      })
      .catch(() => {
        if (!cancelled) setLinkedWorkItem(null);
      });
    return () => {
      cancelled = true;
    };
  }, [job?.itemId, jobId, projectId]);

  const linkedDagTask = useMemo(
    () =>
      tasks.find(
        (t) =>
          t.activeRunId === jobId ||
          t.id === jobId ||
          (linkedWorkItem?.legacyTaskId && t.id === linkedWorkItem.legacyTaskId),
      ) ?? null,
    [jobId, linkedWorkItem?.legacyTaskId, tasks],
  );

  const sortedSessions = useMemo(
    () => sortWorkerSessionsActiveFirst(workerSessions),
    [workerSessions],
  );
  const isMultiSession = sortedSessions.length > 1;

  const isStandaloneMissingJob =
    hasLoaded && dispatchState !== null && !job && !ticket;

  const loadAssignmentLogs = useCallback(
    async (assignmentId: string) => {
      if (
        !projectId ||
        !jobId ||
        isStandaloneMissingJob ||
        typeof api.getDispatchWorkerLogs !== "function"
      ) {
        return;
      }
      setAssignmentBuckets((prev) => ({
        ...prev,
        [assignmentId]: {
          logs: prev[assignmentId]?.logs ?? [],
          entries: prev[assignmentId]?.entries ?? [],
          loading: true,
          canSendMessage: prev[assignmentId]?.canSendMessage ?? null,
          cannotSendReason: prev[assignmentId]?.cannotSendReason ?? null,
          liveActivity: prev[assignmentId]?.liveActivity ?? null,
        },
      }));
      try {
        const res = await api.getDispatchWorkerLogs(
          projectId,
          jobId,
          120,
          false,
          assignmentId,
        );
        setAssignmentBuckets((prev) => ({
          ...prev,
          [assignmentId]: {
            logs: preserveIfUnchanged(
              prev[assignmentId]?.logs ?? [],
              res.messages ?? [],
            ),
            entries: preserveIfUnchanged(
              prev[assignmentId]?.entries ?? [],
              res.entries ?? [],
            ),
            loading: false,
            canSendMessage:
              typeof res.canSendMessage === "boolean" ? res.canSendMessage : null,
            cannotSendReason: res.cannotSendReason ?? null,
            liveActivity: res.liveActivity ?? null,
          },
        }));
      } catch (err) {
        setAssignmentBuckets((prev) => ({
          ...prev,
          [assignmentId]: {
            logs: prev[assignmentId]?.logs ?? [],
            entries: prev[assignmentId]?.entries ?? [],
            loading: false,
            canSendMessage: prev[assignmentId]?.canSendMessage ?? null,
            cannotSendReason: prev[assignmentId]?.cannotSendReason ?? null,
            liveActivity: prev[assignmentId]?.liveActivity ?? null,
          },
        }));
        if (err instanceof ApiError && err.status === 404) {
          setActionError(null);
        } else {
          setActionError(err instanceof Error ? err.message : "加载 Worker 会话失败");
        }
      }
    },
    [isStandaloneMissingJob, jobId, projectId],
  );

  const loadLogs = useCallback(async () => {
    if (!projectId || !jobId || typeof api.getDispatchWorkerLogs !== "function") {
      return;
    }
    if (!hasLoaded) {
      return;
    }
    if (isStandaloneMissingJob) {
      setLogs([]);
      setStreamEntries([]);
      setWorkerSessions([]);
      setCanSendMessage(false);
      setCannotSendReason("该报告未关联后台派发任务会话。");
      setActionError(null);
      setLoadingLogs(false);
      return;
    }
    const seq = ++reqSeqRef.current;
    setLoadingLogs(true);
    try {
      const res = await api.getDispatchWorkerLogs(projectId, jobId, 120, false);
      if (reqSeqRef.current !== seq) return;
      const incomingWorkers = Array.isArray(res.workers) ? res.workers : [];
      setLogs((prev) => preserveIfUnchanged(prev, res.messages ?? []));
      setStreamEntries((prev) => preserveIfUnchanged(prev, res.entries ?? []));
      setWorkerSessions((prev) => preserveIfUnchanged(prev, incomingWorkers));
      setCanSendMessage(
        typeof res.canSendMessage === "boolean" ? res.canSendMessage : null,
      );
      setCannotSendReason(res.cannotSendReason ?? null);
      if (res.liveActivity) {
        setLiveActivityOverride(res.liveActivity);
      }
      if (incomingWorkers.length > 1) {
        const ordered = sortWorkerSessionsActiveFirst(incomingWorkers);
        const firstId = ordered[0]?.assignmentId ?? null;
        if (firstId && expandedInitRef.current !== jobId) {
          expandedInitRef.current = jobId;
          setExpandedAssignmentId(firstId);
          setAssignmentBuckets((prev) => ({
            ...prev,
            [firstId]: {
              logs: res.messages ?? [],
              entries: res.entries ?? [],
              loading: false,
              canSendMessage:
                typeof res.canSendMessage === "boolean" ? res.canSendMessage : null,
              cannotSendReason: res.cannotSendReason ?? null,
              liveActivity: res.liveActivity ?? null,
            },
          }));
        }
      }
    } catch (err) {
      if (reqSeqRef.current === seq) {
        if (err instanceof ApiError && err.status === 404) {
          setLogs([]);
          setStreamEntries([]);
          setWorkerSessions([]);
          setCanSendMessage(false);
          setCannotSendReason("该报告未关联后台派发任务会话。");
          setActionError(null);
        } else {
          setActionError(err instanceof Error ? err.message : "加载 Worker 会话失败");
        }
      }
    } finally {
      if (reqSeqRef.current === seq) {
        setLoadingLogs(false);
      }
    }
  }, [hasLoaded, isStandaloneMissingJob, jobId, projectId]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  useEffect(() => {
    if (!jobId || typeof subscribeWorkerStream !== "function") return;
    return subscribeWorkerStream(jobId, (ev) => {
      setStreamEntries((prev) => upsertWorkerStreamEntry(prev, ev.entry));
      if (ev.assignmentId) {
        setAssignmentBuckets((prev) => {
          const existing = prev[ev.assignmentId!];
          if (!existing) return prev;
          return {
            ...prev,
            [ev.assignmentId!]: {
              ...existing,
              entries: upsertWorkerStreamEntry(existing.entries, ev.entry),
              liveActivity: ev.liveActivity ?? existing.liveActivity,
            },
          };
        });
      }
      if (ev.liveActivity) {
        setLiveActivityOverride(ev.liveActivity);
      }
    });
  }, [jobId, subscribeWorkerStream]);

  useEffect(() => {
    const resolvedTitle = job?.taskTitle ?? ticket?.title ?? job?.roleLabel;
    if (resolvedTitle) {
      updateTab({ title: resolvedTitle });
    }
  }, [job?.roleLabel, job?.taskTitle, ticket?.title, updateTab]);

  const effectiveLiveActivity =
    liveActivityOverride ??
    ticket?.liveActivity ??
    job?.liveActivity ??
    null;

  const effectiveCanSend =
    canSendMessage !== null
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
        ].includes(job?.status ?? ticket?.status ?? "");

  const handleSend = async (params?: {
    text: string;
    quotes: ChatQuote[];
    attachmentIds?: string[];
  }) => {
    if (!projectId || sending) return;
    const text = (params?.text ?? draftText).trim();
    const quotes = params?.quotes ?? pendingQuotes;
    const hasQuoteContent = quotes.some((q) =>
      hasSendableChatQuoteContent(q.quoteText ?? q.note ?? ""),
    );
    if (!text && !hasQuoteContent) return;
    setSending(true);
    setActionError(null);
    try {
      if (typeof api.sendDispatchWorkerMessage === "function") {
        await api.sendDispatchWorkerMessage(
          projectId,
          jobId,
          text,
          false,
          quotes.length > 0 ? quotes : undefined,
          params?.attachmentIds?.length ? params.attachmentIds : undefined,
        );
      } else {
        await api.steerDispatchWorker(
          projectId,
          jobId,
          text,
          false,
          quotes.length > 0 ? quotes : undefined,
        );
      }
      setDraftText("");
      setPendingQuotes([]);
      await loadLogs();
      if (expandedAssignmentId) {
        await loadAssignmentLogs(expandedAssignmentId);
      }
      bumpProjectDispatchVersion(projectId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "发送消息失败");
    } finally {
      setSending(false);
    }
  };

  const handleToggleSessionCard = (assignmentId: string) => {
    setExpandedAssignmentId((prev) => {
      const next = prev === assignmentId ? null : assignmentId;
      if (next && !assignmentBuckets[next]) {
        void loadAssignmentLogs(next);
      }
      return next;
    });
  };

  useRegisterRightDockShell(tab.id, {
    openInMain: {
      label: "主区宽屏打开",
      testId: "worker-pane-open-center",
      onClick: () => {
        openWorkerLiveSession(jobId, {
          projectId: projectId ?? undefined,
          target: "center",
        });
        closeTab();
      },
    },
    onRefresh: () => {
      void loadState();
      void loadLogs();
      if (expandedAssignmentId) {
        void loadAssignmentLogs(expandedAssignmentId);
      }
    },
    refreshing: loadingLogs,
    overflowItems: [
      {
        id: "all-workers",
        label: "全部 Worker",
        icon: "cpu",
        testId: "drawer-back-to-worker-list",
        onSelect: () =>
          openPane({
            kind: "project_overview",
            payload: { projectId },
            fromRightDock: true,
          }),
      },
      ...bannerOverflowItems,
    ],
  });

  const entityChainIcon = (kind: EntityChainKind) =>
    kind === "work_item"
      ? "kanban"
      : kind === "dag_task"
        ? "git-branch"
        : "terminal";

  const entityChainNodes = buildEntityChainNodes({
    currentKind: "worker_session",
    workItem:
      linkedWorkItem || job?.itemId
        ? {
            id: linkedWorkItem?.id ?? job!.itemId!,
            label: linkedWorkItem
              ? `WI-${linkedWorkItem.number} ${linkedWorkItem.title}`
              : `工作项 ${job!.itemId!.slice(0, 8)}`,
            status: linkedWorkItem?.status ?? null,
          }
        : null,
    dagTask:
      linkedDagTask || linkedWorkItem?.legacyTaskId
        ? {
            id: linkedDagTask?.id ?? linkedWorkItem!.legacyTaskId!,
            label:
              linkedDagTask?.title ??
              `DAG ${linkedWorkItem!.legacyTaskId!.slice(0, 8)}`,
            status: linkedDagTask?.status ?? null,
          }
        : null,
    workerSession: {
      id: jobId,
      label: job?.taskTitle ?? ticket?.title ?? jobId,
      status: job?.status ?? ticket?.status ?? null,
    },
  });

  return (
    <div
      data-testid="drawer-focused-worker-view"
      className="flex flex-1 min-h-0 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
    >
      <nav
        aria-label="关联实体链"
        data-testid="right-dock-entity-chain"
        data-chain-current="worker_session"
        className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-[var(--border,var(--gs-hairline))] bg-[var(--page-canvas,var(--gs-surface))] px-3.5 py-1.5 text-[11px]"
      >
        {entityChainNodes.map((node, idx) => (
          <Fragment key={node.kind}>
            {idx > 0 ? (
              <StudioIcon
                name="chevron-right"
                size="xs"
                className="shrink-0 text-[var(--faint-foreground)]"
              />
            ) : null}
            {node.active ? (
              <span
                aria-current="step"
                data-testid={`entity-chain-node-${node.kind}`}
                data-active="true"
                title={`${node.shortTag}：${node.label}`}
                className="inline-flex max-w-[160px] shrink-0 items-center gap-1 rounded-[6px] bg-[var(--surface-selected,var(--gs-surface-hover))] px-1.5 py-0.5 font-semibold text-[var(--foreground,var(--gs-text-strong))]"
              >
                <StudioIcon name={entityChainIcon(node.kind)} size="xs" className="shrink-0" />
                <span className="truncate">{node.label}</span>
              </span>
            ) : (
              <button
                type="button"
                data-testid={`entity-chain-link-${node.kind}`}
                title={`在辅助面板打开${node.shortTag}：${node.label}`}
                onClick={() => {
                  if (node.kind === "work_item") {
                    openPane({
                      kind: "work_item",
                      payload: {
                        projectId: projectId ?? "",
                        itemId: node.id,
                      },
                      fromRightDock: true,
                    });
                  } else if (node.kind === "dag_task") {
                    openPane({
                      kind: "dag_task",
                      payload: {
                        projectId: projectId ?? null,
                        taskId: node.id,
                      },
                      fromRightDock: true,
                    });
                  }
                }}
                className="inline-flex max-w-[150px] shrink-0 items-center gap-1 rounded-[6px] border-0 bg-transparent px-1.5 py-0.5 text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
              >
                <StudioIcon name={entityChainIcon(node.kind)} size="xs" className="shrink-0" />
                <span className="truncate">{node.label}</span>
              </button>
            )}
          </Fragment>
        ))}
      </nav>

      <FocusedTaskHeaderBanner
        projectId={projectId}
        taskId={jobId}
        job={job}
        ticket={ticket}
        mergeItem={mergeItem}
        schedulingTickets={schedulingTickets}
        liveActivity={effectiveLiveActivity}
        compact
        onRefresh={() => {
          void loadState();
          void loadLogs();
          if (expandedAssignmentId) {
            void loadAssignmentLogs(expandedAssignmentId);
          }
        }}
        onOpenReportTab={(tid) =>
          openPane({
            kind: "task_report",
            payload: { projectId, taskId: tid },
            fromRightDock: true,
          })
        }
        onOpenTraceTab={(tid) =>
          openPane({
            kind: "trace",
            payload: {
              projectId,
              jobId: tid,
              capsuleMessageId: job?.dispatchMessageId ?? null,
            },
            fromRightDock: true,
          })
        }
        onActionError={setActionError}
        onRegisterOverflowItems={setBannerOverflowItems}
      />

      {actionError && (
        <div className="gs-callout gs-callout-danger mx-3 mt-2 rounded-xl px-3 py-1.5 text-[12px]">
          {actionError}
        </div>
      )}

      {isMultiSession ? (
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane gs-scroll-feather p-3 space-y-2.5">
          {sortedSessions.map((ws) => {
            const isExpanded = expandedAssignmentId === ws.assignmentId;
            const bucket = assignmentBuckets[ws.assignmentId];
            const wsTone = getWorkerStatusTone(ws.status);
            const wsEntries = bucket?.entries ?? [];
            const wsLogs = bucket?.logs ?? [];
            const wsCanSend =
              bucket?.canSendMessage !== undefined && bucket.canSendMessage !== null
                ? bucket.canSendMessage
                : effectiveCanSend && ws.isActive;
            return (
              <div
                key={ws.assignmentId}
                data-testid={`drawer-session-card-${ws.assignmentId}`}
                data-session-active={ws.isActive ? "true" : "false"}
                className={`min-w-0 overflow-hidden rounded-lg p-2.5 space-y-2 transition ${
                  isExpanded
                    ? "bg-[var(--surface-selected,var(--gs-surface-hover))]"
                    : "bg-[var(--surface,var(--gs-surface-subtle))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                }`}
              >
                <button
                  type="button"
                  data-testid={`task-worker-session-${ws.assignmentId}`}
                  aria-expanded={isExpanded}
                  onClick={() => handleToggleSessionCard(ws.assignmentId)}
                  className="flex w-full items-center justify-between gap-2 text-left text-[12px]"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <StudioIcon
                      name={isExpanded ? "chevron-down" : "chevron-right"}
                      size="xs"
                      tone="muted"
                    />
                    <span className="font-mono text-[11px] font-semibold text-[var(--gs-text-strong)] shrink-0">
                      #{ws.attemptNo}
                    </span>
                    <span className="truncate font-medium text-[var(--gs-text)]">
                      {ws.roleLabel}
                    </span>
                    <span className="truncate text-[11px] font-mono gs-text-muted">
                      {ws.providerId}
                    </span>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    <StatusDot tone={wsTone} size={6} />
                    <span>{getWorkerStatusLabel(ws.status)}</span>
                  </span>
                </button>

                {isExpanded && (
                  <div
                    data-testid={`drawer-session-detail-${ws.assignmentId}`}
                    className="border-t border-[var(--gs-hairline)] pt-2"
                  >
                    <WorkerLiveChatPanel
                      projectId={projectId}
                      taskTitle={job?.taskTitle ?? ticket?.title ?? jobId}
                      roleLabel={ws.roleLabel}
                      jobStatus={ws.status}
                      entries={wsEntries}
                      rawLogs={wsLogs}
                      loading={Boolean(bucket?.loading)}
                      onRefresh={() => void loadAssignmentLogs(ws.assignmentId)}
                      liveActivity={bucket?.liveActivity ?? (ws.isActive ? effectiveLiveActivity : null)}
                      canSendMessage={wsCanSend}
                      cannotSendReason={bucket?.cannotSendReason ?? cannotSendReason}
                      showComposer={wsCanSend || Boolean(ws.isActive && job?.orcaDispatchId)}
                      draftText={draftText}
                      onDraftChange={setDraftText}
                      sending={sending}
                      onSend={() => void handleSend()}
                      onSendWithQuotes={(p) => handleSend(p)}
                      fallbackEmptySummary={ws.isActive ? (job?.resultSummary ?? null) : null}
                      compact
                      embedded
                      hideHeaderContext
                      variant="drawer"
                      sendShortcut={sendShortcut}
                      pendingQuotes={pendingQuotes}
                      onPendingQuotesChange={setPendingQuotes}
                      skills={skills}
                      projectEngine={project?.engineType ?? null}
                      onRunCapabilityResult={(result) =>
                        openPane({
                          kind: "capability_run",
                          payload: { result },
                        })
                      }
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
          <WorkerLiveChatPanel
            projectId={projectId}
            taskTitle={job?.taskTitle ?? ticket?.title ?? jobId}
            roleLabel={job?.roleLabel ?? "Worker"}
            jobStatus={job?.status ?? ticket?.status ?? (loadingLogs ? "queued" : "not_found")}
            entries={streamEntries}
            rawLogs={logs}
            loading={loadingLogs}
            onRefresh={() => void loadLogs()}
            liveActivity={effectiveLiveActivity}
            canSendMessage={effectiveCanSend}
            cannotSendReason={cannotSendReason}
            showComposer={effectiveCanSend || Boolean(job?.orcaDispatchId)}
            draftText={draftText}
            onDraftChange={setDraftText}
            sending={sending}
            onSend={() => void handleSend()}
            onSendWithQuotes={(p) => handleSend(p)}
            fallbackEmptySummary={job?.resultSummary ?? null}
            jobErrorBanner={
              job?.status === "failed" ? (job.lastError ?? null) : null
            }
            compact
            embedded
            hideHeaderContext
            variant="drawer"
            sendShortcut={sendShortcut}
            pendingQuotes={pendingQuotes}
            onPendingQuotesChange={setPendingQuotes}
            skills={skills}
            projectEngine={project?.engineType ?? null}
            onRunCapabilityResult={(result) =>
              openPane({
                kind: "capability_run",
                payload: { result },
              })
            }
          />
        </div>
      )}
    </div>
  );
}
