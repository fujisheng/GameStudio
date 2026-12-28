import {
  DEFAULT_OUTPUT_LANGUAGE,
  buildOutputLanguageReminder,
} from "@gamestudio/protocol";
import type { SchedulingEngine } from "../scheduling-engine.js";
import {
  ExplorerAskUserArgsSchema,
  ExplorerReplyArgsSchema,
  ExplorerUpdatePlanArgsSchema,
  IntegratorEscalateArgsSchema,
  IntegratorResolvedArgsSchema,
  WorkerConsultPeerArgsSchema,
  WorkerDelegateStageArgsSchema,
  WorkerHandbackArgsSchema,
  WorkerReadContextArgsSchema,
  WorkerReadSessionArgsSchema,
  WorkerRequestReviewArgsSchema,
  WorkerSearchSessionArgsSchema,
  parseWorkerReportArgs,
  parseWorkerRequestMergeArgs,
  stripNullOptionalProps,
} from "./arg-parsers.js";
import type { McpToolHandler, ScopedMcpTokenRecord } from "./types.js";

export function assertProjectAllowed(
  session: ScopedMcpTokenRecord,
  projectId: string,
): void {
  if (
    session.allowedProjectIds !== undefined &&
    session.allowedProjectIds !== null &&
    !session.allowedProjectIds.has(projectId)
  ) {
    throw new Error(`Access denied for project '${projectId}'`);
  }
}

export function assertLiveWorkerTicket(
  engine: SchedulingEngine,
  session: ScopedMcpTokenRecord,
): string {
  const ticketId = session.ticketId;
  if (!ticketId) {
    throw new Error(`Session role '${session.role}' missing bound ticketId`);
  }
  const ticket = engine.getTicket(ticketId);
  if (!ticket) {
    throw new Error(`Ticket '${ticketId}' not found`);
  }
  if (
    ticket.endedAt != null ||
    ticket.status === "merged" ||
    ticket.status === "stopped"
  ) {
    throw new Error(`Ticket '${ticketId}' has ended; write tools are revoked`);
  }
  return ticketId;
}

export function consumePendingInputsGuard(
  engine: SchedulingEngine,
  ticketId: string,
) {
  const pending = engine.listPendingInputs(ticketId);
  if (pending.length === 0) return null;
  engine.markInputsDelivered(
    ticketId,
    pending.map((i) => i.id),
  );
  return {
    ok: false,
    reason: "PENDING_INPUTS_REQUIRE_HANDLING",
    message:
      "结单前发现新的追单/补充说明（已随本响应下发并标记已读）。请先处理或评估这些追加输入，完成后再次调用结单工具。",
    pendingInputs: pending.map((i) => ({
      id: i.id,
      triggerId: i.triggerId,
      kind: i.kind,
      fromHuman: i.fromHuman,
      text: i.text,
    })),
  };
}

