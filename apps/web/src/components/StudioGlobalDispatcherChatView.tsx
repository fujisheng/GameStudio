import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { isModelSelectedInPool } from "@gamestudio/protocol";
import { StudioIcon } from "./icons";
import "../styles/v3/pages.css";
import "../styles/v3/settings-global-v2.css";
import { ComposerAttachmentBar } from "./chat/ComposerAttachmentBar";
import {
  ChatSenderHeaderLine,
  ChatStreamAvatar,
  resolveCurrentUserChatIdentity,
  resolveOtherHumanOrBotIdentity,
} from "./chat/ChatSenderIdentity";
import { UnifiedChatComposer } from "./chat/UnifiedChatComposer";
import { Button } from "./ui/Button";
import { ChatScrollToBottomButton } from "./ui/ChatScrollToBottomButton";
import { IconActionButton } from "./ui/IconActionButton";
import { StatusDot } from "./ui/StatusDot";
import { StatusSignalIndicator } from "./ui/StatusSignalIndicator";
import { StudioHelpTip } from "./ui/StudioHelpTip";
import { ChatTurnMinimapOutline } from "./chat/ChatTurnMinimapOutline";
import {
  fromDispatchOutline,
  useChatOutlineScrollSpy,
} from "../lib/chat-outline";
import {
  classifyChatMessageSpacing,
  classifyTrailingBlockSpacing,
} from "../lib/chat-spacing";
import {
  CHAT_BOT_BUBBLE_CANVAS_CLASS,
  CHAT_CANVAS_MAX_WIDTH_CLASS,
  CHAT_CANVAS_SCROLL_CLASS,
  CHAT_USER_BUBBLE_CANVAS_CLASS,
} from "../lib/chat-surface";
import { useChatAutoScroll } from "../lib/use-chat-auto-scroll";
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
import { ChatAutolinkText } from "./right-dock/ChatAutolinkText";
import {
  MergeConflictCardBody,
  isMergeConflictPayload,
} from "./MergeConflictCardBody";
import {
  api,
  extractChatQuotesFromPayload,
  hasSendableChatQuoteContent,
  type ChatQuote,
  type DispatchAttachment,
  type DispatchMessagePagination,
  type DispatchOutlineItem,
  type StudioGlobalDispatchMessage,
  type StudioGlobalThread,
  type TicketDependencyBlockedState,
  type TicketDependencyProgress,
  formatFriendlyApiError,
  isUnauthorizedApiError,
  trySilentLocalDesktopReauth,
} from "../lib/api";
import {
  appendPendingChatQuote,
  buildDispatchMessageQuote,
  buildQuotedTargetIndex,
  buildStatusCardQuote,
  buildWorkerChipCardQuote,
  extractChatSelectionQuote,
  getQuotedTargetSummary,
  isEditableEventTarget,
  shouldIgnoreCardSelectClick,
} from "../lib/chat-quotes-ui";
import {
  ChatInlineQuoteComposer,
  ChatQuoteSelectionToolbar,
  ComposerPendingQuotesBar,
  copyTextSafely,
  MessageQuoteList,
  QuoteContextMenu,
  QuoteSourceBadge,
  useChatQuoteHighlights,
  useQuoteContextMenu,
  type QuoteContextMenuItem,
} from "./quotes";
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
import {
  getCachedGlobalDispatch,
  setCachedGlobalDispatch,
} from "../lib/view-cache";
import { readCommDraft, writeCommDraft } from "../lib/api-v3/threads";
import {
  GLOBAL_COMM_SCOPE,
  getScopedGlobalDispatchSnapshot,
  resolveCommScopeId,
  setScopedGlobalDispatchSnapshot,
  type CommScope,
} from "../lib/v3/use-scoped-comm-data";
import { getStatusBadgeClass } from "../lib/theme-tokens";
import { ComposerPendingLinksBar } from "./composer/ComposerPendingLinksBar";
import {
  COMPOSER_MAX_LINK_ATTACHMENTS,
  composeMessageTextWithLinks,
  type PendingLinkAttachment,
} from "../lib/composer-controls";
import "../styles/message-feedback.css";

