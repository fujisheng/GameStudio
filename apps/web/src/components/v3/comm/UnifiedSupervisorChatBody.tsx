import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  DISPATCH_MESSAGE_MAX_ATTACHMENTS,
  type OrgMessage,
  type ProjectOrgMember,
  type SupervisorMission,
} from "@gamestudio/protocol";
import {
  api,
  dispatchAttachmentUrl,
  formatFriendlyApiError,
  isUnauthorizedApiError,
  trySilentLocalDesktopReauth,
} from "../../../lib/api";
import {
  formatCommTime,
  notifyCommThreadsChanged,
  readCommDraft,
  subscribeCommThreadsChanged,
  writeCommDraft,
  type OrgThreadV3,
} from "../../../lib/api-v3/threads";
import {
  fromOrgMessages,
  useChatOutlineScrollSpy,
} from "../../../lib/chat-outline";
import {
  COMPOSER_MAX_LINK_ATTACHMENTS,
  composeMessageTextWithLinks,
  type PendingLinkAttachment,
} from "../../../lib/composer-controls";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import { useChatAutoScroll } from "../../../lib/use-chat-auto-scroll";
import {
  DISPATCH_IMAGE_ACCEPT,
  useComposerImages,
} from "../../../lib/use-composer-images";
import {
  isSelfOrgMessage,
  isSystemOrgMessage,
} from "../../../lib/org-message-authorship";
import {
  collectConvergedExploreContext,
  collectTerminalTicketIdsFromMessages,
  evolveOrgThreadMessages,
  formatReplyPreviewSnippet,
  isActiveProgressCapsuleMessage,
  isProgressCapsuleConvergedByPlan,
  resolveInterleavedReplyAnchor,
} from "../../../lib/v3/chat-message-evolution";
import { stripInternalChatIds, type WorkerJobLike } from "../../../lib/v3/chat-bot-tree";
import { peekScopedCommSlice, toCommScope } from "../../../lib/v3/use-scoped-comm-data";
import { MarkdownContent } from "../../MarkdownContent";
import {
  ChatSenderHeaderLine,
  ChatStreamAvatar,
  resolveCurrentUserChatIdentity,
  resolveOtherHumanOrBotIdentity,
} from "../../chat/ChatSenderIdentity";
import { ChatTurnMinimapOutline } from "../../chat/ChatTurnMinimapOutline";
import { ComposerAttachmentBar } from "../../chat/ComposerAttachmentBar";
import { UnifiedChatComposer } from "../../chat/UnifiedChatComposer";
import {
  UNIFIED_BOT_BUBBLE_CLASS,
  UNIFIED_USER_BUBBLE_CLASS,
  UnifiedMessageStream,
} from "../../chat/UnifiedMessageStream";
import { ComposerPendingLinksBar } from "../../composer/ComposerPendingLinksBar";
import { ChatAutolinkText } from "../../right-dock/ChatAutolinkText";
import { StudioIcon } from "../../icons";
import { EmptyState } from "../../ui/EmptyState";
import { ErrorState } from "../../ui/ErrorState";
import { IconActionButton } from "../../ui/IconActionButton";
import { SkeletonGroup, SkeletonText } from "../../ui/Skeleton";
import { BotTurnOutcomeNotice } from "../../execution/BotTurnOutcomeNotice";
import { BotLiveTurnRow } from "./BotLiveTurnRow";
import { ChatTurnQueueStrip } from "./ChatTurnQueueStrip";
import {
  OrgMessageCard,
  hasRenderableOrgMessageCard,
  shouldSuppressMessageBodyForCard,
} from "./OrgMessageCard";
import { useBotLiveTurnStream, useMarkOrgThreadRead } from "./use-bot-live-turn-stream";
import { ActiveTasksStatusCard } from "./ActiveTasksStatusCard";

export interface UnifiedSupervisorChatBodyProps {
  projectId: string;
  directorMember: ProjectOrgMember;
  homeThread: OrgThreadV3;
  members: ReadonlyArray<ProjectOrgMember>;
  missions?: ReadonlyArray<SupervisorMission>;
  liveJobs?: ReadonlyArray<WorkerJobLike>;
  inlineBriefSlot?: ReactNode;
  onOpenReport?: (taskId: string) => void;
  onOpenPreview?: () => void;
  onOpenAgentSession?: (jobId: string) => void;
  onOpenExplorePlan?: (planId: string) => void;
  searchQuery?: string;
  mobileOutlineOpen?: boolean;
  onMobileOutlineOpenChange?: (open: boolean) => void;
}

