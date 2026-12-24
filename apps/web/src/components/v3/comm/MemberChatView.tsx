import { useCallback, useEffect, useMemo, useState } from "react";
import { isBotMemberKind, type OrgMessage, type ProjectOrgMember } from "@gamestudio/protocol";
import { api } from "../../../lib/api";
import {
  createMemberSession,
  formatCommTime,
  notifyCommThreadsChanged,
  readCommDraft,
  subscribeCommThreadsChanged,
  writeCommDraft,
  type OrgThreadV3,
} from "../../../lib/api-v3/threads";
import { useOptionalRightDockActions } from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import { MemberAvatar } from "../../MemberAvatar";
import { StudioIcon } from "../../icons";
import { Button, IconButton } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { ErrorState } from "../../ui/ErrorState";
import { SkeletonGroup, SkeletonText } from "../../ui/Skeleton";
import { OrgMessageCard } from "./OrgMessageCard";

export interface MemberChatViewProps {
  projectId: string;
  member: ProjectOrgMember;
  sessions: ReadonlyArray<OrgThreadV3>;
  activeThreadId?: string;
  onSelectSession?: (threadId: string) => void;
  onSessionCreated?: (thread: OrgThreadV3) => void;
}

/**
 * UI v3 1v1 成员私聊视图（对齐 core-comm-dm-list-sessions.svg 与 core-comm-dm-chat-light.svg）。
 */
