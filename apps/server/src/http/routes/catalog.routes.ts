import type { FastifyInstance } from "fastify";
import {
  AgentOverrideSchema,
  MemberKindSchema,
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
import { requireUserSession, type AppContext } from "../middleware.js";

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
    const query = req.query as { projectId?: string };
    const projectId =
      typeof query.projectId === "string" && query.projectId.trim()
        ? query.projectId.trim()
        : undefined;
    return {
      skills: ctx.skillService.listSkillsForProject(projectId),
    };
  });

  app.post("/api/skills", { preHandler: userGuard }, async (req, reply) => {
    const skill = ctx.skillService.createSkill(
      (req.body ?? {}) as CreateSkillInput,
    );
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
    return { skill };
  });

  app.patch("/api/skills/:id", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const skill = ctx.skillService.updateSkill(
      id,
      (req.body ?? {}) as UpdateSkillInput,
    );
    ctx.wsHub.broadcastSkillsSync();
    return { skill };
  });

  app.post("/api/skills/:id/promote", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const skill = ctx.skillService.promoteToStudio(id);
    ctx.wsHub.broadcastSkillsSync();
    return { skill };
  });

  // --- Role Profiles ---
  app.get("/api/roles", { preHandler: userGuard }, async () => {
    return {
      roles: ctx.memberService.listRoleProfiles(),
    };
  });

  app.post("/api/roles", { preHandler: userGuard }, async (req, reply) => {
    const role = ctx.memberService.createRoleProfile(
      (req.body ?? {}) as CreateRoleProfileInput,
    );
    return reply.status(201).send({ role });
  });

  app.patch("/api/roles/:id", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const role = ctx.memberService.updateRoleProfile(
      id,
      (req.body ?? {}) as UpdateRoleProfileInput,
    );
    return { role };
  });

  // --- Members ---
  app.get("/api/members", { preHandler: userGuard }, async () => {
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
    const member = ctx.memberService.createMember(
      (req.body ?? {}) as CreateMemberInput,
    );
    return reply.status(201).send({ member });
  });

  // --- Runners & Resource Locks Monitoring ---
  app.get("/api/runners", { preHandler: userGuard }, async () => {
    return {
      runners: ctx.runnerService.listRunners(),
    };
  });

  app.get("/api/runners/:id", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const runner = assertFound(
      ctx.runnerService.getRunnerById(id) ?? undefined,
      `Runner '${id}' not found`,
      "RUNNER_NOT_FOUND",
    );
    return { runner };
  });

  app.get("/api/locks", { preHandler: userGuard }, async (req) => {
    const query = req.query as { runnerId?: string };
    const runnerId =
      typeof query.runnerId === "string" && query.runnerId.trim()
        ? query.runnerId.trim()
        : undefined;
    return ctx.lockService.listActiveLocksAndQueue(runnerId);
  });
}
