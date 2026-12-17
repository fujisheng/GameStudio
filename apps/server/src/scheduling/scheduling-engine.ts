import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  ExecutionModelSourceSchema,
  IntentLaneSchema,
  MAX_HOOK_CHAIN_DEPTH,
  MandateFidelityMetadataSchema,
  SchedulingTaskTypeSchema,
  SprintContractSchema,
  auditCoordinatorBoundary,
  composeFidelityAttachmentNote,
  composeFidelityMandate,
  formatCoordinatorBoundaryRejection,
  formatProducerUtterancesVerbatim,
  type ExecutionModelSource,
  type ExpandedTicketGroup,
  type ExplorePlan,
  type ExploreTodoTask,
  type IntentLane,
  type MandateFidelityMetadata,
  type ProducerUtterance,
  type ProjectHookRule,
  type SchedulingTaskType,
  type SprintContract,
} from "@gamestudio/protocol";
import {
  resolveWorkerRouting,
  type ModelTier,
  type WorkerRoutingSettingsLike,
} from "../services/routing-and-skills-service.js";
import type { EffectsQueue } from "./effects-queue.js";
import type { WorkerSlots } from "./worker-slots.js";
import type {
  AssignmentStatus,
  FastRouteResult,
  InputKind,
  RouteDecisionItem,
  RouteDecisionResult,
  SchedulingAssignment,
  SchedulingInput,
  SchedulingTicket,
  TicketReport,
  TicketStatus,
  WorkspaceMode,
} from "./types.js";

interface TicketRow {
  id: string;
  project_id: string;
  title: string;
  mandate: string;
  producer_verbatim?: string | null;
  coordinator_summary?: string | null;
  mandate_fidelity_json?: string | null;
  role_label: string;
  task_type?: string | null;
  status: TicketStatus;
  workspace_mode: WorkspaceMode;
  worktree_path: string | null;
  branch_name: string | null;
  base_git_ref: string | null;
  target_branch: string | null;
  merge_commit_sha: string | null;
  retained_reason: string | null;
  depends_on_json: string;
  origin_message_id: string | null;
  active_assignment_id: string | null;
  provider_id: string;
  model_id: string | null;
  model_tier?: string | null;
  model_source?: string | null;
  latest_report_json: string | null;
  human_action: string | null;
  handed_back_triggers_json: string;
  capsule_message_id?: string | null;
  origin_scope?: "project" | "studio_global" | null;
  origin_global_message_id?: string | null;
  global_capsule_message_id?: string | null;
  intent_lane?: string | null;
  sprint_contract_json?: string | null;
  explore_plan_id?: string | null;
  hook_depth?: number | null;
  archived_at?: number | null;
  archived_reason?: string | null;
  created_at: number;
  updated_at: number;
  ended_at: number | null;
}

interface AssignmentRow {
  id: string;
  ticket_id: string;
  attempt_no: number;
  role: "worker" | "integrator";
  provider_id: string;
  model_id: string | null;
  driver_session_id: string | null;
  status: AssignmentStatus;
  last_error: string | null;
  started_at: number | null;
  ended_at: number | null;
  created_at: number;
}

interface InputRow {
  id: string;
  ticket_id: string;
  trigger_id: string;
  kind: InputKind;
  from_human: number;
  text: string;
  delivered_at: number | null;
  read_at: number | null;
  handed_back_at: number | null;
  created_at: number;
}

const TERMINAL_TICKET_STATUSES = new Set<TicketStatus>(["merged", "stopped"]);
const MERGE_HANDOFF_TICKET_STATUSES = new Set<TicketStatus>([
  "ready_to_merge",
  "merging",
  "merge_blocked",
]);
const NON_ATTACHABLE_STATUSES = new Set<TicketStatus>([
  "ready_to_merge",
  "merging",
  "merge_blocked",
  "merged",
  "stopped",
  "failed",
  "blocked",
]);

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapTicketRow(row: TicketRow): SchedulingTicket {
  const parsedTaskType = row.task_type
    ? SchedulingTaskTypeSchema.safeParse(row.task_type)
    : null;
  const parsedModelSource = row.model_source
    ? ExecutionModelSourceSchema.safeParse(row.model_source)
    : null;
  const modelTier: ModelTier =
    row.model_tier === "t1" || row.model_tier === "t2" || row.model_tier === "t3"
      ? row.model_tier
      : "t2";
  const parsedFidelityRaw = parseJsonSafe<unknown>(row.mandate_fidelity_json, null);
  const parsedFidelity = parsedFidelityRaw
    ? MandateFidelityMetadataSchema.safeParse(parsedFidelityRaw)
    : null;
  const parsedIntentLane = row.intent_lane
    ? IntentLaneSchema.safeParse(row.intent_lane)
    : null;
  const parsedSprintRaw = parseJsonSafe<unknown>(row.sprint_contract_json, null);
  const parsedSprintContract = parsedSprintRaw
    ? SprintContractSchema.safeParse(parsedSprintRaw)
    : null;
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    mandate: row.mandate,
    producerVerbatim: row.producer_verbatim ?? null,
    coordinatorSummary: row.coordinator_summary ?? null,
    mandateFidelity: parsedFidelity?.success ? parsedFidelity.data : null,
    roleLabel: row.role_label,
    taskType: parsedTaskType?.success ? parsedTaskType.data : "coding",
    status: row.status,
    workspaceMode: row.workspace_mode,
    worktreePath: row.worktree_path,
    branchName: row.branch_name,
    baseGitRef: row.base_git_ref,
    targetBranch: row.target_branch,
    mergeCommitSha: row.merge_commit_sha,
    retainedReason: row.retained_reason,
    dependsOn: parseJsonSafe<string[]>(row.depends_on_json, []),
    originMessageId: row.origin_message_id,
    activeAssignmentId: row.active_assignment_id,
    providerId: row.provider_id,
    modelId: row.model_id,
    modelTier,
    modelSource: parsedModelSource?.success
      ? parsedModelSource.data
      : "executor_default",
    latestReport: parseJsonSafe<TicketReport | null>(row.latest_report_json, null),
    humanAction: row.human_action,
    handedBackTriggers: parseJsonSafe<string[]>(row.handed_back_triggers_json, []),
    capsuleMessageId: row.capsule_message_id ?? null,
    originScope: row.origin_scope === "studio_global" ? "studio_global" : "project",
    originGlobalMessageId: row.origin_global_message_id ?? null,
    globalCapsuleMessageId: row.global_capsule_message_id ?? null,
    intentLane: parsedIntentLane?.success ? parsedIntentLane.data : null,
    sprintContract: parsedSprintContract?.success ? parsedSprintContract.data : null,
    explorePlanId: row.explore_plan_id ?? null,
    hookDepth: typeof row.hook_depth === "number" ? row.hook_depth : 0,
    archivedAt: row.archived_at ?? null,
    archivedReason: row.archived_reason ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    endedAt: row.ended_at,
  };
}

function mapAssignmentRow(row: AssignmentRow): SchedulingAssignment {
  return {
    id: row.id,
    ticketId: row.ticket_id,
    attemptNo: row.attempt_no,
    role: row.role,
    providerId: row.provider_id,
    modelId: row.model_id,
    driverSessionId: row.driver_session_id,
    status: row.status,
    lastError: row.last_error,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    createdAt: row.created_at,
  };
}

function mapInputRow(row: InputRow): SchedulingInput {
  return {
    id: row.id,
    ticketId: row.ticket_id,
    triggerId: row.trigger_id,
    kind: row.kind,
    fromHuman: row.from_human === 1,
    text: row.text,
    deliveredAt: row.delivered_at,
    readAt: row.read_at,
    handedBackAt: row.handed_back_at,
    createdAt: row.created_at,
  };
}

function shortId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

export interface SchedulingEngineDefaults {
  defaultProviderId?: string;
  defaultModelId?: string | null;
  resolveRoutingSettings?: () => WorkerRoutingSettingsLike;
  shouldRunSerialPostReviewOrApproval?: (ticket: SchedulingTicket) => boolean;
  onTicketChanged?: (ticketId: string) => void;
}

/**
 * Pure synchronous domain engine for Ticket/Assignment lifecycle, routing, handback & fast-path.
 * Every state mutation runs in an atomic SQLite transaction and enqueues durable Effects before commit.
 */
export class SchedulingEngine {
  private defaultProviderId: string;
  private defaultModelId: string | null;
  private readonly resolveRoutingSettings?: () => WorkerRoutingSettingsLike;
  private readonly shouldRunSerialPostReviewOrApproval?: (
    ticket: SchedulingTicket,
  ) => boolean;
  private readonly onTicketChanged?: (ticketId: string) => void;

  constructor(
    private readonly db: Database.Database,
    private readonly effects: EffectsQueue,
    private readonly slots: WorkerSlots,
    defaults: SchedulingEngineDefaults = {},
  ) {
    this.defaultProviderId = defaults.defaultProviderId ?? "antigravity";
    this.defaultModelId = defaults.defaultModelId ?? null;
    this.resolveRoutingSettings = defaults.resolveRoutingSettings;
    this.shouldRunSerialPostReviewOrApproval =
      defaults.shouldRunSerialPostReviewOrApproval;
    this.onTicketChanged = defaults.onTicketChanged;
  }

  private getLiveRoutingSettings(): WorkerRoutingSettingsLike {
    if (this.resolveRoutingSettings) {
      return this.resolveRoutingSettings();
    }
    return {
      workerAgent: this.defaultProviderId,
      workerModel: this.defaultModelId ?? "",
      tierT1Model: "",
      tierT2Model: "",
      tierT3Model: "",
      taskRouting: {},
    };
  }

  getTicket(ticketId: string): SchedulingTicket | null {
    const row = this.db
      .prepare("SELECT * FROM scheduling_tickets WHERE id = ?")
      .get(ticketId) as TicketRow | undefined;
    return row ? mapTicketRow(row) : null;
  }

  listTickets(
    projectId: string,
    options?: { includeArchived?: boolean },
  ): SchedulingTicket[] {
    const sql = options?.includeArchived
      ? "SELECT * FROM scheduling_tickets WHERE project_id = ? ORDER BY created_at ASC, rowid ASC"
      : "SELECT * FROM scheduling_tickets WHERE project_id = ? AND archived_at IS NULL ORDER BY created_at ASC, rowid ASC";
    const rows = this.db.prepare(sql).all(projectId) as TicketRow[];
    return rows.map(mapTicketRow);
  }

  listAllTickets(options?: {
    allowedProjectIds?: Set<string> | null;
    includeArchived?: boolean;
  }): SchedulingTicket[] {
    const baseSql = options?.includeArchived
      ? "SELECT * FROM scheduling_tickets ORDER BY updated_at DESC, created_at DESC"
      : "SELECT * FROM scheduling_tickets WHERE archived_at IS NULL ORDER BY updated_at DESC, created_at DESC";
    const rows = this.db.prepare(baseSql).all() as TicketRow[];
    const mapped = rows.map(mapTicketRow);
    if (!options?.allowedProjectIds) {
      return mapped;
    }
    return mapped.filter((t) => options.allowedProjectIds!.has(t.projectId));
  }

