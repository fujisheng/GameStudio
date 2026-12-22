import { z } from "zod";
import { OrgMemberSummarySchema } from "./org.js";
import {
  WorkItemDepTypeSchema,
  WorkItemHealthFlagSchema,
  WorkItemPrioritySchema,
  WorkItemStatusSchema,
  WorkItemTypeSchema,
  type WorkItem,
  type WorkItemDepType,
  type WorkItemDependency,
  type WorkItemHealthFlag,
  evaluateWorkItemHealth,
} from "./work-items.js";

export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;

export const GanttZoomLevelSchema = z.enum(["day", "week", "month"]);
export type GanttZoomLevel = z.infer<typeof GanttZoomLevelSchema>;

export const TimelineBarSourceSchema = z.enum([
  "explicit",
  "estimated",
  "inferred_dependency",
  "actual_only",
  "unscheduled",
]);
export type TimelineBarSource = z.infer<typeof TimelineBarSourceSchema>;

export const BoardTimelineExecutionSegmentSchema = z.object({
  id: z.string().min(1),
  ticketId: z.string().min(1),
  assignmentId: z.string().nullable().default(null),
  itemId: z.string().nullable().default(null),
  title: z.string().default(""),
  status: z.string().min(1),
  providerId: z.string().default(""),
  modelId: z.string().nullable().default(null),
  startAt: z.number().int().nonnegative(),
  endAt: z.number().int().nullable().default(null),
  isRunning: z.boolean().default(false),
});
export type BoardTimelineExecutionSegment = z.infer<
  typeof BoardTimelineExecutionSegmentSchema
>;

export const BoardTimelineRowSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(["work_item", "standalone_ticket"]),
  number: z.number().int().positive().nullable().default(null),
  title: z.string().min(1),
  itemType: WorkItemTypeSchema.default("task"),
  status: z.union([WorkItemStatusSchema, z.string()]),
  priority: WorkItemPrioritySchema.default("p2"),
  phaseName: z.string().default(""),
  parentItemId: z.string().nullable().default(null),
  owner: OrgMemberSummarySchema.nullable().default(null),
  assignee: OrgMemberSummarySchema.nullable().default(null),
  startAt: z.number().int().nullable().default(null),
  dueAt: z.number().int().nullable().default(null),
  actualStartAt: z.number().int().nullable().default(null),
  completedAt: z.number().int().nullable().default(null),
  barSource: TimelineBarSourceSchema.default("unscheduled"),
  isMilestone: z.boolean().default(false),
  progressPct: z.number().int().min(0).max(100).default(0),
  healthFlags: z.array(WorkItemHealthFlagSchema).default([]),
  version: z.number().int().positive().default(1),
  canEditSchedule: z.boolean().default(true),
  executions: z.array(BoardTimelineExecutionSegmentSchema).default([]),
});
export type BoardTimelineRow = z.infer<typeof BoardTimelineRowSchema>;

export const BoardTimelineLinkSchema = z.object({
  id: z.string().min(1),
  fromItemId: z.string().min(1),
  toItemId: z.string().min(1),
  depType: WorkItemDepTypeSchema,
  lagHours: z.number().default(0),
  violated: z.boolean().default(false),
  violationHours: z.number().nonnegative().default(0),
});
export type BoardTimelineLink = z.infer<typeof BoardTimelineLinkSchema>;

export const BoardTimelineResponseSchema = z.object({
  projectId: z.string().min(1),
  nowMs: z.number().int().nonnegative(),
  rangeStartAt: z.number().int().nonnegative(),
  rangeEndAt: z.number().int().nonnegative(),
  rows: z.array(BoardTimelineRowSchema),
  unscheduledRows: z.array(BoardTimelineRowSchema),
  links: z.array(BoardTimelineLinkSchema),
});
export type BoardTimelineResponse = z.infer<typeof BoardTimelineResponseSchema>;

