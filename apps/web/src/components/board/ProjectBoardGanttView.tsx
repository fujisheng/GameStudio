import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DAY_MS,
  type BoardTimelineResponse,
  type BoardTimelineRow,
  type GanttZoomLevel,
} from "@gamestudio/protocol";
import { api } from "../../lib/api";
import { resolveWorkItemAssigneeDisplay } from "../../lib/work-item-assignee";
import {
  GANTT_ZOOM_PX_PER_DAY,
  bucketTimelineRowsForAgenda,
  buildGanttTicks,
  computeDependencyLinkPath,
  computeGanttBarGeometry,
  computeGanttCanvasWidth,
  computeGanttVirtualRange,
  ganttXToTime,
  timeToGanttX,
} from "../../lib/gantt-layout";
import { StudioIcon } from "../icons";
import { QuietTabs } from "../ui/QuietTabs";
import { StudioSelect } from "../ui/StudioSelect";

interface ProjectBoardGanttViewProps {
  projectId: string;
  timeline: BoardTimelineResponse | null;
  projectNameById?: ReadonlyMap<string, string>;
  projectIdByItemId?: ReadonlyMap<string, string>;
  loading?: boolean;
  hostedInPageHeader?: boolean;
  zoom?: GanttZoomLevel;
  onZoomChange?: (next: GanttZoomLevel) => void;
  groupBy?: GroupMode;
  onGroupByChange?: (next: GroupMode) => void;
  showDeps?: boolean;
  onShowDepsChange?: (next: boolean) => void;
  cascadeDownstream?: boolean;
  onCascadeDownstreamChange?: (next: boolean) => void;
  jumpTodaySeq?: number;
  toggleUnscheduledSeq?: number;
  onRefresh: () => Promise<void> | void;
  onOpenWorkItem: (itemId: string) => void;
  onOpenJob?: (jobId: string) => void;
}

type GroupMode = "none" | "member" | "phase";

interface UndoEntry {
  itemId: string;
  expectedVersion: number;
  prevStartAt: number | null;
  prevDueAt: number | null;
  label: string;
}

const GANTT_LOCAL_ROW_HEIGHT = 40;

const ZOOM_OPTIONS: Array<{ value: GanttZoomLevel; label: string }> = [
  { value: "day", label: "日" },
  { value: "week", label: "周" },
  { value: "month", label: "月" },
];

const GROUP_OPTIONS = [
  { value: "none", label: "不分组" },
  { value: "phase", label: "按阶段" },
  { value: "member", label: "按成员" },
];

