import fs from "node:fs";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  AgentOverrideSchema,
  CapabilityCategorySchema,
  CapabilityCliSpecSchema,
  CapabilityCuiSpecSchema,
  CapabilityEngineRoleSchema,
  CapabilityOwnerRoleSchema,
  CapabilityPromptLayersSchema,
  CapabilityRunRequestSchema,
  CapabilitySourceKindSchema,
  CapabilityUiSpecSchema,
  MemberKindSchema,
  MemberSchema,
  ProjectEngineTypeSchema,
  RolePermissionsSchema,
  RoleProfileSchema,
  SchedulingTaskTypeSchema,
  SkillExternalToolSpecSchema,
  SkillSchema,
  SkillStatusSchema,
  SkillToolScriptSchema,
  type Member,
} from "@gamestudio/protocol";
import { assertFound, parseJson } from "../../services/json-helpers.js";
import type {
  CreateMemberInput,
  CreateRoleProfileInput,
  UpdateRoleProfileInput,
} from "../../services/member-service.js";
import type {
  CreateSkillInput,
  UpdateSkillInput,
} from "../../services/skill-service.js";
import {
  assertUserPermission,
  filterVisibleByProject,
  requireUserSession,
  resolveSandboxCspHeader,
  validateInput,
  type AppContext,
} from "../middleware.js";

const InspectRunnerPathBodySchema = z.object({
  localPath: z.string().trim().min(1),
  scanSkills: z.boolean().default(true),
});

const CreateSkillBodySchema = SkillSchema.omit({
  id: true,
  version: true,
  contentHash: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  category: CapabilityCategorySchema.default("general"),
  preferredAgentId: z.string().nullable().default(null),
  checklist: z.array(z.string()).default([]),
  expectedOutputs: z.array(z.string()).default([]),
  sourceKind: CapabilitySourceKindSchema.default("manual"),
  sourcePath: z.string().nullable().default(null),
  tags: z.array(z.string()).default([]),
  engines: z.array(ProjectEngineTypeSchema).default([]),
  taskTypes: z.array(SchedulingTaskTypeSchema).default([]),
  genres: z.array(z.string()).default([]),
  license: z.string().nullable().default(null),
  upstream: z.string().nullable().default(null),
  externalTools: z.array(SkillExternalToolSpecSchema).default([]),
  status: SkillStatusSchema.default("active"),
  toolScripts: z.array(SkillToolScriptSchema).default([]),
  engineRole: CapabilityEngineRoleSchema.nullable().default(null),
  ownerRole: CapabilityOwnerRoleSchema.nullable().default(null),
  cliSpec: CapabilityCliSpecSchema.nullable().default(null),
  cuiSpec: CapabilityCuiSpecSchema.nullable().default(null),
  uiSpec: CapabilityUiSpecSchema.nullable().default(null),
  promptLayers: CapabilityPromptLayersSchema.nullable().default(null),
});

const UpdateSkillBodySchema = CreateSkillBodySchema.omit({
  scope: true,
  projectId: true,
}).partial();

const CreateRoleProfileBodySchema = RoleProfileSchema.omit({ id: true }).extend({
  permissions: RolePermissionsSchema.partial().optional(),
});

const UpdateRoleProfileBodySchema = RoleProfileSchema.omit({ id: true })
  .partial()
  .extend({
    permissions: RolePermissionsSchema.partial().optional(),
  });

const CreateMemberBodySchema = MemberSchema.omit({ id: true });

interface MemberListRow {
  id: string;
  kind: string;
  display_name: string;
  role_profile_id: string;
  user_id: string | null;
  preferred_runner_id: string | null;
  agent_override_json: string;
  is_active: number;
}

