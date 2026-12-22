import type Database from "better-sqlite3";
import {
  ALL_TRUE_ORG_PERMISSIONS,
  UserPermissionSchema,
  resolveEffectiveOrgPermissions,
  type OrgProjectPermission,
  type OrgProjectPermissionsMap,
} from "@gamestudio/protocol";
import type { AuthService, AuthUser } from "../auth/auth-service.js";
import { ServiceError, parseJson } from "../services/json-helpers.js";
import type { MemberIdentityService } from "./member-identity-service.js";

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

    const userPermissions = UserPermissionSchema.options.filter((perm) =>
      this.authService.hasPermission(user, perm, projectId ?? undefined),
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

    const pmRow = this.db
      .prepare(
        `SELECT org_role, permissions_json
         FROM project_members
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
    if (projectId && !this.authService.canUserAccessProject(user, projectId)) {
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
}
