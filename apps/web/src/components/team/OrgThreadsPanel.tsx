import { useCallback, useEffect, useMemo, useState } from "react";
import type { OrgMessage, OrgThread, ProjectOrgMember } from "@gamestudio/protocol";
import { api } from "../../lib/api";
import {
  buildMemberDisplayMap,
  resolveMemberDisplay,
} from "../../lib/member-display";
import { useOptionalRightDockActions } from "../../lib/right-dock";
import { useStudio } from "../../lib/store";
import { StudioSelect } from "../ui/StudioSelect";

interface OrgThreadsPanelProps {
  projectId: string;
  members: ProjectOrgMember[];
}

interface MentionSuggestion {
  key: string;
  insert: string;
  label: string;
  meta: string;
}

export function OrgThreadsPanel({ projectId, members }: OrgThreadsPanelProps) {
  const rightDockActions = useOptionalRightDockActions();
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
  const [draft, setDraft] = useState("");
  const [newChannelTitle, setNewChannelTitle] = useState("");
  const [newThreadKind, setNewThreadKind] = useState<"channel" | "dm">("channel");
  const [selectedParticipants, setSelectedParticipants] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  const mentionMatch = useMemo(() => {
    const m = /(?:^|\s)@([^\s@]*)$/.exec(draft);
    return m ? m[1] ?? "" : null;
  }, [draft]);

  const mentionSuggestions = useMemo<MentionSuggestion[]>(() => {
    if (mentionMatch === null) return [];
    const needle = mentionMatch.toLowerCase();
    const out: MentionSuggestion[] = [];
    if ("all".includes(needle) || "所有人".includes(needle)) {
      out.push({ key: "all", insert: "all", label: "@all", meta: "仅人类（不唤醒 Bot）" });
    }
    const roleSet = new Set<string>();
    for (const mem of members) {
      const slug = mem.slug || mem.displayName;
      if (
        !needle ||
        slug.toLowerCase().includes(needle) ||
        mem.displayName.toLowerCase().includes(needle)
      ) {
        out.push({
          key: `mem:${mem.memberId}`,
          insert: slug,
          label: `@${slug}`,
          meta: `${mem.displayName} (${mem.kind === "human" ? "人类" : "Bot"})`,
        });
      }
      if (mem.orgRole && !roleSet.has(mem.orgRole)) {
        roleSet.add(mem.orgRole);
        const roleKey = `role:${mem.orgRole}`;
        if (!needle || roleKey.toLowerCase().includes(needle)) {
          out.push({
            key: roleKey,
            insert: roleKey,
            label: `@${roleKey}`,
            meta: "按角色提及",
          });
        }
      }
    }
    return out.slice(0, 8);
  }, [mentionMatch, members]);

  const applyMentionSuggestion = (insert: string) => {
    setDraft((prev) => prev.replace(/@([^\s@]*)$/, `@${insert} `));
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
    if (!selectedThreadId || !draft.trim()) return;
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
  };

  return (
    <div
      className="rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-4 space-y-3 text-xs"
      data-testid="org-threads-panel"
    >
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-semibold text-[var(--gs-text)]">组织讨论与 @ 协作</div>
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
              className="w-36 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2 py-1 text-[11px]"
            />
            <button
              type="button"
              disabled={busy || (newThreadKind === "channel" && !newChannelTitle.trim())}
              onClick={() => void handleCreateThread()}
              className="rounded-lg border border-[var(--gs-border-strong)] px-2.5 py-1 text-[11px]"
            >
              {newThreadKind === "dm" ? "发起私信" : "新建频道"}
            </button>
          </div>
        </div>
        {members.length > 0 && (
          <div className="flex flex-wrap items-center gap-1 text-[10px]">
            <span className="text-[var(--gs-text-muted)]">参与者：</span>
            {members.slice(0, 8).map((m) => {
              const active = selectedParticipants.includes(m.memberId);
              return (
                <button
                  key={`part-${m.memberId}`}
                  type="button"
                  onClick={() => toggleParticipant(m.memberId)}
                  className={`rounded border px-1.5 py-0.5 transition ${
                    active
                      ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] text-[var(--gs-accent)]"
                      : "border-[var(--gs-border)] text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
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
        <div className="rounded-lg bg-[var(--gs-danger-soft)] px-2.5 py-1.5 text-[11px] text-[var(--gs-danger)]">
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
              className={`rounded-md border px-2.5 py-1 text-[11px] transition ${
                selectedThreadId === t.id
                  ? "border-[var(--gs-border-strong)] bg-[var(--gs-surface-hover)] font-medium text-[var(--gs-text)]"
                  : "border-[var(--gs-border)] text-[var(--gs-text-muted)]"
              }`}
            >
              {t.kind === "dm" ? "DM · " : ""}
              {t.title || t.kind}
              {(t.unreadCount ?? 0) > 0 && (
                <span className="ml-1 rounded bg-[var(--gs-warning-soft)] px-1 text-[10px] text-[var(--gs-warning)]">
                  {t.unreadCount}
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      <div className="max-h-60 overflow-y-auto gs-scroll-pane space-y-1.5 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5">
        {messages.length === 0 ? (
          <div className="py-4 text-center text-[11px] text-[var(--gs-text-muted)]">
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
              <div key={m.id} className="rounded-lg bg-[var(--gs-surface)] px-2.5 py-1.5 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[var(--gs-text-muted)]">
                  <div className="flex items-center gap-1.5">
                    <span className="font-medium text-[var(--gs-text)]">
                      {resolveMemberDisplay(m.authorMemberId, memberMap, {
                        preferredName: m.authorDisplayName,
                        kind: m.authorKind,
                        fallbackLabel: "系统",
                        currentMemberId: studio.currentMemberId ?? null,
                      }).displayName}
                    </span>
                    {m.hopCount > 0 && (
                      <span className="rounded bg-[var(--gs-surface-subtle)] px-1 py-0.5 font-mono text-[10px] text-[var(--gs-text-muted)]">
                        hop {m.hopCount}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {botTurnId && (
                      <button
                        type="button"
                        data-testid={`msg-replay-turn-${m.id}`}
                        onClick={() =>
                          rightDockActions?.openRightDockPane({
                            kind: "bot_turn_replay",
                            payload: { projectId, turnId: botTurnId },
                          })
                        }
                        className="rounded border border-[var(--gs-border-strong)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--gs-text-secondary)] hover:text-[var(--gs-text)]"
                      >
                        回放回合
                      </button>
                    )}
                    <span>
                      {m.msgType} · {new Date(m.createdAt).toLocaleTimeString()}
                    </span>
                  </div>
                </div>
                <div className="whitespace-pre-wrap break-words text-[11px] text-[var(--gs-text)]">
                  {m.bodyMd}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Quick mention chips */}
      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          onClick={() => insertMention("all")}
          className="rounded border border-[var(--gs-border)] px-1.5 py-0.5 text-[10px] text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
        >
          @all (仅人类)
        </button>
        {members.slice(0, 6).map((m) => (
          <button
            key={m.memberId}
            type="button"
            onClick={() => insertMention(m.slug || m.displayName)}
            className="rounded border border-[var(--gs-border)] px-1.5 py-0.5 text-[10px] text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
          >
            @{m.displayName}
          </button>
        ))}
      </div>

      <div className="relative">
        {mentionSuggestions.length > 0 && (
          <div
            data-testid="org-mention-autocomplete"
            className="absolute bottom-full left-0 right-0 z-20 mb-1 max-h-48 overflow-y-auto rounded-xl border border-[var(--gs-border-strong)] bg-[var(--gs-surface)] p-1"
          >
            {mentionSuggestions.map((s) => (
              <button
                key={s.key}
                type="button"
                data-testid={`mention-opt-${s.key}`}
                onClick={() => applyMentionSuggestion(s.insert)}
                className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] hover:bg-[var(--gs-surface-hover)]"
              >
                <span className="font-mono font-medium text-[var(--gs-text)]">{s.label}</span>
                <span className="truncate text-[10px] text-[var(--gs-text-muted)]">{s.meta}</span>
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="w-[110px] shrink-0">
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
          <input
            type="text"
            data-testid="org-thread-msg-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="发送消息，输入 @ 自动补全成员 / @role: / @all…"
            onKeyDown={(e) => {
              if (e.key === "Tab" && mentionSuggestions[0]) {
                e.preventDefault();
                applyMentionSuggestion(mentionSuggestions[0].insert);
                return;
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (mentionSuggestions.length > 0 && mentionMatch !== null && !draft.endsWith(" ")) {
                  applyMentionSuggestion(mentionSuggestions[0]!.insert);
                } else {
                  void handlePost();
                }
              }
            }}
            className="min-w-[140px] flex-1 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2.5 py-1.5 text-[11px]"
          />
          <button
            type="button"
            data-testid="org-thread-send-btn"
            disabled={busy || !selectedThreadId || !draft.trim()}
            onClick={() => void handlePost()}
            className="rounded-lg bg-[var(--gs-accent)] px-3 py-1.5 text-[11px] font-medium text-[var(--gs-accent-fg)] disabled:opacity-50"
          >
            发送
          </button>
        </div>
      </div>
    </div>
  );
}
