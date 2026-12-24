import { z } from "zod";
import type { ModelCapabilityId } from "./capability-dispatch.js";

/** 调度任务类型枚举：决定默认匹配哪套 CLI（Provider）与模型 */
export const SchedulingTaskTypeSchema = z.enum([
  "design",
  "coding",
  "frontend_ui",
  "art_audio",
  "qa_verify",
  "docs_ops",
  "integration",
]);
export type SchedulingTaskType = z.infer<typeof SchedulingTaskTypeSchema>;

export const SCHEDULING_TASK_TYPES: ReadonlyArray<SchedulingTaskType> = [
  "design",
  "coding",
  "frontend_ui",
  "art_audio",
  "qa_verify",
  "docs_ops",
  "integration",
];

/** 合入前异构盲审模式：off=关闭，graded=按轨道与视觉类型智能开启（默认），all=全部开启 */
export const PreMergeReviewModeSchema = z.enum(["off", "graded", "all"]);
export type PreMergeReviewMode = z.infer<typeof PreMergeReviewModeSchema>;

/** 模型能力分档：用于额度切换时的弱模型/免费模型降级底线拦截 */
export const ModelCapabilityTierSchema = z.enum(["t3", "t2", "t1", "free"]);
export type ModelCapabilityTier = z.infer<typeof ModelCapabilityTierSchema>;

/** 单个模型支持的推理档位选项（来自 ACP thought_level / effort 配置） */
export const DiscoveredModelEffortOptionSchema = z.object({
  value: z.string().trim().min(1).max(60),
  name: z.string().trim().min(1).max(120),
});
export type DiscoveredModelEffortOption = z.infer<
  typeof DiscoveredModelEffortOptionSchema
>;

/** 模型本地鉴权状态（仅 OpenCode 支持本地探测，其余标记 unknown） */
export const ModelAuthStatusSchema = z.enum([
  "authenticated",
  "unauthenticated",
  "unknown",
]);
export type ModelAuthStatus = z.infer<typeof ModelAuthStatusSchema>;

const ProbedModelCapabilitySchema = z.union([
  z.enum([
    "text",
    "reasoning",
    "coding",
    "vision",
    "image_generation",
    "video_generation",
    "tool_calling",
    "long_context",
    "fast_low_cost",
  ]),
  z.string().trim().regex(/^custom:[\p{L}\p{N}_-]{1,40}$/u).max(80),
  z.string().trim().regex(/^ext:[a-z0-9._-]+:[a-z0-9._-]+$/i).max(80),
]) as z.ZodType<ModelCapabilityId>;

/** ACP Provider 探测出的基础模型元信息（与推理档位严格分离） */
export const DiscoveredProviderModelSchema = z.object({
  id: z.string().trim().min(1).max(200),
  name: z.string().trim().min(1).max(200),
  group: z.string().trim().min(1).max(120).nullable().optional(),
  displayName: z.string().trim().min(1).max(200).nullable().optional(),
  effortConfigId: z.string().trim().min(1).max(80).nullable().optional(),
  defaultEffort: z.string().trim().max(60).nullable().optional(),
  supportedEfforts: z.array(DiscoveredModelEffortOptionSchema).optional(),
  probedCapabilities: z.array(ProbedModelCapabilitySchema).optional(),
  contextWindowK: z.number().int().min(1).max(10_000).nullable().optional(),
  authStatus: ModelAuthStatusSchema.optional(),
  inPool: z.boolean().optional(),
});
export type DiscoveredProviderModel = z.infer<
  typeof DiscoveredProviderModelSchema
>;

/** 显式备选模型目标 */
export const ModelFallbackTargetSchema = z.object({
  providerId: z.string().trim().min(1).max(120),
  modelId: z.string().trim().min(1).max(200),
  effort: z.string().trim().max(40).optional(),
  tierOverride: z.enum(["t3", "t2", "t1"]).optional(),
});
export type ModelFallbackTarget = z.infer<typeof ModelFallbackTargetSchema>;