export interface StudioGlobalDispatcherChatViewProps {
  scope?: CommScope;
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
  ticketStatus?: string | null;
  dependencyProgress?: TicketDependencyProgress | null;
  dependencyBlocked?: TicketDependencyBlockedState | null;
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
  scope = GLOBAL_COMM_SCOPE,
  sendRequestTimeoutMs = DEFAULT_SEND_REQUEST_TIMEOUT_MS,
  planningTimeoutMs = DEFAULT_PLANNING_TIMEOUT_MS,
}: StudioGlobalDispatcherChatViewProps = {}) {
  const scopeId = resolveCommScopeId(scope);
  const {
    projects,
    user,
    currentMemberId,
    members: studioMembers,
    globalDispatchVersion,
    bumpGlobalDispatchVersion,
    pendingGlobalMentionProjectIds,
    setPendingGlobalMentionProjectIds,
    openRightDockPane,
    openExecutionDrawer,
    openWorkerLiveSession,
    openProjectChat,
    openTaskReport,
    openKnowledgeDoc,
    openSettings,
    queuedGlobalChatQuotes,
    consumeQueuedGlobalChatQuotes,
    sendShortcut,
    markDecisionResolved,
    studioSettings,
    setStudioSettingsSnapshot,
  } = useStudio();

  const initialGlobalDispatch =
    getScopedGlobalDispatchSnapshot() ?? getCachedGlobalDispatch();
  const currentUserIdentity = useMemo(
    () =>
      resolveCurrentUserChatIdentity({
        user: user ?? null,
        currentMemberId: currentMemberId ?? null,
        studioMembers: studioMembers ?? [],
      }),
    [currentMemberId, studioMembers, user],
  );
  const globalBotIdentity = useMemo(
    () =>
      resolveOtherHumanOrBotIdentity({
        kind: "bot",
        displayName: "全局调度",
        roleTitle: "跨项目总控",
        defaultAvatarId: "b01",
      }),
    [],
  );
  const [thread, setThread] = useState<StudioGlobalThread | null>(
    () => initialGlobalDispatch?.thread ?? null,
  );
  const [messages, setMessages] = useState<StudioGlobalDispatchMessage[]>(() =>
    Array.isArray(initialGlobalDispatch?.messages)
      ? initialGlobalDispatch.messages
      : [],
  );
  const [pagination, setPagination] = useState<DispatchMessagePagination | null>(
    () => initialGlobalDispatch?.messagePagination ?? null,
  );
  const [outlineItems, setOutlineItems] = useState<DispatchOutlineItem[]>(() =>
    Array.isArray(initialGlobalDispatch?.userMessageOutline)
      ? initialGlobalDispatch.userMessageOutline
      : [],
  );
  const [loading, setLoading] = useState(() => !initialGlobalDispatch);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [text, setText] = useState(() => readCommDraft(scope, "supervisor"));
  const updateText = useCallback(
    (next: string) => {
      setText(next);
      writeCommDraft(scope, "supervisor", next);
    },
    [scope],
  );
  useEffect(() => {
    setText(readCommDraft(scope, "supervisor"));
  }, [scopeId]);
  const [selectedTargetIds, setSelectedTargetIds] = useState<string[]>([]);
  const [pendingAttachments, setPendingAttachments] = useState<
    DispatchAttachment[]
  >([]);
  const [pendingLinks, setPendingLinks] = useState<PendingLinkAttachment[]>([]);
  const [pendingQuotes, setPendingQuotes] = useState<ChatQuote[]>([]);
  const [inlineQuoteTarget, setInlineQuoteTarget] = useState<ChatQuote | null>(
    null,
  );
  const {
    selectedCardId,
    setSelectedCardId,
    clearSelection,
    contextMenu,
    openContextMenu,
    closeContextMenu,
  } = useQuoteContextMenu();
  const [uploadingImage, setUploadingImage] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [pendingTurn, setPendingTurn] = useState<PendingTurnRecord | null>(null);
  const [lastHeartbeatAt, setLastHeartbeatAt] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [justSentPulse, setJustSentPulse] = useState(false);

  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});
  const [decisionSubmittingId, setDecisionSubmittingId] = useState<string | null>(
    null,
  );
  const [decisionErrors, setDecisionErrors] = useState<Record<string, string>>(
    {},
  );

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
  const streamRef = useRef<HTMLDivElement | null>(null);
  const messageElRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const sendControllerRef = useRef<AbortController | null>(null);
  const sendPulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingPrependScrollRef = useRef<{
    prevScrollHeight: number;
    prevScrollTop: number;
  } | null>(null);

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

  const loadStateInFlightRef = useRef<Promise<void> | null>(null);
  const loadStateDirtyRef = useRef(false);
  const loadState = useCallback(async () => {
    if (loadStateInFlightRef.current) {
      loadStateDirtyRef.current = true;
      return loadStateInFlightRef.current;
    }
    const run = (async () => {
      do {
        loadStateDirtyRef.current = false;
        try {
          const res = await api.getGlobalDispatch({ messageLimit: 40 });
          setCachedGlobalDispatch(res);
          setScopedGlobalDispatchSnapshot(res);
          setThread(res.thread);
          setMessages(Array.isArray(res.messages) ? res.messages : []);
          setPagination(res.messagePagination ?? null);
          setOutlineItems(
            Array.isArray(res.userMessageOutline) ? res.userMessageOutline : [],
          );
          if (res.thread?.status === "planning") {
            const hb = Math.max(Date.now(), res.thread.updatedAt ?? 0);
            setLastHeartbeatAt((prev) => (prev === null || hb > prev ? hb : prev));
          }
          setLoadError(null);
        } catch (err) {
          setLoadError(formatFriendlyApiError(err, "加载通用调度对话失败"));
        } finally {
          setLoading(false);
        }
      } while (loadStateDirtyRef.current);
    })().finally(() => {
      if (loadStateInFlightRef.current === run) {
        loadStateInFlightRef.current = null;
      }
    });
    loadStateInFlightRef.current = run;
    return run;
  }, []);

  useEffect(() => {
    void loadState();
  }, [loadState, globalDispatchVersion]);

  useEffect(() => {
    if (pendingTurn?.sentAt) {
      setLastHeartbeatAt((prev) =>
        prev === null || pendingTurn.sentAt > prev ? pendingTurn.sentAt : prev,
      );
    }
  }, [pendingTurn?.clientId, pendingTurn?.sentAt]);

  useEffect(() => {
    if (thread?.status === "planning" || pendingTurn?.deliveryState === "accepted") {
      const nextHb = Math.max(Date.now(), thread?.updatedAt ?? 0);
      setLastHeartbeatAt((prev) => (prev === null || nextHb > prev ? nextHb : prev));
    }
  }, [globalDispatchVersion, pendingTurn?.deliveryState, thread?.latestDigest, thread?.status, thread?.updatedAt]);

  const handleLoadOlder = async () => {
    if (!pagination?.oldestCursor || loadingOlder) return;
    const el = scrollRef.current;
    const snapshot = el
      ? { prevScrollHeight: el.scrollHeight, prevScrollTop: el.scrollTop }
      : null;
    setLoadingOlder(true);
    try {
      const page = await api.listGlobalDispatchMessages({
        limit: 40,
        beforeCursor: pagination.oldestCursor,
      });
      pendingPrependScrollRef.current = scrollRef.current
        ? {
            prevScrollHeight: scrollRef.current.scrollHeight,
            prevScrollTop: scrollRef.current.scrollTop,
          }
        : snapshot;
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
    overrideQuotes?: ChatQuote[],
  ) => {
    const rawText = overrideText ?? text;
    const isFromComposer =
      overrideText === undefined &&
      overrideTargetIds === undefined &&
      overrideAttachments === undefined &&
      overrideQuotes === undefined;
    const trimmed = isFromComposer
      ? composeMessageTextWithLinks(rawText, pendingLinks)
      : rawText.trim();
    const targetsToSend = overrideTargetIds ?? selectedTargetIds;
    const attachmentsToSend = overrideAttachments ?? pendingAttachments;
    const quotesToSend = overrideQuotes ?? (isFromComposer ? pendingQuotes : []);

    if (
      (!hasSendableChatQuoteContent(trimmed, quotesToSend) &&
        attachmentsToSend.length === 0) ||
      sending
    ) {
      return;
    }

    const clientId = `gturn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const sentAt = Date.now();
    const baselineLatestMessageId =
      messages.length > 0 ? messages[messages.length - 1]!.id : null;

    if (isFromComposer) {
      updateText("");
      setPendingAttachments([]);
      setPendingLinks([]);
      setPendingQuotes([]);
    }

    setSending(true);
    setSendError(null);
    setNowMs(sentAt);
    notifyUserSentMessage();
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
      projectId: scopeId,
      text: trimmed,
      targetProjectIds:
        targetsToSend.length > 0 ? [...targetsToSend] : undefined,
      attachments:
        attachmentsToSend.length > 0 ? [...attachmentsToSend] : undefined,
      quotes: quotesToSend.length > 0 ? [...quotesToSend] : undefined,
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
        ...(quotesToSend.length > 0 ? { quotes: quotesToSend } : {}),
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
    if (
      !retryText &&
      !(pendingTurn?.attachments?.length ?? 0) &&
      !(pendingTurn?.quotes?.length ?? 0)
    ) {
      return;
    }
    await handleSend(
      retryText,
      pendingTurn?.targetProjectIds ?? selectedTargetIds,
      pendingTurn?.attachments,
      pendingTurn?.quotes,
    );
  };

  const handleRestoreFailedDraft = () => {
    if (!pendingTurn) return;
    updateText(pendingTurn.text);
    if (pendingTurn.targetProjectIds?.length) {
      setSelectedTargetIds(pendingTurn.targetProjectIds);
    }
    if (pendingTurn.attachments?.length) {
      setPendingAttachments(pendingTurn.attachments);
    }
    if (pendingTurn.quotes?.length) {
      setPendingQuotes(pendingTurn.quotes);
    }
    setPendingTurn(null);
    inputRef.current?.focus();
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    void e;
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
      markDecisionResolved(scopeId, messageId);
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
    pauseAutoFollow();
    setHighlightedMsgId(messageId);
    const el = messageElRefs.current.get(messageId);
    el?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    setTimeout(() => setHighlightedMsgId(null), 1600);
  };

  const handleStageQuote = useCallback((quote: ChatQuote) => {
    setPendingQuotes((prev) => appendPendingChatQuote(prev, quote));
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!queuedGlobalChatQuotes?.length || !consumeQueuedGlobalChatQuotes) return;
    const items = consumeQueuedGlobalChatQuotes();
    if (items.length === 0) return;
    setPendingQuotes((prev) => {
      let next = prev;
      for (const item of items) {
        next = appendPendingChatQuote(next, item);
      }
      return next;
    });
    const timer = setTimeout(() => inputRef.current?.focus(), 20);
    return () => clearTimeout(timer);
  }, [queuedGlobalChatQuotes, consumeQueuedGlobalChatQuotes]);

  const handleOpenInlineQuote = useCallback((quote: ChatQuote) => {
    setInlineQuoteTarget(quote);
  }, []);

  const handleSendInlineQuote = async (updatedQuote: ChatQuote) => {
    setInlineQuoteTarget(null);
    await handleSend("", undefined, undefined, [updatedQuote]);
  };

  const openGlobalTargetContextMenu = useCallback(
    (
      e: ReactMouseEvent<HTMLElement>,
      params: {
        cardId?: string | null;
        quote: ChatQuote;
        copyText?: string;
        headerLabel?: string;
        isCard?: boolean;
      },
    ) => {
      if (isEditableEventTarget(e.target)) return;
      e.preventDefault();
      e.stopPropagation();

      const sel = typeof window !== "undefined" ? window.getSelection() : null;
      const selQuote = extractChatSelectionQuote(
        streamRef.current,
        sel,
        "global_dispatch",
      );
      const selectedText =
        sel && !sel.isCollapsed ? sel.toString().trim() : "";

      if (selQuote) {
        openContextMenu(
          e.clientX,
          e.clientY,
          [
            {
              id: "quote",
              label: "引用选中内容",
              icon: "quote",
              onSelect: () => {
                try {
                  window.getSelection()?.removeAllRanges();
                } catch {
                  // ignore
                }
                handleStageQuote(selQuote);
              },
            },
            {
              id: "annotate",
              label: "划词批注",
              icon: "edit",
              onSelect: () => {
                try {
                  window.getSelection()?.removeAllRanges();
                } catch {
                  // ignore
                }
                handleOpenInlineQuote(selQuote);
              },
            },
            {
              id: "copy",
              label: "复制选中文本",
              icon: "copy",
              dividerBefore: true,
              onSelect: () => void copyTextSafely(selQuote.quoteText),
            },
          ],
          { headerLabel: selQuote.sourceLabel },
        );
        return;
      }

      const items: QuoteContextMenuItem[] = [
        {
          id: "quote",
          label: params.isCard ? "引用此卡片" : "引用此消息",
          icon: "quote",
          onSelect: () => handleStageQuote(params.quote),
        },
      ];
      const copyBody = (selectedText || params.copyText || params.quote.quoteText).trim();
      if (copyBody) {
        items.push({
          id: "copy",
          label: selectedText ? "复制选中文本" : "复制内容",
          icon: "copy",
          dividerBefore: true,
          onSelect: () => void copyTextSafely(copyBody),
        });
      }

      openContextMenu(e.clientX, e.clientY, items, {
        cardId: params.cardId,
        headerLabel: params.headerLabel ?? params.quote.sourceLabel,
      });
    },
    [handleOpenInlineQuote, handleStageQuote, openContextMenu],
  );

  const handleJumpToQuotedSource = useCallback(
    (quote: ChatQuote) => {
      if (quote.targetKind === "task_report") {
        openTaskReport?.(quote.targetId, quote.meta?.projectId, {
          target: "right_dock",
        });
        return;
      }
      if (quote.targetKind === "wiki_doc") {
        openKnowledgeDoc?.(quote.targetId, quote.meta?.projectId, {
          target: "right_dock",
        });
        return;
      }
      if (quote.targetKind === "process_artifact") {
        if (quote.meta?.sourceTaskId) {
          openTaskReport?.(quote.meta.sourceTaskId, quote.meta?.projectId, {
            target: "right_dock",
          });
        } else {
          openKnowledgeDoc?.(quote.targetId, quote.meta?.projectId, {
            target: "right_dock",
          });
        }
        return;
      }
      if (quote.targetKind === "status_card") {
        const el = streamRef.current?.querySelector(
          `[data-quote-target-id="${quote.targetId}"]`,
        ) as HTMLElement | null;
        el?.scrollIntoView?.({ behavior: "smooth", block: "center" });
        return;
      }
      handleSelectOutlineItem(quote.targetId);
    },
    [openKnowledgeDoc, openTaskReport],
  );

  const quotedTargetIndex = useMemo(
    () => buildQuotedTargetIndex(messages, pendingQuotes),
    [messages, pendingQuotes],
  );
  const draftSelectionQuotes = useMemo(
    () => pendingQuotes.filter((q) => q.scope === "selection"),
    [pendingQuotes],
  );
  const referencedSelectionQuotes = useMemo(() => {
    const out: ChatQuote[] = [];
    for (const m of messages) {
      for (const q of extractChatQuotesFromPayload(m.payload)) {
        if (q.scope === "selection") out.push(q);
      }
    }
    return out;
  }, [messages]);
  useChatQuoteHighlights(
    streamRef,
    draftSelectionQuotes,
    referencedSelectionQuotes,
    `global:${messages.length}:${pendingQuotes.length}`,
  );

  const loadedMessageIds = useMemo(
    () => new Set(messages.map((m) => m.id)),
    [messages],
  );
  const effectiveOutlineItems = useMemo<DispatchOutlineItem[]>(() => {
    if (outlineItems.length > 0) return outlineItems;
    let turnIndex = 0;
    const derived: DispatchOutlineItem[] = [];
    for (const msg of messages) {
      if (msg.role !== "user") continue;
      turnIndex += 1;
      derived.push({
        id: msg.id,
        turnIndex,
        preview: msg.contentMd.trim() || "(空消息)",
        createdAt: msg.createdAt,
      });
    }
    return derived;
  }, [outlineItems, messages]);
  const outlineTurnItems = useMemo(
    () => fromDispatchOutline(effectiveOutlineItems, loadedMessageIds),
    [effectiveOutlineItems, loadedMessageIds],
  );
  const activeOutlineId = useChatOutlineScrollSpy({
    containerRef: scrollRef,
    items: outlineTurnItems,
    enabled: outlineTurnItems.length >= 2,
    pinnedId: highlightedMsgId,
  });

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
  const pinnedGlobalCoord = studioSettings?.modelPool?.pinnedCoordinator ?? null;
  const isGlobalCoordinatorStale = Boolean(
    studioSettings?.dispatchSchemaVersion === 3 &&
      studioSettings?.modelPool &&
      pinnedGlobalCoord &&
      !isModelSelectedInPool(
        studioSettings.modelPool,
        pinnedGlobalCoord.providerId,
        pinnedGlobalCoord.modelId,
      ),
  );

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
        lastHeartbeatAt,
        nowMs,
        planningTimeoutMs,
        activeAgent,
        effectiveModelLabel: effectiveDispatcherModelLabel,
      })
    : null;

  const activeTurnStage =
    derivedStatus?.stage === "received" ||
    derivedStatus?.stage === "planning" ||
    derivedStatus?.stage === "working"
      ? derivedStatus.stage
      : null;

  useEffect(() => {
    if (!activeTurnStage) return;
    setNowMs(Date.now());
  }, [activeTurnStage, pendingTurn?.clientId]);

  const needsPlanningTimeoutCheck =
    derivedStatus?.stage === "planning" &&
    Number.isFinite(planningTimeoutMs) &&
    planningTimeoutMs > 0;

  useEffect(() => {
    if (!needsPlanningTimeoutCheck || !derivedStatus) return;
    const remainingMs = Math.max(
      250,
      planningTimeoutMs - (derivedStatus.idleElapsedMs ?? derivedStatus.elapsedMs) + 50,
    );
    const timer = setTimeout(() => {
      setNowMs(Date.now());
    }, remainingMs);
    return () => clearTimeout(timer);
  }, [
    needsPlanningTimeoutCheck,
    planningTimeoutMs,
    derivedStatus?.stage,
    derivedStatus?.idleElapsedMs,
    lastHeartbeatAt,
  ]);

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

  const lastGlobalMsg = messages.length > 0 ? messages[messages.length - 1] : null;
  const globalSessionKey = `global:${scope.kind}:${thread?.id ?? "root"}`;
  const {
    handleScroll: handleGlobalScroll,
    showScrollToBottom,
    hasNewMessages,
    scrollToBottom,
    notifyUserSentMessage,
    pauseAutoFollow,
    isNearBottomRef,
  } = useChatAutoScroll({
    scrollRef,
    innerRef: streamRef,
    sessionKey: globalSessionKey,
    dataReady: !loading,
    contentVersion: `${messages.length}:${lastGlobalMsg?.id ?? ""}:${pendingTurn?.clientId ?? ""}:${derivedStatus?.stage ?? ""}`,
    tailKey: `${lastGlobalMsg?.id ?? ""}:${pendingTurn?.clientId ?? ""}`,
    nearBottomThresholdPx: 96,
    shouldSuppressAutoPin: () => loadingOlder || Boolean(pendingPrependScrollRef.current),
  });

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !pendingPrependScrollRef.current) return;
    const { prevScrollHeight, prevScrollTop } = pendingPrependScrollRef.current;
    pendingPrependScrollRef.current = null;
    const delta = el.scrollHeight - prevScrollHeight;
    el.scrollTop = prevScrollTop + Math.max(0, delta);
  }, [messages.length]);

  const lastPersistedMessage =
    messages.length > 0 ? messages[messages.length - 1]! : null;

  return (
    <div
      data-testid="studio-global-dispatcher-chat"
      data-comm-scope={scope.kind}
      className="relative flex-1 min-h-0 flex bg-[var(--page-canvas,var(--gs-bg))] overflow-hidden"
    >
      {/* 主对话滚动流 + 底部吸底输入框 */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
        <div className="gs-message-stream-host relative flex flex-1 min-w-0 min-h-0 flex-col">
          <div
            ref={featherScrollRef}
            data-testid="global-chat-scroll-container"
            onClick={(e) => {
              if (!shouldIgnoreCardSelectClick(e) && selectedCardId) {
                clearSelection();
              }
            }}
            onScroll={handleGlobalScroll}
            className={CHAT_CANVAS_SCROLL_CLASS}
          >
            <div
              ref={streamRef}
              data-testid="global-chat-stream"
              className={`gs-chat-stream ${CHAT_CANVAS_MAX_WIDTH_CLASS}`}
            >
              {pagination?.hasMoreOlder && (
                <div className="flex justify-center pt-1 pb-2">
                  <button
                    type="button"
                    onClick={() => void handleLoadOlder()}
                    disabled={loadingOlder}
                    className="inline-flex h-[28px] items-center gap-1.5 rounded-[7px] border-0 bg-transparent px-3 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))] disabled:opacity-50"
                  >
                    {loadingOlder ? (
                      <StudioIcon name="loader" size="xs" spin />
                    ) : (
                      <StudioIcon name="arrow-up" size="xs" />
                    )}
                    <span>
                      {loadingOlder ? "加载更早消息中…" : "加载更早调度记录"}
                    </span>
                  </button>
                </div>
              )}

              {loadError && (
                <div
                  role="alert"
                  className="gs-callout gs-callout-danger rounded-xl px-4 py-2.5 text-xs flex items-center justify-between gap-2"
                >
                  <span className="min-w-0 truncate">{formatFriendlyApiError(loadError)}</span>
                  <button
                    type="button"
                    data-testid={
                      isUnauthorizedApiError(loadError)
                        ? "chat-reconnect-auth-btn"
                        : "global-dispatch-retry-btn"
                    }
                    onClick={() => {
                      if (isUnauthorizedApiError(loadError)) {
                        void trySilentLocalDesktopReauth().finally(() => void loadState());
                      } else {
                        void loadState();
                      }
                    }}
                    className="underline font-medium shrink-0"
                  >
                    {isUnauthorizedApiError(loadError) ? "重新连接" : "重试"}
                  </button>
                </div>
              )}

              {loading && messages.length === 0 ? (
                <div className="flex items-center justify-center py-16 text-xs gs-text-muted gap-2">
                  <StudioIcon name="loader" size="md" spin />
                  <span>正在连接工作室通用调度会话…</span>
                </div>
              ) : messages.length === 0 && !pendingTurn ? (
                <div className="@container w-full mx-auto max-w-[760px] py-8 sm:py-16 text-center space-y-5">
                  <div className="mx-auto flex h-11 w-11 items-center justify-center gs-brand-mark">
                    <StudioIcon name="brand-mark" size="2xl" weight="bold" />
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-center gap-2 text-[17px] font-semibold tracking-[-0.02em] text-[var(--foreground,var(--gs-text-strong))]">
                      <span>工作室通用调度台</span>
                      <StudioHelpTip
                        title={UI_HELP_COPY.acp.title}
                        content={UI_HELP_COPY.acp.body}
                      />
                    </div>
                    <p className="sm:hidden text-xs gs-text-muted">
                      直接发指令，或点下方项目快速 @
                    </p>
                    <p className="hidden sm:block mx-auto max-w-[520px] text-[13px] leading-relaxed text-[var(--muted-foreground,var(--gs-text-muted))]">
                      用自然语言跨项目派单，可用{" "}
                      <code className="font-mono text-[var(--foreground,var(--gs-text-strong))]">@</code>{" "}
                      指定目标项目，或交由总控自动路由。
                    </p>
                  </div>
                  {projects.length > 0 && (
                    <div className="grid gap-2.5 @[360px]:grid-cols-2 pt-1 text-left">
                      {projects.slice(0, 3).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setSelectedTargetIds((prev) =>
                              prev.includes(p.id) ? prev : [...prev, p.id],
                            );
                            inputRef.current?.focus();
                          }}
                          className="gs-starter-card group flex items-center justify-between gap-2.5 rounded-[10px] gs-ring-hairline px-4 py-3 text-[12px] leading-relaxed text-[var(--muted-foreground,var(--gs-text-secondary))] hover:text-[var(--foreground,var(--gs-text))]"
                        >
                          <span className="truncate">@ {p.name}</span>
                          <span className="text-[11px] gs-text-muted uppercase shrink-0">
                            {p.engineType}
                          </span>
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => updateText("/status")}
                        className="gs-starter-card group flex items-center justify-between gap-2.5 rounded-[10px] gs-ring-hairline px-4 py-3 text-[12px] leading-relaxed text-[var(--muted-foreground,var(--gs-text-secondary))] hover:text-[var(--foreground,var(--gs-text))]"
                      >
                        <span>/status 全工作室巡检</span>
                        <StudioIcon
                          name="arrow-right"
                          size="xs"
                          tone="muted"
                          className="shrink-0 opacity-60 transition-transform group-hover:translate-x-0.5 group-hover:opacity-100"
                        />
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                messages.map((msg, idx) => {
                  const prevMsg = idx > 0 ? messages[idx - 1]! : null;
                  const spacing = classifyChatMessageSpacing(
                    prevMsg
                      ? {
                          role: prevMsg.role,
                          kind: prevMsg.kind,
                          createdAt: prevMsg.createdAt,
                        }
                      : null,
                    {
                      role: msg.role,
                      kind: msg.kind,
                      createdAt: msg.createdAt,
                    },
                  );
                  const attachments = readAttachments(msg.payload);
                  const jobs = readCapsuleJobs(msg.payload);
                  const isHighlighted = highlightedMsgId === msg.id;
                  const highlightClass = isHighlighted
                    ? "gs-message-jump-highlight"
                    : "";
                  const msgQuoteSummary = getQuotedTargetSummary(
                    quotedTargetIndex,
                    msg.id,
                  );
                  const msgQuoteStateClass =
                    msgQuoteSummary.state === "draft"
                      ? "gs-quoted-target-draft"
                      : msgQuoteSummary.state === "referenced"
                        ? "gs-quoted-target-referenced"
                        : "";
                  const jumpToRefMsg = () => {
                    if (msgQuoteSummary.state === "draft") {
                      inputRef.current?.focus();
                    } else if (msgQuoteSummary.referencingMessageIds.length > 0) {
                      handleSelectOutlineItem(
                        msgQuoteSummary.referencingMessageIds[
                          msgQuoteSummary.referencingMessageIds.length - 1
                        ]!,
                      );
                    }
                  };

                  if (msg.role === "user") {
                    const isTrackedUserMsg =
                      persistedTrackedUserMsg?.id === msg.id;
                    const msgQuotes = extractChatQuotesFromPayload(msg.payload);
                    const hasText = Boolean(msg.contentMd.trim());
                    return (
                      <div
                        key={msg.id}
                        ref={(el) => {
                          if (el) messageElRefs.current.set(msg.id, el);
                          else messageElRefs.current.delete(msg.id);
                        }}
                        data-testid={`global-msg-${msg.id}`}
                        data-outline-turn-id={msg.id}
                        data-outline-role="user"
                        data-spacing-tier={spacing.tier}
                        data-quote-target-id={msg.id}
                        data-quote-target-kind="user_message"
                        data-quote-source-label={`${currentUserIdentity.displayName}消息`}
                        data-quote-state={msgQuoteSummary.state}
                        onContextMenu={(e) =>
                          openGlobalTargetContextMenu(e, {
                            quote: buildDispatchMessageQuote(msg, "global_dispatch"),
                            copyText: msg.contentMd,
                          })
                        }
                        className={`group gs-msg-enter gs-chat-row flex items-start justify-end gap-2.5 transition ${highlightClass}`}
                      >
                        <div className="gs-chat-inline-stack flex min-w-0 max-w-[calc(100%-46px)] sm:max-w-[78%] flex-col items-end gap-1">
                          <ChatSenderHeaderLine
                            align="right"
                            displayName={currentUserIdentity.displayName}
                            roleTitle={currentUserIdentity.roleTitle}
                            timestamp={formatTimeShort(msg.createdAt)}
                          />
                          <div data-bubble-tail="right" className={`${CHAT_USER_BUBBLE_CANVAS_CLASS} !max-w-full ${msgQuoteStateClass}`}>
                          <MessageQuoteList
                            quotes={msgQuotes}
                            onJumpToSource={handleJumpToQuotedSource}
                          />
                          {msg.targetProjectIds.length > 0 && (
                            <div
                              className={`flex flex-wrap items-center gap-1.5 ${
                                hasText || attachments.length > 0 ? "mb-2" : ""
                              }`}
                            >
                              {msg.targetProjectIds.map((pid) => (
                                <span
                                  key={pid}
                                  title={`@${projectNameById.get(pid) ?? pid}`}
                                  className="block max-w-[180px] truncate rounded-[6px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-1.5 py-0.5 text-[11px] font-medium text-[var(--foreground,var(--gs-text-secondary))]"
                                >
                                  @{projectNameById.get(pid) ?? pid}
                                </span>
                              ))}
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
                              <div
                                className={`flex flex-wrap gap-2 ${hasText ? "mb-2" : ""}`}
                              >
                                {galleryItems.map((item, idx) => (
                                  <InlineMediaThumbnail
                                    key={item.id}
                                    item={item}
                                    variant="compact"
                                    className="max-w-[200px]"
                                    onOpen={() => {
                                      if (typeof openRightDockPane === "function") {
                                        openRightDockPane({
                                          kind: "image_viewer",
                                          singletonKey: `img:${item.src}`,
                                          title: item.title || item.alt,
                                          payload: { ...item, gallery: galleryItems },
                                        });
                                        return;
                                      }
                                      setLightboxState({
                                        items: galleryItems,
                                        index: idx,
                                      });
                                    }}
                                  />
                                ))}
                              </div>
                            );
                          })()}
                          {hasText && (
                            <div>
                              <ChatAutolinkText text={msg.contentMd} />
                            </div>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center justify-end gap-1.5 px-1 text-[11px] gs-text-muted tabular-nums">
                          <QuoteSourceBadge
                            targetId={msg.id}
                            summary={msgQuoteSummary}
                            onJumpToReference={jumpToRefMsg}
                          />
                          {isTrackedUserMsg && pendingTurn && (
                            <MessageReceiptBadge state={pendingTurn.deliveryState} />
                          )}
                        </div>
                        {inlineQuoteTarget?.targetId === msg.id && (
                          <div className="w-full">
                            <ChatInlineQuoteComposer
                              quote={inlineQuoteTarget}
                              sessionKind="coordinator"
                              submitting={sending}
                              onStageToComposer={(q) => {
                                handleStageQuote(q);
                                setInlineQuoteTarget(null);
                              }}
                              onSendImmediately={handleSendInlineQuote}
                              onCancel={() => setInlineQuoteTarget(null)}
                            />
                          </div>
                        )}
                        </div>
                        <div className="mt-0.5 shrink-0">
                          <ChatStreamAvatar identity={currentUserIdentity} />
                        </div>
                      </div>
                    );
                  }

                  if (msg.kind === "progress_capsule" || msg.kind === "outcome_card") {
                    const isOutcome = msg.kind === "outcome_card";
                    return (
                      <div
                        key={msg.id}
                        ref={(el) => {
                          if (el) messageElRefs.current.set(msg.id, el);
                          else messageElRefs.current.delete(msg.id);
                        }}
                        data-testid={`global-msg-${msg.id}`}
                        data-outline-turn-id={msg.id}
                        data-outline-role="user"
                        data-spacing-tier={spacing.tier}
                        data-quote-target-id={msg.id}
                        data-quote-target-kind={
                          isOutcome ? "outcome_card" : "progress_capsule"
                        }
                        data-quote-source-label={
                          isOutcome ? "跨项目成果汇总" : "跨项目调度进度"
                        }
                        data-quote-title={
                          isOutcome ? "跨项目成果汇总" : "跨项目调度进度"
                        }
                        data-quote-state={msgQuoteSummary.state}
                        onContextMenu={(e) =>
                          openGlobalTargetContextMenu(e, {
                            cardId: msg.id,
                            quote: buildDispatchMessageQuote(msg, "global_dispatch"),
                            copyText: msg.contentMd,
                            isCard: true,
                          })
                        }
                        className={`gs-msg-enter gs-chat-row flex items-start gap-3 transition ${highlightClass}`}
                      >
                        <div className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--gs-surface-subtle)] text-[var(--gs-text-secondary)]">
                          <StudioIcon
                            name={isOutcome ? "check-circle" : "layers"}
                            size="sm"
                          />
                        </div>
                        <div
                          data-card-selected={selectedCardId === msg.id ? "true" : "false"}
                          onClick={(e) => {
                            if (shouldIgnoreCardSelectClick(e)) return;
                            setSelectedCardId(msg.id);
                          }}
                          className={`gs-stack-tight gs-quote-card-selectable min-w-0 flex-1 rounded-[12px] gs-ring-hairline bg-[var(--surface,var(--gs-surface))] p-4 space-y-3 ${msgQuoteStateClass} ${
                            selectedCardId === msg.id ? "gs-quote-card-selected" : ""
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-[var(--gs-text-strong)] truncate">
                              {isOutcome ? "跨项目成果汇总" : "跨项目调度进度"}
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              <QuoteSourceBadge
                                targetId={msg.id}
                                summary={msgQuoteSummary}
                                onJumpToReference={jumpToRefMsg}
                              />
                              <span className="text-[11px] gs-text-muted tabular-nums shrink-0">
                                {formatTimeShort(msg.createdAt)}
                              </span>
                            </div>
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
                            <div className="gs-hairline-t divide-y divide-[var(--border,var(--gs-border-subtle))] pt-1">
                              {jobs.map((job) => {
                                const tone = getWorkerStatusTone(job.status);
                                const jobSignal = resolveWorkerJobSignal(job.status, {
                                  ticketStatus: job.ticketStatus,
                                  dependencyProgress: job.dependencyProgress,
                                  dependencyBlocked: job.dependencyBlocked,
                                });
                                const isDepWaiting = job.ticketStatus === "waiting_deps";
                                const isDepBlocked =
                                  isDepWaiting &&
                                  Boolean(job.dependencyBlocked?.abnormalUpstreams?.length);
                                const label = isDepWaiting
                                  ? jobSignal.label
                                  : getWorkerStatusLabel(job.status);
                                const badgeTone = isDepBlocked
                                  ? "warning"
                                  : isDepWaiting
                                    ? "neutral"
                                    : tone;
                                const projLabel =
                                  job.projectName ||
                                  projectNameById.get(job.projectId) ||
                                  job.projectId;
                                return (
                                  <div
                                    key={`${job.projectId}:${job.id}`}
                                    data-card-selected={
                                      selectedCardId === `${msg.id}:${job.id}`
                                        ? "true"
                                        : "false"
                                    }
                                    onContextMenu={(e) =>
                                      openGlobalTargetContextMenu(e, {
                                        cardId: `${msg.id}:${job.id}`,
                                        quote: buildWorkerChipCardQuote({
                                          sourceSession: "global_dispatch",
                                          parentCardId: msg.id,
                                          workerId: job.id,
                                          projectName: projLabel,
                                          roleLabel: job.roleLabel || "Worker",
                                          taskTitle: job.taskTitle,
                                          status: job.status,
                                        }),
                                        copyText: `${projLabel} · ${job.taskTitle}`,
                                        headerLabel: `任务卡 · ${job.taskTitle}`,
                                        isCard: true,
                                      })
                                    }
                                    className={`gs-quote-card-selectable flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-2 px-1.5 rounded-[8px] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] ${
                                      selectedCardId === `${msg.id}:${job.id}`
                                        ? "gs-quote-card-selected"
                                        : ""
                                    }`}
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
                                      <span
                                        title={projLabel}
                                        className="max-w-[160px] truncate text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))] shrink-0"
                                      >
                                        {projLabel}
                                      </span>
                                      <span aria-hidden="true" className="text-[var(--faint-foreground,var(--gs-text-subtle))] shrink-0">·</span>
                                      <span className="text-xs font-medium text-[var(--foreground,var(--gs-text))] truncate">
                                        {job.taskTitle}
                                      </span>
                                      {job.roleLabel && (
                                        <span className="text-[11px] gs-text-muted shrink-0">
                                          {job.roleLabel}
                                        </span>
                                      )}
                                    </button>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      <span
                                        data-status-class={getStatusBadgeClass(badgeTone)}
                                        className="inline-flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground,var(--gs-text-secondary))]"
                                      >
                                        <StatusDot
                                          tone={
                                            badgeTone === "danger"
                                              ? "danger"
                                              : badgeTone === "warning"
                                                ? "warning"
                                                : badgeTone === "success"
                                                  ? "success"
                                                  : "neutral"
                                          }
                                          size={5}
                                        />
                                        <span>{label}</span>
                                      </span>
                                      <IconActionButton
                                        icon="message"
                                        size="sm"
                                        label={`查看 ${job.taskTitle} 对话详情`}
                                        tooltip="查看对话详情（进入子 Worker 实时会话）"
                                        testId={`global-capsule-job-chat-${job.id}`}
                                        onClick={() =>
                                          openWorkerLiveSession(job.id, {
                                            projectId: job.projectId,
                                            returnView: "chat",
                                          })
                                        }
                                      />
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        trailingIcon="arrow-up-right"
                                        title={`进入 ${projLabel}`}
                                        onClick={() =>
                                          openProjectChat(job.projectId, {
                                            navigationMode: "drill",
                                          })
                                        }
                                      >
                                        进项目
                                      </Button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                          {inlineQuoteTarget?.targetId === msg.id && (
                            <ChatInlineQuoteComposer
                              quote={inlineQuoteTarget}
                              sessionKind="coordinator"
                              submitting={sending}
                              onStageToComposer={(q) => {
                                handleStageQuote(q);
                                setInlineQuoteTarget(null);
                              }}
                              onSendImmediately={handleSendInlineQuote}
                              onCancel={() => setInlineQuoteTarget(null)}
                            />
                          )}
                        </div>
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
                    const isPending = msg.status === "pending_decision";

                    return (
                      <div
                        key={msg.id}
                        ref={(el) => {
                          if (el) messageElRefs.current.set(msg.id, el);
                          else messageElRefs.current.delete(msg.id);
                        }}
                        data-testid={`global-decision-card-${msg.id}`}
                        data-spacing-tier={spacing.tier}
                        data-quote-target-id={msg.id}
                        data-quote-target-kind="decision_card"
                        data-quote-source-label="跨项目决策卡"
                        data-quote-title={title}
                        data-quote-state={msgQuoteSummary.state}
                        onContextMenu={(e) =>
                          openGlobalTargetContextMenu(e, {
                            cardId: msg.id,
                            quote: buildDispatchMessageQuote(msg, "global_dispatch"),
                            copyText: `${title}\n${question}`,
                            headerLabel: `跨项目决策卡 · ${title}`,
                            isCard: true,
                          })
                        }
                        className={`gs-msg-enter gs-chat-row flex items-start gap-3 transition ${highlightClass}`}
                      >
                        <div
                          className={`mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-0 ${
                            isPending
                              ? "bg-[var(--warning-soft,var(--gs-warning-soft))] gs-status-text-warning"
                              : "bg-[var(--muted-fill,var(--gs-surface-subtle))] gs-text-muted"
                          }`}
                        >
                          <StudioIcon
                            name={isPending ? "zap" : "check-circle"}
                            size="xs"
                            weight={isPending ? "fill" : "regular"}
                          />
                        </div>
                        <div
                          data-card-selected={selectedCardId === msg.id ? "true" : "false"}
                          onClick={(e) => {
                            if (shouldIgnoreCardSelectClick(e)) return;
                            setSelectedCardId(msg.id);
                          }}
                          className={`gs-stack-list gs-quote-card-selectable min-w-0 flex-1 rounded-[12px] p-4 ${
                            isPending
                              ? "bg-[var(--warning-soft,var(--gs-warning-soft))]/45"
                              : "bg-[var(--muted-fill,var(--gs-surface-subtle))] opacity-90"
                          } ${msgQuoteStateClass} ${
                            selectedCardId === msg.id ? "gs-quote-card-selected" : ""
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              {linkedProjectName && (
                                <span
                                  title={linkedProjectName}
                                  className="max-w-[160px] truncate text-[11px] font-semibold text-[var(--muted-foreground,var(--gs-text-secondary))]"
                                >
                                  {linkedProjectName}
                                </span>
                              )}
                              <span
                                className={`text-xs font-semibold truncate ${
                                  isPending
                                    ? "gs-status-text-warning"
                                    : "text-[var(--gs-text)]"
                                }`}
                              >
                                {title}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              <QuoteSourceBadge
                                targetId={msg.id}
                                summary={msgQuoteSummary}
                                onJumpToReference={jumpToRefMsg}
                              />
                              <span className="text-[11px] gs-text-muted tabular-nums">
                                {formatTimeShort(msg.createdAt)}
                              </span>
                            </div>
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
                            <div className="gs-chat-prose space-y-1 text-[var(--gs-text)]">
                              {question
                                .split(/\r?\n/)
                                .map((rawLine, lineIdx) => {
                                  const line = rawLine.trim();
                                  if (!line) return null;
                                  const kv = /^([\u4e00-\u9fa5A-Za-z0-9]{2,12}[：:])\s*(.+)$/.exec(
                                    line,
                                  );
                                  if (kv) {
                                    return (
                                      <p key={lineIdx} className="flex items-baseline gap-1">
                                        <span className="shrink-0 whitespace-nowrap font-medium text-[var(--foreground,var(--gs-text-strong))]">
                                          {kv[1]}
                                        </span>
                                        <span className="min-w-0 break-all">{kv[2]}</span>
                                      </p>
                                    );
                                  }
                                  return <p key={lineIdx}>{line}</p>;
                                })}
                            </div>
                          )}

                          {isPending ? (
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
                            <div className="flex items-center gap-1.5 min-w-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                              <StatusDot tone="neutral" size={5} />
                              <span>已确认：{msg.decisionChoice || "已处理"}</span>
                            </div>
                          )}
                          {inlineQuoteTarget?.targetId === msg.id && (
                            <ChatInlineQuoteComposer
                              quote={inlineQuoteTarget}
                              sessionKind="coordinator"
                              submitting={sending}
                              onStageToComposer={(q) => {
                                handleStageQuote(q);
                                setInlineQuoteTarget(null);
                              }}
                              onSendImmediately={handleSendInlineQuote}
                              onCancel={() => setInlineQuoteTarget(null)}
                            />
                          )}
                        </div>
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

                  if (isBlockedOrError) {
                    const isError = msg.kind === "error";
                    return (
                      <div
                        key={msg.id}
                        ref={(el) => {
                          if (el) messageElRefs.current.set(msg.id, el);
                          else messageElRefs.current.delete(msg.id);
                        }}
                        data-testid={`global-msg-${msg.id}`}
                        data-outline-turn-id={msg.id}
                        data-outline-role="user"
                        data-spacing-tier={spacing.tier}
                        data-quote-target-id={msg.id}
                        data-quote-target-kind="error_card"
                        data-quote-source-label={
                          msg.role === "system" ? "系统守卫" : "工作室通用总控"
                        }
                        data-quote-state={msgQuoteSummary.state}
                        onContextMenu={(e) =>
                          openGlobalTargetContextMenu(e, {
                            cardId: msg.id,
                            quote: buildDispatchMessageQuote(msg, "global_dispatch"),
                            copyText: msg.contentMd,
                            isCard: true,
                          })
                        }
                        className={`gs-msg-enter gs-chat-row flex items-start gap-3 transition ${highlightClass}`}
                      >
                        <div
                          className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-0 ${
                            isError
                              ? "bg-[var(--destructive-soft,var(--gs-danger-soft))] gs-status-text-danger"
                              : "bg-[var(--warning-soft,var(--gs-warning-soft))] gs-status-text-warning"
                          }`}
                        >
                          <StudioIcon
                            name={isError ? "alert-triangle" : "alert-circle"}
                            size="sm"
                          />
                        </div>
                        <div
                          data-card-selected={selectedCardId === msg.id ? "true" : "false"}
                          onClick={(e) => {
                            if (shouldIgnoreCardSelectClick(e)) return;
                            setSelectedCardId(msg.id);
                          }}
                          className={`gs-quote-card-selectable ${
                            isError
                              ? "bg-[var(--destructive-soft,var(--gs-danger-soft))]/45"
                              : "bg-[var(--warning-soft,var(--gs-warning-soft))]/45"
                          } min-w-0 flex-1 rounded-[12px] px-4 py-3 space-y-1.5 ${msgQuoteStateClass} ${
                            selectedCardId === msg.id ? "gs-quote-card-selected" : ""
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] gs-text-muted">
                            <div className="flex items-center gap-1.5">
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
                            <div className="flex items-center gap-1.5 shrink-0">
                              <QuoteSourceBadge
                                targetId={msg.id}
                                summary={msgQuoteSummary}
                                onJumpToReference={jumpToRefMsg}
                              />
                              <span className="tabular-nums">
                                {formatTimeShort(msg.createdAt)}
                              </span>
                            </div>
                          </div>
                          <div className="text-[var(--gs-text)]">
                            <MarkdownContent
                              content={msg.contentMd}
                              context={{ surface: "chat", projectId: null }}
                            />
                          </div>
                          {typeof openSettings === "function" &&
                            (msg.payload?.actionHint === "switch_model" ||
                              [
                                "free_quota_exhausted",
                                "quota_exhausted",
                                "fatal_auth",
                                "coordinator_startup_failed",
                              ].includes(String(msg.payload?.category ?? ""))) && (
                              <div className="mt-2 flex flex-wrap items-center gap-2">
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  leadingIcon="sliders"
                                  testId="error-open-model-settings-button"
                                  onClick={() => openSettings("models")}
                                >
                                  前往模型设置
                                </Button>
                              </div>
                            )}
                          {inlineQuoteTarget?.targetId === msg.id && (
                            <ChatInlineQuoteComposer
                              quote={inlineQuoteTarget}
                              sessionKind="coordinator"
                              submitting={sending}
                              onStageToComposer={(q) => {
                                handleStageQuote(q);
                                setInlineQuoteTarget(null);
                              }}
                              onSendImmediately={handleSendInlineQuote}
                              onCancel={() => setInlineQuoteTarget(null)}
                            />
                          )}
                        </div>
                      </div>
                    );
                  }

                  /* 普通助手回复：与项目总控统一去框化高可读排版 */
                  return (
                    <div
                      key={msg.id}
                      ref={(el) => {
                        if (el) messageElRefs.current.set(msg.id, el);
                        else messageElRefs.current.delete(msg.id);
                      }}
                      data-testid={`global-msg-${msg.id}`}
                      data-spacing-tier={spacing.tier}
                      data-quote-target-id={msg.id}
                      data-quote-target-kind="assistant_message"
                      data-quote-source-label="通用总控回复"
                      data-quote-state={msgQuoteSummary.state}
                      onContextMenu={(e) =>
                        openGlobalTargetContextMenu(e, {
                          quote: buildDispatchMessageQuote(msg, "global_dispatch"),
                          copyText: msg.contentMd,
                        })
                      }
                      className={`group gs-msg-enter gs-chat-row flex items-start gap-2.5 transition ${highlightClass}`}
                    >
                      <div className="mt-0.5 shrink-0">
                        <ChatStreamAvatar identity={globalBotIdentity} />
                      </div>
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <ChatSenderHeaderLine
                          displayName={globalBotIdentity.displayName}
                          roleTitle={globalBotIdentity.roleTitle}
                          timestamp={formatTimeShort(msg.createdAt)}
                        />
                        <div
                          data-bubble-tail="left"
                          className={`mt-1 ${CHAT_BOT_BUBBLE_CANVAS_CLASS} ${msgQuoteStateClass}`}
                        >
                          <MarkdownContent
                            content={msg.contentMd}
                            context={{ surface: "chat", projectId: null }}
                          />
                        </div>
                        {createdProject && (
                          <div
                            data-testid={`global-created-project-${createdProject.id}`}
                            className="flex flex-wrap items-center gap-2 pt-0.5"
                          >
                            <span className="text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))]">
                              {createdProject.name}
                              {createdProject.engineType
                                ? ` · ${createdProject.engineType}`
                                : ""}
                            </span>
                            <Button
                              variant="ghost"
                              size="sm"
                              trailingIcon="arrow-up-right"
                              onClick={() =>
                                openProjectChat(createdProject.id, {
                                  navigationMode: "drill",
                                })
                              }
                            >
                              进入项目
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setSelectedTargetIds((prev) =>
                                  prev.includes(createdProject.id)
                                    ? prev
                                    : [...prev, createdProject.id],
                                );
                                inputRef.current?.focus();
                              }}
                            >
                              @ 立即派单
                            </Button>
                          </div>
                        )}
                        <div className="flex items-center justify-end gap-1.5">
                          <QuoteSourceBadge
                            targetId={msg.id}
                            summary={msgQuoteSummary}
                            onJumpToReference={jumpToRefMsg}
                          />
                        </div>
                        {inlineQuoteTarget?.targetId === msg.id && (
                          <ChatInlineQuoteComposer
                            quote={inlineQuoteTarget}
                            sessionKind="coordinator"
                            submitting={sending}
                            onStageToComposer={(q) => {
                              handleStageQuote(q);
                              setInlineQuoteTarget(null);
                            }}
                            onSendImmediately={handleSendInlineQuote}
                            onCancel={() => setInlineQuoteTarget(null)}
                          />
                        )}
                      </div>
                    </div>
                  );
                })
              )}
              {pendingTurn && !persistedTrackedUserMsg && (
                <div
                  data-spacing-tier={classifyTrailingBlockSpacing(
                    lastPersistedMessage
                      ? {
                          role: lastPersistedMessage.role,
                          kind: lastPersistedMessage.kind,
                          createdAt: lastPersistedMessage.createdAt,
                        }
                      : null,
                    "optimistic_user",
                  )}
                  className="gs-msg-enter gs-chat-row flex items-start justify-end gap-2.5"
                >
                  <div className="gs-chat-inline-stack flex min-w-0 max-w-[calc(100%-46px)] sm:max-w-[78%] flex-col items-end gap-1">
                    <ChatSenderHeaderLine
                      align="right"
                      displayName={currentUserIdentity.displayName}
                      roleTitle={currentUserIdentity.roleTitle}
                      timestamp={formatTimeShort(pendingTurn.sentAt)}
                    />
                    <div
                      data-testid="optimistic-user-message"
                      data-bubble-tail="right"
                      className={`${CHAT_USER_BUBBLE_CANVAS_CLASS} !max-w-full`}
                    >
                      {pendingTurn.quotes && pendingTurn.quotes.length > 0 && (
                        <MessageQuoteList
                          quotes={pendingTurn.quotes}
                          onJumpToSource={handleJumpToQuotedSource}
                        />
                      )}
                      {(pendingTurn.targetProjectIds?.length ?? 0) > 0 && (
                        <div
                          className={`flex flex-wrap items-center gap-1.5 ${
                            pendingTurn.text || (pendingTurn.attachments?.length ?? 0) > 0
                              ? "mb-2"
                              : ""
                          }`}
                        >
                          {pendingTurn.targetProjectIds!.map((pid) => (
                            <span
                              key={pid}
                              title={`@${projectNameById.get(pid) ?? pid}`}
                              className="block max-w-[180px] truncate rounded-[6px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-1.5 py-0.5 text-[11px] font-medium text-[var(--foreground,var(--gs-text-secondary))]"
                            >
                              @{projectNameById.get(pid) ?? pid}
                            </span>
                          ))}
                        </div>
                      )}
                      {(pendingTurn.attachments?.length ?? 0) > 0 && (
                        <div
                          className={`flex flex-wrap gap-2 ${pendingTurn.text ? "mb-2" : ""}`}
                        >
                          {pendingTurn.attachments!.map((att) => (
                            <img
                              key={att.id}
                              src={resolveMediaUrl(att.url)}
                              alt={att.name}
                              className="h-24 w-24 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] object-cover"
                            />
                          ))}
                        </div>
                      )}
                      {pendingTurn.text && <div>{pendingTurn.text}</div>}
                    </div>
                    <MessageReceiptBadge state={pendingTurn.deliveryState} />
                  </div>
                  <div className="mt-0.5 shrink-0">
                    <ChatStreamAvatar identity={currentUserIdentity} />
                  </div>
                </div>
              )}
              {shouldShowStatusCard && derivedStatus && (() => {
                const statusQuoteSummary = getQuotedTargetSummary(
                  quotedTargetIndex,
                  "global-turn-status-card",
                );
                const statusQuote = buildStatusCardQuote({
                  id: "global-turn-status-card",
                  sourceSession: "global_dispatch",
                  stageLabel: derivedStatus.stageLabel,
                  headline: derivedStatus.headline,
                  detail: derivedStatus.detail,
                });
                return (
                  <TurnExecutionStatusCard
                    status={derivedStatus}
                    spacingTier={classifyTrailingBlockSpacing(
                      pendingTurn && !persistedTrackedUserMsg
                        ? {
                            role: "user",
                            kind: "text",
                            createdAt: pendingTurn.sentAt,
                          }
                        : lastPersistedMessage
                          ? {
                              role: lastPersistedMessage.role,
                              kind: lastPersistedMessage.kind,
                              createdAt: lastPersistedMessage.createdAt,
                            }
                          : null,
                      "status_card",
                    )}
                    activeAgent={activeAgent}
                    effectiveModelLabel={effectiveDispatcherModelLabel}
                    pendingSwitch={thread?.pendingCoordinatorSwitch ?? null}
                    retrying={sending}
                    onRetry={() => void handleRetryTurn()}
                    onRestoreDraft={handleRestoreFailedDraft}
                    quoteTargetId="global-turn-status-card"
                    quoteSummary={statusQuoteSummary}
                    selected={selectedCardId === "global-turn-status-card"}
                    onSelectStatusCard={() => setSelectedCardId("global-turn-status-card")}
                    onContextMenuStatusCard={(e) =>
                      openGlobalTargetContextMenu(e, {
                        cardId: "global-turn-status-card",
                        quote: statusQuote,
                        copyText: `${derivedStatus.stageLabel} · ${derivedStatus.headline}\n${derivedStatus.detail}`,
                        isCard: true,
                      })
                    }
                    onJumpToReferencingMessage={() => {
                      if (statusQuoteSummary.state === "draft") {
                        inputRef.current?.focus();
                      } else if (
                        statusQuoteSummary.referencingMessageIds.length > 0
                      ) {
                        handleSelectOutlineItem(
                          statusQuoteSummary.referencingMessageIds[
                            statusQuoteSummary.referencingMessageIds.length - 1
                          ]!,
                        );
                      }
                    }}
                    inlineComposer={
                      inlineQuoteTarget?.targetId === "global-turn-status-card" ? (
                        <ChatInlineQuoteComposer
                          quote={inlineQuoteTarget}
                          sessionKind="coordinator"
                          submitting={sending}
                          onStageToComposer={(q) => {
                            handleStageQuote(q);
                            setInlineQuoteTarget(null);
                          }}
                          onSendImmediately={handleSendInlineQuote}
                          onCancel={() => setInlineQuoteTarget(null)}
                        />
                      ) : undefined
                    }
                  />
                );
              })()}
            </div>
            {outlineTurnItems.length >= 2 ? (
              <div className="h-12 shrink-0 sm:hidden" aria-hidden="true" />
            ) : null}
          </div>

          <ChatQuoteSelectionToolbar
            containerRef={streamRef}
            sourceSession="global_dispatch"
            active
            suppressed={Boolean(contextMenu?.open)}
            onQuoteSelection={handleStageQuote}
            onAnnotateSelection={handleOpenInlineQuote}
          />

          <QuoteContextMenu
            open={Boolean(contextMenu?.open)}
            x={contextMenu?.x ?? 0}
            y={contextMenu?.y ?? 0}
            headerLabel={contextMenu?.headerLabel}
            items={contextMenu?.items ?? []}
            onClose={closeContextMenu}
          />

          <ChatScrollToBottomButton
            visible={showScrollToBottom}
            hasNewMessages={hasNewMessages}
            testId="global-scroll-to-bottom"
            ariaLabel="回到底部"
            title="回到底部"
            onClick={() => scrollToBottom("smooth")}
          />

          <ChatTurnMinimapOutline
            items={outlineTurnItems}
            activeId={activeOutlineId}
            highlightedId={highlightedMsgId}
            onSelectTurn={handleSelectOutlineItem}
          />
        </div>

        {/* 底部悬浮统一输入浮卡 */}
        <UnifiedChatComposer
          variant="canvas"
          testIdPrefix="global"
          shellTestId="global-composer-shell"
          textareaTestId="global-dispatch-chat-input"
          sendButtonTestId="global-dispatch-send-btn"
          textareaRef={inputRef}
          value={text}
          onChange={updateText}
          onKeyDown={handleComposerKeyDown}
          placeholder="输入跨项目指令，或点 @ 指定项目…"
          ariaLabel="发送全局指令"
          sendAriaLabel="发送全局指令"
          action={{
            sending,
            disabled: sending || uploadingImage,
            isGenerating: thread?.status === "planning",
            canSendWhileGenerating: false,
            canSubmit:
              !uploadingImage &&
              (hasSendableChatQuoteContent(text, pendingQuotes) ||
                pendingAttachments.length > 0 ||
                pendingLinks.length > 0),
            justSentPulse,
            sendShortcut,
          }}
          onSend={() => void handleSend()}
          onStop={sending ? () => sendControllerRef.current?.abort() : undefined}
          inputNode={
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              onChange={(e) => void handleUploadFiles(e.target.files)}
              className="hidden"
            />
          }
          slots={{
            aboveShell: (
              <>
                {isGlobalCoordinatorStale && studioSettings?.modelPool && (
                  <div data-testid="global-coordinator-stale-bar" className="mb-2 w-full">
                    <div className="gs-stale-binding-bar">
                      <span data-testid="global-coordinator-stale-badge">
                        总控模型已移出我的模型 · 下轮自动回退
                      </span>
                      <button
                        type="button"
                        data-testid="global-coordinator-reset-auto"
                        onClick={() => {
                          if (!studioSettings?.modelPool) return;
                          void api
                            .updateStudioSettings({
                              dispatchSchemaVersion: 3,
                              modelPool: {
                                ...studioSettings.modelPool,
                                pinnedCoordinator: null,
                              },
                            })
                            .then((res) => {
                              if (res?.settings) setStudioSettingsSnapshot(res.settings);
                            })
                            .catch(() => undefined);
                        }}
                        className="font-medium text-[var(--gs-accent-text)] underline-offset-2 hover:underline"
                      >
                        切回自动
                      </button>
                    </div>
                  </div>
                )}
                {sendError && (
                  <div className="mb-1.5 px-1 text-[11px] gs-status-text-danger">
                    {sendError}
                  </div>
                )}
              </>
            ),
            attachments: {
              enabled: true,
              allowLinks: true,
              imageCount: pendingAttachments.length,
              maxImages: 4,
              linkCount: pendingLinks.length,
              maxLinks: COMPOSER_MAX_LINK_ATTACHMENTS,
              triggerTestId: "global-attach-trigger-btn",
              menuTestId: "global-attach-menu",
              imageItemTestId: "global-attach-image-item",
              linkItemTestId: "global-attach-link-item",
              linkFormTestId: "global-link-form",
              onPickFiles: () => fileInputRef.current?.click(),
              onAddLink: (link) =>
                setPendingLinks((prev) =>
                  [...prev, link].slice(0, COMPOSER_MAX_LINK_ATTACHMENTS),
                ),
              pendingNode: (
                <>
                  {selectedTargetIds.length > 0 && (
                    <div className="mb-2 flex flex-wrap items-center gap-1.5">
                      {selectedTargetIds.map((pid) => (
                        <span
                          key={pid}
                          title={`@${projectNameById.get(pid) ?? pid}`}
                          className="max-w-[180px] inline-flex items-center gap-1 rounded-[6px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2 py-0.5 text-[11px] font-medium text-[var(--foreground,var(--gs-text-secondary))]"
                        >
                          <span className="min-w-0 truncate">
                            @{projectNameById.get(pid) ?? pid}
                          </span>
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
                  <ComposerAttachmentBar
                    files={pendingAttachments.map((att) => ({
                      id: att.id,
                      name: att.name,
                      previewUrl: resolveMediaUrl(att.url),
                      isImage: true,
                      status: "ready" as const,
                    }))}
                    onRemoveFile={(id) =>
                      setPendingAttachments((prev) => prev.filter((item) => item.id !== id))
                    }
                    testIdPrefix="global"
                  />
                  <ComposerPendingLinksBar
                    testId="global-pending-links"
                    links={pendingLinks}
                    onRemove={(linkId) =>
                      setPendingLinks((prev) => prev.filter((item) => item.id !== linkId))
                    }
                  />
                  <ComposerPendingQuotesBar
                    testId="global-pending-quotes"
                    quotes={pendingQuotes}
                    onUpdateQuote={(quoteId, patch) =>
                      setPendingQuotes((prev) =>
                        prev.map((q) => (q.id === quoteId ? { ...q, ...patch } : q)),
                      )
                    }
                    onRemoveQuote={(quoteId) =>
                      setPendingQuotes((prev) => prev.filter((q) => q.id !== quoteId))
                    }
                    onClearAll={() => setPendingQuotes([])}
                    onLocateSource={handleJumpToQuotedSource}
                  />
                </>
              ),
            },
            mention: {
              label: "指定目标项目",
              hasSelection: selectedTargetIds.length > 0,
              selectedCount: selectedTargetIds.length,
              menuItemTestId: "global-chat-mention-trigger",
              onTrigger: () => undefined,
              multiSelect: {
                title: "选择目标项目（可多选）",
                emptyLabel: "暂无项目",
                selectedIds: selectedTargetIds,
                options: projects.map((p) => ({
                  id: p.id,
                  label: p.name,
                  meta: p.engineType.toUpperCase(),
                  testId: `global-mention-option-${p.id}`,
                })),
                onToggle: toggleTargetProject,
                onClear: () => setSelectedTargetIds([]),
                subviewTestId: "global-project-mention-popover",
              },
            },
            statusHint:
              !shouldShowStatusCard &&
              thread?.status &&
              ["working", "planning", "needs_you", "error"].includes(thread.status) ? (
                <span className="hidden min-w-0 items-center gap-1.5 truncate text-[11px] text-[var(--muted-foreground)] sm:inline-flex">
                  <StatusSignalIndicator
                    signal={resolveProjectDispatchSignal({
                      threadStatus: thread.status,
                    })}
                  />
                  <span className="truncate">
                    {thread.latestDigest || "通用调度运行中"}
                  </span>
                </span>
              ) : null,
          }}
        />
      </div>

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
