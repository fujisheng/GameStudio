import {
  BUILTIN_MODEL_CAPABILITIES,
  CAPABILITY_POOL_KEYS,
  DISPATCH_ACTIVITY_IDS,
  DISPATCH_ACTIVITY_PROFILES,
  buildModelCatalogKey,
  compareModelTiers,
  getEffectiveModelTierForCapability,
  getPresetDefaultDifficulty,
  migrateV1ToV2DispatchConfig,
  modelTierRank,
  normalizeActivityRoutingConfig,
  normalizeCapabilityPoolsConfig,
  normalizeModelCatalogOverrides,
  normalizeModelFallbackPolicy,
  normalizeTaskTypeRoutingConfig,
  resolveEffectiveModelCatalogEntry,
  type BuiltinModelCapability,
  type CapabilityPoolKey,
  type DispatchActivityId,
  type DispatchPreset,
  type DispatchSelectionSource,
  type DispatchSkipReason,
  type EffectiveModelCatalogEntry,
  type ModelCapabilityId,
  type ModelFallbackPolicy,
  type ModelTier,
  type NonFreeModelTier,
  type NormalizedActivityRoutingConfig,
  type NormalizedCapabilityPoolsConfig,
  type PoolCandidateTarget,
  type ProviderCapabilityId,
  type QuotaPoolCooldown,
  type TaskDifficulty,
} from "@gamestudio/protocol";
import type {
  DiscoveredProviderInfo,
  EffectiveModelCatalogResponse,
  ProviderCatalogSummary,
  StudioSettings,
} from "./api";
import {
  MODEL_CAPABILITY_SHORT_LABELS,
  MODEL_TIER_LABELS,
  getModelCapabilityShortLabel,
} from "./capability-dispatch-labels";

export {
  MODEL_CAPABILITY_SHORT_LABELS,
  MODEL_TIER_LABELS,
  getModelCapabilityShortLabel,
};

export const MODEL_CAPABILITY_LABELS: Readonly<Record<BuiltinModelCapability, string>> = {
  text: "文本",
  reasoning: "推理",
  coding: "编码",
  vision: "视觉",
  image_generation: "生图",
  video_generation: "生视频",
  tool_calling: "工具",
  long_context: "长上下文",
  fast_low_cost: "轻量低成本",
};

export const MODEL_CATALOG_FILTER_CAPABILITIES: ReadonlyArray<BuiltinModelCapability> = [
  "reasoning",
  "coding",
  "vision",
  "image_generation",
  "long_context",
  "fast_low_cost",
];

export const PROVIDER_CAPABILITY_LABELS: Readonly<
  Record<ProviderCapabilityId, string>
> = {
  acp_image_input: "传图",
  workspace_edit: "工作区",
  mcp_tools: "MCP",
  effort_control: "推理强度",
  in_session_switch: "热切",
  native_image_gen: "生图工具",
  native_video_gen: "视频工具",
  multi_pool_quota: "多池",
};

export const TASK_DIFFICULTY_LABELS: Readonly<Record<TaskDifficulty, string>> = {
  low: "简单",
  medium: "常规",
  high: "复杂",
};

export const DISPATCH_PRESET_OPTIONS: ReadonlyArray<{
  value: DispatchPreset;
  label: string;
  description: string;
}> = [
  {
    value: "balanced",
    label: "均衡推荐",
    description: "探索与决策默认复杂档，编码/界面/统筹默认常规档，文档与快答默认简单档。",
  },
  {
    value: "quality",
    label: "质量优先",
    description: "编码、界面、排错盲审与冲突合入均优先使用复杂高阶档，最大化交付质量。",
  },
  {
    value: "economy",
    label: "省流快速",
    description: "统筹与文档优先使用简单轻量档，常规任务保持主力档，失败重试时自动升档。",
  },
  {
    value: "custom",
    label: "自定义",
    description: "已手动调整能力梯队或任务活动规则，保留当前自定义配置。",
  },
];

export interface CapabilityLadderMeta {
  key: CapabilityPoolKey;
  title: string;
  description: string;
  minTier: NonFreeModelTier | null;
  requiredCap: ModelCapabilityId;
  emptyHint: string;
}

