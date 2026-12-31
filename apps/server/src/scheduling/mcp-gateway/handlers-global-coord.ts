import {
  DEFAULT_OUTPUT_LANGUAGE,
  FileAccessModeSchema,
  GlobalCoordAddProjectMemberArgsSchema,
  GlobalCoordBootstrapTeamArgsSchema,
  GlobalCoordCreateProjectArgsSchema,
  GlobalCoordGetTicketReportArgsSchema,
  GlobalCoordListCapabilitiesArgsSchema,
  GlobalCoordListMemberTemplatesArgsSchema,
  GlobalCoordReadHistoryArgsSchema,
  GlobalCoordRequestStatusArgsSchema,
  GlobalCoordRetryTicketArgsSchema,
  GlobalCoordUpdateProjectStatusArgsSchema,
  WorkspaceModeV2Schema,
  auditCoordinatorBoundary,
  buildOutputLanguageReminder,
  formatCoordinatorBoundaryRejection,
  type ModelCapabilityId,
  type ProducerUtterance,
} from "@gamestudio/protocol";
import type { GlobalRouteDecisionResult, RouteDecisionItem } from "../types.js";
import {
  GlobalCoordAskUserArgsSchema,
  GlobalCoordGetProjectDigestArgsSchema,
  GlobalCoordListTicketsArgsSchema,
  GlobalCoordNoteArgsSchema,
  GlobalCoordReplyArgsSchema,
  GlobalCoordRouteArgsSchema,
  normalizeGlobalCoordCreateProjectArgs,
  normalizeGlobalCoordRouteArgs,
  stripNullAndBlankOptionalProps,
  stripNullOptionalProps,
} from "./arg-parsers.js";
import type { McpToolHandler } from "./types.js";

