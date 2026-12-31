import { getDefaultLocalDiagnosticLogger } from "../diagnostics/index.js";
import {
  DISPATCH_ACTIVITY_PROFILES,
  DEFAULT_MODEL_POOL_CONFIG,
  compareModelTiers,
  evaluateJointImageGenCapability,
  evaluateJointVisionCapability,
  getEffectiveModelTierForCapability,
  inferBuiltinModelProfile,
  migrateV1ToV2DispatchConfig,
  migrateV2ToV3ModelPool,
  modelTierRank,
  normalizeActivityRoutingConfig,
  normalizeCapabilityPoolsConfig,
  normalizeModelCatalogOverrides,
  normalizeModelFallbackPolicy,
  normalizeModelPoolConfig,
  normalizeCanonicalModelId,
  normalizeTaskTypeRoutingConfig,
  resolveModelPoolDispatch,
  stripModelVariantSuffix,
  buildModelCatalogKey,
  type CapabilityPoolKey,
  type DispatchActivityId,
  type DispatchDecisionRecord,
  type DispatchPreset,
  type DispatchRequest,
  type DispatchSelectionSource,
  type DispatchSkipReason,
  type EffectiveModelCatalogEntry,
  type ImageGenerationVia,
  type ImageGenSourceSummary,
  type ModelCapabilityId,
  type ModelCatalogOverrides,
  type ModelFallbackPolicy,
  type ModelPoolConfig,
  type ModelTier,
  type NonFreeModelTier,
  type NormalizedActivityRoutingConfig,
  type NormalizedCapabilityPoolsConfig,
  type PoolCandidateTarget,
  type ProviderCapabilityId,
  type SchedulingTaskType,
  type SubscriptionUsageSummary,
  type TaskDifficulty,
  type TaskTypeRoutingRule,
  resolveEffectiveModelCatalogEntry,
} from "@gamestudio/protocol";
import {
  deriveProviderCapabilities,
  resolveProviderFailoverProfile,
  type ProviderFailoverProfile,
} from "./acp-provider-registry.js";
import {
  DEFAULT_MAX_HANDOFF_HOPS,
  resolveModelSwitchMode,
  type QuotaCooldownRegistry,
} from "./model-failover.js";
import type { ImageGenCapabilityRegistry } from "./image-gen-providers.js";
import type { DiscoveredProviderInfo } from "./runtime-driver.js";

const EFFORT_LADDER = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;

export interface ProviderCatalogSummary {
  id: string;
  displayName: string;
  available: boolean;
  version: string | null;
  supportsHttpMcp: boolean;
  supportsStdioMcp: boolean;
  supportsImagePrompt: boolean;
  supportsEffort: boolean;
  defaultModelId: string | null;
  capabilities: ProviderCapabilityId[];
  modelCount: number;
  imageGenSources?: ImageGenSourceSummary[];
  error?: string | null;
}

export interface EffectiveModelCatalogResult {
  providers: ProviderCatalogSummary[];
  models: EffectiveModelCatalogEntry[];
  overrides: ModelCatalogOverrides;
  imageGenSources?: ImageGenSourceSummary[];
}

export interface DispatchSettingsV2Like {
  dispatchSchemaVersion?: number;
  dispatchPreset?: DispatchPreset;
  modelCatalogOverrides?: ModelCatalogOverrides;
  capabilityPools?: NormalizedCapabilityPoolsConfig;
  activityRouting?: NormalizedActivityRoutingConfig;
  modelPool?: ModelPoolConfig;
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
  modelFallbackPolicy: ModelFallbackPolicy;
}

export interface ResolvedEffectiveDispatchSettings {
  dispatchSchemaVersion: 1 | 2 | 3;
  dispatchPreset: DispatchPreset;
  modelCatalogOverrides: ModelCatalogOverrides;
  capabilityPools: NormalizedCapabilityPoolsConfig;
  activityRouting: NormalizedActivityRoutingConfig;
  modelPool?: ModelPoolConfig;
  modelPoolMeta?: {
    seededHint: "persisted" | "migrated_from_v2" | "fresh_empty" | "deferred_offline";
  };
}

export interface CapabilityDispatchEnv {
  providers: ReadonlyArray<DiscoveredProviderInfo>;
  profilesByProvider?: ReadonlyMap<string, ProviderFailoverProfile>;
  cooldowns?: QuotaCooldownRegistry;
  extraCooledPools?: ReadonlySet<string>;
  poolBufferExhaustedKeys?: ReadonlySet<string>;
  usageSummary?: SubscriptionUsageSummary | null;
  dailyBudgetExceeded?: boolean;
  policy: ModelFallbackPolicy;
  capabilityPools: NormalizedCapabilityPoolsConfig;
  activityRouting: NormalizedActivityRoutingConfig;
  catalogOverrides: ModelCatalogOverrides;
  modelPool?: ModelPoolConfig;
  imageGenRegistry?: ImageGenCapabilityRegistry;
  imageGenSources?: ReadonlyArray<ImageGenSourceSummary>;
  maxHandoffHops?: number;
}

/** 计算当前订阅额度缓冲已耗尽的 poolKey 集合（与 CapabilityDispatchResolver / model-catalog 同源） */
export function computePoolBufferExhaustedKeys(input: {
  providers: ReadonlyArray<DiscoveredProviderInfo>;
  profilesByProvider?: ReadonlyMap<string, ProviderFailoverProfile>;
  cooldowns?: QuotaCooldownRegistry;
  usageSummary?: SubscriptionUsageSummary | null;
  safetyBufferPercent: number;
}): Set<string> {
  const out = new Set<string>();
  if (!input.cooldowns || !input.usageSummary) return out;
  for (const prov of input.providers) {
    const profile = getProfile(input.profilesByProvider, prov.id);
    for (const model of prov.models ?? []) {
      const poolId = profile.extractPoolId(model.id);
      const poolKey = buildPoolKey(prov.id, poolId);
      if (out.has(poolKey)) continue;
      const hit = input.cooldowns.checkLiveUsageBuffer(
        prov.id,
        poolId,
        input.usageSummary,
        input.safetyBufferPercent,
        profile,
        model.id || null,
      );
      if (hit) {
        out.add(poolKey);
      }
    }
  }
  return out;
}

function getProfile(
  profilesByProvider: ReadonlyMap<string, ProviderFailoverProfile> | undefined,
  providerId: string,
): ProviderFailoverProfile {
  return (
    profilesByProvider?.get(providerId) ??
    resolveProviderFailoverProfile(undefined, providerId)
  );
}

function extractBaseFamily(slug: string): string {
  const stripped = stripModelVariantSuffix(slug.toLowerCase().trim());
  const parts = stripped.split("-").filter(Boolean);
  return parts.slice(0, 2).join("-") || stripped;
}

function isHeterogeneousFamily(
  aModelId: string | null | undefined,
  bModelId: string | null | undefined,
  aProfile?: ProviderFailoverProfile,
  bProfile?: ProviderFailoverProfile,
): boolean {
  const aSlug = (
    aProfile?.extractCanonicalModelId(aModelId ?? "") ?? (aModelId ?? "")
  )
    .trim()
    .toLowerCase();
  const bSlug = (
    bProfile?.extractCanonicalModelId(bModelId ?? "") ?? (bModelId ?? "")
  )
    .trim()
    .toLowerCase();
  if (!aSlug || !bSlug) return true;
  if (aSlug === bSlug) return false;
  return extractBaseFamily(aSlug) !== extractBaseFamily(bSlug);
}

