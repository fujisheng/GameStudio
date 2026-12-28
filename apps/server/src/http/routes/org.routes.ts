import type { FastifyInstance } from "fastify";
import type { AppContext } from "../middleware.js";
import { createOrgRouteGuards } from "./org/shared.js";
import { registerOrgTemplateRoutes } from "./org/templates.routes.js";
import { registerOrgMemberRoutes } from "./org/members.routes.js";
import { registerOrgWorkItemRoutes } from "./org/work-items.routes.js";
import { registerOrgBoardTimelineRoutes } from "./org/board-timeline.routes.js";
import { registerOrgMemoryRoutes } from "./org/memory.routes.js";
import { registerOrgMessagingRoutes } from "./org/messaging.routes.js";
import { registerOrgMemberAgentRoutes } from "./org/member-agents.routes.js";
import { registerOrgMissionRoutes } from "./org/missions.routes.js";
import { registerOrgGovernanceRoutes } from "./org/governance.routes.js";
import { registerOrgPhase3Routes } from "./org/phase3.routes.js";
import { registerOrgGlobalRoutes } from "./org/global.routes.js";

/**
 * Thin facade registering all 161 Org HTTP routes across 11 domain sub-modules.
 * All route paths, preHandler guards, Zod schemas, error shapes, and W1-4 IDOR protections
 * live verbatim in `apps/server/src/http/routes/org/*.routes.ts`.
 */
export async function registerOrgRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const guards = createOrgRouteGuards(ctx);
  registerOrgTemplateRoutes(app, ctx, guards);
  registerOrgMemberRoutes(app, ctx, guards);
  registerOrgWorkItemRoutes(app, ctx, guards);
  registerOrgBoardTimelineRoutes(app, ctx, guards);
  registerOrgMemoryRoutes(app, ctx, guards);
  registerOrgMessagingRoutes(app, ctx, guards);
  registerOrgMemberAgentRoutes(app, ctx, guards);
  registerOrgMissionRoutes(app, ctx, guards);
  registerOrgGovernanceRoutes(app, ctx, guards);
  registerOrgGlobalRoutes(app, ctx, guards);
  await registerOrgPhase3Routes(app, ctx, guards);
}
