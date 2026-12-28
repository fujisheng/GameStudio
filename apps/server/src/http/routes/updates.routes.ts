import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  GithubReleaseSyncInputSchema,
  RollbackReleaseInputSchema,
} from "@gamestudio/protocol";
import { resolvePlatformSpawnSpec } from "../../scheduling/process-spawn.js";
import {
  requirePermission,
  validateInput,
  type AppContext,
  type SelfRebuildResult,
} from "../middleware.js";

const execFileAsync = promisify(execFile);

const AnnounceRestartBodySchema = z.object({
  reason: z.string().trim().max(120).optional(),
  mode: z.enum(["immediate", "drain", "daemon_restart"]).optional(),
});

const RestartServerBodySchema = z.object({
  reason: z.string().trim().max(120).optional(),
  mode: z.enum(["immediate", "drain"]).optional(),
  drainTimeoutMs: z.number().finite().min(100).max(120_000).optional(),
});

const SelfRebuildAndRestartBodySchema = z.object({
  reason: z.string().trim().max(120).optional(),
  mode: z.enum(["immediate", "drain"]).optional(),
  drainTimeoutMs: z.number().finite().min(100).max(120_000).optional(),
});

async function runDefaultRepoSelfRebuild(
  monorepoRoot: string,
): Promise<SelfRebuildResult> {
  const startedAt = Date.now();
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (!env.TMPDIR?.trim()) {
    env.TMPDIR =
      process.env.STUDIO_TMPDIR?.trim() ||
      process.env.TEMP?.trim() ||
      process.env.TMP?.trim() ||
      os.tmpdir();
  }
  const chunks: string[] = [];
  const checkMigrationsScript = path.join(monorepoRoot, "scripts", "check-migrations.mjs");
  try {
    if (fs.existsSync(checkMigrationsScript)) {
      const migRes = await execFileAsync(process.execPath, [checkMigrationsScript], {
        cwd: monorepoRoot,
        env,
        windowsHide: true,
        timeout: 60_000,
        maxBuffer: 4 * 1024 * 1024,
      });
      if (migRes.stdout) chunks.push(migRes.stdout);
      if (migRes.stderr) chunks.push(migRes.stderr);
    }
    const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
    const npmSpec = resolvePlatformSpawnSpec(npmBin, ["run", "build"], { env });
    const buildRes = await execFileAsync(npmSpec.command, npmSpec.args, {
      cwd: monorepoRoot,
      env,
      windowsHide: npmSpec.windowsHide || true,
      windowsVerbatimArguments: npmSpec.windowsVerbatimArguments,
      timeout: 180_000,
      maxBuffer: 8 * 1024 * 1024,
    });
    if (buildRes.stdout) chunks.push(buildRes.stdout);
    if (buildRes.stderr) chunks.push(buildRes.stderr);
    return {
      ok: true,
      output: chunks.join("\n").slice(-6000),
      durationMs: Date.now() - startedAt,
    };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    if (e.stdout) chunks.push(String(e.stdout));
    if (e.stderr) chunks.push(String(e.stderr));
    if (e.message) chunks.push(String(e.message));
    return {
      ok: false,
      output: chunks.join("\n").slice(-6000),
      durationMs: Date.now() - startedAt,
    };
  }
}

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
        error: "DESKTOP_MANIFEST_NOT_FOUND",
        message: "尚未发布桌面端更新清单",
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
        error: "MOBILE_MANIFEST_NOT_FOUND",
        message: "尚未发布移动端更新清单",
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

  let selfRebuildInProgress = false;

  app.post(
    "/api/updates/announce-restart",
    { preHandler: manageGuard },
    async (req, reply) => {
      const body = validateInput(
        AnnounceRestartBodySchema,
        req.body ?? {},
        "INVALID_ANNOUNCE_RESTART_INPUT",
      );
      const reason = body.reason || "desktop_local_restart";
      const scheduledAt = Date.now();
      const continuity = ctx.schedulingOrchestrator.getContinuitySnapshot();
      reply.header("Cache-Control", "no-store, no-cache, must-revalidate");
      ctx.wsHub.broadcastToWeb(null, {
        type: "server.restarting",
        reason,
        mode: "daemon_restart",
        serverVersion: ctx.updateDistributionService.serverVersion,
        activeTasksCount: continuity.activeTasksCount,
        runningWorkersCount: continuity.runningWorkersCount,
        queuedTicketsCount: continuity.queuedTicketsCount,
        mergingTicketsCount: continuity.mergingTicketsCount,
        willAutoResume: continuity.willAutoResume,
        ts: scheduledAt,
      });
      return {
        ok: true,
        announcedAt: scheduledAt,
        serverStartedAt: ctx.serverStartedAt,
        continuity,
      };
    },
  );

  app.post(
    "/api/updates/restart-server",
    { preHandler: manageGuard },
    async (req, reply) => {
      const body = validateInput(
        RestartServerBodySchema,
        req.body ?? {},
        "INVALID_RESTART_SERVER_INPUT",
      );
      const reason = body.reason || "manual_update_restart";
      const restartStrategy: "immediate" | "drain" =
        body.mode === "drain" ? "drain" : "immediate";
      const drainTimeoutMs = body.drainTimeoutMs ?? 30_000;
      reply.header("Cache-Control", "no-store, no-cache, must-revalidate");
      const scheduledAt = Date.now();
      const preContinuity = ctx.schedulingOrchestrator.getContinuitySnapshot();
      if (!ctx.onRequestServerRestart) {
        return {
          ok: false,
          mode: "unsupported" as const,
          restartStrategy,
          scheduledAt,
          serverStartedAt: ctx.serverStartedAt,
          serverVersion: ctx.updateDistributionService.serverVersion,
          continuity: preContinuity,
          message: "当前运行模式未挂载自动重启控制器，请在桌面端托盘或部署宿主中手动重启服务端",
        };
      }

      let drained: boolean | undefined;
      let remainingRunning: number | undefined;
      let remainingMerging: number | undefined;
      if (restartStrategy === "drain") {
        ctx.schedulingOrchestrator.setDrainingForRestart(true);
        ctx.wsHub.broadcastToWeb(null, {
          type: "server.restarting",
          reason: `${reason}:draining`,
          mode: "self_respawn",
          serverVersion: ctx.updateDistributionService.serverVersion,
          activeTasksCount: preContinuity.activeTasksCount,
          runningWorkersCount: preContinuity.runningWorkersCount,
          queuedTicketsCount: preContinuity.queuedTicketsCount,
          mergingTicketsCount: preContinuity.mergingTicketsCount,
          willAutoResume: preContinuity.willAutoResume,
          ts: scheduledAt,
        });
        const drainRes = await ctx.schedulingOrchestrator.waitForDrain({
          timeoutMs: drainTimeoutMs,
          pollIntervalMs: 80,
        });
        drained = drainRes.drained;
        remainingRunning = drainRes.remainingRunning;
        remainingMerging = drainRes.remainingMerging;
      }

      const continuity = ctx.schedulingOrchestrator.getContinuitySnapshot();
      const res = await ctx.onRequestServerRestart({ reason });
      if (res.mode === "unsupported") {
        if (restartStrategy === "drain") {
          ctx.schedulingOrchestrator.setDrainingForRestart(false);
        }
      } else {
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
          ts: Date.now(),
        });
      }
      return {
        ok: res.mode !== "unsupported",
        mode: res.mode,
        restartStrategy,
        ...(drained !== undefined ? { drained, remainingRunning, remainingMerging } : {}),
        scheduledAt,
        serverStartedAt: ctx.serverStartedAt,
        serverVersion: ctx.updateDistributionService.serverVersion,
        continuity,
        message:
          restartStrategy === "drain" && res.mode !== "unsupported"
            ? drained
              ? "已完成当前任务排空，服务端正在平滑重启以加载最新版本"
              : "排空等待超时，服务端正在平滑重启（剩余任务将自动续跑）"
            : res.message,
      };
    },
  );

  app.post(
    "/api/updates/self-rebuild-and-restart",
    { preHandler: manageGuard },
    async (req, reply) => {
      reply.header("Cache-Control", "no-store, no-cache, must-revalidate");
      if (ctx.serverRuntimeMode !== "repo_dev") {
        return reply.status(403).send({
          error: "SELF_REBUILD_UNSUPPORTED",
          message: "仅源码仓库开发模式（repo_dev）支持一键本地构建并重启",
        });
      }
      if (selfRebuildInProgress) {
        return reply.status(409).send({
          error: "SELF_REBUILD_IN_PROGRESS",
          message: "已有本地构建任务正在执行，请稍候完成后再试",
        });
      }
      const body = validateInput(
        SelfRebuildAndRestartBodySchema,
        req.body ?? {},
        "INVALID_SELF_REBUILD_INPUT",
      );
      const reason = body.reason || "self_rebuild_and_restart";
      const preContinuity = ctx.schedulingOrchestrator.getContinuitySnapshot();
      const restartStrategy: "immediate" | "drain" =
        body.mode === "immediate"
          ? "immediate"
          : body.mode === "drain"
            ? "drain"
            : preContinuity.runningWorkersCount > 0 || preContinuity.mergingTicketsCount > 0
              ? "drain"
              : "immediate";

      selfRebuildInProgress = true;
      let buildRes: SelfRebuildResult;
      try {
        buildRes = ctx.runSelfRebuild
          ? await ctx.runSelfRebuild()
          : await runDefaultRepoSelfRebuild(ctx.monorepoRoot ?? process.cwd());
      } finally {
        selfRebuildInProgress = false;
      }

      if (!buildRes.ok) {
        return {
          ok: false,
          phase: "build_failed" as const,
          buildOutput: buildRes.output,
          durationMs: buildRes.durationMs,
          serverStartedAt: ctx.serverStartedAt,
          serverVersion: ctx.updateDistributionService.serverVersion,
          message: "本地构建失败，已中止重启以避免破坏当前运行中的服务",
        };
      }

      if (!ctx.onRequestServerRestart) {
        return {
          ok: false,
          phase: "restart_unsupported" as const,
          buildOutput: buildRes.output,
          durationMs: buildRes.durationMs,
          serverStartedAt: ctx.serverStartedAt,
          serverVersion: ctx.updateDistributionService.serverVersion,
          message: "本地构建已成功，但当前运行模式未挂载自动重启控制器，请手动重启服务端",
        };
      }

      let drained: boolean | undefined;
      if (restartStrategy === "drain") {
        ctx.schedulingOrchestrator.setDrainingForRestart(true);
        const drainTimeoutMs = body.drainTimeoutMs ?? 30_000;
        const drainRes = await ctx.schedulingOrchestrator.waitForDrain({
          timeoutMs: drainTimeoutMs,
          pollIntervalMs: 80,
        });
        drained = drainRes.drained;
      }

      const continuity = ctx.schedulingOrchestrator.getContinuitySnapshot();
      const restartRes = await ctx.onRequestServerRestart({ reason });
      if (restartRes.mode === "unsupported") {
        if (restartStrategy === "drain") {
          ctx.schedulingOrchestrator.setDrainingForRestart(false);
        }
        return {
          ok: false,
          phase: "restart_unsupported" as const,
          mode: restartRes.mode,
          buildOutput: buildRes.output,
          durationMs: buildRes.durationMs,
          serverStartedAt: ctx.serverStartedAt,
          serverVersion: ctx.updateDistributionService.serverVersion,
          message: restartRes.message,
        };
      }

      ctx.wsHub.broadcastToWeb(null, {
        type: "server.restarting",
        reason,
        mode: restartRes.mode,
        serverVersion: ctx.updateDistributionService.serverVersion,
        activeTasksCount: continuity.activeTasksCount,
        runningWorkersCount: continuity.runningWorkersCount,
        queuedTicketsCount: continuity.queuedTicketsCount,
        mergingTicketsCount: continuity.mergingTicketsCount,
        willAutoResume: continuity.willAutoResume,
        ts: Date.now(),
      });

      return {
        ok: true,
        phase: "restarting" as const,
        mode: restartRes.mode,
        restartStrategy,
        ...(drained !== undefined ? { drained } : {}),
        buildOutput: buildRes.output,
        durationMs: buildRes.durationMs,
        serverStartedAt: ctx.serverStartedAt,
        serverVersion: ctx.updateDistributionService.serverVersion,
        continuity,
        message: "本地构建通过，服务端正在平滑重启以加载最新版本",
      };
    },
  );
}
