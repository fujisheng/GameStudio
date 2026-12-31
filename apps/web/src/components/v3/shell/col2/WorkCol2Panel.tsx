import { useEffect, useMemo, useRef, useState } from "react";
import { computeEffectiveTaskProgress, type ExplorePlan, type WorkItem } from "@gamestudio/protocol";
import { api, type TaskReportRecord } from "../../../../lib/api";
import {
  buildMemberDisplayMap,
} from "../../../../lib/member-display";
import { useOptionalRightDockActions } from "../../../../lib/right-dock";
import { useOptionalStudio } from "../../../../lib/store";
import { formatWorkItemKey } from "../../../../lib/v3/key-tasks";
import { resolveWorkItemAssigneeDisplay } from "../../../../lib/work-item-assignee";
import { useOptionalWorkspaceV3 } from "../../../../lib/v3/workspace-context";
import { useScopedWorkItems } from "../../../../lib/v3/use-scoped-work-items";
import {
  setGlobalTaskTarget,
  setGlobalTasksProjectFilter,
  setGlobalTasksSearchQuery,
  useAllProjectsInlineState,
  type WorkspaceScope,
} from "../../../../lib/v3/workspace-scope";
import {
  clearAllBoardFilters,
  requestBoardCreateWorkItem,
  setBoardSearchQuery,
  useBoardFilterState,
  useProjectOverviewData,
} from "../../../../lib/v3/use-project-overview-data";
import {
  setWorkCol2SelectedItemId,
  setWorkCol2SortBy,
  setWorkCol2StatusFilter,
  setWorkDetailSubTab,
  useWorkCol2State,
  type WorkCol2SortKey,
  type WorkCol2StatusFilter,
  type WorkDetailSubTab,
} from "../../../../lib/v3/work-col2-store";
import { StudioIcon } from "../../../icons";
import { deriveWorkItemLifecycle } from "../../board/BoardKanbanView";
import { Menu, type MenuItem } from "../../../ui/Menu";
import { TaskStatusRingIcon } from "../../shared/TaskStatusRingIcon";
import {
  ContextualMasterListShell,
  MasterListGroup,
} from "../ContextualMasterListShell";
import type { WorkCol2PanelProps } from "./types";
import "../../../../styles/work-detail-v5.css";

type WorkLifecycleGroupKey = "executing" | "reviewing" | "backlog" | "completed";

