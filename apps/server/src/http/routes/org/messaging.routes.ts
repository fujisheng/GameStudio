import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  CHAT_MESSAGE_MAX_QUOTES,
  ChatInteractionModeSchema,
  ChatQuoteSchema,
  CreateOrgThreadInputSchema,
  DISPATCH_MESSAGE_MAX_ATTACHMENTS,
  ListOrgThreadsQuerySchema,
  OrgConcludeGroupInputSchema,
  OrgCreateGroupInputSchema,
  UpdateOrgDeliveryInputSchema,
  UpdateOrgThreadInputSchema,
  classifyIntentLane,
  deriveEffectiveTextWithQuotes,
  extractChatQuotesFromPayload,
  hasSendableChatQuoteContent,
  isBotMemberKind,
  isExplorePlanConverted,
  isGreetingOrSmalltalkMessage,
} from "@gamestudio/protocol";
import { PostOrgMessageWithMentionsInputSchema } from "../../../org/org-message-bus.js";
import { formatDispatchAttachmentSummary } from "../../../services/dispatch-attachment-service.js";
import {
  assertProjectVisible,
  assertUserPermission,
  validateInput,
  type AppContext,
} from "../../middleware.js";
import { ServiceError } from "../../../services/json-helpers.js";
import {
  actorFromRequest,
  assertOrgScopePermission,
  assertOrgScopeUserPermission,
  assertOrgScopeVisible,
  isProjectOwnerUser,
  type OrgRouteGuards,
} from "./shared.js";
import { getOrgScopedTables, isGlobalOrgScopeId } from "../../../org/org-scope.js";

const ExtendedPostOrgMessageBodySchema = PostOrgMessageWithMentionsInputSchema.extend({
  bodyMd: z.string().trim().max(16_000).optional().default(""),
  mode: ChatInteractionModeSchema.optional(),
  attachmentIds: z
    .array(z.string().trim().min(1).max(120))
    .max(DISPATCH_MESSAGE_MAX_ATTACHMENTS)
    .optional()
    .default([]),
  quotes: z
    .array(ChatQuoteSchema)
    .max(CHAT_MESSAGE_MAX_QUOTES)
    .optional()
    .default([]),
  missionId: z.string().trim().min(1).nullable().optional(),
});

const ACTIONABLE_HOME_MSG_TYPES = new Set(["chat", "question", "assign", "handoff"]);

function isDirectorHomeThread(
  ctx: AppContext,
  projectId: string,
  threadId: string,
) {
  if (isGlobalOrgScopeId(projectId)) return null;
  const director = ctx.memberProfileService.getProjectDirectorMember(projectId);
  if (!director || !isBotMemberKind(director.kind)) return null;
  const row = ctx.db
    .prepare(
      `SELECT id, kind, owner_member_id
       FROM org_threads
       WHERE id = ? AND project_id = ? AND kind = 'home' AND owner_member_id = ?
       LIMIT 1`,
    )
    .get(threadId, projectId, director.memberId) as
    | { id: string; kind: string; owner_member_id: string | null }
    | undefined;
  return row ? director : null;
}