export const CAPABILITY_LADDER_META: Readonly<
  Record<CapabilityPoolKey, CapabilityLadderMeta>
> = {
  "reasoning:high": {
    key: "reasoning:high",
    title: "深度决策",
    description: "高阶推理、架构规划与复杂排错",
    minTier: "high",
    requiredCap: "reasoning",
    emptyHint: "未指定顺位，自动从已启用的高阶推理模型按健康度与能力打分优选。",
  },
  "coding:medium": {
    key: "coding:medium",
    title: "主力编码",
    description: "常规代码实现、重构与工具调用",
    minTier: "medium",
    requiredCap: "coding",
    emptyHint: "未指定顺位，自动从已启用的主力编码模型按健康度与能力打分优选。",
  },
  "text:low": {
    key: "text:low",
    title: "轻量快速",
    description: "文档梳理、摘要汇总与轻量问答",
    minTier: "low",
    requiredCap: "text",
    emptyHint: "未指定顺位，自动从已启用的轻量低成本模型优选。",
  },
  "vision:any": {
    key: "vision:any",
    title: "视觉理解",
    description: "界面截图读图、设计稿还原与视觉盲审",
    minTier: null,
    requiredCap: "vision",
    emptyHint: "未指定顺位，自动从已启用的视觉模型（优先支持协议传图的 CLI）优选。",
  },
  "image_generation:any": {
    key: "image_generation:any",
    title: "图像生成",
    description: "原生生图模型或具备生图工具的 CLI",
    minTier: null,
    requiredCap: "image_generation",
    emptyHint: "未指定顺位，自动匹配原生生图模型或具备生图工具的 CLI；均不可用时显式提示降级。",
  },
};

export const DISPATCH_SKIP_REASON_LABELS: Readonly<
  Record<DispatchSkipReason, string>
> = {
  provider_unavailable: "CLI 不可用",
  model_disabled: "模型已禁用",
  pool_cooldown: "额度池冷却中",
  budget_exceeded: "超出每日预算",
  visited_pool: "本轮已试过",
  same_pool: "同受限额度池",
  missing_model_capability: "缺少模型能力",
  missing_cli_capability: "缺少 CLI 能力",
  free_tier_blocked: "免费档已拦截",
  below_tier_floor: "低于档位底线",
  not_heterogeneous: "非异构模型",
  not_in_pool: "未入选我的模型",
  missing_required_capability: "矩阵未勾选所需能力",
  below_difficulty_floor: "低于任务难度底线",
  upward_borrow_disabled: "已关闭向上借档",
  context_window_too_small: "上下文窗口不足",
};

export const DISPATCH_SOURCE_LABELS: Readonly<
  Record<DispatchSelectionSource, string>
> = {
  explicit_override: "显式指定",
  same_cli_same_model_pool: "同 CLI 换池接力",
  cross_cli_same_model: "跨 CLI 同款接力",
  activity_preferred: "活动首选",
  capability_pool_ladder: "能力梯队顺位",
  tier_upward_borrow: "同能力向上借档",
  auto_scored_catalog: "自动能力匹配",
  stopped_no_qualified: "无合格候选（已止损）",
  matrix_exact_match: "矩阵精准匹配",
  matrix_upward_borrow: "矩阵向上借档",
  matrix_quality_bias: "矩阵质量优先",
  matrix_economy_fast: "矩阵省流优先",
  matrix_retry_effort_bump: "矩阵重试升档",
  matrix_downgrade_fallback: "矩阵可控降级",
  matrix_soft_capability_fallback: "池内软能力降级",
  stopped_matrix_empty: "我的模型矩阵为空",
};

export function getModelCapabilityLabel(cap: ModelCapabilityId): string {
  if (cap in MODEL_CAPABILITY_LABELS) {
    return MODEL_CAPABILITY_LABELS[cap as BuiltinModelCapability];
  }
  return cap.replace(/^(?:ext|custom):/i, "");
}