export function MemberChatView({
  projectId,
  member,
  sessions,
  activeThreadId,
  onSelectSession,
  onSessionCreated,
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
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [creatingSession, setCreatingSession] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    setDraft(readCommDraft(projectId, draftScope));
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

  const handleSend = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setSendError(null);
    try {
      let targetThread = activeThread;
      if (!targetThread) {
        targetThread = await createMemberSession(
          projectId,
          member.memberId,
          text.slice(0, 28) || `与${member.displayName}的对话`,
          studio?.currentMemberId ?? null,
        );
        onSessionCreated?.(targetThread);
        onSelectSession?.(targetThread.id);
      }
      await api.postOrgThreadMessage(projectId, targetThread.id, {
        msgType: "chat",
        subject: "",
        bodyMd: text,
      });
      updateDraft("");
      notifyCommThreadsChanged(projectId);
      const res = await api.listOrgThreadMessages(projectId, targetThread.id);
      setMessages(res.messages ?? []);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "发送失败，草稿已保留");
    } finally {
      setSending(false);
    }
  };

  const currentMemberId = studio?.currentMemberId ?? null;
  const currentUserId = studio?.user?.id ?? null;

  return (
    <div
      data-testid="member-chat-view"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--gs-surface)]"
    >
      {/* Clean header */}
      <div
        data-testid="member-chat-header"
        data-v3-title-row="true"
        className="flex h-[54px] shrink-0 items-center justify-between gap-3 border-b border-[var(--gs-border)] px-4 sm:px-5"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <MemberAvatar
            kind={member.kind}
            avatar={member.avatar}
            displayName={member.displayName}
            size="md"
            status={
              activeThread?.activeTurnStatus === "running"
                ? "running"
                : isBot
                  ? "idle"
                  : null
            }
          />
          <div className="min-w-0">
            <h2 className="truncate text-[14px] font-semibold leading-5 text-[var(--gs-text-strong)]">
              {member.displayName}
            </h2>
            <p className="truncate text-[10.5px] leading-4 text-[var(--gs-text-muted)]">
              {member.title || (isBot ? "AI 伙伴" : "协作成员")} · 会话：
              {activeThread?.title || "新对话"}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            testId="member-chat-new-session-btn"
            loading={creatingSession}
            onClick={() => void handleCreateSession()}
          >
            + 新建会话
          </Button>
          <IconButton
            icon="search"
            label="搜索会话消息"
            size="sm"
            variant="secondary"
            testId="member-chat-search-toggle"
            onClick={() => setSearchOpen((v) => !v)}
          />
          <Button
            variant="secondary"
            size="sm"
            testId="member-chat-open-profile-btn"
            onClick={() =>
              rightDock?.openRightDockPane({
                kind: "member_profile",
                title: `${member.displayName} · 档案与设置`,
                payload: {
                  projectId,
                  memberId: member.memberId,
                  initialTab: "profile",
                },
              })
            }
          >
            成员资料
          </Button>
        </div>
      </div>

      {/* Optional compact session strip */}
      {sessions.length > 1 ? (
        <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-4 py-1.5">
          {sessions.map((s) => {
            const active = activeThread?.id === s.id;
            return (
              <button
                key={s.id}
                type="button"
                data-testid={`member-chat-session-pill-${s.id}`}
                onClick={() => onSelectSession?.(s.id)}
                className={`h-6 shrink-0 rounded-[6px] border px-2 text-[10.5px] transition-colors ${
                  active
                    ? "border-[var(--gs-accent)] bg-[var(--gs-sidebar-active,var(--gs-surface-active))] font-medium text-[var(--gs-text-strong)]"
                    : "border-[var(--gs-border)] bg-transparent text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)]"
                }`}
              >
                {s.title || "会话"}
              </button>
            );
          })}
        </div>
      ) : null}

      {searchOpen ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-4 py-2">
          <StudioIcon name="search" size="xs" tone="muted" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索私聊消息…"
            className="min-w-0 flex-1 bg-transparent text-[11.5px] text-[var(--gs-text)] outline-none placeholder:text-[var(--gs-text-subtle)]"
          />
          {searchQuery ? (
            <Button variant="ghost" size="sm" onClick={() => setSearchQuery("")}>
              清除
            </Button>
          ) : null}
        </div>
      ) : null}

      {/* Messages */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
        {loading && messages.length === 0 ? (
          <div className="mx-auto max-w-[820px]">
            <SkeletonGroup label="正在加载私聊消息">
              <SkeletonText lines={4} />
            </SkeletonGroup>
          </div>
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
          <div className="mx-auto max-w-[820px] space-y-4">
            {visibleMessages.map((msg) => {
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
                    className="flex items-end justify-end gap-2.5"
                  >
                    <span className="shrink-0 text-[9.5px] text-[var(--gs-text-subtle)] tabular-nums">
                      {formatCommTime(msg.createdAt)}
                    </span>
                    <div className="max-w-[72%] rounded-[10px] border border-[var(--gs-accent)] bg-[var(--gs-sidebar-active,var(--gs-surface-active))] px-3.5 py-2.5 text-[12px] leading-5 text-[var(--gs-text)]">
                      <div className="whitespace-pre-wrap break-words">{msg.bodyMd}</div>
                      <OrgMessageCard projectId={projectId} message={msg} />
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={msg.id}
                  data-testid={`dm-msg-${msg.id}`}
                  className="flex items-end gap-2.5"
                >
                  <MemberAvatar
                    kind={member.kind}
                    avatar={member.avatar}
                    displayName={member.displayName}
                    size="md"
                    status={isBot ? "idle" : null}
                  />
                  <div className="max-w-[76%] rounded-[10px] border border-[var(--gs-border)] bg-[var(--gs-card,var(--gs-surface-elevated))] px-3.5 py-2.5 text-[12px] leading-5 text-[var(--gs-text-secondary)]">
                    <div className="whitespace-pre-wrap break-words text-[var(--gs-text)]">
                      {msg.bodyMd}
                    </div>
                    <OrgMessageCard projectId={projectId} message={msg} />
                    {botTurnId ? (
                      <div className="mt-1.5">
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
                      </div>
                    ) : null}
                  </div>
                  <span className="shrink-0 text-[9.5px] text-[var(--gs-text-subtle)] tabular-nums">
                    {formatCommTime(msg.createdAt)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Composer */}
      <div className="shrink-0 px-4 pb-3.5 pt-2 sm:px-5">
        <div className="mx-auto max-w-[820px]">
          {sendError ? (
            <div
              role="alert"
              data-testid="member-chat-send-error"
              className="mb-1.5 rounded-[7px] border border-[var(--gs-danger)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-[11px] text-[var(--gs-danger)]"
            >
              {sendError}
            </div>
          ) : null}
          <div className="rounded-[10px] border border-[var(--gs-border)] bg-[var(--gs-card,var(--gs-surface-elevated))] p-2.5">
            <textarea
              rows={2}
              data-testid="member-chat-input"
              value={draft}
              onChange={(e) => updateDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={`发消息给 ${member.displayName}${activeThread ? `（当前会话：${activeThread.title}）` : ""}…`}
              className="w-full resize-none bg-transparent text-[12px] leading-5 text-[var(--gs-text)] outline-none placeholder:text-[var(--gs-text-subtle)]"
            />
            <div className="mt-2 flex items-center justify-between gap-2 border-t border-[var(--gs-border)] pt-2">
              <span className="text-[10px] text-[var(--gs-text-subtle)]">
                1v1 私密会话 · 按 Enter 发送
              </span>
              <Button
                variant="primary"
                size="sm"
                testId="member-chat-send-btn"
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
  );
}
