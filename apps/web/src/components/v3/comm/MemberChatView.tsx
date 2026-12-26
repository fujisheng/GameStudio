import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DISPATCH_MESSAGE_MAX_ATTACHMENTS,
  isBotMemberKind,
  type OrgMessage,
  type ProjectOrgMember,
} from "@gamestudio/protocol";
import { api, dispatchAttachmentUrl } from "../../../lib/api";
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
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import {
  DISPATCH_IMAGE_ACCEPT,
  useComposerImages,
} from "../../../lib/use-composer-images";
import { MemberAvatar } from "../../MemberAvatar";
import { MarkdownContent } from "../../MarkdownContent";
import { ComposerAttachmentBar } from "../../chat/ComposerAttachmentBar";
import { UnifiedChatComposer } from "../../chat/UnifiedChatComposer";
import { UnifiedChatHeader } from "../../chat/UnifiedChatHeader";
import {
  UNIFIED_USER_BUBBLE_CLASS,
  UnifiedMessageStream,
} from "../../chat/UnifiedMessageStream";
import { ComposerPendingLinksBar } from "../../composer/ComposerPendingLinksBar";
import { StudioIcon } from "../../icons";
import { ChatAutolinkText } from "../../right-dock/ChatAutolinkText";
import { Button } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { ErrorState } from "../../ui/ErrorState";
import { IconActionButton } from "../../ui/IconActionButton";
import { Menu, type MenuItem } from "../../ui/Menu";
import { SkeletonGroup, SkeletonText } from "../../ui/Skeleton";
import { OrgMessageCard } from "./OrgMessageCard";

export interface MemberChatViewProps {
  projectId: string;
  member: ProjectOrgMember;
  sessions: ReadonlyArray<OrgThreadV3>;
  activeThreadId?: string;
  onSelectSession?: (threadId: string) => void;
  onSessionCreated?: (thread: OrgThreadV3) => void;
  onBack?: () => void;
  backLabel?: string;
}

/**
 * UI v3 1v1 成员私聊视图（统一 max-w-[760px]、48px/44px 顶栏、无框消息流与 UnifiedChatComposer）。
 */