export const GLOBAL_COORD_TOOL_HANDLERS: Record<string, McpToolHandler> = {
      "global_coord_list_projects": async (ctx, session, rawArgs) => {
        const projects =
          ctx.callbacks.onGlobalCoordListProjects?.({
            allowedProjectIds: session.allowedProjectIds ?? null,
          }) ?? [];
        return { projects };
      },

      "global_coord_list_tickets": async (ctx, session, rawArgs) => {
        const parsed = GlobalCoordListTicketsArgsSchema.parse(
          stripNullAndBlankOptionalProps(rawArgs, ["projectId", "status"]),
        );
        if (parsed.projectId) {
          ctx.assertProjectAllowed(session, parsed.projectId);
        }
        const all = ctx.deps.engine.listAllTickets({
          allowedProjectIds: session.allowedProjectIds ?? null,
        });
        const filtered = all.filter((t) => {
          if (parsed.projectId && t.projectId !== parsed.projectId) return false;
          if (parsed.status && t.status !== parsed.status) return false;
          return true;
        });
        const isTerminal = (s: string) =>
          s === "merged" || s === "failed" || s === "stopped";
        const active = filtered.filter((t) => !isTerminal(t.status));
        const recentCompletedByProject = new Map<string, typeof filtered>();
        for (const t of filtered) {
          if (!isTerminal(t.status)) continue;
          const bucket = recentCompletedByProject.get(t.projectId) ?? [];
          if (bucket.length < 3) {
            bucket.push(t);
            recentCompletedByProject.set(t.projectId, bucket);
          }
        }
        return {
          activeTickets: active.slice(0, 40).map((t) => ({
            id: t.id,
            projectId: t.projectId,
            title: t.title,
            roleLabel: t.roleLabel,
            status: t.status,
            originScope: t.originScope ?? "project",
            updatedAt: t.updatedAt,
          })),
          recentCompletedTickets: Array.from(
            recentCompletedByProject.values(),
          )
            .flat()
            .map((t) => ({
              id: t.id,
              projectId: t.projectId,
              title: t.title,
              status: t.status,
              endedAt: t.endedAt,
            })),
        };
      },

      "global_coord_get_project_digest": async (ctx, session, rawArgs) => {
        const parsed = GlobalCoordGetProjectDigestArgsSchema.parse(rawArgs);
        ctx.assertProjectAllowed(session, parsed.projectId);
        if (!ctx.callbacks.onGlobalCoordGetProjectDigest) {
          throw new Error("Project digest callback is not configured");
        }
        return ctx.callbacks.onGlobalCoordGetProjectDigest({
          projectId: parsed.projectId,
          allowedProjectIds: session.allowedProjectIds ?? null,
        });
      },

      "global_coord_get_ticket_report": async (ctx, session, rawArgs) => {
        const parsed = GlobalCoordGetTicketReportArgsSchema.parse(rawArgs);
        ctx.assertProjectAllowed(session, parsed.projectId);
        if (!ctx.callbacks.onGlobalCoordGetTicketReport) {
          throw new Error("Global ticket report callback is not configured");
        }
        return ctx.callbacks.onGlobalCoordGetTicketReport(parsed);
      },

      "global_coord_get_studio_health": async (ctx, session, rawArgs) => {
        if (!ctx.callbacks.onGlobalCoordGetStudioHealth) {
          throw new Error("Studio health callback is not configured");
        }
        return ctx.callbacks.onGlobalCoordGetStudioHealth({
          allowedProjectIds: session.allowedProjectIds ?? null,
        });
      },

      "global_coord_list_capabilities": async (ctx, session, rawArgs) => {
        const parsed = GlobalCoordListCapabilitiesArgsSchema.parse(
          stripNullAndBlankOptionalProps(rawArgs, ["projectId", "category"]),
        );
        if (parsed.projectId) {
          ctx.assertProjectAllowed(session, parsed.projectId);
        }
        if (!ctx.callbacks.onGlobalCoordListCapabilities) {
          throw new Error("Capabilities list callback is not configured");
        }
        return ctx.callbacks.onGlobalCoordListCapabilities({
          ...parsed,
          allowedProjectIds: session.allowedProjectIds ?? null,
        });
      },

      "global_coord_read_history": async (ctx, session, rawArgs) => {
        const parsed = GlobalCoordReadHistoryArgsSchema.parse(
          stripNullAndBlankOptionalProps(rawArgs, [
            "beforeMessageId",
            "query",
            "role",
          ]),
        );
        if (!ctx.callbacks.onGlobalCoordReadHistory) {
          throw new Error("Global history reader callback is not configured");
        }
        return ctx.callbacks.onGlobalCoordReadHistory({
          ...parsed,
          allowedProjectIds: session.allowedProjectIds ?? null,
        });
      },

      "global_coord_create_project": async (ctx, session, rawArgs) => {
        if (session.canManageProjects === false) {
          throw new Error("Permission 'project_manage' required to create projects");
        }
        const parsed = GlobalCoordCreateProjectArgsSchema.parse(
          normalizeGlobalCoordCreateProjectArgs(rawArgs),
        );
        const triggerTexts = parsed.triggerId
          ? ctx.callbacks.onGlobalCoordReadProducerContext?.(parsed.triggerId) ?? []
          : [];
        const recentProducerTexts =
          ctx.callbacks.onGlobalCoordReadRecentProducerContext?.(
            parsed.triggerId,
            session.allowedProjectIds ?? null,
          ) ?? [];
        const producerTexts = Array.from(
          new Set(
            [...triggerTexts, ...recentProducerTexts]
              .map((t) => t.trim())
              .filter(Boolean),
          ),
        );
        const ideaAudit = auditCoordinatorBoundary({
          channel: "global_coord_route_mandate",
          text: parsed.idea,
          producerTexts,
        });
        if (!ideaAudit.allowed) {
          throw new Error(formatCoordinatorBoundaryRejection(ideaAudit));
        }
        if (!ctx.callbacks.onGlobalCoordCreateProject) {
          throw new Error("Global project creation callback is not configured");
        }
        const created = await ctx.callbacks.onGlobalCoordCreateProject({
          ...parsed,
          authorUserId: session.authorUserId ?? null,
          allowedProjectIds: session.allowedProjectIds ?? null,
        });
        if (created.created && created.projectId) {
          ctx.grantTokenProjectAccess(session.token, created.projectId);
        }
        return created;
      },

      "global_coord_update_project_status": async (ctx, session, rawArgs) => {
        if (session.canManageProjects === false) {
          throw new Error("Permission 'project_manage' required to update project status");
        }
        const parsed = GlobalCoordUpdateProjectStatusArgsSchema.parse(
          stripNullAndBlankOptionalProps(rawArgs, ["reason"]),
        );
        ctx.assertProjectAllowed(session, parsed.projectId);
        if (!ctx.callbacks.onGlobalCoordUpdateProjectStatus) {
          throw new Error("Global project status callback is not configured");
        }
        return ctx.callbacks.onGlobalCoordUpdateProjectStatus(parsed);
      },

      "global_coord_route": async (ctx, session, rawArgs) => {
        const parsed = GlobalCoordRouteArgsSchema.parse(
          normalizeGlobalCoordRouteArgs(rawArgs),
        );
        const trimmedReply = parsed.replyText?.trim() ?? "";
        if (trimmedReply) {
          const replyAudit = auditCoordinatorBoundary({
            channel: "global_coord_reply",
            text: trimmedReply,
          });
          if (!replyAudit.allowed) {
            throw new Error(formatCoordinatorBoundaryRejection(replyAudit));
          }
        }

        const results: GlobalRouteDecisionResult[] = new Array(parsed.decisions.length);
        const groupIndicesByProject = new Map<string, number[]>();
        for (let i = 0; i < parsed.decisions.length; i++) {
          const item = parsed.decisions[i]!;
          if (item.kind === "ignore") {
            const [res] = ctx.deps.engine.routeBatch(
              item.projectId ?? "__studio_global__",
              [{ kind: "ignore", triggerId: item.triggerId, reason: item.reason }],
              { originScope: "studio_global", originGlobalMessageId: item.triggerId },
            );
            results[i] = { ...(res!), ...(item.projectId ? { projectId: item.projectId } : {}) };
            continue;
          }
          const targetProjectId = item.projectId;
          if (
            session.allowedProjectIds !== undefined &&
            session.allowedProjectIds !== null &&
            !session.allowedProjectIds.has(targetProjectId)
          ) {
            results[i] = {
              kind: item.kind,
              triggerId: item.triggerId,
              projectId: targetProjectId,
              accepted: false,
              refusedReason: `Access denied for project '${targetProjectId}'`,
            };
            continue;
          }
          if (
            ctx.callbacks.onGlobalCoordProjectExists &&
            !ctx.callbacks.onGlobalCoordProjectExists(targetProjectId)
          ) {
            results[i] = {
              kind: item.kind,
              triggerId: item.triggerId,
              projectId: targetProjectId,
              accepted: false,
              refusedReason: `Project '${targetProjectId}' not found`,
            };
            continue;
          }
          if (item.kind === "accept") {
            const check = ctx.callbacks.onValidateDispatchTargetAndTags?.({
              providerId: item.providerId,
              modelId: item.modelId,
              requiredTags: item.requiredTags,
              requiredCapabilities: item.requiredCapabilities,
            });
            if (check && !check.ok) {
              results[i] = {
                kind: "accept",
                triggerId: item.triggerId,
                projectId: targetProjectId,
                accepted: false,
                refusedReason: `${check.code}: ${check.message}`,
              };
              continue;
            }
          }
          const bucket = groupIndicesByProject.get(targetProjectId) ?? [];
          bucket.push(i);
          groupIndicesByProject.set(targetProjectId, bucket);
        }

        // 按项目分组执行以支持同项目同批 localKey + dependsOnKeys DAG 解析
        for (const [targetProjectId, indices] of groupIndicesByProject.entries()) {
          const singleDecisions: RouteDecisionItem[] = [];
          const mergedUtterances: ProducerUtterance[] = [];
          const seenUtterKey = new Set<string>();
          for (const idx of indices) {
            const item = parsed.decisions[idx]!;
            if (item.kind === "ignore") continue;
            const producerUtterances: ProducerUtterance[] = ctx.callbacks
              .onGlobalCoordReadProducerUtterances
              ? ctx.callbacks.onGlobalCoordReadProducerUtterances(item.triggerId)
              : (
                  ctx.callbacks.onGlobalCoordReadProducerContext?.(
                    item.triggerId,
                  ) ?? []
                )
                  .map((t) => t.trim())
                  .filter(Boolean)
                  .map((text) => ({
                    triggerId: item.triggerId,
                    source: "user_message" as const,
                    text,
                  }));
            for (const u of producerUtterances) {
              const uk = `${u.triggerId}::${u.source}::${u.text}`;
              if (!seenUtterKey.has(uk)) {
                seenUtterKey.add(uk);
                mergedUtterances.push(u);
              }
            }
            const singleDecision: RouteDecisionItem =
              item.kind === "accept"
                ? {
                    kind: "accept",
                    triggerId: item.triggerId,
                    title: item.title,
                    mandate: item.mandate,
                    roleLabel: item.roleLabel,
                    taskType: item.taskType,
                    activity: item.activity,
                    difficulty: item.difficulty,
                    requiredCapabilities: (() => {
                      const merged = Array.from(
                        new Set([
                          ...(item.requiredCapabilities ?? []),
                          ...(item.requiredTags ?? []),
                        ]),
                      );
                      return merged.length > 0 ? merged : undefined;
                    })(),
                    workspaceMode: item.workspaceMode,
                    ...(() => {
                      const rawReq = (item as { requestedWorkspaceMode?: unknown })
                        .requestedWorkspaceMode;
                      const parsedReq = WorkspaceModeV2Schema.safeParse(rawReq);
                      return parsedReq.success
                        ? { requestedWorkspaceMode: parsedReq.data }
                        : {};
                    })(),
                    ...(() => {
                      const rawAccess = (item as { accessMode?: unknown }).accessMode;
                      const parsedAccess = FileAccessModeSchema.safeParse(rawAccess);
                      return parsedAccess.success
                        ? { accessMode: parsedAccess.data }
                        : {};
                    })(),
                    ...(() => {
                      const rawReason = (item as { fullCheckoutReason?: unknown })
                        .fullCheckoutReason;
                      return typeof rawReason === "string" && rawReason.trim().length > 0
                        ? { fullCheckoutReason: rawReason.trim() }
                        : {};
                    })(),
                    localKey: item.localKey,
                    dependsOn: item.dependsOn,
                    dependsOnKeys: item.dependsOnKeys,
                    dependencySpec: item.dependencySpec,
                    providerId: item.providerId,
                    modelId: item.modelId,
                    priorityHuman: item.priorityHuman,
                  }
                : item.kind === "update_deps"
                  ? {
                      kind: "update_deps",
                      triggerId: item.triggerId,
                      ticketId: item.ticketId,
                      addDependsOn: item.addDependsOn,
                      removeDependsOn: item.removeDependsOn,
                      detachBarrier: item.detachBarrier,
                      barrier: item.barrier,
                      barrierScope: item.barrierScope,
                      condition: item.condition,
                      onFailure: item.onFailure,
                      reason: item.reason,
                    }
                  : item.kind === "attach"
                    ? {
                        kind: "attach",
                        triggerId: item.triggerId,
                        ticketId: item.ticketId,
                        note: item.note,
                      }
                    : {
                        kind: "stop",
                        triggerId: item.triggerId,
                        ticketId: item.ticketId,
                        reason: item.reason,
                      };
            singleDecisions.push(singleDecision);
          }

          const batchResults = ctx.deps.engine.routeBatch(
            targetProjectId,
            singleDecisions,
            {
              originScope: "studio_global",
              originGlobalMessageId: singleDecisions[0]?.triggerId ?? null,
              producerTexts: mergedUtterances.map((u) => u.text),
              producerUtterances: mergedUtterances,
              ...(trimmedReply ? { replyText: trimmedReply } : {}),
            },
          );
          for (let j = 0; j < indices.length; j++) {
            results[indices[j]!] = {
              ...(batchResults[j]!),
              projectId: targetProjectId,
            };
          }
        }

        const acceptedDecisions = parsed.decisions.filter(
          (_, idx) => results[idx]?.accepted,
        );
        if (acceptedDecisions.length > 0) {
          ctx.callbacks.onGlobalCoordRoute?.({
            decisions: parsed.decisions,
            results,
            ...(trimmedReply ? { replyText: trimmedReply } : {}),
          });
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
                  "所有路由决策均被拒绝，未向制作人发送 replyText。请检查 refusedReason 修正参数（如先调用 global_coord_create_project 新建项目，或用 global_coord_ask_user 确认目标项目）后重试，或改用 global_coord_reply。",
              }
            : {}),
        };
      },

      "global_coord_note": async (ctx, session, rawArgs) => {
        const parsed = GlobalCoordNoteArgsSchema.parse(rawArgs);
        ctx.assertProjectAllowed(session, parsed.projectId);
        const ticket = ctx.deps.engine.getTicket(parsed.ticketId);
        if (!ticket || ticket.projectId !== parsed.projectId) {
          throw new Error(
            `Ticket '${parsed.ticketId}' not found in project '${parsed.projectId}'`,
          );
        }
        const noteAudit = auditCoordinatorBoundary({
          channel: "global_coord_note",
          text: parsed.text,
        });
        if (!noteAudit.allowed) {
          throw new Error(formatCoordinatorBoundaryRejection(noteAudit));
        }
        const input = ctx.deps.engine.addNote(parsed.ticketId, parsed.text);
        return { ok: true, inputId: input.id };
      },

      "global_coord_retry_ticket": async (ctx, session, rawArgs) => {
        const parsed = GlobalCoordRetryTicketArgsSchema.parse(rawArgs);
        ctx.assertProjectAllowed(session, parsed.projectId);
        const ticket = ctx.deps.engine.getTicket(parsed.ticketId);
        if (!ticket || ticket.projectId !== parsed.projectId) {
          throw new Error(
            `Ticket '${parsed.ticketId}' not found in project '${parsed.projectId}'`,
          );
        }
        if (!ctx.callbacks.onGlobalCoordRetryTicket) {
          throw new Error("Global retry ticket callback is not configured");
        }
        return ctx.callbacks.onGlobalCoordRetryTicket(parsed);
      },

      "global_coord_request_status": async (ctx, session, rawArgs) => {
        const parsed = GlobalCoordRequestStatusArgsSchema.parse(rawArgs);
        ctx.assertProjectAllowed(session, parsed.projectId);
        const ticket = ctx.deps.engine.getTicket(parsed.ticketId);
        if (!ticket || ticket.projectId !== parsed.projectId) {
          throw new Error(
            `Ticket '${parsed.ticketId}' not found in project '${parsed.projectId}'`,
          );
        }
        if (!ctx.callbacks.onGlobalCoordRequestStatus) {
          throw new Error("Global request status callback is not configured");
        }
        return ctx.callbacks.onGlobalCoordRequestStatus(parsed);
      },

      "global_coord_ask_user": async (ctx, session, rawArgs) => {
        const parsed = GlobalCoordAskUserArgsSchema.parse(
          stripNullAndBlankOptionalProps(rawArgs, ["kind"]),
        );
        const askText = [parsed.question, ...(parsed.options ?? [])].join("\n");
        const askAudit = auditCoordinatorBoundary({
          channel: "global_coord_ask_user",
          text: askText,
        });
        if (!askAudit.allowed) {
          throw new Error(formatCoordinatorBoundaryRejection(askAudit));
        }
        const out = await ctx.callbacks.onGlobalCoordAskUser?.({
          question: parsed.question,
          options: parsed.options ?? [],
          kind: parsed.kind,
          allowedProjectIds: session.allowedProjectIds ?? null,
        });
        return {
          ok: true,
          ...(out ?? {}),
          nextStep: "确认卡已发送给制作人，请立即结束本轮等待回复",
        };
      },

      "global_coord_reply": async (ctx, session, rawArgs) => {
        const parsed = GlobalCoordReplyArgsSchema.parse(rawArgs);
        const replyAudit = auditCoordinatorBoundary({
          channel: "global_coord_reply",
          text: parsed.text,
        });
        if (!replyAudit.allowed) {
          throw new Error(formatCoordinatorBoundaryRejection(replyAudit));
        }
        await ctx.callbacks.onGlobalCoordReply?.({
          text: parsed.text,
        });
        return {
          ok: true,
          nextStep: "回复已送达制作人，请立即结束本轮，无需重复输出多余文本",
        };
      },

      "global_coord_list_member_templates": async (ctx, session, rawArgs) => {
        const parsed = GlobalCoordListMemberTemplatesArgsSchema.parse(
          stripNullAndBlankOptionalProps(rawArgs, ["projectId", "kind", "category"]),
        );
        if (parsed.projectId) {
          ctx.assertProjectAllowed(session, parsed.projectId);
        }
        if (!ctx.callbacks.onGlobalCoordListMemberTemplates) {
          throw new Error("Global member templates callback is not configured");
        }
        return ctx.callbacks.onGlobalCoordListMemberTemplates({
          ...parsed,
          allowedProjectIds: session.allowedProjectIds ?? null,
        });
      },

      "global_coord_add_project_member": async (ctx, session, rawArgs) => {
        if (session.canManageProjects === false) {
          throw new Error("Permission 'project_manage' required to add project members");
        }
        const parsed = GlobalCoordAddProjectMemberArgsSchema.parse(
          stripNullAndBlankOptionalProps(rawArgs, [
            "displayName",
            "title",
            "orgRole",
            "reportsToMemberId",
          ]),
        );
        ctx.assertProjectAllowed(session, parsed.projectId);
        if (
          ctx.callbacks.onGlobalCoordProjectExists &&
          !ctx.callbacks.onGlobalCoordProjectExists(parsed.projectId)
        ) {
          throw new Error(`Project '${parsed.projectId}' not found`);
        }
        if (!ctx.callbacks.onGlobalCoordAddProjectMember) {
          throw new Error("Global add project member callback is not configured");
        }
        return ctx.callbacks.onGlobalCoordAddProjectMember({
          ...parsed,
          authorUserId: session.authorUserId ?? null,
          allowedProjectIds: session.allowedProjectIds ?? null,
        });
      },

      "global_coord_bootstrap_team": async (ctx, session, rawArgs) => {
        if (session.canManageProjects === false) {
          throw new Error("Permission 'project_manage' required to bootstrap project team");
        }
        const parsed = GlobalCoordBootstrapTeamArgsSchema.parse(
          stripNullAndBlankOptionalProps(rawArgs, ["orgTemplateSlug"]),
        );
        ctx.assertProjectAllowed(session, parsed.projectId);
        if (
          ctx.callbacks.onGlobalCoordProjectExists &&
          !ctx.callbacks.onGlobalCoordProjectExists(parsed.projectId)
        ) {
          throw new Error(`Project '${parsed.projectId}' not found`);
        }
        if (!ctx.callbacks.onGlobalCoordBootstrapTeam) {
          throw new Error("Global bootstrap team callback is not configured");
        }
        return ctx.callbacks.onGlobalCoordBootstrapTeam({
          ...parsed,
          authorUserId: session.authorUserId ?? null,
          allowedProjectIds: session.allowedProjectIds ?? null,
        });
      },
};
