import fs from "node:fs";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  USER_AVATAR_MAX_BYTES,
  AddWorkItemDependencyInputSchema,
  AnswerWorkItemInputSchema,
  AskHumanWorkItemInputSchema,
  AttachStudioMemberToProjectInputSchema,
  BatchTimelineScheduleInputSchema,
  ClaimWorkItemInputSchema,
  CreateArchetypeInputSchema,
  CreateExternalChannelBindingInputSchema,
  CreateMemberTemplateInputSchema,
  CreateMemoryFactInputSchema,
  CreateMemoryTopicInputSchema,
  CreateOrgAutomationInputSchema,
  CreateOrgBridgeTokenInputSchema,
  CreateOrgMemberProposalInputSchema,
  CreateOrgTemplateInputSchema,
  CreateOrgThreadInputSchema,
  CreateStudioMemberInputSchema,
  CreateWorkItemChecklistInputSchema,
  CreateWorkItemInputSchema,
  DecideOrgMemberProposalInputSchema,
  ListOrgThreadsQuerySchema,
  MemberMemoryExportBundleSchema,
  OrgAutomationStatusSchema,
  OrgBridgeAckInputSchema,
  OrgBridgePollQuerySchema,
  OrgBridgeSendInputSchema,
  OrgProjectPermissionsMapSchema,
  PostOrgMessageInputSchema,
  TaskLifecycleStageSchema,
  TransitionWorkItemInputSchema,
  UpdateBotProfileInputSchema,
  UpdateExternalChannelBindingInputSchema,
  UpdateMemberTemplateInputSchema,
  UpdateMemoryFactInputSchema,
  UpdateMemoryTopicInputSchema,
  UpdateOrgAutomationInputSchema,
  UpdateOrgDeliveryInputSchema,
  UpdateOrgTemplateInputSchema,
  UpdateOrgThreadInputSchema,
  UpdateProjectMemberBindingInputSchema,
  UpdateStudioMemberInputSchema,
  UpdateWorkItemChecklistInputSchema,
  UpdateWorkItemInputSchema,
  WorkItemLinkKindSchema,
  WorkItemPrioritySchema,
  WorkItemStatusSchema,
  WorkItemTypeSchema,
  isTargetAllowedByPool,
  type OrgBridgeScope,
} from "@gamestudio/protocol";
import {
  assertProjectVisible,
  assertUserPermission,
  extractBearerToken,
  filterVisibleByProject,
  requireUserSession,
  validateInput,
  type AppContext,
} from "../middleware.js";
import { ServiceError } from "../../services/json-helpers.js";
import {
  getMemberAvatarFile,
  resetMemberCustomAvatar,
  saveMemberCustomAvatar,
} from "../../org/member-avatar-storage.js";

function actorFromRequest(ctx: AppContext, req: { authUser?: { id: string; username: string; displayName: string; role: string; isActive: boolean } }) {
  const user = req.authUser!;
  const memberId = ctx.memberIdentityService.resolveMemberIdForUser(user, ctx.producerMemberId);
  return { userId: user.id, memberId };
}

function makeOrgOrBridgeGuard(ctx: AppContext, requiredScope?: OrgBridgeScope) {
  const fallbackUserGuard = requireUserSession(ctx);
  return async (
    req: import("fastify").FastifyRequest,
    reply: import("fastify").FastifyReply,
  ) => {
    const bearer = extractBearerToken(req);
    if (bearer && bearer.startsWith("gsb_")) {
      const params = (req.params ?? {}) as { projectId?: string };
      const body = (req.body ?? {}) as { projectId?: string };
      const query = (req.query ?? {}) as { projectId?: string };
      const targetProjectId = params.projectId ?? body.projectId ?? query.projectId ?? null;
      const auth = ctx.orgBridgeService.authenticateToken(bearer, requiredScope, targetProjectId);
      req.bridgeAuth = auth;
      req.authUser = auth.user;
      return;
    }
    await (fallbackUserGuard as (r: typeof req, rep: typeof reply) => Promise<void>)(req, reply);
  };
}

