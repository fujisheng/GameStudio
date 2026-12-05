import { useEffect, useMemo } from "react";
import { Lock, MessageSquare } from "lucide-react";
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
      <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-8 text-center">
        <MessageSquare className="mx-auto h-8 w-8 text-slate-600 mb-2" />
        <p className="text-sm font-medium text-slate-200">
          暂无活跃或历史 Agent 对话
        </p>
        <p className="mt-1 text-xs text-slate-500">
          在看板派发任务或打开任务卡片点击「对话」，即可与对应 CLI 实时沟通。
        </p>
      </div>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[300px_1fr]">
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-100">
            Agent 对话频道
          </h2>
          <span className="text-xs text-slate-400">
            {filteredChats.length} 个会话
          </span>
        </div>

        <div className="space-y-3 max-h-[420px] lg:max-h-[calc(100vh-14rem)] overflow-y-auto pr-1">
          {groupedByProject.map((group) => (
            <div key={group.projectId} className="space-y-1.5">
              <div className="px-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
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
                    onClick={() => setSelectedChatTaskId(item.task.id)}
                    className={`w-full rounded-xl border p-2.5 text-left transition space-y-1 ${
                      selected
                        ? "border-cyan-500 bg-slate-900"
                        : "border-slate-800 bg-slate-900/50 hover:border-slate-700"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px]">
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">
                        {item.assignee
                          ? `${item.assignee.displayName} (${item.assignee.agentId})`
                          : item.latestRun?.agentId ?? "未指派"}
                      </span>
                      <span className="text-slate-400">
                        {item.latestRun
                          ? RUN_STATUS_LABELS[item.latestRun.status]
                          : TASK_STATUS_LABELS[item.task.status]}
                      </span>
                    </div>

                    <div className="text-xs font-semibold text-slate-100 truncate">
                      {item.task.title}
                    </div>

                    {taskLocks.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {taskLocks.map((lk) => (
                          <span
                            key={lk}
                            className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300"
                          >
                            <Lock className="h-2.5 w-2.5" />
                            {lk}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                      <span className="truncate">
                        {item.lastMessage?.bodyMd ?? "尚无消息"}
                      </span>
                      <span className="text-[10px] text-slate-500 shrink-0 tabular-nums">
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

      <div>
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
