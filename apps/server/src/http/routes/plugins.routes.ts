import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  GenerateUnitySampleBodySchema,
  ListStudioPluginsQuerySchema,
  RegisterStudioPluginInputSchema,
  TriggerUnityWebGLBuildBodySchema,
  UNITY_GAME_PREVIEW_PLUGIN_ID,
  UpdateProjectPluginConfigBodySchema,
  UpdateStudioPluginStateSchema,
  UpdateUnityPreviewConfigBodySchema,
} from "@gamestudio/protocol";
import { ServiceError } from "../../services/json-helpers.js";
import {
  applyWebGlSandboxSecurityHeaders,
  assertProjectVisible,
  assertUserPermission,
  extractBearerToken,
  requirePermission,
  requireUserSession,
  validateInput,
  type AppContext,
} from "../middleware.js";

const SANDBOX_TOKEN_DOMAIN = "plugin-sandbox-v1:";
const SandboxTokenBodySchema = z.object({
  pluginId: z.string().trim().min(1).max(120).optional(),
  ttlSec: z.number().int().min(60).max(3600).default(900),
});

interface PluginSandboxTokenPayload {
  projectId: string;
  pluginId?: string;
  userId?: string;
  exp: number;
}

function parseRawCookieHeader(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function signPluginSandboxToken(
  secret: string,
  payload: Omit<PluginSandboxTokenPayload, "exp"> & { ttlMs?: number },
): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + (payload.ttlMs ?? 15 * 60_000);
  const body: PluginSandboxTokenPayload = {
    projectId: payload.projectId,
    ...(payload.pluginId ? { pluginId: payload.pluginId } : {}),
    ...(payload.userId ? { userId: payload.userId } : {}),
    exp: expiresAt,
  };
  const payloadB64 = Buffer.from(JSON.stringify(body), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", secret)
    .update(`${SANDBOX_TOKEN_DOMAIN}${payloadB64}`)
    .digest("base64url");
  return { token: `${payloadB64}.${sig}`, expiresAt };
}

export function verifyPluginSandboxToken(
  secret: string,
  rawToken: string,
  expectedProjectId: string,
  expectedPluginId?: string,
):
  | { ok: true; payload: PluginSandboxTokenPayload }
  | { ok: false; statusCode: 401 | 403; code: string; message: string } {
  const parts = rawToken.trim().split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, statusCode: 401, code: "INVALID_PREVIEW_TOKEN", message: "Malformed preview token" };
  }
  const [payloadB64, sigB64] = parts;
  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(`${SANDBOX_TOKEN_DOMAIN}${payloadB64}`)
    .digest("base64url");
  const sigBuf = Buffer.from(sigB64, "utf8");
  const expBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { ok: false, statusCode: 401, code: "INVALID_PREVIEW_TOKEN", message: "Invalid preview token signature" };
  }
  let parsed: PluginSandboxTokenPayload;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as PluginSandboxTokenPayload;
  } catch {
    return { ok: false, statusCode: 401, code: "INVALID_PREVIEW_TOKEN", message: "Invalid preview token payload" };
  }
  if (typeof parsed.exp !== "number" || !Number.isFinite(parsed.exp) || parsed.exp <= Date.now()) {
    return { ok: false, statusCode: 401, code: "PREVIEW_TOKEN_EXPIRED", message: "Preview token has expired" };
  }
  if (parsed.projectId !== expectedProjectId) {
    return { ok: false, statusCode: 403, code: "FORBIDDEN", message: "Preview token project mismatch" };
  }
  if (parsed.pluginId && expectedPluginId && parsed.pluginId !== expectedPluginId) {
    return { ok: false, statusCode: 403, code: "FORBIDDEN", message: "Preview token plugin mismatch" };
  }
  return { ok: true, payload: parsed };
}

const WEBGL_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".data": "application/octet-stream",
  ".pck": "application/octet-stream",
  ".mem": "application/octet-stream",
  ".symbols": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".txt": "text/plain; charset=utf-8",
};

