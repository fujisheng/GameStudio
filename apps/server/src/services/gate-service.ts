import crypto from "node:crypto";
import type Database from "better-sqlite3";
import { z } from "zod";
import {
  GateOnApproveSchema,
  GateStatusSchema,
  GateTypeSchema,
  assertTaskTransition,
  type Blocker,
  type Gate,
  type GateOnApprove,
  type GateStatus,
  type GateType,
  type Task,
  type TaskPriority,
  type TaskStatus,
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
import type { LockService } from "./lock-service.js";
import {
  TERMINAL_RUN_STATUSES,
  TaskService,
  collectChildArtifactIdsForEpic,
  mapBlockerRow,
  mapGateRow,
  type BlockerRow,
  type GateRow,
} from "./task-service.js";

const RequestGateInputSchema = z.object({
  projectId: z.string().min(1).optional(),
  taskId: z.string().min(1).optional(),
  runId: z.string().min(1).nullable().optional(),
  gateType: GateTypeSchema,
  onApprove: GateOnApproveSchema,
  title: z.string().trim().min(1),
  summaryMd: z.string().default(""),
  artifactIds: z.array(z.string().min(1)).default([]),
  reviewerMemberId: z.string().min(1).nullable().optional(),
  interactiveSchema: z.record(z.unknown()).nullable().optional(),
});

const GateDecisionSchema = z.enum(["approved", "changes_requested", "rejected"]);
export type GateDecision = z.infer<typeof GateDecisionSchema>;

export interface RequestGateInput {
  projectId?: string;
  taskId?: string;
  runId?: string | null;
  gateType: GateType;
  onApprove: GateOnApprove;
  title: string;
  summaryMd?: string;
  artifactIds?: string[];
  reviewerMemberId?: string | null;
  interactiveSchema?: Record<string, unknown> | null;
}

export interface GateDecisionResult {
  gate: Gate;
  task: Task;
  wakeRunId: string | null;
  responsePayload: Record<string, unknown> | null;
  responseComment: string | null;
  externalSessionId: string | null;
  feedback: {
    comment: string | null;
    responsePayload: Record<string, unknown> | null;
  } | null;
  unblockedTaskIds: string[];
  epicRollup: EpicRollupResult;
  rolledUpEpicIds: string[];
  createdFinalGate: Gate | null;
  finalGateNotifiedByHook: boolean;
  blocker: Blocker | null;
}

export interface GateInboxItem extends Gate {
  projectName: string;
  projectSlug: string;
  taskTitle: string;
  taskPriority: TaskPriority;
  taskStatus: TaskStatus;
}

export interface GateServiceOptions {
  taskService?: TaskService;
  dagService?: DagService;
  lockService?: LockService;
  revocationSet?: TaskTokenRevocationSet;
  onEpicNeedsFinalGate?: (info: {
    projectId: string;
    epicTask: Task;
    childIds: string[];
    gate: Gate;
  }) => void;
}

interface GateInboxRow extends GateRow {
  project_name: string;
  project_slug: string;
  task_title: string;
  task_priority: TaskPriority;
  task_status: TaskStatus;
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

function normalizeResponsePayload(
  raw: Record<string, unknown> | string | null | undefined,
): Record<string, unknown> | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) {
      return null;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new ServiceError(
        "responsePayload must be valid JSON object",
        400,
        "INVALID_RESPONSE_PAYLOAD",
      );
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new ServiceError(
        "responsePayload must be a JSON object",
        400,
        "INVALID_RESPONSE_PAYLOAD",
      );
    }
    return parsed as Record<string, unknown>;
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new ServiceError(
      "responsePayload must be a JSON object",
      400,
      "INVALID_RESPONSE_PAYLOAD",
    );
  }
  return raw;
}

/** 双向审批闸门（complete_task / resume_task）、产物固定与跨项目审批收件箱服务 */
export class GateService {
  private readonly taskService: TaskService;
  private readonly dagService: DagService;
  private readonly lockService?: LockService;
  private readonly revocationSet?: TaskTokenRevocationSet;
  private readonly onEpicNeedsFinalGate?: GateServiceOptions["onEpicNeedsFinalGate"];