export async function registerOrgRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const userGuard = requireUserSession(ctx);
  const bridgeReadGuard = makeOrgOrBridgeGuard(ctx, "org:read");
  const bridgeItemsGuard = makeOrgOrBridgeGuard(ctx, "org:items");
  const bridgePersonaGuard = makeOrgOrBridgeGuard(ctx, "org:persona");
  const bridgeTemplatesGuard = makeOrgOrBridgeGuard(ctx, "org:templates");
  const bridgeSendGuard = makeOrgOrBridgeGuard(ctx, "org:bridge");
  const bridgeAutoGuard = makeOrgOrBridgeGuard(ctx, "org:automations");
  const bridgeChanGuard = makeOrgOrBridgeGuard(ctx, "org:channels");

  const assertOrgModelSelectionAllowed = (
    appCtx: AppContext,
    nextPrefs: Record<string, unknown> | undefined,
    prevPrefs?: Record<string, unknown> | undefined,
  ): void => {
    const settings = appCtx.dispatcherService.getSettings();
    if (settings.dispatchSchemaVersion !== 3 || !nextPrefs) return;
    const nextProv = typeof nextPrefs.providerId === "string" ? nextPrefs.providerId.trim() : "";
    const nextModel = typeof nextPrefs.modelId === "string" ? nextPrefs.modelId.trim() : "";
    if (!nextProv && !nextModel) return;
    const prevProv = typeof prevPrefs?.providerId === "string" ? prevPrefs.providerId.trim() : "";
    const prevModel = typeof prevPrefs?.modelId === "string" ? prevPrefs.modelId.trim() : "";
    if (prevPrefs && nextProv === prevProv && nextModel === prevModel) return;
    const allowed = nextProv
      ? isTargetAllowedByPool(settings.modelPool, nextProv, nextModel)
      : settings.modelPool.entries.some(
          (e) => e.modelId.toLowerCase() === nextModel.toLowerCase(),
        );
    if (!allowed) {
      const selected = settings.modelPool.entries.map((e) => `${e.providerId}/${e.modelId}`);
      const targetLabel = nextProv
        ? `${nextProv}${nextModel ? `/${nextModel}` : ""}`
        : nextModel;
      throw new ServiceError(
        `模型 '${targetLabel}' 不在已选「我的模型」矩阵中。当前已选模型：${selected.join(", ") || "(空)"}`,
        400,
        "MODEL_NOT_SELECTED",
      );
    }
  };

  const assertMemberBelongsToProject = (projectId: string, memberId: string): void => {
    const bound = ctx.db
      .prepare(
        "SELECT 1 FROM project_members WHERE project_id = ? AND member_id = ? LIMIT 1",
      )
      .get(projectId, memberId);
    if (bound) return;
    const exists = ctx.db
      .prepare("SELECT 1 FROM members WHERE id = ? LIMIT 1")
      .get(memberId);
    if (exists) {
      throw new ServiceError(
        `Member '${memberId}' does not belong to project '${projectId}'`,
        403,
        "MEMBER_PROJECT_MISMATCH",
      );
    }
    throw new ServiceError(`Member '${memberId}' not found`, 404, "MEMBER_NOT_FOUND");
  };

  // ==================== Feature Flags & Personal Inbox ====================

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
        maxOrgDepth: z.number().int().min(1).max(4).nullable().optional(),
        maxBots: z.number().int().min(1).max(32).nullable().optional(),
        dailyBudgetUsd: z.number().min(0).max(100_000).nullable().optional(),
        allowR2CodeSummary: z.boolean().optional(),
      }),
      req.body ?? {},
    );
    return { orgSettings: ctx.orgSettingsService.updateProjectOrgConfig(projectId, body) };
  });

  app.get("/api/projects/:projectId/org/members", { preHandler: bridgeReadGuard }, async (req) => {
    const { projectId } = req.params as { projectId: string };
    assertProjectVisible(ctx, req.authUser!, projectId);
    assertUserPermission(ctx, req.authUser!, "view", projectId);
    ctx.memberTemplateService.ensureDefaultDirectorForProject(projectId);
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
        saveAsTemplate: z.boolean().optional(),
        templateSlug: z.string().trim().min(1).max(80).optional(),
      }),
      req.body,
    );
    if (body.turnModelPrefs !== undefined) {
      assertOrgModelSelectionAllowed(ctx, body.turnModelPrefs);
    }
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
          avatar: z.record(z.unknown()).optional(),
          botProfileOverrides: z
            .object({
              behaviorProfile: z.string().trim().min(1).max(40).optional(),
              charterMd: z.string().max(12000).optional(),
              neverRules: z.array(z.string().trim().min(1).max(240)).max(32).optional(),
              readScope: z.record(z.unknown()).optional(),
              turnModelPrefs: z.record(z.unknown()).optional(),
              dispatchPrefs: z.record(z.unknown()).optional(),
              autonomy: z.string().trim().min(1).max(40).optional(),
              budget: z.record(z.unknown()).optional(),
            })
            .optional(),
          permissionsOverride: OrgProjectPermissionsMapSchema.partial().optional(),
          overrides: z.record(z.unknown()).optional(),
        }),
        req.body,
      );
      if (body.botProfileOverrides?.turnModelPrefs !== undefined) {
        assertOrgModelSelectionAllowed(ctx, body.botProfileOverrides.turnModelPrefs);
      }
      if (
        body.overrides &&
        typeof body.overrides.turnModelPrefs === "object" &&
        body.overrides.turnModelPrefs !== null
      ) {
        assertOrgModelSelectionAllowed(
          ctx,
          body.overrides.turnModelPrefs as Record<string, unknown>,
        );
      }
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
          avatar: z.record(z.unknown()).optional(),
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
      const q = (req.query ?? {}) as { replacementDirectorMemberId?: string };
      const body = (req.body ?? {}) as { replacementDirectorMemberId?: string | null };
      const replacementDirectorMemberId =
        (typeof body?.replacementDirectorMemberId === "string"
          ? body.replacementDirectorMemberId
          : q.replacementDirectorMemberId) ?? null;
      ctx.memberTemplateService.removeProjectOrgMember(projectId, memberId, {
        replacementDirectorMemberId,
      });
      return { ok: true };
    },
  );

  app.post(
    "/api/projects/:projectId/org/members/:memberId/avatar",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      if (
        !ctx.memberOrgAclService.hasOrgPermission(req.authUser!, "manage_org", projectId) &&
        !ctx.memberOrgAclService.hasOrgPermission(req.authUser!, "edit_charter", projectId)
      ) {
        ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", projectId);
      }
      const pm = ctx.memberTemplateService
        .listProjectOrgMembers(projectId)
        .find((m) => m.memberId === memberId);
      if (!pm) {
        throw new ServiceError(`Project member '${memberId}' not found`, 404, "PROJECT_MEMBER_NOT_FOUND");
      }

      let filePart;
      try {
        filePart = await req.file({
          limits: { files: 1, fileSize: USER_AVATAR_MAX_BYTES },
        });
      } catch (err) {
        if (
          err &&
          typeof err === "object" &&
          "code" in err &&
          (err as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE"
        ) {
          throw new ServiceError("头像图片不能超过 2MB", 413, "AVATAR_TOO_LARGE");
        }
        throw err;
      }
      if (!filePart) {
        throw new ServiceError("请先选择头像图片文件", 400, "MISSING_UPLOAD_FILE");
      }
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      for await (const rawChunk of filePart.file) {
        const chunk = Buffer.isBuffer(rawChunk)
          ? rawChunk
          : Buffer.from(rawChunk as Uint8Array);
        totalBytes += chunk.length;
        if (totalBytes > USER_AVATAR_MAX_BYTES) {
          throw new ServiceError("头像图片不能超过 2MB", 413, "AVATAR_TOO_LARGE");
        }
        chunks.push(chunk);
      }
      if (filePart.file.truncated) {
        throw new ServiceError("头像图片不能超过 2MB", 413, "AVATAR_TOO_LARGE");
      }
      const avatar = saveMemberCustomAvatar(
        ctx.db,
        ctx.config.dataDir,
        memberId,
        Buffer.concat(chunks, totalBytes),
      );
      ctx.wsHub.broadcastToWeb(projectId, {
        type: "org.member.updated",
        projectId,
        memberId,
        ts: Date.now(),
      });
      const updatedMember = ctx.memberTemplateService
        .listProjectOrgMembers(projectId)
        .find((m) => m.memberId === memberId)!;
      return { member: updatedMember, avatar };
    },
  );

  app.delete(
    "/api/projects/:projectId/org/members/:memberId/avatar",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      if (
        !ctx.memberOrgAclService.hasOrgPermission(req.authUser!, "manage_org", projectId) &&
        !ctx.memberOrgAclService.hasOrgPermission(req.authUser!, "edit_charter", projectId)
      ) {
        ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", projectId);
      }
      const pm = ctx.memberTemplateService
        .listProjectOrgMembers(projectId)
        .find((m) => m.memberId === memberId);
      if (!pm) {
        throw new ServiceError(`Project member '${memberId}' not found`, 404, "PROJECT_MEMBER_NOT_FOUND");
      }
      const avatar = resetMemberCustomAvatar(ctx.db, ctx.config.dataDir, memberId);
      ctx.wsHub.broadcastToWeb(projectId, {
        type: "org.member.updated",
        projectId,
        memberId,
        ts: Date.now(),
      });
      const updatedMember = ctx.memberTemplateService
        .listProjectOrgMembers(projectId)
        .find((m) => m.memberId === memberId)!;
      return { member: updatedMember, avatar };
    },
  );

  app.get("/api/org/members/:memberId/avatar", { preHandler: userGuard }, async (req, reply) => {
    const { memberId } = req.params as { memberId: string };
    const avatarFile = getMemberAvatarFile(ctx.db, ctx.config.dataDir, memberId);
    if (!avatarFile) {
      throw new ServiceError("Avatar not found", 404, "AVATAR_NOT_FOUND");
    }
    reply.header("Content-Type", avatarFile.mimeType);
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Content-Security-Policy", "sandbox; default-src 'none'");
    reply.header("Cache-Control", "private, max-age=31536000, immutable");
    reply.header("Content-Disposition", "inline");
    return reply.send(fs.createReadStream(avatarFile.absPath));
  });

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

  app.get("/api/projects/:projectId/work-items", { preHandler: bridgeReadGuard }, async (req) => {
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
        lifecycleStage:
          q.lifecycleStage && q.lifecycleStage !== "all"
            ? validateInput(TaskLifecycleStageSchema, q.lifecycleStage, "INVALID_STAGE_FILTER")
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

  app.post("/api/projects/:projectId/work-items", { preHandler: bridgeItemsGuard }, async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    assertProjectVisible(ctx, req.authUser!, projectId);
    ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
    const body = validateInput(CreateWorkItemInputSchema, req.body);
    const item = ctx.workItemService.createWorkItem(projectId, body, actorFromRequest(ctx, req));
    return reply.status(201).send({ item });
  });

  app.get(
    "/api/projects/:projectId/work-items/:itemId",
    { preHandler: bridgeReadGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const q = (req.query ?? {}) as { includeDiff?: string };
      const includeDiff = q.includeDiff === "true" || q.includeDiff === "1";
      return ctx.workItemService.getWorkItemDetail(
        projectId,
        itemId,
        includeDiff
          ? {
              includeDiff: true,
              getDiffFiles: (tid) =>
                ctx.dispatcherService.getProjectTaskReportDiffFiles(projectId, tid),
            }
          : undefined,
      );
    },
  );

  app.patch(
    "/api/projects/:projectId/work-items/:itemId",
    { preHandler: bridgeItemsGuard },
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
    { preHandler: bridgeItemsGuard },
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
    { preHandler: bridgeItemsGuard },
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
      if (body.providerId?.trim() || body.modelId?.trim()) {
        ctx.schedulingOrchestrator.assertSelectedModelOrThrow(body.providerId, body.modelId);
      }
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
    { preHandler: bridgeItemsGuard },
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
      lifecycleStage:
        q.lifecycleStage && q.lifecycleStage !== "all"
          ? validateInput(TaskLifecycleStageSchema, q.lifecycleStage, "INVALID_STAGE_FILTER")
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

  // ==================== Member Profiles, Charter Revisions & Memory Freshness (Phase 1B) ====================

  const isProjectOwnerUser = (projectId: string, userId: string, memberId: string): boolean => {
    const user = ctx.authService.getUserById(userId);
    if (user?.role === "admin") return true;
    const row = ctx.db
      .prepare(
        "SELECT org_role FROM project_members WHERE project_id = ? AND member_id = ? AND enabled = 1 LIMIT 1",
      )
      .get(projectId, memberId) as { org_role?: string } | undefined;
    return row?.org_role === "owner";
  };

  app.get(
    "/api/projects/:projectId/members/:memberId/profile",
    { preHandler: bridgePersonaGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      assertMemberBelongsToProject(projectId, memberId);
      return ctx.memberProfileService.getProfile(projectId, memberId);
    },
  );

  app.patch(
    "/api/projects/:projectId/members/:memberId/profile",
    { preHandler: bridgePersonaGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_charter", projectId);
      assertMemberBelongsToProject(projectId, memberId);
      const body = validateInput(UpdateBotProfileInputSchema, req.body ?? {});
      if (body.turnModelPrefs !== undefined) {
        const existingView = ctx.memberProfileService.getProfile(projectId, memberId);
        assertOrgModelSelectionAllowed(
          ctx,
          body.turnModelPrefs,
          existingView.profile?.turnModelPrefs,
        );
      }
      const actor = actorFromRequest(ctx, req);
      return ctx.memberProfileService.updateProfile(projectId, memberId, body, {
        userId: actor.userId,
        memberId: actor.memberId,
        isBot: false,
      });
    },
  );

  app.get(
    "/api/projects/:projectId/members/:memberId/profile/revisions",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      assertMemberBelongsToProject(projectId, memberId);
      return { revisions: ctx.memberProfileService.listRevisions(memberId) };
    },
  );

  app.post(
    "/api/projects/:projectId/members/:memberId/profile/rollback",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_charter", projectId);
      assertMemberBelongsToProject(projectId, memberId);
      const body = validateInput(
        z.object({
          targetVersion: z.number().int().positive(),
          reason: z.string().max(400).optional(),
        }),
        req.body,
      );
      return ctx.memberProfileService.rollbackProfile(
        projectId,
        memberId,
        body.targetVersion,
        req.authUser!.id,
        body.reason,
      );
    },
  );

  app.get(
    "/api/projects/:projectId/members/:memberId/memory/facts",
    { preHandler: bridgePersonaGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      assertMemberBelongsToProject(projectId, memberId);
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
      assertMemberBelongsToProject(projectId, memberId);
      const body = validateInput(CreateMemoryFactInputSchema, req.body);
      const actor = actorFromRequest(ctx, req);
      const res = ctx.memoryFreshnessService.writeFact(memberId, projectId, body, {
        actorKind: "human",
        userId: actor.userId,
        memberId: actor.memberId,
        isOwner: isProjectOwnerUser(projectId, actor.userId, actor.memberId),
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
      assertMemberBelongsToProject(projectId, memberId);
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
            isOwner: isProjectOwnerUser(projectId, actor.userId, actor.memberId),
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
      assertMemberBelongsToProject(projectId, memberId);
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
      assertMemberBelongsToProject(projectId, memberId);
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
      assertMemberBelongsToProject(projectId, memberId);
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
      assertMemberBelongsToProject(projectId, memberId);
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
      assertMemberBelongsToProject(projectId, memberId);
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
      assertMemberBelongsToProject(projectId, memberId);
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
      assertMemberBelongsToProject(projectId, memberId);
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
      assertMemberBelongsToProject(projectId, memberId);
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
      assertMemberBelongsToProject(projectId, memberId);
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
      assertMemberBelongsToProject(projectId, memberId);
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
      assertMemberBelongsToProject(projectId, memberId);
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
      assertMemberBelongsToProject(projectId, memberId);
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
      assertMemberBelongsToProject(projectId, memberId);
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
      assertMemberBelongsToProject(projectId, memberId);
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
      assertMemberBelongsToProject(projectId, memberId);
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
      assertMemberBelongsToProject(projectId, memberId);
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
      assertMemberBelongsToProject(projectId, memberId);
      const body = validateInput(MemberMemoryExportBundleSchema, req.body, "INVALID_MEMORY_BUNDLE");
      const actor = actorFromRequest(ctx, req);
      return ctx.memoryFreshnessService.importMemoryBundle(memberId, projectId, body, {
        actorKind: "human",
        userId: actor.userId,
        memberId: actor.memberId,
        isOwner: isProjectOwnerUser(projectId, actor.userId, actor.memberId),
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
      assertMemberBelongsToProject(projectId, memberId);
      return ctx.memoryFreshnessService.syncWorkspaceMirror(memberId, projectId);
    },
  );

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
      const actor = actorFromRequest(ctx, req);
      return ctx.orgMessageBus.listThreadMessages(projectId, threadId, {
        ...actor,
        user: req.authUser!,
      });
    },
  );

  app.post(
    "/api/projects/:projectId/org/threads/:threadId/messages",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, threadId } = req.params as { projectId: string; threadId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "message", projectId);
      const body = validateInput(PostOrgMessageInputSchema, req.body);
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
      assertMemberBelongsToProject(projectId, memberId);
      const body = validateInput(
        z.object({ paused: z.boolean(), reason: z.string().max(240).nullable().optional() }),
        req.body ?? {},
      );
      ctx.botTurnRunner.setBotPaused(projectId, memberId, body.paused, body.reason ?? null);
      return { ok: true, profile: ctx.memberProfileService.getBotProfile(memberId) };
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
          idempotencyKey: z.string().trim().min(1).max(160).optional(),
        }),
        req.body ?? {},
      );
      const actor = actorFromRequest(ctx, req);
      const res = ctx.botTurnRunner.scheduleBotTurn({
        projectId,
        memberId,
        triggerKind: "manual",
        triggerItemId: body.workItemId ?? null,
        onBehalfOfMemberId: actor.memberId,
        onBehalfOfUserId: actor.userId,
        manualPrompt: body.prompt ?? null,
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