function getProviderEffectiveCapabilities(
  provider: DiscoveredProviderInfo,
  profile: ProviderFailoverProfile,
): ProviderCapabilityId[] {
  if (Array.isArray(provider.capabilities) && provider.capabilities.length > 0) {
    return provider.capabilities;
  }
  return deriveProviderCapabilities({
    id: provider.id,
    supportsHttpMcp: provider.supportsHttpMcp,
    supportsStdioMcp: provider.supportsStdioMcp,
    supportsImagePrompt: provider.supportsImagePrompt,
    supportsEffort: provider.supportsEffort,
    models: provider.models,
    failoverProfile: profile,
  });
}

function effortRank(raw: string | null | undefined): number {
  const norm = (raw ?? "").trim().toLowerCase();
  if (!norm) return -1;
  const idx = EFFORT_LADDER.indexOf(norm as (typeof EFFORT_LADDER)[number]);
  return idx >= 0 ? idx : EFFORT_LADDER.length - 3;
}

function snapSupportedEffort(
  entry: EffectiveModelCatalogEntry,
  desiredEffort: string | null | undefined,
): string | null {
  const clean = (desiredEffort ?? "").trim();
  const supported = entry.supportedEfforts;
  if (!supported || supported.length === 0) {
    return clean || entry.defaultEffort || null;
  }
  if (!clean) {
    return entry.defaultEffort ?? null;
  }
  const exact = supported.find(
    (opt) => opt.value.toLowerCase() === clean.toLowerCase(),
  );
  if (exact) return exact.value;

  const targetRank = effortRank(clean);
  if (targetRank < 0) return entry.defaultEffort ?? supported[0]!.value;
  let best = supported[0]!;
  let bestDist = Math.abs(effortRank(best.value) - targetRank);
  for (const opt of supported.slice(1)) {
    const dist = Math.abs(effortRank(opt.value) - targetRank);
    if (dist < bestDist) {
      best = opt;
      bestDist = dist;
    }
  }
  return best.value;
}

function pickHigherSupportedEffort(
  entry: EffectiveModelCatalogEntry,
  currentEffort: string | null | undefined,
): string | null {
  const supported = entry.supportedEfforts;
  if (!supported || supported.length === 0) return null;
  const sorted = [...supported].sort(
    (a, b) => effortRank(a.value) - effortRank(b.value),
  );
  const curRank = effortRank(currentEffort);
  if (curRank < 0) {
    const highOpt = sorted.find((o) => o.value.toLowerCase() === "high");
    return highOpt ? highOpt.value : sorted[sorted.length - 1]!.value;
  }
  const higher = sorted.find((o) => effortRank(o.value) > curRank);
  return higher ? higher.value : null;
}

function difficultyToTier(difficulty: TaskDifficulty): NonFreeModelTier {
  switch (difficulty) {
    case "low":
      return "low";
    case "high":
      return "high";
    case "medium":
    default:
      return "medium";
  }
}

function bumpDifficulty(difficulty: TaskDifficulty): TaskDifficulty {
  if (difficulty === "low") return "medium";
  if (difficulty === "medium") return "high";
  return "high";
}

function difficultyDefaultEffort(difficulty: TaskDifficulty): string {
  switch (difficulty) {
    case "low":
      return "low";
    case "high":
      return "high";
    case "medium":
    default:
      return "medium";
  }
}

function buildPoolKey(providerId: string, poolId: string): string {
  return `${providerId.trim()}:${poolId.trim() || "default"}`;
}

function getQuotaRemainingPercent(
  providerId: string,
  poolId: string,
  modelId: string,
  profile: ProviderFailoverProfile,
  usageSummary?: SubscriptionUsageSummary | null,
): number | null {
  if (!usageSummary || !Array.isArray(usageSummary.items)) return null;
  const item = usageSummary.items.find((x) => x.providerId === providerId);
  const windows = item?.quota?.windows;
  if (!item || !Array.isArray(windows) || windows.length === 0) return null;
  let minPct: number | null = null;
  for (const win of windows) {
    const mapped = profile.mapUsageWindowToPoolId?.(win.id, modelId);
    if (mapped && mapped !== poolId) continue;
    if (!mapped && poolId !== "default") continue;
    if (typeof win.remainingPercent === "number" && Number.isFinite(win.remainingPercent)) {
      minPct = minPct === null ? win.remainingPercent : Math.min(minPct, win.remainingPercent);
    }
  }
  return minPct;
}

function resolveMatchingImageGenSources(
  allSources: ReadonlyArray<ImageGenSourceSummary>,
  prov: Pick<DiscoveredProviderInfo, "id" | "available">,
  cliCapabilities: ReadonlyArray<ProviderCapabilityId>,
): ImageGenSourceSummary[] {
  return allSources.filter((src) => {
    if (src.providerIds && src.providerIds.length > 0) {
      return src.providerIds.includes(prov.id);
    }
    if (!prov.available) return false;
    if (src.kind === "plugin_mcp") return cliCapabilities.includes("mcp_tools");
    if (src.kind === "plugin_cli") return cliCapabilities.includes("workspace_edit");
    return true;
  });
}

function collectFallbackImageGenSummaries(
  providers: ReadonlyArray<DiscoveredProviderInfo>,
  profilesByProvider?: ReadonlyMap<string, ProviderFailoverProfile>,
  extraSources?: ReadonlyArray<ImageGenSourceSummary>,
): ImageGenSourceSummary[] {
  const out: ImageGenSourceSummary[] = [...(extraSources ?? [])];
  for (const prov of providers) {
    const profile = getProfile(profilesByProvider, prov.id);
    const caps = getProviderEffectiveCapabilities(prov, profile);
    if (!caps.includes("native_image_gen")) continue;
    const alreadyCovered = out.some(
      (s) =>
        s.kind === "acp_builtin_tool" &&
        s.providerIds?.includes(prov.id),
    );
    if (alreadyCovered) continue;
    out.push({
      id: `acp:${prov.id}:native_image_gen`,
      label:
        prov.id === "antigravity"
          ? "Antigravity 内置生图工具"
          : `${prov.displayName} 内置生图工具`,
      kind: "acp_builtin_tool",
      providerIds: [prov.id],
      available: prov.available,
    });
  }
  return out;
}

