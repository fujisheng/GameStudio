import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  DISPATCH_MESSAGE_MAX_ATTACHMENTS,
  isBotMemberKind,
  isModelSelectedInPool,
  type BotProfile,
} from "@gamestudio/protocol";
import { StudioIcon } from "./icons";
import { MemberAvatar } from "./MemberAvatar";
import { AddMemberModal } from "./team/AddMemberModal";
import {
  formatCharterPreview,
  formatOrgRoleLabel,
} from "../lib/org-labels";
import { useBackOverlay } from "../lib/back-overlay-registry";
import { ComposerAttachmentBar } from "./chat/ComposerAttachmentBar";
import { ComposerPopoverAnchor } from "./chat/ComposerPopoverAnchor";
import { UnifiedChatComposer } from "./chat/UnifiedChatComposer";
import { ChatScrollToBottomButton } from "./ui/ChatScrollToBottomButton";
import { StudioHelpTip } from "./ui/StudioHelpTip";
import { StudioTooltip } from "./ui/StudioTooltip";
import { formatTimeShort } from "../lib/format";
import { CHAT_CANVAS_SCROLL_CLASS } from "../lib/chat-surface";
import {
  appendPendingChatQuote,
  buildDispatchMessageQuote,
  buildExplorePlanQuote,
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
import { useScrollFeather } from "../lib/use-scroll-feather";
import { UI_HELP_COPY } from "../lib/ui-help-copy";
import {
  ApiError,
  api,
  dispatchAttachmentUrl,
  extractChatQuotesFromPayload,
  hasSendableChatQuoteContent,
  type ChatInteractionMode,
  type ChatQuote,
  type CreativeReportCardPayload,
  type DispatchAttachment,
  type DispatchMessage,
  type DispatchMessagePagination,
  type ExplorePlan,
  type ProjectDispatchState,
  type ReportReviewConversionPayload,
  type StandingRuleProposal,
  type WorkerJob,
} from "../lib/api";
import { isExplorePlanConverted } from "@gamestudio/protocol";
import { buildGamePreviewHref } from "../lib/plugins";

const EMPTY_MESSAGES: DispatchMessage[] = [];
const EMPTY_JOBS: WorkerJob[] = [];
import {
  appendNewerMessages,
  buildClientPaginationMeta,
  buildClientSliceAroundMessage,
  buildOutlineFromMessages,
  DISPATCH_CHAT_PAGE_SIZE,
  isNearScrollBottom,
  mergeTailDispatchMessages,
  prependOlderMessages,
} from "../lib/chat-pagination";
import {
  classifyChatMessageSpacing,
  classifyTrailingBlockSpacing,
} from "../lib/chat-spacing";
import {
  buildActiveTurnWorkerChips,
  extractActiveL2ContractHint,
  filterVisibleDispatchMessages,
  resolveLatestActiveCapsuleId,
} from "../lib/chat-stream-cards";
import {
  DEFAULT_PLANNING_TIMEOUT_MS,
  DEFAULT_SEND_REQUEST_TIMEOUT_MS,
  deriveTurnExecutionStatus,
  hasMatchingPersistedUserMessage,
  isTimeoutErrorMessage,
  type PendingTurnRecord,
} from "../lib/dispatch-turn-status";
import { resolveOutcomeTargetJobId } from "../lib/inspector-focus";
import { getPrefersReducedMotion } from "../lib/motion";
import { triggerHapticFeedback } from "../lib/runtime";
import { useOptionalRightDockActions } from "../lib/right-dock/context";
import { useStudio } from "../lib/store";
import { extractDispatchStateSubviewSignals } from "../lib/sidebar-unread";
import {
  readCachedProjectDispatch,
  writeCachedProjectDispatch,
} from "../lib/workspace-snapshot";
import { CapabilityCuiPalette } from "./CapabilityCuiPalette";
import { ComposerPendingLinksBar } from "./composer/ComposerPendingLinksBar";
import {
  DISPATCH_IMAGE_ACCEPT,
  useComposerImages,
} from "../lib/use-composer-images";
import {
  COMPOSER_MAX_LINK_ATTACHMENTS,
  composeMessageTextWithLinks,
  type PendingLinkAttachment,
} from "../lib/composer-controls";
import { ChatOutlineNav } from "./ChatOutlineNav";
import {
  DecisionCardReplyControls,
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
import { ProjectCapabilitiesView } from "./ProjectCapabilitiesView";
import type {
  BoardBatchCleanupPayload,
  BoardDeleteOptions,
  BoardRestorePayload,
} from "./ProjectTaskKanbanBoard";
import {
  MessageReceiptBadge,
  TurnExecutionStatusCard,
} from "./TurnExecutionStatusCard";
import { lazyWithRetry } from "../lib/lazy-with-retry";

const ProjectKnowledgeBaseView = lazyWithRetry(() =>
  import("./ProjectKnowledgeBaseView").then((m) => ({
    default: m.ProjectKnowledgeBaseView,
  })),
);
const ProjectTaskReportsView = lazyWithRetry(() =>
  import("./ProjectTaskReportsView").then((m) => ({
    default: m.ProjectTaskReportsView,
  })),
);
const ProjectPreviewView = lazyWithRetry(() =>
  import("./ProjectPreviewView").then((m) => ({
    default: m.ProjectPreviewView,
  })),
);
const ProjectWorkerLiveSessionView = lazyWithRetry(() =>
  import("./ProjectWorkerLiveSessionView").then((m) => ({
    default: m.ProjectWorkerLiveSessionView,
  })),
);
import {
  type ProjectOrgMember,
  type WorkItem,
} from "@gamestudio/protocol";
const ProjectTaskKanbanBoard = lazyWithRetry(() =>
  import("./ProjectTaskKanbanBoard").then((m) => ({
    default: m.ProjectTaskKanbanBoard,
  })),
);
const ProjectTeamPanel = lazyWithRetry(() =>
  import("./team/ProjectTeamPanel").then((m) => ({
    default: m.ProjectTeamPanel,
  })),
);

export interface ProjectDispatcherChatViewProps {
  sendRequestTimeoutMs?: number;
  planningTimeoutMs?: number;
}

const STARTER_PROMPTS = [
  "梳理玩法策划案与核心数值",
  "检查进度并规划下一步计划",
  "生成试玩原型并安排 QA 验收",
] as const;

interface LightboxGalleryState {
  items: MediaLightboxItem[];
  index: number;
}

function extractMessageAttachments(msg: DispatchMessage): DispatchAttachment[] {
  const raw = msg.payload?.attachments;
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: DispatchAttachment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Partial<DispatchAttachment>;
    if (typeof obj.id !== "string" || !obj.id.trim()) continue;
    out.push({
      id: obj.id,
      projectId: typeof obj.projectId === "string" ? obj.projectId : msg.projectId,
      messageId: typeof obj.messageId === "string" ? obj.messageId : msg.id,
      name: typeof obj.name === "string" && obj.name.trim() ? obj.name : "image.png",
      mimeType: typeof obj.mimeType === "string" ? obj.mimeType : "image/png",
      sizeBytes: typeof obj.sizeBytes === "number" ? obj.sizeBytes : 0,
      isImage: obj.isImage !== false,
      url:
        typeof obj.url === "string" && obj.url.trim()
          ? obj.url
          : `/api/projects/${encodeURIComponent(msg.projectId)}/dispatch/attachments/${encodeURIComponent(obj.id)}`,
      createdAt: typeof obj.createdAt === "number" ? obj.createdAt : msg.createdAt,
    });
  }
  return out;
}

function detectDesktopViewport(): boolean {
  return typeof window !== "undefined" ? window.innerWidth >= 1024 : true;
}

function escapeCssAttributeValue(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, "\\$&");
}

