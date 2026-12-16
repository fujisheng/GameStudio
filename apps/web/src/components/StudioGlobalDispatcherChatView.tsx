import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { StudioIcon } from "./icons";
import { StatusSignalIndicator } from "./ui/StatusSignalIndicator";
import { StudioHelpTip } from "./ui/StudioHelpTip";
import { ChatOutlineNav } from "./ChatOutlineNav";
import { useScrollFeather } from "../lib/use-scroll-feather";
import { UI_HELP_COPY } from "../lib/ui-help-copy";
import {
  DecisionCardReplyControls,
  type DecisionCardOption,
  type DecisionReplySubmission,
} from "./DecisionCardReplyControls";
import type { MediaLightboxItem } from "../lib/media-viewer";
import { InlineMediaThumbnail, MediaLightbox } from "./media";
import { MarkdownContent } from "./MarkdownContent";
import {
  MergeConflictCardBody,
  isMergeConflictPayload,
} from "./MergeConflictCardBody";
import {
  api,
  type DispatchAttachment,
  type DispatchMessagePagination,
  type DispatchOutlineItem,
  type StudioGlobalDispatchMessage,
  type StudioGlobalThread,
} from "../lib/api";
import { formatTimeShort } from "../lib/format";
import { getWorkerStatusLabel, getWorkerStatusTone } from "../lib/inspector-ordering";
import {
  MessageReceiptBadge,
  TurnExecutionStatusCard,
} from "./TurnExecutionStatusCard";
import {
  DEFAULT_PLANNING_TIMEOUT_MS,
  DEFAULT_SEND_REQUEST_TIMEOUT_MS,
  deriveTurnExecutionStatus,
  hasMatchingPersistedUserMessage,
  isTimeoutErrorMessage,
  type PendingTurnRecord,
} from "../lib/dispatch-turn-status";
import { resolveProjectDispatchSignal, resolveWorkerJobSignal } from "../lib/status-signals";
import { resolveMediaUrl, triggerHapticFeedback } from "../lib/runtime";
import { useStudio } from "../lib/store";
import { getStatusBadgeClass } from "../lib/theme-tokens";
import "../styles/message-feedback.css";

export interface StudioGlobalDispatcherChatViewProps {
  sendRequestTimeoutMs?: number;
  planningTimeoutMs?: number;
}

interface CapsuleJobPayload {
  id: string;
  projectId: string;
  projectName?: string;
  taskTitle: string;
  roleLabel?: string;
  status: string;
  agentId?: string;
  modelId?: string | null;
  hasReport?: boolean;
}

function readAttachments(payload: Record<string, unknown>): DispatchAttachment[] {
  const raw = payload?.attachments;
  return Array.isArray(raw) ? (raw as DispatchAttachment[]) : [];
}

function readCapsuleJobs(payload: Record<string, unknown>): CapsuleJobPayload[] {
  const raw = payload?.jobs;
  return Array.isArray(raw) ? (raw as CapsuleJobPayload[]) : [];
}

function readDecisionOptions(payload: Record<string, unknown>): DecisionCardOption[] {
  const raw = payload?.options;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item, idx) => ({
      id: typeof item.id === "string" ? item.id : `opt_${idx + 1}`,
      label: typeof item.label === "string" ? item.label : String(item.id ?? ""),
      ...(typeof item.description === "string"
        ? { description: item.description }
        : {}),
    }))
    .filter((o) => o.label.trim().length > 0);
}

