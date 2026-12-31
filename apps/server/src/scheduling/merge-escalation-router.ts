import {
  DEFAULT_MODEL_FALLBACK_POLICY,
  compareCapabilityTiers,
  inferModelCapabilityTier,
  isModelSelectedInPool,
  modelTierToLegacyTier,
  normalizeModelPoolConfig,
  normalizeTaskTypeRoutingConfig,
  type DispatchDecisionRecord,
  type ModelFallbackPolicy,
  type ModelFallbackTarget,
} from "@gamestudio/protocol";
import {
  resolveWorkerRouting,
  type WorkerRoutingSettingsLike,
} from "../services/routing-and-skills-service.js";
import {
  resolveProviderFailoverProfile,
  type ProviderFailoverProfile,
} from "./acp-provider-registry.js";
import {
  CapabilityDispatchResolver,
  resolveEffectiveDispatchSettings,
} from "./capability-dispatch.js";
import { isDifferentModelFamily } from "./cross-cli-collaboration.js";
import type { QuotaCooldownRegistry } from "./model-failover.js";
import type { DiscoveredProviderInfo } from "./runtime-driver.js";
import type { SchedulingTicket } from "./types.js";

const EFFORT_LADDER = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;

export interface IntegratorTargetSnapshot {
  providerId: string;
  modelId: string | null;
  modelEffort: string | null;
  modelTier: "t1" | "t2" | "t3";
}

export interface ResolvedIntegratorTarget extends IntegratorTargetSnapshot {
  escalated: boolean;
  escalationBasis: string | null;
  dispatchDecision?: DispatchDecisionRecord | null;
}

