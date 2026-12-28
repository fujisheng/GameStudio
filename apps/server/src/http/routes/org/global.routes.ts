import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  CreateOrgThreadInputSchema,
  ListOrgThreadsQuerySchema,
  OrgProjectPermissionsMapSchema,
  STUDIO_GLOBAL_SCOPE_ID,
  UpdateOrgThreadInputSchema,
} from "@gamestudio/protocol";
import { PostOrgMessageWithMentionsInputSchema } from "../../../org/org-message-bus.js";
import { validateInput, type AppContext } from "../../middleware.js";
import { ServiceError } from "../../../services/json-helpers.js";
import {
  actorFromRequest,
  assertOrgModelSelectionAllowed,
  type OrgRouteGuards,
} from "./shared.js";

const CreateGlobalMemberBodySchema = z.object({
  templateIdOrSlug: z.string().trim().min(1).optional(),
  kind: z.enum(["human", "bot"]).optional(),
  displayName: z.string().trim().min(1).max(80).optional(),
  title: z.string().trim().max(80).optional(),
  orgRole: z.string().trim().min(1).max(40).optional(),
  userId: z.string().trim().min(1).nullable().optional(),
  avatar: z.record(z.unknown()).optional(),
  behaviorProfile: z.string().trim().min(1).max(40).optional(),
  charterMd: z.string().max(12000).optional(),
  neverRules: z.array(z.string().trim().min(1).max(240)).max(32).optional(),
  readScope: z.record(z.unknown()).optional(),
  turnModelPrefs: z.record(z.unknown()).optional(),
  dispatchPrefs: z.record(z.unknown()).optional(),
  autonomy: z.string().trim().min(1).max(40).optional(),
  budget: z.record(z.unknown()).optional(),
  permissions: OrgProjectPermissionsMapSchema.partial().optional(),
  overrides: z.record(z.unknown()).optional(),
});