export const BatchTimelineUpdateItemSchema = z.object({
  itemId: z.string().trim().min(1),
  expectedVersion: z.number().int().positive(),
  startAt: z.number().int().nullable().optional(),
  dueAt: z.number().int().nullable().optional(),
});
export type BatchTimelineUpdateItem = z.infer<typeof BatchTimelineUpdateItemSchema>;

export const BatchTimelineScheduleInputSchema = z.object({
  updates: z.array(BatchTimelineUpdateItemSchema).min(1).max(100),
  cascadeDownstream: z.boolean().optional().default(false),
});
export type BatchTimelineScheduleInput = z.infer<typeof BatchTimelineScheduleInputSchema>;

export interface TimelineTicketLike {
  id: string;
  title: string;
  itemId?: string | null;
  status: string;
  providerId?: string;
  modelId?: string | null;
  startedAt?: number | null;
  createdAt: number;
  endedAt?: number | null;
}

export interface TimelineAssignmentLike {
  id: string;
  ticketId: string;
  providerId: string;
  modelId?: string | null;
  status: string;
  startedAt?: number | null;
  endedAt?: number | null;
  createdAt: number;
}

function defaultDurationMs(estimateHours: number | null | undefined): number {
  const hours = estimateHours && estimateHours > 0 ? estimateHours : 8;
  return Math.max(HOUR_MS, Math.round((hours / 8) * DAY_MS));
}

function isLinkViolated(
  depType: WorkItemDepType,
  from: { startAt: number | null; dueAt: number | null },
  to: { startAt: number | null; dueAt: number | null },
  lagHours: number,
): { violated: boolean; violationHours: number } {
  const lagMs = lagHours * HOUR_MS;
  if (depType === "finish_to_start" || depType === "blocks") {
    if (from.dueAt != null && to.startAt != null && to.startAt < from.dueAt + lagMs) {
      return {
        violated: true,
        violationHours: Math.round(((from.dueAt + lagMs - to.startAt) / HOUR_MS) * 10) / 10,
      };
    }
  } else if (depType === "start_to_start") {
    if (from.startAt != null && to.startAt != null && to.startAt < from.startAt + lagMs) {
      return {
        violated: true,
        violationHours: Math.round(((from.startAt + lagMs - to.startAt) / HOUR_MS) * 10) / 10,
      };
    }
  } else if (depType === "finish_to_finish") {
    if (from.dueAt != null && to.dueAt != null && to.dueAt < from.dueAt + lagMs) {
      return {
        violated: true,
        violationHours: Math.round(((from.dueAt + lagMs - to.dueAt) / HOUR_MS) * 10) / 10,
      };
    }
  } else if (depType === "start_to_finish") {
    if (from.startAt != null && to.dueAt != null && to.dueAt < from.startAt + lagMs) {
      return {
        violated: true,
        violationHours: Math.round(((from.startAt + lagMs - to.dueAt) / HOUR_MS) * 10) / 10,
      };
    }
  }
  return { violated: false, violationHours: 0 };
}

/**
 * Pure Gantt/timeline projection engine:
 * - Explicit start/due -> solid plan bar
 * - Only one date -> estimateHours (default 8h = 1 day) dashed bar
 * - No dates with dated upstream FS/blocks -> inferred dashed bar
 * - Linked CLI tickets -> execution segments overlaid on item bar
 * - Standalone tickets -> read-only actual_only bars
 * - Completely unscheduled items -> unscheduledRows tray (OD-4)
 */
