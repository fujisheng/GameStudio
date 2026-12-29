import {
  DEFAULT_MODEL_POOL_CONFIG,
  MATRIX_CORE_CAPABILITIES,
  buildDefaultMatrixEntry,
  buildModelCatalogKey,
  filterProvidersToSelectedPool,
  isModelSelectedInPool,
  isTargetAllowedByPool,
  normalizeActivityRoutingConfig,
  normalizeCapabilityPoolsConfig,
  normalizeModelCatalogOverrides,
  normalizeModelFallbackPolicy,
  normalizeModelPoolConfig,
  normalizeOrgGuardrailConfig,
  normalizeOrgSettings,
  normalizeOutputLanguage,
  normalizeTaskTypeRoutingConfig,
  type ActivityRoutingConfig,
  type CapabilityPoolsConfig,
  type DispatchDecisionRecord,
  type DispatchPreset,
  type DispatchRequest,
  type ModelCatalogOverride,
  type ModelCatalogOverrides,
  type ModelFallbackPolicy,
  type ModelPoolConfig,
  type ModelPoolEntry,
  type ModelTier as ProtocolModelTier,
  type NormalizedActivityRoutingConfig,
  type NormalizedCapabilityPoolsConfig,
  type OrgFeatureFlags,
  type OrgGuardrailConfig,
  type OutputLanguage,
  type PendingCoordinatorSwitch,
  type QuotaPoolCooldown,
  type SchedulingTaskType,
  type TaskDifficulty,
  type TaskTypeRoutingConfig,
  type TaskTypeRoutingRule,
} from "@gamestudio/protocol";
import {
  computePoolBufferExhaustedKeys,
  resolveEffectiveDispatchSettings,
  type EffectiveModelCatalogResult,
} from "../../scheduling/capability-dispatch.js";
import type { RuntimeStatus } from "../../scheduling/runtime-driver.js";
import { invalidatePreflightCache } from "../../scheduling/preflight-checker.js";
import { buildUpdateSet } from "../json-helpers.js";
import { getTodayStudioCostUsd } from "../routing-and-skills-service.js";
import { formatModelNotSelectedError, mapSettingsRow } from "./mappers.js";
import type {
  DispatcherContext,
  SettingsRow,
  StudioSettings,
  TrustLevel,
} from "./types.js";

export type UpdateSettingsPatch = Partial<{
  dispatcherAgent: string;
  dispatcherModel: string;
  dispatcherEffort: string;
  workerAgent: string;
  workerModel: string;
  workerEffort: string;
  outputLanguage: OutputLanguage;
  trustLevel: TrustLevel;
  maxAutoHealRounds: number;
  fastPathEnabled: boolean;
  tierT1Model: string;
  tierT2Model: string;
  tierT3Model: string;
  dailyBudgetUsd: number;
  workerStallTimeoutSec: number;
  evolutionMode: "off" | "approval_required" | "auto_project";
  maxConcurrentWorkers: number;
  mergeAutoL0: boolean;
  mergeStrategy: "no_ff" | "squash";
  taskRouting: TaskTypeRoutingConfig;
  modelFallbackPolicy: Partial<ModelFallbackPolicy>;
  dispatchSchemaVersion: 1 | 2 | 3;
  dispatchPreset: DispatchPreset;
  modelCatalogOverrides: ModelCatalogOverrides;
  capabilityPools: CapabilityPoolsConfig;
  activityRouting: ActivityRoutingConfig;
  modelPool: ModelPoolConfig;
  orgSettings: Partial<{
    featureFlags: Partial<OrgFeatureFlags>;
    defaultNewProjectOrgTemplateSlug: string;
    autoCreateItemForL1Tickets: boolean;
    maxOrgDepth: number;
    maxBots: number;
    directorDailyDigestEnabled: boolean;
    directorDailyDigestHour: number;
    memorySweepIntervalHours: number;
    memoryCompactionIntervalDays: number;
    exportMemoryMirrorToWorkspace: boolean;
    guardrails: Partial<OrgGuardrailConfig>;
  }>;
}>;

