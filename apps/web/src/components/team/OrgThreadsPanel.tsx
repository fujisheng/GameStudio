import { useCallback, useEffect, useState } from "react";
import type { OrgMessage, OrgThread, ProjectOrgMember } from "@gamestudio/protocol";
import { api } from "../../lib/api";
import { useStudio } from "../../lib/store";
import { StudioSelect } from "../ui/StudioSelect";

interface OrgThreadsPanelProps {
  projectId: string;
  members: ProjectOrgMember[];
}

export function OrgThreadsPanel({ projectId, members }: OrgThreadsPanelProps) {
  const { orgMessagesVersionByProject } = useStudio();
  const [threads, setThreads] = useState<OrgThread[]>([]);
  const [selectedThreadId, setSelectedThreadId] = useState<string>("");
  const [messages, setMessages] = useState<OrgMessage[]>([]);
  const [msgType, setMsgType] = useState<"chat" | "question" | "status" | "handoff">("chat");
  const [draft, setDraft] = useState("");
  const [newChannelTitle, setNewChannelTitle] = useState("");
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

  const handleCreateChannel = async () => {
    if (!newChannelTitle.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.createOrgThread(projectId, {
        kind: "channel",
        title: newChannelTitle.trim(),
        participants: [],
      });
      setNewChannelTitle("");
      await loadThreads();
      setSelectedThreadId(res.thread.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建频道失败");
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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold text-[var(--gs-text)]">组织讨论与 @ 协作</div>
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={newChannelTitle}
            onChange={(e) => setNewChannelTitle(e.target.value)}
            placeholder="新频道名称"
            className="w-36 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2 py-1 text-[11px]"
          />
          <button
            type="button"
            disabled={busy || !newChannelTitle.trim()}
            onClick={() => void handleCreateChannel()}
            className="rounded-lg border border-[var(--gs-border-strong)] px-2.5 py-1 text-[11px]"
          >
            新建频道
          </button>
        </div>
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

      <div className="max-h-56 overflow-y-auto gs-scroll-pane space-y-1.5 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2.5">
        {messages.length === 0 ? (
          <div className="py-4 text-center text-[11px] text-[var(--gs-text-muted)]">
            暂无消息，选择频道或新建频道开始 @ 协作
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className="rounded-lg bg-[var(--gs-surface)] px-2.5 py-1.5 space-y-0.5">
              <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--gs-text-muted)]">
                <span className="font-medium text-[var(--gs-text)]">
                  {m.authorDisplayName || m.authorMemberId || "系统"}
                </span>
                <span>
                  {m.msgType} · {new Date(m.createdAt).toLocaleTimeString()}
                </span>
              </div>
              <div className="whitespace-pre-wrap break-words text-[11px] text-[var(--gs-text)]">
                {m.bodyMd}
              </div>
            </div>
          ))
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

      <div className="flex flex-wrap items-center gap-1.5">
        <div className="w-[100px] shrink-0">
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
          placeholder="发送消息，支持 @成员 / @all…"
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void handlePost();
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
  );
}
