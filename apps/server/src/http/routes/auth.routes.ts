import fs from "node:fs";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  AvatarToneIdSchema,
  USER_AVATAR_MAX_BYTES,
  UserAvatarPresetIdSchema,
} from "@gamestudio/protocol";
import { isLoopbackRemoteAddress } from "../../auth/local-desktop-auth.js";
import { collectLanUrls } from "../../services/lan-discovery-service.js";
import { ServiceError } from "../../services/json-helpers.js";
import { logRuntimeEvent, sanitizeLogPath } from "../../lib/runtime-log.js";
import {
  assertUserPermission,
  extractUserSessionToken,
  requirePermission,
  requireUserSession,
  validateInput,
  type AppContext,
} from "../middleware.js";

const LoginBodySchema = z.object({
  username: z.string().min(1).optional(),
  password: z.string().min(1),
  clientMode: z.enum(["web", "app"]).optional(),
});

const UpdateMeBodySchema = z.object({
  username: z.string().min(1).optional(),
  displayName: z.string().min(1).optional(),
  roleTitle: z.string().trim().max(80).nullable().optional(),
  avatarId: UserAvatarPresetIdSchema.nullable().optional(),
  avatarTone: AvatarToneIdSchema.nullable().optional(),
});

const ChangePasswordBodySchema = z.object({
  currentPassword: z.string().optional().default(""),
  newPassword: z.string().min(6),
});

const CreateRunnerTokenBodySchema = z.object({
  name: z.string().trim().min(1),
});

interface RunnerTokenListRow {
  id: string;
  name: string;
  runner_id: string | null;
  revoked_at: number | null;
  created_at: number;
}

