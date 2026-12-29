import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  AddWorkItemDependencyInputSchema,
  AskHumanWorkItemInputSchema,
  AnswerWorkItemInputSchema,
  ClaimWorkItemInputSchema,
  CreateWorkItemChecklistInputSchema,
  CreateWorkItemInputSchema,
  ExecutionTelemetrySchema,
  SchedulingErrorCategorySchema,
  TransitionWorkItemInputSchema,
  UpdateWorkItemChecklistInputSchema,
  UpdateWorkItemInputSchema,
  WorkItemChecklistItemSchema,
  WorkItemDependencySchema,
  WorkItemEventSchema,
  WorkItemLinkSchema,
  WorkItemLinkedExplorePlanSummarySchema,
  WorkItemLinkedReportSummarySchema,
  WorkItemLinkedTicketSummarySchema,
  WorkItemNeedsYouPayloadSchema,
  WorkItemSchema,
  WorkItemTraceSummarySchema,
  deriveTaskLifecycleStage,
  detectWorkItemDependencyCycle,
  evaluateWorkItemHealth,
  isActiveLinkedTicketStatus,
  isActivelyExecutingPhase,
  isBotMemberKind,
  mapLegacyWorkspaceMode,
  normalizeTaskReportType,
  redactSensitiveText,
  rollupWorkItemProgress,
  validateWorkItemTransition,
  type AddWorkItemDependencyInput,
  type AnswerWorkItemInput,
  type AskHumanWorkItemInput,
  type ClaimWorkItemInput,
  type ExecutionAssigneeDisplay,
  type ExecutionPhase,
  type OrgMemberSummary,
  type TaskLifecycleStage,
  type TaskReportDiffFilesResponse,
  type TransitionWorkItemInput,
  type WorkItem,
  type WorkItemChecklistItem,
  type WorkItemDependency,
  type WorkItemDetail,
  type WorkItemEvent,
  type WorkItemEventKind,
  type WorkItemLink,
  type WorkItemLinkKind,
  type WorkItemLinkedExplorePlanSummary,
  type WorkItemLinkedReportSummary,
  type WorkItemLinkedTicketSummary,
  type WorkItemPriority,
  type WorkItemProgressMode,
  type WorkItemStatus,
  type WorkItemTraceSummary,
  type WorkItemType,
} from "@gamestudio/protocol";
import type { AuthUser } from "../auth/auth-service.js";
import {
  ServiceError,
  assertFound,
  parseJson,
  parseWithSchema,
  stringifyJson,
} from "../services/json-helpers.js";
import type { MemberIdentityService } from "./member-identity-service.js";
import type { MemberTemplateService } from "./member-template-service.js";
import type { OrgDecisionResolvedEvent } from "./org-hooks.js";

const DAY_MS = 86_400_000;
const DEFAULT_CHECKBACK_MS = 3 * DAY_MS;

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

interface WorkItemRow {
  id: string;
  project_id: string;
  number: number;
  parent_item_id: string | null;
  mission_id?: string | null;
  milestone_id: string | null;
  origin_message_id: string | null;
  legacy_task_id: string | null;
  title: string;
  description_md: string;
  done_means: string;
  item_type: WorkItemType;
  status: WorkItemStatus;
  priority: WorkItemPriority;
  labels_json: string;
  phase_name: string;
  owner_member_id: string;
  assignee_member_id: string | null;
  claimed_at: number | null;
  requester_member_id: string | null;
  reviewer_member_id: string | null;
  needs_you_member_id: string | null;
  needs_you_payload_json: string | null;
  start_at: number | null;
  due_at: number | null;
  actual_start_at: number | null;
  completed_at: number | null;
  estimate_hours: number | null;
  actual_hours: number | null;
  is_milestone: number;
  progress_pct: number;
  progress_mode: WorkItemProgressMode;
  waiting_note: string | null;
  waiting_wake_ref: string | null;
  checkback_at: number | null;
  blocked_reason: string | null;
  lifecycle_stage?: string | null;
  version: number;
  archived_at: number | null;
  archived_reason: string | null;
  created_at: number;
  updated_at: number;
}

interface ChecklistRow {
  id: string;
  item_id: string;
  title: string;
  is_done: number;
  assignee_member_id: string | null;
  sort_order: number;
  done_at: number | null;
  done_by_member_id: string | null;
  created_at: number;
}

interface DependencyRow {
  item_id: string;
  depends_on_item_id: string;
  dep_type: string;
  lag_hours: number;
  created_at: number;
}

interface EventRow {
  id: string;
  item_id: string;
  actor_member_id: string | null;
  actor_user_id: string | null;
  kind: string;
  body_md: string;
  payload_json: string;
  created_at: number;
}

interface LinkRow {
  id: string;
  item_id: string;
  kind: string;
  ref: string;
  meta_json: string;
  created_at: number;
}

interface LinkedTicketJobRow {
  id: string;
  task_title: string;
  status: string;
  ticket_status: string | null;
  agent_id: string;
  model_id: string | null;
  role_label: string;
  owner_member_id: string | null;
  explore_plan_id: string | null;
  branch_name: string | null;
  merge_commit_sha: string | null;
  started_at: number | null;
  created_at: number;
  updated_at: number;
  finished_at: number | null;
  item_id: string | null;
  execution_phase?: string | null;
  execution_telemetry_json?: string | null;
  error_category?: string | null;
  retained_reason?: string | null;
  requested_workspace_mode?: string | null;
  workspace_mode?: string | null;
}

export interface WorkItemActor {
  userId?: string | null;
  memberId?: string | null;
}

export interface WorkItemListFilter {
  status?: WorkItemStatus | "all";
  lifecycleStage?: TaskLifecycleStage | "all";
  assigneeMemberId?: string;
  ownerMemberId?: string;
  unclaimedOnly?: boolean;
  itemType?: WorkItemType | "all";
  priority?: WorkItemPriority | "all";
  missionId?: string;
  phaseName?: string;
  label?: string;
  q?: string;
  includeArchived?: boolean;
  onlyArchived?: boolean;
}

export interface WorkItemServiceOptions {
  onWorkItemUpdated?: (item: WorkItem) => void;
  onWorkItemClosed?: (item: WorkItem) => void;
  onInboxUpdated?: (userId: string) => void;
  onWorkItemSettled?: (event: {
    projectId: string;
    workItemId: string;
    missionId: string | null;
    status: string;
    actorMemberId: string | null;
  }) => void | Promise<void>;
  onAssigneeWakeRequested?: (event: {
    projectId: string;
    workItemId: string;
    missionId: string | null;
    title: string;
    summary: string;
    assigneeMemberId: string;
    actorMemberId: string | null;
  }) => void | Promise<void>;
  dispatchTicketForWorkItem?: (input: {
    projectId: string;
    item: WorkItem;
    title: string;
    mandate: string;
    roleLabel: string;
    taskType?: string;
    providerId?: string;
    modelId?: string | null;
    ownerMemberId: string;
    actor: WorkItemActor;
  }) => { ticketId: string } | Promise<{ ticketId: string }>;
  resolveDecisionCard?: (input: {
    projectId: string;
    messageId: string;
    choice?: string | null;
    freeText?: string | null;
    actor: WorkItemActor;
  }) => void | Promise<void>;
}

/**
 * Unified PM Work Item ledger service:
 * - Supports zero-ticket human tasks AND bot-delegated tasks linked to CLI tickets
 * - Atomic single-SQL optimistic-locked claim/unclaim
 * - Server-enforced status transitions & DFS dependency cycle rejection
 * - Full audit trail, checklists, links, watchers, Needs You inbox convergence
 */
export class WorkItemService {
  constructor(
    private readonly db: Database.Database,
    private readonly memberIdentityService: MemberIdentityService,
    private readonly memberTemplateService: MemberTemplateService,
    private readonly options: WorkItemServiceOptions = {},
  ) {}

  private buildMemberSummaryMap(memberIds: readonly (string | null | undefined)[]): Map<string, OrgMemberSummary> {
    const clean = memberIds.filter((id): id is string => Boolean(id && id.trim()));
    const summaries = this.memberIdentityService.getMemberSummariesByIds(clean);
    const out = new Map<string, OrgMemberSummary>();
    for (const [id, m] of summaries.entries()) {
      out.set(id, {
        id: m.id,
        kind: m.kind,
        displayName: m.displayName,
        slug: m.slug,
        userId: m.userId ?? null,
        avatar: m.avatar,
      });
    }
    return out;
  }

  private collectLinkedTicketIdsByItem(projectId: string, itemIds?: readonly string[]): Map<string, string[]> {
    const map = new Map<string, string[]>();
    const add = (itemId: string, ticketId: string) => {
      const list = map.get(itemId) ?? [];
      if (!list.includes(ticketId)) {
        list.push(ticketId);
        map.set(itemId, list);
      }
    };

    const ticketRows = this.db
      .prepare(
        `SELECT id, item_id FROM scheduling_tickets
         WHERE project_id = ? AND item_id IS NOT NULL`,
      )
      .all(projectId) as Array<{ id: string; item_id: string }>;
    for (const row of ticketRows) {
      if (!itemIds || itemIds.includes(row.item_id)) {
        add(row.item_id, row.id);
      }
    }

    const linkRows = this.db
      .prepare(
        `SELECT l.item_id, l.ref
         FROM work_item_links l
         JOIN work_items w ON w.id = l.item_id
         WHERE w.project_id = ? AND l.kind = 'ticket'`,
      )
      .all(projectId) as Array<{ item_id: string; ref: string }>;
    for (const row of linkRows) {
      if (!itemIds || itemIds.includes(row.item_id)) {
        add(row.item_id, row.ref);
      }
    }
    return map;
  }

  getLinkedTicketIdsByItemMap(projectId: string): Map<string, string[]> {
    return this.collectLinkedTicketIdsByItem(projectId);
  }

  private fetchLinkedTicketSummaries(
    projectId: string,
    linkedIdsByItem: ReadonlyMap<string, readonly string[]>,
  ): Map<string, WorkItemLinkedTicketSummary[]> {
    const allTicketIds = new Set<string>();
    for (const ids of linkedIdsByItem.values()) {
      for (const id of ids) allTicketIds.add(id);
    }
    const result = new Map<string, WorkItemLinkedTicketSummary[]>();
    if (allTicketIds.size === 0) return result;

    const idsArr = Array.from(allTicketIds);
    const placeholders = idsArr.map(() => "?").join(", ");
    const rows = this.db
      .prepare(
        `SELECT
           j.id, j.task_title, j.status, t.status AS ticket_status,
           j.agent_id, j.model_id, j.role_label,
           COALESCE(t.owner_member_id, j.owner_member_id) AS owner_member_id,
           t.explore_plan_id, t.branch_name, t.merge_commit_sha,
           j.started_at, j.created_at, j.updated_at, j.finished_at,
           COALESCE(t.item_id, j.item_id) AS item_id,
           t.execution_phase, t.execution_telemetry_json,
           t.error_category, t.retained_reason,
           t.requested_workspace_mode, t.workspace_mode
         FROM orca_worker_jobs j
         LEFT JOIN scheduling_tickets t ON t.id = j.id
         WHERE j.project_id = ? AND j.id IN (${placeholders})`,
      )
      .all(projectId, ...idsArr) as LinkedTicketJobRow[];

    const seenIds = new Set(rows.map((r) => r.id));
    const missingIds = idsArr.filter((id) => !seenIds.has(id));
    if (missingIds.length > 0) {
      const mPh = missingIds.map(() => "?").join(", ");
      const directRows = this.db
        .prepare(
          `SELECT
             id, title AS task_title, status, status AS ticket_status,
             COALESCE(provider_id, '') AS agent_id, model_id,
             COALESCE(role_label, '') AS role_label,
             owner_member_id, explore_plan_id, branch_name, merge_commit_sha,
             created_at AS started_at, created_at, updated_at, ended_at AS finished_at,
             item_id, execution_phase, execution_telemetry_json,
             error_category, retained_reason,
             requested_workspace_mode, workspace_mode
           FROM scheduling_tickets
           WHERE project_id = ? AND id IN (${mPh})`,
        )
        .all(projectId, ...missingIds) as LinkedTicketJobRow[];
      rows.push(...directRows);
    }

    const reportedTicketIds = new Set<string>();
    try {
      const repRows = this.db
        .prepare(
          `SELECT task_id FROM task_reports
           WHERE project_id = ? AND task_id IN (${placeholders})`,
        )
        .all(projectId, ...idsArr) as Array<{ task_id: string }>;
      for (const rr of repRows) reportedTicketIds.add(rr.task_id);
    } catch {
      // ignore stripped schemas missing task_reports
    }

    const byTicketId = new Map<string, WorkItemLinkedTicketSummary>();
    for (const r of rows) {
      const parsedTelemetry = r.execution_telemetry_json
        ? (() => {
            const raw = parseJson<unknown>(r.execution_telemetry_json, null);
            if (!raw || typeof raw !== "object") return null;
            const res = ExecutionTelemetrySchema.safeParse(raw);
            return res.success ? res.data : null;
          })()
        : null;
      const errCatParsed = r.error_category
        ? SchedulingErrorCategorySchema.safeParse(r.error_category)
        : null;
      const errorCategory = errCatParsed?.success
        ? errCatParsed.data
        : (parsedTelemetry?.errorCategory ?? null);
      const rawErrSummary = r.retained_reason ?? parsedTelemetry?.errorSummary ?? null;
      const errorSummary = rawErrSummary
        ? redactSensitiveText(rawErrSummary).slice(0, 500)
        : null;
      const workspaceMode = mapLegacyWorkspaceMode(
        r.requested_workspace_mode ?? parsedTelemetry?.workspaceMode ?? r.workspace_mode,
      );
      byTicketId.set(
        r.id,
        WorkItemLinkedTicketSummarySchema.parse({
          id: r.id,
          title: r.task_title,
          status: r.status,
          ticketStatus: r.ticket_status ?? null,
          agentId: r.agent_id,
          modelId: r.model_id ?? null,
          roleLabel: r.role_label,
          ownerMemberId: r.owner_member_id ?? null,
          explorePlanId: r.explore_plan_id ?? null,
          branchName: r.branch_name ?? null,
          mergeCommitSha: r.merge_commit_sha ?? null,
          hasReport: reportedTicketIds.has(r.id),
          startedAt: r.started_at ?? null,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
          finishedAt: r.finished_at ?? null,
          telemetry: parsedTelemetry,
          errorCategory,
          errorSummary,
          workspaceMode,
        }),
      );
    }

    for (const [itemId, tids] of linkedIdsByItem.entries()) {
      const summaries: WorkItemLinkedTicketSummary[] = [];
      for (const tid of tids) {
        const s = byTicketId.get(tid);
        if (s) summaries.push(s);
      }
      if (summaries.length > 0) {
        result.set(itemId, summaries);
      }
    }
    return result;
  }