export function computeTimelineBars(input: {
  projectId: string;
  items: readonly WorkItem[];
  dependencies: readonly WorkItemDependency[];
  tickets?: readonly TimelineTicketLike[];
  assignments?: readonly TimelineAssignmentLike[];
  linkedTicketIdsByItemId?: ReadonlyMap<string, readonly string[]>;
  nowMs?: number;
}): BoardTimelineResponse {
  const nowMs = input.nowMs ?? Date.now();
  const tickets = input.tickets ?? [];
  const assignments = input.assignments ?? [];
  const itemById = new Map(input.items.map((i) => [i.id, i]));
  const ticketById = new Map(tickets.map((t) => [t.id, t]));

  const assignmentsByTicket = new Map<string, TimelineAssignmentLike[]>();
  for (const a of assignments) {
    const list = assignmentsByTicket.get(a.ticketId) ?? [];
    list.push(a);
    assignmentsByTicket.set(a.ticketId, list);
  }

  const claimedTicketIds = new Set<string>();
  const ticketsByItem = new Map<string, TimelineTicketLike[]>();
  const attachTicket = (itemId: string, ticket: TimelineTicketLike) => {
    if (!itemById.has(itemId)) return;
    const list = ticketsByItem.get(itemId) ?? [];
    if (!list.some((x) => x.id === ticket.id)) {
      list.push(ticket);
      ticketsByItem.set(itemId, list);
    }
    claimedTicketIds.add(ticket.id);
  };
  for (const t of tickets) {
    if (t.itemId && itemById.has(t.itemId)) attachTicket(t.itemId, t);
  }
  if (input.linkedTicketIdsByItemId) {
    for (const [itemId, tids] of input.linkedTicketIdsByItemId.entries()) {
      for (const tid of tids) {
        const t = ticketById.get(tid);
        if (t) attachTicket(itemId, t);
      }
    }
  }

  const upstreamDeps = new Map<string, WorkItemDependency[]>();
  for (const dep of input.dependencies) {
    if (itemById.has(dep.itemId) && itemById.has(dep.dependsOnItemId)) {
      const list = upstreamDeps.get(dep.itemId) ?? [];
      list.push(dep);
      upstreamDeps.set(dep.itemId, list);
    }
  }

  // First pass: resolve explicit / estimated dates
  const resolvedDates = new Map<
    string,
    { startAt: number | null; dueAt: number | null; barSource: TimelineBarSource }
  >();
  for (const item of input.items) {
    const dur = defaultDurationMs(item.estimateHours);
    if (item.isMilestone && item.dueAt != null) {
      resolvedDates.set(item.id, { startAt: item.dueAt, dueAt: item.dueAt, barSource: "explicit" });
    } else if (item.startAt != null && item.dueAt != null) {
      resolvedDates.set(item.id, {
        startAt: item.startAt,
        dueAt: Math.max(item.startAt, item.dueAt),
        barSource: "explicit",
      });
    } else if (item.startAt != null) {
      resolvedDates.set(item.id, {
        startAt: item.startAt,
        dueAt: item.startAt + dur,
        barSource: "estimated",
      });
    } else if (item.dueAt != null) {
      resolvedDates.set(item.id, {
        startAt: item.dueAt - dur,
        dueAt: item.dueAt,
        barSource: "estimated",
      });
    } else {
      resolvedDates.set(item.id, { startAt: null, dueAt: null, barSource: "unscheduled" });
    }
  }

  // Second pass (up to N iterations): infer dates for unscheduled items with dated FS/blocks upstreams
  const maxPasses = Math.min(8, input.items.length + 1);
  for (let pass = 0; pass < maxPasses; pass += 1) {
    let changed = false;
    for (const item of input.items) {
      const cur = resolvedDates.get(item.id)!;
      if (cur.barSource !== "unscheduled") continue;
      const deps = (upstreamDeps.get(item.id) ?? []).filter(
        (d) => d.depType === "finish_to_start" || d.depType === "blocks",
      );
      let maxUpstreamEnd = Number.NEGATIVE_INFINITY;
      for (const dep of deps) {
        const up = resolvedDates.get(dep.dependsOnItemId);
        if (up && up.dueAt != null) {
          maxUpstreamEnd = Math.max(maxUpstreamEnd, up.dueAt + dep.lagHours * HOUR_MS);
        }
      }
      if (Number.isFinite(maxUpstreamEnd)) {
        const dur = defaultDurationMs(item.estimateHours);
        resolvedDates.set(item.id, {
          startAt: Math.round(maxUpstreamEnd),
          dueAt: Math.round(maxUpstreamEnd + (item.isMilestone ? 0 : dur)),
          barSource: "inferred_dependency",
        });
        changed = true;
      }
    }
    if (!changed) break;
  }

  const buildExecutionSegments = (
    itemId: string | null,
    itemTickets: readonly TimelineTicketLike[],
  ): BoardTimelineExecutionSegment[] => {
    const segs: BoardTimelineExecutionSegment[] = [];
    for (const t of itemTickets) {
      const tAsgs = assignmentsByTicket.get(t.id) ?? [];
      if (tAsgs.length > 0) {
        for (const a of tAsgs) {
          const startAt = a.startedAt ?? a.createdAt;
          const isRunning = a.status === "running" || a.status === "pending";
          segs.push({
            id: a.id,
            ticketId: t.id,
            assignmentId: a.id,
            itemId,
            title: t.title,
            status: a.status,
            providerId: a.providerId,
            modelId: a.modelId ?? null,
            startAt,
            endAt: a.endedAt ?? (isRunning ? null : startAt + HOUR_MS),
            isRunning,
          });
        }
      } else {
        const startAt = t.startedAt ?? t.createdAt;
        const isRunning = t.status === "running" || t.status === "starting" || t.status === "queued";
        segs.push({
          id: `tkt-seg-${t.id}`,
          ticketId: t.id,
          assignmentId: null,
          itemId,
          title: t.title,
          status: t.status,
          providerId: t.providerId ?? "",
          modelId: t.modelId ?? null,
          startAt,
          endAt: t.endedAt ?? (isRunning ? null : startAt + HOUR_MS),
          isRunning,
        });
      }
    }
    return segs;
  };

  const rows: BoardTimelineRow[] = [];
  const unscheduledRows: BoardTimelineRow[] = [];

  for (const item of input.items) {
    const dates = resolvedDates.get(item.id)!;
    const ups = (upstreamDeps.get(item.id) ?? [])
      .map((d) => itemById.get(d.dependsOnItemId)?.status)
      .filter((s): s is WorkItem["status"] => Boolean(s));
    const healthFlags: WorkItemHealthFlag[] = evaluateWorkItemHealth(
      { ...item, startAt: dates.startAt, dueAt: dates.dueAt },
      nowMs,
      ups,
    );
    const executions = buildExecutionSegments(item.id, ticketsByItem.get(item.id) ?? []);
    const row: BoardTimelineRow = {
      id: item.id,
      kind: "work_item",
      number: item.number,
      title: item.title,
      itemType: item.itemType,
      status: item.status,
      priority: item.priority,
      phaseName: item.phaseName,
      parentItemId: item.parentItemId,
      owner: item.owner ?? null,
      assignee: item.assignee ?? null,
      startAt: dates.startAt,
      dueAt: dates.dueAt,
      actualStartAt: item.actualStartAt,
      completedAt: item.completedAt,
      barSource: dates.barSource,
      isMilestone: item.isMilestone,
      progressPct: item.progressPct,
      healthFlags,
      version: item.version,
      canEditSchedule: true,
      executions,
    };
    if (dates.barSource === "unscheduled") {
      unscheduledRows.push(row);
    } else {
      rows.push(row);
    }
  }

  for (const t of tickets) {
    if (claimedTicketIds.has(t.id)) continue;
    const startAt = t.startedAt ?? t.createdAt;
    const endAt = t.endedAt ?? (t.status === "done" || t.status === "merged" ? startAt + HOUR_MS : nowMs);
    rows.push({
      id: t.id,
      kind: "standalone_ticket",
      number: null,
      title: t.title,
      itemType: "ops",
      status: t.status,
      priority: "p2",
      phaseName: "独立工单",
      parentItemId: null,
      owner: null,
      assignee: null,
      startAt,
      dueAt: Math.max(startAt + HOUR_MS, endAt),
      actualStartAt: t.startedAt ?? t.createdAt,
      completedAt: t.endedAt ?? null,
      barSource: "actual_only",
      isMilestone: false,
      progressPct: t.status === "done" || t.status === "merged" ? 100 : t.status === "running" ? 50 : 0,
      healthFlags: [],
      version: 1,
      canEditSchedule: false,
      executions: buildExecutionSegments(null, [t]),
    });
  }

  const links: BoardTimelineLink[] = [];
  for (const dep of input.dependencies) {
    const fromDates = resolvedDates.get(dep.dependsOnItemId);
    const toDates = resolvedDates.get(dep.itemId);
    if (!fromDates || !toDates) continue;
    if (fromDates.barSource === "unscheduled" || toDates.barSource === "unscheduled") continue;
    const check = isLinkViolated(dep.depType, fromDates, toDates, dep.lagHours);
    links.push({
      id: `${dep.dependsOnItemId}->${dep.itemId}`,
      fromItemId: dep.dependsOnItemId,
      toItemId: dep.itemId,
      depType: dep.depType,
      lagHours: dep.lagHours,
      violated: check.violated,
      violationHours: check.violationHours,
    });
  }

  let rangeStartAt = nowMs - 7 * DAY_MS;
  let rangeEndAt = nowMs + 14 * DAY_MS;
  for (const row of rows) {
    if (row.startAt != null) rangeStartAt = Math.min(rangeStartAt, row.startAt - 2 * DAY_MS);
    if (row.dueAt != null) rangeEndAt = Math.max(rangeEndAt, row.dueAt + 3 * DAY_MS);
  }

  return {
    projectId: input.projectId,
    nowMs,
    rangeStartAt,
    rangeEndAt,
    rows,
    unscheduledRows,
    links,
  };
}