/** 注册登录认证、当前制作人身份与 Runner 配对令牌管理路由 */
export async function registerAuthRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): Promise<void> {
  const userGuard = requireUserSession(ctx);

  app.post("/api/auth/login", async (req, reply) => {
    const body = validateInput(LoginBodySchema, req.body, "INVALID_LOGIN_INPUT");
    const username = body.username ?? ctx.config.adminUsername;
    let loginResult: ReturnType<typeof ctx.authService.loginWithPassword>;
    try {
      loginResult = ctx.authService.loginWithPassword(
        username,
        body.password,
        typeof req.headers["user-agent"] === "string"
          ? req.headers["user-agent"]
          : undefined,
      );
    } catch (err) {
      logRuntimeEvent("warn", "http.auth", "login_failed", {
        username,
        path: sanitizeLogPath(req.url),
        remoteAddress: req.socket?.remoteAddress ?? null,
        reason: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
    const { sessionToken, user } = loginResult;

    reply.setCookie(ctx.config.cookieName, sessionToken, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: ctx.config.sessionTtlSec,
      secure: ctx.config.cookieSecure,
    });

    const isAppClient =
      body.clientMode === "app" ||
      req.headers["x-gamestudio-client"] === "app";

    return reply.status(200).send({
      user,
      memberId: ctx.memberIdentityService.resolveMemberIdForUser(
        user,
        ctx.producerMemberId,
      ),
      producerMemberId: ctx.producerMemberId,
      ...(isAppClient ? { sessionToken } : {}),
    });
  });

  app.post("/api/auth/local-desktop-bootstrap", async (req, reply) => {
    const localAuth = ctx.localDesktopAuth;
    if (!localAuth || !localAuth.isEnabled()) {
      logRuntimeEvent("warn", "http.auth", "local_desktop_bootstrap_rejected", {
        statusCode: 403,
        code: "LOCAL_AUTO_AUTH_DISABLED",
        remoteAddress: req.socket?.remoteAddress ?? null,
      });
      return reply.status(403).send({
        error: "Local desktop auto-auth is disabled",
        code: "LOCAL_AUTO_AUTH_DISABLED",
      });
    }
    if (!isLoopbackRemoteAddress(req.socket.remoteAddress)) {
      logRuntimeEvent("warn", "http.auth", "local_desktop_bootstrap_rejected", {
        statusCode: 403,
        code: "LOCAL_AUTO_AUTH_FORBIDDEN",
        reason: "non_loopback",
        remoteAddress: req.socket?.remoteAddress ?? null,
      });
      return reply.status(403).send({
        error: "Local desktop auto-auth is only allowed from loopback",
        code: "LOCAL_AUTO_AUTH_FORBIDDEN",
      });
    }
    if (
      req.headers.origin !== undefined ||
      req.headers["sec-fetch-site"] !== undefined ||
      req.headers["x-gamestudio-via-relay"] !== undefined ||
      req.headers["x-relay-token"] !== undefined
    ) {
      logRuntimeEvent("warn", "http.auth", "local_desktop_bootstrap_rejected", {
        statusCode: 403,
        code: "LOCAL_AUTO_AUTH_FORBIDDEN",
        reason: "disallowed_header",
        remoteAddress: req.socket?.remoteAddress ?? null,
        hasOrigin: req.headers.origin !== undefined,
        hasSecFetchSite: req.headers["sec-fetch-site"] !== undefined,
        hasRelayHeader:
          req.headers["x-gamestudio-via-relay"] !== undefined ||
          req.headers["x-relay-token"] !== undefined,
      });
      return reply.status(403).send({
        error: "Browser or relayed local desktop auto-auth requests are forbidden",
        code: "LOCAL_AUTO_AUTH_FORBIDDEN",
      });
    }
    const rl = localAuth.consumeRateLimit();
    if (!rl.allowed) {
      logRuntimeEvent("warn", "http.auth", "local_desktop_bootstrap_rejected", {
        statusCode: 429,
        code: "LOCAL_AUTO_AUTH_RATE_LIMITED",
        remoteAddress: req.socket?.remoteAddress ?? null,
        retryAfterSec: rl.retryAfterSec,
      });
      reply.header("Retry-After", String(rl.retryAfterSec));
      return reply.status(429).send({
        error: "Too many local desktop auto-auth requests",
        code: "LOCAL_AUTO_AUTH_RATE_LIMITED",
      });
    }
    const secretHeader = req.headers["x-gamestudio-local-bootstrap-secret"];
    if (typeof secretHeader !== "string" || !localAuth.verifySecret(secretHeader)) {
      logRuntimeEvent("warn", "http.auth", "local_desktop_bootstrap_rejected", {
        statusCode: 401,
        code: "LOCAL_AUTO_AUTH_INVALID_SECRET",
        remoteAddress: req.socket?.remoteAddress ?? null,
        hadSecretHeader: typeof secretHeader === "string" && secretHeader.length > 0,
      });
      return reply.status(401).send({
        error: "Invalid local desktop bootstrap secret",
        code: "LOCAL_AUTO_AUTH_INVALID_SECRET",
      });
    }
    const rawKindHeader =
      typeof req.headers["x-gamestudio-local-client-kind"] === "string"
        ? req.headers["x-gamestudio-local-client-kind"].trim().toLowerCase()
        : "";
    const rawKindBody =
      req.body && typeof req.body === "object" && !Array.isArray(req.body)
        ? String((req.body as Record<string, unknown>).clientKind ?? "")
            .trim()
            .toLowerCase()
        : "";
    const rawClientKind = rawKindHeader || rawKindBody;
    const clientKind =
      rawClientKind === "probe" ||
      rawClientKind === "cli" ||
      rawClientKind === "probe_or_cli"
        ? "probe_or_cli"
        : "desktop_interactive";
    const { sessionToken, user } = ctx.authService.createLocalDesktopSession({
      clientKind,
    });
    logRuntimeEvent("info", "http.auth", "local_desktop_bootstrap_issued", {
      userId: user.id,
      clientKind,
      remoteAddress: req.socket?.remoteAddress ?? null,
    });
    return reply.status(200).send({
      user,
      memberId: ctx.memberIdentityService.resolveMemberIdForUser(
        user,
        ctx.producerMemberId,
      ),
      producerMemberId: ctx.producerMemberId,
      sessionToken,
      authMode: "local_desktop_auto",
      sessionKind: "local_desktop_auto",
    });
  });

  app.post("/api/auth/logout", async (req, reply) => {
    const rawToken = extractUserSessionToken(ctx, req);
    if (rawToken) {
      ctx.authService.logout(rawToken);
    }
    reply.clearCookie(ctx.config.cookieName, { path: "/" });
    return reply.status(200).send({ ok: true });
  });

  app.get(
    "/api/client/connect-info",
    { preHandler: userGuard },
    async () => {
      const uniqueLanUrls = collectLanUrls(ctx.config.port);
      const localUrl = `http://127.0.0.1:${ctx.config.port}`;
      return {
        port: ctx.config.port,
        localUrl,
        lanUrls: uniqueLanUrls,
        recommendedMobileUrl: uniqueLanUrls[0] ?? localUrl,
        relay: ctx.relayService.getConnectSummary(),
      };
    },
  );

  app.get("/api/auth/me", { preHandler: userGuard }, async (req) => {
    return {
      user: req.authUser!,
      memberId: ctx.memberIdentityService.resolveMemberIdForUser(
        req.authUser,
        ctx.producerMemberId,
      ),
      producerMemberId: ctx.producerMemberId,
      sessionKind: req.authSessionKind ?? "standard",
    };
  });

  app.patch("/api/auth/me", { preHandler: userGuard }, async (req) => {
    const body = validateInput(
      UpdateMeBodySchema,
      req.body ?? {},
      "INVALID_PROFILE_INPUT",
    );
    const updated = ctx.authService.updateOwnProfile(req.authUser!.id, body);
    if (
      body.displayName !== undefined ||
      body.avatarId !== undefined ||
      body.avatarTone !== undefined ||
      body.roleTitle !== undefined
    ) {
      ctx.memberIdentityService.ensureHumanMemberForUser({
        id: updated.id,
        username: updated.username,
        displayName: updated.displayName,
        forceSyncDisplayName: body.displayName !== undefined,
        role: updated.role,
        isActive: updated.isActive,
        avatarId: updated.avatarId,
        avatarTone: updated.avatarTone,
      });
    }
    return {
      user: updated,
      memberId: ctx.memberIdentityService.resolveMemberIdForUser(
        updated,
        ctx.producerMemberId,
      ),
      producerMemberId: ctx.producerMemberId,
    };
  });

  app.post("/api/auth/me/avatar", { preHandler: userGuard }, async (req) => {
    let filePart;
    try {
      filePart = await req.file({
        limits: {
          files: 1,
          fileSize: USER_AVATAR_MAX_BYTES,
        },
      });
    } catch (err) {
      if (
        err &&
        typeof err === "object" &&
        "code" in err &&
        (err as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE"
      ) {
        throw new ServiceError("头像图片不能超过 2MB", 413, "AVATAR_TOO_LARGE");
      }
      throw err;
    }
    if (!filePart) {
      throw new ServiceError(
        "请先选择头像图片文件",
        400,
        "MISSING_UPLOAD_FILE",
      );
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    for await (const rawChunk of filePart.file) {
      const chunk = Buffer.isBuffer(rawChunk)
        ? rawChunk
        : Buffer.from(rawChunk as Uint8Array);
      totalBytes += chunk.length;
      if (totalBytes > USER_AVATAR_MAX_BYTES) {
        throw new ServiceError("头像图片不能超过 2MB", 413, "AVATAR_TOO_LARGE");
      }
      chunks.push(chunk);
    }
    if (filePart.file.truncated) {
      throw new ServiceError("头像图片不能超过 2MB", 413, "AVATAR_TOO_LARGE");
    }

    const updated = ctx.authService.saveOwnCustomAvatar(req.authUser!.id, {
      buffer: Buffer.concat(chunks, totalBytes),
    });
    return {
      user: updated,
      memberId: ctx.memberIdentityService.resolveMemberIdForUser(
        updated,
        ctx.producerMemberId,
      ),
      producerMemberId: ctx.producerMemberId,
    };
  });

  app.delete("/api/auth/me/avatar", { preHandler: userGuard }, async (req) => {
    const updated = ctx.authService.resetOwnAvatar(req.authUser!.id);
    return {
      user: updated,
      memberId: ctx.memberIdentityService.resolveMemberIdForUser(
        updated,
        ctx.producerMemberId,
      ),
      producerMemberId: ctx.producerMemberId,
    };
  });

  app.get("/api/users/:id/avatar", { preHandler: userGuard }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const avatarFile = ctx.authService.getUserAvatarFile(id);
    if (!avatarFile) {
      throw new ServiceError("Avatar not found", 404, "AVATAR_NOT_FOUND");
    }
    reply.header("Content-Type", avatarFile.mimeType);
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Content-Security-Policy", "sandbox; default-src 'none'");
    reply.header("Cache-Control", "private, max-age=31536000, immutable");
    reply.header("Content-Disposition", "inline");
    return reply.send(fs.createReadStream(avatarFile.absPath));
  });

  app.post("/api/auth/change-password", { preHandler: userGuard }, async (req) => {
    const body = validateInput(
      ChangePasswordBodySchema,
      req.body ?? {},
      "INVALID_PASSWORD_INPUT",
    );
    const rawToken = extractUserSessionToken(ctx, req);
    const sessionKind = req.authSessionKind ?? "standard";
    const updated = ctx.authService.changeOwnPassword(
      req.authUser!.id,
      body.currentPassword,
      body.newPassword,
      rawToken || undefined,
      {
        allowDefaultPasswordBypassForLocalDesktop:
          sessionKind === "local_desktop_auto",
        currentSessionKind: sessionKind,
      },
    );
    return {
      ok: true,
      user: updated,
    };
  });

  app.get("/api/runner-tokens", { preHandler: userGuard }, async (req) => {
    assertUserPermission(ctx, req.authUser!, "governance_manage");
    const rows = ctx.db
      .prepare(
        `SELECT id, name, runner_id, revoked_at, created_at
         FROM runner_tokens
         ORDER BY created_at DESC`,
      )
      .all() as RunnerTokenListRow[];

    return {
      tokens: rows.map((row) => ({
        id: row.id,
        name: row.name,
        runnerId: row.runner_id,
        revokedAt: row.revoked_at,
        createdAt: row.created_at,
      })),
    };
  });

  app.post(
    "/api/runner-tokens",
    { preHandler: requirePermission(ctx, "governance_manage") },
    async (req, reply) => {
      const body = validateInput(
        CreateRunnerTokenBodySchema,
        req.body,
        "INVALID_RUNNER_TOKEN_INPUT",
      );
      const created = ctx.authService.createRunnerToken(body.name);
      return reply.status(201).send({
        id: created.id,
        name: body.name,
        plainToken: created.plainToken,
      });
    },
  );

  app.delete(
    "/api/runner-tokens/:id",
    { preHandler: requirePermission(ctx, "governance_manage") },
    async (req) => {
      const { id } = req.params as { id: string };
      ctx.authService.revokeRunnerToken(id);
      ctx.wsHub.disconnectRunnerByTokenId(id);
      return { ok: true };
    },
  );
}