  private hydrateWorkItemRows(projectId: string, rows: readonly WorkItemRow[]): WorkItem[] {
    if (rows.length === 0) return [];
    const nowMs = Date.now();
    const itemIds = rows.map((r) => r.id);
    const placeholders = itemIds.map(() => "?").join(", ");

    const linkedIdsByItem = this.collectLinkedTicketIdsByItem(projectId, itemIds);
    const linkedTicketsByItem = this.fetchLinkedTicketSummaries(projectId, linkedIdsByItem);

    const memberIds: (string | null)[] = [];
    for (const r of rows) {
      memberIds.push(r.owner_member_id, r.assignee_member_id, r.requester_member_id, r.reviewer_member_id);
    }
    for (const tickets of linkedTicketsByItem.values()) {
      for (const t of tickets) {
        memberIds.push(t.ownerMemberId ?? null);
      }
    }
    const memberMap = this.buildMemberSummaryMap(memberIds);

    const depRows = this.db
      .prepare(
        `SELECT item_id, depends_on_item_id FROM work_item_dependencies
         WHERE item_id IN (${placeholders})`,
      )
      .all(...itemIds) as Array<{ item_id: string; depends_on_item_id: string }>;
    const depsByItem = new Map<string, string[]>();
    const upstreamIds = new Set<string>();
    for (const d of depRows) {
      const list = depsByItem.get(d.item_id) ?? [];
      list.push(d.depends_on_item_id);
      depsByItem.set(d.item_id, list);
      upstreamIds.add(d.depends_on_item_id);
    }

    const upstreamStatusById = new Map<string, WorkItemStatus>();
    for (const r of rows) upstreamStatusById.set(r.id, r.status);
    const missingUpstreams = Array.from(upstreamIds).filter((id) => !upstreamStatusById.has(id));
    if (missingUpstreams.length > 0) {
      const uPh = missingUpstreams.map(() => "?").join(", ");
      const uRows = this.db
        .prepare(`SELECT id, status FROM work_items WHERE id IN (${uPh})`)
        .all(...missingUpstreams) as Array<{ id: string; status: WorkItemStatus }>;
      for (const u of uRows) upstreamStatusById.set(u.id, u.status);
    }

    const checklistRows = this.db
      .prepare(
        `SELECT item_id, COUNT(*) AS total, SUM(CASE WHEN is_done = 1 THEN 1 ELSE 0 END) AS done
         FROM work_item_checklists WHERE item_id IN (${placeholders}) GROUP BY item_id`,
      )
      .all(...itemIds) as Array<{ item_id: string; total: number; done: number }>;
    const checklistStats = new Map(checklistRows.map((c) => [c.item_id, c]));

    const commentRows = this.db
      .prepare(
        `SELECT item_id, COUNT(*) AS cnt FROM work_item_events
         WHERE item_id IN (${placeholders}) AND kind = 'comment' GROUP BY item_id`,
      )
      .all(...itemIds) as Array<{ item_id: string; cnt: number }>;
    const commentCounts = new Map(commentRows.map((c) => [c.item_id, c.cnt]));

    const childRows = this.db
      .prepare(
        `SELECT parent_item_id, COUNT(*) AS cnt FROM work_items
         WHERE parent_item_id IN (${placeholders}) AND archived_at IS NULL GROUP BY parent_item_id`,
      )
      .all(...itemIds) as Array<{ parent_item_id: string; cnt: number }>;
    const childCounts = new Map(childRows.map((c) => [c.parent_item_id, c.cnt]));

    // Batch 1: work_item_links for task_report and explore_plan
    const reportIdsByItem = new Map<string, Set<string>>();
    const planIdsByItem = new Map<string, Set<string>>();
    for (const row of rows) {
      const tickets = linkedTicketsByItem.get(row.id) ?? [];
      for (const t of tickets) {
        if (t.hasReport) {
          const rSet = reportIdsByItem.get(row.id) ?? new Set<string>();
          rSet.add(t.id);
          reportIdsByItem.set(row.id, rSet);
        }
        if (t.explorePlanId) {
          const pSet = planIdsByItem.get(row.id) ?? new Set<string>();
          pSet.add(t.explorePlanId);
          planIdsByItem.set(row.id, pSet);
        }
      }
      const linkedIds = linkedIdsByItem.get(row.id) ?? [];
      for (const tid of linkedIds) {
        const rSet = reportIdsByItem.get(row.id) ?? new Set<string>();
        rSet.add(tid);
        reportIdsByItem.set(row.id, rSet);
      }
    }
    const linkExtraRows = this.db
      .prepare(
        `SELECT item_id, kind, ref FROM work_item_links
         WHERE item_id IN (${placeholders}) AND kind IN ('task_report', 'explore_plan')`,
      )
      .all(...itemIds) as Array<{ item_id: string; kind: string; ref: string }>;
    for (const lr of linkExtraRows) {
      if (lr.kind === "task_report") {
        const rSet = reportIdsByItem.get(lr.item_id) ?? new Set<string>();
        rSet.add(lr.ref);
        reportIdsByItem.set(lr.item_id, rSet);
      } else if (lr.kind === "explore_plan") {
        const pSet = planIdsByItem.get(lr.item_id) ?? new Set<string>();
        pSet.add(lr.ref);
        planIdsByItem.set(lr.item_id, pSet);
      }
    }

    // Batch 2: task_reports metadata for all candidate report/ticket ids
    const allCandidateReportIds = new Set<string>();
    for (const s of reportIdsByItem.values()) {
      for (const id of s) allCandidateReportIds.add(id);
    }
    const reportMetaById = new Map<
      string,
      { taskId: string; reportType: string | null; updatedAt: number }
    >();
    if (allCandidateReportIds.size > 0) {
      try {
        const repIds = Array.from(allCandidateReportIds);
        const rPh = repIds.map(() => "?").join(", ");
        const repRows = this.db
          .prepare(
            `SELECT task_id, report_type, updated_at
             FROM task_reports
             WHERE project_id = ? AND task_id IN (${rPh})
             ORDER BY updated_at DESC`,
          )
          .all(projectId, ...repIds) as Array<{
          task_id: string;
          report_type: string | null;
          updated_at: number;
        }>;
        for (const rr of repRows) {
          reportMetaById.set(rr.task_id, {
            taskId: rr.task_id,
            reportType: rr.report_type,
            updatedAt: rr.updated_at,
          });
        }
      } catch {
        // ignore stripped schemas missing task_reports
      }
    }

    // Batch 3: explore_plans status for all candidate plan ids
    const allCandidatePlanIds = new Set<string>();
    for (const s of planIdsByItem.values()) {
      for (const id of s) allCandidatePlanIds.add(id);
    }
    const planStatusById = new Map<string, string>();
    if (allCandidatePlanIds.size > 0) {
      try {
        const pIds = Array.from(allCandidatePlanIds);
        const pPh = pIds.map(() => "?").join(", ");
        const pRows = this.db
          .prepare(
            `SELECT id, status FROM explore_plans
             WHERE project_id = ? AND id IN (${pPh})`,
          )
          .all(projectId, ...pIds) as Array<{ id: string; status: string }>;
        for (const pr of pRows) {
          planStatusById.set(pr.id, pr.status);
        }
      } catch {
        // ignore stripped schemas missing explore_plans
      }
    }

    // Batch 4: open report_annotations counts
    const openAnnotByTargetKey = new Map<string, number>();
    const allAnnotTargetKeys = new Set<string>();
    for (const id of reportMetaById.keys()) allAnnotTargetKeys.add(id);
    for (const id of allCandidatePlanIds) allAnnotTargetKeys.add(id);
    if (allAnnotTargetKeys.size > 0) {
      try {
        const tKeys = Array.from(allAnnotTargetKeys);
        const aPh = tKeys.map(() => "?").join(", ");
        const aRows = this.db
          .prepare(
            `SELECT target_kind, target_key, COUNT(*) AS cnt
             FROM report_annotations
             WHERE project_id = ? AND status = 'open'
               AND target_kind IN ('task_report', 'explore_plan')
               AND target_key IN (${aPh})
             GROUP BY target_kind, target_key`,
          )
          .all(projectId, ...tKeys) as Array<{
          target_kind: string;
          target_key: string;
          cnt: number;
        }>;
        for (const ar of aRows) {
          openAnnotByTargetKey.set(`${ar.target_kind}:${ar.target_key}`, ar.cnt);
        }
      } catch {
        // ignore stripped schemas missing report_annotations
      }
    }

    return rows.map((row) => {
      const depIds = depsByItem.get(row.id) ?? [];
      const upstreamStatuses = depIds
        .map((id) => upstreamStatusById.get(id))
        .filter((s): s is WorkItemStatus => Boolean(s));
      const needsYouPayload = row.needs_you_payload_json
        ? (() => {
            const parsed = WorkItemNeedsYouPayloadSchema.safeParse(
              parseJson<Record<string, unknown>>(row.needs_you_payload_json!, {}),
            );
            return parsed.success ? parsed.data : null;
          })()
        : null;
      const cl = checklistStats.get(row.id);
      const linkedTickets = linkedTicketsByItem.get(row.id) ?? [];
      const itemReports = Array.from(reportIdsByItem.get(row.id) ?? [])
        .map((rid) => reportMetaById.get(rid))
        .filter((r): r is NonNullable<typeof r> => Boolean(r))
        .sort((a, b) => b.updatedAt - a.updatedAt);
      const latestReport = itemReports[0] ?? null;
      const explorePlanIds = Array.from(planIdsByItem.get(row.id) ?? []);
      const explorePlansForItem = explorePlanIds
        .map((pid) => planStatusById.get(pid))
        .filter((st): st is string => Boolean(st))
        .map((st) => ({ status: st }));
      let openAnnotationCount = 0;
      for (const rep of itemReports) {
        openAnnotationCount += openAnnotByTargetKey.get(`task_report:${rep.taskId}`) ?? 0;
      }
      for (const pid of explorePlanIds) {
        openAnnotationCount += openAnnotByTargetKey.get(`explore_plan:${pid}`) ?? 0;
      }
      const storedStage =
        row.lifecycle_stage === "backlog" ||
        row.lifecycle_stage === "planning" ||
        row.lifecycle_stage === "executing" ||
        row.lifecycle_stage === "reviewing" ||
        row.lifecycle_stage === "completed"
          ? row.lifecycle_stage
          : null;
      const derivedLifecycle = deriveTaskLifecycleStage({
        status: row.status,
        lifecycleStage: storedStage,
        actualStartAt: row.actual_start_at,
        archivedAt: row.archived_at,
        needsYouPayload,
        linkedTickets,
        explorePlans: explorePlansForItem,
        hasPlan: explorePlanIds.length > 0,
        explorePlanIds,
        reportCount: itemReports.length,
      });
      const ownerSummary = memberMap.get(row.owner_member_id) ?? null;
      const assigneeSummary = row.assignee_member_id
        ? (memberMap.get(row.assignee_member_id) ?? null)
        : null;
      let effectiveAssignee: ExecutionAssigneeDisplay;
      if (assigneeSummary) {
        effectiveAssignee = {
          kind: "member",
          memberId: assigneeSummary.id,
          displayName: assigneeSummary.displayName,
          roleLabel: null,
          executorLabel: null,
        };
      } else if (linkedTickets.length > 0) {
        const sortedTickets = [...linkedTickets].sort((a, b) => {
          const aActive = isActiveLinkedTicketStatus(a.ticketStatus ?? a.status) ? 1 : 0;
          const bActive = isActiveLinkedTicketStatus(b.ticketStatus ?? b.status) ? 1 : 0;
          if (bActive !== aActive) return bActive - aActive;
          return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
        });
        const primary = sortedTickets[0]!;
        const ticketOwner = primary.ownerMemberId
          ? (memberMap.get(primary.ownerMemberId) ?? null)
          : ownerSummary;
        const executorLabel =
          [primary.agentId, primary.modelId].filter(Boolean).join(" / ") || null;
        const displayName =
          ticketOwner?.displayName && primary.roleLabel
            ? `${ticketOwner.displayName} · ${primary.roleLabel}`
            : ticketOwner?.displayName || primary.roleLabel || executorLabel || "执行 Agent";
        effectiveAssignee = {
          kind: "delegated_worker",
          memberId: primary.ownerMemberId ?? row.owner_member_id ?? null,
          displayName,
          roleLabel: primary.roleLabel || null,
          executorLabel,
        };
      } else {
        effectiveAssignee = {
          kind: "unassigned",
          memberId: null,
          displayName: "未指派",
          roleLabel: null,
          executorLabel: null,
        };
      }
      const itemBase = {
        id: row.id,
        projectId: row.project_id,
        number: row.number,
        parentItemId: row.parent_item_id,
        missionId: row.mission_id ?? null,
        milestoneId: row.milestone_id,
        originMessageId: row.origin_message_id,
        legacyTaskId: row.legacy_task_id,
        title: row.title,
        descriptionMd: row.description_md,
        doneMeans: row.done_means,
        itemType: row.item_type,
        status: row.status,
        priority: row.priority,
        labels: parseJson<string[]>(row.labels_json, []),
        phaseName: row.phase_name,
        ownerMemberId: row.owner_member_id,
        assigneeMemberId: row.assignee_member_id,
        claimedAt: row.claimed_at,
        requesterMemberId: row.requester_member_id,
        reviewerMemberId: row.reviewer_member_id,
        needsYouMemberId: row.needs_you_member_id,
        needsYouPayload,
        startAt: row.start_at,
        dueAt: row.due_at,
        actualStartAt: row.actual_start_at,
        completedAt: row.completed_at,
        estimateHours: row.estimate_hours,
        actualHours: row.actual_hours,
        isMilestone: row.is_milestone === 1,
        progressPct: row.progress_pct,
        progressMode: row.progress_mode,
        waitingNote: row.waiting_note,
        waitingWakeRef: row.waiting_wake_ref,
        checkbackAt: row.checkback_at,
        blockedReason: row.blocked_reason,
        version: row.version,
        archivedAt: row.archived_at,
        archivedReason: row.archived_reason,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        owner: ownerSummary,
        assignee: assigneeSummary,
        effectiveAssignee,
        requester: row.requester_member_id ? memberMap.get(row.requester_member_id) ?? null : null,
        reviewer: row.reviewer_member_id ? memberMap.get(row.reviewer_member_id) ?? null : null,
        linkedTickets,
        dependsOnItemIds: depIds,
        checklistTotal: cl?.total ?? 0,
        checklistDone: cl?.done ?? 0,
        commentCount: commentCounts.get(row.id) ?? 0,
        childCount: childCounts.get(row.id) ?? 0,
        healthFlags: evaluateWorkItemHealth(
          {
            status: row.status,
            dueAt: row.due_at,
            startAt: row.start_at,
            progressPct: row.progress_pct,
            isMilestone: row.is_milestone === 1,
          },
          nowMs,
          upstreamStatuses,
        ),
        lifecycleStage: derivedLifecycle.stage,
        reportCount: itemReports.length,
        latestReportId: latestReport?.taskId ?? null,
        latestReportType: latestReport?.reportType
          ? normalizeTaskReportType(latestReport.reportType)
          : null,
        hasPlan: explorePlanIds.length > 0,
        explorePlanIds,
        openAnnotationCount,
      };
      return WorkItemSchema.parse(itemBase);
    });
  }