  constructor(
    private readonly db: Database.Database,
    options: GateServiceOptions = {},
  ) {
    this.dagService = options.dagService ?? new DagService(db);
    this.taskService =
      options.taskService ?? new TaskService(db, { dagService: this.dagService });
    this.lockService = options.lockService;
    this.revocationSet = options.revocationSet;
    this.onEpicNeedsFinalGate = options.onEpicNeedsFinalGate;
  }

  get hasEpicFinalGateHook(): boolean {
    return Boolean(this.onEpicNeedsFinalGate);
  }

  /** 发起审批闸门并将任务置为 in_review、关联 Run 挂起为 paused_gate */
  requestGate(input: RequestGateInput): Gate {
    const data = parseWithSchema(
      RequestGateInputSchema,
      input,
      "INVALID_GATE_INPUT",
    );

    let run = data.runId ? this.taskService.requireRunById(data.runId) : null;
    const taskId = data.taskId ?? run?.taskId;
    if (!taskId) {
      throw new ServiceError(
        "Either taskId or runId is required to request a gate",
        400,
        "INVALID_GATE_INPUT",
      );
    }

    const task = this.taskService.requireTaskById(taskId);
    if (data.runId === undefined && task.activeRunId) {
      const activeRun = this.taskService.getRunById(task.activeRunId);
      if (activeRun && !TERMINAL_RUN_STATUSES.has(activeRun.status)) {
        run = activeRun;
      }
    }
    const projectId = data.projectId ?? run?.projectId ?? task.projectId;

    ensureRowExists(
      this.db,
      "projects",
      projectId,
      `Project '${projectId}' not found`,
      "PROJECT_NOT_FOUND",
    );
    if (task.projectId !== projectId) {
      throw new ServiceError(
        `Task '${task.id}' belongs to a different project`,
        403,
        "CROSS_PROJECT_FORBIDDEN",
      );
    }

    if (run) {
      if (run.projectId !== projectId) {
        throw new ServiceError(
          `Run '${run.id}' belongs to a different project`,
          403,
          "CROSS_PROJECT_FORBIDDEN",
        );
      }
      if (run.taskId !== task.id) {
        throw new ServiceError(
          `Run '${run.id}' does not belong to task '${task.id}'`,
          400,
          "RUN_TASK_MISMATCH",
        );
      }
      if (TERMINAL_RUN_STATUSES.has(run.status)) {
        throw new ServiceError(
          `Run '${run.id}' is already in terminal status '${run.status}'`,
          409,
          "RUN_ALREADY_TERMINAL",
        );
      }
      if (
        run.runKind === "execution" &&
        this.taskService.isExecutionRunSuperseded(task, run)
      ) {
        throw new ServiceError(
          `Run '${run.id}' has been superseded by a newer execution run on task '${task.id}'`,
          409,
          "RUN_SUPERSEDED",
        );
      }
    }

    const reviewerMemberId =
      data.reviewerMemberId !== undefined
        ? data.reviewerMemberId
        : task.reviewerMemberId;
    if (reviewerMemberId) {
      ensureRowExists(
        this.db,
        "members",
        reviewerMemberId,
        `Member '${reviewerMemberId}' not found`,
        "MEMBER_NOT_FOUND",
      );
    }

    if (data.artifactIds.length > 0) {
      this.verifyArtifactsBelongToProject(data.artifactIds, projectId);
    }

    const gateId = crypto.randomUUID();
    const now = Date.now();

    this.db.transaction(() => {
      const freshTask = this.taskService.requireTaskById(task.id);
      if (freshTask.status !== "in_review") {
        assertTransitionOrConflict(freshTask.status, "in_review");
      }

      const nextActiveRunId =
        freshTask.activeRunId === null && run && run.runKind === "execution"
          ? run.id
          : freshTask.activeRunId;

      this.db
        .prepare(
          `UPDATE tasks
           SET status = 'in_review', active_run_id = ?, status_summary = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(nextActiveRunId, data.title, now, freshTask.id);

      if (run) {
        this.db
          .prepare(
            `UPDATE task_runs
             SET status = 'paused_gate', pid = NULL, last_activity_at = ?
             WHERE id = ? AND status NOT IN ('succeeded', 'failed', 'cancelled', 'lost')`,
          )
          .run(now, run.id);
      }

      this.insertGateRow({
        id: gateId,
        projectId,
        taskId: freshTask.id,
        runId: run?.id ?? null,
        gateType: data.gateType,
        onApprove: data.onApprove,
        title: data.title,
        summaryMd: data.summaryMd,
        reviewerMemberId,
        artifactIds: data.artifactIds,
        interactiveSchema: data.interactiveSchema ?? null,
        now,
      });
    })();

    return this.requireGateById(gateId);
  }

  /**
   * 裁决审批闸门：
   * - approved + complete_task：固定产物、Task->done、Run->succeeded、释放锁、推进 DAG 与父级 Epic 汇总
   * - approved + resume_task：固定产物、Task->in_progress、Run->running，返回 wakeRunId 与 responsePayload
   * - changes_requested：Task->changes_requested 并结束暂停 Run，返回反馈与 externalSessionId 以便唤醒修改
   * - rejected：Task->blocked（符合 in_review 合法跃迁）、结束 Run、释放锁并生成人类裁决卡点
   */
  decideGate(
    gateId: string,
    decision: GateDecision,
    comment?: string,
    payloadJson?: Record<string, unknown> | string | null,
  ): GateDecisionResult {
    const parsedDecision = parseWithSchema(
      GateDecisionSchema,
      decision,
      "INVALID_GATE_DECISION",
    );
    const responsePayload = normalizeResponsePayload(payloadJson);
    const responseComment =
      comment !== undefined && comment !== null ? comment.trim() : null;
    const now = Date.now();

    let wakeRunId: string | null = null;
    let externalSessionId: string | null = null;
    let feedback: GateDecisionResult["feedback"] = null;
    const unblockedTaskIds: string[] = [];
    const rolledUpEpicIds: string[] = [];
    let epicRollup: EpicRollupResult = { action: "none", childIds: [] };
    let createdFinalGate: Gate | null = null;
    let createdBlocker: Blocker | null = null;
    let runIdToRevoke: string | null = null;
    const epicGateSignals: Array<{
      projectId: string;
      epicTask: Task;
      childIds: string[];
      gate: Gate;
    }> = [];

    const taskId = this.db.transaction((): string => {
      const gate = this.requireGateById(gateId);
      if (gate.status !== "pending") {
        throw new ServiceError(
          `Gate '${gateId}' is already decided ('${gate.status}')`,
          409,
          "GATE_ALREADY_DECIDED",
        );
      }

      const task = this.taskService.requireTaskById(gate.taskId);
      if (task.status === "done" || task.status === "cancelled") {
        throw new ServiceError(
          `Cannot decide gate '${gateId}' because task '${task.id}' is already '${task.status}'`,
          409,
          "INVALID_TASK_STATE",
        );
      }
      const targetRunId = gate.runId ?? task.activeRunId;
      const run = targetRunId ? this.taskService.getRunById(targetRunId) : null;
      externalSessionId = run?.externalSessionId ?? null;

      this.db
        .prepare(
          `UPDATE gates
           SET status = ?,
               response_comment = ?,
               response_payload_json = ?,
               decided_at = ?
           WHERE id = ?`,
        )
        .run(
          parsedDecision,
          responseComment,
          responsePayload ? stringifyJson(responsePayload) : null,
          now,
          gate.id,
        );

      if (parsedDecision === "approved") {
        this.pinArtifacts(gate.artifactIds);

        if (gate.onApprove === "complete_task") {
          assertTransitionOrConflict(task.status, "done");
          this.db
            .prepare(
              `UPDATE tasks
               SET status = 'done',
                   progress_pct = 100,
                   active_run_id = NULL,
                   status_summary = ?,
                   updated_at = ?
               WHERE id = ?`,
            )
            .run(responseComment || gate.title, now, task.id);

          if (targetRunId) {
            this.db
              .prepare(
                `UPDATE task_runs
                 SET status = 'succeeded',
                     pid = NULL,
                     ended_at = ?,
                     last_activity_at = ?,
                     outcome_summary = ?
                 WHERE id = ? AND status NOT IN ('succeeded', 'failed', 'cancelled', 'lost')`,
              )
              .run(now, now, responseComment || gate.title, targetRunId);
            this.lockService?.releaseLocksForRun(targetRunId, now);
            runIdToRevoke = targetRunId;
          }

          this.appendUnique(
            unblockedTaskIds,
            this.dagService.evaluateReadyTasks(gate.projectId),
          );

          if (task.parentTaskId) {
            const rollupOutcome = this.processRollupChain(
              task.parentTaskId,
              gate.projectId,
              unblockedTaskIds,
              epicGateSignals,
              rolledUpEpicIds,
              now,
            );
            epicRollup = rollupOutcome.immediate;
            createdFinalGate = rollupOutcome.createdFinalGate;
          }

          this.taskService.syncWorkflowRunStatus(task.id, "done", now);
          for (const epicId of rolledUpEpicIds) {
            const epic = this.taskService.getTaskById(epicId);
            if (epic) {
              this.taskService.syncWorkflowRunStatus(epic.id, epic.status, now);
            }
          }
        } else {
          // onApprove === 'resume_task'
          assertTransitionOrConflict(task.status, "in_progress");
          this.db
            .prepare(
              `UPDATE tasks
               SET status = 'in_progress',
                   status_summary = ?,
                   updated_at = ?
               WHERE id = ?`,
            )
            .run(responseComment || gate.title, now, task.id);

          if (targetRunId && run && !TERMINAL_RUN_STATUSES.has(run.status)) {
            const runnerRow = this.db
              .prepare("SELECT status FROM runners WHERE id = ? LIMIT 1")
              .get(run.runnerId) as { status: string } | undefined;

            if (runnerRow?.status === "online") {
              this.db
                .prepare(
                  `UPDATE task_runs
                   SET status = 'running', last_activity_at = ?
                   WHERE id = ?`,
                )
                .run(now, targetRunId);
            } else {
              // Runner 离线时维持 paused_gate，待重连投递唤醒后再切回 running
              this.db
                .prepare(
                  `UPDATE task_runs
                   SET last_activity_at = ?
                   WHERE id = ?`,
                )
                .run(now, targetRunId);
            }
            wakeRunId = targetRunId;
          }
        }
      } else if (parsedDecision === "changes_requested") {
        assertTransitionOrConflict(task.status, "changes_requested");
        this.db
          .prepare(
            `UPDATE tasks
             SET status = 'changes_requested',
                 active_run_id = NULL,
                 status_summary = ?,
                 updated_at = ?
             WHERE id = ?`,
          )
          .run(responseComment || "Changes requested at gate", now, task.id);

        if (targetRunId) {
          this.db
            .prepare(
              `UPDATE task_runs
               SET status = 'succeeded',
                   pid = NULL,
                   ended_at = ?,
                   last_activity_at = ?,
                   outcome_summary = ?
               WHERE id = ? AND status NOT IN ('succeeded', 'failed', 'cancelled', 'lost')`,
            )
            .run(
              now,
              now,
              responseComment || "Changes requested at review gate",
              targetRunId,
            );
          this.lockService?.releaseLocksForRun(targetRunId, now);
          runIdToRevoke = targetRunId;
        }

        feedback = {
          comment: responseComment,
          responsePayload,
        };
      } else {
        // parsedDecision === 'rejected'
        assertTransitionOrConflict(task.status, "blocked");
        const rejectionSummary = responseComment || `Gate rejected: ${gate.title}`;

        this.db
          .prepare(
            `UPDATE tasks
             SET status = 'blocked',
                 active_run_id = NULL,
                 status_summary = ?,
                 updated_at = ?
             WHERE id = ?`,
          )
          .run(rejectionSummary, now, task.id);

        this.taskService.syncWorkflowRunStatus(task.id, "blocked", now);

        if (targetRunId) {
          this.db
            .prepare(
              `UPDATE task_runs
               SET status = 'failed',
                   pid = NULL,
                   ended_at = ?,
                   last_activity_at = ?,
                   outcome_summary = ?
               WHERE id = ? AND status NOT IN ('succeeded', 'failed', 'cancelled', 'lost')`,
            )
            .run(now, now, rejectionSummary, targetRunId);
          this.lockService?.releaseLocksForRun(targetRunId, now);
          runIdToRevoke = targetRunId;
        }

        const blockerId = crypto.randomUUID();
        const reportedByMemberId =
          gate.reviewerMemberId ?? task.reviewerMemberId ?? task.creatorMemberId;
        this.db
          .prepare(
            `INSERT INTO blockers (
               id, project_id, task_id, run_id, reported_by_member_id, owner_member_id,
               category, title, detail_md, suggested_options_json, status, created_at
             )
             VALUES (?, ?, ?, ?, ?, ?, 'human_decision', ?, ?, '[]', 'open', ?)`,
          )
          .run(
            blockerId,
            gate.projectId,
            task.id,
            targetRunId,
            reportedByMemberId,
            task.creatorMemberId,
            `Gate rejected: ${gate.title}`,
            rejectionSummary,
            now,
          );

        const blockerRow = this.db
          .prepare("SELECT * FROM blockers WHERE id = ? LIMIT 1")
          .get(blockerId) as BlockerRow | undefined;
        createdBlocker = blockerRow ? mapBlockerRow(blockerRow) : null;
      }

      return task.id;
    })();

    if (runIdToRevoke) {
      this.revocationSet?.revoke(runIdToRevoke);
    }

    for (const signal of epicGateSignals) {
      this.onEpicNeedsFinalGate?.(signal);
    }

    return {
      gate: this.requireGateById(gateId),
      task: this.taskService.requireTaskById(taskId),
      wakeRunId,
      responsePayload,
      responseComment,
      externalSessionId,
      feedback,
      unblockedTaskIds,
      epicRollup,
      rolledUpEpicIds,
      createdFinalGate,
      finalGateNotifiedByHook: Boolean(this.onEpicNeedsFinalGate),
      blocker: createdBlocker,
    };
  }

  /** 按项目优先级与任务优先级聚合全部（或指定项目）待裁决闸门 */
  listGlobalPendingGates(projectId?: string): GateInboxItem[] {
    if (projectId !== undefined) {
      ensureRowExists(
        this.db,
        "projects",
        projectId,
        `Project '${projectId}' not found`,
        "PROJECT_NOT_FOUND",
      );
    }

    const sql = `
      SELECT g.*,
             p.name AS project_name,
             p.slug AS project_slug,
             t.title AS task_title,
             t.priority AS task_priority,
             t.status AS task_status
      FROM gates g
      INNER JOIN projects p ON p.id = g.project_id
      INNER JOIN tasks t ON t.id = g.task_id
      WHERE g.status = 'pending'
        AND t.status NOT IN ('done', 'cancelled')
        ${projectId !== undefined ? "AND g.project_id = ?" : ""}
      ORDER BY
        p.priority DESC,
        CASE t.priority
          WHEN 'p0' THEN 0
          WHEN 'p1' THEN 1
          WHEN 'p2' THEN 2
          ELSE 3
        END ASC,
        g.created_at ASC,
        g.id ASC
    `;

    const rows = (
      projectId !== undefined
        ? this.db.prepare(sql).all(projectId)
        : this.db.prepare(sql).all()
    ) as GateInboxRow[];

    return rows.map((row) => ({
      ...mapGateRow(row),
      projectName: row.project_name,
      projectSlug: row.project_slug,
      taskTitle: row.task_title,
      taskPriority: row.task_priority,
      taskStatus: row.task_status,
    }));
  }

  getGateById(gateId: string): Gate | null {
    const row = this.db
      .prepare("SELECT * FROM gates WHERE id = ? LIMIT 1")
      .get(gateId) as GateRow | undefined;
    return row ? mapGateRow(row) : null;
  }

  requireGateById(gateId: string): Gate {
    const row = this.db
      .prepare("SELECT * FROM gates WHERE id = ? LIMIT 1")
      .get(gateId) as GateRow | undefined;
    return mapGateRow(
      assertFound(row, `Gate '${gateId}' not found`, "GATE_NOT_FOUND"),
    );
  }

  listGatesForTask(taskId: string, status?: GateStatus): Gate[] {
    if (status) {
      const rows = this.db
        .prepare(
          "SELECT * FROM gates WHERE task_id = ? AND status = ? ORDER BY created_at ASC, id ASC",
        )
        .all(taskId, status) as GateRow[];
      return rows.map(mapGateRow);
    }

    const rows = this.db
      .prepare("SELECT * FROM gates WHERE task_id = ? ORDER BY created_at ASC, id ASC")
      .all(taskId) as GateRow[];
    return rows.map(mapGateRow);
  }

  private pinArtifacts(artifactIds: string[]): void {
    if (artifactIds.length === 0) {
      return;
    }
    const placeholders = artifactIds.map(() => "?").join(", ");
    this.db
      .prepare(`UPDATE artifacts SET pinned = 1 WHERE id IN (${placeholders})`)
      .run(...artifactIds);
  }

  private insertGateRow(params: {
    id: string;
    projectId: string;
    taskId: string;
    runId: string | null;
    gateType: GateType;
    onApprove: GateOnApprove;
    title: string;
    summaryMd: string;
    reviewerMemberId: string | null;
    artifactIds: string[];
    interactiveSchema: Record<string, unknown> | null;
    now: number;
  }): void {
    this.db
      .prepare(
        `INSERT INTO gates (
           id, project_id, task_id, run_id, gate_type, on_approve, title, summary_md,
           reviewer_member_id, artifact_ids_json, interactive_schema_json, status,
           response_comment, response_payload_json, decided_at, created_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, NULL, ?)`,
      )
      .run(
        params.id,
        params.projectId,
        params.taskId,
        params.runId,
        params.gateType,
        params.onApprove,
        params.title,
        params.summaryMd,
        params.reviewerMemberId,
        stringifyJson(params.artifactIds),
        params.interactiveSchema ? stringifyJson(params.interactiveSchema) : null,
        params.now,
      );
  }

  private processRollupChain(
    targetParentId: string,
    projectId: string,
    unblockedTaskIds: string[],
    epicGateSignals: Array<{
      projectId: string;
      epicTask: Task;
      childIds: string[];
      gate: Gate;
    }>,
    rolledUpEpicIds: string[],
    now: number,
  ): { immediate: EpicRollupResult; createdFinalGate: Gate | null } {
    const immediate = this.dagService.checkEpicRollup(targetParentId);

    if (immediate.action === "create_final_gate") {
      this.appendUnique(rolledUpEpicIds, [targetParentId]);
      const epicTask = this.taskService.requireTaskById(targetParentId);
      const existingPending = this.db
        .prepare(
          "SELECT * FROM gates WHERE task_id = ? AND status = 'pending' LIMIT 1",
        )
        .get(epicTask.id) as GateRow | undefined;

      let gate: Gate;
      if (existingPending) {
        gate = mapGateRow(existingPending);
      } else {
        const gateId = crypto.randomUUID();
        const childArtifactIds = collectChildArtifactIdsForEpic(
          this.db,
          projectId,
          epicTask.id,
        );
        this.insertGateRow({
          id: gateId,
          projectId,
          taskId: epicTask.id,
          runId: null,
          gateType: "release_approval",
          onApprove: "complete_task",
          title: `Final gate: ${epicTask.title}`,
          summaryMd: `All ${immediate.childIds.length} child tasks are done. Ready for final Epic approval.`,
          reviewerMemberId: epicTask.reviewerMemberId ?? epicTask.creatorMemberId,
          artifactIds: childArtifactIds,
          interactiveSchema: null,
          now,
        });
        gate = this.requireGateById(gateId);
      }

      epicGateSignals.push({
        projectId,
        epicTask,
        childIds: immediate.childIds,
        gate,
      });
      return { immediate, createdFinalGate: gate };
    }

    if (immediate.action === "auto_done") {
      this.appendUnique(rolledUpEpicIds, [targetParentId]);
      this.appendUnique(
        unblockedTaskIds,
        this.dagService.evaluateReadyTasks(projectId),
      );
      const parentTask = this.taskService.requireTaskById(targetParentId);
      let recursiveFinalGate: Gate | null = null;
      if (parentTask.parentTaskId) {
        const parentOutcome = this.processRollupChain(
          parentTask.parentTaskId,
          projectId,
          unblockedTaskIds,
          epicGateSignals,
          rolledUpEpicIds,
          now,
        );
        recursiveFinalGate = parentOutcome.createdFinalGate;
      }
      return { immediate, createdFinalGate: recursiveFinalGate };
    }

    return { immediate, createdFinalGate: null };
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
}
