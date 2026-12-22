import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  ArchiveBoardItemSchema,
  ConversationKindSchema,
  LockScopeSchema,
  MessageTypeSchema,
  ProjectStatusSchema,
  RunKindSchema,
  RunMessageModeSchema,
  RunStatusSchema,
  SenderKindSchema,
  TaskDependencyConditionSchema,
  TaskPrioritySchema,
  TaskStatusSchema,
  TaskTypeSchema,
  WorkspaceModeSchema,
  type Task,
} from "@gamestudio/protocol";
import { signTaskToken } from "../../auth/tokens.js";
import type { RunStartMsg } from "../../realtime/ws-hub.js";
import {
  ServiceError,
  assertFound,
  parseJson,
  stringifyJson,
} from "../../services/json-helpers.js";
import { buildLockKey } from "../../services/lock-service.js";
import {
  TERMINAL_RUN_STATUSES,
  mapTaskRunRow,
  type TaskRunRow,
} from "../../services/task-service.js";
import {
  assertUserPermission,
  filterVisibleByProject,
  requireUserSession,
  validateInput,
  type AppContext,
} from "../middleware.js";

const DAY_MS = 24 * 3600 * 1000;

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

function listGlobalChats(ctx: AppContext, projectId?: string) {
  if (projectId !== undefined) {
    assertFound(
      ctx.projectService.getProjectById(projectId) ?? undefined,
      `Project '${projectId}' not found`,
      "PROJECT_NOT_FOUND",
    );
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
      ? ctx.db.prepare(sql).all(projectId)
      : ctx.db.prepare(sql).all()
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

function tryDispatchRecentChatFollowUp(params: {
  ctx: AppContext;
  task: Task;
  senderMemberId: string;
  messageId: string;
  messageMd: string;
  mode: "queue" | "interrupt";
  nowMs: number;
}): { delivered: boolean; runId: string | null } {
  const { ctx, task, senderMemberId, messageId, messageMd, mode, nowMs } =
    params;

  if (task.status !== "done") {
    return { delivered: false, runId: null };
  }

  const project = ctx.projectService.getProjectById(task.projectId);
  if (!project || project.status !== "active") {
    return { delivered: false, runId: null };
  }

  const targetMemberId = task.assigneeMemberId;
  if (!targetMemberId) {
    return { delivered: false, runId: null };
  }

  let effective;
  try {
    effective = ctx.memberService.resolveEffectiveMemberConfig(
      task.projectId,
      targetMemberId,
    );
  } catch (err) {
    if (
      err instanceof ServiceError &&
      (err.code === "PROJECT_MEMBER_NOT_FOUND" ||
        err.code === "MEMBER_NOT_FOUND")
    ) {
      return { delivered: false, runId: null };
    }
    throw err;
  }

  if (!effective.enabled || effective.kind === "human") {
    return { delivered: false, runId: null };
  }

  // If a follow-up consultation run for the task assignee is already active on an online Runner, steer/wake it directly
  const activeConsultRow = ctx.db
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
    .get(task.id, targetMemberId) as TaskRunRow | undefined;

  if (
    activeConsultRow &&
    ctx.wsHub.isRunnerConnected(activeConsultRow.runner_id)
  ) {
    const { delivered } = ctx.wsHub.deliverWakeupMessage({
      runnerId: activeConsultRow.runner_id,
      runId: activeConsultRow.id,
      mode,
      messageMd,
      messageId,
      payload: {
        kind: "human_chat",
        mode,
        senderMemberId,
      },
    });
    if (delivered) {
      return { delivered: true, runId: activeConsultRow.id };
    }
  }

  const cutoffMs = nowMs - DAY_MS;
  const recentRunRow = ctx.db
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
    .get(task.id, cutoffMs) as TaskRunRow | undefined;

  if (!recentRunRow || !recentRunRow.external_session_id) {
    return { delivered: false, runId: null };
  }

  if (effective.agentId !== recentRunRow.agent_id) {
    return { delivered: false, runId: null };
  }

  if (
    effective.preferredRunnerId !== null &&
    effective.preferredRunnerId !== recentRunRow.runner_id
  ) {
    return { delivered: false, runId: null };
  }

  const runner = ctx.runnerService.getRunnerById(recentRunRow.runner_id);
  if (
    !runner ||
    runner.status !== "online" ||
    !ctx.wsHub.isRunnerConnected(runner.id)
  ) {
    return { delivered: false, runId: null };
  }

  if (
    !runner.installedAgents.includes(effective.agentId) ||
    !effective.requiredCapabilities.every((cap) =>
      runner.capabilities.includes(cap),
    )
  ) {
    return { delivered: false, runId: null };
  }

  const bindingRow = ctx.db
    .prepare(
      `SELECT local_path
       FROM runner_project_bindings
       WHERE project_id = ? AND runner_id = ? AND enabled = 1
       LIMIT 1`,
    )
    .get(task.projectId, runner.id) as { local_path: string } | undefined;

  if (!bindingRow) {
    return { delivered: false, runId: null };
  }

  const skills = ctx.skillService.getSkillBundlePayload(effective.skillIds);
  const syncedSkillHashes: Record<string, string> = {};
  for (const skill of skills) {
    syncedSkillHashes[skill.skillId] = skill.contentHash;
  }

  const consultRunId = crypto.randomUUID();
  const consultRun = ctx.db.transaction(() => {
    const activeCountRow = ctx.db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM task_runs
         WHERE runner_id = ? AND status IN ('starting', 'running')`,
      )
      .get(runner.id) as { count: number };

    if (activeCountRow.count >= runner.maxConcurrentRuns) {
      return null;
    }

    const attemptRow = ctx.db
      .prepare(
        `SELECT COALESCE(MAX(attempt_no), 0) + 1 AS next_attempt
         FROM task_runs
         WHERE task_id = ? AND run_kind = 'consultation'`,
      )
      .get(task.id) as { next_attempt: number };

    ctx.db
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
        task.projectId,
        task.id,
        effective.memberId,
        attemptRow.next_attempt,
        runner.id,
        runner.adapterType,
        effective.agentId,
        recentRunRow.external_session_id,
        stringifyJson(syncedSkillHashes),
        nowMs,
        nowMs,
      );

    return ctx.taskService.requireRunById(consultRunId);
  })();

  if (!consultRun) {
    return { delivered: false, runId: null };
  }

  const taskToken = signTaskToken(
    {
      projectId: task.projectId,
      taskId: task.id,
      runId: consultRun.id,
      memberId: effective.memberId,
      roleProfileId: effective.roleProfileId,
      exp: Math.floor(nowMs / 1000) + ctx.config.taskTokenTtlSec,
    },
    ctx.config.tokenSecret,
  );

  const workspaceMode =
    effective.defaultWorkspaceMode !== "inherit"
      ? effective.defaultWorkspaceMode
      : project.defaultWorkspaceMode;

  const startMessage: RunStartMsg = {
    type: "run.start",
    runId: consultRun.id,
    taskToken,
    projectId: task.projectId,
    taskId: task.id,
    agentId: effective.agentId,
    localPath: bindingRow.local_path,
    workspaceMode,
    briefMd: messageMd,
    skills,
    memberId: effective.memberId,
    roleProfileId: effective.roleProfileId,
    runKind: "consultation",
    model: effective.model,
    effort: effective.effort,
    systemPrompt: effective.systemPrompt,
    branchName: null,
    baseCommitSha: null,
    externalSessionId: recentRunRow.external_session_id,
  };

  const dispatched = ctx.wsHub.dispatchRunStartDirect(
    runner.id,
    consultRun,
    startMessage,
    nowMs,
  );
  if (!dispatched) {
    ctx.db.prepare("DELETE FROM task_runs WHERE id = ?").run(consultRun.id);
    return { delivered: false, runId: null };
  }

  return { delivered: true, runId: consultRun.id };
}

const CreateTaskBodySchema = z.object({
  parentTaskId: z.string().min(1).nullable().optional(),
  title: z.string().min(1),
  description: z.string().optional(),
  acceptanceCriteria: z.string().optional(),
  taskType: TaskTypeSchema,
  priority: TaskPrioritySchema.optional(),
  assigneeMemberId: z.string().min(1).nullable().optional(),
  creatorMemberId: z.string().min(1).optional(),
  reviewerMemberId: z.string().min(1).nullable().optional(),
  status: TaskStatusSchema.optional(),
  workspaceMode: WorkspaceModeSchema.optional(),
  epicBranch: z.string().nullable().optional(),
  requiredLocks: z.array(z.string().min(1)).optional(),
  requireFinalGate: z.boolean().optional(),
  dependsOnTaskIds: z.array(z.string().min(1)).optional(),
  capabilityIds: z.array(z.string().min(1)).optional(),
  preferredAgentId: z.string().min(1).nullable().optional(),
  autoAssign: z.boolean().optional(),
});

const AddDependencyBodySchema = z.object({
  dependsOnTaskId: z.string().min(1),
  condition: TaskDependencyConditionSchema.default("done"),
});

const ChatBodySchema = z.object({
  messageMd: z.string().min(1),
  mode: RunMessageModeSchema.default("queue"),
  memberId: z.string().min(1).optional(),
});

const MessageDirectionQuerySchema = z.enum(["asc", "desc"]);

const ForceReleaseLockBodySchema = z
  .object({
    lockKey: z.string().min(1).optional(),
    runnerId: z.string().min(1).optional(),
    scope: LockScopeSchema.optional(),
    resourceName: z.string().min(1).optional(),
    projectId: z.string().min(1).optional(),
    reason: z.string().optional(),
  })
  .refine(
    (v) =>
      Boolean(v.lockKey) ||
      Boolean(v.runnerId && v.scope && v.resourceName),
    {
      message:
        "Must provide either lockKey or (runnerId, scope, resourceName)",
    },
  );

/** 注册任务管理、DAG 依赖、对话消息、直聊转向与强制锁释放路由 */
export async function registerTaskRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): Promise<void> {
  const userGuard = requireUserSession(ctx);

  app.get(
    "/api/projects/:projectId/dag",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      assertFound(
        ctx.projectService.getProjectById(projectId) ?? undefined,
        `Project '${projectId}' not found`,
        "PROJECT_NOT_FOUND",
      );
      return {
        tasks: ctx.taskService.listTasks(projectId),
        dependencies: ctx.dagService.listDependencies(projectId),
      };
    },
  );

  app.get("/api/chats", { preHandler: userGuard }, async (req) => {
    const query = req.query as { projectId?: unknown };
    const projectId =
      typeof query.projectId === "string" && query.projectId.trim()
        ? query.projectId.trim()
        : undefined;
    assertUserPermission(ctx, req.authUser!, "view", projectId);
    const chats = listGlobalChats(ctx, projectId);
    return {
      chats: filterVisibleByProject(
        ctx,
        req.authUser!,
        chats,
        (chat) => chat.project.id,
      ),
    };
  });

  app.get(
    "/api/projects/:projectId/tasks",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = req.query as { status?: string; parentTaskId?: string };
      const status =
        typeof query.status === "string" && query.status.trim()
          ? validateInput(TaskStatusSchema, query.status.trim(), "INVALID_TASK_STATUS")
          : undefined;
      const parentTaskId =
        query.parentTaskId === "null"
          ? null
          : typeof query.parentTaskId === "string" && query.parentTaskId.trim()
            ? query.parentTaskId.trim()
            : undefined;

      return {
        tasks: ctx.taskService.listTasks(projectId, { status, parentTaskId }),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/tasks",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(
        CreateTaskBodySchema,
        req.body,
        "INVALID_TASK_INPUT",
      );

      const created = ctx.taskService.createTask({
        ...body,
        projectId,
        creatorMemberId:
          body.creatorMemberId ??
          ctx.memberIdentityService.resolveMemberIdForUser(
            req.authUser,
            ctx.producerMemberId,
          ),
      });

      ctx.wsHub.broadcastTaskUpdated(created);
      ctx.wsHub.dispatchReadyRuns();

      const fresh = ctx.taskService.requireTaskById(created.id);
      return reply.status(201).send({ task: fresh });
    },
  );

  app.get("/api/tasks/:id", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const task = ctx.taskService.requireTaskById(id);
    assertUserPermission(ctx, req.authUser!, "view", task.projectId);
    const subtasks = ctx.taskService.listSubtasks(task.id);
    const runRows = ctx.db
      .prepare(
        "SELECT * FROM task_runs WHERE task_id = ? ORDER BY attempt_no ASC, started_at ASC",
      )
      .all(task.id) as TaskRunRow[];
    const runs = runRows.map(mapTaskRunRow);
    const blockers = ctx.blockerService.listBlockersForTask(task.id);
    const gates = ctx.gateService.listGatesForTask(task.id);
    const artifacts = ctx.artifactService.listArtifactsForTask(task.id);

    return {
      task,
      subtasks,
      runs,
      blockers,
      gates,
      artifacts,
    };
  });

  app.post(
    "/api/tasks/:id/dependencies",
    { preHandler: userGuard },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const task = ctx.taskService.requireTaskById(id);
      assertUserPermission(ctx, req.authUser!, "task_manage", task.projectId);
      const body = validateInput(
        AddDependencyBodySchema,
        req.body,
        "INVALID_DEPENDENCY_INPUT",
      );
      const dependency = ctx.dagService.addDependency(
        task.projectId,
        task.id,
        body.dependsOnTaskId,
        body.condition,
      );
      return reply.status(201).send({ dependency });
    },
  );

  app.post("/api/tasks/:id/cancel", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const targetTask = ctx.taskService.requireTaskById(id);
    assertUserPermission(ctx, req.authUser!, "task_manage", targetTask.projectId);
    const result = ctx.taskService.cancelTask(id);
    const ts = Date.now();

    for (const cancelled of result.cancelledRuns) {
      await ctx.transcriptCoalescer.flushRun(cancelled.runId);
      ctx.wsHub.evictTerminalRun(cancelled.runId);
      ctx.wsHub.sendToRunner(cancelled.runnerId, {
        type: "run.cancel",
        runId: cancelled.runId,
        reason: "Task cancelled",
      });
      const grants = ctx.lockService.releaseLocksForRun(cancelled.runId, ts);
      if (grants.length > 0) {
        ctx.wsHub.processReleasedGrants(grants, ts);
      }
      const run = ctx.taskService.getRunById(cancelled.runId);
      if (run) {
        ctx.wsHub.broadcastRunUpdated(run, ts);
      }
    }

    for (const closedBlocker of result.closedBlockers) {
      ctx.wsHub.broadcastToWeb(closedBlocker.projectId, {
        type: "blocker.updated",
        projectId: closedBlocker.projectId,
        taskId: closedBlocker.taskId,
        blockerId: closedBlocker.id,
        status: closedBlocker.status,
        category: closedBlocker.category,
        ts,
      });
    }

    for (const closedGate of result.closedGates) {
      ctx.wsHub.broadcastToWeb(closedGate.projectId, {
        type: "gate.updated",
        projectId: closedGate.projectId,
        taskId: closedGate.taskId,
        gateId: closedGate.id,
        status: closedGate.status,
        ts,
      });
    }

    for (const cancelledTaskId of result.cancelledTaskIds) {
      const t = ctx.taskService.getTaskById(cancelledTaskId);
      if (t) {
        ctx.wsHub.broadcastTaskUpdated(t, ts);
      }
    }

    const finalGateEpicIdSet = new Set(
      result.finalGateSignals.map((signal) => signal.epicTask.id),
    );
    for (const epicId of result.rolledUpEpicIds) {
      if (result.finalGateNotifiedByHook && finalGateEpicIdSet.has(epicId)) {
        continue;
      }
      const epicTask = ctx.taskService.getTaskById(epicId);
      if (epicTask) {
        ctx.wsHub.broadcastTaskUpdated(epicTask, ts);
      }
    }

    ctx.wsHub.dispatchReadyRuns();

    return {
      task: result.task,
      cancelledTaskIds: result.cancelledTaskIds,
      cancelledRunIds: result.cancelledRunIds,
    };
  });

  app.delete("/api/tasks/:id", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const targetTask = ctx.taskService.requireTaskById(id);
    assertUserPermission(ctx, req.authUser!, "task_manage", targetTask.projectId);
    const rawQuery = (req.query ?? {}) as Record<string, unknown>;
    const rawBody =
      req.body && typeof req.body === "object"
        ? (req.body as Record<string, unknown>)
        : {};
    const pickNonEmpty = (val: unknown): unknown =>
      typeof val === "string" && val.trim() === "" ? undefined : val;
    const parsed = validateInput(ArchiveBoardItemSchema, {
      mode: pickNonEmpty(rawBody.mode) ?? pickNonEmpty(rawQuery.mode),
      reason: pickNonEmpty(rawBody.reason) ?? pickNonEmpty(rawQuery.reason),
    });
    const archived = ctx.taskService.archiveTask(id, parsed);
    const ts = Date.now();
    if (archived.cancelled) {
      for (const cancelled of archived.cancelled.cancelledRuns) {
        await ctx.transcriptCoalescer.flushRun(cancelled.runId);
        ctx.wsHub.evictTerminalRun(cancelled.runId);
        ctx.wsHub.sendToRunner(cancelled.runnerId, {
          type: "run.cancel",
          runId: cancelled.runId,
          reason: "Task archived",
        });
        const grants = ctx.lockService.releaseLocksForRun(cancelled.runId, ts);
        if (grants.length > 0) {
          ctx.wsHub.processReleasedGrants(grants, ts);
        }
      }
    }
    ctx.wsHub.dispatchReadyRuns();
    return {
      ok: true,
      taskId: archived.taskId,
      mode: archived.mode,
      archivedAt: archived.archivedAt,
      alreadyArchived: archived.alreadyArchived,
    };
  });

  app.post("/api/tasks/:id/restore", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const targetTask = ctx.taskService.requireTaskById(id);
    assertUserPermission(ctx, req.authUser!, "task_manage", targetTask.projectId);
    const task = ctx.taskService.restoreTask(id);
    ctx.wsHub.broadcastTaskUpdated(task, Date.now());
    return { ok: true, task };
  });

  app.post("/api/tasks/dispatch", { preHandler: userGuard }, async (req) => {
    assertUserPermission(ctx, req.authUser!, "task_manage");
    const plans = ctx.wsHub.dispatchReadyRuns();
    return {
      dispatchedRunIds: plans.map((p) => p.run.id),
    };
  });

  app.get("/api/tasks/:id/messages", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const query = req.query as {
      kind?: string;
      cursor?: string;
      limit?: string;
      direction?: string;
    };
    const task = ctx.taskService.requireTaskById(id);
    assertUserPermission(ctx, req.authUser!, "view", task.projectId);
    const kind = query.kind
      ? validateInput(
          ConversationKindSchema,
          query.kind,
          "INVALID_CONVERSATION_KIND",
        )
      : "task_session";
    const direction =
      typeof query.direction === "string" && query.direction.trim()
        ? validateInput(
            MessageDirectionQuerySchema,
            query.direction.trim(),
            "INVALID_DIRECTION",
          )
        : "asc";
    const limit = query.limit ? Number.parseInt(query.limit, 10) : 50;
    const cursor =
      typeof query.cursor === "string" && query.cursor.trim()
        ? query.cursor.trim()
        : undefined;

    const conversation = ctx.conversationService.getOrCreateConversation(
      task.projectId,
      task.id,
      kind,
    );
    const page = ctx.conversationService.listMessagesPaginated(
      conversation.id,
      cursor,
      Number.isFinite(limit) ? limit : 50,
      direction,
    );

    return {
      conversation,
      items: page.items,
      nextCursor: page.nextCursor,
    };
  });

  app.post("/api/tasks/:id/chat", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const body = validateInput(ChatBodySchema, req.body, "INVALID_CHAT_INPUT");
    const task = ctx.taskService.requireTaskById(id);
    assertUserPermission(ctx, req.authUser!, "discuss", task.projectId);
    if (task.status === "cancelled") {
      throw new ServiceError(
        `Task '${task.id}' is cancelled and cannot accept chat messages`,
        409,
        "INVALID_TASK_STATE",
      );
    }

    const senderMemberId =
      body.memberId ??
      ctx.memberIdentityService.resolveMemberIdForUser(
        req.authUser,
        ctx.producerMemberId,
      );
    const nowMs = Date.now();

    const conversation = ctx.conversationService.getOrCreateConversation(
      task.projectId,
      task.id,
      "task_session",
    );

    const createdMsg = ctx.conversationService.appendMessage({
      conversationId: conversation.id,
      senderMemberId,
      senderKind: "human",
      msgType: "chat",
      bodyMd: body.messageMd,
      payload: { mode: body.mode },
      createdAt: nowMs,
    });

    const activeRun = task.activeRunId
      ? ctx.taskService.getRunById(task.activeRunId)
      : null;

    const canDeliverToActiveExecutionRun =
      activeRun !== null &&
      activeRun.runKind === "execution" &&
      task.status === "in_progress" &&
      (activeRun.status === "starting" ||
        activeRun.status === "running" ||
        activeRun.status === "waiting_input");

    if (canDeliverToActiveExecutionRun) {
      const { delivered } = ctx.wsHub.deliverWakeupMessage({
        runnerId: activeRun.runnerId,
        runId: activeRun.id,
        mode: body.mode,
        messageMd: body.messageMd,
        messageId: createdMsg.id,
        payload: {
          kind: "human_chat",
          mode: body.mode,
          senderMemberId,
        },
      });

      return {
        ok: true,
        delivered,
        queuedOffline: !delivered,
        mode: body.mode,
        runId: activeRun.id,
        message: createdMsg,
      };
    }

    if (
      (task.status === "ready" || task.status === "changes_requested") &&
      (!activeRun || TERMINAL_RUN_STATUSES.has(activeRun.status))
    ) {
      ctx.wsHub.dispatchReadyRuns();
      return {
        ok: true,
        delivered: false,
        queuedOffline: true,
        mode: body.mode,
        runId: null,
        message: createdMsg,
      };
    }

    if (task.status === "done") {
      const followUp = tryDispatchRecentChatFollowUp({
        ctx,
        task,
        senderMemberId,
        messageId: createdMsg.id,
        messageMd: body.messageMd,
        mode: body.mode,
        nowMs,
      });

      return {
        ok: true,
        delivered: followUp.delivered,
        queuedOffline: !followUp.delivered,
        mode: body.mode,
        runId: followUp.runId,
        message: createdMsg,
      };
    }

    return {
      ok: true,
      delivered: false,
      queuedOffline: true,
      mode: body.mode,
      runId: null,
      message: createdMsg,
    };
  });

  app.post(
    "/api/locks/force-release",
    { preHandler: userGuard },
    async (req) => {
      assertUserPermission(ctx, req.authUser!, "governance_manage");
      const body = validateInput(
        ForceReleaseLockBodySchema,
        req.body,
        "INVALID_FORCE_RELEASE_INPUT",
      );

      const lockKey =
        body.lockKey ??
        buildLockKey(
          body.runnerId!,
          body.scope!,
          body.resourceName!,
          body.projectId,
        );

      if (!lockKey) {
        throw new ServiceError("lockKey is required", 400, "INVALID_LOCK_KEY");
      }

      const ts = Date.now();
      const grants = ctx.lockService.forceReleaseLock(lockKey, body.reason, ts);
      if (grants.length > 0) {
        ctx.wsHub.processReleasedGrants(grants, ts);
      }
      ctx.wsHub.dispatchReadyRuns();

      return {
        ok: true,
        lockKey,
        grantedNextRunIds: grants.map((g) => g.runId),
      };
    },
  );
}
