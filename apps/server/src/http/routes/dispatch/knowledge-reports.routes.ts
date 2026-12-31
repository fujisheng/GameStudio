import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  ConvertReportAnnotationsInputSchema,
  CreateReportAnnotationInputSchema,
  GetKnowledgeRawQuerySchema,
  GetProjectKnowledgeQuerySchema,
  GetTaskReportDiffRawQuerySchema,
  GetTaskReportFileDiffQuerySchema,
  ListReportAnnotationsQuerySchema,
  ListTaskReportsQuerySchema,
  SaveKnowledgeFileSchema,
  UpdateKnowledgeAdmissionSchema,
  UpdateKnowledgeStatusSchema,
  UpdateReportAnnotationInputSchema,
  UpsertTaskReportSchema,
} from "@gamestudio/protocol";
import { ServiceError } from "../../../services/json-helpers.js";
import {
  assertProjectVisible,
  assertUserPermission,
  requireUserSession,
  validateInput,
  type AppContext,
} from "../../middleware.js";
import { sendRangeAwareFile } from "../../range-stream.js";

const PutKnowledgeFileSchema = z.object({
  path: z.string().trim().min(1).max(400),
  content: z.string(),
});

const DeleteKnowledgeFileQuerySchema = z.object({
  path: z.string().trim().min(1).max(400).optional(),
});

const DeleteKnowledgeFileBodySchema = z
  .object({
    path: z.string().trim().min(1).max(400).optional(),
  })
  .optional();

