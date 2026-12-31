import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ArtifactKindSchema, type Project } from "@gamestudio/protocol";
import { AuthError, verifyTaskToken } from "../../auth/tokens.js";
import type { ArtifactRecord } from "../../services/artifact-service.js";
import { ServiceError, parseJson } from "../../services/json-helpers.js";
import { TERMINAL_RUN_STATUSES } from "../../services/task-service.js";
import {
  applySandboxSecurityHeaders,
  assertUserPermission,
  requireRunnerAuth,
  requireUserSession,
  type AppContext,
} from "../middleware.js";
import { sendRangeAwareFile } from "../range-stream.js";

function drainStream(stream: NodeJS.ReadableStream): void {
  stream.on("error", () => {});
  stream.resume();
}

function assertRawSandboxPathSafe(rawUrl: string | undefined): void {
  if (!rawUrl) {
    return;
  }
  const pathname = rawUrl.split("?")[0] ?? "";
  if (
    pathname.includes("..") ||
    /%2e%2e/i.test(pathname) ||
    pathname.includes("\\") ||
    /%5c/i.test(pathname)
  ) {
    throw new ServiceError(
      "Path traversal rejected in sandbox request",
      400,
      "INVALID_PATH",
    );
  }
}

function buildSandboxEmbedScrollSnippet(safeChannel: string): string {
  return `<style data-gs-embed-scroll-style>
html,body{scrollbar-width:none;-ms-overflow-style:none;overscroll-behavior:auto;}
html::-webkit-scrollbar,body::-webkit-scrollbar{display:none;width:0;height:0;}
</style>
<script data-gs-embed-scroll-bridge>
(function(){
  var CHANNEL=${JSON.stringify(safeChannel)};
  var rafId=0;
  function sendMetrics(){
    rafId=0;
    try{
      var doc=document.documentElement||{};
      var body=document.body||{};
      var scrollTop=window.scrollY||doc.scrollTop||body.scrollTop||0;
      var scrollLeft=window.scrollX||doc.scrollLeft||body.scrollLeft||0;
      var scrollHeight=Math.max(doc.scrollHeight||0,body.scrollHeight||0);
      var scrollWidth=Math.max(doc.scrollWidth||0,body.scrollWidth||0);
      var clientHeight=doc.clientHeight||window.innerHeight||0;
      var clientWidth=doc.clientWidth||window.innerWidth||0;
      window.parent.postMessage({
        type:"gs-embed-metrics",
        channel:CHANNEL,
        scrollTop:scrollTop,
        scrollHeight:scrollHeight,
        clientHeight:clientHeight,
        scrollLeft:scrollLeft,
        scrollWidth:scrollWidth,
        clientWidth:clientWidth
      },"*");
    }catch(_){}
  }
  function schedule(){
    if(!rafId){rafId=window.requestAnimationFrame(sendMetrics);}
  }
  window.addEventListener("load",schedule,{passive:true});
  window.addEventListener("resize",schedule,{passive:true});
  window.addEventListener("scroll",schedule,{passive:true});
  window.addEventListener("wheel",function(e){
    if(e.ctrlKey||e.metaKey)return;
    e.preventDefault();
    try{
      window.parent.postMessage({
        type:"gs-embed-wheel",
        channel:CHANNEL,
        deltaX:e.deltaX||0,
        deltaY:e.deltaY||0,
        deltaMode:e.deltaMode||0
      },"*");
    }catch(_){}
  },{passive:false});
  window.addEventListener("message",function(e){
    var d=e&&e.data;
    if(!d||d.channel!==CHANNEL||d.type!=="gs-embed-scroll-to")return;
    var left=typeof d.left==="number"&&isFinite(d.left)?d.left:window.scrollX||0;
    var top=typeof d.top==="number"&&isFinite(d.top)?d.top:window.scrollY||0;
    window.scrollTo({left:left,top:top,behavior:"instant"});
    schedule();
  });
  if(typeof ResizeObserver!=="undefined"){
    var ro=new ResizeObserver(schedule);
    if(document.documentElement)ro.observe(document.documentElement);
    document.addEventListener("DOMContentLoaded",function(){
      if(document.body)ro.observe(document.body);
      schedule();
    },{once:true});
  }
  if(typeof MutationObserver!=="undefined"){
    var mo=new MutationObserver(schedule);
    mo.observe(document.documentElement,{childList:true,subtree:true,attributes:true});
  }
  schedule();
  setTimeout(sendMetrics,180);
  setTimeout(sendMetrics,600);
})();
</script>`;
}

const PREVIEW_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

