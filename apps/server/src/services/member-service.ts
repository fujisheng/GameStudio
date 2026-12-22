import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  AgentOverrideSchema,
  MemberKindSchema,
  MemberSchema,
  ProjectMemberSchema,
  RoleDepartmentSchema,
  RolePermissionsSchema,
  RoleProfileSchema,
  RoleTierSchema,
  WorkspaceModeSchema,
  type AgentOverride,
  type Member,
  type MemberKind,
  type ProjectMember,
  type RoleDepartment,
  type RolePermissions,
  type RoleProfile,
  type RoleTier,
  type WorkspaceMode,
} from "@gamestudio/protocol";
import {
  assertFound,
  buildUpdateSet,
  ensureRowExists,
  parseJson,
  parseWithSchema,
  runSqliteWrite,
  stringifyJson,
} from "./json-helpers.js";

const CreateRoleProfileInputSchema = RoleProfileSchema.omit({ id: true }).extend({
  permissions: RolePermissionsSchema.optional(),
});

const UpdateRoleProfilePatchSchema = RoleProfileSchema.omit({ id: true })
  .partial()
  .extend({
    permissions: RolePermissionsSchema.partial().optional(),
  });

const CreateMemberInputSchema = MemberSchema.omit({ id: true });

const AssignMemberToProjectInputSchema = ProjectMemberSchema.omit({ id: true });

export interface CreateRoleProfileInput {
  slug: string;
  name: string;
  department: RoleDepartment;
  tier: RoleTier;
  systemPrompt?: string;
  skillIds?: string[];
  defaultAgentId: string;
  defaultModel?: string | null;
  defaultEffort?: string | null;
  requiredCapabilities?: string[];
  defaultWorkspaceMode?: WorkspaceMode;
  permissions?: Partial<RolePermissions>;
}

export type UpdateRoleProfileInput = Partial<
  Omit<CreateRoleProfileInput, "permissions">
> & {
  permissions?: Partial<RolePermissions>;
};

export interface CreateMemberInput {
  kind: MemberKind;
  displayName: string;
  roleProfileId: string;
  userId?: string | null;
  preferredRunnerId?: string | null;
  agentOverride?: AgentOverride;
  isActive?: boolean;
}

export interface AssignMemberToProjectInput {
  projectId: string;
  memberId: string;
  roleOverrideId?: string | null;
  runnerOverrideId?: string | null;
  enabled?: boolean;
}

export interface ProjectMemberWithProfile extends ProjectMember {
  member: Member;
}

export interface EffectiveMemberConfig {
  projectId: string;
  memberId: string;
  kind: MemberKind;
  displayName: string;
  userId: string | null;
  enabled: boolean;
  roleProfileId: string;
  roleSlug: string;
  roleName: string;
  department: RoleDepartment;
  tier: RoleTier;
  systemPrompt: string;
  agentId: string;
  model: string | null;
  effort: string | null;
  skillIds: string[];
  requiredCapabilities: string[];
  defaultWorkspaceMode: WorkspaceMode;
  preferredRunnerId: string | null;
  permissions: RolePermissions;
}

interface RoleProfileRow {
  id: string;
  slug: string;
  name: string;
  department: string;
  tier: string;
  system_prompt: string;
  skill_ids_json: string;
  default_agent_id: string;
  default_model: string | null;
  default_effort: string | null;
  required_capabilities_json: string;
  default_workspace_mode: string;
  permissions_json: string;
}

interface MemberRow {
  id: string;
  kind: string;
  slug?: string | null;
  display_name: string;
  role_profile_id: string | null;
  user_id: string | null;
  preferred_runner_id: string | null;
  agent_override_json: string;
  avatar_json?: string | null;
  source_template_id?: string | null;
  source_template_version?: number | null;
  is_active: number;
}

interface ProjectMemberRow {
  id: string;
  project_id: string;
  member_id: string;
  role_override_id: string | null;
  runner_override_id: string | null;
  enabled: number;
}