export function StudioGlobalDispatcherChatView({
  sendRequestTimeoutMs = DEFAULT_SEND_REQUEST_TIMEOUT_MS,
  planningTimeoutMs = DEFAULT_PLANNING_TIMEOUT_MS,
}: StudioGlobalDispatcherChatViewProps = {}) {
  const {
    projects,
    globalDispatchVersion,
    bumpGlobalDispatchVersion,
    pendingGlobalMentionProjectIds,
    setPendingGlobalMentionProjectIds,
    executionDrawerOpen,
    openExecutionDrawer,
    openWorkerLiveSession,
    openProjectChat,
    openCreateProjectModal,
    can,
    sendShortcut,
    markDecisionResolved,
  } = useStudio();

  const [thread, setThread] = useState<StudioGlobalThread | null>(null);
  const [messages, setMessages] = useState<StudioGlobalDispatchMessage[]>([]);
  const [pagination, setPagination] = useState<DispatchMessagePagination | null>(
    null,
  );
  const [outlineItems, setOutlineItems] = useState<DispatchOutlineItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [text, setText] = useState("");
  const [selectedTargetIds, setSelectedTargetIds] = useState<string[]>([]);
  const [mentionPopoverOpen, setMentionPopoverOpen] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<
    DispatchAttachment[]
  >([]);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [pendingTurn, setPendingTurn] = useState<PendingTurnRecord | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [justSentPulse, setJustSentPulse] = useState(false);

  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});
  const [decisionSubmittingId, setDecisionSubmittingId] = useState<string | null>(
    null,
  );
  const [decisionErrors, setDecisionErrors] = useState<Record<string, string>>(
    {},
  );

  const [outlineExpanded, setOutlineExpanded] = useState(false);
  const [activeOutlineId, setActiveOutlineId] = useState<string | null>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [lightboxState, setLightboxState] = useState<{
    items: MediaLightboxItem[];
    index: number;
  } | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const { scrollRef: featherScrollRef } = useScrollFeather(scrollRef, [
    messages.length,
    loading,
  ]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const messageElRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const sendControllerRef = useRef<AbortController | null>(null);
  const sendPulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isNearBottomRef = useRef(true);
  const hasInitialScrolledRef = useRef(false);

  const projectNameById = useMemo(
    () => new Map(projects.map((p) => [p.id, p.name])),
    [projects],
  );

  useEffect(() => {
    return () => {
      sendControllerRef.current?.abort();
      if (sendPulseTimerRef.current) {
        clearTimeout(sendPulseTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (pendingGlobalMentionProjectIds.length > 0) {
      setSelectedTargetIds((prev) =>
        Array.from(new Set([...prev, ...pendingGlobalMentionProjectIds])),
      );
      setPendingGlobalMentionProjectIds([]);
      inputRef.current?.focus();
    }
  }, [pendingGlobalMentionProjectIds, setPendingGlobalMentionProjectIds]);

  const loadState = useCallback(async () => {
    try {
      const res = await api.getGlobalDispatch({ messageLimit: 40 });
      setThread(res.thread);
      setMessages(Array.isArray(res.messages) ? res.messages : []);
      setPagination(res.messagePagination ?? null);
      setOutlineItems(
        Array.isArray(res.userMessageOutline) ? res.userMessageOutline : [],
      );
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "加载通用调度对话失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadState();
  }, [loadState, globalDispatchVersion]);

  const handleLoadOlder = async () => {
    if (!pagination?.oldestCursor || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await api.listGlobalDispatchMessages({
        limit: 40,
        beforeCursor: pagination.oldestCursor,
      });
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const older = page.messages.filter((m) => !seen.has(m.id));
        return [...older, ...prev];
      });
      setPagination(page.pagination);
    } finally {
      setLoadingOlder(false);
    }
  };

  const toggleTargetProject = (projectId: string) => {
    setSelectedTargetIds((prev) =>
      prev.includes(projectId)
        ? prev.filter((id) => id !== projectId)
        : [...prev, projectId],
    );
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingImage(true);
    setSendError(null);
    try {
      const uploaded: DispatchAttachment[] = [];
      for (const file of Array.from(files).slice(0, 4)) {
        const att = await api.uploadGlobalDispatchAttachment(file);
        uploaded.push(att);
      }
      setPendingAttachments((prev) => [...prev, ...uploaded].slice(0, 4));
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "图片上传失败");
    } finally {
      setUploadingImage(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const handleSend = async (
    overrideText?: string,
    overrideTargetIds?: string[],
    overrideAttachments?: DispatchAttachment[],
  ) => {
    const rawText = overrideText ?? text;
    const trimmed = rawText.trim();
    const isFromComposer =
      overrideText === undefined &&
      overrideTargetIds === undefined &&
      overrideAttachments === undefined;
    const targetsToSend = overrideTargetIds ?? selectedTargetIds;
    const attachmentsToSend = overrideAttachments ?? pendingAttachments;

    if ((!trimmed && attachmentsToSend.length === 0) || sending) {
      return;
    }

    const clientId = `gturn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const sentAt = Date.now();
    const baselineLatestMessageId =
      messages.length > 0 ? messages[messages.length - 1]!.id : null;

    if (isFromComposer) {
      setText("");
      setPendingAttachments([]);
      setMentionPopoverOpen(false);
    }

    setSending(true);
    setSendError(null);
    setNowMs(sentAt);
    isNearBottomRef.current = true;
    setJustSentPulse(true);
    if (sendPulseTimerRef.current) {
      clearTimeout(sendPulseTimerRef.current);
    }
    sendPulseTimerRef.current = setTimeout(() => {
      setJustSentPulse(false);
      sendPulseTimerRef.current = null;
    }, 320);

    setPendingTurn({
      clientId,
      projectId: "__studio_global__",
      text: trimmed,
      targetProjectIds:
        targetsToSend.length > 0 ? [...targetsToSend] : undefined,
      attachments:
        attachmentsToSend.length > 0 ? [...attachmentsToSend] : undefined,
      sentAt,
      deliveryState: "sending",
      confirmedMessageId: null,
      baselineLatestMessageId,
      errorMessage: null,
      completedAt: null,
    });
    void triggerHapticFeedback("light");
    queueMicrotask(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }
    });

    sendControllerRef.current?.abort();
    const controller = new AbortController();
    sendControllerRef.current = controller;
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, sendRequestTimeoutMs);

    try {
      const res = await api.sendGlobalDispatchMessage({
        text: trimmed,
        targetProjectIds: targetsToSend,
        attachmentIds: attachmentsToSend.map((a) => a.id),
        signal: controller.signal,
      });
      setPendingTurn((cur) => {
        if (!cur || cur.clientId !== clientId) return cur;
        return {
          ...cur,
          deliveryState: "accepted",
          confirmedMessageId: res.userMessage.id,
        };
      });
      setMessages((prev) =>
        prev.some((m) => m.id === res.userMessage.id)
          ? prev
          : [...prev, res.userMessage],
      );
      setThread(res.thread);
      bumpGlobalDispatchVersion();
      queueMicrotask(() => {
        if (scrollRef.current && isNearBottomRef.current) {
          scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
        }
      });
    } catch (err) {
      const rawMsg =
        err instanceof Error ? err.message : "发送跨项目指令失败";
      const isAbortOrTimeout =
        timedOut ||
        controller.signal.aborted ||
        (err instanceof Error && err.name === "AbortError") ||
        isTimeoutErrorMessage(rawMsg);
      const errorMessage = isAbortOrTimeout
        ? "发送请求超时，未在预期时间内收到通用总控签收"
        : rawMsg;
      const failedAt = Date.now();
      setPendingTurn((cur) => {
        if (!cur || cur.clientId !== clientId) return cur;
        return {
          ...cur,
          deliveryState: isAbortOrTimeout ? "timeout" : "failed",
          errorMessage,
          completedAt: failedAt,
        };
      });
      void triggerHapticFeedback("warning");
    } finally {
      clearTimeout(timeoutId);
      if (sendControllerRef.current === controller) {
        sendControllerRef.current = null;
      }
      setSending(false);
    }
  };

  const handleRetryTurn = async () => {
    if (!derivedStatus?.canRetry) return;
    const retryText = derivedStatus.retryText ?? pendingTurn?.text ?? "";
    if (!retryText && !(pendingTurn?.attachments?.length ?? 0)) return;
    await handleSend(
      retryText,
      pendingTurn?.targetProjectIds ?? selectedTargetIds,
      pendingTurn?.attachments,
    );
  };

  const handleRestoreFailedDraft = () => {
    if (!pendingTurn) return;
    setText(pendingTurn.text);
    if (pendingTurn.targetProjectIds?.length) {
      setSelectedTargetIds(pendingTurn.targetProjectIds);
    }
    if (pendingTurn.attachments?.length) {
      setPendingAttachments(pendingTurn.attachments);
    }
    setPendingTurn(null);
    inputRef.current?.focus();
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) {
      return;
    }
    if (e.key === "Enter") {
      if (sendShortcut === "mod_enter") {
        if (e.metaKey || e.ctrlKey) {
          e.preventDefault();
          void handleSend();
        }
      } else if (!e.shiftKey) {
        e.preventDefault();
        void handleSend();
      }
    }
  };

  const handleResolveDecision = async (
    messageId: string,
    submission: DecisionReplySubmission,
  ) => {
    setDecisionSubmittingId(messageId);
    setDecisionErrors((prev) => {
      if (!(messageId in prev)) return prev;
      const next = { ...prev };
      delete next[messageId];
      return next;
    });
    try {
      const res = await api.resolveGlobalDispatchDecision(messageId, submission);
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? res.message : m)),
      );
      setThread(res.thread);
      setDecisionNotes((prev) => {
        if (!(messageId in prev)) return prev;
        const next = { ...prev };
        delete next[messageId];
        return next;
      });
      markDecisionResolved("__studio_global__", messageId);
      bumpGlobalDispatchVersion();
    } catch (err) {
      setDecisionErrors((prev) => ({
        ...prev,
        [messageId]: err instanceof Error ? err.message : "提交决策失败",
      }));
    } finally {
      setDecisionSubmittingId(null);
    }
  };

  const handleSelectOutlineItem = (messageId: string) => {
    setActiveOutlineId(messageId);
    setHighlightedMsgId(messageId);
    const el = messageElRefs.current.get(messageId);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => setHighlightedMsgId(null), 1600);
  };

  const loadedMessageIds = useMemo(
    () => new Set(messages.map((m) => m.id)),
    [messages],
  );

  const persistedTrackedUserMsg = useMemo(
    () => hasMatchingPersistedUserMessage(messages, pendingTurn),
    [messages, pendingTurn],
  );

  const activeAgent =
    thread?.effectiveDispatcherAgent || thread?.dispatcherAgent || "opencode2";
  const effectiveDispatcherModelLabel =
    thread?.effectiveDispatcherModelLabel ||
    thread?.effectiveDispatcherModel ||
    thread?.dispatcherModel ||
    "默认模型";

  const shouldShowStatusCard = Boolean(
    pendingTurn ||
      thread?.status === "planning" ||
      thread?.status === "error",
  );

  const derivedStatus = shouldShowStatusCard
    ? deriveTurnExecutionStatus({
        thread,
        messages,
        jobs: [],
        scope: "global",
        pendingTurn,
        nowMs,
        planningTimeoutMs,
        activeAgent,
        effectiveModelLabel: effectiveDispatcherModelLabel,
      })
    : null;

  const isLiveStage =
    derivedStatus?.stage === "received" ||
    derivedStatus?.stage === "planning" ||
    derivedStatus?.stage === "working";

  useEffect(() => {
    if (!isLiveStage) return;
    setNowMs(Date.now());
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [isLiveStage]);

  useEffect(() => {
    if (
      pendingTurn &&
      pendingTurn.completedAt === null &&
      derivedStatus?.stage === "completed"
    ) {
      const finishedAt = Date.now();
      setPendingTurn((cur) =>
        cur && cur.clientId === pendingTurn.clientId && cur.completedAt === null
          ? { ...cur, completedAt: finishedAt }
          : cur,
      );
    }
  }, [pendingTurn, derivedStatus?.stage]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || loading) return;
    if (!hasInitialScrolledRef.current) {
      hasInitialScrolledRef.current = true;
      el.scrollTop = el.scrollHeight;
      return;
    }
    if (isNearBottomRef.current && !loadingOlder) {
      el.scrollTop = el.scrollHeight;
    }
  }, [
    loading,
    loadingOlder,
    messages.length,
    pendingTurn?.clientId,
    derivedStatus?.stage,
  ]);

  return (
    <div
      data-testid="studio-global-dispatcher-chat"
      className="relative flex-1 min-h-0 flex overflow-hidden"
    >
      {/* 主对话滚动流 + 底部吸底输入框 */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
        <div
          ref={featherScrollRef}
          onScroll={() => {
            const el = scrollRef.current;
            if (!el) return;
            isNearBottomRef.current =
              el.scrollHeight - el.scrollTop - el.clientHeight <= 80;
          }}
          className="gs-scroll-feather flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane px-4 sm:px-6 py-4 space-y-4"
        >
          <div className="mx-auto max-w-4xl space-y-4">
            {pagination?.hasMoreOlder && (
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() => void handleLoadOlder()}
                  disabled={loadingOlder}
                  className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11.5px] font-medium transition disabled:opacity-50"
                >
                  <StudioIcon name="history" size="xs" />
                  <span>
                    {loadingOlder ? "加载更早消息中…" : "加载更早调度记录"}
                  </span>
                </button>
              </div>
            )}

            {loadError && (
              <div className="gs-callout gs-callout-danger rounded-xl px-4 py-2.5 text-xs flex items-center justify-between gap-2">
                <span>{loadError}</span>
                <button
                  type="button"
                  onClick={() => void loadState()}
                  className="underline font-medium shrink-0"
                >
                  重试
                </button>
              </div>
            )}

            {loading && messages.length === 0 ? (
              <div className="gs-card rounded-2xl border p-8 text-center text-xs gs-text-muted">
                正在连接工作室通用调度会话…
              </div>
            ) : messages.length === 0 && !pendingTurn ? (
              <div className="gs-card rounded-2xl border p-4 sm:p-8 space-y-3 sm:space-y-4">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[var(--gs-text-strong)]">
                    <StudioIcon name="sparkles" size="sm" tone="secondary" />
                    <span>工作室通用调度台</span>
                    <StudioHelpTip
                      title={UI_HELP_COPY.acp.title}
                      content={UI_HELP_COPY.acp.body}
                    />
                  </div>
                  <p className="sm:hidden text-xs gs-text-muted">
                    直接发指令，或点下方项目快速 @
                  </p>
                  <p className="hidden sm:block text-xs leading-relaxed gs-text-muted">
                    用自然语言跨项目派单，可用{" "}
                    <code className="font-mono text-[var(--gs-text-strong)]">@</code>{" "}
                    指定目标项目，或由总控自动路由。
                  </p>
                </div>
                {projects.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {projects.slice(0, 4).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setSelectedTargetIds((prev) =>
                            prev.includes(p.id) ? prev : [...prev, p.id],
                          );
                          inputRef.current?.focus();
                        }}
                        className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs transition"
                      >
                        <span>@ {p.name}</span>
                        <span className="text-[10.5px] gs-text-muted uppercase">
                          {p.engineType}
                        </span>
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setText("/status")}
                      className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs transition"
                    >
                      <span>/status 全工作室巡检</span>
                    </button>
                  </div>
                ) : (
                  can?.("project_manage") !== false && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        data-testid="global-chat-empty-new-project"
                        onClick={() => openCreateProjectModal?.("idea")}
                        className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold"
                      >
                        <StudioIcon name="plus" size="xs" />
                        <span>新建项目</span>
                      </button>
                      <button
                        type="button"
                        data-testid="global-chat-empty-import-project"
                        onClick={() => openCreateProjectModal?.("import")}
                        className="gs-btn-ghost inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium"
                      >
                        <StudioIcon name="folder-open" size="xs" />
                        <span>添加已有项目</span>
                      </button>
                    </div>
                  )
                )}
              </div>
            ) : (
              messages.map((msg) => {
                const attachments = readAttachments(msg.payload);
                const jobs = readCapsuleJobs(msg.payload);
                const isHighlighted = highlightedMsgId === msg.id;

                if (msg.role === "user") {
                  const isTrackedUserMsg =
                    persistedTrackedUserMsg?.id === msg.id;
                  return (
                    <div
                      key={msg.id}
                      ref={(el) => {
                        if (el) messageElRefs.current.set(msg.id, el);
                        else messageElRefs.current.delete(msg.id);
                      }}
                      data-testid={`global-msg-${msg.id}`}
                      className={`flex flex-col items-end gap-1 transition ${
                        isHighlighted ? "ring-2 ring-[var(--gs-accent)] rounded-2xl" : ""
                      }`}
                    >
                      <div className="max-w-[86%] sm:max-w-[78%] rounded-2xl border border-[var(--gs-border)] gs-surface-subtle px-4 py-3 space-y-2">
                        {msg.targetProjectIds.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {msg.targetProjectIds.map((pid) => (
                              <span
                                key={pid}
                                title={`@${projectNameById.get(pid) ?? pid}`}
                                className="gs-badge gs-badge-neutral gs-badge-clamp max-w-[180px] px-2 py-0.5 text-[10.5px] font-medium"
                              >
                                @{projectNameById.get(pid) ?? pid}
                              </span>
                            ))}
                          </div>
                        )}
                        {msg.contentMd && (
                          <div className="gs-chat-prose min-w-0 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-[var(--gs-text)]">
                            {msg.contentMd}
                          </div>
                        )}
                        {attachments.length > 0 && (() => {
                          const galleryItems: MediaLightboxItem[] = attachments.map(
                            (att) => ({
                              id: `global-att:${att.id}`,
                              src: resolveMediaUrl(att.url),
                              alt: att.name,
                              title: att.name,
                              sourcePath: att.name,
                              sourceLabel: "跨项目调度附件",
                              mimeType: att.mimeType,
                              sizeBytes: att.sizeBytes,
                            }),
                          );
                          return (
                            <div className="flex flex-wrap gap-2 pt-1">
                              {galleryItems.map((item, idx) => (
                                <InlineMediaThumbnail
                                  key={item.id}
                                  item={item}
                                  variant="compact"
                                  className="max-w-[200px]"
                                  onOpen={() =>
                                    setLightboxState({
                                      items: galleryItems,
                                      index: idx,
                                    })
                                  }
                                />
                              ))}
                            </div>
                          );
                        })()}
                        <div className="text-[10.5px] gs-text-muted text-right tabular-nums">
                          {formatTimeShort(msg.createdAt)}
                        </div>
                      </div>
                      {isTrackedUserMsg && pendingTurn && (
                        <MessageReceiptBadge state={pendingTurn.deliveryState} />
                      )}
                    </div>
                  );
                }

                if (msg.kind === "progress_capsule" || msg.kind === "outcome_card") {
                  const isOutcome = msg.kind === "outcome_card";
                  return (
                    <div
                      key={msg.id}
                      data-testid={`global-msg-${msg.id}`}
                      className="gs-card rounded-2xl border p-4 pl-5 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <StudioIcon
                            name={isOutcome ? "check-circle" : "layers"}
                            size="sm"
                            tone={isOutcome ? "secondary" : "muted"}
                          />
                          <span className="text-xs font-semibold text-[var(--gs-text-strong)] truncate">
                            {isOutcome ? "跨项目成果汇总" : "跨项目调度进度"}
                          </span>
                        </div>
                        <span className="text-[11px] gs-text-muted tabular-nums shrink-0">
                          {formatTimeShort(msg.createdAt)}
                        </span>
                      </div>

                      {msg.contentMd && (
                        <div className="text-[var(--gs-text-secondary)]">
                          <MarkdownContent
                            content={msg.contentMd}
                            className="gs-chat-prose-compact"
                            context={{ surface: "chat", projectId: null }}
                          />
                        </div>
                      )}

                      {jobs.length > 0 && (
                        <div className="space-y-1.5">
                          {jobs.map((job) => {
                            const tone = getWorkerStatusTone(job.status);
                            const label = getWorkerStatusLabel(job.status);
                            const jobSignal = resolveWorkerJobSignal(job.status);
                            const projLabel =
                              job.projectName ||
                              projectNameById.get(job.projectId) ||
                              job.projectId;
                            return (
                              <div
                                key={`${job.projectId}:${job.id}`}
                                className="gs-list-item flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-[var(--gs-border)] px-3 py-2"
                              >
                                <button
                                  type="button"
                                  data-testid={`global-capsule-job-${job.id}`}
                                  title="点击查看任务状态与报告"
                                  onClick={() =>
                                    openExecutionDrawer(
                                      "report",
                                      job.id,
                                      msg.id,
                                      job.projectId,
                                      "project",
                                    )
                                  }
                                  className="min-w-0 flex-1 flex items-center gap-2 text-left"
                                >
                                  <StatusSignalIndicator
                                    signal={jobSignal}
                                    size="sm"
                                    showQuietIcon
                                  />
                                  <span
                                    title={projLabel}
                                    className="gs-badge gs-badge-neutral gs-badge-clamp max-w-[160px] px-2 py-0.5 text-[10.5px] font-medium shrink-0"
                                  >
                                    {projLabel}
                                  </span>
                                  <span className="text-xs font-medium text-[var(--gs-text)] truncate">
                                    {job.taskTitle}
                                  </span>
                                  {job.roleLabel && (
                                    <span className="text-[11px] gs-text-muted shrink-0">
                                      {job.roleLabel}
                                    </span>
                                  )}
                                </button>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span
                                    className={`${getStatusBadgeClass(tone)} px-2 py-0.5 text-[10.5px]`}
                                  >
                                    {label}
                                  </span>
                                  <button
                                    type="button"
                                    data-testid={`global-capsule-job-chat-${job.id}`}
                                    aria-label={`查看 ${job.taskTitle} 对话详情`}
                                    title="查看对话详情（进入子 Worker 实时会话）"
                                    onClick={() =>
                                      openWorkerLiveSession(job.id, {
                                        projectId: job.projectId,
                                        returnView: "chat",
                                      })
                                    }
                                    className="gs-btn-ghost inline-flex h-6 w-6 items-center justify-center rounded-md border gs-text-muted transition hover:text-[var(--gs-text)]"
                                  >
                                    <StudioIcon name="message" size="xs" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openProjectChat(job.projectId)}
                                    title={`进入 ${projLabel}`}
                                    className="gs-btn-ghost inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] transition"
                                  >
                                    <span>进项目</span>
                                    <StudioIcon name="arrow-up-right" size="xs" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                }

                if (msg.kind === "decision_card") {
                  const options = readDecisionOptions(msg.payload);
                  const title =
                    typeof msg.payload?.title === "string"
                      ? msg.payload.title
                      : "通用调度需要你的确认";
                  const question =
                    typeof msg.payload?.question === "string"
                      ? msg.payload.question
                      : msg.contentMd;
                  const linkedProjectName = msg.linkedProjectId
                    ? projectNameById.get(msg.linkedProjectId) ??
                      msg.linkedProjectId
                    : null;

                  return (
                    <div
                      key={msg.id}
                      data-testid={`global-decision-card-${msg.id}`}
                      className={`gs-editorial-card rounded-2xl p-4 pl-5 space-y-3 ${
                        msg.status === "pending_decision"
                          ? "gs-editorial-card-warning"
                          : ""
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <StudioIcon
                            name={
                              msg.status === "pending_decision"
                                ? "zap"
                                : "check-circle"
                            }
                            size="sm"
                            tone={
                              msg.status === "pending_decision"
                                ? "warning"
                                : "success"
                            }
                          />
                          {linkedProjectName && (
                            <span
                              title={linkedProjectName}
                              className="gs-badge gs-badge-neutral gs-badge-clamp max-w-[160px] px-2 py-0.5 text-[10.5px] font-semibold"
                            >
                              {linkedProjectName}
                            </span>
                          )}
                          <span className="text-[13px] font-semibold text-[var(--gs-text)] truncate">
                            {title}
                          </span>
                        </div>
                        <span className="text-[11px] gs-text-muted tabular-nums">
                          {formatTimeShort(msg.createdAt)}
                        </span>
                      </div>

                      {isMergeConflictPayload(msg.payload) ? (
                        <MergeConflictCardBody
                          cardId={msg.id}
                          title={title}
                          question={question}
                          payload={msg.payload}
                          projectId={msg.linkedProjectId ?? null}
                        />
                      ) : (
                        <p className="gs-chat-prose text-[var(--gs-text)]">
                          {question}
                        </p>
                      )}

                      {msg.status === "pending_decision" ? (
                        <DecisionCardReplyControls
                          cardId={msg.id}
                          options={options}
                          value={decisionNotes[msg.id] ?? ""}
                          onChange={(val) =>
                            setDecisionNotes((prev) => ({
                              ...prev,
                              [msg.id]: val,
                            }))
                          }
                          onSubmit={(sub) => handleResolveDecision(msg.id, sub)}
                          submitting={decisionSubmittingId === msg.id}
                          error={decisionErrors[msg.id] ?? null}
                        />
                      ) : (
                        <div className="flex items-center gap-2 min-w-0 text-xs text-[var(--gs-text-secondary)]">
                          <span className="gs-badge gs-badge-neutral gs-badge-wrap px-2 py-0.5 text-[11px]">
                            已确认：{msg.decisionChoice || "已处理"}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                }

                const isBlockedOrError =
                  msg.kind === "error" || Boolean(msg.payload?.boundaryBlocked);
                const rawCreated = msg.payload?.createdProject;
                const createdProject =
                  rawCreated &&
                  typeof rawCreated === "object" &&
                  typeof (rawCreated as { id?: unknown }).id === "string" &&
                  typeof (rawCreated as { name?: unknown }).name === "string"
                    ? (rawCreated as {
                        id: string;
                        name: string;
                        engineType?: string;
                      })
                    : null;

                return (
                  <div
                    key={msg.id}
                    data-testid={`global-msg-${msg.id}`}
                    className={`rounded-2xl border p-4 space-y-1.5 ${
                      isBlockedOrError
                        ? "gs-callout gs-callout-warning"
                        : "gs-card"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] gs-text-muted">
                      <div className="flex items-center gap-1.5">
                        <StudioIcon
                          name={msg.role === "system" ? "alert-circle" : "bot"}
                          size="xs"
                          tone={isBlockedOrError ? "warning" : "muted"}
                        />
                        <span className="font-medium text-[var(--gs-text-secondary)]">
                          {msg.role === "system" ? "系统守卫" : "工作室通用总控"}
                        </span>
                        {msg.role === "system" && (
                          <StudioHelpTip
                            title={UI_HELP_COPY.systemBoundaryGuard.title}
                            content={UI_HELP_COPY.systemBoundaryGuard.body}
                          />
                        )}
                      </div>
                      <span className="tabular-nums">
                        {formatTimeShort(msg.createdAt)}
                      </span>
                    </div>
                    <div className="text-[var(--gs-text)]">
                      <MarkdownContent
                        content={msg.contentMd}
                        context={{ surface: "chat", projectId: null }}
                      />
                    </div>
                    {createdProject && (
                      <div
                        data-testid={`global-created-project-${createdProject.id}`}
                        className="flex flex-wrap items-center gap-2 pt-1.5"
                      >
                        <span className="gs-badge gs-badge-neutral px-2 py-0.5 text-[10.5px] font-medium">
                          {createdProject.name}
                          {createdProject.engineType
                            ? ` · ${createdProject.engineType}`
                            : ""}
                        </span>
                        <button
                          type="button"
                          onClick={() => openProjectChat(createdProject.id)}
                          className="gs-btn-ghost inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] transition"
                        >
                          <span>进入项目</span>
                          <StudioIcon name="arrow-up-right" size="xs" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedTargetIds((prev) =>
                              prev.includes(createdProject.id)
                                ? prev
                                : [...prev, createdProject.id],
                            );
                            inputRef.current?.focus();
                          }}
                          className="gs-btn-ghost inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] transition"
                        >
                          <span className="font-mono font-semibold">@</span>
                          <span>立即派单</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
            {pendingTurn && !persistedTrackedUserMsg && (
              <div className="gs-msg-enter flex flex-col items-end gap-1">
                <div
                  data-testid="optimistic-user-message"
                  className="max-w-[86%] sm:max-w-[78%] rounded-2xl border border-[var(--gs-border)] gs-surface-subtle px-4 py-3 space-y-2"
                >
                  {(pendingTurn.targetProjectIds?.length ?? 0) > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {pendingTurn.targetProjectIds!.map((pid) => (
                        <span
                          key={pid}
                          title={`@${projectNameById.get(pid) ?? pid}`}
                          className="gs-badge gs-badge-neutral gs-badge-clamp max-w-[180px] px-2 py-0.5 text-[10.5px] font-medium"
                        >
                          @{projectNameById.get(pid) ?? pid}
                        </span>
                      ))}
                    </div>
                  )}
                  {pendingTurn.text && (
                    <div className="min-w-0 text-[13.5px] leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-[var(--gs-text)]">
                      {pendingTurn.text}
                    </div>
                  )}
                  {(pendingTurn.attachments?.length ?? 0) > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {pendingTurn.attachments!.map((att) => (
                        <img
                          key={att.id}
                          src={resolveMediaUrl(att.url)}
                          alt={att.name}
                          className="max-h-36 rounded-xl border border-[var(--gs-border)] object-cover"
                        />
                      ))}
                    </div>
                  )}
                </div>
                <MessageReceiptBadge state={pendingTurn.deliveryState} />
              </div>
            )}
            {shouldShowStatusCard && derivedStatus && (
              <TurnExecutionStatusCard
                status={derivedStatus}
                activeAgent={activeAgent}
                effectiveModelLabel={effectiveDispatcherModelLabel}
                pendingSwitch={thread?.pendingCoordinatorSwitch ?? null}
                retrying={sending}
                onRetry={() => void handleRetryTurn()}
                onRestoreDraft={handleRestoreFailedDraft}
              />
            )}
          </div>
        </div>

        {/* 底部悬浮一体化输入条 */}
        <div className="shrink-0 bg-[var(--gs-bg)] px-3 sm:px-6 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:pb-5 pt-1.5 sm:pt-2">
          <div className="mx-auto max-w-4xl relative">
            {mentionPopoverOpen && (
              <div
                data-testid="global-project-mention-popover"
                role="dialog"
                aria-label="选择要调度的目标项目"
                className="gs-surface-elevated gs-floating absolute bottom-full left-0 mb-2 w-80 max-w-full rounded-2xl border border-[var(--gs-border-strong)] p-2 z-30 space-y-1"
              >
                <div className="flex items-center justify-between px-2 py-1 text-[11px] font-medium gs-text-muted">
                  <span>选择目标项目（可多选）</span>
                  {selectedTargetIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedTargetIds([])}
                      className="text-[11px] hover:underline"
                    >
                      清空
                    </button>
                  )}
                </div>
                <div className="max-h-56 overflow-y-auto space-y-1">
                  {projects.length === 0 ? (
                    <div className="px-2 py-3 text-xs gs-text-muted text-center">
                      暂无项目
                    </div>
                  ) : (
                    projects.map((p) => {
                      const active = selectedTargetIds.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          data-testid={`global-mention-option-${p.id}`}
                          onClick={() => toggleTargetProject(p.id)}
                          className={`w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                            active
                              ? "bg-[var(--gs-accent-soft)] text-[var(--gs-text)]"
                              : "hover:bg-[var(--gs-surface-hover)] text-[var(--gs-text-secondary)]"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] ${
                                active
                                  ? "border-[var(--gs-accent)] bg-[var(--gs-accent)] text-[var(--gs-accent-fg)]"
                                  : "border-[var(--gs-border-strong)]"
                              }`}
                            >
                              {active && <StudioIcon name="check" size="xs" />}
                            </span>
                            <span className="font-medium truncate">
                              {p.name}
                            </span>
                          </div>
                          <span className="text-[10.5px] gs-text-muted uppercase shrink-0">
                            {p.engineType}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            <div
              data-testid="global-composer-shell"
              className="gs-composer gs-mobile-composer-shell rounded-[20px] border px-3.5 sm:px-4 pt-2.5 sm:pt-3 pb-2.5 space-y-2 transition"
            >
              {selectedTargetIds.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 px-1">
                  {selectedTargetIds.map((pid) => (
                    <span
                      key={pid}
                      title={`@${projectNameById.get(pid) ?? pid}`}
                      className="gs-badge gs-badge-neutral gs-badge-clamp max-w-[180px] inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium"
                    >
                      <span className="min-w-0 truncate">@{projectNameById.get(pid) ?? pid}</span>
                      <button
                        type="button"
                        aria-label={`移除 ${projectNameById.get(pid) ?? pid}`}
                        onClick={() => toggleTargetProject(pid)}
                        className="opacity-70 hover:opacity-100"
                      >
                        <StudioIcon name="close" size="xs" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              {pendingAttachments.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 px-1">
                  {pendingAttachments.map((att) => (
                    <div
                      key={att.id}
                      className="relative rounded-xl border border-[var(--gs-border)] overflow-hidden"
                    >
                      <img
                        src={resolveMediaUrl(att.url)}
                        alt={att.name}
                        className="h-14 w-14 object-cover"
                      />
                      <button
                        type="button"
                        aria-label={`移除附件 ${att.name}`}
                        onClick={() =>
                          setPendingAttachments((prev) =>
                            prev.filter((item) => item.id !== att.id),
                          )
                        }
                        className="absolute right-0.5 top-0.5 rounded-full bg-[var(--gs-surface-elevated)] p-0.5 text-[var(--gs-text)] border border-[var(--gs-border)]"
                      >
                        <StudioIcon name="close" size="xs" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {sendError && (
                <div className="px-1 text-[11px] gs-status-text-danger">
                  {sendError}
                </div>
              )}

              <textarea
                ref={inputRef}
                data-testid="global-dispatch-chat-input"
                rows={2}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={handleComposerKeyDown}
                placeholder="输入跨项目指令，或点 @ 指定项目…"
                className="gs-chat-input w-full resize-none bg-transparent px-0.5 py-0.5 text-[var(--gs-text)] placeholder:text-[var(--gs-text-muted)] focus:outline-none"
              />

              <div className="mt-1.5 flex items-center justify-between gap-2 pt-1.5">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="global-chat-mention-trigger"
                    aria-expanded={mentionPopoverOpen}
                    onClick={() => setMentionPopoverOpen((prev) => !prev)}
                    className={`gs-btn-ghost inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition ${
                      mentionPopoverOpen || selectedTargetIds.length > 0
                        ? "border-[var(--gs-border-strong)] text-[var(--gs-text)]"
                        : ""
                    }`}
                  >
                    <span className="font-mono font-semibold">@</span>
                    <span>
                      {selectedTargetIds.length > 0
                        ? `已选 ${selectedTargetIds.length} 个项目`
                        : "项目"}
                    </span>
                  </button>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    multiple
                    onChange={(e) => void handleUploadFiles(e.target.files)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    aria-label="上传图片"
                    disabled={uploadingImage}
                    onClick={() => fileInputRef.current?.click()}
                    className="gs-btn-ghost gs-icon-btn inline-flex h-7 w-7 items-center justify-center rounded-lg border transition disabled:opacity-50"
                  >
                    <StudioIcon
                      name={uploadingImage ? "loader" : "paperclip"}
                      size="xs"
                      spin={uploadingImage}
                    />
                  </button>

                  {!shouldShowStatusCard &&
                    thread?.status &&
                    ["working", "planning", "needs_you", "error"].includes(
                      thread.status,
                    ) && (
                      <span className="hidden sm:inline-flex items-center gap-1.5 px-2 text-[11px] gs-text-muted">
                        <StatusSignalIndicator
                          signal={resolveProjectDispatchSignal({
                            threadStatus: thread.status,
                          })}
                        />
                        <span>{thread.latestDigest || "通用调度运行中"}</span>
                      </span>
                    )}
                </div>

                <button
                  type="button"
                  data-testid="global-dispatch-send-btn"
                  disabled={
                    sending || (!text.trim() && pendingAttachments.length === 0)
                  }
                  onClick={() => void handleSend()}
                  className={`gs-btn-primary inline-flex h-8 sm:h-7 shrink-0 items-center gap-1.5 rounded-xl px-3.5 sm:px-3 text-[12.5px] sm:text-xs font-semibold transition disabled:opacity-40 disabled:cursor-not-allowed ${
                    justSentPulse ? "gs-send-feedback-pulse" : ""
                  }`}
                >
                  <StudioIcon
                    name={sending ? "loader" : "send"}
                    size="sm"
                    weight={sending ? "regular" : "fill"}
                    spin={sending}
                  />
                  <span>发送</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 右缘极简目录条（仅桌面端展示，默认收起，与右侧详情抽屉互斥） */}
      {!executionDrawerOpen && outlineItems.length > 0 && (
        <div className="hidden lg:flex shrink-0 min-h-0">
          <ChatOutlineNav
            items={outlineItems}
            loadedMessageIds={loadedMessageIds}
            activeMessageId={activeOutlineId}
            highlightedMessageId={highlightedMsgId}
            jumpingMessageId={null}
            variant={outlineExpanded ? "desktop" : "desktop-rail"}
            onSelectItem={handleSelectOutlineItem}
            onCollapse={() => setOutlineExpanded(false)}
            onExpand={() => setOutlineExpanded(true)}
          />
        </div>
      )}
      {lightboxState && (
        <MediaLightbox
          open
          items={lightboxState.items}
          index={lightboxState.index}
          onIndexChange={(next) =>
            setLightboxState((prev) => (prev ? { ...prev, index: next } : null))
          }
          onClose={() => setLightboxState(null)}
        />
      )}
    </div>
  );
}
