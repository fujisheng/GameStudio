import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { OrgMessage, OrgThread, ProjectOrgMember } from "@gamestudio/protocol";
import { api } from "../../lib/api";
import {
  applyMentionToText,
  buildMentionSuggestions,
  extractActiveMentionQuery,
} from "../../lib/api-v3/threads";
import {
  buildMemberDisplayMap,
  resolveMemberDisplay,
} from "../../lib/member-display";
import { useOptionalRightDockActions } from "../../lib/right-dock";
import { useStudio } from "../../lib/store";
import { useOptionalWorkspaceV3 } from "../../lib/v3/workspace-context";
import { MarkdownContent } from "../MarkdownContent";
import { ComposerPopoverAnchor } from "../chat/ComposerPopoverAnchor";
import { UnifiedChatComposer } from "../chat/UnifiedChatComposer";
import { StudioIcon } from "../icons";
import { IconActionButton } from "../ui/IconActionButton";
import { Menu, type MenuItem } from "../ui/Menu";
import { StudioSelect } from "../ui/StudioSelect";
import { OrgMessageCard } from "../v3/comm/OrgMessageCard";

interface OrgThreadsPanelProps {
  projectId: string;
  members: ProjectOrgMember[];
}

const MSG_TYPE_OPTIONS: ReadonlyArray<{
  value: "chat" | "question" | "status" | "handoff";
  label: string;
  shortLabel: string;
}> = [
  { value: "chat", label: "对话", shortLabel: "对话" },
  { value: "question", label: "提问", shortLabel: "提问" },
  { value: "status", label: "进度（不唤醒 Bot）", shortLabel: "进度" },
  { value: "handoff", label: "移交", shortLabel: "移交" },
];