export function getSettings(ctx: DispatcherContext): StudioSettings {
  const existing = ctx.db
    .prepare("SELECT * FROM studio_settings WHERE id = 'default'")
    .get() as SettingsRow | undefined;
  if (existing) {
    return mapSettingsRow(existing);
  }
  const now = Date.now();
  ctx.db
    .prepare(
      `INSERT INTO studio_settings (
        id, orca_environment, dispatcher_agent, dispatcher_model,
        worker_agent, worker_model, trust_level, max_auto_heal_rounds, updated_at
      ) VALUES ('default', 'local', 'opencode2', '', 'antigravity', '', 'key_decisions', 2, ?)`,
    )
    .run(now);
  return getSettings(ctx);
}

export function getPublicSettings(
  ctx: DispatcherContext,
  options?: { includeLegacy?: boolean },
): StudioSettings {
  const settings = getSettings(ctx);
  if (settings.dispatchSchemaVersion !== 3 || options?.includeLegacy) {
    return settings;
  }
  const pool = settings.modelPool;
  const redactedTaskRouting = normalizeTaskTypeRoutingConfig({});
  for (const [k, rule] of Object.entries(settings.taskRouting) as Array<
    [SchedulingTaskType, TaskTypeRoutingRule]
  >) {
    const allowed = isTargetAllowedByPool(pool, rule.providerId, rule.modelId);
    const allowedFallbacks = (rule.fallbacks ?? []).filter((fb) =>
      isModelSelectedInPool(pool, fb.providerId, fb.modelId),
    );
    redactedTaskRouting[k] = {
      enabled: rule.enabled,
      providerId: allowed ? rule.providerId : "",
      modelId: allowed ? rule.modelId : "",
      ...(allowed && rule.effort ? { effort: rule.effort } : {}),
      ...(allowedFallbacks.length > 0 ? { fallbacks: allowedFallbacks } : {}),
    };
  }
  const dispatcherAllowed =
    !settings.dispatcherModel.trim() ||
    isModelSelectedInPool(pool, settings.dispatcherAgent, settings.dispatcherModel);
  const workerAllowed =
    !settings.workerModel.trim() ||
    isModelSelectedInPool(pool, settings.workerAgent, settings.workerModel);
  return {
    ...settings,
    dispatcherModel: dispatcherAllowed ? settings.dispatcherModel : "",
    workerModel: workerAllowed ? settings.workerModel : "",
    tierT1Model: "",
    tierT2Model: "",
    tierT3Model: "",
    capabilityPools: normalizeCapabilityPoolsConfig({}),
    activityRouting: normalizeActivityRoutingConfig({}, settings.dispatchPreset),
    modelCatalogOverrides: {},
    taskRouting: redactedTaskRouting,
  };
}

