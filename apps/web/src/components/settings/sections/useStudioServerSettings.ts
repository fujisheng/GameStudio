import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_MODEL_POOL_CONFIG,
  getOutputLanguageMeta,
  migrateV2ToV3ModelPool,
  normalizeModelFallbackPolicy,
  normalizeModelPoolConfig,
  normalizeOutputLanguage,
  type ModelFallbackPolicy,
  type ModelPoolConfig,
  type OutputLanguage,
  type QuotaPoolCooldown,
} from "@gamestudio/protocol";
import {
  api,
  type DiscoveredProviderInfo,
  type EffectiveModelCatalogResponse,
  type TrustLevel,
} from "../../../lib/api";
import { buildFallbackCatalogFromProviders } from "../../../lib/capability-dispatch-ui";
import {
  SETTINGS_AUTOSAVE_DEBOUNCE_MS,
  SETTINGS_AUTOSAVE_SAVED_CLEAR_MS,
  type AutoSaveState,
} from "../../../lib/settings-autosave";
import type { SettingsSectionAutoSaveBridge } from "../../../lib/settings-catalog";
import { useStudio } from "../../../lib/store";

export interface ServerSettingsDraft {
  outputLanguage: OutputLanguage;
  trustLevel: TrustLevel;
  maxAutoHealRounds: number;
  maxConcurrentWorkers: number;
  mergeAutoL0: boolean;
  mergeStrategy: "no_ff" | "squash";
  fastPathEnabled: boolean;
  dailyBudgetUsd: number;
  workerStallTimeoutSec: number;
  evolutionMode: "off" | "approval_required" | "auto_project";
  modelFallbackPolicy: ModelFallbackPolicy;
  dispatchSchemaVersion: 1 | 2 | 3;
  modelPool: ModelPoolConfig;
}

export interface UseStudioServerSettingsOptions {
  loadModelCatalog?: boolean;
  onAutoSaveChange?: (state: SettingsSectionAutoSaveBridge) => void;
  onNotice?: (msg: string | null) => void;
  onError?: (msg: string | null) => void;
}

export function derivePoolFromSettings(
  source: NonNullable<ReturnType<typeof useStudio>["studioSettings"]>,
  availProviders?: ReadonlyArray<DiscoveredProviderInfo>,
): { dispatchSchemaVersion: 1 | 2 | 3; modelPool: ModelPoolConfig } {
  const schemaVersion: 1 | 2 | 3 =
    source.dispatchSchemaVersion === 3
      ? 3
      : source.dispatchSchemaVersion === 2
        ? 2
        : 1;
  if (schemaVersion === 3 || (source.modelPool && Array.isArray(source.modelPool.entries))) {
    return {
      dispatchSchemaVersion: schemaVersion,
      modelPool: normalizeModelPoolConfig(source.modelPool ?? {}),
    };
  }
  if (availProviders && availProviders.length > 0) {
    const migrated = migrateV2ToV3ModelPool({
      dispatchSchemaVersion: schemaVersion,
      dispatchPreset: source.dispatchPreset ?? "balanced",
      providers: availProviders,
      capabilityPools: source.capabilityPools,
      activityRouting: source.activityRouting,
      modelCatalogOverrides: source.modelCatalogOverrides,
      dispatcherAgent: source.dispatcherAgent,
      dispatcherModel: source.dispatcherModel,
      dispatcherEffort: source.dispatcherEffort,
      workerAgent: source.workerAgent,
      workerModel: source.workerModel,
      workerEffort: source.workerEffort,
      tierT1Model: source.tierT1Model,
      tierT2Model: source.tierT2Model,
      tierT3Model: source.tierT3Model,
      taskRouting: source.taskRouting,
      modelFallbackPolicy: source.modelFallbackPolicy,
    });
    return {
      dispatchSchemaVersion: schemaVersion,
      modelPool: migrated.modelPool,
    };
  }
  return {
    dispatchSchemaVersion: schemaVersion,
    modelPool: { ...DEFAULT_MODEL_POOL_CONFIG },
  };
}

