import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  ExploreOpenQuestionSchema,
  ExplorePlanStatusSchema,
  ExploreTodoTaskSchema,
  ProjectHookRuleSchema,
  ProjectHooksConfigSchema,
  TasteProfileCategorySchema,
} from "@gamestudio/protocol";
import {
  assertProjectVisible,
  assertUserPermission,
  requirePermission,
  requireUserSession,
  validateInput,
  type AppContext,
} from "../../middleware.js";

const UpdateExplorePlanBodySchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  summary: z.string().trim().max(4000).optional(),
  proposalMd: z.string().max(40_000).optional(),
  openQuestions: z.array(ExploreOpenQuestionSchema).max(6).optional(),
  goals: z.array(z.string().trim().min(1).max(400)).max(20).optional(),
  nonGoals: z.array(z.string().trim().min(1).max(400)).max(20).optional(),
  lockedDecisions: z.array(z.string().trim().min(1).max(400)).max(30).optional(),
  defaultAssumptions: z.array(z.string().trim().min(1).max(400)).max(20).optional(),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(400)).max(20).optional(),
  tasks: z.array(ExploreTodoTaskSchema).max(30).optional(),
  status: ExplorePlanStatusSchema.optional(),
});

const ReviseExplorePlanBodySchema = z.object({
  annotationIds: z.array(z.string().trim().min(1)).max(100).optional(),
  questionAnswers: z
    .array(
      z.object({
        questionId: z.string().trim().min(1).max(80),
        answer: z.string().trim().min(1).max(400),
      }),
    )
    .max(6)
    .optional(),
  producerNote: z.string().trim().max(2000).optional(),
});

const SaveExplorePlanBodySchema = z
  .object({
    promoteToWiki: z.boolean().optional(),
  })
  .optional();

const ExpandExplorePlanBodySchema = z
  .object({
    selectedTaskKeys: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
  })
  .optional();

const AddTasteItemBodySchema = z.object({
  category: TasteProfileCategorySchema.optional(),
  rule: z.string().trim().min(1).max(300),
  rationale: z.string().trim().max(300).optional(),
  sourceTicketId: z.string().trim().max(80).optional(),
});

const UpdateTasteItemBodySchema = z.object({
  category: TasteProfileCategorySchema.optional(),
  rule: z.string().trim().min(1).max(300).optional(),
  rationale: z.string().trim().max(300).optional(),
  enabled: z.boolean().optional(),
});

