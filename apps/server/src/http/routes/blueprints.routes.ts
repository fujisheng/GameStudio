import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  BlueprintDocKeySchema,
  BlueprintStageSchema,
  PlannedTaskItemSchema,
  type ActiveExecutionRunTarget,
} from "../../services/blueprint-service.js";
import {
  assertUserPermission,
  requireUserSession,
  validateInput,
  type AppContext,
} from "../middleware.js";

const UpdateBlueprintBodySchema = z.object({
  stage: BlueprintStageSchema.optional(),
  ideaMd: z.string().optional(),
  conceptDocMd: z.string().optional(),
  techDocMd: z.string().optional(),
  artDocMd: z.string().optional(),
  gameplayDocMd: z.string().optional(),
  qaDocMd: z.string().optional(),
  plannedTasks: z.array(PlannedTaskItemSchema).optional(),
  discussionId: z.string().nullable().optional(),
});

const ResearchConceptBodySchema = z.object({
  idea: z.string().optional(),
  runnerId: z.string().nullable().optional(),
});

const GenerateSpecsBodySchema = z.object({
  target: z.enum(["all", "tech", "art", "gameplay", "qa"]).optional(),
  customNote: z.string().optional(),
  runnerId: z.string().nullable().optional(),
});

const GenerateTasksBodySchema = z.object({
  customNote: z.string().optional(),
  runnerId: z.string().nullable().optional(),
});

const ReviseMidFlightBodySchema = z.object({
  targetDoc: BlueprintDocKeySchema,
  note: z.string().trim().min(1),
  updatedDocMd: z.string().optional(),
  createRevisionTask: z.boolean().optional(),
  notifyActiveRuns: z.enum(["none", "queue", "interrupt"]).optional(),
});

function cancelSupersededBlueprintTurn(
  ctx: AppContext,
  projectId: string,
  userId: string,
): void {
  const bp = ctx.blueprintService.getOrCreateBlueprint(projectId, userId);
  if (!bp.discussionId) {
    return;
  }
  const disc = ctx.discussionService.getDiscussionById(bp.discussionId);
  if (disc?.activeRunId) {
    ctx.wsHub.cancelDiscussionRun(disc.id, disc.activeRunId);
  }
}

function dispatchBlueprintTurn(
  ctx: AppContext,
  projectId: string,
  prepared: ReturnType<AppContext["blueprintService"]["startConceptResearch"]>,
  fallbackWarning: string,
) {
  let dispatched = false;
  let warning = prepared.warning;
  if (prepared.runnerId && prepared.runStart && prepared.agentId) {
    dispatched = ctx.wsHub.startDiscussionRun({
      discussionId: prepared.blueprint.discussionId!,
      projectId,
      runnerId: prepared.runnerId,
      agentId: prepared.agentId,
      startMessage: prepared.runStart,
    });
    if (!dispatched) {
      ctx.blueprintService.updateBlueprint(projectId, {
        pendingAiAction: null,
      });
      warning = fallbackWarning;
    }
  }
  return {
    blueprint: ctx.blueprintService.getOrCreateBlueprint(projectId),
    humanMessage: prepared.humanMessage,
    dispatched,
    warning,
  };
}

