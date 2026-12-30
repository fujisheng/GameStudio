import fs from "node:fs";
import type {
  ChatQuote,
  ExploreOpenQuestion,
  ExplorePlan,
  ExplorePlanStatus,
  ExploreTodoTask,
  ProjectHookRule,
  ProjectHooksConfig,
  TasteProfile,
  TasteProfileCategory,
  TasteProfileScope,
  WorkerLiveActivityProtocol,
  WorkerSendMode,
  WorkerSessionSummary,
  WorkerStreamEntry,
} from "@gamestudio/protocol";
import { ServiceError } from "../json-helpers.js";
import { resolveProjectWorkspaceRoot } from "../project-knowledge-service.js";
import { reconcileStaleDecisionCards } from "../../scheduling/decision-card-lifecycle.js";
import {
  deriveLogicalJobMetrics,
  resolveLogicalSessionAssignmentIds,
} from "../../scheduling/worker-session-consolidation.js";
import { enrichJobWithTicketFidelity, mapJobRow } from "./mappers.js";
import { ensureThread } from "./project-workspace.js";
import type {
  DispatcherContext,
  OrcaWorkerJob,
  ProjectDispatchThread,
  WorkerJobRow,
  WorkerLogMessage,
} from "./types.js";

export function getProjectHarnessState(ctx: DispatcherContext, projectId: string) {
  return ctx.schedulingOrchestrator.getHarnessState(projectId);
}

export function getExplorePlanDetail(
  ctx: DispatcherContext,
  projectId: string,
  planId: string,
) {
  return ctx.schedulingOrchestrator.getExplorePlanDetail(projectId, planId);
}

export function reviseExplorePlan(
  ctx: DispatcherContext,
  projectId: string,
  planId: string,
  input: {
    annotationIds?: string[];
    questionAnswers?: Array<{ questionId: string; answer: string }>;
    producerNote?: string;
  },
) {
  return ctx.schedulingOrchestrator.reviseExplorePlan(projectId, planId, input);
}

export function updateExplorePlan(
  ctx: DispatcherContext,
  projectId: string,
  planId: string,
  patch: {
    title?: string;
    summary?: string;
    proposalMd?: string;
    openQuestions?: ExploreOpenQuestion[];
    goals?: string[];
    nonGoals?: string[];
    lockedDecisions?: string[];
    defaultAssumptions?: string[];
    acceptanceCriteria?: string[];
    tasks?: ExploreTodoTask[];
    status?: ExplorePlanStatus;
  },
): ExplorePlan {
  ctx.projectService.requireProjectById(projectId);
  const existing = ctx.schedulingOrchestrator.harness.getPlan(planId);
  if (!existing || existing.projectId !== projectId) {
    throw new ServiceError(`Explore plan '${planId}' not found`, 404, "PLAN_NOT_FOUND");
  }
  const updated = ctx.schedulingOrchestrator.harness.updatePlanByUser(planId, patch);
  ctx.schedulingOrchestrator.syncCreativeReportAnchor(projectId, updated);
  ctx.broadcastUpdate(projectId);
  return updated;
}

export function saveExplorePlan(
  ctx: DispatcherContext,
  projectId: string,
  planId: string,
  options?: { promoteToWiki?: boolean },
): { plan: ExplorePlan; artifactPath: string | null } {
  return ctx.schedulingOrchestrator.saveExplorePlan(projectId, planId, options);
}

export function expandExplorePlan(
  ctx: DispatcherContext,
  projectId: string,
  planId: string,
  options?: { selectedTaskKeys?: string[] },
) {
  return ctx.schedulingOrchestrator.expandExplorePlan(projectId, planId, options);
}

export function skipExplorePlanToDispatch(
  ctx: DispatcherContext,
  projectId: string,
  planId: string,
) {
  return ctx.schedulingOrchestrator.skipExplorePlanToDispatch(projectId, planId);
}

