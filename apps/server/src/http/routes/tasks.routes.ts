import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  ConversationKindSchema,
  LockScopeSchema,
  RunMessageModeSchema,
  TaskDependencyConditionSchema,
  TaskPrioritySchema,
  TaskStatusSchema,
  TaskTypeSchema,
  WorkspaceModeSchema,
} from "@gamestudio/protocol";
import { ServiceError } from "../../services/json-helpers.js";
import { buildLockKey } from "../../services/lock-service.js";
import {
  TERMINAL_RUN_STATUSES,
  mapTaskRunRow,
  type TaskRunRow,
} from "../../services/task-service.js";
import {
  requireUserSession,
  validateInput,
  type AppContext,
} from "../middleware.js";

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
    "/api/projects/:projectId/tasks",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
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
      const body = validateInput(
        CreateTaskBodySchema,
        req.body,
        "INVALID_TASK_INPUT",
      );

      const created = ctx.taskService.createTask({
        ...body,
        projectId,
        creatorMemberId: body.creatorMemberId ?? ctx.producerMemberId,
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

  app.post("/api/tasks/dispatch", { preHandler: userGuard }, async () => {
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
    };
    const task = ctx.taskService.requireTaskById(id);
    const kind = query.kind
      ? validateInput(
          ConversationKindSchema,
          query.kind,
          "INVALID_CONVERSATION_KIND",
        )
      : "task_session";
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
    const senderMemberId = body.memberId ?? ctx.producerMemberId;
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

    if (!activeRun || TERMINAL_RUN_STATUSES.has(activeRun.status)) {
      if (task.status === "ready" || task.status === "changes_requested") {
        ctx.wsHub.dispatchReadyRuns();
      }
      return {
        ok: true,
        delivered: false,
        queuedOffline: true,
        mode: body.mode,
        runId: null,
        message: createdMsg,
      };
    }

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
  });

  app.post(
    "/api/locks/force-release",
    { preHandler: userGuard },
    async (req) => {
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
