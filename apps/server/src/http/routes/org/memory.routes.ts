import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  CreateMemoryFactInputSchema,
  CreateMemoryTopicInputSchema,
  MemberMemoryExportBundleSchema,
  UpdateMemoryFactInputSchema,
  UpdateMemoryTopicInputSchema,
} from "@gamestudio/protocol";
import {
  assertProjectVisible,
  assertUserPermission,
  validateInput,
  type AppContext,
} from "../../middleware.js";
import {
  actorFromRequest,
  assertMemberBelongsToProject,
  isProjectOwnerUser,
  type OrgRouteGuards,
} from "./shared.js";

/** Registers Member Memory Freshness routes (21 routes) preserving all W1-4 IDOR scope guards. */
export function registerOrgMemoryRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  guards: OrgRouteGuards,
): void {
  const { userGuard, bridgePersonaGuard } = guards;

  app.get(
    "/api/projects/:projectId/members/:memberId/memory/facts",
    { preHandler: bridgePersonaGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      assertMemberBelongsToProject(ctx, projectId, memberId);
      const q = (req.query ?? {}) as {
        scope?: "all" | "project" | "studio_shared";
        state?: "active" | "fresh" | "aging" | "stale" | "needs_review" | "pinned" | "superseded" | "forgotten" | "all";
        q?: string;
        topicKey?: string;
      };
      return ctx.memoryFreshnessService.listFacts(memberId, projectId, {
        scope: q.scope,
        state: q.state,
        q: q.q,
        topicKey: q.topicKey,
      });
    },
  );

  app.post(
    "/api/projects/:projectId/members/:memberId/memory/facts",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "memory_review", projectId);
      assertMemberBelongsToProject(ctx, projectId, memberId);
      const body = validateInput(CreateMemoryFactInputSchema, req.body);
      const actor = actorFromRequest(ctx, req);
      const res = ctx.memoryFreshnessService.writeFact(memberId, projectId, body, {
        actorKind: "human",
        userId: actor.userId,
        memberId: actor.memberId,
        isOwner: isProjectOwnerUser(ctx, projectId, actor.userId, actor.memberId),
      });
      return reply.status(res.action === "refreshed" ? 200 : 201).send(res);
    },
  );

  app.patch(
    "/api/projects/:projectId/members/:memberId/memory/facts/:factId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId, factId } = req.params as {
        projectId: string;
        memberId: string;
        factId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "memory_review", projectId);
      assertMemberBelongsToProject(ctx, projectId, memberId);
      const body = validateInput(UpdateMemoryFactInputSchema, req.body);
      const actor = actorFromRequest(ctx, req);
      return {
        fact: ctx.memoryFreshnessService.updateFact(
          factId,
          body,
          {
            actorKind: "human",
            userId: actor.userId,
            memberId: actor.memberId,
            isOwner: isProjectOwnerUser(ctx, projectId, actor.userId, actor.memberId),
          },
          Date.now(),
          { projectId, memberId },
        ),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/members/:memberId/memory/facts/:factId/verify",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId, factId } = req.params as {
        projectId: string;
        memberId: string;
        factId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "memory_review", projectId);
      assertMemberBelongsToProject(ctx, projectId, memberId);
      const actor = actorFromRequest(ctx, req);
      return {
        fact: ctx.memoryFreshnessService.verifyFact(
          factId,
          {
            actorKind: "human",
            userId: actor.userId,
            memberId: actor.memberId,
          },
          Date.now(),
          { projectId, memberId },
        ),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/members/:memberId/memory/facts/:factId/pin",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId, factId } = req.params as {
        projectId: string;
        memberId: string;
        factId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "memory_review", projectId);
      assertMemberBelongsToProject(ctx, projectId, memberId);
      const body = validateInput(z.object({ pinned: z.boolean() }), req.body);
      const actor = actorFromRequest(ctx, req);
      return {
        fact: ctx.memoryFreshnessService.setFactPinned(
          factId,
          body.pinned,
          {
            actorKind: "human",
            userId: actor.userId,
            memberId: actor.memberId,
          },
          Date.now(),
          { projectId, memberId },
        ),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/members/:memberId/memory/facts/:factId/forget",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId, factId } = req.params as {
        projectId: string;
        memberId: string;
        factId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "memory_review", projectId);
      assertMemberBelongsToProject(ctx, projectId, memberId);
      const body = validateInput(z.object({ reason: z.string().max(300).optional() }), req.body ?? {});
      const actor = actorFromRequest(ctx, req);
      return {
        fact: ctx.memoryFreshnessService.forgetFact(
          factId,
          { actorKind: "human", userId: actor.userId, memberId: actor.memberId },
          body.reason ?? "",
          Date.now(),
          { projectId, memberId },
        ),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/members/:memberId/memory/facts/:factId/restore",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId, factId } = req.params as {
        projectId: string;
        memberId: string;
        factId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "memory_admin", projectId);
      assertMemberBelongsToProject(ctx, projectId, memberId);
      const actor = actorFromRequest(ctx, req);
      return {
        fact: ctx.memoryFreshnessService.restoreFact(
          factId,
          {
            actorKind: "human",
            userId: actor.userId,
            memberId: actor.memberId,
          },
          Date.now(),
          { projectId, memberId },
        ),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/members/:memberId/memory/facts/:factId/flag-review",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId, factId } = req.params as {
        projectId: string;
        memberId: string;
        factId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "message", projectId);
      assertMemberBelongsToProject(ctx, projectId, memberId);
      const body = validateInput(
        z.object({ reason: z.string().trim().min(1).max(300) }),
        req.body,
      );
      const actor = actorFromRequest(ctx, req);
      return {
        fact: ctx.memoryFreshnessService.flagFactNeedsReview(
          factId,
          body.reason,
          { actorKind: "human", userId: actor.userId, memberId: actor.memberId },
          Date.now(),
          { projectId, memberId },
        ),
      };
    },
  );

  app.get(
    "/api/projects/:projectId/members/:memberId/memory/topics",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      assertMemberBelongsToProject(ctx, projectId, memberId);
      return { topics: ctx.memoryFreshnessService.listTopics(memberId, projectId) };
    },
  );

  app.post(
    "/api/projects/:projectId/members/:memberId/memory/topics",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "memory_review", projectId);
      assertMemberBelongsToProject(ctx, projectId, memberId);
      const body = validateInput(CreateMemoryTopicInputSchema, req.body);
      const actor = actorFromRequest(ctx, req);
      const topic = ctx.memoryFreshnessService.upsertTopic(memberId, projectId, body, {
        actorKind: "human",
        userId: actor.userId,
        memberId: actor.memberId,
      });
      return reply.status(201).send({ topic });
    },
  );

  app.patch(
    "/api/projects/:projectId/members/:memberId/memory/topics/:topicId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId, topicId } = req.params as {
        projectId: string;
        memberId: string;
        topicId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "memory_review", projectId);
      assertMemberBelongsToProject(ctx, projectId, memberId);
      const body = validateInput(UpdateMemoryTopicInputSchema, req.body);
      const actor = actorFromRequest(ctx, req);
      return {
        topic: ctx.memoryFreshnessService.updateTopic(
          topicId,
          body,
          Date.now(),
          {
            actorKind: "human",
            userId: actor.userId,
            memberId: actor.memberId,
          },
          { projectId, memberId },
        ),
      };
    },
  );

  app.get(
    "/api/projects/:projectId/members/:memberId/memory/journal",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      assertMemberBelongsToProject(ctx, projectId, memberId);
      const q = (req.query ?? {}) as { monthKey?: string };
      return { entries: ctx.memoryFreshnessService.listJournal(memberId, projectId, q.monthKey) };
    },
  );

  app.get(
    "/api/projects/:projectId/members/:memberId/memory/audit",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      assertMemberBelongsToProject(ctx, projectId, memberId);
      return { entries: ctx.memoryFreshnessService.listAudit(memberId, projectId) };
    },
  );

  app.get(
    "/api/projects/:projectId/members/:memberId/memory/search",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      assertMemberBelongsToProject(ctx, projectId, memberId);
      const q = (req.query ?? {}) as { q?: string };
      return ctx.memoryFreshnessService.searchMemory(memberId, projectId, q.q ?? "");
    },
  );

  app.post(
    "/api/projects/:projectId/members/:memberId/memory/sweep",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "memory_review", projectId);
      assertMemberBelongsToProject(ctx, projectId, memberId);
      return ctx.memoryFreshnessService.runFreshnessSweep({ memberId, projectId });
    },
  );

  app.post(
    "/api/projects/:projectId/members/:memberId/memory/compact",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "memory_review", projectId);
      assertMemberBelongsToProject(ctx, projectId, memberId);
      const actor = actorFromRequest(ctx, req);
      return ctx.memoryFreshnessService.runCompaction(memberId, projectId, {
        actor: { actorKind: "human", userId: actor.userId, memberId: actor.memberId },
      });
    },
  );

  app.get(
    "/api/projects/:projectId/members/:memberId/memory/proposals",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      assertMemberBelongsToProject(ctx, projectId, memberId);
      const q = (req.query ?? {}) as { status?: "pending" | "approved" | "rejected" };
      return {
        proposals: ctx.memoryFreshnessService.listCompactionProposals(
          memberId,
          projectId,
          q.status,
        ),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/members/:memberId/memory/proposals/:proposalId/decide",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId, proposalId } = req.params as {
        projectId: string;
        memberId: string;
        proposalId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "memory_review", projectId);
      assertMemberBelongsToProject(ctx, projectId, memberId);
      const body = validateInput(z.object({ decision: z.enum(["approved", "rejected"]) }), req.body);
      return {
        proposal: ctx.memoryFreshnessService.decideCompactionProposal(
          proposalId,
          body.decision,
          req.authUser!.id,
          Date.now(),
          { projectId, memberId },
        ),
      };
    },
  );

  app.get(
    "/api/projects/:projectId/members/:memberId/memory/export",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "memory_admin", projectId);
      assertMemberBelongsToProject(ctx, projectId, memberId);
      const actor = actorFromRequest(ctx, req);
      return ctx.memoryFreshnessService.exportMemoryBundle(memberId, projectId, {
        actorKind: "human",
        userId: actor.userId,
        memberId: actor.memberId,
      });
    },
  );

  app.post(
    "/api/projects/:projectId/members/:memberId/memory/import",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "memory_admin", projectId);
      assertMemberBelongsToProject(ctx, projectId, memberId);
      const body = validateInput(MemberMemoryExportBundleSchema, req.body, "INVALID_MEMORY_BUNDLE");
      const actor = actorFromRequest(ctx, req);
      return ctx.memoryFreshnessService.importMemoryBundle(memberId, projectId, body, {
        actorKind: "human",
        userId: actor.userId,
        memberId: actor.memberId,
        isOwner: isProjectOwnerUser(ctx, projectId, actor.userId, actor.memberId),
      });
    },
  );

  app.post(
    "/api/projects/:projectId/members/:memberId/memory/mirror",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "memory_admin", projectId);
      assertMemberBelongsToProject(ctx, projectId, memberId);
      return ctx.memoryFreshnessService.syncWorkspaceMirror(memberId, projectId);
    },
  );
}