export function ProjectDispatcherChatView({
  sendRequestTimeoutMs = DEFAULT_SEND_REQUEST_TIMEOUT_MS,
  planningTimeoutMs = DEFAULT_PLANNING_TIMEOUT_MS,
}: ProjectDispatcherChatViewProps = {}) {
  const rightDockActions = useOptionalRightDockActions();
  const {
    selectedProjectId,
    projects,
    skills,
    studioSettings,
    currentMemberId,
    orgFeatureFlags,
    workItemsVersionByProject,
    orgMembersVersionByProject,
    sendShortcut,
    dispatchVersionByProject,
    dagByProject,
    projectViewMode,
    setProjectViewMode,
    executionDrawerOpen,
    closeExecutionDrawer,
    openRightDockPane,
    openExecutionDrawer,
    focusedWorkerSessionJobId,
    openWorkerLiveSession,
    liveWorkerActivityByTicketId,
    setActiveCapabilityRun,
    openKnowledgeDoc,
    openTaskReport,
    openCreativeReport,
    openTaskInspector,
    openSettings,
    setProjectKnowledgeCount,
    reportProjectSubviewSignals,
    isProjectOutcomeUnread,
    reportCompletedJobsSnapshot,
    isCompletedJobUnread,
    markCompletedJobSeen,
    refreshAll,
    refreshProjectDag,
    refreshRuntimeAndDispatch,
    markDecisionResolved,
    queuedChatQuotesByProject,
    consumeQueuedProjectChatQuotes,
    can,
    loadingData,
    syncStatus,
    syncError,
    retrySyncNow,
    wsStatus,
  } = useStudio();

  const activeProject =
    selectedProjectId !== "all"
      ? projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null
      : projects[0] ?? null;

  const [state, setState] = useState<ProjectDispatchState | null>(null);
  const [workItems, setWorkItems] = useState<WorkItem[]>([]);
  const [projectMembers, setProjectMembers] = useState<ProjectOrgMember[]>([]);
  const [directorProfile, setDirectorProfile] = useState<BotProfile | null>(null);
  const [addBotOpen, setAddBotOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const directorMember = useMemo(
    () =>
      projectMembers.find((m) => m.enabled && m.orgRole === "director" && isBotMemberKind(m.kind)) ??
      projectMembers.find((m) => m.enabled && isBotMemberKind(m.kind)) ??
      null,
    [projectMembers],
  );
  const loadOrgBoardData = useCallback(async () => {
    const pid = activeProject?.id;
    if (!pid) return;
    try {
      const [wiRes, memRes] = await Promise.all([
        api.listWorkItems(pid),
        api.listProjectOrgMembers(pid),
      ]);
      setWorkItems(wiRes.items ?? []);
      setProjectMembers(memRes.members ?? []);
    } catch {
      // keep existing state on transient error
    }
  }, [activeProject?.id]);
  useEffect(() => {
    void loadOrgBoardData();
  }, [
    loadOrgBoardData,
    activeProject?.id ? workItemsVersionByProject?.[activeProject.id] : 0,
    activeProject?.id ? orgMembersVersionByProject?.[activeProject.id] : 0,
  ]);
  useEffect(() => {
    const pid = activeProject?.id;
    const mid = directorMember?.memberId;
    if (!pid || !mid) {
      setDirectorProfile(null);
      return;
    }
    let cancelled = false;
    void api
      .getMemberProfile(pid, mid)
      .then((res) => {
        if (!cancelled) setDirectorProfile(res.profile ?? null);
      })
      .catch(() => {
        if (!cancelled) setDirectorProfile(null);
      });
    return () => {
      cancelled = true;
    };
  }, [
    activeProject?.id,
    directorMember?.memberId,
    activeProject?.id ? orgMembersVersionByProject?.[activeProject.id] : 0,
  ]);
  const [error, setError] = useState<string | null>(null);
  const [draftByProject, setDraftByProject] = useState<Record<string, string>>(
    {},
  );
  const activeDraftKey = activeProject?.id ?? "__none__";
  const draftText = draftByProject[activeDraftKey] ?? "";
  const setDraftText = useCallback(
    (next: string | ((prev: string) => string)) => {
      const key = activeProjectIdRef.current ?? "__none__";
      setDraftByProject((prev) => {
        const cur = prev[key] ?? "";
        const resolved = typeof next === "function" ? next(cur) : next;
        if (resolved === cur) return prev;
        return { ...prev, [key]: resolved };
      });
    },
    [],
  );
  const [cuiPaletteOpen, setCuiPaletteOpen] = useState(false);
  const [chatMode, setChatMode] = useState<ChatInteractionMode>("auto");
  const [modePulse, setModePulse] = useState<ChatInteractionMode | null>(null);
  const prevChatModeRef = useRef<ChatInteractionMode>(chatMode);
  const modePulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [activeExplorePlan, setActiveExplorePlan] = useState<ExplorePlan | null>(
    null,
  );
  const [expandedLegacyExploreMsgIds, setExpandedLegacyExploreMsgIds] = useState<
    Record<string, boolean>
  >({});
  const [solidifiedProposalIds, setSolidifiedProposalIds] = useState<
    Record<string, boolean>
  >({});
  const [sending, setSending] = useState(false);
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
  const [lightboxState, setLightboxState] = useState<LightboxGalleryState | null>(
    null,
  );
  const [resolvingIds, setResolvingIds] = useState<Record<string, boolean>>({});
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>(
    {},
  );
  const [decisionErrors, setDecisionErrors] = useState<Record<string, string>>(
    {},
  );
  const [decisionLastFailed, setDecisionLastFailed] = useState<
    Record<string, DecisionReplySubmission>
  >({});
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [recoveringTurn, setRecoveringTurn] = useState(false);
  const [pendingTurnByProject, setPendingTurnByProject] = useState<
    Record<string, PendingTurnRecord>
  >({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [justSentPulse, setJustSentPulse] = useState(false);

  const [pagination, setPagination] =
    useState<DispatchMessagePagination | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadingNewer, setLoadingNewer] = useState(false);
  const [jumpingMessageId, setJumpingMessageId] = useState<string | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<
    string | null
  >(null);
  const [activeOutlineMessageId, setActiveOutlineMessageId] = useState<
    string | null
  >(null);
  const [isDesktopViewport, setIsDesktopViewport] = useState(
    detectDesktopViewport,
  );
  const [userToggledDesktopOutline, setUserToggledDesktopOutline] = useState<
    boolean | null
  >(null);
  const [outlineFilterQuery, setOutlineFilterQuery] = useState("");
  const [mobileOutlineOpen, setMobileOutlineOpen] = useState(false);
  useBackOverlay(
    mobileOutlineOpen,
    () => setMobileOutlineOpen(false),
    "chat-mobile-outline",
  );
  useBackOverlay(
    cuiPaletteOpen,
    () => setCuiPaletteOpen(false),
    "chat-cui-palette",
  );
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const { scrollRef: featherBoardScrollRef } = useScrollFeather<HTMLDivElement>();
  const messagesInnerRef = useRef<HTMLDivElement | null>(null);
  const loadedProjectIdRef = useRef<string | null>(null);
  const sendControllerRef = useRef<AbortController | null>(null);
  const sendPulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const mentionBtnRef = useRef<HTMLButtonElement | null>(null);
  const outlineBtnRef = useRef<HTMLButtonElement | null>(null);
  const modeHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevHintChatModeRef = useRef<ChatInteractionMode>(chatMode);
  const [transientModeHint, setTransientModeHint] =
    useState<ChatInteractionMode | null>(null);
  const [modeHintSeq, setModeHintSeq] = useState(0);
  useEffect(() => {
    if (prevHintChatModeRef.current === chatMode) return;
    prevHintChatModeRef.current = chatMode;
    if (modeHintTimerRef.current) {
      clearTimeout(modeHintTimerRef.current);
      modeHintTimerRef.current = null;
    }
    setTransientModeHint(chatMode);
    setModeHintSeq((seq) => seq + 1);
    modeHintTimerRef.current = setTimeout(() => {
      setTransientModeHint(null);
      modeHintTimerRef.current = null;
    }, 1400);
  }, [chatMode]);
  useEffect(() => {
    return () => {
      if (modeHintTimerRef.current) {
        clearTimeout(modeHintTimerRef.current);
      }
    };
  }, []);
  const activeProjectIdRef = useRef<string | null>(null);
  activeProjectIdRef.current = activeProject?.id ?? null;
  const requestSeqRef = useRef(0);
  const serverPaginatedRef = useRef(false);
  const fullClientMessagesRef = useRef<DispatchMessage[]>([]);
  const paginationRef = useRef<DispatchMessagePagination | null>(null);
  paginationRef.current = pagination;
  const pendingBottomPinRef = useRef(true);
  const hasInitialBottomPinnedRef = useRef(false);
  const isNearBottomRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const savedScrollByProjectRef = useRef<
    Record<string, { scrollTop: number; wasNearBottom: boolean }>
  >({});
  const pendingRestoreScrollTopRef = useRef<number | null>(null);
  const prevViewModeRef = useRef(projectViewMode);
  const prevScrollProjectIdRef = useRef<string | null>(null);
  const pendingPrependScrollRef = useRef<{
    prevScrollHeight: number;
    prevScrollTop: number;
  } | null>(null);
  const pendingJumpTargetRef = useRef<string | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const postSwitchObserverCleanupRef = useRef<(() => void) | null>(null);
  const scrollSpyRafRef = useRef<number | null>(null);
  const loadingOlderRef = useRef(false);
  const loadingNewerRef = useRef(false);

  useEffect(() => {
    const syncViewport = () => {
      setIsDesktopViewport(detectDesktopViewport());
    };
    syncViewport();
    window.addEventListener("resize", syncViewport);
    return () => {
      window.removeEventListener("resize", syncViewport);
    };
  }, []);

  useEffect(() => {
    if (prevChatModeRef.current === chatMode) return;
    prevChatModeRef.current = chatMode;
    if (modePulseTimerRef.current) {
      clearTimeout(modePulseTimerRef.current);
      modePulseTimerRef.current = null;
    }
    setModePulse(chatMode);
    modePulseTimerRef.current = setTimeout(() => {
      setModePulse(null);
      modePulseTimerRef.current = null;
    }, 560);
  }, [chatMode]);

  useEffect(() => {
    return () => {
      sendControllerRef.current?.abort();
      if (modePulseTimerRef.current) {
        clearTimeout(modePulseTimerRef.current);
      }
      if (sendPulseTimerRef.current) {
        clearTimeout(sendPulseTimerRef.current);
      }
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
      }
      if (scrollSpyRafRef.current !== null) {
        cancelAnimationFrame(scrollSpyRafRef.current);
      }
      postSwitchObserverCleanupRef.current?.();
    };
  }, []);

  const projectId = activeProject?.id ?? null;
  const {
    imageInputRef,
    pendingAttachments,
    setPendingAttachments,
    attachmentError,
    setAttachmentError,
    isDraggingImages,
    hasUploadingAttachments,
    hasFailedAttachments,
    readyAttachments,
    clearPendingAttachments,
    enqueueImageFiles,
    handleRemovePendingAttachment,
    handleRetryPendingAttachment,
    handleComposerPaste,
    handleComposerDragOver,
    handleComposerDragLeave,
    handleComposerDrop,
  } = useComposerImages(projectId, {
    maxImages: DISPATCH_MESSAGE_MAX_ATTACHMENTS,
  });
  const version = projectId ? dispatchVersionByProject[projectId] ?? 0 : 0;

  useLayoutEffect(() => {
    hasInitialBottomPinnedRef.current = false;
    pendingBottomPinRef.current = true;
    isNearBottomRef.current = true;
    lastScrollTopRef.current = 0;
    pendingPrependScrollRef.current = null;
    pendingJumpTargetRef.current = null;
    serverPaginatedRef.current = false;
    fullClientMessagesRef.current = [];
    setPagination(null);
    setHighlightedMessageId(null);
    setActiveOutlineMessageId(null);
    setShowScrollToBottom(false);
    setMobileOutlineOpen(false);
    setUserToggledDesktopOutline(null);
    setPendingQuotes([]);
    setInlineQuoteTarget(null);
    loadingOlderRef.current = false;
    loadingNewerRef.current = false;
    if (loadedProjectIdRef.current !== projectId) {
      const cached = projectId ? readCachedProjectDispatch(projectId) : null;
      if (cached) {
        // 先用本地缓存即时渲染避免闪烁或离线白屏，但不标记 loadedProjectIdRef，
        // 确保随后一次权威服务端拉取以 resetWindow=true 完整对齐最新窗口。
        setState(cached);
        setPagination(cached.messagePagination ?? null);
      } else {
        setState(null);
      }
    }
  }, [projectId]);

  useLayoutEffect(() => {
    const isChatSurface = projectViewMode === "chat" || projectViewMode === "comm";
    const wasChatSurface =
      prevViewModeRef.current === "chat" || prevViewModeRef.current === "comm";
    const switchedProject = prevScrollProjectIdRef.current !== projectId;
    const returnedFromSubview = !switchedProject && !wasChatSurface && isChatSurface;
    prevScrollProjectIdRef.current = projectId;
    prevViewModeRef.current = projectViewMode;

    if (isChatSurface) {
      if (returnedFromSubview && projectId) {
        const saved = savedScrollByProjectRef.current[projectId];
        if (saved && !saved.wasNearBottom) {
          pendingBottomPinRef.current = false;
          pendingRestoreScrollTopRef.current = saved.scrollTop;
          isNearBottomRef.current = false;
          setShowScrollToBottom(true);
          return;
        }
      }
      pendingRestoreScrollTopRef.current = null;
      pendingBottomPinRef.current = true;
      isNearBottomRef.current = true;
      setShowScrollToBottom(Boolean(paginationRef.current?.hasMoreNewer));
    }
  }, [projectId, projectViewMode]);

  const loadDispatch = useCallback(
    async (opts?: { resetWindow?: boolean }) => {
      if (!projectId) {
        loadedProjectIdRef.current = null;
        setState(null);
        setPagination(null);
        return;
      }
      const resetWindow =
        opts?.resetWindow ?? loadedProjectIdRef.current !== projectId;
      const reqSeq = ++requestSeqRef.current;
      if (loadedProjectIdRef.current !== projectId) {
        setLoading(true);
      }
      try {
        const [next] = await Promise.all([
          api.getProjectDispatch(projectId, {
            messageLimit: DISPATCH_CHAT_PAGE_SIZE,
          }),
          refreshProjectDag(projectId).catch(() => undefined),
        ]);
        if (requestSeqRef.current !== reqSeq) {
          return;
        }
        loadedProjectIdRef.current = projectId;
        const hasServerPagination = Boolean(next.messagePagination);
        serverPaginatedRef.current = hasServerPagination;

        if (hasServerPagination && next.messagePagination) {
          const serverPag = next.messagePagination;
          if (resetWindow) {
            pendingBottomPinRef.current = true;
            isNearBottomRef.current = true;
            setShowScrollToBottom(false);
            setState(next);
            setPagination(serverPag);
          } else {
            const reconcileOutsideTailDecisions = (
              list: DispatchMessage[],
              incoming: DispatchMessage[],
              authoritativePendingIds?: string[],
            ): DispatchMessage[] => {
              const incomingById = new Map(incoming.map((m) => [m.id, m]));
              const pendingIdSet = Array.isArray(authoritativePendingIds)
                ? new Set(authoritativePendingIds)
                : null;
              let changed = false;
              const nextList = list.map((m) => {
                const fresh = incomingById.get(m.id);
                if (fresh) {
                  if (fresh !== m) changed = true;
                  return fresh;
                }
                if (
                  pendingIdSet &&
                  m.kind === "decision_card" &&
                  m.status === "pending_decision" &&
                  !pendingIdSet.has(m.id)
                ) {
                  changed = true;
                  return {
                    ...m,
                    status: "superseded" as const,
                    resolvedAt: m.resolvedAt ?? Date.now(),
                    payload: {
                      ...m.payload,
                      supersededReason:
                        typeof m.payload.supersededReason === "string"
                          ? m.payload.supersededReason
                          : "已处理或结束",
                    },
                  };
                }
                return m;
              });
              return changed ? nextList : list;
            };

            const currentlyDetached = Boolean(
              paginationRef.current?.hasMoreNewer,
            );
            if (currentlyDetached) {
              setState((prev) =>
                prev && prev.thread.projectId === projectId
                  ? {
                      ...next,
                      messages: reconcileOutsideTailDecisions(
                        prev.messages,
                        next.messages,
                        next.pendingDecisionIds,
                      ),
                    }
                  : next,
              );
              setPagination((prev) =>
                prev
                  ? {
                      ...prev,
                      totalCount: serverPag.totalCount,
                    }
                  : serverPag,
              );
            } else {
              let appendedNewTail = false;
              let nextMergedPagination: DispatchMessagePagination = serverPag;
              setState((prev) => {
                if (!prev || prev.thread.projectId !== projectId) {
                  appendedNewTail = true;
                  return next;
                }
                const mergedRaw = mergeTailDispatchMessages(
                  prev.messages,
                  next.messages,
                );
                const merged = reconcileOutsideTailDecisions(
                  mergedRaw,
                  next.messages,
                  next.pendingDecisionIds,
                );
                if (merged.length > prev.messages.length) {
                  appendedNewTail = true;
                }
                const prevPag = paginationRef.current;
                const keptEarlierPrefix =
                  merged.length > next.messages.length &&
                  next.messages.length > 0 &&
                  merged[0]?.id !== next.messages[0]?.id;
                nextMergedPagination = keptEarlierPrefix
                  ? {
                      totalCount: serverPag.totalCount,
                      hasMoreOlder:
                        prevPag?.hasMoreOlder ?? serverPag.hasMoreOlder,
                      hasMoreNewer: false,
                      oldestCursor:
                        prevPag?.oldestCursor ?? serverPag.oldestCursor,
                      newestCursor: serverPag.newestCursor,
                    }
                  : serverPag;
                return {
                  ...next,
                  messages: merged,
                  messagePagination: nextMergedPagination,
                };
              });
              setPagination(nextMergedPagination);
              if (appendedNewTail && isNearBottomRef.current) {
                pendingBottomPinRef.current = true;
              }
            }
          }
        } else {
          // Client-side pagination fallback for mocks/servers without messagePagination
          const fullMsgs = next.messages;
          fullClientMessagesRef.current = fullMsgs;
          const outline =
            next.userMessageOutline ?? buildOutlineFromMessages(fullMsgs);
          if (resetWindow) {
            const tailSlice = fullMsgs.slice(-DISPATCH_CHAT_PAGE_SIZE);
            const clientPag = buildClientPaginationMeta(fullMsgs, tailSlice);
            pendingBottomPinRef.current = true;
            isNearBottomRef.current = true;
            setShowScrollToBottom(false);
            setState({
              ...next,
              messages: tailSlice,
              messagePagination: clientPag,
              userMessageOutline: outline,
            });
            setPagination(clientPag);
          } else {
            const currentlyDetached = Boolean(
              paginationRef.current?.hasMoreNewer,
            );
            if (currentlyDetached) {
              const fullById = new Map(fullMsgs.map((m) => [m.id, m]));
              setState((prev) =>
                prev && prev.thread.projectId === projectId
                  ? {
                      ...next,
                      messages: prev.messages.map(
                        (m) => fullById.get(m.id) ?? m,
                      ),
                      userMessageOutline: outline,
                    }
                  : {
                      ...next,
                      messages: fullMsgs.slice(-DISPATCH_CHAT_PAGE_SIZE),
                      userMessageOutline: outline,
                    },
              );
              setPagination((prev) =>
                prev ? { ...prev, totalCount: fullMsgs.length } : prev,
              );
            } else {
              const tailSlice = fullMsgs.slice(-DISPATCH_CHAT_PAGE_SIZE);
              let appendedNewTail = false;
              let nextClientPag = buildClientPaginationMeta(
                fullMsgs,
                tailSlice,
              );
              setState((prev) => {
                if (!prev || prev.thread.projectId !== projectId) {
                  appendedNewTail = true;
                  return {
                    ...next,
                    messages: tailSlice,
                    messagePagination: nextClientPag,
                    userMessageOutline: outline,
                  };
                }
                const merged = mergeTailDispatchMessages(
                  prev.messages,
                  tailSlice,
                );
                if (merged.length > prev.messages.length) {
                  appendedNewTail = true;
                }
                nextClientPag = buildClientPaginationMeta(fullMsgs, merged);
                return {
                  ...next,
                  messages: merged,
                  messagePagination: nextClientPag,
                  userMessageOutline: outline,
                };
              });
              setPagination(nextClientPag);
              if (appendedNewTail && isNearBottomRef.current) {
                pendingBottomPinRef.current = true;
              }
            }
          }
        }

        if (typeof next.knowledgeCount === "number") {
          setProjectKnowledgeCount(projectId, next.knowledgeCount);
        }
        if (typeof api.getProjectHarnessState === "function") {
          void api
            .getProjectHarnessState(projectId)
            .then((harnessRes) => {
              if (requestSeqRef.current === reqSeq) {
                const candidate = harnessRes?.activePlan ?? null;
                setActiveExplorePlan(
                  candidate && !isExplorePlanConverted(candidate) ? candidate : null,
                );
              }
            })
            .catch(() => undefined);
        }
        reportProjectSubviewSignals?.(
          projectId,
          extractDispatchStateSubviewSignals(next),
        );
        reportCompletedJobsSnapshot?.(projectId, next.jobs ?? []);
        writeCachedProjectDispatch(projectId, next);
        setLastUpdatedAt(Date.now());
        setError(null);
      } catch (err) {
        if (requestSeqRef.current !== reqSeq) {
          return;
        }
        setError(err instanceof Error ? err.message : "加载对话状态失败");
      } finally {
        if (requestSeqRef.current === reqSeq) {
          setLoading(false);
        }
      }
    },
    [
      projectId,
      refreshProjectDag,
      reportCompletedJobsSnapshot,
      reportProjectSubviewSignals,
      setProjectKnowledgeCount,
    ],
  );

  useEffect(() => {
    void loadDispatch({
      resetWindow: loadedProjectIdRef.current !== projectId,
    });
  }, [loadDispatch, projectId, version]);

  const hasActiveWork =
    state?.thread.status === "planning" ||
    state?.thread.status === "working" ||
    (state?.jobs ?? []).some((j) =>
      ["queued", "starting", "running", "needs_input"].includes(j.status),
    );
  const isDispatchPollingSubview =
    Boolean(focusedWorkerSessionJobId) ||
    projectViewMode === "chat" ||
    projectViewMode === "board" ||
    projectViewMode === "reports";
  const wsConnected = wsStatus === "connected";
  const refreshIntervalMs = wsConnected
    ? hasActiveWork
      ? 12_000
      : projectViewMode === "board"
        ? 15_000
        : 30_000
    : hasActiveWork
      ? 3000
      : projectViewMode === "board"
        ? 5000
        : 8000;

  useEffect(() => {
    if (!projectId || !autoRefresh || !isDispatchPollingSubview) {
      return;
    }
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) {
        return;
      }
      void loadDispatch({ resetWindow: false });
    }, refreshIntervalMs);
    return () => clearInterval(timer);
  }, [projectId, autoRefresh, isDispatchPollingSubview, refreshIntervalMs, loadDispatch]);

  const triggerMessageHighlight = useCallback((messageId: string) => {
    setHighlightedMessageId(messageId);
    setActiveOutlineMessageId(messageId);
    if (highlightTimerRef.current) {
      clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedMessageId((prev) => (prev === messageId ? null : prev));
      highlightTimerRef.current = null;
    }, 2200);
  }, []);

  const scrollMessageElementIntoView = useCallback(
    (messageId: string, preferredBehavior?: "auto" | "smooth") => {
      const container = scrollContainerRef.current;
      if (!container) {
        return false;
      }
      const selector = `[data-message-id="${escapeCssAttributeValue(messageId)}"]`;
      const target = container.querySelector(selector);
      if (!target) {
        return false;
      }
      pendingBottomPinRef.current = false;
      const behavior =
        preferredBehavior ?? (getPrefersReducedMotion() ? "auto" : "smooth");
      if (behavior === "auto" && container.clientHeight > 0) {
        const cRect = container.getBoundingClientRect();
        const tRect = target.getBoundingClientRect();
        if (cRect.height > 0 && tRect.height > 0) {
          const targetTopInContainer =
            tRect.top - cRect.top + container.scrollTop;
          const centeredTop = Math.max(
            0,
            targetTopInContainer -
              Math.max(0, (container.clientHeight - tRect.height) / 2),
          );
          container.scrollTop = centeredTop;
        } else {
          target.scrollIntoView?.({ behavior: "auto", block: "center" });
        }
      } else {
        target.scrollIntoView?.({ behavior, block: "center" });
      }
      lastScrollTopRef.current = container.scrollTop;
      const nearBottom = isNearScrollBottom(container);
      isNearBottomRef.current = nearBottom;
      setShowScrollToBottom(
        !nearBottom || Boolean(paginationRef.current?.hasMoreNewer),
      );
      triggerMessageHighlight(messageId);
      return true;
    },
    [triggerMessageHighlight],
  );

  const pinScrollContainerToBottom = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) {
      return;
    }
    container.scrollTop = container.scrollHeight;
    bottomRef.current?.scrollIntoView?.({
      behavior: "auto",
      block: "end",
    });
    hasInitialBottomPinnedRef.current = true;
    isNearBottomRef.current = true;
    lastScrollTopRef.current = container.scrollTop;
    setShowScrollToBottom(false);
  }, []);

  const schedulePostSwitchBottomGuard = useCallback(() => {
    postSwitchObserverCleanupRef.current?.();
    const container = scrollContainerRef.current;
    const inner = messagesInnerRef.current;
    if (!container || !inner || typeof ResizeObserver === "undefined") {
      return;
    }

    let active = true;
    const cancel = () => {
      if (!active) return;
      active = false;
      observer.disconnect();
      clearTimeout(timer);
      container.removeEventListener("wheel", cancel);
      container.removeEventListener("touchstart", cancel);
      container.removeEventListener("pointerdown", cancel);
      if (postSwitchObserverCleanupRef.current === cancel) {
        postSwitchObserverCleanupRef.current = null;
      }
    };

    const observer = new ResizeObserver(() => {
      if (!active) return;
      container.scrollTop = container.scrollHeight;
    });
    observer.observe(inner);
    container.addEventListener("wheel", cancel, { passive: true });
    container.addEventListener("touchstart", cancel, { passive: true });
    container.addEventListener("pointerdown", cancel, { passive: true });
    const timer = setTimeout(cancel, 350);
    postSwitchObserverCleanupRef.current = cancel;
  }, []);

  useLayoutEffect(() => {
    if (projectViewMode !== "chat" && projectViewMode !== "comm") {
      return;
    }
    const container = scrollContainerRef.current;
    if (!container) {
      return;
    }
    if (state && state.thread.projectId !== projectId) {
      return;
    }

    if (pendingJumpTargetRef.current) {
      const targetId = pendingJumpTargetRef.current;
      if (scrollMessageElementIntoView(targetId, "auto")) {
        pendingJumpTargetRef.current = null;
        return;
      }
    }

    if (pendingPrependScrollRef.current) {
      const { prevScrollHeight, prevScrollTop } =
        pendingPrependScrollRef.current;
      pendingPrependScrollRef.current = null;
      const delta = container.scrollHeight - prevScrollHeight;
      container.scrollTop = prevScrollTop + Math.max(0, delta);
      lastScrollTopRef.current = container.scrollTop;
      return;
    }

    if (pendingRestoreScrollTopRef.current !== null && !loading) {
      const targetTop = pendingRestoreScrollTopRef.current;
      pendingRestoreScrollTopRef.current = null;
      container.scrollTop = targetTop;
      lastScrollTopRef.current = container.scrollTop;
      return;
    }

    if (pendingBottomPinRef.current && !loading) {
      pendingBottomPinRef.current = false;
      pinScrollContainerToBottom();
      schedulePostSwitchBottomGuard();
    }
  }, [
    projectId,
    projectViewMode,
    loading,
    state,
    pinScrollContainerToBottom,
    schedulePostSwitchBottomGuard,
    scrollMessageElementIntoView,
  ]);

  useEffect(() => {
    if (
      (projectViewMode !== "chat" && projectViewMode !== "comm") ||
      !projectId ||
      !isNearBottomRef.current ||
      paginationRef.current?.hasMoreNewer
    ) {
      return;
    }
    const pendingTurn = pendingTurnByProject[projectId];
    if (!pendingTurn) {
      return;
    }
    pinScrollContainerToBottom();
  }, [
    projectId,
    projectViewMode,
    pendingTurnByProject,
    pinScrollContainerToBottom,
  ]);

  useEffect(() => {
    setPendingLinks([]);
    setLightboxState(null);
  }, [projectId]);

  const handleSendMessage = async (
    overrideText?: string,
    overrideAttachments?: DispatchAttachment[],
    overrideQuotes?: ChatQuote[],
    overrideMode?: ChatInteractionMode,
  ) => {
    const rawInput = overrideText ?? draftText;
    const isFromComposer =
      overrideText === undefined &&
      overrideAttachments === undefined &&
      overrideQuotes === undefined;
    const text = isFromComposer
      ? composeMessageTextWithLinks(rawInput, pendingLinks)
      : rawInput.trim();
    const attachmentsToSend = overrideAttachments ?? readyAttachments;
    const quotesToSend = overrideQuotes ?? (isFromComposer ? pendingQuotes : []);
    const modeToSend = overrideMode ?? (isFromComposer ? chatMode : undefined);

    if (
      !projectId ||
      (!hasSendableChatQuoteContent(text, quotesToSend) &&
        attachmentsToSend.length === 0) ||
      sending ||
      (isFromComposer && hasUploadingAttachments) ||
      state?.thread.status === "planning"
    ) {
      return;
    }

    if (isFromComposer && hasFailedAttachments) {
      setAttachmentError("存在上传失败的图片，请先点击重试或移除后再发送");
      return;
    }

    const clientId = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const sentAt = Date.now();
    const currentMessages = state?.messages ?? [];
    const baselineLatestMessageId =
      currentMessages.length > 0
        ? currentMessages[currentMessages.length - 1]!.id
        : null;

    if (isFromComposer) {
      setDraftText("");
      clearPendingAttachments();
      setPendingLinks([]);
      setPendingQuotes([]);
    }
    setSending(true);
    setError(null);
    setNowMs(sentAt);
    pendingBottomPinRef.current = true;
    isNearBottomRef.current = true;
    setJustSentPulse(true);
    if (sendPulseTimerRef.current) {
      clearTimeout(sendPulseTimerRef.current);
    }
    sendPulseTimerRef.current = setTimeout(() => {
      setJustSentPulse(false);
      sendPulseTimerRef.current = null;
    }, 320);

    setPendingTurnByProject((prev) => ({
      ...prev,
      [projectId]: {
        clientId,
        projectId,
        text,
        attachments: attachmentsToSend.length > 0 ? attachmentsToSend : undefined,
        quotes: quotesToSend.length > 0 ? quotesToSend : undefined,
        sentAt,
        deliveryState: "sending",
        confirmedMessageId: null,
        baselineLatestMessageId,
        errorMessage: null,
        completedAt: null,
      },
    }));
    void triggerHapticFeedback("light");

    sendControllerRef.current?.abort();
    const controller = new AbortController();
    sendControllerRef.current = controller;
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, sendRequestTimeoutMs);

    try {
      const sent = await api.sendDispatchMessage(projectId, text, {
        signal: controller.signal,
        ...(modeToSend ? { mode: modeToSend } : {}),
        ...(attachmentsToSend.length > 0
          ? { attachmentIds: attachmentsToSend.map((a) => a.id) }
          : {}),
        ...(quotesToSend.length > 0 ? { quotes: quotesToSend } : {}),
      });
      setPendingTurnByProject((prev) => {
        const cur = prev[projectId];
        if (!cur || cur.clientId !== clientId) {
          return prev;
        }
        return {
          ...prev,
          [projectId]: {
            ...cur,
            deliveryState: "accepted",
            confirmedMessageId: sent.userMessage.id,
          },
        };
      });
      const wasDetached = Boolean(paginationRef.current?.hasMoreNewer);
      setState((prev) => {
        if (!prev || prev.thread.projectId !== projectId) {
          return prev;
        }
        if (wasDetached) {
          return prev;
        }
        const exists = prev.messages.some((m) => m.id === sent.userMessage.id);
        return {
          ...prev,
          thread: sent.thread,
          messages: exists ? prev.messages : [...prev.messages, sent.userMessage],
        };
      });
      await loadDispatch({ resetWindow: wasDetached });
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : "发送消息失败";
      const isAbortOrTimeout =
        timedOut ||
        controller.signal.aborted ||
        (err instanceof Error && err.name === "AbortError") ||
        isTimeoutErrorMessage(rawMsg);
      const errorMessage = isAbortOrTimeout
        ? "发送请求超时，未在预期时间内收到总控签收"
        : rawMsg;
      const failedAt = Date.now();
      setPendingTurnByProject((prev) => {
        const cur = prev[projectId];
        if (!cur || cur.clientId !== clientId) {
          return prev;
        }
        return {
          ...prev,
          [projectId]: {
            ...cur,
            deliveryState: isAbortOrTimeout ? "timeout" : "failed",
            errorMessage,
            completedAt: failedAt,
          },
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

  const handleResolveDecision = async (
    msg: DispatchMessage,
    submission: DecisionReplySubmission,
  ) => {
    if (!projectId || resolvingIds[msg.id]) {
      return;
    }
    const trimmedChoice = submission.choice?.trim() || undefined;
    const trimmedFreeText = submission.freeText?.trim() || undefined;
    if (!trimmedChoice && !trimmedFreeText) {
      return;
    }
    setResolvingIds((prev) => ({ ...prev, [msg.id]: true }));
    setError(null);
    setDecisionErrors((prev) => {
      if (!(msg.id in prev)) return prev;
      const next = { ...prev };
      delete next[msg.id];
      return next;
    });
    try {
      const res = await api.resolveDispatchDecision(projectId, msg.id, {
        choice: trimmedChoice,
        freeText: trimmedFreeText,
      });
      const updatedMsg: DispatchMessage =
        res?.message && res.message.id === msg.id
          ? res.message
          : {
              ...msg,
              status: "resolved",
              decisionChoice:
                trimmedChoice && trimmedFreeText
                  ? `${trimmedChoice}（${trimmedFreeText}）`
                  : trimmedChoice ?? trimmedFreeText ?? msg.decisionChoice,
              resolvedAt: Date.now(),
            };
      fullClientMessagesRef.current = fullClientMessagesRef.current.map((m) =>
        m.id === msg.id ? updatedMsg : m,
      );
      setState((prev) => {
        if (!prev || prev.thread.projectId !== projectId) {
          return prev;
        }
        const nextState: ProjectDispatchState = {
          ...prev,
          thread: res?.thread ?? prev.thread,
          messages: prev.messages.map((m) =>
            m.id === msg.id ? updatedMsg : m,
          ),
          ...(Array.isArray(prev.pendingDecisionIds)
            ? {
                pendingDecisionIds: prev.pendingDecisionIds.filter(
                  (id) => id !== msg.id,
                ),
              }
            : {}),
        };
        writeCachedProjectDispatch(projectId, nextState);
        return nextState;
      });
      setDecisionNotes((prev) => {
        if (!(msg.id in prev)) return prev;
        const next = { ...prev };
        delete next[msg.id];
        return next;
      });
      setDecisionLastFailed((prev) => {
        if (!(msg.id in prev)) return prev;
        const next = { ...prev };
        delete next[msg.id];
        return next;
      });
      markDecisionResolved(projectId, msg.id, updatedMsg, res?.thread ?? null);
      void triggerHapticFeedback("success");
      await Promise.all([loadDispatch(), refreshRuntimeAndDispatch()]);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "提交确认失败";
      setDecisionErrors((prev) => ({ ...prev, [msg.id]: errMsg }));
      setDecisionLastFailed((prev) => ({
        ...prev,
        [msg.id]: { choice: trimmedChoice, freeText: trimmedFreeText },
      }));
      void triggerHapticFeedback("warning");
    } finally {
      setResolvingIds((prev) => {
        if (!(msg.id in prev)) return prev;
        const next = { ...prev };
        delete next[msg.id];
        return next;
      });
    }
  };

  const handleRetryDecision = async (msg: DispatchMessage) => {
    const failed = decisionLastFailed[msg.id];
    const currentText = decisionNotes[msg.id]?.trim() || undefined;
    await handleResolveDecision(msg, {
      choice: failed?.choice,
      freeText: currentText ?? failed?.freeText,
    });
  };

  const thread = state?.thread;
  const messages = state?.messages ?? EMPTY_MESSAGES;
  const { scrollRef: featherChatScrollRef } = useScrollFeather(scrollContainerRef, [
    messages.length,
    loading,
  ]);
  const rawJobs = state?.jobs ?? EMPTY_JOBS;
  const jobs = useMemo(
    () =>
      rawJobs.map((job) => {
        const isLive =
          job.status === "queued" ||
          job.status === "starting" ||
          job.status === "running" ||
          job.status === "needs_input";
        if (!isLive) return job;
        const snap = liveWorkerActivityByTicketId[job.id];
        if (!snap || snap.projectId !== job.projectId) return job;
        if (
          job.liveActivity &&
          job.liveActivity.lastEventAt > snap.activity.lastEventAt
        ) {
          return job;
        }
        return {
          ...job,
          liveActivity: snap.activity,
        };
      }),
    [rawJobs, liveWorkerActivityByTicketId],
  );
  const visibleMessages = useMemo(
    () => filterVisibleDispatchMessages(messages),
    [messages],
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
    for (const m of visibleMessages) {
      for (const q of extractChatQuotesFromPayload(m.payload)) {
        if (q.scope === "selection") out.push(q);
      }
    }
    return out;
  }, [visibleMessages]);
  useChatQuoteHighlights(
    messagesInnerRef,
    draftSelectionQuotes,
    referencedSelectionQuotes,
    `${projectId ?? ""}:${visibleMessages.length}:${pendingQuotes.length}`,
  );
  const lastVisibleMessage =
    visibleMessages.length > 0
      ? visibleMessages[visibleMessages.length - 1]!
      : null;
  const activeTurnWorkers = useMemo(
    () =>
      buildActiveTurnWorkerChips(
        jobs,
        messages,
        studioSettings?.workerAgent,
      ),
    [jobs, messages, studioSettings?.workerAgent],
  );
  const latestActiveCapsuleId = useMemo(
    () => resolveLatestActiveCapsuleId(jobs, messages),
    [jobs, messages],
  );
  const activeL2ContractHint = useMemo(
    () => extractActiveL2ContractHint(activeTurnWorkers),
    [activeTurnWorkers],
  );
  const outlineItems = useMemo(
    () => state?.userMessageOutline ?? buildOutlineFromMessages(messages),
    [state?.userMessageOutline, messages],
  );
  const orderedOutlineItems = useMemo(
    () => [...outlineItems].reverse(),
    [outlineItems],
  );
  const filteredOutlineItems = useMemo(() => {
    const trimmed = outlineFilterQuery.trim().toLowerCase();
    if (!trimmed) return orderedOutlineItems;
    return orderedOutlineItems.filter(
      (item) =>
        item.preview.toLowerCase().includes(trimmed) ||
        String(item.turnIndex).includes(trimmed),
    );
  }, [orderedOutlineItems, outlineFilterQuery]);
  const loadedMessageIds = useMemo(
    () => new Set(messages.map((m) => m.id)),
    [messages],
  );
  const isDetachedHistory = Boolean(pagination?.hasMoreNewer);
  const desktopOutlineExpanded = userToggledDesktopOutline ?? false;

  useEffect(() => {
    if (executionDrawerOpen) {
      setMobileOutlineOpen(false);
      setUserToggledDesktopOutline(false);
    }
  }, [executionDrawerOpen]);
  const remainingOlderCount =
    pagination &&
    pagination.totalCount > messages.length &&
    !pagination.hasMoreNewer
      ? pagination.totalCount - messages.length
      : null;
  const dagTasks = projectId ? dagByProject[projectId]?.tasks ?? [] : [];
  const activeAgent =
    thread?.effectiveDispatcherAgent ??
    thread?.dispatcherAgent ??
    studioSettings?.dispatcherAgent ??
    "opencode2";
  const effectiveDispatcherModelLabel =
    thread?.effectiveDispatcherModelLabel ??
    (thread?.dispatcherModel?.trim() ||
      studioSettings?.dispatcherModel?.trim() ||
      "默认模型");
  const isProjectCoordinatorStale = Boolean(
    studioSettings?.dispatchSchemaVersion === 3 &&
      studioSettings?.modelPool &&
      thread?.dispatcherAgent &&
      thread?.dispatcherModel &&
      !isModelSelectedInPool(
        studioSettings.modelPool,
        thread.dispatcherAgent,
        thread.dispatcherModel,
      ),
  );

  const activePendingTurn = projectId
    ? (pendingTurnByProject[projectId] ?? null)
    : null;
  const persistedTrackedUserMsg = hasMatchingPersistedUserMessage(
    messages,
    activePendingTurn,
  );
  const suppressSeenOutcomeCard = Boolean(
    activeProject &&
      !activePendingTurn &&
      thread?.status === "new_outcome" &&
      !(isProjectOutcomeUnread?.(activeProject.id) ?? false),
  );
  const derivedStatus = activeProject
    ? deriveTurnExecutionStatus({
        thread,
        messages,
        jobs,
        pendingTurn: activePendingTurn,
        nowMs,
        planningTimeoutMs,
        activeAgent,
        effectiveModelLabel: effectiveDispatcherModelLabel,
        suppressSeenOutcomeCard,
      })
    : null;

  // Refresh wall clock once when entering an active stage so initial elapsedMs is not stale from mount
  const activeTurnStage =
    derivedStatus?.stage === "received" ||
    derivedStatus?.stage === "planning" ||
    derivedStatus?.stage === "working"
      ? derivedStatus.stage
      : null;

  useEffect(() => {
    if (!activeTurnStage) {
      return;
    }
    setNowMs(Date.now());
  }, [activeTurnStage, activePendingTurn?.clientId]);

  // Elapsed seconds tick inside TurnExecutionStatusCard; parent only wakes once when planning timeout expires
  const needsPlanningTimeoutCheck =
    derivedStatus?.stage === "planning" &&
    Number.isFinite(planningTimeoutMs) &&
    planningTimeoutMs > 0;

  useEffect(() => {
    if (!needsPlanningTimeoutCheck || !derivedStatus) {
      return;
    }
    const remainingMs = Math.max(250, planningTimeoutMs - derivedStatus.elapsedMs + 50);
    const timer = setTimeout(() => {
      setNowMs(Date.now());
    }, remainingMs);
    return () => clearTimeout(timer);
  }, [needsPlanningTimeoutCheck, planningTimeoutMs, derivedStatus?.stage, derivedStatus?.elapsedMs]);

  useEffect(() => {
    if (
      projectId &&
      activePendingTurn &&
      activePendingTurn.completedAt === null &&
      derivedStatus?.stage === "completed"
    ) {
      const finishedAt = Date.now();
      setPendingTurnByProject((prev) => {
        const cur = prev[projectId];
        if (
          !cur ||
          cur.clientId !== activePendingTurn.clientId ||
          cur.completedAt !== null
        ) {
          return prev;
        }
        return {
          ...prev,
          [projectId]: { ...cur, completedAt: finishedAt },
        };
      });
    }
  }, [projectId, activePendingTurn, derivedStatus?.stage]);

  const handleLoadOlder = useCallback(async () => {
    if (
      !projectId ||
      loadingOlderRef.current ||
      loadingOlder ||
      !paginationRef.current?.hasMoreOlder
    ) {
      return;
    }
    const scrollEl = scrollContainerRef.current;
    const snapshot = scrollEl
      ? {
          prevScrollHeight: scrollEl.scrollHeight,
          prevScrollTop: scrollEl.scrollTop,
        }
      : null;

    if (!serverPaginatedRef.current) {
      const all = fullClientMessagesRef.current;
      const firstId = state?.messages[0]?.id;
      const firstIdx = firstId ? all.findIndex((m) => m.id === firstId) : -1;
      if (firstIdx <= 0) {
        return;
      }
      const start = Math.max(0, firstIdx - DISPATCH_CHAT_PAGE_SIZE);
      const olderSlice = all.slice(start, firstIdx);
      pendingPrependScrollRef.current = snapshot;
      let nextClientPag: DispatchMessagePagination | null = null;
      setState((prev) => {
        if (!prev || prev.thread.projectId !== projectId) {
          return prev;
        }
        const combined = prependOlderMessages(prev.messages, olderSlice);
        nextClientPag = buildClientPaginationMeta(all, combined);
        return {
          ...prev,
          messages: combined,
          messagePagination: nextClientPag,
        };
      });
      if (nextClientPag) {
        setPagination(nextClientPag);
      }
      return;
    }

    const cursor =
      paginationRef.current.oldestCursor ?? state?.messages[0]?.id ?? null;
    if (!cursor) {
      return;
    }
    const reqSeq = requestSeqRef.current;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    try {
      const page = await api.listDispatchMessages(projectId, {
        beforeCursor: cursor,
        limit: DISPATCH_CHAT_PAGE_SIZE,
      });
      if (requestSeqRef.current !== reqSeq) {
        return;
      }
      const curScroll = scrollContainerRef.current;
      pendingPrependScrollRef.current = curScroll
        ? {
            prevScrollHeight: curScroll.scrollHeight,
            prevScrollTop: curScroll.scrollTop,
          }
        : snapshot;
      const prevPag = paginationRef.current;
      const nextPag: DispatchMessagePagination = {
        totalCount: page.pagination.totalCount,
        hasMoreOlder: page.pagination.hasMoreOlder,
        hasMoreNewer: prevPag?.hasMoreNewer ?? false,
        oldestCursor: page.pagination.oldestCursor,
        newestCursor: prevPag?.newestCursor ?? page.pagination.newestCursor,
      };
      setState((prev) => {
        if (!prev || prev.thread.projectId !== projectId) {
          return prev;
        }
        return {
          ...prev,
          messages: prependOlderMessages(prev.messages, page.messages),
          messagePagination: nextPag,
        };
      });
      setPagination(nextPag);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载更早消息失败");
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  }, [projectId, loadingOlder, state?.messages]);

  const handleLoadNewer = useCallback(async () => {
    if (
      !projectId ||
      loadingNewerRef.current ||
      loadingNewer ||
      !paginationRef.current?.hasMoreNewer
    ) {
      return;
    }

    if (!serverPaginatedRef.current) {
      const all = fullClientMessagesRef.current;
      const lastId = state?.messages[state.messages.length - 1]?.id;
      const lastIdx = lastId ? all.findIndex((m) => m.id === lastId) : -1;
      if (lastIdx < 0 || lastIdx >= all.length - 1) {
        return;
      }
      const newerSlice = all.slice(
        lastIdx + 1,
        lastIdx + 1 + DISPATCH_CHAT_PAGE_SIZE,
      );
      let nextClientPag: DispatchMessagePagination | null = null;
      setState((prev) => {
        if (!prev || prev.thread.projectId !== projectId) {
          return prev;
        }
        const combined = appendNewerMessages(prev.messages, newerSlice);
        nextClientPag = buildClientPaginationMeta(all, combined);
        return {
          ...prev,
          messages: combined,
          messagePagination: nextClientPag,
        };
      });
      if (nextClientPag) {
        setPagination(nextClientPag);
      }
      return;
    }

    const cursor =
      paginationRef.current.newestCursor ??
      state?.messages[state.messages.length - 1]?.id ??
      null;
    if (!cursor) {
      return;
    }
    const reqSeq = requestSeqRef.current;
    loadingNewerRef.current = true;
    setLoadingNewer(true);
    try {
      const page = await api.listDispatchMessages(projectId, {
        afterCursor: cursor,
        limit: DISPATCH_CHAT_PAGE_SIZE,
      });
      if (requestSeqRef.current !== reqSeq) {
        return;
      }
      const prevPag = paginationRef.current;
      const nextPag: DispatchMessagePagination = {
        totalCount: page.pagination.totalCount,
        hasMoreOlder: prevPag?.hasMoreOlder ?? true,
        hasMoreNewer: page.pagination.hasMoreNewer,
        oldestCursor: prevPag?.oldestCursor ?? page.pagination.oldestCursor,
        newestCursor: page.pagination.newestCursor,
      };
      setState((prev) => {
        if (!prev || prev.thread.projectId !== projectId) {
          return prev;
        }
        return {
          ...prev,
          messages: appendNewerMessages(prev.messages, page.messages),
          messagePagination: nextPag,
        };
      });
      setPagination(nextPag);
      if (!nextPag.hasMoreNewer) {
        setShowScrollToBottom(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载较新消息失败");
    } finally {
      loadingNewerRef.current = false;
      setLoadingNewer(false);
    }
  }, [projectId, loadingNewer, state?.messages]);

  const handleJumpToLatest = useCallback(async () => {
    if (!projectId) {
      return;
    }
    if (!paginationRef.current?.hasMoreNewer) {
      pinScrollContainerToBottom();
      return;
    }
    pendingBottomPinRef.current = true;
    isNearBottomRef.current = true;
    if (!serverPaginatedRef.current && fullClientMessagesRef.current.length > 0) {
      const all = fullClientMessagesRef.current;
      const tailSlice = all.slice(-DISPATCH_CHAT_PAGE_SIZE);
      const clientPag = buildClientPaginationMeta(all, tailSlice);
      setState((prev) =>
        prev
          ? {
              ...prev,
              messages: tailSlice,
              messagePagination: clientPag,
            }
          : prev,
      );
      setPagination(clientPag);
      setShowScrollToBottom(false);
      return;
    }
    await loadDispatch({ resetWindow: true });
  }, [projectId, loadDispatch, pinScrollContainerToBottom]);

  const handleSelectOutlineMessage = useCallback(
    async (messageId: string) => {
      if (!projectId) {
        return;
      }
      if (loadedMessageIds.has(messageId)) {
        scrollMessageElementIntoView(messageId);
        if (!isDesktopViewport) {
          setMobileOutlineOpen(false);
        }
        return;
      }

      setJumpingMessageId(messageId);
      setError(null);
      try {
        if (!serverPaginatedRef.current) {
          const sliced = buildClientSliceAroundMessage(
            fullClientMessagesRef.current,
            messageId,
            DISPATCH_CHAT_PAGE_SIZE,
          );
          if (!sliced.targetFound) {
            setError("未在会话历史中找到该条消息");
            return;
          }
          pendingJumpTargetRef.current = messageId;
          pendingBottomPinRef.current = false;
          isNearBottomRef.current = !sliced.pagination.hasMoreNewer;
          setShowScrollToBottom(sliced.pagination.hasMoreNewer);
          setState((prev) =>
            prev
              ? {
                  ...prev,
                  messages: sliced.messages,
                  messagePagination: sliced.pagination,
                }
              : prev,
          );
          setPagination(sliced.pagination);
          if (!isDesktopViewport) {
            setMobileOutlineOpen(false);
          }
          return;
        }

        const reqSeq = requestSeqRef.current;
        const page = await api.listDispatchMessages(projectId, {
          aroundMessageId: messageId,
          limit: DISPATCH_CHAT_PAGE_SIZE,
        });
        if (requestSeqRef.current !== reqSeq) {
          return;
        }
        if (page.targetFound === false || page.messages.length === 0) {
          setError("未在会话历史中找到该条消息");
          return;
        }
        pendingJumpTargetRef.current = messageId;
        pendingBottomPinRef.current = false;
        isNearBottomRef.current = !page.pagination.hasMoreNewer;
        setShowScrollToBottom(page.pagination.hasMoreNewer);
        setState((prev) =>
          prev
            ? {
                ...prev,
                messages: page.messages,
                messagePagination: page.pagination,
              }
            : prev,
        );
        setPagination(page.pagination);
        if (!isDesktopViewport) {
          setMobileOutlineOpen(false);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "定位历史消息失败");
      } finally {
        setJumpingMessageId(null);
      }
    },
    [
      projectId,
      loadedMessageIds,
      isDesktopViewport,
      scrollMessageElementIntoView,
    ],
  );

  const handleStageQuote = useCallback((quote: ChatQuote) => {
    setPendingQuotes((prev) => appendPendingChatQuote(prev, quote));
    textareaRef.current?.focus();
  }, []);

  // 从报告、Wiki 或右侧停靠栏注入的待发引用自动入栏并聚焦输入框
  const queuedForProject = activeProject?.id
    ? queuedChatQuotesByProject?.[activeProject.id]
    : undefined;
  useEffect(() => {
    if (!activeProject?.id || !queuedForProject?.length || !consumeQueuedProjectChatQuotes) {
      return;
    }
    const items = consumeQueuedProjectChatQuotes(activeProject.id);
    if (items.length === 0) return;
    setPendingQuotes((prev) => {
      let next = prev;
      for (const item of items) {
        next = appendPendingChatQuote(next, item);
      }
      return next;
    });
    const timer = setTimeout(() => textareaRef.current?.focus(), 20);
    return () => clearTimeout(timer);
  }, [activeProject?.id, queuedForProject, consumeQueuedProjectChatQuotes]);

  const handleOpenInlineQuote = useCallback((quote: ChatQuote) => {
    setInlineQuoteTarget(quote);
  }, []);

  const handleSendInlineQuote = async (updatedQuote: ChatQuote) => {
    setInlineQuoteTarget(null);
    const nextMode: ChatInteractionMode =
      updatedQuote.intent === "note" ? "explore" : "auto";
    await handleSendMessage("", undefined, [updatedQuote], nextMode);
  };

  const openChatTargetContextMenu = useCallback(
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
        messagesInnerRef.current,
        sel,
        "project_dispatch",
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
        openTaskReport?.(
          quote.targetId,
          quote.meta?.projectId || projectId || undefined,
          { target: "right_dock" },
        );
        return;
      }
      if (quote.targetKind === "wiki_doc") {
        openKnowledgeDoc?.(
          quote.targetId,
          quote.meta?.projectId || projectId || undefined,
          { target: "right_dock" },
        );
        return;
      }
      if (quote.targetKind === "process_artifact") {
        if (quote.meta?.sourceTaskId) {
          openTaskReport?.(
            quote.meta.sourceTaskId,
            quote.meta?.projectId || projectId || undefined,
            { target: "right_dock" },
          );
        } else {
          openKnowledgeDoc?.(
            quote.targetId,
            quote.meta?.projectId || projectId || undefined,
            { target: "right_dock" },
          );
        }
        return;
      }
      if (
        quote.targetKind === "status_card" ||
        quote.targetKind === "worker_card" ||
        quote.targetKind === "explore_plan"
      ) {
        const container = scrollContainerRef.current;
        const target = container?.querySelector(
          `[data-quote-target-id="${escapeCssAttributeValue(quote.targetId)}"]`,
        ) as HTMLElement | null;
        if (target) {
          target.scrollIntoView?.({
            behavior: getPrefersReducedMotion() ? "auto" : "smooth",
            block: "center",
          });
          target.classList.add("gs-annotation-flash");
          setTimeout(() => target.classList.remove("gs-annotation-flash"), 1600);
          return;
        }
      }
      void handleSelectOutlineMessage(quote.targetId);
    },
    [handleSelectOutlineMessage, openKnowledgeDoc, openTaskReport, projectId],
  );

  const updateScrollSpyActiveUser = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) {
      return;
    }
    const containerRect = container.getBoundingClientRect();
    if (containerRect.height <= 0) {
      return;
    }
    const userNodes = container.querySelectorAll<HTMLElement>(
      '[data-message-role="user"][data-message-id]',
    );
    if (userNodes.length === 0) {
      return;
    }
    const anchorY = containerRect.top + containerRect.height * 0.42;
    let bestId: string | null = null;
    for (const node of userNodes) {
      const rect = node.getBoundingClientRect();
      if (rect.top <= anchorY) {
        bestId = node.getAttribute("data-message-id");
      } else if (!bestId) {
        bestId = node.getAttribute("data-message-id");
        break;
      } else {
        break;
      }
    }
    if (bestId) {
      setActiveOutlineMessageId(bestId);
    }
  }, []);

  const handleScrollContainerScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) {
      return;
    }
    const nearBottom = isNearScrollBottom(el);
    isNearBottomRef.current = nearBottom;
    if (activeProjectIdRef.current) {
      savedScrollByProjectRef.current[activeProjectIdRef.current] = {
        scrollTop: el.scrollTop,
        wasNearBottom: nearBottom,
      };
    }
    setShowScrollToBottom(
      !nearBottom || Boolean(paginationRef.current?.hasMoreNewer),
    );

    const isScrollingUp = el.scrollTop < lastScrollTopRef.current;
    if (
      hasInitialBottomPinnedRef.current &&
      !loadingOlderRef.current &&
      !loadingOlder &&
      paginationRef.current?.hasMoreOlder &&
      el.scrollHeight > el.clientHeight + 80 &&
      el.scrollTop <= 60 &&
      isScrollingUp
    ) {
      void handleLoadOlder();
    }
    lastScrollTopRef.current = el.scrollTop;

    if (typeof requestAnimationFrame === "function") {
      if (scrollSpyRafRef.current !== null) {
        cancelAnimationFrame(scrollSpyRafRef.current);
      }
      scrollSpyRafRef.current = requestAnimationFrame(() => {
        scrollSpyRafRef.current = null;
        updateScrollSpyActiveUser();
      });
    }
  }, [loadingOlder, handleLoadOlder, updateScrollSpyActiveUser]);

  if (!activeProject) {
    if (loadingData && projects.length === 0) {
      return (
        <div
          data-testid="project-dispatcher-chat-view"
          className="flex flex-1 min-h-0 items-center justify-center p-6 text-xs gs-text-muted gap-2"
        >
          <StudioIcon name="loader" size="md" spin />
          <span>正在恢复项目与会话数据…</span>
        </div>
      );
    }
    if (syncStatus === "error" && projects.length === 0) {
      return (
        <div
          data-testid="project-dispatcher-chat-view"
          className="flex flex-1 min-h-0 items-center justify-center p-6"
        >
          <div
            data-testid="projects-sync-error-state"
            className="gs-surface-subtle w-full max-w-md rounded-2xl p-6 text-center space-y-4"
          >
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--gs-warning-soft)] border border-[var(--gs-warning-border)] gs-status-text-warning">
              <StudioIcon name="alert-triangle" size="lg" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold text-[var(--gs-text)]">
                暂未同步到项目数据
              </h3>
              <p className="text-xs gs-text-muted leading-relaxed">
                {syncError || "与控制面的连接暂时中断，网络恢复后将自动重连并同步。"}
              </p>
            </div>
            <button
              type="button"
              data-testid="projects-sync-retry-button"
              onClick={() => void retrySyncNow()}
              className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition"
            >
              <StudioIcon name="refresh" size="sm" />
              <span>重新连接并同步</span>
            </button>
          </div>
        </div>
      );
    }
    return (
      <div
        data-testid="project-dispatcher-chat-view"
        className="flex flex-1 min-h-0 items-center justify-center p-6"
      >
        <div
          data-testid="project-chat-empty-state"
          className="w-full max-w-md text-center space-y-3"
        >
          <div className="mx-auto flex h-11 w-11 items-center justify-center gs-brand-mark">
            <StudioIcon name="brand-mark" size="2xl" weight="bold" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-[var(--gs-text-strong)]">
              {projects.length === 0 ? "尚未添加项目" : "选择一个项目开始对话"}
            </h2>
            <p className="text-[13px] gs-text-muted leading-relaxed">
              {projects.length === 0
                ? can?.("project_manage") !== false
                  ? "点击左侧「我的项目」旁的「+」新建或导入项目工作区。"
                  : "当前账号暂无可访问项目，请联系管理员授权。"
                : "从左侧「我的项目」列表选择项目即可开始总控对话。"}
            </p>
          </div>
        </div>
      </div>
    );
  }

  const handleStopJob = async (jobId: string) => {
    if (!projectId) {
      return;
    }
    try {
      await api.stopDispatchWorker(projectId, jobId);
      await loadDispatch();
    } catch (err) {
      setError(err instanceof Error ? err.message : "停止任务失败");
    }
  };

  const handleRetryJob = async (
    jobId: string,
    mode: "incremental" | "escalate_t3" | "rollback_fresh" = "incremental",
  ) => {
    if (!projectId) return;
    try {
      await api.retryDispatchWorker(projectId, jobId, mode);
      await loadDispatch();
    } catch (err) {
      setError(err instanceof Error ? err.message : "重派恢复任务失败");
    }
  };

  const handleDeleteJob = async (
    jobId: string,
    options: BoardDeleteOptions,
  ) => {
    if (!projectId) return;
    try {
      const res = await api.archiveDispatchWorker(projectId, jobId, options);
      setState((prev) => {
        if (!prev || prev.thread.projectId !== projectId) return prev;
        const existedInActive = prev.jobs.some((j) => j.id === jobId);
        const nextJobs = prev.jobs.filter((j) => j.id !== jobId);
        let nextArchived = prev.archivedJobsCount ?? 0;
        if (options.mode === "archive" && !res.alreadyArchived && existedInActive) {
          nextArchived += 1;
        } else if (options.mode === "permanent" && !existedInActive && nextArchived > 0) {
          nextArchived -= 1;
        }
        return {
          ...prev,
          jobs: nextJobs,
          archivedJobsCount: nextArchived,
        };
      });
      await Promise.allSettled([loadDispatch(), refreshAll()]);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setState((prev) =>
          prev && prev.thread.projectId === projectId
            ? { ...prev, jobs: prev.jobs.filter((j) => j.id !== jobId) }
            : prev,
        );
        await Promise.allSettled([loadDispatch(), refreshAll()]);
        throw new Error("该任务已被删除或不存在，已为您刷新看板列表");
      }
      throw err;
    }
  };

  const handleDeleteDagTask = async (
    taskId: string,
    options: BoardDeleteOptions,
  ) => {
    if (!projectId) return;
    try {
      await api.archiveDagTask(taskId, options);
      await Promise.allSettled([
        refreshProjectDag(projectId),
        loadDispatch(),
        refreshAll(),
      ]);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        await Promise.allSettled([
          refreshProjectDag(projectId),
          loadDispatch(),
          refreshAll(),
        ]);
        throw new Error("该 DAG 任务已被删除或不存在，已为您刷新看板列表");
      }
      throw err;
    }
  };

  const handleBatchCleanup = async (payload: BoardBatchCleanupPayload) => {
    if (!projectId) {
      return {
        cleanedJobIds: [],
        cleanedDagTaskIds: [],
        skippedJobIds: [],
        skippedDagTaskIds: [],
        failedItems: [],
      };
    }
    const res = await api.batchCleanupBoardItems(projectId, payload);
    if (res.cleanedJobIds.length > 0) {
      const cleanedSet = new Set(res.cleanedJobIds);
      setState((prev) => {
        if (!prev || prev.thread.projectId !== projectId) return prev;
        return {
          ...prev,
          jobs: prev.jobs.filter((j) => !cleanedSet.has(j.id)),
          archivedJobsCount:
            payload.mode === "archive"
              ? (prev.archivedJobsCount ?? 0) + res.cleanedJobIds.length
              : prev.archivedJobsCount,
        };
      });
    }
    await Promise.allSettled([
      loadDispatch(),
      refreshProjectDag(projectId),
      refreshAll(),
    ]);
    return res;
  };

  const handleRestoreBoardItems = async (payload: BoardRestorePayload) => {
    if (!projectId) return;
    await api.batchRestoreBoardItems(projectId, payload);
    await Promise.allSettled([
      loadDispatch(),
      refreshProjectDag(projectId),
      refreshAll(),
    ]);
  };

  const handleLoadArchivedBoardItems = async () => {
    if (!projectId) {
      return { jobs: [], dagTasks: [] };
    }
    return api.listArchivedBoardItems(projectId);
  };

  const handleRecoverInterrupted = async () => {
    if (!projectId || recoveringTurn) return;
    setRecoveringTurn(true);
    try {
      await api.recoverInterruptedThread(projectId);
      await loadDispatch();
    } catch (err) {
      setError(err instanceof Error ? err.message : "恢复调度失败");
    } finally {
      setRecoveringTurn(false);
    }
  };

  const handleRetryTurn = async () => {
    if (!projectId || !derivedStatus?.canRetry) {
      return;
    }
    if (derivedStatus.retryKind === "recover") {
      const startedAt = Date.now();
      setNowMs(startedAt);
      setPendingTurnByProject((prev) => ({
        ...prev,
        [projectId]: {
          clientId: `recover-${startedAt}`,
          projectId,
          text: derivedStatus.retryText ?? "",
          sentAt: startedAt,
          deliveryState: "accepted",
          confirmedMessageId: null,
          baselineLatestMessageId:
            messages.length > 0 ? messages[messages.length - 1]!.id : null,
          errorMessage: null,
          completedAt: null,
        },
      }));
      await handleRecoverInterrupted();
      return;
    }
    if (
      derivedStatus.retryText ||
      activePendingTurn?.attachments?.length ||
      activePendingTurn?.quotes?.length
    ) {
      await handleSendMessage(
        derivedStatus.retryText ?? activePendingTurn?.text ?? "",
        activePendingTurn?.attachments,
        activePendingTurn?.quotes,
      );
    }
  };

  const handleRestoreFailedDraft = () => {
    if (!projectId || !activePendingTurn) {
      return;
    }
    setDraftText(activePendingTurn.text);
    if (activePendingTurn.quotes && activePendingTurn.quotes.length > 0) {
      setPendingQuotes(activePendingTurn.quotes);
    }
    if (activePendingTurn.attachments && activePendingTurn.attachments.length > 0) {
      setPendingAttachments(
        activePendingTurn.attachments.map((att) => ({
          localId: `restored-${att.id}`,
          file: null,
          previewUrl: dispatchAttachmentUrl(projectId, att.id),
          name: att.name,
          sizeBytes: att.sizeBytes,
          status: "uploaded" as const,
          attachment: att,
        })),
      );
    }
    setPendingTurnByProject((prev) => {
      const next = { ...prev };
      delete next[projectId];
      return next;
    });
  };

  return (
    <div
      data-testid="project-dispatcher-chat-view"
      className="flex flex-1 min-h-0 flex-col w-full"
    >
      {focusedWorkerSessionJobId ? (
        <Suspense fallback={<div className="flex-1 min-h-0" aria-busy="true" />}>
          <ProjectWorkerLiveSessionView
            projectId={activeProject.id}
            projectName={activeProject.name}
            jobId={focusedWorkerSessionJobId}
            jobs={jobs}
            onRefreshDispatch={() => loadDispatch({ resetWindow: false })}
            onStopJob={handleStopJob}
            onRetryJob={handleRetryJob}
          />
        </Suspense>
      ) : projectViewMode === "board" ? (
        <div
          key={`${activeProject.id}:board`}
          ref={featherBoardScrollRef}
          className="gs-view-enter gs-scroll-feather flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane px-3 sm:px-5 py-3 sm:py-4"
        >
          <Suspense fallback={<div className="flex-1 min-h-0" aria-busy="true" />}>
            <ProjectTaskKanbanBoard
            projectId={activeProject.id}
            projectName={activeProject.name}
            jobs={jobs}
            dagTasks={dagTasks}
            workItems={workItems}
            projectMembers={projectMembers}
            currentMemberId={currentMemberId}
            orgFeatureFlags={orgFeatureFlags}
            onRefreshWorkItems={loadOrgBoardData}
            onOpenWorkItem={(itemId) => {
              rightDockActions?.openRightDockPane({
                kind: "work_item",
                payload: { projectId: activeProject.id, itemId },
              });
            }}
            archivedJobsCount={
              (state?.archivedJobsCount ?? 0) +
              (state?.archivedDagTasksCount ?? 0)
            }
            threadStatus={thread?.status ?? "idle"}
            loading={loading}
            autoRefresh={autoRefresh}
            onToggleAutoRefresh={() => setAutoRefresh((v) => !v)}
            refreshIntervalSec={Math.round(refreshIntervalMs / 1000)}
            lastUpdatedAt={lastUpdatedAt}
            onRefreshNow={() => void loadDispatch()}
            onSelectJob={(jobId) => {
              const matched = jobs.find((item) => item.id === jobId);
              if (matched) {
                markCompletedJobSeen?.(activeProject.id, matched);
              }
              openExecutionDrawer(
                "report",
                jobId,
                matched?.dispatchMessageId ?? null,
              );
            }}
            isJobCompletionUnread={(job) =>
              isCompletedJobUnread?.(activeProject.id, job) ?? false
            }
            onMarkJobCompletionSeen={(job) =>
              markCompletedJobSeen?.(activeProject.id, job)
            }
            onOpenWorkerChat={(jobId) => {
              openWorkerLiveSession(jobId, {
                projectId: activeProject.id,
                returnView: "overview",
              });
            }}
            onStopJob={(jobId) => void handleStopJob(jobId)}
            onRetryJob={(jobId, mode) => void handleRetryJob(jobId, mode)}
            onDeleteJob={handleDeleteJob}
            onDeleteDagTask={handleDeleteDagTask}
            onBatchCleanup={handleBatchCleanup}
            onRestoreItems={handleRestoreBoardItems}
            onLoadArchivedItems={handleLoadArchivedBoardItems}
            onSelectDagTask={(taskId) => openTaskInspector(taskId)}
            onOpenKnowledgePath={(docPath) =>
              openKnowledgeDoc(docPath, activeProject.id)
            }
            onBackToChat={() => setProjectViewMode("chat")}
          />
          </Suspense>
        </div>
      ) : projectViewMode === "reports" ? (
        <div
          key={`${activeProject.id}:reports`}
          className="gs-view-enter flex flex-1 min-h-0 flex-col w-full overflow-hidden"
        >
          <Suspense fallback={<div className="flex-1 min-h-0" aria-busy="true" />}>
            <ProjectTaskReportsView
              projectId={activeProject.id}
              projectName={activeProject.name}
            />
          </Suspense>
        </div>
      ) : projectViewMode === "knowledge" ? (
        <div
          key={`${activeProject.id}:knowledge`}
          className="gs-view-enter flex flex-1 min-h-0 flex-col w-full overflow-hidden"
        >
          <Suspense fallback={<div className="flex-1 min-h-0" aria-busy="true" />}>
            <ProjectKnowledgeBaseView
              projectId={activeProject.id}
              projectName={activeProject.name}
            />
          </Suspense>
        </div>
      ) : projectViewMode === "skills" ? (
        <div
          key={`${activeProject.id}:skills`}
          className="gs-view-enter flex flex-1 min-h-0 flex-col w-full overflow-hidden"
        >
          <Suspense fallback={<div className="flex-1 min-h-0" aria-busy="true" />}>
            <ProjectCapabilitiesView
              projectId={activeProject.id}
              projectName={activeProject.name}
              viewMode="project"
            />
          </Suspense>
        </div>
      ) : projectViewMode === "team" ? (
        <div
          key={`${activeProject.id}:team`}
          className="gs-view-enter flex-1 min-w-0 min-h-0 overflow-y-auto gs-scroll-pane"
        >
          <Suspense fallback={<div className="flex-1 min-h-0" aria-busy="true" />}>
            <ProjectTeamPanel projectId={activeProject.id} />
          </Suspense>
        </div>
      ) : projectViewMode === "preview" ? (
        <div
          key={`${activeProject.id}:preview`}
          className="gs-view-enter flex flex-1 min-h-0 flex-col w-full overflow-hidden"
        >
          <Suspense fallback={<div className="flex-1 min-h-0" aria-busy="true" />}>
            <ProjectPreviewView
            project={activeProject}
            dispatchState={state}
            loading={loading}
            onRefresh={() => void loadDispatch({ resetWindow: false })}
            onOpenReport={(jobId) => {
              const matched = jobs.find((item) => item.id === jobId);
              openExecutionDrawer(
                "report",
                jobId,
                matched?.dispatchMessageId ?? null,
              );
            }}
            onBackToChat={() => setProjectViewMode("chat")}
          />
          </Suspense>
        </div>
      ) : (
        <div
          key={`${activeProject.id}:chat`}
          className="gs-view-enter flex flex-1 min-h-0 flex-row w-full overflow-hidden"
        >
          <div className="relative flex flex-1 min-w-0 min-h-0 flex-col">
            {/* 纯净无边框对话流：上方零堆叠 */}
            <div className="relative flex flex-1 min-w-0 min-h-0 flex-col">
              <div
                ref={featherChatScrollRef}
                data-testid="dispatch-chat-scroll-container"
                onScroll={handleScrollContainerScroll}
                onClick={(e) => {
                  if (!shouldIgnoreCardSelectClick(e) && selectedCardId) {
                    clearSelection();
                  }
                }}
                className={
                  !loading && !error && visibleMessages.length === 0 && !activePendingTurn && !derivedStatus
                    ? "gs-scroll-feather flex flex-1 min-w-0 min-h-0 flex-col overflow-y-auto overflow-x-hidden overscroll-contain gs-scroll-pane bg-[var(--page-canvas,var(--gs-bg))] px-3 sm:px-6 py-4"
                    : CHAT_CANVAS_SCROLL_CLASS
                }
              >
                <div
                  ref={messagesInnerRef}
                  data-testid="dispatch-chat-stream"
                  className={`gs-chat-stream mx-auto w-full max-w-[760px] ${
                    !loading && !error && visibleMessages.length === 0 && !activePendingTurn && !derivedStatus
                      ? "my-auto flex flex-col justify-center"
                      : ""
                  }`}
                >
                  {pagination?.hasMoreOlder && (
                    <div className="flex justify-center pt-1 pb-2">
                      <button
                        type="button"
                        data-testid="chat-load-older-button"
                        disabled={loadingOlder}
                        onClick={() => void handleLoadOlder()}
                        className="gs-btn-ghost inline-flex h-[28px] items-center gap-1.5 rounded-[6px] px-3 text-[11px] font-medium disabled:opacity-50"
                      >
                      {loadingOlder ? (
                        <StudioIcon name="loader" size="xs" spin />
                      ) : (
                        <StudioIcon name="arrow-up" size="xs" />
                      )}
                      <span>
                        {loadingOlder
                          ? "正在加载更早消息…"
                          : remainingOlderCount
                            ? `加载更早消息（还有 ${remainingOlderCount} 条）`
                            : "加载更早消息"}
                      </span>
                    </button>
                  </div>
                )}

                {loading && messages.length === 0 && !activePendingTurn ? (
                <div className="flex items-center justify-center py-16 text-xs gs-text-muted gap-2">
                  <StudioIcon name="loader" size="md" spin />
                  <span>正在加载该项目的总控会话…</span>
                </div>
              ) : error && !state && messages.length === 0 && !activePendingTurn ? (
                <div
                  data-testid="dispatch-load-error-state"
                  className="mx-auto max-w-[440px] py-14 sm:py-20 text-center space-y-4"
                >
                  <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--gs-warning-soft)] border border-[var(--gs-warning-border)] gs-status-text-warning">
                    <StudioIcon name="alert-triangle" size="lg" />
                  </div>
                  <div className="space-y-1.5">
                    <h3 className="text-[15px] font-semibold text-[var(--gs-text)]">
                      对话内容加载受阻
                    </h3>
                    <p className="text-xs gs-text-muted leading-relaxed">
                      {error}
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="dispatch-load-retry-button"
                    onClick={() => void loadDispatch({ resetWindow: true })}
                    className="gs-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition"
                  >
                    <StudioIcon name="refresh" size="sm" />
                    <span>重新加载对话</span>
                  </button>
                </div>
              ) : visibleMessages.length === 0 && !activePendingTurn && !derivedStatus ? (
                <div className="@container w-full mx-auto max-w-[760px] py-4 text-center space-y-5">
                  <div className="flex flex-col items-center gap-2.5">
                    {directorMember ? (
                      <button
                        type="button"
                        data-testid="chat-empty-director-avatar"
                        aria-label={`打开「${directorMember.displayName}」的档案与设置`}
                        title={`打开「${directorMember.displayName}」的档案与设置`}
                        onClick={() =>
                          openRightDockPane?.({
                            kind: "member_profile",
                            payload: {
                              projectId: activeProject.id,
                              memberId: directorMember.memberId,
                              initialTab: "profile",
                            },
                          })
                        }
                        className="group rounded-2xl transition hover:scale-[1.03] focus:outline-none focus:ring-2 focus:ring-[var(--gs-accent)]"
                      >
                        <MemberAvatar
                          kind={directorMember.kind}
                          avatar={directorMember.avatar}
                          displayName={directorMember.displayName}
                          size="2xl"
                          status={directorProfile?.isPaused ? "paused" : "idle"}
                        />
                      </button>
                    ) : (
                      <div className="mx-auto flex h-14 w-14 items-center justify-center gs-brand-mark">
                        <StudioIcon name="brand-mark" size="2xl" weight="bold" />
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-center gap-1.5">
                      <h3 className="text-[17px] font-semibold tracking-[-0.02em] text-[var(--foreground,var(--gs-text-strong))]">
                        {directorMember
                          ? directorMember.displayName
                          : `「${activeProject.name}」总控`}
                      </h3>
                      <span aria-hidden="true" className="text-[12px] text-[var(--faint-foreground,var(--gs-text-subtle))]">·</span>
                      <span className="text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                        {directorMember
                          ? (directorMember.title || formatOrgRoleLabel(directorMember.orgRole)).replaceAll("项目总管", "项目主管")
                          : "项目总控"}
                      </span>
                    </div>
                    <p className="mx-auto max-w-[580px] text-[13px] text-balance text-[var(--muted-foreground,var(--gs-text-muted))] leading-relaxed">
                      <span>
                        {formatCharterPreview(
                          directorProfile?.charterMd,
                          `描述「${activeProject.name}」的功能、手感调整或验收要求，我会帮你拆解并协调推进。`,
                          110,
                          {
                            projectName: activeProject.name,
                            memberName: directorMember?.displayName,
                            ownerName: projectMembers.find((m) => m.orgRole === "owner")?.displayName ?? "制作人",
                          },
                        )}
                      </span>{" "}
                      <span className="inline-flex align-middle">
                        <StudioHelpTip
                          title={UI_HELP_COPY.acp.title}
                          content={UI_HELP_COPY.acp.body}
                        />
                      </span>
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
                      {directorMember && (
                        <button
                          type="button"
                          data-testid="chat-empty-edit-director-btn"
                          onClick={() =>
                            openRightDockPane?.({
                              kind: "member_profile",
                              payload: {
                                projectId: activeProject.id,
                                memberId: directorMember.memberId,
                                initialTab: "profile",
                              },
                            })
                          }
                          className="gs-btn-ghost inline-flex h-[32px] items-center gap-1.5 rounded-[7px] px-3 text-[12px] font-medium"
                        >
                          <StudioIcon name="sliders" size="xs" />
                          <span>设置人设与模型</span>
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid="chat-empty-add-bot-btn"
                        onClick={() => setAddBotOpen(true)}
                        className="gs-btn-ghost inline-flex h-[32px] items-center gap-1.5 rounded-[7px] px-3 text-[12px] font-medium"
                      >
                        <StudioIcon name="plus" size="xs" />
                        <span>添加成员</span>
                      </button>
                    </div>
                  </div>
                  <div className="grid gap-2.5 @[520px]:grid-cols-3 pt-1 text-left">
                    {STARTER_PROMPTS.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => setDraftText(prompt)}
                        className="gs-starter-card gs-ring-hairline group flex items-center justify-between gap-2.5 rounded-[10px] bg-[var(--surface,var(--gs-surface-elevated))] px-3.5 py-3 text-left text-[12px] leading-[18px] text-[var(--foreground,var(--gs-text-secondary))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
                      >
                        <span className="line-clamp-2 text-pretty">{prompt}</span>
                        <StudioIcon
                          name="arrow-right"
                          size="xs"
                          className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--foreground)]"
                        />
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                visibleMessages.map((msg, idx) => {
                  const prevMsg = idx > 0 ? visibleMessages[idx - 1]! : null;
                  const spacing = classifyChatMessageSpacing(prevMsg, msg);
                  const isHighlighted = highlightedMessageId === msg.id;
                  const highlightAttr = isHighlighted ? "true" : "false";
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
                      textareaRef.current?.focus();
                    } else if (msgQuoteSummary.referencingMessageIds.length > 0) {
                      void handleSelectOutlineMessage(
                        msgQuoteSummary.referencingMessageIds[
                          msgQuoteSummary.referencingMessageIds.length - 1
                        ]!,
                      );
                    }
                  };

                  if (msg.role === "user") {
                    const isTrackedUserMsg =
                      persistedTrackedUserMsg?.id === msg.id;
                    const msgAttachments = extractMessageAttachments(msg);
                    const msgQuotes = extractChatQuotesFromPayload(msg.payload);
                    const hasText = Boolean(msg.contentMd.trim());
                    const standingProposal =
                      msg.payload &&
                      typeof msg.payload.standingRuleProposal === "object" &&
                      msg.payload.standingRuleProposal !== null
                        ? (msg.payload.standingRuleProposal as StandingRuleProposal)
                        : null;
                    const reportConversion =
                      msg.payload &&
                      typeof msg.payload.reportReviewConversion === "object" &&
                      msg.payload.reportReviewConversion !== null
                        ? (msg.payload
                            .reportReviewConversion as ReportReviewConversionPayload)
                        : null;
                    const isSolidified = standingProposal
                      ? Boolean(solidifiedProposalIds[msg.id])
                      : false;
                    return (
                      <div
                        key={msg.id}
                        data-message-id={msg.id}
                        data-message-role={msg.role}
                        data-highlighted={highlightAttr}
                        data-spacing-tier={spacing.tier}
                        data-quote-target-id={msg.id}
                        data-quote-target-kind="user_message"
                        data-quote-source-label="制作人消息"
                        data-quote-state={msgQuoteSummary.state}
                        onContextMenu={(e) =>
                          openChatTargetContextMenu(e, {
                            quote: buildDispatchMessageQuote(msg, "project_dispatch"),
                            copyText: msg.contentMd,
                          })
                        }
                        className={`group gs-msg-enter gs-chat-row gs-chat-inline-stack flex flex-col items-end transition ${highlightClass}`}
                      >
                        {reportConversion && (
                          <button
                            type="button"
                            data-testid={`dispatch-msg-report-conversion-${msg.id}`}
                            onClick={() => {
                              if (reportConversion.targetKind === "task_report") {
                                openTaskReport?.(
                                  reportConversion.targetKey,
                                  activeProject?.id,
                                  { target: "right_dock" },
                                );
                              } else if (reportConversion.sourceTaskId) {
                                openTaskReport?.(
                                  reportConversion.sourceTaskId,
                                  activeProject?.id,
                                  { target: "right_dock" },
                                );
                              } else {
                                openKnowledgeDoc?.(
                                  reportConversion.targetKey,
                                  activeProject?.id,
                                  { target: "right_dock" },
                                );
                              }
                            }}
                            className="gs-btn-ghost mb-1 inline-flex max-w-[86%] sm:max-w-[78%] items-center gap-1.5 rounded-[6px] px-2 py-1 text-[11px] font-medium"
                          >
                            <StudioIcon name="file-text" size="xs" className="shrink-0" />
                            <span className="truncate">
                              来自报告批注 · 《{reportConversion.targetTitle}》 ·{" "}
                              {reportConversion.annotationCount} 条
                            </span>
                            <StudioIcon name="arrow-up-right" size="xs" className="shrink-0" />
                          </button>
                        )}
                        {msg.authorDisplayName && (
                          <div className="mb-0.5 pr-1 text-[11px] gs-text-muted">
                            {msg.authorDisplayName}
                          </div>
                        )}
                        <div className={`gs-unified-user-bubble gs-user-bubble gs-selectable gs-chat-prose max-w-[86%] sm:max-w-[78%] min-w-0 rounded-[14px] rounded-br-[4px] px-3.5 py-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere] ${msgQuoteStateClass}`}>
                          <MessageQuoteList
                            quotes={msgQuotes}
                            onJumpToSource={handleJumpToQuotedSource}
                          />
                          {msgAttachments.length > 0 && (() => {
                            const galleryItems: MediaLightboxItem[] = msgAttachments.map(
                              (att) => {
                                const imgSrc = dispatchAttachmentUrl(
                                  att.projectId || projectId || "",
                                  att.id,
                                );
                                return {
                                  id: `dispatch-att:${att.id}`,
                                  src: imgSrc,
                                  alt: att.name,
                                  title: att.name,
                                  sourcePath: att.name,
                                  sourceLabel: "对话附件",
                                  mimeType: att.mimeType,
                                  sizeBytes: att.sizeBytes,
                                };
                              },
                            );
                            return (
                              <div
                                data-testid="dispatch-message-attachments"
                                className={`flex flex-wrap gap-2 ${hasText ? "mb-2" : ""}`}
                              >
                                {galleryItems.map((item, idx) => (
                                  <InlineMediaThumbnail
                                    key={item.id}
                                    item={item}
                                    variant="compact"
                                    className={
                                      galleryItems.length === 1
                                        ? "max-w-[280px]"
                                        : "max-w-[168px]"
                                    }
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
                        <div className="mt-0.5 flex flex-wrap items-center justify-end gap-1.5 max-w-[86%] sm:max-w-[78%]">
                          <QuoteSourceBadge
                            targetId={msg.id}
                            summary={msgQuoteSummary}
                            onJumpToReference={jumpToRefMsg}
                          />
                        </div>
                        {inlineQuoteTarget?.targetId === msg.id && (
                          <div className="w-full max-w-[86%] sm:max-w-[78%]">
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
                        {standingProposal && (
                          <div
                            data-testid="standing-rule-proposal-banner"
                            className="mt-1.5 flex max-w-[86%] sm:max-w-[78%] flex-wrap items-center gap-2 rounded-xl bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-[11px] gs-text-secondary"
                          >
                            <span className="min-w-0 truncate">
                              检测到长期工作流约定：{standingProposal.summary}
                            </span>
                            {isSolidified ? (
                              <span className="text-[11px] font-medium text-[var(--gs-text-strong)]">
                                已固化至 .gamestudio/hooks.json
                              </span>
                            ) : (
                              <button
                                type="button"
                                data-testid="standing-rule-solidify-btn"
                                onClick={async () => {
                                  if (
                                    !activeProject ||
                                    typeof api.upsertProjectHookRule !== "function"
                                  ) {
                                    return;
                                  }
                                  await api.upsertProjectHookRule(
                                    activeProject.id,
                                    standingProposal.rule,
                                  );
                                  setSolidifiedProposalIds((prev) => ({
                                    ...prev,
                                    [msg.id]: true,
                                  }));
                                }}
                                className="gs-btn-ghost shrink-0 rounded-lg px-2 py-0.5 text-[11px] font-medium"
                              >
                                一键固化为项目钩子
                              </button>
                            )}
                          </div>
                        )}
                        {isTrackedUserMsg && activePendingTurn && (
                          <MessageReceiptBadge
                            state={activePendingTurn.deliveryState}
                          />
                        )}
                      </div>
                    );
                  }

                  if (msg.kind === "decision_card") {
                    const title =
                      typeof msg.payload.title === "string"
                        ? msg.payload.title
                        : "需要你的决策";
                    const question =
                      typeof msg.payload.question === "string"
                        ? msg.payload.question
                        : msg.contentMd;
                    const options: Array<{
                      id: string;
                      label: string;
                      description?: string;
                    }> = Array.isArray(msg.payload.options)
                      ? msg.payload.options
                          .map((raw, idx) => {
                            if (typeof raw === "string") {
                              const clean = raw.trim();
                              return clean
                                ? { id: `opt-${idx + 1}`, label: clean }
                                : null;
                            }
                            if (raw && typeof raw === "object") {
                              const obj = raw as {
                                id?: unknown;
                                label?: unknown;
                                description?: unknown;
                              };
                              const label =
                                typeof obj.label === "string"
                                  ? obj.label.trim()
                                  : "";
                              if (!label) return null;
                              const id =
                                typeof obj.id === "string" && obj.id.trim()
                                  ? obj.id.trim()
                                  : `opt-${idx + 1}`;
                              const description =
                                typeof obj.description === "string" &&
                                obj.description.trim()
                                  ? obj.description.trim()
                                  : undefined;
                              return { id, label, ...(description ? { description } : {}) };
                            }
                            return null;
                          })
                          .filter(
                            (
                              item,
                            ): item is {
                              id: string;
                              label: string;
                              description?: string;
                            } => item !== null,
                          )
                      : [];
                    const isPending = msg.status === "pending_decision";
                    const isResolved = msg.status === "resolved";
                    const isSuperseded = msg.status === "superseded";
                    const supersededReason =
                      typeof msg.payload.supersededReason === "string" &&
                      msg.payload.supersededReason.trim()
                        ? msg.payload.supersededReason.trim()
                        : "已结束";

                    return (
                      <div
                        key={msg.id}
                        data-message-id={msg.id}
                        data-message-role={msg.role}
                        data-highlighted={highlightAttr}
                        data-spacing-tier={spacing.tier}
                        data-quote-target-id={msg.id}
                        data-quote-target-kind="decision_card"
                        data-quote-source-label="决策确认卡"
                        data-quote-title={title}
                        data-quote-state={msgQuoteSummary.state}
                        className={`gs-msg-enter gs-chat-row flex items-start gap-3 transition ${highlightClass}`}
                      >
                        <div
                          className={`mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
                            isPending
                              ? "bg-[var(--warning-soft,var(--gs-warning-soft))] text-[var(--warning,var(--gs-warning))]"
                              : "bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-muted))]"
                          }`}
                        >
                          <StudioIcon
                            name={isPending ? "zap" : "check-circle"}
                            size="xs"
                            weight={isPending ? "fill" : "regular"}
                          />
                        </div>
                        <div
                          data-testid={`decision-card-${msg.id}`}
                          data-decision-status={msg.status}
                          data-card-selected={selectedCardId === msg.id ? "true" : "false"}
                          onClick={(e) => {
                            if (shouldIgnoreCardSelectClick(e)) return;
                            setSelectedCardId(msg.id);
                          }}
                          onContextMenu={(e) =>
                            openChatTargetContextMenu(e, {
                              cardId: msg.id,
                              quote: buildDispatchMessageQuote(msg, "project_dispatch"),
                              copyText: `${title}\n${question}`,
                              headerLabel: `决策确认卡 · ${title}`,
                              isCard: true,
                            })
                          }
                          className={`gs-stack-list gs-quote-card-selectable min-w-0 flex-1 rounded-[12px] p-4 ${
                            isPending
                              ? "bg-[var(--warning-soft,var(--gs-warning-soft))]"
                              : "bg-[var(--muted-fill,var(--gs-surface-subtle))] opacity-85"
                          } ${msgQuoteStateClass} ${
                            selectedCardId === msg.id ? "gs-quote-card-selected" : ""
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                              <span
                                className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                                  isPending
                                    ? "text-[var(--warning,var(--gs-warning))]"
                                    : "text-[var(--muted-foreground,var(--gs-text-muted))]"
                                }`}
                              >
                                {isPending ? (
                                  <StudioIcon name="alert-triangle" size="xs" className="shrink-0" />
                                ) : null}
                                <span>{title}</span>
                              </span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {isResolved && (
                                <span className="inline-flex min-w-0 max-w-full items-start gap-1 text-[11px] gs-text-secondary font-medium">
                                  <StudioIcon name="check-circle" size="sm" className="mt-0.5" />
                                  <span className="min-w-0 break-words">
                                    已回复：{msg.decisionChoice}
                                  </span>
                                </span>
                              )}
                              {isSuperseded && (
                                <span
                                  data-testid={`decision-superseded-${msg.id}`}
                                  className="inline-flex min-w-0 max-w-full items-start gap-1 text-[11px] gs-text-muted font-medium"
                                >
                                  <StudioIcon name="check-circle" size="sm" className="mt-0.5" />
                                  <span className="min-w-0 break-words">
                                    {supersededReason}
                                  </span>
                                </span>
                              )}
                              <QuoteSourceBadge
                                targetId={msg.id}
                                summary={msgQuoteSummary}
                                onJumpToReference={jumpToRefMsg}
                              />
                            </div>
                          </div>
                          {isMergeConflictPayload(msg.payload) ? (
                            <MergeConflictCardBody
                              cardId={msg.id}
                              title={title}
                              question={question}
                              payload={msg.payload}
                              projectId={projectId}
                            />
                          ) : (
                            <MarkdownContent
                              content={question}
                              context={{ surface: "chat", projectId }}
                            />
                          )}

                          {isPending && (
                            <DecisionCardReplyControls
                              cardId={msg.id}
                              options={options}
                              value={decisionNotes[msg.id] ?? ""}
                              onChange={(nextValue) =>
                                setDecisionNotes((prev) => ({
                                  ...prev,
                                  [msg.id]: nextValue,
                                }))
                              }
                              onSubmit={(submission) =>
                                handleResolveDecision(msg, submission)
                              }
                              submitting={Boolean(resolvingIds[msg.id])}
                              error={decisionErrors[msg.id] ?? null}
                              onRetry={
                                decisionLastFailed[msg.id]
                                  ? () => handleRetryDecision(msg)
                                  : undefined
                              }
                            />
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

                  if (msg.kind === "outcome_card") {
                    const previewUrl =
                      typeof msg.payload.previewUrl === "string"
                        ? msg.payload.previewUrl
                        : null;
                    const anyFailed = Boolean(msg.payload.anyFailed);
                    const outcomeCapsuleId =
                      typeof msg.payload.capsuleMessageId === "string"
                        ? msg.payload.capsuleMessageId
                        : null;
                    const targetReportJobId = resolveOutcomeTargetJobId(
                      msg.payload,
                      jobs,
                    );
                    return (
                      <div
                        key={msg.id}
                        data-message-id={msg.id}
                        data-message-role={msg.role}
                        data-highlighted={highlightAttr}
                        data-spacing-tier={spacing.tier}
                        data-quote-target-id={msg.id}
                        data-quote-target-kind="outcome_card"
                        data-quote-source-label={
                          anyFailed ? "阶段汇报（部分受阻）" : "成果验收卡"
                        }
                        data-quote-title={
                          anyFailed ? "阶段汇报（部分受阻）" : "成果验收卡"
                        }
                        data-quote-state={msgQuoteSummary.state}
                        className={`gs-msg-enter gs-chat-row flex items-start gap-3 transition ${highlightClass}`}
                      >
                        <div
                          className={`mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${
                            anyFailed
                              ? "bg-[var(--gs-warning-soft)] gs-status-text-warning"
                              : "gs-text-muted"
                          }`}
                        >
                          <StudioIcon name="check-circle" size="sm" />
                        </div>
                        <div
                          data-testid={`outcome-card-${msg.id}`}
                          data-card-selected={selectedCardId === msg.id ? "true" : "false"}
                          onClick={(e) => {
                            if (shouldIgnoreCardSelectClick(e)) return;
                            setSelectedCardId(msg.id);
                          }}
                          onContextMenu={(e) =>
                            openChatTargetContextMenu(e, {
                              cardId: msg.id,
                              quote: buildDispatchMessageQuote(msg, "project_dispatch"),
                              copyText: msg.contentMd,
                              isCard: true,
                            })
                          }
                          className={`gs-stack-list gs-quote-card-selectable min-w-0 flex-1 rounded-[12px] p-4 ${
                            anyFailed
                              ? "bg-[var(--warning-soft,var(--gs-warning-soft))]"
                              : "bg-[var(--muted-fill,var(--gs-surface-subtle))]"
                          } ${msgQuoteStateClass} ${
                            selectedCardId === msg.id ? "gs-quote-card-selected" : ""
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                              <span
                                className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                                  anyFailed
                                    ? "text-[var(--warning,var(--gs-warning))]"
                                    : "text-[var(--foreground,var(--gs-text-strong))]"
                                }`}
                              >
                                {anyFailed ? (
                                  <StudioIcon name="alert-triangle" size="xs" className="shrink-0" />
                                ) : null}
                                <span>{anyFailed ? "阶段汇报（部分受阻）" : "成果验收卡"}</span>
                              </span>
                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              <QuoteSourceBadge
                                targetId={msg.id}
                                summary={msgQuoteSummary}
                                onJumpToReference={jumpToRefMsg}
                              />
                              <button
                                type="button"
                                data-testid={`outcome-open-trace-${msg.id}`}
                                data-navigation-kind="drawer"
                                title="在右侧检查栏查看协作轨迹"
                                onClick={() =>
                                  openExecutionDrawer(
                                    "trace",
                                    targetReportJobId,
                                    outcomeCapsuleId,
                                  )
                                }
                                className="gs-btn-ghost inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium gs-text-muted hover:text-[var(--gs-text)] transition"
                              >
                                <StudioIcon name="network" size="xs" />
                                <span>协作轨迹</span>
                              </button>
                              <button
                                type="button"
                                data-testid={`outcome-open-report-${msg.id}`}
                                data-navigation-kind="drawer"
                                title="在右侧检查栏查看执行结果"
                                onClick={() =>
                                  openExecutionDrawer(
                                    "report",
                                    targetReportJobId,
                                    outcomeCapsuleId,
                                  )
                                }
                                className={`${
                                  previewUrl ? "gs-btn-ghost" : "gs-btn-ghost bg-[var(--surface,var(--gs-surface-elevated))] text-[var(--foreground,var(--gs-text-strong))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                                } inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition`}
                              >
                                <StudioIcon name="file-text" size="xs" />
                                <span>查看执行结果</span>
                              </button>
                              {previewUrl && projectId && (
                                <a
                                  href={buildGamePreviewHref(projectId)}
                                  data-testid={`outcome-open-preview-${msg.id}`}
                                  data-navigation-kind="drawer"
                                  data-right-dock-preview-link="true"
                                  title="在右侧栏打开游戏预览"
                                  onClick={(e) => {
                                    if (
                                      e.metaKey ||
                                      e.ctrlKey ||
                                      e.shiftKey ||
                                      e.altKey ||
                                      e.button !== 0
                                    ) {
                                      return;
                                    }
                                    e.preventDefault();
                                    const href = buildGamePreviewHref(projectId);
                                    if (rightDockActions?.openExternalLink?.(href, "chat")) {
                                      return;
                                    }
                                    if (typeof openRightDockPane === "function") {
                                      openRightDockPane({
                                        kind: "game_preview",
                                        singletonKey: "game_preview",
                                        payload: { projectId },
                                      });
                                    }
                                  }}
                                  className="gs-btn-primary inline-flex items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold transition"
                                >
                                  <StudioIcon name="play" size="xs" />
                                  <span>打开试玩预览</span>
                                  <StudioIcon name="arrow-up-right" size="xs" />
                                </a>
                              )}
                            </div>
                          </div>
                          <MarkdownContent
                            content={msg.contentMd}
                            context={{ surface: "chat", projectId }}
                          />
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

                  if (msg.kind === "error") {
                    return (
                      <div
                        key={msg.id}
                        data-message-id={msg.id}
                        data-message-role={msg.role}
                        data-highlighted={highlightAttr}
                        data-spacing-tier={spacing.tier}
                        data-quote-target-id={msg.id}
                        data-quote-target-kind="error_card"
                        data-quote-source-label="异常提示卡"
                        data-quote-state={msgQuoteSummary.state}
                        className={`gs-msg-enter gs-chat-row flex items-start gap-3 transition ${highlightClass}`}
                      >
                        <div className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--destructive-soft,var(--gs-danger-soft))] text-[var(--destructive,var(--gs-danger))]">
                          <StudioIcon name="alert-triangle" size="sm" />
                        </div>
                        <div
                          data-card-selected={selectedCardId === msg.id ? "true" : "false"}
                          onClick={(e) => {
                            if (shouldIgnoreCardSelectClick(e)) return;
                            setSelectedCardId(msg.id);
                          }}
                          onContextMenu={(e) =>
                            openChatTargetContextMenu(e, {
                              cardId: msg.id,
                              quote: buildDispatchMessageQuote(msg, "project_dispatch"),
                              copyText: msg.contentMd,
                              isCard: true,
                            })
                          }
                          className={`bg-[var(--destructive-soft,var(--gs-danger-soft))] gs-chat-prose-compact gs-quote-card-selectable min-w-0 flex-1 rounded-[12px] px-4 py-3 text-[var(--foreground,var(--gs-text))] ${msgQuoteStateClass} ${
                            selectedCardId === msg.id ? "gs-quote-card-selected" : ""
                          }`}
                        >
                          <div className="mb-1.5 flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--destructive,var(--gs-danger))]">
                              <StudioIcon name="alert-triangle" size="xs" className="shrink-0" />
                              <span>调度提示</span>
                            </span>
                            <QuoteSourceBadge
                              targetId={msg.id}
                              summary={msgQuoteSummary}
                              onJumpToReference={jumpToRefMsg}
                            />
                          </div>
                          <div className="whitespace-pre-line">{msg.contentMd}</div>
                          {typeof openSettings === "function" &&
                            (msg.payload?.actionHint === "switch_model" ||
                              [
                                "free_quota_exhausted",
                                "quota_exhausted",
                                "fatal_auth",
                                "coordinator_startup_failed",
                              ].includes(String(msg.payload?.category ?? ""))) && (
                              <div className="mt-2 flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  data-testid="error-open-model-settings-button"
                                  onClick={() => openSettings("models")}
                                  className="gs-btn-ghost inline-flex h-[24px] items-center gap-1 rounded-[6px] px-2 text-[11px] font-medium text-[var(--foreground,var(--gs-text))]"
                                >
                                  <StudioIcon name="sliders" size="xs" />
                                  <span>前往模型设置</span>
                                </button>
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

                  /* 创意报告入口卡（唯一原地更新卡片，收敛全部创意讨论噪音） */
                  const creativeCard =
                    msg.payload &&
                    typeof msg.payload.creativeReportCard === "object" &&
                    msg.payload.creativeReportCard !== null
                      ? (msg.payload.creativeReportCard as CreativeReportCardPayload)
                      : null;
                  if (creativeCard) {
                    const cardConverted = isExplorePlanConverted({
                      status: creativeCard.status,
                      expandedTicketIds: creativeCard.expandedTicketIds ?? [],
                    });
                    const cardRevising = !cardConverted && Boolean(creativeCard.revising);
                    const excerpt =
                      creativeCard.latestChangeSummary?.trim() ||
                      creativeCard.summaryExcerpt?.trim() ||
                      "点击打开创意报告查看详情、划词批注或继续迭代。";
                    return (
                      <div
                        key={msg.id}
                        data-message-id={msg.id}
                        data-message-role={msg.role}
                        data-highlighted={highlightAttr}
                        data-spacing-tier={spacing.tier}
                        data-testid={`creative-report-chat-card-${creativeCard.planId}`}
                        data-converted={cardConverted ? "true" : "false"}
                        className={`gs-msg-enter gs-chat-row flex items-start gap-3 transition ${highlightClass}`}
                      >
                        <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--gs-surface-subtle)] text-[var(--gs-text-secondary)]">
                          <StudioIcon name="lightbulb" size="sm" weight="duotone" />
                        </div>
                        <div className="min-w-0 flex-1 rounded-[12px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-4 py-3 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                              <span className="text-[13px] font-semibold text-[var(--foreground,var(--gs-text-strong))] truncate">
                                {creativeCard.title}
                              </span>
                              <span className="text-[11px] font-mono text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                                v{creativeCard.revision}
                              </span>
                              <span aria-hidden="true" className="text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">·</span>
                              {cardRevising ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--success,var(--gs-success))]">
                                  <span className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--success,var(--gs-success))] gs-dot-breathe" />
                                  <span>修订中</span>
                                </span>
                              ) : cardConverted ? (
                                <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))] tabular-nums">
                                  已定稿 · 已转 {creativeCard.expandedTicketIds.length} 个工单
                                </span>
                              ) : (
                                <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                                  创意报告待审阅
                                </span>
                              )}
                            </div>
                          </div>

                          <p className="text-[12px] leading-relaxed gs-text-secondary line-clamp-2">
                            {excerpt}
                          </p>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--gs-hairline)]">
                            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] gs-text-muted tabular-nums">
                              {!cardConverted && creativeCard.openQuestionCount > 0 && (
                                <>
                                  <span>待确认 {creativeCard.openQuestionCount} 题</span>
                                  <span aria-hidden="true">·</span>
                                </>
                              )}
                              {!cardConverted && creativeCard.openAnnotationCount > 0 && (
                                <>
                                  <span>待处理批注 {creativeCard.openAnnotationCount} 条</span>
                                  <span aria-hidden="true">·</span>
                                </>
                              )}
                              <span>
                                {cardConverted
                                  ? `关联工单 ${creativeCard.expandedTicketIds.length} 项`
                                  : `拟拆工单 ${creativeCard.taskCount} 项`}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                data-testid={`open-creative-report-btn-${creativeCard.planId}`}
                                onClick={() =>
                                  openCreativeReport?.(
                                    creativeCard.planId,
                                    activeProject?.id,
                                    { mode: "drawer" },
                                  )
                                }
                                className={`${
                                  cardConverted
                                    ? "gs-btn-ghost"
                                    : "gs-btn-primary"
                                } inline-flex h-[24px] items-center gap-1 rounded-[6px] px-2.5 text-[11px] font-medium`}
                              >
                                <StudioIcon name="file-text" size="xs" />
                                <span>
                                  {cardConverted ? "查看定稿报告" : "打开创意报告"}
                                </span>
                              </button>
                              {!cardConverted && (
                                <button
                                  type="button"
                                  data-testid={`open-creative-report-fullpage-btn-${creativeCard.planId}`}
                                  onClick={() =>
                                    openCreativeReport?.(
                                      creativeCard.planId,
                                      activeProject?.id,
                                      { mode: "fullpage", navigationMode: "drill" },
                                    )
                                  }
                                  className="gs-btn-ghost inline-flex h-[24px] items-center gap-1 rounded-[6px] px-2 text-[11px] font-medium"
                                >
                                  <span>宽屏批注</span>
                                  <StudioIcon name="arrow-up-right" size="xs" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  }

                  /* 历史遗留探索长回复默认安静折叠，避免主总控对话噪音 */
                  const isLegacyExploreMsg =
                    msg.payload?.exploreTurn === true && msg.kind === "text";
                  if (isLegacyExploreMsg && !expandedLegacyExploreMsgIds[msg.id]) {
                    return (
                      <div
                        key={msg.id}
                        data-message-id={msg.id}
                        data-message-role={msg.role}
                        data-spacing-tier="tight"
                        className="gs-chat-row flex items-center gap-3"
                      >
                        <div className="h-6 w-6 shrink-0" />
                        <button
                          type="button"
                          data-testid={`legacy-explore-msg-collapsed-${msg.id}`}
                          onClick={() =>
                            setExpandedLegacyExploreMsgIds((prev) => ({
                              ...prev,
                              [msg.id]: true,
                            }))
                          }
                          className="gs-btn-ghost inline-flex max-w-full items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] gs-text-muted hover:text-[var(--gs-text)]"
                        >
                          <StudioIcon name="lightbulb" size="xs" />
                          <span className="truncate">
                            历史创意讨论已折叠 · 点击展开查看
                          </span>
                          <StudioIcon name="chevron-right" size="xs" />
                        </button>
                      </div>
                    );
                  }

                  /* 普通助手回复：去框化高可读排版 */
                  return (
                    <div
                      key={msg.id}
                      data-message-id={msg.id}
                      data-message-role={msg.role}
                      data-highlighted={highlightAttr}
                      data-spacing-tier={spacing.tier}
                      data-quote-target-id={msg.id}
                      data-quote-target-kind="assistant_message"
                      data-quote-source-label={directorMember?.displayName || "总控回复"}
                      data-quote-state={msgQuoteSummary.state}
                      onContextMenu={(e) =>
                        openChatTargetContextMenu(e, {
                          quote: buildDispatchMessageQuote(msg, "project_dispatch"),
                          copyText: msg.contentMd,
                        })
                      }
                      className={`group gs-msg-enter gs-chat-row flex items-start gap-3 transition ${highlightClass}`}
                    >
                      {directorMember ? (
                        <button
                          type="button"
                          data-testid="chat-msg-director-avatar"
                          title={`查看并设置 ${directorMember.displayName}`}
                          onClick={() =>
                            openRightDockPane?.({
                              kind: "member_profile",
                              payload: {
                                projectId: activeProject.id,
                                memberId: directorMember.memberId,
                                initialTab: "profile",
                              },
                            })
                          }
                          className="mt-0.5 shrink-0 rounded-lg transition hover:scale-105"
                        >
                          <MemberAvatar
                            kind={directorMember.kind}
                            avatar={directorMember.avatar}
                            displayName={directorMember.displayName}
                            size="sm"
                          />
                        </button>
                      ) : (
                        <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--gs-text-muted)]">
                          <StudioIcon name="bot" size="sm" />
                        </div>
                      )}
                      <div className={`min-w-0 flex-1 ${msgQuoteStateClass}`}>
                        {directorMember && (
                          <div className="mb-0.5 flex items-center gap-1.5 text-[11px]">
                            <button
                              type="button"
                              onClick={() =>
                                openRightDockPane?.({
                                  kind: "member_profile",
                                  payload: {
                                    projectId: activeProject.id,
                                    memberId: directorMember.memberId,
                                    initialTab: "profile",
                                  },
                                })
                              }
                              className="font-semibold text-[var(--gs-text)] hover:underline"
                            >
                              {directorMember.displayName}
                            </button>
                            <span className="text-[11px] text-[var(--gs-text-muted)]">
                              {(directorMember.title || formatOrgRoleLabel(directorMember.orgRole)).replaceAll("项目总管", "项目主管")}
                            </span>
                          </div>
                        )}
                        {isLegacyExploreMsg && (
                          <div className="mb-1 flex items-center justify-between gap-2">
                            <span className="text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                              历史创意讨论
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedLegacyExploreMsgIds((prev) => ({
                                  ...prev,
                                  [msg.id]: false,
                                }))
                              }
                              className="text-[11px] gs-text-muted hover:text-[var(--gs-text)]"
                            >
                              收起
                            </button>
                          </div>
                        )}
                        <MarkdownContent
                          content={msg.contentMd}
                          context={{ surface: "chat", projectId }}
                        />
                        <div className="mt-1 flex items-center justify-end gap-1.5">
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
              {isDetachedHistory && (
                <div
                  data-spacing-tier="section"
                  className="gs-chat-row flex flex-wrap items-center justify-center gap-2"
                >
                  <button
                    type="button"
                    data-testid="chat-load-newer-button"
                    disabled={loadingNewer}
                    onClick={() => void handleLoadNewer()}
                    className="gs-btn-ghost inline-flex h-[28px] items-center gap-1.5 rounded-[6px] px-3 text-[11px] font-medium disabled:opacity-50"
                  >
                    {loadingNewer ? (
                      <StudioIcon name="loader" size="xs" spin />
                    ) : (
                      <StudioIcon name="arrow-down" size="xs" />
                    )}
                    <span>{loadingNewer ? "正在加载较新消息…" : "加载较新消息"}</span>
                  </button>
                </div>
              )}
              {activePendingTurn && !persistedTrackedUserMsg && (
                <div
                  data-spacing-tier={classifyTrailingBlockSpacing(
                    lastVisibleMessage,
                    "optimistic_user",
                  )}
                  className="gs-msg-enter gs-chat-row gs-chat-inline-stack flex flex-col items-end"
                >
                  <div
                    data-testid="optimistic-user-message"
                    className="gs-user-bubble gs-selectable gs-chat-prose max-w-[86%] sm:max-w-[78%] min-w-0 rounded-2xl rounded-br-[4px] px-3.5 py-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
                  >
                    {activePendingTurn.quotes &&
                      activePendingTurn.quotes.length > 0 && (
                        <MessageQuoteList
                          quotes={activePendingTurn.quotes}
                          onJumpToSource={handleJumpToQuotedSource}
                        />
                      )}
                    {activePendingTurn.attachments &&
                      activePendingTurn.attachments.length > 0 && (
                        <div
                          data-testid="optimistic-message-attachments"
                          className={`flex flex-wrap gap-2 ${activePendingTurn.text.trim() ? "mb-2" : ""}`}
                        >
                          {activePendingTurn.attachments.map((att) => (
                            <img
                              key={att.id}
                              src={dispatchAttachmentUrl(
                                att.projectId || projectId || "",
                                att.id,
                              )}
                              alt={att.name}
                              className="h-24 w-24 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] object-cover"
                            />
                          ))}
                        </div>
                      )}
                    {activePendingTurn.text.trim() && (
                      <div>{activePendingTurn.text}</div>
                    )}
                  </div>
                  <MessageReceiptBadge state={activePendingTurn.deliveryState} />
                </div>
              )}
              {derivedStatus && (() => {
                const statusQuoteSummary = getQuotedTargetSummary(
                  quotedTargetIndex,
                  "turn-status-card",
                );
                const statusQuote = buildStatusCardQuote({
                  sourceSession: "project_dispatch",
                  stageLabel: derivedStatus.stageLabel,
                  headline: derivedStatus.headline,
                  detail: derivedStatus.detail,
                  activeWorkers: activeTurnWorkers,
                });
                return (
                  <TurnExecutionStatusCard
                    status={derivedStatus}
                    spacingTier={classifyTrailingBlockSpacing(
                      activePendingTurn && !persistedTrackedUserMsg
                        ? {
                            role: "user",
                            kind: "text",
                            createdAt: activePendingTurn.sentAt,
                          }
                        : lastVisibleMessage,
                      "status_card",
                    )}
                    activeAgent={activeAgent}
                    effectiveModelLabel={effectiveDispatcherModelLabel}
                    pendingSwitch={thread?.pendingCoordinatorSwitch ?? null}
                    activeWorkers={activeTurnWorkers}
                    l2ContractHint={activeL2ContractHint}
                    retrying={sending || recoveringTurn}
                    onRetry={() => void handleRetryTurn()}
                    onRestoreDraft={handleRestoreFailedDraft}
                    onInspectTask={(jobId, dispatchMessageId) =>
                      openExecutionDrawer("report", jobId, dispatchMessageId ?? null)
                    }
                    onOpenWorker={(jobId) =>
                      openWorkerLiveSession(jobId, {
                        projectId: activeProject.id,
                        returnView: "chat",
                      })
                    }
                    onOpenTrace={() =>
                      openExecutionDrawer("trace", null, latestActiveCapsuleId)
                    }
                    onSteerWorker={async (jobId, message) => {
                      await api.steerDispatchWorker(
                        activeProject.id,
                        jobId,
                        message,
                      );
                      await loadDispatch({ resetWindow: false });
                    }}
                    quoteTargetId="turn-status-card"
                    quoteSummary={statusQuoteSummary}
                    selected={selectedCardId === "turn-status-card"}
                    selectedWorkerId={selectedCardId}
                    onSelectStatusCard={() => setSelectedCardId("turn-status-card")}
                    onContextMenuStatusCard={(e) =>
                      openChatTargetContextMenu(e, {
                        cardId: "turn-status-card",
                        quote: statusQuote,
                        copyText: `${derivedStatus.stageLabel} · ${derivedStatus.headline}\n${derivedStatus.detail}`,
                        isCard: true,
                      })
                    }
                    onContextMenuWorkerChip={(e, w) =>
                      openChatTargetContextMenu(e, {
                        cardId: w.id,
                        quote: buildWorkerChipCardQuote({
                          sourceSession: "project_dispatch",
                          parentCardId: "turn-status-card",
                          workerId: w.id,
                          roleLabel: w.roleLabel,
                          taskTitle: w.taskTitle,
                          status: w.status,
                          livePhaseText: w.livePhaseText,
                        }),
                        copyText: `${w.roleLabel} · ${w.taskTitle}`,
                        headerLabel: `Worker 任务卡 · ${w.taskTitle}`,
                        isCard: true,
                      })
                    }
                    onJumpToReferencingMessage={() => {
                      if (statusQuoteSummary.state === "draft") {
                        textareaRef.current?.focus();
                      } else if (
                        statusQuoteSummary.referencingMessageIds.length > 0
                      ) {
                        void handleSelectOutlineMessage(
                          statusQuoteSummary.referencingMessageIds[
                            statusQuoteSummary.referencingMessageIds.length - 1
                          ]!,
                        );
                      }
                    }}
                    inlineComposer={
                      inlineQuoteTarget?.targetId === "turn-status-card" ? (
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
              <div ref={bottomRef} className="h-px shrink-0" aria-hidden="true" />
              </div>

              <ChatQuoteSelectionToolbar
                containerRef={messagesInnerRef}
                sourceSession="project_dispatch"
                active={Boolean(projectId)}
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
                visible={isDetachedHistory || showScrollToBottom}
                testId={
                  isDetachedHistory
                    ? "chat-jump-latest-button"
                    : "chat-scroll-to-bottom"
                }
                ariaLabel={isDetachedHistory ? "回到最新消息" : "回到底部"}
                title={isDetachedHistory ? "回到最新消息" : "回到底部"}
                onClick={() => {
                  if (isDetachedHistory) {
                    void handleJumpToLatest();
                  } else {
                    pinScrollContainerToBottom();
                  }
                }}
              />
            </div>

            {!isDesktopViewport && mobileOutlineOpen && outlineItems.length > 0 && (
              <ChatOutlineNav
                items={outlineItems}
                loadedMessageIds={loadedMessageIds}
                activeMessageId={activeOutlineMessageId}
                highlightedMessageId={highlightedMessageId}
                jumpingMessageId={jumpingMessageId}
                variant="mobile"
                onSelectItem={(id) => void handleSelectOutlineMessage(id)}
                onCollapse={() => setMobileOutlineOpen(false)}
              />
            )}

            {error && (
            <div className="shrink-0 px-5 sm:px-8 pb-2">
              <div className="gs-callout gs-callout-danger mx-auto flex w-full max-w-[760px] items-center justify-between gap-2 rounded-xl px-3.5 py-2 text-xs">
                <span className="min-w-0 truncate">{error}</span>
                <button
                  type="button"
                  data-testid="dispatch-inline-retry-button"
                  onClick={() => void loadDispatch({ resetWindow: false })}
                  className="gs-btn-ghost shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-medium transition"
                >
                  重试
                </button>
              </div>
            </div>
          )}

          {/* 底部悬浮统一输入浮卡 */}
          {(() => {
            const mentionMatch =
              projectMembers.length >= 2 ? /(?:^|\s)@([^\s@]*)$/.exec(draftText) : null;
            const mentionNeedle = (mentionMatch?.[1] ?? "").toLowerCase();
            const mentionFiltered = mentionMatch
              ? projectMembers.filter(
                  (m) =>
                    !mentionNeedle ||
                    (m.slug && m.slug.toLowerCase().includes(mentionNeedle)) ||
                    m.displayName.toLowerCase().includes(mentionNeedle),
                )
              : [];
            const mentionShowAll =
              Boolean(mentionMatch) &&
              (!mentionNeedle || "all".includes(mentionNeedle) || "所有人".includes(mentionNeedle));
            const mentionOpen =
              Boolean(mentionMatch) && (mentionShowAll || mentionFiltered.length > 0);
            const insertMention = (token: string) => {
              setDraftText((prev) => prev.replace(/@([^\s@]*)$/, `@${token} `));
              textareaRef.current?.focus();
            };

            const aboveShellNode = (
              <>
                {thread?.interruptedTurn && thread.status !== "planning" && (
                  <div
                    data-testid="interrupted-recovery-banner"
                    className="gs-callout gs-callout-warning mb-2 flex w-full flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2 text-xs"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <StudioIcon name="alert-triangle" size="sm" tone="warning" />
                      <span className="truncate font-medium">
                        上次调度中断：「{thread.interruptedTurn.userInput}」
                      </span>
                      <StudioHelpTip
                        title={UI_HELP_COPY.interruptedTurn.title}
                        content={UI_HELP_COPY.interruptedTurn.body}
                      />
                    </div>
                    <button
                      type="button"
                      data-testid="recover-interrupted-button"
                      disabled={recoveringTurn}
                      onClick={() => void handleRecoverInterrupted()}
                      className="gs-btn-primary rounded-lg px-3 py-1 text-[11px] font-semibold disabled:opacity-50"
                    >
                      {recoveringTurn ? "恢复中…" : "一键恢复调度"}
                    </button>
                  </div>
                )}

                {isProjectCoordinatorStale && activeProject && (
                  <div data-testid="project-coordinator-stale-bar" className="mb-2 w-full">
                    <div className="gs-stale-binding-bar">
                      <span data-testid="project-coordinator-stale-badge">
                        总控模型已移出我的模型 · 下轮自动回退
                      </span>
                      <button
                        type="button"
                        data-testid="project-coordinator-reset-auto"
                        onClick={() => {
                          void api
                            .updateProjectDispatchSettings(activeProject.id, {
                              dispatcherAgent: null,
                              dispatcherModel: null,
                            })
                            .then(() => loadDispatch({ resetWindow: false }))
                            .catch(() => undefined);
                        }}
                        className="font-medium text-[var(--gs-accent-text)] underline-offset-2 hover:underline"
                      >
                        切回自动
                      </button>
                    </div>
                  </div>
                )}

                {activeExplorePlan && !isExplorePlanConverted(activeExplorePlan)
                  ? (() => {
                      const planTargetId = `explore-plan:${activeExplorePlan.id}`;
                      const planQuoteSummary = getQuotedTargetSummary(
                        quotedTargetIndex,
                        planTargetId,
                      );
                      return (
                        <div
                          data-quote-target-id={planTargetId}
                          data-quote-target-kind="explore_plan"
                          data-quote-source-label="创意报告草案"
                          data-quote-title={activeExplorePlan.title}
                          data-quote-state={planQuoteSummary.state}
                          data-card-selected={selectedCardId === planTargetId ? "true" : "false"}
                          onClick={(e) => {
                            if (shouldIgnoreCardSelectClick(e)) return;
                            setSelectedCardId(planTargetId);
                          }}
                          onContextMenu={(e) =>
                            openChatTargetContextMenu(e, {
                              cardId: planTargetId,
                              quote: buildExplorePlanQuote(activeExplorePlan),
                              copyText: `${activeExplorePlan.title}\n${activeExplorePlan.summary}`,
                              headerLabel: `创意报告 · ${activeExplorePlan.title}`,
                              isCard: true,
                            })
                          }
                          className={`mb-1.5 flex w-full items-center justify-between gap-2 rounded-[10px] bg-[var(--muted-fill,var(--gs-surface-subtle))] px-3 py-1.5 text-[11px] gs-text-secondary gs-quote-card-selectable ${
                            planQuoteSummary.state === "draft"
                              ? "gs-quoted-target-draft"
                              : planQuoteSummary.state === "referenced"
                                ? "gs-quoted-target-referenced"
                                : ""
                          } ${selectedCardId === planTargetId ? "gs-quote-card-selected" : ""}`}
                        >
                          <span className="truncate">
                            {activeExplorePlan.revising ? "正在更新创意报告" : "创意报告待审阅"}：
                            {activeExplorePlan.title}（v{activeExplorePlan.revision} ·{" "}
                            {activeExplorePlan.tasks.length} 项拟拆工单）
                          </span>
                          <button
                            type="button"
                            data-testid="open-active-explore-plan-btn"
                            onClick={() =>
                              openCreativeReport?.(
                                activeExplorePlan.id,
                                activeProject?.id,
                                { mode: "drawer" },
                              )
                            }
                            className="gs-btn-ghost shrink-0 rounded-lg px-2 py-0.5 text-[11px] font-medium"
                          >
                            打开审阅与批注
                          </button>
                        </div>
                      );
                    })()
                  : null}
              </>
            );

            const isExplore = chatMode === "explore";
            const transientStatus =
              sending ||
              derivedStatus?.stage === "received" ||
              derivedStatus?.stage === "planning" ||
              derivedStatus?.stage === "working" ||
              derivedStatus?.stage === "timeout" ||
              derivedStatus?.stage === "failed" ? (
                <span
                  data-testid="dispatch-composer-transient-status"
                  className="inline-flex min-w-0 items-center gap-1 overflow-hidden whitespace-nowrap text-[11px]"
                >
                  {sending ? (
                    <span className="inline-flex items-center gap-1 font-medium text-[var(--foreground)]">
                      <StudioIcon name="loader" size="xs" spin />
                      <span>入队中…</span>
                    </span>
                  ) : derivedStatus?.stage === "received" ? (
                    <span className="inline-flex items-center gap-1 font-medium text-[var(--foreground)]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--brand)] gs-dot-breathe" />
                      <span>队列中…</span>
                    </span>
                  ) : derivedStatus?.stage === "planning" ? (
                    <span className="inline-flex items-center gap-1 font-medium text-[var(--muted-foreground)]">
                      <StudioIcon name="loader" size="xs" spin />
                      <span>规划中…</span>
                    </span>
                  ) : derivedStatus?.stage === "working" ? (
                    <span className="inline-flex items-center gap-1 font-medium text-[var(--muted-foreground)]">
                      <span className="h-1.5 w-1.5 rounded-full gs-dot gs-dot-success gs-dot-breathe" />
                      <span>执行中…</span>
                    </span>
                  ) : derivedStatus?.stage === "timeout" ? (
                    <span className="inline-flex items-center gap-1 font-medium gs-status-text-warning">
                      <span>等待超时</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 font-medium gs-status-text-danger">
                      <span>发送失败</span>
                    </span>
                  )}
                </span>
              ) : null;

            return (
              <UnifiedChatComposer
                variant="canvas"
                testIdPrefix="dispatch"
                shellTestId="dispatch-composer-shell"
                textareaTestId="dispatch-chat-input"
                sendButtonTestId="dispatch-chat-send"
                textareaRef={textareaRef}
                value={draftText}
                onChange={setDraftText}
                placeholder={
                  isExplore
                    ? "创意探索模式（不改代码）：描述创意想法，系统将输出可批注打磨的创意报告，定稿后再转工单…"
                    : `给「${activeProject.name}」发消息，或键入 / 调用能力…`
                }
                tone={isDraggingImages ? "drag-active" : isExplore ? "explore" : "default"}
                composerMode={chatMode}
                composerModePulse={modePulse}
                onPaste={handleComposerPaste}
                onDragOver={handleComposerDragOver}
                onDragLeave={handleComposerDragLeave}
                onDrop={handleComposerDrop}
                onKeyDown={(e) => {
                  if (e.key === "Tab" && e.shiftKey) {
                    e.preventDefault();
                    setChatMode((prev) => (prev === "explore" ? "auto" : "explore"));
                  }
                }}
                action={{
                  sending,
                  isGenerating: thread?.status === "planning",
                  canSendWhileGenerating: false,
                  canSubmit:
                    !hasUploadingAttachments &&
                    thread?.status !== "planning" &&
                    (hasSendableChatQuoteContent(draftText, pendingQuotes) ||
                      readyAttachments.length > 0 ||
                      pendingLinks.length > 0),
                  justSentPulse,
                  sendShortcut,
                }}
                onSend={() => void handleSendMessage()}
                onStop={sending ? () => sendControllerRef.current?.abort() : undefined}
                inputNode={
                  <input
                    ref={imageInputRef}
                    type="file"
                    accept={DISPATCH_IMAGE_ACCEPT}
                    multiple
                    data-testid="dispatch-image-input"
                    className="hidden"
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []);
                      e.target.value = "";
                      enqueueImageFiles(files);
                    }}
                  />
                }
                slots={{
                  aboveShell: aboveShellNode,
                  attachments: {
                    enabled: true,
                    allowLinks: true,
                    imageCount: pendingAttachments.length,
                    maxImages: DISPATCH_MESSAGE_MAX_ATTACHMENTS,
                    linkCount: pendingLinks.length,
                    maxLinks: COMPOSER_MAX_LINK_ATTACHMENTS,
                    triggerTestId: "dispatch-attach-trigger-btn",
                    menuTestId: "dispatch-attach-menu",
                    imageItemTestId: "dispatch-attach-image-item",
                    linkItemTestId: "dispatch-attach-link-item",
                    linkFormTestId: "dispatch-link-form",
                    onPickFiles: () => imageInputRef.current?.click(),
                    onAddLink: (link) =>
                      setPendingLinks((prev) =>
                        [...prev, link].slice(0, COMPOSER_MAX_LINK_ATTACHMENTS),
                      ),
                    pendingNode: (
                      <>
                        <ComposerAttachmentBar
                          projectId={projectId}
                          images={pendingAttachments}
                          error={attachmentError}
                          onDismissError={() => setAttachmentError(null)}
                          onRemoveImage={handleRemovePendingAttachment}
                          onRetryImage={handleRetryPendingAttachment}
                          onPreview={(items, index) => {
                            const target = items[index];
                            if (target && typeof openRightDockPane === "function") {
                              openRightDockPane({
                                kind: "image_viewer",
                                singletonKey: `img:${target.src}`,
                                title: target.title || target.alt,
                                payload: { ...target, gallery: items },
                              });
                              return;
                            }
                            setLightboxState({ items, index });
                          }}
                          testIdPrefix="dispatch"
                        />
                        <ComposerPendingLinksBar
                          links={pendingLinks}
                          onOpenLink={
                            rightDockActions?.canHandleExternalLink?.(
                              pendingLinks[0]?.url ?? "https://example.com",
                              "composer",
                            )
                              ? (url) => {
                                  rightDockActions?.openExternalLink?.(url, "composer");
                                }
                              : undefined
                          }
                          onRemove={(linkId) =>
                            setPendingLinks((prev) =>
                              prev.filter((item) => item.id !== linkId),
                            )
                          }
                        />
                        <ComposerPendingQuotesBar
                          testId="dispatch-pending-quotes"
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
                  mention:
                    projectMembers.length >= 2
                      ? {
                          label: "提及成员",
                          triggerTestId: "dispatch-mention-trigger-btn",
                          buttonRef: mentionBtnRef,
                          active: mentionOpen,
                          onTrigger: () => {
                            setDraftText(
                              (prev) => `${prev}${prev && !prev.endsWith(" ") ? " " : ""}@`,
                            );
                            textareaRef.current?.focus();
                          },
                          popoverNode: (
                            <ComposerPopoverAnchor
                              open={mentionOpen}
                              anchorRef={textareaRef}
                              onClose={() => undefined}
                              align="stretch"
                              role="listbox"
                              ariaLabel="提及成员"
                              testId="chat-mention-popover"
                              maxHeight={184}
                            >
                              {mentionShowAll && (
                                <button
                                  type="button"
                                  onClick={() => insertMention("all")}
                                  className="flex w-full items-center justify-between gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[12px] hover:bg-[var(--surface-hover)]"
                                >
                                  <span className="font-medium text-[var(--foreground)]">@all</span>
                                  <span className="text-[11px] text-[var(--muted-foreground)]">
                                    仅通知人类
                                  </span>
                                </button>
                              )}
                              {mentionFiltered.map((m) => (
                                <button
                                  key={m.memberId}
                                  type="button"
                                  onClick={() => insertMention(m.slug || m.displayName)}
                                  className="flex w-full items-center justify-between gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[12px] hover:bg-[var(--surface-hover)]"
                                >
                                  <span className="flex min-w-0 items-center gap-2">
                                    <MemberAvatar
                                      kind={m.kind}
                                      avatar={m.avatar}
                                      displayName={m.displayName}
                                      size="xs"
                                    />
                                    <span className="truncate font-medium text-[var(--foreground)]">
                                      @{m.displayName}
                                    </span>
                                    {m.title && (
                                      <span className="hidden truncate text-[11px] text-[var(--muted-foreground)] sm:inline">
                                        {m.title}
                                      </span>
                                    )}
                                  </span>
                                  <span className="shrink-0 text-[11px] text-[var(--muted-foreground)]">
                                    {m.kind === "human" ? "人类" : "机器人"}
                                  </span>
                                </button>
                              ))}
                            </ComposerPopoverAnchor>
                          ),
                        }
                      : undefined,
                  commands: {
                    label: "能力指令",
                    open: cuiPaletteOpen,
                    triggerTestId: "cui-slash-trigger-btn",
                    onToggle: () => setCuiPaletteOpen((prev) => !prev),
                    popoverNode:
                      cuiPaletteOpen || /^\/[a-z0-9-]*$/i.test(draftText.trim()) ? (
                        <CapabilityCuiPalette
                          skills={skills}
                          query={draftText.trim().startsWith("/") ? draftText.trim() : ""}
                          projectId={activeProject.id}
                          projectEngine={activeProject.engineType}
                          onClose={() => setCuiPaletteOpen(false)}
                          onInsertPrompt={(text) => {
                            setDraftText(text);
                            setCuiPaletteOpen(false);
                          }}
                          onRunResult={(result) => {
                            setActiveCapabilityRun(result);
                            if (typeof openRightDockPane === "function") {
                              openRightDockPane({
                                kind: "capability_run",
                                title: result.slug || undefined,
                                payload: { result },
                              });
                            } else {
                              openExecutionDrawer("report", null, null);
                            }
                            setDraftText("");
                            setCuiPaletteOpen(false);
                          }}
                        />
                      ) : null,
                  },
                  modeControl: (
                    <div className="inline-flex shrink-0 items-center gap-1">
                      <div
                        data-testid="dispatch-chat-mode-control"
                        className="relative inline-flex shrink-0 items-center"
                      >
                        {transientModeHint !== null && (
                          <span
                            key={`${transientModeHint}-${modeHintSeq}`}
                            role="status"
                            aria-live="polite"
                            data-testid="dispatch-chat-mode-hint"
                            data-mode={transientModeHint}
                            className="gs-composer-mode-hint pointer-events-none absolute bottom-[calc(100%+8px)] left-0 z-30 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap select-none"
                          >
                            <StudioIcon
                              name={transientModeHint === "explore" ? "lightbulb" : "zap"}
                              size="xs"
                              className="shrink-0"
                            />
                            <span>{transientModeHint === "explore" ? "探索" : "自动"}</span>
                          </span>
                        )}
                        <button
                          type="button"
                          role="switch"
                          aria-checked={isExplore}
                          aria-label={
                            isExplore
                              ? "当前探索模式，点击切回自动模式 (Shift+Tab)"
                              : "当前自动模式，点击切换探索模式 (Shift+Tab)"
                          }
                          title={
                            isExplore
                              ? "探索模式（只读梳理方案）· Shift+Tab 切回自动"
                              : "自动模式（直接拆单执行）· Shift+Tab 切换探索"
                          }
                          data-testid="dispatch-chat-mode-toggle"
                          data-mode={chatMode}
                          data-disabled={sending ? "true" : "false"}
                          disabled={sending}
                          onClick={() => {
                            if (sending) return;
                            void triggerHapticFeedback("selection");
                            setChatMode(isExplore ? "auto" : "explore");
                          }}
                          onKeyDown={(e) => {
                            if (sending) return;
                            if (e.key === "ArrowLeft" || e.key === "Home") {
                              e.preventDefault();
                              setChatMode("auto");
                            } else if (e.key === "ArrowRight" || e.key === "End") {
                              e.preventDefault();
                              setChatMode("explore");
                            }
                          }}
                          className="gs-composer-mode-btn inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] border-0"
                        >
                          <StudioIcon
                            name={isExplore ? "lightbulb" : "zap"}
                            size="toolbar"
                            strokeWidth={1.6}
                            weight={isExplore ? "duotone" : "regular"}
                          />
                        </button>
                      </div>

                      {outlineItems.length > 0 ? (
                        <>
                          <StudioTooltip
                            content={`会话大纲（${outlineItems.length} 条发送记录）`}
                            placement="top"
                          >
                            <button
                              ref={outlineBtnRef}
                              type="button"
                              data-testid="chat-outline-toggle"
                              data-active={
                                (isDesktopViewport ? desktopOutlineExpanded : mobileOutlineOpen)
                                  ? "true"
                                  : "false"
                              }
                              aria-expanded={
                                isDesktopViewport ? desktopOutlineExpanded : mobileOutlineOpen
                              }
                              aria-label={
                                (isDesktopViewport ? desktopOutlineExpanded : mobileOutlineOpen)
                                  ? "收起会话大纲"
                                  : `展开会话大纲（${outlineItems.length} 条）`
                              }
                              onClick={() => {
                                if (isDesktopViewport) {
                                  const next = !(userToggledDesktopOutline ?? false);
                                  if (next && executionDrawerOpen) {
                                    closeExecutionDrawer();
                                  }
                                  setUserToggledDesktopOutline(next);
                                } else {
                                  setMobileOutlineOpen((prev) => !prev);
                                }
                              }}
                              className="gs-icon-action-btn inline-flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[6px] border-0 outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand,var(--gs-ring))]"
                            >
                              <StudioIcon
                                name="chat-outline"
                                size="toolbar"
                                strokeWidth={1.6}
                                aria-hidden
                              />
                              <span className="sr-only">{outlineItems.length}</span>
                            </button>
                          </StudioTooltip>

                          {isDesktopViewport ? (
                            <ComposerPopoverAnchor
                              open={desktopOutlineExpanded}
                              anchorRef={outlineBtnRef}
                              onClose={() => setUserToggledDesktopOutline(false)}
                              width={312}
                              maxHeight={340}
                              align="start"
                              role="dialog"
                              ariaLabel="会话大纲"
                              testId="chat-outline-popover"
                              className="p-0 !border-0 gs-ring-hairline-menu bg-[var(--surface-raised,var(--gs-surface-elevated))]"
                            >
                              <div
                                data-testid="chat-outline-panel"
                                aria-label="会话大纲"
                                className="flex max-h-[332px] flex-col overflow-hidden"
                              >
                                <div className="flex shrink-0 items-center justify-between gap-2 gs-hairline-b px-3 py-2">
                                  <div className="flex min-w-0 items-center gap-1.5">
                                    <StudioIcon name="chat-outline" size="sm" tone="secondary" />
                                    <span className="truncate text-[12px] font-semibold text-[var(--foreground)]">
                                      会话大纲
                                    </span>
                                    <span className="ml-0.5 font-mono text-[11px] tabular-nums text-[var(--muted-foreground)]">
                                      {outlineItems.length}
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    data-testid="chat-outline-close-button"
                                    aria-label="收起会话大纲"
                                    onClick={() => setUserToggledDesktopOutline(false)}
                                    className="gs-icon-action-btn inline-flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-[6px] border-0"
                                  >
                                    <StudioIcon name="close" size="xs" />
                                  </button>
                                </div>

                                {outlineItems.length >= 8 ? (
                                  <div className="shrink-0 px-2.5 pt-2 pb-1">
                                    <div className="relative flex items-center">
                                      <StudioIcon
                                        name="search"
                                        size="xs"
                                        tone="muted"
                                        className="pointer-events-none absolute left-2"
                                      />
                                      <input
                                        type="text"
                                        data-testid="chat-outline-filter"
                                        value={outlineFilterQuery}
                                        onChange={(e) => setOutlineFilterQuery(e.target.value)}
                                        placeholder="筛选我的发送…"
                                        className="gs-ring-hairline h-[28px] w-full rounded-[6px] border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] pl-6 pr-6 text-[11px] text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)]"
                                      />
                                      {outlineFilterQuery ? (
                                        <button
                                          type="button"
                                          aria-label="清空大纲筛选"
                                          onClick={() => setOutlineFilterQuery("")}
                                          className="absolute right-1.5 rounded border-0 bg-transparent p-0.5 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                                        >
                                          <StudioIcon name="close" size="xs" />
                                        </button>
                                      ) : null}
                                    </div>
                                  </div>
                                ) : null}

                                <div
                                  data-testid="chat-outline-list"
                                  className="min-h-0 flex-1 space-y-0.5 overflow-y-auto overflow-x-hidden px-2 py-2"
                                >
                                  {filteredOutlineItems.length === 0 ? (
                                    <div className="px-2 py-4 text-center text-[11px] text-[var(--muted-foreground)]">
                                      没有匹配的发送记录
                                    </div>
                                  ) : (
                                    filteredOutlineItems.map((item) => {
                                      const isHighlighted = highlightedMessageId === item.id;
                                      const isActive =
                                        isHighlighted || activeOutlineMessageId === item.id;
                                      const isLoaded = loadedMessageIds.has(item.id);
                                      const isJumping = jumpingMessageId === item.id;
                                      const shortTime = formatTimeShort(item.createdAt).replace(/:\d{2}$/, "");
                                      return (
                                        <button
                                          key={item.id}
                                          type="button"
                                          data-testid={`chat-outline-item-${item.id}`}
                                          data-active={isActive ? "true" : "false"}
                                          data-highlighted={isHighlighted ? "true" : "false"}
                                          data-in-window={isLoaded ? "true" : "false"}
                                          disabled={Boolean(jumpingMessageId)}
                                          onClick={() => void handleSelectOutlineMessage(item.id)}
                                          className={`flex w-full min-w-0 items-start gap-2 rounded-[6px] border-0 px-2.5 py-2 text-left transition-colors ${
                                            isActive
                                              ? "bg-[var(--surface-selected,var(--gs-surface-hover))] font-semibold text-[var(--foreground)]"
                                              : "bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                                          }`}
                                        >
                                          <span className="mt-1.5 flex h-2 w-2 shrink-0 items-center justify-center">
                                            {isJumping ? (
                                              <StudioIcon name="loader" size="xs" tone="primary" spin />
                                            ) : (
                                              <span
                                                className={`rounded-full ${
                                                  isActive
                                                    ? "h-1.5 w-1.5 bg-[var(--brand,var(--gs-accent))]"
                                                    : isLoaded
                                                      ? "h-1.5 w-1.5 bg-[var(--muted-foreground)] opacity-70"
                                                      : "h-1.5 w-1.5 bg-[var(--muted-foreground)] opacity-45"
                                                }`}
                                              />
                                            )}
                                          </span>
                                          <div className="min-w-0 flex-1 space-y-0.5">
                                            <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--muted-foreground)]">
                                              <span className="font-mono font-medium tabular-nums">
                                                #{item.turnIndex}
                                              </span>
                                              <span className="shrink-0 font-mono tabular-nums">
                                                {!isLoaded ? "历史 · " : ""}
                                                {shortTime}
                                              </span>
                                            </div>
                                            <div className="line-clamp-2 text-pretty text-[12px] leading-[17px] text-[var(--foreground)]">
                                              {item.preview}
                                            </div>
                                          </div>
                                        </button>
                                      );
                                    })
                                  )}
                                </div>
                              </div>
                            </ComposerPopoverAnchor>
                          ) : null}
                        </>
                      ) : null}
                    </div>
                  ),
                  statusHint: transientStatus,
                }}
              />
            );
          })()}
          </div>
        </div>
      )}

      <MediaLightbox
        testId="dispatch-image-lightbox"
        open={Boolean(lightboxState)}
        items={lightboxState?.items ?? []}
        index={lightboxState?.index ?? 0}
        onIndexChange={(next) =>
          setLightboxState((prev) => (prev ? { ...prev, index: next } : null))
        }
        onClose={() => setLightboxState(null)}
        onSubmitRegionSteer={async ({ item, region, note }) => {
          const text = `[局部视觉纠偏 ${item.title || item.sourcePath || "附图"} @ (${Math.round(region.x * 100)}%,${Math.round(region.y * 100)}%,${Math.round(region.w * 100)}%×${Math.round(region.h * 100)}%)] ${note}`;
          await handleSendMessage(text, []);
        }}
      />
      {activeProject && (
        <AddMemberModal
          open={addBotOpen}
          projectId={activeProject.id}
          projectName={activeProject.name}
          existingMembers={projectMembers}
          onClose={() => setAddBotOpen(false)}
          onAdded={() => void loadOrgBoardData()}
        />
      )}
    </div>
  );
}
