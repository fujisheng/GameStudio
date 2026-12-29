import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  MarkAllInboxReadInputSchema,
  SetInboxItemReadStateInputSchema,
} from "@gamestudio/protocol";
import { TERMINAL_RUN_STATUSES } from "../../services/task-service.js";
import {
  assertUserPermission,
  filterVisibleByProject,
  requireUserSession,
  validateInput,
  type AppContext,
} from "../middleware.js";

const ResolveBlockerBodySchema = z.object({
  resolutionNote: z.string().default(""),
  resolvedByMemberId: z.string().min(1).optional(),
});

const DecideGateBodySchema = z.object({
  decision: z.enum(["approved", "changes_requested", "rejected"]),
  comment: z.string().optional(),
  responsePayload: z.record(z.unknown()).nullable().optional(),
});

const ReplyMessageBodySchema = z.object({
  replyMd: z.string().min(1),
  artifactIds: z.array(z.string().min(1)).default([]),
  memberId: z.string().min(1).optional(),
});

/** 注册跨项目制作人全局收件箱（卡点解决、双向闸门裁决与真人问答回复）路由 */
export async function registerInboxRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): Promise<void> {
  const userGuard = requireUserSession(ctx);

  const extractProjectId = (query: unknown): string | undefined => {
    const raw = (query as { projectId?: unknown } | undefined)?.projectId;
    return typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
  };

  app.get("/api/inbox", { preHandler: userGuard }, async (req) => {
    const projectId = extractProjectId(req.query);
    assertUserPermission(ctx, req.authUser!, "view", projectId);
    return {
      blockers: filterVisibleByProject(
        ctx,
        req.authUser!,
        ctx.blockerService.listGlobalOpenBlockers(projectId),
        (b) => b.projectId,
      ),
      gates: filterVisibleByProject(
        ctx,
        req.authUser!,
        ctx.gateService.listGlobalPendingGates(projectId),
        (g) => g.projectId,
      ),
    };
  });

  app.get("/api/inbox/read-state", { preHandler: userGuard }, async (req) => {
    const user = req.authUser!;
    return {
      readState: ctx.inboxReadStateService?.getReadState(user.id) ?? {
        watermarkByScope: {},
        itemOverrides: {},
      },
    };
  });

  app.post("/api/inbox/mark-all-read", { preHandler: userGuard }, async (req) => {
    const body = validateInput(
      MarkAllInboxReadInputSchema,
      req.body ?? {},
      "INVALID_MARK_ALL_INBOX_READ_INPUT",
    );
    const user = req.authUser!;
    if (body.projectId) {
      assertUserPermission(ctx, user, "view", body.projectId);
    }
    const memberId =
      ctx.memberIdentityService.resolveMemberIdForUser(
        user,
        ctx.producerMemberId,
      ) ?? "";

    const watermarkResult = ctx.inboxReadStateService?.markAllRead(
      user.id,
      body.projectId,
      body.upToTs,
    );
    const updatedDeliveriesCount = ctx.orgMessageBus.markAllDeliveriesRead(
      memberId,
      user.id,
      body.projectId,
    );
    if (updatedDeliveriesCount === 0) {
      ctx.emitInboxUpdatedForUser?.(user.id);
    }

    return {
      ok: true,
      updatedDeliveriesCount,
      scopeKey: watermarkResult?.scopeKey ?? body.projectId ?? "*",
      readAllBeforeTs: watermarkResult?.readAllBeforeTs ?? body.upToTs ?? Date.now(),
      clearedUnreadOverrides: watermarkResult?.clearedUnreadOverrides ?? 0,
      readState: watermarkResult?.readState ?? {
        watermarkByScope: {},
        itemOverrides: {},
      },
    };
  });

  app.post(
    "/api/inbox/items/:itemKey/read-state",
    { preHandler: userGuard },
    async (req) => {
      const { itemKey } = req.params as { itemKey: string };
      const body = validateInput(
        SetInboxItemReadStateInputSchema,
        req.body ?? {},
        "INVALID_INBOX_ITEM_READ_STATE_INPUT",
      );
      const user = req.authUser!;
      if (body.projectId) {
        assertUserPermission(ctx, user, "view", body.projectId);
      }
      const result = ctx.inboxReadStateService?.setItemReadState(
        user.id,
        itemKey,
        body.state,
        body.projectId ?? null,
      );
      ctx.emitInboxUpdatedForUser?.(user.id);
      return {
        ok: true,
        itemKey: result?.itemKey ?? itemKey,
        state: result?.state ?? body.state,
        updatedAt: result?.updatedAt ?? Date.now(),
        readState: result?.readState ?? {
          watermarkByScope: {},
          itemOverrides: {},
        },
      };
    },
  );

  app.get("/api/blockers", { preHandler: userGuard }, async (req) => {
    const projectId = extractProjectId(req.query);
    assertUserPermission(ctx, req.authUser!, "view", projectId);
    return {
      blockers: filterVisibleByProject(
        ctx,
        req.authUser!,
        ctx.blockerService.listGlobalOpenBlockers(projectId),
        (b) => b.projectId,
      ),
    };
  });

  app.post(
    "/api/blockers/:id/resolve",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      const body = validateInput(
        ResolveBlockerBodySchema,
        req.body ?? {},
        "INVALID_RESOLVE_BLOCKER_INPUT",
      );
      const ts = Date.now();
      const preBlocker = ctx.blockerService.getBlockerById(id);
      assertUserPermission(
        ctx,
        req.authUser!,
        "review_approve",
        preBlocker?.projectId,
      );
      const preRunId =
        preBlocker?.runId ??
        (preBlocker ? ctx.taskService.getTaskById(preBlocker.taskId)?.activeRunId ?? null : null);
      const preRunStatus = preRunId
        ? (ctx.taskService.getRunById(preRunId)?.status ?? null)
        : null;

      const result = ctx.blockerService.resolveBlocker(
        id,
        body.resolvedByMemberId ??
          ctx.memberIdentityService.resolveMemberIdForUser(
            req.authUser,
            ctx.producerMemberId,
          ),
        body.resolutionNote,
      );

      ctx.wsHub.broadcastToWeb(result.blocker.projectId, {
        type: "blocker.updated",
        projectId: result.blocker.projectId,
        taskId: result.blocker.taskId,
        blockerId: result.blocker.id,
        status: result.blocker.status,
        category: result.blocker.category,
        ts,
      });
      ctx.wsHub.broadcastTaskUpdated(result.task, ts);

      if (result.shouldResumeRun && result.wakeRunId) {
        const wakeRun = ctx.taskService.requireRunById(result.wakeRunId);
        const { delivered } = ctx.wsHub.deliverWakeupMessage({
          runnerId: wakeRun.runnerId,
          runId: wakeRun.id,
          mode: "queue",
          messageMd: `[STUDIO_BLOCKER_RESOLVED] ${result.blocker.title}\n\n${result.blocker.resolutionNote ?? ""}`,
          payload: {
            kind: "blocker_resolved",
            blockerId: result.blocker.id,
            resolutionNote: result.blocker.resolutionNote,
          },
          fallbackWaitingStatus: preRunStatus,
        });
        if (delivered) {
          ctx.wsHub.broadcastRunUpdated(
            ctx.taskService.requireRunById(wakeRun.id),
            ts,
          );
        }
      } else {
        if (result.task.activeRunId) {
          const restoredRun = ctx.taskService.getRunById(result.task.activeRunId);
          if (restoredRun) {
            ctx.wsHub.broadcastRunUpdated(restoredRun, ts);
          }
        }
        ctx.wsHub.dispatchReadyRuns();
      }

      return {
        blocker: result.blocker,
        task: result.task,
        wakeRunId: result.wakeRunId,
      };
    },
  );

  app.get("/api/gates", { preHandler: userGuard }, async (req) => {
    const projectId = extractProjectId(req.query);
    assertUserPermission(ctx, req.authUser!, "view", projectId);
    return {
      gates: filterVisibleByProject(
        ctx,
        req.authUser!,
        ctx.gateService.listGlobalPendingGates(projectId),
        (g) => g.projectId,
      ),
    };
  });

  app.get("/api/gates/:id", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const gate = ctx.gateService.requireGateById(id);
    assertUserPermission(ctx, req.authUser!, "view", gate.projectId);
    return { gate };
  });

  app.post("/api/gates/:id/decide", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const body = validateInput(
      DecideGateBodySchema,
      req.body,
      "INVALID_GATE_DECISION_INPUT",
    );
    const ts = Date.now();
    const preGate = ctx.gateService.getGateById(id);
    assertUserPermission(
      ctx,
      req.authUser!,
      "review_approve",
      preGate?.projectId,
    );
    const preRunId =
      preGate?.runId ??
      (preGate ? ctx.taskService.getTaskById(preGate.taskId)?.activeRunId ?? null : null);
    const preRunStatus = preRunId
      ? (ctx.taskService.getRunById(preRunId)?.status ?? null)
      : null;

    const result = ctx.gateService.decideGate(
      id,
      body.decision,
      body.comment,
      body.responsePayload ?? null,
    );

    ctx.wsHub.broadcastToWeb(result.gate.projectId, {
      type: "gate.updated",
      projectId: result.gate.projectId,
      taskId: result.gate.taskId,
      gateId: result.gate.id,
      status: result.gate.status,
      ts,
    });
    ctx.wsHub.broadcastTaskUpdated(result.task, ts);

    if (preRunId) {
      const decidedRun = ctx.taskService.getRunById(preRunId);
      if (decidedRun && TERMINAL_RUN_STATUSES.has(decidedRun.status)) {
        await ctx.transcriptCoalescer.flushRun(preRunId);
        ctx.wsHub.evictTerminalRun(preRunId);
        ctx.wsHub.sendToRunner(decidedRun.runnerId, {
          type: "run.cancel",
          runId: preRunId,
          reason: `Gate decided: ${result.gate.status}`,
        });
        ctx.wsHub.broadcastRunUpdated(decidedRun, ts);
      }
    }

    if (result.wakeRunId) {
      const wakeRun = ctx.taskService.requireRunById(result.wakeRunId);
      const payloadSummary = result.responsePayload
        ? `\n\nPayload:\n\`\`\`json\n${JSON.stringify(result.responsePayload)}\n\`\`\``
        : "";
      const { delivered } = ctx.wsHub.deliverWakeupMessage({
        runnerId: wakeRun.runnerId,
        runId: wakeRun.id,
        mode: "queue",
        messageMd: `[STUDIO_GATE_DECISION] Gate '${result.gate.title}' ${result.gate.status}${result.responseComment ? `: ${result.responseComment}` : ""}${payloadSummary}`,
        payload: {
          kind: "gate_decision",
          gateId: result.gate.id,
          decision: result.gate.status,
          comment: result.responseComment,
          responsePayload: result.responsePayload,
        },
        fallbackWaitingStatus: preRunStatus,
      });
      if (delivered) {
        ctx.wsHub.broadcastRunUpdated(
          ctx.taskService.requireRunById(wakeRun.id),
          ts,
        );
      }
    }

    for (const unblockedId of result.unblockedTaskIds) {
      const unblockedTask = ctx.taskService.getTaskById(unblockedId);
      if (unblockedTask) {
        ctx.wsHub.broadcastTaskUpdated(unblockedTask, ts);
      }
    }

    if (result.blocker) {
      ctx.wsHub.broadcastToWeb(result.blocker.projectId, {
        type: "blocker.updated",
        projectId: result.blocker.projectId,
        taskId: result.blocker.taskId,
        blockerId: result.blocker.id,
        status: result.blocker.status,
        category: result.blocker.category,
        ts,
      });
    }

    const finalGateEpicId = result.createdFinalGate?.taskId ?? null;
    for (const epicId of result.rolledUpEpicIds) {
      if (result.finalGateNotifiedByHook && epicId === finalGateEpicId) {
        continue;
      }
      const epicTask = ctx.taskService.getTaskById(epicId);
      if (epicTask) {
        ctx.wsHub.broadcastTaskUpdated(epicTask, ts);
      }
    }

    if (result.createdFinalGate && !result.finalGateNotifiedByHook) {
      ctx.wsHub.broadcastToWeb(result.createdFinalGate.projectId, {
        type: "gate.updated",
        projectId: result.createdFinalGate.projectId,
        taskId: result.createdFinalGate.taskId,
        gateId: result.createdFinalGate.id,
        status: result.createdFinalGate.status,
        ts,
      });
    }

    ctx.wsHub.dispatchReadyRuns();

    return {
      gate: result.gate,
      task: result.task,
      wakeRunId: result.wakeRunId,
      createdFinalGate: result.createdFinalGate,
      blocker: result.blocker,
    };
  });

  app.post(
    "/api/messages/:id/reply",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      const body = validateInput(
        ReplyMessageBodySchema,
        req.body,
        "INVALID_REPLY_INPUT",
      );
      const convRow = ctx.db
        .prepare(
          `SELECT c.project_id
           FROM messages m
           INNER JOIN conversations c ON c.id = m.conversation_id
           WHERE m.id = ? LIMIT 1`,
        )
        .get(id) as { project_id: string } | undefined;
      assertUserPermission(ctx, req.authUser!, "discuss", convRow?.project_id);
      const result = ctx.conversationService.replyMessage(
        {
          memberId:
            body.memberId ??
            ctx.memberIdentityService.resolveMemberIdForUser(
              req.authUser,
              ctx.producerMemberId,
            ),
        },
        {
          messageId: id,
          replyMd: body.replyMd,
          artifactIds: body.artifactIds,
        },
      );

      ctx.wsHub.applyMcpSideEffects(result.sideEffects);
      return {
        replyMessage: result.replyMessage,
        wokeRunId: result.wokeRunId,
      };
    },
  );
}
