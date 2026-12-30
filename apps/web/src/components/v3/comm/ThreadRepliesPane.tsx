import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  OrgMessage,
  OrgThread,
  ProjectOrgMember,
  StructuredMention,
  WorkItem,
} from "@gamestudio/protocol";
import { api } from "../../../lib/api";
import {
  formatCommTime,
  notifyCommThreadsChanged,
  subscribeCommThreadsChanged,
} from "../../../lib/api-v3/threads";
import {
  createOrgMentionAdapter,
  extractMentionsFromOrgMessage,
  reconcileStructuredMentions,
} from "../../../lib/mentions/parser";
import { useMentionAutocomplete } from "../../../lib/mentions/use-mention-autocomplete";
import {
  buildMemberDisplayMap,
  resolveMemberDisplay,
} from "../../../lib/member-display";
import { isSelfOrgMessage } from "../../../lib/org-message-authorship";
import type {
  OrgThreadPanePayload,
  RightDockPaneRenderContext,
} from "../../../lib/right-dock";
import { useOptionalStudio } from "../../../lib/store";
import { useChatAutoScroll } from "../../../lib/use-chat-auto-scroll";
import { MarkdownContent } from "../../MarkdownContent";
import {
  ChatSenderHeaderLine,
  ChatStreamAvatar,
  resolveCurrentUserChatIdentity,
  resolveOtherHumanOrBotIdentity,
} from "../../chat/ChatSenderIdentity";
import { UnifiedChatComposer } from "../../chat/UnifiedChatComposer";
import { UnifiedMessageStream } from "../../chat/UnifiedMessageStream";
import { EmptyState } from "../../ui/EmptyState";
import { ErrorState } from "../../ui/ErrorState";
import { SkeletonGroup, SkeletonText } from "../../ui/Skeleton";
import { StatusDot } from "../../ui/StatusDot";

const WORK_ITEM_STATUS_ZH: Record<string, string> = {
  backlog: "待整理",
  planned: "已规划",
  ready: "就绪",
  queued: "排队中",
  in_progress: "进行中",
  needs_you: "待拍板",
  in_review: "待验收",
  blocked: "阻塞中",
  changes_requested: "待修改",
  done: "已完成",
  cancelled: "已取消",
};

