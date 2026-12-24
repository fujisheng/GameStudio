import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  OrgMessage,
  OrgThread,
  ProjectOrgMember,
  WorkItem,
} from "@gamestudio/protocol";
import { api } from "../../../lib/api";
import {
  formatCommTime,
  notifyCommThreadsChanged,
  subscribeCommThreadsChanged,
} from "../../../lib/api-v3/threads";
import {
  buildMemberDisplayMap,
  resolveMemberDisplay,
} from "../../../lib/member-display";
import type {
  OrgThreadPanePayload,
  RightDockPaneRenderContext,
} from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import { MemberAvatar } from "../../MemberAvatar";
import { Button } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { ErrorState } from "../../ui/ErrorState";
import { SkeletonGroup, SkeletonText } from "../../ui/Skeleton";
import { StatusDot } from "../../ui/StatusDot";

/**
 * UI v3 右栏话题线程与群关联任务面板（right-dock kind="org_thread"）。
 * 对齐 core-comm-group-chat-active.svg。
 */
export function ThreadRepliesPane({
  payload,
  openPane,
  updateTab,
}: RightDockPaneRenderContext<OrgThreadPanePayload>) {
  const { projectId, threadId, rootMessageId, initialTab = "replies" } = payload;
  const studio = useOptionalStudio();
  const messagesVersion = studio?.orgMessagesVersionByProject?.[projectId] ?? 0;

  const [activeTab, setActiveTab] = useState<"replies" | "tasks">(initialTab);
  const [thread, setThread] = useState<OrgThread | null>(null);
  const [messages, setMessages] = useState<OrgMessage[]>([]);
  const [members, setMembers] = useState<ProjectOrgMember[]>([]);
  const [workItems, setWorkItems] = useState<WorkItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const [msgRes, memRes, wiRes] = await Promise.all([
        api.listOrgThreadMessages(projectId, threadId),
        api.listProjectOrgMembers(projectId).catch(() => ({ members: [] as ProjectOrgMember[] })),
        api.listWorkItems(projectId).catch(() => ({ items: [] as WorkItem[] })),
      ]);
      setThread(msgRes.thread ?? null);
      setMessages(msgRes.messages ?? []);
      setMembers(memRes.members ?? []);
      setWorkItems(wiRes.items ?? []);
      if (msgRes.thread?.title) {
        updateTab({ title: `线程 · ${msgRes.thread.title}` });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载话题线程失败");
    } finally {
      setLoading(false);
    }
  }, [projectId, threadId, updateTab]);

  useEffect(() => {
    setLoading(true);
    void loadData();
  }, [loadData, messagesVersion]);

  useEffect(() => {
    return subscribeCommThreadsChanged((changedProjectId) => {
      if (changedProjectId === projectId) {
        void loadData();
      }
    });
  }, [loadData, projectId]);

  const memberMap = useMemo(
    () =>
      buildMemberDisplayMap([...members, ...(studio?.members ?? [])], {
        currentMemberId: studio?.currentMemberId ?? null,
        currentUserId: studio?.user?.id ?? null,
        currentUser: studio?.user ?? null,
      }),
    [members, studio?.members, studio?.currentMemberId, studio?.user],
  );

  const rootMessage = useMemo<OrgMessage | null>(() => {
    if (messages.length === 0) return null;
    if (rootMessageId) {
      const found = messages.find((m) => m.id === rootMessageId);
      if (found) return found;
    }
    const replyParents = new Set(
      messages.map((m) => m.replyToMessageId).filter((v): v is string => Boolean(v)),
    );
    const roots = messages.filter((m) => !m.replyToMessageId);
    const withReplies = [...roots].reverse().find((m) => replyParents.has(m.id));
    return withReplies ?? roots[roots.length - 1] ?? messages[0] ?? null;
  }, [messages, rootMessageId]);

  const replies = useMemo<OrgMessage[]>(() => {
    if (!rootMessage) return [];
    return messages
      .filter((m) => m.replyToMessageId === rootMessage.id)
      .sort((a, b) => a.createdAt - b.createdAt);
  }, [messages, rootMessage]);

  const linkedItems = useMemo<WorkItem[]>(() => {
    const ids = new Set<string>();
    if (thread?.workItemId) ids.add(thread.workItemId);
    for (const msg of messages) {
      if (msg.workItemId) ids.add(msg.workItemId);
      const pid = (msg.payload as Record<string, unknown> | undefined)?.workItemId;
      if (typeof pid === "string" && pid.trim()) ids.add(pid.trim());
    }
    return workItems.filter((wi) => ids.has(wi.id));
  }, [messages, thread?.workItemId, workItems]);

  const handleSendReply = async () => {
    const text = replyDraft.trim();
    if (!text || !rootMessage || sending) return;
    setSending(true);
    setSendError(null);
    try {
      await api.postOrgThreadMessage(projectId, threadId, {
        msgType: "chat",
        subject: "",
        bodyMd: text,
        replyToMessageId: rootMessage.id,
      });
      setReplyDraft("");
      notifyCommThreadsChanged(projectId);
      await loadData();
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "回复发送失败");
    } finally {
      setSending(false);
    }
  };

  if (loading && !thread && messages.length === 0) {
    return (
      <div data-testid="thread-replies-pane" className="p-4">
        <SkeletonGroup label="正在加载话题线程">
          <SkeletonText lines={4} />
        </SkeletonGroup>
      </div>
    );
  }

  if (error && messages.length === 0) {
    return (
      <div data-testid="thread-replies-pane" className="p-4">
        <ErrorState
          size="sm"
          title="话题线程加载失败"
          message={error}
          onRetry={() => void loadData()}
        />
      </div>
    );
  }

  const rootAuthor = rootMessage
    ? resolveMemberDisplay(rootMessage.authorMemberId, memberMap, {
        preferredName: rootMessage.authorDisplayName,
        kind: rootMessage.authorKind,
        fallbackLabel: "系统",
        currentMemberId: studio?.currentMemberId ?? null,
      })
    : null;

  return (
    <div
      data-testid="thread-replies-pane"
      className="flex h-full min-h-0 flex-1 flex-col bg-[var(--gs-sidebar)] text-xs"
    >
      {/* Tabs */}
      <div
        role="tablist"
        aria-label="话题线程视图"
        className="flex shrink-0 items-center gap-1 border-b border-[var(--gs-border)] px-3 py-2"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "replies"}
          data-testid="thread-pane-tab-replies"
          onClick={() => setActiveTab("replies")}
          className={`h-7 rounded-md px-2.5 text-[11.5px] font-medium transition-colors ${
            activeTab === "replies"
              ? "bg-[var(--gs-sidebar-active,var(--gs-surface-active))] text-[var(--gs-text-strong)]"
              : "text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)]"
          }`}
        >
          话题线程 ({replies.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "tasks"}
          data-testid="thread-pane-tab-tasks"
          onClick={() => setActiveTab("tasks")}
          className={`h-7 rounded-md px-2.5 text-[11.5px] font-medium transition-colors ${
            activeTab === "tasks"
              ? "bg-[var(--gs-sidebar-active,var(--gs-surface-active))] text-[var(--gs-text-strong)]"
              : "text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)]"
          }`}
        >
          群关联任务 ({linkedItems.length})
        </button>
      </div>

      {activeTab === "replies" ? (
        <>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 py-3">
            {rootMessage ? (
              <div className="rounded-[8px] border border-[var(--gs-border)] bg-[var(--gs-card,var(--gs-surface-elevated))] p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--gs-text-muted)]">
                  <span className="truncate font-medium">
                    原消息 · {rootAuthor?.displayName ?? "成员"}
                  </span>
                  <span className="shrink-0 tabular-nums">
                    {formatCommTime(rootMessage.createdAt)}
                  </span>
                </div>
                <div className="whitespace-pre-wrap break-words text-[11.5px] leading-5 text-[var(--gs-text)]">
                  {rootMessage.bodyMd}
                </div>
                {typeof (rootMessage.payload as Record<string, unknown> | undefined)?.filePath === "string" ? (
                  <div className="truncate font-mono text-[10px] text-[var(--gs-accent-text,var(--gs-accent))]">
                    关联 Diff：{String((rootMessage.payload as Record<string, unknown>).filePath)}
                  </div>
                ) : null}
              </div>
            ) : (
              <EmptyState
                size="sm"
                icon="message"
                title="暂无消息"
                description="在群聊中选中一条消息发起话题回复。"
              />
            )}

            {rootMessage ? <div className="border-t border-[var(--gs-border)]" /> : null}

            {replies.length === 0 && rootMessage ? (
              <div className="py-4 text-center text-[11px] text-[var(--gs-text-muted)]">
                暂无线程回复，在下方输入框继续讨论。
              </div>
            ) : (
              <div className="space-y-3">
                {replies.map((reply) => {
                  const author = resolveMemberDisplay(reply.authorMemberId, memberMap, {
                    preferredName: reply.authorDisplayName,
                    kind: reply.authorKind,
                    fallbackLabel: "系统",
                    currentMemberId: studio?.currentMemberId ?? null,
                  });
                  return (
                    <div
                      key={reply.id}
                      data-testid={`thread-reply-item-${reply.id}`}
                      className="flex items-start gap-2.5"
                    >
                      <MemberAvatar
                        kind={author.kind}
                        avatarId={author.avatarId}
                        avatarUrl={author.avatarUrl}
                        displayName={author.displayName}
                        size="sm"
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5 text-[10.5px]">
                          <span className="truncate font-semibold text-[var(--gs-text-strong)]">
                            {author.displayName}
                          </span>
                          <span className="shrink-0 text-[9.5px] text-[var(--gs-text-subtle)] tabular-nums">
                            {formatCommTime(reply.createdAt)}
                          </span>
                        </div>
                        <div className="whitespace-pre-wrap break-words text-[11.5px] leading-5 text-[var(--gs-text-secondary)]">
                          {reply.bodyMd}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Reply composer */}
          <div className="shrink-0 border-t border-[var(--gs-border)] p-3 space-y-1.5">
            {sendError ? (
              <div role="alert" className="text-[11px] text-[var(--gs-danger)]">
                {sendError}
              </div>
            ) : null}
            <div className="flex items-center gap-2 rounded-[8px] border border-[var(--gs-border)] bg-[var(--gs-input,var(--gs-composer))] px-2.5 py-1.5">
              <input
                type="text"
                data-testid="thread-reply-input"
                value={replyDraft}
                disabled={!rootMessage || sending}
                onChange={(e) => setReplyDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void handleSendReply();
                  }
                }}
                placeholder="回复此线程…"
                className="min-w-0 flex-1 bg-transparent text-[11.5px] text-[var(--gs-text)] outline-none placeholder:text-[var(--gs-text-subtle)]"
              />
              <Button
                variant="primary"
                size="sm"
                testId="thread-reply-send-btn"
                disabled={!rootMessage || !replyDraft.trim() || sending}
                loading={sending}
                onClick={() => void handleSendReply()}
              >
                发送
              </Button>
            </div>
          </div>
        </>
      ) : (
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3.5 py-3">
          {linkedItems.length === 0 ? (
            <EmptyState
              size="sm"
              icon="kanban"
              title="暂无关联任务"
              description="当消息关联了工作项时，会在此集中列出。"
            />
          ) : (
            linkedItems.map((wi) => (
              <button
                key={wi.id}
                type="button"
                data-testid={`thread-linked-item-${wi.id}`}
                onClick={() =>
                  openPane({
                    kind: "work_item",
                    payload: { projectId, itemId: wi.id },
                  })
                }
                className="flex w-full items-center justify-between gap-2 rounded-[8px] border border-[var(--gs-border)] bg-[var(--gs-card,var(--gs-surface-elevated))] px-3 py-2 text-left transition-colors hover:border-[var(--gs-border-strong)] hover:bg-[var(--gs-surface-hover)]"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <StatusDot
                    tone={
                      wi.status === "needs_you"
                        ? "warning"
                        : wi.status === "done"
                          ? "success"
                          : wi.status === "blocked"
                            ? "danger"
                            : "accent"
                    }
                    size={6}
                  />
                  <span className="shrink-0 font-mono text-[10px] text-[var(--gs-text-subtle)]">
                    WI-{wi.number}
                  </span>
                  <span className="truncate text-[11.5px] font-medium text-[var(--gs-text-strong)]">
                    {wi.title}
                  </span>
                </div>
                <span className="shrink-0 text-[10px] text-[var(--gs-text-muted)]">
                  {wi.status}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
