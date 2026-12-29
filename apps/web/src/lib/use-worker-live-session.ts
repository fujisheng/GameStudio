import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  ApiError,
  hasSendableChatQuoteContent,
  type ChatQuote,
  type WorkerJob,
  type WorkerLiveActivity,
  type WorkerLogEntry,
  type WorkerLogsResponse,
  type SendWorkerMessageResponse,
  type WorkerSessionSummary,
  type WorkerStreamEntry,
} from "./api";
import { preserveIfUnchanged } from "./stable-refresh";
import {
  isReadonlyWorkerStatus,
  isReopenableWorkerStatus,
  upsertWorkerStreamEntry,
} from "./worker-stream-presenter";

/** Canonical send mode aligned with backend `getWorkerSendCapability`. */
export type WorkerSendMode = "live" | "reopen_session" | "readonly";

/** Normalizes protocol `WorkerSendMode` (including `merge_blocked`) into the UI controller mode. */
export function normalizeServerSendMode(
  mode?: string | null,
): WorkerSendMode | null {
  if (mode === "live" || mode === "reopen_session" || mode === "readonly") {
    return mode;
  }
  if (mode === "merge_blocked") {
    return "reopen_session";
  }
  return null;
}

/** Unified `interrupt` flag used across center canvas, right dock, and overview inline composer (eliminates historical `true`/`false` drift). */
export const WORKER_CHAT_SEND_INTERRUPT = true;

export interface WorkerResumeCapability {
  canSendMessage: boolean;
  sendMode: WorkerSendMode;
  cannotSendReason: string | null;
}

/** Backward-compatible aliases onto canonical `api.ts` response DTOs (now carrying `sendMode`). */
export type WorkerLogsResponseCompat = WorkerLogsResponse;
export type SendWorkerMessageResponseCompat = SendWorkerMessageResponse;

import type { ExecutionTelemetry } from "@gamestudio/protocol";

export interface WorkerStreamEventPayload {
  ticketId?: string;
  assignmentId?: string | null;
  entry: WorkerStreamEntry;
  liveActivity?: WorkerLiveActivity | null;
  telemetry?: ExecutionTelemetry | null;
}

export type SubscribeWorkerStreamFn = (
  ticketId: string,
  handler: (event: WorkerStreamEventPayload) => void,
) => () => void;

export interface ResolveWorkerResumeCapabilityInput {
  hasJob?: boolean;
  loading?: boolean;
  jobStatus?: string | null;
  ticketStatus?: string | null;
  archivedAt?: number | string | null;
  serverCanSendMessage?: boolean | null;
  serverSendMode?: WorkerSendMode | "merge_blocked" | null;
  serverCannotSendReason?: string | null;
}

const ACTIVE_POLL_STATUSES = new Set([
  "queued",
  "starting",
  "running",
  "needs_input",
  "ready_to_merge",
  "merging",
]);

export function isWorkerStatusPollingActive(status?: string | null): boolean {
  if (!status) return false;
  return ACTIVE_POLL_STATUSES.has(status.trim().toLowerCase());
}

/**
 * Resolves worker send/resume capability with strict server priority:
 * 1. Explicit server `sendMode` + `canSendMessage`
 * 2. Server `canSendMessage` + compatible status derivation (for older responses omitting `sendMode`)
 * 3. Pre-load fallback via status semantics (no hardcoded 8-active-status whitelist)
 */
