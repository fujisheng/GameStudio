import {
  OrgMessageTypeSchema,
  auditCoordinatorBoundary,
  formatCoordinatorBoundaryRejection,
  getAllowedGsorgToolNames,
  type BotTurnActionRecord,
  type OrgProjectPermission,
  type ReadScopeTier,
} from "@gamestudio/protocol";
import { ServiceError } from "../services/json-helpers.js";
import type { MemberOrgAclService } from "./member-org-acl.js";
import type { MemberProfileService } from "./member-profile-service.js";
import type { MemberReadContextGateway } from "./member-read-context-gateway.js";
import type { MemoryFreshnessService } from "./memory-freshness-service.js";
import type { OrgGraphService } from "./org-graph-service.js";
import type { OrgGuardrailService } from "./org-guardrail-service.js";
import type { OrgMessageBus } from "./org-message-bus.js";
import type { WorkItemService } from "./work-item-service.js";

export interface GsorgToolCallContext {
  projectId: string;
  memberId: string;
  botTurnId: string;
  onBehalfOfMemberId?: string | null;
  onBehalfOfUserId?: string | null;
  readScopeTier: ReadScopeTier;
  triggerThreadId?: string | null;
  triggerMessageId?: string | null;
  triggerIsPrivateDm?: boolean;
  hopCount: number;
  callIndex: number;
  onActionRecorded?: (record: BotTurnActionRecord) => void;
  onContextRefRead?: (kind: string, id: string, label?: string) => void;
}

export interface GsorgDispatchBridge {
  createDirectTicketForWorkItem: (input: {
    projectId: string;
    itemId: string;
    title: string;
    mandate: string;
    roleLabel?: string;
    taskType?: string;
    providerId?: string;
    modelId?: string | null;
    ownerMemberId: string;
  }) => { ticketId: string };
  stopTicket?: (ticketId: string, reason?: string) => Promise<void> | void;
  retryTicket?: (ticketId: string) => Promise<void> | void;
  createExplorePlan?: (input: {
    projectId: string;
    goal: string;
    ownerMemberId: string;
  }) => { planId: string } | Promise<{ planId: string }>;
}

const READ_ONLY_AUTONOMY_ALLOWED_TASK_TYPES = new Set([
  "qa_verify",
  "review",
  "docs_research",
  "playtest",
  "audit",
]);

function summarizeForAudit(val: unknown): string {
  try {
    const s = typeof val === "string" ? val : JSON.stringify(val ?? {});
    return s.length > 260 ? s.slice(0, 260) + "…" : s;
  } catch {
    return String(val ?? "").slice(0, 260);
  }
}

/**
 * Single executor backing all `gsorg` coordination/read-only/memory tools for BOTH
 * real ACP bot MCP sessions and deterministic BotDriver simulations.
 */
export class GsorgToolExecutor {
  constructor(
    private readonly readGateway: MemberReadContextGateway,
    private readonly memberOrgAclService: MemberOrgAclService,
    private readonly memberProfileService: MemberProfileService,
    private readonly orgGraphService: OrgGraphService,
    private readonly orgGuardrailService: OrgGuardrailService,
    private readonly orgMessageBus: OrgMessageBus,
    private readonly workItemService: WorkItemService,
    _memoryFreshnessService: MemoryFreshnessService,
    private readonly dispatchBridge: GsorgDispatchBridge,
  ) {}

  private assertPermission(
    ctx: GsorgToolCallContext,
    permission: OrgProjectPermission,
    toolName: string,
  ): void {
    try {
      this.memberOrgAclService.assertMemberOrgPermission(
        ctx.projectId,
        ctx.memberId,
        permission,
        {
          onBehalfOfMemberId: ctx.onBehalfOfMemberId,
          onBehalfOfUserId: ctx.onBehalfOfUserId,
        },
      );
    } catch (err) {
      if (err instanceof ServiceError && err.code === "CONFUSED_DEPUTY_DENIED") {
        this.orgGuardrailService.recordEvent({
          projectId: ctx.projectId,
          memberId: ctx.memberId,
          turnId: ctx.botTurnId,
          threadId: ctx.triggerThreadId ?? null,
          messageId: ctx.triggerMessageId ?? null,
          guardrailCode: "confused_deputy_denied",
          severity: "critical",
          summary: `混淆代理拦截：${toolName} 所需权限 '${permission}' 被请求者权限交集拒绝`,
          detail: {
            toolName,
            permission,
            onBehalfOfMemberId: ctx.onBehalfOfMemberId ?? null,
            onBehalfOfUserId: ctx.onBehalfOfUserId ?? null,
          },
        });
      }
      throw err;
    }
  }

