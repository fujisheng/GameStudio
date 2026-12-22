import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  USER_PERMISSION_PRESETS,
  UserPermissionSchema,
  UserRoleSchema,
} from "@gamestudio/protocol";
import { assertFound } from "../../services/json-helpers.js";
import {
  requirePermission,
  validateInput,
  type AppContext,
} from "../middleware.js";

const ProjectAccessItemSchema = z.object({
  projectId: z.string().min(1),
  permissionsOverride: z.array(UserPermissionSchema).nullable().optional(),
});

const CreateUserBodySchema = z.object({
  username: z.string().min(2),
  displayName: z.string().min(1),
  password: z.string().min(6),
  role: UserRoleSchema.optional(),
  preset: z
    .enum(["super_admin", "producer", "collaborator", "viewer"])
    .optional(),
  allProjects: z.boolean().optional(),
  permissions: z.array(UserPermissionSchema).optional(),
  projectAccess: z.array(ProjectAccessItemSchema).optional(),
  mustChangePassword: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

const UpdateUserBodySchema = z.object({
  username: z.string().min(2).optional(),
  displayName: z.string().min(1).optional(),
  role: UserRoleSchema.optional(),
  allProjects: z.boolean().optional(),
  permissions: z.array(UserPermissionSchema).optional(),
  projectAccess: z.array(ProjectAccessItemSchema).optional(),
  isActive: z.boolean().optional(),
});

const ResetPasswordBodySchema = z.object({
  newPassword: z.string().min(6),
  mustChangePassword: z.boolean().default(true),
});

/** 注册多账号管理与细粒度权限配置路由（仅拥有 user_manage 权限可调用） */
export async function registerUserRoutes(
  app: FastifyInstance,
  ctx: AppContext,
): Promise<void> {
  const userManageGuard = requirePermission(ctx, "user_manage");

  app.get("/api/users", { preHandler: userManageGuard }, async () => {
    return {
      users: ctx.authService.listUsers(),
      presets: USER_PERMISSION_PRESETS,
    };
  });

  app.post("/api/users", { preHandler: userManageGuard }, async (req, reply) => {
    const body = validateInput(
      CreateUserBodySchema,
      req.body ?? {},
      "INVALID_USER_INPUT",
    );

    const preset = body.preset
      ? USER_PERMISSION_PRESETS[body.preset]
      : undefined;

    const user = ctx.authService.createUser({
      username: body.username,
      displayName: body.displayName,
      password: body.password,
      role: body.role ?? preset?.role ?? "member",
      allProjects: body.allProjects ?? preset?.allProjects ?? false,
      permissions: body.permissions ?? (preset ? [...preset.permissions] : undefined),
      projectAccess: body.projectAccess,
      mustChangePassword: body.mustChangePassword ?? true,
      isActive: body.isActive ?? true,
    });
    ctx.memberIdentityService.ensureHumanMemberForUser(user);

    return reply.status(201).send({ user });
  });

  app.get("/api/users/:id", { preHandler: userManageGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const user = assertFound(
      ctx.authService.getUserById(id) ?? undefined,
      `User '${id}' not found`,
      "USER_NOT_FOUND",
    );
    return { user };
  });

  app.patch("/api/users/:id", { preHandler: userManageGuard }, async (req) => {
    const { id } = req.params as { id: string };
    const body = validateInput(
      UpdateUserBodySchema,
      req.body ?? {},
      "INVALID_USER_UPDATE_INPUT",
    );
    const user = ctx.authService.updateUser(id, body);
    ctx.memberIdentityService.ensureHumanMemberForUser(user);
    return { user };
  });

  app.post(
    "/api/users/:id/reset-password",
    { preHandler: userManageGuard },
    async (req) => {
      const { id } = req.params as { id: string };
      const body = validateInput(
        ResetPasswordBodySchema,
        req.body ?? {},
        "INVALID_PASSWORD_RESET_INPUT",
      );
      const user = ctx.authService.resetUserPassword(
        id,
        body.newPassword,
        body.mustChangePassword,
      );
      return { ok: true, user };
    },
  );

  app.delete("/api/users/:id", { preHandler: userManageGuard }, async (req) => {
    const { id } = req.params as { id: string };
    ctx.authService.deleteUser(id);
    return { ok: true };
  });
}
