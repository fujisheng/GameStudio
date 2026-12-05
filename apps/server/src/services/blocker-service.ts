import crypto from "node:crypto";
import type Database from "better-sqlite3";
import { z } from "zod";
import {
  BlockerCategorySchema,
  assertTaskTransition,
  type Blocker,
  type BlockerCategory,
  type Task,
  type TaskPriority,
  type TaskStatus,
} from "@gamestudio/protocol";
import {
  ServiceError,
  assertFound,
  ensureRowExists,
  parseJson,
  parseWithSchema,
  stringifyJson,
} from "./json-helpers.js";
import {
  TERMINAL_RUN_STATUSES,
  TaskService,
  mapBlockerRow,
  type BlockerRow,
} from "./task-service.js";

const ReportBlockerInputSchema = z.object({
  projectId: z.string().min(1).optional(),
  taskId: z.string().min(1).optional(),
  runId: z.string().min(1).nullable().optional(),
  reportedByMemberId: z.string().min(1).optional(),
  ownerMemberId: z.string().min(1).nullable().optional(),
  category: BlockerCategorySchema,
  title: z.string().trim().min(1),
  detailMd: z.string().default(""),
  suggestedOptions: z.array(z.string().min(1)).default([]),
  pauseActiveRun: z.boolean().default(true),
});

export interface ReportBlockerInput {
  projectId?: string;
  taskId?: string;
  runId?: string | null;
  reportedByMemberId?: string;
  ownerMemberId?: string | null;
  category: BlockerCategory;
  title: string;
  detailMd?: string;
  suggestedOptions?: string[];
  pauseActiveRun?: boolean;
}

export interface ResolveBlockerResult {
  taskId: string;
  shouldResumeRun: boolean;
  wakeRunId: string | null;
  blocker: Blocker;
  task: Task;
}

export interface BlockerInboxItem extends Blocker {
  projectName: string;
  projectSlug: string;
  taskTitle: string;
  taskPriority: TaskPriority;
  taskStatus: TaskStatus;
}

interface BlockerInboxRow extends BlockerRow {
  project_name: string;
  project_slug: string;
  task_title: string;
  task_priority: TaskPriority;
  task_status: TaskStatus;
}

export interface BlockerServiceOptions {
  taskService?: TaskService;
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

/** 类型化卡点上报、解决与跨项目全局收件箱聚合服务 */
export class BlockerService {
  private readonly taskService: TaskService;

  constructor(
    private readonly db: Database.Database,
    options: BlockerServiceOptions = {},
  ) {
    this.taskService = options.taskService ?? new TaskService(db);
  }

