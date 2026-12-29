import { z } from "zod";
import { ProjectEngineTypeSchema } from "./enums.js";
import {
  KnowledgeCategorySchema,
  KnowledgeDocTypeSchema,
  KnowledgeFileKindSchema,
} from "./knowledge.js";

/** 老旧项目导入规范化执行模式 */
export const StandardizationModeSchema = z.enum([
  "audit_only",
  "non_destructive",
  "organize_docs",
]);
export type StandardizationMode = z.infer<typeof StandardizationModeSchema>;

/** 结构体检单项状态 */
export const StandardizationCheckStatusSchema = z.enum([
  "pass",
  "warn",
  "missing",
]);
export type StandardizationCheckStatus = z.infer<
  typeof StandardizationCheckStatusSchema
>;

/** 结构体检评级 */
export const StandardizationGradeSchema = z.enum([
  "standard",
  "needs_attention",
  "unstandardized",
]);
export type StandardizationGrade = z.infer<typeof StandardizationGradeSchema>;

/** 单项标准结构检查结果 */
export const StandardizationCheckItemSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  status: StandardizationCheckStatusSchema,
  detail: z.string(),
  autoFixable: z.boolean(),
});
export type StandardizationCheckItem = z.infer<
  typeof StandardizationCheckItemSchema
>;

/** 原项目受保护区类型（严禁移动/修改/删除） */
export const ProtectedZoneKindSchema = z.enum([
  "source",
  "engine_assets",
  "config",
  "vcs",
]);
export type ProtectedZoneKind = z.infer<typeof ProtectedZoneKindSchema>;

export const ProtectedZoneSchema = z.object({
  path: z.string().min(1),
  kind: ProtectedZoneKindSchema,
  label: z.string().min(1),
  fileCount: z.number().int().min(0),
});
export type ProtectedZone = z.infer<typeof ProtectedZoneSchema>;

/** 扫描识别的文档角色 */
export const ClassifiedDocRoleSchema = z.enum([
  "core_wiki",
  "process_artifact",
  "task_report",
  "historical",
  "unclassified_legacy",
]);
export type ClassifiedDocRole = z.infer<typeof ClassifiedDocRoleSchema>;

/** 文档规范化处置策略 */
export const LegacyDocDispositionSchema = z.enum([
  "admit_core",
  "quarantine_process",
  "archive_historical",
  "keep_existing",
]);
export type LegacyDocDisposition = z.infer<typeof LegacyDocDispositionSchema>;

export const ClassifiedProjectDocSchema = z.object({
  path: z.string().min(1),
  title: z.string().min(1),
  kind: KnowledgeFileKindSchema,
  detectedRole: ClassifiedDocRoleSchema,
  suggestedCategory: KnowledgeCategorySchema,
  suggestedDocType: KnowledgeDocTypeSchema,
  disposition: LegacyDocDispositionSchema,
  targetPath: z.string().min(1).optional(),
  reason: z.string(),
  hasFrontmatter: z.boolean(),
});
export type ClassifiedProjectDoc = z.infer<typeof ClassifiedProjectDocSchema>;

/** 规范化安全备份快照摘要 */
export const StandardizationBackupSummarySchema = z.object({
  runId: z.string().regex(/^[a-zA-Z0-9._-]+$/),
  createdAt: z.number().int().nonnegative(),
  mode: StandardizationModeSchema,
  createdCount: z.number().int().min(0),
  modifiedCount: z.number().int().min(0),
  movedCount: z.number().int().min(0),
  rolledBackAt: z.number().int().nonnegative().nullable(),
});
export type StandardizationBackupSummary = z.infer<
  typeof StandardizationBackupSummarySchema
>;

