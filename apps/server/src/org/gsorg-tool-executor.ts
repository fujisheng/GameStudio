import {
  FileAccessModeSchema,
  FullCheckoutReasonCodeSchema,
  OrgAgentDispatchBatchInputSchema,
  OrgAgentDispatchDecisionSchema,
  OrgCompleteWorkItemInputSchema,
  OrgConcludeGroupInputSchema,
  OrgCreateGroupInputSchema,
  OrgExploreInputSchema,
  OrgMessageTicketInputSchema,
  OrgMessageTypeSchema,
  OrgRecordDecisionInputSchema,
  OrgRetryTicketInputSchema,
  OrgStopTicketInputSchema,
  OrgSubmitWorkItemForReviewInputSchema,
  OrgUpdateWorkItemInputSchema,
  SessionPurposeSchema,
  TicketDependencySpecSchema,
  WorkspaceModeV2Schema,
  auditCoordinatorBoundary,
  formatCoordinatorBoundaryRejection,
  getAllowedGsorgToolNames,
  inferSessionPurposeFromDispatch,
  isReadOnlyAnalysisRequest,
  normalizeWorkItemPriority,
  type BotReplyPolicy,
  type BotTurnActionRecord,
  type FileAccessMode,
  type FullCheckoutReasonCode,
  type OrgProjectPermission,
  type ReadScopeTier,
  type SessionPurpose,
  type TicketDependencySpec,
  type WorkspaceModeV2,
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
  missionId?: string | null;
  replyPolicy?: BotReplyPolicy;
  ensureActiveMission?: (titleHint: string) => string | null;
  onMissionWorkBound?: (missionId: string) => void;
  onActionRecorded?: (record: BotTurnActionRecord) => void;
  onContextRefRead?: (kind: string, id: string, label?: string) => void;
}

export interface GsorgDispatchBridge {
  createDirectTicketForWorkItem: (input: {
    projectId: string;
    itemId?: string | null;
    title: string;
    mandate: string;
    roleLabel?: string;
    taskType?: string;
    sessionPurpose?: SessionPurpose;
    providerId?: string;
    modelId?: string | null;
    modelEffort?: string | null;
    dependsOnTicketIds?: string[];
    missionId?: string | null;
    batchId?: string | null;
    ownerMemberId: string;
    initiatorMemberId?: string | null;
    workspaceMode?: WorkspaceModeV2;
    accessMode?: FileAccessMode;
    targetPaths?: string[];
    fullCheckoutReason?: FullCheckoutReasonCode;
    botTurnId?: string | null;
    triggerMessageId?: string | null;
  }) => {
    ticketId: string;
    title?: string;
    status?: string;
    batchId?: string | null;
    missionId?: string | null;
    dependsOnTicketIds?: string[];
  };
  createBatchTicketsForMember?: (input: {
    projectId: string;
    ownerMemberId: string;
    initiatorMemberId?: string | null;
    missionId?: string | null;
    batchId?: string | null;
    botTurnId?: string | null;
    triggerMessageId?: string | null;
    items: Array<{
      itemId?: string | null;
      title: string;
      mandate: string;
      roleLabel?: string;
      taskType?: string;
      sessionPurpose?: SessionPurpose;
      providerId?: string;
      modelId?: string | null;
      modelEffort?: string | null;
      dependsOnTicketIds?: string[];
      localKey?: string;
      dependsOnKeys?: string[];
      dependencySpec?: Partial<TicketDependencySpec>;
      summaryRef?: string;
      artifactIds?: string[];
      workspaceMode?: WorkspaceModeV2;
      accessMode?: FileAccessMode;
      targetPaths?: string[];
      fullCheckoutReason?: FullCheckoutReasonCode;
    }>;
  }) => {
    batchId: string;
    missionId: string | null;
    tickets: Array<{
      ticketId: string;
      title: string;
      status: string;
      itemId: string | null;
      dependsOnTicketIds: string[];
    }>;
  };
  createExplorePlan?: (input: {
    projectId: string;
    goal: string;
    ownerMemberId: string;
    itemId?: string | null;
    missionId?: string | null;
  }) =>
    | { planId: string; status?: string; summary?: string }
    | Promise<{ planId: string; status?: string; summary?: string }>;
  retryTicket?: (input: {
    projectId: string;
    ticketId: string;
    reason?: string;
  }) =>
    | { ticketId: string; status: string; title: string }
    | Promise<{ ticketId: string; status: string; title: string }>;
  stopTicket?: (input: {
    projectId: string;
    ticketId: string;
    reason?: string;
  }) =>
    | { ticketId: string; status: string; title: string }
    | Promise<{ ticketId: string; status: string; title: string }>;
  messageTicket?: (input: {
    projectId: string;
    ticketId: string;
    message: string;
    interrupt?: boolean;
    artifactIds?: string[];
  }) =>
    | {
        ticketId: string;
        status: string;
        entryId: string;
        deliveryStatus: string;
        sendMode: string;
      }
    | Promise<{
        ticketId: string;
        status: string;
        entryId: string;
        deliveryStatus: string;
        sendMode: string;
      }>;
  getTicketForMember?: (
    projectId: string,
    ticketId: string,
  ) => {
    id: string;
    projectId: string;
    ownerMemberId?: string | null;
    taskType?: string | null;
  } | null;
  getSelectedModelPool?: () => {
    schemaVersion: number;
    mode: string;
    dispatchStrategy?: string;
    entries: Array<{
      priority?: number;
      providerId: string;
      modelId: string;
      roleTier?: string;
      freeTierLimited?: boolean;
      supportedCapabilities?: {
        vision: string;
        imageGeneration: string;
        videoGeneration: string;
        generalAgent: boolean;
      };
      cells: Record<string, string>;
      defaultEffort?: string | null;
    }>;
  };
}

