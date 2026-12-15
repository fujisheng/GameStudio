import { z } from "zod";

/** 项目 Wiki 文档领域分类 */
export const KnowledgeCategorySchema = z.enum([
  "design",
  "tech",
  "art",
  "qa",
  "general",
]);
export type KnowledgeCategory = z.infer<typeof KnowledgeCategorySchema>;

/** 项目 Wiki 文档核心类型（区分可入 Wiki 的固化资产与应进任务报告的过程产物） */
export const KnowledgeDocTypeSchema = z.enum([
  "gdd",
  "decision",
  "architecture",
  "design_system",
  "baseline",
  "reference",
  "task_report",
  "process_artifact",
]);
export type KnowledgeDocType = z.infer<typeof KnowledgeDocTypeSchema>;

/** Wiki 准入判定结果 */
export const KnowledgeAdmissionStatusSchema = z.enum(["admitted", "excluded"]);
export type KnowledgeAdmissionStatus = z.infer<
  typeof KnowledgeAdmissionStatusSchema
>;

/** GET /knowledge 准入范围过滤 */
export const KnowledgeAdmissionScopeSchema = z.enum([
  "admitted",
  "all",
  "excluded",
]);
export type KnowledgeAdmissionScope = z.infer<
  typeof KnowledgeAdmissionScopeSchema
>;

/** 被 Wiki 准入边界拦截的原因分类 */
export const KnowledgeExclusionReasonSchema = z.enum([
  "excluded_directory",
  "task_report_pattern",
  "process_artifact_pattern",
  "explicit_frontmatter",
  "non_core_asset",
  "legacy_unstandardized",
]);
export type KnowledgeExclusionReason = z.infer<
  typeof KnowledgeExclusionReasonSchema
>;

/** 项目 Wiki 文件类型 */
export const KnowledgeFileKindSchema = z.enum([
  "markdown",
  "json",
  "text",
  "image",
  "video",
  "audio",
]);
export type KnowledgeFileKind = z.infer<typeof KnowledgeFileKindSchema>;

/** 项目 Wiki 文档生命周期状态 */
export const KnowledgeDocStatusSchema = z.enum([
  "canonical",
  "draft",
  "superseded",
  "archived",
]);
export type KnowledgeDocStatus = z.infer<typeof KnowledgeDocStatusSchema>;

/** 项目 Wiki 目录来源分组 */
export const KnowledgeSourceGroupSchema = z.enum([
  "ledger",
  "docs",
  "superpowers",
  "root",
]);
export type KnowledgeSourceGroup = z.infer<typeof KnowledgeSourceGroupSchema>;

/** 项目 Wiki 文档排序方式 */
export const KnowledgeSortBySchema = z.enum([
  "recommended",
  "updated_desc",
  "updated_asc",
  "title_asc",
  "path_asc",
]);
export type KnowledgeSortBy = z.infer<typeof KnowledgeSortBySchema>;

/** GET /api/projects/:projectId/knowledge 兼容可选筛选查询参数 */
export const GetProjectKnowledgeQuerySchema = z.object({
  category: z.union([KnowledgeCategorySchema, z.literal("all")]).optional(),
  status: z
    .union([
      KnowledgeDocStatusSchema,
      z.literal("all"),
      z.literal("active"),
      z.literal("historical"),
    ])
    .optional(),
  kind: z.union([KnowledgeFileKindSchema, z.literal("all")]).optional(),
  source: z.union([KnowledgeSourceGroupSchema, z.literal("all")]).optional(),
  admission: KnowledgeAdmissionScopeSchema.optional(),
  docType: z.union([KnowledgeDocTypeSchema, z.literal("all")]).optional(),
  sort: KnowledgeSortBySchema.optional(),
  q: z.string().trim().max(200).optional(),
  includeArchived: z
    .union([z.boolean(), z.enum(["true", "false", "1", "0"])])
    .optional(),
});
export type GetProjectKnowledgeQuery = z.infer<
  typeof GetProjectKnowledgeQuerySchema
>;

/** POST /api/projects/:projectId/knowledge/file 新建/保存 Wiki 文档请求体 */
export const SaveKnowledgeFileSchema = z.object({
  category: KnowledgeCategorySchema,
  fileName: z.string().trim().min(1).max(160),
  content: z.string().max(600_000),
  docType: KnowledgeDocTypeSchema.optional(),
});
export type SaveKnowledgeFileInput = z.infer<typeof SaveKnowledgeFileSchema>;

/** PATCH /api/projects/:projectId/knowledge/status 变更 Wiki 文档生命周期请求体 */
export const UpdateKnowledgeStatusSchema = z.object({
  path: z.string().trim().min(1).max(300),
  status: KnowledgeDocStatusSchema,
  supersededBy: z.string().trim().max(300).optional(),
});
export type UpdateKnowledgeStatusInput = z.infer<
  typeof UpdateKnowledgeStatusSchema
>;

/** PATCH /api/projects/:projectId/knowledge/admission 显式提权纳入或移出 Wiki */
export const UpdateKnowledgeAdmissionSchema = z.object({
  path: z.string().trim().min(1).max(300),
  admitted: z.boolean(),
  docType: KnowledgeDocTypeSchema.optional(),
});
export type UpdateKnowledgeAdmissionInput = z.infer<
  typeof UpdateKnowledgeAdmissionSchema
>;

/** GET /api/projects/:projectId/knowledge/raw 查询参数校验 */
export const GetKnowledgeRawQuerySchema = z
  .object({
    path: z.string().trim().max(500).optional(),
    download: z.enum(["0", "1", "true", "false"]).optional(),
    sessionToken: z.string().optional(),
  })
  .passthrough();
export type GetKnowledgeRawQuery = z.infer<typeof GetKnowledgeRawQuerySchema>;

/** Markdown 富文本插件功能分类 */
export const MarkdownPluginCategorySchema = z.enum([
  "diagram",
  "code",
  "media",
  "math",
  "callout",
  "link",
]);
export type MarkdownPluginCategory = z.infer<
  typeof MarkdownPluginCategorySchema
>;

/** Markdown 富文本插件元数据清单 */
export const MarkdownPluginMetadataSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(
      /^[a-z0-9][a-z0-9._-]{1,63}$/,
      "Plugin id must be 2-64 lowercase alphanumeric/._- characters",
    ),
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(240),
  version: z.string().trim().min(1).max(32).optional().default("1.0.0"),
  category: MarkdownPluginCategorySchema,
  priority: z.number().int().min(-1000).max(1000).optional(),
  defaultEnabled: z.boolean().optional(),
  builtin: z.boolean().optional(),
});
export type MarkdownPluginMetadata = z.infer<
  typeof MarkdownPluginMetadataSchema
>;

/** Markdown 富文本插件运行时状态 */
export const MarkdownPluginStateSchema = z.object({
  id: z.string().trim().min(1),
  enabled: z.boolean(),
  status: z.enum(["active", "disabled", "error"]),
  lastError: z.string().optional(),
});
export type MarkdownPluginState = z.infer<typeof MarkdownPluginStateSchema>;
