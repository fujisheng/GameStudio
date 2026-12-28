import type { FastifyInstance } from "fastify";
import {
  BatchTimelineScheduleInputSchema,
  TaskLifecycleStageSchema,
  WorkItemPrioritySchema,
  WorkItemStatusSchema,
  WorkItemTypeSchema,
} from "@gamestudio/protocol";
import {
  assertProjectVisible,
  assertUserPermission,
  validateInput,
  type AppContext,
} from "../../middleware.js";
import { actorFromRequest, type OrgRouteGuards } from "./shared.js";

/** Registers Unified Board & Gantt Timeline routes (3 routes). */
export function registerOrgBoardTimelineRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  guards: OrgRouteGuards,
): void {
  const { userGuard } = guards;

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
}