  private assertBoundary(
    channel: "org_send" | "org_item_description" | "org_ask_human" | "org_route_ticket_mandate",
    text: string,
  ): void {
    if (!text.trim()) return;
    const audit = auditCoordinatorBoundary({ channel, text });
    if (!audit.allowed) {
      throw new ServiceError(
        formatCoordinatorBoundaryRejection(audit),
        400,
        "COORDINATOR_BOUNDARY_VIOLATION",
      );
    }
  }

  async execute(
    ctx: GsorgToolCallContext,
    toolName: string,
    rawArgs: Record<string, unknown>,
  ): Promise<unknown> {
    const startMs = Date.now();
    const allowed = new Set(getAllowedGsorgToolNames(ctx.readScopeTier));
    try {
      if (!allowed.has(toolName)) {
        throw new ServiceError(
          `Tool '${toolName}' is not allowed for read scope '${ctx.readScopeTier}'`,
          403,
          "READ_SCOPE_DENIED",
        );
      }
      const result = await this.dispatchTool(ctx, toolName, rawArgs);
      ctx.onActionRecorded?.({
        seq: ctx.callIndex,
        toolName,
        argsSummary: summarizeForAudit(rawArgs),
        ok: true,
        resultSummary: summarizeForAudit(result),
        durationMs: Math.max(0, Date.now() - startMs),
        ts: Date.now(),
      });
      return result;
    } catch (err) {
      const code = err instanceof ServiceError ? err.code : "TOOL_ERROR";
      const message = err instanceof Error ? err.message : String(err);
      ctx.onActionRecorded?.({
        seq: ctx.callIndex,
        toolName,
        argsSummary: summarizeForAudit(rawArgs),
        ok: false,
        resultSummary: message.slice(0, 260),
        errorCode: code,
        durationMs: Math.max(0, Date.now() - startMs),
        ts: Date.now(),
      });
      throw err;
    }
  }

