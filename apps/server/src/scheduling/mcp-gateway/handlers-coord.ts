import {
  DEFAULT_OUTPUT_LANGUAGE,
  auditCoordinatorBoundary,
  buildOutputLanguageReminder,
  formatCoordinatorBoundaryRejection,
  type ModelCapabilityId,
} from "@gamestudio/protocol";
import type { RouteDecisionItem } from "../types.js";
import {
  CoordAskUserArgsSchema,
  CoordNoteArgsSchema,
  CoordReplyArgsSchema,
  CoordRequestStatusArgsSchema,
  CoordRouteArgsSchema,
  normalizeCoordRouteArgs,
} from "./arg-parsers.js";
import type { McpToolHandler } from "./types.js";

export const COORD_TOOL_HANDLERS: Record<string, McpToolHandler> = {
      "coord_list_tickets": async (ctx, session, rawArgs) => {
        const tickets = ctx.deps.engine.listTickets(session.projectId);
        const mergeQueue = ctx.deps.mergeQueue.listProjectQueue(session.projectId);
        return { tickets, mergeQueue };
      },

      "coord_route": async (ctx, session, rawArgs) => {
        const parsed = CoordRouteArgsSchema.parse(normalizeCoordRouteArgs(rawArgs));
        const trimmedReply = parsed.replyText?.trim() ?? "";
        if (trimmedReply) {
          const replyAudit = auditCoordinatorBoundary({
            channel: "coord_reply",
            text: trimmedReply,
          });
          if (!replyAudit.allowed) {
            throw new Error(formatCoordinatorBoundaryRejection(replyAudit));
          }
        }
        const mergeRequiredCaps = (
          caps?: ReadonlyArray<ModelCapabilityId>,
          tags?: ReadonlyArray<ModelCapabilityId>,
        ): ModelCapabilityId[] | undefined => {
          const merged = Array.from(new Set([...(caps ?? []), ...(tags ?? [])]));
          return merged.length > 0 ? merged : undefined;
        };
        const results: Array<{
          kind: RouteDecisionItem["kind"];
          triggerId: string;
          accepted: boolean;
          ticketId?: string;
          reason?: string;
          refusedReason?: string;
        }> = new Array(parsed.decisions.length);
        const validDecisions: RouteDecisionItem[] = [];
        const validIndices: number[] = [];
        for (let i = 0; i < parsed.decisions.length; i++) {
          const d = parsed.decisions[i]!;
          if (d.kind === "accept") {
            const check = ctx.callbacks.onValidateDispatchTargetAndTags?.({
              providerId: d.providerId,
              modelId: d.modelId,
              requiredTags: d.requiredTags,
              requiredCapabilities: d.requiredCapabilities,
            });
            if (check && !check.ok) {
              results[i] = {
                kind: "accept",
                triggerId: d.triggerId,
                accepted: false,
                refusedReason: `${check.code}: ${check.message}`,
              };
              continue;
            }
            const mergedCaps = mergeRequiredCaps(d.requiredCapabilities, d.requiredTags);
            const { requiredTags: _tags, workspaceMode: rawWsMode, ...rest } = d;
            const mappedV2 =
              rawWsMode &&
              rawWsMode !== "isolated_worktree" &&
              rawWsMode !== "serial_shared"
                ? rawWsMode
                : null;
            const legacyWsMode =
              rawWsMode === "shared_readonly"
                ? "serial_shared"
                : rawWsMode === "sparse_worktree" ||
                    rawWsMode === "adaptive_worktree" ||
                    rawWsMode === "full_worktree"
                  ? "isolated_worktree"
                  : rawWsMode;
            validDecisions.push({
              ...rest,
              ...(legacyWsMode ? { workspaceMode: legacyWsMode } : {}),
              ...(mappedV2 ? { requestedWorkspaceMode: mappedV2 } : {}),
              ...(d.accessMode ? { accessMode: d.accessMode } : {}),
              ...(d.fullCheckoutReason ? { fullCheckoutReason: d.fullCheckoutReason } : {}),
              ...(mergedCaps ? { requiredCapabilities: mergedCaps } : {}),
            } as RouteDecisionItem);
            validIndices.push(i);
          } else {
            validDecisions.push(d as RouteDecisionItem);
            validIndices.push(i);
          }
        }
        if (validDecisions.length > 0) {
          const batchResults = ctx.deps.engine.routeBatch(
            session.projectId,
            validDecisions,
            trimmedReply ? { replyText: trimmedReply } : undefined,
          );
          for (let j = 0; j < validIndices.length; j++) {
            results[validIndices[j]!] = batchResults[j]!;
          }
        }
        const acceptedDecisions = validDecisions.filter(
          (_, j) => results[validIndices[j]!]?.accepted,
        );
        if (acceptedDecisions.length > 0) {
          ctx.callbacks.onCoordRoute?.({
            projectId: session.projectId,
            decisions: acceptedDecisions,
          });
          if (trimmedReply) {
            await ctx.callbacks.onCoordReply?.({
              projectId: session.projectId,
              text: trimmedReply,
            });
          }
          return {
            results,
            ...(trimmedReply
              ? {
                  replied: true,
                  nextStep: "回复已送达制作人，请立即结束本轮，无需重复输出多余文本",
                }
              : {}),
          };
        }
        return {
          results,
          allRejected: true,
          ...(trimmedReply
            ? {
                replied: false,
                nextStep:
                  "所有路由决策均被拒绝，未向制作人发送 replyText。请根据 refusedReason 修正参数后重试，或改用 coord_reply / coord_ask_user。",
              }
            : {}),
        };
      },

      "coord_note": async (ctx, session, rawArgs) => {
        const parsed = CoordNoteArgsSchema.parse(rawArgs);
        const noteAudit = auditCoordinatorBoundary({
          channel: "coord_note",
          text: parsed.text,
        });
        if (!noteAudit.allowed) {
          throw new Error(formatCoordinatorBoundaryRejection(noteAudit));
        }
        const input = ctx.deps.engine.addNote(parsed.ticketId, parsed.text);
        return { ok: true, inputId: input.id };
      },

      "coord_ask_user": async (ctx, session, rawArgs) => {
        const parsed = CoordAskUserArgsSchema.parse(rawArgs);
        const askText = [parsed.question, ...(parsed.options ?? [])].join("\n");
        const askAudit = auditCoordinatorBoundary({
          channel: "coord_ask_user",
          text: askText,
        });
        if (!askAudit.allowed) {
          throw new Error(formatCoordinatorBoundaryRejection(askAudit));
        }
        const out = await ctx.callbacks.onCoordAskUser?.({
          projectId: session.projectId,
          question: parsed.question,
          options: parsed.options ?? [],
        });
        return {
          ok: true,
          ...(out ?? {}),
          nextStep: "确认卡已发送给制作人，请立即结束本轮等待回复",
        };
      },

      "coord_request_status": async (ctx, session, rawArgs) => {
        const parsed = CoordRequestStatusArgsSchema.parse(rawArgs);
        const ticket = ctx.deps.engine.getTicket(parsed.ticketId);
        if (!ticket || ticket.projectId !== session.projectId) {
          throw new Error(`Ticket '${parsed.ticketId}' not found`);
        }
        const res = await ctx.callbacks.onCoordRequestStatus?.({
          projectId: session.projectId,
          ticketId: parsed.ticketId,
        });
        return res ?? { asked: false, detail: `Ticket status is '${ticket.status}'` };
      },

      "coord_reply": async (ctx, session, rawArgs) => {
        const parsed = CoordReplyArgsSchema.parse(rawArgs);
        const replyAudit = auditCoordinatorBoundary({
          channel: "coord_reply",
          text: parsed.text,
        });
        if (!replyAudit.allowed) {
          throw new Error(formatCoordinatorBoundaryRejection(replyAudit));
        }
        await ctx.callbacks.onCoordReply?.({
          projectId: session.projectId,
          text: parsed.text,
        });
        return {
          ok: true,
          nextStep: "回复已送达制作人，请立即结束本轮，无需重复输出多余文本",
        };
      },
};
