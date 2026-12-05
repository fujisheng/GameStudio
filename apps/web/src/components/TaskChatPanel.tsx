import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  OctagonX,
  Send,
  Wrench,
  Zap,
} from "lucide-react";
import type { ConversationKind, Message, TaskStatus } from "@gamestudio/protocol";
import { api } from "../lib/api";
import { TASK_STATUS_LABELS, formatTimeShort } from "../lib/format";
import { useStudio, type TranscriptDeltaEntry } from "../lib/store";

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
    producerMemberId,
    transcriptDeltasByRun,
    taskVersionById,
    settledRunIds,
    clearTranscriptDeltas,
    refreshChats,
    refreshInbox,
  } = useStudio();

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
  const [sending, setSending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [replyingMessageId, setReplyingMessageId] = useState<string | null>(
    null,
  );
  const [replyErrors, setReplyErrors] = useState<Record<string, string>>({});
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);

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
    setLoading(true);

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
        if (threadKind === "task_session") {
          clearSettledLiveDeltas(liveSnapshot, res.items);
        }
      } catch (err) {
        if (reqSeqRef.current !== reqSeq) {
          return;
        }
        setMsgState({ items: [], visibleCount: INITIAL_WINDOW_SIZE });
        setNextCursor(null);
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
    if (msgState.items.length > msgState.visibleCount) {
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
      className={`flex flex-col rounded-2xl border border-slate-800 bg-slate-900/80 ${
        compact ? "h-[520px]" : "h-[calc(100vh-11rem)] min-h-[420px]"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-3.5 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-sm font-semibold text-slate-100">
              {taskTitle ?? `任务 ${taskId}`}
            </h3>
            {taskStatus && (
              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                {TASK_STATUS_LABELS[taskStatus]}
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-400">
            {agentLabel ? `CLI: ${agentLabel}` : "Agent 会话"}
            {activeRunId ? ` · Run ${activeRunId.slice(0, 8)}` : ""}
          </p>
        </div>

        <button
          type="button"
          disabled={cancelling || isTerminalTask}
          onClick={() => void handleCancelTask()}
          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-40"
        >
          <OctagonX className="h-3.5 w-3.5" />
          <span>强制停止/取消任务</span>
        </button>
      </div>

      <div
        role="tablist"
        aria-label="会话线程切换"
        className="flex items-center gap-1.5 border-b border-slate-800 bg-slate-950/50 px-3.5 py-1.5 text-xs"
      >
        <button
          type="button"
          role="tab"
          aria-selected={threadKind === "task_session"}
          onClick={() => setThreadKind("task_session")}
          className={`rounded-lg px-2.5 py-1 font-medium transition ${
            threadKind === "task_session"
              ? "bg-cyan-500/20 text-cyan-200 border border-cyan-500/30"
              : "text-slate-400 hover:text-slate-200"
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
              ? "bg-cyan-500/20 text-cyan-200 border border-cyan-500/30"
              : "text-slate-400 hover:text-slate-200"
          }`}
        >
          跨成员协商 (structured_thread)
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
        {(hiddenEarlierCount > 0 || nextCursor) && (
          <div className="flex justify-center pb-1">
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void handleLoadMore()}
              className="rounded-full border border-slate-700 bg-slate-800/80 px-3 py-1 text-[11px] text-slate-300 hover:bg-slate-700 disabled:opacity-50"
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
          <p className="text-center text-xs text-slate-500 py-6">
            正在加载对话记录...
          </p>
        ) : visibleMessages.length === 0 && groupedLiveBlocks.length === 0 ? (
          <p className="text-center text-xs text-slate-500 py-6">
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
                data-testid={`tool-block-${msg.id}`}
                className="rounded-xl border border-slate-800 bg-slate-950/90 text-xs"
              >
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => toggleToolExpand(msg.id)}
                  className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-slate-300 hover:text-cyan-200"
                >
                  <span className="inline-flex items-center gap-1.5 truncate font-mono text-[11px]">
                    <Wrench className="h-3 w-3 text-cyan-400 shrink-0" />
                    <span className="truncate">
                      {getToolHeaderLabel(eventKind, toolName)}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10px] text-slate-500 shrink-0">
                    <span>{expanded ? "收起" : "展开"}</span>
                    {expanded ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                  </span>
                </button>
                {expanded && (
                  <div className="border-t border-slate-800 px-3 py-2 text-[11px] text-slate-300 space-y-1">
                    <pre className="whitespace-pre-wrap font-mono break-words">
                      {msg.bodyMd}
                    </pre>
                    {Object.keys(msg.payload).length > 0 && (
                      <pre className="whitespace-pre-wrap font-mono text-[10px] text-slate-400 break-all">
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

          return (
            <div
              key={msg.id}
              className={`flex flex-col ${isHuman ? "items-end" : "items-start"}`}
            >
              <div
                className={`max-w-[88%] rounded-2xl px-3.5 py-2 text-xs space-y-1.5 ${
                  isHuman
                    ? "bg-cyan-500/20 border border-cyan-500/30 text-slate-100"
                    : "bg-slate-800/80 border border-slate-700/70 text-slate-200"
                }`}
              >
                <div className="flex items-center justify-between gap-3 text-[10px] text-slate-400">
                  <span>
                    {isHuman ? "制作人" : "Agent"} · {msg.msgType}
                  </span>
                  <span className="tabular-nums">
                    {formatTimeShort(msg.createdAt)}
                  </span>
                </div>
                <div className="whitespace-pre-wrap break-words leading-relaxed">
                  {msg.bodyMd}
                </div>

                {needsInlineReply && (
                  <div className="pt-1.5 border-t border-slate-700/60 space-y-1.5">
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
                        className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-100 disabled:opacity-50"
                      />
                      <button
                        type="button"
                        disabled={isReplying || !(replyDrafts[msg.id] ?? "").trim()}
                        onClick={() => void handleReplyQuestion(msg.id)}
                        className="rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                      >
                        {isReplying ? "回复中..." : "回复"}
                      </button>
                    </div>
                    {replyErr && (
                      <div
                        role="alert"
                        className="rounded border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-300"
                      >
                        {replyErr}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {groupedLiveBlocks.length > 0 && (
          <div
            data-testid="live-transcript-stream"
            className="space-y-2 pt-2 border-t border-slate-800/80"
          >
            {groupedLiveBlocks.map((block) => {
              if (block.kind === "thinking") {
                return (
                  <div
                    key={block.key}
                    className="rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-[11px] italic text-slate-400 whitespace-pre-wrap"
                  >
                    思考摘要：{block.text}
                  </div>
                );
              }
              if (block.kind === "assistant") {
                return (
                  <div
                    key={block.key}
                    className="rounded-2xl border border-cyan-500/30 bg-slate-800/90 px-3.5 py-2 text-xs text-slate-100 whitespace-pre-wrap"
                  >
                    <div className="mb-1 flex items-center gap-1.5 text-[10px] text-cyan-300">
                      <span className="h-1.5 w-1.5 rounded-full bg-cyan-400 animate-pulse" />
                      <span>实时输出</span>
                    </div>
                    {block.text}
                  </div>
                );
              }
              if (block.kind === "tool") {
                const expanded = Boolean(expandedToolIds[block.key]);
                return (
                  <div
                    key={block.key}
                    data-testid={`live-tool-block-${block.entry.seq}`}
                    className="rounded-xl border border-slate-800 bg-slate-950/90 text-xs"
                  >
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() => toggleToolExpand(block.key)}
                      className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-slate-300 hover:text-cyan-200"
                    >
                      <span className="inline-flex items-center gap-1.5 truncate font-mono text-[11px]">
                        <Wrench className="h-3 w-3 text-cyan-400 shrink-0" />
                        <span>
                          {getToolHeaderLabel(
                            block.entry.eventKind,
                            block.entry.toolName,
                          )}
                        </span>
                      </span>
                      <span className="text-[10px] text-slate-500">
                        {expanded ? "收起" : "展开"}
                      </span>
                    </button>
                    {expanded && (
                      <div className="border-t border-slate-800 px-3 py-2 font-mono text-[11px] text-slate-300 whitespace-pre-wrap">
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
                  className="text-center text-[10px] text-slate-500 py-1"
                >
                  — 回合结束 ({formatTimeShort(block.ts)}) —
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="border-t border-slate-800 p-3 space-y-2">
        {feedbackBanner && (
          <div
            role="status"
            className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1 text-[11px] text-cyan-200"
          >
            {feedbackBanner}
          </div>
        )}
        {threadKind === "task_session" ? (
          <>
            <textarea
              rows={2}
              aria-label="发送指令给 Agent"
              value={composerText}
              onChange={(e) => setComposerText(e.target.value)}
              placeholder="输入指导意见、纠偏命令或追问内容..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={sending || !composerText.trim()}
                onClick={() => void handleSendChat("interrupt")}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/25 disabled:opacity-40"
              >
                <Zap className="h-3.5 w-3.5" />
                <span>立即中断转向</span>
              </button>
              <button
                type="button"
                disabled={sending || !composerText.trim()}
                onClick={() => void handleSendChat("queue")}
                className="inline-flex items-center gap-1 rounded-lg bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
                <span>排队发送</span>
              </button>
            </div>
          </>
        ) : (
          <p className="text-[11px] text-slate-400">
            跨成员协商线程展示结构化提问与交接记录；如有待回复提问，请直接在消息卡片内填写并提交回复。
          </p>
        )}
      </div>
    </div>
  );
}
