import type { FastifyInstance } from "fastify";
import { UpdateRelayConfigSchema } from "@gamestudio/protocol";
import {
  requirePermission,
  requireUserSession,
  validateInput,
  type AppContext,
} from "../middleware.js";

/** 注册自建外网中转服务器（Relay）配置、令牌轮换、重连与配对码签发路由 */
export async function registerRelayRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): Promise<void> {
  const userGuard = requireUserSession(ctx);
  const manageGuard = requirePermission(ctx, "governance_manage");

  app.get("/api/relay/config", { preHandler: userGuard }, async (req) => {
    const canManage = ctx.authService.hasPermission(
      req.authUser!,
      "governance_manage",
    );
    return {
      config: ctx.relayService.getPublicConfig(canManage),
    };
  });

  app.patch("/api/relay/config", { preHandler: manageGuard }, async (req) => {
    const body = validateInput(
      UpdateRelayConfigSchema,
      req.body ?? {},
      "INVALID_RELAY_CONFIG",
    );
    const config = ctx.relayService.updateConfig(body);
    return { config };
  });

  app.post(
    "/api/relay/rotate-token",
    { preHandler: manageGuard },
    async () => {
      const config = ctx.relayService.rotateClientAccessToken();
      return { config };
    },
  );

  app.post("/api/relay/reconnect", { preHandler: manageGuard }, async () => {
    const status = ctx.relayService.reconnect();
    return { status };
  });

  app.post(
    "/api/relay/pairing-code",
    { preHandler: manageGuard },
    async (_req, reply) => {
      const pairing = ctx.relayService.createPairingCode();
      return reply.status(201).send(pairing);
    },
  );
}
