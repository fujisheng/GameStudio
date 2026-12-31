import { z } from "zod";
import type { Task } from "./entities.js";
import type { TaskStatus } from "./enums.js";
import {
  ExecutionAssigneeDisplaySchema,
  ExecutionTelemetrySchema,
  isActivelyExecutingPhase,
  type ExecutionPhase,
} from "./execution-telemetry.js";
import { OrgMemberSummarySchema } from "./org.js";
import { SchedulingErrorCategorySchema } from "./scheduling-errors.js";
import {
  SessionPurposeSchema,
  WorkItemReviewPolicySchema,
  WorkItemSessionStatsSchema,
} from "./session-lineage.js";
import {
  TaskReportDiffFilesResponseSchema,
  TaskReportTypeSchema,
} from "./task-reports.js";
import { WorkspaceModeV2Schema } from "./workspace-policy.js";
import { normalizeWorkItemPriority } from "./member-runtime-policy.js";

export const WorkItemStatusSchema = z.enum([
  "planned",
  "in_progress",
  "waiting",
  "needs_you",
  "blocked",
  "done",
  "canceled",
]);
export type WorkItemStatus = z.infer<typeof WorkItemStatusSchema>;

export const WorkItemTypeSchema = z.enum([
  "epic",
  "feature",
  "task",
  "subtask",
  "bug",
  "design",
  "art",
  "qa",
  "milestone",
  "decision",
  "ops",
  "auto",
]);
export type WorkItemType = z.infer<typeof WorkItemTypeSchema>;

export const WorkItemPrioritySchema = z.enum(["p0", "p1", "p2", "p3"]);
export type WorkItemPriority = z.infer<typeof WorkItemPrioritySchema>;

export const WorkItemProgressModeSchema = z.enum([
  "manual",
  "auto_subtasks",
  "auto_tickets",
]);
export type WorkItemProgressMode = z.infer<typeof WorkItemProgressModeSchema>;

export const WorkItemDepTypeSchema = z.enum([
  "blocks",
  "finish_to_start",
  "start_to_start",
  "finish_to_finish",
  "start_to_finish",
  "relates_to",
]);
export type WorkItemDepType = z.infer<typeof WorkItemDepTypeSchema>;

export const WorkItemEventKindSchema = z.enum([
  "created",
  "comment",
  "status",
  "claim",
  "unclaim",
  "assign",
  "reassign",
  "schedule",
  "progress",
  "ask",
  "answer",
  "link",
  "checklist",
  "dependency",
  "archive",
  "restore",
]);
export type WorkItemEventKind = z.infer<typeof WorkItemEventKindSchema>;

export const WorkItemLinkKindSchema = z.enum([
  "ticket",
  "explore_plan",
  "message",
  "artifact",
  "task_report",
  "url",
  "effect",
  "thread",
]);
export type WorkItemLinkKind = z.infer<typeof WorkItemLinkKindSchema>;

export const WorkItemNeedsYouOptionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  description: z.string().optional(),
  recommended: z.boolean().optional(),
});
export type WorkItemNeedsYouOption = z.infer<typeof WorkItemNeedsYouOptionSchema>;

export const WorkItemNeedsYouPayloadSchema = z.object({
  question: z.string().min(1).max(400),
  comment: z.string().max(2000).optional(),
  options: z.array(WorkItemNeedsYouOptionSchema).max(6).default([]),
  multiSelect: z.boolean().optional(),
  dispatchMessageId: z.string().nullable().optional(),
});
export type WorkItemNeedsYouPayload = z.infer<typeof WorkItemNeedsYouPayloadSchema>;

export const WorkItemHealthFlagSchema = z.enum([
  "overdue",
  "at_risk",
  "blocked",
  "needs_you",
  "waiting",
  "unscheduled",
]);
export type WorkItemHealthFlag = z.infer<typeof WorkItemHealthFlagSchema>;

export const TaskLifecycleStageSchema = z.enum([
  "backlog",
  "planning",
  "executing",
  "reviewing",
  "completed",
]);
export type TaskLifecycleStage = z.infer<typeof TaskLifecycleStageSchema>;

export const TaskExceptionStateSchema = z.enum([
  "none",
  "blocked",
  "failed",
  "canceled",
]);
export type TaskExceptionState = z.infer<typeof TaskExceptionStateSchema>;

export interface DerivedTaskLifecycle {
  stage: TaskLifecycleStage;
  exception: TaskExceptionState;
  needsYou: boolean;
  needsYouReason: string | null;
  completedStepIndex: number; // 0..4
}

export interface DeriveTaskLifecycleTicketLike {
  status?: string | null;
  ticketStatus?: string | null;
  hasReport?: boolean;
  dependencyBlocked?: unknown | null;
  telemetry?: { phase?: ExecutionPhase | string | null } | null;
  executionPhase?: ExecutionPhase | string | null;
  errorCategory?: string | null;
}

export interface DeriveTaskLifecyclePlanLike {
  status?: string | null;
}

export interface DeriveTaskLifecycleInput {
  status?: WorkItemStatus | string | null;
  lifecycleStage?: TaskLifecycleStage | null;
  actualStartAt?: number | null;
  archivedAt?: number | null;
  needsYouPayload?: { question?: string | null } | null;
  linkedTickets?: ReadonlyArray<DeriveTaskLifecycleTicketLike>;
  explorePlans?: ReadonlyArray<DeriveTaskLifecyclePlanLike>;
  hasPlan?: boolean;
  explorePlanIds?: ReadonlyArray<string>;
  reportCount?: number;
  mergeQueueStatuses?: ReadonlyArray<string>;
  legacyTaskStatus?: string | null;
  standaloneTicketStatus?: string | null;
  standaloneJobStatus?: string | null;
  dependencyBlocked?: unknown | null;
  hasPendingGate?: boolean;
  hasOpenBlocker?: boolean;
  hasPendingDispatchDecision?: boolean;
}

const STAGE_STEP_INDEX: Readonly<Record<TaskLifecycleStage, number>> = {
  backlog: 0,
  planning: 1,
  executing: 2,
  reviewing: 3,
  completed: 4,
};

const ACTIVE_WORKING_TICKET_STATUSES = new Set([
  "running",
  "starting",
  "waiting_human",
  "needs_input",
  "ready_to_merge",
  "merging",
]);

const ACTIVE_NON_REVIEW_TICKET_STATUSES = new Set([
  "running",
  "starting",
  "queued",
  "waiting_human",
  "needs_input",
]);