function hasGzipMagicHeader(absPath: string): boolean {
  let fd: number | null = null;
  try {
    fd = fs.openSync(absPath, "r");
    const buf = Buffer.alloc(2);
    const bytesRead = fs.readSync(fd, buf, 0, 2, 0);
    return bytesRead === 2 && buf[0] === 0x1f && buf[1] === 0x8b;
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close errors
      }
    }
  }
}

export function resolveWebGlMimeAndEncoding(absPath: string): {
  contentType: string;
  contentEncoding: "gzip" | "br" | null;
} {
  const lower = path.basename(absPath).toLowerCase();
  let contentEncoding: "gzip" | "br" | null = null;
  let effectiveName = lower;

  if (lower.endsWith(".br")) {
    contentEncoding = "br";
    effectiveName = lower.slice(0, -3);
  } else if (lower.endsWith(".gz")) {
    contentEncoding = "gzip";
    effectiveName = lower.slice(0, -3);
  } else if (lower.endsWith(".unityweb")) {
    if (hasGzipMagicHeader(absPath)) {
      contentEncoding = "gzip";
    }
    effectiveName = lower.slice(0, -".unityweb".length);
  }

  const ext = path.extname(effectiveName);
  const contentType = WEBGL_MIME_BY_EXT[ext] ?? "application/octet-stream";
  return { contentType, contentEncoding };
}

function assertRawSandboxPathSafe(rawUrl: string | undefined): void {
  if (!rawUrl) {
    return;
  }
  const pathname = rawUrl.split("?")[0] ?? "";
  if (
    pathname.includes("\0") ||
    pathname.includes("..") ||
    /%2e%2e/i.test(pathname) ||
    pathname.includes("\\") ||
    /%5c/i.test(pathname)
  ) {
    throw new ServiceError(
      "Path traversal rejected in plugin sandbox request",
      400,
      "INVALID_PATH",
    );
  }
}

function resolveSafeFileInsideDir(rootDir: string, rawRelPath: string): string {
  const rootReal = fs.realpathSync(rootDir);
  const cleanRel = rawRelPath.replace(/^\/+/, "") || "index.html";
  const candidateAbs = path.resolve(rootReal, cleanRel);
  if (
    candidateAbs !== rootReal &&
    !candidateAbs.startsWith(`${rootReal}${path.sep}`)
  ) {
    throw new ServiceError(
      "Plugin preview path traversal rejected",
      403,
      "INVALID_PATH",
    );
  }
  if (!fs.existsSync(candidateAbs) || fs.statSync(candidateAbs).isDirectory()) {
    throw new ServiceError(
      `Plugin preview file '${cleanRel}' not found`,
      404,
      "PREVIEW_FILE_NOT_FOUND",
    );
  }
  const candidateReal = fs.realpathSync(candidateAbs);
  if (
    candidateReal !== rootReal &&
    !candidateReal.startsWith(`${rootReal}${path.sep}`)
  ) {
    throw new ServiceError(
      "Plugin preview symlink escape rejected",
      403,
      "INVALID_PATH",
    );
  }
  return candidateReal;
}

function sendSandboxFile(
  req: FastifyRequest,
  reply: FastifyReply,
  absFilePath: string,
  sandboxPrefix: string,
) {
  const { contentType, contentEncoding } = resolveWebGlMimeAndEncoding(absFilePath);
  const stat = fs.statSync(absFilePath);
  applyWebGlSandboxSecurityHeaders(reply, req, sandboxPrefix);
  reply.header("Content-Type", contentType);
  reply.header("Content-Length", String(stat.size));
  if (contentEncoding) {
    reply.header("Content-Encoding", contentEncoding);
  }
  reply.header("Cache-Control", "no-store");
  return reply.send(fs.createReadStream(absFilePath));
}

function buildRedirectTarget(req: FastifyRequest, basePathWithSlash: string): string {
  const rawUrl = req.raw.url ?? "";
  const qIdx = rawUrl.indexOf("?");
  if (qIdx >= 0) {
    return `${basePathWithSlash}${rawUrl.slice(qIdx)}`;
  }
  return basePathWithSlash;
}

