import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ChevronDown,
  ChevronRight,
  GitBranch,
  Kanban,
  Lock,
  MessageSquare,
  Play,
  Plus,
  X,
} from "lucide-react";
import type {
  Task,
  TaskPriority,
  TaskType,
  WorkspaceMode,
} from "@gamestudio/protocol";
import { api } from "../lib/api";
import {
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  TASK_TYPE_LABELS,
  priorityBadgeClass,
  taskStatusBadgeClass,
} from "../lib/format";
import { useStudio } from "../lib/store";
import { DagGraph } from "./DagGraph";

type BoardViewMode = "kanban" | "dag";

interface KanbanGroupDef {
  key: string;
  title: string;
  statuses: ReadonlySet<Task["status"]>;
  accentClass: string;
}

const KANBAN_GROUPS: ReadonlyArray<KanbanGroupDef> = [
  {
    key: "blocked",
    title: "阻塞中",
    statuses: new Set(["blocked"]),
    accentClass: "border-t-rose-500",
  },
  {
    key: "in_review",
    title: "待验收",
    statuses: new Set(["in_review"]),
    accentClass: "border-t-amber-500",
  },
  {
    key: "active",
    title: "进行中",
    statuses: new Set(["in_progress", "queued", "changes_requested"]),
    accentClass: "border-t-cyan-500",
  },
  {
    key: "ready",
    title: "就绪",
    statuses: new Set(["ready", "backlog"]),
    accentClass: "border-t-indigo-500",
  },
  {
    key: "done",
    title: "已完成",
    statuses: new Set(["done", "cancelled"]),
    accentClass: "border-t-emerald-500",
  },
];

const COMMON_LOCK_CHIPS = [
  "unity-editor",
  "git-sync",
  "excel-config",
  "host:unity-slot",
  "host:build-slot",
];

