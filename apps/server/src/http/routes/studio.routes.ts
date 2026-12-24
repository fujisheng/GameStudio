import type { FastifyInstance } from "fastify";
import { StudioOverviewQuerySchema } from "@gamestudio/protocol";
import {
  requireUserSession,
  validateInput,
  type AppContext,
} from "../middleware.js";
import { StudioOverviewService } from "../../services/studio-overview-service.js";

/** 注册工作室全局总览只读聚合路由（GET /api/studio/overview） */
export async function registerStudioRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): Promise<void> {
  const userGuard = requireUserSession(ctx);
  const overviewService = new StudioOverviewService(ctx);

  app.get("/api/studio/overview", { preHandler: userGuard }, async (req) => {
    const query = validateInput(
      StudioOverviewQuerySchema,
      req.query ?? {},
      "INVALID_OVERVIEW_QUERY",
    );
    return overviewService.getOverview(req.authUser!, query);
  });
}