const NON_ACTIVE_TELEMETRY_PHASES = new Set([
  "waiting_schedule",
  "waiting_executor",
  "waiting_auth_recovery",
  "waiting_auto_retry",
  "failed",
  "completed",
  "canceled",
]);

const REVIEW_TICKET_STATUSES = new Set([
  "ready_to_merge",
  "merging",
  "merge_blocked",
]);

const ACTIVE_MERGE_QUEUE_STATUSES = new Set([
  "queued",
  "rebasing",
  "gate_checking",
  "integrating",
  "needs_human",
]);

function normalizeCanceledSpelling(raw: string | null | undefined): string {
  const s = (raw ?? "").trim().toLowerCase();
  return s === "cancelled" ? "canceled" : s;
}

function effectiveTicketStatus(ticket: DeriveTaskLifecycleTicketLike): string {
  return normalizeCanceledSpelling(ticket.ticketStatus ?? ticket.status);
}

function effectiveTicketPhase(ticket: DeriveTaskLifecycleTicketLike): string {
  return String(ticket.telemetry?.phase ?? ticket.executionPhase ?? "")
    .trim()
    .toLowerCase();
}

const TERMINAL_TICKET_STATUSES = new Set([
  "merged",
  "done",
  "stopped",
  "canceled",
  "failed",
]);

const TERMINAL_NON_FAILED_TICKET_STATUSES = new Set([
  "merged",
  "done",
  "stopped",
  "canceled",
]);

function isTicketWaitingAuth(
  ticket: DeriveTaskLifecycleTicketLike,
  status: string,
): boolean {
  if (TERMINAL_TICKET_STATUSES.has(status)) return false;
  const phase = effectiveTicketPhase(ticket);
  if (phase === "waiting_auth_recovery") return true;
  const errCat = (ticket.errorCategory ?? "").trim().toLowerCase();
  return (
    status === "blocked" &&
    (errCat === "auth_failed" || errCat === "credential_expired")
  );
}

function isTicketEffectivelyFailed(
  ticket: DeriveTaskLifecycleTicketLike,
  status: string,
): boolean {
  if (TERMINAL_NON_FAILED_TICKET_STATUSES.has(status)) return false;
  return status === "failed" || effectiveTicketPhase(ticket) === "failed";
}

function isTicketActivelyWorking(
  ticket: DeriveTaskLifecycleTicketLike,
  status: string,
): boolean {
  if (TERMINAL_TICKET_STATUSES.has(status)) return false;
  const phase = effectiveTicketPhase(ticket);
  if (phase) {
    if (NON_ACTIVE_TELEMETRY_PHASES.has(phase)) return false;
    if (isActivelyExecutingPhase(phase as ExecutionPhase)) return true;
  }
  return ACTIVE_WORKING_TICKET_STATUSES.has(status);
}

/**
 * Single source of truth deriving the 5-stage task lifecycle backbone,
 * 3 exception branches, and orthogonal needsYou intervention signal.
 */
