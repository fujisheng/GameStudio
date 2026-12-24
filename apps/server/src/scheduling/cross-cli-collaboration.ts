import { execFileSync } from "node:child_process";
import fs from "node:fs";
import {
  buildOutputLanguageDirective,
  compareCapabilityTiers,
  formatSprintContractPromptSection,
  inferBuiltinModelProfile,
  inferModelCapabilityTier,
  legacyTaskTypeToActivity,
  legacyTierToModelTier,
  modelTierToLegacyTier,
  normalizeActivityRoutingConfig,
  normalizeCapabilityPoolsConfig,
  normalizeOutputLanguage,
  normalizeTaskTypeRoutingConfig,
  resolveEffectiveModelCatalogEntry,
  resolveTaskRequiredCapabilityTier,
  stripModelVariantSuffix,
  type BlindReviewFinding,
  type BlindReviewResult,
  type BlindReviewSeverity,
  type BlindReviewVerdict,
  type DispatchActivityId,
  type DispatchDecisionRecord,
  type EffectiveImageGenMode,
  type EffectiveVisionMode,
  type ModelCapabilityId,
  type ModelCatalogOverrides,
  type ModelFallbackPolicy,
  type ModelPoolConfig,
  type NormalizedActivityRoutingConfig,
  type NormalizedCapabilityPoolsConfig,
  type OutputLanguage,
  type SchedulingTaskType,
  type SprintContract,
  type SubscriptionUsageSummary,
  type TaskDifficulty,
  type TaskTypeRoutingConfig,
  type TaskTypeRoutingRule,
  buildModelCatalogKey,
} from "@gamestudio/protocol";
import {
  deriveProviderCapabilities,
  resolveProviderFailoverProfile,
  type ProviderFailoverProfile,
} from "./acp-provider-registry.js";
import { CapabilityDispatchResolver } from "./capability-dispatch.js";
import type { QuotaCooldownRegistry } from "./model-failover.js";
import type { DiscoveredProviderInfo } from "./runtime-driver.js";
import type { WorkspaceMode } from "./types.js";

