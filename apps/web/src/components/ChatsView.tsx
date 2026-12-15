import { useEffect, useMemo } from "react";
import { StudioIcon } from "./icons";
import { RUN_STATUS_LABELS, TASK_STATUS_LABELS, formatTimeShort } from "../lib/format";
import { useStudio } from "../lib/store";
import { TaskChatPanel } from "./TaskChatPanel";

export function ChatsView() {
  const {
    chats,
    locks,
    selectedProjectId,
    selectedChatTaskId,
    setSelectedChatTaskId,
  } = useStudio();

  const filteredChats = useMemo(
    () =>
      selectedProjectId === "all"
        ? chats
        : chats.filter((c) => c.project.id === selectedProjectId),
    [chats, selectedProjectId],
  );

  const activeChat = useMemo(() => {
    if (selectedChatTaskId) {
      const exact = filteredChats.find((c) => c.task.id === selectedChatTaskId);
      if (exact) return exact;
    }
    return filteredChats[0] ?? null;
  }, [filteredChats, selectedChatTaskId]);

  useEffect(() => {
    if (!selectedChatTaskId && filteredChats[0]) {
      setSelectedChatTaskId(filteredChats[0].task.id);
    }
  }, [filteredChats, selectedChatTaskId, setSelectedChatTaskId]);

  const groupedByProject = useMemo(() => {
    const groups: Array<{
      projectId: string;
      projectName: string;
      items: typeof filteredChats;
    }> = [];
    const byId = new Map<string, (typeof groups)[number]>();
    for (const item of filteredChats) {
      let group = byId.get(item.project.id);
      if (!group) {
        group = {
          projectId: item.project.id,
          projectName: item.project.name,
          items: [],
        };
        byId.set(item.project.id, group);
        groups.push(group);
      }
      group.items.push(item);
    }
    return groups;
  }, [filteredChats]);

  const locksByTask = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const lk of locks.locks) {
      const arr = map.get(lk.holderTaskId) ?? [];
      arr.push(lk.resourceName);
      map.set(lk.holderTaskId, arr);
    }
    return map;
  }, [locks.locks]);

  if (filteredChats.length === 0 && !selectedChatTaskId) {
    return (
      <div className="gs-card rounded-2xl border border-dashed p-8 text-center">
        <StudioIcon name="message" size="2xl" tone="muted" className="mx-auto mb-2" />
        <p className="text-sm font-medium text-[var(--gs-text)]">
          暂无活跃或历史 Agent 对话
        </p>
        <p className="mt-1 text-xs gs-text-muted">
          在看板派发任务或打开任务卡片点击「对话」，即可与对应 CLI 实时沟通。
        </p>
      </div>
    );
  }

  return (
    <div className="gs-chats-grid grid gap-4 lg:grid-cols-[minmax(220px,300px)_minmax(0,1fr)]">
      <div className="space-y-3 min-w-0 overflow-hidden">
        <div className="flex items-center justify-between gap-2 min-w-0">
          <h2 className="min-w-0 truncate text-base font-semibold tracking-[-0.015em] text-[var(--gs-text)]">
            Agent 对话频道
          </h2>
          <span className="shrink-0 text-xs gs-text-muted tabular-nums">
            {filteredChats.length} 个会话
          </span>
        </div>

        <div className="space-y-3 max-h-[420px] lg:max-h-[calc(100vh-14rem)] overflow-y-auto overflow-x-hidden gs-scroll-pane pr-1">
          {groupedByProject.map((group) => (
            <div key={group.projectId} className="space-y-1.5 min-w-0">
              <div title={group.projectName} className="gs-section-label px-1 truncate">
                {group.projectName}
              </div>
              {group.items.map((item) => {
                const selected = activeChat?.task.id === item.task.id;
                const taskLocks = locksByTask.get(item.task.id) ?? [];
                return (
                  <button
                    key={item.conversationId ?? item.task.id}
                    type="button"
                    data-testid={`chat-item-${item.task.id}`}
                    title={item.task.title}
                    onClick={() => setSelectedChatTaskId(item.task.id)}
                    className={`gs-card-interactive w-full min-w-0 overflow-hidden rounded-xl border p-2.5 text-left transition space-y-1 ${
                      selected
                        ? "border-[var(--gs-accent)] bg-[var(--gs-surface)]"
                        : "gs-surface-subtle hover:border-[var(--gs-border-strong)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px] min-w-0">
                      <span className="min-w-0 truncate rounded bg-[var(--gs-surface)] border border-[var(--gs-border)] px-1.5 py-0.5 text-[var(--gs-text-secondary)]">
                        {item.assignee
                          ? `${item.assignee.displayName} (${item.assignee.agentId})`
                          : item.latestRun?.agentId ?? "未指派"}
                      </span>
                      <span className="gs-text-muted shrink-0">
                        {item.latestRun
                          ? RUN_STATUS_LABELS[item.latestRun.status]
                          : TASK_STATUS_LABELS[item.task.status]}
                      </span>
                    </div>

                    <div className="text-xs font-semibold text-[var(--gs-text)] truncate">
                      {item.task.title}
                    </div>

                    {taskLocks.length > 0 && (
                      <div className="flex flex-wrap gap-1 min-w-0">
                        {taskLocks.map((lk) => (
                          <span
                            key={lk}
                            className="gs-badge gs-badge-warning px-1.5 py-0.5 text-[10px] truncate max-w-full"
                          >
                            <StudioIcon name="lock" size="xs" className="shrink-0" />
                            <span className="truncate">{lk}</span>
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 text-[11px] gs-text-muted min-w-0">
                      <span className="min-w-0 flex-1 truncate">
                        {item.lastMessage?.bodyMd ?? "尚无消息"}
                      </span>
                      <span className="text-[10px] gs-text-muted shrink-0 tabular-nums">
                        {formatTimeShort(item.lastMessage?.createdAt)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <div className="min-w-0">
        {(activeChat?.task.id ?? selectedChatTaskId) && (
          <TaskChatPanel
            taskId={activeChat?.task.id ?? selectedChatTaskId!}
            taskTitle={activeChat?.task.title}
            taskStatus={activeChat?.task.status}
            activeRunId={activeChat?.latestRun?.id ?? null}
            agentLabel={
              activeChat?.assignee?.agentId ??
              activeChat?.latestRun?.agentId ??
              null
            }
          />
        )}
      </div>
    </div>
  );
}
