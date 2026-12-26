import { useMemo, useRef, useState } from "react";
import {
  evaluateDagTaskStaleness,
  evaluateWorkerJobStaleness,
  type WorkItem,
} from "@gamestudio/protocol";
import {
  buildMemberDisplayMap,
  buildMemberSelectOptions,
  resolveMemberDisplay,
} from "../../../../lib/member-display";
import { useOptionalRightDockActions } from "../../../../lib/right-dock";
import { useOptionalStudio } from "../../../../lib/store";
import { formatWorkItemKey } from "../../../../lib/v3/key-tasks";
import { useOptionalWorkspaceV3 } from "../../../../lib/v3/workspace-context";
import {
  clearAllBoardFilters,
  countActiveBoardFilters,
  requestBoardCreateWorkItem,
  setBoardDependencyOptions,
  setBoardExpandLinkedTickets,
  setBoardGanttOptions,
  setBoardLifecycleFilter,
  setBoardMemberFilter,
  setBoardMilestoneOnly,
  setBoardPhaseFilter,
  setBoardPriorityFilter,
  setBoardQuickFilterExact,
  setBoardSearchQuery,
  useBoardFilterState,
  useProjectOverviewData,
} from "../../../../lib/v3/use-project-overview-data";
import {
  setWorkCol2SelectedItemId,
  setWorkCol2SortBy,
  useWorkCol2State,
  type WorkCol2SortKey,
} from "../../../../lib/v3/work-col2-store";
import { StudioIcon } from "../../../icons";
import { BoardFilterPopover, type BoardFilterCounts } from "../../board/BoardFilterPopover";
import { IconActionButton } from "../../../ui/IconActionButton";
import { Menu, type MenuItem } from "../../../ui/Menu";
import { StatusDot } from "../../../ui/StatusDot";
import {
  ContextualMasterListShell,
  MasterListGroup,
} from "../ContextualMasterListShell";
import type { WorkCol2PanelProps } from "./types";
import "../../../../styles/work-detail-v5.css";

type WorkStatusGroupKey = "in_progress" | "needs_you" | "planned" | "blocked" | "done";
type QuickFocusKey = "all" | "needs_you" | "running" | "due_soon" | "unassigned" | "stale";

const WEEK_MS = 7 * 86_400_000;

const STATUS_GROUP_META: ReadonlyArray<{
  key: WorkStatusGroupKey;
  label: string;
  dotTone: "accent" | "info" | "warning" | "neutral" | "danger" | "success";
  defaultOpen: boolean;
}> = [
  { key: "planned", label: "待办", dotTone: "neutral", defaultOpen: true },
  { key: "in_progress", label: "进行中", dotTone: "info", defaultOpen: true },
  { key: "needs_you", label: "待我拍板", dotTone: "warning", defaultOpen: true },
  { key: "blocked", label: "阻塞/等待", dotTone: "danger", defaultOpen: true },
  { key: "done", label: "已完成", dotTone: "success", defaultOpen: false },
];

const SORT_LABELS: Record<WorkCol2SortKey, string> = {
  updated: "最近更新",
  priority: "优先级",
  due: "截止日期",
};

const PRIORITY_RANK: Record<string, number> = {
  p0: 0,
  p1: 1,
  p2: 2,
  p3: 3,
};

function mapWorkItemStatus(status: string): WorkStatusGroupKey {
  if (status === "in_progress") return "in_progress";
  if (status === "needs_you" || status === "review" || status === "waiting_review") {
    return "needs_you";
  }
  if (status === "blocked" || status === "waiting") return "blocked";
  if (status === "done" || status === "completed" || status === "canceled") return "done";
  return "planned";
}

