import type { FastifyInstance } from "fastify";
import { PatchOnboardingBodySchema } from "@gamestudio/protocol";
import {
  requireUserSession,
  validateInput,
  type AppContext,
} from "../middleware.js";

/** 注册首次启动引导状态查询与更新路由（零数据库迁移） */
export async function registerOnboardingRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): Promise<void> {
  const userGuard = requireUserSession(ctx);

  app.get("/api/onboarding", { preHandler: userGuard }, async () => {
    return ctx.onboardingService.getState();
  });

  app.patch("/api/onboarding", { preHandler: userGuard }, async (req) => {
    const body = validateInput(
      PatchOnboardingBodySchema,
      req.body ?? {},
      "INVALID_ONBOARDING_INPUT",
    );
    return ctx.onboardingService.updateState(body);
  });
}
