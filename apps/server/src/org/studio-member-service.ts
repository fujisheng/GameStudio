import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  AttachStudioMemberToProjectInputSchema,
  CreateStudioMemberInputSchema,
  DEFAULT_ORG_PERMISSIONS_BY_ROLE,
  MemberKindSchema,
  StudioDirectoryMemberSchema,
  UpdateProjectMemberBindingInputSchema,
  UpdateStudioMemberInputSchema,
  isBotMemberKind,
  makeOrgPermissionsMap,
  type AttachStudioMemberToProjectInput,
  type CreateStudioMemberInput,
  type OrgProjectPermissionsMap,
  type ProjectOrgMember,
  type StudioDirectoryMember,
  type StudioMemberBindingSummary,
  type UpdateProjectMemberBindingInput,
  type UpdateStudioMemberInput,
} from "@gamestudio/protocol";
import {
  ServiceError,
  assertFound,
  parseJson,
  parseWithSchema,
  stringifyJson,
} from "../services/json-helpers.js";
import type { MemberProfileService } from "./member-profile-service.js";
import type { MemberTemplateService } from "./member-template-service.js";
import type { OrgGraphService } from "./org-graph-service.js";
import type { OrgMessageBus } from "./org-message-bus.js";
import type { OrgSettingsService } from "./org-settings-service.js";
import {
  ensureBotAvatarPreset,
  sanitizeMemberAvatarForClient,
  sanitizeMemberAvatarPatch,
} from "./member-avatar-storage.js";

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

function sanitizeSlug(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  return cleaned || fallback;
}

interface StudioMemberRow {
  id: string;
  kind: string;
  slug: string | null;
  display_name: string;
  user_id: string | null;
  avatar_json: string | null;
  studio_shared: number | null;
  studio_member_note: string | null;
  is_active: number;
  created_at: number | null;
  updated_at: number | null;
  bp_behavior_profile: string | null;
  bp_charter_md: string | null;
  bp_never_rules_json: string | null;
}

interface BindingRow {
  member_id: string;
  project_id: string;
  project_name: string;
  project_slug: string;
  org_role: string | null;
  title: string | null;
  reports_to_member_id: string | null;
  permissions_json: string | null;
  budget_override_json: string | null;
  read_scope_override_json: string | null;
  enabled: number;
  joined_at: number | null;
}

export interface StudioMemberServiceOptions {
  onMemberUpdated?: (projectId: string, memberId: string) => void;
}

/**
 * Manages studio-level cross-project member directory and per-project bindings.
 * Persona (`bot_profiles` + `studio_shared` preference facts) is shared across projects;
 * project permissions, roles, reporting lines, budgets, readScope overrides, messages,
 * work items, and bot turns remain strictly isolated per project.
 */
export class StudioMemberService {
  constructor(
    private readonly db: Database.Database,
    private readonly orgSettingsService: OrgSettingsService,
    private readonly memberTemplateService: MemberTemplateService,
    private readonly memberProfileService: MemberProfileService,
    private readonly orgGraphService: OrgGraphService,
    private readonly orgMessageBus: OrgMessageBus,
    private readonly options: StudioMemberServiceOptions = {},
  ) {}

  private assertCrossProjectEnabled(): void {
    if (!this.orgSettingsService.isFeatureEnabled("org_cross_project_v1")) {
      throw new ServiceError(
        "跨项目成员与桥接特性开关 (org_cross_project_v1) 当前已关闭",
        403,
        "ORG_CROSS_PROJECT_DISABLED",
      );
    }
  }

  private allocateUniqueSlug(base: string, excludeMemberId?: string): string {
    const stmt = this.db.prepare(
      excludeMemberId
        ? "SELECT 1 FROM members WHERE slug = ? AND id <> ? LIMIT 1"
        : "SELECT 1 FROM members WHERE slug = ? LIMIT 1",
    );
    const exists = (s: string) =>
      Boolean(excludeMemberId ? stmt.get(s, excludeMemberId) : stmt.get(s));
    if (!exists(base)) return base;
    for (let i = 0; i < 6; i += 1) {
      const candidate = `${base}-${crypto.randomBytes(2).toString("hex")}`;
      if (!exists(candidate)) return candidate;
    }
    return `${base}-${Date.now().toString(36).slice(-5)}`;
  }

