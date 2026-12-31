import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DISPATCH_MESSAGE_MAX_ATTACHMENTS,
  isBotMemberKind,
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
  createMemberSession,
  formatCommTime,
  notifyCommThreadsChanged,
  readCommDraft,
  subscribeCommThreadsChanged,
  writeCommDraft,
  type OrgThreadV3,
} from "../../../lib/api-v3/threads";
import {
  COMPOSER_MAX_LINK_ATTACHMENTS,
  composeMessageTextWithLinks,
  type PendingLinkAttachment,
} from "../../../lib/composer-controls";
import { isSelfOrgMessage } from "../../../lib/org-message-authorship";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import {
  toCommScope,
  upsertScopedCommThread,
  type CommScope,
} from "../../../lib/v3/use-scoped-comm-data";
import { useChatAutoScroll } from "../../../lib/use-chat-auto-scroll";
import {
  DISPATCH_IMAGE_ACCEPT,
  useComposerImages,
} from "../../../lib/use-composer-images";
import { MemberAvatar } from "../../MemberAvatar";
import { MarkdownContent } from "../../MarkdownContent";
import {
  evolveOrgThreadMessages,
  formatReplyPreviewSnippet,
  resolveInterleavedReplyAnchor,
} from "../../../lib/v3/chat-message-evolution";
import {
  fromOrgMessages,
  useChatOutlineScrollSpy,
} from "../../../lib/chat-outline";
import { ChatTurnMinimapOutline } from "../../chat/ChatTurnMinimapOutline";
import {
  ChatSenderHeaderLine,
  ChatStreamAvatar,
  resolveCurrentUserChatIdentity,
  resolveOtherHumanOrBotIdentity,
} from "../../chat/ChatSenderIdentity";
import { ComposerAttachmentBar } from "../../chat/ComposerAttachmentBar";
import { UnifiedChatComposer } from "../../chat/UnifiedChatComposer";
import { UnifiedChatHeader } from "../../chat/UnifiedChatHeader";
import {
  UNIFIED_BOT_BUBBLE_CLASS,
  UNIFIED_USER_BUBBLE_CLASS,
  UnifiedMessageStream,
} from "../../chat/UnifiedMessageStream";
import { ComposerPendingLinksBar } from "../../composer/ComposerPendingLinksBar";
import { StudioIcon } from "../../icons";
import { ChatAutolinkText } from "../../right-dock/ChatAutolinkText";
import { EmptyState } from "../../ui/EmptyState";
import { ErrorState } from "../../ui/ErrorState";
import { IconActionButton } from "../../ui/IconActionButton";
import { useMenuTrigger, type MenuItem } from "../../ui/Menu";
import { useIsCompactViewport } from "../../ui/Sheet";
import { SkeletonGroup, SkeletonText } from "../../ui/Skeleton";
import { BotTurnOutcomeNotice } from "../../execution/BotTurnOutcomeNotice";
import { AvatarRunningAura } from "./AvatarRunningAura";
import { BotLiveTurnRow } from "./BotLiveTurnRow";
import { ChatTurnQueueStrip } from "./ChatTurnQueueStrip";
import {
  OrgMessageCard,
  hasRenderableOrgMessageCard,
  shouldSuppressMessageBodyForCard,
  type OrgMessageCardProps,
} from "./OrgMessageCard";
import { useBotLiveTurnStream, useMarkOrgThreadRead } from "./use-bot-live-turn-stream";

export interface MemberChatViewProps {
  scope?: CommScope;
  projectId: string;
  member: ProjectOrgMember;
  sessions: ReadonlyArray<OrgThreadV3>;
  activeThreadId?: string;
  missions?: ReadonlyArray<SupervisorMission>;
  headerActions?: React.ReactNode;
  mobileStatusSubtitle?: string | null;
  onSelectSession?: (threadId: string) => void;
  onSessionCreated?: (thread: OrgThreadV3) => void;
  onOpenReport?: (taskId: string) => void;
  onOpenPreview?: () => void;
  onOpenAgentSession?: (jobId: string) => void;
  onOpenExplorePlan?: (planId: string) => void;
  onResolveDecision?: OrgMessageCardProps["onResolveDecision"];
  onBack?: () => void;
  backLabel?: string;
}

/**
 * UI v3 1v1 成员私聊视图（统一 max-w-[760px]、48px/48px+safe-area 顶栏、无框消息流与 UnifiedChatComposer）。
 */