function mapRoleProfileRow(row: RoleProfileRow): RoleProfile {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    department: RoleDepartmentSchema.parse(row.department),
    tier: RoleTierSchema.parse(row.tier),
    systemPrompt: row.system_prompt,
    skillIds: parseJson<string[]>(row.skill_ids_json, []),
    defaultAgentId: row.default_agent_id,
    defaultModel: row.default_model,
    defaultEffort: row.default_effort,
    requiredCapabilities: parseJson<string[]>(
      row.required_capabilities_json,
      [],
    ),
    defaultWorkspaceMode: WorkspaceModeSchema.parse(row.default_workspace_mode),
    permissions: RolePermissionsSchema.parse(
      parseJson<Record<string, unknown>>(row.permissions_json, {}),
    ),
  };
}

function mapMemberRow(row: MemberRow): Member {
  return {
    id: row.id,
    kind: MemberKindSchema.parse(row.kind),
    slug: row.slug ?? null,
    displayName: row.display_name,
    roleProfileId: row.role_profile_id ?? "role-producer-orchestrator",
    userId: row.user_id,
    preferredRunnerId: row.preferred_runner_id,
    agentOverride: AgentOverrideSchema.parse(
      parseJson<Record<string, unknown>>(row.agent_override_json, {}),
    ),
    avatar: parseJson<Record<string, unknown>>(row.avatar_json ?? "{}", {}),
    sourceTemplateId: row.source_template_id ?? null,
    sourceTemplateVersion: row.source_template_version ?? null,
    isActive: row.is_active === 1,
  };
}

function mapProjectMemberRow(row: ProjectMemberRow): ProjectMember {
  return {
    id: row.id,
    projectId: row.project_id,
    memberId: row.member_id,
    roleOverrideId: row.role_override_id,
    runnerOverrideId: row.runner_override_id,
    enabled: row.enabled === 1,
  };
}