/** `.gamestudio/project.json` 标准结构清单 */
export const ProjectStructureManifestSchema = z.object({
  schemaVersion: z.literal(1),
  standardVersion: z.string().min(1),
  artifactRoot: z.string().min(1).default(".gamestudio"),
  projectName: z.string().min(1),
  engineType: ProjectEngineTypeSchema,
  standardizationMode: StandardizationModeSchema,
  standardizedAt: z.number().int().nonnegative(),
  protectedZones: z.array(z.string()).default([]),
  extraDocDirs: z.array(z.string()).default([]),
  wikiRules: z
    .object({
      admittedPaths: z.array(z.string()).default([]),
      quarantinedPaths: z.array(z.string()).default([]),
      categoryOverrides: z.record(z.string(), KnowledgeCategorySchema).default({}),
      docTypeOverrides: z.record(z.string(), KnowledgeDocTypeSchema).default({}),
    })
    .default({
      admittedPaths: [],
      quarantinedPaths: [],
      categoryOverrides: {},
      docTypeOverrides: {},
    }),
  lastRunId: z.string().nullable().optional(),
});
export type ProjectStructureManifest = z.infer<
  typeof ProjectStructureManifestSchema
>;

export const ProjectDocAuditStatsSchema = z.object({
  total: z.number().int().min(0),
  coreWikiCount: z.number().int().min(0),
  processQuarantineCount: z.number().int().min(0),
  historicalCount: z.number().int().min(0),
  unclassifiedCount: z.number().int().min(0),
  missingFrontmatterCount: z.number().int().min(0),
});
export type ProjectDocAuditStats = z.infer<typeof ProjectDocAuditStatsSchema>;

/** 项目结构合规体检报告 */
export const ProjectStructureAuditSchema = z.object({
  workspaceRoot: z.string().nullable(),
  exists: z.boolean(),
  isDirectory: z.boolean(),
  isGitRepo: z.boolean(),
  detectedEngine: ProjectEngineTypeSchema,
  hasManifest: z.boolean(),
  complianceScore: z.number().int().min(0).max(100),
  grade: StandardizationGradeSchema,
  summary: z.string(),
  checks: z.array(StandardizationCheckItemSchema),
  protectedZones: z.array(ProtectedZoneSchema),
  legacyDocDirs: z.array(z.string()),
  discoveredSkillsCount: z.number().int().min(0),
  docStats: ProjectDocAuditStatsSchema,
  classifiedDocs: z.array(ClassifiedProjectDocSchema),
  backups: z.array(StandardizationBackupSummarySchema),
  manifest: ProjectStructureManifestSchema.nullable(),
});
export type ProjectStructureAudit = z.infer<typeof ProjectStructureAuditSchema>;

/** POST /api/projects/standardization/preview 请求体 */
export const PreviewProjectStandardizationBodySchema = z.object({
  localPath: z.string().trim().min(1),
  projectName: z.string().trim().max(120).optional(),
  engineType: ProjectEngineTypeSchema.optional(),
  mode: StandardizationModeSchema.default("non_destructive"),
});
export type PreviewProjectStandardizationBody = z.infer<
  typeof PreviewProjectStandardizationBodySchema
>;

/** POST /api/projects/:projectId/standardization/apply 请求体 */
export const ApplyProjectStandardizationBodySchema = z.object({
  mode: StandardizationModeSchema.default("non_destructive"),
  ensureLedgers: z.boolean().default(true),
  ensureStandardDirs: z.boolean().default(true),
  ensureAgentsMd: z.boolean().default(true),
  ensureGateConfig: z.boolean().default(true),
  annotateFrontmatter: z.boolean().default(false),
  quarantineLegacyProcessDocs: z.boolean().default(true),
  configureGitExclude: z.boolean().default(true),
});
export type ApplyProjectStandardizationBody = z.infer<
  typeof ApplyProjectStandardizationBodySchema
>;

/** POST /api/projects/:projectId/standardization/rollback 请求体 */
export const RollbackProjectStandardizationBodySchema = z.object({
  runId: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[a-zA-Z0-9._-]+$/, "Invalid backup runId"),
});
export type RollbackProjectStandardizationBody = z.infer<
  typeof RollbackProjectStandardizationBodySchema
>;

/** 规范化执行结果 */
export const StandardizationApplyResultSchema = z.object({
  runId: z.string().min(1),
  mode: StandardizationModeSchema,
  workspaceRoot: z.string().min(1),
  createdFiles: z.array(z.string()),
  createdDirs: z.array(z.string()),
  modifiedFiles: z.array(z.string()),
  movedFiles: z.array(
    z.object({
      from: z.string().min(1),
      to: z.string().min(1),
    }),
  ),
  quarantinedDocs: z.array(z.string()),
  admittedDocs: z.array(z.string()),
  skippedSafetyItems: z.array(z.string()),
  warnings: z.array(z.string()),
  manifest: ProjectStructureManifestSchema,
  audit: ProjectStructureAuditSchema,
});
export type StandardizationApplyResult = z.infer<
  typeof StandardizationApplyResultSchema