const ExtendedDispatchItemSchema = OrgAgentDispatchDecisionSchema.extend({
  localKey: OrgAgentDispatchDecisionSchema.shape.roleLabel,
  dependsOnKeys: OrgAgentDispatchDecisionSchema.shape.dependsOnTicketIds,
  dependencySpec: TicketDependencySpecSchema.partial().optional(),
});

const ExtendedDispatchBatchSchema = OrgAgentDispatchBatchInputSchema.extend({
  items: ExtendedDispatchItemSchema.array().min(1).max(20),
});

function truncateRef(raw: string, maxChars: number): string {
  const clean = raw.trim();
  return clean.length > maxChars ? `${clean.slice(0, Math.max(0, maxChars - 1))}…` : clean;
}

const READ_ONLY_AUTONOMY_ALLOWED_TASK_TYPES = new Set([
  "qa_verify",
  "review",
  "docs_research",
  "playtest",
  "audit",
]);

function resolveWorkspaceDispatchOptions(input: {
  title: string;
  mandate: string;
  workspaceMode?: unknown;
  accessMode?: unknown;
  targetPaths?: unknown;
  fullCheckoutReason?: unknown;
}): {
  workspaceMode?: WorkspaceModeV2;
  accessMode?: FileAccessMode;
  targetPaths?: string[];
  fullCheckoutReason?: FullCheckoutReasonCode;
} {
  const wsParsed =
    input.workspaceMode !== undefined
      ? WorkspaceModeV2Schema.safeParse(input.workspaceMode)
      : null;
  const accParsed =
    input.accessMode !== undefined
      ? FileAccessModeSchema.safeParse(input.accessMode)
      : null;
  const reasonParsed =
    input.fullCheckoutReason !== undefined
      ? FullCheckoutReasonCodeSchema.safeParse(input.fullCheckoutReason)
      : null;
  const targetPaths = Array.isArray(input.targetPaths)
    ? input.targetPaths
        .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
        .map((v) => v.trim())
        .slice(0, 64)
    : undefined;

  let workspaceMode = wsParsed?.success ? wsParsed.data : undefined;
  let accessMode = accParsed?.success ? accParsed.data : undefined;
  if (
    !workspaceMode &&
    !accessMode &&
    isReadOnlyAnalysisRequest(`${input.title}\n${input.mandate}`)
  ) {
    workspaceMode = "shared_readonly";
    accessMode = "readonly";
  }

  return {
    ...(workspaceMode ? { workspaceMode } : {}),
    ...(accessMode ? { accessMode } : {}),
    ...(targetPaths && targetPaths.length > 0 ? { targetPaths } : {}),
    ...(reasonParsed?.success ? { fullCheckoutReason: reasonParsed.data } : {}),
  };
}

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

  private shouldEnforceCoordinatorBoundary(ctx: GsorgToolCallContext): boolean {
    const profile = this.memberProfileService.getBotProfile(ctx.memberId);
    if (profile) {
      return profile.behaviorProfile === "coordinator";
    }
    return this.isDirectorBot(ctx.projectId, ctx.memberId);
  }

  private assertBoundary(
    ctx: GsorgToolCallContext,
    channel: "org_send" | "org_item_description" | "org_ask_human" | "org_route_ticket_mandate",
    text: string,
  ): void {
    if (!text.trim()) return;
    if (!this.shouldEnforceCoordinatorBoundary(ctx)) return;
    const audit = auditCoordinatorBoundary({ channel, text });
    if (!audit.allowed) {
      throw new ServiceError(
        formatCoordinatorBoundaryRejection(audit),
        400,
        "COORDINATOR_BOUNDARY_VIOLATION",
      );
    }
  }

  private assertCircuitBreakerClear(ctx: GsorgToolCallContext, itemId: string): void {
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
  }

  private assertCanOperateTicket(
    ctx: GsorgToolCallContext,
    ticketId: string,
    toolName: string,
  ): void {
    this.assertPermission(ctx, "dispatch", toolName);
    const ticket = this.dispatchBridge.getTicketForMember?.(ctx.projectId, ticketId);
    if (this.dispatchBridge.getTicketForMember && !ticket) {
      throw new ServiceError(
        `Ticket '${ticketId}' not found in project '${ctx.projectId}'`,
        404,
        "TICKET_NOT_FOUND",
      );
    }
    if (!ticket) return;
    const profile = this.memberProfileService.getBotProfile(ctx.memberId);
    if (profile?.autonomy === "read_only") {
      const tt = (ticket.taskType ?? "").toLowerCase();
      if (!READ_ONLY_AUTONOMY_ALLOWED_TASK_TYPES.has(tt)) {
        throw new ServiceError(
          "read_only 自治级别仅允许操作只读/盲审/QA 验证工单",
          403,
          "BOT_READ_ONLY_DISPATCH_DENIED",
        );
      }
    }
    if (ticket.ownerMemberId && ticket.ownerMemberId !== ctx.memberId) {
      const perms = this.memberOrgAclService.getEffectivePermissionsForMember(
        ctx.projectId,
        ctx.memberId,
        {
          onBehalfOfMemberId: ctx.onBehalfOfMemberId,
          onBehalfOfUserId: ctx.onBehalfOfUserId,
        },
      ).effective;
      const canManageOwner =
        perms.manage_org === true ||
        perms.assign === true ||
        this.orgGraphService.isSubordinate(ctx.projectId, ctx.memberId, ticket.ownerMemberId);
      if (!canManageOwner) {
        throw new ServiceError(
          `无权操作成员 '${ticket.ownerMemberId}' 的工单 '${ticketId}'`,
          403,
          "TICKET_OPERATION_FORBIDDEN",
        );
      }
    }
  }

  private isDirectorBot(projectId: string, memberId: string): boolean {
    const member = this.orgGraphService
      .getProjectOrgGraph(projectId)
      .nodes.find((n) => n.memberId === memberId);
    return member?.orgRole === "director";
  }

  private assertBotCanMutateWorkItem(
    ctx: GsorgToolCallContext,
    itemId: string,
    toolName: string,
  ) {
    this.assertPermission(ctx, "edit_items", toolName);
    const resolvedId = this.workItemService.resolveWorkItemRef(ctx.projectId, itemId) ?? itemId;
    const existing = this.workItemService.getWorkItem(ctx.projectId, resolvedId);
    if (!existing) {
      throw new ServiceError(`Work item '${itemId}' not found`, 404, "WORK_ITEM_NOT_FOUND");
    }
    const isAssignee = existing.assigneeMemberId === ctx.memberId;
    const isRequester = existing.requesterMemberId === ctx.memberId;
    const isUnassignedOwner =
      !existing.assigneeMemberId && existing.ownerMemberId === ctx.memberId;
    if (
      isAssignee ||
      isRequester ||
      isUnassignedOwner ||
      this.isDirectorBot(ctx.projectId, ctx.memberId)
    ) {
      return existing;
    }
    const perms = this.memberOrgAclService.getEffectivePermissionsForMember(
      ctx.projectId,
      ctx.memberId,
      {
        onBehalfOfMemberId: ctx.onBehalfOfMemberId,
        onBehalfOfUserId: ctx.onBehalfOfUserId,
      },
    ).effective;
    const responsibilityHolder = existing.assigneeMemberId ?? existing.ownerMemberId;
    if (
      perms.manage_org === true ||
      this.orgGraphService.isSubordinate(ctx.projectId, ctx.memberId, responsibilityHolder)
    ) {
      return existing;
    }
    throw new ServiceError(
      `仅任务被指派成员（${responsibilityHolder}）、需求方或项目主管可修改该任务状态；如需协同请改用 org_item_comment 留言沟通`,
      403,
      "WORK_ITEM_OWNER_REQUIRED",
    );
  }

  async execute(
    ctx: GsorgToolCallContext,
    toolName: string,
    rawArgs: Record<string, unknown>,
  ): Promise<unknown> {
    const startMs = Date.now();
    const allowed = new Set(
      getAllowedGsorgToolNames(ctx.readScopeTier, { includeWorkItemReviewTools: true }),
    );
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
        const rawItemId = String(args.itemId ?? "");
        const itemId = this.workItemService.resolveWorkItemRef(ctx.projectId, rawItemId) ?? rawItemId;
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
      case "org_model_pool": {
        if (!this.dispatchBridge.getSelectedModelPool) {
          return { schemaVersion: 3, mode: "smart_tier", dispatchStrategy: "smart_tier", entries: [] };
        }
        return this.dispatchBridge.getSelectedModelPool();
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
        this.assertBoundary(ctx, "org_send", `${subject}\n${bodyMd}`);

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
              ...(ctx.triggerMessageId && threadId === ctx.triggerThreadId
                ? { triggerMessageId: ctx.triggerMessageId }
                : {}),
              ...(ctx.replyPolicy ? { replyPolicy: ctx.replyPolicy } : {}),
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
        this.assertBoundary(ctx, "org_send", bodyMd);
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
            payload: {
              botTurnId: ctx.botTurnId,
              triggerHopCount: ctx.hopCount,
              ...(ctx.replyPolicy ? { replyPolicy: ctx.replyPolicy } : {}),
            },
            idempotencyKey: `${ctx.botTurnId}:${ctx.callIndex}:org_reply`,
          },
          { memberId: ctx.memberId, isBot: true },
        );
      }
      case "org_ask_human": {
        this.assertPermission(ctx, "message", toolName);
        const rawItemId = String(args.itemId ?? "");
        const itemId = this.workItemService.resolveWorkItemRef(ctx.projectId, rawItemId) ?? rawItemId;
        const question = String(args.question ?? "");
        this.assertBoundary(ctx, "org_ask_human", question);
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
        this.assertBoundary(ctx, "org_item_description", descriptionMd);
        const itemTitle = String(args.title ?? "");
        const normalizedPriority = normalizeWorkItemPriority(args.priority) ?? "p2";
        const resolvedMissionId =
          typeof args.missionId === "string" && args.missionId.trim()
            ? args.missionId.trim()
            : (ctx.missionId ?? ctx.ensureActiveMission?.(itemTitle) ?? undefined);
        const created = this.workItemService.createWorkItem(
          ctx.projectId,
          {
            title: itemTitle,
            descriptionMd,
            doneMeans: String(args.doneMeans ?? ""),
            itemType: typeof args.itemType === "string" ? args.itemType : "task",
            priority: normalizedPriority,
            parentItemId: typeof args.parentItemId === "string" ? args.parentItemId : undefined,
            ...(resolvedMissionId ? { missionId: resolvedMissionId } : {}),
            ...(ctx.triggerThreadId ? { originThreadId: ctx.triggerThreadId } : {}),
            ...(ctx.triggerMessageId ? { originMessageId: ctx.triggerMessageId } : {}),
            ...(ctx.onBehalfOfMemberId ? { requesterMemberId: ctx.onBehalfOfMemberId } : {}),
            ownerMemberId: ctx.memberId,
            assigneeMemberId:
              typeof args.assigneeMemberId === "string" ? args.assigneeMemberId : undefined,
          },
          { memberId: ctx.memberId, actorKind: "bot" },
        );
        if (resolvedMissionId) {
          ctx.onMissionWorkBound?.(resolvedMissionId);
        }
        return { item: created };
      }
      case "org_item_set":
      case "org_update_work_item": {
        const parsed = OrgUpdateWorkItemInputSchema.parse(args);
        const existing = this.assertBotCanMutateWorkItem(ctx, parsed.itemId, toolName);
        const targetItemId = existing.id;
        if (typeof parsed.descriptionMd === "string") {
          this.assertBoundary(ctx, "org_item_description", parsed.descriptionMd);
        }
        if (
          parsed.reviewPolicy !== undefined &&
          parsed.reviewPolicy !== (existing.reviewPolicy ?? "require_review") &&
          !this.isDirectorBot(ctx.projectId, ctx.memberId)
        ) {
          throw new ServiceError(
            "仅项目主管（director）或人类成员可修改 reviewPolicy 验收策略",
            403,
            "REVIEW_POLICY_DIRECTOR_ONLY",
          );
        }
        const hasFieldPatch =
          parsed.reviewPolicy !== undefined ||
          parsed.title !== undefined ||
          parsed.descriptionMd !== undefined ||
          parsed.doneMeans !== undefined ||
          parsed.progressPct !== undefined ||
          parsed.priority !== undefined;
        if (hasFieldPatch) {
          this.workItemService.updateWorkItem(
            ctx.projectId,
            targetItemId,
            {
              expectedVersion: parsed.expectedVersion,
              title: parsed.title,
              descriptionMd: parsed.descriptionMd,
              doneMeans: parsed.doneMeans,
              progressPct: parsed.progressPct,
              priority: parsed.priority,
              reviewPolicy: parsed.reviewPolicy,
            },
            { memberId: ctx.memberId, actorKind: "bot" },
          );
        }
        const refreshedVersion = hasFieldPatch
          ? (this.workItemService.getWorkItem(ctx.projectId, targetItemId)?.version ?? parsed.expectedVersion)
          : parsed.expectedVersion;
        if (parsed.status === "in_review") {
          return {
            item: this.workItemService.submitWorkItemForReview(
              ctx.projectId,
              targetItemId,
              {
                itemId: targetItemId,
                expectedVersion: refreshedVersion,
                summary: parsed.reason?.trim() || "提请人类 Owner 审阅",
              },
              { memberId: ctx.memberId, actorKind: "bot" },
            ),
          };
        }
        if (parsed.status === "done") {
          return {
            item: this.workItemService.completeWorkItem(
              ctx.projectId,
              targetItemId,
              {
                itemId: targetItemId,
                expectedVersion: refreshedVersion,
                summary: parsed.reason,
                reason: parsed.reason,
              },
              { memberId: ctx.memberId, actorKind: "bot" },
            ),
          };
        }
        if (parsed.status !== undefined) {
          return {
            item: this.workItemService.transitionWorkItem(
              ctx.projectId,
              targetItemId,
              {
                expectedVersion: refreshedVersion,
                toStatus: parsed.status,
                lifecycleStage: parsed.lifecycleStage,
                waitingNote: parsed.waitingNote,
                blockedReason: parsed.blockedReason,
                reason: parsed.reason,
              },
              { memberId: ctx.memberId, actorKind: "bot" },
            ),
          };
        }
        return {
          item: this.workItemService.getWorkItem(ctx.projectId, targetItemId),
        };
      }
      case "org_submit_work_item_for_review": {
        const parsed = OrgSubmitWorkItemForReviewInputSchema.parse(args);
        const existing = this.assertBotCanMutateWorkItem(ctx, parsed.itemId, toolName);
        return {
          item: this.workItemService.submitWorkItemForReview(
            ctx.projectId,
            existing.id,
            { ...parsed, itemId: existing.id },
            { memberId: ctx.memberId, actorKind: "bot" },
          ),
        };
      }
      case "org_complete_work_item":
      case "org_item_done": {
        const parsed = OrgCompleteWorkItemInputSchema.parse(args);
        const existing = this.assertBotCanMutateWorkItem(ctx, parsed.itemId, toolName);
        return {
          item: this.workItemService.completeWorkItem(
            ctx.projectId,
            existing.id,
            { ...parsed, itemId: existing.id },
            { memberId: ctx.memberId, actorKind: "bot" },
          ),
        };
      }
      case "org_item_comment": {
        this.assertPermission(ctx, "message", toolName);
        const rawItemId = String(args.itemId ?? "");
        const itemId = this.workItemService.resolveWorkItemRef(ctx.projectId, rawItemId) ?? rawItemId;
        const bodyMd = String(args.bodyMd ?? "");
        this.assertBoundary(ctx, "org_send", bodyMd);
        return {
          event: this.workItemService.addComment(
            ctx.projectId,
            itemId,
            bodyMd,
            { memberId: ctx.memberId, actorKind: "bot" },
          ),
        };
      }
      case "org_item_link": {
        this.assertPermission(ctx, "edit_items", toolName);
        const rawItemId = String(args.itemId ?? "");
        const itemId = this.workItemService.resolveWorkItemRef(ctx.projectId, rawItemId) ?? rawItemId;
        return {
          link: this.workItemService.addLink(
            ctx.projectId,
            itemId,
            String(args.kind ?? "url") as "ticket" | "explore_plan" | "message" | "artifact" | "task_report" | "url" | "effect" | "thread",
            String(args.ref ?? ""),
            {},
            { memberId: ctx.memberId, actorKind: "bot" },
          ),
        };
      }
      case "org_record_decision": {
        this.assertPermission(ctx, "edit_items", toolName);
        const parsed = OrgRecordDecisionInputSchema.parse(args);
        const { itemId: rawItemId, ...decisionInput } = parsed;
        const itemId = this.workItemService.resolveWorkItemRef(ctx.projectId, rawItemId) ?? rawItemId;
        return {
          decision: this.workItemService.createWorkItemDecision(
            ctx.projectId,
            itemId,
            decisionInput,
            { memberId: ctx.memberId, actorKind: "bot" },
          ),
        };
      }
      case "org_item_cancel": {
        const existing = this.assertBotCanMutateWorkItem(ctx, String(args.itemId ?? ""), toolName);
        return {
          item: this.workItemService.transitionWorkItem(
            ctx.projectId,
            existing.id,
            {
              expectedVersion: Number(args.expectedVersion ?? existing.version),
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
        const profile = this.memberProfileService.getBotProfile(ctx.memberId);
        const dispatchPrefs = (profile?.dispatchPrefs ?? {}) as Record<string, unknown>;
        const defaultTaskType =
          typeof dispatchPrefs.taskType === "string" ? dispatchPrefs.taskType : undefined;

        if (Array.isArray(args.items)) {
          const parsedBatch = ExtendedDispatchBatchSchema.safeParse(args);
          if (!parsedBatch.success) {
            throw new ServiceError(
              `Invalid batch dispatch arguments: ${parsedBatch.error.issues
                .map((i) => `${i.path.join(".") || "args"}: ${i.message}`)
                .join("; ")}`,
              400,
              "INVALID_BATCH_INPUT",
            );
          }
          if (!this.dispatchBridge.createBatchTicketsForMember) {
            throw new ServiceError(
              "Batch dispatch bridge is not configured",
              503,
              "DISPATCH_BRIDGE_UNAVAILABLE",
            );
          }
          for (const item of parsedBatch.data.items) {
            this.assertBoundary(ctx, "org_route_ticket_mandate", item.mandate);
            const tt = (item.taskType ?? defaultTaskType ?? "").toLowerCase();
            if (profile?.autonomy === "read_only" && !READ_ONLY_AUTONOMY_ALLOWED_TASK_TYPES.has(tt)) {
              throw new ServiceError(
                "read_only 自治级别仅允许派发只读/盲审/QA 验证工单",
                403,
                "BOT_READ_ONLY_DISPATCH_DENIED",
              );
            }
            if (item.itemId) {
              this.assertCircuitBreakerClear(ctx, item.itemId);
            }
          }
          const batchMissionId =
            parsedBatch.data.missionId ??
            ctx.missionId ??
            ctx.ensureActiveMission?.(parsedBatch.data.items[0]?.title ?? "批量派单任务") ??
            null;
          const created = this.dispatchBridge.createBatchTicketsForMember({
            projectId: ctx.projectId,
            ownerMemberId: ctx.memberId,
            initiatorMemberId: ctx.memberId,
            missionId: batchMissionId,
            batchId: parsedBatch.data.batchId,
            botTurnId: ctx.botTurnId ?? null,
            triggerMessageId: ctx.triggerMessageId ?? null,
            items: parsedBatch.data.items.map((item) => ({
              ...item,
              taskType: item.taskType ?? defaultTaskType,
              sessionPurpose:
                item.sessionPurpose ??
                inferSessionPurposeFromDispatch({
                  hasItemId: true,
                  taskType: item.taskType ?? defaultTaskType,
                  roleLabel: item.roleLabel,
                }),
              ...resolveWorkspaceDispatchOptions({
                title: item.title,
                mandate: item.mandate,
                workspaceMode: item.workspaceMode,
                accessMode: item.accessMode,
                targetPaths: item.targetPaths,
                fullCheckoutReason: item.fullCheckoutReason,
              }),
            })),
          });
          if (created.missionId ?? batchMissionId) {
            ctx.onMissionWorkBound?.((created.missionId ?? batchMissionId)!);
          }
          const boundTickets = created.tickets.map((ticket, idx) => {
            const reqItem = parsedBatch.data.items[idx];
            const ensured = this.workItemService.ensureWorkItemForBotDispatch({
              projectId: ctx.projectId,
              ticketId: ticket.ticketId,
              title: ticket.title,
              mandate: reqItem?.mandate ?? ticket.title,
              ownerMemberId: ctx.memberId,
              initiatorMemberId: ctx.memberId,
              requesterMemberId: ctx.onBehalfOfMemberId ?? null,
              originThreadId: ctx.triggerThreadId ?? null,
              originMessageId: ctx.triggerMessageId ?? null,
              missionId: created.missionId ?? batchMissionId,
              itemId: ticket.itemId ?? reqItem?.itemId ?? null,
              taskType: reqItem?.taskType ?? defaultTaskType ?? null,
              ticketStatus: ticket.status ?? null,
              source: "org_route_ticket_batch",
            });
            return {
              ticketId: ticket.ticketId,
              title: truncateRef(ticket.title, 120),
              status: ticket.status,
              itemId: ensured.id,
              dependsOnTicketIds: ticket.dependsOnTicketIds,
            };
          });
          return {
            batchId: created.batchId,
            missionId: created.missionId,
            tickets: boundTickets,
          };
        }

        const itemId = typeof args.itemId === "string" && args.itemId.trim() ? args.itemId.trim() : null;
        const title = String(args.title ?? "");
        const mandate = String(args.mandate ?? "");
        if (!title.trim() || !mandate.trim()) {
          throw new ServiceError("title and mandate are required", 400, "INVALID_DISPATCH_INPUT");
        }
        const taskType = typeof args.taskType === "string" ? args.taskType : undefined;
        this.assertBoundary(ctx, "org_route_ticket_mandate", mandate);

        if (profile?.autonomy === "read_only") {
          const tt = (taskType ?? defaultTaskType ?? "").toLowerCase();
          if (!READ_ONLY_AUTONOMY_ALLOWED_TASK_TYPES.has(tt)) {
            throw new ServiceError(
              "read_only 自治级别仅允许派发只读/盲审/QA 验证工单",
              403,
              "BOT_READ_ONLY_DISPATCH_DENIED",
            );
          }
        }

        if (itemId) {
          this.assertCircuitBreakerClear(ctx, itemId);
        }

        const missionId =
          typeof args.missionId === "string" && args.missionId.trim()
            ? args.missionId.trim()
            : (ctx.missionId ?? ctx.ensureActiveMission?.(title) ?? null);
        const batchId =
          typeof args.batchId === "string" && args.batchId.trim() ? args.batchId.trim() : null;
        const dependsOnTicketIds = Array.isArray(args.dependsOnTicketIds)
          ? (args.dependsOnTicketIds as unknown[])
              .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
              .map((v) => v.trim())
          : undefined;
        const wsOpts = resolveWorkspaceDispatchOptions({
          title,
          mandate,
          workspaceMode: args.workspaceMode,
          accessMode: args.accessMode,
          targetPaths: args.targetPaths,
          fullCheckoutReason: args.fullCheckoutReason,
        });

        const explicitPurposeParsed =
          typeof args.sessionPurpose === "string"
            ? SessionPurposeSchema.safeParse(args.sessionPurpose)
            : null;
        const resolvedSessionPurpose: SessionPurpose = inferSessionPurposeFromDispatch({
          explicitPurpose: explicitPurposeParsed?.success ? explicitPurposeParsed.data : undefined,
          hasItemId: true,
          taskType: taskType ?? defaultTaskType,
          roleLabel: typeof args.roleLabel === "string" ? args.roleLabel : undefined,
        });

        const ticket = this.dispatchBridge.createDirectTicketForWorkItem({
          projectId: ctx.projectId,
          itemId,
          title,
          mandate,
          roleLabel: typeof args.roleLabel === "string" ? args.roleLabel : undefined,
          taskType: taskType ?? defaultTaskType,
          sessionPurpose: resolvedSessionPurpose,
          providerId: typeof args.providerId === "string" ? args.providerId : undefined,
          modelId: typeof args.modelId === "string" ? args.modelId : undefined,
          modelEffort: typeof args.modelEffort === "string" ? args.modelEffort : undefined,
          dependsOnTicketIds,
          missionId,
          batchId,
          ownerMemberId: ctx.memberId,
          initiatorMemberId: ctx.memberId,
          botTurnId: ctx.botTurnId ?? null,
          triggerMessageId: ctx.triggerMessageId ?? null,
          ...wsOpts,
        });
        if (ticket.missionId ?? missionId) {
          ctx.onMissionWorkBound?.((ticket.missionId ?? missionId)!);
        }
        const ensured = this.workItemService.ensureWorkItemForBotDispatch({
          projectId: ctx.projectId,
          ticketId: ticket.ticketId,
          title: ticket.title ?? title,
          mandate,
          ownerMemberId: ctx.memberId,
          initiatorMemberId: ctx.memberId,
          requesterMemberId: ctx.onBehalfOfMemberId ?? null,
          originThreadId: ctx.triggerThreadId ?? null,
          originMessageId: ctx.triggerMessageId ?? null,
          missionId: ticket.missionId ?? missionId,
          itemId,
          taskType: taskType ?? defaultTaskType ?? null,
          ticketStatus: ticket.status ?? null,
          source: "org_route_ticket",
        });
        return {
          ticketId: ticket.ticketId,
          itemId: ensured.id,
          title: truncateRef(ticket.title ?? title, 120),
          status: ticket.status ?? "queued",
          batchId: ticket.batchId ?? batchId,
          missionId: ticket.missionId ?? missionId,
          dependsOnTicketIds: ticket.dependsOnTicketIds ?? dependsOnTicketIds ?? [],
        };
      }
      case "org_explore": {
        this.assertPermission(ctx, "dispatch", toolName);
        if (!this.dispatchBridge.createExplorePlan) {
          throw new ServiceError(
            "Explore plan bridge is not configured",
            503,
            "DISPATCH_BRIDGE_UNAVAILABLE",
          );
        }
        const parsed = OrgExploreInputSchema.parse(args);
        const exploreMissionId =
          parsed.missionId ?? ctx.missionId ?? ctx.ensureActiveMission?.(parsed.goal) ?? null;
        const created = await this.dispatchBridge.createExplorePlan({
          projectId: ctx.projectId,
          goal: parsed.goal,
          ownerMemberId: ctx.memberId,
          itemId: parsed.itemId ?? null,
          missionId: exploreMissionId,
        });
        if (exploreMissionId) {
          ctx.onMissionWorkBound?.(exploreMissionId);
        }
        if (parsed.itemId && this.workItemService.getWorkItem(ctx.projectId, parsed.itemId)) {
          this.workItemService.addLink(
            ctx.projectId,
            parsed.itemId,
            "explore_plan",
            created.planId,
            { dispatchedByTurnId: ctx.botTurnId },
            { memberId: ctx.memberId },
          );
        }
        return {
          planId: created.planId,
          status: created.status ?? "exploring",
          summary: truncateRef(created.summary ?? parsed.goal, 300),
        };
      }
      case "org_retry_ticket": {
        if (!this.dispatchBridge.retryTicket) {
          throw new ServiceError(
            "Retry ticket bridge is not configured",
            503,
            "DISPATCH_BRIDGE_UNAVAILABLE",
          );
        }
        const parsed = OrgRetryTicketInputSchema.parse(args);
        this.assertCanOperateTicket(ctx, parsed.ticketId, toolName);
        const res = await this.dispatchBridge.retryTicket({
          projectId: ctx.projectId,
          ticketId: parsed.ticketId,
          reason: parsed.reason,
        });
        return {
          ok: true,
          ticketId: res.ticketId,
          status: res.status,
          title: truncateRef(res.title, 120),
        };
      }
      case "org_stop_ticket": {
        if (!this.dispatchBridge.stopTicket) {
          throw new ServiceError(
            "Stop ticket bridge is not configured",
            503,
            "DISPATCH_BRIDGE_UNAVAILABLE",
          );
        }
        const parsed = OrgStopTicketInputSchema.parse(args);
        this.assertCanOperateTicket(ctx, parsed.ticketId, toolName);
        const res = await this.dispatchBridge.stopTicket({
          projectId: ctx.projectId,
          ticketId: parsed.ticketId,
          reason: parsed.reason,
        });
        return {
          ok: true,
          ticketId: res.ticketId,
          status: res.status,
          title: truncateRef(res.title, 120),
        };
      }
      case "org_message_ticket": {
        if (!this.dispatchBridge.messageTicket) {
          throw new ServiceError(
            "Message ticket bridge is not configured",
            503,
            "DISPATCH_BRIDGE_UNAVAILABLE",
          );
        }
        const parsed = OrgMessageTicketInputSchema.parse(args);
        this.assertCanOperateTicket(ctx, parsed.ticketId, toolName);
        const res = await this.dispatchBridge.messageTicket({
          projectId: ctx.projectId,
          ticketId: parsed.ticketId,
          message: parsed.message,
          interrupt: parsed.interrupt,
          artifactIds: parsed.artifactIds,
        });
        return {
          ok: true,
          ticketId: res.ticketId,
          status: res.status,
          entryId: res.entryId,
          deliveryStatus: res.deliveryStatus,
          sendMode: res.sendMode,
        };
      }

      // ===== Dynamic Alignment Group Tools =====
      case "org_create_group": {
        this.assertPermission(ctx, "create_group", toolName);
        const parsed = OrgCreateGroupInputSchema.parse(args);
        const runtimeCfg = this.orgMessageBus.getProjectRuntimePolicyConfig(ctx.projectId);
        if (runtimeCfg.autoGroupMode === "manual_only") {
          throw new ServiceError(
            "当前项目动态群聊模式为 manual_only，禁止 Bot 自动发起动态群聊，请由人类手动创建",
            403,
            "AUTO_GROUP_MANUAL_ONLY",
          );
        }
        if (runtimeCfg.autoGroupMode === "propose_first") {
          return {
            created: false,
            requiresApproval: true,
            mode: "propose_first",
            proposal: {
              title: parsed.title,
              participantMemberIds: parsed.participantMemberIds,
              missionId: parsed.missionId ?? null,
              workItemId: parsed.workItemId ?? null,
              hint: "当前项目要求先经人类确认后创建动态群聊",
            },
          };
        }
        const groupMissionId =
          parsed.missionId ?? ctx.missionId ?? ctx.ensureActiveMission?.(parsed.title) ?? null;
        const created = this.orgMessageBus.createDynamicGroupThread(
          ctx.projectId,
          {
            ...parsed,
            ...(groupMissionId ? { missionId: groupMissionId } : {}),
            maxMessages: parsed.maxMessages ?? runtimeCfg.policy.maxGroupMessagesPerDynamicGroup,
            maxTurnsPerMember:
              parsed.maxTurnsPerMember ?? runtimeCfg.policy.maxGroupTurnsPerMember,
          },
          { memberId: ctx.memberId, isBot: true },
        );
        if (created.thread.missionId ?? groupMissionId) {
          ctx.onMissionWorkBound?.((created.thread.missionId ?? groupMissionId)!);
        }
        return {
          created: true,
          threadId: created.thread.id,
          title: created.thread.title,
          groupStatus: created.thread.groupStatus,
          participantMemberIds: created.thread.participants,
          maxMessages: created.thread.groupMaxMessages,
          maxTurnsPerMember: created.thread.groupMaxTurnsPerMember,
          missionId: created.thread.missionId,
          ...(created.initialMessage ? { initialMessageId: created.initialMessage.id } : {}),
        };
      }
      case "org_conclude_group": {
        this.assertPermission(ctx, "message", toolName);
        const parsed = OrgConcludeGroupInputSchema.parse(args);
        const thread = this.orgMessageBus.getThread(ctx.projectId, parsed.threadId, {
          memberId: ctx.memberId,
          isBot: true,
        });
        if (!thread.isDynamicGroup) {
          throw new ServiceError(
            `线程 '${parsed.threadId}' 不是动态协作群聊`,
            400,
            "NOT_A_DYNAMIC_GROUP",
          );
        }
        const profile = this.memberProfileService.getBotProfile(ctx.memberId);
        const effective = this.memberOrgAclService.getEffectivePermissionsForMember(
          ctx.projectId,
          ctx.memberId,
          {
            onBehalfOfMemberId: ctx.onBehalfOfMemberId,
            onBehalfOfUserId: ctx.onBehalfOfUserId,
          },
        ).effective;
        const canConclude =
          profile?.autonomy !== "read_only" &&
          (effective.create_group === true ||
            thread.createdByMemberId === ctx.memberId ||
            thread.ownerMemberId === ctx.memberId);
        if (!canConclude) {
          throw new ServiceError("无权结束此动态群聊", 403, "GROUP_CONCLUDE_FORBIDDEN");
        }
        const concluded = this.orgMessageBus.concludeDynamicGroupThread(
          ctx.projectId,
          parsed.threadId,
          {
            summaryMd: parsed.summaryMd,
            archive: parsed.archive,
            missionId: parsed.missionId ?? null,
            parentThreadId:
              ctx.triggerThreadId && ctx.triggerThreadId !== parsed.threadId
                ? ctx.triggerThreadId
                : null,
          },
          { memberId: ctx.memberId, isBot: true },
        );
        return {
          threadId: concluded.thread.id,
          groupStatus: concluded.thread.groupStatus,
          concludedAt: concluded.thread.concludedAt,
          archivedAt: concluded.thread.archivedAt ?? null,
          summaryMd: concluded.summaryMd,
          parentMessageId: concluded.parentMessageId,
          missionId: concluded.thread.missionId,
          alreadyConcluded: concluded.alreadyConcluded,
          nextStep:
            "该动态协作群已结项归档，严禁再向此线程发送消息（org_send/org_reply）；如需同步结论请改向项目主管主线程汇报或结束本轮。",
        };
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