export function deriveTaskLifecycleStage(
  input: DeriveTaskLifecycleInput,
): DerivedTaskLifecycle {
  const status = normalizeCanceledSpelling(input.status);
  const legacyStatus = normalizeCanceledSpelling(input.legacyTaskStatus);
  const standaloneTicketStatus = normalizeCanceledSpelling(input.standaloneTicketStatus);
  const standaloneJobStatus = normalizeCanceledSpelling(input.standaloneJobStatus);
  const linkedTickets = input.linkedTickets ?? [];
  const ticketStatuses = linkedTickets.map(effectiveTicketStatus);
  const mergeQueueStatuses = (input.mergeQueueStatuses ?? []).map((s) =>
    s.trim().toLowerCase(),
  );
  const explorePlans = input.explorePlans ?? [];
  const archived = input.archivedAt != null;

  const hasAuthBlockedTicket = linkedTickets.some((t, idx) =>
    isTicketWaitingAuth(t, ticketStatuses[idx]!),
  );
  const hasFailedTicket = linkedTickets.some((t, idx) =>
    isTicketEffectivelyFailed(t, ticketStatuses[idx]!),
  );
  const hasActivelyWorkingTicket = linkedTickets.some((t, idx) =>
    isTicketActivelyWorking(t, ticketStatuses[idx]!),
  );

  // 1. Exception state
  let exception: TaskExceptionState = "none";
  if (
    status === "canceled" ||
    legacyStatus === "canceled" ||
    (!status && (standaloneTicketStatus === "stopped" || standaloneJobStatus === "stopped"))
  ) {
    exception = "canceled";
  } else if (status === "done" || archived) {
    exception = "none";
  } else if (
    status === "blocked" ||
    status === "waiting" ||
    Boolean(input.hasOpenBlocker) ||
    legacyStatus === "blocked" ||
    hasAuthBlockedTicket ||
    ticketStatuses.some((s) => s === "blocked") ||
    linkedTickets.some(
      (t, idx) =>
        ticketStatuses[idx] === "waiting_deps" &&
        (t.dependencyBlocked != null || input.dependencyBlocked != null),
    ) ||
    (!status &&
      (standaloneTicketStatus === "blocked" ||
        (standaloneTicketStatus === "waiting_deps" && input.dependencyBlocked != null)))
  ) {
    exception = "blocked";
  } else if (
    (hasFailedTicket && !hasActivelyWorkingTicket) ||
    (!status && (standaloneTicketStatus === "failed" || standaloneJobStatus === "failed"))
  ) {
    exception = "failed";
  }

  // 2. Orthogonal needsYou signal
  let needsYou = false;
  let needsYouReason: string | null = null;
  if (status !== "done" && exception !== "canceled" && !archived) {
    if (status === "needs_you") {
      needsYou = true;
      needsYouReason = input.needsYouPayload?.question?.trim() || "等待人工拍板";
    } else if (hasAuthBlockedTicket) {
      needsYou = true;
      needsYouReason = "等待模型认证恢复";
    } else if (
      ticketStatuses.some((s) => s === "merge_blocked") ||
      standaloneTicketStatus === "merge_blocked" ||
      mergeQueueStatuses.some((s) => s === "needs_human")
    ) {
      needsYou = true;
      needsYouReason = "合并待人工审批";
    } else if (
      ticketStatuses.some((s) => s === "waiting_human" || s === "needs_input") ||
      standaloneTicketStatus === "waiting_human" ||
      standaloneJobStatus === "needs_input"
    ) {
      needsYou = true;
      needsYouReason = "Worker 请求人工确认";
    } else if (input.hasPendingGate) {
      needsYou = true;
      needsYouReason = "门禁待审批";
    } else if (input.hasPendingDispatchDecision) {
      needsYou = true;
      needsYouReason = "调度决策待拍板";
    }
  }

  // 3. Backbone 5-stage lifecycle (highest priority first)
  const hasActiveNonReviewTicket = linkedTickets.some((t, idx) => {
    const s = ticketStatuses[idx]!;
    if (TERMINAL_TICKET_STATUSES.has(s)) return false;
    const p = effectiveTicketPhase(t);
    if (
      p &&
      NON_ACTIVE_TELEMETRY_PHASES.has(p) &&
      p !== "waiting_schedule" &&
      p !== "waiting_executor"
    ) {
      return false;
    }
    if (p && isActivelyExecutingPhase(p as ExecutionPhase)) return true;
    return ACTIVE_NON_REVIEW_TICKET_STATUSES.has(s);
  });
  const allLinkedTicketsFinishedOrReported =
    linkedTickets.length > 0 &&
    linkedTickets.every(
      (t, idx) =>
        ticketStatuses[idx] === "merged" ||
        ticketStatuses[idx] === "done" ||
        t.hasReport === true,
    );

  let stage: TaskLifecycleStage = "backlog";
  if (
    status === "done" ||
    archived ||
    exception === "canceled" ||
    (!status &&
      (standaloneTicketStatus === "merged" ||
        standaloneJobStatus === "done" ||
        legacyStatus === "done"))
  ) {
    stage = "completed";
  } else if (
    input.lifecycleStage === "reviewing" ||
    input.lifecycleStage === "executing" ||
    input.lifecycleStage === "planning" ||
    input.lifecycleStage === "backlog"
  ) {
    // Cut point C8: persisted non-terminal lifecycleStage is authoritative;
    // child tickets/merge queues/reports NEVER implicitly promote executing/planning -> reviewing.
    stage = input.lifecycleStage;
  } else if (
    ticketStatuses.some((s) => REVIEW_TICKET_STATUSES.has(s)) ||
    standaloneTicketStatus === "ready_to_merge" ||
    standaloneTicketStatus === "merging" ||
    standaloneTicketStatus === "merge_blocked" ||
    mergeQueueStatuses.some((s) => ACTIVE_MERGE_QUEUE_STATUSES.has(s)) ||
    Boolean(input.hasPendingGate) ||
    legacyStatus === "in_review" ||
    legacyStatus === "changes_requested" ||
    (!hasActiveNonReviewTicket &&
      (allLinkedTicketsFinishedOrReported ||
        ((input.reportCount ?? 0) > 0 &&
          status === "in_progress" &&
          linkedTickets.length === 0)))
  ) {
    stage = "reviewing";
  } else if (
    status === "in_progress" ||
    status === "waiting" ||
    hasFailedTicket ||
    hasActivelyWorkingTicket ||
    ticketStatuses.some(
      (s) =>
        s === "running" ||
        s === "starting" ||
        s === "waiting_human" ||
        s === "needs_input" ||
        s === "failed",
    ) ||
    standaloneTicketStatus === "running" ||
    standaloneTicketStatus === "starting" ||
    standaloneTicketStatus === "waiting_human" ||
    standaloneTicketStatus === "failed" ||
    standaloneJobStatus === "running" ||
    standaloneJobStatus === "starting" ||
    standaloneJobStatus === "needs_input" ||
    standaloneJobStatus === "failed" ||
    legacyStatus === "in_progress" ||
    ((status === "needs_you" || status === "blocked") &&
      (input.actualStartAt != null || linkedTickets.length > 0))
  ) {
    stage = "executing";
  } else if (
    explorePlans.some(
      (p) => p.status === "exploring" || p.status === "ready" || p.status === "saved",
    ) ||
    Boolean(input.hasPlan || (input.explorePlanIds && input.explorePlanIds.length > 0))
  ) {
    stage = "planning";
  } else {
    stage = "backlog";
  }

  return {
    stage,
    exception,
    needsYou,
    needsYouReason,
    completedStepIndex: STAGE_STEP_INDEX[stage],
  };
}

export const WorkItemLinkedTicketSummarySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  status: z.string().min(1),
  ticketStatus: z.string().nullable().optional(),
  agentId: z.string().default(""),
  modelId: z.string().nullable().optional(),
  effectiveModelLabel: z.string().optional(),
  roleLabel: z.string().default(""),
  ownerMemberId: z.string().nullable().optional(),
  initiatorMemberId: z.string().nullable().optional(),
  initiator: OrgMemberSummarySchema.nullable().optional(),
  sessionPurpose: SessionPurposeSchema.optional(),
  explorePlanId: z.string().nullable().optional(),
  branchName: z.string().nullable().optional(),
  mergeCommitSha: z.string().nullable().optional(),
  hasReport: z.boolean().optional(),
  startedAt: z.number().int().nullable().optional(),
  createdAt: z.number().int().nonnegative().default(0),
  updatedAt: z.number().int().nonnegative().default(0),
  finishedAt: z.number().int().nullable().optional(),
  telemetry: ExecutionTelemetrySchema.nullable().optional(),
  errorCategory: SchedulingErrorCategorySchema.nullable().optional(),
  errorSummary: z.string().max(500).nullable().optional(),
  workspaceMode: WorkspaceModeV2Schema.nullable().optional(),
});
export type WorkItemLinkedTicketSummary = z.infer<
  typeof WorkItemLinkedTicketSummarySchema
>;

export const TaskArchetypeSchema = z.enum([
  "discovery",
  "epic",
  "implementation",
  "lightweight",
]);
export type TaskArchetype = z.infer<typeof TaskArchetypeSchema>;

export const TaskDecisionStatusSchema = z.enum([
  "open",
  "decided",
  "superseded",
]);
export type TaskDecisionStatus = z.infer<typeof TaskDecisionStatusSchema>;

export const TaskDecisionOptionSchema = z.object({
  label: z.string().trim().min(1).max(200),
  pros: z.string().trim().max(500).optional(),
  cons: z.string().trim().max(500).optional(),
  chosen: z.boolean().optional(),
});
export type TaskDecisionOption = z.infer<typeof TaskDecisionOptionSchema>;