export function getBuiltinCapabilitiesOrdered(): ReadonlyArray<BuiltinModelCapability> {
  return BUILTIN_MODEL_CAPABILITIES;
}

export function formatProviderShortLabel(
  providerId: string,
  providers: ReadonlyArray<{ id: string; displayName: string }>,
): string {
  const found = providers.find((p) => p.id === providerId);
  const raw = (found?.displayName || providerId).trim();
  return raw.replace(/\s+ACP$/i, "").trim() || providerId;
}

function inferFallbackProviderCapabilities(
  prov: DiscoveredProviderInfo,
): ProviderCapabilityId[] {
  if (Array.isArray(prov.capabilities) && prov.capabilities.length > 0) {
    return prov.capabilities;
  }
  const caps: ProviderCapabilityId[] = ["workspace_edit"];
  if (prov.supportsHttpMcp || prov.supportsStdioMcp) caps.push("mcp_tools");
  if (prov.supportsImagePrompt) caps.push("acp_image_input");
  if (
    prov.supportsEffort ||
    prov.thoughtConfigOptionId ||
    prov.models?.some((m) => (m.supportedEfforts?.length ?? 0) > 0)
  ) {
    caps.push("effort_control");
  }
  if (prov.id === "opencode2" || prov.id === "antigravity") {
    caps.push("in_session_switch", "multi_pool_quota");
  }
  return caps;
}

/** 在 /api/runtime/model-catalog 尚未返回或旧测试未 Mock 时，由 providers + settings 本地派生有效目录 */
export function buildFallbackCatalogFromProviders(
  providers: ReadonlyArray<DiscoveredProviderInfo>,
  settings: Partial<StudioSettings> | null | undefined,
): EffectiveModelCatalogResponse {
  const overrides = normalizeModelCatalogOverrides(
    settings?.modelCatalogOverrides ?? {},
  );
  const preset: DispatchPreset = settings?.dispatchPreset ?? "balanced";
  const schemaVersion: 1 | 2 | 3 =
    settings?.dispatchSchemaVersion === 3
      ? 3
      : settings?.dispatchSchemaVersion === 2
        ? 2
        : 1;

  const providerSummaries: ProviderCatalogSummary[] = [];
  const models: EffectiveModelCatalogEntry[] = [];

  for (const prov of providers) {
    const cliCaps = inferFallbackProviderCapabilities(prov);
    const provModels = Array.isArray(prov.models) ? prov.models : [];
    providerSummaries.push({
      id: prov.id,
      displayName: prov.displayName,
      available: prov.available,
      version: prov.version ?? null,
      supportsHttpMcp: Boolean(prov.supportsHttpMcp),
      supportsStdioMcp: Boolean(prov.supportsStdioMcp),
      supportsImagePrompt:
        prov.supportsImagePrompt === true || cliCaps.includes("acp_image_input"),
      supportsEffort:
        prov.supportsEffort === true ||
        provModels.some((m) => (m.supportedEfforts?.length ?? 0) > 0),
      defaultModelId: prov.defaultModelId ?? null,
      capabilities: cliCaps,
      modelCount: provModels.length,
      ...(prov.error !== undefined ? { error: prov.error } : {}),
    });

    for (const model of provModels) {
      const poolPrefix = model.id.includes("/")
        ? model.id.split("/")[0]?.trim() || "default"
        : prov.id === "antigravity"
          ? /claude|opus|sonnet|haiku/i.test(model.id)
            ? "3p"
            : "gemini"
          : "default";
      const override = overrides[buildModelCatalogKey(prov.id, model.id)] ?? null;
      models.push(
        resolveEffectiveModelCatalogEntry({
          providerId: prov.id,
          model,
          poolId: poolPrefix,
          cliCapabilities: cliCaps,
          override,
        }),
      );
    }
  }

  let capabilityPools: NormalizedCapabilityPoolsConfig;
  let activityRouting: NormalizedActivityRoutingConfig;
  if (schemaVersion === 2 || settings?.capabilityPools || settings?.activityRouting) {
    capabilityPools = normalizeCapabilityPoolsConfig(settings?.capabilityPools ?? {});
    activityRouting = normalizeActivityRoutingConfig(
      settings?.activityRouting ?? {},
      preset,
    );
  } else if (settings) {
    const migrated = migrateV1ToV2DispatchConfig(
      {
        dispatcherAgent: settings.dispatcherAgent ?? "opencode2",
        dispatcherModel: settings.dispatcherModel ?? "",
        dispatcherEffort: settings.dispatcherEffort ?? "",
        workerAgent: settings.workerAgent ?? "antigravity",
        workerModel: settings.workerModel ?? "",
        workerEffort: settings.workerEffort ?? "",
        tierT1Model: settings.tierT1Model ?? "",
        tierT2Model: settings.tierT2Model ?? "",
        tierT3Model: settings.tierT3Model ?? "",
        taskRouting: normalizeTaskTypeRoutingConfig(settings.taskRouting),
        modelFallbackPolicy: normalizeModelFallbackPolicy(
          settings.modelFallbackPolicy,
        ),
        availableProviders: providers,
      },
      preset,
    );
    capabilityPools = migrated.capabilityPools;
    activityRouting = migrated.activityRouting;
  } else {
    capabilityPools = normalizeCapabilityPoolsConfig({});
    activityRouting = normalizeActivityRoutingConfig({}, preset);
  }

  return {
    providers: providerSummaries,
    models,
    overrides,
    dispatchSchemaVersion: schemaVersion,
    dispatchPreset: preset,
    capabilityPools,
    activityRouting,
    ...(settings?.modelPool ? { modelPool: settings.modelPool } : {}),
    cooldowns: [],
    poolBufferExhaustedKeys: [],
    dailyBudgetExceeded: false,
  };
}