/** 额度上限自动切换与跨 CLI 协同交互策略 */
export const ModelFallbackPolicySchema = z.object({
  enabled: z.boolean().default(true),
  autoSameModelCrossProvider: z.boolean().default(true),
  preferSameCli: z.boolean().default(true),
  strictCapabilityFloor: z.boolean().default(true),
  allowUpwardTierBorrow: z.boolean().default(true),
  treatRepeatedRateLimitAsCooldown: z.boolean().default(true),
  safetyBufferPercent: z.number().int().min(0).max(30).default(5),
  streamRetentionDays: z.number().int().min(1).max(365).default(14),
  globalFallbacks: z.array(ModelFallbackTargetSchema).max(8).default([]),
  crossCliConsultEnabled: z.boolean().default(true),
  crossCliDelegateEnabled: z.boolean().default(true),
  autoPreMergeReviewEnabled: z.boolean().default(false),
  preMergeReviewMode: PreMergeReviewModeSchema.default("graded"),
  maxConsultsPerTicket: z.number().int().min(0).max(10).default(3),
  maxDelegatesPerTicket: z.number().int().min(0).max(5).default(2),
});
export type ModelFallbackPolicy = z.infer<typeof ModelFallbackPolicySchema>;

export const DEFAULT_MODEL_FALLBACK_POLICY: ModelFallbackPolicy = {
  enabled: true,
  autoSameModelCrossProvider: true,
  preferSameCli: true,
  strictCapabilityFloor: true,
  allowUpwardTierBorrow: true,
  treatRepeatedRateLimitAsCooldown: true,
  safetyBufferPercent: 5,
  streamRetentionDays: 14,
  globalFallbacks: [],
  crossCliConsultEnabled: true,
  crossCliDelegateEnabled: true,
  autoPreMergeReviewEnabled: false,
  preMergeReviewMode: "graded",
  maxConsultsPerTicket: 3,
  maxDelegatesPerTicket: 2,
};

export const BlindReviewSeveritySchema = z.enum([
  "none",
  "p2",
  "p1",
  "hard_fail",
]);
export type BlindReviewSeverity = z.infer<typeof BlindReviewSeveritySchema>;

export const BlindReviewVerdictSchema = z.enum([
  "approve",
  "request_changes",
  "block",
]);
export type BlindReviewVerdict = z.infer<typeof BlindReviewVerdictSchema>;

export const BlindReviewFindingSchema = z.object({
  file: z.string().optional(),
  severity: BlindReviewSeveritySchema,
  issue: z.string().min(1),
  suggestion: z.string().optional(),
});
export type BlindReviewFinding = z.infer<typeof BlindReviewFindingSchema>;

export const BlindReviewResultSchema = z.object({
  interactionId: z.string(),
  reviewerProviderId: z.string(),
  reviewerModelId: z.string().nullable(),
  verdict: BlindReviewVerdictSchema,
  severity: BlindReviewSeveritySchema,
  summary: z.string(),
  findings: z.array(BlindReviewFindingSchema).default([]),
});
export type BlindReviewResult = z.infer<typeof BlindReviewResultSchema>;

export const ManualHandoffRequestSchema = z
  .object({
    mode: z.enum(["manual", "auto"]).optional().default("manual"),
    providerId: z.string().trim().max(120).optional().default(""),
    modelId: z.string().trim().max(200).optional().default(""),
    modelEffort: z.string().trim().max(40).optional().default(""),
    note: z.string().trim().max(2000).optional().default(""),
  })
  .refine(
    (val) => val.mode === "auto" || val.providerId.trim().length > 0,
    {
      message: "providerId is required when mode is 'manual'",
      path: ["providerId"],
    },
  );
export type ManualHandoffRequest = z.infer<typeof ManualHandoffRequestSchema>;

