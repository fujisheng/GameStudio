import crypto from "node:crypto";
import type Database from "better-sqlite3";
import {
  DEFAULT_BOT_AVATAR_PRESET_ID,
  isValidBotAvatarPresetId,
  ArchetypeSchema,
  CreateArchetypeInputSchema,
  CreateMemberTemplateInputSchema,
  CreateOrgTemplateInputSchema,
  DEFAULT_ORG_PERMISSIONS_BY_ROLE,
  MemberKindSchema,
  MemberTemplateSchema,
  MemberTemplateSpecSchema,
  MemberTemplateVersionSchema,
  OrgProjectPermissionsMapSchema,
  OrgTemplateExportBundleSchema,
  OrgTemplateSchema,
  OrgTemplateSlotSchema,
  ProjectOrgMemberSchema,
  ReadScopeConfigSchema,
  UpdateMemberTemplateInputSchema,
  UpdateOrgTemplateInputSchema,
  computeTemplateDiff,
  enforceBotReadOnlySandbox,
  isBotMemberKind,
  makeOrgPermissionsMap,
  migrateTemplatePayload,
  sanitizeOrgTemplateForExport,
  sanitizeTemplateForExport,
  validateDerivedArchetype,
  type Archetype,
  type CreateArchetypeInput,
  type CreateMemberTemplateInput,
  type CreateOrgTemplateInput,
  type MemberTemplate,
  type MemberTemplateExportBundle,
  type MemberTemplateSpec,
  type MemberTemplateVersion,
  type OrgProjectPermissionsMap,
  type OrgTemplate,
  type OrgTemplateExportBundle,
  type OrgTemplateSlot,
  type ProjectOrgMember,
  STUDIO_GLOBAL_SCOPE_ID,
  type TemplateFieldDiff,
  type UpdateMemberTemplateInput,
  type UpdateOrgTemplateInput,
} from "@gamestudio/protocol";
import {
  ServiceError,
  assertFound,
  parseJson,
  parseWithSchema,
  runSqliteWrite,
  stringifyJson,
} from "../services/json-helpers.js";
import type { MemberIdentityService } from "./member-identity-service.js";
import type { OrgSettingsService } from "./org-settings-service.js";
import { getOrgScopedTables } from "./org-scope.js";
import {
  ensureBotAvatarPreset,
  sanitizeMemberAvatarForClient,
  sanitizeMemberAvatarPatch,
} from "./member-avatar-storage.js";

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

function sanitizeSlug(raw: string, fallbackPrefix = "tpl"): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return cleaned || `${fallbackPrefix}-${crypto.randomBytes(3).toString("hex")}`;
}

interface ArchetypeRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  base_archetype_id: string | null;
  is_system: number;
  sandbox_profile: string;
  allowed_tool_groups_json: string;
  max_read_scope: string;
  default_permissions_json: string;
  created_by_user_id: string | null;
  created_at: number;
  archived_at: number | null;
}

interface MemberTemplateRow {
  id: string;
  slug: string;
  scope: string;
  project_id: string | null;
  name: string;
  description: string;
  category: string;
  tags_json: string;
  kind: string;
  archetype_id: string;
  default_title: string;
  avatar_json: string;
  behavior_profile: string;
  charter_md: string;
  never_rules_json: string;
  read_scope_json: string;
  memory_policy_json: string;
  turn_model_prefs_json: string;
  dispatch_prefs_json: string;
  recommended_skill_ids_json: string;
  sandbox_policy_json: string;
  default_permissions_json: string;
  autonomy: string;
  budget_json: string;
  default_reporting_hint: string;
  acceptance_checklist_json: string;
  notify_prefs_json: string;
  schema_version: number;
  template_version: number;
  source: string;
  trust: string;
  cloned_from_template_id: string | null;
  cloned_from_version: number | null;
  plugin_id: string | null;
  extensions_json: string;
  is_archived: number;
  created_by_user_id: string | null;
  created_at: number;
  updated_at: number;
}

interface OrgTemplateRow {
  id: string;
  slug: string;
  scope: string;
  project_id: string | null;
  name: string;
  description: string;
  max_org_depth: number;
  max_bots: number;
  slots_json: string;
  schema_version: number;
  template_version: number;
  source: string;
  trust: string;
  plugin_id: string | null;
  extensions_json: string;
  is_archived: number;
  created_by_user_id: string | null;
  created_at: number;
  updated_at: number;
}

interface ProjectOrgMemberRow {
  id: string;
  project_id: string;
  member_id: string;
  org_role: string | null;
  title: string | null;
  reports_to_member_id: string | null;
  permissions_json: string | null;
  notify_prefs_json: string | null;
  source_template_id: string | null;
  source_template_version: number | null;
  template_snapshot_json: string | null;
  overrides_json: string | null;
  enabled: number;
  joined_at: number | null;
  budget_override_json?: string | null;
  read_scope_override_json?: string | null;
  m_kind: string;
  m_slug: string | null;
  m_display_name: string;
  m_user_id: string | null;
  m_avatar_json: string | null;
  m_is_active: number;
  m_studio_shared?: number | null;
  m_source_template_id: string | null;
  m_source_template_version: number | null;
  t_latest_version: number | null;
}

function mapArchetypeRow(row: ArchetypeRow): Archetype {
  return ArchetypeSchema.parse({
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    baseArchetypeId: row.base_archetype_id,
    isSystem: row.is_system === 1,
    sandboxProfile: row.sandbox_profile,
    allowedToolGroups: parseJson<string[]>(row.allowed_tool_groups_json, []),
    maxReadScope: row.max_read_scope,
    defaultPermissions: makeOrgPermissionsMap(
      parseJson<Partial<OrgProjectPermissionsMap>>(row.default_permissions_json, {}),
    ),
    createdByUserId: row.created_by_user_id,
    createdAt: row.created_at,
    archivedAt: row.archived_at,
  });
}

function extractSpecFromRow(row: MemberTemplateRow): MemberTemplateSpec {
  const { policy } = enforceBotReadOnlySandbox(
    parseJson<Record<string, unknown>>(row.sandbox_policy_json, {}),
  );
  return MemberTemplateSpecSchema.parse({
    slug: row.slug,
    name: row.name,
    description: row.description,
    category: row.category,
    tags: parseJson<string[]>(row.tags_json, []),
    kind: row.kind,
    archetypeId: row.archetype_id,
    defaultTitle: row.default_title,
    avatar: parseJson<Record<string, unknown>>(row.avatar_json, {}),
    behaviorProfile: row.behavior_profile,
    charterMd: row.charter_md,
    neverRules: parseJson<string[]>(row.never_rules_json, []),
    readScope: ReadScopeConfigSchema.parse(
      parseJson<Record<string, unknown>>(row.read_scope_json, {}),
    ),
    memoryPolicy: parseJson<Record<string, unknown>>(row.memory_policy_json, {}),
    turnModelPrefs: parseJson<Record<string, unknown>>(row.turn_model_prefs_json, {}),
    dispatchPrefs: parseJson<Record<string, unknown>>(row.dispatch_prefs_json, {}),
    recommendedSkillIds: parseJson<string[]>(row.recommended_skill_ids_json, []),
    sandboxPolicy: policy,
    defaultPermissions: makeOrgPermissionsMap(
      parseJson<Partial<OrgProjectPermissionsMap>>(row.default_permissions_json, {}),
    ),
    autonomy: row.autonomy,
    budget: parseJson<Record<string, unknown>>(row.budget_json, {}),
    defaultReportingHint: row.default_reporting_hint,
    acceptanceChecklist: parseJson<string[]>(row.acceptance_checklist_json, []),
    notifyPrefs: parseJson<Record<string, unknown>>(row.notify_prefs_json, {}),
  });
}