  /**
   * 上报类型化卡点：
   * - 将任务状态流转至 blocked（若已处于 blocked 则保留状态并追加开放卡点）
   * - 若由未完结活跃 Run 上报且 pauseActiveRun=true，将 Run 挂起为 waiting_input 以便解决后唤醒续作
   */
  reportBlocker(input: ReportBlockerInput): Blocker {
    const data = parseWithSchema(
      ReportBlockerInputSchema,
      input,
      "INVALID_BLOCKER_INPUT",
    );

    let run = data.runId ? this.taskService.requireRunById(data.runId) : null;
    const taskId = data.taskId ?? run?.taskId;
    if (!taskId) {
      throw new ServiceError(
        "Either taskId or runId is required to report a blocker",
        400,
        "INVALID_BLOCKER_INPUT",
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
    }

    const reportedByMemberId =
      data.reportedByMemberId ??
      run?.memberId ??
      task.assigneeMemberId ??
      task.creatorMemberId;

    ensureRowExists(
      this.db,
      "members",
      reportedByMemberId,
      `Member '${reportedByMemberId}' not found`,
      "MEMBER_NOT_FOUND",
    );
    if (data.ownerMemberId) {
      ensureRowExists(
        this.db,
        "members",
        data.ownerMemberId,
        `Member '${data.ownerMemberId}' not found`,
        "MEMBER_NOT_FOUND",
      );
    }

    const blockerId = crypto.randomUUID();
    const now = Date.now();

    this.db.transaction(() => {
      const freshTask = this.taskService.requireTaskById(task.id);
      if (freshTask.status !== "blocked") {
        assertTransitionOrConflict(freshTask.status, "blocked");
      }

      const freshRun = run ? this.taskService.requireRunById(run.id) : null;
      const shouldPauseRun =
        freshRun !== null &&
        data.pauseActiveRun &&
        !TERMINAL_RUN_STATUSES.has(freshRun.status);

      if (
        shouldPauseRun &&
        freshRun.runKind === "execution" &&
        this.taskService.isExecutionRunSuperseded(freshTask, freshRun)
      ) {
        throw new ServiceError(
          `Run '${freshRun.id}' has been superseded by a newer execution run on task '${freshTask.id}'`,
          409,
          "RUN_SUPERSEDED",
        );
      }

      let nextActiveRunId = freshTask.activeRunId;
      if (shouldPauseRun && freshRun) {
        if (freshTask.status === "queued") {
          const nextAdapterState = stringifyJson({
            ...freshRun.adapterState,
            preStartLockWait: true,
          });
          this.db
            .prepare(
              `UPDATE task_runs
               SET status = 'waiting_input', pid = NULL, adapter_state_json = ?, last_activity_at = ?
               WHERE id = ?`,
            )
            .run(nextAdapterState, now, freshRun.id);
        } else {
          this.db
            .prepare(
              `UPDATE task_runs
               SET status = 'waiting_input', pid = NULL, last_activity_at = ?
               WHERE id = ?`,
            )
            .run(now, freshRun.id);
        }

        if (freshRun.runKind === "execution" && nextActiveRunId === null) {
          nextActiveRunId = freshRun.id;
        }
      }

      this.db
        .prepare(
          `UPDATE tasks
           SET status = 'blocked', active_run_id = ?, status_summary = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(nextActiveRunId, data.title, now, freshTask.id);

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
          projectId,
          freshTask.id,
          freshRun?.id ?? null,
          reportedByMemberId,
          data.ownerMemberId ?? task.creatorMemberId,
          data.category,
          data.title,
          data.detailMd,
          stringifyJson(data.suggestedOptions),
          now,
        );
    })();

    return this.requireBlockerById(blockerId);
  }

  /**
   * 解决卡点并在该任务再无其他 open 卡点时解除阻塞：
   * - 若仍关联未完结的暂停 Run，将任务流转回 in_progress 并标记 shouldResumeRun=true
   * - 若无活跃 Run，将任务流转回 ready 交由调度器重新派发
   */
  resolveBlocker(
    blockerId: string,
    resolvedByMemberId: string,
    resolutionNote: string,
  ): ResolveBlockerResult {
    ensureRowExists(
      this.db,
      "members",
      resolvedByMemberId,
      `Member '${resolvedByMemberId}' not found`,
      "MEMBER_NOT_FOUND",
    );

    const note = typeof resolutionNote === "string" ? resolutionNote.trim() : "";
    const now = Date.now();

    let taskId = "";
    let shouldResumeRun = false;
    let wakeRunId: string | null = null;

    this.db.transaction(() => {
      const existing = this.requireBlockerById(blockerId);
      if (existing.status !== "open") {
        throw new ServiceError(
          `Blocker '${blockerId}' is already resolved`,
          409,
          "BLOCKER_ALREADY_RESOLVED",
        );
      }
      taskId = existing.taskId;

      this.db
        .prepare(
          `UPDATE blockers
           SET status = 'resolved',
               resolution_note = ?,
               resolved_by_member_id = ?,
               resolved_at = ?
           WHERE id = ?`,
        )
        .run(note, resolvedByMemberId, now, blockerId);

      const remaining = this.db
        .prepare(
          "SELECT COUNT(*) AS count FROM blockers WHERE task_id = ? AND status = 'open'",
        )
        .get(existing.taskId) as { count: number };

      if (remaining.count > 0) {
        return;
      }

      const task = this.taskService.requireTaskById(existing.taskId);
      if (task.status !== "blocked") {
        return;
      }

      const activeRun = task.activeRunId
        ? this.taskService.getRunById(task.activeRunId)
        : null;

      // 守卫 1：若任务仍有待裁决闸门，恢复为 in_review / paused_gate，严禁绕过审批直接恢复执行
      const pendingGate = this.db
        .prepare(
          "SELECT id FROM gates WHERE task_id = ? AND status = 'pending' LIMIT 1",
        )
        .get(task.id) as { id: string } | undefined;

      if (pendingGate) {
        assertTransitionOrConflict("blocked", "in_progress");
        assertTransitionOrConflict("in_progress", "in_review");
        this.db
          .prepare(
            `UPDATE tasks
             SET status = 'in_review', status_summary = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(note || task.statusSummary, now, task.id);

        if (activeRun && !TERMINAL_RUN_STATUSES.has(activeRun.status)) {
          this.db
            .prepare(
              `UPDATE task_runs
               SET status = 'paused_gate', pid = NULL, last_activity_at = ?
               WHERE id = ? AND status NOT IN ('succeeded', 'failed', 'cancelled', 'lost')`,
            )
            .run(now, activeRun.id);
        }

        shouldResumeRun = false;
        wakeRunId = null;
        return;
      }

      if (activeRun && !TERMINAL_RUN_STATUSES.has(activeRun.status)) {
        // 守卫 2：若 Run 仍在等待资源锁（或尚未启动的 queued 静态锁等待），恢复 waiting_lock，严禁绕过锁排队
        const waitingLock = this.db
          .prepare(
            "SELECT id FROM lock_wait_queue WHERE run_id = ? AND status = 'waiting' LIMIT 1",
          )
          .get(activeRun.id) as { id: string } | undefined;
        const isPreStartLockWait =
          activeRun.adapterState.preStartLockWait === true;

        if (waitingLock || isPreStartLockWait) {
          if (isPreStartLockWait) {
            assertTransitionOrConflict("blocked", "ready");
            assertTransitionOrConflict("ready", "queued");
            this.db
              .prepare(
                `UPDATE tasks
                 SET status = 'queued', status_summary = ?, updated_at = ?
                 WHERE id = ?`,
              )
              .run(note || task.statusSummary, now, task.id);
          } else {
            assertTransitionOrConflict("blocked", "in_progress");
            this.db
              .prepare(
                `UPDATE tasks
                 SET status = 'in_progress', status_summary = ?, updated_at = ?
                 WHERE id = ?`,
              )
              .run(note || task.statusSummary, now, task.id);
          }

          this.db
            .prepare(
              `UPDATE task_runs
               SET status = 'waiting_lock', pid = NULL, last_activity_at = ?
               WHERE id = ? AND status NOT IN ('succeeded', 'failed', 'cancelled', 'lost')`,
            )
            .run(now, activeRun.id);

          shouldResumeRun = false;
          wakeRunId = null;
          return;
        }

        // 守卫 3：若 Run 仍有未回复/未升格的阻塞式提问，恢复 waiting_reply 而不直接唤醒
        const unansweredQuestions = this.db
          .prepare(
            `SELECT m.id, m.payload_json
             FROM messages m
             INNER JOIN conversations c ON c.id = m.conversation_id
             WHERE c.task_id = ?
               AND m.msg_type = 'question'
               AND NOT EXISTS (
                 SELECT 1 FROM messages r
                 WHERE r.reply_to_message_id = m.id
                   AND r.msg_type IN ('reply', 'escalation')
               )`,
          )
          .all(task.id) as Array<{ id: string; payload_json: string }>;

        const hasBlockingQuestion = unansweredQuestions.some((row) => {
          const payload = parseJson<Record<string, unknown>>(row.payload_json, {});
          return (
            payload.blocking === true && payload.callerRunId === activeRun.id
          );
        });

        if (hasBlockingQuestion) {
          assertTransitionOrConflict("blocked", "in_progress");
          this.db
            .prepare(
              `UPDATE tasks
               SET status = 'in_progress', status_summary = ?, updated_at = ?
               WHERE id = ?`,
            )
            .run(note || task.statusSummary, now, task.id);

          this.db
            .prepare(
              `UPDATE task_runs
               SET status = 'waiting_reply', pid = NULL, last_activity_at = ?
               WHERE id = ? AND status NOT IN ('succeeded', 'failed', 'cancelled', 'lost')`,
            )
            .run(now, activeRun.id);

          shouldResumeRun = false;
          wakeRunId = null;
          return;
        }

        assertTransitionOrConflict("blocked", "in_progress");
        this.db
          .prepare(
            `UPDATE tasks
             SET status = 'in_progress', status_summary = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(note || task.statusSummary, now, task.id);

        const runnerRow = this.db
          .prepare("SELECT status FROM runners WHERE id = ? LIMIT 1")
          .get(activeRun.runnerId) as { status: string } | undefined;

        if (runnerRow?.status === "online") {
          this.db
            .prepare(
              `UPDATE task_runs
               SET status = 'running', last_activity_at = ?
               WHERE id = ? AND status IN ('starting', 'waiting_input', 'waiting_reply', 'paused_gate', 'waiting_lock')`,
            )
            .run(now, activeRun.id);
        } else {
          // Runner 离线时保留 Run 暂停态，防止巡检误判 lost，待重连投递唤醒指令后再置 running
          this.db
            .prepare(
              "UPDATE task_runs SET last_activity_at = ? WHERE id = ?",
            )
            .run(now, activeRun.id);
        }

        shouldResumeRun = true;
        wakeRunId = activeRun.id;
      } else {
        assertTransitionOrConflict("blocked", "ready");
        this.db
          .prepare(
            `UPDATE tasks
             SET status = 'ready', active_run_id = NULL, status_summary = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(note || task.statusSummary, now, task.id);
      }
    })();

    return {
      taskId,
      shouldResumeRun,
      wakeRunId,
      blocker: this.requireBlockerById(blockerId),
      task: this.taskService.requireTaskById(taskId),
    };
  }

  /** 按项目优先级与任务优先级聚合全部（或指定项目）未解决卡点 */
  listGlobalOpenBlockers(projectId?: string): BlockerInboxItem[] {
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
      SELECT b.*,
             p.name AS project_name,
             p.slug AS project_slug,
             t.title AS task_title,
             t.priority AS task_priority,
             t.status AS task_status
      FROM blockers b
      INNER JOIN projects p ON p.id = b.project_id
      INNER JOIN tasks t ON t.id = b.task_id
      WHERE b.status = 'open'
        AND t.status NOT IN ('done', 'cancelled')
        ${projectId !== undefined ? "AND b.project_id = ?" : ""}
      ORDER BY
        p.priority DESC,
        CASE t.priority
          WHEN 'p0' THEN 0
          WHEN 'p1' THEN 1
          WHEN 'p2' THEN 2
          ELSE 3
        END ASC,
        b.created_at ASC,
        b.id ASC
    `;

    const rows = (
      projectId !== undefined
        ? this.db.prepare(sql).all(projectId)
        : this.db.prepare(sql).all()
    ) as BlockerInboxRow[];

    return rows.map((row) => ({
      ...mapBlockerRow(row),
      projectName: row.project_name,
      projectSlug: row.project_slug,
      taskTitle: row.task_title,
      taskPriority: row.task_priority,
      taskStatus: row.task_status,
    }));
  }

  getBlockerById(blockerId: string): Blocker | null {
    const row = this.db
      .prepare("SELECT * FROM blockers WHERE id = ? LIMIT 1")
      .get(blockerId) as BlockerRow | undefined;
    return row ? mapBlockerRow(row) : null;
  }

  requireBlockerById(blockerId: string): Blocker {
    const row = this.db
      .prepare("SELECT * FROM blockers WHERE id = ? LIMIT 1")
      .get(blockerId) as BlockerRow | undefined;
    return mapBlockerRow(
      assertFound(row, `Blocker '${blockerId}' not found`, "BLOCKER_NOT_FOUND"),
    );
  }

  listBlockersForTask(taskId: string): Blocker[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM blockers WHERE task_id = ? ORDER BY created_at ASC, id ASC",
      )
      .all(taskId) as BlockerRow[];
    return rows.map(mapBlockerRow);
  }
}