export function updateSettings(
  ctx: DispatcherContext,
  patch: UpdateSettingsPatch,
): StudioSettings {
  const { previous, next } = ctx.db.transaction(() => {
    const prev = getSettings(ctx);
    const mergedTaskRouting =
      patch.taskRouting !== undefined
        ? normalizeTaskTypeRoutingConfig({
            ...prev.taskRouting,
            ...patch.taskRouting,
          })
        : undefined;
    const mergedFallbackPolicy =
      patch.modelFallbackPolicy !== undefined
        ? normalizeModelFallbackPolicy({
            ...prev.modelFallbackPolicy,
            ...patch.modelFallbackPolicy,
            ...(patch.modelFallbackPolicy.preMergeReviewMode === undefined &&
            typeof patch.modelFallbackPolicy.autoPreMergeReviewEnabled === "boolean"
              ? {
                  preMergeReviewMode: patch.modelFallbackPolicy.autoPreMergeReviewEnabled
                    ? "all"
                    : "off",
                }
              : {}),
          })
        : undefined;
    const upgradingToV3 =
      patch.modelPool !== undefined || patch.dispatchSchemaVersion === 3;
    const upgradingToV2 =
      !upgradingToV3 &&
      (patch.dispatchSchemaVersion === 2 ||
        patch.capabilityPools !== undefined ||
        patch.activityRouting !== undefined ||
        patch.dispatchPreset !== undefined);
    const effectiveSchemaVersion: 1 | 2 | 3 = upgradingToV3
      ? 3
      : prev.dispatchSchemaVersion === 3
        ? 3
        : patch.dispatchSchemaVersion === 2 || upgradingToV2
          ? 2
          : prev.dispatchSchemaVersion;
    const nextModelPool: ModelPoolConfig | undefined =
      patch.modelPool !== undefined
        ? normalizeModelPoolConfig(patch.modelPool)
        : upgradingToV3 && prev.dispatchSchemaVersion < 3
          ? prev.modelPool
          : undefined;
    const effectivePoolForValidation = nextModelPool ?? prev.modelPool;
    if (effectiveSchemaVersion === 3) {
      if (patch.dispatcherModel !== undefined && patch.dispatcherModel.trim()) {
        const checkProv = patch.dispatcherAgent?.trim() || prev.dispatcherAgent;
        if (!isModelSelectedInPool(effectivePoolForValidation, checkProv, patch.dispatcherModel)) {
          throw formatModelNotSelectedError(
            effectivePoolForValidation,
            checkProv,
            patch.dispatcherModel,
          );
        }
      }
      if (patch.workerModel !== undefined && patch.workerModel.trim()) {
        const checkProv = patch.workerAgent?.trim() || prev.workerAgent;
        if (!isModelSelectedInPool(effectivePoolForValidation, checkProv, patch.workerModel)) {
          throw formatModelNotSelectedError(
            effectivePoolForValidation,
            checkProv,
            patch.workerModel,
          );
        }
      }
    }
    const nextPreset: DispatchPreset | undefined =
      patch.dispatchPreset !== undefined
        ? patch.dispatchPreset
        : nextModelPool !== undefined
          ? nextModelPool.dispatchBias
          : undefined;
    const effectivePreset = nextPreset ?? prev.dispatchPreset;
    const mergedCatalogOverrides =
      patch.modelCatalogOverrides !== undefined
        ? normalizeModelCatalogOverrides({
            ...prev.modelCatalogOverrides,
            ...patch.modelCatalogOverrides,
          })
        : undefined;
    const mergedCapabilityPools =
      patch.capabilityPools !== undefined
        ? normalizeCapabilityPoolsConfig({
            ...prev.capabilityPools,
            ...patch.capabilityPools,
          })
        : upgradingToV2 && prev.dispatchSchemaVersion === 1
          ? prev.capabilityPools
          : undefined;
    const mergedActivityRouting =
      patch.activityRouting !== undefined
        ? normalizeActivityRoutingConfig(
            {
              ...prev.activityRouting,
              ...patch.activityRouting,
            },
            effectivePreset,
          )
        : upgradingToV2 && prev.dispatchSchemaVersion === 1
          ? prev.activityRouting
          : undefined;
    // Keep non-flag orgSettings and featureFlags passthrough intact for W2-5 compatibility
    const mergedOrgSettings =
      patch.orgSettings !== undefined
        ? normalizeOrgSettings({
            ...prev.orgSettings,
            ...patch.orgSettings,
            featureFlags: {
              ...prev.orgSettings.featureFlags,
              ...(patch.orgSettings.featureFlags ?? {}),
            },
            guardrails: normalizeOrgGuardrailConfig({
              ...prev.orgSettings.guardrails,
              ...(patch.orgSettings.guardrails ?? {}),
            }),
          })
        : undefined;
    const nextSchemaVersion = upgradingToV3
      ? 3
      : patch.dispatchSchemaVersion !== undefined
        ? patch.dispatchSchemaVersion
        : upgradingToV2
          ? 2
          : undefined;

    const prevPinned = prev.modelPool.pinnedCoordinator ?? null;
    const nextPinned =
      nextModelPool !== undefined ? nextModelPool.pinnedCoordinator ?? null : prevPinned;
    const pinnedChanged =
      nextModelPool !== undefined &&
      ((prevPinned?.providerId ?? "") !== (nextPinned?.providerId ?? "") ||
        (prevPinned?.modelId ?? "") !== (nextPinned?.modelId ?? "") ||
        (prevPinned?.effort ?? "") !== (nextPinned?.effort ?? ""));

    const coordRule = patch.activityRouting?.dispatch_coordinate;
    const coordPref = coordRule?.preferredTarget;
    const derivedDispatcherAgent =
      patch.dispatcherAgent?.trim() ??
      (pinnedChanged && nextPinned?.providerId?.trim()
        ? nextPinned.providerId.trim()
        : !upgradingToV3 && prev.dispatchSchemaVersion < 3 && coordPref?.providerId?.trim()
          ? coordPref.providerId.trim()
          : undefined);
    const derivedDispatcherModel =
      patch.dispatcherModel !== undefined
        ? patch.dispatcherModel.trim()
        : pinnedChanged
          ? nextPinned?.modelId?.trim() ?? ""
          : !upgradingToV3 && prev.dispatchSchemaVersion < 3
            ? coordPref
              ? (coordPref.modelId ?? "").trim()
              : coordPref === null
                ? ""
                : undefined
            : undefined;
    const derivedDispatcherEffort =
      patch.dispatcherEffort !== undefined
        ? patch.dispatcherEffort.trim()
        : pinnedChanged
          ? nextPinned?.effort?.trim() ?? ""
          : !upgradingToV3 && prev.dispatchSchemaVersion < 3
            ? coordPref && coordPref.effort !== undefined
              ? coordPref.effort.trim()
              : coordPref === null
                ? ""
                : undefined
            : undefined;

    const firstCodingEntry = nextModelPool?.entries.find(
      (e) => e.cells.coding !== undefined,
    );
    const codingPrimary = patch.capabilityPools?.["coding:medium"]?.[0];
    const derivedWorkerAgent =
      patch.workerAgent?.trim() ??
      (nextModelPool !== undefined && patch.workerModel === undefined && firstCodingEntry
        ? firstCodingEntry.providerId
        : patch.workerModel === undefined && codingPrimary?.providerId?.trim()
          ? codingPrimary.providerId.trim()
          : undefined);
    const derivedWorkerModel =
      patch.workerModel !== undefined
        ? patch.workerModel.trim()
        : nextModelPool !== undefined && patch.workerAgent === undefined
          ? firstCodingEntry?.modelId ?? ""
          : patch.workerAgent === undefined && codingPrimary
            ? codingPrimary.modelId.trim()
            : undefined;
    const derivedWorkerEffort =
      patch.workerEffort !== undefined
        ? patch.workerEffort.trim()
        : nextModelPool !== undefined &&
            patch.workerAgent === undefined &&
            patch.workerModel === undefined
          ? firstCodingEntry?.defaultEffort?.trim() ?? ""
          : patch.workerAgent === undefined &&
              patch.workerModel === undefined &&
              codingPrimary
            ? (codingPrimary.effort ?? "").trim()
            : undefined;

    const { clauses, values } = buildUpdateSet([
      ["dispatcher_agent", derivedDispatcherAgent],
      ["dispatcher_model", derivedDispatcherModel],
      ["dispatcher_effort", derivedDispatcherEffort],
      ["worker_agent", derivedWorkerAgent],
      ["worker_model", derivedWorkerModel],
      ["worker_effort", derivedWorkerEffort],
      [
        "output_language",
        patch.outputLanguage !== undefined
          ? normalizeOutputLanguage(patch.outputLanguage)
          : undefined,
      ],
      ["trust_level", patch.trustLevel],
      ["max_auto_heal_rounds", patch.maxAutoHealRounds],
      [
        "fast_path_enabled",
        patch.fastPathEnabled !== undefined ? (patch.fastPathEnabled ? 1 : 0) : undefined,
      ],
      [
        "tier_t1_model",
        patch.tierT1Model !== undefined ? patch.tierT1Model.trim() : undefined,
      ],
      [
        "tier_t2_model",
        patch.tierT2Model !== undefined ? patch.tierT2Model.trim() : undefined,
      ],
      [
        "tier_t3_model",
        patch.tierT3Model !== undefined ? patch.tierT3Model.trim() : undefined,
      ],
      ["daily_budget_usd", patch.dailyBudgetUsd],
      ["worker_stall_timeout_sec", patch.workerStallTimeoutSec],
      ["evolution_mode", patch.evolutionMode],
      ["max_concurrent_workers", patch.maxConcurrentWorkers],
      [
        "merge_auto_l0",
        patch.mergeAutoL0 !== undefined ? (patch.mergeAutoL0 ? 1 : 0) : undefined,
      ],
      ["merge_strategy", patch.mergeStrategy],
      [
        "task_routing_json",
        mergedTaskRouting !== undefined ? JSON.stringify(mergedTaskRouting) : undefined,
      ],
      [
        "model_fallback_policy_json",
        mergedFallbackPolicy !== undefined
          ? JSON.stringify(mergedFallbackPolicy)
          : undefined,
      ],
      ["dispatch_schema_version", nextSchemaVersion],
      ["dispatch_preset", nextPreset],
      [
        "model_catalog_overrides_json",
        mergedCatalogOverrides !== undefined
          ? JSON.stringify(mergedCatalogOverrides)
          : undefined,
      ],
      [
        "capability_pools_json",
        mergedCapabilityPools !== undefined
          ? JSON.stringify(mergedCapabilityPools)
          : undefined,
      ],
      [
        "activity_routing_json",
        mergedActivityRouting !== undefined
          ? JSON.stringify(mergedActivityRouting)
          : undefined,
      ],
      [
        "model_pool_json",
        nextModelPool !== undefined ? JSON.stringify(nextModelPool) : undefined,
      ],
      [
        "org_settings_json",
        mergedOrgSettings !== undefined
          ? JSON.stringify(mergedOrgSettings)
          : undefined,
      ],
      ["updated_at", Date.now()],
    ]);
    if (values.length > 1) {
      ctx.db
        .prepare(`UPDATE studio_settings SET ${clauses.join(", ")} WHERE id = 'default'`)
        .run(...values);
    }
    // 清理未显式覆写、仅沿用旧全局总控设置的线程快照，使全局总控 CLI/模型修改立即在所有项目生效
    if (
      derivedDispatcherAgent !== undefined ||
      derivedDispatcherModel !== undefined
    ) {
      ctx.db
        .prepare(
          `UPDATE project_dispatch_threads
           SET dispatcher_agent = CASE WHEN dispatcher_agent = ? THEN NULL ELSE dispatcher_agent END,
               dispatcher_model = CASE WHEN COALESCE(dispatcher_model, '') = ? THEN NULL ELSE dispatcher_model END`,
        )
        .run(prev.dispatcherAgent, prev.dispatcherModel);
    }
    return { previous: prev, next: getSettings(ctx) };
  })();

  const coordinatorTargetChanged =
    previous.dispatcherAgent.trim() !== next.dispatcherAgent.trim() ||
    previous.dispatcherModel.trim() !== next.dispatcherModel.trim() ||
    previous.dispatcherEffort.trim() !== next.dispatcherEffort.trim();
  const outputLanguageChanged =
    previous.outputLanguage !== next.outputLanguage;
  ctx.schedulingOrchestrator.onSettingsUpdated({
    coordinatorTargetChanged,
    outputLanguageChanged,
  });
  invalidatePreflightCache();
  return next;
}

