import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../../../lib/api";
import { useOptionalStudio } from "../../../../lib/store";
import {
  buildTurnBasedInbox,
  countTurnBasedInbox,
  filterTurnBasedInboxByScope,
  INBOX_UNDO_WINDOW_MS,
  NEEDS_YOU_SOURCE_LABELS,
  normalizeWorkItemTitlePrefix,
  usePendingHiddenInboxIds,
  useSnoozedInboxIds,
  type InboxRunningJobLike,
  type InboxScope,
  type TurnBasedInboxItem,
} from "../../../../lib/v3/inbox-sections";
import {
  registerInboxCol2Mount,
  restoreSnoozedInboxItem,
  scheduleInboxUndoAction,
  setInboxError,
  setInboxSearchQuery,
  setInboxSortMode,
  setInboxSourceFilter,
  setSelectedInboxItemId,
  syncInboxRemoteData,
  undoInboxAction,
  useInboxCol2Store,
} from "../../../../lib/v3/inbox-col2-store";
import { type NeedsYouSource } from "../../../../lib/v3/needs-you";
import { useOptionalWorkspaceV3 } from "../../../../lib/v3/workspace-context";
import {
  setInboxCategoryFilter,
  useInboxCategoryFilter,
  type InboxCategoryFilter,
} from "../Col2DomainHost";
import { StudioIcon } from "../../../icons";
import { FilterTrigger } from "../../../ui/FilterTrigger";
import { IconActionButton } from "../../../ui/IconActionButton";
import { Menu, type MenuItem } from "../../../ui/Menu";
import { StatusDot } from "../../../ui/StatusDot";
import {
  ContextualMasterListShell,
  MasterListGroup,
} from "../ContextualMasterListShell";
import type { InboxCol2PanelProps } from "./types";
import "../../../../styles/v3/inbox.css";