export function getProjectHooks(
  ctx: DispatcherContext,
  projectId: string,
): ProjectHooksConfig {
  const project = ctx.projectService.requireProjectById(projectId);
  const thread = ensureThread(ctx, projectId);
  const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
  return ctx.schedulingOrchestrator.harness.readProjectHooks(workspaceRoot);
}

export function saveProjectHooks(
  ctx: DispatcherContext,
  projectId: string,
  config: ProjectHooksConfig,
): ProjectHooksConfig {
  const project = ctx.projectService.requireProjectById(projectId);
  const thread = ensureThread(ctx, projectId);
  const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
  if (!workspaceRoot) {
    throw new ServiceError("当前项目尚未绑定本地工作区目录", 400, "WORKSPACE_REQUIRED");
  }
  const saved = ctx.schedulingOrchestrator.harness.saveProjectHooks(workspaceRoot, config);
  ctx.broadcastUpdate(projectId);
  return saved;
}

export function upsertProjectHookRule(
  ctx: DispatcherContext,
  projectId: string,
  rule: ProjectHookRule,
): ProjectHooksConfig {
  const project = ctx.projectService.requireProjectById(projectId);
  const thread = ensureThread(ctx, projectId);
  const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
  if (!workspaceRoot) {
    throw new ServiceError("当前项目尚未绑定本地工作区目录", 400, "WORKSPACE_REQUIRED");
  }
  const saved = ctx.schedulingOrchestrator.harness.upsertProjectHookRule(workspaceRoot, rule);
  ctx.broadcastUpdate(projectId);
  return saved;
}

export function deleteProjectHookRule(
  ctx: DispatcherContext,
  projectId: string,
  ruleId: string,
): ProjectHooksConfig {
  const project = ctx.projectService.requireProjectById(projectId);
  const thread = ensureThread(ctx, projectId);
  const workspaceRoot = resolveProjectWorkspaceRoot(project, thread);
  if (!workspaceRoot) {
    throw new ServiceError("当前项目尚未绑定本地工作区目录", 400, "WORKSPACE_REQUIRED");
  }
  const saved = ctx.schedulingOrchestrator.harness.deleteProjectHookRule(workspaceRoot, ruleId);
  ctx.broadcastUpdate(projectId);
  return saved;
}

function resolveTasteWorkspaceRoot(
  ctx: DispatcherContext,
  scope: TasteProfileScope,
  projectId?: string,
): string | null {
  if (scope === "studio") return null;
  if (!projectId) {
    throw new ServiceError("缺少 projectId", 400, "VALIDATION_ERROR");
  }
  const project = ctx.projectService.requireProjectById(projectId);
  const thread = ensureThread(ctx, projectId);
  return resolveProjectWorkspaceRoot(project, thread);
}

export function getTasteProfile(
  ctx: DispatcherContext,
  scope: TasteProfileScope,
  projectId?: string,
): TasteProfile {
  const workspaceRoot = resolveTasteWorkspaceRoot(ctx, scope, projectId);
  return ctx.schedulingOrchestrator.harness.getTasteProfile(scope, workspaceRoot);
}

export function addTasteItem(
  ctx: DispatcherContext,
  scope: TasteProfileScope,
  projectId: string | undefined,
  input: {
    category?: TasteProfileCategory;
    rule: string;
    rationale?: string;
    sourceTicketId?: string;
  },
): TasteProfile {
  const workspaceRoot = resolveTasteWorkspaceRoot(ctx, scope, projectId);
  const next = ctx.schedulingOrchestrator.harness.addTasteItem(
    scope,
    workspaceRoot,
    input,
  );
  if (projectId) ctx.broadcastUpdate(projectId);
  return next;
}

export function updateTasteItem(
  ctx: DispatcherContext,
  scope: TasteProfileScope,
  projectId: string | undefined,
  itemId: string,
  patch: {
    category?: TasteProfileCategory;
    rule?: string;
    rationale?: string;
    enabled?: boolean;
  },
): TasteProfile {
  const workspaceRoot = resolveTasteWorkspaceRoot(ctx, scope, projectId);
  const next = ctx.schedulingOrchestrator.harness.updateTasteItem(
    scope,
    workspaceRoot,
    itemId,
    patch,
  );
  if (projectId) ctx.broadcastUpdate(projectId);
  return next;
}

