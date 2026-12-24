import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { isBotMemberKind, type OrgMessage, type ProjectOrgMember } from "@gamestudio/protocol";
import { api } from "../../../lib/api";
import {
  applyMentionToText,
  archiveThread,
  buildMentionSuggestions,
  extractActiveMentionQuery,
  formatCommTime,
  notifyCommThreadsChanged,
  readCommDraft,
  subscribeCommThreadsChanged,
  updateThread,
  writeCommDraft,
  type OrgThreadV3,
} from "../../../lib/api-v3/threads";
import {
  buildMemberDisplayMap,
  resolveMemberDisplay,
} from "../../../lib/member-display";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import { MemberAvatar } from "../../MemberAvatar";
import { StudioIcon } from "../../icons";
import { Badge } from "../../ui/Badge";
import { Button, IconButton } from "../../ui/Button";
import { ConfirmDialog } from "../../ui/ConfirmDialog";
import { Dialog } from "../../ui/Dialog";
import { EmptyState } from "../../ui/EmptyState";
import { ErrorState } from "../../ui/ErrorState";
import { useMenuTrigger, type MenuItem } from "../../ui/Menu";
import { SkeletonGroup, SkeletonText } from "../../ui/Skeleton";
import { StudioSelect } from "../../ui/StudioSelect";
import { OrgMessageCard } from "./OrgMessageCard";

export interface GroupChatViewProps {
  projectId: string;
  thread: OrgThreadV3;
  members: ReadonlyArray<ProjectOrgMember>;
  onThreadUpdated?: (thread: OrgThreadV3) => void;
  onThreadArchived?: (threadId: string) => void;
}

function renderFormattedBody(text: string): ReactNode {
  const parts = text.split(/(@(?:所有人|all|role:[a-zA-Z0-9_-]+|template:[a-zA-Z0-9_-]+|[a-zA-Z0-9_\u4e00-\u9fff][a-zA-Z0-9_.\-\u4e00-\u9fff]*))/gi);
  return parts.map((part, idx) =>
    part.startsWith("@") ? (
      <span key={idx} className="gs-comm-mention">
        {part}
      </span>
    ) : (
      <span key={idx}>{part}</span>
    ),
  );
}

/**
 * UI v3 活跃群聊视图（对齐 core-comm-group-chat-active.svg）。
 */