export const QuotaPoolCooldownSourceSchema = z.enum([
  "runtime_error",
  "usage_probe",
  "manual",
]);
export type QuotaPoolCooldownSource = z.infer<
  typeof QuotaPoolCooldownSourceSchema
>;

/** 订阅额度池冷却记录（精确到 providerId + poolId） */
export const QuotaPoolCooldownSchema = z.object({
  quotaPoolKey: z.string().min(1),
  providerId: z.string().min(1),
  poolId: z.string().min(1),
  exhaustedAt: z.number().int(),
  cooldownUntil: z.number().int(),
  resetHint: z.string().nullable().default(null),
  lastError: z.string().default(""),
  source: QuotaPoolCooldownSourceSchema.default("runtime_error"),
});
export type QuotaPoolCooldown = z.infer<typeof QuotaPoolCooldownSchema>;

export const SchedulingInteractionKindSchema = z.enum([
  "handoff",
  "consult",
  "review",
  "delegate",
]);
export type SchedulingInteractionKind = z.infer<
  typeof SchedulingInteractionKindSchema
>;

/** 统一模型/CLI 切换模式（Worker 与总控共用） */
export const ModelSwitchModeSchema = z.enum([
  "same_cli_hot_switch",
  "same_cli_restart",
  "cross_cli_handoff",
]);
export type ModelSwitchMode = z.infer<typeof ModelSwitchModeSchema>;

/** 运行中总控挂起等待本轮结束后生效的模型/CLI 切换意图 */
export const PendingCoordinatorSwitchSchema = z.object({
  scope: z.enum(["project", "global"]),
  projectId: z.string().min(1).nullable(),
  fromProviderId: z.string().min(1),
  fromModelId: z.string().nullable(),
  toProviderId: z.string().min(1),
  toModelId: z.string().nullable(),
  mode: ModelSwitchModeSchema,
  reason: z.string().min(1),
  requestedAt: z.number().int(),
});
export type PendingCoordinatorSwitch = z.infer<
  typeof PendingCoordinatorSwitchSchema
>;

/** 跨 CLI / 同 CLI 模型切换与协作成交记录 */
export const SchedulingInteractionSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  ticketId: z.string().min(1),
  kind: SchedulingInteractionKindSchema,
  fromAssignmentId: z.string().nullable(),
  toAssignmentId: z.string().nullable(),
  fromProviderId: z.string().min(1),
  fromModelId: z.string().nullable(),
  toProviderId: z.string().min(1),
  toModelId: z.string().nullable(),
  fromSeq: z.number().int().min(0),
  toSeq: z.number().int().min(0),
  gitSha: z.string().nullable(),
  reason: z.string(),
  summaryJson: z.string(),
  createdAt: z.number().int(),
});
export type SchedulingInteraction = z.infer<
  typeof SchedulingInteractionSchema
>;

/** 单类任务的 CLI / 模型路由规则 */
export const TaskTypeRoutingRuleSchema = z.object({
  enabled: z.boolean().default(true),
  providerId: z.string().trim().max(120).default(""),
  modelId: z.string().trim().max(200).default(""),
  effort: z.string().trim().max(40).optional(),
  fallbacks: z.array(ModelFallbackTargetSchema).max(6).optional(),
});
export type TaskTypeRoutingRule = z.infer<typeof TaskTypeRoutingRuleSchema>;

/** 全量按任务类型路由配置（缺失的 key 回落全局默认 Worker CLI/模型） */
export const TaskTypeRoutingConfigSchema = z
  .object({
    design: TaskTypeRoutingRuleSchema.optional(),
    coding: TaskTypeRoutingRuleSchema.optional(),
    frontend_ui: TaskTypeRoutingRuleSchema.optional(),
    art_audio: TaskTypeRoutingRuleSchema.optional(),
    qa_verify: TaskTypeRoutingRuleSchema.optional(),
    docs_ops: TaskTypeRoutingRuleSchema.optional(),
    integration: TaskTypeRoutingRuleSchema.optional(),
  })
  .strict();
