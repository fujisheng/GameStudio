import { z } from "zod";
import {
  ModelDegradationNoticeSchema,
  type ModelDegradationNotice,
} from "./execution-telemetry.js";
import {
  classifySchedulingTaskType,
  isModelFreeTier,
  normalizeCanonicalModelId,
  normalizeModelFallbackPolicy,
  normalizeTaskTypeRoutingConfig,
  parseModelDisplayMeta,
  stripModelVariantSuffix,
  type DiscoveredModelEffortOption,
  type DiscoveredProviderModel,
  type ModelCapabilityTier,
  type ModelFallbackPolicy,
  type ModelFallbackTarget,
  type SchedulingTaskType,
  type TaskTypeRoutingRule,
} from "./scheduling-routing.js";

import {
  CUSTOM_CAPABILITY_RE,
  EXT_CAPABILITY_RE,
  HIDDEN_META_CAPABILITIES,
  MATRIX_CORE_CAPABILITIES,
  ModelCapabilityIdSchema,
  ProviderCapabilityIdSchema,
  type CapabilityTagId,
  type HiddenMetaCapability,
  type ModelCapabilityId,
  type ProviderCapabilityId,
} from "./capability-ids.js";

export {
  BUILTIN_MODEL_CAPABILITIES,
  BuiltinModelCapabilitySchema,
  CUSTOM_CAPABILITY_RE,
  CapabilityTagIdSchema,
  EXT_CAPABILITY_RE,
  HIDDEN_META_CAPABILITIES,
  HiddenMetaCapabilitySchema,
  MATRIX_CORE_CAPABILITIES,
  MatrixCoreCapabilitySchema,
  ModelCapabilityIdSchema,
  PROVIDER_CAPABILITY_IDS,
  ProbedModelCapabilitySchema,
  ProviderCapabilityIdSchema,
  type BuiltinModelCapability,
  type CapabilityTagId,
  type HiddenMetaCapability,
  type MatrixCoreCapability,
  type ModelCapabilityId,
  type ProviderCapabilityId,
} from "./capability-ids.js";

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

export const HARD_MATRIX_CAPABILITIES: ReadonlySet<string> = new Set([
  "image_generation",
  "video_generation",
  "vision",
]);

export const SOFT_MATRIX_CAPABILITIES: ReadonlySet<string> = new Set([
  "reasoning",
  "coding",
  "text",
]);

/**
 * Distinguishes hard modality/media capabilities (never downgraded or bypassed)
 * from soft quality capabilities (eligible for explicit override bypass or
 * controlled in-pool soft fallback).
 */
export function isHardMatrixCapability(cap: string): boolean {
  return HARD_MATRIX_CAPABILITIES.has(String(cap ?? "").trim().toLowerCase());
}

