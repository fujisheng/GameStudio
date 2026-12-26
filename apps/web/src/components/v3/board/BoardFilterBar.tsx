import { useMemo } from "react";
import { StudioIcon } from "../../icons";
import { IconActionButton } from "../../ui/IconActionButton";
import { QuietTabs } from "../../ui/QuietTabs";
import { StudioSelect } from "../../ui/StudioSelect";

export { HighlightedText, type HighlightedTextProps } from "../../ui/HighlightedText";

export type LegacyBoardViewMode = "kanban" | "list" | "gantt" | "dep_graph";

export interface BoardFilterBarProps {
  viewMode: LegacyBoardViewMode;
  onChangeViewMode: (next: LegacyBoardViewMode) => void;
  showWorkItemViews: boolean;
  filter: "all" | "active" | "stale";
  onChangeFilter: (next: "all" | "active" | "stale") => void;
  searchQuery: string;
  onChangeSearchQuery: (q: string) => void;
  mobileSearchOpen: boolean;
  onToggleMobileSearch: () => void;
  memberFilter: string;
  onChangeMemberFilter: (val: string) => void;
  memberOptions: Array<{ value: string; label: string }>;
  priorityFilter: string;
  onChangePriorityFilter: (val: string) => void;
  phaseFilter: string;
  onChangePhaseFilter: (val: string) => void;
  phaseOptions: string[];
  expandLinkedTickets: boolean;
  onToggleExpandLinkedTickets: () => void;
  activeQuickFilterLabel?: string | null;
  onClearAllFilters: () => void;
  onOpenCreateWorkItem?: () => void;
}

const VIEW_TABS: ReadonlyArray<{
  mode: LegacyBoardViewMode;
  label: string;
}> = [
  { mode: "kanban", label: "看板" },
  { mode: "list", label: "列表" },
  { mode: "gantt", label: "甘特" },
  { mode: "dep_graph", label: "依赖" },
];

const PRIORITY_OPTIONS = [
  { value: "all", label: "全部优先级" },
  { value: "p0", label: "P0" },
  { value: "p1", label: "P1" },
  { value: "p2", label: "P2" },
  { value: "p3", label: "P3" },
];