function fmtShort(ts: number | null): string {
  if (!ts) return "未排期";
  const d = new Date(ts);
  return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function ProjectBoardGanttView({
  projectId,
  timeline,
  projectNameById,
  projectIdByItemId,
  loading = false,
  hostedInPageHeader = false,
  zoom: controlledZoom,
  onZoomChange,
  groupBy: controlledGroupBy,
  onGroupByChange,
  showDeps: controlledShowDeps,
  onShowDepsChange,
  cascadeDownstream: controlledCascade,
  onCascadeDownstreamChange,
  jumpTodaySeq = 0,
  toggleUnscheduledSeq = 0,
  onRefresh,
  onOpenWorkItem,
  onOpenJob,
}: ProjectBoardGanttViewProps) {
  const [localZoom, setLocalZoom] = useState<GanttZoomLevel>("week");
  const [localGroupBy, setLocalGroupBy] = useState<GroupMode>("none");
  const [localShowDeps, setLocalShowDeps] = useState(true);
  const [localCascadeDownstream, setLocalCascadeDownstream] = useState(false);
  const zoom = controlledZoom ?? localZoom;
  const setZoom = (next: GanttZoomLevel) => {
    setLocalZoom(next);
    onZoomChange?.(next);
  };
  const groupBy = controlledGroupBy ?? localGroupBy;
  const setGroupBy = (next: GroupMode) => {
    setLocalGroupBy(next);
    onGroupByChange?.(next);
  };
  const showDeps = controlledShowDeps ?? localShowDeps;
  const setShowDeps = (next: boolean) => {
    setLocalShowDeps(next);
    onShowDepsChange?.(next);
  };
  const cascadeDownstream = controlledCascade ?? localCascadeDownstream;
  const setCascadeDownstream = (next: boolean) => {
    setLocalCascadeDownstream(next);
    onCascadeDownstreamChange?.(next);
  };
  const [trayOpen, setTrayOpen] = useState(false);
  const lastJumpTodaySeqRef = useRef(jumpTodaySeq);
  const lastToggleUnschedSeqRef = useRef(toggleUnscheduledSeq);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [isMobile, setIsMobile] = useState(
    typeof window !== "undefined" ? window.innerWidth < 768 : false,
  );
  const [undoEntry, setUndoEntry] = useState<UndoEntry | null>(null);
  const [dragError, setDragError] = useState<string | null>(null);

  const [scrollTop, setScrollTop] = useState(0);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [viewportH, setViewportH] = useState(480);
  const [viewportW, setViewportW] = useState(720);

  const leftScrollRef = useRef<HTMLDivElement | null>(null);
  const rightScrollRef = useRef<HTMLDivElement | null>(null);
  const syncingScrollRef = useRef(false);

  const [dragState, setDragState] = useState<{
    row: BoardTimelineRow;
    mode: "move" | "resize_end";
    startClientX: number;
    deltaPx: number;
  } | null>(null);

  useEffect(() => {
    const syncSize = () => {
      setIsMobile(window.innerWidth < 768);
      if (rightScrollRef.current) {
        setViewportH(rightScrollRef.current.clientHeight || 480);
        setViewportW(rightScrollRef.current.clientWidth || 720);
      }
    };
    syncSize();
    window.addEventListener("resize", syncSize);
    const el = rightScrollRef.current;
    const ro =
      el && typeof ResizeObserver !== "undefined" ? new ResizeObserver(syncSize) : null;
    if (el && ro) ro.observe(el);
    return () => {
      window.removeEventListener("resize", syncSize);
      ro?.disconnect();
    };
  }, [isMobile, loading, timeline]);

  const scheduledRows = timeline?.rows ?? [];
  const unscheduledRows = timeline?.unscheduledRows ?? [];
  const links = timeline?.links ?? [];
  const nowMs = timeline?.nowMs ?? Date.now();
  const rangeStartAt = timeline?.rangeStartAt ?? nowMs - 7 * DAY_MS;
  const rangeEndAt = timeline?.rangeEndAt ?? nowMs + 21 * DAY_MS;
  const pxPerDay = GANTT_ZOOM_PX_PER_DAY[zoom];
  const baseCanvasWidth = computeGanttCanvasWidth(rangeStartAt, rangeEndAt, zoom);
  const canvasWidth = Math.max(baseCanvasWidth, viewportW);
  const visualRangeEndAt = useMemo(
    () => Math.max(rangeEndAt, rangeStartAt + (canvasWidth / Math.max(1, pxPerDay)) * DAY_MS),
    [canvasWidth, pxPerDay, rangeEndAt, rangeStartAt],
  );
  const ticks = useMemo(
    () => buildGanttTicks(rangeStartAt, visualRangeEndAt, zoom),
    [rangeStartAt, visualRangeEndAt, zoom],
  );

  // Build flat display rows with optional group headers
  const displayRows = useMemo(() => {
    if (groupBy === "none") {
      return scheduledRows.map((row) => ({ kind: "row" as const, key: row.id, row }));
    }
    const groups = new Map<string, BoardTimelineRow[]>();
    for (const row of scheduledRows) {
      const key =
        groupBy === "phase"
          ? row.phaseName?.trim() || "未分阶段"
          : (() => {
              const eff = resolveWorkItemAssigneeDisplay(row);
              return eff.kind !== "unassigned"
                ? eff.displayName
                : row.owner?.displayName || "未指派";
            })();
      const list = groups.get(key) ?? [];
      list.push(row);
      groups.set(key, list);
    }
    const flat: Array<
      | { kind: "group"; key: string; label: string; count: number }
      | { kind: "row"; key: string; row: BoardTimelineRow }
    > = [];
    for (const [gKey, rows] of groups.entries()) {
      flat.push({ kind: "group", key: gKey, label: gKey, count: rows.length });
      if (!collapsedGroups[gKey]) {
        for (const r of rows) {
          flat.push({ kind: "row", key: r.id, row: r });
        }
      }
    }
    return flat;
  }, [scheduledRows, groupBy, collapsedGroups]);

  const virtual = computeGanttVirtualRange(
    displayRows.length,
    scrollTop,
    viewportH,
    GANTT_LOCAL_ROW_HEIGHT,
  );

  const rowBarMap = useMemo(() => {
    const map = new Map<string, { x: number; width: number; centerY: number }>();
    displayRows.forEach((entry, idx) => {
      if (entry.kind !== "row") return;
      const r = entry.row;
      if (r.startAt == null || r.dueAt == null) return;
      const geom = computeGanttBarGeometry({
        startAt: r.startAt,
        dueAt: r.dueAt,
        isMilestone: r.isMilestone,
        rangeStartAt,
        pxPerDay,
        rowIndex: idx,
        scrollLeft: 0,
        viewportWidth: canvasWidth + 1000,
        rowHeight: GANTT_LOCAL_ROW_HEIGHT,
      });
      map.set(r.id, { x: geom.x, width: geom.width, centerY: geom.centerY });
    });
    return map;
  }, [displayRows, rangeStartAt, pxPerDay, canvasWidth]);

  const syncRightScroll = useCallback((el: HTMLDivElement) => {
    if (syncingScrollRef.current) return;
    syncingScrollRef.current = true;
    setScrollTop(el.scrollTop);
    setScrollLeft(el.scrollLeft);
    setViewportH(el.clientHeight || 480);
    setViewportW(el.clientWidth || 720);
    if (leftScrollRef.current) {
      leftScrollRef.current.scrollTop = el.scrollTop;
    }
    syncingScrollRef.current = false;
  }, []);

  const syncLeftScroll = useCallback((el: HTMLDivElement) => {
    if (syncingScrollRef.current) return;
    syncingScrollRef.current = true;
    setScrollTop(el.scrollTop);
    if (rightScrollRef.current) {
      rightScrollRef.current.scrollTop = el.scrollTop;
    }
    syncingScrollRef.current = false;
  }, []);

  const commitScheduleChange = useCallback(
    async (
      row: BoardTimelineRow,
      nextStartAt: number | null,
      nextDueAt: number | null,
      recordUndo = true,
    ) => {
      if (!row.canEditSchedule || row.kind !== "work_item") return;
      const targetProjectId = projectIdByItemId?.get(row.id) ?? projectId;
      if (!targetProjectId) return;
      setDragError(null);
      try {
        const res = await api.batchUpdateTimelineSchedule(targetProjectId, {
          cascadeDownstream,
          updates: [
            {
              itemId: row.id,
              expectedVersion: row.version,
              startAt: nextStartAt,
              dueAt: nextDueAt,
            },
          ],
        });
        const updated = res.updatedItems.find((i) => i.id === row.id);
        if (recordUndo && updated) {
          setUndoEntry({
            itemId: row.id,
            expectedVersion: updated.version,
            prevStartAt: row.startAt,
            prevDueAt: row.dueAt,
            label: `已调整「${row.title}」排期`,
          });
        }
        await onRefresh();
      } catch (err) {
        setDragError(err instanceof Error ? err.message : "排期保存失败");
      }
    },
    [projectId, projectIdByItemId, cascadeDownstream, onRefresh],
  );

  // Pointer drag reschedule
  useEffect(() => {
    if (!dragState) return;
    const onMove = (ev: PointerEvent) => {
      setDragState((prev) =>
        prev ? { ...prev, deltaPx: ev.clientX - prev.startClientX } : null,
      );
    };
    const onUp = () => {
      const ds = dragState;
      setDragState(null);
      if (Math.abs(ds.deltaPx) < 4) return;
      const deltaMs = ganttXToTime(ds.deltaPx, 0, pxPerDay);
      const daySnap = Math.round(deltaMs / DAY_MS) * DAY_MS;
      if (daySnap === 0 || ds.row.startAt == null || ds.row.dueAt == null) return;
      if (ds.mode === "move") {
        void commitScheduleChange(
          ds.row,
          ds.row.startAt + daySnap,
          ds.row.dueAt + daySnap,
        );
      } else {
        const nextDue = Math.max(ds.row.startAt + DAY_MS, ds.row.dueAt + daySnap);
        void commitScheduleChange(ds.row, ds.row.startAt, nextDue);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [dragState, pxPerDay, commitScheduleChange]);

  const handleJumpToday = useCallback(() => {
    if (!rightScrollRef.current) return;
    const x = timeToGanttX(nowMs, rangeStartAt, pxPerDay);
    rightScrollRef.current.scrollLeft = Math.max(0, x - viewportW / 3);
  }, [nowMs, pxPerDay, rangeStartAt, viewportW]);

  useEffect(() => {
    if (jumpTodaySeq > lastJumpTodaySeqRef.current) {
      lastJumpTodaySeqRef.current = jumpTodaySeq;
      handleJumpToday();
    }
  }, [handleJumpToday, jumpTodaySeq]);

  useEffect(() => {
    if (toggleUnscheduledSeq > lastToggleUnschedSeqRef.current) {
      lastToggleUnschedSeqRef.current = toggleUnscheduledSeq;
      setTrayOpen((v) => !v);
    }
  }, [toggleUnscheduledSeq]);

  const handleQuickScheduleToday = (row: BoardTimelineRow) => {
    const start = new Date(nowMs);
    start.setHours(0, 0, 0, 0);
    void commitScheduleChange(row, start.getTime(), start.getTime() + DAY_MS);
  };

  const handleUndo = async () => {
    if (!undoEntry) return;
    const u = undoEntry;
    const targetProjectId = projectIdByItemId?.get(u.itemId) ?? projectId;
    if (!targetProjectId) return;
    setUndoEntry(null);
    await api.batchUpdateTimelineSchedule(targetProjectId, {
      cascadeDownstream: false,
      updates: [
        {
          itemId: u.itemId,
          expectedVersion: u.expectedVersion,
          startAt: u.prevStartAt,
          dueAt: u.prevDueAt,
        },
      ],
    });
    await onRefresh();
  };

  if (loading && !timeline) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center bg-[var(--page-canvas,var(--gs-surface))] p-8 text-center text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
        加载时间线中…
      </div>
    );
  }

  // Mobile (<768px) vertical Agenda Timeline fallback
  if (isMobile) {
    const buckets = bucketTimelineRowsForAgenda(scheduledRows, unscheduledRows, nowMs);
    return (
      <div className="space-y-3 p-3" data-testid="gantt-mobile-agenda">
        {buckets.length === 0 ? (
          <div className="py-10 text-center text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
            暂无排期任务。
          </div>
        ) : (
          buckets.map((bucket) => (
            <section
              key={bucket.key}
              className="gs-hairline-b pb-3 last:border-b-0"
            >
              <h4 className="mb-1.5 text-[12px] font-semibold leading-4 text-[var(--muted-foreground,var(--gs-text-secondary))]">
                {bucket.label} ({bucket.rows.length})
              </h4>
              <div className="divide-y divide-[var(--border,var(--gs-border))]">
                {bucket.rows.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() =>
                      row.kind === "work_item"
                        ? onOpenWorkItem(row.id)
                        : onOpenJob?.(row.id)
                    }
                    className="flex w-full items-center justify-between gap-2 rounded-[6px] border-0 bg-transparent px-2 py-2 text-left text-[12px] leading-4 transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                  >
                    <span className="truncate font-medium text-[var(--gs-text)]">
                      {row.number ? `WI-${row.number} ` : ""}
                      {row.title}
                    </span>
                    <span className="shrink-0 text-[11px] tabular-nums text-[var(--gs-text-muted)]">
                      {fmtShort(row.dueAt)}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ))
        )}
      </div>
    );
  }

  const todayX = timeToGanttX(nowMs, rangeStartAt, pxPerDay);
  const showUnscheduledTray = unscheduledRows.length > 0 || trayOpen;

  return (
    <div
      className="gs-board-gantt-fullbleed relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--page-canvas,var(--gs-surface))]"
      data-testid="board-gantt-view"
    >
      {/* Standalone toolbar only (hosted mode merges zoom/today directly into the top header edge) */}
      {!hostedInPageHeader ? (
        <div className="gs-hairline-b flex flex-wrap items-center justify-between gap-2 bg-[var(--page-canvas,var(--gs-surface))] px-4 py-1.5">
          <div className="flex items-center gap-2">
            <QuietTabs
              variant="underline"
              height="compact"
              ariaLabel="甘特时间刻度"
              value={zoom}
              onChange={setZoom}
              items={ZOOM_OPTIONS.map((opt) => ({
                value: opt.value,
                label: opt.label,
              }))}
            />
            <button
              type="button"
              onClick={handleJumpToday}
              className="gs-gantt-today-btn"
            >
              今天
            </button>
            <div className="w-28">
              <StudioSelect
                value={groupBy}
                onChange={(v) => setGroupBy(v as GroupMode)}
                options={GROUP_OPTIONS}
                size="sm"
              />
            </div>
          </div>

          <div className="flex items-center gap-3 text-[11px] text-[var(--gs-text-secondary)]">
            <label className="inline-flex cursor-pointer items-center gap-1">
              <input
                type="checkbox"
                checked={showDeps}
                onChange={(e) => setShowDeps(e.target.checked)}
              />
              依赖连线
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1">
              <input
                type="checkbox"
                checked={cascadeDownstream}
                onChange={(e) => setCascadeDownstream(e.target.checked)}
              />
              级联后移
            </label>
          </div>
        </div>
      ) : null}

      {dragError && (
        <div className="gs-hairline-b bg-[var(--gs-danger-soft)] px-4 py-1.5 text-[12px] leading-4 text-[var(--gs-danger)]">
          {dragError}
        </div>
      )}

      {/* Full-bleed split frozen left task rail + right SVG/bars timeline canvas */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left frozen tree */}
        <div className="gs-hairline-r gs-gantt-left-rail flex flex-col bg-[var(--page-canvas,var(--gs-surface))]">
          <div className="gs-hairline-b flex h-10 shrink-0 items-center justify-between gap-1.5 bg-[color-mix(in_oklab,var(--muted-fill,var(--gs-surface-subtle))_35%,var(--page-canvas,var(--gs-surface)))] px-3 text-[11px] leading-[15px]">
            <div className="flex min-w-0 items-center gap-1.5 font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
              <span className="truncate">任务</span>
              <span className="shrink-0 font-mono tabular-nums text-[var(--faint-foreground,var(--gs-text-subtle))]">
                {scheduledRows.length}
              </span>
            </div>
            {hostedInPageHeader ? (
              <div
                data-testid="gantt-floating-microbar"
                className="gs-gantt-edge-controls"
              >
                <div role="tablist" aria-label="甘特缩放" className="inline-flex items-center gap-0.5">
                  {ZOOM_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      role="tab"
                      aria-selected={zoom === opt.value}
                      data-active={zoom === opt.value ? "true" : "false"}
                      onClick={() => setZoom(opt.value)}
                      className="gs-gantt-zoom-btn"
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <span aria-hidden="true" className="mx-0.5 h-3 w-px bg-[var(--border,var(--gs-border))]" />
                <button
                  type="button"
                  onClick={handleJumpToday}
                  className="gs-gantt-today-btn"
                >
                  今天
                </button>
              </div>
            ) : null}
          </div>
          <div
            ref={leftScrollRef}
            onScroll={(e) => syncLeftScroll(e.currentTarget)}
            className="flex-1 overflow-y-auto overflow-x-hidden"
          >
            <div style={{ height: virtual.totalHeight, position: "relative" }}>
              <div style={{ transform: `translateY(${virtual.topOffset}px)` }}>
                {displayRows.slice(virtual.startIndex, virtual.endIndex).map((entry) => {
                  if (entry.kind === "group") {
                    const collapsed = Boolean(collapsedGroups[entry.key]);
                    return (
                      <button
                        key={`grp-${entry.key}`}
                        type="button"
                        onClick={() =>
                          setCollapsedGroups((prev) => ({
                            ...prev,
                            [entry.key]: !prev[entry.key],
                          }))
                        }
                        style={{ height: GANTT_LOCAL_ROW_HEIGHT }}
                        className="flex w-full items-center gap-1.5 border-0 border-b border-[var(--border,var(--gs-border))] bg-transparent px-2.5 text-left text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-secondary))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                      >
                        <StudioIcon
                          name={collapsed ? "chevron-right" : "chevron-down"}
                          className="h-3 w-3"
                        />
                        <span className="truncate">{entry.label}</span>
                        <span className="text-[11px] leading-[15px] text-[var(--gs-text-muted)]">
                          ({entry.count})
                        </span>
                      </button>
                    );
                  }
                  const r = entry.row;
                  return (
                    <button
                      key={`l-${r.id}`}
                      type="button"
                      onClick={() =>
                        r.kind === "work_item"
                          ? onOpenWorkItem(r.id)
                          : onOpenJob?.(r.id)
                      }
                      style={{ height: GANTT_LOCAL_ROW_HEIGHT }}
                      className="flex w-full items-center justify-between gap-2 border-b border-[var(--border,var(--gs-border))] px-3 text-left text-[12px] leading-4 transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                    >
                      <span className="truncate text-[var(--foreground,var(--gs-text))]">
                        {r.number ? (
                          <span className="mr-1 font-mono text-[11px] leading-[15px] tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                            WI-{r.number}
                          </span>
                        ) : null}
                        {projectIdByItemId?.get(r.id) &&
                        projectNameById?.get(projectIdByItemId.get(r.id)!) ? (
                          <span
                            data-testid="gantt-row-project-badge"
                            className="mr-1 text-[11px] leading-[15px] text-[var(--muted-foreground,var(--gs-text-muted))]"
                          >
                            {projectNameById.get(projectIdByItemId.get(r.id)!)} ·
                          </span>
                        ) : null}
                        {r.title}
                      </span>
                      {r.isMilestone && (
                        <span className="shrink-0 text-[11px] leading-[15px] text-[var(--brand,var(--gs-accent))]">◆</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Right timeline canvas */}
        <div
          ref={rightScrollRef}
          onScroll={(e) => syncRightScroll(e.currentTarget)}
          className="relative flex-1 overflow-auto bg-[var(--page-canvas,var(--gs-surface))]"
        >
          <div style={{ width: canvasWidth, position: "relative" }} className="min-h-full">
            {/* Tick header (40px: top lane for date ticks, bottom lane for 今天 pill — zero collision or overhang) */}
            <div className="gs-hairline-b sticky top-0 z-10 flex h-10 items-start overflow-hidden bg-[color-mix(in_oklab,var(--muted-fill,var(--gs-surface-subtle))_35%,var(--page-canvas,var(--gs-surface)))]">
              {ticks.map((t) => (
                <div
                  key={t.key}
                  style={{ left: t.x, width: t.width }}
                  className={`absolute bottom-0 top-0 flex items-start border-r border-[var(--border,var(--gs-border))] px-1.5 pt-1 text-[11px] leading-[15px] tabular-nums ${
                    t.isMajor
                      ? "font-medium text-[var(--foreground,var(--gs-text-secondary))]"
                      : "text-[var(--muted-foreground,var(--gs-text-muted))]"
                  }`}
                >
                  <span className="truncate">{t.label.replace(/\//g, "-")}</span>
                </div>
              ))}
              {todayX >= 0 && todayX <= canvasWidth && (
                <span
                  aria-hidden="true"
                  style={{ left: Math.max(18, Math.min(canvasWidth - 18, todayX)) }}
                  className="pointer-events-none absolute bottom-[3px] z-[2] inline-flex h-[16px] -translate-x-1/2 items-center rounded-[4px] bg-[var(--brand,var(--gs-accent))] px-1.5 text-[11px] font-medium leading-none text-[var(--primary-foreground,var(--gs-surface))]"
                >
                  今天
                </span>
              )}
            </div>

            {scheduledRows.length === 0 ? (
              <div className="flex min-h-[240px] items-center justify-center px-6 py-12 text-center text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
                {unscheduledRows.length > 0
                  ? "暂无已排期任务，可在下方未排期列表中快速排期。"
                  : "暂无排期任务。"}
              </div>
            ) : null}

            {/* Bars + SVG dependency layer */}
            <div style={{ height: virtual.totalHeight, position: "relative" }}>
              {/* Vertical grid + weekend shading */}
              {ticks.map((t) => (
                <div
                  key={`g-${t.key}`}
                  style={{ left: t.x, width: t.width }}
                  className={`pointer-events-none absolute bottom-0 top-0 border-r border-[var(--border,var(--gs-border))]/60 ${
                    t.isWeekend ? "bg-[var(--muted-fill,var(--gs-surface-subtle))]/45" : ""
                  }`}
                />
              ))}

              {/* Today reference line (sits BEHIND bars & labels) */}
              {todayX >= 0 && todayX <= canvasWidth && (
                <div
                  style={{ left: todayX }}
                  className="pointer-events-none absolute bottom-0 top-0 z-[1] w-px bg-[var(--brand,var(--gs-accent))] opacity-65"
                />
              )}

              {/* Dependency SVG (neutral gray ordinary links + red dashed violated) */}
              {showDeps && links.length > 0 && (
                <svg
                  className="pointer-events-none absolute inset-0 z-[2]"
                  width={canvasWidth}
                  height={Math.max(1, virtual.totalHeight)}
                  viewBox={`0 0 ${canvasWidth} ${Math.max(1, virtual.totalHeight)}`}
                >
                  <defs>
                    <marker
                      id="gantt-arrow-normal"
                      viewBox="0 0 8 8"
                      refX="7"
                      refY="4"
                      markerWidth="5"
                      markerHeight="5"
                      orient="auto"
                    >
                      <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--muted-foreground, var(--gs-border-strong))" />
                    </marker>
                    <marker
                      id="gantt-arrow-violated"
                      viewBox="0 0 8 8"
                      refX="7"
                      refY="4"
                      markerWidth="5"
                      markerHeight="5"
                      orient="auto"
                    >
                      <path
                        d="M 0 1 L 7 4 L 0 7 z"
                        fill="color-mix(in oklab, var(--destructive, var(--gs-danger)) 65%, var(--muted-foreground, var(--gs-border-strong)))"
                      />
                    </marker>
                  </defs>
                  {links.map((link) => {
                    const d = computeDependencyLinkPath(link, rowBarMap);
                    if (!d) return null;
                    return (
                      <path
                        key={link.id}
                        d={d}
                        fill="none"
                        stroke={
                          link.violated
                            ? "color-mix(in oklab, var(--destructive, var(--gs-danger)) 65%, var(--muted-foreground, var(--gs-border-strong)))"
                            : "var(--muted-foreground, var(--gs-border-strong))"
                        }
                        strokeOpacity={link.violated ? 0.65 : 0.35}
                        strokeWidth={link.violated ? 1.25 : 1}
                        strokeDasharray={link.violated ? "4 2" : undefined}
                        markerEnd={
                          link.violated
                            ? "url(#gantt-arrow-violated)"
                            : "url(#gantt-arrow-normal)"
                        }
                      />
                    );
                  })}
                </svg>
              )}

              {/* Virtualized bar rows */}
              {displayRows.slice(virtual.startIndex, virtual.endIndex).map((entry, localIdx) => {
                const rowIndex = virtual.startIndex + localIdx;
                if (entry.kind === "group") {
                  return (
                    <div
                      key={`rg-${entry.key}`}
                      style={{ top: rowIndex * GANTT_LOCAL_ROW_HEIGHT, height: GANTT_LOCAL_ROW_HEIGHT }}
                      className="absolute left-0 right-0 border-b border-[var(--border,var(--gs-border))] bg-[var(--muted-fill,var(--gs-surface-subtle))]/55"
                    />
                  );
                }
                const r = entry.row;
                if (r.startAt == null || r.dueAt == null) return null;
                const geom = computeGanttBarGeometry({
                  startAt: r.startAt,
                  dueAt: r.dueAt,
                  isMilestone: r.isMilestone,
                  rangeStartAt,
                  pxPerDay,
                  rowIndex,
                  scrollLeft,
                  viewportWidth: viewportW,
                  rowHeight: GANTT_LOCAL_ROW_HEIGHT,
                });
                const isDraggingThis = dragState?.row.id === r.id;
                const dragOffsetX =
                  isDraggingThis && dragState.mode === "move" ? dragState.deltaPx : 0;
                const dragDeltaW =
                  isDraggingThis && dragState.mode === "resize_end" ? dragState.deltaPx : 0;
                const isDashed =
                  r.barSource === "estimated" || r.barSource === "inferred_dependency";
                const overdue = r.healthFlags?.includes("overdue");
                const isBlocked = r.status === "blocked" || r.status === "waiting";
                const isPlanned = r.status === "planned";
                const isDone = r.status === "done" || r.status === "canceled";
                const barW = Math.max(16, geom.width + dragDeltaW);
                const labelInside = barW >= 160;
                const barSurfaceClass = isDashed
                  ? "border border-dashed border-[var(--surface-border,var(--gs-border-strong))] bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--foreground,var(--gs-text))]"
                  : overdue || isBlocked
                    ? "bg-[var(--destructive-soft,var(--gs-danger-soft))] text-[var(--foreground,var(--gs-text-strong))]"
                    : isDone
                      ? "bg-[var(--surface-selected,var(--gs-surface-subtle))] text-[var(--muted-foreground,var(--gs-text-secondary))]"
                      : isPlanned
                        ? "bg-[var(--muted-fill,var(--gs-surface-subtle))] text-[var(--foreground,var(--gs-text))]"
                        : r.status === "needs_you"
                          ? "bg-[var(--warning-soft,var(--gs-warning-soft))] text-[var(--foreground,var(--gs-text-strong))]"
                          : "bg-[var(--brand-soft,var(--gs-accent-soft))] text-[var(--foreground,var(--gs-text-strong))]";
                const progressStripColor =
                  overdue || isBlocked
                    ? "bg-[var(--destructive,var(--gs-danger))]"
                    : isDone
                      ? "bg-[var(--success,var(--gs-success))]"
                      : isPlanned
                        ? "bg-[var(--muted-foreground,var(--gs-text-muted))]"
                        : r.status === "needs_you"
                          ? "bg-[var(--warning,var(--gs-warning))]"
                          : "bg-[var(--brand,var(--gs-accent))]";

                return (
                  <div
                    key={`rr-${r.id}`}
                    style={{ top: rowIndex * GANTT_LOCAL_ROW_HEIGHT, height: GANTT_LOCAL_ROW_HEIGHT }}
                    className="absolute left-0 right-0 z-[3] border-b border-[var(--border,var(--gs-border))]/70"
                  >
                    {geom.visible &&
                      (r.isMilestone ? (
                        <div
                          style={{ left: geom.x + dragOffsetX - 5, top: 8 }}
                          className="absolute flex items-center gap-1.5"
                        >
                          <button
                            type="button"
                            aria-label={`里程碑：${r.title}`}
                            onClick={() => onOpenWorkItem(r.id)}
                            title={`${r.title} (${fmtShort(r.dueAt)})`}
                            className="inline-flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-[6px] border-0 bg-transparent transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                          >
                            <span
                              aria-hidden="true"
                              className="block h-[11px] w-[11px] rotate-45 rounded-[2px] bg-[var(--brand,var(--gs-accent))]"
                            />
                          </button>
                          <span className="pointer-events-none whitespace-nowrap rounded bg-[var(--surface,var(--gs-surface))]/90 px-1 py-0.5 text-[11px] font-medium leading-[15px] text-[var(--foreground,var(--gs-text-strong))]">
                            {r.title}
                            {r.dueAt ? (
                              <span className="ml-1 font-mono font-normal tabular-nums text-[var(--muted-foreground,var(--gs-text-muted))]">
                                {fmtShort(r.dueAt)}
                              </span>
                            ) : null}
                          </span>
                        </div>
                      ) : (
                        <>
                          <div
                            title={r.title}
                            onPointerDown={(e) => {
                              if (!r.canEditSchedule) return;
                              e.preventDefault();
                              setDragState({
                                row: r,
                                mode: "move",
                                startClientX: e.clientX,
                                deltaPx: 0,
                              });
                            }}
                            onClick={() => {
                              if (r.kind === "work_item") onOpenWorkItem(r.id);
                              else onOpenJob?.(r.id);
                            }}
                            style={{
                              left: geom.x + dragOffsetX,
                              width: barW,
                              top: 8,
                              height: 24,
                            }}
                            className={`group absolute flex items-center overflow-hidden rounded-[6px] bg-[var(--page-canvas,var(--gs-surface))] px-2 text-[11px] font-medium leading-[15px] select-none ${
                              r.canEditSchedule ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"
                            }`}
                          >
                            {/* Solid backing masks vertical Today line cleanly beneath tinted fill */}
                            <span
                              aria-hidden="true"
                              className={`pointer-events-none absolute inset-0 rounded-[6px] ${barSurfaceClass}`}
                            />
                            {/* Sleek 3px bottom progress strip (keeps label crisp & legible) */}
                            {r.progressPct > 0 && !isDashed && (
                              <span
                                aria-hidden="true"
                                className={`pointer-events-none absolute bottom-0 left-0 h-[3px] rounded-bl-[6px] ${progressStripColor}`}
                                style={{
                                  width: `${Math.min(100, r.progressPct)}%`,
                                  minWidth: "6px",
                                }}
                              />
                            )}
                            {labelInside ? (
                              <span className="relative z-[1] truncate text-[var(--foreground,var(--gs-text-strong))]">
                                {r.title}
                              </span>
                            ) : null}

                            {/* Actual CLI execution micro-track */}
                            {r.executions.length > 0 && (
                              <span className="pointer-events-none absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-[var(--success,var(--gs-success))]" />
                            )}

                            {/* Right resize handle */}
                            {r.canEditSchedule && (
                              <span
                                onPointerDown={(e) => {
                                  e.stopPropagation();
                                  e.preventDefault();
                                  setDragState({
                                    row: r,
                                    mode: "resize_end",
                                    startClientX: e.clientX,
                                    deltaPx: 0,
                                  });
                                }}
                                className="absolute bottom-0 right-0 top-0 w-2 cursor-ew-resize rounded-r-[6px] hover:bg-[var(--brand,var(--gs-accent))]/25"
                              />
                            )}
                          </div>
                          {!labelInside ? (
                            <span
                              style={{ left: geom.x + dragOffsetX + barW + 14, top: 12 }}
                              className={`pointer-events-none absolute z-[3] whitespace-nowrap rounded bg-[var(--surface,var(--gs-surface))]/90 px-1 text-[11px] font-medium leading-[16px] ${
                                isDone
                                  ? "text-[var(--muted-foreground,var(--gs-text-muted))]"
                                  : "text-[var(--foreground,var(--gs-text-strong))]"
                              }`}
                            >
                              {r.title}
                            </span>
                          ) : null}
                        </>
                      ))}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Collapsible bottom unscheduled tray (hidden when 0 unscheduled) */}
      {showUnscheduledTray ? (
      <div className="gs-hairline-t shrink-0 bg-[var(--page-canvas,var(--gs-surface))]">
        <button
          type="button"
          data-testid="gantt-unscheduled-tray-toggle"
          onClick={() => setTrayOpen((v) => !v)}
          className="flex h-9 w-full items-center justify-between border-0 bg-transparent px-4 text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-secondary))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
        >
          <span>未排期任务 ({unscheduledRows.length})</span>
          <StudioIcon
            name={trayOpen ? "chevron-down" : "chevron-right"}
            className="h-3.5 w-3.5"
          />
        </button>
        {trayOpen && (
          <div className="gs-hairline-t max-h-40 divide-y divide-[var(--border,var(--gs-border))] overflow-y-auto">
            {unscheduledRows.length === 0 ? (
              <div className="px-4 py-2 text-[12px] leading-4 text-[var(--muted-foreground,var(--gs-text-muted))]">
                所有任务均已排期。
              </div>
            ) : (
              unscheduledRows.map((row) => (
                <div
                  key={row.id}
                  className="flex items-center justify-between gap-3 px-4 py-1.5 text-[12px] leading-4"
                >
                  <button
                    type="button"
                    onClick={() => onOpenWorkItem(row.id)}
                    className="truncate border-0 bg-transparent p-0 text-left text-[var(--foreground,var(--gs-text))] hover:text-[var(--brand,var(--gs-accent))]"
                  >
                    {row.number ? `WI-${row.number} ` : ""}
                    {projectIdByItemId?.get(row.id) &&
                    projectNameById?.get(projectIdByItemId.get(row.id)!)
                      ? `${projectNameById.get(projectIdByItemId.get(row.id)!)} · `
                      : ""}
                    {row.title}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickScheduleToday(row)}
                    className="inline-flex h-[24px] shrink-0 items-center rounded-[6px] border-0 bg-transparent px-2 text-[11px] font-medium leading-[15px] text-[var(--muted-foreground,var(--gs-text-secondary))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text-strong))]"
                  >
                    设为今日起 (+1天)
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </div>
      ) : null}

      {/* Undo toast */}
      {undoEntry && (
        <div
          data-testid="gantt-undo-toast"
          className="gs-hairline-t flex shrink-0 items-center justify-between gap-3 bg-[var(--muted-fill,var(--gs-surface-subtle))] px-4 py-2 text-[12px] leading-4"
        >
          <span className="text-[var(--gs-text)]">{undoEntry.label}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleUndo()}
              className="inline-flex h-[24px] items-center gap-1 rounded-[6px] border-0 bg-transparent px-2 text-[11px] font-medium leading-[15px] text-[var(--foreground,var(--gs-text-strong))] transition-colors hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
            >
              <StudioIcon name="undo" className="h-3 w-3" />
              撤销
            </button>
            <button
              type="button"
              onClick={() => setUndoEntry(null)}
              className="text-[var(--gs-text-muted)] hover:text-[var(--gs-text)]"
            >
              忽略
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
