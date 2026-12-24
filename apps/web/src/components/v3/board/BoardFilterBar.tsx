import { useMemo } from "react";
import { StudioIcon } from "../../icons";
import { StudioSelect } from "../../ui/StudioSelect";

export interface HighlightedTextProps {
  text: string;
  query?: string;
}

export function HighlightedText({ text, query }: HighlightedTextProps) {
  const q = query?.trim();
  if (!q) return <>{text}</>;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(${escaped})`, "gi");
  const parts = text.split(re);
  if (parts.length === 1) return <>{text}</>;
  return (
    <>
      {parts.map((part, idx) =>
        part.toLowerCase() === q.toLowerCase() ? (
          <mark
            key={`${idx}-${part}`}
            data-testid="search-highlight"
            className="gs-v3-search-mark"
          >
            {part}
          </mark>
        ) : (
          <span key={`${idx}-${part}`}>{part}</span>
        ),
      )}
    </>
  );
}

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
            <div
              data-testid="board-view-switcher"
              className="inline-flex shrink-0 items-center gap-0.5 rounded-lg bg-[var(--gs-segment-track,var(--gs-surface-subtle))] p-0.5"
            >
              {VIEW_TABS.map((t) => {
                const active = viewMode === t.mode;
                return (
                  <button
                    key={t.mode}
                    type="button"
                    data-testid={`board-view-tab-${t.mode}`}
                    data-active={active ? "true" : undefined}
                    onClick={() => onChangeViewMode(t.mode)}
                    className={`h-6 rounded-md px-2.5 text-[11.5px] font-medium transition-colors ${
                      active
                        ? "bg-[var(--gs-segment-thumb,var(--gs-surface-elevated))] text-[var(--gs-text-strong)]"
                        : "text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="inline-flex items-center gap-1 rounded-lg border border-[var(--gs-border)] bg-[var(--gs-surface)] p-0.5">
            {(
              [
                { id: "all", label: "全部" },
                { id: "active", label: "进行中" },
                { id: "stale", label: "需关注" },
              ] as const
            ).map((btn) => {
              const active = filter === btn.id;
              return (
                <button
                  key={btn.id}
                  type="button"
                  data-testid={`kanban-filter-${btn.id}`}
                  onClick={() => onChangeFilter(btn.id)}
                  className={`h-6 rounded-md px-2 text-[11.5px] transition-colors ${
                    active
                      ? "bg-[var(--gs-accent-soft)] font-medium text-[var(--gs-text-strong)]"
                      : "text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
                  }`}
                >
                  {btn.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            data-testid="kanban-mobile-search-toggle"
            aria-label="展开筛选与搜索"
            onClick={onToggleMobileSearch}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--gs-border)] bg-[var(--gs-surface)] text-[var(--gs-text-muted)] hover:bg-[var(--gs-surface-hover)] md:hidden"
          >
            <StudioIcon name="search" size="xs" />
          </button>
          {showWorkItemViews && onOpenCreateWorkItem ? (
            <button
              type="button"
              data-testid="board-toolbar-create-btn"
              onClick={onOpenCreateWorkItem}
              className="inline-flex h-7 items-center gap-1 rounded-md bg-[var(--gs-accent)] px-2.5 text-[11.5px] font-medium text-[var(--gs-accent-fg)] hover:opacity-90"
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
              className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11.5px] transition-colors ${
                expandLinkedTickets
                  ? "border-[var(--gs-accent)] bg-[var(--gs-accent-soft)] text-[var(--gs-text-strong)]"
                  : "border-[var(--gs-border)] bg-[var(--gs-surface)] text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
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
              className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--gs-border)] bg-[var(--gs-surface-subtle)] px-2 text-[11px] text-[var(--gs-text-secondary)] hover:border-[var(--gs-border-strong)]"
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