export function getPendingCoordinatorSwitches(
  ctx: DispatcherContext,
): PendingCoordinatorSwitch[] {
  return ctx.schedulingOrchestrator.listPendingCoordinatorSwitches();
}

export function getPendingCoordinatorSwitch(
  ctx: DispatcherContext,
  projectId: string,
): PendingCoordinatorSwitch | null {
  return ctx.schedulingOrchestrator.getCoordinatorRuntimeStatus(projectId)
    .pendingSwitch;
}

export async function getRuntimeStatus(
  ctx: DispatcherContext,
  forceRefresh = false,
  options?: { includeUnselected?: boolean; scope?: "selected" | "all" },
): Promise<RuntimeStatus> {
  const status = await ctx.schedulingOrchestrator.getRuntimeStatus(forceRefresh);
  const settings = getSettings(ctx);
  const shouldFilter =
    (settings.dispatchSchemaVersion === 3 || options?.scope === "selected") &&
    !options?.includeUnselected;
  if (shouldFilter) {
    return {
      ...status,
      providers: filterProvidersToSelectedPool(status.providers, settings.modelPool),
    };
  }
  if (options?.includeUnselected) {
    return {
      ...status,
      providers: status.providers.map((p) => ({
        ...p,
        models: (p.models ?? []).map((m) => ({
          ...m,
          inPool: isModelSelectedInPool(settings.modelPool, p.id, m.id),
        })),
      })),
    };
  }
  return status;
}