  private getRow(projectId: string, itemId: string): WorkItemRow | undefined {
    return this.db
      .prepare("SELECT * FROM work_items WHERE id = ? AND project_id = ? LIMIT 1")
      .get(itemId, projectId) as WorkItemRow | undefined;
  }

  private recordEvent(
    itemId: string,
    kind: WorkItemEventKind,
    actor: WorkItemActor,
    bodyMd = "",
    payload: Record<string, unknown> = {},
  ): WorkItemEvent {
    const id = newId("wie");
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO work_item_events (id, item_id, actor_member_id, actor_user_id, kind, body_md, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, itemId, actor.memberId ?? null, actor.userId ?? null, kind, bodyMd, stringifyJson(payload), now);
    return WorkItemEventSchema.parse({
      id,
      itemId,
      actorMemberId: actor.memberId ?? null,
      actorUserId: actor.userId ?? null,
      kind,
      bodyMd,
      payload,
      createdAt: now,
    });
  }

  private emitUpdated(projectId: string, itemId: string): WorkItem {
    const item = this.getWorkItem(projectId, itemId)!;
    this.options.onWorkItemUpdated?.(item);
    return item;
  }

  private notifyMemberInbox(memberId: string | null | undefined): void {
    if (!memberId) return;
    const member = this.memberIdentityService.getMemberById(memberId);
    if (member?.userId) {
      this.options.onInboxUpdated?.(member.userId);
    }
  }

  private hasActiveLinkedTickets(projectId: string, itemId: string): boolean {
    const linkedIds = this.collectLinkedTicketIdsByItem(projectId, [itemId]).get(itemId) ?? [];
    if (linkedIds.length === 0) return false;
    const ph = linkedIds.map(() => "?").join(", ");
    const rows = this.db
      .prepare(
        `SELECT status FROM scheduling_tickets
         WHERE project_id = ? AND id IN (${ph}) AND archived_at IS NULL`,
      )
      .all(projectId, ...linkedIds) as Array<{ status: string }>;
    return rows.some((r) => isActiveLinkedTicketStatus(r.status));
  }

  private recomputeAutoProgress(
    projectId: string,
    itemId: string,
    incrementVersion = true,
  ): void {
    const row = this.getRow(projectId, itemId);
    if (!row || row.progress_mode === "manual") return;
    let nextPct = row.progress_pct;
    if (row.progress_mode === "auto_subtasks") {
      const checklists = this.db
        .prepare("SELECT is_done FROM work_item_checklists WHERE item_id = ?")
        .all(itemId) as Array<{ is_done: number }>;
      nextPct = rollupWorkItemProgress({
        status: row.status,
        progressMode: "auto_subtasks",
        progressPct: row.progress_pct,
        checklists: checklists.map((c) => ({ isDone: c.is_done === 1 })),
      });
    } else if (row.progress_mode === "auto_tickets") {
      const linkedIds = this.collectLinkedTicketIdsByItem(projectId, [itemId]).get(itemId) ?? [];
      const ticketStatuses =
        linkedIds.length > 0
          ? (this.db
              .prepare(
                `SELECT status FROM scheduling_tickets WHERE project_id = ? AND id IN (${linkedIds
                  .map(() => "?")
                  .join(", ")})`,
              )
              .all(projectId, ...linkedIds) as Array<{ status: string }>)
          : [];
      nextPct = rollupWorkItemProgress({
        status: row.status,
        progressMode: "auto_tickets",
        progressPct: row.progress_pct,
        lifecycleStage:
          row.lifecycle_stage === "backlog" ||
          row.lifecycle_stage === "planning" ||
          row.lifecycle_stage === "executing" ||
          row.lifecycle_stage === "reviewing" ||
          row.lifecycle_stage === "completed"
            ? row.lifecycle_stage
            : null,
        linkedTickets: ticketStatuses,
      });
    }
    if (nextPct !== row.progress_pct) {
      this.db
        .prepare(
          incrementVersion
            ? "UPDATE work_items SET progress_pct = ?, version = version + 1, updated_at = ? WHERE id = ?"
            : "UPDATE work_items SET progress_pct = ?, updated_at = ? WHERE id = ?",
        )
        .run(nextPct, Date.now(), itemId);
    }
  }

  private ensureMemberExists(memberId: string): void {
    const row = this.db
      .prepare("SELECT 1 FROM members WHERE id = ? LIMIT 1")
      .get(memberId);
    if (!row) {
      throw new ServiceError(`Member '${memberId}' not found`, 404, "MEMBER_NOT_FOUND");
    }
  }

  private ensureMissionValidForProject(projectId: string, missionId?: string | null): void {
    if (!missionId?.trim()) return;
    const row = this.db
      .prepare("SELECT id, project_id FROM supervisor_missions WHERE id = ? LIMIT 1")
      .get(missionId.trim()) as { id: string; project_id: string | null } | undefined;
    if (!row) {
      throw new ServiceError(`Mission '${missionId}' not found`, 404, "MISSION_NOT_FOUND");
    }
    if (row.project_id && row.project_id !== projectId) {
      throw new ServiceError(
        `Mission '${missionId}' does not belong to project '${projectId}'`,
        403,
        "MISSION_PROJECT_MISMATCH",
      );
    }
  }

  private maybeTriggerWorkItemSettled(item: WorkItem, actor: WorkItemActor = {}): void {
    if (!this.options.onWorkItemSettled || !item.missionId) return;
    if (item.status !== "done" && item.status !== "canceled" && item.status !== "blocked") {
      return;
    }
    try {
      Promise.resolve(
        this.options.onWorkItemSettled({
          projectId: item.projectId,
          workItemId: item.id,
          missionId: item.missionId,
          status: item.status,
          actorMemberId: actor.memberId ?? null,
        }),
      ).catch(() => {});
    } catch {
      // Non-fatal: work item transition already committed
    }
  }

  private maybeTriggerAssigneeWake(
    item: WorkItem,
    actor: WorkItemActor,
    notifyAssignee?: boolean,
  ): void {
    if (notifyAssignee === false) return;
    if (!item.assigneeMemberId) return;
    if (actor.memberId && actor.memberId === item.assigneeMemberId) return;
    if (!this.options.onAssigneeWakeRequested) return;
    const member = this.memberIdentityService.getMemberById(item.assigneeMemberId);
    if (!member || !isBotMemberKind(member.kind)) return;
    const pm = this.db
      .prepare(
        "SELECT 1 FROM project_members WHERE project_id = ? AND member_id = ? AND enabled = 1 LIMIT 1",
      )
      .get(item.projectId, item.assigneeMemberId);
    if (!pm) return;
    const detail = (item.descriptionMd || item.doneMeans || "").trim().replace(/\s+/g, " ");
    const prefix = `工作项 #${item.number} (${item.id})：${item.title}`;
    const raw = detail ? `${prefix} — ${detail}` : prefix;
    const summary = raw.length > 300 ? `${raw.slice(0, 299)}…` : raw;
    try {
      Promise.resolve(
        this.options.onAssigneeWakeRequested({
          projectId: item.projectId,
          workItemId: item.id,
          missionId: item.missionId ?? null,
          title: item.title,
          summary,
          assigneeMemberId: item.assigneeMemberId,
          actorMemberId: actor.memberId ?? null,
        }),
      ).catch(() => {});
    } catch {
      // Non-fatal: assignment already committed
    }
  }

  // ==================== Queries ====================

  listWorkItems(projectId: string, filter: WorkItemListFilter = {}): WorkItem[] {
    const clauses: string[] = ["project_id = ?"];
    const params: unknown[] = [projectId];

    if (filter.onlyArchived) {
      clauses.push("archived_at IS NOT NULL");
    } else if (!filter.includeArchived) {
      clauses.push("archived_at IS NULL");
    }
    if (filter.status && filter.status !== "all") {
      clauses.push("status = ?");
      params.push(filter.status);
    }
    if (filter.unclaimedOnly) {
      clauses.push("assignee_member_id IS NULL");
    } else if (filter.assigneeMemberId) {
      clauses.push("assignee_member_id = ?");
      params.push(filter.assigneeMemberId);
    }
    if (filter.ownerMemberId) {
      clauses.push("owner_member_id = ?");
      params.push(filter.ownerMemberId);
    }
    if (filter.itemType && filter.itemType !== "all") {
      clauses.push("item_type = ?");
      params.push(filter.itemType);
    }
    if (filter.priority && filter.priority !== "all") {
      clauses.push("priority = ?");
      params.push(filter.priority);
    }
    if (filter.missionId?.trim()) {
      clauses.push("mission_id = ?");
      params.push(filter.missionId.trim());
    }
    if (filter.phaseName) {
      clauses.push("phase_name = ?");
      params.push(filter.phaseName);
    }

    const rows = this.db
      .prepare(
        `SELECT * FROM work_items
         WHERE ${clauses.join(" AND ")}
         ORDER BY
           CASE priority WHEN 'p0' THEN 0 WHEN 'p1' THEN 1 WHEN 'p2' THEN 2 ELSE 3 END,
           COALESCE(due_at, 9999999999999) ASC,
           number DESC`,
      )
      .all(...params) as WorkItemRow[];

    let items = this.hydrateWorkItemRows(projectId, rows);
    if (filter.label) {
      const target = filter.label.trim().toLowerCase();
      items = items.filter((item) =>
        item.labels.some((l) => l.toLowerCase() === target),
      );
    }
    if (filter.q?.trim()) {
      const q = filter.q.trim().toLowerCase();
      items = items.filter((item) => {
        const hay = `WI-${item.number} #${item.number} ${item.title} ${item.descriptionMd} ${item.phaseName} ${item.labels.join(" ")}`.toLowerCase();
        return hay.includes(q);
      });
    }
    if (filter.lifecycleStage && filter.lifecycleStage !== "all") {
      items = items.filter((item) => item.lifecycleStage === filter.lifecycleStage);
    }
    return items;
  }

  getWorkItem(projectId: string, itemId: string): WorkItem | null {
    const row = this.getRow(projectId, itemId);
    if (!row) return null;
    return this.hydrateWorkItemRows(projectId, [row])[0] ?? null;
  }

