import { useEffect, useMemo, useState, type FormEvent } from "react";
import { StudioIcon } from "./icons";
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
import { buildMemberSelectOptions } from "../lib/member-display";
import { DagGraph } from "./DagGraph";
import { StudioSelect } from "./ui/StudioSelect";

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
    accentClass: "border-t-[var(--gs-danger)]",
  },
  {
    key: "in_review",
    title: "待验收",
    statuses: new Set(["in_review"]),
    accentClass: "border-t-[var(--gs-warning)]",
  },
  {
    key: "active",
    title: "进行中",
    statuses: new Set(["in_progress", "queued", "changes_requested"]),
    accentClass: "border-t-[var(--gs-accent)]",
  },
  {
    key: "ready",
    title: "就绪",
    statuses: new Set(["ready", "backlog"]),
    accentClass: "border-t-[var(--gs-border-strong)]",
  },
  {
    key: "done",
    title: "已完成",
    statuses: new Set(["done", "cancelled"]),
    accentClass: "border-t-[var(--gs-success)]",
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
    skills,
    runners,
    user,
    currentMemberId,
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
  const [selectedCapabilityIds, setSelectedCapabilityIds] = useState<string[]>([]);
  const [preferredAgentId, setPreferredAgentId] = useState("");
  const [showAdvancedAssign, setShowAdvancedAssign] = useState(false);
  const assigneeOptions = useMemo(
    () =>
      buildMemberSelectOptions({
        members,
        selectedMemberId: assigneeMemberId || null,
        emptyOption: { value: "", label: "自动（推荐：工作室能力引擎）" },
        includeKindSuffix: true,
        currentMemberId: currentMemberId ?? producerMemberId ?? null,
        currentUserId: user?.id ?? null,
        currentUser: user,
      }),
    [members, assigneeMemberId, currentMemberId, producerMemberId, user],
  );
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
  const skillsById = useMemo(
    () => new Map(skills.map((s) => [s.id, s])),
    [skills],
  );

  const availableAgents = useMemo(() => {
    const set = new Set<string>();
    for (const r of runners) {
      for (const ag of r.installedAgents) set.add(ag);
    }
    return Array.from(set);
  }, [runners]);

  const autoMergedLocks = useMemo(() => {
    const lockSet = new Set<string>();
    for (const cid of selectedCapabilityIds) {
      const cap = skillsById.get(cid);
      if (cap) {
        for (const lk of cap.requiredLocks) lockSet.add(lk);
      }
    }
    return Array.from(lockSet);
  }, [selectedCapabilityIds, skillsById]);

  const toggleCapability = (capId: string) => {
    setSelectedCapabilityIds((prev) =>
      prev.includes(capId)
        ? prev.filter((id) => id !== capId)
        : [...prev, capId],
    );
  };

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
        capabilityIds: selectedCapabilityIds,
        preferredAgentId: preferredAgentId.trim() || null,
        autoAssign: selectedCapabilityIds.length > 0 && !assigneeMemberId,
        requireFinalGate,
      });

      setTitle("");
      setDescription("");
      setAcceptanceCriteria("");
      setRequiredLocksRaw("");
      setDependsOnTaskIds([]);
      setSelectedCapabilityIds([]);
      setPreferredAgentId("");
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
      <div className="rounded-2xl border border-dashed border-[var(--gs-border)] bg-[var(--gs-surface)] p-8 text-center text-xs gs-text-muted">
        暂无项目。请前往「节点 · 项目管理」创建第一个游戏项目。
      </div>
    );
  }

  return (
    <div className="gs-kanban-container space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative flex flex-wrap items-center gap-2">
          <label htmlFor="board-project-select" className="sr-only">
            看板当前项目
          </label>
          <StudioSelect
            id="board-project-select"
            ariaLabel="看板当前项目"
            value={activeProjectId ?? ""}
            onChange={(next) => setSelectedProjectId(next)}
            options={projects.map((p) => ({
              value: p.id,
              label: `${p.name} [P${p.priority}]${p.status === "paused" ? " [暂停]" : ""}`,
            }))}
          />

          <div className="inline-flex rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("kanban")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition ${
                viewMode === "kanban"
                  ? "bg-[var(--gs-accent-soft)] text-[var(--gs-accent)]"
                  : "gs-text-muted hover:text-[var(--gs-text)]"
              }`}
            >
              <StudioIcon name="kanban" size="sm" />
              <span>看板</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("dag")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition ${
                viewMode === "dag"
                  ? "bg-[var(--gs-accent-soft)] text-[var(--gs-accent)]"
                  : "gs-text-muted hover:text-[var(--gs-text)]"
              }`}
            >
              <StudioIcon name="git-branch" size="sm" />
              <span>任务 DAG</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={dispatching}
            onClick={() => void handleDispatch()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface)] px-3 py-1.5 text-xs font-medium text-[var(--gs-text)] hover:bg-[var(--gs-surface-subtle)] disabled:opacity-50"
          >
            <StudioIcon name="play" size="sm" tone="success" />
            <span>触发调度</span>
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl gs-btn-primary px-3 py-1.5 text-xs font-semibold "
          >
            <StudioIcon name="plus" size="sm" />
            <span>+ 新建任务</span>
          </button>
        </div>
      </div>

      {dispatchError && (
        <div
          role="alert"
          className="gs-callout gs-callout-danger rounded-xl px-3 py-2 text-xs gs-status-text-danger"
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
        <div className="gs-board-5col">
          {KANBAN_GROUPS.map((group) => {
            const groupTasks = tasks.filter((t) => group.statuses.has(t.status));
            const collapsed = Boolean(collapsedGroups[group.key]);

            return (
              <section
                key={group.key}
                className={`min-w-0 overflow-hidden rounded-2xl border border-[var(--gs-border)] border-t-2 ${group.accentClass} bg-[var(--gs-surface)] p-3 flex flex-col`}
              >
                <button
                  type="button"
                  onClick={() => toggleGroup(group.key)}
                  className="flex items-center justify-between text-left pb-2"
                >
                  <span className="text-xs font-semibold text-[var(--gs-text)]">
                    {group.title} ({groupTasks.length})
                  </span>
                  <span className="lg:hidden gs-text-muted">
                    {collapsed ? (
                      <StudioIcon name="chevron-right" size="md" />
                    ) : (
                      <StudioIcon name="chevron-down" size="md" />
                    )}
                  </span>
                </button>

                {!collapsed && (
                  <div className="space-y-2.5 flex-1">
                    {groupTasks.length === 0 ? (
                      <p className="py-4 text-center text-[11px] gs-text-muted">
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
                            className={`min-w-0 overflow-hidden rounded-xl border p-3 space-y-2 transition ${
                              activeInspectorTaskId === task.id
                                ? "border-[var(--gs-accent)] bg-[var(--gs-surface)]"
                                : "border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] hover:border-[var(--gs-border)]"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1.5 text-[11px]">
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
                              className="block w-full min-w-0 text-left text-xs font-semibold text-[var(--gs-text)] hover:text-[var(--gs-accent)] break-words [overflow-wrap:anywhere]"
                            >
                              {task.title}
                            </button>

                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-[11px] gs-text-muted tabular-nums">
                                <span>{TASK_TYPE_LABELS[task.taskType]}</span>
                                <span>{task.progressPct}%</span>
                              </div>
                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--gs-surface-subtle)]">
                                <div
                                  className="h-full rounded-full bg-[var(--gs-accent)] transition-all"
                                  style={{ width: `${task.progressPct}%` }}
                                />
                              </div>
                            </div>

                            {(heldLocks.length > 0 ||
                              task.requiredLocks.length > 0 ||
                              (task.capabilityIds?.length ?? 0) > 0) && (
                              <div className="flex flex-wrap gap-1">
                                {(task.capabilityIds ?? []).map((cid) => {
                                  const cap = skillsById.get(cid);
                                  if (!cap) return null;
                                  return (
                                    <span
                                      key={cid}
                                      className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[11px]"
                                    >
                                      <StudioIcon name="blocks" size="xs" />
                                      {cap.name}
                                    </span>
                                  );
                                })}
                                {(heldLocks.length > 0
                                  ? heldLocks
                                  : task.requiredLocks
                                ).map((lk) => (
                                  <span
                                    key={lk}
                                    className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] ${
                                      heldLocks.includes(lk)
                                        ? "border-[var(--gs-warning-border)] bg-[var(--gs-warning-soft)] gs-status-text-warning border"
                                        : "bg-[var(--gs-surface-subtle)] gs-text-muted"
                                    }`}
                                  >
                                    <StudioIcon name="lock" size="xs" />
                                    {lk}
                                  </span>
                                ))}
                              </div>
                            )}

                            <div className="flex items-center justify-between pt-1 border-t border-[var(--gs-border)] text-[11px] gs-text-muted">
                              <span className="truncate">
                                {assignee ? assignee.displayName : "未指派"}
                                {agentLabel ? ` · ${agentLabel}` : ""}
                              </span>
                              <button
                                type="button"
                                onClick={() => openTaskChat(task.id)}
                                className="inline-flex items-center gap-1 text-[var(--gs-accent)] hover:underline shrink-0"
                              >
                                <StudioIcon name="message" size="xs" />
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
          className="gs-modal-backdrop gs-modal-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <div className="gs-surface-elevated gs-modal-panel w-full max-w-lg max-h-[90vh] overflow-y-auto gs-scroll-pane rounded-2xl border p-5">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--gs-border)]">
              <h3 className="text-base font-semibold text-[var(--gs-text)]">
                新建研发任务
              </h3>
              <button
                type="button"
                aria-label="关闭新建任务弹窗"
                onClick={() => setCreateOpen(false)}
                className="rounded-lg p-1 gs-text-muted hover:bg-[var(--gs-surface-subtle)] hover:text-[var(--gs-text)]"
              >
                <StudioIcon name="close" size="md" />
              </button>
            </div>

            <form onSubmit={handleCreateTask} className="mt-4 space-y-3 text-xs">
              <div>
                <label
                  htmlFor="task-title-input"
                  className="block font-medium text-[var(--gs-text-secondary)] mb-1"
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
                  className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-[var(--gs-text)] focus:border-[var(--gs-accent)] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="task-desc-input"
                  className="block font-medium text-[var(--gs-text-secondary)] mb-1"
                >
                  任务描述
                </label>
                <textarea
                  id="task-desc-input"
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="详细目标与背景说明..."
                  className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-[var(--gs-text)] focus:border-[var(--gs-accent)] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="task-ac-input"
                  className="block font-medium text-[var(--gs-text-secondary)] mb-1"
                >
                  验收标准
                </label>
                <input
                  id="task-ac-input"
                  type="text"
                  value={acceptanceCriteria}
                  onChange={(e) => setAcceptanceCriteria(e.target.value)}
                  placeholder="例如：上传效果图并经闸门审批通过"
                  className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-[var(--gs-text)] focus:border-[var(--gs-accent)] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="task-type-select"
                    className="block font-medium text-[var(--gs-text-secondary)] mb-1"
                  >
                    任务类型
                  </label>
                  <StudioSelect
                    id="task-type-select"
                    ariaLabel="任务类型"
                    value={taskType}
                    onChange={(next) => setTaskType(next as TaskType)}
                    className="w-full"
                    options={(Object.keys(TASK_TYPE_LABELS) as TaskType[]).map(
                      (tt) => ({ value: tt, label: TASK_TYPE_LABELS[tt] }),
                    )}
                  />
                </div>

                <div>
                  <label
                    htmlFor="task-priority-select"
                    className="block font-medium text-[var(--gs-text-secondary)] mb-1"
                  >
                    优先级
                  </label>
                  <StudioSelect
                    id="task-priority-select"
                    ariaLabel="优先级"
                    value={priority}
                    onChange={(next) => setPriority(next as TaskPriority)}
                    className="w-full"
                    options={(
                      Object.keys(TASK_PRIORITY_LABELS) as TaskPriority[]
                    ).map((p) => ({
                      value: p,
                      label: TASK_PRIORITY_LABELS[p],
                    }))}
                  />
                </div>
              </div>

              <div className="space-y-1.5 rounded-xl border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-3">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[var(--gs-text)] flex items-center gap-1">
                    <StudioIcon name="blocks" size="sm" className="text-[var(--gs-accent)]" />
                    <span>挂载能力包组合（自动带锁并路由 CLI）</span>
                  </span>
                  <span className="text-[11px] gs-text-muted">
                    已选 {selectedCapabilityIds.length} 项
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {skills
                    .filter(
                      (s) =>
                        s.scope === "studio" || s.projectId === activeProjectId,
                    )
                    .map((sk) => {
                      const active = selectedCapabilityIds.includes(sk.id);
                      return (
                        <button
                          key={sk.id}
                          type="button"
                          onClick={() => toggleCapability(sk.id)}
                          className={`rounded-full px-2.5 py-0.5 text-[11px] border transition ${
                            active
                              ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] text-[var(--gs-accent)]"
                              : "border-[var(--gs-border)] bg-[var(--gs-surface)] text-[var(--gs-text-secondary)] hover:border-[var(--gs-border-strong)]"
                          }`}
                        >
                          {sk.name}
                        </button>
                      );
                    })}
                </div>
                {autoMergedLocks.length > 0 && (
                  <div className="text-[11px] gs-status-text-warning pt-1">
                    将自动申请互斥锁：{autoMergedLocks.join(", ")}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="task-cli-select"
                    className="block font-medium text-[var(--gs-text-secondary)] mb-1"
                  >
                    执行 CLI 偏好
                  </label>
                  <StudioSelect
                    id="task-cli-select"
                    ariaLabel="执行 CLI 偏好"
                    value={preferredAgentId}
                    onChange={(next) => setPreferredAgentId(next)}
                    className="w-full"
                    options={[
                      { value: "", label: "按能力包/在线机器自动匹配" },
                      ...availableAgents.map((ag) => ({ value: ag, label: ag })),
                    ]}
                  />
                </div>

                <div>
                  <label
                    htmlFor="task-workspace-select"
                    className="block font-medium text-[var(--gs-text-secondary)] mb-1"
                  >
                    工作区模式
                  </label>
                  <StudioSelect
                    id="task-workspace-select"
                    ariaLabel="工作区模式"
                    value={workspaceMode}
                    onChange={(next) =>
                      setWorkspaceMode(next as WorkspaceMode)
                    }
                    className="w-full"
                    options={[
                      { value: "inherit", label: "继承项目默认" },
                      {
                        value: "shared_locked",
                        label: "shared_locked（共享带锁）",
                      },
                      {
                        value: "git_worktree",
                        label: "git_worktree（并行分支）",
                      },
                    ]}
                  />
                </div>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setShowAdvancedAssign((v) => !v)}
                  className="text-[11px] gs-text-muted hover:text-[var(--gs-accent)]"
                >
                  {showAdvancedAssign
                    ? "收起高级选项（专职席位覆盖） ▴"
                    : "展开高级选项（指定特定成员席位） ▾"}
                </button>
                {showAdvancedAssign && (
                  <div className="mt-2">
                    <label
                      htmlFor="task-assignee-select"
                      className="block font-medium text-[var(--gs-text-secondary)] mb-1"
                    >
                      指派成员（留空则由工作室能力引擎自动调度）
                    </label>
                    <StudioSelect
                      id="task-assignee-select"
                      ariaLabel="指派成员"
                      value={assigneeMemberId}
                      onChange={(next) => setAssigneeMemberId(next)}
                      className="w-full"
                      options={assigneeOptions}
                      preserveUnknownValue={false}
                    />
                  </div>
                )}
              </div>

              <div>
                <label
                  htmlFor="task-locks-input"
                  className="block font-medium text-[var(--gs-text-secondary)] mb-1"
                >
                  所需资源锁（逗号分隔）
                </label>
                <input
                  id="task-locks-input"
                  type="text"
                  value={requiredLocksRaw}
                  onChange={(e) => setRequiredLocksRaw(e.target.value)}
                  placeholder="如 unity-editor, host:build-slot"
                  className="w-full rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-2 text-[var(--gs-text)]"
                />
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {COMMON_LOCK_CHIPS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => appendLockChip(chip)}
                      className="rounded border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2 py-0.5 text-[11px] text-[var(--gs-text-secondary)] hover:border-[var(--gs-accent)]"
                    >
                      + {chip}
                    </button>
                  ))}
                </div>
              </div>

              {tasks.length > 0 && (
                <div>
                  <span className="block font-medium text-[var(--gs-text-secondary)] mb-1">
                    前置依赖任务（DAG）
                  </span>
                  <div className="max-h-28 overflow-y-auto rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] p-2 space-y-1">
                    {tasks.map((t) => (
                      <label
                        key={t.id}
                        className="flex items-center gap-2 text-[var(--gs-text)] cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={dependsOnTaskIds.includes(t.id)}
                          onChange={() => toggleDep(t.id)}
                          className="gs-checkbox"
                        />
                        <span className="truncate">{t.title}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <label className="flex items-center gap-2 text-[var(--gs-text)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={requireFinalGate}
                  onChange={(e) => setRequireFinalGate(e.target.checked)}
                  className="gs-checkbox"
                />
                <span>子任务全完成后要求终审闸门（requireFinalGate）</span>
              </label>

              {createError && (
                <div
                  role="alert"
                  className="gs-callout gs-callout-danger rounded-lg px-3 py-2 gs-status-text-danger"
                >
                  {createError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-[var(--gs-border)]">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-3 py-1.5 text-[var(--gs-text)]"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="rounded-lg gs-btn-primary px-4 py-1.5 font-semibold disabled:opacity-50"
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
