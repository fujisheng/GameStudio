import fs from "node:fs";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  USER_AVATAR_MAX_BYTES,
  OrgProjectPermissionsMapSchema,
  UpdateBotProfileInputSchema,
} from "@gamestudio/protocol";
import {
  assertProjectVisible,
  assertUserPermission,
  validateInput,
  type AppContext,
} from "../../middleware.js";
import { ServiceError } from "../../../services/json-helpers.js";
import {
  getMemberAvatarFile,
  resetMemberCustomAvatar,
  saveMemberCustomAvatar,
} from "../../../org/member-avatar-storage.js";
import {
  actorFromRequest,
  assertMemberBelongsToProject,
  assertOrgModelSelectionAllowed,
  assertOrgScopePermission,
  assertOrgScopeUserPermission,
  assertOrgScopeVisible,
  type OrgRouteGuards,
} from "./shared.js";
import { isGlobalOrgScopeId } from "../../../org/org-scope.js";

/**
 * Isolated legacy lazy-initialization side effect on GET /api/projects/:projectId/org/members.
 * Retained because existing legacy-project backfill behavior is explicitly verified by
 * apps/server/tests/org-bot-ux-overhaul.test.ts:66 and projects.routes.ts is outside Wave 2-5 scope.
 */
function lazyBackfillDefaultDirectorForLegacyProject(ctx: AppContext, projectId: string): void {
  ctx.memberTemplateService.ensureDefaultDirectorForProject(projectId);
}

/** Registers Project Org Settings, Members, Avatars, Template Ops, and Bot Profile routes (19 routes). */
export function registerOrgMemberRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  guards: OrgRouteGuards,
): void {
  const { userGuard, bridgeReadGuard, bridgePersonaGuard } = guards;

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
    assertOrgScopeVisible(ctx, req.authUser!, projectId);
    assertOrgScopeUserPermission(ctx, req.authUser!, "view", projectId);
    if (isGlobalOrgScopeId(projectId)) {
      const members = ctx.memberTemplateService.ensureStudioHumanMembersInGlobalScope();
      return {
        members,
        orgSettings: ctx.orgSettingsService.getProjectOrgConfig(projectId),
        effectivePermissions: ctx.memberOrgAclService.getEffectivePermissionsForUser(
          req.authUser!,
          projectId,
        ),
      };
    }
    lazyBackfillDefaultDirectorForLegacyProject(ctx, projectId);
    if (req.authUser?.id && !req.bridgeAuth) {
      try {
        ctx.memberTemplateService.ensureUserAsProjectMember(projectId, req.authUser.id, {
          orgRole: req.authUser.role === "admin" ? "owner" : "member",
          title: req.authUser.role === "admin" ? "管理员" : "协作者",
        });
      } catch (err) {
        if (!(err instanceof ServiceError && err.code === "USER_NOT_FOUND")) {
          throw err;
        }
      }
    }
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
    assertOrgScopeVisible(ctx, req.authUser!, projectId);
    assertOrgScopePermission(ctx, req.authUser!, "manage_org", projectId);
    if (isGlobalOrgScopeId(projectId)) {
      ctx.memberTemplateService.ensureStudioHumanMembersInGlobalScope();
    }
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
      assertOrgScopeVisible(ctx, req.authUser!, projectId);
      assertOrgScopePermission(ctx, req.authUser!, "manage_org", projectId);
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
      ctx.wsHub.broadcastToWeb(isGlobalOrgScopeId(projectId) ? null : projectId, {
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
      ctx.wsHub.broadcastToWeb(isGlobalOrgScopeId(projectId) ? null : projectId, {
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

  // ==================== Member Profiles & Charter Revisions ====================

  app.get(
    "/api/projects/:projectId/members/:memberId/profile",
    { preHandler: bridgePersonaGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      assertMemberBelongsToProject(ctx, projectId, memberId);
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
      assertMemberBelongsToProject(ctx, projectId, memberId);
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
      assertMemberBelongsToProject(ctx, projectId, memberId);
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
      assertMemberBelongsToProject(ctx, projectId, memberId);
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
}