  getWorkItemDetail(
    projectId: string,
    itemId: string,
    options?: {
      includeDiff?: boolean;
      getDiffFiles?: (ticketId: string) => TaskReportDiffFilesResponse | null;
    },
  ): WorkItemDetail {
    const item = assertFound(
      this.getWorkItem(projectId, itemId) ?? undefined,
      `Work item '${itemId}' not found`,
      "WORK_ITEM_NOT_FOUND",
    );
    const checklistRows = this.db
      .prepare(
        "SELECT * FROM work_item_checklists WHERE item_id = ? ORDER BY sort_order ASC, created_at ASC",
      )
      .all(itemId) as ChecklistRow[];
    const depRows = this.db
      .prepare("SELECT * FROM work_item_dependencies WHERE item_id = ? ORDER BY created_at ASC")
      .all(itemId) as DependencyRow[];
    const dependentRows = this.db
      .prepare(
        "SELECT * FROM work_item_dependencies WHERE depends_on_item_id = ? ORDER BY created_at ASC",
      )
      .all(itemId) as DependencyRow[];
    const watcherRows = this.db
      .prepare("SELECT member_id FROM work_item_watchers WHERE item_id = ?")
      .all(itemId) as Array<{ member_id: string }>;
    const eventRows = this.db
      .prepare("SELECT * FROM work_item_events WHERE item_id = ? ORDER BY created_at ASC")
      .all(itemId) as EventRow[];
    const linkRows = this.db
      .prepare("SELECT * FROM work_item_links WHERE item_id = ? ORDER BY created_at ASC")
      .all(itemId) as LinkRow[];

    const actorMemberIds = eventRows
      .map((e) => e.actor_member_id)
      .filter((id): id is string => Boolean(id));
    const actorUserIds = eventRows
      .map((e) => e.actor_user_id)
      .filter((id): id is string => Boolean(id));
    const watcherIds = watcherRows.map((w) => w.member_id);
    const watcherSummariesMap = this.buildMemberSummaryMap(watcherIds);
    const actorMembers = this.memberIdentityService.getMemberSummariesByIds(actorMemberIds);
    const actorUsers = this.memberIdentityService.getUserDisplayNamesByIds(actorUserIds);

    const linkedTicketIds = Array.from(
      new Set([
        ...(item.linkedTickets ?? []).map((t) => t.id),
        ...linkRows.filter((l) => l.kind === "ticket").map((l) => l.ref),
      ]),
    );
    const candidateReportIds = Array.from(
      new Set([
        ...linkedTicketIds,
        ...linkRows.filter((l) => l.kind === "task_report").map((l) => l.ref),
      ]),
    );
    const candidatePlanIds = Array.from(
      new Set([
        ...(item.explorePlanIds ?? []),
        ...linkRows.filter((l) => l.kind === "explore_plan").map((l) => l.ref),
        ...(item.linkedTickets ?? [])
          .map((t) => t.explorePlanId)
          .filter((id): id is string => Boolean(id)),
      ]),
    );

    // Open annotations lookup for linked reports
    const openAnnotByReport = new Map<string, number>();
    if (candidateReportIds.length > 0) {
      try {
        const aPh = candidateReportIds.map(() => "?").join(", ");
        const aRows = this.db
          .prepare(
            `SELECT target_key, COUNT(*) AS cnt FROM report_annotations
             WHERE project_id = ? AND target_kind = 'task_report' AND status = 'open'
               AND target_key IN (${aPh})
             GROUP BY target_key`,
          )
          .all(projectId, ...candidateReportIds) as Array<{
          target_key: string;
          cnt: number;
        }>;
        for (const ar of aRows) openAnnotByReport.set(ar.target_key, ar.cnt);
      } catch {
        // ignore stripped schemas
      }
    }

    const linkedReports: WorkItemLinkedReportSummary[] = [];
    if (candidateReportIds.length > 0) {
      try {
        const rPh = candidateReportIds.map(() => "?").join(", ");
        const rRows = this.db
          .prepare(
            `SELECT
               tr.task_id, tr.title, tr.report_type, tr.source, tr.executive_summary,
               tr.created_at, tr.updated_at,
               j.status AS job_status, j.preview_url,
               t.branch_name, t.merge_commit_sha
             FROM task_reports tr
             LEFT JOIN orca_worker_jobs j ON j.id = tr.task_id AND j.project_id = tr.project_id
             LEFT JOIN scheduling_tickets t ON t.id = tr.task_id AND t.project_id = tr.project_id
             WHERE tr.project_id = ? AND tr.task_id IN (${rPh})
             ORDER BY tr.updated_at DESC`,
          )
          .all(projectId, ...candidateReportIds) as Array<{
          task_id: string;
          title: string;
          report_type: string | null;
          source: string;
          executive_summary: string;
          created_at: number;
          updated_at: number;
          job_status: string | null;
          preview_url: string | null;
          branch_name: string | null;
          merge_commit_sha: string | null;
        }>;
        for (const rr of rRows) {
          linkedReports.push(
            WorkItemLinkedReportSummarySchema.parse({
              taskId: rr.task_id,
              title: rr.title,
              reportType: rr.report_type ? normalizeTaskReportType(rr.report_type) : null,
              source: rr.source,
              status: rr.job_status ?? "done",
              executiveSummary: rr.executive_summary ?? "",
              branchName: rr.branch_name ?? null,
              mergeCommitSha: rr.merge_commit_sha ?? null,
              previewUrl: rr.preview_url ?? null,
              openAnnotationCount: openAnnotByReport.get(rr.task_id) ?? 0,
              createdAt: rr.created_at,
              updatedAt: rr.updated_at,
            }),
          );
        }
      } catch {
        // ignore stripped schemas
      }
    }

    const linkedExplorePlans: WorkItemLinkedExplorePlanSummary[] = [];
    if (candidatePlanIds.length > 0) {
      try {
        const pPh = candidatePlanIds.map(() => "?").join(", ");
        const pRows = this.db
          .prepare(
            `SELECT id, title, status, lane, summary, preview_html_path,
                    expanded_ticket_ids_json, created_at, updated_at
             FROM explore_plans
             WHERE project_id = ? AND id IN (${pPh})
             ORDER BY updated_at DESC`,
          )
          .all(projectId, ...candidatePlanIds) as Array<{
          id: string;
          title: string;
          status: string;
          lane: string;
          summary: string;
          preview_html_path: string | null;
          expanded_ticket_ids_json: string | null;
          created_at: number;
          updated_at: number;
        }>;
        for (const pr of pRows) {
          linkedExplorePlans.push(
            WorkItemLinkedExplorePlanSummarySchema.parse({
              id: pr.id,
              title: pr.title,
              status: pr.status,
              lane: pr.lane,
              summary: pr.summary ?? "",
              previewHtmlPath: pr.preview_html_path ?? null,
              expandedTicketIds: parseJson<string[]>(pr.expanded_ticket_ids_json ?? "[]", []),
              createdAt: pr.created_at,
              updatedAt: pr.updated_at,
            }),
          );
        }
      } catch {
        // ignore stripped schemas
      }
    }

    let totalTraceEvents = 0;
    let latestEventAt: number | null = null;
    let latestEventTitle: string | null = null;
    if (linkedTicketIds.length > 0) {
      try {
        const tPh = linkedTicketIds.map(() => "?").join(", ");
        const aggRow = this.db
          .prepare(
            `SELECT COUNT(*) AS cnt, MAX(created_at) AS max_at
             FROM dispatch_execution_events
             WHERE project_id = ? AND job_id IN (${tPh})`,
          )
          .get(projectId, ...linkedTicketIds) as
          | { cnt: number; max_at: number | null }
          | undefined;
        totalTraceEvents = aggRow?.cnt ?? 0;
        if (totalTraceEvents > 0) {
          const latestRow = this.db
            .prepare(
              `SELECT title, created_at FROM dispatch_execution_events
               WHERE project_id = ? AND job_id IN (${tPh})
               ORDER BY created_at DESC LIMIT 1`,
            )
            .get(projectId, ...linkedTicketIds) as
            | { title: string; created_at: number }
            | undefined;
          latestEventAt = latestRow?.created_at ?? aggRow?.max_at ?? null;
          latestEventTitle = latestRow?.title ?? null;
        }
      } catch {
        // ignore stripped schemas
      }
    }

    let botTurnCount = 0;
    try {
      if (linkedTicketIds.length > 0) {
        const tPh = linkedTicketIds.map(() => "?").join(", ");
        const btRow = this.db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM bot_turns
             WHERE project_id = ? AND (trigger_item_id = ? OR trigger_ticket_id IN (${tPh}))`,
          )
          .get(projectId, itemId, ...linkedTicketIds) as { cnt: number } | undefined;
        botTurnCount = btRow?.cnt ?? 0;
      } else {
        const btRow = this.db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM bot_turns
             WHERE project_id = ? AND trigger_item_id = ?`,
          )
          .get(projectId, itemId) as { cnt: number } | undefined;
        botTurnCount = btRow?.cnt ?? 0;
      }
    } catch {
      // ignore stripped schemas
    }

    const traceSummary: WorkItemTraceSummary = WorkItemTraceSummarySchema.parse({
      totalEvents: totalTraceEvents,
      ticketCount: linkedTicketIds.length,
      botTurnCount,
      latestEventAt,
      latestEventTitle,
    });

    let diffSummaries: TaskReportDiffFilesResponse[] | undefined;
    if (options?.includeDiff && options.getDiffFiles && linkedTicketIds.length > 0) {
      diffSummaries = [];
      for (const tid of linkedTicketIds) {
        try {
          const summary = options.getDiffFiles(tid);
          if (summary) diffSummaries.push(summary);
        } catch {
          // non-fatal when git context is unavailable for a ticket
        }
      }
    }

