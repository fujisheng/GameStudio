import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ChatSenderHeaderLine,
  ChatStreamAvatar,
  resolveCurrentUserChatIdentity,
  resolveOtherHumanOrBotIdentity,
} from "./chat/ChatSenderIdentity";
import { StudioIcon } from "./icons";
import { UnifiedChatComposer } from "./chat/UnifiedChatComposer";
import { UNIFIED_BOT_BUBBLE_CLASS } from "./chat/UnifiedMessageStream";
import { ChatScrollToBottomButton } from "./ui/ChatScrollToBottomButton";
import { IconActionButton } from "./ui/IconActionButton";
import type { ConversationKind, Message, TaskStatus } from "@gamestudio/protocol";
import { api } from "../lib/api";
import { TASK_STATUS_LABELS, formatTimeShort } from "../lib/format";
import { useStudio, type TranscriptDeltaEntry } from "../lib/store";
import { useChatAutoScroll } from "../lib/use-chat-auto-scroll";
import { useScrollFeather } from "../lib/use-scroll-feather";
import { MarkdownContent } from "./MarkdownContent";

interface TaskChatPanelProps {
  taskId: string;
  taskTitle?: string;
  taskStatus?: TaskStatus;
  activeRunId?: string | null;
  agentLabel?: string | null;
  compact?: boolean;
}

interface MessageWindowState {
  items: Message[];
  visibleCount: number;
}

const INITIAL_WINDOW_SIZE = 30;
const WINDOW_STEP = 30;

function isToolMessage(msg: Message): boolean {
  if (msg.msgType === "tool_event") {
    return true;
  }
  const ek = msg.payload?.eventKind;
  return ek === "tool_use" || ek === "tool_result";
}

function getToolHeaderLabel(
  eventKind: string,
  toolName: string | undefined,
): string {
  const kindLabel = eventKind === "tool_result" ? "tool_result" : "tool_use";
  return `${kindLabel} · ${toolName ?? "工具调用"}`;
}

function getPersistedMaxSeqByRun(items: Message[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const msg of items) {
    const runId =
      typeof msg.payload?.runId === "string" ? msg.payload.runId : null;
    if (!runId) {
      continue;
    }
    const seq =
      typeof msg.payload?.lastSeq === "number"
        ? msg.payload.lastSeq
        : typeof msg.payload?.seq === "number"
          ? msg.payload.seq
          : null;
    if (seq !== null) {
      const prev = map.get(runId) ?? -1;
      if (seq > prev) {
        map.set(runId, seq);
      }
    }
  }
  return map;
}