export function BoardView() {
  const {
    projects,
    selectedProjectId,
    setSelectedProjectId,
    dagByProject,
    locks,
    members,
    roles,
    producerMemberId,
    activeInspectorTaskId,
    refreshProjectDag,
    refreshChats,
    openTaskInspector,
    openTaskChat,
  } = useStudio();

  const [viewMode, setViewMode] = useState<BoardViewMode>("kanban");
  const [createOpen, setCreateOpen] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [dispatching, setDispatching] = useState(false);
  const [dispatchError, setDispatchError] = useState<string | null>(null);

  // Create task modal state
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [acceptanceCriteria, setAcceptanceCriteria] = useState("");
  const [taskType, setTaskType] = useState<TaskType>("code");
  const [priority, setPriority] = useState<TaskPriority>("p2");
  const [assigneeMemberId, setAssigneeMemberId] = useState<string>("");
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("inherit");
  const [requiredLocksRaw, setRequiredLocksRaw] = useState("");
  const [dependsOnTaskIds, setDependsOnTaskIds] = useState<string[]>([]);
  const [requireFinalGate, setRequireFinalGate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const activeProjectId =
    selectedProjectId !== "all"
      ? selectedProjectId
      : projects[0]?.id ?? null;

  useEffect(() => {
    if (activeProjectId) {
      void refreshProjectDag(activeProjectId).catch(() => undefined);
    }
  }, [activeProjectId, refreshProjectDag]);

  const dag = activeProjectId ? dagByProject[activeProjectId] : undefined;
  const tasks = dag?.tasks ?? [];
  const dependencies = dag?.dependencies ?? [];

  const membersById = useMemo(
    () => new Map(members.map((m) => [m.id, m])),
    [members],
  );
  const rolesById = useMemo(
    () => new Map(roles.map((r) => [r.id, r])),
    [roles],
  );

  const activeLocksByTask = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const lock of locks.locks) {
      const list = map.get(lock.holderTaskId) ?? [];
      list.push(lock.resourceName);
      map.set(lock.holderTaskId, list);
    }
    return map;
  }, [locks.locks]);

  const toggleGroup = (key: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleDep = (taskId: string) => {
    setDependsOnTaskIds((prev) =>
      prev.includes(taskId)
        ? prev.filter((id) => id !== taskId)
        : [...prev, taskId],
    );
  };

  const appendLockChip = (chip: string) => {
    const current = requiredLocksRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (!current.includes(chip)) {
      setRequiredLocksRaw([...current, chip].join(", "));
    }
  };

  const handleDispatch = async () => {
    setDispatching(true);
    setDispatchError(null);
    try {
      await api.dispatchTasks();
      if (activeProjectId) {
        await refreshProjectDag(activeProjectId);
      }
      await refreshChats();
    } catch (err) {
      setDispatchError(err instanceof Error ? err.message : "触发调度失败");
    } finally {
      setDispatching(false);
    }
  };

  const handleCreateTask = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeProjectId || !title.trim()) {
      setCreateError("请先选择项目并填写任务标题");
      return;
    }

    setCreating(true);
    setCreateError(null);
    const parsedLocks = requiredLocksRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      await api.createTask(activeProjectId, {
        title: title.trim(),
        description: description.trim(),
        acceptanceCriteria: acceptanceCriteria.trim(),
        taskType,
        priority,
        assigneeMemberId: assigneeMemberId || null,
        creatorMemberId: producerMemberId ?? undefined,
        workspaceMode,
        requiredLocks: parsedLocks,
        dependsOnTaskIds,
        requireFinalGate,
      });

      setTitle("");
      setDescription("");
      setAcceptanceCriteria("");
      setRequiredLocksRaw("");
      setDependsOnTaskIds([]);
      setRequireFinalGate(false);
      setCreateOpen(false);
      await Promise.all([refreshProjectDag(activeProjectId), refreshChats()]);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "创建任务失败");
    } finally {
      setCreating(false);
    }
  };

  if (projects.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-8 text-center text-xs text-slate-400">
        暂无项目。请前往「节点 · 项目管理」创建第一个游戏项目。
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="board-project-select" className="sr-only">
            看板当前项目
          </label>
          <select
            id="board-project-select"
            value={activeProjectId ?? ""}
            onChange={(e) => setSelectedProjectId(e.target.value)}
            className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-100 focus:border-cyan-500 focus:outline-none"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} [P{p.priority}]
                {p.status === "paused" ? " [暂停]" : ""}
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-xl border border-slate-800 bg-slate-900 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("kanban")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition ${
                viewMode === "kanban"
                  ? "bg-cyan-500/20 text-cyan-200"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Kanban className="h-3.5 w-3.5" />
              <span>看板</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("dag")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition ${
                viewMode === "dag"
                  ? "bg-cyan-500/20 text-cyan-200"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <GitBranch className="h-3.5 w-3.5" />
              <span>任务 DAG</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={dispatching}
            onClick={() => void handleDispatch()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5 text-emerald-400" />
            <span>触发调度</span>
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>+ 新建任务</span>
          </button>
        </div>
      </div>

      {dispatchError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
        >
          {dispatchError}
        </div>
      )}

      {viewMode === "dag" ? (
        <DagGraph
          tasks={tasks}
          dependencies={dependencies}
          selectedTaskId={activeInspectorTaskId}
          onSelectTask={(tid) => openTaskInspector(tid)}
        />
      ) : (
        <div className="flex flex-col lg:grid lg:grid-cols-5 gap-3">
          {KANBAN_GROUPS.map((group) => {
            const groupTasks = tasks.filter((t) => group.statuses.has(t.status));
            const collapsed = Boolean(collapsedGroups[group.key]);

            return (
              <section
                key={group.key}
                className={`rounded-2xl border border-slate-800 border-t-2 ${group.accentClass} bg-slate-900/60 p-3 flex flex-col`}
              >
                <button
                  type="button"
                  onClick={() => toggleGroup(group.key)}
                  className="flex items-center justify-between text-left pb-2"
                >
                  <span className="text-xs font-semibold text-slate-200">
                    {group.title} ({groupTasks.length})
                  </span>
                  <span className="lg:hidden text-slate-400">
                    {collapsed ? (
                      <ChevronRight className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )}
                  </span>
                </button>

                {!collapsed && (
                  <div className="space-y-2.5 flex-1">
                    {groupTasks.length === 0 ? (
                      <p className="py-4 text-center text-[11px] text-slate-600">
                        暂无任务
                      </p>
                    ) : (
                      groupTasks.map((task) => {
                        const assignee = task.assigneeMemberId
                          ? membersById.get(task.assigneeMemberId)
                          : undefined;
                        const role = assignee
                          ? rolesById.get(assignee.roleProfileId)
                          : undefined;
                        const agentLabel =
                          assignee?.agentOverride?.agentId ??
                          role?.defaultAgentId ??
                          null;
                        const heldLocks = activeLocksByTask.get(task.id) ?? [];

                        return (
                          <div
                            key={task.id}
                            data-testid={`task-card-${task.id}`}
                            className={`rounded-xl border p-3 space-y-2 transition ${
                              activeInspectorTaskId === task.id
                                ? "border-cyan-500 bg-slate-900"
                                : "border-slate-800 bg-slate-950/80 hover:border-slate-700"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1.5 text-[10px]">
                              <span
                                className={`rounded border px-1.5 py-0.5 font-semibold ${priorityBadgeClass(
                                  task.priority,
                                )}`}
                              >
                                {task.priority.toUpperCase()}
                              </span>
                              <span
                                className={`rounded border px-1.5 py-0.5 ${taskStatusBadgeClass(
                                  task.status,
                                )}`}
                              >
                                {TASK_STATUS_LABELS[task.status]}
                              </span>
                            </div>

                            <button
                              type="button"
                              onClick={() => openTaskInspector(task.id)}
                              className="block w-full text-left text-xs font-semibold text-slate-100 hover:text-cyan-300"
                            >
                              {task.title}
                            </button>

                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-[10px] text-slate-400 tabular-nums">
                                <span>{TASK_TYPE_LABELS[task.taskType]}</span>
                                <span>{task.progressPct}%</span>
                              </div>
                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                                <div
                                  className="h-full rounded-full bg-cyan-400 transition-all"
                                  style={{ width: `${task.progressPct}%` }}
                                />
                              </div>
                            </div>

                            {(heldLocks.length > 0 ||
                              task.requiredLocks.length > 0) && (
                              <div className="flex flex-wrap gap-1">
                                {(heldLocks.length > 0
                                  ? heldLocks
                                  : task.requiredLocks
                                ).map((lk) => (
                                  <span
                                    key={lk}
                                    className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] ${
                                      heldLocks.includes(lk)
                                        ? "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                                        : "bg-slate-800 text-slate-400"
                                    }`}
                                  >
                                    <Lock className="h-2.5 w-2.5" />
                                    {lk}
                                  </span>
                                ))}
                              </div>
                            )}

                            <div className="flex items-center justify-between pt-1 border-t border-slate-800/80 text-[11px] text-slate-400">
                              <span className="truncate">
                                {assignee ? assignee.displayName : "未指派"}
                                {agentLabel ? ` · ${agentLabel}` : ""}
                              </span>
                              <button
                                type="button"
                                onClick={() => openTaskChat(task.id)}
                                className="inline-flex items-center gap-1 text-cyan-300 hover:underline shrink-0"
                              >
                                <MessageSquare className="h-3 w-3" />
                                <span>对话</span>
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {createOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="新建任务"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <h3 className="text-base font-semibold text-slate-100">
                新建研发任务
              </h3>
              <button
                type="button"
                aria-label="关闭新建任务弹窗"
                onClick={() => setCreateOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateTask} className="mt-4 space-y-3 text-xs">
              <div>
                <label
                  htmlFor="task-title-input"
                  className="block font-medium text-slate-300 mb-1"
                >
                  任务标题 *
                </label>
                <input
                  id="task-title-input"
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="例如：制作冰霜塔战斗 UI 与切图"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus:border-cyan-500 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="task-desc-input"
                  className="block font-medium text-slate-300 mb-1"
                >
                  任务描述
                </label>
                <textarea
                  id="task-desc-input"
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="详细目标与背景说明..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus:border-cyan-500 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="task-ac-input"
                  className="block font-medium text-slate-300 mb-1"
                >
                  验收标准
                </label>
                <input
                  id="task-ac-input"
                  type="text"
                  value={acceptanceCriteria}
                  onChange={(e) => setAcceptanceCriteria(e.target.value)}
                  placeholder="例如：上传效果图并经闸门审批通过"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus:border-cyan-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="task-type-select"
                    className="block font-medium text-slate-300 mb-1"
                  >
                    任务类型
                  </label>
                  <select
                    id="task-type-select"
                    value={taskType}
                    onChange={(e) => setTaskType(e.target.value as TaskType)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100"
                  >
                    {(Object.keys(TASK_TYPE_LABELS) as TaskType[]).map((tt) => (
                      <option key={tt} value={tt}>
                        {TASK_TYPE_LABELS[tt]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="task-priority-select"
                    className="block font-medium text-slate-300 mb-1"
                  >
                    优先级
                  </label>
                  <select
                    id="task-priority-select"
                    value={priority}
                    onChange={(e) =>
                      setPriority(e.target.value as TaskPriority)
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100"
                  >
                    {(Object.keys(TASK_PRIORITY_LABELS) as TaskPriority[]).map(
                      (p) => (
                        <option key={p} value={p}>
                          {TASK_PRIORITY_LABELS[p]}
                        </option>
                      ),
                    )}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="task-assignee-select"
                    className="block font-medium text-slate-300 mb-1"
                  >
                    指派成员
                  </label>
                  <select
                    id="task-assignee-select"
                    value={assigneeMemberId}
                    onChange={(e) => setAssigneeMemberId(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100"
                  >
                    <option value="">暂不指派</option>
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.displayName} ({m.kind})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="task-workspace-select"
                    className="block font-medium text-slate-300 mb-1"
                  >
                    工作区模式
                  </label>
                  <select
                    id="task-workspace-select"
                    value={workspaceMode}
                    onChange={(e) =>
                      setWorkspaceMode(e.target.value as WorkspaceMode)
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100"
                  >
                    <option value="inherit">继承项目默认</option>
                    <option value="shared_locked">shared_locked（共享带锁）</option>
                    <option value="git_worktree">git_worktree（并行分支）</option>
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="task-locks-input"
                  className="block font-medium text-slate-300 mb-1"
                >
                  所需资源锁（逗号分隔）
                </label>
                <input
                  id="task-locks-input"
                  type="text"
                  value={requiredLocksRaw}
                  onChange={(e) => setRequiredLocksRaw(e.target.value)}
                  placeholder="如 unity-editor, host:build-slot"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                />
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {COMMON_LOCK_CHIPS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => appendLockChip(chip)}
                      className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300 hover:border-cyan-500/50"
                    >
                      + {chip}
                    </button>
                  ))}
                </div>
              </div>

              {tasks.length > 0 && (
                <div>
                  <span className="block font-medium text-slate-300 mb-1">
                    前置依赖任务（DAG）
                  </span>
                  <div className="max-h-28 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950 p-2 space-y-1">
                    {tasks.map((t) => (
                      <label
                        key={t.id}
                        className="flex items-center gap-2 text-slate-200 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={dependsOnTaskIds.includes(t.id)}
                          onChange={() => toggleDep(t.id)}
                          className="rounded border-slate-700"
                        />
                        <span className="truncate">{t.title}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={requireFinalGate}
                  onChange={(e) => setRequireFinalGate(e.target.checked)}
                />
                <span>子任务全完成后要求终审闸门（requireFinalGate）</span>
              </label>

              {createError && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-rose-300"
                >
                  {createError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-slate-200"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="rounded-lg bg-cyan-500 px-4 py-1.5 font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
                >
                  {creating ? "创建中..." : "创建任务"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