/**
 * 统一项目主管主干会话体（直连 director home 线程 + 幂等无损历史回填 + 5 类富媒体卡片 + 实时 WS 刷新）。
 * 注意：禁止挂载 data-testid="member-chat-view"，避免与 1v1 成员私聊契约冲突。
 */
export function UnifiedSupervisorChatBody({
  projectId,
  directorMember,
  homeThread,
  members,
  missions,
  liveJobs,
  inlineBriefSlot: _inlineBriefSlot,
  onOpenReport,
  onOpenPreview,
  onOpenAgentSession,
  onOpenExplorePlan,
  searchQuery = "",
  mobileOutlineOpen: controlledMobileOutlineOpen,
  onMobileOutlineOpenChange,
}: UnifiedSupervisorChatBodyProps) {
  const studio = useOptionalStudio();
  const rightDock = useOptionalRightDockActions();
  const resolvedScope = useMemo(() => toCommScope(projectId), [projectId]);
  const messagesVersion = studio?.orgMessagesVersionByProject?.[projectId] ?? 0;
  const turnsVersion = studio?.orgTurnsVersionByProject?.[projectId] ?? 0;
  const latestTurnOutcome = studio?.latestTurnOutcomeByThreadId?.[homeThread.id] ?? null;

  const [messages, setMessages] = useState<OrgMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadedSessionKey, setLoadedSessionKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState(() => readCommDraft(resolvedScope, "supervisor"));
  const [exploreMode, setExploreMode] = useState(false);
  const [pendingLinks, setPendingLinks] = useState<PendingLinkAttachment[]>([]);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [internalMobileOutlineOpen, setInternalMobileOutlineOpen] = useState(false);
  const mobileOutlineOpen = controlledMobileOutlineOpen ?? internalMobileOutlineOpen;
  const setMobileOutlineOpen = onMobileOutlineOpenChange ?? setInternalMobileOutlineOpen;
  const [loadedMissions, setLoadedMissions] = useState<SupervisorMission[]>(
    missions ? [...missions] : [],
  );
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const lastSessionKeyRef = useRef<string | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reqSeqRef = useRef(0);
  const loadMessagesInFlightRef = useRef<Promise<void> | null>(null);
  const loadMessagesDirtyRef = useRef(false);
  const sessionKey = `${projectId}:${homeThread.id}`;

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const {
    pendingAttachments,
    readyAttachments,
    hasUploadingAttachments,
    attachmentError,
    setAttachmentError,
    isDraggingImages,
    imageInputRef,
    enqueueImageFiles,
    handleRemovePendingAttachment,
    handleRetryPendingAttachment,
    clearPendingAttachments,
    handleComposerPaste,
    handleComposerDragOver,
    handleComposerDragLeave,
    handleComposerDrop,
  } = useComposerImages(projectId, {
    scopeKey: `${projectId}:supervisor:${homeThread.id}`,
    maxImages: DISPATCH_MESSAGE_MAX_ATTACHMENTS,
  });

  useEffect(() => {
    setDraft(readCommDraft(resolvedScope, "supervisor"));
    setPendingLinks([]);
    setSendError(null);
  }, [resolvedScope, homeThread.id]);

  const updateDraft = (next: string) => {
    setDraft(next);
    writeCommDraft(resolvedScope, "supervisor", next);
  };

  const loadMessages = useCallback(async () => {
    if (loadMessagesInFlightRef.current) {
      loadMessagesDirtyRef.current = true;
      return loadMessagesInFlightRef.current;
    }
    const run = (async () => {
      do {
        loadMessagesDirtyRef.current = false;
        const seq = ++reqSeqRef.current;
        const reqSessionKey = sessionKey;
        setError(null);
        try {
          const res = await api.listOrgThreadMessages(projectId, homeThread.id);
          if (reqSeqRef.current !== seq) return;
          setMessages(Array.isArray(res?.messages) ? res.messages : []);
          setLoadedSessionKey(reqSessionKey);
        } catch (err) {
          if (reqSeqRef.current !== seq) return;
          setError(formatFriendlyApiError(err, "加载主管对话失败"));
          setLoadedSessionKey(reqSessionKey);
        } finally {
          if (reqSeqRef.current === seq) {
            setLoading(false);
          }
        }
      } while (loadMessagesDirtyRef.current);
    })().finally(() => {
      if (loadMessagesInFlightRef.current === run) {
        loadMessagesInFlightRef.current = null;
      }
    });
    loadMessagesInFlightRef.current = run;
    return run;
  }, [homeThread.id, projectId, sessionKey]);

  useEffect(() => {
    if (lastSessionKeyRef.current !== sessionKey) {
      lastSessionKeyRef.current = sessionKey;
      setMessages([]);
      setLoading(true);
      setLoadedSessionKey(null);
    }
    void loadMessages();
  }, [loadMessages, messagesVersion, sessionKey]);

  useEffect(() => {
    return subscribeCommThreadsChanged((changedId) => {
      if (changedId === projectId) {
        void loadMessages();
      }
    });
  }, [loadMessages, projectId]);

  useEffect(() => {
    if (missions !== undefined) {
      setLoadedMissions([...missions]);
      return;
    }
    if (typeof api.listProjectMissions !== "function") return;
    let active = true;
    void api
      .listProjectMissions(projectId, {
        ownerMemberId: directorMember.memberId,
        limit: 5,
      })
      .then((res) => {
        if (active && Array.isArray(res?.missions)) {
          setLoadedMissions(res.missions);
        }
      })
      .catch(() => {
        // Quiet fallback when mission endpoint is unavailable
      });
    return () => {
      active = false;
    };
  }, [directorMember.memberId, missions, projectId, messagesVersion, turnsVersion]);

  const effectiveMissions = missions ?? loadedMissions;

  const visibleMessages = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    const evolved = evolveOrgThreadMessages(messages);
    return needle
      ? evolved.filter((m) => m.bodyMd.toLowerCase().includes(needle))
      : evolved;
  }, [messages, searchQuery]);

  const {
    streamMessages,
    activeProgressCapsules,
    convergedExploreCtx,
    terminalJobIds,
    liveJobStatuses,
  } = useMemo(() => {
    const ctx = collectConvergedExploreContext(visibleMessages);
    const termIds = collectTerminalTicketIdsFromMessages(visibleMessages);
    const statusMap = new Map<string, string>();
    const jobSource = liveJobs ?? peekScopedCommSlice(resolvedScope)?.jobs ?? [];
    for (const job of jobSource) {
      const st = (job.ticketStatus ?? job.status ?? "").trim().toLowerCase();
      if (!st || !job.id) continue;
      statusMap.set(job.id, st);
      if (
        st === "completed" ||
        st === "done" ||
        st === "merged" ||
        st === "failed" ||
        st === "error" ||
        st === "canceled" ||
        st === "cancelled" ||
        st === "stopped"
      ) {
        termIds.add(job.id);
      }
    }
    const active: OrgMessage[] = [];
    const stream: OrgMessage[] = [];
    for (const msg of visibleMessages) {
      if (
        isActiveProgressCapsuleMessage(msg) &&
        !isProgressCapsuleConvergedByPlan(msg, ctx.planIds, ctx)
      ) {
        active.push(msg);
      } else {
        stream.push(msg);
      }
    }
    return {
      streamMessages: stream,
      activeProgressCapsules: active,
      convergedExploreCtx: ctx,
      terminalJobIds: termIds,
      liveJobStatuses: statusMap,
    };
  }, [liveJobs, resolvedScope, visibleMessages]);

  const messagesById = useMemo(() => {
    const map = new Map<string, OrgMessage>();
    for (const msg of messages) {
      map.set(msg.id, msg);
    }
    return map;
  }, [messages]);

  const openTurnReplay = (turnId: string) => {
    rightDock?.openRightDockPane({
      kind: "bot_turn_replay",
      payload: { projectId, turnId },
    });
  };
  const triggerMessageInList = Boolean(
    latestTurnOutcome?.triggerMessageId &&
      visibleMessages.some((m) => m.id === latestTurnOutcome.triggerMessageId),
  );

  const currentMemberId = studio?.currentMemberId ?? null;
  const currentUserId = studio?.user?.id ?? null;

  const currentUserIdentity = useMemo(
    () =>
      resolveCurrentUserChatIdentity({
        user: studio?.user ?? null,
        currentMemberId,
        studioMembers: studio?.members ?? [],
      }),
    [currentMemberId, studio?.members, studio?.user],
  );

  const directorIdentity = useMemo(
    () =>
      resolveOtherHumanOrBotIdentity({
        kind: directorMember.kind,
        displayName: directorMember.displayName,
        roleTitle: directorMember.title,
        defaultRoleTitle: "项目总控",
        avatar: directorMember.avatar ?? null,
      }),
    [directorMember.avatar, directorMember.displayName, directorMember.kind, directorMember.title],
  );

  const membersById = useMemo(() => {
    const map = new Map<string, ProjectOrgMember>();
    for (const m of members) {
      map.set(m.memberId, m);
    }
    return map;
  }, [members]);

  const openDirectorProfile = useCallback(() => {
    rightDock?.openRightDockPane({
      kind: "member_profile",
      title: `${directorMember.displayName} · 档案与设置`,
      payload: {
        projectId,
        memberId: directorMember.memberId,
        initialTab: "profile",
      },
    });
  }, [directorMember.displayName, directorMember.memberId, projectId, rightDock]);

  const outlineTurnItems = useMemo(
    () =>
      fromOrgMessages(visibleMessages, {
        currentMemberId,
        currentUserId,
        mode: "dm",
      }),
    [visibleMessages, currentMemberId, currentUserId],
  );
  const activeOutlineId = useChatOutlineScrollSpy({
    containerRef: scrollRef,
    items: outlineTurnItems,
    enabled: outlineTurnItems.length >= 2,
    pinnedId: highlightedMsgId,
  });
  const lastVisibleMsg = visibleMessages[visibleMessages.length - 1];
  const liveTurn = useBotLiveTurnStream({
    projectId,
    threadId: homeThread.id,
    persistedMessages: messages,
    fallbackActiveTurnStatus: homeThread.activeTurnStatus ?? null,
    fallbackActiveMemberId: directorMember.memberId,
    onRequestReconcile: () => void loadMessages(),
  });
  const liveReplyAnchor = useMemo(() => {
    if (!liveTurn.triggerMessageId) return null;
    const target = messagesById.get(liveTurn.triggerMessageId);
    if (!target) return null;
    const lastMsg = visibleMessages[visibleMessages.length - 1];
    if (lastMsg && lastMsg.id === target.id) return null;
    return {
      messageId: target.id,
      preview: formatReplyPreviewSnippet(target.bodyMd || target.subject || "原消息"),
    };
  }, [liveTurn.triggerMessageId, messagesById, visibleMessages]);
  useMarkOrgThreadRead({
    projectId,
    threadId: homeThread.id,
    lastMessageId: messages[messages.length - 1]?.id ?? null,
    dataReady: !loading && loadedSessionKey === sessionKey,
  });
  const {
    handleScroll,
    showScrollToBottom,
    hasNewMessages,
    scrollToBottom,
    notifyUserSentMessage,
    pauseAutoFollow,
  } = useChatAutoScroll({
    scrollRef,
    innerRef,
    sessionKey,
    dataReady: !loading && loadedSessionKey === sessionKey,
    contentVersion: `${streamMessages.length}:${activeProgressCapsules.length}:${lastVisibleMsg?.id ?? ""}:${lastVisibleMsg?.bodyMd.length ?? 0}:${liveTurn.streamVersion}`,
    tailKey: `${streamMessages.length}:${activeProgressCapsules.length}:${lastVisibleMsg?.id ?? ""}:${liveTurn.isActive ? 1 : 0}`,
  });

  const handleSelectOutlineTurn = useCallback((turnId: string) => {
    const container = scrollRef.current;
    if (!container) return;
    pauseAutoFollow();
    const escaped =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(turnId)
        : turnId.replace(/["\\]/g, "\\$&");
    const target = container.querySelector<HTMLElement>(
      `[data-outline-turn-id="${escaped}"]`,
    );
    target?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    setHighlightedMsgId(turnId);
    if (highlightTimerRef.current !== null) {
      clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedMsgId((cur) => (cur === turnId ? null : cur));
    }, 1800);
  }, [pauseAutoFollow]);

  const canSubmit =
    !hasUploadingAttachments &&
    Boolean(draft.trim() || pendingLinks.length > 0 || readyAttachments.length > 0);

  const handleSend = async () => {
    if (!canSubmit || sending) return;
    const textWithLinks = composeMessageTextWithLinks(draft, pendingLinks);
    const attachmentIds = readyAttachments
      .map((att) => att.id)
      .filter((id): id is string => Boolean(id));
    const imageLines = readyAttachments
      .filter((att) => Boolean(att.id))
      .map((att) => `![${att.name}](${dispatchAttachmentUrl(projectId, att.id)})`);
    const bodyMd = [textWithLinks, ...imageLines].filter(Boolean).join("\n\n");
    if (!bodyMd.trim() && attachmentIds.length === 0) return;

    setSending(true);
    setSendError(null);
    try {
      const sendSeq = reqSeqRef.current;
      const posted = await api.postOrgThreadMessage(projectId, homeThread.id, {
        msgType: "chat",
        subject: "",
        bodyMd,
        mode: exploreMode ? "explore" : "auto",
        ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
      });
      updateDraft("");
      setPendingLinks([]);
      clearPendingAttachments();
      liveTurn.beginOptimisticPending(
        directorMember.memberId,
        posted?.message?.id ?? null,
      );
      notifyUserSentMessage();
      notifyCommThreadsChanged(projectId);
      studio?.bumpOrgMessagesVersion?.(projectId);
      if (reqSeqRef.current !== sendSeq) return;
      await loadMessages();
    } catch (err) {
      setSendError(formatFriendlyApiError(err, "发送失败，草稿已保留"));
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      data-testid="unified-supervisor-chat-body"
      data-home-thread-id={homeThread.id}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-bg))]"
    >
      <UnifiedMessageStream
        variant="canvas"
        scrollRef={scrollRef}
        innerRef={innerRef}
        onScroll={handleScroll}
        showScrollToBottom={showScrollToBottom}
        hasNewMessages={hasNewMessages}
        onScrollToBottom={() => scrollToBottom("smooth")}
        scrollToBottomTestId="supervisor-scroll-to-bottom"
        featherDeps={[visibleMessages.length, loading]}
        overlays={
          <ChatTurnMinimapOutline
            items={outlineTurnItems}
            activeId={activeOutlineId}
            highlightedId={highlightedMsgId}
            onSelectTurn={handleSelectOutlineTurn}
            mobileOpen={mobileOutlineOpen}
            onMobileOpenChange={setMobileOutlineOpen}
            hideDefaultMobileTrigger
          />
        }
      >
        {loading && messages.length === 0 ? (
          <SkeletonGroup label="正在加载主管对话">
            <SkeletonText lines={4} />
          </SkeletonGroup>
        ) : error && messages.length === 0 ? (
          <ErrorState
            size="sm"
            title="主管对话加载失败"
            message={formatFriendlyApiError(error)}
            retryLabel={isUnauthorizedApiError(error) ? "重新连接" : "重试"}
            onRetry={() => {
              if (isUnauthorizedApiError(error)) {
                void trySilentLocalDesktopReauth().finally(() => void loadMessages());
              } else {
                void loadMessages();
              }
            }}
          />
        ) : streamMessages.length === 0 && activeProgressCapsules.length === 0 ? (
          <EmptyState
            size="sm"
            icon="sparkles"
            title={`向 ${directorIdentity.displayName} 下达项目需求`}
            description="支持统一根任务推进、方案探索、团队分工与实时进度卡片。"
          />
        ) : (
          streamMessages.map((msg, msgIdx) => {
            const isSelf = isSelfOrgMessage(msg, {
              currentMemberId,
              currentUserId,
            });
            const isSystem = isSystemOrgMessage(msg);
            const payload = (msg.payload ?? {}) as Record<string, unknown>;
            const botTurnId =
              typeof payload.botTurnId === "string" ? payload.botTurnId : null;
            const legacyRole =
              typeof payload.legacyRole === "string"
                ? payload.legacyRole.trim().toLowerCase()
                : null;
            const hasCardKind = Boolean(
              (typeof payload.cardKind === "string" && payload.cardKind.trim()) ||
                (typeof payload.card === "string" && payload.card.trim()) ||
                (typeof payload.kind === "string" && payload.kind.trim()),
            );
            const authorMember = msg.authorMemberId
              ? membersById.get(msg.authorMemberId)
              : undefined;
            const hasKnownBotSource =
              Boolean(authorMember && authorMember.kind !== "human") ||
              msg.authorKind === "bot" ||
              msg.authorKind === "agent" ||
              msg.authorKind === "pipeline" ||
              legacyRole === "dispatcher" ||
              hasCardKind ||
              Boolean(botTurnId);
            const peerIdentity = authorMember
              ? resolveOtherHumanOrBotIdentity({
                  kind: authorMember.kind,
                  displayName: authorMember.displayName,
                  roleTitle: authorMember.title,
                  defaultRoleTitle:
                    authorMember.memberId === directorMember.memberId
                      ? "项目总控"
                      : "AI 伙伴",
                  avatar: authorMember.avatar ?? null,
                })
              : directorIdentity;

            if (isSelf) {
              return (
                <div
                  key={msg.id}
                  data-testid={`supervisor-msg-${msg.id}`}
                  data-outline-turn-id={msg.id}
                  data-outline-role="user"
                  className={`flex min-w-0 items-start justify-end gap-2.5 transition ${
                    highlightedMsgId === msg.id ? "gs-message-jump-highlight" : ""
                  }`}
                >
                  <div className="flex min-w-0 max-w-[calc(100%-46px)] sm:max-w-[78%] flex-col items-end gap-1">
                    <ChatSenderHeaderLine
                      align="right"
                      displayName={currentUserIdentity.displayName}
                      roleTitle={currentUserIdentity.roleTitle}
                      timestamp={formatCommTime(msg.createdAt)}
                    />
                    <div data-bubble-tail="right" className={UNIFIED_USER_BUBBLE_CLASS}>
                      <ChatAutolinkText text={msg.bodyMd} />
                      <OrgMessageCard
                        projectId={projectId}
                        message={msg}
                        members={members}
                        onOpenReport={onOpenReport}
                        onOpenPreview={onOpenPreview}
                        onOpenAgentSession={onOpenAgentSession}
                        onOpenExplorePlan={onOpenExplorePlan}
                        onActionDone={() => void loadMessages()}
                      />
                    </div>
                    {latestTurnOutcome && latestTurnOutcome.triggerMessageId === msg.id ? (
                      <BotTurnOutcomeNotice
                        turnOutcome={latestTurnOutcome}
                        onOpenReplay={openTurnReplay}
                        onOpenModelSettings={() => studio?.openSettings("models")}
                      />
                    ) : null}
                  </div>
                  <div className="mt-0.5 shrink-0">
                    <ChatStreamAvatar identity={currentUserIdentity} />
                  </div>
                </div>
              );
            }

            if (isSystem || (!authorMember && !hasKnownBotSource)) {
              if (!msg.bodyMd.trim() && !hasRenderableOrgMessageCard(msg)) {
                return null;
              }
              return (
                <div
                  key={msg.id}
                  data-testid={`supervisor-msg-${msg.id}`}
                  data-sender-kind="system"
                  className="flex min-w-0 items-start gap-2.5"
                >
                  <span
                    data-testid="system-message-avatar-icon"
                    data-avatar-shape="circle"
                    aria-hidden="true"
                    className="mt-0.5 inline-flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-full bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-muted))]"
                  >
                    <StudioIcon name="info" size="sm" strokeWidth={1.75} aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <ChatSenderHeaderLine
                      displayName="系统"
                      timestamp={formatCommTime(msg.createdAt)}
                    />
                    {msg.bodyMd.trim() && !shouldSuppressMessageBodyForCard(msg) ? (
                      <div className="mt-1 min-w-0 break-words text-[13px] leading-[19px] text-[var(--muted-foreground,var(--gs-text-secondary))]">
                        <MarkdownContent
                          content={stripInternalChatIds(msg.bodyMd)}
                          context={{ surface: "chat", projectId }}
                        />
                      </div>
                    ) : null}
                    <OrgMessageCard
                      projectId={projectId}
                      message={msg}
                      members={members}
                      onOpenReport={onOpenReport}
                      onOpenPreview={onOpenPreview}
                      onOpenAgentSession={onOpenAgentSession}
                      onOpenExplorePlan={onOpenExplorePlan}
                      onActionDone={() => void loadMessages()}
                    />
                  </div>
                </div>
              );
            }

            if (!msg.bodyMd.trim() && !hasRenderableOrgMessageCard(msg)) {
              return null;
            }

            const replyAnchor = resolveInterleavedReplyAnchor(
              msg,
              msgIdx,
              streamMessages,
              messagesById,
            );

            return (
              <div
                key={msg.id}
                data-testid={`supervisor-msg-${msg.id}`}
                data-outline-turn-id={msg.id}
                data-outline-role="assistant"
                className={`group flex min-w-0 items-start gap-2.5 transition ${
                  highlightedMsgId === msg.id ? "gs-message-jump-highlight" : ""
                }`}
              >
                <button
                  type="button"
                  aria-label={`查看 ${peerIdentity.displayName} 资料`}
                  onClick={openDirectorProfile}
                  className="mt-0.5 shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
                >
                  <ChatStreamAvatar
                    identity={peerIdentity}
                    status="idle"
                  />
                </button>
                <div className="min-w-0 flex-1">
                  <ChatSenderHeaderLine
                    displayName={peerIdentity.displayName}
                    roleTitle={peerIdentity.roleTitle}
                    timestamp={formatCommTime(msg.createdAt)}
                    onClickName={openDirectorProfile}
                    actions={
                      botTurnId ? (
                        <div className="opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                          <IconActionButton
                            icon="history"
                            size="sm"
                            label="回放回合"
                            tooltip="回放回合"
                            testId={`msg-replay-turn-${msg.id}`}
                            onClick={() =>
                              rightDock?.openRightDockPane({
                                kind: "bot_turn_replay",
                                payload: { projectId, turnId: botTurnId },
                              })
                            }
                          />
                        </div>
                      ) : null
                    }
                  />
                  {replyAnchor ? (
                    <button
                      type="button"
                      data-testid={`msg-reply-anchor-${msg.id}`}
                      onClick={() => handleSelectOutlineTurn(replyAnchor.targetId)}
                      className="gs-comm-reply-anchor mt-0.5"
                    >
                      <span className="truncate">↩ 回应「{replyAnchor.preview}」</span>
                    </button>
                  ) : null}
                  {msg.bodyMd.trim() && !shouldSuppressMessageBodyForCard(msg) ? (
                    <div data-bubble-tail="left" className={`mt-1 ${UNIFIED_BOT_BUBBLE_CLASS}`}>
                      <MarkdownContent
                        content={msg.bodyMd}
                        context={{ surface: "chat", projectId }}
                      />
                    </div>
                  ) : null}
                  <OrgMessageCard
                    projectId={projectId}
                    message={msg}
                    members={members}
                    onOpenReport={onOpenReport}
                    onOpenPreview={onOpenPreview}
                    onOpenAgentSession={onOpenAgentSession}
                    onOpenExplorePlan={onOpenExplorePlan}
                    onActionDone={() => void loadMessages()}
                  />
                </div>
              </div>
            );
          })
        )}

        <ActiveTasksStatusCard
          projectId={projectId}
          activeCapsuleMessages={activeProgressCapsules}
          missions={effectiveMissions}
          convergedPlanIds={convergedExploreCtx.planIds}
          convergedExploreTitles={convergedExploreCtx.normalizedTitles}
          convergedExploreLatestAt={convergedExploreCtx.latestConvergedAt}
          terminalJobIds={terminalJobIds}
          liveJobStatuses={liveJobStatuses}
          onOpenAgentSession={onOpenAgentSession}
          onOpenExplorePlan={onOpenExplorePlan}
          onOpenReport={onOpenReport}
          onJumpToMessage={handleSelectOutlineTurn}
        />

        {liveTurn.isActive ? (
          <BotLiveTurnRow
            projectId={projectId}
            identity={directorIdentity}
            statusLabel={liveTurn.statusLabel}
            draftText={liveTurn.draftText}
            replyAnchor={liveReplyAnchor}
            onJumpToMessage={handleSelectOutlineTurn}
            onClickAvatar={openDirectorProfile}
          />
        ) : null}

        {latestTurnOutcome && !triggerMessageInList ? (
          <BotTurnOutcomeNotice
            turnOutcome={latestTurnOutcome}
            onOpenReplay={openTurnReplay}
            onOpenModelSettings={() => studio?.openSettings("models")}
          />
        ) : null}
      </UnifiedMessageStream>

      <UnifiedChatComposer
        variant="canvas"
        testIdPrefix="dispatch-chat"
        textareaTestId="dispatch-chat-input"
        sendButtonTestId="dispatch-chat-send"
        value={draft}
        onChange={updateDraft}
        placeholder={
          exploreMode
            ? `与 ${directorIdentity.displayName} 探索方案与思路…`
            : `给主管「${directorIdentity.displayName}」发需求…`
        }
        tone={isDraggingImages ? "drag-active" : exploreMode ? "explore" : "default"}
        composerMode={exploreMode ? "explore" : "auto"}
        action={{
          sending,
          isGenerating: liveTurn.isActive,
          canSendWhileGenerating: true,
          canSubmit,
          sendShortcut: studio?.sendShortcut ?? "enter",
        }}
        onSend={() => void handleSend()}
        onPaste={handleComposerPaste}
        onDragOver={handleComposerDragOver}
        onDragLeave={handleComposerDragLeave}
        onDrop={handleComposerDrop}
        inputNode={
          <input
            ref={imageInputRef}
            type="file"
            accept={DISPATCH_IMAGE_ACCEPT}
            multiple
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              enqueueImageFiles(files);
            }}
          />
        }
        slots={{
          aboveShell: (
            <>
              <ChatTurnQueueStrip
                activeTurns={liveTurn.activeTurns}
                messages={messages}
                onJumpToMessage={handleSelectOutlineTurn}
              />
              {error && messages.length > 0 ? (
                <div
                  role="alert"
                  className="gs-callout gs-callout-danger mb-1.5 flex items-center justify-between gap-2 rounded-[8px] px-3 py-1.5 text-[12px]"
                >
                  <span className="min-w-0 truncate">{formatFriendlyApiError(error)}</span>
                  <button
                    type="button"
                    data-testid={
                      isUnauthorizedApiError(error)
                        ? "chat-reconnect-auth-btn"
                        : "supervisor-chat-retry-btn"
                    }
                    onClick={() => {
                      if (isUnauthorizedApiError(error)) {
                        void trySilentLocalDesktopReauth().finally(() => void loadMessages());
                      } else {
                        void loadMessages();
                      }
                    }}
                    className="gs-btn-ghost shrink-0 rounded-[6px] px-2 py-0.5 text-[11px] font-medium"
                  >
                    {isUnauthorizedApiError(error) ? "重新连接" : "重试"}
                  </button>
                </div>
              ) : null}
              {sendError ? (
                <div
                  role="alert"
                  data-testid="dispatch-chat-send-error"
                  className="gs-callout gs-callout-danger mb-1.5 flex items-center justify-between gap-2 rounded-[8px] px-3 py-1.5 text-[12px]"
                >
                  <span className="min-w-0 truncate">{formatFriendlyApiError(sendError)}</span>
                  {isUnauthorizedApiError(sendError) ? (
                    <button
                      type="button"
                      data-testid="chat-reconnect-auth-btn"
                      onClick={() => {
                        void trySilentLocalDesktopReauth().finally(() => {
                          setSendError(null);
                          void loadMessages();
                        });
                      }}
                      className="gs-btn-ghost shrink-0 rounded-[6px] px-2 py-0.5 text-[11px] font-medium"
                    >
                      重新连接
                    </button>
                  ) : null}
                </div>
              ) : null}
            </>
          ),
          modeOption: {
            kind: "toggle",
            label: "探索模式",
            description: "先调研拆解方案，不立即派发执行工单",
            icon: "search",
            active: exploreMode,
            activeChipLabel: "探索",
            resetLabel: "退出探索模式",
            tone: "info",
            onChange: setExploreMode,
            menuItemTestId: "dispatch-chat-mode-explore",
            chipTestId: "dispatch-chat-mode-explore-chip",
          },
          attachments: {
            enabled: true,
            allowLinks: true,
            imageCount: pendingAttachments.length,
            maxImages: DISPATCH_MESSAGE_MAX_ATTACHMENTS,
            linkCount: pendingLinks.length,
            maxLinks: COMPOSER_MAX_LINK_ATTACHMENTS,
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
                  testIdPrefix="dispatch-chat"
                />
                <ComposerPendingLinksBar
                  testId="dispatch-chat-pending-links"
                  links={pendingLinks}
                  onOpenLink={
                    rightDock?.openExternalLink
                      ? (url) => rightDock.openExternalLink?.(url, "composer")
                      : undefined
                  }
                  onRemove={(id) =>
                    setPendingLinks((prev) => prev.filter((item) => item.id !== id))
                  }
                />
              </>
            ),
          },
        }}
      />
    </div>
  );
}