export const TaskDecisionRecordSchema = z.object({
  id: z.string().min(1),
  workItemId: z.string().min(1),
  title: z.string().trim().min(1).max(240),
  status: TaskDecisionStatusSchema.default("decided"),
  rationale: z.string().max(4000).default(""),
  options: z.array(TaskDecisionOptionSchema).max(10).optional(),
  decidedBy: z.string().trim().min(1).nullable().optional(),
  decidedByName: z.string().trim().min(1).nullable().optional(),
  decidedAt: z.number().int().nonnegative().nullable().optional(),
  traceRef: z.string().trim().min(1).max(300).nullable().optional(),
  promotedDocPath: z.string().trim().min(1).max(400).nullable().optional(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type TaskDecisionRecord = z.infer<typeof TaskDecisionRecordSchema>;

export const TaskPublishedDocRoleSchema = z.enum([
  "gdd",
  "tech_spec",
  "art_spec",
  "qa_report",
  "conclusion",
  "reference",
]);
export type TaskPublishedDocRole = z.infer<typeof TaskPublishedDocRoleSchema>;

export const TaskPublishedDocSourceSchema = z.enum([
  "explicit",
  "report",
  "artifact_link",
  "promoted_decision",
]);
export type TaskPublishedDocSource = z.infer<typeof TaskPublishedDocSourceSchema>;

export const TaskPublishedDocLinkSchema = z.object({
  docPath: z.string().trim().min(1).max(400),
  title: z.string().trim().min(1).max(240),
  category: z.enum(["design", "tech", "art", "qa", "general"]).default("general"),
  role: TaskPublishedDocRoleSchema.default("reference"),
  updatedAt: z.number().int().nonnegative().nullable().optional(),
  source: TaskPublishedDocSourceSchema.default("explicit"),
});
export type TaskPublishedDocLink = z.infer<typeof TaskPublishedDocLinkSchema>;

export const CreateTaskDecisionInputSchema = z.object({
  title: z.string().trim().min(1).max(240),
  status: TaskDecisionStatusSchema.optional().default("decided"),
  rationale: z.string().trim().max(4000).optional().default(""),
  options: z.array(TaskDecisionOptionSchema).max(10).optional(),
  decidedBy: z.string().trim().min(1).nullable().optional(),
  decidedByName: z.string().trim().min(1).nullable().optional(),
  decidedAt: z.number().int().nonnegative().nullable().optional(),
  traceRef: z.string().trim().min(1).max(300).nullable().optional(),
});
export type CreateTaskDecisionInput = z.infer<typeof CreateTaskDecisionInputSchema>;

export const UpdateTaskDecisionInputSchema = z.object({
  title: z.string().trim().min(1).max(240).optional(),
  status: TaskDecisionStatusSchema.optional(),
  rationale: z.string().trim().max(4000).optional(),
  options: z.array(TaskDecisionOptionSchema).max(10).nullable().optional(),
  decidedBy: z.string().trim().min(1).nullable().optional(),
  decidedByName: z.string().trim().min(1).nullable().optional(),
  decidedAt: z.number().int().nonnegative().nullable().optional(),
  traceRef: z.string().trim().min(1).max(300).nullable().optional(),
});
export type UpdateTaskDecisionInput = z.infer<typeof UpdateTaskDecisionInputSchema>;

export const PromoteTaskDecisionInputSchema = z.object({
  category: z.enum(["design", "tech", "art", "qa", "general"]).optional().default("design"),
  fileName: z.string().trim().min(1).max(160).optional(),
  title: z.string().trim().min(1).max(240).optional(),
  role: TaskPublishedDocRoleSchema.optional().default("conclusion"),
});
export type PromoteTaskDecisionInput = z.infer<typeof PromoteTaskDecisionInputSchema>;

export const UpsertWorkItemDocLinkInputSchema = z.object({
  docPath: z.string().trim().min(1).max(400),
  role: TaskPublishedDocRoleSchema.optional(),
  title: z.string().trim().max(240).optional(),
  category: z.enum(["design", "tech", "art", "qa", "general"]).optional(),
});
export type UpsertWorkItemDocLinkInput = z.infer<typeof UpsertWorkItemDocLinkInputSchema>;

export const DocLinkedWorkItemSummarySchema = z.object({
  id: z.string().min(1),
  code: z.string().min(1),
  title: z.string().min(1),
  status: WorkItemStatusSchema,
  lifecycleStage: TaskLifecycleStageSchema.nullable().optional(),
  progress: z.number().int().min(0).max(100),
  taskArchetype: TaskArchetypeSchema,
  role: TaskPublishedDocRoleSchema.default("reference"),
});
export type DocLinkedWorkItemSummary = z.infer<typeof DocLinkedWorkItemSummarySchema>;

export const WorkItemSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  number: z.number().int().positive(),
  parentItemId: z.string().nullable().default(null),
  missionId: z.string().nullable().optional(),
  milestoneId: z.string().nullable().default(null),
  originMessageId: z.string().nullable().default(null),
  legacyTaskId: z.string().nullable().default(null),
  title: z.string().min(1),
  descriptionMd: z.string().default(""),
  doneMeans: z.string().default(""),
  itemType: WorkItemTypeSchema.default("task"),
  status: WorkItemStatusSchema.default("planned"),
  priority: WorkItemPrioritySchema.default("p2"),
  labels: z.array(z.string()).default([]),
  phaseName: z.string().default(""),
  ownerMemberId: z.string().min(1),
  assigneeMemberId: z.string().nullable().default(null),
  claimedAt: z.number().int().nullable().default(null),
  requesterMemberId: z.string().nullable().default(null),
  reviewerMemberId: z.string().nullable().default(null),
  needsYouMemberId: z.string().nullable().default(null),
  needsYouPayload: WorkItemNeedsYouPayloadSchema.nullable().default(null),
  startAt: z.number().int().nullable().default(null),
  dueAt: z.number().int().nullable().default(null),
  actualStartAt: z.number().int().nullable().default(null),
  completedAt: z.number().int().nullable().default(null),
  estimateHours: z.number().nonnegative().nullable().default(null),
  actualHours: z.number().nonnegative().nullable().default(null),
  isMilestone: z.boolean().default(false),
  progressPct: z.number().int().min(0).max(100).default(0),
  progressMode: WorkItemProgressModeSchema.default("manual"),
  waitingNote: z.string().nullable().default(null),
  waitingWakeRef: z.string().nullable().default(null),
  checkbackAt: z.number().int().nullable().default(null),
  blockedReason: z.string().nullable().default(null),
  version: z.number().int().positive().default(1),
  archivedAt: z.number().int().nullable().default(null),
  archivedReason: z.string().nullable().default(null),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  // Optional hydrated summaries
  owner: OrgMemberSummarySchema.nullable().optional(),
  assignee: OrgMemberSummarySchema.nullable().optional(),
  effectiveAssignee: ExecutionAssigneeDisplaySchema.nullable().optional(),
  requester: OrgMemberSummarySchema.nullable().optional(),
  reviewer: OrgMemberSummarySchema.nullable().optional(),
  linkedTickets: z.array(WorkItemLinkedTicketSummarySchema).optional(),
  dependsOnItemIds: z.array(z.string()).optional(),
  checklistTotal: z.number().int().nonnegative().optional(),
  checklistDone: z.number().int().nonnegative().optional(),
  commentCount: z.number().int().nonnegative().optional(),
  childCount: z.number().int().nonnegative().optional(),
  healthFlags: z.array(WorkItemHealthFlagSchema).optional(),
  lifecycleStage: TaskLifecycleStageSchema.nullable().optional(),
  reportCount: z.number().int().nonnegative().optional(),
  latestReportId: z.string().nullable().optional(),
  latestReportType: TaskReportTypeSchema.nullable().optional(),
  hasPlan: z.boolean().optional(),
  explorePlanIds: z.array(z.string()).optional(),
  openAnnotationCount: z.number().int().nonnegative().optional(),
  originThreadId: z.string().nullable().optional(),
  reviewPolicy: WorkItemReviewPolicySchema.optional(),
  reviewSubmittedAt: z.number().int().nullable().optional(),
  reviewSubmittedByMemberId: z.string().nullable().optional(),
  reviewSubmittedBy: OrgMemberSummarySchema.nullable().optional(),
  sessionStats: WorkItemSessionStatsSchema.optional(),
  isPendingReview: z.boolean().optional(),
  taskArchetype: TaskArchetypeSchema.nullable().optional(),
  effectiveProgress: z.number().int().min(0).max(100).optional(),
  decisionCount: z.number().int().nonnegative().optional(),
  publishedDocCount: z.number().int().nonnegative().optional(),
  childDoneCount: z.number().int().nonnegative().optional(),
});
export type WorkItem = z.infer<typeof WorkItemSchema>;

export const WorkItemChecklistItemSchema = z.object({
  id: z.string().min(1),
  itemId: z.string().min(1),
  title: z.string().min(1),
  isDone: z.boolean().default(false),
  assigneeMemberId: z.string().nullable().default(null),
  sortOrder: z.number().int().default(0),
  doneAt: z.number().int().nullable().default(null),
  doneByMemberId: z.string().nullable().default(null),
  createdAt: z.number().int().nonnegative(),
});
export type WorkItemChecklistItem = z.infer<typeof WorkItemChecklistItemSchema>;

export const WorkItemDependencySchema = z.object({
  itemId: z.string().min(1),
  dependsOnItemId: z.string().min(1),
  depType: WorkItemDepTypeSchema.default("finish_to_start"),
  lagHours: z.number().default(0),
  createdAt: z.number().int().nonnegative(),
});
export type WorkItemDependency = z.infer<typeof WorkItemDependencySchema>;

export const WorkItemEventSchema = z.object({
  id: z.string().min(1),
  itemId: z.string().min(1),
  actorMemberId: z.string().nullable().default(null),
  actorUserId: z.string().nullable().default(null),
  actorDisplayName: z.string().nullable().optional(),
  kind: WorkItemEventKindSchema,
  bodyMd: z.string().default(""),
  payload: z.record(z.unknown()).default({}),
  createdAt: z.number().int().nonnegative(),
});
export type WorkItemEvent = z.infer<typeof WorkItemEventSchema>;

export const WorkItemLinkSchema = z.object({
  id: z.string().min(1),
  itemId: z.string().min(1),
  kind: WorkItemLinkKindSchema,
  ref: z.string().min(1),
  meta: z.record(z.unknown()).default({}),
  createdAt: z.number().int().nonnegative(),
});
export type WorkItemLink = z.infer<typeof WorkItemLinkSchema>;

export const WorkItemLinkedArtifactDocSchema = z.object({
  path: z.string().min(1),
  title: z.string().optional(),
  category: z.string().nullable().optional(),
  kind: z.string().nullable().optional(),
  rawUrl: z.string().nullable().optional(),
  sourceTaskId: z.string().nullable().optional(),
  sourceLabel: z.string().nullable().optional(),
  updatedAt: z.number().int().nonnegative().nullable().optional(),
});
export type WorkItemLinkedArtifactDoc = z.infer<
  typeof WorkItemLinkedArtifactDocSchema
>;

export const WorkItemLinkedReportSummarySchema = z.object({
  taskId: z.string().min(1),
  title: z.string().min(1),
  reportType: TaskReportTypeSchema.nullable().optional(),
  roleLabel: z.string().nullable().optional(),
  source: z.string().optional(),
  status: z.string().optional(),
  executiveSummary: z.string().default(""),
  qaVerdict: z.string().nullable().optional(),
  gateStatus: z.string().nullable().optional(),
  changedFiles: z.array(z.string()).optional(),
  wikiDocsUpdated: z
    .array(
      z.object({
        path: z.string().min(1),
        title: z.string().optional(),
      }),
    )
    .optional(),
  processArtifacts: z.array(WorkItemLinkedArtifactDocSchema).optional(),
  visualShowcasePaths: z.array(z.string()).optional(),
  artAssetSpecs: z
    .array(
      z.object({
        name: z.string().min(1),
        assetType: z.string().optional(),
        path: z.string().optional(),
        specs: z.string().optional(),
      }),
    )
    .optional(),
  branchName: z.string().nullable().optional(),
  mergeCommitSha: z.string().nullable().optional(),
  previewUrl: z.string().nullable().optional(),
  openAnnotationCount: z.number().int().nonnegative().optional(),
  sourceSessionId: z.string().nullable().optional(),
  initiatorMemberId: z.string().nullable().optional(),
  initiator: OrgMemberSummarySchema.nullable().optional(),
  workItemId: z.string().nullable().optional(),
  sessionPurpose: SessionPurposeSchema.nullable().optional(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type WorkItemLinkedReportSummary = z.infer<
  typeof WorkItemLinkedReportSummarySchema
>;

export const WorkItemLinkedExplorePlanSummarySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  status: z.string().min(1),
  lane: z.string().min(1),
  summary: z.string().default(""),
  previewHtmlPath: z.string().nullable().optional(),
  expandedTicketIds: z.array(z.string()).default([]),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type WorkItemLinkedExplorePlanSummary = z.infer<
  typeof WorkItemLinkedExplorePlanSummarySchema
>;

export const WorkItemTraceSummarySchema = z.object({
  totalEvents: z.number().int().nonnegative(),
  ticketCount: z.number().int().nonnegative(),
  botTurnCount: z.number().int().nonnegative(),
  latestEventAt: z.number().int().nonnegative().nullable(),
  latestEventTitle: z.string().nullable(),
});
export type WorkItemTraceSummary = z.infer<typeof WorkItemTraceSummarySchema>;

export const WorkItemDetailSchema = z.object({
  item: WorkItemSchema,
  checklists: z.array(WorkItemChecklistItemSchema).default([]),
  dependencies: z.array(WorkItemDependencySchema).default([]),
  dependents: z.array(WorkItemDependencySchema).default([]),
  watcherMemberIds: z.array(z.string()).default([]),
  watchers: z.array(OrgMemberSummarySchema).optional(),
  events: z.array(WorkItemEventSchema).default([]),
  links: z.array(WorkItemLinkSchema).default([]),
  linkedTickets: z.array(WorkItemLinkedTicketSummarySchema).default([]),
  linkedReports: z.array(WorkItemLinkedReportSummarySchema).optional(),
  linkedExplorePlans: z.array(WorkItemLinkedExplorePlanSummarySchema).optional(),
  childWorkItems: z.array(WorkItemSchema).optional(),
  linkedDocs: z.array(WorkItemLinkedArtifactDocSchema).optional(),
  diffSummaries: z.array(TaskReportDiffFilesResponseSchema).optional(),
  traceSummary: WorkItemTraceSummarySchema.nullable().optional(),
  decisions: z.array(TaskDecisionRecordSchema).optional(),
  publishedDocs: z.array(TaskPublishedDocLinkSchema).optional(),
  taskArchetype: TaskArchetypeSchema.optional(),
  effectiveProgress: z.number().int().min(0).max(100).optional(),
});
export type WorkItemDetail = z.infer<typeof WorkItemDetailSchema>;

const NormalizedWorkItemPriorityInputSchema = z.preprocess(
  (val) => {
    const norm = normalizeWorkItemPriority(val);
    return norm !== undefined ? norm : val;
  },
  WorkItemPrioritySchema,
);

// Input Schemas
export const CreateWorkItemInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  descriptionMd: z.string().max(16_000).optional().default(""),
  doneMeans: z.string().trim().max(1000).optional().default(""),
  itemType: WorkItemTypeSchema.optional().default("task"),
  priority: NormalizedWorkItemPriorityInputSchema.optional().default("p2"),
  labels: z.array(z.string().trim().min(1).max(40)).max(20).optional().default([]),
  phaseName: z.string().trim().max(80).optional().default(""),
  parentItemId: z.string().trim().min(1).nullable().optional(),
  missionId: z.string().trim().min(1).nullable().optional(),
  milestoneId: z.string().trim().min(1).nullable().optional(),
  originThreadId: z.string().trim().min(1).nullable().optional(),
  originMessageId: z.string().trim().min(1).nullable().optional(),
  reviewPolicy: WorkItemReviewPolicySchema.optional(),
  ownerMemberId: z.string().trim().min(1).optional(),
  assigneeMemberId: z.string().trim().min(1).nullable().optional(),
  requesterMemberId: z.string().trim().min(1).nullable().optional(),
  reviewerMemberId: z.string().trim().min(1).nullable().optional(),
  startAt: z.number().int().nullable().optional(),
  dueAt: z.number().int().nullable().optional(),
  estimateHours: z.number().nonnegative().nullable().optional(),
  isMilestone: z.boolean().optional().default(false),
  progressPct: z.number().int().min(0).max(100).optional().default(0),
  progressMode: WorkItemProgressModeSchema.optional().default("manual"),
  dependsOnItemIds: z.array(z.string().trim().min(1)).max(30).optional().default([]),
  taskArchetype: TaskArchetypeSchema.nullable().optional(),
});
export type CreateWorkItemInput = z.infer<typeof CreateWorkItemInputSchema>;

export const UpdateWorkItemInputSchema = z.object({
  expectedVersion: z.number().int().positive(),
  title: z.string().trim().min(1).max(200).optional(),
  descriptionMd: z.string().max(16_000).optional(),
  doneMeans: z.string().trim().max(1000).optional(),
  itemType: WorkItemTypeSchema.optional(),
  priority: NormalizedWorkItemPriorityInputSchema.optional(),
  labels: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  phaseName: z.string().trim().max(80).optional(),
  parentItemId: z.string().trim().min(1).nullable().optional(),
  missionId: z.string().trim().min(1).nullable().optional(),
  milestoneId: z.string().trim().min(1).nullable().optional(),
  ownerMemberId: z.string().trim().min(1).optional(),
  assigneeMemberId: z.string().trim().min(1).nullable().optional(),
  reviewerMemberId: z.string().trim().min(1).nullable().optional(),
  startAt: z.number().int().nullable().optional(),
  dueAt: z.number().int().nullable().optional(),
  estimateHours: z.number().nonnegative().nullable().optional(),
  actualHours: z.number().nonnegative().nullable().optional(),
  isMilestone: z.boolean().optional(),
  progressPct: z.number().int().min(0).max(100).optional(),
  progressMode: WorkItemProgressModeSchema.optional(),
  reviewPolicy: WorkItemReviewPolicySchema.optional(),
  taskArchetype: TaskArchetypeSchema.nullable().optional(),
});
export type UpdateWorkItemInput = z.infer<typeof UpdateWorkItemInputSchema>;

export const ClaimWorkItemInputSchema = z.object({
  expectedVersion: z.number().int().positive(),
  memberId: z.string().trim().min(1).optional(),
});
export type ClaimWorkItemInput = z.infer<typeof ClaimWorkItemInputSchema>;

export const WorkItemTransitionTargetSchema = z.union([
  WorkItemStatusSchema,
  z.literal("in_review"),
]);
export type WorkItemTransitionTarget = z.infer<
  typeof WorkItemTransitionTargetSchema
>;

export const TransitionWorkItemInputSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    toStatus: WorkItemTransitionTargetSchema,
    lifecycleStage: TaskLifecycleStageSchema.nullable().optional(),
    waitingNote: z.string().trim().max(500).optional(),
    waitingWakeRef: z.string().trim().max(200).optional(),
    blockedReason: z.string().trim().max(500).optional(),
    reason: z.string().trim().max(500).optional(),
    force: z.boolean().optional(),
    unclaim: z.boolean().optional(),
  })
  .transform((data) => {
    if (data.toStatus === "in_review") {
      return {
        ...data,
        toStatus: "in_progress" as WorkItemStatus,
        lifecycleStage: "reviewing" as TaskLifecycleStage,
      };
    }
    return {
      ...data,
      toStatus: data.toStatus as WorkItemStatus,
    };
  });
