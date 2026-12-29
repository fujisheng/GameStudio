import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../../../lib/api";
import { useOptionalStudio } from "../../../../lib/store";
import {
  buildReadHistoryItems,
  buildTurnBasedInbox,
  computeNextSelectedInboxId,
  countTurnBasedInbox,
  filterTurnBasedInboxByScope,
  INBOX_UNDO_WINDOW_MS,
  isInboxItemMarkAllReadable,
  NEEDS_YOU_SOURCE_LABELS,
  normalizeWorkItemTitlePrefix,
  useInboxReadIds,
  useInboxReadRecords,
  usePendingHiddenInboxIds,
  useSnoozedInboxIds,
  type InboxScope,
  type TurnBasedInboxItem,
} from "../../../../lib/v3/inbox-sections";
import {
  fetchInboxRemoteData,
  registerInboxCol2Mount,
  restoreReadInboxItem,
  restoreSnoozedInboxItem,
  scheduleInboxUndoAction,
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
  recent_report: "报告",
  completed_task: "交付",
  director_digest: "简报",
  failed_task: "失败",
  waiting_work_item: "阻塞",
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
  { id: "all", label: "全部未读", shortLabel: "全部未读" },
  { id: "decisions", label: "待我拍板 / 确认", shortLabel: "待拍板" },
  { id: "deliveries", label: "已完成交付", shortLabel: "已完成交付" },
  { id: "alerts", label: "异常与失败提醒", shortLabel: "异常提醒" },
  { id: "read_history", label: "已读历史", shortLabel: "已读历史" },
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
 * Inbox Col 2 Panel (Inbox Zero 3-section master list + read history + hover quick actions).
 * Zero `in_progress` / `推进中` items, zero empty group headers.
 * Selecting any row displays full inline context in Col 3 without clobbering Col 4 (C3).
 */
export function InboxCol2Panel({
  projectId,
  project: _project,
  onCollapse,
}: InboxCol2PanelProps) {
  const studio = useOptionalStudio();
  const v3 = useOptionalWorkspaceV3();
  const inboxStore = useInboxCol2Store();
  const categoryFilter = useInboxCategoryFilter();
  const snoozedIds = useSnoozedInboxIds();
  const pendingHiddenIdsExternal = usePendingHiddenInboxIds();
  const readIds = useInboxReadIds();
  const readRecords = useInboxReadRecords();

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
      await fetchInboxRemoteData({ force: true });
    } catch {
      // Keep cached data on transient network errors
    }
  }, [studio]);

  const loadReadHistoryFromServer = useCallback(async () => {
    if (!studio || !mountedRef.current) return;
    if (typeof api.getPersonalOrgInbox !== "function") return;
    try {
      const orgRes = await api.getPersonalOrgInbox(true).catch(() => null);
      if (!mountedRef.current || !orgRes || typeof orgRes !== "object") return;
      syncInboxRemoteData({
        readHistoryOrgDeliveries: Array.isArray(orgRes.deliveries) ? orgRes.deliveries : [],
        readHistoryOrgDigests: Array.isArray(orgRes.directorDigests) ? orgRes.directorDigests : [],
        readHistoryLoaded: true,
      });
    } catch {
      // ignore transient error
    }
  }, [studio]);

  // Fetch when Col 3 is not mounted (when Col 3 IS mounted, Col 3 handles polling & syncs into store)
  useEffect(() => {
    if (inboxStore.col3MountCount > 0) return;
    void loadRemoteData();
  }, [globalBoardVersion, inboxStore.col3MountCount, loadRemoteData, orgInboxVersion]);

  useEffect(() => {
    if (categoryFilter !== "read_history" || inboxStore.col3MountCount > 0) return;
    void loadReadHistoryFromServer();
  }, [categoryFilter, inboxStore.col3MountCount, loadReadHistoryFromServer]);

  const combinedNeedsYouItems = v3?.needsYouItems ?? [];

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
        boardTasks: inboxStore.runningJobs,
        assignedToMeItems: inboxStore.personalInbox.assignedToMeItems,
        recentReports: inboxStore.recentReports,
        directorDigests: inboxStore.personalInbox.directorDigests,
        projectNameById,
        snoozedIds,
        hiddenPendingIds,
        readIds,
        readState: inboxStore.readState,
        sortMode: inboxStore.sortMode,
      }),
    [
      combinedNeedsYouItems,
      hiddenPendingIds,
      inboxStore.personalInbox.assignedToMeItems,
      inboxStore.personalInbox.directorDigests,
      inboxStore.readState,
      inboxStore.recentReports,
      inboxStore.runningJobs,
      inboxStore.sortMode,
      projectNameById,
      readIds,
      snoozedIds,
    ],
  );

  const scopedSections = useMemo(
    () => filterTurnBasedInboxByScope(allSections, effectiveScope, projectId),
    [allSections, effectiveScope, projectId],
  );

  const queryLower = inboxStore.searchQuery.trim().toLowerCase();
  const filteredNeedsMe = useMemo(
    () =>
      scopedSections.needs_me.filter((item) =>
        matchesInboxFilter(item, queryLower, inboxStore.sourceFilter),
      ),
    [inboxStore.sourceFilter, queryLower, scopedSections.needs_me],
  );
  const filteredUpdates = useMemo(
    () =>
      scopedSections.updates.filter((item) =>
        matchesInboxFilter(item, queryLower, inboxStore.sourceFilter),
      ),
    [inboxStore.sourceFilter, queryLower, scopedSections.updates],
  );
  const filteredAlerts = useMemo(
    () =>
      scopedSections.alerts.filter((item) =>
        matchesInboxFilter(item, queryLower, inboxStore.sourceFilter),
      ),
    [inboxStore.sourceFilter, queryLower, scopedSections.alerts],
  );

  const readHistoryItems = useMemo(() => {
    const merged = buildReadHistoryItems({
      localRecords: readRecords,
      serverReadDeliveries: inboxStore.readHistoryOrgDeliveries,
      serverReadDigests: inboxStore.readHistoryOrgDigests,
      serverReadReports: inboxStore.recentReports,
      serverReadBoardTasks: inboxStore.runningJobs,
      readState: inboxStore.readState,
      projectNameById,
    });
    const scoped =
      effectiveScope === "current_project" && projectId
        ? merged.filter((item) => item.projectId === projectId)
        : merged;
    return scoped.filter((item) =>
      matchesInboxFilter(item, queryLower, inboxStore.sourceFilter),
    );
  }, [
    effectiveScope,
    inboxStore.readHistoryOrgDeliveries,
    inboxStore.readHistoryOrgDigests,
    inboxStore.readState,
    inboxStore.recentReports,
    inboxStore.runningJobs,
    inboxStore.sourceFilter,
    projectId,
    projectNameById,
    queryLower,
    readRecords,
  ]);

  const showNeedsMe = categoryFilter === "all" || categoryFilter === "decisions";
  const showUpdates = categoryFilter === "all" || categoryFilter === "deliveries";
  const showAlerts = categoryFilter === "all" || categoryFilter === "alerts";
  const showReadHistory = categoryFilter === "read_history";

  const scopedCounts = useMemo(() => countTurnBasedInbox(scopedSections), [scopedSections]);

  const orderedActiveIds = useMemo(
    () => [
      ...(showNeedsMe ? filteredNeedsMe.map((i) => i.id) : []),
      ...(showUpdates ? filteredUpdates.map((i) => i.id) : []),
      ...(showAlerts ? filteredAlerts.map((i) => i.id) : []),
    ],
    [filteredAlerts, filteredNeedsMe, filteredUpdates, showAlerts, showNeedsMe, showUpdates],
  );

  const visibleActiveCount =
    (showNeedsMe ? filteredNeedsMe.length : 0) +
    (showUpdates ? filteredUpdates.length : 0) +
    (showAlerts ? filteredAlerts.length : 0);

  const allScopedActiveItems = useMemo(
    () => [
      ...scopedSections.needs_me,
      ...scopedSections.updates,
      ...scopedSections.alerts,
    ],
    [scopedSections.alerts, scopedSections.needs_me, scopedSections.updates],
  );

  const markAllReadableItems = useMemo(
    () => allScopedActiveItems.filter(isInboxItemMarkAllReadable),
    [allScopedActiveItems],
  );
  const actionableRemainingCount =
    allScopedActiveItems.length - markAllReadableItems.length;
  const onlyActionableRemaining =
    markAllReadableItems.length === 0 && allScopedActiveItems.length > 0;
  const markAllReadDisabled = markAllReadableItems.length === 0;
  const markAllReadTooltip = onlyActionableRemaining
    ? "待拍板项需确认处理"
    : "全部标为已读";

  const handleMarkAllRead = () => {
    if (markAllReadableItems.length === 0) return;
    const previousSelectedId = inboxStore.selectedItemId;
    const readableIdSet = new Set(markAllReadableItems.map((entry) => entry.id));
    if (previousSelectedId && readableIdSet.has(previousSelectedId)) {
      setSelectedInboxItemId(null);
    }
    const toastLabel =
      actionableRemainingCount > 0
        ? `已将 ${markAllReadableItems.length} 项标为已读（保留 ${actionableRemainingCount} 项待拍板）`
        : `已将 ${markAllReadableItems.length} 项标为已读`;
    scheduleInboxUndoAction(
      {
        id: `mark-all-${Date.now()}`,
        item: markAllReadableItems[0]!,
        items: markAllReadableItems,
        kind: "mark_all_read",
        label: toastLabel,
        projectIdScope: effectiveScope === "current_project" ? (projectId ?? null) : null,
        upToTs: Date.now(),
        previousSelectedId,
        onCommitted: async () => {
          await Promise.allSettled([
            fetchInboxRemoteData({ force: true }),
            v3?.refreshOverview?.(),
          ]);
        },
      },
      INBOX_UNDO_WINDOW_MS,
    );
  };

  // C3 invariant: selecting an inbox row routes to Col 3 ONLY, never clobbering Col 4.
  const handleSelectItem = (item: TurnBasedInboxItem) => {
    setSelectedInboxItemId(item.id);
    if (studio && studio.activeTab !== "triage" && studio.activeTab !== "inbox") {
      studio.setActiveTab("triage", { navigationMode: "peer" });
    }
  };

  const advanceSelectionAfterRemoval = (removedId: string) => {
    if (inboxStore.selectedItemId !== removedId) return;
    const nextId = computeNextSelectedInboxId(
      orderedActiveIds,
      new Set([removedId]),
      inboxStore.selectedItemId,
    );
    setSelectedInboxItemId(nextId);
  };

  const handleQuickApprove = (item: TurnBasedInboxItem) => {
    const primaryOpt = item.options?.[0] ?? {
      label:
        item.sourceKind === "gate" ||
        item.sourceKind === "org_proposal" ||
        item.sourceKind === "evolution"
          ? "批准"
          : "确认处理",
      value: "confirm",
      tone: "primary" as const,
    };
    const previousSelectedId = inboxStore.selectedItemId;
    if (!item.canUndoAction || item.sourceKind === "blocker") {
      void item.respond?.(primaryOpt.value, undefined);
      return;
    }
    advanceSelectionAfterRemoval(item.id);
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
    advanceSelectionAfterRemoval(item.id);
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

  const handleQuickMarkRead = (item: TurnBasedInboxItem, label = "已读") => {
    const previousSelectedId = inboxStore.selectedItemId;
    advanceSelectionAfterRemoval(item.id);
    scheduleInboxUndoAction(
      {
        id: item.id,
        item,
        kind: "mark_read",
        label,
        previousSelectedId,
        onCommitted: async () => {
          await Promise.allSettled([v3?.refreshOrgInbox?.(), loadRemoteData()]);
        },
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
    INBOX_CATEGORY_OPTIONS.find((opt) => opt.id === categoryFilter)?.shortLabel ?? "全部未读";

  const renderInboxRow = (item: TurnBasedInboxItem) => {
    const isActive = inboxStore.selectedItemId === item.id;
    const isNeedsMe = item.section === "needs_me" && !item.isRead;
    const isUpdate = item.section === "updates" && !item.isRead;
    const isAlertUnread = item.section === "alerts" && !item.isRead && !item.isSnoozed;
    const isSnoozed = Boolean(item.isSnoozed) && !item.isRead;
    const isReadRow = Boolean(item.isRead);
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
          <span
            className={`line-clamp-2 text-pretty text-[13px] leading-[18px] ${
              isReadRow ? "text-[var(--muted-foreground)]" : ""
            }`}
          >
            {normalizeWorkItemTitlePrefix(item.title)}
          </span>
          <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] leading-[15px] text-[var(--muted-foreground)]">
            <span className="shrink-0">
              {isReadRow
                ? item.readActionLabel ?? "已读"
                : COMPACT_SOURCE_LABELS[item.sourceKind] ?? item.sourceLabel}
            </span>
            {effectiveScope === "all" && item.projectName ? (
              <>
                <span aria-hidden="true" className="shrink-0 opacity-50">·</span>
                <span className="min-w-0 truncate">{item.projectName}</span>
              </>
            ) : null}
            {item.timestamp > 0 ? (
              <span className="ml-auto shrink-0 font-mono tabular-nums">
                {formatShortRelative(item.readAt ?? item.timestamp)}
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

        {isUpdate ? (
          <div
            data-active={isActive ? "true" : "false"}
            className="gs-col2-inbox-actions"
          >
            <IconActionButton
              icon="check"
              size="sm"
              label="标为已读"
              tooltip="标为已读"
              testId={`col2-inbox-quick-read-${item.id}`}
              onClick={(ev) => {
                ev.stopPropagation();
                handleQuickMarkRead(item, "已读");
              }}
            />
          </div>
        ) : null}

        {isAlertUnread && isInboxItemMarkAllReadable(item) ? (
          <div
            data-active={isActive ? "true" : "false"}
            className="gs-col2-inbox-actions"
          >
            <IconActionButton
              icon="check"
              size="sm"
              label="已知晓"
              tooltip="已知晓"
              testId={`col2-inbox-quick-read-${item.id}`}
              onClick={(ev) => {
                ev.stopPropagation();
                handleQuickMarkRead(item, "已知晓");
              }}
            />
          </div>
        ) : null}

        {isSnoozed ? (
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

        {isReadRow ? (
          <div
            data-active={isActive ? "true" : "false"}
            className="gs-col2-inbox-actions"
          >
            <IconActionButton
              icon="undo"
              size="sm"
              label="标为未读"
              tooltip="标为未读"
              testId={`col2-inbox-quick-unread-${item.id}`}
              onClick={(ev) => {
                ev.stopPropagation();
                restoreReadInboxItem(item.id, item.projectId);
              }}
            />
          </div>
        ) : null}
      </div>
    );
  };

  const renderToastText = () => {
    const pending = inboxStore.pendingUndo;
    if (!pending) return "";
    if (pending.kind === "snooze") return `已暂缓「${pending.item.title}」`;
    if (pending.kind === "mark_all_read") {
      return pending.label || `已将 ${pending.items?.length ?? 0} 项标为已读`;
    }
    if (pending.kind === "mark_read") {
      return `已${pending.label || "标为已读"} · ${pending.item.title}`;
    }
    return `已选择「${pending.label}」· ${pending.item.title}`;
  };

  return (
    <div className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <ContextualMasterListShell
        testId="col2-inbox-panel"
        title="收件箱"
        count={scopedCounts.total > 0 ? scopedCounts.total : undefined}
        onCollapse={onCollapse}
        searchPlaceholder="搜索待拍板、交付、异常…"
        searchValue={inboxStore.searchQuery}
        onSearchChange={setInboxSearchQuery}
        headerActions={[]}
        headerActionsExtra={
          <>
            <IconActionButton
              icon="check-check"
              size="md"
              label={markAllReadTooltip}
              tooltip={markAllReadTooltip}
              title={markAllReadTooltip}
              disabled={markAllReadDisabled}
              testId="col2-inbox-mark-all-read"
              tooltipPlacement="bottom"
              onClick={handleMarkAllRead}
            />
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
        {showReadHistory ? (
          readHistoryItems.length > 0 ? (
            <MasterListGroup
              label="已读历史"
              count={readHistoryItems.length}
              dotTone="neutral"
              testId="col2-inbox-group-read-history"
            >
              {readHistoryItems.map(renderInboxRow)}
            </MasterListGroup>
          ) : (
            <div
              data-testid="col2-inbox-empty-state"
              className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-12 text-center"
            >
              <StudioIcon name="history" size="md" tone="muted" />
              <div className="text-[13px] font-medium text-[var(--foreground)]">
                暂无已读历史
              </div>
              <p className="m-0 text-[12px] text-[var(--muted-foreground)]">
                标记为已读或已处理的事项会记录在这里
              </p>
            </div>
          )
        ) : visibleActiveCount === 0 ? (
          <div
            data-testid="col2-inbox-empty-state"
            className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-12 text-center"
          >
            <StudioIcon name="check-circle" size="md" tone="muted" />
            <div className="text-[13px] font-medium text-[var(--foreground)]">
              收件箱已清空
            </div>
            <p className="m-0 text-[12px] text-[var(--muted-foreground)]">
              当前范围内没有待处理事项
            </p>
            {readRecords.length > 0 && inboxStore.col3MountCount === 0 ? (
              <button
                type="button"
                data-testid="col2-inbox-view-history-btn"
                onClick={() => setInboxCategoryFilter("read_history")}
                className="gs-v2-ib-btn gs-v2-ib-btn-ghost-plain mt-1 h-[26px] px-2.5 text-[12px]"
              >
                查看已读历史
              </button>
            ) : null}
          </div>
        ) : (
          <>
            {showNeedsMe && filteredNeedsMe.length > 0 ? (
              <MasterListGroup
                label="待我拍板"
                count={filteredNeedsMe.length}
                dotTone="warning"
                testId="col2-inbox-group-needs-me"
              >
                {filteredNeedsMe.map(renderInboxRow)}
              </MasterListGroup>
            ) : null}

            {showUpdates && filteredUpdates.length > 0 ? (
              <MasterListGroup
                label="已完成交付"
                count={filteredUpdates.length}
                dotTone="success"
                testId="col2-inbox-group-updates"
              >
                {filteredUpdates.map(renderInboxRow)}
              </MasterListGroup>
            ) : null}

            {showAlerts && filteredAlerts.length > 0 ? (
              <MasterListGroup
                label="异常提醒"
                count={filteredAlerts.length}
                dotTone="danger"
                testId="col2-inbox-group-alerts"
              >
                {filteredAlerts.map(renderInboxRow)}
              </MasterListGroup>
            ) : null}
          </>
        )}
      </ContextualMasterListShell>

      {/* Fallback undo toast when Col 2 renders standalone without Col 3 */}
      {inboxStore.col3MountCount === 0 && inboxStore.pendingUndo ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="inbox-undo-toast"
          className="gs-v2-ib-toast"
        >
          <span className="truncate">{renderToastText()}</span>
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
