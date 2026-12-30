import { z } from "zod";
import { MemberKindSchema, type MemberKind, type UserPermission, type UserRole } from "./enums.js";
import {
  ALL_ORG_PROJECT_PERMISSIONS,
  ALL_TRUE_ORG_PERMISSIONS,
  DEFAULT_ORG_GUARDRAIL_CONFIG,
  OrgGuardrailConfigSchema,
  OrgProjectPermissionsMapSchema,
  makeOrgPermissionsMap,
  normalizeOrgGuardrailConfig,
  type OrgProjectPermissionsMap,
} from "./org-primitives.js";
import {
  AnyAvatarPresetIdSchema,
  AvatarToneIdSchema,
  isValidAnyAvatarPresetId,
  isValidAvatarToneId,
} from "./user-avatars.js";

/** Multi-member org feature flags (persisted in studio_settings.org_settings_json). */
export const OrgFeatureFlagsSchema = z.object({
  org_member_templates_v1: z.boolean().default(true),
  org_work_items_board_v1: z.boolean().default(true),
  org_gantt_view_v1: z.boolean().default(true),
  org_memory_freshness_v1: z.boolean().default(true),
  org_multi_bot_v1: z.boolean().default(true),
  org_cross_project_v1: z.boolean().default(true),
});
export type OrgFeatureFlags = z.infer<typeof OrgFeatureFlagsSchema>;

export const DEFAULT_ORG_FEATURE_FLAGS: OrgFeatureFlags = {
  org_member_templates_v1: true,
  org_work_items_board_v1: true,
  org_gantt_view_v1: true,
  org_memory_freshness_v1: true,
  org_multi_bot_v1: true,
  org_cross_project_v1: true,
};

/** Studio-wide org configuration & safe defaults (OD-2, OD-10, D13). */
export const OrgSettingsSchema = z.object({
  featureFlags: OrgFeatureFlagsSchema.default(DEFAULT_ORG_FEATURE_FLAGS),
  defaultNewProjectOrgTemplateSlug: z.string().trim().min(1).max(80).default("starter-solo"),
  autoCreateItemForL1Tickets: z.boolean().default(true),
  maxOrgDepth: z.number().int().min(1).max(4).default(2),
  maxBots: z.number().int().min(1).max(32).default(6),
  directorDailyDigestEnabled: z.boolean().default(true),
  directorDailyDigestHour: z.number().int().min(0).max(23).default(9),
  memorySweepIntervalHours: z.number().int().min(1).max(168).default(24),
  memoryCompactionIntervalDays: z.number().int().min(1).max(90).default(14),
  exportMemoryMirrorToWorkspace: z.boolean().default(false),
  guardrails: OrgGuardrailConfigSchema.default(DEFAULT_ORG_GUARDRAIL_CONFIG),
});
export type OrgSettings = z.infer<typeof OrgSettingsSchema>;

export const DEFAULT_ORG_SETTINGS: OrgSettings = OrgSettingsSchema.parse({});

export function normalizeOrgSettings(raw: unknown): OrgSettings {
  if (!raw || typeof raw !== "object") {
    return {
      ...DEFAULT_ORG_SETTINGS,
      featureFlags: { ...DEFAULT_ORG_FEATURE_FLAGS },
      guardrails: { ...DEFAULT_ORG_GUARDRAIL_CONFIG },
    };
  }
  const obj = raw as Record<string, unknown>;
  const rawFlags =
    obj.featureFlags && typeof obj.featureFlags === "object"
      ? (obj.featureFlags as Record<string, unknown>)
      : {};
  const mergedGuardrails = normalizeOrgGuardrailConfig(obj.guardrails);
  const parsed = OrgSettingsSchema.safeParse({
    ...obj,
    featureFlags: {
      ...DEFAULT_ORG_FEATURE_FLAGS,
      ...rawFlags,
    },
    guardrails: mergedGuardrails,
  });
  return parsed.success
    ? parsed.data
    : {
        ...DEFAULT_ORG_SETTINGS,
        featureFlags: { ...DEFAULT_ORG_FEATURE_FLAGS },
        guardrails: { ...DEFAULT_ORG_GUARDRAIL_CONFIG },
      };
}

export {
  ALL_ORG_PROJECT_PERMISSIONS,
  ALL_TRUE_ORG_PERMISSIONS,
  BotBudgetPolicySchema,
  OrgProjectPermissionSchema,
  OrgProjectPermissionsMapSchema,
  makeOrgPermissionsMap,
  normalizeBotBudgetPolicy,
  type BotBudgetPolicy,
  type OrgProjectPermission,
  type OrgProjectPermissionsMap,
} from "./org-primitives.js";

