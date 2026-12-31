import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DISPATCH_MESSAGE_MAX_ATTACHMENTS,
  isBotMemberKind,
  type DynamicGroupMeta,
  type OrgMessage,
  type ProjectOrgMember,
  type StructuredMention,
} from "@gamestudio/protocol";
import {
  api,
  dispatchAttachmentUrl,
  formatFriendlyApiError,
  isUnauthorizedApiError,
  trySilentLocalDesktopReauth,
} from "../../../lib/api";
import {
  archiveThread,
  formatCommTime,
  notifyCommThreadsChanged,
  readCommDraft,
  subscribeCommThreadsChanged,
  updateThread,
  writeCommDraft,
  type OrgThreadV3,
} from "../../../lib/api-v3/threads";
import {
  createOrgMentionAdapter,
  extractMentionsFromOrgMessage,
  reconcileStructuredMentions,
} from "../../../lib/mentions/parser";
import { useMentionAutocomplete } from "../../../lib/mentions/use-mention-autocomplete";
import {
  COMPOSER_MAX_LINK_ATTACHMENTS,
  composeMessageTextWithLinks,
  type PendingLinkAttachment,
} from "../../../lib/composer-controls";
import {
  buildMemberDisplayMap,
  resolveMemberDisplay,
} from "../../../lib/member-display";
import { isSelfOrgMessage } from "../../../lib/org-message-authorship";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import { useChatAutoScroll } from "../../../lib/use-chat-auto-scroll";
import {
  DISPATCH_IMAGE_ACCEPT,
  useComposerImages,
} from "../../../lib/use-composer-images";
import { MemberAvatar } from "../../MemberAvatar";
import { MarkdownContent } from "../../MarkdownContent";
import { ChatTurnMinimapOutline } from "../../chat/ChatTurnMinimapOutline";
import {
  ChatSenderHeaderLine,
  ChatStreamAvatar,
  resolveCurrentUserChatIdentity,
  resolveOtherHumanOrBotIdentity,
} from "../../chat/ChatSenderIdentity";
import { ComposerAttachmentBar } from "../../chat/ComposerAttachmentBar";
import {
  evolveOrgThreadMessages,
  formatReplyPreviewSnippet,
} from "../../../lib/v3/chat-message-evolution";
import {
  fromOrgMessages,
  useChatOutlineScrollSpy,
} from "../../../lib/chat-outline";
import { UnifiedChatComposer } from "../../chat/UnifiedChatComposer";
import { UnifiedChatHeader } from "../../chat/UnifiedChatHeader";
import {
  UNIFIED_BOT_BUBBLE_CLASS,
  UNIFIED_USER_BUBBLE_CLASS,
  UnifiedMessageStream,
} from "../../chat/UnifiedMessageStream";
import { ComposerPendingLinksBar } from "../../composer/ComposerPendingLinksBar";
import { StudioIcon, type StudioIconName } from "../../icons";
import { ChatAutolinkText } from "../../right-dock/ChatAutolinkText";
import { Button } from "../../ui/Button";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { Dialog } from "../../ui/Dialog";
import { EmptyState } from "../../ui/EmptyState";
import { ErrorState } from "../../ui/ErrorState";
import { IconActionButton } from "../../ui/IconActionButton";
import { useMenuTrigger, type MenuItem } from "../../ui/Menu";
import { useIsCompactViewport } from "../../ui/Sheet";
import { SkeletonGroup, SkeletonText } from "../../ui/Skeleton";
import { StatusDot } from "../../ui/StatusDot";
import { BotTurnOutcomeNotice } from "../../execution/BotTurnOutcomeNotice";
import { BotLiveTurnRow } from "./BotLiveTurnRow";
import { ChatTurnQueueStrip } from "./ChatTurnQueueStrip";
import {
  OrgMessageCard,
  hasRenderableOrgMessageCard,
  shouldSuppressMessageBodyForCard,
} from "./OrgMessageCard";
import { useBotLiveTurnStream, useMarkOrgThreadRead } from "./use-bot-live-turn-stream";

export type GroupChatThread = OrgThreadV3 & Partial<DynamicGroupMeta>;

export interface GroupChatViewProps {
  projectId: string;
  thread: GroupChatThread;
  members: ReadonlyArray<ProjectOrgMember>;
  onThreadUpdated?: (thread: GroupChatThread) => void;
  onThreadArchived?: (threadId: string) => void;
  onOpenAgentSession?: (jobId: string) => void;
  onOpenPreview?: () => void;
  onBack?: () => void;
  backLabel?: string;
}

const MSG_TYPE_OPTIONS: ReadonlyArray<{
  value: "chat" | "question" | "status" | "handoff";
  label: string;
  shortLabel: string;
  description: string;
  icon: StudioIconName;
}> = [
  { value: "chat", label: "对话", shortLabel: "对话", description: "默认协作交流", icon: "message" },
  { value: "question", label: "提问", shortLabel: "提问", description: "仅针对问题答疑", icon: "lightbulb" },
  { value: "status", label: "进度（不唤醒机器人）", shortLabel: "进度", description: "同步进展不触发回复", icon: "activity" },
  { value: "handoff", label: "移交", shortLabel: "移交", description: "转交负责岗位推进", icon: "zap" },
];

/**
 * UI v3 活跃群聊视图（统一 UnifiedChatHeader / UnifiedMessageStream / UnifiedChatComposer）。
 */
