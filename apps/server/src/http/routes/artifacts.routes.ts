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

function resolveProjectStarterWebDir(
  ctx: AppContext,
  project: Project,
): string | null {
  const raw =
    typeof project.settings?.starterWebDir === "string"
      ? project.settings.starterWebDir.trim()
      : "";
  if (!raw) {
    return null;
  }
  const gamesRootAbs = path.resolve(ctx.config.dataDir, "games");
  if (!fs.existsSync(gamesRootAbs) || !fs.existsSync(raw)) {
    return null;
  }
  const gamesReal = fs.realpathSync(gamesRootAbs);
  const starterReal = fs.realpathSync(raw);
  if (
    starterReal !== gamesReal &&
    !starterReal.startsWith(`${gamesReal}${path.sep}`)
  ) {
    return null;
  }
  if (!fs.existsSync(path.join(starterReal, "index.html"))) {
    return null;
  }
  return starterReal;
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
        const artifactRootAbs = path.resolve(
          ctx.artifactService.artifactsDir,
          artifact.projectId,
          artifact.taskId,
          artifact.id,
        );
        fs.rmSync(artifactRootAbs, { recursive: true, force: true });
        const thumbAbs = path.resolve(
          ctx.artifactService.artifactsDir,
          artifact.projectId,
          artifact.taskId,
          `${artifact.id}.thumb.webp`,
        );
        fs.rmSync(thumbAbs, { force: true });
        ctx.db.prepare("DELETE FROM artifacts WHERE id = ?").run(artifact.id);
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
            baseArtifactDir = path.resolve(
              ctx.artifactService.artifactsDir,
              savedArtifact.projectId,
              savedArtifact.taskId,
              savedArtifact.id,
            );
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
          ? `/sandbox/projects/${encodeURIComponent(id)}/preview`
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
      serveProjectLivePreview,
    );
    sandboxApp.get(
      "/sandbox/projects/:projectId/preview/*",
      serveProjectLivePreview,
    );
  });
}