export function deleteTasteItem(
  ctx: DispatcherContext,
  scope: TasteProfileScope,
  projectId: string | undefined,
  itemId: string,
): TasteProfile {
  const workspaceRoot = resolveTasteWorkspaceRoot(ctx, scope, projectId);
  const next = ctx.schedulingOrchestrator.harness.deleteTasteItem(
    scope,
    workspaceRoot,
    itemId,
  );
  if (projectId) ctx.broadcastUpdate(projectId);
  return next;
}

export async function recoverInterruptedThread(
  ctx: DispatcherContext,
  projectId: string,
): Promise<{
  recovered: boolean;
  thread: ProjectDispatchThread;
  skippedLiveTicketIds: string[];
  reconciledDecisionCards: number;
  externalMergedTicketIds: string[];
  cleanedExpiredWorktreeTicketIds: string[];
}> {
  const thread = ensureThread(ctx, projectId);
  const orch = ctx.schedulingOrchestrator;

  // Detect healthy in-memory live ACP sessions so manual recover never interrupts active workers.
  const liveTicketIds = new Set<string>();
  const serialLeaseHolder = orch.state.serialSharedLeases.get(projectId);
  for (const t of orch.engine.listTickets(projectId)) {
    if (t.archivedAt !== null || t.endedAt != null) continue;
    const asg = t.activeAssignmentId
      ? orch.engine.getAssignment(t.activeAssignmentId)
      : null;
    const hasLiveSession =
      orch.state.ticketActiveSessionId.has(t.id) ||
      orch.slots.has(t.id) ||
      serialLeaseHolder === t.id ||
      Boolean(asg?.driverSessionId && orch.state.activeSessionTokens.has(asg.driverSessionId));
    if (hasLiveSession) {
      liveTicketIds.add(t.id);
    }
  }

  const rec = orch.engine.reconcileInterrupted({
    projectId,
    excludeTicketIds: liveTicketIds,
  });

  // Reconcile stale pending decision cards before projectTicketState() sweeps them silently,
  // so recovered counts accurately reflect zombie cards superseded by this recovery pass.
  const reconciledDecisions = reconcileStaleDecisionCards(ctx.db, projectId);

  for (const tid of rec.reconciledMergedTicketIds) {
    const mergedTicket = orch.engine.getTicket(tid);
    if (mergedTicket) {
      orch.workerStreams.settleRunningToolCalls({
        projectId: mergedTicket.projectId,
        ticketId: tid,
        status: "completed",
      });
    }
    orch.projectTicketState(tid);
    if (mergedTicket) {
      orch.wakeDependentTickets(tid, mergedTicket.projectId);
    }
  }
  for (const tid of rec.reconciledTerminalTicketIds) {
    const terminalTicket = orch.engine.getTicket(tid);
    if (terminalTicket) {
      orch.workerStreams.settleRunningToolCalls({
        projectId: terminalTicket.projectId,
        ticketId: tid,
        status: terminalTicket.status === "merged" ? "completed" : "failed",
      });
    }
    orch.projectTicketState(tid);
    if (terminalTicket) {
      orch.engine.evaluateDependentsOfUpstream(tid, terminalTicket.projectId);
    }
  }
  for (const tid of rec.recoveredTicketIds) {
    orch.projectTicketState(tid);
  }
  if (rec.dependencyActions.length > 0) {
    orch.handleDependencyEvaluationActions(rec.dependencyActions);
  }

  const extraReconciledDecisions = reconcileStaleDecisionCards(ctx.db, projectId);
  const totalReconciledDecisionCards =
    reconciledDecisions.reconciledCount + extraReconciledDecisions.reconciledCount;
  const externalMergedTicketIds = await orch
    .reconcileProjectExternalMerges(projectId)
    .catch(() => [] as string[]);

  const cleanedExpiredWorktreeTicketIds: string[] = [];
  const projectRoot =
    orch.resolveProjectRoot(projectId) ??
    (() => {
      try {
        const project = ctx.projectService.requireProjectById(projectId);
        return resolveProjectWorkspaceRoot(project, thread);
      } catch {
        return null;
      }
    })();
  if (projectRoot && fs.existsSync(projectRoot)) {
    try {
      const gcRes = await orch.worktrees.reconcileExpiredFailedWorktrees({
        projectRoot,
        tickets: orch.engine.listTickets(projectId),
      });
      for (const tid of gcRes.removedTicketIds) {
        orch.engine.markWorktreeCleaned(tid);
        orch.projectTicketState(tid);
        cleanedExpiredWorktreeTicketIds.push(tid);
      }
    } catch {
      // Non-fatal expired worktree cleanup error during manual recovery
    }
  }

  orch.effects.kick();
  orch.syncProjectThreadState(projectId);
  ctx.broadcastUpdate(projectId);

  const recovered =
    rec.recoveredTickets > 0 ||
    rec.recoveredQueuedTickets > 0 ||
    rec.recoveredMergingTickets > 0 ||
    rec.recoveredWaitingHumanTickets > 0 ||
    rec.reconciledMergedTicketIds.length > 0 ||
    rec.reconciledTerminalTicketIds.length > 0 ||
    rec.dependencyActions.length > 0 ||
    reconciledDecisions.reconciledCount > 0 ||
    extraReconciledDecisions.reconciledCount > 0 ||
    externalMergedTicketIds.length > 0 ||
    cleanedExpiredWorktreeTicketIds.length > 0;

  return {
    recovered,
    thread: ensureThread(ctx, projectId),
    skippedLiveTicketIds: Array.from(liveTicketIds),
    reconciledDecisionCards: totalReconciledDecisionCards,
    externalMergedTicketIds,
    cleanedExpiredWorktreeTicketIds,
  };
}