export type TransitionWorkItemInput = z.input<typeof TransitionWorkItemInputSchema>;
export type NormalizedTransitionWorkItemInput = z.output<
  typeof TransitionWorkItemInputSchema
>;

export const AskHumanWorkItemInputSchema = z.object({
  expectedVersion: z.number().int().positive(),
  needsYouMemberId: z.string().trim().min(1).optional(),
  question: z.string().trim().min(1).max(400),
  comment: z.string().trim().max(2000).optional(),
  options: z.array(WorkItemNeedsYouOptionSchema).max(6).default([]),
  multiSelect: z.boolean().optional(),
  dispatchMessageId: z.string().trim().min(1).nullable().optional(),
});
export type AskHumanWorkItemInput = z.infer<typeof AskHumanWorkItemInputSchema>;

export const AnswerWorkItemInputSchema = z.object({
  choice: z.string().trim().max(400).optional(),
  freeText: z.string().trim().max(2000).optional(),
});
export type AnswerWorkItemInput = z.infer<typeof AnswerWorkItemInputSchema>;

export const AddWorkItemDependencyInputSchema = z.object({
  dependsOnItemId: z.string().trim().min(1),
  depType: WorkItemDepTypeSchema.optional().default("finish_to_start"),
  lagHours: z.number().min(-720).max(7200).optional().default(0),
});
export type AddWorkItemDependencyInput = z.infer<typeof AddWorkItemDependencyInputSchema>;