/** Registers Org Inbox, Threads, Messages, Deliveries, and Director Digest routes (12 routes). */
export function registerOrgMessagingRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  guards: OrgRouteGuards,
): void {
  const { userGuard, bridgeReadGuard } = guards;

  // ==================== Personal Inbox ====================

  app.get("/api/org/inbox", { preHandler: bridgeReadGuard }, async (req) => {
    const user = req.authUser!;
    const q = (req.query ?? {}) as { includeRead?: string };
    const memberId = ctx.memberIdentityService.resolveMemberIdForUser(user, ctx.producerMemberId);
    const allowed = ctx.authService.getAccessibleProjectIds(user);
    const pmInbox = ctx.workItemService.listPersonalInbox(user, memberId, allowed);
    const msgInbox = ctx.orgMessageBus.listUserInboxDeliveries(user, memberId, allowed, {
      includeRead: q.includeRead === "true",
    });
    const allProjectIds = (
      ctx.db.prepare("SELECT id FROM projects").all() as Array<{ id: string }>
    )
      .map((r) => r.id)
      .filter((pid) => (!allowed || allowed.has(pid)) && ctx.memberOrgAclService.hasOrgPermission(user, "manage_org", pid));
    const pendingMemberProposals = ctx.orgGraphService.listPendingProposalsForProjects(allProjectIds);
    return {
      ...pmInbox,
      deliveries: msgInbox.deliveries,
      directorDigests: msgInbox.directorDigests,
      pendingMemberProposals,
      unreadMentions: msgInbox.unreadMentions,
      unreadMessages: msgInbox.unreadMessages,
      ...(ctx.inboxReadStateService
        ? { readState: ctx.inboxReadStateService.getReadState(user.id) }
        : {}),
    };
  });

  // ==================== Org Threads, Messages, Deliveries & Director Digest ====================

  app.get(
    "/api/projects/:projectId/org/threads",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertOrgScopeVisible(ctx, req.authUser!, projectId);
      assertOrgScopeUserPermission(ctx, req.authUser!, "view", projectId);
      if (isGlobalOrgScopeId(projectId)) {
        ctx.memberTemplateService.ensureStudioHumanMembersInGlobalScope();
      }
      const query = validateInput(
        ListOrgThreadsQuerySchema,
        req.query ?? {},
        "INVALID_THREADS_QUERY",
      );
      const actor = actorFromRequest(ctx, req);
      return {
        threads: ctx.orgMessageBus.listThreads(
          projectId,
          {
            ...actor,
            user: req.authUser!,
          },
          query,
        ),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/org/threads",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertOrgScopeVisible(ctx, req.authUser!, projectId);
      assertOrgScopePermission(ctx, req.authUser!, "message", projectId);
      if (isGlobalOrgScopeId(projectId)) {
        ctx.memberTemplateService.ensureStudioHumanMembersInGlobalScope();
      }
      const body = validateInput(CreateOrgThreadInputSchema, req.body);
      const actor = actorFromRequest(ctx, req);
      const thread = ctx.orgMessageBus.createThread(projectId, body, {
        ...actor,
        user: req.authUser!,
      });
      return reply.status(201).send({ thread });
    },
  );

  app.post(
    "/api/projects/:projectId/org/groups/dynamic",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertOrgScopeVisible(ctx, req.authUser!, projectId);
      assertOrgScopePermission(ctx, req.authUser!, "create_group", projectId);
      if (isGlobalOrgScopeId(projectId)) {
        ctx.memberTemplateService.ensureStudioHumanMembersInGlobalScope();
      }
      const body = validateInput(OrgCreateGroupInputSchema, req.body);
      const actor = actorFromRequest(ctx, req);
      const created = ctx.orgMessageBus.createDynamicGroupThread(projectId, body, {
        ...actor,
        user: req.authUser!,
      });
      return reply.status(201).send(created);
    },
  );

  app.post(
    "/api/projects/:projectId/org/threads/:threadId/conclude",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, threadId } = req.params as { projectId: string; threadId: string };
      assertOrgScopeVisible(ctx, req.authUser!, projectId);
      assertOrgScopePermission(ctx, req.authUser!, "message", projectId);
      const body = validateInput(
        OrgConcludeGroupInputSchema.omit({ threadId: true }),
        req.body ?? {},
      );
      const actor = actorFromRequest(ctx, req);
      const thread = ctx.orgMessageBus.getThread(projectId, threadId, {
        ...actor,
        user: req.authUser!,
      });
      const canConclude =
        isProjectOwnerUser(ctx, projectId, actor.userId, actor.memberId) ||
        ctx.memberOrgAclService.hasOrgPermission(req.authUser!, "create_group", projectId) ||
        thread.createdByMemberId === actor.memberId ||
        thread.ownerMemberId === actor.memberId;
      if (!canConclude) {
        throw new ServiceError("无权结束此动态群聊", 403, "GROUP_CONCLUDE_FORBIDDEN");
      }
      return ctx.orgMessageBus.concludeDynamicGroupThread(projectId, threadId, body, {
        ...actor,
        user: req.authUser!,
      });
    },
  );

  app.patch(
    "/api/projects/:projectId/org/threads/:threadId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, threadId } = req.params as { projectId: string; threadId: string };
      assertOrgScopeVisible(ctx, req.authUser!, projectId);
      assertOrgScopePermission(ctx, req.authUser!, "message", projectId);
      const body = validateInput(UpdateOrgThreadInputSchema, req.body ?? {});
      const actor = actorFromRequest(ctx, req);
      const thread = ctx.orgMessageBus.updateThread(projectId, threadId, body, {
        ...actor,
        user: req.authUser!,
      });
      return { thread };
    },
  );

  app.post(
    "/api/projects/:projectId/org/threads/:threadId/archive",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, threadId } = req.params as { projectId: string; threadId: string };
      assertOrgScopeVisible(ctx, req.authUser!, projectId);
      assertOrgScopePermission(ctx, req.authUser!, "message", projectId);
      const actor = actorFromRequest(ctx, req);
      const thread = ctx.orgMessageBus.archiveThread(projectId, threadId, {
        ...actor,
        user: req.authUser!,
      });
      return { thread };
    },
  );

  app.post(
    "/api/projects/:projectId/org/threads/:threadId/restore",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, threadId } = req.params as { projectId: string; threadId: string };
      assertOrgScopeVisible(ctx, req.authUser!, projectId);
      assertOrgScopePermission(ctx, req.authUser!, "message", projectId);
      const actor = actorFromRequest(ctx, req);
      const thread = ctx.orgMessageBus.restoreThread(projectId, threadId, {
        ...actor,
        user: req.authUser!,
      });
      return { thread };
    },
  );

  app.get(
    "/api/projects/:projectId/org/threads/:threadId/messages",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, threadId } = req.params as { projectId: string; threadId: string };
      assertOrgScopeVisible(ctx, req.authUser!, projectId);
      assertOrgScopeUserPermission(ctx, req.authUser!, "view", projectId);
      if (isGlobalOrgScopeId(projectId)) {
        ctx.memberTemplateService.ensureStudioHumanMembersInGlobalScope();
      }
      const q = (req.query ?? {}) as { messageId?: string; limit?: string };
      const actor = actorFromRequest(ctx, req);
      if (isDirectorHomeThread(ctx, projectId, threadId)) {
        try {
          ctx.orgMessageBus.backfillLegacyDispatchMessagesToHomeThread(projectId);
        } catch {
          // Non-fatal: still return existing org messages
        }
      }
      const msgId = typeof q.messageId === "string" ? q.messageId.trim() : "";
      if (msgId) {
        const detail = ctx.orgMessageBus.getThreadMessage(projectId, threadId, msgId, {
          ...actor,
          user: req.authUser!,
        });
        return {
          thread: detail.thread,
          message: detail.message,
          messages: [detail.message],
        };
      }
      const rawLimit = q.limit ? Number(q.limit) : undefined;
      const limit = rawLimit && Number.isFinite(rawLimit) ? rawLimit : undefined;
      return ctx.orgMessageBus.listThreadMessages(
        projectId,
        threadId,
        {
          ...actor,
          user: req.authUser!,
        },
        limit,
      );
    },
  );

  app.post(
    "/api/projects/:projectId/org/threads/:threadId/messages",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, threadId } = req.params as { projectId: string; threadId: string };
      assertOrgScopeVisible(ctx, req.authUser!, projectId);
      assertOrgScopePermission(ctx, req.authUser!, "message", projectId);
      if (isGlobalOrgScopeId(projectId)) {
        ctx.memberTemplateService.ensureStudioHumanMembersInGlobalScope();
      }
      const body = validateInput(ExtendedPostOrgMessageBodySchema, req.body);
      const actor = actorFromRequest(ctx, req);
      const actorCtx = { ...actor, user: req.authUser! };
      const uniqueAttachmentIds = Array.from(new Set(body.attachmentIds ?? []));
      const quotes = extractChatQuotesFromPayload({ quotes: body.quotes });
      if (
        !hasSendableChatQuoteContent(body.bodyMd, quotes) &&
        uniqueAttachmentIds.length === 0
      ) {
        throw new ServiceError(
          "请输入消息内容或至少附带一张图片",
          400,
          "VALIDATION_ERROR",
        );
      }

      const director = isDirectorHomeThread(ctx, projectId, threadId);
      const orgTables = getOrgScopedTables(projectId);

      // Check idempotency BEFORE resolving attachments or creating a new SupervisorMission
      if (body.idempotencyKey) {
        const existingRow = ctx.db
          .prepare(
            `SELECT id FROM ${orgTables.orgMessages}
             WHERE project_id = ? AND idempotency_key = ?
             LIMIT 1`,
          )
          .get(projectId, body.idempotencyKey) as { id: string } | undefined;
        if (existingRow) {
          const detail = ctx.orgMessageBus.getThreadMessage(
            projectId,
            threadId,
            existingRow.id,
            actorCtx,
          );
          const existingMissionId =
            typeof detail.message.payload.missionId === "string"
              ? detail.message.payload.missionId
              : undefined;
          return reply.status(200).send({
            message: detail.message,
            deliveries: [],
            deduplicated: true,
            ...(existingMissionId ? { missionId: existingMissionId } : {}),
          });
        }
      }

      const resolvedAttachments =
        uniqueAttachmentIds.length > 0
          ? ctx.schedulingOrchestrator.attachments.resolveAttachmentsForSend(
              projectId,
              uniqueAttachmentIds,
            )
          : [];
      const attachmentSummary = formatDispatchAttachmentSummary(resolvedAttachments);
      const laneText = deriveEffectiveTextWithQuotes(body.bodyMd, quotes);
      const effectiveBodyMd =
        body.bodyMd.trim() ||
        laneText.trim() ||
        attachmentSummary ||
        "发送了图片附件";

      const mergedPayloadBase: Record<string, unknown> = {
        ...(body.payload ?? {}),
        ...(body.mode !== undefined ? { interactionMode: body.mode } : {}),
        ...(resolvedAttachments.length > 0 ? { attachments: resolvedAttachments } : {}),
        ...(quotes.length > 0 ? { quotes } : {}),
      };

      if (!director) {
        const res = ctx.orgMessageBus.postMessage(
          projectId,
          threadId,
          {
            msgType: body.msgType,
            subject: body.subject,
            bodyMd: effectiveBodyMd,
            replyToMessageId: body.replyToMessageId,
            workItemId: body.workItemId,
            recipientMemberIds: body.recipientMemberIds,
            payload: mergedPayloadBase,
            idempotencyKey: body.idempotencyKey,
            expectedThreadVersion: body.expectedThreadVersion,
            hasNeedsYou: body.hasNeedsYou,
            ...(body.mentions !== undefined ? { mentions: body.mentions } : {}),
          },
          actorCtx,
        );
        if (uniqueAttachmentIds.length > 0 && !res.deduplicated) {
          ctx.schedulingOrchestrator.attachments.bindAttachmentsToWorkerTrigger(
            projectId,
            res.message.id,
            uniqueAttachmentIds,
          );
        }
        return reply.status(res.deduplicated ? 200 : 201).send(res);
      }

      // Unified director home thread path (always active)
      try {
        ctx.orgMessageBus.backfillLegacyDispatchMessagesToHomeThread(projectId);
      } catch {
        // Non-fatal
      }

      const project = ctx.projectService.requireProjectById(projectId);
      const settings = ctx.schedulingOrchestrator.readSettingsSnapshot();
      const activeExplorePlan =
        ctx.schedulingOrchestrator.harness.getActivePlanForProject(projectId);
      const classification = classifyIntentLane({
        text: laneText,
        mode: body.mode,
        trustLevel: settings.trustLevel,
        hasImages: resolvedAttachments.length > 0,
        engineType: project.engineType,
        hasActiveExplorePlan: Boolean(activeExplorePlan),
      });

      // 1. 0-token fast path (never wakes LLM)
      if (
        body.msgType === "chat" &&
        quotes.length === 0 &&
        body.mode !== "explore" &&
        !body.replyToMessageId
      ) {
        const fastTriggerId = `fast-${crypto.randomUUID().slice(0, 12)}`;
        const fast = ctx.schedulingOrchestrator.engine.tryDeterministicFastRoute(
          projectId,
          body.bodyMd || attachmentSummary,
          fastTriggerId,
        );
        if (fast.handled) {
          if (fast.ticketIds) {
            for (const tid of fast.ticketIds) {
              ctx.schedulingOrchestrator.syncTicketProjection(tid);
            }
          }
          const recorded = ctx.orgMessageBus.recordFastPathExchangeInThread(
            projectId,
            threadId,
            {
              userBodyMd: effectiveBodyMd,
              userPayload: {
                ...mergedPayloadBase,
                intentLane: classification.lane,
              },
              replyBodyMd: fast.summary ?? null,
              replyAuthorMemberId: director.memberId,
              action: fast.action,
              idempotencyKey: body.idempotencyKey ?? null,
              author: actorCtx,
              workItemId: body.workItemId ?? null,
            },
          );
          if (uniqueAttachmentIds.length > 0 && !recorded.deduplicated) {
            ctx.schedulingOrchestrator.attachments.bindAttachmentsToWorkerTrigger(
              projectId,
              recorded.userMessage.id,
              uniqueAttachmentIds,
            );
          }
          ctx.schedulingOrchestrator.syncProjectThreadState(projectId);
          ctx.schedulingOrchestrator.deps.onBroadcastDispatchUpdated?.(projectId);
          return reply.status(recorded.deduplicated ? 200 : 201).send({
            message: recorded.userMessage,
            replyMessage: recorded.replyMessage,
            deliveries: [],
            deduplicated: recorded.deduplicated,
            fastPath: true,
            fastAction: fast.action,
            fastSummary: fast.summary ?? null,
          });
        }
      }

      // 2. Explicit mode === "explore" goes straight to explore_turn (0 wasted director turns)
      if (body.mode === "explore") {
        const nextGoal = effectiveBodyMd.replace(/\s+/g, " ").trim().slice(0, 180);
        const recorded = ctx.orgMessageBus.recordFastPathExchangeInThread(
          projectId,
          threadId,
          {
            userBodyMd: effectiveBodyMd,
            userPayload: {
              ...mergedPayloadBase,
              intentLane: classification.lane,
              interactionMode: "explore",
            },
            idempotencyKey: body.idempotencyKey ?? null,
            author: actorCtx,
            workItemId: body.workItemId ?? null,
          },
        );
        if (uniqueAttachmentIds.length > 0 && !recorded.deduplicated) {
          ctx.schedulingOrchestrator.attachments.bindAttachmentsToWorkerTrigger(
            projectId,
            recorded.userMessage.id,
            uniqueAttachmentIds,
          );
        }
        const editableActivePlan =
          activeExplorePlan && !isExplorePlanConverted(activeExplorePlan)
            ? activeExplorePlan
            : null;
        const draftPlan = editableActivePlan
          ? ctx.schedulingOrchestrator.harness.createOrUpdatePlan({
              id: editableActivePlan.id,
              projectId,
              lane: classification.lane,
              title: editableActivePlan.title,
              revising: true,
            })
          : ctx.schedulingOrchestrator.harness.createOrUpdatePlan({
              projectId,
              lane: classification.lane,
              status: "exploring",
              title: nextGoal.slice(0, 60) || "创意报告草案",
              summary: nextGoal,
              proposalMd: "",
              revising: true,
            });
        ctx.schedulingOrchestrator.state.activeExplorePlanIdsByProject.set(
          projectId,
          draftPlan.id,
        );
        ctx.schedulingOrchestrator.effects.enqueue(
          "explore_turn",
          `${projectId}:explore:${recorded.userMessage.id}`,
          {
            projectId,
            triggerId: recorded.userMessage.id,
            text: body.bodyMd || effectiveBodyMd,
            lane: classification.lane,
            planId: draftPlan.id,
            ...(quotes.length > 0 ? { quotes } : {}),
            ...(uniqueAttachmentIds.length > 0 ? { attachmentIds: uniqueAttachmentIds } : {}),
          },
        );
        try {
          const cardPayload = ctx.schedulingOrchestrator.buildCreativeReportCardPayload(
            projectId,
            draftPlan,
            true,
          );
          ctx.orgMessageBus.postStructuredCardToThread({
            projectId,
            threadId,
            cardKind: "explore_plan_card",
            subject: draftPlan.title,
            bodyMd: `正在整理创意报告 v${draftPlan.revision}：《${draftPlan.title}》`,
            payload: {
              planId: draftPlan.id,
              cardStatus: cardPayload.status,
              exploreTurn: true,
              creativeReportCard: cardPayload,
            },
            idempotencyKey: `card:explore_plan_card:${draftPlan.id}`,
            onDuplicate: "update",
          });
        } catch {
          // Non-fatal
        }
        ctx.schedulingOrchestrator.effects.kick();
        ctx.schedulingOrchestrator.syncProjectThreadState(projectId);
        ctx.schedulingOrchestrator.deps.onBroadcastDispatchUpdated?.(projectId);
        return reply.status(recorded.deduplicated ? 200 : 201).send({
          message: recorded.userMessage,
          deliveries: [],
          deduplicated: recorded.deduplicated,
          explorePlanId: draftPlan.id,
          mode: "explore",
        });
      }

      // 3. Normal director home thread request: attach or auto-create SupervisorMission
      const missionService = ctx.botTurnRunner.getMissionService();
      const rawMissionId =
        body.missionId ??
        (typeof body.payload?.missionId === "string" && body.payload.missionId.trim()
          ? body.payload.missionId.trim()
          : null);
      let missionId: string | null = null;
      let createdMission = false;
      let skipMissionInherit = false;
      if (rawMissionId) {
        const existingMission = missionService.getMission(projectId, rawMissionId);
        if (!existingMission) {
          throw new ServiceError(
            `Mission '${rawMissionId}' not found in project '${projectId}'`,
            404,
            "MISSION_NOT_FOUND",
          );
        }
        missionId = existingMission.id;
      } else if (ACTIONABLE_HOME_MSG_TYPES.has(body.msgType)) {
        const isExplicitTaskMsg = body.msgType === "assign" || body.msgType === "handoff";
        const isSmalltalk =
          !isExplicitTaskMsg &&
          quotes.length === 0 &&
          uniqueAttachmentIds.length === 0 &&
          isGreetingOrSmalltalkMessage(effectiveBodyMd);
        if (isSmalltalk) {
          skipMissionInherit = true;
        } else {
          const mission = missionService.createMission({
            projectId,
            scopeKind: "project",
            originThreadId: threadId,
            ownerMemberId: director.memberId,
            requestedByUserId: actor.userId,
            title: effectiveBodyMd.replace(/\s+/g, " ").trim().slice(0, 80) || "新任务",
            originalRequestText: effectiveBodyMd,
            status: "open",
          });
          missionId = mission.id;
          createdMission = true;
        }
      }

      if (missionId) {
        ctx.db
          .prepare(
            `UPDATE org_threads
             SET mission_id = ?, updated_at = ?
             WHERE id = ? AND project_id = ?`,
          )
          .run(missionId, Date.now(), threadId, projectId);
      }

      const res = ctx.orgMessageBus.postMessage(
        projectId,
        threadId,
        {
          msgType: body.msgType,
          subject: body.subject,
          bodyMd: effectiveBodyMd,
          replyToMessageId: body.replyToMessageId,
          workItemId: body.workItemId,
          recipientMemberIds: body.recipientMemberIds,
          payload: {
            ...mergedPayloadBase,
            intentLane: classification.lane,
            ...(missionId ? { missionId } : {}),
            ...(skipMissionInherit ? { skipMissionInherit: true } : {}),
          },
          idempotencyKey: body.idempotencyKey,
          expectedThreadVersion: body.expectedThreadVersion,
          hasNeedsYou: body.hasNeedsYou,
          ...(body.mentions !== undefined ? { mentions: body.mentions } : {}),
        },
        actorCtx,
      );
      if (createdMission && missionId && !res.deduplicated) {
        ctx.db
          .prepare(
            `UPDATE supervisor_missions
             SET origin_message_id = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(res.message.id, Date.now(), missionId);
      }
      if (uniqueAttachmentIds.length > 0 && !res.deduplicated) {
        ctx.schedulingOrchestrator.attachments.bindAttachmentsToWorkerTrigger(
          projectId,
          res.message.id,
          uniqueAttachmentIds,
        );
      }
      return reply.status(res.deduplicated ? 200 : 201).send({
        ...res,
        ...(missionId ? { missionId } : {}),
      });
    },
  );

  app.post(
    "/api/org/deliveries/mark-all-read",
    { preHandler: userGuard },
    async (req) => {
      const body = validateInput(
        z.object({ projectId: z.string().trim().min(1).optional() }),
        req.body ?? {},
      );
      const actor = actorFromRequest(ctx, req);
      const updatedCount = ctx.orgMessageBus.markAllDeliveriesRead(
        actor.memberId,
        actor.userId,
        body.projectId,
      );
      return { ok: true, updatedCount };
    },
  );

  app.post(
    "/api/org/deliveries/:messageId/:action",
    { preHandler: userGuard },
    async (req) => {
      const { messageId, action } = req.params as { messageId: string; action: string };
      if (action !== "read" && action !== "act" && action !== "dismiss") {
        throw new ServiceError("Invalid delivery action", 400, "INVALID_DELIVERY_ACTION");
      }
      const body = validateInput(UpdateOrgDeliveryInputSchema, req.body ?? {});
      const actor = actorFromRequest(ctx, req);
      return {
        delivery: ctx.orgMessageBus.updateDeliveryStatus(
          messageId,
          actor.memberId,
          actor.userId,
          action,
          body.expectedVersion,
        ),
      };
    },
  );

  app.get(
    "/api/projects/:projectId/org/director/digest",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const q = (req.query ?? {}) as { windowHours?: string };
      const windowHours = q.windowHours ? Number(q.windowHours) : undefined;
      return {
        digest: ctx.directorDigestService.generateProjectDigest(projectId, {
          ...(windowHours && Number.isFinite(windowHours) ? { windowHours } : {}),
        }),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/org/director/digest/deliver",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "message", projectId);
      const body = validateInput(
        z.object({ force: z.boolean().optional(), windowHours: z.number().int().min(1).max(168).optional() }),
        req.body ?? {},
      );
      return ctx.directorDigestService.deliverDailyDigest(projectId, {
        force: body.force ?? true,
        windowHours: body.windowHours,
        actorUserId: req.authUser!.id,
      });
    },
  );
}
