import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  ArchiveBoardItemSchema,
  ConversationKindSchema,
  LockScopeSchema,
  RunMessageModeSchema,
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
  assertFound,
  ServiceError,
} from "../../services/json-helpers.js";
import { buildLockKey } from "../../services/lock-service.js";
import { TERMINAL_RUN_STATUSES } from "../../services/task-service.js";
import {
  assertUserPermission,
  filterVisibleByProject,
  requireUserSession,
  validateInput,
  type AppContext,
} from "../middleware.js";

const DAY_MS = 24 * 3600 * 1000;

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
  const activeConsultRun = ctx.taskService.findActiveConsultationRun(
    task.id,
    targetMemberId,
  );

  if (
    activeConsultRun &&
    ctx.wsHub.isRunnerConnected(activeConsultRun.runnerId)
  ) {
    const { delivered } = ctx.wsHub.deliverWakeupMessage({
      runnerId: activeConsultRun.runnerId,
      runId: activeConsultRun.id,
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
      return { delivered: true, runId: activeConsultRun.id };
    }
  }

  const cutoffMs = nowMs - DAY_MS;
  const recentRun = ctx.taskService.findRecentResumableExecutionRun(
    task.id,
    cutoffMs,
  );

  if (!recentRun || !recentRun.externalSessionId) {
    return { delivered: false, runId: null };
  }

  if (effective.agentId !== recentRun.agentId) {
    return { delivered: false, runId: null };
  }

  if (
    effective.preferredRunnerId !== null &&
    effective.preferredRunnerId !== recentRun.runnerId
  ) {
    return { delivered: false, runId: null };
  }

  const runner = ctx.runnerService.getRunnerById(recentRun.runnerId);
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

  const bindingLocalPath = ctx.taskService.findEnabledRunnerProjectBindingPath(
    task.projectId,
    runner.id,
  );

  if (!bindingLocalPath) {
    return { delivered: false, runId: null };
  }

  const skills = ctx.skillService.getSkillBundlePayload(effective.skillIds);
  const syncedSkillHashes: Record<string, string> = {};
  for (const skill of skills) {
    syncedSkillHashes[skill.skillId] = skill.contentHash;
  }

  const consultRun = ctx.taskService.createConsultationRunIfSlotAvailable({
    projectId: task.projectId,
    taskId: task.id,
    memberId: effective.memberId,
    runnerId: runner.id,
    adapterType: runner.adapterType,
    maxConcurrentRuns: runner.maxConcurrentRuns,
    agentId: effective.agentId,
    externalSessionId: recentRun.externalSessionId,
    syncedSkillHashes,
    nowMs,
  });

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
    localPath: bindingLocalPath,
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
    externalSessionId: recentRun.externalSessionId,
  };

  const dispatched = ctx.wsHub.dispatchRunStartDirect(
    runner.id,
    consultRun,
    startMessage,
    nowMs,
  );
  if (!dispatched) {
    ctx.taskService.deleteRunById(consultRun.id);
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
    const chats = ctx.taskService.listGlobalChats(projectId);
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
    const runs = ctx.taskService.listRunsForTask(task.id);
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
