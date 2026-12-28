import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  CreateArchetypeInputSchema,
  CreateMemberTemplateInputSchema,
  CreateOrgTemplateInputSchema,
  UpdateMemberTemplateInputSchema,
  UpdateOrgTemplateInputSchema,
} from "@gamestudio/protocol";
import {
  assertProjectVisible,
  filterVisibleByProject,
  validateInput,
  type AppContext,
} from "../../middleware.js";
import { assertOrgModelSelectionAllowed, type OrgRouteGuards } from "./shared.js";

/** Registers Archetypes, Member Templates, and Org Templates routes (23 routes). */
export function registerOrgTemplateRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  guards: OrgRouteGuards,
): void {
  const { userGuard, bridgeTemplatesGuard } = guards;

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

  app.get("/api/member-templates", { preHandler: bridgeTemplatesGuard }, async (req) => {
    const q = (req.query ?? {}) as {
      scope?: string;
      projectId?: string;
      kind?: string;
      category?: string;
      includeArchived?: string;
    };
    if (q.projectId) {
      assertProjectVisible(ctx, req.authUser!, q.projectId);
    }
    const templates = ctx.memberTemplateService.listTemplates({
      scope: q.scope,
      projectId: q.projectId,
      kind: q.kind,
      category: q.category,
      includeArchived: q.includeArchived === "true",
    });
    return {
      templates: filterVisibleByProject(ctx, req.authUser!, templates, (t) => t.projectId),
    };
  });

  app.get("/api/member-templates/:id", { preHandler: bridgeTemplatesGuard }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const template = ctx.memberTemplateService.getTemplate(id);
    if (!template) {
      return reply
        .status(404)
        .send({ error: "TEMPLATE_NOT_FOUND", message: "Template not found" });
    }
    if (template.projectId) {
      assertProjectVisible(ctx, req.authUser!, template.projectId);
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
    assertOrgModelSelectionAllowed(ctx, body.turnModelPrefs);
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
    if (body.turnModelPrefs !== undefined) {
      assertOrgModelSelectionAllowed(ctx, body.turnModelPrefs, existing?.turnModelPrefs);
    }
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
    const { id } = req.params as { id: string };
    const existing = ctx.memberTemplateService.getTemplate(id);
    if (existing?.projectId) {
      assertProjectVisible(ctx, req.authUser!, existing.projectId);
    }
    ctx.memberOrgAclService.assertOrgPermission(
      req.authUser!,
      "template_manage",
      existing?.projectId ?? undefined,
    );
    return { template: ctx.memberTemplateService.archiveTemplate(id) };
  });

  app.post("/api/member-templates/:id/restore", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const existing = ctx.memberTemplateService.getTemplate(id);
    if (existing?.projectId) {
      assertProjectVisible(ctx, req.authUser!, existing.projectId);
    }
    ctx.memberOrgAclService.assertOrgPermission(
      req.authUser!,
      "template_manage",
      existing?.projectId ?? undefined,
    );
    return { template: ctx.memberTemplateService.restoreTemplate(id) };
  });

  app.post("/api/member-templates/:id/trust", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const existing = ctx.memberTemplateService.getTemplate(id);
    if (existing?.projectId) {
      assertProjectVisible(ctx, req.authUser!, existing.projectId);
    }
    ctx.memberOrgAclService.assertOrgPermission(
      req.authUser!,
      "template_manage",
      existing?.projectId ?? undefined,
    );
    return { template: ctx.memberTemplateService.trustTemplate(id) };
  });

  app.get("/api/member-templates/:id/versions", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const existing = ctx.memberTemplateService.getTemplate(id);
    if (existing?.projectId) {
      assertProjectVisible(ctx, req.authUser!, existing.projectId);
    }
    return { versions: ctx.memberTemplateService.listTemplateVersions(id) };
  });

  app.get("/api/member-templates/:id/export", { preHandler: bridgeTemplatesGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const existing = ctx.memberTemplateService.getTemplate(id);
    if (existing?.projectId) {
      assertProjectVisible(ctx, req.authUser!, existing.projectId);
    }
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
    if (q.projectId) {
      assertProjectVisible(ctx, req.authUser!, q.projectId);
    }
    const templates = ctx.memberTemplateService.listOrgTemplates({
      scope: q.scope,
      projectId: q.projectId,
      includeArchived: q.includeArchived === "true",
    });
    return {
      templates: filterVisibleByProject(ctx, req.authUser!, templates, (t) => t.projectId),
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
}