export async function listRuntimeProviders(
  ctx: DispatcherContext,
  forceRefresh = false,
  options?: { includeUnselected?: boolean; scope?: "selected" | "all" },
) {
  const result = await ctx.schedulingOrchestrator.listProviders(forceRefresh);
  const settings = getSettings(ctx);
  const shouldFilter =
    (settings.dispatchSchemaVersion === 3 || options?.scope === "selected") &&
    !options?.includeUnselected;
  if (shouldFilter) {
    return {
      ...result,
      providers: filterProvidersToSelectedPool(result.providers, settings.modelPool),
    };
  }
  if (options?.includeUnselected) {
    return {
      ...result,
      providers: result.providers.map((p) => ({
        ...p,
        models: (p.models ?? []).map((m) => ({
          ...m,
          inPool: isModelSelectedInPool(settings.modelPool, p.id, m.id),
        })),
      })),
    };
  }
  return result;
}

export async function getModelCatalog(
  ctx: DispatcherContext,
  forceRefresh = false,
  options?: { includeUnselected?: boolean; scope?: "selected" | "all" },
): Promise<
  EffectiveModelCatalogResult & {
    dispatchSchemaVersion: 1 | 2 | 3;
    dispatchPreset: DispatchPreset;
    capabilityPools: NormalizedCapabilityPoolsConfig;
    activityRouting: NormalizedActivityRoutingConfig;
    modelPool: ModelPoolConfig;
    seededHint: "persisted" | "migrated_from_v2" | "fresh_empty" | "deferred_offline";
    cooldowns: QuotaPoolCooldown[];
    poolBufferExhaustedKeys: string[];
    dailyBudgetExceeded: boolean;
    discoveredModels?: Array<
      EffectiveModelCatalogResult["models"][number] & {
        inPool: boolean;
        authStatus: "authenticated" | "unauthenticated" | "unknown";
        isFreeTier: boolean;
        isNew: boolean;
        defaultCells: Record<string, TaskDifficulty>;
      }
    >;
  }
