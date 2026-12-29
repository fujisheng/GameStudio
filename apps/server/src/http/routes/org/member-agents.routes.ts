import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  MemberAgentListQuerySchema,
  MemberAgentSpawnInputSchema,
  TicketDependencySpecSchema,
} from "@gamestudio/protocol";
import {
  listMemberAgents,
  spawnMemberAgents,
} from "../../../scheduling/orchestrator/harness-workers.js";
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
  isProjectOwnerUser,
  type OrgRouteGuards,
} from "./shared.js";

const SpawnItemExtendedSchema = MemberAgentSpawnInputSchema.extend({
  localKey: z.string().trim().min(1).max(80).optional(),
  dependsOnKeys: z.array(z.string().trim().min(1)).max(30).optional(),
  dependencySpec: TicketDependencySpecSchema.partial().optional(),
});

const BatchSpawnBodySchema = z.object({
  missionId: z.string().trim().min(1).nullable().optional(),
  batchId: z.string().trim().min(1).max(120).optional(),
  items: z.array(SpawnItemExtendedSchema).min(1).max(20),
});

/** Registers human & member multi-agent listing and spawn routes (2 routes). */
export function registerOrgMemberAgentRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  guards: OrgRouteGuards,
): void {
  const { userGuard } = guards;

  app.get(
    "/api/projects/:projectId/members/:memberId/agents",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const actor = actorFromRequest(ctx, req);
      if (
        req.authUser?.id &&
        (memberId === actor.memberId || memberId === `user:${req.authUser.id}`)
      ) {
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
      assertMemberBelongsToProject(ctx, projectId, memberId);
      const query = validateInput(
        MemberAgentListQuerySchema,
        req.query ?? {},
        "INVALID_MEMBER_AGENT_QUERY",
      );
      return listMemberAgents(ctx.schedulingOrchestrator, {
        projectId,
        memberId,
        status: query.status,
        missionId: query.missionId,
        includeArchived: query.includeArchived,
      });
    },
  );

  app.post(
    "/api/projects/:projectId/members/:memberId/agents",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, memberId } = req.params as { projectId: string; memberId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "dispatch", projectId);
      const actor = actorFromRequest(ctx, req);
      if (
        req.authUser?.id &&
        (memberId === actor.memberId || memberId === `user:${req.authUser.id}`)
      ) {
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
      assertMemberBelongsToProject(ctx, projectId, memberId);
      if (memberId !== actor.memberId) {
        const canSpawnForOther =
          isProjectOwnerUser(ctx, projectId, actor.userId, actor.memberId) ||
          ctx.memberOrgAclService.hasOrgPermission(req.authUser!, "manage_org", projectId) ||
          ctx.orgGraphService.isSubordinate(projectId, actor.memberId, memberId);
        if (!canSpawnForOther) {
          throw new ServiceError(
            "无权为其他非下级成员发起子 Agent",
            403,
            "MEMBER_AGENT_SPAWN_FORBIDDEN",
          );
        }
      }

      const rawBody = (req.body ?? {}) as Record<string, unknown>;
      const isBatch = Array.isArray(rawBody.items);
      const normalized = isBatch
        ? (() => {
            const batch = validateInput(BatchSpawnBodySchema, rawBody, "INVALID_AGENT_SPAWN_INPUT");
            return {
              missionId: batch.missionId ?? null,
              batchId: batch.batchId,
              items: batch.items.map((item) => ({
                itemId: item.itemId ?? item.workItemId ?? null,
                title: item.title,
                mandate: item.mandate,
                roleLabel: item.roleLabel,
                taskType: item.taskType,
                sessionPurpose: item.sessionPurpose,
                providerId: item.providerId,
                modelId: item.modelId,
                modelEffort: item.modelEffort,
                dependsOnTicketIds: item.dependsOnTicketIds,
                localKey: item.localKey,
                dependsOnKeys: item.dependsOnKeys,
                dependencySpec: item.dependencySpec,
                summaryRef: item.summaryRef,
                artifactIds: item.artifactIds,
              })),
            };
          })()
        : (() => {
            const single = validateInput(
              SpawnItemExtendedSchema,
              rawBody,
              "INVALID_AGENT_SPAWN_INPUT",
            );
            return {
              missionId: single.missionId ?? null,
              batchId: single.batchId,
              items: [
                {
                  itemId: single.itemId ?? single.workItemId ?? null,
                  title: single.title,
                  mandate: single.mandate,
                  roleLabel: single.roleLabel,
                  taskType: single.taskType,
                  sessionPurpose: single.sessionPurpose,
                  providerId: single.providerId,
                  modelId: single.modelId,
                  modelEffort: single.modelEffort,
                  dependsOnTicketIds: single.dependsOnTicketIds,
                  localKey: single.localKey,
                  dependsOnKeys: single.dependsOnKeys,
                  dependencySpec: single.dependencySpec,
                  summaryRef: single.summaryRef,
                  artifactIds: single.artifactIds,
                },
              ],
            };
          })();

      const created = spawnMemberAgents(ctx.schedulingOrchestrator, {
        projectId,
        memberId,
        initiatorMemberId: actor.memberId,
        missionId: normalized.missionId,
        batchId: normalized.batchId,
        items: normalized.items,
        isHumanActor: true,
      });

      for (const ticket of created.tickets) {
        if (ticket.itemId && ctx.workItemService.getWorkItem(projectId, ticket.itemId)) {
          ctx.workItemService.addLink(
            projectId,
            ticket.itemId,
            "ticket",
            ticket.ticketId,
            { source: "member_agents_api", batchId: created.batchId },
            actor,
          );
        }
      }

      return reply.status(201).send({
        batchId: created.batchId,
        missionId: created.missionId,
        memberId,
        tickets: created.tickets,
        ...(!isBatch && created.tickets[0] ? { ticketId: created.tickets[0].ticketId } : {}),
      });
    },
  );
}