export function MemberChatView({
  scope,
  projectId,
  member,
  sessions,
  activeThreadId,
  missions: _missions,
  headerActions,
  mobileStatusSubtitle,
  onSelectSession,
  onSessionCreated,
  onOpenReport,
  onOpenPreview,
  onOpenAgentSession,
  onOpenExplorePlan,
  onResolveDecision,
  onBack,
  backLabel,
}: MemberChatViewProps) {
  const studio = useOptionalStudio();
  const rightDock = useOptionalRightDockActions();
  const isCompact = useIsCompactViewport();
  const resolvedScope = useMemo(
    () => scope ?? toCommScope(projectId),
    [projectId, scope],
  );
  const isBot = isBotMemberKind(member.kind);
  const messagesVersion = studio?.orgMessagesVersionByProject?.[projectId] ?? 0;

  const activeThread = useMemo(
    () =>
      (activeThreadId
        ? sessions.find((s) => s.id === activeThreadId)
        : sessions[0]) ?? null,
    [activeThreadId, sessions],
  );

  const draftScope = `dm:${member.memberId}:${activeThread?.id ?? "new"}`;

  const [messages, setMessages] = useState<OrgMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadedSessionKey, setLoadedSessionKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState(() => readCommDraft(resolvedScope, draftScope));
  const [pendingLinks, setPendingLinks] = useState<PendingLinkAttachment[]>([]);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [creatingSession, setCreatingSession] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [mobileOutlineOpen, setMobileOutlineOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const lastSessionKeyRef = useRef<string | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sessionKey = `${projectId}:${member.memberId}:${activeThread?.id ?? "new"}`;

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
    scopeKey: `${projectId}:dm:${member.memberId}:${activeThread?.id ?? "new"}`,
    maxImages: DISPATCH_MESSAGE_MAX_ATTACHMENTS,
  });

  useEffect(() => {
    setDraft(readCommDraft(resolvedScope, draftScope));
    setPendingLinks([]);
    setSendError(null);
  }, [resolvedScope, draftScope]);

  const updateDraft = (next: string) => {
    setDraft(next);
    writeCommDraft(resolvedScope, draftScope, next);
  };

  const reqSeqRef = useRef(0);
  const loadMessages = useCallback(async () => {
    const reqSessionKey = sessionKey;
    if (!activeThread) {
      reqSeqRef.current += 1;
      setMessages([]);
      setLoading(false);
      setLoadedSessionKey(reqSessionKey);
      return;
    }
    const seq = ++reqSeqRef.current;
    setError(null);
    try {
      const res = await api.listOrgThreadMessages(projectId, activeThread.id);
      if (reqSeqRef.current !== seq) return;
      setMessages(res.messages ?? []);
      setLoadedSessionKey(reqSessionKey);
    } catch (err) {
      if (reqSeqRef.current !== seq) return;
      setError(formatFriendlyApiError(err, "加载会话消息失败"));
      setLoadedSessionKey(reqSessionKey);
    } finally {
      if (reqSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [activeThread, projectId, sessionKey]);

  useEffect(() => {
    if (lastSessionKeyRef.current !== sessionKey) {
      lastSessionKeyRef.current = sessionKey;
      setMessages([]);
      setLoadedSessionKey(null);
      if (activeThread) {
        setLoading(true);
      }
    }
    void loadMessages();
  }, [activeThread, loadMessages, messagesVersion, sessionKey]);

  useEffect(() => {
    return subscribeCommThreadsChanged((changedId) => {
      if (changedId === projectId) {
        void loadMessages();
      }
    });
  }, [loadMessages, projectId]);

  const latestTurnOutcome = activeThread
    ? (studio?.latestTurnOutcomeByThreadId?.[activeThread.id] ?? null)
    : null;
  const openTurnReplay = (turnId: string) => {
    rightDock?.openRightDockPane({
      kind: "bot_turn_replay",
      payload: { projectId, turnId },
    });
  };

  const visibleMessages = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    const evolved = evolveOrgThreadMessages(messages);
    return needle
      ? evolved.filter((m) => m.bodyMd.toLowerCase().includes(needle))
      : evolved;
  }, [messages, searchQuery]);

  const messagesById = useMemo(() => {
    const map = new Map<string, OrgMessage>();
    for (const msg of messages) {
      map.set(msg.id, msg);
    }
    return map;
  }, [messages]);

  const openProfile = useCallback(() => {
    rightDock?.openRightDockPane({
      kind: "member_profile",
      title: `${member.displayName} · 档案与设置`,
      payload: {
        projectId,
        memberId: member.memberId,
        initialTab: "profile",
      },
    });
  }, [member.displayName, member.memberId, projectId, rightDock]);

  const handleCreateSession = async () => {
    if (creatingSession) return;
    setCreatingSession(true);
    setSendError(null);
    try {
      const created = await createMemberSession(
        projectId,
        member.memberId,
        `与${member.displayName}的新会话`,
        studio?.currentMemberId ?? null,
      );
      upsertScopedCommThread(resolvedScope, created);
      notifyCommThreadsChanged(resolvedScope);
      onSessionCreated?.(created);
      onSelectSession?.(created.id);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "创建会话失败");
    } finally {
      setCreatingSession(false);
    }
  };

  const canSubmit =
    !hasUploadingAttachments &&
    Boolean(draft.trim() || pendingLinks.length > 0 || readyAttachments.length > 0);

  const handleSend = async () => {
    if (!canSubmit || sending) return;
    const textWithLinks = composeMessageTextWithLinks(draft, pendingLinks);
    const imageLines = readyAttachments
      .filter((att) => Boolean(att.id))
      .map((att) => `![${att.name}](${dispatchAttachmentUrl(projectId, att.id)})`);
    const bodyMd = [textWithLinks, ...imageLines].filter(Boolean).join("\n\n");
    if (!bodyMd.trim()) return;

    setSending(true);
    setSendError(null);
    try {
      let targetThread = activeThread;
      if (!targetThread) {
        targetThread = await createMemberSession(
          projectId,
          member.memberId,
          draft.trim().slice(0, 28) || `与${member.displayName}的对话`,
          studio?.currentMemberId ?? null,
        );
        upsertScopedCommThread(resolvedScope, targetThread);
        onSessionCreated?.(targetThread);
        onSelectSession?.(targetThread.id);
      }
      const sendSeq = reqSeqRef.current;
      const attachmentIds = readyAttachments
        .map((att) => att.id)
        .filter((id): id is string => Boolean(id));
      const posted = await api.postOrgThreadMessage(projectId, targetThread.id, {
        msgType: "chat",
        subject: "",
        bodyMd,
        ...(attachmentIds.length > 0 ? { payload: { attachmentIds } } : {}),
      });
      updateDraft("");
      setPendingLinks([]);
      clearPendingAttachments();
      if (isBot) {
        liveTurn.beginOptimisticPending(
          member.memberId,
          posted?.message?.id ?? null,
        );
      }
      notifyUserSentMessage();
      notifyCommThreadsChanged(projectId);
      studio?.bumpOrgMessagesVersion?.(projectId);
      if (reqSeqRef.current !== sendSeq) return;
      const reloadSeq = ++reqSeqRef.current;
      const res = await api.listOrgThreadMessages(projectId, targetThread.id);
      if (reqSeqRef.current !== reloadSeq) return;
      setMessages(res.messages ?? []);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "发送失败，草稿已保留");
    } finally {
      setSending(false);
    }
  };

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

  const peerIdentity = useMemo(
    () =>
      resolveOtherHumanOrBotIdentity({
        kind: member.kind,
        displayName: member.displayName,
        roleTitle: member.title,
        defaultRoleTitle: isBot ? "AI 伙伴" : "协作成员",
        avatar: member.avatar ?? null,
      }),
    [isBot, member.avatar, member.displayName, member.kind, member.title],
  );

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
    threadId: activeThread?.id ?? null,
    persistedMessages: messages,
    fallbackActiveTurnStatus: activeThread?.activeTurnStatus ?? null,
    fallbackActiveMemberId: member.memberId,
    enabled: isBot,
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
    threadId: activeThread?.id ?? null,
    lastMessageId: messages[messages.length - 1]?.id ?? null,
    dataReady: Boolean(activeThread) && !loading && loadedSessionKey === sessionKey,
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
    contentVersion: `${visibleMessages.length}:${lastVisibleMsg?.id ?? ""}:${lastVisibleMsg?.bodyMd.length ?? 0}:${liveTurn.streamVersion}`,
    tailKey: `${visibleMessages.length}:${lastVisibleMsg?.id ?? ""}:${liveTurn.isActive ? 1 : 0}`,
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

  const titleMenuItems: MenuItem[] = [
    {
      id: "profile",
      label: "查看成员档案",
      icon: "user-cog",
      testId: "member-chat-menu-profile",
      onSelect: openProfile,
    },
    {
      id: "new-session",
      label: "新建会话",
      icon: "message-square-plus",
      disabled: creatingSession,
      testId: "member-chat-menu-new-session",
      onSelect: () => void handleCreateSession(),
    },
    {
      id: "search",
      label: searchOpen ? "收起搜索" : "搜索会话消息",
      icon: "search",
      testId: "member-chat-menu-search",
      onSelect: () => setSearchOpen((v) => !v),
    },
    ...(outlineTurnItems.length >= 2
      ? [
          {
            id: "outline",
            label: "会话大纲",
            icon: "chat-outline" as const,
            testId: "member-chat-menu-outline",
            onSelect: () => setMobileOutlineOpen(true),
          },
        ]
      : []),
  ];

  const titleMenu = useMenuTrigger({
    items: titleMenuItems,
    ariaLabel: `${member.displayName} 会话菜单`,
    testId: "member-chat-title-menu",
  });

  const subtitle = `${member.title || (isBot ? "AI 伙伴" : "协作成员")}${
    activeThread ? ` · ${activeThread.title}` : ""
  }`;
  const resolvedMobileSubtitle = mobileStatusSubtitle?.trim() || subtitle;

  return (
    <div
      data-testid="member-chat-view"
      data-comm-scope={resolvedScope.kind}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
    >
      <UnifiedChatHeader
        testId="member-chat-header"
        onBack={onBack}
        backLabel={backLabel ?? "返回成员"}
        leading={
          <button
            type="button"
            data-testid="member-chat-leading-profile-btn"
            aria-label={`查看 ${member.displayName} 资料`}
            onClick={openProfile}
            className="inline-flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] lg:h-[28px] lg:w-[28px]"
          >
            <span className="relative isolate inline-flex h-6 w-6 shrink-0 items-center justify-center">
              {isBot && liveTurn.isActive ? (
                <AvatarRunningAura
                  size="sm"
                  testId="member-header-running-ring"
                  ariaHidden={true}
                />
              ) : null}
              <MemberAvatar
                kind={member.kind}
                avatar={member.avatar}
                displayName={member.displayName}
                size="sm"
              />
            </span>
          </button>
        }
        title={
          <button
            type="button"
            data-testid="member-chat-title-trigger"
            aria-label={`${member.displayName} 会话操作`}
            {...titleMenu.moreButtonProps}
            className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-[6px] border-0 bg-transparent px-1 text-left text-[14px] font-semibold leading-[20px] text-[var(--foreground,var(--gs-text-strong))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] max-lg:h-[48px] max-lg:flex-col max-lg:items-start max-lg:justify-center max-lg:gap-0 lg:h-[28px]"
          >
            <span className="flex max-w-full min-w-0 items-center gap-1 leading-[18px] lg:leading-[20px]">
              <span className="truncate">{member.displayName}</span>
              <StudioIcon
                name="chevron-down"
                size="xs"
                className="shrink-0 text-[var(--faint-foreground,var(--gs-text-subtle))]"
              />
            </span>
            <span className="max-w-full truncate text-[11px] font-normal leading-[14px] text-[var(--muted-foreground,var(--gs-text-muted))] lg:hidden">
              {resolvedMobileSubtitle}
            </span>
          </button>
        }
        subtitle={subtitle}
        actions={
          isCompact ? (
            <div className="flex shrink-0 items-center gap-1 lg:hidden">
              {headerActions}
              <button
                type="button"
                data-testid="member-chat-mobile-more-btn"
                aria-label={`${member.displayName} 更多操作`}
                {...titleMenu.moreButtonProps}
                className="gs-icon-action-btn inline-flex h-[48px] w-[44px] shrink-0 items-center justify-center rounded-[8px] border-0 bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))]"
              >
                <StudioIcon name="more-horizontal" size="sm" strokeWidth={1.6} />
              </button>
            </div>
          ) : undefined
        }
        belowHeader={
          searchOpen ? (
            <div className="gs-hairline-b flex h-[36px] shrink-0 items-center gap-2 bg-[var(--page-canvas,var(--gs-surface))] px-4">
              <StudioIcon name="search" size="xs" tone="muted" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索私聊消息…"
                className="min-w-0 flex-1 bg-transparent text-[12px] text-[var(--foreground,var(--gs-text))] outline-none placeholder:text-[var(--muted-foreground,var(--gs-text-muted))]"
              />
              {searchQuery ? (
                <IconActionButton
                  icon="close"
                  size="sm"
                  label="清空搜索"
                  tooltip="清空搜索"
                  onClick={() => setSearchQuery("")}
                />
              ) : null}
            </div>
          ) : null
        }
      />

      <UnifiedMessageStream
        variant="canvas"
        scrollRef={scrollRef}
        innerRef={innerRef}
        onScroll={handleScroll}
        showScrollToBottom={showScrollToBottom}
        hasNewMessages={hasNewMessages}
        onScrollToBottom={() => scrollToBottom("smooth")}
        scrollToBottomTestId="member-scroll-to-bottom"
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
          <SkeletonGroup label="正在加载私聊消息">
            <SkeletonText lines={4} />
          </SkeletonGroup>
        ) : error && messages.length === 0 ? (
          <ErrorState
            size="sm"
            title="私聊消息加载失败"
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
        ) : visibleMessages.length === 0 ? (
          <EmptyState
            size="sm"
            icon="message"
            title={`与 ${member.displayName} 开始 1v1 对话`}
            description={
              activeThread
                ? "当前会话暂无消息，发送第一条消息开始沟通。"
                : "发送消息将自动创建独立私聊会话。"
            }
          />
        ) : (
          visibleMessages.map((msg, msgIdx) => {
            const isSelf = isSelfOrgMessage(msg, {
              currentMemberId,
              currentUserId,
            });
            const botTurnId =
              typeof (msg.payload as Record<string, unknown> | undefined)?.botTurnId === "string"
                ? String((msg.payload as Record<string, unknown>).botTurnId)
                : null;

            if (isSelf) {
              return (
                <div
                  key={msg.id}
                  data-testid={`dm-msg-${msg.id}`}
                  data-outline-turn-id={msg.id}
                  data-outline-role="user"
                  className={`flex items-start justify-end gap-2.5 transition ${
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
                        onOpenReport={onOpenReport}
                        onOpenPreview={onOpenPreview}
                        onOpenAgentSession={onOpenAgentSession}
                        onOpenExplorePlan={onOpenExplorePlan}
                        onResolveDecision={onResolveDecision}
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

            if (!msg.bodyMd.trim() && !hasRenderableOrgMessageCard(msg)) {
              return null;
            }

            const replyAnchor = resolveInterleavedReplyAnchor(
              msg,
              msgIdx,
              visibleMessages,
              messagesById,
            );

            return (
              <div
                key={msg.id}
                data-testid={`dm-msg-${msg.id}`}
                data-outline-turn-id={msg.id}
                data-outline-role="assistant"
                className={`group flex items-start gap-2.5 transition ${
                  highlightedMsgId === msg.id ? "gs-message-jump-highlight" : ""
                }`}
              >
                <button
                  type="button"
                  aria-label={`查看 ${peerIdentity.displayName} 资料`}
                  onClick={openProfile}
                  className="mt-0.5 shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
                >
                  <ChatStreamAvatar
                    identity={peerIdentity}
                    status={isBot ? "idle" : null}
                  />
                </button>
                <div className="min-w-0 flex-1">
                  <ChatSenderHeaderLine
                    displayName={peerIdentity.displayName}
                    roleTitle={peerIdentity.roleTitle}
                    timestamp={formatCommTime(msg.createdAt)}
                    onClickName={openProfile}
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
                    members={[member]}
                    onOpenReport={onOpenReport}
                    onOpenPreview={onOpenPreview}
                    onOpenAgentSession={onOpenAgentSession}
                    onOpenExplorePlan={onOpenExplorePlan}
                    onResolveDecision={onResolveDecision}
                    onActionDone={() => void loadMessages()}
                  />
                </div>
              </div>
            );
          })
        )}
        {isBot && liveTurn.isActive ? (
          <BotLiveTurnRow
            projectId={projectId}
            identity={peerIdentity}
            statusLabel={liveTurn.statusLabel}
            draftText={liveTurn.draftText}
            replyAnchor={liveReplyAnchor}
            onJumpToMessage={handleSelectOutlineTurn}
            onClickAvatar={openProfile}
          />
        ) : null}
        {latestTurnOutcome &&
        (!latestTurnOutcome.triggerMessageId ||
          !visibleMessages.some((m) => m.id === latestTurnOutcome.triggerMessageId)) ? (
          <BotTurnOutcomeNotice
            turnOutcome={latestTurnOutcome}
            onOpenReplay={openTurnReplay}
            onOpenModelSettings={() => studio?.openSettings("models")}
          />
        ) : null}
      </UnifiedMessageStream>

      <UnifiedChatComposer
        variant="canvas"
        testIdPrefix="member-chat"
        textareaTestId="member-chat-input"
        sendButtonTestId="member-chat-send-btn"
        value={draft}
        onChange={updateDraft}
        placeholder={`给「${member.displayName}」发消息…`}
        tone={isDraggingImages ? "drag-active" : "default"}
        action={{
          sending,
          isGenerating: isBot && liveTurn.isActive,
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
                        : "member-chat-retry-btn"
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
                  data-testid="member-chat-send-error"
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
                  testIdPrefix="member-chat"
                />
                <ComposerPendingLinksBar
                  testId="member-chat-pending-links"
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
      {titleMenu.menu}
    </div>
  );
}