function mergeSkillIds(base: string[], extra: string[] = []): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const id of [...base, ...extra]) {
    if (!seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

/** 可组合角色模板、统一成员席位与跨项目权限/配置解析服务 */
export class MemberService {
  constructor(private readonly db: Database.Database) {}

  createRoleProfile(input: CreateRoleProfileInput): RoleProfile {
    const normalizedInput = {
      ...input,
      permissions: RolePermissionsSchema.parse(input.permissions ?? {}),
    };
    const data = parseWithSchema(
      CreateRoleProfileInputSchema,
      normalizedInput,
      "INVALID_ROLE_PROFILE_INPUT",
    );
    const id = crypto.randomUUID();
    const permissions = data.permissions ?? RolePermissionsSchema.parse({});

    runSqliteWrite(
      () => {
        this.db
          .prepare(
            `INSERT INTO role_profiles (
               id, slug, name, department, tier, system_prompt,
               skill_ids_json, default_agent_id, default_model, default_effort,
               required_capabilities_json, default_workspace_mode, permissions_json
             )
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            data.slug,
            data.name,
            data.department,
            data.tier,
            data.systemPrompt,
            stringifyJson(data.skillIds),
            data.defaultAgentId,
            data.defaultModel,
            data.defaultEffort,
            stringifyJson(data.requiredCapabilities),
            data.defaultWorkspaceMode,
            stringifyJson(permissions),
          );
      },
      {
        uniqueMessage: `Role profile slug '${data.slug}' already exists`,
        uniqueCode: "ROLE_SLUG_CONFLICT",
      },
    );

    return this.requireRoleProfileById(id);
  }

  updateRoleProfile(id: string, patch: UpdateRoleProfileInput): RoleProfile {
    const existing = this.requireRoleProfileById(id);
    const data = parseWithSchema(
      UpdateRoleProfilePatchSchema,
      patch,
      "INVALID_ROLE_PROFILE_PATCH",
    );

    const mergedPermissions =
      data.permissions !== undefined
        ? RolePermissionsSchema.parse({
            ...existing.permissions,
            ...data.permissions,
          })
        : undefined;

    const { clauses, values } = buildUpdateSet([
      ["slug", data.slug],
      ["name", data.name],
      ["department", data.department],
      ["tier", data.tier],
      ["system_prompt", data.systemPrompt],
      [
        "skill_ids_json",
        data.skillIds !== undefined ? stringifyJson(data.skillIds) : undefined,
      ],
      ["default_agent_id", data.defaultAgentId],
      ["default_model", data.defaultModel],
      ["default_effort", data.defaultEffort],
      [
        "required_capabilities_json",
        data.requiredCapabilities !== undefined
          ? stringifyJson(data.requiredCapabilities)
          : undefined,
      ],
      ["default_workspace_mode", data.defaultWorkspaceMode],
      [
        "permissions_json",
        mergedPermissions !== undefined
          ? stringifyJson(mergedPermissions)
          : undefined,
      ],
    ]);

    if (clauses.length === 0) {
      return existing;
    }

    values.push(id);

    runSqliteWrite(
      () => {
        this.db
          .prepare(`UPDATE role_profiles SET ${clauses.join(", ")} WHERE id = ?`)
          .run(...values);
      },
      {
        uniqueMessage: `Role profile slug '${data.slug ?? existing.slug}' already exists`,
        uniqueCode: "ROLE_SLUG_CONFLICT",
      },
    );

    return this.requireRoleProfileById(id);
  }

  listRoleProfiles(): RoleProfile[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM role_profiles ORDER BY department ASC, tier ASC, name ASC",
      )
      .all() as RoleProfileRow[];
    return rows.map(mapRoleProfileRow);
  }

  getRoleProfileBySlug(slug: string): RoleProfile | null {
    const row = this.db
      .prepare("SELECT * FROM role_profiles WHERE slug = ? LIMIT 1")
      .get(slug) as RoleProfileRow | undefined;
    return row ? mapRoleProfileRow(row) : null;
  }

  createMember(input: CreateMemberInput): Member {
    const data = parseWithSchema(
      CreateMemberInputSchema,
      input,
      "INVALID_MEMBER_INPUT",
    );

    ensureRowExists(
      this.db,
      "role_profiles",
      data.roleProfileId,
      `Role profile '${data.roleProfileId}' not found`,
      "ROLE_PROFILE_NOT_FOUND",
    );
    if (data.userId) {
      ensureRowExists(
        this.db,
        "users",
        data.userId,
        `User '${data.userId}' not found`,
        "USER_NOT_FOUND",
      );
    }
    if (data.preferredRunnerId) {
      ensureRowExists(
        this.db,
        "runners",
        data.preferredRunnerId,
        `Runner '${data.preferredRunnerId}' not found`,
        "RUNNER_NOT_FOUND",
      );
    }

    const id = crypto.randomUUID();
    this.db
      .prepare(
        `INSERT INTO members (
           id, kind, display_name, role_profile_id, user_id,
           preferred_runner_id, agent_override_json, is_active
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        data.kind,
        data.displayName,
        data.roleProfileId,
        data.userId,
        data.preferredRunnerId,
        stringifyJson(data.agentOverride),
        data.isActive ? 1 : 0,
      );

    return this.requireMemberById(id);
  }

  getMemberById(id: string): Member | null {
    const row = this.db
      .prepare("SELECT * FROM members WHERE id = ? LIMIT 1")
      .get(id) as MemberRow | undefined;
    return row ? mapMemberRow(row) : null;
  }

  assignMemberToProject(input: AssignMemberToProjectInput): ProjectMember {
    const data = parseWithSchema(
      AssignMemberToProjectInputSchema,
      input,
      "INVALID_PROJECT_MEMBER_INPUT",
    );

    ensureRowExists(
      this.db,
      "projects",
      data.projectId,
      `Project '${data.projectId}' not found`,
      "PROJECT_NOT_FOUND",
    );
    ensureRowExists(
      this.db,
      "members",
      data.memberId,
      `Member '${data.memberId}' not found`,
      "MEMBER_NOT_FOUND",
    );
    if (data.roleOverrideId) {
      ensureRowExists(
        this.db,
        "role_profiles",
        data.roleOverrideId,
        `Role profile '${data.roleOverrideId}' not found`,
        "ROLE_PROFILE_NOT_FOUND",
      );
    }
    if (data.runnerOverrideId) {
      ensureRowExists(
        this.db,
        "runners",
        data.runnerOverrideId,
        `Runner '${data.runnerOverrideId}' not found`,
        "RUNNER_NOT_FOUND",
      );
    }

    const id = crypto.randomUUID();
    this.db
      .prepare(
        `INSERT INTO project_members (
           id, project_id, member_id, role_override_id, runner_override_id, enabled
         )
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(project_id, member_id) DO UPDATE SET
           role_override_id = excluded.role_override_id,
           runner_override_id = excluded.runner_override_id,
           enabled = excluded.enabled`,
      )
      .run(
        id,
        data.projectId,
        data.memberId,
        data.roleOverrideId,
        data.runnerOverrideId,
        data.enabled ? 1 : 0,
      );

    const row = this.db
      .prepare(
        "SELECT * FROM project_members WHERE project_id = ? AND member_id = ? LIMIT 1",
      )
      .get(data.projectId, data.memberId) as ProjectMemberRow | undefined;

    return mapProjectMemberRow(
      assertFound(row, "Project member missing after assign", "INTERNAL_ERROR"),
    );
  }

  listProjectMembers(projectId: string): ProjectMemberWithProfile[] {
    const rows = this.db
      .prepare(
        `SELECT pm.*,
                m.kind as m_kind, m.display_name as m_display_name,
                m.role_profile_id as m_role_profile_id, m.user_id as m_user_id,
                m.preferred_runner_id as m_preferred_runner_id,
                m.agent_override_json as m_agent_override_json,
                m.is_active as m_is_active
         FROM project_members pm
         INNER JOIN members m ON m.id = pm.member_id
         WHERE pm.project_id = ?
         ORDER BY m.display_name ASC, pm.id ASC`,
      )
      .all(projectId) as Array<
      ProjectMemberRow & {
        m_kind: string;
        m_display_name: string;
        m_role_profile_id: string;
        m_user_id: string | null;
        m_preferred_runner_id: string | null;
        m_agent_override_json: string;
        m_is_active: number;
      }
    >;

    return rows.map((row) => ({
      ...mapProjectMemberRow(row),
      member: mapMemberRow({
        id: row.member_id,
        kind: row.m_kind,
        display_name: row.m_display_name,
        role_profile_id: row.m_role_profile_id,
        user_id: row.m_user_id,
        preferred_runner_id: row.m_preferred_runner_id,
        agent_override_json: row.m_agent_override_json,
        is_active: row.m_is_active,
      }),
    }));
  }

  /** 解析成员在指定项目下的有效角色权限、CLI、Skill 集与优先 Runner */
  resolveEffectiveMemberConfig(
    projectId: string,
    memberId: string,
  ): EffectiveMemberConfig {
    const projectMemberRow = assertFound(
      this.db
        .prepare(
          "SELECT * FROM project_members WHERE project_id = ? AND member_id = ? LIMIT 1",
        )
        .get(projectId, memberId) as ProjectMemberRow | undefined,
      `Member '${memberId}' is not assigned to project '${projectId}'`,
      "PROJECT_MEMBER_NOT_FOUND",
    );

    const projectMember = mapProjectMemberRow(projectMemberRow);
    const member = this.requireMemberById(memberId);
    const effectiveRoleId =
      projectMember.roleOverrideId ?? member.roleProfileId;
    const role = this.requireRoleProfileById(effectiveRoleId);

    return {
      projectId,
      memberId: member.id,
      kind: member.kind,
      displayName: member.displayName,
      userId: member.userId,
      enabled: member.isActive && projectMember.enabled,
      roleProfileId: role.id,
      roleSlug: role.slug,
      roleName: role.name,
      department: role.department,
      tier: role.tier,
      systemPrompt: role.systemPrompt,
      agentId: member.agentOverride.agentId ?? role.defaultAgentId,
      model: member.agentOverride.model ?? role.defaultModel,
      effort: member.agentOverride.effort ?? role.defaultEffort,
      skillIds: mergeSkillIds(
        role.skillIds,
        member.agentOverride.extraSkillIds,
      ),
      requiredCapabilities: role.requiredCapabilities,
      defaultWorkspaceMode: role.defaultWorkspaceMode,
      preferredRunnerId:
        projectMember.runnerOverrideId ?? member.preferredRunnerId,
      permissions: role.permissions,
    };
  }

  private requireRoleProfileById(id: string): RoleProfile {
    const row = this.db
      .prepare("SELECT * FROM role_profiles WHERE id = ? LIMIT 1")
      .get(id) as RoleProfileRow | undefined;
    return mapRoleProfileRow(
      assertFound(
        row,
        `Role profile '${id}' not found`,
        "ROLE_PROFILE_NOT_FOUND",
      ),
    );
  }

  private requireMemberById(id: string): Member {
    const row = this.db
      .prepare("SELECT * FROM members WHERE id = ? LIMIT 1")
      .get(id) as MemberRow | undefined;
    return mapMemberRow(
      assertFound(row, `Member '${id}' not found`, "MEMBER_NOT_FOUND"),
    );
  }
}