export const CreateWorkItemChecklistInputSchema = z.object({
  title: z.string().trim().min(1).max(300),
  assigneeMemberId: z.string().trim().min(1).nullable().optional(),
  sortOrder: z.number().int().optional(),
});

export const UpdateWorkItemChecklistInputSchema = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  isDone: z.boolean().optional(),
  assigneeMemberId: z.string().trim().min(1).nullable().optional(),
  sortOrder: z.number().int().optional(),
});

/** Board unified entry union: zero duplicate cards (OD-3). */
export type BoardWorkEntry<TJob = WorkItemLinkedTicketSummary, TTask = Task> =
  | {
      kind: "work_item";
      id: string;
      item: WorkItem;
      linkedTickets: TJob[];
      linkedDagTasks: TTask[];
    }
  | {
      kind: "standalone_ticket";
      id: string;
      job: TJob;
    }
  | {
      kind: "legacy_dag_task";
      id: string;
      task: TTask;
    };

export type KanbanLaneKey = "queued" | "running" | "attention" | "done";

const ACTIVE_TICKET_STATUS_SET = new Set([
  "waiting_deps",
  "queued",
  "starting",
  "running",
  "waiting_human",
  "ready_to_merge",
  "merging",
]);

export function isActiveLinkedTicketStatus(status: string | null | undefined): boolean {
  if (!status) return false;
  return ACTIVE_TICKET_STATUS_SET.has(status);
}

