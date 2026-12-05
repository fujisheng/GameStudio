import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { signTaskToken } from "../../auth/tokens.js";
import {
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

function buildFreshRunToken(ctx: AppContext, runId: string, nowMs: number): string {
  const run = ctx.taskService.requireRunById(runId);
  const effective = ctx.memberService.resolveEffectiveMemberConfig(
    run.projectId,
    run.memberId,
  );
  return signTaskToken(
    {
      projectId: run.projectId,
      taskId: run.taskId,
      runId: run.id,
      memberId: run.memberId,
      roleProfileId: effective.roleProfileId,
      exp: Math.floor(nowMs / 1000) + ctx.config.taskTokenTtlSec,
    },
    ctx.config.tokenSecret,
  );
}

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
    return {
      blockers: ctx.blockerService.listGlobalOpenBlockers(projectId),
      gates: ctx.gateService.listGlobalPendingGates(projectId),
    };
  });

  app.get("/api/blockers", { preHandler: userGuard }, async (req) => {
    const projectId = extractProjectId(req.query);
    return {
      blockers: ctx.blockerService.listGlobalOpenBlockers(projectId),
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
      const result = ctx.blockerService.resolveBlocker(
        id,
        body.resolvedByMemberId ?? ctx.producerMemberId,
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
        const taskToken = buildFreshRunToken(ctx, wakeRun.id, ts);
        ctx.wsHub.deliverOrQueueRunMessage(wakeRun.runnerId, {
          type: "run.message",
          runId: wakeRun.id,
          mode: "queue",
          messageMd: `[STUDIO_BLOCKER_RESOLVED] ${result.blocker.title}\n\n${result.blocker.resolutionNote ?? ""}`,
          externalSessionId: wakeRun.externalSessionId,
          taskToken,
          payload: {
            kind: "blocker_resolved",
            blockerId: result.blocker.id,
            resolutionNote: result.blocker.resolutionNote,
          },
        });
        ctx.wsHub.broadcastRunUpdated(wakeRun, ts);
      } else {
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
    return {
      gates: ctx.gateService.listGlobalPendingGates(projectId),
    };
  });

  app.get("/api/gates/:id", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    return {
      gate: ctx.gateService.requireGateById(id),
    };
  });

  app.post("/api/gates/:id/decide", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const body = validateInput(
      DecideGateBodySchema,
      req.body,
      "INVALID_GATE_DECISION_INPUT",
    );
    const ts = Date.now();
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

    if (result.wakeRunId) {
      const wakeRun = ctx.taskService.requireRunById(result.wakeRunId);
      const taskToken = buildFreshRunToken(ctx, wakeRun.id, ts);
      const payloadSummary = result.responsePayload
        ? `\n\nPayload:\n\`\`\`json\n${JSON.stringify(result.responsePayload)}\n\`\`\``
        : "";
      ctx.wsHub.deliverOrQueueRunMessage(wakeRun.runnerId, {
        type: "run.message",
        runId: wakeRun.id,
        mode: "queue",
        messageMd: `[STUDIO_GATE_DECISION] Gate '${result.gate.title}' ${result.gate.status}${result.responseComment ? `: ${result.responseComment}` : ""}${payloadSummary}`,
        externalSessionId: wakeRun.externalSessionId,
        taskToken,
        payload: {
          kind: "gate_decision",
          gateId: result.gate.id,
          decision: result.gate.status,
          comment: result.responseComment,
          responsePayload: result.responsePayload,
        },
      });
      ctx.wsHub.broadcastRunUpdated(wakeRun, ts);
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

    if (result.createdFinalGate) {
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
      const result = ctx.conversationService.replyMessage(
        { memberId: body.memberId ?? ctx.producerMemberId },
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