  private resolveFallbackRoleProfileId(): string | null {
    const row = this.db
      .prepare(
        "SELECT id FROM role_profiles WHERE slug IN ('producer-orchestrator', 'client-dev') ORDER BY CASE slug WHEN 'producer-orchestrator' THEN 0 ELSE 1 END LIMIT 1",
      )
      .get() as { id: string } | undefined;
    return row?.id ?? null;
  }

  listStudioDirectory(
    allowedProjectIds: Set<string> | null,
    filter?: {
      sharedOnly?: boolean;
      kind?: "human" | "bot" | "agent" | "pipeline";
      q?: string;
      includeInactive?: boolean;
    },
  ): StudioDirectoryMember[] {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filter?.sharedOnly) {
      clauses.push("m.studio_shared = 1");
    }
    if (filter?.kind) {
      clauses.push("m.kind = ?");
      params.push(filter.kind);
    }
    if (!filter?.includeInactive) {
      clauses.push("m.is_active = 1");
    }
    if (filter?.q?.trim()) {
      const like = `%${filter.q.trim().toLowerCase()}%`;
      clauses.push("(LOWER(m.display_name) LIKE ? OR LOWER(COALESCE(m.slug, '')) LIKE ?)");
      params.push(like, like);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";

    const rows = this.db
      .prepare(
        `SELECT m.id, m.kind, m.slug, m.display_name, m.user_id, m.avatar_json,
                m.studio_shared, m.studio_member_note, m.is_active, m.created_at, m.updated_at,
                bp.behavior_profile AS bp_behavior_profile,
                bp.charter_md AS bp_charter_md,
                bp.never_rules_json AS bp_never_rules_json
         FROM members m
         LEFT JOIN bot_profiles bp ON bp.member_id = m.id
         ${whereSql}
         ORDER BY m.studio_shared DESC, CASE m.kind WHEN 'human' THEN 0 ELSE 1 END, m.display_name ASC`,
      )
      .all(...params) as StudioMemberRow[];

    if (rows.length === 0) return [];

    const memberIds = rows.map((r) => r.id);
    const placeholders = memberIds.map(() => "?").join(", ");

    const bindingRows = this.db
      .prepare(
        `SELECT pm.member_id, pm.project_id, p.name AS project_name, p.slug AS project_slug,
                pm.org_role, pm.title, pm.reports_to_member_id, pm.permissions_json,
                pm.budget_override_json, pm.read_scope_override_json, pm.enabled, pm.joined_at
         FROM project_members pm
         INNER JOIN projects p ON p.id = pm.project_id
         WHERE pm.member_id IN (${placeholders})
         ORDER BY pm.joined_at ASC`,
      )
      .all(...memberIds) as BindingRow[];

    const bindingsByMember = new Map<string, StudioMemberBindingSummary[]>();
    for (const b of bindingRows) {
      if (allowedProjectIds && !allowedProjectIds.has(b.project_id)) {
        continue;
      }
      const list = bindingsByMember.get(b.member_id) ?? [];
      list.push({
        projectId: b.project_id,
        projectName: b.project_name ?? "",
        projectSlug: b.project_slug ?? "",
        orgRole: b.org_role ?? "member",
        title: b.title ?? "",
        reportsToMemberId: b.reports_to_member_id ?? null,
        permissions: parseJson<Partial<OrgProjectPermissionsMap>>(b.permissions_json ?? "{}", {}),
        budgetOverride: parseJson<Record<string, unknown>>(b.budget_override_json ?? "{}", {}),
        readScopeOverride: parseJson<Record<string, unknown>>(b.read_scope_override_json ?? "{}", {}),
        enabled: b.enabled === 1,
        joinedAt: b.joined_at ?? 0,
      });
      bindingsByMember.set(b.member_id, list);
    }

    // Count strictly studio_shared persona preference facts (NEVER project-scoped facts)
    const sharedPrefRows = this.db
      .prepare(
        `SELECT member_id, COUNT(*) AS cnt
         FROM member_memory_facts
         WHERE member_id IN (${placeholders})
           AND scope = 'studio_shared'
           AND project_id IS NULL
           AND freshness_state NOT IN ('forgotten', 'superseded')
         GROUP BY member_id`,
      )
      .all(...memberIds) as Array<{ member_id: string; cnt: number }>;
    const sharedPrefCounts = new Map(sharedPrefRows.map((r) => [r.member_id, r.cnt]));

    return rows.map((row) => {
      const isBot = isBotMemberKind(row.kind);
      const neverRules = isBot ? parseJson<string[]>(row.bp_never_rules_json ?? "[]", []) : [];
      const charter = isBot ? (row.bp_charter_md ?? "").trim() : "";
      return StudioDirectoryMemberSchema.parse({
        memberId: row.id,
        kind: MemberKindSchema.parse(row.kind),
        slug: row.slug ?? null,
        displayName: row.display_name,
        userId: row.user_id ?? null,
        avatar: sanitizeMemberAvatarForClient(
          parseJson<Record<string, unknown>>(row.avatar_json ?? "{}", {}),
        ),
        studioShared: row.studio_shared === 1,
        studioMemberNote: row.studio_member_note ?? "",
        isActive: row.is_active === 1,
        personaSummary: isBot
          ? {
              behaviorProfile: row.bp_behavior_profile ?? "specialist",
              charterExcerpt: charter.slice(0, 200),
              neverRulesCount: neverRules.length,
              sharedPreferencesCount: sharedPrefCounts.get(row.id) ?? 0,
            }
          : null,
        bindings: bindingsByMember.get(row.id) ?? [],
        createdAt: row.created_at ?? 0,
        updatedAt: row.updated_at ?? 0,
      });
    });
  }

