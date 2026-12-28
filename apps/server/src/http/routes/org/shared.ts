import type { FastifyReply, FastifyRequest } from "fastify";
import { isTargetAllowedByPool, type OrgBridgeScope, type OrgProjectPermission, type UserPermission } from "@gamestudio/protocol";
import {
  assertProjectVisible,
  assertUserPermission,
  extractBearerToken,
  requireUserSession,
  type AppContext,
} from "../../middleware.js";
import type { AuthUser } from "../../../auth/auth-service.js";
import { getOrgScopedTables, isGlobalOrgScopeId } from "../../../org/org-scope.js";
import { ServiceError } from "../../../services/json-helpers.js";

export type OrgPreHandler = ReturnType<typeof requireUserSession>;

export interface OrgRouteGuards {
  userGuard: OrgPreHandler;
  bridgeReadGuard: OrgPreHandler;
  bridgeItemsGuard: OrgPreHandler;
  bridgePersonaGuard: OrgPreHandler;
  bridgeTemplatesGuard: OrgPreHandler;
  bridgeSendGuard: OrgPreHandler;
  bridgeAutoGuard: OrgPreHandler;
  bridgeChanGuard: OrgPreHandler;
}

export function actorFromRequest(
  ctx: AppContext,
  req: {
    authUser?: {
      id: string;
      username: string;
      displayName: string;
      role: string;
      isActive: boolean;
    };
  },
) {
  const user = req.authUser!;
  const memberId = ctx.memberIdentityService.resolveMemberIdForUser(user, ctx.producerMemberId);
  return { userId: user.id, memberId };
}

export function makeOrgOrBridgeGuard(ctx: AppContext, requiredScope?: OrgBridgeScope) {
  const fallbackUserGuard = requireUserSession(ctx);
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const bearer = extractBearerToken(req);
    if (bearer && bearer.startsWith("gsb_")) {
      const params = (req.params ?? {}) as { projectId?: string };
      const body = (req.body ?? {}) as { projectId?: string };
      const query = (req.query ?? {}) as { projectId?: string };
      const targetProjectId = params.projectId ?? body.projectId ?? query.projectId ?? null;
      const auth = ctx.orgBridgeService.authenticateToken(bearer, requiredScope, targetProjectId);
      req.bridgeAuth = auth;
      req.authUser = auth.user;
      return;
    }
    await (fallbackUserGuard as (r: typeof req, rep: typeof reply) => Promise<void>)(req, reply);
  };
}

export function createOrgRouteGuards(ctx: AppContext): OrgRouteGuards {
  return {
    userGuard: requireUserSession(ctx),
    bridgeReadGuard: makeOrgOrBridgeGuard(ctx, "org:read"),
    bridgeItemsGuard: makeOrgOrBridgeGuard(ctx, "org:items"),
    bridgePersonaGuard: makeOrgOrBridgeGuard(ctx, "org:persona"),
    bridgeTemplatesGuard: makeOrgOrBridgeGuard(ctx, "org:templates"),
    bridgeSendGuard: makeOrgOrBridgeGuard(ctx, "org:bridge"),
    bridgeAutoGuard: makeOrgOrBridgeGuard(ctx, "org:automations"),
    bridgeChanGuard: makeOrgOrBridgeGuard(ctx, "org:channels"),
  };
}

export function assertOrgModelSelectionAllowed(
  appCtx: AppContext,
  nextPrefs: Record<string, unknown> | undefined,
  prevPrefs?: Record<string, unknown> | undefined,
): void {
  const settings = appCtx.dispatcherService.getSettings();
  if (settings.dispatchSchemaVersion !== 3 || !nextPrefs) return;
  const nextProv = typeof nextPrefs.providerId === "string" ? nextPrefs.providerId.trim() : "";
  const nextModel = typeof nextPrefs.modelId === "string" ? nextPrefs.modelId.trim() : "";
  if (!nextProv && !nextModel) return;
  const prevProv = typeof prevPrefs?.providerId === "string" ? prevPrefs.providerId.trim() : "";
  const prevModel = typeof prevPrefs?.modelId === "string" ? prevPrefs.modelId.trim() : "";
  if (prevPrefs && nextProv === prevProv && nextModel === prevModel) return;
  const allowed = nextProv
    ? isTargetAllowedByPool(settings.modelPool, nextProv, nextModel)
    : settings.modelPool.entries.some(
        (e) => e.modelId.toLowerCase() === nextModel.toLowerCase(),
      );
  if (!allowed) {
    const selected = settings.modelPool.entries.map((e) => `${e.providerId}/${e.modelId}`);
    const targetLabel = nextProv
      ? `${nextProv}${nextModel ? `/${nextModel}` : ""}`
      : nextModel;
    throw new ServiceError(
      `模型 '${targetLabel}' 不在已选「我的模型」矩阵中。当前已选模型：${selected.join(", ") || "(空)"}`,
      400,
      "MODEL_NOT_SELECTED",
    );
  }
}

export function assertOrgScopeVisible(
  ctx: AppContext,
  user: AuthUser,
  projectId: string,
): void {
  if (isGlobalOrgScopeId(projectId)) return;
  assertProjectVisible(ctx, user, projectId);
}

export function assertOrgScopeUserPermission(
  ctx: AppContext,
  user: AuthUser,
  permission: UserPermission,
  projectId: string,
): void {
  if (isGlobalOrgScopeId(projectId)) return;
  assertUserPermission(ctx, user, permission, projectId);
}

export function assertOrgScopePermission(
  ctx: AppContext,
  user: AuthUser,
  permission: OrgProjectPermission,
  projectId: string,
): void {
  ctx.memberOrgAclService.assertOrgPermission(user, permission, projectId);
}

export function assertMemberBelongsToProject(
  ctx: AppContext,
  projectId: string,
  memberId: string,
): void {
  const t = getOrgScopedTables(projectId);
  const bound = ctx.db
    .prepare(
      `SELECT 1 FROM ${t.projectMembers} WHERE project_id = ? AND member_id = ? LIMIT 1`,
    )
    .get(projectId, memberId);
  if (bound) return;
  const exists = ctx.db
    .prepare("SELECT 1 FROM members WHERE id = ? LIMIT 1")
    .get(memberId);
  if (exists) {
    throw new ServiceError(
      `Member '${memberId}' does not belong to project '${projectId}'`,
      403,
      "MEMBER_PROJECT_MISMATCH",
    );
  }
  throw new ServiceError(`Member '${memberId}' not found`, 404, "MEMBER_NOT_FOUND");
}

export function isProjectOwnerUser(
  ctx: AppContext,
  projectId: string,
  userId: string,
  memberId: string,
): boolean {
  const user = ctx.authService.getUserById(userId);
  if (user?.role === "admin") return true;
  const t = getOrgScopedTables(projectId);
  const row = ctx.db
    .prepare(
      `SELECT org_role FROM ${t.projectMembers} WHERE project_id = ? AND member_id = ? AND enabled = 1 LIMIT 1`,
    )
    .get(projectId, memberId) as { org_role?: string } | undefined;
  return row?.org_role === "owner";
}
