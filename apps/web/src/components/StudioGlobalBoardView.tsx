import { useCallback, useEffect, useMemo, useState } from "react";
import { StudioIcon } from "./icons";
import { FilterTrigger } from "./ui/FilterTrigger";
import { IconActionButton } from "./ui/IconActionButton";
import { QuietTabs } from "./ui/QuietTabs";
import { StatusSignalIndicator } from "./ui/StatusSignalIndicator";
import { StudioHelpTip } from "./ui/StudioHelpTip";
import { InlineMenu, PageHeader } from "./v3/pages/PageHeader";
import {
  api,
  type StudioGlobalBoardResponse,
  type StudioGlobalBoardTaskItem,
  type StudioGlobalTaskReportBrief,
} from "../lib/api";
import { formatTimeShort } from "../lib/format";
import { getWorkerStatusLabel } from "../lib/inspector-ordering";
import {
  resolveProjectDispatchSignal,
  resolveWorkerJobSignal,
} from "../lib/status-signals";
import { getTaskReportTypeSpec } from "../lib/task-report-presentation";
import { buildMemberSelectOptions } from "../lib/member-display";
import { useStudio } from "../lib/store";
import { useOptionalRightDockActions } from "../lib/right-dock";
import {
  getCachedGlobalBoard,
  setCachedGlobalBoard,
} from "../lib/view-cache";
import { preserveIfUnchanged } from "../lib/stable-refresh";

type BoardViewMode = "by_project" | "kanban" | "reports";
type BoardStatusFilter = "all" | "active" | "attention" | "done";
type MobileKanbanLaneFilter = "all" | "attention" | "active" | "queued" | "done";

const KANBAN_LANES: ReadonlyArray<{
  key: string;
  label: string;
  statuses: ReadonlyArray<StudioGlobalBoardTaskItem["status"]>;
  isDoneLane?: boolean;
}> = [
  { key: "attention", label: "待处理", statuses: ["needs_input", "failed"] },
  { key: "active", label: "进行中", statuses: ["starting", "running"] },
  { key: "queued", label: "排队中", statuses: ["queued"] },
  {
    key: "done",
    label: "已完成",
    statuses: ["done", "stopped"],
    isDoneLane: true,
  },
];

