import { z } from "zod";
import {
  classifySchedulingTaskType,
  normalizeCanonicalModelId,
  parseModelDisplayMeta,
  type DiscoveredModelEffortOption,
  type DiscoveredProviderModel,
  type ModelCapabilityTier,
  type ModelFallbackPolicy,
  type ModelFallbackTarget,
  type SchedulingTaskType,
  type TaskTypeRoutingRule,
} from "./scheduling-routing.js";

/** 内置受控模型能力词表 */
export const BuiltinModelCapabilitySchema = z.enum([
  "text",
  "reasoning",
  "coding",
  "vision",
  "image_generation",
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
  "tool_calling",
  "long_context",
  "fast_low_cost",
];

/** 模型能力 ID（支持 ext:<pluginId>:<cap> 扩展前缀） */
export const EXT_CAPABILITY_RE = /^ext:[a-z0-9._-]+:[a-z0-9._-]+$/i;
export const ModelCapabilityIdSchema = z.union([
  BuiltinModelCapabilitySchema,
  z.string().trim().regex(EXT_CAPABILITY_RE).max(80),
]) as z.ZodType<ModelCapabilityId>;
export type ModelCapabilityId = BuiltinModelCapability | `ext:${string}`;

/** CLI / 执行器级受控能力词表 */
export const ProviderCapabilityIdSchema = z.enum([
  "acp_image_input",
  "workspace_edit",
  "mcp_tools",
  "effort_control",
  "in_session_switch",
  "native_image_gen",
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
  "multi_pool_quota",
];

/** 统一模型档位（取代旧 T3/T2/T1 模糊命名） */
export const ModelTierSchema = z.enum(["high", "medium", "low", "free"]);
export type ModelTier = z.infer<typeof ModelTierSchema>;

export const NonFreeModelTierSchema = z.enum(["high", "medium", "low"]);
export type NonFreeModelTier = z.infer<typeof NonFreeModelTierSchema>;

/** 任务难度等级 */
export const TaskDifficultySchema = z.enum(["low", "medium", "high"]);
export type TaskDifficulty = z.infer<typeof TaskDifficultySchema>;

/** 一键调度策略预设 */
export const DispatchPresetSchema = z.enum([
  "balanced",
  "quality",
  "economy",
  "custom",
]);
export type DispatchPreset = z.infer<typeof DispatchPresetSchema>;

/** 8 类面向用户行为的任务活动 ID（取代面向用户的 7 个研发岗位） */
export const DispatchActivityIdSchema = z.enum([
  "dispatch_coordinate",
  "explore_decide",
  "code_build",
  "ui_visual",
  "verify_review",
  "merge_resolve",
  "image_create",
  "quick_assist",
]);
export type DispatchActivityId = z.infer<typeof DispatchActivityIdSchema>;

export const DISPATCH_ACTIVITY_IDS: ReadonlyArray<DispatchActivityId> = [
  "dispatch_coordinate",
  "explore_decide",
  "code_build",
  "ui_visual",
  "verify_review",
  "merge_resolve",
  "image_create",
  "quick_assist",
];

/** 5 条核心能力档位有序梯队键（首选即回退） */
export const CapabilityPoolKeySchema = z.enum([
  "reasoning:high",
  "coding:medium",
  "text:low",
  "vision:any",
  "image_generation:any",
]);
export type CapabilityPoolKey = z.infer<typeof CapabilityPoolKeySchema>;

export const CAPABILITY_POOL_KEYS: ReadonlyArray<CapabilityPoolKey> = [
  "reasoning:high",
  "coding:medium",
  "text:low",
  "vision:any",
  "image_generation:any",
];

/** 内部沙箱角色引用（仅作安全隔离，不暴露为岗位） */
export type InternalSandboxRoleRef =
  | "coordinator"
  | "global_coordinator"
  | "explorer"
  | "worker"
  | "integrator"
  | "peer";

export interface DispatchActivityProfile {
  id: DispatchActivityId;
  label: string;
  description: string;
  requiredCapabilities: ReadonlyArray<ModelCapabilityId>;
  preferredCapabilities: ReadonlyArray<ModelCapabilityId>;
  requiredCliCapabilities: ReadonlyArray<ProviderCapabilityId>;
  preferredCliCapabilities: ReadonlyArray<ProviderCapabilityId>;
  defaultDifficulty: TaskDifficulty;
  primaryPool: CapabilityPoolKey;
  sandboxRole: InternalSandboxRoleRef;
}

export const DISPATCH_ACTIVITY_PROFILES: Readonly<
  Record<DispatchActivityId, DispatchActivityProfile>
> = {
  dispatch_coordinate: {
    id: "dispatch_coordinate",
    label: "指令统筹与调度",
    description: "受理制作人消息、拆分与编排后台任务，仅调度不直接修改工作区",
    requiredCapabilities: ["text", "tool_calling"],
    preferredCapabilities: ["fast_low_cost"],
    requiredCliCapabilities: ["mcp_tools"],
    preferredCliCapabilities: [],
    defaultDifficulty: "medium",
    primaryPool: "coding:medium",
    sandboxRole: "coordinator",
  },
  explore_decide: {
    id: "explore_decide",
    label: "方案探索与决策",
    description: "只读调研、架构权衡、系统策划与技术路线探索",
    requiredCapabilities: ["reasoning"],
    preferredCapabilities: ["long_context", "vision"],
    requiredCliCapabilities: ["mcp_tools"],
    preferredCliCapabilities: [],
    defaultDifficulty: "high",
    primaryPool: "reasoning:high",
    sandboxRole: "explorer",
  },
  code_build: {
    id: "code_build",
    label: "代码实现与重构",
    description: "多文件编码、接口实现、重构、测试编写与脚本工具",
    requiredCapabilities: ["coding", "tool_calling"],
    preferredCapabilities: ["reasoning"],
    requiredCliCapabilities: ["workspace_edit", "mcp_tools"],
    preferredCliCapabilities: [],
    defaultDifficulty: "medium",
    primaryPool: "coding:medium",
    sandboxRole: "worker",
  },
  ui_visual: {
    id: "ui_visual",
    label: "界面与视觉实现",
    description: "页面组件、HUD 布局、交互打磨、截图还原与视觉检查",
    requiredCapabilities: ["coding", "vision", "tool_calling"],
    preferredCapabilities: [],
    requiredCliCapabilities: ["workspace_edit", "mcp_tools"],
    preferredCliCapabilities: ["acp_image_input"],
    defaultDifficulty: "medium",
    primaryPool: "vision:any",
    sandboxRole: "worker",
  },
  verify_review: {
    id: "verify_review",
    label: "验证、排错与盲审",
    description: "独立只读盲审、复杂根因排查、质量审计与专家会诊",
    requiredCapabilities: ["reasoning", "coding"],
    preferredCapabilities: ["vision", "tool_calling"],
    requiredCliCapabilities: ["mcp_tools"],
    preferredCliCapabilities: [],
    defaultDifficulty: "medium",
    primaryPool: "reasoning:high",
    sandboxRole: "peer",
  },
  merge_resolve: {
    id: "merge_resolve",
    label: "冲突消解与合入集成",
    description: "Git 合并冲突消解、门禁修复与主干合入验证",
    requiredCapabilities: ["coding", "reasoning", "tool_calling"],
    preferredCapabilities: ["long_context"],
    requiredCliCapabilities: ["workspace_edit", "mcp_tools"],
    preferredCliCapabilities: [],
    defaultDifficulty: "medium",
    primaryPool: "coding:medium",
    sandboxRole: "integrator",
  },
  image_create: {
    id: "image_create",
    label: "图像与视觉资产生成",
    description: "原生生图模型或 CLI/MCP 生图工具输出原画、图标、贴图素材",
    requiredCapabilities: ["image_generation"],
    preferredCapabilities: ["vision"],
    requiredCliCapabilities: ["mcp_tools"],
    preferredCliCapabilities: ["native_image_gen"],
    defaultDifficulty: "medium",
    primaryPool: "image_generation:any",
    sandboxRole: "worker",
  },
  quick_assist: {
    id: "quick_assist",
    label: "文档梳理与快速问答",
    description: "Wiki 文档整理、摘要润色、进度汇总与轻量辅助任务",
    requiredCapabilities: ["text"],
    preferredCapabilities: ["fast_low_cost"],
    requiredCliCapabilities: ["mcp_tools"],
    preferredCliCapabilities: [],
    defaultDifficulty: "low",
    primaryPool: "text:low",
    sandboxRole: "worker",
  },
};

export const LEGACY_TASK_TYPE_TO_ACTIVITY: Readonly<
  Record<SchedulingTaskType, DispatchActivityId>
> = {
  design: "explore_decide",
  coding: "code_build",
  frontend_ui: "ui_visual",
  art_audio: "image_create",
  qa_verify: "verify_review",
  docs_ops: "quick_assist",
  integration: "merge_resolve",
};

export const ACTIVITY_TO_LEGACY_TASK_TYPES: Readonly<
  Record<DispatchActivityId, ReadonlyArray<SchedulingTaskType>>
> = {
  dispatch_coordinate: ["design"],
  explore_decide: ["design"],
  code_build: ["coding"],
  ui_visual: ["frontend_ui"],
  verify_review: ["qa_verify"],
  merge_resolve: ["integration"],
  image_create: ["art_audio"],
  quick_assist: ["docs_ops"],
};

export function legacyTaskTypeToActivity(
  taskType: SchedulingTaskType | null | undefined,
): DispatchActivityId {
  if (!taskType) return "code_build";
  return LEGACY_TASK_TYPE_TO_ACTIVITY[taskType] ?? "code_build";
}

export function activityToLegacyTaskType(
  activity: DispatchActivityId | null | undefined,
): SchedulingTaskType {
  if (!activity) return "coding";
  return ACTIVITY_TO_LEGACY_TASK_TYPES[activity]?.[0] ?? "coding";
}

const PRESET_DIFFICULTY_MAP: Readonly<
  Record<Exclude<DispatchPreset, "custom">, Record<DispatchActivityId, TaskDifficulty>>
> = {
  balanced: {
    dispatch_coordinate: "medium",
    explore_decide: "high",
    code_build: "medium",
    ui_visual: "medium",
    verify_review: "medium",
    merge_resolve: "medium",
    image_create: "medium",
    quick_assist: "low",
  },
  quality: {
    dispatch_coordinate: "medium",
    explore_decide: "high",
    code_build: "high",
    ui_visual: "high",
    verify_review: "high",
    merge_resolve: "high",
    image_create: "medium",
    quick_assist: "low",
  },
  economy: {
    dispatch_coordinate: "low",
    explore_decide: "high",
    code_build: "medium",
    ui_visual: "medium",
    verify_review: "medium",
    merge_resolve: "medium",
    image_create: "medium",
    quick_assist: "low",
  },
};

export function getPresetDefaultDifficulty(
  activity: DispatchActivityId,
  preset: DispatchPreset = "balanced",
): TaskDifficulty {
  const key = preset === "custom" ? "balanced" : preset;
  return PRESET_DIFFICULTY_MAP[key][activity];
}

export function modelTierRank(tier: ModelTier): number {
  switch (tier) {
    case "free":
      return 0;
    case "low":
      return 1;
    case "medium":
      return 2;
    case "high":
      return 3;
  }
}

export function compareModelTiers(a: ModelTier, b: ModelTier): number {
  return modelTierRank(a) - modelTierRank(b);
}

export function legacyTierToModelTier(tier: ModelCapabilityTier): ModelTier {
  switch (tier) {
    case "t3":
      return "high";
    case "t2":
      return "medium";
    case "t1":
      return "low";
    case "free":
      return "free";
  }
}

export function modelTierToLegacyTier(tier: ModelTier): "t1" | "t2" | "t3" {
  switch (tier) {
    case "high":
      return "t3";
    case "medium":
      return "t2";
    case "low":
    case "free":
      return "t1";
  }
}

/** 根据显式活动、兼容 taskType 或文本信号确定性识别任务活动 */
export function classifyDispatchActivity(input: {
  explicitActivity?: string | null;
  explicitTaskType?: string | null;
  roleLabel?: string | null;
  title?: string | null;
  mandate?: string | null;
  hasImages?: boolean;
}): DispatchActivityId {
  const explicitAct = input.explicitActivity?.trim();
  if (explicitAct) {
    const parsed = DispatchActivityIdSchema.safeParse(explicitAct);
    if (parsed.success) {
      return parsed.data;
    }
  }

  const combined = `${input.roleLabel ?? ""} ${input.title ?? ""} ${(input.mandate ?? "").slice(0, 400)}`;
  const isPureCodeShaderAudio =
    /\b(shader|hlsl|glsl|slang|sfx|bgm|audio|sound|music|webgl|canvas|css)\b|着色器|溶解|音效|音频|音乐|骨骼|粒子代码/i.test(
      combined,
    );
  const isExplicitImageGen =
    /生图|生成.{0,12}(?:原画|图标|图片|贴图|立绘|概念图|海报|插画|sprite|icon|texture)|image[_\s-]?gen|generate.{0,16}(?:image|sprite|icon|illustration|concept\s*art|texture)/i.test(
      combined,
    );

  if (isExplicitImageGen && !isPureCodeShaderAudio) {
    return "image_create";
  }

  const legacyType = classifySchedulingTaskType({
    explicitTaskType: input.explicitTaskType,
    roleLabel: input.roleLabel,
    title: input.title,
    mandate: input.mandate,
  });

  if (legacyType === "art_audio") {
    return isPureCodeShaderAudio || !isExplicitImageGen ? "code_build" : "image_create";
  }

  return LEGACY_TASK_TYPE_TO_ACTIVITY[legacyType];
}

export interface BuiltinModelProfile {
  defaultTier: ModelTier;
  capabilities: ModelCapabilityId[];
  capabilityTiers?: Partial<Record<ModelCapabilityId, ModelTier>>;
  contextWindowK: number | null;
}

interface BuiltinModelFamilyRule {
  match: RegExp;
  defaultTier: ModelTier;
  capabilities: ModelCapabilityId[];
  capabilityTiers?: Partial<Record<ModelCapabilityId, ModelTier>>;
  contextWindowK: number | null;
}

const BUILTIN_MODEL_FAMILY_RULES: ReadonlyArray<BuiltinModelFamilyRule> = [
  // 1. Free / rate-limited tiers always match first
  {
    match: /(?:^|[-_/:])free(?:$|[-_/:])|\bbig-pickle\b/i,
    defaultTier: "free",
    capabilities: ["text", "coding", "tool_calling", "fast_low_cost"],
    contextWindowK: 128,
  },
  // 2. Native image generation models (hybrid gemini-*-image includes text)
  {
    match: /gemini.*[-_.]image/i,
    defaultTier: "medium",
    capabilities: ["text", "vision", "image_generation"],
    contextWindowK: 128,
  },
  {
    match: /(?:gpt-image|dall-e|imagen|flux|sdxl|ideogram|midjourney|wanx|cogview|qwen[-_.]?image|seedream|recraft)/i,
    defaultTier: "medium",
    capabilities: ["image_generation", "vision"],
    contextWindowK: null,
  },
  // 3. Gemini family
  {
    match: /gemini.*(?:flash-lite|flash|hydrogen|lite)/i,
    defaultTier: "low",
    capabilities: ["text", "coding", "vision", "tool_calling", "long_context", "fast_low_cost"],
    contextWindowK: 1000,
  },
  {
    match: /gemini.*(?:neon|carbon|ultra|\bpro\b)/i,
    defaultTier: "high",
    capabilities: ["text", "reasoning", "coding", "vision", "tool_calling", "long_context"],
    contextWindowK: 1000,
  },
  {
    match: /\bgemini\b/i,
    defaultTier: "medium",
    capabilities: ["text", "coding", "vision", "tool_calling", "long_context"],
    contextWindowK: 1000,
  },
  // 4. Claude family
  {
    match: /claude.*haiku/i,
    defaultTier: "low",
    capabilities: ["text", "coding", "vision", "tool_calling", "fast_low_cost"],
    contextWindowK: 200,
  },
  {
    match: /claude.*(?:opus|sonnet-5|4\.5-sonnet|sonnet-4\.5)/i,
    defaultTier: "high",
    capabilities: ["text", "reasoning", "coding", "vision", "tool_calling", "long_context"],
    contextWindowK: 200,
  },
  {
    match: /claude.*sonnet|\bclaude\b/i,
    defaultTier: "medium",
    capabilities: ["text", "reasoning", "coding", "vision", "tool_calling", "long_context"],
    contextWindowK: 200,
  },
  // 5. OpenAI GPT / o-series / Codex family
  {
    match: /(?:gpt-5.*codex|\bcodex\b)/i,
    defaultTier: "high",
    capabilities: ["text", "reasoning", "coding", "vision", "tool_calling", "long_context"],
    capabilityTiers: { coding: "high", reasoning: "high" },
    contextWindowK: 200,
  },
  {
    match: /\bo[34]-mini\b/i,
    defaultTier: "low",
    capabilities: ["text", "reasoning", "coding", "vision", "tool_calling", "fast_low_cost"],
    contextWindowK: 200,
  },
  {
    match: /(?:gpt-.*(?:mini|nano)|\bmini\b|\bnano\b)/i,
    defaultTier: "low",
    capabilities: ["text", "coding", "vision", "tool_calling", "fast_low_cost"],
    contextWindowK: 128,
  },
  {
    match: /(?:gpt-5|\bo3\b|\bo1\b|\bo4\b)/i,
    defaultTier: "high",
    capabilities: ["text", "reasoning", "coding", "vision", "tool_calling", "long_context"],
    contextWindowK: 200,
  },
  {
    match: /(?:gpt-4o|gpt-4\.1)/i,
    defaultTier: "medium",
    capabilities: ["text", "coding", "vision", "tool_calling", "long_context"],
    contextWindowK: 128,
  },
  // 6. DeepSeek family (text/reasoning/coding — no vision)
  {
    match: /(?:deepseek[-_.]?(?:r1|reasoner)|\br1\b)/i,
    defaultTier: "high",
    capabilities: ["text", "reasoning", "coding", "tool_calling"],
    contextWindowK: 128,
  },
  {
    match: /deepseek/i,
    defaultTier: "medium",
    capabilities: ["text", "coding", "tool_calling"],
    contextWindowK: 128,
  },
  // 7. Qwen family
  {
    match: /(?:qwen.*(?:vl|vision)|\bqvq\b)/i,
    defaultTier: "medium",
    capabilities: ["text", "coding", "vision", "tool_calling"],
    contextWindowK: 128,
  },
  {
    match: /(?:qwen.*(?:max|qwq)|\bqwq\b)/i,
    defaultTier: "high",
    capabilities: ["text", "reasoning", "coding", "tool_calling"],
    contextWindowK: 128,
  },
  {
    match: /qwen.*coder/i,
    defaultTier: "medium",
    capabilities: ["text", "coding", "tool_calling"],
    capabilityTiers: { coding: "high" },
    contextWindowK: 128,
  },
  {
    match: /qwen.*(?:flash|turbo|lite)/i,
    defaultTier: "low",
    capabilities: ["text", "coding", "tool_calling", "fast_low_cost"],
    contextWindowK: 128,
  },
  // 8. GLM family
  {
    match: /glm[-_.]?\d+(?:\.\d+)?v\b|glm.*vision/i,
    defaultTier: "medium",
    capabilities: ["text", "coding", "vision", "tool_calling"],
    contextWindowK: 128,
  },
  {
    match: /glm.*(?:flash|air|lite)/i,
    defaultTier: "low",
    capabilities: ["text", "coding", "tool_calling", "fast_low_cost"],
    contextWindowK: 128,
  },
  {
    match: /\bglm[-_.]?[45]/i,
    defaultTier: "medium",
    capabilities: ["text", "reasoning", "coding", "tool_calling"],
    contextWindowK: 128,
  },
  // 9. Kimi / Moonshot / MiniMax
  {
    match: /(?:kimi|moonshot).*(?:thinking|\bpro\b|max)/i,
    defaultTier: "high",
    capabilities: ["text", "reasoning", "coding", "tool_calling", "long_context"],
    contextWindowK: 200,
  },
  {
    match: /(?:kimi|moonshot)/i,
    defaultTier: "medium",
    capabilities: ["text", "coding", "tool_calling", "long_context"],
    contextWindowK: 200,
  },
  {
    match: /minimax/i,
    defaultTier: "medium",
    capabilities: ["text", "coding", "tool_calling"],
    contextWindowK: 128,
  },
  // 10. Generic keyword fallbacks (maintaining parity with legacy tier rules)
  {
    match: /(?:^|[-_.])(flash-lite|flash|haiku|mini|nano|small|lite|instant|hydrogen)(?:$|[-_.])/i,
    defaultTier: "low",
    capabilities: ["text", "coding", "tool_calling", "fast_low_cost"],
    contextWindowK: null,
  },
  {
    match: /(?:opus|ultra|max\b|\bpro\b|reasoner|thinking)/i,
    defaultTier: "high",
    capabilities: ["text", "reasoning", "coding", "tool_calling"],
    contextWindowK: null,
  },
];

/**
 * 基于结构化内置模型家族库推导默认能力与档位。
 * 未知/私有新模型遵循保守默认（Owner Default #4）：medium + [text, coding, tool_calling]（不含 vision / image_generation）。
 */
export function inferBuiltinModelProfile(
  modelId: string | null | undefined,
): BuiltinModelProfile {
  const full = (modelId ?? "").trim().toLowerCase();
  const slug = normalizeCanonicalModelId(modelId);
  if (!slug && !full) {
    return {
      defaultTier: "medium",
      capabilities: ["text", "coding", "tool_calling"],
      contextWindowK: null,
    };
  }

  for (const rule of BUILTIN_MODEL_FAMILY_RULES) {
    if (rule.match.test(full) || rule.match.test(slug)) {
      return {
        defaultTier: rule.defaultTier,
        capabilities: [...rule.capabilities],
        ...(rule.capabilityTiers ? { capabilityTiers: { ...rule.capabilityTiers } } : {}),
        contextWindowK: rule.contextWindowK,
      };
    }
  }

  return {
    defaultTier: "medium",
    capabilities: ["text", "coding", "tool_calling"],
    contextWindowK: null,
  };
}

/** 生成统一模型能力目录覆写键：`${providerId}::${modelId}` */
export function buildModelCatalogKey(providerId: string, modelId: string): string {
  return `${providerId.trim()}::${modelId.trim()}`;
}

export const ModelCatalogOverrideSchema = z.object({
  enabled: z.boolean().optional(),
  capabilities: z.array(ModelCapabilityIdSchema).max(20).optional(),
  defaultTier: ModelTierSchema.optional(),
  capabilityTiers: z
    .record(z.string().min(1).max(80), ModelTierSchema)
    .optional(),
  contextWindowK: z.number().int().min(1).max(10_000).nullable().optional(),
});
export type ModelCatalogOverride = z.infer<typeof ModelCatalogOverrideSchema>;

export const ModelCatalogOverridesSchema = z.record(
  z.string().trim().min(1).max(320),
  ModelCatalogOverrideSchema,
);
export type ModelCatalogOverrides = z.infer<typeof ModelCatalogOverridesSchema>;

export function normalizeModelCatalogOverrides(raw: unknown): ModelCatalogOverrides {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const out: ModelCatalogOverrides = {};
  for (const [rawKey, rawVal] of Object.entries(raw as Record<string, unknown>)) {
    const key = rawKey.trim();
    if (!key || !key.includes("::")) continue;
    const parsed = ModelCatalogOverrideSchema.safeParse(rawVal);
    if (!parsed.success) continue;
    const entry: ModelCatalogOverride = {};
    if (typeof parsed.data.enabled === "boolean") {
      entry.enabled = parsed.data.enabled;
    }
    if (parsed.data.capabilities) {
      entry.capabilities = Array.from(new Set(parsed.data.capabilities));
    }
    if (parsed.data.defaultTier) {
      entry.defaultTier = parsed.data.defaultTier;
    }
    if (parsed.data.capabilityTiers) {
      const cleanTiers: Record<string, ModelTier> = {};
      for (const [capKey, tierVal] of Object.entries(parsed.data.capabilityTiers)) {
        if (ModelCapabilityIdSchema.safeParse(capKey).success) {
          cleanTiers[capKey] = tierVal;
        }
      }
      if (Object.keys(cleanTiers).length > 0) {
        entry.capabilityTiers = cleanTiers;
      }
    }
    if (parsed.data.contextWindowK !== undefined) {
      entry.contextWindowK = parsed.data.contextWindowK;
    }
    if (Object.keys(entry).length > 0) {
      out[key] = entry;
    }
  }
  return out;
}

export const EffectiveVisionModeSchema = z.enum(["native", "file_fallback", "none"]);
export type EffectiveVisionMode = z.infer<typeof EffectiveVisionModeSchema>;

export const EffectiveImageGenModeSchema = z.enum(["native_model", "cli_tool", "none"]);
export type EffectiveImageGenMode = z.infer<typeof EffectiveImageGenModeSchema>;

/** 图像生成执行来源（原生生图模型 vs CLI/托管生图工具） */
export const ImageGenerationViaSchema = z.enum(["native_model", "cli_tool"]);
export type ImageGenerationVia = z.infer<typeof ImageGenerationViaSchema>;

/** 一等生图能力源分类 */
export const ImageGenSourceKindSchema = z.enum([
  "acp_builtin_tool",
  "plugin_mcp",
  "plugin_cli",
  "custom_provider",
]);
export type ImageGenSourceKind = z.infer<typeof ImageGenSourceKindSchema>;

/** 暴露给能力目录与调度模拟的生图能力源摘要 */
export const ImageGenSourceSummarySchema = z.object({
  id: z.string().trim().min(1).max(120),
  label: z.string().trim().min(1).max(160),
  kind: ImageGenSourceKindSchema,
  providerIds: z.array(z.string().trim().min(1).max(120)).optional(),
  available: z.boolean(),
  toolHint: z.string().trim().max(400).optional(),
});
export type ImageGenSourceSummary = z.infer<typeof ImageGenSourceSummarySchema>;

export interface EffectiveModelCatalogEntry {
  providerId: string;
  modelId: string;
  displayName: string;
  group: string | null;
  poolId: string;
  enabled: boolean;
  capabilities: ModelCapabilityId[];
  capabilitySource: "builtin" | "acp_probe" | "manual";
  defaultTier: ModelTier;
  capabilityTiers?: Partial<Record<ModelCapabilityId, ModelTier>>;
  tierSource: "builtin" | "manual";
  supportedEfforts: DiscoveredModelEffortOption[];
  defaultEffort: string | null;
  contextWindowK?: number | null;
  effectiveVision: EffectiveVisionMode;
  effectiveImageGen: EffectiveImageGenMode;
}

export const EffectiveModelCatalogEntrySchema = z.object({
  providerId: z.string().min(1),
  modelId: z.string().min(1),
  displayName: z.string().min(1),
  group: z.string().nullable(),
  poolId: z.string().min(1),
  enabled: z.boolean(),
  capabilities: z.array(ModelCapabilityIdSchema),
  capabilitySource: z.enum(["builtin", "acp_probe", "manual"]),
  defaultTier: ModelTierSchema,
  capabilityTiers: z.record(z.string(), ModelTierSchema).optional(),
  tierSource: z.enum(["builtin", "manual"]),
  supportedEfforts: z.array(
    z.object({ value: z.string(), name: z.string() }),
  ),
  defaultEffort: z.string().nullable(),
  contextWindowK: z.number().int().positive().nullable().optional(),
  effectiveVision: EffectiveVisionModeSchema,
  effectiveImageGen: EffectiveImageGenModeSchema,
});

/** 联合视觉能力判定：CLI 能力 ∩ 模型能力（区分原生传图与文件只读降级） */
export function evaluateJointVisionCapability(
  modelCaps: ReadonlyArray<ModelCapabilityId>,
  cliCaps: ReadonlyArray<ProviderCapabilityId>,
): EffectiveVisionMode {
  if (!modelCaps.includes("vision")) {
    return "none";
  }
  if (cliCaps.includes("acp_image_input")) {
    return "native";
  }
  if (cliCaps.includes("workspace_edit")) {
    return "file_fallback";
  }
  return "none";
}

/** 联合生图能力判定：原生生图模型 ∪ CLI 内置/托管生图工具 */
export function evaluateJointImageGenCapability(
  modelCaps: ReadonlyArray<ModelCapabilityId>,
  cliCaps: ReadonlyArray<ProviderCapabilityId>,
): EffectiveImageGenMode {
  if (modelCaps.includes("image_generation")) {
    return "native_model";
  }
  if (cliCaps.includes("native_image_gen")) {
    return "cli_tool";
  }
  return "none";
}

/** 获取模型在特定主能力下的有效档位（支持 capabilityTiers 微调覆写） */
export function getEffectiveModelTierForCapability(
  entry: Pick<EffectiveModelCatalogEntry, "defaultTier" | "capabilityTiers">,
  primaryCapability?: ModelCapabilityId | null,
): ModelTier {
  if (primaryCapability && entry.capabilityTiers?.[primaryCapability]) {
    return entry.capabilityTiers[primaryCapability]!;
  }
  return entry.defaultTier;
}

/** 三层优先级合并：builtin < acp_probe < manual override */
export function resolveEffectiveModelCatalogEntry(input: {
  providerId: string;
  model: DiscoveredProviderModel & {
    probedCapabilities?: ModelCapabilityId[];
    contextWindowK?: number | null;
  };
  poolId: string;
  cliCapabilities: ReadonlyArray<ProviderCapabilityId>;
  override?: ModelCatalogOverride | null;
}): EffectiveModelCatalogEntry {
  const builtin = inferBuiltinModelProfile(input.model.id);
  const override = input.override ?? null;
  const displayMeta = parseModelDisplayMeta(input.model.id, input.model.name);

  let capabilities: ModelCapabilityId[] = [...builtin.capabilities];
  let capabilitySource: "builtin" | "acp_probe" | "manual" = "builtin";

  if (
    Array.isArray(input.model.probedCapabilities) &&
    input.model.probedCapabilities.length > 0
  ) {
    capabilities = Array.from(
      new Set([...builtin.capabilities, ...input.model.probedCapabilities]),
    );
    capabilitySource = "acp_probe";
  }

  if (override?.capabilities && override.capabilities.length > 0) {
    capabilities = Array.from(new Set(override.capabilities));
    capabilitySource = "manual";
  }

  const defaultTier: ModelTier = override?.defaultTier ?? builtin.defaultTier;
  const tierSource: "builtin" | "manual" = override?.defaultTier
    ? "manual"
    : "builtin";

  const mergedCapabilityTiers: Partial<Record<ModelCapabilityId, ModelTier>> = {
    ...(builtin.capabilityTiers ?? {}),
    ...(override?.capabilityTiers ?? {}),
  };

  const contextWindowK =
    override?.contextWindowK !== undefined
      ? override.contextWindowK
      : input.model.contextWindowK !== undefined
        ? input.model.contextWindowK
        : builtin.contextWindowK;

  return {
    providerId: input.providerId,
    modelId: input.model.id,
    displayName: input.model.displayName ?? displayMeta.displayName ?? input.model.name,
    group: input.model.group ?? displayMeta.group ?? null,
    poolId: input.poolId || "default",
    enabled: override?.enabled !== false,
    capabilities,
    capabilitySource,
    defaultTier,
    ...(Object.keys(mergedCapabilityTiers).length > 0
      ? { capabilityTiers: mergedCapabilityTiers }
      : {}),
    tierSource,
    supportedEfforts: input.model.supportedEfforts ?? [],
    defaultEffort: input.model.defaultEffort ?? null,
    contextWindowK,
    effectiveVision: evaluateJointVisionCapability(
      capabilities,
      input.cliCapabilities,
    ),
    effectiveImageGen: evaluateJointImageGenCapability(
      capabilities,
      input.cliCapabilities,
    ),
  };
}

export const PoolCandidateTargetSchema = z.object({
  providerId: z.string().trim().min(1).max(120),
  modelId: z.string().trim().min(1).max(200),
  effort: z.string().trim().max(40).optional(),
});
export type PoolCandidateTarget = z.infer<typeof PoolCandidateTargetSchema>;

export const ActivityPreferredTargetSchema = z.object({
  providerId: z.string().trim().min(1).max(120),
  modelId: z.string().trim().max(200).default(""),
  effort: z.string().trim().max(40).optional(),
});
export type ActivityPreferredTarget = z.infer<typeof ActivityPreferredTargetSchema>;

export const CapabilityPoolsConfigSchema = z
  .object({
    "reasoning:high": z.array(PoolCandidateTargetSchema).max(8).optional(),
    "coding:medium": z.array(PoolCandidateTargetSchema).max(8).optional(),
    "text:low": z.array(PoolCandidateTargetSchema).max(8).optional(),
    "vision:any": z.array(PoolCandidateTargetSchema).max(8).optional(),
    "image_generation:any": z.array(PoolCandidateTargetSchema).max(8).optional(),
  })
  .strict();
export type CapabilityPoolsConfig = z.infer<typeof CapabilityPoolsConfigSchema>;
export type NormalizedCapabilityPoolsConfig = Record<
  CapabilityPoolKey,
  PoolCandidateTarget[]
>;

function sanitizePoolTargets(raw: unknown, maxItems = 8): PoolCandidateTarget[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: PoolCandidateTarget[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const providerId =
      typeof rec.providerId === "string" ? rec.providerId.trim().slice(0, 120) : "";
    const modelId =
      typeof rec.modelId === "string" ? rec.modelId.trim().slice(0, 200) : "";
    if (!providerId || !modelId) continue;
    const effort =
      typeof rec.effort === "string" ? rec.effort.trim().slice(0, 40) : "";
    const key = `${providerId}::${modelId}::${effort}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(effort ? { providerId, modelId, effort } : { providerId, modelId });
    if (out.length >= maxItems) break;
  }
  return out;
}

export function normalizeCapabilityPoolsConfig(
  raw: unknown,
): NormalizedCapabilityPoolsConfig {
  const source =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const result = {} as NormalizedCapabilityPoolsConfig;
  for (const key of CAPABILITY_POOL_KEYS) {
    result[key] = sanitizePoolTargets(source[key], 8);
  }
  return result;
}

export const ActivityRoutingRuleSchema = z.object({
  enabled: z.boolean().default(true),
  defaultDifficulty: TaskDifficultySchema.default("medium"),
  extraRequiredCapabilities: z.array(ModelCapabilityIdSchema).max(8).optional(),
  preferredTarget: ActivityPreferredTargetSchema.nullable().optional(),
  allowedProviders: z.array(z.string().trim().min(1).max(120)).max(16).optional(),
});
export type ActivityRoutingRule = z.infer<typeof ActivityRoutingRuleSchema>;

export const ActivityRoutingConfigSchema = z
  .object({
    dispatch_coordinate: ActivityRoutingRuleSchema.optional(),
    explore_decide: ActivityRoutingRuleSchema.optional(),
    code_build: ActivityRoutingRuleSchema.optional(),
    ui_visual: ActivityRoutingRuleSchema.optional(),
    verify_review: ActivityRoutingRuleSchema.optional(),
    merge_resolve: ActivityRoutingRuleSchema.optional(),
    image_create: ActivityRoutingRuleSchema.optional(),
    quick_assist: ActivityRoutingRuleSchema.optional(),
  })
  .strict();
export type ActivityRoutingConfig = z.infer<typeof ActivityRoutingConfigSchema>;
export type NormalizedActivityRoutingConfig = Record<
  DispatchActivityId,
  ActivityRoutingRule
>;

export function normalizeActivityRoutingConfig(
  raw: unknown,
  preset: DispatchPreset = "balanced",
): NormalizedActivityRoutingConfig {
  const source =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const result = {} as NormalizedActivityRoutingConfig;
  for (const activity of DISPATCH_ACTIVITY_IDS) {
    const entry = source[activity];
    const defaultDiff = getPresetDefaultDifficulty(activity, preset);
    if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      const obj = entry as Record<string, unknown>;
      const parsedDiff = TaskDifficultySchema.safeParse(obj.defaultDifficulty);
      const rule: ActivityRoutingRule = {
        enabled: obj.enabled !== false,
        defaultDifficulty: parsedDiff.success ? parsedDiff.data : defaultDiff,
      };
      if (Array.isArray(obj.extraRequiredCapabilities)) {
        const caps = Array.from(
          new Set(
            obj.extraRequiredCapabilities.filter((c): c is ModelCapabilityId =>
              ModelCapabilityIdSchema.safeParse(c).success,
            ),
          ),
        );
        if (caps.length > 0) rule.extraRequiredCapabilities = caps;
      }
      if (obj.preferredTarget && typeof obj.preferredTarget === "object") {
        const pt = obj.preferredTarget as Record<string, unknown>;
        const providerId =
          typeof pt.providerId === "string" ? pt.providerId.trim().slice(0, 120) : "";
        const modelId =
          typeof pt.modelId === "string" ? pt.modelId.trim().slice(0, 200) : "";
        const effort =
          typeof pt.effort === "string" ? pt.effort.trim().slice(0, 40) : "";
        if (providerId) {
          rule.preferredTarget = effort
            ? { providerId, modelId, effort }
            : { providerId, modelId };
        }
      } else if (obj.preferredTarget === null) {
        rule.preferredTarget = null;
      }
      if (Array.isArray(obj.allowedProviders)) {
        const provs = Array.from(
          new Set(
            obj.allowedProviders
              .filter((p): p is string => typeof p === "string")
              .map((p) => p.trim())
              .filter(Boolean),
          ),
        );
        if (provs.length > 0) rule.allowedProviders = provs;
      }
      result[activity] = rule;
    } else {
      result[activity] = {
        enabled: true,
        defaultDifficulty: defaultDiff,
      };
    }
  }
  return result;
}

export const DispatchSkipReasonSchema = z.enum([
  "provider_unavailable",
  "model_disabled",
  "pool_cooldown",
  "budget_exceeded",
  "visited_pool",
  "same_pool",
  "missing_model_capability",
  "missing_cli_capability",
  "free_tier_blocked",
  "below_tier_floor",
  "not_heterogeneous",
]);
export type DispatchSkipReason = z.infer<typeof DispatchSkipReasonSchema>;

export const DispatchSelectionSourceSchema = z.enum([
  "explicit_override",
  "same_cli_same_model_pool",
  "cross_cli_same_model",
  "activity_preferred",
  "capability_pool_ladder",
  "tier_upward_borrow",
  "auto_scored_catalog",
  "stopped_no_qualified",
]);
export type DispatchSelectionSource = z.infer<
  typeof DispatchSelectionSourceSchema
>;

export const DispatchDecisionRecordSchema = z.object({
  resolved: z.boolean(),
  selected: z
    .object({
      providerId: z.string().min(1),
      modelId: z.string(),
      effort: z.string().nullable(),
      effectiveTier: NonFreeModelTierSchema,
      poolKey: z.string().min(1),
      switchMode: z
        .enum(["same_cli_hot_switch", "same_cli_restart", "cross_cli_handoff"])
        .optional(),
      matchedCapabilities: z.array(ModelCapabilityIdSchema),
      viaImageTool: z.boolean().optional(),
      imageGenVia: ImageGenerationViaSchema.optional(),
      imageGenSource: z.string().trim().max(160).optional(),
    })
    .optional(),
  selectionSource: DispatchSelectionSourceSchema,
  reasonSummary: z.string().min(1),
  effectiveRequirement: z.object({
    activity: DispatchActivityIdSchema,
    difficulty: TaskDifficultySchema,
    minTier: NonFreeModelTierSchema,
    requiredCapabilities: z.array(ModelCapabilityIdSchema),
    requiredCliCapabilities: z.array(ProviderCapabilityIdSchema),
  }),
  fallbackPreview: z.array(
    z.object({
      providerId: z.string().min(1),
      modelId: z.string(),
      poolKey: z.string().min(1),
    }),
  ),
  skippedCandidates: z.array(
    z.object({
      providerId: z.string().min(1),
      modelId: z.string(),
      reason: DispatchSkipReasonSchema,
      detail: z.string(),
    }),
  ),
});
export type DispatchDecisionRecord = z.infer<
  typeof DispatchDecisionRecordSchema
>;

export const DispatchRequestPhaseSchema = z.enum([
  "initial",
  "retry_escalate",
  "quota_failover",
  "manual_handoff",
]);
export type DispatchRequestPhase = z.infer<typeof DispatchRequestPhaseSchema>;

export const DispatchRequestSchema = z.object({
  activity: DispatchActivityIdSchema,
  difficulty: TaskDifficultySchema.optional(),
  requiredCapabilities: z.array(ModelCapabilityIdSchema).max(16).optional(),
  preferredCapabilities: z.array(ModelCapabilityIdSchema).max(16).optional(),
  requiredCliCapabilities: z.array(ProviderCapabilityIdSchema).max(8).optional(),
  contextHints: z
    .object({
      hasImages: z.boolean().optional(),
      estimatedContextTokens: z.number().int().nonnegative().optional(),
      heterogeneousFrom: z
        .object({
          providerId: z.string().min(1),
          modelId: z.string().nullable(),
        })
        .optional(),
      explicitOverride: ActivityPreferredTargetSchema.nullable().optional(),
    })
    .optional(),
  phase: DispatchRequestPhaseSchema.default("initial"),
  currentTarget: z
    .object({
      providerId: z.string().min(1),
      modelId: z.string().nullable(),
      effort: z.string().nullable().optional(),
    })
    .optional(),
  visitedPools: z.array(z.string()).optional(),
  handoffCount: z.number().int().nonnegative().optional(),
  allowTextFallbackForImages: z.boolean().optional(),
  allowUpwardTierBorrow: z.boolean().optional(),
  allowFreeTier: z.boolean().optional(),
  strictExplicitOverride: z.boolean().optional(),
});

export interface DispatchRequest {
  activity: DispatchActivityId;
  difficulty?: TaskDifficulty;
  requiredCapabilities?: ModelCapabilityId[];
  preferredCapabilities?: ModelCapabilityId[];
  requiredCliCapabilities?: ProviderCapabilityId[];
  contextHints?: {
    hasImages?: boolean;
    estimatedContextTokens?: number;
    heterogeneousFrom?: { providerId: string; modelId: string | null };
    explicitOverride?: {
      providerId: string;
      modelId?: string;
      effort?: string;
    } | null;
  };
  phase: DispatchRequestPhase;
  currentTarget?: {
    providerId: string;
    modelId: string | null;
    effort?: string | null;
  };
  visitedPools?: ReadonlySet<string> | string[];
  handoffCount?: number;
  allowTextFallbackForImages?: boolean;
  allowUpwardTierBorrow?: boolean;
  allowFreeTier?: boolean;
  strictExplicitOverride?: boolean;
}

export interface V1DispatchSettingsLike {
  dispatcherAgent: string;
  dispatcherModel: string;
  dispatcherEffort?: string;
  workerAgent: string;
  workerModel: string;
  workerEffort?: string;
  tierT1Model?: string;
  tierT2Model?: string;
  tierT3Model?: string;
  taskRouting: Record<SchedulingTaskType, TaskTypeRoutingRule>;
  modelFallbackPolicy: Pick<ModelFallbackPolicy, "globalFallbacks">;
  availableProviders?: ReadonlyArray<{
    id: string;
    available: boolean;
    models?: ReadonlyArray<DiscoveredProviderModel>;
  }>;
}

function appendUniquePoolTarget(
  list: PoolCandidateTarget[],
  target: PoolCandidateTarget | null | undefined,
  maxItems = 8,
): void {
  if (!target || !target.providerId.trim() || !target.modelId.trim()) return;
  const providerId = target.providerId.trim();
  const modelId = target.modelId.trim();
  const effort = target.effort?.trim() || "";
  if (
    list.some(
      (item) =>
        item.providerId === providerId &&
        item.modelId === modelId &&
        (item.effort ?? "") === effort,
    )
  ) {
    return;
  }
  if (list.length >= maxItems) return;
  list.push(effort ? { providerId, modelId, effort } : { providerId, modelId });
}

function inferOwnerProviderForModel(
  modelId: string,
  fallbackProviderId: string,
  providers?: V1DispatchSettingsLike["availableProviders"],
): string {
  const clean = modelId.trim();
  if (!clean) return fallbackProviderId;
  if (providers && providers.length > 0) {
    const owner = providers.find(
      (p) =>
        p.available &&
        Array.isArray(p.models) &&
        p.models.some((m) => m.id === clean || m.id.toLowerCase() === clean.toLowerCase()),
    );
    if (owner) return owner.id;
  }
  if (clean.startsWith("opencode-go/") || clean.startsWith("google-ai-plan/") || clean.startsWith("opencode/")) {
    return "opencode2";
  }
  return fallbackProviderId;
}

function bucketFallbackIntoPools(
  pools: NormalizedCapabilityPoolsConfig,
  fb: ModelFallbackTarget,
): void {
  const profile = inferBuiltinModelProfile(fb.modelId);
  const target: PoolCandidateTarget = fb.effort?.trim()
    ? {
        providerId: fb.providerId.trim(),
        modelId: fb.modelId.trim(),
        effort: fb.effort.trim(),
      }
    : {
        providerId: fb.providerId.trim(),
        modelId: fb.modelId.trim(),
      };
  const effectiveTier = fb.tierOverride
    ? legacyTierToModelTier(fb.tierOverride)
    : profile.defaultTier;

  if (profile.capabilities.includes("image_generation")) {
    appendUniquePoolTarget(pools["image_generation:any"], target);
    return;
  }
  if (effectiveTier === "high") {
    appendUniquePoolTarget(pools["reasoning:high"], target);
  } else if (effectiveTier === "low") {
    appendUniquePoolTarget(pools["text:low"], target);
  } else {
    appendUniquePoolTarget(pools["coding:medium"], target);
  }
  if (profile.capabilities.includes("vision")) {
    appendUniquePoolTarget(pools["vision:any"], target);
  }
}

/**
 * 确定性、幂等将 v1 旧岗位路由配置映射为 v2 能力梯队与任务活动路由配置。
 * 严格遵循设计方案 §5.2 的 12 项迁移映射表。
 */
export function migrateV1ToV2DispatchConfig(
  v1: V1DispatchSettingsLike,
  preset: DispatchPreset = "balanced",
): {
  capabilityPools: NormalizedCapabilityPoolsConfig;
  activityRouting: NormalizedActivityRoutingConfig;
} {
  const capabilityPools = normalizeCapabilityPoolsConfig({});
  const activityRouting = normalizeActivityRoutingConfig({}, preset);
  const defaultWorkerProvider = v1.workerAgent.trim() || "antigravity";

  // 1. 隐藏 tierT3Model -> reasoning:high[0]
  const tierT3 = v1.tierT3Model?.trim() ?? "";
  if (tierT3) {
    appendUniquePoolTarget(capabilityPools["reasoning:high"], {
      providerId: inferOwnerProviderForModel(
        tierT3,
        v1.taskRouting.design?.providerId?.trim() || defaultWorkerProvider,
        v1.availableProviders,
      ),
      modelId: tierT3,
    });
  }

  // 2. workerAgent / Model / Effort -> coding:medium[0]
  const workerModel = v1.workerModel.trim();
  if (workerModel) {
    appendUniquePoolTarget(capabilityPools["coding:medium"], {
      providerId: defaultWorkerProvider,
      modelId: workerModel,
      ...(v1.workerEffort?.trim() ? { effort: v1.workerEffort.trim() } : {}),
    });
  }

  // 3. 隐藏 tierT1Model -> text:low[0]
  const tierT1 = v1.tierT1Model?.trim() ?? "";
  if (tierT1) {
    appendUniquePoolTarget(capabilityPools["text:low"], {
      providerId: inferOwnerProviderForModel(
        tierT1,
        defaultWorkerProvider,
        v1.availableProviders,
      ),
      modelId: tierT1,
    });
  }

  // 4. dispatcherAgent / Model / Effort -> dispatch_coordinate.preferredTarget
  const dispAgent = v1.dispatcherAgent.trim();
  if (dispAgent) {
    const dispEffort = v1.dispatcherEffort?.trim() || "";
    activityRouting.dispatch_coordinate.preferredTarget = {
      providerId: dispAgent,
      modelId: v1.dispatcherModel.trim(),
      ...(dispEffort ? { effort: dispEffort } : {}),
    };
  }

  // 5. 7 条旧 taskRouting -> 活动首选 + 对应能力梯队
  const applyLegacyRule = (
    taskType: SchedulingTaskType,
    activity: DispatchActivityId,
  ) => {
    const rule = v1.taskRouting[taskType];
    if (!rule) return;
    activityRouting[activity].enabled = rule.enabled !== false;
    if (rule.enabled !== false && rule.providerId.trim()) {
      const effort = rule.effort?.trim() || "";
      activityRouting[activity].preferredTarget = {
        providerId: rule.providerId.trim(),
        modelId: rule.modelId.trim(),
        ...(effort ? { effort } : {}),
      };
    }
    for (const fb of rule.fallbacks ?? []) {
      const target: PoolCandidateTarget = fb.effort?.trim()
        ? {
            providerId: fb.providerId.trim(),
            modelId: fb.modelId.trim(),
            effort: fb.effort.trim(),
          }
        : {
            providerId: fb.providerId.trim(),
            modelId: fb.modelId.trim(),
          };
      if (taskType === "design") {
        appendUniquePoolTarget(capabilityPools["reasoning:high"], target);
      } else if (taskType === "coding" || taskType === "integration") {
        appendUniquePoolTarget(capabilityPools["coding:medium"], target);
      } else if (taskType === "frontend_ui") {
        const prof = inferBuiltinModelProfile(fb.modelId);
        if (prof.capabilities.includes("vision")) {
          appendUniquePoolTarget(capabilityPools["vision:any"], target);
        } else {
          appendUniquePoolTarget(capabilityPools["coding:medium"], target);
        }
      } else if (taskType === "docs_ops") {
        appendUniquePoolTarget(capabilityPools["text:low"], target);
      } else if (taskType === "art_audio") {
        const prof = inferBuiltinModelProfile(fb.modelId);
        if (prof.capabilities.includes("image_generation")) {
          appendUniquePoolTarget(capabilityPools["image_generation:any"], target);
        } else {
          appendUniquePoolTarget(capabilityPools["coding:medium"], target);
        }
      } else {
        bucketFallbackIntoPools(capabilityPools, fb);
      }
    }
  };

  applyLegacyRule("design", "explore_decide");
  applyLegacyRule("coding", "code_build");
  applyLegacyRule("frontend_ui", "ui_visual");
  applyLegacyRule("art_audio", "image_create");
  applyLegacyRule("qa_verify", "verify_review");
  applyLegacyRule("docs_ops", "quick_assist");
  applyLegacyRule("integration", "merge_resolve");

  // 6. globalFallbacks 按推导出的能力与档位去重归并到对应梯队末尾
  for (const fb of v1.modelFallbackPolicy.globalFallbacks ?? []) {
    bucketFallbackIntoPools(capabilityPools, fb);
  }

  return { capabilityPools, activityRouting };
}