function formatShortRelative(ts?: number): string {
  if (!ts || !Number.isFinite(ts)) return "";
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin}分钟前`;
  const hr = Math.floor(diffMin / 60);
  if (hr < 24) return `${hr}小时前`;
  return `${Math.floor(hr / 24)}天前`;
}

const COMPACT_SOURCE_LABELS: Record<string, string> = {
  dispatch_decision: "决策",
  work_item: "工单",
  evolution: "进化",
  gate: "门禁",
  blocker: "阻塞",
  org_message: "提醒",
  org_proposal: "提案",
  running_job: "执行中",
  recent_report: "报告",
  director_digest: "简报",
  waiting_work_item: "等待",
};

const SOURCE_FILTER_ORDER: ReadonlyArray<NeedsYouSource> = [
  "dispatch_decision",
  "work_item",
  "gate",
  "org_proposal",
  "org_message",
  "blocker",
  "evolution",
];

const INBOX_CATEGORY_OPTIONS: ReadonlyArray<{
  id: InboxCategoryFilter;
  label: string;
  shortLabel: string;
}> = [
  { id: "all", label: "全部汇报与待办", shortLabel: "全部类别" },
  { id: "decisions", label: "待我拍板 / 确认", shortLabel: "待拍板" },
  { id: "deliveries", label: "任务完成与新交付", shortLabel: "新交付" },
  { id: "blockers", label: "关键阻塞与异常", shortLabel: "阻塞异常" },
  { id: "resolved", label: "已处理", shortLabel: "已处理" },
];

function matchesInboxFilter(
  item: TurnBasedInboxItem,
  queryLower: string,
  sourceFilter: "all" | NeedsYouSource,
): boolean {
  if (sourceFilter !== "all" && item.sourceKind !== sourceFilter) {
    return false;
  }
  if (!queryLower) return true;
  return `${item.title} ${item.summary} ${item.projectName} ${item.itemKey ?? ""} ${item.sourceLabel}`
    .toLowerCase()
    .includes(queryLower);
}

/**
 * Wave 2 T1: Inbox Col 2 Panel (Turn-Based 4-section master list + hover quick actions).
 * Clicking any item selects it into Col 3 TurnBasedInboxView and NEVER clobbers Col 4 (C3).
 */
export function InboxCol2Panel({
  projectId,
  project,
  onCollapse,
}: InboxCol2PanelProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const inboxStore = useInboxCol2Store();
  const categoryFilter = useInboxCategoryFilter();
  const snoozedIds = useSnoozedInboxIds();
  const pendingHiddenIdsExternal = usePendingHiddenInboxIds();

  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [categoryMenuOpen, setCategoryMenuOpen] = useState(false);
  const filterBtnRef = useRef<HTMLButtonElement | null>(null);
  const categoryBtnRef = useRef<HTMLButtonElement | null>(null);
  const mountedRef = useRef(true);

  const effectiveScope: InboxScope =
    v3?.isAllProjectsScope !== undefined
      ? v3.isAllProjectsScope
        ? "all"
        : "current_project"
      : !projectId || studio?.selectedProjectId === "all"
        ? "all"
        : "current_project";

  useEffect(() => {
    mountedRef.current = true;
    const unregister = registerInboxCol2Mount();
    return () => {
      mountedRef.current = false;
      unregister();
    };
  }, []);

  const projects = studio?.projects ?? [];
  const orgInboxVersion = studio?.orgInboxVersion ?? 0;
  const globalBoardVersion = studio?.globalBoardVersion ?? 0;

  const projectNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of projects) {
      map.set(p.id, p.name);
    }
    return map;
  }, [projects]);

  const loadRemoteData = useCallback(async () => {
    if (!studio || !mountedRef.current) return;
    try {
      const [orgRes, boardRes] = await Promise.all([
        typeof api.getPersonalOrgInbox === "function"
          ? api.getPersonalOrgInbox().catch(() => null)
          : Promise.resolve(null),
        typeof api.getGlobalDispatchBoard === "function"
          ? api.getGlobalDispatchBoard({ limit: 30 }).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (!mountedRef.current) return;
      const patch: Parameters<typeof syncInboxRemoteData>[0] = {};
      if (orgRes && typeof orgRes === "object") {
        patch.personalInbox = {
          needsYouItems: Array.isArray(orgRes.needsYouItems) ? orgRes.needsYouItems : [],
          assignedToMeItems: Array.isArray(orgRes.assignedToMeItems) ? orgRes.assignedToMeItems : [],
          deliveries: Array.isArray(orgRes.deliveries) ? orgRes.deliveries : [],
          directorDigests: Array.isArray(orgRes.directorDigests) ? orgRes.directorDigests : [],
          pendingMemberProposals: Array.isArray(orgRes.pendingMemberProposals)
            ? orgRes.pendingMemberProposals
            : [],
        };
      }
      if (boardRes && typeof boardRes === "object") {
        patch.runningJobs = Array.isArray(boardRes.tasks) ? boardRes.tasks : [];
        patch.recentReports = Array.isArray(boardRes.recentReports) ? boardRes.recentReports : [];
      }
      if (Object.keys(patch).length > 0) {
        syncInboxRemoteData(patch);
      }
    } catch {
      // Keep cached data on transient network errors
    }
  }, [studio]);

  // Fetch when Col 3 is not mounted (when Col 3 IS mounted, Col 3 handles polling & syncs into store)
  useEffect(() => {
    if (inboxStore.col3MountCount > 0) return;
    void loadRemoteData();
  }, [globalBoardVersion, inboxStore.col3MountCount, loadRemoteData, orgInboxVersion]);

  const combinedNeedsYouItems = v3?.needsYouItems ?? [];

  const mergedRunningJobs = useMemo<InboxRunningJobLike[]>(() => {
    const out: InboxRunningJobLike[] = [...inboxStore.runningJobs];
    const seen = new Set(out.map((j) => j.id));
    const byProj = studio?.dagByProject ?? {};
    for (const [pid, state] of Object.entries(byProj)) {
      const projName = projectNameById.get(pid) ?? "";
      for (const task of state?.tasks ?? []) {
        if (task.status === "in_progress" && !seen.has(task.id)) {
          seen.add(task.id);
          out.push({
            id: task.id,
            projectId: pid,
            projectName: projName,
            title: task.title,
            status: "running",
            updatedAt: task.updatedAt ?? 0,
            createdAt: task.createdAt ?? 0,
          });
        }
      }
    }
    return out;
  }, [inboxStore.runningJobs, projectNameById, studio?.dagByProject]);

  const hiddenPendingIds = useMemo(() => {
    const next = new Set<string>(inboxStore.resolvedIds);
    for (const id of pendingHiddenIdsExternal) next.add(id);
    if (inboxStore.pendingUndo && inboxStore.pendingUndo.kind === "respond") {
      next.add(inboxStore.pendingUndo.id);
    }
    return next;
  }, [inboxStore.pendingUndo, inboxStore.resolvedIds, pendingHiddenIdsExternal]);

  const allSections = useMemo(
    () =>
      buildTurnBasedInbox({
        needsYouItems: combinedNeedsYouItems,
        runningJobs: mergedRunningJobs,
        assignedToMeItems: inboxStore.personalInbox.assignedToMeItems,
        recentReports: inboxStore.recentReports,
        directorDigests: inboxStore.personalInbox.directorDigests,
        projectNameById,
        snoozedIds,
        hiddenPendingIds,
        sortMode: inboxStore.sortMode,
      }),
    [
      combinedNeedsYouItems,
      hiddenPendingIds,
      inboxStore.personalInbox.assignedToMeItems,
      inboxStore.personalInbox.directorDigests,
      inboxStore.recentReports,
      inboxStore.sortMode,
      mergedRunningJobs,
      projectNameById,
      snoozedIds,
    ],
  );

  const scopedSections = useMemo(
    () => filterTurnBasedInboxByScope(allSections, effectiveScope, projectId),
    [allSections, effectiveScope, projectId],
  );

  const queryLower = inboxStore.searchQuery.trim().toLowerCase();
  const filteredNeedsMe = useMemo(() => {
    const base = scopedSections.needs_me.filter((item) =>
      matchesInboxFilter(item, queryLower, inboxStore.sourceFilter),
    );
    if (categoryFilter === "blockers") {
      return base.filter((item) => item.sourceKind === "blocker" || item.sourceKind === "gate");
    }
    return base;
  }, [categoryFilter, inboxStore.sourceFilter, queryLower, scopedSections.needs_me]);
  const filteredWorking = useMemo(
    () => scopedSections.working.filter((item) => matchesInboxFilter(item, queryLower, inboxStore.sourceFilter)),
    [inboxStore.sourceFilter, queryLower, scopedSections.working],
  );
  const filteredUpdates = useMemo(
    () => scopedSections.updates.filter((item) => matchesInboxFilter(item, queryLower, inboxStore.sourceFilter)),
    [inboxStore.sourceFilter, queryLower, scopedSections.updates],
  );
  const filteredWaiting = useMemo(() => {
    const base = scopedSections.waiting.filter((item) =>
      matchesInboxFilter(item, queryLower, inboxStore.sourceFilter),
    );
    if (categoryFilter === "blockers") {
      return base.filter((item) => !item.isSnoozed);
    }
    return base;
  }, [categoryFilter, inboxStore.sourceFilter, queryLower, scopedSections.waiting]);
  const filteredRecent = useMemo(() => {
    const scoped =
      effectiveScope === "current_project" && project?.name
        ? inboxStore.recentResolved.filter((entry) => entry.projectName === project.name)
        : inboxStore.recentResolved;
    if (!queryLower) return scoped;
    return scoped.filter((entry) =>
      `${entry.title} ${entry.label} ${entry.projectName}`.toLowerCase().includes(queryLower),
    );
  }, [effectiveScope, inboxStore.recentResolved, project?.name, queryLower]);

  const showNeedsMe =
    categoryFilter === "all" || categoryFilter === "decisions" || categoryFilter === "blockers";
  const showWorking = categoryFilter === "all";
  const showUpdates = categoryFilter === "all" || categoryFilter === "deliveries";
  const showWaiting = categoryFilter === "all" || categoryFilter === "blockers";
  const showRecent =
    categoryFilter === "resolved" || (categoryFilter === "all" && filteredRecent.length > 0);

  const scopedCounts = useMemo(() => countTurnBasedInbox(scopedSections), [scopedSections]);

  const handleMarkAllRead = async () => {
    try {
      if (typeof api.markAllOrgDeliveriesRead === "function") {
        await api.markAllOrgDeliveriesRead(
          effectiveScope === "current_project" ? (projectId ?? undefined) : undefined,
        );
      }
      await Promise.allSettled([
        loadRemoteData(),
        v3?.refreshOrgInbox?.(),
        v3?.refreshOverview?.(),
      ]);
    } catch (err) {
      setInboxError(err instanceof Error ? err.message : "标记已读失败");
    }
  };

  // C3 invariant: selecting an inbox row routes to Col 3 ONLY, never clobbering Col 4.
  const handleSelectItem = (item: TurnBasedInboxItem) => {
    setSelectedInboxItemId(item.id);
    if (studio && studio.activeTab !== "triage" && studio.activeTab !== "inbox") {
      studio.setActiveTab("triage", { navigationMode: "peer" });
    }
  };

  const advanceSelectionAfterAction = (actedId: string) => {
    if (inboxStore.selectedItemId !== actedId) return;
    const nextCandidate =
      filteredNeedsMe.find((entry) => entry.id !== actedId) ??
      scopedSections.needs_me.find((entry) => entry.id !== actedId);
    setSelectedInboxItemId(nextCandidate?.id ?? null);
  };

  const handleQuickApprove = (item: TurnBasedInboxItem) => {
    const primaryOpt = item.options?.[0] ?? {
      label: item.sourceKind === "gate" || item.sourceKind === "org_proposal" || item.sourceKind === "evolution" ? "批准" : "确认处理",
      value: "confirm",
      tone: "primary" as const,
    };
    const previousSelectedId = inboxStore.selectedItemId;
    if (!item.canUndoAction || item.sourceKind === "blocker") {
      void item.respond?.(primaryOpt.value, undefined);
      return;
    }
    advanceSelectionAfterAction(item.id);
    scheduleInboxUndoAction(
      {
        id: item.id,
        item,
        kind: "respond",
        label: primaryOpt.label,
        choice: primaryOpt.value,
        previousSelectedId,
      },
      INBOX_UNDO_WINDOW_MS,
    );
  };

  const handleQuickSnooze = (item: TurnBasedInboxItem) => {
    const previousSelectedId = inboxStore.selectedItemId;
    advanceSelectionAfterAction(item.id);
    scheduleInboxUndoAction(
      {
        id: item.id,
        item,
        kind: "snooze",
        label: "已移至稍后",
        previousSelectedId,
      },
      INBOX_UNDO_WINDOW_MS,
    );
  };

  const filterMenuItems: MenuItem[] = [
    {
      id: "all",
      label: "全部来源",
      checked: inboxStore.sourceFilter === "all",
      testId: "col2-inbox-filter-all",
      onSelect: () => {
        setInboxSourceFilter("all");
        setFilterMenuOpen(false);
      },
    },
    ...SOURCE_FILTER_ORDER.map((source) => ({
      id: source,
      label: NEEDS_YOU_SOURCE_LABELS[source],
      checked: inboxStore.sourceFilter === source,
      testId: `col2-inbox-filter-${source}`,
      onSelect: () => {
        setInboxSourceFilter(source);
        setFilterMenuOpen(false);
      },
    })),
  ];

  const categoryMenuItems: MenuItem[] = INBOX_CATEGORY_OPTIONS.map((opt) => ({
    id: opt.id,
    label: opt.label,
    checked: categoryFilter === opt.id,
    testId: `col2-inbox-category-${opt.id}`,
    onSelect: () => {
      setInboxCategoryFilter(opt.id);
      setCategoryMenuOpen(false);
    },
  }));
  const activeCategoryShortLabel =
    INBOX_CATEGORY_OPTIONS.find((opt) => opt.id === categoryFilter)?.shortLabel ?? "全部类别";

  const renderInboxRow = (item: TurnBasedInboxItem) => {
    const isActive = inboxStore.selectedItemId === item.id;
    const isNeedsMe = item.section === "needs_me";
    const isSnoozedWaiting = item.section === "waiting" && Boolean(item.isSnoozed);
    const primaryLabel = item.options?.[0]?.label || "批准";

    return (
      <div
        key={item.id}
        data-testid={`col2-inbox-row-${item.id}`}
        className="group relative"
      >
        <div
          role="button"
          tabIndex={0}
          data-testid={`col2-inbox-item-${item.id}`}
          data-active={isActive ? "true" : "false"}
          aria-current={isActive ? "page" : undefined}
          onClick={() => handleSelectItem(item)}
          onKeyDown={(ev) => {
            if (ev.key === "Enter" || ev.key === " ") {
              ev.preventDefault();
              handleSelectItem(item);
            }
          }}
          className="gs-v5-master-row flex w-full flex-col gap-0.5 rounded-[8px] px-2.5 py-2 text-left transition-colors"
        >
          <span className="line-clamp-2 text-pretty text-[13px] leading-[18px]">
            {normalizeWorkItemTitlePrefix(item.title)}
          </span>
          <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] leading-[15px] text-[var(--muted-foreground)]">
            <span className="shrink-0">
              {COMPACT_SOURCE_LABELS[item.sourceKind] ?? item.sourceLabel}
            </span>
            {effectiveScope === "all" && item.projectName ? (
              <>
                <span aria-hidden="true" className="shrink-0 opacity-50">·</span>
                <span className="min-w-0 truncate">{item.projectName}</span>
              </>
            ) : null}
            {item.timestamp > 0 ? (
              <span className="ml-auto shrink-0 font-mono tabular-nums">
                {formatShortRelative(item.timestamp)}
              </span>
            ) : null}
          </span>
        </div>

        {isNeedsMe ? (
          <div
            data-active={isActive ? "true" : "false"}
            className="gs-col2-inbox-actions"
          >
            <IconActionButton
              icon="check"
              size="sm"
              label={primaryLabel}
              tooltip={primaryLabel}
              testId={`col2-inbox-quick-approve-${item.id}`}
              onClick={(ev) => {
                ev.stopPropagation();
                handleQuickApprove(item);
              }}
            />
            <IconActionButton
              icon="clock"
              size="sm"
              label="稍后"
              tooltip="稍后处理"
              testId={`col2-inbox-quick-snooze-${item.id}`}
              onClick={(ev) => {
                ev.stopPropagation();
                handleQuickSnooze(item);
              }}
            />
          </div>
        ) : null}

        {isSnoozedWaiting ? (
          <div
            data-active={isActive ? "true" : "false"}
            className="gs-col2-inbox-actions"
          >
            <IconActionButton
              icon="undo"
              size="sm"
              label="恢复至待处理"
              tooltip="恢复至待处理"
              testId={`col2-inbox-quick-restore-${item.id}`}
              onClick={(ev) => {
                ev.stopPropagation();
                restoreSnoozedInboxItem(item.id);
              }}
            />
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <ContextualMasterListShell
        testId="col2-inbox-panel"
        title="收件箱"
        count={scopedCounts.needsMe > 0 ? scopedCounts.needsMe : undefined}
        onCollapse={onCollapse}
        searchPlaceholder="搜索待拍板、决策、门禁…"
        searchValue={inboxStore.searchQuery}
        onSearchChange={setInboxSearchQuery}
        headerActions={[
          {
            id: "mark-all-read",
            icon: "check-check",
            label: "全部标为已读",
            testId: "col2-inbox-mark-all-read",
            onClick: () => void handleMarkAllRead(),
          },
        ]}
        headerActionsExtra={
          <>
            <IconActionButton
              ref={filterBtnRef}
              icon="list-filter"
              size="md"
              label="筛选来源"
              tooltip="筛选来源"
              active={inboxStore.sourceFilter !== "all"}
              dotTone={inboxStore.sourceFilter !== "all" ? "brand" : null}
              testId="col2-inbox-filter-btn"
              tooltipPlacement="bottom"
              onClick={() => setFilterMenuOpen((v) => !v)}
            />
            <Menu
              open={filterMenuOpen}
              items={filterMenuItems}
              anchorRef={filterBtnRef}
              ignoreOutsideRefs={[filterBtnRef]}
              align="end"
              ariaLabel="按来源筛选"
              testId="col2-inbox-filter-menu"
              onClose={() => setFilterMenuOpen(false)}
            />
          </>
        }
        filterSlot={
          <>
            <FilterTrigger
              ref={categoryBtnRef}
              icon="list-filter"
              label={activeCategoryShortLabel}
              active={categoryFilter !== "all"}
              open={categoryMenuOpen}
              testId="col2-inbox-category-toggle"
              onClear={
                categoryFilter !== "all" ? () => setInboxCategoryFilter("all") : undefined
              }
              onClick={() => setCategoryMenuOpen((v) => !v)}
            />
            <Menu
              open={categoryMenuOpen}
              items={categoryMenuItems}
              anchorRef={categoryBtnRef}
              ignoreOutsideRefs={[categoryBtnRef]}
              align="start"
              ariaLabel="筛选收件箱类别"
              testId="col2-inbox-category-menu"
              onClose={() => setCategoryMenuOpen(false)}
            />
          </>
        }
        sortSlot={
          <button
            type="button"
            data-testid="col2-inbox-sort-toggle"
            onClick={() =>
              setInboxSortMode(inboxStore.sortMode === "newest" ? "priority" : "newest")
            }
            className="inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 bg-transparent px-1.5 text-[12px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
          >
            <span>{inboxStore.sortMode === "newest" ? "最新优先" : "优先级"}</span>
            <StudioIcon name="arrow-down" size="xs" />
          </button>
        }
      >
        {showNeedsMe ? (
          <MasterListGroup
            label={categoryFilter === "blockers" ? "关键阻塞与门禁" : "轮到你"}
            count={filteredNeedsMe.length}
            dotTone={filteredNeedsMe.length > 0 ? "warning" : "neutral"}
            testId="col2-inbox-group-needs-me"
          >
            {filteredNeedsMe.length === 0 ? (
              <div className="px-2.5 py-1.5 text-[12px] text-[var(--muted-foreground)]">
                {categoryFilter === "blockers" ? "暂无关键阻塞或门禁" : "暂无待拍板事项"}
              </div>
            ) : (
              filteredNeedsMe.map(renderInboxRow)
            )}
          </MasterListGroup>
        ) : null}

        {showWorking ? (
          <MasterListGroup
            label="推进中"
            count={filteredWorking.length}
            dotTone={filteredWorking.length > 0 ? "accent" : "neutral"}
            testId="col2-inbox-group-working"
          >
            {filteredWorking.length === 0 ? (
              <div className="px-2.5 py-1.5 text-[12px] text-[var(--muted-foreground)]">
                暂无进行中任务
              </div>
            ) : (
              filteredWorking.map(renderInboxRow)
            )}
          </MasterListGroup>
        ) : null}

        {showUpdates ? (
          <MasterListGroup
            label="新交付"
            count={filteredUpdates.length}
            dotTone={filteredUpdates.length > 0 ? "info" : "neutral"}
            defaultOpen={categoryFilter === "deliveries" || filteredUpdates.length > 0}
            testId="col2-inbox-group-updates"
          >
            {filteredUpdates.length === 0 ? (
              <div className="px-2.5 py-1.5 text-[12px] text-[var(--muted-foreground)]">
                暂无新交付报告
              </div>
            ) : (
              filteredUpdates.map(renderInboxRow)
            )}
          </MasterListGroup>
        ) : null}

        {showWaiting ? (
          <MasterListGroup
            label={categoryFilter === "blockers" ? "阻塞等待" : "稍后"}
            count={filteredWaiting.length}
            dotTone="neutral"
            defaultOpen={categoryFilter === "blockers" || filteredWaiting.length > 0}
            testId="col2-inbox-group-waiting"
          >
            {filteredWaiting.length === 0 ? (
              <div className="px-2.5 py-1.5 text-[12px] text-[var(--muted-foreground)]">
                {categoryFilter === "blockers" ? "暂无阻塞等待事项" : "暂无延后事项"}
              </div>
            ) : (
              filteredWaiting.map(renderInboxRow)
            )}
          </MasterListGroup>
        ) : null}

        {showRecent ? (
          <MasterListGroup
            label="已处理"
            count={filteredRecent.length}
            dotTone="neutral"
            defaultOpen={categoryFilter === "resolved"}
            testId="col2-inbox-group-recent"
          >
            {filteredRecent.length === 0 ? (
              <div className="px-2.5 py-1.5 text-[12px] text-[var(--muted-foreground)]">
                暂无已处理事项
              </div>
            ) : (
              filteredRecent.map((entry) => (
                <div
                  key={entry.id}
                  data-testid={`col2-inbox-recent-${entry.id}`}
                  className="flex flex-col gap-0.5 rounded-[8px] px-2.5 py-1.5 text-[var(--muted-foreground)]"
                >
                  <span className="truncate text-[12px]">{entry.title}</span>
                  <span className="flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground)]">
                    <StatusDot tone="neutral" size={5} />
                    <span className="truncate">{entry.label}</span>
                    {entry.projectName ? (
                      <span className="ml-auto shrink-0 truncate">{entry.projectName}</span>
                    ) : null}
                  </span>
                </div>
              ))
            )}
          </MasterListGroup>
        ) : null}
      </ContextualMasterListShell>

      {/* Fallback undo toast when Col 2 renders standalone without Col 3 */}
      {inboxStore.col3MountCount === 0 && inboxStore.pendingUndo ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="inbox-undo-toast"
          className="gs-v2-ib-toast"
        >
          <span className="truncate">
            {inboxStore.pendingUndo.kind === "snooze"
              ? `已暂缓「${inboxStore.pendingUndo.item.title}」`
              : `已选择「${inboxStore.pendingUndo.label}」· ${inboxStore.pendingUndo.item.title}`}
          </span>
          <button
            type="button"
            data-testid="inbox-undo-button"
            onClick={() => undoInboxAction()}
            className="gs-v2-ib-toast-undo"
          >
            撤销
          </button>
        </div>
      ) : null}
    </div>
  );
}