function mapMemberTemplateRow(row: MemberTemplateRow): MemberTemplate {
  return MemberTemplateSchema.parse({
    ...extractSpecFromRow(row),
    id: row.id,
    scope: row.scope,
    projectId: row.project_id,
    schemaVersion: row.schema_version,
    templateVersion: row.template_version,
    source: row.source,
    trust: row.trust,
    clonedFromTemplateId: row.cloned_from_template_id,
    clonedFromVersion: row.cloned_from_version,
    pluginId: row.plugin_id,
    extensions: parseJson<Record<string, unknown>>(row.extensions_json, {}),
    isArchived: row.is_archived === 1,
    createdByUserId: row.created_by_user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

function mapOrgTemplateRow(row: OrgTemplateRow): OrgTemplate {
  const rawSlots = parseJson<unknown[]>(row.slots_json, []);
  const slots: OrgTemplateSlot[] = Array.isArray(rawSlots)
    ? rawSlots.map((s) => OrgTemplateSlotSchema.parse(s))
    : [];
  return OrgTemplateSchema.parse({
    id: row.id,
    slug: row.slug,
    scope: row.scope,
    projectId: row.project_id,
    name: row.name,
    description: row.description,
    maxOrgDepth: row.max_org_depth,
    maxBots: row.max_bots,
    slots,
    schemaVersion: row.schema_version,
    templateVersion: row.template_version,
    source: row.source,
    trust: row.trust,
    pluginId: row.plugin_id,
    extensions: parseJson<Record<string, unknown>>(row.extensions_json, {}),
    isArchived: row.is_archived === 1,
    createdByUserId: row.created_by_user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

export interface BotProfileCreationSpec {
  behaviorProfile?: string;
  charterMd?: string;
  neverRules?: string[];
  readScope?: Record<string, unknown>;
  memoryPolicy?: Record<string, unknown>;
  turnModelPrefs?: Record<string, unknown>;
  dispatchPrefs?: Record<string, unknown>;
  recommendedSkillIds?: string[];
  autonomy?: string;
  budget?: Record<string, unknown>;
}

export interface InstantiateMemberFromTemplateInput {
  templateIdOrSlug: string;
  displayName?: string;
  title?: string;
  kind?: "human" | "bot";
  userId?: string | null;
  reportsToMemberId?: string | null;
  orgRole?: string;
  avatar?: Record<string, unknown>;
  botProfileOverrides?: BotProfileCreationSpec;
  permissionsOverride?: Partial<OrgProjectPermissionsMap>;
  overrides?: Record<string, unknown>;
  preserveOrgMode?: boolean;
}

export interface MemberTemplateServiceOptions {
  onMemberUpdated?: (projectId: string, memberId: string) => void;
  onBotMemberCreated?: (
    projectId: string,
    memberId: string,
    template: MemberTemplate | BotProfileCreationSpec | null,
  ) => void;
  validateBotAddition?: (projectId: string, additionalBots: number) => void;
  validateReportingChange?: (
    projectId: string,
    memberId: string,
    reportsToMemberId: string | null,
  ) => void;
}

/**
 * Manages extensible archetypes, versioned member & org templates,
 * snapshot-on-instantiate project membership, diff sync, and OD-2 solo/blank defaults.
 */
export class MemberTemplateService {
  constructor(
    private readonly db: Database.Database,
    private readonly memberIdentityService: MemberIdentityService,
    private readonly orgSettingsService: OrgSettingsService,
    private readonly options: MemberTemplateServiceOptions = {},
  ) {}

  // ==================== Archetypes ====================

  listArchetypes(includeArchived = false): Archetype[] {
    const sql = includeArchived
      ? "SELECT * FROM archetypes ORDER BY is_system DESC, created_at ASC"
      : "SELECT * FROM archetypes WHERE archived_at IS NULL ORDER BY is_system DESC, created_at ASC";
    const rows = this.db.prepare(sql).all() as ArchetypeRow[];
    return rows.map(mapArchetypeRow);
  }

  getArchetype(idOrSlug: string): Archetype | null {
    const row = this.db
      .prepare("SELECT * FROM archetypes WHERE id = ? OR slug = ? LIMIT 1")
      .get(idOrSlug, idOrSlug) as ArchetypeRow | undefined;
    return row ? mapArchetypeRow(row) : null;
  }

  createDerivedArchetype(input: CreateArchetypeInput, userId?: string | null): Archetype {
    const data = parseWithSchema(CreateArchetypeInputSchema, input, "INVALID_ARCHETYPE_INPUT");
    const base = assertFound(
      this.getArchetype(data.baseArchetypeId) ?? undefined,
      `Base archetype '${data.baseArchetypeId}' not found`,
      "ARCHETYPE_NOT_FOUND",
    );
    const check = validateDerivedArchetype(base, {
      maxReadScope: data.maxReadScope,
      allowedToolGroups: data.allowedToolGroups,
      defaultPermissions: data.defaultPermissions,
    });
    if (!check.valid) {
      throw new ServiceError(check.errors.join("; "), 400, "ARCHETYPE_CEILING_EXCEEDED");
    }
    const id = newId("arc");
    const now = Date.now();
    const allowedGroups = data.allowedToolGroups ?? base.allowedToolGroups;
    const maxReadScope = data.maxReadScope ?? base.maxReadScope;
    const defaultPermissions = makeOrgPermissionsMap({
      ...base.defaultPermissions,
      ...(data.defaultPermissions ?? {}),
    });

    runSqliteWrite(
      () => {
        this.db
          .prepare(
            `INSERT INTO archetypes (
               id, slug, name, description, base_archetype_id, is_system,
               sandbox_profile, allowed_tool_groups_json, max_read_scope,
               default_permissions_json, created_by_user_id, created_at
             ) VALUES (?, ?, ?, ?, ?, 0, 'coordinator', ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            data.slug,
            data.name,
            data.description,
            base.id,
            stringifyJson(allowedGroups),
            maxReadScope,
            stringifyJson(defaultPermissions),
            userId ?? null,
            now,
          );
      },
      {
        uniqueMessage: `Archetype slug '${data.slug}' already exists`,
        uniqueCode: "ARCHETYPE_SLUG_CONFLICT",
      },
    );
    return this.getArchetype(id)!;
  }

  archiveArchetype(id: string): Archetype {
    const existing = assertFound(
      this.getArchetype(id) ?? undefined,
      `Archetype '${id}' not found`,
      "ARCHETYPE_NOT_FOUND",
    );
    if (existing.isSystem) {
      throw new ServiceError("系统基础原型不可归档", 400, "SYSTEM_ARCHETYPE_IMMUTABLE");
    }
    this.db
      .prepare("UPDATE archetypes SET archived_at = ? WHERE id = ?")
      .run(Date.now(), existing.id);
    return this.getArchetype(existing.id)!;
  }

  // ==================== Member Templates ====================

  listTemplates(filter?: {
    scope?: string;
    projectId?: string;
    kind?: string;
    includeArchived?: boolean;
    category?: string;
  }): MemberTemplate[] {
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (!filter?.includeArchived) {
      clauses.push("is_archived = 0");
    }
    if (filter?.scope) {
      clauses.push("scope = ?");
      params.push(filter.scope);
    }
    if (filter?.projectId) {
      clauses.push("(project_id IS NULL OR project_id = ?)");
      params.push(filter.projectId);
    }
    if (filter?.kind && filter.kind !== "all") {
      clauses.push("(kind = ? OR kind = 'any')");
      params.push(filter.kind);
    }
    if (filter?.category) {
      clauses.push("category = ?");
      params.push(filter.category);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db
      .prepare(
        `SELECT * FROM member_templates ${where}
         ORDER BY CASE scope WHEN 'system' THEN 0 WHEN 'studio' THEN 1 ELSE 2 END, updated_at DESC, name ASC`,
      )
      .all(...params) as MemberTemplateRow[];
    return rows.map(mapMemberTemplateRow);
  }

  getTemplate(idOrSlug: string, projectId?: string | null): MemberTemplate | null {
    const row = projectId
      ? (this.db
          .prepare(
            `SELECT * FROM member_templates
             WHERE id = ? OR (slug = ? AND (project_id = ? OR project_id IS NULL))
             ORDER BY CASE WHEN project_id = ? THEN 0 ELSE 1 END
             LIMIT 1`,
          )
          .get(idOrSlug, idOrSlug, projectId, projectId) as MemberTemplateRow | undefined)
      : (this.db
          .prepare(
            `SELECT * FROM member_templates
             WHERE id = ? OR (slug = ? AND project_id IS NULL)
             LIMIT 1`,
          )
          .get(idOrSlug, idOrSlug) as MemberTemplateRow | undefined);
    return row ? mapMemberTemplateRow(row) : null;
  }

  createTemplate(input: CreateMemberTemplateInput, userId?: string | null): MemberTemplate {
    const data = parseWithSchema(
      CreateMemberTemplateInputSchema,
      input,
      "INVALID_MEMBER_TEMPLATE_INPUT",
    );
    const archetype = assertFound(
      this.getArchetype(data.archetypeId ?? "specialist") ?? undefined,
      `Archetype '${data.archetypeId ?? "specialist"}' not found`,
      "ARCHETYPE_NOT_FOUND",
    );
    const { policy } = enforceBotReadOnlySandbox(data.sandboxPolicy);
    const now = Date.now();
    const id = newId("mtpl");
    const slug = sanitizeSlug(data.slug, "tpl");
    const scope = data.scope === "project" && data.projectId ? "project" : "studio";
    const projectId = scope === "project" ? data.projectId ?? null : null;
    const defaultPermissions = makeOrgPermissionsMap(
      data.defaultPermissions ??
        (data.kind === "human"
          ? DEFAULT_ORG_PERMISSIONS_BY_ROLE.contributor
          : archetype.defaultPermissions),
    );
    const spec = MemberTemplateSpecSchema.parse({
      slug,
      name: data.name,
      description: data.description ?? "",
      category: data.category ?? "general",
      tags: data.tags ?? [],
      kind: data.kind ?? "bot",
      archetypeId: archetype.id,
      defaultTitle: data.defaultTitle ?? "",
      avatar: data.avatar ?? {},
      behaviorProfile: data.behaviorProfile ?? "specialist",
      charterMd: data.charterMd ?? "",
      neverRules: data.neverRules ?? [],
      readScope: data.readScope ?? { tier: "R0", allowedDocGlobs: [] },
      memoryPolicy: data.memoryPolicy ?? {},
      turnModelPrefs: data.turnModelPrefs ?? {},
      dispatchPrefs: data.dispatchPrefs ?? {},
      recommendedSkillIds: data.recommendedSkillIds ?? [],
      sandboxPolicy: policy,
      defaultPermissions,
      autonomy: data.autonomy ?? "key_decisions",
      budget: data.budget ?? {},
      defaultReportingHint: data.defaultReportingHint ?? "owner",
      acceptanceChecklist: data.acceptanceChecklist ?? [],
      notifyPrefs: data.notifyPrefs ?? {},
    });

    runSqliteWrite(
      () => {
        this.db.transaction(() => {
          this.db
            .prepare(
              `INSERT INTO member_templates (
                 id, slug, scope, project_id, name, description, category, tags_json,
                 kind, archetype_id, default_title, avatar_json, behavior_profile,
                 charter_md, never_rules_json, read_scope_json, memory_policy_json,
                 turn_model_prefs_json, dispatch_prefs_json, recommended_skill_ids_json,
                 sandbox_policy_json, default_permissions_json, autonomy, budget_json,
                 default_reporting_hint, acceptance_checklist_json, notify_prefs_json,
                 schema_version, template_version, source, trust, extensions_json,
                 is_archived, created_by_user_id, created_at, updated_at
               ) VALUES (
                 ?, ?, ?, ?, ?, ?, ?, ?,
                 ?, ?, ?, ?, ?,
                 ?, ?, ?, ?,
                 ?, ?, ?,
                 ?, ?, ?, ?,
                 ?, ?, ?,
                 1, 1, 'user', 'trusted', ?,
                 0, ?, ?, ?
               )`,
            )
            .run(
              id,
              spec.slug,
              scope,
              projectId,
              spec.name,
              spec.description,
              spec.category,
              stringifyJson(spec.tags),
              spec.kind,
              spec.archetypeId,
              spec.defaultTitle,
              stringifyJson(spec.avatar),
              spec.behaviorProfile,
              spec.charterMd,
              stringifyJson(spec.neverRules),
              stringifyJson(spec.readScope),
              stringifyJson(spec.memoryPolicy),
              stringifyJson(spec.turnModelPrefs),
              stringifyJson(spec.dispatchPrefs),
              stringifyJson(spec.recommendedSkillIds),
              stringifyJson(spec.sandboxPolicy),
              stringifyJson(spec.defaultPermissions),
              spec.autonomy,
              stringifyJson(spec.budget),
              spec.defaultReportingHint,
              stringifyJson(spec.acceptanceChecklist),
              stringifyJson(spec.notifyPrefs),
              stringifyJson(data.extensions ?? {}),
              userId ?? null,
              now,
              now,
            );

          this.db
            .prepare(
              `INSERT INTO member_template_versions (template_id, version, spec_json, changelog, created_by_user_id, created_at)
               VALUES (?, 1, ?, ?, ?, ?)`,
            )
            .run(id, stringifyJson(spec), data.changelog ?? "Initial version", userId ?? null, now);
        })();
      },
      {
        uniqueMessage: `Member template slug '${slug}' already exists`,
        uniqueCode: "TEMPLATE_SLUG_CONFLICT",
      },
    );

    return this.getTemplate(id)!;
  }

  updateTemplate(
    id: string,
    patch: UpdateMemberTemplateInput,
    userId?: string | null,
  ): MemberTemplate {
    const existing = assertFound(
      this.getTemplate(id) ?? undefined,
      `Member template '${id}' not found`,
      "TEMPLATE_NOT_FOUND",
    );
    if (existing.source === "system") {
      throw new ServiceError(
        "系统内置模板为只读，请先克隆后再编辑",
        400,
        "SYSTEM_TEMPLATE_READONLY",
      );
    }
    const data = parseWithSchema(
      UpdateMemberTemplateInputSchema,
      patch,
      "INVALID_MEMBER_TEMPLATE_PATCH",
    );
    const archetypeId = data.archetypeId ?? existing.archetypeId;
    assertFound(
      this.getArchetype(archetypeId) ?? undefined,
      `Archetype '${archetypeId}' not found`,
      "ARCHETYPE_NOT_FOUND",
    );
    const { policy } = enforceBotReadOnlySandbox(data.sandboxPolicy ?? existing.sandboxPolicy);
    const nextVersion = existing.templateVersion + 1;
    const now = Date.now();
    const spec = MemberTemplateSpecSchema.parse({
      slug: data.slug ? sanitizeSlug(data.slug) : existing.slug,
      name: data.name ?? existing.name,
      description: data.description ?? existing.description,
      category: data.category ?? existing.category,
      tags: data.tags ?? existing.tags,
      kind: data.kind ?? existing.kind,
      archetypeId,
      defaultTitle: data.defaultTitle ?? existing.defaultTitle,
      avatar: data.avatar ?? existing.avatar,
      behaviorProfile: data.behaviorProfile ?? existing.behaviorProfile,
      charterMd: data.charterMd ?? existing.charterMd,
      neverRules: data.neverRules ?? existing.neverRules,
      readScope: data.readScope ?? existing.readScope,
      memoryPolicy: data.memoryPolicy ?? existing.memoryPolicy,
      turnModelPrefs: data.turnModelPrefs ?? existing.turnModelPrefs,
      dispatchPrefs: data.dispatchPrefs ?? existing.dispatchPrefs,
      recommendedSkillIds: data.recommendedSkillIds ?? existing.recommendedSkillIds,
      sandboxPolicy: policy,
      defaultPermissions: makeOrgPermissionsMap(
        data.defaultPermissions ?? existing.defaultPermissions,
      ),
      autonomy: data.autonomy ?? existing.autonomy,
      budget: data.budget ?? existing.budget,
      defaultReportingHint: data.defaultReportingHint ?? existing.defaultReportingHint,
      acceptanceChecklist: data.acceptanceChecklist ?? existing.acceptanceChecklist,
      notifyPrefs: data.notifyPrefs ?? existing.notifyPrefs,
    });

    runSqliteWrite(
      () => {
        this.db.transaction(() => {
          this.db
            .prepare(
              `UPDATE member_templates SET
                 slug = ?, name = ?, description = ?, category = ?, tags_json = ?,
                 kind = ?, archetype_id = ?, default_title = ?, avatar_json = ?, behavior_profile = ?,
                 charter_md = ?, never_rules_json = ?, read_scope_json = ?, memory_policy_json = ?,
                 turn_model_prefs_json = ?, dispatch_prefs_json = ?, recommended_skill_ids_json = ?,
                 sandbox_policy_json = ?, default_permissions_json = ?, autonomy = ?, budget_json = ?,
                 default_reporting_hint = ?, acceptance_checklist_json = ?, notify_prefs_json = ?,
                 template_version = ?, extensions_json = ?, updated_at = ?
               WHERE id = ?`,
            )
            .run(
              spec.slug,
              spec.name,
              spec.description,
              spec.category,
              stringifyJson(spec.tags),
              spec.kind,
              spec.archetypeId,
              spec.defaultTitle,
              stringifyJson(spec.avatar),
              spec.behaviorProfile,
              spec.charterMd,
              stringifyJson(spec.neverRules),
              stringifyJson(spec.readScope),
              stringifyJson(spec.memoryPolicy),
              stringifyJson(spec.turnModelPrefs),
              stringifyJson(spec.dispatchPrefs),
              stringifyJson(spec.recommendedSkillIds),
              stringifyJson(spec.sandboxPolicy),
              stringifyJson(spec.defaultPermissions),
              spec.autonomy,
              stringifyJson(spec.budget),
              spec.defaultReportingHint,
              stringifyJson(spec.acceptanceChecklist),
              stringifyJson(spec.notifyPrefs),
              nextVersion,
              stringifyJson(data.extensions ?? existing.extensions),
              now,
              existing.id,
            );
          this.db
            .prepare(
              `INSERT INTO member_template_versions (template_id, version, spec_json, changelog, created_by_user_id, created_at)
               VALUES (?, ?, ?, ?, ?, ?)`,
            )
            .run(
              existing.id,
              nextVersion,
              stringifyJson(spec),
              data.changelog ?? `Updated to v${nextVersion}`,
              userId ?? null,
              now,
            );
        })();
      },
      {
        uniqueMessage: `Member template slug '${spec.slug}' already exists`,
        uniqueCode: "TEMPLATE_SLUG_CONFLICT",
      },
    );

    return this.getTemplate(existing.id)!;
  }

  cloneTemplate(
    id: string,
    overrides?: { slug?: string; name?: string; scope?: "studio" | "project"; projectId?: string | null },
    userId?: string | null,
  ): MemberTemplate {
    const source = assertFound(
      this.getTemplate(id) ?? undefined,
      `Member template '${id}' not found`,
      "TEMPLATE_NOT_FOUND",
    );
    const clonedSlug = overrides?.slug
      ? sanitizeSlug(overrides.slug)
      : `${source.slug}-${crypto.randomBytes(2).toString("hex")}`;
    const created = this.createTemplate(
      {
        slug: clonedSlug,
        name: overrides?.name?.trim() || `${source.name} (副本)`,
        description: source.description,
        category: source.category,
        tags: source.tags,
        kind: source.kind,
        archetypeId: source.archetypeId,
        defaultTitle: source.defaultTitle,
        avatar: source.avatar,
        behaviorProfile: source.behaviorProfile,
        charterMd: source.charterMd,
        neverRules: source.neverRules,
        readScope: source.readScope,
        memoryPolicy: source.memoryPolicy,
        turnModelPrefs: source.turnModelPrefs,
        dispatchPrefs: source.dispatchPrefs,
        recommendedSkillIds: source.recommendedSkillIds,
        sandboxPolicy: source.sandboxPolicy,
        defaultPermissions: source.defaultPermissions,
        autonomy: source.autonomy,
        budget: source.budget,
        defaultReportingHint: source.defaultReportingHint,
        acceptanceChecklist: source.acceptanceChecklist,
        notifyPrefs: source.notifyPrefs,
        scope: overrides?.scope ?? "studio",
        projectId: overrides?.projectId ?? null,
        changelog: `Cloned from ${source.slug} v${source.templateVersion}`,
      },
      userId,
    );
    this.db
      .prepare(
        `UPDATE member_templates
         SET cloned_from_template_id = ?, cloned_from_version = ?
         WHERE id = ?`,
      )
      .run(source.id, source.templateVersion, created.id);
    return this.getTemplate(created.id)!;
  }

  archiveTemplate(id: string): MemberTemplate {
    const existing = assertFound(
      this.getTemplate(id) ?? undefined,
      `Member template '${id}' not found`,
      "TEMPLATE_NOT_FOUND",
    );
    if (existing.source === "system") {
      throw new ServiceError("系统内置模板不可归档", 400, "SYSTEM_TEMPLATE_READONLY");
    }
    this.db
      .prepare("UPDATE member_templates SET is_archived = 1, updated_at = ? WHERE id = ?")
      .run(Date.now(), existing.id);
    return this.getTemplate(existing.id)!;
  }

  restoreTemplate(id: string): MemberTemplate {
    const existing = assertFound(
      this.getTemplate(id) ?? undefined,
      `Member template '${id}' not found`,
      "TEMPLATE_NOT_FOUND",
    );
    this.db
      .prepare("UPDATE member_templates SET is_archived = 0, updated_at = ? WHERE id = ?")
      .run(Date.now(), existing.id);
    return this.getTemplate(existing.id)!;
  }

  trustTemplate(id: string): MemberTemplate {
    const existing = assertFound(
      this.getTemplate(id) ?? undefined,
      `Member template '${id}' not found`,
      "TEMPLATE_NOT_FOUND",
    );
    this.db
      .prepare("UPDATE member_templates SET trust = 'trusted', updated_at = ? WHERE id = ?")
      .run(Date.now(), existing.id);
    return this.getTemplate(existing.id)!;
  }

  deleteTemplate(id: string): void {
    const existing = assertFound(
      this.getTemplate(id) ?? undefined,
      `Member template '${id}' not found`,
      "TEMPLATE_NOT_FOUND",
    );
    if (existing.source === "system") {
      throw new ServiceError("系统内置模板不可删除", 400, "SYSTEM_TEMPLATE_READONLY");
    }
    this.db.prepare("DELETE FROM member_templates WHERE id = ?").run(existing.id);
  }

  listTemplateVersions(templateId: string): MemberTemplateVersion[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM member_template_versions
         WHERE template_id = ?
         ORDER BY version DESC`,
      )
      .all(templateId) as Array<{
      template_id: string;
      version: number;
      spec_json: string;
      changelog: string;
      created_by_user_id: string | null;
      created_at: number;
    }>;
    return rows.map((r) =>
      MemberTemplateVersionSchema.parse({
        templateId: r.template_id,
        version: r.version,
        spec: parseJson<Record<string, unknown>>(r.spec_json, {}),
        changelog: r.changelog,
        createdByUserId: r.created_by_user_id,
        createdAt: r.created_at,
      }),
    );
  }

  diffTemplateVersions(templateId: string, fromVersion: number, toVersion?: number): TemplateFieldDiff[] {
    const versions = this.listTemplateVersions(templateId);
    const from = versions.find((v) => v.version === fromVersion);
    const to = toVersion ? versions.find((v) => v.version === toVersion) : versions[0];
    if (!from || !to) {
      throw new ServiceError("Template version not found", 404, "TEMPLATE_VERSION_NOT_FOUND");
    }
    return computeTemplateDiff(from.spec as unknown as Record<string, unknown>, to.spec);
  }

  exportTemplate(id: string): MemberTemplateExportBundle {
    const tpl = assertFound(
      this.getTemplate(id) ?? undefined,
      `Member template '${id}' not found`,
      "TEMPLATE_NOT_FOUND",
    );
    return sanitizeTemplateForExport(tpl);
  }

  importTemplate(
    rawPayload: unknown,
    options?: { scope?: "studio" | "project"; projectId?: string | null; userId?: string | null },
  ): { template: MemberTemplate; warnings: string[] } {
    const { spec, warnings } = migrateTemplatePayload(rawPayload);
    const safeArchetypeId = this.getArchetype(spec.archetypeId) ? spec.archetypeId : "specialist";
    if (safeArchetypeId !== spec.archetypeId) {
      warnings.push(`未找到原型 '${spec.archetypeId}'，已降级为 'specialist'。`);
    }
    let slug = spec.slug;
    if (this.getTemplate(slug, options?.projectId)) {
      slug = `${slug}-${crypto.randomBytes(2).toString("hex")}`;
    }
    const created = this.createTemplate(
      {
        ...spec,
        slug,
        archetypeId: safeArchetypeId,
        scope: options?.scope ?? "studio",
        projectId: options?.projectId ?? null,
        changelog: "Imported from bundle (untrusted)",
      },
      options?.userId,
    );
    this.db
      .prepare("UPDATE member_templates SET source = 'imported', trust = 'untrusted' WHERE id = ?")
      .run(created.id);
    return { template: this.getTemplate(created.id)!, warnings };
  }

  importFromLegacyRole(
    roleId: string,
    options?: { slug?: string; name?: string; userId?: string | null } | string | null,
  ): MemberTemplate {
    const opts =
      typeof options === "string" || options == null
        ? { userId: options ?? null }
        : options;
    const role = this.db
      .prepare("SELECT * FROM role_profiles WHERE id = ? OR slug = ? LIMIT 1")
      .get(roleId, roleId) as
      | {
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
          default_workspace_mode: string;
        }
      | undefined;
    if (!role) {
      throw new ServiceError(`Legacy role '${roleId}' not found`, 404, "ROLE_PROFILE_NOT_FOUND");
    }
    const baseSlug = opts.slug ? sanitizeSlug(opts.slug, "legacy") : `legacy-${role.slug}`;
    const slug = this.getTemplate(baseSlug)
      ? `${baseSlug}-${crypto.randomBytes(2).toString("hex")}`
      : baseSlug;
    return this.createTemplate(
      {
        slug,
        name: opts.name?.trim() || role.name,
        description: `从旧岗位预设「${role.slug}」导入`,
        category: role.department,
        tags: ["legacy-role", role.department],
        kind: "bot",
        archetypeId: role.tier === "lead" ? "manager" : "specialist",
        defaultTitle: opts.name?.trim() || role.name,
        behaviorProfile: role.tier === "lead" ? "coordinator" : "specialist",
        charterMd: role.system_prompt,
        recommendedSkillIds: parseJson<string[]>(role.skill_ids_json, []),
        dispatchPrefs: {
          preferredProviderId: role.default_agent_id,
          preferredModelId: role.default_model ?? undefined,
          preferredEffort: role.default_effort ?? undefined,
          workspaceMode: role.default_workspace_mode,
        },
        scope: "studio",
        changelog: `Imported from legacy role_profiles '${role.slug}'`,
      },
      opts.userId,
    );
  }

  // ==================== Org Templates ====================

  listOrgTemplates(filter?: {
    scope?: string;
    projectId?: string;
    includeArchived?: boolean;
  }): OrgTemplate[] {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (!filter?.includeArchived) {
      clauses.push("is_archived = 0");
    }
    if (filter?.scope) {
      clauses.push("scope = ?");
      params.push(filter.scope);
    }
    if (filter?.projectId) {
      clauses.push("(project_id IS NULL OR project_id = ?)");
      params.push(filter.projectId);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.db
      .prepare(
        `SELECT * FROM org_templates ${where}
         ORDER BY CASE slug WHEN 'starter-solo' THEN 0 WHEN 'starter-blank' THEN 1 ELSE 2 END, updated_at DESC`,
      )
      .all(...params) as OrgTemplateRow[];
    return rows.map(mapOrgTemplateRow);
  }

  getOrgTemplate(idOrSlug: string, projectId?: string | null): OrgTemplate | null {
    const row = projectId
      ? (this.db
          .prepare(
            `SELECT * FROM org_templates
             WHERE id = ? OR (slug = ? AND (project_id = ? OR project_id IS NULL))
             ORDER BY CASE WHEN project_id = ? THEN 0 ELSE 1 END
             LIMIT 1`,
          )
          .get(idOrSlug, idOrSlug, projectId, projectId) as OrgTemplateRow | undefined)
      : (this.db
          .prepare(
            `SELECT * FROM org_templates
             WHERE id = ? OR (slug = ? AND project_id IS NULL)
             LIMIT 1`,
          )
          .get(idOrSlug, idOrSlug) as OrgTemplateRow | undefined);
    return row ? mapOrgTemplateRow(row) : null;
  }

  createOrgTemplate(input: CreateOrgTemplateInput, userId?: string | null): OrgTemplate {
    const data = parseWithSchema(CreateOrgTemplateInputSchema, input, "INVALID_ORG_TEMPLATE_INPUT");
    const id = newId("otpl");
    const now = Date.now();
    const scope = data.scope === "project" && data.projectId ? "project" : "studio";
    const projectId = scope === "project" ? data.projectId ?? null : null;

    runSqliteWrite(
      () => {
        this.db
          .prepare(
            `INSERT INTO org_templates (
               id, slug, scope, project_id, name, description,
               max_org_depth, max_bots, slots_json, schema_version, template_version,
               source, trust, extensions_json, is_archived, created_by_user_id, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 'user', 'trusted', ?, 0, ?, ?, ?)`,
          )
          .run(
            id,
            data.slug,
            scope,
            projectId,
            data.name,
            data.description,
            data.maxOrgDepth,
            data.maxBots,
            stringifyJson(data.slots),
            stringifyJson(data.extensions ?? {}),
            userId ?? null,
            now,
            now,
          );
      },
      {
        uniqueMessage: `Org template slug '${data.slug}' already exists`,
        uniqueCode: "ORG_TEMPLATE_SLUG_CONFLICT",
      },
    );
    return this.getOrgTemplate(id)!;
  }

  updateOrgTemplate(id: string, patch: UpdateOrgTemplateInput): OrgTemplate {
    const existing = assertFound(
      this.getOrgTemplate(id) ?? undefined,
      `Org template '${id}' not found`,
      "ORG_TEMPLATE_NOT_FOUND",
    );
    if (existing.source === "system") {
      throw new ServiceError("系统内置组织模板为只读，请先克隆后再编辑", 400, "SYSTEM_TEMPLATE_READONLY");
    }
    const data = parseWithSchema(UpdateOrgTemplateInputSchema, patch, "INVALID_ORG_TEMPLATE_PATCH");
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE org_templates SET
           slug = ?, name = ?, description = ?, max_org_depth = ?, max_bots = ?,
           slots_json = ?, template_version = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        data.slug ?? existing.slug,
        data.name ?? existing.name,
        data.description ?? existing.description,
        data.maxOrgDepth ?? existing.maxOrgDepth,
        data.maxBots ?? existing.maxBots,
        stringifyJson(data.slots ?? existing.slots),
        existing.templateVersion + 1,
        now,
        existing.id,
      );
    return this.getOrgTemplate(existing.id)!;
  }

  cloneOrgTemplate(
    id: string,
    overrides?: { slug?: string; name?: string },
    userId?: string | null,
  ): OrgTemplate {
    const source = assertFound(
      this.getOrgTemplate(id) ?? undefined,
      `Org template '${id}' not found`,
      "ORG_TEMPLATE_NOT_FOUND",
    );
    return this.createOrgTemplate(
      {
        slug: overrides?.slug
          ? sanitizeSlug(overrides.slug, "otpl")
          : `${source.slug}-${crypto.randomBytes(2).toString("hex")}`,
        name: overrides?.name?.trim() || `${source.name} (副本)`,
        description: source.description,
        maxOrgDepth: source.maxOrgDepth,
        maxBots: source.maxBots,
        slots: source.slots,
        scope: "studio",
      },
      userId,
    );
  }

  archiveOrgTemplate(id: string): OrgTemplate {
    const existing = assertFound(
      this.getOrgTemplate(id) ?? undefined,
      `Org template '${id}' not found`,
      "ORG_TEMPLATE_NOT_FOUND",
    );
    if (existing.source === "system") {
      throw new ServiceError("系统内置组织模板不可归档", 400, "SYSTEM_TEMPLATE_READONLY");
    }
    this.db
      .prepare("UPDATE org_templates SET is_archived = 1, updated_at = ? WHERE id = ?")
      .run(Date.now(), existing.id);
    return this.getOrgTemplate(existing.id)!;
  }

  restoreOrgTemplate(id: string): OrgTemplate {
    const existing = assertFound(
      this.getOrgTemplate(id) ?? undefined,
      `Org template '${id}' not found`,
      "ORG_TEMPLATE_NOT_FOUND",
    );
    this.db
      .prepare("UPDATE org_templates SET is_archived = 0, updated_at = ? WHERE id = ?")
      .run(Date.now(), existing.id);
    return this.getOrgTemplate(existing.id)!;
  }

  deleteOrgTemplate(id: string): void {
    const existing = assertFound(
      this.getOrgTemplate(id) ?? undefined,
      `Org template '${id}' not found`,
      "ORG_TEMPLATE_NOT_FOUND",
    );
    if (existing.source === "system") {
      throw new ServiceError("系统内置组织模板不可删除", 400, "SYSTEM_TEMPLATE_READONLY");
    }
    this.db.prepare("DELETE FROM org_templates WHERE id = ?").run(existing.id);
  }

  exportOrgTemplate(id: string): OrgTemplateExportBundle {
    const existing = assertFound(
      this.getOrgTemplate(id) ?? undefined,
      `Org template '${id}' not found`,
      "ORG_TEMPLATE_NOT_FOUND",
    );
    return sanitizeOrgTemplateForExport(existing);
  }

  importOrgTemplate(rawPayload: unknown, userId?: string | null): OrgTemplate {
    const bundle = parseWithSchema(
      OrgTemplateExportBundleSchema,
      rawPayload,
      "INVALID_ORG_TEMPLATE_BUNDLE",
    );
    let slug = sanitizeSlug(bundle.orgTemplate.slug, "otpl");
    if (this.getOrgTemplate(slug)) {
      slug = `${slug}-${crypto.randomBytes(2).toString("hex")}`;
    }
    const created = this.createOrgTemplate(
      {
        slug,
        name: bundle.orgTemplate.name,
        description: bundle.orgTemplate.description,
        maxOrgDepth: bundle.orgTemplate.maxOrgDepth,
        maxBots: bundle.orgTemplate.maxBots,
        slots: bundle.orgTemplate.slots,
        scope: "studio",
      },
      userId,
    );
    this.db
      .prepare("UPDATE org_templates SET source = 'imported', trust = 'untrusted' WHERE id = ?")
      .run(created.id);
    return this.getOrgTemplate(created.id)!;
  }

  // ==================== Project Org Members & Reporting Graph ====================

  private checkReportingGraphLimits(
    projectId: string,
    memberId: string,
    reportsToMemberId: string | null,
    maxOrgDepth: number,
  ): void {
    if (this.options.validateReportingChange) {
      this.options.validateReportingChange(projectId, memberId, reportsToMemberId);
      return;
    }
    if (!reportsToMemberId) return;
    if (reportsToMemberId === memberId) {
      throw new ServiceError("汇报线不能指向自己", 409, "ORG_CYCLE");
    }
    const t = getOrgScopedTables(projectId);
    const rows = this.db
      .prepare(
        `SELECT member_id, org_role, reports_to_member_id FROM ${t.projectMembers} WHERE project_id = ? AND enabled = 1`,
      )
      .all(projectId) as Array<{
      member_id: string;
      org_role: string;
      reports_to_member_id: string | null;
    }>;
    if (!rows.some((r) => r.member_id === reportsToMemberId)) {
      throw new ServiceError(
        `目标上级 '${reportsToMemberId}' 不属于当前项目或未启用`,
        400,
        "ORG_CROSS_PROJECT_PARENT",
      );
    }
    const parentOf = new Map(rows.map((r) => [r.member_id, r.reports_to_member_id]));
    const roleOf = new Map(rows.map((r) => [r.member_id, r.org_role]));
    parentOf.set(memberId, reportsToMemberId);

    const visited = new Set<string>([memberId]);
    const chain: string[] = [];
    let cur: string | null | undefined = reportsToMemberId;
    while (cur) {
      if (visited.has(cur)) {
        throw new ServiceError("汇报线存在循环引用", 409, "ORG_CYCLE");
      }
      visited.add(cur);
      chain.push(cur);
      cur = parentOf.get(cur) ?? null;
    }
    const topIsOwner = roleOf.get(chain[chain.length - 1]!) === "owner";
    const depth = topIsOwner ? chain.length : chain.length + 1;
    if (depth > maxOrgDepth) {
      throw new ServiceError(
        `组织层级超过上限（maxOrgDepth=${maxOrgDepth}）`,
        409,
        "ORG_DEPTH_EXCEEDED",
      );
    }
  }

  private resolveFallbackRoleProfileId(): string | null {
    const row = this.db
      .prepare(
        "SELECT id FROM role_profiles WHERE slug IN ('producer-orchestrator', 'client-dev') ORDER BY CASE slug WHEN 'producer-orchestrator' THEN 0 ELSE 1 END LIMIT 1",
      )
      .get() as { id: string } | undefined;
    return row?.id ?? null;
  }

  listProjectOrgMembers(projectId: string): ProjectOrgMember[] {
    const t = getOrgScopedTables(projectId);
    const rows = this.db
      .prepare(
        `SELECT pm.*,
                m.kind AS m_kind, m.slug AS m_slug, m.display_name AS m_display_name,
                m.user_id AS m_user_id, m.avatar_json AS m_avatar_json,
                m.is_active AS m_is_active,
                m.studio_shared AS m_studio_shared,
                m.source_template_id AS m_source_template_id,
                m.source_template_version AS m_source_template_version,
                mt.template_version AS t_latest_version
         FROM ${t.projectMembers} pm
         INNER JOIN members m ON m.id = pm.member_id
         LEFT JOIN member_templates mt ON mt.id = COALESCE(pm.source_template_id, m.source_template_id)
         WHERE pm.project_id = ?
         ORDER BY CASE pm.org_role WHEN 'owner' THEN 0 WHEN 'director' THEN 1 ELSE 2 END, pm.joined_at ASC, m.display_name ASC`,
      )
      .all(projectId) as ProjectOrgMemberRow[];

    const workCounts = new Map<string, number>();
    const ticketCounts = new Map<string, number>();
    if (!t.isGlobal) {
      const wiRows = this.db
        .prepare(
          `SELECT assignee_member_id, owner_member_id
           FROM work_items
           WHERE project_id = ? AND archived_at IS NULL AND status NOT IN ('done', 'canceled')`,
        )
        .all(projectId) as Array<{ assignee_member_id: string | null; owner_member_id: string }>;
      for (const r of wiRows) {
        const target = r.assignee_member_id ?? r.owner_member_id;
        workCounts.set(target, (workCounts.get(target) ?? 0) + 1);
      }

      const tRows = this.db
        .prepare(
          `SELECT owner_member_id, COUNT(*) AS cnt
           FROM scheduling_tickets
           WHERE project_id = ? AND archived_at IS NULL AND ended_at IS NULL AND owner_member_id IS NOT NULL
           GROUP BY owner_member_id`,
        )
        .all(projectId) as Array<{ owner_member_id: string; cnt: number }>;
      for (const r of tRows) {
        ticketCounts.set(r.owner_member_id, r.cnt);
      }
    }

    return rows.map((row) => {
      const sourceTemplateId = row.source_template_id ?? row.m_source_template_id ?? null;
      const sourceTemplateVersion = row.source_template_version ?? row.m_source_template_version ?? null;
      const latestTemplateVersion = row.t_latest_version ?? null;
      const hasTemplateUpdate = Boolean(
        sourceTemplateId &&
          sourceTemplateVersion &&
          latestTemplateVersion &&
          latestTemplateVersion > sourceTemplateVersion,
      );
      return ProjectOrgMemberSchema.parse({
        id: row.id,
        projectId: row.project_id,
        memberId: row.member_id,
        kind: MemberKindSchema.parse(row.m_kind),
        slug: row.m_slug ?? null,
        displayName: row.m_display_name,
        userId: row.m_user_id ?? null,
        orgRole: row.org_role || "member",
        title: row.title || "",
        reportsToMemberId: row.reports_to_member_id ?? null,
        permissions: makeOrgPermissionsMap(
          parseJson<Partial<OrgProjectPermissionsMap>>(row.permissions_json ?? "{}", {}),
        ),
        notifyPrefs: parseJson<Record<string, unknown>>(row.notify_prefs_json ?? "{}", {}),
        avatar: sanitizeMemberAvatarForClient(
          parseJson<Record<string, unknown>>(row.m_avatar_json ?? "{}", {}),
        ),
        sourceTemplateId,
        sourceTemplateVersion,
        templateSnapshot: parseJson<Record<string, unknown>>(row.template_snapshot_json ?? "{}", {}),
        overrides: parseJson<Record<string, unknown>>(row.overrides_json ?? "{}", {}),
        enabled: row.enabled === 1,
        isActive: row.m_is_active === 1,
        joinedAt: row.joined_at ?? 0,
        latestTemplateVersion,
        hasTemplateUpdate,
        activeWorkItemsCount: workCounts.get(row.member_id) ?? 0,
        activeTicketsCount: ticketCounts.get(row.member_id) ?? 0,
        studioShared: row.m_studio_shared === 1,
        budgetOverride: parseJson<Record<string, unknown>>(row.budget_override_json ?? "{}", {}),
        readScopeOverride: parseJson<Record<string, unknown>>(row.read_scope_override_json ?? "{}", {}),
      });
    });
  }

  ensureUserAsProjectMember(
    projectId: string,
    userId: string,
    options?: {
      orgRole?: string;
      title?: string;
      permissions?: Partial<OrgProjectPermissionsMap>;
    },
  ): ProjectOrgMember {
    const userRow = this.db
      .prepare("SELECT id, username, display_name, role, is_active FROM users WHERE id = ? LIMIT 1")
      .get(userId) as
      | { id: string; username: string; display_name: string; role: string; is_active: number }
      | undefined;
    if (!userRow) {
      throw new ServiceError(`User '${userId}' not found`, 404, "USER_NOT_FOUND");
    }
    const member = this.memberIdentityService.ensureHumanMemberForUser({
      id: userRow.id,
      username: userRow.username,
      displayName: userRow.display_name,
      role: userRow.role,
      isActive: userRow.is_active === 1,
    });
    const existing = this.listProjectOrgMembers(projectId).find((m) => m.memberId === member.id);
    if (existing) {
      return existing;
    }
    const orgRole = options?.orgRole ?? "member";
    const perms = makeOrgPermissionsMap(
      options?.permissions ??
        (orgRole === "owner"
          ? DEFAULT_ORG_PERMISSIONS_BY_ROLE.owner
          : DEFAULT_ORG_PERMISSIONS_BY_ROLE.contributor),
    );
    const t = getOrgScopedTables(projectId);
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO ${t.projectMembers} (
           id, project_id, member_id, org_role, title, permissions_json,
           notify_prefs_json, template_snapshot_json, overrides_json, enabled, joined_at
         ) VALUES (?, ?, ?, ?, ?, ?, '{}', '{}', '{}', 1, ?)
         ON CONFLICT(project_id, member_id) DO NOTHING`,
      )
      .run(
        newId("pm"),
        projectId,
        member.id,
        orgRole,
        options?.title ?? (orgRole === "owner" ? "Owner" : "协作者"),
        stringifyJson(perms),
        now,
      );
    this.options.onMemberUpdated?.(projectId, member.id);
    return this.listProjectOrgMembers(projectId).find((m) => m.memberId === member.id)!;
  }

  ensureStudioHumanMembersInGlobalScope(): ProjectOrgMember[] {
    const users = this.db
      .prepare("SELECT id, role FROM users WHERE is_active = 1 ORDER BY created_at ASC")
      .all() as Array<{ id: string; role: string }>;
    for (const u of users) {
      this.ensureUserAsProjectMember(STUDIO_GLOBAL_SCOPE_ID, u.id, {
        orgRole: u.role === "admin" ? "owner" : "member",
        title: u.role === "admin" ? "管理员" : "协作者",
      });
    }
    return this.listProjectOrgMembers(STUDIO_GLOBAL_SCOPE_ID);
  }

  instantiateMemberFromTemplate(
    projectId: string,
    input: InstantiateMemberFromTemplateInput,
  ): ProjectOrgMember {
    const tpl = assertFound(
      this.getTemplate(input.templateIdOrSlug, projectId) ?? undefined,
      `Member template '${input.templateIdOrSlug}' not found`,
      "TEMPLATE_NOT_FOUND",
    );
    if (tpl.isArchived) {
      throw new ServiceError("已归档模板不能实例化新成员", 400, "TEMPLATE_ARCHIVED");
    }
    const orgSettings = this.orgSettingsService.getOrgSettings();
    const resolvedKind: "human" | "bot" =
      input.kind ?? (tpl.kind === "human" ? "human" : "bot");

    const t = getOrgScopedTables(projectId);
    const existingMembers = this.listProjectOrgMembers(projectId);
    if (resolvedKind === "bot") {
      if (this.options.validateBotAddition) {
        this.options.validateBotAddition(projectId, 1);
      } else {
        const botCount = existingMembers.filter((m) => isBotMemberKind(m.kind) && m.enabled).length;
        if (botCount >= orgSettings.maxBots) {
          throw new ServiceError(
            `项目机器人成员数量已达上限 (${orgSettings.maxBots})`,
            409,
            "ORG_BOT_LIMIT",
          );
        }
      }
    }

    const now = Date.now();
    const snapshot = sanitizeTemplateForExport(tpl).template;
    const effectivePermissions = makeOrgPermissionsMap({
      ...tpl.defaultPermissions,
      ...(input.permissionsOverride ?? {}),
    });

    let memberId: string;
    if (resolvedKind === "human" && input.userId) {
      const pm = this.ensureUserAsProjectMember(projectId, input.userId, {
        orgRole: input.orgRole ?? "member",
        title: input.title ?? tpl.defaultTitle,
        permissions: effectivePermissions,
      });
      memberId = pm.memberId;
      if (input.reportsToMemberId) {
        this.checkReportingGraphLimits(projectId, memberId, input.reportsToMemberId, orgSettings.maxOrgDepth);
      }
      this.db
        .prepare(
          `UPDATE ${t.projectMembers}
           SET title = ?, reports_to_member_id = ?, permissions_json = ?,
               source_template_id = ?, source_template_version = ?,
               template_snapshot_json = ?, overrides_json = ?
           WHERE project_id = ? AND member_id = ?`,
        )
        .run(
          input.title ?? tpl.defaultTitle ?? pm.title,
          input.reportsToMemberId ?? pm.reportsToMemberId,
          stringifyJson(effectivePermissions),
          tpl.id,
          tpl.templateVersion,
          stringifyJson(snapshot),
          stringifyJson(input.overrides ?? {}),
          projectId,
          memberId,
        );
    } else {
      memberId = newId(resolvedKind === "bot" ? "bot" : "mem");
      const slugBase = sanitizeSlug(`${tpl.slug}-${memberId.slice(-5)}`, "mem");
      const displayName = input.displayName?.trim() || tpl.name;
      const roleProfileId = this.resolveFallbackRoleProfileId();
      if (input.reportsToMemberId) {
        this.checkReportingGraphLimits(projectId, memberId, input.reportsToMemberId, orgSettings.maxOrgDepth);
      }

      const mergedAvatar =
        resolvedKind === "bot"
          ? ensureBotAvatarPreset(
              {
                ...sanitizeMemberAvatarPatch(tpl.avatar),
                ...sanitizeMemberAvatarPatch(input.avatar),
              },
              input.botProfileOverrides?.behaviorProfile ?? tpl.behaviorProfile,
              `${tpl.slug} ${displayName}`,
            )
          : sanitizeMemberAvatarPatch({ ...tpl.avatar, ...input.avatar });

      this.db.transaction(() => {
        this.db
          .prepare(
            `INSERT INTO members (
               id, kind, slug, display_name, role_profile_id, user_id,
               preferred_runner_id, agent_override_json, avatar_json,
               source_template_id, source_template_version, is_active, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, NULL, NULL, '{}', ?, ?, ?, 1, ?, ?)`,
          )
          .run(
            memberId,
            resolvedKind,
            slugBase,
            displayName,
            roleProfileId,
            stringifyJson(mergedAvatar),
            tpl.id,
            tpl.templateVersion,
            now,
            now,
          );
        this.db
          .prepare(
            `INSERT INTO ${t.projectMembers} (
               id, project_id, member_id, org_role, title, reports_to_member_id,
               permissions_json, notify_prefs_json, source_template_id, source_template_version,
               template_snapshot_json, overrides_json, enabled, joined_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
          )
          .run(
            newId("pm"),
            projectId,
            memberId,
            input.orgRole ?? (tpl.behaviorProfile === "coordinator" ? "director" : "member"),
            input.title ?? tpl.defaultTitle,
            input.reportsToMemberId ?? null,
            stringifyJson(effectivePermissions),
            stringifyJson(tpl.notifyPrefs),
            tpl.id,
            tpl.templateVersion,
            stringifyJson(snapshot),
            stringifyJson(input.overrides ?? {}),
            now,
          );
      })();
    }

    const updatedCount = this.listProjectOrgMembers(projectId).filter((m) => m.enabled).length;
    if (!t.isGlobal && !input.preserveOrgMode && updatedCount > 2) {
      this.orgSettingsService.updateProjectOrgConfig(projectId, { orgMode: "team" });
    }
    if (resolvedKind === "bot") {
      const effectiveSpec: MemberTemplate = input.botProfileOverrides
        ? {
            ...tpl,
            behaviorProfile:
              (input.botProfileOverrides.behaviorProfile as MemberTemplate["behaviorProfile"]) ??
              tpl.behaviorProfile,
            charterMd: input.botProfileOverrides.charterMd ?? tpl.charterMd,
            neverRules: input.botProfileOverrides.neverRules ?? tpl.neverRules,
            readScope:
              (input.botProfileOverrides.readScope as MemberTemplate["readScope"]) ??
              tpl.readScope,
            memoryPolicy: input.botProfileOverrides.memoryPolicy ?? tpl.memoryPolicy,
            turnModelPrefs: input.botProfileOverrides.turnModelPrefs ?? tpl.turnModelPrefs,
            dispatchPrefs: input.botProfileOverrides.dispatchPrefs ?? tpl.dispatchPrefs,
            recommendedSkillIds:
              input.botProfileOverrides.recommendedSkillIds ?? tpl.recommendedSkillIds,
            autonomy:
              (input.botProfileOverrides.autonomy as MemberTemplate["autonomy"]) ?? tpl.autonomy,
            budget: input.botProfileOverrides.budget ?? tpl.budget,
          }
        : tpl;
      this.options.onBotMemberCreated?.(projectId, memberId, effectiveSpec);
    }
    this.options.onMemberUpdated?.(projectId, memberId);
    return this.listProjectOrgMembers(projectId).find((m) => m.memberId === memberId)!;
  }

  createBlankProjectMember(
    projectId: string,
    input: {
      kind: "human" | "bot";
      displayName: string;
      title?: string;
      userId?: string | null;
      reportsToMemberId?: string | null;
      orgRole?: string;
      avatar?: Record<string, unknown>;
      behaviorProfile?: string;
      charterMd?: string;
      neverRules?: string[];
      readScope?: Record<string, unknown>;
      turnModelPrefs?: Record<string, unknown>;
      dispatchPrefs?: Record<string, unknown>;
      autonomy?: string;
      budget?: Record<string, unknown>;
      permissions?: Partial<OrgProjectPermissionsMap>;
      saveAsTemplate?: boolean;
      templateSlug?: string;
      userIdActor?: string | null;
      preserveOrgMode?: boolean;
    },
  ): { member: ProjectOrgMember; savedTemplate?: MemberTemplate } {
    const t = getOrgScopedTables(projectId);
    const orgSettings = this.orgSettingsService.getOrgSettings();
    const existing = this.listProjectOrgMembers(projectId);
    if (input.kind === "bot") {
      if (this.options.validateBotAddition) {
        this.options.validateBotAddition(projectId, 1);
      } else {
        const botCount = existing.filter((m) => isBotMemberKind(m.kind) && m.enabled).length;
        if (botCount >= orgSettings.maxBots) {
          throw new ServiceError(
            `项目机器人成员数量已达上限 (${orgSettings.maxBots})`,
            409,
            "ORG_BOT_LIMIT",
          );
        }
      }
    }
    const defaultPerms =
      input.kind === "human"
        ? DEFAULT_ORG_PERMISSIONS_BY_ROLE.contributor
        : DEFAULT_ORG_PERMISSIONS_BY_ROLE.specialist;
    const perms = makeOrgPermissionsMap({ ...defaultPerms, ...(input.permissions ?? {}) });

    const now = Date.now();
    let memberId: string;
    if (input.kind === "human" && input.userId) {
      const pm = this.ensureUserAsProjectMember(projectId, input.userId, {
        orgRole: input.orgRole ?? "member",
        title: input.title ?? "协作者",
        permissions: perms,
      });
      memberId = pm.memberId;
      if (input.reportsToMemberId) {
        this.checkReportingGraphLimits(projectId, memberId, input.reportsToMemberId, orgSettings.maxOrgDepth);
        this.db
          .prepare(`UPDATE ${t.projectMembers} SET reports_to_member_id = ? WHERE project_id = ? AND member_id = ?`)
          .run(input.reportsToMemberId, projectId, memberId);
      }
    } else {
      memberId = newId(input.kind === "bot" ? "bot" : "mem");
      const slug = sanitizeSlug(`${input.displayName}-${memberId.slice(-4)}`, "mem");
      if (input.reportsToMemberId) {
        this.checkReportingGraphLimits(projectId, memberId, input.reportsToMemberId, orgSettings.maxOrgDepth);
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
               is_active, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, NULL, NULL, '{}', ?, 1, ?, ?)`,
          )
          .run(
            memberId,
            input.kind,
            slug,
            input.displayName.trim(),
            this.resolveFallbackRoleProfileId(),
            stringifyJson(resolvedAvatar),
            now,
            now,
          );
        this.db
          .prepare(
            `INSERT INTO ${t.projectMembers} (
               id, project_id, member_id, org_role, title, reports_to_member_id,
               permissions_json, notify_prefs_json, template_snapshot_json, overrides_json, enabled, joined_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, '{}', '{}', '{}', 1, ?)`,
          )
          .run(
            newId("pm"),
            projectId,
            memberId,
            input.orgRole ?? "member",
            input.title ?? "",
            input.reportsToMemberId ?? null,
            stringifyJson(perms),
            now,
          );
      })();
    }

    if (input.kind === "bot") {
      const botSpec: BotProfileCreationSpec | null =
        input.behaviorProfile ||
        input.charterMd !== undefined ||
        input.neverRules ||
        input.readScope ||
        input.turnModelPrefs ||
        input.dispatchPrefs ||
        input.autonomy ||
        input.budget
          ? {
              behaviorProfile: input.behaviorProfile,
              charterMd: input.charterMd,
              neverRules: input.neverRules,
              readScope: input.readScope,
              turnModelPrefs: input.turnModelPrefs,
              dispatchPrefs: input.dispatchPrefs,
              autonomy: input.autonomy,
              budget: input.budget,
            }
          : null;
      this.options.onBotMemberCreated?.(projectId, memberId, botSpec);
    }
    let savedTemplate: MemberTemplate | undefined;
    if (input.saveAsTemplate) {
      savedTemplate = this.saveMemberAsTemplate(projectId, memberId, {
        scope: "studio",
        slug: input.templateSlug || sanitizeSlug(input.displayName, "custom"),
        name: input.displayName,
        userId: input.userIdActor,
      });
    }
    const updatedCount = this.listProjectOrgMembers(projectId).filter((m) => m.enabled).length;
    if (!t.isGlobal && !input.preserveOrgMode && updatedCount > 2) {
      this.orgSettingsService.updateProjectOrgConfig(projectId, { orgMode: "team" });
    }
    const member = this.listProjectOrgMembers(projectId).find((m) => m.memberId === memberId)!;
    this.options.onMemberUpdated?.(projectId, memberId);
    return { member, savedTemplate };
  }

  ensureDefaultDirectorForProject(projectId: string): ProjectOrgMember | null {
    if (getOrgScopedTables(projectId).isGlobal) {
      return null;
    }
    const projectExists = this.db
      .prepare("SELECT 1 FROM projects WHERE id = ? LIMIT 1")
      .get(projectId);
    if (!projectExists) {
      return null;
    }
    const existingDirector = this.db
      .prepare(
        `SELECT pm.member_id, m.avatar_json
         FROM project_members pm
         INNER JOIN members m ON m.id = pm.member_id
         WHERE pm.project_id = ?
           AND pm.enabled = 1
           AND pm.org_role = 'director'
           AND m.kind IN ('bot', 'agent')
         LIMIT 1`,
      )
      .get(projectId) as { member_id: string; avatar_json: string | null } | undefined;

    if (existingDirector) {
      const avatar = parseJson<Record<string, unknown>>(existingDirector.avatar_json ?? "{}", {});
      if (!isValidBotAvatarPresetId(avatar.avatarId)) {
        const nextAvatar = {
          ...avatar,
          icon: typeof avatar.icon === "string" ? avatar.icon : "bot",
          avatarId: DEFAULT_BOT_AVATAR_PRESET_ID,
        };
        this.db
          .prepare("UPDATE members SET avatar_json = ?, updated_at = ? WHERE id = ?")
          .run(stringifyJson(nextAvatar), Date.now(), existingDirector.member_id);
      }
      return null;
    }

    const orgConfig = this.orgSettingsService.getProjectOrgConfig(projectId);
    if (orgConfig.appliedOrgTemplateSlug === "starter-blank") {
      return null;
    }

    const ownerRow = this.db
      .prepare(
        `SELECT member_id FROM project_members
         WHERE project_id = ? AND org_role = 'owner' AND enabled = 1
         LIMIT 1`,
      )
      .get(projectId) as { member_id: string } | undefined;

    try {
      const starterTpl = this.getTemplate("starter-director", projectId);
      if (starterTpl && !starterTpl.isArchived) {
        return this.instantiateMemberFromTemplate(projectId, {
          templateIdOrSlug: starterTpl.id,
          displayName: "总控",
          title: starterTpl.defaultTitle || "项目总控",
          orgRole: "director",
          avatar: { avatarId: DEFAULT_BOT_AVATAR_PRESET_ID, icon: "bot" },
          reportsToMemberId: ownerRow?.member_id ?? null,
          preserveOrgMode: true,
        });
      }
      return this.createBlankProjectMember(projectId, {
        kind: "bot",
        displayName: "总控",
        title: "项目总控",
        orgRole: "director",
        avatar: { avatarId: DEFAULT_BOT_AVATAR_PRESET_ID, icon: "bot" },
        behaviorProfile: "coordinator",
        charterMd: "你是项目的默认总控机器人，负责理解需求、拆解任务、协调团队成员并向制作人汇报关键进度。",
        reportsToMemberId: ownerRow?.member_id ?? null,
        preserveOrgMode: true,
      }).member;
    } catch (err) {
      if (err instanceof ServiceError && err.code === "ORG_BOT_LIMIT") {
        return null;
      }
      throw err;
    }
  }

  updateProjectOrgMember(
    projectId: string,
    memberId: string,
    patch: {
      displayName?: string;
      title?: string;
      orgRole?: string;
      avatar?: Record<string, unknown>;
      reportsToMemberId?: string | null;
      permissions?: Partial<OrgProjectPermissionsMap>;
      overrides?: Record<string, unknown>;
      enabled?: boolean;
    },
  ): ProjectOrgMember {
    const t = getOrgScopedTables(projectId);
    const existing = assertFound(
      this.listProjectOrgMembers(projectId).find((m) => m.memberId === memberId),
      `Project member '${memberId}' not found`,
      "PROJECT_MEMBER_NOT_FOUND",
    );
    const orgSettings = this.orgSettingsService.getOrgSettings();
    if (patch.reportsToMemberId !== undefined) {
      this.checkReportingGraphLimits(
        projectId,
        memberId,
        patch.reportsToMemberId,
        orgSettings.maxOrgDepth,
      );
    }
    const nextPermissions = patch.permissions
      ? OrgProjectPermissionsMapSchema.parse({
          ...existing.permissions,
          ...patch.permissions,
        })
      : existing.permissions;
    const nextOverrides = patch.overrides
      ? { ...existing.overrides, ...patch.overrides }
      : existing.overrides;

    this.db.transaction(() => {
      const nextAvatarRaw = patch.avatar
        ? (() => {
            const rawRow = this.db
              .prepare("SELECT avatar_json FROM members WHERE id = ? LIMIT 1")
              .get(memberId) as { avatar_json: string | null } | undefined;
            const currentRaw = parseJson<Record<string, unknown>>(rawRow?.avatar_json ?? "{}", {});
            const sanitizedPatch = sanitizeMemberAvatarPatch(patch.avatar);
            const merged = { ...currentRaw, ...sanitizedPatch };
            if (sanitizedPatch.avatarId === null) {
              delete merged.avatarId;
            }
            return merged;
          })()
        : null;

      if (patch.displayName?.trim() && nextAvatarRaw) {
        this.db
          .prepare("UPDATE members SET display_name = ?, avatar_json = ?, updated_at = ? WHERE id = ?")
          .run(patch.displayName.trim(), stringifyJson(nextAvatarRaw), Date.now(), memberId);
      } else if (patch.displayName?.trim()) {
        this.db
          .prepare("UPDATE members SET display_name = ?, updated_at = ? WHERE id = ?")
          .run(patch.displayName.trim(), Date.now(), memberId);
      } else if (nextAvatarRaw) {
        this.db
          .prepare("UPDATE members SET avatar_json = ?, updated_at = ? WHERE id = ?")
          .run(stringifyJson(nextAvatarRaw), Date.now(), memberId);
      }
      this.db
        .prepare(
          `UPDATE ${t.projectMembers} SET
             title = ?, org_role = ?, reports_to_member_id = ?,
             permissions_json = ?, overrides_json = ?, enabled = ?
           WHERE project_id = ? AND member_id = ?`,
        )
        .run(
          patch.title ?? existing.title,
          patch.orgRole ?? existing.orgRole,
          patch.reportsToMemberId !== undefined
            ? patch.reportsToMemberId
            : existing.reportsToMemberId,
          stringifyJson(nextPermissions),
          stringifyJson(nextOverrides),
          patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled ? 1 : 0,
          projectId,
          memberId,
        );
    })();
    this.options.onMemberUpdated?.(projectId, memberId);
    return this.listProjectOrgMembers(projectId).find((m) => m.memberId === memberId)!;
  }

  removeProjectOrgMember(
    projectId: string,
    memberId: string,
    options?: { replacementDirectorMemberId?: string | null },
  ): void {
    const t = getOrgScopedTables(projectId);
    const members = this.listProjectOrgMembers(projectId);
    const existing = assertFound(
      members.find((m) => m.memberId === memberId),
      `Project member '${memberId}' not found`,
      "PROJECT_MEMBER_NOT_FOUND",
    );
    if (existing.orgRole === "owner") {
      throw new ServiceError("不能移除项目拥有者", 400, "CANNOT_REMOVE_OWNER");
    }

    let replacementDirectorId: string | null = null;
    if (existing.orgRole === "director" && existing.enabled) {
      const otherDirectors = members.filter(
        (m) =>
          m.memberId !== existing.memberId &&
          m.enabled &&
          m.orgRole === "director" &&
          isBotMemberKind(m.kind),
      );
      if (otherDirectors.length === 0) {
        const requestedReplacement = options?.replacementDirectorMemberId?.trim() || "";
        if (!requestedReplacement) {
          throw new ServiceError(
            "不能移除最后一位总控机器人，请先指定继任总控",
            409,
            "LAST_DIRECTOR_PROTECTED",
          );
        }
        const replacement = members.find(
          (m) =>
            m.memberId === requestedReplacement &&
            m.memberId !== existing.memberId &&
            m.enabled &&
            isBotMemberKind(m.kind),
        );
        if (!replacement) {
          throw new ServiceError(
            "指定的继任总控必须是该项目内已启用的其他机器人成员",
            400,
            "INVALID_REPLACEMENT_DIRECTOR",
          );
        }
        replacementDirectorId = replacement.memberId;
      }
    }

    this.db.transaction(() => {
      if (replacementDirectorId) {
        this.db
          .prepare(
            `UPDATE ${t.projectMembers} SET org_role = 'director', reports_to_member_id = NULL WHERE project_id = ? AND member_id = ?`,
          )
          .run(projectId, replacementDirectorId);
      }
      this.db
        .prepare(
          `UPDATE ${t.projectMembers} SET reports_to_member_id = ? WHERE project_id = ? AND reports_to_member_id = ?`,
        )
        .run(replacementDirectorId, projectId, existing.memberId);
      this.db
        .prepare(`DELETE FROM ${t.projectMembers} WHERE project_id = ? AND member_id = ?`)
        .run(projectId, existing.memberId);
    })();
    this.options.onMemberUpdated?.(projectId, memberId);
    if (replacementDirectorId) {
      this.options.onMemberUpdated?.(projectId, replacementDirectorId);
    }
  }

  getMemberTemplateDiff(
    projectId: string,
    memberId: string,
  ): {
    memberId: string;
    templateId: string | null;
    currentVersion: number | null;
    latestVersion: number | null;
    diffs: TemplateFieldDiff[];
  } {
    const member = assertFound(
      this.listProjectOrgMembers(projectId).find((m) => m.memberId === memberId),
      `Project member '${memberId}' not found`,
      "PROJECT_MEMBER_NOT_FOUND",
    );
    if (!member.sourceTemplateId) {
      return { memberId, templateId: null, currentVersion: null, latestVersion: null, diffs: [] };
    }
    const tpl = this.getTemplate(member.sourceTemplateId, projectId);
    if (!tpl) {
      return {
        memberId,
        templateId: member.sourceTemplateId,
        currentVersion: member.sourceTemplateVersion,
        latestVersion: null,
        diffs: [],
      };
    }
    const latestSpec = sanitizeTemplateForExport(tpl).template;
    const diffs = computeTemplateDiff(member.templateSnapshot, latestSpec);
    return {
      memberId,
      templateId: tpl.id,
      currentVersion: member.sourceTemplateVersion,
      latestVersion: tpl.templateVersion,
      diffs,
    };
  }

  /** Selective snapshot upgrade: updates ONLY chosen fields without touching local overrides (OD-5). */
  syncMemberFromTemplate(
    projectId: string,
    memberId: string,
    fields: readonly string[],
  ): ProjectOrgMember {
    const member = assertFound(
      this.listProjectOrgMembers(projectId).find((m) => m.memberId === memberId),
      `Project member '${memberId}' not found`,
      "PROJECT_MEMBER_NOT_FOUND",
    );
    if (!member.sourceTemplateId) {
      throw new ServiceError("该成员并非从模板实例化", 400, "MEMBER_NO_TEMPLATE");
    }
    const tpl = assertFound(
      this.getTemplate(member.sourceTemplateId, projectId) ?? undefined,
      `Source template '${member.sourceTemplateId}' not found`,
      "TEMPLATE_NOT_FOUND",
    );
    const latestSpec = sanitizeTemplateForExport(tpl).template as unknown as Record<string, unknown>;
    const nextSnapshot: Record<string, unknown> = { ...member.templateSnapshot };
    const selectedSet = new Set(fields);
    const overriddenKeys = new Set(Object.keys(member.overrides));
    for (const [key, val] of Object.entries(latestSpec)) {
      if (selectedSet.has(key) && !overriddenKeys.has(key)) {
        nextSnapshot[key] = val;
      }
    }

    const nextPermissions =
      selectedSet.has("defaultPermissions") && !overriddenKeys.has("defaultPermissions")
        ? tpl.defaultPermissions
        : member.permissions;
    const nextTitle =
      selectedSet.has("defaultTitle") && !overriddenKeys.has("defaultTitle")
        ? tpl.defaultTitle
        : member.title;

    const t = getOrgScopedTables(projectId);
    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE ${t.projectMembers}
           SET source_template_version = ?, template_snapshot_json = ?,
               permissions_json = ?, title = ?
           WHERE project_id = ? AND member_id = ?`,
        )
        .run(
          tpl.templateVersion,
          stringifyJson(nextSnapshot),
          stringifyJson(nextPermissions),
          nextTitle,
          projectId,
          memberId,
        );
      this.db
        .prepare(
          "UPDATE members SET source_template_version = ?, updated_at = ? WHERE id = ?",
        )
        .run(tpl.templateVersion, Date.now(), memberId);
    })();
    this.options.onMemberUpdated?.(projectId, memberId);
    return this.listProjectOrgMembers(projectId).find((m) => m.memberId === memberId)!;
  }

  saveMemberAsTemplate(
    projectId: string,
    memberId: string,
    input: { scope?: "studio" | "project"; slug?: string; name?: string; userId?: string | null },
  ): MemberTemplate {
    const member = assertFound(
      this.listProjectOrgMembers(projectId).find((m) => m.memberId === memberId),
      `Project member '${memberId}' not found`,
      "PROJECT_MEMBER_NOT_FOUND",
    );
    const snap = member.templateSnapshot;
    const liveProfileRow = isBotMemberKind(member.kind)
      ? (this.db
          .prepare(
            `SELECT behavior_profile, charter_md, never_rules_json, read_scope_json,
                    memory_policy_json, turn_model_prefs_json, dispatch_prefs_json,
                    recommended_skill_ids_json, autonomy, budget_json
             FROM bot_profiles WHERE member_id = ? LIMIT 1`,
          )
          .get(memberId) as
          | {
              behavior_profile: string | null;
              charter_md: string | null;
              never_rules_json: string | null;
              read_scope_json: string | null;
              memory_policy_json: string | null;
              turn_model_prefs_json: string | null;
              dispatch_prefs_json: string | null;
              recommended_skill_ids_json: string | null;
              autonomy: string | null;
              budget_json: string | null;
            }
          | undefined)
      : undefined;

    const liveBehavior = liveProfileRow?.behavior_profile ?? snap.behaviorProfile;
    const resolvedBehavior =
      liveBehavior === "coordinator" ||
      liveBehavior === "reviewer" ||
      liveBehavior === "contributor" ||
      liveBehavior === "observer"
        ? liveBehavior
        : member.kind === "human"
          ? "contributor"
          : "specialist";
    const resolvedCharter =
      liveProfileRow?.charter_md !== undefined && liveProfileRow?.charter_md !== null
        ? liveProfileRow.charter_md
        : typeof snap.charterMd === "string"
          ? snap.charterMd
          : "";
    const resolvedNeverRules = liveProfileRow?.never_rules_json
      ? parseJson<string[]>(liveProfileRow.never_rules_json, [])
      : Array.isArray(snap.neverRules)
        ? (snap.neverRules as string[])
        : [];
    const resolvedReadScope = liveProfileRow?.read_scope_json
      ? ReadScopeConfigSchema.catch({ tier: "R0", allowedDocGlobs: [] }).parse(
          parseJson<Record<string, unknown>>(liveProfileRow.read_scope_json, {}),
        )
      : undefined;
    const resolvedMemoryPolicy = liveProfileRow?.memory_policy_json
      ? parseJson<Record<string, unknown>>(liveProfileRow.memory_policy_json, {})
      : undefined;
    const resolvedTurnModelPrefs = liveProfileRow?.turn_model_prefs_json
      ? parseJson<Record<string, unknown>>(liveProfileRow.turn_model_prefs_json, {})
      : undefined;
    const resolvedDispatchPrefs = liveProfileRow?.dispatch_prefs_json
      ? parseJson<Record<string, unknown>>(liveProfileRow.dispatch_prefs_json, {})
      : undefined;
    const resolvedSkills = liveProfileRow?.recommended_skill_ids_json
      ? parseJson<string[]>(liveProfileRow.recommended_skill_ids_json, [])
      : undefined;
    const liveAutonomy = liveProfileRow?.autonomy;
    const resolvedAutonomy =
      liveAutonomy === "read_only" ||
      liveAutonomy === "confirm_every_step" ||
      liveAutonomy === "key_decisions" ||
      liveAutonomy === "full_auto"
        ? liveAutonomy
        : undefined;
    const resolvedBudget = liveProfileRow?.budget_json
      ? parseJson<Record<string, unknown>>(liveProfileRow.budget_json, {})
      : undefined;

    const avatarForTpl =
      member.kind === "human"
        ? sanitizeMemberAvatarPatch(member.avatar)
        : ensureBotAvatarPreset(
            sanitizeMemberAvatarPatch(member.avatar),
            resolvedBehavior,
            member.displayName,
          );
    const slugBase = sanitizeSlug(input.slug || member.slug || member.displayName, "custom");
    const slug = this.getTemplate(slugBase, input.scope === "project" ? projectId : null)
      ? `${slugBase}-${crypto.randomBytes(2).toString("hex")}`
      : slugBase;
    return this.createTemplate(
      {
        slug,
        name: input.name?.trim() || member.displayName,
        description: `保存自项目成员「${member.displayName}」`,
        category: typeof snap.category === "string" ? snap.category : "general",
        kind: member.kind === "human" ? "human" : "bot",
        archetypeId: typeof snap.archetypeId === "string" ? snap.archetypeId : "specialist",
        defaultTitle: member.title,
        avatar: avatarForTpl,
        behaviorProfile: resolvedBehavior,
        charterMd: resolvedCharter,
        neverRules: resolvedNeverRules,
        ...(resolvedReadScope ? { readScope: resolvedReadScope } : {}),
        ...(resolvedMemoryPolicy ? { memoryPolicy: resolvedMemoryPolicy } : {}),
        ...(resolvedTurnModelPrefs ? { turnModelPrefs: resolvedTurnModelPrefs } : {}),
        ...(resolvedDispatchPrefs ? { dispatchPrefs: resolvedDispatchPrefs } : {}),
        ...(resolvedSkills ? { recommendedSkillIds: resolvedSkills } : {}),
        ...(resolvedAutonomy ? { autonomy: resolvedAutonomy } : {}),
        ...(resolvedBudget ? { budget: resolvedBudget } : {}),
        defaultPermissions: member.permissions,
        scope: input.scope ?? "studio",
        projectId: input.scope === "project" ? projectId : null,
        changelog: `Saved from project member ${memberId}`,
      },
      input.userId,
    );
  }

  /**
   * Applies an org template to a project (OD-2).
   * - `starter-solo`: Owner + 1 default director bot (`starter-director`).
   * - `starter-blank`: Owner ONLY (zero bots).
   * - Custom template: instantiates selected slots and wires reporting lines.
   */
  applyOrgTemplate(
    projectId: string,
    orgTemplateIdOrSlug: string,
    options: { ownerUserId: string; selectedSlotKeys?: string[] },
  ): { orgTemplate: OrgTemplate; members: ProjectOrgMember[]; orgMode: "solo" | "team" } {
    const orgTpl = assertFound(
      this.getOrgTemplate(orgTemplateIdOrSlug, projectId) ?? undefined,
      `Org template '${orgTemplateIdOrSlug}' not found`,
      "ORG_TEMPLATE_NOT_FOUND",
    );

    const owner = this.ensureUserAsProjectMember(projectId, options.ownerUserId, {
      orgRole: "owner",
      title: "Owner",
    });

    const selectedSlots = options.selectedSlotKeys
      ? orgTpl.slots.filter((s) => options.selectedSlotKeys!.includes(s.slotKey))
      : orgTpl.slots;

    const existingCount = this.listProjectOrgMembers(projectId).filter((m) =>
      isBotMemberKind(m.kind),
    ).length;
    if (existingCount + selectedSlots.length > orgTpl.maxBots) {
      throw new ServiceError(
        `应用组织模板后机器人数量超过上限 (${orgTpl.maxBots})`,
        409,
        "ORG_BOT_LIMIT",
      );
    }

    const slotMemberIdMap = new Map<string, string>([["owner", owner.memberId]]);
    const pendingSlots = [...selectedSlots];
    const safetyMax = pendingSlots.length + 2;
    let pass = 0;

    while (pendingSlots.length > 0 && pass < safetyMax) {
      pass += 1;
      const remaining: OrgTemplateSlot[] = [];
      for (const slot of pendingSlots) {
        if (slot.reportsToSlotKey && !slotMemberIdMap.has(slot.reportsToSlotKey)) {
          remaining.push(slot);
          continue;
        }
        const tplRef = slot.memberTemplateId || slot.memberTemplateSlug;
        if (!tplRef) continue;
        const reportsTo = slot.reportsToSlotKey
          ? slotMemberIdMap.get(slot.reportsToSlotKey) ?? owner.memberId
          : owner.memberId;
        const created = this.instantiateMemberFromTemplate(projectId, {
          templateIdOrSlug: tplRef,
          displayName: slot.displayNameOverride,
          title: slot.titleOverride,
          reportsToMemberId: reportsTo,
          overrides: slot.overrides,
        });
        slotMemberIdMap.set(slot.slotKey, created.memberId);
      }
      pendingSlots.length = 0;
      pendingSlots.push(...remaining);
    }

    const members = this.listProjectOrgMembers(projectId);
    const orgMode: "solo" | "team" =
      orgTpl.slug === "starter-solo" || orgTpl.slug === "starter-blank"
        ? "solo"
        : members.length > 2
          ? "team"
          : "solo";
    this.orgSettingsService.updateProjectOrgConfig(projectId, {
      orgMode,
      appliedOrgTemplateSlug: orgTpl.slug,
    });
    return { orgTemplate: orgTpl, members, orgMode };
  }

  saveProjectAsOrgTemplate(
    projectId: string,
    input: { slug: string; name: string; description?: string; userId?: string | null },
  ): OrgTemplate {
    const members = this.listProjectOrgMembers(projectId).filter((m) => m.enabled);
    const memberKeyMap = new Map<string, string>();
    const owner = members.find((m) => m.orgRole === "owner");
    if (owner) memberKeyMap.set(owner.memberId, "owner");

    const slots: OrgTemplateSlot[] = [];
    for (const m of members) {
      if (m.orgRole === "owner" || !m.sourceTemplateId) continue;
      const tpl = this.getTemplate(m.sourceTemplateId, projectId);
      if (!tpl) continue;
      const slotKey = m.slug || sanitizeSlug(m.displayName, "slot");
      memberKeyMap.set(m.memberId, slotKey);
      slots.push({
        slotKey,
        memberTemplateSlug: tpl.slug,
        displayNameOverride: m.displayName,
        titleOverride: m.title || undefined,
        reportsToSlotKey: m.reportsToMemberId
          ? memberKeyMap.get(m.reportsToMemberId) ?? "owner"
          : "owner",
      });
    }
    const orgSettings = this.orgSettingsService.getOrgSettings();
    return this.createOrgTemplate(
      {
        slug: sanitizeSlug(input.slug, "org"),
        name: input.name,
        description: input.description ?? "",
        scope: "studio",
        maxOrgDepth: orgSettings.maxOrgDepth,
        maxBots: orgSettings.maxBots,
        slots,
      },
      input.userId,
    );
  }

  resolveDefaultOwnerMemberId(projectId: string, fallbackMemberId?: string | null): string | null {
    const members = this.listProjectOrgMembers(projectId).filter((m) => m.enabled);
    const director = members.find((m) => m.orgRole === "director");
    if (director) return director.memberId;
    const owner = members.find((m) => m.orgRole === "owner");
    if (owner) return owner.memberId;
    return fallbackMemberId ?? members[0]?.memberId ?? null;
  }
}