const BUILTIN_MODEL_FAMILY_RULES: ReadonlyArray<BuiltinModelFamilyRule> = [
  // 1. Free / rate-limited tiers always match first
  {
    match: /(?:^|[-_/:])free(?:$|[-_/:])|\bbig-pickle\b/i,
    defaultTier: "free",
    capabilities: ["text", "coding", "tool_calling", "fast_low_cost"],
    contextWindowK: 128,
  },
  // 2. Native video generation models (match before generic Gemini / MiniMax rules)
  {
    match: /(?:veo[-_.]?3|sora[-_.]?2|kling.*pro|runway.*gen[-_.]?4|wan[-_.]?2\.\d+[-_.]?pro)/i,
    defaultTier: "high",
    capabilities: ["video_generation", "vision"],
    contextWindowK: null,
  },
  {
    match: /(?:veo|sora|kling|runway|luma|wan[-_.]?(?:2|video)|seedance|hailuo|minimax[-_.]?video|pika|vidu)/i,
    defaultTier: "medium",
    capabilities: ["video_generation", "vision"],
    contextWindowK: null,
  },
  // 3. Native image generation models (hybrid gemini-*-image includes text)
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
    capabilities: ["text", "reasoning", "coding", "vision", "tool_calling", "long_context"],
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
    match: /deepseek[-_.]?(?:v\d+(?:\.\d+)?[-_.])?(?:flash|lite|fast|mini)/i,
    defaultTier: "low",
    capabilities: ["text", "coding", "tool_calling", "fast_low_cost"],
    contextWindowK: 128,
  },
  {
    match: /deepseek/i,
    defaultTier: "medium",
    capabilities: ["text", "reasoning", "coding", "tool_calling"],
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
    capabilities: ["text", "reasoning", "coding", "tool_calling", "long_context"],
    contextWindowK: 200,
  },
  {
    match: /minimax/i,
    defaultTier: "medium",
    capabilities: ["text", "reasoning", "coding", "tool_calling"],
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

export const EffectiveVideoGenModeSchema = z.enum(["native_model", "cli_tool", "none"]);
export type EffectiveVideoGenMode = z.infer<typeof EffectiveVideoGenModeSchema>;

/** 图像生成执行来源（原生生图模型 vs CLI/托管生图工具） */
export const ImageGenerationViaSchema = z.enum(["native_model", "cli_tool"]);
export type ImageGenerationVia = z.infer<typeof ImageGenerationViaSchema>;

/** 视频生成执行来源（原生生视频模型 vs CLI/托管视频工具） */
export const VideoGenerationViaSchema = z.enum(["native_model", "cli_tool"]);
export type VideoGenerationVia = z.infer<typeof VideoGenerationViaSchema>;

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
  effectiveVideoGen?: EffectiveVideoGenMode;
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
  effectiveVideoGen: EffectiveVideoGenModeSchema.optional(),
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

/** 联合生视频能力判定：原生生视频模型 ∪ CLI 内置/托管视频工具 */
export function evaluateJointVideoGenCapability(
  modelCaps: ReadonlyArray<ModelCapabilityId>,
  cliCaps: ReadonlyArray<ProviderCapabilityId>,
): EffectiveVideoGenMode {
  if (modelCaps.includes("video_generation")) {
    return "native_model";
  }
  if (cliCaps.includes("native_video_gen")) {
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
    effectiveVideoGen: evaluateJointVideoGenCapability(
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
  "not_in_pool",
  "missing_required_capability",
  "below_difficulty_floor",
  "upward_borrow_disabled",
  "context_window_too_small",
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
  "matrix_exact_match",
  "matrix_upward_borrow",
  "matrix_quality_bias",
  "matrix_economy_fast",
  "matrix_retry_effort_bump",
  "matrix_downgrade_fallback",
  "matrix_soft_capability_fallback",
  "stopped_matrix_empty",
]);
export type DispatchSelectionSource = z.infer<
  typeof DispatchSelectionSourceSchema
>;

export const DispatchActionHintSchema = z.enum([
  "select_models",
  "configure_matrix_cell",
  "clear_cooldown",
  "enable_upward_borrow",
]);
export type DispatchActionHint = z.infer<typeof DispatchActionHintSchema>;

export const DispatchDecisionRecordSchema = z.object({
  resolved: z.boolean(),
  selected: z
    .object({
      providerId: z.string().min(1),
      modelId: z.string(),
      effort: z.string().nullable(),
      effectiveTier: NonFreeModelTierSchema,
      poolKey: z.string().min(1),
      poolRank: z.number().int().positive().optional(),
      switchMode: z
        .enum(["same_cli_hot_switch", "same_cli_restart", "cross_cli_handoff"])
        .optional(),
      matchedCapabilities: z.array(ModelCapabilityIdSchema),
      viaImageTool: z.boolean().optional(),
      imageGenVia: ImageGenerationViaSchema.optional(),
      imageGenSource: z.string().trim().max(160).optional(),
      videoGenVia: VideoGenerationViaSchema.optional(),
      videoGenSource: z.string().trim().max(160).optional(),
    })
    .optional(),
  selectionSource: DispatchSelectionSourceSchema,
  reasonSummary: z.string().min(1),
  effectiveRequirement: z.object({
    activity: DispatchActivityIdSchema.optional(),
    difficulty: TaskDifficultySchema,
    minTier: NonFreeModelTierSchema,
    requiredCapabilities: z.array(ModelCapabilityIdSchema),
    requiredTags: z.array(ModelCapabilityIdSchema).optional(),
    requiredCliCapabilities: z.array(ProviderCapabilityIdSchema),
    dispatchBias: z.enum(["balanced", "quality", "economy"]).optional(),
    poolSize: z.number().int().nonnegative().optional(),
  }),
  fallbackPreview: z.array(
    z.object({
      providerId: z.string().min(1),
      modelId: z.string(),
      poolKey: z.string().min(1),
      poolRank: z.number().int().positive().optional(),
      effectiveTier: NonFreeModelTierSchema.optional(),
      selectionBand: z.enum(["exact", "borrow", "bias"]).optional(),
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
  actionHint: DispatchActionHintSchema.optional(),
  unselectedMatchingCount: z.number().int().nonnegative().optional(),
  degradedFrom: ModelDegradationNoticeSchema.nullable().optional(),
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
  activity: DispatchActivityIdSchema.optional(),
  difficulty: TaskDifficultySchema.optional(),
  requiredCapabilities: z.array(ModelCapabilityIdSchema).max(16).optional(),
  requiredTags: z.array(ModelCapabilityIdSchema).max(16).optional(),
  preferredCapabilities: z.array(ModelCapabilityIdSchema).max(16).optional(),
  preferredTags: z.array(ModelCapabilityIdSchema).max(16).optional(),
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
  allowDifficultyDowngradeInPool: z.boolean().optional(),
  allowSoftCapabilityFallbackInPool: z.boolean().optional(),
  strictExplicitOverride: z.boolean().optional(),
});

export interface DispatchRequest {
  activity?: DispatchActivityId;
  difficulty?: TaskDifficulty;
  requiredCapabilities?: ModelCapabilityId[];
  requiredTags?: CapabilityTagId[];
  preferredCapabilities?: ModelCapabilityId[];
  preferredTags?: CapabilityTagId[];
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
  allowDifficultyDowngradeInPool?: boolean;
  allowSoftCapabilityFallbackInPool?: boolean;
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


// ═══════════════════════════════════════════════════════════════════════════
// v3.1 Step-1 Model Selection (App-Wide Hiding) + Capability Matrix Pure Core
// ═══════════════════════════════════════════════════════════════════════════

export const DispatchBiasSchema = z.enum(["balanced", "quality", "economy"]);
export type DispatchBias = z.infer<typeof DispatchBiasSchema>;

export const MatrixColumnDefSchema = z.object({
  id: z.union([
    z.string().trim().regex(CUSTOM_CAPABILITY_RE),
    z.string().trim().regex(EXT_CAPABILITY_RE),
  ]),
  label: z.string().trim().min(1).max(16),
  description: z.string().trim().max(120).optional(),
  createdAt: z.number().int().optional(),
});
export type MatrixColumnDef = z.infer<typeof MatrixColumnDefSchema>;

export const ModelMetaOverrideSchema = z.object({
  toolCalling: z.boolean().optional(),
  longContext: z.boolean().optional(),
  fastLowCost: z.boolean().optional(),
  contextWindowK: z.number().int().min(1).max(10_000).nullable().optional(),
});
export type ModelMetaOverride = z.infer<typeof ModelMetaOverrideSchema>;

/** 能力矩阵中的一行 = 一个已选模型（cells 是唯一真源：键存在=承担，值=难度；缺失=矩阵显示 "—" 不承担） */
export const ModelPoolEntrySchema = z.object({
  providerId: z.string().trim().min(1).max(120),
  modelId: z.string().trim().min(1).max(200),
  cells: z.record(z.string().min(1).max(80), TaskDifficultySchema).default({}),
  defaultEffort: z.string().trim().max(40).nullable().optional(),
  meta: ModelMetaOverrideSchema.optional(),
  note: z.string().trim().max(120).optional(),
  addedAt: z.number().int().optional(),
  isFreeTierHint: z.boolean().optional(),
});
export type ModelPoolEntry = z.infer<typeof ModelPoolEntrySchema>;

/** 固定总控模型绑定（允许 null 自动选模；禁止 modelId 为空串） */
export const PinnedCoordinatorSchema = z.object({
  providerId: z.string().trim().min(1).max(120),
  modelId: z.string().trim().min(1).max(200),
  effort: z.string().trim().max(40).optional(),
});
export type PinnedCoordinator = z.infer<typeof PinnedCoordinatorSchema>;

export const ModelPoolConfigSchema = z.object({
  entries: z.array(ModelPoolEntrySchema).max(64).default([]),
  preferredFamilies: z.array(z.string().trim().min(1).max(40)).max(8).default([]),
  customTags: z.array(MatrixColumnDefSchema).max(16).default([]),
  dispatchBias: DispatchBiasSchema.default("balanced"),
  pinnedCoordinator: PinnedCoordinatorSchema.nullable().optional(),
  newModelPolicy: z.literal("catalog_only").default("catalog_only"),
});
export type ModelPoolConfig = z.infer<typeof ModelPoolConfigSchema>;

export const DEFAULT_MODEL_POOL_CONFIG: ModelPoolConfig = {
  entries: [],
  preferredFamilies: [],
  customTags: [],
  dispatchBias: "balanced",
  pinnedCoordinator: null,
  newModelPolicy: "catalog_only",
};

const MATRIX_CORE_CAPABILITY_SET = new Set<string>(MATRIX_CORE_CAPABILITIES);
const HIDDEN_META_CAPABILITY_SET = new Set<string>(HIDDEN_META_CAPABILITIES);
const MATRIX_EFFORT_LADDER = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;

function difficultyRank(diff: TaskDifficulty): number {
  switch (diff) {
    case "low":
      return 1;
    case "medium":
      return 2;
    case "high":
      return 3;
  }
}

function modelTierToTaskDifficulty(tier: ModelTier): TaskDifficulty {
  if (tier === "high") return "high";
  if (tier === "medium") return "medium";
  return "low";
}

function bumpTaskDifficulty(diff: TaskDifficulty): TaskDifficulty {
  if (diff === "low") return "medium";
  return "high";
}

function defaultEffortForDifficulty(diff: TaskDifficulty): string {
  return diff;
}

function effortOrderRank(raw: string | null | undefined): number {
  const norm = (raw ?? "").trim().toLowerCase();
  if (!norm) return -1;
  const idx = MATRIX_EFFORT_LADDER.indexOf(
    norm as (typeof MATRIX_EFFORT_LADDER)[number],
  );
  return idx >= 0 ? idx : MATRIX_EFFORT_LADDER.length - 3;
}

function snapEffortToOptions(
  supported: ReadonlyArray<DiscoveredModelEffortOption> | undefined,
  defaultEffort: string | null | undefined,
  desiredEffort: string | null | undefined,
): string | null {
  const clean = (desiredEffort ?? "").trim();
  if (!supported || supported.length === 0) {
    return clean || defaultEffort || null;
  }
  if (!clean) {
    return defaultEffort ?? null;
  }
  const exact = supported.find(
    (opt) => opt.value.toLowerCase() === clean.toLowerCase(),
  );
  if (exact) return exact.value;
  const targetRank = effortOrderRank(clean);
  if (targetRank < 0) return defaultEffort ?? supported[0]!.value;
  let best = supported[0]!;
  let bestDist = Math.abs(effortOrderRank(best.value) - targetRank);
  for (const opt of supported.slice(1)) {
    const dist = Math.abs(effortOrderRank(opt.value) - targetRank);
    if (dist < bestDist) {
      best = opt;
      bestDist = dist;
    }
  }
  return best.value;
}

function pickHigherEffortOption(
  supported: ReadonlyArray<DiscoveredModelEffortOption> | undefined,
  currentEffort: string | null | undefined,
): string | null {
  if (!supported || supported.length === 0) return null;
  const sorted = [...supported].sort(
    (a, b) => effortOrderRank(a.value) - effortOrderRank(b.value),
  );
  const curRank = effortOrderRank(currentEffort);
  if (curRank < 0) {
    const highOpt = sorted.find((o) => o.value.toLowerCase() === "high");
    return highOpt ? highOpt.value : sorted[sorted.length - 1]!.value;
  }
  const higher = sorted.find((o) => effortOrderRank(o.value) > curRank);
  return higher ? higher.value : null;
}

function isValidMatrixCellKey(key: string): boolean {
  return (
    MATRIX_CORE_CAPABILITY_SET.has(key) ||
    CUSTOM_CAPABILITY_RE.test(key) ||
    EXT_CAPABILITY_RE.test(key)
  );
}

/** 规范化 v3.1 能力矩阵配置：去重（忽略大小写）、剔除非法 cell 键、空 pinnedCoordinator.modelId 归为 null */
export function normalizeModelPoolConfig(raw: unknown): ModelPoolConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      entries: [],
      preferredFamilies: [],
      customTags: [],
      dispatchBias: "balanced",
      pinnedCoordinator: null,
      newModelPolicy: "catalog_only",
    };
  }
  const src = raw as Record<string, unknown>;
  const seenKeys = new Set<string>();
  const entries: ModelPoolEntry[] = [];
  if (Array.isArray(src.entries)) {
    for (const item of src.entries) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      const providerId =
        typeof rec.providerId === "string" ? rec.providerId.trim().slice(0, 120) : "";
      const modelId =
        typeof rec.modelId === "string" ? rec.modelId.trim().slice(0, 200) : "";
      if (!providerId || !modelId) continue;
      const dedupeKey = `${providerId.toLowerCase()}::${modelId.toLowerCase()}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      const cells: Record<string, TaskDifficulty> = {};
      if (rec.cells && typeof rec.cells === "object" && !Array.isArray(rec.cells)) {
        for (const [ck, cv] of Object.entries(rec.cells as Record<string, unknown>)) {
          const cleanKey = ck.trim();
          if (!isValidMatrixCellKey(cleanKey)) continue;
          const parsedDiff = TaskDifficultySchema.safeParse(cv);
          if (parsedDiff.success) {
            cells[cleanKey] = parsedDiff.data;
          }
        }
      }

      const parsedMeta = ModelMetaOverrideSchema.safeParse(rec.meta);
      const entry: ModelPoolEntry = {
        providerId,
        modelId,
        cells,
      };
      if (typeof rec.defaultEffort === "string") {
        entry.defaultEffort = rec.defaultEffort.trim().slice(0, 40) || null;
      } else if (rec.defaultEffort === null) {
        entry.defaultEffort = null;
      }
      if (parsedMeta.success && Object.keys(parsedMeta.data).length > 0) {
        entry.meta = parsedMeta.data;
      }
      if (typeof rec.note === "string" && rec.note.trim()) {
        entry.note = rec.note.trim().slice(0, 120);
      }
      if (typeof rec.addedAt === "number" && Number.isFinite(rec.addedAt)) {
        entry.addedAt = Math.trunc(rec.addedAt);
      }
      if (typeof rec.isFreeTierHint === "boolean") {
        entry.isFreeTierHint = rec.isFreeTierHint;
      }
      entries.push(entry);
      if (entries.length >= 64) break;
    }
  }

  const preferredFamilies: string[] = [];
  const seenFam = new Set<string>();
  if (Array.isArray(src.preferredFamilies)) {
    for (const fam of src.preferredFamilies) {
      if (typeof fam !== "string") continue;
      const clean = fam.trim().toLowerCase().slice(0, 40);
      if (!clean || seenFam.has(clean)) continue;
      seenFam.add(clean);
      preferredFamilies.push(clean);
      if (preferredFamilies.length >= 8) break;
    }
  }

  const customTags: MatrixColumnDef[] = [];
  const seenCols = new Set<string>();
  if (Array.isArray(src.customTags)) {
    for (const col of src.customTags) {
      const parsed = MatrixColumnDefSchema.safeParse(col);
      if (!parsed.success) continue;
      const key = parsed.data.id.toLowerCase();
      if (seenCols.has(key)) continue;
      seenCols.add(key);
      customTags.push(parsed.data);
      if (customTags.length >= 16) break;
    }
  }

  const parsedBias = DispatchBiasSchema.safeParse(src.dispatchBias);
  let pinnedCoordinator: PinnedCoordinator | null = null;
  if (
    src.pinnedCoordinator &&
    typeof src.pinnedCoordinator === "object" &&
    !Array.isArray(src.pinnedCoordinator)
  ) {
    const parsedPinned = PinnedCoordinatorSchema.safeParse(src.pinnedCoordinator);
    if (parsedPinned.success) {
      pinnedCoordinator = parsedPinned.data;
    }
  }

  return {
    entries,
    preferredFamilies,
    customTags,
    dispatchBias: parsedBias.success ? parsedBias.data : "balanced",
    pinnedCoordinator,
    newModelPolicy: "catalog_only",
  };
}

/** 精确（trimmed + 忽略大小写）校验 (providerId, modelId) 是否在已选矩阵中 */
export function isModelSelectedInPool(
  pool: Pick<ModelPoolConfig, "entries">,
  providerId: string | null | undefined,
  modelId: string | null | undefined,
): boolean {
  const pid = (providerId ?? "").trim().toLowerCase();
  const mid = (modelId ?? "").trim().toLowerCase();
  if (!pid || !mid) return false;
  return pool.entries.some(
    (e) =>
      e.providerId.trim().toLowerCase() === pid &&
      e.modelId.trim().toLowerCase() === mid,
  );
}

/** 校验某个 CLI Provider 下是否至少有一个已选模型 */
export function hasAnySelectedModelForProvider(
  pool: Pick<ModelPoolConfig, "entries">,
  providerId: string | null | undefined,
): boolean {
  const pid = (providerId ?? "").trim().toLowerCase();
  if (!pid) return false;
  return pool.entries.some((e) => e.providerId.trim().toLowerCase() === pid);
}

/** 校验写入目标是否符合矩阵约束：双空合法；带 modelId 校验精确入池；仅 providerId 校验该 CLI 至少有一个已选模型 */
export function isTargetAllowedByPool(
  pool: Pick<ModelPoolConfig, "entries">,
  providerId: string | null | undefined,
  modelId?: string | null,
): boolean {
  const pid = (providerId ?? "").trim();
  const mid = (modelId ?? "").trim();
  if (!pid && !mid) return true;
  if (!pid) return false;
  if (mid) {
    return isModelSelectedInPool(pool, pid, mid);
  }
  return hasAnySelectedModelForProvider(pool, pid);
}

/** 将 Providers 列表过滤为仅含已选模型（按矩阵行序排列，保留 CLI 连通性与元信息） */
export function filterProvidersToSelectedPool<
  T extends {
    id: string;
    models?: ReadonlyArray<{ id: string }>;
    defaultModelId?: string | null;
  },
>(providers: ReadonlyArray<T>, pool: Pick<ModelPoolConfig, "entries">): T[] {
  const indexByKey = new Map<string, number>();
  for (let i = 0; i < pool.entries.length; i++) {
    const e = pool.entries[i]!;
    indexByKey.set(
      `${e.providerId.trim().toLowerCase()}::${e.modelId.trim().toLowerCase()}`,
      i,
    );
  }
  return providers.map((prov) => {
    const pid = prov.id.trim().toLowerCase();
    const rawModels = Array.isArray(prov.models) ? prov.models : [];
    const filteredModels = rawModels
      .filter((m) => indexByKey.has(`${pid}::${m.id.trim().toLowerCase()}`))
      .sort((a, b) => {
        const ia = indexByKey.get(`${pid}::${a.id.trim().toLowerCase()}`) ?? 9999;
        const ib = indexByKey.get(`${pid}::${b.id.trim().toLowerCase()}`) ?? 9999;
        return ia - ib;
      });
    const prevDefault = (prov.defaultModelId ?? "").trim().toLowerCase();
    const defaultAllowed =
      prevDefault.length > 0 && indexByKey.has(`${pid}::${prevDefault}`);
    const nextDefault = defaultAllowed
      ? prov.defaultModelId
      : filteredModels[0]?.id ?? null;
    return {
      ...prov,
      models: filteredModels,
      defaultModelId: nextDefault,
    };
  });
}

export function defaultExtractPoolId(providerId: string, modelId: string): string {
  const pid = providerId.trim().toLowerCase();
  const mid = modelId.trim();
  if (pid === "antigravity" || pid === "agy") {
    if (!mid) return "gemini";
    return /(?:claude|anthropic|gpt|openai|oss|3p)/i.test(mid) ? "3p" : "gemini";
  }
  const slashIdx = mid.indexOf("/");
  return slashIdx > 0 ? mid.slice(0, slashIdx).toLowerCase() : "default";
}

export function defaultExtractCanonicalModelId(modelId: string): string {
  return normalizeCanonicalModelId(modelId);
}

/** 推导矩阵行的有效隐藏技术元数据（显式 meta 优先于模型探测与家族规则） */
export function inferEffectiveModelMeta(
  entry: Pick<ModelPoolEntry, "modelId" | "meta">,
  model?: Pick<DiscoveredProviderModel, "probedCapabilities" | "contextWindowK"> | null,
  builtinOverride?: BuiltinModelProfile,
): {
  toolCalling: boolean;
  longContext: boolean;
  fastLowCost: boolean;
  contextWindowK: number | null;
} {
  const builtin = builtinOverride ?? inferBuiltinModelProfile(entry.modelId);
  const combinedCaps = new Set<string>([
    ...builtin.capabilities,
    ...(model?.probedCapabilities ?? []),
  ]);
  const contextWindowK =
    entry.meta?.contextWindowK !== undefined
      ? entry.meta.contextWindowK
      : model?.contextWindowK !== undefined
        ? model.contextWindowK
        : builtin.contextWindowK;
  const toolCalling =
    entry.meta?.toolCalling !== undefined
      ? entry.meta.toolCalling
      : combinedCaps.has("tool_calling");
  const longContext =
    entry.meta?.longContext !== undefined
      ? entry.meta.longContext
      : (contextWindowK !== null && contextWindowK >= 200) ||
        combinedCaps.has("long_context");
  const fastLowCost =
    entry.meta?.fastLowCost !== undefined
      ? entry.meta.fastLowCost
      : combinedCaps.has("fast_low_cost");
  return { toolCalling, longContext, fastLowCost, contextWindowK };
}

/** 根据内置家族规则、ACP 探测与所属 CLI 工具能力构建默认的矩阵预填行 */
export function buildDefaultMatrixEntry(input: {
  providerId: string;
  model: DiscoveredProviderModel;
  cliCapabilities: ReadonlyArray<ProviderCapabilityId>;
  addedAt?: number;
}): ModelPoolEntry {
  const builtin = inferBuiltinModelProfile(input.model.id);
  const combinedCaps = new Set<string>([
    ...builtin.capabilities,
    ...(input.model.probedCapabilities ?? []),
  ]);
  const baseDiff = modelTierToTaskDifficulty(builtin.defaultTier);
  const cells: Record<string, TaskDifficulty> = {};
  for (const col of MATRIX_CORE_CAPABILITIES) {
    if (combinedCaps.has(col)) {
      const capTier = builtin.capabilityTiers?.[col];
      cells[col] = capTier ? modelTierToTaskDifficulty(capTier) : baseDiff;
    }
  }
  const hasToolCalling = combinedCaps.has("tool_calling");
  if (
    cells.image_generation === undefined &&
    hasToolCalling &&
    input.cliCapabilities.includes("native_image_gen")
  ) {
    cells.image_generation = baseDiff;
  }
  if (
    cells.video_generation === undefined &&
    hasToolCalling &&
    input.cliCapabilities.includes("native_video_gen")
  ) {
    cells.video_generation = baseDiff;
  }
  const isFree = builtin.defaultTier === "free" || isModelFreeTier(input.model.id);
  const entry: ModelPoolEntry = {
    providerId: input.providerId.trim(),
    modelId: input.model.id.trim(),
    cells,
    ...(input.model.defaultEffort !== undefined
      ? { defaultEffort: input.model.defaultEffort }
      : {}),
    ...(input.addedAt !== undefined ? { addedAt: input.addedAt } : {}),
    ...(isFree ? { isFreeTierHint: true } : {}),
  };
  return entry;
}

/** 旧 activity / taskType → v3.1 矩阵要求兼容映射（spec §7.3） */
export function mapLegacyActivityToMatrixRequirements(
  activity: DispatchActivityId | null | undefined,
): {
  matrixRequired: ModelCapabilityId[];
  metaRequired: HiddenMetaCapability[];
  difficulty: TaskDifficulty;
} {
  switch (activity) {
    case "dispatch_coordinate":
      return { matrixRequired: ["text"], metaRequired: ["tool_calling"], difficulty: "medium" };
    case "explore_decide":
      return { matrixRequired: ["reasoning"], metaRequired: [], difficulty: "high" };
    case "ui_visual":
      return { matrixRequired: ["coding", "vision"], metaRequired: ["tool_calling"], difficulty: "medium" };
    case "verify_review":
      return { matrixRequired: ["reasoning", "coding"], metaRequired: [], difficulty: "medium" };
    case "merge_resolve":
      return { matrixRequired: ["coding", "reasoning"], metaRequired: ["tool_calling"], difficulty: "medium" };
    case "image_create":
      return { matrixRequired: ["image_generation"], metaRequired: [], difficulty: "medium" };
    case "quick_assist":
      return { matrixRequired: ["text"], metaRequired: [], difficulty: "low" };
    case "code_build":
    default:
      return { matrixRequired: ["coding"], metaRequired: ["tool_calling"], difficulty: "medium" };
  }
}

export interface ModelPoolDispatchProvider {
  id: string;
  displayName?: string;
  available: boolean;
  capabilities?: ReadonlyArray<ProviderCapabilityId>;
  defaultModelId?: string | null;
  models?: ReadonlyArray<DiscoveredProviderModel>;
}

export interface ModelPoolDispatchEnv {
  providers: ReadonlyArray<ModelPoolDispatchProvider>;
  modelPool: ModelPoolConfig;
  policy?: Partial<ModelFallbackPolicy>;
  cooledPoolKeys?: ReadonlySet<string>;
  cooldownDetailByPoolKey?: ReadonlyMap<string, string>;
  dailyBudgetExceeded?: boolean;
  allowedProviders?: ReadonlySet<string> | ReadonlyArray<string>;
  imageGenSources?: ReadonlyArray<ImageGenSourceSummary>;
  maxHandoffHops?: number;
  extractPoolId?: (providerId: string, modelId: string) => string;
  extractCanonicalModelId?: (modelId: string) => string;
}

interface MatrixCandidate {
  rowIndex: number;
  entry: ModelPoolEntry;
  provider: ModelPoolDispatchProvider;
  providerCaps: ReadonlyArray<ProviderCapabilityId>;
  model: DiscoveredProviderModel | null;
  poolId: string;
  poolKey: string;
  canonical: string;
  meta: {
    toolCalling: boolean;
    longContext: boolean;
    fastLowCost: boolean;
    contextWindowK: number | null;
  };
  effectiveTier: TaskDifficulty;
  visionMode: EffectiveVisionMode;
  imageGenMode: EffectiveImageGenMode;
  videoGenMode: EffectiveVideoGenMode;
  isHealthy: boolean;
}

function extractBaseFamilySlug(slug: string): string {
  const stripped = stripModelVariantSuffix(slug.toLowerCase().trim());
  const parts = stripped.split("-").filter(Boolean);
  return parts.slice(0, 2).join("-") || stripped;
}

function isHeterogeneousModelFamily(
  aCanonical: string,
  bCanonical: string,
): boolean {
  const a = aCanonical.trim().toLowerCase();
  const b = bCanonical.trim().toLowerCase();
  if (!a || !b) return true;
  if (a === b) return false;
  return extractBaseFamilySlug(a) !== extractBaseFamilySlug(b);
}

function maxCellDifficulty(cells: Record<string, TaskDifficulty>): TaskDifficulty {
  let max: TaskDifficulty = "low";
  for (const val of Object.values(cells)) {
    if (difficultyRank(val) > difficultyRank(max)) {
      max = val;
    }
  }
  return max;
}

function computeMatrixEffectiveTier(
  cells: Record<string, TaskDifficulty>,
  matrixRequired: ReadonlyArray<ModelCapabilityId>,
): TaskDifficulty {
  const domainCols = matrixRequired.filter((c) => c !== "text");
  const evalCols = domainCols.length > 0 ? domainCols : matrixRequired;
  if (evalCols.length === 0) {
    return maxCellDifficulty(cells);
  }
  let min: TaskDifficulty | null = null;
  for (const col of evalCols) {
    const val = cells[col];
    if (!val) continue;
    if (min === null || difficultyRank(val) < difficultyRank(min)) {
      min = val;
    }
  }
  return min ?? "low";
}

function countPreferredMatches(
  cand: Pick<MatrixCandidate, "entry" | "meta">,
  preferredMatrix: ReadonlySet<string>,
  preferredMeta: ReadonlySet<HiddenMetaCapability>,
): number {
  let hits = 0;
  for (const tag of preferredMatrix) {
    if (cand.entry.cells[tag] !== undefined) hits += 1;
  }
  for (const metaKey of preferredMeta) {
    if (metaKey === "tool_calling" && cand.meta.toolCalling) hits += 1;
    if (metaKey === "long_context" && cand.meta.longContext) hits += 1;
    if (metaKey === "fast_low_cost" && cand.meta.fastLowCost) hits += 1;
  }
  return hits;
}

function buildMatrixBandOrder(
  difficulty: TaskDifficulty,
  bias: DispatchBias,
  allowUpwardBorrow: boolean,
): TaskDifficulty[] {
  const raw: TaskDifficulty[] =
    difficulty === "high"
      ? ["high"]
      : difficulty === "medium"
        ? bias === "quality"
          ? ["high", "medium"]
          : ["medium", "high"]
        : ["low", "medium", "high"];
  if (allowUpwardBorrow) {
    return raw;
  }
  return raw.filter((band) => band === difficulty);
}

/**
 * v3.1 能力矩阵纯核心调度解析器（前后端同源，零副作用，严格仅在已选矩阵内选模）。
 */
export function resolveModelPoolDispatch(
  request: DispatchRequest,
  env: ModelPoolDispatchEnv,
): DispatchDecisionRecord {
  const pool = normalizeModelPoolConfig(env.modelPool);
  const policy = normalizeModelFallbackPolicy(env.policy ?? {});
  const bias: DispatchBias = pool.dispatchBias;
  const maxHandoffHops = env.maxHandoffHops ?? 4;
  const getPoolId = env.extractPoolId ?? defaultExtractPoolId;
  const getCanonical = env.extractCanonicalModelId ?? defaultExtractCanonicalModelId;
  const cooledPoolKeys = env.cooledPoolKeys ?? new Set<string>();
  const visitedSet = new Set<string>(
    Array.isArray(request.visitedPools)
      ? request.visitedPools
      : request.visitedPools
        ? Array.from(request.visitedPools)
        : [],
  );
  const allowedProviderSet = env.allowedProviders
    ? env.allowedProviders instanceof Set
      ? env.allowedProviders
      : new Set(env.allowedProviders)
    : null;

  // ─── Step 1: Requirement Synthesis ────────────────────────────────────────
  const explicitRawTags: ModelCapabilityId[] = Array.from(
    new Set<ModelCapabilityId>([
      ...(request.requiredTags ?? []),
      ...(request.requiredCapabilities ?? []),
    ]),
  );
  const legacyReq =
    explicitRawTags.length === 0
      ? mapLegacyActivityToMatrixRequirements(request.activity)
      : null;

  const matrixRequiredSet = new Set<ModelCapabilityId>();
  const metaRequiredSet = new Set<HiddenMetaCapability>();
  if (explicitRawTags.length > 0) {
    for (const tag of explicitRawTags) {
      if (HIDDEN_META_CAPABILITY_SET.has(tag)) {
        metaRequiredSet.add(tag as HiddenMetaCapability);
      } else {
        matrixRequiredSet.add(tag);
      }
    }
  } else if (legacyReq) {
    for (const col of legacyReq.matrixRequired) matrixRequiredSet.add(col);
    for (const meta of legacyReq.metaRequired) metaRequiredSet.add(meta);
  }

  const preferredMatrixSet = new Set<ModelCapabilityId>();
  const preferredMetaSet = new Set<HiddenMetaCapability>();
  for (const tag of [
    ...(request.preferredTags ?? []),
    ...(request.preferredCapabilities ?? []),
  ]) {
    if (HIDDEN_META_CAPABILITY_SET.has(tag)) {
      preferredMetaSet.add(tag as HiddenMetaCapability);
    } else {
      preferredMatrixSet.add(tag);
    }
  }

  const requiredCliCaps = new Set<ProviderCapabilityId>(
    request.requiredCliCapabilities ?? [],
  );
  const hasImages = Boolean(request.contextHints?.hasImages);
  if (hasImages) {
    if (request.allowTextFallbackForImages) {
      preferredMatrixSet.add("vision");
    } else {
      matrixRequiredSet.add("vision");
    }
  }
  const estimatedContextTokens = request.contextHints?.estimatedContextTokens ?? 0;
  if (estimatedContextTokens >= 150_000) {
    preferredMetaSet.add("long_context");
  }

  let difficulty: TaskDifficulty =
    request.difficulty ?? legacyReq?.difficulty ?? "medium";
  const isEscalate = request.phase === "retry_escalate";
  const originalDifficulty = difficulty;
  if (isEscalate) {
    difficulty = bumpTaskDifficulty(difficulty);
  }

  const allowUpwardBorrow =
    request.allowUpwardTierBorrow ?? policy.allowUpwardTierBorrow;
  const allowFreeTier =
    request.allowFreeTier === true || !policy.strictCapabilityFloor;
  const matrixRequired = Array.from(matrixRequiredSet);
  const metaRequired = Array.from(metaRequiredSet);
  const allRequiredCaps: ModelCapabilityId[] = [
    ...matrixRequired,
    ...metaRequired,
  ];

  const effectiveRequirement: DispatchDecisionRecord["effectiveRequirement"] = {
    ...(request.activity ? { activity: request.activity } : {}),
    difficulty,
    minTier: difficulty,
    requiredCapabilities: allRequiredCaps,
    requiredTags: matrixRequired,
    requiredCliCapabilities: Array.from(requiredCliCaps),
    dispatchBias: bias,
    poolSize: pool.entries.length,
  };

  // Anonymous count of unselected discovered models that could match (NEVER leak names!)
  const countAnonymousUnselectedMatches = (): number => {
    let count = 0;
    const selectedKeys = new Set(
      pool.entries.map(
        (e) => `${e.providerId.trim().toLowerCase()}::${e.modelId.trim().toLowerCase()}`,
      ),
    );
    for (const prov of env.providers) {
      if (!prov.available) continue;
      if (allowedProviderSet && !allowedProviderSet.has(prov.id)) continue;
      const provCaps = prov.capabilities ?? [];
      if (Array.from(requiredCliCaps).some((c) => !provCaps.includes(c))) continue;
      for (const m of prov.models ?? []) {
        const key = `${prov.id.trim().toLowerCase()}::${m.id.trim().toLowerCase()}`;
        if (selectedKeys.has(key)) continue;
        const draft = buildDefaultMatrixEntry({
          providerId: prov.id,
          model: m,
          cliCapabilities: provCaps,
        });
        const meta = inferEffectiveModelMeta(draft, m);
        if (
          estimatedContextTokens > 0 &&
          meta.contextWindowK !== null &&
          estimatedContextTokens > meta.contextWindowK * 1000
        ) {
          continue;
        }
        const missingCol = matrixRequired.some((c) => draft.cells[c] === undefined);
        if (missingCol) continue;
        const missingMeta = metaRequired.some((mk) => {
          if (mk === "tool_calling") return !meta.toolCalling || !provCaps.includes("mcp_tools");
          if (mk === "long_context") return !meta.longContext;
          if (mk === "fast_low_cost") return !meta.fastLowCost;
          return false;
        });
        if (missingMeta) continue;
        if (
          matrixRequired.includes("vision") &&
          evaluateJointVisionCapability(["vision"], provCaps) === "none"
        ) {
          continue;
        }
        const effTier = computeMatrixEffectiveTier(draft.cells, matrixRequired);
        if (policy.strictCapabilityFloor && difficultyRank(effTier) < difficultyRank(difficulty)) {
          continue;
        }
        count += 1;
      }
    }
    return count;
  };

  if (request.phase === "quota_failover" && !policy.enabled) {
    return {
      resolved: false,
      selectionSource: "stopped_no_qualified",
      reasonSummary: "当前设置已禁用额度上限自动回退，已停止调度。",
      effectiveRequirement,
      fallbackPreview: [],
      skippedCandidates: [],
    };
  }
  if (
    request.phase === "quota_failover" &&
    (request.handoffCount ?? 0) >= maxHandoffHops
  ) {
    return {
      resolved: false,
      selectionSource: "stopped_no_qualified",
      reasonSummary: `连续额度切换已达上限（${maxHandoffHops} 次），已停止以避免环路消耗。`,
      effectiveRequirement,
      fallbackPreview: [],
      skippedCandidates: [],
    };
  }
  if (env.dailyBudgetExceeded) {
    return {
      resolved: false,
      selectionSource: "stopped_no_qualified",
      reasonSummary: "已达到工作台每日预算上限，已停止调度新模型。",
      effectiveRequirement,
      fallbackPreview: [],
      skippedCandidates: [],
    };
  }
  if (pool.entries.length === 0) {
    const unselectedMatchingCount = countAnonymousUnselectedMatches();
    return {
      resolved: false,
      selectionSource: "stopped_matrix_empty",
      reasonSummary:
        unselectedMatchingCount > 0
          ? `尚未选择任何模型（在「+ 选择模型」中有 ${unselectedMatchingCount} 个可用模型未加入）。`
          : "尚未选择任何模型，请先在「+ 选择模型」中勾选要使用的模型。",
      effectiveRequirement,
      fallbackPreview: [],
      skippedCandidates: [],
      actionHint: "select_models",
      ...(unselectedMatchingCount > 0 ? { unselectedMatchingCount } : {}),
    };
  }

  // ─── Step 2: Strict In-Matrix Hard Eligibility Filter ─────────────────────
  const skippedCandidates: DispatchDecisionRecord["skippedCandidates"] = [];
  const seenSkipped = new Set<string>();
  const pushSkip = (
    providerId: string,
    modelId: string,
    reason: DispatchSkipReason,
    detail: string,
  ) => {
    const k = `${providerId}::${modelId}::${reason}`;
    if (seenSkipped.has(k)) return;
    seenSkipped.add(k);
    skippedCandidates.push({ providerId, modelId, reason, detail });
  };

  const providerById = new Map<string, ModelPoolDispatchProvider>();
  for (const prov of env.providers) {
    providerById.set(prov.id, prov);
  }

  const currentProviderId = request.currentTarget?.providerId?.trim() || "";
  const currentModelId = request.currentTarget?.modelId?.trim() || "";
  const currentPoolKey = currentProviderId
    ? `${currentProviderId}:${getPoolId(currentProviderId, currentModelId) || "default"}`
    : "";
  const currentCanonical = currentModelId ? getCanonical(currentModelId) : "";
  const currentVariantBase = currentCanonical
    ? stripModelVariantSuffix(currentCanonical)
    : "";
  const currentEntryMeta = currentProviderId && currentModelId
    ? pool.entries.find(
        (e) =>
          e.providerId.toLowerCase() === currentProviderId.toLowerCase() &&
          e.modelId.toLowerCase() === currentModelId.toLowerCase(),
      )
    : undefined;
  const currentEffectiveTier: TaskDifficulty = currentEntryMeta
    ? computeMatrixEffectiveTier(currentEntryMeta.cells, matrixRequired)
    : currentModelId
      ? modelTierToTaskDifficulty(inferBuiltinModelProfile(currentModelId).defaultTier)
      : difficulty;

  const eligible: MatrixCandidate[] = [];
  const sameModelCandidates: MatrixCandidate[] = [];
  const downgradeCandidates: MatrixCandidate[] = [];
  const softFallbackCandidates: Array<{ cand: MatrixCandidate; missingSoftCaps: string[] }> = [];
  const hardEligibleByKey = new Map<string, MatrixCandidate>();
  const softBypassEligibleByKey = new Map<string, { cand: MatrixCandidate; missingSoftCaps: string[] }>();

  for (let rowIndex = 0; rowIndex < pool.entries.length; rowIndex++) {
    const entry = pool.entries[rowIndex]!;
    const prov = providerById.get(entry.providerId);
    const modelId = entry.modelId;
    if (!prov || !prov.available) {
      pushSkip(entry.providerId, modelId, "provider_unavailable", `CLI '${entry.providerId}' 当前不可用`);
      continue;
    }
    if (allowedProviderSet && !allowedProviderSet.has(prov.id)) {
      pushSkip(entry.providerId, modelId, "provider_unavailable", `当前策略已限定 CLI，不含 '${prov.id}'`);
      continue;
    }
    const provModels = Array.isArray(prov.models) ? prov.models : [];
    const modelMeta =
      provModels.length > 0
        ? provModels.find((m) => m.id === modelId) ??
          provModels.find((m) => m.id.toLowerCase() === modelId.toLowerCase()) ??
          null
        : null;
    if (provModels.length > 0 && !modelMeta) {
      pushSkip(entry.providerId, modelId, "model_disabled", "该已选模型在当前探测列表中未出现");
      continue;
    }

    const poolId = getPoolId(prov.id, modelId) || "default";
    const poolKey = `${prov.id}:${poolId}`;
    if (
      request.phase === "quota_failover" &&
      currentPoolKey &&
      poolKey === currentPoolKey
    ) {
      pushSkip(prov.id, modelId, "same_pool", "与当前受限额度池相同");
      continue;
    }
    if (visitedSet.has(poolKey)) {
      pushSkip(prov.id, modelId, "visited_pool", "本任务此前已尝试过该额度池（防乒乓回切）");
      continue;
    }
    if (cooledPoolKeys.has(poolKey)) {
      const detail = env.cooldownDetailByPoolKey?.get(poolKey) || `额度池 ${poolKey} 处于冷却期`;
      pushSkip(prov.id, modelId, "pool_cooldown", detail);
      continue;
    }

    const provCaps = prov.capabilities ?? [];
    let missingCli: ProviderCapabilityId | null = null;
    for (const cliCap of requiredCliCaps) {
      if (!provCaps.includes(cliCap)) {
        missingCli = cliCap;
        break;
      }
    }
    if (missingCli) {
      pushSkip(prov.id, modelId, "missing_cli_capability", `CLI '${prov.id}' 缺少必需协议能力 ${missingCli}`);
      continue;
    }

    const builtin = inferBuiltinModelProfile(modelId);
    const meta = inferEffectiveModelMeta(entry, modelMeta, builtin);
    if (
      estimatedContextTokens > 0 &&
      meta.contextWindowK !== null &&
      estimatedContextTokens > meta.contextWindowK * 1000
    ) {
      pushSkip(
        prov.id,
        modelId,
        "context_window_too_small",
        `预估上下文 ${Math.round(estimatedContextTokens / 1000)}K 超出模型上限 ${meta.contextWindowK}K`,
      );
      continue;
    }

    // Matrix cell AND check — strictly NO bypass via CLI media tools when cell is absent ("—")!
    const visionMode: EffectiveVisionMode =
      entry.cells.vision !== undefined
        ? evaluateJointVisionCapability(["vision"], provCaps)
        : "none";
    const hasNativeImageModel =
      builtin.capabilities.includes("image_generation") ||
      Boolean(modelMeta?.probedCapabilities?.includes("image_generation"));
    const imageGenMode: EffectiveImageGenMode =
      entry.cells.image_generation !== undefined
        ? hasNativeImageModel
          ? "native_model"
          : provCaps.includes("native_image_gen")
            ? "cli_tool"
            : "none"
        : "none";
    const hasNativeVideoModel =
      builtin.capabilities.includes("video_generation") ||
      Boolean(modelMeta?.probedCapabilities?.includes("video_generation"));
    const videoGenMode: EffectiveVideoGenMode =
      entry.cells.video_generation !== undefined
        ? hasNativeVideoModel
          ? "native_model"
          : provCaps.includes("native_video_gen")
            ? "cli_tool"
            : "none"
        : "none";

    let hardMissingCapReason: string | null = null;
    const missingSoftCaps: string[] = [];
    for (const col of matrixRequired) {
      if (entry.cells[col] === undefined) {
        if (isHardMatrixCapability(col)) {
          hardMissingCapReason = `矩阵「${col}」为 —（不承担）`;
          break;
        }
        missingSoftCaps.push(col);
        continue;
      }
      if (col === "vision" && visionMode === "none") {
        hardMissingCapReason = "CLI 不支持传图或读图降级";
        break;
      }
      if (col === "image_generation" && imageGenMode === "none") {
        hardMissingCapReason = "模型非原生生图且所属 CLI 无生图工具";
        break;
      }
      if (col === "video_generation" && videoGenMode === "none") {
        hardMissingCapReason = "模型非原生生视频且所属 CLI 无视频工具";
        break;
      }
    }
    if (!hardMissingCapReason) {
      for (const mk of metaRequired) {
        if (mk === "tool_calling" && (!meta.toolCalling || !provCaps.includes("mcp_tools"))) {
          hardMissingCapReason = "缺少 tool_calling 工具调用能力或 CLI 不支持 MCP";
          break;
        }
        if (mk === "long_context" && !meta.longContext) {
          hardMissingCapReason = "缺少 long_context 长上下文属性";
          break;
        }
        if (mk === "fast_low_cost" && !meta.fastLowCost) {
          hardMissingCapReason = "缺少 fast_low_cost 轻量属性";
          break;
        }
      }
    }
    if (hardMissingCapReason) {
      pushSkip(prov.id, modelId, "missing_required_capability", hardMissingCapReason);
      continue;
    }

    if (missingSoftCaps.length > 0) {
      const presentRequired = matrixRequired.filter((col) => entry.cells[col] !== undefined);
      const softEffectiveTier = computeMatrixEffectiveTier(entry.cells, presentRequired);
      const softCandidate: MatrixCandidate = {
        rowIndex,
        entry,
        provider: prov,
        providerCaps: provCaps,
        model: modelMeta,
        poolId,
        poolKey,
        canonical: getCanonical(modelId),
        meta,
        effectiveTier: softEffectiveTier,
        visionMode,
        imageGenMode,
        videoGenMode,
        isHealthy: true,
      };
      softBypassEligibleByKey.set(
        `${prov.id.toLowerCase()}::${modelId.toLowerCase()}`,
        { cand: softCandidate, missingSoftCaps },
      );
      if (softCandidate.meta.toolCalling && entry.cells.text !== undefined) {
        softFallbackCandidates.push({ cand: softCandidate, missingSoftCaps });
      }
      pushSkip(
        prov.id,
        modelId,
        "missing_required_capability",
        `矩阵「${missingSoftCaps.join(" + ")}」为 —（不承担）`,
      );
      continue;
    }

    const effectiveTier = computeMatrixEffectiveTier(entry.cells, matrixRequired);
    const canonical = getCanonical(modelId);
    const candidate: MatrixCandidate = {
      rowIndex,
      entry,
      provider: prov,
      providerCaps: provCaps,
      model: modelMeta,
      poolId,
      poolKey,
      canonical,
      meta,
      effectiveTier,
      visionMode,
      imageGenMode,
      videoGenMode,
      isHealthy: true,
    };
    hardEligibleByKey.set(
      `${prov.id.toLowerCase()}::${modelId.toLowerCase()}`,
      candidate,
    );

    const isFreeGuarded =
      Boolean(entry.isFreeTierHint) &&
      difficultyRank(effectiveTier) <= difficultyRank("low");
    if (!allowFreeTier && isFreeGuarded && difficulty !== "low") {
      pushSkip(prov.id, modelId, "free_tier_blocked", "免费受限档模型已被严格难度保护拦截");
      continue;
    }

    const isSameModelFailoverMatch =
      request.phase === "quota_failover" &&
      Boolean(currentCanonical) &&
      !request.contextHints?.heterogeneousFrom &&
      Boolean(canonical) &&
      (canonical === currentCanonical ||
        (stripModelVariantSuffix(canonical) === currentVariantBase &&
          effectiveTier === currentEffectiveTier));

    if (
      policy.strictCapabilityFloor &&
      difficultyRank(effectiveTier) < difficultyRank(difficulty)
    ) {
      if (isSameModelFailoverMatch) {
        sameModelCandidates.push(candidate);
      }
      downgradeCandidates.push(candidate);
      pushSkip(
        prov.id,
        modelId,
        "below_difficulty_floor",
        `有效难度 (${effectiveTier}) 低于任务要求 (${difficulty})`,
      );
      continue;
    }

    if (
      !allowUpwardBorrow &&
      !isEscalate &&
      difficultyRank(effectiveTier) > difficultyRank(difficulty)
    ) {
      pushSkip(
        prov.id,
        modelId,
        "upward_borrow_disabled",
        `已关闭向上借档（该行有效难度 ${effectiveTier} 高于目标 ${difficulty}）`,
      );
      continue;
    }

    eligible.push(candidate);
  }

  // Heterogeneous 3-tier relaxation strictly within matrix rows
  const heteroRef = request.contextHints?.heterogeneousFrom;
  let poolCandidates = eligible;
  if (heteroRef && eligible.length > 0) {
    const heteroCanonical = heteroRef.modelId ? getCanonical(heteroRef.modelId) : "";
    const tier1 = eligible.filter(
      (c) =>
        c.provider.id !== heteroRef.providerId &&
        isHeterogeneousModelFamily(heteroCanonical, c.canonical),
    );
    const tier2 = eligible.filter((c) => c.provider.id !== heteroRef.providerId);
    const tier3 = eligible.filter((c) =>
      isHeterogeneousModelFamily(heteroCanonical, c.canonical),
    );
    const chosen =
      tier1.length > 0 ? tier1 : tier2.length > 0 ? tier2 : tier3.length > 0 ? tier3 : [];
    for (const c of eligible) {
      if (!chosen.includes(c)) {
        pushSkip(
          c.provider.id,
          c.entry.modelId,
          "not_heterogeneous",
          `与作者 (${heteroRef.providerId}${heteroRef.modelId ? `/${heteroRef.modelId}` : ""}) 同 CLI 且同模型家族`,
        );
      }
    }
    poolCandidates = chosen;
  }

  const bandOrder = buildMatrixBandOrder(difficulty, bias, allowUpwardBorrow || isEscalate);
  const sortWithinBand = (list: MatrixCandidate[]): MatrixCandidate[] => {
    return [...list].sort((a, b) => {
      if (bias === "economy") {
        const af = a.meta.fastLowCost ? 1 : 0;
        const bf = b.meta.fastLowCost ? 1 : 0;
        if (bf !== af) return bf - af;
      }
      if (hasImages) {
        const av = a.visionMode === "native" ? 1 : 0;
        const bv = b.visionMode === "native" ? 1 : 0;
        if (bv !== av) return bv - av;
      }
      if (preferredMatrixSet.size > 0 || preferredMetaSet.size > 0) {
        const ap = countPreferredMatches(a, preferredMatrixSet, preferredMetaSet);
        const bp = countPreferredMatches(b, preferredMatrixSet, preferredMetaSet);
        if (bp !== ap) return bp - ap;
      }
      return a.rowIndex - b.rowIndex;
    });
  };

  const orderedRanked: Array<{ cand: MatrixCandidate; band: "exact" | "borrow" | "bias" }> = [];
  const usedIndices = new Set<number>();
  for (const band of bandOrder) {
    const inBand = sortWithinBand(
      poolCandidates.filter((c) => c.effectiveTier === band),
    );
    const bandKind: "exact" | "borrow" | "bias" =
      band === difficulty
        ? "exact"
        : bias === "quality" && difficulty === "medium" && band === "high"
          ? "bias"
          : "borrow";
    for (const c of inBand) {
      usedIndices.add(c.rowIndex);
      orderedRanked.push({ cand: c, band: bandKind });
    }
  }
  for (const c of sortWithinBand(poolCandidates)) {
    if (!usedIndices.has(c.rowIndex)) {
      orderedRanked.push({ cand: c, band: c.effectiveTier === difficulty ? "exact" : "borrow" });
    }
  }

  const finalizeSelection = (
    picked: MatrixCandidate,
    source: DispatchSelectionSource,
    desiredEffort: string | null | undefined,
    reasonDetail?: string,
    degradedFrom?: ModelDegradationNotice,
  ): DispatchDecisionRecord => {
    const resolvedEffort = snapEffortToOptions(
      picked.model?.supportedEfforts,
      picked.entry.defaultEffort ?? picked.model?.defaultEffort ?? null,
      desiredEffort ??
        picked.entry.defaultEffort ??
        defaultEffortForDifficulty(isEscalate ? "high" : difficulty),
    );
    const switchMode = currentProviderId
      ? picked.provider.id !== currentProviderId
        ? "cross_cli_handoff"
        : picked.providerCaps.includes("in_session_switch")
          ? "same_cli_hot_switch"
          : "same_cli_restart"
      : undefined;

    const fallbackPreview: DispatchDecisionRecord["fallbackPreview"] = [];
    const seenPreviewPools = new Set<string>([picked.poolKey]);
    for (const item of orderedRanked) {
      if (
        item.cand.provider.id === picked.provider.id &&
        item.cand.entry.modelId === picked.entry.modelId
      ) {
        continue;
      }
      if (seenPreviewPools.has(item.cand.poolKey)) continue;
      seenPreviewPools.add(item.cand.poolKey);
      fallbackPreview.push({
        providerId: item.cand.provider.id,
        modelId: item.cand.entry.modelId,
        poolKey: item.cand.poolKey,
        poolRank: item.cand.rowIndex + 1,
        effectiveTier: item.cand.effectiveTier,
        selectionBand: item.band,
      });
      if (fallbackPreview.length >= 5) break;
    }

    const imageGenVia: ImageGenerationVia | undefined = matrixRequiredSet.has("image_generation")
      ? picked.imageGenMode === "cli_tool"
        ? "cli_tool"
        : "native_model"
      : undefined;
    const videoGenVia: VideoGenerationVia | undefined = matrixRequiredSet.has("video_generation")
      ? picked.videoGenMode === "cli_tool"
        ? "cli_tool"
        : "native_model"
      : undefined;
    const imageGenSource =
      imageGenVia === "native_model"
        ? "原生生图模型"
        : imageGenVia === "cli_tool"
          ? env.imageGenSources?.find(
              (s) => s.available && (!s.providerIds || s.providerIds.includes(picked.provider.id)),
            )?.label || `${picked.provider.displayName || picked.provider.id} 内置生图工具`
          : undefined;
    const videoGenSource =
      videoGenVia === "native_model"
        ? "原生生视频模型"
        : videoGenVia === "cli_tool"
          ? `${picked.provider.displayName || picked.provider.id} 视频工具`
          : undefined;

    const matchedCapabilities: ModelCapabilityId[] = [
      ...matrixRequired.filter((col) => picked.entry.cells[col] !== undefined),
      ...metaRequired,
    ];
    const sourceLabelMap: Record<DispatchSelectionSource, string> = {
      explicit_override: "显式指定",
      same_cli_same_model_pool: "同 CLI 换池接力",
      cross_cli_same_model: "跨 CLI 同款接力",
      activity_preferred: "活动首选",
      capability_pool_ladder: "能力梯队顺位",
      tier_upward_borrow: "同能力向上借档",
      auto_scored_catalog: "能力目录自动打分",
      stopped_no_qualified: "无合格候选",
      matrix_exact_match: "矩阵精确匹配",
      matrix_upward_borrow: "矩阵向上借档",
      matrix_quality_bias: "质量优先升档",
      matrix_economy_fast: "省流轻量优先",
      matrix_retry_effort_bump: "高难重试升强度",
      matrix_downgrade_fallback: "矩阵池内可控降级",
      matrix_soft_capability_fallback: "池内软能力降级",
      stopped_matrix_empty: "尚未选择模型",
    };
    const tagsDesc = matrixRequired.length > 0 ? matrixRequired.join(" + ") : "通用";
    const reasonSummary =
      reasonDetail ??
      `已按矩阵 [${tagsDesc}] · ${difficulty} 通过${sourceLabelMap[source]}选中 #${picked.rowIndex + 1} ${picked.provider.id} / ${picked.entry.modelId}${resolvedEffort ? `（${resolvedEffort}）` : ""}。`;

    return {
      resolved: true,
      selected: {
        providerId: picked.provider.id,
        modelId: picked.entry.modelId,
        effort: resolvedEffort,
        effectiveTier: picked.effectiveTier,
        poolKey: picked.poolKey,
        poolRank: picked.rowIndex + 1,
        ...(switchMode ? { switchMode } : {}),
        matchedCapabilities,
        ...(imageGenVia !== undefined
          ? { viaImageTool: imageGenVia === "cli_tool", imageGenVia, imageGenSource }
          : {}),
        ...(videoGenVia !== undefined ? { videoGenVia, videoGenSource } : {}),
      },
      selectionSource: source,
      reasonSummary,
      effectiveRequirement,
      fallbackPreview,
      skippedCandidates,
      ...(degradedFrom ? { degradedFrom } : {}),
    };
  };

  // ─── Step 3: Quota Failover F1/F2 (Strictly Inside Matrix) ────────────────
  if (request.phase === "quota_failover" && currentCanonical) {
    const sameCanonical = (c: MatrixCandidate, allowVariant: boolean) => {
      if (!c.canonical) return false;
      if (c.canonical === currentCanonical) return true;
      if (!allowVariant) return false;
      return (
        stripModelVariantSuffix(c.canonical) === currentVariantBase &&
        c.effectiveTier === currentEffectiveTier
      );
    };
    const failoverPool = heteroRef
      ? poolCandidates
      : [...poolCandidates, ...sameModelCandidates].filter(
          (item, idx, arr) => arr.findIndex((x) => x.rowIndex === item.rowIndex) === idx,
        );

    if (policy.preferSameCli) {
      for (const allowVariant of [false, true]) {
        const hit = failoverPool.find(
          (c) =>
            c.provider.id === currentProviderId &&
            c.poolKey !== currentPoolKey &&
            sameCanonical(c, allowVariant),
        );
        if (hit) {
          return finalizeSelection(
            hit,
            "same_cli_same_model_pool",
            request.currentTarget?.effort,
          );
        }
      }
    }
    if (policy.autoSameModelCrossProvider) {
      for (const allowVariant of [false, true]) {
        const hit = failoverPool.find(
          (c) => c.provider.id !== currentProviderId && sameCanonical(c, allowVariant),
        );
        if (hit) {
          return finalizeSelection(
            hit,
            "cross_cli_same_model",
            request.currentTarget?.effort,
          );
        }
      }
    }
  }

  // ─── Step 4: Ranked Selection ─────────────────────────────────────────────
  // 4.1 Explicit override (supports modelId-only unique pool lookup & soft-tag bypass)
  const explicit = request.contextHints?.explicitOverride;
  if (
    (explicit?.providerId?.trim() || explicit?.modelId?.trim()) &&
    (request.phase === "initial" || request.phase === "manual_handoff")
  ) {
    let expProv = (explicit.providerId ?? "").trim();
    const expModel = (explicit.modelId ?? "").trim();
    if (!expProv && expModel) {
      const matchedProviders = new Set(
        pool.entries
          .filter((e) => e.modelId.trim().toLowerCase() === expModel.toLowerCase())
          .map((e) => e.providerId.trim()),
      );
      if (matchedProviders.size === 1) {
        expProv = Array.from(matchedProviders)[0]!;
      }
    }
    const inPool = expProv
      ? expModel
        ? isModelSelectedInPool(pool, expProv, expModel)
        : hasAnySelectedModelForProvider(pool, expProv)
      : false;

    if (!inPool) {
      pushSkip(expProv || "unknown", expModel, "not_in_pool", "该模型不在「我的模型」矩阵中");
      if (request.phase === "manual_handoff" || request.strictExplicitOverride) {
        const unselectedMatchingCount = countAnonymousUnselectedMatches();
        return {
          resolved: false,
          selectionSource: "stopped_no_qualified",
          reasonSummary: `指定目标不在已选模型矩阵中，已拒绝执行未选模型。`,
          effectiveRequirement,
          fallbackPreview: [],
          skippedCandidates,
          actionHint: "select_models",
          ...(unselectedMatchingCount > 0 ? { unselectedMatchingCount } : {}),
        };
      }
    } else {
      const hardHit = expModel
        ? hardEligibleByKey.get(`${expProv.toLowerCase()}::${expModel.toLowerCase()}`)
        : Array.from(hardEligibleByKey.values()).find(
            (c) => c.provider.id.toLowerCase() === expProv.toLowerCase(),
          );
      if (hardHit) {
        return finalizeSelection(hardHit, "explicit_override", explicit.effort);
      }
      const softHit = expModel
        ? softBypassEligibleByKey.get(`${expProv.toLowerCase()}::${expModel.toLowerCase()}`)
        : Array.from(softBypassEligibleByKey.values()).find(
            (item) => item.cand.provider.id.toLowerCase() === expProv.toLowerCase(),
          );
      if (softHit) {
        const degradedFrom: ModelDegradationNotice = {
          requestedProviderId: expProv,
          requestedModelId: expModel || null,
          effectiveProviderId: softHit.cand.provider.id,
          effectiveModelId: softHit.cand.entry.modelId,
          reasonCode: "explicit_override_soft_capability_bypass",
          reasonSummary: `已按显式指定调度 ${softHit.cand.provider.id} / ${softHit.cand.entry.modelId}（缺少软能力标签：${softHit.missingSoftCaps.join(" + ")}）。`,
          capabilityLoss: softHit.missingSoftCaps,
        };
        return finalizeSelection(
          softHit.cand,
          "explicit_override",
          explicit.effort,
          degradedFrom.reasonSummary,
          degradedFrom,
        );
      }
      if (request.phase === "manual_handoff" || request.strictExplicitOverride) {
        return {
          resolved: false,
          selectionSource: "stopped_no_qualified",
          reasonSummary: `显式指定的已选模型 ${expProv}${expModel ? ` / ${expModel}` : ""} 当前冷却、不可用或不满足硬能力要求，未静默降级或丢图。`,
          effectiveRequirement,
          fallbackPreview: [],
          skippedCandidates,
          actionHint: skippedCandidates.some((s) => s.reason === "pool_cooldown")
            ? "clear_cooldown"
            : "configure_matrix_cell",
        };
      }
    }
  }

  // 4.2 High-difficulty retry_escalate: bump effort in place on current row first
  if (
    isEscalate &&
    originalDifficulty === "high" &&
    currentProviderId &&
    currentModelId
  ) {
    const sameHigh = poolCandidates.find(
      (c) =>
        c.provider.id === currentProviderId &&
        c.entry.modelId.toLowerCase() === currentModelId.toLowerCase() &&
        c.effectiveTier === "high",
    );
    if (sameHigh) {
      const higherEffort = pickHigherEffortOption(
        sameHigh.model?.supportedEfforts,
        request.currentTarget?.effort ?? sameHigh.entry.defaultEffort ?? sameHigh.model?.defaultEffort,
      );
      if (higherEffort) {
        return finalizeSelection(
          sameHigh,
          "matrix_retry_effort_bump",
          higherEffort,
          `高难重试同模型升档 (${request.currentTarget?.effort || "default"} → ${higherEffort})：#${sameHigh.rowIndex + 1} ${sameHigh.provider.id} / ${sameHigh.entry.modelId}`,
        );
      }
    }
  }

  // 4.3 Pick top candidate from ordered bands (preferring a different row on retry_escalate)
  let rankedToPick = orderedRanked;
  if (isEscalate && currentProviderId && currentModelId) {
    const alt = orderedRanked.filter(
      (x) =>
        !(
          x.cand.provider.id === currentProviderId &&
          x.cand.entry.modelId.toLowerCase() === currentModelId.toLowerCase()
        ),
    );
    if (alt.length > 0) {
      rankedToPick = alt;
    }
  }

  if (rankedToPick.length > 0) {
    const winner = rankedToPick[0]!;
    const source: DispatchSelectionSource =
      winner.band === "bias"
        ? "matrix_quality_bias"
        : winner.band === "borrow"
          ? "matrix_upward_borrow"
          : bias === "economy" && winner.cand.meta.fastLowCost
            ? "matrix_economy_fast"
            : "matrix_exact_match";
    return finalizeSelection(winner.cand, source, undefined);
  }

  // Optional controlled in-pool difficulty downgrade (never bypasses hard media caps or strict explicit override)
  if (
    request.allowDifficultyDowngradeInPool === true &&
    request.phase !== "manual_handoff" &&
    !request.strictExplicitOverride &&
    !matrixRequiredSet.has("image_generation") &&
    !matrixRequiredSet.has("video_generation") &&
    downgradeCandidates.length > 0
  ) {
    let downgradePool = downgradeCandidates;
    if (heteroRef) {
      const heteroCanonical = heteroRef.modelId ? getCanonical(heteroRef.modelId) : "";
      const tier1 = downgradePool.filter(
        (c) =>
          c.provider.id !== heteroRef.providerId &&
          isHeterogeneousModelFamily(heteroCanonical, c.canonical),
      );
      const tier2 = downgradePool.filter((c) => c.provider.id !== heteroRef.providerId);
      const tier3 = downgradePool.filter((c) =>
        isHeterogeneousModelFamily(heteroCanonical, c.canonical),
      );
      downgradePool =
        tier1.length > 0 ? tier1 : tier2.length > 0 ? tier2 : tier3.length > 0 ? tier3 : downgradePool;
    }
    const sortedDowngrades = [...downgradePool].sort((a, b) => {
      const rankDiff = difficultyRank(b.effectiveTier) - difficultyRank(a.effectiveTier);
      if (rankDiff !== 0) return rankDiff;
      return sortWithinBand([a, b])[0] === a ? -1 : 1;
    });
    const winner = sortedDowngrades[0]!;
    const degradedFrom: ModelDegradationNotice = {
      requestedProviderId: request.currentTarget?.providerId?.trim() || winner.provider.id,
      requestedModelId: request.currentTarget?.modelId?.trim() || null,
      effectiveProviderId: winner.provider.id,
      effectiveModelId: winner.entry.modelId,
      reasonCode: "matrix_downgrade_fallback",
      reasonSummary: `当前矩阵无满足 ${difficulty} 难度的可用候选，已在已选池内可控降级至 ${winner.provider.id} / ${winner.entry.modelId}（有效难度 ${winner.effectiveTier}）。`,
      capabilityLoss: [`difficulty:${difficulty}->${winner.effectiveTier}`],
    };
    return finalizeSelection(
      winner,
      "matrix_downgrade_fallback",
      undefined,
      degradedFrom.reasonSummary,
      degradedFrom,
    );
  }

  // Step 5b: Optional controlled in-pool soft capability fallback (strictly within selected pool, NEVER bypasses hard caps)
  if (
    request.allowSoftCapabilityFallbackInPool === true &&
    request.phase !== "manual_handoff" &&
    !request.strictExplicitOverride &&
    !matrixRequiredSet.has("image_generation") &&
    !matrixRequiredSet.has("video_generation") &&
    !(hasImages && !request.allowTextFallbackForImages) &&
    softFallbackCandidates.length > 0
  ) {
    const sortedSoft = [...softFallbackCandidates].sort((a, b) => {
      const aMcp = a.cand.providerCaps.includes("mcp_tools") ? 1 : 0;
      const bMcp = b.cand.providerCaps.includes("mcp_tools") ? 1 : 0;
      if (bMcp !== aMcp) return bMcp - aMcp;
      const aCurrent =
        currentProviderId &&
        a.cand.provider.id === currentProviderId &&
        (!currentModelId || a.cand.entry.modelId.toLowerCase() === currentModelId.toLowerCase())
          ? 1
          : 0;
      const bCurrent =
        currentProviderId &&
        b.cand.provider.id === currentProviderId &&
        (!currentModelId || b.cand.entry.modelId.toLowerCase() === currentModelId.toLowerCase())
          ? 1
          : 0;
      if (bCurrent !== aCurrent) return bCurrent - aCurrent;
      const aCoding = a.cand.entry.cells.coding !== undefined ? 1 : 0;
      const bCoding = b.cand.entry.cells.coding !== undefined ? 1 : 0;
      if (bCoding !== aCoding) return bCoding - aCoding;
      const tierDiff = difficultyRank(b.cand.effectiveTier) - difficultyRank(a.cand.effectiveTier);
      if (tierDiff !== 0) return tierDiff;
      return a.cand.rowIndex - b.cand.rowIndex;
    });
    const best = sortedSoft[0]!;
    const degradedFrom: ModelDegradationNotice = {
      requestedProviderId: request.currentTarget?.providerId?.trim() || best.cand.provider.id,
      requestedModelId: request.currentTarget?.modelId?.trim() || null,
      effectiveProviderId: best.cand.provider.id,
      effectiveModelId: best.cand.entry.modelId,
      reasonCode: "matrix_soft_capability_fallback",
      reasonSummary: `当前已选模型池无满足 [${best.missingSoftCaps.join(" + ")}] 标签的可用模型，已在已选池内软降级至 ${best.cand.provider.id} / ${best.cand.entry.modelId}（满足基础文本与工具调用）。`,
      capabilityLoss: [...best.missingSoftCaps],
    };
    return finalizeSelection(
      best.cand,
      "matrix_soft_capability_fallback",
      undefined,
      degradedFrom.reasonSummary,
      degradedFrom,
    );
  }

  // ─── Step 6: Terminal Stop Explanation ────────────────────────────────────
  const unselectedMatchingCount = countAnonymousUnselectedMatches();
  const hasCooled = skippedCandidates.some(
    (s) => s.reason === "pool_cooldown" || s.reason === "visited_pool",
  );
  const hasBorrowBlocked = skippedCandidates.some(
    (s) => s.reason === "upward_borrow_disabled",
  );
  const hasMissingCap = skippedCandidates.some(
    (s) => s.reason === "missing_required_capability",
  );
  const actionHint: DispatchActionHint = hasBorrowBlocked
    ? "enable_upward_borrow"
    : hasCooled && !hasMissingCap
      ? "clear_cooldown"
      : "configure_matrix_cell";
  const baseMsg = hasBorrowBlocked
    ? `当前矩阵没有有效难度恰好为 ${difficulty} 的候选，且已关闭向上借档（可开启向上借档或将某格调整为 ${difficulty}）。`
    : hasCooled
      ? `矩阵内符合条件的模型当前均处于冷却或已试池（${skippedCandidates.length} 个候选被跳过）。`
      : `当前矩阵未找到满足 [${matrixRequired.join(" + ") || "通用"}] · ${difficulty} 的可用模型，已停止调度。`;
  const reasonSummary =
    unselectedMatchingCount > 0
      ? `${baseMsg} 在「+ 选择模型」中还有 ${unselectedMatchingCount} 个可用模型未加入，点击打开勾选。`
      : baseMsg;

  return {
    resolved: false,
    selectionSource: "stopped_no_qualified",
    reasonSummary,
    effectiveRequirement,
    fallbackPreview: [],
    skippedCandidates,
    actionHint,
    ...(unselectedMatchingCount > 0 ? { unselectedMatchingCount } : {}),
  };
}

export interface MigrateV2ToV3Input {
  dispatchSchemaVersion?: number;
  dispatchPreset?: DispatchPreset;
  providers: ReadonlyArray<ModelPoolDispatchProvider>;
  capabilityPools?: Partial<NormalizedCapabilityPoolsConfig> | Record<string, unknown>;
  activityRouting?: Partial<NormalizedActivityRoutingConfig> | Record<string, unknown>;
  modelCatalogOverrides?: ModelCatalogOverrides;
  dispatcherAgent?: string;
  dispatcherModel?: string;
  dispatcherEffort?: string;
  workerAgent?: string;
  workerModel?: string;
  workerEffort?: string;
  tierT1Model?: string;
  tierT2Model?: string;
  tierT3Model?: string;
  taskRouting?: Record<SchedulingTaskType, TaskTypeRoutingRule>;
  modelFallbackPolicy?: Partial<ModelFallbackPolicy>;
}

export interface MigrateV2ToV3Result {
  modelPool: ModelPoolConfig;
  deferredOffline: boolean;
  isFreshEmpty: boolean;
  droppedDisabledRules: string[];
}

/**
 * 确定性、幂等无损迁移（v1/v2 → v3.1 能力矩阵）：
 * - 离线/未探测出任何模型时返回 deferredOffline=true，绝不写入空矩阵；
 * - 全新安装且旧配置完全为空时保持 entries=[]（isFreshEmpty=true），交由 Step 1 引导用户显式勾选；
 * - 存量 v1/v2 按 7 级顺序去重播种，保留 capabilityTiers 与 CLI native_image_gen 既有生图路由，彻底丢弃 enabled=false 脏规则。
 */
export function migrateV2ToV3ModelPool(
  input: MigrateV2ToV3Input,
): MigrateV2ToV3Result {
  const dispatchBias: DispatchBias =
    input.dispatchPreset === "quality" || input.dispatchPreset === "economy"
      ? input.dispatchPreset
      : "balanced";
  const hasProbedModels = input.providers.some(
    (p) => Array.isArray(p.models) && p.models.length > 0,
  );
  if (!hasProbedModels) {
    return {
      modelPool: {
        entries: [],
        preferredFamilies: [],
        customTags: [],
        dispatchBias,
        pinnedCoordinator: null,
        newModelPolicy: "catalog_only",
      },
      deferredOffline: true,
      isFreshEmpty: false,
      droppedDisabledRules: [],
    };
  }

  let capabilityPools = normalizeCapabilityPoolsConfig(input.capabilityPools ?? {});
  let activityRouting = normalizeActivityRoutingConfig(
    input.activityRouting ?? {},
    input.dispatchPreset ?? "balanced",
  );
  const overrides = normalizeModelCatalogOverrides(input.modelCatalogOverrides ?? {});

  const hasV2Pools = CAPABILITY_POOL_KEYS.some(
    (k) => capabilityPools[k].length > 0,
  );
  const hasV2ActivityOverride =
    input.activityRouting &&
    typeof input.activityRouting === "object" &&
    Object.values(input.activityRouting as Record<string, unknown>).some((v) => {
      if (!v || typeof v !== "object") return false;
      const rec = v as Record<string, unknown>;
      const pt = rec.preferredTarget as Record<string, unknown> | null | undefined;
      return Boolean(
        rec.enabled === false ||
          (pt && typeof pt.modelId === "string" && pt.modelId.trim().length > 0),
      );
    });
  const hasV1Legacy = Boolean(
    input.workerModel?.trim() ||
      input.dispatcherModel?.trim() ||
      input.tierT1Model?.trim() ||
      input.tierT2Model?.trim() ||
      input.tierT3Model?.trim() ||
      (input.modelFallbackPolicy?.globalFallbacks?.length ?? 0) > 0 ||
      (input.taskRouting &&
        Object.values(input.taskRouting).some(
          (r) => r && (r.providerId.trim() || r.modelId.trim() || (r.fallbacks?.length ?? 0) > 0),
        )),
  );
  const hasCatalogOverrides = Object.keys(overrides).length > 0;

  if ((input.dispatchSchemaVersion ?? 1) < 2 && !hasV2Pools && !hasV2ActivityOverride && hasV1Legacy) {
    const migrated = migrateV1ToV2DispatchConfig(
      {
        dispatcherAgent: input.dispatcherAgent ?? "opencode2",
        dispatcherModel: input.dispatcherModel ?? "",
        dispatcherEffort: input.dispatcherEffort ?? "",
        workerAgent: input.workerAgent ?? "antigravity",
        workerModel: input.workerModel ?? "",
        workerEffort: input.workerEffort ?? "",
        tierT1Model: input.tierT1Model ?? "",
        tierT2Model: input.tierT2Model ?? "",
        tierT3Model: input.tierT3Model ?? "",
        taskRouting: normalizeTaskTypeRoutingConfig(input.taskRouting ?? {}),
        modelFallbackPolicy: normalizeModelFallbackPolicy(input.modelFallbackPolicy ?? {}),
        availableProviders: input.providers,
      },
      input.dispatchPreset ?? "balanced",
    );
    capabilityPools = migrated.capabilityPools;
    activityRouting = migrated.activityRouting;
  }

  if (!hasV2Pools && !hasV2ActivityOverride && !hasV1Legacy && !hasCatalogOverrides) {
    return {
      modelPool: {
        entries: [],
        preferredFamilies: [],
        customTags: [],
        dispatchBias,
        pinnedCoordinator: null,
        newModelPolicy: "catalog_only",
      },
      deferredOffline: false,
      isFreshEmpty: true,
      droppedDisabledRules: [],
    };
  }

  const droppedDisabledRules: string[] = [];
  for (const actId of DISPATCH_ACTIVITY_IDS) {
    if (activityRouting[actId]?.enabled === false) {
      droppedDisabledRules.push(actId);
    }
  }

  const provById = new Map<string, ModelPoolDispatchProvider>();
  for (const p of input.providers) {
    provById.set(p.id, p);
  }
  const v2ImageGenKeys = new Set<string>();
  for (const t of capabilityPools["image_generation:any"] ?? []) {
    v2ImageGenKeys.add(`${t.providerId.trim().toLowerCase()}::${t.modelId.trim().toLowerCase()}`);
  }
  if (
    activityRouting.image_create?.enabled !== false &&
    activityRouting.image_create?.preferredTarget?.modelId?.trim()
  ) {
    const pt = activityRouting.image_create.preferredTarget;
    v2ImageGenKeys.add(`${pt.providerId.trim().toLowerCase()}::${pt.modelId.trim().toLowerCase()}`);
  }

  const seededKeys = new Set<string>();
  const entries: ModelPoolEntry[] = [];

  const seedTarget = (
    target: { providerId?: string; modelId?: string; effort?: string } | null | undefined,
  ) => {
    if (!target) return;
    const providerId = (target.providerId ?? "").trim();
    const modelId = (target.modelId ?? "").trim();
    if (!providerId || !modelId) return;
    const key = `${providerId.toLowerCase()}::${modelId.toLowerCase()}`;
    if (seededKeys.has(key)) return;
    if (entries.length >= 64) return;

    const override =
      overrides[buildModelCatalogKey(providerId, modelId)] ??
      Object.entries(overrides).find(
        ([ok]) => ok.toLowerCase() === key,
      )?.[1] ??
      null;
    if (override?.enabled === false) {
      return;
    }

    const prov = provById.get(providerId);
    const model =
      prov?.models?.find((m) => m.id === modelId) ??
      prov?.models?.find((m) => m.id.toLowerCase() === modelId.toLowerCase()) ??
      null;
    const cliCaps = prov?.capabilities ?? [];
    const builtin = inferBuiltinModelProfile(modelId);
    const effTier: ModelTier = override?.defaultTier ?? builtin.defaultTier;
    const isFree = effTier === "free";
    const baseDiff = modelTierToTaskDifficulty(effTier);

    const effCaps = new Set<string>(
      override?.capabilities && override.capabilities.length > 0
        ? override.capabilities
        : [...builtin.capabilities, ...(model?.probedCapabilities ?? [])],
    );
    const cells: Record<string, TaskDifficulty> = {};
    for (const col of MATRIX_CORE_CAPABILITIES) {
      if (effCaps.has(col)) {
        const capTier = override?.capabilityTiers?.[col] ?? builtin.capabilityTiers?.[col];
        cells[col] = capTier ? modelTierToTaskDifficulty(capTier) : baseDiff;
      }
    }
    // Preserve v2 CLI image_generation routing when CLI has native_image_gen
    if (
      cells.image_generation === undefined &&
      v2ImageGenKeys.has(key) &&
      cliCaps.includes("native_image_gen")
    ) {
      cells.image_generation = baseDiff;
    }

    const contextWindowK =
      override?.contextWindowK !== undefined
        ? override.contextWindowK
        : model?.contextWindowK !== undefined
          ? model.contextWindowK
          : builtin.contextWindowK;
    const meta: ModelMetaOverride = {};
    if (effCaps.has("tool_calling") || override?.capabilities) {
      meta.toolCalling = effCaps.has("tool_calling");
    }
    if (effCaps.has("long_context") || (contextWindowK !== null && contextWindowK >= 200)) {
      meta.longContext = true;
    }
    if (effCaps.has("fast_low_cost")) {
      meta.fastLowCost = true;
    }
    if (contextWindowK !== null && contextWindowK !== undefined) {
      meta.contextWindowK = contextWindowK;
    }

    seededKeys.add(key);
    entries.push({
      providerId,
      modelId,
      cells,
      ...(target.effort?.trim()
        ? { defaultEffort: target.effort.trim() }
        : model?.defaultEffort !== undefined
          ? { defaultEffort: model.defaultEffort }
          : {}),
      ...(Object.keys(meta).length > 0 ? { meta } : {}),
      ...(isFree ? { isFreeTierHint: true } : {}),
    });
  };

  const activePref = (actId: DispatchActivityId) =>
    activityRouting[actId]?.enabled !== false
      ? activityRouting[actId]?.preferredTarget
      : null;

  // 7-stage deterministic seeding order (spec §9.1)
  seedTarget(activePref("explore_decide"));
  for (const t of capabilityPools["reasoning:high"] ?? []) seedTarget(t);
  for (const t of capabilityPools["coding:medium"] ?? []) seedTarget(t);
  seedTarget(activePref("code_build"));
  for (const t of capabilityPools["vision:any"] ?? []) seedTarget(t);
  seedTarget(activePref("ui_visual"));
  for (const t of capabilityPools["image_generation:any"] ?? []) seedTarget(t);
  seedTarget(activePref("image_create"));
  for (const t of capabilityPools["text:low"] ?? []) seedTarget(t);
  seedTarget(activePref("quick_assist"));
  seedTarget(activePref("verify_review"));
  seedTarget(activePref("merge_resolve"));
  seedTarget(activePref("dispatch_coordinate"));

  const coordPref = activePref("dispatch_coordinate");
  const pinnedCoordinator: PinnedCoordinator | null =
    coordPref?.providerId?.trim() &&
    coordPref.modelId?.trim() &&
    seededKeys.has(
      `${coordPref.providerId.trim().toLowerCase()}::${coordPref.modelId.trim().toLowerCase()}`,
    )
      ? {
          providerId: coordPref.providerId.trim(),
          modelId: coordPref.modelId.trim(),
          ...(coordPref.effort?.trim() ? { effort: coordPref.effort.trim() } : {}),
        }
      : null;

  return {
    modelPool: {
      entries,
      preferredFamilies: [],
      customTags: [],
      dispatchBias,
      pinnedCoordinator,
      newModelPolicy: "catalog_only",
    },
    deferredOffline: false,
    isFreshEmpty: false,
    droppedDisabledRules,
  };
}
