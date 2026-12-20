import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChatQuote } from "@gamestudio/protocol";
import {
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
import { getStatusBadgeClass } from "../../lib/theme-tokens";
import { upsertWorkerStreamEntry } from "../../lib/worker-stream-presenter";
import { StudioIcon } from "../icons";
import { WorkerLiveChatPanel } from "../WorkerLiveChatPanel";
import {
  FocusedTaskHeaderBanner,
  useProjectTaskData,
  useResolvedDockProject,
} from "./execution-pane-shared";

interface AssignmentLogBucket {
  logs: WorkerLogEntry[];
  entries: WorkerStreamEntry[];
  loading: boolean;
  canSendMessage: boolean | null;
  cannotSendReason: string | null;
  liveActivity: WorkerLiveActivity | null;
}

export function WorkerSessionRightDockPane({
  payload,
  openPane,
  updateTab,
}: RightDockPaneRenderContext<WorkerSessionPanePayload>) {
  const {
    skills,
    sendShortcut,
    openWorkerLiveSession,
    subscribeWorkerStream,
    bumpProjectDispatchVersion,
  } = useStudio();
  const { projectId, project } = useResolvedDockProject(payload.projectId);
  const jobId = payload.jobId;
  const {
    sortedJobs,
    ticketById,
    mergeByTicketId,
    schedulingTickets,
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
  const reqSeqRef = useRef(0);
  const expandedInitRef = useRef<string | null>(null);

  const job = useMemo(
    () => sortedJobs.find((j) => j.id === jobId) ?? null,
    [sortedJobs, jobId],
  );
  const ticket = ticketById.get(jobId) ?? null;
  const mergeItem = mergeByTicketId.get(jobId) ?? null;

  const sortedSessions = useMemo(
    () => sortWorkerSessionsActiveFirst(workerSessions),
    [workerSessions],
  );
  const isMultiSession = sortedSessions.length > 1;

  const loadAssignmentLogs = useCallback(
    async (assignmentId: string) => {
      if (!projectId || !jobId || typeof api.getDispatchWorkerLogs !== "function") {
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
        setActionError(err instanceof Error ? err.message : "加载 Worker 会话失败");
      }
    },
    [jobId, projectId],
  );

  const loadLogs = useCallback(async () => {
    if (!projectId || !jobId || typeof api.getDispatchWorkerLogs !== "function") {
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
        setActionError(err instanceof Error ? err.message : "加载 Worker 会话失败");
      }
    } finally {
      if (reqSeqRef.current === seq) {
        setLoadingLogs(false);
      }
    }
  }, [jobId, projectId]);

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

  return (
    <div
      data-testid="drawer-focused-worker-view"
      className="flex flex-1 min-h-0 flex-col overflow-hidden bg-[var(--gs-surface)]"
    >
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
            singletonKey: `report:${tid}`,
            payload: { projectId, taskId: tid },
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
          })
        }
        onActionError={setActionError}
      />

      {/* Sub-header: back to worker list + roster indicator + open in center */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <button
            type="button"
            data-testid="drawer-back-to-worker-list"
            onClick={() =>
              openPane({
                kind: "project_overview",
                singletonKey: projectId ? `overview:${projectId}` : "overview:current",
                payload: { projectId },
              })
            }
            className="gs-btn-ghost shrink-0 inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium"
          >
            <StudioIcon name="chevron-left" size="xs" />
            <span>全部 Worker</span>
          </button>
          {workerSessions.length > 0 ? (
            <span
              data-testid="task-worker-roster"
              className="inline-flex items-center gap-1 font-medium text-[var(--gs-text-secondary)]"
            >
              <StudioIcon name="cpu" size="xs" tone="muted" />
              <span>本任务 Worker ({workerSessions.length})</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 font-medium text-[var(--gs-text)]">
              <StudioIcon name="cpu" size="xs" tone="muted" />
              <span>Worker 会话</span>
            </span>
          )}
        </div>

        <button
          type="button"
          data-testid="worker-pane-open-center"
          onClick={() =>
            openWorkerLiveSession(jobId, {
              projectId: projectId ?? undefined,
              target: "center",
            })
          }
          title="在主画布宽屏打开此 Worker 会话"
          className="gs-btn-ghost shrink-0 inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-medium"
        >
          <StudioIcon name="maximize" size="xs" />
          <span>宽屏打开</span>
        </button>
      </div>

      {actionError && (
        <div className="gs-callout gs-callout-danger mx-3 mt-2 rounded-xl px-3 py-1.5 text-xs">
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
                className={`gs-card min-w-0 overflow-hidden rounded-xl border p-2.5 space-y-2 transition ${
                  isExpanded
                    ? "border-[var(--gs-accent)] bg-[var(--gs-surface-elevated)]"
                    : "hover:border-[var(--gs-border-strong)]"
                }`}
              >
                <button
                  type="button"
                  data-testid={`task-worker-session-${ws.assignmentId}`}
                  aria-expanded={isExpanded}
                  onClick={() => handleToggleSessionCard(ws.assignmentId)}
                  className="flex w-full items-center justify-between gap-2 text-left text-xs"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <StudioIcon
                      name={isExpanded ? "chevron-down" : "chevron-right"}
                      size="xs"
                      tone="muted"
                    />
                    <span className="font-mono text-[10.5px] font-semibold text-[var(--gs-text-strong)] shrink-0">
                      #{ws.attemptNo}
                    </span>
                    <span className="truncate font-medium text-[var(--gs-text)]">
                      {ws.roleLabel}
                    </span>
                    <span className="truncate text-[10.5px] font-mono gs-text-muted">
                      {ws.providerId}
                    </span>
                  </div>
                  <span
                    className={`${getStatusBadgeClass(wsTone)} px-1.5 py-0.5 text-[10px] shrink-0`}
                  >
                    {getWorkerStatusLabel(ws.status)}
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
                      onOpenInCanvas={() =>
                        openWorkerLiveSession(jobId, {
                          projectId: projectId ?? undefined,
                          target: "center",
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
        <div className="flex flex-1 min-h-0 flex-col p-3 overflow-hidden">
          <WorkerLiveChatPanel
            projectId={projectId}
            taskTitle={job?.taskTitle ?? ticket?.title ?? jobId}
            roleLabel={job?.roleLabel ?? "Worker"}
            jobStatus={job?.status ?? ticket?.status ?? "queued"}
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
            onOpenInCanvas={() =>
              openWorkerLiveSession(jobId, {
                projectId: projectId ?? undefined,
                target: "center",
              })
            }
          />
        </div>
      )}
    </div>
  );
}