  listTicketsByGlobalCapsule(globalCapsuleMessageId: string): SchedulingTicket[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM scheduling_tickets
         WHERE global_capsule_message_id = ?
         ORDER BY created_at ASC, rowid ASC`,
      )
      .all(globalCapsuleMessageId) as TicketRow[];
    return rows.map(mapTicketRow);
  }

  setTicketGlobalCapsuleId(ticketId: string, globalCapsuleMessageId: string): void {
    this.db
      .prepare(
        `UPDATE scheduling_tickets
         SET global_capsule_message_id = ?
         WHERE id = ?`,
      )
      .run(globalCapsuleMessageId, ticketId);
  }

  archiveTicket(ticketId: string, reason?: string): SchedulingTicket {
    const existing = this.getTicket(ticketId);
    if (!existing) {
      throw new Error(`Ticket '${ticketId}' not found`);
    }
    const activeStatuses: TicketStatus[] = [
      "queued",
      "running",
      "waiting_human",
      "ready_to_merge",
      "merging",
      "merge_blocked",
    ];
    if (activeStatuses.includes(existing.status)) {
      this.stopTicket(ticketId, reason?.trim() || "archived_by_user");
    }
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE scheduling_tickets
         SET archived_at = COALESCE(archived_at, ?),
             archived_reason = COALESCE(?, archived_reason),
             updated_at = ?
         WHERE id = ?`,
      )
      .run(now, reason?.trim() || null, now, ticketId);
    this.onTicketChanged?.(ticketId);
    return this.getTicket(ticketId)!;
  }

  restoreTicket(ticketId: string): SchedulingTicket {
    const existing = this.getTicket(ticketId);
    if (!existing) {
      throw new Error(`Ticket '${ticketId}' not found`);
    }
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE scheduling_tickets
         SET archived_at = NULL, archived_reason = NULL, updated_at = ?
         WHERE id = ?`,
      )
      .run(now, ticketId);
    this.onTicketChanged?.(ticketId);
    return this.getTicket(ticketId)!;
  }

  deleteTicketPermanently(ticketId: string): boolean {
    const existing = this.getTicket(ticketId);
    if (!existing) {
      return false;
    }
    const activeStatuses: TicketStatus[] = [
      "queued",
      "running",
      "waiting_human",
      "ready_to_merge",
      "merging",
      "merge_blocked",
    ];
    if (activeStatuses.includes(existing.status)) {
      this.stopTicket(ticketId, "deleted_by_user");
    }
    const info = this.db
      .prepare("DELETE FROM scheduling_tickets WHERE id = ?")
      .run(ticketId);
    return info.changes > 0;
  }

  getAssignment(assignmentId: string): SchedulingAssignment | null {
    const row = this.db
      .prepare("SELECT * FROM scheduling_assignments WHERE id = ?")
      .get(assignmentId) as AssignmentRow | undefined;
    return row ? mapAssignmentRow(row) : null;
  }

  listAssignments(ticketId: string): SchedulingAssignment[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM scheduling_assignments WHERE ticket_id = ? ORDER BY attempt_no ASC",
      )
      .all(ticketId) as AssignmentRow[];
    return rows.map(mapAssignmentRow);
  }

  listPendingInputs(ticketId: string): SchedulingInput[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM scheduling_inputs
         WHERE ticket_id = ? AND delivered_at IS NULL AND handed_back_at IS NULL
         ORDER BY created_at ASC`,
      )
      .all(ticketId) as InputRow[];
    return rows.map(mapInputRow);
  }

  listInputs(ticketId: string): SchedulingInput[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM scheduling_inputs WHERE ticket_id = ? ORDER BY created_at ASC",
      )
      .all(ticketId) as InputRow[];
    return rows.map(mapInputRow);
  }

  /** Sub-millisecond deterministic fast-path evaluated before invoking Coordinator LLM. */
  tryDeterministicFastRoute(
    projectId: string,
    rawText: string,
    triggerId: string,
  ): FastRouteResult {
    const text = rawText.trim();
    if (!text) {
      return { handled: false };
    }

    if (/^\/status(?:\s|$)/i.test(text)) {
      const tickets = this.listTickets(projectId);
      const summary =
        tickets.length === 0
          ? "当前项目暂无工单。"
          : tickets
              .map(
                (t) =>
                  `- [${t.id}] (${t.status}) ${t.title}${t.worktreePath ? ` @ ${t.worktreePath}` : ""}`,
              )
              .join("\n");
      return {
        handled: true,
        action: "status",
        ticketIds: tickets.map((t) => t.id),
        summary,
      };
    }

    const stopMatch = /^\/stop(?:\s+([^\s]+))?$/i.exec(text);
    if (stopMatch) {
      const target = stopMatch[1]?.trim();
      const tickets = this.listTickets(projectId).filter(
        (t) => !TERMINAL_TICKET_STATUSES.has(t.status),
      );
      const matched =
        !target || target.toLowerCase() === "all"
          ? tickets
          : tickets.filter((t) => t.id === target);
      if (matched.length === 0) {
        return {
          handled: true,
          action: "stop",
          ticketIds: [],
          summary: target ? `未找到可终止的活动工单 ${target}` : "当前没有活动中的工单",
        };
      }
      const stoppedIds: string[] = [];
      for (const ticket of matched) {
        this.stopTicket(ticket.id, "stopped_by_user");
        stoppedIds.push(ticket.id);
      }
      return {
        handled: true,
        action: "stop",
        ticketIds: stoppedIds,
        summary: `已终止工单：${stoppedIds.join(", ")}`,
      };
    }

    const retryMatch = /^\/retry\s+([^\s]+)$/i.exec(text);
    if (retryMatch) {
      const targetId = retryMatch[1]!.trim();
      const ticket = this.getTicket(targetId);
      if (!ticket || ticket.projectId !== projectId) {
        return {
          handled: true,
          action: "retry",
          ticketIds: [],
          summary: `未找到工单 ${targetId}`,
        };
      }
      this.retryTicket(targetId);
      return {
        handled: true,
        action: "retry",
        ticketIds: [targetId],
        summary: `已重新排队工单 ${targetId}`,
      };
    }

    // If not a slash command and there is unambiguously ONE ticket waiting for human input,
    // route directly as a human reply without waking Coordinator LLM.
    if (!text.startsWith("/")) {
      const waitingTickets = this.db
        .prepare(
          `SELECT * FROM scheduling_tickets
           WHERE project_id = ? AND status = 'waiting_human'
           ORDER BY updated_at DESC`,
        )
        .all(projectId) as TicketRow[];
      if (waitingTickets.length === 1) {
        const target = waitingTickets[0]!;
        this.deliverHumanReply(target.id, triggerId, text);
        return {
          handled: true,
          action: "human_reply",
          ticketIds: [target.id],
          summary: `已将回复直接送达等待中的工单 ${target.id}`,
        };
      }
    }

    return { handled: false };
  }

  /**
   * 工作室通用调度确定性 Fast Path（<1ms 零 LLM 消耗）：
   * 支持跨项目 `/status`、`/stop [ticketId|all]`、`/retry <ticketId>`，以及唯一全局关联工单 `waiting_human` 直达回复。
   */
  tryDeterministicGlobalFastRoute(
    rawText: string,
    triggerId: string,
    allowedProjectIds: Set<string> | null,
    projectNameById: ReadonlyMap<string, string>,
  ): FastRouteResult {
    const text = rawText.trim();
    if (!text) {
      return { handled: false };
    }

    if (/^\/status(?:\s|$)/i.test(text)) {
      const tickets = this.listAllTickets({ allowedProjectIds });
      const active = tickets.filter((t) => !TERMINAL_TICKET_STATUSES.has(t.status));
      const summary =
        tickets.length === 0
          ? "当前全工作室暂无工单。"
          : (active.length > 0 ? active : tickets.slice(0, 12))
              .map((t) => {
                const projName = projectNameById.get(t.projectId) ?? t.projectId;
                return `- [${projName}] [${t.id}] (${t.status}) ${t.title}`;
              })
              .join("\n");
      return {
        handled: true,
        action: "status",
        ticketIds: tickets.map((t) => t.id),
        summary,
      };
    }

    if (/^\/projects(?:\s|$)/i.test(text)) {
      const rows = this.db
        .prepare(
          "SELECT id, name, slug, engine_type, status FROM projects ORDER BY priority DESC, created_at ASC",
        )
        .all() as Array<{
        id: string;
        name: string;
        slug: string;
        engine_type: string;
        status: string;
      }>;
      const visible = rows.filter(
        (p) => !allowedProjectIds || allowedProjectIds.has(p.id),
      );
      const tickets = this.listAllTickets({ allowedProjectIds });
      const activeByProject = new Map<string, number>();
      for (const t of tickets) {
        if (!TERMINAL_TICKET_STATUSES.has(t.status)) {
          activeByProject.set(t.projectId, (activeByProject.get(t.projectId) ?? 0) + 1);
        }
      }
      const summary =
        visible.length === 0
          ? "当前权限内暂无项目。可直接让总控创建新项目。"
          : visible
              .map((p) => {
                const active = activeByProject.get(p.id) ?? 0;
                return `- ${p.name} (${p.slug} | ${p.engine_type} | ${p.status} | 活跃工单 ${active})`;
              })
              .join("\n");
      return {
        handled: true,
        action: "projects",
        ticketIds: [],
        summary,
      };
    }

    const stopMatch = /^\/stop(?:\s+([^\s]+))?$/i.exec(text);
    if (stopMatch) {
      const target = stopMatch[1]?.trim();
      const tickets = this.listAllTickets({ allowedProjectIds }).filter(
        (t) => !TERMINAL_TICKET_STATUSES.has(t.status),
      );
      if (target && target.toLowerCase() !== "all") {
        const direct = this.getTicket(target);
        if (!direct || (allowedProjectIds && !allowedProjectIds.has(direct.projectId))) {
          return {
            handled: true,
            action: "stop",
            ticketIds: [],
            summary: `未找到可终止的权限内活动工单 ${target}`,
          };
        }
      }
      const matched =
        !target || target.toLowerCase() === "all"
          ? tickets
          : tickets.filter((t) => t.id === target);
      if (matched.length === 0) {
        return {
          handled: true,
          action: "stop",
          ticketIds: [],
          summary: target ? `未找到可终止的活动工单 ${target}` : "当前没有活动中的工单",
        };
      }
      const stoppedIds: string[] = [];
      for (const ticket of matched) {
        this.stopTicket(ticket.id, "stopped_by_user");
        stoppedIds.push(ticket.id);
      }
      return {
        handled: true,
        action: "stop",
        ticketIds: stoppedIds,
        summary: `已跨项目终止工单：${stoppedIds.join(", ")}`,
      };
    }

    const retryMatch = /^\/retry\s+([^\s]+)$/i.exec(text);
    if (retryMatch) {
      const targetId = retryMatch[1]!.trim();
      const ticket = this.getTicket(targetId);
      if (
        !ticket ||
        ticket.archivedAt != null ||
        (allowedProjectIds && !allowedProjectIds.has(ticket.projectId))
      ) {
        return {
          handled: true,
          action: "retry",
          ticketIds: [],
          summary: `未找到权限内工单 ${targetId}`,
        };
      }
      this.retryTicket(targetId);
      return {
        handled: true,
        action: "retry",
        ticketIds: [targetId],
        summary: `已重新排队工单 ${targetId}（${projectNameById.get(ticket.projectId) ?? ticket.projectId}）`,
      };
    }

    if (!text.startsWith("/")) {
      const waitingGlobalTickets = this.listAllTickets({ allowedProjectIds }).filter(
        (t) => t.originScope === "studio_global" && t.status === "waiting_human",
      );
      if (waitingGlobalTickets.length === 1) {
        const target = waitingGlobalTickets[0]!;
        this.deliverHumanReply(target.id, triggerId, text);
        return {
          handled: true,
          action: "human_reply",
          ticketIds: [target.id],
          summary: `已将回复直接送达等待中的全局工单 ${target.id}`,
        };
      }
    }

    return { handled: false };
  }

  /**
   * Reads the originating human utterance(s) for a triggerId (supporting both direct user messages
   * and multi-turn coordinator `coord_ask_user` decision-card clarification chains) so verbatim
   * producer quotes are deterministically anchored and exempted from false-positive boundary checks.
   */
  readProducerUtterancesForTrigger(
    projectId: string,
    triggerId: string,
  ): ProducerUtterance[] {
    try {
      const row = this.db
        .prepare(
          `SELECT id, role, kind, content_md, payload_json, decision_choice, created_at
           FROM dispatch_messages
           WHERE id = ? AND project_id = ?
           LIMIT 1`,
        )
        .get(triggerId, projectId) as
        | {
            id: string;
            role: string;
            kind: string;
            content_md?: string;
            payload_json?: string;
            decision_choice?: string | null;
            created_at: number;
          }
        | undefined;
      if (!row) return [];

      if (row.role === "user") {
        const text = row.content_md?.trim() ?? "";
        return text
          ? [
              {
                triggerId: row.id,
                source: "user_message",
                text,
                createdAt: row.created_at,
              },
            ]
          : [];
      }

      if (row.kind === "decision_card") {
        const extractDecisionReply = (r: {
          payload_json?: string;
          decision_choice?: string | null;
          content_md?: string;
        }): { replyText: string; questionContext?: string; ticketId?: string } => {
          const payload = parseJsonSafe<Record<string, unknown>>(r.payload_json, {});
          const ticketId =
            typeof payload.ticketId === "string" && payload.ticketId.trim()
              ? payload.ticketId.trim()
              : undefined;
          const resObj =
            payload.resolution && typeof payload.resolution === "object"
              ? (payload.resolution as Record<string, unknown>)
              : null;
          const choice =
            typeof resObj?.choice === "string" ? resObj.choice.trim() : "";
          const freeText =
            typeof resObj?.freeText === "string" ? resObj.freeText.trim() : "";
          const combinedFromPayload =
            choice && freeText
              ? `${choice}（${freeText}）`
              : choice || freeText;
          const replyText =
            r.decision_choice?.trim() || combinedFromPayload || "";
          const questionContext =
            (typeof payload.question === "string" && payload.question.trim()) ||
            r.content_md?.trim() ||
            undefined;
          return {
            replyText,
            ...(questionContext ? { questionContext } : {}),
            ...(ticketId ? { ticketId } : {}),
          };
        };

        const currentReply = extractDecisionReply(row);
        if (!currentReply.replyText) return [];

        const utterances: ProducerUtterance[] = [];
        const latestUser = this.db
          .prepare(
            `SELECT id, content_md, created_at FROM dispatch_messages
             WHERE project_id = ? AND role = 'user' AND created_at <= ?
             ORDER BY created_at DESC LIMIT 1`,
          )
          .get(projectId, row.created_at) as
          | { id: string; content_md?: string; created_at: number }
          | undefined;

        if (latestUser?.content_md?.trim()) {
          utterances.push({
            triggerId: latestUser.id,
            source: "user_message",
            text: latestUser.content_md.trim(),
            createdAt: latestUser.created_at,
          });
        }

        const minCreatedAt = latestUser?.created_at ?? 0;
        const intermediateCards = this.db
          .prepare(
            `SELECT id, content_md, payload_json, decision_choice, created_at
             FROM dispatch_messages
             WHERE project_id = ? AND kind = 'decision_card' AND status = 'resolved'
               AND created_at > ? AND created_at < ?
             ORDER BY created_at ASC LIMIT 4`,
          )
          .all(projectId, minCreatedAt, row.created_at) as Array<{
          id: string;
          content_md?: string;
          payload_json?: string;
          decision_choice?: string | null;
          created_at: number;
        }>;
        for (const card of intermediateCards) {
          const parsed = extractDecisionReply(card);
          if (parsed.ticketId || !parsed.replyText) continue;
          utterances.push({
            triggerId: card.id,
            source: "decision_reply",
            text: parsed.replyText,
            ...(parsed.questionContext
              ? { questionContext: parsed.questionContext }
              : {}),
            createdAt: card.created_at,
          });
        }

        utterances.push({
          triggerId: row.id,
          source: "decision_reply",
          text: currentReply.replyText,
          ...(currentReply.questionContext
            ? { questionContext: currentReply.questionContext }
            : {}),
          createdAt: row.created_at,
        });
        return utterances;
      }

      return [];
    } catch {
      return [];
    }
  }

  private resolveProducerUtterances(
    projectId: string,
    triggerId: string,
    options?: {
      producerTexts?: string[];
      producerUtterances?: ProducerUtterance[];
    },
  ): { utterances: ProducerUtterance[]; producerTexts: string[] } {
    const utterances =
      options?.producerUtterances !== undefined
        ? options.producerUtterances
        : options?.producerTexts !== undefined
          ? options.producerTexts
              .map((t) => t.trim())
              .filter(Boolean)
              .map((text) => ({
                triggerId,
                source: "user_message" as const,
                text,
              }))
          : this.readProducerUtterancesForTrigger(projectId, triggerId);
    const mergedTexts = Array.from(
      new Set([
        ...(options?.producerTexts ?? []),
        ...utterances.map((u) => u.text),
      ].map((s) => s.trim()).filter(Boolean)),
    );
    return { utterances, producerTexts: mergedTexts };
  }

  /**
   * Executes each routing decision in its own transaction so an individual invalid/refused item
   * does not roll back valid sibling decisions in the same batch.
   */
  routeBatch(
    projectId: string,
    decisions: RouteDecisionItem[],
    options?: {
      originScope?: "project" | "studio_global";
      originGlobalMessageId?: string | null;
      producerTexts?: string[];
      producerUtterances?: ProducerUtterance[];
    },
  ): RouteDecisionResult[] {
    return decisions.map((item) => this.routeOne(projectId, item, options));
  }

  private routeOne(
    projectId: string,
    item: RouteDecisionItem,
    options?: {
      originScope?: "project" | "studio_global";
      originGlobalMessageId?: string | null;
      producerTexts?: string[];
      producerUtterances?: ProducerUtterance[];
    },
  ): RouteDecisionResult {
    const originScope = options?.originScope ?? "project";
    const originGlobalMessageId = options?.originGlobalMessageId ?? null;
    const isGlobal = originScope === "studio_global";
    const { utterances: producerUtterances, producerTexts } =
      this.resolveProducerUtterances(projectId, item.triggerId, options);
    switch (item.kind) {
      case "accept": {
        if (!item.title?.trim() || !item.mandate?.trim()) {
          return {
            kind: "accept",
            triggerId: item.triggerId,
            accepted: false,
            refusedReason: "accept requires non-empty title and mandate",
          };
        }
        const mandateAudit = auditCoordinatorBoundary({
          channel: isGlobal ? "global_coord_route_mandate" : "coord_route_mandate",
          text: item.mandate,
          producerTexts,
        });
        if (!mandateAudit.allowed) {
          return {
            kind: "accept",
            triggerId: item.triggerId,
            accepted: false,
            refusedReason: formatCoordinatorBoundaryRejection(mandateAudit),
          };
        }
        const now = Date.now();
        const composed = composeFidelityMandate({
          coordinatorText: item.mandate,
          producerUtterances,
          now,
        });
        if (!composed.allowed) {
          return {
            kind: "accept",
            triggerId: item.triggerId,
            accepted: false,
            refusedReason: composed.rejectionReason,
          };
        }
        const finalMandate = composed.mandate;
        const ticketId = shortId("tkt");
        const assignmentId = shortId("asg");
        const inputId = shortId("inp");
        const workspaceMode: WorkspaceMode = item.workspaceMode ?? "isolated_worktree";
        const roleLabel = item.roleLabel?.trim() || "开发";
        const dependsOn = Array.isArray(item.dependsOn) ? item.dependsOn : [];
        const liveRouting = resolveWorkerRouting({
          explicitTaskType: item.taskType,
          roleLabel,
          taskTitle: item.title.trim(),
          goalMd: finalMandate,
          attemptNo: 1,
          explicitProviderId: item.providerId,
          explicitModelId: item.modelId,
          settings: this.getLiveRoutingSettings(),
        });
        const providerId = liveRouting.providerId;
        const modelId = liveRouting.modelId;
        const taskType: SchedulingTaskType = liveRouting.taskType;
        const modelTier: ModelTier = liveRouting.modelTier;
        const modelSource: ExecutionModelSource = liveRouting.modelSource;
        const fidelityJson = composed.metadata
          ? JSON.stringify(composed.metadata)
          : null;
        const intentLaneJson = item.intentLane ?? null;
        const sprintContractJson = item.sprintContract
          ? JSON.stringify(item.sprintContract)
          : null;
        const explorePlanIdVal = item.explorePlanId ?? null;
        const hookDepthVal = typeof item.hookDepth === "number" ? item.hookDepth : 0;

        this.db.transaction(() => {
          this.db
            .prepare(
              `INSERT INTO scheduling_tickets (
                 id, project_id, title, mandate, producer_verbatim, coordinator_summary, mandate_fidelity_json,
                 role_label, task_type, status, workspace_mode,
                 depends_on_json, origin_message_id, origin_scope, origin_global_message_id,
                 active_assignment_id, provider_id, model_id,
                 model_tier, model_source,
                 intent_lane, sprint_contract_json, explore_plan_id, hook_depth,
                 created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              ticketId,
              projectId,
              item.title.trim(),
              finalMandate,
              composed.producerVerbatim,
              composed.coordinatorSummary,
              fidelityJson,
              roleLabel,
              taskType,
              workspaceMode,
              JSON.stringify(dependsOn),
              item.triggerId,
              originScope,
              originGlobalMessageId,
              assignmentId,
              providerId,
              modelId,
              modelTier,
              modelSource,
              intentLaneJson,
              sprintContractJson,
              explorePlanIdVal,
              hookDepthVal,
              now,
              now,
            );

          this.db
            .prepare(
              `INSERT INTO scheduling_assignments (
                 id, ticket_id, attempt_no, role, provider_id, model_id, status, created_at
               ) VALUES (?, ?, 1, 'worker', ?, ?, 'pending', ?)`,
            )
            .run(assignmentId, ticketId, providerId, modelId, now);

          this.db
            .prepare(
              `INSERT INTO scheduling_inputs (
                 id, ticket_id, trigger_id, kind, from_human, text, created_at
               ) VALUES (?, ?, ?, 'origin', 1, ?, ?)`,
            )
            .run(inputId, ticketId, item.triggerId, finalMandate, now);

          this.effects.enqueue("launch_assignment", ticketId, {
            projectId,
            ticketId,
            assignmentId,
            priorityHuman: item.priorityHuman === true,
          });
          this.onTicketChanged?.(ticketId);
        })();

        const warnReasons = composed.audit.issues
          .filter((i) => i.severity === "warn")
          .map((i) => i.reason);

        return {
          kind: "accept",
          triggerId: item.triggerId,
          accepted: true,
          ticketId,
          reason: "Accepted as new ticket",
          ...(warnReasons.length > 0 ? { fidelityWarnings: warnReasons } : {}),
        };
      }

      case "attach": {
        if (!item.ticketId?.trim() || !item.note?.trim()) {
          return {
            kind: "attach",
            triggerId: item.triggerId,
            accepted: false,
            refusedReason: "attach requires ticketId and note",
          };
        }
        const attachAudit = auditCoordinatorBoundary({
          channel: isGlobal ? "global_coord_route_attach" : "coord_route_attach",
          text: item.note,
          producerTexts,
        });
        if (!attachAudit.allowed) {
          return {
            kind: "attach",
            triggerId: item.triggerId,
            accepted: false,
            refusedReason: formatCoordinatorBoundaryRejection(attachAudit),
          };
        }
        const now = Date.now();
        const composedAttach = composeFidelityAttachmentNote({
          coordinatorNote: item.note,
          producerUtterances,
          now,
        });
        if (!composedAttach.allowed) {
          return {
            kind: "attach",
            triggerId: item.triggerId,
            accepted: false,
            refusedReason: composedAttach.rejectionReason,
          };
        }
        const finalNoteText = composedAttach.text;
        const warnReasons = composedAttach.audit.issues
          .filter((i) => i.severity === "warn")
          .map((i) => i.reason);

        return this.db.transaction((): RouteDecisionResult => {
          const ticket = this.getTicket(item.ticketId);
          if (!ticket || ticket.projectId !== projectId) {
            return {
              kind: "attach",
              triggerId: item.triggerId,
              accepted: false,
              refusedReason: `Ticket '${item.ticketId}' not found`,
            };
          }
          if (NON_ATTACHABLE_STATUSES.has(ticket.status) || ticket.endedAt != null) {
            return {
              kind: "attach",
              triggerId: item.triggerId,
              accepted: false,
              refusedReason: `Ticket '${ticket.id}' is in status '${ticket.status}' and cannot accept attachments`,
            };
          }
          if (ticket.handedBackTriggers.includes(item.triggerId)) {
            return {
              kind: "attach",
              triggerId: item.triggerId,
              accepted: false,
              refusedReason: `Trigger '${item.triggerId}' was already handed back by ticket '${ticket.id}'`,
            };
          }

          const inputId = shortId("inp");
          this.db
            .prepare(
              `INSERT INTO scheduling_inputs (
                 id, ticket_id, trigger_id, kind, from_human, text, created_at
               ) VALUES (?, ?, ?, 'attach', 1, ?, ?)`,
            )
            .run(inputId, ticket.id, item.triggerId, finalNoteText, now);

          const nextStatus: TicketStatus =
            ticket.status === "waiting_human" ? "running" : ticket.status;
          this.db
            .prepare(
              `UPDATE scheduling_tickets
               SET status = ?, human_action = NULL, updated_at = ?
               WHERE id = ?`,
            )
            .run(nextStatus, now, ticket.id);

          if (ticket.status === "running" || ticket.status === "waiting_human") {
            this.effects.enqueue("deliver_input", ticket.id, {
              projectId: ticket.projectId,
              ticketId: ticket.id,
              inputId,
              priorityHuman: true,
            });
          }

          return {
            kind: "attach",
            triggerId: item.triggerId,
            accepted: true,
            ticketId: ticket.id,
            reason: `Attached to ticket '${ticket.id}'`,
            ...(warnReasons.length > 0 ? { fidelityWarnings: warnReasons } : {}),
          };
        })();
      }

      case "stop": {
        const ticket = this.getTicket(item.ticketId);
        if (!ticket || ticket.projectId !== projectId) {
          return {
            kind: "stop",
            triggerId: item.triggerId,
            accepted: false,
            refusedReason: `Ticket '${item.ticketId}' not found`,
          };
        }
        this.stopTicket(ticket.id, item.reason?.trim() || "stopped_by_coordinator");
        return {
          kind: "stop",
          triggerId: item.triggerId,
          accepted: true,
          ticketId: ticket.id,
          reason: item.reason?.trim() || "Stopped ticket",
        };
      }

      case "ignore": {
        return {
          kind: "ignore",
          triggerId: item.triggerId,
          accepted: true,
          reason: item.reason?.trim() || "Ignored",
        };
      }
    }
  }

  assignWorkspace(
    ticketId: string,
    workspace: {
      workspaceMode?: WorkspaceMode;
      worktreePath: string | null;
      branchName: string | null;
      baseGitRef: string | null;
      targetBranch: string | null;
    },
  ): void {
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE scheduling_tickets
         SET workspace_mode = COALESCE(?, workspace_mode),
             worktree_path = ?,
             branch_name = ?,
             base_git_ref = ?,
             target_branch = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        workspace.workspaceMode ?? null,
        workspace.worktreePath,
        workspace.branchName,
        workspace.baseGitRef,
        workspace.targetBranch,
        now,
        ticketId,
      );
    this.onTicketChanged?.(ticketId);
  }

  markAssignmentRunning(
    ticketId: string,
    assignmentId: string,
    driverSessionId: string,
  ): boolean {
    const now = Date.now();
    return this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      const asg = this.getAssignment(assignmentId);
      if (
        !ticket ||
        ticket.endedAt != null ||
        ticket.archivedAt != null ||
        (ticket.status !== "queued" && ticket.status !== "running") ||
        ticket.activeAssignmentId !== assignmentId ||
        !asg ||
        asg.ticketId !== ticketId ||
        asg.status === "completed" ||
        asg.status === "stopped" ||
        asg.status === "failed"
      ) {
        this.db
          .prepare(
            `UPDATE scheduling_assignments
             SET status = 'stopped',
                 ended_at = COALESCE(ended_at, ?),
                 last_error = COALESCE(last_error, 'Aborted stale assignment for terminal/merging ticket')
             WHERE id = ? AND ticket_id = ? AND status IN ('pending', 'running')`,
          )
          .run(now, assignmentId, ticketId);
        return false;
      }

      this.db
        .prepare(
          `UPDATE scheduling_assignments
           SET status = 'running', driver_session_id = ?, last_error = NULL,
               started_at = COALESCE(started_at, ?), ended_at = NULL
           WHERE id = ? AND ticket_id = ?`,
        )
        .run(driverSessionId, now, assignmentId, ticketId);

      const ticketRes = this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = 'running', active_assignment_id = ?, retained_reason = NULL, updated_at = ?
           WHERE id = ? AND ended_at IS NULL AND status IN ('queued', 'running')`,
        )
        .run(assignmentId, now, ticketId);
      if (ticketRes.changes === 0) {
        return false;
      }
      this.onTicketChanged?.(ticketId);
      return true;
    })();
  }

  getLastDriverSessionId(
    ticketId: string,
    providerId?: string | null,
  ): string | null {
    const prov = providerId?.trim();
    const row = prov
      ? (this.db
          .prepare(
            `SELECT driver_session_id FROM scheduling_assignments
             WHERE ticket_id = ?
               AND provider_id = ?
               AND driver_session_id IS NOT NULL
               AND TRIM(driver_session_id) != ''
             ORDER BY attempt_no DESC, created_at DESC LIMIT 1`,
          )
          .get(ticketId, prov) as { driver_session_id: string } | undefined)
      : (this.db
          .prepare(
            `SELECT driver_session_id FROM scheduling_assignments
             WHERE ticket_id = ?
               AND driver_session_id IS NOT NULL
               AND TRIM(driver_session_id) != ''
             ORDER BY attempt_no DESC, created_at DESC LIMIT 1`,
          )
          .get(ticketId) as { driver_session_id: string } | undefined);
    return row?.driver_session_id ?? null;
  }

  /** P1 同 CLI 会话内热切换模型：同步更新工单与当前活跃 Assignment 的 model_id */
  updateAssignmentModel(
    ticketId: string,
    assignmentId: string,
    modelId: string,
    modelTier?: ModelTier | null,
  ): void {
    const now = Date.now();
    this.db.transaction(() => {
      this.db
        .prepare(`UPDATE scheduling_assignments SET model_id = ? WHERE id = ?`)
        .run(modelId, assignmentId);
      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET model_id = ?, model_tier = COALESCE(?, model_tier), updated_at = ?
           WHERE id = ?`,
        )
        .run(modelId, modelTier ?? null, now, ticketId);
      this.onTicketChanged?.(ticketId);
    })();
  }

  /** 额度上限 / 阶段交棒 / 人工交接：关闭旧 Assignment 并使用目标 CLI/模型排队启动接力 */
  failoverTicket(
    ticketId: string,
    input: {
      providerId: string;
      modelId: string;
      modelTier?: ModelTier;
      taskType?: SchedulingTaskType;
      reason: string;
      isCrossCliHandoff: boolean;
      handoffInteractionId?: string;
      retainedReason?: string;
      allowFromTerminal?: boolean;
      delayMs?: number;
    },
  ): { ticket: SchedulingTicket; assignmentId: string } {
    let shouldReleaseSlot = false;
    const out = this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket) {
        throw new Error(`Ticket '${ticketId}' not found`);
      }
      if (ticket.status === "merged") {
        throw new Error(`Ticket '${ticketId}' is already merged`);
      }
      if (ticket.status === "ready_to_merge" || ticket.status === "merging") {
        throw new Error(`Ticket '${ticketId}' is currently merging`);
      }
      if (
        !input.allowFromTerminal &&
        (TERMINAL_TICKET_STATUSES.has(ticket.status) || ticket.endedAt != null)
      ) {
        throw new Error(`Ticket '${ticketId}' has already ended`);
      }

      const now = Date.now();
      if (ticket.activeAssignmentId) {
        if (ticket.status === "running" || ticket.status === "waiting_human") {
          shouldReleaseSlot = true;
        }
        const activeAsg = this.getAssignment(ticket.activeAssignmentId);
        this.db
          .prepare(
            `UPDATE scheduling_assignments
             SET status = 'interrupted', last_error = ?, ended_at = COALESCE(ended_at, ?)
             WHERE id = ? AND status IN ('pending', 'running')`,
          )
          .run(input.reason.slice(0, 500), now, ticket.activeAssignmentId);
        if (
          (ticket.status === "running" || ticket.status === "waiting_human") &&
          activeAsg?.driverSessionId
        ) {
          this.effects.enqueue("stop_session", ticketId, {
            projectId: ticket.projectId,
            ticketId,
            sessionId: activeAsg.driverSessionId,
          });
        }
      }

      const maxRow = this.db
        .prepare(
          "SELECT COALESCE(MAX(attempt_no), 0) AS max_attempt FROM scheduling_assignments WHERE ticket_id = ?",
        )
        .get(ticketId) as { max_attempt: number };
      const nextAttemptNo = maxRow.max_attempt + 1;
      const assignmentId = shortId("asg");

      this.db
        .prepare(
          `INSERT INTO scheduling_assignments (
             id, ticket_id, attempt_no, role, provider_id, model_id, status, created_at
           ) VALUES (?, ?, ?, 'worker', ?, ?, 'pending', ?)`,
        )
        .run(
          assignmentId,
          ticketId,
          nextAttemptNo,
          input.providerId,
          input.modelId,
          now,
        );

      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = 'queued', active_assignment_id = ?,
               provider_id = ?, model_id = ?,
               model_tier = COALESCE(?, model_tier),
               task_type = COALESCE(?, task_type),
               retained_reason = ?,
               ended_at = NULL, human_action = NULL, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          assignmentId,
          input.providerId,
          input.modelId,
          input.modelTier ?? null,
          input.taskType ?? null,
          input.retainedReason ?? "quota_failover",
          now,
          ticketId,
        );

      this.effects.enqueue(
        "launch_assignment",
        ticketId,
        {
          projectId: ticket.projectId,
          ticketId,
          assignmentId,
          priorityHuman: false,
          isCrossCliHandoff: input.isCrossCliHandoff,
          handoffInteractionId: input.handoffInteractionId ?? null,
        },
        { delayMs: input.delayMs },
      );

      this.onTicketChanged?.(ticketId);
      return {
        ticket: this.getTicket(ticketId)!,
        assignmentId,
      };
    })();

    if (shouldReleaseSlot) {
      this.slots.release(ticketId);
    }
    return out;
  }

  /** 合入前异构盲审拦截退修：把结构化审查意见作为 recovery 输入重新排入 Worker 修复 */
  requeueTicketForReviewFix(
    ticketId: string,
    feedbackText: string,
  ): SchedulingTicket {
    return this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket) {
        throw new Error(`Ticket '${ticketId}' not found`);
      }
      if (ticket.status === "merged" || ticket.status === "stopped") {
        throw new Error(`Ticket '${ticketId}' has already ended`);
      }
      const now = Date.now();
      const inputId = shortId("inp");
      const triggerId = shortId("rev");
      this.db
        .prepare(
          `INSERT INTO scheduling_inputs (
             id, ticket_id, trigger_id, kind, from_human, text, created_at
           ) VALUES (?, ?, ?, 'recovery', 0, ?, ?)`,
        )
        .run(inputId, ticketId, triggerId, feedbackText, now);

      const maxRow = this.db
        .prepare(
          "SELECT COALESCE(MAX(attempt_no), 0) AS max_attempt FROM scheduling_assignments WHERE ticket_id = ?",
        )
        .get(ticketId) as { max_attempt: number };
      const assignmentId = shortId("asg");
      this.db
        .prepare(
          `INSERT INTO scheduling_assignments (
             id, ticket_id, attempt_no, role, provider_id, model_id, status, created_at
           ) VALUES (?, ?, ?, 'worker', ?, ?, 'pending', ?)`,
        )
        .run(
          assignmentId,
          ticketId,
          maxRow.max_attempt + 1,
          ticket.providerId,
          ticket.modelId,
          now,
        );

      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = 'queued', active_assignment_id = ?,
               retained_reason = 'blind_review_fix',
               ended_at = NULL, human_action = NULL, updated_at = ?
           WHERE id = ?`,
        )
        .run(assignmentId, now, ticketId);

      this.effects.enqueue("launch_assignment", ticketId, {
        projectId: ticket.projectId,
        ticketId,
        assignmentId,
        priorityHuman: false,
        isCrossCliHandoff: false,
      });

      this.onTicketChanged?.(ticketId);
      return this.getTicket(ticketId)!;
    })();
  }

  markTicketWaitingRecovery(
    ticketId: string,
    retainedReason: string,
  ): SchedulingTicket {
    const updated = this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket) {
        throw new Error(`Ticket '${ticketId}' not found`);
      }
      if (TERMINAL_TICKET_STATUSES.has(ticket.status) || ticket.endedAt != null) {
        return ticket;
      }
      const now = Date.now();
      if (ticket.activeAssignmentId) {
        this.db
          .prepare(
            `UPDATE scheduling_assignments
             SET status = 'interrupted', last_error = ?, ended_at = COALESCE(ended_at, ?)
             WHERE id = ? AND status IN ('pending', 'running')`,
          )
          .run(retainedReason.slice(0, 500), now, ticket.activeAssignmentId);
      }
      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = 'queued', retained_reason = ?, human_action = NULL, updated_at = ?
           WHERE id = ?`,
        )
        .run(retainedReason.slice(0, 500), now, ticketId);
      this.onTicketChanged?.(ticketId);
      return this.getTicket(ticketId)!;
    })();
    this.slots.release(ticketId);
    return updated;
  }

  markInputsDelivered(ticketId: string, inputIds: string[]): void {
    if (inputIds.length === 0) return;
    const now = Date.now();
    const stmt = this.db.prepare(
      `UPDATE scheduling_inputs
       SET delivered_at = COALESCE(delivered_at, ?)
       WHERE id = ? AND ticket_id = ?`,
    );
    this.db.transaction(() => {
      for (const id of inputIds) {
        stmt.run(now, id, ticketId);
      }
    })();
  }

  markInputsUndelivered(ticketId: string, inputIds: string[]): void {
    if (inputIds.length === 0) return;
    const stmt = this.db.prepare(
      `UPDATE scheduling_inputs
       SET delivered_at = NULL
       WHERE id = ? AND ticket_id = ?`,
    );
    this.db.transaction(() => {
      for (const id of inputIds) {
        stmt.run(id, ticketId);
      }
    })();
  }

  addNote(ticketId: string, text: string): SchedulingInput {
    const clean = text.trim();
    if (!clean) {
      throw new Error("Note text cannot be empty");
    }
    return this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket) {
        throw new Error(`Ticket '${ticketId}' not found`);
      }
      if (TERMINAL_TICKET_STATUSES.has(ticket.status) || ticket.endedAt != null) {
        throw new Error(`Ticket '${ticketId}' has ended`);
      }
      const now = Date.now();
      const inputId = shortId("inp");
      const triggerId = `note:${inputId}`;
      this.db
        .prepare(
          `INSERT INTO scheduling_inputs (
             id, ticket_id, trigger_id, kind, from_human, text, created_at
           ) VALUES (?, ?, ?, 'note', 0, ?, ?)`,
        )
        .run(inputId, ticketId, triggerId, clean, now);

      if (ticket.status === "running" || ticket.status === "waiting_human") {
        this.effects.enqueue("deliver_input", ticketId, {
          projectId: ticket.projectId,
          ticketId,
          inputId,
          priorityHuman: false,
        });
      }

      const row = this.db
        .prepare("SELECT * FROM scheduling_inputs WHERE id = ?")
        .get(inputId) as InputRow;
      return mapInputRow(row);
    })();
  }

  deliverHumanReply(
    ticketId: string,
    triggerId: string,
    text: string,
  ): SchedulingTicket {
    const clean = text.trim();
    const res = this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket) {
        throw new Error(`Ticket '${ticketId}' not found`);
      }
      if (TERMINAL_TICKET_STATUSES.has(ticket.status) || ticket.endedAt != null) {
        throw new Error(`Ticket '${ticketId}' has ended`);
      }
      const now = Date.now();
      const inputId = shortId("inp");
      this.db
        .prepare(
          `INSERT INTO scheduling_inputs (
             id, ticket_id, trigger_id, kind, from_human, text, created_at
           ) VALUES (?, ?, ?, 'human_reply', 1, ?, ?)`,
        )
        .run(inputId, ticketId, triggerId, clean, now);

      const nextStatus: TicketStatus =
        ticket.status === "waiting_human" ? "running" : ticket.status;
      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = ?, human_action = NULL, retained_reason = NULL, updated_at = ?
           WHERE id = ?`,
        )
        .run(nextStatus, now, ticketId);

      if (ticket.activeAssignmentId) {
        this.effects.enqueue("deliver_input", ticketId, {
          projectId: ticket.projectId,
          ticketId,
          inputId,
          priorityHuman: true,
        });
      } else {
        this.retryTicket(ticketId, { priorityHuman: true });
      }
      this.onTicketChanged?.(ticketId);
      return this.getTicket(ticketId)!;
    })();
    return res;
  }

  workerReport(ticketId: string, report: TicketReport): SchedulingTicket {
    let shouldReleaseSlot = false;
    let noOpIdempotent = false;
    const updated = this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket) {
        throw new Error(`Ticket '${ticketId}' not found`);
      }
      if (TERMINAL_TICKET_STATUSES.has(ticket.status) || ticket.endedAt != null) {
        throw new Error(`Ticket '${ticketId}' has ended; worker reports are disabled`);
      }
      if (
        MERGE_HANDOFF_TICKET_STATUSES.has(ticket.status) &&
        (report.state === "ready" || report.state === "progress")
      ) {
        noOpIdempotent = true;
        return ticket;
      }

      const now = Date.now();
      const reportJson = JSON.stringify(report);
      const hasHumanQuestion = Boolean(report.humanAction && report.humanAction.trim());
      const enqueueStopForActiveAssignment = () => {
        if (!ticket.activeAssignmentId) return;
        const asg = this.getAssignment(ticket.activeAssignmentId);
        if (asg?.driverSessionId) {
          this.effects.enqueue(
            "stop_session",
            ticketId,
            {
              projectId: ticket.projectId,
              ticketId,
              assignmentId: asg.id,
              sessionId: asg.driverSessionId,
            },
            { delayMs: 150 },
          );
        }
      };

      if (report.state === "progress") {
        const nextStatus: TicketStatus = hasHumanQuestion
          ? "waiting_human"
          : ticket.status === "queued"
            ? "running"
            : ticket.status;
        if (hasHumanQuestion) {
          shouldReleaseSlot = true;
        }
        this.db
          .prepare(
            `UPDATE scheduling_tickets
             SET status = ?, latest_report_json = ?, human_action = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(
            nextStatus,
            reportJson,
            report.humanAction ?? ticket.humanAction,
            now,
            ticketId,
          );
        return this.getTicket(ticketId)!;
      }

      if (report.state === "blocked") {
        shouldReleaseSlot = true;
        const nextStatus: TicketStatus = hasHumanQuestion ? "waiting_human" : "blocked";
        this.db
          .prepare(
            `UPDATE scheduling_tickets
             SET status = ?, latest_report_json = ?, human_action = ?,
                 retained_reason = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(
            nextStatus,
            reportJson,
            report.humanAction ?? null,
            `blocked:${report.summary.slice(0, 120)}`,
            now,
            ticketId,
          );
        return this.getTicket(ticketId)!;
      }

      if (report.state === "failed") {
        shouldReleaseSlot = true;
        if (ticket.activeAssignmentId) {
          enqueueStopForActiveAssignment();
          this.db
            .prepare(
              `UPDATE scheduling_assignments
               SET status = 'failed', last_error = ?, ended_at = ?
               WHERE id = ?`,
            )
            .run(report.summary.slice(0, 500), now, ticket.activeAssignmentId);
        }
        this.db
          .prepare(
            `UPDATE scheduling_tickets
             SET status = 'failed', latest_report_json = ?, human_action = ?,
                 retained_reason = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(
            reportJson,
            report.humanAction ?? null,
            `failed:${report.summary.slice(0, 120)}`,
            now,
            ticketId,
          );
        return this.getTicket(ticketId)!;
      }

      if (report.state === "dropped") {
        shouldReleaseSlot = true;
        if (ticket.activeAssignmentId) {
          enqueueStopForActiveAssignment();
          this.db
            .prepare(
              `UPDATE scheduling_assignments
               SET status = 'stopped', ended_at = ?
               WHERE id = ?`,
            )
            .run(now, ticket.activeAssignmentId);
        }
        this.db
          .prepare(
            `UPDATE scheduling_tickets
             SET status = 'stopped', latest_report_json = ?, retained_reason = ?,
                 ended_at = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(reportJson, "dropped_by_worker", now, now, ticketId);
        return this.getTicket(ticketId)!;
      }

      // state === 'ready'
      shouldReleaseSlot = true;
      if (ticket.activeAssignmentId) {
        enqueueStopForActiveAssignment();
        this.db
          .prepare(
            `UPDATE scheduling_assignments
             SET status = 'completed', ended_at = ?
             WHERE id = ?`,
          )
          .run(now, ticket.activeAssignmentId);
      }

      const needsWorktreeMerge =
        ticket.workspaceMode === "isolated_worktree" || Boolean(ticket.branchName);
      const needsSerialGate =
        !needsWorktreeMerge &&
        (ticket.hookDepth ?? 0) < MAX_HOOK_CHAIN_DEPTH &&
        Boolean(this.shouldRunSerialPostReviewOrApproval?.(ticket));
      if (needsWorktreeMerge || needsSerialGate) {
        this.db
          .prepare(
            `UPDATE scheduling_tickets
             SET status = 'ready_to_merge', latest_report_json = ?, human_action = NULL, updated_at = ?
             WHERE id = ?`,
          )
          .run(reportJson, now, ticketId);
        this.effects.enqueue("merge_ticket", ticketId, {
          projectId: ticket.projectId,
          ticketId,
        });
      } else {
        this.db
          .prepare(
            `UPDATE scheduling_tickets
             SET status = 'merged', latest_report_json = ?, human_action = NULL,
                 ended_at = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(reportJson, now, now, ticketId);
      }
      return this.getTicket(ticketId)!;
    })();

    if (noOpIdempotent) {
      return updated;
    }
    if (shouldReleaseSlot) {
      this.slots.release(ticketId);
    }
    this.onTicketChanged?.(ticketId);
    return updated;
  }

  workerHandback(
    ticketId: string,
    triggerId: string,
    reason: string,
  ): { queued: boolean } {
    return this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket) {
        throw new Error(`Ticket '${ticketId}' not found`);
      }
      if (TERMINAL_TICKET_STATUSES.has(ticket.status) || ticket.endedAt != null) {
        throw new Error(`Ticket '${ticketId}' has ended`);
      }
      if (ticket.handedBackTriggers.includes(triggerId)) {
        return { queued: false };
      }

      const now = Date.now();
      const nextHandbacks = [...ticket.handedBackTriggers, triggerId];
      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET handed_back_triggers_json = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(JSON.stringify(nextHandbacks), now, ticketId);

      const inputRow = this.db
        .prepare(
          `SELECT * FROM scheduling_inputs
           WHERE ticket_id = ? AND trigger_id = ?
           ORDER BY created_at DESC LIMIT 1`,
        )
        .get(ticketId, triggerId) as InputRow | undefined;

      if (inputRow) {
        this.db
          .prepare("UPDATE scheduling_inputs SET handed_back_at = ? WHERE id = ?")
          .run(now, inputRow.id);
      }

      const originUtterances = this.readProducerUtterancesForTrigger(
        ticket.projectId,
        triggerId,
      );
      const handbackText =
        formatProducerUtterancesVerbatim(originUtterances) ||
        inputRow?.text ||
        reason.trim();

      this.effects.enqueue(
        "route_turn",
        `${ticket.projectId}:handback:${triggerId}`,
        {
          projectId: ticket.projectId,
          triggerId,
          fromTicketId: ticketId,
          reason: reason.trim(),
          text: handbackText,
          isHandback: true,
        },
      );

      return { queued: true };
    })();
  }

  stopTicket(ticketId: string, reason = "stopped"): SchedulingTicket {
    let activeSessionId: string | null = null;
    const updated = this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket) {
        throw new Error(`Ticket '${ticketId}' not found`);
      }
      const now = Date.now();
      if (ticket.activeAssignmentId) {
        const asg = this.getAssignment(ticket.activeAssignmentId);
        if (asg?.driverSessionId && asg.status === "running") {
          activeSessionId = asg.driverSessionId;
        }
        this.db
          .prepare(
            `UPDATE scheduling_assignments
             SET status = 'stopped', ended_at = COALESCE(ended_at, ?)
             WHERE id = ?`,
          )
          .run(now, ticket.activeAssignmentId);
      }

      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = 'stopped', retained_reason = ?, ended_at = COALESCE(ended_at, ?), updated_at = ?
           WHERE id = ?`,
        )
        .run(reason, now, now, ticketId);

      if (activeSessionId) {
        this.effects.enqueue("stop_session", ticketId, {
          projectId: ticket.projectId,
          ticketId,
          sessionId: activeSessionId,
        });
      }
      this.onTicketChanged?.(ticketId);
      return this.getTicket(ticketId)!;
    })();

    this.slots.release(ticketId);
    return updated;
  }

  setTicketCapsuleId(ticketId: string, capsuleMessageId: string): void {
    this.db
      .prepare(
        "UPDATE scheduling_tickets SET capsule_message_id = ?, updated_at = ? WHERE id = ?",
      )
      .run(capsuleMessageId, Date.now(), ticketId);
  }

  hibernateWaitingTicket(ticketId: string): { sessionId: string | null } {
    return this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket || ticket.status !== "waiting_human") {
        return { sessionId: null };
      }
      const now = Date.now();
      let sessionId: string | null = null;
      if (ticket.activeAssignmentId) {
        const asg = this.getAssignment(ticket.activeAssignmentId);
        sessionId = asg?.driverSessionId ?? null;
        this.db
          .prepare(
            `UPDATE scheduling_assignments
             SET status = 'interrupted', last_error = 'Hibernated while waiting for human', ended_at = COALESCE(ended_at, ?)
             WHERE id = ?`,
          )
          .run(now, ticket.activeAssignmentId);
      }
      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET active_assignment_id = NULL, updated_at = ?
           WHERE id = ?`,
        )
        .run(now, ticketId);
      this.onTicketChanged?.(ticketId);
      return { sessionId };
    })();
  }

  retryTicket(
    ticketId: string,
    options: { priorityHuman?: boolean; delayMs?: number } = {},
  ): SchedulingTicket {
    let shouldReleaseSlot = false;
    const updated = this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket) {
        throw new Error(`Ticket '${ticketId}' not found`);
      }
      if (ticket.status === "merged") {
        throw new Error(`Ticket '${ticketId}' is already merged`);
      }
      if (ticket.status === "ready_to_merge" || ticket.status === "merging") {
        throw new Error(`Ticket '${ticketId}' is currently merging and cannot be retried`);
      }

      const now = Date.now();
      // Idempotent guard: already queued -> wake deferred launch_assignment without spawning duplicate assignment
      if (ticket.status === "queued" && ticket.activeAssignmentId) {
        this.db
          .prepare(
            `UPDATE scheduling_tickets
             SET retained_reason = NULL, human_action = NULL, updated_at = ?
             WHERE id = ?`,
          )
          .run(now, ticketId);
        const woke = this.effects.rescheduleDueNow("launch_assignment", ticketId);
        if (!woke) {
          this.effects.enqueue(
            "launch_assignment",
            ticketId,
            {
              projectId: ticket.projectId,
              ticketId,
              assignmentId: ticket.activeAssignmentId,
              priorityHuman: options.priorityHuman === true,
            },
            { delayMs: options.delayMs },
          );
        }
        this.onTicketChanged?.(ticketId);
        return this.getTicket(ticketId)!;
      }

      // Active running / waiting_human ticket -> cleanly stop old session & release slot before reassigning
      if (
        (ticket.status === "running" || ticket.status === "waiting_human") &&
        ticket.activeAssignmentId
      ) {
        shouldReleaseSlot = true;
        const activeAsg = this.getAssignment(ticket.activeAssignmentId);
        this.db
          .prepare(
            `UPDATE scheduling_assignments
             SET status = 'stopped', ended_at = COALESCE(ended_at, ?)
             WHERE id = ?`,
          )
          .run(now, ticket.activeAssignmentId);
        if (activeAsg?.driverSessionId) {
          this.effects.enqueue("stop_session", ticketId, {
            projectId: ticket.projectId,
            ticketId,
            sessionId: activeAsg.driverSessionId,
          });
        }
      } else {
        this.db
          .prepare("DELETE FROM scheduling_effects WHERE kind = 'stop_session' AND effect_key = ?")
          .run(ticketId);
      }

      const maxRow = this.db
        .prepare(
          "SELECT COALESCE(MAX(attempt_no), 0) AS max_attempt FROM scheduling_assignments WHERE ticket_id = ?",
        )
        .get(ticketId) as { max_attempt: number };

      const nextAttemptNo = maxRow.max_attempt + 1;
      const shouldReResolveRouting = ticket.modelSource !== "explicit";
      const nextRouting = shouldReResolveRouting
        ? resolveWorkerRouting({
            explicitTaskType: ticket.taskType,
            roleLabel: ticket.roleLabel,
            taskTitle: ticket.title,
            goalMd: ticket.mandate,
            attemptNo: nextAttemptNo,
            currentTier: ticket.modelTier ?? null,
            settings: this.getLiveRoutingSettings(),
          })
        : {
            taskType: ticket.taskType ?? ("coding" as SchedulingTaskType),
            providerId: ticket.providerId,
            modelId: ticket.modelId,
            modelTier: ticket.modelTier ?? ("t2" as ModelTier),
            modelSource: ticket.modelSource ?? ("explicit" as ExecutionModelSource),
          };

      const assignmentId = shortId("asg");
      this.db
        .prepare(
          `INSERT INTO scheduling_assignments (
             id, ticket_id, attempt_no, role, provider_id, model_id, status, created_at
           ) VALUES (?, ?, ?, 'worker', ?, ?, 'pending', ?)`,
        )
        .run(
          assignmentId,
          ticketId,
          nextAttemptNo,
          nextRouting.providerId,
          nextRouting.modelId,
          now,
        );

      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = 'queued', active_assignment_id = ?,
               provider_id = ?, model_id = ?, model_tier = ?, model_source = ?, task_type = ?,
               retained_reason = NULL, ended_at = NULL, human_action = NULL, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          assignmentId,
          nextRouting.providerId,
          nextRouting.modelId,
          nextRouting.modelTier,
          nextRouting.modelSource,
          nextRouting.taskType,
          now,
          ticketId,
        );

      this.effects.enqueue(
        "launch_assignment",
        ticketId,
        {
          projectId: ticket.projectId,
          ticketId,
          assignmentId,
          priorityHuman: options.priorityHuman === true,
        },
        { delayMs: options.delayMs },
      );

      this.onTicketChanged?.(ticketId);
      return this.getTicket(ticketId)!;
    })();

    if (shouldReleaseSlot) {
      this.slots.release(ticketId);
    }
    return updated;
  }

  markTicketMerged(ticketId: string, mergeCommitSha: string): SchedulingTicket {
    const updated = this.db.transaction(() => {
      const ticket = this.getTicket(ticketId);
      if (!ticket) {
        throw new Error(`Ticket '${ticketId}' not found`);
      }
      const now = Date.now();
      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = 'merged', merge_commit_sha = ?, retained_reason = NULL,
               ended_at = COALESCE(ended_at, ?), updated_at = ?
           WHERE id = ?`,
        )
        .run(mergeCommitSha, now, now, ticketId);

      const strayAssignments = this.db
        .prepare(
          `SELECT id, status, driver_session_id
           FROM scheduling_assignments
           WHERE ticket_id = ? AND status IN ('pending', 'running')`,
        )
        .all(ticketId) as Array<{
          id: string;
          status: string;
          driver_session_id: string | null;
        }>;
      for (const stray of strayAssignments) {
        if (stray.status === "running" && stray.driver_session_id) {
          this.effects.enqueue("stop_session", ticketId, {
            projectId: ticket.projectId,
            ticketId,
            sessionId: stray.driver_session_id,
          });
        }
      }
      this.db
        .prepare(
          `UPDATE scheduling_assignments
           SET status = 'stopped', ended_at = COALESCE(ended_at, ?),
               last_error = COALESCE(last_error, 'Closed after ticket merged')
           WHERE ticket_id = ? AND status IN ('pending', 'running')`,
        )
        .run(now, ticketId);
      this.db
        .prepare(
          `DELETE FROM scheduling_effects
           WHERE effect_key = ? AND kind IN ('launch_assignment', 'deliver_input')`,
        )
        .run(ticketId);

      if (ticket.worktreePath || ticket.branchName) {
        this.effects.enqueue("cleanup_worktree", ticketId, {
          projectId: ticket.projectId,
          ticketId,
          worktreePath: ticket.worktreePath,
          branchName: ticket.branchName,
        });
      }
      this.onTicketChanged?.(ticketId);
      return this.getTicket(ticketId)!;
    })();

    this.slots.release(ticketId);
    return updated;
  }

  markTicketMergeBlocked(ticketId: string, reason: string): SchedulingTicket {
    const updated = this.db.transaction(() => {
      const now = Date.now();
      this.db
        .prepare(
          `UPDATE scheduling_tickets
           SET status = 'merge_blocked', retained_reason = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(reason.slice(0, 300), now, ticketId);
      this.onTicketChanged?.(ticketId);
      return this.getTicket(ticketId)!;
    })();
    this.slots.release(ticketId);
    return updated;
  }

  markTicketMerging(ticketId: string): SchedulingTicket {
    return this.db.transaction(() => {
      const now = Date.now();
      this.db
        .prepare(
          "UPDATE scheduling_tickets SET status = 'merging', updated_at = ? WHERE id = ?",
        )
        .run(now, ticketId);
      this.onTicketChanged?.(ticketId);
      return this.getTicket(ticketId)!;
    })();
  }

  markWorktreeCleaned(ticketId: string): void {
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE scheduling_tickets
         SET worktree_path = NULL, branch_name = NULL, updated_at = ?
         WHERE id = ?`,
      )
      .run(now, ticketId);
  }

  /** Reconciles split-brain terminal states and interrupted running/queued/merging/human-reply assignments on server startup. */
  reconcileInterrupted(): {
    recoveredTickets: number;
    recoveredQueuedTickets: number;
    recoveredMergingTickets: number;
    recoveredWaitingHumanTickets: number;
    recoveredTicketIds: string[];
    reconciledMergedTicketIds: string[];
    reconciledTerminalTicketIds: string[];
  } {
    return this.db.transaction(() => {
      const now = Date.now();
      const recoveredTicketIds: string[] = [];
      const recoveredSet = new Set<string>();
      const reconciledMergedTicketIds: string[] = [];
      const reconciledTerminalTicketIds: string[] = [];

      // Step A: Heal split-brain tickets already merged in merge_queue or holding merge_commit_sha + ended_at
      const splitMergedRows = this.db
        .prepare(
          `SELECT t.id, t.project_id, t.merge_commit_sha, t.ended_at,
                  mq.merged_commit_sha AS mq_sha, mq.merged_at AS mq_at
           FROM scheduling_tickets t
           LEFT JOIN scheduling_merge_queue mq ON mq.ticket_id = t.id
           WHERE t.archived_at IS NULL
             AND t.status != 'merged'
             AND (
               mq.status = 'merged'
               OR (t.ended_at IS NOT NULL AND t.merge_commit_sha IS NOT NULL AND TRIM(t.merge_commit_sha) != '')
             )`,
        )
        .all() as Array<{
          id: string;
          project_id: string;
          merge_commit_sha: string | null;
          ended_at: number | null;
          mq_sha: string | null;
          mq_at: number | null;
        }>;
      for (const sm of splitMergedRows) {
        const resolvedSha =
          sm.merge_commit_sha?.trim() || sm.mq_sha?.trim() || "reconciled";
        const resolvedEndedAt = sm.ended_at ?? sm.mq_at ?? now;
        this.db
          .prepare(
            `UPDATE scheduling_tickets
             SET status = 'merged', merge_commit_sha = ?, ended_at = ?,
                 retained_reason = NULL, updated_at = ?
             WHERE id = ?`,
          )
          .run(resolvedSha, resolvedEndedAt, now, sm.id);
        this.db
          .prepare(
            `UPDATE scheduling_assignments
             SET status = 'stopped', ended_at = COALESCE(ended_at, ?),
                 last_error = COALESCE(last_error, 'Reconciled stale assignment after merge')
             WHERE ticket_id = ? AND status IN ('pending', 'running')`,
          )
          .run(now, sm.id);
        this.db
          .prepare(
            `DELETE FROM scheduling_effects
             WHERE effect_key = ? AND kind IN ('launch_assignment', 'deliver_input')`,
          )
          .run(sm.id);
        reconciledMergedTicketIds.push(sm.id);
      }

      // Step B: Heal non-merged active-looking tickets that already carry a non-null ended_at
      const splitTerminalRows = this.db
        .prepare(
          `SELECT id, retained_reason, ended_at
           FROM scheduling_tickets
           WHERE archived_at IS NULL
             AND status IN ('running', 'queued', 'ready_to_merge', 'merging', 'waiting_human')
             AND ended_at IS NOT NULL`,
        )
        .all() as Array<{ id: string; retained_reason: string | null; ended_at: number }>;
      for (const st of splitTerminalRows) {
        const nextStatus: TicketStatus = (st.retained_reason ?? "").startsWith("failed:")
          ? "failed"
          : "stopped";
        this.db
          .prepare(
            `UPDATE scheduling_tickets
             SET status = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(nextStatus, now, st.id);
        this.db
          .prepare(
            `UPDATE scheduling_assignments
             SET status = 'stopped', ended_at = COALESCE(ended_at, ?),
                 last_error = COALESCE(last_error, 'Reconciled stale assignment on ended ticket')
             WHERE ticket_id = ? AND status IN ('pending', 'running')`,
          )
          .run(now, st.id);
        this.db
          .prepare(
            `DELETE FROM scheduling_effects
             WHERE effect_key = ? AND kind IN ('launch_assignment', 'deliver_input')`,
          )
          .run(st.id);
        reconciledTerminalTicketIds.push(st.id);
      }

      // Step C: Requeue genuinely interrupted running tickets
      const activeRows = this.db
        .prepare(
          `SELECT * FROM scheduling_tickets
           WHERE status = 'running' AND ended_at IS NULL AND archived_at IS NULL
           ORDER BY created_at ASC`,
        )
        .all() as TicketRow[];

      let recoveredTickets = 0;

      for (const row of activeRows) {
        if (row.active_assignment_id) {
          this.db
            .prepare(
              `UPDATE scheduling_assignments
               SET status = 'interrupted', last_error = 'Host restarted while running', ended_at = ?
               WHERE id = ? AND status = 'running'`,
            )
            .run(now, row.active_assignment_id);
        }

        const maxRow = this.db
          .prepare(
            "SELECT COALESCE(MAX(attempt_no), 0) AS max_attempt FROM scheduling_assignments WHERE ticket_id = ?",
          )
          .get(row.id) as { max_attempt: number };

        const newAssignmentId = shortId("asg");
        this.db
          .prepare(
            `INSERT INTO scheduling_assignments (
               id, ticket_id, attempt_no, role, provider_id, model_id, status, created_at
             ) VALUES (?, ?, ?, 'worker', ?, ?, 'pending', ?)`,
          )
          .run(
            newAssignmentId,
            row.id,
            maxRow.max_attempt + 1,
            row.provider_id,
            row.model_id,
            now,
          );

        this.db
          .prepare(
            `INSERT INTO scheduling_inputs (
               id, ticket_id, trigger_id, kind, from_human, text, created_at
             ) VALUES (?, ?, ?, 'recovery', 0, ?, ?)`,
          )
          .run(
            shortId("inp"),
            row.id,
            `recovery:${newAssignmentId}`,
            "服务端重启后恢复执行，请检查当前工作区进度并继续完成。",
            now,
          );

        this.db
          .prepare(
            `UPDATE scheduling_tickets
             SET status = 'queued', active_assignment_id = ?, retained_reason = NULL, updated_at = ?
             WHERE id = ?`,
          )
          .run(newAssignmentId, now, row.id);

        this.effects.enqueue("launch_assignment", row.id, {
          projectId: row.project_id,
          ticketId: row.id,
          assignmentId: newAssignmentId,
          recovery: true,
        });

        recoveredTickets += 1;
        recoveredSet.add(row.id);
        recoveredTicketIds.push(row.id);
        this.onTicketChanged?.(row.id);
      }

      // Step D: Heal stranded queued tickets (missing launch_assignment or stale future backoff)
      let recoveredQueuedTickets = 0;
      const queuedRows = this.db
        .prepare(
          `SELECT id, project_id, active_assignment_id, provider_id, model_id
           FROM scheduling_tickets
           WHERE status = 'queued' AND ended_at IS NULL AND archived_at IS NULL
           ORDER BY created_at ASC`,
        )
        .all() as Array<{
          id: string;
          project_id: string;
          active_assignment_id: string | null;
          provider_id: string;
          model_id: string | null;
        }>;
      for (const qr of queuedRows) {
        if (recoveredSet.has(qr.id)) continue;
        let assignmentId = qr.active_assignment_id;
        const existingAsg = assignmentId
          ? (this.db
              .prepare("SELECT id, status FROM scheduling_assignments WHERE id = ?")
              .get(assignmentId) as { id: string; status: string } | undefined)
          : undefined;
        if (!existingAsg || existingAsg.status !== "pending") {
          const maxRow = this.db
            .prepare(
              "SELECT COALESCE(MAX(attempt_no), 0) AS max_attempt FROM scheduling_assignments WHERE ticket_id = ?",
            )
            .get(qr.id) as { max_attempt: number };
          assignmentId = shortId("asg");
          this.db
            .prepare(
              `INSERT INTO scheduling_assignments (
                 id, ticket_id, attempt_no, role, provider_id, model_id, status, created_at
               ) VALUES (?, ?, ?, 'worker', ?, ?, 'pending', ?)`,
            )
            .run(
              assignmentId,
              qr.id,
              maxRow.max_attempt + 1,
              qr.provider_id,
              qr.model_id,
              now,
            );
          this.db
            .prepare(
              "UPDATE scheduling_tickets SET active_assignment_id = ?, updated_at = ? WHERE id = ?",
            )
            .run(assignmentId, now, qr.id);
        }

        const existingEff = this.db
          .prepare(
            "SELECT due_at FROM scheduling_effects WHERE kind = 'launch_assignment' AND effect_key = ?",
          )
          .get(qr.id) as { due_at: number } | undefined;
        if (!existingEff || !existingAsg || existingAsg.status !== "pending") {
          this.effects.enqueue("launch_assignment", qr.id, {
            projectId: qr.project_id,
            ticketId: qr.id,
            assignmentId,
            recovery: true,
          });
          recoveredQueuedTickets += 1;
          recoveredSet.add(qr.id);
          recoveredTicketIds.push(qr.id);
          this.onTicketChanged?.(qr.id);
        } else if (existingEff.due_at > now) {
          this.db
            .prepare(
              `UPDATE scheduling_effects
               SET due_at = ?, attempts = 0, last_error = NULL, updated_at = ?
               WHERE kind = 'launch_assignment' AND effect_key = ?`,
            )
            .run(now, now, qr.id);
          recoveredQueuedTickets += 1;
          recoveredSet.add(qr.id);
          recoveredTicketIds.push(qr.id);
        }
      }

      // Step E: Recover interrupted ready_to_merge / merging tickets (skip producer-gated or human-escalated)
      let recoveredMergingTickets = 0;
      const mergeRows = this.db
        .prepare(
          `SELECT id, project_id, status
           FROM scheduling_tickets
           WHERE status IN ('ready_to_merge', 'merging')
             AND ended_at IS NULL
             AND archived_at IS NULL
           ORDER BY updated_at ASC`,
        )
        .all() as Array<{ id: string; project_id: string; status: TicketStatus }>;
      for (const mr of mergeRows) {
        const mqRow = this.db
          .prepare(
            "SELECT status, require_approval FROM scheduling_merge_queue WHERE ticket_id = ?",
          )
          .get(mr.id) as { status: string; require_approval: number } | undefined;
        if (
          mqRow &&
          (mqRow.status === "merged" ||
            mqRow.status === "discarded" ||
            mqRow.status === "needs_human" ||
            (mqRow.status === "queued" && mqRow.require_approval === 1))
        ) {
          continue;
        }
        if (mr.status === "merging") {
          this.db
            .prepare(
              "UPDATE scheduling_tickets SET status = 'ready_to_merge', updated_at = ? WHERE id = ?",
            )
            .run(now, mr.id);
        }
        if (
          mqRow &&
          (mqRow.status === "rebasing" ||
            mqRow.status === "gate_checking" ||
            mqRow.status === "integrating")
        ) {
          this.db
            .prepare(
              `UPDATE scheduling_merge_queue
               SET status = 'queued', last_error = NULL, updated_at = ?
               WHERE ticket_id = ?`,
            )
            .run(now, mr.id);
        }
        this.effects.enqueue("merge_ticket", mr.id, {
          projectId: mr.project_id,
          ticketId: mr.id,
        });
        recoveredMergingTickets += 1;
        if (!recoveredSet.has(mr.id)) {
          recoveredSet.add(mr.id);
          recoveredTicketIds.push(mr.id);
        }
        this.onTicketChanged?.(mr.id);
      }

      // Step F: Detach stale active assignments on waiting_human tickets and wake undelivered human replies
      let recoveredWaitingHumanTickets = 0;
      const staleWaitingRows = this.db
        .prepare(
          `SELECT id, project_id, active_assignment_id, provider_id, model_id
           FROM scheduling_tickets
           WHERE status = 'waiting_human' AND archived_at IS NULL`,
        )
        .all() as Array<{
          id: string;
          project_id: string;
          active_assignment_id: string | null;
          provider_id: string;
          model_id: string | null;
        }>;
      for (const wr of staleWaitingRows) {
        if (wr.active_assignment_id) {
          this.db
            .prepare(
              `UPDATE scheduling_assignments
               SET status = 'interrupted', last_error = 'Detached after host restart', ended_at = COALESCE(ended_at, ?)
               WHERE id = ?`,
            )
            .run(now, wr.active_assignment_id);
          this.db
            .prepare("UPDATE scheduling_tickets SET active_assignment_id = NULL WHERE id = ?")
            .run(wr.id);
        }

        const undeliveredHuman = this.db
          .prepare(
            `SELECT COUNT(*) AS c
             FROM scheduling_inputs
             WHERE ticket_id = ?
               AND from_human = 1
               AND delivered_at IS NULL
               AND handed_back_at IS NULL`,
          )
          .get(wr.id) as { c: number };
        if (undeliveredHuman.c > 0) {
          const maxRow = this.db
            .prepare(
              "SELECT COALESCE(MAX(attempt_no), 0) AS max_attempt FROM scheduling_assignments WHERE ticket_id = ?",
            )
            .get(wr.id) as { max_attempt: number };
          const newAssignmentId = shortId("asg");
          this.db
            .prepare(
              `INSERT INTO scheduling_assignments (
                 id, ticket_id, attempt_no, role, provider_id, model_id, status, created_at
               ) VALUES (?, ?, ?, 'worker', ?, ?, 'pending', ?)`,
            )
            .run(
              newAssignmentId,
              wr.id,
              maxRow.max_attempt + 1,
              wr.provider_id,
              wr.model_id,
              now,
            );
          this.db
            .prepare(
              `UPDATE scheduling_tickets
               SET status = 'queued', active_assignment_id = ?,
                   human_action = NULL, retained_reason = NULL, updated_at = ?
               WHERE id = ?`,
            )
            .run(newAssignmentId, now, wr.id);
          this.effects.enqueue("launch_assignment", wr.id, {
            projectId: wr.project_id,
            ticketId: wr.id,
            assignmentId: newAssignmentId,
            priorityHuman: true,
            recovery: true,
          });
          recoveredWaitingHumanTickets += 1;
          if (!recoveredSet.has(wr.id)) {
            recoveredSet.add(wr.id);
            recoveredTicketIds.push(wr.id);
          }
          this.onTicketChanged?.(wr.id);
        }
      }

      return {
        recoveredTickets,
        recoveredQueuedTickets,
        recoveredMergingTickets,
        recoveredWaitingHumanTickets,
        recoveredTicketIds,
        reconciledMergedTicketIds,
        reconciledTerminalTicketIds,
      };
    })();
  }

  attachTicketHarnessMetadata(
    ticketId: string,
    meta: {
      intentLane?: IntentLane | null;
      sprintContract?: SprintContract | null;
      explorePlanId?: string | null;
      hookDepth?: number;
    },
  ): SchedulingTicket | null {
    const existing = this.getTicket(ticketId);
    if (!existing) return null;
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE scheduling_tickets
         SET intent_lane = ?,
             sprint_contract_json = ?,
             explore_plan_id = ?,
             hook_depth = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        meta.intentLane !== undefined ? meta.intentLane : existing.intentLane ?? null,
        meta.sprintContract !== undefined
          ? meta.sprintContract
            ? JSON.stringify(meta.sprintContract)
            : null
          : existing.sprintContract
            ? JSON.stringify(existing.sprintContract)
            : null,
        meta.explorePlanId !== undefined
          ? meta.explorePlanId
          : existing.explorePlanId ?? null,
        meta.hookDepth !== undefined ? meta.hookDepth : existing.hookDepth ?? 0,
        now,
        ticketId,
      );
    this.onTicketChanged?.(ticketId);
    return this.getTicket(ticketId);
  }

  createExpandedPlanTickets(
    projectId: string,
    plan: ExplorePlan,
    groups: ExpandedTicketGroup[],
    buildContract: (group: ExpandedTicketGroup) => SprintContract,
    resolveTarget?: (
      taskType: SchedulingTaskType,
      roleLabel: string,
      title: string,
      mandate: string,
    ) => {
      providerId: string;
      modelId: string | null;
      modelTier: ModelTier;
      modelSource: ExecutionModelSource;
    },
  ): SchedulingTicket[] {
    if (groups.length === 0) return [];
    const createdIds: string[] = [];
    const ticketIdByTaskKey = new Map<string, string>();
    const preAllocated = groups.map((group) => {
      const ticketId = shortId("tkt");
      ticketIdByTaskKey.set(group.primary.key, ticketId);
      for (const sub of group.substeps) {
        ticketIdByTaskKey.set(sub.key, ticketId);
      }
      return { group, ticketId, assignmentId: shortId("asg"), inputId: shortId("inp") };
    });

    const now = Date.now();
    this.db.transaction(() => {
      for (const item of preAllocated) {
        const { group, ticketId, assignmentId, inputId } = item;
        const t = group.primary;
        const dependsOnIds = Array.from(
          new Set(
            group.dependsOnKeys
              .map((k) => ticketIdByTaskKey.get(k))
              .filter((id): id is string => Boolean(id && id !== ticketId)),
          ),
        );
        const substepLines =
          group.substeps.length > 0
            ? [
                "",
                "## 折叠子步骤清单（同工单顺序完成）",
                ...group.substeps.map(
                  (s, idx) =>
                    `${idx + 1}. **${s.title}** (${s.key}): ${s.goal}${s.targetFiles.length > 0 ? ` [文件: ${s.targetFiles.join(", ")}]` : ""}`,
                ),
              ]
            : [];
        const mandate = [
          `[探索方案 ${plan.id} 展开工单 | 目标: ${t.goal}]`,
          ...(t.targetFiles.length > 0 ? [`- 目标文件范围：${t.targetFiles.join(", ")}`] : []),
          ...(t.acceptanceCriteria.length > 0
            ? ["", "## 验收标准", ...t.acceptanceCriteria.map((c) => `- ${c}`)]
            : []),
          ...(t.verificationCommand ? [`- 验证命令：\`${t.verificationCommand}\``] : []),
          ...substepLines,
        ].join("\n");

        const routing = resolveTarget
          ? resolveTarget(t.taskType, t.roleLabel, t.title, mandate)
          : resolveWorkerRouting({
              explicitTaskType: t.taskType,
              roleLabel: t.roleLabel,
              taskTitle: t.title,
              goalMd: mandate,
              attemptNo: 1,
              settings: this.getLiveRoutingSettings(),
            });
        const sprintContract = buildContract(group);

        this.db
          .prepare(
            `INSERT INTO scheduling_tickets (
               id, project_id, title, mandate, producer_verbatim, coordinator_summary,
               role_label, task_type, status, workspace_mode,
               depends_on_json, origin_message_id, origin_scope,
               active_assignment_id, provider_id, model_id,
               model_tier, model_source,
               intent_lane, sprint_contract_json, explore_plan_id, hook_depth,
               created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', 'isolated_worktree', ?, ?, 'project', ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
          )
          .run(
            ticketId,
            projectId,
            t.title,
            mandate,
            t.goal,
            plan.summary || t.title,
            t.roleLabel || "开发",
            t.taskType,
            JSON.stringify(dependsOnIds),
            plan.id,
            assignmentId,
            routing.providerId,
            routing.modelId,
            routing.modelTier,
            routing.modelSource,
            plan.lane,
            JSON.stringify(sprintContract),
            plan.id,
            now,
            now,
          );

        this.db
          .prepare(
            `INSERT INTO scheduling_assignments (
               id, ticket_id, attempt_no, role, provider_id, model_id, status, created_at
             ) VALUES (?, ?, 1, 'worker', ?, ?, 'pending', ?)`,
          )
          .run(assignmentId, ticketId, routing.providerId, routing.modelId, now);

        this.db
          .prepare(
            `INSERT INTO scheduling_inputs (
               id, ticket_id, trigger_id, kind, from_human, text, created_at
             ) VALUES (?, ?, ?, 'origin', 1, ?, ?)`,
          )
          .run(inputId, ticketId, `${plan.id}:${t.key}`, mandate, now);

        this.effects.enqueue("launch_assignment", ticketId, {
          projectId,
          ticketId,
          assignmentId,
          priorityHuman: false,
        });
        createdIds.push(ticketId);
      }
    })();

    for (const id of createdIds) {
      this.onTicketChanged?.(id);
    }
    return createdIds
      .map((id) => this.getTicket(id))
      .filter((t): t is SchedulingTicket => Boolean(t));
  }

  createHookFollowupTicket(
    projectId: string,
    triggerTicket: SchedulingTicket,
    rule: ProjectHookRule,
    resolveTarget?: (
      taskType: SchedulingTaskType,
      roleLabel: string,
      title: string,
      mandate: string,
    ) => {
      providerId: string;
      modelId: string | null;
      modelTier: ModelTier;
      modelSource: ExecutionModelSource;
    },
  ): SchedulingTicket {
    const ticketId = shortId("tkt");
    const assignmentId = shortId("asg");
    const inputId = shortId("inp");
    const now = Date.now();
    const hookDepth = (triggerTicket.hookDepth ?? 0) + 1;
    const dependsOn =
      rule.action.dependsOnTriggerTicket !== false ? [triggerTicket.id] : [];
    const mandate = [
      rule.action.mandate,
      "",
      `[确定性项目钩子触发 | rule=${rule.id} | triggerTicket=${triggerTicket.id}（「${triggerTicket.title}」） | hookDepth=${hookDepth}]`,
    ].join("\n");

    const routing = resolveTarget
      ? resolveTarget(
          rule.action.taskType,
          rule.action.roleLabel,
          rule.action.title,
          mandate,
        )
      : resolveWorkerRouting({
          explicitTaskType: rule.action.taskType,
          roleLabel: rule.action.roleLabel,
          taskTitle: rule.action.title,
          goalMd: mandate,
          attemptNo: 1,
          settings: this.getLiveRoutingSettings(),
        });

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO scheduling_tickets (
             id, project_id, title, mandate, producer_verbatim, coordinator_summary,
             role_label, task_type, status, workspace_mode,
             depends_on_json, origin_message_id, origin_scope,
             active_assignment_id, provider_id, model_id,
             model_tier, model_source,
             intent_lane, sprint_contract_json, explore_plan_id, hook_depth,
             created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', 'serial_shared', ?, ?, ?, ?, ?, ?, ?, ?, 'L1_fast', NULL, NULL, ?, ?, ?)`,
        )
        .run(
          ticketId,
          projectId,
          rule.action.title,
          mandate,
          rule.action.mandate,
          `由钩子 ${rule.name} 自动派发`,
          rule.action.roleLabel,
          rule.action.taskType,
          JSON.stringify(dependsOn),
          `hook:${rule.id}:${triggerTicket.id}`,
          triggerTicket.originScope ?? "project",
          assignmentId,
          routing.providerId,
          routing.modelId,
          routing.modelTier,
          routing.modelSource,
          hookDepth,
          now,
          now,
        );

      this.db
        .prepare(
          `INSERT INTO scheduling_assignments (
             id, ticket_id, attempt_no, role, provider_id, model_id, status, created_at
           ) VALUES (?, ?, 1, 'worker', ?, ?, 'pending', ?)`,
        )
        .run(assignmentId, ticketId, routing.providerId, routing.modelId, now);

      this.db
        .prepare(
          `INSERT INTO scheduling_inputs (
             id, ticket_id, trigger_id, kind, from_human, text, created_at
           ) VALUES (?, ?, ?, 'origin', 0, ?, ?)`,
        )
        .run(inputId, ticketId, `hook:${rule.id}:${triggerTicket.id}`, mandate, now);

      this.effects.enqueue("launch_assignment", ticketId, {
        projectId,
        ticketId,
        assignmentId,
        priorityHuman: false,
      });
    })();

    this.onTicketChanged?.(ticketId);
    return this.getTicket(ticketId)!;
  }

  markSerialTicketMerged(ticketId: string): SchedulingTicket {
    const existing = this.getTicket(ticketId);
    if (!existing) {
      throw new Error(`Ticket '${ticketId}' not found`);
    }
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE scheduling_tickets
         SET status = 'merged', retained_reason = NULL, ended_at = COALESCE(ended_at, ?), updated_at = ?
         WHERE id = ?`,
      )
      .run(now, now, ticketId);
    this.onTicketChanged?.(ticketId);
    return this.getTicket(ticketId)!;
  }
}
