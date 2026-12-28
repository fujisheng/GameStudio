import fs from "node:fs";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  DISPATCH_IMAGE_MAX_BYTES,
  ResolveDispatchDecisionSchema,
  SendDispatchMessageSchema,
} from "@gamestudio/protocol";
import { ServiceError } from "../../../services/json-helpers.js";
import {
  assertProjectVisible,
  assertUserPermission,
  requireUserSession,
  validateInput,
  type AppContext,
} from "../../middleware.js";

const UpdateThreadSettingsSchema = z.object({
  dispatcherAgent: z.string().trim().min(1).nullable().optional(),
  dispatcherModel: z.string().nullable().optional(),
  status: z
    .enum([
      "idle",
      "planning",
      "working",
      "needs_you",
      "new_outcome",
      "error",
      "paused",
    ])
    .optional(),
});

const GetExecutionTraceQuerySchema = z.object({
  capsuleMessageId: z.string().trim().min(1).optional(),
  scope: z.enum(["latest", "all"]).optional(),
  ticketId: z.string().trim().min(1).optional(),
  workItemId: z.string().trim().min(1).optional(),
});

const GetDispatchStateQuerySchema = z.object({
  messageLimit: z.coerce.number().int().min(1).max(200).optional(),
});

const ListDispatchMessagesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  beforeCursor: z.string().trim().min(1).max(200).optional(),
  afterCursor: z.string().trim().min(1).max(200).optional(),
  aroundMessageId: z.string().trim().min(1).max(200).optional(),
});

