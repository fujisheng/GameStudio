import crypto from "node:crypto";
import type Database from "better-sqlite3";
import { z } from "zod";
import {
  BlockerCategorySchema,
  BlockerStatusSchema,
  GateOnApproveSchema,
  GateStatusSchema,
  GateTypeSchema,
  MessageTypeSchema,
  ProjectStatusSchema,
  RolePermissionsSchema,
  RunKindSchema,
  RunStatusSchema,
  SenderKindSchema,
  TaskPrioritySchema,
  TaskSchema,
  TaskStatusSchema,
  TaskTypeSchema,
  WorkspaceModeSchema,
  assertTaskTransition,
  canTransitionTask,
  type Blocker,
  type BlockerCategory,
  type Gate,
  type RunStatus,
  type Task,
  type TaskPriority,
  type TaskRun,
  type TaskStatus,
  type TaskType,
  type WorkspaceMode,
} from "@gamestudio/protocol";
import type { TaskTokenRevocationSet } from "../auth/tokens.js";
import { DagService, type EpicRollupResult } from "./dag-service.js";
import {
  ServiceError,
  assertFound,
  ensureRowExists,
  parseJson,
  parseWithSchema,
  stringifyJson,
} from "./json-helpers.js";
import { MemberService } from "./member-service.js";
import { AUTO_WORKER_MEMBER_ID } from "./seed-presets.js";

export const TERMINAL_RUN_STATUSES = new Set<RunStatus>([
  "succeeded",
  "failed",
  "cancelled",
  "lost",
]);

const CreateTaskInputSchema = TaskSchema.omit({
  id: true,
  progressPct: true,
  statusSummary: true,
  activeRunId: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  status: TaskStatusSchema.optional(),
  dependsOnTaskIds: z.array(z.string().min(1)).default([]),
  capabilityIds: z.array(z.string().min(1)).default([]),
  preferredAgentId: z.string().nullable().default(null),
  workflowRunId: z.string().nullable().default(null),
  workflowStageKey: z.string().nullable().default(null),
  autoAssign: z.boolean().optional(),
});

const CreateSubtaskInputSchema = z.object({
  title: z.string().min(1),
  description: z.string().default(""),
  acceptanceCriteria: z.string().default(""),
  taskType: TaskTypeSchema.default("code"),
  priority: TaskPrioritySchema.default("p2"),
  roleSlug: z.string().min(1).optional(),
  assigneeMemberId: z.string().min(1).optional(),
  parentTaskId: z.string().min(1).optional(),
  dependsOnTaskIds: z.array(z.string().min(1)).default([]),
  workspaceMode: WorkspaceModeSchema.default("inherit"),
  epicBranch: z.string().nullable().optional(),
  requiredLocks: z.array(z.string().min(1)).default([]),
  requireFinalGate: z.boolean().default(false),
});

const CompleteTaskInputSchema = z.object({
  summaryMd: z.string().min(1),
  artifactIds: z.array(z.string().min(1)).default([]),
  handoffToChildren: z.boolean().default(false),
});

export interface CreateTaskInput {
  projectId: string;
  parentTaskId?: string | null;
  title: string;
  description?: string;
  acceptanceCriteria?: string;
  taskType: TaskType;
  priority?: TaskPriority;
  assigneeMemberId?: string | null;
  creatorMemberId: string;
  reviewerMemberId?: string | null;
  status?: TaskStatus;
  workspaceMode?: WorkspaceMode;
  epicBranch?: string | null;
  requiredLocks?: string[];
  requireFinalGate?: boolean;
  dependsOnTaskIds?: string[];
  capabilityIds?: string[];
  preferredAgentId?: string | null;
  workflowRunId?: string | null;
  workflowStageKey?: string | null;
  autoAssign?: boolean;
}

export interface CreateSubtaskInput {
  title: string;
  description?: string;
  acceptanceCriteria?: string;
  taskType?: TaskType;
  priority?: TaskPriority;
  roleSlug?: string;
  assigneeMemberId?: string;
  parentTaskId?: string;
  dependsOnTaskIds?: string[];
  workspaceMode?: WorkspaceMode;
  epicBranch?: string | null;
  requiredLocks?: string[];
  requireFinalGate?: boolean;
}

export interface TransitionTaskMeta {
  progressPct?: number;
  statusSummary?: string;
  activeRunId?: string | null;
}

export interface CompleteTaskInput {
  summaryMd: string;
  artifactIds?: string[];
  handoffToChildren?: boolean;
}

export interface EpicFinalGateSignal {
  projectId: string;
  epicTask: Task;
  childIds: string[];
}

export interface CompleteTaskResult {
  task: Task;
  run: TaskRun;
  unblockedTaskIds: string[];
  epicRollup: EpicRollupResult;
  rolledUpEpicIds: string[];
  finalGateSignals: EpicFinalGateSignal[];
  finalGateNotifiedByHook: boolean;
}

export interface FailTaskResult {
  task: Task;
  run: TaskRun;
  blocker: Blocker;
}

export interface CancelledRunInfo {
  runId: string;
  runnerId: string;
  taskId: string;
  pid: number | null;
}

export interface CancelTaskResult {
  task: Task;
  cancelledTaskIds: string[];
  cancelledRunIds: string[];
  cancelledRuns: CancelledRunInfo[];
  closedBlockers: Blocker[];
  closedGates: Gate[];
  epicRollup: EpicRollupResult;
  rolledUpEpicIds: string[];
  finalGateSignals: EpicFinalGateSignal[];
  finalGateNotifiedByHook: boolean;
}

export interface BlockTaskWithBlockerInput {
  projectId: string;
  taskId: string;
  runId: string | null;
  reportedByMemberId: string;
  ownerMemberId?: string | null;
  category: BlockerCategory;
  title: string;
  detailMd: string;
  suggestedOptions?: string[];
  outcomeSummary?: string;
  statusSummary?: string;
}

export interface TaskServiceOptions {
  dagService?: DagService;
  memberService?: MemberService;
  revocationSet?: TaskTokenRevocationSet;
  onEpicNeedsFinalGate?: (info: {
    projectId: string;
    epicTask: Task;
    childIds: string[];
  }) => void;
}

export interface TaskRow {
  id: string;
  project_id: string;
  parent_task_id: string | null;
  title: string;
  description: string;
  acceptance_criteria: string;
  task_type: string;
  priority: string;
  assignee_member_id: string | null;
  creator_member_id: string;
  reviewer_member_id: string | null;
  status: string;
  workspace_mode: string;
  epic_branch: string | null;
  required_locks_json: string;
  require_final_gate: number;
  capability_ids_json?: string;
  preferred_agent_id?: string | null;
  workflow_run_id?: string | null;
  workflow_stage_key?: string | null;
  progress_pct: number;
  status_summary: string;
  active_run_id: string | null;
  archived_at?: number | null;
  archived_reason?: string | null;
  created_at: number;
  updated_at: number;
}

export interface TaskRunRow {
  id: string;
  project_id: string;
  task_id: string;
  member_id: string;
  attempt_no: number;
  run_kind: string;
  runner_id: string;
  adapter_type: string;
  agent_id: string;
  external_session_id: string | null;
  pid: number | null;
  branch_name: string | null;
  base_commit_sha: string | null;
  head_commit_sha: string | null;
  worktree_path: string | null;
  adapter_state_json: string;
  synced_skill_hashes_json: string;
  status: string;
  started_at: number;
  last_activity_at: number;
  ended_at: number | null;
  outcome_summary: string | null;
}

export interface BlockerRow {
  id: string;
  project_id: string;
  task_id: string;
  run_id: string | null;
  reported_by_member_id: string;
  owner_member_id: string | null;
  category: string;
  title: string;
  detail_md: string;
  suggested_options_json: string;
  status: string;
  resolution_note: string | null;
  resolved_by_member_id: string | null;
  resolved_at: number | null;
  created_at: number;
}