/** Default permissions by behavior profile / role (OD-8: human collaborator dispatch defaults false). */
export const DEFAULT_ORG_PERMISSIONS_BY_ROLE: Readonly<
  Record<
    "owner" | "coordinator" | "manager" | "specialist" | "reviewer" | "contributor" | "observer",
    OrgProjectPermissionsMap
  >
> = {
  owner: ALL_TRUE_ORG_PERMISSIONS,
  coordinator: makeOrgPermissionsMap({
    message: true,
    create_group: true,
    edit_items: true,
    claim: true,
    plan_schedule: true,
    manage_timeline: true,
    assign: true,
    dispatch: true,
    template_use: true,
  }),
  manager: makeOrgPermissionsMap({
    message: true,
    create_group: true,
    edit_items: true,
    claim: true,
    plan_schedule: true,
    manage_timeline: true,
    assign: true,
    dispatch: true,
    template_use: true,
  }),
  specialist: makeOrgPermissionsMap({
    message: true,
    edit_items: true,
    claim: true,
    dispatch: true,
    template_use: true,
  }),
  reviewer: makeOrgPermissionsMap({
    message: true,
    edit_items: true,
    claim: true,
    dispatch: true,
    template_use: true,
  }),
  contributor: makeOrgPermissionsMap({
    message: true,
    edit_items: true,
    claim: true,
    dispatch: false,
    template_use: true,
  }),
  observer: makeOrgPermissionsMap({
    message: true,
  }),
};

export function intersectOrgPermissions(
  a: Partial<OrgProjectPermissionsMap>,
  b: Partial<OrgProjectPermissionsMap>,
): OrgProjectPermissionsMap {
  const result = {} as OrgProjectPermissionsMap;
  for (const key of ALL_ORG_PROJECT_PERMISSIONS) {
    result[key] = Boolean(a[key]) && Boolean(b[key]);
  }
  return result;
}

export function mapUserPermissionsToOrgPermissions(
  userRole: UserRole | undefined,
  userPermissions: ReadonlyArray<UserPermission>,
): OrgProjectPermissionsMap {
  if (userRole === "admin") {
    return { ...ALL_TRUE_ORG_PERMISSIONS };
  }
  const has = (p: UserPermission) => userPermissions.includes(p);
  const canTask = has("task_manage");
  const canReview = has("review_approve");
  const canProject = has("project_manage");
  const canGov = has("governance_manage");
  return makeOrgPermissionsMap({
    message: has("view") || has("discuss") || canTask,
    create_group: canTask || canProject,
    edit_items: canTask || canProject,
    claim: canTask || canProject || has("discuss"),
    plan_schedule: canTask || canProject,
    manage_timeline: canTask || canProject,
    assign: canTask || canProject,
    dispatch: canProject || (userRole === "producer" && canTask),
    approve_merge: canReview || canProject,
    approve_gate: canReview,
    manage_org: canProject || canGov,
    edit_charter: canProject || canGov,
    memory_review: canProject || canGov || canReview,
    memory_admin: canGov,
    budget: canGov,
    template_manage: canGov || canProject,
    template_use: canTask || canProject || canGov,
  });
}

/**
 * Three-layer permission intersection (prevents confused-deputy escalation):
 * user RBAC ∩ project member ACL ∩ optional requester effective permissions.
 */
export function resolveEffectiveOrgPermissions(input: {
  userRole?: UserRole;
  userPermissions?: ReadonlyArray<UserPermission>;
  memberAcl?: Partial<OrgProjectPermissionsMap> | null;
  isProjectOwner?: boolean;
  requesterEffective?: Partial<OrgProjectPermissionsMap> | null;
}): OrgProjectPermissionsMap {
  if (input.userRole === "admin") {
    const base = { ...ALL_TRUE_ORG_PERMISSIONS };
    return input.requesterEffective
      ? intersectOrgPermissions(base, input.requesterEffective)
      : base;
  }

  let effective: OrgProjectPermissionsMap;
  if (input.isProjectOwner) {
    effective = { ...ALL_TRUE_ORG_PERMISSIONS };
  } else {
    const userMap = mapUserPermissionsToOrgPermissions(
      input.userRole,
      input.userPermissions ?? [],
    );
    effective =
      input.memberAcl && Object.keys(input.memberAcl).length > 0
        ? intersectOrgPermissions(userMap, input.memberAcl)
        : userMap;
  }

  if (input.requesterEffective) {
    effective = intersectOrgPermissions(effective, input.requesterEffective);
  }
  return effective;
}