/** Deterministic server-enforced Work Item state transition validator. */
export function validateWorkItemTransition(input: {
  from: WorkItemStatus;
  to: WorkItemStatus;
  hasActiveTickets?: boolean;
  waitingNote?: string | null;
  blockedReason?: string | null;
  reason?: string | null;
  force?: boolean;
}): { allowed: boolean; code?: string; error?: string } {
  const { from, to } = input;
  if (from === to) {
    return { allowed: true };
  }

  const allowedMatrix: Readonly<Record<WorkItemStatus, ReadonlyArray<WorkItemStatus>>> = {
    planned: ["in_progress", "blocked", "needs_you", "done", "canceled"],
    in_progress: ["planned", "waiting", "blocked", "needs_you", "done", "canceled"],
    waiting: ["planned", "in_progress", "blocked", "needs_you", "done", "canceled"],
    needs_you: ["in_progress", "waiting", "blocked", "planned", "canceled"],
    blocked: ["planned", "in_progress", "waiting", "needs_you", "canceled"],
    done: ["in_progress", "planned"],
    canceled: ["planned", "in_progress"],
  };

  if (!allowedMatrix[from].includes(to)) {
    return {
      allowed: false,
      code: "ITEM_INVALID_TRANSITION",
      error: `不支持从「${from}」直接切换为「${to}」`,
    };
  }

  if (to === "waiting") {
    if (input.hasActiveTickets) {
      return {
        allowed: false,
        code: "ITEM_ACTIVE_TICKETS_BLOCK_WAITING",
        error: "有关联 CLI 工单仍在执行中，不能标记为「等待外部」",
      };
    }
    if (!input.waitingNote?.trim()) {
      return {
        allowed: false,
        code: "ITEM_WAITING_REQUIRES_NOTE",
        error: "切换到「等待外部」时必须填写 waitingNote 说明等待对象",
      };
    }
  }

  if (to === "blocked" && !input.blockedReason?.trim() && !input.reason?.trim()) {
    return {
      allowed: false,
      code: "ITEM_BLOCKED_REQUIRES_REASON",
      error: "切换到「受阻」时必须填写阻塞原因",
    };
  }

  if (to === "done" && input.hasActiveTickets) {
    if (!input.force || !input.reason?.trim()) {
      return {
        allowed: false,
        code: "ITEM_ACTIVE_TICKETS_BLOCK_CLOSE",
        error: "仍有活跃 CLI 工单未完成；请等待工单结束，或强制完成并填写理由",
      };
    }
  }

  if (to === "canceled" && !input.reason?.trim()) {
    return {
      allowed: false,
      code: "ITEM_CANCEL_REQUIRES_REASON",
      error: "取消任务必须填写原因",
    };
  }

  return { allowed: true };
}

/** DFS cycle detection when adding edge itemId -> dependsOnItemId. */
export function detectWorkItemDependencyCycle(
  existingEdges: ReadonlyArray<{ itemId: string; dependsOnItemId: string }>,
  itemId: string,
  dependsOnItemId: string,
): boolean {
  if (itemId === dependsOnItemId) {
    return true;
  }
  const adj = new Map<string, string[]>();
  for (const edge of existingEdges) {
    const list = adj.get(edge.itemId) ?? [];
    list.push(edge.dependsOnItemId);
    adj.set(edge.itemId, list);
  }
  const visited = new Set<string>();
  const stack = [dependsOnItemId];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur === itemId) {
      return true;
    }
    if (visited.has(cur)) {
      continue;
    }
    visited.add(cur);
    for (const next of adj.get(cur) ?? []) {
      stack.push(next);
    }
  }
  return false;
}