export function BoardFilterBar({
  viewMode,
  onChangeViewMode,
  showWorkItemViews,
  filter,
  onChangeFilter,
  searchQuery,
  onChangeSearchQuery,
  mobileSearchOpen,
  onToggleMobileSearch,
  memberFilter,
  onChangeMemberFilter,
  memberOptions,
  priorityFilter,
  onChangePriorityFilter,
  phaseFilter,
  onChangePhaseFilter,
  phaseOptions,
  expandLinkedTickets,
  onToggleExpandLinkedTickets,
  activeQuickFilterLabel,
  onClearAllFilters,
  onOpenCreateWorkItem,
}: BoardFilterBarProps) {
  const activeChips = useMemo(() => {
    const chips: Array<{ id: string; label: string; onRemove: () => void }> = [];
    if (searchQuery.trim()) {
      chips.push({
        id: "q",
        label: `搜索: ${searchQuery.trim()}`,
        onRemove: () => onChangeSearchQuery(""),
      });
    }
    if (filter !== "all") {
      chips.push({
        id: "filter",
        label: filter === "active" ? "进行中" : "停滞需关注",
        onRemove: () => onChangeFilter("all"),
      });
    }
    if (memberFilter !== "all") {
      const mLabel = memberOptions.find((m) => m.value === memberFilter)?.label ?? memberFilter;
      chips.push({
        id: "member",
        label: `成员: ${mLabel}`,
        onRemove: () => onChangeMemberFilter("all"),
      });
    }
    if (priorityFilter !== "all") {
      chips.push({
        id: "priority",
        label: `优先级: ${priorityFilter.toUpperCase()}`,
        onRemove: () => onChangePriorityFilter("all"),
      });
    }
    if (phaseFilter !== "all") {
      chips.push({
        id: "phase",
        label: `阶段: ${phaseFilter}`,
        onRemove: () => onChangePhaseFilter("all"),
      });
    }
    if (activeQuickFilterLabel) {
      chips.push({
        id: "quick",
        label: activeQuickFilterLabel,
        onRemove: onClearAllFilters,
      });
    }
    return chips;
  }, [
    activeQuickFilterLabel,
    filter,
    memberFilter,
    memberOptions,
    onChangeFilter,
    onChangeMemberFilter,
    onChangePhaseFilter,
    onChangePriorityFilter,
    onChangeSearchQuery,
    onClearAllFilters,
    phaseFilter,
    priorityFilter,
    searchQuery,
  ]);

  const phaseSelectOptions = useMemo(
    () => [
      { value: "all", label: "全部阶段" },
      ...phaseOptions.map((p) => ({ value: p, label: p })),
    ],
    [phaseOptions],
  );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {showWorkItemViews ? (
            <QuietTabs
              variant="underline"
              height="compact"
              testId="board-view-switcher"
              ariaLabel="看板视图切换"
              value={viewMode}
              onChange={onChangeViewMode}
              items={VIEW_TABS.map((t) => ({
                value: t.mode,
                label: t.label,
                testId: `board-view-tab-${t.mode}`,
              }))}
            />
          ) : null}

          <QuietTabs
            variant="underline"
            height="compact"
            ariaLabel="任务状态筛选"
            value={filter}
            onChange={onChangeFilter}
            items={[
              { value: "all", label: "全部", testId: "kanban-filter-all" },
              { value: "active", label: "进行中", testId: "kanban-filter-active" },
              { value: "stale", label: "需关注", testId: "kanban-filter-stale" },
            ]}
          />
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <IconActionButton
            tooltip={false}
            icon="search"
            label="展开筛选与搜索"
            testId="kanban-mobile-search-toggle"
            active={mobileSearchOpen}
            onClick={onToggleMobileSearch}
            className="md:hidden"
          />
          {showWorkItemViews && onOpenCreateWorkItem ? (
            <button
              type="button"
              data-variant="primary"
              data-testid="board-toolbar-create-btn"
              onClick={onOpenCreateWorkItem}
              className="inline-flex h-[28px] items-center gap-1 rounded-[7px] bg-[var(--primary,var(--gs-accent))] px-2.5 text-[12px] font-medium text-[var(--primary-foreground,var(--gs-accent-fg))] hover:opacity-90"
            >
              <StudioIcon name="plus" size="xs" />
              <span>新建工作项</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Preserve div.border-t + hidden md:flex contract for mobile-pages-layout-redesign */}
      <div
        className={`border-t border-[var(--gs-border)] pt-2 flex-wrap items-center gap-2 ${
          mobileSearchOpen ? "flex" : "hidden md:flex"
        }`}
      >
        <div className="relative min-w-[180px] flex-1 max-w-[280px]">
          <StudioIcon
            name="search"
            size="xs"
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--gs-text-subtle)]"
          />
          <input
            type="search"
            data-testid="kanban-search-input"
            value={searchQuery}
            onChange={(e) => onChangeSearchQuery(e.target.value)}
            placeholder="搜索标题、编号、执行人…"
            className="h-7 w-full rounded-md border border-[var(--gs-border)] bg-[var(--gs-surface)] pl-7 pr-2.5 text-[12px] text-[var(--gs-text)] outline-none placeholder:text-[var(--gs-text-subtle)] focus:border-[var(--gs-accent)]"
          />
        </div>

        {showWorkItemViews ? (
          <>
            <div className="w-[136px]">
              <StudioSelect
                testId="board-member-filter"
                ariaLabel="按成员筛选"
                value={memberFilter}
                onChange={onChangeMemberFilter}
                options={memberOptions}
                size="sm"
              />
            </div>
            <div className="w-[116px]">
              <StudioSelect
                testId="board-priority-filter"
                ariaLabel="按优先级筛选"
                value={priorityFilter}
                onChange={onChangePriorityFilter}
                options={PRIORITY_OPTIONS}
                size="sm"
              />
            </div>
            {phaseOptions.length > 0 ? (
              <div className="w-[120px]">
                <StudioSelect
                  testId="board-phase-filter"
                  ariaLabel="按阶段筛选"
                  value={phaseFilter}
                  onChange={onChangePhaseFilter}
                  options={phaseSelectOptions}
                  size="sm"
                />
              </div>
            ) : null}
            <button
              type="button"
              data-testid="board-expand-linked-tickets-toggle"
              aria-pressed={expandLinkedTickets}
              onClick={onToggleExpandLinkedTickets}
              className={`inline-flex h-[28px] items-center gap-1 rounded-[6px] border-0 px-2 text-[12px] leading-4 transition-colors ${
                expandLinkedTickets
                  ? "bg-[var(--surface-selected,var(--gs-accent-soft))] text-[var(--foreground,var(--gs-text-strong))]"
                  : "bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
              }`}
            >
              <StudioIcon name="terminal" size="xs" />
              <span>展开工单</span>
            </button>
          </>
        ) : null}
      </div>

      {activeChips.length > 0 ? (
        <div
          data-testid="board-active-filter-chips"
          className="flex flex-wrap items-center gap-1.5"
        >
          {activeChips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={chip.onRemove}
              className="inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 bg-[var(--board-column-bg,var(--gs-surface-subtle))] px-2 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-secondary))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
            >
              <span>{chip.label}</span>
              <StudioIcon name="close" size="xs" />
            </button>
          ))}
          <button
            type="button"
            data-testid="board-clear-all-filters"
            onClick={onClearAllFilters}
            className="h-6 px-1.5 text-[11px] text-[var(--gs-text-muted)] hover:text-[var(--gs-text-strong)]"
          >
            清空筛选
          </button>
        </div>
      ) : null}
    </div>
  );
}