export interface ResolveIntegratorTargetInput {
  escalated: boolean;
  previousTarget?: IntegratorTargetSnapshot | null;
  ticket: SchedulingTicket;
  settings: WorkerRoutingSettingsLike & { modelFallbackPolicy?: ModelFallbackPolicy };
  providers: DiscoveredProviderInfo[];
  cooldowns?: QuotaCooldownRegistry;
  usageSummary?: import("@gamestudio/protocol").SubscriptionUsageSummary | null;
  profilesByProvider?: ReadonlyMap<string, ProviderFailoverProfile>;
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

function effortRank(raw: string | null | undefined): number {
  const norm = (raw ?? "").trim().toLowerCase();
  if (!norm) return -1;
  const idx = EFFORT_LADDER.indexOf(norm as (typeof EFFORT_LADDER)[number]);
  return idx >= 0 ? idx : EFFORT_LADDER.length - 3;
}

function isPoolAvailable(input: {
  providerId: string;
  modelId: string | null;
  cooldowns?: QuotaCooldownRegistry;
  usageSummary?: import("@gamestudio/protocol").SubscriptionUsageSummary | null;
  safetyBufferPercent: number;
  profilesByProvider?: ReadonlyMap<string, ProviderFailoverProfile>;
}): boolean {
  if (!input.cooldowns) return true;
  const profile = getProfile(input.profilesByProvider, input.providerId);
  const poolId = profile.extractPoolId(input.modelId ?? "");
  const cooled =
    input.cooldowns.isPoolCooled(input.providerId, poolId) ??
    input.cooldowns.checkLiveUsageBuffer(
      input.providerId,
      poolId,
      input.usageSummary,
      input.safetyBufferPercent,
      profile,
      input.modelId,
    );
  return !cooled;
}

function pickEscalatedEffort(
  model: DiscoveredProviderInfo["models"] extends Array<infer M> | undefined
    ? M | undefined
    : undefined,
  currentEffort: string | null | undefined,
  preferMax = false,
): string | null {
  const supported = model?.supportedEfforts;
  if (!supported || supported.length === 0) {
    return null;
  }
  const ranked = [...supported].sort(
    (a, b) => effortRank(a.value) - effortRank(b.value),
  );
  if (preferMax) {
    const highOpt = ranked.find((o) => o.value.toLowerCase() === "high");
    return highOpt ? highOpt.value : ranked[ranked.length - 1]!.value;
  }
  const curRank = effortRank(currentEffort);
  if (curRank < 0) {
    const highOpt = ranked.find((o) => o.value.toLowerCase() === "high");
    return highOpt ? highOpt.value : ranked[ranked.length - 1]!.value;
  }
  const strictlyHigher = ranked.find((o) => effortRank(o.value) > curRank);
  return strictlyHigher ? strictlyHigher.value : null;
}

function findModelMeta(provider: DiscoveredProviderInfo, modelId: string | null) {
  if (!modelId || !Array.isArray(provider.models)) return undefined;
  return (
    provider.models.find((m) => m.id === modelId) ??
    provider.models.find((m) => m.id.toLowerCase() === modelId.toLowerCase())
  );
}

/**
 * 解析 L1 合并整合者目标（支持标准档与真正的能力升档）：
 * 升档阶梯：
 *   1. 若上一轮非 T3（或存在更高能力档的 tierT3Model / 可用 T3 模型）→ 优先升到 T3 并拉升 effort；
 *   2. 若上一轮已是 T3 且支持更高推理档位 effort → 严格拉升 effort（如 medium -> high -> xhigh）；
 *   3. 若已是 T3 且无更高 effort → 跳过冷却池，优先切往异构强模型家族 / 另一可用 CLI（兼容 explicit fallbacks）；
 *   4. 极限单 CLI 单模型无 effort 环境 → 保持当前模型不降级、不选 free，返回清晰深度诊断标识。
 */
export function resolveIntegratorTarget(
  input: ResolveIntegratorTargetInput,
): ResolvedIntegratorTarget {
  const safetyBufferPercent = input.settings.modelFallbackPolicy?.safetyBufferPercent ?? 5;
  const availableProviders = input.providers.filter((p) => p.available);
  const providerMap = new Map(availableProviders.map((p) => [p.id, p]));

  const baseRouting = resolveWorkerRouting({
    explicitTaskType: "integration",
    roleLabel: "合并集成",
    taskTitle: input.ticket.title,
    goalMd: input.ticket.mandate,
    attemptNo: 1,
    settings: input.settings,
    providers: input.providers,
    profilesByProvider: input.profilesByProvider,
    cooldowns: input.cooldowns,
    usageSummary: input.usageSummary,
  });

  const baseline: IntegratorTargetSnapshot = input.previousTarget ?? {
    providerId: baseRouting.providerId,
    modelId: baseRouting.modelId,
    modelEffort: baseRouting.modelEffort ?? null,
    modelTier: baseRouting.modelTier,
  };

  if (input.settings.dispatchSchemaVersion === 3) {
    const effectiveSettings = resolveEffectiveDispatchSettings(
      {
        dispatchSchemaVersion: input.settings.dispatchSchemaVersion,
        dispatchPreset: input.settings.dispatchPreset,
        modelCatalogOverrides: input.settings.modelCatalogOverrides,
        capabilityPools: input.settings.capabilityPools,
        activityRouting: input.settings.activityRouting,
        modelPool: input.settings.modelPool,
        dispatcherAgent: input.settings.dispatcherAgent ?? "opencode2",
        dispatcherModel: input.settings.dispatcherModel ?? "",
        dispatcherEffort: input.settings.dispatcherEffort ?? "",
        workerAgent: input.settings.workerAgent,
        workerModel: input.settings.workerModel,
        workerEffort: input.settings.workerEffort,
        tierT1Model: input.settings.tierT1Model,
        tierT2Model: input.settings.tierT2Model,
        tierT3Model: input.settings.tierT3Model,
        taskRouting: normalizeTaskTypeRoutingConfig(input.settings.taskRouting),
        modelFallbackPolicy:
          input.settings.modelFallbackPolicy ?? DEFAULT_MODEL_FALLBACK_POLICY,
      },
      input.providers,
    );
    const pool =
      effectiveSettings.modelPool ??
      normalizeModelPoolConfig(input.settings.modelPool);
    const prevProv = providerMap.get(baseline.providerId);
    const prevMid =
      baseline.modelId?.trim() || prevProv?.defaultModelId?.trim() || null;
    const prevMeta = prevProv ? findModelMeta(prevProv, prevMid) : undefined;
    const resolver = new CapabilityDispatchResolver(input.cooldowns);
    const env = {
      providers: input.providers,
      profilesByProvider: input.profilesByProvider,
      cooldowns: input.cooldowns,
      usageSummary: input.usageSummary,
      policy: input.settings.modelFallbackPolicy ?? DEFAULT_MODEL_FALLBACK_POLICY,
      capabilityPools: effectiveSettings.capabilityPools,
      activityRouting: effectiveSettings.activityRouting,
      catalogOverrides: effectiveSettings.modelCatalogOverrides,
      modelPool: pool,
    };

    if (!input.escalated) {
      const dec = resolver.resolve(
        { activity: "merge_resolve", phase: "initial" },
        env,
      );
      if (dec.resolved && dec.selected) {
        return {
          providerId: dec.selected.providerId,
          modelId: dec.selected.modelId || null,
          modelEffort: dec.selected.effort,
          modelTier: modelTierToLegacyTier(dec.selected.effectiveTier),
          escalated: false,
          escalationBasis: null,
          dispatchDecision: dec,
        };
      }
      return {
        ...baseline,
        escalated: false,
        escalationBasis: null,
        dispatchDecision: dec,
      };
    }

    if (
      prevProv &&
      prevMid &&
      isModelSelectedInPool(pool, prevProv.id, prevMid) &&
      isPoolAvailable({
        providerId: prevProv.id,
        modelId: prevMid,
        cooldowns: input.cooldowns,
        usageSummary: input.usageSummary,
        safetyBufferPercent,
        profilesByProvider: input.profilesByProvider,
      })
    ) {
      const higherEffort = pickEscalatedEffort(prevMeta, baseline.modelEffort, false);
      if (higherEffort) {
        return {
          providerId: prevProv.id,
          modelId: prevMeta?.id ?? prevMid,
          modelEffort: higherEffort,
          modelTier: baseline.modelTier,
          escalated: true,
          escalationBasis: `推理档位升档 (${baseline.modelEffort || "default"} → ${higherEffort})`,
        };
      }
    }

    const escDec = resolver.resolve(
      {
        activity: "merge_resolve",
        difficulty: "high",
        phase: "retry_escalate",
        ...(prevMid
          ? {
              contextHints: {
                heterogeneousFrom: {
                  providerId: baseline.providerId,
                  modelId: prevMid,
                },
              },
            }
          : {}),
      },
      env,
    );
    if (escDec.resolved && escDec.selected) {
      return {
        providerId: escDec.selected.providerId,
        modelId: escDec.selected.modelId || null,
        modelEffort: escDec.selected.effort,
        modelTier: modelTierToLegacyTier(escDec.selected.effectiveTier),
        escalated: true,
        escalationBasis: `模型池升档 (${escDec.selected.providerId}/${escDec.selected.modelId})`,
        dispatchDecision: escDec,
      };
    }
    const retryAnyDec = resolver.resolve(
      {
        activity: "merge_resolve",
        difficulty: "high",
        phase: "retry_escalate",
      },
      env,
    );
    if (retryAnyDec.resolved && retryAnyDec.selected) {
      return {
        providerId: retryAnyDec.selected.providerId,
        modelId: retryAnyDec.selected.modelId || null,
        modelEffort: retryAnyDec.selected.effort,
        modelTier: modelTierToLegacyTier(retryAnyDec.selected.effectiveTier),
        escalated: true,
        escalationBasis: `模型池升档 (${retryAnyDec.selected.providerId}/${retryAnyDec.selected.modelId})`,
        dispatchDecision: retryAnyDec,
      };
    }
    return {
      ...baseline,
      escalated: true,
      escalationBasis: "当前模型池内无更高可用模型/档位，已启用深度诊断整合轮",
      dispatchDecision: retryAnyDec,
    };
  }

  if (!input.escalated) {
    let decision: DispatchDecisionRecord | null = null;
    if (input.providers.length > 0) {
      const effectiveSettings = resolveEffectiveDispatchSettings(
        {
          dispatchSchemaVersion: input.settings.dispatchSchemaVersion,
          dispatchPreset: input.settings.dispatchPreset,
          modelCatalogOverrides: input.settings.modelCatalogOverrides,
          capabilityPools: input.settings.capabilityPools,
          activityRouting: input.settings.activityRouting,
          dispatcherAgent: input.settings.dispatcherAgent ?? "opencode2",
          dispatcherModel: input.settings.dispatcherModel ?? "",
          dispatcherEffort: input.settings.dispatcherEffort ?? "",
          workerAgent: input.settings.workerAgent,
          workerModel: input.settings.workerModel,
          workerEffort: input.settings.workerEffort,
          tierT1Model: input.settings.tierT1Model,
          tierT2Model: input.settings.tierT2Model,
          tierT3Model: input.settings.tierT3Model,
          taskRouting: normalizeTaskTypeRoutingConfig(input.settings.taskRouting),
          modelFallbackPolicy:
            input.settings.modelFallbackPolicy ?? DEFAULT_MODEL_FALLBACK_POLICY,
        },
        input.providers,
      );
      const resolver = new CapabilityDispatchResolver(input.cooldowns);
      decision = resolver.resolve(
        { activity: "merge_resolve", phase: "initial" },
        {
          providers: input.providers,
          profilesByProvider: input.profilesByProvider,
          cooldowns: input.cooldowns,
          usageSummary: input.usageSummary,
          policy:
            input.settings.modelFallbackPolicy ?? DEFAULT_MODEL_FALLBACK_POLICY,
          capabilityPools: effectiveSettings.capabilityPools,
          activityRouting: effectiveSettings.activityRouting,
          catalogOverrides: effectiveSettings.modelCatalogOverrides,
        },
      );
      if (decision.resolved && decision.selected && input.settings.dispatchSchemaVersion === 2) {
        return {
          providerId: decision.selected.providerId,
          modelId: decision.selected.modelId || null,
          modelEffort: decision.selected.effort,
          modelTier: modelTierToLegacyTier(decision.selected.effectiveTier),
          escalated: false,
          escalationBasis: null,
          dispatchDecision: decision,
        };
      }
    }
    return {
      ...baseline,
      escalated: false,
      escalationBasis: null,
      dispatchDecision: decision,
    };
  }

  const prevProvider = providerMap.get(baseline.providerId);
  const prevModelId =
    baseline.modelId?.trim() || prevProvider?.defaultModelId?.trim() || null;
  const prevModelMeta = prevProvider
    ? findModelMeta(prevProvider, prevModelId)
    : undefined;
  const prevInferredTier = prevModelId
    ? inferModelCapabilityTier(prevModelId)
    : baseline.modelTier;
  const prevEffectiveTier: "t1" | "t2" | "t3" =
    prevInferredTier === "free" ? "t1" : prevInferredTier;
  const prevProfile = getProfile(input.profilesByProvider, baseline.providerId);

  const canUseCandidate = (providerId: string, modelId: string): boolean => {
    const prov = providerMap.get(providerId);
    if (!prov) return false;
    if (Array.isArray(prov.models) && prov.models.length > 0 && !findModelMeta(prov, modelId)) {
      return false;
    }
    const tier = inferModelCapabilityTier(modelId);
    if (tier === "free") return false;
    return isPoolAvailable({
      providerId,
      modelId,
      cooldowns: input.cooldowns,
      usageSummary: input.usageSummary,
      safetyBufferPercent,
      profilesByProvider: input.profilesByProvider,
    });
  };

  // 1. 优先尝试配置中的 tierT3Model（当上一轮低于 T3 或上一轮并非该模型且未处于冷却）
  const configuredT3 = (input.settings.tierT3Model ?? "").trim();
  if (configuredT3 && configuredT3 !== prevModelId && inferModelCapabilityTier(configuredT3) !== "free") {
    const t3Owner = availableProviders.find(
      (p) =>
        findModelMeta(p, configuredT3) &&
        isPoolAvailable({
          providerId: p.id,
          modelId: configuredT3,
          cooldowns: input.cooldowns,
          usageSummary: input.usageSummary,
          safetyBufferPercent,
          profilesByProvider: input.profilesByProvider,
        }),
    );
    if (t3Owner) {
      const modelMeta = findModelMeta(t3Owner, configuredT3);
      const nextEffort = pickEscalatedEffort(modelMeta, baseline.modelEffort, true);
      const tier = inferModelCapabilityTier(configuredT3);
      return {
        providerId: t3Owner.id,
        modelId: modelMeta?.id ?? configuredT3,
        modelEffort: nextEffort ?? baseline.modelEffort ?? null,
        modelTier: tier === "free" ? "t3" : tier,
        escalated: true,
        escalationBasis: `模型升档至 T3 旗舰 (${t3Owner.id}/${modelMeta?.id ?? configuredT3}${nextEffort ? ` · ${nextEffort}` : ""})`,
      };
    }
  }

  // 1b. v2 能力池中的 reasoning:high 候选项优先用于升档（当未配置 tierT3Model 或上一轮低于 T3）
  if (input.settings.dispatchSchemaVersion === 2 && prevEffectiveTier !== "t3") {
    const v2HighMembers = input.settings.capabilityPools?.["reasoning:high"] ?? [];
    for (const member of v2HighMembers) {
      if (member.providerId === baseline.providerId && member.modelId === prevModelId) {
        continue;
      }
      if (!canUseCandidate(member.providerId, member.modelId)) continue;
      const owner = providerMap.get(member.providerId);
      const modelMeta = owner ? findModelMeta(owner, member.modelId) : undefined;
      const nextEffort =
        member.effort?.trim() ||
        pickEscalatedEffort(modelMeta, baseline.modelEffort, true);
      const tier = inferModelCapabilityTier(member.modelId);
      return {
        providerId: member.providerId,
        modelId: modelMeta?.id ?? member.modelId,
        modelEffort: nextEffort ?? baseline.modelEffort ?? null,
        modelTier: tier === "free" ? "t3" : tier,
        escalated: true,
        escalationBasis: `能力档位升档至 T3 池 (${member.providerId}/${modelMeta?.id ?? member.modelId}${nextEffort ? ` · ${nextEffort}` : ""})`,
      };
    }
  }

  // 2. 若上一轮所在模型仍可用且不是最高 effort，直接在同一 T3 模型上严格拉高推理档位
  if (
    prevProvider &&
    prevModelId &&
    prevEffectiveTier === "t3" &&
    isPoolAvailable({
      providerId: prevProvider.id,
      modelId: prevModelId,
      cooldowns: input.cooldowns,
      usageSummary: input.usageSummary,
      safetyBufferPercent,
      profilesByProvider: input.profilesByProvider,
    })
  ) {
    const higherEffort = pickEscalatedEffort(prevModelMeta, baseline.modelEffort, false);
    if (higherEffort) {
      return {
        providerId: prevProvider.id,
        modelId: prevModelMeta?.id ?? prevModelId,
        modelEffort: higherEffort,
        modelTier: "t3",
        escalated: true,
        escalationBasis: `推理档位升档 (${baseline.modelEffort || "default"} → ${higherEffort})`,
      };
    }
  }

  // 3. 若上一轮是 T1/T2，优先在同一 CLI 或其他 CLI 中寻找严格更高能力档位（T3 > T2）的模型
  if (compareCapabilityTiers(prevEffectiveTier, "t3") < 0) {
    const higherCandidates: Array<{
      providerId: string;
      modelId: string;
      modelTier: "t1" | "t2" | "t3";
      effort: string | null;
      sameCli: boolean;
    }> = [];

    for (const prov of availableProviders) {
      for (const m of prov.models ?? []) {
        const tier = inferModelCapabilityTier(m.id);
        if (tier === "free") continue;
        if (compareCapabilityTiers(tier, prevEffectiveTier) <= 0) continue;
        if (!canUseCandidate(prov.id, m.id)) continue;
        higherCandidates.push({
          providerId: prov.id,
          modelId: m.id,
          modelTier: tier,
          effort: pickEscalatedEffort(m, baseline.modelEffort, true),
          sameCli: prov.id === baseline.providerId,
        });
      }
    }

    higherCandidates.sort((a, b) => {
      const tierDiff = compareCapabilityTiers(b.modelTier, a.modelTier);
      if (tierDiff !== 0) return tierDiff;
      return a.sameCli === b.sameCli ? 0 : a.sameCli ? -1 : 1;
    });

    if (higherCandidates.length > 0) {
      const picked = higherCandidates[0]!;
      return {
        providerId: picked.providerId,
        modelId: picked.modelId,
        modelEffort: picked.effort,
        modelTier: picked.modelTier,
        escalated: true,
        escalationBasis: `能力档位升档 (${prevEffectiveTier.toUpperCase()} → ${picked.modelTier.toUpperCase()} · ${picked.providerId}/${picked.modelId})`,
      };
    }
  }

  // 4. 检查用户显式配置的 integration.fallbacks / globalFallbacks（以及 v2 reasoning:high 池）
  const normalizedRules = normalizeTaskTypeRoutingConfig(input.settings.taskRouting);
  const v2PoolFallbacks: ModelFallbackTarget[] =
    input.settings.dispatchSchemaVersion === 2
      ? (input.settings.capabilityPools?.["reasoning:high"] ?? []).map((m) => ({
          providerId: m.providerId,
          modelId: m.modelId,
          ...(m.effort ? { effort: m.effort } : {}),
        }))
      : [];
  const explicitFallbacks: ModelFallbackTarget[] = [
    ...(normalizedRules.integration?.fallbacks ?? []),
    ...(input.settings.modelFallbackPolicy?.globalFallbacks ?? []),
    ...v2PoolFallbacks,
  ];
  for (const fb of explicitFallbacks) {
    if (fb.providerId === baseline.providerId && fb.modelId === prevModelId) {
      continue;
    }
    if (!canUseCandidate(fb.providerId, fb.modelId)) continue;
    const prov = providerMap.get(fb.providerId)!;
    const meta = findModelMeta(prov, fb.modelId);
    const tier = fb.tierOverride ?? inferModelCapabilityTier(fb.modelId);
    if (compareCapabilityTiers(tier, prevEffectiveTier) < 0) continue;
    const effort =
      fb.effort?.trim() || pickEscalatedEffort(meta, baseline.modelEffort, true);
    return {
      providerId: fb.providerId,
      modelId: meta?.id ?? fb.modelId,
      modelEffort: effort,
      modelTier: tier === "free" ? "t2" : tier,
      escalated: true,
      escalationBasis: `跨 CLI 备选强模型升档 (${fb.providerId}/${meta?.id ?? fb.modelId})`,
    };
  }

  // 5. 自动寻找异构强模型家族 / 另一可用 CLI（能力 >= prevEffectiveTier，绝不降级到 free）
  const heterogeneousCandidates: Array<{
    providerId: string;
    modelId: string;
    modelTier: "t1" | "t2" | "t3";
    effort: string | null;
    diffCli: boolean;
    diffFamily: boolean;
  }> = [];

  for (const prov of availableProviders) {
    const prof = getProfile(input.profilesByProvider, prov.id);
    for (const m of prov.models ?? []) {
      if (prov.id === baseline.providerId && m.id === prevModelId) continue;
      const tier = inferModelCapabilityTier(m.id);
      if (tier === "free") continue;
      if (compareCapabilityTiers(tier, prevEffectiveTier) < 0) continue;
      if (!canUseCandidate(prov.id, m.id)) continue;
      const diffCli = prov.id !== baseline.providerId;
      const diffFamily = isDifferentModelFamily(prevModelId, m.id, prevProfile, prof);
      if (!diffCli && !diffFamily) continue;
      heterogeneousCandidates.push({
        providerId: prov.id,
        modelId: m.id,
        modelTier: tier,
        effort: pickEscalatedEffort(m, baseline.modelEffort, true),
        diffCli,
        diffFamily,
      });
    }
  }

  heterogeneousCandidates.sort((a, b) => {
    const tierDiff = compareCapabilityTiers(b.modelTier, a.modelTier);
    if (tierDiff !== 0) return tierDiff;
    if (a.diffCli !== b.diffCli) return a.diffCli ? -1 : 1;
    return a.diffFamily === b.diffFamily ? 0 : a.diffFamily ? -1 : 1;
  });

  if (heterogeneousCandidates.length > 0) {
    const picked = heterogeneousCandidates[0]!;
    return {
      providerId: picked.providerId,
      modelId: picked.modelId,
      modelEffort: picked.effort,
      modelTier: picked.modelTier,
      escalated: true,
      escalationBasis: picked.diffCli
        ? `跨 CLI 异构强模型升档 (${picked.providerId}/${picked.modelId}${picked.effort ? ` · ${picked.effort}` : ""})`
        : `同 CLI 异构模型家族升档 (${picked.modelId}${picked.effort ? ` · ${picked.effort}` : ""})`,
    };
  }

  // 6. 若当前模型仍可用但无更高档位可切，至少尝试拉高自身 effort 或保留同模型进入深度整合轮
  if (prevProvider && prevModelId) {
    const higherSelfEffort = pickEscalatedEffort(prevModelMeta, baseline.modelEffort, false);
    if (higherSelfEffort) {
      return {
        providerId: prevProvider.id,
        modelId: prevModelMeta?.id ?? prevModelId,
        modelEffort: higherSelfEffort,
        modelTier: prevEffectiveTier,
        escalated: true,
        escalationBasis: `推理档位升档 (${baseline.modelEffort || "default"} → ${higherSelfEffort})`,
      };
    }
  }

  // 7. 极限单 CLI 单模型无 effort 兜底
  return {
    providerId: baseline.providerId,
    modelId: prevModelId,
    modelEffort: baseline.modelEffort ?? null,
    modelTier: prevEffectiveTier,
    escalated: true,
    escalationBasis: "当前环境无更高可用模型/档位，已启用深度诊断整合轮",
  };
}