/**
 * Computes downstream schedule shifts when a root item moves by `deltaMs` and
 * `cascadeDownstream` is enabled. Traverses FS/blocks edges in BFS/topological order.
 */
export function computeCascadeScheduleUpdates(input: {
  items: ReadonlyArray<Pick<WorkItem, "id" | "startAt" | "dueAt" | "version">>;
  dependencies: ReadonlyArray<Pick<WorkItemDependency, "itemId" | "dependsOnItemId" | "depType">>;
  rootItemId: string;
  deltaMs: number;
}): Array<{ itemId: string; startAt: number | null; dueAt: number | null }> {
  if (!input.deltaMs) return [];
  const itemById = new Map(input.items.map((i) => [i.id, i]));
  const downstream = new Map<string, string[]>();
  for (const dep of input.dependencies) {
    if (dep.depType !== "finish_to_start" && dep.depType !== "blocks") continue;
    const list = downstream.get(dep.dependsOnItemId) ?? [];
    list.push(dep.itemId);
    downstream.set(dep.dependsOnItemId, list);
  }

  const visited = new Set<string>([input.rootItemId]);
  const queue: string[] = [...(downstream.get(input.rootItemId) ?? [])];
  const updates: Array<{ itemId: string; startAt: number | null; dueAt: number | null }> = [];

  while (queue.length > 0) {
    const curId = queue.shift()!;
    if (visited.has(curId)) continue;
    visited.add(curId);
    const item = itemById.get(curId);
    if (!item) continue;
    if (item.startAt != null || item.dueAt != null) {
      updates.push({
        itemId: curId,
        startAt: item.startAt != null ? item.startAt + input.deltaMs : null,
        dueAt: item.dueAt != null ? item.dueAt + input.deltaMs : null,
      });
    }
    for (const next of downstream.get(curId) ?? []) {
      if (!visited.has(next)) {
        queue.push(next);
      }
    }
  }
  return updates;
}