export type TaskTypeRoutingConfig = z.infer<typeof TaskTypeRoutingConfigSchema>;

export interface SchedulingTaskTypeMeta {
  id: SchedulingTaskType;
  label: string;
  shortLabel: string;
  description: string;
  recommendedTier: "t1" | "t2" | "t3";
}

export const SCHEDULING_TASK_TYPE_META: ReadonlyArray<SchedulingTaskTypeMeta> = [
  {
    id: "design",
    label: "策划与方案设计",
    shortLabel: "策划/设计",
    description: "玩法数值、系统架构、PRD 策划案、竞品与技术调研",
    recommendedTier: "t2",
  },
  {
    id: "coding",
    label: "核心编程与后端",
    shortLabel: "编程/后端",
    description: "业务逻辑、服务端接口、协议模型、数据库与核心引擎",
    recommendedTier: "t2",
  },
  {
    id: "frontend_ui",
    label: "前端与界面视觉",
    shortLabel: "前端/UI",
    description: "页面组件、HUD 布局、交互体验、主题样式与动效打磨",
    recommendedTier: "t2",
  },
  {
    id: "art_audio",
    label: "美术与视听资产",
    shortLabel: "美术/音视频",
    description: "原画图标、贴图着色器、动效粒子、音效与 BGM 资产",
    recommendedTier: "t2",
  },
  {
    id: "qa_verify",
    label: "测试验收与排错",
    shortLabel: "测试/排错",
    description: "Bug 排查修复、自动化单测、Playwright 验收与回归审计",
    recommendedTier: "t2",
  },
  {
    id: "docs_ops",
    label: "文档与轻量运维",
    shortLabel: "文档/运维",
    description: "Wiki 整理、文档说明、文案润色、汇总梳理与发版配置",
    recommendedTier: "t1",
  },
  {
    id: "integration",
    label: "合入冲突与集成 (L1)",
    shortLabel: "合入集成",
    description: "Worktree 合并冲突自动消解与门禁集成修复",
    recommendedTier: "t2",
  },
];

export function getSchedulingTaskTypeMeta(
  taskType: SchedulingTaskType,
): SchedulingTaskTypeMeta {
  return (
    SCHEDULING_TASK_TYPE_META.find((item) => item.id === taskType) ??
    SCHEDULING_TASK_TYPE_META[1]!
  );
}

