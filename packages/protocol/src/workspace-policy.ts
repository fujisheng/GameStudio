import { z } from "zod";

/**
 * Pure leaf module defining the 4-mode workspace policy contracts,
 * engine always-include presets, workspace lease summary, upgrade audit
 * event schemas, and legacy workspace mode mappings.
 *
 * Imports ONLY `zod`.
 */

export const WorkspaceModeV2Schema = z.enum([
  "shared_readonly",
  "sparse_worktree",
  "adaptive_worktree",
  "full_worktree",
]);
export type WorkspaceModeV2 = z.infer<typeof WorkspaceModeV2Schema>;

export const LegacyWorkspaceModeSchema = z.enum([
  "isolated_worktree",
  "serial_shared",
]);
export type LegacyWorkspaceMode = z.infer<typeof LegacyWorkspaceModeSchema>;

export const FileAccessModeSchema = z.enum([
  "readonly",
  "scoped_write",
  "full_write",
]);
export type FileAccessMode = z.infer<typeof FileAccessModeSchema>;

export const ReadonlyAnalysisTargetModeSchema = z.enum([
  "working_tree",
  "pinned_commit",
]);
export type ReadonlyAnalysisTargetMode = z.infer<
  typeof ReadonlyAnalysisTargetModeSchema
>;

export const ReadOnlySandboxLevelSchema = z.enum([
  "strict",
  "acp_permission_only",
  "unverified",
]);
export type ReadOnlySandboxLevel = z.infer<typeof ReadOnlySandboxLevelSchema>;

export const FullCheckoutReasonCodeSchema = z.enum([
  "unity_editor_verification",
  "full_project_build",
  "full_integration_test",
  "broad_asset_refactor",
  "indeterminate_dependencies",
  "user_explicit",
  "provider_sandbox_fallback",
  "default_full_worktree",
]);
export type FullCheckoutReasonCode = z.infer<typeof FullCheckoutReasonCodeSchema>;

export const WorkspaceSetupPolicySchema = z.enum(["run", "skip", "inherit"]);
export type WorkspaceSetupPolicy = z.infer<typeof WorkspaceSetupPolicySchema>;

export const WorkspaceLfsModeSchema = z.enum(["skip", "on_demand", "full"]);
export type WorkspaceLfsMode = z.infer<typeof WorkspaceLfsModeSchema>;

export const WorkspaceSubmoduleModeSchema = z.enum(["skip", "on_demand", "all"]);
export type WorkspaceSubmoduleMode = z.infer<typeof WorkspaceSubmoduleModeSchema>;

export const WorkspaceAlwaysIncludePresetSchema = z.enum([
  "auto",
  "unity",
  "web",
  "general",
  "custom",
]);
export type WorkspaceAlwaysIncludePreset = z.infer<
  typeof WorkspaceAlwaysIncludePresetSchema
>;

export const UNITY_ALWAYS_INCLUDE_PRESET = [
  "Assets/Scripts",
  "ProjectSettings",
  "Packages",
  "docs",
] as const;

export const WEB_ALWAYS_INCLUDE_PRESET = [
  "src",
  "packages",
  "apps",
  "docs",
  "package.json",
] as const;

export const GENERAL_ALWAYS_INCLUDE_PRESET = [
  "docs",
  "src",
  "README.md",
] as const;

export const DEFAULT_NEVER_AUTO_PULL_LFS_EXTENSIONS = [
  ".psd",
  ".psb",
  ".fbx",
  ".blend",
  ".maya",
  ".mb",
  ".ma",
  ".exr",
  ".tga",
  ".tif",
  ".tiff",
  ".wav",
  ".mp4",
  ".mov",
  ".unitypackage",
] as const;

export const TaskWorkspaceTemplateSchema = z.object({
  mode: WorkspaceModeV2Schema,
  includePaths: z.array(z.string().min(1)).default(() => []),
  lfsMode: WorkspaceLfsModeSchema.optional(),
  requireMetaCompanions: z.boolean().optional(),
});
export type TaskWorkspaceTemplate = z.infer<typeof TaskWorkspaceTemplateSchema>;