export function resolveWorkerResumeCapability(
  input: ResolveWorkerResumeCapabilityInput,
): WorkerResumeCapability {
  const {
    hasJob = true,
    loading = false,
    jobStatus = null,
    ticketStatus = null,
    archivedAt = null,
    serverCanSendMessage = null,
    serverSendMode = null,
    serverCannotSendReason = null,
  } = input;

  if (!hasJob && !loading) {
    return {
      canSendMessage: false,
      sendMode: "readonly",
      cannotSendReason: serverCannotSendReason ?? "未找到对应的 Worker 工单",
    };
  }

  const effectiveHint = (ticketStatus ?? jobStatus ?? "").trim().toLowerCase();

  // Priority 1: Explicit server sendMode
  const normalizedServerSendMode = normalizeServerSendMode(serverSendMode);
  if (normalizedServerSendMode) {
    const canSend =
      typeof serverCanSendMessage === "boolean"
        ? serverCanSendMessage
        : normalizedServerSendMode !== "readonly";
    return {
      canSendMessage: canSend,
      sendMode: canSend ? normalizedServerSendMode : "readonly",
      cannotSendReason: canSend ? null : (serverCannotSendReason ?? null),
    };
  }

  // Priority 2: Server canSendMessage without sendMode (compatible derivation)
  if (typeof serverCanSendMessage === "boolean") {
    if (!serverCanSendMessage) {
      return {
        canSendMessage: false,
        sendMode: "readonly",
        cannotSendReason: serverCannotSendReason ?? null,
      };
    }
    const mode: WorkerSendMode =
      isReopenableWorkerStatus(effectiveHint) || isReopenableWorkerStatus(jobStatus)
        ? "reopen_session"
        : "live";
    return {
      canSendMessage: true,
      sendMode: mode,
      cannotSendReason: null,
    };
  }

  // Priority 3: Pre-load fallback without 8-active-status whitelist
  if (archivedAt != null) {
    return {
      canSendMessage: false,
      sendMode: "readonly",
      cannotSendReason: serverCannotSendReason ?? "该任务已归档，恢复后可重新启动会话",
    };
  }
  if (isReadonlyWorkerStatus(effectiveHint) || isReadonlyWorkerStatus(jobStatus)) {
    return {
      canSendMessage: false,
      sendMode: "readonly",
      cannotSendReason:
        serverCannotSendReason ??
        (effectiveHint === "merging" || effectiveHint === "ready_to_merge"
          ? "该 Worker 正在合入主干，合并完成后可继续发送消息迭代"
          : "当前会话为只读状态"),
    };
  }
  if (isReopenableWorkerStatus(effectiveHint) || isReopenableWorkerStatus(jobStatus)) {
    return {
      canSendMessage: true,
      sendMode: "reopen_session",
      cannotSendReason: null,
    };
  }
  return {
    canSendMessage: true,
    sendMode: "live",
    cannotSendReason: null,
  };
}

export interface SendWorkerMessageOverride {
  text: string;
  quotes: ChatQuote[];
  attachmentIds?: string[];
  preserveComposerDraft?: boolean;
}

export interface UseWorkerLiveSessionParams {
  projectId: string | null;
  jobId: string;
  surface: "center" | "right_dock";
  jobs?: readonly WorkerJob[];
  fallbackJob?: WorkerJob | null;
  ticketStatus?: string | null;
  logLimit?: number;
  enabled?: boolean;
  subscribeWorkerStream?: SubscribeWorkerStreamFn | null;
  onLogsLoaded?: (res: WorkerLogsResponseCompat) => void;
  onStreamEvent?: (ev: WorkerStreamEventPayload) => void;
  onAfterSend?: (ctx: {
    reopened: boolean;
    entry?: WorkerStreamEntry;
    job?: WorkerJob;
  }) => Promise<void> | void;
}

export interface WorkerLiveSessionController {
  fetchedJob: WorkerJob | null;
  activeJob: WorkerJob | null;
  workers: WorkerSessionSummary[];
  selectedAssignmentId: string | null;
  setSelectedAssignmentId: (next: string | null) => void;
  entries: WorkerStreamEntry[];
  rawLogs: WorkerLogEntry[];
  liveActivity: WorkerLiveActivity | null;
  telemetry: ExecutionTelemetry | null;
  capability: WorkerResumeCapability;
  loading: boolean;
  draftText: string;
  setDraftText: (next: string) => void;
  pendingQuotes: ChatQuote[];
  setPendingQuotes: (next: ChatQuote[]) => void;
  sending: boolean;
  error: string | null;
  setError: (next: string | null) => void;
  nowMs: number;
  effectiveStatus: string;
  isJobActive: boolean;
  loadLogs: () => Promise<void>;
  sendMessage: (override?: SendWorkerMessageOverride) => Promise<void>;
  setExternalError: (msg: string | null) => void;
  resetReadonlyMissing: (reason: string) => void;
}

