import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  BatchTimelineScheduleInputSchema,
  computeCascadeScheduleUpdates,
  computeTimelineBars,
  projectBoardWorkEntries,
  type BatchTimelineScheduleInput,
  type BoardTimelineResponse,
  type BoardWorkEntry,
  type Task,
  type TimelineAssignmentLike,
  type TimelineTicketLike,
  type WorkItem,
  type WorkItemDependency,
} from "@gamestudio/protocol";
import type { AuthUser } from "../auth/auth-service.js";
import type { DispatcherService, OrcaWorkerJob } from "../services/dispatcher-service.js";
import { ServiceError, parseWithSchema } from "../services/json-helpers.js";
import type { TaskService } from "../services/task-service.js";
import type { MemberOrgAclService } from "./member-org-acl.js";
import type { WorkItemActor, WorkItemListFilter, WorkItemService } from "./work-item-service.js";

interface DepRow {
  item_id: string;
  depends_on_item_id: string;
  dep_type: WorkItemDependency["depType"];
  lag_hours: number;
  created_at: number;
}

interface TicketRow {
  id: string;
  title: string;
  item_id: string | null;
  status: string;
  provider_id: string;
  model_id: string | null;
  created_at: number;
  ended_at: number | null;
}

interface AssignmentRow {
  id: string;
  ticket_id: string;
  provider_id: string;
  model_id: string | null;
  status: string;
  started_at: number | null;
  ended_at: number | null;
  created_at: number;
}

/**
 * Projects unified Kanban Board entries (zero duplicate cards, OD-3) and
 * pure Gantt/timeline projections with atomic batch rescheduling + optional cascade.
 */
export class BoardTimelineService {
  constructor(
    private readonly db: Database.Database,
    private readonly workItemService: WorkItemService,
    private readonly dispatcherService: DispatcherService,
    private readonly taskService: TaskService,
    private readonly memberOrgAclService: MemberOrgAclService,
  ) {}

  getProjectBoard(
    projectId: string,
    query: WorkItemListFilter & { expandLinkedTickets?: boolean } = {},
  ): {
    entries: BoardWorkEntry<OrcaWorkerJob, Task>[];
    workItems: WorkItem[];
    jobs: OrcaWorkerJob[];
    dagTasks: Task[];
    summary: {
      workItemCount: number;
      standaloneTicketCount: number;
      legacyDagTaskCount: number;
    };
  } {
    const workItems = this.workItemService.listWorkItems(projectId, query);
    const allWorkItems = this.workItemService.listWorkItems(projectId, { includeArchived: false });
    const state = this.dispatcherService.getThreadState(projectId);
    const jobs: OrcaWorkerJob[] = state.jobs ?? [];
    const dagTasks = this.taskService.listTasks(projectId);
    const linkedTicketIdsByItemId = this.workItemService.getLinkedTicketIdsByItemMap(projectId);

    // Filter out jobs already owned by ANY active work item even if the work item filter hides it
    const filteredIds = new Set(workItems.map((i) => i.id));
    const claimedByHidden = new Set<string>();
    for (const item of allWorkItems) {
      if (filteredIds.has(item.id)) continue;
      for (const tid of linkedTicketIdsByItemId.get(item.id) ?? []) {
        claimedByHidden.add(tid);
      }
    }
    const visibleJobs = query.expandLinkedTickets
      ? jobs
      : jobs.filter((j) => !claimedByHidden.has(j.id));

    const entries = projectBoardWorkEntries<OrcaWorkerJob, Task>({
      workItems,
      jobs: visibleJobs,
      dagTasks,
      linkedTicketIdsByItemId,
      expandLinkedTickets: query.expandLinkedTickets === true,
    });

    return {
      entries,
      workItems,
      jobs,
      dagTasks,
      summary: {
        workItemCount: entries.filter((e) => e.kind === "work_item").length,
        standaloneTicketCount: entries.filter((e) => e.kind === "standalone_ticket").length,
        legacyDagTaskCount: entries.filter((e) => e.kind === "legacy_dag_task").length,
      },
    };
  }

