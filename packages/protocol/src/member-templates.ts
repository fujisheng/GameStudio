import { z } from "zod";
import {
  OrgProjectPermissionsMapSchema,
  makeOrgPermissionsMap,
  type OrgProjectPermissionsMap,
} from "./org.js";

/** Read-only context tier for bot members (R0 org/ledgers, R1 docs/artifacts, R2 readonly code summary). */
export const ReadScopeTierSchema = z.enum(["R0", "R1", "R2"]);
export type ReadScopeTier = z.infer<typeof ReadScopeTierSchema>;

const READ_SCOPE_RANK: Readonly<Record<ReadScopeTier, number>> = {
  R0: 0,
  R1: 1,
  R2: 2,
};

export const ReadScopeConfigSchema = z.object({
  tier: ReadScopeTierSchema.default("R0"),
  allowedDocGlobs: z.array(z.string().trim().min(1).max(200)).max(40).default([]),
});
export type ReadScopeConfig = z.infer<typeof ReadScopeConfigSchema>;

/** Strict read-only sandbox: bots NEVER hold file-write, shell, or direct asset-gen tools. */
export const BotSandboxPolicySchema = z.object({
  allowWriteFiles: z.literal(false).default(false),
  allowShell: z.literal(false).default(false),
  allowDirectAssetGen: z.literal(false).default(false),
});
export type BotSandboxPolicy = z.infer<typeof BotSandboxPolicySchema>;

export function enforceBotReadOnlySandbox(raw: unknown): {
  policy: BotSandboxPolicy;
  warnings: string[];
} {
  const warnings: string[] = [];
  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    if (obj.allowWriteFiles === true) {
      warnings.push("已强制禁用 allowWriteFiles：成员仅协调/调度 CLI，禁止直接写文件。");
    }
    if (obj.allowShell === true) {
      warnings.push("已强制禁用 allowShell：成员仅协调/调度 CLI，禁止直接执行命令。");
    }
    if (obj.allowDirectAssetGen === true) {
      warnings.push("已强制禁用 allowDirectAssetGen：成员必须通过 CLI 工单生成资产。");
    }
  }
  return {
    policy: { allowWriteFiles: false, allowShell: false, allowDirectAssetGen: false },
    warnings,
  };
}

/** Forbidden execution tool names that may never appear in any archetype. */
const FORBIDDEN_EXECUTION_TOOL_GROUPS = new Set([
  "exec.write_file",
  "exec.edit_file",
  "exec.shell",
  "exec.bash",
  "exec.git_write",
  "exec.gen_image",
  "exec.gen_audio",
  "write_file",
  "edit_file",
  "shell",
  "bash",
]);

export const ArchetypeSchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1),
  name: z.string().min(1),
  description: z.string().default(""),
  baseArchetypeId: z.string().nullable().default(null),
  isSystem: z.boolean().default(false),
  sandboxProfile: z.string().default("coordinator"),
  allowedToolGroups: z.array(z.string().min(1)).default([]),
  maxReadScope: ReadScopeTierSchema.default("R1"),
  defaultPermissions: OrgProjectPermissionsMapSchema.default(() => makeOrgPermissionsMap()),
  createdByUserId: z.string().nullable().default(null),
  createdAt: z.number().int().nonnegative().default(0),
  archivedAt: z.number().int().nullable().default(null),
});
export type Archetype = z.infer<typeof ArchetypeSchema>;

export const CreateArchetypeInputSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9][a-z0-9_-]*$/, "slug 仅支持小写字母、数字、- 和 _"),
  name: z.string().trim().min(1).max(80),
  description: z.string().max(400).default(""),
  baseArchetypeId: z.string().trim().min(1),
  allowedToolGroups: z.array(z.string().trim().min(1)).max(40).optional(),
  maxReadScope: ReadScopeTierSchema.optional(),
  defaultPermissions: OrgProjectPermissionsMapSchema.partial().optional(),
});
export type CreateArchetypeInput = z.infer<typeof CreateArchetypeInputSchema>;