export const recoverProjectDispatch = recoverInterruptedThread;

export async function retryWorkerJob(
  ctx: DispatcherContext,
  projectId: string,
  jobId: string,
): Promise<OrcaWorkerJob> {
  const ticket = ctx.schedulingOrchestrator.engine.getTicket(jobId);
  if (!ticket || ticket.projectId !== projectId) {
    throw new ServiceError(`Worker job '${jobId}' not found`, 404, "JOB_NOT_FOUND");
  }
  await ctx.schedulingOrchestrator.retryTicket(projectId, jobId);
  const row = ctx.db
    .prepare("SELECT * FROM orca_worker_jobs WHERE id = ? AND project_id = ?")
    .get(jobId, projectId) as WorkerJobRow | undefined;
  if (!row) {
    throw new ServiceError(`Worker job '${jobId}' not found`, 404, "JOB_NOT_FOUND");
  }
  return mapJobRow(row);
}

export async function sendWorkerMessage(
  ctx: DispatcherContext,
  projectId: string,
  jobId: string,
  message: string,
  interrupt = false,
  quotes: ChatQuote[] = [],
  attachmentIds: string[] = [],
): Promise<{
  accepted: true;
  job: OrcaWorkerJob;
  entry: WorkerStreamEntry;
  deliveryStatus: WorkerStreamEntry["deliveryStatus"];
  sendMode: WorkerSendMode;
}> {
  const ticket = ctx.schedulingOrchestrator.engine.getTicket(jobId);
  if (!ticket || ticket.projectId !== projectId) {
    throw new ServiceError(`Worker job '${jobId}' not found`, 404, "JOB_NOT_FOUND");
  }
  const sent = await ctx.schedulingOrchestrator.sendWorkerDirectMessage(
    projectId,
    jobId,
    message,
    interrupt,
    quotes,
    attachmentIds,
  );
  const row = ctx.db
    .prepare("SELECT * FROM orca_worker_jobs WHERE id = ? AND project_id = ?")
    .get(jobId, projectId) as WorkerJobRow | undefined;
  if (!row) {
    throw new ServiceError(`Worker job '${jobId}' not found`, 404, "JOB_NOT_FOUND");
  }
  const workerSessions = ctx.schedulingOrchestrator.getWorkerSessionSummaries(jobId);
  const postSendCap = ctx.schedulingOrchestrator.getWorkerSendCapability(sent.ticket);
  const baseJob = mapJobRow(row);
  const logicalMetrics = deriveLogicalJobMetrics(baseJob, workerSessions);
  const job: OrcaWorkerJob = enrichJobWithTicketFidelity(
    ctx,
    {
      ...baseJob,
      ...logicalMetrics,
      liveActivity: ctx.schedulingOrchestrator.getWorkerLiveActivity(jobId),
      activeWorkersCount: workerSessions.filter((w) => w.isActive).length,
      workerSessions,
    },
    sent.ticket,
  );
  return {
    accepted: true,
    job,
    entry: sent.entry,
    deliveryStatus: sent.entry.deliveryStatus ?? "queued",
    sendMode: postSendCap.sendMode,
  };
}

