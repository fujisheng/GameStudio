import {
  DAY_MS,
  type BoardTimelineLink,
  type BoardTimelineRow,
  type GanttZoomLevel,
} from "@gamestudio/protocol";

export const GANTT_ROW_HEIGHT = 36;
export const GANTT_OVERSCAN = 8;
export const GANTT_HORIZONTAL_CULL_PX = 300;

export const GANTT_ZOOM_PX_PER_DAY: Readonly<Record<GanttZoomLevel, number>> = {
  day: 44,
  week: 18,
  month: 6,
};

export interface GanttTick {
  key: string;
  x: number;
  width: number;
  label: string;
  isMajor: boolean;
  isWeekend?: boolean;
}

export interface GanttVirtualRange {
  startIndex: number;
  endIndex: number;
  topOffset: number;
  totalHeight: number;
}

export interface GanttBarGeometry {
  x: number;
  width: number;
  centerY: number;
  visible: boolean;
}

export interface GanttAgendaBucket {
  key: "overdue" | "today" | "this_week" | "later" | "unscheduled";
  label: string;
  rows: BoardTimelineRow[];
}

export function timeToGanttX(ts: number, rangeStartAt: number, pxPerDay: number): number {
  return ((ts - rangeStartAt) / DAY_MS) * pxPerDay;
}

export function ganttXToTime(x: number, rangeStartAt: number, pxPerDay: number): number {
  return Math.round(rangeStartAt + (x / Math.max(1, pxPerDay)) * DAY_MS);
}

export function computeGanttCanvasWidth(
  rangeStartAt: number,
  rangeEndAt: number,
  zoom: GanttZoomLevel,
): number {
  const days = Math.max(7, (rangeEndAt - rangeStartAt) / DAY_MS);
  return Math.max(640, Math.ceil(days * GANTT_ZOOM_PX_PER_DAY[zoom]));
}

export function buildGanttTicks(
  rangeStartAt: number,
  rangeEndAt: number,
  zoom: GanttZoomLevel,
): GanttTick[] {
  const pxPerDay = GANTT_ZOOM_PX_PER_DAY[zoom];
  const startDate = new Date(rangeStartAt);
  startDate.setUTCHours(0, 0, 0, 0);
  const ticks: GanttTick[] = [];

  if (zoom === "day") {
    for (let ts = startDate.getTime(); ts <= rangeEndAt; ts += DAY_MS) {
      const d = new Date(ts);
      const dow = d.getUTCDay();
      const x = timeToGanttX(ts, rangeStartAt, pxPerDay);
      ticks.push({
        key: `d-${ts}`,
        x,
        width: pxPerDay,
        label: `${d.getUTCMonth() + 1}/${d.getUTCDate()}`,
        isMajor: d.getUTCDate() === 1 || dow === 1,
        isWeekend: dow === 0 || dow === 6,
      });
    }
    return ticks;
  }

  if (zoom === "week") {
    const firstMonday = new Date(startDate.getTime());
    const diff = (firstMonday.getUTCDay() + 6) % 7;
    firstMonday.setUTCDate(firstMonday.getUTCDate() - diff);
    for (let ts = firstMonday.getTime(); ts <= rangeEndAt; ts += 7 * DAY_MS) {
      const d = new Date(ts);
      ticks.push({
        key: `w-${ts}`,
        x: timeToGanttX(ts, rangeStartAt, pxPerDay),
        width: 7 * pxPerDay,
        label: `${d.getUTCMonth() + 1}/${d.getUTCDate()}`,
        isMajor: d.getUTCDate() <= 7,
      });
    }
    return ticks;
  }

  const monthCursor = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), 1));
  while (monthCursor.getTime() <= rangeEndAt) {
    const y = monthCursor.getUTCFullYear();
    const m = monthCursor.getUTCMonth();
    const nextMonth = new Date(Date.UTC(y, m + 1, 1));
    const width = ((nextMonth.getTime() - monthCursor.getTime()) / DAY_MS) * pxPerDay;
    ticks.push({
      key: `m-${y}-${m}`,
      x: timeToGanttX(monthCursor.getTime(), rangeStartAt, pxPerDay),
      width,
      label: `${y}-${String(m + 1).padStart(2, "0")}`,
      isMajor: m === 0,
    });
    monthCursor.setTime(nextMonth.getTime());
  }
  return ticks;
}

