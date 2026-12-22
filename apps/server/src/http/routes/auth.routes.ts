import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { collectLanUrls } from "../../services/lan-discovery-service.js";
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
});

const ChangePasswordBodySchema = z.object({
  currentPassword: z.string().min(1),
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
    const { sessionToken, user } = ctx.authService.loginWithPassword(
      username,
      body.password,
      typeof req.headers["user-agent"] === "string"
        ? req.headers["user-agent"]
        : undefined,
    );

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
    };
  });

  app.patch("/api/auth/me", { preHandler: userGuard }, async (req) => {
    const body = validateInput(
      UpdateMeBodySchema,
      req.body ?? {},
      "INVALID_PROFILE_INPUT",
    );
    const updated = ctx.authService.updateOwnProfile(req.authUser!.id, body);
    return {
      user: updated,
      memberId: ctx.memberIdentityService.resolveMemberIdForUser(
        updated,
        ctx.producerMemberId,
      ),
      producerMemberId: ctx.producerMemberId,
    };
  });

  app.post("/api/auth/change-password", { preHandler: userGuard }, async (req) => {
    const body = validateInput(
      ChangePasswordBodySchema,
      req.body ?? {},
      "INVALID_PASSWORD_INPUT",
    );
    const rawToken = extractUserSessionToken(ctx, req);
    const updated = ctx.authService.changeOwnPassword(
      req.authUser!.id,
      body.currentPassword,
      body.newPassword,
      rawToken || undefined,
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