export function TaskChatPanel({
  taskId,
  taskTitle,
  taskStatus,
  activeRunId,
  agentLabel,
  compact = false,
}: TaskChatPanelProps) {
  const {
    selectedProjectId,
    producerMemberId,
    currentMemberId,
    user,
    members,
    transcriptDeltasByRun,
    taskVersionById,
    settledRunIds,
    clearTranscriptDeltas,
    refreshChats,
    refreshInbox,
    sendShortcut,
  } = useStudio();

  const currentUserIdentity = useMemo(
    () =>
      resolveCurrentUserChatIdentity({
        user: user ?? null,
        currentMemberId: currentMemberId ?? producerMemberId ?? null,
        studioMembers: members ?? [],
      }),
    [currentMemberId, members, producerMemberId, user],
  );

  const agentIdentity = useMemo(
    () =>
      resolveOtherHumanOrBotIdentity({
        kind: "bot",
        displayName: agentLabel || "Agent",
        defaultRoleTitle: null,
        defaultAvatarId: "b02",
      }),
    [agentLabel],
  );

  const [trackedTaskId, setTrackedTaskId] = useState(taskId);
  const [threadKind, setThreadKind] =
    useState<ConversationKind>("task_session");
  const [msgState, setMsgState] = useState<MessageWindowState>({
    items: [],
    visibleCount: INITIAL_WINDOW_SIZE,
  });
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [expandedToolIds, setExpandedToolIds] = useState<
    Record<string, boolean>
  >({});
  const [composerText, setComposerText] = useState("");
  const [sendMode, setSendMode] = useState<"queue" | "interrupt">("queue");
  const [sending, setSending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [replyingMessageId, setReplyingMessageId] = useState<string | null>(
    null,
  );
  const [replyErrors, setReplyErrors] = useState<Record<string, string>>({});
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);
  const [loadedSessionKey, setLoadedSessionKey] = useState<string | null>(null);

  if (trackedTaskId !== taskId) {
    setTrackedTaskId(taskId);
    setThreadKind("task_session");
    setMsgState({ items: [], visibleCount: INITIAL_WINDOW_SIZE });
    setNextCursor(null);
    setExpandedToolIds({});
    setFeedbackBanner(null);
    setReplyErrors({});
    setReplyingMessageId(null);
  }

  const taskVersion = taskVersionById[taskId] ?? 0;
  const reqSeqRef = useRef(0);
  const lastSyncedVersionRef = useRef<number>(taskVersion);
  const settledRunIdsRef = useRef(settledRunIds);
  settledRunIdsRef.current = settledRunIds;
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const innerListRef = useRef<HTMLDivElement | null>(null);
  const { scrollRef: featherScrollRef } = useScrollFeather(scrollContainerRef, [
    msgState.items.length,
    msgState.visibleCount,
    loading,
  ]);
  const pendingPrependScrollRef = useRef<{
    prevScrollHeight: number;
    prevScrollTop: number;
  } | null>(null);

  // Collect live WS transcript deltas matching this taskId (for task_session)
  const liveDeltas = useMemo<TranscriptDeltaEntry[]>(() => {
    if (threadKind !== "task_session") {
      return [];
    }
    const merged: TranscriptDeltaEntry[] = [];
    for (const entries of Object.values(transcriptDeltasByRun)) {
      for (const entry of entries) {
        if (entry.taskId === taskId) {
          merged.push(entry);
        }
      }
    }
    return merged.sort((a, b) =>
      a.runId === b.runId ? a.seq - b.seq : a.ts - b.ts,
    );
  }, [threadKind, taskId, transcriptDeltasByRun]);

  const liveDeltasRef = useRef(liveDeltas);
  liveDeltasRef.current = liveDeltas;

  const clearSettledLiveDeltas = useCallback(
    (
      deltasSnapshot: TranscriptDeltaEntry[],
      persistedItems: Message[],
    ) => {
      if (deltasSnapshot.length === 0) {
        return;
      }
      const persistedMaxByRun = getPersistedMaxSeqByRun(persistedItems);
      const statsByRun = new Map<
        string,
        { maxSeq: number; maxTurnDoneSeq: number }
      >();

      for (const ev of deltasSnapshot) {
        const cur = statsByRun.get(ev.runId) ?? {
          maxSeq: -1,
          maxTurnDoneSeq: -1,
        };
        if (ev.seq > cur.maxSeq) {
          cur.maxSeq = ev.seq;
        }
        if (ev.eventKind === "turn_done" && ev.seq > cur.maxTurnDoneSeq) {
          cur.maxTurnDoneSeq = ev.seq;
        }
        statsByRun.set(ev.runId, cur);
      }

      for (const [runId, stats] of statsByRun) {
        const isSettled = Boolean(settledRunIdsRef.current[runId]);
        const persistedMax = persistedMaxByRun.get(runId) ?? -1;
        let clearUpTo = -1;
        if (isSettled) {
          clearUpTo = stats.maxSeq;
        } else if (stats.maxTurnDoneSeq >= 0) {
          clearUpTo = Math.max(stats.maxTurnDoneSeq, persistedMax);
        } else if (persistedMax >= 0) {
          clearUpTo = persistedMax;
        }
        if (clearUpTo >= 0) {
          clearTranscriptDeltas(runId, clearUpTo);
        }
      }
    },
    [clearTranscriptDeltas],
  );

  // Effect 1: Reset & load latest tail ONLY when [taskId, threadKind] changes
  useEffect(() => {
    const reqSeq = ++reqSeqRef.current;
    lastSyncedVersionRef.current = taskVersion;
    const liveSnapshot =
      threadKind === "task_session" ? liveDeltasRef.current : [];

    setMsgState({ items: [], visibleCount: INITIAL_WINDOW_SIZE });
    setNextCursor(null);
    setExpandedToolIds({});
    setFeedbackBanner(null);
    setReplyErrors({});
    setReplyingMessageId(null);
    const sessionKeyForReq = `${taskId}:${threadKind}`;
    setLoading(true);
    setLoadedSessionKey(null);
    pendingPrependScrollRef.current = null;

    void (async () => {
      try {
        const res = await api.listTaskMessages(taskId, {
          kind: threadKind,
          limit: 50,
          direction: "desc",
        });
        if (reqSeqRef.current !== reqSeq) {
          return;
        }
        setMsgState({
          items: res.items,
          visibleCount: INITIAL_WINDOW_SIZE,
        });
        setNextCursor(res.nextCursor);
        setLoadedSessionKey(sessionKeyForReq);
        if (threadKind === "task_session") {
          clearSettledLiveDeltas(liveSnapshot, res.items);
        }
      } catch (err) {
        if (reqSeqRef.current !== reqSeq) {
          return;
        }
        setMsgState({ items: [], visibleCount: INITIAL_WINDOW_SIZE });
        setNextCursor(null);
        setLoadedSessionKey(sessionKeyForReq);
        setFeedbackBanner(
          err instanceof Error ? err.message : "加载对话记录失败",
        );
      } finally {
        if (reqSeqRef.current === reqSeq) {
          setLoading(false);
        }
      }
    })();
    // Intentionally scoped strictly to [taskId, threadKind] so WS updates don't wipe local UI state
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId, threadKind, clearSettledLiveDeltas]);

  // Effect 2: Incremental tail merge when this taskId receives WS updates
  useEffect(() => {
    if (taskVersion === lastSyncedVersionRef.current) {
      return;
    }
    lastSyncedVersionRef.current = taskVersion;

    const reqSeq = ++reqSeqRef.current;
    const liveSnapshot =
      threadKind === "task_session" ? liveDeltasRef.current : [];

    void (async () => {
      try {
        const res = await api.listTaskMessages(taskId, {
          kind: threadKind,
          limit: 50,
          direction: "desc",
        });
        if (reqSeqRef.current !== reqSeq) {
          return;
        }
        setMsgState((prev) => {
          const latestById = new Map(res.items.map((m) => [m.id, m]));
          const seen = new Set<string>();
          const merged = prev.items.map((m) => {
            seen.add(m.id);
            return latestById.get(m.id) ?? m;
          });
          const added = res.items.filter((m) => !seen.has(m.id));
          if (added.length === 0) {
            const changed = merged.some((m, i) => m !== prev.items[i]);
            return changed ? { ...prev, items: merged } : prev;
          }
          return {
            items: [...merged, ...added],
            visibleCount: prev.visibleCount + added.length,
          };
        });
        if (threadKind === "task_session") {
          clearSettledLiveDeltas(liveSnapshot, res.items);
        }
      } catch {
        // Keep existing local messages & live stream on transient reload error
      }
    })();
  }, [taskId, threadKind, taskVersion, clearSettledLiveDeltas]);

  const handleLoadMore = async () => {
    const scrollEl = scrollContainerRef.current;
    const snapshot = scrollEl
      ? {
          prevScrollHeight: scrollEl.scrollHeight,
          prevScrollTop: scrollEl.scrollTop,
        }
      : null;

    if (msgState.items.length > msgState.visibleCount) {
      pendingPrependScrollRef.current = snapshot;
      setMsgState((prev) => ({
        ...prev,
        visibleCount: prev.visibleCount + WINDOW_STEP,
      }));
      return;
    }
    if (!nextCursor) {
      return;
    }
    const reqSeq = reqSeqRef.current;
    setLoadingMore(true);
    try {
      const res = await api.listTaskMessages(taskId, {
        kind: threadKind,
        cursor: nextCursor,
        limit: 50,
        direction: "desc",
      });
      if (reqSeqRef.current !== reqSeq) {
        return;
      }
      pendingPrependScrollRef.current = scrollContainerRef.current
        ? {
            prevScrollHeight: scrollContainerRef.current.scrollHeight,
            prevScrollTop: scrollContainerRef.current.scrollTop,
          }
        : snapshot;
      setMsgState((prev) => {
        const seen = new Set(prev.items.map((m) => m.id));
        const added = res.items.filter((m) => !seen.has(m.id));
        return {
          items: [...added, ...prev.items],
          visibleCount: prev.visibleCount + added.length,
        };
      });
      setNextCursor(res.nextCursor);
    } catch (err) {
      setFeedbackBanner(
        err instanceof Error ? err.message : "加载更早消息失败",
      );
    } finally {
      setLoadingMore(false);
    }
  };

  const messages = msgState.items;
  const visibleCount = msgState.visibleCount;
  const hiddenEarlierCount = Math.max(0, messages.length - visibleCount);
  const visibleMessages = useMemo(
    () =>
      hiddenEarlierCount > 0 ? messages.slice(hiddenEarlierCount) : messages,
    [messages, hiddenEarlierCount],
  );

  const persistedMaxByRun = useMemo(
    () => getPersistedMaxSeqByRun(messages),
    [messages],
  );

  const groupedLiveBlocks = useMemo(() => {
    if (threadKind !== "task_session") {
      return [];
    }
    type LiveBlock =
      | { kind: "thinking"; key: string; runId: string; text: string }
      | { kind: "assistant"; key: string; runId: string; text: string }
      | { kind: "tool"; key: string; entry: TranscriptDeltaEntry }
      | { kind: "turn_done"; key: string; ts: number };

    const blocks: LiveBlock[] = [];
    for (const ev of liveDeltas) {
      const persistedMax = persistedMaxByRun.get(ev.runId) ?? -1;
      if (ev.seq <= persistedMax) {
        continue;
      }
      if (ev.eventKind === "assistant_delta" && ev.text) {
        const last = blocks[blocks.length - 1];
        if (last && last.kind === "assistant" && last.runId === ev.runId) {
          last.text += ev.text;
        } else {
          blocks.push({
            kind: "assistant",
            key: `asst-${ev.runId}-${ev.seq}`,
            runId: ev.runId,
            text: ev.text,
          });
        }
      } else if (ev.eventKind === "thinking_summary" && ev.text) {
        const last = blocks[blocks.length - 1];
        if (last && last.kind === "thinking" && last.runId === ev.runId) {
          last.text += ev.text;
        } else {
          blocks.push({
            kind: "thinking",
            key: `think-${ev.runId}-${ev.seq}`,
            runId: ev.runId,
            text: ev.text,
          });
        }
      } else if (
        ev.eventKind === "tool_use" ||
        ev.eventKind === "tool_result"
      ) {
        blocks.push({
          kind: "tool",
          key: `tool-${ev.runId}-${ev.seq}`,
          entry: ev,
        });
      } else if (ev.eventKind === "turn_done") {
        blocks.push({
          kind: "turn_done",
          key: `done-${ev.runId}-${ev.seq}`,
          ts: ev.ts,
        });
      }
    }
    return blocks;
  }, [threadKind, liveDeltas, persistedMaxByRun]);

  const sessionKey = `${taskId}:${threadKind}`;
  const lastMsg = visibleMessages[visibleMessages.length - 1];
  const lastLive = groupedLiveBlocks[groupedLiveBlocks.length - 1];
  const lastLiveLen =
    lastLive && (lastLive.kind === "assistant" || lastLive.kind === "thinking")
      ? lastLive.text.length
      : 0;
  const {
    handleScroll,
    showScrollToBottom,
    hasNewMessages,
    scrollToBottom,
    notifyUserSentMessage,
  } = useChatAutoScroll({
    scrollRef: scrollContainerRef,
    innerRef: innerListRef,
    sessionKey,
    dataReady: !loading && loadedSessionKey === sessionKey,
    contentVersion: `${visibleMessages.length}:${lastMsg?.id ?? ""}:${groupedLiveBlocks.length}:${lastLive?.key ?? ""}:${lastLiveLen}`,
    tailKey: `${lastMsg?.id ?? ""}:${groupedLiveBlocks.length}:${lastLive?.key ?? ""}`,
    nearBottomThresholdPx: 48,
    shouldSuppressAutoPin: () => Boolean(pendingPrependScrollRef.current),
  });

  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) {
      return;
    }
    if (pendingPrependScrollRef.current) {
      const { prevScrollHeight, prevScrollTop } =
        pendingPrependScrollRef.current;
      pendingPrependScrollRef.current = null;
      const delta = el.scrollHeight - prevScrollHeight;
      el.scrollTop = prevScrollTop + Math.max(0, delta);
    }
  }, [taskId, threadKind, loading, msgState.items.length, msgState.visibleCount]);

  const repliedQuestionIds = useMemo(() => {
    const set = new Set<string>();
    for (const m of messages) {
      if (m.replyToMessageId) {
        set.add(m.replyToMessageId);
      }
    }
    return set;
  }, [messages]);

  const toggleToolExpand = (key: string) => {
    setExpandedToolIds((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSendChat = async (mode: "queue" | "interrupt") => {
    const trimmed = composerText.trim();
    if (!trimmed) {
      return;
    }
    setSending(true);
    setFeedbackBanner(null);
    try {
      const res = await api.sendTaskChat(taskId, {
        messageMd: trimmed,
        mode,
        memberId: producerMemberId ?? undefined,
      });
      setComposerText("");
      notifyUserSentMessage();
      setMsgState((prev) =>
        prev.items.some((m) => m.id === res.message.id)
          ? prev
          : {
              items: [...prev.items, res.message],
              visibleCount: prev.visibleCount + 1,
            },
      );
      if (res.queuedOffline) {
        if (taskStatus === "blocked") {
          setFeedbackBanner("已记录至任务会话，请先解决阻塞卡点后再恢复执行");
        } else if (taskStatus === "in_review") {
          setFeedbackBanner("已记录至任务会话，当前任务正在等待闸门审批");
        } else if (taskStatus === "queued") {
          setFeedbackBanner("已记录至任务会话，任务正在等待资源锁排队调度");
        } else {
          setFeedbackBanner("已写入离线队列，Runner 上线后将自动投递");
        }
      } else {
        setFeedbackBanner(
          mode === "interrupt"
            ? "已下发立即中断转向指令"
            : "已排队发送给运行中的 Agent",
        );
      }
      await refreshChats().catch(() => undefined);
    } catch (err) {
      setFeedbackBanner(err instanceof Error ? err.message : "发送指令失败");
    } finally {
      setSending(false);
    }
  };

  const handleCancelTask = async () => {
    setCancelling(true);
    setFeedbackBanner(null);
    try {
      await api.cancelTask(taskId);
      setFeedbackBanner("已终止任务并释放关联运行与资源锁");
      await Promise.all([
        refreshChats().catch(() => undefined),
        refreshInbox().catch(() => undefined),
      ]);
    } catch (err) {
      setFeedbackBanner(err instanceof Error ? err.message : "取消任务失败");
    } finally {
      setCancelling(false);
    }
  };

  const handleReplyQuestion = async (questionMsgId: string) => {
    const replyMd = (replyDrafts[questionMsgId] ?? "").trim();
    if (!replyMd || replyingMessageId === questionMsgId) {
      return;
    }
    setReplyingMessageId(questionMsgId);
    setReplyErrors((prev) => {
      if (!(questionMsgId in prev)) return prev;
      const next = { ...prev };
      delete next[questionMsgId];
      return next;
    });
    setFeedbackBanner(null);
    try {
      const res = await api.replyToMessage(questionMsgId, {
        replyMd,
        memberId: producerMemberId ?? undefined,
      });
      setReplyDrafts((prev) => ({ ...prev, [questionMsgId]: "" }));
      notifyUserSentMessage();
      setMsgState((prev) =>
        prev.items.some((m) => m.id === res.replyMessage.id)
          ? prev
          : {
              items: [...prev.items, res.replyMessage],
              visibleCount: prev.visibleCount + 1,
            },
      );
      setFeedbackBanner("已回复成员提问");
      await Promise.all([
        refreshChats().catch(() => undefined),
        refreshInbox().catch(() => undefined),
      ]);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "回复提问失败";
      setReplyErrors((prev) => ({ ...prev, [questionMsgId]: errMsg }));
      setFeedbackBanner(errMsg);
    } finally {
      setReplyingMessageId((prev) => (prev === questionMsgId ? null : prev));
    }
  };

  const isTerminalTask = taskStatus === "done" || taskStatus === "cancelled";

  return (
    <div
      className={`gs-card flex flex-col rounded-2xl border ${
        compact ? "h-[520px]" : "h-[calc(100vh-11rem)] min-h-[420px]"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--gs-hairline)] px-3.5 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <h3
              title={taskTitle ?? `任务 ${taskId}`}
              className="min-w-0 flex-1 truncate text-sm font-semibold tracking-[-0.01em] text-[var(--gs-text)]"
            >
              {taskTitle ?? `任务 ${taskId}`}
            </h3>
            {taskStatus && (
              <span className="shrink-0 text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                {TASK_STATUS_LABELS[taskStatus]}
              </span>
            )}
          </div>
          <p className="text-[11px] gs-text-muted">
            {agentLabel ? `CLI: ${agentLabel}` : "Agent 会话"}
            {activeRunId ? ` · Run ${activeRunId.slice(0, 8)}` : ""}
          </p>
        </div>

        <IconActionButton
          icon="stop"
          size="md"
          tone="danger"
          label="强制停止/取消任务"
          tooltip="强制停止/取消任务"
          disabled={cancelling || isTerminalTask}
          onClick={() => void handleCancelTask()}
        />
      </div>

      <div
        role="tablist"
        aria-label="会话线程切换"
        className="flex items-center gap-1.5 border-b border-[var(--gs-hairline)] bg-[var(--gs-surface-subtle)]/65 px-3.5 py-1.5 text-xs"
      >
        <button
          type="button"
          role="tab"
          aria-selected={threadKind === "task_session"}
          onClick={() => setThreadKind("task_session")}
          className={`rounded-lg px-2.5 py-1 font-medium transition ${
            threadKind === "task_session"
              ? "gs-segmented-item-active"
              : "gs-text-muted hover:text-[var(--gs-text)]"
          }`}
        >
          执行对话 (task_session)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={threadKind === "structured_thread"}
          onClick={() => setThreadKind("structured_thread")}
          className={`rounded-lg px-2.5 py-1 font-medium transition ${
            threadKind === "structured_thread"
              ? "gs-segmented-item-active"
              : "gs-text-muted hover:text-[var(--gs-text)]"
          }`}
        >
          跨成员协商 (structured_thread)
        </button>
      </div>

      <div className="relative flex flex-1 min-h-0 flex-col">
        <div
          ref={featherScrollRef}
          data-testid="task-chat-scroll-container"
          onScroll={handleScroll}
          className="gs-scroll-feather flex-1 min-w-0 overflow-y-auto overflow-x-hidden gs-scroll-pane bg-[var(--page-canvas,var(--gs-bg))] p-3.5"
        >
        <div ref={innerListRef} className="gs-stack-list">
        {(hiddenEarlierCount > 0 || nextCursor) && (
          <div className="flex justify-center pb-1">
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void handleLoadMore()}
              className="gs-btn-ghost inline-flex h-[24px] items-center rounded-[6px] px-2.5 text-[11px] font-medium disabled:opacity-50"
            >
              {loadingMore
                ? "加载中..."
                : hiddenEarlierCount > 0
                  ? `加载更早消息 (还有 ${hiddenEarlierCount} 条)`
                  : "加载更早消息"}
            </button>
          </div>
        )}

        {loading && messages.length === 0 ? (
          <p className="text-center text-xs gs-text-muted py-6">
            正在加载对话记录...
          </p>
        ) : visibleMessages.length === 0 && groupedLiveBlocks.length === 0 ? (
          <p className="text-center text-xs gs-text-muted py-6">
            {threadKind === "structured_thread"
              ? "暂无跨成员协商与问答记录。"
              : "暂无消息记录，可在下方直接向 Agent 发送指令。"}
          </p>
        ) : null}

        {visibleMessages.map((msg) => {
          if (isToolMessage(msg)) {
            const expanded = Boolean(expandedToolIds[msg.id]);
            const eventKind =
              typeof msg.payload?.eventKind === "string"
                ? msg.payload.eventKind
                : "tool_use";
            const toolName =
              typeof msg.payload?.toolName === "string"
                ? msg.payload.toolName
                : undefined;

            return (
              <div
                key={msg.id}
                data-task-message-id={msg.id}
                data-testid={`tool-block-${msg.id}`}
                className="rounded-xl bg-[var(--muted-fill,var(--gs-surface-subtle))] text-xs"
              >
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => toggleToolExpand(msg.id)}
                  className="flex w-full min-w-0 items-center justify-between gap-2 px-3 py-1.5 text-left text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)]"
                >
                  <span className="inline-flex flex-1 min-w-0 overflow-hidden items-center gap-1.5 font-mono text-[11px]">
                    <StudioIcon name="wrench" size="xs" tone="accent" className="shrink-0" />
                    <span className="min-w-0 truncate">
                      {getToolHeaderLabel(eventKind, toolName)}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] gs-text-muted shrink-0">
                    <span>{expanded ? "收起" : "展开"}</span>
                    {expanded ? (
                      <StudioIcon name="chevron-down" size="sm" />
                    ) : (
                      <StudioIcon name="chevron-right" size="sm" />
                    )}
                  </span>
                </button>
                {expanded && (
                  <div className="border-t border-[var(--gs-border)] px-3 py-2 text-[11px] text-[var(--gs-text-secondary)] space-y-1">
                    <pre className="whitespace-pre-wrap font-mono break-words">
                      {msg.bodyMd}
                    </pre>
                    {Object.keys(msg.payload).length > 0 && (
                      <pre className="whitespace-pre-wrap font-mono text-[11px] gs-text-muted break-all">
                        {JSON.stringify(msg.payload, null, 2)}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            );
          }

          const isHuman = msg.senderKind === "human";
          const isQuestion = msg.msgType === "question";
          const needsInlineReply =
            isQuestion && !repliedQuestionIds.has(msg.id);
          const isReplying = replyingMessageId === msg.id;
          const replyErr = replyErrors[msg.id];

          const senderIdentity = isHuman ? currentUserIdentity : agentIdentity;

          if (threadKind === "task_session") {
            return (
              <div
                key={msg.id}
                data-task-message-id={msg.id}
                className={
                  isHuman
                    ? "flex flex-col items-end gap-1"
                    : "space-y-1.5"
                }
              >
                <div
                  data-bubble-tail={isHuman ? "right" : "left"}
                  className={
                    isHuman
                      ? "gs-unified-user-bubble gs-user-bubble mr-1.5 max-w-[86%] rounded-[14px] rounded-tr-[4px] px-3.5 py-2 space-y-1.5"
                      : `${UNIFIED_BOT_BUBBLE_CLASS} ml-1.5 max-w-[92%] space-y-1.5`
                  }
                >
                  <MarkdownContent
                    content={msg.bodyMd}
                    className="gs-chat-prose-compact"
                    context={{
                      surface: "chat",
                      projectId: selectedProjectId !== "all" ? selectedProjectId : null,
                    }}
                  />
                  {needsInlineReply && (
                    <div className="pt-1.5 border-t border-[var(--gs-border)] space-y-1.5">
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          aria-label={`回复提问-${msg.id}`}
                          disabled={isReplying}
                          value={replyDrafts[msg.id] ?? ""}
                          onChange={(e) =>
                            setReplyDrafts((prev) => ({
                              ...prev,
                              [msg.id]: e.target.value,
                            }))
                          }
                          placeholder="回复 Agent 提问..."
                          className="gs-input flex-1 rounded-lg border px-2 py-1 text-[11px] disabled:opacity-50"
                        />
                        <button
                          type="button"
                          disabled={isReplying || !(replyDrafts[msg.id] ?? "").trim()}
                          onClick={() => void handleReplyQuestion(msg.id)}
                          className="gs-btn-primary rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                        >
                          {isReplying ? "回复中..." : "回复"}
                        </button>
                      </div>
                      {replyErr && (
                        <div
                          role="alert"
                          className="gs-callout gs-callout-danger rounded px-2 py-1 text-[11px]"
                        >
                          {replyErr}
                        </div>
                      )}
                    </div>
                  )}
                </div>
                {formatTimeShort(msg.createdAt) ? (
                  <span className="px-1 text-[11px] gs-text-muted tabular-nums">
                    {formatTimeShort(msg.createdAt)}
                  </span>
                ) : null}
              </div>
            );
          }

          return (
            <div
              key={msg.id}
              data-task-message-id={msg.id}
              className={`flex items-start gap-2.5 ${isHuman ? "justify-end" : ""}`}
            >
              {!isHuman ? (
                <div className="mt-0.5 shrink-0">
                  <ChatStreamAvatar identity={senderIdentity} />
                </div>
              ) : null}
              <div
                className={`flex min-w-0 max-w-[calc(100%-46px)] flex-col gap-1 ${
                  isHuman ? "items-end" : "items-start"
                }`}
              >
                <ChatSenderHeaderLine
                  align={isHuman ? "right" : "left"}
                  displayName={senderIdentity.displayName}
                  roleTitle={senderIdentity.roleTitle}
                  extra={
                    <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                      {msg.msgType}
                    </span>
                  }
                  timestamp={formatTimeShort(msg.createdAt)}
                />
                <div
                  data-bubble-tail={isHuman ? "right" : "left"}
                  className={`w-fit max-w-full min-w-0 rounded-[14px] px-3.5 py-2 space-y-1.5 ${
                    isHuman
                      ? "gs-unified-user-bubble gs-user-bubble rounded-tr-[4px]"
                      : "gs-unified-bot-bubble rounded-tl-[4px]"
                  }`}
                >
                  <MarkdownContent
                    content={msg.bodyMd}
                    className="gs-chat-prose-compact"
                    context={{
                      surface: "chat",
                      projectId: selectedProjectId !== "all" ? selectedProjectId : null,
                    }}
                  />

                  {needsInlineReply && (
                    <div className="pt-1.5 border-t border-[var(--gs-border)] space-y-1.5">
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          aria-label={`回复提问-${msg.id}`}
                          disabled={isReplying}
                          value={replyDrafts[msg.id] ?? ""}
                          onChange={(e) =>
                            setReplyDrafts((prev) => ({
                              ...prev,
                              [msg.id]: e.target.value,
                            }))
                          }
                          placeholder="回复 Agent 提问..."
                          className="gs-input flex-1 rounded-lg border px-2 py-1 text-[11px] disabled:opacity-50"
                        />
                        <button
                          type="button"
                          disabled={isReplying || !(replyDrafts[msg.id] ?? "").trim()}
                          onClick={() => void handleReplyQuestion(msg.id)}
                          className="gs-btn-primary rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                        >
                          {isReplying ? "回复中..." : "回复"}
                        </button>
                      </div>
                      {replyErr && (
                        <div
                          role="alert"
                          className="gs-callout gs-callout-danger rounded px-2 py-1 text-[11px]"
                        >
                          {replyErr}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
              {isHuman ? (
                <div className="mt-0.5 shrink-0">
                  <ChatStreamAvatar identity={senderIdentity} />
                </div>
              ) : null}
            </div>
          );
        })}

        {groupedLiveBlocks.length > 0 && (
          <div
            data-testid="live-transcript-stream"
            className="gs-stack-tight pt-2 border-t border-[var(--gs-hairline)]"
          >
            {groupedLiveBlocks.map((block) => {
              if (block.kind === "thinking") {
                return (
                  <div
                    key={block.key}
                    className="rounded-xl bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 py-2 text-[11px] italic gs-text-muted whitespace-pre-wrap"
                  >
                    思考摘要：{block.text}
                  </div>
                );
              }
              if (block.kind === "assistant") {
                return (
                  <div
                    key={block.key}
                    className="rounded-[12px] bg-[var(--info-soft,var(--gs-info-soft))] px-3.5 py-2.5 text-[var(--foreground,var(--gs-text))] whitespace-pre-wrap"
                  >
                    <div className="mb-1 flex items-center gap-1.5 text-[11px] gs-status-text-success font-medium">
                      <span className="h-1.5 w-1.5 rounded-full gs-dot gs-dot-success gs-dot-breathe" />
                      <span>实时输出</span>
                    </div>
                    <MarkdownContent
                      content={block.text}
                      className="gs-chat-prose-compact"
                      context={{
                        surface: "chat",
                        projectId: selectedProjectId !== "all" ? selectedProjectId : null,
                      }}
                    />
                  </div>
                );
              }
              if (block.kind === "tool") {
                const expanded = Boolean(expandedToolIds[block.key]);
                return (
                  <div
                    key={block.key}
                    data-testid={`live-tool-block-${block.entry.seq}`}
                    className="rounded-xl bg-[var(--muted-fill,var(--gs-surface-subtle))] text-xs"
                  >
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() => toggleToolExpand(block.key)}
                      className="flex w-full min-w-0 items-center justify-between gap-2 px-3 py-1.5 text-left text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)]"
                    >
                      <span className="inline-flex flex-1 min-w-0 overflow-hidden items-center gap-1.5 font-mono text-[11px]">
                        <StudioIcon name="wrench" size="xs" tone="accent" className="shrink-0" />
                        <span className="min-w-0 truncate">
                          {getToolHeaderLabel(
                            block.entry.eventKind,
                            block.entry.toolName,
                          )}
                        </span>
                      </span>
                      <span className="text-[11px] gs-text-muted shrink-0">
                        {expanded ? "收起" : "展开"}
                      </span>
                    </button>
                    {expanded && (
                      <div className="border-t border-[var(--gs-border)] px-3 py-2 font-mono text-[11px] text-[var(--gs-text-secondary)] whitespace-pre-wrap">
                        {block.entry.text ??
                          JSON.stringify(block.entry.payload ?? {}, null, 2)}
                      </div>
                    )}
                  </div>
                );
              }
              return (
                <div
                  key={block.key}
                  className="text-center text-[11px] gs-text-muted py-1"
                >
                  — 回合结束 ({formatTimeShort(block.ts)}) —
                </div>
              );
            })}
          </div>
        )}
        </div>
        </div>

        <ChatScrollToBottomButton
          visible={showScrollToBottom}
          hasNewMessages={hasNewMessages}
          testId="task-chat-scroll-to-bottom"
          ariaLabel="回到底部"
          title="回到底部"
          onClick={() => scrollToBottom("smooth")}
        />
      </div>

      {threadKind === "task_session" ? (
        <UnifiedChatComposer
          variant="drawer"
          testIdPrefix="task-chat"
          shellTestId="task-chat-composer-shell"
          ariaLabel="发送指令给 Agent"
          sendAriaLabel={sendMode === "interrupt" ? "立即中断转向" : "排队发送"}
          value={composerText}
          onChange={setComposerText}
          placeholder="输入指导意见、纠偏命令或追问内容…"
          action={{
            sending,
            disabled: sending,
            isGenerating: Boolean(activeRunId && !isTerminalTask),
            canSendWhileGenerating: true,
            canSubmit: Boolean(composerText.trim()),
            sendShortcut: sendShortcut ?? "enter",
          }}
          onSend={() => void handleSendChat(sendMode)}
          onStop={!isTerminalTask ? () => void handleCancelTask() : undefined}
          slots={{
            aboveShell: feedbackBanner ? (
              <div
                role="status"
                className="mb-2 gs-callout gs-callout-info rounded-lg px-2.5 py-1 text-[11px]"
              >
                {feedbackBanner}
              </div>
            ) : undefined,
            modeOption: {
              kind: "toggle",
              label: "立即中断转向",
              description: "打断当前执行轮次并立即按新指令转向",
              icon: "zap",
              active: sendMode === "interrupt",
              activeChipLabel: "中断转向",
              resetLabel: "切回排队发送",
              tone: "brand",
              disabled: sending,
              chipTestId: "task-chat-mode-chip",
              onChange: (next) => setSendMode(next ? "interrupt" : "queue"),
            },
          }}
        />
      ) : (
        <div className="shrink-0 bg-[var(--page-canvas,var(--gs-bg))] px-2.5 pb-2.5 pt-1.5 space-y-2">
          {feedbackBanner && (
            <div
              role="status"
              className="gs-callout gs-callout-info rounded-lg px-2.5 py-1 text-[11px]"
            >
              {feedbackBanner}
            </div>
          )}
          <p className="text-[11px] gs-text-muted">
            跨成员协商线程展示结构化提问与交接记录；如有待回复提问，请直接在消息卡片内填写并提交回复。
          </p>
        </div>
      )}
    </div>
  );
}
