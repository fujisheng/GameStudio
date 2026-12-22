import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  AddWorkItemDependencyInputSchema,
  AnswerWorkItemInputSchema,
  AskHumanWorkItemInputSchema,
  BatchTimelineScheduleInputSchema,
  ClaimWorkItemInputSchema,
  CreateArchetypeInputSchema,
  CreateMemberTemplateInputSchema,
  CreateOrgTemplateInputSchema,
  CreateWorkItemChecklistInputSchema,
  CreateWorkItemInputSchema,
  OrgProjectPermissionsMapSchema,
  TransitionWorkItemInputSchema,
  UpdateMemberTemplateInputSchema,
  UpdateOrgTemplateInputSchema,
  UpdateWorkItemChecklistInputSchema,
  UpdateWorkItemInputSchema,
  WorkItemLinkKindSchema,
  WorkItemPrioritySchema,
  WorkItemStatusSchema,
  WorkItemTypeSchema,
} from "@gamestudio/protocol";
import {
  assertProjectVisible,
  assertUserPermission,
  requireUserSession,
  validateInput,
  type AppContext,
} from "../middleware.js";

function actorFromRequest(ctx: AppContext, req: { authUser?: { id: string; username: string; displayName: string; role: string; isActive: boolean } }) {
  const user = req.authUser!;
  const memberId = ctx.memberIdentityService.resolveMemberIdForUser(user, ctx.producerMemberId);
  return { userId: user.id, memberId };
}

