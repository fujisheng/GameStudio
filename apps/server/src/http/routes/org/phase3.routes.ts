import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  AttachStudioMemberToProjectInputSchema,
  CreateExternalChannelBindingInputSchema,
  CreateOrgAutomationInputSchema,
  CreateOrgBridgeTokenInputSchema,
  CreateStudioMemberInputSchema,
  OrgAutomationStatusSchema,
  OrgBridgeAckInputSchema,
  OrgBridgePollQuerySchema,
  OrgBridgeSendInputSchema,
  UpdateExternalChannelBindingInputSchema,
  UpdateOrgAutomationInputSchema,
  UpdateProjectMemberBindingInputSchema,
  UpdateStudioMemberInputSchema,
} from "@gamestudio/protocol";
import {
  assertProjectVisible,
  assertUserPermission,
  validateInput,
  type AppContext,
} from "../../middleware.js";
import { ServiceError } from "../../../services/json-helpers.js";
import { actorFromRequest, type OrgRouteGuards } from "./shared.js";

/** Registers Phase 3 routes: Studio Members, Automations, Channels, Raw Webhook, and Bridge (27 routes). */
export async function registerOrgPhase3Routes(
  app: FastifyInstance,
  ctx: AppContext,
  guards: OrgRouteGuards,
): Promise<void> {
  const { userGuard, bridgeReadGuard, bridgeAutoGuard, bridgeChanGuard, bridgeSendGuard } = guards;

  // ==================== Phase 3: Cross-Project Studio Members ====================

  app.get("/api/org/studio-members", { preHandler: bridgeReadGuard }, async (req) => {
    const user = req.authUser!;
    const allowed = ctx.authService.getAccessibleProjectIds(user);
    const q = (req.query ?? {}) as {
      sharedOnly?: string;
      kind?: "human" | "bot" | "agent" | "pipeline";
      q?: string;
      includeInactive?: string;
    };
    return {
      members: ctx.studioMemberService.listStudioDirectory(allowed, {
        sharedOnly: q.sharedOnly === "true",
        kind: q.kind,
        q: q.q,
        includeInactive: q.includeInactive === "true",
      }),
    };
  });

  app.post("/api/org/studio-members", { preHandler: userGuard }, async (req, reply) => {
    assertUserPermission(ctx, req.authUser!, "project_manage");
    const body = validateInput(CreateStudioMemberInputSchema, req.body);
    if (body.initialProjectId) {
      assertProjectVisible(ctx, req.authUser!, body.initialProjectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", body.initialProjectId);
    }
    const actor = actorFromRequest(ctx, req);
    const member = ctx.studioMemberService.createStudioMember(body, actor);
    return reply.status(201).send({ member });
  });

  app.patch("/api/org/studio-members/:memberId", { preHandler: userGuard }, async (req) => {
    const { memberId } = req.params as { memberId: string };
    assertUserPermission(ctx, req.authUser!, "project_manage");
    const body = validateInput(UpdateStudioMemberInputSchema, req.body ?? {});
    return { member: ctx.studioMemberService.updateStudioMember(memberId, body) };
  });

  app.post(
    "/api/projects/:projectId/org/members/attach",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", projectId);
      const body = validateInput(AttachStudioMemberToProjectInputSchema, req.body);
      const member = ctx.studioMemberService.attachMemberToProject(projectId, body);
      return reply.status(201).send({ member });
    },
  );

  app.patch(
    "/api/projects/:projectId/org/members/:memberId/binding",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", projectId);
      const body = validateInput(UpdateProjectMemberBindingInputSchema, req.body ?? {});
      return { member: ctx.studioMemberService.updateProjectBinding(projectId, memberId, body) };
    },
  );

  app.delete(
    "/api/projects/:projectId/org/members/:memberId/binding",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", projectId);
      ctx.studioMemberService.detachMemberFromProject(projectId, memberId);
      return { ok: true };
    },
  );

  // ==================== Phase 3: Member Automations & Event Waits ====================

  app.get(
    "/api/projects/:projectId/org/automations",
    { preHandler: bridgeAutoGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const q = (req.query ?? {}) as { memberId?: string; status?: string; triggerKind?: string };
      const statusParsed = q.status ? OrgAutomationStatusSchema.safeParse(q.status) : null;
      return {
        automations: ctx.orgAutomationService.listAutomations(projectId, {
          memberId: q.memberId,
          status: statusParsed?.success ? statusParsed.data : undefined,
          triggerKind: q.triggerKind,
        }),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/org/automations",
    { preHandler: bridgeAutoGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const body = validateInput(CreateOrgAutomationInputSchema, req.body);
      const actor = actorFromRequest(ctx, req);
      const automation = ctx.orgAutomationService.createAutomation(projectId, body, actor);
      return reply.status(201).send({ automation });
    },
  );

  app.patch(
    "/api/projects/:projectId/org/automations/:automationId",
    { preHandler: bridgeAutoGuard },
    async (req) => {
      const { projectId, automationId } = req.params as { projectId: string; automationId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const body = validateInput(UpdateOrgAutomationInputSchema, req.body ?? {});
      return {
        automation: ctx.orgAutomationService.updateAutomation(projectId, automationId, body),
      };
    },
  );

  app.delete(
    "/api/projects/:projectId/org/automations/:automationId",
    { preHandler: bridgeAutoGuard },
    async (req) => {
      const { projectId, automationId } = req.params as { projectId: string; automationId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      ctx.orgAutomationService.deleteAutomation(projectId, automationId);
      return { ok: true };
    },
  );

  app.post(
    "/api/projects/:projectId/org/automations/:automationId/trigger",
    { preHandler: bridgeAutoGuard },
    async (req) => {
      const { projectId, automationId } = req.params as { projectId: string; automationId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const actor = actorFromRequest(ctx, req);
      return {
        run: ctx.orgAutomationService.triggerAutomationNow(projectId, automationId, actor),
      };
    },
  );

  app.get(
    "/api/projects/:projectId/org/automations/:automationId/runs",
    { preHandler: bridgeAutoGuard },
    async (req) => {
      const { projectId, automationId } = req.params as { projectId: string; automationId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const q = (req.query ?? {}) as { limit?: string };
      const limit = q.limit ? Number(q.limit) : 50;
      return {
        runs: ctx.orgAutomationService.listRuns(
          projectId,
          automationId,
          Number.isFinite(limit) ? limit : 50,
        ),
      };
    },
  );

  // ==================== Phase 3: External Channel Bindings ====================

  app.get("/api/org/channels", { preHandler: bridgeChanGuard }, async (req) => {
    const q = (req.query ?? {}) as { projectId?: string };
    if (q.projectId) {
      assertProjectVisible(ctx, req.authUser!, q.projectId);
    }
    const allowed = ctx.authService.getAccessibleProjectIds(req.authUser!);
    const bindings = ctx.orgExternalChannelService
      .listBindings(q.projectId ?? null)
      .filter((b) => !b.projectId || !allowed || allowed.has(b.projectId));
    return { bindings };
  });

  app.post("/api/org/channels", { preHandler: userGuard }, async (req, reply) => {
    const body = validateInput(CreateExternalChannelBindingInputSchema, req.body);
    if (body.projectId) {
      assertProjectVisible(ctx, req.authUser!, body.projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", body.projectId);
    } else {
      assertUserPermission(ctx, req.authUser!, "governance_manage");
    }
    const binding = ctx.orgExternalChannelService.createBinding(body, req.authUser!.id);
    return reply.status(201).send({ binding });
  });

  app.patch("/api/org/channels/:bindingId", { preHandler: userGuard }, async (req) => {
    const { bindingId } = req.params as { bindingId: string };
    const existing = ctx.orgExternalChannelService.getBinding(bindingId);
    if (!existing) {
      throw new ServiceError(`Channel binding '${bindingId}' not found`, 404, "CHANNEL_BINDING_NOT_FOUND");
    }
    if (existing.projectId) {
      assertProjectVisible(ctx, req.authUser!, existing.projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", existing.projectId);
    } else {
      assertUserPermission(ctx, req.authUser!, "governance_manage");
    }
    const body = validateInput(UpdateExternalChannelBindingInputSchema, req.body ?? {});
    if (body.projectId !== undefined && body.projectId !== existing.projectId) {
      if (body.projectId) {
        assertProjectVisible(ctx, req.authUser!, body.projectId);
        ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", body.projectId);
      } else {
        assertUserPermission(ctx, req.authUser!, "governance_manage");
      }
    }
    return { binding: ctx.orgExternalChannelService.updateBinding(bindingId, body) };
  });

  app.delete("/api/org/channels/:bindingId", { preHandler: userGuard }, async (req) => {
    const { bindingId } = req.params as { bindingId: string };
    const existing = ctx.orgExternalChannelService.getBinding(bindingId);
    if (!existing) {
      throw new ServiceError(`Channel binding '${bindingId}' not found`, 404, "CHANNEL_BINDING_NOT_FOUND");
    }
    if (existing.projectId) {
      assertProjectVisible(ctx, req.authUser!, existing.projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", existing.projectId);
    } else {
      assertUserPermission(ctx, req.authUser!, "governance_manage");
    }
    ctx.orgExternalChannelService.deleteBinding(bindingId);
    return { ok: true };
  });

  app.post("/api/org/channels/:bindingId/test", { preHandler: bridgeChanGuard }, async (req) => {
    const { bindingId } = req.params as { bindingId: string };
    const existing = ctx.orgExternalChannelService.getBinding(bindingId);
    if (!existing) {
      throw new ServiceError(`Channel binding '${bindingId}' not found`, 404, "CHANNEL_BINDING_NOT_FOUND");
    }
    if (existing.projectId) {
      assertProjectVisible(ctx, req.authUser!, existing.projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", existing.projectId);
    } else {
      assertUserPermission(ctx, req.authUser!, "governance_manage");
    }
    const delivery = await ctx.orgExternalChannelService.testBinding(bindingId);
    return { delivery };
  });

  app.get("/api/org/channels/:bindingId/deliveries", { preHandler: bridgeChanGuard }, async (req) => {
    const { bindingId } = req.params as { bindingId: string };
    const existing = ctx.orgExternalChannelService.getBinding(bindingId);
    if (!existing) {
      throw new ServiceError(`Channel binding '${bindingId}' not found`, 404, "CHANNEL_BINDING_NOT_FOUND");
    }
    if (existing.projectId) {
      assertProjectVisible(ctx, req.authUser!, existing.projectId);
      assertUserPermission(ctx, req.authUser!, "view", existing.projectId);
    }
    const q = (req.query ?? {}) as { limit?: string };
    const limit = q.limit ? Number(q.limit) : 50;
    return {
      deliveries: ctx.orgExternalChannelService.listDeliveries(
        bindingId,
        Number.isFinite(limit) ? limit : 50,
      ),
    };
  });

  // Scoped raw-body plugin so HMAC-SHA256 verifies exact HTTP request bytes
  await app.register(async (rawScope) => {
    rawScope.removeContentTypeParser("application/json");
    rawScope.addContentTypeParser(
      "application/json",
      { parseAs: "string" },
      (_req, body, done) => {
        done(null, typeof body === "string" ? body : String(body ?? ""));
      },
    );
    rawScope.post("/api/org/webhooks/inbound/:bindingId", async (req) => {
      const { bindingId } = req.params as { bindingId: string };
      const rawBody = typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? {});
      return ctx.orgExternalChannelService.handleInboundWebhook(bindingId, rawBody, req.headers);
    });
  });

  // ==================== Phase 3: Authenticated CLI / Orca Bridge ====================

  // Token management requires an interactive user session (bridge tokens cannot mint/revoke tokens)
  app.get("/api/org/bridge/tokens", { preHandler: userGuard }, async (req) => {
    assertUserPermission(ctx, req.authUser!, "project_manage");
    const q = (req.query ?? {}) as { projectId?: string };
    if (q.projectId) {
      assertProjectVisible(ctx, req.authUser!, q.projectId);
    }
    const allowed = ctx.authService.getAccessibleProjectIds(req.authUser!);
    const tokens = ctx.orgBridgeService
      .listTokens(q.projectId ?? null)
      .filter((t) => !t.projectId || !allowed || allowed.has(t.projectId));
    return { tokens };
  });

  app.post("/api/org/bridge/tokens", { preHandler: userGuard }, async (req, reply) => {
    const body = validateInput(CreateOrgBridgeTokenInputSchema, req.body);
    if (body.projectId) {
      assertProjectVisible(ctx, req.authUser!, body.projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", body.projectId);
    } else {
      assertUserPermission(ctx, req.authUser!, "governance_manage");
    }
    const created = ctx.orgBridgeService.createToken(body, req.authUser!);
    return reply.status(201).send(created);
  });

  app.delete("/api/org/bridge/tokens/:tokenId", { preHandler: userGuard }, async (req) => {
    const { tokenId } = req.params as { tokenId: string };
    const existing = ctx.orgBridgeService.listTokens(null).find((t) => t.id === tokenId);
    if (!existing) {
      throw new ServiceError(`Bridge token '${tokenId}' not found`, 404, "BRIDGE_TOKEN_NOT_FOUND");
    }
    if (existing.projectId) {
      assertProjectVisible(ctx, req.authUser!, existing.projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", existing.projectId);
    } else {
      assertUserPermission(ctx, req.authUser!, "governance_manage");
    }
    ctx.orgBridgeService.revokeToken(tokenId);
    return { ok: true };
  });

  app.get("/api/org/bridge/whoami", { preHandler: bridgeSendGuard }, async (req) => {
    const actor = actorFromRequest(ctx, req);
    return {
      user: {
        id: req.authUser!.id,
        username: req.authUser!.username,
        displayName: req.authUser!.displayName,
        role: req.authUser!.role,
      },
      memberId: req.bridgeAuth?.memberId ?? actor.memberId,
      viaBridgeToken: Boolean(req.bridgeAuth),
      bridgeToken: req.bridgeAuth?.token ?? null,
    };
  });

  app.post("/api/org/bridge/send", { preHandler: bridgeSendGuard }, async (req, reply) => {
    const body = validateInput(OrgBridgeSendInputSchema, req.body);
    const actor = actorFromRequest(ctx, req);
    const res = ctx.orgBridgeService.sendMessage(body, {
      user: req.authUser!,
      memberId: req.bridgeAuth?.memberId ?? actor.memberId,
      bridgeToken: req.bridgeAuth?.token ?? null,
    });
    return reply.status(res.deduplicated ? 200 : 201).send(res);
  });

  app.get("/api/org/bridge/poll", { preHandler: bridgeSendGuard }, async (req) => {
    const query = validateInput(OrgBridgePollQuerySchema, req.query ?? {});
    const actor = actorFromRequest(ctx, req);
    return ctx.orgBridgeService.pollDeliveries(query, {
      user: req.authUser!,
      memberId: req.bridgeAuth?.memberId ?? actor.memberId,
      bridgeToken: req.bridgeAuth?.token ?? null,
    });
  });

  app.post("/api/org/bridge/ack", { preHandler: bridgeSendGuard }, async (req) => {
    const body = validateInput(OrgBridgeAckInputSchema, req.body);
    const actor = actorFromRequest(ctx, req);
    return ctx.orgBridgeService.ackDeliveries(body, {
      user: req.authUser!,
      memberId: req.bridgeAuth?.memberId ?? actor.memberId,
    });
  });

  app.post("/api/org/bridge/orca-relay", { preHandler: bridgeSendGuard }, async (req) => {
    const body = validateInput(
      z.object({
        fromSessionId: z.string().trim().min(1).optional(),
        to: z.string().trim().min(1).optional(),
        type: z.enum(["question", "status", "handoff", "escalation"]).optional(),
        subject: z.string().trim().min(1).max(140),
        body: z.string().trim().min(1).max(4000),
      }),
      req.body,
    );
    return ctx.orgBridgeService.relayToOrca(body);
  });
}
