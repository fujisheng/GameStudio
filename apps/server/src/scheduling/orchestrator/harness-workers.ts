import {
  SchedulingTaskTypeSchema,
  inferSessionPurposeFromDispatch,
  mapLegacyWorkspaceMode,
  redactSensitiveText,
  type ExecutionTelemetry,
  type SchedulingErrorCategory,
  type SessionPurpose,
  type TicketDependencyProgress,
  type TicketDependencySpec,
  type WorkerSendMode,
  type WorkspaceModeV2,
} from "@gamestudio/protocol";
import { ServiceError } from "../../services/json-helpers.js";
import type { SchedulingOrchestrator } from "../scheduling-orchestrator.js";
import type {
  CreateBatchTicketsForMemberResult,
  MemberBatchTicketItemInput,
} from "../scheduling-engine.js";
import type {
  SchedulingTicket,
  TicketRecoveryInfo,
  TicketStatus,
  WorkerLiveActivity,
} from "../types.js";

/**
 * Orchestrator-side member-level multi-agent helpers shared by GsorgToolExecutor
 * and HTTP member-agents routes. Distinct from `services/dispatcher/harness-workers.ts`.
 */

function assertValidMissionForProject(
  orchestrator: SchedulingOrchestrator,
  projectId: string,
  missionId?: string | null,
): void {
  if (!missionId?.trim()) return;
  const row = orchestrator.deps.db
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

function assertTicketInProject(
  orchestrator: SchedulingOrchestrator,
  projectId: string,
  ticketId: string,
): SchedulingTicket {
  const ticket = orchestrator.engine.getTicket(ticketId);
  if (!ticket || ticket.projectId !== projectId) {
    throw new ServiceError(
      `Ticket '${ticketId}' not found in project '${projectId}'`,
      404,
      "TICKET_NOT_FOUND",
    );
  }
  return ticket;
}

function truncateText(raw: string, maxChars: number): string {
  const clean = raw.trim();
  return clean.length > maxChars ? `${clean.slice(0, Math.max(0, maxChars - 1))}…` : clean;
}

export interface CreateDirectTicketForMemberInput {
  projectId: string;
  ownerMemberId: string;
  initiatorMemberId?: string | null;
  sessionPurpose?: SessionPurpose;
  itemId?: string | null;
  title: string;
  mandate: string;
  roleLabel?: string;
  taskType?: string;
  providerId?: string;
  modelId?: string | null;
  modelEffort?: string | null;
  dependsOnTicketIds?: string[];
  missionId?: string | null;
  batchId?: string | null;
  worktreeGcAfter?: number | null;
  botTurnId?: string | null;
  triggerMessageId?: string | null;
}

export interface CreateDirectTicketForMemberResult {
  ticketId: string;
  title: string;
  status: TicketStatus;
  batchId: string | null;
  missionId: string | null;
  dependsOnTicketIds: string[];
}

export function createDirectTicketForMember(
  orchestrator: SchedulingOrchestrator,
  input: CreateDirectTicketForMemberInput,
): CreateDirectTicketForMemberResult {
  orchestrator.deps.projectService.requireProjectById(input.projectId);
  assertValidMissionForProject(orchestrator, input.projectId, input.missionId);
  if (input.providerId?.trim() || input.modelId?.trim()) {
    orchestrator.assertSelectedModelOrThrow(input.providerId, input.modelId);
  }
  const validTaskType = SchedulingTaskTypeSchema.safeParse(input.taskType);
  const created = orchestrator.engine.createDirectTicketForItem({
    projectId: input.projectId,
    itemId: input.itemId ?? null,
    title: input.title,
    mandate: input.mandate,
    roleLabel: input.roleLabel,
    taskType: validTaskType.success ? validTaskType.data : undefined,
    providerId: input.providerId,
    modelId: input.modelId,
    modelEffort: input.modelEffort ?? null,
    dependsOnTicketIds: input.dependsOnTicketIds,
    missionId: input.missionId ?? null,
    batchId: input.batchId ?? null,
    worktreeGcAfter: input.worktreeGcAfter ?? null,
    ownerMemberId: input.ownerMemberId,
    initiatorMemberId: input.initiatorMemberId ?? input.ownerMemberId,
    sessionPurpose: input.sessionPurpose,
  });
  orchestrator.syncTicketProjection(created.ticketId, {
    botTurnId: input.botTurnId ?? null,
    triggerMessageId: input.triggerMessageId ?? null,
  });
  orchestrator.syncProjectThreadState(input.projectId);
  orchestrator.deps.onBroadcastDispatchUpdated?.(input.projectId);
  orchestrator.effects.kick();
  const ticket = orchestrator.engine.getTicket(created.ticketId);
  return {
    ticketId: created.ticketId,
    title: truncateText(ticket?.title ?? input.title, 120),
    status: ticket?.status ?? "queued",
    batchId: ticket?.batchId ?? input.batchId ?? null,
    missionId: ticket?.missionId ?? input.missionId ?? null,
    dependsOnTicketIds: ticket?.dependsOn ?? [],
  };
}

export interface BatchTicketsForMemberRequestItem {
  itemId?: string | null;
  title: string;
  mandate: string;
  roleLabel?: string;
  taskType?: string;
  sessionPurpose?: SessionPurpose;
  providerId?: string;
  modelId?: string | null;
  modelEffort?: string | null;
  dependsOnTicketIds?: string[];
  localKey?: string;
  dependsOnKeys?: string[];
  dependencySpec?: Partial<TicketDependencySpec>;
  summaryRef?: string;
  artifactIds?: string[];
  worktreeGcAfter?: number | null;
}

export interface CreateBatchTicketsForMemberRequest {
  projectId: string;
  ownerMemberId: string;
  initiatorMemberId?: string | null;
  missionId?: string | null;
  batchId?: string | null;
  botTurnId?: string | null;
  triggerMessageId?: string | null;
  items: BatchTicketsForMemberRequestItem[];
  isHumanActor?: boolean;
}

export function createBatchTicketsForMember(
  orchestrator: SchedulingOrchestrator,
  input: CreateBatchTicketsForMemberRequest,
): CreateBatchTicketsForMemberResult {
  orchestrator.deps.projectService.requireProjectById(input.projectId);
  assertValidMissionForProject(orchestrator, input.projectId, input.missionId);
  for (const item of input.items) {
    if (item.providerId?.trim() || item.modelId?.trim()) {
      orchestrator.assertSelectedModelOrThrow(item.providerId, item.modelId);
    }
  }
  const normalizedItems: MemberBatchTicketItemInput[] = input.items.map((item) => {
    const parsedTaskType = item.taskType
      ? SchedulingTaskTypeSchema.safeParse(item.taskType)
      : null;
    return {
      itemId: item.itemId ?? null,
      title: item.title,
      mandate: item.mandate,
      roleLabel: item.roleLabel,
      taskType: parsedTaskType?.success ? parsedTaskType.data : undefined,
      sessionPurpose: item.sessionPurpose,
      providerId: item.providerId,
      modelId: item.modelId,
      modelEffort: item.modelEffort,
      dependsOnTicketIds: item.dependsOnTicketIds,
      localKey: item.localKey,
      dependsOnKeys: item.dependsOnKeys,
      dependencySpec: item.dependencySpec,
      summaryRef: item.summaryRef,
      artifactIds: item.artifactIds,
      worktreeGcAfter: item.worktreeGcAfter ?? null,
    };
  });
  const created = orchestrator.engine.createBatchTicketsForMember({
    projectId: input.projectId,
    ownerMemberId: input.ownerMemberId,
    initiatorMemberId: input.initiatorMemberId ?? input.ownerMemberId,
    missionId: input.missionId ?? null,
    batchId: input.batchId ?? null,
    items: normalizedItems,
    isHumanActor: input.isHumanActor,
  });
  for (const t of created.tickets) {
    orchestrator.syncTicketProjection(t.ticketId, {
      botTurnId: input.botTurnId ?? null,
      triggerMessageId: input.triggerMessageId ?? null,
    });
  }
  orchestrator.syncProjectThreadState(input.projectId);
  orchestrator.deps.onBroadcastDispatchUpdated?.(input.projectId);
  orchestrator.effects.kick();
  return {
    batchId: created.batchId,
    missionId: created.missionId,
    tickets: created.tickets.map((t) => ({
      ...t,
      title: truncateText(t.title, 120),
    })),
  };
}

export function createExplorePlanForMember(
  orchestrator: SchedulingOrchestrator,
  input: {
    projectId: string;
    goal: string;
    ownerMemberId: string;
    itemId?: string | null;
    missionId?: string | null;
  },
): { planId: string; status: string; summary: string } {
  orchestrator.deps.projectService.requireProjectById(input.projectId);
  assertValidMissionForProject(orchestrator, input.projectId, input.missionId);
  const cleanGoal = input.goal.trim();
  if (!cleanGoal) {
    throw new ServiceError("Exploration goal cannot be empty", 400, "INVALID_EXPLORE_GOAL");
  }
  const plan = orchestrator.harness.createOrUpdatePlan({
    projectId: input.projectId,
    lane: "L3_tech_explore",
    status: "exploring",
    title: cleanGoal.slice(0, 60) || "方案探索",
    summary: truncateText(cleanGoal, 300),
    proposalMd: "",
    revising: true,
  });
  orchestrator.state.activeExplorePlanIdsByProject.set(input.projectId, plan.id);
  orchestrator.effects.enqueue("explore_turn", `${input.projectId}:explore:member:${plan.id}`, {
    projectId: input.projectId,
    triggerId: `exp-${plan.id}`,
    text: cleanGoal,
    lane: plan.lane,
    planId: plan.id,
  });
  orchestrator.syncProjectThreadState(input.projectId);
  orchestrator.deps.onBroadcastDispatchUpdated?.(input.projectId);
  orchestrator.effects.kick();
  return {
    planId: plan.id,
    status: plan.status,
    summary: truncateText(plan.summary || cleanGoal, 300),
  };
}

const DETERMINISTIC_CONFIG_FAILURE_CATEGORIES = new Set([
  "model_capability_mismatch",
  "cli_not_installed",
  "auth_failed",
]);

export async function retryTicketForMember(
  orchestrator: SchedulingOrchestrator,
  input: { projectId: string; ticketId: string; reason?: string },
): Promise<{ ticketId: string; status: TicketStatus; title: string }> {
  const ticket = assertTicketInProject(orchestrator, input.projectId, input.ticketId);
  if (
    ticket.errorCategory &&
    DETERMINISTIC_CONFIG_FAILURE_CATEGORIES.has(ticket.errorCategory)
  ) {
    const settingsRow = orchestrator.deps.db
      .prepare("SELECT updated_at FROM studio_settings WHERE id = 'default' LIMIT 1")
      .get() as { updated_at?: number | null } | undefined;
    const settingsUpdatedAt = Number(settingsRow?.updated_at ?? 0);
    const ticketUpdatedAt = Number(ticket.updatedAt ?? 0);
    if (!settingsUpdatedAt || settingsUpdatedAt <= ticketUpdatedAt) {
      throw new ServiceError(
        `确定性配置失败（${ticket.errorCategory}）且模型/配置未变更，禁止原地盲目重试；请先调用 org_model_pool 检查可用模型或通过手动切换模型修复。`,
        409,
        "DETERMINISTIC_FAILURE_RETRY_BLOCKED",
      );
    }
  }
  const updated = await orchestrator.retryTicket(input.projectId, input.ticketId);
  return {
    ticketId: updated.id,
    status: updated.status,
    title: truncateText(updated.title, 120),
  };
}

export async function stopTicketForMember(
  orchestrator: SchedulingOrchestrator,
  input: { projectId: string; ticketId: string; reason?: string },
): Promise<{ ticketId: string; status: TicketStatus; title: string }> {
  assertTicketInProject(orchestrator, input.projectId, input.ticketId);
  const updated = await orchestrator.stopTicket(input.projectId, input.ticketId);
  return {
    ticketId: updated.id,
    status: updated.status,
    title: truncateText(updated.title, 120),
  };
}

export async function messageTicketForMember(
  orchestrator: SchedulingOrchestrator,
  input: {
    projectId: string;
    ticketId: string;
    message: string;
    interrupt?: boolean;
    artifactIds?: string[];
  },
): Promise<{
  ticketId: string;
  status: TicketStatus;
  entryId: string;
  deliveryStatus: string;
  sendMode: WorkerSendMode;
}> {
  assertTicketInProject(orchestrator, input.projectId, input.ticketId);
  const sent = await orchestrator.sendWorkerDirectMessage(
    input.projectId,
    input.ticketId,
    input.message,
    Boolean(input.interrupt),
    [],
    input.artifactIds ?? [],
  );
  const sendCap = orchestrator.getWorkerSendCapability(sent.ticket);
  return {
    ticketId: sent.ticket.id,
    status: sent.ticket.status,
    entryId: sent.entry.id,
    deliveryStatus: sent.entry.deliveryStatus ?? "queued",
    sendMode: sendCap.sendMode,
  };
}

export interface MemberAgentRecord {
  ticketId: string;
  title: string;
  status: TicketStatus;
  roleLabel: string;
  taskType: string | null;
  providerId: string;
  modelId: string | null;
  modelEffort: string | null;
  ownerMemberId: string | null;
  initiatorMemberId?: string | null;
  sessionPurpose?: SessionPurpose;
  itemId: string | null;
  missionId: string | null;
  batchId: string | null;
  dependsOnTicketIds: string[];
  dependencyProgress: TicketDependencyProgress | null;
  liveActivity: WorkerLiveActivity | null;
  recovery?: TicketRecoveryInfo | null;
  telemetry?: ExecutionTelemetry | null;
  errorCategory?: SchedulingErrorCategory | null;
  errorSummary?: string | null;
  workspaceMode?: WorkspaceModeV2 | null;
  reportSummary: {
    reportType: string | null;
    executiveSummary: string;
    updatedAt: number;
  } | null;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
  endedAt: number | null;
}

export function listMemberAgents(
  orchestrator: SchedulingOrchestrator,
  input: {
    projectId: string;
    memberId: string;
    status?: string;
    missionId?: string;
    includeArchived?: boolean;
  },
): { projectId: string; memberId: string; agents: MemberAgentRecord[] } {
  orchestrator.deps.projectService.requireProjectById(input.projectId);
  const clauses = ["project_id = ?", "owner_member_id = ?"];
  const params: unknown[] = [input.projectId, input.memberId];
  if (!input.includeArchived) {
    clauses.push("archived_at IS NULL");
  }
  if (input.status?.trim()) {
    clauses.push("status = ?");
    params.push(input.status.trim());
  }
  if (input.missionId?.trim()) {
    clauses.push("mission_id = ?");
    params.push(input.missionId.trim());
  }

  const rows = orchestrator.deps.db
    .prepare(
      `SELECT id FROM scheduling_tickets
       WHERE ${clauses.join(" AND ")}
       ORDER BY updated_at DESC, created_at DESC`,
    )
    .all(...params) as Array<{ id: string }>;

  const ticketIds = rows.map((r) => r.id);
  const reportByTicketId = new Map<
    string,
    { reportType: string | null; executiveSummary: string; updatedAt: number }
  >();
  if (ticketIds.length > 0) {
    try {
      const ph = ticketIds.map(() => "?").join(", ");
      const repRows = orchestrator.deps.db
        .prepare(
          `SELECT task_id, report_type, executive_summary, updated_at
           FROM task_reports
           WHERE project_id = ? AND task_id IN (${ph})
           ORDER BY updated_at DESC`,
        )
        .all(input.projectId, ...ticketIds) as Array<{
        task_id: string;
        report_type: string | null;
        executive_summary: string | null;
        updated_at: number;
      }>;
      for (const rr of repRows) {
        if (!reportByTicketId.has(rr.task_id)) {
          reportByTicketId.set(rr.task_id, {
            reportType: rr.report_type ?? null,
            executiveSummary: truncateText(rr.executive_summary ?? "", 300),
            updatedAt: rr.updated_at,
          });
        }
      }
    } catch {
      // ignore stripped schemas missing task_reports
    }
  }

  const agents: MemberAgentRecord[] = [];
  for (const id of ticketIds) {
    const t = orchestrator.engine.getTicket(id);
    if (!t) continue;
    agents.push({
      ticketId: t.id,
      title: t.title,
      status: t.status,
      roleLabel: t.roleLabel,
      taskType: t.taskType ?? null,
      providerId: t.providerId,
      modelId: t.modelId,
      modelEffort: t.modelEffort ?? null,
      ownerMemberId: t.ownerMemberId ?? null,
      initiatorMemberId: t.initiatorMemberId ?? t.ownerMemberId ?? null,
      sessionPurpose: t.sessionPurpose ?? "implement",
      itemId: t.itemId ?? null,
      missionId: t.missionId ?? null,
      batchId: t.batchId ?? null,
      dependsOnTicketIds: t.dependsOn,
      dependencyProgress: orchestrator.engine.getTicketDependencyProgress(t.id),
      liveActivity: orchestrator.getWorkerLiveActivity(t.id),
      recovery: orchestrator.state.recoveryTracker.get(t.id),
      telemetry: orchestrator.telemetryTracker.getTelemetry(t.id) ?? t.telemetry ?? null,
      errorCategory: t.errorCategory ?? null,
      errorSummary: t.errorSummary
        ? redactSensitiveText(t.errorSummary).slice(0, 500)
        : t.retainedReason
          ? redactSensitiveText(t.retainedReason).slice(0, 500)
          : null,
      workspaceMode: mapLegacyWorkspaceMode(t.requestedWorkspaceMode ?? t.workspaceMode),
      reportSummary: reportByTicketId.get(t.id) ?? null,
      archivedAt: t.archivedAt ?? null,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
      endedAt: t.endedAt,
    });
  }

  return {
    projectId: input.projectId,
    memberId: input.memberId,
    agents,
  };
}

export function spawnMemberAgents(
  orchestrator: SchedulingOrchestrator,
  input: {
    projectId: string;
    memberId: string;
    initiatorMemberId?: string | null;
    missionId?: string | null;
    batchId?: string | null;
    items: BatchTicketsForMemberRequestItem[];
    isHumanActor?: boolean;
  },
): CreateBatchTicketsForMemberResult {
  const normalizedItems = input.items.map((item) => {
    const hasItemId = Boolean(item.itemId?.trim());
    if (input.isHumanActor === true && !hasItemId) {
      return {
        ...item,
        itemId: null,
        sessionPurpose: "ad_hoc" as SessionPurpose,
      };
    }
    return {
      ...item,
      sessionPurpose:
        item.sessionPurpose ??
        inferSessionPurposeFromDispatch({
          isHumanInitiator: input.isHumanActor === true,
          hasItemId,
          taskType: item.taskType,
          roleLabel: item.roleLabel,
        }),
    };
  });
  return createBatchTicketsForMember(orchestrator, {
    projectId: input.projectId,
    ownerMemberId: input.memberId,
    initiatorMemberId: input.initiatorMemberId ?? input.memberId,
    missionId: input.missionId ?? null,
    batchId: input.batchId ?? null,
    items: normalizedItems,
    isHumanActor: input.isHumanActor,
  });
}