export const WorkspaceTaskTemplatesSchema = z.object({
  readonly: TaskWorkspaceTemplateSchema.default(() => ({
    mode: "shared_readonly" as const,
    includePaths: [],
    lfsMode: "skip" as const,
  })),
  code: TaskWorkspaceTemplateSchema.default(() => ({
    mode: "full_worktree" as const,
    includePaths: [],
    lfsMode: "skip" as const,
  })),
  ui: TaskWorkspaceTemplateSchema.default(() => ({
    mode: "full_worktree" as const,
    includePaths: [],
    lfsMode: "on_demand" as const,
  })),
  asset: TaskWorkspaceTemplateSchema.default(() => ({
    mode: "full_worktree" as const,
    includePaths: [],
    lfsMode: "on_demand" as const,
  })),
  test: TaskWorkspaceTemplateSchema.default(() => ({
    mode: "full_worktree" as const,
    includePaths: [],
    lfsMode: "skip" as const,
  })),
  build: TaskWorkspaceTemplateSchema.default(() => ({
    mode: "full_worktree" as const,
    includePaths: [],
    lfsMode: "full" as const,
  })),
});
export type WorkspaceTaskTemplates = z.infer<typeof WorkspaceTaskTemplatesSchema>;

export const WorkspaceGitLfsPolicySchema = z.object({
  mode: WorkspaceLfsModeSchema.default("skip"),
  maxAutoPullMb: z.number().int().nonnegative().default(500),
  neverAutoPullExtensions: z
    .array(z.string().min(1))
    .default(() => [...DEFAULT_NEVER_AUTO_PULL_LFS_EXTENSIONS]),
});
export type WorkspaceGitLfsPolicy = z.infer<typeof WorkspaceGitLfsPolicySchema>;

export const WorkspaceSubmodulesPolicySchema = z.object({
  mode: WorkspaceSubmoduleModeSchema.default("skip"),
  allowedPaths: z.array(z.string().min(1)).default(() => []),
});
export type WorkspaceSubmodulesPolicy = z.infer<
  typeof WorkspaceSubmodulesPolicySchema
>;

export const WorkspaceResourcePolicySchema = z.object({
  preferSparseCheckout: z.boolean().default(false),
  allowFullCheckout: z.boolean().default(true),
  confirmFullCheckoutOverMb: z.number().int().nonnegative().default(4096),
  maxSparseCheckoutMb: z.number().int().nonnegative().default(2048),
  minFreeDiskGb: z.number().nonnegative().default(10),
  workspacePrepConcurrency: z.number().int().min(1).max(8).default(1),
  worktreeRetentionHours: z.number().int().min(1).max(720).default(24),
});
export type WorkspaceResourcePolicy = z.infer<
  typeof WorkspaceResourcePolicySchema
>;

export const WorkspaceUnityPolicySchema = z.object({
  autoIncludeMetaCompanions: z.boolean().default(true),
  autoResolveAsmdefRefs: z.boolean().default(true),
  guardEditorOnSparseWorktree: z.boolean().default(true),
});
export type WorkspaceUnityPolicy = z.infer<typeof WorkspaceUnityPolicySchema>;