  getProjectTimeline(
    projectId: string,
    query: WorkItemListFilter & { nowMs?: number } = {},
  ): BoardTimelineResponse {
    const items = this.workItemService.listWorkItems(projectId, {
      ...query,
      includeArchived: false,
    });
    const depRows = this.db
      .prepare(
        `SELECT d.item_id, d.depends_on_item_id, d.dep_type, d.lag_hours, d.created_at
         FROM work_item_dependencies d
         JOIN work_items w ON w.id = d.item_id
         WHERE w.project_id = ? AND w.archived_at IS NULL`,
      )
      .all(projectId) as DepRow[];
    const dependencies: WorkItemDependency[] = depRows.map((d) => ({
      itemId: d.item_id,
      dependsOnItemId: d.depends_on_item_id,
      depType: d.dep_type,
      lagHours: d.lag_hours,
      createdAt: d.created_at,
    }));

    const ticketRows = this.db
      .prepare(
        `SELECT id, title, item_id, status, provider_id, model_id, created_at, ended_at
         FROM scheduling_tickets
         WHERE project_id = ? AND archived_at IS NULL`,
      )
      .all(projectId) as TicketRow[];
    const tickets: TimelineTicketLike[] = ticketRows.map((t) => ({
      id: t.id,
      title: t.title,
      itemId: t.item_id,
      status: t.status,
      providerId: t.provider_id,
      modelId: t.model_id,
      createdAt: t.created_at,
      endedAt: t.ended_at,
    }));

    const ticketIds = tickets.map((t) => t.id);
    const assignments: TimelineAssignmentLike[] =
      ticketIds.length > 0
        ? (
            this.db
              .prepare(
                `SELECT id, ticket_id, provider_id, model_id, status, started_at, ended_at, created_at
                 FROM scheduling_assignments
                 WHERE ticket_id IN (${ticketIds.map(() => "?").join(", ")})`,
              )
              .all(...ticketIds) as AssignmentRow[]
          ).map((a) => ({
            id: a.id,
            ticketId: a.ticket_id,
            providerId: a.provider_id,
            modelId: a.model_id,
            status: a.status,
            startedAt: a.started_at,
            endedAt: a.ended_at,
            createdAt: a.created_at,
          }))
        : [];

    const linkedTicketIdsByItemId = this.workItemService.getLinkedTicketIdsByItemMap(projectId);
    return computeTimelineBars({
      projectId,
      items,
      dependencies,
      tickets,
      assignments,
      linkedTicketIdsByItemId,
      nowMs: query.nowMs,
    });
  }

