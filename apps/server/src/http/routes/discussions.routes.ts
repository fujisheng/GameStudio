import fs from "node:fs";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  CapabilityCategorySchema,
  DiscussionModeSchema,
  DiscussionStatusSchema,
  SkillScopeSchema,
  TaskPrioritySchema,
  TaskTypeSchema,
  WorkflowStageDefSchema,
} from "@gamestudio/protocol";
import { ServiceError } from "../../services/json-helpers.js";
import {
  assertUserPermission,
  filterVisibleByProject,
  requireRunnerAuth,
  requireUserSession,
  validateInput,
  type AppContext,
} from "../middleware.js";

const CreateDiscussionBodySchema = z.object({
  projectId: z.string().min(1).nullable().optional(),
  title: z.string().trim().min(1),
  topicMd: z.string().default(""),
  mode: DiscussionModeSchema.default("readonly_plan"),
  capabilityIds: z.array(z.string().min(1)).default([]),
  preferredAgentId: z.string().min(1).nullable().optional(),
  runnerId: z.string().min(1).nullable().optional(),
});

const UpdateDiscussionBodySchema = z.object({
  title: z.string().trim().min(1).optional(),
  topicMd: z.string().optional(),
  summaryMd: z.string().optional(),
  mode: DiscussionModeSchema.optional(),
  status: DiscussionStatusSchema.optional(),
  capabilityIds: z.array(z.string().min(1)).optional(),
  preferredAgentId: z.string().min(1).nullable().optional(),
  runnerId: z.string().min(1).nullable().optional(),
});

const SendDiscussionMessageBodySchema = z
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

const PromoteToTaskBodySchema = z.object({
  projectId: z.string().min(1).optional(),
  title: z.string().trim().min(1).optional(),
  description: z.string().optional(),
  taskType: TaskTypeSchema.default("code"),
  priority: TaskPrioritySchema.default("p1"),
  requireFinalGate: z.boolean().default(false),
  capabilityIds: z.array(z.string().min(1)).optional(),
  preferredAgentId: z.string().min(1).nullable().optional(),
});

const PromoteToWorkflowBodySchema = z.object({
  projectId: z.string().min(1).optional(),
  templateId: z.string().min(1).optional(),
  customStages: z.array(WorkflowStageDefSchema).min(1).optional(),
  title: z.string().trim().min(1).optional(),
  goalMd: z.string().optional(),
  priority: TaskPrioritySchema.default("p1"),
});

const SaveCapabilityBodySchema = z.object({
  slug: z.string().trim().min(1),
  name: z.string().trim().min(1),
  description: z.string().optional(),
  scope: SkillScopeSchema.default("studio"),
  projectId: z.string().min(1).nullable().optional(),
  category: CapabilityCategorySchema.default("general"),
  requiredLocks: z.array(z.string().min(1)).default([]),
  contentMd: z.string().optional(),
});