export const WorkspacePolicyConfigSchema = z.object({
  defaultMode: WorkspaceModeV2Schema.default("full_worktree"),
  readonlyMode: z
    .enum(["shared_readonly", "sparse_worktree", "full_worktree"])
    .default("shared_readonly"),
  readonlyTarget: ReadonlyAnalysisTargetModeSchema.default("working_tree"),
  setupPolicy: WorkspaceSetupPolicySchema.default("run"),
  setupTimeoutSec: z.number().int().min(5).max(300).default(60),
  autoExpand: z.boolean().default(true),
  alwaysIncludePreset: WorkspaceAlwaysIncludePresetSchema.default("auto"),
  alwaysInclude: z
    .array(z.string().trim().min(1).max(200))
    .max(64)
    .default(() => []),
  taskTemplates: WorkspaceTaskTemplatesSchema.default(() =>
    WorkspaceTaskTemplatesSchema.parse({}),
  ),
  gitLfs: WorkspaceGitLfsPolicySchema.default(() =>
    WorkspaceGitLfsPolicySchema.parse({}),
  ),
  submodules: WorkspaceSubmodulesPolicySchema.default(() =>
    WorkspaceSubmodulesPolicySchema.parse({}),
  ),
  resourcePolicy: WorkspaceResourcePolicySchema.default(() =>
    WorkspaceResourcePolicySchema.parse({}),
  ),
  unity: WorkspaceUnityPolicySchema.default(() =>
    WorkspaceUnityPolicySchema.parse({}),
  ),
});
export type WorkspacePolicyConfig = z.infer<typeof WorkspacePolicyConfigSchema>;

export const DEFAULT_WORKSPACE_POLICY_CONFIG: WorkspacePolicyConfig =
  WorkspacePolicyConfigSchema.parse({});

export function normalizeWorkspacePolicyConfig(raw: unknown): WorkspacePolicyConfig {
  if (!raw || typeof raw !== "object") {
    return WorkspacePolicyConfigSchema.parse({});
  }
  const parsed = WorkspacePolicyConfigSchema.safeParse(raw);
  return parsed.success ? parsed.data : WorkspacePolicyConfigSchema.parse({});
}

export function getAlwaysIncludePathsForPreset(
  preset: WorkspaceAlwaysIncludePreset,
  engineType?: string | null,
): string[] {
  if (preset === "unity") return [...UNITY_ALWAYS_INCLUDE_PRESET];
  if (preset === "web") return [...WEB_ALWAYS_INCLUDE_PRESET];
  if (preset === "general") return [...GENERAL_ALWAYS_INCLUDE_PRESET];
  if (preset === "custom") return [];
  const eng = (engineType ?? "").trim().toLowerCase();
  if (eng.includes("unity")) return [...UNITY_ALWAYS_INCLUDE_PRESET];
  if (
    eng.includes("web") ||
    eng.includes("three") ||
    eng.includes("phaser") ||
    eng.includes("pixi") ||
    eng.includes("html")
  ) {
    return [...WEB_ALWAYS_INCLUDE_PRESET];
  }
  return [...GENERAL_ALWAYS_INCLUDE_PRESET];
}

export const WorkspaceLockModeSchema = z.enum(["shared_read", "exclusive_write"]);
export type WorkspaceLockMode = z.infer<typeof WorkspaceLockModeSchema>;

export const WorkspaceLeaseStatusSchema = z.enum([
  "preparing",
  "active",
  "upgrading",
  "preserved_dirty",
  "cleaned",
  "failed",
]);
export type WorkspaceLeaseStatus = z.infer<typeof WorkspaceLeaseStatusSchema>;

export const WorkspaceLeaseSummarySchema = z.object({
  workspaceId: z.string().min(1),
  projectId: z.string().min(1),
  ticketId: z.string().nullable().default(null),
  parentWorkspaceId: z.string().nullable().default(null),
  mode: WorkspaceModeV2Schema,
  accessMode: FileAccessModeSchema,
  rootPath: z.string().min(1),
  runtimeDir: z.string().min(1),
  branchName: z.string().nullable().default(null),
  baseCommitSha: z.string().nullable().default(null),
  targetBranch: z.string().nullable().default(null),
  analysisTargetMode: ReadonlyAnalysisTargetModeSchema.nullable().default(null),
  dirtyAtStart: z.boolean().default(false),
  sparsePaths: z.array(z.string()).default(() => []),
  expandedPaths: z.array(z.string()).default(() => []),
  lfsMode: WorkspaceLfsModeSchema.default("skip"),
  pulledLfsPaths: z.array(z.string()).default(() => []),
  fullCheckoutReason: z.string().nullable().default(null),
  userAuthorizedWrite: z.boolean().default(false),
  fallbackReason: z.string().nullable().default(null),
  lockMode: WorkspaceLockModeSchema.default("shared_read"),
  lockHolderId: z.string().nullable().default(null),
  estimatedBytes: z.number().int().nonnegative().default(0),
  actualDiskBytes: z.number().int().nonnegative().default(0),
  checkedOutFiles: z.number().int().nonnegative().default(0),
  prepDurationMs: z.number().int().nonnegative().default(0),
  status: WorkspaceLeaseStatusSchema.default("preparing"),
  gcAfter: z.number().int().nonnegative().nullable().default(null),
  gcBlockedReason: z.string().nullable().default(null),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  cleanedAt: z.number().int().nonnegative().nullable().default(null),
});
export type WorkspaceLeaseSummary = z.infer<typeof WorkspaceLeaseSummarySchema>;