function getPriorityMeta(priority?: string | null): { label: string; className: string } {
  const raw = (priority ?? "p2").toLowerCase();
  if (raw === "p0") {
    return {
      label: "P0",
      className: "font-semibold text-[var(--destructive,var(--gs-danger))]",
    };
  }
  if (raw === "p1") {
    return {
      label: "P1",
      className: "font-semibold text-[var(--priority-high,var(--gs-warning))]",
    };
  }
  if (raw === "p3") {
    return {
      label: "P3",
      className: "font-normal text-[var(--faint-foreground,var(--gs-text-subtle))]",
    };
  }
  return {
    label: "P2",
    className: "font-medium text-[var(--muted-foreground,var(--gs-text-muted))]",
  };
}

/**
 * Wave 2 T2: Col 2 Work Panel (IssueStudio-style 4-slot master list).
 * Clicking a work item row selects `selectedWorkItemId` for Col 3 without disturbing Col 4 RightDock (C3).
 */
export function WorkCol2Panel({ projectId, onCollapse }: WorkCol2PanelProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const rightDockActions = useOptionalRightDockActions();
  const safeProjectId = projectId ?? "";
  const overview = useProjectOverviewData(safeProjectId, { includeSecondary: false });
  const filterState = useBoardFilterState(safeProjectId);
  const workCol2State = useWorkCol2State(safeProjectId);

  const [filterPopoverOpen, setFilterPopoverOpen] = useState(false);
  const [assigneeMenuOpen, setAssigneeMenuOpen] = useState(false);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [doneGroupOpen, setDoneGroupOpen] = useState(false);

  const filterBtnRef = useRef<HTMLButtonElement | null>(null);
  const assigneeBtnRef = useRef<HTMLButtonElement | null>(null);
  const sortBtnRef = useRef<HTMLButtonElement | null>(null);

  const activeWorkItems = useMemo(
    () => (overview.workItems ?? []).filter((item) => item.archivedAt == null),
    [overview.workItems],
  );
  const jobs = overview.dispatchState?.jobs ?? [];
  const dagTasks = useMemo(
    () => (safeProjectId && studio ? (studio.dagByProject?.[safeProjectId]?.tasks ?? []) : []),
    [safeProjectId, studio],
  );

  const memberMap = useMemo(
    () =>
      buildMemberDisplayMap(
        [
          ...(overview.members ?? []),
          ...(studio?.members ?? []),
          ...activeWorkItems.flatMap((wi) => [wi.owner, wi.assignee]),
        ],
        {
          currentMemberId: studio?.currentMemberId ?? null,
          currentUserId: studio?.user?.id ?? null,
          currentUser: studio?.user ?? null,
        },
      ),
    [activeWorkItems, overview.members, studio?.currentMemberId, studio?.members, studio?.user],
  );

  const memberFilterOptions = useMemo(
    () => [
      { value: "all", label: "全部负责人" },
      { value: "mine", label: "我的任务" },
      { value: "unclaimed", label: "未认领" },
      ...buildMemberSelectOptions({
        members: overview.members ?? [],
        extraMembers: activeWorkItems.flatMap((wi) => [wi.owner, wi.assignee]),
        selectedMemberId:
          filterState.memberFilter !== "all" &&
          filterState.memberFilter !== "mine" &&
          filterState.memberFilter !== "unclaimed"
            ? filterState.memberFilter
            : null,
        currentMemberId: studio?.currentMemberId ?? null,
        currentUserId: studio?.user?.id ?? null,
        currentUser: studio?.user ?? null,
      }),
    ],
    [
      activeWorkItems,
      filterState.memberFilter,
      overview.members,
      studio?.currentMemberId,
      studio?.user,
    ],
  );

  const phaseOptions = useMemo(() => {
    const names = new Set<string>();
    for (const wi of activeWorkItems) {
      names.add(wi.phaseName?.trim() || "未分阶段");
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, "zh-CN"));
  }, [activeWorkItems]);

  const linkedTicketStatsByItemId = useMemo(() => {
    const map = new Map<string, { done: number; total: number }>();
    for (const job of jobs) {
      if (!job.itemId) continue;
      const cur = map.get(job.itemId) ?? { done: 0, total: 0 };
      cur.total += 1;
      if (job.status === "done") cur.done += 1;
      map.set(job.itemId, cur);
    }
    return map;
  }, [jobs]);

  const runningJobs = useMemo(
    () =>
      jobs.filter(
        (j) => j.status === "running" || j.status === "starting" || j.status === "needs_input",
      ),
    [jobs],
  );

  const resolveAssigneeShortName = (item: WorkItem): string => {
    if (!item.assignee && !item.assigneeMemberId) return "未指派";
    if (item.assigneeMemberId) {
      const resolved = resolveMemberDisplay(item.assigneeMemberId, memberMap, {
        preferredName: item.assignee?.displayName,
        kind: item.assignee?.kind,
        currentMemberId: studio?.currentMemberId ?? null,
      });
      if (!resolved.isUnknown && resolved.displayName) return resolved.displayName;
    }
    return item.assignee?.displayName?.trim() || "未指派";
  };

  const nowMs = Date.now();
  const sortBy = workCol2State.sortBy;

  const filteredWorkItems = useMemo(() => {
    const q = filterState.searchQuery.trim().toLowerCase();
    const curMemberId = studio?.currentMemberId ?? null;
    const filtered = activeWorkItems.filter((item) => {
      if (q) {
        const assigneeText = resolveAssigneeShortName(item);
        const hay = `${item.title} #${item.number ?? ""} WI-${item.number ?? ""} ${assigneeText} ${item.phaseName ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (
        filterState.lifecycleFilter === "active" &&
        (item.status === "done" || item.status === "canceled")
      ) {
        return false;
      }
      if (
        filterState.lifecycleFilter === "stale" &&
        !item.healthFlags?.includes("overdue")
      ) {
        return false;
      }
      if (filterState.priorityFilter !== "all" && item.priority !== filterState.priorityFilter) {
        return false;
      }
      if (
        filterState.phaseFilter !== "all" &&
        (item.phaseName?.trim() || "未分阶段") !== filterState.phaseFilter
      ) {
        return false;
      }
      if (filterState.milestoneOnly && !item.isMilestone) {
        return false;
      }
      if (filterState.quickFilter === "needs_you" && item.status !== "needs_you") {
        return false;
      }
      if (filterState.quickFilter === "running" && item.status !== "in_progress") {
        return false;
      }
      if (
        filterState.quickFilter === "due_soon" &&
        (item.status === "done" ||
          item.status === "canceled" ||
          item.dueAt == null ||
          item.dueAt > nowMs + WEEK_MS)
      ) {
        return false;
      }
      if (
        filterState.quickFilter === "unassigned" &&
        (item.status === "done" ||
          item.status === "canceled" ||
          item.assigneeMemberId != null)
      ) {
        return false;
      }
      if (filterState.memberFilter === "mine" && curMemberId) {
        if (item.assigneeMemberId !== curMemberId && item.ownerMemberId !== curMemberId) {
          return false;
        }
      } else if (filterState.memberFilter === "unclaimed") {
        if (item.assigneeMemberId !== null) return false;
      } else if (filterState.memberFilter !== "all") {
        if (
          item.assigneeMemberId !== filterState.memberFilter &&
          item.ownerMemberId !== filterState.memberFilter
        ) {
          return false;
        }
      }
      return true;
    });

    return filtered.slice().sort((a, b) => {
      if (sortBy === "priority") {
        const rankDiff = (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9);
        if (rankDiff !== 0) return rankDiff;
      } else if (sortBy === "due") {
        const dueA = a.dueAt ?? Number.POSITIVE_INFINITY;
        const dueB = b.dueAt ?? Number.POSITIVE_INFINITY;
        if (dueA !== dueB) return dueA - dueB;
      }
      return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
    });
  }, [
    activeWorkItems,
    filterState.lifecycleFilter,
    filterState.memberFilter,
    filterState.milestoneOnly,
    filterState.phaseFilter,
    filterState.priorityFilter,
    filterState.quickFilter,
    filterState.searchQuery,
    memberMap,
    nowMs,
    sortBy,
    studio?.currentMemberId,
  ]);

  const filterCounts = useMemo<BoardFilterCounts>(() => {
    const jobStatusById = new Map(jobs.map((j) => [j.id, j.status]));
    let staleJobs = 0;
    let staleDags = 0;
    for (const job of jobs) {
      if (evaluateWorkerJobStaleness(job, { nowMs, jobStatusById }).isStale) staleJobs += 1;
    }
    for (const task of dagTasks) {
      if (evaluateDagTaskStaleness(task, { nowMs }).isStale) staleDags += 1;
    }
    const staleItems = activeWorkItems.filter((w) => w.healthFlags?.includes("overdue")).length;
    const doneItems = activeWorkItems.filter(
      (w) => w.status === "done" || w.status === "canceled",
    ).length;
    return {
      total: activeWorkItems.length,
      matched: filteredWorkItems.length,
      active: Math.max(0, activeWorkItems.length - doneItems),
      stale: staleItems + staleJobs + staleDags,
      needsYou: overview.quickFilterCounts.needs_you,
      dueSoon: overview.quickFilterCounts.due_soon,
      running: overview.quickFilterCounts.running,
      unassigned: overview.quickFilterCounts.unassigned,
    };
  }, [
    activeWorkItems,
    dagTasks,
    filteredWorkItems.length,
    jobs,
    nowMs,
    overview.quickFilterCounts.due_soon,
    overview.quickFilterCounts.needs_you,
    overview.quickFilterCounts.running,
    overview.quickFilterCounts.unassigned,
  ]);

  const staleItemsCount = useMemo(
    () => activeWorkItems.filter((w) => w.healthFlags?.includes("overdue")).length,
    [activeWorkItems],
  );

  const grouped = useMemo(() => {
    const buckets: Record<WorkStatusGroupKey, WorkItem[]> = {
      in_progress: [],
      needs_you: [],
      planned: [],
      blocked: [],
      done: [],
    };
    for (const item of filteredWorkItems) {
      buckets[mapWorkItemStatus(item.status)].push(item);
    }
    return buckets;
  }, [filteredWorkItems]);

  const boardView = v3?.boardView ?? "overview";
  const selectedWorkItemId = v3?.selectedWorkItemId ?? workCol2State.selectedItemId ?? null;
  const activeFilterCount = countActiveBoardFilters(filterState, boardView);

  const activeFocusKey: QuickFocusKey =
    filterState.lifecycleFilter === "stale"
      ? "stale"
      : filterState.quickFilter !== "none"
        ? filterState.quickFilter
        : "all";

  const applyFocusFilter = (key: QuickFocusKey) => {
    if (!safeProjectId) return;
    if (key === "all") {
      setBoardQuickFilterExact(safeProjectId, "none");
      setBoardLifecycleFilter(safeProjectId, "all");
    } else if (key === "stale") {
      setBoardQuickFilterExact(safeProjectId, "none");
      setBoardLifecycleFilter(safeProjectId, "stale");
    } else {
      setBoardLifecycleFilter(safeProjectId, "all");
      setBoardQuickFilterExact(safeProjectId, key);
    }
  };

  const focusOptions: ReadonlyArray<{ key: QuickFocusKey; label: string; count?: number }> = [
    { key: "all", label: "全部" },
    { key: "needs_you", label: "待我拍板", count: overview.quickFilterCounts.needs_you },
    { key: "running", label: "运行中", count: overview.quickFilterCounts.running },
    { key: "due_soon", label: "本周截止", count: overview.quickFilterCounts.due_soon },
    { key: "unassigned", label: "未指派", count: overview.quickFilterCounts.unassigned },
    { key: "stale", label: "已过期", count: staleItemsCount },
  ];

  const assigneeLabel =
    memberFilterOptions.find((opt) => opt.value === filterState.memberFilter)?.label ??
    "全部负责人";

  const assigneeMenuItems: MenuItem[] = memberFilterOptions.map((opt) => ({
    id: opt.value,
    label: opt.label,
    checked: filterState.memberFilter === opt.value,
    testId: `col2-work-assignee-opt-${opt.value}`,
    onSelect: () => {
      if (safeProjectId) setBoardMemberFilter(safeProjectId, opt.value);
    },
  }));

  const sortMenuItems: MenuItem[] = (["updated", "priority", "due"] as const).map((key) => ({
    id: key,
    label: SORT_LABELS[key],
    checked: sortBy === key,
    testId: `col2-work-sort-opt-${key}`,
    onSelect: () => {
      if (safeProjectId) setWorkCol2SortBy(safeProjectId, key);
    },
  }));

  const handleSelectWorkItem = (itemId: string) => {
    // Strict C3: only updates Col 3 selection, NEVER touches Col 4 RightDock!
    v3?.setSelectedWorkItemId(itemId);
    if (safeProjectId) {
      setWorkCol2SelectedItemId(safeProjectId, itemId);
    }
    const inBoardSurface =
      studio?.activeTab === "chat" &&
      (studio.projectViewMode === "overview" || studio.projectViewMode === "board");
    if (safeProjectId && !inBoardSurface) {
      studio?.openProjectView?.(safeProjectId, "overview", {
        navigationMode: "peer",
      });
    }
  };

  return (
    <>
      <ContextualMasterListShell
        testId="col2-work-panel"
        title="工作项"
        count={filteredWorkItems.length}
        onCollapse={onCollapse}
        searchPlaceholder="搜索标题、编号或执行人…"
        searchValue={filterState.searchQuery}
        onSearchChange={(next) => {
          if (safeProjectId) setBoardSearchQuery(safeProjectId, next);
        }}
        headerActions={[
          {
            id: "create-work-item",
            icon: "plus",
            label: "新建工作项",
            testId: "col2-work-create-btn",
            disabled: !safeProjectId,
            onClick: () => {
              if (safeProjectId) requestBoardCreateWorkItem(safeProjectId);
            },
          },
        ]}
        headerActionsExtra={
          <IconActionButton
            ref={filterBtnRef}
            icon="list-filter"
            label="筛选工作项"
            tooltip="筛选工作项"
            testId="col2-work-filter-popover-btn"
            active={filterPopoverOpen || activeFilterCount > 0}
            dotTone={activeFilterCount > 0 ? "brand" : null}
            aria-haspopup="dialog"
            aria-expanded={filterPopoverOpen}
            disabled={!safeProjectId}
            onClick={() => setFilterPopoverOpen((v) => !v)}
          />
        }
        filterSlot={
          <>
            <button
              ref={assigneeBtnRef}
              type="button"
              data-testid="col2-work-assignee-filter"
              aria-haspopup="menu"
              aria-expanded={assigneeMenuOpen}
              onClick={() => setAssigneeMenuOpen((v) => !v)}
              className="inline-flex h-[24px] min-w-0 max-w-[132px] items-center gap-1 rounded-[6px] border-0 bg-transparent px-1 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
            >
              <span className="truncate">{assigneeLabel}</span>
              <StudioIcon name="chevron-down" size="xs" className="shrink-0 opacity-70" aria-hidden />
            </button>
            <Menu
              open={assigneeMenuOpen}
              items={assigneeMenuItems}
              onClose={() => setAssigneeMenuOpen(false)}
              anchorRef={assigneeBtnRef}
              ignoreOutsideRefs={[assigneeBtnRef]}
              align="start"
              minWidth={168}
              ariaLabel="按负责人筛选"
              testId="col2-work-assignee-menu"
            />
          </>
        }
        sortSlot={
          <>
            <button
              ref={sortBtnRef}
              type="button"
              data-testid="col2-work-sort-toggle"
              aria-haspopup="menu"
              aria-expanded={sortMenuOpen}
              onClick={() => setSortMenuOpen((v) => !v)}
              className="inline-flex h-[24px] shrink-0 items-center gap-1 rounded-[6px] border-0 bg-transparent px-1 text-[12px] text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
            >
              <span>{SORT_LABELS[sortBy]}</span>
              <StudioIcon name="arrow-down" size="xs" aria-hidden />
            </button>
            <Menu
              open={sortMenuOpen}
              items={sortMenuItems}
              onClose={() => setSortMenuOpen(false)}
              anchorRef={sortBtnRef}
              ignoreOutsideRefs={[sortBtnRef]}
              align="end"
              minWidth={140}
              ariaLabel="排序工作项"
              testId="col2-work-sort-menu"
            />
          </>
        }
        subStripClassName="py-1"
        subStripSlot={
          <div className="flex flex-col gap-1.5">
            {/* Compact milestone progress strip + expandLinkedTickets chevron toggle */}
            <div data-testid="col2-work-milestone-strip" className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <span className="truncate text-[11px] font-medium leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                    {overview.milestone.title}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <span
                    title={`里程碑下已完成 ${overview.milestone.doneCount}/${overview.milestone.totalCount} 项，各子项加权均进度 ${overview.milestone.progressPct}%（页头计数含全部工作项）`}
                    className="font-mono text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]"
                  >
                    {overview.milestone.doneCount}/{overview.milestone.totalCount} 完成 · 均进度{" "}
                    {overview.milestone.progressPct}%
                  </span>
                  <IconActionButton
                    icon={filterState.expandLinkedTickets ? "chevron-down" : "chevron-right"}
                    size="sm"
                    label={filterState.expandLinkedTickets ? "收起底层执行工单" : "展开底层执行工单"}
                    tooltip={
                      filterState.expandLinkedTickets
                        ? "已展开底层执行工单（点击收起）"
                        : "展开底层执行工单"
                    }
                    tooltipPlacement="bottom"
                    testId="col2-work-expand-tickets-toggle"
                    active={filterState.expandLinkedTickets}
                    dotTone={filterState.expandLinkedTickets ? "brand" : null}
                    disabled={!safeProjectId}
                    onClick={() => {
                      if (safeProjectId) {
                        setBoardExpandLinkedTickets(
                          safeProjectId,
                          !filterState.expandLinkedTickets,
                        );
                      }
                    }}
                  />
                </div>
              </div>
              <div
                className="gs-work-col2-milestone-track"
                role="progressbar"
                aria-label="当前里程碑进度"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={overview.milestone.progressPct}
              >
                <div
                  className="gs-work-col2-milestone-fill"
                  style={{ width: `${Math.max(0, Math.min(100, overview.milestone.progressPct))}%` }}
                />
              </div>
            </div>

            {/* 6 quick focus filters (compact, zero pill wall, hide 0 counts) */}
            <div
              data-testid="col2-work-focus-filters"
              role="group"
              aria-label="工作项快捷聚焦"
              className="flex flex-wrap items-center gap-0.5"
            >
              {focusOptions.map((opt) => {
                const isActive = activeFocusKey === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    data-testid={`col2-work-focus-${opt.key}`}
                    data-active={isActive ? "true" : "false"}
                    aria-pressed={isActive}
                    onClick={() => applyFocusFilter(opt.key)}
                    className="gs-work-col2-focus-btn"
                  >
                    <span>{opt.label}</span>
                    {typeof opt.count === "number" && opt.count > 0 ? (
                      <span className="font-mono text-[11px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                        {opt.count}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        }
      >
        {/* Running workers quick-jump */}
        {runningJobs.length > 0 ? (
          <MasterListGroup
            label="运行中 Worker"
            count={runningJobs.length}
            dotTone="accent"
            defaultOpen={true}
            testId="col2-work-running-workers"
          >
            {runningJobs.map((job) => (
              <div
                key={job.id}
                data-testid={`col2-work-running-worker-${job.id}`}
                className="flex items-center gap-1 rounded-[8px] px-1.5 py-1 transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
              >
                <button
                  type="button"
                  onClick={() => {
                    if (!safeProjectId) return;
                    studio?.openWorkerLiveSession?.(job.id, {
                      projectId: safeProjectId,
                      returnView: "overview",
                    });
                  }}
                  className="flex min-w-0 flex-1 items-center gap-2 border-0 bg-transparent px-1 py-0.5 text-left"
                >
                  <StatusDot tone="accent" size={6} pulse />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12px] font-medium leading-4 text-[var(--foreground,var(--gs-text-strong))]">
                      {job.taskTitle}
                    </span>
                    <span className="block truncate text-[11px] leading-[15px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                      {job.roleLabel || "执行工单"}
                    </span>
                  </span>
                </button>
                <IconActionButton
                  icon="panel-right-open"
                  size="sm"
                  label="在右侧栏查看会话"
                  tooltip="在右侧栏查看会话"
                  testId={`col2-work-worker-dock-${job.id}`}
                  onClick={() => {
                    if (!safeProjectId) return;
                    rightDockActions?.openRightDockPane({
                      kind: "worker_session",
                      payload: { projectId: safeProjectId, jobId: job.id },
                    });
                  }}
                />
              </div>
            ))}
          </MasterListGroup>
        ) : null}

        {/* 5 status groups (已完成 collapsed by default, unified check-circle icon) */}
        {STATUS_GROUP_META.map((group) => {
          const items = grouped[group.key];
          const renderItems = () =>
            items.length === 0 ? (
              <div className="px-2.5 py-1 text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                暂无条目
              </div>
            ) : (
              items.map((item) => {
                const isActive = selectedWorkItemId === item.id;
                const prio = getPriorityMeta(item.priority);
                const assigneeShort = resolveAssigneeShortName(item);
                const linkedStats = linkedTicketStatsByItemId.get(item.id);
                const subTotal =
                  (item.checklistTotal ?? 0) > 0
                    ? (item.checklistTotal ?? 0)
                    : (linkedStats?.total ?? 0) > 0
                      ? (linkedStats?.total ?? 0)
                      : (item.childCount ?? 0);
                const subDone =
                  (item.checklistTotal ?? 0) > 0
                    ? (item.checklistDone ?? 0)
                    : (linkedStats?.total ?? 0) > 0
                      ? (linkedStats?.done ?? 0)
                      : 0;

                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`col2-work-item-${item.id}`}
                    data-active={isActive ? "true" : "false"}
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => handleSelectWorkItem(item.id)}
                    className="gs-v5-master-row flex w-full flex-col items-stretch overflow-hidden gap-1 rounded-[8px] px-2.5 py-2 text-left transition-colors"
                  >
                    <span className="line-clamp-2 block text-[13px] leading-[18px] break-words">
                      {item.title}
                    </span>
                    <span className="flex min-w-0 items-center justify-between gap-1.5 text-[11px] leading-[15px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                      <span className="flex min-w-0 flex-1 items-center gap-1.5">
                        <span className={`shrink-0 font-mono tabular-nums ${prio.className}`}>
                          {prio.label}
                        </span>
                        <span className="shrink-0 font-mono tabular-nums">
                          {formatWorkItemKey(item)}
                        </span>
                        {item.isMilestone ? (
                          <span
                            title="里程碑"
                            className="shrink-0 text-[11px] leading-[15px] text-[var(--brand,var(--gs-accent-text))]"
                          >
                            ◆
                          </span>
                        ) : null}
                        <span className="min-w-0 truncate text-[var(--muted-foreground,var(--gs-text-muted))]">
                          {assigneeShort}
                        </span>
                      </span>
                      {subTotal > 0 ? (
                        <span
                          data-testid={`col2-work-item-subcount-${item.id}`}
                          className="inline-flex shrink-0 items-center gap-0.5 font-mono tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]"
                        >
                          <StudioIcon name="git-branch" size="xs" aria-hidden />
                          <span>
                            {subDone}/{subTotal}
                          </span>
                        </span>
                      ) : null}
                    </span>
                  </button>
                );
              })
            );

          if (group.key === "done") {
            return (
              <section key={group.key} data-testid="col2-work-group-done" className="flex flex-col gap-0.5">
                <div className="gs-v5-master-group-head flex h-[28px] items-center justify-between gap-1 px-1.5">
                  <button
                    type="button"
                    aria-expanded={doneGroupOpen}
                    onClick={() => setDoneGroupOpen((v) => !v)}
                    className="inline-flex min-w-0 flex-1 items-center gap-1.5 border-0 bg-transparent text-left text-[12px] font-medium text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)]"
                  >
                    <StudioIcon
                      name={doneGroupOpen ? "chevron-down" : "chevron-right"}
                      size="xs"
                      className="shrink-0 text-[var(--faint-foreground)]"
                    />
                    <StudioIcon
                      name="check-circle"
                      size="xs"
                      className="shrink-0 text-[var(--muted-foreground,var(--gs-text-muted))]"
                      aria-hidden
                    />
                    <span className="truncate">{group.label}</span>
                    <span className="shrink-0 font-mono text-[11px] font-normal tabular-nums text-[var(--faint-foreground)]">
                      {items.length}
                    </span>
                  </button>
                </div>
                {doneGroupOpen ? <div className="flex flex-col gap-0.5">{renderItems()}</div> : null}
              </section>
            );
          }

          return (
            <MasterListGroup
              key={group.key}
              label={group.label}
              count={items.length}
              dotTone={group.dotTone}
              defaultOpen={group.defaultOpen}
              testId={`col2-work-group-${group.key}`}
            >
              {renderItems()}
            </MasterListGroup>
          );
        })}
      </ContextualMasterListShell>

      <BoardFilterPopover
        open={filterPopoverOpen}
        anchorRef={filterBtnRef}
        onClose={() => setFilterPopoverOpen(false)}
        boardView={boardView}
        showWorkItemViews={true}
        filterState={filterState}
        counts={filterCounts}
        memberOptions={memberFilterOptions}
        phaseOptions={phaseOptions}
        onSelectQuickFilter={(next) => {
          if (safeProjectId) setBoardQuickFilterExact(safeProjectId, next);
        }}
        onSelectLifecycleFilter={(next) => {
          if (safeProjectId) setBoardLifecycleFilter(safeProjectId, next);
        }}
        onSelectPriorityFilter={(next) => {
          if (safeProjectId) setBoardPriorityFilter(safeProjectId, next);
        }}
        onSelectMemberFilter={(next) => {
          if (safeProjectId) setBoardMemberFilter(safeProjectId, next);
        }}
        onSelectPhaseFilter={(next) => {
          if (safeProjectId) setBoardPhaseFilter(safeProjectId, next);
        }}
        onToggleMilestoneOnly={(next) => {
          if (safeProjectId) setBoardMilestoneOnly(safeProjectId, next);
        }}
        onToggleExpandLinkedTickets={(next) => {
          if (safeProjectId) setBoardExpandLinkedTickets(safeProjectId, next);
        }}
        onUpdateGanttOptions={(patch) => {
          if (safeProjectId) setBoardGanttOptions(safeProjectId, patch);
        }}
        onUpdateDependencyOptions={(patch) => {
          if (safeProjectId) setBoardDependencyOptions(safeProjectId, patch);
        }}
        onClearAll={() => {
          if (safeProjectId) clearAllBoardFilters(safeProjectId);
        }}
      />
    </>
  );
}
