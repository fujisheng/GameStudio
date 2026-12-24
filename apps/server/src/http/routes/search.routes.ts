import type { FastifyInstance } from "fastify";
import { SearchQuerySchema } from "@gamestudio/protocol";
import {
  requireUserSession,
  validateInput,
  type AppContext,
} from "../middleware.js";
import { GlobalSearchService } from "../../services/global-search-service.js";

/** 注册跨项目全局全文搜索路由（G-13 · GET /api/search） */
export async function registerSearchRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): Promise<void> {
  const userGuard = requireUserSession(ctx);
  const searchService = new GlobalSearchService(ctx);

  app.get("/api/search", { preHandler: userGuard }, async (req) => {
    const query = validateInput(
      SearchQuerySchema,
      req.query ?? {},
      "INVALID_SEARCH_QUERY",
    );
    return searchService.search(req.authUser!, query);
  });
}