>;

/** 规范化回滚结果 */
export const StandardizationRollbackResultSchema = z.object({
  runId: z.string().min(1),
  restoredFiles: z.array(z.string()),
  movedBackFiles: z.array(
    z.object({
      from: z.string().min(1),
      to: z.string().min(1),
    }),
  ),
  removedCreatedFiles: z.array(z.string()),
  warnings: z.array(z.string()),
  audit: ProjectStructureAuditSchema,
});
export type StandardizationRollbackResult = z.infer<
  typeof StandardizationRollbackResultSchema
>;

/** Windows 虚拟磁盘根路径（此电脑视图） */
export const WINDOWS_DRIVES_VIRTUAL_ROOT = "__gs_drives__";

/** 工作区目录浏览条目类型 */
export const WorkspaceDirEntryKindSchema = z.enum(["directory", "drive"]);
export type WorkspaceDirEntryKind = z.infer<typeof WorkspaceDirEntryKindSchema>;

/** Windows 逻辑驱动器元信息 */
export const WorkspaceDriveInfoSchema = z.object({
  letter: z.string().regex(/^[A-Z]$/),
  path: z.string().min(1),
  label: z.string().min(1),
});
export type WorkspaceDriveInfo = z.infer<typeof WorkspaceDriveInfoSchema>;

/** 工作区目录浏览条目 */
export const WorkspaceDirEntrySchema = z.object({
  name: z.string().min(1),
  path: z.string().min(1),
  kind: WorkspaceDirEntryKindSchema.optional(),
  isGitRepo: z.boolean(),
  hasGamestudioDir: z.boolean(),
  detectedEngine: ProjectEngineTypeSchema,
  readable: z.boolean().default(true),
});
export type WorkspaceDirEntry = z.infer<typeof WorkspaceDirEntrySchema>;

/** 常用工作区快捷入口 */
export const WorkspaceQuickRootKindSchema = z.enum([
  "default_games",
  "existing_projects",
  "home",
  "common",
  "volume",
  "drive",
]);
export type WorkspaceQuickRootKind = z.infer<
  typeof WorkspaceQuickRootKindSchema
>;

export const WorkspaceQuickRootSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  path: z.string().min(1),
  kind: WorkspaceQuickRootKindSchema,
});
export type WorkspaceQuickRoot = z.infer<typeof WorkspaceQuickRootSchema>;

/** GET /api/filesystem/directories 响应体 */
export const BrowseWorkspaceDirsResponseSchema = z.object({
  currentPath: z.string().min(1),
  parentPath: z.string().nullable(),
  isVirtualRoot: z.boolean().optional(),
  platform: z.enum(["win32", "darwin", "linux"]).or(z.string().min(1)).optional(),
  drives: z.array(WorkspaceDriveInfoSchema).optional(),
  defaultNewProjectParentDir: z.string().min(1),
  quickRoots: z.array(WorkspaceQuickRootSchema),
  entries: z.array(WorkspaceDirEntrySchema),
  truncated: z.boolean(),
});
export type BrowseWorkspaceDirsResponse = z.infer<
  typeof BrowseWorkspaceDirsResponseSchema
>;

/** POST /api/filesystem/directories 请求体 */
export const CreateWorkspaceDirBodySchema = z.object({
  parentPath: z.string().trim().min(1),
  name: z.string().trim().min(1).max(120),
});
export type CreateWorkspaceDirBody = z.infer<
  typeof CreateWorkspaceDirBodySchema
>;

/** PATCH /api/projects/:id/workspace 请求体 */
export const BindProjectWorkspaceBodySchema = z.object({
  localPath: z.string().trim().min(1),
  standardize: z.boolean().default(true),
  standardizationMode: StandardizationModeSchema.default("non_destructive"),
});
export type BindProjectWorkspaceBody = z.infer<
  typeof BindProjectWorkspaceBodySchema
>;
