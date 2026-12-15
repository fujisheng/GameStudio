import type { FastifyInstance } from "fastify";
import {
  CreateLanPairingRequestSchema,
  PollLanPairingStatusInputSchema,
} from "@gamestudio/protocol";
import {
  requirePermission,
  validateInput,
  type AppContext,
} from "../middleware.js";

/** 注册局域网自发现探针、手机配对授权与已记住设备撤销管理路由 */
export async function registerLanDiscoveryRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): Promise<void> {
  const manageGuard = requirePermission(ctx, "governance_manage");

  // 免鉴权最小服务标识探针（绝不含敏感信息）
  app.get("/api/lan/discover", async () => {
    return ctx.lanPairingService.getServerInfo();
  });

  // 手机发起首次配对授权请求
  app.post("/api/lan/pair/request", async (req, reply) => {
    const body = validateInput(
      CreateLanPairingRequestSchema,
      req.body ?? {},
      "INVALID_LAN_PAIRING_REQUEST",
    );
    const clientIp =
      typeof req.ip === "string" && req.ip.trim() ? req.ip.trim() : "";
    const created = ctx.lanPairingService.createPairingRequest(body, clientIp);
    return reply.status(201).send(created);
  });

  // 手机使用 pollSecret 轮询授权结果（批准后一次性领取 sessionToken）
  app.post("/api/lan/pair/requests/:id/status", async (req) => {
    const { id } = req.params as { id: string };
    const body = validateInput(
      PollLanPairingStatusInputSchema,
      req.body ?? {},
      "INVALID_LAN_PAIRING_POLL",
    );
    return ctx.lanPairingService.pollPairingRequest(id, body.pollSecret);
  });

  // 桌面端查看局域网发现状态、待审批配对请求与已授权设备列表
  app.get("/api/lan/status", { preHandler: manageGuard }, async () => {
    return ctx.lanPairingService.getDiscoveryStatus();
  });

  // 桌面端明确点击授权确认
  app.post(
    "/api/lan/pair/requests/:id/approve",
    { preHandler: manageGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      return ctx.lanPairingService.approvePairingRequest(id, req.authUser!);
    },
  );

  // 桌面端拒绝配对请求
  app.post(
    "/api/lan/pair/requests/:id/reject",
    { preHandler: manageGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      const request = ctx.lanPairingService.rejectPairingRequest(id);
      return { request };
    },
  );

  // 桌面端撤销已记住设备授权（立即失效会话并踢下线 WS）
  app.delete(
    "/api/lan/devices/:id",
    { preHandler: manageGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      const result = ctx.lanPairingService.revokePairedDevice(id);
      return { ok: true, ...result };
    },
  );
}