export async function steerWorker(
  ctx: DispatcherContext,
  projectId: string,
  jobId: string,
  message: string,
  interrupt = false,
  quotes: ChatQuote[] = [],
  attachmentIds: string[] = [],
): Promise<OrcaWorkerJob> {
  const res = await sendWorkerMessage(
    ctx,
    projectId,
    jobId,
    message,
    interrupt,
    quotes,
    attachmentIds,
  );
  return res.job;
}

export async function stopWorker(
  ctx: DispatcherContext,
  projectId: string,
  jobId: string,
): Promise<OrcaWorkerJob> {
  const ticket = ctx.schedulingOrchestrator.engine.getTicket(jobId);
  if (!ticket || ticket.projectId !== projectId) {
    throw new ServiceError(`Worker job '${jobId}' not found`, 404, "JOB_NOT_FOUND");
  }
  await ctx.schedulingOrchestrator.stopTicket(projectId, jobId);
  const row = ctx.db
    .prepare("SELECT * FROM orca_worker_jobs WHERE id = ? AND project_id = ?")
    .get(jobId, projectId) as WorkerJobRow | undefined;
  if (!row) {
    throw new ServiceError(`Worker job '${jobId}' not found`, 404, "JOB_NOT_FOUND");
  }
  return mapJobRow(row);
}

export async function archiveOrDeleteWorkerJob(
  ctx: DispatcherContext,
  projectId: string,
  jobId: string,
  options?: { mode?: "archive" | "permanent"; reason?: string },
): Promise<{
  ok: true;
  jobId: string;
  mode: "archive" | "permanent";
  archivedAt: number | null;
  alreadyArchived: boolean;
}> {
  ctx.projectService.requireProjectById(projectId);
  try {
    const result = await ctx.schedulingOrchestrator.archiveOrDeleteWorkerJob(
      projectId,
      jobId,
      options,
    );
    return {
      ok: true,
      jobId,
      mode: result.mode,
      archivedAt: result.archivedAt,
      alreadyArchived: result.alreadyArchived,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes("not found")) {
      throw new ServiceError(message, 404, "JOB_NOT_FOUND");
    }
    throw err;
  }
}

export async function restoreWorkerJob(
  ctx: DispatcherContext,
  projectId: string,
  jobId: string,
): Promise<{ ok: true; jobId: string }> {
  ctx.projectService.requireProjectById(projectId);
  try {
    await ctx.schedulingOrchestrator.restoreWorkerJob(projectId, jobId);
    return { ok: true, jobId };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes("not found")) {
      throw new ServiceError(message, 404, "JOB_NOT_FOUND");
    }
    throw err;
  }
}