export function GroupChatView({
  projectId,
  thread,
  members,
  onThreadUpdated,
  onThreadArchived,
}: GroupChatViewProps) {
  const studio = useOptionalStudio();
  const rightDock = useOptionalRightDockActions();
  const draftScope = `thread:${thread.id}`;
  const messagesVersion = studio?.orgMessagesVersionByProject?.[projectId] ?? 0;

  const [messages, setMessages] = useState<OrgMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState(() => readCommDraft(projectId, draftScope));
  const [msgType, setMsgType] = useState<"chat" | "question" | "status" | "handoff">("chat");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeMentionIdx, setActiveMentionIdx] = useState(0);

  // Settings / Edit / Archive dialogs
  const [editOpen, setEditOpen] = useState(false);
  const [editTitle, setEditTitle] = useState(thread.title);
  const [editDesc, setEditDesc] = useState(thread.description ?? "");
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);

  useEffect(() => {
    setDraft(readCommDraft(projectId, draftScope));
    setSendError(null);
  }, [projectId, draftScope]);

  const updateDraft = (next: string) => {
    setDraft(next);
    writeCommDraft(projectId, draftScope, next);
  };

  const loadMessages = useCallback(async () => {
    setError(null);
    try {
      const res = await api.listOrgThreadMessages(projectId, thread.id);
      setMessages(res.messages ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载群聊消息失败");
    } finally {
      setLoading(false);
    }
  }, [projectId, thread.id]);

  useEffect(() => {
    setLoading(true);
    void loadMessages();
  }, [loadMessages, messagesVersion]);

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

  const mentionMatch = useMemo(() => extractActiveMentionQuery(draft), [draft]);
  const mentionSuggestions = useMemo(
    () => buildMentionSuggestions(draft, members),
    [draft, members],
  );

  useEffect(() => {
    setActiveMentionIdx(0);
  }, [mentionMatch]);

  const mentionOnly = thread.settings?.mentionOnly !== false;

  const participantNames = useMemo(() => {
    const names = (thread.participants ?? [])
      .map((id) => memberMap.get(id)?.displayName)
      .filter((n): n is string => Boolean(n));
    return names;
  }, [memberMap, thread.participants]);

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
      rootMessages: filteredRoots.sort((a, b) => a.createdAt - b.createdAt),
      repliesByRootId: replyMap,
    };
  }, [messages, searchQuery]);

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

  const handleSend = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setSendError(null);
    try {
      await api.postOrgThreadMessage(projectId, thread.id, {
        msgType,
        subject: "",
        bodyMd: text,
      });
      updateDraft("");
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
      setEditOpen(false);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setEditBusy(false);
    }
  };

  const settingsItems: MenuItem[] = [
    {
      id: "edit",
      label: "编辑名称与说明",
      icon: "edit",
      testId: "group-menu-edit",
      onSelect: () => {
        setEditTitle(thread.title);
        setEditDesc(thread.description ?? "");
        setEditError(null);
        setEditOpen(true);
      },
    },
    {
      id: "toggle-mention",
      label: mentionOnly ? "切换为「自动响应」" : "切换为「仅 @ 提及」",
      icon: "bell",
      checked: mentionOnly,
      testId: "group-menu-toggle-mention",
      onSelect: () => void handleToggleMentionOnly(),
    },
    {
      id: "archive",
      label: "归档群聊",
      icon: "archive",
      tone: "danger",
      dividerBefore: true,
      testId: "group-menu-archive",
      onSelect: () => setArchiveOpen(true),
    },
  ];

  const settingsMenu = useMenuTrigger({
    items: settingsItems,
    ariaLabel: "群聊设置菜单",
    testId: "group-settings-menu",
  });

  const subtitleParts = [
    `${thread.participants?.length ?? 0} 名成员${
      participantNames.length > 0 ? `（${participantNames.slice(0, 4).join("、")}）` : ""
    }`,
    mentionOnly ? "仅 @提及 时触发 Bot 回复" : "自动响应",
  ];

  return (
    <div
      data-testid="group-chat-view"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--gs-surface)]"
    >
      {/* Clean header */}
      <div
        data-testid="group-chat-header"
        data-v3-title-row="true"
        className="flex h-[54px] shrink-0 items-center justify-between gap-3 border-b border-[var(--gs-border)] px-4 sm:px-5"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] border border-[var(--gs-border)] bg-[var(--gs-surface-elevated)] text-[15px] font-semibold text-[var(--gs-accent-text,var(--gs-accent))]"
          >
            #
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-[14px] font-semibold leading-5 text-[var(--gs-text-strong)]">
              {thread.title}
            </h2>
            <p className="truncate text-[10.5px] leading-4 text-[var(--gs-text-muted)]">
              {subtitleParts.join(" · ")}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <IconButton
            icon="search"
            label="搜索群消息"
            size="sm"
            variant="secondary"
            testId="group-search-toggle"
            onClick={() => setSearchOpen((v) => !v)}
          />
          <Button
            variant="secondary"
            size="sm"
            testId="group-open-thread-dock-btn"
            onClick={() => openThreadDock(null)}
          >
            线程与任务
          </Button>
          <IconButton
            icon="more-horizontal"
            label="群聊设置"
            size="sm"
            variant="ghost"
            testId="group-settings-trigger"
            {...settingsMenu.moreButtonProps}
          />
        </div>
      </div>

      {searchOpen ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-4 py-2">
          <StudioIcon name="search" size="xs" tone="muted" />
          <input
            type="text"
            data-testid="group-search-input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索消息内容或发言人…"
            className="min-w-0 flex-1 bg-transparent text-[11.5px] text-[var(--gs-text)] outline-none placeholder:text-[var(--gs-text-subtle)]"
          />
          {searchQuery ? (
            <Button variant="ghost" size="sm" onClick={() => setSearchQuery("")}>
              清除
            </Button>
          ) : null}
        </div>
      ) : null}

      {/* Message stream */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
        {loading && messages.length === 0 ? (
          <div className="mx-auto max-w-[760px]">
            <SkeletonGroup label="正在加载群聊消息">
              <SkeletonText lines={5} />
            </SkeletonGroup>
          </div>
        ) : error && messages.length === 0 ? (
          <ErrorState
            size="sm"
            title="消息加载失败"
            message={error}
            onRetry={() => void loadMessages()}
          />
        ) : rootMessages.length === 0 ? (
          <EmptyState
            size="sm"
            icon="message"
            title={searchQuery ? "没有匹配的消息" : "开始群聊协作"}
            description={
              searchQuery
                ? "尝试更换搜索关键词。"
                : "输入 @ 提及成员或 Bot 发起协作讨论。"
            }
          />
        ) : (
          <div className="mx-auto max-w-[760px] space-y-5">
            {rootMessages.map((msg) => {
              const author = resolveMemberDisplay(msg.authorMemberId, memberMap, {
                preferredName: msg.authorDisplayName,
                kind: msg.authorKind,
                fallbackLabel: "系统",
                currentMemberId: studio?.currentMemberId ?? null,
              });
              const isBot = isBotMemberKind(author.kind);
              const replies = repliesByRootId[msg.id] ?? [];
              const lastReply = replies[replies.length - 1] ?? null;
              const botTurnId =
                typeof (msg.payload as Record<string, unknown> | undefined)?.botTurnId === "string"
                  ? String((msg.payload as Record<string, unknown>).botTurnId)
                  : null;

              return (
                <div
                  key={msg.id}
                  data-testid={`group-msg-${msg.id}`}
                  className="group flex items-start gap-2.5"
                >
                  <MemberAvatar
                    kind={author.kind}
                    avatarId={author.avatarId}
                    avatarUrl={author.avatarUrl}
                    displayName={author.displayName}
                    size="md"
                    status={isBot ? "idle" : null}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="font-semibold text-[var(--gs-text-strong)]">
                        {author.displayName}
                      </span>
                      {isBot ? (
                        <Badge tone="neutral" size="sm">
                          Bot
                        </Badge>
                      ) : null}
                      {msg.hopCount > 0 ? (
                        <span className="rounded bg-[var(--gs-surface-subtle)] px-1 font-mono text-[9.5px] text-[var(--gs-text-subtle)]">
                          hop {msg.hopCount}
                        </span>
                      ) : null}
                      <span className="text-[9.5px] text-[var(--gs-text-subtle)] tabular-nums">
                        {formatCommTime(msg.createdAt)}
                      </span>
                      <div className="ml-auto flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                        {botTurnId ? (
                          <button
                            type="button"
                            data-testid={`msg-replay-turn-${msg.id}`}
                            onClick={() =>
                              rightDock?.openRightDockPane({
                                kind: "bot_turn_replay",
                                payload: { projectId, turnId: botTurnId },
                              })
                            }
                            className="rounded-[5px] border border-[var(--gs-border)] px-1.5 py-0.5 text-[10px] text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-hover)]"
                          >
                            回放回合
                          </button>
                        ) : null}
                        <button
                          type="button"
                          data-testid={`group-msg-reply-btn-${msg.id}`}
                          onClick={() => openThreadDock(msg.id)}
                          className="rounded-[5px] border border-[var(--gs-border)] px-1.5 py-0.5 text-[10px] text-[var(--gs-text-secondary)] hover:bg-[var(--gs-surface-hover)]"
                        >
                          回复
                        </button>
                      </div>
                    </div>

                    <div className="mt-1 whitespace-pre-wrap break-words text-[12px] leading-5 text-[var(--gs-text-secondary)]">
                      {renderFormattedBody(msg.bodyMd)}
                    </div>

                    <OrgMessageCard
                      projectId={projectId}
                      message={msg}
                      onActionDone={() => void loadMessages()}
                    />

                    {replies.length > 0 ? (
                      <button
                        type="button"
                        data-testid={`group-msg-replies-${msg.id}`}
                        onClick={() => openThreadDock(msg.id)}
                        className="mt-2 inline-flex items-center gap-2 rounded-full border border-[var(--gs-border)] bg-[var(--gs-surface-elevated)] px-2.5 py-1 text-[10px] font-medium text-[var(--gs-accent-text,var(--gs-accent))] transition-colors hover:bg-[var(--gs-surface-hover)]"
                      >
                        <span className="tabular-nums">{replies.length} 条线程回复</span>
                        {lastReply ? (
                          <span className="text-[var(--gs-text-muted)]">
                            {formatCommTime(lastReply.createdAt)}
                          </span>
                        ) : null}
                        <span aria-hidden="true">›</span>
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Composer */}
      <div className="shrink-0 px-4 pb-3.5 pt-2 sm:px-5">
        <div className="relative mx-auto max-w-[760px]">
          {mentionSuggestions.length > 0 ? (
            <div
              data-testid="org-mention-autocomplete"
              role="listbox"
              aria-label="@ 提及建议"
              className="absolute bottom-full left-0 right-0 z-20 mb-1.5 max-h-48 overflow-y-auto rounded-[10px] border border-[var(--gs-border-strong)] bg-[var(--gs-card,var(--gs-surface-elevated))] p-1"
            >
              {mentionSuggestions.map((s, idx) => (
                <button
                  key={s.key}
                  type="button"
                  role="option"
                  aria-selected={idx === activeMentionIdx}
                  data-testid={`mention-opt-${s.key}`}
                  onClick={() => updateDraft(applyMentionToText(draft, s.insert))}
                  className={`flex w-full items-center justify-between gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[11px] ${
                    idx === activeMentionIdx
                      ? "bg-[var(--gs-sidebar-active,var(--gs-surface-hover))]"
                      : "hover:bg-[var(--gs-surface-hover)]"
                  }`}
                >
                  <span className="font-mono font-medium text-[var(--gs-accent-text,var(--gs-accent))]">
                    {s.label}
                  </span>
                  <span className="truncate text-[10px] text-[var(--gs-text-muted)]">
                    {s.meta}
                  </span>
                </button>
              ))}
            </div>
          ) : null}

          {sendError ? (
            <div
              role="alert"
              data-testid="group-chat-send-error"
              className="mb-1.5 rounded-[7px] border border-[var(--gs-danger)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-[11px] text-[var(--gs-danger)]"
            >
              {sendError}
            </div>
          ) : null}

          <div className="rounded-[10px] border border-[var(--gs-border)] bg-[var(--gs-card,var(--gs-surface-elevated))] p-2.5">
            <textarea
              rows={2}
              data-testid="group-chat-input"
              value={draft}
              onChange={(e) => updateDraft(e.target.value)}
              onKeyDown={(e) => {
                if (mentionSuggestions.length > 0 && mentionMatch !== null) {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setActiveMentionIdx((i) => (i + 1) % mentionSuggestions.length);
                    return;
                  }
                  if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setActiveMentionIdx(
                      (i) => (i - 1 + mentionSuggestions.length) % mentionSuggestions.length,
                    );
                    return;
                  }
                  if (e.key === "Tab") {
                    e.preventDefault();
                    const picked = mentionSuggestions[activeMentionIdx] ?? mentionSuggestions[0];
                    if (picked) updateDraft(applyMentionToText(draft, picked.insert));
                    return;
                  }
                  if (e.key === "Enter" && !e.shiftKey && !draft.endsWith(" ")) {
                    e.preventDefault();
                    const picked = mentionSuggestions[activeMentionIdx] ?? mentionSuggestions[0];
                    if (picked) updateDraft(applyMentionToText(draft, picked.insert));
                    return;
                  }
                }
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={`发消息到 #${thread.title}，@ 成员触发 AI 回复…`}
              className="w-full resize-none bg-transparent text-[12px] leading-5 text-[var(--gs-text)] outline-none placeholder:text-[var(--gs-text-subtle)]"
            />
            <div className="mt-2 flex items-center justify-between gap-2 border-t border-[var(--gs-border)] pt-2">
              <div className="flex items-center gap-2">
                <div className="w-[106px] shrink-0">
                  <StudioSelect
                    ariaLabel="消息类型"
                    size="sm"
                    value={msgType}
                    onChange={(v) => setMsgType(v as typeof msgType)}
                    options={[
                      { value: "chat", label: "对话" },
                      { value: "question", label: "提问" },
                      { value: "status", label: "进度(不唤醒)" },
                      { value: "handoff", label: "移交" },
                    ]}
                  />
                </div>
                <button
                  type="button"
                  data-testid="group-quick-mention-btn"
                  onClick={() => updateDraft(`${draft}${draft && !draft.endsWith(" ") ? " " : ""}@`)}
                  className="text-[10.5px] font-medium text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
                >
                  @ 成员
                </button>
              </div>
              <div className="flex items-center gap-2">
                <span className="hidden text-[9.5px] text-[var(--gs-text-subtle)] sm:inline">
                  按 Enter 发送
                </span>
                <Button
                  variant="primary"
                  size="sm"
                  testId="group-chat-send-btn"
                  disabled={!draft.trim() || sending}
                  loading={sending}
                  onClick={() => void handleSend()}
                >
                  发送
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {settingsMenu.menu}

      {/* Edit group dialog */}
      <Dialog
        open={editOpen}
        onClose={() => {
          if (!editBusy) setEditOpen(false);
        }}
        title="编辑群聊信息"
        size="sm"
        testId="group-edit-dialog"
        footer={
          <>
            <Button variant="secondary" disabled={editBusy} onClick={() => setEditOpen(false)}>
              取消
            </Button>
            <Button variant="primary" loading={editBusy} onClick={() => void handleSaveEdit()}>
              保存
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">群聊名称</span>
            <input
              type="text"
              value={editTitle}
              maxLength={125}
              onChange={(e) => setEditTitle(e.target.value)}
              className="h-8 w-full rounded-[6px] border border-[var(--gs-border)] bg-[var(--gs-input,var(--gs-composer))] px-2.5 text-[12px] text-[var(--gs-text)] outline-none focus:border-[var(--gs-accent)]"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-[var(--gs-text-secondary)]">群说明</span>
            <input
              type="text"
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
              className="h-8 w-full rounded-[6px] border border-[var(--gs-border)] bg-[var(--gs-input,var(--gs-composer))] px-2.5 text-[12px] text-[var(--gs-text)] outline-none focus:border-[var(--gs-accent)]"
            />
          </label>
          {editError ? (
            <div role="alert" className="text-[11px] text-[var(--gs-danger)]">
              {editError}
            </div>
          ) : null}
        </div>
      </Dialog>

      {/* Archive confirm dialog */}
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
