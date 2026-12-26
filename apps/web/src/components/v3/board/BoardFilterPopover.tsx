import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import type { GanttZoomLevel, WorkItemPriority } from "@gamestudio/protocol";
import { useBackOverlay } from "../../../lib/back-overlay-registry";
import { UI_HELP_COPY } from "../../../lib/ui-help-copy";
import type { BoardView } from "../../../lib/v3/workspace-state";
import type {
  BoardFilterState,
  BoardGanttGroupMode,
  BoardLifecycleFilter,
  BoardSidebarQuickFilter,
} from "../../../lib/v3/use-project-overview-data";
import { StudioIcon } from "../../icons";
import { StudioSelect } from "../../ui/StudioSelect";
import { StudioTooltip } from "../../ui/StudioTooltip";

export interface BoardFilterCounts {
  total: number;
  matched: number;
  active: number;
  stale: number;
  needsYou: number;
  dueSoon: number;
  running: number;
  unassigned: number;
}

export interface BoardFilterPopoverProps {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  boardView: BoardView;
  showWorkItemViews?: boolean;
  filterState: BoardFilterState;
  counts: BoardFilterCounts;
  memberOptions: ReadonlyArray<{ value: string; label: string }>;
  phaseOptions: ReadonlyArray<string>;
  onSelectQuickFilter: (next: BoardSidebarQuickFilter) => void;
  onSelectLifecycleFilter: (next: BoardLifecycleFilter) => void;
  onSelectPriorityFilter: (next: "all" | WorkItemPriority) => void;
  onSelectMemberFilter: (next: string) => void;
  onSelectPhaseFilter: (next: string) => void;
  onToggleMilestoneOnly: (next: boolean) => void;
  onToggleExpandLinkedTickets: (next: boolean) => void;
  onUpdateGanttOptions: (
    patch: Partial<
      Pick<
        BoardFilterState,
        "ganttZoom" | "ganttGroupBy" | "ganttShowDeps" | "ganttCascadeDownstream"
      >
    >,
  ) => void;
  onUpdateDependencyOptions: (
    patch: Partial<Pick<BoardFilterState, "depHighlightCritical" | "depBlockedOnly">>,
  ) => void;
  onClearAll: () => void;
}

const POPOVER_WIDTH = 312;
const VIEWPORT_MARGIN = 8;

const PRIORITY_OPTIONS: ReadonlyArray<{
  value: "all" | WorkItemPriority;
  label: string;
  toneClass: string;
}> = [
  { value: "all", label: "全部", toneClass: "text-[var(--foreground,var(--gs-text-strong))]" },
  { value: "p0", label: "P0", toneClass: "text-[var(--destructive,var(--gs-danger))]" },
  { value: "p1", label: "P1", toneClass: "text-[var(--priority-high,var(--gs-warning))]" },
  { value: "p2", label: "P2", toneClass: "text-[var(--muted-foreground,var(--gs-text-muted))]" },
  { value: "p3", label: "P3", toneClass: "text-[var(--faint-foreground,var(--gs-text-subtle))]" },
];

const GANTT_ZOOM_OPTIONS: ReadonlyArray<{ value: GanttZoomLevel; label: string }> = [
  { value: "day", label: "日" },
  { value: "week", label: "周" },
  { value: "month", label: "月" },
];

const GANTT_GROUP_OPTIONS: ReadonlyArray<{ value: BoardGanttGroupMode; label: string }> = [
  { value: "none", label: "不分组" },
  { value: "phase", label: "按阶段" },
  { value: "member", label: "按成员" },
];

/**
 * UI v3 任务看板单筛选浮层（宽 312px）：
 * 零重边框胶囊墙，集中收纳快捷聚焦、生命周期状态、优先级、负责人、阶段、
 * 仅里程碑、展开底层工单，以及甘特/依赖专属视图选项。
 */