export function computeGanttVirtualRange(
  rowCount: number,
  scrollTop: number,
  viewportHeight: number,
  rowHeight = GANTT_ROW_HEIGHT,
  overscan = GANTT_OVERSCAN,
): GanttVirtualRange {
  const totalHeight = Math.max(0, rowCount * rowHeight);
  if (rowCount === 0) {
    return { startIndex: 0, endIndex: 0, topOffset: 0, totalHeight: 0 };
  }
  const safeHeight = Math.max(rowHeight, viewportHeight);
  const rawStart = Math.floor(Math.max(0, scrollTop) / rowHeight);
  const rawEnd = Math.ceil((Math.max(0, scrollTop) + safeHeight) / rowHeight);
  const startIndex = Math.max(0, rawStart - overscan);
  const endIndex = Math.min(rowCount, rawEnd + overscan);
  return {
    startIndex,
    endIndex,
    topOffset: startIndex * rowHeight,
    totalHeight,
  };
}

export function computeGanttBarGeometry(input: {
  startAt: number;
  dueAt: number;
  isMilestone: boolean;
  rangeStartAt: number;
  pxPerDay: number;
  rowIndex: number;
  scrollLeft: number;
  viewportWidth: number;
  rowHeight?: number;
}): GanttBarGeometry {
  const rowHeight = input.rowHeight ?? GANTT_ROW_HEIGHT;
  const x = timeToGanttX(input.startAt, input.rangeStartAt, input.pxPerDay);
  const rawW = input.isMilestone
    ? 14
    : Math.max(12, timeToGanttX(input.dueAt, input.rangeStartAt, input.pxPerDay) - x);
  const minX = input.scrollLeft - GANTT_HORIZONTAL_CULL_PX;
  const maxX = input.scrollLeft + input.viewportWidth + GANTT_HORIZONTAL_CULL_PX;
  const visible = x + rawW >= minX && x <= maxX;
  return {
    x: input.isMilestone ? x - 7 : x,
    width: rawW,
    centerY: input.rowIndex * rowHeight + rowHeight / 2,
    visible,
  };
}

export function buildOrthogonalDependencyPath(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
): string {
  const lead = 12;
  if (toX >= fromX + lead * 2) {
    const midX = fromX + (toX - fromX) / 2;
    return `M ${fromX} ${fromY} L ${midX} ${fromY} L ${midX} ${toY} L ${toX} ${toY}`;
  }
  const midY = fromY + (toY >= fromY ? 18 : -18);
  const backX = toX - lead;
  return `M ${fromX} ${fromY} L ${fromX + lead} ${fromY} L ${fromX + lead} ${midY} L ${backX} ${midY} L ${backX} ${toY} L ${toX} ${toY}`;
}

export function computeDependencyLinkPath(
  link: Pick<BoardTimelineLink, "fromItemId" | "toItemId" | "depType">,
  barMap: ReadonlyMap<string, { x: number; width: number; centerY: number }>,
): string | null {
  const from = barMap.get(link.fromItemId);
  const to = barMap.get(link.toItemId);
  if (!from || !to) return null;
  const fromX =
    link.depType === "start_to_start" || link.depType === "start_to_finish"
      ? from.x
      : from.x + from.width;
  const toX =
    link.depType === "finish_to_finish" || link.depType === "start_to_finish"
      ? to.x + to.width
      : to.x;
  return buildOrthogonalDependencyPath(fromX, from.centerY, toX, to.centerY);
}

export function bucketTimelineRowsForAgenda(
  scheduledRows: readonly BoardTimelineRow[],
  unscheduledRows: readonly BoardTimelineRow[],
  nowMs = Date.now(),
): GanttAgendaBucket[] {
  const todayStart = new Date(nowMs);
  todayStart.setHours(0, 0, 0, 0);
  const todayEnd = todayStart.getTime() + DAY_MS;
  const weekEnd = todayStart.getTime() + 7 * DAY_MS;

  const overdue: BoardTimelineRow[] = [];
  const today: BoardTimelineRow[] = [];
  const thisWeek: BoardTimelineRow[] = [];
  const later: BoardTimelineRow[] = [];

  for (const row of scheduledRows) {
    const due = row.dueAt ?? row.startAt;
    if (due == null) continue;
    const closed = row.status === "done" || row.status === "canceled";
    if (!closed && due < todayStart.getTime()) {
      overdue.push(row);
    } else if (due < todayEnd) {
      today.push(row);
    } else if (due < weekEnd) {
      thisWeek.push(row);
    } else {
      later.push(row);
    }
  }

  const buckets: GanttAgendaBucket[] = [
    { key: "overdue", label: "已逾期", rows: overdue },
    { key: "today", label: "今日", rows: today },
    { key: "this_week", label: "本周", rows: thisWeek },
    { key: "later", label: "更晚", rows: later },
    { key: "unscheduled", label: "未排期", rows: [...unscheduledRows] },
  ];
  return buckets.filter((b) => b.rows.length > 0);
}
