import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  ArchiveBoardItemSchema,
  BatchCleanupBoardItemsSchema,
  ForceReleaseDependenciesRequestSchema,
  GetWorkerLogsQuerySchema,
  ManualHandoffRequestSchema,
  RestoreBoardItemsSchema,
  SendWorkerMessageSchema,
  UpdateTicketDependenciesRequestSchema,
  WorkspaceModeV2Schema,
} from "@gamestudio/protocol";
import { ServiceError } from "../../../services/json-helpers.js";
import {
  assertProjectVisible,
  assertUserPermission,
  requireUserSession,
  validateInput,
  type AppContext,
} from "../../middleware.js";

/** 注册调度工单、合并队列、依赖控制、Worker 实时干预与看板归档路由 */
export function registerSchedulingWorkersRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): void {
  const userGuard = requireUserSession(ctx);

  app.get(
    "/api/projects/:projectId/scheduling/tickets",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return ctx.schedulingOrchestrator.listProjectTicketsAndMerges(projectId);
    },
  );

  app.post(
    "/api/projects/:projectId/scheduling/tickets/:ticketId/merge/approve",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, ticketId } = req.params as {
        projectId: string;
        ticketId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const mergeItem = await ctx.schedulingOrchestrator.approveTicketMerge(
        projectId,
        ticketId,
      );
      return { mergeItem };
    },
  );

  app.post(
    "/api/projects/:projectId/scheduling/tickets/:ticketId/merge/discard",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, ticketId } = req.params as {
        projectId: string;
        ticketId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const mergeItem = await ctx.schedulingOrchestrator.discardTicketMerge(
        projectId,
        ticketId,
      );
      return { mergeItem };
    },
  );

  app.post(
    "/api/projects/:projectId/scheduling/tickets/:ticketId/merge/reconcile-external",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, ticketId } = req.params as {
        projectId: string;
        ticketId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(
        z.object({ forceManualConfirm: z.boolean().optional() }).default({}),
        req.body ?? {},
      );
      return ctx.schedulingOrchestrator.reconcileExternalMergedTicket(
        projectId,
        ticketId,
        { forceManualConfirm: body.forceManualConfirm ?? true },
      );
    },
  );

  app.post(
    "/api/projects/:projectId/scheduling/workspace/checkpoint",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(
        z.object({ message: z.string().trim().max(240).optional() }).default({}),
        req.body ?? {},
      );
      const checkpoint = await ctx.schedulingOrchestrator.checkpointDirtyWorkspace(
        projectId,
        body.message,
      );
      return { checkpoint };
    },
  );

  app.post(
    "/api/projects/:projectId/scheduling/tickets/:ticketId/retry",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, ticketId } = req.params as {
        projectId: string;
        ticketId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const ticket = await ctx.schedulingOrchestrator.retryTicket(
        projectId,
        ticketId,
      );
      return { ticket };
    },
  );

  app.post(
    "/api/projects/:projectId/scheduling/tickets/:ticketId/resume-recovery",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, ticketId } = req.params as {
        projectId: string;
        ticketId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(
        z.object({
          mode: z.enum(["auth_recovered", "retry_now", "upgrade_workspace"]),
          targetWorkspaceMode: WorkspaceModeV2Schema.optional(),
        }),
        req.body ?? {},
      );
      const result = await ctx.schedulingOrchestrator.resumeTicketRecovery(
        projectId,
        ticketId,
        {
          mode: body.mode,
          targetWorkspaceMode: body.targetWorkspaceMode,
          actorUserId: req.authUser!.id,
        },
      );
      if (!result.ok) {
        return reply.status(result.statusCode).send({
          ok: false,
          error: result.summary,
          ticketId: result.ticketId,
          errorCategory: result.errorCategory,
          recoveryHint: result.recoveryHint,
          summary: result.summary,
        });
      }
      return {
        ok: true,
        ticketId: result.ticketId,
        phase: result.phase,
        telemetry: result.telemetry,
        ticket: result.ticket,
      };
    },
  );

  app.get(
    "/api/projects/:projectId/scheduling/tickets/:ticketId/interactions",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, ticketId } = req.params as {
        projectId: string;
        ticketId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const t = ctx.schedulingOrchestrator
        .listProjectTicketsAndMerges(projectId)
        .tickets.find((x) => x.id === ticketId);
      if (!t) {
        throw new ServiceError(`Ticket '${ticketId}' not found`, 404, "TICKET_NOT_FOUND");
      }
      return {
        interactions: ctx.schedulingOrchestrator.listTicketInteractions(ticketId),
      };
    },
  );

  app.patch(
    "/api/projects/:projectId/scheduling/tickets/:ticketId/dependencies",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, ticketId } = req.params as {
        projectId: string;
        ticketId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(
        UpdateTicketDependenciesRequestSchema,
        req.body ?? {},
      );
      const ticket = ctx.schedulingOrchestrator.updateTicketDependencies(
        projectId,
        ticketId,
        body,
      );
      return { ticket };
    },
  );

  app.post(
    "/api/projects/:projectId/scheduling/tickets/:ticketId/dependencies/force-release",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, ticketId } = req.params as {
        projectId: string;
        ticketId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(
        ForceReleaseDependenciesRequestSchema,
        req.body ?? {},
      );
      const ticket = ctx.schedulingOrchestrator.forceReleaseTicketDependencies(
        projectId,
        ticketId,
        body,
      );
      return { ticket };
    },
  );

  app.post(
    "/api/projects/:projectId/scheduling/tickets/:ticketId/handoff",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, ticketId } = req.params as {
        projectId: string;
        ticketId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(ManualHandoffRequestSchema, req.body);
      const res = await ctx.schedulingOrchestrator.manualHandoffTicket(
        projectId,
        ticketId,
        body,
      );
      return {
        ticket: res.ticket,
        switchMode: res.switchMode,
        sessionPreserved: res.sessionPreserved,
      };
    },
  );

  app.get(
    "/api/projects/:projectId/dispatch/workers/:jobId/logs",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, jobId } = req.params as {
        projectId: string;
        jobId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = validateInput(GetWorkerLogsQuerySchema, req.query ?? {});
      return ctx.dispatcherService.getWorkerLogs(
        projectId,
        jobId,
        query.limit,
        query.assignmentId,
      );
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/workers/:jobId/steer",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, jobId } = req.params as {
        projectId: string;
        jobId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(SendWorkerMessageSchema, req.body);
      return ctx.dispatcherService.sendWorkerMessage(
        projectId,
        jobId,
        body.message,
        body.interrupt ?? false,
        body.quotes ?? [],
        body.attachmentIds ?? [],
      );
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/workers/:jobId/messages",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, jobId } = req.params as {
        projectId: string;
        jobId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(SendWorkerMessageSchema, req.body);
      return ctx.dispatcherService.sendWorkerMessage(
        projectId,
        jobId,
        body.message,
        body.interrupt ?? false,
        body.quotes ?? [],
        body.attachmentIds ?? [],
      );
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/workers/:jobId/stop",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, jobId } = req.params as {
        projectId: string;
        jobId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const job = await ctx.dispatcherService.stopWorker(projectId, jobId);
      return { job };
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/workers/:jobId/retry",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, jobId } = req.params as {
        projectId: string;
        jobId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const job = await ctx.dispatcherService.retryWorkerJob(projectId, jobId);
      return { job };
    },
  );

  app.delete(
    "/api/projects/:projectId/dispatch/workers/:jobId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, jobId } = req.params as {
        projectId: string;
        jobId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const rawQuery = (req.query ?? {}) as Record<string, unknown>;
      const rawBody =
        req.body && typeof req.body === "object"
          ? (req.body as Record<string, unknown>)
          : {};
      const pickNonEmpty = (val: unknown): unknown =>
        typeof val === "string" && val.trim() === "" ? undefined : val;
      const parsed = validateInput(ArchiveBoardItemSchema, {
        mode: pickNonEmpty(rawBody.mode) ?? pickNonEmpty(rawQuery.mode),
        reason: pickNonEmpty(rawBody.reason) ?? pickNonEmpty(rawQuery.reason),
      });
      return ctx.dispatcherService.archiveOrDeleteWorkerJob(
        projectId,
        jobId,
        parsed,
      );
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/workers/:jobId/restore",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, jobId } = req.params as {
        projectId: string;
        jobId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      return ctx.dispatcherService.restoreWorkerJob(projectId, jobId);
    },
  );

  app.get(
    "/api/projects/:projectId/dispatch/board/archived",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return ctx.dispatcherService.listArchivedBoardItems(
        projectId,
        ctx.taskService,
        ctx.workItemService,
      );
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/board/cleanup",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(BatchCleanupBoardItemsSchema, req.body);
      return ctx.dispatcherService.batchCleanupBoardItems(
        projectId,
        body,
        ctx.taskService,
        ctx.workItemService,
      );
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/board/restore",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(RestoreBoardItemsSchema, req.body);
      return ctx.dispatcherService.batchRestoreBoardItems(
        projectId,
        body,
        ctx.taskService,
        ctx.workItemService,
      );
    },
  );
}
