import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { OrgMessage } from "@gamestudio/protocol";
import { api } from "../../../lib/api";
import { notifyCommThreadsChanged } from "../../../lib/api-v3/threads";
import { studioInvalidationBus } from "../../../lib/query/invalidation-bus";
import { useOptionalStudio } from "../../../lib/store";
import type { ActiveBotTurnSnapshot } from "../../../lib/stores/types";
import {
  resolveThreadTurnQueue,
  selectPrimaryActiveBotTurn,
} from "../../../lib/v3/bot-turn-queue";

const OPTIMISTIC_PENDING_TIMEOUT_MS = 15_000;
const STREAM_COMMIT_THROTTLE_MS = 50;
const TERMINAL_RECONCILE_GRACE_MS = 1_500;
const MARK_READ_DEBOUNCE_MS = 250;
const TERMINAL_TURN_STATUSES = new Set([
  "completed",
  "noop",
  "failed",
  "held",
  "canceled",
  "cancelled",
  "dead_letter",
]);
const SILENT_TERMINAL_STATUSES = new Set([
  "noop",
  "failed",
  "held",
  "canceled",
  "cancelled",
  "dead_letter",
]);

function readMessageBotTurnId(msg: OrgMessage): string | null {
  const payload = msg.payload as Record<string, unknown> | null | undefined;
  if (!payload || typeof payload !== "object") return null;
  const raw = payload.botTurnId ?? payload.turnId;
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

function isPersistedBodyMessageForTurn(msg: OrgMessage, turnId: string): boolean {
  if (readMessageBotTurnId(msg) !== turnId) return false;
  if (msg.msgType === "status") return false;
  const payload = (msg.payload ?? {}) as Record<string, unknown>;
  if (payload.systemMirrored === true) return false;
  const cardKind =
    typeof payload.cardKind === "string"
      ? payload.cardKind.toLowerCase()
      : typeof payload.card === "string"
        ? payload.card.toLowerCase()
        : typeof payload.kind === "string"
          ? payload.kind.toLowerCase()
          : "";
  if (cardKind === "progress_capsule") return false;
  return Boolean(msg.bodyMd.trim());
}

interface StreamDraftState {
  turnId: string | null;
  memberId: string | null;
  rawText: string;
  shownText: string;
  lastSeq: number;
  activityPhase: "typing" | "tool";
  statusLabel: string;
  rev: number;
}

const EMPTY_STREAM_STATE: StreamDraftState = {
  turnId: null,
  memberId: null,
  rawText: "",
  shownText: "",
  lastSeq: -1,
  activityPhase: "typing",
  statusLabel: "正在输入…",
  rev: 0,
};

export interface UseBotLiveTurnStreamOptions {
  projectId: string;
  threadId: string | null | undefined;
  persistedMessages: ReadonlyArray<OrgMessage>;
  fallbackActiveTurnStatus?: string | null;
  fallbackActiveMemberId?: string | null;
  enabled?: boolean;
  onRequestReconcile?: () => void;
}

export interface BotLiveTurnViewState {
  isActive: boolean;
  isReconciling: boolean;
  turnId: string | null;
  triggerMessageId: string | null;
  memberId: string | null;
  phase: "typing" | "tool";
  statusLabel: string;
  draftText: string;
  streamVersion: string;
  activeTurns: ReadonlyArray<ActiveBotTurnSnapshot>;
  queuedTurns: ReadonlyArray<ActiveBotTurnSnapshot>;
  beginOptimisticPending: (memberId?: string | null, triggerMessageId?: string | null) => void;
  clearOptimisticPending: () => void;
}

/**
 * Manages live Bot reply state for a single thread (Plan A+ multi-slot & zero-flicker):
 * - Reads multi-slot `activeBotTurnQueueByThreadId` (fallback to legacy single-slot map)
 * - Immediate optimistic "正在输入…" state upon sending (15s fallback auto-clear)
 * - Subscribes to throttled `bot_turn.delta` WS events without re-rendering StudioContext
 * - Holds streamed draft visible during a 1.5s grace window on `completed` until the
 *   persisted body message for the same `turnId` arrives (never wiped by `progress_capsule`)
 */
export function useBotLiveTurnStream({
  projectId: _projectId,
  threadId,
  persistedMessages,
  fallbackActiveTurnStatus = null,
  fallbackActiveMemberId = null,
  enabled = true,
  onRequestReconcile,
}: UseBotLiveTurnStreamOptions): BotLiveTurnViewState {
  const studio = useOptionalStudio();
  const normalizedThreadId = typeof threadId === "string" ? threadId.trim() : "";

  const activeTurns = useMemo(
    () =>
      resolveThreadTurnQueue(
        normalizedThreadId,
        studio?.activeBotTurnQueueByThreadId,
        studio?.activeBotTurnsByThreadId,
      ),
    [
      normalizedThreadId,
      studio?.activeBotTurnQueueByThreadId,
      studio?.activeBotTurnsByThreadId,
    ],
  );
  const liveTurn = useMemo(() => selectPrimaryActiveBotTurn(activeTurns), [activeTurns]);
  const queuedTurns = useMemo(
    () => activeTurns.filter((t) => t.status === "queued"),
    [activeTurns],
  );

  const latestOutcome = normalizedThreadId
    ? studio?.latestTurnOutcomeByThreadId?.[normalizedThreadId] ?? null
    : null;
  const subscribeBotTurnStream = studio?.subscribeBotTurnStream;

  const [optimisticPending, setOptimisticPending] = useState<{
    memberId: string | null;
    triggerMessageId: string | null;
    startedAt: number;
  } | null>(null);
  const optimisticTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [streamState, setStreamState] = useState<StreamDraftState>(EMPTY_STREAM_STATE);
  const streamRef = useRef<StreamDraftState>(EMPTY_STREAM_STATE);
  const commitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [reconcilingTurnId, setReconcilingTurnId] = useState<string | null>(null);
  const reconcileTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconciledOnceRef = useRef<string | null>(null);
  const onRequestReconcileRef = useRef(onRequestReconcile);
  onRequestReconcileRef.current = onRequestReconcile;

  const clearReconcileTimer = useCallback(() => {
    if (reconcileTimerRef.current !== null) {
      clearTimeout(reconcileTimerRef.current);
      reconcileTimerRef.current = null;
    }
  }, []);

  const clearOptimisticTimer = useCallback(() => {
    if (optimisticTimerRef.current !== null) {
      clearTimeout(optimisticTimerRef.current);
      optimisticTimerRef.current = null;
    }
  }, []);

  const clearOptimisticPending = useCallback(() => {
    clearOptimisticTimer();
    setOptimisticPending(null);
  }, [clearOptimisticTimer]);

  const beginOptimisticPending = useCallback(
    (memberId?: string | null, triggerMessageId?: string | null) => {
      if (!enabled) return;
      clearOptimisticTimer();
      setOptimisticPending({
        memberId: memberId ?? null,
        triggerMessageId: triggerMessageId ?? null,
        startedAt: Date.now(),
      });
      optimisticTimerRef.current = setTimeout(() => {
        optimisticTimerRef.current = null;
        setOptimisticPending(null);
      }, OPTIMISTIC_PENDING_TIMEOUT_MS);
    },
    [clearOptimisticTimer, enabled],
  );

  const resetStream = useCallback(() => {
    if (commitTimerRef.current !== null) {
      clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    clearReconcileTimer();
    setReconcilingTurnId(null);
    streamRef.current = EMPTY_STREAM_STATE;
    setStreamState(EMPTY_STREAM_STATE);
  }, [clearReconcileTimer]);

  // Reset local live state whenever thread switches
  useEffect(() => {
    clearOptimisticPending();
    resetStream();
    reconciledOnceRef.current = null;
  }, [clearOptimisticPending, normalizedThreadId, resetStream]);

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      clearOptimisticTimer();
      clearReconcileTimer();
      if (commitTimerRef.current !== null) {
        clearTimeout(commitTimerRef.current);
        commitTimerRef.current = null;
      }
    };
  }, [clearOptimisticTimer, clearReconcileTimer]);

  // Real WS turn update supersedes optimistic pending state
  useEffect(() => {
    if (!optimisticPending) return;
    if (liveTurn) {
      clearOptimisticPending();
      return;
    }
    if (
      latestOutcome &&
      latestOutcome.ts >= optimisticPending.startedAt &&
      TERMINAL_TURN_STATUSES.has(latestOutcome.status)
    ) {
      clearOptimisticPending();
    }
  }, [clearOptimisticPending, latestOutcome, liveTurn, optimisticPending]);

  // Subscribe to direct 60ms bot_turn.delta bus (zero StudioContext re-render)
  useEffect(() => {
    if (!enabled || !normalizedThreadId || typeof subscribeBotTurnStream !== "function") {
      return;
    }
    const flushCommit = () => {
      if (commitTimerRef.current !== null) {
        clearTimeout(commitTimerRef.current);
        commitTimerRef.current = null;
      }
      const cur = streamRef.current;
      if (cur.shownText === cur.rawText) return;
      const committed: StreamDraftState = {
        ...cur,
        shownText: cur.rawText,
        rev: cur.rev + 1,
      };
      streamRef.current = committed;
      setStreamState(committed);
    };

    const unsub = subscribeBotTurnStream(normalizedThreadId, (ev) => {
      clearOptimisticPending();
      const prev = streamRef.current;
      const isNewTurn = prev.turnId !== ev.turnId;
      if (!isNewTurn && ev.seq <= prev.lastSeq) {
        return;
      }
      if (isNewTurn) {
        clearReconcileTimer();
        setReconcilingTurnId(null);
      }

      if (ev.kind === "reset") {
        if (commitTimerRef.current !== null) {
          clearTimeout(commitTimerRef.current);
          commitTimerRef.current = null;
        }
        const next: StreamDraftState = {
          turnId: ev.turnId,
          memberId: ev.memberId,
          rawText: "",
          shownText: "",
          lastSeq: ev.seq,
          activityPhase: "typing",
          statusLabel: "正在输入…",
          rev: prev.rev + 1,
        };
        streamRef.current = next;
        setStreamState(next);
        return;
      }

      if (ev.kind === "status") {
        const nextPhase = ev.activityPhase === "tool" ? "tool" : "typing";
        const nextLabel = nextPhase === "tool" ? "正在查阅…" : "正在输入…";
        const next: StreamDraftState = {
          ...(isNewTurn ? EMPTY_STREAM_STATE : prev),
          turnId: ev.turnId,
          memberId: ev.memberId,
          lastSeq: ev.seq,
          activityPhase: nextPhase,
          statusLabel: nextLabel,
          rev: prev.rev + 1,
        };
        streamRef.current = next;
        setStreamState(next);
        return;
      }

      // kind === "text"
      const delta = typeof ev.textDelta === "string" ? ev.textDelta : "";
      if (!delta) return;
      const base = isNewTurn ? EMPTY_STREAM_STATE : prev;
      const next: StreamDraftState = {
        ...base,
        turnId: ev.turnId,
        memberId: ev.memberId,
        rawText: base.rawText + delta,
        lastSeq: ev.seq,
        activityPhase: "typing",
        statusLabel: "正在输入…",
      };
      streamRef.current = next;
      if (commitTimerRef.current === null) {
        commitTimerRef.current = setTimeout(() => {
          commitTimerRef.current = null;
          flushCommit();
        }, STREAM_COMMIT_THROTTLE_MS);
      }
    });

    return () => {
      unsub();
      if (commitTimerRef.current !== null) {
        clearTimeout(commitTimerRef.current);
        commitTimerRef.current = null;
      }
    };
  }, [clearOptimisticPending, clearReconcileTimer, enabled, normalizedThreadId, subscribeBotTurnStream]);

  // Prefer active stream turnId when visible streamed text exists so queued turns never hijack reconciliation
  const effectiveTurnId =
    streamState.turnId && (streamRef.current.rawText || streamState.shownText)
      ? streamState.turnId
      : (liveTurn?.turnId ?? streamState.turnId ?? null);

  const isPersistedForTurn = useMemo(() => {
    if (!effectiveTurnId) return false;
    return persistedMessages.some((msg) =>
      isPersistedBodyMessageForTurn(msg, effectiveTurnId),
    );
  }, [effectiveTurnId, persistedMessages]);

  // Grace-period reconciliation on terminal turn outcome (eliminates vanish-then-flash)
  useEffect(() => {
    if (!latestOutcome || !streamState.turnId) return;
    if (
      latestOutcome.turnId !== streamState.turnId ||
      !TERMINAL_TURN_STATUSES.has(latestOutcome.status)
    ) {
      return;
    }

    const statusLower = latestOutcome.status.trim().toLowerCase();
    const hasStreamedText = Boolean(
      streamRef.current.rawText.trim() || streamState.shownText.trim(),
    );
    if (isPersistedForTurn || !hasStreamedText || SILENT_TERMINAL_STATUSES.has(statusLower)) {
      resetStream();
      return;
    }

    // Flush any pending buffered tail delta synchronously before holding the draft
    if (streamRef.current.shownText !== streamRef.current.rawText) {
      if (commitTimerRef.current !== null) {
        clearTimeout(commitTimerRef.current);
        commitTimerRef.current = null;
      }
      const flushed: StreamDraftState = {
        ...streamRef.current,
        shownText: streamRef.current.rawText,
        rev: streamRef.current.rev + 1,
      };
      streamRef.current = flushed;
      setStreamState(flushed);
    }

    setReconcilingTurnId(streamState.turnId);
    if (reconciledOnceRef.current !== streamState.turnId) {
      reconciledOnceRef.current = streamState.turnId;
      onRequestReconcileRef.current?.();
    }
    if (reconcileTimerRef.current === null) {
      reconcileTimerRef.current = setTimeout(() => {
        reconcileTimerRef.current = null;
        resetStream();
      }, TERMINAL_RECONCILE_GRACE_MS);
    }
  }, [isPersistedForTurn, latestOutcome, resetStream, streamState.shownText, streamState.turnId]);

  useEffect(() => {
    if (isPersistedForTurn && streamState.turnId) {
      resetStream();
    }
  }, [isPersistedForTurn, resetStream, streamState.turnId]);

  const liveTurnActive = Boolean(
    liveTurn && (liveTurn.status === "queued" || liveTurn.status === "running"),
  );
  const outcomeActive = Boolean(
    latestOutcome && (latestOutcome.status === "queued" || latestOutcome.status === "running"),
  );
  const fallbackActive = Boolean(
    !liveTurn &&
      !latestOutcome &&
      (fallbackActiveTurnStatus === "queued" || fallbackActiveTurnStatus === "running"),
  );
  const isReconciling = Boolean(
    reconcilingTurnId && streamState.turnId === reconcilingTurnId && !isPersistedForTurn,
  );
  const streamActive = Boolean(
    streamState.turnId &&
      (isReconciling ||
        !latestOutcome ||
        latestOutcome.turnId !== streamState.turnId ||
        !TERMINAL_TURN_STATUSES.has(latestOutcome.status)),
  );
  const isActive = Boolean(
    enabled &&
      !isPersistedForTurn &&
      (liveTurnActive || outcomeActive || fallbackActive || streamActive || optimisticPending),
  );

  const phase: "typing" | "tool" = streamState.activityPhase;
  const statusLabel = phase === "tool" ? "正在查阅…" : "正在输入…";
  const draftText = isActive ? streamState.shownText : "";
  const resolvedMemberId =
    liveTurn?.memberId ??
    streamState.memberId ??
    optimisticPending?.memberId ??
    (outcomeActive ? latestOutcome?.memberId ?? null : null) ??
    fallbackActiveMemberId ??
    null;

  const matchedTurnForTrigger = effectiveTurnId
    ? activeTurns.find((t) => t.turnId === effectiveTurnId) ?? null
    : null;
  const triggerMessageId =
    matchedTurnForTrigger?.triggerMessageId ??
    (latestOutcome && latestOutcome.turnId === effectiveTurnId
      ? latestOutcome.triggerMessageId
      : null) ??
    liveTurn?.triggerMessageId ??
    optimisticPending?.triggerMessageId ??
    null;

  return {
    isActive,
    isReconciling,
    turnId: effectiveTurnId,
    triggerMessageId,
    memberId: resolvedMemberId,
    phase,
    statusLabel,
    draftText,
    streamVersion: `${isActive ? 1 : 0}:${isReconciling ? 1 : 0}:${phase}:${draftText.length}:${streamState.rev}`,
    activeTurns,
    queuedTurns,
    beginOptimisticPending,
    clearOptimisticPending,
  };
}