/** 注册项目知识库（Wiki/账本）、任务报告、Diff 预览与报告批注转任务路由 */
export function registerKnowledgeReportsRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): void {
  const userGuard = requireUserSession(ctx);

  app.get(
    "/api/projects/:projectId/knowledge",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const rawQuery = (req.query ?? {}) as Record<string, unknown>;
      const hasQuery = Object.keys(rawQuery).length > 0;
      if (!hasQuery) {
        return ctx.dispatcherService.getProjectKnowledge(projectId);
      }
      const query = validateInput(GetProjectKnowledgeQuerySchema, rawQuery);
      const includeArchived =
        query.includeArchived === undefined
          ? undefined
          : query.includeArchived === true ||
            query.includeArchived === "true" ||
            query.includeArchived === "1";
      return ctx.dispatcherService.getProjectKnowledge(projectId, {
        category: query.category,
        status: query.status,
        kind: query.kind,
        source: query.source,
        admission: query.admission,
        docType: query.docType,
        sort: query.sort,
        q: query.q,
        includeArchived,
      });
    },
  );

  app.get(
    "/api/projects/:projectId/knowledge/file",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = (req.query ?? {}) as { path?: string };
      return ctx.dispatcherService.getProjectKnowledgeFile(
        projectId,
        typeof query.path === "string" ? query.path : "",
      );
    },
  );

  app.get(
    "/api/projects/:projectId/knowledge/raw",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = validateInput(
        GetKnowledgeRawQuerySchema,
        req.query ?? {},
      );
      const resolved = ctx.dispatcherService.getProjectKnowledgeRawFile(
        projectId,
        query.path ?? "",
      );
      const forceDownload =
        resolved.isDownloadAttachment ||
        query.download === "1" ||
        query.download === "true";
      let contentDisposition: string | undefined;
      if (forceDownload) {
        const safeAsciiName = resolved.fileName.replace(/[^\x20-\x7e]|["\\]/g, "_");
        const encodedName = encodeURIComponent(resolved.fileName);
        contentDisposition = `attachment; filename="${safeAsciiName}"; filename*=UTF-8''${encodedName}`;
      }
      return sendRangeAwareFile(req, reply, {
        absPath: resolved.absPath,
        mimeType: resolved.mimeType,
        sizeBytes: resolved.sizeBytes,
        cacheControl: "private, max-age=300",
        contentDisposition,
      });
    },
  );

  app.post(
    "/api/projects/:projectId/knowledge/file",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(SaveKnowledgeFileSchema, req.body);
      const saved = ctx.dispatcherService.saveProjectKnowledgeFile(
        projectId,
        body,
      );
      return reply.status(201).send(saved);
    },
  );

  app.put(
    "/api/projects/:projectId/knowledge/file",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(PutKnowledgeFileSchema, req.body);
      return ctx.dispatcherService.updateProjectKnowledgeFile(
        projectId,
        body.path,
        body.content,
      );
    },
  );

  app.delete(
    "/api/projects/:projectId/knowledge/file",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const query = validateInput(DeleteKnowledgeFileQuerySchema, req.query ?? {});
      const body = validateInput(DeleteKnowledgeFileBodySchema, req.body);
      const rawPath = query.path ?? body?.path ?? "";
      if (!rawPath) {
        throw new ServiceError("请提供要删除的文档路径", 400, "INVALID_KNOWLEDGE_PATH");
      }
      return ctx.dispatcherService.deleteProjectKnowledgeFile(projectId, rawPath);
    },
  );

  app.get(
    "/api/projects/:projectId/knowledge/ledgers",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return ctx.dispatcherService.getProjectLedgers(projectId);
    },
  );

  app.post(
    "/api/projects/:projectId/knowledge/ledgers/refresh",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      return ctx.dispatcherService.refreshProjectLedgers(projectId);
    },
  );

  app.patch(
    "/api/projects/:projectId/knowledge/status",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(UpdateKnowledgeStatusSchema, req.body);
      return ctx.dispatcherService.updateKnowledgeDocStatus(
        projectId,
        body.path,
        body.status,
        body.supersededBy,
      );
    },
  );

  app.patch(
    "/api/projects/:projectId/knowledge/admission",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(UpdateKnowledgeAdmissionSchema, req.body);
      return ctx.dispatcherService.updateKnowledgeDocAdmission(
        projectId,
        body.path,
        body.admitted,
        body.docType,
      );
    },
  );

  app.get(
    "/api/projects/:projectId/task-reports",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = validateInput(ListTaskReportsQuerySchema, req.query ?? {});
      return ctx.dispatcherService.listProjectTaskReports(projectId, query);
    },
  );

  app.get(
    "/api/projects/:projectId/task-reports/:taskId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, taskId } = req.params as {
        projectId: string;
        taskId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return ctx.dispatcherService.getProjectTaskReport(projectId, taskId);
    },
  );

  app.get(
    "/api/projects/:projectId/task-reports/:taskId/media/:filename",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, taskId, filename } = req.params as {
        projectId: string;
        taskId: string;
        filename: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const resolved = ctx.dispatcherService.getProjectTaskReportMediaFile(
        projectId,
        taskId,
        filename,
      );
      reply.header("X-Content-Type-Options", "nosniff");
      reply.header("Content-Security-Policy", "sandbox; default-src 'none'");
      return sendRangeAwareFile(req, reply, {
        absPath: resolved.absPath,
        mimeType: resolved.mimeType,
        sizeBytes: resolved.sizeBytes,
        cacheControl: "private, max-age=86400, immutable",
      });
    },
  );

  app.put(
    "/api/projects/:projectId/task-reports/:taskId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, taskId } = req.params as {
        projectId: string;
        taskId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(UpsertTaskReportSchema, req.body);
      return ctx.dispatcherService.upsertProjectTaskReport(
        projectId,
        taskId,
        body,
      );
    },
  );

  app.get(
    "/api/projects/:projectId/task-reports/:taskId/diff-files",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, taskId } = req.params as {
        projectId: string;
        taskId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return ctx.dispatcherService.getProjectTaskReportDiffFiles(
        projectId,
        taskId,
      );
    },
  );

  app.get(
    "/api/projects/:projectId/task-reports/:taskId/diff",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, taskId } = req.params as {
        projectId: string;
        taskId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = validateInput(GetTaskReportFileDiffQuerySchema, req.query ?? {});
      return ctx.dispatcherService.getProjectTaskReportFileDiff(
        projectId,
        taskId,
        query,
      );
    },
  );

  app.get(
    "/api/projects/:projectId/task-reports/:taskId/diff-raw",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, taskId } = req.params as {
        projectId: string;
        taskId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = validateInput(GetTaskReportDiffRawQuerySchema, req.query ?? {});
      const blob = ctx.dispatcherService.getProjectTaskReportDiffRaw(
        projectId,
        taskId,
        query,
      );
      reply.header("Content-Type", blob.mimeType);
      reply.header("Content-Length", String(blob.sizeBytes));
      reply.header("X-Content-Type-Options", "nosniff");
      reply.header("Content-Security-Policy", "sandbox; default-src 'none'");
      reply.header("Cache-Control", "private, max-age=300");
      return reply.send(blob.buffer);
    },
  );

  app.get(
    "/api/projects/:projectId/report-annotations/counts",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return ctx.dispatcherService.getProjectReportAnnotationCounts(projectId);
    },
  );

  app.get(
    "/api/projects/:projectId/report-annotations",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = validateInput(ListReportAnnotationsQuerySchema, req.query ?? {});
      return ctx.dispatcherService.listReportAnnotations(projectId, query);
    },
  );

  app.post(
    "/api/projects/:projectId/report-annotations",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(CreateReportAnnotationInputSchema, req.body);
      const res = ctx.dispatcherService.createReportAnnotation(
        projectId,
        body,
        req.authUser?.username,
      );
      return reply.status(201).send(res);
    },
  );

  app.post(
    "/api/projects/:projectId/report-annotations/convert",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(ConvertReportAnnotationsInputSchema, req.body);
      const res = ctx.dispatcherService.convertReportAnnotationsToTasks(
        projectId,
        body,
      );
      return reply.status(202).send(res);
    },
  );

  app.patch(
    "/api/projects/:projectId/report-annotations/:annotationId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, annotationId } = req.params as {
        projectId: string;
        annotationId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(UpdateReportAnnotationInputSchema, req.body);
      return ctx.dispatcherService.updateReportAnnotation(
        projectId,
        annotationId,
        body,
      );
    },
  );

  app.delete(
    "/api/projects/:projectId/report-annotations/:annotationId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, annotationId } = req.params as {
        projectId: string;
        annotationId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      return ctx.dispatcherService.deleteReportAnnotation(
        projectId,
        annotationId,
      );
    },
  );
}
