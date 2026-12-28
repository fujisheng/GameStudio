import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  CreateOrgThreadInputSchema,
  ListOrgThreadsQuerySchema,
  OrgConcludeGroupInputSchema,
  OrgCreateGroupInputSchema,
  UpdateOrgDeliveryInputSchema,
  UpdateOrgThreadInputSchema,
} from "@gamestudio/protocol";
import { PostOrgMessageWithMentionsInputSchema } from "../../../org/org-message-bus.js";
import {
  assertProjectVisible,
  assertUserPermission,
  validateInput,
  type AppContext,
} from "../../middleware.js";
import { ServiceError } from "../../../services/json-helpers.js";
import { actorFromRequest, isProjectOwnerUser, type OrgRouteGuards } from "./shared.js";

/** Registers Org Inbox, Threads, Messages, Deliveries, and Director Digest routes (12 routes). */
export function registerOrgMessagingRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  guards: OrgRouteGuards,
): void {
  const { userGuard, bridgeReadGuard } = guards;

  // ==================== Personal Inbox ====================

  app.get("/api/org/inbox", { preHandler: bridgeReadGuard }, async (req) => {
    const user = req.authUser!;
    const q = (req.query ?? {}) as { includeRead?: string };
    const memberId = ctx.memberIdentityService.resolveMemberIdForUser(user, ctx.producerMemberId);
    const allowed = ctx.authService.getAccessibleProjectIds(user);
    const pmInbox = ctx.workItemService.listPersonalInbox(user, memberId, allowed);
    const msgInbox = ctx.orgMessageBus.listUserInboxDeliveries(user, memberId, allowed, {
      includeRead: q.includeRead === "true",
    });
    const allProjectIds = (
      ctx.db.prepare("SELECT id FROM projects").all() as Array<{ id: string }>
    )
      .map((r) => r.id)
      .filter((pid) => (!allowed || allowed.has(pid)) && ctx.memberOrgAclService.hasOrgPermission(user, "manage_org", pid));
    const pendingMemberProposals = ctx.orgGraphService.listPendingProposalsForProjects(allProjectIds);
    return {
      ...pmInbox,
      deliveries: msgInbox.deliveries,
      directorDigests: msgInbox.directorDigests,
      pendingMemberProposals,
      unreadMentions: msgInbox.unreadMentions,
      unreadMessages: msgInbox.unreadMessages,
    };
  });

  // ==================== Org Threads, Messages, Deliveries & Director Digest ====================

  app.get(
    "/api/projects/:projectId/org/threads",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = validateInput(
        ListOrgThreadsQuerySchema,
        req.query ?? {},
        "INVALID_THREADS_QUERY",
      );
      const actor = actorFromRequest(ctx, req);
      return {
        threads: ctx.orgMessageBus.listThreads(
          projectId,
          {
            ...actor,
            user: req.authUser!,
          },
          query,
        ),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/org/threads",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "message", projectId);
      const body = validateInput(CreateOrgThreadInputSchema, req.body);
      const actor = actorFromRequest(ctx, req);
      const thread = ctx.orgMessageBus.createThread(projectId, body, {
        ...actor,
        user: req.authUser!,
      });
      return reply.status(201).send({ thread });
    },
  );

  app.post(
    "/api/projects/:projectId/org/groups/dynamic",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "create_group", projectId);
      const body = validateInput(OrgCreateGroupInputSchema, req.body);
      const actor = actorFromRequest(ctx, req);
      const created = ctx.orgMessageBus.createDynamicGroupThread(projectId, body, {
        ...actor,
        user: req.authUser!,
      });
      return reply.status(201).send(created);
    },
  );

  app.post(
    "/api/projects/:projectId/org/threads/:threadId/conclude",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, threadId } = req.params as { projectId: string; threadId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "message", projectId);
      const body = validateInput(
        OrgConcludeGroupInputSchema.omit({ threadId: true }),
        req.body ?? {},
      );
      const actor = actorFromRequest(ctx, req);
      const thread = ctx.orgMessageBus.getThread(projectId, threadId, {
        ...actor,
        user: req.authUser!,
      });
      const canConclude =
        isProjectOwnerUser(ctx, projectId, actor.userId, actor.memberId) ||
        ctx.memberOrgAclService.hasOrgPermission(req.authUser!, "create_group", projectId) ||
        thread.createdByMemberId === actor.memberId ||
        thread.ownerMemberId === actor.memberId;
      if (!canConclude) {
        throw new ServiceError("无权结束此动态群聊", 403, "GROUP_CONCLUDE_FORBIDDEN");
      }
      return ctx.orgMessageBus.concludeDynamicGroupThread(projectId, threadId, body, {
        ...actor,
        user: req.authUser!,
      });
    },
  );

  app.patch(
    "/api/projects/:projectId/org/threads/:threadId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, threadId } = req.params as { projectId: string; threadId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "message", projectId);
      const body = validateInput(UpdateOrgThreadInputSchema, req.body ?? {});
      const actor = actorFromRequest(ctx, req);
      const thread = ctx.orgMessageBus.updateThread(projectId, threadId, body, {
        ...actor,
        user: req.authUser!,
      });
      return { thread };
    },
  );

  app.post(
    "/api/projects/:projectId/org/threads/:threadId/archive",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, threadId } = req.params as { projectId: string; threadId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "message", projectId);
      const actor = actorFromRequest(ctx, req);
      const thread = ctx.orgMessageBus.archiveThread(projectId, threadId, {
        ...actor,
        user: req.authUser!,
      });
      return { thread };
    },
  );

  app.post(
    "/api/projects/:projectId/org/threads/:threadId/restore",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, threadId } = req.params as { projectId: string; threadId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "message", projectId);
      const actor = actorFromRequest(ctx, req);
      const thread = ctx.orgMessageBus.restoreThread(projectId, threadId, {
        ...actor,
        user: req.authUser!,
      });
      return { thread };
    },
  );

  app.get(
    "/api/projects/:projectId/org/threads/:threadId/messages",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, threadId } = req.params as { projectId: string; threadId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const q = (req.query ?? {}) as { messageId?: string; limit?: string };
      const actor = actorFromRequest(ctx, req);
      const msgId = typeof q.messageId === "string" ? q.messageId.trim() : "";
      if (msgId) {
        const detail = ctx.orgMessageBus.getThreadMessage(projectId, threadId, msgId, {
          ...actor,
          user: req.authUser!,
        });
        return {
          thread: detail.thread,
          message: detail.message,
          messages: [detail.message],
        };
      }
      const rawLimit = q.limit ? Number(q.limit) : undefined;
      const limit = rawLimit && Number.isFinite(rawLimit) ? rawLimit : undefined;
      return ctx.orgMessageBus.listThreadMessages(
        projectId,
        threadId,
        {
          ...actor,
          user: req.authUser!,
        },
        limit,
      );
    },
  );

  app.post(
    "/api/projects/:projectId/org/threads/:threadId/messages",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, threadId } = req.params as { projectId: string; threadId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "message", projectId);
      const body = validateInput(PostOrgMessageWithMentionsInputSchema, req.body);
      const actor = actorFromRequest(ctx, req);
      const res = ctx.orgMessageBus.postMessage(projectId, threadId, body, {
        ...actor,
        user: req.authUser!,
      });
      return reply.status(res.deduplicated ? 200 : 201).send(res);
    },
  );

  app.post(
    "/api/org/deliveries/mark-all-read",
    { preHandler: userGuard },
    async (req) => {
      const body = validateInput(
        z.object({ projectId: z.string().trim().min(1).optional() }),
        req.body ?? {},
      );
      const actor = actorFromRequest(ctx, req);
      const updatedCount = ctx.orgMessageBus.markAllDeliveriesRead(
        actor.memberId,
        actor.userId,
        body.projectId,
      );
      return { ok: true, updatedCount };
    },
  );

  app.post(
    "/api/org/deliveries/:messageId/:action",
    { preHandler: userGuard },
    async (req) => {
      const { messageId, action } = req.params as { messageId: string; action: string };
      if (action !== "read" && action !== "act" && action !== "dismiss") {
        throw new ServiceError("Invalid delivery action", 400, "INVALID_DELIVERY_ACTION");
      }
      const body = validateInput(UpdateOrgDeliveryInputSchema, req.body ?? {});
      const actor = actorFromRequest(ctx, req);
      return {
        delivery: ctx.orgMessageBus.updateDeliveryStatus(
          messageId,
          actor.memberId,
          actor.userId,
          action,
          body.expectedVersion,
        ),
      };
    },
  );

  app.get(
    "/api/projects/:projectId/org/director/digest",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const q = (req.query ?? {}) as { windowHours?: string };
      const windowHours = q.windowHours ? Number(q.windowHours) : undefined;
      return {
        digest: ctx.directorDigestService.generateProjectDigest(projectId, {
          ...(windowHours && Number.isFinite(windowHours) ? { windowHours } : {}),
        }),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/org/director/digest/deliver",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "message", projectId);
      const body = validateInput(
        z.object({ force: z.boolean().optional(), windowHours: z.number().int().min(1).max(168).optional() }),
        req.body ?? {},
      );
      return ctx.directorDigestService.deliverDailyDigest(projectId, {
        force: body.force ?? true,
        windowHours: body.windowHours,
        actorUserId: req.authUser!.id,
      });
    },
  );
}
