import fs from "node:fs";
import type { FastifyInstance } from "fastify";
import {
  DISPATCH_IMAGE_MAX_BYTES,
  GetGlobalDispatchStateQuerySchema,
  ListGlobalDispatchMessagesQuerySchema,
  ResolveDispatchDecisionSchema,
  SendGlobalDispatchMessageSchema,
  StudioGlobalBoardQuerySchema,
} from "@gamestudio/protocol";
import { ServiceError } from "../../../services/json-helpers.js";
import {
  assertProjectVisible,
  assertUserPermission,
  requireUserSession,
  validateInput,
  type AppContext,
} from "../../middleware.js";

/** 注册跨项目总览、全局看板与全局调度会话路由 */
export function registerGlobalDispatchRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): void {
  const userGuard = requireUserSession(ctx);

  app.get("/api/dispatch/overview", { preHandler: userGuard }, async (req) => {
    const allowed = ctx.authService.getAccessibleProjectIds(req.authUser!);
    return ctx.dispatcherService.getOverview(allowed);
  });

  app.get(
    "/api/dispatch/global/board",
    { preHandler: userGuard },
    async (req) => {
      const allowed = ctx.authService.getAccessibleProjectIds(req.authUser!);
      const query = validateInput(StudioGlobalBoardQuerySchema, req.query ?? {});
      if (query.projectId) {
        assertProjectVisible(ctx, req.authUser!, query.projectId);
        assertUserPermission(ctx, req.authUser!, "view", query.projectId);
      }
      const actorMemberId = ctx.memberIdentityService.resolveMemberIdForUser(
        req.authUser!,
        ctx.producerMemberId,
      );
      return ctx.dispatcherService.getGlobalBoard(allowed, query, actorMemberId);
    },
  );

  app.get("/api/dispatch/global", { preHandler: userGuard }, async (req) => {
    const allowed = ctx.authService.getAccessibleProjectIds(req.authUser!);
    const query = validateInput(
      GetGlobalDispatchStateQuerySchema,
      req.query ?? {},
    );
    return ctx.dispatcherService.getGlobalThreadState(allowed, {
      messageLimit: query.messageLimit,
    });
  });

  app.get(
    "/api/dispatch/global/messages",
    { preHandler: userGuard },
    async (req) => {
      const allowed = ctx.authService.getAccessibleProjectIds(req.authUser!);
      const query = validateInput(
        ListGlobalDispatchMessagesQuerySchema,
        req.query ?? {},
      );
      return ctx.dispatcherService.listGlobalDispatchMessages(allowed, query);
    },
  );

  app.post(
    "/api/dispatch/global/attachments",
    { preHandler: userGuard },
    async (req, reply) => {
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
      const attachment =
        await ctx.dispatcherService.saveGlobalDispatchImageAttachment({
          uploadedByUserId: req.authUser!.id,
          fileName: filePart.filename || "image.png",
          mimeType: filePart.mimetype || "application/octet-stream",
          fileStream: filePart.file,
        });
      return reply.status(201).send({ attachment });
    },
  );

  app.get(
    "/api/dispatch/global/attachments/:attachmentId",
    { preHandler: userGuard },
    async (req, reply) => {
      const { attachmentId } = req.params as { attachmentId: string };
      const resolved =
        ctx.dispatcherService.getGlobalDispatchAttachmentFile(attachmentId);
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
    "/api/dispatch/global/messages",
    { preHandler: userGuard },
    async (req, reply) => {
      const allowed = ctx.authService.getAccessibleProjectIds(req.authUser!);
      const body = validateInput(SendGlobalDispatchMessageSchema, req.body);
      for (const pid of body.targetProjectIds) {
        assertProjectVisible(ctx, req.authUser!, pid);
        assertUserPermission(ctx, req.authUser!, "discuss", pid);
      }
      if (body.targetProjectIds.length === 0) {
        assertUserPermission(ctx, req.authUser!, "discuss");
      }
      const result = ctx.dispatcherService.sendGlobalUserMessage({
        text: body.text,
        targetProjectIds: body.targetProjectIds,
        attachmentIds: body.attachmentIds,
        ...(body.quotes?.length ? { quotes: body.quotes } : {}),
        authorUserId: req.authUser!.id,
        canManageProjects: ctx.authService.hasPermission(
          req.authUser!,
          "project_manage",
        ),
        allowedProjectIds: allowed,
      });
      return reply.status(202).send(result);
    },
  );

  app.post(
    "/api/dispatch/global/decisions/:messageId/resolve",
    { preHandler: userGuard },
    async (req) => {
      const { messageId } = req.params as { messageId: string };
      const allowed = ctx.authService.getAccessibleProjectIds(req.authUser!);
      const body = validateInput(ResolveDispatchDecisionSchema, req.body);
      return ctx.dispatcherService.resolveGlobalDecision(
        messageId,
        body,
        undefined,
        allowed,
        {
          authorUserId: req.authUser!.id,
          canManageProjects: ctx.authService.hasPermission(
            req.authUser!,
            "project_manage",
          ),
        },
      );
    },
  );
}