/** 注册 Super Agent Harness v2（Explore 计划、Hooks 与品味档案）路由 */
export function registerHarnessRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): void {
  const userGuard = requireUserSession(ctx);

  app.get(
    "/api/projects/:projectId/harness/state",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return ctx.dispatcherService.getProjectHarnessState(projectId);
    },
  );

  app.get(
    "/api/projects/:projectId/explore/plans/:planId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, planId } = req.params as {
        projectId: string;
        planId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return ctx.dispatcherService.getExplorePlanDetail(projectId, planId);
    },
  );

  app.post(
    "/api/projects/:projectId/explore/plans/:planId/revise",
    { preHandler: userGuard },
    async (req, reply) => {
      const { projectId, planId } = req.params as {
        projectId: string;
        planId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(ReviseExplorePlanBodySchema, req.body);
      const result = ctx.dispatcherService.reviseExplorePlan(projectId, planId, body);
      return reply.code(202).send(result);
    },
  );

  app.patch(
    "/api/projects/:projectId/explore/plans/:planId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, planId } = req.params as {
        projectId: string;
        planId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(UpdateExplorePlanBodySchema, req.body);
      const plan = ctx.dispatcherService.updateExplorePlan(projectId, planId, body);
      return { plan };
    },
  );

  app.post(
    "/api/projects/:projectId/explore/plans/:planId/save",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, planId } = req.params as {
        projectId: string;
        planId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(SaveExplorePlanBodySchema, req.body);
      return ctx.dispatcherService.saveExplorePlan(projectId, planId, body);
    },
  );

  app.post(
    "/api/projects/:projectId/explore/plans/:planId/expand",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, planId } = req.params as {
        projectId: string;
        planId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(ExpandExplorePlanBodySchema, req.body);
      return ctx.dispatcherService.expandExplorePlan(projectId, planId, body);
    },
  );

  app.post(
    "/api/projects/:projectId/explore/plans/:planId/skip-to-dispatch",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, planId } = req.params as {
        projectId: string;
        planId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      return ctx.dispatcherService.skipExplorePlanToDispatch(projectId, planId);
    },
  );

  app.get(
    "/api/projects/:projectId/harness/hooks",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return { hooks: ctx.dispatcherService.getProjectHooks(projectId) };
    },
  );

  app.put(
    "/api/projects/:projectId/harness/hooks",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(ProjectHooksConfigSchema, req.body);
      return { hooks: ctx.dispatcherService.saveProjectHooks(projectId, body) };
    },
  );

  app.post(
    "/api/projects/:projectId/harness/hooks/rules",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      const body = validateInput(ProjectHookRuleSchema, req.body);
      return { hooks: ctx.dispatcherService.upsertProjectHookRule(projectId, body) };
    },
  );

  app.delete(
    "/api/projects/:projectId/harness/hooks/rules/:ruleId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, ruleId } = req.params as {
        projectId: string;
        ruleId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "task_manage", projectId);
      return { hooks: ctx.dispatcherService.deleteProjectHookRule(projectId, ruleId) };
    },
  );

  app.get("/api/harness/taste-profile", { preHandler: userGuard }, async () => {
    return { profile: ctx.dispatcherService.getTasteProfile("studio") };
  });

  app.post(
    "/api/harness/taste-profile",
    { preHandler: requirePermission(ctx, "governance_manage") },
    async (req) => {
      const body = validateInput(AddTasteItemBodySchema, req.body);
      return { profile: ctx.dispatcherService.addTasteItem("studio", undefined, body) };
    },
  );

  app.patch(
    "/api/harness/taste-profile/:itemId",
    { preHandler: requirePermission(ctx, "governance_manage") },
    async (req) => {
      const { itemId } = req.params as { itemId: string };
      const body = validateInput(UpdateTasteItemBodySchema, req.body);
      return {
        profile: ctx.dispatcherService.updateTasteItem("studio", undefined, itemId, body),
      };
    },
  );

  app.delete(
    "/api/harness/taste-profile/:itemId",
    { preHandler: requirePermission(ctx, "governance_manage") },
    async (req) => {
      const { itemId } = req.params as { itemId: string };
      return {
        profile: ctx.dispatcherService.deleteTasteItem("studio", undefined, itemId),
      };
    },
  );

  app.get(
    "/api/projects/:projectId/harness/taste-profile",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "view", projectId);
      return { profile: ctx.dispatcherService.getTasteProfile("project", projectId) };
    },
  );

  app.post(
    "/api/projects/:projectId/harness/taste-profile",
    { preHandler: userGuard },
    async (req) => {
      const { projectId } = req.params as { projectId: string };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(AddTasteItemBodySchema, req.body);
      return { profile: ctx.dispatcherService.addTasteItem("project", projectId, body) };
    },
  );

  app.patch(
    "/api/projects/:projectId/harness/taste-profile/:itemId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId } = req.params as {
        projectId: string;
        itemId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      const body = validateInput(UpdateTasteItemBodySchema, req.body);
      return {
        profile: ctx.dispatcherService.updateTasteItem("project", projectId, itemId, body),
      };
    },
  );

  app.delete(
    "/api/projects/:projectId/harness/taste-profile/:itemId",
    { preHandler: userGuard },
    async (req) => {
      const { projectId, itemId } = req.params as {
        projectId: string;
        itemId: string;
      };
      assertProjectVisible(ctx, req.authUser!, projectId);
      assertUserPermission(ctx, req.authUser!, "discuss", projectId);
      return {
        profile: ctx.dispatcherService.deleteTasteItem("project", projectId, itemId),
      };
    },
  );
}
