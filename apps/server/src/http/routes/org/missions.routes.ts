import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  DelegationPolicyModeSchema,
  ProjectOrgRuntimeConfigPatchSchema,
  SummaryCadenceModeSchema,
  SupervisorMissionStatusSchema,
  TokenEconomyModeSchema,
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

const CreateMissionBodySchema = z.object({
  title: z.string().trim().min(1).max(200),
  originalRequestText: z.string().max(16_000).optional(),
  ownerMemberId: z.string().trim().min(1).optional(),
  originThreadId: z.string().trim().min(1).nullable().optional(),
  originMessageId: z.string().trim().min(1).nullable().optional(),
  status: SupervisorMissionStatusSchema.optional(),
  delegationMode: DelegationPolicyModeSchema.optional(),
  summaryCadence: SummaryCadenceModeSchema.optional(),
  tokenEconomyMode: TokenEconomyModeSchema.optional(),
});

const PatchRuntimeConfigBodySchema = ProjectOrgRuntimeConfigPatchSchema;

/** Registers Supervisor Mission & per-project Runtime Config routes (5 routes). */
export function registerOrgMissionRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  guards: OrgRouteGuards,
): void {
  const { userGuard } = guards;
  const missionService = ctx.botTurnRunner.getMissionService();

  app.get("/api/projects/:projectId/org/missions", { preHandler: userGuard }, async (req) => {
    const { projectId } = req.params as { projectId: string };
    assertProjectVisible(ctx, req.authUser!, projectId);
    assertUserPermission(ctx, req.authUser!, "view", projectId);
    const q = (req.query ?? {}) as { status?: string; ownerMemberId?: string; limit?: string };
    const status =
      q.status && q.status !== "all"
        ? validateInput(SupervisorMissionStatusSchema, q.status, "INVALID_MISSION_STATUS")
        : "all";
    const parsedLimit = q.limit ? Number(q.limit) : 50;
    return {
      missions: missionService.listMissions(projectId, {
        status,
        ownerMemberId: q.ownerMemberId,
        limit: Number.isFinite(parsedLimit) ? parsedLimit : 50,
      }),
    };
  });

  app.post(
    "/api/projects/:projectId/org/missions",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const body = validateInput(CreateMissionBodySchema, req.body ?? {}, "INVALID_MISSION_INPUT");
      const actor = actorFromRequest(ctx, req);

      let ownerMemberId = body.ownerMemberId;
      if (ownerMemberId) {
        assertMemberBelongsToProject(ctx, projectId, ownerMemberId);
      } else {
        const director = ctx.memberProfileService.getProjectDirectorMember(projectId);
        ownerMemberId = director?.memberId ?? actor.memberId;
      }

      if (body.originThreadId) {
        const threadRow = ctx.db
          .prepare("SELECT id FROM org_threads WHERE project_id = ? AND id = ? LIMIT 1")
          .get(projectId, body.originThreadId) as { id: string } | undefined;
        if (!threadRow) {
          throw new ServiceError(
            `Thread '${body.originThreadId}' not found in project '${projectId}'`,
            404,
            "THREAD_NOT_FOUND",
          );
        }
      }

      const mission = missionService.createMission({
        projectId,
        scopeKind: "project",
        ownerMemberId,
        requestedByUserId: actor.userId,
        originThreadId: body.originThreadId ?? null,
        originMessageId: body.originMessageId ?? null,
        title: body.title,
        originalRequestText: body.originalRequestText ?? "",
        status: body.status,
        delegationMode: body.delegationMode,
        summaryCadence: body.summaryCadence,
        tokenEconomyMode: body.tokenEconomyMode,
      });
      return reply.status(201).send({ mission });
    },
  );

  app.get(
    "/api/projects/:projectId/org/missions/:missionId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, missionId } = req.params as { projectId: string; missionId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return missionService.getMissionDetail(projectId, missionId);
    },
  );

  app.patch(
    "/api/projects/:projectId/org/missions/:missionId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, missionId } = req.params as { projectId: string; missionId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const body = validateInput(
        z.object({ status: SupervisorMissionStatusSchema }),
        req.body ?? {},
        "INVALID_MISSION_INPUT",
      );
      const mission = missionService.updateMissionStatus(projectId, missionId, body.status);
      if (body.status === "canceled") {
        ctx.db
          .prepare(
            `UPDATE org_threads
             SET mission_id = NULL, updated_at = ?
             WHERE project_id = ? AND mission_id = ?`,
          )
          .run(Date.now(), projectId, missionId);
      }
      return { mission };
    },
  );

  app.get(
    "/api/projects/:projectId/org/runtime-config",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return {
        runtimeConfig: missionService.getProjectRuntimeConfig(projectId),
      };
    },
  );

  app.patch(
    "/api/projects/:projectId/org/runtime-config",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "manage_org", projectId);
      const body = validateInput(
        PatchRuntimeConfigBodySchema,
        req.body ?? {},
        "INVALID_RUNTIME_CONFIG",
      );
      return {
        runtimeConfig: missionService.upsertProjectRuntimeConfig(projectId, body),
      };
    },
  );
}