/** 构造合并三层优先级（builtin < acp_probe < manual）后的统一 CLI + 模型有效能力目录 */
export function buildEffectiveModelCatalog(input: {
  providers: ReadonlyArray<DiscoveredProviderInfo>;
  profilesByProvider?: ReadonlyMap<string, ProviderFailoverProfile>;
  catalogOverrides?: ModelCatalogOverrides;
  imageGenRegistry?: ImageGenCapabilityRegistry;
  imageGenSources?: ReadonlyArray<ImageGenSourceSummary>;
}): EffectiveModelCatalogResult {
  const overrides = normalizeModelCatalogOverrides(input.catalogOverrides ?? {});
  const effectiveProviders = input.imageGenRegistry
    ? input.imageGenRegistry.augmentProviders(input.providers)
    : input.providers;
  const allImageGenSources = input.imageGenRegistry
    ? input.imageGenRegistry.listSummaries(effectiveProviders)
    : collectFallbackImageGenSummaries(
        effectiveProviders,
        input.profilesByProvider,
        input.imageGenSources,
      );
  const providers: ProviderCatalogSummary[] = [];
  const models: EffectiveModelCatalogEntry[] = [];

  for (const prov of effectiveProviders) {
    const profile = getProfile(input.profilesByProvider, prov.id);
    const cliCapabilities = getProviderEffectiveCapabilities(prov, profile);
    const provModels = Array.isArray(prov.models) ? prov.models : [];
    const matchingImageGenSources = resolveMatchingImageGenSources(
      allImageGenSources,
      prov,
      cliCapabilities,
    );

    providers.push({
      id: prov.id,
      displayName: prov.displayName,
      available: prov.available,
      version: prov.version ?? null,
      supportsHttpMcp: Boolean(prov.supportsHttpMcp),
      supportsStdioMcp: Boolean(prov.supportsStdioMcp),
      supportsImagePrompt: prov.supportsImagePrompt === true || cliCapabilities.includes("acp_image_input"),
      supportsEffort:
        prov.supportsEffort === true ||
        provModels.some((m) => (m.supportedEfforts?.length ?? 0) > 0),
      defaultModelId: prov.defaultModelId ?? null,
      capabilities: cliCapabilities,
      modelCount: provModels.length,
      ...(matchingImageGenSources.length > 0
        ? { imageGenSources: matchingImageGenSources }
        : {}),
      ...(prov.error !== undefined ? { error: prov.error } : {}),
    });

    for (const model of provModels) {
      const poolId = profile.extractPoolId(model.id);
      const override = overrides[buildModelCatalogKey(prov.id, model.id)] ?? null;
      models.push(
        resolveEffectiveModelCatalogEntry({
          providerId: prov.id,
          model,
          poolId,
          cliCapabilities,
          override,
        }),
      );
    }
  }

  return {
    providers,
    models,
    overrides,
    ...(allImageGenSources.length > 0
      ? { imageGenSources: allImageGenSources }
      : {}),
  };
}

/** 读取或懒迁移（v1 -> v2 / v2 -> v3.1 内存态）生效配置，不直接写库 */
export function resolveEffectiveDispatchSettings(
  raw: DispatchSettingsV2Like,
  providers?: ReadonlyArray<DiscoveredProviderInfo>,
): ResolvedEffectiveDispatchSettings {
  const preset: DispatchPreset =
    raw.dispatchPreset === "quality" ||
    raw.dispatchPreset === "economy" ||
    raw.dispatchPreset === "custom"
      ? raw.dispatchPreset
      : "balanced";
  const modelCatalogOverrides = normalizeModelCatalogOverrides(
    raw.modelCatalogOverrides ?? {},
  );
  const schemaVersion: 1 | 2 | 3 =
    raw.dispatchSchemaVersion === 3
      ? 3
      : raw.dispatchSchemaVersion === 2
        ? 2
        : 1;

  if (schemaVersion === 3) {
    const normalizedPool = normalizeModelPoolConfig(
      raw.modelPool ?? DEFAULT_MODEL_POOL_CONFIG,
    );
    return {
      dispatchSchemaVersion: 3,
      dispatchPreset: preset,
      modelCatalogOverrides,
      capabilityPools: normalizeCapabilityPoolsConfig(raw.capabilityPools ?? {}),
      activityRouting: normalizeActivityRoutingConfig(
        raw.activityRouting ?? {},
        preset,
      ),
      modelPool: normalizedPool,
      modelPoolMeta: { seededHint: "persisted" },
    };
  }

  const normalizedTaskRouting = normalizeTaskTypeRoutingConfig(raw.taskRouting);
  const normalizedPolicy = normalizeModelFallbackPolicy(raw.modelFallbackPolicy);
  const effectiveCapabilityPools =
    schemaVersion === 2
      ? normalizeCapabilityPoolsConfig(raw.capabilityPools ?? {})
      : migrateV1ToV2DispatchConfig(
          {
            dispatcherAgent: raw.dispatcherAgent,
            dispatcherModel: raw.dispatcherModel,
            dispatcherEffort: raw.dispatcherEffort,
            workerAgent: raw.workerAgent,
            workerModel: raw.workerModel,
            workerEffort: raw.workerEffort,
            tierT1Model: raw.tierT1Model,
            tierT2Model: raw.tierT2Model,
            tierT3Model: raw.tierT3Model,
            taskRouting: normalizedTaskRouting,
            modelFallbackPolicy: normalizedPolicy,
            availableProviders: providers,
          },
          preset,
        ).capabilityPools;
  const effectiveActivityRouting =
    schemaVersion === 2
      ? normalizeActivityRoutingConfig(raw.activityRouting ?? {}, preset)
      : migrateV1ToV2DispatchConfig(
          {
            dispatcherAgent: raw.dispatcherAgent,
            dispatcherModel: raw.dispatcherModel,
            dispatcherEffort: raw.dispatcherEffort,
            workerAgent: raw.workerAgent,
            workerModel: raw.workerModel,
            workerEffort: raw.workerEffort,
            tierT1Model: raw.tierT1Model,
            tierT2Model: raw.tierT2Model,
            tierT3Model: raw.tierT3Model,
            taskRouting: normalizedTaskRouting,
            modelFallbackPolicy: normalizedPolicy,
            availableProviders: providers,
          },
          preset,
        ).activityRouting;

  const v3Migration = migrateV2ToV3ModelPool({
    dispatchSchemaVersion: schemaVersion,
    dispatchPreset: preset,
    providers: providers ?? [],
    capabilityPools: raw.capabilityPools ?? {},
    activityRouting: raw.activityRouting ?? {},
    modelCatalogOverrides,
    dispatcherAgent: raw.dispatcherAgent,
    dispatcherModel: raw.dispatcherModel,
    dispatcherEffort: raw.dispatcherEffort,
    workerAgent: raw.workerAgent,
    workerModel: raw.workerModel,
    workerEffort: raw.workerEffort,
    tierT1Model: raw.tierT1Model,
    tierT2Model: raw.tierT2Model,
    tierT3Model: raw.tierT3Model,
    taskRouting: normalizedTaskRouting,
    modelFallbackPolicy: normalizedPolicy,
  });

  return {
    dispatchSchemaVersion: schemaVersion,
    dispatchPreset: preset,
    modelCatalogOverrides,
    capabilityPools: effectiveCapabilityPools,
    activityRouting: effectiveActivityRouting,
    modelPool: v3Migration.modelPool,
    modelPoolMeta: {
      seededHint: v3Migration.deferredOffline
        ? "deferred_offline"
        : v3Migration.isFreshEmpty
          ? "fresh_empty"
          : "migrated_from_v2",
    },
  };
}

interface InternalCandidate {
  provider: DiscoveredProviderInfo;
  providerCaps: ProviderCapabilityId[];
  profile: ProviderFailoverProfile;
  entry: EffectiveModelCatalogEntry;
  poolKey: string;
  canonical: string;
  effectiveTier: ModelTier;
  nonFreeTier: NonFreeModelTier;
  visionMode: "native" | "file_fallback" | "none";
  imageGenMode: "native_model" | "cli_tool" | "none";
  isSyntheticDefault: boolean;
}

function getPrimaryCapability(
  activity: DispatchActivityId,
  requiredCaps: ReadonlyArray<ModelCapabilityId>,
): ModelCapabilityId {
  if (requiredCaps.includes("image_generation")) return "image_generation";
  if (requiredCaps.includes("vision") && activity === "ui_visual") return "vision";
  if (requiredCaps.includes("reasoning")) return "reasoning";
  if (requiredCaps.includes("coding")) return "coding";
  return requiredCaps[0] ?? "text";
}

