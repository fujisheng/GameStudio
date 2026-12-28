import type Database from "better-sqlite3";
import {
  ALL_TRUE_ORG_PERMISSIONS,
  UserPermissionSchema,
  evaluateBotEffectivePermissions,
  isBotMemberKind,
  makeOrgPermissionsMap,
  resolveEffectiveOrgPermissions,
  type BotAutonomyLevel,
  type OrgProjectPermission,
  type OrgProjectPermissionsMap,
} from "@gamestudio/protocol";
import type { AuthService, AuthUser } from "../auth/auth-service.js";
import { ServiceError, parseJson } from "../services/json-helpers.js";
import type { MemberIdentityService } from "./member-identity-service.js";
import { getOrgScopedTables, isGlobalOrgScopeId } from "./org-scope.js";

/**
 * Three-layer org ACL service:
 * User RBAC (with project overrides) ∩ project_members.permissions_json ∩ optional requester effective permissions.
 */
export class MemberOrgAclService {
  constructor(
    private readonly db: Database.Database,
    private readonly authService: AuthService,
    private readonly memberIdentityService: MemberIdentityService,
  ) {}

  getEffectivePermissionsForUser(
    user: AuthUser,
    projectId?: string | null,
  ): OrgProjectPermissionsMap {
    if (user.role === "admin") {
      return { ...ALL_TRUE_ORG_PERMISSIONS };
    }

    const isGlobal = isGlobalOrgScopeId(projectId);
    const userPermissions = UserPermissionSchema.options.filter((perm) =>
      this.authService.hasPermission(user, perm, isGlobal ? undefined : (projectId ?? undefined)),
    );

    if (!projectId) {
      return resolveEffectiveOrgPermissions({
        userRole: user.role,
        userPermissions,
      });
    }

    const member = this.memberIdentityService.getMemberByUserId(user.id);
    if (!member) {
      return resolveEffectiveOrgPermissions({
        userRole: user.role,
        userPermissions,
      });
    }

    const t = getOrgScopedTables(projectId);
    const pmRow = this.db
      .prepare(
        `SELECT org_role, permissions_json
         FROM ${t.projectMembers}
         WHERE project_id = ? AND member_id = ? AND enabled = 1
         LIMIT 1`,
      )
      .get(projectId, member.id) as
      | { org_role?: string; permissions_json?: string }
      | undefined;

    if (!pmRow) {
      return resolveEffectiveOrgPermissions({
        userRole: user.role,
        userPermissions,
      });
    }

    const isProjectOwner = pmRow.org_role === "owner";
    const memberAcl = parseJson<Partial<OrgProjectPermissionsMap>>(
      pmRow.permissions_json ?? "{}",
      {},
    );

    return resolveEffectiveOrgPermissions({
      userRole: user.role,
      userPermissions,
      memberAcl,
      isProjectOwner,
    });
  }

  hasOrgPermission(
    user: AuthUser,
    permission: OrgProjectPermission,
    projectId?: string | null,
  ): boolean {
    if (user.role === "admin") {
      return true;
    }
    if (projectId && !isGlobalOrgScopeId(projectId) && !this.authService.canUserAccessProject(user, projectId)) {
      return false;
    }
    const effective = this.getEffectivePermissionsForUser(user, projectId);
    return effective[permission] === true;
  }

  assertOrgPermission(
    user: AuthUser,
    permission: OrgProjectPermission,
    projectId?: string | null,
  ): void {
    if (!this.hasOrgPermission(user, permission, projectId)) {
      throw new ServiceError(
        `Permission '${permission}' denied`,
        403,
        "FORBIDDEN",
      );
    }
  }