export const WorkspaceUpgradeTriggerSourceSchema = z.enum([
  "auto_policy",
  "user_approved",
  "agent_within_auth",
  "unity_guard",
  "provider_fallback",
]);
export type WorkspaceUpgradeTriggerSource = z.infer<
  typeof WorkspaceUpgradeTriggerSourceSchema
>;

export const WorkspaceDiffTransferMethodSchema = z.enum([
  "none",
  "in_place_expand",
  "patch_transfer",
]);
export type WorkspaceDiffTransferMethod = z.infer<
  typeof WorkspaceDiffTransferMethodSchema
>;

export const WorkspaceUpgradeEventStatusSchema = z.enum([
  "pending_approval",
  "approved",
  "completed",
  "denied",
  "failed",
]);
export type WorkspaceUpgradeEventStatus = z.infer<
  typeof WorkspaceUpgradeEventStatusSchema
>;

export const WorkspaceUpgradeEventSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  ticketId: z.string().nullable().default(null),
  fromWorkspaceId: z.string().nullable().default(null),
  toWorkspaceId: z.string().nullable().default(null),
  fromMode: WorkspaceModeV2Schema,
  toMode: WorkspaceModeV2Schema,
  triggerSource: WorkspaceUpgradeTriggerSourceSchema,
  approvedByUserId: z.string().nullable().default(null),
  reason: z.string().min(1),
  fullCheckoutReason: z.string().nullable().default(null),
  diffTransferMethod: WorkspaceDiffTransferMethodSchema.nullable().default(null),
  addedPaths: z.array(z.string()).default(() => []),
  estimatedDeltaBytes: z.number().int().nonnegative().default(0),
  status: WorkspaceUpgradeEventStatusSchema,
  errorText: z.string().nullable().default(null),
  createdAt: z.number().int().nonnegative(),
  resolvedAt: z.number().int().nonnegative().nullable().default(null),
});
export type WorkspaceUpgradeEvent = z.infer<typeof WorkspaceUpgradeEventSchema>;

/** Maps legacy/v2 workspace mode strings to canonical `WorkspaceModeV2` (or `null` if unknown). */
export function mapLegacyWorkspaceMode(
  raw?: string | null,
): WorkspaceModeV2 | null {
  const s = (raw ?? "").trim().toLowerCase();
  if (
    s === "shared_readonly" ||
    s === "sparse_worktree" ||
    s === "adaptive_worktree" ||
    s === "full_worktree"
  ) {
    return s;
  }
  if (s === "serial_shared" || s === "shared_locked") {
    return "shared_readonly";
  }
  if (
    s === "isolated_worktree" ||
    s === "git_worktree" ||
    s.startsWith("path:")
  ) {
    return "full_worktree";
  }
  return null;
}

/** Projects `WorkspaceModeV2` back to legacy `scheduling_tickets.workspace_mode` values. */
export function mapWorkspaceModeV2ToLegacy(
  mode: WorkspaceModeV2,
): LegacyWorkspaceMode {
  return mode === "shared_readonly" ? "serial_shared" : "isolated_worktree";
}