export function MemberChatView({
  projectId,
  member,
  sessions,
  activeThreadId,
  onSelectSession,
  onSessionCreated,
  onBack,
  backLabel,
}: MemberChatViewProps) {
  const studio = useOptionalStudio();
  const rightDock = useOptionalRightDockActions();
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
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState(() => readCommDraft(projectId, draftScope));
  const [pendingLinks, setPendingLinks] = useState<PendingLinkAttachment[]>([]);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [creatingSession, setCreatingSession] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [sessionsMenuOpen, setSessionsMenuOpen] = useState(false);
  const sessionsBtnRef = useRef<HTMLButtonElement | null>(null);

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
    setDraft(readCommDraft(projectId, draftScope));
    setPendingLinks([]);
    setSendError(null);
  }, [projectId, draftScope]);

  const updateDraft = (next: string) => {
    setDraft(next);
    writeCommDraft(projectId, draftScope, next);
  };

  const loadMessages = useCallback(async () => {
    if (!activeThread) {
      setMessages([]);
      setLoading(false);
      return;
    }
    setError(null);
    try {
      const res = await api.listOrgThreadMessages(projectId, activeThread.id);
      setMessages(res.messages ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载会话消息失败");
    } finally {
      setLoading(false);
    }
  }, [activeThread, projectId]);

  useEffect(() => {
    if (activeThread) {
      setLoading(true);
    }
    void loadMessages();
  }, [activeThread, loadMessages, messagesVersion]);

  useEffect(() => {
    return subscribeCommThreadsChanged((changedId) => {
      if (changedId === projectId) {
        void loadMessages();
      }
    });
  }, [loadMessages, projectId]);

  const visibleMessages = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    const sorted = [...messages].sort((a, b) => a.createdAt - b.createdAt);
    return needle
      ? sorted.filter((m) => m.bodyMd.toLowerCase().includes(needle))
      : sorted;
  }, [messages, searchQuery]);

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
      notifyCommThreadsChanged(projectId);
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
        onSessionCreated?.(targetThread);
        onSelectSession?.(targetThread.id);
      }
      await api.postOrgThreadMessage(projectId, targetThread.id, {
        msgType: "chat",
        subject: "",
        bodyMd,
      });
      updateDraft("");
      setPendingLinks([]);
      clearPendingAttachments();
      notifyCommThreadsChanged(projectId);
      const res = await api.listOrgThreadMessages(projectId, targetThread.id);
      setMessages(res.messages ?? []);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "发送失败，草稿已保留");
    } finally {
      setSending(false);
    }
  };

  const sessionMenuItems: MenuItem[] = sessions.map((s) => ({
    id: s.id,
    label: s.title || "会话",
    checked: activeThread?.id === s.id,
    testId: `member-chat-session-pill-${s.id}`,
    onSelect: () => {
      onSelectSession?.(s.id);
      setSessionsMenuOpen(false);
    },
  }));

  const currentMemberId = studio?.currentMemberId ?? null;
  const currentUserId = studio?.user?.id ?? null;

  const subtitle = `${member.title || (isBot ? "AI 伙伴" : "协作成员")}${
    activeThread ? ` · ${activeThread.title}` : ""
  }`;

  return (
    <div
      data-testid="member-chat-view"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
    >
      <UnifiedChatHeader
        testId="member-chat-header"
        onBack={onBack}
        backLabel={backLabel ?? "返回成员"}
        leading={
          <button
            type="button"
            aria-label={`查看 ${member.displayName} 资料`}
            onClick={openProfile}
            className="inline-flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
          >
            <MemberAvatar
              kind={member.kind}
              avatar={member.avatar}
              displayName={member.displayName}
              size="sm"
              status={
                activeThread?.activeTurnStatus === "running"
                  ? "running"
                  : isBot
                    ? "idle"
                    : null
              }
            />
          </button>
        }
        title={member.displayName}
        subtitle={subtitle}
        actions={
          <>
            {sessions.length > 1 ? (
              <>
                <button
                  ref={sessionsBtnRef}
                  type="button"
                  data-testid="member-chat-sessions-trigger"
                  aria-label="切换历史会话"
                  onClick={() => setSessionsMenuOpen((v) => !v)}
                  className="hidden h-[28px] items-center gap-1 rounded-[6px] px-2 text-[12px] font-medium text-[var(--muted-foreground)] transition hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] sm:inline-flex"
                >
                  <span>历史</span>
                  <StudioIcon name="chevron-down" size="xs" />
                </button>
                <Menu
                  open={sessionsMenuOpen}
                  items={sessionMenuItems}
                  anchorRef={sessionsBtnRef}
                  align="end"
                  ariaLabel="切换私聊会话"
                  testId="member-chat-sessions-menu"
                  onClose={() => setSessionsMenuOpen(false)}
                />
              </>
            ) : null}
            <IconActionButton
              icon="plus"
              size="md"
              label="新建会话"
              loading={creatingSession}
              testId="member-chat-new-session-btn"
              onClick={() => void handleCreateSession()}
            />
            <IconActionButton
              icon="search"
              size="md"
              label="搜索会话消息"
              active={searchOpen}
              testId="member-chat-search-toggle"
              onClick={() => setSearchOpen((v) => !v)}
            />
            <IconActionButton
              icon="user"
              size="md"
              label="成员资料"
              testId="member-chat-open-profile-btn"
              onClick={openProfile}
            />
          </>
        }
        belowHeader={
          searchOpen ? (
            <div className="gs-hairline-b flex shrink-0 items-center gap-2 bg-[var(--page-canvas,var(--gs-surface))] px-4 py-2">
              <StudioIcon name="search" size="xs" tone="muted" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索私聊消息…"
                className="min-w-0 flex-1 bg-transparent text-[12px] text-[var(--foreground,var(--gs-text))] outline-none placeholder:text-[var(--muted-foreground,var(--gs-text-subtle))]"
              />
              {searchQuery ? (
                <Button variant="ghost" size="sm" onClick={() => setSearchQuery("")}>
                  清除
                </Button>
              ) : null}
            </div>
          ) : null
        }
      />

      <UnifiedMessageStream variant="canvas">
        {loading && messages.length === 0 ? (
          <SkeletonGroup label="正在加载私聊消息">
            <SkeletonText lines={4} />
          </SkeletonGroup>
        ) : error && messages.length === 0 ? (
          <ErrorState
            size="sm"
            title="私聊消息加载失败"
            message={error}
            onRetry={() => void loadMessages()}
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
          visibleMessages.map((msg) => {
            const isSelf =
              Boolean(currentMemberId && msg.authorMemberId === currentMemberId) ||
              Boolean(currentUserId && msg.authorUserId === currentUserId) ||
              (!msg.authorMemberId && msg.authorKind === "human");
            const botTurnId =
              typeof (msg.payload as Record<string, unknown> | undefined)?.botTurnId === "string"
                ? String((msg.payload as Record<string, unknown>).botTurnId)
                : null;

            if (isSelf) {
              return (
                <div
                  key={msg.id}
                  data-testid={`dm-msg-${msg.id}`}
                  className="flex flex-col items-end gap-1"
                >
                  <div className={`${UNIFIED_USER_BUBBLE_CLASS} max-w-[86%] sm:max-w-[78%]`}>
                    <ChatAutolinkText text={msg.bodyMd} />
                    <OrgMessageCard projectId={projectId} message={msg} />
                  </div>
                  <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-subtle))] tabular-nums">
                    {formatCommTime(msg.createdAt)}
                  </span>
                </div>
              );
            }

            return (
              <div
                key={msg.id}
                data-testid={`dm-msg-${msg.id}`}
                className="group flex items-start gap-2.5"
              >
                <button
                  type="button"
                  aria-label={`查看 ${member.displayName} 资料`}
                  onClick={openProfile}
                  className="mt-0.5 shrink-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
                >
                  <MemberAvatar
                    kind={member.kind}
                    avatar={member.avatar}
                    displayName={member.displayName}
                    size="sm"
                    status={isBot ? "idle" : null}
                  />
                </button>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[11px] leading-[15px]">
                    <button
                      type="button"
                      onClick={openProfile}
                      className="text-[13px] font-semibold leading-[18px] text-[var(--foreground,var(--gs-text-strong))] hover:underline"
                    >
                      {member.displayName}
                    </button>
                    <span className="text-[11px] text-[var(--muted-foreground,var(--gs-text-subtle))] tabular-nums">
                      {formatCommTime(msg.createdAt)}
                    </span>
                    {botTurnId ? (
                      <div className="ml-auto opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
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
                    ) : null}
                  </div>
                  <div className="mt-1 text-[14px] leading-[20px] text-[var(--foreground,var(--gs-text))]">
                    <MarkdownContent
                      content={msg.bodyMd}
                      context={{ surface: "chat", projectId }}
                    />
                  </div>
                  <OrgMessageCard projectId={projectId} message={msg} />
                </div>
              </div>
            );
          })
        )}
      </UnifiedMessageStream>

      <UnifiedChatComposer
        variant="canvas"
        testIdPrefix="member-chat"
        textareaTestId="member-chat-input"
        sendButtonTestId="member-chat-send-btn"
        value={draft}
        onChange={updateDraft}
        placeholder={`发消息给 ${member.displayName}${activeThread ? `（当前会话：${activeThread.title}）` : ""}…`}
        tone={isDraggingImages ? "drag-active" : "default"}
        action={{
          sending,
          isGenerating: isBot && activeThread?.activeTurnStatus === "running",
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
          aboveShell: sendError ? (
            <div
              role="alert"
              data-testid="member-chat-send-error"
              className="gs-callout gs-callout-danger mb-1.5 rounded-[8px] px-3 py-1.5 text-[12px]"
            >
              {sendError}
            </div>
          ) : null,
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
    </div>
  );
}