export function useStudioServerSettings({
  loadModelCatalog = false,
  onAutoSaveChange,
  onNotice,
  onError,
}: UseStudioServerSettingsOptions = {}) {
  const {
    runtimeStatus,
    studioSettings,
    setStudioSettingsSnapshot,
    subscriptionUsage,
    can,
    refreshRuntimeAndDispatch,
  } = useStudio();

  const canManage = can("governance_manage");
  const canManageRef = useRef(canManage);
  canManageRef.current = canManage;

  const [providers, setProviders] = useState<DiscoveredProviderInfo[]>(
    () => runtimeStatus?.providers ?? [],
  );
  const [outputLanguage, setOutputLanguage] = useState<OutputLanguage>(() =>
    normalizeOutputLanguage(studioSettings?.outputLanguage),
  );
  const [savingOutputLanguage, setSavingOutputLanguage] = useState(false);
  const [trustLevel, setTrustLevel] = useState<TrustLevel>(
    studioSettings?.trustLevel ?? "key_decisions",
  );
  const [maxAutoHealRounds, setMaxAutoHealRounds] = useState(
    studioSettings?.maxAutoHealRounds ?? 2,
  );
  const [maxConcurrentWorkers, setMaxConcurrentWorkers] = useState(
    studioSettings?.maxConcurrentWorkers ?? 3,
  );
  const [mergeAutoL0, setMergeAutoL0] = useState(
    studioSettings?.mergeAutoL0 ?? true,
  );
  const [mergeStrategy, setMergeStrategy] = useState<"no_ff" | "squash">(
    studioSettings?.mergeStrategy ?? "no_ff",
  );
  const [fastPathEnabled, setFastPathEnabled] = useState(
    studioSettings?.fastPathEnabled ?? true,
  );
  const [dailyBudgetInput, setDailyBudgetInput] = useState(
    String(studioSettings?.dailyBudgetUsd ?? 0),
  );
  const [dailyBudgetError, setDailyBudgetError] = useState<string | null>(null);
  const [workerStallTimeoutSec, setWorkerStallTimeoutSec] = useState(
    studioSettings?.workerStallTimeoutSec ?? 900,
  );
  const [evolutionMode, setEvolutionMode] = useState<
    "off" | "approval_required" | "auto_project"
  >(studioSettings?.evolutionMode ?? "approval_required");
  const [dispatchSchemaVersion, setDispatchSchemaVersion] = useState<1 | 2 | 3>(() => {
    if (!studioSettings) return 1;
    return studioSettings.dispatchSchemaVersion === 3
      ? 3
      : studioSettings.dispatchSchemaVersion === 2
        ? 2
        : 1;
  });
  const [modelPool, setModelPool] = useState<ModelPoolConfig>(() =>
    studioSettings?.modelPool
      ? normalizeModelPoolConfig(studioSettings.modelPool)
      : { ...DEFAULT_MODEL_POOL_CONFIG },
  );
  const [modelCatalog, setModelCatalog] = useState<EffectiveModelCatalogResponse | null>(null);
  const [cooldownsOverride, setCooldownsOverride] = useState<QuotaPoolCooldown[] | null>(null);
  const [modelFallbackPolicy, setModelFallbackPolicy] = useState<ModelFallbackPolicy>(() =>
    normalizeModelFallbackPolicy(studioSettings?.modelFallbackPolicy),
  );
  const [serverAutoSave, setServerAutoSave] = useState<AutoSaveState>({
    status: "idle",
    error: null,
  });

  const serverSaveSeqRef = useRef(0);
  const serverSaveInFlightRef = useRef(0);
  const serverSaveTimerRef = useRef<number | null>(null);
  const serverSavedClearTimerRef = useRef<number | null>(null);
  const serverSavePendingRef = useRef(false);
  const pendingServerPatchRef = useRef<Record<string, unknown>>({});
  const lastFailedServerActionRef = useRef<
    | { kind: "settings"; payload: Record<string, unknown> }
    | null
  >(null);
  const lastHydratedSettingsJsonRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  const serverDraftRef = useRef<ServerSettingsDraft>({
    outputLanguage: normalizeOutputLanguage(studioSettings?.outputLanguage),
    trustLevel: (studioSettings?.trustLevel ?? "key_decisions") as TrustLevel,
    maxAutoHealRounds: studioSettings?.maxAutoHealRounds ?? 2,
    maxConcurrentWorkers: studioSettings?.maxConcurrentWorkers ?? 3,
    mergeAutoL0: studioSettings?.mergeAutoL0 ?? true,
    mergeStrategy: (studioSettings?.mergeStrategy ?? "no_ff") as "no_ff" | "squash",
    fastPathEnabled: studioSettings?.fastPathEnabled ?? true,
    dailyBudgetUsd: studioSettings?.dailyBudgetUsd ?? 0,
    workerStallTimeoutSec: studioSettings?.workerStallTimeoutSec ?? 900,
    evolutionMode: (studioSettings?.evolutionMode ?? "approval_required") as
      | "off"
      | "approval_required"
      | "auto_project",
    modelFallbackPolicy: normalizeModelFallbackPolicy(studioSettings?.modelFallbackPolicy),
    dispatchSchemaVersion: (studioSettings?.dispatchSchemaVersion === 3
      ? 3
      : studioSettings?.dispatchSchemaVersion === 2
        ? 2
        : 1) as 1 | 2 | 3,
    modelPool: studioSettings?.modelPool
      ? normalizeModelPoolConfig(studioSettings.modelPool)
      : { ...DEFAULT_MODEL_POOL_CONFIG },
  });

  const hydrateFromStudioSettings = useCallback(
    (
      source: NonNullable<typeof studioSettings>,
      availProviders?: ReadonlyArray<DiscoveredProviderInfo>,
    ) => {
      const derived = derivePoolFromSettings(source, availProviders);
      const normalized: ServerSettingsDraft = {
        outputLanguage: normalizeOutputLanguage(source.outputLanguage),
        trustLevel: source.trustLevel,
        maxAutoHealRounds: source.maxAutoHealRounds,
        maxConcurrentWorkers: source.maxConcurrentWorkers ?? 3,
        mergeAutoL0: source.mergeAutoL0 ?? true,
        mergeStrategy: source.mergeStrategy ?? "no_ff",
        fastPathEnabled: source.fastPathEnabled ?? true,
        dailyBudgetUsd: source.dailyBudgetUsd ?? 0,
        workerStallTimeoutSec: source.workerStallTimeoutSec ?? 900,
        evolutionMode: source.evolutionMode ?? "approval_required",
        modelFallbackPolicy: normalizeModelFallbackPolicy(source.modelFallbackPolicy),
        dispatchSchemaVersion: derived.dispatchSchemaVersion,
        modelPool: derived.modelPool,
      };
      serverDraftRef.current = normalized;
      setOutputLanguage(normalized.outputLanguage);
      setTrustLevel(normalized.trustLevel);
      setMaxAutoHealRounds(normalized.maxAutoHealRounds);
      setMaxConcurrentWorkers(normalized.maxConcurrentWorkers);
      setMergeAutoL0(normalized.mergeAutoL0);
      setMergeStrategy(normalized.mergeStrategy);
      setFastPathEnabled(normalized.fastPathEnabled);
      setDailyBudgetInput(String(normalized.dailyBudgetUsd));
      setDailyBudgetError(null);
      setWorkerStallTimeoutSec(normalized.workerStallTimeoutSec);
      setEvolutionMode(normalized.evolutionMode);
      setModelFallbackPolicy(normalized.modelFallbackPolicy);
      setDispatchSchemaVersion(normalized.dispatchSchemaVersion);
      setModelPool(normalized.modelPool);
      lastHydratedSettingsJsonRef.current = JSON.stringify(source);
    },
    [],
  );

  useEffect(() => {
    if (runtimeStatus?.providers && runtimeStatus.providers.length > 0) {
      setProviders(runtimeStatus.providers);
    }
  }, [runtimeStatus]);

  useEffect(() => {
    if (loadModelCatalog) {
      void api
        .getRuntimeProviders?.()
        ?.then?.((res) => {
          if (mountedRef.current && res?.providers && res.providers.length > 0) {
            setProviders(res.providers);
          }
        })
        .catch(() => undefined);
    }
    void api
      .getStudioSettings?.()
      ?.then?.((res) => {
        if (
          mountedRef.current &&
          res?.settings &&
          serverSaveInFlightRef.current === 0 &&
          !serverSavePendingRef.current &&
          !lastFailedServerActionRef.current
        ) {
          setStudioSettingsSnapshot(res.settings);
        }
      })
      .catch(() => undefined);
    if (loadModelCatalog && typeof api.getModelCatalog === "function") {
      void api
        .getModelCatalog()
        .then((res) => {
          if (mountedRef.current && res && Array.isArray(res.providers)) {
            setModelCatalog(res);
            if (
              serverSaveInFlightRef.current === 0 &&
              !serverSavePendingRef.current &&
              !lastFailedServerActionRef.current
            ) {
              setDispatchSchemaVersion(res.dispatchSchemaVersion);
              if (res.modelPool) {
                const nextPool = normalizeModelPoolConfig(res.modelPool);
                setModelPool(nextPool);
                serverDraftRef.current = {
                  ...serverDraftRef.current,
                  dispatchSchemaVersion: res.dispatchSchemaVersion,
                  modelPool: nextPool,
                };
              } else {
                serverDraftRef.current = {
                  ...serverDraftRef.current,
                  dispatchSchemaVersion: res.dispatchSchemaVersion,
                };
              }
            }
          }
        })
        .catch(() => undefined);
    }
  }, [loadModelCatalog, setStudioSettingsSnapshot]);

  useEffect(() => {
    if (!studioSettings) {
      return;
    }
    const serialized = JSON.stringify(studioSettings);
    if (
      serverSaveInFlightRef.current > 0 ||
      serverSavePendingRef.current ||
      lastFailedServerActionRef.current ||
      lastHydratedSettingsJsonRef.current === serialized
    ) {
      return;
    }
    hydrateFromStudioSettings(studioSettings, providers);
  }, [studioSettings, providers, hydrateFromStudioSettings]);

  const effectiveCatalog = useMemo<EffectiveModelCatalogResponse>(() => {
    const fallback = buildFallbackCatalogFromProviders(providers, studioSettings);
    if (modelCatalog) {
      return {
        ...modelCatalog,
        dispatchSchemaVersion,
        modelPool,
      };
    }
    return {
      ...fallback,
      dispatchSchemaVersion,
      modelPool,
    };
  }, [modelCatalog, providers, studioSettings, dispatchSchemaVersion, modelPool]);

  const effectiveCooldowns =
    cooldownsOverride ?? modelCatalog?.cooldowns ?? subscriptionUsage?.quotaCooldowns ?? [];

  const commitServerSettingsPayload = useCallback(
    async (
      payload: Record<string, unknown>,
      options?: { noticeOnDeferredSwitchOnly?: boolean; customNotice?: string },
    ) => {
      if (!canManageRef.current) return;
      const seq = ++serverSaveSeqRef.current;
      serverSaveInFlightRef.current += 1;
      serverSavePendingRef.current = false;
      pendingServerPatchRef.current = {};
      if (serverSavedClearTimerRef.current !== null) {
        window.clearTimeout(serverSavedClearTimerRef.current);
        serverSavedClearTimerRef.current = null;
      }
      if (mountedRef.current) {
        setServerAutoSave({ status: "saving", error: null });
      }
      try {
        const res = await api.updateStudioSettings(payload);
        if (seq === serverSaveSeqRef.current) {
          lastFailedServerActionRef.current = null;
          if (res?.settings) {
            setStudioSettingsSnapshot(res.settings);
            lastHydratedSettingsJsonRef.current = JSON.stringify(res.settings);
            const derived = derivePoolFromSettings(res.settings, providers);
            serverDraftRef.current = {
              outputLanguage: normalizeOutputLanguage(res.settings.outputLanguage),
              trustLevel: res.settings.trustLevel,
              maxAutoHealRounds: res.settings.maxAutoHealRounds,
              maxConcurrentWorkers: res.settings.maxConcurrentWorkers ?? 3,
              mergeAutoL0: res.settings.mergeAutoL0 ?? true,
              mergeStrategy: res.settings.mergeStrategy ?? "no_ff",
              fastPathEnabled: res.settings.fastPathEnabled ?? true,
              dailyBudgetUsd: res.settings.dailyBudgetUsd ?? 0,
              workerStallTimeoutSec: res.settings.workerStallTimeoutSec ?? 900,
              evolutionMode: res.settings.evolutionMode ?? "approval_required",
              modelFallbackPolicy: normalizeModelFallbackPolicy(
                res.settings.modelFallbackPolicy,
              ),
              dispatchSchemaVersion: derived.dispatchSchemaVersion,
              modelPool: derived.modelPool,
            };
          }
          if (mountedRef.current) {
            onError?.(null);
            setServerAutoSave({ status: "saved", error: null });
            if ((res?.pendingCoordinatorSwitches?.length ?? 0) > 0) {
              onNotice?.(
                "设置已保存；当前正在进行的总控轮次将继续使用原模型完成，新模型将从下一轮自动生效。",
              );
            } else if (options?.customNotice) {
              onNotice?.(options.customNotice);
            }
            serverSavedClearTimerRef.current = window.setTimeout(() => {
              if (mountedRef.current && seq === serverSaveSeqRef.current) {
                setServerAutoSave({ status: "idle", error: null });
              }
            }, SETTINGS_AUTOSAVE_SAVED_CLEAR_MS);
          }
        }
        if (loadModelCatalog && typeof api.getRuntimeProviders === "function") {
          void api
            .getRuntimeProviders(false)
            .then((provRes) => {
              if (mountedRef.current && Array.isArray(provRes?.providers)) {
                setProviders(provRes.providers);
              }
            })
            .catch(() => undefined);
        }
        if (loadModelCatalog && typeof api.getModelCatalog === "function") {
          void api
            .getModelCatalog(false)
            .then((catRes) => {
              if (mountedRef.current && catRes && Array.isArray(catRes.providers)) {
                setModelCatalog(catRes);
              }
            })
            .catch(() => undefined);
        }
        void refreshRuntimeAndDispatch();
      } catch (err) {
        if (seq === serverSaveSeqRef.current) {
          lastFailedServerActionRef.current = { kind: "settings", payload };
          const msg = err instanceof Error ? err.message : "保存设置失败";
          if (mountedRef.current) {
            setServerAutoSave({ status: "error", error: msg });
          }
        }
      } finally {
        serverSaveInFlightRef.current = Math.max(
          0,
          serverSaveInFlightRef.current - 1,
        );
      }
    },
    [loadModelCatalog, onError, onNotice, providers, refreshRuntimeAndDispatch, setStudioSettingsSnapshot],
  );

  const commitModelPoolChange = useCallback(
    (nextPool: ModelPoolConfig) => {
      const normalized = normalizeModelPoolConfig(nextPool);
      setDispatchSchemaVersion(3);
      setModelPool(normalized);
      serverDraftRef.current = {
        ...serverDraftRef.current,
        dispatchSchemaVersion: 3,
        modelPool: normalized,
      };
      if (!canManageRef.current) return;
      void commitServerSettingsPayload({
        dispatchSchemaVersion: 3,
        modelPool: normalized,
      });
    },
    [commitServerSettingsPayload],
  );

  const commitServerDraftPatch = useCallback(
    (
      patch: Partial<ServerSettingsDraft>,
      mode: "immediate" | "debounced" = "immediate",
    ) => {
      if (!canManageRef.current) return;
      const nextDraft = {
        ...serverDraftRef.current,
        ...patch,
      };
      serverDraftRef.current = nextDraft;

      const accumulated: Record<string, unknown> = {
        ...pendingServerPatchRef.current,
        ...patch,
      };
      pendingServerPatchRef.current = accumulated;

      if (serverSaveTimerRef.current !== null) {
        window.clearTimeout(serverSaveTimerRef.current);
        serverSaveTimerRef.current = null;
      }

      if (mode === "immediate") {
        void commitServerSettingsPayload(accumulated);
      } else {
        serverSavePendingRef.current = true;
        serverSaveTimerRef.current = window.setTimeout(() => {
          serverSaveTimerRef.current = null;
          if (serverSavePendingRef.current) {
            void commitServerSettingsPayload({ ...pendingServerPatchRef.current });
          }
        }, SETTINGS_AUTOSAVE_DEBOUNCE_MS);
      }
    },
    [commitServerSettingsPayload],
  );

  const flushPendingServerSave = useCallback(() => {
    if (serverSaveTimerRef.current !== null) {
      window.clearTimeout(serverSaveTimerRef.current);
      serverSaveTimerRef.current = null;
    }
    if (serverSavePendingRef.current) {
      void commitServerSettingsPayload({ ...pendingServerPatchRef.current });
    }
  }, [commitServerSettingsPayload]);

  const retryLastFailedSave = useCallback(() => {
    const failed = lastFailedServerActionRef.current;
    if (failed?.kind === "settings") {
      void commitServerSettingsPayload(failed.payload);
    }
  }, [commitServerSettingsPayload]);

  const handleQuickSaveOutputLanguage = useCallback(
    async (nextLanguage: OutputLanguage) => {
      if (!canManageRef.current || nextLanguage === outputLanguage) {
        return;
      }
      setSavingOutputLanguage(true);
      onError?.(null);
      onNotice?.(null);
      setOutputLanguage(nextLanguage);
      serverDraftRef.current = {
        ...serverDraftRef.current,
        outputLanguage: nextLanguage,
      };
      try {
        await commitServerSettingsPayload(
          { outputLanguage: nextLanguage },
          {
            customNotice: `输出语言已切换为「${getOutputLanguageMeta(nextLanguage).label}」，后续总控与所有 Worker 输出将按此语言执行。`,
          },
        );
      } finally {
        if (mountedRef.current) {
          setSavingOutputLanguage(false);
        }
      }
    },
    [commitServerSettingsPayload, onError, onNotice, outputLanguage],
  );

  useEffect(() => {
    if (!onAutoSaveChange) return;
    onAutoSaveChange({
      status: serverAutoSave.status,
      error: serverAutoSave.error,
      retry: serverAutoSave.status === "error" ? retryLastFailedSave : undefined,
    });
  }, [onAutoSaveChange, retryLastFailedSave, serverAutoSave]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      if (serverSaveTimerRef.current !== null) {
        window.clearTimeout(serverSaveTimerRef.current);
        serverSaveTimerRef.current = null;
      }
      if (serverSavePendingRef.current && canManageRef.current) {
        serverSavePendingRef.current = false;
        const payload = { ...pendingServerPatchRef.current };
        pendingServerPatchRef.current = {};
        if (Object.keys(payload).length > 0) {
          void api.updateStudioSettings(payload).catch(() => undefined);
        }
      }
      if (serverSavedClearTimerRef.current !== null) {
        window.clearTimeout(serverSavedClearTimerRef.current);
      }
      mountedRef.current = false;
    };
  }, []);

  return {
    canManage,
    providers,
    outputLanguage,
    savingOutputLanguage,
    handleQuickSaveOutputLanguage,
    trustLevel,
    setTrustLevel,
    maxAutoHealRounds,
    setMaxAutoHealRounds,
    maxConcurrentWorkers,
    setMaxConcurrentWorkers,
    mergeAutoL0,
    setMergeAutoL0,
    mergeStrategy,
    setMergeStrategy,
    fastPathEnabled,
    setFastPathEnabled,
    dailyBudgetInput,
    setDailyBudgetInput,
    dailyBudgetError,
    setDailyBudgetError,
    workerStallTimeoutSec,
    setWorkerStallTimeoutSec,
    evolutionMode,
    setEvolutionMode,
    dispatchSchemaVersion,
    modelPool,
    modelFallbackPolicy,
    setModelFallbackPolicy,
    effectiveCatalog,
    effectiveCooldowns,
    setCooldownsOverride,
    serverDraftRef,
    serverAutoSave,
    commitServerSettingsPayload,
    commitModelPoolChange,
    commitServerDraftPatch,
    flushPendingServerSave,
    retryLastFailedSave,
  };
}