    return {
      item,
      checklists: checklistRows.map((c) =>
        WorkItemChecklistItemSchema.parse({
          id: c.id,
          itemId: c.item_id,
          title: c.title,
          isDone: c.is_done === 1,
          assigneeMemberId: c.assignee_member_id,
          sortOrder: c.sort_order,
          doneAt: c.done_at,
          doneByMemberId: c.done_by_member_id,
          createdAt: c.created_at,
        }),
      ),
      dependencies: depRows.map((d) =>
        WorkItemDependencySchema.parse({
          itemId: d.item_id,
          dependsOnItemId: d.depends_on_item_id,
          depType: d.dep_type,
          lagHours: d.lag_hours,
          createdAt: d.created_at,
        }),
      ),
      dependents: dependentRows.map((d) =>
        WorkItemDependencySchema.parse({
          itemId: d.item_id,
          dependsOnItemId: d.depends_on_item_id,
          depType: d.dep_type,
          lagHours: d.lag_hours,
          createdAt: d.created_at,
        }),
      ),
      watcherMemberIds: watcherIds,
      watchers: watcherIds
        .map((id) => watcherSummariesMap.get(id))
        .filter((m): m is OrgMemberSummary => Boolean(m)),
      events: eventRows.map((e) =>
        WorkItemEventSchema.parse({
          id: e.id,
          itemId: e.item_id,
          actorMemberId: e.actor_member_id,
          actorUserId: e.actor_user_id,
          actorDisplayName:
            (e.actor_member_id ? actorMembers.get(e.actor_member_id)?.displayName : null) ??
            (e.actor_user_id ? actorUsers.get(e.actor_user_id) : null) ??
            null,
          kind: e.kind,
          bodyMd: e.body_md,
          payload: parseJson<Record<string, unknown>>(e.payload_json, {}),
          createdAt: e.created_at,
        }),
      ),
      links: linkRows.map((l) =>
        WorkItemLinkSchema.parse({
          id: l.id,
          itemId: l.item_id,
          kind: l.kind,
          ref: l.ref,
          meta: parseJson<Record<string, unknown>>(l.meta_json, {}),
          createdAt: l.created_at,
        }),
      ),
      linkedTickets: item.linkedTickets ?? [],
      linkedReports,
      linkedExplorePlans,
      traceSummary,
      ...(diffSummaries !== undefined ? { diffSummaries } : {}),
    };
  }

  // ==================== Mutations ====================

  createWorkItem(
    projectId: string,
    input: unknown,
    actor: WorkItemActor = {},
    extraMeta?: { originMessageId?: string | null; legacyTaskId?: string | null; notifyAssignee?: boolean },
  ): WorkItem {
    const rawNotify =
      extraMeta?.notifyAssignee !== undefined
        ? extraMeta.notifyAssignee
        : typeof (input as { notifyAssignee?: unknown } | null)?.notifyAssignee === "boolean"
          ? (input as { notifyAssignee: boolean }).notifyAssignee
          : true;
    const data = parseWithSchema(CreateWorkItemInputSchema, input, "INVALID_WORK_ITEM_INPUT");
    const ownerMemberId =
      data.ownerMemberId ??
      actor.memberId ??
      this.memberTemplateService.resolveDefaultOwnerMemberId(projectId) ??
      (() => {
        throw new ServiceError("无法确定任务负责人", 400, "MISSING_OWNER_MEMBER");
      })();
    this.ensureMemberExists(ownerMemberId);
    if (data.assigneeMemberId) {
      this.ensureMemberExists(data.assigneeMemberId);
    }
    this.ensureMissionValidForProject(projectId, data.missionId);
    if (data.startAt != null && data.dueAt != null && data.dueAt < data.startAt) {
      throw new ServiceError("截止时间不能早于开始时间", 400, "INVALID_DATE_RANGE");
    }

    const id = newId("wi");
    const now = Date.now();
    this.db.transaction(() => {
      const nextNumRow = this.db
        .prepare("SELECT COALESCE(MAX(number), 0) + 1 AS next_num FROM work_items WHERE project_id = ?")
        .get(projectId) as { next_num: number };
      const itemNumber = nextNumRow.next_num;

      this.db
        .prepare(
          `INSERT INTO work_items (
             id, project_id, number, parent_item_id, mission_id, milestone_id, origin_message_id, legacy_task_id,
             title, description_md, done_means, item_type, status, priority, labels_json, phase_name,
             owner_member_id, assignee_member_id, claimed_at, requester_member_id, reviewer_member_id,
             start_at, due_at, estimate_hours, is_milestone, progress_pct, progress_mode,
             version, created_at, updated_at
           ) VALUES (
             ?, ?, ?, ?, ?, ?, ?, ?,
             ?, ?, ?, ?, 'planned', ?, ?, ?,
             ?, ?, ?, ?, ?,
             ?, ?, ?, ?, ?, ?,
             1, ?, ?
           )`,
        )
        .run(
          id,
          projectId,
          itemNumber,
          data.parentItemId ?? null,
          data.missionId ?? null,
          data.milestoneId ?? null,
          extraMeta?.originMessageId ?? null,
          extraMeta?.legacyTaskId ?? null,
          data.title,
          data.descriptionMd,
          data.doneMeans,
          data.itemType,
          data.priority,
          stringifyJson(data.labels),
          data.phaseName,
          ownerMemberId,
          data.assigneeMemberId ?? null,
          data.assigneeMemberId ? now : null,
          data.requesterMemberId ?? actor.memberId ?? null,
          data.reviewerMemberId ?? null,
          data.startAt ?? null,
          data.dueAt ?? null,
          data.estimateHours ?? null,
          data.isMilestone ? 1 : 0,
          data.progressPct,
          data.progressMode,
          now,
          now,
        );

      for (const depId of data.dependsOnItemIds) {
        if (depId === id) continue;
        const exists = this.getRow(projectId, depId);
        if (exists) {
          this.db
            .prepare(
              `INSERT OR IGNORE INTO work_item_dependencies (item_id, depends_on_item_id, dep_type, lag_hours, created_at)
               VALUES (?, ?, 'finish_to_start', 0, ?)`,
            )
            .run(id, depId, now);
        }
      }

      this.recordEvent(id, "created", actor, data.title, {
        itemType: data.itemType,
        priority: data.priority,
        ownerMemberId,
        assigneeMemberId: data.assigneeMemberId ?? null,
        missionId: data.missionId ?? null,
      });
    })();

    const created = this.emitUpdated(projectId, id);
    if (created.assigneeMemberId) {
      this.notifyMemberInbox(created.assigneeMemberId);
      this.maybeTriggerAssigneeWake(created, actor, rawNotify);
    }
    return created;
  }

  updateWorkItem(
    projectId: string,
    itemId: string,
    input: unknown,
    actor: WorkItemActor = {},
  ): WorkItem {
    const rawNotify =
      typeof (input as { notifyAssignee?: unknown } | null)?.notifyAssignee === "boolean"
        ? (input as { notifyAssignee: boolean }).notifyAssignee
        : true;
    const data = parseWithSchema(UpdateWorkItemInputSchema, input, "INVALID_WORK_ITEM_PATCH");
    const assigneeNotifyId = this.db.transaction(() => {
      const existing = assertFound(
        this.getRow(projectId, itemId),
        `Work item '${itemId}' not found`,
        "WORK_ITEM_NOT_FOUND",
      );
      if (existing.version !== data.expectedVersion) {
        throw new ServiceError(
          `任务版本冲突（当前 v${existing.version}，提交 v${data.expectedVersion}），请刷新后重试`,
          409,
          "ITEM_VERSION_CONFLICT",
        );
      }
      const nextStartAt = data.startAt !== undefined ? data.startAt : existing.start_at;
      const nextDueAt = data.dueAt !== undefined ? data.dueAt : existing.due_at;
      if (nextStartAt != null && nextDueAt != null && nextDueAt < nextStartAt) {
        throw new ServiceError("截止时间不能早于开始时间", 400, "INVALID_DATE_RANGE");
      }
      if (data.ownerMemberId) this.ensureMemberExists(data.ownerMemberId);
      if (data.assigneeMemberId) this.ensureMemberExists(data.assigneeMemberId);
      if (data.missionId !== undefined) this.ensureMissionValidForProject(projectId, data.missionId);

      const now = Date.now();
      const res = this.db
        .prepare(
          `UPDATE work_items SET
             title = ?, description_md = ?, done_means = ?, item_type = ?, priority = ?,
             labels_json = ?, phase_name = ?, parent_item_id = ?, mission_id = ?, milestone_id = ?,
             owner_member_id = ?, assignee_member_id = ?, reviewer_member_id = ?,
             start_at = ?, due_at = ?, estimate_hours = ?, actual_hours = ?,
             is_milestone = ?, progress_pct = ?, progress_mode = ?,
             version = version + 1, updated_at = ?
           WHERE id = ? AND project_id = ? AND version = ?`,
        )
        .run(
          data.title ?? existing.title,
          data.descriptionMd ?? existing.description_md,
          data.doneMeans ?? existing.done_means,
          data.itemType ?? existing.item_type,
          data.priority ?? existing.priority,
          data.labels !== undefined ? stringifyJson(data.labels) : existing.labels_json,
          data.phaseName ?? existing.phase_name,
          data.parentItemId !== undefined ? data.parentItemId : existing.parent_item_id,
          data.missionId !== undefined ? data.missionId : (existing.mission_id ?? null),
          data.milestoneId !== undefined ? data.milestoneId : existing.milestone_id,
          data.ownerMemberId ?? existing.owner_member_id,
          data.assigneeMemberId !== undefined ? data.assigneeMemberId : existing.assignee_member_id,
          data.reviewerMemberId !== undefined ? data.reviewerMemberId : existing.reviewer_member_id,
          nextStartAt,
          nextDueAt,
          data.estimateHours !== undefined ? data.estimateHours : existing.estimate_hours,
          data.actualHours !== undefined ? data.actualHours : existing.actual_hours,
          data.isMilestone !== undefined ? (data.isMilestone ? 1 : 0) : existing.is_milestone,
          data.progressPct !== undefined ? data.progressPct : existing.progress_pct,
          data.progressMode ?? existing.progress_mode,
          now,
          itemId,
          projectId,
          data.expectedVersion,
        );

      if (res.changes === 0) {
        throw new ServiceError("任务版本冲突，请刷新后重试", 409, "ITEM_VERSION_CONFLICT");
      }

      if (data.startAt !== undefined || data.dueAt !== undefined) {
        this.recordEvent(itemId, "schedule", actor, "", {
          startAt: nextStartAt,
          dueAt: nextDueAt,
        });
      }
      let notifyTarget: string | null = null;
      if (data.assigneeMemberId !== undefined && data.assigneeMemberId !== existing.assignee_member_id) {
        this.recordEvent(
          itemId,
          existing.assignee_member_id ? "reassign" : "assign",
          actor,
          "",
          { from: existing.assignee_member_id, to: data.assigneeMemberId },
        );
        notifyTarget = data.assigneeMemberId;
      }
      if (data.progressPct !== undefined && data.progressPct !== existing.progress_pct) {
        this.recordEvent(itemId, "progress", actor, "", {
          from: existing.progress_pct,
          to: data.progressPct,
        });
      }
      return notifyTarget;
    })();
    const updated = this.emitUpdated(projectId, itemId);
    if (assigneeNotifyId) {
      this.notifyMemberInbox(assigneeNotifyId);
      this.maybeTriggerAssigneeWake(updated, actor, rawNotify);
    }
    return updated;
  }

  /** Atomic single-SQL optimistic-locked claim (guarantees 1 winner + 409 conflict on race). */
  claimWorkItem(
    projectId: string,
    itemId: string,
    input: unknown,
    actor: WorkItemActor,
  ): WorkItem {
    const data = parseWithSchema(ClaimWorkItemInputSchema, input, "INVALID_CLAIM_INPUT");
    const claimantId = data.memberId ?? actor.memberId;
    if (!claimantId) {
      throw new ServiceError("缺少认领人成员身份", 400, "MISSING_ACTOR_MEMBER");
    }

    this.db.transaction(() => {
      this.ensureMemberExists(claimantId);

      const existing = assertFound(
        this.getRow(projectId, itemId),
        `Work item '${itemId}' not found`,
        "WORK_ITEM_NOT_FOUND",
      );
      if (existing.archived_at !== null) {
        throw new ServiceError("已归档任务不可认领", 409, "ITEM_ARCHIVED");
      }

      const now = Date.now();
      const res = this.db
        .prepare(
          `UPDATE work_items
           SET assignee_member_id = ?, claimed_at = ?,
               status = CASE WHEN status = 'planned' THEN 'in_progress' ELSE status END,
               actual_start_at = COALESCE(actual_start_at, ?),
               version = version + 1, updated_at = ?
           WHERE id = ? AND project_id = ? AND version = ? AND archived_at IS NULL
             AND (assignee_member_id IS NULL OR assignee_member_id = ?)`,
        )
        .run(claimantId, now, now, now, itemId, projectId, data.expectedVersion, claimantId);

      if (res.changes === 0) {
        const latest = this.getRow(projectId, itemId);
        const assigneeInfo = latest?.assignee_member_id
          ? this.memberIdentityService.getMemberById(latest.assignee_member_id)?.displayName ??
            latest.assignee_member_id
          : null;
        throw new ServiceError(
          assigneeInfo
            ? `认领冲突：任务已被「${assigneeInfo}」认领（当前 v${latest?.version ?? "?"}）`
            : `认领冲突：任务版本已更新（当前 v${latest?.version ?? "?"}），请刷新后重试`,
          409,
          "ITEM_VERSION_CONFLICT",
        );
      }

      this.recordEvent(itemId, "claim", actor, "", { memberId: claimantId });
    })();
    return this.emitUpdated(projectId, itemId);
  }

  unclaimWorkItem(
    projectId: string,
    itemId: string,
    expectedVersion: number,
    actor: WorkItemActor,
  ): WorkItem {
    this.db.transaction(() => {
      const existing = assertFound(
        this.getRow(projectId, itemId),
        `Work item '${itemId}' not found`,
        "WORK_ITEM_NOT_FOUND",
      );
      const now = Date.now();
      const res = this.db
        .prepare(
          `UPDATE work_items
           SET assignee_member_id = NULL, claimed_at = NULL, version = version + 1, updated_at = ?
           WHERE id = ? AND project_id = ? AND version = ?`,
        )
        .run(now, itemId, projectId, expectedVersion);
      if (res.changes === 0) {
        throw new ServiceError("取消认领冲突：任务版本已更新", 409, "ITEM_VERSION_CONFLICT");
      }
      this.recordEvent(itemId, "unclaim", actor, "", { previousAssignee: existing.assignee_member_id });
    })();
    return this.emitUpdated(projectId, itemId);
  }

  assignWorkItem(
    projectId: string,
    itemId: string,
    input: { expectedVersion: number; assigneeMemberId: string | null; notifyAssignee?: boolean },
    actor: WorkItemActor,
  ): WorkItem {
    this.db.transaction(() => {
      const existing = assertFound(
        this.getRow(projectId, itemId),
        `Work item '${itemId}' not found`,
        "WORK_ITEM_NOT_FOUND",
      );
      if (input.assigneeMemberId) {
        this.ensureMemberExists(input.assigneeMemberId);
      }
      const now = Date.now();
      const res = this.db
        .prepare(
          `UPDATE work_items
           SET assignee_member_id = ?, claimed_at = ?, version = version + 1, updated_at = ?
           WHERE id = ? AND project_id = ? AND version = ?`,
        )
        .run(
          input.assigneeMemberId,
          input.assigneeMemberId ? now : null,
          now,
          itemId,
          projectId,
          input.expectedVersion,
        );
      if (res.changes === 0) {
        throw new ServiceError("指派冲突：任务版本已更新", 409, "ITEM_VERSION_CONFLICT");
      }
      this.recordEvent(
        itemId,
        existing.assignee_member_id ? "reassign" : "assign",
        actor,
        "",
        { from: existing.assignee_member_id, to: input.assigneeMemberId },
      );
    })();
    this.notifyMemberInbox(input.assigneeMemberId);
    const updated = this.emitUpdated(projectId, itemId);
    if (input.assigneeMemberId) {
      this.maybeTriggerAssigneeWake(updated, actor, input.notifyAssignee);
    }
    return updated;
  }

  transitionWorkItem(
    projectId: string,
    itemId: string,
    input: TransitionWorkItemInput,
    actor: WorkItemActor = {},
  ): WorkItem {
    const data = parseWithSchema(
      TransitionWorkItemInputSchema,
      input,
      "INVALID_TRANSITION_INPUT",
    );
    this.db.transaction(() => {
      const existing = assertFound(
        this.getRow(projectId, itemId),
        `Work item '${itemId}' not found`,
        "WORK_ITEM_NOT_FOUND",
      );
      if (existing.version !== data.expectedVersion) {
        throw new ServiceError("状态切换冲突：任务版本已更新", 409, "ITEM_VERSION_CONFLICT");
      }
      const hasActiveTickets = this.hasActiveLinkedTickets(projectId, itemId);
      const check = validateWorkItemTransition({
        from: existing.status,
        to: data.toStatus,
        hasActiveTickets,
        waitingNote: data.waitingNote,
        blockedReason: data.blockedReason,
        reason: data.reason,
        force: data.force,
      });
      if (!check.allowed) {
        throw new ServiceError(
          check.error ?? "状态切换被拒绝",
          check.code === "ITEM_ACTIVE_TICKETS_BLOCK_WAITING" ||
            check.code === "ITEM_ACTIVE_TICKETS_BLOCK_CLOSE"
            ? 409
            : 400,
          check.code ?? "ITEM_INVALID_TRANSITION",
        );
      }

      const now = Date.now();
      const waitingNote = data.toStatus === "waiting" ? data.waitingNote?.trim() ?? null : null;
      const waitingWakeRef = data.toStatus === "waiting" ? data.waitingWakeRef?.trim() ?? null : null;
      const checkbackAt =
        data.toStatus === "waiting" && !waitingWakeRef ? now + DEFAULT_CHECKBACK_MS : null;
      const blockedReason =
        data.toStatus === "blocked"
          ? data.blockedReason?.trim() || data.reason?.trim() || null
          : null;
      const actualStartAt =
        data.toStatus === "in_progress"
          ? existing.actual_start_at ?? now
          : existing.actual_start_at;
      const completedAt = data.toStatus === "done" ? now : null;
      const progressPct = data.toStatus === "done" ? 100 : existing.progress_pct;
      const nextAssignee = data.unclaim ? null : existing.assignee_member_id;
      const nextLifecycleStage: string | null =
        data.toStatus === "done" || data.toStatus === "canceled"
          ? "completed"
          : data.lifecycleStage !== undefined
            ? data.lifecycleStage
            : data.toStatus === "planned"
              ? "backlog"
              : data.toStatus === "in_progress"
                ? "executing"
                : existing.lifecycle_stage ?? null;

      const res = this.db
        .prepare(
          `UPDATE work_items SET
             status = ?, lifecycle_stage = ?, assignee_member_id = ?,
             waiting_note = ?, waiting_wake_ref = ?, checkback_at = ?,
             blocked_reason = ?,
             needs_you_member_id = CASE WHEN ? = 'needs_you' THEN needs_you_member_id ELSE NULL END,
             needs_you_payload_json = CASE WHEN ? = 'needs_you' THEN needs_you_payload_json ELSE NULL END,
             actual_start_at = ?, completed_at = ?, progress_pct = ?,
             version = version + 1, updated_at = ?
           WHERE id = ? AND project_id = ? AND version = ?`,
        )
        .run(
          data.toStatus,
          nextLifecycleStage,
          nextAssignee,
          waitingNote,
          waitingWakeRef,
          checkbackAt,
          blockedReason,
          data.toStatus,
          data.toStatus,
          actualStartAt,
          completedAt,
          progressPct,
          now,
          itemId,
          projectId,
          data.expectedVersion,
        );
      if (res.changes === 0) {
        throw new ServiceError("状态切换冲突：任务版本已更新", 409, "ITEM_VERSION_CONFLICT");
      }

      this.recordEvent(itemId, "status", actor, data.reason ?? data.waitingNote ?? data.blockedReason ?? "", {
        from: existing.status,
        to: data.toStatus,
        lifecycleStage: nextLifecycleStage,
        force: data.force === true,
      });
    })();
    const updated = this.emitUpdated(projectId, itemId);
    if (data.toStatus === "done" || data.toStatus === "canceled") {
      this.options.onWorkItemClosed?.(updated);
    }
    if (
      data.toStatus === "done" ||
      data.toStatus === "canceled" ||
      data.toStatus === "blocked"
    ) {
      this.maybeTriggerWorkItemSettled(updated, actor);
    }
    return updated;
  }

  private findPendingDispatchMessageIdForItem(
    projectId: string,
    itemId: string,
  ): string | null {
    const linkedTicketIds = new Set(
      this.collectLinkedTicketIdsByItem(projectId, [itemId]).get(itemId) ?? [],
    );
    if (linkedTicketIds.size === 0) return null;
    try {
      const pendingRows = this.db
        .prepare(
          `SELECT id, payload_json FROM dispatch_messages
           WHERE project_id = ? AND kind = 'decision_card' AND status = 'pending_decision'
           ORDER BY created_at DESC`,
        )
        .all(projectId) as Array<{ id: string; payload_json: string }>;
      for (const row of pendingRows) {
        const p = parseJson<{ workerJobId?: string; ticketId?: string }>(row.payload_json, {});
        const refId =
          (typeof p.workerJobId === "string" && p.workerJobId.trim()) ||
          (typeof p.ticketId === "string" && p.ticketId.trim()) ||
          null;
        if (refId && linkedTicketIds.has(refId)) {
          return row.id;
        }
      }
    } catch {
      // ignore stripped schemas
    }
    return null;
  }

  askHumanOnWorkItem(
    projectId: string,
    itemId: string,
    input: AskHumanWorkItemInput,
    actor: WorkItemActor = {},
  ): WorkItem {
    const data = parseWithSchema(AskHumanWorkItemInputSchema, input, "INVALID_ASK_INPUT");
    const targetMemberId = this.db.transaction(() => {
      const existing = assertFound(
        this.getRow(projectId, itemId),
        `Work item '${itemId}' not found`,
        "WORK_ITEM_NOT_FOUND",
      );
      if (existing.version !== data.expectedVersion) {
        throw new ServiceError("任务版本冲突，请刷新后重试", 409, "ITEM_VERSION_CONFLICT");
      }
      const nextTargetMemberId = data.needsYouMemberId ?? existing.owner_member_id;
      this.ensureMemberExists(nextTargetMemberId);

      const resolvedDispatchMessageId =
        data.dispatchMessageId !== undefined
          ? data.dispatchMessageId
          : this.findPendingDispatchMessageIdForItem(projectId, itemId);

      const payload = WorkItemNeedsYouPayloadSchema.parse({
        question: data.question,
        comment: data.comment,
        options: data.options,
        multiSelect: data.multiSelect,
        dispatchMessageId: resolvedDispatchMessageId ?? null,
      });
      const now = Date.now();
      const res = this.db
        .prepare(
          `UPDATE work_items SET
             status = 'needs_you', needs_you_member_id = ?, needs_you_payload_json = ?,
             version = version + 1, updated_at = ?
           WHERE id = ? AND project_id = ? AND version = ?`,
        )
        .run(
          nextTargetMemberId,
          stringifyJson(payload),
          now,
          itemId,
          projectId,
          data.expectedVersion,
        );
      if (res.changes === 0) {
        throw new ServiceError("任务版本冲突，请刷新后重试", 409, "ITEM_VERSION_CONFLICT");
      }
      this.recordEvent(itemId, "ask", actor, data.question, {
        needsYouMemberId: nextTargetMemberId,
        options: data.options,
      });
      return nextTargetMemberId;
    })();
    this.notifyMemberInbox(targetMemberId);
    return this.emitUpdated(projectId, itemId);
  }

  async answerWorkItemDecision(
    projectId: string,
    itemId: string,
    input: AnswerWorkItemInput,
    actor: WorkItemActor = {},
  ): Promise<WorkItem> {
    const data = parseWithSchema(AnswerWorkItemInputSchema, input, "INVALID_ANSWER_INPUT");
    const existing = assertFound(
      this.getRow(projectId, itemId),
      `Work item '${itemId}' not found`,
      "WORK_ITEM_NOT_FOUND",
    );
    if (existing.status !== "needs_you") {
      throw new ServiceError("该任务当前无需答复", 409, "ITEM_NOT_NEEDS_YOU");
    }
    const prevPayload = existing.needs_you_payload_json
      ? parseJson<{ dispatchMessageId?: string | null }>(existing.needs_you_payload_json, {})
      : {};
    const prevTarget = existing.needs_you_member_id;
    const summary = data.choice?.trim() || data.freeText?.trim() || "已确认";

    // Resolve external dispatch decision card FIRST so failures keep work_items in 'needs_you' for retry.
    if (prevPayload.dispatchMessageId && this.options.resolveDecisionCard) {
      await this.options.resolveDecisionCard({
        projectId,
        messageId: prevPayload.dispatchMessageId,
        choice: data.choice ?? null,
        freeText: data.freeText ?? null,
        actor,
      });
    }

    const transitioned = this.db.transaction(() => {
      const current = this.getRow(projectId, itemId);
      if (!current || current.status !== "needs_you") {
        // Already transitioned synchronously by onDecisionResolved inside resolveDecisionCard.
        return false;
      }
      const now = Date.now();
      const res = this.db
        .prepare(
          `UPDATE work_items SET
             status = 'in_progress', needs_you_member_id = NULL, needs_you_payload_json = NULL,
             actual_start_at = COALESCE(actual_start_at, ?),
             version = version + 1, updated_at = ?
           WHERE id = ? AND project_id = ? AND status = 'needs_you'`,
        )
        .run(now, now, itemId, projectId);
      if (res.changes === 0) {
        return false;
      }
      this.recordEvent(itemId, "answer", actor, summary, {
        choice: data.choice ?? null,
        freeText: data.freeText ?? null,
      });
      return true;
    })();

    if (transitioned) {
      this.notifyMemberInbox(prevTarget);
      return this.emitUpdated(projectId, itemId);
    }
    return this.getWorkItem(projectId, itemId)!;
  }

  // ==================== Checklists / Dependencies / Watchers / Comments / Links ====================

  addChecklistItem(projectId: string, itemId: string, input: unknown, actor: WorkItemActor = {}): WorkItemChecklistItem {
    assertFound(this.getRow(projectId, itemId), `Work item '${itemId}' not found`, "WORK_ITEM_NOT_FOUND");
    const data = parseWithSchema(CreateWorkItemChecklistInputSchema, input, "INVALID_CHECKLIST_INPUT");
    const id = newId("wicl");
    const now = Date.now();
    const maxSortRow = this.db
      .prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_sort FROM work_item_checklists WHERE item_id = ?")
      .get(itemId) as { next_sort: number };
    const sortOrder = data.sortOrder ?? maxSortRow.next_sort;

    this.db
      .prepare(
        `INSERT INTO work_item_checklists (id, item_id, title, is_done, assignee_member_id, sort_order, created_at)
         VALUES (?, ?, ?, 0, ?, ?, ?)`,
      )
      .run(id, itemId, data.title, data.assigneeMemberId ?? null, sortOrder, now);
    this.recomputeAutoProgress(projectId, itemId);
    this.recordEvent(itemId, "checklist", actor, data.title, { action: "added", checklistId: id });
    this.emitUpdated(projectId, itemId);
    return WorkItemChecklistItemSchema.parse({
      id,
      itemId,
      title: data.title,
      isDone: false,
      assigneeMemberId: data.assigneeMemberId ?? null,
      sortOrder,
      doneAt: null,
      doneByMemberId: null,
      createdAt: now,
    });
  }

  updateChecklistItem(
    projectId: string,
    itemId: string,
    checklistId: string,
    input: unknown,
    actor: WorkItemActor = {},
  ): WorkItemChecklistItem {
    assertFound(this.getRow(projectId, itemId), `Work item '${itemId}' not found`, "WORK_ITEM_NOT_FOUND");
    const row = assertFound(
      this.db
        .prepare("SELECT * FROM work_item_checklists WHERE id = ? AND item_id = ? LIMIT 1")
        .get(checklistId, itemId) as ChecklistRow | undefined,
      `Checklist item '${checklistId}' not found`,
      "CHECKLIST_NOT_FOUND",
    );
    const data = parseWithSchema(UpdateWorkItemChecklistInputSchema, input, "INVALID_CHECKLIST_PATCH");
    const isDone = data.isDone !== undefined ? (data.isDone ? 1 : 0) : row.is_done;
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE work_item_checklists SET
           title = ?, is_done = ?, assignee_member_id = ?, sort_order = ?,
           done_at = ?, done_by_member_id = ?
         WHERE id = ? AND item_id = ?`,
      )
      .run(
        data.title ?? row.title,
        isDone,
        data.assigneeMemberId !== undefined ? data.assigneeMemberId : row.assignee_member_id,
        data.sortOrder ?? row.sort_order,
        isDone === 1 ? row.done_at ?? now : null,
        isDone === 1 ? row.done_by_member_id ?? actor.memberId ?? null : null,
        checklistId,
        itemId,
      );
    this.recomputeAutoProgress(projectId, itemId);
    this.recordEvent(itemId, "checklist", actor, data.title ?? row.title, {
      action: isDone === 1 ? "done" : "updated",
      checklistId,
    });
    this.emitUpdated(projectId, itemId);
    const updated = this.db
      .prepare("SELECT * FROM work_item_checklists WHERE id = ?")
      .get(checklistId) as ChecklistRow;
    return WorkItemChecklistItemSchema.parse({
      id: updated.id,
      itemId: updated.item_id,
      title: updated.title,
      isDone: updated.is_done === 1,
      assigneeMemberId: updated.assignee_member_id,
      sortOrder: updated.sort_order,
      doneAt: updated.done_at,
      doneByMemberId: updated.done_by_member_id,
      createdAt: updated.created_at,
    });
  }

  deleteChecklistItem(projectId: string, itemId: string, checklistId: string, actor: WorkItemActor = {}): void {
    assertFound(this.getRow(projectId, itemId), `Work item '${itemId}' not found`, "WORK_ITEM_NOT_FOUND");
    this.db
      .prepare("DELETE FROM work_item_checklists WHERE id = ? AND item_id = ?")
      .run(checklistId, itemId);
    this.recomputeAutoProgress(projectId, itemId);
    this.recordEvent(itemId, "checklist", actor, "", { action: "deleted", checklistId });
    this.emitUpdated(projectId, itemId);
  }

  addDependency(
    projectId: string,
    itemId: string,
    input: AddWorkItemDependencyInput,
    actor: WorkItemActor = {},
  ): WorkItemDependency {
    const data = parseWithSchema(AddWorkItemDependencyInputSchema, input, "INVALID_DEPENDENCY_INPUT");
    assertFound(this.getRow(projectId, itemId), `Work item '${itemId}' not found`, "WORK_ITEM_NOT_FOUND");
    assertFound(
      this.getRow(projectId, data.dependsOnItemId),
      `Dependency target '${data.dependsOnItemId}' not found in project`,
      "WORK_ITEM_NOT_FOUND",
    );

    const existingEdges = this.db
      .prepare(
        `SELECT d.item_id, d.depends_on_item_id
         FROM work_item_dependencies d
         JOIN work_items w ON w.id = d.item_id
         WHERE w.project_id = ? AND d.dep_type <> 'relates_to'`,
      )
      .all(projectId) as Array<{ item_id: string; depends_on_item_id: string }>;

    if (
      data.depType !== "relates_to" &&
      detectWorkItemDependencyCycle(
        existingEdges.map((e) => ({ itemId: e.item_id, dependsOnItemId: e.depends_on_item_id })),
        itemId,
        data.dependsOnItemId,
      )
    ) {
      throw new ServiceError(
        "添加该依赖会形成循环依赖，已被拦截",
        409,
        "ITEM_DEPENDENCY_CYCLE",
      );
    }

    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO work_item_dependencies (item_id, depends_on_item_id, dep_type, lag_hours, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(item_id, depends_on_item_id) DO UPDATE SET
           dep_type = excluded.dep_type, lag_hours = excluded.lag_hours`,
      )
      .run(itemId, data.dependsOnItemId, data.depType, data.lagHours, now);

    this.recordEvent(itemId, "dependency", actor, "", {
      action: "added",
      dependsOnItemId: data.dependsOnItemId,
      depType: data.depType,
      lagHours: data.lagHours,
    });
    this.emitUpdated(projectId, itemId);
    return WorkItemDependencySchema.parse({
      itemId,
      dependsOnItemId: data.dependsOnItemId,
      depType: data.depType,
      lagHours: data.lagHours,
      createdAt: now,
    });
  }

  removeDependency(projectId: string, itemId: string, dependsOnItemId: string, actor: WorkItemActor = {}): void {
    assertFound(this.getRow(projectId, itemId), `Work item '${itemId}' not found`, "WORK_ITEM_NOT_FOUND");
    this.db
      .prepare("DELETE FROM work_item_dependencies WHERE item_id = ? AND depends_on_item_id = ?")
      .run(itemId, dependsOnItemId);
    this.recordEvent(itemId, "dependency", actor, "", {
      action: "removed",
      dependsOnItemId,
    });
    this.emitUpdated(projectId, itemId);
  }

  addWatcher(projectId: string, itemId: string, memberId: string): void {
    assertFound(this.getRow(projectId, itemId), `Work item '${itemId}' not found`, "WORK_ITEM_NOT_FOUND");
    this.ensureMemberExists(memberId);
    this.db
      .prepare(
        "INSERT OR IGNORE INTO work_item_watchers (item_id, member_id, created_at) VALUES (?, ?, ?)",
      )
      .run(itemId, memberId, Date.now());
    this.emitUpdated(projectId, itemId);
  }

  removeWatcher(projectId: string, itemId: string, memberId: string): void {
    assertFound(this.getRow(projectId, itemId), `Work item '${itemId}' not found`, "WORK_ITEM_NOT_FOUND");
    this.db
      .prepare("DELETE FROM work_item_watchers WHERE item_id = ? AND member_id = ?")
      .run(itemId, memberId);
    this.emitUpdated(projectId, itemId);
  }

  addComment(projectId: string, itemId: string, bodyMd: string, actor: WorkItemActor): WorkItemEvent {
    assertFound(this.getRow(projectId, itemId), `Work item '${itemId}' not found`, "WORK_ITEM_NOT_FOUND");
    const clean = bodyMd.trim();
    if (!clean) {
      throw new ServiceError("评论内容不能为空", 400, "EMPTY_COMMENT");
    }
    const ev = this.recordEvent(itemId, "comment", actor, clean);
    this.emitUpdated(projectId, itemId);
    return ev;
  }

  addLink(
    projectId: string,
    itemId: string,
    kind: WorkItemLinkKind,
    ref: string,
    meta: Record<string, unknown> = {},
    actor: WorkItemActor = {},
  ): WorkItemLink {
    assertFound(this.getRow(projectId, itemId), `Work item '${itemId}' not found`, "WORK_ITEM_NOT_FOUND");
    const id = newId("wil");
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO work_item_links (id, item_id, kind, ref, meta_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(item_id, kind, ref) DO UPDATE SET meta_json = excluded.meta_json`,
      )
      .run(id, itemId, kind, ref, stringifyJson(meta), now);
    this.recordEvent(itemId, "link", actor, ref, { kind, ref });
    this.emitUpdated(projectId, itemId);
    return WorkItemLinkSchema.parse({ id, itemId, kind, ref, meta, createdAt: now });
  }

  // ==================== Archive / Restore / Delete ====================

  archiveOrDeleteWorkItem(
    projectId: string,
    itemId: string,
    options: { mode?: "archive" | "permanent"; reason?: string } = {},
    actor: WorkItemActor = {},
  ): void {
    const existing = assertFound(
      this.getRow(projectId, itemId),
      `Work item '${itemId}' not found`,
      "WORK_ITEM_NOT_FOUND",
    );
    const mode = options.mode ?? "archive";
    if (this.hasActiveLinkedTickets(projectId, itemId)) {
      throw new ServiceError("仍有活跃 CLI 工单运行中，不可归档或删除", 409, "ITEM_ACTIVE_TICKETS_BLOCK_ARCHIVE");
    }
    if (mode === "permanent") {
      this.db.transaction(() => {
        this.db.prepare("UPDATE scheduling_tickets SET item_id = NULL WHERE item_id = ?").run(itemId);
        this.db.prepare("UPDATE orca_worker_jobs SET item_id = NULL WHERE item_id = ?").run(itemId);
        this.db.prepare("DELETE FROM work_items WHERE id = ? AND project_id = ?").run(itemId, projectId);
      })();
      return;
    }
    this.db
      .prepare(
        "UPDATE work_items SET archived_at = ?, archived_reason = ?, version = version + 1, updated_at = ? WHERE id = ? AND project_id = ?",
      )
      .run(Date.now(), options.reason?.trim() || null, Date.now(), itemId, projectId);
    this.recordEvent(itemId, "archive", actor, options.reason?.trim() ?? "");
    this.emitUpdated(projectId, existing.id);
  }

  restoreWorkItem(projectId: string, itemId: string, actor: WorkItemActor = {}): WorkItem {
    assertFound(this.getRow(projectId, itemId), `Work item '${itemId}' not found`, "WORK_ITEM_NOT_FOUND");
    this.db
      .prepare(
        "UPDATE work_items SET archived_at = NULL, archived_reason = NULL, version = version + 1, updated_at = ? WHERE id = ? AND project_id = ?",
      )
      .run(Date.now(), itemId, projectId);
    this.recordEvent(itemId, "restore", actor, "");
    return this.emitUpdated(projectId, itemId);
  }

  // ==================== Bridge to Tickets & Legacy Tasks ====================

  async dispatchTicketFromWorkItem(
    projectId: string,
    itemId: string,
    input: {
      title?: string;
      mandate?: string;
      roleLabel?: string;
      taskType?: string;
      providerId?: string;
      modelId?: string | null;
    },
    actor: WorkItemActor,
  ): Promise<{ item: WorkItem; ticketId: string }> {
    const item = assertFound(
      this.getWorkItem(projectId, itemId) ?? undefined,
      `Work item '${itemId}' not found`,
      "WORK_ITEM_NOT_FOUND",
    );
    if (!this.options.dispatchTicketForWorkItem) {
      throw new ServiceError("当前运行模式未连接调度器", 503, "SCHEDULER_UNAVAILABLE");
    }
    const { ticketId } = await this.options.dispatchTicketForWorkItem({
      projectId,
      item,
      title: input.title?.trim() || item.title,
      mandate: input.mandate?.trim() || item.descriptionMd || item.title,
      roleLabel: input.roleLabel?.trim() || "开发",
      taskType: input.taskType,
      providerId: input.providerId,
      modelId: input.modelId,
      ownerMemberId: item.ownerMemberId,
      actor,
    });
    this.addLink(projectId, itemId, "ticket", ticketId, { source: "dispatch" }, actor);
    if (item.status === "planned") {
      this.transitionWorkItem(
        projectId,
        itemId,
        { expectedVersion: item.version, toStatus: "in_progress" },
        actor,
      );
    }
    return { item: this.emitUpdated(projectId, itemId), ticketId };
  }

  convertStandaloneTicketToWorkItem(
    projectId: string,
    jobId: string,
    actor: WorkItemActor,
  ): WorkItem {
    const job = assertFound(
      this.db
        .prepare("SELECT * FROM orca_worker_jobs WHERE id = ? AND project_id = ? LIMIT 1")
        .get(jobId, projectId) as
        | {
            id: string;
            task_title: string;
            spec_md: string;
            status: string;
            owner_member_id: string | null;
            item_id: string | null;
          }
        | undefined,
      `Worker job '${jobId}' not found`,
      "JOB_NOT_FOUND",
    );
    if (job.item_id) {
      const existing = this.getWorkItem(projectId, job.item_id);
      if (existing) return existing;
    }
    const existingLink = this.db
      .prepare(
        `SELECT l.item_id FROM work_item_links l
         JOIN work_items w ON w.id = l.item_id
         WHERE w.project_id = ? AND l.kind = 'ticket' AND l.ref = ? LIMIT 1`,
      )
      .get(projectId, jobId) as { item_id: string } | undefined;
    if (existingLink) {
      const existing = this.getWorkItem(projectId, existingLink.item_id);
      if (existing) return existing;
    }

    const item = this.createWorkItem(
      projectId,
      {
        title: job.task_title,
        descriptionMd: job.spec_md ?? "",
        itemType: "task",
        priority: "p2",
        ownerMemberId: job.owner_member_id ?? undefined,
        progressMode: "auto_tickets",
      },
      actor,
    );
    this.db.transaction(() => {
      this.db.prepare("UPDATE orca_worker_jobs SET item_id = ? WHERE id = ?").run(item.id, jobId);
      this.db.prepare("UPDATE scheduling_tickets SET item_id = ? WHERE id = ?").run(item.id, jobId);
    })();
    this.addLink(projectId, item.id, "ticket", jobId, { source: "converted" }, actor);
    this.recomputeAutoProgress(projectId, item.id);
    if (job.status === "done") {
      this.db
        .prepare("UPDATE work_items SET status = 'done', progress_pct = 100, completed_at = ? WHERE id = ?")
        .run(Date.now(), item.id);
    } else if (job.status === "running" || job.status === "starting") {
      this.db
        .prepare("UPDATE work_items SET status = 'in_progress', actual_start_at = ? WHERE id = ?")
        .run(Date.now(), item.id);
    }
    return this.emitUpdated(projectId, item.id);
  }

  convertLegacyDagTaskToWorkItem(
    projectId: string,
    taskId: string,
    actor: WorkItemActor,
  ): WorkItem {
    const existing = this.db
      .prepare("SELECT id FROM work_items WHERE project_id = ? AND legacy_task_id = ? LIMIT 1")
      .get(projectId, taskId) as { id: string } | undefined;
    if (existing) {
      return this.getWorkItem(projectId, existing.id)!;
    }
    const task = assertFound(
      this.db
        .prepare("SELECT id, title, description, status, priority FROM tasks WHERE id = ? AND project_id = ? LIMIT 1")
        .get(taskId, projectId) as
        | { id: string; title: string; description: string; status: string; priority: string }
        | undefined,
      `Task '${taskId}' not found`,
      "TASK_NOT_FOUND",
    );
    const priority: WorkItemPriority =
      task.priority === "p0" || task.priority === "p1" || task.priority === "p3"
        ? task.priority
        : "p2";
    const item = this.createWorkItem(
      projectId,
      {
        title: task.title,
        descriptionMd: task.description ?? "",
        itemType: "task",
        priority,
      },
      actor,
      { legacyTaskId: task.id },
    );
    if (task.status === "done") {
      this.db
        .prepare("UPDATE work_items SET status = 'done', progress_pct = 100, completed_at = ? WHERE id = ?")
        .run(Date.now(), item.id);
    } else if (task.status === "in_progress") {
      this.db
        .prepare("UPDATE work_items SET status = 'in_progress', actual_start_at = ? WHERE id = ?")
        .run(Date.now(), item.id);
    }
    return this.emitUpdated(projectId, item.id);
  }

  // ==================== Orchestrator Seam Listeners ====================

  private shouldAutoCloseMergedWorkItem(
    projectId: string,
    reviewerMemberId: string | null,
  ): boolean {
    if (reviewerMemberId) return false;
    try {
      const pRow = this.db
        .prepare("SELECT settings_json FROM projects WHERE id = ? LIMIT 1")
        .get(projectId) as { settings_json?: string | null } | undefined;
      const settings = parseJson<Record<string, unknown>>(pRow?.settings_json ?? "{}", {});
      const org =
        settings.org && typeof settings.org === "object"
          ? (settings.org as Record<string, unknown>)
          : {};
      if (org.autoCloseWorkItemOnAllTicketsMerged === true) {
        return true;
      }
      const sRow = this.db
        .prepare("SELECT trust_level FROM studio_settings WHERE id = 'default' LIMIT 1")
        .get() as { trust_level?: string | null } | undefined;
      return sRow?.trust_level === "full_auto";
    } catch {
      return false;
    }
  }

  onTicketChanged(ticketId: string): void {
    const tRow = this.db
      .prepare("SELECT project_id, item_id, status FROM scheduling_tickets WHERE id = ? LIMIT 1")
      .get(ticketId) as { project_id: string; item_id: string | null; status: string } | undefined;
    if (!tRow) return;

    const itemIds = new Set<string>();
    if (tRow.item_id) itemIds.add(tRow.item_id);
    const links = this.db
      .prepare("SELECT item_id FROM work_item_links WHERE kind = 'ticket' AND ref = ?")
      .all(ticketId) as Array<{ item_id: string }>;
    for (const l of links) itemIds.add(l.item_id);

    const now = Date.now();
    for (const itemId of itemIds) {
      const outcome = this.db.transaction(() => {
        const row = this.getRow(tRow.project_id, itemId);
        let autoClosed = false;
        let bumpedVersion = false;
        if (row && row.archived_at === null && row.status !== "done" && row.status !== "canceled") {
          const linkedIds = this.collectLinkedTicketIdsByItem(tRow.project_id, [itemId]).get(itemId) ?? [];
          const statusRows =
            linkedIds.length > 0
              ? (this.db
                  .prepare(
                    `SELECT status, execution_phase, error_category, retained_reason
                     FROM scheduling_tickets
                     WHERE project_id = ? AND id IN (${linkedIds.map(() => "?").join(", ")})
                       AND archived_at IS NULL`,
                  )
                  .all(tRow.project_id, ...linkedIds) as Array<{
                  status: string;
                  execution_phase: string | null;
                  error_category: string | null;
                  retained_reason: string | null;
                }>)
              : [];
          const statuses = statusRows.map((s) => s.status);
          const hasReviewTicket = statuses.some(
            (s) => s === "ready_to_merge" || s === "merging" || s === "merge_blocked",
          );
          const hasActivelyWorkingTicket = statusRows.some((s) => {
            if (s.execution_phase && isActivelyExecutingPhase(s.execution_phase as ExecutionPhase)) {
              return true;
            }
            return s.status === "running" || s.status === "starting";
          });
          const allMerged =
            statuses.length > 0 && statuses.every((s) => s === "merged");
          const nonTerminalRows = statusRows.filter(
            (s) => s.status !== "merged" && s.status !== "stopped" && s.status !== "done",
          );
          const attentionRows = nonTerminalRows.filter(
            (s) =>
              s.status === "failed" ||
              s.status === "blocked" ||
              s.execution_phase === "waiting_auth_recovery" ||
              s.execution_phase === "failed",
          );
          const allNonTerminalAreFailedOrBlocked =
            nonTerminalRows.length > 0 && attentionRows.length === nonTerminalRows.length;

          if (hasReviewTicket) {
            const nextStatus = row.status === "planned" ? "in_progress" : row.status;
            if (
              row.lifecycle_stage !== "reviewing" ||
              nextStatus !== row.status ||
              row.actual_start_at === null
            ) {
              this.db
                .prepare(
                  `UPDATE work_items
                   SET lifecycle_stage = 'reviewing',
                       status = ?,
                       actual_start_at = COALESCE(actual_start_at, ?),
                       version = version + 1,
                       updated_at = ?
                   WHERE id = ? AND project_id = ?`,
                )
                .run(nextStatus, now, now, itemId, tRow.project_id);
              bumpedVersion = true;
            }
          } else if (allMerged && row.progress_mode === "auto_tickets") {
            if (this.shouldAutoCloseMergedWorkItem(tRow.project_id, row.reviewer_member_id)) {
              this.db
                .prepare(
                  `UPDATE work_items
                   SET status = 'done',
                       lifecycle_stage = 'completed',
                       progress_pct = 100,
                       completed_at = COALESCE(completed_at, ?),
                       version = version + 1,
                       updated_at = ?
                   WHERE id = ? AND project_id = ?`,
                )
                .run(now, now, itemId, tRow.project_id);
              this.recordEvent(itemId, "status", {}, "全部关联工单已合入，自动完成", {
                from: row.status,
                to: "done",
                lifecycleStage: "completed",
                source: "auto_tickets",
              });
              autoClosed = true;
              return { autoClosed };
            }
            const nextStatus = row.status === "planned" ? "in_progress" : row.status;
            if (
              row.lifecycle_stage !== "reviewing" ||
              nextStatus !== row.status ||
              row.progress_pct !== 95 ||
              row.actual_start_at === null
            ) {
              this.db
                .prepare(
                  `UPDATE work_items
                   SET lifecycle_stage = 'reviewing',
                       status = ?,
                       actual_start_at = COALESCE(actual_start_at, ?),
                       progress_pct = 95,
                       version = version + 1,
                       updated_at = ?
                   WHERE id = ? AND project_id = ?`,
                )
                .run(nextStatus, now, now, itemId, tRow.project_id);
              bumpedVersion = true;
            }
          } else if (hasActivelyWorkingTicket) {
            const nextStatus =
              row.status === "planned" || row.status === "blocked" ? "in_progress" : row.status;
            const nextStage =
              row.lifecycle_stage === "reviewing" || row.lifecycle_stage === "backlog" || !row.lifecycle_stage
                ? "executing"
                : row.lifecycle_stage;
            if (nextStatus !== row.status || nextStage !== row.lifecycle_stage) {
              this.db
                .prepare(
                  `UPDATE work_items
                   SET status = ?,
                       lifecycle_stage = ?,
                       blocked_reason = CASE WHEN ? = 'in_progress' THEN NULL ELSE blocked_reason END,
                       actual_start_at = COALESCE(actual_start_at, ?),
                       version = version + 1,
                       updated_at = ?
                   WHERE id = ? AND project_id = ?`,
                )
                .run(nextStatus, nextStage, nextStatus, now, now, itemId, tRow.project_id);
              bumpedVersion = true;
            }
          } else if (
            allNonTerminalAreFailedOrBlocked &&
            (row.status === "in_progress" || row.status === "planned" || row.status === "waiting")
          ) {
            const hasWaitingAuth = attentionRows.some(
              (s) =>
                s.execution_phase === "waiting_auth_recovery" ||
                (s.status === "blocked" &&
                  (s.error_category === "auth_failed" || s.error_category === "credential_expired")),
            );
            const firstDetail = attentionRows.find((s) => s.retained_reason)?.retained_reason ?? "";
            const redactedDetail = redactSensitiveText(firstDetail).slice(0, 240);
            const blockedReason = hasWaitingAuth
              ? `关联工单等待认证恢复${redactedDetail ? `：${redactedDetail}` : ""}`
              : `关联工单执行受阻/失败${redactedDetail ? `：${redactedDetail}` : ""}`;
            this.db
              .prepare(
                `UPDATE work_items
                 SET status = 'blocked',
                     lifecycle_stage = 'executing',
                     blocked_reason = ?,
                     version = version + 1,
                     updated_at = ?
                 WHERE id = ? AND project_id = ?`,
              )
              .run(blockedReason, now, itemId, tRow.project_id);
            this.recordEvent(itemId, "status", {}, blockedReason, {
              from: row.status,
              to: "blocked",
              source: hasWaitingAuth ? "ticket_waiting_auth" : "ticket_failed_or_blocked",
            });
            bumpedVersion = true;
          }
        }
        this.recomputeAutoProgress(tRow.project_id, itemId, !bumpedVersion);
        return { autoClosed };
      })();

      if (outcome.autoClosed) {
        const closed = this.emitUpdated(tRow.project_id, itemId);
        this.options.onWorkItemClosed?.(closed);
        this.maybeTriggerWorkItemSettled(closed);
        continue;
      }
      this.emitUpdated(tRow.project_id, itemId);
    }
  }

  onDecisionResolved(event: OrgDecisionResolvedEvent): void {
    const linkedItemIdsFromTicket = new Set<string>();
    try {
      const dmRow = this.db
        .prepare("SELECT payload_json FROM dispatch_messages WHERE id = ? LIMIT 1")
        .get(event.messageId) as { payload_json?: string | null } | undefined;
      if (dmRow?.payload_json) {
        const dmPayload = parseJson<{ workerJobId?: string; ticketId?: string }>(
          dmRow.payload_json,
          {},
        );
        const ticketId =
          (typeof dmPayload.workerJobId === "string" && dmPayload.workerJobId.trim()) ||
          (typeof dmPayload.ticketId === "string" && dmPayload.ticketId.trim()) ||
          null;
        if (ticketId) {
          const tRow = this.db
            .prepare("SELECT item_id FROM scheduling_tickets WHERE id = ? AND project_id = ? LIMIT 1")
            .get(ticketId, event.projectId) as { item_id: string | null } | undefined;
          if (tRow?.item_id) linkedItemIdsFromTicket.add(tRow.item_id);
          const linkRows = this.db
            .prepare(
              `SELECT l.item_id FROM work_item_links l
               JOIN work_items w ON w.id = l.item_id
               WHERE w.project_id = ? AND l.kind = 'ticket' AND l.ref = ?`,
            )
            .all(event.projectId, ticketId) as Array<{ item_id: string }>;
          for (const lr of linkRows) linkedItemIdsFromTicket.add(lr.item_id);
        }
      }
    } catch {
      // ignore stripped schemas
    }

    const rows = this.db
      .prepare(
        `SELECT id, needs_you_payload_json, needs_you_member_id
         FROM work_items
         WHERE project_id = ? AND status = 'needs_you' AND archived_at IS NULL`,
      )
      .all(event.projectId) as Array<{
      id: string;
      needs_you_payload_json: string | null;
      needs_you_member_id: string | null;
    }>;
    const now = Date.now();
    for (const row of rows) {
      const payload = row.needs_you_payload_json
        ? parseJson<{ dispatchMessageId?: string | null }>(row.needs_you_payload_json, {})
        : {};
      const matchedByMessage = payload.dispatchMessageId === event.messageId;
      const matchedByTicketFallback =
        !payload.dispatchMessageId && linkedItemIdsFromTicket.has(row.id);
      if (!matchedByMessage && !matchedByTicketFallback) continue;
      const updated = this.db.transaction(() => {
        const res = this.db
          .prepare(
            `UPDATE work_items SET
               status = 'in_progress', needs_you_member_id = NULL, needs_you_payload_json = NULL,
               actual_start_at = COALESCE(actual_start_at, ?),
               version = version + 1, updated_at = ?
             WHERE id = ? AND status = 'needs_you'`,
          )
          .run(now, now, row.id);
        if (res.changes === 0) {
          return false;
        }
        this.recordEvent(
          row.id,
          "answer",
          { userId: event.actorUserId ?? null, memberId: event.actorMemberId ?? null },
          event.summary,
          { choice: event.choice, freeText: event.freeText, dispatchMessageId: event.messageId },
        );
        return true;
      })();
      if (updated) {
        this.notifyMemberInbox(row.needs_you_member_id);
        this.emitUpdated(event.projectId, row.id);
      }
    }
  }

  // ==================== Personal Inbox (Per-Human Needs You) ====================

  listPersonalInbox(
    _user: AuthUser,
    memberId: string | null,
    allowedProjectIds: Set<string> | null,
  ): {
    memberId: string | null;
    needsYouItems: WorkItem[];
    assignedToMeItems: WorkItem[];
    ownedByMeItems: WorkItem[];
    unclaimedItems: WorkItem[];
    unreadDecisions: number;
  } {
    const projectRows = this.db
      .prepare("SELECT id FROM projects")
      .all() as Array<{ id: string }>;
    const visibleProjectIds = projectRows
      .map((p) => p.id)
      .filter((id) => !allowedProjectIds || allowedProjectIds.has(id));

    if (visibleProjectIds.length === 0) {
      return {
        memberId,
        needsYouItems: [],
        assignedToMeItems: [],
        ownedByMeItems: [],
        unclaimedItems: [],
        unreadDecisions: 0,
      };
    }

    const needsYouItems: WorkItem[] = [];
    const assignedToMeItems: WorkItem[] = [];
    const ownedByMeItems: WorkItem[] = [];
    const unclaimedItems: WorkItem[] = [];

    for (const pid of visibleProjectIds) {
      const items = this.listWorkItems(pid, { includeArchived: false });
      for (const item of items) {
        if (item.status === "done" || item.status === "canceled") continue;
        if (item.status === "needs_you" && (!memberId || item.needsYouMemberId === memberId)) {
          needsYouItems.push(item);
        }
        if (memberId && item.assigneeMemberId === memberId) {
          assignedToMeItems.push(item);
        }
        if (memberId && item.ownerMemberId === memberId) {
          ownedByMeItems.push(item);
        }
        if (!item.assigneeMemberId) {
          unclaimedItems.push(item);
        }
      }
    }

    const sortByUrgency = (a: WorkItem, b: WorkItem) => {
      const dueA = a.dueAt ?? Number.MAX_SAFE_INTEGER;
      const dueB = b.dueAt ?? Number.MAX_SAFE_INTEGER;
      return dueA !== dueB ? dueA - dueB : b.updatedAt - a.updatedAt;
    };
    needsYouItems.sort(sortByUrgency);
    assignedToMeItems.sort(sortByUrgency);
    ownedByMeItems.sort(sortByUrgency);
    unclaimedItems.sort(sortByUrgency);

    return {
      memberId,
      needsYouItems,
      assignedToMeItems,
      ownedByMeItems,
      unclaimedItems,
      unreadDecisions: needsYouItems.length,
    };
  }
}