/**
 * Debounced thread read acknowledgement invoked when a thread becomes visible or receives a new reply.
 * Deduplicates by `(projectId, threadId, lastMessageId)` to avoid redundant calls or reload loops.
 */
export function useMarkOrgThreadRead({
  projectId,
  threadId,
  lastMessageId,
  dataReady,
}: {
  projectId: string;
  threadId: string | null | undefined;
  lastMessageId: string | null | undefined;
  dataReady: boolean;
}): void {
  const lastMarkedKeyRef = useRef<string>("");

  useEffect(() => {
    const tid = typeof threadId === "string" ? threadId.trim() : "";
    const mid = typeof lastMessageId === "string" ? lastMessageId.trim() : "";
    if (!dataReady || !projectId || !tid || !mid) return;
    if (typeof document !== "undefined" && document.hidden) return;
    if (typeof api.markOrgThreadRead !== "function") return;
    const key = `${projectId}:${tid}:${mid}`;
    if (lastMarkedKeyRef.current === key) return;

    const timer = setTimeout(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      if (lastMarkedKeyRef.current === key) return;
      lastMarkedKeyRef.current = key;
      void api
        .markOrgThreadRead(projectId, tid)
        .then((res) => {
          if (res && res.updatedCount > 0) {
            studioInvalidationBus.invalidate("org_inbox", undefined, "mark_thread_read");
            notifyCommThreadsChanged(projectId);
          }
        })
        .catch(() => {
          // Allow retry on subsequent visibility or message updates
          if (lastMarkedKeyRef.current === key) {
            lastMarkedKeyRef.current = "";
          }
        });
    }, MARK_READ_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [dataReady, lastMessageId, projectId, threadId]);
}