function isRealPathWithinBase(candidateReal: string, baseReal: string): boolean {
  const cmp = (p: string) =>
    process.platform === "darwin" || process.platform === "win32"
      ? p.toLowerCase()
      : p;
  const c = cmp(candidateReal);
  const b = cmp(baseReal);
  const prefix = b.endsWith(path.sep) ? b : `${b}${path.sep}`;
  return c === b || c.startsWith(prefix);
}

function hasSafeIndexHtml(dirReal: string): boolean {
  const indexPath = path.join(dirReal, "index.html");
  if (!fs.existsSync(indexPath)) return false;
  try {
    const indexReal = fs.realpathSync(indexPath);
    return isRealPathWithinBase(indexReal, dirReal);
  } catch {
    return false;
  }
}

function resolveProjectRepoRootPath(ctx: AppContext, projectId: string): string | null {
  const row = ctx.db
    .prepare(
      "SELECT orca_repo_path FROM project_dispatch_threads WHERE project_id = ? LIMIT 1",
    )
    .get(projectId) as { orca_repo_path: string | null } | undefined;
  const threadRepo = row?.orca_repo_path?.trim();
  if (threadRepo && fs.existsSync(threadRepo)) {
    return threadRepo;
  }
  const binding = ctx.db
    .prepare(
      "SELECT local_path FROM runner_project_bindings WHERE project_id = ? AND enabled = 1 ORDER BY is_primary DESC LIMIT 1",
    )
    .get(projectId) as { local_path: string | null } | undefined;
  const boundPath = binding?.local_path?.trim();
  if (boundPath && fs.existsSync(boundPath)) {
    return boundPath;
  }
  return null;
}

function resolveProjectStarterWebDir(
  ctx: AppContext,
  project: Project,
): string | null {
  const raw =
    typeof project.settings?.starterWebDir === "string"
      ? project.settings.starterWebDir.trim()
      : "";
  const threadRepo = resolveProjectRepoRootPath(ctx, project.id);

  if (raw && fs.existsSync(raw)) {
    const starterReal = fs.realpathSync(raw);

    let allowed = false;
    const gamesRootAbs = path.resolve(ctx.config.dataDir, "games");
    if (fs.existsSync(gamesRootAbs)) {
      const gamesReal = fs.realpathSync(gamesRootAbs);
      if (isRealPathWithinBase(starterReal, gamesReal)) {
        allowed = true;
      }
    }

    if (!allowed && threadRepo) {
      const threadReal = fs.realpathSync(threadRepo);
      if (isRealPathWithinBase(starterReal, threadReal)) {
        allowed = true;
      }
    }

    if (allowed && hasSafeIndexHtml(starterReal)) {
      return starterReal;
    }
  }

  // Generic safe fallback for Web projects without explicit starterWebDir:
  // probe repo root and common static output folders with strict realpath boundary checks.
  if (project.engineType === "web" && threadRepo) {
    let repoReal: string;
    try {
      repoReal = fs.realpathSync(threadRepo);
    } catch {
      return null;
    }
    for (const sub of ["", "dist", "build", "public"] as const) {
      const candidate = sub ? path.join(repoReal, sub) : repoReal;
      if (!fs.existsSync(candidate)) continue;
      let candReal: string;
      try {
        candReal = fs.realpathSync(candidate);
      } catch {
        continue;
      }
      if (!isRealPathWithinBase(candReal, repoReal)) continue;
      if (hasSafeIndexHtml(candReal)) {
        return candReal;
      }
    }
  }

  return null;
}

function buildRedirectTarget(
  req: FastifyRequest,
  basePathWithSlash: string,
): string {
  const rawUrl = req.raw.url ?? "";
  const qIdx = rawUrl.indexOf("?");
  if (qIdx >= 0) {
    return `${basePathWithSlash}${rawUrl.slice(qIdx)}`;
  }
  return basePathWithSlash;
}