/** 切换策略预设时批量更新 8 类活动的默认难度，保留用户已配置的启停/首选/允许 CLI */
export function applyPresetToActivityRouting(
  current: NormalizedActivityRoutingConfig,
  preset: Exclude<DispatchPreset, "custom">,
): NormalizedActivityRoutingConfig {
  const next = {} as NormalizedActivityRoutingConfig;
  for (const actId of DISPATCH_ACTIVITY_IDS) {
    const prev = current[actId];
    next[actId] = {
      ...prev,
      enabled: prev?.enabled ?? true,
      defaultDifficulty: getPresetDefaultDifficulty(actId, preset),
    };
  }
  return next;
}

/** 校验某条能力梯队中的候选目标是否满足最低档位与硬能力，返回中文风险提示或 null */
export function evaluateLadderTargetWarning(
  poolKey: CapabilityPoolKey,
  target: PoolCandidateTarget,
  models: ReadonlyArray<EffectiveModelCatalogEntry>,
  providers: ReadonlyArray<Pick<ProviderCatalogSummary, "id" | "available" | "capabilities">>,
): string | null {
  const modelId = target.modelId.trim();
  if (!modelId) return null;
  const meta = CAPABILITY_LADDER_META[poolKey];
  const prov = providers.find((p) => p.id === target.providerId);
  if (prov && !prov.available) {
    return "CLI 未就绪";
  }
  const entry = models.find(
    (m) =>
      m.providerId === target.providerId &&
      m.modelId.toLowerCase() === modelId.toLowerCase(),
  );
  if (!entry) return null;
  if (!entry.enabled) {
    return "模型已在能力目录中禁用";
  }
  const effTier = getEffectiveModelTierForCapability(entry, meta.requiredCap);
  if (effTier === "free") {
    return "免费受限档，严格保护开启时会被拦截";
  }
  if (meta.requiredCap === "vision" && entry.effectiveVision === "none") {
    return "不支持视觉理解（vision）";
  }
  if (
    meta.requiredCap === "image_generation" &&
    entry.effectiveImageGen === "none"
  ) {
    return "不支持图像生成（模型与 CLI 均无生图能力）";
  }
  if (
    meta.requiredCap === "reasoning" &&
    !entry.capabilities.includes("reasoning")
  ) {
    return "未标记深度推理能力";
  }
  if (meta.requiredCap === "coding" && !entry.capabilities.includes("coding")) {
    return "未标记代码实现能力";
  }
  if (meta.minTier && modelTierRank(effTier) < modelTierRank(meta.minTier)) {
    return `低于${MODEL_TIER_LABELS[meta.minTier]}档底线（当前${MODEL_TIER_LABELS[effTier]}档）`;
  }
  return null;
}