function formatLoadError(err: unknown, surface: "center" | "right_dock"): string {
  if (err instanceof ApiError && err.status === 401) {
    return "登录状态已过期，正在返回登录页…";
  }
  if (err instanceof Error) {
    return err.message;
  }
  return surface === "center" ? "加载 Worker 实时会话失败" : "加载 Worker 会话失败";
}

function formatSendError(err: unknown): string {
  if (err instanceof ApiError && err.status === 401) {
    return "登录状态已过期，正在返回登录页…";
  }
  if (err instanceof Error) {
    return err.message;
  }
  return "向 Worker 发送消息失败";
}

/**
 * Shared Worker live session controller used by both `ProjectWorkerLiveSessionView` (center)
 * and `WorkerSessionRightDockPane` (right dock). Unifies log loading, WS streaming,
 * 3s safety polling, canonical `interrupt=true` messaging, and seamless wake/reconnect.
 */
export function useWorkerLiveSession({
  projectId,
  jobId,
  surface,
  jobs,
  fallbackJob = null,
  ticketStatus = null,
  logLimit = surface === "center" ? 240 : 120,
  enabled = true,
  subscribeWorkerStream,
  onLogsLoaded,
  onStreamEvent,
  onAfterSend,
}: UseWorkerLiveSessionParams): WorkerLiveSessionController {
  const [fetchedJob, setFetchedJob] = useState<WorkerJob | null>(null);
  const [workers, setWorkers] = useState<WorkerSessionSummary[]>([]);
  const [selectedAssignmentId, setSelectedAssignmentId] = useState<string | null>(null);
  const [entries, setEntries] = useState<WorkerStreamEntry[]>([]);
  const [rawLogs, setRawLogs] = useState<WorkerLogEntry[]>([]);
  const [liveActivity, setLiveActivity] = useState<WorkerLiveActivity | null>(null);
  const [telemetry, setTelemetry] = useState<ExecutionTelemetry | null>(null);
  const [serverCanSendMessage, setServerCanSendMessage] = useState<boolean | null>(null);
  const [serverSendMode, setServerSendMode] = useState<WorkerSendMode | null>(null);
  const [serverCannotSendReason, setServerCannotSendReason] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [draftText, setDraftText] = useState("");
  const [pendingQuotes, setPendingQuotes] = useState<ChatQuote[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [streamReconnectEpoch, setStreamReconnectEpoch] = useState(0);
  const [recentlyWoken, setRecentlyWoken] = useState(false);

  const loadedLogsKeyRef = useRef<string | null>(null);
  const logsReqSeqRef = useRef(0);
  const onLogsLoadedRef = useRef(onLogsLoaded);
  onLogsLoadedRef.current = onLogsLoaded;
  const onStreamEventRef = useRef(onStreamEvent);
  onStreamEventRef.current = onStreamEvent;
  const onAfterSendRef = useRef(onAfterSend);
  onAfterSendRef.current = onAfterSend;

  const currentLogsTargetKey =
    projectId && jobId
      ? `${projectId}::${jobId}::${selectedAssignmentId ?? ""}`
      : null;
  const activeLogsTargetKeyRef = useRef<string | null>(currentLogsTargetKey);
  activeLogsTargetKeyRef.current = currentLogsTargetKey;

  const contextJob = useMemo(() => {
    if (jobs) {
      return jobs.find((j) => j.id === jobId) ?? fallbackJob ?? null;
    }
    return fallbackJob ?? null;
  }, [fallbackJob, jobId, jobs]);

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

  const resetReadonlyMissing = useCallback((reason: string) => {
    setRawLogs([]);
    setEntries([]);
    setWorkers([]);
    setServerCanSendMessage(false);
    setServerSendMode("readonly");
    setServerCannotSendReason(reason);
    setError(null);
    setLoading(false);
  }, []);

  const loadLogs = useCallback(async () => {
    if (
      !enabled ||
      !projectId ||
      !jobId ||
      !currentLogsTargetKey ||
      typeof api.getDispatchWorkerLogs !== "function"
    ) {
      return;
    }
    const targetKey = currentLogsTargetKey;
    const isSameTargetLoaded = loadedLogsKeyRef.current === targetKey;
    const reqSeq = ++logsReqSeqRef.current;
    if (!isSameTargetLoaded) {
      setLoading(true);
    }
    try {
      const res = (await api.getDispatchWorkerLogs(
        projectId,
        jobId,
        logLimit,
        false,
        selectedAssignmentId ?? undefined,
      )) as WorkerLogsResponseCompat;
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
      if (res.telemetry !== undefined) {
        setTelemetry((prev) =>
          preserveIfUnchanged(prev, res.telemetry ?? null),
        );
      }
      if (typeof res.canSendMessage === "boolean") {
        setServerCanSendMessage(res.canSendMessage);
      }
      setServerSendMode(normalizeServerSendMode(res.sendMode));
      setServerCannotSendReason(res.cannotSendReason ?? null);
      if (isWorkerStatusPollingActive(res.job?.status)) {
        setRecentlyWoken(false);
      }
      setError(null);
      onLogsLoadedRef.current?.(res);
    } catch (err) {
      if (
        activeLogsTargetKeyRef.current !== targetKey ||
        logsReqSeqRef.current !== reqSeq
      ) {
        return;
      }
      if (surface === "right_dock" && err instanceof ApiError && err.status === 404) {
        resetReadonlyMissing("该报告未关联后台派发任务会话。");
        return;
      }
      if (!isSameTargetLoaded) {
        setError(formatLoadError(err, surface));
      }
    } finally {
      if (
        activeLogsTargetKeyRef.current === targetKey &&
        logsReqSeqRef.current === reqSeq
      ) {
        setLoading(false);
      }
    }
  }, [
    currentLogsTargetKey,
    enabled,
    jobId,
    logLimit,
    projectId,
    resetReadonlyMissing,
    selectedAssignmentId,
    surface,
  ]);

  useEffect(() => {
    loadedLogsKeyRef.current = null;
    logsReqSeqRef.current += 1;
    setSelectedAssignmentId(null);
    setFetchedJob(null);
    setWorkers([]);
    setEntries([]);
    setRawLogs([]);
    setLiveActivity(null);
    setServerCanSendMessage(null);
    setServerSendMode(null);
    setServerCannotSendReason(null);
    setPendingQuotes([]);
    setRecentlyWoken(false);
    setError(null);
  }, [projectId, jobId]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  // Real-time WebSocket stream subscription (re-subscribes cleanly when `streamReconnectEpoch` increments on wake)
  useEffect(() => {
    if (!jobId || typeof subscribeWorkerStream !== "function") return;
    return subscribeWorkerStream(jobId, (ev) => {
      if (ev.liveActivity !== undefined) {
        setLiveActivity(ev.liveActivity ?? null);
      }
      if (ev.telemetry) {
        setTelemetry((prev) =>
          prev && prev.updatedAt > ev.telemetry!.updatedAt ? prev : ev.telemetry!,
        );
      }
      onStreamEventRef.current?.(ev);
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
  }, [jobId, selectedAssignmentId, streamReconnectEpoch, subscribeWorkerStream]);

  const effectiveStatus = activeJob?.status ?? (loading ? "queued" : "not_found");
  const effectiveTicketStatus = ticketStatus ?? activeJob?.ticketStatus ?? null;
  const isJobActive = isWorkerStatusPollingActive(effectiveStatus) || recentlyWoken;

  // Ticking elapsed clock + 3s safety refresh while active or immediately after waking a terminal session
  useEffect(() => {
    if (!isJobActive || !enabled) return;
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
  }, [enabled, isJobActive, loadLogs]);

  const capability = useMemo(
    () =>
      resolveWorkerResumeCapability({
        hasJob: Boolean(activeJob),
        loading,
        jobStatus: effectiveStatus,
        ticketStatus: effectiveTicketStatus,
        archivedAt: (activeJob as { archivedAt?: number | null } | null)?.archivedAt ?? null,
        serverCanSendMessage,
        serverSendMode,
        serverCannotSendReason,
      }),
    [
      activeJob,
      effectiveStatus,
      effectiveTicketStatus,
      loading,
      serverCanSendMessage,
      serverCannotSendReason,
      serverSendMode,
    ],
  );

  const sendMessage = useCallback(
    async (override?: SendWorkerMessageOverride) => {
      if (!projectId || !jobId) return;
      const clean = (override?.text ?? draftText).trim();
      const quotesToSend = override?.quotes ?? pendingQuotes;
      const attachmentIdsToSend = override?.attachmentIds?.filter(Boolean) ?? [];
      if (
        (!hasSendableChatQuoteContent(clean, quotesToSend) &&
          attachmentIdsToSend.length === 0) ||
        sending ||
        !capability.canSendMessage
      ) {
        return;
      }

      const wasReopen =
        capability.sendMode === "reopen_session" ||
        effectiveTicketStatus === "merge_blocked" ||
        isReopenableWorkerStatus(effectiveStatus);

      setSending(true);
      setError(null);
      try {
        let res: SendWorkerMessageResponseCompat;
        if (typeof api.sendDispatchWorkerMessage === "function") {
          // Keep minimal 4/5/6 argument arity to avoid trailing undefined args
          res = (
            attachmentIdsToSend.length > 0
              ? await api.sendDispatchWorkerMessage(
                  projectId,
                  jobId,
                  clean,
                  WORKER_CHAT_SEND_INTERRUPT,
                  quotesToSend,
                  attachmentIdsToSend,
                )
              : quotesToSend.length > 0
                ? await api.sendDispatchWorkerMessage(
                    projectId,
                    jobId,
                    clean,
                    WORKER_CHAT_SEND_INTERRUPT,
                    quotesToSend,
                  )
                : await api.sendDispatchWorkerMessage(
                    projectId,
                    jobId,
                    clean,
                    WORKER_CHAT_SEND_INTERRUPT,
                  )
          ) as SendWorkerMessageResponseCompat;
        } else {
          res = (await api.steerDispatchWorker(
            projectId,
            jobId,
            clean,
            WORKER_CHAT_SEND_INTERRUPT,
            quotesToSend.length > 0 ? quotesToSend : undefined,
          )) as SendWorkerMessageResponseCompat;
        }

        if (!override?.preserveComposerDraft) {
          setDraftText("");
          setPendingQuotes([]);
        }
        if (res.job) {
          setFetchedJob((prev) => preserveIfUnchanged(prev, res.job));
        }
        if (res.entry) {
          const sentEntry = res.entry;
          if (
            wasReopen &&
            selectedAssignmentId &&
            sentEntry.assignmentId &&
            sentEntry.assignmentId !== selectedAssignmentId
          ) {
            setSelectedAssignmentId(null);
          }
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
        }

        if (wasReopen) {
          setServerCanSendMessage(true);
          setServerSendMode(normalizeServerSendMode(res.sendMode) ?? "live");
          setServerCannotSendReason(null);
          setRecentlyWoken(true);
          setStreamReconnectEpoch((n) => n + 1);
          await loadLogs();
        } else {
          const nextMode = normalizeServerSendMode(res.sendMode);
          if (nextMode) {
            setServerSendMode(nextMode);
            setServerCanSendMessage(nextMode !== "readonly");
          }
          if (!res.entry) {
            await loadLogs();
          }
        }

        await onAfterSendRef.current?.({
          reopened: wasReopen,
          entry: res.entry,
          job: res.job,
        });
      } catch (err) {
        setError(formatSendError(err));
      } finally {
        setSending(false);
      }
    },
    [
      capability.canSendMessage,
      capability.sendMode,
      draftText,
      effectiveStatus,
      effectiveTicketStatus,
      jobId,
      loadLogs,
      pendingQuotes,
      projectId,
      selectedAssignmentId,
      sending,
    ],
  );

  return {
    fetchedJob,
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
    setExternalError: setError,
    resetReadonlyMissing,
  };
}