/** 注册 Multipart 流式产物上传、WebP 缩略图、原件读取与严格 CSP 沙箱网关路由 */
export async function registerArtifactRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): Promise<void> {
  const userGuard = requireUserSession(ctx);
  const runnerGuard = requireRunnerAuth(ctx);

  // Runner 大产物流式 Multipart 直传通道（严格流式落盘，禁止内存整包缓冲）
  app.post(
    "/api/runner/artifacts/upload",
    { preHandler: runnerGuard },
    async (req, reply) => {
      const fields: Record<string, string> = {};
      let savedArtifact: ArtifactRecord | null = null;
      let baseArtifactDir: string | null = null;
      let totalSizeBytes = 0;

      const cleanupUploadedArtifact = (artifact: ArtifactRecord) => {
        ctx.artifactService.deleteUploadedArtifact(artifact);
      };

      const parts = req.parts({ preservePath: true });
      for await (const part of parts) {
        if (part.type === "field") {
          fields[part.fieldname] = String(part.value);
          continue;
        }

        const headerTaskToken = req.headers["x-task-token"];
        const rawTaskToken =
          typeof headerTaskToken === "string" && headerTaskToken.trim()
            ? headerTaskToken.trim()
            : (fields.taskToken ?? "");

        if (!rawTaskToken) {
          drainStream(part.file);
          throw new AuthError("Task token is required", 401, "MISSING_TASK_TOKEN");
        }

        let tokenPayload;
        try {
          tokenPayload = verifyTaskToken(
            rawTaskToken,
            ctx.config.tokenSecret,
            ctx.revocationSet,
          );
        } catch (err) {
          drainStream(part.file);
          throw err;
        }

        const run = ctx.taskService.requireRunById(tokenPayload.runId);
        if (
          run.projectId !== tokenPayload.projectId ||
          run.taskId !== tokenPayload.taskId
        ) {
          drainStream(part.file);
          throw new ServiceError(
            "Task token scope does not match run",
            403,
            "CROSS_PROJECT_FORBIDDEN",
          );
        }
        if (
          !req.runnerAuth?.runnerId ||
          run.runnerId !== req.runnerAuth.runnerId
        ) {
          drainStream(part.file);
          throw new AuthError(
            "Runner is not authorized to upload artifacts for another runner's run",
            403,
            "RUNNER_MISMATCH",
          );
        }
        if (TERMINAL_RUN_STATUSES.has(run.status)) {
          drainStream(part.file);
          throw new ServiceError(
            `Run '${run.id}' is already in terminal status '${run.status}'`,
            409,
            "RUN_ALREADY_TERMINAL",
          );
        }

        if (fields.projectId && fields.projectId !== tokenPayload.projectId) {
          drainStream(part.file);
          throw new ServiceError(
            "projectId does not match task token",
            403,
            "CROSS_PROJECT_FORBIDDEN",
          );
        }
        if (fields.taskId && fields.taskId !== tokenPayload.taskId) {
          drainStream(part.file);
          throw new ServiceError(
            "taskId does not match task token",
            403,
            "TASK_ID_MISMATCH",
          );
        }
        if (fields.runId && fields.runId !== tokenPayload.runId) {
          drainStream(part.file);
          throw new ServiceError(
            "runId does not match task token",
            403,
            "RUN_ID_MISMATCH",
          );
        }

        if (!savedArtifact) {
          const parsedKind = ArtifactKindSchema.safeParse(fields.kind ?? "file");
          if (!parsedKind.success) {
            drainStream(part.file);
            throw new ServiceError(
              `Invalid artifact kind '${fields.kind}'`,
              400,
              "INVALID_ARTIFACT_INPUT",
            );
          }

          const rawName = (fields.name || part.filename || "artifact").trim();
          const fileName = fields.fileName ?? part.filename ?? rawName;
          const entryFile = fields.entryFile?.trim()
            ? fields.entryFile.trim()
            : parsedKind.data === "html_bundle"
              ? fileName
              : null;
          const pinned = fields.pinned === "true" || fields.pinned === "1";
          const metadata = fields.metadata
            ? parseJson<Record<string, unknown>>(fields.metadata, {})
            : {};

          try {
            savedArtifact = await ctx.artifactService.saveUploadedStream(
              {
                projectId: tokenPayload.projectId,
                taskId: tokenPayload.taskId,
                runId: tokenPayload.runId,
                uploadedByMemberId: tokenPayload.memberId,
                kind: parsedKind.data,
                name: rawName,
                fileName,
                mimeType: part.mimetype,
                entryFile,
                pinned,
                metadata,
              },
              part.file,
            );
            if (part.file.truncated) {
              cleanupUploadedArtifact(savedArtifact);
              throw new ServiceError(
                "Uploaded artifact file exceeds maximum allowed size",
                413,
                "PAYLOAD_TOO_LARGE",
              );
            }
            totalSizeBytes = savedArtifact.sizeBytes;
            baseArtifactDir =
              ctx.artifactService.resolveArtifactBundleDir(savedArtifact);
          } catch (err) {
            drainStream(part.file);
            throw err;
          }
        } else if (baseArtifactDir) {
          let safeChild: string;
          try {
            safeChild = ctx.artifactService.validateSafeRelFileName(
              part.filename || `part-${Date.now()}`,
            );
          } catch (err) {
            drainStream(part.file);
            cleanupUploadedArtifact(savedArtifact);
            throw err;
          }
          const targetAbs = path.resolve(baseArtifactDir, safeChild);
          if (
            targetAbs !== baseArtifactDir &&
            !targetAbs.startsWith(baseArtifactDir + path.sep)
          ) {
            drainStream(part.file);
            cleanupUploadedArtifact(savedArtifact);
            throw new ServiceError("Invalid sub-file path", 400, "INVALID_PATH");
          }
          fs.mkdirSync(path.dirname(targetAbs), { recursive: true });
          try {
            await pipeline(part.file, fs.createWriteStream(targetAbs));
          } catch (err) {
            drainStream(part.file);
            cleanupUploadedArtifact(savedArtifact);
            throw err;
          }
          if (part.file.truncated) {
            cleanupUploadedArtifact(savedArtifact);
            throw new ServiceError(
              "Uploaded artifact file exceeds maximum allowed size",
              413,
              "PAYLOAD_TOO_LARGE",
            );
          }
          totalSizeBytes += fs.statSync(targetAbs).size;
          ctx.db
            .prepare("UPDATE artifacts SET size_bytes = ? WHERE id = ?")
            .run(totalSizeBytes, savedArtifact.id);
          savedArtifact = ctx.artifactService.requireArtifactById(
            savedArtifact.id,
          );
        }
      }

      if (!savedArtifact) {
        throw new ServiceError(
          "Multipart upload must contain at least one file part",
          400,
          "MISSING_UPLOAD_FILE",
        );
      }

      return reply.status(201).send({ artifact: savedArtifact });
    },
  );

  app.get(
    "/api/projects/:id/artifacts",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      assertUserPermission(ctx, req.authUser!, "view", id);
      const project = ctx.projectService.requireProjectById(id);
      const artifacts = ctx.artifactService.listArtifactsByProject(id, 60);
      const hasLiveWebPreview = resolveProjectStarterWebDir(ctx, project) !== null;
      return {
        artifacts,
        hasLiveWebPreview,
        liveWebPreviewUrl: hasLiveWebPreview
          ? `/sandbox/projects/${encodeURIComponent(id)}/preview/`
          : null,
      };
    },
  );

  app.get("/api/artifacts/:id", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const artifact = ctx.artifactService.requireArtifactById(id);
    assertUserPermission(ctx, req.authUser!, "view", artifact.projectId);
    return { artifact };
  });

  app.get(
    "/api/artifacts/:id/thumbnail",
    { preHandler: userGuard },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const artifact = ctx.artifactService.requireArtifactById(id);
      assertUserPermission(ctx, req.authUser!, "view", artifact.projectId);
      const thumb = ctx.artifactService.getThumbnailFile(id);
      if (!thumb) {
        throw new ServiceError(
          `Thumbnail not available for artifact '${id}'`,
          404,
          "THUMBNAIL_NOT_FOUND",
        );
      }

      const etag = `"thumb-${thumb.artifact.id}-${thumb.sizeBytes}"`;
      reply.header("ETag", etag);
      reply.header("Cache-Control", "private, max-age=86400, must-revalidate");

      if (req.headers["if-none-match"] === etag) {
        return reply.status(304).send();
      }

      reply.header("Content-Type", "image/webp");
      reply.header("X-Content-Type-Options", "nosniff");
      return reply.send(fs.createReadStream(thumb.absPath));
    },
  );

  const serveRawArtifact = async (req: FastifyRequest, reply: FastifyReply) => {
    const { id } = req.params as { id: string };
    const resolved = ctx.artifactService.getArtifactFile(id);
    assertUserPermission(
      ctx,
      req.authUser!,
      "view",
      resolved.artifact.projectId,
    );
    const safeAsciiName = resolved.fileName.replace(/[^\x20-\x7e]|["\\]/g, "_");
    const encodedName = encodeURIComponent(resolved.fileName);
    const stat = fs.statSync(resolved.absPath);

    return sendRangeAwareFile(req, reply, {
      absPath: resolved.absPath,
      mimeType: resolved.mimeType,
      sizeBytes: stat.size,
      cacheControl: "private, max-age=3600",
      contentDisposition: `attachment; filename="${safeAsciiName}"; filename*=UTF-8''${encodedName}`,
    });
  };

  app.get("/api/artifacts/:id/file", { preHandler: userGuard }, serveRawArtifact);
  app.get("/api/artifacts/:id/raw", { preHandler: userGuard }, serveRawArtifact);

  // 独立 HTML 沙箱网关子作用域：显式剥离 Cookie 语义并强制严格 CSP 响应头
  await app.register(async (sandboxApp) => {
    sandboxApp.addHook("onRequest", async (req) => {
      delete req.headers.cookie;
      req.cookies = {};
      assertRawSandboxPathSafe(req.raw.url);
    });

    sandboxApp.addHook("onSend", async (req, reply, payload) => {
      applySandboxSecurityHeaders(reply, req);
      return payload;
    });

    const serveSandbox = async (req: FastifyRequest, reply: FastifyReply) => {
      assertRawSandboxPathSafe(req.raw.url);
      const params = req.params as { id: string; "*"?: string };
      const rawWildcard = params["*"];
      const subPath =
        typeof rawWildcard === "string" && rawWildcard.length > 0
          ? rawWildcard
          : undefined;

      const resolved = ctx.artifactService.getArtifactFile(params.id, subPath);
      applySandboxSecurityHeaders(reply, req);
      reply.header("Content-Type", resolved.mimeType);

      const query = (req.query ?? {}) as Record<string, unknown>;
      const wantsEmbedScroll = query.gsEmbedScroll === "1";
      const isHtml = resolved.mimeType.toLowerCase().startsWith("text/html");
      if (wantsEmbedScroll && isHtml) {
        const stat = fs.statSync(resolved.absPath);
        if (stat.size <= 10 * 1024 * 1024) {
          const rawChannel =
            typeof query.gsEmbedChannel === "string" ? query.gsEmbedChannel : "gs_embed";
          const safeChannel =
            rawChannel.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) || "gs_embed";
          const snippet = buildSandboxEmbedScrollSnippet(safeChannel);
          const html = fs.readFileSync(resolved.absPath, "utf8");
          const injected = /<\/body>/i.test(html)
            ? html.replace(/<\/body>/i, `${snippet}</body>`)
            : `${html}${snippet}`;
          return reply.send(injected);
        }
      }

      return reply.send(fs.createReadStream(resolved.absPath));
    };

    sandboxApp.get("/sandbox/artifacts/:id", serveSandbox);
    sandboxApp.get("/sandbox/artifacts/:id/*", serveSandbox);

    const serveProjectLivePreview = async (
      req: FastifyRequest,
      reply: FastifyReply,
    ) => {
      assertRawSandboxPathSafe(req.raw.url);
      const params = req.params as { projectId: string; "*"?: string };
      const project = ctx.projectService.requireProjectById(params.projectId);
      const starterDir = resolveProjectStarterWebDir(ctx, project);
      if (!starterDir) {
        throw new ServiceError(
          `Project '${params.projectId}' does not have an active sandbox preview`,
          404,
          "PREVIEW_NOT_AVAILABLE",
        );
      }

      const rawWildcard = (params["*"] ?? "").replace(/^\/+/, "");
      const relPath = rawWildcard || "index.html";
      const candidateAbs = path.resolve(starterDir, relPath);
      if (
        candidateAbs !== starterDir &&
        !candidateAbs.startsWith(`${starterDir}${path.sep}`)
      ) {
        throw new ServiceError(
          "Preview path traversal rejected",
          403,
          "INVALID_PATH",
        );
      }
      if (!fs.existsSync(candidateAbs) || fs.statSync(candidateAbs).isDirectory()) {
        throw new ServiceError(
          `Preview file '${relPath}' not found`,
          404,
          "PREVIEW_FILE_NOT_FOUND",
        );
      }
      const candidateReal = fs.realpathSync(candidateAbs);
      if (
        candidateReal !== starterDir &&
        !candidateReal.startsWith(`${starterDir}${path.sep}`)
      ) {
        throw new ServiceError(
          "Preview symlink escape rejected",
          403,
          "INVALID_PATH",
        );
      }

      const ext = path.extname(candidateReal).toLowerCase();
      applySandboxSecurityHeaders(reply, req);
      reply.header(
        "Content-Type",
        PREVIEW_MIME_BY_EXT[ext] ?? "application/octet-stream",
      );
      reply.header("Cache-Control", "no-store");
      return reply.send(fs.createReadStream(candidateReal));
    };

    sandboxApp.get(
      "/sandbox/projects/:projectId/preview",
      async (req, reply) => {
        const { projectId } = req.params as { projectId: string };
        const prefix = `/sandbox/projects/${encodeURIComponent(projectId)}/preview/`;
        return reply.redirect(buildRedirectTarget(req, prefix), 302);
      },
    );
    sandboxApp.get(
      "/sandbox/projects/:projectId/preview/",
      serveProjectLivePreview,
    );
    sandboxApp.get(
      "/sandbox/projects/:projectId/preview/*",
      serveProjectLivePreview,
    );
  });
}