/** 注册项目级调度会话、执行轨迹、纯只读决策列表与显式对账/恢复/压缩路由 */
export function registerProjectThreadRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): void {
  const userGuard = requireUserSession(ctx);

  app.get(
    "/api/projects/:projectId/dispatch",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = validateInput(GetDispatchStateQuerySchema, req.query ?? {});
      return ctx.dispatcherService.getThreadStateAsync(projectId, {
        messageLimit: query.messageLimit,
      });
    },
  );

  app.get(
    "/api/projects/:projectId/dispatch/messages",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = validateInput(
        ListDispatchMessagesQuerySchema,
        req.query ?? {},
      );
      return ctx.dispatcherService.listDispatchMessages(projectId, query);
    },
  );

  app.get(
    "/api/projects/:projectId/dispatch/trace",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = validateInput(
        GetExecutionTraceQuerySchema,
        req.query ?? {},
      );
      return ctx.dispatcherService.getProjectExecutionTrace(projectId, {
        capsuleMessageId: query.capsuleMessageId,
        scope: query.scope,
        ticketId: query.ticketId,
        workItemId: query.workItemId,
      });
    },
  );

  // Strictly read-only query; stale decision reconciliation lives on POST /decisions/reconcile
  app.get(
    "/api/projects/:projectId/decisions",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const q = (req.query ?? {}) as { includeLegacyInbox?: string };
      const includeLegacyInbox =
        q.includeLegacyInbox !== "false" && q.includeLegacyInbox !== "0";
      const canManageOrg = ctx.memberOrgAclService.hasOrgPermission(
        req.authUser!,
        "manage_org",
        projectId,
      );
      return ctx.dispatcherService.getProjectDecisions(projectId, {
        includeLegacyInbox,
        canManageOrg,
        workItemService: ctx.workItemService,
        orgGraphService: ctx.orgGraphService,
        gateService: ctx.gateService,
        blockerService: ctx.blockerService,
      });
    },
  );

  // Explicit write entry to reconcile stale decision cards for a project
  app.post(
    "/api/projects/:projectId/decisions/reconcile",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      return ctx.dispatcherService.reconcileStaleDecisions(projectId);
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/attachments",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);

      let filePart;
      try {
        filePart = await req.file({
          limits: {
            fileSize: DISPATCH_IMAGE_MAX_BYTES,
            files: 1,
          },
        });
      } catch (err) {
        if (
          err &&
          typeof err === "object" &&
          "code" in err &&
          (err as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE"
        ) {
          throw new ServiceError(
            `单张图片不能超过 ${Math.round(DISPATCH_IMAGE_MAX_BYTES / (1024 * 1024))}MB`,
            413,
            "IMAGE_TOO_LARGE",
          );
        }
        throw err;
      }

      if (!filePart) {
        throw new ServiceError(
          "请先选择要上传的图片文件",
          400,
          "MISSING_UPLOAD_FILE",
        );
      }

      const attachment = await ctx.dispatcherService.saveDispatchImageAttachment({
        projectId,
        uploadedByUserId: req.authUser!.id,
        fileName: filePart.filename || "image.png",
        mimeType: filePart.mimetype || "application/octet-stream",
        fileStream: filePart.file,
      });
      return reply.status(201).send({ attachment });
    },
  );

  app.get(
    "/api/projects/:projectId/dispatch/attachments/:attachmentId",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, attachmentId } = req.params as {
        projectId: string;
        attachmentId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);

      const resolved = ctx.dispatcherService.getDispatchAttachmentFile(
        projectId,
        attachmentId,
      );
      const safeAsciiName = resolved.attachment.name.replace(
        /[^\x20-\x7e]|["\\]/g,
        "_",
      );
      const encodedName = encodeURIComponent(resolved.attachment.name);
      reply.header("Content-Type", resolved.attachment.mimeType);
      reply.header("X-Content-Type-Options", "nosniff");
      reply.header("Content-Security-Policy", "sandbox; default-src 'none'");
      reply.header("Cache-Control", "private, max-age=300");
      reply.header(
        "Content-Disposition",
        `inline; filename="${safeAsciiName}"; filename*=UTF-8''${encodedName}`,
      );
      return reply.send(fs.createReadStream(resolved.absPath));
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/messages",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(SendDispatchMessageSchema, req.body);
      const authorMemberId = ctx.memberIdentityService.resolveMemberIdForUser(
        req.authUser,
        ctx.producerMemberId,
      );
      const sendOpts = {
        ...(body.mode !== undefined ? { mode: body.mode } : {}),
        ...(body.quotes?.length ? { quotes: body.quotes } : {}),
        author: { userId: req.authUser!.id, memberId: authorMemberId },
      };
      const result = ctx.dispatcherService.sendUserMessage(
        projectId,
        body.text,
        body.attachmentIds,
        sendOpts,
      );
      try {
        ctx.orgMessageBus.mirrorDispatchMentions(
          projectId,
          body.text,
          { userId: req.authUser!.id, memberId: authorMemberId },
          result.receipt.messageId,
        );
      } catch {
        // Non-fatal: classic dispatch send already succeeded
      }
      return reply.status(202).send(result);
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/decisions/:messageId/resolve",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, messageId } = req.params as {
        projectId: string;
        messageId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(ResolveDispatchDecisionSchema, req.body);
      const actorMemberId = ctx.memberIdentityService.resolveMemberIdForUser(
        req.authUser,
        ctx.producerMemberId,
      );
      return ctx.dispatcherService.resolveDecision(
        projectId,
        messageId,
        body,
        undefined,
        { userId: req.authUser!.id, memberId: actorMemberId },
      );
    },
  );

  app.patch(
    "/api/projects/:projectId/dispatch/settings",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "project_manage", projectId);
      const body = validateInput(UpdateThreadSettingsSchema, req.body);
      const thread = ctx.dispatcherService.updateProjectThreadSettings(
        projectId,
        body,
      );
      return {
        thread,
        pendingCoordinatorSwitch:
          ctx.dispatcherService.getPendingCoordinatorSwitch(projectId),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/recover",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      return ctx.dispatcherService.recoverInterruptedThread(projectId);
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/compact",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      return ctx.dispatcherService.compactProjectHistory(projectId);
    },
  );

  app.get(
    "/api/projects/:projectId/dispatch/metrics",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return ctx.dispatcherService.getProjectMetrics(projectId);
    },
  );
}