function sanitizeFallbackTargets(
  rawList: unknown,
  maxItems: number,
): ModelFallbackTarget[] {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set<string>();
  const out: ModelFallbackTarget[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const providerId =
      typeof rec.providerId === "string" ? rec.providerId.trim().slice(0, 120) : "";
    const modelId =
      typeof rec.modelId === "string" ? rec.modelId.trim().slice(0, 200) : "";
    if (!providerId || !modelId) continue;
    const effort =
      typeof rec.effort === "string" ? rec.effort.trim().slice(0, 40) : "";
    const dedupeKey = `${providerId}::${modelId}::${effort}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const tierOverride =
      rec.tierOverride === "t3" || rec.tierOverride === "t2" || rec.tierOverride === "t1"
        ? rec.tierOverride
        : undefined;
    const entry: ModelFallbackTarget = { providerId, modelId };
    if (effort) {
      entry.effort = effort;
    }
    if (tierOverride) {
      entry.tierOverride = tierOverride;
    }
    out.push(entry);
    if (out.length >= maxItems) break;
  }
  return out;
}

/** 规范化额度上限自动切换策略，兼容缺失或损坏字段 */
export function normalizeModelFallbackPolicy(raw: unknown): ModelFallbackPolicy {
  const source =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const safetyRaw = Number(source.safetyBufferPercent);
  const retentionRaw = Number(source.streamRetentionDays);
  const consultMaxRaw = Number(source.maxConsultsPerTicket);
  const delegateMaxRaw = Number(source.maxDelegatesPerTicket);
  const rawMode = source.preMergeReviewMode;
  const parsedMode = PreMergeReviewModeSchema.safeParse(rawMode);
  const hasExplicitLegacyFlag = typeof source.autoPreMergeReviewEnabled === "boolean";
  const resolvedPreMergeReviewMode: PreMergeReviewMode = parsedMode.success
    ? parsedMode.data
    : hasExplicitLegacyFlag
      ? source.autoPreMergeReviewEnabled === true
        ? "all"
        : "off"
      : DEFAULT_MODEL_FALLBACK_POLICY.preMergeReviewMode;
  const resolvedAutoPreMergeFlag =
    resolvedPreMergeReviewMode === "all" ||
    (resolvedPreMergeReviewMode === "graded" && source.autoPreMergeReviewEnabled === true);
  return {
    enabled: source.enabled !== false,
    autoSameModelCrossProvider: source.autoSameModelCrossProvider !== false,
    preferSameCli: source.preferSameCli !== false,
    strictCapabilityFloor: source.strictCapabilityFloor !== false,
    allowUpwardTierBorrow: source.allowUpwardTierBorrow !== false,
    treatRepeatedRateLimitAsCooldown:
      source.treatRepeatedRateLimitAsCooldown !== false,
    safetyBufferPercent: Number.isFinite(safetyRaw)
      ? Math.max(0, Math.min(30, Math.round(safetyRaw)))
      : DEFAULT_MODEL_FALLBACK_POLICY.safetyBufferPercent,
    streamRetentionDays: Number.isFinite(retentionRaw)
      ? Math.max(1, Math.min(365, Math.round(retentionRaw)))
      : DEFAULT_MODEL_FALLBACK_POLICY.streamRetentionDays,
    globalFallbacks: sanitizeFallbackTargets(source.globalFallbacks, 8),
    crossCliConsultEnabled: source.crossCliConsultEnabled !== false,
    crossCliDelegateEnabled: source.crossCliDelegateEnabled !== false,
    autoPreMergeReviewEnabled: resolvedAutoPreMergeFlag,
    preMergeReviewMode: resolvedPreMergeReviewMode,
    maxConsultsPerTicket: Number.isFinite(consultMaxRaw)
      ? Math.max(0, Math.min(10, Math.round(consultMaxRaw)))
      : DEFAULT_MODEL_FALLBACK_POLICY.maxConsultsPerTicket,
    maxDelegatesPerTicket: Number.isFinite(delegateMaxRaw)
      ? Math.max(0, Math.min(5, Math.round(delegateMaxRaw)))
      : DEFAULT_MODEL_FALLBACK_POLICY.maxDelegatesPerTicket,
  };
}

/** 提取规范化模型标识（剥离池前缀如 google-ai-plan/ 或 opencode-go/，保留核心版本与变体） */
export function normalizeCanonicalModelId(modelId: string | null | undefined): string {
  const trimmed = (modelId ?? "").trim().toLowerCase();
  if (!trimmed) return "";
  const slashIdx = trimmed.indexOf("/");
  const slug = slashIdx >= 0 ? trimmed.slice(slashIdx + 1).trim() : trimmed;
  return slug;
}

/** 剥离尾部推理档位后缀（仅作次级等价匹配参考，不替代精确 Canonical 匹配） */
export function stripModelVariantSuffix(slug: string): string {
  return slug.replace(/(?::|-(?:low|medium|high|minimal|thinking))$/i, "").trim();
}

/** 判断模型是否为明确标示的免费/受限档位模型 */
export function isModelFreeTier(modelId: string | null | undefined): boolean {
  const slug = normalizeCanonicalModelId(modelId);
  const full = (modelId ?? "").trim().toLowerCase();
  if (!slug && !full) return false;
  return (
    /(?:^|[-_/:])free(?:$|[-_/:])/i.test(full) ||
    /\bfree\b/i.test(slug) ||
    full === "opencode/big-pickle" ||
    slug === "big-pickle"
  );
}

/**
 * 确定性推导模型能力档位：
 * - free: 明确免费/限速档（例如 *-free、big-pickle）
 * - t1: 轻量快速档（flash / haiku / mini / nano / lite / hydrogen / instant）
 * - t3: 旗舰深度推理/工程档（opus / pro / max / ultra / neon / carbon / sonnet-5 / gpt-5 / o3 / o1 / r1）
 * - t2: 标准主力档（未命中的均衡模型默认归为 t2）
 */
export function inferModelCapabilityTier(
  modelId: string | null | undefined,
): ModelCapabilityTier {
  if (isModelFreeTier(modelId)) {
    return "free";
  }
  const slug = normalizeCanonicalModelId(modelId);
  if (!slug) {
    return "t2";
  }
  if (
    /(?:^|[-_.])(flash-lite|flash|haiku|mini|nano|small|lite|instant|hydrogen)(?:$|[-_.])/i.test(
      slug,
    )
  ) {
    return "t1";
  }
  if (
    /(?:opus|ultra|max\b|gemini-4-neon|gemini-4-carbon|sonnet-5|claude-4\.5-sonnet|gpt-5|\bo3\b|\bo1\b|\br1\b|deepseek-reasoner|\bpro\b)/i.test(
      slug,
    )
  ) {
    return "t3";
  }
  return "t2";
}

export function capabilityTierRank(tier: ModelCapabilityTier): number {
  switch (tier) {
    case "free":
      return 0;
    case "t1":
      return 1;
    case "t2":
      return 2;
    case "t3":
      return 3;
  }
}

export function compareCapabilityTiers(
  a: ModelCapabilityTier,
  b: ModelCapabilityTier,
): number {
  return capabilityTierRank(a) - capabilityTierRank(b);
}

/**
 * 计算工单允许切换的最低能力底线：
 * - docs_ops 允许 t1（除非工单明确升级为 t2/t3）
 * - 工单已明确分档为 t3 时要求 t3 旗舰档位
 * - 其余研发/策划/前端/测试/集成任务至少要求 t2，拦截弱模型与免费模型降级
 */
export function resolveTaskRequiredCapabilityTier(input: {
  taskType?: SchedulingTaskType | null;
  primaryModelId?: string | null;
  ticketModelTier?: "t1" | "t2" | "t3" | null;
}): "t1" | "t2" | "t3" {
  const taskType = input.taskType ?? "coding";
  const metaTier = getSchedulingTaskTypeMeta(taskType).recommendedTier;
  if (input.ticketModelTier === "t3") {
    return "t3";
  }
  const primaryInferred = input.primaryModelId
    ? inferModelCapabilityTier(input.primaryModelId)
    : null;
  if (primaryInferred === "t3" && metaTier !== "t1") {
    return "t2";
  }
  return metaTier;
}

/** 规范化并补齐任务类型路由表，兼容历史空对象或未知键 */
export function normalizeTaskTypeRoutingConfig(
  raw: unknown,
): Record<SchedulingTaskType, TaskTypeRoutingRule> {
  const source =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const result = {} as Record<SchedulingTaskType, TaskTypeRoutingRule>;
  for (const key of SCHEDULING_TASK_TYPES) {
    const entry = source[key];
    if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      const obj = entry as Record<string, unknown>;
      const fallbacks = sanitizeFallbackTargets(obj.fallbacks, 6);
      const effort =
        typeof obj.effort === "string" ? obj.effort.trim().slice(0, 40) : "";
      const rule: TaskTypeRoutingRule = {
        enabled: obj.enabled !== false,
        providerId:
          typeof obj.providerId === "string" ? obj.providerId.trim().slice(0, 120) : "",
        modelId:
          typeof obj.modelId === "string" ? obj.modelId.trim().slice(0, 200) : "",
      };
      if (effort) {
        rule.effort = effort;
      }
      if (fallbacks.length > 0) {
        rule.fallbacks = fallbacks;
      }
      result[key] = rule;
    } else {
      result[key] = {
        enabled: true,
        providerId: "",
        modelId: "",
      };
    }
  }
  return result;
}

/**
 * 根据显式 taskType 或工单任务活动/方向/标题/授权范围确定性识别任务类型。
 * 优先级：explicitTaskType > integration > art_audio > qa_verify > frontend_ui > design > docs_ops > coding。
 */
export function classifySchedulingTaskType(input: {
  explicitTaskType?: string | null;
  roleLabel?: string | null;
  title?: string | null;
  mandate?: string | null;
}): SchedulingTaskType {
  const explicit = input.explicitTaskType?.trim();
  if (explicit) {
    const parsed = SchedulingTaskTypeSchema.safeParse(explicit);
    if (parsed.success) {
      return parsed.data;
    }
  }

  const role = (input.roleLabel ?? "").trim();
  const title = (input.title ?? "").trim();
  const mandate = (input.mandate ?? "").trim();
  const roleAndTitle = `${role} ${title}`;
  const full = `${role} ${title} ${mandate.slice(0, 400)}`;

  // 1. 合入冲突 / L1 集成
  if (/\b(integrator|merge.?conflict|l1)\b|合并冲突|合入冲突|集成修复/i.test(roleAndTitle)) {
    return "integration";
  }

  // 2. 强任务活动/方向命中优先（避免标题中附带词造成误判）
  if (/美术|原画|音频|音效|音乐|动效师|视觉资产|\b(art|artist|audio|sound|vfx|shader|music)\b/i.test(role)) {
    return "art_audio";
  }
  if (/测试|验收|\b(qa|tester|verifier|debugger|audit)\b/i.test(role)) {
    return "qa_verify";
  }
  if (/前端|视觉|交互|\b(frontend|ui|ux|visual)\b/i.test(role)) {
    return "frontend_ui";
  }
  if (/策划|调研|分析|架构师|\b(designer|design|planner|research|analyst|architect)\b/i.test(role)) {
    return "design";
  }
  if (/文档|文案|运维|发布|\b(docs|writer|ops|release)\b/i.test(role)) {
    return "docs_ops";
  }
  if (/程序|后端|全栈|调度|开发|引擎|\b(backend|fullstack|full-stack|scheduling|engineer|developer|coder|core)\b/i.test(role)) {
    // 若角色是通用「开发」或「全栈」，进一步结合标题识别明显专项任务
    if (/前端|UI|UX|样式|视觉|界面|布局|HUD|CSS|组件|主题|配色/i.test(title) && !/后端|服务端|数据库|调度|API|路由/i.test(title)) {
      return "frontend_ui";
    }
    if (/QA|测试|验收|Playwright|回归|排错|排查|修复|Bug/i.test(title) && !/新功能|新增|设计落地|架构/i.test(title)) {
      return "qa_verify";
    }
    if (/美术|原画|图标|贴图|音效|BGM|音乐|音频|Shader/i.test(title)) {
      return "art_audio";
    }
    if (/文档|Wiki|文案|说明|README|CHANGELOG/i.test(title) && !/接口|后端|前端|代码|修复/i.test(title)) {
      return "docs_ops";
    }
    return "coding";
  }

  // 3. 无明确任务活动/方向时按标题与正文综合判定
  if (/美术|原画|图标|贴图|立绘|特效|音效|BGM|音频|音乐|shader/i.test(roleAndTitle)) {
    return "art_audio";
  }
  if (/QA|测试|验收|回归|排查|排错|Playwright|vitest|bug|修复/i.test(roleAndTitle) && !/新增|新需求|设计落地/i.test(roleAndTitle)) {
    return "qa_verify";
  }
  if (/前端|UI|UX|界面|视觉|样式|CSS|布局|HUD|主题|动效|菜单/i.test(roleAndTitle) && !/后端|数据库|调度|服务端|API/i.test(roleAndTitle)) {
    return "frontend_ui";
  }
  if (/策划|玩法|数值|关卡|剧情|PRD|调研|盘点|分析报告|设计方案/i.test(roleAndTitle)) {
    return "design";
  }
  if (/文档|Wiki|知识库|文案|说明|汇总|梳理|README|CHANGELOG|发版/i.test(roleAndTitle) && !/开发|实现|后端|前端|接口|修复|Bug/i.test(full)) {
    return "docs_ops";
  }
  if (/合并冲突|合入冲突|integrator/i.test(full)) {
    return "integration";
  }

  return "coding";
}

const KNOWN_MODEL_GROUP_LABELS: Readonly<Record<string, string>> = {
  "google-ai-plan": "Google AI Plan",
  "opencode-go": "OpenCode Go",
  opencode: "OpenCode",
};

function formatModelGroupPrefix(prefix: string): string {
  const clean = prefix.trim();
  if (!clean) return "";
  const mapped = KNOWN_MODEL_GROUP_LABELS[clean.toLowerCase()];
  if (mapped) return mapped;
  return clean
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/** 提取模型的原始展示名称与所属渠道分组（避免把渠道前缀或档位后缀混入名称） */
export function parseModelDisplayMeta(
  id: string,
  rawName: string,
): { displayName: string; group: string | null } {
  const cleanId = (id ?? "").trim();
  const cleanRaw = (rawName ?? "").trim();
  const sepIdx = cleanRaw.indexOf(" / ");
  if (sepIdx > 0) {
    const group = cleanRaw.slice(0, sepIdx).trim();
    const displayName = cleanRaw.slice(sepIdx + 3).trim();
    if (displayName) {
      return {
        displayName,
        group: group || null,
      };
    }
  }
  const slashIdx = cleanId.indexOf("/");
  const group =
    slashIdx > 0 ? formatModelGroupPrefix(cleanId.slice(0, slashIdx)) || null : null;
  return {
    displayName: cleanRaw || cleanId,
    group,
  };
}

/**
 * 将历史遗留的组合式模型 ID（例如 `gemini-4-neon-high` 或 `claude-opus-5-5:low`）
 * 归一化拆分为干净的基础模型 ID + 独立推理档位值。
 */
export function normalizeLegacyModelSelection(
  rawModelId: string,
  rawEffort: string,
  models: ReadonlyArray<DiscoveredProviderModel>,
): {
  modelId: string;
  effort: string;
  matchedModel: DiscoveredProviderModel | null;
} {
  const modelId = (rawModelId ?? "").trim();
  const effort = (rawEffort ?? "").trim();
  if (!modelId) {
    return { modelId: "", effort, matchedModel: null };
  }

  const exact = models.find((m) => m.id === modelId);
  if (exact) {
    return { modelId: exact.id, effort, matchedModel: exact };
  }

  if (!effort) {
    const lowerRaw = modelId.toLowerCase();
    for (const model of models) {
      const efforts = model.supportedEfforts;
      if (!efforts || efforts.length === 0) continue;
      const lowerBase = model.id.toLowerCase();
      for (const opt of efforts) {
        const lowerOpt = opt.value.toLowerCase();
        if (
          lowerRaw === `${lowerBase}-${lowerOpt}` ||
          lowerRaw === `${lowerBase}:${lowerOpt}`
        ) {
          return {
            modelId: model.id,
            effort: opt.value,
            matchedModel: model,
          };
        }
      }
    }
  }

  return { modelId, effort, matchedModel: null };
}
