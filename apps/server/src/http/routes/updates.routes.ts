import fs from "node:fs";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  GithubReleaseSyncInputSchema,
  RollbackReleaseInputSchema,
} from "@gamestudio/protocol";
import {
  requirePermission,
  validateInput,
  type AppContext,
} from "../middleware.js";

function resolveRequestBaseOrigin(req: FastifyRequest): string | null {
  const forwardedHost = req.headers["x-forwarded-host"];
  const rawHost =
    (typeof forwardedHost === "string" && forwardedHost.trim()
      ? forwardedHost.split(",")[0]?.trim()
      : undefined) ||
    (typeof req.headers.host === "string" ? req.headers.host.trim() : "");

  if (!rawHost) {
    return null;
  }

  const forwardedProto = req.headers["x-forwarded-proto"];
  const proto =
    typeof forwardedProto === "string" && forwardedProto.trim()
      ? forwardedProto.split(",")[0]?.trim().toLowerCase()
      : req.protocol || "http";

  return `${proto === "https" ? "https" : "http"}://${rawHost}`;
}

/** 注册局域网更新清单、桌面端动态检查、移动端清单、安全产物下载与管理员一键回滚路由 */
export async function registerUpdateRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): Promise<void> {
  const manageGuard = requirePermission(ctx, "governance_manage");

  app.get("/api/updates/status", async (req, reply) => {
    const query = req.query as { channel?: string } | undefined;
    reply.header("Cache-Control", "no-store, no-cache, must-revalidate");
    return ctx.updateDistributionService.getStatus(
      query?.channel,
      resolveRequestBaseOrigin(req),
    );
  });

  app.get(
    "/api/updates/desktop/:target/:arch/:current_version",
    async (req, reply) => {
      const params = req.params as {
        target: string;
        arch: string;
        current_version: string;
      };
      const query = req.query as { channel?: string } | undefined;
      reply.header("Cache-Control", "no-store, no-cache, must-revalidate");
      const update = ctx.updateDistributionService.getDesktopDynamicUpdate({
        target: params.target,
        arch: params.arch,
        currentVersion: params.current_version,
        channel: query?.channel,
        baseOrigin: resolveRequestBaseOrigin(req),
      });
      if (!update) {
        return reply.status(204).send();
      }
      return update;
    },
  );

  app.get("/api/updates/desktop/latest.json", async (req, reply) => {
    const query = req.query as { channel?: string } | undefined;
    reply.header("Cache-Control", "no-store, no-cache, must-revalidate");
    const manifest = ctx.updateDistributionService.getDesktopLatestManifest(
      query?.channel,
      resolveRequestBaseOrigin(req),
    );
    if (!manifest) {
      return reply.status(404).send({
        error: {
          code: "DESKTOP_MANIFEST_NOT_FOUND",
          message: "尚未发布桌面端更新清单",
        },
      });
    }
    return manifest;
  });

  app.get("/api/updates/mobile/manifest.json", async (req, reply) => {
    const query = req.query as { channel?: string } | undefined;
    reply.header("Cache-Control", "no-store, no-cache, must-revalidate");
    const manifest = ctx.updateDistributionService.getMobileManifest(
      query?.channel,
      resolveRequestBaseOrigin(req),
    );
    if (!manifest) {
      return reply.status(404).send({
        error: {
          code: "MOBILE_MANIFEST_NOT_FOUND",
          message: "尚未发布移动端更新清单",
        },
      });
    }
    return manifest;
  });

  app.get("/api/updates/artifacts/:channel/:filename", async (req, reply) => {
    const params = req.params as { channel: string; filename: string };
    const resolved = ctx.updateDistributionService.resolveArtifactFile(
      params.channel,
      params.filename,
    );
    reply
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Type", resolved.contentType)
      .header("Content-Length", String(resolved.sizeBytes))
      .header("ETag", resolved.etag)
      .header("Cache-Control", "public, max-age=31536000, immutable")
      .header(
        "Content-Disposition",
        `attachment; filename="${resolved.fileName}"`,
      );
    return reply.send(fs.createReadStream(resolved.filePath));
  });

  app.post(
    "/api/updates/rollback",
    { preHandler: manageGuard },
    async (req, reply) => {
      const body = validateInput(
        RollbackReleaseInputSchema,
        req.body ?? {},
        "INVALID_UPDATE_ROLLBACK_REQUEST",
      );
      reply.header("Cache-Control", "no-store, no-cache, must-revalidate");
      return ctx.updateDistributionService.rollbackReleaseSlot(
        body.channel,
        body.releaseId,
        resolveRequestBaseOrigin(req),
      );
    },
  );

  app.post(
    "/api/updates/sync-github",
    { preHandler: manageGuard },
    async (req, reply) => {
      const body = validateInput(
        GithubReleaseSyncInputSchema,
        req.body ?? {},
        "INVALID_GITHUB_SYNC_REQUEST",
      );
      reply.header("Cache-Control", "no-store, no-cache, must-revalidate");
      return ctx.updateDistributionService.syncFromGitHub(
        body,
        resolveRequestBaseOrigin(req),
      );
    },
  );

  app.post(
    "/api/updates/restart-server",
    { preHandler: manageGuard },
    async (req, reply) => {
      const body = (req.body ?? {}) as { reason?: unknown };
      const reason =
        typeof body.reason === "string" && body.reason.trim()
          ? body.reason.trim().slice(0, 120)
          : "manual_update_restart";
      reply.header("Cache-Control", "no-store, no-cache, must-revalidate");
      const scheduledAt = Date.now();
      const continuity = ctx.schedulingOrchestrator.getContinuitySnapshot();
      if (!ctx.onRequestServerRestart) {
        return {
          ok: false,
          mode: "unsupported" as const,
          scheduledAt,
          serverStartedAt: ctx.serverStartedAt,
          serverVersion: ctx.updateDistributionService.serverVersion,
          continuity,
          message: "当前运行模式未挂载自动重启控制器，请在桌面端托盘或部署宿主中手动重启服务端",
        };
      }
      const res = await ctx.onRequestServerRestart({ reason });
      if (res.mode !== "unsupported") {
        ctx.wsHub.broadcastToWeb(null, {
          type: "server.restarting",
          reason,
          mode: res.mode,
          serverVersion: ctx.updateDistributionService.serverVersion,
          activeTasksCount: continuity.activeTasksCount,
          runningWorkersCount: continuity.runningWorkersCount,
          queuedTicketsCount: continuity.queuedTicketsCount,
          mergingTicketsCount: continuity.mergingTicketsCount,
          willAutoResume: continuity.willAutoResume,
          ts: scheduledAt,
        });
      }
      return {
        ok: res.mode !== "unsupported",
        mode: res.mode,
        scheduledAt,
        serverStartedAt: ctx.serverStartedAt,
        serverVersion: ctx.updateDistributionService.serverVersion,
        continuity,
        message: res.message,
      };
    },
  );
}
