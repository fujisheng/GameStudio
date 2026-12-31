import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  AddWorkItemDependencyInputSchema,
  AnswerWorkItemInputSchema,
  AskHumanWorkItemInputSchema,
  ClaimWorkItemInputSchema,
  ConvertSessionToWorkItemInputSchema,
  CreateTaskDecisionInputSchema,
  CreateWorkItemChecklistInputSchema,
  CreateWorkItemInputSchema,
  LinkSessionToWorkItemInputSchema,
  PromoteTaskDecisionInputSchema,
  SessionPurposeSchema,
  TaskLifecycleStageSchema,
  TransitionWorkItemInputSchema,
  UpdateTaskDecisionInputSchema,
  UpdateWorkItemChecklistInputSchema,
  UpdateWorkItemInputSchema,
  UpsertWorkItemDocLinkInputSchema,
  WorkItemLinkKindSchema,
  WorkItemPrioritySchema,
  WorkItemStatusSchema,
  WorkItemTypeSchema,
} from "@gamestudio/protocol";
import {
  assertProjectVisible,
  assertUserPermission,
  validateInput,
  type AppContext,
} from "../../middleware.js";
import { actorFromRequest, type OrgRouteGuards } from "./shared.js";

/** Registers Work Items routes (30 routes). */
export function registerOrgWorkItemRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  guards: OrgRouteGuards,
): void {
  const { userGuard, bridgeReadGuard, bridgeItemsGuard } = guards;

  app.get("/api/projects/:projectId/work-items", { preHandler: bridgeReadGuard }, async (req) => {
    const { projectId } = req.params as { projectId: string };
    assertProjectVisible(ctx, req.authUser!, projectId);
    assertUserPermission(ctx, req.authUser!, "view", projectId);
    const q = (req.query ?? {}) as Record<string, string | undefined>;
    return {
      items: ctx.workItemService.listWorkItems(projectId, {
        status:
          q.status && q.status !== "all"
            ? validateInput(WorkItemStatusSchema, q.status, "INVALID_STATUS_FILTER")
            : "all",
        lifecycleStage:
          q.lifecycleStage && q.lifecycleStage !== "all"
            ? validateInput(TaskLifecycleStageSchema, q.lifecycleStage, "INVALID_STAGE_FILTER")
            : "all",
        assigneeMemberId: q.assigneeMemberId,
        ownerMemberId: q.ownerMemberId,
        unclaimedOnly: q.unclaimedOnly === "true",
        itemType:
          q.itemType && q.itemType !== "all"
            ? validateInput(WorkItemTypeSchema, q.itemType, "INVALID_TYPE_FILTER")
            : "all",
        priority:
          q.priority && q.priority !== "all"
            ? validateInput(WorkItemPrioritySchema, q.priority, "INVALID_PRIORITY_FILTER")
            : "all",
        missionId: q.missionId,
        phaseName: q.phaseName,
        label: q.label,
        q: q.q,
        includeArchived: q.includeArchived === "true",
        onlyArchived: q.onlyArchived === "true",
      }),
    };
  });

  app.post("/api/projects/:projectId/work-items", { preHandler: bridgeItemsGuard }, async (req, reply) => {
    const { projectId } = req.params as { projectId: string };
    assertProjectVisible(ctx, req.authUser!, projectId);
    ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
    const body = validateInput(
      CreateWorkItemInputSchema.extend({ notifyAssignee: z.boolean().optional() }),
      req.body,
    );
    const { notifyAssignee, ...createInput } = body;
    const item = ctx.workItemService.createWorkItem(
      projectId,
      createInput,
      actorFromRequest(ctx, req),
      { notifyAssignee },
    );
    return reply.status(201).send({ item });
  });

  app.get(
    "/api/projects/:projectId/work-items/:itemId",
    { preHandler: bridgeReadGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const q = (req.query ?? {}) as { includeDiff?: string };
      const includeDiff = q.includeDiff === "true" || q.includeDiff === "1";
      return ctx.workItemService.getWorkItemDetail(
        projectId,
        itemId,
        includeDiff
          ? {
              includeDiff: true,
              getDiffFiles: (tid) =>
                ctx.dispatcherService.getProjectTaskReportDiffFiles(projectId, tid),
            }
          : undefined,
      );
    },
  );

  app.patch(
    "/api/projects/:projectId/work-items/:itemId",
    { preHandler: bridgeItemsGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const body = validateInput(
        UpdateWorkItemInputSchema.extend({ notifyAssignee: z.boolean().optional() }),
        req.body,
      );
      return {
        item: ctx.workItemService.updateWorkItem(projectId, itemId, body, actorFromRequest(ctx, req)),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/claim",
    { preHandler: bridgeItemsGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "claim", projectId);
      const body = validateInput(ClaimWorkItemInputSchema, req.body);
      return {
        item: ctx.workItemService.claimWorkItem(projectId, itemId, body, actorFromRequest(ctx, req)),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/unclaim",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "claim", projectId);
      const body = validateInput(
        z.object({ expectedVersion: z.number().int().positive() }),
        req.body,
      );
      return {
        item: ctx.workItemService.unclaimWorkItem(
          projectId,
          itemId,
          body.expectedVersion,
          actorFromRequest(ctx, req),
        ),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/assign",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "assign", projectId);
      const body = validateInput(
        z.object({
          expectedVersion: z.number().int().positive(),
          assigneeMemberId: z.string().trim().min(1).nullable(),
          notifyAssignee: z.boolean().optional().default(true),
        }),
        req.body,
      );
      return {
        item: ctx.workItemService.assignWorkItem(projectId, itemId, body, actorFromRequest(ctx, req)),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/transition",
    { preHandler: bridgeItemsGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const body = validateInput(TransitionWorkItemInputSchema, req.body);
      return {
        item: ctx.workItemService.transitionWorkItem(
          projectId,
          itemId,
          body,
          actorFromRequest(ctx, req),
        ),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/ask-human",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const body = validateInput(AskHumanWorkItemInputSchema, req.body);
      return {
        item: ctx.workItemService.askHumanOnWorkItem(
          projectId,
          itemId,
          body,
          actorFromRequest(ctx, req),
        ),
      };
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/answer",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(AnswerWorkItemInputSchema, req.body);
      return {
        item: await ctx.workItemService.answerWorkItemDecision(
          projectId,
          itemId,
          body,
          actorFromRequest(ctx, req),
        ),
      };
    },
  );

  app.delete(
    "/api/projects/:projectId/work-items/:itemId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const q = (req.query ?? {}) as { mode?: string; reason?: string };
      ctx.workItemService.archiveOrDeleteWorkItem(
        projectId,
        itemId,
        { mode: q.mode === "permanent" ? "permanent" : "archive", reason: q.reason },
        actorFromRequest(ctx, req),
      );
      return { ok: true };
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/restore",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      return { item: ctx.workItemService.restoreWorkItem(projectId, itemId, actorFromRequest(ctx, req)) };
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/dispatch-ticket",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "dispatch", projectId);
      const body = validateInput(
        z.object({
          title: z.string().trim().min(1).max(200).optional(),
          mandate: z.string().trim().min(1).max(8000).optional(),
          roleLabel: z.string().trim().max(40).optional(),
          taskType: z.string().trim().max(40).optional(),
          sessionPurpose: SessionPurposeSchema.optional(),
          providerId: z.string().trim().max(80).optional(),
          modelId: z.string().trim().max(160).nullable().optional(),
        }),
        req.body ?? {},
      );
      if (body.providerId?.trim() || body.modelId?.trim()) {
        ctx.schedulingOrchestrator.assertSelectedModelOrThrow(body.providerId, body.modelId);
      }
      const res = await ctx.workItemService.dispatchTicketFromWorkItem(
        projectId,
        itemId,
        body,
        actorFromRequest(ctx, req),
      );
      return reply.status(201).send(res);
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/checklists",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const body = validateInput(CreateWorkItemChecklistInputSchema, req.body);
      const checklist = ctx.workItemService.addChecklistItem(
        projectId,
        itemId,
        body,
        actorFromRequest(ctx, req),
      );
      return reply.status(201).send({ checklist });
    },
  );

  app.patch(
    "/api/projects/:projectId/work-items/:itemId/checklists/:cid",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId, cid } = req.params as {
        projectId: string;
        itemId: string;
        cid: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const body = validateInput(UpdateWorkItemChecklistInputSchema, req.body);
      return {
        checklist: ctx.workItemService.updateChecklistItem(
          projectId,
          itemId,
          cid,
          body,
          actorFromRequest(ctx, req),
        ),
      };
    },
  );

  app.delete(
    "/api/projects/:projectId/work-items/:itemId/checklists/:cid",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId, cid } = req.params as {
        projectId: string;
        itemId: string;
        cid: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      ctx.workItemService.deleteChecklistItem(projectId, itemId, cid, actorFromRequest(ctx, req));
      return { ok: true };
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/dependencies",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "plan_schedule", projectId);
      const body = validateInput(AddWorkItemDependencyInputSchema, req.body);
      const dependency = ctx.workItemService.addDependency(
        projectId,
        itemId,
        body,
        actorFromRequest(ctx, req),
      );
      return reply.status(201).send({ dependency });
    },
  );

  app.delete(
    "/api/projects/:projectId/work-items/:itemId/dependencies/:depId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId, depId } = req.params as {
        projectId: string;
        itemId: string;
        depId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "plan_schedule", projectId);
      ctx.workItemService.removeDependency(projectId, itemId, depId, actorFromRequest(ctx, req));
      return { ok: true };
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/watchers",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      const body = validateInput(
        z.object({ memberId: z.string().trim().min(1).optional() }),
        req.body ?? {},
      );
      const memberId =
        body.memberId ??
        ctx.memberIdentityService.resolveMemberIdForUser(req.authUser!, ctx.producerMemberId);
      ctx.workItemService.addWatcher(projectId, itemId, memberId);
      return { ok: true };
    },
  );

  app.delete(
    "/api/projects/:projectId/work-items/:itemId/watchers/:memberId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId, memberId } = req.params as {
        projectId: string;
        itemId: string;
        memberId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      ctx.workItemService.removeWatcher(projectId, itemId, memberId);
      return { ok: true };
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/events",
    { preHandler: bridgeItemsGuard },
    async (req, reply) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(
        z.object({ bodyMd: z.string().trim().min(1).max(8000) }),
        req.body,
      );
      const event = ctx.workItemService.addComment(
        projectId,
        itemId,
        body.bodyMd,
        actorFromRequest(ctx, req),
      );
      return reply.status(201).send({ event });
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/links",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const body = validateInput(
        z.object({
          kind: WorkItemLinkKindSchema,
          ref: z.string().trim().min(1).max(500),
          meta: z.record(z.unknown()).optional(),
        }),
        req.body,
      );
      const link = ctx.workItemService.addLink(
        projectId,
        itemId,
        body.kind,
        body.ref,
        body.meta ?? {},
        actorFromRequest(ctx, req),
      );
      return reply.status(201).send({ link });
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/link-session",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const body = validateInput(LinkSessionToWorkItemInputSchema, req.body);
      return ctx.workItemService.linkSessionToWorkItem(
        projectId,
        itemId,
        body,
        actorFromRequest(ctx, req),
      );
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/decisions",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const body = validateInput(CreateTaskDecisionInputSchema, req.body);
      const decision = ctx.workItemService.createWorkItemDecision(
        projectId,
        itemId,
        body,
        actorFromRequest(ctx, req),
      );
      return reply.status(201).send({ decision });
    },
  );

  app.patch(
    "/api/projects/:projectId/work-items/:itemId/decisions/:decisionId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId, decisionId } = req.params as {
        projectId: string;
        itemId: string;
        decisionId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const body = validateInput(UpdateTaskDecisionInputSchema, req.body);
      const decision = ctx.workItemService.updateWorkItemDecision(
        projectId,
        itemId,
        decisionId,
        body,
        actorFromRequest(ctx, req),
      );
      return { decision };
    },
  );

  app.delete(
    "/api/projects/:projectId/work-items/:itemId/decisions/:decisionId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId, decisionId } = req.params as {
        projectId: string;
        itemId: string;
        decisionId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      ctx.workItemService.deleteWorkItemDecision(projectId, itemId, decisionId);
      return { ok: true };
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/decisions/:decisionId/promote",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, itemId, decisionId } = req.params as {
        projectId: string;
        itemId: string;
        decisionId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const body = validateInput(PromoteTaskDecisionInputSchema, req.body ?? {});
      const item = ctx.workItemService.getWorkItem(projectId, itemId);
      if (!item) {
        return reply.status(404).send({ error: `Work item '${itemId}' not found` });
      }
      const existingDecision = ctx.workItemService.getWorkItemDecision(
        projectId,
        itemId,
        decisionId,
      );
      const docTitle = body.title?.trim() || existingDecision.title;
      const safeFileName =
        body.fileName?.trim() ||
        `decision-wi-${item.number}-${existingDecision.id.slice(-6)}.md`;
      const escCell = (val?: string) => (val ?? "—").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
      const mdLines = [
        "---",
        "status: canonical",
        "doc_type: decision",
        "wiki: true",
        "---",
        "",
        `# ${docTitle}`,
        "",
        `> 来源任务：WI-${item.number} · ${item.title}`,
        `> 拍板状态：${existingDecision.status === "decided" ? "已拍板" : existingDecision.status === "superseded" ? "已替代" : "待拍板"}`,
        "",
        "## 决策依据",
        "",
        existingDecision.rationale || "（暂无补充依据）",
      ];
      if (existingDecision.options && existingDecision.options.length > 0) {
        mdLines.push(
          "",
          "## 方案对比",
          "",
          "| 备选方案 | 优势 | 取舍/注意点 | 结论 |",
          "| --- | --- | --- | --- |",
          ...existingDecision.options.map(
            (opt) =>
              `| ${escCell(opt.label)} | ${escCell(opt.pros)} | ${escCell(opt.cons)} | ${opt.chosen ? "已选定" : "未选用"} |`,
          ),
        );
      }
      const saved = ctx.dispatcherService.saveProjectKnowledgeFile(projectId, {
        category: body.category,
        fileName: safeFileName,
        content: mdLines.join("\n"),
        docType: "decision",
      });
      const promoted = ctx.workItemService.markDecisionPromoted(
        projectId,
        itemId,
        decisionId,
        saved.item.path,
        docTitle,
        body.category,
        body.role,
        actorFromRequest(ctx, req),
      );
      return reply.status(201).send({
        decision: promoted.decision,
        docLink: promoted.docLink,
        knowledgeItem: saved.item,
      });
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/:itemId/doc-links",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const body = validateInput(UpsertWorkItemDocLinkInputSchema, req.body);
      const docLink = ctx.workItemService.upsertWorkItemDocLink(
        projectId,
        itemId,
        body,
        actorFromRequest(ctx, req),
      );
      return reply.status(201).send({ docLink });
    },
  );

  app.delete(
    "/api/projects/:projectId/work-items/:itemId/doc-links",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId } = req.params as { projectId: string; itemId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const q = (req.query ?? {}) as { docPath?: string };
      const b = (req.body ?? {}) as { docPath?: string };
      const docPath = (typeof q.docPath === "string" ? q.docPath : typeof b.docPath === "string" ? b.docPath : "").trim();
      const removed = ctx.workItemService.removeWorkItemDocLink(projectId, itemId, docPath);
      return { ok: true, removed };
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/from-ticket/:jobId",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, jobId } = req.params as { projectId: string; jobId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const body = validateInput(
        ConvertSessionToWorkItemInputSchema,
        req.body ?? {},
        "INVALID_CONVERT_SESSION_INPUT",
      );
      const item = ctx.workItemService.convertStandaloneTicketToWorkItem(
        projectId,
        jobId,
        actorFromRequest(ctx, req),
        body,
      );
      return reply.status(201).send({ item });
    },
  );

  app.post(
    "/api/projects/:projectId/work-items/from-dag-task/:taskId",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, taskId } = req.params as { projectId: string; taskId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      ctx.memberOrgAclService.assertOrgPermission(req.authUser!, "edit_items", projectId);
      const item = ctx.workItemService.convertLegacyDagTaskToWorkItem(
        projectId,
        taskId,
        actorFromRequest(ctx, req),
      );
      return reply.status(201).send({ item });
    },
  );
}