/** Validates that a derived archetype only tightens its base archetype ceiling (D24). */
export function validateDerivedArchetype(
  base: Pick<Archetype, "maxReadScope" | "allowedToolGroups" | "defaultPermissions">,
  derived: {
    maxReadScope?: ReadScopeTier;
    allowedToolGroups?: string[];
    defaultPermissions?: Partial<OrgProjectPermissionsMap>;
  },
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  const nextScope = derived.maxReadScope ?? base.maxReadScope;
  if (READ_SCOPE_RANK[nextScope] > READ_SCOPE_RANK[base.maxReadScope]) {
    errors.push(
      `可读范围 ${nextScope} 超出基础原型上限 ${base.maxReadScope}`,
    );
  }

  const baseGroups = new Set(base.allowedToolGroups);
  for (const grp of derived.allowedToolGroups ?? []) {
    if (FORBIDDEN_EXECUTION_TOOL_GROUPS.has(grp)) {
      errors.push(`禁止在原型中声明执行类工具组：${grp}`);
    } else if (!baseGroups.has(grp)) {
      errors.push(`工具组 ${grp} 超出基础原型允许范围`);
    }
  }

  if (derived.defaultPermissions) {
    for (const [key, val] of Object.entries(derived.defaultPermissions)) {
      if (val === true && base.defaultPermissions[key as keyof OrgProjectPermissionsMap] !== true) {
        errors.push(`默认权限 ${key} 超出基础原型上限`);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

export const MemberTemplateKindSchema = z.enum(["human", "bot", "any"]);
export type MemberTemplateKind = z.infer<typeof MemberTemplateKindSchema>;

export const BehaviorProfileSchema = z.enum([
  "coordinator",
  "specialist",
  "reviewer",
  "contributor",
  "observer",
]);
export type BehaviorProfile = z.infer<typeof BehaviorProfileSchema>;

export const MemberTemplateScopeSchema = z.enum(["system", "studio", "project"]);
export type MemberTemplateScope = z.infer<typeof MemberTemplateScopeSchema>;

export const MemberTemplateSourceSchema = z.enum(["system", "user", "plugin", "imported"]);
export type MemberTemplateSource = z.infer<typeof MemberTemplateSourceSchema>;

export const MemberTemplateTrustSchema = z.enum(["trusted", "untrusted"]);
export type MemberTemplateTrust = z.infer<typeof MemberTemplateTrustSchema>;

export const MemberAutonomySchema = z.enum([
  "read_only",
  "confirm_every_step",
  "key_decisions",
  "full_auto",
]);
export type MemberAutonomy = z.infer<typeof MemberAutonomySchema>;

export const MemberTemplateSpecSchema = z.object({
  slug: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(100),
  description: z.string().max(1000).default(""),
  category: z.string().trim().min(1).max(64).default("general"),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  kind: MemberTemplateKindSchema.default("bot"),
  archetypeId: z.string().trim().min(1).default("specialist"),
  defaultTitle: z.string().max(80).default(""),
  avatar: z.record(z.unknown()).default({}),
  behaviorProfile: BehaviorProfileSchema.default("specialist"),
  charterMd: z.string().max(12_000).default(""),
  neverRules: z.array(z.string().trim().min(1).max(300)).max(30).default([]),
  readScope: ReadScopeConfigSchema.default({ tier: "R0", allowedDocGlobs: [] }),
  memoryPolicy: z.record(z.unknown()).default({}),
  turnModelPrefs: z.record(z.unknown()).default({}),
  dispatchPrefs: z.record(z.unknown()).default({}),
  recommendedSkillIds: z.array(z.string().trim().min(1).max(120)).max(30).default([]),
  sandboxPolicy: BotSandboxPolicySchema.default({
    allowWriteFiles: false,
    allowShell: false,
    allowDirectAssetGen: false,
  }),
  defaultPermissions: OrgProjectPermissionsMapSchema.default(() => makeOrgPermissionsMap()),
  autonomy: MemberAutonomySchema.default("key_decisions"),
  budget: z.record(z.unknown()).default({}),
  defaultReportingHint: z.string().max(120).default("owner"),
  acceptanceChecklist: z.array(z.string().trim().min(1).max(300)).max(30).default([]),
  notifyPrefs: z.record(z.unknown()).default({}),
});
export type MemberTemplateSpec = z.infer<typeof MemberTemplateSpecSchema>;

export const MemberTemplateSchema = MemberTemplateSpecSchema.extend({
  id: z.string().min(1),
  scope: MemberTemplateScopeSchema.default("studio"),
  projectId: z.string().nullable().default(null),
  schemaVersion: z.number().int().positive().default(1),
  templateVersion: z.number().int().positive().default(1),
  source: MemberTemplateSourceSchema.default("user"),
  trust: MemberTemplateTrustSchema.default("trusted"),
  clonedFromTemplateId: z.string().nullable().default(null),
  clonedFromVersion: z.number().int().positive().nullable().default(null),
  pluginId: z.string().nullable().default(null),
  extensions: z.record(z.unknown()).default({}),
  isArchived: z.boolean().default(false),
  createdByUserId: z.string().nullable().default(null),
  createdAt: z.number().int().nonnegative().default(0),
  updatedAt: z.number().int().nonnegative().default(0),
});
export type MemberTemplate = z.infer<typeof MemberTemplateSchema>;

export const CreateMemberTemplateInputSchema = MemberTemplateSpecSchema.partial({
  description: true,
  category: true,
  tags: true,
  kind: true,
  archetypeId: true,
  defaultTitle: true,
  avatar: true,
  behaviorProfile: true,
  charterMd: true,
  neverRules: true,
  readScope: true,
  memoryPolicy: true,
  turnModelPrefs: true,
  dispatchPrefs: true,
  recommendedSkillIds: true,
  sandboxPolicy: true,
  defaultPermissions: true,
  autonomy: true,
  budget: true,
  defaultReportingHint: true,
  acceptanceChecklist: true,
  notifyPrefs: true,
}).extend({
  scope: z.enum(["studio", "project"]).default("studio"),
  projectId: z.string().trim().min(1).nullable().optional(),
  extensions: z.record(z.unknown()).optional(),
  changelog: z.string().max(400).optional(),
});
export type CreateMemberTemplateInput = z.infer<typeof CreateMemberTemplateInputSchema>;

export const UpdateMemberTemplateInputSchema = MemberTemplateSpecSchema.partial().extend({
  extensions: z.record(z.unknown()).optional(),
  changelog: z.string().max(400).optional(),
});
export type UpdateMemberTemplateInput = z.infer<typeof UpdateMemberTemplateInputSchema>;

export const MemberTemplateVersionSchema = z.object({
  templateId: z.string().min(1),
  version: z.number().int().positive(),
  spec: MemberTemplateSpecSchema,
  changelog: z.string().default(""),
  createdByUserId: z.string().nullable().default(null),
  createdAt: z.number().int().nonnegative().default(0),
});
export type MemberTemplateVersion = z.infer<typeof MemberTemplateVersionSchema>;

export const OrgTemplateSlotSchema = z.object({
  slotKey: z.string().trim().min(1).max(64),
  memberTemplateId: z.string().trim().min(1).optional(),
  memberTemplateSlug: z.string().trim().min(1).optional(),
  displayNameOverride: z.string().trim().max(80).optional(),
  titleOverride: z.string().trim().max(80).optional(),
  reportsToSlotKey: z.string().trim().max(64).optional(),
  overrides: z.record(z.unknown()).optional(),
});
export type OrgTemplateSlot = z.infer<typeof OrgTemplateSlotSchema>;

export const OrgTemplateSchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1),
  scope: MemberTemplateScopeSchema.default("studio"),
  projectId: z.string().nullable().default(null),
  name: z.string().min(1),
  description: z.string().default(""),
  maxOrgDepth: z.number().int().min(1).max(4).default(2),
  maxBots: z.number().int().min(1).max(32).default(6),
  slots: z.array(OrgTemplateSlotSchema).default([]),
  schemaVersion: z.number().int().positive().default(1),
  templateVersion: z.number().int().positive().default(1),
  source: MemberTemplateSourceSchema.default("user"),
  trust: MemberTemplateTrustSchema.default("trusted"),
  pluginId: z.string().nullable().default(null),
  extensions: z.record(z.unknown()).default({}),
  isArchived: z.boolean().default(false),
  createdByUserId: z.string().nullable().default(null),
  createdAt: z.number().int().nonnegative().default(0),
  updatedAt: z.number().int().nonnegative().default(0),
});
export type OrgTemplate = z.infer<typeof OrgTemplateSchema>;

export const CreateOrgTemplateInputSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9][a-z0-9_-]*$/, "slug 仅支持小写字母、数字、- 和 _"),
  scope: z.enum(["studio", "project"]).default("studio"),
  projectId: z.string().trim().min(1).nullable().optional(),
  name: z.string().trim().min(1).max(100),
  description: z.string().max(1000).default(""),
  maxOrgDepth: z.number().int().min(1).max(4).default(2),
  maxBots: z.number().int().min(1).max(32).default(6),
  slots: z.array(OrgTemplateSlotSchema).max(32).default([]),
  extensions: z.record(z.unknown()).optional(),
});
export type CreateOrgTemplateInput = z.infer<typeof CreateOrgTemplateInputSchema>;