> {
  const settings = getSettings(ctx);
  const catalogBundle =
    await ctx.schedulingOrchestrator.getModelCatalogWithContext(forceRefresh);
  const { catalog, augmentedProviders, profilesByProvider, usageSummary } = catalogBundle;
  const effective = resolveEffectiveDispatchSettings(settings, augmentedProviders);
  const effectivePool =
    settings.dispatchSchemaVersion === 3
      ? settings.modelPool
      : effective.modelPool ?? DEFAULT_MODEL_POOL_CONFIG;
  const seededHint =
    effective.modelPoolMeta?.seededHint ??
    (settings.dispatchSchemaVersion === 3 ? "persisted" : "fresh_empty");
  const cooldowns = listQuotaCooldowns(ctx);
  const poolBufferExhaustedKeys = Array.from(
    computePoolBufferExhaustedKeys({
      providers: augmentedProviders,
      profilesByProvider,
      cooldowns: ctx.schedulingOrchestrator.getQuotaCooldownRegistry(),
      usageSummary,
      safetyBufferPercent: settings.modelFallbackPolicy.safetyBufferPercent,
    }),
  );
  const dailyBudgetExceeded =
    settings.dailyBudgetUsd > 0 &&
    getTodayStudioCostUsd(ctx.db) >= settings.dailyBudgetUsd;

  const shouldFilter =
    (settings.dispatchSchemaVersion === 3 || options?.scope === "selected") &&
    !options?.includeUnselected;

  const indexByKey = new Map<string, number>();
  effectivePool.entries.forEach((e, idx) => {
    indexByKey.set(
      `${e.providerId.trim().toLowerCase()}::${e.modelId.trim().toLowerCase()}`,
      idx,
    );
  });

  const filteredProviders = shouldFilter
    ? filterProvidersToSelectedPool(augmentedProviders, effectivePool).map((p) => {
        const orig = catalog.providers.find((cp) => cp.id === p.id);
        return {
          ...(orig ?? {
            id: p.id,
            displayName: p.displayName,
            available: p.available,
            version: p.version ?? null,
            supportsHttpMcp: Boolean(p.supportsHttpMcp),
            supportsStdioMcp: Boolean(p.supportsStdioMcp),
            supportsImagePrompt: Boolean(p.supportsImagePrompt),
            supportsEffort: Boolean(p.supportsEffort),
            capabilities: p.capabilities ?? [],
          }),
          defaultModelId: p.defaultModelId ?? null,
          modelCount: (p.models ?? []).length,
        };
      })
    : catalog.providers;

  const filteredModels = shouldFilter
    ? catalog.models
        .filter((m) =>
          indexByKey.has(
            `${m.providerId.trim().toLowerCase()}::${m.modelId.trim().toLowerCase()}`,
          ),
        )
        .sort((a, b) => {
          const ia =
            indexByKey.get(
              `${a.providerId.trim().toLowerCase()}::${a.modelId.trim().toLowerCase()}`,
            ) ?? 9999;
          const ib =
            indexByKey.get(
              `${b.providerId.trim().toLowerCase()}::${b.modelId.trim().toLowerCase()}`,
            ) ?? 9999;
          return ia - ib;
        })
    : catalog.models;

  const discoveredModels = options?.includeUnselected
    ? catalog.models.map((entry) => {
        const prov = augmentedProviders.find((p) => p.id === entry.providerId);
        const rawModel = prov?.models?.find(
          (m) => m.id.toLowerCase() === entry.modelId.toLowerCase(),
        ) ?? { id: entry.modelId, name: entry.displayName };
        const inPool = indexByKey.has(
          `${entry.providerId.trim().toLowerCase()}::${entry.modelId.trim().toLowerCase()}`,
        );
        const draft = buildDefaultMatrixEntry({
          providerId: entry.providerId,
          model: rawModel,
          cliCapabilities:
            catalog.providers.find((cp) => cp.id === entry.providerId)
              ?.capabilities ??
            prov?.capabilities ??
            [],
        });
        return {
          ...entry,
          inPool,
          authStatus: rawModel.authStatus ?? "unknown",
          isFreeTier: entry.defaultTier === "free",
          isNew:
            !inPool &&
            settings.dispatchSchemaVersion === 3 &&
            effectivePool.entries.length > 0,
          defaultCells: draft.cells,
        };
      })
    : undefined;

  return {
    ...catalog,
    providers: filteredProviders,
    models: filteredModels,
    dispatchSchemaVersion: settings.dispatchSchemaVersion,
    dispatchPreset: settings.dispatchPreset,
    capabilityPools: settings.capabilityPools,
    activityRouting: settings.activityRouting,
    modelPool: effectivePool,
    seededHint,
    cooldowns,
    poolBufferExhaustedKeys,
    dailyBudgetExceeded,
    ...(discoveredModels !== undefined ? { discoveredModels } : {}),
  };
}