export function listArchivedBoardItems(
  ctx: DispatcherContext,
  projectId: string,
  taskService: {
    listTasks: (
      projectId: string,
      filter?: { onlyArchived?: boolean },
    ) => Array<{ id: string; [key: string]: unknown }>;
  },
  workItemService?: {
    listWorkItems: (
      projectId: string,
      filter?: { onlyArchived?: boolean },
    ) => Array<{ id: string; [key: string]: unknown }>;
  },
): {
  jobs: OrcaWorkerJob[];
  dagTasks: Array<{ id: string; [key: string]: unknown }>;
  workItems?: Array<{ id: string; [key: string]: unknown }>;
} {
  ctx.projectService.requireProjectById(projectId);
  const jobs = (
    ctx.db
      .prepare(
        `SELECT * FROM orca_worker_jobs
         WHERE project_id = ? AND archived_at IS NOT NULL
         ORDER BY archived_at DESC, updated_at DESC`,
      )
      .all(projectId) as WorkerJobRow[]
  ).map(mapJobRow);
  const dagTasks = taskService.listTasks(projectId, { onlyArchived: true });
  const workItems = workItemService
    ? workItemService.listWorkItems(projectId, { onlyArchived: true })
    : undefined;
  return workItems !== undefined ? { jobs, dagTasks, workItems } : { jobs, dagTasks };
}

