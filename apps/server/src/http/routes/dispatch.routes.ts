import type { FastifyInstance } from "fastify";
import type { AppContext } from "../middleware.js";
import { registerEvolutionSkillsRoutes } from "./dispatch/evolution-skills.routes.js";
import { registerGlobalDispatchRoutes } from "./dispatch/global-dispatch.routes.js";
import { registerHarnessRoutes } from "./dispatch/harness.routes.js";
import { registerKnowledgeReportsRoutes } from "./dispatch/knowledge-reports.routes.js";
import { registerProjectThreadRoutes } from "./dispatch/project-thread.routes.js";
import { registerRuntimeSettingsRoutes } from "./dispatch/runtime-settings.routes.js";
import { registerSchedulingWorkersRoutes } from "./dispatch/scheduling-workers.routes.js";

/** 注册自研 ACP 运行时、工作台设置与「一项目一纯净调度会话」领域拆分路由 */
export async function registerDispatchRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): Promise<void> {
  registerRuntimeSettingsRoutes(app, ctx);
  registerGlobalDispatchRoutes(app, ctx);
  registerProjectThreadRoutes(app, ctx);
  registerSchedulingWorkersRoutes(app, ctx);
  registerKnowledgeReportsRoutes(app, ctx);
  registerEvolutionSkillsRoutes(app, ctx);
  registerHarnessRoutes(app, ctx);
}