/** 注册统一插件商店、插件管理、Unity 游戏预览构建及 WebGL/WASM 沙箱路由 */
export async function registerPluginRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): Promise<void> {
  const userGuard = requireUserSession(ctx);
  const govGuard = requirePermission(ctx, "governance_manage");

  // 1. 插件商店与管理 API
  app.get("/api/plugins", { preHandler: userGuard }, async (req) => {
    assertUserPermission(ctx, req.authUser!, "view");
    const query = validateInput(
      ListStudioPluginsQuerySchema,
      req.query ?? {},
      "INVALID_PLUGINS_QUERY",
    );
    return {
      plugins: ctx.studioPluginService.listPlugins(query),
    };
  });

  app.patch(
    "/api/plugins/:pluginId",
    { preHandler: govGuard },
    async (req) => {
      const { pluginId } = req.params as { pluginId: string };
      const body = validateInput(
        UpdateStudioPluginStateSchema,
        req.body ?? {},
        "INVALID_PLUGIN_UPDATE",
      );
      const plugin = ctx.studioPluginService.updatePluginState(pluginId, body);
      await ctx.pluginHost.notifyPluginStateChanged(plugin);
      return { plugin };
    },
  );

  app.post("/api/plugins/register", { preHandler: govGuard }, async (req, reply) => {
    const body = validateInput(
      RegisterStudioPluginInputSchema,
      req.body ?? {},
      "INVALID_PLUGIN_MANIFEST",
    );
    const plugin = ctx.studioPluginService.registerCustomPlugin(body);
    return reply.status(201).send({ plugin });
  });

  app.delete("/api/plugins/:pluginId", { preHandler: govGuard }, async (req) => {
    const { pluginId } = req.params as { pluginId: string };
    const existing = ctx.studioPluginService.getPlugin(pluginId);
    ctx.studioPluginService.removeCustomPlugin(pluginId);
    if (existing) {
      await ctx.pluginHost
        .notifyPluginStateChanged({
          ...existing,
          installed: false,
          enabled: false,
          status: "not_installed",
          updatedAt: Date.now(),
        })
        .catch(() => undefined);
    }
    await ctx.pluginHost.unloadPlugin(pluginId);
    ctx.wsHub.unregisterPluginWsChannel(pluginId);
    return { deleted: true, pluginId };
  });

  app.post(
    "/api/projects/:projectId/plugins/sandbox-token",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      ctx.projectService.requireProjectById(projectId);
      const body = validateInput(
        SandboxTokenBodySchema,
        req.body ?? {},
        "INVALID_SANDBOX_TOKEN_INPUT",
      );
      const { token, expiresAt } = signPluginSandboxToken(ctx.config.tokenSecret, {
        projectId,
        pluginId: body.pluginId,
        userId: req.authUser!.id,
        ttlMs: body.ttlSec * 1000,
      });
      const encodedPid = encodeURIComponent(projectId);
      const encodedTok = encodeURIComponent(token);
      return {
        token,
        expiresAt,
        unityPreviewUrl: `/sandbox/projects/${encodedPid}/plugins/unity-preview/?previewToken=${encodedTok}`,
        ...(body.pluginId
          ? {
              customPreviewUrl: `/sandbox/projects/${encodedPid}/plugins/${encodeURIComponent(body.pluginId)}/preview/?previewToken=${encodedTok}`,
            }
          : {}),
      };
    },
  );

  // 2. Unity 游戏预览插件项目级 API（优先委托标准 GamePreviewProvider）
  app.get(
    "/api/projects/:projectId/plugins/unity-preview/status",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const provider = ctx.pluginHost.getGamePreviewProvider(
        UNITY_GAME_PREVIEW_PLUGIN_ID,
      );
      if (provider) {
        return await provider.getStatus(projectId);
      }
      return ctx.unityPreviewService.getUnityPreviewStatus(projectId);
    },
  );

  app.patch(
    "/api/projects/:projectId/plugins/unity-preview/config",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "project_manage", projectId);
      const body = validateInput(
        UpdateUnityPreviewConfigBodySchema,
        req.body ?? {},
        "INVALID_UNITY_PREVIEW_CONFIG",
      );
      const provider = ctx.pluginHost.getGamePreviewProvider(
        UNITY_GAME_PREVIEW_PLUGIN_ID,
      );
      if (provider?.updateConfig) {
        return await provider.updateConfig(projectId, {
          webglBuildPath: body.webglBuildPath,
        });
      }
      return ctx.unityPreviewService.updateProjectConfig(
        projectId,
        body.webglBuildPath,
      );
    },
  );

  app.post(
    "/api/projects/:projectId/plugins/unity-preview/build",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "project_manage", projectId);
      const body = validateInput(
        TriggerUnityWebGLBuildBodySchema,
        req.body ?? {},
        "INVALID_UNITY_BUILD_INPUT",
      );
      const provider = ctx.pluginHost.getGamePreviewProvider(
        UNITY_GAME_PREVIEW_PLUGIN_ID,
      );
      const buildJob = provider?.startHeadlessBuild
        ? await provider.startHeadlessBuild(projectId, body)
        : ctx.unityPreviewService.startHeadlessWebGLBuild(projectId, body);
      const status = provider
        ? await provider.getStatus(projectId)
        : ctx.unityPreviewService.getUnityPreviewStatus(projectId);
      return reply.status(202).send({
        buildJob,
        status,
      });
    },
  );

  app.post(
    "/api/projects/:projectId/plugins/unity-preview/sample",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "project_manage", projectId);
      const body = validateInput(
        GenerateUnitySampleBodySchema,
        req.body ?? {},
        "INVALID_UNITY_SAMPLE_INPUT",
      );
      const provider = ctx.pluginHost.getGamePreviewProvider(
        UNITY_GAME_PREVIEW_PLUGIN_ID,
      );
      const status = provider?.generateVerificationSample
        ? await provider.generateVerificationSample(projectId, body)
        : ctx.unityPreviewService.generateVerificationSample(projectId, body);
      return reply.status(201).send(status);
    },
  );

  // 3. 通用项目级插件配置与游戏预览插件状态接口
  app.get(
    "/api/projects/:projectId/plugins/:pluginId/config",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, pluginId } = req.params as {
        projectId: string;
        pluginId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      ctx.projectService.requireProjectById(projectId);
      return ctx.studioPluginService.getProjectPluginConfigRecord(
        projectId,
        pluginId,
      );
    },
  );

  app.put(
    "/api/projects/:projectId/plugins/:pluginId/config",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, pluginId } = req.params as {
        projectId: string;
        pluginId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "project_manage", projectId);
      ctx.projectService.requireProjectById(projectId);
      const body = validateInput(
        UpdateProjectPluginConfigBodySchema,
        req.body ?? {},
        "INVALID_PROJECT_PLUGIN_CONFIG",
      );
      return ctx.studioPluginService.setProjectPluginConfigRecord(
        projectId,
        pluginId,
        body.config,
        { replace: body.replace },
      );
    },
  );

  app.get(
    "/api/projects/:projectId/plugins/:pluginId/preview-status",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, pluginId } = req.params as {
        projectId: string;
        pluginId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const provider = ctx.pluginHost.getGamePreviewProvider(pluginId);
      if (provider) {
        return await provider.getStatus(projectId);
      }
      return ctx.unityPreviewService.getCustomPluginPreviewStatus(
        projectId,
        pluginId,
      );
    },
  );

  // 3.5 挂载所有已注册服务端插件声明的 HTTP 路由（窄权上下文，切断对 AppContext 的反向依赖）
  await ctx.pluginHost.registerAllRoutes(app, {
    authService: ctx.authService,
    requireUserSession: () => requireUserSession(ctx),
    getProjectMeta: (projectId) => {
      const proj = ctx.projectService.getProjectById(projectId);
      return proj
        ? { id: proj.id, name: proj.name, engineType: proj.engineType }
        : null;
    },
  });

  // 4. 独立剥离 Cookie 的 Unity & 自定义游戏预览 WebGL/WASM 沙箱网关（先验签/鉴权再剥离 Cookie）
  await app.register(async (pluginSandboxApp) => {
    pluginSandboxApp.addHook("onRequest", async (req, reply) => {
      assertRawSandboxPathSafe(req.raw.url);
      const params = (req.params ?? {}) as { projectId?: string; pluginId?: string };
      const projectId = params.projectId ?? "";
      const expectedPluginId = params.pluginId ?? UNITY_GAME_PREVIEW_PLUGIN_ID;
      const prefix = params.pluginId
        ? `/sandbox/projects/${encodeURIComponent(projectId)}/plugins/${encodeURIComponent(params.pluginId)}/preview/`
        : `/sandbox/projects/${encodeURIComponent(projectId)}/plugins/unity-preview/`;

      const query = (req.query ?? {}) as Record<string, unknown>;
      const queryToken = typeof query.previewToken === "string" ? query.previewToken.trim() : "";
      const headerToken =
        typeof req.headers["x-preview-token"] === "string"
          ? req.headers["x-preview-token"].trim()
          : "";
      const previewToken = queryToken || headerToken;

      let authenticated = false;
      if (previewToken) {
        const verified = verifyPluginSandboxToken(
          ctx.config.tokenSecret,
          previewToken,
          projectId,
          expectedPluginId,
        );
        if (!verified.ok) {
          delete req.headers.cookie;
          req.cookies = {};
          applyWebGlSandboxSecurityHeaders(reply, req, prefix);
          return reply.status(verified.statusCode).send({
            error: verified.code,
            message: verified.message,
          });
        }
        authenticated = true;
      } else {
        const rawCookieMap =
          req.cookies && Object.keys(req.cookies).length > 0
            ? req.cookies
            : parseRawCookieHeader(
                typeof req.headers.cookie === "string" ? req.headers.cookie : undefined,
              );
        const cookieToken = rawCookieMap[ctx.config.cookieName]?.trim() || "";
        const bearerToken = extractBearerToken(req);
        const candidateTokens = [cookieToken, bearerToken].filter(Boolean);
        let verifiedUser = null;
        for (const tok of candidateTokens) {
          const user = ctx.authService.verifySessionToken(tok);
          if (user) {
            verifiedUser = user;
            break;
          }
        }
        if (!verifiedUser) {
          delete req.headers.cookie;
          req.cookies = {};
          applyWebGlSandboxSecurityHeaders(reply, req, prefix);
          return reply.status(401).send({
            error: "UNAUTHORIZED",
            message: "Valid preview token or session required",
          });
        }
        if (
          !ctx.authService.canUserAccessProject(verifiedUser, projectId) ||
          !ctx.authService.hasPermission(verifiedUser, "view", projectId)
        ) {
          delete req.headers.cookie;
          req.cookies = {};
          applyWebGlSandboxSecurityHeaders(reply, req, prefix);
          return reply.status(403).send({
            error: "FORBIDDEN",
            message: `Project '${projectId}' access denied`,
          });
        }
        authenticated = true;
      }

      if (authenticated) {
        delete req.headers.cookie;
        req.cookies = {};
      }
    });

    // Unity 预览沙箱（无尾斜杠自动 302 重定向到尾斜杠目录，确保 Build/ 相对路径解析正确）
    pluginSandboxApp.get(
      "/sandbox/projects/:projectId/plugins/unity-preview",
      async (req, reply) => {
        const { projectId } = req.params as { projectId: string };
        const prefix = `/sandbox/projects/${encodeURIComponent(projectId)}/plugins/unity-preview/`;
        return reply.redirect(buildRedirectTarget(req, prefix), 302);
      },
    );

    const serveUnitySandboxAsset = async (
      req: FastifyRequest,
      reply: FastifyReply,
    ) => {
      assertRawSandboxPathSafe(req.raw.url);
      const params = req.params as { projectId: string; "*"?: string };
      const prefix = `/sandbox/projects/${encodeURIComponent(params.projectId)}/plugins/unity-preview/`;

      if (!ctx.studioPluginService.isPluginActive(UNITY_GAME_PREVIEW_PLUGIN_ID)) {
        applyWebGlSandboxSecurityHeaders(reply, req, prefix);
        return reply.status(403).send({
          error: "PLUGIN_DISABLED",
          message: "「Unity 游戏预览」插件未安装或已禁用，请在设置内插件 Store 启用。",
        });
      }

      ctx.projectService.requireProjectById(params.projectId);
      const previewProvider = ctx.pluginHost.getGamePreviewProvider(
        UNITY_GAME_PREVIEW_PLUGIN_ID,
      );
      const buildDir = previewProvider
        ? (await previewProvider.resolveServableDir(params.projectId)).buildDir
        : ctx.unityPreviewService.resolveServableBuildDir(params.projectId);
      if (!buildDir) {
        applyWebGlSandboxSecurityHeaders(reply, req, prefix);
        return reply.status(404).send({
          error: "UNITY_PREVIEW_NOT_AVAILABLE",
          message: "No Unity WebGL build or verification sample is available for this project",
        });
      }

      const relPath = params["*"] ?? "index.html";
      const fileAbs = resolveSafeFileInsideDir(buildDir, relPath);
      return sendSandboxFile(req, reply, fileAbs, prefix);
    };

    pluginSandboxApp.get(
      "/sandbox/projects/:projectId/plugins/unity-preview/",
      serveUnitySandboxAsset,
    );
    pluginSandboxApp.get(
      "/sandbox/projects/:projectId/plugins/unity-preview/*",
      serveUnitySandboxAsset,
    );

    // 自定义扩展游戏预览插件沙箱网关（Godot / Unreal / Custom HTML5 等）
    pluginSandboxApp.get(
      "/sandbox/projects/:projectId/plugins/:pluginId/preview",
      async (req, reply) => {
        const { projectId, pluginId } = req.params as {
          projectId: string;
          pluginId: string;
        };
        const prefix = `/sandbox/projects/${encodeURIComponent(projectId)}/plugins/${encodeURIComponent(pluginId)}/preview/`;
        return reply.redirect(buildRedirectTarget(req, prefix), 302);
      },
    );

    const serveCustomPluginSandboxAsset = async (
      req: FastifyRequest,
      reply: FastifyReply,
    ) => {
      assertRawSandboxPathSafe(req.raw.url);
      const params = req.params as {
        projectId: string;
        pluginId: string;
        "*"?: string;
      };
      const prefix = `/sandbox/projects/${encodeURIComponent(params.projectId)}/plugins/${encodeURIComponent(params.pluginId)}/preview/`;

      ctx.studioPluginService.requirePlugin(params.pluginId);
      if (!ctx.studioPluginService.isPluginActive(params.pluginId)) {
        applyWebGlSandboxSecurityHeaders(reply, req, prefix);
        return reply.status(403).send({
          error: "PLUGIN_DISABLED",
          message: `Plugin '${params.pluginId}' is not installed or disabled`,
        });
      }

      ctx.projectService.requireProjectById(params.projectId);
      const previewProvider = ctx.pluginHost.getGamePreviewProvider(
        params.pluginId,
      );
      const { buildDir } = previewProvider
        ? await previewProvider.resolveServableDir(params.projectId)
        : ctx.unityPreviewService.resolveCustomPluginServableDir(
            params.projectId,
            params.pluginId,
          );
      if (!buildDir) {
        applyWebGlSandboxSecurityHeaders(reply, req, prefix);
        return reply.status(404).send({
          error: "PLUGIN_PREVIEW_NOT_AVAILABLE",
          message: `No preview bundle found for plugin '${params.pluginId}'`,
        });
      }

      const relPath = params["*"] ?? "index.html";
      const fileAbs = resolveSafeFileInsideDir(buildDir, relPath);
      return sendSandboxFile(req, reply, fileAbs, prefix);
    };

    pluginSandboxApp.get(
      "/sandbox/projects/:projectId/plugins/:pluginId/preview/",
      serveCustomPluginSandboxAsset,
    );
    pluginSandboxApp.get(
      "/sandbox/projects/:projectId/plugins/:pluginId/preview/*",
      serveCustomPluginSandboxAsset,
    );
  });
}