  getStudioMember(
    memberId: string,
    allowedProjectIds: Set<string> | null = null,
  ): StudioDirectoryMember | null {
    const all = this.listStudioDirectory(allowedProjectIds, { includeInactive: true });
    return all.find((m) => m.memberId === memberId) ?? null;
  }

  createStudioMember(
    rawInput: CreateStudioMemberInput,
    actor: { userId?: string | null; memberId?: string | null } = {},
  ): StudioDirectoryMember {
    const input = parseWithSchema(CreateStudioMemberInputSchema, rawInput);
    if (input.studioShared) {
      this.assertCrossProjectEnabled();
    }

    const now = Date.now();
    const memberId = newId(input.kind === "bot" ? "sbot" : "smem");
    const slug = this.allocateUniqueSlug(
      sanitizeSlug(input.slug ?? input.displayName, memberId.slice(-6)),
    );

    if (input.initialProjectId) {
      if (input.kind === "bot") {
        this.orgGraphService.validateBotAddition(input.initialProjectId, 1);
      }
    }

    const resolvedAvatar =
      input.kind === "bot"
        ? ensureBotAvatarPreset(
            sanitizeMemberAvatarPatch(input.avatar),
            input.behaviorProfile,
            input.displayName,
          )
        : {
            icon: "user",
            ...sanitizeMemberAvatarPatch(input.avatar),
          };
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO members (
             id, kind, slug, display_name, role_profile_id, user_id,
             preferred_runner_id, agent_override_json, avatar_json,
             studio_shared, studio_member_note, is_active, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, NULL, '{}', ?, ?, ?, 1, ?, ?)`,
        )
        .run(
          memberId,
          input.kind,
          slug,
          input.displayName,
          this.resolveFallbackRoleProfileId(),
          input.kind === "human" ? (input.userId ?? null) : null,
          stringifyJson(resolvedAvatar),
          input.studioShared ? 1 : 0,
          input.studioMemberNote ?? "",
          now,
          now,
        );
    })();

    if (input.kind === "bot") {
      this.memberProfileService.ensureBotProfileForMember(memberId, {
        behaviorProfile: input.behaviorProfile ?? "specialist",
        charterMd: input.charterMd ?? "",
        neverRules: input.neverRules ?? [],
        createdByMemberId: actor.memberId ?? null,
      });
    }

    if (input.initialProjectId) {
      this.attachMemberToProject(input.initialProjectId, {
        memberId,
        orgRole: input.initialOrgRole ?? "member",
        title: input.initialTitle ?? "",
        permissions: input.initialPermissions,
      });
    }

    return assertFound(
      this.getStudioMember(memberId, null) ?? undefined,
      `Studio member '${memberId}' not found`,
      "MEMBER_NOT_FOUND",
    );
  }

  updateStudioMember(
    memberId: string,
    rawPatch: UpdateStudioMemberInput,
  ): StudioDirectoryMember {
    const patch = parseWithSchema(UpdateStudioMemberInputSchema, rawPatch);
    const existing = assertFound(
      this.db
        .prepare("SELECT id, studio_shared, avatar_json FROM members WHERE id = ? LIMIT 1")
        .get(memberId) as { id: string; studio_shared: number; avatar_json: string | null } | undefined,
      `Member '${memberId}' not found`,
      "MEMBER_NOT_FOUND",
    );

    if (patch.studioShared === true && existing.studio_shared !== 1) {
      this.assertCrossProjectEnabled();
    }

    const sets: string[] = ["updated_at = ?"];
    const params: unknown[] = [Date.now()];
    if (patch.displayName !== undefined) {
      sets.push("display_name = ?");
      params.push(patch.displayName);
    }
    if (patch.avatar !== undefined) {
      const currentAvatar = parseJson<Record<string, unknown>>(existing.avatar_json ?? "{}", {});
      const sanitizedPatch = sanitizeMemberAvatarPatch(patch.avatar);
      const merged = { ...currentAvatar, ...sanitizedPatch };
      if (sanitizedPatch.avatarId === null) {
        delete merged.avatarId;
      }
      sets.push("avatar_json = ?");
      params.push(stringifyJson(merged));
    }
    if (patch.studioShared !== undefined) {
      sets.push("studio_shared = ?");
      params.push(patch.studioShared ? 1 : 0);
    }
    if (patch.studioMemberNote !== undefined) {
      sets.push("studio_member_note = ?");
      params.push(patch.studioMemberNote);
    }
    if (patch.isActive !== undefined) {
      sets.push("is_active = ?");
      params.push(patch.isActive ? 1 : 0);
    }
    params.push(memberId);
    this.db.prepare(`UPDATE members SET ${sets.join(", ")} WHERE id = ?`).run(...params);

    const boundProjects = this.db
      .prepare("SELECT project_id FROM project_members WHERE member_id = ?")
      .all(memberId) as Array<{ project_id: string }>;
    for (const bp of boundProjects) {
      this.options.onMemberUpdated?.(bp.project_id, memberId);
    }

    return assertFound(
      this.getStudioMember(memberId, null) ?? undefined,
      `Member '${memberId}' not found`,
      "MEMBER_NOT_FOUND",
    );
  }

  attachMemberToProject(
    projectId: string,
    rawInput: AttachStudioMemberToProjectInput,
  ): ProjectOrgMember {
    const input = parseWithSchema(AttachStudioMemberToProjectInputSchema, rawInput);
    const memberRow = assertFound(
      this.db
        .prepare("SELECT id, kind, display_name, is_active, studio_shared FROM members WHERE id = ? LIMIT 1")
        .get(input.memberId) as
        | { id: string; kind: string; display_name: string; is_active: number; studio_shared: number }
        | undefined,
      `Member '${input.memberId}' not found`,
      "MEMBER_NOT_FOUND",
    );
    if (memberRow.is_active !== 1) {
      throw new ServiceError("已停用成员无法加入项目", 400, "MEMBER_INACTIVE");
    }

    const otherBindings = (
      this.db
        .prepare("SELECT COUNT(*) AS cnt FROM project_members WHERE member_id = ? AND project_id <> ?")
        .get(input.memberId, projectId) as { cnt: number }
    ).cnt;
    if (otherBindings > 0 || memberRow.studio_shared === 1) {
      this.assertCrossProjectEnabled();
    }

    const dup = this.db
      .prepare("SELECT 1 FROM project_members WHERE project_id = ? AND member_id = ? LIMIT 1")
      .get(projectId, input.memberId);
    if (dup) {
      throw new ServiceError("该成员已绑定到当前项目", 409, "MEMBER_ALREADY_IN_PROJECT");
    }

    const isBot = isBotMemberKind(memberRow.kind);
    if (isBot) {
      this.orgGraphService.validateBotAddition(projectId, 1);
    }
    if (input.reportsToMemberId) {
      this.orgGraphService.validateReportingChange(projectId, input.memberId, input.reportsToMemberId);
    }

    const defaultPerms = isBot
      ? input.orgRole === "director"
        ? DEFAULT_ORG_PERMISSIONS_BY_ROLE.coordinator
        : DEFAULT_ORG_PERMISSIONS_BY_ROLE.specialist
      : input.orgRole === "owner"
        ? DEFAULT_ORG_PERMISSIONS_BY_ROLE.owner
        : DEFAULT_ORG_PERMISSIONS_BY_ROLE.contributor;
    const effectivePerms = makeOrgPermissionsMap({
      ...defaultPerms,
      ...(input.permissions ?? {}),
    });

    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO project_members (
           id, project_id, member_id, org_role, title, reports_to_member_id,
           permissions_json, notify_prefs_json, template_snapshot_json, overrides_json,
           budget_override_json, read_scope_override_json, enabled, joined_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, '{}', '{}', '{}', ?, ?, 1, ?)`,
      )
      .run(
        newId("pm"),
        projectId,
        input.memberId,
        input.orgRole,
        input.title,
        input.reportsToMemberId ?? null,
        stringifyJson(effectivePerms),
        stringifyJson(input.budgetOverride ?? {}),
        stringifyJson(input.readScopeOverride ?? {}),
        now,
      );