/** 注册 Skill 仓库、角色能力包、统一成员、Runner 节点与资源锁监控路由 */
export async function registerCatalogRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): Promise<void> {
  const userGuard = requireUserSession(ctx);

  // --- Skills ---
  app.get("/api/skills", { preHandler: userGuard }, async (req) => {
    const query = req.query as { projectId?: string; scope?: string };
    const projectId =
      typeof query.projectId === "string" && query.projectId.trim()
        ? query.projectId.trim()
        : undefined;
    const scope =
      typeof query.scope === "string" && query.scope.trim()
        ? query.scope.trim()
        : undefined;
    assertUserPermission(ctx, req.authUser!, "view", projectId);
    const list = projectId
      ? ctx.skillService.listSkillsForProject(projectId)
      : scope === "studio"
        ? ctx.skillService.listSkillsForProject(undefined)
        : ctx.skillService.listAllSkills();
    return {
      skills: filterVisibleByProject(ctx, req.authUser!, list, (s) => s.projectId),
    };
  });

  app.post("/api/skills", { preHandler: userGuard }, async (req, reply) => {
    const body = validateInput(
      CreateSkillBodySchema,
      req.body ?? {},
      "INVALID_SKILL_INPUT",
    ) as CreateSkillInput;
    assertUserPermission(
      ctx,
      req.authUser!,
      "capability_manage",
      body.scope === "project" ? (body.projectId ?? undefined) : undefined,
    );
    const skill = ctx.skillService.createSkill(body);
    ctx.wsHub.broadcastSkillsSync();
    return reply.status(201).send({ skill });
  });

  app.get("/api/skills/:id", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const skill = assertFound(
      ctx.skillService.getSkillById(id) ?? undefined,
      `Skill '${id}' not found`,
      "SKILL_NOT_FOUND",
    );
    assertUserPermission(ctx, req.authUser!, "view", skill.projectId ?? undefined);
    return { skill };
  });

  app.get("/api/skills/:id/detail", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const detail = assertFound(
      ctx.skillService.getSkillDetail(id) ?? undefined,
      `Skill '${id}' not found`,
      "SKILL_NOT_FOUND",
    );
    assertUserPermission(
      ctx,
      req.authUser!,
      "view",
      detail.skill.projectId ?? undefined,
    );
    return detail;
  });

  app.patch("/api/skills/:id", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const existing = assertFound(
      ctx.skillService.getSkillById(id) ?? undefined,
      `Skill '${id}' not found`,
      "SKILL_NOT_FOUND",
    );
    assertUserPermission(
      ctx,
      req.authUser!,
      "capability_manage",
      existing.projectId ?? undefined,
    );
    const body = validateInput(
      UpdateSkillBodySchema,
      req.body ?? {},
      "INVALID_SKILL_PATCH",
    ) as UpdateSkillInput;
    const skill = ctx.skillService.updateSkill(id, body);
    ctx.wsHub.broadcastSkillsSync();
    return { skill };
  });

  app.post("/api/skills/:id/promote", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    assertUserPermission(ctx, req.authUser!, "capability_manage");
    const skill = ctx.skillService.promoteToStudio(id);
    ctx.wsHub.broadcastSkillsSync();
    return { skill };
  });

  app.delete("/api/skills/:id", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const existing = assertFound(
      ctx.skillService.getSkillById(id) ?? undefined,
      `Skill '${id}' not found`,
      "SKILL_NOT_FOUND",
    );
    assertUserPermission(
      ctx,
      req.authUser!,
      "capability_manage",
      existing.projectId ?? undefined,
    );
    ctx.skillService.deleteSkill(id);
    ctx.wsHub.broadcastSkillsSync();
    return { ok: true };
  });

  // --- Capability Pack v2 Doctor / Slash Commands / Executable Tool Runner ---
  app.get("/api/capabilities/doctor", { preHandler: userGuard }, async (req) => {
    assertUserPermission(ctx, req.authUser!, "view");
    const query = (req.query ?? {}) as { slug?: string };
    const slug =
      typeof query.slug === "string" && query.slug.trim()
        ? query.slug.trim()
        : undefined;
    return await ctx.capabilityRunnerService.getDoctorReport(slug);
  });

  app.get(
    "/api/capabilities/slash-commands",
    { preHandler: userGuard },
    async (req) => {
      const query = (req.query ?? {}) as { projectId?: string };
      const projectId =
        typeof query.projectId === "string" && query.projectId.trim()
          ? query.projectId.trim()
          : undefined;
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return {
        commands: ctx.capabilityRunnerService.listSlashCommands(projectId),
      };
    },
  );

  app.post(
    "/api/capabilities/:slug/run",
    { preHandler: userGuard },
    async (req) => {
      const { slug } = req.params as { slug: string };
      const body = validateInput(
        CapabilityRunRequestSchema,
        req.body ?? {},
        "INVALID_CAPABILITY_RUN_INPUT",
      );
      assertUserPermission(ctx, req.authUser!, "view", body.projectId);
      const result = await ctx.capabilityRunnerService.runAction(slug, body);
      return { result };
    },
  );

  app.get(
    "/api/capabilities/runs/:runId/files/*",
    { preHandler: userGuard },
    async (req, reply) => {
      assertUserPermission(ctx, req.authUser!, "view");
      const params = req.params as { runId: string; "*": string };
      const resolved = ctx.capabilityRunnerService.resolveRunArtifactFile(
        params.runId,
        params["*"] || "",
      );
      const isHtml = resolved.mimeType.startsWith("text/html");
      const csp = isHtml
        ? `${resolveSandboxCspHeader(req)}; sandbox allow-scripts`
        : "default-src 'none'; sandbox";
      reply.header("X-Content-Type-Options", "nosniff");
      reply.header("Content-Security-Policy", csp);
      reply.header("Cache-Control", "private, max-age=300");
      reply.type(resolved.mimeType);
      return reply.send(fs.createReadStream(resolved.absPath));
    },
  );

  // --- Role Profiles ---
  app.get("/api/roles", { preHandler: userGuard }, async (req) => {
    assertUserPermission(ctx, req.authUser!, "view");
    return {
      roles: ctx.memberService.listRoleProfiles(),
    };
  });

  app.post("/api/roles", { preHandler: userGuard }, async (req, reply) => {
    assertUserPermission(ctx, req.authUser!, "governance_manage");
    const body = validateInput(
      CreateRoleProfileBodySchema,
      req.body ?? {},
      "INVALID_ROLE_PROFILE_INPUT",
    ) as CreateRoleProfileInput;
    const role = ctx.memberService.createRoleProfile(body);
    return reply.status(201).send({ role });
  });

  app.patch("/api/roles/:id", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    assertUserPermission(ctx, req.authUser!, "governance_manage");
    const body = validateInput(
      UpdateRoleProfileBodySchema,
      req.body ?? {},
      "INVALID_ROLE_PROFILE_PATCH",
    ) as UpdateRoleProfileInput;
    const role = ctx.memberService.updateRoleProfile(id, body);
    return { role };
  });

  // --- Members ---
  app.get("/api/members", { preHandler: userGuard }, async (req) => {
    assertUserPermission(ctx, req.authUser!, "view");
    const rows = ctx.db
      .prepare("SELECT * FROM members ORDER BY display_name ASC, id ASC")
      .all() as MemberListRow[];
    const members: Member[] = rows.map((row) => ({
      id: row.id,
      kind: MemberKindSchema.parse(row.kind),
      displayName: row.display_name,
      roleProfileId: row.role_profile_id,
      userId: row.user_id,
      preferredRunnerId: row.preferred_runner_id,
      agentOverride: AgentOverrideSchema.parse(
        parseJson<Record<string, unknown>>(row.agent_override_json, {}),
      ),
      isActive: row.is_active === 1,
    }));
    return { members };
  });

  app.post("/api/members", { preHandler: userGuard }, async (req, reply) => {
    assertUserPermission(ctx, req.authUser!, "governance_manage");
    const body = validateInput(
      CreateMemberBodySchema,
      req.body ?? {},
      "INVALID_MEMBER_INPUT",
    ) as CreateMemberInput;
    const member = ctx.memberService.createMember(body);
    return reply.status(201).send({ member });
  });

  // --- Runners & Resource Locks Monitoring ---
  app.get("/api/runners", { preHandler: userGuard }, async (req) => {
    assertUserPermission(ctx, req.authUser!, "view");
    return {
      runners: ctx.runnerService.listRunners(),
    };
  });

  app.get("/api/runners/:id", { preHandler: userGuard }, async (req) => {
    assertUserPermission(ctx, req.authUser!, "view");
    const { id } = req.params as { id: string };
    const runner = assertFound(
      ctx.runnerService.getRunnerById(id) ?? undefined,
      `Runner '${id}' not found`,
      "RUNNER_NOT_FOUND",
    );
    return { runner };
  });

  app.post(
    "/api/runners/:id/inspect-path",
    { preHandler: userGuard },
    async (req) => {
      if (
        !ctx.authService.hasPermission(req.authUser!, "project_manage") &&
        !ctx.authService.hasPermission(req.authUser!, "capability_manage")
      ) {
        assertUserPermission(ctx, req.authUser!, "project_manage");
      }
      const { id } = req.params as { id: string };
      assertFound(
        ctx.runnerService.getRunnerById(id) ?? undefined,
        `Runner '${id}' not found`,
        "RUNNER_NOT_FOUND",
      );
      const body = validateInput(
        InspectRunnerPathBodySchema,
        req.body ?? {},
        "INVALID_INSPECT_PATH_INPUT",
      );
      const inspection = await ctx.wsHub.inspectRunnerPath(
        id,
        body.localPath,
        body.scanSkills,
      );
      return { inspection };
    },
  );

  app.get("/api/locks", { preHandler: userGuard }, async (req) => {
    assertUserPermission(ctx, req.authUser!, "view");
    const query = req.query as { runnerId?: string };
    const runnerId =
      typeof query.runnerId === "string" && query.runnerId.trim()
        ? query.runnerId.trim()
        : undefined;
    const snap = ctx.lockService.listActiveLocksAndQueue(runnerId);
    return {
      locks: filterVisibleByProject(ctx, req.authUser!, snap.locks, (lk) => lk.projectId),
      waitQueue: filterVisibleByProject(
        ctx,
        req.authUser!,
        snap.waitQueue,
        (q) => q.projectId,
      ),
    };
  });
}