export async function updateModelCatalogOverrides(
  ctx: DispatcherContext,
  input: {
    overrides?: Record<string, ModelCatalogOverride | null>;
    replaceAll?: boolean;
  },
): Promise<
  EffectiveModelCatalogResult & {
    dispatchSchemaVersion: 1 | 2 | 3;
    dispatchPreset: DispatchPreset;
    capabilityPools: NormalizedCapabilityPoolsConfig;
    activityRouting: NormalizedActivityRoutingConfig;
    modelPool: ModelPoolConfig;
    seededHint: "persisted" | "migrated_from_v2" | "fresh_empty" | "deferred_offline";
    cooldowns: QuotaPoolCooldown[];
    poolBufferExhaustedKeys: string[];
    dailyBudgetExceeded: boolean;
    ignoredUnpooledKeys?: string[];
  }
> {
  const initialSettings = getSettings(ctx);
  if (initialSettings.dispatchSchemaVersion === 3) {
    const { augmentedProviders } =
      await ctx.schedulingOrchestrator.getModelCatalogWithContext(false);
    const ignoredUnpooledKeys: string[] = [];

    ctx.db.transaction(() => {
      const previous = getSettings(ctx);
      let entries: ModelPoolEntry[] = previous.modelPool.entries.map((e) => ({
        ...e,
        cells: { ...e.cells },
        ...(e.meta ? { meta: { ...e.meta } } : {}),
      }));
      const coreSet = new Set<string>(MATRIX_CORE_CAPABILITIES);
      const tierToDiff = (t: ProtocolModelTier | undefined): TaskDifficulty =>
        t === "high" ? "high" : t === "low" || t === "free" ? "low" : "medium";

      for (const [rawKey, val] of Object.entries(input.overrides ?? {})) {
        const cleanKey = rawKey.trim();
        if (!cleanKey || !cleanKey.includes("::")) continue;
        const idx = entries.findIndex(
          (e) =>
            buildModelCatalogKey(e.providerId, e.modelId).toLowerCase() ===
            cleanKey.toLowerCase(),
        );
        if (idx === -1) {
          ignoredUnpooledKeys.push(cleanKey);
          continue;
        }
        const existing = entries[idx]!;
        if (val === null) {
          const prov = augmentedProviders.find((p) => p.id === existing.providerId);
          const rawModel = prov?.models?.find(
            (m) => m.id.toLowerCase() === existing.modelId.toLowerCase(),
          ) ?? { id: existing.modelId, name: existing.modelId };
          const reset = buildDefaultMatrixEntry({
            providerId: existing.providerId,
            model: rawModel,
            cliCapabilities: prov?.capabilities ?? [],
          });
          entries[idx] = {
            ...existing,
            cells: reset.cells,
            meta: undefined,
          };
          continue;
        }
        if (val.enabled === false) {
          entries = entries.filter((_, i) => i !== idx);
          continue;
        }
        const nextCells: Record<string, TaskDifficulty> = { ...existing.cells };
        const nextMeta = { ...(existing.meta ?? {}) };
        if (val.capabilities) {
          const desired = new Set(val.capabilities);
          for (const coreCol of MATRIX_CORE_CAPABILITIES) {
            if (!desired.has(coreCol)) {
              delete nextCells[coreCol];
            } else if (nextCells[coreCol] === undefined) {
              nextCells[coreCol] = tierToDiff(
                val.capabilityTiers?.[coreCol] ?? val.defaultTier,
              );
            }
          }
          for (const cap of desired) {
            if (!coreSet.has(cap) && (cap.startsWith("custom:") || cap.startsWith("ext:"))) {
              nextCells[cap] = tierToDiff(
                val.capabilityTiers?.[cap] ?? val.defaultTier,
              );
            }
          }
          nextMeta.toolCalling = desired.has("tool_calling");
          nextMeta.longContext = desired.has("long_context");
          nextMeta.fastLowCost = desired.has("fast_low_cost");
        }
        if (val.defaultTier) {
          const d = tierToDiff(val.defaultTier);
          for (const ck of Object.keys(nextCells)) {
            nextCells[ck] = d;
          }
        }
        if (val.capabilityTiers) {
          for (const [ck, tv] of Object.entries(val.capabilityTiers)) {
            if (
              coreSet.has(ck) ||
              ck.startsWith("custom:") ||
              ck.startsWith("ext:")
            ) {
              nextCells[ck] = tierToDiff(tv);
            }
          }
        }
        if (val.contextWindowK !== undefined) {
          nextMeta.contextWindowK = val.contextWindowK;
        }
        entries[idx] = {
          ...existing,
          cells: nextCells,
          ...(Object.keys(nextMeta).length > 0 ? { meta: nextMeta } : {}),
        };
      }
      const nextPool: ModelPoolConfig = normalizeModelPoolConfig({
        ...previous.modelPool,
        entries,
      });
      ctx.db
        .prepare(
          "UPDATE studio_settings SET model_pool_json = ?, updated_at = ? WHERE id = 'default'",
        )
        .run(JSON.stringify(nextPool), Date.now());
    })();

    invalidatePreflightCache();
    const updated = await getModelCatalog(ctx, false);
    return { ...updated, ignoredUnpooledKeys };
  }

  ctx.db.transaction(() => {
    const previous = getSettings(ctx);
    const nextRaw: Record<string, unknown> = input.replaceAll
      ? {}
      : { ...previous.modelCatalogOverrides };
    for (const [key, val] of Object.entries(input.overrides ?? {})) {
      const cleanKey = key.trim();
      if (!cleanKey || !cleanKey.includes("::")) continue;
      if (val === null) {
        delete nextRaw[cleanKey];
      } else {
        nextRaw[cleanKey] = val;
      }
    }
    const normalized = normalizeModelCatalogOverrides(nextRaw);
    ctx.db
      .prepare(
        "UPDATE studio_settings SET model_catalog_overrides_json = ?, updated_at = ? WHERE id = 'default'",
      )
      .run(JSON.stringify(normalized), Date.now());
  })();
  invalidatePreflightCache();
  return getModelCatalog(ctx, false);
}

export async function simulateDispatch(
  ctx: DispatcherContext,
  request: DispatchRequest,
  options?: {
    simulateCooledPools?: string[];
    dailyBudgetExceeded?: boolean;
    modelPoolOverride?: ModelPoolConfig;
  },
): Promise<DispatchDecisionRecord> {
  return ctx.schedulingOrchestrator.simulateDispatch(request, options);
}

export function listQuotaCooldowns(ctx: DispatcherContext): QuotaPoolCooldown[] {
  return ctx.schedulingOrchestrator.listQuotaCooldowns();
}

export function clearQuotaCooldown(ctx: DispatcherContext, poolKey: string): boolean {
  const providerId = poolKey.split(":")[0]?.trim() || undefined;
  invalidatePreflightCache(providerId);
  return ctx.schedulingOrchestrator.clearQuotaCooldown(poolKey);
}