export async function batchCleanupBoardItems(
  ctx: DispatcherContext,
  projectId: string,
  input: {
    jobIds: string[];
    dagTaskIds: string[];
    workItemIds?: string[];
    mode: "archive" | "permanent";
    reason?: string;
  },
  taskService: {
    getTaskById: (id: string) => { id: string; projectId: string; status: string } | null;
    archiveTask: (
      id: string,
      opts?: { mode?: "archive" | "permanent"; reason?: string },
    ) => unknown;
  },
  workItemService?: {
    getWorkItem: (
      projectId: string,
      id: string,
    ) => { id: string; status: string; archivedAt: number | null } | null;
    archiveOrDeleteWorkItem: (
      projectId: string,
      id: string,
      opts?: { mode?: "archive" | "permanent"; reason?: string },
      actor?: { userId?: string | null; memberId?: string | null },
    ) => void;
  },
): Promise<{
  ok: true;
  mode: "archive" | "permanent";
  cleanedJobIds: string[];
  cleanedDagTaskIds: string[];
  cleanedWorkItemIds?: string[];
  skippedJobIds: string[];
  skippedDagTaskIds: string[];
  skippedWorkItemIds?: string[];
  failedItems: Array<{ kind: "job" | "dag" | "work_item"; id: string; error: string }>;
  totalCleaned: number;
}> {
  ctx.projectService.requireProjectById(projectId);
  const cleanedJobIds: string[] = [];
  const skippedJobIds: string[] = [];
  const cleanedDagTaskIds: string[] = [];
  const skippedDagTaskIds: string[] = [];
  const cleanedWorkItemIds: string[] = [];
  const skippedWorkItemIds: string[] = [];
  const failedItems: Array<{ kind: "job" | "dag" | "work_item"; id: string; error: string }> = [];

  const uniqueJobIds = Array.from(new Set(input.jobIds));
  for (const jobId of uniqueJobIds) {
    const row = ctx.db
      .prepare(
        "SELECT id, status, archived_at FROM orca_worker_jobs WHERE id = ? AND project_id = ?",
      )
      .get(jobId, projectId) as
      | { id: string; status: string; archived_at: number | null }
      | undefined;
    if (!row) {
      skippedJobIds.push(jobId);
      continue;
    }
    if (
      row.status === "running" ||
      row.status === "starting" ||
      row.status === "done"
    ) {
      skippedJobIds.push(jobId);
      continue;
    }
    if (input.mode === "archive" && row.archived_at !== null) {
      skippedJobIds.push(jobId);
      continue;
    }
    try {
      await ctx.schedulingOrchestrator.archiveOrDeleteWorkerJob(
        projectId,
        jobId,
        { mode: input.mode, reason: input.reason },
      );
      cleanedJobIds.push(jobId);
    } catch (err) {
      failedItems.push({
        kind: "job",
        id: jobId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const uniqueDagIds = Array.from(new Set(input.dagTaskIds));
  for (const taskId of uniqueDagIds) {
    const task = taskService.getTaskById(taskId);
    if (!task || task.projectId !== projectId) {
      skippedDagTaskIds.push(taskId);
      continue;
    }
    if (task.status === "in_progress" || task.status === "done") {
      skippedDagTaskIds.push(taskId);
      continue;
    }
    if (input.mode === "archive") {
      const taskRow = ctx.db
        .prepare("SELECT archived_at FROM tasks WHERE id = ? LIMIT 1")
        .get(taskId) as { archived_at: number | null } | undefined;
      if (taskRow && taskRow.archived_at !== null) {
        skippedDagTaskIds.push(taskId);
        continue;
      }
    }
    try {
      taskService.archiveTask(taskId, {
        mode: input.mode,
        reason: input.reason,
      });
      cleanedDagTaskIds.push(taskId);
    } catch (err) {
      failedItems.push({
        kind: "dag",
        id: taskId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const uniqueWorkItemIds = Array.from(new Set(input.workItemIds ?? []));
  if (workItemService) {
    for (const itemId of uniqueWorkItemIds) {
      const item = workItemService.getWorkItem(projectId, itemId);
      if (!item) {
        skippedWorkItemIds.push(itemId);
        continue;
      }
      if (item.status === "done" || item.status === "in_progress") {
        skippedWorkItemIds.push(itemId);
        continue;
      }
      if (input.mode === "archive" && item.archivedAt !== null) {
        skippedWorkItemIds.push(itemId);
        continue;
      }
      try {
        workItemService.archiveOrDeleteWorkItem(projectId, itemId, {
          mode: input.mode,
          reason: input.reason,
        });
        cleanedWorkItemIds.push(itemId);
      } catch (err) {
        failedItems.push({
          kind: "work_item",
          id: itemId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  return {
    ok: true,
    mode: input.mode,
    cleanedJobIds,
    cleanedDagTaskIds,
    ...(uniqueWorkItemIds.length > 0 ? { cleanedWorkItemIds, skippedWorkItemIds } : {}),
    skippedJobIds,
    skippedDagTaskIds,
    failedItems,
    totalCleaned: cleanedJobIds.length + cleanedDagTaskIds.length + cleanedWorkItemIds.length,
  };
}

export async function batchRestoreBoardItems(
  ctx: DispatcherContext,
  projectId: string,
  input: { jobIds: string[]; dagTaskIds: string[]; workItemIds?: string[] },
  taskService: {
    getTaskById: (id: string) => { id: string; projectId: string } | null;
    restoreTask: (id: string) => unknown;
  },
  workItemService?: {
    restoreWorkItem: (projectId: string, id: string) => unknown;
  },
): Promise<{
  ok: true;
  restoredJobIds: string[];
  restoredDagTaskIds: string[];
  restoredWorkItemIds?: string[];
  totalRestored: number;
}> {
  ctx.projectService.requireProjectById(projectId);
  const restoredJobIds: string[] = [];
  const restoredDagTaskIds: string[] = [];
  const restoredWorkItemIds: string[] = [];

  for (const jobId of Array.from(new Set(input.jobIds))) {
    const row = ctx.db
      .prepare(
        "SELECT id FROM orca_worker_jobs WHERE id = ? AND project_id = ?",
      )
      .get(jobId, projectId) as { id: string } | undefined;
    if (!row) continue;
    await ctx.schedulingOrchestrator.restoreWorkerJob(projectId, jobId);
    restoredJobIds.push(jobId);
  }

  for (const taskId of Array.from(new Set(input.dagTaskIds))) {
    const task = taskService.getTaskById(taskId);
    if (!task || task.projectId !== projectId) continue;
    taskService.restoreTask(taskId);
    restoredDagTaskIds.push(taskId);
  }

  const requestedWorkItemIds = Array.from(new Set(input.workItemIds ?? []));
  if (workItemService) {
    for (const itemId of requestedWorkItemIds) {
      try {
        workItemService.restoreWorkItem(projectId, itemId);
        restoredWorkItemIds.push(itemId);
      } catch {
        // ignore missing item during batch restore
      }
    }
  }

  return {
    ok: true,
    restoredJobIds,
    restoredDagTaskIds,
    ...(requestedWorkItemIds.length > 0 ? { restoredWorkItemIds } : {}),
    totalRestored:
      restoredJobIds.length + restoredDagTaskIds.length + restoredWorkItemIds.length,
  };
}

export async function getWorkerLogs(
  ctx: DispatcherContext,
  projectId: string,
  jobId: string,
  limit = 120,
  assignmentId?: string,
): Promise<{
  job: OrcaWorkerJob;
  workers: WorkerSessionSummary[];
  activeWorkersCount: number;
  canSendMessage: boolean;
  sendMode: WorkerSendMode;
  cannotSendReason: string | null;
  liveActivity: WorkerLiveActivityProtocol | null;
  telemetry: import("@gamestudio/protocol").ExecutionTelemetry | null;
  entries: WorkerStreamEntry[];
  messages: WorkerLogMessage[];
}> {
  const row = ctx.db
    .prepare("SELECT * FROM orca_worker_jobs WHERE id = ? AND project_id = ?")
    .get(jobId, projectId) as WorkerJobRow | undefined;
  if (!row) {
    throw new ServiceError(`Worker job '${jobId}' not found`, 404, "JOB_NOT_FOUND");
  }
  const ticket = ctx.schedulingOrchestrator.engine.getTicket(jobId);
  const workers = ctx.schedulingOrchestrator.getWorkerSessionSummaries(jobId);
  const activeWorkersCount = workers.filter((w) => w.isActive).length;
  const liveActivity = ctx.schedulingOrchestrator.getWorkerLiveActivity(jobId);
  const telemetry =
    ctx.schedulingOrchestrator.telemetryTracker.getTelemetry(jobId) ??
    ticket?.telemetry ??
    null;
  const sendCap = ctx.schedulingOrchestrator.getWorkerSendCapability(ticket);
  const baseJob = mapJobRow(row);
  const logicalMetrics = deriveLogicalJobMetrics(baseJob, workers);
  const job: OrcaWorkerJob = enrichJobWithTicketFidelity(
    ctx,
    {
      ...baseJob,
      ...logicalMetrics,
      liveActivity,
      activeWorkersCount,
      workerSessions: workers,
    },
    ticket,
  );

  const inputs = ctx.schedulingOrchestrator.engine.listInputs(jobId);
  const terminalJobStatus =
    job.status === "done" || job.status === "failed" || job.status === "stopped"
      ? job.status
      : null;
  const resolvedAssignmentIds = resolveLogicalSessionAssignmentIds(
    workers,
    assignmentId,
  );
  const entries = ctx.schedulingOrchestrator.workerStreams.listEntries(jobId, {
    limit,
    assignmentId: resolvedAssignmentIds?.length === 1 ? resolvedAssignmentIds[0] : undefined,
    assignmentIds: resolvedAssignmentIds,
    fallbackInputs: inputs,
    fallbackResultSummary: job.resultSummary,
    fallbackUpdatedAt: job.updatedAt,
    terminalJobStatus,
  });
  const messages: WorkerLogMessage[] =
    ctx.schedulingOrchestrator.workerStreams.toLegacyLogMessages(entries);
  if (
    job.resultSummary &&
    !entries.some(
      (e) =>
        (e.kind === "progress_report" || e.kind === "assistant_message") &&
        e.body.includes(job.resultSummary!),
    )
  ) {
    messages.push({
      role: "assistant",
      subject: "report",
      body: job.resultSummary,
      createdAt: job.updatedAt,
    });
  }
  return {
    job,
    workers,
    activeWorkersCount,
    canSendMessage: sendCap.canSendMessage,
    sendMode: sendCap.sendMode,
    cannotSendReason: sendCap.cannotSendReason,
    liveActivity,
    telemetry,
    entries,
    messages,
  };
}