export function StudioGlobalBoardView() {
  const {
    projects,
    user,
    currentMemberId,
    globalBoardVersion,
    openProjectChat,
    openExecutionDrawer,
    openWorkerLiveSession,
    openTaskReport,
    openGlobalChatWithProjects,
    setActiveTab,
    isProjectOutcomeUnread,
    markProjectOutcomeSeen,
    reportCompletedJobsSnapshot,
    isCompletedJobUnread,
    markCompletedJobSeen,
  } = useStudio();

  const rightDockActions = useOptionalRightDockActions();
  const [mode, setMode] = useState<BoardViewMode>("by_project");
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<BoardStatusFilter>("all");
  const [memberFilter, setMemberFilter] = useState<
    "all" | "mine" | "unclaimed" | "human" | "bot"
  >("all");
  const [selectedMemberId, setSelectedMemberId] = useState<string>("all");
  const [studioMembers, setStudioMembers] = useState<
    Array<{
      memberId: string;
      displayName: string;
      kind?: string;
      userId?: string | null;
      avatar?: Record<string, unknown>;
      studioShared?: boolean;
    }>
  >([]);
  const studioMemberOptions = useMemo(
    () =>
      buildMemberSelectOptions({
        members: studioMembers,
        selectedMemberId: selectedMemberId !== "all" ? selectedMemberId : null,
        emptyOption: { value: "all", label: "指定成员：全部" },
        includeSharedSuffix: true,
        currentMemberId,
        currentUserId: user?.id ?? null,
        currentUser: user,
      }),
    [studioMembers, selectedMemberId, currentMemberId, user],
  );
  const [mobileKanbanLane, setMobileKanbanLane] =
    useState<MobileKanbanLaneFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const boardCacheKey = `${projectFilter}:${statusFilter}:${memberFilter}:${selectedMemberId}:${searchQuery.trim()}`;
  const [board, setBoard] = useState<StudioGlobalBoardResponse | null>(() =>
    getCachedGlobalBoard("all:all:"),
  );
  const [loading, setLoading] = useState(() => !getCachedGlobalBoard("all:all:"));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadBoard = useCallback(
    async (isManual = false) => {
      if (isManual) {
        setRefreshing(true);
      } else if (!board) {
        setLoading(true);
      }
      try {
        const res = await api.getGlobalDispatchBoard({
          ...(projectFilter !== "all" ? { projectId: projectFilter } : {}),
          status: statusFilter,
          ...(memberFilter !== "all" ? { memberFilter } : {}),
          ...(selectedMemberId !== "all" ? { memberId: selectedMemberId } : {}),
          ...(searchQuery.trim() ? { q: searchQuery.trim() } : {}),
        });
        setCachedGlobalBoard(boardCacheKey, res);
        setBoard((prev) => preserveIfUnchanged(prev, res));
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "加载全工作室总览失败");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [boardCacheKey, projectFilter, statusFilter, memberFilter, selectedMemberId, searchQuery, board],
  );

  useEffect(() => {
    void api
      .listStudioMembers({ sharedOnly: false })
      .then((res) => setStudioMembers(res.members ?? []))
      .catch(() => setStudioMembers([]));
  }, []);

  useEffect(() => {
    let cancelled = false;
    const cached = getCachedGlobalBoard(boardCacheKey);
    if (cached) {
      setBoard((prev) => preserveIfUnchanged(prev, cached));
      setLoading(false);
    }
    const run = async () => {
      try {
        const res = await api.getGlobalDispatchBoard({
          ...(projectFilter !== "all" ? { projectId: projectFilter } : {}),
          status: statusFilter,
          ...(memberFilter !== "all" ? { memberFilter } : {}),
          ...(selectedMemberId !== "all" ? { memberId: selectedMemberId } : {}),
          ...(searchQuery.trim() ? { q: searchQuery.trim() } : {}),
        });
        if (!cancelled) {
          setCachedGlobalBoard(boardCacheKey, res);
          setBoard((prev) => preserveIfUnchanged(prev, res));
          setError(null);
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "加载全工作室总览失败",
          );
          setLoading(false);
        }
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [boardCacheKey, projectFilter, statusFilter, memberFilter, selectedMemberId, searchQuery, globalBoardVersion]);

  const pulses = board?.projects ?? [];
  const tasks = board?.tasks ?? [];
  const reports = board?.recentReports ?? [];

  useEffect(() => {
    if (!tasks.length || !reportCompletedJobsSnapshot) {
      return;
    }
    const grouped = new Map<string, StudioGlobalBoardTaskItem[]>();
    for (const t of tasks) {
      const list = grouped.get(t.projectId) ?? [];
      list.push(t);
      grouped.set(t.projectId, list);
    }
    for (const [pid, items] of grouped.entries()) {
      reportCompletedJobsSnapshot(pid, items);
    }
  }, [tasks, reportCompletedJobsSnapshot]);

  const visiblePulses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return pulses.filter((p) => {
      if (projectFilter !== "all" && p.projectId !== projectFilter) {
        return false;
      }
      if (!q) return true;
      return (
        p.projectName.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q) ||
        p.activeGoal.toLowerCase().includes(q) ||
        p.latestDigest.toLowerCase().includes(q)
      );
    });
  }, [pulses, projectFilter, searchQuery]);

  const tasksByProjectId = useMemo(() => {
    const map = new Map<string, StudioGlobalBoardTaskItem[]>();
    for (const task of tasks) {
      const list = map.get(task.projectId) ?? [];
      list.push(task);
      map.set(task.projectId, list);
    }
    return map;
  }, [tasks]);

  const reportsByProjectId = useMemo(() => {
    const map = new Map<string, StudioGlobalTaskReportBrief[]>();
    for (const r of reports) {
      const list = map.get(r.projectId) ?? [];
      list.push(r);
      map.set(r.projectId, list);
    }
    return map;
  }, [reports]);

  const inspectTask = (task: StudioGlobalBoardTaskItem) => {
    if (task.entryKind === "work_item" && task.workItemId && rightDockActions) {
      rightDockActions.openRightDockPane({
        kind: "work_item",
        payload: { projectId: task.projectId, itemId: task.workItemId },
      });
      return;
    }
    markCompletedJobSeen?.(task.projectId, task);
    markProjectOutcomeSeen?.(task.projectId);
    openExecutionDrawer(
      "report",
      task.id,
      null,
      task.projectId,
      "project",
    );
  };

  const inspectReport = (report: StudioGlobalTaskReportBrief) => {
    openExecutionDrawer("report", report.taskId, null, report.projectId, "project");
  };

  return (
    <div
      data-testid="studio-global-board-view"
      className="gs-v3-page-shell"
    >
      <PageHeader
        title="全局调度看板"
        badge={
          board && (board.capacity.used > 0 || board.capacity.queued > 0) ? (
            <button
              type="button"
              data-testid="global-board-capacity-chip"
              onClick={() =>
                rightDockActions?.openRightDockPane({
                  kind: "global_queue",
                  payload: {},
                })
              }
              className="inline-flex h-[24px] shrink-0 items-center rounded-md bg-[var(--muted-fill,var(--gs-surface-subtle))] px-2 text-[11px] font-medium tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))] transition"
            >
              算力 {board.capacity.used}/{board.capacity.max}
              {board.capacity.queued > 0 ? ` · ${board.capacity.queued} 排队` : ""}
            </button>
          ) : (
            <StudioHelpTip
              testId="global-board-overview-help"
              title="跨项目调度看板"
              content="集中展示所有游戏的推进状态、待办确认与任务报告；点击任一条目在右侧栏查看详情。"
            />
          )
        }
        tabs={
          <QuietTabs<BoardViewMode>
            variant="underline"
            height="header"
            ariaLabel="全局看板视图切换"
            value={mode}
            onChange={setMode}
            items={[
              { value: "by_project", label: "按项目", testId: "global-board-mode-by_project" },
              { value: "kanban", label: "看板", testId: "global-board-mode-kanban" },
              { value: "reports", label: "报告", count: reports.length || undefined, testId: "global-board-mode-reports" },
            ]}
          />
        }
        actions={
          <div className="flex items-center gap-1">
            <InlineMenu
              align="end"
              trigger={(tp) => (
                <FilterTrigger
                  {...tp}
                  label="筛选"
                  activeCount={
                    (projectFilter !== "all" ? 1 : 0) +
                    (statusFilter !== "all" ? 1 : 0) +
                    (memberFilter !== "all" ? 1 : 0) +
                    (selectedMemberId !== "all" ? 1 : 0)
                  }
                  testId="global-board-filter-trigger"
                />
              )}
              items={[
                { id: "status-all", label: statusFilter === "all" ? "✓ 全部状态" : "全部状态", onSelect: () => setStatusFilter("all") },
                { id: "status-active", label: statusFilter === "active" ? "✓ 进行中" : "进行中", onSelect: () => setStatusFilter("active") },
                { id: "status-attention", label: statusFilter === "attention" ? "✓ 待处理 / 异常" : "待处理 / 异常", onSelect: () => setStatusFilter("attention") },
                { id: "status-done", label: statusFilter === "done" ? "✓ 已完成" : "已完成", onSelect: () => setStatusFilter("done") },
                { id: "member-all", label: memberFilter === "all" ? "✓ 全部成员" : "全部成员", dividerBefore: true, onSelect: () => setMemberFilter("all") },
                { id: "member-mine", label: memberFilter === "mine" ? "✓ 与我相关" : "与我相关", onSelect: () => setMemberFilter("mine") },
                { id: "member-bot", label: memberFilter === "bot" ? "✓ 机器人成员" : "机器人成员", onSelect: () => setMemberFilter("bot") },
                { id: "member-human", label: memberFilter === "human" ? "✓ 人类成员" : "人类成员", onSelect: () => setMemberFilter("human") },
                ...studioMemberOptions.slice(1).map((opt) => ({
                  id: `sm-${opt.value}`,
                  label: selectedMemberId === opt.value ? `✓ ${opt.label}` : opt.label,
                  onSelect: () => setSelectedMemberId(selectedMemberId === opt.value ? "all" : opt.value),
                })),
                ...projects.map((p, idx) => ({
                  id: `proj-${p.id}`,
                  label: projectFilter === p.id ? `✓ 项目：${p.name}` : `项目：${p.name}`,
                  dividerBefore: idx === 0,
                  onSelect: () => setProjectFilter(projectFilter === p.id ? "all" : p.id),
                })),
              ]}
            />
            <IconActionButton
              icon="refresh"
              label="刷新调度看板"
              testId="global-board-refresh-btn"
              loading={refreshing}
              onClick={() => void loadBoard(true)}
            />
            <button
              type="button"
              data-testid="global-board-open-chat"
              onClick={() => setActiveTab("global_chat", { navigationMode: "drill" })}
              className="gs-btn-primary inline-flex h-[28px] items-center gap-1 rounded-[7px] px-2.5 text-[12px] font-medium"
            >
              <StudioIcon name="sparkles" size="xs" />
              <span>全局调度</span>
            </button>
          </div>
        }
      />

      <div className="gs-v3-page-scroll mx-auto w-full max-w-6xl min-w-0 space-y-4 p-4 sm:p-6">
        <div className="flex items-center justify-end">
          <div className="relative w-full sm:w-56">
            <StudioIcon
              name="search"
              size="xs"
              tone="muted"
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索项目、工单或报告…"
              data-testid="global-board-search-input"
              className="gs-input h-8 w-full rounded-lg pl-7 pr-2.5 text-base sm:text-[12px]"
            />
          </div>
        </div>

      {/* 移动端紧凑状态筛选胶囊条（看板模式已自带泳道筛选胶囊，避免双排重复） */}
      <div
        data-testid="global-board-mobile-status-rail"
        className={`gs-mobile-pill-rail ${
          mode === "kanban" ? "hidden" : "flex md:hidden"
        } items-center gap-1.5 overflow-x-auto pb-0.5`}
      >
        {(
          [
            { value: "all", label: "全部状态" },
            { value: "active", label: "进行中" },
            { value: "attention", label: "待处理" },
            { value: "done", label: "已完成" },
          ] as const
        ).map((item) => {
          const active = statusFilter === item.value;
          return (
            <button
              key={item.value}
              type="button"
              data-active={active ? "true" : "false"}
              onClick={() => setStatusFilter(item.value)}
              className="gs-mobile-filter-pill inline-flex h-8 shrink-0 items-center rounded-full px-3 text-xs transition active:scale-95"
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {error && (
        <div className="gs-callout gs-callout-danger rounded-xl px-4 py-2.5 text-xs flex items-center justify-between gap-2">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadBoard(true)}
            className="underline font-medium shrink-0"
          >
            重试
          </button>
        </div>
      )}

      {loading && !board ? (
        <div className="gs-card rounded-2xl border p-8 text-center text-xs gs-text-muted">
          正在汇总全工作室项目状态与任务看板…
        </div>
      ) : visiblePulses.length === 0 && tasks.length === 0 && reports.length === 0 ? (
        <div className="gs-card rounded-2xl border p-8 text-center space-y-2">
          <div className="text-sm font-medium text-[var(--gs-text)]">
            {projects.length === 0 ? "还没有接入任何项目" : "暂无匹配的项目或工单"}
          </div>
          <p className="text-xs gs-text-muted">
            {projects.length === 0
              ? "点击顶部「新建项目」或切换项目菜单开始研发。"
              : "可前往「全局调度」派发跨项目任务，或调整筛选条件。"}
          </p>
        </div>
      ) : null}

      {/* 模式 1：按项目分组（脉冲卡 + 项目下挂工单与最新报告入口） */}
      {mode === "by_project" && visiblePulses.length > 0 && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {visiblePulses.map((pulse) => {
              const pulseSignal = resolveProjectDispatchSignal({
                threadStatus: pulse.status,
                pendingDecisionCount: pulse.attentionCount,
                hasUnreadCompletion: isProjectOutcomeUnread?.(pulse.projectId) ?? false,
              });
              const projectTasks = tasksByProjectId.get(pulse.projectId) ?? [];
              const projectReports =
                reportsByProjectId.get(pulse.projectId) ?? [];
              const latestReport = projectReports[0] ?? null;

              return (
                <section
                  key={pulse.projectId}
                  data-testid={`global-project-pulse-${pulse.projectId}`}
                  className="gs-card rounded-2xl border p-3 sm:p-4 min-w-0 overflow-hidden flex flex-col justify-between gap-2.5 sm:gap-3"
                >
                  <div className="space-y-2.5 min-w-0">
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <StatusSignalIndicator signal={pulseSignal} size="sm" />
                          <h2 className="text-[14px] font-semibold tracking-tight text-[var(--gs-text)] truncate">
                            {pulse.projectName}
                          </h2>
                          <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[11px] uppercase shrink-0">
                            {pulse.engineType}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-[var(--gs-text-secondary)] line-clamp-1 sm:line-clamp-2 leading-relaxed break-words [overflow-wrap:anywhere]">
                          {pulse.latestDigest ||
                            pulse.activeGoal ||
                            "项目处于就绪状态"}
                        </p>
                      </div>
                      <span
                        className={`${pulseSignal.badgeClass} px-2 py-0.5 text-[11px] font-medium shrink-0`}
                      >
                        {pulseSignal.label}
                      </span>
                    </div>

                    {/* 克制状态计数：零值不渲染 */}
                    {(pulse.runningCount > 0 ||
                      pulse.attentionCount > 0 ||
                      pulse.queuedCount > 0 ||
                      pulse.doneCount > 0 ||
                      pulse.reportCount > 0) && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums">
                        {pulse.attentionCount > 0 && (
                          <span className="gs-badge gs-badge-warning px-2 py-0.5 font-medium">
                            {pulse.attentionCount} 待处理
                          </span>
                        )}
                        {pulse.runningCount > 0 && (
                          <span className="gs-badge gs-badge-success px-2 py-0.5 font-medium">
                            {pulse.runningCount} 进行中
                          </span>
                        )}
                        {pulse.queuedCount > 0 && (
                          <span className="gs-badge gs-badge-neutral px-2 py-0.5 font-medium">
                            {pulse.queuedCount} 排队
                          </span>
                        )}
                        {pulse.doneCount > 0 && (
                          <span className="gs-badge gs-badge-neutral px-2 py-0.5">
                            {pulse.doneCount} 已完成
                          </span>
                        )}
                        {pulse.reportCount > 0 && (
                          <span className="gs-badge gs-badge-neutral px-2 py-0.5">
                            {pulse.reportCount} 份报告
                          </span>
                        )}
                      </div>
                    )}

                    {/* 项目下挂的活跃/最近工单 */}
                    {projectTasks.length > 0 && (
                      <div className="space-y-1.5 pt-1 border-t border-[var(--gs-hairline)] min-w-0">
                        {projectTasks.slice(0, 5).map((task) => {
                          const taskSignal = resolveWorkerJobSignal(task.status, {
                            unreadCompletion:
                              isCompletedJobUnread?.(task.projectId, task) ?? false,
                          });
                          const statusLabel = getWorkerStatusLabel(task.status);
                          return (
                            <div
                              key={task.id}
                              className="gs-list-item w-full min-w-0 overflow-hidden flex items-center gap-1.5 rounded-xl border border-[var(--gs-border)] px-2.5 py-2 hover:border-[var(--gs-border-strong)] transition"
                            >
                              <button
                                type="button"
                                data-testid={`global-board-task-${task.id}`}
                                title="点击查看任务状态与报告"
                                onClick={() => inspectTask(task)}
                                className="min-w-0 flex-1 flex items-start justify-between gap-2 text-left"
                              >
                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <StatusSignalIndicator
                                      signal={taskSignal}
                                      showQuietIcon
                                    />
                                    <span className="text-xs font-medium text-[var(--gs-text)] truncate">
                                      {task.title}
                                    </span>
                                    {task.originScope === "studio_global" && (
                                      <span className="gs-badge gs-badge-neutral px-1.5 py-0 text-[11px] shrink-0">
                                        通用调度
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] gs-text-muted min-w-0 max-w-full">
                                    <span
                                      title={task.roleLabel}
                                      className="min-w-0 max-w-[140px] truncate"
                                    >
                                      {task.roleLabel}
                                    </span>
                                    <span>·</span>
                                    <span className="shrink-0">{statusLabel}</span>
                                    {(task.assigneeDisplayName || task.ownerDisplayName) && (
                                      <span className="shrink-0 rounded bg-[var(--gs-surface-subtle)] px-1.5 py-0 text-[11px]">
                                        {task.assigneeDisplayName || task.ownerDisplayName}
                                      </span>
                                    )}
                                    {task.dueAt && (
                                      <span className="shrink-0 tabular-nums text-[11px]">
                                        截止 {new Date(task.dueAt).getMonth() + 1}/
                                        {new Date(task.dueAt).getDate()}
                                      </span>
                                    )}
                                    {task.reportSummary && (
                                      <span className="min-w-0 max-w-full truncate text-[var(--gs-text-secondary)]">
                                        · {task.reportSummary}
                                      </span>
                                    )}
                                    {!task.reportSummary &&
                                      (task.blockedReason ||
                                        task.liveToolTitle ||
                                        task.resultSummary) && (
                                        <span className="min-w-0 max-w-full truncate">
                                          ·{" "}
                                          {task.blockedReason ||
                                            task.liveToolTitle ||
                                            task.resultSummary}
                                        </span>
                                      )}
                                  </div>
                                </div>
                                <span className="text-[11px] text-[var(--gs-text-secondary)] shrink-0 pt-0.5">
                                  {task.hasReport ? "报告" : "状态"}
                                </span>
                              </button>
                              <button
                                type="button"
                                data-testid={`global-board-task-chat-${task.id}`}
                                aria-label={`查看 ${task.title} 对话详情`}
                                title="查看对话详情（进入子 Worker 实时会话）"
                                onClick={() =>
                                  openWorkerLiveSession(task.id, {
                                    projectId: task.projectId,
                                    returnView: "overview",
                                  })
                                }
                                className="gs-btn-ghost inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border gs-text-muted transition hover:text-[var(--gs-text)]"
                              >
                                <StudioIcon name="message" size="xs" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {latestReport && projectTasks.length === 0 && (
                      <button
                        type="button"
                        onClick={() => inspectReport(latestReport)}
                        className="gs-list-item w-full min-w-0 overflow-hidden rounded-xl border border-[var(--gs-border)] px-2.5 py-2 text-left transition"
                      >
                        <div className="text-[11px] font-medium text-[var(--gs-text)] truncate">
                          最新报告：{latestReport.title}
                        </div>
                        <div className="text-[11px] gs-text-muted truncate mt-0.5">
                          {latestReport.executiveSummary}
                        </div>
                      </button>
                    )}
                  </div>

                  {/* 底部下钻与快速调度入口 */}
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--gs-hairline)] min-w-0">
                    <button
                      type="button"
                      data-testid={`global-project-dispatch-${pulse.projectId}`}
                      onClick={() => openGlobalChatWithProjects([pulse.projectId])}
                      className="gs-btn-ghost inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[12px] font-medium transition"
                    >
                      <span>@ 调度</span>
                    </button>
                    <button
                      type="button"
                      data-testid={`global-project-enter-${pulse.projectId}`}
                      onClick={() => {
                        markProjectOutcomeSeen?.(pulse.projectId);
                        openProjectChat(pulse.projectId, {
                          navigationMode: "drill",
                        });
                      }}
                      className="gs-btn-ghost inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[12px] font-medium text-[var(--gs-text)] transition"
                    >
                      <span>进入项目</span>
                      <StudioIcon name="arrow-up-right" size="xs" />
                    </button>
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      )}

      {/* 模式 2：跨项目四列看板 */}
      {mode === "kanban" && (
        <div className="space-y-3">
          <div
            data-testid="global-kanban-mobile-lane-filter"
            role="tablist"
            aria-label="移动端跨项目泳道筛选"
            className="gs-mobile-pill-rail flex md:hidden items-center gap-1.5 overflow-x-auto pb-0.5"
          >
            {(
              [
                { key: "all", label: "全部", count: tasks.length },
                ...KANBAN_LANES.map((lane) => ({
                  key: lane.key as MobileKanbanLaneFilter,
                  label: lane.label,
                  count: tasks.filter((t) => lane.statuses.includes(t.status))
                    .length,
                })),
              ] as const
            ).map((pill) => {
              const active = mobileKanbanLane === pill.key;
              return (
                <button
                  key={pill.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-active={active ? "true" : "false"}
                  onClick={() => setMobileKanbanLane(pill.key)}
                  className="gs-mobile-filter-pill inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs tabular-nums active:scale-95"
                >
                  <span>{pill.label}</span>
                  <span className="text-[11px] opacity-80">{pill.count}</span>
                </button>
              );
            })}
          </div>

          <div
            data-testid="global-board-kanban-columns"
            className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5 items-start"
          >
            {KANBAN_LANES.map((lane) => {
              const laneTasks = tasks.filter((t) =>
                lane.statuses.includes(t.status),
              );
              const hiddenOnMobile =
                mobileKanbanLane !== "all"
                  ? mobileKanbanLane !== lane.key
                  : tasks.length > 0 && laneTasks.length === 0;
              return (
                <div
                  key={lane.key}
                  data-testid={`global-kanban-lane-${lane.key}`}
                  style={{
                    background: lane.isDoneLane
                      ? "var(--gs-board-lane-done-bg)"
                      : "var(--gs-board-lane-bg)",
                    borderColor: "var(--gs-board-lane-border)",
                  }}
                  className={`rounded-2xl border p-3 space-y-2.5 min-h-[160px] min-w-0 ${
                    hiddenOnMobile ? "hidden md:block" : ""
                  }`}
                >
                <div className="flex items-center justify-between gap-2 px-1">
                  <span className="text-xs font-semibold text-[var(--gs-text)]">
                    {lane.label}
                  </span>
                  {laneTasks.length > 0 && (
                    <span className="gs-badge gs-badge-neutral px-1.5 py-0.5 text-[11px] tabular-nums">
                      {laneTasks.length}
                    </span>
                  )}
                </div>

                {laneTasks.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--gs-border)] px-3 py-6 text-center text-[11px] gs-text-muted">
                    暂无工单
                  </div>
                ) : (
                  <div className="space-y-2">
                    {laneTasks.map((task) => {
                      const taskSignal = resolveWorkerJobSignal(task.status, {
                        unreadCompletion:
                          isCompletedJobUnread?.(task.projectId, task) ?? false,
                      });
                      return (
                        <div
                          key={task.id}
                          role="button"
                          tabIndex={0}
                          data-testid={`global-kanban-card-${task.id}`}
                          title="点击查看任务状态与报告"
                          onClick={() => inspectTask(task)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              inspectTask(task);
                            }
                          }}
                          style={{
                            background: lane.isDoneLane
                              ? "var(--gs-board-card-done-bg)"
                              : "var(--gs-board-card-bg)",
                            borderColor: "var(--gs-board-card-border)",
                          }}
                          className="w-full min-w-0 cursor-pointer overflow-hidden rounded-xl border p-3 text-left space-y-1.5 hover:border-[var(--gs-border-strong)] transition"
                        >
                          <div className="flex items-center justify-between gap-1.5 min-w-0">
                            <span
                              title={task.projectName}
                              className="gs-badge gs-badge-neutral gs-badge-clamp px-2 py-0.5 text-[11px] font-medium truncate max-w-[140px]"
                            >
                              {task.projectName}
                            </span>
                            <span
                              title={task.roleLabel}
                              className="text-[11px] gs-text-muted min-w-0 max-w-[100px] truncate shrink-0"
                            >
                              {task.roleLabel}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 min-w-0">
                            <StatusSignalIndicator
                              signal={taskSignal}
                              showQuietIcon
                            />
                            <span className="min-w-0 flex-1 text-[12px] font-semibold text-[var(--gs-text)] line-clamp-2 break-words [overflow-wrap:anywhere]">
                              {task.title}
                            </span>
                          </div>
                          {(task.reportSummary ||
                            task.blockedReason ||
                            task.resultSummary) && (
                            <p className="text-[11px] gs-text-muted line-clamp-2 break-words [overflow-wrap:anywhere] leading-relaxed">
                              {task.reportSummary ||
                                task.blockedReason ||
                                task.resultSummary}
                            </p>
                          )}
                          <div className="flex items-center justify-between gap-2 text-[11px] gs-text-muted pt-0.5 min-w-0">
                            <span className="min-w-0 truncate">{task.effectiveModelLabel || task.agentId}</span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {task.hasReport && (
                                <span className="text-[var(--gs-text-secondary)] font-medium shrink-0">
                                  含任务报告
                                </span>
                              )}
                              <button
                                type="button"
                                data-testid={`global-kanban-card-chat-${task.id}`}
                                aria-label={`查看 ${task.title} 对话详情`}
                                title="查看对话详情（进入子 Worker 实时会话）"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openWorkerLiveSession(task.id, {
                                    projectId: task.projectId,
                                    returnView: "overview",
                                  });
                                }}
                                className="gs-btn-ghost inline-flex h-6 w-6 items-center justify-center rounded-md border gs-text-muted transition hover:text-[var(--gs-text)]"
                              >
                                <StudioIcon name="message" size="xs" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 模式 3：全工作室结构化任务报告汇总 */}
      {mode === "reports" && (
        <div
          data-testid="global-board-reports-list"
          className="space-y-3"
        >
          {reports.length === 0 ? (
            <div className="gs-card rounded-2xl border p-8 text-center text-xs gs-text-muted">
              暂无跨项目任务报告，任务结单后自动汇总于此。
            </div>
          ) : (
            reports.map((report) => (
              <div
                key={`${report.projectId}:${report.taskId}`}
                className="gs-card rounded-2xl border p-4 min-w-0 overflow-hidden flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <button
                  type="button"
                  data-testid={`global-report-preview-${report.taskId}`}
                  onClick={() => inspectReport(report)}
                  className="min-w-0 flex-1 text-left space-y-1.5 group"
                >
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span
                      title={report.projectName}
                      className="gs-badge gs-badge-neutral gs-badge-clamp max-w-[180px] px-2 py-0.5 text-[11px] font-semibold truncate"
                    >
                      {report.projectName}
                    </span>
                    {report.reportType && (
                      <span className="gs-badge gs-badge-neutral shrink-0 px-2 py-0.5 text-[11px]">
                        {getTaskReportTypeSpec(report.reportType).shortLabel}
                      </span>
                    )}
                    <span className="text-[11px] gs-text-muted max-w-[140px] truncate">
                      {report.roleLabel}
                    </span>
                    <span className="gs-badge gs-badge-neutral shrink-0 px-2 py-0.5 text-[11px] tabular-nums">
                      完整度 {report.completenessScore}/{report.completenessTotal}
                    </span>
                  </div>
                  <div className="min-w-0 max-w-full text-[13px] font-semibold text-[var(--gs-text)] group-hover:underline break-words [overflow-wrap:anywhere]">
                    {report.title}
                  </div>
                  <p className="text-xs leading-relaxed text-[var(--gs-text-secondary)] break-words [overflow-wrap:anywhere]">
                    {report.executiveSummary}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] gs-text-muted tabular-nums">
                    {report.decisionsCount > 0 && (
                      <span>{report.decisionsCount} 项决策</span>
                    )}
                    {report.technicalChoicesCount > 0 && (
                      <span>{report.technicalChoicesCount} 项技术选型</span>
                    )}
                    <span>更新于 {formatTimeShort(report.updatedAt)}</span>
                  </div>
                </button>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => openTaskReport(report.taskId, report.projectId)}
                    className="gs-btn-ghost inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition"
                  >
                    <span>进项目报告页</span>
                    <StudioIcon name="arrow-up-right" size="xs" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}
      </div>
    </div>
  );
}