export interface ActivityPreviewTarget {
  providerId: string;
  providerShortLabel: string;
  modelId: string;
  modelDisplayName: string;
  effort: string | null;
  effectiveTier: Exclude<ModelTier, "free">;
  poolKey: string;
  viaImageTool: boolean;
}

export interface ActivityEffectivePreview {
  disabled: boolean;
  primary: ActivityPreviewTarget | null;
  fallback: ActivityPreviewTarget | null;
  selectionSource: DispatchSelectionSource;
  skippedCooledCount: number;
  warning: string | null;
}

function getPreviewPrimaryCap(
  activity: DispatchActivityId,
  requiredCaps: ReadonlyArray<ModelCapabilityId>,
): ModelCapabilityId {
  if (requiredCaps.includes("image_generation")) return "image_generation";
  if (requiredCaps.includes("vision") && activity === "ui_visual") return "vision";
  if (requiredCaps.includes("reasoning")) return "reasoning";
  if (requiredCaps.includes("coding")) return "coding";
  return requiredCaps[0] ?? "text";
}

function getPreviewLadders(
  activity: DispatchActivityId,
  requiredCaps: ReadonlyArray<ModelCapabilityId>,
  targetTier: NonFreeModelTier,
): CapabilityPoolKey[] {
  if (requiredCaps.includes("image_generation")) {
    return ["image_generation:any"];
  }
  const tierLadder: CapabilityPoolKey =
    targetTier === "high"
      ? "reasoning:high"
      : targetTier === "low"
        ? "text:low"
        : "coding:medium";
  if (requiredCaps.includes("vision") && activity === "ui_visual") {
    return ["vision:any", tierLadder];
  }
  if (requiredCaps.includes("vision")) {
    return [tierLadder, "vision:any"];
  }
  return [tierLadder];
}