export const UpdateOrgTemplateInputSchema = CreateOrgTemplateInputSchema.partial();
export type UpdateOrgTemplateInput = z.infer<typeof UpdateOrgTemplateInputSchema>;

/** Sanitized export/import bundle schemas (strip internal DB IDs, user IDs, private paths). */
export const MemberTemplateExportBundleSchema = z.object({
  format: z.literal("gamestudio.member-template.v1"),
  schemaVersion: z.number().int().positive().default(1),
  exportedAt: z.string().min(1),
  template: MemberTemplateSpecSchema,
});
export type MemberTemplateExportBundle = z.infer<typeof MemberTemplateExportBundleSchema>;

export const OrgTemplateExportBundleSchema = z.object({
  format: z.literal("gamestudio.org-template.v1"),
  schemaVersion: z.number().int().positive().default(1),
  exportedAt: z.string().min(1),
  orgTemplate: z.object({
    slug: z.string().min(1),
    name: z.string().min(1),
    description: z.string().default(""),
    maxOrgDepth: z.number().int().min(1).max(4).default(2),
    maxBots: z.number().int().min(1).max(32).default(6),
    slots: z.array(OrgTemplateSlotSchema).default([]),
  }),
});
export type OrgTemplateExportBundle = z.infer<typeof OrgTemplateExportBundleSchema>;