/** 注册面向零基础创作者的「五阶段研发蓝图」编排与中途修改闭环路由 */
export async function registerBlueprintRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): Promise<void> {
  const userGuard = requireUserSession(ctx);

  app.get(
    "/api/projects/:id/blueprint",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      assertUserPermission(ctx, req.authUser!, "view", id);
      const blueprint = ctx.blueprintService.getOrCreateBlueprint(
        id,
        req.authUser!.id,
      );
      return { blueprint };
    },
  );

  app.patch(
    "/api/projects/:id/blueprint",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      assertUserPermission(ctx, req.authUser!, "discuss", id);
      const body = validateInput(
        UpdateBlueprintBodySchema,
        req.body ?? {},
        "INVALID_BLUEPRINT_PATCH",
      );
      const blueprint = ctx.blueprintService.updateBlueprint(id, body);
      if (blueprint.discussionId) {
        ctx.wsHub.broadcastToWeb(id, {
          type: "discussion.updated",
          discussionId: blueprint.discussionId,
          projectId: id,
          status: "open",
          activeRunId: null,
          ts: Date.now(),
        });
      }
      return { blueprint };
    },
  );

  app.post(
    "/api/projects/:id/blueprint/research-concept",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      assertUserPermission(ctx, req.authUser!, "discuss", id);
      const body = validateInput(
        ResearchConceptBodySchema,
        req.body ?? {},
        "INVALID_RESEARCH_INPUT",
      );

      cancelSupersededBlueprintTurn(ctx, id, req.authUser!.id);
      const prepared = ctx.blueprintService.startConceptResearch({
        projectId: id,
        user: req.authUser!,
        idea: body.idea,
        runnerId: body.runnerId,
        isRunnerOnline: (rid) => ctx.wsHub.isRunnerConnected(rid),
      });

      return dispatchBlueprintTurn(
        ctx,
        id,
        prepared,
        "Runner 当前连接异常，已生成基线方案供手动调整",
      );
    },
  );

  app.post(
    "/api/projects/:id/blueprint/generate-specs",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      assertUserPermission(ctx, req.authUser!, "discuss", id);
      const body = validateInput(
        GenerateSpecsBodySchema,
        req.body ?? {},
        "INVALID_SPECS_INPUT",
      );

      cancelSupersededBlueprintTurn(ctx, id, req.authUser!.id);
      const prepared = ctx.blueprintService.generateSpecialtySpecs({
        projectId: id,
        user: req.authUser!,
        target: body.target,
        customNote: body.customNote,
        runnerId: body.runnerId,
        isRunnerOnline: (rid) => ctx.wsHub.isRunnerConnected(rid),
      });

      return dispatchBlueprintTurn(
        ctx,
        id,
        prepared,
        "Runner 连接异常，已先生成基础专项方案模板",
      );
    },
  );

  app.post(
    "/api/projects/:id/blueprint/generate-tasks",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      assertUserPermission(ctx, req.authUser!, "discuss", id);
      const body = validateInput(
        GenerateTasksBodySchema,
        req.body ?? {},
        "INVALID_TASK_PLAN_INPUT",
      );

      cancelSupersededBlueprintTurn(ctx, id, req.authUser!.id);
      const prepared = ctx.blueprintService.generateTaskPlan({
        projectId: id,
        user: req.authUser!,
        customNote: body.customNote,
        runnerId: body.runnerId,
        isRunnerOnline: (rid) => ctx.wsHub.isRunnerConnected(rid),
      });

      return dispatchBlueprintTurn(
        ctx,
        id,
        prepared,
        "Runner 连接异常，已先生成默认可执行任务表",
      );
    },
  );

  app.post(
    "/api/projects/:id/blueprint/launch",
    { preHandler: userGuard },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      assertUserPermission(ctx, req.authUser!, "task_manage", id);
      cancelSupersededBlueprintTurn(ctx, id, req.authUser!.id);

      const launched = ctx.blueprintService.launchExecutionFromPlan({
        projectId: id,
        creatorMemberId: ctx.memberIdentityService.resolveMemberIdForUser(
          req.authUser,
          ctx.producerMemberId,
        ),
        actorUserId: req.authUser!.id,
      });

      const ts = Date.now();
      ctx.wsHub.broadcastTaskUpdated(launched.epicTask, ts);
      for (const st of launched.stageTasks) {
        ctx.wsHub.broadcastTaskUpdated(st, ts);
      }
      if (launched.blueprint.discussionId) {
        ctx.wsHub.broadcastToWeb(id, {
          type: "discussion.updated",
          discussionId: launched.blueprint.discussionId,
          projectId: id,
          status: "open",
          activeRunId: null,
          ts,
        });
      }
      ctx.wsHub.dispatchReadyRuns();

      return reply.status(201).send(launched);
    },
  );

  app.post(
    "/api/projects/:id/blueprint/revise",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      assertUserPermission(ctx, req.authUser!, "discuss", id);
      const body = validateInput(
        ReviseMidFlightBodySchema,
        req.body ?? {},
        "INVALID_BLUEPRINT_REVISION",
      );
      if (body.createRevisionTask !== false) {
        assertUserPermission(ctx, req.authUser!, "task_manage", id);
      }

      const result = ctx.blueprintService.applyMidFlightRevision(id, body, {
        creatorMemberId: ctx.memberIdentityService.resolveMemberIdForUser(
          req.authUser,
          ctx.producerMemberId,
        ),
        getActiveProjectRuns: (projectId): ActiveExecutionRunTarget[] => {
          const rows = ctx.db
            .prepare(
              `SELECT tr.id AS run_id, tr.task_id AS task_id, tr.runner_id AS runner_id
               FROM task_runs tr
               WHERE tr.project_id = ?
                 AND tr.run_kind = 'execution'
                 AND tr.status IN ('starting', 'running', 'waiting_input')`,
            )
            .all(projectId) as Array<{
            run_id: string;
            task_id: string;
            runner_id: string;
          }>;
          return rows.map((r) => ({
            runId: r.run_id,
            taskId: r.task_id,
            runnerId: r.runner_id,
          }));
        },
        notifyActiveRun: (target, mode, noteMd) => {
          const conv = ctx.conversationService.getOrCreateConversation(
            id,
            target.taskId,
            "task_session",
          );
          const msg = ctx.conversationService.appendMessage({
            conversationId: conv.id,
            senderMemberId: ctx.memberIdentityService.resolveMemberIdForUser(
              req.authUser,
              ctx.producerMemberId,
            ),
            senderKind: "human",
            msgType: "spec_change",
            bodyMd: noteMd,
            payload: { mode, source: "mid_flight_revision" },
          });
          const res = ctx.wsHub.deliverWakeupMessage({
            runnerId: target.runnerId,
            runId: target.runId,
            mode,
            messageMd: noteMd,
            messageId: msg.id,
            payload: {
              kind: "spec_change",
              mode,
            },
          });
          return res.delivered;
        },
        dispatchReadyRuns: () => {
          ctx.wsHub.dispatchReadyRuns();
        },
      });

      const ts = Date.now();
      if (result.createdTask) {
        ctx.wsHub.broadcastTaskUpdated(result.createdTask, ts);
      }
      if (result.blueprint.discussionId) {
        ctx.wsHub.broadcastToWeb(id, {
          type: "discussion.updated",
          discussionId: result.blueprint.discussionId,
          projectId: id,
          status: "open",
          activeRunId: null,
          ts,
        });
      }

      return result;
    },
  );
}