/** Registers Global Scope Org Member & Multi-Bot Thread routes (10 routes). */
export function registerOrgGlobalRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  guards: OrgRouteGuards,
): void {
  const { userGuard } = guards;
  const scopeId = STUDIO_GLOBAL_SCOPE_ID;

  // ==================== Global Org Members ====================

  app.get("/api/org/global/members", { preHandler: userGuard }, async (req) => {
    const members = ctx.memberTemplateService.ensureStudioHumanMembersInGlobalScope();
    return {
      members,
      effectivePermissions: ctx.memberOrgAclService.getEffectivePermissionsForUser(
        req.authUser!,
        scopeId,
      ),
    };
  });

  app.post("/api/org/global/members", { preHandler: userGuard }, async (req, reply) => {
    ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", scopeId);
    const body = validateInput(CreateGlobalMemberBodySchema, req.body ?? {});
    ctx.memberTemplateService.ensureStudioHumanMembersInGlobalScope();
    if (body.turnModelPrefs !== undefined) {
      assertOrgModelSelectionAllowed(ctx, body.turnModelPrefs);
    }
    if (body.templateIdOrSlug) {
      const member = ctx.memberTemplateService.instantiateMemberFromTemplate(scopeId, {
        templateIdOrSlug: body.templateIdOrSlug,
        kind: body.kind,
        displayName: body.displayName,
        title: body.title,
        orgRole: body.orgRole,
        userId: body.userId ?? null,
        avatar: body.avatar,
        permissionsOverride: body.permissions,
        overrides: body.overrides,
        preserveOrgMode: true,
        botProfileOverrides:
          body.behaviorProfile ||
          body.charterMd !== undefined ||
          body.neverRules ||
          body.readScope ||
          body.turnModelPrefs ||
          body.dispatchPrefs ||
          body.autonomy ||
          body.budget
            ? {
                behaviorProfile: body.behaviorProfile,
                charterMd: body.charterMd,
                neverRules: body.neverRules,
                readScope: body.readScope,
                turnModelPrefs: body.turnModelPrefs,
                dispatchPrefs: body.dispatchPrefs,
                autonomy: body.autonomy,
                budget: body.budget,
              }
            : undefined,
      });
      return reply.status(201).send({ member });
    }
    if (!body.kind || !body.displayName) {
      throw new ServiceError(
        "创建全局成员需要提供 templateIdOrSlug，或同时提供 kind 与 displayName",
        400,
        "VALIDATION_ERROR",
      );
    }
    const res = ctx.memberTemplateService.createBlankProjectMember(scopeId, {
      kind: body.kind,
      displayName: body.displayName,
      title: body.title,
      orgRole: body.orgRole,
      userId: body.userId ?? null,
      avatar: body.avatar,
      behaviorProfile: body.behaviorProfile,
      charterMd: body.charterMd,
      neverRules: body.neverRules,
      readScope: body.readScope,
      turnModelPrefs: body.turnModelPrefs,
      dispatchPrefs: body.dispatchPrefs,
      autonomy: body.autonomy,
      budget: body.budget,
      permissions: body.permissions,
      userIdActor: req.authUser!.id,
      preserveOrgMode: true,
    });
    return reply.status(201).send(res);
  });

  app.delete("/api/org/global/members/:memberId", { preHandler: userGuard }, async (req) => {
    ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", scopeId);
    const { memberId } = req.params as { memberId: string };
    ctx.memberTemplateService.removeProjectOrgMember(scopeId, memberId);
    return { ok: true };
  });

  // ==================== Global Org Threads & Messages ====================

  app.get("/api/org/global/threads", { preHandler: userGuard }, async (req) => {
    ctx.memberTemplateService.ensureStudioHumanMembersInGlobalScope();
    const query = validateInput(
      ListOrgThreadsQuerySchema,
      req.query ?? {},
      "INVALID_THREADS_QUERY",
    );
    const actor = actorFromRequest(ctx, req);
    return {
      threads: ctx.orgMessageBus.listThreads(
        scopeId,
        {
          ...actor,
          user: req.authUser!,
        },
        query,
      ),
    };
  });

  app.post("/api/org/global/threads", { preHandler: userGuard }, async (req, reply) => {
    ctx.memberTemplateService.ensureStudioHumanMembersInGlobalScope();
    ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "message", scopeId);
    const body = validateInput(CreateOrgThreadInputSchema, req.body);
    const actor = actorFromRequest(ctx, req);
    const thread = ctx.orgMessageBus.createThread(scopeId, body, {
      ...actor,
      user: req.authUser!,
    });
    return reply.status(201).send({ thread });
  });

  app.patch("/api/org/global/threads/:threadId", { preHandler: userGuard }, async (req) => {
    ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "message", scopeId);
    const { threadId } = req.params as { threadId: string };
    const body = validateInput(UpdateOrgThreadInputSchema, req.body ?? {});
    const actor = actorFromRequest(ctx, req);
    const thread = ctx.orgMessageBus.updateThread(scopeId, threadId, body, {
      ...actor,
      user: req.authUser!,
    });
    return { thread };
  });

  app.post("/api/org/global/threads/:threadId/archive", { preHandler: userGuard }, async (req) => {
    ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "message", scopeId);
    const { threadId } = req.params as { threadId: string };
    const actor = actorFromRequest(ctx, req);
    const thread = ctx.orgMessageBus.archiveThread(scopeId, threadId, {
      ...actor,
      user: req.authUser!,
    });
    return { thread };
  });

  app.post("/api/org/global/threads/:threadId/restore", { preHandler: userGuard }, async (req) => {
    ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "message", scopeId);
    const { threadId } = req.params as { threadId: string };
    const actor = actorFromRequest(ctx, req);
    const thread = ctx.orgMessageBus.restoreThread(scopeId, threadId, {
      ...actor,
      user: req.authUser!,
    });
    return { thread };
  });

  app.get("/api/org/global/threads/:threadId/messages", { preHandler: userGuard }, async (req) => {
    ctx.memberTemplateService.ensureStudioHumanMembersInGlobalScope();
    const { threadId } = req.params as { threadId: string };
    const q = (req.query ?? {}) as { messageId?: string; limit?: string };
    const actor = actorFromRequest(ctx, req);
    const msgId = typeof q.messageId === "string" ? q.messageId.trim() : "";
    if (msgId) {
      const detail = ctx.orgMessageBus.getThreadMessage(scopeId, threadId, msgId, {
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
      scopeId,
      threadId,
      {
        ...actor,
        user: req.authUser!,
      },
      limit,
    );
  });

  app.post("/api/org/global/threads/:threadId/messages", { preHandler: userGuard }, async (req, reply) => {
    ctx.memberTemplateService.ensureStudioHumanMembersInGlobalScope();
    ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "message", scopeId);
    const { threadId } = req.params as { threadId: string };
    const body = validateInput(PostOrgMessageWithMentionsInputSchema, req.body);
    const actor = actorFromRequest(ctx, req);
    const res = ctx.orgMessageBus.postMessage(scopeId, threadId, body, {
      ...actor,
      user: req.authUser!,
    });
    return reply.status(res.deduplicated ? 200 : 201).send(res);
  });
}