export async function registerOrgRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const userGuard = requireUserSession(ctx);

  // ==================== Feature Flags & Personal Inbox ====================

  app.get("/api/org/feature-flags", { preHandler: userGuard }, async () => {
    const settings = ctx.orgSettingsService.getOrgSettings();
    return {
      featureFlags: settings.featureFlags,
      defaultNewProjectOrgTemplateSlug: settings.defaultNewProjectOrgTemplateSlug,
      autoCreateItemForL1Tickets: settings.autoCreateItemForL1Tickets,
      maxOrgDepth: settings.maxOrgDepth,
      maxBots: settings.maxBots,
    };
  });

  app.get("/api/org/inbox", { preHandler: userGuard }, async (req) => {
    const user = req.authUser!;
    const memberId = ctx.memberIdentityService.resolveMemberIdForUser(user, ctx.producerMemberId);
    const allowed = ctx.authService.getAccessibleProjectIds(user);
    return ctx.workItemService.listPersonalInbox(user, memberId, allowed);
  });

  // ==================== Archetypes ====================

  app.get("/api/archetypes", { preHandler: userGuard }, async (req) => {
    const q = (req.query ?? {}) as { includeArchived?: string };
    return {
      archetypes: ctx.memberTemplateService.listArchetypes(q.includeArchived === "true"),
    };
  });

  app.post("/api/archetypes", { preHandler: userGuard }, async (req, reply) => {
    ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "template_manage");
    const body = validateInput(CreateArchetypeInputSchema, req.body);
    const archetype = ctx.memberTemplateService.createDerivedArchetype(body, req.authUser!.id);
    return reply.status(201).send({ archetype });
  });

  app.delete("/api/archetypes/:id", { preHandler: userGuard }, async (req) => {
    ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "template_manage");
    const { id } = req.params as { id: string };
    return { archetype: ctx.memberTemplateService.archiveArchetype(id) };
  });

  // ==================== Member Templates ====================

  app.get("/api/member-templates", { preHandler: userGuard }, async (req) => {
    const q = (req.query ?? {}) as {
      scope?: string;
      projectId?: string;
      kind?: string;
      category?: string;
      includeArchived?: string;
    };
    return {
      templates: ctx.memberTemplateService.listTemplates({
        scope: q.scope,
        projectId: q.projectId,
        kind: q.kind,
        category: q.category,
        includeArchived: q.includeArchived === "true",
      }),
    };
  });

  app.get("/api/member-templates/:id", { preHandler: userGuard }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const template = ctx.memberTemplateService.getTemplate(id);
    if (!template) {
      return reply.status(404).send({ error: "Template not found", code: "TEMPLATE_NOT_FOUND" });
    }
    return { template };
  });

  app.post("/api/member-templates", { preHandler: userGuard }, async (req, reply) => {
    const body = validateInput(CreateMemberTemplateInputSchema, req.body);
    ctx.memberOrgAclService.assertOrgPermission(
      req.authUser!,
      "template_manage",
      body.projectId ?? undefined,
    );
    const template = ctx.memberTemplateService.createTemplate(body, req.authUser!.id);
    return reply.status(201).send({ template });
  });

  app.patch("/api/member-templates/:id", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const existing = ctx.memberTemplateService.getTemplate(id);
    ctx.memberOrgAclService.assertOrgPermission(
      req.authUser!,
      "template_manage",
      existing?.projectId ?? undefined,
    );
    const body = validateInput(UpdateMemberTemplateInputSchema, req.body);
    return { template: ctx.memberTemplateService.updateTemplate(id, body, req.authUser!.id) };
  });

  app.post("/api/member-templates/:id/clone", { preHandler: userGuard }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = validateInput(
      z.object({
        slug: z.string().trim().min(1).max(80).optional(),
        name: z.string().trim().min(1).max(120).optional(),
        scope: z.enum(["studio", "project"]).optional(),
        projectId: z.string().trim().min(1).nullable().optional(),
      }),
      req.body ?? {},
    );
    ctx.memberOrgAclService.assertOrgPermission(
      req.authUser!,
      "template_manage",
      body.projectId ?? undefined,
    );
    const template = ctx.memberTemplateService.cloneTemplate(id, body, req.authUser!.id);
    return reply.status(201).send({ template });
  });

  app.post("/api/member-templates/:id/archive", { preHandler: userGuard }, async (req) => {
    ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "template_manage");
    const { id } = req.params as { id: string };
    return { template: ctx.memberTemplateService.archiveTemplate(id) };
  });

  app.post("/api/member-templates/:id/restore", { preHandler: userGuard }, async (req) => {
    ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "template_manage");
    const { id } = req.params as { id: string };
    return { template: ctx.memberTemplateService.restoreTemplate(id) };
  });

  app.post("/api/member-templates/:id/trust", { preHandler: userGuard }, async (req) => {
    ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "template_manage");
    const { id } = req.params as { id: string };
    return { template: ctx.memberTemplateService.trustTemplate(id) };
  });

  app.get("/api/member-templates/:id/versions", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    return { versions: ctx.memberTemplateService.listTemplateVersions(id) };
  });

  app.get("/api/member-templates/:id/export", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    return ctx.memberTemplateService.exportTemplate(id);
  });

  app.post("/api/member-templates/import", { preHandler: userGuard }, async (req, reply) => {
    const body = validateInput(
      z.object({
        bundle: z.unknown(),
        scope: z.enum(["studio", "project"]).optional(),
        projectId: z.string().trim().min(1).nullable().optional(),
        trust: z.enum(["trusted", "untrusted"]).optional(),
      }),
      req.body ?? {},
    );
    ctx.memberOrgAclService.assertOrgPermission(
      req.authUser!,
      "template_manage",
      body.projectId ?? undefined,
    );
    const result = ctx.memberTemplateService.importTemplate(body.bundle, {
      scope: body.scope,
      projectId: body.projectId,
      userId: req.authUser!.id,
    });
    return reply.status(201).send(result);
  });

  app.post(
    "/api/member-templates/import-from-legacy-role",
    { preHandler: userGuard },
    async (req, reply) => {
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "template_manage");
      const body = validateInput(
        z.object({
          roleProfileId: z.string().trim().min(1),
          slug: z.string().trim().min(1).optional(),
          name: z.string().trim().min(1).optional(),
        }),
        req.body,
      );
      const template = ctx.memberTemplateService.importFromLegacyRole(body.roleProfileId, {
        slug: body.slug,
        name: body.name,
        userId: req.authUser!.id,
      });
      return reply.status(201).send({ template });
    },
  );

  // ==================== Org Templates ====================

  app.get("/api/org-templates", { preHandler: userGuard }, async (req) => {
    const q = (req.query ?? {}) as { scope?: string; projectId?: string; includeArchived?: string };
    return {
      templates: ctx.memberTemplateService.listOrgTemplates({
        scope: q.scope,
        projectId: q.projectId,
        includeArchived: q.includeArchived === "true",
      }),
    };
  });

  app.post("/api/org-templates", { preHandler: userGuard }, async (req, reply) => {
    const body = validateInput(CreateOrgTemplateInputSchema, req.body);
    ctx.memberOrgAclService.assertOrgPermission(
      req.authUser!,
      "template_manage",
      body.projectId ?? undefined,
    );
    const template = ctx.memberTemplateService.createOrgTemplate(body, req.authUser!.id);
    return reply.status(201).send({ template });
  });

  app.patch("/api/org-templates/:id", { preHandler: userGuard }, async (req) => {
    ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "template_manage");
    const { id } = req.params as { id: string };
    const body = validateInput(UpdateOrgTemplateInputSchema, req.body);
    return { template: ctx.memberTemplateService.updateOrgTemplate(id, body) };
  });

  app.post("/api/org-templates/:id/clone", { preHandler: userGuard }, async (req, reply) => {
    ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "template_manage");
    const { id } = req.params as { id: string };
    const body = validateInput(
      z.object({ slug: z.string().trim().optional(), name: z.string().trim().optional() }),
      req.body ?? {},
    );
    const template = ctx.memberTemplateService.cloneOrgTemplate(id, body, req.authUser!.id);
    return reply.status(201).send({ template });
  });

  app.post("/api/org-templates/:id/archive", { preHandler: userGuard }, async (req) => {
    ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "template_manage");
    const { id } = req.params as { id: string };
    return { template: ctx.memberTemplateService.archiveOrgTemplate(id) };
  });

  app.post("/api/org-templates/:id/restore", { preHandler: userGuard }, async (req) => {
    ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "template_manage");
    const { id } = req.params as { id: string };
    return { template: ctx.memberTemplateService.restoreOrgTemplate(id) };
  });

  app.get("/api/org-templates/:id/export", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    return ctx.memberTemplateService.exportOrgTemplate(id);
  });

  app.post("/api/org-templates/import", { preHandler: userGuard }, async (req, reply) => {
    ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "template_manage");
    const body = validateInput(
      z.object({
        bundle: z.unknown(),
        scope: z.enum(["studio", "project"]).optional(),
        projectId: z.string().trim().nullable().optional(),
      }),
      req.body ?? {},
    );
    const template = ctx.memberTemplateService.importOrgTemplate(
      body.bundle,
      req.authUser!.id,
    );
    return reply.status(201).send({ template });
  });

  // ==================== Project Org Settings & Members ====================

  app.get("/api/projects/:projectId/org/settings", { preHandler: userGuard }, async (req) => {
    const { projectId } = req.params as { projectId: string };
    assertProjectVisible(ctx, req.authUser!, projectId);
    assertUserPermission(ctx, req.authUser!, "view", projectId);
    return { orgSettings: ctx.orgSettingsService.getProjectOrgConfig(projectId) };
  });

  app.patch("/api/projects/:projectId/org/settings", { preHandler: userGuard }, async (req) => {
    const { projectId } = req.params as { projectId: string };
    assertProjectVisible(ctx, req.authUser!, projectId);
    ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", projectId);
    const body = validateInput(
      z.object({
        orgMode: z.enum(["solo", "team"]).optional(),
        autoCreateItemForL1Tickets: z.boolean().optional(),
      }),
      req.body ?? {},
    );
    return { orgSettings: ctx.orgSettingsService.updateProjectOrgConfig(projectId, body) };
  });

  app.get("/api/projects/:projectId/org/members", { preHandler: userGuard }, async (req) => {
    const { projectId } = req.params as { projectId: string };
    assertProjectVisible(ctx, req.authUser!, projectId);
    assertUserPermission(ctx, req.authUser!, "view", projectId);
    return {
      members: ctx.memberTemplateService.listProjectOrgMembers(projectId),
      orgSettings: ctx.orgSettingsService.getProjectOrgConfig(projectId),
      effectivePermissions: ctx.memberOrgAclService.getEffectivePermissionsForUser(
        req.authUser!,
        projectId,
      ),
    };
  });

  app.post("/api/projects/:projectId/org/members", { preHandler: userGuard }, async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    assertProjectVisible(ctx, req.authUser!, projectId);
    ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", projectId);
    const body = validateInput(
      z.object({
        kind: z.enum(["human", "bot"]),
        displayName: z.string().trim().min(1).max(80),
        title: z.string().trim().max(80).optional(),
        orgRole: z.string().trim().min(1).max(40).optional(),
        userId: z.string().trim().min(1).nullable().optional(),
        reportsToMemberId: z.string().trim().min(1).nullable().optional(),
        permissions: OrgProjectPermissionsMapSchema.partial().optional(),
        saveAsTemplate: z.boolean().optional(),
        templateSlug: z.string().trim().min(1).max(80).optional(),
      }),
      req.body,
    );
    const res = ctx.memberTemplateService.createBlankProjectMember(projectId, {
      ...body,
      userIdActor: req.authUser!.id,
    });
    return reply.status(201).send(res);
  });

  app.post(
    "/api/projects/:projectId/org/members/instantiate-from-template",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "template_use", projectId);
      const body = validateInput(
        z.object({
          templateIdOrSlug: z.string().trim().min(1),
          displayName: z.string().trim().min(1).max(80).optional(),
          title: z.string().trim().max(80).optional(),
          kind: z.enum(["human", "bot"]).optional(),
          userId: z.string().trim().min(1).nullable().optional(),
          reportsToMemberId: z.string().trim().min(1).nullable().optional(),
          orgRole: z.string().trim().min(1).max(40).optional(),
          permissionsOverride: OrgProjectPermissionsMapSchema.partial().optional(),
          overrides: z.record(z.unknown()).optional(),
        }),
        req.body,
      );
      const member = ctx.memberTemplateService.instantiateMemberFromTemplate(projectId, body);
      return reply.status(201).send({ member });
    },
  );

  app.patch(
    "/api/projects/:projectId/org/members/:memberId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", projectId);
      const body = validateInput(
        z.object({
          displayName: z.string().trim().min(1).max(80).optional(),
          title: z.string().trim().max(80).optional(),
          orgRole: z.string().trim().min(1).max(40).optional(),
          reportsToMemberId: z.string().trim().min(1).nullable().optional(),
          permissions: OrgProjectPermissionsMapSchema.partial().optional(),
          overrides: z.record(z.unknown()).optional(),
          enabled: z.boolean().optional(),
        }),
        req.body ?? {},
      );
      return {
        member: ctx.memberTemplateService.updateProjectOrgMember(projectId, memberId, body),
      };
    },
  );

  app.delete(
    "/api/projects/:projectId/org/members/:memberId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", projectId);
      ctx.memberTemplateService.removeProjectOrgMember(projectId, memberId);
      return { ok: true };
    },
  );

  app.get(
    "/api/projects/:projectId/org/members/:memberId/template-diff",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return ctx.memberTemplateService.getMemberTemplateDiff(projectId, memberId);
    },
  );

  app.post(
    "/api/projects/:projectId/org/members/:memberId/sync-template",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", projectId);
      const body = validateInput(
        z.object({ fields: z.array(z.string().min(1)).min(1) }),
        req.body,
      );
      return {
        member: ctx.memberTemplateService.syncMemberFromTemplate(projectId, memberId, body.fields),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/org/members/:memberId/save-as-template",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "template_manage", projectId);
      const body = validateInput(
        z.object({
          scope: z.enum(["studio", "project"]).optional(),
          slug: z.string().trim().optional(),
          name: z.string().trim().optional(),
        }),
        req.body ?? {},
      );
      const template = ctx.memberTemplateService.saveMemberAsTemplate(projectId, memberId, {
        ...body,
        userId: req.authUser!.id,
      });
      return reply.status(201).send({ template });
    },
  );

  app.post(
    "/api/projects/:projectId/org/apply-org-template",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", projectId);
      const body = validateInput(
        z.object({
          orgTemplateIdOrSlug: z.string().trim().min(1),
          selectedSlotKeys: z.array(z.string().min(1)).optional(),
        }),
        req.body,
      );
      return ctx.memberTemplateService.applyOrgTemplate(projectId, body.orgTemplateIdOrSlug, {
        ownerUserId: req.authUser!.id,
        selectedSlotKeys: body.selectedSlotKeys,
      });
    },
  );

  app.post(
    "/api/projects/:projectId/org/save-as-org-template",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "template_manage", projectId);
      const body = validateInput(
        z.object({
          slug: z.string().trim().min(1).max(80),
          name: z.string().trim().min(1).max(120),
          description: z.string().max(1000).optional(),
        }),
        req.body,
      );
      const template = ctx.memberTemplateService.saveProjectAsOrgTemplate(projectId, {
        ...body,
        userId: req.authUser!.id,
      });
      return reply.status(201).send({ template });
    },
  );

  // ==================== Work Items ====================

  app.get("/api/projects/:projectId/work-items", { preHandler: userGuard }, async (req) => {
    const { projectId } = req.params as { projectId: string };
    assertProjectVisible(ctx, req.authUser!, projectId);
    assertUserPermission(ctx, req.authUser!, "view", projectId);
    const q = (req.query ?? {}) as Record<string, string | undefined>;
    return {
      items: ctx.workItemService.listWorkItems(projectId, {
        status:
          q.status && q.status !== "all"
            ? validateInput(WorkItemStatusSchema, q.status, "INVALID_STATUS_FILTER")
            : "all",
        assigneeMemberId: q.assigneeMemberId,
        ownerMemberId: q.ownerMemberId,
        unclaimedOnly: q.unclaimedOnly === "true",
        itemType:
          q.itemType && q.itemType !== "all"
            ? validateInput(WorkItemTypeSchema, q.itemType, "INVALID_TYPE_FILTER")
            : "all",
        priority:
          q.priority && q.priority !== "all"
            ? validateInput(WorkItemPrioritySchema, q.priority, "INVALID_PRIORITY_FILTER")
            : "all",
        phaseName: q.phaseName,
        label: q.label,
        q: q.q,
        includeArchived: q.includeArchived === "true",
        onlyArchived: q.onlyArchived === "true",
      }),
    };
  });

  app.post("/api/projects/:projectId/work-items", { preHandler: userGuard }, async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    assertProjectVisible(ctx, req.authUser!, projectId);
    ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
    const body = validateInput(CreateWorkItemInputSchema, req.body);
    const item = ctx.workItemService.createWorkItem(projectId, body, actorFromRequest(ctx, req));
    return reply.status(201).send({ item });
  });

  app.get(
    "/api/projects/:projectId/work-items/:itemId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return ctx.workItemService.getWorkItemDetail(projectId, itemId);
    },
  );

  app.patch(
    "/api/projects/:projectId/work-items/:itemId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const body = validateInput(UpdateWorkItemInputSchema, req.body);
      return {
        item: ctx.workItemService.updateWorkItem(projectId, itemId, body, actorFromRequest(ctx, req)),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/claim",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "claim", projectId);
      const body = validateInput(ClaimWorkItemInputSchema, req.body);
      return {
        item: ctx.workItemService.claimWorkItem(projectId, itemId, body, actorFromRequest(ctx, req)),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/unclaim",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "claim", projectId);
      const body = validateInput(
        z.object({ expectedVersion: z.number().int().positive() }),
        req.body,
      );
      return {
        item: ctx.workItemService.unclaimWorkItem(
          projectId,
          itemId,
          body.expectedVersion,
          actorFromRequest(ctx, req),
        ),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/assign",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "assign", projectId);
      const body = validateInput(
        z.object({
          expectedVersion: z.number().int().positive(),
          assigneeMemberId: z.string().trim().min(1).nullable(),
        }),
        req.body,
      );
      return {
        item: ctx.workItemService.assignWorkItem(projectId, itemId, body, actorFromRequest(ctx, req)),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/transition",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const body = validateInput(TransitionWorkItemInputSchema, req.body);
      return {
        item: ctx.workItemService.transitionWorkItem(
          projectId,
          itemId,
          body,
          actorFromRequest(ctx, req),
        ),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/ask-human",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const body = validateInput(AskHumanWorkItemInputSchema, req.body);
      return {
        item: ctx.workItemService.askHumanOnWorkItem(
          projectId,
          itemId,
          body,
          actorFromRequest(ctx, req),
        ),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/answer",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(AnswerWorkItemInputSchema, req.body);
      return {
        item: await ctx.workItemService.answerWorkItemDecision(
          projectId,
          itemId,
          body,
          actorFromRequest(ctx, req),
        ),
      };
    },
  );

  app.delete(
    "/api/projects/:projectId/work-items/:itemId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const q = (req.query ?? {}) as { mode?: string; reason?: string };
      ctx.workItemService.archiveOrDeleteWorkItem(
        projectId,
        itemId,
        { mode: q.mode === "permanent" ? "permanent" : "archive", reason: q.reason },
        actorFromRequest(ctx, req),
      );
      return { ok: true };
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/restore",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      return { item: ctx.workItemService.restoreWorkItem(projectId, itemId, actorFromRequest(ctx, req)) };
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/dispatch-ticket",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "dispatch", projectId);
      const body = validateInput(
        z.object({
          title: z.string().trim().min(1).max(200).optional(),
          mandate: z.string().trim().min(1).max(8000).optional(),
          roleLabel: z.string().trim().max(40).optional(),
          taskType: z.string().trim().max(40).optional(),
          providerId: z.string().trim().max(80).optional(),
          modelId: z.string().trim().max(160).nullable().optional(),
        }),
        req.body ?? {},
      );
      const res = await ctx.workItemService.dispatchTicketFromWorkItem(
        projectId,
        itemId,
        body,
        actorFromRequest(ctx, req),
      );
      return reply.status(201).send(res);
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/checklists",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const body = validateInput(CreateWorkItemChecklistInputSchema, req.body);
      const checklist = ctx.workItemService.addChecklistItem(
        projectId,
        itemId,
        body,
        actorFromRequest(ctx, req),
      );
      return reply.status(201).send({ checklist });
    },
  );

  app.patch(
    "/api/projects/:projectId/work-items/:itemId/checklists/:cid",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId, cid } = req.params as {
        projectId: string;
        itemId: string;
        cid: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const body = validateInput(UpdateWorkItemChecklistInputSchema, req.body);
      return {
        checklist: ctx.workItemService.updateChecklistItem(
          projectId,
          itemId,
          cid,
          body,
          actorFromRequest(ctx, req),
        ),
      };
    },
  );

  app.delete(
    "/api/projects/:projectId/work-items/:itemId/checklists/:cid",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId, cid } = req.params as {
        projectId: string;
        itemId: string;
        cid: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      ctx.workItemService.deleteChecklistItem(projectId, itemId, cid, actorFromRequest(ctx, req));
      return { ok: true };
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/dependencies",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "plan_schedule", projectId);
      const body = validateInput(AddWorkItemDependencyInputSchema, req.body);
      const dependency = ctx.workItemService.addDependency(
        projectId,
        itemId,
        body,
        actorFromRequest(ctx, req),
      );
      return reply.status(201).send({ dependency });
    },
  );

  app.delete(
    "/api/projects/:projectId/work-items/:itemId/dependencies/:depId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId, depId } = req.params as {
        projectId: string;
        itemId: string;
        depId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "plan_schedule", projectId);
      ctx.workItemService.removeDependency(projectId, itemId, depId, actorFromRequest(ctx, req));
      return { ok: true };
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/watchers",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const body = validateInput(
        z.object({ memberId: z.string().trim().min(1).optional() }),
        req.body ?? {},
      );
      const memberId =
        body.memberId ??
        ctx.memberIdentityService.resolveMemberIdForUser(req.authUser!, ctx.producerMemberId);
      ctx.workItemService.addWatcher(projectId, itemId, memberId);
      return { ok: true };
    },
  );

  app.delete(
    "/api/projects/:projectId/work-items/:itemId/watchers/:memberId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId, memberId } = req.params as {
        projectId: string;
        itemId: string;
        memberId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      ctx.workItemService.removeWatcher(projectId, itemId, memberId);
      return { ok: true };
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/events",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(
        z.object({ bodyMd: z.string().trim().min(1).max(8000) }),
        req.body,
      );
      const event = ctx.workItemService.addComment(
        projectId,
        itemId,
        body.bodyMd,
        actorFromRequest(ctx, req),
      );
      return reply.status(201).send({ event });
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/links",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const body = validateInput(
        z.object({
          kind: WorkItemLinkKindSchema,
          ref: z.string().trim().min(1).max(500),
          meta: z.record(z.unknown()).optional(),
        }),
        req.body,
      );
      const link = ctx.workItemService.addLink(
        projectId,
        itemId,
        body.kind,
        body.ref,
        body.meta ?? {},
        actorFromRequest(ctx, req),
      );
      return reply.status(201).send({ link });
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/from-ticket/:jobId",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, jobId } = req.params as { projectId: string; jobId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const item = ctx.workItemService.convertStandaloneTicketToWorkItem(
        projectId,
        jobId,
        actorFromRequest(ctx, req),
      );
      return reply.status(201).send({ item });
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/from-dag-task/:taskId",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, taskId } = req.params as { projectId: string; taskId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const item = ctx.workItemService.convertLegacyDagTaskToWorkItem(
        projectId,
        taskId,
        actorFromRequest(ctx, req),
      );
      return reply.status(201).send({ item });
    },
  );

  // ==================== Unified Board & Gantt Timeline ====================

  app.get("/api/projects/:projectId/board", { preHandler: userGuard }, async (req) => {
    const { projectId } = req.params as { projectId: string };
    assertProjectVisible(ctx, req.authUser!, projectId);
    assertUserPermission(ctx, req.authUser!, "view", projectId);
    const q = (req.query ?? {}) as Record<string, string | undefined>;
    return ctx.boardTimelineService.getProjectBoard(projectId, {
      status:
        q.status && q.status !== "all"
          ? validateInput(WorkItemStatusSchema, q.status, "INVALID_STATUS_FILTER")
          : "all",
      assigneeMemberId: q.assigneeMemberId,
      ownerMemberId: q.ownerMemberId,
      unclaimedOnly: q.unclaimedOnly === "true",
      itemType:
        q.itemType && q.itemType !== "all"
          ? validateInput(WorkItemTypeSchema, q.itemType, "INVALID_TYPE_FILTER")
          : "all",
      priority:
        q.priority && q.priority !== "all"
          ? validateInput(WorkItemPrioritySchema, q.priority, "INVALID_PRIORITY_FILTER")
          : "all",
      phaseName: q.phaseName,
      label: q.label,
      q: q.q,
      expandLinkedTickets: q.expandLinkedTickets === "true",
    });
  });

  app.get("/api/projects/:projectId/board/timeline", { preHandler: userGuard }, async (req) => {
    const { projectId } = req.params as { projectId: string };
    assertProjectVisible(ctx, req.authUser!, projectId);
    assertUserPermission(ctx, req.authUser!, "view", projectId);
    const q = (req.query ?? {}) as Record<string, string | undefined>;
    return ctx.boardTimelineService.getProjectTimeline(projectId, {
      status:
        q.status && q.status !== "all"
          ? validateInput(WorkItemStatusSchema, q.status, "INVALID_STATUS_FILTER")
          : "all",
      assigneeMemberId: q.assigneeMemberId,
      ownerMemberId: q.ownerMemberId,
      unclaimedOnly: q.unclaimedOnly === "true",
      itemType:
        q.itemType && q.itemType !== "all"
          ? validateInput(WorkItemTypeSchema, q.itemType, "INVALID_TYPE_FILTER")
          : "all",
      priority:
        q.priority && q.priority !== "all"
          ? validateInput(WorkItemPrioritySchema, q.priority, "INVALID_PRIORITY_FILTER")
          : "all",
      phaseName: q.phaseName,
      label: q.label,
      q: q.q,
    });
  });

  app.patch(
    "/api/projects/:projectId/board/timeline/batch",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      const body = validateInput(BatchTimelineScheduleInputSchema, req.body);
      const res = ctx.boardTimelineService.batchUpdateTimelineSchedule(
        projectId,
        body,
        req.authUser!,
        actorFromRequest(ctx, req),
      );
      for (const item of res.updatedItems) {
        ctx.wsHub.broadcastToWeb(projectId, {
          type: "work_item.updated",
          projectId,
          itemId: item.id,
          status: item.status,
          version: item.version,
          ts: Date.now(),
        });
      }
      return res;
    },
  );
}