const GROUP_META: ReadonlyArray<{
  key: WorkLifecycleGroupKey;
  label: string;
  dotTone: "accent" | "info" | "warning" | "neutral" | "danger" | "success";
  defaultOpen: boolean;
}> = [
  { key: "executing", label: "进行中", dotTone: "accent", defaultOpen: true },
  { key: "reviewing", label: "待审阅", dotTone: "info", defaultOpen: true },
  { key: "backlog", label: "待办", dotTone: "neutral", defaultOpen: true },
  { key: "completed", label: "已完成", dotTone: "success", defaultOpen: false },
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
 * v8 Col 2 Work Panel (strict 4-slot master list, #1 P0 single-dropdown cleanup):
 * - Slot 1 (44px): title + count + [+] + [◧] (duplicate filter icon removed)
 * - Slot 2 (32px): unique search box (WI-N / #N / title / assignee)
 * - Slot 3 (28px): 1 status dropdown (8 options) + 1 sort dropdown
 * - Slot 4: 4 lifecycle groups (进行中 / 待审阅 / 待办 / 折叠已完成) +
 *   bottom collapsible 个人会话产出 (with [汇总]) & 方案草案 (ExplorePlan).
 */
export function WorkCol2Panel({ projectId, scope, onCollapse }: WorkCol2PanelProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const rightDockActions = useOptionalRightDockActions();
  const inlineState = useAllProjectsInlineState();
  const effectiveScope: WorkspaceScope =
    scope ?? (v3?.isAllProjectsScope ? { kind: "all" } : { kind: "project", projectId: projectId ?? "" });
  const isAllScope = effectiveScope.kind === "all";
  const safeProjectId = isAllScope ? "" : (projectId ?? "");
  const projects = studio?.projects ?? [];
  const overview = useProjectOverviewData(safeProjectId, { includeSecondary: false });
  const scopedData = useScopedWorkItems(effectiveScope, projects, {
    enabled: isAllScope,
    includeDispatch: true,
    includeMembers: true,
  });
  const filterState = useBoardFilterState(safeProjectId);
  const workCol2State = useWorkCol2State(safeProjectId);

  const [globalStatusFilter, setGlobalStatusFilter] = useState<WorkCol2StatusFilter>("all");
  const [globalSortBy, setGlobalSortBy] = useState<WorkCol2SortKey>("updated");
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [doneGroupOpenOverride, setDoneGroupOpenOverride] = useState<boolean | null>(null);
  useEffect(() => {
    setDoneGroupOpenOverride(null);
  }, [isAllScope, safeProjectId]);
  const [unlinkedOpen, setUnlinkedOpen] = useState(false);
  const [plansOpen, setPlansOpen] = useState(false);
  const [expandedParentIds, setExpandedParentIds] = useState<Record<string, boolean>>({});
  const [unlinkedReports, setUnlinkedReports] = useState<TaskReportRecord[]>([]);
  const [draftPlans, setDraftPlans] = useState<ExplorePlan[]>([]);

  const projectBtnRef = useRef<HTMLButtonElement | null>(null);
  const statusBtnRef = useRef<HTMLButtonElement | null>(null);
  const sortBtnRef = useRef<HTMLButtonElement | null>(null);
  const lastAutoExpandedRef = useRef<string>("");
  const lastAutoExpandedPlanIdRef = useRef<string>("");

  const workItemsVersion = studio?.workItemsVersionByProject?.[safeProjectId] ?? 0;
  const dispatchVersion = studio?.dispatchVersionByProject?.[safeProjectId] ?? 0;

  // Fetch unlinked task reports & unexpanded ExplorePlan drafts (0 lost assets)
  useEffect(() => {
    if (!safeProjectId) {
      setUnlinkedReports([]);
      setDraftPlans([]);
      return;
    }
    let cancelled = false;
    const tasks: Promise<void>[] = [];
    if (typeof api.listProjectTaskReports === "function") {
      tasks.push(
        api
          .listProjectTaskReports(safeProjectId, { unlinkedOnly: true })
          .then((res) => {
            if (cancelled) return;
            const rows = Array.isArray(res?.reports) ? res.reports : [];
            setUnlinkedReports(rows.filter((r) => !r.workItemId));
          })
          .catch(() => {
            if (!cancelled) setUnlinkedReports([]);
          }),
      );
    }
    if (typeof api.getProjectHarnessState === "function") {
      tasks.push(
        api
          .getProjectHarnessState(safeProjectId)
          .then((res) => {
            if (cancelled) return;
            const plans = Array.isArray(res?.plans) ? res.plans : [];
            setDraftPlans(
              plans.filter(
                (p) =>
                  p.status === "exploring" || p.status === "ready" || p.status === "saved",
              ),
            );
          })
          .catch(() => {
            if (!cancelled) setDraftPlans([]);
          }),
      );
    }
    void Promise.allSettled(tasks);
    return () => {
      cancelled = true;
    };
  }, [dispatchVersion, safeProjectId, workItemsVersion]);

  const activeWorkItems = useMemo(() => {
    const raw = isAllScope ? scopedData.allWorkItems : (overview.workItems ?? []);
    return raw.filter((item) => item.archivedAt == null);
  }, [isAllScope, overview.workItems, scopedData.allWorkItems]);
  const jobs = isAllScope ? scopedData.allJobs : (overview.dispatchState?.jobs ?? []);

  const linkedJobsByItemId = useMemo(() => {
    const map = new Map<string, typeof jobs>();
    for (const job of jobs) {
      if (!job.itemId) continue;
      const arr = map.get(job.itemId) ?? [];
      arr.push(job);
      map.set(job.itemId, arr);
    }
    return map;
  }, [jobs]);

  const memberMap = useMemo(
    () =>
      buildMemberDisplayMap(
        [
          ...(isAllScope ? scopedData.allMembers : (overview.members ?? [])),
          ...(studio?.members ?? []),
          ...activeWorkItems.flatMap((wi) => [wi.owner, wi.assignee]),
        ],
        {
          currentMemberId: studio?.currentMemberId ?? null,
          currentUserId: studio?.user?.id ?? null,
          currentUser: studio?.user ?? null,
        },
      ),
    [
      activeWorkItems,
      isAllScope,
      overview.members,
      scopedData.allMembers,
      studio?.currentMemberId,
      studio?.members,
      studio?.user,
    ],
  );

  const resolveAssigneeShortName = (item: WorkItem): string => {
    const resolved = resolveWorkItemAssigneeDisplay(item, memberMap, {
      currentMemberId: studio?.currentMemberId ?? null,
    });
    return resolved.displayName;
  };

  const sortBy = isAllScope ? globalSortBy : workCol2State.sortBy;
  const statusFilter = isAllScope ? globalStatusFilter : workCol2State.statusFilter;
  const effectiveSearchQuery = isAllScope ? inlineState.tasksSearchQuery : filterState.searchQuery;
  const activeProjectFilter = isAllScope ? inlineState.tasksProjectFilter : "all";

  const statusFilterLabels: Record<WorkCol2StatusFilter, string> = {
    active: "全部进行中",
    all: "全部任务",
    backlog: "待办与方案",
    executing: "进行中",
    reviewing: "待审阅",
    exception: "阻塞与异常",
    completed: "已完成",
    unlinked_reports: `个人会话产出 (${unlinkedReports.length})`,
  };

  const filteredWorkItems = useMemo(() => {
    if (statusFilter === "unlinked_reports") return [] as WorkItem[];
    const q = effectiveSearchQuery.trim().toLowerCase();
    const curMemberId = studio?.currentMemberId ?? null;
    const filtered = activeWorkItems.filter((item) => {
      if (isAllScope && activeProjectFilter !== "all" && item.projectId !== activeProjectFilter) {
        return false;
      }
      const derived = deriveWorkItemLifecycle(item, linkedJobsByItemId.get(item.id));
      if (q) {
        const assigneeText = resolveAssigneeShortName(item);
        const projName = scopedData.projectNameById.get(item.projectId) ?? "";
        const hay = `${item.title} #${item.number ?? ""} WI-${item.number ?? ""} ${assigneeText} ${item.phaseName ?? ""} ${projName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (statusFilter === "active" && derived.stage === "completed") {
        return false;
      } else if (
        statusFilter === "backlog" &&
        derived.stage !== "backlog" &&
        derived.stage !== "planning"
      ) {
        return false;
      } else if (statusFilter === "executing" && derived.stage !== "executing") {
        return false;
      } else if (statusFilter === "reviewing" && derived.stage !== "reviewing") {
        return false;
      } else if (
        statusFilter === "exception" &&
        derived.exception !== "blocked" &&
        derived.exception !== "failed" &&
        !derived.needsYou &&
        !item.healthFlags?.includes("overdue")
      ) {
        return false;
      } else if (statusFilter === "completed" && derived.stage !== "completed") {
        return false;
      }

      // Sync shared Col 3 BoardFilterPopover criteria (single-project mode)
      if (!isAllScope) {
        if (
          filterState.lifecycleFilter === "active" &&
          derived.stage === "completed"
        ) {
          return false;
        }
        if (
          filterState.lifecycleFilter === "stale" &&
          !item.healthFlags?.includes("overdue")
        ) {
          return false;
        }
        if (filterState.stageFilter !== "all" && derived.stage !== filterState.stageFilter) {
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
    activeProjectFilter,
    activeWorkItems,
    effectiveSearchQuery,
    filterState.lifecycleFilter,
    filterState.memberFilter,
    filterState.milestoneOnly,
    filterState.phaseFilter,
    filterState.priorityFilter,
    filterState.stageFilter,
    isAllScope,
    linkedJobsByItemId,
    memberMap,
    scopedData.projectNameById,
    sortBy,
    statusFilter,
    studio?.currentMemberId,
  ]);

  const activeItemById = useMemo(() => {
    const map = new Map<string, WorkItem>();
    for (const item of activeWorkItems) {
      map.set(item.id, item);
    }
    return map;
  }, [activeWorkItems]);

  const { resolvedParentById, childrenByParentId } = useMemo(() => {
    const parentMap = new Map<string, string>();
    const childrenMap = new Map<string, WorkItem[]>();

    for (const item of activeWorkItems) {
      let candidateParentId: string | null = null;
      if (
        item.parentItemId &&
        item.parentItemId !== item.id &&
        activeItemById.has(item.parentItemId)
      ) {
        candidateParentId = item.parentItemId;
      } else if (
        !item.parentItemId &&
        item.milestoneId &&
        item.milestoneId !== item.id &&
        activeItemById.get(item.milestoneId)?.isMilestone
      ) {
        candidateParentId = item.milestoneId;
      }
      if (!candidateParentId) continue;
      // Guard against 2-node cycles and cross-project mismatches
      const parentItem = activeItemById.get(candidateParentId);
      if (!parentItem || parentItem.projectId !== item.projectId) continue;
      if (parentItem.parentItemId === item.id) continue;
      parentMap.set(item.id, candidateParentId);
      const list = childrenMap.get(candidateParentId) ?? [];
      list.push(item);
      childrenMap.set(candidateParentId, list);
    }

    return { resolvedParentById: parentMap, childrenByParentId: childrenMap };
  }, [activeItemById, activeWorkItems]);

  const mergedTicketsByItemId = useMemo(() => {
    const map = new Map<
      string,
      Array<{ id: string; title: string; status: string; roleLabel: string }>
    >();
    for (const item of activeWorkItems) {
      const byTicketId = new Map<
        string,
        { id: string; title: string; status: string; roleLabel: string }
      >();
      for (const job of linkedJobsByItemId.get(item.id) ?? []) {
        byTicketId.set(job.id, {
          id: job.id,
          title: job.taskTitle,
          status: job.status,
          roleLabel: job.roleLabel || "执行工单",
        });
      }
      for (const ticket of item.linkedTickets ?? []) {
        if (!byTicketId.has(ticket.id)) {
          byTicketId.set(ticket.id, {
            id: ticket.id,
            title: ticket.title,
            status: ticket.status,
            roleLabel: ticket.roleLabel || "执行工单",
          });
        }
      }
      if (byTicketId.size > 0) {
        map.set(item.id, Array.from(byTicketId.values()));
      }
    }
    return map;
  }, [activeWorkItems, linkedJobsByItemId]);

  const grouped = useMemo(() => {
    const buckets: Record<WorkLifecycleGroupKey, WorkItem[]> = {
      executing: [],
      reviewing: [],
      backlog: [],
      completed: [],
    };
    const filteredIdSet = new Set(filteredWorkItems.map((i) => i.id));
    for (const item of filteredWorkItems) {
      const resolvedParent = resolvedParentById.get(item.id);
      // Omit child from top level only when its parent is also visible in filteredWorkItems
      if (resolvedParent && filteredIdSet.has(resolvedParent)) continue;
      const derived = deriveWorkItemLifecycle(item, linkedJobsByItemId.get(item.id));
      if (
        derived.stage === "executing" ||
        (derived.stage === "planning" && item.status === "in_progress")
      ) {
        buckets.executing.push(item);
      } else if (derived.stage === "reviewing") buckets.reviewing.push(item);
      else if (derived.stage === "completed") buckets.completed.push(item);
      else buckets.backlog.push(item);
    }
    return buckets;
  }, [filteredWorkItems, linkedJobsByItemId, resolvedParentById]);

  const hasActiveGroupedItems =
    grouped.executing.length > 0 ||
    grouped.reviewing.length > 0 ||
    grouped.backlog.length > 0;
  const effectiveDoneGroupOpen =
    doneGroupOpenOverride !== null
      ? doneGroupOpenOverride
      : statusFilter === "completed" ||
        (!hasActiveGroupedItems && grouped.completed.length > 0);

  const filteredUnlinkedReports = useMemo(() => {
    const q = filterState.searchQuery.trim().toLowerCase();
    if (!q) return unlinkedReports;
    return unlinkedReports.filter((r) =>
      `${r.title} ${r.taskId} ${r.roleLabel ?? ""}`.toLowerCase().includes(q),
    );
  }, [filterState.searchQuery, unlinkedReports]);

  const filteredDraftPlans = useMemo(() => {
    const q = filterState.searchQuery.trim().toLowerCase();
    if (!q) return draftPlans;
    return draftPlans.filter((p) =>
      `${p.title} ${p.summary ?? ""}`.toLowerCase().includes(q),
    );
  }, [draftPlans, filterState.searchQuery]);

  const standaloneWorkView = v3?.standaloneWorkView ?? null;
  const selectedStandaloneReportId = v3?.selectedStandaloneReportId ?? null;
  const activeCreativePlanId =
    standaloneWorkView === "creative_plan"
      ? (studio?.selectedCreativePlanId ?? null)
      : null;
  const selectedWorkItemId =
    selectedStandaloneReportId || standaloneWorkView
      ? null
      : isAllScope
        ? (inlineState.taskTarget?.itemId ?? null)
        : (v3?.selectedWorkItemId ?? workCol2State.selectedItemId ?? null);

  // Auto-expand 方案草案 once when a creative plan becomes active (respects manual collapse afterward)
  useEffect(() => {
    if (!activeCreativePlanId) {
      lastAutoExpandedPlanIdRef.current = "";
      return;
    }
    if (lastAutoExpandedPlanIdRef.current === activeCreativePlanId) return;
    lastAutoExpandedPlanIdRef.current = activeCreativePlanId;
    setPlansOpen(true);
  }, [activeCreativePlanId]);

  // Auto-expand parent row once when a child WorkItem becomes selected (respects manual collapse afterward)
  useEffect(() => {
    if (!selectedWorkItemId) {
      lastAutoExpandedRef.current = "";
      return;
    }
    const parentId = resolvedParentById.get(selectedWorkItemId);
    if (!parentId) return;
    const autoKey = `${selectedWorkItemId}->${parentId}`;
    if (lastAutoExpandedRef.current === autoKey) return;
    lastAutoExpandedRef.current = autoKey;
    setExpandedParentIds((prev) => (prev[parentId] ? prev : { ...prev, [parentId]: true }));
  }, [resolvedParentById, selectedWorkItemId]);

  const statusMenuItems: MenuItem[] = (
    isAllScope
      ? (["all", "active", "backlog", "executing", "reviewing", "exception", "completed"] as const)
      : ([
          "all",
          "active",
          "backlog",
          "executing",
          "reviewing",
          "exception",
          "completed",
          "unlinked_reports",
        ] as const)
  ).map((key) => ({
    id: key,
    label: statusFilterLabels[key],
    checked: statusFilter === key,
    dividerBefore: key === "unlinked_reports",
    testId: `col2-work-status-opt-${key}`,
    onSelect: () => {
      if (isAllScope) {
        setGlobalStatusFilter(key);
        if (key === "completed" || key === "all") setDoneGroupOpenOverride(true);
        return;
      }
      if (!safeProjectId) return;
      setWorkCol2StatusFilter(safeProjectId, key);
      if (key === "completed" || key === "all") setDoneGroupOpenOverride(true);
      if (key === "unlinked_reports") setUnlinkedOpen(true);
    },
  }));

  const projectMenuItems: MenuItem[] = [
    {
      id: "all",
      label: "全部项目",
      checked: activeProjectFilter === "all",
      testId: "col2-global-tasks-project-opt-all",
      onSelect: () => {
        setGlobalTasksProjectFilter("all");
        setProjectMenuOpen(false);
      },
    },
    ...projects.map((p) => ({
      id: p.id,
      label: p.name,
      checked: activeProjectFilter === p.id,
      testId: `col2-global-tasks-project-opt-${p.id}`,
      onSelect: () => {
        setGlobalTasksProjectFilter(p.id);
        setProjectMenuOpen(false);
      },
    })),
  ];

  const activeProjectFilterLabel =
    activeProjectFilter === "all"
      ? "全部项目"
      : (scopedData.projectNameById.get(activeProjectFilter) ?? "项目");

  const sortMenuItems: MenuItem[] = (["updated", "priority", "due"] as const).map((key) => ({
    id: key,
    label: SORT_LABELS[key],
    checked: sortBy === key,
    testId: `col2-work-sort-opt-${key}`,
    onSelect: () => {
      if (isAllScope) {
        setGlobalSortBy(key);
      } else if (safeProjectId) {
        setWorkCol2SortBy(safeProjectId, key);
      }
    },
  }));

  const handleSelectWorkItem = (
    itemId: string,
    openInDock = false,
    subTab?: WorkDetailSubTab,
    itemProjectId?: string,
  ) => {
    const resolvedPid =
      itemProjectId ||
      activeItemById.get(itemId)?.projectId ||
      safeProjectId;
    if (openInDock) {
      rightDockActions?.openRightDockPane({
        kind: "work_item",
        payload: { projectId: resolvedPid, itemId },
      });
      return;
    }
    if (isAllScope) {
      v3?.setSelectedStandaloneReportId?.(null);
      v3?.setStandaloneWorkView?.(null);
      v3?.setSelectedWorkItemId(itemId);
      setGlobalTaskTarget({
        projectId: resolvedPid,
        itemId,
        subTab: subTab ?? undefined,
      });
      if (resolvedPid) {
        setWorkCol2SelectedItemId(resolvedPid, itemId);
        if (subTab) {
          setWorkDetailSubTab(resolvedPid, itemId, subTab);
          v3?.setSelectedWorkDetailSubTab?.(subTab);
        }
      }
      if (v3?.activeDomain === "board" && v3?.enterProjectTasks && resolvedPid) {
        v3.enterProjectTasks(resolvedPid, {
          navigationMode: "peer",
          itemId,
          subTab: subTab ?? null,
        });
      }
      return;
    }
    if (v3?.activeDomain === "board" && v3?.enterProjectTasks && safeProjectId) {
      v3.enterProjectTasks(safeProjectId, {
        navigationMode: "peer",
        itemId,
        subTab: subTab ?? null,
      });
      return;
    }
    // Strict C3: main click opens Col 3 detail without disturbing Col 4 RightDock
    v3?.setSelectedStandaloneReportId?.(null);
    v3?.setStandaloneWorkView?.(null);
    v3?.setSelectedWorkItemId(itemId);
    if (safeProjectId) {
      setWorkCol2SelectedItemId(safeProjectId, itemId);
      if (subTab) {
        setWorkDetailSubTab(safeProjectId, itemId, subTab);
        v3?.setSelectedWorkDetailSubTab?.(subTab);
      }
    }
    const inBoardSurface =
      studio?.activeTab === "chat" &&
      (studio.projectViewMode === "overview" || studio.projectViewMode === "board");
    if (safeProjectId && !inBoardSurface) {
      studio?.openProjectView?.(safeProjectId, "board", {
        navigationMode: "peer",
      });
    }
  };

  const toggleParentExpanded = (parentId: string) => {
    setExpandedParentIds((prev) => ({ ...prev, [parentId]: !prev[parentId] }));
  };

  const visibleGroups = GROUP_META.filter((group) => {
    if (statusFilter === "unlinked_reports") return false;
    if (statusFilter === "active" && group.key === "completed") return false;
    if (statusFilter === "backlog" && group.key !== "backlog") return false;
    if (statusFilter === "executing" && group.key !== "executing") return false;
    if (statusFilter === "reviewing" && group.key !== "reviewing") return false;
    if (statusFilter === "completed" && group.key !== "completed") return false;
    return grouped[group.key].length > 0;
  });

  const showUnlinkedSection = filteredUnlinkedReports.length > 0;
  const showDraftPlansSection =
    statusFilter !== "unlinked_reports" && filteredDraftPlans.length > 0;
  const hasAnyContent =
    visibleGroups.length > 0 || showUnlinkedSection || showDraftPlansSection;

  const hasActiveSearchOrFilters = isAllScope
    ? Boolean(effectiveSearchQuery.trim()) || activeProjectFilter !== "all" || statusFilter !== "all"
    : Boolean(filterState.searchQuery.trim()) ||
      statusFilter !== "all" ||
      filterState.lifecycleFilter !== "all" ||
      filterState.stageFilter !== "all" ||
      filterState.priorityFilter !== "all" ||
      filterState.phaseFilter !== "all" ||
      filterState.memberFilter !== "all" ||
      filterState.milestoneOnly;

  const handleResetEmptyFilters = () => {
    if (isAllScope) {
      setGlobalTasksSearchQuery("");
      setGlobalTasksProjectFilter("all");
      setGlobalStatusFilter("all");
      return;
    }
    if (!safeProjectId) return;
    setBoardSearchQuery(safeProjectId, "");
    clearAllBoardFilters(safeProjectId);
    setWorkCol2StatusFilter(safeProjectId, "all");
  };

  const createTargetProjectId = isAllScope
    ? (activeProjectFilter !== "all" ? activeProjectFilter : (projects[0]?.id ?? ""))
    : safeProjectId;

  const visibleGroupedCount = visibleGroups.reduce(
    (sum, group) => sum + grouped[group.key].length,
    0,
  );

  return (
    <ContextualMasterListShell
      testId={isAllScope ? "col2-global-tasks-panel" : "col2-work-panel"}
      title={isAllScope ? "跨项目任务" : "全部任务"}
      count={
        statusFilter === "unlinked_reports"
          ? filteredUnlinkedReports.length
          : visibleGroupedCount
      }
      onCollapse={onCollapse}
      searchPlaceholder={
        isAllScope
          ? "搜索任务、项目、WI-编号或执行人…"
          : "搜索标题、WI-编号或执行人…"
      }
      searchValue={effectiveSearchQuery}
      onSearchChange={(next) => {
        if (isAllScope) {
          setGlobalTasksSearchQuery(next);
        } else if (safeProjectId) {
          setBoardSearchQuery(safeProjectId, next);
        }
      }}
      headerActions={[
        {
          id: "create-work-item",
          icon: "plus",
          label: "新建工作项",
          testId: "col2-work-create-btn",
          disabled: !createTargetProjectId,
          onClick: () => {
            if (createTargetProjectId) requestBoardCreateWorkItem(createTargetProjectId);
          },
        },
      ]}
      filterSlot={
        <div className="flex min-w-0 items-center gap-0.5">
          {isAllScope ? (
            <>
              <button
                ref={projectBtnRef}
                type="button"
                data-testid="col2-global-tasks-project-filter"
                aria-haspopup="menu"
                aria-expanded={projectMenuOpen}
                onClick={() => setProjectMenuOpen((v) => !v)}
                className="inline-flex h-[24px] min-w-0 max-w-[92px] items-center gap-0.5 rounded-[6px] border-0 bg-transparent px-1 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
              >
                <span className="truncate">{activeProjectFilterLabel}</span>
                <StudioIcon name="chevron-down" size="xs" className="shrink-0 opacity-70" aria-hidden />
              </button>
              <Menu
                open={projectMenuOpen}
                items={projectMenuItems}
                onClose={() => setProjectMenuOpen(false)}
                anchorRef={projectBtnRef}
                ignoreOutsideRefs={[projectBtnRef]}
                align="start"
                minWidth={172}
                ariaLabel="按项目筛选任务"
                testId="col2-global-tasks-project-menu"
              />
            </>
          ) : null}
          <button
            ref={statusBtnRef}
            type="button"
            data-testid="col2-work-status-filter"
            aria-haspopup="menu"
            aria-expanded={statusMenuOpen}
            onClick={() => setStatusMenuOpen((v) => !v)}
            className={`inline-flex h-[24px] min-w-0 ${
              isAllScope ? "max-w-[84px]" : "max-w-[144px]"
            } items-center gap-0.5 rounded-[6px] border-0 bg-transparent px-1 text-[12px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]`}
          >
            <span className="truncate">{statusFilterLabels[statusFilter]}</span>
            <StudioIcon name="chevron-down" size="xs" className="shrink-0 opacity-70" aria-hidden />
          </button>
          <Menu
            open={statusMenuOpen}
            items={statusMenuItems}
            onClose={() => setStatusMenuOpen(false)}
            anchorRef={statusBtnRef}
            ignoreOutsideRefs={[statusBtnRef]}
            align="start"
            minWidth={184}
            ariaLabel="按任务阶段筛选"
            testId="col2-work-status-menu"
          />
        </div>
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
    >
      {/* Empty state (zero empty group headers rendered) */}
      {!hasAnyContent ? (
        <div
          data-testid="col2-work-empty"
          className="flex flex-1 flex-col items-center justify-center gap-2 px-4 pb-20 pt-8 text-center"
        >
          <span
            aria-hidden="true"
            className="inline-flex h-8 w-8 items-center justify-center rounded-[10px] bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-muted))]"
          >
            <StudioIcon
              name={
                statusFilter === "unlinked_reports"
                  ? "file-text"
                  : activeWorkItems.length === 0
                    ? "layers"
                    : "filter"
              }
              size="sm"
            />
          </span>
          <div className="text-[13px] font-semibold leading-[18px] text-[var(--foreground,var(--gs-text-strong))]">
            {statusFilter === "unlinked_reports"
              ? "暂无个人会话产出"
              : activeWorkItems.length === 0
                ? "暂无任务"
                : statusFilter === "active" && !hasActiveSearchOrFilters
                  ? "暂无进行中任务"
                  : "无匹配任务"}
          </div>
          <p className="max-w-[200px] text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
            {statusFilter === "unlinked_reports"
              ? "通过顶部「我的会话」发起的自由会话报告会汇总于此"
              : activeWorkItems.length === 0
                ? "新建任务或在对话中下发需求"
                : "调整筛选条件或清空搜索"}
          </p>
          {statusFilter === "unlinked_reports" ? (
            <button
              type="button"
              data-testid="col2-work-empty-reset-btn"
              onClick={handleResetEmptyFilters}
              className="mt-1 inline-flex h-[28px] items-center gap-1 rounded-[6px] border-0 bg-transparent px-2.5 text-[12px] font-medium leading-4 text-[var(--foreground,var(--gs-text-strong))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            >
              <span>查看任务</span>
            </button>
          ) : activeWorkItems.length === 0 ? (
            <button
              type="button"
              data-testid="col2-work-empty-create-btn"
              disabled={!createTargetProjectId}
              onClick={() => {
                if (createTargetProjectId) requestBoardCreateWorkItem(createTargetProjectId);
              }}
              className="mt-1 inline-flex h-[28px] items-center gap-1 rounded-[6px] border-0 bg-transparent px-2.5 text-[12px] font-medium leading-4 text-[var(--foreground,var(--gs-text-strong))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] disabled:opacity-50"
            >
              <StudioIcon name="plus" size="xs" aria-hidden />
              <span>新建任务</span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="col2-work-empty-reset-btn"
              onClick={handleResetEmptyFilters}
              className="mt-1 inline-flex h-[28px] items-center gap-1 rounded-[6px] border-0 bg-transparent px-2.5 text-[12px] font-medium leading-4 text-[var(--foreground,var(--gs-text-strong))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            >
              <span>重置筛选</span>
            </button>
          )}
        </div>
      ) : null}

      {/* Non-empty lifecycle status groups */}
      {visibleGroups.map((group) => {
        const items = grouped[group.key];
        const renderItems = () =>
          items.map((item) => {
              const isActive = selectedWorkItemId === item.id;
              const prio = getPriorityMeta(item.priority);
              const assigneeShort = resolveAssigneeShortName(item);
              const linkedJobs = linkedJobsByItemId.get(item.id) ?? [];
              const derived = deriveWorkItemLifecycle(item, linkedJobs);
              const childItems = childrenByParentId.get(item.id) ?? [];
              const mergedTickets = mergedTicketsByItemId.get(item.id) ?? [];
              const hasExpandable = childItems.length > 0 || mergedTickets.length > 0;
              const isExpanded = Boolean(expandedParentIds[item.id]);

              const childTotal = Math.max(childItems.length, item.childCount ?? 0);
              const childDone = childItems.filter(
                (c) => c.status === "done" || c.status === "canceled",
              ).length;
              const ticketTotal = mergedTickets.length;
              const ticketDone = mergedTickets.filter(
                (t) => t.status === "done" || t.status === "merged",
              ).length;
              const checklistTotal = item.checklistTotal ?? 0;
              const checklistDone = item.checklistDone ?? 0;
              const itemEffectiveProgress = computeEffectiveTaskProgress({
                status:
                  derived.exception === "blocked" || derived.exception === "failed"
                    ? "blocked"
                    : derived.stage === "completed"
                      ? "done"
                      : item.status,
                lifecycleStage: derived.stage,
                progressPct: item.effectiveProgress ?? item.progressPct,
                totalSubtasks: childTotal,
                doneSubtasks: childDone,
                totalTickets: ticketTotal,
                doneTickets: ticketDone,
                checklistTotal,
                checklistDone,
              });
              const itemRingStatus =
                derived.exception === "blocked" || derived.exception === "failed"
                  ? "blocked"
                  : derived.needsYou
                    ? "reviewing"
                    : item.status;
              const subProgressLabel =
                childTotal > 0 && checklistTotal > 0
                  ? `${childDone}/${childTotal} 子单 · ${checklistDone}/${checklistTotal}`
                  : childTotal > 0 && ticketTotal > 0
                    ? `${childDone}/${childTotal} 子单 · ${ticketDone}/${ticketTotal}`
                    : childTotal > 0
                      ? `${childDone}/${childTotal} 子单`
                      : ticketTotal > 0 && checklistTotal > 0
                        ? `${ticketDone}/${ticketTotal} 子单 · ${checklistDone}/${checklistTotal}`
                        : checklistTotal > 0
                          ? `${checklistDone}/${checklistTotal}`
                          : ticketTotal > 0
                            ? `${ticketDone}/${ticketTotal} 子单`
                            : null;
              const reportCount = item.reportCount ?? 0;

              return (
                <div key={item.id} className="flex flex-col gap-0.5">
                  <div className="flex min-w-0 items-start gap-0.5">
                    {hasExpandable ? (
                      <button
                        type="button"
                        data-testid={`col2-work-expand-${item.id}`}
                        aria-expanded={isExpanded}
                        aria-label={isExpanded ? "收起子任务" : "展开子任务"}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleParentExpanded(item.id);
                        }}
                        className="mt-2 inline-flex h-[20px] w-[16px] shrink-0 items-center justify-center rounded-[4px] border-0 bg-transparent p-0 text-[var(--faint-foreground,var(--gs-text-subtle))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                      >
                        <StudioIcon
                          name={isExpanded ? "chevron-down" : "chevron-right"}
                          size="xs"
                          aria-hidden
                        />
                      </button>
                    ) : (
                      <span aria-hidden="true" className="w-[16px] shrink-0" />
                    )}
                    <button
                      type="button"
                      data-testid={`col2-work-item-${item.id}`}
                      data-project-id={item.projectId}
                      data-active={isActive ? "true" : "false"}
                      aria-current={isActive ? "page" : undefined}
                      onClick={(e) =>
                        handleSelectWorkItem(item.id, e.metaKey || e.ctrlKey, undefined, item.projectId)
                      }
                      className="gs-v5-master-row flex min-w-0 flex-1 flex-col items-stretch overflow-hidden gap-1 rounded-[8px] px-2.5 py-2 text-left transition-colors"
                    >
                      <span className="flex items-start justify-between gap-1.5">
                        <TaskStatusRingIcon
                          status={itemRingStatus}
                          lifecycleStage={derived.stage}
                          progress={itemEffectiveProgress}
                          size={14}
                          className="mt-[2px]"
                        />
                        <span className="line-clamp-2 min-w-0 flex-1 text-[13px] leading-[18px] break-words">
                          {item.title}
                        </span>
                        {reportCount > 0 ? (
                          <StudioIcon
                            name="clipboard-check"
                            size="xs"
                            className="mt-0.5 shrink-0 text-[var(--faint-foreground,var(--gs-text-subtle))]"
                            aria-label={`${reportCount} 份交付报告`}
                          />
                        ) : null}
                      </span>
                      <span className="flex min-w-0 items-center justify-between gap-1.5 pl-5 text-[11px] leading-[15px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                        <span className="flex min-w-0 flex-1 items-center gap-1.5">
                          <span className={`shrink-0 font-mono tabular-nums ${prio.className}`}>
                            {prio.label}
                          </span>
                          <span className="shrink-0 font-mono tabular-nums">
                            {formatWorkItemKey(item)}
                          </span>
                          {isAllScope && scopedData.projectNameById.get(item.projectId) ? (
                            <>
                              <span aria-hidden="true" className="shrink-0 opacity-60">
                                ·
                              </span>
                              <span
                                data-testid={`col2-task-project-badge-${item.id}`}
                                title={scopedData.projectNameById.get(item.projectId)}
                                className="max-w-[76px] shrink-0 truncate text-[var(--muted-foreground,var(--gs-text-muted))]"
                              >
                                {scopedData.projectNameById.get(item.projectId)}
                              </span>
                            </>
                          ) : null}
                          <span aria-hidden="true" className="shrink-0 opacity-60">
                            ·
                          </span>
                          <span className="min-w-0 truncate text-[var(--muted-foreground,var(--gs-text-muted))]">
                            {assigneeShort}
                          </span>
                        </span>
                        {subProgressLabel ? (
                          <span
                            data-testid={`col2-work-item-subcount-${item.id}`}
                            className="inline-flex shrink-0 items-center gap-0.5 font-mono tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]"
                          >
                            <StudioIcon name="git-branch" size="xs" aria-hidden />
                            <span>{subProgressLabel}</span>
                          </span>
                        ) : null}
                      </span>
                    </button>
                  </div>

                  {hasExpandable && isExpanded ? (
                    <div
                      data-testid={`col2-work-children-${item.id}`}
                      className="flex flex-col gap-0.5 pl-5"
                    >
                      {childItems.map((child) => {
                        const childActive = selectedWorkItemId === child.id;
                        const childDerived = deriveWorkItemLifecycle(
                          child,
                          linkedJobsByItemId.get(child.id),
                        );
                        const childRingStatus = childDerived.needsYou
                          ? "reviewing"
                          : childDerived.exception === "blocked" ||
                              childDerived.exception === "failed"
                            ? "blocked"
                            : child.status;
                        const childEffectiveProgress = computeEffectiveTaskProgress({
                          status: childRingStatus,
                          lifecycleStage: childDerived.stage,
                          progressPct: child.effectiveProgress ?? child.progressPct,
                          checklistTotal: child.checklistTotal ?? 0,
                          checklistDone: child.checklistDone ?? 0,
                        });
                        const childMetaProgress =
                          (child.checklistTotal ?? 0) > 0
                            ? `${child.checklistDone ?? 0}/${child.checklistTotal}`
                            : `${childEffectiveProgress}%`;
                        return (
                          <button
                            key={child.id}
                            type="button"
                            data-testid={`col2-work-subitem-${child.id}`}
                            data-project-id={child.projectId}
                            data-active={childActive ? "true" : "false"}
                            aria-current={childActive ? "page" : undefined}
                            onClick={(e) =>
                              handleSelectWorkItem(child.id, e.metaKey || e.ctrlKey, undefined, child.projectId)
                            }
                            className="gs-v5-master-row flex w-full min-w-0 flex-col items-stretch overflow-hidden gap-0.5 rounded-[7px] px-2.5 py-1.5 text-left transition-colors"
                          >
                            <span className="flex min-w-0 items-center gap-1.5">
                              <TaskStatusRingIcon
                                status={childRingStatus}
                                lifecycleStage={childDerived.stage}
                                progress={childEffectiveProgress}
                                size={12}
                              />
                              <span className="min-w-0 flex-1 truncate text-[12px] leading-[17px]">
                                {child.title}
                              </span>
                            </span>
                            <span className="flex min-w-0 items-center justify-between gap-1.5 pl-3 text-[11px] leading-[15px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                                <span className="shrink-0 font-mono tabular-nums">
                                  {formatWorkItemKey(child)}
                                </span>
                                <span aria-hidden="true" className="shrink-0 opacity-60">
                                  ·
                                </span>
                                <span className="min-w-0 truncate text-[var(--muted-foreground,var(--gs-text-muted))]">
                                  {resolveAssigneeShortName(child)}
                                </span>
                              </span>
                              <span className="shrink-0 font-mono tabular-nums">
                                {childMetaProgress}
                              </span>
                            </span>
                          </button>
                        );
                      })}

                      {mergedTickets.map((ticket) => {
                        const isRunning =
                          ticket.status === "running" || ticket.status === "starting";
                        const ticketProgress =
                          ticket.status === "done" || ticket.status === "merged"
                            ? 100
                            : isRunning
                              ? 50
                              : 0;
                        return (
                          <button
                            key={ticket.id}
                            type="button"
                            data-testid={`col2-work-subticket-${ticket.id}`}
                            data-active="false"
                            onClick={(e) => {
                              if (e.metaKey || e.ctrlKey) {
                                rightDockActions?.openRightDockPane({
                                  kind: "worker_session",
                                  payload: { projectId: item.projectId || safeProjectId, jobId: ticket.id },
                                });
                                return;
                              }
                              handleSelectWorkItem(item.id, false, "execution", item.projectId);
                            }}
                            className="gs-v5-master-row flex w-full min-w-0 flex-col items-stretch overflow-hidden gap-0.5 rounded-[7px] px-2.5 py-1.5 text-left transition-colors"
                          >
                            <span className="flex min-w-0 items-center gap-1.5">
                              <TaskStatusRingIcon
                                status={ticket.status}
                                progress={ticketProgress}
                                size={12}
                              />
                              <span className="min-w-0 flex-1 truncate text-[12px] leading-[17px]">
                                {ticket.title}
                              </span>
                            </span>
                            <span className="flex min-w-0 items-center justify-between gap-1.5 pl-3 text-[11px] leading-[15px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
                              <span className="min-w-0 truncate">{ticket.roleLabel}</span>
                              <span className="shrink-0 font-mono tabular-nums">
                                {ticket.status}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              );
            });

        if (group.key === "completed") {
          return (
            <section
              key={group.key}
              data-testid="col2-work-group-completed"
              className="flex flex-col gap-0.5"
            >
              <div className="gs-v5-master-group-head flex h-[28px] items-center justify-between gap-1 px-1.5">
                <button
                  type="button"
                  aria-expanded={effectiveDoneGroupOpen}
                  onClick={() => setDoneGroupOpenOverride(!effectiveDoneGroupOpen)}
                  className="inline-flex min-w-0 flex-1 items-center gap-1.5 border-0 bg-transparent text-left text-[12px] font-medium text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)]"
                >
                  <StudioIcon
                    name={effectiveDoneGroupOpen ? "chevron-down" : "chevron-right"}
                    size="xs"
                    className="shrink-0 text-[var(--faint-foreground)]"
                  />
                  <TaskStatusRingIcon status="done" size={14} />
                  <span className="truncate">{group.label}</span>
                  <span className="shrink-0 font-mono text-[11px] font-normal tabular-nums text-[var(--faint-foreground)]">
                    {items.length}
                  </span>
                </button>
              </div>
              {effectiveDoneGroupOpen ? <div className="flex flex-col gap-0.5">{renderItems()}</div> : null}
            </section>
          );
        }

        return (
          <MasterListGroup
            key={group.key}
            label={group.label}
            count={items.length}
            leading={
              <TaskStatusRingIcon
                status={
                  group.key === "executing"
                    ? "in_progress"
                    : group.key === "reviewing"
                      ? "reviewing"
                      : "backlog"
                }
                progress={group.key === "executing" ? 50 : undefined}
                size={14}
              />
            }
            defaultOpen={group.defaultOpen}
            testId={`col2-work-group-${group.key}`}
          >
            {renderItems()}
          </MasterListGroup>
        );
      })}

      {/* Bottom collapsible sections: 0 lost reports & D4 draft ExplorePlans */}
      {(showUnlinkedSection || showDraftPlansSection) ? (
        <div
          className={`flex flex-col gap-1 ${
            visibleGroups.length > 0 ? "gs-hairline-t mt-2 pt-2" : ""
          }`}
        >
          {showUnlinkedSection ? (
            <section data-testid="col2-work-unlinked-reports" className="flex flex-col gap-0.5">
              <div className="gs-v5-master-group-head flex h-[28px] items-center justify-between gap-1 px-1.5">
                <button
                  type="button"
                  aria-expanded={unlinkedOpen || statusFilter === "unlinked_reports"}
                  onClick={() => setUnlinkedOpen((v) => !v)}
                  className="inline-flex min-w-0 flex-1 items-center gap-1.5 border-0 bg-transparent text-left text-[12px] font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                >
                  <StudioIcon
                    name={
                      unlinkedOpen || statusFilter === "unlinked_reports"
                        ? "chevron-down"
                        : "chevron-right"
                    }
                    size="xs"
                    className="shrink-0 text-[var(--faint-foreground)]"
                  />
                  <span className="truncate">个人会话产出</span>
                  <span className="shrink-0 font-mono text-[11px] font-normal tabular-nums text-[var(--faint-foreground)]">
                    {filteredUnlinkedReports.length}
                  </span>
                </button>
                <button
                  type="button"
                  data-testid="col2-work-rollup-btn"
                  onClick={() => {
                    if (safeProjectId) v3?.openWorkRollup?.(safeProjectId);
                  }}
                  className="shrink-0 rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 text-[11px] font-medium text-[var(--muted-foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                >
                  汇总
                </button>
              </div>
              {unlinkedOpen || statusFilter === "unlinked_reports" ? (
                <div className="flex flex-col gap-0.5">
                  {filteredUnlinkedReports.length === 0 ? (
                    <div className="px-2.5 py-1 text-[11px] text-[var(--faint-foreground)]">
                      暂无个人会话产出
                    </div>
                  ) : (
                    filteredUnlinkedReports.map((rep) => {
                      const active = selectedStandaloneReportId === rep.taskId;
                      return (
                        <button
                          key={rep.taskId}
                          type="button"
                          data-testid={`col2-work-unlinked-report-${rep.taskId}`}
                          data-active={active ? "true" : "false"}
                          onClick={() => v3?.openStandaloneReport?.(safeProjectId, rep.taskId)}
                          className="gs-v5-master-row flex w-full flex-col items-stretch overflow-hidden gap-0.5 rounded-[8px] px-2.5 py-1.5 text-left transition-colors"
                        >
                          <span className="truncate text-[12px] leading-[17px]">
                            {rep.title}
                          </span>
                          <span className="truncate text-[11px] leading-[15px] text-[var(--faint-foreground)]">
                            {rep.initiatorDisplayName
                              ? `${rep.initiatorDisplayName} · `
                              : ""}
                            {rep.roleLabel || "交付报告"}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              ) : null}
            </section>
          ) : null}

          {showDraftPlansSection ? (
            <section data-testid="col2-work-explore-plans" className="flex flex-col gap-0.5">
              <div className="gs-v5-master-group-head flex h-[28px] items-center justify-between gap-1 px-1.5">
                <button
                  type="button"
                  data-testid="col2-work-explore-plans-toggle"
                  aria-expanded={plansOpen}
                  onClick={() => setPlansOpen((v) => !v)}
                  className="inline-flex min-w-0 flex-1 items-center gap-1.5 border-0 bg-transparent text-left text-[12px] font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                >
                  <StudioIcon
                    name={plansOpen ? "chevron-down" : "chevron-right"}
                    size="xs"
                    className="shrink-0 text-[var(--faint-foreground)]"
                  />
                  <span className="truncate">方案草案</span>
                  <span className="shrink-0 font-mono text-[11px] font-normal tabular-nums text-[var(--faint-foreground)]">
                    {filteredDraftPlans.length}
                  </span>
                </button>
              </div>
              {plansOpen ? (
                <div className="flex flex-col gap-0.5">
                  {filteredDraftPlans.map((plan) => {
                    const planActive = activeCreativePlanId === plan.id;
                    return (
                      <button
                        key={plan.id}
                        type="button"
                        data-testid={`col2-work-explore-plan-${plan.id}`}
                        data-active={planActive ? "true" : "false"}
                        aria-current={planActive ? "page" : undefined}
                        onClick={() => v3?.openStandaloneCreativePlan?.(safeProjectId, plan.id)}
                        className="gs-v5-master-row flex w-full flex-col items-stretch overflow-hidden gap-0.5 rounded-[8px] px-2.5 py-1.5 text-left transition-colors"
                      >
                        <span className="truncate text-[12px] leading-[17px]">
                          {plan.title}
                        </span>
                        <span className="truncate text-[11px] leading-[15px] text-[var(--faint-foreground)]">
                          ExplorePlan · {plan.status}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </section>
          ) : null}
        </div>
      ) : null}
    </ContextualMasterListShell>
  );
}