/**
 * UI v3 右栏话题线程与群关联任务面板（right-dock kind="org_thread"）。
 * 统一 --page-canvas 底色、UnifiedChatComposer(compact)、可点击 Diff 与成员资料超链。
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
  const [loadedSessionKey, setLoadedSessionKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const reqSeqRef = useRef(0);
  const lastLoadKeyRef = useRef<string | null>(null);
  const loadKey = `${projectId}:${threadId}:${rootMessageId ?? "auto"}`;
  const sessionKey = `${loadKey}:${activeTab}`;

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const loadData = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    const reqLoadKey = loadKey;
    setError(null);
    try {
      const [msgRes, memRes, wiRes] = await Promise.all([
        api.listOrgThreadMessages(projectId, threadId),
        api.listProjectOrgMembers(projectId).catch(() => ({ members: [] as ProjectOrgMember[] })),
        api.listWorkItems(projectId).catch(() => ({ items: [] as WorkItem[] })),
      ]);
      if (reqSeqRef.current !== seq) return;
      setThread(msgRes.thread ?? null);
      setMessages(msgRes.messages ?? []);
      setMembers(memRes.members ?? []);
      setWorkItems(wiRes.items ?? []);
      setLoadedSessionKey(reqLoadKey);
      if (msgRes.thread?.title) {
        updateTab({ title: `线程 · ${msgRes.thread.title}` });
      }
    } catch (err) {
      if (reqSeqRef.current !== seq) return;
      setError(err instanceof Error ? err.message : "加载话题线程失败");
      setLoadedSessionKey(reqLoadKey);
    } finally {
      if (reqSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [loadKey, projectId, threadId, updateTab]);

  useEffect(() => {
    if (lastLoadKeyRef.current !== loadKey) {
      lastLoadKeyRef.current = loadKey;
      setLoading(true);
      setLoadedSessionKey(null);
    }
    void loadData();
  }, [loadData, loadKey, messagesVersion]);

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

  const memberById = useMemo(
    () => new Map(members.map((m) => [m.memberId, m])),
    [members],
  );

  const currentUserIdentity = useMemo(
    () =>
      resolveCurrentUserChatIdentity({
        user: studio?.user ?? null,
        currentMemberId: studio?.currentMemberId ?? null,
        projectMembers: members,
        studioMembers: studio?.members ?? [],
      }),
    [members, studio?.currentMemberId, studio?.members, studio?.user],
  );

  const resolveOrgMsgIdentity = (msg: OrgMessage) => {
    const isSelf = isSelfOrgMessage(msg, {
      currentMemberId: studio?.currentMemberId ?? null,
      currentUserId: studio?.user?.id ?? null,
    });
    if (isSelf) return currentUserIdentity;
    const resolved = resolveMemberDisplay(msg.authorMemberId, memberMap, {
      preferredName: msg.authorDisplayName,
      kind: msg.authorKind,
      fallbackLabel: "系统",
      currentMemberId: studio?.currentMemberId ?? null,
    });
    const raw = msg.authorMemberId ? memberById.get(msg.authorMemberId) : null;
    return resolveOtherHumanOrBotIdentity({
      kind: resolved.kind,
      displayName: raw?.displayName || resolved.displayName,
      roleTitle: raw?.title,
      defaultRoleTitle: resolved.isBot ? "AI 伙伴" : null,
      avatar: raw?.avatar ?? null,
      avatarId: resolved.avatarId,
      avatarUrl: resolved.avatarUrl,
    });
  };

  const mentionAdapter = useMemo(
    () =>
      createOrgMentionAdapter({
        members,
        workItems,
        includeAll: true,
        includeRoles: true,
      }),
    [members, workItems],
  );
  const mentionAutocomplete = useMentionAutocomplete({
    value: replyDraft,
    onChange: setReplyDraft,
    textareaRef,
    adapter: mentionAdapter,
  });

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

  const openMemberProfile = (memberId: string | null | undefined, displayName?: string | null) => {
    if (!memberId) return;
    openPane({
      kind: "member_profile",
      title: displayName ? `${displayName} · 档案与设置` : "成员资料",
      payload: {
        projectId,
        memberId,
        initialTab: "profile",
      },
    });
  };

  const handleMentionClick = useCallback(
    (mention: StructuredMention) => {
      if (mention.kind === "member") {
        openPane({
          kind: "member_profile",
          title: mention.displayLabel ? `${mention.displayLabel} · 档案与设置` : "成员资料",
          payload: {
            projectId,
            memberId: mention.id,
            initialTab: "profile",
          },
        });
      } else if (mention.kind === "task") {
        openPane({
          kind: "work_item",
          payload: { projectId, itemId: mention.id },
        });
      } else if (mention.kind === "doc") {
        openPane({
          kind: "knowledge_doc",
          payload: {
            projectId,
            path: mention.id,
            title: mention.displayLabel || mention.id.split("/").pop() || mention.id,
          },
        });
      }
    },
    [openPane, projectId],
  );

  const lastReply = replies[replies.length - 1];
  const {
    handleScroll,
    showScrollToBottom,
    hasNewMessages,
    scrollToBottom,
    notifyUserSentMessage,
  } = useChatAutoScroll({
    scrollRef,
    innerRef,
    sessionKey,
    dataReady: activeTab === "replies" && !loading && loadedSessionKey === loadKey,
    contentVersion: `${rootMessage?.id ?? ""}:${replies.length}:${lastReply?.id ?? ""}:${lastReply?.bodyMd.length ?? 0}`,
    tailKey: `${replies.length}:${lastReply?.id ?? ""}`,
  });

  const handleSendReply = async () => {
    const text = replyDraft.trim();
    if (!text || !rootMessage || sending) return;
    const reconciledMentions = reconcileStructuredMentions(
      text,
      mentionAutocomplete.mentions,
    );
    setSending(true);
    setSendError(null);
    try {
      await api.postOrgThreadMessage(projectId, threadId, {
        msgType: "chat",
        subject: "",
        bodyMd: text,
        replyToMessageId: rootMessage.id,
        ...(reconciledMentions.length > 0
          ? { payload: { mentions: reconciledMentions } }
          : {}),
      });
      setReplyDraft("");
      mentionAutocomplete.resetMentions();
      notifyUserSentMessage();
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

  const rootPayload = (rootMessage?.payload ?? {}) as Record<string, unknown>;
  const rootFilePath =
    typeof rootPayload.filePath === "string" && rootPayload.filePath.trim()
      ? rootPayload.filePath.trim()
      : null;
  const rootDiffTaskId = String(
    rootPayload.taskId ?? rootPayload.jobId ?? rootMessage?.workItemId ?? "",
  ).trim();

  const rootIdentity = rootMessage ? resolveOrgMsgIdentity(rootMessage) : null;

  return (
    <div
      data-testid="thread-replies-pane"
      className="flex h-full min-h-0 flex-1 flex-col bg-[var(--page-canvas,var(--gs-surface))] text-[12px]"
    >
      {/* Tabs */}
      <div
        role="tablist"
        aria-label="话题线程视图"
        className="gs-hairline-b flex shrink-0 items-center gap-3 px-3.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "replies"}
          data-testid="thread-pane-tab-replies"
          onClick={() => setActiveTab("replies")}
          className={`relative h-9 px-0.5 text-[13px] transition-colors ${
            activeTab === "replies"
              ? "font-semibold text-[var(--foreground,var(--gs-text-strong))]"
              : "font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text))]"
          }`}
        >
          <span>话题线程 ({replies.length})</span>
          {activeTab === "replies" ? (
            <span
              aria-hidden="true"
              className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--foreground,var(--gs-text-strong))]"
            />
          ) : null}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "tasks"}
          data-testid="thread-pane-tab-tasks"
          onClick={() => setActiveTab("tasks")}
          className={`relative h-9 px-0.5 text-[13px] transition-colors ${
            activeTab === "tasks"
              ? "font-semibold text-[var(--foreground,var(--gs-text-strong))]"
              : "font-medium text-[var(--muted-foreground,var(--gs-text-muted))] hover:text-[var(--foreground,var(--gs-text))]"
          }`}
        >
          <span>群关联任务 ({linkedItems.length})</span>
          {activeTab === "tasks" ? (
            <span
              aria-hidden="true"
              className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--foreground,var(--gs-text-strong))]"
            />
          ) : null}
        </button>
      </div>

      {activeTab === "replies" ? (
        <>
          <UnifiedMessageStream
            variant="compact"
            testId="thread-replies-scroll-container"
            scrollRef={scrollRef}
            innerRef={innerRef}
            onScroll={handleScroll}
            showScrollToBottom={showScrollToBottom}
            hasNewMessages={hasNewMessages}
            onScrollToBottom={() => scrollToBottom("smooth")}
            scrollToBottomTestId="thread-replies-scroll-to-bottom"
            columnClassName="space-y-3"
            featherDeps={[replies.length, loading]}
          >
            {rootMessage && rootIdentity ? (
              <div className="flex items-start gap-2.5 rounded-[10px] bg-[var(--muted-fill,var(--gs-surface-subtle))] p-3">
                <button
                  type="button"
                  disabled={!rootMessage.authorMemberId}
                  aria-label={`查看 ${rootIdentity.displayName} 资料`}
                  onClick={() =>
                    openMemberProfile(rootMessage.authorMemberId, rootIdentity.displayName)
                  }
                  className="mt-0.5 shrink-0 rounded-full disabled:cursor-default"
                >
                  <ChatStreamAvatar identity={rootIdentity} />
                </button>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <ChatSenderHeaderLine
                    displayName={rootIdentity.displayName}
                    roleTitle={rootIdentity.roleTitle}
                    timestamp={formatCommTime(rootMessage.createdAt)}
                    onClickName={
                      rootMessage.authorMemberId
                        ? () =>
                            openMemberProfile(
                              rootMessage.authorMemberId,
                              rootIdentity.displayName,
                            )
                        : undefined
                    }
                  />
                  <div className="text-[13px] leading-[18px] text-[var(--foreground,var(--gs-text))]">
                    <MarkdownContent
                      content={rootMessage.bodyMd}
                      context={{ surface: "chat", projectId }}
                      mentions={extractMentionsFromOrgMessage(rootMessage)}
                      mentionMembers={members}
                      onMentionClick={handleMentionClick}
                      highlightMentions
                    />
                  </div>
                  {rootFilePath ? (
                    <button
                      type="button"
                      data-testid="thread-root-diff-link"
                      onClick={() => {
                        if (!rootDiffTaskId && /\.md$/i.test(rootFilePath)) {
                          openPane({
                            kind: "knowledge_doc",
                            payload: {
                              projectId,
                              path: rootFilePath,
                              title: rootFilePath.split("/").pop() || rootFilePath,
                            },
                          });
                          return;
                        }
                        openPane({
                          kind: "file_diff",
                          payload: {
                            projectId,
                            taskId: rootDiffTaskId,
                            filePath: rootFilePath,
                          },
                        });
                      }}
                      className="inline-flex max-w-full min-w-0 items-center gap-1 overflow-hidden rounded-[6px] px-1.5 py-0.5 font-mono text-[11px] text-[var(--brand,var(--gs-accent-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:underline"
                    >
                      <span className="truncate">关联 Diff：{rootFilePath}</span>
                    </button>
                  ) : null}
                </div>
              </div>
            ) : (
              <EmptyState
                size="sm"
                icon="message"
                title="暂无消息"
                description="在群聊中选中一条消息发起话题回复。"
              />
            )}

            {rootMessage ? <div className="gs-hairline-t" /> : null}

            {replies.length === 0 && rootMessage ? (
              <div className="py-4 text-center text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                暂无线程回复，在下方输入框继续讨论。
              </div>
            ) : (
              <div className="space-y-3">
                {replies.map((reply) => {
                  const replyIdentity = resolveOrgMsgIdentity(reply);
                  return (
                    <div
                      key={reply.id}
                      data-testid={`thread-reply-item-${reply.id}`}
                      className="flex items-start gap-2.5"
                    >
                      <button
                        type="button"
                        disabled={!reply.authorMemberId}
                        aria-label={`查看 ${replyIdentity.displayName} 资料`}
                        onClick={() =>
                          openMemberProfile(reply.authorMemberId, replyIdentity.displayName)
                        }
                        className="mt-0.5 shrink-0 rounded-full disabled:cursor-default"
                      >
                        <ChatStreamAvatar identity={replyIdentity} />
                      </button>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <ChatSenderHeaderLine
                          displayName={replyIdentity.displayName}
                          roleTitle={replyIdentity.roleTitle}
                          timestamp={formatCommTime(reply.createdAt)}
                          onClickName={
                            reply.authorMemberId
                              ? () =>
                                  openMemberProfile(
                                    reply.authorMemberId,
                                    replyIdentity.displayName,
                                  )
                              : undefined
                          }
                        />
                        <div className="text-[13px] leading-[18px] text-[var(--foreground,var(--gs-text-secondary))]">
                          <MarkdownContent
                            content={reply.bodyMd}
                            context={{ surface: "chat", projectId }}
                            mentions={extractMentionsFromOrgMessage(reply)}
                            mentionMembers={members}
                            onMentionClick={handleMentionClick}
                            highlightMentions
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </UnifiedMessageStream>

          <UnifiedChatComposer
            variant="compact"
            testIdPrefix="thread-reply"
            textareaTestId="thread-reply-input"
            sendButtonTestId="thread-reply-send-btn"
            textareaRef={textareaRef}
            value={replyDraft}
            onChange={setReplyDraft}
            placeholder="回复此线程…"
            action={{
              sending,
              disabled: !rootMessage || sending,
              canSubmit: Boolean(rootMessage && replyDraft.trim()),
              sendShortcut: studio?.sendShortcut ?? "enter",
            }}
            onSend={() => void handleSendReply()}
            slots={{
              aboveShell: sendError ? (
                <div role="alert" className="mb-1.5 text-[11px] text-[var(--destructive,var(--gs-danger))]">
                  {sendError}
                </div>
              ) : null,
              mention: {
                label: "提及成员",
                shortcutHint: "@",
                onTrigger: mentionAutocomplete.insertTriggerAtCursor,
                controller: mentionAutocomplete,
                popoverTestId: "thread-mention-autocomplete",
              },
            }}
          />
        </>
      ) : (
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-3.5 py-3">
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
                className="flex w-full items-center justify-between gap-2 rounded-[8px] px-2.5 py-2 text-left transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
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
                  <span className="shrink-0 font-mono text-[11px] text-[var(--muted-foreground,var(--gs-text-subtle))]">
                    WI-{wi.number}
                  </span>
                  <span className="truncate text-[12px] font-medium text-[var(--foreground,var(--gs-text-strong))]">
                    {wi.title}
                  </span>
                </div>
                <span className="shrink-0 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                  {WORK_ITEM_STATUS_ZH[wi.status] ?? wi.status}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
