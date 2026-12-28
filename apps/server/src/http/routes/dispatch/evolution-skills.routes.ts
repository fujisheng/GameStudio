import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  assertProjectVisible,
  assertUserPermission,
  filterVisibleByProject,
  requirePermission,
  requireUserSession,
  validateInput,
  type AppContext,
} from "../../middleware.js";

const ReflectEvolutionSchema = z
  .object({
    triggerKind: z
      .enum(["auto_heal_success", "qa_fix_cycle", "human_steer", "milestone", "manual"])
      .optional(),
    sourceJobId: z.string().trim().min(1).optional(),
    note: z.string().max(2000).optional(),
  })
  .optional();

const RejectEvolutionSchema = z
  .object({
    reason: z.string().max(1000).optional(),
  })
  .optional();

const UpdateSkillStatusSchema = z.object({
  status: z.enum(["active", "deprecated", "archived"]),
});

/** 注册工作流进化建议与技能健康/就绪度管理路由 */
export function registerEvolutionSkillsRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): void {
  const userGuard = requireUserSession(ctx);

  app.get(
    "/api/evolution/proposals",
    { preHandler: userGuard },
    async (req) => {
      const query = (req.query ?? {}) as { projectId?: string; status?: string };
      const allowed = ctx.authService.getAccessibleProjectIds(req.authUser!);
      if (query.projectId) {
        assertProjectVisible(ctx, req.authUser!, query.projectId);
      }
      const status =
        query.status === "draft" ||
        query.status === "approved" ||
        query.status === "rejected" ||
        query.status === "all"
          ? query.status
          : "all";
      const proposals = ctx.evolutionService
        .listProposals({ projectId: query.projectId, status })
        .filter((p) => !allowed || !p.projectId || allowed.has(p.projectId));
      return { proposals };
    },
  );

  app.post(
    "/api/projects/:projectId/evolution/reflect",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(ReflectEvolutionSchema, req.body);
      const proposals = ctx.evolutionService.reflectOnTrigger({
        projectId,
        triggerKind: body?.triggerKind ?? "manual",
        sourceJobId: body?.sourceJobId,
        note: body?.note,
      });
      return { proposals };
    },
  );

  app.post(
    "/api/evolution/proposals/:proposalId/approve",
    { preHandler: userGuard },
    async (req) => {
      const { proposalId } = req.params as { proposalId: string };
      const existing = ctx.evolutionService.getProposalById(proposalId);
      if (existing?.projectId) {
        assertProjectVisible(ctx, req.authUser!, existing.projectId);
        assertUserPermission(ctx, req.authUser!, "review_approve", existing.projectId);
      } else {
        assertUserPermission(ctx, req.authUser!, "capability_manage");
      }
      const proposal = ctx.evolutionService.approveProposal(proposalId);
      return { proposal };
    },
  );

  app.post(
    "/api/evolution/proposals/:proposalId/reject",
    { preHandler: userGuard },
    async (req) => {
      const { proposalId } = req.params as { proposalId: string };
      const existing = ctx.evolutionService.getProposalById(proposalId);
      if (existing?.projectId) {
        assertProjectVisible(ctx, req.authUser!, existing.projectId);
        assertUserPermission(ctx, req.authUser!, "review_approve", existing.projectId);
      } else {
        assertUserPermission(ctx, req.authUser!, "capability_manage");
      }
      const body = validateInput(RejectEvolutionSchema, req.body);
      const proposal = ctx.evolutionService.rejectProposal(
        proposalId,
        body?.reason,
      );
      return { proposal };
    },
  );

  app.get(
    "/api/skills/health",
    { preHandler: userGuard },
    async (req) => {
      const query = (req.query ?? {}) as { projectId?: string };
      if (query.projectId) {
        assertProjectVisible(ctx, req.authUser!, query.projectId);
      }
      return { items: ctx.skillService.listSkillHealth(query.projectId) };
    },
  );

  app.get(
    "/api/skills/readiness",
    { preHandler: userGuard },
    async (req) => {
      const query = (req.query ?? {}) as { projectId?: string };
      if (query.projectId) {
        assertProjectVisible(ctx, req.authUser!, query.projectId);
        return { items: ctx.skillService.listSkillsReadiness(query.projectId) };
      }
      const visibleSkills = filterVisibleByProject(
        ctx,
        req.authUser!,
        ctx.skillService.listAllSkills(),
        (s) => s.projectId,
      );
      const visibleIds = new Set(visibleSkills.map((s) => s.id));
      return {
        items: ctx.skillService
          .listSkillsReadiness()
          .filter((item) => visibleIds.has(item.skillId)),
      };
    },
  );

  app.patch(
    "/api/skills/:skillId/status",
    { preHandler: requirePermission(ctx, "capability_manage") },
    async (req) => {
      const { skillId } = req.params as { skillId: string };
      const body = validateInput(UpdateSkillStatusSchema, req.body);
      const skill = ctx.skillService.setSkillStatus(skillId, body.status);
      return { skill };
    },
  );
}