    // Ensure persona row exists for bots (never copies project-scoped facts/messages/items)
    if (isBot) {
      const profile = this.memberProfileService.ensureBotProfileForMember(input.memberId);
      if (profile.behaviorProfile === "coordinator" || input.orgRole === "director") {
        this.orgMessageBus.ensureHomeThread(projectId, input.memberId, `${memberRow.display_name}对话`);
      }
    }

    const updatedCount = this.memberTemplateService
      .listProjectOrgMembers(projectId)
      .filter((m) => m.enabled).length;
    if (updatedCount > 2) {
      this.orgSettingsService.updateProjectOrgConfig(projectId, { orgMode: "team" });
    }

    this.options.onMemberUpdated?.(projectId, input.memberId);
    return assertFound(
      this.memberTemplateService
        .listProjectOrgMembers(projectId)
        .find((m) => m.memberId === input.memberId),
      "Attached member not found",
      "PROJECT_MEMBER_NOT_FOUND",
    );
  }

  updateProjectBinding(
    projectId: string,
    memberId: string,
    rawPatch: UpdateProjectMemberBindingInput,
  ): ProjectOrgMember {
    const patch = parseWithSchema(UpdateProjectMemberBindingInputSchema, rawPatch);
    const existing = assertFound(
      this.memberTemplateService
        .listProjectOrgMembers(projectId)
        .find((m) => m.memberId === memberId),
      `Project member '${memberId}' not found`,
      "PROJECT_MEMBER_NOT_FOUND",
    );

    if (patch.enabled === true && !existing.enabled && isBotMemberKind(existing.kind)) {
      this.orgGraphService.validateBotAddition(projectId, 1);
    }
    if (patch.reportsToMemberId !== undefined) {
      this.orgGraphService.validateReportingChange(projectId, memberId, patch.reportsToMemberId);
    }

    const nextPerms = patch.permissions
      ? makeOrgPermissionsMap({ ...existing.permissions, ...patch.permissions })
      : existing.permissions;
    const nextBudgetOverride =
      patch.budgetOverride !== undefined
        ? patch.budgetOverride
        : existing.budgetOverride ?? {};
    const nextReadScopeOverride =
      patch.readScopeOverride !== undefined
        ? patch.readScopeOverride
        : existing.readScopeOverride ?? {};

    this.db
      .prepare(
        `UPDATE project_members SET
           org_role = ?, title = ?, reports_to_member_id = ?,
           permissions_json = ?, budget_override_json = ?, read_scope_override_json = ?,
           enabled = ?
         WHERE project_id = ? AND member_id = ?`,
      )
      .run(
        patch.orgRole ?? existing.orgRole,
        patch.title ?? existing.title,
        patch.reportsToMemberId !== undefined ? patch.reportsToMemberId : existing.reportsToMemberId,
        stringifyJson(nextPerms),
        stringifyJson(nextBudgetOverride),
        stringifyJson(nextReadScopeOverride),
        patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled ? 1 : 0,
        projectId,
        memberId,
      );

    this.options.onMemberUpdated?.(projectId, memberId);
    return assertFound(
      this.memberTemplateService
        .listProjectOrgMembers(projectId)
        .find((m) => m.memberId === memberId),
      "Updated binding not found",
      "PROJECT_MEMBER_NOT_FOUND",
    );
  }

  detachMemberFromProject(projectId: string, memberId: string): void {
    const existing = assertFound(
      this.memberTemplateService
        .listProjectOrgMembers(projectId)
        .find((m) => m.memberId === memberId),
      `Project member '${memberId}' not found`,
      "PROJECT_MEMBER_NOT_FOUND",
    );
    if (existing.orgRole === "owner") {
      throw new ServiceError("不能移除项目 Owner 绑定", 400, "CANNOT_DETACH_OWNER");
    }
    this.db.transaction(() => {
      this.db
        .prepare(
          "UPDATE project_members SET reports_to_member_id = NULL WHERE project_id = ? AND reports_to_member_id = ?",
        )
        .run(projectId, memberId);
      this.db
        .prepare("DELETE FROM project_members WHERE project_id = ? AND member_id = ?")
        .run(projectId, memberId);
    })();
    this.options.onMemberUpdated?.(projectId, memberId);
  }
}
