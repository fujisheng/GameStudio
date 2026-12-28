import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  CapabilityCategorySchema,
  SkillScopeSchema,
  TaskPrioritySchema,
  WorkflowStageDefSchema,
} from "@gamestudio/protocol";
import type {
  CreateWorkflowTemplateInput,
  UpdateWorkflowTemplateInput,
} from "../../services/workflow-service.js";
import {
  assertUserPermission,
  filterVisibleByProject,
  requireUserSession,
  validateInput,
  type AppContext,
} from "../middleware.js";

const CreateWorkflowTemplateBodySchema = z.object({
  slug: z.string().trim().min(1),
  name: z.string().trim().min(1),
  description: z.string().default(""),
  category: CapabilityCategorySchema.default("workflow"),
  scope: SkillScopeSchema.default("studio"),
  projectId: z.string().min(1).nullable().default(null),
  stages: z.array(WorkflowStageDefSchema).min(1),
});

const UpdateWorkflowTemplateBodySchema = CreateWorkflowTemplateBodySchema.omit({
  scope: true,
  projectId: true,
}).partial();

const StartWorkflowRunBodySchema = z.object({
  templateId: z.string().min(1).optional(),
  templateName: z.string().min(1).optional(),
  customStages: z.array(WorkflowStageDefSchema).min(1).optional(),
  projectId: z.string().min(1),
  title: z.string().trim().min(1),
  goalMd: z.string().default(""),
  priority: TaskPrioritySchema.default("p1"),
  sourceDiscussionId: z.string().min(1).nullable().optional(),
});

/** 注册工作流模板管理与流水线实例化运行路由 */
export async function registerWorkflowRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): Promise<void> {
  const userGuard = requireUserSession(ctx);

  app.get("/api/workflows/templates", { preHandler: userGuard }, async (req) => {
    const query = req.query as { projectId?: string };
    const projectId =
      typeof query.projectId === "string" && query.projectId.trim()
        ? query.projectId.trim()
        : undefined;
    assertUserPermission(ctx, req.authUser!, "view", projectId);
    const list = ctx.workflowService.listTemplates(projectId);
    return {
      templates: filterVisibleByProject(
        ctx,
        req.authUser!,
        list,
        (t) => t.projectId,
      ),
    };
  });

  app.post(
    "/api/workflows/templates",
    { preHandler: userGuard },
    async (req, reply) => {
      const body = validateInput(
        CreateWorkflowTemplateBodySchema,
        req.body ?? {},
        "INVALID_WORKFLOW_TEMPLATE_INPUT",
      ) as CreateWorkflowTemplateInput;
      assertUserPermission(
        ctx,
        req.authUser!,
        "capability_manage",
        body.scope === "project" ? (body.projectId ?? undefined) : undefined,
      );
      const template = ctx.workflowService.createTemplate(body);
      return reply.status(201).send({ template });
    },
  );

  app.patch(
    "/api/workflows/templates/:id",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      const existing = ctx.workflowService.requireTemplateById(id);
      assertUserPermission(
        ctx,
        req.authUser!,
        "capability_manage",
        existing.projectId ?? undefined,
      );
      const body = validateInput(
        UpdateWorkflowTemplateBodySchema,
        req.body ?? {},
        "INVALID_WORKFLOW_TEMPLATE_PATCH",
      ) as UpdateWorkflowTemplateInput;
      const template = ctx.workflowService.updateTemplate(id, body);
      return { template };
    },
  );

  app.delete(
    "/api/workflows/templates/:id",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      const existing = ctx.workflowService.requireTemplateById(id);
      assertUserPermission(
        ctx,
        req.authUser!,
        "capability_manage",
        existing.projectId ?? undefined,
      );
      ctx.workflowService.deleteTemplate(id);
      return { ok: true };
    },
  );

  app.get("/api/workflows/runs", { preHandler: userGuard }, async (req) => {
    const query = req.query as { projectId?: string };
    const projectId =
      typeof query.projectId === "string" && query.projectId.trim()
        ? query.projectId.trim()
        : undefined;
    assertUserPermission(ctx, req.authUser!, "view", projectId);
    const runs = ctx.workflowService.listWorkflowRuns(projectId);
    return {
      runs: filterVisibleByProject(ctx, req.authUser!, runs, (r) => r.projectId),
    };
  });

  app.get("/api/workflows/runs/:id", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const detail = ctx.workflowService.getWorkflowRunDetail(id);
    assertUserPermission(ctx, req.authUser!, "view", detail.run.projectId);
    return detail;
  });

  app.post(
    "/api/workflows/runs",
    { preHandler: userGuard },
    async (req, reply) => {
      const body = validateInput(
        StartWorkflowRunBodySchema,
        req.body ?? {},
        "INVALID_START_WORKFLOW_INPUT",
      );
      assertUserPermission(
        ctx,
        req.authUser!,
        "task_manage",
        body.projectId,
      );

      const started = ctx.workflowService.startWorkflowRun({
        ...body,
        createdByUserId: req.authUser!.id,
        creatorMemberId: ctx.memberIdentityService.resolveMemberIdForUser(
          req.authUser,
          ctx.producerMemberId,
        ),
      });

      const ts = Date.now();
      ctx.wsHub.broadcastTaskUpdated(started.epicTask, ts);
      for (const stageTask of started.stageTasks) {
        ctx.wsHub.broadcastTaskUpdated(stageTask, ts);
      }
      ctx.wsHub.broadcastToWeb(started.workflowRun.projectId, {
        type: "workflow.updated",
        workflowRunId: started.workflowRun.id,
        projectId: started.workflowRun.projectId,
        status: started.workflowRun.status,
        ts,
      });
      ctx.wsHub.dispatchReadyRuns();

      return reply.status(201).send(started);
    },
  );
}
