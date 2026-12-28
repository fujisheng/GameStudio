import { z } from "zod";

/** 矩阵核心展示列（默认 6 列，保持清爽不拥挤） */
export const MATRIX_CORE_CAPABILITIES = [
  "text",
  "reasoning",
  "coding",
  "vision",
  "image_generation",
  "video_generation",
] as const;
export const MatrixCoreCapabilitySchema = z.enum(MATRIX_CORE_CAPABILITIES);
export type MatrixCoreCapability = z.infer<typeof MatrixCoreCapabilitySchema>;

/** 隐藏技术元数据能力（不占默认矩阵列，自动推断并支持行 ⋯ 菜单微调） */
export const HIDDEN_META_CAPABILITIES = [
  "tool_calling",
  "long_context",
  "fast_low_cost",
] as const;
export const HiddenMetaCapabilitySchema = z.enum(HIDDEN_META_CAPABILITIES);
export type HiddenMetaCapability = z.infer<typeof HiddenMetaCapabilitySchema>;

/** 内置受控模型能力词表 */
export const BuiltinModelCapabilitySchema = z.enum([
  "text",
  "reasoning",
  "coding",
  "vision",
  "image_generation",
  "video_generation",
  "tool_calling",
  "long_context",
  "fast_low_cost",
]);
export type BuiltinModelCapability = z.infer<typeof BuiltinModelCapabilitySchema>;

export const BUILTIN_MODEL_CAPABILITIES: ReadonlyArray<BuiltinModelCapability> = [
  "text",
  "reasoning",
  "coding",
  "vision",
  "image_generation",
  "video_generation",
  "tool_calling",
  "long_context",
  "fast_low_cost",
];

/** 模型自定义矩阵列前缀正则（支持 Unicode 字母/数字/下划线/连字符） */
export const CUSTOM_CAPABILITY_RE = /^custom:[\p{L}\p{N}_-]{1,40}$/u;
/** 模型能力 ID（支持 custom:<name> 与 ext:<pluginId>:<cap> 扩展前缀） */
export const EXT_CAPABILITY_RE = /^ext:[a-z0-9._-]+:[a-z0-9._-]+$/i;
export const ModelCapabilityIdSchema = z.union([
  BuiltinModelCapabilitySchema,
  z.string().trim().regex(CUSTOM_CAPABILITY_RE).max(80),
  z.string().trim().regex(EXT_CAPABILITY_RE).max(80),
]) as z.ZodType<ModelCapabilityId>;
export type ModelCapabilityId =
  | BuiltinModelCapability
  | `custom:${string}`
  | `ext:${string}`;

export const CapabilityTagIdSchema = ModelCapabilityIdSchema;
export type CapabilityTagId = ModelCapabilityId;

/** 探测出的模型能力 ID（单一权威定义，供 scheduling-routing 与 capability-dispatch 共同复用） */
export const ProbedModelCapabilitySchema = ModelCapabilityIdSchema;

/** CLI / 执行器级受控能力词表 */
export const ProviderCapabilityIdSchema = z.enum([
  "acp_image_input",
  "workspace_edit",
  "mcp_tools",
  "effort_control",
  "in_session_switch",
  "native_image_gen",
  "native_video_gen",
  "multi_pool_quota",
]);
export type ProviderCapabilityId = z.infer<typeof ProviderCapabilityIdSchema>;

export const PROVIDER_CAPABILITY_IDS: ReadonlyArray<ProviderCapabilityId> = [
  "acp_image_input",
  "workspace_edit",
  "mcp_tools",
  "effort_control",
  "in_session_switch",
  "native_image_gen",
  "native_video_gen",
  "multi_pool_quota",
];