  private async dispatchTool(
    ctx: GsorgToolCallContext,
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    switch (toolName) {
      // ===== R0 Read Tools =====
      case "org_members": {
        return { members: this.readGateway.readMembers(ctx.projectId) };
      }
      case "org_item_list": {
        return {
          items: this.readGateway.readWorkItems(ctx.projectId, {
            status: typeof args.status === "string" ? args.status : undefined,
            assigneeMemberId:
              typeof args.assigneeMemberId === "string" ? args.assigneeMemberId : undefined,
          }),
        };
      }
      case "org_item_show": {
        const itemId = String(args.itemId ?? "");
        ctx.onContextRefRead?.("work_item", itemId);
        return this.readGateway.readWorkItemDetail(ctx.projectId, itemId);
      }
      case "org_thread_read": {
        const threadId = String(args.threadId ?? ctx.triggerThreadId ?? "");
        ctx.onContextRefRead?.("org_thread", threadId);
        return this.readGateway.readThreadMessages(ctx.projectId, ctx.memberId, threadId);
      }
      case "org_inbox": {
        return { deliveries: this.readGateway.readInbox(ctx.projectId, ctx.memberId) };
      }
      case "org_ticket_status": {
        const ticketId = typeof args.ticketId === "string" ? args.ticketId : undefined;
        if (ticketId) ctx.onContextRefRead?.("ticket", ticketId);
        return this.readGateway.readTicketStatus(ctx.projectId, ticketId);
      }
      case "org_report_read": {
        const ticketId = String(args.ticketId ?? "");
        ctx.onContextRefRead?.("task_report", ticketId);
        return this.readGateway.readTaskReport(ctx.projectId, ticketId);
      }
      case "org_explore_read": {
        return { plans: this.readGateway.readExplorePlans(ctx.projectId) };
      }

      // ===== R1 Read Tools =====
      case "org_read_doc": {
        const relPath = String(args.path ?? args.relPath ?? "");
        ctx.onContextRefRead?.("project_doc", relPath, relPath);
        return this.readGateway.readProjectDoc(ctx.projectId, ctx.memberId, relPath);
      }
      case "org_read_artifact": {
        const artifactId = String(args.artifactId ?? "");
        ctx.onContextRefRead?.("artifact", artifactId);
        return this.readGateway.readArtifact(ctx.projectId, ctx.memberId, artifactId);
      }

      // ===== R2 Read Tools =====
      case "org_read_diff_summary": {
        const relPath = typeof args.path === "string" ? args.path : undefined;
        const ticketId = typeof args.ticketId === "string" ? args.ticketId : undefined;
        if (relPath) ctx.onContextRefRead?.("file_slice", relPath, relPath);
        return this.readGateway.readDiffSummary(ctx.projectId, ctx.memberId, {
          ticketId,
          relPath,
          startLine: typeof args.startLine === "number" ? args.startLine : undefined,
          endLine: typeof args.endLine === "number" ? args.endLine : undefined,
        });
      }

      // ===== Communication Tools =====
      case "org_send": {
        this.assertPermission(ctx, "message", toolName);
        const msgType = OrgMessageTypeSchema.parse(args.msgType ?? args.type ?? "chat");
        const subject = String(args.subject ?? "");
        const bodyMd = String(args.bodyMd ?? args.body ?? "");
        this.assertBoundary("org_send", `${subject}\n${bodyMd}`);

        const recipientMemberIds = Array.isArray(args.recipientMemberIds)
          ? (args.recipientMemberIds as string[])
          : typeof args.toMemberId === "string"
            ? [args.toMemberId]
            : undefined;

        if (msgType === "assign" && recipientMemberIds && recipientMemberIds.length > 0) {
          this.assertPermission(ctx, "assign", toolName);
          for (const targetId of recipientMemberIds) {
            if (!this.orgGraphService.isSubordinate(ctx.projectId, ctx.memberId, targetId)) {
              throw new ServiceError(
                `只能向自己的下级指派任务；同级请使用 question 或 handoff`,
                403,
                "ORG_ASSIGN_NON_SUBORDINATE",
              );
            }
          }
        }

        const threadId =
          typeof args.threadId === "string" && args.threadId.trim()
            ? args.threadId.trim()
            : ctx.triggerThreadId ??
              this.orgMessageBus.ensureHomeThread(ctx.projectId, ctx.memberId, "协调会话").id;

        const idempotencyKey =
          typeof args.idempotencyKey === "string"
            ? args.idempotencyKey
            : `${ctx.botTurnId}:${ctx.callIndex}:org_send`;

        return this.orgMessageBus.postMessage(
          ctx.projectId,
          threadId,
          {
            msgType,
            subject,
            bodyMd,
            replyToMessageId:
              typeof args.replyToMessageId === "string" ? args.replyToMessageId : undefined,
            workItemId: typeof args.workItemId === "string" ? args.workItemId : undefined,
            recipientMemberIds,
            payload: {
              ...(typeof args.payload === "object" && args.payload ? (args.payload as Record<string, unknown>) : {}),
              botTurnId: ctx.botTurnId,
              triggerHopCount: ctx.hopCount,
            },
            idempotencyKey,
          },
          { memberId: ctx.memberId, isBot: true },
        );
      }
      case "org_reply": {
        this.assertPermission(ctx, "message", toolName);
        const replyToMessageId = String(args.replyToMessageId ?? args.messageId ?? ctx.triggerMessageId ?? "");
        const bodyMd = String(args.bodyMd ?? args.body ?? "");
        this.assertBoundary("org_send", bodyMd);
        const threadId =
          typeof args.threadId === "string" && args.threadId.trim()
            ? args.threadId.trim()
            : ctx.triggerThreadId ??
              this.orgMessageBus.ensureHomeThread(ctx.projectId, ctx.memberId, "协调会话").id;
        return this.orgMessageBus.postMessage(
          ctx.projectId,
          threadId,
          {
            msgType: "answer",
            subject: "",
            bodyMd,
            replyToMessageId: replyToMessageId || undefined,
            payload: { botTurnId: ctx.botTurnId, triggerHopCount: ctx.hopCount },
            idempotencyKey: `${ctx.botTurnId}:${ctx.callIndex}:org_reply`,
          },
          { memberId: ctx.memberId, isBot: true },
        );
      }
      case "org_ask_human": {
        this.assertPermission(ctx, "message", toolName);
        const itemId = String(args.itemId ?? "");
        const question = String(args.question ?? "");
        this.assertBoundary("org_ask_human", question);
        const currentItem = this.workItemService.getWorkItem(ctx.projectId, itemId);
        if (!currentItem) {
          throw new ServiceError(`Work item '${itemId}' not found`, 404, "WORK_ITEM_NOT_FOUND");
        }
        const rawOptions = Array.isArray(args.options)
          ? (args.options as unknown[])
              .filter((o) => (typeof o === "string" && o.trim()) || (o && typeof o === "object"))
          : ["确认继续", "暂缓"];
        const recIdx = typeof args.recommendedIndex === "number" ? args.recommendedIndex : 0;
        const options = rawOptions.map((o, idx) => {
          if (typeof o === "string") {
            return { id: `opt-${idx + 1}`, label: o.trim(), recommended: idx === recIdx };
          }
          const rec = o as { id?: string; label?: string; description?: string; recommended?: boolean };
          return {
            id: rec.id?.trim() || `opt-${idx + 1}`,
            label: rec.label?.trim() || `选项 ${idx + 1}`,
            ...(rec.description ? { description: rec.description } : {}),
            recommended: typeof rec.recommended === "boolean" ? rec.recommended : idx === recIdx,
          };
        });
        const targetHumanId =
          typeof args.targetMemberId === "string"
            ? args.targetMemberId
            : this.orgGraphService.findNearestHumanEscalationTarget(ctx.projectId, ctx.memberId)?.memberId;
        if (!targetHumanId) {
          throw new ServiceError("未找到可升级的人类成员", 400, "NO_HUMAN_TARGET");
        }
        return this.workItemService.askHumanOnWorkItem(
          ctx.projectId,
          itemId,
          {
            expectedVersion:
              typeof args.expectedVersion === "number" ? args.expectedVersion : currentItem.version,
            needsYouMemberId: targetHumanId,
            question,
            options,
            multiSelect: Boolean(args.multiSelect),
          },
          { memberId: ctx.memberId },
        );
      }

      // ===== Work Item Tools =====
      case "org_item_add": {
        this.assertPermission(ctx, "edit_items", toolName);
        const descriptionMd = String(args.descriptionMd ?? "");
        this.assertBoundary("org_item_description", descriptionMd);
        const created = this.workItemService.createWorkItem(
          ctx.projectId,
          {
            title: String(args.title ?? ""),
            descriptionMd,
            doneMeans: String(args.doneMeans ?? ""),
            itemType: typeof args.itemType === "string" ? args.itemType : "task",
            priority: typeof args.priority === "string" ? args.priority : "p2",
            parentItemId: typeof args.parentItemId === "string" ? args.parentItemId : undefined,
            ownerMemberId: ctx.memberId,
            assigneeMemberId:
              typeof args.assigneeMemberId === "string" ? args.assigneeMemberId : undefined,
          },
          { memberId: ctx.memberId },
        );
        return { item: created };
      }
      case "org_item_set": {
        this.assertPermission(ctx, "edit_items", toolName);
        const itemId = String(args.itemId ?? "");
        const expectedVersion = Number(args.expectedVersion ?? 1);
        if (typeof args.descriptionMd === "string") {
          this.assertBoundary("org_item_description", args.descriptionMd);
        }
        if (typeof args.status === "string") {
          return {
            item: this.workItemService.transitionWorkItem(
              ctx.projectId,
              itemId,
              {
                expectedVersion,
                toStatus: args.status as
                  | "planned"
                  | "in_progress"
                  | "waiting"
                  | "needs_you"
                  | "blocked"
                  | "done"
                  | "canceled",
                waitingNote: typeof args.waitingNote === "string" ? args.waitingNote : undefined,
                blockedReason:
                  typeof args.blockedReason === "string" ? args.blockedReason : undefined,
                reason: typeof args.reason === "string" ? args.reason : undefined,
              },
              { memberId: ctx.memberId },
            ),
          };
        }
        return {
          item: this.workItemService.updateWorkItem(
            ctx.projectId,
            itemId,
            {
              expectedVersion,
              title: typeof args.title === "string" ? args.title : undefined,
              descriptionMd:
                typeof args.descriptionMd === "string" ? args.descriptionMd : undefined,
              doneMeans: typeof args.doneMeans === "string" ? args.doneMeans : undefined,
              progressPct: typeof args.progressPct === "number" ? args.progressPct : undefined,
            },
            { memberId: ctx.memberId },
          ),
        };
      }
      case "org_item_comment": {
        this.assertPermission(ctx, "message", toolName);
        const itemId = String(args.itemId ?? "");
        const bodyMd = String(args.bodyMd ?? "");
        this.assertBoundary("org_send", bodyMd);
        return {
          event: this.workItemService.addComment(
            ctx.projectId,
            itemId,
            bodyMd,
            { memberId: ctx.memberId },
          ),
        };
      }
      case "org_item_link": {
        this.assertPermission(ctx, "edit_items", toolName);
        return {
          link: this.workItemService.addLink(
            ctx.projectId,
            String(args.itemId ?? ""),
            String(args.kind ?? "url") as "ticket" | "explore_plan" | "message" | "artifact" | "task_report" | "url" | "effect" | "thread",
            String(args.ref ?? ""),
            {},
            { memberId: ctx.memberId },
          ),
        };
      }
      case "org_item_done": {
        this.assertPermission(ctx, "edit_items", toolName);
        return {
          item: this.workItemService.transitionWorkItem(
            ctx.projectId,
            String(args.itemId ?? ""),
            {
              expectedVersion: Number(args.expectedVersion ?? 1),
              toStatus: "done",
              force: Boolean(args.force),
              reason: typeof args.reason === "string" ? args.reason : undefined,
            },
            { memberId: ctx.memberId },
          ),
        };
      }
      case "org_item_cancel": {
        this.assertPermission(ctx, "edit_items", toolName);
        return {
          item: this.workItemService.transitionWorkItem(
            ctx.projectId,
            String(args.itemId ?? ""),
            {
              expectedVersion: Number(args.expectedVersion ?? 1),
              toStatus: "canceled",
              reason: String(args.reason ?? "canceled by bot"),
            },
            { memberId: ctx.memberId },
          ),
        };
      }

      // ===== CLI Execution Dispatch Tools =====
      case "org_route_ticket": {
        this.assertPermission(ctx, "dispatch", toolName);
        const itemId = String(args.itemId ?? "");
        const title = String(args.title ?? "");
        const mandate = String(args.mandate ?? "");
        const taskType = typeof args.taskType === "string" ? args.taskType : undefined;
        this.assertBoundary("org_route_ticket_mandate", mandate);

        const profile = this.memberProfileService.getBotProfile(ctx.memberId);
        if (profile?.autonomy === "read_only") {
          const tt = (taskType ?? "").toLowerCase();
          if (!READ_ONLY_AUTONOMY_ALLOWED_TASK_TYPES.has(tt)) {
            throw new ServiceError(
              "read_only 自治级别仅允许派发只读/盲审/QA 验证工单",
              403,
              "BOT_READ_ONLY_DISPATCH_DENIED",
            );
          }
        }

        const cb = this.orgGuardrailService.checkTicketFailureCircuitBreaker(
          ctx.projectId,
          itemId,
        );
        if (cb.tripped) {
          this.orgGuardrailService.recordEvent({
            projectId: ctx.projectId,
            memberId: ctx.memberId,
            turnId: ctx.botTurnId,
            workItemId: itemId,
            guardrailCode: "ticket_circuit_breaker",
            severity: "critical",
            summary: `同指纹失败达 ${cb.count} 次，已熔断自动派单`,
            detail: cb,
          });
          throw new ServiceError(
            `工单同指纹失败已达上限 (${cb.count}/${cb.threshold})，已触发熔断`,
            409,
            "CIRCUIT_BREAKER_TRIPPED",
          );
        }

        const dispatchPrefs = (profile?.dispatchPrefs ?? {}) as Record<string, unknown>;
        const ticket = this.dispatchBridge.createDirectTicketForWorkItem({
          projectId: ctx.projectId,
          itemId,
          title,
          mandate,
          roleLabel: typeof args.roleLabel === "string" ? args.roleLabel : undefined,
          taskType:
            taskType ?? (typeof dispatchPrefs.taskType === "string" ? dispatchPrefs.taskType : undefined),
          providerId: typeof args.providerId === "string" ? args.providerId : undefined,
          modelId: typeof args.modelId === "string" ? args.modelId : undefined,
          ownerMemberId: ctx.memberId,
        });
        this.workItemService.addLink(
          ctx.projectId,
          itemId,
          "ticket",
          ticket.ticketId,
          { dispatchedByTurnId: ctx.botTurnId },
          { memberId: ctx.memberId },
        );
        return ticket;
      }
      case "org_explore": {
        this.assertPermission(ctx, "dispatch", toolName);
        if (!this.dispatchBridge.createExplorePlan) {
          return { supported: false };
        }
        return this.dispatchBridge.createExplorePlan({
          projectId: ctx.projectId,
          goal: String(args.goal ?? ""),
          ownerMemberId: ctx.memberId,
        });
      }
      case "org_retry_ticket": {
        this.assertPermission(ctx, "dispatch", toolName);
        if (!this.dispatchBridge.retryTicket) {
          return { supported: false };
        }
        await this.dispatchBridge.retryTicket(String(args.ticketId ?? ""));
        return { ok: true };
      }
      case "org_stop_ticket": {
        this.assertPermission(ctx, "dispatch", toolName);
        if (!this.dispatchBridge.stopTicket) {
          return { supported: false };
        }
        await this.dispatchBridge.stopTicket(
          String(args.ticketId ?? ""),
          typeof args.reason === "string" ? args.reason : undefined,
        );
        return { ok: true };
      }

      // ===== Member Proposal Tool (NEVER creates member directly) =====
      case "org_propose_member": {
        this.assertPermission(ctx, "message", toolName);
        const proposal = this.orgGraphService.createMemberProposal(
          ctx.projectId,
          {
            kind: args.kind === "human" ? "human" : "bot",
            templateIdOrSlug:
              typeof args.templateIdOrSlug === "string" ? args.templateIdOrSlug : null,
            archetypeId: typeof args.archetypeId === "string" ? args.archetypeId : null,
            displayName: String(args.displayName ?? args.name ?? ""),
            title: typeof args.title === "string" ? args.title : "",
            orgRole: typeof args.orgRole === "string" ? args.orgRole : "member",
            purposeMd: String(args.purposeMd ?? args.purpose ?? ""),
            reportsToMemberId:
              typeof args.reportsToMemberId === "string" ? args.reportsToMemberId : ctx.memberId,
          },
          { memberId: ctx.memberId, turnId: ctx.botTurnId },
        );
        return { proposal, requiresHumanApproval: true };
      }
      default:
        throw new ServiceError(`Unknown gsorg tool '${toolName}'`, 404, "TOOL_NOT_FOUND");
    }
  }
}