export function sanitizeTemplateForExport(template: MemberTemplate): MemberTemplateExportBundle {
  return {
    format: "gamestudio.member-template.v1",
    schemaVersion: template.schemaVersion,
    exportedAt: new Date().toISOString(),
    template: MemberTemplateSpecSchema.parse({
      slug: template.slug,
      name: template.name,
      description: template.description,
      category: template.category,
      tags: template.tags,
      kind: template.kind,
      archetypeId: template.archetypeId,
      defaultTitle: template.defaultTitle,
      avatar: template.avatar,
      behaviorProfile: template.behaviorProfile,
      charterMd: template.charterMd,
      neverRules: template.neverRules,
      readScope: template.readScope,
      memoryPolicy: template.memoryPolicy,
      turnModelPrefs: template.turnModelPrefs,
      dispatchPrefs: template.dispatchPrefs,
      recommendedSkillIds: template.recommendedSkillIds,
      sandboxPolicy: {
        allowWriteFiles: false,
        allowShell: false,
        allowDirectAssetGen: false,
      },
      defaultPermissions: template.defaultPermissions,
      autonomy: template.autonomy,
      budget: template.budget,
      defaultReportingHint: template.defaultReportingHint,
      acceptanceChecklist: template.acceptanceChecklist,
      notifyPrefs: template.notifyPrefs,
    }),
  };
}