  /**
   * Computes effective permissions for a member (human or bot).
   * For bots, enforces: bot ACL ∩ archetype ceiling ∩ autonomy ceiling
   * ∩ !BOT_HARD_FORBIDDEN_PERMISSIONS ∩ optional requester effective permissions
   * (confused-deputy prevention: min(requester, bot)).
   */
  getEffectivePermissionsForMember(
    projectId: string,
    memberId: string,
    options?: {
      onBehalfOfMemberId?: string | null;
      onBehalfOfUserId?: string | null;
    },
  ): {
    effective: OrgProjectPermissionsMap;
    restrictedByRequester: OrgProjectPermission[];
    isBot: boolean;
  } {
    const member = this.memberIdentityService.getMemberById(memberId);
    if (!member) {
      return {
        effective: makeOrgPermissionsMap({}),
        restrictedByRequester: [],
        isBot: false,
      };
    }

    const t = getOrgScopedTables(projectId);
    if (!isBotMemberKind(member.kind)) {
      const user = member.userId ? this.authService.getUserById(member.userId) : null;
      if (!user) {
        const pmRow = this.db
          .prepare(
            `SELECT org_role, permissions_json FROM ${t.projectMembers} WHERE project_id = ? AND member_id = ? AND enabled = 1 LIMIT 1`,
          )
          .get(projectId, memberId) as { org_role?: string; permissions_json?: string } | undefined;
        if (!pmRow) {
          return { effective: makeOrgPermissionsMap({}), restrictedByRequester: [], isBot: false };
        }
        return {
          effective: pmRow.org_role === "owner"
            ? { ...ALL_TRUE_ORG_PERMISSIONS }
            : makeOrgPermissionsMap(parseJson<Partial<OrgProjectPermissionsMap>>(pmRow.permissions_json ?? "{}", {})),
          restrictedByRequester: [],
          isBot: false,
        };
      }
      return {
        effective: this.getEffectivePermissionsForUser(user, projectId),
        restrictedByRequester: [],
        isBot: false,
      };
    }

    const pmRow = this.db
      .prepare(
        `SELECT pm.org_role, pm.permissions_json, pm.source_template_id,
                bp.autonomy, mt.archetype_id, a.default_permissions_json AS arc_perms
         FROM ${t.projectMembers} pm
         LEFT JOIN bot_profiles bp ON bp.member_id = pm.member_id
         LEFT JOIN member_templates mt ON mt.id = pm.source_template_id
         LEFT JOIN archetypes a ON a.id = mt.archetype_id
         WHERE pm.project_id = ? AND pm.member_id = ? AND pm.enabled = 1
         LIMIT 1`,
      )
      .get(projectId, memberId) as
      | {
          org_role?: string;
          permissions_json?: string;
          autonomy?: string | null;
          arc_perms?: string | null;
        }
      | undefined;

    if (!pmRow) {
      return { effective: makeOrgPermissionsMap({}), restrictedByRequester: [], isBot: true };
    }

    const botAcl = parseJson<Partial<OrgProjectPermissionsMap>>(pmRow.permissions_json ?? "{}", {});
    const archetypeCeiling = pmRow.arc_perms
      ? parseJson<Partial<OrgProjectPermissionsMap>>(pmRow.arc_perms, {})
      : null;

    let requesterEffective: OrgProjectPermissionsMap | null = null;
    if (options?.onBehalfOfUserId) {
      const reqUser = this.authService.getUserById(options.onBehalfOfUserId);
      if (reqUser) {
        requesterEffective = this.getEffectivePermissionsForUser(reqUser, projectId);
      }
    } else if (options?.onBehalfOfMemberId && options.onBehalfOfMemberId !== memberId) {
      requesterEffective = this.getEffectivePermissionsForMember(
        projectId,
        options.onBehalfOfMemberId,
      ).effective;
    }

    const evaluated = evaluateBotEffectivePermissions({
      botAcl,
      archetypeCeiling,
      autonomy: (pmRow.autonomy as BotAutonomyLevel | undefined) ?? "key_decisions",
      requesterEffective,
    });
    return { ...evaluated, isBot: true };
  }

  assertMemberOrgPermission(
    projectId: string,
    memberId: string,
    permission: OrgProjectPermission,
    options?: {
      onBehalfOfMemberId?: string | null;
      onBehalfOfUserId?: string | null;
    },
  ): { restrictedByRequester: boolean } {
    const res = this.getEffectivePermissionsForMember(projectId, memberId, options);
    if (!res.effective[permission]) {
      const confusedDeputy = res.restrictedByRequester.includes(permission);
      throw new ServiceError(
        confusedDeputy
          ? `权限 '${permission}' 被请求者权限交集拒绝（混淆代理防护：min(requester, bot)）`
          : `成员无 '${permission}' 权限`,
        403,
        confusedDeputy ? "CONFUSED_DEPUTY_DENIED" : "FORBIDDEN",
      );
    }
    return { restrictedByRequester: false };
  }
}