/** 计算活动路由表的实时生效链路预览（与服务端 CapabilityDispatchResolver 语义一致） */
export function computeActivityEffectivePreview(input: {
  activity: DispatchActivityId;
  providers: ReadonlyArray<ProviderCatalogSummary>;
  models: ReadonlyArray<EffectiveModelCatalogEntry>;
  capabilityPools: NormalizedCapabilityPoolsConfig;
  activityRouting: NormalizedActivityRoutingConfig;
  policy: ModelFallbackPolicy;
  quotaCooldowns?: ReadonlyArray<QuotaPoolCooldown>;
}): ActivityEffectivePreview {
  const profile = DISPATCH_ACTIVITY_PROFILES[input.activity];
  const rule = input.activityRouting[input.activity];
  if (rule && rule.enabled === false) {
    return {
      disabled: true,
      primary: null,
      fallback: null,
      selectionSource: "stopped_no_qualified",
      skippedCooledCount: 0,
      warning: "已停用自定义路由，将按默认梯队自动调度",
    };
  }

  const difficulty: TaskDifficulty = rule?.defaultDifficulty ?? profile.defaultDifficulty;
  const targetTier: NonFreeModelTier = difficulty;
  const minTier: NonFreeModelTier = targetTier;
  const requiredCaps = Array.from(
    new Set<ModelCapabilityId>([
      ...profile.requiredCapabilities,
      ...(rule?.extraRequiredCapabilities ?? []),
    ]),
  );
  const primaryCap = getPreviewPrimaryCap(input.activity, requiredCaps);
  const requiredCliCaps = new Set<ProviderCapabilityId>(profile.requiredCliCapabilities);
  const allowedProviders =
    rule?.allowedProviders && rule.allowedProviders.length > 0
      ? new Set(rule.allowedProviders)
      : null;

  const now = Date.now();
  const cooledPools = new Set(
    (input.quotaCooldowns ?? [])
      .filter((c) => c.cooldownUntil > now)
      .map((c) => c.quotaPoolKey),
  );

  let skippedCooledCount = 0;
  const eligible: Array<{
    entry: EffectiveModelCatalogEntry;
    prov: ProviderCatalogSummary;
    poolKey: string;
    effectiveTier: ModelTier;
    nonFreeTier: NonFreeModelTier;
    score: number;
  }> = [];

  for (const prov of input.providers) {
    if (!prov.available) continue;
    if (allowedProviders && !allowedProviders.has(prov.id)) continue;
    const provModels = input.models.filter((m) => m.providerId === prov.id);
    for (const entry of provModels) {
      if (!entry.enabled) continue;
      const poolKey = `${prov.id}:${entry.poolId || "default"}`;
      if (Array.from(requiredCliCaps).some((c) => !prov.capabilities.includes(c))) {
        continue;
      }
      const capMissing = requiredCaps.some((cap) => {
        if (cap === "vision") return entry.effectiveVision === "none";
        if (cap === "image_generation") return entry.effectiveImageGen === "none";
        return !entry.capabilities.includes(cap);
      });
      if (capMissing) continue;

      const effectiveTier = getEffectiveModelTierForCapability(entry, primaryCap);
      if (effectiveTier === "free") continue;
      if (
        input.policy.strictCapabilityFloor &&
        modelTierRank(effectiveTier) < modelTierRank(minTier)
      ) {
        continue;
      }
      if (cooledPools.has(poolKey)) {
        skippedCooledCount += 1;
        continue;
      }
      const tierDiff = modelTierRank(effectiveTier) - modelTierRank(targetTier);
      let score = tierDiff === 0 ? 40 : tierDiff > 0 ? (input.policy.allowUpwardTierBorrow ? 25 : 0) : 0;
      if (requiredCaps.includes("vision") || profile.preferredCapabilities.includes("vision")) {
        score += entry.effectiveVision === "native" ? 25 : entry.effectiveVision === "file_fallback" ? 8 : 0;
      }
      if (requiredCaps.includes("image_generation")) {
        score += entry.effectiveImageGen === "native_model" ? 20 : entry.effectiveImageGen === "cli_tool" ? 15 : 0;
      }
      for (const pCap of profile.preferredCapabilities) {
        if (entry.capabilities.includes(pCap)) score += 10;
      }
      eligible.push({
        entry,
        prov,
        poolKey,
        effectiveTier,
        nonFreeTier: effectiveTier,
        score,
      });
    }
  }

  const findCandidate = (target: { providerId: string; modelId?: string }) => {
    const provId = target.providerId.trim();
    const modelId = (target.modelId ?? "").trim();
    if (!provId) return null;
    if (!modelId) {
      return eligible.find((c) => c.prov.id === provId) ?? null;
    }
    return (
      eligible.find((c) => c.prov.id === provId && c.entry.modelId === modelId) ??
      eligible.find(
        (c) =>
          c.prov.id === provId &&
          c.entry.modelId.toLowerCase() === modelId.toLowerCase(),
      ) ??
      null
    );
  };

  let picked: (typeof eligible)[number] | null = null;
  let pickedEffort: string | null = null;
  let selectionSource: DispatchSelectionSource = "stopped_no_qualified";

  if (rule?.preferredTarget?.providerId) {
    const hit = findCandidate(rule.preferredTarget);
    if (hit) {
      picked = hit;
      pickedEffort = rule.preferredTarget.effort?.trim() || null;
      selectionSource = "activity_preferred";
    }
  }

  const ladderOrder: CapabilityPoolKey[] = [
    ...getPreviewLadders(input.activity, requiredCaps, targetTier),
    ...(input.policy.allowUpwardTierBorrow
      ? targetTier === "low"
        ? (["coding:medium", "reasoning:high"] as CapabilityPoolKey[])
        : targetTier === "medium"
          ? (["reasoning:high"] as CapabilityPoolKey[])
          : []
      : []),
  ];

  if (!picked) {
    for (const ladderKey of ladderOrder) {
      const items = input.capabilityPools[ladderKey] ?? [];
      for (const item of items) {
        const hit = findCandidate(item);
        if (hit) {
          picked = hit;
          pickedEffort = item.effort?.trim() || null;
          const isBorrowed =
            compareModelTiers(hit.effectiveTier, targetTier) > 0 &&
            !requiredCaps.includes("image_generation");
          selectionSource = isBorrowed
            ? "tier_upward_borrow"
            : "capability_pool_ladder";
          break;
        }
      }
      if (picked) break;
    }
  }

  if (!picked && eligible.length > 0) {
    const sorted = [...eligible].sort(
      (a, b) =>
        b.score - a.score ||
        a.prov.id.localeCompare(b.prov.id) ||
        a.entry.modelId.localeCompare(b.entry.modelId),
    );
    picked = sorted[0]!;
    const isBorrowed =
      compareModelTiers(picked.effectiveTier, targetTier) > 0 &&
      !requiredCaps.includes("image_generation");
    selectionSource = isBorrowed ? "tier_upward_borrow" : "auto_scored_catalog";
  }

  if (!picked) {
    const warning = requiredCaps.includes("image_generation")
      ? "无可用生图能力（不可用时将提示降级）"
      : requiredCaps.includes("vision")
        ? "无可用视觉能力（已拦截纯文本回退）"
        : skippedCooledCount > 0
          ? `已跳过 ${skippedCooledCount} 个冷却候选，暂无健康模型`
          : "暂无符合要求的模型";
    return {
      disabled: false,
      primary: null,
      fallback: null,
      selectionSource: "stopped_no_qualified",
      skippedCooledCount,
      warning,
    };
  }

  const toPreviewTarget = (
    c: (typeof eligible)[number],
    effort: string | null,
  ): ActivityPreviewTarget => ({
    providerId: c.prov.id,
    providerShortLabel: formatProviderShortLabel(c.prov.id, input.providers),
    modelId: c.entry.modelId,
    modelDisplayName: c.entry.displayName || c.entry.modelId,
    effort: effort || c.entry.defaultEffort || null,
    effectiveTier: c.nonFreeTier,
    poolKey: c.poolKey,
    viaImageTool:
      requiredCaps.includes("image_generation") &&
      c.entry.effectiveImageGen === "cli_tool",
  });

  // Fallback preview prefers next entry in ladder, then highest-scored different pool
  let fallbackCandidate: (typeof eligible)[number] | null = null;
  let fallbackEffort: string | null = null;
  for (const ladderKey of ladderOrder) {
    const items = input.capabilityPools[ladderKey] ?? [];
    for (const item of items) {
      const hit = findCandidate(item);
      if (
        hit &&
        hit.poolKey !== picked.poolKey &&
        !(
          hit.prov.id === picked.prov.id &&
          hit.entry.modelId === picked.entry.modelId
        )
      ) {
        fallbackCandidate = hit;
        fallbackEffort = item.effort?.trim() || null;
        break;
      }
    }
    if (fallbackCandidate) break;
  }
  if (!fallbackCandidate) {
    const alt = [...eligible]
      .filter(
        (c) =>
          c.poolKey !== picked!.poolKey &&
          !(
            c.prov.id === picked!.prov.id &&
            c.entry.modelId === picked!.entry.modelId
          ),
      )
      .sort(
        (a, b) =>
          b.score - a.score ||
          a.prov.id.localeCompare(b.prov.id) ||
          a.entry.modelId.localeCompare(b.entry.modelId),
      )[0];
    if (alt) fallbackCandidate = alt;
  }

  return {
    disabled: false,
    primary: toPreviewTarget(picked, pickedEffort),
    fallback: fallbackCandidate
      ? toPreviewTarget(fallbackCandidate, fallbackEffort)
      : null,
    selectionSource,
    skippedCooledCount,
    warning:
      skippedCooledCount > 0 ? `已跳过 ${skippedCooledCount} 个冷却池候选` : null,
  };
}

export function getCapabilityPoolKeysOrdered(): ReadonlyArray<CapabilityPoolKey> {
  return CAPABILITY_POOL_KEYS;
}