export function BoardFilterPopover({
  open,
  anchorRef,
  onClose,
  boardView,
  showWorkItemViews = true,
  filterState,
  counts,
  memberOptions,
  phaseOptions,
  onSelectQuickFilter,
  onSelectLifecycleFilter,
  onSelectPriorityFilter,
  onSelectMemberFilter,
  onSelectPhaseFilter,
  onToggleMilestoneOnly,
  onToggleExpandLinkedTickets,
  onUpdateGanttOptions,
  onUpdateDependencyOptions,
  onClearAll,
}: BoardFilterPopoverProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ top: number; left: number }>({
    top: 56,
    left: VIEWPORT_MARGIN,
  });

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const close = useCallback(() => onCloseRef.current(), []);

  useBackOverlay(open, close, "board-filter-popover");

  const updatePosition = useCallback(() => {
    const anchorEl = anchorRef.current;
    if (!anchorEl || typeof window === "undefined") return;
    const vw = window.innerWidth || 1440;
    const vh = window.innerHeight || 900;
    const rect = anchorEl.getBoundingClientRect();
    const w = Math.min(POPOVER_WIDTH, Math.max(240, vw - VIEWPORT_MARGIN * 2));
    const popH = popoverRef.current
      ? Math.ceil(popoverRef.current.getBoundingClientRect().height)
      : 360;
    let left = rect.right - w;
    // When triggered from Col 2 (left edge near rail), avoid covering Col 1 rail
    if (left < 60 && vw >= 1024) {
      left = Math.max(60, rect.left - 16);
    }
    let top = rect.bottom + 6;
    if (top + popH > vh - VIEWPORT_MARGIN && rect.top - 6 - popH >= VIEWPORT_MARGIN) {
      top = rect.top - 6 - popH;
    }
    left = Math.max(VIEWPORT_MARGIN, Math.min(left, vw - w - VIEWPORT_MARGIN));
    top = Math.max(VIEWPORT_MARGIN, Math.min(top, vh - Math.min(popH, vh - 16) - VIEWPORT_MARGIN));
    setCoords((prev) => (prev.top === top && prev.left === left ? prev : { top, left }));
  }, [anchorRef]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition, boardView]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (ev: MouseEvent) => {
      const target = ev.target as Element | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      // Ignore clicks inside portaled StudioSelect dropdown listboxes
      if (target.closest?.('[role="listbox"]')) return;
      close();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && !ev.defaultPrevented) {
        ev.preventDefault();
        close();
      }
    };
    const onResize = () => updatePosition();
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
    };
  }, [anchorRef, close, open, updatePosition]);

  if (!open || typeof document === "undefined") return null;

  const quickItems: ReadonlyArray<{
    key: "all" | Exclude<BoardSidebarQuickFilter, "none">;
    label: string;
    count?: number;
  }> = [
    { key: "all", label: "全部" },
    { key: "needs_you", label: "待我拍板", count: counts.needsYou },
    { key: "running", label: "运行中", count: counts.running },
    { key: "due_soon", label: "本周截止", count: counts.dueSoon },
    { key: "unassigned", label: "未指派", count: counts.unassigned },
  ];

  const lifecycleItems: ReadonlyArray<{
    key: BoardLifecycleFilter;
    label: string;
    count: number;
  }> = [
    { key: "all", label: "全部", count: counts.total },
    { key: "active", label: "活跃", count: counts.active },
    { key: "stale", label: "已过期", count: counts.stale },
  ];

  const phaseSelectOptions = [
    { value: "all", label: "全部阶段" },
    ...phaseOptions.map((phase) => ({ value: phase, label: phase })),
  ];

  const showKanbanListOptions = boardView === "kanban" || boardView === "list";

  return createPortal(
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="看板筛选"
      data-testid="board-filter-popover"
      style={{ top: coords.top, left: coords.left, width: POPOVER_WIDTH }}
      className="gs-v3-board-filter-popover gs-ring-hairline-menu gs-squircle fixed z-[75] max-h-[min(72vh,540px)] max-w-[calc(100vw-16px)] overflow-y-auto bg-[var(--surface,var(--gs-surface-elevated))] p-3 text-[var(--foreground,var(--gs-text))]"
    >
      <div className="space-y-3">
        {/* 快捷聚焦（5 态） */}
        <section className="space-y-1.5">
          <div className="text-[11px] font-medium leading-[15px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
            快捷聚焦
          </div>
          <div className="flex flex-wrap gap-1">
            {quickItems.map((item) => {
              const isAll = item.key === "all";
              const isActive = isAll
                ? filterState.quickFilter === "none"
                : filterState.quickFilter === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  data-testid={`board-quick-filter-${item.key}`}
                  data-active={isActive ? "true" : "false"}
                  aria-pressed={isActive}
                  onClick={() => onSelectQuickFilter(item.key === "all" ? "none" : item.key)}
                  className={`inline-flex h-6 items-center gap-1 rounded-[6px] px-2 text-[12px] font-medium leading-4 transition-colors ${
                    isActive
                      ? "bg-[var(--surface-selected,var(--gs-accent-soft))] text-[var(--foreground,var(--gs-text-strong))]"
                      : "bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                  }`}
                >
                  {isActive ? <StudioIcon name="check" size="xs" aria-hidden /> : null}
                  <span>{item.label}</span>
                  {typeof item.count === "number" ? (
                    <span className="text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                      {item.count}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </section>

        {/* 任务状态（生命周期） */}
        <section className="gs-hairline-t space-y-1.5 pt-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium leading-[15px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
              任务状态
            </span>
            <StudioTooltip
              content={`${UI_HELP_COPY.staleness.title}：${UI_HELP_COPY.staleness.body}`}
              placement="left"
            >
              <span
                role="img"
                aria-label={UI_HELP_COPY.staleness.title}
                className="inline-flex h-5 w-5 cursor-help items-center justify-center rounded text-[var(--faint-foreground,var(--gs-text-subtle))] hover:text-[var(--foreground,var(--gs-text))]"
              >
                <StudioIcon name="info" size="xs" aria-hidden />
              </span>
            </StudioTooltip>
          </div>
          <div className="flex flex-wrap gap-1">
            {lifecycleItems.map((item) => {
              const isActive = filterState.lifecycleFilter === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  data-testid={`kanban-filter-${item.key}`}
                  data-active={isActive ? "true" : "false"}
                  aria-pressed={isActive}
                  onClick={() => onSelectLifecycleFilter(item.key)}
                  className={`inline-flex h-6 items-center gap-1 rounded-[6px] px-2 text-[12px] font-medium leading-4 transition-colors ${
                    isActive
                      ? "bg-[var(--surface-selected,var(--gs-accent-soft))] text-[var(--foreground,var(--gs-text-strong))]"
                      : "bg-transparent text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                  }`}
                >
                  {isActive ? <StudioIcon name="check" size="xs" aria-hidden /> : null}
                  <span>{item.label}</span>
                  <span className="text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                    {item.count}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* 优先级（无框等宽） */}
        {showWorkItemViews ? (
          <section className="gs-hairline-t space-y-1.5 pt-2.5">
            <div className="text-[11px] font-medium leading-[15px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
              优先级
            </div>
            <div className="flex flex-wrap gap-1">
              {PRIORITY_OPTIONS.map((opt) => {
                const isActive = filterState.priorityFilter === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    data-testid={`board-priority-option-${opt.value}`}
                    data-active={isActive ? "true" : "false"}
                    aria-pressed={isActive}
                    onClick={() => onSelectPriorityFilter(opt.value)}
                    className={`inline-flex h-6 items-center gap-1 rounded-[6px] px-2 text-[12px] leading-4 transition-colors ${
                      opt.value === "all" ? "font-medium" : "font-mono font-semibold"
                    } ${
                      isActive
                        ? `bg-[var(--surface-selected,var(--gs-accent-soft))] ${opt.toneClass}`
                        : `bg-transparent ${opt.toneClass} opacity-80 hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:opacity-100`
                    }`}
                  >
                    {isActive && opt.value === "all" ? (
                      <StudioIcon name="check" size="xs" aria-hidden />
                    ) : null}
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* 负责人 & 里程碑/阶段 */}
        {showWorkItemViews ? (
          <section className="gs-hairline-t space-y-2 pt-2.5">
            <div className="grid grid-cols-[92px_minmax(0,1fr)] items-center gap-2">
              <span className="truncate text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
                负责人
              </span>
              <div className="min-w-0">
                <StudioSelect
                  testId="board-member-filter"
                  ariaLabel="按负责人筛选"
                  value={filterState.memberFilter}
                  onChange={onSelectMemberFilter}
                  options={memberOptions}
                  preserveUnknownValue={false}
                  size="sm"
                  className="w-full"
                />
              </div>
            </div>
            {phaseOptions.length > 0 ? (
              <div className="grid grid-cols-[92px_minmax(0,1fr)] items-center gap-2">
                <span className="truncate text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
                  里程碑 / 阶段
                </span>
                <div className="min-w-0">
                  <StudioSelect
                    testId="board-phase-filter"
                    ariaLabel="按里程碑或阶段筛选"
                    value={filterState.phaseFilter}
                    onChange={onSelectPhaseFilter}
                    options={phaseSelectOptions}
                    size="sm"
                    className="w-full"
                  />
                </div>
              </div>
            ) : null}
          </section>
        ) : null}

        {/* 视图选项 */}
        {showWorkItemViews ? (
          <section className="gs-hairline-t space-y-1.5 pt-2.5">
            <div className="text-[11px] font-medium leading-[15px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
              视图选项
            </div>
            <div className="space-y-1">
              <label className="flex h-7 cursor-pointer items-center gap-2 rounded-[6px] px-1.5 text-[12px] leading-4 text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]">
                <input
                  type="checkbox"
                  data-testid="board-filter-milestone-only"
                  checked={filterState.milestoneOnly}
                  onChange={(e) => onToggleMilestoneOnly(e.target.checked)}
                  className="gs-checkbox"
                />
                <span>仅看里程碑项</span>
              </label>

              {showKanbanListOptions ? (
                <label className="flex h-7 cursor-pointer items-center gap-2 rounded-[6px] px-1.5 text-[12px] leading-4 text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]">
                  <input
                    type="checkbox"
                    data-testid="board-expand-linked-tickets-toggle"
                    checked={filterState.expandLinkedTickets}
                    onChange={(e) => onToggleExpandLinkedTickets(e.target.checked)}
                    className="gs-checkbox"
                  />
                  <span>展开底层执行工单</span>
                </label>
              ) : null}

              {boardView === "dependency" ? (
                <>
                  <label className="flex h-7 cursor-pointer items-center gap-2 rounded-[6px] px-1.5 text-[12px] leading-4 text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]">
                    <input
                      type="checkbox"
                      data-testid="dependency-critical-toggle"
                      checked={filterState.depHighlightCritical}
                      onChange={(e) =>
                        onUpdateDependencyOptions({ depHighlightCritical: e.target.checked })
                      }
                      className="gs-checkbox"
                    />
                    <span>高亮关键路径</span>
                  </label>
                  <label className="flex h-7 cursor-pointer items-center gap-2 rounded-[6px] px-1.5 text-[12px] leading-4 text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]">
                    <input
                      type="checkbox"
                      data-testid="dependency-blocked-only-toggle"
                      checked={filterState.depBlockedOnly}
                      onChange={(e) =>
                        onUpdateDependencyOptions({ depBlockedOnly: e.target.checked })
                      }
                      className="gs-checkbox"
                    />
                    <span>仅看受阻依赖链</span>
                  </label>
                </>
              ) : null}

              {boardView === "gantt" ? (
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between gap-2 px-1.5">
                    <span className="text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
                      时间刻度
                    </span>
                    <div className="inline-flex items-center gap-0.5">
                      {GANTT_ZOOM_OPTIONS.map((opt) => {
                        const active = filterState.ganttZoom === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            data-testid={`gantt-filter-zoom-${opt.value}`}
                            data-active={active ? "true" : "false"}
                            aria-pressed={active}
                            onClick={() => onUpdateGanttOptions({ ganttZoom: opt.value })}
                            className={`h-6 rounded-[6px] px-2 text-[12px] font-medium leading-4 transition-colors ${
                              active
                                ? "bg-[var(--surface-selected,var(--gs-accent-soft))] text-[var(--foreground,var(--gs-text-strong))]"
                                : "text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 px-1.5">
                    <span className="text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
                      分组方式
                    </span>
                    <div className="inline-flex items-center gap-0.5">
                      {GANTT_GROUP_OPTIONS.map((opt) => {
                        const active = filterState.ganttGroupBy === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            data-testid={`gantt-filter-group-${opt.value}`}
                            data-active={active ? "true" : "false"}
                            aria-pressed={active}
                            onClick={() => onUpdateGanttOptions({ ganttGroupBy: opt.value })}
                            className={`h-6 rounded-[6px] px-2 text-[12px] font-medium leading-4 transition-colors ${
                              active
                                ? "bg-[var(--surface-selected,var(--gs-accent-soft))] text-[var(--foreground,var(--gs-text-strong))]"
                                : "text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <label className="flex h-7 cursor-pointer items-center gap-2 rounded-[6px] px-1.5 text-[12px] leading-4 text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]">
                    <input
                      type="checkbox"
                      data-testid="gantt-filter-show-deps"
                      checked={filterState.ganttShowDeps}
                      onChange={(e) => onUpdateGanttOptions({ ganttShowDeps: e.target.checked })}
                      className="gs-checkbox"
                    />
                    <span>显示依赖连线</span>
                  </label>
                  <label className="flex h-7 cursor-pointer items-center gap-2 rounded-[6px] px-1.5 text-[12px] leading-4 text-[var(--foreground,var(--gs-text))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]">
                    <input
                      type="checkbox"
                      data-testid="gantt-filter-cascade"
                      checked={filterState.ganttCascadeDownstream}
                      onChange={(e) =>
                        onUpdateGanttOptions({ ganttCascadeDownstream: e.target.checked })
                      }
                      className="gs-checkbox"
                    />
                    <span>拖拽级联后移</span>
                  </label>
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        {/* Footer */}
        <footer className="gs-hairline-t flex items-center justify-between gap-2 pt-2.5">
          <span className="text-[11px] leading-[15px] tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
            命中 {counts.matched} / {counts.total} 项
          </span>
          <button
            type="button"
            data-testid="board-clear-all-filters"
            onClick={onClearAll}
            className={`h-6 rounded-[6px] px-2 text-[11px] font-medium leading-[15px] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))] ${
              filterState.quickFilter === "none" &&
              filterState.lifecycleFilter === "all" &&
              filterState.priorityFilter === "all" &&
              filterState.memberFilter === "all" &&
              filterState.phaseFilter === "all" &&
              !filterState.milestoneOnly
                ? "text-[var(--faint-foreground,var(--gs-text-subtle))] opacity-55"
                : "text-[var(--muted-foreground,var(--gs-text-muted))]"
            }`}
          >
            清空筛选
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