export const OrgMemberSummarySchema = z.object({
  id: z.string().min(1),
  kind: MemberKindSchema,
  displayName: z.string().min(1),
  slug: z.string().nullable().default(null),
  userId: z.string().nullable().default(null),
  title: z.string().optional(),
  orgRole: z.string().optional(),
  avatar: z.record(z.unknown()).default({}),
});
export type OrgMemberSummary = z.infer<typeof OrgMemberSummarySchema>;

export const ProjectOrgMemberSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  memberId: z.string().min(1),
  kind: MemberKindSchema,
  slug: z.string().nullable().default(null),
  displayName: z.string().min(1),
  userId: z.string().nullable().default(null),
  orgRole: z.string().default("member"),
  title: z.string().default(""),
  reportsToMemberId: z.string().nullable().default(null),
  permissions: OrgProjectPermissionsMapSchema.default(() =>
    makeOrgPermissionsMap({ message: true, edit_items: true, claim: true, template_use: true }),
  ),
  notifyPrefs: z.record(z.unknown()).default({}),
  avatar: z.record(z.unknown()).default({}),
  sourceTemplateId: z.string().nullable().default(null),
  sourceTemplateVersion: z.number().int().positive().nullable().default(null),
  templateSnapshot: z.record(z.unknown()).default({}),
  overrides: z.record(z.unknown()).default({}),
  enabled: z.boolean().default(true),
  isActive: z.boolean().default(true),
  joinedAt: z.number().int().nonnegative().default(0),
  latestTemplateVersion: z.number().int().positive().nullable().optional(),
  hasTemplateUpdate: z.boolean().optional(),
  activeWorkItemsCount: z.number().int().nonnegative().optional(),
  activeTicketsCount: z.number().int().nonnegative().optional(),
  studioShared: z.boolean().optional(),
  budgetOverride: z.record(z.unknown()).optional(),
  readScopeOverride: z.record(z.unknown()).optional(),
});
export type ProjectOrgMember = z.infer<typeof ProjectOrgMemberSchema>;

export type OrgProjectMode = "solo" | "team";

export interface ProjectOrgSettings {
  orgMode: OrgProjectMode;
  autoCreateItemForL1Tickets: boolean;
  appliedOrgTemplateSlug?: string | null;
  maxOrgDepth?: number | null;
  maxBots?: number | null;
  dailyBudgetUsd?: number | null;
  allowR2CodeSummary?: boolean;
}

export function isBotMemberKind(kind: MemberKind | string | null | undefined): boolean {
  return kind === "bot" || kind === "agent";
}

export const MemberAvatarSchema = z
  .object({
    presetId: AnyAvatarPresetIdSchema.nullable().optional(),
    avatarId: AnyAvatarPresetIdSchema.nullable().optional(),
    tone: AvatarToneIdSchema.nullable().optional(),
    file: z.string().min(1).nullable().optional(),
    icon: z.string().min(1).nullable().optional(),
    customUrl: z.string().min(1).nullable().optional(),
    customUpdatedAt: z.number().int().nonnegative().nullable().optional(),
  })
  .passthrough();
export type MemberAvatarConfig = z.infer<typeof MemberAvatarSchema>;

export interface MemberAvatarValidationResult {
  valid: boolean;
  error?: string;
}

/** Validates member avatar presetId/avatarId and tone fields without rejecting unrelated metadata. */
export function validateMemberAvatarConfig(
  avatar: Record<string, unknown> | null | undefined,
): MemberAvatarValidationResult {
  if (!avatar || typeof avatar !== "object") {
    return { valid: true };
  }
  for (const key of ["presetId", "avatarId"] as const) {
    const val = avatar[key];
    if (val === undefined || val === null) {
      continue;
    }
    if (!isValidAnyAvatarPresetId(val)) {
      return {
        valid: false,
        error: `Invalid member avatar ${key}: ${String(val)}`,
      };
    }
  }
  if (avatar.tone !== undefined && avatar.tone !== null) {
    if (!isValidAvatarToneId(avatar.tone)) {
      return {
        valid: false,
        error: `Invalid member avatar tone: ${String(avatar.tone)}`,
      };
    }
  }
  return { valid: true };
}