  batchUpdateTimelineSchedule(
    projectId: string,
    rawInput: BatchTimelineScheduleInput,
    user: AuthUser,
    actor: WorkItemActor,
  ): { updatedItems: WorkItem[]; cascadedCount: number; timeline: BoardTimelineResponse } {
    this.memberOrgAclService.assertOrgPermission(user, "plan_schedule", projectId);
    const input = parseWithSchema(
      BatchTimelineScheduleInputSchema,
      rawInput,
      "INVALID_BATCH_SCHEDULE_INPUT",
    );

    const allRows = this.db
      .prepare(
        "SELECT id, start_at, due_at, version FROM work_items WHERE project_id = ? AND archived_at IS NULL",
      )
      .all(projectId) as Array<{
      id: string;
      start_at: number | null;
      due_at: number | null;
      version: number;
    }>;
    const rowById = new Map(allRows.map((r) => [r.id, r]));

    // Validate all requested items & versions before applying any update
    for (const u of input.updates) {
      const existing = rowById.get(u.itemId);
      if (!existing) {
        throw new ServiceError(`Work item '${u.itemId}' not found`, 404, "WORK_ITEM_NOT_FOUND");
      }
      if (existing.version !== u.expectedVersion) {
        throw new ServiceError(
          `排期冲突：任务「${u.itemId}」版本已变更为 v${existing.version}，请刷新后重试`,
          409,
          "ITEM_VERSION_CONFLICT",
        );
      }
      const nextStart = u.startAt !== undefined ? u.startAt : existing.start_at;
      const nextDue = u.dueAt !== undefined ? u.dueAt : existing.due_at;
      if (nextStart != null && nextDue != null && nextDue < nextStart) {
        throw new ServiceError("截止时间不能早于开始时间", 400, "INVALID_DATE_RANGE");
      }
    }

    const depRows = input.cascadeDownstream
      ? (this.db
          .prepare(
            `SELECT d.item_id, d.depends_on_item_id, d.dep_type
             FROM work_item_dependencies d
             JOIN work_items w ON w.id = d.item_id
             WHERE w.project_id = ? AND w.archived_at IS NULL`,
          )
          .all(projectId) as Array<{
          item_id: string;
          depends_on_item_id: string;
          dep_type: WorkItemDependency["depType"];
        }>)
      : [];

    const appliedMap = new Map<string, { startAt: number | null; dueAt: number | null }>();
    const updatedIds: string[] = [];
    let cascadedCount = 0;

    this.db.transaction(() => {
      const now = Date.now();
      for (const u of input.updates) {
        const existing = rowById.get(u.itemId)!;
        const nextStart = u.startAt !== undefined ? u.startAt : existing.start_at;
        const nextDue = u.dueAt !== undefined ? u.dueAt : existing.due_at;
        const res = this.db
          .prepare(
            `UPDATE work_items SET start_at = ?, due_at = ?, version = version + 1, updated_at = ?
             WHERE id = ? AND project_id = ? AND version = ?`,
          )
          .run(nextStart, nextDue, now, u.itemId, projectId, u.expectedVersion);
        if (res.changes === 0) {
          throw new ServiceError("排期冲突：任务版本已变更", 409, "ITEM_VERSION_CONFLICT");
        }
        appliedMap.set(u.itemId, { startAt: nextStart, dueAt: nextDue });
        updatedIds.push(u.itemId);
        this.db
          .prepare(
            `INSERT INTO work_item_events (id, item_id, actor_member_id, actor_user_id, kind, body_md, payload_json, created_at)
             VALUES (?, ?, ?, ?, 'schedule', '', ?, ?)`,
          )
          .run(
            `wie-${crypto.randomUUID().slice(0, 12)}`,
            u.itemId,
            actor.memberId ?? null,
            actor.userId ?? null,
            JSON.stringify({ startAt: nextStart, dueAt: nextDue, source: "timeline_drag" }),
            now,
          );

        if (input.cascadeDownstream && existing.due_at != null && nextDue != null) {
          const deltaMs = nextDue - existing.due_at;
          if (deltaMs !== 0) {
            const cascaded = computeCascadeScheduleUpdates({
              items: allRows.map((r) => ({
                id: r.id,
                startAt: appliedMap.get(r.id)?.startAt ?? r.start_at,
                dueAt: appliedMap.get(r.id)?.dueAt ?? r.due_at,
                version: r.version,
              })),
              dependencies: depRows.map((d) => ({
                itemId: d.item_id,
                dependsOnItemId: d.depends_on_item_id,
                depType: d.dep_type,
              })),
              rootItemId: u.itemId,
              deltaMs,
            });
            for (const c of cascaded) {
              if (appliedMap.has(c.itemId)) continue;
              this.db
                .prepare(
                  `UPDATE work_items SET start_at = ?, due_at = ?, version = version + 1, updated_at = ?
                   WHERE id = ? AND project_id = ?`,
                )
                .run(c.startAt, c.dueAt, now, c.itemId, projectId);
              appliedMap.set(c.itemId, { startAt: c.startAt, dueAt: c.dueAt });
              updatedIds.push(c.itemId);
              cascadedCount += 1;
            }
          }
        }
      }
    })();

    const updatedItems: WorkItem[] = [];
    for (const itemId of updatedIds) {
      const item = this.workItemService.getWorkItem(projectId, itemId);
      if (item) {
        updatedItems.push(item);
      }
    }
    const timeline = this.getProjectTimeline(projectId);
    return { updatedItems, cascadedCount, timeline };
  }
}