export const WORKER_TOOL_HANDLERS: Record<string, McpToolHandler> = {
      "worker_read_context": async (ctx, session, rawArgs) => {
        const ticketId = session.ticketId;
        if (!ticketId) throw new Error("Missing ticketId");
        const parsed = WorkerReadContextArgsSchema.parse(
          stripNullOptionalProps(rawArgs),
        );
        const ticket = ctx.deps.engine.getTicket(ticketId);
        if (!ticket) throw new Error(`Ticket '${ticketId}' not found`);
        const allInputs = ctx.deps.engine.listInputs(ticketId);
        const offset = parsed.offset ?? 0;
        const limit = parsed.limit ?? 20;
        const inputs = allInputs.slice(offset, offset + limit);
        const outputLanguage =
          ctx.deps.getOutputLanguage?.() ?? DEFAULT_OUTPUT_LANGUAGE;
        return {
          ticket: {
            id: ticket.id,
            title: ticket.title,
            mandate: ticket.mandate,
            producerVerbatim: ticket.producerVerbatim ?? null,
            coordinatorSummary: ticket.coordinatorSummary ?? null,
            mandateFidelity: ticket.mandateFidelity ?? null,
            roleLabel: ticket.roleLabel,
            status: ticket.status,
            workspaceMode: ticket.workspaceMode,
            worktreePath: ticket.worktreePath,
            branchName: ticket.branchName,
            targetBranch: ticket.targetBranch,
          },
          inputs,
          totalInputs: allInputs.length,
          outputLanguage,
          outputLanguageInstruction: buildOutputLanguageReminder(outputLanguage),
        };
      },

      "worker_check_inputs": async (ctx, session, rawArgs) => {
        const ticketId = ctx.assertLiveWorkerTicket(session);
        const pending = ctx.deps.engine.listPendingInputs(ticketId);
        if (pending.length > 0) {
          ctx.deps.engine.markInputsDelivered(
            ticketId,
            pending.map((i) => i.id),
          );
          ctx.callbacks.onWorkerInputsRead?.({
            projectId: session.projectId,
            ticketId,
            triggerIds: pending.map((i) => i.triggerId),
          });
        }
        const outputLanguage =
          ctx.deps.getOutputLanguage?.() ?? DEFAULT_OUTPUT_LANGUAGE;
        return {
          inputs: pending.map((i) => ({
            id: i.id,
            triggerId: i.triggerId,
            kind: i.kind,
            fromHuman: i.fromHuman,
            text: i.text,
            createdAt: i.createdAt,
          })),
          outputLanguage,
          outputLanguageInstruction: buildOutputLanguageReminder(outputLanguage),
        };
      },

      "worker_report": async (ctx, session, rawArgs) => {
        const ticketId = ctx.assertLiveWorkerTicket(session);
        const parsed = parseWorkerReportArgs(rawArgs);
        if (parsed.state === "ready") {
          const blockedByPending = ctx.consumePendingInputsGuard(ticketId);
          if (blockedByPending) return blockedByPending;
        }
        const updated = ctx.deps.engine.workerReport(ticketId, {
          state: parsed.state,
          summary: parsed.summary,
          humanAction: parsed.humanAction,
          deliverables: parsed.deliverables,
          ...(parsed.taskReport ? { taskReport: parsed.taskReport } : {}),
        });
        await ctx.callbacks.onWorkerReport?.({
          projectId: session.projectId,
          ticketId,
          state: parsed.state,
          summary: parsed.summary,
          humanAction: parsed.humanAction,
          ...(parsed.taskReport ? { taskReport: parsed.taskReport } : {}),
        });
        return { ok: true, ticketStatus: updated.status };
      },

      "worker_handback": async (ctx, session, rawArgs) => {
        const ticketId = ctx.assertLiveWorkerTicket(session);
        const parsed = WorkerHandbackArgsSchema.parse(rawArgs);
        const res = ctx.deps.engine.workerHandback(
          ticketId,
          parsed.triggerId,
          parsed.reason,
        );
        ctx.callbacks.onWorkerHandback?.({
          projectId: session.projectId,
          ticketId,
          triggerId: parsed.triggerId,
          reason: parsed.reason,
        });
        return res;
      },

      "worker_request_merge": async (ctx, session, rawArgs) => {
        const ticketId = ctx.assertLiveWorkerTicket(session);
        const parsed = parseWorkerRequestMergeArgs(rawArgs);
        const blockedByPending = ctx.consumePendingInputsGuard(ticketId);
        if (blockedByPending) return blockedByPending;
        const prevTicket = ctx.deps.engine.getTicket(ticketId);
        const wasAlreadyMergeHandoff =
          prevTicket?.status === "ready_to_merge" ||
          prevTicket?.status === "merging" ||
          prevTicket?.status === "merge_blocked";
        const updated = ctx.deps.engine.workerReport(ticketId, {
          state: "ready",
          summary: parsed.summary,
          verificationEvidence: parsed.verificationEvidence,
          ...(parsed.taskReport ? { taskReport: parsed.taskReport } : {}),
        });
        if (updated.status === "ready_to_merge" && !wasAlreadyMergeHandoff) {
          ctx.deps.mergeQueue.enqueueMerge(ticketId);
        }
        if (!wasAlreadyMergeHandoff) {
          await ctx.callbacks.onWorkerRequestMerge?.({
            projectId: session.projectId,
            ticketId,
            summary: parsed.summary,
            verificationEvidence: parsed.verificationEvidence,
            ...(parsed.taskReport ? { taskReport: parsed.taskReport } : {}),
          });
        }
        return { ok: true, ticketStatus: updated.status };
      },

      "integrator_report_resolved": async (ctx, session, rawArgs) => {
        const ticketId = ctx.assertLiveWorkerTicket(session);
        const parsed = IntegratorResolvedArgsSchema.parse(rawArgs);
        ctx.callbacks.onIntegratorResolved?.({
          projectId: session.projectId,
          ticketId,
          summary: parsed.summary,
          ...(parsed.conflictCategory ? { conflictCategory: parsed.conflictCategory } : {}),
        });
        return { ok: true };
      },

      "integrator_escalate": async (ctx, session, rawArgs) => {
        const ticketId = ctx.assertLiveWorkerTicket(session);
        const parsed = IntegratorEscalateArgsSchema.parse(rawArgs);
        ctx.callbacks.onIntegratorEscalate?.({
          projectId: session.projectId,
          ticketId,
          reason: parsed.reason,
          ...(parsed.conflictType ? { conflictType: parsed.conflictType } : {}),
          ...(parsed.functionalConflictPoints
            ? { functionalConflictPoints: parsed.functionalConflictPoints }
            : {}),
          ...(parsed.attemptedSteps ? { attemptedSteps: parsed.attemptedSteps } : {}),
          ...(parsed.recommendedAction
            ? { recommendedAction: parsed.recommendedAction }
            : {}),
        });
        return { ok: true };
      },

      "worker_read_session": async (ctx, session, rawArgs) => {
        const ticketId = session.ticketId;
        if (!ticketId) {
          throw new Error(`Session role '${session.role}' missing bound ticketId`);
        }
        const parsed = WorkerReadSessionArgsSchema.parse(
          stripNullOptionalProps(rawArgs),
        );
        if (!ctx.deps.streamStore) {
          return { entries: [], hasMore: false, nextAfterSeq: 0, totalCount: 0 };
        }
        return ctx.deps.streamStore.readSessionWindow(ticketId, {
          afterSeq: parsed.afterSeq,
          limit: parsed.limit,
          scope: parsed.scope,
        });
      },

      "worker_search_session": async (ctx, session, rawArgs) => {
        const ticketId = session.ticketId;
        if (!ticketId) {
          throw new Error(`Session role '${session.role}' missing bound ticketId`);
        }
        const parsed = WorkerSearchSessionArgsSchema.parse(
          stripNullOptionalProps(rawArgs),
        );
        if (!ctx.deps.streamStore) {
          return { hits: [] };
        }
        const hits = ctx.deps.streamStore.searchSessionEntries(ticketId, {
          query: parsed.query,
          scope: parsed.scope,
          limit: parsed.limit,
        });
        return { hits };
      },

      "worker_consult_peer": async (ctx, session, rawArgs) => {
        const ticketId = ctx.assertLiveWorkerTicket(session);
        const parsed = WorkerConsultPeerArgsSchema.parse(
          stripNullOptionalProps(rawArgs),
        );
        const check = ctx.callbacks.onValidateDispatchTargetAndTags?.({
          providerId: parsed.targetProviderId,
          modelId: parsed.targetModelId,
          requiredTags: parsed.requiredTags,
          requiredCapabilities: parsed.requiredCapabilities,
        });
        if (check && !check.ok) {
          throw new Error(`${check.code}: ${check.message}`);
        }
        if (!ctx.callbacks.onWorkerConsultPeer) {
          throw new Error("Cross-CLI consultation is not configured");
        }
        const { requiredTags, requiredCapabilities, ...rest } = parsed;
        const mergedCaps = Array.from(
          new Set([...(requiredCapabilities ?? []), ...(requiredTags ?? [])]),
        );
        return ctx.callbacks.onWorkerConsultPeer({
          projectId: session.projectId,
          ticketId,
          assignmentId: session.assignmentId,
          ...rest,
          ...(mergedCaps.length > 0 ? { requiredCapabilities: mergedCaps } : {}),
        });
      },

      "worker_request_review": async (ctx, session, rawArgs) => {
        const ticketId = ctx.assertLiveWorkerTicket(session);
        const parsed = WorkerRequestReviewArgsSchema.parse(
          stripNullOptionalProps(rawArgs),
        );
        const check = ctx.callbacks.onValidateDispatchTargetAndTags?.({
          providerId: parsed.targetProviderId,
          modelId: parsed.targetModelId,
          requiredTags: parsed.requiredTags,
          requiredCapabilities: parsed.requiredCapabilities,
        });
        if (check && !check.ok) {
          throw new Error(`${check.code}: ${check.message}`);
        }
        if (!ctx.callbacks.onWorkerRequestReview) {
          throw new Error("Cross-CLI blind review is not configured");
        }
        const { requiredTags, requiredCapabilities, ...rest } = parsed;
        const mergedCaps = Array.from(
          new Set([...(requiredCapabilities ?? []), ...(requiredTags ?? [])]),
        );
        return ctx.callbacks.onWorkerRequestReview({
          projectId: session.projectId,
          ticketId,
          assignmentId: session.assignmentId,
          ...rest,
          ...(mergedCaps.length > 0 ? { requiredCapabilities: mergedCaps } : {}),
        });
      },

      "worker_delegate_stage": async (ctx, session, rawArgs) => {
        const ticketId = ctx.assertLiveWorkerTicket(session);
        const parsed = WorkerDelegateStageArgsSchema.parse(
          stripNullOptionalProps(rawArgs),
        );
        const check = ctx.callbacks.onValidateDispatchTargetAndTags?.({
          providerId: parsed.targetProviderId,
          modelId: parsed.targetModelId,
          requiredTags: parsed.requiredTags,
          requiredCapabilities: parsed.requiredCapabilities,
        });
        if (check && !check.ok) {
          throw new Error(`${check.code}: ${check.message}`);
        }
        const blockedByPending = ctx.consumePendingInputsGuard(ticketId);
        if (blockedByPending) return blockedByPending;
        if (!ctx.callbacks.onWorkerDelegateStage) {
          throw new Error("Cross-CLI stage delegation is not configured");
        }
        const { requiredTags, requiredCapabilities, ...rest } = parsed;
        const mergedCaps = Array.from(
          new Set([...(requiredCapabilities ?? []), ...(requiredTags ?? [])]),
        );
        const out = await ctx.callbacks.onWorkerDelegateStage({
          projectId: session.projectId,
          ticketId,
          assignmentId: session.assignmentId,
          ...rest,
          ...(mergedCaps.length > 0 ? { requiredCapabilities: mergedCaps } : {}),
        });
        return {
          ok: true,
          delegated: true,
          message:
            "已安全交棒给下一阶段专业执行器，请立即结束本轮输出且不要再继续修改工作区文件。",
          ...out,
        };
      },

      "explorer_update_plan": async (ctx, session, rawArgs) => {
        const parsed = ExplorerUpdatePlanArgsSchema.parse(rawArgs);
        if (!ctx.callbacks.onExplorerUpdatePlan) {
          throw new Error("Explorer plan handler is not configured");
        }
        return ctx.callbacks.onExplorerUpdatePlan({
          projectId: session.projectId,
          ...parsed,
        });
      },

      "explorer_ask_user": async (ctx, session, rawArgs) => {
        const parsed = ExplorerAskUserArgsSchema.parse(rawArgs);
        if (!ctx.callbacks.onExplorerAskUser) {
          throw new Error("Explorer ask_user handler is not configured");
        }
        const out = await ctx.callbacks.onExplorerAskUser({
          projectId: session.projectId,
          planId: parsed.planId,
          question: parsed.question,
          options: parsed.options ?? [],
        });
        return { ok: true, ...out };
      },

      "explorer_reply": async (ctx, session, rawArgs) => {
        const parsed = ExplorerReplyArgsSchema.parse(rawArgs);
        if (!ctx.callbacks.onExplorerReply) {
          throw new Error("Explorer reply handler is not configured");
        }
        await ctx.callbacks.onExplorerReply({
          projectId: session.projectId,
          text: parsed.text,
        });
        return { ok: true };
      },
};
