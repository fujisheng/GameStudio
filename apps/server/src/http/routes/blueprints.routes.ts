import fs from "node:fs";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { DiscussionModeSchema } from "@gamestudio/protocol";
import {
  BlueprintDocKeySchema,
  BlueprintStageSchema,
  PlannedTaskItemSchema,
} from "../../services/blueprint-service.js";
import { ServiceError } from "../../services/json-helpers.js";
import {
  assertProjectVisible,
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

const UpdateBlueprintChatBodySchema = z.object({
  mode: DiscussionModeSchema.optional(),
  capabilityIds: z.array(z.string().min(1)).optional(),
  preferredAgentId: z.string().min(1).nullable().optional(),
  runnerId: z.string().min(1).nullable().optional(),
});

const SendBlueprintChatMessageBodySchema = z
  .object({
    bodyMd: z.string().default(""),
    attachmentIds: z.array(z.string().min(1)).default([]),
    capabilityIds: z.array(z.string().min(1)).optional(),
    preferredAgentId: z.string().min(1).nullable().optional(),
    mode: DiscussionModeSchema.optional(),
    runnerId: z.string().min(1).nullable().optional(),
  })
  .refine(
    (data) => data.bodyMd.trim().length > 0 || data.attachmentIds.length > 0,
    {
      message: "Message bodyMd or attachmentIds is required",
      path: ["bodyMd"],
    },
  );

function cancelSupersededBlueprintTurn(
  ctx: AppContext,
  projectId: string,
  userId: string,
): void {
  const active = ctx.blueprintService.getActiveChatRun(projectId, userId);
  if (active.activeRunId) {
    ctx.wsHub.cancelDiscussionRun(active.sessionId, active.activeRunId);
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
      assertProjectVisible(ctx, req.authUser!, id);
      assertUserPermission(ctx, req.authUser!, "view", id);
      return ctx.blueprintService.getBlueprintChat(id, req.authUser!.id);
    },
  );

  app.get(
    "/api/projects/:id/blueprint/chat",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      assertProjectVisible(ctx, req.authUser!, id);
      assertUserPermission(ctx, req.authUser!, "view", id);
      return ctx.blueprintService.getBlueprintChat(id, req.authUser!.id);
    },
  );

  app.patch(
    "/api/projects/:id/blueprint/chat",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      assertProjectVisible(ctx, req.authUser!, id);
      assertUserPermission(ctx, req.authUser!, "discuss", id);
      const body = validateInput(
        UpdateBlueprintChatBodySchema,
        req.body ?? {},
        "INVALID_BLUEPRINT_CHAT_PATCH",
      );
      const result = ctx.blueprintService.updateBlueprintChat(
        id,
        body,
        req.authUser!.id,
      );
      ctx.wsHub.broadcastToWeb(id, {
        type: "discussion.updated",
        discussionId: result.chat.sessionId,
        projectId: id,
        status: result.chat.status,
        activeRunId: result.chat.activeRunId,
        ts: Date.now(),
      });
      return result;
    },
  );

  app.post(
    "/api/projects/:id/blueprint/chat/messages",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      assertProjectVisible(ctx, req.authUser!, id);
      assertUserPermission(ctx, req.authUser!, "discuss", id);
      const body = validateInput(
        SendBlueprintChatMessageBodySchema,
        req.body ?? {},
        "INVALID_BLUEPRINT_CHAT_MESSAGE",
      );
      const prepared = ctx.blueprintService.sendBlueprintChatMessage({
        projectId: id,
        user: req.authUser!,
        bodyMd: body.bodyMd,
        attachmentIds: body.attachmentIds,
        capabilityIds: body.capabilityIds,
        preferredAgentId: body.preferredAgentId,
        mode: body.mode,
        runnerId: body.runnerId,
        isRunnerOnline: (rid) => ctx.wsHub.isRunnerConnected(rid),
      });

      let dispatched = false;
      let warning = prepared.warning;
      if (prepared.runnerId && prepared.runStart && prepared.agentId) {
        dispatched = ctx.wsHub.startDiscussionRun({
          discussionId: prepared.sessionId,
          projectId: id,
          runnerId: prepared.runnerId,
          agentId: prepared.agentId,
          startMessage: prepared.runStart,
        });
        if (!dispatched) {
          warning = `Runner '${prepared.runnerId}' 当前连接异常，未成功发送给 CLI`;
        }
      }

      const refreshed = ctx.blueprintService.getBlueprintChat(
        id,
        req.authUser!.id,
      );
      return {
        blueprint: refreshed.blueprint,
        chat: refreshed.chat,
        humanMessage: prepared.humanMessage,
        dispatched,
        runId: dispatched ? (prepared.runStart?.runId ?? null) : null,
        warning,
      };
    },
  );

  app.post(
    "/api/projects/:id/blueprint/chat/cancel",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      assertProjectVisible(ctx, req.authUser!, id);
      assertUserPermission(ctx, req.authUser!, "discuss", id);
      const active = ctx.blueprintService.getActiveChatRun(
        id,
        req.authUser!.id,
      );
      if (active.activeRunId) {
        ctx.wsHub.cancelDiscussionRun(active.sessionId, active.activeRunId);
      }
      if (active.blueprint.pendingAiAction) {
        ctx.blueprintService.updateBlueprint(id, { pendingAiAction: null });
      }
      const refreshed = ctx.blueprintService.getBlueprintChat(
        id,
        req.authUser!.id,
      );
      return {
        ok: true,
        blueprint: refreshed.blueprint,
        chat: refreshed.chat,
      };
    },
  );

  app.post(
    "/api/projects/:id/blueprint/chat/attachments",
    { preHandler: userGuard },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      assertProjectVisible(ctx, req.authUser!, id);
      assertUserPermission(ctx, req.authUser!, "discuss", id);
      const filePart = await req.file();
      if (!filePart) {
        throw new ServiceError(
          "Attachment multipart file is required",
          400,
          "MISSING_UPLOAD_FILE",
        );
      }
      const attachment = await ctx.blueprintService.saveBlueprintAttachmentStream(
        id,
        req.authUser!.id,
        filePart.filename || "attachment",
        filePart.mimetype || "application/octet-stream",
        filePart.file,
      );
      return reply.status(201).send({ attachment });
    },
  );

  app.get(
    "/api/projects/:id/blueprint/chat/attachments/:attachmentId",
    { preHandler: userGuard },
    async (req, reply) => {
      const { id, attachmentId } = req.params as {
        id: string;
        attachmentId: string;
      };
      assertProjectVisible(ctx, req.authUser!, id);
      assertUserPermission(ctx, req.authUser!, "view", id);
      const resolved = ctx.blueprintService.getBlueprintAttachmentFile(
        id,
        attachmentId,
        req.authUser!.id,
      );
      const safeAsciiName = resolved.attachment.name.replace(
        /[^\x20-\x7e]|["\\]/g,
        "_",
      );
      const encodedName = encodeURIComponent(resolved.attachment.name);
      reply.header("Content-Type", resolved.attachment.mimeType);
      reply.header("X-Content-Type-Options", "nosniff");
      reply.header(
        "Content-Disposition",
        `${resolved.attachment.isImage ? "inline" : "attachment"}; filename="${safeAsciiName}"; filename*=UTF-8''${encodedName}`,
      );
      return reply.send(fs.createReadStream(resolved.absPath));
    },
  );

  app.patch(
    "/api/projects/:id/blueprint",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      assertProjectVisible(ctx, req.authUser!, id);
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
      assertProjectVisible(ctx, req.authUser!, id);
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
      assertProjectVisible(ctx, req.authUser!, id);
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
      assertProjectVisible(ctx, req.authUser!, id);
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
      assertProjectVisible(ctx, req.authUser!, id);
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
      assertProjectVisible(ctx, req.authUser!, id);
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
        getActiveProjectRuns: (projectId) =>
          ctx.blueprintService.getActiveExecutionRuns(projectId),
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