export function OrgThreadsPanel({ projectId, members }: OrgThreadsPanelProps) {
  const rightDockActions = useOptionalRightDockActions();
  const v3 = useOptionalWorkspaceV3();
  const studio = useStudio();
  const { orgMessagesVersionByProject } = studio;
  const memberMap = useMemo(
    () =>
      buildMemberDisplayMap([...members, ...(studio.members ?? [])], {
        currentMemberId: studio.currentMemberId ?? null,
        currentUserId: studio.user?.id ?? null,
        currentUser: studio.user ?? null,
      }),
    [members, studio.members, studio.currentMemberId, studio.user],
  );
  const [threads, setThreads] = useState<OrgThread[]>([]);
  const [selectedThreadId, setSelectedThreadId] = useState<string>("");
  const [messages, setMessages] = useState<OrgMessage[]>([]);
  const [msgType, setMsgType] = useState<"chat" | "question" | "status" | "handoff">("chat");
  const [msgTypeMenuOpen, setMsgTypeMenuOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [newChannelTitle, setNewChannelTitle] = useState("");
  const [newThreadKind, setNewThreadKind] = useState<"channel" | "dm">("channel");
  const [selectedParticipants, setSelectedParticipants] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const msgTypeBtnRef = useRef<HTMLButtonElement | null>(null);

  const version = orgMessagesVersionByProject?.[projectId] ?? 0;

  const loadThreads = useCallback(async () => {
    try {
      const res = await api.listOrgThreads(projectId);
      setThreads(res.threads ?? []);
      if (!selectedThreadId && res.threads?.[0]) {
        setSelectedThreadId(res.threads[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载讨论线程失败");
    }
  }, [projectId, selectedThreadId]);

  const loadMessages = useCallback(async () => {
    if (!selectedThreadId) {
      setMessages([]);
      return;
    }
    try {
      const res = await api.listOrgThreadMessages(projectId, selectedThreadId);
      setMessages(res.messages ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载消息失败");
    }
  }, [projectId, selectedThreadId]);

  useEffect(() => {
    void loadThreads();
  }, [loadThreads, version]);

  useEffect(() => {
    void loadMessages();
  }, [loadMessages, version]);

  const mentionMatch = useMemo(() => extractActiveMentionQuery(draft), [draft]);

  const mentionSuggestions = useMemo(
    () => buildMentionSuggestions(draft, members),
    [draft, members],
  );

  const applyMentionSuggestion = (insert: string) => {
    setDraft((prev) => applyMentionToText(prev, insert));
  };

  const toggleParticipant = (memberId: string) => {
    setSelectedParticipants((prev) =>
      prev.includes(memberId) ? prev.filter((id) => id !== memberId) : [...prev, memberId],
    );
  };

  const handleCreateThread = async () => {
    if (!newChannelTitle.trim() && newThreadKind === "channel") return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.createOrgThread(projectId, {
        kind: newThreadKind,
        title:
          newChannelTitle.trim() ||
          (newThreadKind === "dm" ? "私信讨论" : "频道"),
        isPrivate: newThreadKind === "dm",
        participants: selectedParticipants,
      });
      setNewChannelTitle("");
      setSelectedParticipants([]);
      await loadThreads();
      setSelectedThreadId(res.thread.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建讨论线程失败");
    } finally {
      setBusy(false);
    }
  };

  const handlePost = async () => {
    if (!selectedThreadId || !draft.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.postOrgThreadMessage(projectId, selectedThreadId, {
        msgType,
        subject: "",
        bodyMd: draft.trim(),
      });
      setDraft("");
      await loadMessages();
    } catch (err) {
      setError(err instanceof Error ? err.message : "发送失败");
    } finally {
      setBusy(false);
    }
  };

  const insertMention = (slugOrName: string) => {
    setDraft((prev) => `${prev}${prev && !prev.endsWith(" ") ? " " : ""}@${slugOrName} `);
    textareaRef.current?.focus();
  };

  const handleOpenInComm = () => {
    if (!v3) return;
    const selectedThread = threads.find((t) => t.id === selectedThreadId) ?? null;
    if (selectedThread?.kind === "channel") {
      v3.setCommSelection({ kind: "group", threadId: selectedThread.id });
    } else if (
      selectedThread &&
      (selectedThread.kind === "dm" || selectedThread.kind === "item")
    ) {
      const peerMemberId =
        (selectedThread.participants ?? []).find(
          (id) => id !== studio.currentMemberId,
        ) ?? selectedThread.ownerMemberId;
      if (peerMemberId) {
        v3.setCommSelection({
          kind: "member",
          memberId: peerMemberId,
          threadId: selectedThread.id,
        });
      } else {
        v3.setCommSelection({ kind: "supervisor" });
      }
    }
    v3.setWorkspaceMode("comm");
  };

  const msgTypeItems: MenuItem[] = MSG_TYPE_OPTIONS.map((opt) => ({
    id: opt.value,
    label: opt.label,
    checked: msgType === opt.value,
    onSelect: () => {
      setMsgType(opt.value);
      setMsgTypeMenuOpen(false);
    },
  }));
  const currentMsgTypeMeta =
    MSG_TYPE_OPTIONS.find((opt) => opt.value === msgType) ?? MSG_TYPE_OPTIONS[0]!;

  return (
    <div
      className="gs-ring-hairline space-y-3 rounded-[10px] bg-[var(--surface,var(--gs-surface))] p-4 text-[12px]"
      data-testid="org-threads-panel"
    >
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="font-semibold text-[var(--foreground,var(--gs-text-strong))]">
              组织讨论与 @ 协作
            </div>
            {v3 ? (
              <button
                type="button"
                data-testid="org-threads-open-comm-btn"
                onClick={handleOpenInComm}
                className="rounded-[6px] px-2 py-0.5 text-[11px] font-medium text-[var(--brand,var(--gs-accent-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
              >
                在沟通模式中打开
              </button>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="w-[96px] shrink-0">
              <StudioSelect
                ariaLabel="线程类型"
                size="sm"
                value={newThreadKind}
                onChange={(v) => setNewThreadKind(v as "channel" | "dm")}
                options={[
                  { value: "channel", label: "公开频道" },
                  { value: "dm", label: "私信 DM" },
                ]}
              />
            </div>
            <input
              type="text"
              value={newChannelTitle}
              onChange={(e) => setNewChannelTitle(e.target.value)}
              placeholder={newThreadKind === "dm" ? "私信标题（可选）" : "新频道名称"}
              className="gs-ring-hairline w-36 rounded-[8px] border-0 bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2 py-1 text-[11px]"
            />
            <button
              type="button"
              disabled={busy || (newThreadKind === "channel" && !newChannelTitle.trim())}
              onClick={() => void handleCreateThread()}
              className="gs-btn-ghost rounded-[7px] px-2.5 py-1 text-[11px] font-medium disabled:opacity-45"
            >
              {newThreadKind === "dm" ? "发起私信" : "新建频道"}
            </button>
          </div>
        </div>
        {members.length > 0 && (
          <div className="flex flex-wrap items-center gap-1 text-[11px]">
            <span className="text-[var(--muted-foreground)]">参与者：</span>
            {members.slice(0, 8).map((m) => {
              const active = selectedParticipants.includes(m.memberId);
              return (
                <button
                  key={`part-${m.memberId}`}
                  type="button"
                  onClick={() => toggleParticipant(m.memberId)}
                  className={`rounded-[6px] px-1.5 py-0.5 transition ${
                    active
                      ? "bg-[var(--brand-soft,var(--gs-accent-soft))] text-[var(--brand,var(--gs-accent))]"
                      : "text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                  }`}
                >
                  {m.displayName}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-[8px] bg-[var(--destructive-soft,var(--gs-danger-soft))] px-2.5 py-1.5 text-[11px] text-[var(--destructive,var(--gs-danger))]">
          {error}
        </div>
      )}

      {threads.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {threads.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSelectedThreadId(t.id)}
              className={`rounded-[6px] px-2.5 py-1 text-[11px] transition ${
                selectedThreadId === t.id
                  ? "bg-[var(--surface-selected,var(--gs-surface-hover))] font-medium text-[var(--foreground,var(--gs-text))]"
                  : "text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
              }`}
            >
              {t.kind === "dm" ? "DM · " : ""}
              {t.title || t.kind}
              {(t.unreadCount ?? 0) > 0 && (
                <span className="ml-1 rounded bg-[var(--warning-soft)] px-1 text-[11px] text-[var(--warning)] tabular-nums">
                  {t.unreadCount}
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      <div className="gs-scroll-pane max-h-60 space-y-2 overflow-y-auto rounded-[8px] bg-[var(--page-canvas,var(--gs-surface-subtle))] p-2.5">
        {messages.length === 0 ? (
          <div className="py-4 text-center text-[11px] text-[var(--muted-foreground)]">
            暂无消息，选择频道或新建频道开始 @ 协作
          </div>
        ) : (
          messages.map((m) => {
            const payload = (m.payload ?? {}) as Record<string, unknown>;
            const botTurnId =
              typeof payload.botTurnId === "string" && payload.botTurnId.trim()
                ? payload.botTurnId
                : null;
            return (
              <div
                key={m.id}
                className="group space-y-1 rounded-[8px] bg-[var(--surface,var(--gs-surface))] px-2.5 py-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--muted-foreground)]">
                  <div className="flex items-center gap-1.5">
                    <span className="font-medium text-[var(--foreground,var(--gs-text))]">
                      {resolveMemberDisplay(m.authorMemberId, memberMap, {
                        preferredName: m.authorDisplayName,
                        kind: m.authorKind,
                        fallbackLabel: "系统",
                        currentMemberId: studio.currentMemberId ?? null,
                      }).displayName}
                    </span>
                    {m.hopCount > 0 && (
                      <span className="rounded bg-[var(--muted-fill)] px-1 py-0 font-mono text-[11px] text-[var(--muted-foreground)]">
                        hop {m.hopCount}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {botTurnId && (
                      <IconActionButton
                        icon="history"
                        size="sm"
                        label="回放回合"
                        tooltip="回放回合"
                        testId={`msg-replay-turn-${m.id}`}
                        onClick={() =>
                          rightDockActions?.openRightDockPane({
                            kind: "bot_turn_replay",
                            payload: { projectId, turnId: botTurnId },
                          })
                        }
                      />
                    )}
                    <span className="tabular-nums">
                      {m.msgType} · {new Date(m.createdAt).toLocaleTimeString()}
                    </span>
                  </div>
                </div>
                <div className="text-[12px] leading-[18px] text-[var(--foreground,var(--gs-text))]">
                  <MarkdownContent
                    content={m.bodyMd}
                    context={{ surface: "chat", projectId }}
                  />
                </div>
                <OrgMessageCard
                  projectId={projectId}
                  message={m}
                  onActionDone={() => void loadMessages()}
                />
              </div>
            );
          })
        )}
      </div>

      <UnifiedChatComposer
        variant="compact"
        testIdPrefix="org-thread"
        textareaTestId="org-thread-msg-input"
        sendButtonTestId="org-thread-send-btn"
        textareaRef={textareaRef}
        value={draft}
        onChange={setDraft}
        placeholder="发送消息，输入 @ 自动补全成员 / @role: / @all…"
        action={{
          sending: busy,
          disabled: busy || !selectedThreadId,
          canSubmit: Boolean(selectedThreadId && draft.trim()),
          sendShortcut: studio.sendShortcut ?? "enter",
        }}
        onSend={() => void handlePost()}
        onKeyDown={(e) => {
          if (e.key === "Tab" && mentionSuggestions[0]) {
            e.preventDefault();
            applyMentionSuggestion(mentionSuggestions[0].insert);
            return;
          }
          if (
            e.key === "Enter" &&
            !e.shiftKey &&
            !e.nativeEvent.isComposing &&
            mentionSuggestions.length > 0 &&
            mentionMatch !== null &&
            !draft.endsWith(" ")
          ) {
            e.preventDefault();
            applyMentionSuggestion(mentionSuggestions[0]!.insert);
          }
        }}
        slots={{
          aboveShell: (
            <div className="mb-1.5 flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => insertMention("all")}
                className="rounded-[6px] px-1.5 py-0.5 text-[11px] text-[var(--muted-foreground)] transition hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
              >
                @all (仅人类)
              </button>
              {members.slice(0, 6).map((m) => (
                <button
                  key={m.memberId}
                  type="button"
                  onClick={() => insertMention(m.slug || m.displayName)}
                  className="rounded-[6px] px-1.5 py-0.5 text-[11px] text-[var(--muted-foreground)] transition hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                >
                  @{m.displayName}
                </button>
              ))}
            </div>
          ),
          mention: {
            label: "提及成员",
            active: mentionSuggestions.length > 0 && mentionMatch !== null,
            onTrigger: () => {
              setDraft((prev) => `${prev}${prev && !prev.endsWith(" ") ? " " : ""}@`);
              textareaRef.current?.focus();
            },
            popoverNode: (
              <ComposerPopoverAnchor
                open={mentionSuggestions.length > 0}
                anchorRef={textareaRef}
                onClose={() => undefined}
                align="stretch"
                role="listbox"
                ariaLabel="@ 提及建议"
                testId="org-mention-autocomplete"
                maxHeight={184}
              >
                {mentionSuggestions.map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    data-testid={`mention-opt-${s.key}`}
                    onClick={() => {
                      applyMentionSuggestion(s.insert);
                      textareaRef.current?.focus();
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[12px] hover:bg-[var(--surface-hover)]"
                  >
                    <span className="font-mono font-medium text-[var(--foreground)]">
                      {s.label}
                    </span>
                    <span className="truncate text-[11px] text-[var(--muted-foreground)]">
                      {s.meta}
                    </span>
                  </button>
                ))}
              </ComposerPopoverAnchor>
            ),
          },
          modeControl: (
            <>
              {msgType === "chat" ? (
                <IconActionButton
                  ref={msgTypeBtnRef}
                  icon="message"
                  size="md"
                  label="消息类型：对话"
                  tooltip="消息类型"
                  tooltipPlacement="top"
                  active={msgTypeMenuOpen}
                  onClick={() => setMsgTypeMenuOpen((v) => !v)}
                />
              ) : (
                <button
                  ref={msgTypeBtnRef}
                  type="button"
                  aria-label={`消息类型：${currentMsgTypeMeta.label}`}
                  onClick={() => setMsgTypeMenuOpen((v) => !v)}
                  className="inline-flex h-7 items-center gap-1 rounded-[6px] bg-[var(--surface-selected)] px-2 text-[12px] font-medium text-[var(--foreground)]"
                >
                  <span>{currentMsgTypeMeta.shortLabel}</span>
                  <StudioIcon name="chevron-down" size="xs" />
                </button>
              )}
              <Menu
                open={msgTypeMenuOpen}
                items={msgTypeItems}
                anchorRef={msgTypeBtnRef}
                ariaLabel="选择消息类型"
                onClose={() => setMsgTypeMenuOpen(false)}
              />
            </>
          ),
        }}
      />
    </div>
  );
}