function ticketProgressPercent(status: string): number {
  switch (status) {
    case "done":
    case "merged":
      return 100;
    case "ready_to_merge":
    case "merging":
      return 85;
    case "running":
    case "starting":
      return 50;
    case "waiting_human":
    case "needs_input":
      return 60;
    default:
      return 0;
  }
}

export function rollupWorkItemProgress(input: {
  status: WorkItemStatus;
  progressMode: WorkItemProgressMode;
  progressPct: number;
  lifecycleStage?: TaskLifecycleStage | null;
  checklists?: ReadonlyArray<{ isDone: boolean }>;
  linkedTickets?: ReadonlyArray<{ status: string }>;
}): number {
  if (input.status === "done") return 100;
  if (input.progressMode === "manual") {
    return Math.max(0, Math.min(100, Math.round(input.progressPct)));
  }
  if (input.progressMode === "auto_subtasks") {
    const list = input.checklists ?? [];
    if (list.length === 0) return Math.max(0, Math.min(100, Math.round(input.progressPct)));
    const done = list.filter((c) => c.isDone).length;
    return Math.round((done / list.length) * 100);
  }
  const tickets = input.linkedTickets ?? [];
  if (tickets.length === 0) return input.status === "in_progress" ? 10 : 0;
  const allMergedOrDone = tickets.every(
    (t) => t.status === "done" || t.status === "merged",
  );
  if (allMergedOrDone && input.lifecycleStage === "reviewing") {
    return 95;
  }
  const total = tickets.reduce((acc, t) => acc + ticketProgressPercent(t.status), 0);
  const maxPct = input.lifecycleStage === "reviewing" ? 95 : 90;
  return Math.min(maxPct, Math.round(total / tickets.length));
}

export function evaluateWorkItemHealth(
  item: Pick<WorkItem, "status" | "dueAt" | "startAt" | "progressPct" | "isMilestone">,
  nowMs = Date.now(),
  upstreamStatuses: ReadonlyArray<WorkItemStatus> = [],
): WorkItemHealthFlag[] {
  const flags: WorkItemHealthFlag[] = [];
  if (item.status === "done" || item.status === "canceled") {
    return flags;
  }
  if (item.status === "needs_you") flags.push("needs_you");
  if (item.status === "waiting") flags.push("waiting");
  if (item.status === "blocked") flags.push("blocked");

  if (!item.dueAt && !item.startAt) {
    flags.push("unscheduled");
  } else if (item.dueAt && nowMs > item.dueAt) {
    flags.push("overdue");
  } else if (item.dueAt) {
    const msLeft = item.dueAt - nowMs;
    if (msLeft <= 24 * 3600 * 1000 && item.progressPct < 70 && !item.isMilestone) {
      flags.push("at_risk");
    }
  }

  if (
    upstreamStatuses.some((s) => s === "blocked" || s === "canceled") &&
    !flags.includes("at_risk")
  ) {
    flags.push("at_risk");
  }
  return flags;
}

export function mapWorkItemToKanbanColumn(item: Pick<WorkItem, "status">): KanbanLaneKey {
  switch (item.status) {
    case "planned":
      return "queued";
    case "in_progress":
      return "running";
    case "needs_you":
    case "waiting":
    case "blocked":
      return "attention";
    case "done":
    case "canceled":
      return "done";
  }
}

export interface ProjectBoardWorkEntriesInput<
  TJob extends { id: string; itemId?: string | null },
  TTask extends { id: string },
> {
  workItems: readonly WorkItem[];
  jobs: readonly TJob[];
  dagTasks: readonly TTask[];
  linkedTicketIdsByItemId?: ReadonlyMap<string, readonly string[]>;
  expandLinkedTickets?: boolean;
}

/**
 * Projects Work Items, Worker Jobs, and legacy DAG tasks into mutually exclusive BoardWorkEntry cards.
 * By default (OD-3), any job linked to a Work Item via `job.itemId` or `work_item_links` is embedded
 * inside that Work Item's card and NEVER rendered as a duplicate standalone card.
 */
export function projectBoardWorkEntries<
  TJob extends { id: string; itemId?: string | null },
  TTask extends { id: string },
>(input: ProjectBoardWorkEntriesInput<TJob, TTask>): BoardWorkEntry<TJob, TTask>[] {
  const { workItems, jobs, dagTasks, expandLinkedTickets = false } = input;
  const itemIds = new Set(workItems.map((w) => w.id));
  const jobById = new Map(jobs.map((j) => [j.id, j]));
  const claimedJobIds = new Set<string>();
  const linkedJobsByItem = new Map<string, TJob[]>();

  const attachJobToItem = (itemId: string, job: TJob) => {
    if (!itemIds.has(itemId)) return;
    const list = linkedJobsByItem.get(itemId) ?? [];
    if (!list.some((existing) => existing.id === job.id)) {
      list.push(job);
      linkedJobsByItem.set(itemId, list);
    }
    claimedJobIds.add(job.id);
  };

  for (const job of jobs) {
    if (job.itemId && itemIds.has(job.itemId)) {
      attachJobToItem(job.itemId, job);
    }
  }
  if (input.linkedTicketIdsByItemId) {
    for (const [itemId, ticketIds] of input.linkedTicketIdsByItemId.entries()) {
      for (const tid of ticketIds) {
        const job = jobById.get(tid);
        if (job) {
          attachJobToItem(itemId, job);
        }
      }
    }
  }

  const convertedDagIds = new Set(
    workItems.map((w) => w.legacyTaskId).filter((id): id is string => Boolean(id)),
  );
  const dagById = new Map(dagTasks.map((t) => [t.id, t]));

  const entries: BoardWorkEntry<TJob, TTask>[] = [];

  for (const item of workItems) {
    const linkedDag =
      item.legacyTaskId && dagById.has(item.legacyTaskId)
        ? [dagById.get(item.legacyTaskId)!]
        : [];
    entries.push({
      kind: "work_item",
      id: item.id,
      item,
      linkedTickets: linkedJobsByItem.get(item.id) ?? [],
      linkedDagTasks: linkedDag,
    });
  }

  for (const job of jobs) {
    if (!claimedJobIds.has(job.id) || expandLinkedTickets) {
      entries.push({
        kind: "standalone_ticket",
        id: job.id,
        job,
      });
    }
  }

  for (const task of dagTasks) {
    if (!convertedDagIds.has(task.id)) {
      entries.push({
        kind: "legacy_dag_task",
        id: task.id,
        task,
      });
    }
  }

  return entries;
}

export function extractLegacyTaskStatusLabel(status: TaskStatus): string {
  return status;
}
