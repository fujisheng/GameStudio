import crypto from "node:crypto";
import fs from "node:fs";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  DISPATCH_IMAGE_MAX_BYTES,
  ResolveDispatchDecisionSchema,
  SendDispatchMessageSchema,
  classifyIntentLane,
  deriveEffectiveTextWithQuotes,
  extractChatQuotesFromPayload,
  hasSendableChatQuoteContent,
  isBotMemberKind,
  isExplorePlanConverted,
  isGreetingOrSmalltalkMessage,
} from "@gamestudio/protocol";
import { formatDispatchAttachmentSummary } from "../../../services/dispatch-attachment-service.js";
import { mapThreadRow } from "../../../services/dispatcher/mappers.js";
import type { ThreadRow } from "../../../services/dispatcher/types.js";
import { ServiceError } from "../../../services/json-helpers.js";
import {
  assertProjectVisible,
  assertUserPermission,
  requireUserSession,
  validateInput,
  type AppContext,
} from "../../middleware.js";

const UpdateThreadSettingsSchema = z.object({
  dispatcherAgent: z.string().trim().min(1).nullable().optional(),
  dispatcherModel: z.string().nullable().optional(),
  status: z
    .enum([
      "idle",
      "planning",
      "working",
      "needs_you",
      "new_outcome",
      "error",
      "paused",
    ])
    .optional(),
});

const GetExecutionTraceQuerySchema = z.object({
  capsuleMessageId: z.string().trim().min(1).optional(),
  scope: z.enum(["latest", "all"]).optional(),
  ticketId: z.string().trim().min(1).optional(),
  workItemId: z.string().trim().min(1).optional(),
});

const GetDispatchStateQuerySchema = z.object({
  messageLimit: z.coerce.number().int().min(1).max(200).optional(),
});

const ListDispatchMessagesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  beforeCursor: z.string().trim().min(1).max(200).optional(),
  afterCursor: z.string().trim().min(1).max(200).optional(),
  aroundMessageId: z.string().trim().min(1).max(200).optional(),
});