export function GroupChatView({
  projectId,
  thread,
  members,
  onThreadUpdated,
  onThreadArchived,
  onOpenAgentSession,
  onOpenPreview,
  onBack,
  backLabel,
}: GroupChatViewProps) {
  const studio = useOptionalStudio();
  const rightDock = useOptionalRightDockActions();
  const isCompact = useIsCompactViewport();
  const draftScope = `thread:${thread.id}`;
  const messagesVersion = studio?.orgMessagesVersionByProject?.[projectId] ?? 0;
  const turnsVersion = studio?.orgTurnsVersionByProject?.[projectId] ?? 0;
  void turnsVersion;
  const latestTurnOutcome = studio?.latestTurnOutcomeByThreadId?.[thread.id] ?? null;

  const [threadMeta, setThreadMeta] = useState<GroupChatThread>(thread);
  const [messages, setMessages] = useState<OrgMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadedSessionKey, setLoadedSessionKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState(() => readCommDraft(projectId, draftScope));
  const [pendingLinks, setPendingLinks] = useState<PendingLinkAttachment[]>([]);
  const [msgType, setMsgType] = useState<"chat" | "question" | "status" | "handoff">("chat");
  const [sending, setSending] = useState(false);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [mobileOutlineOpen, setMobileOutlineOpen] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const [infoOpen, setInfoOpen] = useState(false);
  const [editTitle, setEditTitle] = useState(thread.title);
  const [editDesc, setEditDesc] = useState(thread.description ?? "");
  const [editBusy, setEditBusy] = useState(false);
  const [memberBusyId, setMemberBusyId] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [concludeOpen, setConcludeOpen] = useState(false);
  const [concludeSummary, setConcludeSummary] = useState("");
  const [concludeArchive, setConcludeArchive] = useState(true);
  const [concludeBusy, setConcludeBusy] = useState(false);
  const [concludeError, setConcludeError] = useState<string | null>(null);

  useEffect(() => {
    setThreadMeta(thread);
  }, [thread]);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const reqSeqRef = useRef(0);
  const lastSessionKeyRef = useRef<string | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sessionKey = `${projectId}:${thread.id}`;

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
    scopeKey: `${projectId}:group:${thread.id}`,
    maxImages: DISPATCH_MESSAGE_MAX_ATTACHMENTS,
  });

  useEffect(() => {
    setDraft(readCommDraft(projectId, draftScope));
    setPendingLinks([]);
    setSendError(null);
  }, [projectId, draftScope]);

  const updateDraft = (next: string) => {
    setDraft(next);
    writeCommDraft(projectId, draftScope, next);
  };

  const loadMessages = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    const reqSessionKey = sessionKey;
    setError(null);
    try {
      const res = await api.listOrgThreadMessages(projectId, thread.id);
      if (reqSeqRef.current !== seq) return;
      setMessages(res.messages ?? []);
      setLoadedSessionKey(reqSessionKey);
      if (res.thread) {
        setThreadMeta((prev) => {
          const prevClosed =
            Boolean(prev.isDynamicGroup) &&
            (prev.groupStatus === "concluded" || prev.groupStatus === "archived");
          const nextActive = res.thread.groupStatus === "active" && !res.thread.archivedAt;
          if (prevClosed && nextActive) {
            return prev;
          }
          return { ...prev, ...res.thread };
        });
      }
    } catch (err) {
      if (reqSeqRef.current !== seq) return;
      setError(formatFriendlyApiError(err, "加载群聊消息失败"));
      setLoadedSessionKey(reqSessionKey);
    } finally {
      if (reqSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [projectId, thread.id, sessionKey]);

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

  const memberMap = useMemo(
    () =>
      buildMemberDisplayMap([...members, ...(studio?.members ?? [])], {
        currentMemberId: studio?.currentMemberId ?? null,
        currentUserId: studio?.user?.id ?? null,
        currentUser: studio?.user ?? null,
      }),
    [members, studio?.members, studio?.currentMemberId, studio?.user],
  );

  const mentionAdapter = useMemo(
    () => createOrgMentionAdapter({ members, includeAll: true, includeRoles: true }),
    [members],
  );
  const mentionAutocomplete = useMentionAutocomplete({
    value: draft,
    onChange: updateDraft,
    textareaRef,
    adapter: mentionAdapter,
  });

  const mentionOnly = thread.settings?.mentionOnly !== false;

  const openMemberProfile = useCallback(
    (memberId: string | null | undefined, displayName?: string | null) => {
      if (!memberId) return;
      rightDock?.openRightDockPane({
        kind: "member_profile",
        title: displayName ? `${displayName} · 档案与设置` : "成员资料",
        payload: {
          projectId,
          memberId,
          initialTab: "profile",
        },
      });
    },
    [projectId, rightDock],
  );

  const handleMentionClick = useCallback(
    (mention: StructuredMention) => {
      if (mention.kind === "member") {
        openMemberProfile(mention.id, mention.displayLabel);
      } else if (mention.kind === "task") {
        rightDock?.openRightDockPane({
          kind: "work_item",
          payload: { projectId, itemId: mention.id },
        });
      } else if (mention.kind === "doc") {
        rightDock?.openRightDockPane({
          kind: "knowledge_doc",
          payload: {
            projectId,
            path: mention.id,
            title: mention.displayLabel || mention.id.split("/").pop() || mention.id,
          },
        });
      }
    },
    [openMemberProfile, projectId, rightDock],
  );

  const { rootMessages, repliesByRootId } = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    const replyMap: Record<string, OrgMessage[]> = {};
    const roots: OrgMessage[] = [];
    for (const msg of messages) {
      if (msg.replyToMessageId) {
        if (!replyMap[msg.replyToMessageId]) {
          replyMap[msg.replyToMessageId] = [];
        }
        replyMap[msg.replyToMessageId]!.push(msg);
      } else {
        roots.push(msg);
      }
    }
    const filteredRoots = needle
      ? roots.filter(
          (m) =>
            m.bodyMd.toLowerCase().includes(needle) ||
            (m.authorDisplayName ?? "").toLowerCase().includes(needle),
        )
      : roots;
    return {
      rootMessages: evolveOrgThreadMessages(filteredRoots),
      repliesByRootId: replyMap,
    };
  }, [messages, searchQuery]);

  const messagesById = useMemo(() => {
    const map = new Map<string, OrgMessage>();
    for (const msg of messages) {
      map.set(msg.id, msg);
    }
    return map;
  }, [messages]);

  const openThreadDock = (rootMessageId?: string | null) => {
    rightDock?.openRightDockPane({
      kind: "org_thread",
      title: `线程 · ${thread.title}`,
      payload: {
        projectId,
        threadId: thread.id,
        rootMessageId: rootMessageId ?? null,
        initialTab: "replies",
      },
    });
  };

  const isDynamicGroup = Boolean(threadMeta.isDynamicGroup);
  const dynamicStatus =
    threadMeta.groupStatus ?? (threadMeta.archivedAt ? "archived" : "active");
  const isDynamicActive =
    isDynamicGroup && dynamicStatus === "active" && !threadMeta.archivedAt;
  const isDynamicClosed = isDynamicGroup && !isDynamicActive;
  const dynamicMaxMessages =
    typeof threadMeta.groupMaxMessages === "number" && threadMeta.groupMaxMessages > 0
      ? threadMeta.groupMaxMessages
      : null;
  const dynamicStatusLabel = isDynamicActive
    ? dynamicMaxMessages !== null
      ? `动态讨论 · ${messages.length}/${dynamicMaxMessages} 条`
      : `动态讨论 · ${messages.length} 条`
    : dynamicStatus === "archived" || Boolean(threadMeta.archivedAt)
      ? "已归档结项"
      : "已结项";

  const canSubmit =
    !isDynamicClosed &&
    !hasUploadingAttachments &&
    Boolean(draft.trim() || pendingLinks.length > 0 || readyAttachments.length > 0);

  const handleSend = async () => {
    if (isDynamicClosed || !canSubmit || sending) return;
    const textWithLinks = composeMessageTextWithLinks(draft, pendingLinks);
    const imageLines = readyAttachments
      .filter((att) => Boolean(att.id))
      .map((att) => `![${att.name}](${dispatchAttachmentUrl(projectId, att.id)})`);
    const bodyMd = [textWithLinks, ...imageLines].filter(Boolean).join("\n\n");
    if (!bodyMd.trim()) return;
    const reconciledMentions = reconcileStructuredMentions(
      bodyMd,
      mentionAutocomplete.mentions,
    );

    setSending(true);
    setSendError(null);
    try {
      const posted = await api.postOrgThreadMessage(projectId, thread.id, {
        msgType,
        subject: "",
        bodyMd,
        ...(reconciledMentions.length > 0
          ? { payload: { mentions: reconciledMentions } }
          : {}),
      });
      updateDraft("");
      mentionAutocomplete.resetMentions();
      setPendingLinks([]);
      clearPendingAttachments();
      const hasBotParticipant = (thread.participants ?? []).some((pid) => {
        const m = memberById.get(pid);
        return m ? isBotMemberKind(m.kind) : false;
      });
      const mentionedBot = reconciledMentions.find(
        (mt) =>
          mt.kind === "member" &&
          Boolean(memberById.get(mt.id) && isBotMemberKind(memberById.get(mt.id)!.kind)),
      );
      const triggersBotReply =
        (!mentionOnly && hasBotParticipant) ||
        Boolean(mentionedBot) ||
        reconciledMentions.some((mt) => mt.kind === "all" || mt.kind === "role");
      if (triggersBotReply) {
        const firstBotId =
          mentionedBot?.id ??
          (thread.participants ?? []).find((pid) => {
            const m = memberById.get(pid);
            return m ? isBotMemberKind(m.kind) : false;
          }) ??
          null;
        liveTurn.beginOptimisticPending(firstBotId, posted?.message?.id ?? null);
      }
      notifyUserSentMessage();
      notifyCommThreadsChanged(projectId);
      await loadMessages();
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "发送失败，草稿已保留");
    } finally {
      setSending(false);
    }
  };

  const handleToggleMentionOnly = async () => {
    try {
      const updated = await updateThread(projectId, thread.id, {
        settings: { ...thread.settings, mentionOnly: !mentionOnly },
      });
      onThreadUpdated?.(updated);
      notifyCommThreadsChanged(projectId);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "更新群设置失败");
    }
  };

  const handleSaveEdit = async () => {
    setEditBusy(true);
    setEditError(null);
    try {
      const updated = await updateThread(projectId, thread.id, {
        title: editTitle,
        description: editDesc,
      });
      onThreadUpdated?.(updated);
      notifyCommThreadsChanged(projectId);
      setInfoOpen(false);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setEditBusy(false);
    }
  };

  const handleAddParticipant = async (memberId: string) => {
    if (memberBusyId) return;
    setMemberBusyId(memberId);
    setEditError(null);
    try {
      const updated = await updateThread(projectId, thread.id, {
        addParticipants: [memberId],
      });
      onThreadUpdated?.(updated);
      notifyCommThreadsChanged(projectId);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "添加成员失败");
    } finally {
      setMemberBusyId(null);
    }
  };

  const handleRemoveParticipant = async (memberId: string) => {
    if (memberBusyId || (thread.participants?.length ?? 0) <= 1) return;
    setMemberBusyId(memberId);
    setEditError(null);
    try {
      const updated = await updateThread(projectId, thread.id, {
        removeParticipants: [memberId],
      });
      onThreadUpdated?.(updated);
      notifyCommThreadsChanged(projectId);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "移除成员失败");
    } finally {
      setMemberBusyId(null);
    }
  };

  const currentMemberId = studio?.currentMemberId ?? null;
  const currentUserId = studio?.user?.id ?? null;

  const currentUserIdentity = useMemo(
    () =>
      resolveCurrentUserChatIdentity({
        user: studio?.user ?? null,
        currentMemberId,
        projectMembers: members,
        studioMembers: studio?.members ?? [],
      }),
    [currentMemberId, members, studio?.members, studio?.user],
  );

  const memberById = useMemo(
    () => new Map(members.map((m) => [m.memberId, m])),
    [members],
  );

  const openTurnReplay = (turnId: string) => {
    rightDock?.openRightDockPane({
      kind: "bot_turn_replay",
      payload: { projectId, turnId },
    });
  };
  const outlineTurnItems = useMemo(
    () =>
      fromOrgMessages(rootMessages, {
        currentMemberId,
        currentUserId,
        mode: "group",
      }),
    [rootMessages, currentMemberId, currentUserId],
  );
  const outlineIdSet = useMemo(
    () => new Set(outlineTurnItems.map((it) => it.id)),
    [outlineTurnItems],
  );
  const activeOutlineId = useChatOutlineScrollSpy({
    containerRef: scrollRef,
    items: outlineTurnItems,
    enabled: outlineTurnItems.length >= 2,
    pinnedId: highlightedMsgId,
  });
  const lastRootMsg = rootMessages[rootMessages.length - 1];
  const liveTurn = useBotLiveTurnStream({
    projectId,
    threadId: thread.id,
    persistedMessages: messages,
    fallbackActiveTurnStatus: threadMeta.activeTurnStatus ?? thread.activeTurnStatus ?? null,
    enabled: !isDynamicClosed,
    onRequestReconcile: () => void loadMessages(),
  });
  const liveReplyAnchor = useMemo(() => {
    if (!liveTurn.triggerMessageId) return null;
    const target = messagesById.get(liveTurn.triggerMessageId);
    if (!target) return null;
    const lastRoot = rootMessages[rootMessages.length - 1];
    if (lastRoot && lastRoot.id === target.id) return null;
    return {
      messageId: target.id,
      preview: formatReplyPreviewSnippet(target.bodyMd || target.subject || "原消息"),
    };
  }, [liveTurn.triggerMessageId, messagesById, rootMessages]);
  useMarkOrgThreadRead({
    projectId,
    threadId: thread.id,
    lastMessageId: messages[messages.length - 1]?.id ?? null,
    dataReady: !loading && loadedSessionKey === sessionKey,
  });
  const liveBotMember = useMemo(() => {
    if (liveTurn.memberId) {
      const m = memberById.get(liveTurn.memberId);
      if (m) return m;
    }
    for (const pid of thread.participants ?? []) {
      const m = memberById.get(pid);
      if (m && isBotMemberKind(m.kind)) return m;
    }
    return null;
  }, [liveTurn.memberId, memberById, thread.participants]);
  const liveBotIdentity = useMemo(
    () =>
      resolveOtherHumanOrBotIdentity({
        kind: liveBotMember?.kind ?? "bot",
        displayName: liveBotMember?.displayName || "AI 伙伴",
        roleTitle: liveBotMember?.title,
        defaultRoleTitle: "AI 伙伴",
        avatar: liveBotMember?.avatar ?? null,
      }),
    [liveBotMember],
  );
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
    contentVersion: `${messages.length}:${rootMessages.length}:${lastRootMsg?.id ?? ""}:${lastRootMsg?.bodyMd.length ?? 0}:${liveTurn.streamVersion}`,
    tailKey: `${rootMessages.length}:${lastRootMsg?.id ?? ""}:${liveTurn.isActive ? 1 : 0}`,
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

  const currentMsgTypeMeta =
    MSG_TYPE_OPTIONS.find((opt) => opt.value === msgType) ?? MSG_TYPE_OPTIONS[0]!;

  const participantIdSet = useMemo(
    () => new Set(thread.participants ?? []),
    [thread.participants],
  );
  const participantMembers = useMemo(
    () => members.filter((m) => participantIdSet.has(m.memberId)),
    [members, participantIdSet],
  );
  const addableMembers = useMemo(
    () => members.filter((m) => m.enabled !== false && !participantIdSet.has(m.memberId)),
    [members, participantIdSet],
  );

  const openGroupInfo = () => {
    setEditTitle(threadMeta.title);
    setEditDesc(threadMeta.description ?? "");
    setEditError(null);
    setInfoOpen(true);
  };

  const handleConcludeDynamicGroup = async () => {
    const trimmed = concludeSummary.trim();
    if (!trimmed || trimmed.length > 300 || concludeBusy) return;
    setConcludeBusy(true);
    setConcludeError(null);
    try {
      const res = await api.concludeDynamicGroup(projectId, threadMeta.id, {
        summaryMd: trimmed,
        archive: concludeArchive,
        ...(threadMeta.missionId ? { missionId: threadMeta.missionId } : {}),
      });
      const updatedThread: GroupChatThread = {
        ...threadMeta,
        ...res.thread,
        isDynamicGroup: true,
      };
      setThreadMeta(updatedThread);
      onThreadUpdated?.(updatedThread);
      notifyCommThreadsChanged(projectId);
      setConcludeOpen(false);
      setConcludeSummary("");
      await loadMessages();
    } catch (err) {
      setConcludeError(err instanceof Error ? err.message : "结项失败，请重试");
    } finally {
      setConcludeBusy(false);
    }
  };

  const subtitle = `${thread.participants?.length ?? 0} 成员 · ${
    mentionOnly ? "仅 @ 触发" : "自动响应"
  }`;
  const mobileSubtitle = isDynamicGroup
    ? isDynamicActive
      ? dynamicMaxMessages !== null
        ? `动态 ${messages.length}/${dynamicMaxMessages}`
        : `动态讨论 · ${messages.length} 条`
      : "已结项"
    : `${thread.participants?.length ?? 0} 成员`;

  const mobileMenuItems: MenuItem[] = [
    {
      id: "info",
      label: "群成员与设置",
      icon: "users",
      testId: "group-chat-menu-info",
      onSelect: openGroupInfo,
    },
    ...(isDynamicActive
      ? [
          {
            id: "conclude",
            label: "结项归档",
            icon: "archive" as const,
            testId: "group-chat-menu-conclude",
            onSelect: () => {
              setConcludeError(null);
              setConcludeArchive(true);
              setConcludeOpen(true);
            },
          },
        ]
      : []),
    {
      id: "search",
      label: searchOpen ? "收起搜索" : "搜索会话消息",
      icon: "search",
      testId: "group-chat-menu-search",
      onSelect: () => setSearchOpen((v) => !v),
    },
    ...(outlineTurnItems.length >= 2
      ? [
          {
            id: "outline",
            label: "章节大纲",
            icon: "chat-outline" as const,
            testId: "group-chat-menu-outline",
            onSelect: () => setMobileOutlineOpen(true),
          },
        ]
      : []),
  ];

  const mobileMenu = useMenuTrigger({
    items: mobileMenuItems,
    ariaLabel: `${threadMeta.title} 群聊菜单`,
    testId: "group-chat-mobile-menu",
  });

  return (
    <div
      data-testid="group-chat-view"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
    >
      <UnifiedChatHeader
        testId="group-chat-header"
        onBack={onBack}
        backLabel={backLabel ?? "返回群聊"}
        leading={
          <span
            aria-hidden="true"
            data-testid="group-chat-header-avatar"
            data-avatar-shape="circle"
            className="inline-flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-full bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[13px] font-semibold text-[var(--muted-foreground,var(--gs-text-secondary))] lg:h-[24px] lg:w-[24px] lg:text-[12px]"
          >
            #
          </span>
        }
        title={
          <button
            type="button"
            data-testid="group-info-trigger"
            aria-label={`群信息与成员：${thread.title}`}
            onClick={openGroupInfo}
            className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-[6px] border-0 bg-transparent px-1 text-left text-[14px] font-semibold leading-[20px] text-[var(--foreground,var(--gs-text-strong))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] max-lg:h-[48px] max-lg:flex-col max-lg:items-start max-lg:justify-center max-lg:gap-0 lg:h-[28px]"
          >
            <span className="flex max-w-full min-w-0 items-center gap-1 leading-[18px] lg:leading-[20px]">
              <span className="truncate">{thread.title}</span>
              <StudioIcon
                name="chevron-down"
                size="xs"
                className="shrink-0 text-[var(--faint-foreground,var(--gs-text-subtle))]"
              />
            </span>
            <span className="max-w-full truncate text-[11px] font-normal leading-[14px] text-[var(--muted-foreground,var(--gs-text-muted))] lg:hidden">
              {mobileSubtitle}
            </span>
          </button>
        }
        subtitle={subtitle}
        actions={
          isCompact ? (
            <div className="flex shrink-0 items-center gap-1 lg:hidden">
              <button
                type="button"
                data-testid="group-chat-mobile-more-btn"
                aria-label={`${threadMeta.title} 更多操作`}
                {...mobileMenu.moreButtonProps}
                className="gs-icon-action-btn inline-flex h-[48px] w-[44px] shrink-0 items-center justify-center rounded-[8px] border-0 bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))]"
              >
                <StudioIcon name="more-horizontal" size="sm" strokeWidth={1.6} />
              </button>
            </div>
          ) : undefined
        }
        belowHeader={
          isDynamicGroup || searchOpen ? (
            <>
              {isDynamicGroup ? (
                <div
                  data-testid="group-dynamic-banner"
                  className="gs-hairline-b flex h-[36px] shrink-0 items-center justify-between gap-2 bg-[var(--page-canvas,var(--gs-surface))] px-4"
                >
                  <span
                    data-testid="group-dynamic-status-pill"
                    className="inline-flex min-w-0 items-center gap-1.5 text-[12px] font-medium tabular-nums text-[var(--muted-foreground,var(--gs-text-secondary))]"
                  >
                    <StatusDot
                      tone={isDynamicActive ? "accent" : "neutral"}
                      size={6}
                    />
                    <span className="truncate">{dynamicStatusLabel}</span>
                  </span>
                  {isDynamicActive ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      testId="group-conclude-trigger"
                      onClick={() => {
                        setConcludeError(null);
                        setConcludeArchive(true);
                        setConcludeOpen(true);
                      }}
                    >
                      结项总结
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {searchOpen ? (
                <div className="gs-hairline-b flex h-[36px] shrink-0 items-center gap-2 bg-[var(--page-canvas,var(--gs-surface))] px-4">
                  <StudioIcon name="search" size="xs" tone="muted" />
                  <input
                    type="text"
                    data-testid="group-search-input"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="搜索消息内容或发言人…"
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
              ) : null}
            </>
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
        scrollToBottomTestId="group-scroll-to-bottom"
        featherDeps={[rootMessages.length, loading]}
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
          <SkeletonGroup label="正在加载群聊消息">
            <SkeletonText lines={5} />
          </SkeletonGroup>
        ) : error && messages.length === 0 ? (
          <ErrorState
            size="sm"
            title="消息加载失败"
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
        ) : rootMessages.length === 0 ? (
          <EmptyState
            size="sm"
            icon="message"
            title={searchQuery ? "没有匹配的消息" : "开始群聊协作"}
            description={
              searchQuery
                ? "尝试更换搜索关键词。"
                : "输入 @ 提及成员或机器人发起协作讨论。"
            }
          />
        ) : (
          rootMessages.map((msg) => {
            const author = resolveMemberDisplay(msg.authorMemberId, memberMap, {
              preferredName: msg.authorDisplayName,
              kind: msg.authorKind,
              fallbackLabel: "系统",
              currentMemberId,
            });
            const isSelf = isSelfOrgMessage(msg, {
              currentMemberId,
              currentUserId,
            });
            const isBot = isBotMemberKind(author.kind);
            const replies = repliesByRootId[msg.id] ?? [];
            const lastReply = replies[replies.length - 1] ?? null;
            const msgMentions = extractMentionsFromOrgMessage(msg);
            const botTurnId =
              typeof (msg.payload as Record<string, unknown> | undefined)?.botTurnId === "string"
                ? String((msg.payload as Record<string, unknown>).botTurnId)
                : null;

            if (isSelf) {
              return (
                <div
                  key={msg.id}
                  data-testid={`group-msg-${msg.id}`}
                  data-outline-turn-id={outlineIdSet.has(msg.id) ? msg.id : undefined}
                  data-outline-role={outlineIdSet.has(msg.id) ? "user" : undefined}
                  className={`group flex items-start justify-end gap-2.5 transition ${
                    highlightedMsgId === msg.id ? "gs-message-jump-highlight" : ""
                  }`}
                >
                  <div className="flex min-w-0 max-w-[calc(100%-46px)] sm:max-w-[78%] flex-col items-end gap-1">
                    <ChatSenderHeaderLine
                      align="right"
                      displayName={currentUserIdentity.displayName}
                      roleTitle={currentUserIdentity.roleTitle}
                      timestamp={formatCommTime(msg.createdAt)}
                      actions={
                        <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                          <IconActionButton
                            icon="message"
                            size="sm"
                            label="回复线程"
                            tooltip="回复线程"
                            testId={`group-msg-reply-btn-${msg.id}`}
                            onClick={() => openThreadDock(msg.id)}
                          />
                        </div>
                      }
                    />
                    <div data-bubble-tail="right" className={UNIFIED_USER_BUBBLE_CLASS}>
                      <ChatAutolinkText
                        text={msg.bodyMd}
                        mentions={msgMentions}
                        members={members}
                        onMentionClick={handleMentionClick}
                      />
                      <OrgMessageCard
                        projectId={projectId}
                        message={msg}
                        members={members}
                        onMentionClick={handleMentionClick}
                        onOpenAgentSession={onOpenAgentSession}
                        onOpenPreview={onOpenPreview}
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
                    {replies.length > 0 ? (
                      <button
                        type="button"
                        data-testid={`group-msg-replies-${msg.id}`}
                        onClick={() => openThreadDock(msg.id)}
                        className="inline-flex items-center gap-1.5 rounded-[6px] px-2 py-0.5 text-[11px] font-medium text-[var(--brand,var(--gs-accent-text))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                      >
                        <span className="tabular-nums">{replies.length} 条线程回复</span>
                        {lastReply ? (
                          <span className="text-[var(--muted-foreground)]">
                            {formatCommTime(lastReply.createdAt)}
                          </span>
                        ) : null}
                        <span aria-hidden="true">›</span>
                      </button>
                    ) : null}
                  </div>
                  <div className="mt-0.5 shrink-0">
                    <ChatStreamAvatar identity={currentUserIdentity} />
                  </div>
                </div>
              );
            }

            const rawMember = msg.authorMemberId ? memberById.get(msg.authorMemberId) : null;
            const senderIdentity = resolveOtherHumanOrBotIdentity({
              kind: author.kind,
              displayName: rawMember?.displayName || author.displayName,
              roleTitle: rawMember?.title,
              defaultRoleTitle: isBot ? "AI 伙伴" : null,
              avatar: rawMember?.avatar ?? null,
              avatarId: author.avatarId,
              avatarUrl: author.avatarUrl,
            });

            if (!msg.bodyMd.trim() && !hasRenderableOrgMessageCard(msg) && replies.length === 0) {
              return null;
            }

            return (
              <div
                key={msg.id}
                data-testid={`group-msg-${msg.id}`}
                data-outline-turn-id={outlineIdSet.has(msg.id) ? msg.id : undefined}
                data-outline-role={outlineIdSet.has(msg.id) ? "milestone" : undefined}
                className={`group flex items-start gap-2.5 transition ${
                  highlightedMsgId === msg.id ? "gs-message-jump-highlight" : ""
                }`}
              >
                <button
                  type="button"
                  aria-label={`查看 ${senderIdentity.displayName} 资料`}
                  data-testid={`group-msg-avatar-${msg.id}`}
                  disabled={!msg.authorMemberId}
                  onClick={() => openMemberProfile(msg.authorMemberId, senderIdentity.displayName)}
                  className="mt-0.5 shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] disabled:cursor-default"
                >
                  <ChatStreamAvatar
                    identity={senderIdentity}
                    status={isBot ? "idle" : null}
                  />
                </button>
                <div className="min-w-0 flex-1">
                  <ChatSenderHeaderLine
                    displayName={senderIdentity.displayName}
                    roleTitle={senderIdentity.roleTitle}
                    timestamp={formatCommTime(msg.createdAt)}
                    onClickName={
                      msg.authorMemberId
                        ? () => openMemberProfile(msg.authorMemberId, senderIdentity.displayName)
                        : undefined
                    }
                    extra={
                      msg.hopCount > 0 ? (
                        <span className="font-mono text-[11px] text-[var(--muted-foreground)]">
                          hop {msg.hopCount}
                        </span>
                      ) : null
                    }
                    actions={
                      <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                        {botTurnId ? (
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
                        ) : null}
                        <IconActionButton
                          icon="message"
                          size="sm"
                          label="回复线程"
                          tooltip="回复线程"
                          testId={`group-msg-reply-btn-${msg.id}`}
                          onClick={() => openThreadDock(msg.id)}
                        />
                      </div>
                    }
                  />

                  {msg.bodyMd.trim() && !shouldSuppressMessageBodyForCard(msg) ? (
                    <div data-bubble-tail="left" className={`mt-1 ${UNIFIED_BOT_BUBBLE_CLASS}`}>
                      <MarkdownContent
                        content={msg.bodyMd}
                        context={{ surface: "chat", projectId }}
                        mentions={msgMentions}
                        mentionMembers={members}
                        onMentionClick={handleMentionClick}
                        highlightMentions
                      />
                    </div>
                  ) : null}

                  <OrgMessageCard
                    projectId={projectId}
                    message={msg}
                    members={members}
                    onMentionClick={handleMentionClick}
                    onOpenAgentSession={onOpenAgentSession}
                    onOpenPreview={onOpenPreview}
                    onActionDone={() => void loadMessages()}
                  />

                  {replies.length > 0 ? (
                    <button
                      type="button"
                      data-testid={`group-msg-replies-${msg.id}`}
                      onClick={() => openThreadDock(msg.id)}
                      className="gs-comm-link mt-1.5 inline-flex items-center gap-1.5 rounded-[6px] px-2 py-0.5 text-[11px] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                    >
                      <span className="tabular-nums">{replies.length} 条线程回复</span>
                      {lastReply ? (
                        <span className="text-[var(--muted-foreground)] tabular-nums">
                          {formatCommTime(lastReply.createdAt)}
                        </span>
                      ) : null}
                      <span aria-hidden="true">›</span>
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })
        )}
        {liveTurn.isActive ? (
          <BotLiveTurnRow
            projectId={projectId}
            identity={liveBotIdentity}
            statusLabel={liveTurn.statusLabel}
            draftText={liveTurn.draftText}
            replyAnchor={liveReplyAnchor}
            onJumpToMessage={handleSelectOutlineTurn}
            onClickAvatar={
              liveBotMember
                ? () => openMemberProfile(liveBotMember.memberId, liveBotIdentity.displayName)
                : undefined
            }
          />
        ) : null}
        {latestTurnOutcome &&
        (!latestTurnOutcome.triggerMessageId ||
          !rootMessages.some((m) => m.id === latestTurnOutcome.triggerMessageId)) ? (
          <BotTurnOutcomeNotice
            turnOutcome={latestTurnOutcome}
            onOpenReplay={openTurnReplay}
            onOpenModelSettings={() => studio?.openSettings("models")}
          />
        ) : null}
      </UnifiedMessageStream>

      {isCompact && isDynamicClosed ? (
        <div
          data-testid="group-concluded-readonly-footer"
          className="gs-mob-concluded-footer gs-hairline-t"
        >
          本次动态讨论已结项归档 · 结论已回贴主管主干（&lt;=300 字）
        </div>
      ) : (
        <UnifiedChatComposer
        variant="canvas"
        testIdPrefix="group-chat"
        textareaTestId="group-chat-input"
        sendButtonTestId="group-chat-send-btn"
        textareaRef={textareaRef}
        value={draft}
        onChange={updateDraft}
        placeholder={
          isDynamicClosed
            ? "动态讨论已结项，无法继续发言"
            : `发消息到 # ${threadMeta.title}，@ 成员触发 AI 回复…`
        }
        tone={isDraggingImages ? "drag-active" : "default"}
        action={{
          sending,
          isGenerating: liveTurn.isActive,
          canSendWhileGenerating: true,
          disabled: isDynamicClosed,
          disabledReason: isDynamicClosed ? "动态讨论已结项，无法继续发言" : null,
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
                        : "group-chat-retry-btn"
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
                  data-testid="group-chat-send-error"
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
                  testIdPrefix="group-chat"
                />
                <ComposerPendingLinksBar
                  testId="group-chat-pending-links"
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
          mention: {
            label: "提及成员",
            shortcutHint: "@",
            menuItemTestId: "group-quick-mention-btn",
            onTrigger: mentionAutocomplete.insertTriggerAtCursor,
            controller: mentionAutocomplete,
            popoverTestId: "org-mention-autocomplete",
          },
          modeOption: {
            kind: "radio_submenu",
            label: "消息类型",
            icon: currentMsgTypeMeta.icon,
            value: msgType,
            defaultValue: "chat",
            submenuTriggerTestId: "group-msg-type-trigger",
            chipTestId: "group-mode-chip",
            options: MSG_TYPE_OPTIONS.map((opt) => ({
              value: opt.value,
              label: opt.label,
              shortLabel: opt.shortLabel,
              description: opt.description,
              icon: opt.icon,
              testId: `group-msg-type-${opt.value}`,
            })),
            onChange: (next) =>
              setMsgType(next as "chat" | "question" | "status" | "handoff"),
          },
        }}
      />
      )}

      {mobileMenu.menu}

      <Dialog
        open={infoOpen}
        onClose={() => {
          if (!editBusy) setInfoOpen(false);
        }}
        title="群聊信息与成员"
        size="sm"
        testId="group-info-dialog"
        footer={
          <>
            <Button
              variant="ghost"
              disabled={editBusy}
              onClick={() => setInfoOpen(false)}
            >
              关闭
            </Button>
            <Button
              variant="primary"
              loading={editBusy}
              testId="group-info-save-btn"
              onClick={() => void handleSaveEdit()}
            >
              保存
            </Button>
          </>
        }
      >
        <div className="space-y-4 text-xs">
          <div className="space-y-2.5">
            <label className="block space-y-1">
              <span className="text-[12px] font-medium text-[var(--foreground)]">群聊名称</span>
              <input
                type="text"
                value={editTitle}
                maxLength={125}
                onChange={(e) => setEditTitle(e.target.value)}
                className="gs-ring-hairline h-8 w-full rounded-[8px] border-0 bg-[var(--muted-fill,var(--gs-composer))] px-2.5 text-[12px] text-[var(--foreground)] outline-none focus:ring-1 focus:ring-[var(--brand)]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[12px] font-medium text-[var(--foreground)]">群说明</span>
              <input
                type="text"
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                className="gs-ring-hairline h-8 w-full rounded-[8px] border-0 bg-[var(--muted-fill,var(--gs-composer))] px-2.5 text-[12px] text-[var(--foreground)] outline-none focus:ring-1 focus:ring-[var(--brand)]"
              />
            </label>
          </div>

          <div
            data-testid="group-info-members-section"
            className="space-y-2 gs-hairline-t pt-3"
          >
            <div className="flex items-center justify-between text-[12px] font-medium text-[var(--foreground)]">
              <span>当前成员</span>
              <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground)]">
                {participantMembers.length}
              </span>
            </div>
            <div className="max-h-[168px] space-y-1 overflow-y-auto">
              {participantMembers.map((m) => (
                <div
                  key={m.memberId}
                  className="flex h-[36px] items-center justify-between gap-2 rounded-[8px] px-2 hover:bg-[var(--surface-hover)]"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setInfoOpen(false);
                      openMemberProfile(m.memberId, m.displayName);
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2 border-0 bg-transparent text-left"
                  >
                    <MemberAvatar
                      kind={m.kind}
                      avatar={m.avatar}
                      displayName={m.displayName}
                      size="sm"
                    />
                    <span className="truncate text-[12px] font-medium text-[var(--foreground)]">
                      {m.displayName}
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid={`group-member-remove-${m.memberId}`}
                    disabled={memberBusyId !== null || participantMembers.length <= 1}
                    onClick={() => void handleRemoveParticipant(m.memberId)}
                    className="inline-flex h-[24px] shrink-0 items-center rounded-[6px] border-0 bg-transparent px-2 text-[11px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-selected)] hover:text-[var(--destructive)] disabled:opacity-40"
                  >
                    移除
                  </button>
                </div>
              ))}
            </div>

            {addableMembers.length > 0 ? (
              <div className="space-y-1 pt-2">
                <div className="text-[11px] font-medium text-[var(--muted-foreground)]">
                  可添加成员
                </div>
                <div className="max-h-[132px] space-y-1 overflow-y-auto">
                  {addableMembers.map((m) => (
                    <div
                      key={m.memberId}
                      className="flex h-[34px] items-center justify-between gap-2 rounded-[8px] px-2 hover:bg-[var(--surface-hover)]"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <MemberAvatar
                          kind={m.kind}
                          avatar={m.avatar}
                          displayName={m.displayName}
                          size="sm"
                        />
                        <span className="truncate text-[12px] text-[var(--foreground)]">
                          {m.displayName}
                        </span>
                      </div>
                      <button
                        type="button"
                        data-testid={`group-member-add-${m.memberId}`}
                        disabled={memberBusyId !== null}
                        onClick={() => void handleAddParticipant(m.memberId)}
                        className="inline-flex h-[24px] shrink-0 items-center rounded-[6px] border-0 bg-transparent px-2 text-[11px] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-selected)] disabled:opacity-40"
                      >
                        添加
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 gs-hairline-t pt-3">
            <Button
              variant="ghost"
              size="sm"
              leadingIcon="bell"
              testId="group-info-toggle-mention"
              onClick={() => void handleToggleMentionOnly()}
            >
              {mentionOnly ? "仅 @ 触发" : "自动响应"}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              leadingIcon="search"
              testId="group-info-search-btn"
              onClick={() => {
                setInfoOpen(false);
                setSearchOpen((v) => !v);
              }}
            >
              搜索消息
            </Button>
            <Button
              variant="ghost"
              size="sm"
              leadingIcon="layers"
              testId="group-info-threads-btn"
              onClick={() => {
                setInfoOpen(false);
                openThreadDock(null);
              }}
            >
              线程与任务
            </Button>
            {outlineTurnItems.length >= 2 ? (
              <Button
                variant="ghost"
                size="sm"
                leadingIcon="chat-outline"
                testId="group-info-outline-btn"
                onClick={() => {
                  setInfoOpen(false);
                  setMobileOutlineOpen(true);
                }}
              >
                会话大纲
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              leadingIcon="archive"
              testId="group-info-archive-btn"
              className="ml-auto text-[var(--destructive)]"
              onClick={() => {
                setInfoOpen(false);
                setArchiveOpen(true);
              }}
            >
              归档群聊
            </Button>
          </div>

          {editError ? (
            <div role="alert" className="text-[11px] text-[var(--destructive)]">
              {editError}
            </div>
          ) : null}
        </div>
      </Dialog>

      <Dialog
        open={concludeOpen}
        onClose={() => {
          if (!concludeBusy) setConcludeOpen(false);
        }}
        title="结项总结"
        description="填写简洁结论（最多 300 字），结项后将锁定发言。"
        size="sm"
        className="gs-modal-fixed-height gs-modal-fixed-height-compact"
        testId="group-conclude-dialog"
        dismissOnScrim={!concludeBusy}
        footer={
          <>
            <Button
              variant="ghost"
              disabled={concludeBusy}
              onClick={() => setConcludeOpen(false)}
            >
              取消
            </Button>
            <Button
              variant="primary"
              loading={concludeBusy}
              disabled={
                concludeBusy ||
                !concludeSummary.trim() ||
                concludeSummary.trim().length > 300
              }
              testId="group-conclude-submit-btn"
              onClick={() => void handleConcludeDynamicGroup()}
            >
              确认结项
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-[12px]">
          <label className="block space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-[var(--foreground)]">结论摘要</span>
              <span className="font-mono text-[11px] tabular-nums text-[var(--muted-foreground)]">
                {concludeSummary.trim().length}/300
              </span>
            </div>
            <textarea
              data-testid="group-conclude-summary-input"
              value={concludeSummary}
              maxLength={300}
              rows={5}
              onChange={(e) => setConcludeSummary(e.target.value)}
              placeholder="概括已达成的结论、关键取舍与后续动作…"
              className="gs-ring-hairline w-full resize-none rounded-[8px] border-0 bg-[var(--muted-fill,var(--gs-composer))] px-3 py-2 text-[12px] leading-[18px] text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)] focus:ring-1 focus:ring-[var(--brand)]"
            />
          </label>

          <label className="flex items-center gap-2 text-[12px] text-[var(--foreground,var(--gs-text-secondary))]">
            <input
              type="checkbox"
              data-testid="group-conclude-archive-checkbox"
              checked={concludeArchive}
              onChange={(e) => setConcludeArchive(e.target.checked)}
              className="gs-checkbox"
            />
            <span>结项后归档此动态群聊</span>
          </label>

          {concludeError ? (
            <div role="alert" className="text-[11px] text-[var(--destructive)]">
              {concludeError}
            </div>
          ) : null}
        </div>
      </Dialog>

      <ConfirmDialog
        open={archiveOpen}
        title={`归档群聊「${thread.title}」？`}
        description="归档后群聊将从默认列表隐藏，历史消息仍可保留查阅。"
        confirmLabel="确认归档"
        tone="danger"
        testId="group-archive-confirm"
        onCancel={() => setArchiveOpen(false)}
        onConfirm={async () => {
          await archiveThread(projectId, thread.id);
          setArchiveOpen(false);
          notifyCommThreadsChanged(projectId);
          onThreadArchived?.(thread.id);
        }}
      />
    </div>
  );
}