function resolveCandidateLadders(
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

function resolveUpwardBorrowLadders(targetTier: NonFreeModelTier): CapabilityPoolKey[] {
  if (targetTier === "low") return ["coding:medium", "reasoning:high"];
  if (targetTier === "medium") return ["reasoning:high"];
  return [];
}

/**
 * 统一 6 步确定性能力驱动调度与保能力回退解析器（Pure Core）。
 */
export class CapabilityDispatchResolver {
  constructor(private readonly defaultCooldowns?: QuotaCooldownRegistry) {}

  resolve(
    request: DispatchRequest,
    env: CapabilityDispatchEnv,
  ): DispatchDecisionRecord {
    const cooldowns = env.cooldowns ?? this.defaultCooldowns;
    const policy = normalizeModelFallbackPolicy(env.policy);
    const maxHandoffHops = env.maxHandoffHops ?? DEFAULT_MAX_HANDOFF_HOPS;

    // ─── v3.1 Capability Matrix Delegation ───────────────────────────────
    if (env.modelPool !== undefined) {
      const effectiveProviders = env.imageGenRegistry
        ? env.imageGenRegistry.augmentProviders(env.providers)
        : env.providers;
      const effectiveImageGenSources = env.imageGenRegistry
        ? env.imageGenRegistry.listSummaries(effectiveProviders)
        : collectFallbackImageGenSummaries(
            effectiveProviders,
            env.profilesByProvider,
            env.imageGenSources,
          );
      const bufferExhausted =
        env.poolBufferExhaustedKeys ??
        computePoolBufferExhaustedKeys({
          providers: effectiveProviders,
          profilesByProvider: env.profilesByProvider,
          cooldowns,
          usageSummary: env.usageSummary,
          safetyBufferPercent: policy.safetyBufferPercent,
        });
      const cooledPoolKeys = new Set<string>([
        ...(env.extraCooledPools ?? []),
        ...bufferExhausted,
      ]);
      const cooldownDetailByPoolKey = new Map<string, string>();
      for (const pk of env.extraCooledPools ?? []) {
        cooldownDetailByPoolKey.set(pk, `模拟冷却池 ${pk}`);
      }
      for (const pk of bufferExhausted) {
        if (!cooldownDetailByPoolKey.has(pk)) {
          cooldownDetailByPoolKey.set(pk, `额度余量低于安全缓冲阈值 (${pk})`);
        }
      }
      for (const prov of effectiveProviders) {
        const prof = getProfile(env.profilesByProvider, prov.id);
        for (const model of prov.models ?? []) {
          const poolId = prof.extractPoolId(model.id);
          const pk = buildPoolKey(prov.id, poolId);
          const cooled = cooldowns?.isPoolCooled(prov.id, poolId);
          if (cooled) {
            cooledPoolKeys.add(pk);
            cooldownDetailByPoolKey.set(
              pk,
              cooled.lastError || `额度池 ${pk} 处于冷却期`,
            );
          }
        }
      }
      const decision = resolveModelPoolDispatch(request, {
        providers: effectiveProviders.map((prov) => ({
          ...prov,
          capabilities: getProviderEffectiveCapabilities(
            prov,
            getProfile(env.profilesByProvider, prov.id),
          ),
        })),
        modelPool: env.modelPool,
        policy,
        cooledPoolKeys,
        cooldownDetailByPoolKey,
        dailyBudgetExceeded: env.dailyBudgetExceeded,
        imageGenSources: effectiveImageGenSources,
        maxHandoffHops,
        extractPoolId: (pid, mid) =>
          getProfile(env.profilesByProvider, pid).extractPoolId(mid),
        extractCanonicalModelId: (mid) => normalizeCanonicalModelId(mid),
      });
      getDefaultLocalDiagnosticLogger().log(decision.resolved ? "debug" : "warn", {
        domain: "routing",
        event: "routing.selected",
        message: decision.reasonSummary,
        payload: {
          activity: request.activity ?? "code_build",
          path: "v3_model_pool",
          resolved: decision.resolved,
          selectionSource: decision.selectionSource,
          providerId: decision.selected?.providerId ?? null,
          modelId: decision.selected?.modelId ?? null,
          modelTier: decision.selected?.effectiveTier ?? null,
          effort: decision.selected?.effort ?? null,
          candidatePoolSize: env.modelPool.entries.length,
          cooledPoolCount: cooledPoolKeys.size,
          skippedCount: decision.skippedCandidates.length,
        },
      });
      return decision;
    }

    const reqActivity: DispatchActivityId = request.activity ?? "code_build";
    const activityProfile = DISPATCH_ACTIVITY_PROFILES[reqActivity];
    const rawActivityRule = env.activityRouting[reqActivity];
    // Fix v2 bug: disabled activityRule must NOT leak extraRequiredCapabilities / defaultDifficulty / allowedProviders
    const activityRule = rawActivityRule?.enabled === false ? undefined : rawActivityRule;

    // ─── Step 1: Requirement Synthesis ──────────────────────────────────
    const requiredCaps = new Set<ModelCapabilityId>([
      ...activityProfile.requiredCapabilities,
      ...(activityRule?.extraRequiredCapabilities ?? []),
      ...(request.requiredCapabilities ?? []),
      ...(request.requiredTags ?? []),
    ]);
    const preferredCaps = new Set<ModelCapabilityId>([
      ...activityProfile.preferredCapabilities,
      ...(request.preferredCapabilities ?? []),
      ...(request.preferredTags ?? []),
    ]);
    const requiredCliCaps = new Set<ProviderCapabilityId>([
      ...activityProfile.requiredCliCapabilities,
      ...(request.requiredCliCapabilities ?? []),
    ]);
    const preferredCliCaps = new Set<ProviderCapabilityId>([
      ...activityProfile.preferredCliCapabilities,
    ]);

    if (request.contextHints?.hasImages) {
      if (request.allowTextFallbackForImages) {
        preferredCaps.add("vision");
      } else {
        requiredCaps.add("vision");
      }
      preferredCliCaps.add("acp_image_input");
    }

    if ((request.contextHints?.estimatedContextTokens ?? 0) >= 150_000) {
      preferredCaps.add("long_context");
    }

    let difficulty: TaskDifficulty =
      request.difficulty ??
      activityRule?.defaultDifficulty ??
      activityProfile.defaultDifficulty;
    const isEscalate = request.phase === "retry_escalate";
    const originalDifficulty = difficulty;
    if (isEscalate) {
      difficulty = bumpDifficulty(difficulty);
    }

    const targetTier = difficultyToTier(difficulty);
    const minTier = targetTier;
    const primaryCap = getPrimaryCapability(
      reqActivity,
      Array.from(requiredCaps),
    );
    const allowUpwardBorrow =
      request.allowUpwardTierBorrow ?? policy.allowUpwardTierBorrow;
    const allowFreeTier =
      request.allowFreeTier === true || !policy.strictCapabilityFloor;
    const visitedSet = new Set<string>(
      Array.isArray(request.visitedPools)
        ? request.visitedPools
        : request.visitedPools
          ? Array.from(request.visitedPools)
          : [],
    );

    const effectiveRequirement: DispatchDecisionRecord["effectiveRequirement"] = {
      activity: reqActivity,
      difficulty,
      minTier,
      requiredCapabilities: Array.from(requiredCaps),
      requiredCliCapabilities: Array.from(requiredCliCaps),
    };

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

    const effectiveProviders = env.imageGenRegistry
      ? env.imageGenRegistry.augmentProviders(env.providers)
      : env.providers;
    const effectiveImageGenSources = env.imageGenRegistry
      ? env.imageGenRegistry.listSummaries(effectiveProviders)
      : collectFallbackImageGenSummaries(
          effectiveProviders,
          env.profilesByProvider,
          env.imageGenSources,
        );

    const anyProviderHasModels = effectiveProviders.some(
      (p) => Array.isArray(p.models) && p.models.length > 0,
    );
    const allowedProviders =
      activityRule?.allowedProviders && activityRule.allowedProviders.length > 0
        ? new Set(activityRule.allowedProviders)
        : null;

    const currentProviderId = request.currentTarget?.providerId?.trim() || "";
    const currentModelId = request.currentTarget?.modelId?.trim() || "";
    const currentProfile = currentProviderId
      ? getProfile(env.profilesByProvider, currentProviderId)
      : undefined;
    const currentPoolKey = currentProviderId
      ? buildPoolKey(
          currentProviderId,
          currentProfile!.extractPoolId(currentModelId),
        )
      : "";
    const currentCanonical =
      currentProfile && currentModelId
        ? currentProfile.extractCanonicalModelId(currentModelId)
        : "";
    const currentVariantBase = currentCanonical
      ? stripModelVariantSuffix(currentCanonical)
      : "";
    const currentEffectiveTier = currentModelId
      ? inferBuiltinModelProfile(currentModelId).defaultTier
      : null;

    // Build full catalog list (including synthetic default entry for unprobed mock providers)
    const catalog = buildEffectiveModelCatalog({
      providers: effectiveProviders,
      profilesByProvider: env.profilesByProvider,
      catalogOverrides: env.catalogOverrides,
      imageGenSources: effectiveImageGenSources,
    });
    const catalogByKey = new Map<string, EffectiveModelCatalogEntry>();
    for (const entry of catalog.models) {
      catalogByKey.set(buildModelCatalogKey(entry.providerId, entry.modelId), entry);
    }

    // ─── Step 2: Hard Eligibility Filter ────────────────────────────────
    const eligible: InternalCandidate[] = [];
    const sameModelCandidates: InternalCandidate[] = [];
    const deferredFloorSkips: DispatchDecisionRecord["skippedCandidates"] = [];
    const heteroRef = request.contextHints?.heterogeneousFrom;
    const heteroProfile = heteroRef
      ? getProfile(env.profilesByProvider, heteroRef.providerId)
      : undefined;

    for (const prov of effectiveProviders) {
      const profile = getProfile(env.profilesByProvider, prov.id);
      const provCaps = getProviderEffectiveCapabilities(prov, profile);

      if (!prov.available) {
        pushSkip(
          prov.id,
          prov.defaultModelId ?? "",
          "provider_unavailable",
          `CLI '${prov.id}' 当前不可用`,
        );
        continue;
      }
      if (allowedProviders && !allowedProviders.has(prov.id)) {
        pushSkip(
          prov.id,
          prov.defaultModelId ?? "",
          "provider_unavailable",
          `当前任务活动已限定允许的 CLI，不含 '${prov.id}'`,
        );
        continue;
      }

      const rawModels =
        Array.isArray(prov.models) && prov.models.length > 0
          ? prov.models
          : null;

      const entriesToCheck: Array<{
        entry: EffectiveModelCatalogEntry;
        isSyntheticDefault: boolean;
      }> = rawModels
        ? rawModels.map((m) => ({
            entry:
              catalogByKey.get(buildModelCatalogKey(prov.id, m.id)) ??
              resolveEffectiveModelCatalogEntry({
                providerId: prov.id,
                model: m,
                poolId: profile.extractPoolId(m.id),
                cliCapabilities: provCaps,
                override:
                  env.catalogOverrides[buildModelCatalogKey(prov.id, m.id)] ?? null,
              }),
            isSyntheticDefault: false,
          }))
        : [
            {
              entry: resolveEffectiveModelCatalogEntry({
                providerId: prov.id,
                model: {
                  id: prov.defaultModelId?.trim() || "",
                  name: prov.defaultModelId?.trim() || `${prov.displayName} 默认模型`,
                },
                poolId: profile.extractPoolId(prov.defaultModelId ?? ""),
                cliCapabilities: provCaps,
                override: prov.defaultModelId
                  ? env.catalogOverrides[
                      buildModelCatalogKey(prov.id, prov.defaultModelId)
                    ] ?? null
                  : null,
              }),
              isSyntheticDefault: !prov.defaultModelId?.trim(),
            },
          ];

      for (const { entry, isSyntheticDefault } of entriesToCheck) {
        const poolKey = buildPoolKey(prov.id, entry.poolId);
        const displayModelId = entry.modelId;

        if (!entry.enabled) {
          pushSkip(
            prov.id,
            displayModelId,
            "model_disabled",
            "该模型已在能力目录中禁用",
          );
          continue;
        }
        if (env.dailyBudgetExceeded) {
          pushSkip(
            prov.id,
            displayModelId,
            "budget_exceeded",
            "已达到工作台每日预算上限",
          );
          continue;
        }
        if (
          request.phase === "quota_failover" &&
          currentPoolKey &&
          poolKey === currentPoolKey
        ) {
          pushSkip(
            prov.id,
            displayModelId,
            "same_pool",
            "与当前已受限订阅池相同",
          );
          continue;
        }
        if (visitedSet.has(poolKey)) {
          pushSkip(
            prov.id,
            displayModelId,
            "visited_pool",
            "本任务此前已尝试过该订阅池（防乒乓回切）",
          );
          continue;
        }

        const cooled =
          (env.extraCooledPools?.has(poolKey)
            ? { lastError: `模拟冷却池 ${poolKey}` }
            : null) ??
          cooldowns?.isPoolCooled(prov.id, entry.poolId) ??
          cooldowns?.checkLiveUsageBuffer(
            prov.id,
            entry.poolId,
            env.usageSummary,
            policy.safetyBufferPercent,
            profile,
            displayModelId || null,
          );
        if (cooled) {
          pushSkip(
            prov.id,
            displayModelId,
            "pool_cooldown",
            cooled.lastError || `订阅池 ${poolKey} 处于冷却期`,
          );
          continue;
        }

        // Required CLI capabilities (skip strict workspace_edit check only when CLI explicitly declares no workspace_edit)
        let missingCli: ProviderCapabilityId | null = null;
        for (const cliCap of requiredCliCaps) {
          if (!provCaps.includes(cliCap)) {
            missingCli = cliCap;
            break;
          }
        }
        if (missingCli) {
          pushSkip(
            prov.id,
            displayModelId,
            "missing_cli_capability",
            `CLI '${prov.id}' 缺少必需协议能力 ${missingCli}`,
          );
          continue;
        }

        // Required model capabilities (with joint vision / image_gen rules)
        const allowUnprobedPassThrough =
          !anyProviderHasModels &&
          isSyntheticDefault &&
          !requiredCaps.has("image_generation");
        let missingCap: ModelCapabilityId | null = null;
        if (!allowUnprobedPassThrough) {
          for (const cap of requiredCaps) {
            if (cap === "vision") {
              if (entry.effectiveVision === "none") {
                missingCap = "vision";
                break;
              }
              continue;
            }
            if (cap === "image_generation") {
              if (entry.effectiveImageGen === "none") {
                missingCap = "image_generation";
                break;
              }
              continue;
            }
            if (!entry.capabilities.includes(cap)) {
              missingCap = cap;
              break;
            }
          }
        }
        if (missingCap) {
          pushSkip(
            prov.id,
            displayModelId,
            "missing_model_capability",
            missingCap === "image_generation"
              ? "不支持 image_generation（模型与 CLI 均未提供生图能力）"
              : missingCap === "vision"
                ? "缺少 vision 视觉理解能力（或 CLI 不支持传图/读图）"
                : `缺少必需模型能力 ${missingCap}`,
          );
          continue;
        }

        const effectiveTier = getEffectiveModelTierForCapability(entry, primaryCap);
        const nonFreeTier: NonFreeModelTier =
          effectiveTier === "free" ? "low" : effectiveTier;

        if (!allowFreeTier && effectiveTier === "free") {
          pushSkip(
            prov.id,
            displayModelId,
            "free_tier_blocked",
            "严格能力与档位保护已拦截 free 免费档模型",
          );
          continue;
        }

        const candidateCanonical = displayModelId
          ? profile.extractCanonicalModelId(displayModelId)
          : "";
        const isSameModelFailoverMatch =
          request.phase === "quota_failover" &&
          Boolean(currentCanonical) &&
          !heteroRef &&
          Boolean(candidateCanonical) &&
          (candidateCanonical === currentCanonical ||
            (stripModelVariantSuffix(candidateCanonical) === currentVariantBase &&
              compareModelTiers(effectiveTier, currentEffectiveTier ?? "medium") === 0));

        const candidateObj: InternalCandidate = {
          provider: prov,
          providerCaps: provCaps,
          profile,
          entry,
          poolKey,
          canonical: candidateCanonical,
          effectiveTier,
          nonFreeTier,
          visionMode: entry.effectiveVision,
          imageGenMode: entry.effectiveImageGen,
          isSyntheticDefault,
        };

        const isDedicatedNativeImageModel =
          primaryCap === "image_generation" &&
          entry.effectiveImageGen === "native_model" &&
          effectiveTier !== "free";
        const tierBelowFloor =
          policy.strictCapabilityFloor &&
          !allowUnprobedPassThrough &&
          !isDedicatedNativeImageModel &&
          modelTierRank(effectiveTier) < modelTierRank(minTier);
        if (tierBelowFloor) {
          if (isSameModelFailoverMatch) {
            sameModelCandidates.push(candidateObj);
            deferredFloorSkips.push({
              providerId: prov.id,
              modelId: displayModelId,
              reason: "below_tier_floor",
              detail: `模型有效档位 (${effectiveTier}) 低于当前任务底线 (${minTier})`,
            });
          } else {
            pushSkip(
              prov.id,
              displayModelId,
              "below_tier_floor",
              `模型有效档位 (${effectiveTier}) 低于当前任务底线 (${minTier})`,
            );
          }
          continue;
        }

        // Upward borrow guard when allowUpwardBorrow is disabled (except during retry_escalate / image_create / vision:any)
        const strictlyAboveTarget =
          !allowUnprobedPassThrough &&
          modelTierRank(effectiveTier) > modelTierRank(targetTier);
        if (
          !allowUpwardBorrow &&
          strictlyAboveTarget &&
          request.phase === "quota_failover" &&
          !requiredCaps.has("image_generation")
        ) {
          pushSkip(
            prov.id,
            displayModelId,
            "below_tier_floor",
            `已禁用同档耗尽向上借档（候选 ${effectiveTier} 高于目标档位 ${targetTier}）`,
          );
          continue;
        }

        eligible.push(candidateObj);
      }
    }

    // Apply 3-tier relaxation for heterogeneous constraint
    let poolCandidates = eligible;
    if (heteroRef && eligible.length > 0) {
      const tier1 = eligible.filter(
        (c) =>
          c.provider.id !== heteroRef.providerId &&
          isHeterogeneousFamily(
            heteroRef.modelId,
            c.entry.modelId,
            heteroProfile,
            c.profile,
          ),
      );
      const tier2 = eligible.filter(
        (c) => c.provider.id !== heteroRef.providerId,
      );
      const tier3 = eligible.filter((c) =>
        isHeterogeneousFamily(
          heteroRef.modelId,
          c.entry.modelId,
          heteroProfile,
          c.profile,
        ),
      );
      const chosen =
        tier1.length > 0
          ? tier1
          : tier2.length > 0
            ? tier2
            : tier3.length > 0
              ? tier3
              : [];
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

    const findMatchingCandidate = (
      target: { providerId: string; modelId?: string },
      candidates: ReadonlyArray<InternalCandidate> = poolCandidates,
    ): InternalCandidate | null => {
      const wantProv = target.providerId.trim();
      const wantModel = (target.modelId ?? "").trim();
      if (!wantProv) return null;
      if (!wantModel) {
        return (
          candidates.find((c) => c.provider.id === wantProv) ?? null
        );
      }
      return (
        candidates.find(
          (c) =>
            c.provider.id === wantProv &&
            c.entry.modelId === wantModel,
        ) ??
        candidates.find(
          (c) =>
            c.provider.id === wantProv &&
            c.entry.modelId.toLowerCase() === wantModel.toLowerCase(),
        ) ??
        null
      );
    };

    const scoreCandidate = (c: InternalCandidate): number => {
      let score = 0;
      const tierDiff = modelTierRank(c.effectiveTier) - modelTierRank(targetTier);
      if (tierDiff === 0) score += 40;
      else if (tierDiff > 0) score += allowUpwardBorrow ? 25 : 0;

      if (requiredCaps.has("vision") || preferredCaps.has("vision")) {
        if (c.visionMode === "native") score += 25;
        else if (c.visionMode === "file_fallback") score += 8;
      }
      if (requiredCaps.has("image_generation")) {
        if (c.imageGenMode === "native_model") score += 20;
        else if (c.imageGenMode === "cli_tool") score += 15;
      }
      for (const cap of preferredCaps) {
        if (c.entry.capabilities.includes(cap)) score += 10;
      }
      for (const cliCap of preferredCliCaps) {
        if (c.providerCaps.includes(cliCap)) score += 8;
      }
      const remPct = getQuotaRemainingPercent(
        c.provider.id,
        c.entry.poolId,
        c.entry.modelId,
        c.profile,
        env.usageSummary,
      );
      if (remPct !== null) {
        score += Math.round((Math.max(0, Math.min(100, remPct)) / 100) * 15);
      }
      if (
        currentProviderId &&
        !heteroRef &&
        c.provider.id === currentProviderId
      ) {
        score += c.profile.supportsInSessionModelSwitch ? 6 : 3;
      }
      return score;
    };

    const finalizeSelection = (
      picked: InternalCandidate,
      source: DispatchSelectionSource,
      desiredEffort: string | null | undefined,
      reasonDetail?: string,
    ): DispatchDecisionRecord => {
      const resolvedEffort = snapSupportedEffort(
        picked.entry,
        desiredEffort ??
          (isEscalate ? "high" : difficultyDefaultEffort(difficulty)),
      );
      const switchMode = currentProviderId
        ? resolveModelSwitchMode({
            fromProviderId: currentProviderId,
            toProviderId: picked.provider.id,
            toModelId: picked.entry.modelId || null,
            profile: picked.profile,
          })
        : undefined;

      const previewCandidates = [...poolCandidates]
        .filter(
          (c) =>
            !(
              c.provider.id === picked.provider.id &&
              c.entry.modelId === picked.entry.modelId
            ) && c.poolKey !== picked.poolKey,
        )
        .sort((a, b) => scoreCandidate(b) - scoreCandidate(a));
      const fallbackPreview: DispatchDecisionRecord["fallbackPreview"] = [];
      const seenPreviewPools = new Set<string>([picked.poolKey]);
      for (const cand of previewCandidates) {
        if (seenPreviewPools.has(cand.poolKey)) continue;
        seenPreviewPools.add(cand.poolKey);
        fallbackPreview.push({
          providerId: cand.provider.id,
          modelId: cand.entry.modelId,
          poolKey: cand.poolKey,
        });
        if (fallbackPreview.length >= 2) break;
      }

      const label = `${picked.provider.id}${picked.entry.modelId ? ` / ${picked.entry.modelId}` : ""}`;
      const imageGenVia: ImageGenerationVia | undefined =
        requiredCaps.has("image_generation")
          ? picked.imageGenMode === "cli_tool"
            ? "cli_tool"
            : "native_model"
          : undefined;
      const viaImageTool =
        imageGenVia !== undefined ? imageGenVia === "cli_tool" : undefined;
      const activeCliImageSources =
        imageGenVia === "cli_tool"
          ? resolveMatchingImageGenSources(
              effectiveImageGenSources,
              picked.provider,
              picked.providerCaps,
            ).filter((s) => s.available)
          : [];
      const imageGenSource: string | undefined =
        imageGenVia === "native_model"
          ? "原生生图模型"
          : imageGenVia === "cli_tool"
            ? activeCliImageSources[0]?.label ||
              (picked.provider.id === "antigravity"
                ? "Antigravity 内置生图工具"
                : `${picked.provider.displayName} 内置生图工具`)
            : undefined;
      const matchedCapabilities = Array.from(requiredCaps).filter((cap) => {
        if (cap === "vision") return picked.visionMode !== "none";
        if (cap === "image_generation") return picked.imageGenMode !== "none";
        return picked.entry.capabilities.includes(cap) || picked.isSyntheticDefault;
      });

      const sourceLabelMap: Record<DispatchSelectionSource, string> = {
        explicit_override: "显式指定",
        same_cli_same_model_pool: "同 CLI 换池接力",
        cross_cli_same_model: "跨 CLI 同款接力",
        activity_preferred: "活动首选",
        capability_pool_ladder: "能力梯队顺位",
        tier_upward_borrow: "同能力向上借档",
        auto_scored_catalog: "能力目录自动打分",
        stopped_no_qualified: "无合格候选",
        model_pool_dispatch: "模型池调度",
        matrix_exact_match: "模型池调度",
        matrix_upward_borrow: "矩阵向上借档",
        matrix_quality_bias: "质量优先升档",
        matrix_economy_fast: "省流轻量优先",
        matrix_retry_effort_bump: "高难重试升强度",
        matrix_downgrade_fallback: "矩阵池内可控降级",
        matrix_soft_capability_fallback: "池内软能力降级",
        stopped_matrix_empty: "尚未选择模型",
      };

      const imageGenSuffix =
        imageGenVia === "cli_tool"
          ? `（经 CLI 生图工具：${imageGenSource}）`
          : imageGenVia === "native_model"
            ? "（原生生图模型）"
            : "";

      const reasonSummary =
        reasonDetail ??
        `已按「${activityProfile.label} · ${difficulty}」通过${sourceLabelMap[source]}选中 ${label}${resolvedEffort ? `（推理强度 ${resolvedEffort}）` : ""}${imageGenSuffix}。`;

      const decision: DispatchDecisionRecord = {
        resolved: true,
        selected: {
          providerId: picked.provider.id,
          modelId: picked.entry.modelId,
          effort: resolvedEffort,
          effectiveTier: picked.nonFreeTier,
          poolKey: picked.poolKey,
          ...(switchMode ? { switchMode } : {}),
          matchedCapabilities,
          ...(viaImageTool !== undefined ? { viaImageTool } : {}),
          ...(imageGenVia !== undefined ? { imageGenVia } : {}),
          ...(imageGenSource !== undefined ? { imageGenSource } : {}),
        },
        selectionSource: source,
        reasonSummary,
        effectiveRequirement,
        fallbackPreview,
        skippedCandidates,
      };
      getDefaultLocalDiagnosticLogger().logDebug({
        domain: "routing",
        event: "routing.selected",
        message: reasonSummary,
        payload: {
          activity: reqActivity,
          path: "legacy_catalog",
          resolved: true,
          selectionSource: source,
          providerId: picked.provider.id,
          modelId: picked.entry.modelId,
          modelTier: picked.nonFreeTier,
          effort: resolvedEffort,
          candidatePoolSize: poolCandidates.length,
          cooledPoolCount: skippedCandidates.filter(
            (s) => s.reason === "pool_cooldown" || s.reason === "visited_pool",
          ).length,
          skippedCount: skippedCandidates.length,
        },
      });
      return decision;
    };

    // ─── Step 3: Quota Failover Priority (F1 -> F2) ─────────────────────
    if (request.phase === "quota_failover" && currentCanonical) {
      const sameCanonical = (c: InternalCandidate, allowVariant: boolean) => {
        if (!c.canonical) return false;
        if (c.canonical === currentCanonical) return true;
        if (!allowVariant) return false;
        return (
          stripModelVariantSuffix(c.canonical) === currentVariantBase &&
          compareModelTiers(c.effectiveTier, currentEffectiveTier ?? "medium") === 0
        );
      };

      const failoverLookupPool: InternalCandidate[] = heteroRef
        ? poolCandidates
        : (() => {
            const seen = new Set<string>();
            const merged: InternalCandidate[] = [];
            for (const c of [...poolCandidates, ...sameModelCandidates]) {
              const key = `${c.provider.id}\0${c.entry.modelId}`;
              if (seen.has(key)) continue;
              seen.add(key);
              merged.push(c);
            }
            return merged;
          })();

      if (policy.preferSameCli) {
        for (const allowVariant of [false, true]) {
          const hit = failoverLookupPool.find(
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
          const hit = failoverLookupPool.find(
            (c) =>
              c.provider.id !== currentProviderId &&
              sameCanonical(c, allowVariant),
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

      for (const s of deferredFloorSkips) {
        pushSkip(s.providerId, s.modelId, s.reason, s.detail);
      }
    }

    // ─── Step 4: Ranked Selection ───────────────────────────────────────
    // 4.1 Explicit override (initial / manual_handoff)
    const explicit = request.contextHints?.explicitOverride;
    if (
      explicit?.providerId?.trim() &&
      (request.phase === "initial" || request.phase === "manual_handoff")
    ) {
      const hit = findMatchingCandidate(explicit);
      if (hit) {
        return finalizeSelection(
          hit,
          "explicit_override",
          explicit.effort,
        );
      }
      if (request.phase === "manual_handoff" || request.strictExplicitOverride) {
        return {
          resolved: false,
          selectionSource: "stopped_no_qualified",
          reasonSummary: `显式指定目标 ${explicit.providerId}${explicit.modelId ? ` / ${explicit.modelId}` : ""} 不满足当前任务硬性能力/健康条件，未静默降级或丢图。`,
          effectiveRequirement,
          fallbackPreview: [],
          skippedCandidates,
        };
      }
    }

    // 4.2 High-difficulty retry_escalate: bump reasoning effort on same high model first
    if (
      isEscalate &&
      originalDifficulty === "high" &&
      currentProviderId &&
      currentModelId
    ) {
      const sameHigh = findMatchingCandidate({
        providerId: currentProviderId,
        modelId: currentModelId,
      });
      if (sameHigh && sameHigh.effectiveTier === "high") {
        const higherEffort = pickHigherSupportedEffort(
          sameHigh.entry,
          request.currentTarget?.effort,
        );
        if (higherEffort) {
          return finalizeSelection(
            sameHigh,
            "activity_preferred",
            higherEffort,
            `推理强度升档 (${request.currentTarget?.effort || "default"} → ${higherEffort})：${sameHigh.provider.id} / ${sameHigh.entry.modelId}`,
          );
        }
      }
    }

    // 4.3 Activity preferred target (ONLY on initial — intentionally bypassed on retry_escalate & quota_failover!)
    if (
      request.phase === "initial" &&
      activityRule?.enabled !== false &&
      activityRule?.preferredTarget?.providerId
    ) {
      const hit = findMatchingCandidate(activityRule.preferredTarget);
      if (hit) {
        return finalizeSelection(
          hit,
          "activity_preferred",
          activityRule.preferredTarget.effort,
        );
      }
    }

    const pickFromLadders = (
      ladders: ReadonlyArray<CapabilityPoolKey>,
      excludeCurrentModel: boolean,
    ): { candidate: InternalCandidate; target: PoolCandidateTarget; ladder: CapabilityPoolKey } | null => {
      for (const ladder of ladders) {
        const entries = env.capabilityPools[ladder] ?? [];
        for (const item of entries) {
          const hit = findMatchingCandidate(item);
          if (!hit) continue;
          if (
            excludeCurrentModel &&
            hit.provider.id === currentProviderId &&
            hit.entry.modelId === currentModelId
          ) {
            continue;
          }
          return { candidate: hit, target: item, ladder };
        }
      }
      return null;
    };

    // 4.4 Primary capability pool ladders
    const primaryLadders = resolveCandidateLadders(
      reqActivity,
      Array.from(requiredCaps),
      targetTier,
    );
    const ladderHit =
      pickFromLadders(primaryLadders, isEscalate) ??
      (isEscalate ? pickFromLadders(primaryLadders, false) : null);
    if (ladderHit) {
      const isBorrowed =
        modelTierRank(ladderHit.candidate.effectiveTier) > modelTierRank(targetTier);
      return finalizeSelection(
        ladderHit.candidate,
        isBorrowed && !requiredCaps.has("image_generation")
          ? "tier_upward_borrow"
          : "capability_pool_ladder",
        ladderHit.target.effort,
      );
    }

    // 4.5 Upward tier borrowing ladder (never silently downgrade!)
    if (allowUpwardBorrow) {
      const upwardLadders = resolveUpwardBorrowLadders(targetTier);
      const borrowHit =
        pickFromLadders(upwardLadders, isEscalate) ??
        (isEscalate ? pickFromLadders(upwardLadders, false) : null);
      if (borrowHit) {
        return finalizeSelection(
          borrowHit.candidate,
          "tier_upward_borrow",
          borrowHit.target.effort,
        );
      }
    }

    // 4.6 Auto-scored catalog fallback
    let scoredPool = poolCandidates;
    if (isEscalate && currentProviderId && currentModelId) {
      const different = poolCandidates.filter(
        (c) =>
          !(
            c.provider.id === currentProviderId &&
            c.entry.modelId === currentModelId
          ),
      );
      if (different.length > 0) {
        scoredPool = different;
      }
    }
    if (scoredPool.length > 0) {
      const ranked = [...scoredPool].sort((a, b) => {
        const diff = scoreCandidate(b) - scoreCandidate(a);
        if (diff !== 0) return diff;
        return (
          a.provider.id.localeCompare(b.provider.id) ||
          a.entry.modelId.localeCompare(b.entry.modelId)
        );
      });
      const picked = ranked[0]!;
      const isBorrowed =
        modelTierRank(picked.effectiveTier) > modelTierRank(targetTier);
      return finalizeSelection(
        picked,
        isBorrowed && !requiredCaps.has("image_generation")
          ? "tier_upward_borrow"
          : "auto_scored_catalog",
        undefined,
      );
    }

    // ─── Step 6: Terminal Stop Explanation ──────────────────────────────
    const cooledCount = skippedCandidates.filter(
      (s) => s.reason === "pool_cooldown" || s.reason === "visited_pool",
    ).length;
    const missingCapCount = skippedCandidates.filter(
      (s) => s.reason === "missing_model_capability",
    ).length;
    const disabledCount = skippedCandidates.filter(
      (s) => s.reason === "model_disabled",
    ).length;
    const unavailableCount = skippedCandidates.filter(
      (s) => s.reason === "provider_unavailable",
    ).length;

    let reasonSummary: string;
    if (requiredCaps.has("image_generation")) {
      const detailParts: string[] = [
        `${missingCapCount} 个非生图模型`,
        `${cooledCount} 个冷却/已试池`,
      ];
      if (disabledCount > 0) detailParts.push(`${disabledCount} 个已禁用模型`);
      if (unavailableCount > 0) detailParts.push(`${unavailableCount} 个不可用 CLI`);
      reasonSummary = `当前任务「${activityProfile.label}」需要 image_generation 生图能力；未找到可用的原生生图模型或具备 native_image_gen 工具的 CLI（已跳过 ${detailParts.join("、")}），未静默回退到纯文本模型。请等待额度恢复、在能力目录标记生图模型或启用生图工具，或手动降级为程序化 SVG/Canvas 占位。`;
    } else if (requiredCaps.has("vision")) {
      reasonSummary = `当前任务包含视觉需求，需要 vision 视觉理解能力；已跳过 ${cooledCount} 个冷却/已试池与 ${missingCapCount} 个纯文本模型，未静默丢图降级。请等待池冷却重置、解除冷却，或手动放行纯文本回退。`;
    } else if (env.dailyBudgetExceeded) {
      reasonSummary = "已达到工作台每日预算上限，已停止调度新模型。";
    } else {
      reasonSummary = `未找到满足「${activityProfile.label} · 最低档位 ${minTier}」的健康模型（共跳过 ${skippedCandidates.length} 个候选），已停止并保留现场。`;
    }

    const stoppedDecision: DispatchDecisionRecord = {
      resolved: false,
      selectionSource: "stopped_no_qualified",
      reasonSummary,
      effectiveRequirement,
      fallbackPreview: [],
      skippedCandidates,
    };
    getDefaultLocalDiagnosticLogger().logWarn({
      domain: "routing",
      event: "routing.selected",
      message: reasonSummary,
      payload: {
        activity: reqActivity,
        path: "legacy_catalog",
        resolved: false,
        selectionSource: "stopped_no_qualified",
        providerId: null,
        modelId: null,
        modelTier: null,
        candidatePoolSize: poolCandidates.length,
        cooledPoolCount: cooledCount,
        skippedCount: skippedCandidates.length,
      },
    });
    return stoppedDecision;
  }
}