export interface SelectedPeerTarget {
  providerId: string;
  modelId: string;
  modelEffort?: string | null;
  modelTier: "t1" | "t2" | "t3";
  poolKey: string;
  decision?: DispatchDecisionRecord | null;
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

function extractBaseModelFamily(slug: string): string {
  const stripped = stripModelVariantSuffix(slug.toLowerCase().trim());
  const seg = stripped.split("-").slice(0, 2).join("-");
  return seg || stripped;
}

export function isDifferentModelFamily(
  aModelId: string | null | undefined,
  bModelId: string | null | undefined,
  aProfile?: ProviderFailoverProfile,
  bProfile?: ProviderFailoverProfile,
): boolean {
  const aSlug = (aProfile?.extractCanonicalModelId(aModelId ?? "") ?? (aModelId ?? "")).toLowerCase();
  const bSlug = (bProfile?.extractCanonicalModelId(bModelId ?? "") ?? (bModelId ?? "")).toLowerCase();
  if (!aSlug || !bSlug) return true;
  if (aSlug === bSlug) return false;
  return extractBaseModelFamily(aSlug) !== extractBaseModelFamily(bSlug);
}

function listEligibleCandidates(input: {
  providers: DiscoveredProviderInfo[];
  profilesByProvider?: ReadonlyMap<string, ProviderFailoverProfile>;
  cooldowns: QuotaCooldownRegistry;
  usageSummary?: SubscriptionUsageSummary | null;
  policy: ModelFallbackPolicy;
  requiredTier: "t1" | "t2" | "t3";
  requiredCapabilities?: ReadonlyArray<ModelCapabilityId>;
  catalogOverrides?: ModelCatalogOverrides;
  enforceFloor?: boolean;
}): Array<
  SelectedPeerTarget & {
    canonical: string;
    visionMode: EffectiveVisionMode;
    imageGenMode: EffectiveImageGenMode;
  }
> {
  const out: Array<
    SelectedPeerTarget & {
      canonical: string;
      visionMode: EffectiveVisionMode;
      imageGenMode: EffectiveImageGenMode;
    }
  > = [];
  const reqCaps = input.requiredCapabilities ?? [];
  const anyProviderHasModels = input.providers.some(
    (p) => Array.isArray(p.models) && p.models.length > 0,
  );
  for (const prov of input.providers) {
    if (!prov.available) continue;
    const profile = getProfile(input.profilesByProvider, prov.id);
    const cliCaps =
      Array.isArray(prov.capabilities) && prov.capabilities.length > 0
        ? prov.capabilities
        : deriveProviderCapabilities({
            id: prov.id,
            supportsHttpMcp: prov.supportsHttpMcp,
            supportsStdioMcp: prov.supportsStdioMcp,
            supportsImagePrompt: prov.supportsImagePrompt,
            supportsEffort: prov.supportsEffort,
            models: prov.models,
            failoverProfile: profile,
          });
    const models =
      Array.isArray(prov.models) && prov.models.length > 0
        ? prov.models
        : [{ id: "", name: "default" }];

    for (const m of models) {
      const poolId = profile.extractPoolId(m.id);
      const cooled =
        input.cooldowns.isPoolCooled(prov.id, poolId) ??
        input.cooldowns.checkLiveUsageBuffer(
          prov.id,
          poolId,
          input.usageSummary,
          input.policy.safetyBufferPercent,
          profile,
          m.id || null,
        );
      if (cooled) continue;

      const override = m.id
        ? input.catalogOverrides?.[buildModelCatalogKey(prov.id, m.id)] ?? null
        : null;
      const catalogEntry = m.id
        ? resolveEffectiveModelCatalogEntry({
            providerId: prov.id,
            model: m,
            poolId,
            cliCapabilities: cliCaps,
            override,
          })
        : null;
      if (catalogEntry && !catalogEntry.enabled) continue;

      if (reqCaps.length > 0 && (catalogEntry || anyProviderHasModels)) {
        const missing = reqCaps.some((cap) => {
          if (!catalogEntry) return true;
          if (cap === "vision") return catalogEntry.effectiveVision === "none";
          if (cap === "image_generation") return catalogEntry.effectiveImageGen === "none";
          return !catalogEntry.capabilities.includes(cap);
        });
        if (missing) continue;
      }

      const inferred = catalogEntry
        ? modelTierToLegacyTier(catalogEntry.defaultTier)
        : inferModelCapabilityTier(m.id || "t2");
      const safeTier: "t1" | "t2" | "t3" = inferred === "free" ? "t1" : inferred;
      const isFree = catalogEntry
        ? catalogEntry.defaultTier === "free"
        : inferred === "free";
      if (input.enforceFloor !== false && input.policy.strictCapabilityFloor) {
        if (isFree) continue;
        if (compareCapabilityTiers(safeTier, input.requiredTier) < 0) continue;
      }

      out.push({
        providerId: prov.id,
        modelId: m.id,
        modelEffort: catalogEntry?.defaultEffort ?? null,
        modelTier: safeTier,
        poolKey: input.cooldowns.buildPoolKey(prov.id, poolId),
        canonical: m.id ? profile.extractCanonicalModelId(m.id) : "",
        visionMode: catalogEntry?.effectiveVision ?? (cliCaps.includes("acp_image_input") ? "native" : cliCaps.includes("workspace_edit") ? "file_fallback" : "none"),
        imageGenMode: catalogEntry?.effectiveImageGen ?? (cliCaps.includes("native_image_gen") ? "cli_tool" : "none"),
      });
    }
  }
  return out;
}

/**
 * Selects a peer specialist for read-only cross-CLI consultation (`worker_consult_peer`).
 */
export function selectConsultPeer(input: {
  authorProviderId: string;
  authorModelId: string | null;
  ticketTaskType?: SchedulingTaskType | null;
  ticketModelTier?: "t1" | "t2" | "t3" | null;
  targetTaskType?: SchedulingTaskType | null;
  targetActivity?: DispatchActivityId | null;
  requiredCapabilities?: ModelCapabilityId[] | null;
  hasImages?: boolean;
  catalogOverrides?: ModelCatalogOverrides;
  capabilityPools?: NormalizedCapabilityPoolsConfig;
  activityRouting?: NormalizedActivityRoutingConfig;
  dispatchSchemaVersion?: 1 | 2 | 3;
  modelPool?: ModelPoolConfig;
  explicitTargetProviderId?: string | null;
  explicitTargetModelId?: string | null;
  policy: ModelFallbackPolicy;
  taskRouting:
    | TaskTypeRoutingConfig
    | Record<SchedulingTaskType, TaskTypeRoutingRule>;
  providers: DiscoveredProviderInfo[];
  profilesByProvider?: ReadonlyMap<string, ProviderFailoverProfile>;
  cooldowns: QuotaCooldownRegistry;
  usageSummary?: SubscriptionUsageSummary | null;
}): SelectedPeerTarget | null {
  const needsVision = Boolean(
    input.hasImages ||
      input.requiredCapabilities?.includes("vision") ||
      input.targetActivity === "ui_visual",
  );
  const needsImageGen = Boolean(
    input.requiredCapabilities?.includes("image_generation") ||
      input.targetActivity === "image_create",
  );
  const requiredCaps: ModelCapabilityId[] = Array.from(
    new Set<ModelCapabilityId>([
      ...(input.requiredCapabilities ?? []),
      ...(needsVision ? (["vision"] as ModelCapabilityId[]) : []),
      ...(needsImageGen ? (["image_generation"] as ModelCapabilityId[]) : []),
    ]),
  );
  const requiredTier = resolveTaskRequiredCapabilityTier({
    taskType: input.targetTaskType ?? input.ticketTaskType ?? "coding",
    primaryModelId: input.authorModelId,
    ticketModelTier: input.ticketModelTier,
  });
  const expProv = input.explicitTargetProviderId?.trim();
  const expModel = input.explicitTargetModelId?.trim();
  if (input.dispatchSchemaVersion === 3 && input.modelPool) {
    const resolver = new CapabilityDispatchResolver(input.cooldowns);
    const dec = resolver.resolve(
      {
        activity: input.targetActivity ?? (needsImageGen ? "image_create" : "verify_review"),
        difficulty:
          requiredTier === "t3" ? "high" : requiredTier === "t1" ? "low" : "medium",
        ...(requiredCaps.length > 0 ? { requiredCapabilities: requiredCaps } : {}),
        phase: "initial",
        contextHints: {
          ...(needsVision ? { hasImages: true } : {}),
          heterogeneousFrom: {
            providerId: input.authorProviderId,
            modelId: input.authorModelId,
          },
          ...(expProv
            ? {
                explicitOverride: {
                  providerId: expProv,
                  modelId: expModel || "",
                },
              }
            : {}),
        },
        ...(expProv ? { strictExplicitOverride: true } : {}),
      },
      {
        providers: input.providers,
        profilesByProvider: input.profilesByProvider,
        cooldowns: input.cooldowns,
        usageSummary: input.usageSummary,
        policy: input.policy,
        capabilityPools: input.capabilityPools ?? normalizeCapabilityPoolsConfig({}),
        activityRouting: input.activityRouting ?? normalizeActivityRoutingConfig({}, "balanced"),
        catalogOverrides: input.catalogOverrides ?? {},
        modelPool: input.modelPool,
      },
    );
    if (dec.resolved && dec.selected) {
      return {
        providerId: dec.selected.providerId,
        modelId: dec.selected.modelId,
        modelEffort: dec.selected.effort,
        modelTier: modelTierToLegacyTier(dec.selected.effectiveTier),
        poolKey: dec.selected.poolKey,
        decision: dec,
      };
    }
    return null;
  }
  if (
    input.capabilityPools &&
    input.activityRouting &&
    !expProv &&
    (needsVision || needsImageGen || input.targetActivity)
  ) {
    const resolver = new CapabilityDispatchResolver(input.cooldowns);
    const dec = resolver.resolve(
      {
        activity: input.targetActivity ?? (needsImageGen ? "image_create" : "verify_review"),
        difficulty:
          requiredTier === "t3" ? "high" : requiredTier === "t1" ? "low" : "medium",
        ...(requiredCaps.length > 0 ? { requiredCapabilities: requiredCaps } : {}),
        phase: "initial",
        contextHints: {
          ...(needsVision ? { hasImages: true } : {}),
          heterogeneousFrom: {
            providerId: input.authorProviderId,
            modelId: input.authorModelId,
          },
        },
      },
      {
        providers: input.providers,
        profilesByProvider: input.profilesByProvider,
        cooldowns: input.cooldowns,
        usageSummary: input.usageSummary,
        policy: input.policy,
        capabilityPools: input.capabilityPools,
        activityRouting: input.activityRouting,
        catalogOverrides: input.catalogOverrides ?? {},
      },
    );
    if (dec.resolved && dec.selected) {
      return {
        providerId: dec.selected.providerId,
        modelId: dec.selected.modelId,
        modelEffort: dec.selected.effort,
        modelTier: modelTierToLegacyTier(dec.selected.effectiveTier),
        poolKey: dec.selected.poolKey,
        decision: dec,
      };
    }
    if (needsVision || needsImageGen) {
      return null;
    }
  }

  const rawEligible = listEligibleCandidates({
    providers: input.providers,
    profilesByProvider: input.profilesByProvider,
    cooldowns: input.cooldowns,
    usageSummary: input.usageSummary,
    policy: input.policy,
    requiredTier,
    requiredCapabilities: requiredCaps,
    catalogOverrides: input.catalogOverrides,
  });
  const eligible = needsVision
    ? [...rawEligible].sort((a, b) => {
        const aNative = a.visionMode === "native" ? 1 : 0;
        const bNative = b.visionMode === "native" ? 1 : 0;
        return bNative - aNative;
      })
    : rawEligible;

  if (expProv) {
    const exact = eligible.find(
      (c) =>
        c.providerId === expProv &&
        (!expModel || c.modelId.toLowerCase() === expModel.toLowerCase()),
    );
    if (exact) return exact;
    const provMatch = eligible.find((c) => c.providerId === expProv);
    if (provMatch && !expModel) return provMatch;
  }

  // Prefer routed model for requested specialist taskType if provided
  if (input.targetTaskType) {
    const rule = normalizeTaskTypeRoutingConfig(input.taskRouting)[
      input.targetTaskType
    ];
    if (rule?.enabled && rule.providerId.trim()) {
      const routed = eligible.find(
        (c) =>
          c.providerId === rule.providerId.trim() &&
          (!rule.modelId.trim() ||
            c.modelId.toLowerCase() === rule.modelId.trim().toLowerCase()),
      );
      if (routed) return routed;
    }
  }

  const authorProf = getProfile(input.profilesByProvider, input.authorProviderId);
  // Prefer different CLI + higher/equal tier, then different CLI, then different model family on same CLI
  const diffCliDiffFamily = eligible.find(
    (c) =>
      c.providerId !== input.authorProviderId &&
      isDifferentModelFamily(
        input.authorModelId,
        c.modelId,
        authorProf,
        getProfile(input.profilesByProvider, c.providerId),
      ),
  );
  if (diffCliDiffFamily) return diffCliDiffFamily;

  const diffCli = eligible.find((c) => c.providerId !== input.authorProviderId);
  if (diffCli) return diffCli;

  const diffFamily = eligible.find((c) =>
    isDifferentModelFamily(
      input.authorModelId,
      c.modelId,
      authorProf,
      getProfile(input.profilesByProvider, c.providerId),
    ),
  );
  return diffFamily ?? null;
}

/**
 * Selects a strictly heterogeneous reviewer for blind review (`worker_request_review` / pre-merge gate).
 * Priority: (1) different CLI + different model family -> (2) different CLI -> (3) different model family.
 */
export function selectHeterogeneousReviewer(input: {
  authorProviderId: string;
  authorModelId: string | null;
  ticketTaskType?: SchedulingTaskType | null;
  ticketModelTier?: "t1" | "t2" | "t3" | null;
  difficulty?: TaskDifficulty;
  requiredCapabilities?: ModelCapabilityId[] | null;
  visualReview?: boolean;
  hasImages?: boolean;
  catalogOverrides?: ModelCatalogOverrides;
  capabilityPools?: NormalizedCapabilityPoolsConfig;
  activityRouting?: NormalizedActivityRoutingConfig;
  dispatchSchemaVersion?: 1 | 2 | 3;
  modelPool?: ModelPoolConfig;
  explicitTargetProviderId?: string | null;
  explicitTargetModelId?: string | null;
  policy: ModelFallbackPolicy;
  taskRouting:
    | TaskTypeRoutingConfig
    | Record<SchedulingTaskType, TaskTypeRoutingRule>;
  providers: DiscoveredProviderInfo[];
  profilesByProvider?: ReadonlyMap<string, ProviderFailoverProfile>;
  cooldowns: QuotaCooldownRegistry;
  usageSummary?: SubscriptionUsageSummary | null;
}): SelectedPeerTarget | null {
  const needsVision = Boolean(
    input.visualReview ||
      input.hasImages ||
      input.requiredCapabilities?.includes("vision"),
  );
  const requiredCaps: ModelCapabilityId[] = Array.from(
    new Set<ModelCapabilityId>([
      ...(input.requiredCapabilities ?? []),
      ...(needsVision ? (["vision"] as ModelCapabilityId[]) : []),
    ]),
  );
  const requiredTier = resolveTaskRequiredCapabilityTier({
    taskType: input.ticketTaskType ?? "qa_verify",
    primaryModelId: input.authorModelId,
    ticketModelTier: input.ticketModelTier,
  });
  const expProv = input.explicitTargetProviderId?.trim();
  const expModel = input.explicitTargetModelId?.trim();

  if (input.dispatchSchemaVersion === 3 && input.modelPool) {
    const resolver = new CapabilityDispatchResolver(input.cooldowns);
    const dec = resolver.resolve(
      {
        activity: "verify_review",
        difficulty:
          input.difficulty ??
          (requiredTier === "t3" ? "high" : requiredTier === "t1" ? "low" : "medium"),
        ...(requiredCaps.length > 0 ? { requiredCapabilities: requiredCaps } : {}),
        phase: "initial",
        contextHints: {
          ...(needsVision ? { hasImages: true } : {}),
          heterogeneousFrom: {
            providerId: input.authorProviderId,
            modelId: input.authorModelId,
          },
          ...(expProv
            ? {
                explicitOverride: {
                  providerId: expProv,
                  modelId: expModel || "",
                },
              }
            : {}),
        },
        ...(expProv ? { strictExplicitOverride: true } : {}),
      },
      {
        providers: input.providers,
        profilesByProvider: input.profilesByProvider,
        cooldowns: input.cooldowns,
        usageSummary: input.usageSummary,
        policy: input.policy,
        capabilityPools: input.capabilityPools ?? normalizeCapabilityPoolsConfig({}),
        activityRouting: input.activityRouting ?? normalizeActivityRoutingConfig({}, "balanced"),
        catalogOverrides: input.catalogOverrides ?? {},
        modelPool: input.modelPool,
      },
    );
    if (dec.resolved && dec.selected) {
      return {
        providerId: dec.selected.providerId,
        modelId: dec.selected.modelId,
        modelEffort: dec.selected.effort,
        modelTier: modelTierToLegacyTier(dec.selected.effectiveTier),
        poolKey: dec.selected.poolKey,
        decision: dec,
      };
    }
    return null;
  }

  if (input.capabilityPools && input.activityRouting) {
    const resolver = new CapabilityDispatchResolver(input.cooldowns);
    const dec = resolver.resolve(
      {
        activity: "verify_review",
        difficulty:
          input.difficulty ??
          (requiredTier === "t3" ? "high" : requiredTier === "t1" ? "low" : "medium"),
        ...(requiredCaps.length > 0 ? { requiredCapabilities: requiredCaps } : {}),
        phase: "initial",
        contextHints: {
          ...(needsVision ? { hasImages: true } : {}),
          heterogeneousFrom: {
            providerId: input.authorProviderId,
            modelId: input.authorModelId,
          },
          ...(expProv
            ? {
                explicitOverride: {
                  providerId: expProv,
                  modelId: expModel || "",
                },
              }
            : {}),
        },
        ...(expProv ? { strictExplicitOverride: true } : {}),
      },
      {
        providers: input.providers,
        profilesByProvider: input.profilesByProvider,
        cooldowns: input.cooldowns,
        usageSummary: input.usageSummary,
        policy: input.policy,
        capabilityPools: input.capabilityPools,
        activityRouting: input.activityRouting,
        catalogOverrides: input.catalogOverrides ?? {},
      },
    );
    if (dec.resolved && dec.selected) {
      return {
        providerId: dec.selected.providerId,
        modelId: dec.selected.modelId,
        modelEffort: dec.selected.effort,
        modelTier: modelTierToLegacyTier(dec.selected.effectiveTier),
        poolKey: dec.selected.poolKey,
        decision: dec,
      };
    }
    if (needsVision || expProv) {
      return null;
    }
  }

  const eligible = listEligibleCandidates({
    providers: input.providers,
    profilesByProvider: input.profilesByProvider,
    cooldowns: input.cooldowns,
    usageSummary: input.usageSummary,
    policy: input.policy,
    requiredTier,
    requiredCapabilities: requiredCaps,
    catalogOverrides: input.catalogOverrides,
  });

  // Sort eligible: when visual review requires vision, prefer acp_image_input (native) over file_fallback, then highest tier
  const ranked = [...eligible].sort((a, b) => {
    if (needsVision) {
      const aNative = a.visionMode === "native" ? 1 : 0;
      const bNative = b.visionMode === "native" ? 1 : 0;
      if (bNative !== aNative) return bNative - aNative;
    }
    return compareCapabilityTiers(b.modelTier, a.modelTier);
  });

  if (expProv) {
    const exact = ranked.find(
      (c) =>
        c.providerId === expProv &&
        (!expModel || c.modelId.toLowerCase() === expModel.toLowerCase()),
    );
    if (exact) return exact;
  }

  const authorProf = getProfile(input.profilesByProvider, input.authorProviderId);
  const tier1 = ranked.find(
    (c) =>
      c.providerId !== input.authorProviderId &&
      isDifferentModelFamily(
        input.authorModelId,
        c.modelId,
        authorProf,
        getProfile(input.profilesByProvider, c.providerId),
      ),
  );
  if (tier1) return tier1;

  const tier2 = ranked.find((c) => c.providerId !== input.authorProviderId);
  if (tier2) return tier2;

  const tier3 = ranked.find((c) =>
    isDifferentModelFamily(
      input.authorModelId,
      c.modelId,
      authorProf,
      getProfile(input.profilesByProvider, c.providerId),
    ),
  );
  if (tier3) return tier3;

  // Fallback to qa_verify routing rule if present
  const qaRule = normalizeTaskTypeRoutingConfig(input.taskRouting).qa_verify;
  if (qaRule?.enabled && qaRule.providerId.trim()) {
    return (
      ranked.find(
        (c) =>
          c.providerId === qaRule.providerId.trim() &&
          (!qaRule.modelId.trim() ||
            c.modelId.toLowerCase() === qaRule.modelId.trim().toLowerCase()),
      ) ?? null
    );
  }
  return null;
}

/**
 * Selects target specialist for `worker_delegate_stage`.
 */
export function selectDelegateTarget(input: {
  currentProviderId: string;
  currentModelId: string | null;
  targetTaskType?: SchedulingTaskType | null;
  targetActivity?: DispatchActivityId | null;
  difficulty?: TaskDifficulty | null;
  requiredCapabilities?: ModelCapabilityId[] | null;
  hasImages?: boolean;
  catalogOverrides?: ModelCatalogOverrides;
  capabilityPools?: NormalizedCapabilityPoolsConfig;
  activityRouting?: NormalizedActivityRoutingConfig;
  dispatchSchemaVersion?: 1 | 2 | 3;
  modelPool?: ModelPoolConfig;
  ticketModelTier?: "t1" | "t2" | "t3" | null;
  explicitTargetProviderId?: string | null;
  explicitTargetModelId?: string | null;
  policy: ModelFallbackPolicy;
  taskRouting:
    | TaskTypeRoutingConfig
    | Record<SchedulingTaskType, TaskTypeRoutingRule>;
  providers: DiscoveredProviderInfo[];
  profilesByProvider?: ReadonlyMap<string, ProviderFailoverProfile>;
  cooldowns: QuotaCooldownRegistry;
  usageSummary?: SubscriptionUsageSummary | null;
}): SelectedPeerTarget | null {
  const effectiveTaskType: SchedulingTaskType = input.targetTaskType ?? "coding";
  const effectiveActivity: DispatchActivityId =
    input.targetActivity ?? legacyTaskTypeToActivity(effectiveTaskType);
  const needsVision = Boolean(
    input.hasImages ||
      effectiveActivity === "ui_visual" ||
      input.requiredCapabilities?.includes("vision"),
  );
  const needsImageGen = Boolean(
    effectiveActivity === "image_create" ||
      input.requiredCapabilities?.includes("image_generation"),
  );
  const requiredCaps: ModelCapabilityId[] = Array.from(
    new Set<ModelCapabilityId>([
      ...(input.requiredCapabilities ?? []),
      ...(needsVision ? (["vision"] as ModelCapabilityId[]) : []),
      ...(needsImageGen ? (["image_generation"] as ModelCapabilityId[]) : []),
    ]),
  );
  const expProv = input.explicitTargetProviderId?.trim();
  const expModel = input.explicitTargetModelId?.trim();
  if (input.dispatchSchemaVersion === 3 && input.modelPool) {
    const resolver = new CapabilityDispatchResolver(input.cooldowns);
    const dec = resolver.resolve(
      {
        activity: effectiveActivity,
        ...(input.difficulty ? { difficulty: input.difficulty } : {}),
        ...(requiredCaps.length > 0 ? { requiredCapabilities: requiredCaps } : {}),
        phase: "initial",
        currentTarget: {
          providerId: input.currentProviderId,
          modelId: input.currentModelId,
        },
        contextHints: {
          ...(needsVision ? { hasImages: true } : {}),
          ...(expProv
            ? {
                explicitOverride: {
                  providerId: expProv,
                  modelId: expModel || "",
                },
              }
            : {}),
        },
        ...(expProv ? { strictExplicitOverride: true } : {}),
      },
      {
        providers: input.providers,
        profilesByProvider: input.profilesByProvider,
        cooldowns: input.cooldowns,
        usageSummary: input.usageSummary,
        policy: input.policy,
        capabilityPools: input.capabilityPools ?? normalizeCapabilityPoolsConfig({}),
        activityRouting: input.activityRouting ?? normalizeActivityRoutingConfig({}, "balanced"),
        catalogOverrides: input.catalogOverrides ?? {},
        modelPool: input.modelPool,
      },
    );
    if (dec.resolved && dec.selected) {
      return {
        providerId: dec.selected.providerId,
        modelId: dec.selected.modelId,
        modelEffort: dec.selected.effort,
        modelTier: modelTierToLegacyTier(dec.selected.effectiveTier),
        poolKey: dec.selected.poolKey,
        decision: dec,
      };
    }
    return null;
  }
  const requiredTier = input.difficulty === "high"
    ? "t3"
    : resolveTaskRequiredCapabilityTier({
        taskType: effectiveTaskType,
        primaryModelId: input.currentModelId,
        ticketModelTier: input.ticketModelTier,
      });
  const eligible = listEligibleCandidates({
    providers: input.providers,
    profilesByProvider: input.profilesByProvider,
    cooldowns: input.cooldowns,
    usageSummary: input.usageSummary,
    policy: input.policy,
    requiredTier,
    requiredCapabilities: requiredCaps,
    catalogOverrides: input.catalogOverrides,
  });

  if (input.capabilityPools && input.activityRouting && !input.explicitTargetProviderId) {
    const resolver = new CapabilityDispatchResolver(input.cooldowns);
    const dec = resolver.resolve(
      {
        activity: effectiveActivity,
        ...(input.difficulty ? { difficulty: input.difficulty } : {}),
        ...(requiredCaps.length > 0 ? { requiredCapabilities: requiredCaps } : {}),
        phase: "initial",
        currentTarget: {
          providerId: input.currentProviderId,
          modelId: input.currentModelId,
        },
        contextHints: {
          ...(needsVision ? { hasImages: true } : {}),
        },
      },
      {
        providers: input.providers,
        profilesByProvider: input.profilesByProvider,
        cooldowns: input.cooldowns,
        usageSummary: input.usageSummary,
        policy: input.policy,
        capabilityPools: input.capabilityPools,
        activityRouting: input.activityRouting,
        catalogOverrides: input.catalogOverrides ?? {},
      },
    );
    if (dec.resolved && dec.selected) {
      return {
        providerId: dec.selected.providerId,
        modelId: dec.selected.modelId,
        modelEffort: dec.selected.effort,
        modelTier: modelTierToLegacyTier(dec.selected.effectiveTier),
        poolKey: dec.selected.poolKey,
        decision: dec,
      };
    }
    if (
      dec.effectiveRequirement.requiredCapabilities.includes("image_generation") ||
      (needsVision && dec.effectiveRequirement.requiredCapabilities.includes("vision"))
    ) {
      return null;
    }
  }

  if (expProv) {
    const exact = eligible.find(
      (c) =>
        c.providerId === expProv &&
        (!expModel || c.modelId.toLowerCase() === expModel.toLowerCase()),
    );
    if (exact) return exact;
    const byProv = eligible.find((c) => c.providerId === expProv);
    if (byProv && !expModel) return byProv;
  }

  const rule = normalizeTaskTypeRoutingConfig(input.taskRouting)[effectiveTaskType];
  if (rule?.enabled && rule.providerId.trim()) {
    const byRule = eligible.find(
      (c) =>
        c.providerId === rule.providerId.trim() &&
        (!rule.modelId.trim() ||
          c.modelId.toLowerCase() === rule.modelId.trim().toLowerCase()),
    );
    if (byRule) return byRule;
  }

  return (
    eligible.find((c) => c.providerId !== input.currentProviderId) ??
    eligible.find((c) => c.modelId !== (input.currentModelId ?? "")) ??
    null
  );
}

export function buildConsultPrompt(input: {
  ticketId: string;
  title: string;
  mandate: string;
  question: string;
  focusFiles?: string[];
  attachedImages?: ReadonlyArray<{
    name: string;
    mimeType: string;
    sizeBytes: number;
    absPath: string;
  }>;
  outputLanguage?: OutputLanguage;
}): string {
  const outputLanguage = normalizeOutputLanguage(input.outputLanguage);
  const lines = [
    `[跨 CLI 专家只读会诊 | 工单 ${input.ticketId}：${input.title}]`,
    "你正在只读会诊沙箱（role=peer）中协助主力 Worker 解答专项问题。",
    "- **严禁修改任何文件、严禁执行写操作或命令行**；你可以只读工作区文件以及调用 `worker_read_session` / `worker_search_session` 回看该工单的上下文。",
    "",
    buildOutputLanguageDirective(outputLanguage, "peer_consult"),
    "",
    "## 工单原始授权目标",
    input.mandate,
    "",
    "## 主力 Worker 的具体提问",
    input.question,
  ];
  if (input.focusFiles && input.focusFiles.length > 0) {
    lines.push("", "## 重点关注文件（建议先只读检查）", ...input.focusFiles.map((f) => `- ${f}`));
  }
  if (input.attachedImages && input.attachedImages.length > 0) {
    lines.push(
      "",
      "## 附带视觉截图与参考图（只读路径，已随消息传入）",
      ...input.attachedImages.map(
        (img) =>
          `- ${img.name} (${img.mimeType}, ${Math.max(1, Math.round(img.sizeBytes / 1024))} KB): ${img.absPath}`,
      ),
    );
  }
  lines.push(
    "",
    "请直接输出条理清晰、可执行、基于代码事实的专业结论与具体改动建议（无需客套）。",
  );
  return lines.join("\n");
}

function readGitDiffForBlindReview(cwd: string, baseGitRef?: string | null): {
  changedFiles: string;
  commitLog: string;
  diffExcerpt: string;
} {
  if (!cwd || !fs.existsSync(cwd)) {
    return { changedFiles: "", commitLog: "", diffExcerpt: "" };
  }
  const runGit = (args: string[]): string => {
    try {
      return execFileSync("git", args, {
        cwd,
        encoding: "utf8",
        timeout: 3_000,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      }).trim();
    } catch {
      return "";
    }
  };
  const range = baseGitRef?.trim() ? `${baseGitRef.trim()}..HEAD` : "HEAD~5..HEAD";
  const commitLog = runGit(["log", "--oneline", "-n", "12", range]) || runGit(["log", "--oneline", "-n", "8"]);
  const changedFiles =
    (baseGitRef?.trim() ? runGit(["diff", "--stat", range]) : "") ||
    runGit(["status", "--short"]);
  const rawDiff =
    (baseGitRef?.trim() ? runGit(["diff", range]) : "") ||
    runGit(["diff", "HEAD"]);
  const diffExcerpt =
    rawDiff.length > 14_000 ? `${rawDiff.slice(0, 14_000)}\n... [diff truncated]` : rawDiff;
  return { changedFiles, commitLog, diffExcerpt };
}

/**
 * Builds an independent blind-review prompt strictly from ticket mandate + real git diff
 * (omitting author's self-justification narrative to avoid confirmation bias).
 */
export function buildBlindReviewPrompt(input: {
  ticketId: string;
  title: string;
  mandate: string;
  worktreeCwd: string;
  baseGitRef?: string | null;
  focusAreas?: string[];
  sprintContract?: SprintContract | null;
  tasteProfileMd?: string;
  workspaceMode?: WorkspaceMode;
  attachedImages?: ReadonlyArray<{
    name: string;
    mimeType: string;
    sizeBytes: number;
    absPath: string;
  }>;
  isVisualReview?: boolean;
  outputLanguage?: OutputLanguage;
}): string {
  const outputLanguage = normalizeOutputLanguage(input.outputLanguage);
  const gitInfo = readGitDiffForBlindReview(input.worktreeCwd, input.baseGitRef);
  const contractSection = input.sprintContract
    ? formatSprintContractPromptSection(input.sprintContract)
    : "";
  const sections = [
    `[跨 CLI 异构独立盲审 | 工单 ${input.ticketId}：${input.title}]`,
    `你正在独立只读盲审沙箱（role=peer, workspaceMode=${input.workspaceMode ?? "isolated_worktree"}）中审查当前工单产出。`,
    "- 你与原编码者属于不同 CLI/模型家族，请保持完全客观、零客套、严格依据代码事实、Sprint Contract 与原始需求审计，**严禁修改任何文件**。",
    "- 关注硬缺陷：`hard_fail`（核心需求未实现/越界修改受保护路径或 Non-Goals/构建或逻辑明显破坏/安全漏洞/Mock 假实现）、`p1`（边界漏处理/测试缺失/状态机漏洞）、`p2`（轻量可改进项）。",
    ...(input.isVisualReview
      ? [
          "- 本次为**视觉盲审**：请直接审阅附带的截图/视觉参考图（检查布局重叠、安全区遮挡、对比度、排版一致性与视觉瑕疵），若图片与代码声称效果不符须标记 `p1` 或 `hard_fail`。",
        ]
      : []),
    "",
    buildOutputLanguageDirective(outputLanguage, "peer_review"),
    "",
    "## 原始需求与验收标准（Blind Spec）",
    input.mandate,
  ];
  if (contractSection) {
    sections.push("", contractSection);
  }
  if (input.tasteProfileMd?.trim()) {
    sections.push("", input.tasteProfileMd.trim());
  }
  if (input.focusAreas && input.focusAreas.length > 0) {
    sections.push("", "## 重点审查维度", ...input.focusAreas.map((a) => `- ${a}`));
  }
  if (input.attachedImages && input.attachedImages.length > 0) {
    sections.push(
      "",
      "## 附带视觉截图与参考图（只读路径，已随消息传入）",
      ...input.attachedImages.map(
        (img) =>
          `- ${img.name} (${img.mimeType}, ${Math.max(1, Math.round(img.sizeBytes / 1024))} KB): ${img.absPath}`,
      ),
    );
  }
  if (gitInfo.commitLog) {
    sections.push("", "## 分支提交记录", "```", gitInfo.commitLog, "```");
  }
  if (gitInfo.changedFiles) {
    sections.push("", "## 变更文件清单", "```", gitInfo.changedFiles, "```");
  }
  if (gitInfo.diffExcerpt) {
    sections.push("", "## 实际代码 Diff", "```diff", gitInfo.diffExcerpt, "```");
  }
  sections.push(
    "",
    "## 返回格式要求（必须严格输出一段合法 JSON，可用 ```json ... ``` 包裹）",
    "```json",
    JSON.stringify(
      {
        verdict: "approve | request_changes | block",
        severity: "none | p2 | p1 | hard_fail",
        summary: "一句话核心结论",
        findings: [
          {
            file: "可选文件路径",
            severity: "p1",
            issue: "具体问题描述",
            suggestion: "可选修复建议",
          },
        ],
      },
      null,
      2,
    ),
    "```",
  );
  return sections.join("\n");
}

function normalizeVerdict(raw: unknown, fallbackSeverity: BlindReviewSeverity): BlindReviewVerdict {
  if (raw === "approve" || raw === "request_changes" || raw === "block") {
    return raw;
  }
  if (fallbackSeverity === "hard_fail") return "block";
  if (fallbackSeverity === "p1") return "request_changes";
  return "approve";
}

function normalizeSeverity(raw: unknown): BlindReviewSeverity {
  if (raw === "none" || raw === "p2" || raw === "p1" || raw === "hard_fail") {
    return raw;
  }
  return "p2";
}

export function parseBlindReviewResponse(
  rawText: string,
  meta: {
    interactionId: string;
    reviewerProviderId: string;
    reviewerModelId: string | null;
  },
): BlindReviewResult {
  const trimmed = rawText.trim();
  const candidates: string[] = [];
  const fenced = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(trimmed);
  if (fenced?.[1]) {
    candidates.push(fenced[1].trim());
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  for (const cand of candidates) {
    try {
      const obj = JSON.parse(cand) as Record<string, unknown>;
      if (obj && typeof obj === "object" && !Array.isArray(obj)) {
        const findings: BlindReviewFinding[] = Array.isArray(obj.findings)
          ? obj.findings
              .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === "object"))
              .map((f) => ({
                ...(typeof f.file === "string" && f.file.trim()
                  ? { file: f.file.trim() }
                  : {}),
                severity: normalizeSeverity(f.severity),
                issue:
                  typeof f.issue === "string" && f.issue.trim()
                    ? f.issue.trim()
                    : "Unspecified issue",
                ...(typeof f.suggestion === "string" && f.suggestion.trim()
                  ? { suggestion: f.suggestion.trim() }
                  : {}),
              }))
          : [];
        const severity = normalizeSeverity(
          obj.severity ?? (obj.verdict === "approve" ? "none" : findings[0]?.severity),
        );
        const verdict = normalizeVerdict(obj.verdict, severity);
        const summary =
          typeof obj.summary === "string" && obj.summary.trim()
            ? obj.summary.trim()
            : `verdict=${verdict} (${severity})`;
        return {
          interactionId: meta.interactionId,
          reviewerProviderId: meta.reviewerProviderId,
          reviewerModelId: meta.reviewerModelId,
          verdict,
          severity,
          summary,
          findings,
        };
      }
    } catch {
      // Try next JSON extraction strategy
    }
  }

  // Fallback for unstructured natural-language reviewer replies
  const hasHardFail = /\bhard[_\s-]?fail\b|\bblock(?:er|ing)?\b|严重缺陷|阻断/i.test(trimmed);
  const hasChanges = /\brequest[_\s-]?changes\b|\bp1\b|需要修改|存在问题|bug\b/i.test(trimmed);
  const severity: BlindReviewSeverity = hasHardFail
    ? "hard_fail"
    : hasChanges
      ? "p1"
      : "none";
  const verdict: BlindReviewVerdict = hasHardFail
    ? "block"
    : hasChanges
      ? "request_changes"
      : "approve";
  return {
    interactionId: meta.interactionId,
    reviewerProviderId: meta.reviewerProviderId,
    reviewerModelId: meta.reviewerModelId,
    verdict,
    severity,
    summary: trimmed.slice(0, 400) || `verdict=${verdict}`,
    findings:
      verdict === "approve"
        ? []
        : [{ severity, issue: trimmed.slice(0, 400) || "Reviewer flagged issues" }],
  };
}
