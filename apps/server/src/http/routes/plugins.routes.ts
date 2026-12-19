import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  EgoBrowserCdpBodySchema,
  EgoBrowserCreateTabBodySchema,
  EgoBrowserEvaluateBodySchema,
  EgoBrowserInteractBodySchema,
  EgoBrowserLaunchBodySchema,
  EgoBrowserNavigateBodySchema,
  EgoBrowserSetModeBodySchema,
  EgoBrowserViewportBodySchema,
  GenerateUnitySampleBodySchema,
  ListStudioPluginsQuerySchema,
  RegisterStudioPluginInputSchema,
  TriggerUnityWebGLBuildBodySchema,
  UNITY_GAME_PREVIEW_PLUGIN_ID,
  UpdateStudioPluginStateSchema,
  UpdateUnityPreviewConfigBodySchema,
} from "@gamestudio/protocol";
import { ServiceError } from "../../services/json-helpers.js";
import {
  applyWebGlSandboxSecurityHeaders,
  assertProjectVisible,
  assertUserPermission,
  requirePermission,
  requireUserSession,
  validateInput,
  type AppContext,
} from "../middleware.js";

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
    ctx.studioPluginService.removeCustomPlugin(pluginId);
    return { deleted: true, pluginId };
  });

  // 2. Unity 游戏预览插件项目级 API
  app.get(
    "/api/projects/:projectId/plugins/unity-preview/status",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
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
      const buildJob = ctx.unityPreviewService.startHeadlessWebGLBuild(
        projectId,
        body,
      );
      return reply.status(202).send({
        buildJob,
        status: ctx.unityPreviewService.getUnityPreviewStatus(projectId),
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
      const status = ctx.unityPreviewService.generateVerificationSample(
        projectId,
        body,
      );
      return reply.status(201).send(status);
    },
  );

  // 3. 通用自定义游戏预览插件状态接口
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
      return ctx.unityPreviewService.getCustomPluginPreviewStatus(
        projectId,
        pluginId,
      );
    },
  );

  // 3.5 Ego Light 内嵌浏览器插件控制面、CDP 与 MCP API
  app.get(
    "/api/plugins/ego-browser/status",
    { preHandler: userGuard },
    async (req) => {
      assertUserPermission(ctx, req.authUser!, "view");
      const query = (req.query ?? {}) as { refresh?: string };
      return ctx.egoBrowserService.getStatus(
        query.refresh === "1" || query.refresh === "true",
      );
    },
  );

  app.post(
    "/api/plugins/ego-browser/launch",
    { preHandler: userGuard },
    async (req) => {
      assertUserPermission(ctx, req.authUser!, "view");
      const body = validateInput(
        EgoBrowserLaunchBodySchema,
        req.body ?? {},
        "INVALID_EGO_LAUNCH_INPUT",
      );
      return ctx.egoBrowserService.launch(body);
    },
  );

  app.post(
    "/api/plugins/ego-browser/stop",
    { preHandler: userGuard },
    async (req) => {
      assertUserPermission(ctx, req.authUser!, "view");
      return ctx.egoBrowserService.stop();
    },
  );

  app.patch(
    "/api/plugins/ego-browser/mode",
    { preHandler: userGuard },
    async (req) => {
      assertUserPermission(ctx, req.authUser!, "view");
      const body = validateInput(
        EgoBrowserSetModeBodySchema,
        req.body ?? {},
        "INVALID_EGO_MODE_INPUT",
      );
      return ctx.egoBrowserService.setMode(body.mode);
    },
  );

  app.post(
    "/api/plugins/ego-browser/tabs",
    { preHandler: userGuard },
    async (req, reply) => {
      assertUserPermission(ctx, req.authUser!, "view");
      const body = validateInput(
        EgoBrowserCreateTabBodySchema,
        req.body ?? {},
        "INVALID_EGO_TAB_INPUT",
      );
      const status = await ctx.egoBrowserService.createTab(body);
      return reply.status(201).send(status);
    },
  );

  app.post(
    "/api/plugins/ego-browser/tabs/:tabId/activate",
    { preHandler: userGuard },
    async (req) => {
      assertUserPermission(ctx, req.authUser!, "view");
      const { tabId } = req.params as { tabId: string };
      return ctx.egoBrowserService.activateTab(tabId);
    },
  );

  app.delete(
    "/api/plugins/ego-browser/tabs/:tabId",
    { preHandler: userGuard },
    async (req) => {
      assertUserPermission(ctx, req.authUser!, "view");
      const { tabId } = req.params as { tabId: string };
      return ctx.egoBrowserService.closeTab(tabId);
    },
  );

  app.post(
    "/api/plugins/ego-browser/navigate",
    { preHandler: userGuard },
    async (req) => {
      assertUserPermission(ctx, req.authUser!, "view");
      const body = validateInput(
        EgoBrowserNavigateBodySchema,
        req.body ?? {},
        "INVALID_EGO_NAVIGATE_INPUT",
      );
      return ctx.egoBrowserService.navigate(body);
    },
  );

  app.post(
    "/api/plugins/ego-browser/reload",
    { preHandler: userGuard },
    async (req) => {
      assertUserPermission(ctx, req.authUser!, "view");
      const body = (req.body ?? {}) as { tabId?: string };
      return ctx.egoBrowserService.reload(body.tabId);
    },
  );

  app.post(
    "/api/plugins/ego-browser/back",
    { preHandler: userGuard },
    async (req) => {
      assertUserPermission(ctx, req.authUser!, "view");
      const body = (req.body ?? {}) as { tabId?: string };
      return ctx.egoBrowserService.goBack(body.tabId);
    },
  );

  app.post(
    "/api/plugins/ego-browser/forward",
    { preHandler: userGuard },
    async (req) => {
      assertUserPermission(ctx, req.authUser!, "view");
      const body = (req.body ?? {}) as { tabId?: string };
      return ctx.egoBrowserService.goForward(body.tabId);
    },
  );

  app.post(
    "/api/plugins/ego-browser/viewport",
    { preHandler: userGuard },
    async (req) => {
      assertUserPermission(ctx, req.authUser!, "view");
      const body = validateInput(
        EgoBrowserViewportBodySchema,
        req.body ?? {},
        "INVALID_EGO_VIEWPORT_INPUT",
      );
      return ctx.egoBrowserService.setViewport(body);
    },
  );

  app.post(
    "/api/plugins/ego-browser/snapshot",
    { preHandler: userGuard },
    async (req) => {
      assertUserPermission(ctx, req.authUser!, "view");
      const body = (req.body ?? {}) as { tabId?: string };
      return ctx.egoBrowserService.captureSnapshot(body.tabId);
    },
  );

  app.post(
    "/api/plugins/ego-browser/screenshot",
    { preHandler: userGuard },
    async (req) => {
      assertUserPermission(ctx, req.authUser!, "view");
      const body = (req.body ?? {}) as {
        tabId?: string;
        fullPage?: boolean;
      };
      return ctx.egoBrowserService.captureScreenshot({
        tabId: body.tabId,
        fullPage: Boolean(body.fullPage),
      });
    },
  );

  app.post(
    "/api/plugins/ego-browser/interact",
    { preHandler: userGuard },
    async (req) => {
      assertUserPermission(ctx, req.authUser!, "view");
      const body = validateInput(
        EgoBrowserInteractBodySchema,
        req.body ?? {},
        "INVALID_EGO_INTERACT_INPUT",
      );
      return ctx.egoBrowserService.interact(body);
    },
  );

  app.post(
    "/api/plugins/ego-browser/eval",
    { preHandler: userGuard },
    async (req) => {
      assertUserPermission(ctx, req.authUser!, "view");
      const body = validateInput(
        EgoBrowserEvaluateBodySchema,
        req.body ?? {},
        "INVALID_EGO_EVAL_INPUT",
      );
      return ctx.egoBrowserService.evaluate(body);
    },
  );

  app.post(
    "/api/plugins/ego-browser/cdp",
    { preHandler: userGuard },
    async (req) => {
      assertUserPermission(ctx, req.authUser!, "view");
      const body = validateInput(
        EgoBrowserCdpBodySchema,
        req.body ?? {},
        "INVALID_EGO_CDP_INPUT",
      );
      return ctx.egoBrowserService.sendCdp(body);
    },
  );

  app.get(
    "/api/plugins/ego-browser/console",
    { preHandler: userGuard },
    async (req) => {
      assertUserPermission(ctx, req.authUser!, "view");
      const q = (req.query ?? {}) as { limit?: string; clear?: string };
      return {
        entries: ctx.egoBrowserService.getConsoleEntries(
          q.limit ? Number(q.limit) : 100,
          q.clear === "1" || q.clear === "true",
        ),
      };
    },
  );

  app.get(
    "/api/plugins/ego-browser/local-spaces",
    { preHandler: userGuard },
    async (req) => {
      assertUserPermission(ctx, req.authUser!, "view");
      return {
        spaces: await ctx.egoBrowserService.listLocalTaskSpaces(),
      };
    },
  );

  app.post(
    "/api/plugins/ego-browser/local-open",
    { preHandler: userGuard },
    async (req) => {
      assertUserPermission(ctx, req.authUser!, "view");
      const body = validateInput(
        EgoBrowserNavigateBodySchema,
        req.body ?? {},
        "INVALID_EGO_LOCAL_OPEN_INPUT",
      );
      return ctx.egoBrowserService.openUrlInLocalDesktopEgo(body.url);
    },
  );

  app.post(
    "/api/plugins/ego-browser/local-handoff",
    { preHandler: userGuard },
    async (req) => {
      assertUserPermission(ctx, req.authUser!, "view");
      await ctx.egoBrowserService.handOffLocalDesktopEgo();
      return { ok: true };
    },
  );

  app.post(
    "/api/plugins/ego-browser/mcp",
    { preHandler: userGuard },
    async (req, reply) => {
      assertUserPermission(ctx, req.authUser!, "view");
      const payload = (req.body ?? {}) as Record<string, unknown>;
      const res = await ctx.egoBrowserService.handleMcpRpcRequest(payload);
      if (res === null) {
        return reply.status(202).send();
      }
      return res;
    },
  );

  // 4. 独立剥离 Cookie 的 Unity & 自定义游戏预览 WebGL/WASM 沙箱网关
  await app.register(async (pluginSandboxApp) => {
    pluginSandboxApp.addHook("onRequest", async (req) => {
      delete req.headers.cookie;
      req.cookies = {};
      assertRawSandboxPathSafe(req.raw.url);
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
      const buildDir = ctx.unityPreviewService.resolveServableBuildDir(
        params.projectId,
      );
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
      const { buildDir } = ctx.unityPreviewService.resolveCustomPluginServableDir(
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