export function sanitizeOrgTemplateForExport(orgTemplate: OrgTemplate): OrgTemplateExportBundle {
  return {
    format: "gamestudio.org-template.v1",
    schemaVersion: orgTemplate.schemaVersion,
    exportedAt: new Date().toISOString(),
    orgTemplate: {
      slug: orgTemplate.slug,
      name: orgTemplate.name,
      description: orgTemplate.description,
      maxOrgDepth: orgTemplate.maxOrgDepth,
      maxBots: orgTemplate.maxBots,
      slots: orgTemplate.slots.map((s) => ({
        slotKey: s.slotKey,
        ...(s.memberTemplateSlug ? { memberTemplateSlug: s.memberTemplateSlug } : {}),
        ...(s.displayNameOverride ? { displayNameOverride: s.displayNameOverride } : {}),
        ...(s.titleOverride ? { titleOverride: s.titleOverride } : {}),
        ...(s.reportsToSlotKey ? { reportsToSlotKey: s.reportsToSlotKey } : {}),
        ...(s.overrides ? { overrides: s.overrides } : {}),
      })),
    },
  };
}

/** Upgrades legacy/raw imported template payloads to current v1 format and coerces sandbox read-only. */
export function migrateTemplatePayload(raw: unknown): {
  spec: MemberTemplateSpec;
  warnings: string[];
} {
  if (!raw || typeof raw !== "object") {
    throw new Error("无效的模板导入内容");
  }
  const obj = raw as Record<string, unknown>;
  const warnings: string[] = [];

  const inner =
    obj.format === "gamestudio.member-template.v1" && obj.template && typeof obj.template === "object"
      ? (obj.template as Record<string, unknown>)
      : obj.schema === "gamestudio.member-template/v1" &&
          obj.template &&
          typeof obj.template === "object" &&
          "spec" in (obj.template as Record<string, unknown>)
        ? {
            ...(obj.template as Record<string, unknown>),
            ...((obj.template as Record<string, unknown>).spec as Record<string, unknown>),
          }
        : obj;

  const { policy, warnings: sandboxWarnings } = enforceBotReadOnlySandbox(inner.sandboxPolicy);
  warnings.push(...sandboxWarnings);

  const normalizedPermissions = makeOrgPermissionsMap(
    inner.defaultPermissions && typeof inner.defaultPermissions === "object"
      ? (inner.defaultPermissions as Partial<OrgProjectPermissionsMap>)
      : {},
  );

  const spec = MemberTemplateSpecSchema.parse({
    ...inner,
    slug:
      typeof inner.slug === "string" && inner.slug.trim()
        ? inner.slug.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-")
        : `imported-${Date.now().toString(36)}`,
    name: typeof inner.name === "string" && inner.name.trim() ? inner.name.trim() : "导入模板",
    sandboxPolicy: policy,
    defaultPermissions: normalizedPermissions,
  });

  return { spec, warnings };
}

export interface TemplateFieldDiff {
  field: string;
  before: unknown;
  after: unknown;
}

const DIFFABLE_TEMPLATE_FIELDS: ReadonlyArray<keyof MemberTemplateSpec> = [
  "name",
  "description",
  "category",
  "defaultTitle",
  "behaviorProfile",
  "charterMd",
  "neverRules",
  "readScope",
  "memoryPolicy",
  "turnModelPrefs",
  "dispatchPrefs",
  "recommendedSkillIds",
  "defaultPermissions",
  "autonomy",
  "budget",
  "defaultReportingHint",
  "acceptanceChecklist",
  "notifyPrefs",
];

/** Computes field-level diff between a member's snapshot and a newer template spec (OD-5). */
export function computeTemplateDiff(
  snapshot: Record<string, unknown>,
  latestSpec: MemberTemplateSpec,
): TemplateFieldDiff[] {
  const diffs: TemplateFieldDiff[] = [];
  for (const field of DIFFABLE_TEMPLATE_FIELDS) {
    const before = snapshot[field];
    const after = latestSpec[field];
    if (JSON.stringify(before ?? null) !== JSON.stringify(after ?? null)) {
      diffs.push({ field, before: before ?? null, after: after ?? null });
    }
  }
  return diffs;
}