export function mapTaskRow(row: TaskRow): Task {
  return {
    id: row.id,
    projectId: row.project_id,
    parentTaskId: row.parent_task_id,
    title: row.title,
    description: row.description,
    acceptanceCriteria: row.acceptance_criteria,
    taskType: TaskTypeSchema.parse(row.task_type),
    priority: TaskPrioritySchema.parse(row.priority),
    assigneeMemberId: row.assignee_member_id,
    creatorMemberId: row.creator_member_id,
    reviewerMemberId: row.reviewer_member_id,
    status: TaskStatusSchema.parse(row.status),
    workspaceMode: WorkspaceModeSchema.parse(row.workspace_mode),
    epicBranch: row.epic_branch,
    requiredLocks: parseJson<string[]>(row.required_locks_json, []),
    requireFinalGate: row.require_final_gate === 1,
    capabilityIds: parseJson<string[]>(row.capability_ids_json ?? "[]", []),
    preferredAgentId: row.preferred_agent_id ?? null,
    workflowRunId: row.workflow_run_id ?? null,
    workflowStageKey: row.workflow_stage_key ?? null,
    progressPct: row.progress_pct,
    statusSummary: row.status_summary,
    activeRunId: row.active_run_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapTaskRunRow(row: TaskRunRow): TaskRun {
  return {
    id: row.id,
    projectId: row.project_id,
    taskId: row.task_id,
    memberId: row.member_id,
    attemptNo: row.attempt_no,
    runKind: RunKindSchema.parse(row.run_kind),
    runnerId: row.runner_id,
    adapterType: row.adapter_type,
    agentId: row.agent_id,
    externalSessionId: row.external_session_id,
    pid: row.pid,
    branchName: row.branch_name,
    baseCommitSha: row.base_commit_sha,
    headCommitSha: row.head_commit_sha,
    worktreePath: row.worktree_path,
    adapterState: parseJson<Record<string, unknown>>(row.adapter_state_json, {}),
    syncedSkillHashes: parseJson<Record<string, string>>(
      row.synced_skill_hashes_json,
      {},
    ),
    status: RunStatusSchema.parse(row.status),
    startedAt: row.started_at,
    lastActivityAt: row.last_activity_at,
    endedAt: row.ended_at,
    outcomeSummary: row.outcome_summary,
  };
}

export function mapBlockerRow(row: BlockerRow): Blocker {
  return {
    id: row.id,
    projectId: row.project_id,
    taskId: row.task_id,
    runId: row.run_id,
    reportedByMemberId: row.reported_by_member_id,
    ownerMemberId: row.owner_member_id,
    category: BlockerCategorySchema.parse(row.category),
    title: row.title,
    detailMd: row.detail_md,
    suggestedOptions: parseJson<string[]>(row.suggested_options_json, []),
    status: BlockerStatusSchema.parse(row.status),
    resolutionNote: row.resolution_note,
    resolvedByMemberId: row.resolved_by_member_id,
    resolvedAt: row.resolved_at,
    createdAt: row.created_at,
  };
}

export interface GateRow {
  id: string;
  project_id: string;
  task_id: string;
  run_id: string | null;
  gate_type: string;
  on_approve: string;
  title: string;
  summary_md: string;
  reviewer_member_id: string | null;
  artifact_ids_json: string;
  interactive_schema_json: string | null;
  status: string;
  response_comment: string | null;
  response_payload_json: string | null;
  decided_at: number | null;
  created_at: number;
}

export function mapGateRow(row: GateRow): Gate {
  return {
    id: row.id,
    projectId: row.project_id,
    taskId: row.task_id,
    runId: row.run_id,
    gateType: GateTypeSchema.parse(row.gate_type),
    onApprove: GateOnApproveSchema.parse(row.on_approve),
    title: row.title,
    summaryMd: row.summary_md,
    reviewerMemberId: row.reviewer_member_id,
    artifactIds: parseJson<string[]>(row.artifact_ids_json, []),
    interactiveSchema: row.interactive_schema_json
      ? parseJson<Record<string, unknown> | null>(row.interactive_schema_json, null)
      : null,
    status: GateStatusSchema.parse(row.status),
    responseComment: row.response_comment,
    responsePayload: row.response_payload_json
      ? parseJson<Record<string, unknown> | null>(row.response_payload_json, null)
      : null,
    decidedAt: row.decided_at,
    createdAt: row.created_at,
  };
}

/** 收集 Epic 非取消子孙任务的产物 ID，供自动生成的终审闸门关联真实交付物 */
export function collectChildArtifactIdsForEpic(
  db: Database.Database,
  projectId: string,
  epicTaskId: string,
): string[] {
  const descendantIds: string[] = [];
  const queue: string[] = [epicTaskId];
  const visited = new Set<string>([epicTaskId]);
  const childStmt = db.prepare(
    "SELECT id, status FROM tasks WHERE parent_task_id = ? ORDER BY created_at ASC, id ASC",
  );

  while (queue.length > 0) {
    const current = queue.shift()!;
    const children = childStmt.all(current) as Array<{ id: string; status: string }>;
    for (const child of children) {
      if (visited.has(child.id) || child.status === "cancelled") {
        continue;
      }
      visited.add(child.id);
      descendantIds.push(child.id);
      queue.push(child.id);
    }
  }

  if (descendantIds.length === 0) {
    return [];
  }

  const placeholders = descendantIds.map(() => "?").join(", ");
  const rows = db
    .prepare(
      `SELECT DISTINCT id
       FROM artifacts
       WHERE project_id = ?
         AND task_id IN (${placeholders})
       ORDER BY created_at ASC, id ASC`,
    )
    .all(projectId, ...descendantIds) as Array<{ id: string }>;

  return rows.map((row) => row.id);
}

function assertTransitionOrConflict(from: TaskStatus, to: TaskStatus): void {
  try {
    assertTaskTransition(from, to);
  } catch (err) {
    throw new ServiceError(
      err instanceof Error ? err.message : `Illegal task transition: ${from} -> ${to}`,
      409,
      "ILLEGAL_TASK_TRANSITION",
    );
  }
}

/** 任务生命周期、子任务拆解、显式完结/失败、级联取消与 Epic 汇总联动服务 */
export class TaskService {
  private readonly dagService: DagService;
  private readonly memberService: MemberService;
  private readonly revocationSet?: TaskTokenRevocationSet;
  private readonly onEpicNeedsFinalGate?: TaskServiceOptions["onEpicNeedsFinalGate"];

  constructor(
    private readonly db: Database.Database,
    options: TaskServiceOptions = {},
  ) {
    this.dagService = options.dagService ?? new DagService(db);
    this.memberService = options.memberService ?? new MemberService(db);
    this.revocationSet = options.revocationSet;
    this.onEpicNeedsFinalGate = options.onEpicNeedsFinalGate;
  }

  get hasEpicFinalGateHook(): boolean {
    return Boolean(this.onEpicNeedsFinalGate);
  }

  createTask(input: CreateTaskInput): Task {
    const data = parseWithSchema(
      CreateTaskInputSchema,
      input,
      "INVALID_TASK_INPUT",
    );

    ensureRowExists(
      this.db,
      "projects",
      data.projectId,
      `Project '${data.projectId}' not found`,
      "PROJECT_NOT_FOUND",
    );
    ensureRowExists(
      this.db,
      "members",
      data.creatorMemberId,
      `Member '${data.creatorMemberId}' not found`,
      "MEMBER_NOT_FOUND",
    );
    if (data.assigneeMemberId) {
      ensureRowExists(
        this.db,
        "members",
        data.assigneeMemberId,
        `Member '${data.assigneeMemberId}' not found`,
        "MEMBER_NOT_FOUND",
      );
    }
    if (data.reviewerMemberId) {
      ensureRowExists(
        this.db,
        "members",
        data.reviewerMemberId,
        `Member '${data.reviewerMemberId}' not found`,
        "MEMBER_NOT_FOUND",
      );
    }
    if (data.parentTaskId) {
      const parent = this.requireTaskById(data.parentTaskId);
      if (parent.projectId !== data.projectId) {
        throw new ServiceError(
          `Parent task '${data.parentTaskId}' belongs to a different project`,
          400,
          "CROSS_PROJECT_PARENT",
        );
      }
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    const initialStatus: TaskStatus =
      data.status ?? (data.dependsOnTaskIds.length > 0 ? "backlog" : "ready");

    // 能力包自动合成锁与推荐 CLI，未显式指派人时优先路由至通用能力引擎
    const mergedLocks = new Set<string>(data.requiredLocks);
    let effectivePreferredAgent = data.preferredAgentId ?? null;
    if (data.capabilityIds.length > 0) {
      const capPlaceholders = data.capabilityIds.map(() => "?").join(", ");
      const capRows = this.db
        .prepare(
          `SELECT id, required_locks_json, preferred_agent_id
           FROM skills WHERE id IN (${capPlaceholders})`,
        )
        .all(...data.capabilityIds) as Array<{
        id: string;
        required_locks_json: string;
        preferred_agent_id: string | null;
      }>;
      for (const cap of capRows) {
        for (const lk of parseJson<string[]>(cap.required_locks_json, [])) {
          if (lk && lk.trim()) {
            mergedLocks.add(lk.trim());
          }
        }
        if (!effectivePreferredAgent && cap.preferred_agent_id) {
          effectivePreferredAgent = cap.preferred_agent_id;
        }
      }
    }

    let resolvedAssigneeId = data.assigneeMemberId;
    if (
      !resolvedAssigneeId &&
      data.taskType !== "epic" &&
      (data.capabilityIds.length > 0 || data.autoAssign)
    ) {
      const autoRow = this.db
        .prepare("SELECT id FROM members WHERE id = ? AND is_active = 1 LIMIT 1")
        .get(AUTO_WORKER_MEMBER_ID) as { id: string } | undefined;
      if (autoRow) {
        resolvedAssigneeId = autoRow.id;
      }
    }

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO tasks (
             id, project_id, parent_task_id, title, description, acceptance_criteria,
             task_type, priority, assignee_member_id, creator_member_id, reviewer_member_id,
             status, workspace_mode, epic_branch, required_locks_json, require_final_gate,
             capability_ids_json, preferred_agent_id, workflow_run_id, workflow_stage_key,
             progress_pct, status_summary, active_run_id, created_at, updated_at
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '', NULL, ?, ?)`,
        )
        .run(
          id,
          data.projectId,
          data.parentTaskId,
          data.title,
          data.description,
          data.acceptanceCriteria,
          data.taskType,
          data.priority,
          resolvedAssigneeId,
          data.creatorMemberId,
          data.reviewerMemberId,
          initialStatus,
          data.workspaceMode,
          data.epicBranch,
          stringifyJson(Array.from(mergedLocks)),
          data.requireFinalGate ? 1 : 0,
          stringifyJson(data.capabilityIds),
          effectivePreferredAgent,
          data.workflowRunId,
          data.workflowStageKey,
          now,
          now,
        );

      for (const depId of data.dependsOnTaskIds) {
        this.dagService.addDependency(data.projectId, id, depId);
      }

      if (data.dependsOnTaskIds.length > 0) {
        const depsSatisfied = this.dagService.areDependenciesSatisfied(id);
        if (data.status === undefined && depsSatisfied) {
          assertTransitionOrConflict("backlog", "ready");
          this.db
            .prepare("UPDATE tasks SET status = 'ready', updated_at = ? WHERE id = ?")
            .run(Date.now(), id);
        } else if (data.status === "ready" && !depsSatisfied) {
          throw new ServiceError(
            "Cannot create task in 'ready' status with unsatisfied dependencies",
            400,
            "UNSATISFIED_DEPENDENCIES",
          );
        }
      }
    })();

    return this.requireTaskById(id);
  }

  createSubtask(creatorRun: TaskRun | string, input: CreateSubtaskInput): Task {
    const runId = typeof creatorRun === "string" ? creatorRun : creatorRun.id;
    const run = this.requireRunById(runId);

    if (!this.canMemberCreateTask(run.projectId, run.memberId)) {
      throw new ServiceError(
        `Member '${run.memberId}' does not have permission to create subtasks`,
        403,
        "FORBIDDEN_CREATE_TASK",
      );
    }

    const data = parseWithSchema(
      CreateSubtaskInputSchema,
      input,
      "INVALID_SUBTASK_INPUT",
    );

    const parentTaskId = data.parentTaskId ?? run.taskId;
    const parentTask = this.requireTaskById(parentTaskId);
    if (parentTask.projectId !== run.projectId) {
      throw new ServiceError(
        `Parent task '${parentTaskId}' belongs to a different project`,
        403,
        "CROSS_PROJECT_FORBIDDEN",
      );
    }

    let assigneeMemberId: string | null = data.assigneeMemberId ?? null;
    if (!assigneeMemberId && data.roleSlug) {
      assigneeMemberId = this.resolveProjectAssigneeByRole(
        run.projectId,
        data.roleSlug,
      );
    }

    const epicBranch =
      data.epicBranch !== undefined ? data.epicBranch : parentTask.epicBranch;

    return this.createTask({
      projectId: run.projectId,
      parentTaskId,
      title: data.title,
      description: data.description,
      acceptanceCriteria: data.acceptanceCriteria,
      taskType: data.taskType,
      priority: data.priority,
      assigneeMemberId,
      creatorMemberId: run.memberId,
      workspaceMode: data.workspaceMode,
      epicBranch,
      requiredLocks: data.requiredLocks,
      requireFinalGate: data.requireFinalGate,
      dependsOnTaskIds: data.dependsOnTaskIds,
    });
  }

  transitionStatus(
    taskId: string,
    toStatus: TaskStatus,
    meta: TransitionTaskMeta = {},
  ): Task {
    const parsedStatus = parseWithSchema(
      TaskStatusSchema,
      toStatus,
      "INVALID_TASK_STATUS",
    );
    const existing = this.requireTaskById(taskId);
    assertTransitionOrConflict(existing.status, parsedStatus);

    if (
      meta.progressPct !== undefined &&
      (!Number.isInteger(meta.progressPct) ||
        meta.progressPct < 0 ||
        meta.progressPct > 100)
    ) {
      throw new ServiceError(
        "progressPct must be an integer between 0 and 100",
        400,
        "INVALID_PROGRESS_PCT",
      );
    }

    const nextProgress =
      meta.progressPct !== undefined
        ? meta.progressPct
        : parsedStatus === "done"
          ? 100
          : existing.progressPct;
    const nextSummary = meta.statusSummary ?? existing.statusSummary;
    const nextActiveRunId =
      meta.activeRunId !== undefined ? meta.activeRunId : existing.activeRunId;

    this.db
      .prepare(
        `UPDATE tasks
         SET status = ?, progress_pct = ?, status_summary = ?, active_run_id = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        parsedStatus,
        nextProgress,
        nextSummary,
        nextActiveRunId,
        Date.now(),
        taskId,
      );

    return this.requireTaskById(taskId);
  }

  updateProgress(
    runId: string,
    progressPct: number,
    summary: string,
    phase?: string,
  ): Task {
    if (!Number.isInteger(progressPct) || progressPct < 0 || progressPct > 100) {
      throw new ServiceError(
        "progressPct must be an integer between 0 and 100",
        400,
        "INVALID_PROGRESS_PCT",
      );
    }

    const { run } = this.requireActiveExecutionRun(runId);
    const now = Date.now();
    const formattedSummary = phase ? `[${phase}] ${summary}` : summary;

    this.db.transaction(() => {
      this.db
        .prepare("UPDATE task_runs SET last_activity_at = ? WHERE id = ?")
        .run(now, runId);
      this.db
        .prepare(
          "UPDATE tasks SET progress_pct = ?, status_summary = ?, updated_at = ? WHERE id = ?",
        )
        .run(progressPct, formattedSummary, now, run.taskId);
    })();

    return this.requireTaskById(run.taskId);
  }

  completeTask(runId: string, input: CompleteTaskInput): CompleteTaskResult {
    const data = parseWithSchema(
      CompleteTaskInputSchema,
      input,
      "INVALID_COMPLETE_TASK_INPUT",
    );

    const { run, task } = this.requireActiveExecutionRun(runId);

    if (run.status === "paused_gate") {
      throw new ServiceError(
        `Run '${run.id}' is paused waiting for approval gate`,
        409,
        "PENDING_GATE_EXISTS",
      );
    }
    const pendingGate = this.db
      .prepare(
        "SELECT id FROM gates WHERE task_id = ? AND status = 'pending' LIMIT 1",
      )
      .get(task.id) as { id: string } | undefined;
    if (pendingGate) {
      throw new ServiceError(
        `Task '${task.id}' has pending approval gate '${pendingGate.id}'`,
        409,
        "PENDING_GATE_EXISTS",
      );
    }

    if (data.artifactIds.length > 0) {
      this.verifyArtifactsBelongToProject(data.artifactIds, run.projectId);
    }

    if (data.handoffToChildren) {
      if (task.status !== "in_progress") {
        throw new ServiceError(
          `Cannot handoff task '${task.id}' to children from status '${task.status}'`,
          409,
          "ILLEGAL_TASK_TRANSITION",
        );
      }
    } else {
      assertTransitionOrConflict(task.status, "done");
    }

    const gateSignals: EpicFinalGateSignal[] = [];
    const rolledUpEpicIds: string[] = [];
    const unblockedTaskIds: string[] = [];
    let epicRollup: EpicRollupResult = { action: "none", childIds: [] };

    this.db.transaction(() => {
      const freshRun = this.requireRunById(runId);
      if (freshRun.status === "paused_gate") {
        throw new ServiceError(
          `Run '${runId}' is paused waiting for approval gate`,
          409,
          "PENDING_GATE_EXISTS",
        );
      }
      const freshPendingGate = this.db
        .prepare(
          "SELECT id FROM gates WHERE task_id = ? AND status = 'pending' LIMIT 1",
        )
        .get(task.id) as { id: string } | undefined;
      if (freshPendingGate) {
        throw new ServiceError(
          `Task '${task.id}' has pending approval gate '${freshPendingGate.id}'`,
          409,
          "PENDING_GATE_EXISTS",
        );
      }

      const now = Date.now();
      this.db
        .prepare(
          `UPDATE task_runs
           SET status = 'succeeded', pid = NULL, ended_at = ?, last_activity_at = ?, outcome_summary = ?
           WHERE id = ?`,
        )
        .run(now, now, data.summaryMd, runId);

      if (data.handoffToChildren) {
        this.db
          .prepare(
            `UPDATE tasks
             SET active_run_id = NULL, status_summary = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(data.summaryMd, now, task.id);

        epicRollup = this.processRollupChain(
          task.id,
          run.projectId,
          unblockedTaskIds,
          gateSignals,
          rolledUpEpicIds,
        );
      } else {
        this.db
          .prepare(
            `UPDATE tasks
             SET status = 'done', progress_pct = 100, status_summary = ?, active_run_id = NULL, updated_at = ?
             WHERE id = ?`,
          )
          .run(data.summaryMd, now, task.id);

        this.appendUnique(
          unblockedTaskIds,
          this.dagService.evaluateReadyTasks(run.projectId),
        );

        if (task.parentTaskId) {
          epicRollup = this.processRollupChain(
            task.parentTaskId,
            run.projectId,
            unblockedTaskIds,
            gateSignals,
            rolledUpEpicIds,
          );
        }
      }

      for (const epicId of rolledUpEpicIds) {
        const epic = this.getTaskById(epicId);
        if (epic) {
          this.syncWorkflowRunStatus(epic.id, epic.status, now);
        }
      }
      this.syncWorkflowRunStatus(task.id, parsedDoneOrSame(this.getTaskById(task.id)?.status), now);
    })();

    this.revocationSet?.revoke(runId);

    for (const signal of gateSignals) {
      this.onEpicNeedsFinalGate?.(signal);
    }

    return {
      task: this.requireTaskById(task.id),
      run: this.requireRunById(runId),
      unblockedTaskIds,
      epicRollup,
      rolledUpEpicIds,
      finalGateSignals: gateSignals,
      finalGateNotifiedByHook: Boolean(this.onEpicNeedsFinalGate),
    };
  }

  failTask(runId: string, reasonCode: string, detailMd: string): FailTaskResult {
    const { run, task } = this.requireActiveExecutionRun(runId);
    const title = reasonCode.trim() || "Task execution failed";

    const blocker = this.blockTaskWithBlocker({
      projectId: run.projectId,
      taskId: task.id,
      runId,
      reportedByMemberId: run.memberId,
      ownerMemberId: task.creatorMemberId,
      category: "tool_or_env_error",
      title,
      detailMd,
      outcomeSummary: detailMd,
      statusSummary: title,
    });

    return {
      task: this.requireTaskById(task.id),
      run: this.requireRunById(runId),
      blocker,
    };
  }

  /** 将指定 Run（若有）标为 failed、任务流转至 blocked 并生成类型化卡点（供 failTask / exit / git 冲突复用） */
  blockTaskWithBlocker(input: BlockTaskWithBlockerInput): Blocker {
    const blockerId = crypto.randomUUID();
    const now = Date.now();

    this.db.transaction(() => {
      const task = this.requireTaskById(input.taskId);

      if (task.status !== "blocked") {
        if (canTransitionTask(task.status, "blocked")) {
          assertTransitionOrConflict(task.status, "blocked");
        } else if (canTransitionTask(task.status, "ready")) {
          // 例如 changes_requested 在同步/启动阶段失败时先经合法路径归位后再阻断
          assertTransitionOrConflict(task.status, "ready");
          assertTransitionOrConflict("ready", "blocked");
        } else {
          assertTransitionOrConflict(task.status, "blocked");
        }
      }

      if (input.runId) {
        this.db
          .prepare(
            `UPDATE task_runs
             SET status = 'failed', pid = NULL, ended_at = ?, last_activity_at = ?, outcome_summary = ?
             WHERE id = ? AND status NOT IN ('succeeded', 'failed', 'cancelled', 'lost')`,
          )
          .run(now, now, input.outcomeSummary ?? input.detailMd, input.runId);
      }

      this.db
        .prepare(
          `UPDATE tasks
           SET status = 'blocked', active_run_id = NULL, status_summary = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(input.statusSummary ?? input.title, now, input.taskId);

      this.db
        .prepare(
          `INSERT INTO blockers (
             id, project_id, task_id, run_id, reported_by_member_id, owner_member_id,
             category, title, detail_md, suggested_options_json, status, created_at
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
        )
        .run(
          blockerId,
          input.projectId,
          input.taskId,
          input.runId,
          input.reportedByMemberId,
          input.ownerMemberId ?? null,
          input.category,
          input.title,
          input.detailMd,
          stringifyJson(input.suggestedOptions ?? []),
          now,
        );
    })();

    if (input.runId) {
      this.revocationSet?.revoke(input.runId);
    }

    const row = this.db
      .prepare("SELECT * FROM blockers WHERE id = ? LIMIT 1")
      .get(blockerId) as BlockerRow | undefined;
    return mapBlockerRow(
      assertFound(row, "Blocker missing after creation", "INTERNAL_ERROR"),
    );
  }

  cancelTask(taskId: string): CancelTaskResult {
    const root = this.requireTaskById(taskId);
    assertTransitionOrConflict(root.status, "cancelled");

    const cancelledTaskIds: string[] = [];
    const cancelledRuns: CancelledRunInfo[] = [];
    const closedBlockers: Blocker[] = [];
    const closedGates: Gate[] = [];
    const gateSignals: EpicFinalGateSignal[] = [];
    const rolledUpEpicIds: string[] = [];
    const unblockedTaskIds: string[] = [];
    let epicRollup: EpicRollupResult = { action: "none", childIds: [] };

    this.db.transaction(() => {
      const subtreeIds = this.collectSubtreeTaskIds(taskId);
      const now = Date.now();

      const updateTaskStmt = this.db.prepare(
        "UPDATE tasks SET status = 'cancelled', active_run_id = NULL, updated_at = ? WHERE id = ?",
      );

      for (const id of subtreeIds) {
        const current = this.requireTaskById(id);
        if (current.status === "done" || current.status === "cancelled") {
          continue;
        }
        assertTransitionOrConflict(current.status, "cancelled");
        updateTaskStmt.run(now, id);
        cancelledTaskIds.push(id);
      }

      if (subtreeIds.length > 0) {
        const placeholders = subtreeIds.map(() => "?").join(", ");
        const activeRunRows = this.db
          .prepare(
            `SELECT id, runner_id, task_id, pid
             FROM task_runs
             WHERE task_id IN (${placeholders})
               AND status NOT IN ('succeeded', 'failed', 'cancelled', 'lost')`,
          )
          .all(...subtreeIds) as Array<{
          id: string;
          runner_id: string;
          task_id: string;
          pid: number | null;
        }>;

        const cancelRunStmt = this.db.prepare(
          `UPDATE task_runs
           SET status = 'cancelled', pid = NULL, ended_at = ?, last_activity_at = ?, outcome_summary = 'Task cancelled'
           WHERE id = ?`,
        );

        for (const runRow of activeRunRows) {
          cancelRunStmt.run(now, now, runRow.id);
          cancelledRuns.push({
            runId: runRow.id,
            runnerId: runRow.runner_id,
            taskId: runRow.task_id,
            pid: runRow.pid,
          });
        }
      }

      if (cancelledTaskIds.length > 0) {
        const cancelledPlaceholders = cancelledTaskIds.map(() => "?").join(", ");
        const openBlockerRows = this.db
          .prepare(
            `SELECT id FROM blockers
             WHERE task_id IN (${cancelledPlaceholders}) AND status = 'open'`,
          )
          .all(...cancelledTaskIds) as Array<{ id: string }>;
        if (openBlockerRows.length > 0) {
          this.db
            .prepare(
              `UPDATE blockers
               SET status = 'resolved',
                   resolution_note = COALESCE(NULLIF(resolution_note, ''), '任务已取消'),
                   resolved_at = ?
               WHERE task_id IN (${cancelledPlaceholders}) AND status = 'open'`,
            )
            .run(now, ...cancelledTaskIds);
          const refreshedBlockers = this.db
            .prepare(
              `SELECT * FROM blockers
               WHERE id IN (${openBlockerRows.map(() => "?").join(", ")})`,
            )
            .all(...openBlockerRows.map((b) => b.id)) as BlockerRow[];
          closedBlockers.push(...refreshedBlockers.map(mapBlockerRow));
        }

        const pendingGateRows = this.db
          .prepare(
            `SELECT id FROM gates
             WHERE task_id IN (${cancelledPlaceholders}) AND status = 'pending'`,
          )
          .all(...cancelledTaskIds) as Array<{ id: string }>;
        if (pendingGateRows.length > 0) {
          this.db
            .prepare(
              `UPDATE gates
               SET status = 'rejected',
                   response_comment = '任务已取消',
                   decided_at = ?
               WHERE task_id IN (${cancelledPlaceholders}) AND status = 'pending'`,
            )
            .run(now, ...cancelledTaskIds);
          const refreshedGates = this.db
            .prepare(
              `SELECT * FROM gates
               WHERE id IN (${pendingGateRows.map(() => "?").join(", ")})`,
            )
            .all(...pendingGateRows.map((g) => g.id)) as GateRow[];
          closedGates.push(...refreshedGates.map(mapGateRow));
        }
      }

      if (root.parentTaskId) {
        epicRollup = this.processRollupChain(
          root.parentTaskId,
          root.projectId,
          unblockedTaskIds,
          gateSignals,
          rolledUpEpicIds,
        );
      }

      const cancelTs = Date.now();
      for (const cid of cancelledTaskIds) {
        this.syncWorkflowRunStatus(cid, "cancelled", cancelTs);
      }
      for (const epicId of rolledUpEpicIds) {
        const epic = this.getTaskById(epicId);
        if (epic) {
          this.syncWorkflowRunStatus(epic.id, epic.status, cancelTs);
        }
      }
    })();

    for (const cancelled of cancelledRuns) {
      this.revocationSet?.revoke(cancelled.runId);
    }

    for (const signal of gateSignals) {
      this.onEpicNeedsFinalGate?.(signal);
    }

    return {
      task: this.requireTaskById(taskId),
      cancelledTaskIds,
      cancelledRunIds: cancelledRuns.map((r) => r.runId),
      cancelledRuns,
      closedBlockers,
      closedGates,
      epicRollup,
      rolledUpEpicIds,
      finalGateSignals: gateSignals,
      finalGateNotifiedByHook: Boolean(this.onEpicNeedsFinalGate),
    };
  }

  getTaskById(taskId: string): Task | null {
    const row = this.db
      .prepare("SELECT * FROM tasks WHERE id = ? LIMIT 1")
      .get(taskId) as TaskRow | undefined;
    return row ? mapTaskRow(row) : null;
  }

  requireTaskById(taskId: string): Task {
    const row = this.db
      .prepare("SELECT * FROM tasks WHERE id = ? LIMIT 1")
      .get(taskId) as TaskRow | undefined;
    return mapTaskRow(
      assertFound(row, `Task '${taskId}' not found`, "TASK_NOT_FOUND"),
    );
  }

  getRunById(runId: string): TaskRun | null {
    const row = this.db
      .prepare("SELECT * FROM task_runs WHERE id = ? LIMIT 1")
      .get(runId) as TaskRunRow | undefined;
    return row ? mapTaskRunRow(row) : null;
  }

  requireRunById(runId: string): TaskRun {
    const row = this.db
      .prepare("SELECT * FROM task_runs WHERE id = ? LIMIT 1")
      .get(runId) as TaskRunRow | undefined;
    return mapTaskRunRow(
      assertFound(row, `Task run '${runId}' not found`, "RUN_NOT_FOUND"),
    );
  }

  listTasks(
    projectId: string,
    filter: {
      status?: TaskStatus;
      parentTaskId?: string | null;
      includeArchived?: boolean;
      onlyArchived?: boolean;
    } = {},
  ): Task[] {
    const conditions = ["project_id = ?"];
    const params: unknown[] = [projectId];

    if (filter.onlyArchived) {
      conditions.push("archived_at IS NOT NULL");
    } else if (!filter.includeArchived) {
      conditions.push("archived_at IS NULL");
    }

    if (filter.status !== undefined) {
      conditions.push("status = ?");
      params.push(filter.status);
    }
    if (filter.parentTaskId === null) {
      conditions.push("parent_task_id IS NULL");
    } else if (filter.parentTaskId !== undefined) {
      conditions.push("parent_task_id = ?");
      params.push(filter.parentTaskId);
    }

    const rows = this.db
      .prepare(
        `SELECT * FROM tasks WHERE ${conditions.join(" AND ")} ORDER BY created_at ASC, id ASC`,
      )
      .all(...params) as TaskRow[];
    return rows.map(mapTaskRow);
  }

  archiveTask(
    taskId: string,
    options?: { mode?: "archive" | "permanent"; reason?: string },
  ): {
    mode: "archive" | "permanent";
    taskId: string;
    projectId: string;
    archivedAt: number | null;
    alreadyArchived: boolean;
    cancelled: CancelTaskResult | null;
  } {
    const task = this.requireTaskById(taskId);
    const archiveRow = this.db
      .prepare("SELECT archived_at FROM tasks WHERE id = ? LIMIT 1")
      .get(taskId) as { archived_at: number | null } | undefined;
    const existingArchivedAt = archiveRow?.archived_at ?? null;
    const mode = options?.mode ?? "archive";
    const reason = options?.reason?.trim() || null;

    let cancelled: CancelTaskResult | null = null;
    if (task.status !== "done" && task.status !== "cancelled") {
      cancelled = this.cancelTask(taskId);
    }

    const now = Date.now();
    if (mode === "permanent") {
      this.db.prepare("DELETE FROM tasks WHERE id = ?").run(taskId);
      return {
        mode: "permanent",
        taskId,
        projectId: task.projectId,
        archivedAt: null,
        alreadyArchived: false,
        cancelled,
      };
    }

    const persistedArchivedAt = existingArchivedAt ?? now;
    this.db
      .prepare(
        `UPDATE tasks
         SET archived_at = COALESCE(archived_at, ?),
             archived_reason = COALESCE(?, archived_reason),
             updated_at = ?
         WHERE id = ?`,
      )
      .run(persistedArchivedAt, reason, now, taskId);
    return {
      mode: "archive",
      taskId,
      projectId: task.projectId,
      archivedAt: persistedArchivedAt,
      alreadyArchived: existingArchivedAt !== null,
      cancelled,
    };
  }

  restoreTask(taskId: string): Task {
    const existing = this.requireTaskById(taskId);
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE tasks
         SET archived_at = NULL, archived_reason = NULL, updated_at = ?
         WHERE id = ?`,
      )
      .run(now, existing.id);
    return this.requireTaskById(existing.id);
  }

  listSubtasks(parentTaskId: string, status?: TaskStatus): Task[] {
    if (status) {
      const rows = this.db
        .prepare(
          "SELECT * FROM tasks WHERE parent_task_id = ? AND status = ? ORDER BY created_at ASC, id ASC",
        )
        .all(parentTaskId, status) as TaskRow[];
      return rows.map(mapTaskRow);
    }

    const rows = this.db
      .prepare(
        "SELECT * FROM tasks WHERE parent_task_id = ? ORDER BY created_at ASC, id ASC",
      )
      .all(parentTaskId) as TaskRow[];
    return rows.map(mapTaskRow);
  }

  /** 校验运行实例为未完结且未被接替的 execution Run 并返回对应 Task */
  private requireActiveExecutionRun(runId: string): {
    run: TaskRun;
    task: Task;
  } {
    const run = this.requireRunById(runId);
    if (run.runKind !== "execution") {
      throw new ServiceError(
        `Run '${runId}' has runKind '${run.runKind}' and cannot transition task '${run.taskId}'`,
        409,
        "INVALID_RUN_KIND",
      );
    }
    if (TERMINAL_RUN_STATUSES.has(run.status)) {
      throw new ServiceError(
        `Run '${runId}' is already in terminal status '${run.status}'`,
        409,
        "RUN_ALREADY_TERMINAL",
      );
    }

    const task = this.requireTaskById(run.taskId);
    if (this.isExecutionRunSuperseded(task, run)) {
      throw new ServiceError(
        `Run '${runId}' has been superseded by a newer execution run on task '${task.id}'`,
        409,
        "RUN_SUPERSEDED",
      );
    }

    return { run, task };
  }

  /** 判断指定 execution Run 是否已被同一任务的更新运行实例接替 */
  isExecutionRunSuperseded(task: Task, run: TaskRun): boolean {
    if (task.activeRunId !== null && task.activeRunId !== run.id) {
      return true;
    }
    const newerRow = this.db
      .prepare(
        `SELECT 1 FROM task_runs
         WHERE task_id = ? AND run_kind = 'execution' AND attempt_no > ?
         LIMIT 1`,
      )
      .get(task.id, run.attemptNo);
    return newerRow !== undefined;
  }

  private processRollupChain(
    targetParentId: string,
    projectId: string,
    unblockedTaskIds: string[],
    gateSignals: EpicFinalGateSignal[],
    rolledUpEpicIds: string[],
  ): EpicRollupResult {
    const immediate = this.dagService.checkEpicRollup(targetParentId);

    if (immediate.action === "create_final_gate") {
      this.appendUnique(rolledUpEpicIds, [targetParentId]);
      const epicTask = this.requireTaskById(targetParentId);
      gateSignals.push({
        projectId,
        epicTask,
        childIds: immediate.childIds,
      });
      return immediate;
    }

    if (immediate.action === "auto_done") {
      this.appendUnique(rolledUpEpicIds, [targetParentId]);
      this.appendUnique(
        unblockedTaskIds,
        this.dagService.evaluateReadyTasks(projectId),
      );
      const parentTask = this.requireTaskById(targetParentId);
      if (parentTask.parentTaskId) {
        this.processRollupChain(
          parentTask.parentTaskId,
          projectId,
          unblockedTaskIds,
          gateSignals,
          rolledUpEpicIds,
        );
      }
    }

    return immediate;
  }

  private appendUnique(target: string[], additions: string[]): void {
    const seen = new Set(target);
    for (const id of additions) {
      if (!seen.has(id)) {
        seen.add(id);
        target.push(id);
      }
    }
  }

  private collectSubtreeTaskIds(rootTaskId: string): string[] {
    const result: string[] = [];
    const queue: string[] = [rootTaskId];
    const visited = new Set<string>();
    const childStmt = this.db.prepare(
      "SELECT id FROM tasks WHERE parent_task_id = ? ORDER BY created_at ASC, id ASC",
    );

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (visited.has(current)) {
        continue;
      }
      visited.add(current);
      result.push(current);

      const children = childStmt.all(current) as Array<{ id: string }>;
      for (const child of children) {
        if (!visited.has(child.id)) {
          queue.push(child.id);
        }
      }
    }

    return result;
  }

  private canMemberCreateTask(projectId: string, memberId: string): boolean {
    const pm = this.db
      .prepare(
        "SELECT 1 FROM project_members WHERE project_id = ? AND member_id = ? LIMIT 1",
      )
      .get(projectId, memberId);

    if (pm) {
      const effective = this.memberService.resolveEffectiveMemberConfig(
        projectId,
        memberId,
      );
      return effective.enabled && effective.permissions.canCreateTask;
    }

    const row = this.db
      .prepare(
        `SELECT m.is_active, rp.permissions_json
         FROM members m
         INNER JOIN role_profiles rp ON rp.id = m.role_profile_id
         WHERE m.id = ? LIMIT 1`,
      )
      .get(memberId) as
      | { is_active: number; permissions_json: string }
      | undefined;

    const found = assertFound(
      row,
      `Member '${memberId}' not found`,
      "MEMBER_NOT_FOUND",
    );
    if (found.is_active !== 1) {
      return false;
    }
    const permissions = RolePermissionsSchema.parse(
      parseJson<Record<string, unknown>>(found.permissions_json, {}),
    );
    return permissions.canCreateTask;
  }

  private resolveProjectAssigneeByRole(
    projectId: string,
    roleSlug: string,
  ): string | null {
    const role = this.memberService.getRoleProfileBySlug(roleSlug);
    if (!role) {
      throw new ServiceError(
        `Role profile '${roleSlug}' not found`,
        404,
        "ROLE_PROFILE_NOT_FOUND",
      );
    }

    const row = this.db
      .prepare(
        `SELECT m.id
         FROM project_members pm
         INNER JOIN members m ON m.id = pm.member_id
         INNER JOIN role_profiles rp ON rp.id = COALESCE(pm.role_override_id, m.role_profile_id)
         WHERE pm.project_id = ?
           AND pm.enabled = 1
           AND m.is_active = 1
           AND rp.slug = ?
         ORDER BY (m.kind = 'agent') DESC, m.id ASC
         LIMIT 1`,
      )
      .get(projectId, roleSlug) as { id: string } | undefined;

    return row?.id ?? null;
  }

  private verifyArtifactsBelongToProject(
    artifactIds: string[],
    projectId: string,
  ): void {
    const stmt = this.db.prepare(
      "SELECT id, project_id FROM artifacts WHERE id = ? LIMIT 1",
    );
    for (const artifactId of artifactIds) {
      const row = stmt.get(artifactId) as
        | { id: string; project_id: string }
        | undefined;
      const found = assertFound(
        row,
        `Artifact '${artifactId}' not found`,
        "ARTIFACT_NOT_FOUND",
      );
      if (found.project_id !== projectId) {
        throw new ServiceError(
          `Artifact '${artifactId}' belongs to a different project`,
          403,
          "CROSS_PROJECT_FORBIDDEN",
        );
      }
    }
  }

  /** 根据 Epic 终结状态同步关联的 workflow_runs 状态 */
  syncWorkflowRunStatus(
    epicTaskId: string,
    epicStatus: TaskStatus | undefined,
    now = Date.now(),
  ): void {
    if (!epicStatus) {
      return;
    }
    const wfStatus =
      epicStatus === "done"
        ? "completed"
        : epicStatus === "cancelled"
          ? "cancelled"
          : epicStatus === "blocked"
            ? "failed"
            : null;
    if (!wfStatus) {
      return;
    }
    this.db
      .prepare(
        "UPDATE workflow_runs SET status = ?, updated_at = ? WHERE epic_task_id = ?",
      )
      .run(wfStatus, now, epicTaskId);
  }

  /** 按项目或全局查询所有含会话/执行记录的协同聊天列表 */
  listGlobalChats(projectId?: string) {
    if (projectId !== undefined) {
      const exists = this.db
        .prepare("SELECT 1 FROM projects WHERE id = ? LIMIT 1")
        .get(projectId);
      assertFound(exists, `Project '${projectId}' not found`, "PROJECT_NOT_FOUND");
    }

    interface GlobalChatRow {
      task_id: string;
      task_rowid: number;
      project_id: string;
      task_title: string;
      task_status: string;
      task_type: string;
      task_priority: string;
      progress_pct: number;
      status_summary: string;
      assignee_member_id: string | null;
      active_run_id: string | null;
      task_created_at: number;
      task_updated_at: number;
      project_name: string;
      project_slug: string;
      project_priority: number;
      project_status: string;
      conversation_id: string | null;
      assignee_display_name: string | null;
      assignee_role_slug: string | null;
      assignee_default_agent_id: string | null;
      assignee_agent_override_json: string | null;
      latest_run_id: string | null;
      latest_run_status: string | null;
      latest_run_kind: string | null;
      latest_run_runner_id: string | null;
      latest_run_agent_id: string | null;
      latest_run_external_session_id: string | null;
      latest_run_started_at: number | null;
      latest_run_last_activity_at: number | null;
      latest_run_ended_at: number | null;
      last_msg_id: string | null;
      last_msg_sender_kind: string | null;
      last_msg_msg_type: string | null;
      last_msg_body_md: string | null;
      last_msg_created_at: number | null;
    }

    const sql = `
      WITH candidate_tasks AS (
        SELECT
          t.id AS task_id,
          t.rowid AS task_rowid,
          t.project_id,
          t.title AS task_title,
          t.status AS task_status,
          t.task_type,
          t.priority AS task_priority,
          t.progress_pct,
          t.status_summary,
          t.assignee_member_id,
          t.active_run_id,
          t.created_at AS task_created_at,
          t.updated_at AS task_updated_at,
          p.name AS project_name,
          p.slug AS project_slug,
          p.priority AS project_priority,
          p.status AS project_status,
          c.id AS conversation_id
        FROM tasks t
        INNER JOIN projects p ON p.id = t.project_id
        LEFT JOIN conversations c ON c.task_id = t.id AND c.kind = 'task_session'
        WHERE (
          c.id IS NOT NULL
          OR EXISTS (SELECT 1 FROM task_runs tr WHERE tr.task_id = t.id)
        )
        ${projectId !== undefined ? "AND t.project_id = ?" : ""}
      ),
      ranked_runs AS (
        SELECT
          tr.id,
          tr.task_id,
          tr.status,
          tr.run_kind,
          tr.runner_id,
          tr.agent_id,
          tr.external_session_id,
          tr.started_at,
          tr.last_activity_at,
          tr.ended_at,
          ROW_NUMBER() OVER (
            PARTITION BY tr.task_id
            ORDER BY (tr.id = COALESCE(ct.active_run_id, '')) DESC,
                     tr.last_activity_at DESC,
                     tr.started_at DESC,
                     tr.rowid DESC
          ) AS rn
        FROM task_runs tr
        INNER JOIN candidate_tasks ct ON ct.task_id = tr.task_id
      ),
      ranked_messages AS (
        SELECT
          msg.id,
          msg.conversation_id,
          msg.sender_kind,
          msg.msg_type,
          msg.body_md,
          msg.created_at,
          ROW_NUMBER() OVER (
            PARTITION BY msg.conversation_id
            ORDER BY msg.created_at DESC, msg.rowid DESC
          ) AS rn
        FROM messages msg
        INNER JOIN candidate_tasks ct ON ct.conversation_id = msg.conversation_id
      )
      SELECT
        ct.*,
        m.display_name AS assignee_display_name,
        rp.slug AS assignee_role_slug,
        rp.default_agent_id AS assignee_default_agent_id,
        m.agent_override_json AS assignee_agent_override_json,
        lr.id AS latest_run_id,
        lr.status AS latest_run_status,
        lr.run_kind AS latest_run_kind,
        lr.runner_id AS latest_run_runner_id,
        lr.agent_id AS latest_run_agent_id,
        lr.external_session_id AS latest_run_external_session_id,
        lr.started_at AS latest_run_started_at,
        lr.last_activity_at AS latest_run_last_activity_at,
        lr.ended_at AS latest_run_ended_at,
        lm.id AS last_msg_id,
        lm.sender_kind AS last_msg_sender_kind,
        lm.msg_type AS last_msg_msg_type,
        lm.body_md AS last_msg_body_md,
        lm.created_at AS last_msg_created_at
      FROM candidate_tasks ct
      LEFT JOIN members m ON m.id = ct.assignee_member_id
      LEFT JOIN project_members pm ON pm.project_id = ct.project_id AND pm.member_id = m.id
      LEFT JOIN role_profiles rp ON rp.id = COALESCE(pm.role_override_id, m.role_profile_id)
      LEFT JOIN ranked_runs lr ON lr.task_id = ct.task_id AND lr.rn = 1
      LEFT JOIN ranked_messages lm ON lm.conversation_id = ct.conversation_id AND lm.rn = 1
    `;

    const rows = (
      projectId !== undefined
        ? this.db.prepare(sql).all(projectId)
        : this.db.prepare(sql).all()
    ) as GlobalChatRow[];

    const itemsWithActivity = rows.map((row) => {
      let assignee: {
        id: string;
        displayName: string;
        roleSlug: string;
        agentId: string;
      } | null = null;
      if (
        row.assignee_member_id &&
        row.assignee_display_name !== null &&
        row.assignee_role_slug !== null &&
        row.assignee_default_agent_id !== null
      ) {
        const override = parseJson<{ agentId?: string }>(
          row.assignee_agent_override_json ?? "{}",
          {},
        );
        assignee = {
          id: row.assignee_member_id,
          displayName: row.assignee_display_name,
          roleSlug: row.assignee_role_slug,
          agentId:
            typeof override.agentId === "string" && override.agentId.trim()
              ? override.agentId.trim()
              : row.assignee_default_agent_id,
        };
      }

      const latestRun =
        row.latest_run_id !== null &&
        row.latest_run_status !== null &&
        row.latest_run_kind !== null &&
        row.latest_run_runner_id !== null &&
        row.latest_run_agent_id !== null &&
        row.latest_run_started_at !== null
          ? {
              id: row.latest_run_id,
              status: RunStatusSchema.parse(row.latest_run_status),
              runKind: RunKindSchema.parse(row.latest_run_kind),
              runnerId: row.latest_run_runner_id,
              agentId: row.latest_run_agent_id,
              externalSessionId: row.latest_run_external_session_id,
              startedAt: row.latest_run_started_at,
              endedAt: row.latest_run_ended_at,
            }
          : null;

      const lastMessage =
        row.last_msg_id !== null &&
        row.last_msg_sender_kind !== null &&
        row.last_msg_msg_type !== null &&
        row.last_msg_body_md !== null &&
        row.last_msg_created_at !== null
          ? {
              id: row.last_msg_id,
              senderKind: SenderKindSchema.parse(row.last_msg_sender_kind),
              msgType: MessageTypeSchema.parse(row.last_msg_msg_type),
              bodyMd: row.last_msg_body_md,
              createdAt: row.last_msg_created_at,
            }
          : null;

      const activityTs = Math.max(
        lastMessage?.createdAt ?? 0,
        row.latest_run_last_activity_at ?? 0,
        row.latest_run_ended_at ?? 0,
        row.latest_run_started_at ?? 0,
        row.task_updated_at,
        row.task_created_at,
      );

      return {
        activityTs,
        taskUpdatedAt: row.task_updated_at,
        taskCreatedAt: row.task_created_at,
        taskRowId: row.task_rowid,
        item: {
          conversationId: row.conversation_id,
          project: {
            id: row.project_id,
            name: row.project_name,
            slug: row.project_slug,
            priority: row.project_priority,
            status: ProjectStatusSchema.parse(row.project_status),
          },
          task: {
            id: row.task_id,
            title: row.task_title,
            status: TaskStatusSchema.parse(row.task_status),
            taskType: TaskTypeSchema.parse(row.task_type),
            priority: TaskPrioritySchema.parse(row.task_priority),
            progressPct: row.progress_pct,
            statusSummary: row.status_summary,
            assigneeMemberId: row.assignee_member_id,
          },
          assignee,
          latestRun,
          lastMessage,
        },
      };
    });

    itemsWithActivity.sort((a, b) => {
      if (b.activityTs !== a.activityTs) {
        return b.activityTs - a.activityTs;
      }
      if (b.taskUpdatedAt !== a.taskUpdatedAt) {
        return b.taskUpdatedAt - a.taskUpdatedAt;
      }
      if (b.taskCreatedAt !== a.taskCreatedAt) {
        return b.taskCreatedAt - a.taskCreatedAt;
      }
      if (b.taskRowId !== a.taskRowId) {
        return b.taskRowId - a.taskRowId;
      }
      return a.item.task.id.localeCompare(b.item.task.id);
    });

    return itemsWithActivity.map((entry) => entry.item);
  }

  /** 按尝试顺序查询指定任务的全部运行实例 */
  listRunsForTask(taskId: string): TaskRun[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM task_runs WHERE task_id = ? ORDER BY attempt_no ASC, started_at ASC",
      )
      .all(taskId) as TaskRunRow[];
    return rows.map(mapTaskRunRow);
  }

  /** 查找指定任务与成员当前活跃的追问（consultation）运行实例 */
  findActiveConsultationRun(taskId: string, memberId: string): TaskRun | null {
    const row = this.db
      .prepare(
        `SELECT *
         FROM task_runs
         WHERE task_id = ?
           AND run_kind = 'consultation'
           AND status IN ('starting', 'running')
           AND member_id = ?
         ORDER BY last_activity_at DESC, started_at DESC, rowid DESC
         LIMIT 1`,
      )
      .get(taskId, memberId) as TaskRunRow | undefined;
    return row ? mapTaskRunRow(row) : null;
  }

  /** 查找截止时间后可复用 external_session_id 的最近执行实例 */
  findRecentResumableExecutionRun(taskId: string, cutoffMs: number): TaskRun | null {
    const row = this.db
      .prepare(
        `SELECT *
         FROM task_runs
         WHERE task_id = ?
           AND run_kind = 'execution'
           AND status IN ('succeeded', 'failed', 'cancelled', 'lost')
           AND external_session_id IS NOT NULL
           AND external_session_id != ''
           AND COALESCE(ended_at, last_activity_at, started_at) >= ?
         ORDER BY (status = 'succeeded') DESC,
                  COALESCE(ended_at, last_activity_at, started_at) DESC,
                  attempt_no DESC,
                  started_at DESC
         LIMIT 1`,
      )
      .get(taskId, cutoffMs) as TaskRunRow | undefined;
    return row ? mapTaskRunRow(row) : null;
  }

  /** 读取项目与指定 Runner 已启用的本地工作区绑定路径 */
  findEnabledRunnerProjectBindingPath(
    projectId: string,
    runnerId: string,
  ): string | null {
    const row = this.db
      .prepare(
        `SELECT local_path
         FROM runner_project_bindings
         WHERE project_id = ? AND runner_id = ? AND enabled = 1
         LIMIT 1`,
      )
      .get(projectId, runnerId) as { local_path: string } | undefined;
    return row?.local_path ?? null;
  }

  /** 在单事务内校验 Runner 并发槽并创建追问 consultation run */
  createConsultationRunIfSlotAvailable(params: {
    projectId: string;
    taskId: string;
    memberId: string;
    runnerId: string;
    adapterType: string;
    maxConcurrentRuns: number;
    agentId: string;
    externalSessionId: string;
    syncedSkillHashes: Record<string, string>;
    nowMs: number;
  }): TaskRun | null {
    const consultRunId = crypto.randomUUID();
    return this.db.transaction(() => {
      const activeCountRow = this.db
        .prepare(
          `SELECT COUNT(*) AS count
           FROM task_runs
           WHERE runner_id = ? AND status IN ('starting', 'running')`,
        )
        .get(params.runnerId) as { count: number };

      if (activeCountRow.count >= params.maxConcurrentRuns) {
        return null;
      }

      const attemptRow = this.db
        .prepare(
          `SELECT COALESCE(MAX(attempt_no), 0) + 1 AS next_attempt
           FROM task_runs
           WHERE task_id = ? AND run_kind = 'consultation'`,
        )
        .get(params.taskId) as { next_attempt: number };

      this.db
        .prepare(
          `INSERT INTO task_runs (
             id, project_id, task_id, member_id, attempt_no, run_kind,
             runner_id, adapter_type, agent_id, external_session_id, pid,
             branch_name, base_commit_sha, head_commit_sha, worktree_path,
             adapter_state_json, synced_skill_hashes_json, status,
             started_at, last_activity_at, ended_at, outcome_summary
           )
           VALUES (?, ?, ?, ?, ?, 'consultation', ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, '{}', ?, 'starting', ?, ?, NULL, NULL)`,
        )
        .run(
          consultRunId,
          params.projectId,
          params.taskId,
          params.memberId,
          attemptRow.next_attempt,
          params.runnerId,
          params.adapterType,
          params.agentId,
          params.externalSessionId,
          stringifyJson(params.syncedSkillHashes),
          params.nowMs,
          params.nowMs,
        );

      return this.requireRunById(consultRunId);
    })();
  }

  /** 按 ID 删除尚未成功下发给 Runner 的临时运行记录 */
  deleteRunById(runId: string): void {
    this.db.prepare("DELETE FROM task_runs WHERE id = ?").run(runId);
  }
}

function parsedDoneOrSame(status: TaskStatus | undefined): TaskStatus | undefined {
  return status;
}