/** 注册项目级调度会话、执行轨迹、纯只读决策列表与显式对账/恢复/压缩路由 */
export function registerProjectThreadRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): void {
  const userGuard = requireUserSession(ctx);

  app.get(
    "/api/projects/:projectId/dispatch",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = validateInput(GetDispatchStateQuerySchema, req.query ?? {});
      return ctx.dispatcherService.getThreadStateAsync(projectId, {
        messageLimit: query.messageLimit,
      });
    },
  );

  app.get(
    "/api/projects/:projectId/dispatch/messages",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = validateInput(
        ListDispatchMessagesQuerySchema,
        req.query ?? {},
      );
      return ctx.dispatcherService.listDispatchMessages(projectId, query);
    },
  );

  app.get(
    "/api/projects/:projectId/dispatch/trace",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const query = validateInput(
        GetExecutionTraceQuerySchema,
        req.query ?? {},
      );
      return ctx.dispatcherService.getProjectExecutionTrace(projectId, {
        capsuleMessageId: query.capsuleMessageId,
        scope: query.scope,
        ticketId: query.ticketId,
        workItemId: query.workItemId,
      });
    },
  );

  // Strictly read-only query; stale decision reconciliation lives on POST /decisions/reconcile
  app.get(
    "/api/projects/:projectId/decisions",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const q = (req.query ?? {}) as { includeLegacyInbox?: string };
      const includeLegacyInbox =
        q.includeLegacyInbox !== "false" && q.includeLegacyInbox !== "0";
      const canManageOrg = ctx.memberOrgAclService.hasOrgPermission(
        req.authUser!,
        "manage_org",
        projectId,
      );
      return ctx.dispatcherService.getProjectDecisions(projectId, {
        includeLegacyInbox,
        canManageOrg,
        workItemService: ctx.workItemService,
        orgGraphService: ctx.orgGraphService,
        gateService: ctx.gateService,
        blockerService: ctx.blockerService,
      });
    },
  );

  // Explicit write entry to reconcile stale decision cards for a project
  app.post(
    "/api/projects/:projectId/decisions/reconcile",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      return ctx.dispatcherService.reconcileStaleDecisions(projectId);
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/attachments",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);

      let filePart;
      try {
        filePart = await req.file({
          limits: {
            fileSize: DISPATCH_IMAGE_MAX_BYTES,
            files: 1,
          },
        });
      } catch (err) {
        if (
          err &&
          typeof err === "object" &&
          "code" in err &&
          (err as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE"
        ) {
          throw new ServiceError(
            `单张图片不能超过 ${Math.round(DISPATCH_IMAGE_MAX_BYTES / (1024 * 1024))}MB`,
            413,
            "IMAGE_TOO_LARGE",
          );
        }
        throw err;
      }

      if (!filePart) {
        throw new ServiceError(
          "请先选择要上传的图片文件",
          400,
          "MISSING_UPLOAD_FILE",
        );
      }

      const attachment = await ctx.dispatcherService.saveDispatchImageAttachment({
        projectId,
        uploadedByUserId: req.authUser!.id,
        fileName: filePart.filename || "image.png",
        mimeType: filePart.mimetype || "application/octet-stream",
        fileStream: filePart.file,
      });
      return reply.status(201).send({ attachment });
    },
  );

  app.get(
    "/api/projects/:projectId/dispatch/attachments/:attachmentId",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, attachmentId } = req.params as {
        projectId: string;
        attachmentId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);

      const resolved = ctx.dispatcherService.getDispatchAttachmentFile(
        projectId,
        attachmentId,
      );
      const safeAsciiName = resolved.attachment.name.replace(
        /[^\x20-\x7e]|["\\]/g,
        "_",
      );
      const encodedName = encodeURIComponent(resolved.attachment.name);
      reply.header("Content-Type", resolved.attachment.mimeType);
      reply.header("X-Content-Type-Options", "nosniff");
      reply.header("Content-Security-Policy", "sandbox; default-src 'none'");
      reply.header("Cache-Control", "private, max-age=300");
      reply.header(
        "Content-Disposition",
        `inline; filename="${safeAsciiName}"; filename*=UTF-8''${encodedName}`,
      );
      return reply.send(fs.createReadStream(resolved.absPath));
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/messages",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const rawBody =
        req.body && typeof req.body === "object"
          ? (req.body as Record<string, unknown>)
          : {};
      const unifiedHeaderRaw = req.headers["x-gs-unified-supervisor"];
      const unifiedHeaderVal = Array.isArray(unifiedHeaderRaw)
        ? unifiedHeaderRaw[0]
        : unifiedHeaderRaw;
      const headerOptIn =
        typeof unifiedHeaderVal === "string" &&
        (unifiedHeaderVal.trim() === "1" ||
          unifiedHeaderVal.trim().toLowerCase() === "true");
      const cutoverEnabled =
        rawBody.unified === true ||
        headerOptIn ||
        ctx.orgMessageBus.isUnifiedSupervisorChatEnabled();

      const body = validateInput(SendDispatchMessageSchema, req.body);
      const authorMemberId = ctx.memberIdentityService.resolveMemberIdForUser(
        req.authUser,
        ctx.producerMemberId,
      );

      const director = cutoverEnabled
        ? ctx.memberProfileService.getProjectDirectorMember(projectId)
        : null;
      const hasActiveDirectorBot = Boolean(director && isBotMemberKind(director.kind));

      if (cutoverEnabled && hasActiveDirectorBot && director) {
        const project = ctx.projectService.requireProjectById(projectId);
        ctx.schedulingOrchestrator.ensureThreadRow(projectId);
        const quotes = extractChatQuotesFromPayload({ quotes: body.quotes });
        const resolvedAttachments =
          ctx.schedulingOrchestrator.attachments.resolveAttachmentsForSend(
            projectId,
            body.attachmentIds,
          );
        if (
          !hasSendableChatQuoteContent(body.text, quotes) &&
          resolvedAttachments.length === 0
        ) {
          throw new ServiceError(
            "请输入消息内容或至少附带一张图片",
            400,
            "VALIDATION_ERROR",
          );
        }

        const settings = ctx.schedulingOrchestrator.readSettingsSnapshot();
        const activeExplorePlan =
          ctx.schedulingOrchestrator.harness.getActivePlanForProject(projectId);
        const laneText = deriveEffectiveTextWithQuotes(body.text, quotes);
        const classification = classifyIntentLane({
          text: laneText,
          mode: body.mode,
          trustLevel: settings.trustLevel,
          hasImages: resolvedAttachments.length > 0,
          engineType: project.engineType,
          hasActiveExplorePlan: Boolean(activeExplorePlan),
        });
        const attachmentSummary = formatDispatchAttachmentSummary(resolvedAttachments);
        const effectiveBodyMd =
          body.text.trim() ||
          laneText.trim() ||
          attachmentSummary ||
          "发送了图片附件";
        const boundAttachments = resolvedAttachments;
        const attachmentIdList = boundAttachments.map((a) => a.id);

        try {
          ctx.orgMessageBus.backfillLegacyDispatchMessagesToHomeThread(projectId);
        } catch {
          // Non-fatal: continue unified send on director home thread
        }
        const homeThread = ctx.orgMessageBus.ensureHomeThread(
          projectId,
          director.memberId,
          director.displayName?.trim() || "项目总管对话",
        );
        const actor = {
          userId: req.authUser!.id,
          memberId: authorMemberId,
          user: req.authUser!,
        };
        const now = Date.now();

        const readMappedThread = (extra?: Record<string, unknown>) => {
          const row = ctx.orgMessageBus.getProjectDispatchThreadRow(projectId) as
            | ThreadRow
            | undefined;
          const mapped = row
            ? mapThreadRow(row)
            : {
                projectId,
                orcaRepoPath: null,
                dispatcherAgent: null,
                dispatcherModel: null,
                status: "idle" as const,
                activeGoal: "",
                latestDigest: "",
                lastError: null,
                createdAt: now,
                updatedAt: now,
              };
          return { ...mapped, orgThreadId: homeThread.id, ...(extra ?? {}) };
        };

        // 1. Deterministic 0-token fast path
        if (quotes.length === 0 && body.mode !== "explore") {
          const fastTriggerId = `fast-${crypto.randomUUID().slice(0, 12)}`;
          const fast = ctx.schedulingOrchestrator.engine.tryDeterministicFastRoute(
            projectId,
            body.text || attachmentSummary,
            fastTriggerId,
          );
          if (fast.handled) {
            if (fast.ticketIds) {
              for (const tid of fast.ticketIds) {
                ctx.schedulingOrchestrator.syncTicketProjection(tid);
              }
            }
            const userPayload: Record<string, unknown> = {
              ...(boundAttachments.length > 0 ? { attachments: boundAttachments } : {}),
              intentLane: classification.lane,
              ...(body.mode ? { interactionMode: body.mode } : {}),
              source: "unified_supervisor_dispatch",
            };
            const recorded = ctx.orgMessageBus.recordFastPathExchangeInThread(
              projectId,
              homeThread.id,
              {
                userBodyMd: effectiveBodyMd,
                userPayload,
                replyBodyMd: fast.summary ?? null,
                replyAuthorMemberId: director.memberId,
                action: fast.action,
                author: actor,
              },
            );
            if (attachmentIdList.length > 0) {
              ctx.schedulingOrchestrator.attachments.bindAttachmentsToWorkerTrigger(
                projectId,
                recorded.userMessage.id,
                attachmentIdList,
              );
            }
            ctx.schedulingOrchestrator.syncProjectThreadState(projectId);
            ctx.schedulingOrchestrator.deps.onBroadcastDispatchUpdated?.(projectId);
            return reply.status(202).send({
              userMessage: {
                id: recorded.userMessage.id,
                projectId,
                role: "user",
                kind: "text",
                contentMd: body.text,
                payload: userPayload,
                status: "sent",
                decisionChoice: null,
                authorUserId: req.authUser!.id,
                authorMemberId,
                createdAt: recorded.userMessage.createdAt,
                resolvedAt: null,
              },
              thread: readMappedThread(),
              receipt: {
                messageId: recorded.userMessage.id,
                routeTarget: "fast_command",
                lane: classification.lane,
                reason: classification.reason,
                orgThreadId: homeThread.id,
                fastPath: true,
              },
            });
          }
        }

        // 2. Explicit mode === "explore" goes directly to explore_turn (0 wasted director turns)
        if (body.mode === "explore") {
          const nextGoal = effectiveBodyMd.replace(/\s+/g, " ").trim().slice(0, 180);
          const userPayload: Record<string, unknown> = {
            ...(boundAttachments.length > 0 ? { attachments: boundAttachments } : {}),
            ...(quotes.length > 0 ? { quotes } : {}),
            intentLane: classification.lane,
            interactionMode: "explore",
            source: "unified_supervisor_dispatch",
          };
          const recorded = ctx.orgMessageBus.recordFastPathExchangeInThread(
            projectId,
            homeThread.id,
            {
              userBodyMd: effectiveBodyMd,
              userPayload,
              author: actor,
            },
          );
          if (attachmentIdList.length > 0) {
            ctx.schedulingOrchestrator.attachments.bindAttachmentsToWorkerTrigger(
              projectId,
              recorded.userMessage.id,
              attachmentIdList,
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
          ctx.orgMessageBus.markDispatchThreadPlanning(
            projectId,
            nextGoal,
            "正在创意报告中梳理构想…",
            now,
          );
          ctx.schedulingOrchestrator.effects.enqueue(
            "explore_turn",
            `${projectId}:explore:${recorded.userMessage.id}`,
            {
              projectId,
              triggerId: recorded.userMessage.id,
              text: body.text || effectiveBodyMd,
              lane: classification.lane,
              planId: draftPlan.id,
              ...(quotes.length > 0 ? { quotes } : {}),
              ...(attachmentIdList.length > 0 ? { attachmentIds: attachmentIdList } : {}),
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
              threadId: homeThread.id,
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
            // Non-fatal: explore_turn already queued
          }
          ctx.schedulingOrchestrator.effects.kick();
          ctx.schedulingOrchestrator.deps.onBroadcastDispatchUpdated?.(projectId);
          return reply.status(202).send({
            userMessage: {
              id: recorded.userMessage.id,
              projectId,
              role: "user",
              kind: "text",
              contentMd: body.text,
              payload: userPayload,
              status: "sent",
              decisionChoice: null,
              authorUserId: req.authUser!.id,
              authorMemberId,
              createdAt: recorded.userMessage.createdAt,
              resolvedAt: null,
            },
            thread: readMappedThread(),
            receipt: {
              messageId: recorded.userMessage.id,
              routeTarget: "explore",
              lane: classification.lane,
              reason: classification.reason,
              orgThreadId: homeThread.id,
              planId: draftPlan.id,
            },
          });
        }

        // 3. Unified supervisor single-brain path (NO mirrorDispatchMentions, NO route_turn)
        const nextGoal = effectiveBodyMd.replace(/\s+/g, " ").trim().slice(0, 180);
        const isSmalltalk =
          quotes.length === 0 &&
          boundAttachments.length === 0 &&
          isGreetingOrSmalltalkMessage(effectiveBodyMd);
        const mission = isSmalltalk
          ? null
          : ctx.botTurnRunner.getMissionService().createMission({
              projectId,
              scopeKind: "project",
              originThreadId: homeThread.id,
              ownerMemberId: director.memberId,
              requestedByUserId: req.authUser!.id,
              title: nextGoal.slice(0, 80) || "新任务",
              originalRequestText: effectiveBodyMd,
              status: "open",
            });
        if (mission) {
          ctx.orgMessageBus.bindThreadMission(projectId, homeThread.id, mission.id, now);
        }

        const userPayload: Record<string, unknown> = {
          ...(mission ? { missionId: mission.id } : { skipMissionInherit: true }),
          intentLane: classification.lane,
          ...(body.mode ? { interactionMode: body.mode } : {}),
          ...(boundAttachments.length > 0 ? { attachments: boundAttachments } : {}),
          ...(quotes.length > 0 ? { quotes } : {}),
          source: "unified_supervisor_dispatch",
        };
        const posted = ctx.orgMessageBus.postMessage(
          projectId,
          homeThread.id,
          {
            msgType: "chat",
            subject: "",
            bodyMd: effectiveBodyMd,
            payload: userPayload,
          },
          actor,
        );
        if (mission) {
          ctx.orgMessageBus.setMissionOriginMessage(mission.id, posted.message.id, Date.now());
        }
        if (attachmentIdList.length > 0) {
          ctx.schedulingOrchestrator.attachments.bindAttachmentsToWorkerTrigger(
            projectId,
            posted.message.id,
            attachmentIdList,
          );
        }
        ctx.orgMessageBus.markDispatchThreadPlanning(
          projectId,
          nextGoal,
          "已交由项目主管统一会话处理",
          now,
        );
        ctx.schedulingOrchestrator.deps.onBroadcastDispatchUpdated?.(projectId);

        return reply.status(202).send({
          userMessage: {
            id: posted.message.id,
            projectId,
            role: "user",
            kind: "text",
            contentMd: body.text,
            payload: posted.message.payload,
            status: "sent",
            decisionChoice: null,
            authorUserId: req.authUser!.id,
            authorMemberId,
            createdAt: posted.message.createdAt,
            resolvedAt: null,
          },
          thread: readMappedThread(mission ? { missionId: mission.id } : undefined),
          receipt: {
            messageId: posted.message.id,
            routeTarget: "coordinator",
            lane: classification.lane,
            reason: classification.reason,
            ...(mission ? { missionId: mission.id } : {}),
            orgThreadId: homeThread.id,
          },
        });
      }

      const sendOpts = {
        ...(body.mode !== undefined ? { mode: body.mode } : {}),
        ...(body.quotes?.length ? { quotes: body.quotes } : {}),
        author: { userId: req.authUser!.id, memberId: authorMemberId },
      };
      const result = ctx.dispatcherService.sendUserMessage(
        projectId,
        body.text,
        body.attachmentIds,
        sendOpts,
      );
      try {
        ctx.orgMessageBus.mirrorDispatchMentions(
          projectId,
          body.text,
          { userId: req.authUser!.id, memberId: authorMemberId },
          result.receipt.messageId,
        );
      } catch {
        // Non-fatal: classic dispatch send already succeeded
      }
      return reply.status(202).send(result);
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/decisions/:messageId/resolve",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, messageId } = req.params as {
        projectId: string;
        messageId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(ResolveDispatchDecisionSchema, req.body);
      const actorMemberId = ctx.memberIdentityService.resolveMemberIdForUser(
        req.authUser,
        ctx.producerMemberId,
      );
      return ctx.dispatcherService.resolveDecision(
        projectId,
        messageId,
        body,
        undefined,
        { userId: req.authUser!.id, memberId: actorMemberId },
      );
    },
  );

  app.patch(
    "/api/projects/:projectId/dispatch/settings",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "project_manage", projectId);
      const body = validateInput(UpdateThreadSettingsSchema, req.body);
      const thread = ctx.dispatcherService.updateProjectThreadSettings(
        projectId,
        body,
      );
      return {
        thread,
        pendingCoordinatorSwitch:
          ctx.dispatcherService.getPendingCoordinatorSwitch(projectId),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/recover",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      return ctx.dispatcherService.recoverInterruptedThread(projectId);
    },
  );

  app.post(
    "/api/projects/:projectId/dispatch/compact",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      return ctx.dispatcherService.compactProjectHistory(projectId);
    },
  );

  app.get(
    "/api/projects/:projectId/dispatch/metrics",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return ctx.dispatcherService.getProjectMetrics(projectId);
    },
  );
}