/** 注册独立方案讨论室、附件传图及一键转化任务/工作流/能力包路由 */
export async function registerDiscussionRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): Promise<void> {
  const userGuard = requireUserSession(ctx);
  const runnerGuard = requireRunnerAuth(ctx);

  app.get("/api/discussions", { preHandler: userGuard }, async (req) => {
    const query = req.query as { projectId?: string; status?: string };
    const projectId =
      typeof query.projectId === "string" && query.projectId.trim()
        ? query.projectId.trim()
        : undefined;
    const status =
      typeof query.status === "string" && query.status.trim()
        ? validateInput(
            DiscussionStatusSchema,
            query.status.trim(),
            "INVALID_DISCUSSION_STATUS",
          )
        : undefined;

    assertUserPermission(ctx, req.authUser!, "view", projectId);
    const list = ctx.discussionService.listDiscussions({ projectId, status });
    return {
      discussions: filterVisibleByProject(
        ctx,
        req.authUser!,
        list,
        (d) => d.projectId,
      ),
    };
  });

  app.post("/api/discussions", { preHandler: userGuard }, async (req, reply) => {
    const body = validateInput(
      CreateDiscussionBodySchema,
      req.body ?? {},
      "INVALID_DISCUSSION_INPUT",
    );
    assertUserPermission(
      ctx,
      req.authUser!,
      "discuss",
      body.projectId ?? undefined,
    );
    const discussion = ctx.discussionService.createDiscussion({
      ...body,
      createdByUserId: req.authUser!.id,
    });
    ctx.wsHub.broadcastToWeb(discussion.projectId, {
      type: "discussion.updated",
      discussionId: discussion.id,
      projectId: discussion.projectId,
      status: discussion.status,
      activeRunId: discussion.activeRunId,
      ts: Date.now(),
    });
    return reply.status(201).send({ discussion });
  });

  app.get("/api/discussions/:id", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const detail = ctx.discussionService.getDiscussionDetail(id);
    assertUserPermission(
      ctx,
      req.authUser!,
      "view",
      detail.discussion.projectId ?? undefined,
    );
    return detail;
  });

  app.patch("/api/discussions/:id", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const current = ctx.discussionService.requireDiscussionById(id);
    assertUserPermission(
      ctx,
      req.authUser!,
      "discuss",
      current.projectId ?? undefined,
    );
    const body = validateInput(
      UpdateDiscussionBodySchema,
      req.body ?? {},
      "INVALID_DISCUSSION_PATCH",
    );
    const discussion = ctx.discussionService.updateDiscussion(id, body);
    ctx.wsHub.broadcastToWeb(discussion.projectId, {
      type: "discussion.updated",
      discussionId: discussion.id,
      projectId: discussion.projectId,
      status: discussion.status,
      activeRunId: discussion.activeRunId,
      ts: Date.now(),
    });
    return { discussion };
  });

  app.delete("/api/discussions/:id", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const current = ctx.discussionService.requireDiscussionById(id);
    assertUserPermission(
      ctx,
      req.authUser!,
      "discuss",
      current.projectId ?? undefined,
    );
    if (current.activeRunId) {
      ctx.wsHub.cancelDiscussionRun(current.id, current.activeRunId);
    }
    ctx.discussionService.deleteDiscussion(id);
    return { ok: true };
  });

  app.post(
    "/api/discussions/:id/attachments",
    { preHandler: userGuard },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const current = ctx.discussionService.requireDiscussionById(id);
      assertUserPermission(
        ctx,
        req.authUser!,
        "discuss",
        current.projectId ?? undefined,
      );

      const filePart = await req.file();
      if (!filePart) {
        throw new ServiceError(
          "Attachment multipart file is required",
          400,
          "MISSING_UPLOAD_FILE",
        );
      }

      const attachment = await ctx.discussionService.saveAttachmentStream(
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
    "/api/discussions/:id/attachments/:attachmentId",
    { preHandler: userGuard },
    async (req, reply) => {
      const { id, attachmentId } = req.params as {
        id: string;
        attachmentId: string;
      };
      const current = ctx.discussionService.requireDiscussionById(id);
      assertUserPermission(
        ctx,
        req.authUser!,
        "view",
        current.projectId ?? undefined,
      );
      const resolved = ctx.discussionService.getAttachmentFile(attachmentId);
      if (resolved.attachment.discussionId !== id) {
        throw new ServiceError(
          "Attachment does not belong to discussion",
          404,
          "ATTACHMENT_NOT_FOUND",
        );
      }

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

  // Runner 专用的讨论附件下载通道（仅需有效 Runner Bearer Token）
  app.get(
    "/api/runner/discussion-attachments/:attachmentId",
    { preHandler: runnerGuard },
    async (req, reply) => {
      const { attachmentId } = req.params as { attachmentId: string };
      const resolved = ctx.discussionService.getAttachmentFile(attachmentId);
      reply.header("Content-Type", resolved.attachment.mimeType);
      reply.header("X-Content-Type-Options", "nosniff");
      return reply.send(fs.createReadStream(resolved.absPath));
    },
  );

  app.post(
    "/api/discussions/:id/messages",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      const current = ctx.discussionService.requireDiscussionById(id);
      assertUserPermission(
        ctx,
        req.authUser!,
        "discuss",
        current.projectId ?? undefined,
      );
      const body = validateInput(
        SendDiscussionMessageBodySchema,
        req.body ?? {},
        "INVALID_DISCUSSION_MESSAGE_INPUT",
      );

      const prepared = ctx.discussionService.prepareHumanTurnAndRunStart({
        discussionId: id,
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
          discussionId: prepared.discussion.id,
          projectId: prepared.discussion.projectId,
          runnerId: prepared.runnerId,
          agentId: prepared.agentId,
          startMessage: prepared.runStart,
        });
        if (!dispatched) {
          warning = `Runner '${prepared.runnerId}' 当前连接异常，未成功发送给 CLI`;
        }
      }

      return {
        discussion: ctx.discussionService.requireDiscussionById(id),
        humanMessage: prepared.humanMessage,
        dispatched,
        runId: dispatched ? (prepared.runStart?.runId ?? null) : null,
        warning,
      };
    },
  );

  app.post(
    "/api/discussions/:id/cancel",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      const current = ctx.discussionService.requireDiscussionById(id);
      assertUserPermission(
        ctx,
        req.authUser!,
        "discuss",
        current.projectId ?? undefined,
      );
      if (current.activeRunId) {
        ctx.wsHub.cancelDiscussionRun(current.id, current.activeRunId);
      }
      return {
        ok: true,
        discussion: ctx.discussionService.requireDiscussionById(id),
      };
    },
  );

  app.post(
    "/api/discussions/:id/promote-task",
    { preHandler: userGuard },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const current = ctx.discussionService.requireDiscussionById(id);
      const body = validateInput(
        PromoteToTaskBodySchema,
        req.body ?? {},
        "INVALID_PROMOTE_TASK_INPUT",
      );
      const targetProjectId = body.projectId ?? current.projectId ?? undefined;
      assertUserPermission(ctx, req.authUser!, "task_manage", targetProjectId);

      const promoted = ctx.discussionService.promoteToTask(id, {
        ...body,
        creatorMemberId: ctx.memberIdentityService.resolveMemberIdForUser(
          req.authUser,
          ctx.producerMemberId,
        ),
      });

      const ts = Date.now();
      ctx.wsHub.broadcastTaskUpdated(promoted.task, ts);
      ctx.wsHub.broadcastToWeb(promoted.discussion.projectId, {
        type: "discussion.updated",
        discussionId: promoted.discussion.id,
        projectId: promoted.discussion.projectId,
        status: promoted.discussion.status,
        activeRunId: promoted.discussion.activeRunId,
        ts,
      });
      ctx.wsHub.dispatchReadyRuns();

      return reply.status(201).send(promoted);
    },
  );

  app.post(
    "/api/discussions/:id/promote-workflow",
    { preHandler: userGuard },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const current = ctx.discussionService.requireDiscussionById(id);
      const body = validateInput(
        PromoteToWorkflowBodySchema,
        req.body ?? {},
        "INVALID_PROMOTE_WORKFLOW_INPUT",
      );
      const targetProjectId = body.projectId ?? current.projectId ?? undefined;
      assertUserPermission(ctx, req.authUser!, "task_manage", targetProjectId);

      const promoted = ctx.discussionService.promoteToWorkflow(id, {
        ...body,
        createdByUserId: req.authUser!.id,
        creatorMemberId: ctx.memberIdentityService.resolveMemberIdForUser(
          req.authUser,
          ctx.producerMemberId,
        ),
      });

      const ts = Date.now();
      ctx.wsHub.broadcastTaskUpdated(promoted.epicTask, ts);
      for (const st of promoted.stageTasks) {
        ctx.wsHub.broadcastTaskUpdated(st, ts);
      }
      ctx.wsHub.broadcastToWeb(promoted.workflowRun.projectId, {
        type: "workflow.updated",
        workflowRunId: promoted.workflowRun.id,
        projectId: promoted.workflowRun.projectId,
        status: promoted.workflowRun.status,
        ts,
      });
      ctx.wsHub.broadcastToWeb(promoted.discussion.projectId, {
        type: "discussion.updated",
        discussionId: promoted.discussion.id,
        projectId: promoted.discussion.projectId,
        status: promoted.discussion.status,
        activeRunId: promoted.discussion.activeRunId,
        ts,
      });
      ctx.wsHub.dispatchReadyRuns();

      return reply.status(201).send(promoted);
    },
  );

  app.post(
    "/api/discussions/:id/save-capability",
    { preHandler: userGuard },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const current = ctx.discussionService.requireDiscussionById(id);
      const body = validateInput(
        SaveCapabilityBodySchema,
        req.body ?? {},
        "INVALID_SAVE_CAPABILITY_INPUT",
      );
      const scopeProjectId =
        body.scope === "project"
          ? (body.projectId ?? current.projectId ?? undefined)
          : undefined;
      assertUserPermission(
        ctx,
        req.authUser!,
        "capability_manage",
        scopeProjectId,
      );

      const skill = ctx.discussionService.saveAsCapability(id, body);
      ctx.wsHub.broadcastSkillsSync();
      return reply.status(201).send({ skill });
    },
  );
}
