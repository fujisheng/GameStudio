import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  CreateOrgMemberProposalInputSchema,
  DecideOrgMemberProposalInputSchema,
} from "@gamestudio/protocol";
import {
  assertProjectVisible,
  assertUserPermission,
  validateInput,
  type AppContext,
} from "../../middleware.js";
import { ServiceError } from "../../../services/json-helpers.js";
import {
  actorFromRequest,
  assertMemberBelongsToProject,
  type OrgRouteGuards,
} from "./shared.js";

/** Registers Feature Flags, Org Graph, Proposals, Bot Turns, Costs, and Guardrails routes (13 routes). */
export function registerOrgGovernanceRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  guards: OrgRouteGuards,
): void {
  const { userGuard } = guards;

  // ==================== Feature Flags ====================

  app.get("/api/org/feature-flags", { preHandler: userGuard }, async () => {
    const settings = ctx.orgSettingsService.getOrgSettings();
    return {
      featureFlags: settings.featureFlags,
      defaultNewProjectOrgTemplateSlug: settings.defaultNewProjectOrgTemplateSlug,
      autoCreateItemForL1Tickets: settings.autoCreateItemForL1Tickets,
      maxOrgDepth: settings.maxOrgDepth,
      maxBots: settings.maxBots,
      directorDailyDigestEnabled: settings.directorDailyDigestEnabled,
      directorDailyDigestHour: settings.directorDailyDigestHour,
      memorySweepIntervalHours: settings.memorySweepIntervalHours,
      memoryCompactionIntervalDays: settings.memoryCompactionIntervalDays,
      exportMemoryMirrorToWorkspace: settings.exportMemoryMirrorToWorkspace,
      guardrails: settings.guardrails,
    };
  });

  // ==================== Phase 2: Org Graph, Proposals, Bot Turns, Costs & Guardrails ====================

  app.get("/api/projects/:projectId/org/graph", { preHandler: userGuard }, async (req) => {
    const { projectId } = req.params as { projectId: string };
    assertProjectVisible(ctx, req.authUser!, projectId);
    assertUserPermission(ctx, req.authUser!, "view", projectId);
    return ctx.orgGraphService.getProjectOrgGraph(projectId);
  });

  app.patch(
    "/api/projects/:projectId/org/members/:memberId/reporting",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", projectId);
      const body = validateInput(
        z.object({ reportsToMemberId: z.string().trim().min(1).nullable() }),
        req.body ?? {},
      );
      return {
        member: ctx.orgGraphService.updateMemberReportingLine(
          projectId,
          memberId,
          body.reportsToMemberId,
        ),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/members/:memberId/pause",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", projectId);
      assertMemberBelongsToProject(ctx, projectId, memberId);
      const body = validateInput(
        z.object({ paused: z.boolean(), reason: z.string().max(240).nullable().optional() }),
        req.body ?? {},
      );
      const runtimeState = ctx.botTurnRunner.setBotPaused(
        projectId,
        memberId,
        body.paused,
        body.reason ?? null,
      );
      const baseProfile = ctx.memberProfileService.getBotProfile(memberId);
      return {
        ok: true,
        profile: baseProfile
          ? {
              ...baseProfile,
              isPaused: runtimeState.isPaused,
              pausedReason: runtimeState.pausedReason,
            }
          : null,
        runtimeState,
      };
    },
  );

  app.get("/api/projects/:projectId/org/proposals", { preHandler: userGuard }, async (req) => {
    const { projectId } = req.params as { projectId: string };
    assertProjectVisible(ctx, req.authUser!, projectId);
    assertUserPermission(ctx, req.authUser!, "view", projectId);
    const q = (req.query ?? {}) as { status?: "pending" | "approved" | "rejected" | "canceled" };
    return { proposals: ctx.orgGraphService.listMemberProposals(projectId, q.status) };
  });

  app.post(
    "/api/projects/:projectId/org/proposals",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "message", projectId);
      const body = validateInput(CreateOrgMemberProposalInputSchema, req.body);
      const actor = actorFromRequest(ctx, req);
      const proposal = ctx.orgGraphService.createMemberProposal(projectId, body, {
        memberId: actor.memberId,
      });
      return reply.status(201).send({ proposal });
    },
  );

  app.post(
    "/api/projects/:projectId/org/proposals/:proposalId/decide",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, proposalId } = req.params as { projectId: string; proposalId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", projectId);
      const body = validateInput(DecideOrgMemberProposalInputSchema, req.body);
      const actor = actorFromRequest(ctx, req);
      return ctx.orgGraphService.decideMemberProposal(projectId, proposalId, body, {
        user: req.authUser!,
        memberId: actor.memberId,
      });
    },
  );

  app.get("/api/projects/:projectId/org/turns", { preHandler: userGuard }, async (req) => {
    const { projectId } = req.params as { projectId: string };
    assertProjectVisible(ctx, req.authUser!, projectId);
    assertUserPermission(ctx, req.authUser!, "view", projectId);
    const q = (req.query ?? {}) as { limit?: string };
    const limit = q.limit ? Number(q.limit) : 50;
    return {
      turns: ctx.botTurnRunner.listProjectTurns(
        projectId,
        Number.isFinite(limit) ? limit : 50,
      ),
      pool: ctx.botTurnRunner.pool.getStatus(projectId),
    };
  });

  app.get(
    "/api/projects/:projectId/members/:memberId/turns",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const q = (req.query ?? {}) as { limit?: string };
      const limit = q.limit ? Number(q.limit) : 50;
      return {
        turns: ctx.botTurnRunner.listMemberTurns(
          projectId,
          memberId,
          Number.isFinite(limit) ? limit : 50,
        ),
      };
    },
  );

  app.get(
    "/api/projects/:projectId/org/turns/:turnId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, turnId } = req.params as { projectId: string; turnId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const turn = ctx.botTurnRunner.getTurnDetail(projectId, turnId);
      if (!turn) {
        throw new ServiceError(`Bot turn '${turnId}' not found`, 404, "TURN_NOT_FOUND");
      }
      return { turn };
    },
  );

  app.post(
    "/api/projects/:projectId/members/:memberId/turns/trigger",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", projectId);
      const body = validateInput(
        z.object({
          prompt: z.string().trim().min(1).max(4000).optional(),
          workItemId: z.string().trim().min(1).optional(),
          threadId: z.string().trim().min(1).optional(),
          bypassBudgetGuardrail: z.boolean().optional(),
          idempotencyKey: z.string().trim().min(1).max(160).optional(),
        }),
        req.body ?? {},
      );
      const actor = actorFromRequest(ctx, req);
      const res = ctx.botTurnRunner.scheduleBotTurn({
        projectId,
        memberId,
        triggerKind: "manual",
        triggerSenderKind: "human",
        threadId: body.threadId ?? null,
        triggerItemId: body.workItemId ?? null,
        onBehalfOfMemberId: actor.memberId,
        onBehalfOfUserId: actor.userId,
        manualPrompt: body.prompt ?? null,
        bypassBudgetGuardrail: body.bypassBudgetGuardrail === true,
        idempotencyKey: body.idempotencyKey ?? null,
      });
      return reply.status(res.held ? 200 : 202).send(res);
    },
  );

  app.get("/api/projects/:projectId/org/costs", { preHandler: userGuard }, async (req) => {
    const { projectId } = req.params as { projectId: string };
    assertProjectVisible(ctx, req.authUser!, projectId);
    assertUserPermission(ctx, req.authUser!, "view", projectId);
    const q = (req.query ?? {}) as { windowDays?: string };
    const windowDays = q.windowDays ? Number(q.windowDays) : 7;
    return ctx.botTurnRunner.getProjectCostSummary(
      projectId,
      Number.isFinite(windowDays) ? windowDays : 7,
    );
  });

  app.get("/api/projects/:projectId/org/guardrails", { preHandler: userGuard }, async (req) => {
    const { projectId } = req.params as { projectId: string };
    assertProjectVisible(ctx, req.authUser!, projectId);
    assertUserPermission(ctx, req.authUser!, "view", projectId);
    const q = (req.query ?? {}) as { limit?: string };
    const limit = q.limit ? Number(q.limit) : 50;
    return {
      config: ctx.orgGuardrailService.getEffectiveConfig(projectId),
      events: ctx.orgGuardrailService.listEvents(projectId, Number.isFinite(limit) ? limit : 50),
    };
  });
}
