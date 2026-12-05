import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ProjectStatusSchema } from "@gamestudio/protocol";
import { assertFound } from "../../services/json-helpers.js";
import type {
  CreateProjectInput,
  UpdateProjectInput,
  UpsertRunnerBindingInput,
} from "../../services/project-service.js";
import type { AssignMemberToProjectInput } from "../../services/member-service.js";
import {
  requireUserSession,
  validateInput,
  type AppContext,
} from "../middleware.js";

const SetProjectStatusBodySchema = z.object({
  status: ProjectStatusSchema,
});

/** 注册多项目 CRUD、状态切换、Runner 本地路径绑定与项目成员路由 */
export async function registerProjectRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): Promise<void> {
  const userGuard = requireUserSession(ctx);

  app.get("/api/projects", { preHandler: userGuard }, async () => {
    return {
      projects: ctx.projectService.listProjects(),
    };
  });

  app.post("/api/projects", { preHandler: userGuard }, async (req, reply) => {
    const project = ctx.projectService.createProject(
      (req.body ?? {}) as CreateProjectInput,
    );
    return reply.status(201).send({ project });
  });

  app.get("/api/projects/:id", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const project = assertFound(
      ctx.projectService.getProjectById(id) ?? undefined,
      `Project '${id}' not found`,
      "PROJECT_NOT_FOUND",
    );
    const bindings = ctx.projectService.listBindings(project.id);
    return { project, bindings };
  });

  app.patch("/api/projects/:id", { preHandler: userGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const project = ctx.projectService.updateProject(
      id,
      (req.body ?? {}) as UpdateProjectInput,
    );
    if (project.status === "active") {
      ctx.wsHub.dispatchReadyRuns();
    }
    return { project };
  });

  app.post(
    "/api/projects/:id/status",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      const body = validateInput(
        SetProjectStatusBodySchema,
        req.body,
        "INVALID_PROJECT_STATUS",
      );
      const project = ctx.projectService.setStatus(id, body.status);
      if (project.status === "active") {
        ctx.wsHub.dispatchReadyRuns();
      }
      return { project };
    },
  );

  app.get(
    "/api/projects/:id/bindings",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      assertFound(
        ctx.projectService.getProjectById(id) ?? undefined,
        `Project '${id}' not found`,
        "PROJECT_NOT_FOUND",
      );
      return {
        bindings: ctx.projectService.listBindings(id),
      };
    },
  );

  app.put(
    "/api/projects/:id/bindings",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      const raw = (req.body ?? {}) as Omit<UpsertRunnerBindingInput, "projectId">;
      const binding = ctx.projectService.upsertRunnerBinding({
        ...raw,
        projectId: id,
      });
      ctx.wsHub.dispatchReadyRuns();
      return { binding };
    },
  );

  app.get(
    "/api/projects/:id/members",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      assertFound(
        ctx.projectService.getProjectById(id) ?? undefined,
        `Project '${id}' not found`,
        "PROJECT_NOT_FOUND",
      );
      return {
        members: ctx.memberService.listProjectMembers(id),
      };
    },
  );

  app.put(
    "/api/projects/:id/members",
    { preHandler: userGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      const raw = (req.body ?? {}) as Omit<
        AssignMemberToProjectInput,
        "projectId"
      >;
      const projectMember = ctx.memberService.assignMemberToProject({
        ...raw,
        projectId: id,
      });
      ctx.wsHub.dispatchReadyRuns();
      return { projectMember };
    },
  );
}
